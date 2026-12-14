/**
 * LUẬT "CÓ TẢI LẠI NỀN KHÔNG" của useAutoRefresh — hàm thuần để test (14/12/2026).
 *
 * VÌ SAO (docs/HQ-SUC-KHOE.md mục 14/12/2026): log production 14/12 — 86 % request chậm (≥ 5 giây) đến từ app;
 * 99 / 105 cụm request lớn của app chứa request TRÙNG Y HỆT (cùng đường dẫn, cùng tham số), 47 % số request
 * trong cụm là bản trùng; có cụm một chủ shop bắn 57 request trong 6 giây. Bản cũ của useAutoRefresh tải lại
 *   · MỌI màn đã mở (ba trang vuốt ngang của Trang chủ dựng cùng lúc; thanh tab giữ màn đã mở) — kể cả màn
 *     khách không còn nhìn;
 *   · ở MỖI tín hiệu, không chống trùng: app quay lại màn hình (AppState "active") + nhịp hẹn giờ bị dồn lúc
 *     app nằm nền nổ ngay khi quay lại + hộp khóa sinh trắc đóng lại làm "active" phát lần hai → cùng một màn
 *     tải 2–5 lần trong một giây.
 * Máy chủ web chỉ có 5 kết nối database: một cụm như vậy chiếm hết, mọi khách khác (và webhook của sàn) chờ.
 *
 * Luật mới:
 *   1. Chỉ màn ĐANG ĐƯỢC NHÌN mới tải lại: tab chứa nó đang mở, không bị màn khác phủ lên, và (nếu nằm trong
 *      Trang chủ vuốt ngang) đang là trang hiện trên màn. Màn đang ẩn không tải gì.
 *   2. Ba tín hiệu "không do khách bấm" — app quay lại màn hình, nhịp hẹn giờ, vuốt sang trang — chỉ tải khi
 *      số đã cũ: lượt tải gần nhất cách chưa tới AUTO_REFRESH_FRESH_MS thì bỏ qua → ba tín hiệu dồn cùng lúc
 *      chỉ còn MỘT lượt tải; màn ẩn lúc được vuốt tới mà số đã cũ thì tải ngay.
 *   3. Khách QUAY LẠI màn (đổi tab rồi về, đóng màn phủ lên trên) thì LUÔN tải như trước — họ có thể vừa làm
 *      việc ở màn kia (lên hóa đơn ở quầy, nhập kho đơn hoàn) và phải thấy kết quả ngay.
 */

/**
 * Số "còn tươi" trong 30 giây — CÙNG SỐ với web (`staleTime: 30_000` ở frontend/src/components/shell/
 * query-provider.tsx) và với mốc đọc lại quyền của AuthContext (30 giây). Không phải số mới tự chọn.
 */
export const AUTO_REFRESH_FRESH_MS = 30_000;

/** Nhịp tải lại nền của màn đang được nhìn — giữ nguyên 60 giây như trước (anh Trung 03/10/2026). */
export const AUTO_REFRESH_INTERVAL_MS = 60_000;

/**
 * Tín hiệu xin tải lại:
 *   "focus"      — khách quay lại màn (đổi tab rồi về / đóng màn phủ lên trên);
 *   "shown"      — vuốt sang trang này ở Trang chủ;
 *   "foreground" — app từ nền quay lại màn hình;
 *   "tick"       — nhịp hẹn giờ.
 */
export type AutoRefreshSignal = "focus" | "shown" | "foreground" | "tick";

export interface AutoRefreshInput {
  signal: AutoRefreshSignal;
  /** Màn đang được nhìn (tab đang mở + không bị phủ + đang là trang hiện của Trang chủ). */
  inView: boolean;
  /** App đang ở trên màn hình (AppState "active"). */
  appActive: boolean;
  /** Lúc bắt đầu lượt tải gần nhất mà hook biết (lúc dựng màn = lượt tải đầu của chính màn đó). */
  lastLoadAt: number;
  now: number;
  freshMs?: number;
}

/** true = tải lại nền ngay bây giờ. */
export function shouldAutoReload(input: AutoRefreshInput): boolean {
  if (!input.inView || !input.appActive) return false;
  if (input.signal === "focus") return true;
  return input.now - input.lastLoadAt >= (input.freshMs ?? AUTO_REFRESH_FRESH_MS);
}

/**
 * Chống bắn trùng cho lượt tải nền CẤP APP (gói dịch vụ, chuông, danh sách Đơn hàng khi app quay lại):
 * lượt trước CÒN ĐANG CHẠY thì bỏ qua lượt mới — "active" phát hai lần liền hay nhịp hẹn giờ bị dồn chỉ ra
 * MỘT request. Không chặn theo "số còn tươi": lượt trước xong rồi thì lượt sau chạy ngay (khách vừa trả tiền
 * gói ở trình duyệt quay lại phải thấy gói mới).
 *
 * Cờ "đang chạy" chỉ được tin trong `staleMs`: `fetch` của app không có hạn chờ, một request treo vì mất mạng
 * mà khóa mãi thì gói / chuông / danh sách đơn không bao giờ tải lại nữa cho tới khi tắt hẳn app. Quá hạn thì
 * coi lượt cũ đã bỏ, cho lượt mới chạy. Mặc định dùng lại mốc 30 giây của AUTO_REFRESH_FRESH_MS.
 */
export function createInFlightGate(staleMs: number = AUTO_REFRESH_FRESH_MS, now: () => number = Date.now) {
  let startedAt: number | null = null;
  return {
    /** Chạy `task` nếu không có lượt nào đang chạy (còn trong hạn tin). Trả true = đã chạy. */
    run(task: () => Promise<unknown>): boolean {
      const t = now();
      if (startedAt !== null && t - startedAt < staleMs) return false;
      startedAt = t;
      const done = () => {
        // Lượt cũ treo quá hạn rồi mới về thì không được gỡ cờ của lượt mới hơn.
        if (startedAt === t) startedAt = null;
      };
      task().then(done, done);
      return true;
    },
  };
}
