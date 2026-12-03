// ============================================================
// BÁN TẠI QUẦY — KẾT CA + ĐẾM KÉT: phần THUẦN (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27).
//
// Không đụng database. Tiền là số nguyên đồng.
//
//   Tiền mặt theo sổ = tiền đầu ca + tiền mặt thu trong ca − tiền mặt trả lại khách − tiền lấy ra khỏi két
//   Chênh lệch       = tiền đếm được − tiền mặt theo sổ        (âm = thiếu két, dương = thừa két)
//
// Chuyển khoản KHÔNG nằm trong két — chỉ báo để đối chiếu sao kê.
// ============================================================

import type { Parsed } from "./pos-totals";

export const POS_SHIFT_NOTE_MAX = 200;
/** Trần một ô tiền của ca — cùng cỡ với trần sổ nợ; chặn gõ nhầm thêm vài số 0 (mức tự chọn). */
export const POS_SHIFT_MAX_AMOUNT = 99_999_999_999;

/** Tiền của một ca, cộng từ pos_payments của chính người bán trong khoảng ca. Mọi số ≥ 0 trừ `transferNet`. */
export interface ShiftMoney {
  /** Tiền mặt thu (bán + thu nợ). */
  cashIn: number;
  /** Tiền mặt trả lại khách (hủy hóa đơn, trả hàng, hủy lần thu nhầm) — số dương. */
  cashRefund: number;
  /** Chuyển khoản đã trừ phần trả lại (có thể âm khi ca chỉ có trả lại). */
  transferNet: number;
}

/** Gom các nhóm (phương thức, dấu) của pos_payments thành tiền của ca. */
export function shiftMoneyOf(rows: readonly { method: string; amount: number }[]): ShiftMoney {
  const money: ShiftMoney = { cashIn: 0, cashRefund: 0, transferNet: 0 };
  for (const r of rows) {
    const amount = Math.round(r.amount);
    if (r.method === "CASH") {
      if (amount >= 0) money.cashIn += amount;
      else money.cashRefund += -amount;
    } else {
      money.transferNet += amount;
    }
  }
  return money;
}

export function expectedShiftCash(openingCash: number, money: Pick<ShiftMoney, "cashIn" | "cashRefund">, cashOut: number): number {
  return Math.round(openingCash) + money.cashIn - money.cashRefund - Math.round(cashOut);
}

export function shiftDifference(countedCash: number, expectedCash: number): number {
  return Math.round(countedCash) - Math.round(expectedCash);
}

function wholeAmount(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= POS_SHIFT_MAX_AMOUNT ? v : null;
}

export interface ShiftOpenInput {
  openingCash: number;
}

export function parseShiftOpen(body: unknown): Parsed<ShiftOpenInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const openingCash = b.openingCash === undefined ? 0 : wholeAmount(b.openingCash);
  if (openingCash === null) return { ok: false, error: "Tiền đầu ca phải là số nguyên từ 0 trở lên." };
  return { ok: true, value: { openingCash } };
}

export interface ShiftCloseInput {
  countedCash: number;
  cashOut: number;
  note: string | null;
  /**
   * "Tiền mặt theo sổ" màn hình đang hiện (đã trừ tiền lấy ra). Máy chủ tính lại lúc chốt; lệch (vừa có hóa đơn /
   * thu nợ / trả hàng chen vào) thì từ chối để người bán đếm lại theo số mới — không chốt một con số chưa ai nhìn.
   */
  expectedCash: number;
}

export function parseShiftClose(body: unknown): Parsed<ShiftCloseInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const countedCash = wholeAmount(b.countedCash);
  if (countedCash === null) return { ok: false, error: "Nhập số tiền mặt đếm được trong két." };
  const cashOut = b.cashOut === undefined ? 0 : wholeAmount(b.cashOut);
  if (cashOut === null) return { ok: false, error: "Tiền lấy ra khỏi két phải là số nguyên từ 0 trở lên." };
  const expectedCash = b.expectedCash;
  if (typeof expectedCash !== "number" || !Number.isInteger(expectedCash) || Math.abs(expectedCash) > POS_SHIFT_MAX_AMOUNT) {
    return { ok: false, error: "Thiếu số tiền mặt theo sổ." };
  }
  const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, POS_SHIFT_NOTE_MAX) : null;
  return { ok: true, value: { countedCash, cashOut, note, expectedCash } };
}
