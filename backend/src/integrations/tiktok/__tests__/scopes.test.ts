import { describe, expect, it } from "vitest";

import { TIKTOK_PRODUCT_WRITE_SCOPE_AT, TIKTOK_PROMOTION_WRITE_SCOPE_AT, tiktokNeedsReauthForPromotion, tiktokNeedsReauthForStockPush } from "../scopes";

describe("tiktokNeedsReauthForStockPush", () => {
  it("gian TikTok chưa ghi mốc ủy quyền = cũ → cần kết nối lại", () => {
    expect(tiktokNeedsReauthForStockPush({ channelName: "TIKTOK", authorizedAt: null })).toBe(
      true
    );
  });

  it("gian TikTok ủy quyền trước mốc bật Product Modify → cần kết nối lại", () => {
    const before = new Date(TIKTOK_PRODUCT_WRITE_SCOPE_AT.getTime() - 60_000);
    expect(tiktokNeedsReauthForStockPush({ channelName: "TIKTOK", authorizedAt: before })).toBe(
      true
    );
  });

  it("gian TikTok ủy quyền sau mốc → không cần", () => {
    const after = new Date(TIKTOK_PRODUCT_WRITE_SCOPE_AT.getTime() + 60_000);
    expect(tiktokNeedsReauthForStockPush({ channelName: "TIKTOK", authorizedAt: after })).toBe(
      false
    );
  });

  it("Shopee/Lazada không bao giờ cần, kể cả chưa có mốc", () => {
    expect(tiktokNeedsReauthForStockPush({ channelName: "SHOPEE", authorizedAt: null })).toBe(
      false
    );
    expect(tiktokNeedsReauthForStockPush({ channelName: "LAZADA", authorizedAt: null })).toBe(
      false
    );
  });
});

describe("tiktokNeedsReauthForPromotion — quyền tạo khuyến mãi bật 25/12/2026", () => {
  it("gian TikTok ủy quyền trước mốc (kể cả đã có quyền sửa tồn) hoặc chưa ghi mốc → cần kết nối lại", () => {
    const afterStockScope = new Date(TIKTOK_PRODUCT_WRITE_SCOPE_AT.getTime() + 86_400_000);
    expect(tiktokNeedsReauthForStockPush({ channelName: "TIKTOK", authorizedAt: afterStockScope })).toBe(false);
    expect(tiktokNeedsReauthForPromotion({ channelName: "TIKTOK", authorizedAt: afterStockScope })).toBe(true);
    expect(tiktokNeedsReauthForPromotion({ channelName: "TIKTOK", authorizedAt: null })).toBe(true);
  });

  it("gian TikTok ủy quyền sau mốc → đủ quyền", () => {
    const after = new Date(TIKTOK_PROMOTION_WRITE_SCOPE_AT.getTime() + 60_000);
    expect(tiktokNeedsReauthForPromotion({ channelName: "TIKTOK", authorizedAt: after })).toBe(false);
  });

  it("sàn khác không bao giờ cần", () => {
    expect(tiktokNeedsReauthForPromotion({ channelName: "SHOPEE", authorizedAt: null })).toBe(false);
  });
});
