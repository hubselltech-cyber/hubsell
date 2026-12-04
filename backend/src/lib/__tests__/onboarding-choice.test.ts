// Mốc "khách mới" của màn chào hai lựa chọn (04/12/2026) — anh Trung: "chỉ áp dụng cho khách mới sau thời điểm push".
import { afterEach, describe, expect, it } from "vitest";

import { onboardingChoiceFrom, seesOnboardingChoice } from "../onboarding-choice";

describe("seesOnboardingChoice", () => {
  const from = new Date("2026-12-04T13:30:00+07:00");

  it("đăng ký trước mốc → khách cũ, giữ màn cũ", () => {
    expect(seesOnboardingChoice(new Date("2026-12-04T13:29:59+07:00"), from)).toBe(false);
    expect(seesOnboardingChoice(new Date("2026-10-19T09:00:00+07:00"), from)).toBe(false);
  });

  it("đăng ký đúng mốc hoặc sau mốc → khách mới, thấy màn chọn", () => {
    expect(seesOnboardingChoice(new Date("2026-12-04T13:30:00+07:00"), from)).toBe(true);
    expect(seesOnboardingChoice(new Date("2026-12-05T08:00:00+07:00"), from)).toBe(true);
  });

  it("không biết ngày đăng ký → coi như khách cũ (không đổi màn oan)", () => {
    expect(seesOnboardingChoice(null, from)).toBe(false);
    expect(seesOnboardingChoice(undefined, from)).toBe(false);
  });
});

describe("onboardingChoiceFrom", () => {
  const saved = process.env.ONBOARDING_CHOICE_FROM;
  afterEach(() => {
    if (saved === undefined) delete process.env.ONBOARDING_CHOICE_FROM;
    else process.env.ONBOARDING_CHOICE_FROM = saved;
  });

  it("không đặt env → mốc mặc định 13:30 ngày 04/12/2026 giờ Việt Nam", () => {
    delete process.env.ONBOARDING_CHOICE_FROM;
    expect(onboardingChoiceFrom().toISOString()).toBe("2026-12-04T06:30:00.000Z");
  });

  it("env dời được mốc; giá trị sai thì dùng mốc mặc định", () => {
    process.env.ONBOARDING_CHOICE_FROM = "2026-12-10T00:00:00+07:00";
    expect(onboardingChoiceFrom().toISOString()).toBe("2026-12-09T17:00:00.000Z");
    process.env.ONBOARDING_CHOICE_FROM = "không phải ngày";
    expect(onboardingChoiceFrom().toISOString()).toBe("2026-12-04T06:30:00.000Z");
  });
});
