// ============================================================
// ĐƠN TRẢ TIỀN KHI NHẬN HÀNG (COD) + GIỜ SÀN THU TIỀN — Shopee (27/12/2026)
//
// Vì sao: ô "Chưa thanh toán" của Shopee (get_income_overview.pending_amount) chỉ gồm đơn sàn ĐÃ CẦM
// tiền người mua. Đơn COD còn trên đường chưa nằm trong đó nên cột "Tiền đang giao" thiếu
// (docs/CASH-FLOW-DESIGN.md mục "Số Shopee THIẾU đơn trả tiền khi nhận hàng đang trên đường").
//
// Hai dữ kiện về sẵn trong get_order_detail mà luồng ghi đơn đang gọi — KHÔNG thêm lượt gọi sàn:
//   · cod      — boolean, trường mặc định của đơn;
//   · pay_time — giây Unix; đơn COD chỉ có sau khi giao xong và hãng thu được tiền.
// Hàm THUẦN, cùng khuôn lib/pre-order.ts: sàn không trả trường thì không đụng cột.
// ============================================================

export interface CodPaymentFields {
  isCod?: boolean;
  paidAt?: Date;
}

/** Các cột đang lưu trên đơn (null = chưa đọc lại từ sàn kể từ khi có cột). */
export interface StoredCodPayment {
  isCod: boolean | null;
  paidAt: Date | null;
}

/** Shopee get_order_detail → hai cột của đơn. pay_time 0 / thiếu = sàn chưa thu tiền. */
export function shopeeCodPaymentFields(order: { cod?: boolean | null; pay_time?: number | null }): CodPaymentFields {
  const out: CodPaymentFields = {};
  if (typeof order.cod === "boolean") out.isCod = order.cod;
  const sec = order.pay_time;
  if (typeof sec === "number" && Number.isFinite(sec) && sec > 0) out.paidAt = new Date(sec * 1000);
  return out;
}

/**
 * Chỉ các cột sàn báo KHÁC giá trị đang lưu (always = ghi đủ mọi cột sàn có trả). Mốc thu tiền không
 * bao giờ bị xóa ở đây: sàn không trả pay_time thì giữ nguyên.
 */
export function codPaymentChanges(existing: StoredCodPayment, next: CodPaymentFields, always = false): CodPaymentFields {
  const out: CodPaymentFields = {};
  if (next.isCod !== undefined && (always || existing.isCod !== next.isCod)) out.isCod = next.isCod;
  if (next.paidAt && (always || existing.paidAt?.getTime() !== next.paidAt.getTime())) out.paidAt = next.paidAt;
  return out;
}

/**
 * Đơn COD tạo quá ngần này ngày thì không còn tính là "đang trên đường". 60 ngày là mặc định TỰ CHỌN
 * (chưa có số đo thời gian đi đường): rộng hơn hẳn một chuyến giao + giao lại, đủ hẹp để một đơn kẹt
 * trạng thái không nằm trong tổng mãi và câu tính chỉ chạm vài mảnh tháng gần nhất của sổ.
 */
export const COD_IN_TRANSIT_MAX_AGE_DAYS = 60;

/**
 * Công tắc tắt gấp câu tính "tiền COD đang trên đường" lúc đồng bộ: SHOPEE_COD_TRANSIT=0 (đặt ở cả web
 * lẫn worker — cả hai đều chạy syncShopeePendingIncome). Tắt thì hai cột trên gian giữ số cũ.
 */
export function codInTransitEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SHOPEE_COD_TRANSIT !== "0";
}
