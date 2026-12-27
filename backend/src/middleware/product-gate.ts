// ============================================================
// CỔNG SẢN PHẨM (27/12/2026, lát S2 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Mỗi sản phẩm con có một trần số request chạy cùng lúc trong tiến trình web (ngân sách khai ở config/products.ts).
// Vượt trần thì request của CHÍNH sản phẩm đó chờ ngắn rồi nhận 503 kèm Retry-After; Hubsell không chờ thay.
// Dùng lại máy của cổng theo shop (lib/request-gate.ts: xếp hàng theo chủ shop, ai đang chạy ít nhất vào trước),
// mỗi sản phẩm một cổng riêng — hàng chờ của sản phẩm này không dính sản phẩm kia, không dính cổng của Hubsell.
//
// Ba chế độ theo biến `gateModeEnv` của sản phẩm (PACKING_GATE_MODE), đọc từng lượt; đường lui = xóa biến:
//   (trống)  không làm gì.
//   shadow   đếm "lượt này lẽ ra phải chờ" nhưng KHÔNG giữ ai lại.
//   on       xếp hàng thật; chờ quá hạn hoặc hàng quá dài thì trả 503 SERVER_BUSY.
//
// Gắn SAU bước xác thực của sản phẩm (đã biết chủ shop) và TRƯỚC router của nó. Request không có chủ shop thì đi thẳng.
// Số lượt bị từ chối tự vào bảng điểm theo nhóm (cột "bị báo bận" — lib/request-scoreboard.ts đếm mọi 503 / 429).
//
// Như cổng theo shop: trần nằm trong bộ nhớ từng tiến trình. Đây là van an toàn, không phải khóa nghiệp vụ.
// ============================================================

import type { NextFunction, Request, Response } from "express";

import { productBudget, type ProductKey } from "../config/products";
import { GateBusyError, createGate, type Gate, type GateLimits, type GateMode } from "../lib/request-gate";
import { isRuntimeSwitchKey, readSwitch } from "../lib/runtime-switches";
import { SERVER_BUSY_CODE } from "../lib/request-ledger";

const LOG_WINDOW_MS = 10 * 60_000;

/**
 * Giá trị một công tắc của sản phẩm. Tên công tắc khai trong ngân sách (config/products.ts); nếu tên đó nằm trong danh
 * sách đổi được lúc đang chạy (lib/runtime-switches.ts, lát S5) thì bảng platform_switches đè biến môi trường.
 */
function switchOf(name: string, env: NodeJS.ProcessEnv): string {
  return isRuntimeSwitchKey(name) ? readSwitch(name, env) : (env[name] ?? "");
}

// ───────── Van tổng (lát S5) ─────────

export type ValveState = "open" | "readonly" | "busy";

export function productValve(product: ProductKey, env: NodeJS.ProcessEnv = process.env): ValveState {
  const v = switchOf(productBudget(product).valveEnv, env).trim().toLowerCase();
  return v === "readonly" || v === "busy" ? v : "open";
}

/** Khách nên chờ bao lâu khi van đóng: lâu hơn cổng (van là quyết định của người vận hành, không tự hết sau vài giây). */
const VALVE_RETRY_AFTER_SEC = 60;

/**
 * Van tổng của một sản phẩm. Gắn TRƯỚC bước xác thực: lượt bị chặn không tốn một câu database nào.
 * `path` là phần sau tiền tố của sản phẩm (req.path khi gắn bằng app.use(prefix, …)).
 */
export function createProductValve(product: ProductKey, opts: { env?: NodeJS.ProcessEnv; random?: () => number } = {}) {
  const env = opts.env ?? process.env;
  const random = opts.random ?? Math.random;
  const newWork = productBudget(product).newWork;
  const isNewWork = (method: string, path: string) => {
    const p = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path || "/";
    return newWork.some(([m, w]) => m === method && w === p);
  };
  return function productValveGate(req: Request, res: Response, next: NextFunction): void {
    const state = productValve(product, env);
    if (state === "open" || (state === "readonly" && !isNewWork(req.method, req.path))) {
      next();
      return;
    }
    // Cộng thêm tối đa 30 giây ngẫu nhiên để các máy quay không quay lại cùng một giây khi van mở.
    res.setHeader("Retry-After", String(VALVE_RETRY_AFTER_SEC + Math.floor(random() * 30)));
    res.status(503).json({
      error:
        state === "busy"
          ? "Tính năng đang tạm dừng ít phút để bảo trì. Video đã quay vẫn nằm trong máy và sẽ tự gửi lại."
          : "Tạm thời chưa nhận video mới. Video đã quay vẫn nằm trong máy và sẽ tự gửi lại.",
      code: "PRODUCT_PAUSED",
    });
  };
}

/** Chế độ của cổng một sản phẩm, đọc từ biến môi trường khai trong ngân sách của nó. */
export function productGateMode(product: ProductKey, env: NodeJS.ProcessEnv = process.env): GateMode {
  const v = switchOf(productBudget(product).gateModeEnv, env).trim().toLowerCase();
  return v === "shadow" || v === "on" ? v : "off";
}

/** Trần của cổng một sản phẩm, đúng dạng mà lib/request-gate.ts dùng (`hq` không dùng tới). */
export function productGateLimits(product: ProductKey): GateLimits {
  const g = productBudget(product).gate;
  return { perOwner: g.perOwner, hq: 1, global: g.global, waitMs: g.waitMs, maxQueue: g.maxQueue };
}

/**
 * Số giây khách nên chờ trước khi thử lại: 2–5 giây, NGẪU NHIÊN — để một loạt máy quay bị từ chối cùng lúc không
 * quay lại cùng một giây.
 */
export function retryAfterSec(random: () => number = Math.random): number {
  return 2 + Math.floor(random() * 4);
}

interface WindowStats {
  start: number;
  seen: number;
  overOwner: number;
  overGlobal: number;
  peakOwner: number;
  peakTotal: number;
  queued: number;
  maxWaitMs: number;
  rejected: number;
}

const fresh = (start: number): WindowStats => ({
  start,
  seen: 0,
  overOwner: 0,
  overGlobal: 0,
  peakOwner: 0,
  peakTotal: 0,
  queued: 0,
  maxWaitMs: 0,
  rejected: 0,
});

/** Một dòng tổng mỗi 10 phút. Xuất ra để test. */
export function formatProductGateWindow(product: ProductKey, w: WindowStats, mode: GateMode, limits: GateLimits): string {
  const head =
    `[Cổng ${product}${mode === "on" ? "" : " bóng"}] 10 phút: ${w.seen} lượt` +
    ` · tới lúc cùng shop đã đủ ${limits.perOwner} lượt đang chạy: ${w.overOwner}` +
    ` · tới lúc cả sản phẩm đã đủ ${limits.global}: ${w.overGlobal}` +
    ` · đỉnh một shop ${w.peakOwner} · đỉnh cả sản phẩm ${w.peakTotal}`;
  if (mode !== "on") return head;
  return `${head} · phải chờ ${w.queued} lượt (lâu nhất ${(w.maxWaitMs / 1000).toFixed(1)} giây) · từ chối ${w.rejected}`;
}

export interface ProductGateOptions {
  /** Trần dùng cho cả cổng lẫn số đếm. Mặc định lấy từ ngân sách của sản phẩm. */
  limits?: () => GateLimits;
  gate?: Gate;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  log?: (line: string) => void;
  random?: () => number;
}

/** Phản hồi đã xong hoặc khách đã ngắt kết nối: sự kiện "close" đã qua, không dùng nó để trả chỗ được. */
const isGone = (res: Response): boolean => res.destroyed || res.writableEnded;

/** Dựng cổng cho một sản phẩm. Tham số chỉ để test thay cổng / biến môi trường / đồng hồ. */
export function createProductGate(product: ProductKey, opts: ProductGateOptions = {}) {
  const limits = opts.limits ?? (() => productGateLimits(product));
  const gate = opts.gate ?? createGate(limits);
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((line: string) => console.log(line));
  const random = opts.random ?? Math.random;
  let win = fresh(now());

  function roll(mode: GateMode): void {
    const t = now();
    if (t - win.start < LOG_WINDOW_MS) return;
    if (win.seen > 0) log(formatProductGateWindow(product, win, mode, limits()));
    win = fresh(t);
  }

  return function productGate(req: Request, res: Response, next: NextFunction): void {
    const mode = productGateMode(product, env);
    const key = (req as Request & { ownerId?: string }).ownerId;
    if (mode === "off" || !key) {
      next();
      return;
    }
    // Khách đã ngắt trước khi tới cổng: không đếm, không giữ chỗ (bài học của cổng theo shop, 27/12/2026).
    if (isGone(res)) {
      if (mode === "shadow") next();
      return;
    }
    roll(mode);
    const l = limits();
    const a = gate.arrival(key);
    win.seen++;
    if (a.ownerRunning >= l.perOwner) win.overOwner++;
    if (a.totalRunning >= l.global) win.overGlobal++;
    win.peakOwner = Math.max(win.peakOwner, a.ownerRunning + 1);
    win.peakTotal = Math.max(win.peakTotal, a.totalRunning + 1);

    if (mode === "shadow") {
      res.once("close", gate.observe(key));
      next();
      return;
    }

    const ticket = gate.acquire(key, "heavy");
    const leftEarly = () => ticket.cancel();
    res.once("close", leftEarly);
    ticket.ready
      .then(
        (admission) => {
          res.off("close", leftEarly);
          if (admission.waitedMs > 0) {
            win.queued++;
            win.maxWaitMs = Math.max(win.maxWaitMs, admission.waitedMs);
          }
          if (isGone(res)) {
            admission.release();
            return;
          }
          res.once("close", admission.release);
          next();
        },
        (err: unknown) => {
          res.off("close", leftEarly);
          const reason = err instanceof GateBusyError ? err.reason : "timeout";
          if (reason === "aborted") return; // khách tự ngắt khi còn đang chờ
          win.rejected++;
          if (res.headersSent) return;
          res.setHeader("Retry-After", String(retryAfterSec(random)));
          res.status(503).json({ error: "Máy chủ đang bận. Tự thử lại sau ít giây.", code: SERVER_BUSY_CODE });
        }
      )
      .catch((err: unknown) => {
        // Không để lọt thành unhandled rejection (Express 4: cả tiến trình web thoát).
        console.error(`[Cổng ${product}] Lỗi không ngờ trong cổng — cho request đi tiếp:`, err);
        if (!res.headersSent && !res.destroyed) next();
      });
  };
}
