// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/return-label.test.ts"
// NHÃN HOÀN / TRẢ có dấu hoàn một phần của Shopee (18/12/2026): chỉ đổi chữ + màu, không đổi số.
import assert from "node:assert/strict";
import { test } from "node:test";

import { displayReturnType, returnTypeLabel } from "../return-label";

test("sàn chưa trả dấu / báo false → chữ y như trước", () => {
  for (const adjusted of [undefined, null, false]) {
    assert.equal(returnTypeLabel("REFUND_ONLY", adjusted), "Hoàn tiền 100%");
    assert.equal(returnTypeLabel("PARTIAL_REFUND", adjusted), "Hoàn 1 phần");
    assert.equal(returnTypeLabel("PARTIAL_RETURN", adjusted), "Trả 1 phần SP");
    assert.equal(returnTypeLabel("FULL_RETURN", adjusted), "Hoàn toàn bộ");
  }
});

test("sàn báo hạ số tiền hoàn: chỉ hoàn tiền → Hoàn 1 phần; trả hàng → Trả hàng · hoàn 1 phần", () => {
  assert.equal(returnTypeLabel("REFUND_ONLY", true), "Hoàn 1 phần");
  assert.equal(returnTypeLabel("FULL_RETURN", true), "Trả hàng · hoàn 1 phần");
});

test("đã là hoàn / trả một phần thì dấu của sàn không đổi chữ", () => {
  assert.equal(returnTypeLabel("PARTIAL_REFUND", true), "Hoàn 1 phần");
  assert.equal(returnTypeLabel("PARTIAL_RETURN", true), "Trả 1 phần SP");
});

test("màu: chỉ 'Hoàn tiền 100%' có dấu mới chuyển sang màu của 'Hoàn 1 phần'", () => {
  assert.equal(displayReturnType("REFUND_ONLY", true), "PARTIAL_REFUND");
  assert.equal(displayReturnType("FULL_RETURN", true), "FULL_RETURN");
  assert.equal(displayReturnType("REFUND_ONLY", false), "REFUND_ONLY");
});
