// ============================================================
// HUBSELL PACKING — mốc "tài khoản RỜI gói chỉ quay video" (lát 2, 27/12/2026).
//
// Tài khoản rời gói PACKING bằng BA đường: khách tự bấm Mở Hubsell (services/packing/convert.ts), HQ đổi gói tay
// (routes/admin-plans.ts → change-plan), hoặc một khoản thanh toán gói về (services/subscription-service.ts).
// Cả ba PHẢI ghi cùng một mốc ở đây, vì hai lời hứa treo trên mốc này:
//   · video quay TRƯỚC mốc không bị xóa sớm hơn ngày quay + 40 (services/pack-video/retention.ts → keepUntilOf);
//   · cửa sổ 30 ngày gắn video cũ vào đơn (services/pack-video/rematch-owner.ts).
// Tệp này cố ý KHÔNG nhập gì ngoài kiểu của Prisma: subscription-service nhập nó mà không kéo theo vòng nhập nào.
// ============================================================

import type { Prisma } from "@prisma/client";

/** Cửa sổ gắn video cũ vào đơn sau khi rời gói chỉ quay video. SỐ TỰ CHỌN (chưa có số đo nào). */
export const REMATCH_WINDOW_DAYS = 30;

type Db = Pick<Prisma.TransactionClient, "packingConversion">;

/** Ghi mốc rời gói chỉ quay video + mở cửa sổ gắn video cũ. Gọi trong CÙNG giao dịch với lệnh đổi gói khi có thể. */
export async function markLeftPacking(db: Db, ownerId: string, now: Date = new Date()): Promise<void> {
  const rematchUntil = new Date(now.getTime() + REMATCH_WINDOW_DAYS * 86_400_000);
  await db.packingConversion.upsert({
    where: { ownerId },
    create: { ownerId, hubsellOpenedAt: now, rematchUntil },
    update: {
      hubsellOpenedAt: now,
      rematchUntil,
      // Gói cũ (nếu từng lưu) đã dùng xong: xóa để lần chuyển sau lưu lại từ đầu.
      prevPlanId: null,
      prevIsTrial: null,
      prevPeriodEnd: null,
      updatedAt: now,
    },
  });
}
