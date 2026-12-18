// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pre-order.test.ts"
// HÀNG ĐẶT TRƯỚC + HẠN GỬI (18/12/2026): bản hiển thị của web chép tay từ backend/src/lib/pre-order.ts —
// test này giữ cho luật màu, chữ và cách ô "Mọi loại đơn" đổi ra tham số máy chủ không lệch.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ORDER_KIND_OPTIONS,
  SHIP_BY_SOON_MS,
  isOrderKindFilter,
  orderKindParams,
  shipByLeftText,
  shipByState,
} from "../pre-order";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-18T10:00:00Z");
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

test("ô Mọi loại đơn: mỗi mục ra đúng một tham số của máy chủ", () => {
  assert.deepEqual(orderKindParams(""), {});
  assert.deepEqual(orderKindParams("single"), { orderType: "single" });
  assert.deepEqual(orderKindParams("multi"), { orderType: "multi" });
  assert.deepEqual(orderKindParams("preorder"), { preOrder: "yes" });
  assert.deepEqual(orderKindParams("normal"), { preOrder: "no" });
  assert.equal(ORDER_KIND_OPTIONS[0].value, "");
});

test("chế độ xem đã lưu: giá trị cũ single / multi còn dùng được, giá trị lạ bị bỏ", () => {
  for (const v of ["", "single", "multi", "preorder", "normal"]) assert.equal(isOrderKindFilter(v), true);
  for (const v of ["yes", "no", undefined, null, 1]) assert.equal(isOrderKindFilter(v), false);
});

test("hạn gửi: không hạn / đơn đã rời tay shop thì không hiện", () => {
  assert.equal(shipByState({ shipByAt: null, shippingStatus: "PENDING" }, NOW), null);
  assert.equal(shipByState({ shipByAt: at(DAY), shippingStatus: "SHIPPING" }, NOW), null);
  assert.equal(shipByState({ shipByAt: "hong", shippingStatus: "PENDING" }, NOW), null);
});

test("hạn gửi: ba mức còn xa / sắp hết / quá hạn", () => {
  assert.equal(shipByState({ shipByAt: at(12 * DAY), shippingStatus: "PENDING" }, NOW)?.level, "ok");
  assert.equal(shipByState({ shipByAt: at(SHIP_BY_SOON_MS), shippingStatus: "PROCESSED" }, NOW)?.level, "soon");
  assert.equal(shipByState({ shipByAt: at(-1), shippingStatus: "PENDING" }, NOW)?.level, "late");
});

test("chữ còn lại: ngày / giờ / phút, quá hạn", () => {
  assert.equal(shipByLeftText(12 * DAY + 5 * HOUR), "còn 12 ngày");
  assert.equal(shipByLeftText(5 * HOUR), "còn 5 giờ");
  assert.equal(shipByLeftText(20 * 60000), "còn 20 phút");
  assert.equal(shipByLeftText(0), "còn 1 phút");
  assert.equal(shipByLeftText(-3 * HOUR), "quá hạn 3 giờ");
});
