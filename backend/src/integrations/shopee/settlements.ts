// ============================================================
// SHOPEE — ĐỒNG BỘ ĐỐI SOÁT PHÍ THẬT (Escrow / Payment API, READ-ONLY)
//
// Cùng triết lý "SỔ ĐỐI SOÁT, KHÔNG BỊA SỐ" với Lazada (syncLazadaSettlements):
//   1) get_escrow_list theo khoảng release_time → CHỈ đơn sàn ĐÃ GIẢI NGÂN
//      mới được đánh dấu isSettled (get_escrow_detail trả được cả số ƯỚC TÍNH
//      cho đơn chưa giải ngân — tuyệt đối không dùng riêng nó làm mốc).
//   2) Mỗi đơn đã giải ngân → get_escrow_detail lấy order_income, bóc vào cột
//      GĐ2 gộp của Order (LƯU DƯƠNG như Lazada). escrow_amount = actualPayout
//      là NGUỒN SỰ THẬT tiền về ví — bucket phí chỉ phục vụ cột hiển thị,
//      lệch phân loại không làm sai dòng tiền.
//
// Idempotent: escrow là ảnh chụp cuối cùng của sàn, chạy lặp ra cùng bộ số — số không đổi thì không ghi.
// ============================================================

import type { Channel } from "@prisma/client";
import { Prisma, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import {
  getEscrowDetail,
  getEscrowList,
  type ShopeeOrderIncome,
} from "./client";
import { getValidShopeeAccessToken } from "./service";
import { rowDiffers, syncWriteAlways } from "../order-sync-write";
import { vnDateKeyOf } from "../../lib/ads-dates";

/** Cửa sổ quét release_time — get_escrow_list giới hạn khoảng hẹp, 15 ngày cho an toàn. */
const WINDOW_SEC = 15 * 24 * 60 * 60;
const PAGE_SIZE = 100;
const MAX_PAGES = 200; // chốt chặn phân trang vô tận (quota 10k call/ngày)

export interface SyncShopeeSettlementsOptions {
  /** Quét đơn giải ngân trong bao nhiêu ngày gần nhất. Mặc định 90. */
  daysBack?: number;
  /**
   * true = nhịp giờ của worker: đơn đã quyết toán mà "dấu" (escrowCheckMark) không đổi kể từ lần
   * hỏi trước thì không hỏi sàn nữa. Mặc định false = hỏi đủ mọi đơn (nút tay, gian mới nạp lịch sử).
   */
  skipUnchanged?: boolean;
}

export interface SyncShopeeSettlementsResult {
  transactions: number; // số đơn giải ngân đọc được từ escrow_list
  ordersUpdated: number; // số Order có số KHÁC số đang lưu → đã ghi số phí thật
  ordersUnchanged: number; // đã hỏi sàn, số đúng bằng số đang lưu → không ghi
  ordersSkipped: number; // dấu không đổi từ lần hỏi trước → không hỏi sàn (chỉ khi skipUnchanged)
  ordersNotFound: number; // sàn báo giải ngân nhưng đơn chưa đồng bộ về Hubsell
  pages: number;
}

const n = (v: number | undefined | null): number => Number(v ?? 0) || 0;

/**
 * Quy đổi order_income → cột nguyên bản của Order (mọi cột LƯU DƯƠNG),
 * MAP 1:1 THEO ĐÚNG THIẾT KẾ BẢNG SHOPEE 24 CỘT (chốt chủ shop 31/07 —
 * KHÔNG gộp nhiều loại phí vào một bucket kiểu Lazada):
 *   commission_fee → fixedFee ("Phí sàn CĐ"), seller_transaction_fee (+thẻ
 *   tín dụng) → paymentFee ("TT"), service_fee → serviceFee ("PiShip/Xtra"),
 *   order_ams → affiliateFee, voucher shop/xu shop hoàn → sellerVoucher
 *   ("Trợ giá người bán"), voucher sàn + xu sàn → platformSubsidy ("Trợ giá
 *   Shopee"), shopee_shipping_rebate → shipSubsidyPlatform ("Trợ giá VC
 *   Shopee"), estimated/actual → shippingFeeQuoted/Actual.
 * Các phí lẻ KHÔNG có cột trong bảng 24 cột (campaign, bảo hiểm, ship hoàn...)
 * KHÔNG ép vào cột phí nào — số tiền của chúng vẫn nằm trong escrow_amount
 * (actualPayout), nguồn sự thật mọi phép tính lợi nhuận, nên dòng tiền không
 * sót một đồng. Từ 11/12/2026 ba khoản có TÊN riêng (campaignFee,
 * deliveryProtectionFee, payPerSaleFee) + hai vế thuế — chỉ để bảng Lãi lỗ của
 * một đơn gọi đúng tên, công thức không đọc.
 * Export riêng để test nghiệm thu bằng payload chuẩn không cần gọi sàn.
 */
export function mapShopeeEscrowToOrder(
  income: ShopeeOrderIncome,
  releasedAt: Date
) {
  return {
    isSettled: true,
    settledAt: releasedAt,
    ...mapShopeeEscrowFields(income),
  };
}

/**
 * Phần THÂN dùng chung của mapper: bóc order_income → các cột phí/payout,
 * KHÔNG đụng cờ isSettled/settledAt. Dùng cho cả 2 luồng:
 *   - Đơn ĐÃ giải ngân (mapShopeeEscrowToOrder): số THẬT + isSettled=true.
 *   - Đơn CHƯA giải ngân (syncShopeePendingEscrowEstimates): get_escrow_detail
 *     trả SỐ ƯỚC TÍNH của chính Shopee (khớp màn "Doanh thu đơn hàng ước tính"
 *     Seller Center) — ghi vào cùng bộ cột để P&L hiển thị real-time, nhưng
 *     GIỮ isSettled=false làm nhãn "chờ đối soát".
 */
export function mapShopeeEscrowFields(income: ShopeeOrderIncome) {
  // "Chênh lệch phí VC" = phần ship shop THỰC CHỊU = cước thật − (khách trả +
  // sàn trợ + 3PL giảm). KHÔNG dùng final_shipping_fee: đối chiếu đơn VN thật
  // 2607303CGEHBCA (05/08/2026) — final_shipping_fee = −11.000 trong khi khách
  // trả 11.000 + sàn trợ 30.000 đã phủ đủ cước 41.000, escrow KHÔNG trừ đồng
  // ship nào (field này không tính phần khách trả, tin nó là bịa phí cho shop).
  const shipActual = n(income.actual_shipping_fee);
  const shipCovered =
    n(income.buyer_paid_shipping_fee) +
    n(income.shopee_shipping_rebate) +
    n(income.shipping_fee_discount_from_3pl);
  const shipBorne = Math.max(shipActual - shipCovered, 0);

  // Phí xử lý giao dịch: đơn VN thật trả seller_transaction_fee VÀ
  // credit_card_transaction_fee CÙNG một giá trị cho CÙNG một khoản (Seller
  // Center chỉ hiện MỘT dòng 18.000) — cộng cả hai là đếm đôi. Lấy
  // seller_transaction_fee làm chuẩn, chỉ rơi về credit_card khi seller = 0.
  const sellerTxnFee = n(income.seller_transaction_fee);
  const creditTxnFee = n(income.credit_card_transaction_fee);

  return {
    // Phí sàn — mỗi loại đúng một cột như file quyết toán Shopee.
    fixedFee: n(income.commission_fee),
    paymentFee: sellerTxnFee > 0 ? sellerTxnFee : creditTxnFee,
    serviceFee: n(income.service_fee),
    // Phí "dịch vụ PiShip" (bảo hiểm giao hàng) — Seller Center tách dòng
    // riêng khỏi Phí Dịch Vụ nên map cột riêng, không ép vào serviceFee.
    sellerProtectionFee: n(income.shipping_seller_protection_fee_amount),
    affiliateFee: n(income.order_ams_commission_fee),
    // Trợ giá: SHOP chịu (voucher + xu shop hoàn) vs SÀN bù THẬT cho shop.
    sellerVoucher:
      n(income.voucher_from_seller) + n(income.seller_coin_cash_back),
    // Riêng VOUCHER (không xu hoàn) — chiết khấu trừ vào hóa đơn (issue-order):
    // voucher giảm thẳng số khách trả đơn này, xu hoàn thì khách vẫn trả đủ.
    sellerDiscountVoucher: n(income.voucher_from_seller),
    // "Trợ giá Shopee" = shopee_discount — sàn giảm trực tiếp vào giá bán rồi
    // BÙ LẠI trong escrow (đơn 260728T943X8PX: +8.750 khớp payout từng đồng).
    // KHÔNG dùng voucher_from_shopee/coins: đó là tiền sàn bù cho NGƯỜI MUA,
    // không chảy vào ví shop (đơn 2607303CGEHBCA: 52.020 không có trong escrow).
    platformSubsidy: n(income.shopee_discount),
    // Vận chuyển — đúng cột nhóm "Phí vận chuyển" của bảng Shopee.
    shippingFeeQuoted: n(income.estimated_shipping_fee),
    shippingFeeActual: shipActual,
    shipSubsidyPlatform: n(income.shopee_shipping_rebate),
    shippingFeeDiff: shipBorne,
    // Thuế sàn thu hộ. Đơn VN dùng cặp withholding_vat_tax/withholding_pit_tax
    // (GTGT + TNCN) — escrow_tax/withholding_tax là tên vùng khác, giữ để
    // tương thích (payload thật VN không trả các field đó nên không đếm đôi).
    taxWithheld:
      n(income.escrow_tax) +
      n(income.withholding_tax) +
      n(income.withholding_vat_tax) +
      n(income.withholding_pit_tax),
    // Tiền THỰC về ví — tổng đại số cuối cùng của sàn, GỐC của mọi phép tính
    // lợi nhuận (computePnlRow: platformRevenue/profitAfterTax đọc từ đây).
    actualPayout: n(income.escrow_amount),
    // ĐƠN HOÀN: tiền sàn đã trả lại khách (API trả số ÂM → lưu magnitude
    // DƯƠNG như mọi cột khác). computePnlRow dùng làm số hoàn THẬT thay cho
    // tạm tính — phủ cả 4 kịch bản refund-only/partial/return của Shopee.
    refundedAmount: Math.abs(n(income.seller_return_refund)),
    // "Nạp ví quảng cáo": sàn trích tiền đơn nạp ví ads của shop — đã nằm trong
    // escrow_amount nên lãi đơn không đổi; tách cột để (1) thác nước Dòng tiền /
    // bảng Lãi-Lỗ gọi đúng tên thay vì rơi vào "Lệch quyết toán khác", (2) dòng
    // "Chi phí quảng cáo sàn" chỉ cộng phần AdSpend VƯỢT khoản này — không trừ
    // hai lần (10/11/2026, lib/finance-definitions.ts adsChargedInOrder).
    adWalletTopup: n(income.ads_escrow_top_up_fee_or_technical_support_fee),
    // TÊN các khoản sàn trừ mà trước 11/12/2026 không có cột (docs/MOBILE-LAI-LO-DON-HANG.md
    // mục 8). CHỈ ĐỂ HIỂN THỊ ở bảng Lãi lỗ của một đơn: tiền đã nằm trong escrow_amount, công
    // thức và sổ cái đơn không đọc. Cùng trường + cùng cách đọc với INCOME_COMPONENTS bên dưới
    // (pay_per_sale: dấu chưa kiểm trên đơn thật → trị tuyệt đối).
    campaignFee: n(income.campaign_fee),
    deliveryProtectionFee: n(income.delivery_seller_protection_fee_premium_amount),
    payPerSaleFee: Math.abs(n(income.pay_per_sale)),
    // Hai vế của taxWithheld ở đơn Việt Nam; taxWithheld vẫn là tổng dùng cho công thức.
    taxVatWithheld: n(income.withholding_vat_tax),
    taxPitWithheld: n(income.withholding_pit_tax),
    // shipSubsidyShop: escrow không có nguồn — giữ nguyên 0.
    // Ba số "trên giỏ" CHỈ để hiển thị ở bảng Lãi/Lỗ Shopee (lát 4, 29/10/2026 — docs
    // DONG-TIEN-TONG-GIA-TRI-SAN-PHAM-KHAO-SAT-29-10.md mục 13), không vào công thức:
    // giá gốc, giảm giá SP của shop (order_seller_discount: original − này = selling ở
    // 97 % đơn prod), combo/mua kèm = selling − discounted. Thiếu trường → null (escrow
    // đơn hủy rỗng → bảng đọc từ OrderItem.originalPrice).
    shopeeOriginalPrice: income.order_original_price != null ? n(income.order_original_price) : null,
    shopeeSellerDiscount: income.order_seller_discount != null ? n(income.order_seller_discount) : null,
    shopeeBundleDiscount:
      income.order_selling_price != null && income.order_discounted_price != null
        ? n(income.order_selling_price) - n(income.order_discounted_price)
        : null,
  };
}

// ============================================================
// KIỂM TOÁN "SÀN TRẢ THIẾU" — DIFF TỪNG THÀNH PHẦN (01/09/2026)
//
// Bài học đơn 26082480K9AARJ: so TỔNG expectedPayout − escrow thì mọi khoản
// chỉ chốt lúc quyết toán (hoa hồng affiliate AMS, phí sàn đẻ mới sau này...)
// đều thành cáo buộc oan. Đổi luật: chụp NGUYÊN BẢN order_income ước tính làm
// mẫu số, lúc quyết toán diff từng thành phần —
//   · Phí CÓ mẫu số ước tính mà thu vượt / trợ giá HỨA mà bù thiếu → lời hứa
//     vỡ của chính sàn, buộc tội được.
//   · Khoản chỉ chốt lúc giải ngân hoặc shop tự chi → ghi nhận, KHÔNG buộc tội.
//   · Phần chênh không bóc tách được (trường lạ ngoài danh mục) → "thiếu mẫu
//     số thì không kết luận" — cùng triết lý đã chốt với Lazada. Sàn thêm
//     loại phí mới thì nó rơi vào đây: im lặng theo dõi thay vì báo oan.
// ============================================================

/** Bản income đã ép về map số thuần — dạng chung cho snapshot lẫn diff. */
type IncomeSnapshot = Record<string, number>;

/** Đọc một trường của snapshot, thiếu/NaN về 0 (cùng tinh thần hàm n). */
const gv = (inc: IncomeSnapshot, key: string): number =>
  Number(inc[key] ?? 0) || 0;

/**
 * Chụp các trường SỐ của order_income (bỏ mảng/object lồng — không dùng để
 * diff). Ghi vào Order.expectedIncome mỗi lần ước tính; bản mới nhất trước
 * giải ngân chính là "lời hứa" gần nhất của sàn.
 */
export function snapshotIncome(income: ShopeeOrderIncome): IncomeSnapshot {
  const out: IncomeSnapshot = {};
  for (const [key, value] of Object.entries(income)) {
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

/** Một dòng diff ước tính ↔ quyết toán — lưu payoutShortfallDetail, FE hiển thị. */
export interface ShortfallDetailItem {
  key: string;
  label: string;
  expected: number;
  actual: number;
  /** Tiền shop NHẬN THIẾU vì thành phần này so với ước tính (âm = nhận dư). */
  lost: number;
  /** true = tính vào payoutShortfall ("sàn trả thiếu" thật, đáng khiếu nại). */
  accused: boolean;
  note?: string;
}

interface IncomeComponent {
  key: string;
  label: string;
  read: (inc: IncomeSnapshot) => number;
  /** "fee": quyết toán CAO hơn ước tính là mất tiền; "subsidy": THẤP hơn là mất. */
  direction: "fee" | "subsidy";
  /** false = khoản chính đáng/chốt-muộn: ghi vào detail nhưng không buộc tội. */
  accusable: boolean;
  note?: string;
}

/** Ship shop THỰC CHỊU — GIỮ KHỚP công thức shipBorne trong mapShopeeEscrowFields. */
const shipBorneOf = (inc: IncomeSnapshot): number =>
  Math.max(
    gv(inc, "actual_shipping_fee") -
      (gv(inc, "buyer_paid_shipping_fee") +
        gv(inc, "shopee_shipping_rebate") +
        gv(inc, "shipping_fee_discount_from_3pl")),
    0
  );

/**
 * Danh mục thành phần diff. Trường của order_income KHÔNG có mặt ở đây (kể cả
 * trường tương lai sàn thêm) tự rơi vào dòng "chênh chưa bóc tách" không buộc
 * tội — thêm loại phí mới chỉ việc bổ sung một dòng, không sửa thuật toán.
 */
const INCOME_COMPONENTS: IncomeComponent[] = [
  // — Phí sàn CÓ trong ước tính: thu vượt là lời hứa vỡ → buộc tội —
  {
    key: "commission_fee",
    label: "Phí cố định (hoa hồng sàn)",
    read: (i) => gv(i, "commission_fee"),
    direction: "fee",
    accusable: true,
  },
  {
    key: "service_fee",
    label: "Phí Dịch Vụ (Freeship/Voucher Xtra)",
    read: (i) => gv(i, "service_fee"),
    direction: "fee",
    accusable: true,
  },
  {
    // Cùng luật chống đếm đôi seller/credit của mapShopeeEscrowFields.
    key: "transaction_fee",
    label: "Phí xử lý giao dịch",
    read: (i) => {
      const seller = gv(i, "seller_transaction_fee");
      return seller > 0 ? seller : gv(i, "credit_card_transaction_fee");
    },
    direction: "fee",
    accusable: true,
  },
  {
    key: "piship_fee",
    label: "Phí dịch vụ PiShip",
    read: (i) => gv(i, "shipping_seller_protection_fee_amount"),
    direction: "fee",
    accusable: true,
  },
  {
    key: "delivery_protection_fee",
    label: "Phí bảo hiểm giao hàng",
    read: (i) => gv(i, "delivery_seller_protection_fee_premium_amount"),
    direction: "fee",
    accusable: true,
  },
  // — Trợ giá sàn HỨA bù vào payout: bù thiếu cũng là mất tiền → buộc tội —
  {
    key: "shopee_discount",
    label: "Trợ giá Shopee vào giá bán",
    read: (i) => gv(i, "shopee_discount"),
    direction: "subsidy",
    accusable: true,
  },
  // — Khoản chính đáng / chỉ chốt lúc quyết toán: KHÔNG buộc tội —
  {
    key: "ams_fee",
    label: "Phí hoa hồng Tiếp thị liên kết (AMS)",
    read: (i) => gv(i, "order_ams_commission_fee"),
    direction: "fee",
    accusable: false,
    note: "Hoa hồng affiliate chỉ chốt lúc quyết toán — chi phí thuê KOC/affiliate của shop, không phải sàn trả thiếu.",
  },
  {
    // Shopee thêm 29/09/2026 (thư "Significant OpenAPI Updates of Payment").
    // Trị tuyệt đối: thư ghi khoản này là số âm trong Fees & Charges, dấu của
    // trường chưa kiểm trên đơn thật.
    key: "pay_per_sale",
    label: "Phí quảng cáo tính theo đơn (Pay Per Sale)",
    read: (i) => Math.abs(gv(i, "pay_per_sale")),
    direction: "fee",
    accusable: false,
    note: "Phí quảng cáo CPS shop tự bật, sàn chỉ tính sau khi đơn hoàn tất — chi phí quảng cáo của shop, không phải sàn trả thiếu.",
  },
  {
    // Kiểm prod 10/11/2026: mức trích có thể tăng giữa ước tính và quyết toán
    // (shop đổi % nạp) — trước khi có dòng này phần tăng rơi vào "unexplained".
    key: "ads_wallet_topup",
    label: "Nạp ví quảng cáo (trích từ tiền đơn)",
    read: (i) => gv(i, "ads_escrow_top_up_fee_or_technical_support_fee"),
    direction: "fee",
    accusable: false,
    note: "Shop tự bật nạp ví quảng cáo bằng tiền đơn — tiền chuyển sang ví quảng cáo của shop, không phải sàn trả thiếu.",
  },
  {
    key: "campaign_fee",
    label: "Phí chương trình khuyến mãi",
    read: (i) => gv(i, "campaign_fee"),
    direction: "fee",
    accusable: false,
    note: "Phí chương trình shop tự đăng ký với sàn.",
  },
  {
    key: "seller_voucher",
    label: "Voucher/xu do shop chịu",
    read: (i) => gv(i, "voucher_from_seller") + gv(i, "seller_coin_cash_back"),
    direction: "fee",
    accusable: false,
    note: "Khuyến mãi shop tự chi cho khách — không phải phí sàn.",
  },
  {
    key: "shipping",
    label: "Phí vận chuyển shop chịu",
    read: shipBorneOf,
    direction: "fee",
    accusable: false,
    note: "Đã theo dõi riêng ở rổ Truy thu phí ship — không tính đôi.",
  },
  {
    key: "tax",
    label: "Thuế sàn thu hộ (GTGT + TNCN)",
    read: (i) =>
      gv(i, "escrow_tax") +
      gv(i, "withholding_tax") +
      gv(i, "withholding_vat_tax") +
      gv(i, "withholding_pit_tax"),
    direction: "fee",
    accusable: false,
    note: "Thuế thu hộ theo giá trị quyết toán — nghĩa vụ thuế, không khiếu nại sàn được.",
  },
  {
    key: "selling_price",
    label: "Giá bán ghi nhận",
    read: (i) => gv(i, "order_selling_price"),
    direction: "subsidy",
    accusable: false,
    note: "Giá trị hàng thay đổi (điều chỉnh/hủy một phần) — không phải phí sàn.",
  },
];

export interface PayoutAuditResult {
  shortfall: number;
  detail: ShortfallDetailItem[] | null;
}

/**
 * So bản income ước tính ↔ quyết toán theo TỪNG THÀNH PHẦN.
 * payoutShortfall = tổng phần mất của các thành phần buộc-tội-được, chặn trần
 * bằng mức tụt escrow thật (các thành phần rẻ đi bù trừ cho thành phần đắt lên
 * — không thể "trả thiếu" nhiều hơn số tiền thực sự hụt).
 */
export function computePayoutShortfall(
  expected: IncomeSnapshot | null,
  final: IncomeSnapshot
): PayoutAuditResult {
  if (!expected) return { shortfall: 0, detail: null };
  const gap = gv(expected, "escrow_amount") - gv(final, "escrow_amount");
  // Nhận đủ hoặc dư so với sàn hứa → không có gì để soi.
  if (gap <= 0) return { shortfall: 0, detail: null };

  const detail: ShortfallDetailItem[] = [];
  let explained = 0;
  let accusedTotal = 0;
  for (const c of INCOME_COMPONENTS) {
    const exp = c.read(expected);
    const act = c.read(final);
    const lost = c.direction === "fee" ? act - exp : exp - act;
    if (lost === 0) continue;
    explained += lost;
    const accused = c.accusable && lost > 0;
    if (accused) accusedTotal += lost;
    detail.push({
      key: c.key,
      label: c.label,
      expected: exp,
      actual: act,
      lost,
      accused,
      ...(c.note ? { note: c.note } : {}),
    });
  }

  // Phần chênh KHÔNG bóc tách được theo thành phần đã biết — chỗ "sàn đẻ loại
  // phí mới" rơi vào: ghi nhận để theo dõi, không buộc tội (thiếu mẫu số thì
  // không kết luận). Ngưỡng 1đ chỉ để nuốt sai số làm tròn.
  const residual = gap - explained;
  if (Math.abs(residual) >= 1) {
    detail.push({
      key: "unexplained",
      label: "Chênh lệch chưa bóc tách được",
      expected: 0,
      actual: 0,
      lost: residual,
      accused: false,
      note: "Phần chênh nằm ở trường ngoài danh mục theo dõi — ghi lại để soi thêm, không buộc tội khi thiếu mẫu số.",
    });
  }

  return { shortfall: Math.min(accusedTotal, gap), detail };
}

// ============================================================
// KHÔNG HỎI LẠI, KHÔNG GHI LẠI ĐƠN KHÔNG ĐỔI (24/12/2026 — docs/BANG-THONG-WORKER-CO-VIEC-THI-GOI.md 8.12)
//
// Trước đó mỗi giờ MỌI đơn giải ngân trong 7 ngày bị gọi get_escrow_detail + SELECT + UPDATE dù số
// không đổi (đo prod 24/12: 34–37 nghìn đơn / giờ). Hai lớp:
//   1. Trước khi hỏi: get_escrow_list (vẫn đọc mỗi giờ) đã cho mốc giải ngân + số tiền trả của từng
//      đơn. Ghép với trạng thái giao + tiền về đang lưu + ngày VN thành một "dấu"; dấu giống lần hỏi
//      trước thì bỏ qua. Sàn sửa tiền / đổi mốc, đơn đổi trạng thái, luồng khác ghi lên đơn → dấu
//      đổi → hỏi lại ngay lượt đó. Ngày VN nằm trong dấu nên mỗi đơn vẫn được hỏi lại ít nhất một
//      lần / ngày (lưới đỡ cho ca sàn đổi cách chia phí mà tổng tiền giữ nguyên).
//      ĐƠN CÓ DẤU VẾT HOÀN (hasReturnTrace) KHÔNG BAO GIỜ được bỏ qua — hỏi mỗi giờ như trước: tiền
//      hoàn có thể vào escrow nhiều giờ sau lần đổi trạng thái cuối, và luồng quét đơn hoàn tự ghi
//      số phí lên đơn đã quyết toán mà KHÔNG sửa cột "sàn trả thiếu" (returns-sync.ts) — chỉ lượt
//      hỏi ở đây mới gỡ được cảnh báo oan đó.
//   2. Sau khi hỏi: so trước khi ghi (rowDiffers), giống thì không UPDATE.
// Dấu chỉ được ghi khi lần hỏi cho ra ĐÚNG số đang lưu (hai lần liên tiếp sàn trả cùng một số): đơn
// vừa quyết toán, đơn vừa đổi số, lần sàn trả lệch nhất thời đều được hỏi lại ở lượt kế.
// Dấu nhớ trong RAM: khởi động lại hoặc chạy nhiều worker thì cùng lắm hỏi THỪA một lượt, không bao
// giờ hỏi thiếu. Mỗi gian chỉ giữ các đơn của cửa sổ đang quét.
// Đường lui: SYNC_WRITE_ALWAYS=1 → hỏi và ghi lại mọi đơn như trước.
// ============================================================

interface ReleasedEscrow {
  /** null = sàn không trả mốc giải ngân. */
  releasedAt: Date | null;
  payoutAmount: number | null;
}

/** Cột nhẹ đủ để quyết định có hỏi sàn không (đọc bằng SQL thô, xem readEscrowCheckRows). */
export interface EscrowCheckRow {
  orderCode: string;
  isSettled: boolean;
  shippingStatus: string;
  returnStatus: string;
  platformReturnStatus: string | null;
  refundedAmount: Prisma.Decimal | number;
  actualPayout: Prisma.Decimal | number;
}

/**
 * Đọc cột nhẹ của một lô mã đơn. SQL thô với MỘT tham số mảng: chữ câu lệnh cố định dù lô dài ngắn
 * thế nào. Viết bằng `in: [...]` của Prisma thì mỗi độ dài lô là một câu khác, lấn bộ nhớ 100 câu
 * của kết nối và làm phình pg_stat_statements. Prod 24/12: kế hoạch chung = Index Scan trên
 * Order_channelId_orderCode_key.
 */
async function readEscrowCheckRows(channelId: string, orderCodes: string[]): Promise<Map<string, EscrowCheckRow>> {
  const rows = await prisma.$queryRaw<EscrowCheckRow[]>`
    SELECT "orderCode", "isSettled", "shippingStatus"::text AS "shippingStatus",
           "returnStatus"::text AS "returnStatus", "platformReturnStatus", "refundedAmount", "actualPayout"
    FROM "Order"
    WHERE "channelId" = ${channelId} AND "orderCode" = ANY(${orderCodes}::text[])`;
  return new Map(rows.map((r) => [r.orderCode, r]));
}

/** Đơn đã từng có yêu cầu hoàn / tiền hoàn: số escrow còn có thể đổi sau giải ngân → luôn hỏi lại. */
export function hasReturnTrace(
  row: Pick<EscrowCheckRow, "returnStatus" | "platformReturnStatus" | "refundedAmount">
): boolean {
  return row.returnStatus !== "NONE" || row.platformReturnStatus != null || Number(row.refundedAmount) !== 0;
}

/** Dấu của một đơn đã giải ngân — đổi bất kỳ vế nào là phải hỏi lại get_escrow_detail. */
export function escrowCheckMark(
  row: Pick<EscrowCheckRow, "shippingStatus" | "actualPayout">,
  released: ReleasedEscrow,
  now: Date = new Date()
): string {
  return [
    vnDateKeyOf(now),
    released.releasedAt?.getTime() ?? "",
    released.payoutAmount ?? "",
    row.shippingStatus,
    // Tiền về ĐANG LƯU: luồng khác (quét đơn hoàn, sửa tay) ghi lên đơn thì dấu đổi theo.
    Number(row.actualPayout),
  ].join("|");
}

/** Gian → (mã đơn → dấu của lần hỏi gần nhất). */
const escrowMarks = new Map<string, Map<string, string>>();

/** Chỉ dùng cho test: quên mọi dấu như vừa khởi động lại worker. */
export function resetEscrowMarks(): void {
  escrowMarks.clear();
}

/** Số mã đơn đọc cột nhẹ mỗi câu. */
const CHECK_READ_CHUNK = 500;

/**
 * Kéo đối soát thật của MỘT gian Shopee: escrow_list (đơn đã giải ngân trong
 * daysBack ngày) → escrow_detail từng đơn → ghi cột GĐ2 của Order.
 */
export async function syncShopeeSettlements(
  channel: Channel,
  opts: SyncShopeeSettlementsOptions = {}
): Promise<SyncShopeeSettlementsResult> {
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const daysBack = opts.daysBack ?? 90;

  const result: SyncShopeeSettlementsResult = {
    transactions: 0,
    ordersUpdated: 0,
    ordersUnchanged: 0,
    ordersSkipped: 0,
    ordersNotFound: 0,
    pages: 0,
  };

  // Gom (order_sn → mốc + số tiền giải ngân) trên toàn lượt chạy rồi mới ghi DB.
  const released = new Map<string, ReleasedEscrow>();

  const nowSec = Math.floor(Date.now() / 1000);
  const startFrom = nowSec - daysBack * 24 * 60 * 60;

  for (
    let winFrom = startFrom;
    winFrom < nowSec && result.pages < MAX_PAGES;
    winFrom += WINDOW_SEC
  ) {
    const winTo = Math.min(winFrom + WINDOW_SEC, nowSec);
    let pageNo = 1; // Shopee đánh số trang từ 1
    let more = true;

    while (more && result.pages < MAX_PAGES) {
      const data = await getEscrowList({
        accessToken,
        shopId,
        releaseTimeFrom: winFrom,
        releaseTimeTo: winTo,
        pageNo,
        pageSize: PAGE_SIZE,
      });
      result.pages++;

      const list = data.response?.escrow_list ?? [];
      for (const row of list) {
        if (!row.order_sn) continue;
        result.transactions++;
        released.set(row.order_sn, {
          releasedAt: row.escrow_release_time ? new Date(row.escrow_release_time * 1000) : null,
          payoutAmount: row.payout_amount ?? null,
        });
      }

      more = data.response?.more === true && list.length > 0;
      pageNo++;
    }
  }

  // Đơn nào phải hỏi sàn: chưa quyết toán, có dấu vết hoàn, hoặc dấu khác lần hỏi trước.
  const always = syncWriteAlways();
  const skipUnchanged = opts.skipUnchanged === true && !always;
  const prevMarks = escrowMarks.get(channel.id);
  const marks = new Map<string, string>(); // dấu của lượt này — thay hẳn bộ cũ khi xong
  const toAsk: { orderSn: string; mark: string }[] = [];
  const codes = [...released.keys()];
  for (let i = 0; i < codes.length; i += CHECK_READ_CHUNK) {
    const chunk = codes.slice(i, i + CHECK_READ_CHUNK);
    const rows = await readEscrowCheckRows(channel.id, chunk);
    for (const orderSn of chunk) {
      const row = rows.get(orderSn);
      if (!row) {
        result.ordersNotFound++;
        continue;
      }
      const mark = escrowCheckMark(row, released.get(orderSn)!);
      if (skipUnchanged && row.isSettled && !hasReturnTrace(row) && prevMarks?.get(orderSn) === mark) {
        marks.set(orderSn, mark);
        result.ordersSkipped++;
        continue;
      }
      toAsk.push({ orderSn, mark });
    }
  }

  // Chi tiết từng đơn đã giải ngân → cột GĐ2. Lỗi MỘT đơn không chặn đơn khác.
  for (const { orderSn, mark } of toAsk) {
    try {
      const detail = await getEscrowDetail({ accessToken, shopId, orderSn });
      const income = detail.response?.order_income;
      if (!income) continue;

      // Đọc dòng đang lưu NGAY TRƯỚC khi so / ghi (sau lệnh gọi sàn): số ước tính mới nhất làm mẫu
      // số "sàn trả thiếu", và phép so không dùng dữ liệu cũ. Một câu cố định mỗi đơn — đơn phải hỏi
      // sàn giờ chỉ còn ít nên không cần đọc theo lô.
      const order: SettledEscrowRow | null = await prisma.order.findUnique({
        where: { channelId_orderCode: { channelId: channel.id, orderCode: orderSn } },
        select: SETTLED_ESCROW_SELECT,
      });
      if (!order) continue; // đơn vừa bị xóa
      // Sàn không trả mốc: giữ mốc đang lưu của đơn đã quyết toán, không thì mỗi lượt mốc lại trôi.
      const releasedAt =
        released.get(orderSn)?.releasedAt ?? (order.isSettled ? order.settledAt : null) ?? new Date();

      // KIỂM TOÁN PHÍ SÀN rổ #2 "sàn trả thiếu": diff snapshot ước tính CỦA
      // CHÍNH SÀN với bản quyết toán, TỪNG THÀNH PHẦN (computePayoutShortfall
      // — chỉ buộc tội phí có mẫu số bị thu vượt, khoản chốt-muộn như hoa hồng
      // AMS không thành cáo buộc). Đơn CÓ hoàn tiền (seller_return_refund ≠ 0)
      // bị loại: payout tụt vì khách hoàn là CHÍNH ĐÁNG, báo là báo oan.
      // Ghi một lần lúc quyết toán; chạy lặp idempotent ra cùng số.
      const hasRefund = Math.abs(n(income.seller_return_refund)) > 0;
      const expectedSnap =
        order.expectedIncome && typeof order.expectedIncome === "object"
          ? (order.expectedIncome as IncomeSnapshot)
          : null;
      let audit: PayoutAuditResult = { shortfall: 0, detail: null };
      if (!hasRefund) {
        if (expectedSnap) {
          audit = computePayoutShortfall(expectedSnap, snapshotIncome(income));
        } else if (order.expectedPayout !== null) {
          // CHẾ ĐỘ TƯƠNG THÍCH — đơn chụp ước tính trước bản diff thành phần:
          // chỉ có tổng expectedPayout, trừ tay được đúng thủ phạm báo oan đã
          // biết là phí AMS. Mẫu số AMS: đơn CHƯA settle thì cột affiliateFee
          // còn là số ước tính; đơn ĐÃ settle (worker quét lặp cửa sổ 90 ngày)
          // cột đã bị ghi đè số thật — coi ước tính là 0 (AMS vốn chỉ chốt lúc
          // quyết toán), kẻo amsDelta tự triệt tiêu và số oan sống lại mỗi giờ.
          const estimatedAms = order.isSettled ? 0 : Number(order.affiliateFee);
          const amsDelta = Math.max(
            n(income.order_ams_commission_fee) - estimatedAms,
            0
          );
          audit.shortfall = Math.max(
            Number(order.expectedPayout) - n(income.escrow_amount) - amsDelta,
            0
          );
        }
      }

      // So bằng null trần (rowDiffers coi null = null); DbNull chỉ dùng lúc ghi.
      const data = { ...mapShopeeEscrowToOrder(income, releasedAt), payoutShortfall: audit.shortfall };
      const differs = rowDiffers(order as unknown as Record<string, unknown>, {
        ...data,
        payoutShortfallDetail: audit.detail,
      });
      if (always || differs) {
        await prisma.order.update({
          where: { id: order.id },
          select: { id: true },
          data: {
            ...data,
            payoutShortfallDetail:
              audit.detail === null
                ? Prisma.DbNull
                : (audit.detail as unknown as Prisma.InputJsonValue),
          },
        });
        result.ordersUpdated++;
      } else {
        result.ordersUnchanged++;
        // Chỉ ghi dấu khi sàn trả ĐÚNG số đang lưu. Vừa ghi (đơn mới quyết toán, sàn đổi số, nhánh
        // tương thích ở trên tính khác giữa lần đầu và lần sau) thì lượt kế hỏi lại để xác nhận.
        marks.set(orderSn, mark);
      }
    } catch (err) {
      console.error(
        `[Shopee Settle] Lỗi escrow_detail đơn ${orderSn} (gian "${channel.shopName}"):`,
        (err as Error).message
      );
    }
  }

  // Chỉ nhịp giờ dùng dấu; lượt hỏi đủ (nút tay, nạp lịch sử) không động vào.
  if (skipUnchanged) escrowMarks.set(channel.id, marks);
  return result;
}

// ============================================================
// ƯỚC TÍNH PHÍ CHO ĐƠN CHƯA GIẢI NGÂN — P&L REAL-TIME
//
// get_escrow_detail trả được SỐ ƯỚC TÍNH của chính Shopee cho đơn CHƯA payout
// (khớp màn "Doanh thu đơn hàng ước tính" trên Seller Center). Yêu cầu chủ shop
// 05/08: bảng Lãi/Lỗ phải real-time — đơn mới có phí tạm tính ngay, không chờ
// giải ngân. Ghi vào CÙNG bộ cột phí nhưng GIỮ isSettled=false ("chờ đối
// soát"); khi sàn giải ngân thật, syncShopeeSettlements ghi đè số cuối cùng.
// ============================================================

// LÁT B BĂNG THÔNG WORKER (12/10/2026, anh Trung chốt — docs/BANG-THONG-WORKER-CO-VIEC-THI-GOI.md):
// trước đó MỌI đơn chưa quyết toán trong cửa sổ bị hỏi lại + ghi lại mỗi 10'
// dù số không đổi (prod ~170 nghìn UPDATE + ngần ấy call/ngày; 98% số ước tính
// cuối = số quyết toán đúng từng đồng). Nay chọn đơn theo ba nguồn:
//   · đơn CHƯA CÓ SỐ (expectedPayout null): hỏi mỗi lượt như cũ (phản ánh chủ
//     shop 06/08 "phí đơn mới hiện chậm");
//   · đơn vừa ĐỔI shippingStatus / returnStatus trong lượt quét này (mã đơn do
//     đồng bộ đơn + quét đơn hoàn đưa sang); webhook có móc riêng bên dưới;
//   · lưới đỡ MỘT lần/ngày cho đơn đã giao chưa quyết toán (khoản chốt muộn
//     không kèm đổi trạng thái, ví dụ hoa hồng affiliate) — mẫu số Kiểm toán phí
//     sàn luôn là lời hứa gần nhất của sàn.
// Mọi lần hỏi đều SO TRƯỚC KHI GHI (rowDiffers): khác mới UPDATE.

export type ShopeeEscrowSweep =
  /** Đơn chưa có số + mã đơn vừa đổi trạng thái (mặc định mỗi lượt 10'). */
  | "new"
  /** Như "new" + mọi đơn ĐÃ GIAO chưa quyết toán trong cửa sổ (lưới đỡ 1 lần/ngày). */
  | "delivered"
  /** Mọi đơn chưa quyết toán trong cửa sổ (gian mới nạp lịch sử). */
  | "all";

export interface SyncShopeePendingEstimatesOptions {
  /** Chỉ xét đơn tạo trong N ngày gần nhất. Mặc định 7. */
  daysBack?: number;
  /** Trần số đơn mỗi lượt (mỗi đơn 1 call API — giữ quota). */
  limit?: number;
  /** Phạm vi chọn đơn — xem ShopeeEscrowSweep. Mặc định "new". */
  sweep?: ShopeeEscrowSweep;
  /** Mã đơn vừa đổi trạng thái trong lượt quét này → hỏi lại dù đã có số. */
  orderCodes?: string[];
}

export interface SyncShopeePendingEstimatesResult {
  /** Số đơn được hỏi sàn lượt này. */
  scanned: number;
  /** Số đơn sàn trả số KHÁC số đang lưu → đã ghi. */
  updated: number;
  /** Số đơn sàn trả đúng số đang lưu → không ghi. */
  unchanged: number;
  errors: number;
}

/** Cột ước tính đang lưu cần đọc để so với số sàn vừa trả (đúng các khóa mapShopeeEscrowFields + 2 cột mẫu số). */
const ESCROW_ESTIMATE_SELECT = {
  id: true,
  orderCode: true,
  fixedFee: true,
  paymentFee: true,
  serviceFee: true,
  sellerProtectionFee: true,
  affiliateFee: true,
  sellerVoucher: true,
  sellerDiscountVoucher: true,
  platformSubsidy: true,
  shippingFeeQuoted: true,
  shippingFeeActual: true,
  shipSubsidyPlatform: true,
  shippingFeeDiff: true,
  taxWithheld: true,
  actualPayout: true,
  refundedAmount: true,
  adWalletTopup: true,
  // Ba cột "trên giỏ" thêm 29/10 nhưng sót ở đây → rowDiffers thấy thiếu khóa, lần hỏi nào
  // cũng ghi lại dù số không đổi (2 ca test escrow-estimate-sweep đỏ từ đó). Bổ sung 10/11.
  shopeeOriginalPrice: true,
  shopeeSellerDiscount: true,
  shopeeBundleDiscount: true,
  // Năm cột tên phí 11/12 — thiếu ở đây thì rowDiffers thấy thiếu khóa và lần hỏi nào cũng ghi lại
  // (đúng bẫy của ba cột "trên giỏ" phía trên).
  campaignFee: true,
  deliveryProtectionFee: true,
  payPerSaleFee: true,
  taxVatWithheld: true,
  taxPitWithheld: true,
  expectedPayout: true,
  expectedIncome: true,
} satisfies Prisma.OrderSelect;

type EscrowEstimateRow = Prisma.OrderGetPayload<{ select: typeof ESCROW_ESTIMATE_SELECT }>;

/**
 * Cột đang lưu của đơn ĐÃ GIẢI NGÂN cần đọc để tính "sàn trả thiếu" và so trước khi ghi. affiliateFee
 * còn là mẫu số phí AMS của nhánh tương thích (chỉ là số ước tính khi đơn CHƯA settle). `satisfies`
 * buộc đủ mọi cột của mapper: thêm cột mới mà quên là tsc báo đỏ.
 */
const SETTLED_ESCROW_SELECT = {
  ...ESCROW_ESTIMATE_SELECT,
  isSettled: true,
  settledAt: true,
  payoutShortfall: true,
  payoutShortfallDetail: true,
} as const satisfies Prisma.OrderSelect & Record<keyof ReturnType<typeof mapShopeeEscrowToOrder>, true>;

type SettledEscrowRow = Prisma.OrderGetPayload<{ select: typeof SETTLED_ESCROW_SELECT }>;

/** Bản ghi ước tính từ order_income — KHÔNG đụng isSettled/settledAt. */
export function escrowEstimateData(income: ShopeeOrderIncome) {
  return {
    ...mapShopeeEscrowFields(income),
    // Snapshot MẪU SỐ cho Kiểm toán phí sàn: số escrow ước tính mới nhất của
    // chính Shopee + NGUYÊN BẢN các trường số (diff từng thành phần lúc quyết
    // toán). syncShopeeSettlements KHÔNG ghi đè hai cột này.
    expectedPayout: n(income.escrow_amount),
    expectedIncome: snapshotIncome(income),
  };
}

/** Ghi ước tính cho một đơn nếu khác số đang lưu. Trả true khi có ghi. */
async function applyShopeeEscrowEstimate(row: EscrowEstimateRow, income: ShopeeOrderIncome): Promise<boolean> {
  const data = escrowEstimateData(income);
  if (!syncWriteAlways() && !rowDiffers(row as unknown as Record<string, unknown>, data)) return false;
  await prisma.order.update({ where: { id: row.id }, select: { id: true }, data });
  return true;
}

export async function syncShopeePendingEscrowEstimates(
  channel: Channel,
  opts: SyncShopeePendingEstimatesOptions = {}
): Promise<SyncShopeePendingEstimatesResult> {
  const daysBack = opts.daysBack ?? 7;
  const limit = opts.limit ?? 300;
  const sweep = opts.sweep ?? "new";
  const codes = [...new Set(opts.orderCodes ?? [])];

  // Đơn CHƯA quyết toán, chưa hủy, mới tạo gần đây — đơn hủy không có escrow,
  // đơn đã settled do luồng chính thống quản.
  const base: Prisma.OrderWhereInput = {
    channelId: channel.id,
    isSettled: false,
    shippingStatus: { not: ShippingStatus.CANCELLED },
    createdAt: { gte: new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000) },
  };
  const scope: Prisma.OrderWhereInput[] = [{ expectedPayout: null }];
  if (codes.length > 0) scope.push({ orderCode: { in: codes } });
  if (sweep === "delivered") scope.push({ shippingStatus: ShippingStatus.DELIVERED });
  const orders = await prisma.order.findMany({
    where: sweep === "all" ? base : { ...base, OR: scope },
    select: ESCROW_ESTIMATE_SELECT,
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  const result: SyncShopeePendingEstimatesResult = { scanned: orders.length, updated: 0, unchanged: 0, errors: 0 };
  if (orders.length === 0) return result;

  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  for (const order of orders) {
    try {
      const detail = await getEscrowDetail({ accessToken, shopId, orderSn: order.orderCode });
      const income = detail.response?.order_income;
      // Đơn quá mới sàn chưa dựng xong bản nháp phí → bỏ qua êm, lượt sau lấy.
      if (!income) continue;
      if (await applyShopeeEscrowEstimate(order, income)) result.updated++;
      else result.unchanged++;
    } catch (err) {
      // Lỗi một đơn (đơn chưa có escrow, mạng...) không chặn đơn khác.
      result.errors++;
      console.error(
        `[Shopee Estimate] Lỗi escrow_detail đơn ${order.orderCode} (gian "${channel.shopName}"):`,
        (err as Error).message
      );
    }
  }

  return result;
}

/**
 * Lưới đỡ ước tính "delivered" chạy MỘT lần mỗi ngày (giờ VN) cho mỗi gian —
 * nhớ trong RAM theo khóa ngày; restart worker thì cùng lắm thêm một lượt.
 * Trả true đúng lượt đầu tiên của ngày.
 */
const escrowSweepDay = new Map<string, string>();
export function claimDailyEscrowSweep(channelId: string, now: Date = new Date(), store = escrowSweepDay): boolean {
  const key = vnDateKeyOf(now);
  if (store.get(channelId) === key) return false;
  store.set(channelId, key);
  return true;
}

/**
 * Ước tính phí escrow cho MỘT đơn — móc từ worker webhook: đơn vừa tạo/đổi
 * trạng thái nhận số phí tạm tính NGAY (yêu cầu chủ shop 06/08: P&L đơn mới
 * đang phải chờ nhịp quét nên phí hiện chậm), không đợi vòng quét.
 * Đơn đã isSettled bỏ qua — số THẬT do syncShopeeSettlements quản, không cho
 * ước tính ghi đè. Sàn chưa dựng bản nháp phí (đơn quá mới) → trả false êm,
 * lượt webhook đổi trạng thái sau hoặc vòng quét sẽ lấy được. Số không đổi
 * so với đang lưu → không ghi (vẫn trả true: đã có số).
 */
export async function syncShopeeEscrowEstimateForOrder(
  channel: Channel,
  orderCode: string
): Promise<boolean> {
  const order = await prisma.order.findUnique({
    where: { channelId_orderCode: { channelId: channel.id, orderCode } },
    select: { ...ESCROW_ESTIMATE_SELECT, isSettled: true },
  });
  if (!order || order.isSettled) return false;

  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const detail = await getEscrowDetail({ accessToken, shopId, orderSn: orderCode });
  const income = detail.response?.order_income;
  if (!income) return false;

  await applyShopeeEscrowEstimate(order, income);
  return true;
}
