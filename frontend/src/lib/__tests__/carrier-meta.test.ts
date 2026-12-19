// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/carrier-meta.test.ts"
// Ô LỌC HÃNG VẬN CHUYỂN của màn Đơn hàng (19/12/2026): khóa của từng dòng phải trùng khóa máy chủ trả trong
// carrierCounts (backend/src/services/order-list-counts.ts) — lệch một chữ là dòng đó mất số.
import assert from "node:assert/strict";
import { test } from "node:test";

import { CARRIER_META, CARRIER_OPTIONS } from "../carrier-meta";

test("ô lọc: Hỏa tốc đứng đầu, rồi đủ mọi hãng theo thứ tự cố định, Hãng khác cuối", () => {
  const values = CARRIER_OPTIONS.map((o) => o.value);
  assert.equal(values[0], "EXPRESS");
  assert.deepEqual(values.slice(1), Object.keys(CARRIER_META));
  assert.equal(values[values.length - 1], "KHAC");
});

test("khóa hãng khớp enum Carrier của máy chủ", () => {
  assert.deepEqual(Object.keys(CARRIER_META), ["SPX", "GHTK", "GHN", "JT", "VIETTEL_POST", "NINJA_VAN", "BEST", "KHAC"]);
});
