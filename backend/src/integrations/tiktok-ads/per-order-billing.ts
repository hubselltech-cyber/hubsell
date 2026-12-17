// ============================================================
// TIKTOK ADS — CHIẾN DỊCH GMV MAX THU PHÍ THEO ĐƠN (mục tiêu "Net Sales" / Doanh số thuần). THUẦN — không DB, không gọi sàn.
// Nguồn, số đo và các cách đã loại: docs/ADS-TIKTOK-GMV-MAX.md mục 16 + 17 (17/12/2026).
//
// Chiến dịch thường trừ số dư quảng cáo theo lượt hiển thị. Chiến dịch Net Sales trừ THẲNG TRONG ĐƠN lúc quyết toán
// (Seller Center: "Phí tối ưu hóa doanh số thuần (NSO)", API gmv_max_ad_fee_amount):
//   phí = doanh thu đơn ÷ ROI mục tiêu × (1 + thuế); đơn hủy / hoàn không mất phí.
// Báo cáo quảng cáo vẫn trả `cost` = doanh thu đơn ĐẶT ÷ ROI (gồm cả đơn hủy, chưa thuế) → tiền thật phải đọc ở đơn.
//
// Tài liệu Marketing API không có trường nào nói mục tiêu Net Sales (optimization_goal chỉ khai báo VALUE = Gross revenue)
// → nhận diện bằng số, đòi ĐỦ BỐN dấu hiệu. Ngân sách không giới hạn MỘT MÌNH không đủ: có chiến dịch thường cũng để vậy
// (prod 17/12: 20 / 83 chiến dịch có ngày tiêu tiền mà 0 đơn). Thử ngược trên 6.662 chiến dịch có ngân sách: riêng hai dấu
// hiệu về số chỉ khớp nhầm 2 cái, đều mới chạy 1 ngày → đòi từ 2 ngày khớp.
// ============================================================

import { TIKTOK_PER_ORDER_FEE_TAX_RATE } from "../../config/ads-vat";
import { tiktokEstProfit, type TiktokBreakeven } from "../../lib/tiktok-breakeven";

/**
 * Từ mức này trở lên là số TikTok tự điền cho "không giới hạn ngân sách" (thật: 99.999.999.900). Ngân sách khách đặt lớn
 * nhất từng thấy là 1,1 tỷ.
 */
export const TIKTOK_UNLIMITED_BUDGET_MIN = 10_000_000_000;

/** Ngân sách ngày để TÍNH và HIỂN THỊ: không giới hạn → 0 (quy ước sẵn có của AdsCampaign.budget). */
export function tiktokDailyBudget(raw: number): number {
  return raw >= TIKTOK_UNLIMITED_BUDGET_MIN ? 0 : raw;
}

/** Chi phí một ngày được coi là bám ROI mục tiêu khi lệch không quá 0,5 % (sàn làm tròn từng đơn). */
const TARGET_MATCH_TOLERANCE = 0.005;
const MIN_MATCHED_DAYS = 2;

export interface PerOrderBillingInput {
  /** AdsCampaign.budget NGUYÊN SỐ SÀN TRẢ (chưa qua tiktokDailyBudget). */
  budget: number;
  roasTarget: number | null;
  roasTargetPrev: number | null;
  /** Mọi ngày DB có số của chiến dịch. */
  days: { expense: number; orders: number; gmv: number }[];
}

/**
 * true = thu phí theo đơn · false = chắc chắn không phải · null = chưa đủ căn cứ, nơi gọi GIỮ kết luận đang lưu
 * (mục tiêu này không đổi được sau khi tạo chiến dịch, nên khách đổi ROI nhiều lần không làm mất kết luận cũ).
 */
export function detectPerOrderBilling(c: PerOrderBillingInput): boolean | null {
  if (c.budget < TIKTOK_UNLIMITED_BUDGET_MIN || c.roasTarget == null) return false;
  const spent = c.days.filter((d) => d.expense > 0);
  // Chỉ trả tiền khi có đơn → một ngày tiêu tiền mà 0 đơn là bằng chứng ngược.
  if (spent.some((d) => d.orders <= 0)) return false;
  const targets = [c.roasTarget, c.roasTargetPrev].filter((t): t is number => t != null && t > 0);
  const matched = spent.filter((d) => targets.some((t) => Math.abs(d.gmv / d.expense / t - 1) <= TARGET_MATCH_TOLERANCE)).length;
  return matched >= MIN_MATCHED_DAYS && matched * 2 >= spent.length ? true : null;
}

/** Phần đơn KHÔNG hủy trong lứa đơn dùng tính hòa vốn (theo số đơn). */
function keptOrderShare(be: Pick<TiktokBreakeven, "orders" | "cancelledOrders">): number {
  const all = be.orders + be.cancelledOrders;
  return all > 0 ? be.orders / all : 1;
}

/**
 * ROI mục tiêu thấp nhất còn huề vốn. Khác `breakevenRoi` ở hai chỗ, đều do cách thu tiền: phí trong đơn đã gồm thuế
 * (× 1,15) và đơn hủy không mất phí (× tỷ lệ đơn không hủy — biên lãi của hòa vốn đã chia cho cả doanh thu đơn hủy).
 */
export function perOrderBreakevenTarget(be: TiktokBreakeven): number | null {
  return be.breakevenRoi != null ? be.breakevenRoi * (1 + TIKTOK_PER_ORDER_FEE_TAX_RATE) * keptOrderShare(be) : null;
}

/** Tiền quảng cáo shop thật sự mất cho một khoản `cost` sàn báo của chiến dịch thu theo đơn. */
export function perOrderRealCost(cost: number, be: Pick<TiktokBreakeven, "orders" | "cancelledOrders">): number {
  return cost * (1 + TIKTOK_PER_ORDER_FEE_TAX_RATE) * keptOrderShare(be);
}

/** Lãi/lỗ ước tính của một chiến dịch trong kỳ xem — như tiktokEstProfit, chi phí tính theo cách chiến dịch bị thu tiền. */
export function campaignEstProfit(
  perOrderBilling: boolean,
  gmv: number,
  spend: number,
  be: TiktokBreakeven | null | undefined
): number | null {
  return tiktokEstProfit(gmv, perOrderBilling && be ? perOrderRealCost(spend, be) : spend, be);
}
