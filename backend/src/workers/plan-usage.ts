// ============================================================
// WORKER ĐẾM SỐ ĐƠN CỦA KỲ CHO TRẠNG THÁI GÓI (lát B3, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17 — 30/12/2026).
//
// Luật và các số của nhịp đếm ở services/plan-usage.ts. Tệp này chỉ là vòng chạy:
//   · mỗi TICK nhặt tối đa BATCH thuê bao tới hạn (một câu UPDATE … FOR UPDATE SKIP LOCKED — không vòng for qua mọi
//     chủ shop, hai worker chạy song song không nhặt trùng), đếm LẦN LƯỢT từng dòng rồi ghi kết quả;
//   · đếm lần lượt, không song song: việc này không gấp, và mục đích của cả lát là bớt tranh đĩa với khách;
//   · một dòng lỗi không dừng cả lượt: dòng đó đã được đẩy hạn ra LEASE nên tự tới hạn lại.
// Chỉ chạy khi công tắc PLAN_USAGE_MODE là `shadow` hoặc `stored` (đọc lại ở MỖI tick, nên bật / tắt ở HQ không phải
// khởi động lại). Tắt hẳn vòng chạy: PLAN_USAGE_WORKER_OFF=1.
//
// Sức tải (tự tính, chưa đo): BATCH 5 mỗi 15 giây = tối đa 1.200 lượt đếm / giờ. 583 thuê bao, shop xa mốc đếm một lần
// mỗi ngày → vài chục lượt / giờ. Lên 50.000 khách: đa số vẫn một lần mỗi ngày ≈ 0,6 lượt / giây → tăng BATCH hoặc
// thêm worker, không phải sửa cách làm.
// ============================================================

import { claimDueUsage, planUsageMode, recountUsage, usageBacklog } from "../services/plan-usage";

const TICK_MS = 15 * 1000;
const FIRST_RUN_DELAY_MS = 90 * 1000;
const BATCH = 5;
const LOG_WINDOW_MS = 10 * 60 * 1000;

let started = false;
let running = false;

export interface PlanUsageTickResult {
  claimed: number;
  counted: number;
  failed: number;
  slowestMs: number;
}

/** Một lượt: nhặt vé rồi đếm lần lượt. Trả số liệu của lượt (worker cộng dồn để in dòng 10 phút). */
export async function runPlanUsageTick(
  now: Date = new Date(),
  batch: number = BATCH,
  /** Chỉ nhặt trong các chủ shop này (test). */
  ownerIds?: readonly string[]
): Promise<PlanUsageTickResult> {
  const out: PlanUsageTickResult = { claimed: 0, counted: 0, failed: 0, slowestMs: 0 };
  const targets = await claimDueUsage(batch, now, ownerIds);
  out.claimed = targets.length;
  for (const t of targets) {
    try {
      const r = await recountUsage(t, new Date());
      out.counted++;
      out.slowestMs = Math.max(out.slowestMs, r.elapsedMs);
    } catch (err) {
      out.failed++;
      console.error(`[Đếm gói] Lỗi đếm thuê bao …${t.id.slice(-6)}:`, (err as Error)?.message ?? err);
    }
  }
  return out;
}

export function startPlanUsageWorker(): void {
  if (started) return;
  started = true;
  if (process.env.PLAN_USAGE_WORKER_OFF === "1") {
    console.log("[Đếm gói] TẮT vòng đếm số đơn của gói (PLAN_USAGE_WORKER_OFF=1)");
    return;
  }
  // Số của cửa sổ log nằm trong hàm (không phải biến cấp module): chỉ là số đo của tiến trình này.
  const win = { since: Date.now(), ticks: 0, counted: 0, failed: 0, slowestMs: 0 };
  const tick = async () => {
    if (running) return;
    if (planUsageMode() === "live") return; // đường cũ: không ai đọc số này, không đếm
    running = true;
    try {
      const r = await runPlanUsageTick();
      win.ticks++;
      win.counted += r.counted;
      win.failed += r.failed;
      win.slowestMs = Math.max(win.slowestMs, r.slowestMs);
      if (Date.now() - win.since >= LOG_WINDOW_MS) {
        const backlog = await usageBacklog().catch(() => null);
        console.log(
          `[Đếm gói] 10 phút: đếm ${win.counted} thuê bao · lỗi ${win.failed} · lượt lâu nhất ${win.slowestMs} ms` +
            (backlog
              ? ` · còn tới hạn ${backlog.due} · chưa từng đếm ${backlog.neverCounted} · quá hạn lâu nhất ${backlog.oldestOverdueMin} phút`
              : "")
        );
        win.since = Date.now();
        win.ticks = 0;
        win.counted = 0;
        win.failed = 0;
        win.slowestMs = 0;
      }
    } catch (err) {
      console.error("[Đếm gói] Lỗi lượt nhặt vé:", (err as Error)?.message ?? err);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void tick(), TICK_MS).unref();
}
