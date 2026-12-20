// ============================================================
// DOANH SỐ THEO NGUỒN — thẻ ở Tổng quan (19/12/2026)
// docs/TONG-QUAN-DOANH-SO-THEO-NGUON-KHAO-SAT.md mục 8.4.
//
// Máy chủ trả sẵn, trên từng dòng `ordersByChannel`, phần của hai nhóm nguồn
// (đơn qua tiếp thị liên kết + đơn chờ quyết toán); nhóm "shop tự bán" là phần
// còn lại. Tệp này chỉ CỘNG các dòng đó theo sàn — không tự tính lại doanh thu —
// nên ba nhóm luôn cộng ra đúng "Tổng giá trị SP" của thẻ Tỷ trọng kênh bán.
// Logic thuần, không React, có test ở lib/__tests__/sales-source.test.ts.
// ============================================================

import type { AnalyticsResponse } from "@/lib/api";

export interface SourcePart {
  revenue: number;
  count: number;
  /** Lãi đơn hàng của nhóm: sau giá vốn + phí sàn, CHƯA trừ quảng cáo và chi phí vận hành (cùng số với Lãi/Lỗ thực hiện). */
  profit: number;
}

export interface SourceSplit {
  total: SourcePart;
  /** Đơn sàn đã quyết toán, không có phí tiếp thị liên kết. */
  own: SourcePart;
  /** Đơn có phí tiếp thị liên kết; `fee` = Σ phí đó (bằng lát "Phí tiếp thị liên kết" ở Cơ cấu chi phí). */
  affiliate: SourcePart & { fee: number };
  /** Đơn sàn chưa quyết toán và chưa báo phí — chưa biết nguồn. */
  pending: SourcePart;
}

export interface SalesSourceSummary extends SourceSplit {
  /** Mỗi sàn có đơn trong kỳ một dòng: Shopee → TikTok → Lazada → kênh khác. */
  platforms: (SourceSplit & { channelName: string })[];
}

const PLATFORM_ORDER: readonly string[] = ["SHOPEE", "TIKTOK", "LAZADA"];

function emptySplit(): SourceSplit {
  return {
    total: { revenue: 0, count: 0, profit: 0 },
    own: { revenue: 0, count: 0, profit: 0 },
    affiliate: { revenue: 0, count: 0, profit: 0, fee: 0 },
    pending: { revenue: 0, count: 0, profit: 0 },
  };
}

/**
 * Gom các dòng gian của /api/analytics thành thẻ nguồn. Trả `null` khi máy chủ
 * không gửi phần nguồn (bản máy chủ cũ, hoặc tài khoản không xem được tài chính)
 * — nơi gọi khi đó chỉ hiện biểu đồ theo ngày như cũ. Kỳ không có đơn nào thì
 * trả bộ số 0 (thẻ tự hiện câu "chưa có đơn"), không phải `null`.
 */
export function summarizeSalesSource(
  rows: AnalyticsResponse["ordersByChannel"],
): SalesSourceSummary | null {
  if (rows.some((r) => r.affiliateRevenue === undefined)) return null;
  const all = emptySplit();
  const byPlatform = new Map<string, SourceSplit>();
  for (const r of rows) {
    const p = byPlatform.get(r.channelName) ?? emptySplit();
    for (const s of [all, p]) {
      s.total.revenue += r.revenue;
      s.total.count += r.count;
      s.total.profit += r.profit ?? 0;
      s.affiliate.revenue += r.affiliateRevenue ?? 0;
      s.affiliate.count += r.affiliateCount ?? 0;
      s.affiliate.fee += r.affiliateFee ?? 0;
      s.affiliate.profit += r.affiliateProfit ?? 0;
      s.pending.revenue += r.pendingRevenue ?? 0;
      s.pending.count += r.pendingCount ?? 0;
      s.pending.profit += r.pendingProfit ?? 0;
    }
    byPlatform.set(r.channelName, p);
  }
  // Shop tự bán = phần còn lại, tính SAU khi cộng để không lệch do làm tròn từng dòng.
  for (const s of [all, ...byPlatform.values()]) {
    s.own.revenue = s.total.revenue - s.affiliate.revenue - s.pending.revenue;
    s.own.count = s.total.count - s.affiliate.count - s.pending.count;
    s.own.profit = s.total.profit - s.affiliate.profit - s.pending.profit;
  }
  const names = [
    ...PLATFORM_ORDER.filter((n) => byPlatform.has(n)),
    ...[...byPlatform.keys()].filter((n) => !PLATFORM_ORDER.includes(n)),
  ];
  return {
    ...all,
    platforms: names
      .map((channelName) => ({ channelName, ...byPlatform.get(channelName)! }))
      .filter((p) => p.total.count > 0),
  };
}

/**
 * Chia % một chữ số lẻ sao cho các phần CỘNG LẠI ĐÚNG 100,0 (phương pháp số dư
 * lớn nhất). Làm tròn từng phần riêng thì hay ra 99,9 hoặc 100,1 — đúng kiểu
 * con số khiến khách hỏi "sao không đủ 100 %". Phần âm coi như 0; tổng 0 → mọi phần 0.
 */
export function splitPercent(parts: number[]): number[] {
  const clean = parts.map((v) => (v > 0 ? v : 0));
  const total = clean.reduce((s, v) => s + v, 0);
  if (total <= 0) return parts.map(() => 0);
  const exact = clean.map((v) => (v / total) * 1000);
  const floors = exact.map(Math.floor);
  let left = 1000 - floors.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, rest: v - Math.floor(v) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors.map((v) => v / 10);
}

/** "37,5" — % một chữ số lẻ kiểu Việt; số tròn bỏ ",0". */
export function formatPct(v: number): string {
  return v.toLocaleString("vi-VN", { maximumFractionDigits: 1 });
}
