// Phân trang bảng số liệu — phần thuần (03/12/2026). Chân bảng dùng chung nằm ở components/shared/table-pager.tsx.

/** 20 / 50 / 100 dòng mỗi trang — chuẩn bảng số liệu của app (anh Trung 17/09 + 24/09/2026). */
export const TABLE_PAGE_SIZES = [20, 50, 100] as const;
export const TABLE_PAGE_SIZE_DEFAULT = 20;

/** Giá trị đọc từ bộ nhớ trình duyệt / ô chọn có phải một mức hợp lệ không; không thì về mặc định. */
export function normalizePageSize(raw: unknown): number {
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return (TABLE_PAGE_SIZES as readonly number[]).includes(n) ? n : TABLE_PAGE_SIZE_DEFAULT;
}

/**
 * Cắt một danh sách đã có sẵn trên trình duyệt thành trang (bảng tải cả danh sách một lần). Trang xin vượt quá trang
 * cuối (danh sách vừa ngắn lại) → trả trang cuối; danh sách rỗng vẫn là trang 1/1.
 */
export function sliceForPage<T>(rows: readonly T[], page: number, pageSize: number): { rows: T[]; page: number; pageCount: number } {
  const size = Math.max(1, Math.floor(pageSize));
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  return { rows: rows.slice((safePage - 1) * size, safePage * size), page: safePage, pageCount };
}

/** Chân bảng có cần hiện không: bảng không quá mức trang nhỏ nhất thì không có gì để lật hay để chọn. */
export function pagerNeeded(total: number, totalCapped = false): boolean {
  return totalCapped || total > TABLE_PAGE_SIZES[0];
}
