import { api } from "./client";
import type {
  PosCancelRefund,
  PosContext,
  PosCustomer,
  PosDaySummary,
  PosGroupsPage,
  PosProduct,
  PosSale,
  PosSaleDetail,
  PosSaleInput,
  PosSalesPage,
} from "../types/pos";

// ───────── Bán tại quầy trên app — lát A: chỉ ĐỌC (03/12/2026) ─────────
// Cửa quyền máy chủ: lá "warehouse.pos". Người bán chỉ nhận hóa đơn + tổng kết CỦA MÌNH, chủ shop nhận cả
// quầy — máy chủ quyết (services/pos-sale.ts → cashierScope), app không lọc lại. Luật hiển thị: lib/pos-sales.ts.

/** Gian quầy, tên người bán, việc người này được làm (`can`), đầu phiếu thanh toán. */
export function fetchPosContext() {
  return api<PosContext>("/api/pos/context");
}

/**
 * Chủ shop bật gian quầy "Cửa hàng" (04/12/2026, màn chọn của khách mới). Shop CHƯA có gian nào cần gian này để
 * Tổng kho mở khóa (các đường kho đang gác "có gian"). Gọi lại nhiều lần vẫn một gian; nhân viên gọi → 403.
 */
export function enablePos() {
  return api<{ channel: { id: string } }>("/api/pos/enable", { method: "POST" });
}

/** Tổng kết HÔM NAY (ngày theo giờ Việt Nam, máy chủ cắt). */
export function fetchPosSummary() {
  return api<PosDaySummary>("/api/pos/sales/summary");
}

/**
 * Lịch sử hóa đơn, mới nhất trước, 30 dòng mỗi lượt, tải tiếp bằng con trỏ `nextCursor` (không đếm tổng).
 * `code` = tìm theo mã hóa đơn; đang tìm thì người gọi bỏ `today` để tìm trên mọi ngày.
 */
export function fetchPosSales(params: { cursor?: string | null; code?: string; today?: boolean } = {}) {
  const q = new URLSearchParams();
  if (params.cursor) q.set("cursor", params.cursor);
  if (params.code) q.set("code", params.code);
  if (params.today) q.set("day", "today");
  const qs = q.toString();
  return api<PosSalesPage>(`/api/pos/sales${qs ? `?${qs}` : ""}`);
}

/** Một hóa đơn kèm dòng hàng + các phiếu trả hàng của nó. */
export function fetchPosSale(orderId: string) {
  return api<PosSaleDetail>(`/api/pos/sales/${encodeURIComponent(orderId)}`);
}

// ───────── Lát B1 (03/12/2026): LẬP HÓA ĐƠN ─────────
// Luật giỏ + tiền: lib/pos-cart.ts (chép luật của web). Máy chủ tính lại tất cả và từ chối khi lệch — mã lỗi nằm
// ở `ApiError.body.code`, đọc qua lib/pos-sell.ts → saleFailureOf.

/** Danh sách MẪU hàng bán được, 40 mẫu mỗi lượt; `q` tìm theo tên / mã SKU / mã vạch. */
export function fetchPosGroups(params: { q: string; offset: number }) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.offset) qs.set("offset", String(params.offset));
  const tail = qs.toString();
  return api<PosGroupsPage>(`/api/pos/products${tail ? `?${tail}` : ""}`);
}

/** Các phân loại của một mẫu. */
export function fetchPosVariants(key: string) {
  return api<{ products: PosProduct[]; truncated: boolean }>(
    `/api/pos/products/variants?key=${encodeURIComponent(key)}`
  );
}

/** Tra ĐÚNG một mã (mã vạch / mã SKU). `inactive` = số món khớp mã nhưng đang tắt bán. */
export function lookupPosCode(code: string) {
  return api<{ matches: PosProduct[]; inactive: number }>(`/api/pos/products/lookup?code=${encodeURIComponent(code)}`);
}

/** Lập hóa đơn. `replayed` = máy chủ nhận ra khóa giỏ này đã lập rồi và trả lại hóa đơn cũ. */
export function createPosSale(input: PosSaleInput) {
  return api<{ sale: PosSale; replayed: boolean }>("/api/pos/sales", { method: "POST", body: input });
}

// ───────── Lát B2 (03/12/2026): khách + bán nợ, hủy hóa đơn ─────────

/** Tìm khách theo tên / số điện thoại; `q` rỗng = khách vừa giao dịch gần đây. Tối đa 12 dòng. */
export function searchPosCustomers(q: string) {
  return api<{ customers: PosCustomer[] }>(`/api/pos/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`);
}

/** Thêm nhanh một khách tại quầy. Trùng số điện thoại → 409 `PHONE_EXISTS` kèm khách đã có. */
export function createPosCustomer(input: { name: string; phone: string | null }) {
  return api<{ customer: PosCustomer }>("/api/pos/customers", { method: "POST", body: input });
}

/**
 * Hủy một hóa đơn: hàng cộng lại tồn, nợ của hóa đơn bị xóa. `refunded` = tiền phải trả lại khách; null khi hóa
 * đơn đã hủy từ trước (`alreadyCancelled`). Ai được hủy do máy chủ quyết (`cancelDenied` ở bản chi tiết).
 */
export function cancelPosSale(orderId: string, reason: string) {
  return api<{ sale: PosSale; alreadyCancelled: boolean; refunded: PosCancelRefund | null }>(
    `/api/pos/sales/${encodeURIComponent(orderId)}/cancel`,
    { method: "POST", body: { reason } }
  );
}
