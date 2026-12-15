/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { returnBadge } from "../labels";

test("khách giữ hàng, không kiện nào về → Chỉ hoàn tiền", () => {
  assert.equal(returnBadge({ returnStatus: "NONE", returnSolution: "REFUND_ONLY" })?.label, "Chỉ hoàn tiền");
});

test("đơn trả hàng → nhãn tình trạng kho, không phải Chỉ hoàn tiền", () => {
  assert.equal(returnBadge({ returnStatus: "AWAITING", returnSolution: "RETURN_REFUND" })?.label, "Chờ hàng về");
});

test("kho đã cầm kiện thì tin kho", () => {
  assert.equal(returnBadge({ returnStatus: "RECEIVED", returnSolution: "REFUND_ONLY" })?.label, "Đã nhận · chờ nhập kho");
});

test("đơn không hoàn / máy chủ cũ không gửi trường → không nhãn", () => {
  assert.equal(returnBadge({ returnStatus: "NONE", returnSolution: null }), null);
  assert.equal(returnBadge({ returnStatus: "NONE" }), null);
});
