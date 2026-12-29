// ============================================================
// QUÉT MÃ KHÔNG RA ĐƠN — CHỜ HUBSELL HỎI LẠI SÀN (29/12/2026, lát 4b docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.8)
//
// Tệp thuần, không phụ thuộc gì, để test được và dùng chung một luật cho web và app (hai bản giống hệt nhau ở
// frontend/src/lib và hubsell-mobile/src/lib — sửa một bên phải sửa bên kia).
//
// Hợp đồng với máy chủ (GET /api/orders/lookup):
//   · Tra trượt mà máy chủ đã nhờ worker hỏi sàn → 404 kèm thân { pending: true, retryAfterMs }.
//   · Màn quét chờ `retryAfterMs` rồi gọi lại kèm `recheck=1`. Còn `pending: true` thì chờ tiếp; hết thì máy chủ
//     trả đơn (200) hoặc câu trả lời dứt khoát (404, pending: false) — lượt `recheck` không bao giờ xin hỏi sàn thêm.
// Máy chủ tự thôi báo `pending` sau 120 giây; trần ở đây chỉ là lưới đỡ phía máy khách.
// ============================================================

/** Nhịp hỏi lại khi máy chủ không nói (bằng FAST_SYNC_POLL_MS của máy chủ). */
export const RESCUE_DEFAULT_POLL_MS = 5_000;
/** Không hỏi lại dồn dập hơn / thưa hơn hai mốc này dù máy chủ nói gì. */
export const RESCUE_MIN_POLL_MS = 1_000;
export const RESCUE_MAX_POLL_MS = 30_000;
/** Lưới đỡ: máy chủ thôi báo chờ sau 120 giây; quá 180 giây mà vẫn "chờ" thì máy khách tự dừng. Tự chọn = 120 giây + một nửa. */
export const RESCUE_MAX_WAIT_MS = 180_000;

/** Người dùng đã rời màn / quét mã khác — không phải lỗi, nơi gọi chỉ cần lặng lẽ bỏ. */
export class RescueAborted extends Error {
  constructor() {
    super("Đã thôi chờ");
    this.name = "RescueAborted";
  }
}

/** Quá lưới đỡ phía máy khách mà máy chủ vẫn báo đang hỏi sàn. */
export class RescueTimedOut extends Error {
  constructor() {
    super("Sàn đang trả lời chậm nên Hubsell chưa hỏi xong. Quét lại mã này sau ít phút.");
    this.name = "RescueTimedOut";
  }
}

/**
 * Lỗi này có phải "máy chủ đang hỏi lại sàn, hãy chờ" không. Trả số mili giây nên chờ trước lượt hỏi lại, hoặc
 * null nếu là lỗi thường. Chỉ đọc `status` và `body` nên dùng được với ApiError của cả web lẫn app.
 */
export function rescueWaitMs(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { status?: unknown; body?: unknown };
  if (e.status !== 404 || !e.body || typeof e.body !== "object") return null;
  const body = e.body as { pending?: unknown; retryAfterMs?: unknown };
  if (body.pending !== true) return null;
  const raw = Number(body.retryAfterMs);
  const ms = Number.isFinite(raw) && raw > 0 ? raw : RESCUE_DEFAULT_POLL_MS;
  return Math.min(RESCUE_MAX_POLL_MS, Math.max(RESCUE_MIN_POLL_MS, ms));
}

export interface RescueOptions<T> {
  /** Gọi lại máy chủ kèm `recheck=1`. Ra đơn thì trả về; không thì ném lỗi của máy chủ. */
  recheck: () => Promise<T>;
  /** Số mili giây máy chủ bảo chờ ở lượt trượt đầu (rescueWaitMs của lỗi đầu). */
  firstWaitMs: number;
  /** Ngủ — tách ra để test không phải chờ thật. */
  sleep: (ms: number) => Promise<void>;
  /** true = người dùng đã rời màn / quét mã khác → dừng, ném RescueAborted. */
  aborted?: () => boolean;
  now?: () => number;
  maxWaitMs?: number;
}

/**
 * Chờ rồi hỏi lại cho tới khi máy chủ thôi báo `pending`. Trả đơn nếu ra; ném đúng lỗi dứt khoát của máy chủ nếu
 * không ra (để nơi gọi in câu của máy chủ); ném RescueAborted / RescueTimedOut theo hai trường hợp ở trên.
 */
export async function waitForRescue<T>(opts: RescueOptions<T>): Promise<T> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.maxWaitMs ?? RESCUE_MAX_WAIT_MS);
  let wait = opts.firstWaitMs;
  for (;;) {
    await opts.sleep(wait);
    if (opts.aborted?.()) throw new RescueAborted();
    try {
      return await opts.recheck();
    } catch (err) {
      if (opts.aborted?.()) throw new RescueAborted();
      const next = rescueWaitMs(err);
      if (next === null) throw err;
      if (now() + next > deadline) throw new RescueTimedOut();
      wait = next;
    }
  }
}
