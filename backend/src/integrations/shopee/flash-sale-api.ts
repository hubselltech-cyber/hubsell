// ============================================================
// SHOPEE — MÔ-ĐUN ShopFlashSale (Flash Sale của Shop), /api/v2/shop_flash_sale/*
//
// Tài liệu từng lệnh đọc 21/12/2026; đã GỌI THẬT trên gian nhà: lệnh đọc 21–22/12, lệnh ghi (tạo đợt,
// thêm phân loại, xóa đợt) 22/12 — docs/FLASH-SALE-TU-DONG-KHAO-SAT.md mục 2, 6.2, 7.2–7.4.
// Lệnh đọc là GET, lệnh ghi là POST. Loại app được gọi gồm "ERP System" (app chính của Hubsell) nên
// dùng chung cấu hình + token của app chính, không cần app riêng.
//
// Điều đã đo, mã phụ thuộc vào:
//   · khung giờ do SÀN định, mã khung GIỐNG NHAU giữa các gian;
//   · mỗi đợt tối đa 10 sản phẩm (số phân loại không bị chặn);
//   · vừa tạo đợt xong, sàn cần vài giây mới nhận lệnh thêm phân loại (báo shop_flash_sale_not_exist)
//     → addFlashSaleItems tự chờ rồi thử lại.
// ============================================================

import { callMarketplace } from "../../services/marketplace-gateway";
import { callShopGet, callShopPost, type ShopeeEnvelope } from "./client";
import { getShopeeConfig, type ShopeeConfig } from "./config";

const PATH = {
  timeSlots: "/api/v2/shop_flash_sale/get_time_slot_id",
  create: "/api/v2/shop_flash_sale/create_shop_flash_sale",
  addItems: "/api/v2/shop_flash_sale/add_shop_flash_sale_items",
  update: "/api/v2/shop_flash_sale/update_shop_flash_sale",
  remove: "/api/v2/shop_flash_sale/delete_shop_flash_sale",
  removeItems: "/api/v2/shop_flash_sale/delete_shop_flash_sale_items",
} as const;

export interface ShopeeAuth {
  accessToken: string;
  shopId: string;
}

export interface ShopeeFlashSlot {
  timeslot_id: number;
  start_time: number;
  end_time: number;
}

interface SlotData extends ShopeeEnvelope {
  response?: ShopeeFlashSlot[] | { time_slot_list?: ShopeeFlashSlot[] };
}

/** Khung giờ sàn mở trong khoảng [from, to] (giây). Sàn chỉ trả khung tới khoảng 15 ngày tới (đo 21/12). */
export async function getFlashSaleTimeSlots(auth: ShopeeAuth, fromSec: number, toSec: number, cfg: ShopeeConfig = getShopeeConfig()): Promise<ShopeeFlashSlot[]> {
  const d = await gated(cfg, auth.shopId, PATH.timeSlots, () =>
    callShopGet<SlotData>(PATH.timeSlots, auth.accessToken, auth.shopId, [["start_time", fromSec], ["end_time", toSec]], "get_time_slot_id", cfg)
  );
  return Array.isArray(d.response) ? d.response : (d.response?.time_slot_list ?? []);
}

interface CreateData extends ShopeeEnvelope {
  response?: { flash_sale_id?: number; status?: number };
}

/** Tạo một đợt rỗng ở một khung giờ. Sàn báo shop_flash_sale_already_exist nếu khung đó đã có đợt. */
export async function createFlashSale(auth: ShopeeAuth, timeslotId: number, cfg: ShopeeConfig = getShopeeConfig()): Promise<number> {
  const d = await gated(cfg, auth.shopId, PATH.create, () =>
    callShopPost<CreateData>(PATH.create, auth.accessToken, auth.shopId, { timeslot_id: timeslotId }, "create_shop_flash_sale", cfg)
  );
  const id = d.response?.flash_sale_id;
  if (!id) throw new Error("Shopee create_shop_flash_sale không trả flash_sale_id");
  return id;
}

export interface FlashSaleItemInput {
  itemId: number;
  purchaseLimit: number;
  /** modelId 0 / bỏ trống = sản phẩm đơn không phân loại. */
  models: { modelId?: number; price: number; stock: number }[];
}

export interface FlashSaleFailedItem {
  itemId: number;
  modelId: number;
  reason: string;
}

interface AddData extends ShopeeEnvelope {
  response?: {
    failed_items?: { item_id?: number; model_id?: number; err_code?: number; err_msg?: string; unqualified_conditions?: { unqualified_code?: number; unqualified_msg?: string }[] }[];
  };
}

/**
 * MỌI lệnh của nhóm này đi qua CỔNG GỌI SÀN (services/marketplace-gateway.ts) với trần riêng
 * (config/marketplace-read.ts › "SHOPEE /api/v2/shop_flash_sale/"): cổng chặn trước khi vượt nhịp, và khi
 * sàn trả 429 thì chỉ nhóm lệnh này bị lùi — đồng bộ đơn và đẩy tồn (cùng app, cùng trần của sàn) không bị
 * kéo theo. Cổng ném GatewayDeferError = "chưa gọi được, quay lại sau"; nơi gọi coi là lỗi tạm.
 */
function gated<T>(cfg: ShopeeConfig, shopId: string, endpoint: string, fn: () => Promise<T>): Promise<T> {
  return callMarketplace({ platform: "SHOPEE", app: cfg.partnerId, shop: shopId, endpoint }, fn);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Chờ giữa các lần thử thêm phân loại khi sàn chưa thấy đợt vừa tạo. Đo 22/12/2026: gọi ngay thì sàn báo
 * shop_flash_sale_not_exist, chờ 10 giây thì được. Thử dày ở đầu vì đợt được tạo sát giờ chạy.
 * Đo lại 24/12/2026 (hai lần, mốc 10 và 5 phút trước giờ chạy): gọi NGAY sau khi tạo thì sàn nhận luôn,
 * không phải thử lại. Hai lần đo cho hai kết quả → giữ thang thử lại (lần đầu vẫn gọi ngay, không chờ).
 */
export const ADD_ITEMS_RETRY_WAITS_MS = [4_000, 6_000, 10_000, 15_000];

/**
 * Thêm sản phẩm + giá + tồn khuyến mãi vào một đợt. Trả các phân loại sàn TỪ CHỐI kèm lý do (phần còn
 * lại là đã vào đợt). Sản phẩm đơn gửi giá / tồn ở cấp sản phẩm, sản phẩm có phân loại gửi theo từng lá.
 */
export async function addFlashSaleItems(
  auth: ShopeeAuth,
  flashSaleId: number,
  items: FlashSaleItemInput[],
  cfg: ShopeeConfig = getShopeeConfig(),
  waits: number[] = ADD_ITEMS_RETRY_WAITS_MS
): Promise<FlashSaleFailedItem[]> {
  const body = {
    flash_sale_id: flashSaleId,
    items: items.map((it) => {
      const single = it.models.length === 1 && !it.models[0].modelId;
      return single
        ? { item_id: it.itemId, purchase_limit: it.purchaseLimit, item_input_promo_price: it.models[0].price, item_stock: it.models[0].stock }
        : {
            item_id: it.itemId,
            purchase_limit: it.purchaseLimit,
            models: it.models.map((m) => ({ model_id: m.modelId ?? 0, input_promo_price: m.price, stock: m.stock })),
          };
    }),
  };
  let lastErr: unknown;
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt > 0) await sleep(waits[attempt - 1]);
    try {
      const d = await gated(cfg, auth.shopId, PATH.addItems, () =>
        callShopPost<AddData>(PATH.addItems, auth.accessToken, auth.shopId, body, "add_shop_flash_sale_items", cfg)
      );
      return (d.response?.failed_items ?? []).map((f) => ({
        itemId: Number(f.item_id ?? 0),
        modelId: Number(f.model_id ?? 0),
        reason:
          (f.unqualified_conditions ?? []).map((u) => u.unqualified_msg).filter(Boolean).join("; ") ||
          f.err_msg ||
          (f.err_code ? `mã lỗi ${f.err_code}` : "sàn từ chối, không nêu lý do"),
      }));
    } catch (err) {
      lastErr = err;
      if (!/shop_flash_sale_not_exist/i.test((err as Error).message)) throw err;
    }
  }
  throw lastErr;
}

/**
 * TẮT một đợt (status 2). Dùng cho đợt ĐANG chạy: sàn không cho xóa đợt đang chạy nhưng cho tắt, 5 giây
 * sau phần giữ về 0 và giá về giá thường (đo 24/12/2026 trên gian nhà, khảo sát mục 7.8). Đợt đã tắt nằm
 * lại trên sàn tới hết khung. CHƯA đo bật lại (status 1) → không có hàm bật lại.
 */
export async function disableFlashSale(auth: ShopeeAuth, flashSaleId: number, cfg: ShopeeConfig = getShopeeConfig()): Promise<void> {
  await gated(cfg, auth.shopId, PATH.update, () =>
    callShopPost<ShopeeEnvelope>(PATH.update, auth.accessToken, auth.shopId, { flash_sale_id: flashSaleId, status: 2 }, "update_shop_flash_sale", cfg)
  );
}

/** Xóa cả đợt (chỉ đợt CHƯA chạy — sàn không cho xóa đợt đang chạy / đã hết). Sàn nhả phần giữ trong vài giây. */
export async function deleteFlashSale(auth: ShopeeAuth, flashSaleId: number, cfg: ShopeeConfig = getShopeeConfig()): Promise<void> {
  await gated(cfg, auth.shopId, PATH.remove, () =>
    callShopPost<ShopeeEnvelope>(PATH.remove, auth.accessToken, auth.shopId, { flash_sale_id: flashSaleId }, "delete_shop_flash_sale", cfg)
  );
}

/** Gỡ vài sản phẩm khỏi một đợt chưa chạy. */
export async function deleteFlashSaleItems(auth: ShopeeAuth, flashSaleId: number, itemIds: number[], cfg: ShopeeConfig = getShopeeConfig()): Promise<void> {
  if (itemIds.length === 0) return;
  await gated(cfg, auth.shopId, PATH.removeItems, () =>
    callShopPost<ShopeeEnvelope>(PATH.removeItems, auth.accessToken, auth.shopId, { flash_sale_id: flashSaleId, item_ids: itemIds }, "delete_shop_flash_sale_items", cfg)
  );
}
