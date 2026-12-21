// ============================================================
// TẦNG NẠP LỊCH SỬ THEO MỐC — điều phối một lượt (lát 3.10, workers/history-tier.ts)
//
// Sàn giả + deps giả, không DB. Khóa: gian mới được đặt mốc rồi đọc ngay cửa sổ
// đầu; lượt lỗi không làm mất mốc vừa đặt; bộ đếm sập ghi TRƯỚC khi gọi sàn; sập
// lặp thì hẹp cửa sổ chứ không hạ cờ; chỉ hạ cờ khi cả đơn lẫn phí chạm đích.
// ============================================================
import { describe, expect, it } from "vitest";
import {
  HISTORY_CRASH_NARROW_AFTER,
  HISTORY_ERROR_RETRY_MS,
  HISTORY_PAGE_BUDGET,
  HISTORY_WINDOW_MAX_SEC,
  type HistoryChunkPlan,
  type HistoryWrite,
} from "../../services/history-cursor";
import { runHistoryTier, type HistoryOrdersRead, type HistoryTierChannel, type HistoryTierDeps } from "../history-tier";

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 21, 5, 34, 0);

function channel(over: Partial<HistoryTierChannel> = {}): HistoryTierChannel {
  return {
    id: "c1",
    shopName: "Gian thử",
    channelName: "TIKTOK",
    historyBackfillPending: true,
    historyBackfillAttempts: 0,
    historyTargetAt: null,
    historyStartedAt: null,
    historyCoveredFromAt: null,
    historySettledFromAt: null,
    historyWindowSec: null,
    nextHistorySyncAt: null,
    ...over,
  } as HistoryTierChannel;
}

/** Áp kết quả một lượt lên dòng Channel giả — đúng điều câu UPDATE của processChannel làm. */
function persist(c: HistoryTierChannel, w: HistoryWrite): HistoryTierChannel {
  const n = { ...c } as Record<string, unknown>;
  for (const [k, v] of Object.entries(w)) if (v !== undefined) n[k] = v;
  return n as unknown as HistoryTierChannel;
}

function harness(read: (plan: HistoryChunkPlan) => HistoryOrdersRead | Error, settle: boolean | Error = true) {
  let now = NOW;
  const events: string[] = [];
  const plans: HistoryChunkPlan[] = [];
  const bumps: number[] = [];
  const deps: HistoryTierDeps<HistoryTierChannel> = {
    now: () => (now += 1000),
    readOrders: async (_c, plan) => {
      events.push("read");
      plans.push(plan);
      const r = read(plan);
      if (r instanceof Error) throw r;
      return r;
    },
    settleAll: async () => {
      events.push("settle");
      if (settle instanceof Error) throw settle;
      return settle;
    },
    bumpAttempts: async (_id, n) => {
      events.push("bump");
      bumps.push(n);
    },
    log: (l) => events.push(`log:${l}`),
    warn: (l) => events.push(`warn:${l}`),
  };
  return { deps, events, plans, bumps };
}
const full = (pages = 3): HistoryOrdersRead => ({ complete: true, pages, fetched: pages * 50, created: pages * 10 });

describe("runHistoryTier — một lượt", () => {
  it("gian không có mốc và cờ cũ tắt → không làm gì, không gọi sàn", async () => {
    const h = harness(() => full());
    const w = await runHistoryTier(channel({ historyBackfillPending: false }), h.deps);
    expect(w).toEqual({ nextHistorySyncAt: null });
    expect(h.events).toEqual([]);
  });

  it("gian vừa nối: đặt mốc 90 ngày rồi đọc NGAY cửa sổ 15 ngày gần nhất với ngân sách mặc định", async () => {
    const h = harness(() => full());
    const w = await runHistoryTier(channel(), h.deps);
    expect(h.plans).toHaveLength(1);
    const plan = h.plans[0];
    expect(plan.phase).toBe("orders");
    expect(plan.toSec - plan.fromSec).toBe(HISTORY_WINDOW_MAX_SEC);
    expect(plan.pageBudget).toBe(HISTORY_PAGE_BUDGET);
    expect(plan.toSec - plan.targetSec).toBe(90 * DAY);
    expect(w.historyStartedAt!.getTime() / 1000).toBe(plan.toSec);
    expect(w.historyCoveredFromAt!.getTime() / 1000).toBe(plan.fromSec);
    expect(w.historyBackfillPending).toBe(true); // còn việc → cờ dẫn xuất vẫn bật
    expect(w.nextHistorySyncAt).toBeInstanceOf(Date);
    expect(w.historyBackfillAttempts).toBe(0);
  });

  it("Shopee: cửa sổ đầu chỉ 1 ngày", async () => {
    const h = harness(() => full());
    await runHistoryTier(channel({ channelName: "SHOPEE" }), h.deps);
    expect(h.plans[0].toSec - h.plans[0].fromSec).toBe(DAY);
  });

  it("bộ đếm sập được ghi TRƯỚC khi gọi sàn", async () => {
    const h = harness(() => full());
    await runHistoryTier(channel(), h.deps);
    expect(h.events.filter((e) => e === "bump" || e === "read")).toEqual(["bump", "read"]);
    expect(h.bumps).toEqual([1]);
  });

  it("lượt đầu LỖI (token, sàn chập chờn): mốc vừa đặt vẫn được ghi, chưa phủ gì, hẹn thử lại", async () => {
    const h = harness(() => new Error("token hỏng"));
    const t0 = NOW;
    const w = await runHistoryTier(channel(), h.deps);
    expect(w.historyTargetAt).toBeInstanceOf(Date);
    expect(w.historyCoveredFromAt!.getTime()).toBe(w.historyStartedAt!.getTime());
    expect(w.nextHistorySyncAt!.getTime()).toBeGreaterThanOrEqual(t0 + HISTORY_ERROR_RETRY_MS);
    expect(w.historyBackfillPending).toBe(true);
    expect(h.events.some((e) => e.startsWith("warn:") && e.includes("token hỏng"))).toBe(true);
  });

  it("gian đang nạp dở: đọc đúng cửa sổ kế, KHÔNG đặt lại mốc", async () => {
    const h0 = harness(() => full());
    const c1 = persist(channel(), await runHistoryTier(channel(), h0.deps));
    const h = harness(() => full());
    const w = await runHistoryTier(c1, h.deps);
    expect(w.historyTargetAt).toBeUndefined();
    expect(w.historyStartedAt).toBeUndefined();
    expect(h.plans[0].toSec).toBe(h0.plans[0].fromSec);
  });

  it("lượt trước sập đủ số lần ở cùng mốc → hẹp cửa sổ một nửa, cảnh báo, KHÔNG hạ cờ", async () => {
    const h0 = harness(() => full());
    const armed = persist(channel(), await runHistoryTier(channel(), h0.deps));
    const h = harness(() => full(30));
    const w = await runHistoryTier({ ...armed, historyBackfillAttempts: HISTORY_CRASH_NARROW_AFTER }, h.deps);
    expect(h.plans[0].windowSec).toBe(HISTORY_WINDOW_MAX_SEC / 2);
    expect(h.bumps).toEqual([1]);
    expect(w.historyBackfillPending).toBeUndefined();
    expect(h.events.some((e) => e.startsWith("warn:") && e.includes("KHÔNG hạ cờ"))).toBe(true);
  });

  it("sập chưa tới ngưỡng → đếm tiếp, cửa sổ giữ nguyên", async () => {
    const h0 = harness(() => full());
    const armed = persist(channel(), await runHistoryTier(channel(), h0.deps));
    const h = harness(() => full());
    await runHistoryTier({ ...armed, historyBackfillAttempts: 1 }, h.deps);
    expect(h.bumps).toEqual([2]);
    expect(h.plans[0].windowSec).toBe(HISTORY_WINDOW_MAX_SEC);
  });

  it("cờ cũ được bật lại trên gian đã nạp xong → đặt mốc mới, nạp lại từ đầu", async () => {
    const done = channel({
      historyBackfillPending: true,
      historyTargetAt: new Date(NOW - 200 * DAY * 1000),
      historyStartedAt: new Date(NOW - 110 * DAY * 1000),
      historyCoveredFromAt: new Date(NOW - 200 * DAY * 1000),
      historySettledFromAt: new Date(NOW - 200 * DAY * 1000),
      historyBackfillAttempts: 2,
    });
    const h = harness(() => full());
    const w = await runHistoryTier(done, h.deps);
    expect(w.historyStartedAt!.getTime()).toBeGreaterThan(NOW);
    expect(h.bumps).toEqual([1]); // bộ đếm cũ không tính cho mốc mới
  });
});

describe("runHistoryTier — cả vòng đời", () => {
  async function runAll(
    read: (plan: HistoryChunkPlan, i: number) => HistoryOrdersRead | Error,
    settle: (i: number) => boolean = () => true
  ) {
    let c = channel();
    let i = 0;
    let settles = 0;
    const plans: HistoryChunkPlan[] = [];
    for (; i < 3000; i++) {
      const h = harness((p) => read(p, i), settle(settles));
      c = persist(c, await runHistoryTier(c, h.deps));
      plans.push(...h.plans);
      if (h.events.includes("settle")) settles++;
      if (c.nextHistorySyncAt === null) break;
    }
    return { c, runs: i + 1, plans, settles };
  }

  it("gian nhỏ: 6 lượt đơn + 1 lượt phí → cờ hạ, mốc đơn đúng đích", async () => {
    const { c, runs, plans, settles } = await runAll(() => full());
    expect(plans).toHaveLength(6);
    expect(settles).toBe(1);
    expect(runs).toBe(7);
    expect(c.historyBackfillPending).toBe(false);
    expect(c.historyCoveredFromAt!.getTime()).toBe(c.historyTargetAt!.getTime());
    expect(c.historySettledFromAt!.getTime()).toBe(c.historyTargetAt!.getTime());
  });

  it("gian lớn: lượt nào cũng hết ngân sách → mỗi lượt đúng 40 trang, cửa sổ nối nhau không hở, vẫn về đích", async () => {
    const { c, plans } = await runAll((p) =>
      p.toSec - 6 * 3600 <= p.fromSec
        ? { complete: true, pages: 40, fetched: 2000, created: 2000 }
        : { complete: false, coveredFromSec: p.toSec - 6 * 3600, pages: 40, fetched: 2000, created: 2000 }
    );
    expect(c.historyBackfillPending).toBe(false);
    expect(plans.length).toBe(90 * 4);
    for (let i = 1; i < plans.length; i++) expect(plans[i].toSec).toBe(plans[i - 1].toSec - 6 * 3600);
    for (const p of plans) expect(p.pageBudget).toBe(40);
  });

  it("lỗi xen giữa + lượt phí hỏng một lần → không mất việc, cờ chỉ hạ sau khi phí xong", async () => {
    const { c, settles } = await runAll(
      (_p, i) => (i % 4 === 2 ? new Error("sàn chập chờn") : full()),
      (n) => n >= 1
    );
    expect(settles).toBe(2);
    expect(c.historyBackfillPending).toBe(false);
    expect(c.nextHistorySyncAt).toBeNull();
  });
});
