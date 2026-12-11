// ============================================================
// THƯỚC ĐO CÂU LỆNH — worker chụp chênh pg_stat_statements mỗi giờ
// (lát 4.0, docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.3; logic ở services/db-statement-watch.ts)
//
// Worker không tự đếm giờ: cứ 5 phút HỎI database "giờ này chụp chưa" (đọc đúng một dòng mốc).
// Vì thế khởi động lại bao nhiêu lần trong ngày cũng không lệch nhịp, không chụp đôi, và nhiều
// worker cùng chạy vẫn ra đúng một mẫu mỗi giờ. Chi phí: 288 lượt đọc một dòng / ngày + 24 lượt chụp.
// Tắt bằng DB_STATEMENT_WATCH_OFF=1.
// ============================================================

import { runStatementWatch } from "../services/db-statement-watch";

/** Nhịp hỏi. 5 phút → mẫu "giờ" dài 55–65 phút (số tự chọn: đủ sát đầu giờ, vẫn gần như không tốn gì). */
const ASK_INTERVAL_MS = 5 * 60 * 1000;
/** Lượt đầu sau khi bật — nhường webhook / đồng bộ nóng máy trước. */
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;

let started = false;
let running = false;

export function startDbStatementWatchWorker(): void {
  if (started) return;
  started = true;
  if (process.env.DB_STATEMENT_WATCH_OFF === "1") {
    console.log("[Đo câu lệnh] TẮT (DB_STATEMENT_WATCH_OFF=1)");
    return;
  }
  setTimeout(() => void askOnce(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void askOnce(), ASK_INTERVAL_MS).unref();
  console.log("[Đo câu lệnh] BẬT — chụp chênh pg_stat_statements mỗi giờ (chỉ ghi DB, xem ở HQ → Sức khỏe)");
}

/** Một lượt hỏi. Export để chạy tay. */
export async function askOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const r = await runStatementWatch();
    if (r.kind === "sample") {
      console.log(
        `[Đo câu lệnh] giờ ${r.bucketStart.toISOString().slice(0, 13)}h UTC: ${r.inserted} dạng câu nhóm đầu ` +
          `(${r.entries} mục, khoảng đo ${Math.round(r.windowSec / 60)} phút)`
      );
    } else if (r.kind === "baseline") {
      console.log(
        `[Đo câu lệnh] đặt mốc (${r.reason === "first" ? "lần đầu" : "khoảng đo lệch khỏi 30–90 phút"}), ${r.entries} mục — giờ này không có mẫu`
      );
    } else if (r.kind === "unavailable") {
      console.log("[Đo câu lệnh] database không có extensions.pg_stat_statements — bỏ qua");
    }
  } catch (err) {
    console.error("[Đo câu lệnh] Lỗi lượt chụp:", (err as Error).message);
  } finally {
    running = false;
  }
}
