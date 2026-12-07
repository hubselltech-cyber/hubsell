// ============================================================
// PHẠM VI "ĐI QUA CỔNG GỌI SÀN" CHO LỆNH TIKTOK — lát 1 của mục 5e
// (docs/CUNG-HOA-LOP-GOI-SAN.md mục 5f, anh Trung chốt 07/12/2026).
//
// Vì sao có tệp này: làn nhịp trong RAM (./rate-limit.ts) là MỘT làn đọc cho cả
// gian. Lượt quét nền đơn hoàn / yêu cầu hủy dính 429 thì hạ làn đó xuống đáy
// 0,2 lượt/giây, và việc webhook của gian ấy NGỦ chờ làn ngay trong 4 slot
// pg-boss — gian khác của cả ba sàn chờ theo (5 lần từ 26/10; 07/12 trễ 88 phút).
//
// Lệnh TikTok gọi BÊN TRONG phạm vi này không qua làn RAM nữa mà qua cổng chung
// (services/marketplace-gateway.ts): xin lượt ở Postgres, gọi ĐÚNG MỘT lần,
// sàn báo quá tải thì cổng lùi đúng khóa rồi ném GatewayDeferError cho nơi gọi
// xếp lại việc — không ngủ giữ slot.
//
// Phạm vi đi theo chuỗi async (AsyncLocalStorage) thay vì thêm tham số vào từng
// hàm gọi sàn: lát 2 chỉ cần bọc thêm lượt quét hoàn / hủy, tới khi gỡ hẳn làn
// RAM thì bỏ điều kiện — không phải sửa chữ ký hàm rồi sửa ngược lại.
// ============================================================

import { AsyncLocalStorage } from "async_hooks";

import type { GatewayDeps } from "../../services/marketplace-gateway";

export interface TiktokGatewayScope {
  /** Mã gian phía sàn (Channel.externalShopId) — khóa gian của cổng, trùng khóa đường đọc đơn mới. */
  shop: string;
  /**
   * shop_cipher của gian. callApi chỉ đi cổng khi lệnh mang ĐÚNG cipher này: phạm
   * vi theo chuỗi async có thể lọt sang việc nền khởi động từ bên trong (vd đẩy
   * tồn sang gian khác) — lệnh của gian khác thì về đường cũ, không xin nhầm khóa.
   */
  shopCipher: string;
  /** Chỉ cho test: thay kho trạng thái / đồng hồ của cổng. */
  gatewayDeps?: GatewayDeps;
}

const storage = new AsyncLocalStorage<TiktokGatewayScope>();

/** Chạy `fn` với mọi lệnh ĐỌC TikTok của đúng gian này đi qua cổng gọi sàn. */
export function runInTiktokGatewayScope<T>(scope: TiktokGatewayScope, fn: () => Promise<T>): Promise<T> {
  return storage.run(scope, fn);
}

export function currentTiktokGatewayScope(): TiktokGatewayScope | undefined {
  return storage.getStore();
}

/**
 * Công tắc theo gian cho việc webhook TikTok, đọc biến TIKTOK_WEBHOOK_GATEWAY_SHOPS
 * của tiến trình worker:
 *   · trống / off / 0 / false → mọi gian đi đường cũ (mặc định — lên mã không đổi gì);
 *   · all hoặc *              → mọi gian đi cổng;
 *   · danh sách mã gian phía sàn cách nhau dấu phẩy → chỉ các gian đó.
 * Đường lui: xóa biến (Render khởi động lại worker, khoảng 1–3 phút).
 */
export function tiktokWebhookViaGateway(shopId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.TIKTOK_WEBHOOK_GATEWAY_SHOPS ?? "").trim();
  if (!raw) return false;
  const low = raw.toLowerCase();
  if (low === "off" || low === "0" || low === "false") return false;
  if (low === "all" || raw === "*") return true;
  return raw
    .split(",")
    .map((s) => s.trim())
    .includes(shopId);
}
