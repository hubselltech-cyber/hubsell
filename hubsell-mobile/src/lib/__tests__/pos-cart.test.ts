/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  POS_MAX_AMOUNT,
  POS_MAX_LINES,
  POS_MAX_QUANTITY,
  addToCart,
  applyPriceChanges,
  applyStock,
  cartPayment,
  cartTotals,
  cashSuggestions,
  digitsToNumber,
  lineTitle,
  newCart,
  newCartId,
  oversoldLines,
  paySignature,
  quantityInCart,
  removeLine,
  removeUnavailable,
  setCashTendered,
  setCustomer,
  setDiscount,
  setLinePrice,
  setLineQuantity,
  setNote,
  setPayMethod,
  setTransferPaid,
  toSaleInput,
  POS_NOTE_MAX,
  type PosCart,
  type PosCartCustomer,
} from "../pos-cart";
import {
  cancelDoneText,
  cancelEInvoiceWarning,
  cancelEffects,
  cancelFailureText,
  customerFailureOf,
  customerSubLabel,
  debtLabel,
  flashOfAdded,
  flashOfScanIssue,
  groupPriceLabel,
  payLabelOf,
  saleFailureOf,
  sellBlockOf,
  stockLabel,
  variantCountLabel,
} from "../pos-sell";
import { toQR } from "toqr";
import { QR_QUIET, qrPath } from "../qr-matrix";
import { buildVietQr, crc16ccitt, posTransferContent, vietQrBankName, vietQrSafeContent } from "../vietqr";
import type { PosProduct } from "../../types/pos";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/pos-cart.test.ts
 *
 * Bán tại quầy trên app, lát B1 (03/12/2026): giỏ hàng, khớp tiền, thân gửi máy chủ, đọc lỗi lập hóa đơn,
 * câu báo của lượt quét, chuỗi VietQR. Lát B2 (cùng ngày): khách + bán nợ, giảm giá, sửa giá, ghi chú, hủy hóa đơn.
 */

const khach = (over: Partial<PosCartCustomer> = {}): PosCartCustomer => ({
  id: "c1",
  name: "Chị Lan",
  phone: "0900000001",
  debtBalance: 0,
  ...over,
});

const product = (over: Partial<PosProduct> = {}): PosProduct => ({
  id: "p1",
  skuCode: "TUI-DEN",
  barcode: "8930000000017",
  productName: "Túi đeo chéo",
  variantName: null,
  imageUrl: null,
  unitName: null,
  price: 219_000,
  available: 10,
  ...over,
});

const cartOf = (...items: [PosProduct, number][]): PosCart => {
  let cart = newCart("cart-0001", 0);
  for (const [p, q] of items) {
    const r = addToCart(cart, p, q);
    assert.ok(r.ok);
    cart = r.cart;
  }
  return cart;
};

// ───────── Khóa chống trùng ─────────

test("newCartId: đúng khuôn máy chủ nhận, hai giỏ hai khóa", () => {
  const a = newCartId();
  const b = newCartId();
  assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(a, b);
  // Bộ ngẫu nhiên trả 0 / sát 1 vẫn ra khóa hợp lệ (không có ký tự lạ, không ngắn hơn 8).
  assert.match(newCartId(0, () => 0), /^[A-Za-z0-9_-]{8,64}$/);
  assert.match(newCartId(Date.now(), () => 0.999999999), /^[A-Za-z0-9_-]{8,64}$/);
});

// ───────── Thêm / bớt ─────────

test("addToCart: món mới đứng đầu, món đã có thì cộng dồn và giữ giá của dòng", () => {
  const tui = product();
  const vi = product({ id: "p2", skuCode: "VI-NAU", productName: "Ví da", price: 149_000 });
  let cart = cartOf([tui, 1], [vi, 2]);
  assert.deepEqual(cart.lines.map((l) => l.productId), ["p2", "p1"]);

  // Giá niêm yết đổi giữa chừng: dòng cũ giữ giá lúc thêm, sổ còn lấy số mới.
  const again = addToCart(cart, product({ price: 250_000, available: 3 }), 2);
  assert.ok(again.ok);
  assert.equal(again.merged, true);
  assert.equal(again.quantity, 3);
  cart = again.cart;
  const line = cart.lines.find((l) => l.productId === "p1")!;
  assert.equal(line.price, 219_000);
  assert.equal(line.available, 3);
  assert.equal(quantityInCart(cart, "p1"), 3);
  assert.equal(quantityInCart(cart, "khong-co"), 0);
});

test("addToCart: giỏ đủ 200 dòng từ chối món mới nhưng vẫn cộng dồn", () => {
  let cart = newCart("cart-full", 0);
  for (let i = 0; i < POS_MAX_LINES; i++) {
    const r = addToCart(cart, product({ id: `p${i}` }));
    assert.ok(r.ok);
    cart = r.cart;
  }
  assert.deepEqual(addToCart(cart, product({ id: "moi" })), { ok: false, reason: "FULL" });
  const merged = addToCart(cart, product({ id: "p0" }));
  assert.ok(merged.ok && merged.merged);
});

test("số lượng: kẹp 1 … trần, số lẻ / âm / NaN không lọt", () => {
  let cart = cartOf([product(), 1]);
  cart = setLineQuantity(cart, "p1", 0);
  assert.equal(cart.lines[0].quantity, 1);
  cart = setLineQuantity(cart, "p1", -5);
  assert.equal(cart.lines[0].quantity, 1);
  cart = setLineQuantity(cart, "p1", 2.9);
  assert.equal(cart.lines[0].quantity, 2);
  cart = setLineQuantity(cart, "p1", Number.NaN);
  assert.equal(cart.lines[0].quantity, 1);
  cart = setLineQuantity(cart, "p1", 9_999_999);
  assert.equal(cart.lines[0].quantity, POS_MAX_QUANTITY);
  // Món không có trong giỏ: trả đúng giỏ cũ (không vẽ lại thừa).
  assert.equal(setLineQuantity(cart, "khong-co", 3), cart);
  assert.equal(removeLine(cart, "p1").lines.length, 0);
});

// ───────── Tiền ─────────

test("cartPayment: giỏ trống, tiền mặt đủ / thừa / thiếu, chuyển khoản", () => {
  assert.equal(cartPayment(newCart("c", 0)).issue, "EMPTY");

  const cart = cartOf([product(), 2], [product({ id: "p2", price: 149_000 }), 1]); // 587.000
  assert.deepEqual(cartTotals(cart), { subtotal: 587_000, discount: 0, total: 587_000, totalQuantity: 3, lineCount: 2 });

  // Không gõ gì = khách đưa đủ.
  assert.deepEqual(cartPayment(cart), { total: 587_000, cash: 587_000, transfer: 0, change: 0, shortBy: 0, debt: 0, issue: null });
  // Đưa thừa → tiền thừa.
  assert.deepEqual(cartPayment(setCashTendered(cart, 600_000)), {
    total: 587_000,
    cash: 600_000,
    transfer: 0,
    change: 13_000,
    shortBy: 0,
    debt: 0,
    issue: null,
  });
  // Khách LẺ đưa thiếu → chưa bán được (muốn nợ phải chọn khách).
  const short = cartPayment(setCashTendered(cart, 500_000));
  assert.equal(short.issue, "SHORT");
  assert.equal(short.shortBy, 87_000);
  // Gõ 0 cũng là thiếu, không phải "đưa đủ".
  assert.equal(cartPayment(setCashTendered(cart, 0)).issue, "SHORT");

  // Chuyển khoản: đúng số cần trả, số tiền mặt đã gõ bị xóa khi đổi cách trả.
  const transfer = setPayMethod(setCashTendered(cart, 600_000), "TRANSFER");
  assert.equal(transfer.cashTendered, null);
  assert.deepEqual(cartPayment(transfer), { total: 587_000, cash: 0, transfer: 587_000, change: 0, shortBy: 0, debt: 0, issue: null });
  // Khách lẻ không trả thiếu bằng chuyển khoản được: số "Khách chuyển" đã gõ bị bỏ qua.
  assert.equal(cartPayment(setTransferPaid(transfer, 100_000)).transfer, 587_000);
  // Bấm lại đúng cách trả đang chọn: không đổi gì.
  assert.equal(setPayMethod(transfer, "TRANSFER"), transfer);
});

test("cartPayment: tổng vượt mức một hóa đơn ghi được", () => {
  const cart = cartOf([product({ price: 9_000_000_000 }), 2]);
  assert.equal(cartPayment(cart).issue, "TOO_LARGE");
  // Đúng bằng trần thì vẫn bán được.
  assert.equal(cartPayment(cartOf([product({ price: POS_MAX_AMOUNT }), 1])).issue, null);
});

test("setCashTendered: kẹp về khoảng máy chủ nhận", () => {
  const cart = cartOf([product(), 1]);
  assert.equal(setCashTendered(cart, -1).cashTendered, 0);
  assert.equal(setCashTendered(cart, 1e15).cashTendered, POS_MAX_AMOUNT);
  assert.equal(setCashTendered(cart, null).cashTendered, null);
});

test("toSaleInput: thân gửi máy chủ — không giảm giá, không khách, không nợ", () => {
  const cart = setCashTendered(cartOf([product(), 2]), 500_000);
  assert.deepEqual(toSaleInput(cart), {
    clientSaleId: "cart-0001",
    lines: [{ productId: "p1", quantity: 2, price: 219_000, priceEdited: false }],
    discount: 0,
    cash: 500_000,
    transfer: 0,
    expectedTotal: 438_000,
    allowOversell: false,
    note: null,
    customerId: null,
    expectedDebt: 0,
  });
  const t = toSaleInput(setPayMethod(cart, "TRANSFER"), { allowOversell: true });
  assert.equal(t.cash, 0);
  assert.equal(t.transfer, 438_000);
  assert.equal(t.allowOversell, true);
});

// ───────── Lát B2: khách + bán nợ, giảm giá, sửa giá, ghi chú ─────────

test("bán nợ tiền mặt: có khách thì phần thiếu thành nợ, nợ hết = đưa 0 đồng", () => {
  const cart = setCustomer(cartOf([product(), 2]), khach()); // 438.000
  // Chưa gõ gì = khách trả đủ, không nợ.
  assert.equal(cartPayment(cart).debt, 0);
  // Đưa 300.000 → nợ 138.000, không còn là lỗi "thiếu".
  assert.deepEqual(cartPayment(setCashTendered(cart, 300_000)), {
    total: 438_000,
    cash: 300_000,
    transfer: 0,
    change: 0,
    shortBy: 0,
    debt: 138_000,
    issue: null,
  });
  // Nợ hết.
  const all = cartPayment(setCashTendered(cart, 0));
  assert.equal(all.debt, 438_000);
  assert.equal(all.issue, null);
  // Đưa thừa thì vẫn là tiền thừa, không nợ.
  const over = cartPayment(setCashTendered(cart, 500_000));
  assert.equal(over.change, 62_000);
  assert.equal(over.debt, 0);
  // Gỡ khách khi đang trả thiếu → giỏ về "Còn thiếu", không lặng lẽ bán nợ cho khách lẻ.
  const lone = cartPayment(setCustomer(setCashTendered(cart, 300_000), null));
  assert.equal(lone.issue, "SHORT");
  assert.equal(lone.shortBy, 138_000);
  assert.equal(lone.debt, 0);
});

test("bán nợ chuyển khoản: có khách thì gõ được số khách chuyển, gõ quá thì coi như chuyển đủ", () => {
  const cart = setPayMethod(setCustomer(cartOf([product(), 2]), khach()), "TRANSFER"); // 438.000
  assert.deepEqual(cartPayment(cart), { total: 438_000, cash: 0, transfer: 438_000, change: 0, shortBy: 0, debt: 0, issue: null });
  const part = cartPayment(setTransferPaid(cart, 200_000));
  assert.equal(part.transfer, 200_000);
  assert.equal(part.debt, 238_000);
  assert.equal(part.issue, null);
  // Chuyển 0 đồng = nợ hết.
  assert.equal(cartPayment(setTransferPaid(cart, 0)).debt, 438_000);
  // Gõ quá số cần trả: chuyển khoản không có tiền thừa.
  const over = cartPayment(setTransferPaid(cart, 999_000));
  assert.equal(over.transfer, 438_000);
  assert.equal(over.debt, 0);
  // Gỡ khách → về chuyển đủ; đổi cách trả → số đã gõ bị xóa.
  assert.equal(setCustomer(setTransferPaid(cart, 200_000), null).transferPaid, null);
  assert.equal(setPayMethod(setTransferPaid(cart, 200_000), "CASH").transferPaid, null);
  // Gỡ khách ở giỏ chưa có khách: không đổi gì.
  const none = cartOf([product(), 1]);
  assert.equal(setCustomer(none, null), none);
});

test("giảm giá: trừ vào số cần trả, không vượt tiền hàng, tự co khi giỏ nhỏ lại", () => {
  const cart = cartOf([product(), 2], [product({ id: "p2", price: 149_000 }), 1]); // 587.000
  const d = setDiscount(cart, 87_000);
  assert.deepEqual(cartTotals(d), { subtotal: 587_000, discount: 87_000, total: 500_000, totalQuantity: 3, lineCount: 2 });
  assert.equal(cartPayment(d).cash, 500_000);
  // Gõ quá tiền hàng → kẹp về đúng tiền hàng, khách cần trả 0 đồng và vẫn bán được.
  const full = setDiscount(cart, 9_000_000);
  assert.equal(full.discount, 587_000);
  assert.equal(cartTotals(full).total, 0);
  assert.equal(cartPayment(full).issue, null);
  assert.equal(setDiscount(cart, -5).discount, 0);
  // Bỏ một dòng / giảm số lượng / hạ giá làm tiền hàng nhỏ hơn giảm giá → giảm giá co theo.
  assert.equal(removeLine(full, "p1").discount, 149_000);
  assert.equal(setLineQuantity(full, "p1", 1).discount, 368_000);
  assert.equal(setLinePrice(setDiscount(cartOf([product(), 1]), 200_000), "p1", 150_000).discount, 150_000);
  assert.equal(removeUnavailable(full, ["p2"]).discount, 438_000);
});

test("sửa đơn giá: khác niêm yết thì đánh dấu sửa tay, gõ lại đúng niêm yết thì bỏ dấu", () => {
  const cart = cartOf([product(), 2]);
  const edited = setLinePrice(cart, "p1", 200_000);
  assert.equal(edited.lines[0].price, 200_000);
  assert.equal(edited.lines[0].priceEdited, true);
  assert.equal(edited.lines[0].listPrice, 219_000);
  assert.equal(cartTotals(edited).total, 400_000);
  const back = setLinePrice(edited, "p1", 219_000);
  assert.equal(back.lines[0].priceEdited, false);
  // Giá 0 (tặng) được phép; âm / quá trần bị kẹp.
  assert.equal(setLinePrice(cart, "p1", 0).lines[0].price, 0);
  assert.equal(setLinePrice(cart, "p1", -1).lines[0].price, 0);
  assert.equal(setLinePrice(cart, "p1", 1e15).lines[0].price, POS_MAX_AMOUNT);
  // Mã không có trong giỏ: giỏ giữ nguyên.
  assert.deepEqual(setLinePrice(cart, "khong-co", 1).lines, cart.lines);
});

test("ghi chú: cắt ở mức máy chủ nhận", () => {
  const cart = cartOf([product(), 1]);
  assert.equal(setNote(cart, "x".repeat(POS_NOTE_MAX + 20)).note.length, POS_NOTE_MAX);
  assert.equal(toSaleInput(setNote(cart, "   ")).note, null);
  assert.equal(toSaleInput(setNote(cart, "  giao chiều  ")).note, "giao chiều");
});

test("toSaleInput: hóa đơn có khách + giảm giá + sửa giá + nợ", () => {
  let cart = cartOf([product(), 2]); // 438.000
  cart = setLinePrice(cart, "p1", 200_000); // 400.000
  cart = setDiscount(cart, 50_000); // 350.000
  cart = setCustomer(cart, khach({ debtBalance: 120_000 }));
  cart = setNote(cart, "Khách quen");
  cart = setCashTendered(cart, 100_000);
  assert.deepEqual(toSaleInput(cart), {
    clientSaleId: "cart-0001",
    lines: [{ productId: "p1", quantity: 2, price: 200_000, priceEdited: true }],
    discount: 50_000,
    cash: 100_000,
    transfer: 0,
    expectedTotal: 350_000,
    allowOversell: false,
    note: "Khách quen",
    customerId: "c1",
    expectedDebt: 250_000,
  });
  // Chuyển khoản một phần.
  const t = toSaleInput(setTransferPaid(setPayMethod(cart, "TRANSFER"), 300_000));
  assert.equal(t.cash, 0);
  assert.equal(t.transfer, 300_000);
  assert.equal(t.expectedDebt, 50_000);
});

test("payLabelOf: nút Thanh toán nói thẳng số thiếu / số ghi nợ", () => {
  const cart = cartOf([product(), 2]);
  assert.equal(payLabelOf(cartPayment(cart), false), "Thanh toán · 438.000 ₫");
  assert.equal(payLabelOf(cartPayment(setCashTendered(cart, 400_000)), false), "Còn thiếu 38.000 ₫");
  const debt = setCashTendered(setCustomer(cart, khach()), 400_000);
  assert.equal(payLabelOf(cartPayment(debt), false), "Thanh toán · ghi nợ 38.000 ₫");
  assert.equal(payLabelOf(cartPayment(debt), true), "Đang lập hóa đơn…");
});

test("khách: nhãn nợ, dòng phụ, lỗi thêm khách", () => {
  assert.equal(debtLabel(0), null);
  assert.equal(debtLabel(200_000), "Đang nợ 200.000 ₫");
  assert.equal(customerSubLabel({ phone: "0900000001", debtBalance: 200_000 }), "0900000001 · Đang nợ 200.000 ₫");
  assert.equal(customerSubLabel({ phone: null, debtBalance: 0 }), "Chưa có số điện thoại");
  assert.equal(customerSubLabel({ phone: null, debtBalance: 5_000 }), "Đang nợ 5.000 ₫");

  const dup = customerFailureOf(409, { code: "PHONE_EXISTS", customer: { id: "c9", name: "Anh Ba", phone: "09", note: null, debtBalance: 0 } }, "x");
  assert.equal(dup.kind, "PHONE_EXISTS");
  assert.equal(dup.kind === "PHONE_EXISTS" ? dup.existing?.id : null, "c9");
  // Thiếu khách đi kèm thì vẫn không vỡ.
  const bare = customerFailureOf(409, { code: "PHONE_EXISTS" }, "x");
  assert.equal(bare.kind === "PHONE_EXISTS" ? bare.existing : "?", null);
  assert.match(customerFailureOf(0, null, "").text, /Mất kết nối/);
  assert.equal(customerFailureOf(400, { code: "INVALID" }, "Tên khách không được trống").text, "Tên khách không được trống");
  assert.equal(customerFailureOf(500, null, "  ").text, "Chưa thêm được khách. Thử lại.");
});

test("saleFailureOf: khách vừa bị xóa", () => {
  const f = saleFailureOf(404, { code: "CUSTOMER_NOT_FOUND" }, "Không tìm thấy khách");
  assert.equal(f.kind, "CUSTOMER_GONE");
});

test("hủy hóa đơn: hệ quả nói trước, câu báo sau khi hủy, lời nhắc hóa đơn điện tử", () => {
  const base = { totalQuantity: 3, cashAmount: 0, transferAmount: 0, paidAmount: 0, debtCollected: 0, debtRemaining: 0, customerName: null };
  assert.deepEqual(cancelEffects({ ...base, cashAmount: 438_000, paidAmount: 438_000 }), [
    "3 món quay lại tồn kho.",
    "Trả lại khách 438.000 ₫ tiền mặt.",
  ]);
  assert.deepEqual(cancelEffects({ ...base, transferAmount: 200_000, paidAmount: 200_000, debtRemaining: 238_000, customerName: "Chị Lan" }), [
    "3 món quay lại tồn kho.",
    "Hoàn cho khách 200.000 ₫ đã chuyển khoản (shop tự chuyển lại).",
    "Xóa 238.000 ₫ khỏi sổ nợ của Chị Lan.",
  ]);
  // Nợ hết, khách đã trả bớt 100.000: phần đã thu phải trả lại, phần còn nợ bị xóa.
  const partly = cancelEffects({ ...base, debtCollected: 100_000, debtRemaining: 338_000 });
  assert.equal(partly.length, 3);
  assert.match(partly[1], /100\.000 ₫ tiền nợ khách đã trả/);
  assert.match(partly[2], /sổ nợ của khách/);
  // Hóa đơn 0 đồng / chi tiết thiếu hai ô nợ (null): nói rõ không có tiền nào phải trả.
  assert.deepEqual(cancelEffects({ ...base, debtCollected: null, debtRemaining: null }), [
    "3 món quay lại tồn kho.",
    "Không có tiền nào phải trả lại.",
  ]);

  assert.equal(cancelDoneText(null), "Hóa đơn này đã được hủy từ trước.");
  assert.equal(cancelDoneText({ cash: 0, transfer: 0, debtCleared: 0 }), "Đã hủy hóa đơn — hàng đã cộng lại tồn kho.");
  assert.match(cancelDoneText({ cash: 100_000, transfer: 0, debtCleared: 338_000 }), /trả lại khách 100\.000 ₫ tiền mặt · đã xóa 338\.000 ₫ khỏi nợ/);

  assert.equal(cancelEInvoiceWarning({ eInvoice: null }), null);
  assert.match(cancelEInvoiceWarning({ eInvoice: { invoiceNo: "12", invoiceSeries: "1C26TAA", issuedAt: null } }) ?? "", /\(1C26TAA · số 12\)/);

  assert.match(cancelFailureText(0, ""), /chưa rõ đã hủy hay chưa/);
  assert.equal(cancelFailureText(409, "Hóa đơn này đã có trả hàng nên không hủy được."), "Hóa đơn này đã có trả hàng nên không hủy được.");
  assert.equal(cancelFailureText(500, ""), "Chưa hủy được hóa đơn. Thử lại.");
});

test("paySignature: đổi món / số lượng / cách trả / tiền đưa là chữ ký khác", () => {
  const cart = cartOf([product(), 1]);
  const base = paySignature(cart);
  assert.equal(paySignature({ ...cart }), base);
  assert.notEqual(paySignature(setLineQuantity(cart, "p1", 2)), base);
  assert.notEqual(paySignature(setPayMethod(cart, "TRANSFER")), base);
  assert.notEqual(paySignature(setCashTendered(cart, 500_000)), base);
  assert.notEqual(paySignature(setCustomer(cart, khach())), base);
  assert.notEqual(paySignature(setDiscount(cart, 1_000)), base);
  assert.notEqual(paySignature(setLinePrice(cart, "p1", 1)), base);
  assert.notEqual(paySignature(setTransferPaid(setCustomer(cart, khach()), 5)), paySignature(setCustomer(cart, khach())));
  // Ghi chú không làm hết hiệu lực các câu đã hỏi.
  assert.equal(paySignature(setNote(cart, "abc")), base);
  assert.notEqual(paySignature(applyPriceChanges(cart, [{ productId: "p1", skuCode: "", name: "", cartPrice: 219_000, currentPrice: 1 }], "accept")), base);
});

test("cashSuggestions: các mức tròn lớn hơn số cần thu, tối đa ba mức", () => {
  assert.deepEqual(cashSuggestions(186_000), [190_000, 200_000, 500_000]);
  // Số đã tròn theo một mệnh giá thì không gợi ý lại chính nó.
  assert.deepEqual(cashSuggestions(200_000), [500_000]);
  assert.deepEqual(cashSuggestions(500_000), [600_000]);
  assert.deepEqual(cashSuggestions(0), []);
  assert.deepEqual(cashSuggestions(-1), []);
  assert.deepEqual(cashSuggestions(Number.NaN), []);
  assert.deepEqual(cashSuggestions(POS_MAX_AMOUNT), []);
});

test("digitsToNumber: bỏ dấu chấm nghìn và chữ; ô trống là null", () => {
  assert.equal(digitsToNumber("1.234.000"), 1_234_000);
  assert.equal(digitsToNumber("500k"), 500);
  assert.equal(digitsToNumber(""), null);
  assert.equal(digitsToNumber("abc"), null);
  assert.equal(digitsToNumber("0"), 0);
  assert.equal(digitsToNumber("-5"), 5);
});

// ───────── Sổ không đủ, giá đổi, món bị gỡ ─────────

test("oversoldLines + applyStock: hỏi 'Vẫn bán' theo số sổ, số mới của máy chủ chép lên dòng", () => {
  const cart = cartOf([product({ available: 1 }), 3], [product({ id: "p2", available: 5 }), 5]);
  assert.deepEqual(oversoldLines(cart), [
    { productId: "p1", skuCode: "TUI-DEN", name: "Túi đeo chéo", quantity: 3, available: 1 },
  ]);
  const fresh = applyStock(cart, [{ productId: "p2", skuCode: "", name: "", quantity: 5, available: -2 }]);
  assert.equal(fresh.lines.find((l) => l.productId === "p2")!.available, -2);
  assert.equal(oversoldLines(fresh).length, 2);
});

test("applyPriceChanges: lấy giá mới / giữ giá cũ", () => {
  const cart = cartOf([product(), 2]);
  const change = [{ productId: "p1", skuCode: "TUI-DEN", name: "Túi đeo chéo", cartPrice: 219_000, currentPrice: 239_000 }];

  const accepted = applyPriceChanges(cart, change, "accept");
  assert.deepEqual(
    { price: accepted.lines[0].price, listPrice: accepted.lines[0].listPrice, edited: accepted.lines[0].priceEdited },
    { price: 239_000, listPrice: 239_000, edited: false }
  );
  assert.equal(cartTotals(accepted).total, 478_000);

  const kept = applyPriceChanges(cart, change, "keep");
  assert.deepEqual(
    { price: kept.lines[0].price, listPrice: kept.lines[0].listPrice, edited: kept.lines[0].priceEdited },
    { price: 219_000, listPrice: 239_000, edited: true }
  );
  assert.equal(toSaleInput(kept).lines[0].priceEdited, true);
});

test("removeUnavailable: bỏ đúng các món máy chủ báo", () => {
  const cart = cartOf([product(), 1], [product({ id: "p2" }), 1], [product({ id: "p3" }), 1]);
  assert.deepEqual(removeUnavailable(cart, ["p2", "khong-co"]).lines.map((l) => l.productId), ["p3", "p1"]);
});

test("lineTitle: phân loại rỗng / toàn khoảng trắng thì chỉ còn tên", () => {
  assert.equal(lineTitle({ productName: "Túi", variantName: "Đen " }), "Túi - Đen");
  assert.equal(lineTitle({ productName: "Túi", variantName: "  " }), "Túi");
  assert.equal(lineTitle({ productName: "Túi", variantName: null }), "Túi");
});

// ───────── Lỗi khi lập hóa đơn ─────────

test("saleFailureOf: giá đổi, sổ thiếu, món bị gỡ", () => {
  const changes = [{ productId: "p1", skuCode: "A", name: "Túi", cartPrice: 1, currentPrice: 2 }];
  assert.deepEqual(saleFailureOf(409, { code: "PRICE_CHANGED", changes }, "x"), { kind: "PRICE_CHANGED", changes });

  const lines = [{ productId: "p1", skuCode: "A", name: "Túi", quantity: 3, available: 1 }];
  assert.deepEqual(saleFailureOf(409, { code: "INSUFFICIENT_STOCK", lines }, "x"), { kind: "INSUFFICIENT_STOCK", lines });

  const gone = saleFailureOf(409, { code: "PRODUCT_UNAVAILABLE", products: [
    { productId: "p1", name: "Túi", skuCode: "A" },
    { productId: "p2", name: null, skuCode: "B" },
    { productId: "p3", name: null, skuCode: null },
    { productId: "p4", name: "Ví", skuCode: "D" },
  ] }, "x");
  assert.equal(gone.kind, "PRODUCT_UNAVAILABLE");
  if (gone.kind === "PRODUCT_UNAVAILABLE") {
    assert.equal(gone.products.length, 4);
    assert.match(gone.text, /Đã bỏ khỏi giỏ 4 món/);
    assert.match(gone.text, /\(Túi, B, một món…\)/);
    assert.match(gone.text, /CHƯA lập/);
  }
});

test("saleFailureOf: mã lỗi thiếu danh sách đi kèm thì rơi về câu báo, không vỡ màn", () => {
  const f = saleFailureOf(409, { code: "PRICE_CHANGED" }, "Giá vừa đổi");
  assert.deepEqual(f, { kind: "MESSAGE", unsure: false, text: "Giá vừa đổi" });
  assert.equal(saleFailureOf(409, { code: "INSUFFICIENT_STOCK", lines: [] }, "Thiếu hàng").kind, "MESSAGE");
  // Thân trả về không phải đối tượng (trang lỗi của máy chủ trung gian).
  assert.equal(saleFailureOf(502, "<html>", "").kind, "MESSAGE");
  assert.equal(saleFailureOf(500, null, "").kind, "MESSAGE");
});

test("saleFailureOf: mất mạng nói rõ bấm lại không lập trùng; hết phiên; máy chủ bận", () => {
  for (const status of [0, 408]) {
    const f = saleFailureOf(status, null, "Network request failed");
    assert.equal(f.kind, "MESSAGE");
    if (f.kind === "MESSAGE") {
      assert.equal(f.unsure, true);
      assert.match(f.text, /không lập trùng/);
    }
  }
  assert.deepEqual(saleFailureOf(401, { message: "Hết phiên" }, "Hết phiên"), { kind: "SIGNED_OUT" });
  const busy = saleFailureOf(503, { code: "BUSY" }, "Đang bận");
  assert.ok(busy.kind === "MESSAGE" && !busy.unsure && /CHƯA lập/.test(busy.text));
  // Lỗi nghiệp vụ khác: đọc đúng câu của máy chủ.
  assert.deepEqual(saleFailureOf(409, { code: "TOTAL_MISMATCH" }, "Tổng tiền vừa đổi"), {
    kind: "MESSAGE",
    unsure: false,
    text: "Tổng tiền vừa đổi",
  });
  // Máy chủ lỗi mà không có câu nào: câu dự phòng, và coi là chưa chắc.
  const blank = saleFailureOf(500, {}, "  ");
  assert.ok(blank.kind === "MESSAGE" && blank.unsure && blank.text.length > 0);
});

// ───────── Câu báo của lượt quét ─────────

test("flashOfAdded: lần đầu 'Đã thêm', lần sau hiện số lượng; quá sổ thì nói", () => {
  const first = flashOfAdded(product({ variantName: "Đen" }), 1);
  assert.equal(first.kind, "ok");
  assert.equal(first.title, "Đã thêm");
  assert.equal(first.code, "219.000 ₫");
  // Phân loại đứng trước: dòng báo chỉ một dòng, tên mẫu dài bị cắt vẫn biết món nào.
  assert.equal(first.meta, "Đen — Túi đeo chéo");
  assert.equal(first.detail, null);
  assert.equal(first.short, "Đen — Túi đeo chéo × 1");
  assert.equal(flashOfAdded(product(), 1).meta, "Túi đeo chéo");

  const third = flashOfAdded(product({ available: 2 }), 3);
  assert.equal(third.title, "× 3");
  assert.equal(third.detail, "Sổ chỉ còn 2");
});

test("flashOfScanIssue: mỗi ca một câu, đều là màn đỏ + còi lỗi", () => {
  for (const issue of ["NOT_FOUND", "INACTIVE", "FULL", "NETWORK", "ERROR"] as const) {
    const f = flashOfScanIssue("8930000000017", issue);
    assert.equal(f.kind, "failed");
    assert.equal(f.sound, "error");
    assert.equal(f.code, "8930000000017");
    assert.ok(f.title.length > 0 && (f.detail ?? "").length > 0 && f.short.length > 0);
  }
  assert.equal(flashOfScanIssue("x", "ERROR", "Mã quá ngắn").detail, "Mã quá ngắn");
});

// ───────── Nhãn dòng chọn hàng ─────────

test("groupPriceLabel / stockLabel / variantCountLabel", () => {
  assert.equal(groupPriceLabel({ minPrice: 219_000, maxPrice: 219_000 }), "219.000 ₫");
  assert.equal(groupPriceLabel({ minPrice: 149_000, maxPrice: 219_000 }), "149.000 – 219.000 ₫");
  assert.equal(groupPriceLabel({ minPrice: 0, maxPrice: 0 }), "0 ₫");

  assert.deepEqual(stockLabel(12_345), { text: "Còn 12.345", low: false });
  assert.deepEqual(stockLabel(0), { text: "Hết hàng", low: true });
  assert.deepEqual(stockLabel(-3), { text: "Sổ âm 3", low: true });

  assert.equal(variantCountLabel({ variantCount: 3, product: null }), "3 phân loại");
  assert.equal(variantCountLabel({ variantCount: 1, product: product() }), null);
});

test("sellBlockOf: chưa có quyền / kho trống thì nói rõ, đủ điều kiện thì null", () => {
  assert.equal(sellBlockOf({ hasProducts: true, isOwner: false }, true), null);
  assert.match(sellBlockOf({ hasProducts: true, isOwner: false }, false)!, /chưa được phân quyền/);
  assert.match(sellBlockOf({ hasProducts: false, isOwner: true }, true)!, /bản web/);
  assert.match(sellBlockOf({ hasProducts: false, isOwner: false }, true)!, /Nhờ chủ shop/);
});

// ───────── VietQR ─────────

test("crc16ccitt: giá trị kiểm chuẩn", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
});

test("buildVietQr: đúng khuôn trường, số tiền, nội dung, mã kiểm", () => {
  const qr = buildVietQr({ bankBin: "970436", accountNumber: "1012345678", amount: 587_000, content: "HDABC12345" });
  assert.ok(qr.startsWith("000201010212"));
  assert.ok(qr.includes("0010A000000727"));
  assert.ok(qr.includes("0006970436"));
  assert.ok(qr.includes("01101012345678"));
  assert.ok(qr.includes("0208QRIBFTTA"));
  assert.ok(qr.includes("5303704"));
  assert.ok(qr.includes("5406587000"));
  assert.ok(qr.includes("5802VN"));
  assert.ok(qr.includes("62140810HDABC12345"));
  // Mã kiểm là CRC của cả chuỗi tính đến hết "6304".
  assert.equal(qr.slice(-4), crc16ccitt(qr.slice(0, -4)));
  assert.ok(qr.slice(0, -4).endsWith("6304"));
});

test("buildVietQr: đầu vào sai hình dạng thì ném lỗi (màn bán bắt và hiện câu báo)", () => {
  const ok = { bankBin: "970436", accountNumber: "1012345678", amount: 1000, content: "HD" };
  assert.throws(() => buildVietQr({ ...ok, bankBin: "97043" }));
  assert.throws(() => buildVietQr({ ...ok, accountNumber: "12 34" }));
  assert.throws(() => buildVietQr({ ...ok, amount: 0 }));
  assert.throws(() => buildVietQr({ ...ok, amount: 1.5 }));
});

test("vietQrSafeContent + posTransferContent + tên ngân hàng", () => {
  assert.equal(vietQrSafeContent("Hóa đơn  số 12/đường Đê"), "Hoa don so 12duong De");
  assert.equal(vietQrSafeContent("a".repeat(60)).length, 25);
  // Khóa giỏ của app (mốc giờ + khúc ngẫu nhiên) ra nội dung 10 ký tự chữ hoa + số.
  assert.match(posTransferContent(newCartId()), /^HD[A-Z0-9]{8}$/);
  assert.equal(vietQrBankName("970436"), "Vietcombank");
  assert.equal(vietQrBankName("000000"), "Ngân hàng 000000");
});

// ───────── Nét vẽ mã QR ─────────

test("qrPath: nét vẽ dựng lại đúng từng ô của ma trận, có viền trắng 4 ô", () => {
  const value = buildVietQr({ bankBin: "970436", accountNumber: "1012345678", amount: 230_000, content: "HDMX7GUBA4" });
  const m = qrPath(value)!;
  assert.ok(m.size >= 21);
  assert.equal(m.side, m.size + QR_QUIET * 2);

  // Vẽ lại các thanh "M x y h run v1 h-run z" lên lưới rồi so với ma trận gốc của toqr.
  const grid = new Uint8Array(m.size * m.size);
  for (const [, x, y, run] of m.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(run); i++) grid[(Number(y) - QR_QUIET) * m.size + Number(x) - QR_QUIET + i] += 1;
  }
  const cells = toQR(value, 0);
  assert.equal(cells.length, grid.length);
  for (let i = 0; i < cells.length; i++) assert.equal(grid[i], cells[i] ? 1 : 0, `ô ${i}`);
  // Không còn mảnh nào ngoài các thanh đã đọc.
  assert.equal(m.path.replace(/M\d+ \d+h\d+v1h-\d+z/g, ""), "");
});

test("qrPath: chuỗi quá dài không dựng được mã thì trả null", () => {
  assert.equal(qrPath("x".repeat(5000)), null);
  assert.ok(qrPath("HD") !== null);
});
