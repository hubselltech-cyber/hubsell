// ============================================================
// BÁN TẠI QUẦY — LƯU GIỎ + HÓA ĐƠN CHỜ TRONG MÁY (lát 1b, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md R8 + mục 22).
//
// Giỏ đang bán và các hóa đơn chờ ghi vào localStorage NGAY mỗi lần đổi, theo TỪNG tài khoản: F5, đóng tab,
// hết phiên đăng nhập, mất điện giữa chừng — mở lại `/pos` là giỏ còn nguyên.
//
// Vì sao localStorage mà không phải IndexedDB như bản thiết kế ghi: dữ liệu nhỏ (tối đa 10 giỏ × 200 dòng,
// vài trăm KB) và localStorage ghi ĐỒNG BỘ — xong trước khi tab kịp đóng; IndexedDB ghi bất đồng bộ, đóng tab
// ngay sau khi quét có thể mất món cuối. Chưa có chế độ ngoại tuyến (lát sau) nên chưa cần kho lớn.
//
// Tệp này không biết React. `storage` truyền vào để kiểm thử bằng node:test.
// ============================================================

import {
  newCart,
  POS_MAX_AMOUNT,
  POS_MAX_LINES,
  POS_MAX_QUANTITY,
  type PosCart,
  type PosCartCustomer,
  type PosCartLine,
  type PosPayMethod,
} from "./pos-cart";

/** Số hóa đơn mở cùng lúc (đang bán + chờ). Quầy thật hiếm khi treo quá vài khách; mức tự chọn. */
export const POS_MAX_CARTS = 10;

const VERSION = 1;
const KEY_PREFIX = "hubsell-pos-carts:";
const VIEW_KEY = "hubsell-pos-view";

export interface PosCartsState {
  carts: PosCart[];
  activeId: string;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function posCartsKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function freshCartsState(): PosCartsState {
  const cart = newCart();
  return { carts: [cart], activeId: cart.id };
}

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

function reviveLine(raw: unknown): PosCartLine | null {
  const l = (raw ?? {}) as Record<string, unknown>;
  if (typeof l.productId !== "string" || !l.productId) return null;
  if (typeof l.skuCode !== "string" || typeof l.productName !== "string") return null;
  if (!isInt(l.price, 0, POS_MAX_AMOUNT) || !isInt(l.listPrice, 0, POS_MAX_AMOUNT)) return null;
  if (!isInt(l.quantity, 1, POS_MAX_QUANTITY)) return null;
  return {
    productId: l.productId,
    skuCode: l.skuCode,
    productName: l.productName,
    variantName: strOrNull(l.variantName),
    imageUrl: strOrNull(l.imageUrl),
    unitName: strOrNull(l.unitName),
    listPrice: l.listPrice,
    price: l.price,
    priceEdited: l.priceEdited === true,
    quantity: l.quantity,
    available: typeof l.available === "number" && Number.isFinite(l.available) ? l.available : 0,
  };
}

/** Khách của giỏ. Giỏ lưu từ trước lát 2 không có ô này → khách lẻ (không cần đổi VERSION, không mất giỏ đang chờ). */
function reviveCustomer(raw: unknown): PosCartCustomer | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(c.id)) return null;
  if (typeof c.name !== "string" || !c.name.trim()) return null;
  return {
    id: c.id,
    name: c.name,
    phone: strOrNull(c.phone),
    debtBalance: typeof c.debtBalance === "number" && Number.isFinite(c.debtBalance) ? c.debtBalance : 0,
  };
}

function reviveCart(raw: unknown): PosCart | null {
  const c = (raw ?? {}) as Record<string, unknown>;
  if (typeof c.id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(c.id)) return null;
  if (!Array.isArray(c.lines)) return null;
  const seen = new Set<string>();
  const lines: PosCartLine[] = [];
  for (const rawLine of c.lines.slice(0, POS_MAX_LINES)) {
    const line = reviveLine(rawLine);
    // Dòng hỏng thì bỏ riêng dòng đó — không vì một dòng mà vứt cả giỏ của khách đang chờ.
    if (!line || seen.has(line.productId)) continue;
    seen.add(line.productId);
    lines.push(line);
  }
  const payMethod: PosPayMethod = c.payMethod === "TRANSFER" || c.payMethod === "MIXED" ? c.payMethod : "CASH";
  return {
    id: c.id,
    customer: reviveCustomer(c.customer),
    lines,
    discount: isInt(c.discount, 0, POS_MAX_AMOUNT) ? c.discount : 0,
    payMethod,
    cashTendered: isInt(c.cashTendered, 0, POS_MAX_AMOUNT) ? c.cashTendered : null,
    transferPart: isInt(c.transferPart, 0, POS_MAX_AMOUNT) ? c.transferPart : 0,
    note: typeof c.note === "string" ? c.note : "",
    createdAt: typeof c.createdAt === "number" && Number.isFinite(c.createdAt) ? c.createdAt : Date.now(),
  };
}

/**
 * Đọc lại các giỏ của một tài khoản. Dữ liệu hỏng / bản cũ / không đọc được → một giỏ trống mới, không ném lỗi
 * (màn bán phải mở được trong mọi trường hợp).
 */
export function loadPosCarts(storage: StorageLike | null, userId: string): PosCartsState {
  if (!storage) return freshCartsState();
  try {
    const raw = storage.getItem(posCartsKey(userId));
    if (!raw) return freshCartsState();
    const parsed = JSON.parse(raw) as { v?: unknown; carts?: unknown; activeId?: unknown };
    if (parsed.v !== VERSION || !Array.isArray(parsed.carts)) return freshCartsState();
    const ids = new Set<string>();
    const carts: PosCart[] = [];
    for (const rawCart of parsed.carts) {
      const cart = reviveCart(rawCart);
      if (!cart || ids.has(cart.id)) continue;
      ids.add(cart.id);
      carts.push(cart);
      if (carts.length >= POS_MAX_CARTS) break;
    }
    if (carts.length === 0) return freshCartsState();
    const activeId = typeof parsed.activeId === "string" && ids.has(parsed.activeId) ? parsed.activeId : carts[0].id;
    return { carts, activeId };
  } catch {
    return freshCartsState();
  }
}

/** Ghi xuống máy. Trả false khi không ghi được (ổ đầy, trình duyệt chặn) để màn bán báo cho thu ngân biết. */
export function savePosCarts(storage: StorageLike | null, userId: string, state: PosCartsState): boolean {
  if (!storage) return false;
  try {
    storage.setItem(posCartsKey(userId), JSON.stringify({ v: VERSION, carts: state.carts, activeId: state.activeId }));
    return true;
  } catch {
    return false;
  }
}

export type PosViewMode = "grid" | "quick";

/** Chế độ màn bán nhớ theo MÁY (không theo tài khoản): máy quầy bán sỉ để Bán nhanh, máy cửa hàng để Lưới ảnh. */
export function loadPosView(storage: StorageLike | null): PosViewMode {
  try {
    return storage?.getItem(VIEW_KEY) === "quick" ? "quick" : "grid";
  } catch {
    return "grid";
  }
}

export function savePosView(storage: StorageLike | null, mode: PosViewMode): void {
  try {
    storage?.setItem(VIEW_KEY, mode);
  } catch {
    // không nhớ được thì thôi — lần sau mở lại về Lưới ảnh
  }
}

// ----- Lời nhắn một lần gửi sang màn bán (vd từ màn Lịch sử sau khi sao chép hóa đơn) -----

const FLASH_KEY = "hubsell-pos-flash";

export interface PosFlash {
  tone: "ok" | "warn";
  text: string;
}

/** Để lại một lời nhắn cho lần mở `/pos` kế tiếp của tab này (sessionStorage). */
export function pushPosFlash(storage: StorageLike | null, flash: PosFlash): void {
  try {
    storage?.setItem(FLASH_KEY, JSON.stringify(flash));
  } catch {
    // không để lại được lời nhắn thì thôi — giỏ vẫn đã mở đúng
  }
}

/** Lấy lời nhắn (nếu có) và xóa luôn — chỉ hiện một lần. */
export function takePosFlash(storage: StorageLike | null): PosFlash | null {
  try {
    const raw = storage?.getItem(FLASH_KEY);
    if (!raw) return null;
    storage?.removeItem(FLASH_KEY);
    const f = JSON.parse(raw) as { tone?: unknown; text?: unknown };
    if (typeof f.text !== "string" || !f.text) return null;
    return { tone: f.tone === "warn" ? "warn" : "ok", text: f.text.slice(0, 400) };
  } catch {
    return null;
  }
}

// ----- Thao tác trên tập giỏ (thuần) -----

export function activeCart(state: PosCartsState): PosCart {
  return state.carts.find((c) => c.id === state.activeId) ?? state.carts[0];
}

export function updateActiveCart(state: PosCartsState, fn: (cart: PosCart) => PosCart): PosCartsState {
  const current = activeCart(state);
  const next = fn(current);
  if (next === current) return state;
  return { ...state, carts: state.carts.map((c) => (c.id === current.id ? next : c)) };
}

/** Mở hóa đơn mới. Giỏ đang mở mà còn TRỐNG thì ở lại giỏ đó (không sinh tab rỗng). Đủ trần → null. */
export function openNewCart(state: PosCartsState): PosCartsState | null {
  if (activeCart(state).lines.length === 0) return state;
  const empty = state.carts.find((c) => c.lines.length === 0);
  if (empty) return { ...state, activeId: empty.id };
  if (state.carts.length >= POS_MAX_CARTS) return null;
  const cart = newCart();
  return { carts: [...state.carts, cart], activeId: cart.id };
}

/** Một giỏ chưa có gì đáng giữ: không món, không khách. */
function isBlank(cart: PosCart): boolean {
  return cart.lines.length === 0 && cart.customer === null;
}

/**
 * Mở một giỏ DỰNG SẴN (sao chép từ hóa đơn cũ) và chuyển sang nó. Giỏ trống đang có thì thế chỗ giỏ trống đó
 * (không sinh tab rỗng); hết chỗ → null, màn báo thu ngân thanh toán / bỏ bớt hóa đơn chờ.
 */
export function openCartWith(state: PosCartsState, cart: PosCart): PosCartsState | null {
  if (state.carts.some((c) => c.id === cart.id)) return { ...state, activeId: cart.id };
  const current = activeCart(state);
  const blank = isBlank(current) ? current : state.carts.find(isBlank);
  if (blank) return { carts: state.carts.map((c) => (c.id === blank.id ? cart : c)), activeId: cart.id };
  if (state.carts.length >= POS_MAX_CARTS) return null;
  return { carts: [...state.carts, cart], activeId: cart.id };
}

export function switchCart(state: PosCartsState, id: string): PosCartsState {
  return state.carts.some((c) => c.id === id) && id !== state.activeId ? { ...state, activeId: id } : state;
}

/**
 * Đóng một hóa đơn (bán xong hoặc thu ngân bỏ). Luôn còn ít nhất một giỏ; đóng giỏ đang mở thì chuyển sang giỏ
 * đứng ngay trước nó (hoặc sau, nếu nó đứng đầu).
 */
export function closeCart(state: PosCartsState, id: string): PosCartsState {
  const at = state.carts.findIndex((c) => c.id === id);
  if (at < 0) return state;
  const carts = state.carts.filter((c) => c.id !== id);
  if (carts.length === 0) return freshCartsState();
  if (state.activeId !== id) return { ...state, carts };
  return { carts, activeId: carts[Math.max(0, at - 1)].id };
}
