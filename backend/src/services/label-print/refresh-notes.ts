// ============================================================
// LẤY LẠI GHI CHÚ CỦA ĐƠN NGAY TRƯỚC KHI IN (17/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.40 + 10.49)
//
// Người bán gõ / sửa ghi chú trên Shopee SAU khi đơn đã về thì sàn không đổi `update_time` của đơn và không báo gì →
// đồng bộ nền không thấy, tờ in thiếu ghi chú. Ở đây hỏi lại sàn đúng các đơn SẼ in được ghi chú: 1 lệnh đọc / 50 đơn
// mỗi gian, chỉ khi có lượt in. Đơn không in được ghi chú (công tắc tắt, tem chưa có chỗ) → không gọi.
//
// Không bao giờ làm hỏng hay treo lượt in: sàn lỗi / chậm quá `TIMEOUT_MS` → in với ghi chú đang lưu.
// ============================================================

import { ShippingStatus, type Channel, type Prisma } from "@prisma/client";
import { buyerNoteChange, sellerNoteChange } from "../../lib/order-note";
import { prisma } from "../../lib/prisma";
import { getFulfillmentAdapter, type FulfillmentAdapter } from "../fulfillment";
import { routeOrders, type AnnotateOrder } from "./annotate";
import type { OwnerTemplateSet } from "./template/resolve";

/** Chờ sàn tối đa chừng này cho cả bước (số tự chọn: đọc 50 đơn thường dưới 1–2 giây, lượt in vốn mất 5–120 giây). */
const TIMEOUT_MS = 6000;
const BATCH = 50;

export type RefreshOrder = Omit<AnnotateOrder, "channel"> & { channelId: string; shippingStatus: ShippingStatus; channel: Channel };

export interface RefreshDeps {
  adapterFor: (channel: Channel) => FulfillmentAdapter | null;
  save: (orderId: string, data: Prisma.OrderUpdateInput) => Promise<void>;
  timeoutMs?: number;
}

const DEFAULT_DEPS: RefreshDeps = {
  adapterFor: (channel) => getFulfillmentAdapter(channel.channelName),
  save: async (id, data) => {
    await prisma.order.update({ where: { id }, data, select: { id: true } });
  },
};

/** Đơn mà nếu CÓ ghi chú thì tờ in sẽ có chỗ in — hỏi chính bộ chia đường, không chép lại luật. */
export function ordersWorthAsking<T extends RefreshOrder>(set: OwnerTemplateSet, orders: T[], opts?: { allowSampleMolds: boolean }): T[] {
  const printable = orders.filter(
    (o) => o.shippingStatus === ShippingStatus.PROCESSED || o.shippingStatus === ShippingStatus.SHIPPING
  );
  const probe = (note: string | null) =>
    routeOrders(set, printable.map((o) => ({ ...o, buyerNote: null, sellerNote: note })), opts).blocks;
  const withNote = new Set(
    probe("x")
      .filter((b) => b.template.orderNotes && b.template.sellerNote)
      .map((b) => b.order.id)
  );
  return printable.filter((o) => withNote.has(o.id));
}

/** Cập nhật ghi chú mới nhất của sàn vào database VÀ gán thẳng lên `orders` (bước chia đường chạy ngay sau đó). */
export async function refreshNotesForPrint<T extends RefreshOrder>(
  set: OwnerTemplateSet,
  orders: T[],
  deps: RefreshDeps = DEFAULT_DEPS,
  opts?: { allowSampleMolds: boolean }
): Promise<{ asked: number; changed: number }> {
  const stats = { asked: 0, changed: 0 };
  let expired = false;
  const groups = new Map<string, T[]>();
  for (const o of ordersWorthAsking(set, orders, opts)) groups.set(o.channelId, [...(groups.get(o.channelId) ?? []), o]);

  const refreshChannel = async (list: T[]) => {
    const channel = list[0].channel;
    const adapter = deps.adapterFor(channel);
    if (!adapter?.fetchOrderNotes) return;
    try {
      for (let i = 0; i < list.length && !expired; i += BATCH) {
        const part = list.slice(i, i + BATCH);
        const notes = await adapter.fetchOrderNotes(channel, part.map((o) => o.orderCode));
        // Hết giờ chờ: lượt in đã đi tiếp với ghi chú cũ → không đổi dữ liệu dưới chân nó.
        if (expired) return;
        stats.asked += part.length;
        const saves: Promise<void>[] = [];
        for (const o of part) {
          const got = notes.get(o.orderCode);
          if (!got) continue;
          const buyerNote = buyerNoteChange(o.buyerNote, got.buyer);
          const sellerNote = sellerNoteChange(o.sellerNote, got.seller);
          if (buyerNote === undefined && sellerNote === undefined) continue;
          if (buyerNote !== undefined) o.buyerNote = buyerNote;
          if (sellerNote !== undefined) o.sellerNote = sellerNote;
          stats.changed += 1;
          saves.push(
            deps.save(o.id, {
              ...(buyerNote !== undefined ? { buyerNote } : {}),
              ...(sellerNote !== undefined ? { sellerNote } : {}),
            })
          );
        }
        for (const r of await Promise.allSettled(saves)) {
          if (r.status === "rejected") console.error("[label-print] không lưu được ghi chú vừa lấy lại (tờ in vẫn dùng):", r.reason);
        }
      }
    } catch (err) {
      console.warn(
        `[label-print] lấy lại ghi chú trước khi in gian "${channel.shopName}" lỗi, in theo ghi chú đang lưu:`,
        err instanceof Error ? err.message : err
      );
    }
  };

  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all([...groups.values()].map(refreshChannel)),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        console.warn("[label-print] lấy lại ghi chú trước khi in quá lâu — in theo ghi chú đang lưu");
        resolve();
      }, deps.timeoutMs ?? TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return stats;
}
