// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Chú thích ô "Tiền đang giao" khi gian Shopee được cộng phần đơn trả tiền khi nhận hàng đang giao (27/12/2026).
import assert from "node:assert/strict";
import { test } from "node:test";

import { hasCodAmount, hasCodPart, pendingCellTitle, pendingColumnTip } from "../cash-flow-pending";

const SYNCED = "cập nhật 10:22 27/12";
// Intl chèn NO-BREAK SPACE trước ₫ — so chuỗi sau khi đổi về khoảng trắng thường.
const plain = (s: string | undefined) => s?.replace(/\u00a0/g, " ");

test("gian Shopee có đơn COD đang giao: tách số sàn và phần COD (số đo gian thật 27/12)", () => {
  const row = { pendingIncomeSource: "PLATFORM" as const, pendingIncomePlatform: 10_948_360, codInTransit: 8_999_928, codInTransitCount: 17 };
  assert.equal(hasCodPart(row), true);
  assert.equal(hasCodAmount(row), true);
  assert.equal(
    plain(pendingCellTitle(row, SYNCED)),
    "Shopee báo Chưa thanh toán: 10.948.360 ₫\n+ 17 đơn trả tiền khi nhận hàng đang giao: 8.999.928 ₫\ncập nhật 10:22 27/12"
  );
});

test("chưa có mốc cập nhật thì không kéo theo dòng trống", () => {
  const row = { pendingIncomeSource: "PLATFORM" as const, pendingIncomePlatform: 1_000_000, codInTransit: 250_000, codInTransitCount: 1 };
  assert.equal(plain(pendingCellTitle(row, "")), "Shopee báo Chưa thanh toán: 1.000.000 ₫\n+ 1 đơn trả tiền khi nhận hàng đang giao: 250.000 ₫");
});

test("gian được cộng nhưng không có đơn COD nào đang đi: chỉ hiện mốc cập nhật", () => {
  const row = { pendingIncomeSource: "PLATFORM" as const, pendingIncomePlatform: 500_000, codInTransit: 0, codInTransitCount: 0 };
  assert.equal(hasCodPart(row), true);
  assert.equal(hasCodAmount(row), false);
  assert.equal(pendingCellTitle(row, SYNCED), SYNCED);
});

test("máy chủ chưa bật hiện / gian TikTok: như trước, chỉ mốc cập nhật", () => {
  const off = { pendingIncomeSource: "PLATFORM" as const, pendingIncomePlatform: 500_000, codInTransit: null, codInTransitCount: null };
  assert.equal(hasCodPart(off), false);
  assert.equal(pendingCellTitle(off, SYNCED), SYNCED);
  // Máy chủ bản cũ không trả ba trường mới.
  assert.equal(pendingCellTitle({ pendingIncomeSource: "PLATFORM" }, ""), undefined);
});

test("Lazada: giữ câu cũ", () => {
  assert.equal(
    pendingCellTitle({ pendingIncomeSource: "ORDERS" }, SYNCED),
    "Lazada không có số này từ sàn — cộng từ đơn đã giao vận chuyển trong app"
  );
});

test("chú thích tiêu đề cột: chỉ nhắc Shopee cộng thêm khi bảng có gian được cộng", () => {
  assert.ok(!pendingColumnTip(false).includes("trả tiền khi nhận hàng"));
  assert.ok(pendingColumnTip(false).includes("Shopee và TikTok đọc thẳng từ sàn; Lazada"));
  assert.ok(pendingColumnTip(true).includes("Riêng Shopee cộng thêm đơn trả tiền khi nhận hàng đang giao"));
  assert.ok(pendingColumnTip(true).endsWith("Lazada không có số này nên cộng từ đơn trong app."));
});
