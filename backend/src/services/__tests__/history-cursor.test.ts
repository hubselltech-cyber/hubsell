// ============================================================
// MỐC NẠP LỊCH SỬ — luật thuần (lát 3.10, docs/DONG-BO-GIAI-DOAN-3.md mục 10)
//
// Khóa sáu điều luôn đúng ở mức logic: chưa đọc hết không bao giờ thành xong; mỗi
// lượt là một cửa sổ có giới hạn; đứt thì chạy tiếp đúng mốc; kẹt thì hẹp cửa sổ
// rồi mới đứng mốc — không lặng lẽ bỏ qua. Không DB, không gọi sàn.
// ============================================================
import { describe, expect, it } from "vitest";
import {
  HISTORY_CRASH_NARROW_AFTER,
  HISTORY_ERROR_RETRY_MS,
  HISTORY_FEES_INITIAL_WINDOW_SEC,
  HISTORY_FEES_MIN_WINDOW_SEC,
  HISTORY_INITIAL_WINDOW_SEC,
  HISTORY_MANUAL_DAYS,
  HISTORY_NEXT_DELAY_MS,
  HISTORY_PAGE_BUDGET,
  HISTORY_STALL_RETRY_MS,
  HISTORY_WINDOW_MAX_SEC,
  HISTORY_WINDOW_MIN_SEC,
  applyHistoryWrite,
  armHistory,
  historyAfterError,
  historyCursorScope,
  historyDue,
  historyModeFor,
  historyPhase,
  historyProgress,
  narrowAfterCrashes,
  nextHistoryState,
  planHistoryChunk,
  requestManualHistory,
  type HistoryChunkRead,
  type HistoryState,
  type HistoryWrite,
} from "../history-cursor";

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 21, 5, 34, 0); // lúc nối gian (ms)
const NOW_SEC = NOW / 1000;

const EMPTY: HistoryState = {
  historyTargetAt: null,
  historyStartedAt: null,
  historyCoveredFromAt: null,
  historySettledFromAt: null,
  historyWindowSec: null,
  nextHistorySyncAt: null,
};

/** Áp các cột một lượt ghi lên trạng thái — đúng điều câu UPDATE của worker làm. */
function apply(s: HistoryState, w: HistoryWrite): HistoryState {
  const n = { ...s };
  if (w.historyTargetAt !== undefined) n.historyTargetAt = w.historyTargetAt;
  if (w.historyStartedAt !== undefined) n.historyStartedAt = w.historyStartedAt;
  if (w.historyCoveredFromAt !== undefined) n.historyCoveredFromAt = w.historyCoveredFromAt;
  if (w.historySettledFromAt !== undefined) n.historySettledFromAt = w.historySettledFromAt;
  if (w.historyWindowSec !== undefined) n.historyWindowSec = w.historyWindowSec;
  if (w.nextHistorySyncAt !== undefined) n.nextHistorySyncAt = w.nextHistorySyncAt;
  return n;
}
const armed = (days = 90) => apply(EMPTY, armHistory(NOW, days));
const secOf = (d: Date | null) => (d ? d.getTime() / 1000 : null);

describe("historyModeFor — công tắc nhánh mốc", () => {
  it("mặc định đi nhánh cũ", () => {
    expect(historyModeFor("c1", {})).toBe("legacy");
  });
  it("HISTORY_BACKFILL_MODE=cursor bật cho mọi gian (không phân biệt hoa thường, khoảng trắng)", () => {
    expect(historyModeFor("c1", { HISTORY_BACKFILL_MODE: " Cursor " })).toBe("cursor");
  });
  it("phạm vi nhặt của worker: không bật → null (bỏ câu nhặt); danh sách → mảng; bật chung → all", () => {
    expect(historyCursorScope({})).toBeNull();
    expect(historyCursorScope({ HISTORY_CURSOR_CHANNELS: " , " })).toBeNull();
    expect(historyCursorScope({ HISTORY_CURSOR_CHANNELS: "c1, c2" })).toEqual(["c1", "c2"]);
    expect(historyCursorScope({ HISTORY_BACKFILL_MODE: "cursor", HISTORY_CURSOR_CHANNELS: "c1" })).toBe("all");
  });
  it("chỉ các mã gian trong HISTORY_CURSOR_CHANNELS đi nhánh mốc khi chưa bật chung", () => {
    const env = { HISTORY_CURSOR_CHANNELS: "c1, c2 ,," };
    expect(historyModeFor("c2", env)).toBe("cursor");
    expect(historyModeFor("c3", env)).toBe("legacy");
  });
});

describe("armHistory + historyPhase", () => {
  it("gian chưa đặt mốc → none, không có kế hoạch", () => {
    expect(historyPhase(EMPTY)).toBe("none");
    expect(planHistoryChunk(EMPTY)).toBeNull();
  });
  it("đặt mốc gian mới: đích lùi 90 ngày, mép trên = lúc đặt, đến hạn ngay, cờ dẫn xuất bật", () => {
    const w = armHistory(NOW);
    expect(secOf(w.historyTargetAt!)).toBe(NOW_SEC - 90 * DAY);
    expect(w.historyStartedAt!.getTime()).toBe(NOW);
    expect(w.historyCoveredFromAt!.getTime()).toBe(NOW);
    expect(w.nextHistorySyncAt!.getTime()).toBe(NOW);
    expect(w.historyBackfillPending).toBe(true);
    expect(historyPhase(armed())).toBe("orders");
  });
  it("nút tay lùi 120 ngày", () => {
    expect(secOf(armHistory(NOW, HISTORY_MANUAL_DAYS).historyTargetAt!)).toBe(NOW_SEC - 120 * DAY);
  });
});

describe("planHistoryChunk — cửa sổ một lượt", () => {
  it("lượt đầu: 15 ngày gần nhất, ngân sách mặc định", () => {
    expect(planHistoryChunk(armed())).toEqual({
      phase: "orders",
      fromSec: NOW_SEC - 15 * DAY,
      toSec: NOW_SEC,
      targetSec: NOW_SEC - 90 * DAY,
      windowSec: HISTORY_WINDOW_MAX_SEC,
      pageBudget: HISTORY_PAGE_BUDGET,
    });
  });
  it("cửa sổ cuối không lùi quá đích", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date((NOW_SEC - 85 * DAY) * 1000) };
    const p = planHistoryChunk(s)!;
    expect(p.fromSec).toBe(NOW_SEC - 90 * DAY);
    expect(p.toSec).toBe(NOW_SEC - 85 * DAY);
  });
  it("bề rộng đã hẹp được dùng lại; giá trị hỏng bị kẹp vào [MIN, MAX]", () => {
    expect(planHistoryChunk({ ...armed(), historyWindowSec: 3600 })!.fromSec).toBe(NOW_SEC - 3600);
    expect(planHistoryChunk({ ...armed(), historyWindowSec: 0 })!.windowSec).toBe(HISTORY_WINDOW_MIN_SEC);
    expect(planHistoryChunk({ ...armed(), historyWindowSec: 999 * DAY })!.windowSec).toBe(HISTORY_WINDOW_MAX_SEC);
  });
  it("mốc hỏng (mới hơn mép trên) bị kẹp về mép trên — cửa sổ luôn nằm trong vùng nạp", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date(NOW + 5 * DAY * 1000) };
    expect(planHistoryChunk(s)!.toSec).toBe(NOW_SEC);
  });
});

describe("nextHistoryState — một lượt đọc không lỗi", () => {
  const plan0 = planHistoryChunk(armed())!;
  const later = NOW + 60_000;

  it("đọc hết cửa sổ, vừa đủ ngân sách → mốc lùi tới đầu cửa sổ, bề rộng giữ, quay lại sớm", () => {
    const step = nextHistoryState(plan0, { complete: true, pages: 38 }, later);
    expect(step.outcome).toBe("window-done");
    expect(secOf(step.write.historyCoveredFromAt!)).toBe(plan0.fromSec);
    expect(step.write.historyWindowSec).toBeNull();
    expect(step.write.nextHistorySyncAt!.getTime()).toBe(later + HISTORY_NEXT_DELAY_MS);
    expect(step.write.historyBackfillPending).toBeUndefined();
  });

  it("hết ngân sách giữa cửa sổ, có điểm dừng đã xác nhận → mốc lùi tới điểm dừng", () => {
    const stop = NOW_SEC - 3 * DAY;
    const step = nextHistoryState(plan0, { complete: false, coveredFromSec: stop, pages: 40 }, later);
    expect(step.outcome).toBe("advanced");
    expect(secOf(step.write.historyCoveredFromAt!)).toBe(stop);
    expect(step.write.historyWindowSec).toBeUndefined();
  });

  it("điểm dừng nằm ngoài cửa sổ (không lùi, hoặc cũ hơn đầu dưới) KHÔNG được tin → hẹp cửa sổ", () => {
    for (const bad of [plan0.toSec, plan0.toSec + 10, plan0.fromSec, plan0.fromSec - 1]) {
      const step = nextHistoryState(plan0, { complete: false, coveredFromSec: bad, pages: 40 }, later);
      expect(step.outcome).toBe("narrowed");
      expect(step.write.historyCoveredFromAt).toBeUndefined();
    }
  });

  it("không xác nhận được điểm dừng → mốc ĐỨNG YÊN, cửa sổ hẹp một nửa", () => {
    const step = nextHistoryState(plan0, { complete: false, pages: 40 }, later);
    expect(step.outcome).toBe("narrowed");
    expect(step.write.historyCoveredFromAt).toBeUndefined();
    expect(step.write.historyWindowSec).toBe(HISTORY_WINDOW_MAX_SEC / 2);
  });

  it("cửa sổ đã hẹp nhất mà vẫn không tiến → đứng mốc, thử lại thưa, KHÔNG hạ cờ", () => {
    const plan = planHistoryChunk({ ...armed(), historyWindowSec: HISTORY_WINDOW_MIN_SEC })!;
    const step = nextHistoryState(plan, { complete: false, pages: 40 }, later);
    expect(step.outcome).toBe("stalled");
    expect(step.write.nextHistorySyncAt!.getTime()).toBe(later + HISTORY_STALL_RETRY_MS);
    expect(step.write.historyBackfillPending).toBeUndefined();
    expect(step.write.historyCoveredFromAt).toBeUndefined();
  });

  it("cửa sổ hẹp đọc xong còn dư nửa ngân sách → cửa sổ kế rộng gấp đôi, tới tối đa thì về NULL", () => {
    const narrow = planHistoryChunk({ ...armed(), historyWindowSec: DAY })!;
    expect(nextHistoryState(narrow, { complete: true, pages: 20 }, later).write.historyWindowSec).toBe(2 * DAY);
    expect(nextHistoryState(narrow, { complete: true, pages: 21 }, later).write.historyWindowSec).toBe(DAY);
    const almost = planHistoryChunk({ ...armed(), historyWindowSec: 10 * DAY })!;
    expect(nextHistoryState(almost, { complete: true, pages: 1 }, later).write.historyWindowSec).toBeNull();
  });

  it("đơn chạm đích → sang pha phí ngay, cờ CHƯA hạ", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date((NOW_SEC - 85 * DAY) * 1000) };
    const step = nextHistoryState(planHistoryChunk(s)!, { complete: true, pages: 5 }, later);
    expect(step.outcome).toBe("orders-done");
    expect(step.write.nextHistorySyncAt!.getTime()).toBe(later);
    expect(step.write.historyBackfillPending).toBeUndefined();
    const after = apply(s, step.write);
    expect(historyPhase(after)).toBe("fees");
    // Pha phí bắt đầu ở cửa sổ 1 ngày (lát 3.10d) rồi mới nới dần.
    expect(planHistoryChunk(after)).toMatchObject({ phase: "fees", toSec: NOW_SEC, fromSec: NOW_SEC - DAY });
  });

  it("phí chạm đích → hết việc: hạn về NULL, cờ dẫn xuất hạ", () => {
    const s: HistoryState = {
      ...armed(),
      historyCoveredFromAt: new Date((NOW_SEC - 90 * DAY) * 1000),
      historySettledFromAt: new Date((NOW_SEC - 80 * DAY) * 1000),
    };
    const step = nextHistoryState(planHistoryChunk(s)!, { complete: true, pages: 3 }, later);
    expect(step.outcome).toBe("all-done");
    expect(step.write.nextHistorySyncAt).toBeNull();
    expect(step.write.historyBackfillPending).toBe(false);
    const after = apply(s, step.write);
    expect(historyPhase(after)).toBe("done");
    expect(planHistoryChunk(after)).toBeNull();
  });
});

describe("cả vòng đời — mô phỏng nhiều lượt", () => {
  /** Chạy tới khi hết việc; `read` quyết định mỗi lượt đọc ra gì. Trả số lượt + trạng thái cuối. */
  function run(read: (p: NonNullable<ReturnType<typeof planHistoryChunk>>, i: number) => HistoryChunkRead | "error") {
    let s = armed();
    let now = NOW;
    let runs = 0;
    const cursors: number[] = [];
    for (; runs < 5000; runs++) {
      const plan = planHistoryChunk(s);
      if (!plan) break;
      now += 60_000;
      const r = read(plan, runs);
      s = apply(s, r === "error" ? historyAfterError(now) : nextHistoryState(plan, r, now).write);
      if (plan.phase === "orders") cursors.push(secOf(s.historyCoveredFromAt)!);
    }
    return { s, runs, cursors };
  }

  it("gian nhỏ: mỗi cửa sổ đọc hết → 6 lượt đơn + 9 lượt phí (1, 2, 4, 8 rồi 15 ngày), kết thúc đúng đích", () => {
    const { s, runs } = run(() => ({ complete: true, pages: 2 }));
    expect(runs).toBe(15);
    expect(historyPhase(s)).toBe("done");
    expect(secOf(s.historyCoveredFromAt)).toBe(NOW_SEC - 90 * DAY);
    expect(secOf(s.historySettledFromAt)).toBe(NOW_SEC - 90 * DAY);
    expect(s.nextHistorySyncAt).toBeNull();
  });

  it("gian rất lớn: mỗi lượt chỉ lùi được 2 giờ → mốc giảm ĐỀU, không lượt nào nhảy cóc, vẫn về đích", () => {
    const { s, cursors } = run((p) =>
      p.phase === "fees"
        ? { complete: true, pages: 1 }
        : p.toSec - 7200 <= p.fromSec
          ? { complete: true, pages: 40 }
          : { complete: false, coveredFromSec: p.toSec - 7200, pages: 40 }
    );
    expect(historyPhase(s)).toBe("done");
    expect(cursors.length).toBe(90 * 12); // 90 ngày × 12 lượt / ngày
    for (let i = 1; i < cursors.length; i++) expect(cursors[i - 1] - cursors[i]).toBeLessThanOrEqual(7200);
    expect(cursors[cursors.length - 1]).toBe(NOW_SEC - 90 * DAY);
  });

  it("sàn không cho xác nhận điểm dừng: hẹp dần tới khi cửa sổ vừa ngân sách, rồi nới lại — vẫn về đích", () => {
    // Giả lập: cửa sổ rộng hơn 1 ngày thì không đọc hết trong ngân sách và không có điểm dừng.
    const { s, runs } = run((p) =>
      p.phase === "fees" || p.toSec - p.fromSec <= DAY ? { complete: true, pages: 30 } : { complete: false, pages: 40 }
    );
    expect(historyPhase(s)).toBe("done");
    expect(runs).toBeLessThan(200);
  });

  it("lỗi xen giữa (token, sàn chập chờn) không làm mốc lùi sai và không làm mất việc", () => {
    const { s, cursors } = run((_p, i) => (i % 3 === 1 ? "error" : { complete: true, pages: 2 }));
    expect(historyPhase(s)).toBe("done");
    for (let i = 1; i < cursors.length; i++) expect(cursors[i]).toBeLessThanOrEqual(cursors[i - 1]);
  });

  it("khởi động lại giữa chừng: kế hoạch chỉ phụ thuộc các cột đã ghi → lượt sau đúng cửa sổ kế", () => {
    let s = armed();
    s = apply(s, nextHistoryState(planHistoryChunk(s)!, { complete: true, pages: 2 }, NOW + 1).write);
    const saved = JSON.parse(JSON.stringify(s), (k, v) => (typeof v === "string" && k.endsWith("At") ? new Date(v) : v));
    expect(planHistoryChunk(saved)).toEqual(planHistoryChunk(s));
    expect(planHistoryChunk(saved)!.toSec).toBe(NOW_SEC - 15 * DAY);
  });
});

describe("historyAfterError / narrowAfterCrashes", () => {
  it("lượt lỗi: chỉ dời hạn, không đụng mốc", () => {
    const w = historyAfterError(NOW);
    expect(Object.keys(w).sort()).toEqual(["historyBackfillAttempts", "nextHistorySyncAt"]);
    expect(w.nextHistorySyncAt!.getTime()).toBe(NOW + HISTORY_ERROR_RETRY_MS);
  });
  it("sập chưa tới ngưỡng → không đổi gì", () => {
    expect(narrowAfterCrashes(armed(), HISTORY_CRASH_NARROW_AFTER - 1)).toBeNull();
  });
  it("sập đủ ngưỡng ở cùng mốc → hẹp cửa sổ một nửa, KHÔNG hạ cờ, KHÔNG đụng mốc", () => {
    const w = narrowAfterCrashes(armed(), HISTORY_CRASH_NARROW_AFTER)!;
    expect(w).toEqual({ historyWindowSec: HISTORY_WINDOW_MAX_SEC / 2, historyBackfillAttempts: 0 });
  });
});

describe("historyProgress — số cho giao diện và HQ", () => {
  it("gian không có mốc → coi như đủ", () => {
    expect(historyProgress(EMPTY)).toMatchObject({ phase: "none", ordersPercent: 100, coveredFromAt: null });
  });
  it("vừa đặt mốc → 0 %; lùi 45 / 90 ngày → 50 %; sang pha phí → 100 %", () => {
    expect(historyProgress(armed()).ordersPercent).toBe(0);
    const half = { ...armed(), historyCoveredFromAt: new Date((NOW_SEC - 45 * DAY) * 1000) };
    expect(historyProgress(half)).toMatchObject({ phase: "orders", ordersPercent: 50, stalled: false });
    const fees = { ...armed(), historyCoveredFromAt: new Date((NOW_SEC - 90 * DAY) * 1000) };
    expect(historyProgress(fees)).toMatchObject({ phase: "fees", ordersPercent: 100 });
  });
  it("cửa sổ hẹp nhất mà còn việc → đứng mốc", () => {
    expect(historyProgress({ ...armed(), historyWindowSec: HISTORY_WINDOW_MIN_SEC }).stalled).toBe(true);
  });
});

describe("cửa sổ đầu theo sàn + historyDue", () => {
  it("Shopee bắt đầu hẹp 1 ngày rồi nới gấp đôi khi dư ngân sách; TikTok / Lazada bắt đầu rộng nhất", () => {
    expect(HISTORY_INITIAL_WINDOW_SEC).toEqual({ TIKTOK: null, LAZADA: null, SHOPEE: DAY });
    let s = applyHistoryWrite(EMPTY, armHistory(NOW, 90, HISTORY_INITIAL_WINDOW_SEC.SHOPEE));
    const widths: number[] = [];
    for (let i = 0; i < 40; i++) {
      const plan = planHistoryChunk(s);
      if (!plan || plan.phase !== "orders") break;
      widths.push(plan.toSec - plan.fromSec);
      s = applyHistoryWrite(s, nextHistoryState(plan, { complete: true, pages: 3 }, NOW + i).write);
    }
    expect(widths.slice(0, 5)).toEqual([DAY, 2 * DAY, 4 * DAY, 8 * DAY, 15 * DAY]);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(90 * DAY);
  });

  it("applyHistoryWrite: khóa vắng giữ nguyên, null xóa về NULL", () => {
    const s = applyHistoryWrite(armed(), { historyWindowSec: 3600 });
    expect(s.historyWindowSec).toBe(3600);
    expect(applyHistoryWrite(s, {}).historyWindowSec).toBe(3600);
    expect(applyHistoryWrite(s, { historyWindowSec: null, nextHistorySyncAt: null })).toMatchObject({
      historyWindowSec: null,
      nextHistorySyncAt: null,
    });
  });

  it("historyDue: chỉ gian đi nhánh mốc; có hạn thì so giờ; chưa có hạn mà cờ cũ bật thì đến hạn ngay", () => {
    const on = { HISTORY_BACKFILL_MODE: "cursor" };
    const base = { id: "c1", historyBackfillPending: false, nextHistorySyncAt: null as Date | null };
    expect(historyDue({ ...base, historyBackfillPending: true }, NOW, {})).toBe(false);
    expect(historyDue({ ...base, historyBackfillPending: true }, NOW, on)).toBe(true);
    expect(historyDue(base, NOW, on)).toBe(false);
    expect(historyDue({ ...base, nextHistorySyncAt: new Date(NOW - 1) }, NOW, on)).toBe(true);
    expect(historyDue({ ...base, nextHistorySyncAt: new Date(NOW + 1) }, NOW, on)).toBe(false);
    expect(historyDue({ ...base, nextHistorySyncAt: new Date(NOW - 1) }, NOW, { HISTORY_CURSOR_CHANNELS: "c1" })).toBe(true);
  });
});

describe("historyAdvancedAt — HQ bắt gian đứng mốc (lát 3.10b)", () => {
  const plan0 = planHistoryChunk(armed())!;
  const later = NOW + 5 * 60_000;

  it("đặt mốc tính là một lần lùi", () => {
    expect(armHistory(NOW).historyAdvancedAt!.getTime()).toBe(NOW);
  });
  it("mốc lùi (đọc hết cửa sổ / tới điểm dừng) → ghi lúc lùi", () => {
    expect(nextHistoryState(plan0, { complete: true, pages: 30 }, later).write.historyAdvancedAt!.getTime()).toBe(later);
    const adv = nextHistoryState(plan0, { complete: false, coveredFromSec: plan0.toSec - 3600, pages: 40 }, later);
    expect(adv.write.historyAdvancedAt!.getTime()).toBe(later);
  });
  it("mốc KHÔNG lùi (hẹp cửa sổ, đứng mốc, lỗi, sập) → không đụng, để HQ đếm thời gian đứng", () => {
    expect(nextHistoryState(plan0, { complete: false, pages: 40 }, later).write.historyAdvancedAt).toBeUndefined();
    const min = planHistoryChunk({ ...armed(), historyWindowSec: HISTORY_WINDOW_MIN_SEC })!;
    expect(nextHistoryState(min, { complete: false, pages: 40 }, later).write.historyAdvancedAt).toBeUndefined();
    expect(historyAfterError(later).historyAdvancedAt).toBeUndefined();
    expect(narrowAfterCrashes(armed(), HISTORY_CRASH_NARROW_AFTER)!.historyAdvancedAt).toBeUndefined();
  });
});

describe("requestManualHistory — nút Đồng bộ đơn chỉ xin, worker nạp (lát 3.10c)", () => {
  it("gian chưa có mốc / đã nạp xong → đặt mốc mới lùi 120 ngày, đến hạn ngay", () => {
    for (const s of [EMPTY, { ...armed(), historyCoveredFromAt: new Date(NOW - 90 * DAY * 1000), historySettledFromAt: new Date(NOW - 90 * DAY * 1000), nextHistorySyncAt: null }]) {
      const later = NOW + 7 * DAY * 1000;
      const r = requestManualHistory(s, later, DAY);
      expect(r.restarted).toBe(true);
      expect(r.write.historyTargetAt!.getTime()).toBe(later - HISTORY_MANUAL_DAYS * DAY * 1000);
      expect(r.write.historyStartedAt!.getTime()).toBe(later);
      expect(r.write.nextHistorySyncAt!.getTime()).toBe(later);
      expect(r.write.historyWindowSec).toBe(DAY);
      expect(r.write.historyBackfillPending).toBe(true);
    }
  });
  it("gian đang nạp dở và đã đến hạn → không ghi gì (bấm nhiều lần không làm lại từ đầu)", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date(NOW - 30 * DAY * 1000) };
    expect(requestManualHistory(s, NOW + 1000)).toEqual({ write: {}, restarted: false });
  });
  it("gian đang nạp dở nhưng hẹn xa (đứng mốc / vừa lỗi) → chỉ kéo hạn về ngay, mốc giữ nguyên", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date(NOW - 30 * DAY * 1000), nextHistorySyncAt: new Date(NOW + 6 * 3600_000) };
    const r = requestManualHistory(s, NOW + 1000);
    expect(r.restarted).toBe(false);
    expect(r.write).toEqual({ nextHistorySyncAt: new Date(NOW + 1000) });
  });
});

describe("pha phí (lát 3.10d) — cửa sổ theo bản kê", () => {
  const feesState = (windowSec: number | null = HISTORY_FEES_INITIAL_WINDOW_SEC): HistoryState => ({
    ...armed(),
    historyCoveredFromAt: new Date((NOW_SEC - 90 * DAY) * 1000),
    historyWindowSec: windowSec,
  });
  const later = NOW + 60_000;

  it("đơn chạm đích → cửa sổ pha phí bắt đầu ở 1 ngày", () => {
    const s = { ...armed(), historyCoveredFromAt: new Date((NOW_SEC - 85 * DAY) * 1000) };
    const step = nextHistoryState(planHistoryChunk(s)!, { complete: true, pages: 5 }, later);
    expect(step.write.historyWindowSec).toBe(HISTORY_FEES_INITIAL_WINDOW_SEC);
    expect(planHistoryChunk(apply(s, step.write))).toMatchObject({ phase: "fees", fromSec: NOW_SEC - DAY, toSec: NOW_SEC });
  });

  it("cửa sổ phí không bao giờ hẹp dưới 1 ngày (một bản kê là đơn vị nhỏ nhất)", () => {
    expect(planHistoryChunk(feesState(60))!.windowSec).toBe(HISTORY_FEES_MIN_WINDOW_SEC);
    const over = nextHistoryState(planHistoryChunk(feesState(DAY))!, { complete: true, pages: 500 }, later);
    expect(over.write.historyWindowSec).toBe(DAY);
    expect(over.outcome).toBe("window-done"); // vẫn tiến: bản kê đã đọc trọn, chỉ là tốn hơn ngân sách
  });

  it("đọc hết mà VƯỢT ngân sách → cửa sổ kế hẹp một nửa; dư nửa ngân sách → nới gấp đôi; vừa → giữ", () => {
    const plan = planHistoryChunk(feesState(8 * DAY))!;
    expect(nextHistoryState(plan, { complete: true, pages: 41 }, later).write.historyWindowSec).toBe(4 * DAY);
    expect(nextHistoryState(plan, { complete: true, pages: 20 }, later).write.historyWindowSec).toBeNull(); // 16 ngày → tối đa
    expect(nextHistoryState(plan, { complete: true, pages: 30 }, later).write.historyWindowSec).toBe(8 * DAY);
  });

  it("pha phí ở cửa sổ 1 ngày KHÔNG bị coi là đứng mốc", () => {
    expect(historyProgress(feesState(DAY))).toMatchObject({ phase: "fees", stalled: false });
  });

  it("sập lặp ở pha phí → hẹp cửa sổ nhưng không dưới 1 ngày", () => {
    expect(narrowAfterCrashes(feesState(4 * DAY), HISTORY_CRASH_NARROW_AFTER)!.historyWindowSec).toBe(2 * DAY);
    expect(narrowAfterCrashes(feesState(DAY), HISTORY_CRASH_NARROW_AFTER)!.historyWindowSec).toBe(DAY);
  });
});
