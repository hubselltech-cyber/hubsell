/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { refundAdjustedBadge, returnBadge } from "../labels";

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

test("Shopee báo hạ số tiền hoàn → nhãn thêm Hoàn 1 phần; false / thiếu → không nhãn", () => {
  assert.equal(refundAdjustedBadge({ returnRefundAdjusted: true })?.label, "Hoàn 1 phần");
  assert.equal(refundAdjustedBadge({ returnRefundAdjusted: false }), null);
  assert.equal(refundAdjustedBadge({ returnRefundAdjusted: null }), null);
  assert.equal(refundAdjustedBadge({}), null);
});

test("nhãn thêm không thay nhãn hoàn / trả sẵn có", () => {
  const o = { returnStatus: "NONE" as const, returnSolution: "REFUND_ONLY" as const, returnRefundAdjusted: true };
  assert.equal(returnBadge(o)?.label, "Chỉ hoàn tiền");
  assert.equal(refundAdjustedBadge(o)?.label, "Hoàn 1 phần");
});
