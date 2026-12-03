import { useSyncExternalStore } from "react";
import { newCart, type PosCart } from "./pos-cart";

/**
 * GIỎ ĐANG BÁN của màn Bán tại quầy trên app (lát B1, 03/12/2026) — giữ ở ngoài màn hình (biến của module), cùng
 * cách với lô "Quét nhiều" (lib/batch-scan-store.ts): lỡ bấm Quay lại, đổi tab hay khóa máy giữa lúc khách đang
 * lấy tiền thì giỏ và KHÓA CHỐNG TRÙNG của nó vẫn còn — quay lại bấm Thanh toán không sinh hóa đơn thứ hai.
 *
 * Giỏ gắn với một người bán (`ownerKey` = id tài khoản): đăng nhập tài khoản khác là giỏ mới. Không lưu xuống
 * máy — tắt hẳn app là mất giỏ (giữ hóa đơn / hóa đơn chờ như web là lát sau).
 */
let ownerKey: string | null = null;
let cart: PosCart = newCart();
const listeners = new Set<() => void>();

function emit(next: PosCart): void {
  cart = next;
  for (const l of listeners) l();
}

export const posCartStore = {
  /** Gọi khi màn bán mở: giỏ của người khác thì bỏ, lấy giỏ mới. */
  claim(key: string): void {
    if (ownerKey === key) return;
    ownerKey = key;
    emit(newCart());
  },
  get(): PosCart {
    return cart;
  },
  /** Sửa giỏ bằng một hàm thuần của lib/pos-cart.ts. */
  edit(fn: (c: PosCart) => PosCart): void {
    const next = fn(cart);
    if (next !== cart) emit(next);
  },
  /** Hóa đơn vừa lập xong / người bán bỏ giỏ → giỏ mới, khóa chống trùng mới. */
  reset(): void {
    emit(newCart());
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Giỏ đang bán; tự vẽ lại khi giỏ đổi. */
export function usePosCart(): PosCart {
  return useSyncExternalStore(subscribe, posCartStore.get, posCartStore.get);
}
