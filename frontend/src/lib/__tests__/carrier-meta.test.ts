// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/carrier-meta.test.ts"
// Ô LỌC HÃNG VẬN CHUYỂN của màn Đơn hàng (19/12/2026): tên hãng kèm số đơn; khóa của ô lọc phải trùng khóa
// máy chủ trả trong carrierCounts (backend/src/services/order-list-counts.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

import { CARRIER_META, CARRIER_OPTIONS, carrierOptionLabel } from "../carrier-meta";

test("có số thì hiện trong ngoặc, chấm ngăn nghìn; số 0 vẫn hiện", () => {
  assert.equal(carrierOptionLabel("SPX Express", 100), "SPX Express (100)");
  assert.equal(carrierOptionLabel("J&T Express", 12345), "J&T Express (12.345)");
  assert.equal(carrierOptionLabel("BEST Express", 0), "BEST Express (0)");
});

test("chưa có số (đang tải, máy chủ cũ) thì chỉ hiện tên", () => {
  assert.equal(carrierOptionLabel("SPX Express", undefined), "SPX Express");
});

test("ô lọc: Hỏa tốc đứng đầu, rồi đủ mọi hãng theo thứ tự cố định, Hãng khác cuối", () => {
  const values = CARRIER_OPTIONS.map((o) => o.value);
  assert.equal(values[0], "EXPRESS");
  assert.deepEqual(values.slice(1), Object.keys(CARRIER_META));
  assert.equal(values[values.length - 1], "KHAC");
});
