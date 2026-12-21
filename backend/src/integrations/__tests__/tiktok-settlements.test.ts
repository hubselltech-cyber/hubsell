// ============================================================
// BẢN KÊ TIKTOK 202501 / UNSETTLED 202507 — TEST MAPPER THUẦN (16/09/2026)
// Payload theo docs Partner Center (tải JSON 16/09): breakdown đặt tên, số CÓ
// DẤU (âm = sàn trừ). Kiểm: đúng cột theo tên phí TikTok VN, cột gộp Order dương,
// hoàn tiền không đếm đôi, điều chỉnh gắn đơn, dòng unsettled est_*.
// ============================================================
import { describe, expect, it } from "vitest";
import {
  groupTiktokLinesByOrder,
  mapTiktokBreakdownToSettlement,
  parseEstimatedSettlement,
  tiktokRevenueIdentityGap,
} from "../tiktok/settlements";
import type { TikTokTxBreakdown } from "../tiktok/client";
import { tiktokStatementInWindow } from "../tiktok/service";

const ORDER_LINE: TikTokTxBreakdown = {
  type: "ORDER",
  order_id: "586000000000000001",
  revenue_amount: "333200",
  shipping_cost_amount: "-5000",
  fee_tax_amount: "-96000",
  settlement_amount: "232200",
  revenue_breakdown: {
    subtotal_before_discount_amount: "350000",
    seller_discount_amount: "-16800",
  },
  shipping_cost_breakdown: {
    actual_shipping_fee_amount: "-40000",
    customer_paid_shipping_fee_amount: "5000",
    shipping_fee_discount_amount: "30000",
    return_shipping_fee_amount: "0",
    signature_confirmation_fee_amount: "0",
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
      voucher_xtra_service_fee_amount: "0",
      flash_sales_service_fee_amount: "-2000",
      affiliate_commission_amount: "-10584",
      affiliate_commission_amount_before_pit: "-11760",
      affiliate_ads_commission_amount: "0",
      gmv_max_ad_fee_amount: "0",
      seller_growth_fee_amount: "-1000", // chưa có cột riêng → Phí khác
    },
    tax: {
      local_vat_amount: "-1204",
      pit_amount: "-400",
    },
  },
  supplementary_component: {
    platform_discount_amount: "39200",
    customer_refund_amount: "0",
  },
};

describe("mapTiktokBreakdownToSettlement — dòng ORDER 202501", () => {
  const { detail, order } = mapTiktokBreakdownToSettlement([ORDER_LINE]);

  it("mỗi cột chi tiết = đúng một trường API, giữ nguyên dấu", () => {
    expect(detail.grossSales).toBe(350000);
    expect(detail.sellerDiscount).toBe(-16800);
    expect(detail.revenueAmount).toBe(333200);
    expect(detail.platformDiscount).toBe(39200);
    expect(detail.shipActual).toBe(-40000);
    expect(detail.shipCustomerPaid).toBe(5000);
    expect(detail.shipPlatformDiscount).toBe(20000);
    expect(detail.shipSubsidy).toBe(10000);
    expect(detail.shippingCost).toBe(-5000);
    expect(detail.feeCommission).toBe(-46648);
    expect(detail.feeTransaction).toBe(-19992);
    expect(detail.feeOrderProcessing).toBe(-3000);
    expect(detail.feeSfp).toBe(-9996);
    expect(detail.feeFlashSale).toBe(-2000);
    // Hoa hồng affiliate ưu tiên before_pit (chi phí thật của shop)
    expect(detail.feeAffiliate).toBe(-11760);
    expect(detail.taxVat).toBe(-1204);
    expect(detail.taxPit).toBe(-400);
    // Payload thật 16/09 trả GTGT 1% dưới vat_amount → cũng vào Thuế GTGT
    const alt = mapTiktokBreakdownToSettlement([
      { ...ORDER_LINE, fee_tax_breakdown: { fee: {}, tax: { vat_amount: "-2350", pit_amount: "-1175" } } },
    ]);
    expect(alt.detail.taxVat).toBe(-2350);
    expect(alt.detail.taxOther).toBe(0);
    expect(detail.settlementAmount).toBe(232200);
    expect(detail.adjustmentTypes).toBeNull();
  });

  it("Phí khác = phần dư của fee_tax_amount sau khi bóc cột đã đặt tên + thuế", () => {
    // −96.000 − (−46.648 −19.992 −3.000 −9.996 −2.000 −11.760) − (−1.204 −400) = −1.000
    expect(detail.feeOther).toBe(-1000);
    const named =
      detail.feeCommission + detail.feeTransaction + detail.feeOrderProcessing +
      detail.feeSfp + detail.feeVoucherXtra + detail.feeFlashSale + detail.feeAffiliate +
      detail.feeAffiliateAds + detail.feeAffiliatePartner + detail.feeAffiliatePartnerAds + detail.feeGmvMax +
      detail.feeBonusCashback + detail.feeShipGuarantee + detail.feeOther +
      detail.taxVat + detail.taxPit + detail.taxOther;
    expect(named).toBe(-96000);
    // Nhóm ship: 8 cột đã đặt tên cộng đúng bằng shippingCost → Khoản vận chuyển khác = 0
    expect(detail.shipRest).toBe(0);
    expect(detail.feeAffiliatePartnerAds).toBe(0);
    expect(detail.feeGmvMaxVoucher).toBe(0);
  });

  it("31/10/2026 — bảng Báo cáo kinh doanh khách gửi: hoa hồng QC cửa hàng của Đối tác liên kết có cột riêng, Voucher GMV Max là cột con, Khoản vận chuyển khác chốt chặn", () => {
    const line: TikTokTxBreakdown = {
      type: "ORDER",
      order_id: "586700000000000031",
      revenue_amount: "500000",
      shipping_cost_amount: "-10600", // = Σ khoá cấp 1: −40.000 + 15.000 + 14.400
      fee_tax_amount: "-61500",
      settlement_amount: "427900",
      revenue_breakdown: { subtotal_before_discount_amount: "500000" },
      shipping_cost_breakdown: {
        actual_shipping_fee_amount: "-40000",
        customer_paid_shipping_fee_amount: "15000",
        shipping_fee_discount_amount: "14400", // tổng sàn trợ, gồm cả khoá con chưa có cột
        supplementary_component: {
          platform_shipping_fee_discount_amount: "10000",
          shipping_fee_subsidy_amount: "3000",
          return_refund_subsidy_amount: "1400", // "Trợ cấp trả hàng và hoàn tiền" — chưa có cột riêng
        },
      },
      fee_tax_breakdown: {
        fee: {
          platform_commission_amount: "-20000",
          transaction_fee_amount: "-30000",
          tap_shop_ads_commission: "-1500",
          affiliate_partner_commission_amount: "-2000",
          gmv_max_ad_fee_amount: "-3000",
          gmv_max_coupon_fee: "-5000",
        },
        tax: {},
      },
    };
    const { detail, order } = mapTiktokBreakdownToSettlement([line]);
    expect(detail.feeAffiliatePartnerAds).toBe(-1500);
    expect(detail.feeAffiliatePartner).toBe(-2000);
    expect(detail.feeOther).toBe(0); // không còn rơi vào Phí khác
    expect(detail.feeGmvMax).toBe(-8000); // quảng cáo + voucher, giữ nguyên định nghĩa cũ
    expect(detail.feeGmvMaxVoucher).toBe(-5000); // cột con, không cộng thêm vào Σ phí
    const all =
      detail.feeCommission + detail.feeTransaction + detail.feeOrderProcessing + detail.feeSfp +
      detail.feeVoucherXtra + detail.feeFlashSale + detail.feeAffiliate + detail.feeAffiliateAds +
      detail.feeAffiliatePartner + detail.feeAffiliatePartnerAds + detail.feeGmvMax +
      detail.feeBonusCashback + detail.feeShipGuarantee + detail.feeOther +
      detail.taxVat + detail.taxPit + detail.taxOther;
    expect(all).toBe(-61500);
    // Ship: 8 cột đặt tên = −12.000, sàn ghi −10.600 → phần dư +1.400 (đúng khoá con chưa đọc)
    expect(detail.shipRest).toBe(1400);
    const shipAll =
      detail.shipActual + detail.shipCustomerPaid + detail.shipPlatformDiscount + detail.shipSubsidy +
      detail.shipSellerDiscount + detail.shipReturn + detail.shipOther + detail.shipReimbursement + detail.shipRest;
    expect(shipAll).toBe(detail.shippingCost);
    // Cột gộp: hoa hồng QC cửa hàng của đối tác vào nhóm affiliate; GMV Max vẫn phí dịch vụ; ship ròng không đổi
    expect(order.affiliateFee).toBe(2000 + 1500);
    expect(order.serviceFee).toBe(8000);
    expect(order.shippingFeeDiff).toBe(10600);
    expect(order.actualPayout).toBe(427900);

    // Sàn không trả tổng shipping_cost_amount → Khoản vận chuyển khác = các khoá cấp 1 chưa đặt tên
    const noTotal: TikTokTxBreakdown = {
      type: "ORDER",
      order_id: "586700000000000032",
      shipping_cost_breakdown: {
        actual_shipping_fee_amount: "-20000",
        some_new_shipping_fee: "-700",
        supplementary_component: { platform_shipping_fee_discount_amount: "20000" },
      },
    };
    const r2 = mapTiktokBreakdownToSettlement([noTotal]);
    expect(r2.detail.shipRest).toBe(-700);
    expect(r2.detail.shipActual).toBe(-20000);
    expect(r2.detail.shipPlatformDiscount).toBe(20000);
  });

  it("đơn prod 586613690914604995 (29/10/2026): Bonus Cashback + Bảo đảm phí VC có cột riêng, Phí khác về 0", () => {
    // Log worker "[TikTok] Phí/thuế thật dòng": fee=[bonus_cashback_service_fee_amount:-22481,
    // platform_commission_amount:-217320, shipping_fee_guarantee_service_fee:-1620, transaction_fee_amount:-89926,
    // vn_fix_infrastructure_fee:-3000, voucher_xtra_service_fee_amount:-5000] tax=[pit_amount:-7494, vat_amount:-14988]
    const line: TikTokTxBreakdown = {
      type: "ORDER",
      order_id: "586613690914604995",
      revenue_amount: "1498762",
      fee_tax_amount: String(-(22481 + 217320 + 1620 + 89926 + 3000 + 5000 + 7494 + 14988)),
      revenue_breakdown: { subtotal_before_discount_amount: "1498762" },
      fee_tax_breakdown: {
        fee: {
          bonus_cashback_service_fee_amount: "-22481",
          platform_commission_amount: "-217320",
          shipping_fee_guarantee_service_fee: "-1620",
          transaction_fee_amount: "-89926",
          vn_fix_infrastructure_fee: "-3000",
          voucher_xtra_service_fee_amount: "-5000",
        },
        tax: { pit_amount: "-7494", vat_amount: "-14988" },
      },
    };
    const { detail, order } = mapTiktokBreakdownToSettlement([line]);
    expect(detail.feeBonusCashback).toBe(-22481);
    expect(detail.feeShipGuarantee).toBe(-1620);
    expect(detail.feeOther).toBe(0); // không còn gì rơi vào chốt chặn
    expect(detail.feeCommission).toBe(-217320);
    expect(detail.taxVat).toBe(-14988);
    expect(detail.taxPit).toBe(-7494);
    // Σ mọi cột phí + thuế = fee_tax_amount sàn ghi (không rơi một đồng)
    const all =
      detail.feeCommission + detail.feeTransaction + detail.feeOrderProcessing + detail.feeSfp +
      detail.feeVoucherXtra + detail.feeFlashSale + detail.feeAffiliate + detail.feeAffiliateAds +
      detail.feeAffiliatePartner + detail.feeAffiliatePartnerAds + detail.feeGmvMax +
      detail.feeBonusCashback + detail.feeShipGuarantee +
      detail.feeOther + detail.taxVat + detail.taxPit + detail.taxOther;
    expect(all).toBe(detail.feeTaxAmount);
    // Cột gộp: hai phí mới là PHÍ DỊCH VỤ của sàn (serviceFee), cùng nhóm Voucher Xtra
    expect(order.serviceFee).toBe(22481 + 1620 + 5000);
    expect(order.fixedFee).toBe(217320);
    expect(order.paymentFee).toBe(89926 + 3000);
    expect(order.taxWithheld).toBe(7494 + 14988);
  });

  it("cột gộp Order lưu DƯƠNG, đúng nhóm; trợ giá KHÔNG gồm chiết khấu nền tảng", () => {
    expect(order.fixedFee).toBe(46648);
    expect(order.paymentFee).toBe(19992 + 3000);
    expect(order.serviceFee).toBe(9996 + 2000 + 1000);
    expect(order.affiliateFee).toBe(11760);
    expect(order.taxWithheld).toBe(1604);
    expect(order.sellerVoucher).toBe(16800);
    expect(order.platformSubsidy).toBe(0);
    expect(order.shippingFeeQuoted).toBe(5000);
    expect(order.shippingFeeActual).toBe(40000);
    expect(order.shipSubsidyPlatform).toBe(30000);
    expect(order.shippingFeeDiff).toBe(5000);
    expect(order.refundedAmount).toBe(0);
    expect(order.actualPayout).toBe(232200);
    // Doanh thu ước tính theo công thức chung khớp payout từng đồng
    const est =
      350000 - 16800 - order.fixedFee - order.paymentFee - order.serviceFee -
      order.affiliateFee - order.shippingFeeDiff - order.taxWithheld + order.platformSubsidy;
    expect(est).toBe(order.actualPayout);
  });
});

describe("tiktokRevenueIdentityGap — đẳng thức giá trong giỏ (29/10/2026)", () => {
  it("dòng ORDER docs: revenue_amount = giá gốc + chiết khấu NBH → lệch 0", () => {
    const { detail } = mapTiktokBreakdownToSettlement([ORDER_LINE]);
    expect(tiktokRevenueIdentityGap([ORDER_LINE])).toBe(0);
    expect(detail.grossSales + detail.sellerDiscount).toBe(333200);
  });
  it("dòng unsettled 202507 (est_revenue_amount, không có type) cũng kiểm được", () => {
    const est: TikTokTxBreakdown = {
      ...ORDER_LINE,
      type: undefined,
      revenue_amount: undefined,
      est_revenue_amount: "333200",
    };
    expect(tiktokRevenueIdentityGap([est])).toBe(0);
  });
  it("bản kê có dòng lạ → lệch ≠ 0 để nơi gọi cảnh báo; chỉ điều chỉnh → null", () => {
    const odd: TikTokTxBreakdown = { ...ORDER_LINE, revenue_amount: "330000" };
    expect(tiktokRevenueIdentityGap([odd])).toBe(-3200);
    const adj: TikTokTxBreakdown = {
      type: "PLATFORM_PENALTY", adjustment_id: "1", adjustment_order_id: "586000000000000001", adjustment_amount: "-5000",
    };
    expect(tiktokRevenueIdentityGap([adj])).toBeNull();
  });
  it("đơn hủy prod 29/10: sàn ghi hoàn NGAY TRONG dòng ORDER (revenue_amount 0) → lệch 0, giá trong giỏ 119.200, hoàn 119.200", () => {
    const cancelled: TikTokTxBreakdown = {
      type: "ORDER",
      order_id: "586756220458927563",
      revenue_amount: "0",
      settlement_amount: "0",
      revenue_breakdown: {
        subtotal_before_discount_amount: "188000",
        seller_discount_amount: "-68800",
        refund_subtotal_before_discount_amount: "-188000",
        seller_discount_refund_amount: "68800",
      },
      supplementary_component: { customer_refund_amount: "-119200" },
    };
    expect(tiktokRevenueIdentityGap([cancelled])).toBe(0);
    const { detail, order } = mapTiktokBreakdownToSettlement([cancelled]);
    expect(detail.grossSales + detail.sellerDiscount).toBe(119200);
    expect(order.refundedAmount).toBe(119200);
    expect(detail.revenueAmount).toBe(0);
  });
});

describe("mapTiktokBreakdownToSettlement — ORDER + REFUND cùng đơn", () => {
  it("hoàn toàn bộ: tiền hoàn = giá gốc hoàn − CK shop trả lại, không đếm đôi; payout về 0", () => {
    const refund: TikTokTxBreakdown = {
      type: "REFUND",
      order_id: "586000000000000001",
      revenue_amount: "-333200",
      shipping_cost_amount: "0",
      fee_tax_amount: "96000",
      settlement_amount: "-232200",
      revenue_breakdown: {
        refund_subtotal_before_discount_amount: "-350000",
        seller_discount_refund_amount: "16800",
      },
      fee_tax_breakdown: {
        fee: {
          platform_commission_amount: "46648",
          transaction_fee_amount: "19992",
          vn_fix_infrastructure_fee: "3000",
          sfp_service_fee_amount: "9996",
          flash_sales_service_fee_amount: "2000",
          affiliate_commission_amount_before_pit: "11760",
          seller_growth_fee_amount: "1000",
        },
        tax: { local_vat_amount: "1204", pit_amount: "400" },
      },
      supplementary_component: { customer_refund_amount: "-338200" },
    };
    const { detail, order } = mapTiktokBreakdownToSettlement([ORDER_LINE, refund]);
    expect(detail.refundGross).toBe(-350000);
    expect(detail.sellerDiscountRefund).toBe(16800);
    expect(detail.customerRefund).toBe(-338200);
    expect(order.refundedAmount).toBe(333200); // KHÔNG phải 2× như bản 202309
    expect(order.actualPayout).toBe(0);
    // Phí đã hoàn lại đủ → nhóm phí ròng 0, không âm hoá thành phí ảo
    expect(order.fixedFee).toBe(0);
    expect(order.affiliateFee).toBe(0);
    expect(order.taxWithheld).toBe(0);
    expect(order.platformSubsidy).toBe(0);
  });
});

describe("dòng điều chỉnh gắn đơn", () => {
  it("SHIPPING_FEE_ADJUSTMENT âm → ship shop chịu; điều chỉnh dương → trợ giá", () => {
    const shipAdj: TikTokTxBreakdown = {
      type: "SHIPPING_FEE_ADJUSTMENT",
      adjustment_id: "72",
      adjustment_order_id: "586000000000000001",
      adjustment_amount: "-7000",
      settlement_amount: "-7000",
    };
    const { detail, order } = mapTiktokBreakdownToSettlement([ORDER_LINE, shipAdj]);
    expect(detail.adjustmentAmount).toBe(-7000);
    expect(detail.adjustmentTypes).toBe("SHIPPING_FEE_ADJUSTMENT");
    expect(order.shippingFeeDiff).toBe(5000 + 7000);
    expect(order.actualPayout).toBe(232200 - 7000);

    const comp: TikTokTxBreakdown = {
      type: "PLATFORM_COMPENSATION",
      adjustment_id: "73",
      adjustment_order_id: "586000000000000001",
      adjustment_amount: "15000",
      settlement_amount: "15000",
    };
    const r2 = mapTiktokBreakdownToSettlement([ORDER_LINE, comp]);
    expect(r2.order.platformSubsidy).toBe(15000);
    expect(r2.order.serviceFee).toBe(9996 + 2000 + 1000);
  });
});

describe("dòng unsettled 202507 (est_*)", () => {
  it("đọc các tổng est_ và breakdown y hệt bản kê thật", () => {
    const line: TikTokTxBreakdown = {
      type: "ORDER",
      status: "UNSETTLED",
      order_id: "586000000000000002",
      estimated_settlement: "1758000000",
      unsettled_reason: "waiting for delivery",
      est_revenue_amount: "200000",
      est_shipping_cost_amount: "0",
      est_fee_tax_amount: "-30000",
      est_settlement_amount: "170000",
      revenue_breakdown: { subtotal_before_discount_amount: "210000", seller_discount_amount: "-10000" },
      fee_tax_breakdown: {
        fee: { platform_commission_amount: "-20000", transaction_fee_amount: "-7000" },
        tax: { local_vat_amount: "-2000", pit_amount: "-1000" },
      },
    };
    const { detail, order } = mapTiktokBreakdownToSettlement([line]);
    expect(detail.revenueAmount).toBe(200000);
    expect(detail.feeTaxAmount).toBe(-30000);
    expect(detail.settlementAmount).toBe(170000);
    expect(detail.feeOther).toBe(0);
    expect(order.actualPayout).toBe(170000);
    expect(order.taxWithheld).toBe(3000);
    expect(parseEstimatedSettlement(line.estimated_settlement)?.toISOString()).toBe(
      new Date(1758000000 * 1000).toISOString()
    );
    expect(parseEstimatedSettlement("7 days after delivery")).toBeNull();
  });
});

describe("groupTiktokLinesByOrder", () => {
  it("gom ORDER/REFUND theo order_id, điều chỉnh theo adjustment_order_id, dòng cấp shop đếm riêng", () => {
    const { byOrder, unlinked } = groupTiktokLinesByOrder([
      { type: "ORDER", order_id: "A" },
      { type: "REFUND", order_id: "A" },
      { type: "SHIPPING_FEE_ADJUSTMENT", adjustment_id: "9", adjustment_order_id: "A" },
      { type: "ORDER", order_id: "B" },
      { type: "PLATFORM_PENALTY", adjustment_id: "10", order_id: "0" },
      { type: "SAMPLE_SHIPPING_FEE", adjustment_id: "11" },
    ]);
    expect(byOrder.get("A")?.length).toBe(3);
    expect(byOrder.get("B")?.length).toBe(1);
    expect(unlinked).toBe(2);
  });

  it("thiếu mọi trường → toàn 0, không NaN", () => {
    const { detail, order } = mapTiktokBreakdownToSettlement([{ type: "ORDER", order_id: "X" }]);
    for (const v of Object.values(order)) expect(v).toBe(0);
    for (const [k, v] of Object.entries(detail)) {
      if (k === "adjustmentTypes" || k === "shipOtherDetail") expect(v).toBeNull();
      else expect(v).toBe(0);
    }
  });
});

describe("shipOtherDetail — từng khoản phụ phí vận chuyển để gọi đúng tên (02/12/2026)", () => {
  const line = (ship: Record<string, string>, total: string): TikTokTxBreakdown => ({
    type: "ORDER",
    order_id: "587000000000000001",
    shipping_cost_amount: total,
    settlement_amount: total,
    shipping_cost_breakdown: { ...ship, supplementary_component: { platform_shipping_fee_discount_amount: "0" } },
  });

  it("đơn không có phụ phí → null, shipOther = 0", () => {
    const { detail } = mapTiktokBreakdownToSettlement([ORDER_LINE]);
    expect(detail.shipOther).toBe(0);
    expect(detail.shipOtherDetail).toBeNull();
  });

  it("một khoản: lưu đúng khóa + số có dấu, tổng chi tiết = shipOther", () => {
    const { detail } = mapTiktokBreakdownToSettlement([
      line({ actual_shipping_fee_amount: "-121800", logistics_service_fee: "-12000" }, "-133800"),
    ]);
    expect(detail.shipOtherDetail).toEqual({ logistics_service_fee: { charged: -12000, returned: 0 } });
    expect(detail.shipOther).toBe(-12000);
  });

  it("đơn prod 587008029908371452: bản kê đầu thu 12.000, bản kê sau trả lại 3.000 → ròng 9.000, ship 83.200", () => {
    const { detail, order } = mapTiktokBreakdownToSettlement([
      {
        type: "ORDER",
        order_id: "587008029908371452",
        shipping_cost_amount: "-86200",
        settlement_amount: "-41392",
        shipping_cost_breakdown: {
          actual_shipping_fee_amount: "-121800",
          logistics_service_fee: "-12000",
          shipping_fee_discount_amount: "47600",
          supplementary_component: { platform_shipping_fee_discount_amount: "47600" },
        },
      },
      {
        type: "ORDER",
        order_id: "587008029908371452",
        shipping_cost_amount: "3000",
        settlement_amount: "3000",
        shipping_cost_breakdown: { logistics_service_fee: "3000" },
      },
    ]);
    expect(detail.shipOtherDetail).toEqual({ logistics_service_fee: { charged: -12000, returned: 3000 } });
    expect(detail.shipOther).toBe(-9000);
    expect(detail.shippingCost).toBe(-83200);
    expect(detail.shipRest).toBe(0);
    expect(detail.settlementAmount).toBe(-38392);
    expect(order.shippingFeeDiff).toBe(83200);
  });

  it("nhiều khoản qua HAI bản kê: cộng theo khóa; khoản bị trả lại hết thì không lưu", () => {
    const { detail } = mapTiktokBreakdownToSettlement([
      line(
        {
          actual_shipping_fee_amount: "-242800",
          logistics_service_fee: "-12000",
          non_standard_weight_fee: "-21000",
          shipping_insurance_fee_amount: "-1500",
        },
        "-277300"
      ),
      line({ logistics_service_fee: "3000", shipping_insurance_fee_amount: "1500" }, "4500"),
    ]);
    expect(detail.shipOtherDetail).toEqual({
      logistics_service_fee: { charged: -12000, returned: 3000 },
      non_standard_weight_fee: { charged: -21000, returned: 0 },
    });
    const sum = Object.values(detail.shipOtherDetail ?? {}).reduce((a, b) => a + (b ? b.charged + b.returned : 0), 0);
    expect(sum).toBe(detail.shipOther);
    expect(detail.shipOther).toBe(-30000);
  });

  it("khóa ship không thuộc nhóm phụ phí (cước chính, sàn bù) không lọt vào chi tiết", () => {
    const { detail } = mapTiktokBreakdownToSettlement([
      line({ actual_shipping_fee_amount: "-40000", return_shipping_fee_amount: "-15000", failed_delivery_subsidy_amount: "5000" }, "-50000"),
    ]);
    expect(detail.shipOtherDetail).toBeNull();
  });
});

describe("hoa hồng liên kết khi sàn trả before_pit = 0 (21/12/2026)", () => {
  // Khối phí THẬT của dòng bản kê đơn 587489212529476798 (gian khách báo thiếu phí tiếp thị liên kết): sàn trả đủ
  // 66 khóa, trong đó affiliate_commission_amount_before_pit = "0" còn hoa hồng nằm ở affiliate_commission_amount.
  // Các tổng (revenue / fee_tax / settlement) dựng theo khối phí, không phải số thật của đơn.
  const line = (over: Record<string, string> = {}, sign = 1): TikTokTxBreakdown => ({
    type: sign > 0 ? "ORDER" : "REFUND",
    order_id: "587489212529476798",
    revenue_amount: String(61910 * sign),
    shipping_cost_amount: "0",
    fee_tax_amount: String(-19407 * sign),
    settlement_amount: String(42503 * sign),
    revenue_breakdown: sign > 0 ? { subtotal_before_discount_amount: "61910" } : { refund_subtotal_before_discount_amount: "-61910" },
    fee_tax_breakdown: {
      fee: {
        platform_commission_amount: String(-7120 * sign),
        transaction_fee_amount: String(-3096 * sign),
        vn_fix_infrastructure_fee: String(-3000 * sign),
        affiliate_commission_amount: String(-6191 * sign),
        affiliate_commission_amount_before_pit: "0",
        affiliate_ads_commission_amount: "0",
        affiliate_partner_commission_amount: "0",
        affiliate_commission_deposit: "0",
        affiliate_commission_release: "0",
        ...over,
      },
      tax: {},
    },
  });

  it("before_pit = 0 mà amount có số → lấy amount: vào Hoa hồng liên kết, Phí khác về 0", () => {
    const { detail, order } = mapTiktokBreakdownToSettlement([line()]);
    expect(detail.feeAffiliate).toBe(-6191);
    expect(detail.feeOther).toBe(0);
    expect(order.affiliateFee).toBe(6191);
    expect(order.serviceFee).toBe(0);
    // Tổng sàn trừ không đổi so với bản cũ (bản cũ: 6.191 nằm ở serviceFee) → lãi đơn, hòa vốn quảng cáo không đổi.
    expect(order.fixedFee + order.paymentFee + order.serviceFee + order.affiliateFee - order.platformSubsidy).toBe(19407);
  });

  it("tên trường bản ước tính (before_pit_amount) = 0 cũng lấy amount", () => {
    const { detail } = mapTiktokBreakdownToSettlement([
      line({ affiliate_commission_amount_before_pit: "", affiliate_commission_before_pit_amount: "0" }),
    ]);
    expect(detail.feeAffiliate).toBe(-6191);
    expect(detail.feeOther).toBe(0);
  });

  it("before_pit KHÁC 0 thì vẫn ưu tiên before_pit (không cộng thêm amount)", () => {
    // Tổng phí của sàn tính theo before_pit: −19.407 − (−6.879 − −6.191) = −20.095
    const l = line({ affiliate_commission_amount_before_pit: "-6879" });
    l.fee_tax_amount = "-20095";
    const { detail } = mapTiktokBreakdownToSettlement([l]);
    expect(detail.feeAffiliate).toBe(-6879);
    expect(detail.feeOther).toBe(0);
  });

  it("xét TỪNG dòng: dòng có before_pit dùng before_pit, dòng before_pit = 0 dùng amount; dòng hoàn trừ lại đủ", () => {
    const withPit = line({ affiliate_commission_amount_before_pit: "-6879" });
    withPit.fee_tax_amount = "-20095";
    const mixed = mapTiktokBreakdownToSettlement([withPit, line()]);
    expect(mixed.detail.feeAffiliate).toBe(-6879 - 6191);
    expect(mixed.detail.feeOther).toBe(0);

    const refunded = mapTiktokBreakdownToSettlement([line(), line({}, -1)]);
    expect(refunded.detail.feeAffiliate).toBe(0);
    expect(refunded.detail.feeOther).toBe(0);
    expect(refunded.order.affiliateFee).toBe(0);
    expect(refunded.order.platformSubsidy).toBe(0);
  });
});

describe("tiktokStatementInWindow — bản kê thuộc cửa sổ nào (lát 3.10d)", () => {
  const w = { ge: 1_000, lt: 2_000 };
  it("đầu dưới đóng, đầu trên mở → hai cửa sổ liền nhau không đọc trùng bản kê", () => {
    expect(tiktokStatementInWindow({ statement_time: 1_000 }, w)).toBe(true);
    expect(tiktokStatementInWindow({ statement_time: 1_999 }, w)).toBe(true);
    expect(tiktokStatementInWindow({ statement_time: 2_000 }, w)).toBe(false);
    expect(tiktokStatementInWindow({ statement_time: 2_000 }, { ge: 2_000, lt: 3_000 })).toBe(true);
    expect(tiktokStatementInWindow({ statement_time: 999 }, w)).toBe(false);
  });
  it("bản kê không có statement_time → KHÔNG loại (thà đọc trùng còn hơn bỏ sót)", () => {
    expect(tiktokStatementInWindow({}, w)).toBe(true);
  });
});
