// ============================================================
// BỘ LỌC "ĐƠN VỊ VẬN CHUYỂN" của Đối soát đơn hoàn (23/12/2026,
// docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 22).
//
// Shop đối soát kiện hoàn với TỪNG hãng (đòi kiện quá hạn, khiếu nại bưu cục) nên cần gom đơn hoàn theo
// hãng. Lọc theo cột `Order.carrier` — đúng cái cột "Vận chuyển" của bảng đang hiện, không gọi sàn.
//
// Luật của các con số:
//   · Chọn hãng = thu hẹp CẢ TRANG như ô lọc gian: số trên thẻ, số trên chip, danh sách cùng theo hãng.
//   · `carrierCounts[hãng]` = số dòng bảng hiện khi bấm hãng đó — đếm trong thẻ + chip + ô tìm + kỳ đang bật,
//     BỎ chính lọc hãng. Khóa ALL = dòng "mọi hãng" (gồm cả đơn chưa rõ hãng).
//   · Đơn chưa rõ hãng (`carrier` NULL) có dòng riêng (khóa NONE) để đi từng hãng không sót đơn nào.
//
// Không thêm câu truy vấn nào: route đã có một câu gom theo tình trạng kho và một lượt đọc đơn Chờ hàng về,
// chỉ thêm CHIỀU hãng vào hai lượt đó rồi cộng ô ở đây.
// ============================================================

import { Carrier, Prisma } from "@prisma/client";

/** Dòng "mọi hãng" của ô lọc. */
export const RETURN_CARRIER_ALL = "ALL";
/** Dòng "chưa rõ hãng" — đơn có `carrier` NULL. */
export const RETURN_CARRIER_NONE = "NONE";

export type ReturnCarrierFilter = Carrier | typeof RETURN_CARRIER_NONE;

/** Đọc `?carrier=`; giá trị lạ coi như không lọc. */
export function parseReturnCarrier(raw: unknown): ReturnCarrierFilter | null {
  if (raw === RETURN_CARRIER_NONE) return RETURN_CARRIER_NONE;
  return (Object.values(Carrier) as unknown[]).includes(raw) ? (raw as Carrier) : null;
}

/** Điều kiện Prisma của bộ lọc; null = không lọc. */
export function returnCarrierWhere(filter: ReturnCarrierFilter | null): Prisma.OrderWhereInput {
  if (!filter) return {};
  return { carrier: filter === RETURN_CARRIER_NONE ? null : filter };
}

/** Một đơn (hãng `carrier`) có lọt qua bộ lọc không — bản thuần của returnCarrierWhere. */
export function matchesReturnCarrier(filter: ReturnCarrierFilter | null, carrier: Carrier | null): boolean {
  if (!filter) return true;
  return filter === RETURN_CARRIER_NONE ? carrier === null : carrier === filter;
}

/** Bảng đếm rỗng: ALL + NONE + mọi mã hãng (hãng không có đơn = 0). */
function emptyCounts(): Record<string, number> {
  const counts: Record<string, number> = { [RETURN_CARRIER_ALL]: 0, [RETURN_CARRIER_NONE]: 0 };
  for (const carrier of Object.values(Carrier)) counts[carrier] = 0;
  return counts;
}

/** Cộng các đơn (hoặc ô đã gom, `n` đơn mỗi ô) thành số đơn theo từng hãng. */
export function countReturnCarriers(cells: Iterable<{ carrier: Carrier | null; n?: number }>): Record<string, number> {
  const counts = emptyCounts();
  for (const cell of cells) {
    const n = cell.n ?? 1;
    counts[RETURN_CARRIER_ALL] += n;
    counts[cell.carrier ?? RETURN_CARRIER_NONE] += n;
  }
  return counts;
}
