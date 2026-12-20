// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/sales-source.test.ts"
// THẺ "DOANH SỐ THEO NGUỒN" ở Tổng quan (19/12/2026): ba nhóm phải cộng ra đúng tổng của trang, % phải đủ 100,0.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AnalyticsResponse } from "@/lib/api";
import { formatPct, splitPercent, summarizeSalesSource } from "../sales-source";

type Row = AnalyticsResponse["ordersByChannel"][number];

const row = (o: Partial<Row>): Row => ({
  channelId: "c",
  channelName: "SHOPEE",
  shopName: "Gian",
  count: 0,
  revenue: 0,
  profit: 0,
  affiliateCount: 0,
  affiliateRevenue: 0,
  affiliateFee: 0,
  affiliateProfit: 0,
  pendingCount: 0,
  pendingRevenue: 0,
  pendingProfit: 0,
  ...o,
});

describe("summarizeSalesSource", () => {
  const rows: Row[] = [
    row({ channelId: "t1", channelName: "TIKTOK", count: 10, revenue: 2_000_000, profit: 640_000, affiliateCount: 6, affiliateRevenue: 1_300_000, affiliateFee: 78_000, affiliateProfit: 290_000, pendingCount: 3, pendingRevenue: 500_000, pendingProfit: 280_000 }),
    row({ channelId: "s1", channelName: "SHOPEE", count: 8, revenue: 1_600_000, profit: 510_000, affiliateCount: 3, affiliateRevenue: 610_000, affiliateFee: 24_400, affiliateProfit: 150_000, pendingCount: 1, pendingRevenue: 190_000, pendingProfit: 100_000 }),
    row({ channelId: "s2", channelName: "SHOPEE", count: 4, revenue: 900_000, profit: 480_000, pendingCount: 4, pendingRevenue: 900_000, pendingProfit: 480_000 }),
    // Gian lỗ: lãi âm vẫn cộng đúng.
    row({ channelId: "o1", channelName: "OFFLINE", count: 2, revenue: 300_000, profit: -20_000 }),
  ];
  const s = summarizeSalesSource(rows)!;

  it("ba nhóm cộng lại đúng tổng — cả kỳ và từng sàn", () => {
    for (const p of [s, ...s.platforms]) {
      assert.equal(p.own.revenue + p.affiliate.revenue + p.pending.revenue, p.total.revenue);
      assert.equal(p.own.count + p.affiliate.count + p.pending.count, p.total.count);
      assert.equal(p.own.profit + p.affiliate.profit + p.pending.profit, p.total.profit);
    }
    assert.deepEqual(s.total, { revenue: 4_800_000, count: 24, profit: 1_610_000 });
    assert.deepEqual(s.affiliate, { revenue: 1_910_000, count: 9, profit: 440_000, fee: 102_400 });
    assert.deepEqual(s.pending, { revenue: 1_590_000, count: 8, profit: 860_000 });
    assert.deepEqual(s.own, { revenue: 1_300_000, count: 7, profit: 310_000 });
  });

  it("gộp hai gian cùng sàn; thứ tự Shopee → TikTok → Lazada → kênh khác; sàn không có đơn không hiện", () => {
    assert.deepEqual(s.platforms.map((p) => p.channelName), ["SHOPEE", "TIKTOK", "OFFLINE"]);
    assert.deepEqual(s.platforms[0].total, { revenue: 2_500_000, count: 12, profit: 990_000 });
    assert.deepEqual(s.platforms[0].pending, { revenue: 1_090_000, count: 5, profit: 580_000 });
    // Bán tại cửa hàng: không phí liên kết, đã quyết toán → tất cả là shop tự bán.
    assert.deepEqual(s.platforms[2].own, { revenue: 300_000, count: 2, profit: -20_000 });
  });

  it("máy chủ cũ / tài khoản không xem tài chính (thiếu trường nguồn) → null; kỳ không có đơn → bộ số 0", () => {
    assert.equal(summarizeSalesSource([{ channelId: "c", channelName: "SHOPEE", shopName: "G", count: 1, revenue: 1 }]), null);
    const empty = summarizeSalesSource([])!;
    assert.deepEqual(empty.total, { revenue: 0, count: 0, profit: 0 });
    assert.deepEqual(empty.platforms, []);
  });
});

describe("splitPercent — luôn cộng đúng 100,0", () => {
  it("ba phần bằng nhau không ra 99,9", () => {
    const p = splitPercent([1, 1, 1]);
    assert.deepEqual(p, [33.4, 33.3, 33.3]);
    assert.equal(Math.round(p.reduce((a, b) => a + b, 0) * 10), 1000);
  });

  it("số thật 7–10 chữ số", () => {
    for (const parts of [
      [13_920_000, 9_680_000, 0],
      [1_234_567_890, 987_654_321, 5],
      [1, 999_999_999, 1],
      [66_176_000_000, 29_640_000_000, 12_345_678],
    ]) {
      const p = splitPercent(parts);
      assert.equal(Math.round(p.reduce((a, b) => a + b, 0) * 10), 1000);
      for (const v of p) assert.ok(v >= 0);
    }
  });

  it("tổng 0 hoặc có phần âm (sàn hoàn phí) không vỡ", () => {
    assert.deepEqual(splitPercent([0, 0, 0]), [0, 0, 0]);
    assert.deepEqual(splitPercent([100, -5, 0]), [100, 0, 0]);
  });
});

describe("formatPct", () => {
  it("dấu phẩy thập phân, bỏ ,0", () => {
    assert.equal(formatPct(37.5), "37,5");
    assert.equal(formatPct(100), "100");
    assert.equal(formatPct(0), "0");
  });
});
