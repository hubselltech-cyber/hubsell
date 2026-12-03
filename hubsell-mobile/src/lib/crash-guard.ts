// ============================================================
// BỘ NGẮT VÒNG LẶP VĂNG — phần THUẦN (02/12/2026), có test.
//
// Lớp chặn lỗi (ErrorBoundary) chỉ đỡ được lỗi JS. App chết ở tầng máy (hết bộ nhớ,
// thư viện gốc hỏng) thì không có gì chạy kịp — và nếu trang gây chết là Trang chủ
// thì mở lại lần nào chết lần đó, khách không còn lối vào app.
//
// Cách ngắt: trước khi dựng một trang, GHI số đếm "đang mở dở" của trang đó xuống
// máy; trang sống đủ lâu (hoặc app lui về nền bình thường) thì xóa về 0. Lần mở sau
// mà số đếm còn > 0 nghĩa là lần trước app chết khi trang ấy đang mở:
//   · 1 lần  → mở thận trọng: trang chỉ dựng khi khách thật sự lật tới nó, để ba
//              trang Trang chủ không cùng dựng một lúc và lộ ra trang nào gây chết;
//   · 2 lần liền → đóng tạm trang đó (ô báo + nút "Mở lại trang này"), phần còn lại
//              của app dùng bình thường.
// ============================================================

/** Số lần chết liên tiếp thì đóng tạm trang. */
export const GUARD_BLOCK_AT = 2;
/** Trang sống ngần này sau khi dựng thì coi là qua (ca thật 02/12: chết ~1–2 giây sau khi số về). */
export const GUARD_SURVIVE_MS = 12_000;

// Khóa SecureStore chỉ nhận chữ, số, ".", "-", "_".
export const guardKey = (page: string) => `hubsell_guard_${page}`;

export type GuardPlan = "mount" | "lazy" | "blocked";

/** Số đếm đọc từ máy — hỏng / lạ / âm thì coi là 0 (không bao giờ vì dữ liệu rác mà đóng trang). */
export function parseGuardCount(raw: string | null): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 1000 ? n : 0;
}

export function guardPlan(count: number): GuardPlan {
  if (count >= GUARD_BLOCK_AT) return "blocked";
  return count >= 1 ? "lazy" : "mount";
}

// ------------------------------------------------------------
// NHẬT KÝ LẦN MỞ (03/12/2026). Hai báo cáo "app tắt đột ngột" đầu tiên (một Android,
// một iPhone) chỉ nói được "có dấu nằm lại" — không biết app chết thật hay dấu bị bỏ
// quên. Nay cạnh dấu có một dòng nhật ký: dựng Trang chủ lúc nào, JS còn chạy tới giây
// thứ mấy, việc cuối ghi được là gì. Báo cáo lần sau kèm dòng này.
// ------------------------------------------------------------

export const GUARD_TRACE_KEY = "hubsell_guard_trace";
/** Các mốc "còn sống" (giây sau khi dựng trang) ghi xuống máy — đều nằm trong GUARD_SURVIVE_MS. */
export const GUARD_BEATS_S = [2, 5, 9] as const;

export interface GuardTrace {
  /** Lúc ghi dấu, ngay trước khi dựng trang (ms). */
  at: number;
  /** Mốc "còn sống" cuối cùng ghi được, tính bằng giây sau `at`. */
  alive: number;
  /** Việc cuối ghi được. */
  last: string;
}

/** Nhật ký đọc từ máy — hỏng / lạ thì coi như không có. */
export function parseGuardTrace(raw: string | null): GuardTrace | null {
  if (!raw) return null;
  try {
    const p: unknown = JSON.parse(raw);
    if (!p || typeof p !== "object") return null;
    const { at, alive, last } = p as Record<string, unknown>;
    if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) return null;
    return {
      at,
      alive: typeof alive === "number" && Number.isFinite(alive) && alive >= 0 ? alive : 0,
      last: typeof last === "string" ? last.slice(0, 80) : "",
    };
  } catch {
    return null;
  }
}

function gapText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} giây`;
  if (s < 90 * 60) return `${Math.round(s / 60)} phút`;
  if (s < 48 * 3600) return `${Math.round(s / 3600)} giờ`;
  return `${Math.round(s / 86400)} ngày`;
}

/** Câu kể lại lần mở trước từ nhật ký; "" khi máy không có nhật ký (dấu của bản app cũ). */
export function describeTrace(trace: GuardTrace | null, now: number): string {
  if (!trace) return "";
  const d = new Date(trace.at);
  const p = (n: number) => String(n).padStart(2, "0");
  const when = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
  const alive = trace.alive > 0 ? `JS còn chạy ít nhất ${trace.alive} giây sau đó` : "chưa ghi được mốc còn sống nào (mốc đầu ở giây thứ 2)";
  const last = trace.last ? ` Việc cuối ghi được: ${trace.last}.` : "";
  return `Lần mở đó dựng Trang chủ lúc ${when} (trước lần mở này ${gapText(now - trace.at)}), ${alive}.${last}`;
}

/** Câu báo về Hubsell khi lần mở trước chết giữa chừng; null khi không có gì để báo. */
export function describeCrash(
  pages: { label: string; count: number }[],
  trace: GuardTrace | null = null,
  now: number = Date.now()
): string | null {
  const hit = pages.filter((p) => p.count > 0);
  if (hit.length === 0) return null;
  const list = hit.map((p) => `${p.label} (${p.count} lần liền)`).join(", ");
  const closed = hit.filter((p) => p.count >= GUARD_BLOCK_AT).map((p) => p.label);
  const state = closed.length
    ? `Đã đóng tạm trên máy này: ${closed.join(", ")}.`
    : `Chưa trang nào bị đóng (đóng ở ${GUARD_BLOCK_AT} lần liền) — khách vẫn vào được.`;
  const story = describeTrace(trace, now);
  return `Lần mở trước app tắt đột ngột, không có câu lỗi JS. Trang đang mở lúc đó: ${list}. ${state}${story ? ` ${story}` : ""}`;
}
