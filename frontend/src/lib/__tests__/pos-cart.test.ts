// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// BÁN TẠI QUẦY — giỏ hàng và tiền phía trình duyệt (lát 1b, 03/12/2026). Luật tiền phải khớp máy chủ
// (backend/src/lib/pos-totals.ts): lệch một đồng là máy chủ từ chối hóa đơn.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PosProduct, PosSaleCopy } from "../api";
import {
  addToCart,
  applyPriceChanges,
  cartForExchange,
  cartFromSale,
  cartPayment,
  cartTotals,
  cashSuggestions,
  lineTitle,
  newCart,
  POS_MAX_LINES,
  POS_MAX_QUANTITY,
  removeLine,
  removeUnavailable,
  setCashTendered,
  setCustomer,
  setDiscount,
  setLinePrice,
  setLineQuantity,
  setNote,
  setPayMethod,
  setTransferPart,
  toSaleInput,
  type PosCart,
} from "../pos-cart";

const product = (over: Partial<PosProduct> = {}): PosProduct => ({
  id: "p1",
  skuCode: "AO-DEN-M",
  barcode: "8930000000017",
  productName: "Áo thun cotton",
  variantName: "Đen, M",
  imageUrl: null,
  unitName: "cái",
  price: 93_000,
  available: 5,
  ...over,
});

function add(cart: PosCart, p: PosProduct, quantity = 1): PosCart {
  const r = addToCart(cart, p, quantity);
  assert.equal(r.ok, true);
  return r.ok ? r.cart : cart;
}

const empty = () => newCart("cart-0001", 0);

test("thêm món: món mới đứng đầu, quét trùng thì +1 vào dòng cũ và giữ giá đã sửa", () => {
  let cart = add(empty(), product());
  cart = add(cart, product({ id: "p2", skuCode: "QUAN-1", productName: "Quần", variantName: null, price: 120_000 }));
  assert.deepEqual(cart.lines.map((l) => l.productId), ["p2", "p1"]);

  cart = setLinePrice(cart, "p1", 90_000);
  const again = addToCart(cart, product({ price: 95_000, available: 3 }));
  assert.equal(again.ok && again.merged, true);
  cart = again.ok ? again.cart : cart;
  const line = cart.lines.find((l) => l.productId === "p1")!;
  assert.equal(line.quantity, 2);
  assert.equal(line.price, 90_000);
  assert.equal(line.priceEdited, true);
  assert.equal(line.available, 3);
  assert.equal(cart.lines.length, 2);
});

test("giỏ đủ 200 dòng: từ chối món mới, cộng dồn món cũ vẫn được", () => {
  let cart = empty();
  for (let i = 0; i < POS_MAX_LINES; i++) cart = add(cart, product({ id: `p${i}` }));
  assert.deepEqual(addToCart(cart, product({ id: "moi" })), { ok: false, reason: "FULL" });
  const merged = addToCart(cart, product({ id: "p0" }));
  assert.equal(merged.ok && merged.merged, true);
});

test("số lượng kẹp 1 … trần; giá sửa tay được đánh dấu, gõ lại giá niêm yết thì bỏ dấu", () => {
  let cart = add(empty(), product());
  assert.equal(setLineQuantity(cart, "p1", 0).lines[0].quantity, 1);
  assert.equal(setLineQuantity(cart, "p1", 2.9).lines[0].quantity, 2);
  assert.equal(setLineQuantity(cart, "p1", 9e9).lines[0].quantity, POS_MAX_QUANTITY);
  assert.equal(setLineQuantity(cart, "khong-co", 5), cart);

  cart = setLinePrice(cart, "p1", 80_000);
  assert.equal(cart.lines[0].priceEdited, true);
  cart = setLinePrice(cart, "p1", 93_000);
  assert.equal(cart.lines[0].priceEdited, false);
});

test("tổng tiền: Σ SL × giá − giảm giá; giảm giá co theo khi bỏ bớt món, không bao giờ âm", () => {
  let cart = add(empty(), product(), 2);
  cart = add(cart, product({ id: "p2", price: 14_500 }), 3);
  assert.deepEqual(cartTotals(cart), { subtotal: 229_500, discount: 0, total: 229_500, totalQuantity: 5, lineCount: 2 });

  cart = setDiscount(cart, 200_000);
  assert.equal(cartTotals(cart).total, 29_500);
  cart = removeLine(cart, "p1");
  assert.equal(cart.discount, 43_500);
  assert.equal(cartTotals(cart).total, 0);
  assert.equal(setDiscount(cart, 9e12).discount, 43_500);
});

test("tiền mặt: bỏ trống = đưa đủ; đưa dư ra tiền thừa; đưa thiếu báo còn thiếu", () => {
  let cart = add(empty(), product(), 2);
  assert.deepEqual(cartPayment(cart), { total: 186_000, cash: 186_000, transfer: 0, cashNeeded: 186_000, change: 0, shortBy: 0, debt: 0, issue: null });

  cart = setCashTendered(cart, 200_000);
  assert.equal(cartPayment(cart).change, 14_000);
  assert.equal(cartPayment(cart).issue, null);

  cart = setCashTendered(cart, 150_000);
  assert.equal(cartPayment(cart).issue, "SHORT");
  assert.equal(cartPayment(cart).shortBy, 36_000);
});

test("chuyển khoản: đúng bằng số cần trả, không có tiền thừa; đổi phương thức xóa số đã gõ", () => {
  let cart = setCashTendered(add(empty(), product(), 2), 500_000);
  cart = setPayMethod(cart, "TRANSFER");
  assert.equal(cart.cashTendered, null);
  assert.deepEqual(cartPayment(cart), { total: 186_000, cash: 0, transfer: 186_000, cashNeeded: 0, change: 0, shortBy: 0, debt: 0, issue: null });
  assert.equal(setPayMethod(cart, "TRANSFER"), cart);
});

test("kết hợp: phần còn lại thu tiền mặt; chuyển khoản vượt tổng hoặc một phía bằng 0 thì chặn", () => {
  let cart = setPayMethod(add(empty(), product(), 2), "MIXED");
  assert.equal(cartPayment(cart).issue, "MIXED_ONE_SIDED");

  cart = setTransferPart(cart, 100_000);
  assert.deepEqual(cartPayment(cart), { total: 186_000, cash: 86_000, transfer: 100_000, cashNeeded: 86_000, change: 0, shortBy: 0, debt: 0, issue: null });

  cart = setCashTendered(cart, 100_000);
  assert.equal(cartPayment(cart).change, 14_000);
  cart = setCashTendered(cart, 50_000);
  assert.equal(cartPayment(cart).shortBy, 36_000);

  assert.equal(cartPayment(setTransferPart(cart, 186_001)).issue, "TRANSFER_OVER");
  assert.equal(cartPayment(setCashTendered(setTransferPart(cart, 186_000), null)).issue, "MIXED_ONE_SIDED");
});

test("giỏ trống và hóa đơn 0 đồng", () => {
  assert.equal(cartPayment(empty()).issue, "EMPTY");
  const free = setDiscount(add(empty(), product()), 93_000);
  assert.deepEqual(cartPayment(free), { total: 0, cash: 0, transfer: 0, cashNeeded: 0, change: 0, shortBy: 0, debt: 0, issue: null });
});

test("thân gửi máy chủ: khóa giỏ, dòng, tiền khách ĐƯA, tổng đang hiện, ghi chú gọn", () => {
  let cart = add(empty(), product(), 2);
  cart = setLinePrice(cart, "p1", 90_000);
  cart = setDiscount(cart, 5_000);
  cart = setCashTendered(cart, 200_000);
  cart = setNote(cart, "  khách quen  ");
  assert.deepEqual(toSaleInput(cart, { allowOversell: true }), {
    clientSaleId: "cart-0001",
    lines: [{ productId: "p1", quantity: 2, price: 90_000, priceEdited: true }],
    discount: 5_000,
    cash: 200_000,
    transfer: 0,
    expectedTotal: 175_000,
    allowOversell: true,
    note: "khách quen",
    customerId: null,
    expectedDebt: 0,
  });
  assert.equal(toSaleInput(setNote(cart, "   ")).note, null);
  assert.equal(toSaleInput(cart).allowOversell, false);
});

test("giá niêm yết vừa đổi: nhận giá mới, hoặc giữ giá cũ (đánh dấu sửa tay)", () => {
  const cart = add(add(empty(), product(), 2), product({ id: "p2", price: 50_000 }));
  const changes = [{ productId: "p1", skuCode: "AO-DEN-M", name: "Áo", cartPrice: 93_000, currentPrice: 99_000 }];

  const accepted = applyPriceChanges(cart, changes, "accept");
  const a = accepted.lines.find((l) => l.productId === "p1")!;
  assert.deepEqual([a.price, a.listPrice, a.priceEdited], [99_000, 99_000, false]);

  const kept = applyPriceChanges(cart, changes, "keep");
  const k = kept.lines.find((l) => l.productId === "p1")!;
  assert.deepEqual([k.price, k.listPrice, k.priceEdited], [93_000, 99_000, true]);
  assert.equal(kept.lines.find((l) => l.productId === "p2")!.priceEdited, false);
});

test("món đã ngừng bán bị bỏ khỏi giỏ", () => {
  const cart = add(add(empty(), product()), product({ id: "p2" }));
  assert.deepEqual(removeUnavailable(cart, ["p1"]).lines.map((l) => l.productId), ["p2"]);
});

test("gợi ý tiền khách đưa: các mức tròn lớn hơn số cần thu, tăng dần, tối đa 4", () => {
  assert.deepEqual(cashSuggestions(186_000), [190_000, 200_000, 500_000]);
  assert.deepEqual(cashSuggestions(93_000), [100_000, 200_000, 500_000]);
  // số cần thu đã tròn mọi mệnh giá nhỏ → chỉ còn mức 500.000
  assert.deepEqual(cashSuggestions(200_000), [500_000]);
  assert.deepEqual(cashSuggestions(205_000), [210_000, 220_000, 250_000, 300_000]);
  assert.deepEqual(cashSuggestions(1_234_500), [1_240_000, 1_250_000, 1_300_000, 1_400_000]);
  assert.deepEqual(cashSuggestions(0), []);
  assert.deepEqual(cashSuggestions(-5), []);
});

test("tên dòng: Tên - Phân loại", () => {
  assert.equal(lineTitle({ productName: "Áo", variantName: " Đen, M " }), "Áo - Đen, M");
  assert.equal(lineTitle({ productName: "Áo", variantName: null }), "Áo");
});

// ----- Lát 2: khách + ghi nợ -----

const lan = { id: "cus_lan", name: "Chị Lan", phone: "0912345678", debtBalance: 1_200_000 };

test("khách lẻ trả thiếu vẫn là Còn thiếu; có khách thì phần thiếu thành ghi nợ", () => {
  let cart = add(empty(), product(), 2); // 186.000
  cart = setCashTendered(cart, 100_000);
  assert.deepEqual(
    (({ issue, shortBy, debt }) => ({ issue, shortBy, debt }))(cartPayment(cart)),
    { issue: "SHORT", shortBy: 86_000, debt: 0 }
  );

  cart = setCustomer(cart, lan);
  const pay = cartPayment(cart);
  assert.deepEqual(
    (({ issue, shortBy, debt, cash, change }) => ({ issue, shortBy, debt, cash, change }))(pay),
    { issue: null, shortBy: 0, debt: 86_000, cash: 100_000, change: 0 }
  );

  // Gỡ khách khi đang trả thiếu → về lại Còn thiếu, không bán nợ cho khách lẻ.
  assert.equal(cartPayment(setCustomer(cart, null)).issue, "SHORT");
});

test("có khách: không đưa đồng nào = nợ cả hóa đơn; trả đủ / dư thì không ghi nợ", () => {
  let cart = setCustomer(add(empty(), product(), 2), lan);
  assert.equal(cartPayment(cart).debt, 0); // bỏ trống = đưa đủ
  cart = setCashTendered(cart, 0);
  assert.deepEqual((({ issue, debt, cash }) => ({ issue, debt, cash }))(cartPayment(cart)), { issue: null, debt: 186_000, cash: 0 });
  cart = setCashTendered(cart, 200_000);
  assert.deepEqual((({ debt, change }) => ({ debt, change }))(cartPayment(cart)), { debt: 0, change: 14_000 });
});

test("có khách + kết hợp: chuyển khoản một phần, tiền mặt thiếu → nợ phần còn lại; chưa nhập chuyển khoản thì chưa cho bán", () => {
  let cart = setCustomer(add(empty(), product(), 2), lan);
  cart = setPayMethod(cart, "MIXED");
  cart = setCashTendered(cart, 0);
  assert.equal(cartPayment(cart).issue, "MIXED_ONE_SIDED");
  cart = setTransferPart(cart, 100_000);
  assert.deepEqual(
    (({ issue, debt, cash, transfer }) => ({ issue, debt, cash, transfer }))(cartPayment(cart)),
    { issue: null, debt: 86_000, cash: 0, transfer: 100_000 }
  );
});

test("thân gửi máy chủ mang mã khách + số ghi nợ đang hiện; khách lẻ gửi null / 0", () => {
  let cart = add(empty(), product(), 2);
  assert.deepEqual((({ customerId, expectedDebt }) => ({ customerId, expectedDebt }))(toSaleInput(cart)), { customerId: null, expectedDebt: 0 });
  cart = setCashTendered(setCustomer(cart, lan), 50_000);
  const input = toSaleInput(cart);
  assert.equal(input.customerId, "cus_lan");
  assert.equal(input.expectedDebt, 136_000);
  assert.equal(input.cash, 50_000);
  assert.equal(input.expectedTotal, 186_000);
});

test("sao chép hóa đơn: giữ giá đã bán (khác niêm yết thì đánh dấu sửa tay), giữ khách + ghi chú, không chép tiền đã trả", () => {
  const copy: PosSaleCopy = {
    code: "HD-261203-ABCDE",
    lines: [
      { product: product(), quantity: 2, price: 90_000 }, // niêm yết giờ 93.000
      { product: product({ id: "p2", skuCode: "QUAN-1", productName: "Quần", variantName: null, price: 120_000, available: 0 }), quantity: 1, price: 120_000 },
      { product: product(), quantity: 9, price: 1 }, // trùng món → bỏ
    ],
    missing: [{ name: "Mũ", skuCode: "MU-1" }],
    discount: 10_000,
    note: "khách quen",
    customer: lan,
  };
  const cart = cartFromSale(copy, "cart-copy1", 5);
  assert.equal(cart.id, "cart-copy1");
  assert.deepEqual(
    cart.lines.map((l) => [l.productId, l.quantity, l.price, l.listPrice, l.priceEdited, l.available]),
    [
      ["p1", 2, 90_000, 93_000, true, 5],
      ["p2", 1, 120_000, 120_000, false, 0],
    ]
  );
  assert.equal(cart.discount, 10_000);
  assert.equal(cart.note, "khách quen");
  assert.deepEqual(cart.customer, lan);
  assert.equal(cart.payMethod, "CASH");
  assert.equal(cart.cashTendered, null);
  assert.equal(cartTotals(cart).total, 290_000);

  // Giảm giá cũ lớn hơn tiền hàng còn lại (món đã mất) → co về đúng tiền hàng, không âm.
  const shrunk = cartFromSale({ ...copy, lines: [copy.lines[1]], discount: 500_000, customer: null, note: null });
  assert.equal(shrunk.discount, 120_000);
  assert.equal(shrunk.customer, null);
  assert.equal(shrunk.note, "");
});

test("cartForExchange: hóa đơn trống gắn sẵn khách cũ + ghi chú trỏ về hóa đơn và phiếu trả; khách lẻ thì không gắn khách", () => {
  const lan = { id: "c1", name: "Chị Lan", phone: "0901234567", debtBalance: 250_000 };
  const cart = cartForExchange({ saleCode: "HD-261203-AB12C", returnCode: "TH-261203-XY34Z", customer: lan }, "cart-doi-hang", 7);
  assert.equal(cart.id, "cart-doi-hang");
  assert.equal(cart.createdAt, 7);
  assert.deepEqual(cart.lines, []);
  assert.deepEqual(cart.customer, lan);
  assert.equal(cart.note, "Đổi hàng từ HD-261203-AB12C (phiếu trả TH-261203-XY34Z)");
  // Không mang sẵn tiền / giảm giá của hóa đơn cũ.
  assert.equal(cart.discount, 0);
  assert.equal(cart.cashTendered, null);
  assert.equal(cart.payMethod, "CASH");

  const walkIn = cartForExchange({ saleCode: "HD-1", returnCode: "TH-1", customer: null });
  assert.equal(walkIn.customer, null);
  assert.equal(walkIn.note, "Đổi hàng từ HD-1 (phiếu trả TH-1)");
});
