// ============================================================
// ĐƠN "MẪU MIỄN PHÍ" CỦA TIKTOK — luật thuần (18/12/2026,
// docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 4 + 6)
//
// Đơn mẫu = đơn shop gửi sản phẩm miễn phí cho nhà sáng tạo. TikTok đóng dấu NGAY TRÊN GÓI ĐƠN
// (tài liệu Partner Center, đọc 18/12/2026):
//   · `is_sample_order` (bool) — có ở cả lệnh tìm đơn lẫn lệnh chi tiết;
//   · `order_type` — chỉ lệnh chi tiết: SELLER_FUND_FREE_SAMPLE (người bán chịu) /
//     PLATFORM_SUBSIDY_SAMPLE (TikTok chịu).
//
// Anh Trung chốt 18/12/2026: đơn mẫu VẪN TÍNH THEO SÀN như mọi đơn (sàn tính phí thế nào ghi thế
// đó, không bịa) — cờ này CHỈ để gắn nhãn cho người đọc phân biệt. Không nơi nào trong công thức
// Lãi/Lỗ, định nghĩa "đơn lỗ", sổ cái đơn được đọc cờ này.
//
// KHÔNG tính `is_refundable_sample` (mẫu nhà sáng tạo tự mua, đạt doanh số thì được hoàn): tài liệu
// ghi rõ nó độc lập với `is_sample_order` và đơn đó khách có trả tiền.
// Sàn không trả trường nào thì KHÔNG đụng cột (undefined) — không xóa dấu đã có bằng rỗng.
// ============================================================

/** Hai giá trị `order_type` là đơn mẫu miễn phí (tài liệu Get Order Detail 202309). */
export const TIKTOK_SAMPLE_ORDER_TYPES = ["SELLER_FUND_FREE_SAMPLE", "PLATFORM_SUBSIDY_SAMPLE"] as const;

/** Chữ hiện cho người dùng — đúng chữ TikTok Seller Center VN. */
export const SAMPLE_ORDER_LABEL = "Mẫu miễn phí";

/**
 * Đơn TikTok này có phải đơn mẫu miễn phí không. `undefined` = sàn không trả dấu nào → giữ giá trị
 * đang lưu. `order_type` mẫu thắng `is_sample_order = false` (lệnh chi tiết nói rõ loại hơn).
 */
export function tiktokSampleOrderFlag(order: {
  is_sample_order?: boolean | null;
  order_type?: string | null;
}): boolean | undefined {
  const type = typeof order.order_type === "string" ? order.order_type.trim().toUpperCase() : "";
  if ((TIKTOK_SAMPLE_ORDER_TYPES as readonly string[]).includes(type)) return true;
  if (typeof order.is_sample_order === "boolean") return order.is_sample_order;
  return undefined;
}

/** Giá trị cần GHI cho đơn đã có: chỉ khi sàn trả dấu và khác giá trị đang lưu. */
export function sampleOrderChange(
  existing: boolean,
  next: boolean | undefined,
  always = false
): boolean | undefined {
  if (next === undefined) return undefined;
  return always || existing !== next ? next : undefined;
}
