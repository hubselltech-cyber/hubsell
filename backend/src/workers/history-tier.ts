// ============================================================
// TẦNG NẠP LỊCH SỬ THEO MỐC — một lượt cho một gian
// (lát 3.10 giai đoạn 3, docs/DONG-BO-GIAI-DOAN-3.md mục 10 — anh Trung chốt 21/12/2026)
//
// Luật ở services/history-cursor.ts (thuần). Tệp này chỉ ĐIỀU PHỐI một lượt:
//   1. gian chưa có mốc mà cờ cũ historyBackfillPending bật → ĐẶT MỐC;
//   2. lượt trước sập đủ số lần → hẹp cửa sổ (không hạ cờ);
//   3. lập kế hoạch một cửa sổ, ghi bộ đếm sập TRƯỚC khi gọi sàn;
//   4. pha "đơn": gọi adapter đúng sàn với cửa sổ + ngân sách trang;
//      pha "phí": lát a dùng MỘT lượt đối soát 90 ngày kiểu cũ (đưa vào qua deps) —
//      lát d thay bằng đọc theo mốc;
//   5. trả các cột cần ghi. KHÔNG tự ghi DB: processChannel gộp vào đúng MỘT câu
//      UPDATE lịch của gian (không thêm câu lệnh, không ghi nửa chừng).
// Không giữ trạng thái ở biến cấp module — mọi thứ nằm ở cột trên Channel.
// Việc gọi sàn / DB đi qua `deps` nên test chạy bằng sàn giả, không DB.
// ============================================================

import { ChannelName, type Channel } from "@prisma/client";
import { syncLazadaOrders } from "../integrations/lazada/service";
import { syncShopeeOrders } from "../integrations/shopee/service";
import { syncTiktokOrders } from "../integrations/tiktok/service";
import {
  HISTORY_INITIAL_WINDOW_SEC,
  applyHistoryWrite,
  armHistory,
  historyAfterError,
  historyPhase,
  narrowAfterCrashes,
  nextHistoryState,
  planHistoryChunk,
  type HistoryChunkPlan,
  type HistoryChunkRead,
  type HistoryState,
  type HistoryWrite,
} from "../services/history-cursor";
import { HISTORY_BACKFILL_DAYS } from "../services/sync-schedule";

/** Cột của Channel mà tầng này đọc. */
export type HistoryTierChannel = Pick<
  Channel,
  | "id"
  | "shopName"
  | "channelName"
  | "historyBackfillPending"
  | "historyBackfillAttempts"
  | "historyTargetAt"
  | "historyStartedAt"
  | "historyCoveredFromAt"
  | "historySettledFromAt"
  | "historyWindowSec"
  | "nextHistorySyncAt"
>;

/** Kết quả đọc một cửa sổ đơn, kèm số liệu cho dòng nhật ký. */
export interface HistoryOrdersRead extends HistoryChunkRead {
  fetched: number;
  created: number;
}

export interface HistoryTierDeps<C extends HistoryTierChannel = Channel> {
  now: () => number;
  /** Đọc + ghi đơn của MỘT cửa sổ create_time với ngân sách trang. Ném lỗi = lượt lỗi. */
  readOrders: (channel: C, plan: HistoryChunkPlan) => Promise<HistoryOrdersRead>;
  /** Lát a: một lượt đối soát phí thật 90 ngày kiểu cũ; true = không lỗi. */
  settleAll: (channel: C) => Promise<boolean>;
  /** Ghi BỀN bộ đếm sập trước khi gọi sàn (best-effort: hỏng thì vẫn chạy lượt). */
  bumpAttempts: (channelId: string, attempts: number) => Promise<void>;
  log: (line: string) => void;
  warn: (line: string) => void;
}

const stateOf = (c: HistoryTierChannel): HistoryState => ({
  historyTargetAt: c.historyTargetAt,
  historyStartedAt: c.historyStartedAt,
  historyCoveredFromAt: c.historyCoveredFromAt,
  historySettledFromAt: c.historySettledFromAt,
  historyWindowSec: c.historyWindowSec,
  nextHistorySyncAt: c.nextHistorySyncAt,
});

const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

/** Adapter mặc định: gọi đúng hàm kéo đơn của từng sàn cho MỘT cửa sổ. */
export async function readHistoryOrders(channel: Channel, plan: HistoryChunkPlan): Promise<HistoryOrdersRead> {
  const r =
    channel.channelName === ChannelName.TIKTOK
      ? await syncTiktokOrders(channel, {
          createTimeGe: plan.fromSec,
          createTimeLt: plan.toSec,
          pageBudget: plan.pageBudget,
        })
      : channel.channelName === ChannelName.SHOPEE
        ? // Shopee nhận hai đầu ĐÓNG; đầu trên trùng một giây với cửa sổ trước → đọc lại, không sót.
          await syncShopeeOrders(channel, {
            createTimeFrom: plan.fromSec,
            createTimeTo: plan.toSec,
            pageBudget: plan.pageBudget,
          })
        : await syncLazadaOrders(channel, {
            createdFromSec: plan.fromSec,
            createdBeforeSec: plan.toSec,
            pageBudget: plan.pageBudget,
          });
  return {
    complete: !r.truncated,
    coveredFromSec: r.createCoveredFromSec,
    pages: r.pages,
    fetched: r.fetched,
    created: r.created,
  };
}

/**
 * Chạy MỘT lượt nạp lịch sử cho gian và trả các cột cần ghi. Không ném lỗi: lượt
 * lỗi trả `historyAfterError` (mốc không đụng). Mọi thay đổi đã quyết trước khi
 * gọi sàn (đặt mốc, hẹp cửa sổ vì sập) luôn nằm trong kết quả, kể cả khi lỗi.
 */
export async function runHistoryTier<C extends HistoryTierChannel>(
  channel: C,
  deps: HistoryTierDeps<C>
): Promise<HistoryWrite> {
  const tag = `[Nạp lịch sử] ${channel.channelName} "${channel.shopName}" (${channel.id})`;
  let state = stateOf(channel);
  let pending: HistoryWrite = {};
  const keep = (w: HistoryWrite) => {
    pending = { ...pending, ...w };
    state = applyHistoryWrite(state, w);
  };

  // 1. Gian chưa có việc theo mốc mà cờ cũ bật (vừa nối, hoặc cờ được bật lại) → đặt mốc.
  const phase0 = historyPhase(state);
  if (phase0 === "none" || phase0 === "done") {
    if (!channel.historyBackfillPending) return { nextHistorySyncAt: null };
    const name = channel.channelName as keyof typeof HISTORY_INITIAL_WINDOW_SEC;
    keep(armHistory(deps.now(), HISTORY_BACKFILL_DAYS, HISTORY_INITIAL_WINDOW_SEC[name] ?? null));
    deps.log(`${tag}: ĐẶT MỐC — nạp ${HISTORY_BACKFILL_DAYS} ngày, đích ${day(state.historyTargetAt!.getTime() / 1000)}`);
  }

  // 2. Bộ đếm còn > 0 lúc nhặt gian = (các) lượt trước chết giữa chừng ở mốc này.
  const crashed = phase0 === "none" || phase0 === "done" ? 0 : channel.historyBackfillAttempts;
  const narrow = narrowAfterCrashes(state, crashed);
  if (narrow) {
    keep(narrow);
    deps.warn(
      `${tag}: lượt nạp sập ${crashed} lần liên tiếp ở cùng mốc — hẹp cửa sổ còn ${narrow.historyWindowSec} giây, KHÔNG hạ cờ`
    );
  }

  // 3. Kế hoạch một cửa sổ.
  const plan = planHistoryChunk(state);
  if (!plan) return { ...pending, nextHistorySyncAt: null, historyBackfillPending: false, historyBackfillAttempts: 0 };
  await deps.bumpAttempts(channel.id, narrow ? 1 : crashed + 1);

  const t0 = deps.now();
  try {
    if (plan.phase === "orders") {
      // 4a. Pha đơn.
      const read = await deps.readOrders(channel, plan);
      const step = nextHistoryState(plan, read, deps.now());
      const line =
        `${tag}: đơn ${day(plan.fromSec)} → ${day(plan.toSec)} — ${read.pages} trang, ${read.fetched} đơn đọc, ` +
        `${read.created} mới, ${Math.round((deps.now() - t0) / 1000)} giây → ${step.outcome}` +
        (step.write.historyCoveredFromAt ? `, đã phủ từ ${day(step.write.historyCoveredFromAt.getTime() / 1000)}` : "");
      if (step.outcome === "stalled") deps.warn(`${line} — ĐỨNG MỐC, CHƯA ĐỦ`);
      else deps.log(line);
      return { ...pending, ...step.write };
    }

    // 4b. Pha phí — lát a: một lượt đối soát 90 ngày kiểu cũ rồi coi như chạm đích.
    const ok = await deps.settleAll(channel);
    if (!ok) {
      deps.warn(`${tag}: lượt đối soát phí thật lỗi — giữ mốc, thử lại sau`);
      return { ...pending, ...historyAfterError(deps.now()) };
    }
    deps.log(`${tag}: phí thật ${HISTORY_BACKFILL_DAYS} ngày xong (${Math.round((deps.now() - t0) / 1000)} giây) — HẾT VIỆC, hạ cờ`);
    return {
      ...pending,
      historySettledFromAt: new Date(plan.targetSec * 1000),
      historyAdvancedAt: new Date(deps.now()),
      historyWindowSec: null,
      nextHistorySyncAt: null,
      historyBackfillPending: false,
      historyBackfillAttempts: 0,
    };
  } catch (err) {
    deps.warn(`${tag}: lượt nạp lỗi — ${(err as Error).message}; giữ mốc, thử lại sau`);
    return { ...pending, ...historyAfterError(deps.now()) };
  }
}
