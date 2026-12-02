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

/** Câu báo về Hubsell khi lần mở trước chết giữa chừng; null khi không có gì để báo. */
export function describeCrash(pages: { label: string; count: number }[]): string | null {
  const hit = pages.filter((p) => p.count > 0);
  if (hit.length === 0) return null;
  const list = hit.map((p) => `${p.label} (${p.count} lần liền)`).join(", ");
  return `Lần mở trước app tắt đột ngột, không có câu lỗi JS. Trang đang mở lúc đó: ${list}. Trang chạm 2 lần liền đã được đóng tạm trên máy này.`;
}
