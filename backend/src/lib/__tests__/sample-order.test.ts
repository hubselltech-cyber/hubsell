import { describe, expect, it } from "vitest";

import { sampleOrderChange, tiktokSampleOrderFlag } from "../sample-order";

describe("tiktokSampleOrderFlag", () => {
  it("is_sample_order = true → đơn mẫu", () => {
    expect(tiktokSampleOrderFlag({ is_sample_order: true })).toBe(true);
  });

  it("is_sample_order = false → đơn thường", () => {
    expect(tiktokSampleOrderFlag({ is_sample_order: false })).toBe(false);
  });

  it("order_type mẫu (lệnh chi tiết) → đơn mẫu, kể cả khi thiếu is_sample_order", () => {
    expect(tiktokSampleOrderFlag({ order_type: "SELLER_FUND_FREE_SAMPLE" })).toBe(true);
    expect(tiktokSampleOrderFlag({ order_type: "PLATFORM_SUBSIDY_SAMPLE" })).toBe(true);
    expect(tiktokSampleOrderFlag({ order_type: " seller_fund_free_sample " })).toBe(true);
  });

  it("order_type mẫu thắng is_sample_order = false", () => {
    expect(tiktokSampleOrderFlag({ is_sample_order: false, order_type: "PLATFORM_SUBSIDY_SAMPLE" })).toBe(true);
  });

  it("order_type khác (NORMAL, REPLACEMENT, rỗng) không tự thành đơn mẫu", () => {
    expect(tiktokSampleOrderFlag({ order_type: "NORMAL" })).toBeUndefined();
    expect(tiktokSampleOrderFlag({ order_type: "REPLACEMENT", is_sample_order: false })).toBe(false);
    expect(tiktokSampleOrderFlag({ order_type: "" })).toBeUndefined();
  });

  it("sàn không trả dấu nào → undefined (không đụng cột)", () => {
    expect(tiktokSampleOrderFlag({})).toBeUndefined();
    expect(tiktokSampleOrderFlag({ is_sample_order: null, order_type: null })).toBeUndefined();
  });
});

describe("sampleOrderChange", () => {
  it("chỉ ghi khi khác giá trị đang lưu", () => {
    expect(sampleOrderChange(false, true)).toBe(true);
    expect(sampleOrderChange(true, false)).toBe(false);
    expect(sampleOrderChange(true, true)).toBeUndefined();
    expect(sampleOrderChange(false, false)).toBeUndefined();
  });

  it("sàn không trả dấu → không ghi, kể cả chế độ ghi đủ cột", () => {
    expect(sampleOrderChange(true, undefined)).toBeUndefined();
    expect(sampleOrderChange(true, undefined, true)).toBeUndefined();
  });

  it("chế độ ghi đủ cột (SYNC_WRITE_ALWAYS) ghi cả khi không đổi", () => {
    expect(sampleOrderChange(true, true, true)).toBe(true);
  });
});
