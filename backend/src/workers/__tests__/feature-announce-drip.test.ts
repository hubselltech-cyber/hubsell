import { describe, expect, it } from "vitest";
import { DRIP, dripBudget, FEATURE_KIND_PREFIX, pauseKind } from "../feature-announce-drip";
import { ANNOUNCE_FEATURES } from "../../services/feature-announce";

/** Giờ VN → Date (VN = UTC+7). */
const vn = (iso: string) => new Date(`${iso}+07:00`);

describe("dripBudget — gửi nốt thư báo tính năng mỗi ngày một lô", () => {
  it("trước giờ gửi buổi sáng: chưa gửi", () => {
    expect(dripBudget({ now: vn("2026-11-07T08:59:00"), sentToday: 0, pausedToday: false })).toBe(0);
  });

  it("từ giờ gửi: được cả lô trong ngày", () => {
    expect(dripBudget({ now: vn("2026-11-07T09:00:00"), sentToday: 0, pausedToday: false })).toBe(DRIP.perDay);
  });

  it("đã gửi một phần trong ngày (khởi động lại giữa chừng): chỉ gửi nốt phần còn lại", () => {
    expect(dripBudget({ now: vn("2026-11-07T14:00:00"), sentToday: 20, pausedToday: false })).toBe(DRIP.perDay - 20);
  });

  it("06/11 đã gửi tay 51 thư: hôm đó không gửi thêm", () => {
    expect(dripBudget({ now: vn("2026-11-06T17:00:00"), sentToday: 51, pausedToday: false })).toBe(0);
  });

  it("hôm nay đã gặp thư lỗi (Zoho chặn): nghỉ tới mai", () => {
    expect(dripBudget({ now: vn("2026-11-07T15:00:00"), sentToday: 3, pausedToday: true })).toBe(0);
  });

  it("quá hạn đợt gửi: thôi hẳn (đọc hạn từ DRIP.until, không gõ ngày tay)", () => {
    const next = new Date(`${DRIP.until}T10:00:00+07:00`);
    next.setUTCDate(next.getUTCDate() + 1);
    expect(dripBudget({ now: next, sentToday: 0, pausedToday: false })).toBe(0);
    expect(dripBudget({ now: vn(`${DRIP.until}T23:30:00`), sentToday: 0, pausedToday: false })).toBe(DRIP.perDay);
  });

  it("đợt đang chạy phải là một thư có trong ANNOUNCE_FEATURES (16/12: Lãi lỗ đơn hàng)", () => {
    expect(DRIP.feature).toBe("order-pnl");
    expect(ANNOUNCE_FEATURES[DRIP.feature]?.kind).toBe("feature-order-pnl");
  });

  it("hạn mức ngày đếm chung: vé của mọi đợt thư tính năng đều mang tiền tố, vé nghỉ thì không", () => {
    for (const f of Object.values(ANNOUNCE_FEATURES)) {
      expect(f.kind.startsWith(FEATURE_KIND_PREFIX)).toBe(true);
      expect(pauseKind(f.kind, "2026-12-16").startsWith(FEATURE_KIND_PREFIX)).toBe(false);
    }
  });

  it("dấu nghỉ theo ngày VN, khác kind vé gửi thư", () => {
    expect(pauseKind("feature-mobile-1-4-2", "2026-11-07")).toBe("drip-pause:feature-mobile-1-4-2:2026-11-07");
  });
});
