// ============================================================
// TIKTOK ADS — CHẨN ĐOÁN MỘT CHIẾN DỊCH GMV MAX (19/09/2026). THUẦN — không DB, không gọi sàn.
//
// Vì sao chỉ GỢI Ý: chiến dịch tạo từ Seller Center không sửa được qua Marketing API (probe 19/09/2026 — 40002 "Shop must belong
// to a Business Center account", ticket #4455484) → Hubsell đưa kết luận + con số, khách tự sửa trong Seller Center.
//
// Mọi kết luận ghép từ SỐ ĐÃ CÓ: ROI mục tiêu + ngân sách ngày (báo cáo sàn), ROI thực + chi tiêu (báo cáo sàn), ROI hòa vốn + biên
// lãi (đơn ĐÃ ĐỐI SOÁT — breakeven.ts). Hai mốc không phải số của khách lấy từ tài liệu TikTok (tính năng tự tăng ngân sách của
// GMV Max, đọc 19/09/2026: "reached at least 90% of your ROI target and at least 80% of your budget has been used"):
//   · BUDGET_USED_PCT 80  — tiêu từ 80% ngân sách ngày = ngân sách đang là thứ chặn.
//   · TARGET_REACHED_PCT 90 — ROI thực từ 90% mục tiêu = coi như đạt mục tiêu (chỉ dùng cho kết luận "ngân sách chặn").
//
// HẠ ROI MỤC TIÊU ĐI TỪNG NẤC (anh Trung 08/10/2026, cùng luật với Shopee chốt 04/10): "hạ mục tiêu" không phải một phát về sát
// sàn — mỗi lần hạ TARGET_STEP_PCT (10%), rồi để TikTok chạy đủ TARGET_STEP_WAIT_HOURS mới xét nấc kế. Mốc đổi =
// AdsCampaign.roasTargetChangedAt (đồng bộ thấy roas_bid trên sàn khác số đang lưu — khách sửa trong Seller Center; Hubsell không
// sửa được chiến dịch GMV Max qua API). NÂNG mục tiêu lên hòa vốn khi đang đặt dưới hòa vốn thì vẫn một phát: đó là chặn lỗ.
//
// SÀN HẠ TỚI + VẠCH "MỤC TIÊU ĐANG GHÌM" (anh Trung 08/10/2026 chiều, ca ANO: ROI thực 13,84 / mục tiêu 15 / hòa vốn 5,58 / tiêu 12%
// ngân sách mà máy nói "chưa thấy gì cần sửa" chỉ vì ROI đã ≥ 90% mục tiêu — bản 19/09 chỉ khuyên hạ khi CHƯA đạt):
//   · Sàn = profitFloorRoas(biên, lãi mong muốn/100đ) — giữ được mức lãi khách muốn sau quảng cáo (mặc định 5đ/100đ, khách sửa);
//     không thấp hơn hòa vốn. Căn cứ + nguồn xem đầu mục trong shopee/ads-assistant-rules.ts.
//   · Mục tiêu đang ghìm khi ROI thực < mục tiêu × TARGET_BINDING_BAND (1,1) và ngân sách còn dư — kể cả đã đạt mục tiêu
//     (TikTok: "Lower ROI targets boost delivery and GMV, while higher targets may limit spend").
//   · ROI vượt mục tiêu quá 10% mà vẫn tiêu ít → mục tiêu không phải thứ chặn, hạ không giúp; thứ chặn nằm ở video / sản phẩm.
//   · Sau mỗi nấc hạ: so lãi tuyệt đối 2 ngày trọn trước / sau (stepProfitCheck). Không tăng → GIỮ, không hạ tiếp.
// ============================================================

import { breakevenUnusableReason } from "./auto-rules";
import {
  TIKTOK_BUDGET_STEP_PCT,
  TIKTOK_BUDGET_USED_PCT,
  TIKTOK_MAX_DELIVERY_BUDGET_MAX_MULT,
  TIKTOK_MAX_DELIVERY_REVIEW_DAYS,
  TIKTOK_MIN_DAILY_BUDGET,
  TIKTOK_MIN_FULL_DAYS,
  TIKTOK_NO_DELIVERY_BUDGET_PCT,
  TIKTOK_TARGET_STEP_WAIT_HOURS,
  type TiktokBreakeven,
} from "../../lib/tiktok-breakeven";
import { profitPer100AtRoi } from "./breakeven";
import { perOrderBreakevenTarget, perOrderRealCost, tiktokDailyBudget } from "./per-order-billing";
import {
  DEFAULT_MIN_KEEP_PER_100,
  TARGET_BINDING_BAND,
  TARGET_STEP_PCT,
  profitFloorRoas,
  type StepProfitCheck,
} from "../shopee/ads-assistant-rules";

export const BUDGET_USED_PCT = TIKTOK_BUDGET_USED_PCT;
export const TARGET_REACHED_PCT = 90;
/** Mỗi lần tăng ngân sách 30% (15/10/2026 — nguồn ở lib/tiktok-breakeven.ts). */
export const BUDGET_STEP_PCT = TIKTOK_BUDGET_STEP_PCT;

/** Ngân sách ngày sau một nấc tăng BUDGET_STEP_PCT, làm tròn 10.000. null khi không rõ ngân sách. */
export function nextBudgetStep(budget: number): number | null {
  if (!(budget > 0)) return null;
  return Math.round((budget * (1 + BUDGET_STEP_PCT)) / 10_000) * 10_000;
}
/** 72 giờ — căn cứ TikTok "keep each ROI setting for at least three full days" (xem lib/tiktok-breakeven.ts). */
export const TARGET_STEP_WAIT_HOURS = TIKTOK_TARGET_STEP_WAIT_HOURS;
export { TARGET_STEP_PCT, TARGET_BINDING_BAND, DEFAULT_MIN_KEEP_PER_100 };

/**
 * Khoảng xem có đủ MIN_FULL_DAYS ngày TRỌN (bỏ hôm nay) để xét ca "không ra đơn" không. Thuần. Khoảng 1–2 ngày hoặc chỉ hôm nay → false
 * → route truyền fullDaysRunning = null (luật cũ), tránh kết luận "không phân phối" chỉ vì khách đang xem một ngày.
 */
export function noOrdersWindowOk(startDate: string, endDate: string, today: string): boolean {
  const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
  const end = endDate < yesterday ? endDate : yesterday;
  if (startDate > end) return false;
  const days = Math.round((new Date(`${end}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000) + 1;
  return days >= MIN_FULL_DAYS;
}

/** Nấc hạ kế tiếp của ROI mục tiêu: giảm TARGET_STEP_PCT, 1 số lẻ, không thủng sàn. null = đã sát sàn. */
export function nextRoiTargetStep(target: number, floor: number): number | null {
  const stepped = Math.round(target * (1 - TARGET_STEP_PCT) * 10) / 10;
  const next = Math.max(stepped, floor);
  return next < target ? next : null;
}

/** Số giờ còn phải theo dõi sau lần đổi mục tiêu gần nhất (0 = hết khóa / chưa từng đổi). */
export function targetWatchHoursLeft(changedAt: Date | null | undefined, now: Date): number {
  if (!changedAt) return 0;
  const left = TARGET_STEP_WAIT_HOURS - (now.getTime() - changedAt.getTime()) / 3_600_000;
  return left > 0 ? Math.ceil(left) : 0;
}

/** Số ngày trọn tối thiểu trước khi nhận định không ra đơn (TikTok: giữ mỗi mức ROI ≥ 3 ngày trọn). */
export const MIN_FULL_DAYS = TIKTOK_MIN_FULL_DAYS;
/** Dưới mức này của ngân sách ngày = "TikTok không phân phối" (20% — mặc định tự chọn). */
export const NO_DELIVERY_BUDGET_PCT = TIKTOK_NO_DELIVERY_BUDGET_PCT;

export type CampaignAdviceKind =
  | "paused" // chiến dịch đang tắt — không chẩn đoán
  | "no_spend" // chưa tiêu tiền trong khoảng xem
  | "learning" // 15/10: mới bật, chưa đủ MIN_FULL_DAYS ngày trọn mà chưa có đơn → chưa nhận định
  | "no_delivery" // 15/10: ≥ MIN_FULL_DAYS ngày trọn, 0 đơn, tiêu < NO_DELIVERY_BUDGET_PCT% ngân sách → TikTok không phân phối: hạ ROI một nấc
  | "no_orders" // 15/10: ≥ MIN_FULL_DAYS ngày trọn, 0 đơn mà đã tiêu tiền thật → tạm dừng, đừng hạ ROI
  | "no_breakeven" // chưa có mốc hòa vốn tin được → chưa kết luận lãi / lỗ
  | "losing" // ROI thực dưới hòa vốn
  | "target_below" // đang lãi nhưng ROI mục tiêu đặt dưới hòa vốn
  | "budget_capped" // đạt mục tiêu + tiêu gần hết ngân sách
  | "target_binding" // lãi, ROI bám mục tiêu, tiêu ít ngân sách → mục tiêu đang ghìm phân phối, còn nấc để hạ
  | "target_watching" // như target_binding nhưng mục tiêu vừa đổi < TARGET_STEP_WAIT_HOURS → giữ nguyên, theo dõi
  | "target_hold" // nấc hạ gần nhất không ra thêm lãi → giữ mục tiêu, không hạ tiếp
  // 08/11/2026 — PHÂN PHỐI TỐI ĐA (bid_type NO_BID, mốc AdsCampaign.maxDeliverySince): không có ROI mục tiêu chặn lỗ.
  | "max_delivery_learning" // < MIN_FULL_DAYS ngày trọn từ lúc chuyển → ROI còn dao động, chưa kết luận; nhắc hẹn ngày kết thúc
  | "max_delivery_review" // ≥ MAX_DELIVERY_REVIEW_DAYS ngày trọn mà vẫn lãi → đến lúc khách tự quyết: quay về ROI mục tiêu / đẩy tiếp
  | "healthy";

export interface CampaignAdviceInput {
  /**
   * Chiến dịch chạy bằng tài khoản quảng cáo NGOẠI TỆ (21/12/2026, ./fx.ts): loại tiền + ngân sách nguyên tệ. Có hai trường này
   * thì mọi câu nhắc tới ngân sách nói bằng nguyên tệ — đó là con số khách gõ vào Ads Manager. `budget` vẫn là số đồng để tính.
   */
  currency?: string;
  budgetOrig?: number | null;
  status: string;
  roasTarget: number | null;
  /** Ngân sách ngày như sàn trả; 0 hoặc số "không giới hạn" của TikTok = không có trần để so. */
  budget: number;
  /** Chiến dịch thu phí theo đơn (AdsCampaign.perOrderBilling) → nhánh kết luận riêng. Bỏ trống = không. */
  perOrderBilling?: boolean;
  breakeven: TiktokBreakeven | null;
  /**
   * Vì sao hòa vốn CHƯA tin được ("" = tin được). Bỏ trống → xét theo luật của hòa vốn CHIẾN DỊCH (breakevenUnusableReason). Tab Hòa
   * vốn sản phẩm truyền vào kết luận của chính dòng sản phẩm (hòa vốn nguồn "product" có bộ điều kiện riêng: đủ đơn, đủ giá vốn).
   */
  breakevenProblem?: string;
  /** Chi tiêu + doanh thu sàn báo trong khoảng xem. */
  spend: number;
  gmv: number;
  /** Số đơn sàn báo trong khoảng xem (broadOrder); bỏ trống = không xét ca "không ra đơn". */
  orders?: number;
  /** Số ngày trọn chiến dịch đã có số (advice-inputs loadCampaignFullDays); null / bỏ trống = không biết → không xét ca "không ra đơn". */
  fullDaysRunning?: number | null;
  /** Chi tiêu trung bình của những NGÀY TRỌN có tiêu tiền trong khoảng xem (không tính hôm nay); null = chưa có ngày nào. */
  avgDailySpend: number | null;
  /** Lần gần nhất Hubsell thấy ROI mục tiêu đổi (AdsCampaign.roasTargetChangedAt); còn trong khóa thì không gợi ý hạ tiếp. */
  roasTargetChangedAt?: Date | null;
  /** Lãi tối thiểu muốn giữ sau quảng cáo (đ / 100đ doanh thu) — cấu hình gian; bỏ trống = mặc định. */
  minKeepPer100?: number;
  /** So lãi tuyệt đối trước / sau nấc hạ gần nhất (stepProfitCheck của shopee/ads-assistant-rules). */
  stepCheck?: StepProfitCheck | null;
  /**
   * 08/11/2026 — lúc Hubsell thấy chiến dịch chuyển sang PHÂN PHỐI TỐI ĐA (AdsCampaign.maxDeliverySince). Có mốc + roasTarget null
   * → nhánh riêng: khởi động / lỗ / đánh giá theo số ngày trọn kể từ mốc. Bỏ trống = ROI mục tiêu (hoặc dòng cũ chưa có mốc → luật cũ).
   */
  maxDeliverySince?: Date | null;
  /** ROI mục tiêu NGAY TRƯỚC lần đổi gần nhất (AdsCampaign.roasTargetPrev) — mức để khuyên "quay về" sau Phân phối tối đa. */
  roasTargetPrev?: number | null;
  /** Mốc "bây giờ" (test truyền vào). */
  now?: Date;
}

/** Số ngày trọn (theo ngày VN) từ lúc chuyển sang Phân phối tối đa tới hôm nay: chuyển hôm nay = 0, hôm qua = 1. Thuần. */
export function maxDeliveryFullDays(since: Date, now: Date): number {
  const dayMs = 86_400_000;
  const sinceDay = Math.floor((since.getTime() + 7 * 3_600_000) / dayMs);
  const today = Math.floor((now.getTime() + 7 * 3_600_000) / dayMs);
  return Math.max(0, today - sinceDay);
}

/** "dd/mm" theo giờ VN của mốc chuyển — in trong dữ kiện. */
function vnShortDate(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 3_600_000);
  return `${String(vn.getUTCDate()).padStart(2, "0")}/${String(vn.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Số ngày trọn tối thiểu rồi mới nhắc khách đánh giá Phân phối tối đa đang lãi (TikTok "evaluate after the first 5-7 days"). */
export const MAX_DELIVERY_REVIEW_DAYS = TIKTOK_MAX_DELIVERY_REVIEW_DAYS;
export const MAX_DELIVERY_END_DATE_NOTE = "Kiểm tra đã hẹn ngày kết thúc chưa — không hẹn thì TikTok không tự quay về ROI mục tiêu.";

export interface CampaignAdvice {
  kind: CampaignAdviceKind;
  /** Nhãn ngắn của kết luận. */
  label: string;
  /**
   * DỮ KIỆN, mỗi ý một dòng (anh Trung 19/09: viết dồn một đoạn trong ô lý do rất khó đọc — xuống dòng từng nhận định rồi mới kết luận).
   * FE in mỗi phần tử một dòng.
   */
  points: string[];
  /** KẾT LUẬN + việc nên làm — in riêng, sau các dữ kiện. */
  conclusion: string;
  /** points + conclusion nối lại (cho chỗ chỉ cần một chuỗi). */
  text: string;
  /** warn = đang mất tiền / sắp mất tiền; info = có việc đáng cân nhắc; ok = ổn; muted = chưa kết luận được. */
  tone: "warn" | "info" | "ok" | "muted";
  /** % ngân sách ngày đang dùng (trung bình ngày có tiêu tiền); null = không tính được. */
  budgetUsedPct: number | null;
  /** Lãi sau quảng cáo trên mỗi 100đ doanh thu ở ROI THỰC; null = chưa có hòa vốn tin được. */
  keepPer100: number | null;
  /** Có nên đưa đường tới Seller Center (kết luận kéo theo việc sửa chiến dịch). */
  editInSellerCenter: boolean;
  /** target_binding: nấc ROI mục tiêu nên hạ xuống (giảm 10%, không dưới sàn an toàn); null = kết luận khác. */
  nextTarget: number | null;
  /** target_binding: lãi / 100đ doanh thu nếu ROI thực về đúng nextTarget. */
  keepAtNextTarget: number | null;
  /** Sàn không hạ mục tiêu xuống dưới (giữ lãi mong muốn, không dưới hòa vốn); null khi chưa có hòa vốn hoặc biên không đủ. */
  safeTarget: number | null;
  /** Lãi mong muốn / 100đ đã dùng để tính safeTarget. */
  minKeepPer100: number;
  /** target_watching: còn bao nhiêu giờ phải theo dõi sau lần đổi mục tiêu gần nhất; null = không trong khóa. */
  watchHoursLeft: number | null;
  /** budget_capped: ngân sách ngày nên nâng lên (+BUDGET_STEP_PCT, làm tròn 10.000); null = kết luận khác / không rõ ngân sách. */
  nextBudget: number | null;
}

const num = (n: number, d = 2) => n.toLocaleString("vi-VN", { maximumFractionDigits: d });

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

export function campaignAdvice(input: CampaignAdviceInput): CampaignAdvice {
  const i = { ...input, budget: tiktokDailyBudget(input.budget) };
  const budgetUsedPct = i.avgDailySpend != null && i.budget > 0 ? Math.round((i.avgDailySpend / i.budget) * 100) : null;
  // Ngân sách bằng NGUYÊN TỆ cho chiến dịch ngoại tệ: nấc tăng làm tròn theo đơn vị của tiền đó (không phải 10.000đ).
  const fxBudget =
    i.currency && i.currency !== "VND" && i.budgetOrig != null && i.budgetOrig > 0 && i.budget > 0 ? { currency: i.currency, orig: i.budgetOrig } : null;
  const origText = (v: number) => `${v.toLocaleString("vi-VN", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${fxBudget?.currency ?? ""}`;
  const budgetLabel = fxBudget ? origText(fxBudget.orig) : vnd(i.budget);
  const nextOrigBudget = fxBudget ? Math.max(Math.round(fxBudget.orig * (1 + BUDGET_STEP_PCT)), Math.floor(fxBudget.orig) + 1) : null;
  /** Ngân sách (đồng) sau một nấc tăng. */
  const nextBudgetOf = (): number | null =>
    fxBudget && nextOrigBudget != null ? Math.round(nextOrigBudget * (i.budget / fxBudget.orig)) : nextBudgetStep(i.budget);
  const nextBudgetLabel = (next: number) => (fxBudget && nextOrigBudget != null ? origText(nextOrigBudget) : vnd(next));
  const minKeepPer100 = i.minKeepPer100 ?? DEFAULT_MIN_KEEP_PER_100;
  const make = (
    kind: CampaignAdviceKind,
    label: string,
    tone: CampaignAdvice["tone"],
    points: string[],
    conclusion: string,
    extra: {
      keepPer100?: number | null;
      editInSellerCenter?: boolean;
      nextTarget?: number | null;
      keepAtNextTarget?: number | null;
      safeTarget?: number | null;
      watchHoursLeft?: number | null;
      nextBudget?: number | null;
    } = {}
  ): CampaignAdvice => ({
    kind,
    label,
    tone,
    points,
    conclusion,
    text: [...points, conclusion].filter(Boolean).join(" "),
    budgetUsedPct,
    keepPer100: extra.keepPer100 ?? null,
    editInSellerCenter: extra.editInSellerCenter ?? false,
    nextTarget: extra.nextTarget ?? null,
    keepAtNextTarget: extra.keepAtNextTarget ?? null,
    safeTarget: extra.safeTarget ?? null,
    minKeepPer100,
    watchHoursLeft: extra.watchHoursLeft ?? null,
    nextBudget: extra.nextBudget ?? null,
  });

  if (i.status !== "ongoing") return make("paused", "Đang tạm dừng", "muted", [], "Chiến dịch đang tắt nên không có gì để chẩn đoán.");

  // KHÔNG RA ĐƠN (anh Trung 15/10/2026 đêm: "chạy theo đề xuất mà không ra đơn thì sao / sau bao lâu thì nhận định hạ ROI") — xét TRƯỚC mọi
  // phép so ROI vì ROI 0 không nói gì về mục tiêu. Ba ca theo số ngày trọn đã bật và mức tiêu:
  //   · chưa đủ MIN_FULL_DAYS ngày trọn → "Đang khởi động", chưa nhận định (TikTok tối ưu ROI theo ngày, giữ mỗi mức ≥ 3 ngày trọn);
  //   · đủ ngày, tiêu < NO_DELIVERY_BUDGET_PCT% ngân sách (hoặc chưa tới mức ngân sách tối thiểu) → "TikTok không phân phối": ROI mục tiêu cao
  //     hơn mức máy tìm được khách → hạ MỘT nấc 10%, không dưới sàn, chờ 3 ngày trọn; sát sàn rồi thì thêm video / Phân phối tối đa 3–5 ngày
  //     (TikTok "Best practices for Max delivery": khởi động bằng Max delivery 3–5 ngày, ngân sách ≥ 10 × giá trị đơn);
  //   · đủ ngày, đã tiêu tiền thật mà 0 đơn → "Tiêu tiền không ra đơn": ĐỪNG hạ ROI (hạ chỉ cho máy tiêu mạnh hơn), tạm dừng, xem lại giá / ảnh / video.
  const fullDays = i.fullDaysRunning ?? null;
  if (i.orders != null && i.orders <= 0 && fullDays != null) {
    const daysLine = `Bật được ${fullDays} ngày trọn, chưa có đơn nào.`;
    if (fullDays < MIN_FULL_DAYS) {
      return make(
        "learning",
        "Đang khởi động",
        "muted",
        [daysLine, i.spend > 0 ? `Đã tiêu ${vnd(i.spend)}.` : "Chưa tiêu tiền."],
        `Mới bật, chưa đủ ${MIN_FULL_DAYS} ngày trọn để nhận định — TikTok tối ưu ROI theo ngày, giữ nguyên cài đặt tới hết ${MIN_FULL_DAYS} ngày trọn.`
      );
    }
    const spendLine =
      budgetUsedPct != null ? `Mỗi ngày tiêu khoảng ${budgetUsedPct}% ngân sách (${budgetLabel}).` : i.spend > 0 ? `Đã tiêu ${vnd(i.spend)}.` : "Chưa tiêu tiền trong khoảng xem.";
    const lowDelivery = budgetUsedPct != null ? budgetUsedPct < NO_DELIVERY_BUDGET_PCT : i.spend < TIKTOK_MIN_DAILY_BUDGET;
    if (!lowDelivery && i.spend >= TIKTOK_MIN_DAILY_BUDGET) {
      return make(
        "no_orders",
        "Tiêu tiền không ra đơn",
        "warn",
        [daysLine, spendLine],
        `Đã tiêu ${vnd(i.spend)} mà chưa có đơn nào — đừng hạ ROI mục tiêu, hạ chỉ cho TikTok tiêu mạnh hơn vào thứ chưa bán được. Tạm dừng chiến dịch trong Seller Center, xem lại giá, ảnh, video rồi mới chạy lại.`,
        { editInSellerCenter: true }
      );
    }
    // Không phân phối: sàn giữ lãi (nếu đã có hòa vốn tin được) chặn nấc hạ; chưa có hòa vốn thì vẫn hạ 10% nhưng không có sàn để chặn.
    const beEarly = (i.breakevenProblem ?? breakevenUnusableReason(i.breakeven)) ? null : i.breakeven;
    const floorEarly =
      beEarly && beEarly.margin != null && beEarly.breakevenRoi != null
        ? Math.max(
            profitFloorRoas(beEarly.margin, minKeepPer100) ?? 0,
            Math.ceil(beEarly.breakevenRoi * 10 - 1e-9) / 10,
            i.perOrderBilling ? Math.ceil((perOrderBreakevenTarget(beEarly) ?? 0) * 10 - 1e-9) / 10 : 0
          )
        : null;
    const hoursLeft = targetWatchHoursLeft(i.roasTargetChangedAt, i.now ?? new Date());
    if (i.roasTarget != null && hoursLeft > 0) {
      return make(
        "target_watching",
        "Theo dõi sau đổi mục tiêu",
        "muted",
        [daysLine, spendLine],
        `Mục tiêu vừa đổi chưa đủ ${TARGET_STEP_WAIT_HOURS} giờ — chưa có đơn trong lúc TikTok học lại là bình thường. Giữ nguyên, còn khoảng ${hoursLeft} giờ nữa mới xét tiếp.`,
        { safeTarget: floorEarly, watchHoursLeft: hoursLeft }
      );
    }
    const nextTarget = i.roasTarget != null ? nextRoiTargetStep(i.roasTarget, floorEarly ?? 0) : null;
    // Chiến dịch Doanh số thuần không có chế độ Phân phối tối đa.
    const maxDelivery = i.perOrderBilling ? "thêm video mới để TikTok có cái phân phối" : `thêm video mới hoặc chạy Phân phối tối đa ${MIN_FULL_DAYS}–5 ngày để TikTok có dữ liệu (cách TikTok khuyên cho sản phẩm chưa có lịch sử)`;
    const conclusion =
      i.roasTarget == null
        ? `Chiến dịch Phân phối tối đa mà vẫn không tiêu, không đơn — vấn đề ở video hoặc sản phẩm, không phải mục tiêu: thêm video, xem lại giá và ảnh.`
        : nextTarget == null
          ? `ROI mục tiêu ${num(i.roasTarget)} đã sát sàn giữ lãi${floorEarly != null ? ` ${num(floorEarly)}` : ""}, không hạ nữa — ${maxDelivery}.`
          : `ROI mục tiêu ${num(i.roasTarget)} cao hơn mức TikTok tìm được khách nên máy gần như không phân phối. Hạ một nấc xuống ${num(nextTarget)}` +
            `${floorEarly != null ? ` (không dưới ${num(floorEarly)})` : " (chưa có hòa vốn để chặn sàn — nhập giá vốn)"}, giữ ${MIN_FULL_DAYS} ngày trọn rồi xét tiếp; vẫn không phân phối thì ${maxDelivery}.`;
    return make("no_delivery", "TikTok không phân phối", "info", [daysLine, spendLine], conclusion, {
      editInSellerCenter: true,
      nextTarget,
      safeTarget: floorEarly,
    });
  }

  if (!(i.spend > 0)) return make("no_spend", "Chưa tiêu tiền", "muted", [], "Chiến dịch chưa tiêu tiền trong khoảng ngày đang xem.");

  const roi = i.gmv / i.spend;
  const budgetPoint = budgetUsedPct != null ? `Mỗi ngày tiêu khoảng ${budgetUsedPct}% ngân sách (${budgetLabel}).` : "";
  // "Đã đạt" chỉ khi ROI thực ≥ mục tiêu; từ 90% tới dưới mục tiêu nói "gần đạt" (13,84 so với 15 mà ghi "đã đạt" gây hiểu lầm — 08/10).
  const targetPoint = () => {
    if (i.roasTarget == null) return "Chiến dịch chạy phân phối tối đa (không đặt ROI mục tiêu).";
    const word = roi >= i.roasTarget ? "đã đạt" : roi >= (i.roasTarget * TARGET_REACHED_PCT) / 100 ? `gần đạt (từ ${TARGET_REACHED_PCT}%)` : "chưa đạt";
    return `ROI mục tiêu đang đặt ${num(i.roasTarget)} — ${word}.`;
  };

  // PHÂN PHỐI TỐI ĐA (08/11/2026): có mốc chuyển + không còn ROI mục tiêu → dòng dữ kiện riêng, dùng ở mọi kết luận bên dưới.
  const md = i.maxDeliverySince && i.roasTarget == null ? { days: maxDeliveryFullDays(i.maxDeliverySince, i.now ?? new Date()), since: vnShortDate(i.maxDeliverySince) } : null;
  const mdLine = md
    ? `Phân phối tối đa từ ${md.since} (${md.days} ngày trọn): TikTok tiêu trọn ${i.budget > 0 ? budgetLabel + "/ngày" : "ngân sách"} để đẩy doanh thu, không có ROI mục tiêu chặn, không được bảo vệ ROI.`
    : "";

  const why = i.breakevenProblem ?? breakevenUnusableReason(i.breakeven);
  const be = i.breakeven;
  if (why || !be || be.breakevenRoi == null || be.margin == null) {
    return make(
      "no_breakeven",
      "Chưa kết luận được",
      md ? "info" : "muted",
      [mdLine, `ROI thực ${num(roi)}.`, `Chưa có mốc hòa vốn đủ tin: ${why || "chưa tính được hòa vốn"}.`].filter(Boolean),
      md
        ? `Đang Phân phối tối đa mà chưa có hòa vốn thì không ai biết đang lỗ hay lãi — nhập đủ giá vốn cho sản phẩm của chiến dịch ngay. ${MAX_DELIVERY_END_DATE_NOTE}`
        : "Chưa nói được chiến dịch đang lãi hay lỗ. Nhập đủ giá vốn cho sản phẩm của chiến dịch là có kết luận."
    );
  }

  // THU PHÍ THEO ĐƠN (17/12/2026): không ngân sách, không bảo vệ ROI, ROI luôn đúng bằng mục tiêu → chỉ còn một câu hỏi có
  // nghĩa: mục tiêu đang đặt có trả nổi phí không. Không khuyên hạ mục tiêu / tăng ngân sách như chiến dịch thường.
  const minTarget = i.perOrderBilling && i.roasTarget != null ? perOrderBreakevenTarget(be) : null;
  if (i.roasTarget != null && minTarget != null) {
    const left = be.margin * 100 - perOrderRealCost(100 / i.roasTarget, be);
    // Làm tròn LÊN một số lẻ: TikTok nhận ROI một số lẻ, làm tròn xuống là vẫn lỗ.
    const minTargetText = num(Math.ceil(minTarget * 10 - 1e-9) / 10);
    const points = [
      "Chiến dịch Doanh số thuần: TikTok trừ phí thẳng vào đơn giao được, đơn hủy không mất phí.",
      `ROI mục tiêu đang đặt ${num(i.roasTarget)} · hòa vốn ${minTargetText} (đã tính thuế trong phí).`,
      `Mỗi 100đ doanh thu ${left >= 0 ? "còn lãi" : "lỗ"} khoảng ${num(Math.abs(left), 1)}đ sau quảng cáo.`,
    ];
    return i.roasTarget < minTarget
      ? make("losing", "Quảng cáo đang lỗ", "warn", points, `Phí mỗi đơn đang cao hơn phần lãi. Nâng ROI mục tiêu lên ít nhất ${minTargetText}.`, {
          keepPer100: left,
          editInSellerCenter: true,
        })
      : make("healthy", "Đang lãi", "ok", points, "Quảng cáo đang có lãi, chưa thấy gì cần sửa.", { keepPer100: left });
  }

  const beRoi = be.breakevenRoi;
  const margin = be.margin;
  const keep = profitPer100AtRoi(margin, roi);
  const roiPoint = `ROI thực ${num(roi)} · hòa vốn ${num(beRoi)}.`;
  const keepPoint = keep != null ? `Mỗi 100đ doanh thu ${keep >= 0 ? "còn lãi" : "lỗ"} khoảng ${num(Math.abs(keep), 1)}đ sau quảng cáo.` : "";
  const reached = i.roasTarget == null || roi >= (i.roasTarget * TARGET_REACHED_PCT) / 100;
  const facts = (...more: string[]) => [roiPoint, keepPoint, ...more].filter(Boolean);
  // Sàn an toàn: giữ lãi mong muốn, không dưới hòa vốn. null = biên không đủ cho mức lãi mong muốn.
  const profitFloor = profitFloorRoas(margin, minKeepPer100);
  const safeTarget = profitFloor != null ? Math.max(profitFloor, Math.ceil(beRoi * 10 - 1e-9) / 10) : null;

  // ===== PHÂN PHỐI TỐI ĐA (08/11/2026 — anh Trung: "có gì để Hubsell cảnh báo tới khách khi khách dùng tính năng này") =====
  // TikTok tiêu trọn ngân sách riêng, không có mục tiêu nào chặn lỗ, không ROI protection → hòa vốn của Hubsell là lưới duy nhất.
  // Mốc TikTok (Best practices for Max delivery): ROI dao động mấy ngày đầu, chạy 3–5 ngày, đánh giá sau 5–7 ngày, lỗ thì giảm ngân
  // sách / quay về ROI mục tiêu, ngân sách không quá 5 lần chi tiêu lúc còn ROI mục tiêu, hết lịch mới tự quay về (không hẹn = không về).
  if (md) {
    const mdFacts = (...more: string[]) => [mdLine, roiPoint, keepPoint, ...more].filter(Boolean);
    // Mức quay về: mục tiêu cũ nếu còn trên sàn an toàn; không thì sàn an toàn; không có sàn thì hòa vốn làm tròn lên.
    const beCeil = Math.ceil(beRoi * 10 - 1e-9) / 10;
    const backTarget = i.roasTargetPrev != null && i.roasTargetPrev >= (safeTarget ?? beCeil) ? i.roasTargetPrev : (safeTarget ?? beCeil);
    const backNote = i.roasTargetPrev != null && backTarget === i.roasTargetPrev ? ` (mức trước khi chuyển)` : "";
    if (md.days < MIN_FULL_DAYS) {
      const early = roi < beRoi ? ` Hiện ROI thực đang dưới hòa vốn — lỗ sâu thì giảm ngân sách ngay, không cần đợi; Hubsell báo lại khi đủ ${MIN_FULL_DAYS} ngày.` : "";
      return make(
        "max_delivery_learning",
        "Phân phối tối đa — đang khởi động",
        roi < beRoi ? "warn" : "info",
        mdFacts(),
        `Chưa đủ ${MIN_FULL_DAYS} ngày trọn để kết luận — ROI thường dao động mạnh mấy ngày đầu Phân phối tối đa.${early} ${MAX_DELIVERY_END_DATE_NOTE}`,
        { keepPer100: keep, safeTarget, editInSellerCenter: roi < beRoi }
      );
    }
    if (roi < beRoi) {
      return make(
        "losing",
        "Phân phối tối đa đang lỗ",
        "warn",
        mdFacts(),
        `Không có ROI mục tiêu nào chặn nên TikTok cứ tiêu dù đang lỗ. Quay về ROI mục tiêu, đặt ${num(backTarget)}${backNote}, hoặc giảm ngân sách ngày; loại bớt video tiêu tiền mà ROI thấp trong bảng video.`,
        { keepPer100: keep, editInSellerCenter: true, safeTarget, nextTarget: backTarget }
      );
    }
    if (md.days >= MAX_DELIVERY_REVIEW_DAYS) {
      const nextBudget = nextBudgetOf();
      return make(
        "max_delivery_review",
        "Phân phối tối đa — đến lúc đánh giá",
        "info",
        mdFacts(budgetPoint),
        `Đã chạy ${md.days} ngày trọn và vẫn lãi — TikTok khuyên đánh giá sau 5–7 ngày. Muốn ổn định: quay về ROI mục tiêu, đặt ${num(backTarget)}${backNote}. Muốn đẩy tiếp: giữ Phân phối tối đa, tăng ngân sách tối đa ${Math.round(BUDGET_STEP_PCT * 100)}%/ngày` +
          (nextBudget != null ? ` (${budgetLabel} → ${nextBudgetLabel(nextBudget)})` : "") +
          ` và không quá ${TIKTOK_MAX_DELIVERY_BUDGET_MAX_MULT} lần mức chi tiêu lúc còn ROI mục tiêu. ${MAX_DELIVERY_END_DATE_NOTE}`,
        { keepPer100: keep, editInSellerCenter: true, safeTarget, nextTarget: backTarget, nextBudget }
      );
    }
    return make(
      "healthy",
      "Phân phối tối đa — đang lãi",
      "ok",
      mdFacts(budgetPoint),
      `Đang lãi. Giữ nguyên tới đủ ${MAX_DELIVERY_REVIEW_DAYS} ngày trọn rồi đánh giá (TikTok khuyên 5–7 ngày). ${MAX_DELIVERY_END_DATE_NOTE}`,
      { keepPer100: keep, safeTarget }
    );
  }

  if (roi < beRoi) {
    const raise = i.roasTarget != null && i.roasTarget < beRoi ? `Nâng ROI mục tiêu lên ít nhất ${num(beRoi)}. ` : "";
    return make(
      "losing",
      "Quảng cáo đang lỗ",
      "warn",
      // Mục tiêu đặt DƯỚI hòa vốn thì "đã đạt mục tiêu" là câu vô nghĩa (đạt mà vẫn lỗ) → nói thẳng nó thấp hơn hòa vốn.
      facts(i.roasTarget != null && i.roasTarget < beRoi ? `ROI mục tiêu đang đặt ${num(i.roasTarget)} — thấp hơn hòa vốn.` : targetPoint()),
      `Quảng cáo đang ăn vào vốn. ${raise}Loại bớt video tiêu tiền mà ROI thấp trong bảng video của chiến dịch (hoặc bật tự động loại).`,
      { keepPer100: keep, editInSellerCenter: true, safeTarget }
    );
  }
  if (i.roasTarget != null && i.roasTarget < beRoi) {
    return make(
      "target_below",
      "Mục tiêu dưới hòa vốn",
      "warn",
      facts(`ROI mục tiêu đang đặt ${num(i.roasTarget)} — thấp hơn hòa vốn.`),
      `Hiện vẫn lãi, nhưng TikTok được phép kéo ROI xuống tới mức mục tiêu, tức là xuống vùng lỗ. Nâng ROI mục tiêu lên ít nhất ${num(beRoi)}.`,
      { keepPer100: keep, editInSellerCenter: true, safeTarget }
    );
  }
  if (budgetUsedPct != null && budgetUsedPct >= BUDGET_USED_PCT && reached) {
    // Nấc tăng 30% (TikTok Max delivery: "tăng dần thêm 30% mỗi ngày"); tăng rồi giữ 3 ngày trọn như nấc ROI. Hoặc bật "tự tăng ngân sách"
    // của TikTok (+50%/bước, tối đa 10 lần/ngày, về lại hôm sau) — khách chọn.
    const nextBudget = nextBudgetOf();
    return make(
      "budget_capped",
      "Ngân sách đang chặn",
      "info",
      facts(targetPoint(), budgetPoint),
      "Chiến dịch đang lãi và gần tiêu hết ngân sách — ngân sách đang là thứ chặn đơn. " +
        (nextBudget != null
          ? `Tăng ngân sách ngày một nấc ${Math.round(BUDGET_STEP_PCT * 100)}%, từ ${budgetLabel} lên ${nextBudgetLabel(nextBudget)}, rồi giữ ${TARGET_STEP_WAIT_HOURS / 24} ngày trọn mới tăng tiếp; hoặc bật "Tự tăng ngân sách" của TikTok trong chiến dịch.`
          : "Tăng ngân sách ngày thì có thêm đơn ở cùng mức lãi."),
      { keepPer100: keep, editInSellerCenter: true, safeTarget, nextBudget }
    );
  }
  if (i.roasTarget != null && budgetUsedPct != null && budgetUsedPct < BUDGET_USED_PCT) {
    const ok = { keepPer100: keep, safeTarget };
    // ROI vượt mục tiêu quá 10% mà vẫn tiêu ít: mục tiêu không phải thứ ghìm — hạ nữa cũng không thêm phân phối.
    if (roi >= i.roasTarget * TARGET_BINDING_BAND) {
      return make(
        "healthy",
        "Đang lãi",
        "ok",
        facts(targetPoint(), budgetPoint, "ROI thực vượt mục tiêu khá xa mà vẫn tiêu ít: mục tiêu không phải thứ đang chặn."),
        "Hạ ROI mục tiêu lúc này không thêm được phân phối. Muốn thêm đơn thì thêm video / sản phẩm vào chiến dịch.",
        { ...ok, editInSellerCenter: true }
      );
    }
    const bindingFacts = facts(targetPoint(), budgetPoint, "Đang lãi nhưng tiêu ít: ROI bám sát mục tiêu nên mục tiêu đang ghìm TikTok phân phối dè dặt.");
    // Khóa cứng giữa hai nấc: mục tiêu vừa đổi thì để TikTok chạy đủ TARGET_STEP_WAIT_HOURS rồi mới xét hạ tiếp.
    const hoursLeft = targetWatchHoursLeft(i.roasTargetChangedAt, i.now ?? new Date());
    if (hoursLeft > 0) {
      return make(
        "target_watching",
        "Theo dõi sau đổi mục tiêu",
        "ok",
        bindingFacts,
        `Mục tiêu vừa đổi chưa đủ ${TARGET_STEP_WAIT_HOURS} giờ — TikTok còn đang học lại. Giữ nguyên, còn khoảng ${hoursLeft} giờ nữa mới xét hạ nấc tiếp.`,
        { ...ok, watchHoursLeft: hoursLeft }
      );
    }
    // Nấc hạ gần nhất không ra thêm lãi tuyệt đối → giữ, không hạ tiếp.
    const sc = i.stepCheck;
    if (sc?.flat) {
      return make(
        "target_hold",
        "Giữ mục tiêu",
        "ok",
        facts(targetPoint(), budgetPoint, `Sau nấc hạ gần nhất (${sc.changedOn}): lãi ${sc.days} ngày sau ${vnd(sc.after)}, ${sc.days} ngày trước ${vnd(sc.before)}.`),
        "Hạ mục tiêu không ra thêm lãi — đã tới mức phân phối thêm chỉ thêm chi phí. Giữ ROI mục tiêu hiện tại.",
        ok
      );
    }
    if (safeTarget == null) {
      return make(
        "healthy",
        "Đang lãi",
        "ok",
        bindingFacts,
        `Biên lãi ${num(margin * 100, 1)}% không đủ cho mức lãi mong muốn ${minKeepPer100}đ/100đ nên không có mức hạ an toàn. Giữ mục tiêu; muốn hạ thì giảm mức lãi mong muốn trong cấu hình.`,
        ok
      );
    }
    const nextTarget = nextRoiTargetStep(i.roasTarget, safeTarget);
    if (nextTarget == null) {
      return make(
        "healthy",
        "Đang lãi",
        "ok",
        bindingFacts,
        `ROI mục tiêu đã sát mức an toàn ${num(safeTarget)} (giữ lãi từ ${minKeepPer100}đ/100đ), không còn nấc để hạ. Giữ nguyên.`,
        ok
      );
    }
    const keepAtNextTarget = profitPer100AtRoi(margin, nextTarget);
    return make(
      "target_binding",
      "Mục tiêu đang ghìm phân phối",
      "info",
      bindingFacts,
      `Giảm ROI mục tiêu một nấc, từ ${num(i.roasTarget)} xuống ${num(nextTarget)}, rồi theo dõi ${TARGET_STEP_WAIT_HOURS} giờ mới giảm tiếp.` +
        (keepAtNextTarget != null ? ` Ở ${num(nextTarget)} mỗi 100đ doanh thu còn lãi khoảng ${num(keepAtNextTarget, 1)}đ.` : "") +
        ` Không xuống dưới ${num(safeTarget)} (giữ lãi từ ${minKeepPer100}đ/100đ).` +
        // TikTok "About ROI protection" (09/2026): hạ ROI mục tiêu quá một lần trong ngày (hoặc nâng tay) → mất bảo vệ ROI của ngày đó.
        " Chỉ giảm một lần trong ngày — giảm lần hai là mất bảo vệ ROI của TikTok hôm đó.",
      { ...ok, editInSellerCenter: true, nextTarget, keepAtNextTarget }
    );
  }
  return make("healthy", "Đang lãi", "ok", facts(targetPoint(), budgetPoint), "Quảng cáo đang có lãi, chưa thấy gì cần sửa.", { keepPer100: keep, safeTarget });
}

/** Chi tiêu trung bình của những ngày TRỌN có tiêu tiền (bỏ hôm nay — ngày chưa hết). Thuần. */
export function avgDailySpendOf(days: { date: string; expense: number }[], today: string): number | null {
  const full = days.filter((d) => d.date < today && d.expense > 0);
  if (full.length === 0) return null;
  return full.reduce((s, d) => s + d.expense, 0) / full.length;
}
