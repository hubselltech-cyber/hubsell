/**
 * HAI MÀN CÙNG XIN MỘT SỐ → MỘT REQUEST (18/12/2026).
 *
 * VÌ SAO (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.12): mở app là ba trang vuốt ngang của Trang chủ dựng gần như
 * cùng lúc. Tổng quan và Tài chính cùng mặc định "hôm nay" nên gọi trùng y hệt bốn request (`finance/analytics` hôm
 * nay + hôm qua, `analytics`, `channels`). Log production 17/12: 3.039 / 35.799 lượt gọi của app mới (8,5 %) là bản
 * trùng, trong khi máy chủ web chỉ có 5 kết nối database.
 *
 * Luật: lượt xin sau dùng chung câu trả lời của lượt trước nếu lượt trước BẮT ĐẦU chưa tới SHARED_GET_WINDOW_MS —
 * kể cả khi câu trả lời vừa về xong: trên máy ảo, trang Tài chính có lúc dựng trễ hơn câu trả lời của Tổng quan, chỉ
 * ghép "lượt đang chạy" thì 1 / 4 lần mở app vẫn gọi trùng.
 *   · Cửa sổ ngắn, tính từ lúc BẮT ĐẦU: khách kéo xuống để thử lại khi mạng treo thì ra request mới, không bám vào
 *     lượt đang treo; nhịp tải nền 60 giây không bao giờ gặp số cũ.
 *   · App vừa GHI gì đó (bật cửa hàng, sửa gian…) thì quên hết: số xin sau khi ghi không lấy từ lượt đọc trước khi ghi.
 *   · Lượt lỗi thì quên ngay để lượt sau thử lại được.
 */

/** Đủ chừa cho máy yếu dựng hai trang cách nhau vài trăm mili giây. Số TỰ CHỌN. */
export const SHARED_GET_WINDOW_MS = 2_000;

export function createSharedGet(windowMs: number = SHARED_GET_WINDOW_MS, now: () => number = Date.now) {
  const recent = new Map<string, { startedAt: number; promise: Promise<unknown> }>();
  return {
    /** `key` phải gồm cả phiên đăng nhập — đổi tài khoản thì không dùng chung. */
    get<T>(key: string, run: () => Promise<T>): Promise<T> {
      const t = now();
      // Dọn luôn mục quá hạn để không giữ dữ liệu cũ trong bộ nhớ. Đồng hồ máy chỉnh lùi → coi như quá hạn.
      for (const [k, e] of recent) {
        if (t - e.startedAt >= windowMs || t < e.startedAt) recent.delete(k);
      }
      const cur = recent.get(key);
      if (cur) return cur.promise as Promise<T>;
      const entry = { startedAt: t, promise: run() as Promise<unknown> };
      recent.set(key, entry);
      entry.promise.catch(() => {
        // Lượt cũ lỗi muộn không được xóa lượt mới hơn cùng khóa.
        if (recent.get(key) === entry) recent.delete(key);
      });
      return entry.promise as Promise<T>;
    },
    /** Quên mọi lượt (lượt đang chạy vẫn chạy tiếp cho nơi đã xin). */
    forgetAll(): void {
      recent.clear();
    },
  };
}
