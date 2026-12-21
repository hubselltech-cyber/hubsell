// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/history-loading.test.ts"
// Dòng báo "Đang tải đơn cũ" trên báo cáo (lát 3.10c): chỉ hiện khi kỳ đang xem thật sự
// chạm vùng gian chưa nạp — không báo thừa ở kỳ đã đủ, không sót ở kỳ còn thiếu.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Channel, ChannelHistoryProgress } from "@/lib/api";

import { channelsStillLoading, isHistoryLoading } from "../history-loading";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime();
const day = (n: number) => new Date(NOW - n * DAY);

/** `h` = null: máy chủ không trả `history` (đời cũ). Mặc định: đang nạp đơn, đã có 15 ngày gần nhất trên 90. */
function shop(id: string, channelName: Channel["channelName"], h: Partial<ChannelHistoryProgress> | null = {}): Channel {
  return {
    id,
    channelName,
    shopName: `Gian ${id}`,
    history: h
      ? { phase: "orders", coveredFromAt: day(15).toISOString(), targetAt: day(90).toISOString(), ordersPercent: 16, stalled: false, ...h }
      : undefined,
  } as Channel;
}
const range = (fromDaysAgo: number, toDaysAgo: number) => ({ from: day(fromDaysAgo), to: day(toDaysAgo) });
const ids = (r: { orders: Channel[]; fees: Channel[] }) => ({ orders: r.orders.map((c) => c.id), fees: r.fees.map((c) => c.id) });

test("isHistoryLoading: chỉ pha đơn và pha phí", () => {
  assert.equal(isHistoryLoading(undefined), false);
  for (const [phase, want] of [["none", false], ["orders", true], ["fees", true], ["done", false]] as const) {
    assert.equal(isHistoryLoading({ phase, coveredFromAt: null, targetAt: null, ordersPercent: 0, stalled: false }), want);
  }
});

test("kỳ nằm trọn trong phần ĐÃ nạp → không báo", () => {
  const r = channelsStillLoading([shop("a", "TIKTOK")], range(7, 0));
  assert.deepEqual(ids(r), { orders: [], fees: [] });
});

test("kỳ chạm vùng CHƯA nạp → báo gian đó", () => {
  const r = channelsStillLoading([shop("a", "TIKTOK")], range(30, 0));
  assert.deepEqual(ids(r), { orders: ["a"], fees: [] });
});

test("gian không có mốc / đã xong / BE đời cũ không trả history → không báo", () => {
  const list = [shop("a", "TIKTOK", { phase: "done" }), shop("b", "SHOPEE", { phase: "none" }), shop("c", "LAZADA", null)];
  assert.deepEqual(ids(channelsStillLoading(list, range(60, 0))), { orders: [], fees: [] });
});

test("bộ lọc sàn / gian: chỉ báo gian đang được xem", () => {
  const list = [shop("a", "TIKTOK"), shop("b", "SHOPEE")];
  assert.deepEqual(ids(channelsStillLoading(list, range(30, 0), { channelName: "SHOPEE" })).orders, ["b"]);
  assert.deepEqual(ids(channelsStillLoading(list, range(30, 0), { channelName: "TIKTOK", channelId: "a" })).orders, ["a"]);
  assert.deepEqual(ids(channelsStillLoading(list, range(30, 0), { channelName: "LAZADA" })).orders, []);
  assert.deepEqual(ids(channelsStillLoading(list, range(30, 0), { channelName: "", channelId: "" })).orders, ["a", "b"]);
});

test("pha phí: đơn đã đủ → không vào nhóm đơn, vào nhóm phí khi kỳ chạm vùng nạp", () => {
  const fees = shop("a", "TIKTOK", { phase: "fees", coveredFromAt: day(90).toISOString(), ordersPercent: 100 });
  assert.deepEqual(ids(channelsStillLoading([fees], range(30, 0))), { orders: [], fees: ["a"] });
});

test("kỳ nằm trọn TRƯỚC đích (xa hơn 90 ngày Hubsell nạp) → không báo", () => {
  assert.deepEqual(ids(channelsStillLoading([shop("a", "TIKTOK")], range(200, 120))), { orders: [], fees: [] });
});
