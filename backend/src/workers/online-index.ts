// ============================================================
// DỰNG CHỈ MỤC TRỰC TUYẾN — worker hỏi mỗi 20 phút, chỉ làm trong khung giờ vắng
// (logic + lý do ở services/online-index.ts; lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)
//
// Việc phải làm lấy từ database: mỗi lượt hỏi "chỉ mục nào trong danh sách còn thiếu". Khởi động lại bao nhiêu lần
// cũng không dựng đôi; nhiều worker thì khóa tư vấn chọn một. 20 phút một lượt → mỗi đêm tối đa năm lượt bắt đầu
// được (03:00–04:29), mỗi lượt nhiều nhất một chỉ mục, không bao giờ hai chỉ mục dựng sát nhau.
// Hai chốt an toàn nằm trong tiến trình:
//   · Mỗi đêm chỉ cho HAI lượt lỗi. Lỗi lặp lại (ví dụ bị cắt vì hết thời gian) mà cứ thử tiếp là mỗi lượt đọc cả
//     bảng thêm hai lần — đốt đĩa tới sáng mà không ai biết. Hết hai lượt thì nghỉ tới đêm sau, ghi log to.
//   · Một lượt treo quá 60 phút (kết nối chết lặng giữa câu dựng) thì bỏ, không để cờ "đang chạy" kẹt tới lần khởi
//     động lại. Chỉ mục dựng xong hay chưa phải xem ở database (pg_index.indisvalid), đừng chỉ tin dòng log.
// Tắt: ONLINE_INDEX_BUILD_OFF=1.
// ============================================================

import { type OnlineIndexResult, onlineIndexLogLine, runOnlineIndexBuild } from "../services/online-index";

/** Nhịp hỏi (số tự chọn — xem đầu tệp). */
const ASK_INTERVAL_MS = 20 * 60 * 1000;
/** Lượt đầu sau khi bật — nhường webhook / đồng bộ nóng máy trước. */
const FIRST_RUN_DELAY_MS = 3 * 60 * 1000;

/** Số lượt lỗi cho phép trong một đêm. */
const MAX_FAILURES_PER_NIGHT = 2;
/** Một lượt treo quá ngần này thì bỏ (câu dựng tự bị cắt ở 45 phút). */
const WATCHDOG_MS = 60 * 60 * 1000;

let started = false;
let running = false;
let nightKey = "";
let nightFailures = 0;
let nightLockedLogged = false;

/** Khóa ngày (giờ Việt Nam) của "đêm" hiện tại — đổi ngày thì bộ đếm lỗi về 0. */
function currentNightKey(now: Date): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

export function startOnlineIndexWorker(): void {
  if (started) return;
  started = true;
  if (process.env.ONLINE_INDEX_BUILD_OFF === "1") {
    console.log("[Chỉ mục] TẮT (ONLINE_INDEX_BUILD_OFF=1)");
    return;
  }
  setTimeout(() => void askOnce(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void askOnce(), ASK_INTERVAL_MS).unref();
  console.log("[Chỉ mục] BẬT — chỉ mục còn thiếu được dựng CONCURRENTLY trong khung giờ vắng (services/online-index.ts)");
}

/** Một lượt hỏi. Export để chạy tay. */
export async function askOnce(now: Date = new Date()): Promise<void> {
  if (running) return;
  const key = currentNightKey(now);
  if (key !== nightKey) {
    nightKey = key;
    nightFailures = 0;
    nightLockedLogged = false;
  }
  if (nightFailures >= MAX_FAILURES_PER_NIGHT) return;
  running = true;
  let watchdog: NodeJS.Timeout | undefined;
  try {
    const timedOut = new Promise<OnlineIndexResult>((resolve) => {
      watchdog = setTimeout(
        () => resolve({ kind: "failed", name: "", error: `lượt dựng không trả lời sau ${WATCHDOG_MS / 60_000} phút — bỏ lượt này, kiểm pg_index.indisvalid` }),
        WATCHDOG_MS
      );
      watchdog.unref();
    });
    const r = await Promise.race([runOnlineIndexBuild({ now }), timedOut]);
    if (r.kind === "locked") {
      if (nightLockedLogged) return;
      nightLockedLogged = true;
    }
    const line = onlineIndexLogLine(r);
    if (r.kind === "failed") {
      nightFailures++;
      console.error(
        `${line}${nightFailures >= MAX_FAILURES_PER_NIGHT ? ` — ĐÃ ${nightFailures} LƯỢT LỖI, nghỉ tới đêm sau` : ""}`
      );
    } else if (line) {
      console.log(line);
    }
  } catch (err) {
    nightFailures++;
    console.error("[Chỉ mục] Lỗi lượt hỏi:", (err as Error).message);
  } finally {
    if (watchdog) clearTimeout(watchdog);
    running = false;
  }
}
