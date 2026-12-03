/**
 * BÁN TẠI QUẦY trên app — GIỎ HÀNG (lát B1, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 33).
 *
 * Phần THUẦN: không React Native, không gọi mạng — kiểm bằng node:test. Mọi hàm trả giỏ MỚI. Tiền là số nguyên
 * đồng, không tự làm tròn. Luật chép từ giỏ của web (frontend/src/lib/pos-cart.ts) và phải khớp máy chủ
 * (backend/src/lib/pos-totals.ts): máy chủ tính lại tất cả và từ chối khi lệch.
 *
 * Lát B2 (03/12/2026 tối, mục 34) thêm: khách + BÁN NỢ, giảm giá cả hóa đơn, sửa đơn giá từng dòng, ghi chú.
 * Khác web một chỗ, cố ý: app không có cách trả "Kết hợp". Thay vào đó hóa đơn CÓ KHÁCH được trả thiếu ở cả hai
 * cách — Tiền mặt (khách đưa ít hơn) và Chuyển khoản (ô "Khách chuyển") — phần thiếu thành ghi nợ. Máy chủ nhận
 * đúng hai hình này (`settlePosPayment`: thiếu + có khách → nợ).
 */
import type { PosPriceChange, PosProduct, PosSaleInput, PosShortLine } from "../types/pos";

/** Khớp trần của máy chủ (pos-totals.ts). */
export const POS_MAX_LINES = 200;
export const POS_MAX_QUANTITY = 100_000;
export const POS_MAX_AMOUNT = 9_999_999_999;
export const POS_NOTE_MAX = 500;

export type PosPayMethod = "CASH" | "TRANSFER";

export interface PosCartLine {
  productId: string;
  skuCode: string;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  unitName: string | null;
  /** Giá niêm yết lúc thêm vào giỏ. */
  listPrice: number;
  /** Đơn giá đang chốt cho dòng. */
  price: number;
  /** Đơn giá khác giá niêm yết (sửa tay, hoặc bấm "Giữ giá cũ" khi giá niêm yết đổi) — máy chủ thôi so giá, chủ shop soát lại được ở hóa đơn. */
  priceEdited: boolean;
  quantity: number;
  /** Sổ còn bán được lúc thêm vào giỏ (chỉ để cảnh báo trên dòng; máy chủ kiểm lại khi thanh toán). */
  available: number;
}

/** Khách gắn vào hóa đơn. `debtBalance` là số nợ LÚC CHỌN — số chốt sau hóa đơn do máy chủ trả ở màn xong. */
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
  /** Giảm giá cả hóa đơn (đ). */
  discount: number;
  payMethod: PosPayMethod;
  /** Tiền mặt khách đưa; null = khách đưa đủ (không cần gõ). */
  cashTendered: number | null;
  /** Tiền khách CHUYỂN KHOẢN; null = chuyển đủ. Chỉ có nghĩa khi hóa đơn có khách (phần thiếu ghi nợ). */
  transferPaid: number | null;
  note: string;
  createdAt: number;
}

/**
 * Khóa chống trùng: máy chủ nhận [A-Za-z0-9_-]{8,64}. Máy JS của app không chắc có `crypto.randomUUID`, nên tự
 * ghép: mốc giờ + ba khúc ngẫu nhiên (khóa chỉ cần không trùng trong một shop).
 */
export function newCartId(now: number = Date.now(), random: () => number = Math.random): string {
  const part = () => Math.floor(random() * 36 ** 8).toString(36).padStart(8, "0");
  return `${now.toString(36)}-${part()}-${part()}-${part()}`;
}

export function newCart(id: string = newCartId(), now: number = Date.now()): PosCart {
  return { id, customer: null, lines: [], discount: 0, payMethod: "CASH", cashTendered: null, transferPaid: null, note: "", createdAt: now };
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
  | { ok: true; cart: PosCart; /** true = cộng vào dòng đã có. */ merged: boolean; /** Số lượng của dòng sau khi thêm. */ quantity: number }
  | { ok: false; reason: "FULL" };

/**
 * Thêm một món. Đã có trong giỏ → +số lượng vào dòng cũ và GIỮ giá dòng đó; chưa có → dòng mới đứng đầu.
 * Giỏ đủ 200 dòng thì từ chối món MỚI (cộng dồn vẫn được).
 */
export function addToCart(cart: PosCart, product: PosProduct, quantity = 1): AddResult {
  const at = cart.lines.findIndex((l) => l.productId === product.id);
  if (at >= 0) {
    const lines = cart.lines.slice();
    const line = lines[at];
    const next = clampQuantity(line.quantity + quantity);
    lines[at] = { ...line, quantity: next, available: product.available };
    return { ok: true, merged: true, quantity: next, cart: { ...cart, lines } };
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
  return { ok: true, merged: false, quantity: line.quantity, cart: { ...cart, lines: [line, ...cart.lines] } };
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

/** Giảm giá không bao giờ vượt tiền hàng (bỏ bớt món thì giảm giá co theo, không để tổng âm). */
function clampDiscount(cart: PosCart): PosCart {
  const subtotal = cart.lines.reduce((s, l) => s + l.quantity * l.price, 0);
  return cart.discount > subtotal ? { ...cart, discount: subtotal } : cart;
}

/** Đặt số lượng một dòng (kẹp 1 … trần). Bỏ dòng là việc của `removeLine`. */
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

export function setDiscount(cart: PosCart, discount: number): PosCart {
  return clampDiscount({ ...cart, discount: clampAmount(discount) });
}

export function setNote(cart: PosCart, note: string): PosCart {
  return { ...cart, note: note.slice(0, POS_NOTE_MAX) };
}

/**
 * Gắn / gỡ khách. Gỡ khách thì ô "Khách chuyển" về chuyển đủ (khách lẻ không trả thiếu bằng chuyển khoản được);
 * tiền mặt đã gõ giữ nguyên — đang trả thiếu thì giỏ tự về "Còn thiếu".
 */
export function setCustomer(cart: PosCart, customer: PosCartCustomer | null): PosCart {
  if (customer === null) return cart.customer === null ? cart : { ...cart, customer: null, transferPaid: null };
  return { ...cart, customer: { id: customer.id, name: customer.name, phone: customer.phone, debtBalance: customer.debtBalance } };
}

/** Số lượng của một món đang nằm trong giỏ (0 = chưa có). */
export function quantityInCart(cart: PosCart, productId: string): number {
  return cart.lines.find((l) => l.productId === productId)?.quantity ?? 0;
}

export interface PosCartTotals {
  /** Σ số lượng × đơn giá. */
  subtotal: number;
  discount: number;
  /** Khách cần trả = tiền hàng − giảm giá. */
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

/** Đổi phương thức: xóa số tiền đã gõ của phương thức cũ để không mang nhầm sang. */
export function setPayMethod(cart: PosCart, payMethod: PosPayMethod): PosCart {
  if (cart.payMethod === payMethod) return cart;
  return { ...cart, payMethod, cashTendered: null, transferPaid: null };
}

export function setCashTendered(cart: PosCart, cash: number | null): PosCart {
  return { ...cart, cashTendered: cash === null ? null : clampAmount(cash) };
}

/** Tiền khách chuyển khoản khi trả thiếu (hóa đơn có khách); null = chuyển đủ. */
export function setTransferPaid(cart: PosCart, transfer: number | null): PosCart {
  return { ...cart, transferPaid: transfer === null ? null : clampAmount(transfer) };
}

export type PosPaymentIssue =
  /** Giỏ trống. */
  | "EMPTY"
  /** Tổng tiền hàng vượt mức một hóa đơn ghi được. */
  | "TOO_LARGE"
  /** Khách LẺ đưa chưa đủ (`shortBy` = số còn thiếu) — muốn nợ thì phải chọn khách. */
  | "SHORT";

export interface PosPaymentView {
  total: number;
  /** Tiền mặt khách ĐƯA gửi máy chủ. */
  cash: number;
  /** Tiền chuyển khoản gửi máy chủ. */
  transfer: number;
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
  const base = { total, cash: 0, transfer: 0, change: 0, shortBy: 0, debt: 0 };
  if (lineCount === 0) return { ...base, issue: "EMPTY" };
  if (subtotal > POS_MAX_AMOUNT) return { ...base, issue: "TOO_LARGE" };
  if (cart.payMethod === "TRANSFER") {
    // Chuyển khoản không có "tiền thừa": gõ quá số cần trả thì coi như chuyển đủ. Khách lẻ luôn chuyển đủ.
    const transfer = cart.customer !== null && cart.transferPaid !== null ? Math.min(cart.transferPaid, total) : total;
    return { ...base, transfer, debt: total - transfer, issue: null };
  }
  const cash = cart.cashTendered ?? total;
  if (cash < total) {
    // Khách lẻ trả thiếu → chưa bán được. Có khách → phần thiếu ghi nợ.
    if (cart.customer === null) return { ...base, cash, shortBy: total - cash, issue: "SHORT" };
    return { ...base, cash, debt: total - cash, issue: null };
  }
  return { ...base, cash, change: cash - total, issue: null };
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
 * Chữ ký của một lượt thanh toán: giỏ đổi (món, số lượng, giá, giảm giá, khách, cách trả, tiền trả) thì các câu
 * đã hỏi ("Vẫn bán", "Đã nhận đủ tiền") hết hiệu lực và phải hỏi lại.
 */
export function paySignature(cart: PosCart): string {
  return [
    cart.id,
    cart.customer?.id ?? "",
    cart.discount,
    cart.payMethod,
    cart.cashTendered ?? "",
    cart.transferPaid ?? "",
    ...cart.lines.map((l) => `${l.productId}:${l.quantity}:${l.price}`),
  ].join("|");
}

/** Tên một dòng để hiện / đọc: "Tên - Phân loại" (cùng khuôn máy chủ ghi vào đơn). */
export function lineTitle(l: { productName: string; variantName: string | null }): string {
  return l.variantName && l.variantName.trim() ? `${l.productName} - ${l.variantName.trim()}` : l.productName;
}

/** Các dòng bán quá số sổ còn (theo số lúc thêm vào giỏ) — hỏi "Vẫn bán" TRƯỚC khi khách trả tiền. */
export function oversoldLines(cart: PosCart): PosShortLine[] {
  return cart.lines
    .filter((l) => l.quantity > l.available)
    .map((l) => ({ productId: l.productId, skuCode: l.skuCode, name: lineTitle(l), quantity: l.quantity, available: l.available }));
}

/** Máy chủ báo sổ không đủ (INSUFFICIENT_STOCK): chép số "sổ còn" mới lên dòng để giỏ và hộp hỏi nói cùng một số. */
export function applyStock(cart: PosCart, lines: readonly PosShortLine[]): PosCart {
  const fresh = new Map(lines.map((l) => [l.productId, l.available]));
  return { ...cart, lines: cart.lines.map((l) => (fresh.has(l.productId) ? { ...l, available: fresh.get(l.productId)! } : l)) };
}

/**
 * Máy chủ báo giá niêm yết vừa đổi (PRICE_CHANGED). Hai lối người bán chọn:
 *  · "accept" — lấy giá mới cho các dòng đó;
 *  · "keep"   — giữ giá đang ở giỏ, đánh dấu để máy chủ thôi so (chủ shop soát lại được ở hóa đơn).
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
  // Tổng đổi theo giá mới → số "khách đưa" đã gõ có thể không còn đủ; để người bán nhìn lại rồi mới thu.
  return clampDiscount({ ...cart, lines });
}

/** Bỏ khỏi giỏ các món máy chủ báo đã xóa / ngừng bán (PRODUCT_UNAVAILABLE). */
export function removeUnavailable(cart: PosCart, productIds: readonly string[]): PosCart {
  const gone = new Set(productIds);
  return clampDiscount({ ...cart, lines: cart.lines.filter((l) => !gone.has(l.productId)) });
}

// Mệnh giá để gợi ý "Khách đưa": làm tròn LÊN số cần thu theo từng mệnh giá tiền giấy thường gặp.
const CASH_STEPS = [10_000, 20_000, 50_000, 100_000, 200_000, 500_000];
/** Số gợi ý tối đa — đủ một hàng ở màn 320 px; mức tự chọn (web để 4). */
export const CASH_SUGGESTION_MAX = 3;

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

/** Chữ gõ vào ô tiền / ô số lượng → số nguyên không âm; ô trống → null. Bỏ mọi ký tự không phải số. */
export function digitsToNumber(text: string): number | null {
  const digits = text.replace(/\D/g, "").slice(0, 12);
  return digits === "" ? null : Number(digits);
}
