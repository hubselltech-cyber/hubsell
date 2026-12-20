// ============================================================
// TỔNG QUAN — hai nguồn số phải cho CÙNG bộ tổng (lib/overview-totals.ts).
//   Đường cũ:  overviewTotalsFromRows(computePnlRow(đơn)...)
//   Đường mới: overviewTotalsFromLedger(nhóm active của sổ, bảng bóc GROUP BY)
// Logic THUẦN, không DB.
// ============================================================

import { describe, expect, it } from "vitest";
import {
  buildLedgerRows,
  summarizeLedgerRowsInMemory,
  type OrderLedgerRow,
} from "../order-ledger";
import { computePnlRow } from "../pnl-formula";
import {
  adsChargedRowsOf,
  emptyChannelTotals,
  overviewTotalsFromLedger,
  overviewTotalsFromRows,
  type LedgerOverviewBreakdown,
  type OverviewTotals,
} from "../overview-totals";
import { countsAsRevenue, salesSourceOf, type SalesSource } from "../finance-definitions";
import { FIXTURE_ORDERS } from "./ledger-order-fixture";

/** Bảng bóc GROUP BY như services/order-ledger.ts làm trong database, cộng trong RAM từ dòng sổ. */
function breakdownInMemory(rows: OrderLedgerRow[]): LedgerOverviewBreakdown {
  const byChannelId: LedgerOverviewBreakdown["byChannelId"] = new Map();
  const byDay: LedgerOverviewBreakdown["byDay"] = new Map();
  for (const r of rows) {
    if (!r.countsAsRevenue) continue;
    const ch = byChannelId.get(r.channelId) ?? emptyChannelTotals();
    ch.count += 1;
    ch.revenueGross += r.revenueGross;
    ch.adsCharged += r.feeGmvMax - r.feeGmvMaxVoucher - r.adWalletTopup; // như câu SQL của sổ
    // Như câu SQL của sổ: FILTER (WHERE "feeAffiliate" <> 0) và FILTER (WHERE "feeAffiliate" = 0 AND NOT "isSettled").
    ch.profit += r.profitAfterTax;
    if (r.feeAffiliate !== 0) {
      ch.affiliateCount += 1;
      ch.affiliateRevenue += r.revenueGross;
      ch.affiliateProfit += r.profitAfterTax;
    } else if (!r.isSettled) {
      ch.pendingCount += 1;
      ch.pendingRevenue += r.revenueGross;
      ch.pendingProfit += r.profitAfterTax;
    }
    ch.affiliateFee += r.feeAffiliate;
    byChannelId.set(r.channelId, ch);
    const d = byDay.get(r.createdDate) ?? { count: 0, revenueGross: 0, costSnapshot: 0, platformDeduction: 0 };
    d.count += 1;
    d.revenueGross += r.revenueGross;
    d.costSnapshot += r.costSnapshot;
    d.platformDeduction += r.platformDeduction;
    byDay.set(r.createdDate, d);
  }
  return { byChannelId, byDay };
}

function expectSameTotals(a: OverviewTotals, b: OverviewTotals) {
  const ga = a.active as unknown as Record<string, number>;
  const gb = b.active as unknown as Record<string, number>;
  expect(Object.keys(ga).sort()).toEqual(Object.keys(gb).sort());
  for (const k of Object.keys(ga)) expect(ga[k], `active.${k}`).toBeCloseTo(gb[k], 6);
  for (const m of ["byChannelId", "byDay"] as const) {
    expect([...a[m].keys()].sort(), m).toEqual([...b[m].keys()].sort());
    for (const [k, v] of a[m]) {
      const w = b[m].get(k) as unknown as Record<string, number>;
      for (const [f, x] of Object.entries(v)) expect(x, `${m}.${k}.${f}`).toBeCloseTo(w[f], 6);
    }
  }
}

describe("overviewTotals — đường sổ cái = đường kéo đơn từng đồng", () => {
  const pnlRows = FIXTURE_ORDERS.map((o) => computePnlRow(o));
  const fromRows = overviewTotalsFromRows(pnlRows);
  const ledgerRows = FIXTURE_ORDERS.map((o) => buildLedgerRows(o).order);
  const fromLedger = overviewTotalsFromLedger(summarizeLedgerRowsInMemory(ledgerRows), breakdownInMemory(ledgerRows));

  it("mọi cột của nhóm đơn tính doanh thu, bóc theo gian và theo ngày đều bằng nhau", () => {
    expectSameTotals(fromLedger, fromRows);
  });

  it("chỉ cộng đơn tính doanh thu: bỏ đơn hủy và đơn đang hoàn", () => {
    expect(fromRows.active.count).toBe(7);
    // 6 đơn 369k + đơn g 369k (269k + 2 × 50k)
    expect(fromRows.active.revenueGross).toBe(7 * 369000);
    // Số món: a, b, b2, e mỗi đơn 2 món; f, f2 mỗi đơn 1 món; g 3 món (1 + 2)
    expect(fromRows.active.totalQuantity).toBe(4 * 2 + 2 * 1 + 3);
    expect(fromRows.active.missingCostCount).toBe(2);
    expect(fromRows.byChannelId.get("c1")?.count).toBe(6);
    expect(fromRows.byChannelId.get("c2")?.count).toBe(1);
    expect([...fromRows.byDay.keys()].sort()).toEqual(["2026-09-11", "2026-09-12", "2026-09-20"]);
    expect(fromRows.byDay.get("2026-09-11")?.count).toBe(5);
  });

  it("sàn khấu trừ = Σ (giá trị đơn − tổng tiền sàn báo); Σ theo ngày = Σ theo gian = tổng", () => {
    const expected = pnlRows
      .filter((r) => fromRows.byChannelId.has(r.channelId))
      .filter((r) => r.shippingStatus !== "CANCELLED" && !["AWAITING", "RECEIVED", "DAMAGED"].includes(r.returnStatus))
      .reduce((s, r) => s + (r.revenueGross - r.platformRevenue), 0);
    expect(fromLedger.active.platformDeduction).toBeCloseTo(expected, 6);
    const sumDay = [...fromLedger.byDay.values()].reduce((s, d) => s + d.platformDeduction, 0);
    expect(sumDay).toBeCloseTo(fromLedger.active.platformDeduction, 6);
    const sumRevCh = [...fromLedger.byChannelId.values()].reduce((s, d) => s + d.revenueGross, 0);
    expect(sumRevCh).toBeCloseTo(fromLedger.active.revenueGross, 6);
    const sumCount = [...fromLedger.byDay.values()].reduce((s, d) => s + d.count, 0);
    expect(sumCount).toBe(fromLedger.active.count);
  });

  it("adsChargedRowsOf: mỗi gian một dòng Σ tiền quảng cáo sàn thu trong đơn (đầu vào của platformAdsSpend)", () => {
    const rows = adsChargedRowsOf(fromLedger);
    expect(rows.map((r) => r.channelId).sort()).toEqual(["c1", "c2"]);
    // c1 không bị thu; đơn g của c2 có 5.000 đ nạp ví quảng cáo trích từ đơn (âm = sàn đã thu).
    expect(Object.fromEntries(rows.map((r) => [r.channelId, r.adsCharged]))).toEqual({ c1: 0, c2: -5000 });
  });

  it("nguồn bán: liên kết + chờ quyết toán + shop tự bán = tổng của gian; Σ phí liên kết theo gian = tổng phí của kỳ", () => {
    // Bộ mẫu có đủ ba nhóm thì phép so mới có nghĩa.
    const all = [...fromLedger.byChannelId.values()];
    expect(all.reduce((s, c) => s + c.affiliateCount, 0)).toBeGreaterThan(0);
    expect(all.reduce((s, c) => s + c.pendingCount, 0)).toBeGreaterThan(0);
    for (const [channelId, c] of fromLedger.byChannelId) {
      const rows = pnlRows.filter((r) => r.channelId === channelId && countsAsRevenue(r));
      const of = (src: SalesSource) => rows.filter((r) => salesSourceOf(r) === src);
      expect(c.affiliateCount, `${channelId} đơn liên kết`).toBe(of("AFFILIATE").length);
      expect(c.pendingCount, `${channelId} đơn chờ quyết toán`).toBe(of("PENDING").length);
      expect(c.count - c.affiliateCount - c.pendingCount, `${channelId} đơn tự bán`).toBe(of("OWN").length);
      const rev = (src: SalesSource) => of(src).reduce((s, r) => s + r.revenueGross, 0);
      expect(c.affiliateRevenue).toBeCloseTo(rev("AFFILIATE"), 6);
      expect(c.pendingRevenue).toBeCloseTo(rev("PENDING"), 6);
      expect(c.revenueGross - c.affiliateRevenue - c.pendingRevenue).toBeCloseTo(rev("OWN"), 6);
      // Lãi đơn hàng: ba nhóm cộng lại = Σ profitAfterTax của gian (cùng số với Lãi/Lỗ thực hiện).
      const prof = (src: SalesSource) => of(src).reduce((s, r) => s + r.profitAfterTax, 0);
      expect(c.affiliateProfit).toBeCloseTo(prof("AFFILIATE"), 6);
      expect(c.pendingProfit).toBeCloseTo(prof("PENDING"), 6);
      expect(c.profit - c.affiliateProfit - c.pendingProfit).toBeCloseTo(prof("OWN"), 6);
      expect(c.profit).toBeCloseTo(rows.reduce((s, r) => s + r.profitAfterTax, 0), 6);
    }
    // Hoa hồng của thẻ nguồn = lát "Phí tiếp thị liên kết" ở Cơ cấu chi phí (cùng cột sổ).
    expect(all.reduce((s, c) => s + c.affiliateFee, 0)).toBeCloseTo(fromLedger.active.feeAffiliate, 6);
    expect(fromLedger.active.feeAffiliate).not.toBe(0);
  });

  it("tập rỗng → mọi số 0", () => {
    const e = overviewTotalsFromRows([]);
    expect(e.active.count).toBe(0);
    expect(e.active.revenueGross).toBe(0);
    expect(e.byDay.size).toBe(0);
  });
});
