// ============================================================
// CỠ CHỮ + NHỊP DÒNG của bảng nhặt hàng. Cách chọn cỡ / chia cột / nhường chỗ: rows.ts.
// ============================================================

/** Một cột: thử chữ to trước (khổ tem in nhỏ lại còn 76 mm vẫn đọc được). Trần 11 pt là số tự chọn. */
export const SIZES_ONE_COL = [11, 10, 9, 8.5, 8, 7.5, 7];
/** Bảng dài (thử một cột rồi hai cột ở từng cỡ). Dưới 5,5 pt máy nhiệt 203 dpi in nhòe (số của bản 19/11, chưa đo lại trên máy in thật). */
export const SIZES_DENSE = [7, 6.5, 6, 5.5];
/** Chiều cao một sản phẩm một dòng chữ = cỡ chữ + khoảng thở. */
export const ROW_EXTRA = 2.6;
/** Khoảng cách thêm giữa các dòng chữ của CÙNG một sản phẩm (hẹp hơn khoảng giữa hai sản phẩm). */
export const LINE_PITCH = 1.6;
