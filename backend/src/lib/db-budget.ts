// ============================================================
// NGÂN SÁCH KẾT NỐI THEO SHOP Ở TẦNG GỌI DATABASE (30/12/2026, lát C4 + C5 của
// docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17 — nguyên tắc 12 của mô hình lớn).
//
// Vì sao: cổng theo shop (lib/request-gate.ts) đếm REQUEST, nhưng thứ khan là KẾT NỐI của bể chính (5). Máy chủ có
// 39 chỗ một request bắn từ 4 câu song song, 11 chỗ từ 6 câu (`realized-pnl/insights` 12, `fee-audit` 6): một request
// đã đủ giữ cả bể, trần 4 request mỗi shop không giữ được gì. Sáng 30/12/2026 ba cú nghẽn đều như vậy (khuôn K8:
// request rộng hơn bể). Muốn giữ được thứ khan thì phải đếm ở đúng nơi nó được lấy: tầng gọi database.
//
// Luật:
//   · Chỉ tính câu chạy TRONG request có đăng nhập (lib/request-context.ts). Webhook, worker, lượt nền không tính.
//   · Câu trong một giao dịch không tính: giao dịch giữ sẵn một kết nối, bắt câu bên trong xếp hàng là tự khóa mình.
//     Số câu loại này được đếm ra dòng log để biết phần ngân sách chưa phủ lớn tới đâu.
//   · Mỗi shop chạy cùng lúc tối đa `perShop` câu trên bể chính, cộng mọi request của shop đó. Vượt thì câu chờ trong
//     hàng CỦA CHÍNH SHOP ĐÓ, ai tới trước chạy trước. Chờ quá `waitMs` thì ném DbBudgetBusyError (bộ xử lý lỗi chung
//     trả 503 SERVER_BUSY như cổng).
//   · Giữa các shop không cần trần riêng: bể của Prisma là trần chung, và khi mỗi shop bị chặn ở `perShop` thì hàng
//     chờ của bể không còn bị một shop chiếm.
//
// Ba chế độ theo công tắc DB_BUDGET_MODE (đổi được lúc đang chạy): trống = tắt hẳn · shadow = chỉ đếm, không giữ câu
// nào (lát C4, thước đo) · on = xếp hàng thật (lát C5). Mỗi 10 phút một dòng `[Bể chính]`.
//
// Trạng thái nằm trong RAM của tiến trình và ĐÚNG là phải thế: thứ được bảo vệ là bể kết nối của chính tiến trình này
// (cùng lý với lib/request-gate.ts). Mất khi khởi động lại là vô hại. Tệp thuần: không Prisma, không Express.
// ============================================================

import type { RequestContext } from "./request-context";
import { readSwitch } from "./runtime-switches";

export type DbBudgetMode = "off" | "shadow" | "on";

export function dbBudgetMode(env: NodeJS.ProcessEnv = process.env): DbBudgetMode {
  const v = readSwitch("DB_BUDGET_MODE", env).trim().toLowerCase();
  return v === "shadow" || v === "on" ? v : "off";
}

/**
 * Trần câu chạy cùng lúc của một shop. MẶC ĐỊNH 2 LÀ TỰ CHỌN (bể 5: hai shop dồn cùng lúc vẫn còn một chỗ cho shop
 * thứ ba); chốt lại bằng số của chế độ shadow (cột "lẽ ra phải chờ" của dòng `[Bể chính]`).
 */
export const DEFAULT_DB_BUDGET_PER_SHOP = 2;

export function dbBudgetPerShop(env: NodeJS.ProcessEnv = process.env): number {
  const raw = readSwitch("DB_BUDGET_PER_SHOP", env).trim();
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 1 && n <= 20 ? n : DEFAULT_DB_BUDGET_PER_SHOP;
}

/** Hạn chờ một chỗ — bằng hạn chờ của cổng theo shop (25 giây), dưới mức trình duyệt cắt request. */
export const DB_BUDGET_WAIT_MS = 25_000;

/** Các mức trần được đếm thử ở chế độ shadow: "nếu trần là N thì câu này phải chờ". */
export const SHADOW_CAPS = [1, 2, 3, 4] as const;

export class DbBudgetBusyError extends Error {
  readonly code = "DB_BUDGET_BUSY";
  constructor(readonly ownerKey: string) {
    super("Tài khoản đang chạy nhiều câu database cùng lúc, câu này chờ quá hạn");
    this.name = "DbBudgetBusyError";
  }
}

interface Waiter {
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  enqueuedAt: number;
}

interface Window {
  queries: number;
  outside: number;
  inTx: number;
  owners: Set<string>;
  peakTotal: number;
  peakOwner: number;
  peakOwnerKey: string;
  peakOwnerPath: string;
  wouldWait: number[];
  waited: number;
  waitSumMs: number;
  waitMaxMs: number;
  rejected: number;
  slowestMs: number;
  slowestPath: string;
}

const freshWindow = (): Window => ({
  queries: 0,
  outside: 0,
  inTx: 0,
  owners: new Set(),
  peakTotal: 0,
  peakOwner: 0,
  peakOwnerKey: "",
  peakOwnerPath: "",
  wouldWait: SHADOW_CAPS.map(() => 0),
  waited: 0,
  waitSumMs: 0,
  waitMaxMs: 0,
  rejected: 0,
  slowestMs: 0,
  slowestPath: "",
});

/** Trần số shop được nhớ trong một cửa sổ đo — chỉ để đếm "bao nhiêu shop", không phình theo số khách. */
const MAX_OWNERS_PER_WINDOW = 5_000;

export interface DbBudgetDeps {
  mode: () => DbBudgetMode;
  perShop: () => number;
  waitMs: number;
  now: () => number;
}

export interface DbBudget {
  /**
   * Chạy một câu database. `ctx` = ngữ cảnh request (undefined = ngoài request), `inTx` = câu nằm trong một giao dịch.
   * `exec` chỉ được gọi MỘT lần, sau khi có chỗ.
   */
  run<T>(ctx: RequestContext | undefined, inTx: boolean, exec: () => Promise<T>): Promise<T>;
  /** Dòng tổng của cửa sổ vừa qua rồi mở cửa sổ mới; null = không có câu nào được đếm. */
  drainLine(): string | null;
  /** Số đang chạy / đang chờ — cho test. */
  snapshot(): { total: number; running: Record<string, number>; queued: Record<string, number> };
}

export function createDbBudget(deps: DbBudgetDeps): DbBudget {
  const running = new Map<string, number>();
  const queues = new Map<string, Waiter[]>();
  let total = 0;
  let win = freshWindow();
  let winMode: DbBudgetMode = "off";

  const ownerRunning = (key: string) => running.get(key) ?? 0;

  function start(ctx: RequestContext): void {
    const n = ownerRunning(ctx.ownerKey) + 1;
    running.set(ctx.ownerKey, n);
    total++;
    if (total > win.peakTotal) win.peakTotal = total;
    if (n > win.peakOwner) {
      win.peakOwner = n;
      win.peakOwnerKey = ctx.ownerKey;
      win.peakOwnerPath = ctx.path;
    }
  }

  /** Trả chỗ. Bật thật: có người của cùng shop đang chờ thì chỗ này trao thẳng cho người đó (ai tới trước vào trước). */
  function finish(key: string): void {
    total--;
    const q = queues.get(key);
    const next = q?.shift();
    if (q && q.length === 0) queues.delete(key);
    if (next) {
      // Chỗ chuyển tay: số đang chạy của shop giữ nguyên, tổng cộng lại một.
      total++;
      clearTimeout(next.timer);
      const waited = deps.now() - next.enqueuedAt;
      win.waited++;
      win.waitSumMs += waited;
      if (waited > win.waitMaxMs) win.waitMaxMs = waited;
      next.resolve();
      return;
    }
    const left = ownerRunning(key) - 1;
    if (left > 0) running.set(key, left);
    else running.delete(key);
  }

  function waitForSlot(ctx: RequestContext): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        enqueuedAt: deps.now(),
        timer: setTimeout(() => {
          const q = queues.get(ctx.ownerKey);
          const i = q ? q.indexOf(waiter) : -1;
          if (i < 0) return; // đã được trao chỗ đúng lúc hết hạn
          q!.splice(i, 1);
          if (q!.length === 0) queues.delete(ctx.ownerKey);
          win.rejected++;
          reject(new DbBudgetBusyError(ctx.ownerKey));
        }, deps.waitMs),
      };
      waiter.timer.unref?.();
      const q = queues.get(ctx.ownerKey);
      if (q) q.push(waiter);
      else queues.set(ctx.ownerKey, [waiter]);
    });
  }

  async function timed<T>(ctx: RequestContext, exec: () => Promise<T>): Promise<T> {
    const t0 = deps.now();
    try {
      return await exec();
    } finally {
      const ms = deps.now() - t0;
      if (ms > win.slowestMs) {
        win.slowestMs = ms;
        win.slowestPath = ctx.path;
      }
      finish(ctx.ownerKey);
    }
  }

  return {
    async run<T>(ctx: RequestContext | undefined, inTx: boolean, exec: () => Promise<T>): Promise<T> {
      const mode = deps.mode();
      if (mode === "off") return exec();
      winMode = mode;
      if (!ctx) {
        win.outside++;
        return exec();
      }
      if (inTx) {
        win.inTx++;
        return exec();
      }
      win.queries++;
      if (win.owners.size < MAX_OWNERS_PER_WINDOW) win.owners.add(ctx.ownerKey);
      const already = ownerRunning(ctx.ownerKey);
      SHADOW_CAPS.forEach((cap, i) => {
        if (already >= cap) win.wouldWait[i]++;
      });

      if (mode === "on" && (already >= deps.perShop() || queues.has(ctx.ownerKey))) {
        // Hết chỗ của shop này (hoặc đã có người của shop đang chờ: không chen ngang). Khi được trao chỗ thì số đang
        // chạy của shop đã tính sẵn cho mình (xem finish), nên không gọi start nữa.
        await waitForSlot(ctx);
        if (total > win.peakTotal) win.peakTotal = total;
        return timed(ctx, exec);
      }
      start(ctx);
      return timed(ctx, exec);
    },

    drainLine(): string | null {
      const counted = win.queries + win.outside + win.inTx;
      if (counted === 0) return null;
      const pct = (n: number) => (win.queries ? ((n / win.queries) * 100).toFixed(1) : "0.0");
      const head =
        `[Bể chính${winMode === "on" ? "" : " bóng"}] 10 phút: ${win.queries} câu của ${win.owners.size} shop` +
        ` · cùng lúc nhiều nhất cả máy ${win.peakTotal}` +
        ` · một shop nhiều nhất ${win.peakOwner}${win.peakOwnerKey ? ` (…${win.peakOwnerKey.slice(-6)}, ${win.peakOwnerPath})` : ""}` +
        ` · tới khi shop đã có ≥${SHADOW_CAPS.join("/")} câu đang chạy: ${win.wouldWait.join("/")}` +
        ` (${win.wouldWait.map(pct).join("/")} %)` +
        ` · câu lâu nhất ${(win.slowestMs / 1000).toFixed(1)} giây${win.slowestPath ? ` (${win.slowestPath})` : ""}` +
        ` · trong giao dịch ${win.inTx} · ngoài request ${win.outside}`;
      const tail =
        winMode === "on"
          ? ` · phải chờ ${win.waited} câu (tổng ${(win.waitSumMs / 1000).toFixed(1)} giây, lâu nhất ${(win.waitMaxMs / 1000).toFixed(1)} giây)` +
            ` · quá hạn ${win.rejected}`
          : "";
      win = freshWindow();
      return head + tail;
    },

    snapshot() {
      return {
        total,
        running: Object.fromEntries(running),
        queued: Object.fromEntries([...queues].map(([k, q]) => [k, q.length])),
      };
    },
  };
}

/** Ngân sách của tiến trình này. */
export const processDbBudget: DbBudget = createDbBudget({
  mode: () => dbBudgetMode(),
  perShop: () => dbBudgetPerShop(),
  waitMs: DB_BUDGET_WAIT_MS,
  now: Date.now,
});
