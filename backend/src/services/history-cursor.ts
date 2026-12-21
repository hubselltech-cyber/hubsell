// ============================================================
// MỐC NẠP LỊCH SỬ THEO GIAN — logic thuần, KHÔNG DB, KHÔNG gọi sàn
// (lát 3.10 giai đoạn 3, docs/DONG-BO-GIAI-DOAN-3.md mục 10 — anh Trung chốt 21/12/2026)
//
// Trước: gian mới nối mang cờ historyBackfillPending; MỘT lượt worker kéo trọn 90
// ngày đơn rồi hạ cờ. 21/12 lộ hai lỗi thiết kế: (1) lát 15 ngày vượt trần trang
// thì phần cũ mất hẳn mà cờ vẫn hạ (mục 9); (2) vá thành "đọc tới hết" thì một
// lượt không còn giới hạn — gian rất lớn là một lượt nhiều giờ, đứt là làm lại.
//
// Nay mỗi gian giữ MỐC trên Channel (6 cột NULL, migration channel_history_cursor):
//   historyTargetAt       — ĐÍCH: đơn tạo từ mốc này về sau phải có trong Hubsell;
//   historyStartedAt      — mép trên CỐ ĐỊNH của vùng nạp (lúc bắt đầu);
//   historyCoveredFromAt  — đơn có create_time trong [mốc, mép trên) ĐÃ đọc trọn;
//   historySettledFromAt  — như trên cho phí thật (bản kê / escrow / sao kê);
//   historyWindowSec      — bề rộng cửa sổ đọc hiện tại (NULL = tối đa);
//   nextHistorySyncAt     — hạn lượt kế (NULL = hết việc).
// Mỗi lượt: đọc cửa sổ [mốc − bề rộng, mốc) theo chiều MỚI → CŨ với NGÂN SÁCH
// TRANG cố định; đọc hết → mốc lùi tới đầu cửa sổ; hết ngân sách mà adapter xác
// nhận được điểm dừng → mốc lùi tới đó; không xác nhận được → mốc ĐỨNG YÊN, cửa
// sổ hẹp một nửa; lỗi → không đụng gì. Vùng nạp nằm trọn trong quá khứ (mép trên
// cố định) nên tập đơn của mỗi cửa sổ không đổi giữa các lượt.
//
// Sáu điều luôn đúng (mục 10.2): chưa đọc hết không bao giờ thành xong; một lượt
// có giới hạn; đứt ở đâu chạy tiếp ở đó; tiến độ đo được; không tốn thêm lượt gọi
// sàn; web không kéo đơn trong request.
// ============================================================

import { HISTORY_BACKFILL_DAYS } from "./sync-schedule";

/**
 * Ngân sách trang cho MỘT lượt nạp của một gian. Anh Trung chốt 40 (21/12/2026).
 * Căn cứ: gian khách 21/12 đọc + ghi 503 trang TikTok trong 11 phút (≈ 46 trang /
 * phút) → 40 trang ≈ 1 phút; TikTok 50 đơn / trang = 2.000 đơn, Shopee / Lazada
 * 100 đơn / trang = 4.000 đơn mỗi lượt.
 */
export const HISTORY_PAGE_BUDGET = 40;
/** Số gian chạy tầng nạp lịch sử CÙNG LÚC trên một worker (anh Trung chốt 1 / 3 chỗ, 21/12/2026). */
export const HISTORY_MAX_CONCURRENT = 1;
/** Cửa sổ rộng nhất: 15 ngày — giới hạn của Shopee get_order_list, dùng chung ba sàn. */
export const HISTORY_WINDOW_MAX_SEC = 15 * 86_400;
/** Cửa sổ hẹp nhất; đã tới đây mà vẫn không tiến được thì gian ĐỨNG MỐC (báo HQ). */
export const HISTORY_WINDOW_MIN_SEC = 1;
/** Còn việc thì quay lại sau chừng này (mặc định tự chọn: đủ nhường chỗ cho gian khác xoay vòng). */
export const HISTORY_NEXT_DELAY_MS = 30_000;
/** Lượt lỗi (token, sàn chập chờn): thử lại sau chừng này (mặc định tự chọn). */
export const HISTORY_ERROR_RETRY_MS = 10 * 60_000;
/** Gian đứng mốc: thử lại thưa (trần giãn nhịp 6 giờ ở thiết kế mục 10.3). */
export const HISTORY_STALL_RETRY_MS = 6 * 3_600_000;
/** Nút "Đồng bộ đơn" tay kéo lùi chừng này ngày (anh Trung chốt GIỮ 120, 21/12/2026). */
export const HISTORY_MANUAL_DAYS = 120;
/** Lượt nạp SẬP liên tiếp chừng này lần ở cùng một mốc → hẹp cửa sổ (không hạ cờ như nhánh cũ). */
export const HISTORY_CRASH_NARROW_AFTER = 3;
/**
 * PHA PHÍ (lát 3.10d): cửa sổ theo thời điểm bản kê. Đơn vị nhỏ nhất đọc được là MỘT bản kê
 * (TikTok ra một bản kê mỗi ngày) nên cửa sổ không hẹp dưới 1 ngày; bắt đầu ở 1 ngày rồi nới
 * gấp đôi khi dư nửa ngân sách — gian lớn không bị lượt đầu đọc 15 ngày bản kê một hơi.
 * Bộ đọc phí không dừng giữa một bản kê, nên một cửa sổ có thể VƯỢT ngân sách: khi đó cửa sổ
 * kế hẹp một nửa (xem nextHistoryState).
 */
export const HISTORY_FEES_INITIAL_WINDOW_SEC = 86_400;
export const HISTORY_FEES_MIN_WINDOW_SEC = 86_400;

/**
 * Bề rộng cửa sổ ĐẦU TIÊN theo sàn (giây; null = tối đa 15 ngày).
 * TikTok, Lazada: adapter xác nhận được điểm dừng giữa cửa sổ (đọc mới → cũ, có
 * thời điểm tạo ở danh sách) → bắt đầu rộng nhất, hết ngân sách thì lùi mốc tới đó.
 * Shopee: get_order_list chỉ trả mã đơn, không có thời điểm tạo → lượt không đọc
 * hết cửa sổ thì mốc đứng yên và số trang đã đọc coi như phí. Bắt đầu HẸP (1 ngày,
 * mặc định tự chọn) rồi nới gấp đôi mỗi khi dư nửa ngân sách: gian nhỏ thêm vài
 * lượt nhẹ, gian lớn không phí lượt nào để dò bề rộng.
 */
export const HISTORY_INITIAL_WINDOW_SEC: Record<"SHOPEE" | "TIKTOK" | "LAZADA", number | null> = {
  TIKTOK: null,
  LAZADA: null,
  SHOPEE: 86_400,
};

// ------------------------------------------------------------
// Công tắc: nhánh mốc (cursor) hay nhánh cũ (legacy, đọc tới hết một lượt — mục 9)
// ------------------------------------------------------------

export type HistoryMode = "cursor" | "legacy";

/**
 * Gian này đi nhánh nào. `HISTORY_BACKFILL_MODE=cursor` bật cho mọi gian; còn lại
 * chỉ các mã gian trong `HISTORY_CURSOR_CHANNELS` (phẩy ngăn cách) — để thử trên
 * một gian thật trước khi bật chung. Mặc định: legacy.
 */
export function historyModeFor(
  channelId: string,
  env: Record<string, string | undefined> = process.env
): HistoryMode {
  if (env.HISTORY_BACKFILL_MODE?.trim().toLowerCase() === "cursor") return "cursor";
  const ids = (env.HISTORY_CURSOR_CHANNELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.includes(channelId) ? "cursor" : "legacy";
}

/**
 * Phạm vi gian đi nhánh mốc, cho câu NHẶT của worker: "all" = mọi gian; mảng = chỉ
 * các mã này; null = không gian nào (worker bỏ hẳn câu nhặt — nhánh cũ không tốn gì).
 */
export function historyCursorScope(env: Record<string, string | undefined> = process.env): "all" | string[] | null {
  if (env.HISTORY_BACKFILL_MODE?.trim().toLowerCase() === "cursor") return "all";
  const ids = (env.HISTORY_CURSOR_CHANNELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : null;
}

// ------------------------------------------------------------
// Trạng thái
// ------------------------------------------------------------

/** Sáu cột mốc nạp lịch sử của gian (Channel). */
export interface HistoryState {
  historyTargetAt: Date | null;
  historyStartedAt: Date | null;
  historyCoveredFromAt: Date | null;
  historySettledFromAt: Date | null;
  historyWindowSec: number | null;
  nextHistorySyncAt: Date | null;
}

/**
 * "none"   — gian chưa từng được đặt mốc (không có việc nạp theo mốc);
 * "orders" — đang nạp ĐƠN; "fees" — đơn đã chạm đích, đang nạp PHÍ THẬT;
 * "done"   — cả hai đã chạm đích.
 */
export type HistoryPhase = "none" | "orders" | "fees" | "done";

const sec = (d: Date) => Math.floor(d.getTime() / 1000);

export function historyPhase(s: HistoryState): HistoryPhase {
  if (!s.historyTargetAt || !s.historyStartedAt) return "none";
  const target = sec(s.historyTargetAt);
  const started = sec(s.historyStartedAt);
  if (sec(s.historyCoveredFromAt ?? s.historyStartedAt) > target) return "orders";
  // Mốc phí cũ hơn mép trên một cách vô lý (dữ liệu hỏng) vẫn dừng đúng: so với đích.
  if (Math.min(sec(s.historySettledFromAt ?? s.historyStartedAt), started) > target) return "fees";
  return "done";
}

/** Các cột một lượt có thể ghi. Chỉ ghi khóa CÓ MẶT; `null` = xóa về NULL. */
export interface HistoryWrite {
  historyTargetAt?: Date;
  historyStartedAt?: Date;
  historyCoveredFromAt?: Date;
  historySettledFromAt?: Date;
  historyWindowSec?: number | null;
  nextHistorySyncAt?: Date | null;
  /** Lần gần nhất mốc lùi được (kể cả lúc đặt mốc) — HQ dùng để bắt gian đứng mốc. */
  historyAdvancedAt?: Date;
  /** Cờ cũ giữ làm giá trị DẪN XUẤT: true khi còn việc nạp, false khi cả hai pha chạm đích. */
  historyBackfillPending?: boolean;
  /** Bộ đếm lượt sập — về 0 khi một lượt kết thúc êm. */
  historyBackfillAttempts?: number;
}

/**
 * ĐẶT MỐC: bắt đầu (hoặc bắt đầu lại) việc nạp lịch sử lùi `days` ngày kể từ `nowMs`.
 * Gian mới nối: 90 ngày (HISTORY_BACKFILL_DAYS). Nút "Đồng bộ đơn" tay: HISTORY_MANUAL_DAYS.
 * Đến hạn ngay; cửa sổ về mặc định.
 */
export function armHistory(
  nowMs: number,
  days: number = HISTORY_BACKFILL_DAYS,
  initialWindowSec: number | null = null
): HistoryWrite {
  const now = new Date(nowMs);
  return {
    historyTargetAt: new Date(nowMs - days * 86_400_000),
    historyStartedAt: now,
    historyCoveredFromAt: now,
    historySettledFromAt: now,
    historyWindowSec: initialWindowSec,
    nextHistorySyncAt: now,
    historyAdvancedAt: now,
    historyBackfillPending: true,
    historyBackfillAttempts: 0,
  };
}

/** Áp các cột một lượt ghi lên trạng thái đang giữ trong RAM — đúng điều câu UPDATE làm ở DB. */
export function applyHistoryWrite(s: HistoryState, w: HistoryWrite): HistoryState {
  return {
    historyTargetAt: w.historyTargetAt ?? s.historyTargetAt,
    historyStartedAt: w.historyStartedAt ?? s.historyStartedAt,
    historyCoveredFromAt: w.historyCoveredFromAt ?? s.historyCoveredFromAt,
    historySettledFromAt: w.historySettledFromAt ?? s.historySettledFromAt,
    historyWindowSec: w.historyWindowSec !== undefined ? w.historyWindowSec : s.historyWindowSec,
    nextHistorySyncAt: w.nextHistorySyncAt !== undefined ? w.nextHistorySyncAt : s.nextHistorySyncAt,
  };
}

/**
 * Gian có việc nạp theo mốc ĐẾN HẠN không (worker dùng lúc nhặt gian).
 * Có hạn → so với giờ. Không có hạn mà cờ cũ `historyBackfillPending` đang bật =
 * gian vừa nối (hoặc ai đó bật lại cờ) chưa được đặt mốc → đến hạn ngay để đặt.
 * Gian không đi nhánh mốc → không bao giờ đến hạn.
 */
export function historyDue(
  c: { id: string; historyBackfillPending: boolean; nextHistorySyncAt: Date | null },
  nowMs: number,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (historyModeFor(c.id, env) !== "cursor") return false;
  if (c.nextHistorySyncAt) return c.nextHistorySyncAt.getTime() <= nowMs;
  return c.historyBackfillPending;
}

/**
 * NÚT "ĐỒNG BỘ ĐƠN" TAY (lát 3.10c): web chỉ XIN, worker nạp — web không kéo đơn
 * trong request nữa (cùng khuôn nút kéo danh mục, lát 3.7).
 *   · gian đang nạp dở → KHÔNG đặt lại mốc (bấm nhiều lần không làm lại từ đầu),
 *     chỉ kéo hạn về ngay nếu đang hẹn xa (đứng mốc / vừa lỗi);
 *   · còn lại → đặt mốc mới lùi HISTORY_MANUAL_DAYS ngày.
 * Trả các cột cần ghi + `restarted` để nơi gọi chọn câu báo.
 */
export function requestManualHistory(
  s: HistoryState,
  nowMs: number,
  initialWindowSec: number | null = null
): { write: HistoryWrite; restarted: boolean } {
  const phase = historyPhase(s);
  if (phase === "orders" || phase === "fees") {
    const dueNow = s.nextHistorySyncAt !== null && s.nextHistorySyncAt.getTime() <= nowMs;
    return { write: dueNow ? {} : { nextHistorySyncAt: new Date(nowMs) }, restarted: false };
  }
  return { write: armHistory(nowMs, HISTORY_MANUAL_DAYS, initialWindowSec), restarted: true };
}

// ------------------------------------------------------------
// Kế hoạch một lượt
// ------------------------------------------------------------

export interface HistoryChunkPlan {
  phase: "orders" | "fees";
  /** Giây Unix. Cửa sổ ĐÓNG đầu dưới, MỞ đầu trên: [fromSec, toSec). */
  fromSec: number;
  toSec: number;
  /** Đích của cả việc nạp (giây) — cửa sổ không bao giờ lùi quá mốc này. */
  targetSec: number;
  /** Bề rộng cửa sổ đang dùng (giây), đã kẹp trong [MIN, MAX]. */
  windowSec: number;
  pageBudget: number;
}

const minWindow = (phase: "orders" | "fees") =>
  phase === "fees" ? HISTORY_FEES_MIN_WINDOW_SEC : HISTORY_WINDOW_MIN_SEC;
const clampWindow = (w: number | null, phase: "orders" | "fees" = "orders") =>
  Math.min(HISTORY_WINDOW_MAX_SEC, Math.max(minWindow(phase), Math.trunc(w ?? HISTORY_WINDOW_MAX_SEC)));

/** Cửa sổ đọc của lượt này; null = không có việc ("none" / "done"). */
export function planHistoryChunk(
  s: HistoryState,
  pageBudget: number = HISTORY_PAGE_BUDGET
): HistoryChunkPlan | null {
  const phase = historyPhase(s);
  if (phase === "none" || phase === "done") return null;
  const targetSec = sec(s.historyTargetAt!);
  const started = sec(s.historyStartedAt!);
  const cursor = phase === "orders" ? s.historyCoveredFromAt : s.historySettledFromAt;
  // Mốc không bao giờ vượt mép trên (dữ liệu hỏng) — kẹp lại để cửa sổ luôn nằm trong vùng nạp.
  const toSec = Math.min(sec(cursor ?? s.historyStartedAt!), started);
  const windowSec = clampWindow(s.historyWindowSec, phase);
  return {
    phase,
    fromSec: Math.max(targetSec, toSec - windowSec),
    toSec,
    targetSec,
    windowSec,
    pageBudget: Math.max(1, Math.trunc(pageBudget)),
  };
}

// ------------------------------------------------------------
// Kết quả một lượt đọc → trạng thái kế
// ------------------------------------------------------------

/**
 * Điều một lượt đọc KHÔNG LỖI báo về (adapter từng sàn trả, integrations/sync-contract.ts):
 *   complete        — đã đọc HẾT cửa sổ [fromSec, toSec);
 *   coveredFromSec  — chưa hết nhưng XÁC NHẬN đã đọc trọn mọi dòng có thời điểm
 *                     ≥ mốc này trong cửa sổ (đọc mới → cũ, dãy giảm dần đã kiểm);
 *                     vắng = không xác nhận được gì;
 *   pages           — số trang đã đọc (để nới cửa sổ khi dư ngân sách).
 */
export interface HistoryChunkRead {
  complete: boolean;
  coveredFromSec?: number;
  pages: number;
}

export type HistoryStepOutcome =
  /** Đọc hết cửa sổ, còn cửa sổ cũ hơn. */
  | "window-done"
  /** Hết ngân sách giữa cửa sổ, mốc lùi tới điểm dừng đã xác nhận. */
  | "advanced"
  /** Không xác nhận được điểm dừng: mốc đứng yên, cửa sổ hẹp một nửa. */
  | "narrowed"
  /** Cửa sổ đã hẹp nhất mà vẫn không tiến: đứng mốc, thử lại thưa, báo HQ. */
  | "stalled"
  /** Pha đơn chạm đích → sang pha phí. */
  | "orders-done"
  /** Cả hai pha chạm đích → hết việc. */
  | "all-done";

export interface HistoryStep {
  outcome: HistoryStepOutcome;
  write: HistoryWrite;
}

/**
 * Các cột cần ghi sau một lượt đọc KHÔNG LỖI. Lượt lỗi: nơi gọi dùng
 * `historyAfterError`, mốc không đụng.
 */
export function nextHistoryState(plan: HistoryChunkPlan, read: HistoryChunkRead, nowMs: number): HistoryStep {
  /** Cột mốc của pha đang chạy — mốc lùi thì ghi luôn lúc lùi (HQ bắt gian đứng mốc). */
  const at = (d: Date): HistoryWrite =>
    plan.phase === "orders"
      ? { historyCoveredFromAt: d, historyAdvancedAt: new Date(nowMs) }
      : { historySettledFromAt: d, historyAdvancedAt: new Date(nowMs) };
  const soon = new Date(nowMs + HISTORY_NEXT_DELAY_MS);

  if (read.complete) {
    // Dư nửa ngân sách → cửa sổ kế rộng gấp đôi (về NULL = tối đa); VƯỢT ngân sách (bộ đọc
    // không dừng giữa chừng được, như bản kê) → cửa sổ kế hẹp một nửa; còn lại giữ nguyên.
    const roomy = read.pages * 2 <= plan.pageBudget;
    const over = read.pages > plan.pageBudget;
    const widened = over
      ? Math.max(minWindow(plan.phase), Math.floor(plan.windowSec / 2))
      : roomy
        ? Math.min(HISTORY_WINDOW_MAX_SEC, plan.windowSec * 2)
        : plan.windowSec;
    const historyWindowSec = widened >= HISTORY_WINDOW_MAX_SEC ? null : widened;
    const cursor = new Date(plan.fromSec * 1000);
    if (plan.fromSec > plan.targetSec) {
      return {
        outcome: "window-done",
        write: { ...at(cursor), historyWindowSec, nextHistorySyncAt: soon, historyBackfillAttempts: 0 },
      };
    }
    if (plan.phase === "orders") {
      // Sang pha phí ngay: cửa sổ về mức đầu của pha phí (bề rộng của đơn không nói gì về bản kê).
      return {
        outcome: "orders-done",
        write: {
          ...at(cursor),
          historyWindowSec: HISTORY_FEES_INITIAL_WINDOW_SEC,
          nextHistorySyncAt: new Date(nowMs),
          historyBackfillAttempts: 0,
        },
      };
    }
    return {
      outcome: "all-done",
      write: {
        ...at(cursor),
        historyWindowSec: null,
        nextHistorySyncAt: null,
        historyBackfillPending: false,
        historyBackfillAttempts: 0,
      },
    };
  }

  // Chưa hết cửa sổ. Điểm dừng chỉ được tin khi nằm HẲN trong cửa sổ: lớn hơn đầu
  // dưới (còn phần cũ hơn chưa đọc) và nhỏ hơn đầu trên (mốc có lùi thật).
  const covered = read.coveredFromSec;
  if (covered !== undefined && covered > plan.fromSec && covered < plan.toSec) {
    return {
      outcome: "advanced",
      write: { ...at(new Date(covered * 1000)), nextHistorySyncAt: soon, historyBackfillAttempts: 0 },
    };
  }

  if (plan.windowSec > minWindow(plan.phase)) {
    return {
      outcome: "narrowed",
      write: {
        historyWindowSec: Math.max(minWindow(plan.phase), Math.floor(plan.windowSec / 2)),
        nextHistorySyncAt: soon,
        historyBackfillAttempts: 0,
      },
    };
  }
  return {
    outcome: "stalled",
    write: { nextHistorySyncAt: new Date(nowMs + HISTORY_STALL_RETRY_MS), historyBackfillAttempts: 0 },
  };
}

/** Lượt LỖI (token hỏng, sàn chập chờn): mốc không đụng, thử lại sau; bộ đếm sập về 0 (lỗi êm). */
export function historyAfterError(nowMs: number): HistoryWrite {
  return { nextHistorySyncAt: new Date(nowMs + HISTORY_ERROR_RETRY_MS), historyBackfillAttempts: 0 };
}

/**
 * Lượt nạp trước đó SẬP giữa chừng (tiến trình chết, bộ đếm còn > 0 lúc nhặt gian)
 * đủ HISTORY_CRASH_NARROW_AFTER lần ở cùng một mốc: trả cửa sổ hẹp một nửa để lượt
 * này nhẹ hơn. Khác nhánh cũ: KHÔNG hạ cờ, không bỏ phần còn lại. null = chưa tới ngưỡng.
 */
export function narrowAfterCrashes(s: HistoryState, attemptsBeforeThisRun: number): HistoryWrite | null {
  if (attemptsBeforeThisRun < HISTORY_CRASH_NARROW_AFTER) return null;
  const phase = historyPhase(s) === "fees" ? "fees" : "orders";
  const w = clampWindow(s.historyWindowSec, phase);
  return { historyWindowSec: Math.max(minWindow(phase), Math.floor(w / 2)), historyBackfillAttempts: 0 };
}

// ------------------------------------------------------------
// Tiến độ cho giao diện + HQ
// ------------------------------------------------------------

export interface HistoryProgress {
  phase: HistoryPhase;
  /** Đơn tạo từ mốc này về sau đã có đủ (null = chưa nạp gì / gian không có mốc). */
  coveredFromAt: Date | null;
  targetAt: Date | null;
  /** 0–100, phần ĐƠN đã phủ trên cả vùng nạp; 100 khi đơn đã chạm đích. */
  ordersPercent: number;
  /** Đứng mốc: cửa sổ đã hẹp nhất mà còn việc. */
  stalled: boolean;
}

export function historyProgress(s: HistoryState): HistoryProgress {
  const phase = historyPhase(s);
  if (phase === "none") {
    return { phase, coveredFromAt: null, targetAt: null, ordersPercent: 100, stalled: false };
  }
  const target = sec(s.historyTargetAt!);
  const started = sec(s.historyStartedAt!);
  const covered = Math.min(Math.max(sec(s.historyCoveredFromAt ?? s.historyStartedAt!), target), started);
  const span = Math.max(1, started - target);
  return {
    phase,
    coveredFromAt: new Date(covered * 1000),
    targetAt: s.historyTargetAt,
    ordersPercent: phase === "orders" ? Math.floor(((started - covered) / span) * 100) : 100,
    // Chỉ pha ĐƠN mới đứng mốc kiểu này (cửa sổ hẹp nhất mà sàn không cho xác nhận điểm dừng).
    // Pha phí đọc trọn từng cửa sổ, 1 ngày là bề rộng bình thường của nó.
    stalled: phase === "orders" && s.historyWindowSec !== null && s.historyWindowSec <= HISTORY_WINDOW_MIN_SEC,
  };
}
