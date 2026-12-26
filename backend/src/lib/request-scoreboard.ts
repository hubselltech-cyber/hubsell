// ============================================================
// BẢNG ĐIỂM TỐC ĐỘ — bộ đếm trong tiến trình web (26/12/2026, lát 0 của
// docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Hai con số quyết định "hệ thống có chậm không" tới nay phải đếm tay từ log Render (giữ 7 ngày):
// lỗi hết kết nối database (P2028 / P2024) và request chạy từ 5 giây. Tệp này đếm chúng theo GIỜ;
// services/request-scoreboard-store.ts mỗi phút cộng dồn vào bảng request_hourly_stats, thẻ HQ đọc bảng đó.
//
// Bộ đếm nằm trong RAM của tiến trình: đây là số ĐO, không phải khóa hay tiền. Tiến trình chết thì mất
// tối đa một phút số đếm (phần chưa kịp ghi) — chấp nhận, đã ghi ở bản thiết kế. Chạy nhiều máy web thì
// mỗi máy tự đếm và ghi một dòng riêng theo mã máy; thẻ HQ cộng lại.
//
// Tệp này KHÔNG chạm database để request-ledger và các middleware gọi được mà không kéo Prisma theo.
// ============================================================

/** Ngưỡng "request chậm" của bảng điểm. Cố định 5 giây = đúng định nghĩa của đích nghiệm thu (KIEN-TRUC mục 10.3). */
export const SLOW_REQUEST_MS = 5_000;

const HOUR_MS = 3_600_000;

export interface ScoreCounts {
  /** Mọi request đã xong (trừ luồng mở lâu). */
  requests: number;
  /** Request chạy từ SLOW_REQUEST_MS. */
  slowRequests: number;
  /** Lỗi không lấy được kết nối database: P2028 (giao dịch) + P2024 (câu thường). */
  poolTimeouts: number;
  /** Webhook của sàn bị trả 500 vì không ghi được vào hàng đợi bền (sàn sẽ gửi lại). */
  webhookRejected: number;
}

export type ScoreField = keyof ScoreCounts;

const zero = (): ScoreCounts => ({ requests: 0, slowRequests: 0, poolTimeouts: 0, webhookRejected: 0 });

/** Đầu giờ (mili giây UTC) chứa thời điểm `ms`. */
export const hourStartMs = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;

function addInto(target: ScoreCounts, from: ScoreCounts): void {
  target.requests += from.requests;
  target.slowRequests += from.slowRequests;
  target.poolTimeouts += from.poolTimeouts;
  target.webhookRejected += from.webhookRejected;
}

/** Bộ đếm theo giờ: cộng vào, rút ra để ghi, trả lại khi ghi hỏng. Thuần, để test. */
export function createScoreboard() {
  let pending = new Map<number, ScoreCounts>();
  return {
    bump(field: ScoreField, now: number = Date.now(), by = 1): void {
      const hour = hourStartMs(now);
      let row = pending.get(hour);
      if (!row) pending.set(hour, (row = zero()));
      row[field] += by;
    },
    /** Lấy hết phần đang giữ và bắt đầu đếm lại từ 0. */
    drain(): Map<number, ScoreCounts> {
      const out = pending;
      pending = new Map();
      return out;
    },
    /** Ghi hỏng → cộng trả lại, lượt ghi sau mang đi tiếp (không mất, không đếm đôi). */
    restore(taken: Map<number, ScoreCounts>): void {
      for (const [hour, counts] of taken) {
        const row = pending.get(hour);
        if (row) addInto(row, counts);
        else pending.set(hour, { ...counts });
      }
    },
  };
}

/** Bộ đếm của tiến trình này. */
export const scoreboard = createScoreboard();

/** Một request vừa xong. Gọi từ request-ledger (đã bỏ luồng mở lâu). */
export function noteRequestDone(durationMs: number, now: number = Date.now()): void {
  scoreboard.bump("requests", now);
  if (durationMs >= SLOW_REQUEST_MS) scoreboard.bump("slowRequests", now);
}

/** true = đây là lỗi không lấy được kết nối database của Prisma. */
export function isPoolTimeout(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === "P2028" || code === "P2024";
}

/** Đếm nếu `err` là lỗi hết kết nối; lỗi khác bỏ qua. Trả true khi đã đếm. */
export function notePoolTimeout(err: unknown, now: number = Date.now()): boolean {
  if (!isPoolTimeout(err)) return false;
  scoreboard.bump("poolTimeouts", now);
  return true;
}

/** Một webhook của sàn bị trả 500 vì không ghi được. Kèm đếm lỗi hết kết nối nếu đó là nguyên nhân. */
export function noteWebhookRejected(err: unknown, now: number = Date.now()): void {
  scoreboard.bump("webhookRejected", now);
  notePoolTimeout(err, now);
}
