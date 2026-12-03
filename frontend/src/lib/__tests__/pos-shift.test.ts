// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pos-shift.test.ts"
// BÁN TẠI QUẦY — kết ca + đếm két phía trình duyệt (lát 3, 03/12/2026). Công thức phải khớp máy chủ
// (backend/src/lib/pos-shift.ts — cùng bộ số với backend/src/lib/__tests__/pos-shift.test.ts): lệch là máy chủ
// trả EXPECTED_CHANGED mãi, không kết được ca.
import assert from "node:assert/strict";
import { test } from "node:test";

import { expectedShiftCash, shiftDifference, shiftVerdict } from "../pos-shift";

test("tiền mặt theo sổ = đầu ca + thu − trả lại − lấy ra (cùng bộ số với máy chủ)", () => {
  const shift = { openingCash: 200_000, cashIn: 620_000, cashRefund: 90_000 };
  assert.equal(expectedShiftCash(shift, 0), 730_000);
  assert.equal(expectedShiftCash(shift, 500_000), 230_000);
  // Ca chỉ có trả lại khách: số theo sổ âm (lấy tiền túi ra trả) — vẫn là số hợp lệ gửi máy chủ.
  assert.equal(expectedShiftCash({ openingCash: 0, cashIn: 0, cashRefund: 50_000 }, 0), -50_000);
});

test("chênh lệch và lời đọc: âm = thiếu, dương = thừa, 0 = khớp; số tiền trong lời luôn dương", () => {
  assert.equal(shiftDifference(700_000, 730_000), -30_000);
  assert.equal(shiftDifference(735_000, 730_000), 5_000);
  assert.deepEqual(shiftVerdict(shiftDifference(730_000, 730_000)), { tone: "ok", amount: 0 });
  assert.deepEqual(shiftVerdict(-30_000), { tone: "short", amount: 30_000 });
  assert.deepEqual(shiftVerdict(5_000), { tone: "over", amount: 5_000 });
});
