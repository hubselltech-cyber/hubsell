import type { MyPlanResponse } from "@/types/api";

/**
 * MỘT BẢN DỰNG, HAI NỀN TẢNG CÙNG HÀNH VI (anh Trung 08/10) — lấy luật khắt
 * khe hơn làm chuẩn chung, không rẽ nhánh theo Platform:
 * - Apple 3.1.3(f): app miễn phí đi kèm công cụ web trả phí được miễn IAP với
 *   điều kiện không mua trong app và KHÔNG có lời mời mua ở ngoài; Apple đã
 *   từ chối 06/10 chỉ vì thấy "gói · dùng thử · còn N ngày".
 * - Google Play Payments mục 4: không dẫn tới cách thanh toán khác qua link /
 *   nút / chữ / luồng UI.
 * → App KHÔNG nhắc gói, dùng thử, giá, gia hạn, nâng gói, nơi mua. Dải nhắc
 *   chỉ nêu SỰ KIỆN kỹ thuật: tính năng nâng cao tạm khóa từ ngày nào, đơn vẫn
 *   đồng bộ, liên hệ quản trị viên shop. Nhắc "sắp hết hạn" chỉ cho thuê bao
 *   ĐÃ TRẢ TIỀN (khách mua trên web rồi); tài khoản dùng thử không nhắc trước —
 *   người duyệt store luôn dùng tài khoản dùng thử.
 *
 * CẬP NHẬT 10/10/2026 — Apple từ chối 3.1.1 LẦN 3 kể cả khi app đã câm hoàn
 * toàn về gói ("gói mua ngoài app phải mua được trong app"). Anh Trung chốt
 * bán qua In-App Purchase → iOS nay CÓ màn Gói dịch vụ (/plan, PlanStoreScreen)
 * và dải nhắc/Tài khoản dẫn tới đó; chữ trên dải vẫn trung tính như trên (vẫn
 * đúng cho Android — Android chưa nối Google Play Billing nên KHÔNG có lối vào
 * mua). Mọi câu chữ nhắc nơi mua ngoài app / so giá VẪN CẤM cả hai nền tảng.
 */
export interface PlanBannerContent {
  key: string;
  tone: "red" | "amber";
  lead: string;
  detail: string;
  dismissible: boolean;
}

const nf = new Intl.NumberFormat("vi-VN");

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** "15/11" */
function fmtDayMonth(iso: string): string {
  return fmtDate(iso).slice(0, 5);
}

/** "20:56 ngày 15/12" */
function fmtMoment(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())} ngày ${fmtDayMonth(iso)}`;
}

/** Tháng dương lịch đang chạy: "01/12–31/12". */
function monthRangeNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const m = p(d.getMonth() + 1);
  return `01/${m}–${p(new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())}/${m}`;
}

function monthKeyNow(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const STILL_SYNCING = "Đơn hàng và tồn kho vẫn được đồng bộ đầy đủ.";
/** Hết gói quá ân hạn → gian ngủ đông (backend services/plan-hibernation.ts, 15/10/2026). */
const SYNC_PAUSED = "Đồng bộ đơn hàng và tồn kho đang tạm ngừng; dữ liệu đã có vẫn giữ nguyên.";
/**
 * Khách đã trả tiền (15/12/2026): vượt số đơn KHÔNG khóa trong kỳ (backend services/plan-overage.ts)
 * — đừng dọa "tạm khóa sau 7 ngày", đó là luật của khách dùng thử.
 */
const NO_LOCK_IN_PERIOD = "mọi tính năng vẫn dùng bình thường.";
const CONTACT_ADMIN = "Liên hệ quản trị viên shop để được hỗ trợ.";

export function planBannerOf(data: MyPlanResponse | null): PlanBannerContent | null {
  if (!data || !data.hasSubscription || data.exempt || !data.plan) return null;
  const month = monthKeyNow();
  const { orders, subscription, expiry } = data;
  const usedOfLimit =
    orders.limit != null ? ` (${nf.format(orders.used)}/${nf.format(orders.limit)} đơn)` : "";

  // Đếm đơn: khách đã trả tiền theo KỲ của gói (từ giờ mua), còn lại theo tháng dương lịch.
  const cycle =
    orders.cycleStart && orders.cycleEnd ? { start: orders.cycleStart, end: orders.cycleEnd } : null;
  const noOrderLock = cycle !== null || data.plan.minOrdersPerMonth != null;
  // Khóa "đã tắt dải" đi theo kỳ đếm, để sang kỳ mới dải nhắc hiện lại.
  const quotaKey = cycle?.start ?? month;
  // Mọi câu nhắc số đơn phải nêu MỐC của kỳ đang đếm (anh Trung 15/12/2026): thiếu mốc là khách
  // tưởng đơn của kỳ cũ bị tính vào kỳ mới.
  const ofPeriod = cycle
    ? `số đơn của kỳ ${fmtDayMonth(cycle.start)}–${fmtDayMonth(cycle.end)}`
    : `hạn mức đơn kỳ ${monthRangeNow()}`;
  // Chỉ hứa "đếm lại từ 0" khi khách đã có kỳ kế tiếp; chưa gia hạn thì chỉ nêu giờ hết kỳ.
  const hasNextCycle =
    cycle !== null &&
    !!subscription?.currentPeriodEnd &&
    new Date(subscription.currentPeriodEnd).getTime() > new Date(cycle.end).getTime();
  const resetLine = cycle
    ? hasNextCycle
      ? `Số đơn đếm lại từ 0 lúc ${fmtMoment(cycle.end)}.`
      : `Kỳ này kết thúc lúc ${fmtMoment(cycle.end)}.`
    : "Sang tháng mới, số đơn đếm lại từ 0.";
  const noLockDetail = `${resetLine} Trong kỳ, ${NO_LOCK_IN_PERIOD}`;

  // Ưu tiên theo độ nặng (chép bannerContentOf web): khóa > hết hạn > vượt trần > 80% > sắp hết hạn.
  if (data.locked) {
    // Hết gói quá ân hạn (15/10/2026): gian ngủ đông, đồng bộ tạm ngừng; vượt trần
    // đơn vẫn đồng bộ. Câu chữ trung tính theo luật store — không nhắc gia hạn.
    const syncLine = data.lockedReason === "EXPIRED" ? SYNC_PAUSED : STILL_SYNCING;
    return {
      key: `${month}:locked`,
      tone: "red",
      lead: "Một số tính năng nâng cao đang tạm khóa",
      detail: `${syncLine} ${CONTACT_ADMIN}`,
      dismissible: false,
    };
  }
  if (expiry.expired) {
    return {
      key: `${month}:expired`,
      tone: "red",
      lead: expiry.lockDeadline
        ? `Tính năng nâng cao sẽ tạm khóa từ ngày ${fmtDate(expiry.lockDeadline)}`
        : "Tính năng nâng cao sắp tạm khóa",
      detail: `Khi đó đồng bộ đơn hàng và tồn kho cũng tạm ngừng; dữ liệu đã có vẫn giữ nguyên. ${CONTACT_ADMIN}`,
      dismissible: false,
    };
  }
  if (orders.state === "over") {
    return {
      key: `${quotaKey}:over`,
      tone: "red",
      lead: `Đã vượt ${ofPeriod}${usedOfLimit}`,
      detail: noOrderLock
        ? noLockDetail
        : orders.graceDeadline
        ? `${resetLine} Tính năng nâng cao sẽ tạm khóa từ ngày ${fmtDate(orders.graceDeadline)}. ${STILL_SYNCING}`
        : `${resetLine} ${STILL_SYNCING}`,
      dismissible: false,
    };
  }
  if (orders.state === "warn") {
    return {
      key: `${quotaKey}:warn`,
      tone: "amber",
      lead: `Đã dùng ${Math.floor((orders.ratio ?? 0) * 100)}% ${ofPeriod}${usedOfLimit}`,
      detail: noOrderLock
        ? noLockDetail
        : `${resetLine} Vượt hạn mức thì tính năng nâng cao tạm khóa sau 7 ngày. ${STILL_SYNCING}`,
      dismissible: true,
    };
  }
  if (
    subscription &&
    !subscription.isTrial &&
    subscription.status === "ACTIVE" &&
    subscription.daysLeft !== null &&
    subscription.daysLeft <= 3 &&
    subscription.currentPeriodEnd
  ) {
    return {
      key: `expiring:${subscription.currentPeriodEnd}`,
      tone: "amber",
      lead: `Kỳ dịch vụ hiện tại kết thúc ngày ${fmtDate(subscription.currentPeriodEnd)}`,
      detail: `Sau đó ${expiry.graceDays ?? 2} ngày tính năng nâng cao tạm khóa và đồng bộ đơn hàng, tồn kho tạm ngừng; dữ liệu đã có vẫn giữ nguyên.`,
      dismissible: true,
    };
  }
  return null;
}
