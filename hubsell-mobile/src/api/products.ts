import { api } from "./client";
import type { GiftCostCheck, ProductGroupDto, ProductGroupSavePayload, ProductGroupSaveResult } from "../types/api";

/**
 * SẢN PHẨM KHO THEO MẪU (11/12/2026) — cùng các đường máy chủ với hộp "Sửa sản phẩm" ở Tổng kho trên web.
 * Danh sách + nhập / xuất tồn nằm ở api/inventory.ts; tệp này lo phần SỬA: giá bán, giá vốn, tên, phân loại, mã SKU.
 */

/** Cả mẫu chứa SKU `productId` (sản phẩm đơn = một dòng). Mẫu trên 500 phân loại máy chủ từ chối, kèm lý do. */
export function fetchProductGroup(productId: string) {
  return api<ProductGroupDto>(`/api/products/${encodeURIComponent(productId)}/group`);
}

/**
 * Lưu trọn gói một lần sửa mẫu, MỘT giao dịch ở máy chủ. Cửa quyền: chủ shop hoặc lá "warehouse.products";
 * gửi giá vốn mà không có quyền tài chính → 403. Lỗi nghiệp vụ (trùng mã, trùng phân loại…) về kèm câu đích danh.
 */
export function saveProductGroup(productId: string, body: ProductGroupSavePayload) {
  return api<ProductGroupSaveResult>(`/api/products/${encodeURIComponent(productId)}/group`, {
    method: "PUT",
    body,
  });
}

/**
 * Xóa hẳn MỘT phân loại — chỉ chủ shop, và chỉ khi nó chưa dính vào đâu (chưa có đơn, chưa nối SKU sàn, tồn = 0).
 * Đã dính thì 409 kèm lý do.
 */
export function deleteProduct(productId: string) {
  return api<{ ok: true; id: string; skuCode: string }>(`/api/products/${encodeURIComponent(productId)}`, {
    method: "DELETE",
  });
}

/** Chỉ đọc: các mã này đang là quà tặng mà nhập giá vốn `costPrice` thì bao nhiêu đơn có giá vốn quà vượt doanh thu. */
export function checkGiftCost(productIds: string[], costPrice: number) {
  return api<GiftCostCheck>("/api/finance/cost-prices/gift-check", {
    method: "POST",
    body: { sku_ids: productIds, cost_price: costPrice },
  });
}
