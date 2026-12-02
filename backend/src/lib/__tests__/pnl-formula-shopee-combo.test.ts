// ============================================================
// computePnlRow — ĐƠN SHOPEE CÓ DÒNG HÀNG GIÁ 0 (combo / deal mua kèm): "Giá trị
// đơn hàng" lấy từ sao kê thay vì Σ dòng (sổ v5, 02/12/2026, anh Trung duyệt —
// docs/DONG-TIEN-TONG-GIA-TRI-SAN-PHAM-KHAO-SAT-29-10.md mục 18–19).
// Số mẫu = đơn THẬT đo trên prod 02/12 (mã đơn rút còn 5 ký tự cuối).
// ============================================================
import { ShippingStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { computePnlRow } from "../pnl-formula";
import { computeGrossDeductions } from "../cash-flow-totals";
import { buildLedgerRows } from "../order-ledger";
import { aggregateDeclaration } from "../../services/tax-declaration";
import { D, mkOrder } from "./ledger-order-fixture";

const line = (id: string, quantity: number, price: number, originalPrice: number) => ({
  id, channelSku: id, quantity, price: D(price), originalPrice: D(originalPrice), costPriceAtSale: D(50000),
});

/** Đơn 524AD: 6 món × 195.000 mua theo combo — API đơn trả giá dòng 0. */
const comboOrder = (over: Record<string, unknown> = {}) =>
  mkOrder({
    isSettled: true, totalAmount: D(1065166), actualPayout: D(845745),
    serviceFee: D(0), fixedFee: D(250560), taxWithheld: D(16695),
    shopeeOriginalPrice: D(1170000), shopeeSellerDiscount: D(57000), shopeeBundleDiscount: D(15000),
    items: [line("i1", 6, 0, 195000)],
    ...over,
  });

describe("computePnlRow — Shopee đơn combo / mua kèm lấy giá trị từ sao kê", () => {
  it("đơn combo cả đơn giá 0: Giá trị = giá gốc − giảm giá SP + combo; combo thành dòng khấu trừ; thác nước đóng", () => {
    const r = computePnlRow(comboOrder());
    expect(r.revenueGross).toBe(1128000); // 1.170.000 − 57.000 + 15.000 (trước: 0)
    expect(r.comboDiscount).toBe(15000);
    expect(r.sellerVoucher).toBe(0);
    expect(r.actualRevenue).toBe(1113000); // giá sau combo
    // Tiền về / lợi nhuận KHÔNG đổi — vẫn theo payout thật
    expect(r.platformRevenue).toBe(845745);
    expect(r.profitAfterTax).toBe(845745 - 6 * 50000);
    // Doanh thu ước tính tái lập từ các cột = payout từng đồng
    expect(r.netRevenue).toBe(845745);
    const gd = computeGrossDeductions([r]);
    expect(gd.grossValue).toBe(1128000);
    expect(gd.feeCombo).toBe(15000);
    expect(gd.feeOther).toBe(0); // trước: −1.113.000 dồn vào "Lệch quyết toán khác"
    expect(gd.items.find((i) => i.key === "combo")?.amount).toBe(15000);
    expect(gd.grossValue - gd.totalDeduction).toBe(gd.actualRevenueTotal);
  });

  it("đơn có cả dòng giá 0 lẫn dòng có giá (RJUWQ6HH): lấy đủ 858.000 thay vì 139.000", () => {
    const r = computePnlRow(
      mkOrder({
        isSettled: true, totalAmount: D(848000), actualPayout: D(601401), serviceFee: D(0), fixedFee: D(233879), taxWithheld: D(12720),
        shopeeOriginalPrice: D(858000), shopeeSellerDiscount: D(10000), shopeeBundleDiscount: D(10000),
        items: [
          line("i1", 1, 0, 235000), line("i2", 1, 0, 195000), line("i3", 1, 0, 190000),
          line("i4", 1, 0, 99000), line("i5", 1, 139000, 139000),
        ],
      })
    );
    expect(r.revenueGross).toBe(858000);
    expect(r.comboDiscount).toBe(10000);
    expect(computeGrossDeductions([r]).feeOther).toBe(0);
  });

  it("cột combo ÂM (sàn trả order_selling_price = 0, đơn WN8G9): combo coi 0, giá trị = giá gốc − giảm giá", () => {
    const r = computePnlRow(
      mkOrder({
        isSettled: true, totalAmount: D(563300), actualPayout: D(495375), serviceFee: D(0), fixedFee: D(149800), taxWithheld: D(9825),
        shopeeOriginalPrice: D(660000), shopeeSellerDiscount: D(5000), shopeeBundleDiscount: D(-655000),
        items: [line("i1", 3, 0, 220000)],
      })
    );
    expect(r.revenueGross).toBe(655000);
    expect(r.comboDiscount).toBe(0);
    expect(computeGrossDeductions([r]).feeOther).toBe(0);
  });

  it("deal mua kèm (8PN05): dòng mua kèm giá 0, cột combo 0 → vẫn lấy đủ giá trị", () => {
    const r = computePnlRow(
      mkOrder({
        isSettled: true, actualPayout: D(434380),
        shopeeOriginalPrice: D(620000), shopeeSellerDiscount: D(15000), shopeeBundleDiscount: D(0),
        items: [line("i1", 2, 0, 15000), line("i2", 2, 295000, 295000)],
      })
    );
    expect(r.revenueGross).toBe(605000); // trước: 590.000
    expect(r.comboDiscount).toBe(0);
  });

  it("quà tặng 0 đ: giá gốc − giảm giá = Σ dòng → KHÔNG đổi", () => {
    const r = computePnlRow(
      mkOrder({
        isSettled: true, actualPayout: D(80000),
        shopeeOriginalPrice: D(120000), shopeeSellerDiscount: D(20000), shopeeBundleDiscount: D(0),
        items: [line("i1", 1, 100000, 100000), line("i2", 1, 0, 20000)],
      })
    );
    expect(r.revenueGross).toBe(100000);
    expect(r.comboDiscount).toBe(0);
  });

  it("KHÔNG áp: đơn có hoàn tiền, đơn sàn báo hoàn, đơn hủy, đơn chưa có cột sao kê, đơn không có dòng giá 0", () => {
    // Sao kê sau hoàn đổi nghĩa → giữ Σ dòng (= 0 với đơn combo cả đơn)
    expect(computePnlRow(comboOrder({ refundedAmount: D(100000) })).revenueGross).toBe(0);
    expect(computePnlRow(comboOrder({ platformRefundAmount: D(100000) })).comboDiscount).toBe(0);
    expect(computePnlRow(comboOrder({ shippingStatus: ShippingStatus.CANCELLED })).revenueGross).toBe(0);
    expect(computePnlRow(comboOrder({ shopeeOriginalPrice: null })).revenueGross).toBe(0);
    // Không có dòng giá 0: Σ dòng là chuẩn dù sao kê lệch (27 / 46.323 đơn prod lệch vì lý do khác)
    const normal = computePnlRow(
      mkOrder({
        shopeeOriginalPrice: D(300000), shopeeSellerDiscount: D(20000), shopeeBundleDiscount: D(0),
        items: [line("i1", 1, 250000, 300000)],
      })
    );
    expect(normal.revenueGross).toBe(250000);
  });

  it("sổ cái: cột comboDiscount được ghi; dòng hàng đơn combo vẫn chia đều (cấp dòng chưa đổi — lát S2)", () => {
    const { order, lines } = buildLedgerRows(comboOrder());
    expect(order.revenueGross).toBe(1128000);
    expect(order.comboDiscount).toBe(15000);
    expect(order.actualRevenue).toBe(1113000);
    expect(lines).toHaveLength(1);
    expect(lines[0].lineGross).toBe(0); // hòa vốn quảng cáo (lineGross > 0) chưa thấy đơn combo
    expect(lines[0].revenueGross).toBe(1128000);
  });

  it("tờ khai thuế: combo gộp vào cột Giảm giá người bán, doanh thu tính thuế = giá sau combo", () => {
    const r = computePnlRow(comboOrder());
    const [row] = aggregateDeclaration([
      {
        channelName: r.channelName, shippingStatus: r.shippingStatus, isSettled: r.isSettled,
        revenueGross: r.revenueGross, sellerVoucher: r.sellerVoucher, comboDiscount: r.comboDiscount,
        refundedAmount: r.refundedAmount, platformTax: r.platformTax,
      },
    ]);
    expect(row.grossRevenue).toBe(1128000);
    expect(row.sellerVoucher).toBe(15000);
    expect(row.taxableRevenue).toBe(1113000); // trước: 0 — đơn combo không vào tờ khai
  });
});
