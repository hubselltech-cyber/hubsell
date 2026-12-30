// ============================================================
// CƯỠNG CHẾ TRẦN GÓI DỊCH VỤ — GĐ2 thương mại hóa (22/08).
//
// Triết lý (anh Trung chốt 22/08):
// - Trần GIAN HÀNG + NHÂN VIÊN: chặn CỨNG tại nút tạo/kết nối MỚI. Hạ gói
//   không xóa gì của khách (grandfather) — chỉ không tạo thêm được.
// - Trần ĐƠN/THÁNG: chặn MỀM bậc thang. 80% cảnh báo vàng + chuông → 100%
//   cảnh báo đỏ + popup (đơn VẪN đồng bộ đủ) → vượt ân hạn (120% hoặc 7 ngày
//   kể từ lúc chạm 100%) thì KHÓA TẦNG GIÁ TRỊ GIA TĂNG (tài chính/trợ lý/
//   quảng cáo… hiện màn mời nâng gói). Đơn + tồn kho vẫn SYNC NGẦM khi vượt
//   trần đơn — nâng gói là dữ liệu hiện lại nguyên vẹn.
// - Gói HẾT HẠN (kể cả hết dùng thử): cùng cơ chế mềm — ân hạn 2 ngày (12/12/2026,
//   trước đó 7 ngày — xem EXPIRED_GRACE_DAYS) rồi khóa tầng giá trị gia tăng;
//   thanh toán/gia hạn là mở lại ngay.
//   ⚠️ 15/10/2026 anh Trung đổi luật: hết hạn quá ân hạn thì gian NGỦ ĐÔNG
//   (services/plan-hibernation.ts) — ngừng quét đơn/đối soát/ads/tồn, webhook
//   nhận rồi bỏ, chỉ còn làm mới token; gia hạn thức lại + mốc nước vét bù ≤90
//   ngày. Không xóa dữ liệu. Vượt trần đơn KHÔNG ngủ đông (luật 22/08 giữ).
// - Khách CŨ chưa được gán thuê bao (backfill --assign chưa chạy): coi như
//   KHÔNG GIỚI HẠN — không bao giờ khóa nhầm người chưa từng được báo giá.
// - Full tính năng mọi bậc đã chốt nên GĐ2 KHÔNG gate theo ServicePlan.features
//   (⚠️ gói tạo qua UI có features = {} — nếu sau này gate LLM/auto-chat theo
//   gói thì PHẢI coi {} là full, đừng coi là "không có gì").
//
// Đếm đơn: kỳ ĐÃ TRẢ TIỀN đếm theo CHU KỲ THÁNG CỦA GÓI tính từ ngày mua (anh Trung chốt
// 29/11/2026 — services/plan-overage.ts); dùng thử / thuê bao chưa có kỳ trả tiền nào vẫn
// theo THÁNG DƯƠNG LỊCH. Mọi gian của chủ shop, KHÔNG trừ đơn hủy.
// Order.createdAt là ngày phát sinh trên SÀN (mọi luồng upsert đều override),
// nên backfill đơn cũ không làm phồng tháng hiện tại → đếm bằng query trên
// index (channelId, createdAt) + cache TTL trong RAM, không counter tăng dần
// (counter sẽ sai âm thầm với 6 cửa ghi đơn + cascade xóa gian).
//
// ★ 30/12/2026 (lát B3, services/plan-usage.ts): AI đếm thì theo công tắc PLAN_USAGE_MODE. Đường cũ = lượt tính này
// tự đếm (như mô tả trên). Đường mới = worker đếm lại theo vé từng chủ shop rồi ghi lên dòng thuê bao, lượt tính này
// chỉ đọc số đã ghi và KHÔNG chạm bảng "Order". Vẫn là đếm lại từ đầu mỗi lần, không phải counter tăng dần.
// ============================================================

import type { NextFunction, Response } from "express";
import { ChannelName, type Prisma } from "@prisma/client";
import {
  countOrdersSince,
  cycleUsagePeriod,
  monthUsagePeriod,
  planUsageMode,
  requestUsageRecount,
  shadowMeter,
  storedUsageFor,
  usageIsFresh,
} from "./plan-usage";
import { prisma } from "../lib/prisma";
import { notify } from "./notifications";
import { mailHq } from "./hq-mail";
import type { AuthRequest } from "../middleware/auth";
import { isPerOrderPlan } from "./per-order-plan";
import { isPackingPlanCode } from "../config/packing";
import {
  OVERAGE_GRACE_HOURS,
  cycleLabel,
  cycleOverageFor,
  cycleOverageWith,
  cycleWindowFor,
  overageFloorPrice,
  overageNoticeText,
  overageUnitPrice,
  upgradeBreakEvenOrder,
} from "./plan-overage";

// ---- Ngưỡng (đề xuất 22/08, anh Trung chưa phán khác — đổi số tại đây) ----
/** Chạm mốc này bắt đầu cảnh báo vàng + chuông. */
export const ORDER_WARN_RATIO = 0.8;
/** Vượt mốc này (120%) là hết ân hạn ngay lập tức. */
export const ORDER_HARD_RATIO = 1.2;
/** Hoặc quá số ngày này kể từ lúc chạm 100% trần đơn. */
export const ORDER_GRACE_DAYS = 7;
/**
 * Gói hết hạn được ân hạn số ngày này trước khi khóa tầng giá trị gia tăng + ngủ đông gian
 * + CRM chuyển "Đã rời bỏ" (ba việc cùng một mốc).
 *
 * 12/12/2026 anh Trung chốt 7 → 2 ngày: khách mua từng tháng trả trễ thì kỳ mới tính từ ngày
 * thu tiền (recordPackagePaymentTx), nên 7 ngày ân hạn = tới 84 ngày miễn phí / năm, khó bán
 * gói năm. Anh chốt KHÔNG trừ ngày ân hạn vào kỳ mới — 2 × 12 = 24 ngày / năm chấp nhận được.
 */
export const EXPIRED_GRACE_DAYS = 2;
/** Mức cũ — còn áp cho kỳ hạn kết thúc TRƯỚC `EXPIRED_GRACE_CHANGE_AT`. */
export const EXPIRED_GRACE_DAYS_LEGACY = 7;
/**
 * Mốc hiệu lực của mức 2 ngày: chỉ kỳ hạn KẾT THÚC từ mốc này trở đi mới theo 2 ngày.
 * Vì sao phải có mốc: (1) Điều khoản dịch vụ mục 7 + Chính sách thanh toán mục 3 + Quy chế đang ghi
 * "ân hạn 7 ngày", và mục 15 Điều khoản buộc báo trước tối thiểu 15 ngày; (2) khách đang ở
 * ngày 3–7 của ân hạn đã nhận chuông ghi rõ ngày khóa — không cắt ngang.
 * 01/01/2027: em đề xuất, anh Trung duyệt 12/12 (12/12 + 15 ngày báo trước = sớm nhất 27/12, làm tròn sang
 * đầu năm) — Điều khoản mới phải đăng trước 17/12/2026; không kịp thì lùi hằng số này.
 * Sau 08/01/2027 nhánh 7 ngày không còn ai khớp → gỡ `EXPIRED_GRACE_DAYS_LEGACY`, mốc này và
 * nhánh OR trong `pastExpiredGraceWhere`.
 */
export const EXPIRED_GRACE_CHANGE_AT = new Date("2027-01-01T00:00:00+07:00");

const GRACE_DAY_MS = 86_400_000;

/** Số ngày ân hạn của một kỳ hạn kết thúc lúc `periodEnd`. */
export function expiredGraceDaysFor(periodEnd: Date): number {
  return periodEnd.getTime() >= EXPIRED_GRACE_CHANGE_AT.getTime() ? EXPIRED_GRACE_DAYS : EXPIRED_GRACE_DAYS_LEGACY;
}

/** Mốc khóa của kỳ hạn kết thúc lúc `periodEnd`: QUÁ mốc này (>) mới khóa / ngủ đông. */
export function expiredLockDeadline(periodEnd: Date): Date {
  return new Date(periodEnd.getTime() + expiredGraceDaysFor(periodEnd) * GRACE_DAY_MS);
}

/**
 * Điều kiện Prisma "kỳ hạn đã quá ân hạn" — MỘT định nghĩa cho worker ngủ đông và CRM rời bỏ,
 * khớp `expiredLockDeadline` (cùng dấu so sánh chặt). Kỳ kết thúc trước mốc hiệu lực: quá 7
 * ngày; từ mốc trở đi: quá 2 ngày.
 */
export function pastExpiredGraceWhere(now: Date) {
  const legacyCutoff = new Date(now.getTime() - EXPIRED_GRACE_DAYS_LEGACY * GRACE_DAY_MS);
  const cutoff = new Date(now.getTime() - EXPIRED_GRACE_DAYS * GRACE_DAY_MS);
  return {
    OR: [
      { currentPeriodEnd: { lt: legacyCutoff } },
      { currentPeriodEnd: { gte: EXPIRED_GRACE_CHANGE_AT, lt: cutoff } },
    ],
  } satisfies Prisma.SubscriptionWhereInput;
}

/** Cache trạng thái theo chủ shop — tránh COUNT đơn mỗi request. */
const CACHE_TTL_MS = 60 * 1000;
/**
 * TRẢ SỐ CŨ, TÍNH LẠI Ở NỀN (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md). Lượt tính trạng thái gói
 * có câu đếm đơn của kỳ, chạy trên bể chính; lúc database nghẽn nó mất 34–90 giây và request nào trượt cache cũng chờ
 * theo (`subscription/me`, mọi route có `requirePlanUnlocked`). Với nơi gọi cho phép (`allowStale`): số đã hết hạn
 * chưa quá STALE_OK_MS thì trả NGAY số đó và tính lại ở nền; lượt sau nhận số mới.
 *
 * Chỉ hai nơi trên đường request bật `allowStale`: `requirePlanUnlocked` và GET /api/subscription/me. Các chốt
 * giữ chỗ (`assertChannelSlot`, `assertStaffSlot`…) và worker vẫn chờ số mới như trước.
 * Không làm lệch luật gói: `invalidatePlanState` (sau thanh toán, thêm / xóa gian, nhân viên) xóa hẳn số cũ nên lượt
 * kế tiếp luôn tính mới; còn lại số trả về cũ thêm nhiều nhất bằng thời gian một lượt tính.
 * 5 phút là MẶC ĐỊNH TỰ CHỌN: đủ phủ một cú nghẽn (28/12/2026 hai cú dài 4 và 11 phút), không để số cũ sống lâu.
 */
export const STALE_OK_MS = 5 * 60 * 1000;
const cache = new Map<string, { state: OwnerPlanState; expires: number }>();
/**
 * Lượt tính ĐANG CHẠY của từng chủ shop (07/12/2026). Khách mở app là 8–23 request đi song
 * song cùng trượt cache; trước đây mỗi request tự tính riêng (mỗi lượt 5–8 câu SQL, có câu
 * đếm đơn) — giờ các request tới sau dùng chung lượt đang chạy. Đây chỉ là TIẾT KIỆM TẢI
 * trong một tiến trình, KHÔNG phải rào chống phát chuông trùng: rào đó nằm ở database
 * (casSubscription bên dưới) vì web và worker là các tiến trình khác nhau.
 */
const inflight = new Map<string, Promise<OwnerPlanState>>();

const DAY_MS = 24 * 60 * 60 * 1000;

export type OrderQuotaState = "ok" | "warn" | "over" | "locked";
export type LockedReason = "ORDERS" | "EXPIRED" | "OVERAGE_UNPAID" | null;

/** Phiếu phí vượt còn chờ trả của chủ shop (thường 0–1 dòng). */
export interface OpenOverageCharge {
  id: string;
  /** "yyyy-MM" — tháng của lúc chu kỳ kết thúc (chỉ còn để đọc). */
  month: string;
  /** Chu kỳ tháng của gói bị vượt [cycleStart, cycleEnd). */
  cycleStart: Date;
  cycleEnd: Date;
  overOrders: number;
  unitPrice: number;
  amount: number;
  /** Qua mốc này còn chưa trả thì khóa tính năng nâng cao. */
  dueAt: Date;
  overdue: boolean;
}

export interface OwnerPlanState {
  /** false = chưa có thuê bao → mọi trần coi như không giới hạn. */
  hasSubscription: boolean;
  plan: {
    id: string;
    code: string;
    name: string;
    tier: number;
    maxChannels: number | null;
    maxOrdersPerMonth: number | null;
    maxStaff: number | null;
    /** Gói tính theo đơn (Enterprise tự phục vụ): mức tối thiểu; null = gói thường. */
    minOrdersPerMonth: number | null;
    /** Gói tính theo đơn: đơn giá phần vượt ₫/đơn (= giá công bố); null = gói thường/chưa đặt. */
    pricePerOrder: number | null;
  } | null;
  /** Gói tính theo đơn: số đơn/tháng khách cam kết cho kỳ đang chạy (cũng là trần đơn). */
  committedOrders: number | null;
  subscription: {
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    isTrial: boolean;
    currentPeriodStart: Date;
    currentPeriodEnd: Date | null;
    daysLeft: number | null;
  } | null;
  usage: { channels: number; staff: number; ordersThisMonth: number };
  orders: {
    limit: number | null;
    /** Trần của gói / số đơn cam kết. Khác `limit` chỉ khi chu kỳ đang chạy được tính theo
     *  trần gói cao hơn (đổi gói giữa chu kỳ). */
    planCap: number | null;
    /** Chu kỳ tháng của gói đang đếm [cycleStart, cycleEnd) — null = đang đếm theo tháng dương
     *  lịch (dùng thử / chưa có kỳ trả tiền). */
    cycleStart: Date | null;
    cycleEnd: Date | null;
    used: number;
    /** used/limit — null khi không giới hạn. */
    ratio: number | null;
    state: OrderQuotaState;
    /** Hết ân hạn (khóa) sau mốc này — null khi chưa chạm 100% / không giới hạn. */
    graceDeadline: Date | null;
    /**
     * `used` được đếm lúc nào. null = vừa đếm ngay trong lượt tính này (đường cũ), hoặc đường mới mà worker chưa đếm
     * kỳ này (xem `pending`). Trang Gói dịch vụ in "cập nhật lúc …" từ mốc này.
     */
    countedAt: Date | null;
    /** true = đường mới và worker CHƯA đếm kỳ đang chạy (vừa sang kỳ / vừa mua gói): `used` tạm là 0, sẽ có sau ít giây. */
    pending: boolean;
  };
  expiry: {
    expired: boolean;
    /** Quá mốc này thì khóa vì hết hạn — null khi còn hạn / vô thời hạn. */
    lockDeadline: Date | null;
    locked: boolean;
    /** Số ngày ân hạn của kỳ hạn đang chạy (2; kỳ kết thúc trước mốc hiệu lực còn 7) — app dùng để viết câu nhắc trước hạn. */
    graceDays: number;
  };
  /**
   * PHÍ VƯỢT "tính thẳng" (11/11/2026, services/plan-overage.ts). `billable` = kỳ đang
   * chạy đã trả tiền và gói có trần đơn → vượt KHÔNG khóa trong chu kỳ, chốt tiền khi chu
   * kỳ kết thúc. Khi billable, `orders.limit/used` là trần + số đơn của ĐÚNG phép tính sẽ
   * chốt (chu kỳ tháng của gói, đếm từ ngày mua) — số khách thấy = số trên phiếu.
   */
  overage: {
    billable: boolean;
    /** Đơn giá vượt ₫/đơn của gói đang dùng (cả khi chưa billable — để bày lúc mua). */
    unitPrice: number | null;
    estOverOrders: number;
    estAmount: number;
    /** Hạn trả: số giờ kể từ lúc chu kỳ kết thúc; quá hạn chưa trả thì khóa. */
    graceHours: number;
    /** Đơn thứ mấy trong chu kỳ thì tiền vượt bằng mức chênh lên gói trên (mốc BÁO, không chặn). */
    breakEvenOrder: number | null;
    nextPlanName: string | null;
    openCharges: OpenOverageCharge[];
  };
  /** Tổng hợp: có khóa tầng giá trị gia tăng không. */
  locked: boolean;
  lockedReason: LockedReason;
}

/** Chỉ bỏ số trong bộ đệm của tiến trình này (không xin đếm lại): lượt tính kế đọc lại dòng thuê bao. */
export function invalidatePlanStateCache(ownerId: string): void {
  cache.delete(ownerId);
  inflight.delete(ownerId);
}

/** Gọi sau khi tạo/xóa gian, tạo/xóa nhân viên, ghi nhận thanh toán — trạng
 * thái tính lại ngay ở request kế tiếp thay vì chờ hết TTL. */
export function invalidatePlanState(ownerId: string): void {
  cache.delete(ownerId);
  // Lượt đang tính dở đã đọc dữ liệu TRƯỚC thay đổi này → request kế tiếp không được dùng
  // chung nó, và nó cũng không được ghi kết quả cũ vào cache (xem getOwnerPlanState).
  inflight.delete(ownerId);
  // Đường mới (lát B3): việc vừa xảy ra có thể đổi kỳ đếm / trần → xin worker đếm lại ngay thay vì chờ tới hạn.
  // Đường cũ thì hàm này không làm gì. Lỗi không được làm hỏng việc đang gọi (thanh toán, thêm gian…).
  void requestUsageRecount(ownerId).catch(() => {});
}

// ---- Lịch VIỆT NAM (UTC+7, không DST): Render chạy múi giờ UTC nên mọi phép
// "tháng này/ngày này" dùng giờ máy sẽ lệch 7 tiếng quanh nửa đêm — đơn phát
// sinh 17h-24h UTC ngày cuối tháng bị đếm nhầm sang tháng sau theo lịch VN. ----
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function vnView(d: Date): Date {
  return new Date(d.getTime() + VN_OFFSET_MS); // đọc bằng getUTC* = giờ VN
}

/** Mốc 00:00 ngày MÙNG 1 THÁNG NÀY theo giờ Việt Nam (trả về Date UTC chuẩn). */
export function vnMonthStart(now: Date): Date {
  const vn = vnView(now);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - VN_OFFSET_MS);
}

function monthKeyOf(d: Date): string {
  const vn = vnView(d);
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabelOf(d: Date): string {
  const vn = vnView(d);
  return `${String(vn.getUTCMonth() + 1).padStart(2, "0")}/${vn.getUTCFullYear()}`;
}

function fmtDate(d: Date): string {
  const vn = vnView(d);
  return `${String(vn.getUTCDate()).padStart(2, "0")}/${String(vn.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "yyyy-MM-dd" theo lịch Việt Nam — phần "mỗi ngày một lần" trong khóa chuông kỳ hạn. */
function vnDayKey(d: Date): string {
  return vnView(d).toISOString().slice(0, 10);
}

/**
 * GIÀNH QUYỀN trên dòng thuê bao: chỉ ghi `data` khi các cột trong `seen` vẫn y như lúc
 * lượt tính này đọc (so-rồi-đổi trong MỘT câu UPDATE của database). Nhiều request / tiến
 * trình cùng đọc một trạng thái rồi cùng muốn phát chuông thì đúng MỘT bên nhận true.
 * Thua (false) = bên khác đã làm rồi, hoặc dòng đã đổi — lượt tính sau (≤ 60 giây) đọc lại
 * và tự xử. Lỗi database cũng trả false: thà thiếu một chuông còn hơn phát trùng hay làm
 * vỡ request đang gọi.
 */
async function casSubscription(
  id: string,
  seen: { quotaMonth?: string | null; quotaNotifiedLevel?: number; expiryNotifiedKey?: string | null },
  data: {
    quotaMonth?: string;
    overQuotaSince?: Date | null;
    quotaNotifiedLevel?: number;
    expiryNotifiedKey?: string;
  }
): Promise<boolean> {
  try {
    const r = await prisma.subscription.updateMany({ where: { id, ...seen }, data });
    return r.count === 1;
  } catch {
    return false;
  }
}

/**
 * Trạng thái trần + kỳ hạn của MỘT chủ shop — nguồn chân lý duy nhất, dùng
 * chung cho middleware khóa API, endpoint /api/subscription/me, và chuông.
 * Có cache TTL 60s; mọi side-effect (ghi mốc ân hạn, phát chuông) đều lười
 * và idempotent — chỉ chạy khi trạng thái thực sự đổi.
 */
export async function getOwnerPlanState(
  ownerId: string,
  opts: { /** Cho phép trả số vừa hết hạn và tính lại ở nền — xem STALE_OK_MS. */ allowStale?: boolean } = {}
): Promise<OwnerPlanState> {
  const now = Date.now();
  const hit = cache.get(ownerId);
  if (hit && hit.expires > now) return hit.state;

  if (opts.allowStale && hit && now - hit.expires < STALE_OK_MS) {
    // Lỗi của lượt nền không được thành unhandled rejection (25/11/2026 web tự thoát vì một lỗi kiểu đó); lượt sau
    // sẽ tính lại, và khi số cũ quá hạn STALE_OK_MS thì nơi gọi nhận lỗi thật.
    refreshOwnerPlanState(ownerId).catch((err) => {
      console.error("[plan-enforcement] Tính lại trạng thái gói ở nền lỗi — vẫn trả số cũ:", (err as Error)?.message ?? err);
    });
    return hit.state;
  }
  return refreshOwnerPlanState(ownerId);
}

/** Tính lại trạng thái của một chủ shop; đã có lượt đang tính thì dùng chung lượt đó. */
function refreshOwnerPlanState(ownerId: string): Promise<OwnerPlanState> {
  // Đã có lượt đang tính cho chủ shop này → dùng chung, không tính thêm.
  const running = inflight.get(ownerId);
  if (running) return running;

  const run: Promise<OwnerPlanState> = computeOwnerPlanState(ownerId)
    .then((state) => {
      // Chỉ ghi cache khi lượt này còn là lượt hiện hành — invalidatePlanState chen vào
      // giữa chừng (vừa ghi nhận thanh toán…) thì kết quả này đã cũ, không được lưu 60 giây.
      if (inflight.get(ownerId) === run) {
        // Chặn cache phình vô hạn (mỗi owner 1 phần tử — chỉ là lưới an toàn).
        if (cache.size > 5000) cache.clear();
        cache.set(ownerId, { state, expires: Date.now() + CACHE_TTL_MS });
      }
      return state;
    })
    .finally(() => {
      if (inflight.get(ownerId) === run) inflight.delete(ownerId);
    });
  inflight.set(ownerId, run);
  return run;
}

async function computeOwnerPlanState(ownerId: string): Promise<OwnerPlanState> {
  const now = new Date();
  const monthStart = vnMonthStart(now);
  const monthKey = monthKeyOf(now);
  // AI ĐẾM ĐƠN (lát B3): đường cũ + chạy bóng → lượt này tự đếm; đường mới → chỉ đọc số worker đã ghi trên dòng thuê bao.
  const usageMode = planUsageMode();
  const storedMode = usageMode === "stored";

  const [sub, channels, staff, countedInParallel, openChargeRows] = await Promise.all([
    prisma.subscription.findUnique({
      where: { userId: ownerId },
      include: {
        plan: {
          select: {
            id: true,
            code: true,
            name: true,
            tier: true,
            maxChannels: true,
            maxOrdersPerMonth: true,
            maxStaff: true,
            minOrdersPerMonth: true,
            pricePerOrder: true,
            priceMonthly: true,
          },
        },
      },
    }),
    // Cùng định nghĩa với assertChannelSlot (countedChannelWhere).
    prisma.channel.count({ where: countedChannelWhere(ownerId) }),
    prisma.user.count({ where: { ownerId } }),
    // Đơn tính vào trần = đơn của gian TRÊN SÀN. Đơn bán tại quầy (gian OFFLINE) không tính
    // (anh Trung chốt 11/11/2026 khi làm phí vượt) — một định nghĩa cho thanh mức dùng,
    // luật khóa mềm và câu SQL phí vượt (countOrdersSince ở services/plan-usage.ts). Đường mới không đếm ở đây.
    storedMode ? Promise.resolve(null) : countOrdersSince(ownerId, monthStart),
    // Nợ phí vượt đi theo CHỦ SHOP, không theo gói: hạ gói / hết hạn vẫn còn.
    prisma.planOverageCharge.findMany({
      where: { ownerId, status: "OPEN" },
      orderBy: { cycleStart: "asc" },
      select: {
        id: true,
        month: true,
        cycleStart: true,
        cycleEnd: true,
        overOrders: true,
        unitPrice: true,
        amount: true,
        dueAt: true,
      },
    }),
  ]);

  // Đường mới nhưng thuê bao này CHƯA TỪNG được worker đếm (vừa đăng ký, hoặc công tắc vừa bật mà worker chưa tới
  // lượt): tự đếm như đường cũ cho tới lượt đếm đầu tiên. Không coi "chưa có số" là "0 đơn" — làm vậy sẽ mở khóa và
  // phát lại chuông cho shop đang vượt trần. Worker ngừng hẳn thì thuê bao mới cũng chỉ lùi về đúng hành vi cũ.
  // Số lưu QUÁ CŨ (worker ngừng nhiều giờ, hoặc công tắc từng tắt một thời gian rồi bật lại) cũng vậy: tự đếm, không
  // tin số cũ — số cũ thấp hơn số thật là mở khóa nhầm và đặt lại đồng hồ ân hạn (usageIsFresh, USAGE_STALE_MS).
  const counting = !storedMode || (sub !== null && !usageIsFresh(sub.usageCountedAt, now));
  let ordersThisMonth = countedInParallel ?? (counting ? await countOrdersSince(ownerId, monthStart) : 0);
  const openCharges: OpenOverageCharge[] = openChargeRows.map((c) => ({
    id: c.id,
    month: c.month,
    cycleStart: c.cycleStart,
    cycleEnd: c.cycleEnd,
    overOrders: c.overOrders,
    unitPrice: Number(c.unitPrice),
    amount: Number(c.amount),
    dueAt: c.dueAt,
    overdue: c.dueAt.getTime() <= now.getTime(),
  }));
  const overageLocked = openCharges.some((c) => c.overdue);

  // Chưa có thuê bao (khách cũ chưa backfill --assign) → không giới hạn gì.
  if (!sub) {
    return {
      hasSubscription: false,
      plan: null,
      committedOrders: null,
      subscription: null,
      // Không có dòng thuê bao thì đường mới không có chỗ ghi số → 0 (không trần nào dựa vào số này).
      usage: { channels, staff, ordersThisMonth },
      orders: {
        limit: null,
        planCap: null,
        cycleStart: null,
        cycleEnd: null,
        used: ordersThisMonth,
        ratio: null,
        state: "ok",
        graceDeadline: null,
        countedAt: null,
        pending: false,
      },
      expiry: { expired: false, lockDeadline: null, locked: false, graceDays: EXPIRED_GRACE_DAYS },
      overage: {
        billable: false,
        unitPrice: null,
        estOverOrders: 0,
        estAmount: 0,
        graceHours: OVERAGE_GRACE_HOURS,
        breakEvenOrder: null,
        nextPlanName: null,
        openCharges,
      },
      locked: overageLocked,
      lockedReason: overageLocked ? "OVERAGE_UNPAID" : null,
    };
  }

  // ---- Kỳ hạn: suy lúc đọc, không cron (cùng logic effectiveSubscriptionStatus,
  // viết lại tại chỗ để subscription-service được phép import ngược module này). ----
  const periodEnd = sub.currentPeriodEnd;
  const status: "ACTIVE" | "EXPIRED" | "CANCELLED" =
    sub.status === "CANCELLED"
      ? "CANCELLED"
      : periodEnd && periodEnd.getTime() < now.getTime()
        ? "EXPIRED"
        : "ACTIVE";
  const daysLeft = periodEnd
    ? Math.ceil((periodEnd.getTime() - now.getTime()) / DAY_MS)
    : null;
  const expired = status !== "ACTIVE" && periodEnd !== null;
  const expiryLockDeadline = expired ? expiredLockDeadline(periodEnd!) : null;
  const expiryGraceDays = periodEnd ? expiredGraceDaysFor(periodEnd) : EXPIRED_GRACE_DAYS;
  const expiryLocked = expiryLockDeadline !== null && now.getTime() > expiryLockDeadline.getTime();

  // ---- Gói TÍNH THEO ĐƠN (Enterprise tự phục vụ, 11/11/2026): trần = số đơn khách
  // cam kết trên khoản thanh toán đang phủ hôm nay (mỗi kỳ một số); không có khoản
  // nào (HQ đổi gói tay / khoản ghi tay cũ) = mức tối thiểu của gói. Vượt KHÔNG khóa —
  // anh Trung chốt phần vượt thu vào tháng sau (lát 2), chỉ giữ chuông/thanh mức. ----
  const perOrder = isPerOrderPlan(sub.plan);
  let committedOrders: number | null = null;
  if (perOrder) {
    const covering = await prisma.packagePayment.findFirst({
      where: {
        userId: ownerId,
        kind: "PLAN", // khoản trả phí vượt (OVERAGE) không phải kỳ hạn gói
        planCode: sub.plan.code,
        periodStart: { lte: now },
        periodEnd: { gt: now },
      },
      orderBy: { periodStart: "desc" },
      select: { committedOrders: true },
    });
    committedOrders = covering?.committedOrders ?? sub.plan.minOrdersPerMonth;
  }

  // ---- PHÍ VƯỢT "tính thẳng" (anh Trung chốt 11/11/2026): kỳ ĐÃ TRẢ TIỀN của gói có
  // trần đơn thì vượt không khóa trong chu kỳ — chốt tiền khi chu kỳ tháng của gói kết thúc
  // (29/11/2026: đếm từ ngày khách mua, không còn tháng dương lịch). Trần + số đơn lấy từ
  // ĐÚNG câu SQL sẽ chốt (cycleOverageFor) nên số khách thấy trong chu kỳ khớp phiếu. Dùng
  // thử / thuê bao HQ đổi tay không có kỳ trả tiền nào đang phủ → est = null → giữ luật
  // khóa mềm cũ (tháng dương lịch) bên dưới. ----
  const overageEligible = !sub.isTrial;
  // Đường mới: chỉ lấy hai đầu + trần + đơn giá của chu kỳ (cycleWindowFor không chạm bảng "Order").
  const [cycleRow, floor] = await Promise.all([
    overageEligible
      ? (counting ? cycleOverageFor(ownerId, { at: now }) : cycleWindowFor(ownerId, { at: now })).catch(() => null)
      : Promise.resolve(null),
    overageFloorPrice().catch(() => null),
  ]);
  // Số worker đã ghi cho ĐÚNG kỳ đang chạy (null = chưa đếm kỳ này). Kỳ = chu kỳ gói nếu có, không thì tháng dương lịch.
  const usagePeriod = cycleRow ? cycleUsagePeriod(cycleRow) : monthUsagePeriod(now);
  const storedUsage = storedUsageFor(sub, usagePeriod.key);
  // Đường mới, worker đã từng đếm nhưng CHƯA đếm kỳ đang chạy: kỳ vừa bắt đầu (sang tháng, sang chu kỳ, vừa mua gói),
  // số thật đang gần 0. Trả 0 kèm cờ pending, và KHÔNG đụng mốc chuông / đồng hồ ân hạn cho tới khi có số (bên dưới).
  const usagePending = !counting && storedUsage === null;
  let est = cycleRow;
  if (!counting) {
    const n = storedUsage?.orders ?? 0;
    ordersThisMonth = n;
    if (cycleRow) est = cycleOverageWith(cycleRow, n);
  }
  const usage = { channels, staff, ordersThisMonth };
  const billable = est !== null;
  const planUnitPrice = overageUnitPrice(sub.plan, floor);
  const unitPrice = est?.unitPrice ?? planUnitPrice;

  // Mốc BÁO "từ đây nâng gói rẻ hơn" — chỉ gói thường còn gói trên đang bán.
  let breakEvenOrder: number | null = null;
  let nextPlanName: string | null = null;
  if (billable && !perOrder && unitPrice) {
    const next = await prisma.servicePlan.findFirst({
      where: { isActive: true, minOrdersPerMonth: null, tier: { gt: sub.plan.tier }, priceMonthly: { gt: sub.plan.priceMonthly } },
      orderBy: { tier: "asc" },
      select: { name: true, priceMonthly: true },
    });
    if (next) {
      breakEvenOrder = upgradeBreakEvenOrder(est!.orderCap, unitPrice, Number(sub.plan.priceMonthly), Number(next.priceMonthly));
      nextPlanName = next.name;
    }
  }

  // ---- Trần đơn: reset lười khi sang chu kỳ / tháng mới, ghi mốc ân hạn khi chạm 100%. ----
  const limit = billable ? est!.orderCap : perOrder ? committedOrders : sub.plan.maxOrdersPerMonth;
  const usedOrders = billable ? est!.ordersCounted : ordersThisMonth;
  // Chạy bóng: khách nhận số vừa đếm; ghi lại số worker đã lưu lệch bao nhiêu, cũ bao lâu, có làm khác mốc không.
  if (usageMode === "shadow") shadowMeter.note({ live: usedOrders, stored: storedUsage, limit: limit ?? null, now });
  // Khóa của "kỳ đếm" đang chạy: chu kỳ gói (đã trả tiền) hoặc tháng dương lịch (còn lại) —
  // cột quotaMonth giữ chuỗi này để mốc chuông 80/100 % báo lại ở mỗi chu kỳ mới.
  const quotaKey = billable ? `c:${est!.cycleStart.toISOString().slice(0, 16)}` : monthKey;
  // Tên kỳ đếm trong câu chữ: "chu kỳ 20/11–20/12" hoặc "tháng 11/2026".
  const periodLabel = billable ? `chu kỳ ${cycleLabel(est!.cycleStart, est!.cycleEnd)}` : `tháng ${monthLabelOf(now)}`;
  const sameMonth = sub.quotaMonth === quotaKey;
  let overSince = sameMonth ? sub.overQuotaSince : null;
  let notifiedLevel = sameMonth ? sub.quotaNotifiedLevel : 0;

  const ratio = limit && limit > 0 ? usedOrders / limit : null;
  if (ratio !== null) {
    if (ratio >= 1 && !overSince) overSince = now;
    if (ratio < 1 && overSince) overSince = null; // nâng gói/sang tháng → tự lành
  } else {
    overSince = null;
  }

  const noOrderLock = perOrder || billable; // vượt tính tiền, không khóa
  const orderLocked =
    !noOrderLock &&
    ratio !== null &&
    (ratio >= ORDER_HARD_RATIO ||
      (overSince !== null && now.getTime() - overSince.getTime() >= ORDER_GRACE_DAYS * DAY_MS));
  const orderState: OrderQuotaState =
    ratio === null
      ? "ok"
      : orderLocked
        ? "locked"
        : ratio >= 1
          ? "over"
          : ratio >= ORDER_WARN_RATIO
            ? "warn"
            : "ok";
  const graceDeadline =
    overSince && !orderLocked && !noOrderLock ? new Date(overSince.getTime() + ORDER_GRACE_DAYS * DAY_MS) : null;

  // ---- Chuông theo mốc (80/100/120) — mỗi mốc đúng MỘT lần mỗi tháng. ----
  // Mốc 110 chỉ có ở gói tính tiền phần vượt: tiền vượt đã bằng mức chênh lên gói trên.
  const pastBreakEven = billable && breakEvenOrder !== null && usedOrders >= breakEvenOrder;
  const targetLevel =
    orderState === "locked" ? 120 : pastBreakEven ? 110 : orderState === "over" ? 100 : orderState === "warn" ? 80 : 0;
  const overagePrice = unitPrice;
  const estOverOrders = billable ? est!.overOrders : 0;
  const estAmount = billable ? est!.amount : 0;
  // GIÀNH QUYỀN PHÁT trước khi phát (07/12/2026): ghi mốc mới lên dòng thuê bao bằng
  // so-rồi-đổi; chỉ bên ghi được mới phát chuông (và thư báo sale). Trước đây phát xong mới
  // ghi mốc nên 20 request cùng tính là 20 chuông + 20 thư HQ.
  const wantQuotaChime = !usagePending && targetLevel > notifiedLevel && !!limit;
  const quotaClaimed =
    wantQuotaChime &&
    (await casSubscription(
      sub.id,
      { quotaMonth: sub.quotaMonth, quotaNotifiedLevel: sub.quotaNotifiedLevel },
      { quotaMonth: quotaKey, overQuotaSince: overSince, quotaNotifiedLevel: targetLevel }
    ));
  if (quotaClaimed && noOrderLock && limit) {
    // Gói tính tiền phần vượt: không khóa vì vượt trong chu kỳ — chỉ báo phần vượt tính thêm.
    const base = `${usedOrders.toLocaleString("vi-VN")}/${limit.toLocaleString("vi-VN")} đơn — gói ${sub.plan.name}`;
    void notify(ownerId, {
      type: "plan_quota",
      title:
        targetLevel === 80
          ? `Đã dùng ${Math.floor(ratio! * 100)}% số đơn của gói ${periodLabel}`
          : targetLevel === 110
            ? `Nâng lên gói ${nextPlanName} từ giờ sẽ rẻ hơn trả phần vượt`
            : `Đã vượt số đơn của gói ${periodLabel}`,
      body:
        targetLevel === 110
          ? `${base}. Phần vượt tạm tính ${estAmount.toLocaleString("vi-VN")} ₫ đã bằng mức chênh lên gói ${nextPlanName}. Nâng gói ngay thì chu kỳ đang chạy được tính theo số đơn của gói mới.`
          : `${base}. ${overageNoticeText(overagePrice)}`,
      link: "/settings/plan",
    });
    // BÁO SALE (thư HQ, mỗi mốc một lần mỗi tháng — cùng cờ quotaNotifiedLevel với chuông):
    // gói tính theo đơn chạm 80 % / vượt, và gói thường tới mốc "nâng gói rẻ hơn" — đây là
    // lúc gọi khách (bán số đơn lớn hơn / mời nâng gói) trước khi phiếu phí vượt ra.
    if (perOrder || targetLevel === 110) {
      const what =
        targetLevel === 110
          ? `đã tới mốc nâng lên gói ${nextPlanName} rẻ hơn trả phần vượt`
          : targetLevel === 80
            ? `đã dùng ${Math.floor(ratio! * 100)}% số đơn đã mua`
            : "đã vượt số đơn đã mua";
      void prisma.user
        .findUnique({ where: { id: ownerId }, select: { fullName: true, email: true, phone: true } })
        .then((u) =>
          mailHq({
            subject: `[Hubsell] Khách ${u?.fullName ?? ownerId} ${what} (gói ${sub.plan.name})`,
            html: `<p><b>${u?.fullName ?? ownerId}</b> (${u?.email ?? "—"}${u?.phone ? ` · ${u.phone}` : ""}) — gói ${sub.plan.name}, ${periodLabel}: <b>${base.split(" — ")[0]}</b>.</p>${
              estAmount > 0 ? `<p>Phần vượt tạm tính: ${estOverOrders.toLocaleString("vi-VN")} đơn ≈ <b>${estAmount.toLocaleString("vi-VN")}₫</b>.</p>` : ""
            }<p>Gợi ý: gọi khách ${targetLevel === 110 ? `mời nâng gói ${nextPlanName} (nâng ngay thì chu kỳ đang chạy tính theo số đơn gói mới)` : "tư vấn số đơn cho kỳ sau"}.</p>`,
          })
        )
        .catch(() => {});
    }
  } else if (quotaClaimed && limit) {
    const monthLabel = monthLabelOf(now);
    const base = `${ordersThisMonth.toLocaleString("vi-VN")}/${limit.toLocaleString("vi-VN")} đơn — gói ${sub.plan.name}`;
    if (targetLevel === 80) {
      void notify(ownerId, {
        type: "plan_quota",
        title: `Đã dùng ${Math.floor(ratio! * 100)}% trần đơn tháng ${monthLabel}`,
        body: `${base}. Nâng gói sớm để không gián đoạn khi shop tăng trưởng.`,
        link: "/settings/plan",
      });
    } else if (targetLevel === 100) {
      void notify(ownerId, {
        type: "plan_quota",
        title: `Đã vượt trần đơn tháng ${monthLabel}`,
        body: `${base}. Đơn vẫn được đồng bộ đầy đủ; sau ${fmtDate(new Date(now.getTime() + ORDER_GRACE_DAYS * DAY_MS))} các tính năng nâng cao sẽ tạm khóa nếu chưa nâng gói.`,
        link: "/settings/plan",
      });
    } else {
      void notify(ownerId, {
        type: "plan_quota",
        title: `Tính năng nâng cao đã tạm khóa (vượt trần đơn tháng ${monthLabel})`,
        body: `${base}. Đơn hàng + tồn kho vẫn đồng bộ ngầm, không mất dữ liệu — nâng gói là mở lại nguyên vẹn.`,
        link: "/settings/plan",
      });
    }
  }
  // Mốc là high-water trong tháng (không báo lại mốc đã báo); tụt hẳn về ok
  // (nâng gói giữa tháng) thì reset để tháng đó vẫn còn cảnh báo nếu chạm lại.
  const nextNotifiedLevel = targetLevel > notifiedLevel ? targetLevel : targetLevel === 0 ? 0 : notifiedLevel;

  // ---- Chuông kỳ hạn: sắp hết hạn (≤3 ngày) và đã hết hạn — mỗi khách TỐI ĐA MỘT chuông
  // mỗi ngày (lịch VN), kể cả khi đã đọc. Hàm này chạy theo request của khách nên KHÔNG
  // được dựa vào cửa sổ "bản chưa đọc trong 24 giờ" của notify(): phép kiểm đó là tìm-rồi-ghi,
  // 20 request song song đều thấy "chưa có" và đều ghi (đo prod 07/12/2026: 1.964 dòng
  // trùng / 56 khách / 14 ngày), và khách đọc xong là phút sau phát lại. Giờ phải giành
  // được quyền trên dòng thuê bao (cột expiryNotifiedKey) rồi mới phát; cửa sổ của notify()
  // vẫn còn đó làm lớp lưới thứ hai. ----
  const expiryStage = expired
    ? expiryLocked
      ? "locked"
      : "grace"
    : periodEnd && status === "ACTIVE" && daysLeft !== null && daysLeft <= 3
      ? "soon"
      : null;
  if (expiryStage && periodEnd) {
    const expiryKey = `${expiryStage}:${periodEnd.toISOString()}:${vnDayKey(now)}`;
    const claimed =
      sub.expiryNotifiedKey !== expiryKey &&
      (await casSubscription(sub.id, { expiryNotifiedKey: sub.expiryNotifiedKey }, { expiryNotifiedKey: expiryKey }));
    if (claimed && expiryStage === "soon") {
      void notify(ownerId, {
        type: "plan_expiry",
        title: `Gói ${sub.plan.name}${sub.isTrial ? " (dùng thử)" : ""} hết hạn ngày ${fmtDate(periodEnd)}`,
        body: "Gia hạn/thanh toán trước ngày hết hạn để không gián đoạn các tính năng nâng cao.",
        link: "/settings/plan",
      });
    } else if (claimed) {
      void notify(ownerId, {
        type: "plan_expiry",
        title: `Gói ${sub.plan.name}${sub.isTrial ? " (dùng thử)" : ""} đã hết hạn từ ${fmtDate(periodEnd)}`,
        body: expiryLocked
          ? "Các tính năng nâng cao đang tạm khóa, đồng bộ đơn hàng + tồn kho tạm ngừng — thanh toán là mở lại ngay, đơn phát sinh trong lúc ngừng được kéo bù. Dữ liệu đã có giữ nguyên."
          : `Sau ngày ${fmtDate(expiryLockDeadline!)} các tính năng nâng cao sẽ tạm khóa và đồng bộ đơn hàng, tồn kho tạm ngừng nếu chưa gia hạn.`,
        link: "/settings/plan",
      });
    }
  }

  // ---- Ghi lười các cột theo dõi — chỉ khi có thay đổi thật. Lượt vừa giành quyền phát
  // chuông trần đơn (thắng hay thua) thì KHÔNG ghi nữa: bên thắng đã ghi đủ ba cột, bên
  // thua mà ghi sẽ đè mốc bằng số cũ của mình. Các lượt còn lại cũng ghi kiểu so-rồi-đổi
  // để một lượt đọc từ trước không kéo tụt mốc mà lượt khác vừa nâng. ----
  const dirty =
    sub.quotaMonth !== quotaKey ||
    (sub.overQuotaSince?.getTime() ?? null) !== (overSince?.getTime() ?? null) ||
    sub.quotaNotifiedLevel !== nextNotifiedLevel;
  if (dirty && !wantQuotaChime && !usagePending) {
    // casSubscription nuốt lỗi: theo dõi trần là tiện ích — không được làm vỡ request đang gọi
    await casSubscription(
      sub.id,
      { quotaMonth: sub.quotaMonth, quotaNotifiedLevel: sub.quotaNotifiedLevel },
      { quotaMonth: quotaKey, overQuotaSince: overSince, quotaNotifiedLevel: nextNotifiedLevel }
    );
  }

  const locked = orderLocked || expiryLocked || overageLocked;
  const { priceMonthly: _priceMonthly, ...planOut } = sub.plan;
  void _priceMonthly;
  return {
    hasSubscription: true,
    plan: { ...planOut, pricePerOrder: sub.plan.pricePerOrder === null ? null : Number(sub.plan.pricePerOrder) },
    committedOrders,
    subscription: {
      status,
      isTrial: sub.isTrial,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: periodEnd,
      daysLeft,
    },
    usage,
    orders: {
      limit: limit ?? null,
      planCap: (perOrder ? committedOrders : sub.plan.maxOrdersPerMonth) ?? null,
      cycleStart: billable ? est!.cycleStart : null,
      cycleEnd: billable ? est!.cycleEnd : null,
      used: usedOrders,
      ratio,
      state: orderState,
      graceDeadline,
      countedAt: counting ? null : (storedUsage?.countedAt ?? null),
      pending: usagePending,
    },
    expiry: { expired, lockDeadline: expiryLockDeadline, locked: expiryLocked, graceDays: expiryGraceDays },
    overage: {
      billable,
      unitPrice,
      estOverOrders,
      estAmount,
      graceHours: OVERAGE_GRACE_HOURS,
      breakEvenOrder,
      nextPlanName,
      openCharges,
    },
    locked,
    // Thứ tự ưu tiên: hết hạn (lời mời "gia hạn") > nợ phí vượt quá hạn (lời mời "thanh
    // toán phần vượt") > vượt trần của gói còn theo luật khóa mềm (lời mời "nâng gói").
    lockedReason: expiryLocked ? "EXPIRED" : overageLocked ? "OVERAGE_UNPAID" : orderLocked ? "ORDERS" : null,
  };
}

// ============================================================
// CHẶN CỨNG trần gian hàng / nhân viên — gọi tại các route tạo MỚI.
// ============================================================

/** Gian được tính vào trần gói — MỘT định nghĩa cho cả số hiển thị lẫn chốt chặn. */
function countedChannelWhere(ownerId: string) {
  return {
    userId: ownerId,
    status: "ACTIVE" as const,
    channelName: { not: ChannelName.OFFLINE },
  };
}

export class PlanLimitError extends Error {
  code: "PLAN_LIMIT_CHANNELS" | "PLAN_LIMIT_STAFF";
  limit: number;
  current: number;
  planName: string;
  constructor(
    code: "PLAN_LIMIT_CHANNELS" | "PLAN_LIMIT_STAFF",
    message: string,
    limit: number,
    current: number,
    planName: string
  ) {
    super(message);
    this.code = code;
    this.limit = limit;
    this.current = current;
    this.planName = planName;
  }
}

/**
 * Kiểm tra còn chỗ tạo thêm `need` gian hàng MỚI (kết nối lại gian cũ không
 * gọi hàm này). Đếm TƯƠI tại thời điểm tạo — không dùng cache 60s để hai lần
 * bấm liên tiếp không lách trần. Chỉ đếm gian ACTIVE: hệ thống không có nút
 * xóa gian, "ngắt kết nối" là cách duy nhất khách tự trống chỗ — đếm cả
 * DISCONNECTED thì khách kẹt vĩnh viễn với gian bỏ đi. (Grandfather: hạ gói
 * đang thừa gian so với trần thì giữ nguyên, chỉ không kết nối thêm được.)
 * Gian OFFLINE (bán tại quầy) KHÔNG tính vào trần và tạo mới không cần gọi hàm
 * này: nó không đồng bộ, không ăn hạn mức API của sàn — thứ trần gian bảo vệ —
 * và đếm nó thì "3 gian" trên bảng giá chỉ còn 2 gian sàn (19/09).
 */
export async function assertChannelSlot(ownerId: string, need = 1): Promise<void> {
  const st = await getOwnerPlanState(ownerId);
  const limit = st.plan?.maxChannels;
  if (limit == null) return;
  // Tài khoản Hubsell Packing (gói PACKING, trần 0 gian): câu báo riêng — "nâng gói / ngắt gian khác" không có nghĩa với họ.
  if (st.plan && isPackingPlanCode(st.plan.code)) throw packingNoChannelError(st.plan.name);
  const current = await prisma.channel.count({ where: countedChannelWhere(ownerId) });
  if (current + need > limit) {
    throw new PlanLimitError(
      "PLAN_LIMIT_CHANNELS",
      `Gói ${st.plan!.name} cho tối đa ${limit} gian hàng trên sàn đang hoạt động (shop đang có ${current}). ` +
        "Nâng gói để kết nối thêm gian, hoặc ngắt kết nối gian không dùng để trống chỗ.",
      limit,
      current,
      st.plan!.name
    );
  }
}

/** Lỗi "tài khoản Hubsell Packing không nối gian được" — cùng mã PLAN_LIMIT_CHANNELS để web / app xử lý như trần gian. */
function packingNoChannelError(planName: string): PlanLimitError {
  return new PlanLimitError(
    "PLAN_LIMIT_CHANNELS",
    "Tài khoản Hubsell Packing chỉ quay video đóng hàng nên chưa nối gian hàng được. Mở Hubsell để nối gian Shopee, TikTok Shop, Lazada và quản lý đơn, tồn kho, quảng cáo.",
    0,
    0,
    planName
  );
}

/**
 * Tài khoản Hubsell Packing cũng KHÔNG mở gian quầy "Cửa hàng" (Bán tại quầy là tính năng của Hubsell). Gian quầy không
 * tính vào trần gian nên phải chặn riêng — services/pos-channel.ts gọi hàm này trước khi TẠO gian quầy.
 */
export async function assertNotPackingOnly(ownerId: string): Promise<void> {
  const st = await getOwnerPlanState(ownerId);
  if (st.plan && isPackingPlanCode(st.plan.code)) throw packingNoChannelError(st.plan.name);
}

/** Như assertChannelSlot nhưng cho tài khoản nhân viên. */
export async function assertStaffSlot(ownerId: string): Promise<void> {
  const st = await getOwnerPlanState(ownerId);
  const limit = st.plan?.maxStaff;
  if (limit == null) return;
  const current = await prisma.user.count({ where: { ownerId } });
  if (current + 1 > limit) {
    throw new PlanLimitError(
      "PLAN_LIMIT_STAFF",
      `Gói ${st.plan!.name} cho tối đa ${limit} tài khoản nhân viên (shop đang có ${current}). ` +
        "Nâng gói để tạo thêm nhân viên, hoặc xóa tài khoản không dùng.",
      limit,
      current,
      st.plan!.name
    );
  }
}

/** Trả lỗi 409 chuẩn cho PlanLimitError; false = không phải lỗi trần. */
export function respondPlanLimit(res: Response, err: unknown): boolean {
  if (!(err instanceof PlanLimitError)) return false;
  res.status(409).json({
    error: err.message,
    code: err.code,
    limit: err.limit,
    current: err.current,
    planName: err.planName,
  });
  return true;
}

// ============================================================
// CHẶN MỀM tầng giá trị gia tăng — middleware gắn vào các mount app.ts.
// ============================================================

/** " chu kỳ 20/11–20/12" của phiếu phí vượt đang quá hạn (rỗng nếu không có). */
function overdueCycleLabel(st: OwnerPlanState): string {
  const c = st.overage.openCharges.find((x) => x.overdue);
  return c ? ` chu kỳ ${cycleLabel(c.cycleStart, c.cycleEnd)}` : "";
}

/**
 * Khóa nhóm API giá trị gia tăng khi vượt ân hạn trần đơn / gói hết hạn quá
 * ân hạn. Nhóm SỐNG CÒN (đơn hàng, kho, kênh bán, dashboard) KHÔNG gắn
 * middleware này — dữ liệu khách không bao giờ thủng.
 * Lỗi khi tính trạng thái → CHO QUA (fail-open): thà tạm miễn phí còn hơn
 * chặn nhầm khách đang trả tiền.
 */
export async function requirePlanUnlocked(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Tài khoản điều hành nền tảng không bao giờ tự khóa mình.
    if (req.isPlatformAdmin) {
      next();
      return;
    }
    const st = await getOwnerPlanState(req.ownerId!, { allowStale: true });
    if (!st.locked) {
      next();
      return;
    }
    res.status(403).json({
      error:
        st.lockedReason === "EXPIRED"
          ? `Gói ${st.plan?.name ?? "dịch vụ"} đã hết hạn — gia hạn để tiếp tục dùng các tính năng nâng cao và nối lại đồng bộ đơn hàng, tồn kho (đang tạm ngừng). Dữ liệu đã có giữ nguyên.`
          : st.lockedReason === "OVERAGE_UNPAID"
            ? `Phần đơn vượt gói${overdueCycleLabel(st)} chưa được thanh toán — thanh toán ở trang Gói dịch vụ để mở lại các tính năng nâng cao. Đơn hàng và tồn kho vẫn được đồng bộ đầy đủ.`
          : `Shop đã vượt trần đơn của gói ${st.plan?.name ?? "hiện tại"} — nâng gói để mở lại các tính năng nâng cao. Đơn hàng và tồn kho vẫn được đồng bộ đầy đủ.`,
      code: "PLAN_LOCKED",
      reason: st.lockedReason,
    });
  } catch (err) {
    console.error("[plan-enforcement] Tính trạng thái gói lỗi — cho qua:", err);
    next();
  }
}
