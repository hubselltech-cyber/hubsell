// ============================================================
// WORKER DỌN VIDEO ĐÓNG HÀNG (lát W5, 18/11/2026 — docs/VIDEO-DONG-HANG-THIET-KE.md mục 19.4–19.6)
//
// Mỗi 6 giờ, theo thứ tự:
//   1. gộp giờ đã quay theo ngày (pack_usage_daily) — PHẢI chạy trước mọi việc bỏ mảnh tháng;
//   1b. khớp lại sớm: video chưa khớp đơn quay cách đây 1 / 3 / 7 ngày, của chủ shop có gian — mỗi ngày một lượt (26/12/2026);
//   2. gán hạn giữ cho video đã lưu chưa có hạn (luật L1–L7; video không có đơn = ngày quay + 40);
//   3. video tới hạn: CHẠY BÓNG mặc định — chỉ đếm "sẽ xóa", KHÔNG xóa tệp nào trên R2.
//      Xóa thật chỉ khi env PACK_VIDEO_DELETE_ENABLED=1 (sau một tuần chạy bóng + anh duyệt).
//   4. lượt tải lên dở dang quá 7 ngày: cùng công tắc — chạy bóng chỉ đếm, bật thì hủy lượt tải + xóa mảnh.
//   5. đếm kho (số video / dung lượng đang lưu, quá hạn chưa xóa) + kết quả lượt dọn → maintenance_jobs cho HQ Sức khỏe.
// Nhịp 6 giờ là SỐ TỰ CHỌN: luật tính bằng ngày. Lượt đầu 10 phút sau khi bật (không chen lúc khởi động).
// Tắt cả worker bằng PACK_VIDEO_JANITOR_OFF=1. Mọi trạng thái nghiệp vụ (mốc gộp, con trỏ gán hạn) nằm ở
// database (maintenance_jobs); biến cấp tệp chỉ là cờ chống chạy chồng (test no-module-state).
// ============================================================

import { isR2Configured, getR2Storage } from "../integrations/r2/client";
import { assignRetention, processDueVideos, rematchEarly, sweepStalePending } from "../services/pack-video/retention";
import { recordPackStorage } from "../services/pack-video/storage-health";
import { rollUpUsageDaily } from "../services/pack-video/usage-daily";
import {
  PACK_VIDEO_JANITOR_BATCH,
  PACK_VIDEO_JANITOR_MAX_BATCHES,
  PACK_VIDEO_JANITOR_SOON_MS,
  packVideoDeleteEnabled,
} from "../config/pack-video";

const FIRST_RUN_DELAY_MS = 10 * 60 * 1000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

let started = false;
let running = false;

const janitorOff = () => process.env.PACK_VIDEO_JANITOR_OFF === "1";

/** Một pha đọc đủ trần lô của lượt = còn việc chưa đọc tới. */
const HIT_CAP = PACK_VIDEO_JANITOR_BATCH * PACK_VIDEO_JANITOR_MAX_BATCHES;

/**
 * Một lượt dọn. Trả true khi CÒN VIỆC (một pha chạm trần lô, hoặc đang gỡ hạn dở vì đổi luật) — worker chạy lại sau
 * PACK_VIDEO_JANITOR_SOON_MS thay vì chờ đủ nhịp 6 giờ (lát S7 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
 */
export async function runPackVideoJanitor(now: Date = new Date()): Promise<boolean> {
  if (running) return false;
  running = true;
  let more = false;
  try {
    const usage = await rollUpUsageDaily(now);
    console.log(`[pack-video-janitor] Gộp giờ theo ngày tới ${usage.watermark}: ghi ${usage.rows} dòng`);

    // Khớp lại sớm TRƯỚC khi gán hạn: video vừa gắn được đơn thì lượt gán hạn ngay dưới tính luôn theo đơn.
    const rematch = await rematchEarly({ now: () => now });
    if (rematch.ran) {
      console.log(
        `[pack-video-janitor] Khớp lại sớm: xét ${rematch.scanned} video chưa khớp đơn của ${rematch.owners} chủ shop (${rematch.ownersWithoutChannel} chủ shop không có gian, bỏ qua) · gắn được đơn ${rematch.rematched}`
      );
    }

    const assigned = await assignRetention({ now: () => now });
    console.log(
      `[pack-video-janitor] Gán hạn: đọc ${assigned.scanned} · có hạn ${JSON.stringify(assigned.assigned)} · giữ ${JSON.stringify(assigned.held)} · chờ ${assigned.waiting}`
    );

    more = more || assigned.more === true || assigned.scanned >= HIT_CAP;
    // Đang gỡ hạn dở vì đổi bản luật giữ (làm theo lô): video còn mang hạn tính theo luật CŨ → lượt này KHÔNG xóa gì.
    if (assigned.ruleResetPending) {
      console.log("[pack-video-janitor] Đổi bản luật giữ chưa gỡ xong hạn cũ — bỏ pha xóa và pha dọn tải dở ở lượt này");
      return true;
    }

    // Xóa thật cần CẢ công tắc lẫn khóa R2 trên chính tiến trình này. 26/11/2026: worker prod không có 4 biến R2_*
    // (chỉ web có) — bật công tắc mà thiếu khóa thì chạy bóng và nói rõ, không ném lỗi từng video.
    const wantDelete = packVideoDeleteEnabled();
    const deleteEnabled = wantDelete && isR2Configured();
    if (wantDelete && !deleteEnabled) {
      console.warn(
        "[pack-video-janitor] PACK_VIDEO_DELETE_ENABLED=1 nhưng tiến trình này THIẾU cấu hình R2 (R2_ENDPOINT / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY) → vẫn CHẠY BÓNG, không xóa tệp nào"
      );
    }
    const due = await processDueVideos({
      now: () => now,
      deleteEnabled,
      storage: deleteEnabled ? getR2Storage : undefined,
    });
    const moved = `khớp lại được đơn ${due.rematched} · gỡ hạn vì phải giữ ${due.blockedAtDue} · dời hạn ${due.postponed}`;
    console.log(
      due.shadow
        ? `[pack-video-janitor] CHẠY BÓNG — tới hạn ${due.scanned}: SẼ xóa ${due.wouldDelete} · ${moved} (không xóa tệp nào)`
        : `[pack-video-janitor] XÓA THẬT — tới hạn ${due.scanned}: đã xóa ${due.deleted} · ${moved} · lỗi ${due.errors}`
    );

    more = more || due.scanned >= HIT_CAP;

    const stale = await sweepStalePending({
      now: () => now,
      deleteEnabled,
      storage: deleteEnabled ? getR2Storage : undefined,
    });
    if (stale.found > 0) {
      console.log(
        stale.shadow
          ? `[pack-video-janitor] CHẠY BÓNG — lượt tải dở quá hạn: SẼ dọn ${stale.found}`
          : `[pack-video-janitor] Lượt tải dở quá hạn: đã dọn ${stale.cleared}/${stale.found} · lỗi ${stale.errors}`
      );
    }

    // 5. Số kho cho HQ Sức khỏe — ghi SAU CÙNG: lượt dọn hỏng giữa chừng thì số cũ đứng yên và HQ báo đỏ theo tuổi.
    const storage = await recordPackStorage(now, {
      shadow: due.shadow,
      deleted: due.deleted,
      wouldDelete: due.wouldDelete,
      errors: due.errors + stale.errors,
      staleFound: stale.found,
      staleCleared: stale.cleared,
    });
    console.log(
      `[pack-video-janitor] Kho: đang lưu ${storage.stored.count} video · ${storage.stored.mb} MB · ${storage.stored.owners} chủ shop · quá hạn chưa xóa ${storage.overdue.count} (đếm ${storage.ms} ms)`
    );
    more = more || stale.found >= PACK_VIDEO_JANITOR_BATCH;
  } catch (err) {
    console.error("[pack-video-janitor] Lỗi lượt dọn:", (err as Error).message);
  } finally {
    running = false;
  }
  return more;
}

/** Chạy một lượt; còn việc thì hẹn lượt kế sớm. Mỗi lúc chỉ MỘT hẹn sớm đang chờ. */
let soonTimer: NodeJS.Timeout | null = null;
async function runAndReschedule(): Promise<void> {
  const more = await runPackVideoJanitor();
  if (!more || soonTimer) return;
  console.log(`[pack-video-janitor] Còn việc — lượt kế sau ${PACK_VIDEO_JANITOR_SOON_MS / 60_000} phút`);
  soonTimer = setTimeout(() => {
    soonTimer = null;
    void runAndReschedule();
  }, PACK_VIDEO_JANITOR_SOON_MS);
  soonTimer.unref();
}

export function startPackVideoJanitorWorker(): void {
  if (started) return;
  started = true;
  if (janitorOff()) {
    console.log("[pack-video-janitor] TẮT (PACK_VIDEO_JANITOR_OFF=1)");
    return;
  }
  setTimeout(() => void runAndReschedule(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void runAndReschedule(), INTERVAL_MS).unref();
  console.log(
    `[pack-video-janitor] BẬT — mỗi ${INTERVAL_MS / 3_600_000}h: gộp giờ theo ngày + gán hạn giữ + ${packVideoDeleteEnabled() && isR2Configured() ? "XÓA THẬT video tới hạn" : "CHẠY BÓNG (không xóa tệp)"}`
  );
}
