// ============================================================
// LẤY VẬN ĐƠN TỪ SÀN cho một lượt in (tách khỏi routes/orders.ts 09/12/2026,
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10 — không đổi hành vi)
//
// Gom đơn theo gian, mỗi gian gọi adapter một lượt. Đơn chưa ở trạng thái in được thì
// không gọi sàn, ghi thẳng lý do. Lỗi của một gian không làm hỏng gian khác.
// ============================================================

import { ShippingStatus, type Channel } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { getFulfillmentAdapter, toFulfillRef, type FulfillmentAdapter } from "../fulfillment";

/** Phần của một đơn mà bước lấy vận đơn cần. */
export interface CollectOrder {
  id: string;
  orderCode: string;
  channelId: string;
  shippingStatus: ShippingStatus;
  trackingCode: string | null;
  platformPackageId: string | null;
  channel: Channel;
}

export interface PrintFailure {
  orderCode: string;
  reason: string;
}

export interface CollectedLabels {
  /** Vận đơn tải RIÊNG từng đơn — tệp GỐC của sàn. */
  single: Map<string, Buffer>;
  /** PDF gộp nhiều đơn của sàn, đặt ở vị trí đơn đầu tiên của phần gộp. */
  combinedByFirst: Map<string, Buffer>;
  /** Id các đơn nằm trong một phần gộp. */
  inCombined: Set<string>;
  /** Nguyên các tệp gộp sàn trả — để chép vào kho vận đơn đã in. */
  combinedParts: { orderIds: string[]; pdf: Buffer }[];
  failed: PrintFailure[];
}

export interface CollectDeps {
  adapterFor: (channel: Channel) => FulfillmentAdapter | null;
  /** Ghi mã vận đơn / mã kiện adapter khám phá được trong lúc lấy phiếu. */
  saveDiscovered: (orderId: string, d: { trackingCode?: string | null; packageId?: string | null }) => Promise<void>;
}

const DEFAULT_DEPS: CollectDeps = {
  adapterFor: (channel) => getFulfillmentAdapter(channel.channelName),
  saveDiscovered: async (orderId, d) => {
    await prisma.order.update({
      where: { id: orderId },
      data: {
        ...(d.trackingCode ? { trackingCode: d.trackingCode } : {}),
        ...(d.packageId ? { platformPackageId: d.packageId } : {}),
      },
    });
  },
};

/**
 * `combined`: cho sàn trả MỘT tệp cho nhiều đơn (Shopee 50 đơn / lượt) thay vì tải từng đơn —
 * nhanh hơn ~10 lần. Chỉ bật khi không in kèm phiếu xuất hàng.
 *
 * Mã vận đơn khám phá được ghi vào database VÀ gán thẳng lên `orders` (phiếu xuất hàng dựng
 * ngay sau đó cần mã mới).
 */
export async function collectLabels<T extends CollectOrder>(
  orders: T[],
  opts: { combined: boolean; /** Đơn phải tải riêng dù xin tệp gộp (sẽ chèn chú thích). */ singleIds?: ReadonlySet<string> },
  deps: CollectDeps = DEFAULT_DEPS
): Promise<CollectedLabels> {
  const out: CollectedLabels = {
    single: new Map(),
    combinedByFirst: new Map(),
    inCombined: new Set(),
    combinedParts: [],
    failed: [],
  };
  const byId = new Map(orders.map((o) => [o.id, o]));
  const groups = new Map<string, T[]>();
  for (const o of orders) {
    if (o.shippingStatus !== ShippingStatus.PROCESSED && o.shippingStatus !== ShippingStatus.SHIPPING) {
      out.failed.push({
        orderCode: o.orderCode,
        reason:
          o.shippingStatus === ShippingStatus.PENDING
            ? "Chưa chuẩn bị hàng — sàn chưa cấp vận đơn"
            : "Đơn không ở trạng thái in được vận đơn",
      });
      continue;
    }
    groups.set(o.channelId, [...(groups.get(o.channelId) ?? []), o]);
  }
  await Promise.all(
    [...groups.values()].map(async (list) => {
      const channel = list[0].channel;
      const adapter = deps.adapterFor(channel);
      if (!adapter) return; // offline: không có vận đơn sàn, chỉ phiếu nhặt
      try {
        const r = await adapter.fetchLabels(channel, list.map(toFulfillRef), { combined: opts.combined, singleIds: opts.singleIds });
        for (const [id, pdf] of r.pdfs) out.single.set(id, pdf);
        for (const part of r.combined ?? []) {
          if (part.orderIds.length === 0) continue;
          out.combinedByFirst.set(part.orderIds[0], part.pdf);
          out.combinedParts.push(part);
          for (const id of part.orderIds) out.inCombined.add(id);
        }
        for (const f of r.failed) out.failed.push({ orderCode: f.orderCode, reason: f.reason });
        for (const [id, d] of r.discovered) {
          await deps.saveDiscovered(id, d);
          const o = byId.get(id);
          if (o && d.trackingCode) o.trackingCode = d.trackingCode;
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Không lấy được vận đơn từ sàn";
        for (const o of list) out.failed.push({ orderCode: o.orderCode, reason });
      }
    })
  );
  return out;
}
