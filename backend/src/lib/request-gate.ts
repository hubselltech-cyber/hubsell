// ============================================================
// CỔNG CÔNG BẰNG THEO SHOP (27/12/2026, lát 2 của docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Web có một bể 5 kết nối database cho mọi shop. Một shop bắn 20 báo cáo cùng lúc (mở app, lưu giá vốn
// liên tục, mở nhiều tab) là chiếm hết bể, shop khác phải chờ theo — 26/12/2026 có lúc cả việc kiểm
// đăng nhập của shop khác chờ 49 giây. Cổng này đổi NGƯỜI CHỜ: việc nặng của shop nào xếp hàng trong
// hàng của chính shop đó, shop khác đi tiếp.
//
// Luật:
//   · Mỗi khóa (một shop, hoặc "hq" cho trang HQ) chạy cùng lúc tối đa `perOwner` (HQ: `hq`) lượt nặng.
//   · Cả tiến trình chạy cùng lúc tối đa `global` lượt nặng.
//   · Vượt trần thì xếp hàng THEO KHÓA, trong một khóa ai tới trước vào trước. Khi có chỗ trống, khóa
//     đang chạy ÍT nhất được vào trước; bằng nhau thì người chờ lâu nhất.
//   · Chờ quá `waitMs`, hoặc hàng của khóa đã dài `maxQueue`, thì từ chối (nơi gọi trả 503).
//
// Trạng thái nằm trong RAM của tiến trình và ĐÚNG là phải thế: thứ được bảo vệ là bể kết nối, mà bể kết
// nối là của từng tiến trình. Chạy nhiều máy web thì mỗi máy có bể riêng và cổng riêng. Đây là van an
// toàn, không phải khóa nghiệp vụ; mất khi khởi động lại là vô hại.
//
// Tệp này thuần (không Express, không database) để test được từng luật. Nó chỉ nhập lib/runtime-switches (cũng thuần).
// ============================================================

import { readSwitch } from "./runtime-switches";

export interface GateLimits {
  /** Lượt nặng chạy cùng lúc của một shop. */
  perOwner: number;
  /** Lượt chạy cùng lúc của trang HQ (chung mọi tài khoản HQ). */
  hq: number;
  /** Lượt nặng chạy cùng lúc của cả tiến trình. */
  global: number;
  /** Chờ tối đa bấy lâu rồi từ chối. */
  waitMs: number;
  /** Hàng chờ tối đa của một khóa; đầy thì từ chối ngay. */
  maxQueue: number;
}

/**
 * MẶC ĐỊNH TỰ CHỌN, chưa có nguồn ngoài; chốt lại bằng số của chế độ chạy bóng (bản thiết kế mục 6):
 *   perOwner 2 — app mở lạnh bắn ~13 request (đo 18/12/2026), khoảng một nửa là nặng; máy khỏe mỗi lượt
 *                dưới 1 giây nên hàng 6–8 lượt hết trong vài giây.
 *   global 6   — bể chính 5 kết nối; phần lớn lượt nặng chạy từng câu một.
 *   hq 1       — trang HQ 7–21 giây mỗi lượt, hai lần mở trùng hai cú nghẽn 26/12/2026.
 *   waitMs 25 giây — bằng hạn chờ phát hành hóa đơn đơn lẻ (dưới mức trình duyệt cắt request).
 *   maxQueue 30 — hai thiết bị cùng mở app lạnh là 26 request.
 */
export const DEFAULT_GATE_LIMITS: GateLimits = { perOwner: 2, hq: 1, global: 6, waitMs: 25_000, maxQueue: 30 };

export type GateMode = "off" | "shadow" | "on";

/**
 * REQUEST_GATE_MODE: trống = tắt · "shadow" = chỉ đếm, không giữ ai lại · "on" = xếp hàng thật.
 *
 * Từ 28/12/2026 chế độ và hai trần (mỗi shop, cả máy) là CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY (lib/runtime-switches.ts):
 * dòng trong bảng platform_switches đè biến môi trường, có hiệu lực sau ~30 giây, đổi được ở thẻ "Công tắc vận hành"
 * của HQ. Nhờ vậy bật thật / lùi về chạy bóng không phải khởi động lại web. Truyền `env` riêng (test) thì chỉ đọc env đó.
 */
export function gateMode(env: NodeJS.ProcessEnv = process.env): GateMode {
  const v = readSwitch("REQUEST_GATE_MODE", env).trim().toLowerCase();
  return v === "shadow" || v === "on" ? v : "off";
}

function intEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** Trần đọc từ biến môi trường; thiếu / sai / ngoài khoảng thì dùng mặc định. */
export function gateLimits(env: NodeJS.ProcessEnv = process.env): GateLimits {
  const d = DEFAULT_GATE_LIMITS;
  return {
    perOwner: intEnv(readSwitch("REQUEST_GATE_PER_SHOP", env), d.perOwner, 1, 50),
    hq: intEnv(env.REQUEST_GATE_HQ, d.hq, 1, 50),
    global: intEnv(readSwitch("REQUEST_GATE_GLOBAL", env), d.global, 1, 500),
    waitMs: intEnv(env.REQUEST_GATE_WAIT_MS, d.waitMs, 100, 120_000),
    maxQueue: intEnv(env.REQUEST_GATE_QUEUE, d.maxQueue, 1, 1_000),
  };
}

export type GateClass = "heavy" | "hq";

/** Lý do cổng từ chối. "aborted" = người gọi tự bỏ (khách ngắt kết nối khi còn đang chờ). */
export type GateRefusal = "timeout" | "queue-full" | "aborted";

export class GateBusyError extends Error {
  constructor(readonly reason: GateRefusal) {
    super(`Cổng từ chối: ${reason}`);
    this.name = "GateBusyError";
  }
}

export interface Admission {
  /** Trả chỗ. Gọi nhiều lần cũng chỉ trả một lần. */
  release: () => void;
  /** Đã chờ bao lâu trước khi được vào. */
  waitedMs: number;
}

export interface Ticket {
  /** Xong khi được vào; ném GateBusyError khi bị từ chối. */
  ready: Promise<Admission>;
  /** Bỏ chờ (khách ngắt kết nối). Đã được vào rồi thì không làm gì — phải gọi release. */
  cancel: () => void;
}

/** Tình trạng lúc một lượt TỚI cổng, trước khi nó được tính. Dùng cho số đếm. */
export interface Arrival {
  /** Số lượt đang chạy của cùng khóa. */
  ownerRunning: number;
  /** Số lượt đang chạy của cả tiến trình. */
  totalRunning: number;
}

interface Waiter {
  key: string;
  limit: number;
  enqueuedAt: number;
  timer: NodeJS.Timeout;
  settled: boolean;
  resolve: (a: Admission) => void;
  reject: (e: GateBusyError) => void;
}

export function createGate(
  getLimits: () => GateLimits = gateLimits,
  now: () => number = Date.now
) {
  const running = new Map<string, number>();
  const queues = new Map<string, Waiter[]>();
  let total = 0;

  const ownerRunning = (key: string) => running.get(key) ?? 0;
  const classLimit = (klass: GateClass, limits: GateLimits) => (klass === "hq" ? limits.hq : limits.perOwner);

  function start(key: string): () => void {
    running.set(key, ownerRunning(key) + 1);
    total++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = ownerRunning(key) - 1;
      if (left > 0) running.set(key, left);
      else running.delete(key);
      total--;
      drain();
    };
  }

  function unqueue(w: Waiter): void {
    const q = queues.get(w.key);
    if (!q) return;
    const i = q.indexOf(w);
    if (i >= 0) q.splice(i, 1);
    if (q.length === 0) queues.delete(w.key);
  }

  /** Có chỗ trống thì cho người chờ vào: khóa đang chạy ít nhất trước, bằng nhau thì ai chờ lâu nhất. */
  function drain(): void {
    const limits = getLimits();
    while (total < limits.global) {
      let best: Waiter | null = null;
      let bestRunning = Infinity;
      for (const [key, q] of queues) {
        const head = q[0];
        if (!head) continue;
        const r = ownerRunning(key);
        if (r >= head.limit) continue;
        if (r < bestRunning || (r === bestRunning && best !== null && head.enqueuedAt < best.enqueuedAt)) {
          best = head;
          bestRunning = r;
        }
      }
      if (!best) return;
      unqueue(best);
      clearTimeout(best.timer);
      best.settled = true;
      best.resolve({ release: start(best.key), waitedMs: now() - best.enqueuedAt });
    }
  }

  return {
    /** Tình trạng của khóa ngay lúc này (trước khi lượt mới được tính). */
    arrival(key: string): Arrival {
      return { ownerRunning: ownerRunning(key), totalRunning: total };
    },

    /** Chạy bóng: tính lượt này là đang chạy nhưng KHÔNG giữ ai lại. Trả hàm trả chỗ. */
    observe(key: string): () => void {
      return start(key);
    },

    /** Xin vào cổng. Còn chỗ và không ai của khóa này đang chờ thì vào ngay. */
    acquire(key: string, klass: GateClass): Ticket {
      const limits = getLimits();
      const limit = classLimit(klass, limits);
      const queue = queues.get(key);
      if (!queue && ownerRunning(key) < limit && total < limits.global) {
        return { ready: Promise.resolve({ release: start(key), waitedMs: 0 }), cancel: () => undefined };
      }
      if (queue && queue.length >= limits.maxQueue) {
        return { ready: Promise.reject(new GateBusyError("queue-full")), cancel: () => undefined };
      }
      const waiter: Waiter = {
        key,
        limit,
        enqueuedAt: now(),
        settled: false,
        resolve: () => undefined,
        reject: () => undefined,
        timer: undefined as unknown as NodeJS.Timeout,
      };
      const ready = new Promise<Admission>((resolve, reject) => {
        waiter.resolve = resolve;
        waiter.reject = reject;
      });
      const refuse = (reason: GateRefusal) => {
        if (waiter.settled) return;
        waiter.settled = true;
        clearTimeout(waiter.timer);
        unqueue(waiter);
        waiter.reject(new GateBusyError(reason));
        // Người đứng đầu hàng vừa rời đi: người sau có thể đã vào được.
        drain();
      };
      waiter.timer = setTimeout(() => refuse("timeout"), limits.waitMs);
      waiter.timer.unref?.();
      const q = queues.get(key);
      if (q) q.push(waiter);
      else queues.set(key, [waiter]);
      return { ready, cancel: () => refuse("aborted") };
    },

    /** Số đang chạy / đang chờ — cho log và test. */
    snapshot(): { total: number; running: Record<string, number>; queued: Record<string, number> } {
      return {
        total,
        running: Object.fromEntries(running),
        queued: Object.fromEntries([...queues].map(([k, q]) => [k, q.length])),
      };
    },
  };
}

export type Gate = ReturnType<typeof createGate>;
