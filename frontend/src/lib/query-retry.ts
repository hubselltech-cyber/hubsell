// ============================================================
// LUẬT THỬ LẠI CỦA TẦNG CACHE (React Query) — tệp thuần để test được.
//
// Hai loại lỗi phải xử lý KHÁC nhau:
//
// 1. Máy chủ chết hẳn / mất mạng / 5xx thường: thử lại 3 lần giãn 1s → 2s → 4s (≈7s, đủ che một nhịp Render khởi
//    động lại ngắn) — luật có từ 22/09/2026, giữ nguyên.
//
// 2. Máy chủ BẬN CÓ CHỦ ĐÍCH (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md): 503 kèm mã SERVER_BUSY
//    và tiêu đề Retry-After. Nguồn: cổng theo shop (shop đang chạy quá nhiều báo cáo cùng lúc; máy chủ đã giữ request
//    tới 25 giây rồi mới trả), chốt đăng nhập khi database không trả lời, rào danh sách lớn. Thử lại dồn dập 1s / 2s / 4s
//    ở đây là SAI: mỗi lượt lại xếp hàng từ đầu, một lượt hỏng thành bốn request đổ vào đúng lúc máy đang nghẽn, và
//    khách chờ tới ~107 giây mới thấy lỗi. Luật: thử lại ĐÚNG MỘT lần, sau đúng khoảng máy chủ bảo chờ (chặn trong
//    1–15 giây) cộng thêm tới 1 giây ngẫu nhiên để các thẻ trên cùng một màn không dội lại cùng một nhịp.
//    Máy chủ bảo chờ hơn 15 giây (rào danh sách lớn: 30 giây) thì không tự thử lại — màn đó tự hẹn (trang Giá vốn).
//
// 4xx là lỗi "có chủ đích" của máy chủ (401 hết phiên, 403 không quyền, 409 chưa có kênh…) — không thử lại.
// ============================================================

/** Chỉ cần ba trường này của ApiError — khai rời để tệp này không kéo theo cả lib/api. */
export interface RetryableError {
  status?: number;
  code?: string;
  retryAfterMs?: number;
}

export const BUSY_CODE = "SERVER_BUSY";
/** Số lần thử lại khi máy chủ báo bận có chủ đích. */
export const BUSY_RETRIES = 1;
/** Chờ ít nhất / nhiều nhất trước lượt thử lại khi bận; máy chủ bảo chờ lâu hơn mức trần thì không tự thử lại. */
export const BUSY_MIN_WAIT_MS = 1_000;
export const BUSY_MAX_WAIT_MS = 15_000;
/** Không có Retry-After thì chờ bấy nhiêu (bằng mức cổng theo shop đang gửi). */
export const BUSY_DEFAULT_WAIT_MS = 5_000;
export const BUSY_JITTER_MS = 1_000;

const fields = (error: unknown): RetryableError =>
  error && typeof error === "object" ? (error as RetryableError) : {};

/** true = máy chủ bận có chủ đích (503 + SERVER_BUSY). 503 khác (ví dụ NO_AI_KEY của trợ lý) không tính. */
export function isServerBusy(error: unknown): boolean {
  const e = fields(error);
  return e.status === 503 && e.code === BUSY_CODE;
}

/** `failureCount` = số lượt ĐÃ hỏng (lượt đầu hỏng → 1 theo cách gọi của React Query là 0 ở lần hỏi đầu tiên). */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const e = fields(error);
  if (isServerBusy(error)) {
    if (e.retryAfterMs !== undefined && e.retryAfterMs > BUSY_MAX_WAIT_MS) return false;
    return failureCount < BUSY_RETRIES;
  }
  if (typeof e.status === "number" && e.status < 500) return false;
  return failureCount < 3;
}

/** `attempt` đếm từ 0. `random` chỉ để test. */
export function queryRetryDelay(attempt: number, error: unknown, random: () => number = Math.random): number {
  if (isServerBusy(error)) {
    const asked = fields(error).retryAfterMs ?? BUSY_DEFAULT_WAIT_MS;
    const base = Math.min(Math.max(asked, BUSY_MIN_WAIT_MS), BUSY_MAX_WAIT_MS);
    return base + Math.floor(random() * BUSY_JITTER_MS);
  }
  return Math.min(1000 * 2 ** attempt, 4000);
}
