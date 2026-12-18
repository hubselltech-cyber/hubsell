// ============================================================
// HÀNG ĐẶT TRƯỚC + HẠN GỬI — luật thuần (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9)
//
// Nguyên tắc (theo mô hình cây, docs/MO-HINH-CAY-SAN-PHAM-SAN.md):
//   · Dấu đặt trước là SỰ KIỆN CỦA ĐƠN lúc đặt, sàn đóng sẵn trên gói đơn. KHÔNG suy từ danh mục:
//     cờ ở lá là trạng thái hiện tại (đo prod 18/12: 159 đơn cũ của chính các SKU đang bật đặt trước
//     là đơn thường).
//   · Lưu đúng tầng sàn đóng dấu: TikTok đóng ở DÒNG HÀNG (line_items[].sku_type), đơn "đặt trước" =
//     có ít nhất một dòng; Shopee đóng ở ĐƠN (days_to_ship), không gán xuống dòng.
//   · Hạn gửi lấy THẲNG mốc sàn trả, không tự cộng (đo: Shopee 5 ngày → hạn = giờ đặt + 6 ngày).
//   · Sàn không trả trường nào thì KHÔNG đụng cột đó (undefined) — không xóa dữ kiện đã có bằng rỗng.
//
// Bản hiển thị (nhãn, màu hạn) chép tay sang frontend/src/lib/pre-order.ts và
// hubsell-mobile/src/lib/pre-order.ts — sửa luật màu phải sửa cả ba.
// ============================================================

/**
 * Shopee VN: hàng thường chuẩn bị 2 ngày, hàng đặt trước 5–15 ngày (banhang.shopee.vn bài 2254 / 3590,
 * đọc 18/12/2026). Luật không cho giá trị 3–4, nên mốc 5 tách hai nhóm không chồng nhau. Đo prod
 * 18/12: 39 / 39 kiện is_pre_order = true có days_to_ship 5 / 7 / 10; 600 / 600 đơn thường = 2.
 */
export const SHOPEE_PRE_ORDER_MIN_DAYS = 5;

/** Giá trị TikTok ghi trên dòng hàng đặt trước (đo prod 18/12: 193 / 193 đơn; đơn thường "NORMAL"). */
export const TIKTOK_PRE_ORDER_SKU_TYPE = "PRE_ORDER";

/** `undefined` = sàn không trả → giữ nguyên giá trị đang lưu. */
export interface PreOrderFields {
  shipByAt?: Date;
  prepDays?: number;
  isPreOrder?: boolean;
}

/** Giây Unix dương → Date; 0 / âm / không phải số = sàn chưa tính hạn. */
function unixToDate(sec: unknown): Date | undefined {
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000) : undefined;
}

/** Shopee get_order_detail: days_to_ship + ship_by_date là trường mặc định của đơn. */
export function shopeePreOrderFields(order: { days_to_ship?: number | null; ship_by_date?: number | null }): PreOrderFields {
  const out: PreOrderFields = {};
  const days = order.days_to_ship;
  if (typeof days === "number" && Number.isInteger(days) && days >= 0) {
    out.prepDays = days;
    out.isPreOrder = days >= SHOPEE_PRE_ORDER_MIN_DAYS;
  }
  const shipBy = unixToDate(order.ship_by_date);
  if (shipBy) out.shipByAt = shipBy;
  return out;
}

/** Dòng hàng TikTok có phải hàng đặt trước không. */
export function isTiktokPreOrderLine(li: { sku_type?: string | null }): boolean {
  return li.sku_type === TIKTOK_PRE_ORDER_SKU_TYPE;
}

/** Trạng thái TikTok "đã chuẩn bị, chờ hãng tới lấy" — từ đây hạn của shop là hạn bàn giao. */
export const TIKTOK_AWAITING_COLLECTION = "AWAITING_COLLECTION";

/**
 * TikTok: đơn đặt trước = có dòng PRE_ORDER. Đơn không kèm dòng hàng nào thì chưa biết → không đụng cờ.
 *
 * Hạn gửi = hạn của BƯỚC KẾ TIẾP shop phải làm:
 *   · chưa chuẩn bị (AWAITING_SHIPMENT…): rts_sla_time — hạn bấm chuẩn bị hàng (đo prod 18/12: giờ đặt +
 *     ngày chuẩn bị + 2 ở đơn đặt trước, + 0 / 1 ngày ở đơn thường);
 *   · đã chuẩn bị, chờ lấy (AWAITING_COLLECTION): collection_due_time — hạn kiện phải sang Đang giao, quá
 *     là sàn hủy (tài liệu TikTok; đo prod: đơn thường = giờ đặt + 4 ngày). Không đổi sang mốc này thì
 *     đơn đã chuẩn bị xong vẫn báo "quá hạn" theo hạn chuẩn bị đã qua. Thiếu mốc này thì dùng rts_sla_time.
 */
export function tiktokPreOrderFields(
  order: {
    rts_sla_time?: number | null;
    collection_due_time?: number | null;
    line_items?: { sku_type?: string | null }[] | null;
  },
  status?: string | null
): PreOrderFields {
  const out: PreOrderFields = {};
  const lines = order.line_items ?? [];
  if (lines.length > 0) out.isPreOrder = lines.some(isTiktokPreOrderLine);
  const shipBy =
    (status === TIKTOK_AWAITING_COLLECTION ? unixToDate(order.collection_due_time) : undefined) ??
    unixToDate(order.rts_sla_time);
  if (shipBy) out.shipByAt = shipBy;
  return out;
}

/** Giá trị đang lưu của đơn — đủ để biết cột nào phải ghi lại. */
export interface StoredPreOrder {
  shipByAt: Date | null;
  prepDays: number | null;
  isPreOrder: boolean;
}

/** Chỉ các cột sàn báo KHÁC giá trị đang lưu (always = ghi đủ mọi cột sàn có trả). */
export function preOrderChanges(existing: StoredPreOrder, next: PreOrderFields, always = false): PreOrderFields {
  const out: PreOrderFields = {};
  if (next.shipByAt && (always || existing.shipByAt?.getTime() !== next.shipByAt.getTime())) out.shipByAt = next.shipByAt;
  if (next.prepDays !== undefined && (always || existing.prepDays !== next.prepDays)) out.prepDays = next.prepDays;
  if (next.isPreOrder !== undefined && (always || existing.isPreOrder !== next.isPreOrder)) out.isPreOrder = next.isPreOrder;
  return out;
}

// ---------- Hiển thị "Hạn gửi" ----------

/** Đơn còn trong tay shop — chỉ các trạng thái này mới hiện hạn gửi. */
export const SHIP_BY_OPEN_STATUSES = ["PENDING", "PROCESSED"] as const;

/**
 * Còn dưới ngần này thì tô vàng. 24 giờ là mặc định TỰ CHỌN (chưa có số đo nào làm căn cứ): đủ một
 * ngày làm việc để shop kịp đóng và giao cho hãng.
 */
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
