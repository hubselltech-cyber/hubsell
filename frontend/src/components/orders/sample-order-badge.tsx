import { cn } from "@/lib/utils";

/**
 * ĐƠN "MẪU MIỄN PHÍ" CỦA TIKTOK (18/12/2026, docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 6):
 * đơn shop gửi mẫu cho nhà sáng tạo. Cờ là dữ kiện sàn đóng trên đơn, máy chủ lưu sẵn
 * (backend lib/sample-order.ts) — ở đây CHỈ hiện nhãn để người đọc phân biệt. Mọi số tiền của đơn
 * vẫn theo đúng sàn trả; không nơi nào đổi cách tính theo nhãn này (anh Trung 18/12/2026).
 *
 * Màu xanh trời: không trùng tím của "Đặt trước", đỏ của Hỏa tốc, vàng của cảnh báo. Không viết biến
 * thể dark: — globals.css đổi cả thang màu trong .dark.
 */
export const SAMPLE_ORDER_LABEL = "Mẫu miễn phí";

export const SAMPLE_ORDER_TITLE =
  "Đơn mẫu miễn phí gửi nhà sáng tạo (TikTok đánh dấu). Số tiền của đơn vẫn tính theo đúng số sàn trả.";

const TAG = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-sky-100 font-semibold text-sky-700";

/** Nhãn "Mẫu miễn phí". `small` = cỡ đi kèm dòng phụ trong bảng số liệu. */
export function SampleOrderTag({ small, className }: { small?: boolean; className?: string }) {
  return (
    <span
      title={SAMPLE_ORDER_TITLE}
      className={cn(TAG, small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]", className)}
    >
      {SAMPLE_ORDER_LABEL}
    </span>
  );
}

/** Dòng riêng dưới ô Mã đơn của bảng Đơn hàng. Đơn thường không chiếm chỗ. */
export function SampleOrderLine({ order }: { order: { isSampleOrder?: boolean } }) {
  if (!order.isSampleOrder) return null;
  return (
    <p className="mt-1 flex items-center text-xs">
      <SampleOrderTag />
    </p>
  );
}
