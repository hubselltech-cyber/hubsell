// ============================================================
// SỐ CỦA HUBSELL PACKING CHO TRANG HQ (27/12/2026).
//
// Tài khoản Hubsell Packing là chủ shop ở gói PACKING: không nối gian, không có đơn. Trộn chúng vào các số "chủ shop" của
// Hubsell thì tổng khách phình, tỷ lệ "đã nối gian" / "đang hoạt động" tụt mà không phải do Hubsell kém đi. Nên:
//   · mọi số chủ shop sẵn có của HQ đếm KHÔNG gồm tài khoản Packing (mảnh NOT_PACKING_OWNER ở account.ts);
//   · tài khoản Packing có khối số riêng, tính ở đây.
// Tài khoản Packing mở thêm Hubsell (lát 2) là đổi gói → tự chuyển sang nhóm chủ shop Hubsell, không cần sửa gì ở đây.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { inSequence } from "../../lib/in-sequence";
import { PACKING_PLAN_CODE } from "../../config/packing";

/** Mảnh điều kiện bảng User: LÀ tài khoản Packing (đối của NOT_PACKING_OWNER). */
export const IS_PACKING_OWNER = {
  subscription: { plan: { code: PACKING_PLAN_CODE } },
} satisfies Prisma.UserWhereInput;

export interface PackingHqStats {
  /** Số tài khoản Hubsell Packing (chủ shop ở gói PACKING, chưa xóa). */
  owners: number;
  new7d: number;
  new30d: number;
  /** Đã quay ít nhất một video (kể cả video đã tự xóa). */
  recorded: number;
  /** Đã mua giờ quay ít nhất một lần. */
  purchased: number;
}

type Db = Pick<typeof prisma, "user" | "$queryRaw">;

export async function packingHqStats(now: number = Date.now(), db: Db = prisma): Promise<PackingHqStats> {
  const d7 = new Date(now - 7 * 86_400_000);
  const d30 = new Date(now - 30 * 86_400_000);
  const base = { ownerId: null, deletedAt: null, ...IS_PACKING_OWNER } satisfies Prisma.UserWhereInput;
  // LẦN LƯỢT (lib/in-sequence.ts): trang Tổng quan của HQ đã gọi nhiều câu, không chiếm thêm kết nối của bể.
  const [owners, new7d, new30d, usage] = await inSequence([
    () => db.user.count({ where: base }),
    () => db.user.count({ where: { ...base, createdAt: { gte: d7 } } }),
    () => db.user.count({ where: { ...base, createdAt: { gte: d30 } } }),
    // Hai phép đếm theo CHỦ SHOP PACKING (bảng User lọc theo gói đi trước, hai bảng con tra theo chỉ mục ownerId) —
    // không quét cả bảng video.
    () => db.$queryRaw<{ recorded: bigint; purchased: bigint }[]>`
      SELECT
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "pack_videos" v WHERE v."ownerId" = u."id"))::bigint AS recorded,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "pack_hour_grants" g WHERE g."ownerId" = u."id" AND g."kind" = 'PURCHASE'))::bigint AS purchased
      FROM "User" u
      JOIN "subscriptions" s ON s."userId" = u."id"
      JOIN "service_plans" p ON p."id" = s."planId"
      WHERE u."ownerId" IS NULL AND u."deletedAt" IS NULL AND p."code" = ${PACKING_PLAN_CODE}`,
  ]);
  return { owners, new7d, new30d, recorded: Number(usage[0]?.recorded ?? 0), purchased: Number(usage[0]?.purchased ?? 0) };
}

/** Mảnh SQL thô cho câu đếm bảng "User" (bí danh truyền vào): loại tài khoản Packing. Dùng ở báo cáo nhà đầu tư. */
export function notPackingOwnerSql(userAlias: string): Prisma.Sql {
  const u = Prisma.raw(`"${userAlias.replace(/[^A-Za-z_]/g, "")}"`);
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM "subscriptions" ps JOIN "service_plans" pp ON pp."id" = ps."planId"
    WHERE ps."userId" = ${u}."id" AND pp."code" = ${PACKING_PLAN_CODE})`;
}
