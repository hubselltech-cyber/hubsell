// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — LỚP NÓI CHUYỆN VỚI SÀN
//
// Bộ chạy (run.ts) chỉ biết giao diện FlashSaleDriver; mỗi sàn một bản. Hiện có Shopee (đã gọi thật
// cả đọc lẫn ghi trên gian nhà 21–22/12/2026). Mọi tham số đi bằng ID sàn của sản phẩm / lá.
// Test thay bằng bản giả để chạy trọn lượt mà không gọi sàn.
// ============================================================

import { ChannelName, type Channel } from "@prisma/client";
import { getItemBaseInfo, getModelList, shopeeSellerStock } from "../../integrations/shopee/client";
import {
  addFlashSaleItems,
  createFlashSale,
  deleteFlashSale,
  deleteFlashSaleItems,
  disableFlashSale,
  getFlashSaleTimeSlots,
  type FlashSaleItemInput,
} from "../../integrations/shopee/flash-sale-api";
import { parseShopeeExternalId } from "../../integrations/shopee/inventory-sync";
import { getValidShopeeAccessToken } from "../../integrations/shopee/service";
import type { SlotLike } from "./rules";

export interface SessionLeafInput {
  externalId: string;
  price: number;
  stock: number;
}

export interface SessionProductInput {
  itemId: string;
  purchaseLimit: number;
  leaves: SessionLeafInput[];
}

export interface LeafStock {
  /** Tổng tồn người bán trên sàn (gồm phần giữ); null = sàn không trả số. */
  sellerStock: number | null;
  /** Phần sàn đang giữ cho khuyến mãi. */
  reserved: number;
}

export interface FlashSaleDriver {
  /** Khung giờ sàn mở trong khoảng (giây). */
  slots(channel: Channel, fromSec: number, toSec: number): Promise<SlotLike[]>;
  /** Tạo đợt ở một khung + thêm sản phẩm. Trả mã đợt phía sàn và các LÁ sàn từ chối kèm lý do. */
  create(channel: Channel, timeslotId: string, products: SessionProductInput[]): Promise<{ platformId: string; failed: { externalId: string; reason: string }[] }>;
  /** Xóa một đợt chưa chạy. Đợt không còn trên sàn thì coi như xong. */
  cancel(channel: Channel, platformId: string): Promise<void>;
  /** Dừng một đợt ĐANG chạy (sàn không cho xóa đợt đang chạy). Đợt không còn trên sàn thì coi như xong. */
  stop(channel: Channel, platformId: string): Promise<void>;
  /** Gỡ vài sản phẩm khỏi một đợt chưa chạy. */
  removeProducts(channel: Channel, platformId: string, itemIds: string[]): Promise<void>;
  /** Đọc tồn + phần sàn đang giữ của các lá (theo ID sàn). Lá sàn không trả thì vắng trong kết quả. */
  readStock(channel: Channel, externalIds: string[]): Promise<Map<string, LeafStock>>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Giãn nhịp giữa hai lệnh đọc trong cùng một gian. */
const PACE_MS = 250;
const BASE_INFO_BATCH = 50;

/** Sàn báo khung này đã có đợt (khách tự tạo trên Kênh người bán) → không phải lỗi, chỉ bỏ khung. */
export function isSlotTaken(err: unknown): boolean {
  return /shop_flash_sale_already_exist/i.test(err instanceof Error ? err.message : String(err));
}

/** Đợt không còn trên sàn (đã xóa tay / đã hết) — với lệnh hủy thì coi như đã xong. */
export function isSessionGone(err: unknown): boolean {
  return /shop_flash_sale_not_exist|shop_flash_sale_is_not_enabled_or_upcoming/i.test(err instanceof Error ? err.message : String(err));
}

export const shopeeFlashSaleDriver: FlashSaleDriver = {
  async slots(channel, fromSec, toSec) {
    const auth = await getValidShopeeAccessToken(channel);
    const list = await getFlashSaleTimeSlots(auth, fromSec, toSec);
    return list.map((s) => ({
      timeslotId: String(s.timeslot_id),
      startAt: new Date(s.start_time * 1000),
      endAt: new Date(s.end_time * 1000),
    }));
  },

  async create(channel, timeslotId, products) {
    const auth = await getValidShopeeAccessToken(channel);
    const items: FlashSaleItemInput[] = [];
    for (const p of products) {
      const models = p.leaves
        .map((l) => ({ ids: parseShopeeExternalId(l.externalId), l }))
        .filter((x): x is { ids: { itemId: number; modelId?: number }; l: SessionLeafInput } => x.ids !== null)
        .map(({ ids, l }) => ({ modelId: ids.modelId, price: l.price, stock: l.stock }));
      if (models.length > 0) items.push({ itemId: Number(p.itemId), purchaseLimit: p.purchaseLimit, models });
    }
    const id = await createFlashSale(auth, Number(timeslotId));
    try {
      const failed = await addFlashSaleItems(auth, id, items);
      return {
        platformId: String(id),
        failed: failed.map((f) => ({ externalId: f.modelId ? `${f.itemId}-${f.modelId}` : String(f.itemId), reason: f.reason })),
      };
    } catch (err) {
      // Đợt đã tạo mà không thêm được gì → dọn đợt rỗng, không để lại rác trên gian của khách.
      await deleteFlashSale(auth, id).catch((e) =>
        console.warn(`[Flash-sale] Không xóa được đợt rỗng ${id} của gian ${channel.id}: ${(e as Error).message?.slice(0, 200)}`)
      );
      throw err;
    }
  },

  async cancel(channel, platformId) {
    const auth = await getValidShopeeAccessToken(channel);
    try {
      await deleteFlashSale(auth, Number(platformId));
    } catch (err) {
      if (!isSessionGone(err)) throw err;
    }
  },

  async stop(channel, platformId) {
    const auth = await getValidShopeeAccessToken(channel);
    try {
      await disableFlashSale(auth, Number(platformId));
    } catch (err) {
      if (!isSessionGone(err)) throw err;
    }
  },

  async removeProducts(channel, platformId, itemIds) {
    const auth = await getValidShopeeAccessToken(channel);
    try {
      await deleteFlashSaleItems(auth, Number(platformId), itemIds.map(Number));
    } catch (err) {
      if (!isSessionGone(err)) throw err;
    }
  },

  async readStock(channel, externalIds) {
    const out = new Map<string, LeafStock>();
    const itemLevel = new Set<number>();
    const modelLevel = new Map<number, Set<number>>();
    for (const ext of externalIds) {
      const ids = parseShopeeExternalId(ext);
      if (!ids) continue;
      if (ids.modelId) modelLevel.set(ids.itemId, (modelLevel.get(ids.itemId) ?? new Set()).add(ids.modelId));
      else itemLevel.add(ids.itemId);
    }
    if (itemLevel.size === 0 && modelLevel.size === 0) return out;
    const auth = await getValidShopeeAccessToken(channel);
    const singles = [...itemLevel];
    for (let i = 0; i < singles.length; i += BASE_INFO_BATCH) {
      if (i > 0) await sleep(PACE_MS);
      const infos = await getItemBaseInfo(auth.accessToken, auth.shopId, singles.slice(i, i + BASE_INFO_BATCH));
      for (const info of infos) {
        out.set(String(info.item_id), {
          sellerStock: shopeeSellerStock(info.stock_info_v2),
          reserved: Number(info.stock_info_v2?.summary_info?.total_reserved_stock ?? 0) || 0,
        });
      }
    }
    let first = singles.length === 0;
    for (const [itemId, wanted] of modelLevel) {
      if (!first) await sleep(PACE_MS);
      first = false;
      const models = await getModelList(auth.accessToken, auth.shopId, itemId);
      for (const m of models) {
        if (!wanted.has(m.model_id)) continue;
        out.set(`${itemId}-${m.model_id}`, {
          sellerStock: shopeeSellerStock(m.stock_info_v2),
          reserved: Number(m.stock_info_v2?.summary_info?.total_reserved_stock ?? 0) || 0,
        });
      }
    }
    return out;
  },
};

export function driverFor(platform: ChannelName): FlashSaleDriver | null {
  return platform === ChannelName.SHOPEE ? shopeeFlashSaleDriver : null;
}
