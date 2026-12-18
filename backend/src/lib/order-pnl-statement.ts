// ============================================================
// BẢNG LÃI / LỖ CỦA MỘT ĐƠN — tab "Lãi lỗ đơn hàng" trong hộp chi tiết đơn của app
// (10/12/2026, anh Trung: "lôi chi tiết từng loại phí của đơn hàng từ Lãi lỗ thực
// hiện ra… theo từng nhóm lớn, nhỏ"). docs/MOBILE-LAI-LO-DON-HANG.md.
//
// KHÔNG có công thức riêng:
//   · mọi con số gốc là computePnlRow (lib/pnl-formula.ts) — đúng dòng của đơn đó
//     trên trang Lãi/Lỗ thực hiện;
//   · NHÓM LỚN là thác nước của Báo cáo dòng tiền (computeGrossDeductions,
//     lib/cash-flow-totals.ts) nên luôn đóng từng đồng:
//       Giá trị đơn hàng + Σ nhóm = Tiền sàn trả về;  Tiền sàn trả về − Giá vốn = Lợi nhuận;
//   · DÒNG NHỎ trong nhóm là tên phí của chính sàn (cột Order với Shopee, bản kê
//     với TikTok / Lazada). Dòng nhỏ cộng không đủ nhóm thì có dòng chốt "… khác"
//     để nhóm vẫn đúng tổng — không rơi đồng nào, không tự ước phí.
//
// Số CÓ DẤU: âm = trừ vào tiền của shop, dương = shop được cộng.
// Hàm THUẦN (không đọc database) — test lib/__tests__/order-pnl-statement.test.ts.
// ============================================================

import { ChannelName, ShippingStatus, type Prisma } from "@prisma/client";
import { computeGrossDeductions } from "./cash-flow-totals";
import { computePnlRow, type PnlOrder, type PnlRow } from "./pnl-formula";

export type OrderPnlSectionKey =
  | "discount"
  | "fee"
  | "shipping"
  | "tax"
  | "refund"
  | "subsidy"
  | "other";

export interface OrderPnlLine {
  label: string;
  amount: number;
}

export interface OrderPnlSection {
  key: OrderPnlSectionKey;
  label: string;
  total: number;
  /** Rỗng = sàn chỉ cho tổng của nhóm, không tách được dòng. */
  lines: OrderPnlLine[];
  /** Câu ghi chú ngắn dưới nhóm (nguồn của số hoàn tiền…). */
  note?: string;
}

export interface OrderPnlCostLine {
  name: string;
  variation: string;
  sku: string;
  quantity: number;
  unitCost: number;
  /** Số có dấu (âm): −(số lượng × giá vốn). */
  amount: number;
  /** Dòng có giá bán mà chưa có giá vốn — đang tính 0 đ. */
  missing: boolean;
}

export interface OrderPnlStatement {
  orderId: string;
  orderCode: string;
  channelName: ChannelName;
  /** settled = đã đối soát; estimated = số sàn ước tính; provisional = sàn chưa báo phí (tạm tính từ đơn). */
  status: "settled" | "estimated" | "provisional";
  cancelled: boolean;
  returnType: PnlRow["returnType"];
  /** Đơn "Mẫu miễn phí" của TikTok — chỉ để app gắn nhãn; số tiền vẫn theo sàn (lib/sample-order.ts). */
  isSampleOrder: boolean;
  /** Shopee báo hoàn ít hơn mức tối đa (hoàn tiền một phần) — chỉ để app đổi nhãn; null = sàn chưa trả dấu. */
  returnRefundAdjusted: boolean | null;
  /** Giá trị đơn hàng (giá món hàng trong giỏ) — "Tổng giá trị SP" của Báo cáo dòng tiền. */
  orderValue: number;
  sections: OrderPnlSection[];
  /** Tiền sàn trả về cho đơn — cột "Doanh thu từ sàn" của Lãi/Lỗ thực hiện. */
  payout: number;
  cost: {
    /** Số có dấu (âm hoặc 0): −giá vốn thực tính của đơn. */
    total: number;
    /** Giá vốn đã thu hồi nhờ hàng hoàn về (đã cộng lại trong total). */
    recovered: number;
    lines: OrderPnlCostLine[];
    missing: boolean;
  };
  /** Lợi nhuận thực tế của đơn = payout + cost.total. */
  profit: number;
}

type Decimalish = Prisma.Decimal | number | null | undefined;
const n = (v: Decimalish) => Number(v ?? 0);
const TOLERANCE = 0.5;

const SECTION_LABEL: Record<OrderPnlSectionKey, string> = {
  discount: "Giảm giá của shop",
  fee: "Phí sàn",
  shipping: "Phí vận chuyển shop chịu",
  tax: "Thuế sàn khấu trừ",
  refund: "Hoàn tiền cho khách",
  subsidy: "Sàn trợ giá / ghi có",
  other: "Lệch quyết toán khác",
};

/** Tên dòng chốt khi các dòng nhỏ cộng chưa đủ tổng của nhóm. */
const CLOSING_LABEL: Record<OrderPnlSectionKey, string> = {
  discount: "Giảm giá khác",
  fee: "Phí khác",
  shipping: "Khoản vận chuyển khác",
  tax: "Thuế khác",
  refund: "Hoàn tiền khác",
  subsidy: "Khoản sàn ghi có khác",
  other: "Khoản khác",
};

const SECTION_ORDER: OrderPnlSectionKey[] = [
  "discount",
  "subsidy",
  "fee",
  "shipping",
  "tax",
  "refund",
  "other",
];

type Detail = Partial<Record<OrderPnlSectionKey, OrderPnlLine[]>>;

function push(detail: Detail, key: OrderPnlSectionKey, lines: OrderPnlLine[]) {
  (detail[key] ??= []).push(...lines);
}

// ------------------------------------------------------------
// Dòng nhỏ theo sàn
// ------------------------------------------------------------

/** Shopee (và hóa đơn quầy / kênh khác): các cột phí nằm ngay trên Order, lưu DƯƠNG. */
function orderColumnDetail(o: PnlOrder): Detail {
  const detail: Detail = {
    fee: [
      { label: "Phí cố định", amount: -n(o.fixedFee) },
      { label: "Phí dịch vụ", amount: -n(o.serviceFee) },
      { label: "Phí xử lý giao dịch", amount: -n(o.paymentFee) },
      { label: "Phí dịch vụ PiShip", amount: -n(o.sellerProtectionFee) },
      { label: "Phí tiếp thị liên kết", amount: -n(o.affiliateFee) },
      { label: "Nạp ví quảng cáo", amount: -n(o.adWalletTopup) },
    ],
  };
  if (o.channel.channelName === ChannelName.SHOPEE) {
    // Hai vế của thuế sàn khấu trừ (cột có từ 11/12/2026; đơn đối soát trước đó = 0 → nhóm chỉ có tổng).
    detail.tax = [
      { label: "Thuế GTGT", amount: -n(o.taxVatWithheld) },
      { label: "Thuế TNCN", amount: -n(o.taxPitWithheld) },
    ];
    // Cùng ba dòng với tab Chi tiết đơn hàng (lib/order-payment-detail.ts): phần khách trả /
    // hãng giảm suy từ ba số sàn cho, kẹp ≥ 0 — lệch thì dòng chốt của nhóm gánh.
    const actual = n(o.shippingFeeActual);
    const rebate = n(o.shipSubsidyPlatform);
    const borne = n(o.shippingFeeDiff);
    detail.shipping = [
      { label: "Phí vận chuyển", amount: -actual },
      { label: "Shopee trợ giá phí vận chuyển", amount: rebate },
      { label: "Người mua trả / hãng vận chuyển giảm", amount: Math.max(actual - rebate - borne, 0) },
    ];
    detail.subsidy = [{ label: "Shopee trợ giá sản phẩm", amount: n(o.platformSubsidy) }];
  }
  return detail;
}

/**
 * TikTok có bản kê: số có dấu nguyên bản, tên theo Báo cáo kinh doanh của Seller Center (cùng
 * nhãn với bảng Lãi/Lỗ tab TikTok trên web). Bản kê được dồn vào cột Order theo TỪNG RỔ ở
 * integrations/tiktok/settlements.ts: rổ ròng ÂM là phí, rổ ròng DƯƠNG (sàn hoàn phí) được ghi
 * sang trợ giá — ở đây đi đúng luật đó để dòng nhỏ rơi vào đúng nhóm lớn.
 */
function tiktokDetail(t: NonNullable<PnlOrder["tiktokSettlement"]>): Detail {
  const detail: Detail = {};
  const bucket = (key: "fee" | "tax", lines: OrderPnlLine[]) => {
    const sum = lines.reduce((s, l) => s + l.amount, 0);
    push(detail, sum > 0 ? "subsidy" : key, lines);
  };
  bucket("fee", [{ label: "Phí hoa hồng của TikTok Shop", amount: n(t.feeCommission) }]);
  bucket("fee", [
    { label: "Phí giao dịch", amount: n(t.feeTransaction) },
    { label: "Phí xử lý đơn hàng", amount: n(t.feeOrderProcessing) },
  ]);
  bucket("fee", [
    { label: "Phí dịch vụ Freeship Xtra", amount: n(t.feeSfp) },
    { label: "Phí dịch vụ Voucher Xtra", amount: n(t.feeVoucherXtra) },
    { label: "Phí dịch vụ Flash Sale", amount: n(t.feeFlashSale) },
    // feeGmvMax gồm cả feeGmvMaxVoucher → trừ ra thành hai dòng như Seller Center, tổng không đổi.
    { label: "Phí tối ưu hóa doanh số thuần (NSO)", amount: n(t.feeGmvMax) - n(t.feeGmvMaxVoucher) },
    { label: "Voucher GMV Max", amount: n(t.feeGmvMaxVoucher) },
    { label: "Phí dịch vụ Bonus Cashback", amount: n(t.feeBonusCashback) },
    { label: "Phí Bảo đảm phí vận chuyển", amount: n(t.feeShipGuarantee) },
    { label: "Phí khác", amount: n(t.feeOther) },
  ]);
  bucket("fee", [
    { label: "Hoa hồng liên kết", amount: n(t.feeAffiliate) },
    { label: "Hoa hồng liên kết Quảng cáo cửa hàng", amount: n(t.feeAffiliateAds) },
    { label: "Hoa hồng của đối tác liên kết", amount: n(t.feeAffiliatePartner) },
    { label: "Hoa hồng quảng cáo cửa hàng của Đối tác liên kết", amount: n(t.feeAffiliatePartnerAds) },
  ]);
  bucket("tax", [
    { label: "Thuế GTGT do TikTok Shop khấu trừ", amount: n(t.taxVat) },
    { label: "Thuế TNCN do TikTok Shop khấu trừ", amount: n(t.taxPit) },
    { label: "Thuế khác", amount: n(t.taxOther) },
  ]);
  // Chỉ phần shop PHẢI CHỊU mới vào cột shippingFeeDiff (charged) — số ròng dương thì không có nhóm.
  if (n(t.shippingCost) < 0) {
    push(detail, "shipping", [
      { label: "Phí vận chuyển thực tế", amount: n(t.shipActual) },
      { label: "Chi phí vận chuyển của khách hàng", amount: n(t.shipCustomerPaid) },
      { label: "Chiết khấu phí vận chuyển của nền tảng", amount: n(t.shipPlatformDiscount) },
      { label: "Trợ giá vận chuyển", amount: n(t.shipSubsidy) },
      { label: "Giảm phí vận chuyển của người bán", amount: n(t.shipSellerDiscount) },
      { label: "Phí vận chuyển trả hàng thực tế", amount: n(t.shipReturn) },
      { label: "Phụ phí vận chuyển", amount: n(t.shipOther) },
      { label: "Sàn bồi hoàn phí vận chuyển", amount: n(t.shipReimbursement) },
      { label: "Khoản vận chuyển khác", amount: n(t.shipRest) },
    ]);
  }
  // Dòng điều chỉnh gắn đơn: âm → phí (riêng điều chỉnh phí ship → vận chuyển), dương → sàn ghi có.
  const adjustment = n(t.adjustmentAmount);
  if (adjustment !== 0) {
    const types = t.adjustmentTypes ? ` (${t.adjustmentTypes.split(",").join(", ")})` : "";
    const isShipAdjustment = t.adjustmentTypes?.includes("SHIPPING_FEE") ?? false;
    push(detail, adjustment > 0 ? "subsidy" : isShipAdjustment ? "shipping" : "fee", [
      { label: `Khoản điều chỉnh${types}`, amount: adjustment },
    ]);
  }
  return detail;
}

/**
 * Lazada đã đối soát: sao kê Finance API, số có dấu nguyên bản, tên như bảng Lãi/Lỗ tab Lazada
 * trên web. Cách dồn vào cột Order: integrations/lazada/service.ts (syncLazadaSettlements).
 */
function lazadaDetail(l: NonNullable<PnlOrder["lazadaSettlement"]>): Detail {
  const cofund = n(l.bonusLzdCofund);
  return {
    fee: [
      { label: "Phí cố định", amount: n(l.feeFixed) },
      { label: "Phí hoa hồng", amount: n(l.feeCommission) },
      { label: "Phí thanh toán", amount: n(l.feePayment) },
      { label: "Phí xử lý đơn hàng", amount: n(l.feeOrderProcessing) },
      { label: "Phí Freeship Max", amount: n(l.feeFreeshipMax) },
      { label: "Phí Cashback Max", amount: n(l.feeCashbackMax) },
      { label: "Phí Discovery tài trợ", amount: n(l.feeSponsoredDiscovery) },
      { label: "Phí Lazada Bonus", amount: n(l.feeLazadaBonus) },
      { label: "Phí đánh giá người mua", amount: n(l.feeBuyerReview) },
      { label: "Hoa hồng Lazpick / LazTop", amount: n(l.feeLazpick) },
      { label: "Phí chiến dịch", amount: n(l.feeCampaign) },
      { label: "Phí tiếp thị liên kết", amount: n(l.feeAffiliate) },
      { label: "Phí hạ tầng", amount: n(l.feeInfrastructure) },
      { label: "Phí khác", amount: n(l.feeOther) },
      { label: "LZD đồng tài trợ (sàn thu hồi)", amount: Math.min(cofund, 0) },
    ],
    shipping: [
      { label: "Phí vận chuyển", amount: n(l.shipFee) },
      { label: "Phí vận chuyển người bán trả", amount: n(l.feeShipSeller) },
      { label: "Phí vận chuyển hoàn", amount: n(l.shipFeeReturn) },
      { label: "Điều chỉnh phí vận chuyển", amount: n(l.shipFeeAdjustment) },
      { label: "Người bán giảm giá vận chuyển", amount: n(l.shipDiscountSeller) },
      { label: "Khách trả", amount: n(l.shipFeeCustomer) },
      { label: "Nền tảng giảm giá vận chuyển", amount: n(l.shipDiscountPlatform) },
      { label: "Trợ giá vận chuyển (người bán)", amount: n(l.shipSubsidySeller) },
    ],
    tax: [
      { label: "Thuế GTGT", amount: n(l.vatFee) },
      { label: "Thuế TNCN", amount: n(l.incomeTaxFee) },
    ],
    subsidy: [
      { label: "Trợ giá từ sàn", amount: n(l.subsidyOther) },
      { label: "LZD đồng tài trợ", amount: Math.max(cofund, 0) },
    ],
  };
}

/**
 * Ba khoản Shopee trừ trong tiền đơn mà thác nước Dòng tiền CHƯA có cột (nằm trong "Lệch quyết
 * toán khác"): tên lưu ở cột Order từ 11/12/2026, chỉ để hiển thị. Bảng của một đơn dời chúng
 * sang nhóm "Phí sàn" — CHỈ KHI phần lệch của đơn đủ chứa (lệch ≥ tổng ba khoản). Không đủ thì
 * để nguyên ở "Lệch quyết toán khác": chưa đối chiếu được trên đơn thật rằng sàn luôn trừ ba khoản
 * này vào tiền về, nên không tự bịa một dòng phí kèm một dòng lệch dương cho cân.
 */
function shopeeUnbucketedFees(o: PnlOrder, residual: number): OrderPnlLine[] {
  if (o.channel.channelName !== ChannelName.SHOPEE) return [];
  const lines = [
    { label: "Phí chương trình khuyến mãi", amount: -n(o.campaignFee) },
    { label: "Phí bảo hiểm giao hàng", amount: -n(o.deliveryProtectionFee) },
    { label: "Phí quảng cáo theo đơn (Pay Per Sale)", amount: -n(o.payPerSaleFee) },
  ].filter((l) => Math.abs(l.amount) >= TOLERANCE);
  const sum = -lines.reduce((s, l) => s + l.amount, 0);
  return sum > 0 && residual + TOLERANCE >= sum ? lines : [];
}

/** Tên + ghi chú của khoản ship người mua trả mà sàn đang cộng tạm (xem shopeeBuyerShippingCredit). */
const BUYER_SHIPPING_LABEL = "Phí vận chuyển người mua trả";
const BUYER_SHIPPING_NOTE =
  "Shopee tạm cộng phí vận chuyển người mua trả vì đơn chưa có phí vận chuyển thực tế. Khi đơn giao đi, sàn trừ phí vận chuyển thực tế nên tiền sàn trả về và lợi nhuận sẽ giảm.";

/**
 * Đơn Shopee CHƯA có phí vận chuyển thực tế (chưa bàn giao cho đơn vị vận chuyển): số ƯỚC TÍNH của
 * sàn đã cộng tiền ship người mua trả (buyer_paid_shipping_fee) mà chưa trừ phí ship thực tế, chưa
 * cộng trợ giá ship → tiền về cao hơn các cột đã bóc đúng bằng khoản đó, trước đây hiện là "Lệch
 * quyết toán khác" DƯƠNG không tên (khách hỏi 12/12/2026; đối chiếu prod: đơn y hệt sau khi bàn
 * giao có actual_shipping_fee, khoản ship ròng về 0 — docs/MOBILE-LAI-LO-DON-HANG.md mục 10).
 *
 * Trả số tiền ship người mua trả (dương) theo bản chụp ước tính mới nhất (Order.expectedIncome),
 * 0 = không phải ca này. CHỈ ĐỂ ĐẶT TÊN — không đổi tiền về, không đổi lợi nhuận.
 */
function shopeeBuyerShippingCredit(o: PnlOrder): number {
  if (o.channel.channelName !== ChannelName.SHOPEE || o.isSettled) return 0;
  const income = o.expectedIncome;
  if (!income || typeof income !== "object" || Array.isArray(income)) return 0;
  const read = (key: string) => Number(income[key] ?? 0) || 0;
  if (read("actual_shipping_fee") !== 0 || n(o.shippingFeeActual) !== 0) return 0;
  return Math.max(read("buyer_paid_shipping_fee"), 0);
}

function platformDetail(o: PnlOrder): Detail {
  const channel = o.channel.channelName;
  if (channel === ChannelName.TIKTOK) return o.tiktokSettlement ? tiktokDetail(o.tiktokSettlement) : {};
  if (channel === ChannelName.LAZADA) {
    return o.isSettled && o.lazadaSettlement ? lazadaDetail(o.lazadaSettlement) : {};
  }
  return orderColumnDetail(o);
}

// ------------------------------------------------------------
// Dựng bảng
// ------------------------------------------------------------

/** Bỏ dòng 0, thêm dòng chốt khi các dòng nhỏ cộng chưa đủ tổng nhóm. */
function closeSection(
  key: OrderPnlSectionKey,
  total: number,
  lines: OrderPnlLine[],
  note?: string
): OrderPnlSection | null {
  if (Math.abs(total) < TOLERANCE) return null;
  const kept = lines.filter((l) => Math.abs(l.amount) >= TOLERANCE);
  if (kept.length > 0) {
    const gap = total - kept.reduce((s, l) => s + l.amount, 0);
    if (Math.abs(gap) >= 1) kept.push({ label: CLOSING_LABEL[key], amount: gap });
  }
  return { key, label: SECTION_LABEL[key], total, lines: kept, ...(note ? { note } : {}) };
}

const REFUND_NOTE: Record<NonNullable<PnlRow["refundSource"]>, string> = {
  settled: "Số thật trên bản kê của sàn.",
  platform: "Số sàn báo trên yêu cầu hoàn, chờ quyết toán.",
  estimate: "Tạm tính hoàn cả đơn, sàn chưa báo số.",
};

function buildSections(o: PnlOrder, row: PnlRow): OrderPnlSection[] {
  // ĐƠN HỦY: doanh thu 0 (anh Trung chốt 30/09/2026) — không bóc phí của số sàn ước tính trước
  // khi hủy. Tiền sàn trả về âm = phí sàn vẫn trừ dù đơn hủy (PiShip, cước chiều về…).
  if (o.shippingStatus === ShippingStatus.CANCELLED) {
    return [
      { key: "refund" as const, label: "Đơn đã hủy, không tính doanh thu", total: -row.revenueGross, lines: [] },
      { key: "fee" as const, label: "Phí sàn vẫn trừ dù đơn hủy", total: row.platformRevenue, lines: [] },
    ].filter((s) => Math.abs(s.total) >= TOLERANCE);
  }

  const gd = computeGrossDeductions([row]);
  const detail = platformDetail(o);
  const isCounter = o.channel.channelName === ChannelName.OFFLINE;
  // Tiền ship người mua trả mà sàn cộng tạm vào số ước tính (đơn chưa có phí ship thực tế): tách
  // khỏi phần lệch TRƯỚC khi xét ba khoản phí có tên. Rào như ba khoản phí — chỉ gọi tên khi sau
  // đó bảng không phải tự sinh một dòng lệch ÂM cho cân: phần lệch còn lại là sàn trả dư / bằng 0,
  // hoặc đúng bằng ba khoản phí có tên (bảng khép từng đồng).
  const buyerShippingCandidate = shopeeBuyerShippingCredit(o);
  const residualAfterShipping = gd.feeOther + buyerShippingCandidate;
  const namedAfterShipping =
    buyerShippingCandidate > 0 ? shopeeUnbucketedFees(o, residualAfterShipping) : [];
  const namedAfterShippingTotal = -namedAfterShipping.reduce((s, l) => s + l.amount, 0);
  const buyerShipping =
    buyerShippingCandidate > 0 && residualAfterShipping - namedAfterShippingTotal <= TOLERANCE
      ? buyerShippingCandidate
      : 0;
  // Phí Shopee đã có tên mà thác nước chưa có cột: dời từ "Lệch quyết toán khác" sang "Phí sàn"
  // (tổng hai nhóm không đổi → bảng vẫn đóng từng đồng).
  const named = buyerShipping > 0 ? namedAfterShipping : shopeeUnbucketedFees(o, gd.feeOther);
  const namedTotal = -named.reduce((s, l) => s + l.amount, 0);
  if (named.length > 0) push(detail, "fee", named);
  const otherTotal = -(gd.feeOther - namedTotal);
  // Cả nhóm chỉ là tiền ship người mua trả → nhóm mang luôn tên đó; còn lẫn khoản khác thì là
  // một dòng nhỏ của "Lệch quyết toán khác" (dòng chốt "Khoản khác" gánh phần còn lại).
  const otherIsBuyerShipping = buyerShipping > 0 && Math.abs(otherTotal - buyerShipping) < 1;
  if (buyerShipping > 0 && !otherIsBuyerShipping) {
    push(detail, "other", [{ label: BUYER_SHIPPING_LABEL, amount: buyerShipping }]);
  }
  const total: Record<OrderPnlSectionKey, number> = {
    discount: -(gd.feeSellerVoucher + gd.feeCombo),
    subsidy: gd.platformSubsidyTotal,
    fee: -(gd.feePlatform + gd.feeAffiliate + gd.adWalletTotal + namedTotal),
    shipping: -gd.feeShippingDiff,
    tax: -gd.platformTaxTotal,
    refund: -gd.feeRefund,
    other: otherTotal,
  };
  const lines: Detail = {
    ...detail,
    // Voucher và combo đã do computePnlRow bóc theo từng sàn — một nguồn cho mọi sàn.
    discount: [
      { label: isCounter ? "Giảm giá trên hóa đơn" : "Voucher & xu của shop", amount: -row.sellerVoucher },
      { label: "Combo / mua kèm", amount: -row.comboDiscount },
    ],
  };
  const note: Partial<Record<OrderPnlSectionKey, string>> = {
    ...(row.refundSource ? { refund: REFUND_NOTE[row.refundSource] } : {}),
    ...(buyerShipping > 0 ? { other: BUYER_SHIPPING_NOTE } : {}),
  };
  return SECTION_ORDER.map((key) => closeSection(key, total[key], lines[key] ?? [], note[key]))
    .filter((s): s is OrderPnlSection => s !== null)
    .map((s) => (s.key === "other" && otherIsBuyerShipping ? { ...s, label: BUYER_SHIPPING_LABEL } : s));
}

function statusOf(o: PnlOrder): OrderPnlStatement["status"] {
  if (o.isSettled) return "settled";
  const hasPlatformNumbers =
    n(o.actualPayout) !== 0 ||
    (o.channel.channelName === ChannelName.TIKTOK && o.tiktokSettlement !== null);
  return hasPlatformNumbers ? "estimated" : "provisional";
}

export function buildOrderPnlStatement(
  o: PnlOrder,
  /** Tên phân loại của dòng hàng thứ `index` (route tra bằng lib/order-line-names). */
  opts: { variationOf?: (index: number) => string } = {}
): OrderPnlStatement {
  const row = computePnlRow(o);
  const costLines: OrderPnlCostLine[] = o.items.map((it, index) => {
    const unitCost = n(it.costPriceAtSale);
    return {
      name: it.productName,
      variation: opts.variationOf?.(index) ?? "",
      sku: it.channelSku,
      quantity: it.quantity,
      unitCost,
      amount: -(it.quantity * unitCost),
      // Cùng luật với cờ missingCostPrice của đơn (sổ v4): quà 0 đ không tính là thiếu.
      missing: unitCost <= 0 && n(it.price) > 0,
    };
  });
  return {
    orderId: o.id,
    orderCode: o.orderCode,
    channelName: o.channel.channelName,
    status: statusOf(o),
    cancelled: o.shippingStatus === ShippingStatus.CANCELLED,
    returnType: row.returnType,
    isSampleOrder: row.isSampleOrder,
    returnRefundAdjusted: row.returnRefundAdjusted,
    orderValue: row.revenueGross,
    sections: buildSections(o, row),
    payout: row.platformRevenue,
    cost: {
      total: row.costSnapshot === 0 ? 0 : -row.costSnapshot,
      recovered: row.recoveredCost,
      lines: costLines,
      missing: row.missingCostPrice,
    },
    profit: row.profitAfterTax,
  };
}
