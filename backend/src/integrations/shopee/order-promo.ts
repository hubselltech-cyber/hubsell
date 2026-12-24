// ============================================================
// DÒNG ĐƠN MUA TRONG ĐỢT FLASH SALE CỦA SHOP (24/12/2026)
// docs/FLASH-SALE-TU-DONG-KHAO-SAT.md mục 7.9
//
// Sàn KHÔNG có lệnh báo kết quả theo đợt Flash Sale, nhưng ghi mã đợt lên từng dòng đơn:
// get_order_detail › item_list[].promotion_list[] có loại RIÊNG "in_shop_flash_sale" với
// promotion_id = flash_sale_id của đợt (đo trên đơn thật của gian nhà 24/12/2026). Loại "flash_sale" /
// "brand_flash_sale" là Flash Sale của SÀN — không lấy.
//
// Không dùng cặp promotion_type / promotion_id kiểu cũ: nó chỉ ghi MỘT khuyến mãi theo thứ tự ưu tiên mà
// flash_sale đứng cuối, và không tách được Flash Sale của Shop với của sàn.
//
// Hàm thuần, không gọi sàn, không đọc database.
// ============================================================

import { shopeeLineExternalId } from "../order-line-keys";
import type { ShopeeOrderDetail, ShopeeOrderItem } from "./client";

const SHOP_FLASH_SALE = "in_shop_flash_sale";

/** Mã đợt Flash Sale của Shop trên một dòng item_list; null = dòng không mua trong đợt nào của shop. */
export function shopFlashSaleIdOf(it: Pick<ShopeeOrderItem, "promotion_list">): string | null {
  const hit = (it.promotion_list ?? []).find((p) => p.promotion_type === SHOP_FLASH_SALE && p.promotion_id);
  return hit ? String(hit.promotion_id) : null;
}

export interface FlashSaleLine {
  activityId: string;
  externalId: string;
  quantity: number;
  unitPrice: number;
}

/**
 * Các dòng của một đơn mua trong đợt Flash Sale của Shop, gộp theo (đợt, lá, đơn giá). Tách khỏi
 * aggregateShopeeItems vì ở đó cùng một lá bị gộp làm một dòng: khách mua vượt giới hạn mua của đợt thì
 * sàn chia hai dòng (một giá khuyến mãi, một giá thường) — chỉ dòng giá khuyến mãi mới thuộc đợt.
 */
export function shopeeFlashSaleLines(order: Pick<ShopeeOrderDetail, "item_list">): FlashSaleLine[] {
  const agg = new Map<string, FlashSaleLine>();
  for (const it of order.item_list ?? []) {
    const activityId = shopFlashSaleIdOf(it);
    const externalId = shopeeLineExternalId(it.item_id, it.model_id);
    if (!activityId || !externalId) continue;
    const unitPrice = Number(it.model_discounted_price ?? it.model_original_price ?? 0) || 0;
    const quantity = it.model_quantity_purchased ?? 1;
    const key = `${activityId}|${externalId}|${unitPrice}`;
    const ex = agg.get(key);
    if (ex) ex.quantity += quantity;
    else agg.set(key, { activityId, externalId, quantity, unitPrice });
  }
  return [...agg.values()];
}
