// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pick-groups.test.ts"
// THỨ TỰ THẺ PHIẾU NHẶT HÀNG (17/12/2026): nhiều phân loại đứng trước, hỏa tốc ra khối riêng ở trên.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PickProductGroup } from "../api";
import { arrangePickGroups, groupOfRow, hasVariantImages } from "../pick-groups";

const group = (baseName: string, variants: number, qty: number, expressQty = 0): PickProductGroup => ({
  key: baseName,
  baseName,
  qty,
  expressQty,
  imageUrl: null,
  variants: Array.from({ length: variants }, (_, i) => ({
    variantName: `PL ${i}`,
    sellerSku: null,
    qty: 1,
    expressQty: 0,
    imageUrl: null,
  })),
});

test("nhiều phân loại trước, bằng nhau thì số lượng nhiều trước, rồi theo tên", () => {
  const r = arrangePickGroups([group("B", 1, 1), group("C", 1, 9), group("D", 4, 4), group("A", 1, 1), group("E", 2, 2)]);
  assert.deepEqual(r.express, []);
  assert.deepEqual(r.rest.map((g) => g.baseName), ["D", "E", "C", "A", "B"]);
});

test("hỏa tốc ra khối riêng dù ít phân loại hơn, trong khối cũng nhiều trước", () => {
  const r = arrangePickGroups([group("Nhiều", 6, 9), group("Gấp 1", 1, 5, 1), group("Gấp 3", 3, 3, 3)]);
  assert.deepEqual(r.express.map((g) => g.baseName), ["Gấp 3", "Gấp 1"]);
  assert.deepEqual(r.rest.map((g) => g.baseName), ["Nhiều"]);
});

test("không làm rơi thẻ nào và không đổi thứ tự mảng gốc", () => {
  const input = [group("A", 1, 1), group("B", 2, 2, 1), group("C", 3, 3)];
  const r = arrangePickGroups(input);
  assert.deepEqual(r.express.length + r.rest.length, 3);
  assert.deepEqual(input.map((g) => g.baseName), ["A", "B", "C"]);
});

test("groupOfRow: dòng SKU thành thẻ một phân loại, mã máy của sàn không in ra", () => {
  const g = groupOfRow({ name: "Áo - M", sku: "1733668291614771234", qty: 3, expressQty: 1, imageUrl: null, baseName: "Áo", variantName: "M", sellerSku: null });
  assert.deepEqual([g.baseName, g.qty, g.expressQty], ["Áo", 3, 1]);
  assert.deepEqual(g.variants, [{ variantName: "M", sellerSku: null, qty: 3, expressQty: 1, imageUrl: null }]);
});

test("hasVariantImages: chỉ đúng khi có từ hai ảnh khác nhau", () => {
  const g = group("A", 2, 2);
  assert.deepEqual(hasVariantImages(g), false);
  g.variants[0].imageUrl = "a.jpg";
  assert.deepEqual(hasVariantImages(g), false);
  g.variants[1].imageUrl = "b.jpg";
  assert.deepEqual(hasVariantImages(g), true);
});
