// ============================================================
// SỔ DOANH THU THEO NGÀY trên DB dev (14/12/2026): gom theo (ngày, gian) phải
// cộng lại ra ĐÚNG bảng kê khai theo sàn của cùng kỳ — hai nơi đọc chung một
// tập đơn (declarationSourceSql), ở cả hai cơ sở cắt kỳ. Kèm ca thuần của
// buildRevenueBookRows và ca lọc theo gian.
// Chưa áp migration sổ cái → phần DB tự BỎ QUA.
// ============================================================

import "./load-env";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { ensureParityDataset } from "./parity-seed";
import { ensureLedgerFresh, ledgerDeclarationByChannel, ledgerRevenueBookDaily } from "../../services/order-ledger";
import { periodRange, type DeclarationPeriod } from "../../services/tax-declaration";
import { buildRevenueBook, buildRevenueBookRows, rangeDays } from "../../services/tax-revenue-book";
import { parseDateRange } from "../../lib/date-range";

const ledgerReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('order_ledger')::text AS r`;
    if (r[0]?.r == null) return false;
  } catch {
    return false;
  }
  await ensureParityDataset();
  return true;
})();
if (!ledgerReady) {
  console.log("[tax-revenue-book-db.test] BỎ QUA: DB dev chưa có bảng order_ledger");
}

const near = (x: number, y: number, tol = 0.01) => Math.abs(x - y) <= tol;
const ORIGINAL_BASIS = process.env.TAX_DECLARATION_BY_DELIVERED;

describe("Sổ doanh thu — hàm thuần", () => {
  it("rangeDays đếm cả hai đầu theo ngày Việt Nam", () => {
    expect(rangeDays(parseDateRange({ from: "2026-01-01", to: "2026-01-01" })!)).toBe(1);
    expect(rangeDays(parseDateRange({ from: "2026-01-01", to: "2026-12-31" })!)).toBe(365);
    expect(rangeDays(parseDateRange({ from: "2028-01-01", to: "2028-12-31" })!)).toBe(366);
  });

  it("làm tròn từng dòng, tổng = Σ các dòng đã làm tròn, bỏ dòng 0 đơn, gắn tên gian", () => {
    const base = {
      channelName: "SHOPEE",
      unsettledCount: 0,
      missingDeliveredAt: 0,
      sellerVoucher: 0,
      refundedAmount: 0,
      taxWithheldActual: 0,
      taxWithheldEstimated: 0,
    };
    const out = buildRevenueBookRows(
      [
        { ...base, day: "2026-10-01", channelId: "a", orderCount: 2, grossRevenue: 100.4, taxableRevenue: 100.4 },
        { ...base, day: "2026-10-01", channelId: "b", orderCount: 1, grossRevenue: 50.4, taxableRevenue: 50.4, missingDeliveredAt: 1 },
        { ...base, day: "2026-10-02", channelId: "a", orderCount: 0, grossRevenue: 0, taxableRevenue: 0 },
      ],
      new Map([["a", "Gian A"]])
    );
    expect(out.rows.map((r) => [r.day, r.shopName, r.taxableRevenue])).toEqual([
      ["2026-10-01", "Gian A", 100],
      ["2026-10-01", "", 50],
    ]);
    expect(out.total.taxableRevenue).toBe(150); // 100 + 50, không phải round(150,8) = 151
    expect(out.total.orderCount).toBe(3);
    expect(out.missingDeliveredAt).toBe(1);
  });
});

describe.skipIf(!ledgerReady)("Sổ doanh thu theo ngày = bảng kê khai theo sàn (DB dev)", () => {
  afterAll(() => {
    if (ORIGINAL_BASIS === undefined) delete process.env.TAX_DECLARATION_BY_DELIVERED;
    else process.env.TAX_DECLARATION_BY_DELIVERED = ORIGINAL_BASIS;
  });

  async function owners(): Promise<string[]> {
    const ids = (await prisma.channel.findMany({ distinct: ["userId"], select: { userId: true } })).map((c) => c.userId);
    for (const userId of ids) {
      const fresh = await ensureLedgerFresh({ userId }, undefined, { maxInline: 20_000 });
      expect(fresh.dirty, `${userId} còn dòng bẩn`).toBe(0);
    }
    return ids;
  }

  const NUM_KEYS = ["grossRevenue", "sellerVoucher", "refundedAmount", "taxableRevenue", "taxWithheldActual", "taxWithheldEstimated"] as const;

  for (const basis of ["delivered", "created"] as const) {
    it(`cắt theo ${basis === "delivered" ? "NGÀY GIAO" : "ngày tạo"}: Σ (ngày, gian) = từng sàn của bảng kê khai`, { timeout: 300_000 }, async () => {
      const year = new Date().getUTCFullYear();
      const periods: DeclarationPeriod[] = [
        { year, quarter: 1 }, { year, quarter: 2 }, { year, quarter: 3 }, { year, quarter: 4 }, { year, quarter: null },
        { year: year - 1, quarter: null },
      ];
      let nonEmpty = 0;
      for (const userId of await owners()) {
        const scope = { userId };
        for (const period of periods) {
          const label = `${userId} ${basis} ${period.year}-${period.quarter ?? "năm"}`;
          const range = periodRange(period);
          const [decl, daily] = await Promise.all([
            ledgerDeclarationByChannel(scope, range, basis),
            ledgerRevenueBookDaily(scope, range, basis),
          ]);
          // Ngày của mọi dòng nằm trong kỳ, thứ tự tăng dần, không trùng (ngày, gian).
          const from = `${period.year}-${period.quarter ? String((period.quarter - 1) * 3 + 1).padStart(2, "0") : "01"}-01`;
          const seen = new Set<string>();
          let prev = "";
          for (const r of daily) {
            expect(r.day >= from, `${label} ngày ${r.day} trước kỳ`).toBe(true);
            expect(r.day.slice(0, 4), `${label} ngày ${r.day} khác năm`).toBe(String(period.year));
            expect(`${r.day}|${r.channelId}` >= prev, `${label} sai thứ tự`).toBe(true);
            prev = `${r.day}|${r.channelId}`;
            expect(seen.has(prev), `${label} trùng dòng ${prev}`).toBe(false);
            seen.add(prev);
          }
          // Cộng theo sàn rồi so với bảng kê khai.
          const bySan = new Map<string, Record<string, number>>();
          for (const r of daily) {
            const t = bySan.get(r.channelName) ?? { orderCount: 0, unsettledCount: 0, missing: 0, ...Object.fromEntries(NUM_KEYS.map((k) => [k, 0])) };
            t.orderCount += r.orderCount;
            t.unsettledCount += r.unsettledCount;
            t.missing += r.missingDeliveredAt;
            for (const k of NUM_KEYS) t[k] += r[k];
            bySan.set(r.channelName, t);
          }
          expect([...bySan.keys()].sort(), `${label} danh sách sàn`).toEqual(decl.rows.map((r) => r.channelName).sort());
          let missing = 0;
          for (const d of decl.rows) {
            const t = bySan.get(d.channelName)!;
            missing += t.missing;
            expect(t.orderCount, `${label} ${d.channelName} số đơn`).toBe(d.orderCount);
            expect(t.unsettledCount, `${label} ${d.channelName} đơn chưa đối soát`).toBe(d.unsettledCount);
            for (const k of NUM_KEYS) {
              expect(near(t[k], d[k]), `${label} ${d.channelName} ${k}: sổ ngày ${t[k]} ≠ kê khai ${d[k]}`).toBe(true);
            }
          }
          expect(missing, `${label} missingDeliveredAt`).toBe(decl.missingDeliveredAt);
          if (daily.length > 0) nonEmpty += 1;
        }
      }
      expect(nonEmpty).toBeGreaterThan(0);
    });
  }

  it("lọc một gian: chỉ ra dòng của gian đó, tổng = Σ dòng; gian của chủ khác → rỗng", { timeout: 120_000 }, async () => {
    delete process.env.TAX_DECLARATION_BY_DELIVERED;
    const year = new Date().getUTCFullYear();
    const range = periodRange({ year, quarter: null });
    let checked = 0;
    const all = await owners();
    for (const userId of all) {
      const whole = await buildRevenueBook(userId, { userId }, range);
      expect(whole.ledgerPending).toBe(0);
      const first = whole.rows[0];
      if (!first) continue;
      const one = await buildRevenueBook(userId, { userId, id: first.channelId }, range);
      expect(one.rows.length).toBeGreaterThan(0);
      expect(one.rows.every((r) => r.channelId === first.channelId)).toBe(true);
      const expected = whole.rows.filter((r) => r.channelId === first.channelId);
      expect(one.rows).toEqual(expected);
      expect(one.total.taxableRevenue).toBe(expected.reduce((s, r) => s + r.taxableRevenue, 0));
      expect(one.range).toEqual({ from: `${year}-01-01`, to: `${year}-12-31` });
      // Lũy kế năm so ngưỡng là của TOÀN SHOP: lọc một gian không làm nó nhỏ đi; sổ cả năm
      // không lọc thì lũy kế = tổng sổ (lệch tối đa 1 đồng mỗi dòng do làm tròn từng dòng).
      expect(one.annual).toEqual(whole.annual);
      expect(whole.annual.year).toBe(year);
      expect(whole.annual.threshold).toBe(1_000_000_000);
      expect(Math.abs(whole.annual.taxableRevenueToDate - whole.total.taxableRevenue)).toBeLessThanOrEqual(whole.rows.length);
      // Gian của chủ shop khác không lọt vào sổ của chủ này.
      const other = all.find((o) => o !== userId);
      if (other) {
        const leak = await buildRevenueBook(other, { userId: other, id: first.channelId }, range);
        expect(leak.rows).toEqual([]);
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
