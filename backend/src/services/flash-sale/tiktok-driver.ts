// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — BẢN TIKTOK CỦA LỚP NÓI CHUYỆN VỚI SÀN (giao diện ở driver.ts)
//
// Khác Shopee (rules.ts › PLATFORM_TRAITS.TIKTOK): shop tự đặt giờ nên không có lệnh hỏi khung; sàn không
// giữ tồn cho đợt shop tự tạo nên không có lệnh đọc phần giữ; đợt sắp chạy và đang chạy đều dừng bằng
// cùng một lệnh Deactivate. Lệnh sàn ở integrations/tiktok/promotion-api.ts — theo tài liệu, CHƯA gọi
// thật lệnh ghi trên gian thật.
// ============================================================

import type { Channel } from "@prisma/client";
import {
  addActivityProducts,
  createFlashSaleActivity,
  deactivateActivity,
  isPromotionBusinessError,
  promotionErrorText,
  removeActivityProducts,
  type ActivityProductInput,
  type PromotionAuth,
} from "../../integrations/tiktok/promotion-api";
import { getValidAccessToken } from "../../integrations/tiktok/service";
import type { FlashSaleDriver, SessionProductInput } from "./driver";

async function authOf(channel: Channel): Promise<PromotionAuth> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  return { accessToken, shopCipher, shopId: channel.externalShopId ?? channel.id };
}

/** ID lá TikTok trong Hubsell = "productId-skuId" (marketplace/adapters/tiktok-adapter.ts). */
function toActivityProducts(products: SessionProductInput[]): ActivityProductInput[] {
  return products
    .map((p) => ({
      productId: p.itemId,
      perUserLimit: p.purchaseLimit,
      skus: p.leaves
        .filter((l) => l.externalId.startsWith(`${p.itemId}-`))
        .map((l) => ({ skuId: l.externalId.slice(p.itemId.length + 1), price: l.price, quantity: l.stock })),
    }))
    .filter((p) => p.skus.length > 0);
}

/** Câu lỗi mang lý do đã dịch cho khách, giữ mã của sàn để còn phân loại được. */
const readable = (err: unknown) => (isPromotionBusinessError(err) ? new Error(promotionErrorText(err), { cause: err }) : err);

export const tiktokFlashSaleDriver: FlashSaleDriver = {
  async create(channel, session, products) {
    const auth = await authOf(channel);
    let id: string;
    try {
      id = await createFlashSaleActivity(auth, { name: session.name, startAt: session.startAt, endAt: session.endAt });
    } catch (err) {
      throw readable(err);
    }
    try {
      const failed = await addActivityProducts(auth, id, toActivityProducts(products));
      return { platformId: id, failed: failed.map((f) => ({ externalId: f.productId, reason: f.reason })) };
    } catch (err) {
      // Đợt đã tạo mà chưa thêm xong sản phẩm → dừng đợt dở, không để lại rác trên gian của khách.
      await deactivateActivity(auth, id).catch((e) =>
        console.warn(`[Flash-sale] Không dừng được đợt dở ${id} của gian ${channel.id}: ${(e as Error).message?.slice(0, 200)}`)
      );
      throw err;
    }
  },

  async cancel(channel, platformId) {
    await deactivateActivity(await authOf(channel), platformId);
  },

  async stop(channel, platformId) {
    await deactivateActivity(await authOf(channel), platformId);
  },

  async removeProducts(channel, platformId, itemIds) {
    await removeActivityProducts(await authOf(channel), platformId, itemIds);
  },

  errorKind(err) {
    const source = err instanceof Error && err.cause !== undefined ? err.cause : err;
    return isPromotionBusinessError(source) ? "business" : "transient";
  },
};
