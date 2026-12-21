// Gian đang nạp đơn cũ theo MỐC (lát 3.10c, docs/DONG-BO-GIAI-DOAN-3.md mục 10.9) — phần
// THUẦN, không React, để test bằng node:test (src/lib/__tests__/history-loading.test.ts).
import type { Channel, ChannelFilterQuery, ChannelHistoryProgress } from "@/lib/api";
import type { DateRange } from "@/lib/date-range";

/** Gian còn việc nạp theo mốc (đơn hoặc phí thật). */
export const isHistoryLoading = (h?: ChannelHistoryProgress): boolean => h?.phase === "orders" || h?.phase === "fees";

/** "dd/mm" theo lịch địa phương của người xem (báo cáo cũng lọc theo lịch này). */
export function historyDayMonth(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/**
 * Gian nào làm kỳ đang xem CHƯA ĐỦ số: thuộc bộ lọc và
 *   · đang nạp ĐƠN mà kỳ bắt đầu trước mốc đã nạp tới (vùng chưa nạp nằm trong kỳ), hoặc
 *   · đang nạp PHÍ THẬT mà kỳ chạm vùng nạp (đơn đã đủ, phí còn là số ước tính).
 * Kỳ nằm trọn TRƯỚC đích (xa hơn phần Hubsell hứa nạp) thì không báo: dòng báo không giúp gì.
 */
export function channelsStillLoading(
  channels: Channel[],
  range: DateRange,
  filter?: ChannelFilterQuery
): { orders: Channel[]; fees: Channel[] } {
  const inFilter = (c: Channel) =>
    (!filter?.channelName || c.channelName === filter.channelName) && (!filter?.channelId || c.id === filter.channelId);
  const from = range.from.getTime();
  const orders: Channel[] = [];
  const fees: Channel[] = [];
  for (const c of channels) {
    const h = c.history;
    if (!h || !inFilter(c) || !isHistoryLoading(h) || !h.coveredFromAt || !h.targetAt) continue;
    if (range.to.getTime() < new Date(h.targetAt).getTime()) continue;
    if (h.phase === "orders") {
      if (from < new Date(h.coveredFromAt).getTime()) orders.push(c);
    } else {
      fees.push(c);
    }
  }
  return { orders, fees };
}
