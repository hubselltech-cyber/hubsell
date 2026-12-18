// ============================================================
// HÀNG ĐẶT TRƯỚC + HẠN GỬI — bản hiển thị của web (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9).
// CHÉP TAY từ backend/src/lib/pre-order.ts (cùng luật màu + cùng chữ) và giống hệt
// hubsell-mobile/src/lib/pre-order.ts — sửa một nơi phải sửa cả ba.
//
// Cờ "đặt trước" và hạn gửi là dữ kiện SÀN đóng trên đơn, máy chủ đã lưu sẵn (Order.isPreOrder,
// Order.shipByAt, OrderItem.isPreOrder) — web chỉ đọc, không tự suy.
// ============================================================

/** Đơn còn trong tay shop — chỉ các trạng thái này mới hiện hạn gửi. */
export const SHIP_BY_OPEN_STATUSES = ["PENDING", "PROCESSED"] as const;

/** Còn dưới ngần này thì tô vàng (24 giờ — mặc định tự chọn, chưa có số đo làm căn cứ). */
export const SHIP_BY_SOON_MS = 24 * 60 * 60 * 1000;

export type ShipByLevel = "late" | "soon" | "ok";

export interface ShipByState {
  level: ShipByLevel;
  /** Số mili giây còn lại; âm = đã quá hạn. */
  leftMs: number;
}

/** Trạng thái hạn gửi của một đơn; null = không hiện (không có hạn hoặc đơn đã rời tay shop). */
export function shipByState(
  o: { shipByAt?: Date | string | null; shippingStatus: string },
  now: Date = new Date()
): ShipByState | null {
  if (!o.shipByAt) return null;
  if (!(SHIP_BY_OPEN_STATUSES as readonly string[]).includes(o.shippingStatus)) return null;
  const at = o.shipByAt instanceof Date ? o.shipByAt : new Date(o.shipByAt);
  if (Number.isNaN(at.getTime())) return null;
  const leftMs = at.getTime() - now.getTime();
  return { level: leftMs < 0 ? "late" : leftMs <= SHIP_BY_SOON_MS ? "soon" : "ok", leftMs };
}

/** "còn 12 ngày" / "còn 5 giờ" / "còn 20 phút" / "quá hạn 3 giờ" — chữ đi sau ngày hạn. */
export function shipByLeftText(leftMs: number): string {
  const abs = Math.abs(leftMs);
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const amount =
    abs >= DAY ? `${Math.floor(abs / DAY)} ngày` : abs >= HOUR ? `${Math.floor(abs / HOUR)} giờ` : `${Math.max(1, Math.floor(abs / 60000))} phút`;
  return leftMs < 0 ? `quá hạn ${amount}` : `còn ${amount}`;
}

/**
 * Ô lọc "Mọi loại đơn" của màn Đơn hàng — MỘT ô cho cả hai kiểu phân loại (anh Trung 18/12/2026: "cho
 * luôn vào bộ lọc Mọi loại đơn, đỡ phải chia nhiều ra"): theo số dòng hàng (đơn 1 / nhiều sản phẩm) và
 * theo hàng đặt trước. Mỗi lần chọn một mục; máy chủ vẫn nhận hai tham số riêng (orderType, preOrder).
 */
export type OrderKindFilter = "" | "single" | "multi" | "preorder" | "normal";

export const ORDER_KIND_OPTIONS: { value: OrderKindFilter; label: string }[] = [
  { value: "", label: "Mọi loại đơn" },
  { value: "single", label: "Đơn 1 sản phẩm" },
  { value: "multi", label: "Đơn nhiều sản phẩm" },
  { value: "preorder", label: "Hàng đặt trước" },
  { value: "normal", label: "Hàng thường" },
];

export function isOrderKindFilter(v: unknown): v is OrderKindFilter {
  return ORDER_KIND_OPTIONS.some((o) => o.value === v);
}

/** Mục đang chọn → tham số của GET /api/orders (và pick-summary). */
export function orderKindParams(kind: OrderKindFilter): { orderType?: "single" | "multi"; preOrder?: "yes" | "no" } {
  if (kind === "single" || kind === "multi") return { orderType: kind };
  if (kind === "preorder") return { preOrder: "yes" };
  if (kind === "normal") return { preOrder: "no" };
  return {};
}
