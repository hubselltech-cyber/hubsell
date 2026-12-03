// ============================================================
// BÁN TẠI QUẦY — GIỎ HÀNG phía trình duyệt (lát 1b, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15, 18, 22).
//
// Phần THUẦN: không React, không gọi mạng, không đụng localStorage — để kiểm thử bằng node:test.
// Mọi hàm trả giỏ MỚI (không sửa tại chỗ). Tiền là số nguyên đồng, KHÔNG làm tròn tự động.
// Luật tính tiền ở đây phải khớp máy chủ (backend/src/lib/pos-totals.ts): máy chủ tính lại và từ chối khi lệch.
// ============================================================

import type { PosPriceChange, PosProduct, PosSaleCopy, PosSaleInput } from "./api";

/** Khớp trần của máy chủ (pos-totals.ts). */
export const POS_MAX_LINES = 200;
export const POS_MAX_QUANTITY = 100_000;
export const POS_MAX_AMOUNT = 9_999_999_999;
export const POS_NOTE_MAX = 500;

export type PosPayMethod = "CASH" | "TRANSFER" | "MIXED";

export interface PosCartLine {
  productId: string;
  skuCode: string;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  unitName: string | null;
  /** Giá niêm yết lúc thêm vào giỏ — để biết thu ngân đã sửa giá hay chưa. */
  listPrice: number;
  /** Đơn giá đang chốt cho dòng. */
  price: number;
  /** Thu ngân sửa giá tay (hoặc bấm "Giữ giá cũ" khi giá niêm yết đổi). */
  priceEdited: boolean;
  quantity: number;
  /** Sổ còn bán được lúc thêm vào giỏ (chỉ để cảnh báo trên dòng; máy chủ kiểm lại khi thanh toán). */
  available: number;
}

/** Khách gắn vào hóa đơn (lát 2). `debtBalance` là số nợ LÚC CHỌN — màn bán đọc số mới từ máy chủ khi cần hiện. */
export interface PosCartCustomer {
  id: string;
  name: string;
  phone: string | null;
  debtBalance: number;
}

export interface PosCart {
  /** Khóa chống trùng gửi máy chủ (clientSaleId) — một giỏ một khóa, bấm Thanh toán lại không sinh hóa đơn thứ hai. */
  id: string;
  /** null = khách lẻ (không ghi nợ được). */
  customer: PosCartCustomer | null;
  /** Dòng mới nhất đứng ĐẦU. */
  lines: PosCartLine[];
  discount: number;
  payMethod: PosPayMethod;
  /** Tiền mặt khách đưa; null = khách đưa đủ (không cần gõ). */
  cashTendered: number | null;
  /** Phần chuyển khoản khi trả kết hợp. */
  transferPart: number;
  note: string;
  createdAt: number;
}

/** Khóa chống trùng: máy chủ nhận [A-Za-z0-9_-]{8,64}. */
export function newCartId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Trình duyệt quá cũ / trang không an toàn (http qua IP nội bộ) không có randomUUID.
  const part = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  return `${Date.now().toString(36)}-${part()}-${part()}`;
}

export function newCart(id: string = newCartId(), now: number = Date.now()): PosCart {
  return { id, customer: null, lines: [], discount: 0, payMethod: "CASH", cashTendered: null, transferPart: 0, note: "", createdAt: now };
}

function clampQuantity(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(POS_MAX_QUANTITY, Math.max(1, Math.trunc(n)));
}

function clampAmount(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(POS_MAX_AMOUNT, Math.max(0, Math.trunc(n)));
}

export type AddResult =
  | { ok: true; cart: PosCart; /** true = cộng vào dòng đã có. */ merged: boolean }
  | { ok: false; reason: "FULL" };

/**
 * Thêm một món. Đã có trong giỏ → +số lượng vào dòng cũ và GIỮ giá dòng đó (kể cả giá đã sửa tay); chưa có →
 * dòng mới đứng đầu. Giỏ đủ 200 dòng thì từ chối món MỚI (cộng dồn vẫn được).
 */
export function addToCart(cart: PosCart, product: PosProduct, quantity = 1): AddResult {
  const at = cart.lines.findIndex((l) => l.productId === product.id);
  if (at >= 0) {
    const lines = cart.lines.slice();
    const line = lines[at];
    lines[at] = { ...line, quantity: clampQuantity(line.quantity + quantity), available: product.available };
    return { ok: true, merged: true, cart: { ...cart, lines } };
  }
  if (cart.lines.length >= POS_MAX_LINES) return { ok: false, reason: "FULL" };
  const line: PosCartLine = {
    productId: product.id,
    skuCode: product.skuCode,
    productName: product.productName,
    variantName: product.variantName,
    imageUrl: product.imageUrl,
    unitName: product.unitName,
    listPrice: product.price,
    price: product.price,
    priceEdited: false,
    quantity: clampQuantity(quantity),
    available: product.available,
  };
  return { ok: true, merged: false, cart: { ...cart, lines: [line, ...cart.lines] } };
}

function mapLine(cart: PosCart, productId: string, fn: (l: PosCartLine) => PosCartLine): PosCart {
  let hit = false;
  const lines = cart.lines.map((l) => {
    if (l.productId !== productId) return l;
    hit = true;
    return fn(l);
  });
  return hit ? { ...cart, lines } : cart;
}

/** Đặt số lượng một dòng (kẹp 1 … trần). Xóa dòng là việc của `removeLine` — màn bán hỏi trước khi về 0. */
export function setLineQuantity(cart: PosCart, productId: string, quantity: number): PosCart {
  return clampDiscount(mapLine(cart, productId, (l) => ({ ...l, quantity: clampQuantity(quantity) })));
}

/** Sửa đơn giá một dòng. Khác giá niêm yết → đánh dấu "đã sửa tay"; gõ lại đúng giá niêm yết → bỏ dấu. */
export function setLinePrice(cart: PosCart, productId: string, price: number): PosCart {
  return clampDiscount(
    mapLine(cart, productId, (l) => {
      const next = clampAmount(price);
      return { ...l, price: next, priceEdited: next !== l.listPrice };
    })
  );
}

export function removeLine(cart: PosCart, productId: string): PosCart {
  return clampDiscount({ ...cart, lines: cart.lines.filter((l) => l.productId !== productId) });
}

export interface PosCartTotals {
  subtotal: number;
  discount: number;
  /** Khách cần trả. */
  total: number;
  totalQuantity: number;
  lineCount: number;
}

export function cartTotals(cart: PosCart): PosCartTotals {
  let subtotal = 0;
  let totalQuantity = 0;
  for (const l of cart.lines) {
    subtotal += l.quantity * l.price;
    totalQuantity += l.quantity;
  }
  const discount = Math.min(cart.discount, subtotal);
  return { subtotal, discount, total: subtotal - discount, totalQuantity, lineCount: cart.lines.length };
}

/** Giảm giá không bao giờ vượt tiền hàng (bỏ bớt món thì giảm giá co theo, không để tổng âm). */
function clampDiscount(cart: PosCart): PosCart {
  const subtotal = cart.lines.reduce((s, l) => s + l.quantity * l.price, 0);
  return cart.discount > subtotal ? { ...cart, discount: subtotal } : cart;
}

export function setDiscount(cart: PosCart, discount: number): PosCart {
  return clampDiscount({ ...cart, discount: clampAmount(discount) });
}

/** Đổi phương thức: xóa số tiền đã gõ của phương thức cũ để không mang nhầm sang. */
export function setPayMethod(cart: PosCart, payMethod: PosPayMethod): PosCart {
  if (cart.payMethod === payMethod) return cart;
  return { ...cart, payMethod, cashTendered: null, transferPart: 0 };
}

export function setCashTendered(cart: PosCart, cash: number | null): PosCart {
  return { ...cart, cashTendered: cash === null ? null : clampAmount(cash) };
}

export function setTransferPart(cart: PosCart, transfer: number): PosCart {
  return { ...cart, transferPart: clampAmount(transfer) };
}

export function setNote(cart: PosCart, note: string): PosCart {
  return { ...cart, note: note.slice(0, POS_NOTE_MAX) };
}

/** Gắn / gỡ khách. Số tiền đã gõ giữ nguyên: gỡ khách mà đang trả thiếu thì giỏ tự về "Còn thiếu" (không bán nợ cho khách lẻ). */
export function setCustomer(cart: PosCart, customer: PosCartCustomer | null): PosCart {
  if (customer === null) return cart.customer === null ? cart : { ...cart, customer: null };
  return { ...cart, customer: { id: customer.id, name: customer.name, phone: customer.phone, debtBalance: customer.debtBalance } };
}

export type PosPaymentIssue =
  /** Giỏ trống. */
  | "EMPTY"
  /** Tổng tiền hàng vượt mức một hóa đơn ghi được. */
  | "TOO_LARGE"
  /** Khách đưa chưa đủ (`shortBy` = số còn thiếu). */
  | "SHORT"
  /** Trả kết hợp mà phần chuyển khoản lớn hơn số cần trả. */
  | "TRANSFER_OVER"
  /** Trả kết hợp nhưng một trong hai phần bằng 0 — chọn hẳn Tiền mặt / Chuyển khoản. */
  | "MIXED_ONE_SIDED";

export interface PosPaymentView {
  total: number;
  /** Tiền mặt khách ĐƯA gửi máy chủ. */
  cash: number;
  /** Tiền chuyển khoản gửi máy chủ. */
  transfer: number;
  /** Phần tiền mặt cần thu (= cần trả − chuyển khoản). */
  cashNeeded: number;
  /** Tiền thừa trả khách. */
  change: number;
  shortBy: number;
  /** Phần GHI NỢ: hóa đơn có khách mà trả thiếu thì phần thiếu thành nợ (không còn là lỗi SHORT). */
  debt: number;
  issue: PosPaymentIssue | null;
}

/** Khớp tiền khách trả với số cần trả — cùng luật `settlePosPayment` của máy chủ. */
export function cartPayment(cart: PosCart): PosPaymentView {
  const { subtotal, total, lineCount } = cartTotals(cart);
  const base = { total, cash: 0, transfer: 0, cashNeeded: 0, change: 0, shortBy: 0, debt: 0 };
  if (lineCount === 0) return { ...base, issue: "EMPTY" };
  if (subtotal > POS_MAX_AMOUNT) return { ...base, issue: "TOO_LARGE" };

  if (cart.payMethod === "TRANSFER") return { ...base, transfer: total, issue: null };

  const transfer = cart.payMethod === "MIXED" ? cart.transferPart : 0;
  if (transfer > total) return { ...base, transfer, issue: "TRANSFER_OVER" };
  const cashNeeded = total - transfer;
  const cash = cart.cashTendered ?? cashNeeded;
  const view = { ...base, transfer, cashNeeded, cash };
  if (cash < cashNeeded) {
    // Khách lẻ trả thiếu → chưa bán được. Có khách → phần thiếu ghi nợ (máy chủ: settlePosPayment allowDebt).
    if (cart.customer === null) return { ...view, shortBy: cashNeeded - cash, issue: "SHORT" };
    if (cart.payMethod === "MIXED" && transfer === 0) return { ...view, debt: cashNeeded - cash, issue: "MIXED_ONE_SIDED" };
    return { ...view, debt: cashNeeded - cash, issue: null };
  }
  if (cart.payMethod === "MIXED" && total > 0 && (transfer === 0 || cashNeeded === 0)) {
    return { ...view, change: cash - cashNeeded, issue: "MIXED_ONE_SIDED" };
  }
  return { ...view, change: cash - cashNeeded, issue: null };
}

/** Thân POST /api/pos/sales. Chỉ gọi khi `cartPayment(cart).issue === null`. */
export function toSaleInput(cart: PosCart, opts: { allowOversell?: boolean } = {}): PosSaleInput {
  const { discount, total } = cartTotals(cart);
  const pay = cartPayment(cart);
  return {
    clientSaleId: cart.id,
    lines: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, price: l.price, priceEdited: l.priceEdited })),
    discount,
    cash: pay.cash,
    transfer: pay.transfer,
    expectedTotal: total,
    allowOversell: opts.allowOversell === true,
    note: cart.note.trim() ? cart.note.trim() : null,
    customerId: cart.customer?.id ?? null,
    expectedDebt: pay.debt,
  };
}

/**
 * "Sao chép thành hóa đơn mới" (lát 1c): dựng giỏ từ một hóa đơn cũ. GIỮ đơn giá đã bán — khác giá niêm yết hiện tại
 * thì dòng mang dấu "sửa tay" (máy chủ thôi so giá, chủ shop soát được). Món đã xóa / tắt bán không có trong
 * `copy.lines` (máy chủ trả ở `copy.missing` để màn báo). Tiền khách trả KHÔNG chép: hóa đơn mới thu lại từ đầu.
 */
export function cartFromSale(copy: PosSaleCopy, id: string = newCartId(), now: number = Date.now()): PosCart {
  const seen = new Set<string>();
  const lines: PosCartLine[] = [];
  for (const row of copy.lines) {
    if (seen.has(row.product.id) || lines.length >= POS_MAX_LINES) continue;
    seen.add(row.product.id);
    const price = clampAmount(row.price);
    lines.push({
      productId: row.product.id,
      skuCode: row.product.skuCode,
      productName: row.product.productName,
      variantName: row.product.variantName,
      imageUrl: row.product.imageUrl,
      unitName: row.product.unitName,
      listPrice: row.product.price,
      price,
      priceEdited: price !== row.product.price,
      quantity: clampQuantity(row.quantity),
      available: row.product.available,
    });
  }
  return clampDiscount({
    ...newCart(id, now),
    lines,
    discount: clampAmount(copy.discount),
    note: (copy.note ?? "").slice(0, POS_NOTE_MAX),
    customer: copy.customer ? { id: copy.customer.id, name: copy.customer.name, phone: copy.customer.phone, debtBalance: copy.customer.debtBalance } : null,
  });
}

/**
 * "Bán hàng đổi" (lát 3): khách vừa trả hàng và lấy món khác. Sổ sách là HAI chứng từ rời — phiếu trả (tiền ra) rồi
 * một hóa đơn mới (tiền vào) — nên giỏ này chỉ là một hóa đơn TRỐNG gắn sẵn khách của hóa đơn cũ và ghi chú trỏ về
 * hai chứng từ đó để sau này tra được. Không chép món, không trừ sẵn tiền: thu ngân tự bù trừ tiền mặt trên tay.
 */
export function cartForExchange(
  from: { saleCode: string; returnCode: string; customer: PosCartCustomer | null },
  id: string = newCartId(),
  now: number = Date.now()
): PosCart {
  return setNote(setCustomer(newCart(id, now), from.customer), `Đổi hàng từ ${from.saleCode} (phiếu trả ${from.returnCode})`);
}

/**
 * Máy chủ báo giá niêm yết vừa đổi (PRICE_CHANGED). Hai lối thu ngân chọn:
 *  · "accept" — lấy giá mới cho các dòng đó (dòng trở lại "chưa sửa tay");
 *  · "keep"   — giữ giá đang ở giỏ, đánh dấu sửa tay để máy chủ thôi so (chủ shop soát lại được ở hóa đơn).
 */
export function applyPriceChanges(cart: PosCart, changes: readonly PosPriceChange[], mode: "accept" | "keep"): PosCart {
  const byId = new Map(changes.map((c) => [c.productId, c]));
  const lines = cart.lines.map((l) => {
    const c = byId.get(l.productId);
    if (!c) return l;
    return mode === "accept"
      ? { ...l, listPrice: c.currentPrice, price: c.currentPrice, priceEdited: false }
      : { ...l, listPrice: c.currentPrice, priceEdited: l.price !== c.currentPrice };
  });
  return clampDiscount({ ...cart, lines });
}

/** Bỏ khỏi giỏ các món máy chủ báo đã xóa / ngừng bán (PRODUCT_UNAVAILABLE). */
export function removeUnavailable(cart: PosCart, productIds: readonly string[]): PosCart {
  const gone = new Set(productIds);
  return clampDiscount({ ...cart, lines: cart.lines.filter((l) => !gone.has(l.productId)) });
}

// Mệnh giá để gợi ý "Khách đưa": làm tròn LÊN số cần thu theo từng mệnh giá tiền giấy thường gặp.
const CASH_STEPS = [10_000, 20_000, 50_000, 100_000, 200_000, 500_000];
/** Số chip gợi ý tối đa — đủ một hàng ở cột hóa đơn hẹp nhất; mức tự chọn. */
export const CASH_SUGGESTION_MAX = 4;

/**
 * Gợi ý tiền khách đưa cho số cần thu `due`: các mức tròn LỚN HƠN `due`, tăng dần, không trùng.
 * 186.000 → 190.000 · 200.000 · 500.000. (Mức "đưa đủ" là mặc định của ô, không nằm trong gợi ý.)
 */
export function cashSuggestions(due: number): number[] {
  if (!Number.isFinite(due) || due <= 0) return [];
  const out = new Set<number>();
  for (const step of CASH_STEPS) {
    const v = Math.ceil(due / step) * step;
    if (v > due && v <= POS_MAX_AMOUNT) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, CASH_SUGGESTION_MAX);
}

/** Tên một dòng để hiện / đọc: "Tên - Phân loại" (cùng khuôn máy chủ ghi vào đơn). */
export function lineTitle(l: Pick<PosCartLine, "productName" | "variantName">): string {
  return l.variantName && l.variantName.trim() ? `${l.productName} - ${l.variantName.trim()}` : l.productName;
}
