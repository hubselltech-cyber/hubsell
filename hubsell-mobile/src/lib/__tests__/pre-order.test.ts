/// <reference types="node" />
// HÀNG ĐẶT TRƯỚC + HẠN GỬI trên app (18/12/2026) — bản chép tay từ backend/src/lib/pre-order.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRE_ORDER_FILTERS, preOrderShipBy, shipByLabel, shipByLeftText, shipByState } from "../pre-order";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 18, 10, 0, 0);
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

test("đơn thường / chưa có hạn / đã rời tay shop: không có dòng hạn gửi", () => {
  assert.equal(preOrderShipBy({ isPreOrder: false, shipByAt: at(DAY), shippingStatus: "PENDING" }, NOW), null);
  assert.equal(preOrderShipBy({ shipByAt: at(DAY), shippingStatus: "PENDING" }, NOW), null);
  assert.equal(preOrderShipBy({ isPreOrder: true, shipByAt: null, shippingStatus: "PENDING" }, NOW), null);
  assert.equal(preOrderShipBy({ isPreOrder: true, shipByAt: at(DAY), shippingStatus: "DELIVERED" }, NOW), null);
});

test("đơn đặt trước còn xa: chỉ ngày; sắp hết / quá hạn: kèm giờ", () => {
  assert.deepEqual(preOrderShipBy({ isPreOrder: true, shipByAt: at(8 * DAY), shippingStatus: "PENDING" }, NOW), {
    text: "Hạn gửi 26/12 · còn 8 ngày",
    level: "ok",
  });
  assert.deepEqual(preOrderShipBy({ isPreOrder: true, shipByAt: at(5 * HOUR), shippingStatus: "PROCESSED" }, NOW), {
    text: "Hạn gửi 18/12 15:00 · còn 5 giờ",
    level: "soon",
  });
  assert.deepEqual(preOrderShipBy({ isPreOrder: true, shipByAt: at(-3 * HOUR), shippingStatus: "PENDING" }, NOW), {
    text: "Hạn gửi 18/12 07:00 · quá hạn 3 giờ",
    level: "late",
  });
});

test("mức màu và chữ khớp bản máy chủ", () => {
  assert.equal(shipByState({ shipByAt: at(DAY), shippingStatus: "PENDING" }, NOW)?.level, "soon");
  assert.equal(shipByState({ shipByAt: at(DAY + 1), shippingStatus: "PENDING" }, NOW)?.level, "ok");
  assert.equal(shipByLeftText(0), "còn 1 phút");
  assert.equal(shipByLabel(new Date(2026, 0, 5, 9, 7), "soon"), "05/01 09:07");
});

test("mục lọc Loại đơn: mục đầu là không lọc", () => {
  assert.deepEqual(PRE_ORDER_FILTERS.map((f) => f.key), ["", "yes", "no"]);
});
