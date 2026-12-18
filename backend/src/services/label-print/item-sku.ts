// ============================================================
// SKU CẤP SẢN PHẨM cho bảng sản phẩm trên vận đơn (18/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.51).
//
// Dòng đơn chỉ giữ SKU của phân loại; SKU cấp sản phẩm (Shopee item_sku) nằm ở danh mục sàn đã kéo về
// (ChannelProduct.itemSku). Tra theo (gian, id phía sàn của dòng đơn) — MỘT câu cho cả lượt in, đi chỉ mục
// [channelId, externalId], không gọi sàn. Chỉ gọi khi có mẫu bật cột "SKU sản phẩm".
// Lỗi đọc → map rỗng: dòng in SKU phân loại như trước, lượt in không hỏng.
// ============================================================

import { prisma } from "../../lib/prisma";

export interface ItemSkuOrder {
  id: string;
  channelId: string;
  items: { externalId?: string | null }[];
}

/** id đơn → (externalId của dòng → SKU sản phẩm). Dòng không tra ra thì không có trong map. */
export async function itemSkuForOrders(orders: ItemSkuOrder[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  const idsByChannel = new Map<string, Set<string>>();
  for (const o of orders) {
    for (const it of o.items) {
      if (!it.externalId) continue;
      const set = idsByChannel.get(o.channelId) ?? new Set<string>();
      set.add(it.externalId);
      idsByChannel.set(o.channelId, set);
    }
  }
  if (idsByChannel.size === 0) return out;
  try {
    const rows = await prisma.channelProduct.findMany({
      where: {
        itemSku: { not: null },
        OR: [...idsByChannel].map(([channelId, ids]) => ({ channelId, externalId: { in: [...ids] } })),
      },
      select: { channelId: true, externalId: true, itemSku: true, status: true },
    });
    // Một phân loại có thể còn dòng cũ đã gỡ (người bán đổi SKU) → dòng ĐANG BÁN thắng.
    const byKey = new Map<string, { sku: string; active: boolean }>();
    for (const r of rows) {
      const sku = r.itemSku?.trim();
      if (!sku || !r.externalId) continue;
      const key = `${r.channelId}|${r.externalId}`;
      const active = r.status === "ACTIVE";
      const prev = byKey.get(key);
      if (!prev || (active && !prev.active)) byKey.set(key, { sku, active });
    }
    for (const o of orders) {
      const mine = new Map<string, string>();
      for (const it of o.items) {
        const hit = it.externalId ? byKey.get(`${o.channelId}|${it.externalId}`) : undefined;
        if (hit && it.externalId) mine.set(it.externalId, hit.sku);
      }
      if (mine.size > 0) out.set(o.id, mine);
    }
  } catch (err) {
    console.error("[label-print] LỖI tra SKU sản phẩm từ danh mục — in SKU phân loại:", err);
  }
  return out;
}
