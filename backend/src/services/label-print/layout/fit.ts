// ============================================================
// CO BẢNG CHO VỪA KHUNG: giảm cỡ chữ (một cột) → chia hai cột → không vừa thì báo TRÀN.
// Không bao giờ cắt bớt dòng hàng: tràn là việc của nơi gọi (in tờ kèm cho đơn đó).
// ============================================================

/** Dưới 5,5 pt máy nhiệt 203 dpi in nhòe (số của bản 19/11, chưa đo lại trên máy in thật). */
export const SIZES_ONE_COL = [9, 8.5, 8, 7.5, 7, 6.5, 6];
/** Khung rộng rãi (kiểu "panel"): thử chữ to trước — đơn ít dòng đọc được từ xa. Số tự chọn, chưa in thử. */
export const SIZES_ONE_COL_ROOMY = [11, 10, ...SIZES_ONE_COL];
export const SIZES_TWO_COL = [7, 6.5, 6, 5.5];
/** Chiều cao một dòng = cỡ chữ + khoảng thở. */
export const ROW_EXTRA = 2.6;

export interface TableFit {
  columns: 1 | 2;
  size: number;
  rowHeight: number;
}

export function rowsThatFit(height: number, size: number): number {
  return Math.max(0, Math.floor(height / (size + ROW_EXTRA)));
}

/** Cách xếp `rowCount` dòng vào chiều cao `height` (pt); null = không vừa dù hai cột cỡ nhỏ nhất. */
export function fitTable(rowCount: number, height: number, oneCol: number[] = SIZES_ONE_COL): TableFit | null {
  if (rowCount <= 0) return { columns: 1, size: oneCol[0], rowHeight: oneCol[0] + ROW_EXTRA };
  for (const size of oneCol) {
    if (rowsThatFit(height, size) >= rowCount) return { columns: 1, size, rowHeight: size + ROW_EXTRA };
  }
  for (const size of SIZES_TWO_COL) {
    if (rowsThatFit(height, size) * 2 >= rowCount) return { columns: 2, size, rowHeight: size + ROW_EXTRA };
  }
  return null;
}
