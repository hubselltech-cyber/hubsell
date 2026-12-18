// ============================================================
// NHÃN HOÀN / TRẢ của một đơn trên Lãi/Lỗ thực hiện — luật thuần (18/12/2026,
// docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 7)
//
// `returnType` là phân loại của công thức Lãi/Lỗ (máy chủ, lib/pnl-formula.ts) — giữ nguyên. Thêm
// DẤU CỦA SÀN `returnRefundAdjusted` (Shopee is_refund_amount_adjusted: "hoàn ít hơn mức tối đa"):
// khi sàn báo true thì nhãn nói rõ là hoàn MỘT PHẦN. Chỉ đổi CHỮ + màu, không đổi con số nào
// (anh Trung 18/12/2026: sàn tính thế nào ghi thế đó, mình chỉ ghi chú để khách phân biệt).
//
// Sàn báo false / chưa trả dấu (null, undefined) → nhãn y như trước: KHÔNG dùng false để gỡ nhãn
// "Hoàn 1 phần" mà công thức đã gắn theo số tiền (chưa soi đủ payload thật để tin chiều ngược).
// Bản chép tay ở hubsell-mobile/src/lib/order-pnl.ts — sửa luật phải sửa cả hai.
// ============================================================

export type ReturnTypeValue = "REFUND_ONLY" | "PARTIAL_REFUND" | "PARTIAL_RETURN" | "FULL_RETURN";

/** Chữ gốc của bốn hình thức hoàn / trả. */
export const RETURN_TYPE_LABEL: Record<ReturnTypeValue, string> = {
  REFUND_ONLY: "Hoàn tiền 100%",
  PARTIAL_REFUND: "Hoàn 1 phần",
  PARTIAL_RETURN: "Trả 1 phần SP",
  FULL_RETURN: "Hoàn toàn bộ",
};

/** Trả hàng về shop nhưng sàn báo tiền hoàn ít hơn mức tối đa. */
export const RETURN_ADJUSTED_LABEL = "Trả hàng · hoàn 1 phần";

/**
 * Hình thức dùng để CHỌN NHÃN + MÀU: sàn báo hạ số tiền hoàn thì "Hoàn tiền 100%" thành "Hoàn 1 phần".
 * Các hình thức khác giữ nguyên (trả hàng vẫn là trả hàng — chỉ đổi chữ ở returnTypeLabel).
 */
export function displayReturnType(type: ReturnTypeValue, adjusted?: boolean | null): ReturnTypeValue {
  return adjusted === true && type === "REFUND_ONLY" ? "PARTIAL_REFUND" : type;
}

/** Chữ trên nhãn hoàn / trả. */
export function returnTypeLabel(type: ReturnTypeValue, adjusted?: boolean | null): string {
  if (adjusted === true && type === "FULL_RETURN") return RETURN_ADJUSTED_LABEL;
  return RETURN_TYPE_LABEL[displayReturnType(type, adjusted)];
}
