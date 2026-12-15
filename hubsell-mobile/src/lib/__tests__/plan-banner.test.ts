/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { planBannerOf } from "../../plan/plan-ui";
import type { MyPlanResponse } from "../../types/api";

/** Khách Starter đã trả tiền, kỳ 20:56 15/11 → 20:56 15/12 (giờ VN) — ca thật 15/12/2026. */
function paid(orders: Partial<MyPlanResponse["orders"]> = {}, rest: Partial<MyPlanResponse> = {}): MyPlanResponse {
  return {
    exempt: false,
    hasSubscription: true,
    plan: { id: "p", code: "STARTER", name: "Starter", minOrdersPerMonth: null },
    subscription: { status: "ACTIVE", isTrial: false, currentPeriodEnd: "2027-01-15T13:56:49.000Z", daysLeft: 32 },
    orders: {
      limit: 300,
      used: 241,
      ratio: 241 / 300,
      state: "warn",
      graceDeadline: null,
      cycleStart: "2026-11-15T13:56:49.000Z",
      cycleEnd: "2026-12-15T13:56:49.000Z",
      ...orders,
    },
    expiry: { expired: false, lockDeadline: null, locked: false, graceDays: 7 },
    locked: false,
    lockedReason: null,
    ...rest,
  };
}

const PRICE_WORDS = /₫|giá|phí|thanh toán|nâng gói|gia hạn|mua/i;

test("đã trả tiền, 80%: nêu đúng kỳ, không dọa khóa", () => {
  const b = planBannerOf(paid())!;
  assert.equal(b.lead, "Đã dùng 80% số đơn của kỳ 15/11–15/12 (241/300 đơn)");
  assert.equal(b.detail, "Số đơn đếm lại từ 0 lúc 20:56 ngày 15/12. Trong kỳ, mọi tính năng vẫn dùng bình thường.");
  assert.equal(b.dismissible, true);
});

test("đã trả tiền, vượt: vẫn không dọa khóa", () => {
  const b = planBannerOf(paid({ used: 310, ratio: 310 / 300, state: "over" }))!;
  assert.equal(b.lead, "Đã vượt số đơn của kỳ 15/11–15/12 (310/300 đơn)");
  assert.doesNotMatch(b.detail, /khóa|tháng/);
});

test("đã trả tiền nhưng chưa gia hạn: nêu giờ hết kỳ, không hứa đếm lại từ 0", () => {
  const b = planBannerOf(
    paid({}, { subscription: { status: "ACTIVE", isTrial: false, currentPeriodEnd: "2026-12-15T13:56:49.000Z", daysLeft: 1 } })
  )!;
  assert.equal(b.detail, "Kỳ này kết thúc lúc 20:56 ngày 15/12. Trong kỳ, mọi tính năng vẫn dùng bình thường.");
});

test("sang kỳ mới thì khóa tắt dải đổi, trong cùng kỳ thì giữ", () => {
  const next = { cycleStart: "2026-12-15T13:56:49.000Z", cycleEnd: "2027-01-15T13:56:49.000Z" };
  assert.notEqual(planBannerOf(paid(next))!.key, planBannerOf(paid())!.key);
  assert.equal(planBannerOf(paid({ used: 250, ratio: 250 / 300 }))!.key, planBannerOf(paid())!.key);
});

test("dùng thử và máy chủ cũ (không có kỳ): nêu mốc đầu–cuối tháng, luật khóa mềm giữ nguyên", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-15T03:00:00.000Z") });
  for (const none of [null, undefined]) {
    const b = planBannerOf(paid({ cycleStart: none, cycleEnd: none }))!;
    assert.equal(b.lead, "Đã dùng 80% hạn mức đơn kỳ 01/12–31/12 (241/300 đơn)");
    assert.ok(b.detail.startsWith("Sang tháng mới, số đơn đếm lại từ 0."));
    assert.ok(b.detail.includes("tạm khóa sau 7 ngày"));
  }
  const over = planBannerOf(
    paid({ state: "over", used: 310, cycleStart: null, cycleEnd: null, graceDeadline: "2026-12-20T05:00:00.000Z" })
  )!;
  assert.equal(over.lead, "Đã vượt hạn mức đơn kỳ 01/12–31/12 (310/300 đơn)");
  assert.ok(over.detail.includes("tạm khóa từ ngày 20/12/2026"));
  t.mock.timers.setTime(new Date("2027-02-10T03:00:00.000Z").getTime());
  assert.ok(planBannerOf(paid({ cycleStart: null, cycleEnd: null }))!.lead.includes("kỳ 01/02–28/02"));
});

test("gói tính theo số đơn chưa có kỳ trả tiền: đếm theo tháng nhưng không khóa", () => {
  const b = planBannerOf(
    paid({ cycleStart: null, cycleEnd: null }, { plan: { id: "e", code: "ENTERPRISE", name: "Enterprise", minOrdersPerMonth: 20000 } })
  )!;
  assert.match(b.lead, /kỳ 01\/\d\d–\d\d\/\d\d/);
  assert.equal(b.detail, "Sang tháng mới, số đơn đếm lại từ 0. Trong kỳ, mọi tính năng vẫn dùng bình thường.");
});

test("đang khóa / hết hạn vẫn ưu tiên hơn nhắc số đơn", () => {
  assert.ok(planBannerOf(paid({}, { locked: true }))!.lead.includes("đang tạm khóa"));
  assert.ok(planBannerOf(paid({}, { expiry: { expired: true, lockDeadline: null, locked: false } }))!.lead.includes("sắp tạm khóa"));
});

test("luật kho ứng dụng: không nhắc giá / phí / nơi mua", () => {
  for (const state of ["warn", "over"] as const) {
    const b = planBannerOf(paid({ state }))!;
    assert.doesNotMatch(`${b.lead} ${b.detail}`, PRICE_WORDS);
  }
});
