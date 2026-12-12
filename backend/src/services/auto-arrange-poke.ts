// ============================================================
// TỰ CHUẨN BỊ HÀNG — ĐÁNH THỨC LÀN KHI ĐƠN VỀ (12/12/2026)
// docs/TU-CHUAN-BI-HANG.md mục 9
//
// Trước 12/12 mỗi gian chạy 30′ một lần. Anh Trung muốn "liên tục". Không hạ nhịp
// (gian rỗng vẫn tốn câu đọc, đơn "chưa sẵn sàng" bị chặn sau 6 phút, đơn chưa rõ
// hãng bị hỏi sàn mỗi phút) mà chạy THEO SỰ KIỆN: đơn đủ điều kiện vừa ghi vào DB
// thì kéo lượt kế của gian về `now + GATHER_MS`.
//
// Hai phần:
//   • pokeAutoArrange — MỘT câu UPDATE theo khóa chính trên sync_cursors:
//       - gian đang nghỉ xa (dueAt > now + gom)      → kéo dueAt về now + gom;
//       - gian đã hẹn trong khoảng gom / đang chờ nhặt → không ghi gì (0 dòng);
//       - gian ĐANG CHẠY (còn thuê bao)               → chỉ chạm cursorAt làm dấu;
//       - gian đang LÙI vì lỗi (lastStatus = backoff) → không kéo (không dội sàn đang 429).
//   • autoArrangeLeaseStore.release — trả việc: lượt nghỉ bình thường mà dấu cursorAt
//     đã đổi so với lúc đầu lượt (có đơn ghi vào trong lúc chạy) → hẹn lại sau gom thay
//     vì ngủ tới lượt quét. Xét trong CÙNG câu UPDATE trả việc nên không hở khe nào.
//
// Câu đánh thức chạy NGOÀI giao dịch ghi đơn, không chờ, lỗi chỉ ghi log: không thêm
// khóa dòng vào giao dịch đơn, đánh thức hỏng thì đơn vẫn được lượt quét 30′ nhặt.
// Giao dịch đơn xong sau câu này vài chục ms → lượt tới sau GATHER_MS (≥ 5 giây) vẫn thấy đơn.
// ============================================================

import { Prisma, type Channel } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AUTO_ARRANGE } from "../config/marketplace-read";
import { AUTO_ARRANGE_STREAM, orderWantsAutoArrange, type AutoArrangeOrderState } from "../lib/auto-arrange";
import { leaseKey, pgLeaseStore, type LeaseItem, type LeaseStore } from "./sync-lanes";

// Cột TIMESTAMP(3) không múi giờ, Prisma ghi UTC → mọi now() quy về UTC (như sync-lanes).
const NOW_UTC = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
const secs = (ms: number) => Prisma.sql`make_interval(secs => ${ms / 1000}::double precision)`;

/** Trạng thái lượt gần nhất của dòng làn auto-arrange (cột lastStatus). */
export const AUTO_ARRANGE_IDLE = "idle";
export const AUTO_ARRANGE_BACKOFF = "backoff";

/** Đánh thức làn của một gian. Trả true khi có ghi (kéo lượt về gần, hoặc đánh dấu lượt đang chạy). */
export async function pokeAutoArrange(channelId: string, gatherMs: number = AUTO_ARRANGE.GATHER_MS): Promise<boolean> {
  const n = await prisma.$executeRaw`
    UPDATE "sync_cursors"
       SET "cursorAt" = ${NOW_UTC},
           "dueAt" = LEAST("dueAt", ${NOW_UTC} + ${secs(gatherMs)})
     WHERE "channelId" = ${channelId} AND "stream" = ${AUTO_ARRANGE_STREAM}
       AND (
         ("leaseUntil" IS NOT NULL AND "leaseUntil" > ${NOW_UTC})
         OR ("lastStatus" IS DISTINCT FROM ${AUTO_ARRANGE_BACKOFF} AND "dueAt" > ${NOW_UTC} + ${secs(gatherMs)})
       )`;
  return n > 0;
}

/**
 * Gọi ngay sau khi GHI một đơn (tạo mới, hoặc cập nhật có đụng cột liên quan). Không
 * chờ, không ném lỗi. Gian chưa bật công tắc / đơn máy không làm được → không làm gì.
 */
export function pokeAutoArrangeForOrder(channel: Pick<Channel, "id" | "autoArrangeEnabledAt">, state: AutoArrangeOrderState): void {
  if (!AUTO_ARRANGE.ON_EVENT || !channel.autoArrangeEnabledAt) return;
  if (!orderWantsAutoArrange(state)) return;
  void pokeAutoArrange(channel.id).catch((err) =>
    console.warn(`[auto-arrange] đánh thức gian ${channel.id} lỗi (đơn chờ lượt quét): ${(err as Error).message?.slice(0, 200)}`)
  );
}

/**
 * Dấu "đơn mới báo về" (cursorAt) mà lượt đang chạy đã đọc ở ĐẦU lượt. Làn ghi vào đây
 * khi lượt kết thúc kiểu nghỉ bình thường; release đọc rồi xóa. Chỉ là trạng thái của
 * lượt đang chạy trong tiến trình này — không phải trạng thái bền (bền nằm ở sync_cursors).
 */
const idleSeen = new Map<string, Date>();

/** Làn báo: lượt này nghỉ bình thường, dấu đầu lượt là `seenCursorAt`. */
export function markAutoArrangeIdle(item: LeaseItem, seenCursorAt: Date): void {
  idleSeen.set(leaseKey(item), seenCursorAt);
}

/**
 * Kho thuê bao của làn tự chuẩn bị hàng: nhặt + nhịp tim như mọi làn; riêng TRẢ VIỆC
 * ghi thêm lastStatus và xét dấu đơn mới (xem đầu tệp).
 */
export const autoArrangeLeaseStore: LeaseStore = {
  claim: (lane, n, owner, leaseMs) => pgLeaseStore.claim(lane, n, owner, leaseMs),
  heartbeat: (items, owner, leaseMs) => pgLeaseStore.heartbeat(items, owner, leaseMs),
  async release(item, owner, dueAt) {
    const k = leaseKey(item);
    const seen = idleSeen.get(k);
    idleSeen.delete(k);
    const due = Prisma.sql`(${dueAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
    if (!seen || !AUTO_ARRANGE.ON_EVENT) {
      // Lượt lùi vì lỗi / gian không chạy được / luồng bóng: giữ đúng hẹn, đánh thức không kéo.
      await prisma.$executeRaw`
        UPDATE "sync_cursors"
           SET "leaseOwner" = NULL, "leaseUntil" = NULL, "dueAt" = ${due},
               "lastStatus" = ${seen ? AUTO_ARRANGE_IDLE : AUTO_ARRANGE_BACKOFF}
         WHERE "channelId" = ${item.channelId} AND "stream" = ${item.stream} AND "leaseOwner" = ${owner}`;
      return;
    }
    const seenAt = Prisma.sql`(${seen.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
    const rows = await prisma.$queryRaw<{ poked: boolean }[]>`
      UPDATE "sync_cursors"
         SET "leaseOwner" = NULL, "leaseUntil" = NULL, "lastStatus" = ${AUTO_ARRANGE_IDLE},
             "dueAt" = CASE WHEN "cursorAt" IS DISTINCT FROM ${seenAt}
                            THEN LEAST(${due}, ${NOW_UTC} + ${secs(AUTO_ARRANGE.GATHER_MS)})
                            ELSE ${due} END
       WHERE "channelId" = ${item.channelId} AND "stream" = ${item.stream} AND "leaseOwner" = ${owner}
      RETURNING ("cursorAt" IS DISTINCT FROM ${seenAt}) AS poked`;
    if (rows[0]?.poked) {
      console.log(`[auto-arrange] gian ${item.channelId}: có đơn về trong lúc chạy → chạy lại sau ${Math.round(AUTO_ARRANGE.GATHER_MS / 1000)} giây`);
    }
  },
};
