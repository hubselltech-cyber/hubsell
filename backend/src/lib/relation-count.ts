// ============================================================
// ĐẾM DÒNG CON THEO DANH SÁCH DÒNG CHA — thay cho `_count` quan hệ của Prisma (23/12/2026)
//
// CẤM viết `_count: { select: { <quan hệ>: true } }` trong select / include, và cấm
// `orderBy: { <quan hệ>: { _count } }`. Prisma dịch cả hai thành
//   LEFT JOIN (SELECT <khóa ngoại>, COUNT(*) FROM <bảng con> WHERE 1=1 GROUP BY <khóa ngoại>)
// tức gom CẢ bảng con của MỌI shop rồi mới ghép với vài dòng cha đang cần. Bảng con lớn theo số
// khách nên câu chậm dần theo cả hệ thống, không theo shop đang gọi:
//   · 28/10/2026: danh sách gian (đếm Order + ChannelProduct) 3–10 s/lượt, góp phần cạn Disk IO
//     → services/channel-counts.ts.
//   · 23/12/2026: màn "Sửa sản phẩm" (đếm ChannelProduct cho 13 SKU) trung bình 1,3 s, có lượt
//     46 s vì quét ~466 nghìn dòng / 29 nghìn trang; khách đứng ở vòng xoay
//     (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.13).
//
// Cách đúng: đếm trên bảng con với `WHERE <khóa ngoại> IN (các id cha đang cần)` — đi chỉ mục
// của khóa ngoại, chi phí theo số dòng của đúng các cha đó. Các hàm dưới đây làm việc ấy cho
// những cặp cha–con đang dùng; cặp mới thì thêm hàm ở đây (kiểm khóa ngoại CÓ chỉ mục, hoặc
// kèm thêm cột chủ shop có chỉ mục). Rào: lib/__tests__/no-relation-count.test.ts.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/** Kết quả một câu groupBy đếm theo khóa → Map khóa → số dòng (khóa null bị bỏ). */
function toCountMap<K extends string>(
  rows: ({ _count: { _all: number } } & Record<K, string | null>)[],
  key: K
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const id = r[key];
    if (id !== null) out.set(id, r._count._all);
  }
  return out;
}

/**
 * Số SKU sàn (ChannelProduct) đang nối vào từng sản phẩm kho. Đi chỉ mục ChannelProduct(productId).
 * Sản phẩm không có dòng nào thì vắng khỏi Map — đọc bằng `.get(id) ?? 0`.
 */
export async function countChannelProductsByProduct(productIds: string[]): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.channelProduct.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds } },
    _count: { _all: true },
  });
  return toCountMap(rows, "productId");
}

/**
 * Số dòng ChannelProduct của từng gian, có thể kèm điều kiện lọc. Đi chỉ mục ChannelProduct(channelId).
 * Gian không có dòng nào thì vắng khỏi Map.
 */
export async function countChannelProductsByChannel(
  channelIds: string[],
  extra: Prisma.ChannelProductWhereInput = {}
): Promise<Map<string, number>> {
  if (channelIds.length === 0) return new Map();
  const rows = await prisma.channelProduct.groupBy({
    by: ["channelId"],
    where: { ...extra, channelId: { in: channelIds } },
    _count: { _all: true },
  });
  return toCountMap(rows, "channelId");
}

/** Số dòng đơn (OrderItem) của từng sản phẩm kho. Đi chỉ mục một phần OrderItem(productId) WHERE productId IS NOT NULL. */
export async function countOrderItemsByProduct(productIds: string[]): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds } },
    _count: { _all: true },
  });
  return toCountMap(rows, "productId");
}

/**
 * Số phiếu hàng mẫu KOC của từng sản phẩm kho. Bảng phiếu KHÔNG có chỉ mục theo productId nên phải kèm
 * chủ shop để đi chỉ mục (ownerId, status, postDeadlineAt) — chỉ đọc phiếu của một shop.
 */
export async function countKocSamplesByProduct(ownerId: string, productIds: string[]): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.kocSampleShipment.groupBy({
    by: ["productId"],
    where: { ownerId, productId: { in: productIds } },
    _count: { _all: true },
  });
  return toCountMap(rows, "productId");
}

/**
 * Số nhân viên + số sản phẩm kho của từng chủ shop — cho bảng khách ở HQ (mỗi trang vài chục chủ shop).
 * Đi chỉ mục User(ownerId, staffUsername) và Product(userId, …). Chủ shop nào cũng có mặt trong Map (0 nếu trống).
 */
export async function countStaffAndProductsByOwner(
  ownerIds: string[]
): Promise<Map<string, { staff: number; products: number }>> {
  const out = new Map(ownerIds.map((id) => [id, { staff: 0, products: 0 }]));
  if (ownerIds.length === 0) return out;
  // Lần lượt, không Promise.all: mỗi câu một kết nối, web chỉ có vài kết nối dùng chung với khách.
  const staff = await prisma.user.groupBy({ by: ["ownerId"], where: { ownerId: { in: ownerIds } }, _count: { _all: true } });
  const products = await prisma.product.groupBy({ by: ["userId"], where: { userId: { in: ownerIds } }, _count: { _all: true } });
  for (const [id, n] of toCountMap(staff, "ownerId")) out.get(id)!.staff = n;
  for (const [id, n] of toCountMap(products, "userId")) out.get(id)!.products = n;
  return out;
}

/** Số gian (mọi trạng thái) của từng chủ shop. Đi chỉ mục Channel(userId). Chủ shop không có gian thì vắng khỏi Map. */
export async function countChannelsByOwner(ownerIds: string[]): Promise<Map<string, number>> {
  if (ownerIds.length === 0) return new Map();
  const rows = await prisma.channel.groupBy({ by: ["userId"], where: { userId: { in: ownerIds } }, _count: { _all: true } });
  return toCountMap(rows, "userId");
}

/**
 * Số sản phẩm của từng chiến dịch Flash Sale. Đi chỉ mục duy nhất
 * flash_sale_campaign_products(campaignId, itemId). Chiến dịch chưa có sản phẩm thì vắng khỏi Map.
 */
export async function countProductsByCampaign(campaignIds: string[]): Promise<Map<string, number>> {
  if (campaignIds.length === 0) return new Map();
  const rows = await prisma.flashSaleCampaignProduct.groupBy({
    by: ["campaignId"],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  });
  return toCountMap(rows, "campaignId");
}
