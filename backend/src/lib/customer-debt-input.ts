// ============================================================
// CÔNG NỢ KHÁCH HÀNG — phần thuần: đọc đầu vào (03/12/2026, lát 2,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15 + 24).
//
// Tiền là số nguyên đồng. Không đụng database, không import gì ngoài kiểu Parsed của quầy.
// ============================================================

import { POS_MAX_AMOUNT, type Parsed } from "./pos-totals";

export const CUSTOMER_NAME_MAX = 120;
export const CUSTOMER_NOTE_MAX = 500;
export const DEBT_NOTE_MAX = 300;
/** Trần một dòng sổ nợ và trần số dư — cùng trần tiền của hóa đơn quầy (cột DECIMAL(14,2) còn rộng hơn). */
export const DEBT_MAX_AMOUNT = POS_MAX_AMOUNT;

export const DEBT_METHODS = ["CASH", "TRANSFER"] as const;
export type DebtMethod = (typeof DEBT_METHODS)[number];

// ------------------------------------------------------------
// PHÂN TRANG của hai bảng màn Công nợ (danh sách khách, sổ nợ một khách) — chuẩn bảng số liệu của app: chọn
// 20 / 50 / 100 dòng mỗi trang, có tổng số dòng và "trang x/y".
// ------------------------------------------------------------

export const DEBT_PAGE_SIZES = [20, 50, 100] as const;
export const DEBT_PAGE_SIZE_DEFAULT = 20;
/**
 * Trần lật trang: bảng chỉ lật tới 10.000 dòng đầu của bộ lọc, xa hơn thì dùng ô tìm. Mức tự chọn — cùng con số với
 * nhật ký kho; giữ cho câu đếm và OFFSET luôn có chặn trên dù shop có hàng trăm nghìn khách.
 */
export const DEBT_LIST_MAX_ROWS = 10_000;

export interface DebtPaging {
  page: number;
  pageSize: number;
}

/** Đọc ?page=&pageSize= — sai / thiếu thì về trang 1, 20 dòng; không bao giờ ném lỗi. */
export function parseDebtPaging(query: { page?: unknown; pageSize?: unknown }): DebtPaging {
  const size = typeof query.pageSize === "string" ? Number(query.pageSize) : NaN;
  const pageSize = (DEBT_PAGE_SIZES as readonly number[]).includes(size) ? size : DEBT_PAGE_SIZE_DEFAULT;
  const n = typeof query.page === "string" ? Number(query.page) : NaN;
  const page = Number.isInteger(n) && n >= 1 ? Math.min(n, Math.ceil(DEBT_LIST_MAX_ROWS / pageSize)) : 1;
  return { page, pageSize };
}

export interface DebtPageWindow extends DebtPaging {
  /** Số dòng của bộ lọc, đã chặn ở DEBT_LIST_MAX_ROWS. */
  total: number;
  /** true = bộ lọc còn nhiều hơn trần; màn hiện "10.000+". */
  totalCapped: boolean;
  pageCount: number;
  skip: number;
}

/**
 * Từ số dòng đếm được (đếm tối đa trần + 1) ra khung trang. Trang xin vượt quá trang cuối (vừa thu hết nợ của mấy
 * khách ở trang cuối, danh sách ngắn lại) → kéo về trang cuối thay vì trả bảng rỗng.
 */
export function debtPageWindow(counted: number, paging: DebtPaging): DebtPageWindow {
  const totalCapped = counted > DEBT_LIST_MAX_ROWS;
  const total = Math.max(0, Math.min(counted, DEBT_LIST_MAX_ROWS));
  const pageCount = Math.max(1, Math.ceil(total / paging.pageSize));
  const page = Math.min(Math.max(1, paging.page), pageCount);
  return { total, totalCapped, page, pageSize: paging.pageSize, pageCount, skip: (page - 1) * paging.pageSize };
}

/**
 * Chuẩn hóa số điện thoại để so trùng: bỏ khoảng trắng / chấm / gạch, +84 và 84 đầu → 0.
 * Trả null khi để trống, "INVALID" khi không phải 9–11 chữ số sau chuẩn hóa.
 */
export function normalizePhone(raw: unknown): string | null | "INVALID" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "INVALID";
  let s = raw.replace(/[\s.\-()]/g, "");
  if (s === "") return null;
  if (s.startsWith("+84")) s = `0${s.slice(3)}`;
  else if (s.startsWith("84") && s.length >= 11) s = `0${s.slice(2)}`;
  if (!/^\d{9,11}$/.test(s)) return "INVALID";
  return s;
}

export interface CustomerInput {
  name: string;
  phone: string | null;
  note: string | null;
}

export function parseCustomerInput(body: unknown): Parsed<CustomerInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 1) return { ok: false, error: "Nhập tên khách hàng." };
  if (name.length > CUSTOMER_NAME_MAX) return { ok: false, error: `Tên khách tối đa ${CUSTOMER_NAME_MAX} ký tự.` };
  const phone = normalizePhone(b.phone);
  if (phone === "INVALID") return { ok: false, error: "Số điện thoại phải có 9–11 chữ số." };
  if (b.note !== undefined && b.note !== null && typeof b.note !== "string") return { ok: false, error: "Ghi chú phải là chữ." };
  const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, CUSTOMER_NOTE_MAX) : null;
  return { ok: true, value: { name, phone, note } };
}

function wholePositive(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0 || n > DEBT_MAX_AMOUNT) return null;
  return n;
}

function parseNote(v: unknown): Parsed<string | null> {
  if (v !== undefined && v !== null && typeof v !== "string") return { ok: false, error: "Ghi chú phải là chữ." };
  return { ok: true, value: typeof v === "string" && v.trim() ? v.trim().slice(0, DEBT_NOTE_MAX) : null };
}

/** Khóa chống bấm đúp do trình duyệt sinh; không gửi thì thôi (không chống trùng được). */
function parseClientRef(v: unknown): Parsed<string | null> {
  if (v === undefined || v === null || v === "") return { ok: true, value: null };
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) return { ok: false, error: "Mã chống trùng không hợp lệ. Tải lại trang rồi thử lại." };
  return { ok: true, value: v };
}

/**
 * Ngày chứng từ dạng yyyy-MM-dd (giờ Việt Nam) → mốc 12:00 trưa hôm đó (giữa ngày: lệch múi giờ nào cũng
 * không nhảy sang ngày khác). Không gửi = bây giờ. Không nhận ngày tương lai.
 */
export function parseDocDate(v: unknown, now: Date = new Date()): Parsed<Date> {
  if (v === undefined || v === null || v === "") return { ok: true, value: now };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: "Ngày không hợp lệ." };
  const at = new Date(`${v}T12:00:00+07:00`);
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 2000) return { ok: false, error: "Ngày không hợp lệ." };
  // So theo ngày Việt Nam: hôm nay (dù mới 8 giờ sáng) vẫn nhập được.
  const today = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  if (v > today) return { ok: false, error: "Ngày chứng từ không được ở tương lai." };
  return { ok: true, value: v === today ? now : at };
}

export interface CollectInput {
  amount: number;
  method: DebtMethod;
  note: string | null;
  clientRef: string | null;
}

/** Thân POST …/customers/:id/collect. */
export function parseCollectInput(body: unknown): Parsed<CollectInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const amount = wholePositive(b.amount);
  if (amount === null) return { ok: false, error: "Số tiền thu phải là số nguyên lớn hơn 0." };
  const method = DEBT_METHODS.find((m) => m === b.method);
  if (!method) return { ok: false, error: "Chọn tiền mặt hoặc chuyển khoản." };
  const note = parseNote(b.note);
  if (!note.ok) return note;
  const clientRef = parseClientRef(b.clientRef);
  if (!clientRef.ok) return clientRef;
  return { ok: true, value: { amount, method, note: note.value, clientRef: clientRef.value } };
}

export interface DebtDocInput {
  kind: "OPENING" | "ADJUST";
  /** Có dấu: dương = tăng nợ, âm = giảm nợ (chỉ ADJUST được âm). */
  amount: number;
  note: string | null;
  occurredAt: Date;
  clientRef: string | null;
}

/**
 * Thân POST …/customers/:id/entries: nợ đầu kỳ hoặc điều chỉnh. Trình duyệt gửi `amount` dương + `direction`
 * ("UP" tăng nợ | "DOWN" giảm nợ) — không bắt người dùng gõ dấu trừ. Điều chỉnh bắt buộc có lý do.
 */
export function parseDebtDocInput(body: unknown, now: Date = new Date()): Parsed<DebtDocInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const kind = b.kind === "OPENING" || b.kind === "ADJUST" ? b.kind : null;
  if (!kind) return { ok: false, error: "Loại chứng từ không hợp lệ." };
  const amount = wholePositive(b.amount);
  if (amount === null) return { ok: false, error: "Số tiền phải là số nguyên lớn hơn 0." };
  const down = b.direction === "DOWN";
  if (down && kind === "OPENING") return { ok: false, error: "Nợ đầu kỳ phải là số dương." };
  const note = parseNote(b.note);
  if (!note.ok) return note;
  if (kind === "ADJUST" && !note.value) return { ok: false, error: "Nhập lý do điều chỉnh." };
  const occurredAt = parseDocDate(b.date, now);
  if (!occurredAt.ok) return occurredAt;
  const clientRef = parseClientRef(b.clientRef);
  if (!clientRef.ok) return clientRef;
  return { ok: true, value: { kind, amount: down ? -amount : amount, note: note.value, occurredAt: occurredAt.value, clientRef: clientRef.value } };
}

/** Lý do hủy một lần thu: bắt buộc. */
export function parseVoidReason(v: unknown): Parsed<string> {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 2) return { ok: false, error: "Nhập lý do hủy lần thu này." };
  return { ok: true, value: s.slice(0, DEBT_NOTE_MAX) };
}
