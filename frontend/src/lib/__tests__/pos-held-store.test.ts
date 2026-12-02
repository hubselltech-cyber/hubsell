// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// BÁN TẠI QUẦY — giỏ + hóa đơn chờ lưu trong máy (lát 1b, 03/12/2026, R8): F5 / đóng tab / hết phiên không mất giỏ,
// dữ liệu hỏng không làm màn bán chết.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PosProduct } from "../api";
import { addToCart, newCart, type PosCart } from "../pos-cart";
import {
  activeCart,
  closeCart,
  freshCartsState,
  loadPosCarts,
  loadPosView,
  openNewCart,
  POS_MAX_CARTS,
  posCartsKey,
  savePosCarts,
  savePosView,
  switchCart,
  updateActiveCart,
  type PosCartsState,
} from "../pos-held-store";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const product = (id: string): PosProduct => ({
  id,
  skuCode: `SKU-${id}`,
  barcode: null,
  productName: `Món ${id}`,
  variantName: null,
  imageUrl: null,
  unitName: null,
  price: 10_000,
  available: 3,
});

function withLine(cart: PosCart, id: string): PosCart {
  const r = addToCart(cart, product(id));
  return r.ok ? r.cart : cart;
}

test("ghi rồi đọc lại đúng nguyên giỏ, theo từng tài khoản", () => {
  const storage = memoryStorage();
  const a = withLine(newCart("cart-aaaa-0001", 1), "p1");
  const b = newCart("cart-bbbb-0002", 2);
  const state: PosCartsState = { carts: [a, b], activeId: b.id };
  assert.equal(savePosCarts(storage, "user-1", state), true);

  assert.deepEqual(loadPosCarts(storage, "user-1"), state);
  const other = loadPosCarts(storage, "user-2");
  assert.equal(other.carts.length, 1);
  assert.equal(other.carts[0].lines.length, 0);
});

test("không có kho / dữ liệu rác / sai phiên bản → một giỏ trống mới, không ném lỗi", () => {
  assert.equal(loadPosCarts(null, "u").carts.length, 1);
  assert.equal(savePosCarts(null, "u", freshCartsState()), false);
  for (const raw of ["{", "null", "[]", '{"v":99,"carts":[]}', '{"v":1,"carts":"x"}', '{"v":1,"carts":[]}']) {
    const state = loadPosCarts(memoryStorage({ [posCartsKey("u")]: raw }), "u");
    assert.equal(state.carts.length, 1, raw);
    assert.equal(state.activeId, state.carts[0].id, raw);
  }
});

test("dòng hỏng bị bỏ riêng dòng đó; giỏ hỏng khóa / trùng khóa bị bỏ; activeId lạ về giỏ đầu", () => {
  const good = withLine(newCart("cart-good-0001", 1), "p1");
  const raw = JSON.stringify({
    v: 1,
    activeId: "khong-ton-tai",
    carts: [
      { ...good, lines: [...good.lines, { productId: "p2", skuCode: "X", productName: "Y", price: -1, listPrice: 1, quantity: 1 }, { ...good.lines[0] }] },
      { ...good },
      { id: "ngắn", lines: [] },
      { id: "cart-odd-00002", lines: "x" },
    ],
  });
  const state = loadPosCarts(memoryStorage({ [posCartsKey("u")]: raw }), "u");
  assert.equal(state.carts.length, 1);
  assert.deepEqual(state.carts[0].lines.map((l) => l.productId), ["p1"]);
  assert.equal(state.activeId, "cart-good-0001");
});

test("kho báo đầy khi ghi → trả false để màn bán báo thu ngân", () => {
  const full = { getItem: () => null, removeItem: () => undefined, setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.equal(savePosCarts(full, "u", freshCartsState()), false);
});

test("hóa đơn mới: giỏ đang trống thì ở lại; có sẵn giỏ trống thì chuyển sang; đủ trần thì từ chối", () => {
  const first = freshCartsState();
  assert.equal(openNewCart(first), first);

  let state = updateActiveCart(first, (c) => withLine(c, "p1"));
  const opened = openNewCart(state)!;
  assert.equal(opened.carts.length, 2);
  assert.equal(activeCart(opened).lines.length, 0);

  // quay lại giỏ 1 rồi bấm Hóa đơn mới: dùng lại giỏ trống đang có, không sinh giỏ thứ ba
  const back = switchCart(opened, state.carts[0].id);
  const reused = openNewCart(back)!;
  assert.equal(reused.carts.length, 2);
  assert.equal(reused.activeId, opened.activeId);

  state = first;
  for (let i = 0; i < POS_MAX_CARTS; i++) {
    state = updateActiveCart(state, (c) => withLine(c, `p${i}`));
    const next = openNewCart(state);
    if (i < POS_MAX_CARTS - 1) state = next!;
    else assert.equal(next, null);
  }
  assert.equal(state.carts.length, POS_MAX_CARTS);
});

test("đóng hóa đơn: luôn còn một giỏ; đóng giỏ đang mở thì về giỏ đứng trước", () => {
  const a = withLine(newCart("cart-aaaa-0001"), "p1");
  const b = withLine(newCart("cart-bbbb-0002"), "p2");
  const c = withLine(newCart("cart-cccc-0003"), "p3");
  const state: PosCartsState = { carts: [a, b, c], activeId: c.id };

  assert.equal(closeCart(state, c.id).activeId, b.id);
  assert.equal(closeCart({ ...state, activeId: a.id }, a.id).activeId, b.id);
  assert.deepEqual(closeCart(state, a.id), { carts: [b, c], activeId: c.id });
  assert.equal(closeCart(state, "khong-co"), state);

  const last = closeCart({ carts: [a], activeId: a.id }, a.id);
  assert.equal(last.carts.length, 1);
  assert.notEqual(last.carts[0].id, a.id);
  assert.equal(last.carts[0].lines.length, 0);
});

test("chuyển giỏ + sửa giỏ đang mở không đụng giỏ khác", () => {
  const a = newCart("cart-aaaa-0001");
  const b = newCart("cart-bbbb-0002");
  const state: PosCartsState = { carts: [a, b], activeId: a.id };
  assert.equal(switchCart(state, "la"), state);
  assert.equal(switchCart(state, a.id), state);
  const next = updateActiveCart(switchCart(state, b.id), (c) => withLine(c, "p9"));
  assert.equal(next.carts[0], a);
  assert.equal(next.carts[1].lines.length, 1);
  assert.equal(updateActiveCart(state, (c) => c), state);
});

test("chế độ màn bán nhớ theo máy, mặc định Lưới ảnh", () => {
  const storage = memoryStorage();
  assert.equal(loadPosView(storage), "grid");
  savePosView(storage, "quick");
  assert.equal(loadPosView(storage), "quick");
  assert.equal(loadPosView(null), "grid");
});
