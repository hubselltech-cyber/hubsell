/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_PRODUCT_DRAFT,
  PRODUCT_MONEY_DIGITS,
  PRODUCT_SKU_MAX,
  PRODUCT_STOCK_DIGITS,
  buildProductPayload,
  cleanSku,
  digitsOnly,
  markProductAdded,
  takeProductAdded,
  validateProduct,
  type ProductDraft,
} from "../product-new";
import { accessOf } from "../permissions";
import type { AuthUser } from "../../types/api";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/product-new.test.ts
 *
 * Màn "Thêm sản phẩm" trên app (04/12/2026): luật ô nhập + thân gửi máy chủ. Luật chép từ
 * backend/src/services/listing-copy/manual.ts (parseManualListing) — đổi ở đó thì đổi ở đây.
 */
const draft = (over: Partial<ProductDraft> = {}): ProductDraft => ({
  title: "Áo thun trắng",
  sku: "AO-THUN-01",
  price: "120000",
  stock: "30",
  cost: "70000",
  ...over,
});

test("bản nháp đủ ba ô bắt buộc thì không có lỗi", () => {
  assert.deepEqual(validateProduct(draft()), {});
  // Tồn và giá vốn để trống vẫn lưu được.
  assert.deepEqual(validateProduct(draft({ stock: "", cost: "" })), {});
});

test("ô trống: báo đúng ô, đúng chữ", () => {
  assert.deepEqual(validateProduct(EMPTY_PRODUCT_DRAFT), {
    title: "Nhập tên sản phẩm",
    sku: "Nhập mã SKU",
    price: "Giá bán phải lớn hơn 0",
  });
  assert.deepEqual(validateProduct(draft({ title: "   " })), { title: "Nhập tên sản phẩm" });
});

test("mã SKU: 6–50 ký tự, chỉ chữ không dấu / số / - _ .", () => {
  assert.equal(validateProduct(draft({ sku: "AO-01" })).sku, "Mã SKU cần ít nhất 6 ký tự");
  assert.equal(validateProduct(draft({ sku: "ABC123" })).sku, undefined);
  assert.equal(validateProduct(draft({ sku: "a.b_c-1" })).sku, undefined);
  assert.equal(validateProduct(draft({ sku: "A".repeat(50) })).sku, undefined);
  for (const bad of ["ÁO-THUN-01", "AO/THUN/01", "AO THUN 01", "AO#THUN01"]) {
    assert.match(validateProduct(draft({ sku: bad })).sku ?? "", /chỉ gồm/, bad);
  }
});

test("giá bán: 0, rỗng đều bị chặn", () => {
  assert.equal(validateProduct(draft({ price: "" })).price, "Giá bán phải lớn hơn 0");
  assert.equal(validateProduct(draft({ price: "0" })).price, "Giá bán phải lớn hơn 0");
  assert.equal(validateProduct(draft({ price: "1" })).price, undefined);
});

test("digitsOnly: bỏ dấu chấm nghìn, chữ, số 0 đầu; cắt theo trần", () => {
  assert.equal(digitsOnly("120.000", PRODUCT_MONEY_DIGITS), "120000");
  assert.equal(digitsOnly("12a3 ₫", PRODUCT_MONEY_DIGITS), "123");
  assert.equal(digitsOnly("007", PRODUCT_STOCK_DIGITS), "7");
  assert.equal(digitsOnly("0", PRODUCT_STOCK_DIGITS), "0");
  assert.equal(digitsOnly("000", PRODUCT_STOCK_DIGITS), "0");
  assert.equal(digitsOnly("-5", PRODUCT_STOCK_DIGITS), "5");
  assert.equal(digitsOnly("", PRODUCT_STOCK_DIGITS), "");
  assert.equal(digitsOnly("12345678", PRODUCT_STOCK_DIGITS), "123456");
  assert.equal(digitsOnly("99999999999999", PRODUCT_MONEY_DIGITS), "9999999999");
});

test("cleanSku: bỏ khoảng trắng, cắt 50 ký tự, giữ ký tự lạ để báo lỗi", () => {
  assert.equal(cleanSku(" AO THUN 01 "), "AOTHUN01");
  assert.equal(cleanSku("A".repeat(80)).length, PRODUCT_SKU_MAX);
  assert.equal(cleanSku("ÁO#01"), "ÁO#01");
});

test("thân gửi: đúng khuôn web, một dòng không phân loại", () => {
  assert.deepEqual(buildProductPayload(draft({ title: "  Áo thun trắng  " }), { allowCost: true }), {
    title: "Áo thun trắng",
    description: "",
    images: [],
    descriptionImages: [],
    weightGrams: null,
    dimensionsCm: null,
    options: [],
    variants: [{ sku: "AO-THUN-01", name: "", price: 120000, stock: 30, imageUrl: null }],
    costPrice: 70000,
  });
});

test("thân gửi: ô trống — tồn 0, giá vốn null; giá vốn 0 là có nhập", () => {
  const p = buildProductPayload(draft({ stock: "", cost: "" }), { allowCost: true });
  assert.equal(p.variants[0].stock, 0);
  assert.equal(p.costPrice, null);
  assert.equal(buildProductPayload(draft({ cost: "0" }), { allowCost: true }).costPrice, 0);
});

test("người không thấy tài chính: không gửi giá vốn dù ô có chữ", () => {
  assert.equal(buildProductPayload(draft(), { allowCost: false }).costPrice, null);
});

test("tên quá dài bị cắt 255 ký tự", () => {
  assert.equal(buildProductPayload(draft({ title: "x".repeat(400) }), { allowCost: true }).title.length, 255);
});

test("dấu vừa thêm sản phẩm: lấy ra một lần rồi hết", () => {
  assert.equal(takeProductAdded(), null);
  markProductAdded("Áo thun trắng");
  assert.equal(takeProductAdded(), "Áo thun trắng");
  assert.equal(takeProductAdded(), null);
});

test("cửa quyền nút Thêm sản phẩm: chủ shop + nhân viên có lá operations.copy-listing", () => {
  const staff = (permissions: string[]) => ({ role: "SALES", permissions }) as unknown as AuthUser;
  assert.equal(accessOf({ role: "ADMIN", permissions: [] } as unknown as AuthUser).productCreate, true);
  assert.equal(accessOf(staff(["operations.copy-listing"])).productCreate, true);
  // Có quyền kho mà không có lá tạo sản phẩm: thấy Tồn kho, không có nút (máy chủ sẽ trả 403).
  assert.equal(accessOf(staff(["warehouse.products", "orders"])).productCreate, false);
  assert.equal(accessOf(staff(["warehouse.pos"])).productCreate, false);
});
