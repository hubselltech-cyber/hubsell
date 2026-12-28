// ============================================================
// LÀN NHẸ — cửa duy nhất để chạy một câu "nhẹ" (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md).
//
// Làn nhẹ là bể kết nối riêng (`prismaLightOrNull`, lib/prisma-light.ts) cho các câu mà MỌI request phải chạy trước
// khi làm việc thật: đọc tài khoản đang gọi, phạm vi gian của nhân viên, "shop đã nối gian chưa", đếm thông báo chưa
// đọc. Trước đây chúng dùng chung bể 5 kết nối với báo cáo, nên vài shop mở báo cáo nặng là việc kiểm đăng nhập của
// mọi shop khác chờ theo (28/12/2026: 35–120 giây).
//
// VÌ SAO PHẢI QUA HÀM NÀY chứ không gọi thẳng bể của làn: làn nhẹ nằm trên đường của mọi request, nên nếu chính nó
// nghẹt (một câu chậm lọt vào, bộ gộp kết nối từ chối làn mới, cấu hình sai) thì CẢ hệ thống đứng, tệ hơn lúc chưa có
// làn. `onLightLane` giữ lời hứa "không bao giờ tệ hơn trước":
//   · thử trên làn; lỗi BẤT KỲ (hết chỗ sau 3 giây, câu bị cắt sau 5 giây, không mở được kết nối…) thì chạy lại
//     đúng việc đó trên bể chính, y như khi chưa có làn. Lỗi của bể chính mới là lỗi trả cho nơi gọi.
//   · việc trên làn quá LANE_DEADLINE_MS chưa xong thì cũng rơi về bể chính. Hạn này đếm ở phía Node, KHÔNG dựa vào
//     giới hạn câu đặt ở database: production đi qua bộ gộp kết nối, chưa chắc nó chuyển tham số ấy (rà 28/12/2026).
//   · trong BREAK_WINDOW_MS gần nhất có từ BREAK_AFTER lượt lỗi và lỗi chiếm từ BREAK_RATIO số lượt thì nghỉ làn
//     BREAK_MS: mọi lượt đi thẳng bể chính (không bắt từng request trả thêm vài giây chờ một làn đang hỏng). Đếm theo
//     tỷ lệ chứ không theo "lỗi liền nhau", vì làn hỏng một nửa vẫn có lượt thành công xen kẽ. Hết hạn nghỉ thì cho
//     đúng MỘT lượt dò; nó xong tốt mới mở lại làn cho mọi lượt.
//
// LUẬT CHO VIỆC ĐƯA VÀO LÀN — việc truyền vào PHẢI:
//   1. chỉ ĐỌC (nó có thể bị chạy hai lần: một lần trên làn, một lần trên bể chính — có khi cùng lúc);
//   2. chạy bằng đối tượng `db` được trao, không tự lấy `prisma`; hàm phụ gọi bên trong cũng phải nhận `db` đó;
//   3. là tra cứu theo khóa / chỉ mục trên bảng nhỏ. Câu đếm cả lịch sử, câu trên bảng đơn KHÔNG vào đây.
//
// Trạng thái (bộ đếm, cầu dao) nằm trong RAM của tiến trình và đúng là phải thế: nó mô tả bể kết nối của chính
// tiến trình này. Mất khi khởi động lại là vô hại.
// ============================================================

import type { PrismaClient } from "@prisma/client";

import { prisma } from "./prisma";
import { lightLanePool, lightLaneStatementTimeoutMs, prismaLightOrNull } from "./prisma-light";

// Năm con số dưới đây là MẶC ĐỊNH TỰ CHỌN, chưa có nguồn ngoài.
/** Cửa sổ xét cầu dao. */
export const BREAK_WINDOW_MS = 30_000;
/** Trong cửa sổ có từ bấy nhiêu lượt lỗi (đủ để một lỗi lẻ không ngắt làn)… */
export const BREAK_AFTER = 5;
/** …và lỗi chiếm từ tỷ lệ này trên tổng số lượt thì nghỉ làn. */
export const BREAK_RATIO = 0.3;
/** Nghỉ làn bấy lâu rồi cho một lượt dò. */
export const BREAK_MS = 60_000;
/** Việc trên làn quá bấy lâu chưa xong thì rơi về bể chính (chờ kết nối 3 giây + một câu 5 giây là đã quá hạn này). */
export const LANE_DEADLINE_MS = 6_000;
const LOG_WINDOW_MS = 10 * 60_000;

/** Việc trên làn quá hạn phía Node. */
export class LaneDeadlineError extends Error {
  constructor(ms: number) {
    super(`việc trên làn nhẹ quá ${ms} ms chưa xong`);
    this.name = "LaneDeadlineError";
  }
}

export type LightFallbackReason = "pool" | "timeout" | "other";

/** Xếp loại lỗi của làn, chỉ để đếm và ghi log. */
export function lightFallbackReason(err: unknown): LightFallbackReason {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === "P2024" || e?.code === "P2028") return "pool";
  if (err instanceof LaneDeadlineError || /statement timeout|57014/i.test(String(e?.message ?? ""))) return "timeout";
  return "other";
}

interface WindowStats {
  start: number;
  onLane: number;
  fallback: Record<LightFallbackReason, number>;
  skipped: number;
  maxMs: number;
  lastError: string;
}

const freshWindow = (start: number): WindowStats => ({
  start,
  onLane: 0,
  fallback: { pool: 0, timeout: 0, other: 0 },
  skipped: 0,
  maxMs: 0,
  lastError: "",
});

/** Một dòng tổng mỗi 10 phút. Xuất ra để test. */
export function formatLightWindow(w: WindowStats): string {
  const fb = w.fallback.pool + w.fallback.timeout + w.fallback.other;
  const head = `[Làn nhẹ] 10 phút: ${w.onLane + fb + w.skipped} lượt · đi làn ${w.onLane} · lâu nhất ${Math.round(w.maxMs)} ms`;
  if (fb === 0 && w.skipped === 0) return head;
  return (
    `${head} · RƠI VỀ BỂ CHÍNH ${fb} (hết chỗ ${w.fallback.pool} · quá hạn ${w.fallback.timeout} · khác ${w.fallback.other})` +
    ` · bỏ qua làn vì đang nghỉ ${w.skipped}` +
    (w.lastError ? ` · lỗi gần nhất: ${w.lastError}` : "")
  );
}

export interface LightLaneDeps {
  main: PrismaClient;
  /** Trùng `main` = làn tắt. */
  light: PrismaClient;
  now?: () => number;
  log?: (line: string) => void;
  /** Hạn của một việc trên làn; mặc định LANE_DEADLINE_MS. Chỉ để test. */
  deadlineMs?: number;
}

export function createLightLane(deps: LightLaneDeps) {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.log(line));
  const enabled = deps.light !== deps.main;
  const deadlineMs = deps.deadlineMs ?? LANE_DEADLINE_MS;
  let win = freshWindow(now());
  /** Mốc giờ của các lượt gần đây trong BREAK_WINDOW_MS, để tính tỷ lệ lỗi. */
  let recentOk: number[] = [];
  let recentFail: number[] = [];
  let brokenUntil = 0;
  /** Vừa nghỉ làn xong: lượt kế tiếp là lượt dò. */
  let needProbe = false;
  /** Đang có một lượt dò chạy; các lượt khác đi bể chính tới khi nó xong. */
  let probing = false;

  function roll(): void {
    const t = now();
    if (t - win.start < LOG_WINDOW_MS) return;
    if (win.onLane + win.skipped + win.fallback.pool + win.fallback.timeout + win.fallback.other > 0) log(formatLightWindow(win));
    win = freshWindow(t);
  }

  function breakLane(t: number, why: string): void {
    brokenUntil = t + BREAK_MS;
    needProbe = true;
    recentOk = [];
    recentFail = [];
    log(`[Làn nhẹ] NGHỈ LÀN ${BREAK_MS / 1000} giây (${why}) — mọi lượt đi bể chính. Lỗi gần nhất: ${win.lastError}`);
  }

  /**
   * Chạy việc trên làn với hạn phía Node. Quá hạn thì bỏ kết quả của làn: việc trên làn vẫn chạy nốt ở nền, kết quả
   * và lỗi muộn của nó bị nuốt tại đây (không để thành unhandled rejection — 25/11/2026 web tự thoát vì một lỗi kiểu đó).
   */
  function onLaneWithDeadline<T>(work: (db: PrismaClient) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new LaneDeadlineError(deadlineMs));
      }, deadlineMs);
      timer.unref?.();
      // Bọc trong `.then` để lỗi ném đồng bộ của `work` cũng thành promise bị từ chối.
      Promise.resolve()
        .then(() => work(deps.light))
        .then(
          (out) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            resolve(out);
          },
          (err: unknown) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            reject(err);
          }
        );
    });
  }

  return {
    enabled,

    /**
     * Chạy `work` trên làn nhẹ; làn tắt / đang nghỉ / lỗi / quá hạn thì chạy trên bể chính. Xem ba luật ở đầu tệp.
     * `label` chỉ để ghi log khi làn lỗi (ví dụ "auth.user").
     */
    async run<T>(label: string, work: (db: PrismaClient) => Promise<T>): Promise<T> {
      if (!enabled) return work(deps.main);
      roll();
      const started = now();
      if (started < brokenUntil || probing) {
        win.skipped++;
        return work(deps.main);
      }
      const isProbe = needProbe;
      if (isProbe) {
        needProbe = false;
        probing = true;
      }
      try {
        const out = await onLaneWithDeadline(work);
        const t = now();
        win.onLane++;
        win.maxMs = Math.max(win.maxMs, t - started);
        recentOk.push(t);
        if (isProbe) log("[Làn nhẹ] Lượt dò xong tốt — mở lại làn");
        return out;
      } catch (err) {
        const t = now();
        win.fallback[lightFallbackReason(err)]++;
        const lastLine = String((err as { message?: string })?.message ?? err).trim().split(/\r?\n/).pop() ?? "";
        win.lastError = `${label}: ${lastLine.slice(0, 160)}`;
        if (isProbe) {
          breakLane(t, "lượt dò vẫn lỗi");
        } else if (t >= brokenUntil) {
          // (Lượt đã vào làn TRƯỚC khi làn bị ngắt mà giờ mới lỗi thì không tính thêm — làn đang nghỉ rồi.)
          recentFail.push(t);
          recentOk = recentOk.filter((at) => t - at < BREAK_WINDOW_MS);
          recentFail = recentFail.filter((at) => t - at < BREAK_WINDOW_MS);
          const total = recentOk.length + recentFail.length;
          if (recentFail.length >= BREAK_AFTER && recentFail.length / total >= BREAK_RATIO) {
            breakLane(t, `${recentFail.length} / ${total} lượt lỗi trong ${BREAK_WINDOW_MS / 1000} giây`);
          }
        }
        return work(deps.main);
      } finally {
        if (isProbe) probing = false;
      }
    },

    /** Cho test và log. */
    snapshot(): { onLane: number; fallback: Record<LightFallbackReason, number>; skipped: number; broken: boolean } {
      return { onLane: win.onLane, fallback: { ...win.fallback }, skipped: win.skipped, broken: now() < brokenUntil };
    },
  };
}

export type LightLane = ReturnType<typeof createLightLane>;

const lane = createLightLane({ main: prisma, light: prismaLightOrNull ?? prisma });

/** true = các câu nhẹ của tiến trình này đang đi làn riêng. */
export const lightLaneEnabled = lane.enabled;

/** Làn nhẹ của tiến trình này. Làn tắt (không đặt LIGHT_DB_POOL) thì chạy thẳng trên bể chính, không thêm gì. */
export const onLightLane: LightLane["run"] = lane.run;

/**
 * Kiểm làn lúc khởi động (web): mở một kết nối của làn, đọc giới hạn câu đang có hiệu lực. Trả câu để ghi log; không
 * ném lỗi — làn hỏng thì request vẫn chạy qua bể chính.
 */
export async function probeLightLane(): Promise<string> {
  if (!lightLaneEnabled) return "[DB] Làn nhẹ tắt: câu kiểm đăng nhập dùng chung bể chính (đặt LIGHT_DB_POOL để bật)";
  try {
    const rows = await prismaLightOrNull!.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    return (
      `[DB] Làn nhẹ BẬT: bể riêng ${lightLanePool} kết nối (LIGHT_DB_POOL), đã mở được kết nối, giới hạn mỗi câu đang là ` +
      `${rows[0]?.statement_timeout ?? "?"} (đặt ${lightLaneStatementTimeoutMs} ms)`
    );
  } catch (err) {
    const lastLine = String((err as { message?: string })?.message ?? err).trim().split(/\r?\n/).pop() ?? "";
    return `[DB] Làn nhẹ BẬT nhưng KHÔNG MỞ ĐƯỢC kết nối — request vẫn chạy qua bể chính. Lỗi: ${lastLine.slice(0, 200)}`;
  }
}
