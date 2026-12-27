// ============================================================
// GẮN CỔNG CÔNG BẰNG VÀO ĐƯỜNG REQUEST (27/12/2026, lát 2 của docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Luật của cổng ở lib/request-gate.ts, lớp của request ở config/request-lanes.ts. Tệp này chỉ nối chúng
// vào Express: `requireAuth` gọi `admitAfterAuth` ở bước cuối (lúc đã biết chủ shop), nên MỌI đường dẫn
// có đăng nhập đều đi qua đúng một chỗ.
//
// Ba chế độ theo biến REQUEST_GATE_MODE (đọc từng lượt; đường lui = xóa biến):
//   (trống)  không làm gì — đúng như trước khi có cổng.
//   shadow   đếm "lượt này lẽ ra phải chờ" nhưng KHÔNG giữ ai lại. Dùng để chọn trần bằng số thật.
//   on       xếp hàng thật; chờ quá hạn hoặc hàng quá dài thì trả 503 SERVER_BUSY kèm Retry-After.
//
// Chỗ được trả khi phản hồi đóng (xong, hoặc khách ngắt kết nối). Khách ngắt giữa chừng thì handler có thể
// còn chạy thêm ít giây sau khi chỗ đã trả — chấp nhận: cổng là van an toàn, không cần chính xác tuyệt đối.
//
// PHẢN HỒI ĐÃ ĐÓNG TRƯỚC KHI TỚI CỔNG (27/12/2026): khách ngắt kết nối lúc `requireAuth` còn chờ database thì
// sự kiện "close" đã xảy ra rồi, gắn `res.once("close", …)` sau đó sẽ KHÔNG BAO GIỜ được gọi. Bản chạy bóng đầu
// tiên vì vậy giữ chỗ của các lượt đó tới khi web khởi động lại (12:53 27/12 một shop mở app lúc máy nghẽn, app
// ngắt 6 request ở giây 5,3; từ 13h mọi lượt nặng bị đếm là "cả máy đã ≥ 8"). Luật: lượt như vậy KHÔNG qua cổng,
// không đếm. Chạy bóng vẫn gọi next() (không đổi hành vi so với khi tắt); bật thật thì dừng, vì không còn ai
// để trả lời. Mọi chỗ gắn "close" để trả chỗ phải nằm SAU lần kiểm này, cùng một nhịp đồng bộ.
// ============================================================

import type { NextFunction, Request, Response } from "express";

import { classifyRequest } from "../config/request-lanes";
import { GateBusyError, createGate, gateMode, type Arrival, type Gate, type GateMode } from "../lib/request-gate";
import { SERVER_BUSY_CODE } from "../lib/request-ledger";
import { scoreboard, type ScoreField } from "../lib/request-scoreboard";

/** Mọi tài khoản HQ dùng chung một hàng. */
const HQ_KEY = "hq";
const LOG_WINDOW_MS = 10 * 60_000;
/** Khách nên thử lại sau bấy nhiêu giây khi bị từ chối. */
const RETRY_AFTER_SEC = 5;

const OWNER_STEPS: readonly [number, ScoreField][] = [
  [1, "gateOver1"],
  [2, "gateOver2"],
  [3, "gateOver3"],
  [4, "gateOver4"],
];
const TOTAL_STEPS: readonly [number, ScoreField][] = [
  [4, "gateBusy4"],
  [6, "gateBusy6"],
  [8, "gateBusy8"],
];

/** Phản hồi đã xong hoặc khách đã ngắt kết nối: sự kiện "close" đã (hoặc sắp) qua, không dùng nó để trả chỗ được. */
const isGone = (res: Response): boolean => res.destroyed || res.writableEnded;

interface WindowStats {
  start: number;
  heavy: number;
  over: number[];
  busy: number[];
  peakOwner: number;
  peakOwnerKey: string;
  peakTotal: number;
  queued: number;
  waitMs: number;
  maxWaitMs: number;
  rejected: number;
}

const freshWindow = (start: number): WindowStats => ({
  start,
  heavy: 0,
  over: [0, 0, 0, 0],
  busy: [0, 0, 0],
  peakOwner: 0,
  peakOwnerKey: "",
  peakTotal: 0,
  queued: 0,
  waitMs: 0,
  maxWaitMs: 0,
  rejected: 0,
});

/** Một dòng tổng mỗi 10 phút — đọc nhanh trên log; số đầy đủ nằm ở bảng request_hourly_stats. Xuất ra để test. */
export function formatGateWindow(w: WindowStats, mode: GateMode): string {
  const head =
    `[${mode === "on" ? "Cổng" : "Cổng bóng"}] 10 phút: ${w.heavy} lượt nặng` +
    ` · cùng shop đã có ≥1/2/3/4 lượt đang chạy: ${w.over.join("/")}` +
    ` · cả máy đã ≥4/6/8: ${w.busy.join("/")}` +
    ` · đỉnh một shop ${w.peakOwner}${w.peakOwnerKey ? ` (…${w.peakOwnerKey.slice(-6)})` : ""}` +
    ` · đỉnh cả máy ${w.peakTotal}`;
  if (mode !== "on") return head;
  return (
    `${head} · phải chờ ${w.queued} lượt (tổng ${(w.waitMs / 1000).toFixed(1)} giây,` +
    ` lâu nhất ${(w.maxWaitMs / 1000).toFixed(1)} giây) · từ chối ${w.rejected}`
  );
}

export interface GateMiddlewareOptions {
  gate?: Gate;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  log?: (line: string) => void;
}

/** Dựng middleware. Tham số chỉ để test thay cổng / biến môi trường / đồng hồ; production dùng mặc định. */
export function createGateMiddleware(opts: GateMiddlewareOptions = {}) {
  const gate = opts.gate ?? createGate();
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((line: string) => console.log(line));
  let win = freshWindow(now());

  function roll(mode: GateMode): void {
    const t = now();
    if (t - win.start < LOG_WINDOW_MS) return;
    if (win.heavy > 0) log(formatGateWindow(win, mode));
    win = freshWindow(t);
  }

  /** Ghi số đếm lúc một lượt tới cổng. Trang HQ không tính vào các bậc "cùng shop" (HQ có trần riêng). */
  function noteArrival(a: Arrival, key: string, isHq: boolean): void {
    win.heavy++;
    scoreboard.bump("gateHeavy");
    if (!isHq) {
      OWNER_STEPS.forEach(([at, field], i) => {
        if (a.ownerRunning >= at) {
          win.over[i]++;
          scoreboard.bump(field);
        }
      });
      if (a.ownerRunning + 1 > win.peakOwner) {
        win.peakOwner = a.ownerRunning + 1;
        win.peakOwnerKey = key;
      }
    }
    TOTAL_STEPS.forEach(([at, field], i) => {
      if (a.totalRunning >= at) {
        win.busy[i]++;
        scoreboard.bump(field);
      }
    });
    win.peakTotal = Math.max(win.peakTotal, a.totalRunning + 1);
  }

  return function admitAfterAuth(req: Request, res: Response, next: NextFunction): void {
    const mode = gateMode(env);
    if (mode === "off") {
      next();
      return;
    }
    const tagged = req as Request & { __gated?: boolean; ownerId?: string };
    const klass = tagged.__gated ? null : classifyRequest(req.method, (req.originalUrl || req.url).split("?")[0]);
    const key = klass === "hq" ? HQ_KEY : tagged.ownerId;
    if (!klass || !key) {
      next();
      return;
    }
    tagged.__gated = true;
    if (isGone(res)) {
      if (mode === "shadow") next();
      return;
    }
    roll(mode);
    noteArrival(gate.arrival(key), key, klass === "hq");

    if (mode === "shadow") {
      res.once("close", gate.observe(key));
      next();
      return;
    }

    const ticket = gate.acquire(key, klass);
    const leftEarly = () => ticket.cancel();
    res.once("close", leftEarly);
    ticket.ready.then(
      (admission) => {
        res.off("close", leftEarly);
        if (admission.waitedMs > 0) {
          win.queued++;
          win.waitMs += admission.waitedMs;
          win.maxWaitMs = Math.max(win.maxWaitMs, admission.waitedMs);
          scoreboard.bump("gateQueued");
          scoreboard.bump("gateWaitMs", now(), Math.round(admission.waitedMs));
        }
        // Khách đã bỏ đi đúng lúc tới lượt: trả chỗ ngay, không chạy handler.
        if (res.destroyed || res.writableEnded) {
          admission.release();
          return;
        }
        res.once("close", admission.release);
        next();
      },
      (err: unknown) => {
        res.off("close", leftEarly);
        const reason = err instanceof GateBusyError ? err.reason : "timeout";
        if (reason === "aborted") return; // khách tự ngắt khi còn đang chờ — không còn ai để trả lời
        win.rejected++;
        scoreboard.bump("gateRejected");
        if (res.headersSent) return;
        res.setHeader("Retry-After", String(RETRY_AFTER_SEC));
        res.status(503).json({
          error: "Tài khoản đang tải nhiều dữ liệu cùng lúc. Vui lòng thử lại sau ít giây.",
          code: SERVER_BUSY_CODE,
        });
      }
    ).catch((err: unknown) => {
      // Không được để lọt thành unhandled rejection: 25/11/2026 web tự thoát hai lần vì một middleware async ném lỗi.
      console.error("[Cổng] Lỗi không ngờ trong cổng — cho request đi tiếp:", err);
      if (!res.headersSent && !res.destroyed) next();
    });
  };
}

/** Cổng của tiến trình này — `requireAuth` gọi ở bước cuối. */
export const admitAfterAuth = createGateMiddleware();
