/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { outsideCampaignSpend, shopAdsSpend } from "../ads-shop-spend";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/ads-shop-spend.test.ts
 *
 * Ô Chi phí của màn Quảng cáo Shopee hiện số cấp gian khi có tiền ngoài bảng chiến dịch (25/12/2026).
 * Cùng bộ ca với frontend/src/lib/__tests__/ads-shop-spend.test.ts.
 */

test("ca khách 24/12: chiến dịch 361.527, cấp gian 458.506 → thẻ hiện 458.506, ngoài bảng 96.979", () => {
  const r = shopAdsSpend({ spend: 361_527, adSpendTotal: 458_506 });
  assert.deepEqual(r, { total: 458_506, outside: 96_979 });
  assert.equal(r.total - r.outside, 361_527);
});

test("chênh dưới 10.000 đ hoặc dưới 1 % → coi là lệch mốc đồng bộ, giữ số chiến dịch", () => {
  assert.deepEqual(shopAdsSpend({ spend: 500_000, adSpendTotal: 509_999 }), { total: 500_000, outside: 0 });
  // 15.000 đ nhưng chỉ 0,75 % của 2 triệu.
  assert.deepEqual(shopAdsSpend({ spend: 1_985_000, adSpendTotal: 2_000_000 }), { total: 1_985_000, outside: 0 });
  assert.equal(outsideCampaignSpend({ spend: 500_000, adSpendTotal: 510_000 }), 10_000);
});

test("cấp gian thấp hơn tổng chiến dịch (số cấp gian hôm nay về sau) → giữ số chiến dịch, không âm", () => {
  assert.deepEqual(shopAdsSpend({ spend: 176_007, adSpendTotal: 120_000 }), { total: 176_007, outside: 0 });
});

test("chưa có số cấp gian (0 / thiếu / null) → giữ số chiến dịch", () => {
  assert.deepEqual(shopAdsSpend({ spend: 80_000, adSpendTotal: 0 }), { total: 80_000, outside: 0 });
  assert.deepEqual(shopAdsSpend({ spend: 80_000 }), { total: 80_000, outside: 0 });
  assert.deepEqual(shopAdsSpend({ spend: 80_000, adSpendTotal: null }), { total: 80_000, outside: 0 });
});

test("gian chỉ chạy GMV Max cả gian (không chiến dịch nào có số) → thẻ hiện trọn số cấp gian", () => {
  assert.deepEqual(shopAdsSpend({ spend: 0, adSpendTotal: 95_900 }), { total: 95_900, outside: 95_900 });
});

test("số lẻ: hai phần cộng lại đúng bằng số trên thẻ", () => {
  const r = shopAdsSpend({ spend: 361_527.4, adSpendTotal: 458_506 });
  assert.equal(r.total, Math.round(361_527.4) + r.outside);
});
