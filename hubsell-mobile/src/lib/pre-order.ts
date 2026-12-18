// ============================================================
// HÀNG ĐẶT TRƯỚC + HẠN GỬI — bản hiển thị của app (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9).
// CHÉP TAY từ backend/src/lib/pre-order.ts (cùng luật màu + cùng chữ) và giống hệt
// frontend/src/lib/pre-order.ts — sửa một nơi phải sửa cả ba.
//
// Cờ "đặt trước" và hạn gửi là dữ kiện SÀN đóng trên đơn, máy chủ đã lưu sẵn (Order.isPreOrder,
// Order.shipByAt, OrderItem.isPreOrder) — app chỉ đọc, không tự suy.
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

const pad = (n: number) => String(n).padStart(2, "0");

/** "26/12" khi còn xa; kèm giờ "26/12 23:59" khi còn dưới một ngày hoặc đã quá hạn. */
export function shipByLabel(at: Date, level: ShipByLevel): string {
  const day = `${pad(at.getDate())}/${pad(at.getMonth() + 1)}`;
  return level === "ok" ? day : `${day} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * Dòng chữ hạn gửi của đơn ĐẶT TRƯỚC ("Hạn gửi 26/12 · còn 8 ngày") + mức màu; null = không hiện
 * (đơn thường, đơn đã rời tay shop, đơn chưa có hạn).
 */
export function preOrderShipBy(
  o: { isPreOrder?: boolean; shipByAt?: string | null; shippingStatus: string },
  now: Date = new Date()
): { text: string; level: ShipByLevel } | null {
  if (!o.isPreOrder || !o.shipByAt) return null;
  const state = shipByState(o, now);
  if (!state) return null;
  return { text: `Hạn gửi ${shipByLabel(new Date(o.shipByAt), state.level)} · ${shipByLeftText(state.leftMs)}`, level: state.level };
}

/** Mục lọc "Loại đơn" trong bảng Bộ lọc của màn Đơn hàng → tham số preOrder của GET /api/orders. */
export type PreOrderFilter = "" | "yes" | "no";
export const PRE_ORDER_FILTERS: { key: PreOrderFilter; label: string }[] = [
  { key: "", label: "Mọi loại đơn" },
  { key: "yes", label: "Hàng đặt trước" },
  { key: "no", label: "Hàng thường" },
];
