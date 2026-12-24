// ============================================================
// PHẦN SÀN GIỮ CHO FLASH SALE → "ĐANG GIỮ" CỦA TỔNG KHO (23/12/2026)
// docs/FLASH-SALE-TU-DONG-KHAO-SAT.md mục 6.2 (thử ghi thật 22/12) + 7.5 (TikTok) + 7.6 (số âm)
//
// Hai con số, MỘT cửa ghi:
//   ChannelProduct.channelReservedStock  phần sàn đang giữ của một phân loại — số SÀN trả
//   Product.promoHoldQuantity            Σ phần giữ của các phân loại đã nối vào SKU kho, ở gian có
//                                        Channel.reservedStockCounted — số DẪN XUẤT
// Ai đọc được phần giữ từ sàn (lượt chạy Flash Sale, đối soát tồn 6 giờ) đều ghi qua
// writeChannelReserved; hàm này tính lại số dẫn xuất rồi xếp việc đẩy tồn cho SKU đổi số — các gian
// khác nhận bể chung mới, gian đang giữ nhận bể chung + phần nó giữ (inventory-push › channelPushValue).
//
// Mỗi hàm một câu lệnh theo lô (không vòng lặp từng dòng).
// ============================================================

import { prisma } from "../../lib/prisma";
import { enqueueStockPush } from "../../integrations/inventory-push";

const CHUNK = 1000;

/**
 * Tính lại Product.promoHoldQuantity cho các SKU kho này từ các phân loại sàn đã nối. Chỉ ghi dòng ĐỔI
 * số; SKU đổi số được xếp việc đẩy tồn. Trả id các SKU đã đổi.
 */
export async function recomputePromoHold(productIds: string[], source: string): Promise<string[]> {
  const ids = [...new Set(productIds)].filter(Boolean);
  const changed: string[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE "Product" p
         SET "promoHoldQuantity" = s.total
        FROM (
          SELECT ids.id,
                 COALESCE(SUM(cp."channelReservedStock") FILTER (
                   WHERE c."reservedStockCounted" AND c."status" = 'ACTIVE' AND cp."status" = 'ACTIVE'
                 ), 0)::int AS total
            FROM unnest(${part}::text[]) AS ids(id)
            LEFT JOIN "ChannelProduct" cp ON cp."productId" = ids.id AND cp."channelReservedStock" > 0
            LEFT JOIN "Channel" c ON c."id" = cp."channelId"
           GROUP BY ids.id
        ) s
       WHERE p."id" = s.id AND p."promoHoldQuantity" <> s.total
      RETURNING p."id"`;
    changed.push(...rows.map((r) => r.id));
  }
  if (changed.length > 0) await enqueueStockPush(changed, { source });
  return changed;
}

/**
 * Ghi phần sàn đang giữ của một loạt phân loại (theo id dòng ChannelProduct). Chỉ ghi dòng đổi số, rồi
 * tính lại SKU kho liên quan. Trả số dòng đổi.
 */
export async function writeChannelReserved(
  updates: { channelProductId: string; reserved: number }[],
  source: string
): Promise<number> {
  let changed = 0;
  const productIds = new Set<string>();
  for (let i = 0; i < updates.length; i += CHUNK) {
    const part = updates.slice(i, i + CHUNK).map((u) => ({ id: u.channelProductId, reserved: Math.max(0, Math.floor(u.reserved)) }));
    const rows = await prisma.$queryRaw<{ productId: string | null }[]>`
      UPDATE "ChannelProduct" cp
         SET "channelReservedStock" = u.reserved
        FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS u("id" text, "reserved" int)
       WHERE cp."id" = u."id" AND cp."channelReservedStock" <> u.reserved
      RETURNING cp."productId"`;
    changed += rows.length;
    for (const r of rows) if (r.productId) productIds.add(r.productId);
  }
  if (productIds.size > 0) await recomputePromoHold([...productIds], source);
  return changed;
}

/**
 * Soát lại số dẫn xuất của MỘT gian + chủ shop: SKU kho đang nối với phân loại có phần giữ của gian, và
 * SKU của chủ shop đang mang số giữ (vừa gỡ nối / gỡ phân loại thì số phải về 0). Lượt chạy Flash Sale
 * gọi mỗi lần → nối / gỡ nối giữa chừng tự về đúng trong một lượt, không cần móc vào mọi đường nối kho.
 */
export async function healPromoHold(ownerId: string, channelId: string, source: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT cp."productId" AS id FROM "ChannelProduct" cp
     WHERE cp."channelId" = ${channelId} AND cp."channelReservedStock" > 0 AND cp."productId" IS NOT NULL
    UNION
    SELECT p."id" FROM "Product" p WHERE p."userId" = ${ownerId} AND p."promoHoldQuantity" > 0`;
  return recomputePromoHold(rows.map((r) => r.id), source);
}

/**
 * Bật / tắt việc tính phần giữ của một gian vào "Đang giữ" (đi cùng công tắc Flash Sale tự động của
 * gian), rồi tính lại mọi SKU kho liên quan.
 */
export async function setReservedCounted(ownerId: string, channelId: string, counted: boolean, source: string): Promise<void> {
  const r = await prisma.channel.updateMany({ where: { id: channelId, reservedStockCounted: !counted }, data: { reservedStockCounted: counted } });
  if (r.count === 0) return;
  await healPromoHold(ownerId, channelId, source);
  // Gian vừa đổi luật thì chính các phân loại đang có phần giữ của nó cũng phải nhận số gửi mới
  // (bể chung ↔ bể chung + phần giữ), kể cả khi số của SKU kho không đổi.
  const own = await prisma.channelProduct.findMany({
    where: { channelId, channelReservedStock: { gt: 0 }, productId: { not: null } },
    select: { productId: true },
    distinct: ["productId"],
  });
  if (own.length > 0) await enqueueStockPush(own.map((o) => o.productId!), { source, channelIds: [channelId] });
}
