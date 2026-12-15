// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// Mốc của kỳ đang đếm số đơn trong mọi câu nhắc (15/12/2026 — khách gia hạn sớm tưởng bị đếm sai).
import assert from "node:assert/strict";
import { test } from "node:test";

import { quotaPeriodText } from "../overage";

/** 20:56 15/11 → 20:56 15/12 giờ Việt Nam. */
const cycle = { cycleStart: "2026-11-15T13:56:49.000Z", cycleEnd: "2026-12-15T13:56:49.000Z" };

test("đã trả tiền + có kỳ kế tiếp: nêu hai đầu chu kỳ và giờ đếm lại", () => {
  assert.deepEqual(quotaPeriodText(cycle, "2027-01-15T13:56:49.000Z"), {
    range: "15/11 → 15/12",
    label: "chu kỳ 15/11 → 15/12",
    reset: "Số đơn đếm lại từ 0 lúc 20:56 ngày 15/12.",
  });
});

test("đã trả tiền, chưa gia hạn / không rõ hạn: chỉ nêu giờ kết thúc, không hứa đếm lại", () => {
  for (const end of [cycle.cycleEnd, null, undefined]) {
    assert.equal(quotaPeriodText(cycle, end).reset, "Chu kỳ này kết thúc lúc 20:56 ngày 15/12.");
  }
});

test("đếm theo tháng dương lịch: hai đầu tháng, kể cả tháng 2", () => {
  const none = { cycleStart: null, cycleEnd: null };
  assert.deepEqual(quotaPeriodText(none, null, new Date("2026-12-15T03:00:00.000Z")), {
    range: "01/12 → 31/12",
    label: "tháng này (01/12 → 31/12)",
    reset: "Sang tháng mới, số đơn đếm lại từ 0.",
  });
  assert.equal(quotaPeriodText({}, null, new Date("2027-02-10T03:00:00.000Z")).range, "01/02 → 28/02");
});
