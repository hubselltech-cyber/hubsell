// ============================================================
// BÁN TẠI QUẦY — KẾT CA + ĐẾM KÉT phía trình duyệt (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27).
// Phần THUẦN, phải khớp máy chủ (backend/src/lib/pos-shift.ts): hộp Kết ca gửi "tiền mặt theo sổ" nó đang hiện,
// máy chủ tính lại và từ chối khi lệch — sai công thức ở đây là không kết được ca.
//
//   Tiền mặt theo sổ = tiền đầu ca + tiền mặt thu trong ca − tiền mặt trả lại khách − tiền lấy ra khỏi két
//   Chênh lệch       = tiền đếm được − tiền mặt theo sổ        (âm = thiếu két, dương = thừa két)
// ============================================================

export interface ShiftCashParts {
  openingCash: number;
  cashIn: number;
  cashRefund: number;
}

export function expectedShiftCash(shift: ShiftCashParts, cashOut: number): number {
  return Math.round(shift.openingCash) + Math.round(shift.cashIn) - Math.round(shift.cashRefund) - Math.round(cashOut);
}

export function shiftDifference(countedCash: number, expectedCash: number): number {
  return Math.round(countedCash) - Math.round(expectedCash);
}

export type ShiftVerdict = { tone: "ok" | "over" | "short"; amount: number };

/** Chênh lệch đọc thành lời: khớp / thừa bao nhiêu / thiếu bao nhiêu (số luôn dương). */
export function shiftVerdict(difference: number): ShiftVerdict {
  if (difference === 0) return { tone: "ok", amount: 0 };
  return difference > 0 ? { tone: "over", amount: difference } : { tone: "short", amount: -difference };
}
