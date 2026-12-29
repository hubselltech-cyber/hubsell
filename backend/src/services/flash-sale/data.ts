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
import { platformTraits, type DiscountMode, type LeafInput, type PlatformTraits, type ProductInput, type StockMode } from "./rules";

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
  /** Cách đặt số lượng: số cái, hoặc % của số còn bán được (rules.ts › StockMode). */
  stockMode: StockMode;
  promoStock: number;
  allowLoss: boolean;
  /** Ghi đè riêng từng phân loại — `promoStock` ở đây luôn là SỐ CÁI. */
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
  originalPrice: true,
  imageUrl: true,
  channelStock: true,
  channelReservedStock: true,
  costPrice: true,
  productId: true,
  stockSyncEnabled: true,
  product: { select: { costPrice: true, quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true } },
} as const;

const itemOf = (externalId: string) => externalId.split("-")[0];

/**
 * RÀO GIẢM CHỒNG. Lúc một đợt Flash Sale đang chạy, giá "đang bán" sàn trả chính là giá Flash Sale (đo
 * 24/12/2026: 75.000 → 67.500 trong khung) — lượt đồng bộ sản phẩm chạy đúng lúc đó sẽ ghi giá Flash Sale
 * vào ChannelProduct.price, và nó nằm đó tới lượt đồng bộ kế. Chiến dịch nối khung (00–02 rồi 02–09 cùng
 * sản phẩm) hoặc chiến dịch lặp lại hôm sau mà lấy giá đó làm mốc thì giảm chồng lên giá đã giảm.
 * Cách chặn: xem các đợt Hubsell ĐÃ ĐƯA LÊN SÀN và đã bắt đầu trong 26 giờ qua của gian; phân loại nào có
 * giá đang lưu đúng bằng giá Flash Sale của đợt gần nhất thì lấy lại giá đang bán đã ghi trong đợt đó.
 * Chạy thử không có đợt nào trên sàn nên câu đọc trả rỗng. Có trần: 14 đợt (ngày sale 12 khung + dư), mỗi
 * đợt tối đa một chiến dịch sản phẩm — hai con số là SỐ TỰ CHỌN.
 * Ca không phân biệt được: người bán tự đặt giá bán đúng bằng giá Flash Sale hôm trước → Hubsell vẫn lấy
 * giá cũ làm mốc cho tới khi giá đổi.
 */
const GUARD_WINDOW_MS = 26 * 60 * 60 * 1000;
const GUARD_SESSIONS = 14;

export interface RecentPromo {
  listPrice: number;
  promoPrice: number;
}

/** Giá đang bán + giá Flash Sale của từng phân loại ở đợt GẦN NHẤT đã lên sàn và đã bắt đầu (id lá → giá). */
export async function recentPromoPrices(channelId: string, now: Date): Promise<Map<string, RecentPromo>> {
  const sessions = await prisma.flashSaleSession.findMany({
    where: { channelId, platformId: { not: null }, startAt: { lte: now }, endAt: { gt: new Date(now.getTime() - GUARD_WINDOW_MS) } },
    orderBy: { startAt: "desc" },
    take: GUARD_SESSIONS,
    select: { payload: true },
  });
  const out = new Map<string, RecentPromo>();
  for (const s of sessions) {
    const products = (s.payload as { products?: { leaves?: { externalId?: string; listPrice?: number; promoPrice?: number; state?: string }[] }[] } | null)?.products ?? [];
    for (const p of products) {
      for (const l of p.leaves ?? []) {
        if (!l.externalId || l.state !== "ok" || out.has(l.externalId)) continue;
        out.set(l.externalId, { listPrice: Number(l.listPrice) || 0, promoPrice: Number(l.promoPrice) || 0 });
      }
    }
  }
  return out;
}

/** Giá đang bán dùng làm mốc: giá đang lưu, trừ khi nó chính là giá Flash Sale của đợt Hubsell vừa chạy. Hàm thuần. */
export function unpollutedListPrice(stored: number, recent: RecentPromo | undefined): number {
  if (!recent || !(recent.listPrice > stored)) return stored;
  return Math.round(recent.promoPrice) === Math.round(stored) ? recent.listPrice : stored;
}

/** Chuỗi lưu ở database / gửi từ màn hình → cách đặt số lượng; lạ hoặc thiếu = số cái. */
export const stockModeOf = (raw: unknown): StockMode => (raw === "PERCENT" ? "PERCENT" : "COUNT");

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
    stockMode: stockModeOf(r.stockMode),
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
 * Giá: giá đang bán (qua rào giảm chồng — recentPromoPrices) + giá gốc nếu lượt đồng bộ đã ghi.
 * Một chiến dịch có trần số sản phẩm nên đây là MỘT câu đọc lá + một câu đọc đợt gần đây, không cần chia lô.
 */
export async function loadProducts(channel: Pick<Channel, "id" | "userId" | "stockSyncEnabled">, drafts: ProductDraft[], now: Date = new Date()): Promise<LoadedProduct[]> {
  const items = drafts.filter((d) => ITEM_ID_RE.test(d.itemId));
  if (items.length === 0) return [];
  const [cps, safetyDefault, recent] = await Promise.all([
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
    recentPromoPrices(channel.id, now),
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
        listPrice: unpollutedListPrice(Number(cp.price), recent.get(cp.externalId!)),
        originalPrice: cp.originalPrice === null ? null : Number(cp.originalPrice),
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
      stockMode: d.stockMode,
      promoStock: d.promoStock,
      allowLoss: d.allowLoss,
      leaves: (byItem.get(d.itemId) ?? []).map((l) => (own.has(l.externalId) ? { ...l, override: own.get(l.externalId)! } : l)),
    };
  });
}
