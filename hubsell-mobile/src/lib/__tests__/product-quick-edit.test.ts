/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_QUICK_FILL,
  applyQuickFill,
  buildPricePayload,
  cleanQuickInput,
  costChangesByPrice,
  emptyQuickDraft,
  fillFields,
  moneyChange,
  moneyNotes,
  ownCostConflicts,
  pendingSummary,
  quickChanges,
  savedSummary,
  stockQty,
  variantsById,
  withQuickValue,
} from "../product-quick-edit";
import { accessOf } from "../permissions";
import type { AuthUser, ProductGroupDto, ProductGroupVariantDto } from "../../types/api";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/product-quick-edit.test.ts
 *
 * Hộp sửa nhanh Tồn · Giá bán · Giá vốn ở Kho › Tồn kho (11/12/2026). Mẫu thử dựng theo ảnh khách gửi:
 * "Túi thơm treo tủ" 3 quy cách × nhiều màu, mỗi quy cách một giá.
 */
const variant = (id: string, over: Partial<ProductGroupVariantDto> = {}): ProductGroupVariantDto => ({
  id,
  skuCode: `TT-${id.toUpperCase()}`,
  variantName: id,
  sellingPrice: 30000,
  costPrice: 18000,
  quantityInStock: 10,
  linkedChannels: 0,
  ownCosts: [],
  ...over,
});

const detail = (variants: ProductGroupVariantDto[], over: Partial<ProductGroupDto> = {}): ProductGroupDto => ({
  anchorId: variants[0].id,
  productName: "Túi thơm treo tủ",
  imageUrl: null,
  variants,
  costPriceHidden: false,
  addMax: 100,
  ...over,
});

const A = variant("a");
const B = variant("b");
const C = variant("c", { sellingPrice: 85000, costPrice: 52000 });
const D = detail([A, B, C]);
const IDS = ["a", "b", "c"];

test("ô số chỉ giữ chữ số, bỏ số 0 đứng đầu, cắt theo trần của trường", () => {
  assert.equal(cleanQuickInput("stock", "1.2a3"), "123");
  assert.equal(cleanQuickInput("stock", "123456789"), "1234567");
  assert.equal(cleanQuickInput("price", "35.000 ₫"), "35000");
  assert.equal(cleanQuickInput("price", "007"), "7");
  assert.equal(cleanQuickInput("cost", "0"), "0");
});

test("số lượng nhập / xuất: ô trống và 0 đều là không đổi", () => {
  let d = emptyQuickDraft();
  assert.equal(stockQty(d, "a"), 0);
  d = withQuickValue(d, "stock", "a", "0");
  assert.equal(stockQty(d, "a"), 0);
  d = withQuickValue(d, "stock", "a", "50");
  assert.equal(stockQty(d, "a"), 50);
});

test("giá: gõ lại đúng giá đang có là không đổi; gõ 0 là đặt giá về 0", () => {
  let d = emptyQuickDraft();
  assert.equal(moneyChange(d, "price", A), null);
  d = withQuickValue(d, "price", "a", "30.000");
  assert.equal(moneyChange(d, "price", A), null);
  d = withQuickValue(d, "price", "a", "35.000");
  assert.equal(moneyChange(d, "price", A), 35000);
  d = withQuickValue(d, "cost", "a", "0");
  assert.equal(moneyChange(d, "cost", A), 0);
  // Giá vốn chưa nhập (0 / vắng) mà gõ 0 thì vẫn là không đổi.
  assert.equal(moneyChange(withQuickValue(emptyQuickDraft(), "cost", "x", "0"), "cost", variant("x", { costPrice: null })), null);
});

test("thanh điền chung: ô trống giữ nguyên, chỉ ghi vào dòng đang chọn", () => {
  let d = withQuickValue(emptyQuickDraft(), "stock", "c", "5");
  assert.deepEqual(fillFields(EMPTY_QUICK_FILL), []);
  assert.deepEqual(fillFields({ stock: "0", price: "", cost: "" }), []);
  assert.deepEqual(fillFields({ stock: "50", price: "35000", cost: "" }), ["stock", "price"]);

  d = applyQuickFill(d, ["a", "b"], { stock: "50", price: "35000", cost: "" });
  assert.equal(stockQty(d, "a"), 50);
  assert.equal(stockQty(d, "b"), 50);
  assert.equal(stockQty(d, "c"), 5, "dòng ngoài lựa chọn giữ số đã gõ");
  assert.equal(moneyChange(d, "price", B), 35000);
  assert.equal(moneyChange(d, "price", C), null);
  assert.deepEqual(d.cost, {}, "ô Giá vốn để trống → không đụng giá vốn");

  // Điền lượt hai chỉ đổi giá vốn: số lượng và giá bán của lượt một ở lại.
  d = applyQuickFill(d, ["a"], { stock: "", price: "", cost: "20000" });
  assert.equal(stockQty(d, "a"), 50);
  assert.equal(moneyChange(d, "price", A), 35000);
  assert.equal(moneyChange(d, "cost", A), 20000);
});

test("đếm thay đổi + dòng tóm tắt trên nút Lưu", () => {
  const byId = variantsById(D);
  let d = applyQuickFill(emptyQuickDraft(), ["a", "b"], { stock: "50", price: "35000", cost: "20000" });
  d = withQuickValue(d, "price", "c", "85000"); // gõ lại giá cũ → không tính
  const c = quickChanges(d, IDS, byId);
  assert.deepEqual(c.stockIds, ["a", "b"]);
  assert.equal(c.stockQty, 100);
  assert.deepEqual(c.priceIds, ["a", "b"]);
  assert.deepEqual(c.costIds, ["a", "b"]);
  assert.equal(c.total, 6);
  assert.equal(pendingSummary(c, "IMPORT"), "Nhập +100 · 2 phân loại  ·  Giá bán 2  ·  Giá vốn 2");
  assert.equal(pendingSummary(quickChanges(withQuickValue(emptyQuickDraft(), "stock", "a", "3"), IDS, byId), "EXPORT"), "Xuất −3");

  // Chưa tải được mẫu (không có giá): ô giá chưa gõ được nên chỉ đếm phần tồn.
  assert.equal(quickChanges(d, IDS, null).total, 2);
});

test("câu báo sau khi lưu", () => {
  const stock = "Đã nhập 2 phân loại · +100 · phiếu PN-0007";
  assert.equal(savedSummary({ stockSummary: stock, priceCount: 0, costCount: 0, single: false }), stock);
  assert.equal(
    savedSummary({ stockSummary: stock, priceCount: 2, costCount: 2, single: false }),
    `${stock} · đổi giá bán 2 phân loại, giá vốn 2 phân loại`
  );
  assert.equal(savedSummary({ stockSummary: "", priceCount: 7, costCount: 0, single: false }), "Đã lưu giá bán 7 phân loại");
  assert.equal(savedSummary({ stockSummary: "", priceCount: 1, costCount: 1, single: true }), "Đã lưu giá bán, giá vốn");
});

test("thân gửi máy chủ: giữ tên mẫu, chỉ dòng có đổi và trường có đổi", () => {
  assert.equal(buildPricePayload(D, emptyQuickDraft(), IDS), null);
  // Chỉ đổi tồn → không có phần giá để gửi.
  assert.equal(buildPricePayload(D, withQuickValue(emptyQuickDraft(), "stock", "a", "5"), IDS), null);

  let d = applyQuickFill(emptyQuickDraft(), ["a", "b"], { stock: "", price: "35000", cost: "" });
  d = withQuickValue(d, "cost", "b", "20000");
  assert.deepEqual(buildPricePayload(D, d, IDS), {
    productName: "Túi thơm treo tủ",
    variants: [
      { id: "a", sellingPrice: 35000 },
      { id: "b", sellingPrice: 35000, costPrice: 20000 },
    ],
    added: [],
  });

  // Danh sách đang lọc: chỉ các dòng đang hiện mới được gửi, dù bản nháp có số của dòng khác.
  assert.deepEqual(buildPricePayload(D, d, ["a"])?.variants, [{ id: "a", sellingPrice: 35000 }]);

  // Người không thấy tài chính: máy chủ từ chối cả lượt nếu có giá vốn → không bao giờ gửi.
  const hidden = detail([{ ...A, costPrice: undefined }, B], { costPriceHidden: true });
  assert.deepEqual(buildPricePayload(hidden, d, IDS)?.variants, [
    { id: "a", sellingPrice: 35000 },
    { id: "b", sellingPrice: 35000 },
  ]);
});

test("chú thích dưới ô giá: thấp hơn giá vốn (vàng), áp cho SKU sàn đã nối (xám)", () => {
  const linked = variant("l", { linkedChannels: 3 });
  let d = withQuickValue(emptyQuickDraft(), "price", "l", "15000");
  assert.deepEqual(moneyNotes(d, "price", linked), { warn: "Thấp hơn giá vốn" });
  assert.deepEqual(moneyNotes(d, "cost", linked), {}, "ô giá vốn chưa đổi thì không có chú thích");

  d = withQuickValue(emptyQuickDraft(), "cost", "l", "20000");
  assert.deepEqual(moneyNotes(d, "cost", linked), { info: "Áp cho 3 SKU sàn đã nối" });
  d = withQuickValue(d, "cost", "l", "45000");
  assert.deepEqual(moneyNotes(d, "cost", linked), { warn: "Cao hơn giá bán", info: "Áp cho 3 SKU sàn đã nối" });
  // Xóa giá vốn về 0: không kéo theo SKU sàn, không cảnh báo.
  assert.deepEqual(moneyNotes(withQuickValue(d, "cost", "l", "0"), "cost", linked), {});
  // Giá vốn chưa nhập thì giá bán nào cũng không "thấp hơn giá vốn".
  assert.deepEqual(moneyNotes(withQuickValue(emptyQuickDraft(), "price", "n", "1"), "price", variant("n", { costPrice: 0 })), {});
});

test("đổi giá vốn: gom theo giá mới để hỏi ca quà tặng", () => {
  const d = applyQuickFill(emptyQuickDraft(), IDS, { stock: "", price: "", cost: "20000" });
  const payload = buildPricePayload(D, withQuickValue(d, "cost", "c", "60000"), IDS)!;
  assert.deepEqual([...costChangesByPrice(payload)], [
    [20000, ["a", "b"]],
    [60000, ["c"]],
  ]);
});

test("SKU sàn có giá riêng: chỉ hỏi khi lệch CẢ giá kho cũ lẫn giá kho mới", () => {
  const own = (costPrice: number, label: string) => ({ shopName: "Gian A", channelName: "SHOPEE", label, costPrice });
  const withOwn = detail([
    variant("a", { linkedChannels: 3, ownCosts: [own(18000, "trùng giá cũ"), own(20000, "trùng giá mới"), own(25000, "lệch")] }),
    variant("b", { linkedChannels: 1, ownCosts: [own(99000, "lệch nhưng dòng không đổi giá")] }),
    variant("c", { linkedChannels: 1, ownCosts: [own(40000, "kho xóa giá về 0")] }),
  ]);
  let d = withQuickValue(emptyQuickDraft(), "cost", "a", "20000");
  d = withQuickValue(d, "cost", "c", "0");
  const conflicts = ownCostConflicts(withOwn, buildPricePayload(withOwn, d, IDS)!);
  assert.deepEqual(
    conflicts.map((x) => [x.skuCode, x.label, x.ownCost, x.newCost]),
    [["TT-A", "lệch", 25000, 20000]]
  );
});

test("quyền: sửa giá cần lá warehouse.products, giá vốn cần thêm nhánh finance", () => {
  const staff = (permissions: string[]) => accessOf({ role: "SALES", permissions } as unknown as AuthUser);
  const owner = accessOf({ role: "ADMIN", permissions: [] } as unknown as AuthUser);
  assert.deepEqual([owner.productEdit, owner.productCost], [true, true]);
  // Nhân viên chỉ có quyền Đơn hàng: vào được Tồn kho để nhập / xuất, không sửa giá.
  const orders = staff(["orders"]);
  assert.deepEqual([orders.stock, orders.productEdit, orders.productCost], [true, false, false]);
  const warehouse = staff(["warehouse.products"]);
  assert.deepEqual([warehouse.productEdit, warehouse.productCost], [true, false]);
  // Một lá bất kỳ của nhánh finance là thấy giá vốn (canSeeFinancials của máy chủ).
  assert.deepEqual(
    [staff(["warehouse.products", "finance.analytics"]).productCost, staff(["warehouse.pos", "finance.cost-prices"]).productEdit],
    [true, false]
  );
});
