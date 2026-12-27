// ============================================================
// LƯỚI CẤP TIẾN TRÌNH (27/12/2026, lát S4 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Lớp cuối cùng sau lib/express-async-net.ts: một Promise bị từ chối mà KHÔNG AI bắt (việc chạy ngầm quên .catch,
// đồng hồ hẹn giờ, thư viện ngoài…). Mặc định của Node là in lỗi rồi thoát cả tiến trình — với web, đó là mọi khách của
// mọi sản phẩm rớt cùng lúc và một lượt khởi động lại ~30 giây. Lỗi loại này gần như luôn nằm gọn trong một việc; giữ
// tiến trình sống rồi sửa lỗi đó thì rẻ hơn nhiều.
//
// Lưới: ghi một dòng log có đủ lỗi + ĐẾM lên bảng điểm (cột unhandledRejections, thẻ HQ hiện khi khác 0), KHÔNG thoát.
// Mỗi lượt đếm là một lỗi lập trình phải sửa — con số đích là 0.
//
// Lỗi ném đồng bộ ngoài mọi try (uncaughtException) KHÔNG nằm trong lưới này: lúc đó không biết việc đang dở tới đâu,
// để Node thoát và Render dựng lại như cũ.
//
// Trả về như cũ (thoát): đặt UNHANDLED_REJECTION_EXIT=1.
// ============================================================

import { scoreboard } from "./request-scoreboard";

export function exitOnUnhandledRejection(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.UNHANDLED_REJECTION_EXIT ?? "").trim() === "1";
}

/** Xử lý một lỗi không ai bắt. Tách ra để test được mà không phải làm tiến trình test thoát. */
export function handleUnhandledRejection(
  reason: unknown,
  opts: { env?: NodeJS.ProcessEnv; log?: (line: string, err: unknown) => void; exit?: (code: number) => void; now?: number } = {}
): void {
  const log = opts.log ?? ((line, err) => console.error(line, err));
  scoreboard.bump("unhandledRejections", opts.now ?? Date.now());
  if (exitOnUnhandledRejection(opts.env)) {
    log("[Lưới] Lỗi không ai bắt — UNHANDLED_REJECTION_EXIT=1 nên tiến trình thoát:", reason);
    (opts.exit ?? ((code) => process.exit(code)))(1);
    return;
  }
  log("[Lưới] Lỗi không ai bắt (unhandledRejection) — tiến trình KHÔNG thoát, đã đếm lên bảng điểm:", reason);
}

let installed = false;

/** Gắn lưới cho tiến trình này (web lẫn worker). Gọi lại là vô hại. */
export function installProcessNet(): void {
  if (installed) return;
  installed = true;
  process.on("unhandledRejection", (reason) => handleUnhandledRejection(reason));
}
