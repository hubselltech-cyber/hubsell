/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankEditRow,
  buildEditPayload,
  cleanVariant,
  dropEditRow,
  editIssues,
  editSavedSummary,
  firstEditBlocker,
  initEditDraft,
  isEditDirty,
  markProductEdited,
  patchEditRow,
  takeProductEdited,
  type ProductEditDraft,
} from "../product-edit";
import type { ProductGroupDto, ProductGroupVariantDto } from "../../types/api";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/product-edit.test.ts
 *
 * Màn Sửa sản phẩm trên app (11/12/2026): tên, tên phân loại + mã SKU, thêm phân loại. Luật chép từ
 * backend/src/services/product-group-edit.ts (planGroupEdit) — đổi ở đó thì đổi ở đây.
 */
const variant = (id: string, over: Partial<ProductGroupVariantDto> = {}): ProductGroupVariantDto => ({
  id,
  skuCode: `AO-${id.toUpperCase()}-01`,
  variantName: id,
  sellingPrice: 120000,
  costPrice: 70000,
  quantityInStock: 5,
  linkedChannels: 0,
  ownCosts: [],
  ...over,
});

const detail = (variants: ProductGroupVariantDto[]): ProductGroupDto => ({
  anchorId: variants[0].id,
  productName: "Áo thun",
  imageUrl: null,
  variants,
  costPriceHidden: false,
  addMax: 100,
});

const TWO = detail([variant("den"), variant("trang")]);
const SINGLE = detail([variant("x", { variantName: null, skuCode: "AO-THUN-01" })]);

const blocker = (d: ProductEditDraft) => firstEditBlocker(d, editIssues(d));

test("mở màn chưa sửa gì: không lỗi, không có gì để lưu", () => {
  const d = initEditDraft(TWO);
  assert.deepEqual(editIssues(d), {});
  assert.equal(blocker(d), null);
  assert.equal(isEditDirty(d, TWO), false);
  assert.deepEqual(buildEditPayload(d, { allowCost: true }), { productName: "Áo thun", variants: [], added: [] });
});

test("đổi tên, tên phân loại, mã SKU: chỉ gửi dòng có đổi và trường có đổi", () => {
  let d = initEditDraft(TWO);
  d = { ...d, productName: "  Áo thun cotton " };
  d = patchEditRow(d, "den", { variantName: "Đen,M" });
  d = patchEditRow(d, "trang", { skuCode: " ao-trang-02 " });
  assert.equal(blocker(d), null);
  assert.equal(isEditDirty(d, TWO), true);
  assert.deepEqual(buildEditPayload(d, { allowCost: true }), {
    productName: "Áo thun cotton",
    variants: [
      { id: "den", variantName: "Đen, M" },
      { id: "trang", skuCode: "ao-trang-02" },
    ],
    added: [],
  });
});

test("làm sạch tên phân loại như máy chủ", () => {
  assert.equal(cleanVariant("Đen,M"), "Đen, M");
  assert.equal(cleanVariant("  Hồng   kiss ,, 5-7kg "), "Hồng kiss, 5-7kg");
  assert.equal(cleanVariant(" , "), "");
});

test("mã SKU đổi chỉ hoa thường coi như không đổi (máy chủ tự viết hoa)", () => {
  const d = patchEditRow(initEditDraft(TWO), "den", { skuCode: "ao-den-01" });
  assert.equal(isEditDirty(d, TWO), false);
});

test("mã cũ ngoài tập ký tự không bị bắt lỗi khi không đổi; đổi thì kiểm", () => {
  const old = detail([variant("a", { skuCode: "MÃ CŨ (1)" }), variant("b")]);
  let d = initEditDraft(old);
  assert.deepEqual(editIssues(d), {});
  d = patchEditRow(d, "a", { skuCode: "MÃ MỚI" });
  assert.equal(editIssues(d).a.sku, "Chỉ chữ không dấu, số, - _ . (tối đa 50 ký tự)");
  assert.equal(blocker(d), "MÃ MỚI: Chỉ chữ không dấu, số, - _ . (tối đa 50 ký tự)");
});

test("lỗi tại ô: thiếu tên sản phẩm, trùng mã, trùng phân loại, mẫu nhiều dòng thiếu tên phân loại", () => {
  let d = initEditDraft(TWO);
  assert.equal(blocker({ ...d, productName: "  " }), "Nhập tên sản phẩm");

  d = patchEditRow(initEditDraft(TWO), "trang", { skuCode: "AO-DEN-01" });
  assert.equal(editIssues(d).trang.sku, "Trùng mã với phân loại khác");
  assert.equal(editIssues(d).den, undefined, "dòng không đổi mã thì không bị gắn lỗi");

  d = patchEditRow(initEditDraft(TWO), "trang", { variantName: "DEN" });
  assert.equal(editIssues(d).trang.variant, "Trùng phân loại khác");

  d = patchEditRow(initEditDraft(TWO), "den", { variantName: " " });
  assert.equal(blocker(d), "AO-DEN-01: Đặt tên phân loại (vd Đen, M)");
});

test("nhắc nhẹ không chặn lưu: mã đang nối SKU sàn, mã ngắn dưới 6 ký tự", () => {
  const linked = detail([variant("a", { linkedChannels: 2 }), variant("b")]);
  let d = patchEditRow(initEditDraft(linked), "a", { skuCode: "AO-MOI-01" });
  assert.match(editIssues(d).a.skuNote ?? "", /Đang nối 2 SKU sàn/);
  assert.equal(blocker(d), null);

  d = patchEditRow(initEditDraft(linked), "b", { skuCode: "AB1" });
  assert.equal(editIssues(d).b.skuNote, "Mã dưới 6 ký tự không đăng được lên TikTok.");
  assert.equal(blocker(d), null);
});

test("thêm phân loại: giá điền sẵn theo dòng cuối, thiếu mã thì chặn, gửi đúng khuôn", () => {
  let d = initEditDraft(TWO);
  const row = blankEditRow(d);
  assert.deepEqual([row.price, row.cost, row.stock], ["120000", "70000", ""]);
  d = { ...d, rows: [...d.rows, row] };
  assert.equal(blocker(d), "Phân loại mới: Đặt tên phân loại (vd Đen, M)");
  d = patchEditRow(d, row.key, { variantName: "Xanh" });
  assert.equal(blocker(d), "Xanh: Nhập mã SKU");
  d = patchEditRow(d, row.key, { skuCode: "AO-XANH-01", stock: "12" });
  assert.equal(blocker(d), null);
  assert.deepEqual(buildEditPayload(d, { allowCost: true }).added, [
    { skuCode: "AO-XANH-01", variantName: "Xanh", sellingPrice: 120000, costPrice: 70000, stock: 12 },
  ]);
  // Người không thấy tài chính: không gửi giá vốn.
  assert.deepEqual(buildEditPayload(d, { allowCost: false }).added, [
    { skuCode: "AO-XANH-01", variantName: "Xanh", sellingPrice: 120000, stock: 12 },
  ]);

  // Dòng mới thứ hai lấy giá của dòng mới thứ nhất (khách vừa sửa).
  d = patchEditRow(d, row.key, { price: "150000", cost: "" });
  const second = blankEditRow(d);
  assert.deepEqual([second.price, second.cost], ["150000", ""]);
  assert.notEqual(second.key, row.key);

  // Bỏ dòng mới → trở lại chưa có gì để lưu.
  assert.equal(isEditDirty(dropEditRow(d, row.key), TWO), false);
  assert.equal(editIssues(patchEditRow(d, row.key, { stock: "1000001" }))[row.key].stock, "Số quá lớn");
});

test("sản phẩm đơn: không bắt tên phân loại; thêm dòng thứ hai thì dòng cũ cũng phải có tên", () => {
  let d = initEditDraft(SINGLE);
  assert.deepEqual(editIssues(d), {});
  const row = { ...blankEditRow(d), variantName: "Trắng", skuCode: "AO-THUN-02" };
  d = { ...d, rows: [...d.rows, row] };
  assert.equal(blocker(d), "AO-THUN-01: Đặt tên phân loại (vd Đen, M)");
  d = patchEditRow(d, "x", { variantName: "Đen" });
  assert.equal(blocker(d), null);
  assert.deepEqual(buildEditPayload(d, { allowCost: true }).variants, [{ id: "x", variantName: "Đen" }]);
});

test("dòng cuối chưa có giá vốn (người không thấy tài chính) → ô giá vốn của dòng mới để trống", () => {
  const hidden = detail([variant("a", { costPrice: undefined }), variant("b", { costPrice: undefined })]);
  assert.equal(blankEditRow(initEditDraft(hidden)).cost, "");
});

test("câu báo + dấu báo cho Tồn kho chỉ lấy được một lần", () => {
  assert.equal(editSavedSummary("Áo thun", 0), "Đã lưu “Áo thun”");
  assert.equal(editSavedSummary("Áo thun", 2), "Đã lưu “Áo thun” · thêm 2 phân loại");
  assert.equal(takeProductEdited(), null);
  markProductEdited({ name: "Áo thun", oldIds: ["den", "trang"], message: "Đã lưu “Áo thun”" });
  assert.deepEqual(takeProductEdited()?.oldIds, ["den", "trang"]);
  assert.equal(takeProductEdited(), null);
});
