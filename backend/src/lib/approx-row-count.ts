// ============================================================
// SỐ DÒNG ƯỚC CỦA MỘT BẢNG LỚN — đọc thống kê Postgres thay cho COUNT(*) cả bảng
// (docs/HQ-SUC-KHOE.md mục 04/12/2026).
//
// `SELECT COUNT(*) FROM "Order"` phải đi hết một chỉ mục của bảng 1,33 GB; database 8,3 GB
// lớn hơn RAM 2 GB nên phần lớn là đọc đĩa. `pg_stat_statements` prod tới 04/12/2026:
// 3.470 lượt, trung bình 6,7 giây, lâu nhất 115 giây. `pg_class.reltuples` là số dòng
// Postgres tự ghi mỗi lần VACUUM / ANALYZE — đọc một dòng danh mục, không chạm bảng.
//
// Số ước lệch vài phần trăm giữa hai lần ANALYZE (tự chạy khi ~10 % số dòng đổi), nên chỉ
// dùng cho con số "tổng toàn hệ thống" để nhìn quy mô. Số tính tiền, số so ngưỡng, số
// theo từng shop KHÔNG dùng hàm này.
// ============================================================

import { prisma } from "./prisma";

/**
 * Dưới mức này đếm thật: bảng nhỏ đếm chỉ vài chục mili-giây và thống kê của bảng nhỏ
 * hay cũ (máy dev, database mới dựng). 100.000 là mặc định tự chọn, chưa đo.
 */
export const EXACT_COUNT_BELOW = 100_000;

export interface RowCount {
  count: number;
  /** true = số ước từ thống kê Postgres, không phải đếm thật. */
  approx: boolean;
}

/**
 * Chọn dùng số ước hay phải đếm thật.
 * `estimate` null / âm = Postgres chưa có thống kê (bảng chưa từng ANALYZE trả -1).
 */
export function shouldCountExactly(estimate: number | null, exactBelow = EXACT_COUNT_BELOW): boolean {
  return estimate == null || !Number.isFinite(estimate) || estimate < exactBelow;
}

/** Số dòng ước của một bảng trong schema public; null khi không đọc được / chưa có thống kê. */
export async function readRowEstimate(table: string): Promise<number | null> {
  try {
    const rows = await prisma.$queryRaw<{ n: number | null }[]>`
      SELECT c.reltuples::float8 AS n
      FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
      WHERE ns.nspname = 'public' AND c.relname = ${table} AND c.relkind = 'r'`;
    const n = rows[0]?.n;
    return n == null || n < 0 ? null : Math.round(Number(n));
  } catch {
    return null; // vai database không đọc được danh mục → người gọi đếm thật
  }
}

/** Tổng số đơn toàn hệ thống cho HQ: số ước khi bảng lớn, đếm thật khi bảng nhỏ / chưa có thống kê. */
export async function countAllOrders(): Promise<RowCount> {
  const estimate = await readRowEstimate("Order");
  if (shouldCountExactly(estimate)) return { count: await prisma.order.count(), approx: false };
  return { count: estimate as number, approx: true };
}
