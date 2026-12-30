// Dòng ghi chú dưới thanh "Đơn hàng" ở trang Gói dịch vụ khi máy chủ đếm số đơn theo lịch (lát B3 của
// docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md, 30/12/2026): số có thể cũ vài phút tới một ngày, nên phải nói rõ giờ đếm.
// Hàm thuần để test; trang chỉ gọi.

const pad = (n: number) => String(n).padStart(2, "0");
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * null = không cần ghi gì (máy chủ vừa đếm ngay lúc trả lời, hoặc bản cũ không gửi trường này).
 * Giờ in theo giờ Việt Nam; khác ngày với `now` thì kèm ngày/tháng.
 */
export function usageCountedNote(orders: { countedAt?: string | null; pending?: boolean }, now: Date = new Date()): string | null {
  if (orders.pending) return "Kỳ mới vừa bắt đầu, số đơn đang được cập nhật.";
  if (!orders.countedAt) return null;
  const at = new Date(orders.countedAt);
  if (Number.isNaN(at.getTime())) return null;
  const vn = new Date(at.getTime() + VN_OFFSET_MS);
  const vnNow = new Date(now.getTime() + VN_OFFSET_MS);
  const time = `${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`;
  const sameDay =
    vn.getUTCFullYear() === vnNow.getUTCFullYear() && vn.getUTCMonth() === vnNow.getUTCMonth() && vn.getUTCDate() === vnNow.getUTCDate();
  return `Số đơn cập nhật lúc ${sameDay ? time : `${time} ngày ${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}`}.`;
}

/** Khoảng chờ rồi tải lại trang Gói sau khi xin đếm lại: worker nhặt mỗi 15 giây, máy chủ giữ số trong bộ đệm 60 giây. */
export const USAGE_REFRESH_RECHECK_MS = [30_000, 90_000] as const;
