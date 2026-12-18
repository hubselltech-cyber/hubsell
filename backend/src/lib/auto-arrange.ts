// ============================================================
// TỰ CHUẨN BỊ HÀNG — luật chọn đơn + phân loại lỗi sàn (04/11/2026)
// docs/TU-CHUAN-BI-HANG.md mục 3. Hàm thuần, không đụng DB, để test được từng ca.
//
// Nguyên tắc: không đơn nào vào vòng thử lại không trần; mỗi đơn bị loại có
// đúng một lý do để log đếm được.
// ============================================================

import { isExpressShipping } from "../services/shipping";
import { isNotReadyError } from "../services/fulfillment/types";

export const AUTO_ARRANGE_STREAM = "auto-arrange";
export const AUTO_ARRANGE_SHADOW_STREAM = "auto-arrange-shadow";
export const AUTO_ARRANGE_LANE = "fulfill";

export interface AutoArrangeCandidate {
  id: string;
  orderCode: string;
  createdAt: Date;
  paymentStatus: string;
  cancelRequestedAt: Date | null;
  shippingCarrierName: string | null;
  autoArrangeTriedAt: Date | null;
  autoArrangeAttempts: number;
  autoArrangeBlockedAt: Date | null;
  /** Đơn có hàng đặt trước (Order.isPreOrder). Bỏ trống = đơn thường. */
  isPreOrder?: boolean;
}

export type SkipReason =
  | "unpaid"
  | "cancel_requested"
  | "pre_order"
  | "express"
  | "carrier_unknown"
  | "blocked"
  | "max_attempts"
  | "tried_recently"
  | "in_running_batch";

export interface SelectOptions {
  now: Date;
  /** Đơn đang nằm trong mẻ RUNNING còn sống (người đang bấm hoặc lượt máy trước). */
  runningOrderIds: ReadonlySet<string>;
  maxAttempts: number;
  /** Thử lại một đơn "chưa sẵn sàng" sớm nhất sau ngần này ms. */
  retryAfterMs: number;
  maxPerRun: number;
  /**
   * true = đơn CHƯA RÕ HÃNG (isCarrierUnknown) thì máy chờ, không coi là đơn thường.
   * Bật cho sàn mà tên hãng là nguồn duy nhất nhận diện hỏa tốc và có lúc về trễ
   * (carrierNameRequired). Không truyền = như trước 09/11 (đơn không tên vẫn đem đi).
   */
  requireCarrierName?: boolean;
}

/**
 * Chữ Shopee ghi vào shipping_carrier khi CHƯA gán hãng ("Đang Điều Phối ĐVVC",
 * thấy trên prod 09/11/2026) — coi như chưa có tên.
 */
const CARRIER_PENDING_KEYWORDS = ["điều phối", "dieu phoi"] as const;

/** Chưa biết hãng: tên trống hoặc là chữ giữ chỗ "đang điều phối". */
export function isCarrierUnknown(name?: string | null): boolean {
  const s = (name ?? "").trim().toLowerCase();
  if (!s) return true;
  return CARRIER_PENDING_KEYWORDS.some((k) => s.includes(k));
}

/**
 * Sàn nào máy PHẢI biết hãng rồi mới chuẩn bị (09/11/2026, anh Trung: máy đã chuẩn
 * bị cả đơn hỏa tốc). Chỉ Shopee: đơn vừa về có lúc chưa kèm shipping_carrier, vài
 * phút sau mới thành "SPX Instant" — 2 đơn gian ANO lọt theo đường này; prod 09/11:
 * 45/316 đơn Shopee đã thanh toán đang Chờ xử lý không có tên hãng.
 * Chưa bật cho hai sàn kia vì chưa có đường hỏi lại tên (bật là đơn không tên kẹt hẳn):
 *   · TikTok ghi tên phương thức ngay lúc tạo đơn — prod 09/11: 3/3.333 đơn không tên;
 *   · Lazada: prod 09/11 không có đơn Chờ xử lý nào để đo — CHƯA KIỂM.
 */
export function carrierNameRequired(channelName: string): boolean {
  return channelName === "SHOPEE";
}

// ---------- Chạy theo sự kiện (12/12/2026, docs/TU-CHUAN-BI-HANG.md mục 9) ----------

/** Trạng thái của đơn SAU khi ghi — đủ để biết máy có làm được đơn này không. */
export interface AutoArrangeOrderState {
  shippingStatus: string;
  paymentStatus: string;
  cancelRequested: boolean;
  carrierName?: string | null;
  /** Đơn có hàng đặt trước — máy không chuẩn bị (xem skipReasonOf). */
  isPreOrder?: boolean;
}

/**
 * Đơn vừa ghi có đáng đánh thức làn không: Chờ xử lý, đã thanh toán, không xin hủy,
 * không phải hỏa tốc (hỏa tốc để người làm — đánh thức chỉ tốn một lượt rỗng). Đơn
 * Shopee CHƯA RÕ HÃNG vẫn đánh thức: lượt chạy sẽ hỏi sàn tên hãng rồi hẹn hỏi lại.
 */
export function orderWantsAutoArrange(s: AutoArrangeOrderState): boolean {
  if (s.shippingStatus !== "PENDING") return false;
  if (s.paymentStatus === "UNPAID") return false;
  if (s.cancelRequested) return false;
  if (s.isPreOrder) return false;
  return !isExpressShipping(s.carrierName);
}

/** Các cột mà khi đổi có thể biến một đơn ĐÃ CÓ thành "máy làm được". */
const AUTO_ARRANGE_COLUMNS = [
  "shippingStatus",
  "paymentStatus",
  "shippingCarrierName",
  "cancelRequestedAt",
  // Cờ đặt trước hạ xuống (hiếm: sàn sửa đơn) thì đơn thành máy làm được.
  "isPreOrder",
] as const;

/** Bản ghi cập nhật đơn có đụng cột nào ở trên không (đổi ghi chú, tổng tiền… thì không đánh thức). */
export function touchesAutoArrange(data: object): boolean {
  return AUTO_ARRANGE_COLUMNS.some((k) => k in data);
}

/**
 * Đơn chưa rõ hãng có tới lượt hỏi lại sàn chưa. Đơn còn MỚI (tuổi < retryMs) hỏi ở mọi
 * lượt — lượt chỉ tới khi có đơn về hoặc theo lịch giãn dần bên dưới. Đơn đã CŨ thì hỏi
 * thưa: mốc hỏi gần nhất nằm ở autoArrangeTriedAt, cách ≥ retryMs mới hỏi lại — không thì
 * gian đông đơn sẽ hỏi lại một đơn kẹt ở MỌI lượt.
 */
export function carrierAskDue(
  o: Pick<AutoArrangeCandidate, "createdAt" | "autoArrangeTriedAt">,
  now: Date,
  retryMs: number
): boolean {
  if (now.getTime() - o.createdAt.getTime() < retryMs) return true;
  return !o.autoArrangeTriedAt || now.getTime() - o.autoArrangeTriedAt.getTime() >= retryMs;
}

/**
 * Còn đơn MỚI chưa rõ hãng sau lượt này → hẹn lượt kế sau max(minMs, tuổi đơn mới nhất):
 * đơn 1′ tuổi hỏi lại sau 2′, 4′ tuổi sau 4′, 8′ tuổi sau 8′… (giãn dần). Không còn đơn
 * mới nào (toàn đơn cũ hơn freshMs) → null: theo lượt quét lưới.
 */
export function carrierRecheckDelayMs(
  unknownCreatedAt: readonly Date[],
  now: Date,
  opts: { minMs: number; freshMs: number }
): number | null {
  let youngest: number | null = null;
  for (const d of unknownCreatedAt) {
    const age = Math.max(0, now.getTime() - d.getTime());
    if (age < opts.freshMs && (youngest === null || age < youngest)) youngest = age;
  }
  return youngest === null ? null : Math.max(opts.minMs, youngest);
}

export interface Selection<T extends AutoArrangeCandidate> {
  /** Cũ nhất trước, đã cắt theo maxPerRun. */
  ready: T[];
  skipped: Record<SkipReason, number>;
  /** Còn đơn đủ điều kiện nhưng quá trần lượt này → tới hạn lại ngay. */
  more: boolean;
}

function skipReasonOf(o: AutoArrangeCandidate, opts: SelectOptions): SkipReason | null {
  if (o.paymentStatus === "UNPAID") return "unpaid";
  if (o.cancelRequestedAt) return "cancel_requested";
  // Hàng đặt trước để người làm (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9.4): hàng chưa về
  // mà máy chuẩn bị thì Shopee cấp mã vận đơn có hạn + hẹn hãng tới lấy, TikTok chuyển Chờ lấy hàng.
  // Đo prod 18/12: 0 / 246 kiện đặt trước được shop chuẩn bị sớm — shop chờ có hàng mới bấm.
  if (o.isPreOrder) return "pre_order";
  // Hỏa tốc để người làm: hãng tới lấy trong vài giờ, phải chọn khung giờ và có hàng
  // sẵn — đúng câu cảnh báo trên popup. Muốn máy làm cả hỏa tốc thì bỏ dòng này.
  if (isExpressShipping(o.shippingCarrierName)) return "express";
  // Chưa rõ hãng = chưa chứng minh được KHÔNG phải hỏa tốc → chờ (làn hỏi lại sàn
  // tên hãng mỗi lượt, docs/TU-CHUAN-BI-HANG.md mục 3.1). Không đếm lần thử.
  if (opts.requireCarrierName && isCarrierUnknown(o.shippingCarrierName)) return "carrier_unknown";
  if (o.autoArrangeBlockedAt) return "blocked";
  if (o.autoArrangeAttempts >= opts.maxAttempts) return "max_attempts";
  if (o.autoArrangeTriedAt && opts.now.getTime() - o.autoArrangeTriedAt.getTime() < opts.retryAfterMs) {
    return "tried_recently";
  }
  if (opts.runningOrderIds.has(o.id)) return "in_running_batch";
  return null;
}

export function selectAutoArrangeCandidates<T extends AutoArrangeCandidate>(
  orders: readonly T[],
  opts: SelectOptions
): Selection<T> {
  const skipped: Record<SkipReason, number> = {
    unpaid: 0,
    cancel_requested: 0,
    pre_order: 0,
    express: 0,
    carrier_unknown: 0,
    blocked: 0,
    max_attempts: 0,
    tried_recently: 0,
    in_running_batch: 0,
  };
  const eligible: T[] = [];
  for (const o of orders) {
    const reason = skipReasonOf(o, opts);
    if (reason) skipped[reason] += 1;
    else eligible.push(o);
  }
  // Cũ nhất trước: đơn chờ lâu sát hạn bàn giao của sàn hơn.
  eligible.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.orderCode.localeCompare(b.orderCode));
  const max = Math.max(0, opts.maxPerRun);
  return { ready: eligible.slice(0, max), skipped, more: eligible.length > max };
}

export type FailureClass = "channel" | "retry" | "block";

/**
 * Lỗi của MỘT đơn sàn trả về (đã qua humanizeArrangeError) thuộc nhóm nào:
 *  - channel: cả gian đang hỏng (mất kết nối, thiếu quyền, 429, sàn 5xx…) → không
 *    đánh dấu đơn, hẹn gian lại;
 *  - retry: sàn chưa sẵn sàng → đếm lần, thử lại lượt sau;
 *  - block: lỗi cứng của riêng đơn → chặn, người làm tay.
 * Xét theo thứ tự trên: câu "mất kết nối" cũng có chữ "chưa" nên phải bắt trước.
 */
export function classifyArrangeFailure(reason: string): FailureClass {
  const r = reason.toLowerCase();
  if (
    /mất kết nối|kết nối lại|chưa cấp quyền|permission|scope|token|chưa cấu hình|rate.?limit|429|too many|quá nhịp|quay lại sau|timeout|quá hạn chờ|econnreset|fetch failed|socket hang up|\b5\d\d\b|internal server error|service unavailable/.test(r)
  ) {
    return "channel";
  }
  if (/chưa sẵn sàng|chưa thanh toán|không trả kết quả/.test(r) || isNotReadyError(reason)) return "retry";
  return "block";
}

/** Mọi đơn của lượt đều lỗi với cùng một câu thuộc nhóm channel → coi là lỗi cả gian. */
export function isChannelWideFailure(failed: readonly { reason: string }[], total: number): boolean {
  if (total === 0 || failed.length !== total) return false;
  const first = failed[0].reason;
  return classifyArrangeFailure(first) === "channel" && failed.every((f) => f.reason === first);
}

/** Lỗi gian: mất kết nối / thiếu quyền chờ người ủy quyền lại → nghỉ lâu; còn lại là lỗi tạm. */
export function isAuthFailure(reason: string): boolean {
  return /mất kết nối|kết nối lại|chưa cấp quyền|permission|scope|token/i.test(reason);
}

/** Lệch nhịp ngẫu nhiên ± jitter quanh base, không âm. */
export function jittered(baseMs: number, jitterMs: number, random = Math.random): number {
  return Math.max(0, Math.round(baseMs + (random() * 2 - 1) * jitterMs));
}
