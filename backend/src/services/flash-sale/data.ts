// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — NẠP DỮ LIỆU CHO PHÉP TÍNH
//
// Từ "bản nháp" sản phẩm của một chiến dịch (đã lưu, hoặc đang gõ dở trên màn hình) → đọc các phân loại
// ĐANG BÁN của chúng + tồn Tổng kho → đầu vào cho rules.ts. Worker và màn xem trước dùng CHUNG hàm này
// → số trên màn = số gửi sàn.
//
// Tra lá của một sản phẩm bằng ID sàn: ChannelProduct.externalId = "<item>" (sản phẩm đơn Shopee) hoặc
// "<item>-<lá>" — không khớp bằng chuỗi mã SKU (docs/MO-HINH-CAY-SAN-PHAM-SAN.md).
// ============================================================

import { ChannelName, type Channel, type FlashSaleChannel } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { effectiveSkuCost } from "../../lib/cost-price";
import { availableToPush, getSafetyStockDefault, stockSyncOn } from "../../integrations/inventory-push";
import { PLATFORM_FEE_RATE } from "../../marketplace/mockMarketplace";
import { platformTraits, type DiscountMode, type LeafInput, type PlatformTraits, type ProductInput } from "./rules";

/** Luật Flash Sale của sàn mà gian thuộc về (rules.ts › PLATFORM_TRAITS); null = sàn chưa chạy được tính năng. */
export function traitsOf(channel: Pick<Channel, "channelName">): PlatformTraits | null {
  return platformTraits(channel.channelName);
}

/**
 * Câu hiện cho khách ở sàn chưa bật được. Anh Trung 24/12/2026 (xem bản production): "cứ nói là Sắp ra mắt
 * là được rồi" — KHÔNG nêu lý do kỹ thuật cho khách. Lý do thật, để người làm biết:
 *   Lazada  chưa gọi thử lệnh tạo Flash Sale nào trên gian thật.
 */
export const PLATFORM_NOTE: Partial<Record<ChannelName, string>> = {
  [ChannelName.LAZADA]: "Sắp ra mắt",
};

/** Câu báo gian TikTok ủy quyền trước khi app có quyền khuyến mãi (integrations/tiktok/scopes.ts). */
export const REAUTH_NOTE = "Gian này kết nối với Hubsell trước khi TikTok cấp quyền tạo khuyến mãi. Kết nối lại gian (khoảng một phút, không mất đơn hay cài đặt) để dùng Flash Sale tự động.";

/** id sản phẩm sàn hợp lệ: chỉ chữ số (Shopee / TikTok / Lazada đều là số) — chặn ký tự lọt vào câu tra. */
export const ITEM_ID_RE = /^\d{3,24}$/;

/** Tỷ lệ phí dùng cho rào giá: số thật đã tính của gian → tỷ lệ tạm tính của gian → mặc định của sàn. */
export function feeRateOf(channel: Pick<Channel, "feeRate" | "channelName">, row: Pick<FlashSaleChannel, "feeRate"> | null): number {
  const real = Number(row?.feeRate ?? 0);
  if (real > 0) return real;
  const own = Number(channel.feeRate ?? 0);
  return own > 0 ? own : PLATFORM_FEE_RATE[channel.channelName];
}

const FEE_RATE_TTL_MS = 24 * 60 * 60 * 1000;
const FEE_WINDOW_DAYS = 30;
/** Dưới ngần này doanh thu đã quyết toán thì số quá mỏng để tin — giữ tỷ lệ tạm tính (số tự chọn). */
const FEE_MIN_REVENUE = 1_000_000;

/**
 * Tỷ lệ phí sàn THẬT của gian = Σ sàn khấu trừ / Σ doanh thu của các dòng đã quyết toán trong 30 ngày
 * (sổ dòng hàng, chỉ mục channelId + createdDate). Mỗi gian tính lại nhiều nhất một lần / ngày rồi lưu
 * vào dòng của gian — lượt chạy thường không đụng sổ.
 */
export async function refreshFeeRateIfStale(row: FlashSaleChannel, now = new Date()): Promise<FlashSaleChannel> {
  if (row.feeRateAt && now.getTime() - row.feeRateAt.getTime() < FEE_RATE_TTL_MS) return row;
  const since = new Date(now.getTime() - FEE_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [sum] = await prisma.$queryRaw<{ fee: number | null; rev: number | null }[]>`
    SELECT COALESCE(SUM("platformDeduction"), 0)::float8 AS fee, COALESCE(SUM("revenueGross"), 0)::float8 AS rev
      FROM "order_line_ledger"
     WHERE "channelId" = ${row.channelId} AND "createdDate" >= ${since}::date
       AND "isSettled" AND "countsAsRevenue"`;
  const rev = Number(sum?.rev ?? 0);
  const rate = rev >= FEE_MIN_REVENUE ? Math.min(0.6, Math.max(0, Number(sum?.fee ?? 0) / rev)) : null;
  return prisma.flashSaleChannel.update({
    where: { channelId: row.channelId },
    data: { feeRate: rate === null ? null : Math.round(rate * 10_000) / 10_000, feeRateAt: now },
  });
}

/** Một sản phẩm của chiến dịch ở dạng nháp: đúng các ô khách đặt (đã lưu hoặc đang gõ dở). */
export interface ProductDraft {
  itemId: string;
  discountMode: DiscountMode;
  discountValue: number;
  promoStock: number;
  allowLoss: boolean;
  leaves: { externalId: string; promoPrice: number | null; promoStock: number | null; excluded: boolean }[];
}

export interface LoadedLeaf extends LeafInput {
  channelProductId: string;
  productId: string | null;
}

export interface LoadedProduct extends ProductInput {
  leaves: LoadedLeaf[];
}

const LEAF_SELECT = {
  id: true,
  externalId: true,
  channelSku: true,
  productName: true,
  variantName: true,
  price: true,
  imageUrl: true,
  channelStock: true,
  channelReservedStock: true,
  costPrice: true,
  productId: true,
  stockSyncEnabled: true,
  product: { select: { costPrice: true, quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true } },
} as const;

const itemOf = (externalId: string) => externalId.split("-")[0];

/** Các sản phẩm đã lưu của một chiến dịch ở dạng nháp. */
export async function campaignDrafts(campaignId: string): Promise<ProductDraft[]> {
  const rows = await prisma.flashSaleCampaignProduct.findMany({
    where: { campaignId },
    include: { leaves: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    itemId: r.itemId,
    discountMode: r.discountMode === "AMOUNT" ? "AMOUNT" : "PERCENT",
    discountValue: r.discountValue,
    promoStock: r.promoStock,
    allowLoss: r.allowLoss,
    leaves: r.leaves.map((l) => ({ externalId: l.externalId, promoPrice: l.promoPrice === null ? null : Number(l.promoPrice), promoStock: l.promoStock, excluded: l.excluded })),
  }));
}

/**
 * Bản nháp sản phẩm → đầu vào phép tính: các phân loại ĐANG BÁN của từng sản phẩm và số còn bán được:
 *   · lá đã nối Tổng kho + đang bật đồng bộ tồn → bể chung của Tổng kho (đã trừ đơn đang giữ và phần các
 *     gian đang giữ cho Flash Sale), không vượt phần bán thường còn trên sàn;
 *   · lá chưa nối → tồn sàn trừ phần sàn đang giữ.
 * Một chiến dịch tối đa 10 sản phẩm nên đây là MỘT câu đọc, không cần chia lô.
 */
export async function loadProducts(channel: Pick<Channel, "id" | "userId" | "stockSyncEnabled">, drafts: ProductDraft[]): Promise<LoadedProduct[]> {
  const items = drafts.filter((d) => ITEM_ID_RE.test(d.itemId));
  if (items.length === 0) return [];
  const [cps, safetyDefault] = await Promise.all([
    prisma.channelProduct.findMany({
      where: {
        channelId: channel.id,
        status: "ACTIVE",
        OR: items.flatMap((d) => [{ externalId: d.itemId }, { externalId: { startsWith: `${d.itemId}-` } }]),
      },
      select: LEAF_SELECT,
      orderBy: { channelSku: "asc" },
    }),
    getSafetyStockDefault(channel.userId),
  ]);

  const byItem = new Map<string, LoadedLeaf[]>();
  const meta = new Map<string, { name: string; imageUrl: string | null }>();
  for (const cp of cps) {
    const item = itemOf(cp.externalId!);
    const onChannel = cp.channelStock === null ? null : Math.max(0, cp.channelStock - cp.channelReservedStock);
    const linked = Boolean(cp.productId && cp.product && stockSyncOn(cp, channel));
    const pool = linked ? availableToPush(cp.product!, safetyDefault) : 0;
    if (!meta.has(item)) meta.set(item, { name: cp.productName, imageUrl: cp.imageUrl });
    byItem.set(item, [
      ...(byItem.get(item) ?? []),
      {
        channelProductId: cp.id,
        productId: cp.productId,
        externalId: cp.externalId!,
        variantName: cp.variantName,
        channelSku: cp.channelSku,
        listPrice: Number(cp.price),
        cost: effectiveSkuCost(cp),
        available: linked ? (onChannel === null ? pool : Math.min(pool, onChannel)) : (onChannel ?? 0),
        linked,
      },
    ]);
  }

  return items.map((d) => {
    const own = new Map(d.leaves.map((l) => [l.externalId, l]));
    return {
      itemId: d.itemId,
      name: meta.get(d.itemId)?.name ?? `Sản phẩm ${d.itemId}`,
      imageUrl: meta.get(d.itemId)?.imageUrl ?? null,
      discountMode: d.discountMode,
      discountValue: d.discountValue,
      promoStock: d.promoStock,
      allowLoss: d.allowLoss,
      leaves: (byItem.get(d.itemId) ?? []).map((l) => (own.has(l.externalId) ? { ...l, override: own.get(l.externalId)! } : l)),
    };
  });
}
