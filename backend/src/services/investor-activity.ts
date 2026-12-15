// ============================================================
// BÁO CÁO NHÀ ĐẦU TƯ — hai câu hỏi "chủ shop này có đơn không" (phễu kích hoạt, cohort giữ chân).
//
// Chỉ cần biết CÓ hay KHÔNG nên hỏi từng gian bằng LATERAL … LIMIT 1 đi thẳng chỉ mục
// ("channelId") / ("channelId", "createdAt"), không ghép cả bảng đơn rồi lọc trùng.
// Production 15/12/2026 (522 gian, 1,67 triệu đơn): 0,36 giây và 1,4 giây; bản ghép cả bảng
// trung bình 2,8 và 5,3 giây, lúc đĩa bận tới 115–120 giây.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

/** Số chủ shop đã từng có ít nhất một đơn. */
export async function countOwnersWithOrders(): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT COUNT(DISTINCT c."userId")::int AS count
    FROM "Channel" c
    CROSS JOIN LATERAL (SELECT 1 FROM "Order" o WHERE o."channelId" = c.id LIMIT 1) x`;
  return rows[0]?.count ?? 0;
}

/**
 * Chủ shop có đơn trong từng tháng. `monthStarts` là đầu các tháng LIÊN TIẾP, tăng dần; `end` là đầu tháng kế sau
 * tháng cuối. Trả về userId → các vị trí trong `monthStarts`.
 */
export async function ownersActiveByMonth(monthStarts: Date[], end: Date): Promise<Map<string, Set<number>>> {
  const active = new Map<string, Set<number>>();
  if (!monthStarts.length) return active;
  // Cột createdAt là `timestamp` giờ UTC: ép tham số về cùng kiểu, không phụ thuộc múi giờ của phiên.
  const utc = (d: Date) => Prisma.sql`${d.toISOString()}::timestamptz AT TIME ZONE 'UTC'`;
  const ranges = monthStarts.map((from, i) => Prisma.sql`(${i}::int, ${utc(from)}, ${utc(monthStarts[i + 1] ?? end)})`);
  const rows = await prisma.$queryRaw<{ userId: string; i: number }[]>`
    SELECT DISTINCT c."userId" AS "userId", m.i
    FROM "Channel" c
    CROSS JOIN (VALUES ${Prisma.join(ranges)}) AS m(i, "from", "to")
    CROSS JOIN LATERAL (
      SELECT 1 FROM "Order" o
      WHERE o."channelId" = c.id AND o."createdAt" >= m."from" AND o."createdAt" < m."to"
      LIMIT 1
    ) x`;
  for (const r of rows) {
    const set = active.get(r.userId) ?? new Set<number>();
    set.add(r.i);
    active.set(r.userId, set);
  }
  return active;
}
