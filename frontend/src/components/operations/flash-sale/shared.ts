import type { FlashSaleMode, FlashSaleSlotPattern } from "@/lib/api";

/**
 * Chữ + ngày giờ dùng chung của màn "Tạo flash sale tự động" (docs/FLASH-SALE-TU-DONG.md).
 * Khung giờ Flash Sale do sàn định theo giờ Việt Nam → mọi nhãn giờ ở đây tính theo giờ Việt Nam,
 * không theo múi giờ của máy đang mở trang.
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const two = (n: number) => String(n).padStart(2, "0");
const vn = (iso: string) => new Date(new Date(iso).getTime() + VN_OFFSET_MS);

/** Hôm nay theo lịch Việt Nam: "2026-12-26". */
export function vnDateKey(): string {
  return new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Khung theo phút trong ngày → "12:00–15:00" (1440 viết 24:00). */
export function slotLabel(startMin: number, endMin: number): string {
  const hm = (m: number) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
  return `${hm(startMin)}–${hm(endMin)}`;
}

export const slotKey = (s: { startMin: number; endMin: number }) => `${s.startMin}-${s.endMin}`;

/** "2026-12-25" → "25/12". */
export function shortDate(dateKey: string): string {
  return `${dateKey.slice(8, 10)}/${dateKey.slice(5, 7)}`;
}

/** Mốc thời gian → "T4 24/12 · 11:50" theo giờ Việt Nam. */
export function dayTimeLabel(iso: string): string {
  const d = vn(iso);
  return `${WEEKDAY[d.getUTCDay()]} ${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)} · ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** Khung của một đợt → "T4 24/12 · 12:00–15:00". */
export function sessionSlotLabel(startIso: string, endIso: string): string {
  const s = vn(startIso);
  const startMin = s.getUTCHours() * 60 + s.getUTCMinutes();
  const lengthMin = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000);
  return `${WEEKDAY[s.getUTCDay()]} ${two(s.getUTCDate())}/${two(s.getUTCMonth() + 1)} · ${slotLabel(startMin, startMin + lengthMin)}`;
}

/** Tên nhóm khung: "Ngày thường" hoặc "Ngày sale (25/12, 01/01)". */
export function patternLabel(p: FlashSaleSlotPattern): string {
  if (p.kind === "normal") return "Ngày thường";
  const days = p.dates.slice(0, 4).map(shortDate).join(", ");
  return `Ngày sale (${days}${p.dates.length > 4 ? "…" : ""})`;
}

/** Khung này thuộc nhóm nào (để gắn nhãn "ngày sale" cho chiến dịch). */
export function patternOfSlot(patterns: FlashSaleSlotPattern[], startMin: number, endMin: number): FlashSaleSlotPattern | null {
  return patterns.find((p) => p.slots.some((s) => s.startMin === startMin && s.endMin === endMin)) ?? null;
}

/** Tên mặc định theo ngày giờ — trùng cách đặt của máy chủ (services/flash-sale/campaigns.ts). */
export function defaultCampaignName(startMin: number, endMin: number, runDate: string | null): string {
  return `Flash Sale${runDate ? ` ${shortDate(runDate)}` : ""} ${slotLabel(startMin, endMin)}`;
}

export interface SessionTone {
  label: string;
  className: string;
  hint: string;
}

/** Trạng thái một đợt → chữ cho khách + màu chip (cặp tint chuẩn của app). */
export function sessionTone(
  status: string,
  startIso: string,
  endIso: string,
  now: number,
  /** Chiến dịch của đợt đã bị tắt / xóa: đợt đang chạy sẽ được Hubsell dừng ở lượt chạy kế (trong khoảng một phút). */
  campaignOff = false
): SessionTone {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  switch (status) {
    case "CREATED":
      if (campaignOff && now >= start && now < end) {
        return { label: "Đang dừng", className: "border-amber-200 bg-amber-50 text-amber-800", hint: "Chiến dịch đã tắt, Hubsell đang dừng đợt này trên sàn." };
      }
      return now >= start && now < end
        ? { label: "Đang chạy", className: "border-emerald-200 bg-emerald-50 text-emerald-700", hint: "Đợt đang chạy trên sàn." }
        : { label: "Đã lên sàn", className: "border-emerald-200 bg-emerald-50 text-emerald-700", hint: "Đợt đã tạo trên sàn, chờ tới giờ." };
    case "SHADOW":
      return { label: "Chạy thử", className: "border-sky-200 bg-sky-50 text-sky-700", hint: "Hubsell đã tính đợt này nhưng chưa gửi lên sàn." };
    case "STALE":
      return { label: "Đang dựng lại", className: "border-amber-200 bg-amber-50 text-amber-800", hint: "Bạn vừa sửa chiến dịch, Hubsell đang gỡ đợt cũ để tạo lại." };
    case "FAILED":
      return { label: "Không tạo được", className: "border-red-200 bg-red-50 text-red-700", hint: "Sàn từ chối đợt này." };
    case "SKIPPED":
      return { label: "Bỏ khung", className: "border-slate-200 bg-slate-50 text-slate-600", hint: "Hubsell không tạo đợt ở khung này." };
    case "STOPPED":
      return { label: "Đã dừng", className: "border-amber-200 bg-amber-50 text-amber-800", hint: "Chiến dịch bị tắt hoặc xóa lúc đợt đang chạy, Hubsell đã dừng đợt trên sàn." };
    case "ENDED":
      return { label: "Đã kết thúc", className: "border-slate-200 bg-slate-50 text-slate-600", hint: "Khung giờ đã qua." };
    default:
      return { label: status, className: "border-slate-200 bg-slate-50 text-slate-600", hint: "" };
  }
}

/**
 * Đợt ĐANG chạy trên sàn của một chiến dịch (đã gửi sàn thật, không tính đợt chạy thử). Tắt / xóa chiến dịch
 * lúc này thì Hubsell dừng luôn đợt đó (anh Trung 24/12/2026) → màn hình phải hỏi lại trước.
 */
export function liveSessionOf<T extends { campaignId: string | null; status: string; startAt: string; endAt: string }>(sessions: T[], campaignId: string, now: number): T | null {
  return sessions.find((s) => s.campaignId === campaignId && s.status === "CREATED" && new Date(s.startAt).getTime() <= now && now < new Date(s.endAt).getTime()) ?? null;
}

/** Một câu về chế độ đang chạy — nói thật, không để khách tưởng đợt đã lên sàn. */
export function modeNotice(mode: FlashSaleMode): string | null {
  return mode === "shadow"
    ? "Gian này đang chạy thử: Hubsell CHƯA tạo Flash Sale trên sàn. Tới giờ, Hubsell chỉ tính từng đợt (sản phẩm, giá, số lượng) và ghi lại ở Đợt gần đây để bạn xem trước."
    : null;
}
