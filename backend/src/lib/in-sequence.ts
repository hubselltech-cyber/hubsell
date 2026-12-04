// ============================================================
// CHẠY LẦN LƯỢT TỪNG CÂU ĐỌC — cho trang tổng hợp của HQ (docs/HQ-SUC-KHOE.md mục 04/12/2026).
//
// `Promise.all` gửi mọi câu cùng lúc. Bể kết nối của mỗi tiến trình chỉ có
// DB_CONNECTION_LIMIT (mặc định 5, lib/db-url.ts): 11 câu đếm của trang Tổng quan HQ
// chiếm hết cả 5, request của khách xếp hàng sau các câu còn lại. Log prod 04/12/2026
// 14:45: `/api/admin/stats` chạy 48,6 giây thì 21 request của khách cùng treo 5–14 giây.
//
// Hàm này nhận các HÀM tạo câu đọc (không nhận promise đã chạy) và chờ xong câu trước
// mới gọi câu sau: cả lượt chỉ giữ MỘT kết nối, khách chen vào được giữa hai câu.
// Dùng cho số tổng hợp người xem không cần nhanh từng mili-giây; đường của khách vẫn
// dùng `Promise.all` như cũ.
// ============================================================

type Task = () => Promise<unknown>;
type Results<T extends readonly Task[]> = { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };

/** Chạy lần lượt, trả mảng kết quả đúng thứ tự + đúng kiểu từng phần tử; câu nào ném lỗi thì dừng tại đó. */
export async function inSequence<const T extends readonly Task[]>(tasks: T): Promise<Results<T>> {
  const out: unknown[] = [];
  for (const task of tasks) out.push(await task());
  return out as Results<T>;
}
