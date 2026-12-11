/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildGroups,
  estimateLabelWidth,
  isOut,
  linkState,
  overExport,
  overExportText,
  replaceGroupRows,
  selectChipWidth,
  selectGridColumns,
  sellingPriceText,
  stockAfter,
  stockShown,
} from "../stock-view";
import type { ProductDto } from "../../types/api";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/stock-view.test.ts
 *
 * Luật đọc một dòng tồn kho trên app — tách khỏi StockPage 11/12/2026, các ca dưới đây ghi lại đúng nết cũ.
 */
const sku = (id: string, over: Partial<ProductDto> = {}): ProductDto => ({
  id,
  skuCode: id.toUpperCase(),
  productName: "Túi thơm",
  imageUrl: null,
  quantityInStock: 10,
  holdQuantity: 0,
  availableToSell: 10,
  isLowStock: false,
  variantName: id,
  groupKey: "tui-thom",
  ...over,
});

test("hết hàng = tồn trừ đang giữ không còn gì; trạng thái đẩy tồn lên sàn", () => {
  assert.equal(isOut(sku("a", { quantityInStock: 5, holdQuantity: 5 })), true);
  assert.equal(isOut(sku("a", { quantityInStock: 5, holdQuantity: 4 })), false);
  assert.equal(linkState(sku("a")), "unlinked");
  assert.equal(linkState(sku("a", { channelLinks: [{ shopName: "A", channelName: "SHOPEE", stockSyncEnabled: false }] })), "off");
  assert.equal(linkState(sku("a", { channelLinks: [{ shopName: "A", channelName: "SHOPEE", stockSyncEnabled: true }] })), "on");
});

test("số tồn sau nhập / xuất theo cách shop đang xem + vị trí không bán", () => {
  const legacy = sku("a");
  assert.equal(stockAfter(legacy, 5, "IMPORT", false), 15);
  assert.equal(stockAfter(legacy, 5, "EXPORT", false), 5);
  assert.equal(stockAfter(legacy, 5, "IMPORT", true), 10, "cách cũ: kệ không bán không đổi tồn bán");

  const onHand = sku("b", { stockModel: "ON_HAND", onHand: 14, heldQuantity: 4 });
  assert.equal(stockShown(onHand), 14);
  assert.equal(stockAfter(onHand, 5, "IMPORT", true), 19, "hàng trong kho: kệ nào cũng là hàng trong kho");
  assert.equal(stockAfter(onHand, 5, "EXPORT", false), 9);
});

test("xuất quá phần chưa có đơn giữ thì chặn, kèm câu theo cách xem", () => {
  const legacy = sku("a", { quantityInStock: 3 });
  assert.equal(overExport(legacy, 4, "EXPORT", false), true);
  assert.equal(overExport(legacy, 3, "EXPORT", false), false);
  assert.equal(overExport(legacy, 4, "IMPORT", false), false);
  assert.equal(overExport(legacy, 4, "EXPORT", true), false);
  assert.equal(overExportText(legacy), "Kho chỉ còn 3");
  assert.equal(
    overExportText(sku("b", { quantityInStock: 3, stockModel: "ON_HAND", onHand: 7, heldQuantity: 4 })),
    "Xuất được tối đa 3 (giữ 4 cho đơn)"
  );
});

test("gom dòng thành mẫu: giữ thứ tự, bỏ bản lặp, đếm tổng phân loại khi đang lọc", () => {
  const items = [
    sku("a", { imageUrl: null }),
    sku("b", { imageUrl: "b.jpg" }),
    sku("a"),
    sku("don", { groupKey: null, productName: "Thẻ cảm ơn", variantName: null }),
  ];
  const groups = buildGroups(items, { "tui-thom": 6 });
  assert.deepEqual(
    groups.map((g) => [g.key, g.name, g.rows.length, g.totalRows, g.imageUrl]),
    [
      ["tui-thom", "Túi thơm", 2, 6, "b.jpg"],
      ["don", "Thẻ cảm ơn", 1, 1, null],
    ]
  );
});

test("thay các dòng của một mẫu đúng chỗ cũ: dòng xóa biến mất, dòng thêm chen vào", () => {
  const before = sku("truoc", { groupKey: "khac-1" });
  const after = sku("sau", { groupKey: "khac-2" });
  const items = [before, sku("a"), sku("b"), sku("c"), after];
  const fresh = [sku("a", { productName: "Túi thơm mới" }), sku("c"), sku("d")];
  const next = replaceGroupRows(items, new Set(["a", "b", "c"]), fresh);
  assert.deepEqual(
    next.map((x) => x.id),
    ["truoc", "a", "c", "d", "sau"]
  );
  assert.equal(next[1].productName, "Túi thơm mới");

  // Xóa hết phân loại của mẫu: mẫu biến mất, phần còn lại nguyên thứ tự.
  assert.deepEqual(
    replaceGroupRows(items, new Set(["a", "b", "c"]), []).map((x) => x.id),
    ["truoc", "sau"]
  );
  // Mẫu không nằm trong danh sách đang xem: giữ nguyên (cùng mảng).
  assert.equal(replaceGroupRows(items, new Set(["khong-co"]), fresh), items);
});

test("lưới ô chọn: 3 cột khi nhãn vừa một dòng, 2 cột khi vừa ba dòng, 1 cột khi dài hơn — không ca nào phải cắt chữ", () => {
  const cols = (label: string, note: string, width: number, fontScale = 1) =>
    selectGridColumns(estimateLabelWidth(label), note.length, width, fontScale);
  // Màn 390 (bề ngang nội dung 358).
  assert.equal(cols("Trắng hồng", "Tồn 27 +50", 358), 3);
  assert.equal(cols("Hồng trái cây", "Tồn 27", 358), 2);
  assert.equal(cols("Size XXXL (85-95kg) form rộng oversize", "Tồn 27", 358), 2);
  assert.equal(cols("Size XXXL (85-95kg) form rộng oversize", "Tồn 27", 288), 2);
  assert.equal(cols("Xanh rêu phối xám khói phản quang, Size XXXL (85-95kg) form rộng oversize", "Tồn 27", 358), 1);
  // Mã viết HOA rộng hơn chữ thường cùng số ký tự: 11 chữ thường vừa 3 cột, 11 chữ hoa thì không.
  assert.equal(cols("xanh nhat ab", "Tồn 1", 358), 3);
  assert.equal(cols("COMBOXLDENM", "Tồn 1", 358), 2);
  // Màn 320 (288): nhãn ngắn nhưng dòng số dài quá ô 3 cột → 2 cột.
  assert.equal(cols("XL", "Tồn 12", 288), 3);
  assert.equal(cols("XL", "Bán 1.469.000", 288), 2);
  // Cỡ chữ hệ thống 1,3×: cùng nhãn ở màn 390 không còn vừa 3 cột.
  assert.equal(cols("Trắng hồng", "Tồn 27 +50", 358, 1.3), 2);
  // Bề ngang ô làm tròn xuống: ba ô + hai khe không bao giờ rộng hơn hộp (rộng hơn là ô cuối rớt hàng).
  assert.equal(selectChipWidth(358, 3), 114);
  assert.equal(selectChipWidth(288, 2), 140);
  assert.equal(selectChipWidth(288, 1), 288);
  assert.ok(selectChipWidth(359, 3) * 3 + 16 <= 359);
});

test("giá bán trên thẻ: một giá khi bằng nhau, khoảng khi lệch, dòng chưa đặt giá không kéo về 0", () => {
  assert.equal(sellingPriceText([{ sellingPrice: "99000" }, { sellingPrice: "99000.00" }]), "99.000 ₫");
  assert.equal(sellingPriceText([{ sellingPrice: "129000" }, { sellingPrice: 89000 }]), "89.000 – 129.000 ₫");
  assert.equal(sellingPriceText([{ sellingPrice: "0" }, { sellingPrice: "45000" }]), "45.000 ₫");
  assert.equal(sellingPriceText([{ sellingPrice: "1250000" }]), "1.250.000 ₫");
  // Cả mẫu chưa đặt giá, hoặc máy chủ không trả trường này → null (thẻ hiện số phân loại như trước).
  assert.equal(sellingPriceText([{ sellingPrice: "0" }, { sellingPrice: 0 }]), null);
  assert.equal(sellingPriceText([{}, {}]), null);
  assert.equal(sellingPriceText([]), null);
});
