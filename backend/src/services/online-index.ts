// ============================================================
// DỰNG CHỈ MỤC TRỰC TUYẾN VÀO GIỜ VẮNG (28/12/2026, lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)
//
// Vì sao có: chỉ mục mới trên bảng lớn không được để migration dựng — `CREATE INDEX` thường chặn GHI suốt lúc đọc
// hết bảng, mà migration chạy lúc deploy. Cách làm tới nay là dựng tay `CONCURRENTLY` ở SQL Editor lúc 3–5 giờ sáng;
// SQL Editor cắt ở 2 phút, bảng "Order" đã 2,1 triệu dòng, và hai chỉ mục chờ dựng tay từ 01/12 và 18/12 vẫn chưa
// ai dựng. Tệp này để worker tự làm việc đó:
//
//   · Danh sách chỉ mục khai ở ONLINE_INDEXES (nguồn duy nhất của định nghĩa; migration chép lại, có test so).
//   · Chỉ chạy trong khung giờ vắng (mặc định 03:00–05:00 giờ Việt Nam), mỗi lượt dựng NHIỀU NHẤT MỘT chỉ mục, và
//     không bắt đầu trong 30 phút cuối khung. Một lượt dựng bị cắt sau 45 phút — không bao giờ chạy lấn sang giờ bán.
//   · Trước khi dựng: giữ khóa tư vấn (nhiều worker thì một bên làm), kiểm không có giao dịch nào đang chạy quá
//     30 giây (CONCURRENTLY phải chờ chúng), nới giới hạn thời gian câu lệnh trên đúng kết nối của mình rồi KIỂM LẠI
//     là vẫn đang ở đúng kết nối đó với đúng giới hạn đó (qua bộ gộp kết nối, hai câu liền nhau có thể rơi vào hai
//     kết nối khác nhau nếu chuỗi kết nối bị đổi sang kiểu gộp theo giao dịch) — lệch thì dừng, không dựng.
//   · Chỉ mục dở dang (INVALID, do lượt trước bị cắt) thì gỡ rồi dựng lại; dựng xong kiểm hợp lệ mới báo xong.
//   · Một kết nối riêng, mở lúc cần; xong thì trả các cài đặt về mặc định, nhả khóa rồi đóng — không đụng bể kết nối
//     của worker.
//   · ĐỪNG dựng tay cùng chỉ mục trong lúc worker đang bật: nó thấy bản dở dang của lệnh dựng tay sẽ gỡ để dựng lại.
//     Đổi định nghĩa một chỉ mục = đặt TÊN MỚI (`IF NOT EXISTS` không nhìn định nghĩa).
//
// Migration tương ứng chỉ dựng chỉ mục khi bảng còn NHỎ (database mới, máy dev, máy test); trên production nó bỏ
// qua và để việc cho tệp này. Nhờ vậy migration commit được ngay, không còn cảnh "tệp migration cố ý chưa commit".
//
// Tắt: ONLINE_INDEX_BUILD_OFF=1. Đổi khung giờ: ONLINE_INDEX_WINDOW="3-5" (giờ Việt Nam, [từ, tới)).
// Chạy tay ngoài khung giờ: npx tsx scripts/online-index.ts --now
// ============================================================

import { PrismaClient } from "@prisma/client";
import { laneDatabaseUrl } from "../lib/db-url";

export interface OnlineIndexDef {
  /** Tên chỉ mục — chỉ chữ, số, gạch dưới. */
  name: string;
  /** Bảng (schema của ứng dụng). */
  table: string;
  /** Phần sau `ON "bảng"`: danh sách cột, kèm WHERE nếu là chỉ mục một phần. */
  definition: string;
  /** Câu nào cần nó (một dòng). */
  why: string;
}

/**
 * Ô đếm của màn Đơn hàng. Mười cột đều là KHÓA (không INCLUDE) để Postgres nén các khóa trùng: mỗi đơn chỉ tốn
 * ~6 byte khi gian × trạng thái × hãng × tên hãng… trùng nhau (đo ở máy 28/12/2026 trên 900 nghìn đơn: 19 MB;
 * bản INCLUDE 55 MB). Đủ cột để câu số đếm (services/order-list-counts.ts) và nhánh "đơn còn trong tay shop"
 * của nhóm ghim (services/order-list.ts) trả lời từ chỉ mục, không mở bảng.
 */
export const ORDER_LIST_CELLS_DEFINITION =
  '("channelId", "shippingStatus", "carrier", "shippingCarrierName", "returnStatus", "isPreOrder", "itemCount", "labelPrintedAt", "packingDoneAt", "cancelRequestedAt")';

/**
 * Thông báo CHƯA ĐỌC của chủ shop. Câu đếm số trên chuông (services/notifications.ts) chạy mỗi lần mở app / mở web;
 * trước lát L3 nó đi mọi thông báo của chủ shop (đã đọc lẫn chưa đọc) và mở từng dòng. Chỉ mục một phần này chỉ chứa
 * dòng chưa đọc, nên database đếm từ chỉ mục. Có "category" để câu của nhân viên (lọc theo mục) cũng dùng được.
 */
export const NOTIFICATIONS_UNREAD_DEFINITION = '("ownerId", "category") WHERE "readAt" IS NULL';

/**
 * Ba "điều kiện hiếm" của chuông cảnh báo trên bảng đơn (services/ops-alerts.ts, lát L2). Mỗi chủ shop 30 phút một lượt,
 * cả đêm; trước lát L2 mỗi câu đi mọi đơn 30–90 ngày của shop để tìm vài dòng thỏa điều kiện, mà phần lớn shop không có
 * dòng nào. Chỉ mục một phần chỉ chứa đúng các dòng đó.
 * Câu hỏi PHẢI viết từng điều kiện của vị từ thành HẰNG VIẾT THẲNG, đúng chữ như ở đây ("shippingFeeDiff" > 0,
 * NOT "isSettled", nhãn enum trong nháy đơn) — services/ops-alert-order-queries.ts. Giá trị đi qua tham số thì Postgres
 * không chứng minh được câu hỏi nằm trong chỉ mục: ngưỡng "trả thiếu từ 1.000 đ" là tham số, nên câu đó viết thêm
 * `"payoutShortfall" > 0` bằng hằng.
 */
export const ORDER_SHIP_DIFF_PENDING_DEFINITION =
  '("channelId", "createdAt") WHERE "shippingFeeDiff" > 0 AND "shippingDisputeStatus" = \'CHO_KHIEU_NAI\'';
export const ORDER_PAYOUT_SHORT_PENDING_DEFINITION =
  '("channelId", "createdAt") WHERE "payoutShortfall" > 0 AND "payoutAuditStatus" = \'CHO_XU_LY\'';
export const ORDER_UNSETTLED_DELIVERED_DEFINITION =
  '("channelId", "deliveredAt") WHERE NOT "isSettled" AND "shippingStatus" = \'DELIVERED\' AND "returnStatus" = \'NONE\'';

// Thứ tự trong danh sách = thứ tự dựng (mỗi lượt một cái, mỗi đêm bắt đầu được bốn–năm lượt): cái giảm tải nhiều đứng trước.
export const ONLINE_INDEXES: readonly OnlineIndexDef[] = [
  {
    name: "Order_list_cells_idx",
    table: "Order",
    definition: ORDER_LIST_CELLS_DEFINITION,
    why: "số đếm màn Đơn hàng + nhóm đơn ghim (lát L1)",
  },
  {
    name: "notifications_unread_idx",
    table: "notifications",
    definition: NOTIFICATIONS_UNREAD_DEFINITION,
    why: "đếm thông báo chưa đọc cho chuông (lát L3)",
  },
  {
    name: "Order_ship_diff_pending_idx",
    table: "Order",
    definition: ORDER_SHIP_DIFF_PENDING_DEFINITION,
    why: "chuông chênh phí ship chờ khiếu nại (lát L2)",
  },
  {
    name: "Order_unsettled_delivered_idx",
    table: "Order",
    definition: ORDER_UNSETTLED_DELIVERED_DEFINITION,
    why: "chuông giao xong quá hạn chưa được trả tiền (lát L2)",
  },
  {
    name: "Order_payout_short_pending_idx",
    table: "Order",
    definition: ORDER_PAYOUT_SHORT_PENDING_DEFINITION,
    why: "chuông sàn trả thiếu chờ xử lý (lát L2)",
  },
];

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Câu dựng. `concurrently = false` chỉ dùng cho migration trên bảng nhỏ và cho test. */
export function createIndexSql(def: OnlineIndexDef, concurrently = true): string {
  if (!IDENT.test(def.name) || !IDENT.test(def.table)) throw new Error(`Tên chỉ mục / bảng không hợp lệ: ${def.name} / ${def.table}`);
  return `CREATE INDEX ${concurrently ? "CONCURRENTLY " : ""}IF NOT EXISTS "${def.name}" ON "${def.table}" ${def.definition}`;
}

/** Khung giờ vắng theo giờ Việt Nam, [từ, tới). Mặc định 3–5 (cùng khung đã dùng khi dựng tay). */
export function buildWindow(env: NodeJS.ProcessEnv = process.env): { from: number; to: number } {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(env.ONLINE_INDEX_WINDOW ?? "");
  if (m) {
    const from = Number(m[1]);
    const to = Number(m[2]);
    if (from >= 0 && to <= 24 && from < to) return { from, to };
  }
  return { from: 3, to: 5 };
}

/** Giờ (0–23) theo giờ Việt Nam của một thời điểm. Việt Nam không đổi giờ mùa nên cộng thẳng 7 giờ. */
export function vnHourOf(now: Date): number {
  return new Date(now.getTime() + 7 * 3_600_000).getUTCHours();
}

export function inBuildWindow(now: Date, env: NodeJS.ProcessEnv = process.env): boolean {
  const { from, to } = buildWindow(env);
  const h = vnHourOf(now);
  return h >= from && h < to;
}

/** Không bắt đầu dựng trong ngần này phút cuối khung (số tự chọn: bảng "Order" dựng ở máy chưa tới 1 phút, để dư). */
export const LAST_START_MARGIN_MIN = 30;

/** Lúc này có được BẮT ĐẦU một lượt dựng không: trong khung và còn cách cuối khung hơn LAST_START_MARGIN_MIN phút. */
export function canStartBuild(now: Date, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!inBuildWindow(now, env)) return false;
  const { to } = buildWindow(env);
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const minutesLeft = to * 60 - (vn.getUTCHours() * 60 + vn.getUTCMinutes());
  return minutesLeft > LAST_START_MARGIN_MIN;
}

export type IndexState = { valid: boolean; ready: boolean } | null;
/** Việc phải làm với một chỉ mục theo trạng thái hiện có. */
export function planIndexAction(state: IndexState): "build" | "rebuild" | "skip" {
  if (!state) return "build";
  return state.valid && state.ready ? "skip" : "rebuild";
}

export type OnlineIndexResult =
  | { kind: "off" }
  | { kind: "outside-window" }
  | { kind: "locked" }
  | { kind: "nothing" }
  | { kind: "busy"; name: string; longTransactions: number }
  | { kind: "built"; name: string; rebuilt: boolean; ms: number; sizeBytes: number }
  | { kind: "failed"; name: string; error: string };

/** Giao dịch chạy quá ngần này giây thì chưa dựng (CONCURRENTLY phải chờ nó xong). */
const LONG_TRANSACTION_SEC = 30;
/** Chờ khóa tối đa ngần này; quá thì lượt này lỗi, lượt sau thử lại. Số tự chọn. */
const LOCK_TIMEOUT = "120s";
/**
 * Trần thời gian của MỘT câu dựng / gỡ. Đủ rộng cho bảng vài chục triệu dòng, và cùng với LAST_START_MARGIN_MIN bảo đảm
 * một lượt bắt đầu muộn nhất 04:29 kết thúc trước 05:15. Bị cắt thì để lại chỉ mục dở dang — lượt sau gỡ và dựng lại.
 */
export const BUILD_STATEMENT_TIMEOUT_MS = 45 * 60 * 1000;

async function indexState(db: PrismaClient, name: string): Promise<IndexState> {
  const rows = await db.$queryRaw<{ valid: boolean; ready: boolean }[]>`
    SELECT i.indisvalid AS valid, i.indisready AS ready
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = ${name} AND n.nspname = current_schema()`;
  return rows[0] ?? null;
}

/**
 * Một lượt: tìm chỉ mục đầu tiên trong danh sách còn thiếu / dở dang và dựng nó. Không ném — lỗi trả về trong kết quả.
 * `force` bỏ qua khung giờ và công tắc tắt (chạy tay, test). `defs` và `longTransactionSec` để test truyền giá trị riêng.
 */
export async function runOnlineIndexBuild(
  opts: { now?: Date; force?: boolean; defs?: readonly OnlineIndexDef[]; env?: NodeJS.ProcessEnv; longTransactionSec?: number } = {}
): Promise<OnlineIndexResult> {
  const env = opts.env ?? process.env;
  if (!opts.force) {
    if (env.ONLINE_INDEX_BUILD_OFF === "1") return { kind: "off" };
    if (!canStartBuild(opts.now ?? new Date(), env)) return { kind: "outside-window" };
  }
  const defs = opts.defs ?? ONLINE_INDEXES;
  const longSec = Math.max(0, Math.floor(opts.longTransactionSec ?? LONG_TRANSACTION_SEC));
  // Kết nối riêng, đúng MỘT kết nối: SET, khóa tư vấn và câu dựng phải cùng nằm trên nó. Không dựng được chuỗi kết nối
  // có `connection_limit=1` thì dừng — chạy trên bể nhiều kết nối là mất bảo đảm đó.
  const url = laneDatabaseUrl(1, env);
  if (!url || !/[?&]connection_limit=1(&|$)/.test(url)) {
    return { kind: "failed", name: "", error: "không dựng được chuỗi kết nối một kết nối (DATABASE_URL thiếu hoặc không phải postgres)" };
  }
  const db = new PrismaClient({ log: ["error"], datasourceUrl: url });
  let locked = false;
  let settingsChanged = false;
  let current = "";
  try {
    const lock = await db.$queryRaw<{ got: boolean; pid: number }[]>`
      SELECT pg_try_advisory_lock(hashtext('hubsell:online-index')) AS got, pg_backend_pid()::int AS pid`;
    if (!lock[0]?.got) return { kind: "locked" };
    locked = true;
    const lockPid = lock[0].pid;

    for (const def of defs) {
      current = def.name;
      const sql = createIndexSql(def);
      const before = await indexState(db, def.name);
      const action = planIndexAction(before);
      if (action === "skip") continue;

      const busy = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND datname = current_database()
          AND state <> 'idle' AND xact_start < now() - make_interval(secs => ${longSec}::int)`;
      if ((busy[0]?.n ?? 0) > 0) return { kind: "busy", name: def.name, longTransactions: busy[0].n };

      const t0 = Date.now();
      settingsChanged = true;
      await db.$executeRawUnsafe(`SET statement_timeout = ${BUILD_STATEMENT_TIMEOUT_MS}`);
      await db.$executeRawUnsafe(`SET lock_timeout = '${LOCK_TIMEOUT}'`);
      // Kiểm lại TRƯỚC khi chạy câu dài: vẫn là kết nối đang giữ khóa, và giới hạn vừa đặt có hiệu lực trên chính nó.
      const here = await db.$queryRaw<{ pid: number; ms: number }[]>`
        SELECT pg_backend_pid()::int AS pid, (SELECT setting::int FROM pg_settings WHERE name = 'statement_timeout') AS ms`;
      if (here[0]?.pid !== lockPid || here[0]?.ms !== BUILD_STATEMENT_TIMEOUT_MS) {
        return {
          kind: "failed",
          name: def.name,
          error: `kết nối không giữ được cài đặt (kết nối ${lockPid} → ${here[0]?.pid}, giới hạn câu lệnh ${here[0]?.ms} ms) — chuỗi kết nối có đang đi kiểu gộp theo giao dịch không?`,
        };
      }
      if (action === "rebuild") await db.$executeRawUnsafe(`DROP INDEX CONCURRENTLY IF EXISTS "${def.name}"`);
      await db.$executeRawUnsafe(sql);
      const after = await indexState(db, def.name);
      if (!after || !after.valid || !after.ready) {
        return { kind: "failed", name: def.name, error: "dựng xong nhưng chỉ mục không hợp lệ (indisvalid = false)" };
      }
      const size = await db.$queryRaw<{ bytes: bigint }[]>`
        SELECT pg_relation_size(c.oid) AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname = ${def.name} AND n.nspname = current_schema()`;
      return { kind: "built", name: def.name, rebuilt: action === "rebuild", ms: Date.now() - t0, sizeBytes: Number(size[0]?.bytes ?? 0) };
    }
    return { kind: "nothing" };
  } catch (err) {
    return { kind: "failed", name: current, error: String((err as Error)?.message ?? err).replace(/\s+/g, " ").slice(0, 400) };
  } finally {
    // Trả cài đặt về mặc định TRƯỚC khi đóng: không dựa vào việc bộ gộp kết nối có dọn phiên hay không.
    if (settingsChanged) {
      await db.$executeRawUnsafe(`RESET statement_timeout`).catch(() => undefined);
      await db.$executeRawUnsafe(`RESET lock_timeout`).catch(() => undefined);
    }
    if (locked) await db.$executeRaw`SELECT pg_advisory_unlock(hashtext('hubsell:online-index'))`.catch(() => undefined);
    await db.$disconnect().catch(() => undefined);
  }
}

/** Dòng log của một kết quả; null = không đáng ghi (ngoài khung giờ, không còn gì để dựng…). */
export function onlineIndexLogLine(r: OnlineIndexResult): string | null {
  switch (r.kind) {
    case "built":
      return `[Chỉ mục] ĐÃ DỰNG "${r.name}"${r.rebuilt ? " (gỡ bản dở dang rồi dựng lại)" : ""}: ${(r.ms / 1000).toFixed(1)} giây, ${(r.sizeBytes / 1_048_576).toFixed(1)} MB`;
    case "busy":
      return `[Chỉ mục] hoãn "${r.name}": còn ${r.longTransactions} giao dịch chạy quá ${LONG_TRANSACTION_SEC} giây — lượt sau thử lại`;
    case "failed":
      return `[Chỉ mục] LỖI khi dựng "${r.name}": ${r.error} — lượt sau thử lại (chỉ mục dở dang sẽ được gỡ)`;
    case "locked":
      return `[Chỉ mục] một phiên khác đang giữ khóa dựng chỉ mục — lượt này bỏ qua`;
    default:
      return null;
  }
}
