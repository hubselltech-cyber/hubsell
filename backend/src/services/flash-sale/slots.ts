// ============================================================
// KHUNG GIỜ FLASH SALE CỦA SÀN — BỘ ĐỆM DÙNG CHUNG CẢ HỆ THỐNG
//
// Đo 21/12/2026 (khảo sát mục 7.2): khung giờ do SÀN định, mã khung GIỐNG NHAU giữa các gian, ngày
// thường 8 khung, ngày sale 12 → không viết cứng; hỏi sàn rồi lưu bảng flash_sale_time_slots, mọi gian
// đọc chung. Một gian bất kỳ có token là đủ để làm mới; không hỏi từng gian (1 triệu gian = 1 triệu
// lệnh / ngày nếu mỗi gian tự hỏi — khảo sát mục 9).
// ============================================================

import { ChannelName } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { syntheticSlots, type SlotLike } from "./rules";

/** Bộ đệm cũ hơn ngần này thì hỏi lại sàn (ngày sale sàn thêm khung sát ngày). */
const SLOT_TTL_MS = 6 * 60 * 60 * 1000;
/**
 * Hỏi trọn tầm sàn cho biết (đo 21/12/2026: sàn chỉ trả khung tới khoảng 15 ngày tới) — màn chọn khung
 * cần thấy cả các NGÀY SALE sắp tới, vốn dùng bộ khung khác ngày thường.
 */
export const SLOT_HORIZON_DAYS = 16;
const KEEP_PAST_MS = 2 * 86_400_000;

export interface SlotSource {
  slots: SlotLike[];
  /** true = khung DỰ KIẾN (chưa hỏi được sàn) — chỉ được dùng cho chạy thử. */
  synthetic: boolean;
}

/**
 * Các khung sắp tới của một sàn. `fetch`: hàm hỏi sàn (dùng token của gian đang chạy) — chỉ gọi khi bộ
 * đệm cũ / trống. Hỏi lỗi mà bộ đệm còn khung thì dùng bộ đệm; trống hẳn thì trả khung dự kiến.
 */
export async function upcomingSlots(
  platform: ChannelName,
  now: Date,
  fetch?: (fromSec: number, toSec: number) => Promise<SlotLike[]>
): Promise<SlotSource> {
  const read = () =>
    prisma.flashSaleTimeSlot.findMany({
      where: { platform, startAt: { gt: now } },
      orderBy: { startAt: "asc" },
      take: 250,
    });
  let rows = await read();
  const newest = rows.reduce((m, r) => Math.max(m, r.fetchedAt.getTime()), 0);
  const stale = rows.length === 0 || now.getTime() - newest > SLOT_TTL_MS;
  if (stale && fetch) {
    try {
      const fromSec = Math.floor(now.getTime() / 1000);
      const fresh = await fetch(fromSec, fromSec + SLOT_HORIZON_DAYS * 86_400);
      if (fresh.length > 0) {
        // Một câu ghi cho cả lô; khung đã có thì chỉ làm mới mốc đọc (hai gian cùng hỏi một lúc vẫn đúng).
        await prisma.$executeRaw`
          INSERT INTO "flash_sale_time_slots" ("platform", "timeslotId", "startAt", "endAt", "fetchedAt")
          SELECT ${platform}::"ChannelName", r."timeslotId", r."startAt"::timestamptz AT TIME ZONE 'UTC',
                 r."endAt"::timestamptz AT TIME ZONE 'UTC', ${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'
            FROM jsonb_to_recordset(${JSON.stringify(
              fresh.map((s) => ({ timeslotId: s.timeslotId, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() }))
            )}::jsonb) AS r("timeslotId" text, "startAt" text, "endAt" text)
          ON CONFLICT ("platform", "timeslotId") DO UPDATE
            SET "startAt" = EXCLUDED."startAt", "endAt" = EXCLUDED."endAt", "fetchedAt" = EXCLUDED."fetchedAt"`;
        await prisma.flashSaleTimeSlot.deleteMany({ where: { platform, startAt: { lt: new Date(now.getTime() - KEEP_PAST_MS) } } });
        rows = await read();
      }
    } catch (err) {
      console.warn(`[Flash-sale] Không hỏi được khung giờ ${platform}: ${(err as Error).message?.slice(0, 200)}`);
    }
  }
  if (rows.length > 0) return { slots: rows.map((r) => ({ timeslotId: r.timeslotId, startAt: r.startAt, endAt: r.endAt })), synthetic: false };
  return { slots: syntheticSlots(now), synthetic: true };
}
