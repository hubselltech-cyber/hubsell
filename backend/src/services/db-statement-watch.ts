// ============================================================
// THƯỚC ĐO "CÂU LỆNH ĐỌC ĐĨA NHIỀU NHẤT" (11/12/2026 — lát 4.0, docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.3)
//
// Thống kê câu lệnh của Postgres (extensions.pg_stat_statements) là số CỘNG DỒN từ lần đặt lại gần
// nhất (prod: 12/10) nên lẫn cả câu đã sửa. Ba sự cố chậm (25/11, 04/12, 11/12) đều phải đo tay
// "chụp → chờ → chụp" trong SQL Editor mới biết câu nào đang đọc đĩa. Tệp này làm việc đó mỗi giờ:
//
//   1. Chụp bộ đếm hiện tại, trừ đi bộ đếm của lần chụp trước (bảng db_statement_baseline, một dòng).
//   2. Gộp theo DẠNG câu (danh sách tham số `$1,$2,…` → `$n`; Prisma sinh `IN (…)` mỗi độ dài một mã
//      câu riêng) rồi giữ nhóm đầu của giờ đó vào db_statement_samples, kèm tổng cả giờ.
//   3. Ghi đè bộ đếm mới làm mốc cho giờ sau.
//
// Cả ba bước là MỘT câu lệnh trong database: worker không kéo ~5.000 dòng về RAM, không tốn băng
// thông, và phần ghi mẫu + ghi mốc nhìn cùng một ảnh chụp (không lọt lượt nào giữa hai bước).
// Mốc "lần chụp trước" nằm trong database, không ở RAM — worker khởi động lại theo từng lần deploy
// (đo 29/10: 30 lần / ngày), và sau này chạy nhiều worker thì khóa tư vấn + khóa duy nhất
// (bucketStart, shape) giữ cho mỗi giờ đúng một mẫu.
//
// CHỈ LÀ DỤNG CỤ ĐO: không đổi hành vi nào của hệ thống, không có ngưỡng đỏ / vàng (chưa có căn cứ
// để đặt — xem số vài tuần rồi mới bàn). Tắt worker bằng DB_STATEMENT_WATCH_OFF=1.
//
// Giới hạn phải biết khi đọc số:
//   · "Đọc đĩa" = khối Postgres phải xin ngoài bộ đệm của nó (shared_blks_read). Một phần có thể
//     nằm sẵn trong bộ đệm của hệ điều hành, nên đây là TRẦN của lượng đọc đĩa thật.
//   · pg_stat_statements chỉ giữ 5.000 mục; mục ít dùng bị đẩy ra rồi vào lại thì bộ đếm về 0.
//     Mục có số lượt NHỎ hơn mốc trước được coi là mới vào lại (chênh = số hiện tại).
//   · Khoảng nhiều giờ (24 giờ / 7 ngày) cộng các giờ mà dạng câu ấy LỌT nhóm đầu; giờ nó đứng
//     ngoài nhóm đầu không được cộng. Tổng cả khoảng thì đủ.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

/** Nguồn bộ đếm trên Supabase. Test truyền một bảng giả cùng cột. */
export const STATEMENT_SOURCE = "extensions.pg_stat_statements";

/** Mỗi giờ giữ ngần này dạng câu đọc đĩa nhiều nhất + ngần này dạng chạy lâu nhất (trùng thì một dòng). */
export const TOP_BY_READ = 20;
export const TOP_BY_TIME = 10;
/** Mẫu giữ 14 ngày: đủ so cùng thứ của hai tuần liền (số tự chọn; ≈ 30 dòng × 24 giờ × 14 ngày ≈ 10.000 dòng). */
export const SAMPLE_KEEP_DAYS = 14;
/**
 * Khoảng đo hợp lệ của một mẫu "giờ". Worker hỏi 5 phút một lần nên bình thường là 55–65 phút.
 * Ngắn hơn 30 phút / dài hơn 90 phút (worker vừa bật lần đầu, hoặc đã nghỉ quá một giờ) thì KHÔNG
 * ghi mẫu — chỉ đặt lại mốc — để mọi dòng trong bảng đều so được với nhau như "một giờ".
 */
export const MIN_WINDOW_SEC = 30 * 60;
export const MAX_WINDOW_SEC = 90 * 60;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Một danh sách tham số `$1, $2, …` (hoặc một tham số lẻ). Viết bằng lớp POSIX, không dấu gạch chéo ngược. */
const PARAM_LIST_RE = "[$][0-9]+([[:space:]]*,[[:space:]]*[$][0-9]+)*";
const PARAM_LIST_AS = "$n";
/** Số ký tự đầu của câu lệnh được giữ lại để nhận mặt. */
const SAMPLE_CHARS = 600;

export type WatchPlan =
  /** Giờ này đã chụp rồi. */
  | { kind: "skip" }
  /** Chỉ đặt mốc, không ghi mẫu. */
  | { kind: "baseline"; reason: "first" | "gap" }
  /** Ghi mẫu cho giờ `bucketStart` rồi đặt mốc mới. */
  | { kind: "sample"; bucketStart: Date; windowSec: number };

/** Đầu giờ (UTC) chứa thời điểm `d`. */
export function hourStart(d: Date): Date {
  return new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);
}

/**
 * Quyết định một lượt hỏi làm gì, chỉ từ mốc trong database và giờ hiện tại.
 * Mẫu mang nhãn của GIỜ CHỨA MỐC TRƯỚC: mốc 13:02, hỏi 14:01 → mẫu của giờ 13:00.
 */
export function planStatementWatch(baselineAt: Date | null, now: Date): WatchPlan {
  if (!baselineAt) return { kind: "baseline", reason: "first" };
  const bucketStart = hourStart(baselineAt);
  if (hourStart(now).getTime() <= bucketStart.getTime()) return { kind: "skip" };
  const windowSec = Math.round((now.getTime() - baselineAt.getTime()) / 1000);
  if (windowSec < MIN_WINDOW_SEC || windowSec > MAX_WINDOW_SEC) return { kind: "baseline", reason: "gap" };
  return { kind: "sample", bucketStart, windowSec };
}

/** Giờ UTC dạng chuỗi cho cột TIMESTAMP không múi giờ — khỏi phụ thuộc múi giờ của phiên database. */
function utcStamp(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

export type WatchResult =
  | { kind: "unavailable" }
  | { kind: "locked" }
  | { kind: "skip" }
  | { kind: "baseline"; reason: "first" | "gap"; entries: number }
  | { kind: "sample"; bucketStart: Date; windowSec: number; entries: number; inserted: number };

/**
 * Một lượt: chưa tới giờ thì thôi; tới giờ thì ghi mẫu + đặt mốc trong MỘT câu lệnh.
 * `source` chỉ nhận tên do mã truyền vào (hằng số / bảng giả của test), không bao giờ từ người dùng.
 */
export async function runStatementWatch(
  opts: { now?: Date; source?: string } = {}
): Promise<WatchResult> {
  const now = opts.now ?? new Date();
  const sourceName = opts.source ?? STATEMENT_SOURCE;
  const exists = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass(${sourceName})::text AS r`;
  if (exists[0]?.r == null) return { kind: "unavailable" };
  const source = Prisma.raw(sourceName);

  const result = await prisma.$transaction(
    async (tx): Promise<WatchResult> => {
      // Hai worker hỏi cùng lúc: một bên làm, bên kia về tay không (khóa nhả khi giao dịch xong).
      const lock = await tx.$queryRaw<{ got: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('hubsell:db-statement-watch')) AS got`;
      if (!lock[0]?.got) return { kind: "locked" };

      const base = await tx.dbStatementBaseline.findUnique({ where: { id: 1 }, select: { takenAt: true } });
      const plan = planStatementWatch(base?.takenAt ?? null, now);
      if (plan.kind === "skip") return plan;

      const doSample = plan.kind === "sample";
      const bucket = utcStamp(doSample ? plan.bucketStart : hourStart(now));
      const windowSec = doSample ? plan.windowSec : 0;
      const rows = await tx.$queryRaw<{ inserted: number; entries: number }[]>`
        WITH cur AS MATERIALIZED (
          SELECT s.userid::text || ':' || s.queryid::text || ':' || s.toplevel::text AS k,
                 md5(regexp_replace(s.query, ${PARAM_LIST_RE}, ${PARAM_LIST_AS}, 'g')) AS shape,
                 left(s.query, ${SAMPLE_CHARS}::int) AS sample,
                 s.calls::bigint AS c,
                 s.total_exec_time::float8 AS ms,
                 s.shared_blks_read::bigint AS r
          FROM ${source} AS s
          WHERE s.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND s.queryid IS NOT NULL
        ),
        prev AS (
          SELECT p.k, p.c, p.ms, p.r
          FROM "db_statement_baseline" AS b,
               jsonb_to_recordset(b."counters") AS p(k text, c bigint, ms float8, r bigint)
          WHERE b."id" = 1
        ),
        delta AS (
          -- Số lượt nhỏ hơn mốc trước = mục bị đẩy khỏi pg_stat_statements rồi vào lại → chênh = số hiện tại.
          SELECT cur.shape, cur.sample,
                 CASE WHEN prev.k IS NULL OR cur.c < prev.c THEN cur.c ELSE cur.c - prev.c END AS c,
                 CASE WHEN prev.k IS NULL OR cur.c < prev.c THEN cur.ms ELSE GREATEST(cur.ms - prev.ms, 0) END AS ms,
                 CASE WHEN prev.k IS NULL OR cur.c < prev.c THEN cur.r ELSE GREATEST(cur.r - prev.r, 0) END AS r
          FROM cur LEFT JOIN prev ON prev.k = cur.k
        ),
        shaped AS (
          SELECT shape, (array_agg(sample ORDER BY c DESC))[1] AS sample,
                 sum(c)::bigint AS c, sum(ms)::float8 AS ms, sum(r)::bigint AS r
          FROM delta WHERE c > 0 GROUP BY shape
        ),
        ranked AS (
          SELECT shaped.*,
                 row_number() OVER (ORDER BY r DESC, ms DESC, shape) AS rr,
                 row_number() OVER (ORDER BY ms DESC, shape) AS rt,
                 (sum(c) OVER ())::bigint AS tc, (sum(ms) OVER ())::float8 AS tms, (sum(r) OVER ())::bigint AS tr
          FROM shaped
        ),
        ins AS (
          INSERT INTO "db_statement_samples"
            ("id", "bucketStart", "windowSec", "shape", "sample", "calls", "execMs", "readBytes",
             "rankRead", "rankTime", "totalCalls", "totalExecMs", "totalReadBytes")
          SELECT gen_random_uuid()::text, ${bucket}::timestamp, ${windowSec}::int, ranked.shape, ranked.sample,
                 ranked.c, ranked.ms, ranked.r * z.bs, ranked.rr::int, ranked.rt::int,
                 ranked.tc, ranked.tms, ranked.tr * z.bs
          FROM ranked, (SELECT current_setting('block_size')::bigint AS bs) AS z
          WHERE ${doSample}::boolean AND (ranked.rr <= ${TOP_BY_READ}::int OR ranked.rt <= ${TOP_BY_TIME}::int)
          ON CONFLICT ("bucketStart", "shape") DO NOTHING
          RETURNING 1
        ),
        up AS (
          INSERT INTO "db_statement_baseline" ("id", "takenAt", "counters")
          SELECT 1, ${utcStamp(now)}::timestamp,
                 COALESCE(jsonb_agg(jsonb_build_object('k', k, 'c', c, 'ms', ms, 'r', r)), '[]'::jsonb)
          FROM cur
          ON CONFLICT ("id") DO UPDATE SET "takenAt" = EXCLUDED."takenAt", "counters" = EXCLUDED."counters"
          RETURNING 1
        )
        SELECT (SELECT count(*) FROM ins)::int AS inserted, (SELECT count(*) FROM cur)::int AS entries,
               (SELECT count(*) FROM up)::int AS saved`;
      const entries = Number(rows[0]?.entries ?? 0);
      if (plan.kind === "baseline") return { kind: "baseline", reason: plan.reason, entries };

      // Dọn mẫu quá hạn trong cùng lượt (≤ vài chục dòng mỗi giờ, đi qua chỉ mục bucketStart).
      await tx.$executeRaw`
        DELETE FROM "db_statement_samples"
        WHERE "bucketStart" < ${utcStamp(new Date(now.getTime() - SAMPLE_KEEP_DAYS * DAY_MS))}::timestamp`;
      return { ...plan, entries, inserted: Number(rows[0]?.inserted ?? 0) };
    },
    // Đọc tệp văn bản câu lệnh của pg_stat_statements lúc đĩa đang nghẽn có thể chậm; 60 giây là trần an toàn (tự chọn).
    { timeout: 60_000, maxWait: 10_000 }
  );
  return result;
}

// ---------- Đọc cho thẻ HQ ----------

export const REPORT_RANGES = ["last", "peak", "24h", "7d"] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];
export const REPORT_SORTS = ["read", "time"] as const;
export type ReportSort = (typeof REPORT_SORTS)[number];
/** Số dòng thẻ HQ hiện. */
export const REPORT_ROWS = 20;

export interface StatementRow {
  shape: string;
  sample: string;
  calls: number;
  readMb: number;
  /** Phần trăm trên tổng đọc đĩa của cả khoảng (0–100). */
  readShare: number;
  mbPerCall: number;
  execSec: number;
  /** Phần trăm trên tổng thời gian chạy của cả khoảng (0–100). */
  timeShare: number;
  avgMs: number;
  /** Số giờ dạng câu này lọt nhóm đầu trong khoảng. */
  hours: number;
}

export interface StatementReport {
  range: ReportRange;
  sort: ReportSort;
  /** null = chưa có mẫu nào trong khoảng. */
  from: string | null;
  to: string | null;
  /** Số giờ có mẫu trong khoảng + tổng giây thật đã đo. */
  hours: number;
  windowSec: number;
  totalReadMb: number;
  totalExecSec: number;
  totalCalls: number;
  /** Giờ đọc đĩa nhiều nhất trong 24 giờ gần nhất. */
  peak: { bucketStart: string; readMb: number } | null;
  /** Lần chụp gần nhất của worker (null = chưa chạy lần nào). */
  baselineAt: string | null;
  rows: StatementRow[];
}

const MB = 1024 * 1024;
const round = (n: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};
const pct = (part: number, whole: number) => (whole > 0 ? round((part / whole) * 100, 1) : 0);

/** Khoảng giờ (đầu giờ, tính cả hai đầu) mà một lựa chọn của thẻ HQ đọc. null = không có mẫu. */
async function resolveBuckets(
  range: ReportRange,
  now: Date,
  peak: { bucketStart: Date } | null
): Promise<{ from: Date; to: Date } | null> {
  // Cắt về đầu giờ để "24 giờ" là đủ 24 giờ đã đo xong (không rớt giờ đầu khoảng).
  if (range === "24h") return { from: hourStart(new Date(now.getTime() - DAY_MS)), to: now };
  if (range === "7d") return { from: hourStart(new Date(now.getTime() - 7 * DAY_MS)), to: now };
  if (range === "peak") return peak ? { from: peak.bucketStart, to: peak.bucketStart } : null;
  const last = await prisma.dbStatementSample.findFirst({
    where: { bucketStart: { lte: now } },
    orderBy: { bucketStart: "desc" },
    select: { bucketStart: true },
  });
  return last ? { from: last.bucketStart, to: last.bucketStart } : null;
}

/** Số cho thẻ "Câu lệnh đọc đĩa nhiều nhất". Chỉ đọc bảng mẫu (≈ 10.000 dòng), không chạm pg_stat_statements. */
export async function readStatementReport(
  range: ReportRange,
  sort: ReportSort = "read",
  now: Date = new Date()
): Promise<StatementReport> {
  const [base, peakRows] = await Promise.all([
    prisma.dbStatementBaseline.findUnique({ where: { id: 1 }, select: { takenAt: true } }),
    prisma.$queryRaw<{ bucketStart: Date; readBytes: number }[]>`
      SELECT "bucketStart", max("totalReadBytes")::float8 AS "readBytes"
      FROM "db_statement_samples"
      WHERE "bucketStart" >= ${utcStamp(hourStart(new Date(now.getTime() - DAY_MS)))}::timestamp
        AND "bucketStart" <= ${utcStamp(now)}::timestamp
      GROUP BY "bucketStart" ORDER BY 2 DESC, 1 DESC LIMIT 1`,
  ]);
  const peak = peakRows[0] ?? null;
  const empty: StatementReport = {
    range,
    sort,
    from: null,
    to: null,
    hours: 0,
    windowSec: 0,
    totalReadMb: 0,
    totalExecSec: 0,
    totalCalls: 0,
    peak: peak ? { bucketStart: peak.bucketStart.toISOString(), readMb: round(Number(peak.readBytes) / MB, 1) } : null,
    baselineAt: base?.takenAt.toISOString() ?? null,
    rows: [],
  };
  const span = await resolveBuckets(range, now, peak);
  if (!span) return empty;

  const from = utcStamp(span.from);
  const to = utcStamp(span.to);
  const orderBy = sort === "time" ? Prisma.sql`ms DESC, r DESC` : Prisma.sql`r DESC, ms DESC`;
  const [totals, rows] = await Promise.all([
    prisma.$queryRaw<
      { hours: number; windowSec: number; r: number; ms: number; c: number; first: Date | null; last: Date | null }[]
    >`
      SELECT count(*)::int AS hours, COALESCE(sum(w), 0)::int AS "windowSec",
             COALESCE(sum(tr), 0)::float8 AS r, COALESCE(sum(tms), 0)::float8 AS ms, COALESCE(sum(tc), 0)::float8 AS c,
             min("bucketStart") AS first, max("bucketStart") AS last
      FROM (
        SELECT "bucketStart", max("windowSec") AS w, max("totalReadBytes") AS tr,
               max("totalExecMs") AS tms, max("totalCalls") AS tc
        FROM "db_statement_samples"
        WHERE "bucketStart" >= ${from}::timestamp AND "bucketStart" <= ${to}::timestamp
        GROUP BY "bucketStart"
      ) AS h`,
    prisma.$queryRaw<{ shape: string; sample: string; c: number; ms: number; r: number; hours: number }[]>`
      SELECT shape, (array_agg(sample ORDER BY "bucketStart" DESC))[1] AS sample,
             sum(calls)::float8 AS c, sum("execMs")::float8 AS ms, sum("readBytes")::float8 AS r, count(*)::int AS hours
      FROM "db_statement_samples"
      WHERE "bucketStart" >= ${from}::timestamp AND "bucketStart" <= ${to}::timestamp
      GROUP BY shape
      ORDER BY ${orderBy}, shape
      LIMIT ${REPORT_ROWS}::int`,
  ]);
  const t = totals[0];
  if (!t || t.hours === 0 || !t.first || !t.last) return empty;

  return {
    ...empty,
    from: t.first.toISOString(),
    to: new Date(t.last.getTime() + HOUR_MS).toISOString(),
    hours: t.hours,
    windowSec: t.windowSec,
    totalReadMb: round(t.r / MB, 1),
    totalExecSec: round(t.ms / 1000, 1),
    totalCalls: t.c,
    rows: rows.map((row) => ({
      shape: row.shape,
      sample: row.sample,
      calls: row.c,
      readMb: round(row.r / MB, 1),
      readShare: pct(row.r, t.r),
      mbPerCall: row.c > 0 ? round(row.r / MB / row.c, 2) : 0,
      execSec: round(row.ms / 1000, 1),
      timeShare: pct(row.ms, t.ms),
      avgMs: row.c > 0 ? Math.round(row.ms / row.c) : 0,
      hours: row.hours,
    })),
  };
}
