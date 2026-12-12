// ============================================================
// buildOrderPnlStatement — bảng lãi / lỗ của MỘT đơn (tab "Lãi lỗ đơn hàng" trên app,
// 10/12/2026, docs/MOBILE-LAI-LO-DON-HANG.md).
//
// Điều phải giữ ở MỌI ca:
//   Giá trị đơn hàng + Σ nhóm = Tiền sàn trả về = computePnlRow.platformRevenue
//   Tiền sàn trả về + Giá vốn (âm) = Lợi nhuận   = computePnlRow.profitAfterTax
//   Σ dòng nhỏ của một nhóm = tổng nhóm (nhóm không có dòng nhỏ thì thôi)
// ============================================================
import { ChannelName, ReturnSolution, ReturnStatus, ShippingStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { mapTiktokBreakdownToSettlement } from "../../integrations/tiktok/settlements";
import type { TikTokTxBreakdown } from "../../integrations/tiktok/client";
import { buildOrderPnlStatement, type OrderPnlStatement } from "../order-pnl-statement";
import { computePnlRow, type PnlOrder } from "../pnl-formula";
import { D, mkOrder, type OrderOverride } from "./ledger-order-fixture";

const order = (over: OrderOverride = {}) => mkOrder(over) as unknown as PnlOrder;

/** Ba đẳng thức phải đúng với mọi đơn — trả lại bảng để ca test soi tiếp. */
function closes(o: PnlOrder): OrderPnlStatement {
  const s = buildOrderPnlStatement(o);
  const row = computePnlRow(o);
  const sectionSum = s.sections.reduce((sum, x) => sum + x.total, 0);
  expect(s.orderValue + sectionSum).toBeCloseTo(row.platformRevenue, 2);
  expect(s.payout).toBe(row.platformRevenue);
  expect(s.profit).toBe(row.profitAfterTax);
  expect(s.payout + s.cost.total).toBeCloseTo(s.profit, 2);
  for (const section of s.sections) {
    if (section.lines.length === 0) continue;
    expect(section.lines.reduce((sum, l) => sum + l.amount, 0)).toBeCloseTo(section.total, 2);
  }
  return s;
}

const section = (s: OrderPnlStatement, key: string) => s.sections.find((x) => x.key === key);
const labels = (s: OrderPnlStatement, key: string) => section(s, key)?.lines.map((l) => l.label) ?? [];

describe("buildOrderPnlStatement — Shopee", () => {
  it("đơn đã đối soát: phí tách đúng tên, không có dòng chốt, lãi = tiền về − giá vốn", () => {
    // Đơn trong ảnh anh Trung 10/12: 249.000, phí 47.559 + 16.695 + 15.420, thuế 3.735.
    const s = closes(
      order({
        totalAmount: D(194750), sellerVoucher: D(0), fixedFee: D(47559), serviceFee: D(16695),
        paymentFee: D(15420), taxWithheld: D(3735), actualPayout: D(165591),
        items: [{ id: "i1", channelSku: "TC078", price: D(249000), costPriceAtSale: D(120000) }],
      })
    );
    expect(s.status).toBe("settled");
    expect(s.orderValue).toBe(249000);
    expect(section(s, "fee")?.total).toBe(-79674);
    expect(section(s, "fee")?.lines).toEqual([
      { label: "Phí cố định", amount: -47559 },
      { label: "Phí dịch vụ", amount: -16695 },
      { label: "Phí xử lý giao dịch", amount: -15420 },
    ]);
    // Thuế Shopee chỉ có tổng — nhóm không có dòng nhỏ.
    expect(section(s, "tax")).toMatchObject({ total: -3735, lines: [] });
    expect(section(s, "other")).toBeUndefined();
    expect(s.payout).toBe(165591);
    expect(s.cost.total).toBe(-120000);
    expect(s.profit).toBe(45591);
  });

  it("voucher shop, trợ giá sàn, PiShip, affiliate, nạp ví quảng cáo, ship shop chịu → mỗi khoản về đúng nhóm", () => {
    const s = closes(
      order({
        sellerVoucher: D(9000), platformSubsidy: D(4000), sellerProtectionFee: D(2700), affiliateFee: D(11000),
        adWalletTopup: D(5000), shippingFeeActual: D(30000), shipSubsidyPlatform: D(18000), shippingFeeDiff: D(7000),
        // 369.000 − 9.000 + 4.000 − (30.000 + 10.000 + 2.700 + 11.000 + 5.000) − 7.000 − 5.535
        actualPayout: D(292765),
      })
    );
    expect(section(s, "discount")).toMatchObject({ total: -9000, lines: [{ label: "Voucher & xu của shop", amount: -9000 }] });
    expect(section(s, "subsidy")).toMatchObject({ total: 4000, lines: [{ label: "Shopee trợ giá sản phẩm", amount: 4000 }] });
    expect(section(s, "fee")?.total).toBe(-58700);
    expect(labels(s, "fee")).toEqual([
      "Phí cố định", "Phí dịch vụ", "Phí dịch vụ PiShip", "Phí tiếp thị liên kết", "Nạp ví quảng cáo",
    ]);
    expect(section(s, "shipping")?.lines).toEqual([
      { label: "Phí vận chuyển", amount: -30000 },
      { label: "Shopee trợ giá phí vận chuyển", amount: 18000 },
      { label: "Người mua trả / hãng vận chuyển giảm", amount: 5000 },
    ]);
    expect(section(s, "other")).toBeUndefined();
  });

  it("tiền về lệch các cột đã bóc → phần lệch nằm ở nhóm 'Lệch quyết toán khác', bảng vẫn đóng", () => {
    const s = closes(order({ actualPayout: D(310000) })); // các cột cho 323.465
    expect(section(s, "other")).toMatchObject({ label: "Lệch quyết toán khác", total: -13465, lines: [] });
  });

  // --- Tên phí Shopee lưu thêm từ 11/12/2026 (campaignFee, deliveryProtectionFee, payPerSaleFee,
  // taxVatWithheld, taxPitWithheld). Đơn mẫu: 369.000 − 30.000 − 10.000 − 5.535 = 323.465. ---
  const named = (over: OrderOverride, extra: Record<string, unknown>) =>
    ({ ...mkOrder(over), ...extra }) as unknown as PnlOrder;

  it("ba khoản Shopee trừ thêm có tên → nằm ở Phí sàn, không còn nhóm 'Lệch quyết toán khác'", () => {
    const s = closes(
      named(
        { actualPayout: D(313465) },
        { campaignFee: D(3000), deliveryProtectionFee: D(1000), payPerSaleFee: D(6000) }
      )
    );
    expect(section(s, "fee")?.total).toBe(-50000);
    expect(section(s, "fee")?.lines).toEqual([
      { label: "Phí cố định", amount: -30000 },
      { label: "Phí dịch vụ", amount: -10000 },
      { label: "Phí chương trình khuyến mãi", amount: -3000 },
      { label: "Phí bảo hiểm giao hàng", amount: -1000 },
      { label: "Phí quảng cáo theo đơn (Pay Per Sale)", amount: -6000 },
    ]);
    expect(section(s, "other")).toBeUndefined();
    // Lợi nhuận không đổi so với cách tính của trang Lãi/Lỗ thực hiện — closes() đã so.
  });

  it("phần lệch lớn hơn khoản có tên → dời đúng khoản có tên, phần còn lại vẫn là lệch", () => {
    const s = closes(named({ actualPayout: D(310000) }, { campaignFee: D(3000) }));
    expect(section(s, "fee")?.total).toBe(-43000);
    expect(labels(s, "fee")).toContain("Phí chương trình khuyến mãi");
    expect(section(s, "other")).toMatchObject({ total: -10465, lines: [] });
  });

  it("phần lệch KHÔNG đủ chứa khoản có tên → không dời, không tự sinh dòng lệch dương", () => {
    // Không lệch đồng nào.
    const none = closes(named({ actualPayout: D(323465) }, { campaignFee: D(3000) }));
    expect(section(none, "fee")?.total).toBe(-40000);
    expect(labels(none, "fee")).not.toContain("Phí chương trình khuyến mãi");
    expect(section(none, "other")).toBeUndefined();
    // Lệch 1.000 < 3.000.
    const small = closes(named({ actualPayout: D(322465) }, { campaignFee: D(3000) }));
    expect(section(small, "fee")?.total).toBe(-40000);
    expect(section(small, "other")).toMatchObject({ total: -1000, lines: [] });
    // Sàn trả DƯ (lệch dương) cũng không dời.
    const extra = closes(named({ actualPayout: D(325000) }, { payPerSaleFee: D(6000) }));
    expect(section(extra, "fee")?.total).toBe(-40000);
    expect(section(extra, "subsidy") ?? section(extra, "other")).toBeDefined();
  });

  it("thuế Shopee tách GTGT + TNCN khi có cột; thiếu một vế thì có dòng chốt 'Thuế khác'", () => {
    const full = closes(named({}, { taxVatWithheld: D(3690), taxPitWithheld: D(1845) }));
    expect(section(full, "tax")).toMatchObject({
      total: -5535,
      lines: [{ label: "Thuế GTGT", amount: -3690 }, { label: "Thuế TNCN", amount: -1845 }],
    });
    const half = closes(named({}, { taxVatWithheld: D(3690) }));
    expect(section(half, "tax")?.lines).toEqual([
      { label: "Thuế GTGT", amount: -3690 },
      { label: "Thuế khác", amount: -1845 },
    ]);
  });

  it("kênh khác Shopee không đọc ba cột tên phí", () => {
    const s = closes(
      named(
        { actualPayout: D(313465), channel: { channelName: ChannelName.TIKTOK, shopName: "TT", userId: "u1" } },
        { campaignFee: D(3000) }
      )
    );
    expect(labels(s, "fee")).not.toContain("Phí chương trình khuyến mãi");
  });

  // --- Tiền ship người mua trả mà Shopee cộng tạm vào số ước tính khi đơn chưa có phí ship thực tế
  // (khách hỏi 12/12/2026, docs mục 10). Đơn mẫu chưa đối soát: các cột cho 323.465. ---
  const BUYER_SHIP = "Phí vận chuyển người mua trả";
  const pending = (payout: number, income: Record<string, number> | null, extra: Record<string, unknown> = {}) =>
    named({ isSettled: false, actualPayout: D(payout) }, { expectedIncome: income, ...extra });

  it("đơn trong ảnh của khách: +97.000 mang tên 'Phí vận chuyển người mua trả' kèm ghi chú, số không đổi", () => {
    const s = closes(
      named(
        {
          isSettled: false, totalAmount: D(847000), sellerVoucher: D(0), fixedFee: D(160000), serviceFee: D(53000),
          paymentFee: D(65820), taxWithheld: D(15000), actualPayout: D(803180),
          items: [{ id: "i1", channelSku: "BT01", price: D(1000000), costPriceAtSale: D(450000) }],
        },
        {
          taxVatWithheld: D(10000), taxPitWithheld: D(5000),
          expectedIncome: { buyer_paid_shipping_fee: 97000, actual_shipping_fee: 0, estimated_shipping_fee: 176600, escrow_amount: 803180 },
        }
      )
    );
    expect(s.status).toBe("estimated");
    expect(section(s, "other")).toMatchObject({ label: BUYER_SHIP, total: 97000, lines: [] });
    expect(section(s, "other")?.note).toMatch(/chưa có phí vận chuyển thực tế/);
    expect(s.payout).toBe(803180);
    expect(s.profit).toBe(353180);
  });

  it("sàn trả dư NHIỀU HƠN tiền ship người mua trả → một dòng nhỏ có tên, phần còn lại là 'Khoản khác'", () => {
    const s = closes(pending(348465, { buyer_paid_shipping_fee: 20000 }));
    expect(section(s, "other")).toMatchObject({
      label: "Lệch quyết toán khác",
      total: 25000,
      lines: [{ label: BUYER_SHIP, amount: 20000 }, { label: "Khoản khác", amount: 5000 }],
    });
    expect(section(s, "other")?.note).toBeDefined();
  });

  it("kèm khoản phí có tên khép đúng từng đồng → phí về Phí sàn, nhóm còn lại đúng là tiền ship người mua trả", () => {
    // 323.465 + 20.000 − 3.000
    const s = closes(pending(340465, { buyer_paid_shipping_fee: 20000 }, { campaignFee: D(3000) }));
    expect(labels(s, "fee")).toContain("Phí chương trình khuyến mãi");
    expect(section(s, "fee")?.total).toBe(-43000);
    expect(section(s, "other")).toMatchObject({ label: BUYER_SHIP, total: 20000, lines: [] });
  });

  it("KHÔNG gọi tên khi phần sàn trả dư không đủ chứa, đơn đã có phí ship thực tế, đã đối soát, hoặc sàn khác", () => {
    const plain = (s: OrderPnlStatement, total: number) => {
      expect(section(s, "other")).toMatchObject({ label: "Lệch quyết toán khác", total, lines: [] });
      expect(section(s, "other")?.note).toBeUndefined();
    };
    // Trả dư 12.000 < 20.000 và không có khoản phí nào khép được → không tự sinh dòng âm cho cân.
    plain(closes(pending(335465, { buyer_paid_shipping_fee: 20000 })), 12000);
    // Trả dư 12.000, có phí tên 3.000 nhưng 12.000 ≠ 20.000 − 3.000 → cũng không.
    const unfit = closes(pending(335465, { buyer_paid_shipping_fee: 20000 }, { campaignFee: D(3000) }));
    plain(unfit, 12000);
    expect(labels(unfit, "fee")).not.toContain("Phí chương trình khuyến mãi");
    // Bản chụp đã có phí ship thực tế.
    plain(closes(pending(343465, { buyer_paid_shipping_fee: 20000, actual_shipping_fee: 30000 })), 20000);
    // Cột phí ship thực tế của đơn đã có số.
    plain(closes(pending(343465, { buyer_paid_shipping_fee: 20000 }, { shippingFeeActual: D(30000), shipSubsidyPlatform: D(30000) })), 20000);
    // Không có bản chụp ước tính.
    plain(closes(pending(343465, null)), 20000);
    // Đã đối soát.
    plain(closes(named({ actualPayout: D(343465) }, { expectedIncome: { buyer_paid_shipping_fee: 20000 } })), 20000);
    // Sàn khác không đọc bản chụp của Shopee.
    const lazada = closes(
      named(
        { isSettled: false, actualPayout: D(343465), channel: { channelName: ChannelName.LAZADA, shopName: "LZ", userId: "u1" } },
        { expectedIncome: { buyer_paid_shipping_fee: 20000 } }
      )
    );
    expect(lazada.sections.every((x) => x.label !== BUYER_SHIP && x.lines.every((l) => l.label !== BUYER_SHIP))).toBe(true);
  });

  it("không lệch đồng nào thì không sinh nhóm, dù bản chụp có tiền ship người mua trả", () => {
    const s = closes(pending(323465, { buyer_paid_shipping_fee: 20000 }));
    expect(section(s, "other")).toBeUndefined();
  });

  it("sàn chưa báo phí (chưa có tiền về): tạm tính, không bịa phí, lãi = giá trị đơn − giá vốn", () => {
    const s = closes(
      order({ isSettled: false, actualPayout: D(0), fixedFee: D(0), serviceFee: D(0), taxWithheld: D(0), sellerVoucher: D(9000) })
    );
    expect(s.status).toBe("provisional");
    expect(s.sections.map((x) => x.key)).toEqual(["discount"]);
    expect(s.payout).toBe(360000);
    expect(s.profit).toBe(360000 - 171000);
  });

  it("chưa đối soát nhưng sàn đã ước tính tiền về → estimated", () => {
    expect(closes(order({ isSettled: false })).status).toBe("estimated");
  });

  it("đơn combo: giá trị đơn lấy từ sao kê, combo là dòng giảm giá của shop", () => {
    const s = closes(
      order({
        totalAmount: D(1065166), actualPayout: D(845745), serviceFee: D(0), fixedFee: D(250560), taxWithheld: D(16695),
        shopeeOriginalPrice: D(1170000), shopeeSellerDiscount: D(57000), shopeeBundleDiscount: D(15000),
        items: [{ id: "i1", channelSku: "i1", quantity: 6, price: D(0), originalPrice: D(195000), costPriceAtSale: D(50000) }],
      })
    );
    expect(s.orderValue).toBe(1128000);
    expect(section(s, "discount")?.lines).toEqual([{ label: "Combo / mua kèm", amount: -15000 }]);
    expect(section(s, "other")).toBeUndefined();
    expect(s.cost.total).toBe(-300000);
  });

  it("đơn hủy: một nhóm 'không tính doanh thu', tiền về 0, giá vốn thu hồi đủ → lãi 0", () => {
    const s = closes(order({ shippingStatus: ShippingStatus.CANCELLED, isSettled: false, actualPayout: D(0) }));
    expect(s.cancelled).toBe(true);
    expect(s.sections).toEqual([
      { key: "refund", label: "Đơn đã hủy, không tính doanh thu", total: -369000, lines: [] },
    ]);
    expect(s.payout).toBe(0);
    expect(s.cost).toMatchObject({ total: 0, recovered: 171000 });
    expect(s.profit).toBe(0);
  });

  it("đơn hủy mà sàn vẫn trừ phí (tiền về âm) → thêm nhóm 'Phí sàn vẫn trừ dù đơn hủy'", () => {
    const s = closes(order({ shippingStatus: ShippingStatus.CANCELLED, actualPayout: D(-2700), sellerProtectionFee: D(2700) }));
    expect(section(s, "fee")).toMatchObject({ label: "Phí sàn vẫn trừ dù đơn hủy", total: -2700 });
    expect(s.profit).toBe(-2700);
  });

  it("đơn hủy mà sàn còn số ước tính DƯƠNG từ trước khi hủy → tiền về kẹp 0, không hiện phí cũ", () => {
    const s = closes(order({ shippingStatus: ShippingStatus.CANCELLED, isSettled: false }));
    expect(s.sections.map((x) => x.key)).toEqual(["refund"]);
    expect(s.payout).toBe(0);
  });

  it("hoàn tiền một phần, khách giữ hàng: nhóm Hoàn tiền kèm nguồn số; giá vốn vẫn tính đủ", () => {
    const s = closes(
      order({
        returnSolution: ReturnSolution.REFUND_ONLY, returnStatus: ReturnStatus.NONE,
        refundedAmount: D(100000), actualPayout: D(223465),
      })
    );
    expect(s.returnType).toBe("PARTIAL_REFUND");
    expect(section(s, "refund")).toMatchObject({ total: -100000, note: "Số thật trên bản kê của sàn." });
    expect(s.cost.total).toBe(-171000);
  });

  it("trả hàng cả đơn, hàng đã về kho: giá vốn thu hồi, chỉ còn lỗ phần sàn giữ", () => {
    const s = closes(
      order({
        returnSolution: ReturnSolution.RETURN_REFUND, returnStatus: ReturnStatus.RECEIVED_INTACT,
        refundedAmount: D(369000), actualPayout: D(-2700), sellerProtectionFee: D(2700),
        fixedFee: D(0), serviceFee: D(0), taxWithheld: D(0),
      })
    );
    expect(s.returnType).toBe("FULL_RETURN");
    expect(s.cost).toMatchObject({ total: 0, recovered: 171000 });
    expect(s.profit).toBe(-2700);
  });

  it("dòng giá vốn: từng món × số lượng; món có giá bán mà giá vốn 0 gắn cờ thiếu, quà 0 đ thì không", () => {
    const s = closes(
      order({
        items: [
          { id: "i1", channelSku: "A", productName: "Áo", quantity: 2, price: D(134500), costPriceAtSale: D(60000) },
          { id: "i2", channelSku: "B", productName: "Quần", quantity: 1, price: D(100000), costPriceAtSale: D(0) },
          { id: "i3", channelSku: "Q", productName: "Quà tặng", quantity: 1, price: D(0), costPriceAtSale: D(0) },
        ],
      })
    );
    expect(s.cost.missing).toBe(true);
    expect(s.cost.lines.map((l) => [l.sku, l.quantity, l.amount, l.missing])).toEqual([
      ["A", 2, -120000, false],
      ["B", 1, -0, true],
      ["Q", 1, -0, false],
    ]);
    expect(s.cost.total).toBe(-120000);
  });

  it("tên phân loại lấy từ hàm nơi gọi truyền vào, theo thứ tự dòng", () => {
    const s = buildOrderPnlStatement(order(), { variationOf: (i) => ["Đen", "Trắng"][i] });
    expect(s.cost.lines.map((l) => l.variation)).toEqual(["Đen", "Trắng"]);
  });
});

// ------------------------------------------------------------
// TikTok — đi qua ĐÚNG hàm dồn bản kê của lượt đồng bộ, để tên phí ở đây không trôi khỏi cách
// bản kê được dồn vào cột của đơn (integrations/tiktok/settlements.ts).
// ------------------------------------------------------------

const TIKTOK_LINE: TikTokTxBreakdown = {
  type: "ORDER",
  order_id: "586000000000000001",
  revenue_amount: "333200",
  shipping_cost_amount: "-5000",
  fee_tax_amount: "-96000",
  settlement_amount: "232200",
  revenue_breakdown: { subtotal_before_discount_amount: "350000", seller_discount_amount: "-16800" },
  shipping_cost_breakdown: {
    actual_shipping_fee_amount: "-40000",
    customer_paid_shipping_fee_amount: "5000",
    shipping_fee_discount_amount: "30000",
    supplementary_component: {
      platform_shipping_fee_discount_amount: "20000",
      shipping_fee_subsidy_amount: "10000",
      seller_shipping_fee_discount_amount: "0",
    },
  },
  fee_tax_breakdown: {
    fee: {
      platform_commission_amount: "-46648",
      transaction_fee_amount: "-19992",
      vn_fix_infrastructure_fee: "-3000",
      sfp_service_fee_amount: "-9996",
      flash_sales_service_fee_amount: "-2000",
      affiliate_commission_amount_before_pit: "-11760",
      seller_growth_fee_amount: "-1000",
    },
    tax: { local_vat_amount: "-1204", pit_amount: "-400" },
  },
  supplementary_component: { platform_discount_amount: "39200", customer_refund_amount: "0" },
};

function tiktokOrder(lines: TikTokTxBreakdown[], over: OrderOverride = {}): PnlOrder {
  const { detail, order: cols } = mapTiktokBreakdownToSettlement(lines);
  const decimals = (obj: object) =>
    Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === "number" ? D(v) : v]));
  return order({
    channel: { channelName: ChannelName.TIKTOK, shopName: "and.not.or", userId: "u1" },
    totalAmount: D(333200),
    sellerProtectionFee: D(0),
    ...decimals(cols),
    items: [{ id: "i1", channelSku: "TC031", price: D(316400), costPriceAtSale: D(150000) }],
    tiktokSettlement: { estimated: false, estimatedSettlementAt: null, unsettledReason: null, ...decimals(detail) },
    ...over,
  });
}

describe("buildOrderPnlStatement — TikTok có bản kê", () => {
  it("phí mang đúng tên của bản kê, cộng đủ nhóm mà KHÔNG cần dòng chốt", () => {
    const s = closes(tiktokOrder([TIKTOK_LINE]));
    expect(s.orderValue).toBe(333200);
    expect(s.payout).toBe(232200);
    expect(section(s, "fee")?.lines).toEqual([
      { label: "Phí hoa hồng của TikTok Shop", amount: -46648 },
      { label: "Phí giao dịch", amount: -19992 },
      { label: "Phí xử lý đơn hàng", amount: -3000 },
      { label: "Phí dịch vụ Freeship Xtra", amount: -9996 },
      { label: "Phí dịch vụ Flash Sale", amount: -2000 },
      { label: "Phí khác", amount: -1000 },
      { label: "Hoa hồng liên kết", amount: -11760 },
    ]);
    expect(section(s, "tax")?.lines).toEqual([
      { label: "Thuế GTGT do TikTok Shop khấu trừ", amount: -1204 },
      { label: "Thuế TNCN do TikTok Shop khấu trừ", amount: -400 },
    ]);
    expect(section(s, "shipping")?.total).toBe(-5000);
    expect(labels(s, "shipping")).not.toContain("Khoản vận chuyển khác");
    expect(section(s, "other")).toBeUndefined();
    expect(s.profit).toBe(232200 - 150000);
  });

  it("dòng điều chỉnh âm gắn đơn → vào Phí sàn kèm loại điều chỉnh; dương → sàn ghi có", () => {
    const penalty: TikTokTxBreakdown = { type: "LOGISTICS_REIMBURSEMENT", order_id: TIKTOK_LINE.order_id, adjustment_amount: "-7000", settlement_amount: "-7000" };
    const charged = closes(tiktokOrder([TIKTOK_LINE, penalty]));
    expect(labels(charged, "fee")).toContain("Khoản điều chỉnh (LOGISTICS_REIMBURSEMENT)");
    expect(charged.payout).toBe(225200);

    const bonus: TikTokTxBreakdown = { ...penalty, adjustment_amount: "7000", settlement_amount: "7000" };
    const credited = closes(tiktokOrder([TIKTOK_LINE, bonus]));
    expect(section(credited, "subsidy")).toMatchObject({
      total: 7000,
      lines: [{ label: "Khoản điều chỉnh (LOGISTICS_REIMBURSEMENT)", amount: 7000 }],
    });
  });

  it("bản kê là số sàn ước tính (đơn chờ đối soát) → estimated", () => {
    const o = tiktokOrder([TIKTOK_LINE], { isSettled: false });
    (o.tiktokSettlement as { estimated: boolean }).estimated = true;
    expect(closes(o).status).toBe("estimated");
  });

  it("chưa có bản kê: không có dòng phí nào, tạm tính", () => {
    const s = closes(
      order({
        channel: { channelName: ChannelName.TIKTOK, shopName: "and.not.or", userId: "u1" },
        isSettled: false, actualPayout: D(0), fixedFee: D(0), serviceFee: D(0), taxWithheld: D(0),
      })
    );
    expect(s.status).toBe("provisional");
    expect(s.sections).toEqual([]);
  });
});

describe("buildOrderPnlStatement — Lazada và hóa đơn quầy", () => {
  const lazada = { channelName: ChannelName.LAZADA, shopName: "LZ", userId: "u1" };
  const zero = Object.fromEntries(
    [
      "itemRevenue", "shipFee", "shipFeeCustomer", "shipDiscountPlatform", "shipDiscountSeller", "shipFeeReturn",
      "shipFeeAdjustment", "feeFixed", "feeOrderProcessing", "feePayment", "feeCommission", "feeShipSeller",
      "shipSubsidySeller", "feeFreeshipMax", "feeCashbackMax", "feeSponsoredDiscovery", "feeLazadaBonus",
      "bonusLzdCofund", "feeBuyerReview", "feeLazpick", "feeCampaign", "feeAffiliate", "feeInfrastructure",
      "feeOther", "subsidyOther", "sellerVoucher", "vatFee", "incomeTaxFee", "actualPayout",
    ].map((k) => [k, D(0)])
  );

  it("Lazada đã đối soát: tên phí theo sao kê, voucher người bán là giảm giá của shop", () => {
    // Cột của đơn dồn theo integrations/lazada/service.ts: cố định + hoa hồng, thanh toán + xử lý, phần còn lại.
    const s = closes(
      order({
        channel: lazada, totalAmount: D(248000), sellerVoucher: D(0),
        fixedFee: D(24800), paymentFee: D(7960), serviceFee: D(12400), affiliateFee: D(0),
        taxWithheld: D(3625), actualPayout: D(192891),
        items: [{ id: "i1", channelSku: "LZ1", price: D(241676), costPriceAtSale: D(100000) }],
        lazadaSettlement: {
          ...zero, itemRevenue: D(248000), sellerVoucher: D(-6324), feeCommission: D(-24800), feePayment: D(-4960),
          feeOrderProcessing: D(-3000), feeFreeshipMax: D(-12400), vatFee: D(-2417), incomeTaxFee: D(-1208),
          actualPayout: D(192891),
        },
      })
    );
    expect(s.orderValue).toBe(248000);
    expect(section(s, "discount")?.lines).toEqual([{ label: "Voucher & xu của shop", amount: -6324 }]);
    expect(section(s, "fee")?.lines).toEqual([
      { label: "Phí hoa hồng", amount: -24800 },
      { label: "Phí thanh toán", amount: -4960 },
      { label: "Phí xử lý đơn hàng", amount: -3000 },
      { label: "Phí Freeship Max", amount: -12400 },
    ]);
    expect(labels(s, "tax")).toEqual(["Thuế GTGT", "Thuế TNCN"]);
    expect(section(s, "other")).toBeUndefined();
    expect(s.profit).toBe(92891);
  });

  it("Lazada chưa đối soát: không có dòng phí, tạm tính từ số của đơn", () => {
    const s = closes(
      order({
        channel: lazada, isSettled: false, totalAmount: D(248000), actualPayout: D(0),
        fixedFee: D(0), serviceFee: D(0), taxWithheld: D(0),
        items: [{ id: "i1", channelSku: "LZ1", price: D(241676), costPriceAtSale: D(100000) }],
      })
    );
    expect(s.status).toBe("provisional");
    expect(s.sections.map((x) => x.key)).toEqual(["discount"]);
  });

  it("hóa đơn bán tại quầy: chỉ còn giảm giá trên hóa đơn", () => {
    const s = closes(
      order({
        channel: { channelName: ChannelName.OFFLINE, shopName: "Cửa hàng", userId: "u1" },
        sellerVoucher: D(19000), fixedFee: D(0), serviceFee: D(0), taxWithheld: D(0), actualPayout: D(350000),
      })
    );
    expect(s.sections).toEqual([
      { key: "discount", label: "Giảm giá của shop", total: -19000, lines: [{ label: "Giảm giá trên hóa đơn", amount: -19000 }] },
    ]);
    expect(s.profit).toBe(350000 - 171000);
  });
});
