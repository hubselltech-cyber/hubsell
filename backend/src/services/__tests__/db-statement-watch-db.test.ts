// ============================================================
// Thước đo câu lệnh trên DB dev (services/db-statement-watch.ts, lát 4.0 — 11/12/2026).
// DB dev không nạp pg_stat_statements → test dựng một BẢNG GIẢ cùng cột làm nguồn, chạy đúng câu
// lệnh thật: chênh so với mốc, gộp dạng câu, mục bị đẩy ra rồi vào lại, xếp hạng, tổng, dọn mẫu cũ.
// Mốc thời gian dùng năm 2001 để không đụng mẫu thật (nếu có) trên DB dev; riêng dòng mốc
// (db_statement_baseline, một dòng) bị xóa trước và sau khi chạy — DB dev không có máy đo thật nên không mất gì.
// Chưa áp migration 20261211230000_db_statement_watch → BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { readStatementReport, runStatementWatch } from "../db-statement-watch";

const FAKE = "pgss_fake_statement_watch";
const BLOCK = 8192;
const MB = 1024 * 1024;

const ready: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('db_statement_samples')::text AS r`;
    return r[0]?.r != null;
  } catch {
    return false;
  }
})();
if (!ready) console.log("[db-statement-watch-db.test] BỎ QUA: DB dev chưa có bảng db_statement_samples");

type Row = { u?: number; q: number; text: string; calls: number; ms: number; blks: number; otherDb?: boolean };

/** Ghi đè bảng nguồn giả bằng bộ đếm cộng dồn cho trước. */
async function setCounters(rows: Row[]): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE ${FAKE}`);
  for (const r of rows) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO ${FAKE} (userid, dbid, toplevel, queryid, query, calls, total_exec_time, shared_blks_read)
       VALUES ($1::oid, ${r.otherDb ? "1::oid" : "(SELECT oid FROM pg_database WHERE datname = current_database())"},
               true, $2::bigint, $3, $4::bigint, $5::float8, $6::bigint)`,
      r.u ?? 10,
      r.q,
      r.text,
      r.calls,
      r.ms,
      r.blks
    );
  }
}

const samplesOf = (bucketIso: string) =>
  prisma.dbStatementSample.findMany({ where: { bucketStart: new Date(bucketIso) }, orderBy: { rankRead: "asc" } });

describe.skipIf(!ready)("runStatementWatch trên bảng nguồn giả", () => {
  beforeAll(async () => {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${FAKE}`);
    await prisma.$executeRawUnsafe(
      `CREATE TABLE ${FAKE} (userid oid, dbid oid, toplevel boolean, queryid bigint, query text,
         calls bigint, total_exec_time double precision, shared_blks_read bigint)`
    );
    await prisma.dbStatementBaseline.deleteMany({});
    await prisma.dbStatementSample.deleteMany({ where: { bucketStart: { lt: new Date("2002-01-01T00:00:00Z") } } });
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${FAKE}`);
    await prisma.dbStatementBaseline.deleteMany({});
    await prisma.dbStatementSample.deleteMany({ where: { bucketStart: { lt: new Date("2002-01-01T00:00:00Z") } } });
  });

  it("nguồn không tồn tại → unavailable, không ném lỗi", async () => {
    expect(await runStatementWatch({ source: "khong_co_bang_nay" })).toEqual({ kind: "unavailable" });
  });

  it("lần đầu chỉ đặt mốc; giờ sau ghi đúng phần CHÊNH, gộp dạng câu, xếp hạng và tổng", async () => {
    await setCounters([
      { q: 1, text: 'SELECT * FROM "Order" WHERE id IN ($1, $2)', calls: 100, ms: 1_000, blks: 1_000 },
      { q: 2, text: 'SELECT * FROM "Order" WHERE id IN ($1, $2, $3)', calls: 50, ms: 500, blks: 500 },
      { q: 3, text: "SELECT pg_boss_stats($1)", calls: 1_000, ms: 9_000, blks: 80_000 },
      { q: 4, text: "SELECT evicted($1)", calls: 500, ms: 5_000, blks: 5_000 },
      { q: 9, text: "SELECT other_db($1)", calls: 1, ms: 1, blks: 1, otherDb: true },
    ]);
    const first = await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T10:02:00Z") });
    expect(first).toEqual({ kind: "baseline", reason: "first", entries: 4 });
    expect(await samplesOf("2001-03-05T10:00:00Z")).toHaveLength(0);

    await setCounters([
      // Hai độ dài danh sách IN của cùng một câu: +10 lượt / +100 khối và +5 lượt / +50 khối.
      { q: 1, text: 'SELECT * FROM "Order" WHERE id IN ($1, $2)', calls: 110, ms: 1_200, blks: 1_100 },
      { q: 2, text: 'SELECT * FROM "Order" WHERE id IN ($1, $2, $3)', calls: 55, ms: 600, blks: 550 },
      // +60 lượt, +6.000 khối.
      { q: 3, text: "SELECT pg_boss_stats($1)", calls: 1_060, ms: 9_600, blks: 86_000 },
      // Bị đẩy khỏi pg_stat_statements rồi vào lại: số lượt NHỎ hơn mốc → chênh = số hiện tại.
      { q: 4, text: "SELECT evicted($1)", calls: 3, ms: 30, blks: 40 },
      // Mục mới hẳn trong giờ.
      { q: 5, text: "SELECT brand_new($1)", calls: 7, ms: 7_000, blks: 0 },
      // Không gọi lượt nào trong giờ → không vào mẫu.
      { q: 6, text: "SELECT idle($1)", calls: 0, ms: 0, blks: 0 },
      { q: 9, text: "SELECT other_db($1)", calls: 999, ms: 999, blks: 999_999, otherDb: true },
    ]);
    const second = await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T11:01:00Z") });
    expect(second).toMatchObject({ kind: "sample", windowSec: 59 * 60, entries: 6, inserted: 4 });

    const rows = await samplesOf("2001-03-05T10:00:00Z");
    const byText = { get: (prefix: string) => rows.find((r) => r.sample.startsWith(prefix)) };
    expect(rows.map((r) => r.rankRead)).toEqual([1, 2, 3, 4]);

    const boss = byText.get("SELECT pg_boss_stats")!;
    expect([Number(boss.calls), boss.execMs, Number(boss.readBytes), boss.rankRead]).toEqual([60, 600, 6_000 * BLOCK, 1]);

    const inList = byText.get('SELECT * FROM "Order"')!;
    expect([Number(inList.calls), inList.execMs, Number(inList.readBytes), inList.rankRead]).toEqual([15, 300, 150 * BLOCK, 2]);

    const evicted = byText.get("SELECT evicted($1)")!;
    expect([Number(evicted.calls), evicted.execMs, Number(evicted.readBytes)]).toEqual([3, 30, 40 * BLOCK]);

    const fresh = byText.get("SELECT brand_new($1)")!;
    expect([Number(fresh.calls), Number(fresh.readBytes), fresh.rankTime]).toEqual([7, 0, 1]);

    // Tổng cả giờ lặp trên mọi dòng: 60 + 15 + 3 + 7 lượt; 6.000 + 150 + 40 khối.
    for (const r of rows) {
      expect(Number(r.totalCalls)).toBe(85);
      expect(Number(r.totalReadBytes)).toBe(6_190 * BLOCK);
      expect(r.totalExecMs).toBe(7_930);
      expect(r.windowSec).toBe(59 * 60);
    }
  });

  it("hỏi lại trong cùng giờ → bỏ qua, không thêm dòng", async () => {
    expect(await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T11:30:00Z") })).toEqual({ kind: "skip" });
    expect(await samplesOf("2001-03-05T11:00:00Z")).toHaveLength(0);
  });

  it("worker nghỉ 3 giờ → chỉ đặt lại mốc; giờ kế tiếp đo từ mốc mới", async () => {
    const gap = await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T14:03:00Z") });
    expect(gap).toEqual({ kind: "baseline", reason: "gap", entries: 6 });

    await setCounters([{ q: 3, text: "SELECT pg_boss_stats($1)", calls: 1_070, ms: 9_700, blks: 87_000 }]);
    const next = await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T15:02:00Z") });
    expect(next).toMatchObject({ kind: "sample", inserted: 1 });
    const rows = await samplesOf("2001-03-05T14:00:00Z");
    expect(rows).toHaveLength(1);
    expect([Number(rows[0].calls), Number(rows[0].readBytes)]).toEqual([10, 1_000 * BLOCK]);
  });

  it("mẫu quá 14 ngày bị dọn trong lượt ghi mẫu kế tiếp", async () => {
    await prisma.dbStatementSample.create({
      data: {
        bucketStart: new Date("2001-01-01T00:00:00Z"),
        windowSec: 3600,
        shape: "cu",
        sample: "SELECT cu",
        calls: 1n,
        execMs: 1,
        readBytes: 1n,
        rankRead: 1,
        rankTime: 1,
        totalCalls: 1n,
        totalExecMs: 1,
        totalReadBytes: 1n,
      },
    });
    await setCounters([{ q: 3, text: "SELECT pg_boss_stats($1)", calls: 1_080, ms: 9_800, blks: 87_500 }]);
    await runStatementWatch({ source: FAKE, now: new Date("2001-03-05T16:01:00Z") });
    expect(await samplesOf("2001-01-01T00:00:00Z")).toHaveLength(0);
    expect(await samplesOf("2001-03-05T15:00:00Z")).toHaveLength(1);
  });

  it("readStatementReport: giờ gần nhất, giờ nặng nhất, 24 giờ; tỷ lệ tính trên tổng cả khoảng", async () => {
    const now = new Date("2001-03-05T16:30:00Z");

    const last = await readStatementReport("last", "read", now);
    expect(last.from).toBe("2001-03-05T15:00:00.000Z");
    expect(last.to).toBe("2001-03-05T16:00:00.000Z");
    expect(last.hours).toBe(1);
    expect(last.rows).toHaveLength(1);
    expect(last.rows[0]).toMatchObject({ calls: 10, readMb: +((500 * BLOCK) / MB).toFixed(1), readShare: 100 });
    expect(last.baselineAt).toBe("2001-03-05T16:01:00.000Z");

    // Giờ nặng nhất trong 24 giờ = giờ 10:00 (6.190 khối).
    expect(last.peak).toEqual({ bucketStart: "2001-03-05T10:00:00.000Z", readMb: +((6_190 * BLOCK) / MB).toFixed(1) });
    const peak = await readStatementReport("peak", "read", now);
    expect(peak.from).toBe("2001-03-05T10:00:00.000Z");
    expect(peak.rows.map((r) => r.sample.split(/[ (]/).slice(0, 4).join(" "))).toEqual([
      "SELECT pg_boss_stats $1)",
      'SELECT * FROM "Order"',
      "SELECT evicted $1)",
      "SELECT brand_new $1)",
    ]);
    expect(peak.rows[0]).toMatchObject({ calls: 60, avgMs: 10, readShare: 96.9, mbPerCall: +((100 * BLOCK) / MB).toFixed(2) });
    expect(peak.totalCalls).toBe(85);

    // Xếp theo thời gian chạy: câu mới 7 giây đứng đầu.
    const byTime = await readStatementReport("peak", "time", now);
    expect(byTime.rows[0].sample).toBe("SELECT brand_new($1)");
    expect(byTime.rows[0].timeShare).toBe(88.3);

    // 24 giờ: ba giờ có mẫu (10h, 14h, 15h); pg_boss_stats lọt nhóm đầu cả ba giờ.
    const day = await readStatementReport("24h", "read", now);
    expect(day.hours).toBe(3);
    expect(day.rows[0]).toMatchObject({ calls: 80, hours: 3 });
    expect(day.totalReadMb).toBe(+(((6_190 + 1_000 + 500) * BLOCK) / MB).toFixed(1));
  });

  it("chưa có mẫu nào trong khoảng → báo rỗng, không ném lỗi", async () => {
    const r = await readStatementReport("24h", "read", new Date("2001-06-01T00:00:00Z"));
    expect(r).toMatchObject({ from: null, hours: 0, rows: [], peak: null });
  });
});
