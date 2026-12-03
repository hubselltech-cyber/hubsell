// ============================================================
// BÁN TẠI QUẦY — phần thuần: đọc giỏ hàng, tính tiền, mã hóa đơn
// (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18).
//
// Máy chủ KHÔNG tin tổng tiền trình duyệt gửi: mọi con số ở đây tính lại từ các dòng. Tiền là
// số nguyên đồng. Không làm tròn tự động (mục 15: làm tròn tự động làm sai công nợ) — khách bớt
// tiền lẻ thì thu ngân nhập vào ô Giảm giá.
// Tệp này không đụng database, không import gì ngoài node:crypto.
// ============================================================

import { randomInt } from "node:crypto";

/** Số dòng tối đa của một hóa đơn — giỏ lớn hơn là dấu hiệu dùng sai (nhập kho), không phải bán lẻ. */
export const POS_MAX_LINES = 200;
/** Số lượng tối đa một dòng. */
export const POS_MAX_QUANTITY = 100_000;
/** Trần tiền một hóa đơn và một đơn giá (đ) — Order.totalAmount / OrderItem.price là DECIMAL(12,2). */
export const POS_MAX_AMOUNT = 9_999_999_999;
export const POS_NOTE_MAX = 500;
export const POS_CANCEL_REASON_MAX = 200;

export interface PosLine {
  productId: string;
  quantity: number;
  /** Đơn giá thu ngân chốt cho dòng này (đ). */
  price: number;
  /** true = thu ngân sửa giá tay → máy chủ không so với giá niêm yết, chỉ ghi lại để chủ shop soát. */
  priceEdited: boolean;
}

export interface PosSaleInput {
  clientSaleId: string;
  lines: PosLine[];
  /** Giảm giá cả hóa đơn (đ). */
  discount: number;
  /** Tiền mặt khách ĐƯA (có thể nhiều hơn số cần trả — phần dư là tiền thừa). */
  cash: number;
  /** Tiền khách chuyển khoản — không có "tiền thừa" cho chuyển khoản nên không được vượt số cần trả. */
  transfer: number;
  /** Tổng trình duyệt đang hiển thị — lệch với số máy chủ tính thì từ chối, không âm thầm đổi tiền của khách. */
  expectedTotal: number;
  /** Thu ngân đã bấm "Vẫn bán" ở hộp cảnh báo sổ không đủ hàng. */
  allowOversell: boolean;
  note: string | null;
  /** Khách hàng đã chọn (customers.id); null = khách lẻ. Trả thiếu thì bắt buộc có khách (lát 2). */
  customerId: string | null;
  /** Số GHI NỢ trình duyệt đang hiện — lệch với số máy chủ tính thì từ chối, không âm thầm ghi nợ khác đi. */
  expectedDebt: number;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function wholeAmount(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > POS_MAX_AMOUNT) return null;
  return n;
}

/** Đọc body của POST /api/pos/sales. Chỉ kiểm HÌNH DẠNG và trần số; nghiệp vụ (giá, tồn) kiểm ở service. */
export function parsePosSale(body: unknown): Parsed<PosSaleInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const clientSaleId = typeof b.clientSaleId === "string" ? b.clientSaleId.trim() : "";
  // Trình duyệt sinh UUID; nhận rộng hơn một chút nhưng chặn chuỗi lạ / quá dài làm khóa.
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientSaleId)) {
    return { ok: false, error: "Thiếu mã chống trùng của hóa đơn. Tải lại trang rồi thử lại." };
  }
  if (!Array.isArray(b.lines) || b.lines.length === 0) {
    return { ok: false, error: "Hóa đơn chưa có sản phẩm nào." };
  }
  if (b.lines.length > POS_MAX_LINES) {
    return { ok: false, error: `Một hóa đơn tối đa ${POS_MAX_LINES} dòng. Tách thành nhiều hóa đơn.` };
  }
  const seen = new Set<string>();
  const lines: PosLine[] = [];
  for (const raw of b.lines as unknown[]) {
    const l = (raw ?? {}) as Record<string, unknown>;
    if (typeof l.productId !== "string" || !l.productId) {
      return { ok: false, error: "Có dòng thiếu mã sản phẩm." };
    }
    if (seen.has(l.productId)) {
      return { ok: false, error: "Một sản phẩm chỉ nằm trên một dòng — gộp số lượng lại." };
    }
    seen.add(l.productId);
    const quantity = l.quantity;
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > POS_MAX_QUANTITY) {
      return { ok: false, error: `Số lượng mỗi dòng phải là số nguyên từ 1 đến ${POS_MAX_QUANTITY.toLocaleString("vi-VN")}.` };
    }
    const price = wholeAmount(l.price);
    if (price === null) return { ok: false, error: "Đơn giá không hợp lệ." };
    lines.push({ productId: l.productId, quantity, price, priceEdited: l.priceEdited === true });
  }
  const discount = b.discount === undefined || b.discount === null ? 0 : wholeAmount(b.discount);
  if (discount === null) return { ok: false, error: "Giảm giá không hợp lệ." };
  const cash = b.cash === undefined || b.cash === null ? 0 : wholeAmount(b.cash);
  if (cash === null) return { ok: false, error: "Tiền khách đưa không hợp lệ." };
  const transfer = b.transfer === undefined || b.transfer === null ? 0 : wholeAmount(b.transfer);
  if (transfer === null) return { ok: false, error: "Tiền chuyển khoản không hợp lệ." };
  const expectedTotal = wholeAmount(b.expectedTotal);
  if (expectedTotal === null) return { ok: false, error: "Thiếu tổng tiền của hóa đơn." };
  if (b.note !== undefined && b.note !== null && typeof b.note !== "string") {
    return { ok: false, error: "Ghi chú phải là chữ." };
  }
  const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, POS_NOTE_MAX) : null;
  if (b.customerId !== undefined && b.customerId !== null && (typeof b.customerId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(b.customerId))) {
    return { ok: false, error: "Khách hàng không hợp lệ." };
  }
  const customerId = typeof b.customerId === "string" ? b.customerId : null;
  const expectedDebt = b.expectedDebt === undefined || b.expectedDebt === null ? 0 : wholeAmount(b.expectedDebt);
  if (expectedDebt === null) return { ok: false, error: "Số ghi nợ không hợp lệ." };
  return {
    ok: true,
    value: {
      clientSaleId,
      lines,
      discount,
      cash,
      transfer,
      expectedTotal,
      allowOversell: b.allowOversell === true,
      note,
      customerId,
      expectedDebt,
    },
  };
}

export interface PosTotals {
  /** Σ số lượng × đơn giá. */
  subtotal: number;
  discount: number;
  /** Khách cần trả. */
  total: number;
  totalQuantity: number;
}

/** Tính tiền hóa đơn. Giảm giá lớn hơn tiền hàng, hoặc tổng vượt trần cột → lỗi (không tự kẹp). */
export function computePosTotals(lines: readonly Pick<PosLine, "quantity" | "price">[], discount: number): Parsed<PosTotals> {
  let subtotal = 0;
  let totalQuantity = 0;
  for (const l of lines) {
    subtotal += l.quantity * l.price;
    totalQuantity += l.quantity;
  }
  if (subtotal > POS_MAX_AMOUNT) return { ok: false, error: "Tổng tiền hàng vượt mức một hóa đơn ghi được." };
  if (discount > subtotal) return { ok: false, error: "Giảm giá không được lớn hơn tổng tiền hàng." };
  return { ok: true, value: { subtotal, discount, total: subtotal - discount, totalQuantity } };
}

export interface PosSettlement {
  /** Phần tiền mặt tính vào hóa đơn (= cần trả − chuyển khoản). */
  cashApplied: number;
  transfer: number;
  /** Tiền thừa trả lại khách. */
  change: number;
  /** Phần ghi nợ (chỉ khác 0 khi hóa đơn có khách và khách trả thiếu). */
  debt: number;
}

/**
 * Khớp tiền khách trả với số cần trả. Chuyển khoản không được vượt số cần trả. Trả thiếu:
 *  · hóa đơn CÓ khách (`allowDebt`) → phần thiếu thành ghi nợ;
 *  · khách lẻ → lỗi kèm `shortBy` (ghi nợ bắt buộc chọn khách — docs mục 15).
 */
export function settlePosPayment(
  total: number,
  pay: { cash: number; transfer: number },
  opts: { allowDebt?: boolean } = {}
): { ok: true; value: PosSettlement } | { ok: false; error: string; shortBy?: number } {
  if (pay.transfer > total) {
    return { ok: false, error: "Tiền chuyển khoản không được lớn hơn số khách cần trả." };
  }
  const cashNeeded = total - pay.transfer;
  if (pay.cash < cashNeeded) {
    const shortBy = cashNeeded - pay.cash;
    if (opts.allowDebt) return { ok: true, value: { cashApplied: pay.cash, transfer: pay.transfer, change: 0, debt: shortBy } };
    return { ok: false, error: `Khách còn thiếu ${shortBy.toLocaleString("vi-VN")} đ — chọn khách hàng để ghi nợ.`, shortBy };
  }
  return { ok: true, value: { cashApplied: cashNeeded, transfer: pay.transfer, change: pay.cash - cashNeeded, debt: 0 } };
}

// Bảng chữ không có I, L, O, U và số 0 / 1 — đọc qua điện thoại không nhầm.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_SUFFIX_LENGTH = 5;

/**
 * Mã hóa đơn HD-yyMMdd-XXXXX, ngày theo giờ Việt Nam. KHÔNG đếm tuần tự (không có dòng "bộ đếm"
 * bị khóa nóng khi nhiều quầy bán cùng lúc). 30^5 ≈ 24 triệu mã mỗi ngày mỗi gian; trùng thì
 * ràng buộc duy nhất (channelId, orderCode) bắt và service sinh mã khác rồi thử lại.
 */
export function newPosCode(at: Date, pick: (max: number) => number = randomInt): string {
  return dayCode("HD", at, pick);
}

/** Mã phiếu trả hàng: TH-yyMMdd-XXXXX — cùng cách sinh với mã hóa đơn (lát 3). */
export function newPosReturnCode(at: Date, pick: (max: number) => number = randomInt): string {
  return dayCode("TH", at, pick);
}

function dayCode(prefix: string, at: Date, pick: (max: number) => number): string {
  const vn = new Date(at.getTime() + 7 * 60 * 60 * 1000);
  const yy = String(vn.getUTCFullYear() % 100).padStart(2, "0");
  const mm = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(vn.getUTCDate()).padStart(2, "0");
  let suffix = "";
  for (let i = 0; i < CODE_SUFFIX_LENGTH; i++) suffix += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  return `${prefix}-${yy}${mm}${dd}-${suffix}`;
}

/** Tên dòng hàng ghi vào đơn — cùng khuôn với đơn sàn: "Tên - Tên phân loại". */
export function posLineName(productName: string, variantName: string | null): string {
  return variantName && variantName.trim() ? `${productName} - ${variantName.trim()}` : productName;
}

/** Lý do hủy: bắt buộc, cắt gọn. */
export function parseCancelReason(v: unknown): Parsed<string> {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 2) return { ok: false, error: "Nhập lý do hủy hóa đơn." };
  return { ok: true, value: s.slice(0, POS_CANCEL_REASON_MAX) };
}
