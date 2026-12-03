// ============================================================
// BÁN TẠI QUẦY — TRẢ HÀNG theo hóa đơn gốc: phần THUẦN (lát 3, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15, 18.3, 26).
//
// Không đụng database. Tiền là số nguyên đồng.
//
// GIÁ TRỊ HÀNG TRẢ không phải "số lượng × đơn giá": hóa đơn có giảm giá cả đơn thì mỗi món khách thực trả ít hơn
// giá dòng. Giảm giá được chia cho từng dòng theo tỉ trọng tiền hàng (dư vài đồng dồn theo phần lẻ lớn nhất, Σ đúng
// bằng giảm giá), rồi giá trị trả của dòng tính theo LŨY KẾ số lượng đã trả: trả dần nhiều lần, cộng lại luôn đúng
// bằng giá trị dòng — trả hết cả hóa đơn thì tổng tiền trả đúng bằng tổng hóa đơn, không lệch một đồng.
// ============================================================

import type { Parsed } from "./pos-totals";

export const POS_RETURN_REASON_MAX = 200;
export const POS_RETURN_MAX_LINES = 200;
export const POS_REFUND_METHODS = ["CASH", "TRANSFER"] as const;
export type PosRefundMethod = (typeof POS_REFUND_METHODS)[number];

/** Một dòng của hóa đơn gốc, đọc dưới khóa dòng đơn. */
export interface ReturnSaleLine {
  orderItemId: string;
  quantity: number;
  /** Đã trả ở các lần trước. */
  returnedQuantity: number;
  price: number;
}

export interface ReturnRequestLine {
  orderItemId: string;
  quantity: number;
}

export interface PosReturnInput {
  /** Khóa chống bấm đúp / gửi lại: trình duyệt sinh một lần cho mỗi lần mở hộp trả hàng. */
  clientRef: string;
  lines: ReturnRequestLine[];
  reason: string;
  /** Phần tiền trả lại khách (sau khi trừ nợ của chính hóa đơn) trả bằng gì. */
  refundMethod: PosRefundMethod;
  /** Giá trị hàng trả màn hình đang hiện — máy chủ tính lại, lệch thì từ chối (hóa đơn vừa đổi ở máy khác). */
  expectedGoodsValue: number;
  /** Số tiền TRẢ LẠI KHÁCH màn hình đang hiện — lệch (vừa có lượt thu nợ chen vào) thì từ chối, không để trả nhầm tiền. */
  expectedRefund: number;
}

export function parsePosReturn(body: unknown): Parsed<PosReturnInput> {
  if (!body || typeof body !== "object") return { ok: false, error: "Thiếu nội dung phiếu trả hàng." };
  const b = body as Record<string, unknown>;
  const clientRef = typeof b.clientRef === "string" ? b.clientRef.trim() : "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientRef)) return { ok: false, error: "Thiếu mã chống trùng của phiếu trả hàng." };
  if (!Array.isArray(b.lines) || b.lines.length === 0) return { ok: false, error: "Chọn ít nhất một món để trả." };
  if (b.lines.length > POS_RETURN_MAX_LINES) return { ok: false, error: `Một phiếu trả tối đa ${POS_RETURN_MAX_LINES} dòng.` };
  const lines: ReturnRequestLine[] = [];
  const seen = new Set<string>();
  for (const raw of b.lines) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const orderItemId = typeof l.orderItemId === "string" ? l.orderItemId : "";
    const quantity = l.quantity;
    if (!orderItemId) return { ok: false, error: "Dòng trả hàng thiếu mã dòng." };
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity <= 0) {
      return { ok: false, error: "Số lượng trả phải là số nguyên lớn hơn 0." };
    }
    if (seen.has(orderItemId)) return { ok: false, error: "Một món chỉ được nằm trên một dòng của phiếu trả." };
    seen.add(orderItemId);
    lines.push({ orderItemId, quantity });
  }
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (reason.length < 2) return { ok: false, error: "Nhập lý do trả hàng." };
  const refundMethod = b.refundMethod === "TRANSFER" ? "TRANSFER" : b.refundMethod === "CASH" || b.refundMethod === undefined ? "CASH" : null;
  if (!refundMethod) return { ok: false, error: "Cách trả tiền không hợp lệ." };
  const expected = b.expectedGoodsValue;
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
    return { ok: false, error: "Thiếu giá trị hàng trả." };
  }
  const expectedRefund = b.expectedRefund;
  if (typeof expectedRefund !== "number" || !Number.isInteger(expectedRefund) || expectedRefund < 0 || expectedRefund > expected) {
    return { ok: false, error: "Thiếu số tiền trả lại khách." };
  }
  return {
    ok: true,
    value: { clientRef, lines, reason: reason.slice(0, POS_RETURN_REASON_MAX), refundMethod, expectedGoodsValue: expected, expectedRefund },
  };
}

/**
 * Giá trị THỰC của từng dòng sau khi chia giảm giá cả hóa đơn (đồng nguyên; Σ = Σ tiền hàng − giảm giá).
 * Chia theo tỉ trọng tiền hàng của dòng, phần đồng lẻ dồn cho các dòng có phần lẻ lớn nhất (hòa thì dòng đứng trước).
 * Giảm giá lớn hơn tiền hàng (không xảy ra ở hóa đơn hợp lệ) → mọi dòng về 0, không âm.
 */
export function lineNetValues(lines: readonly Pick<ReturnSaleLine, "quantity" | "price">[], discount: number): number[] {
  const gross = lines.map((l) => Math.max(0, Math.round(l.quantity * l.price)));
  const subtotal = gross.reduce((s, g) => s + g, 0);
  const cut = Math.max(0, Math.min(Math.round(discount), subtotal));
  if (cut === 0 || subtotal === 0) return gross;
  const exact = gross.map((g) => (cut * g) / subtotal);
  const parts = exact.map((e) => Math.floor(e));
  let left = cut - parts.reduce((s, p) => s + p, 0);
  const order = exact
    .map((e, i) => ({ i, frac: e - Math.floor(e) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    if (parts[o.i] < gross[o.i]) {
      parts[o.i] += 1;
      left -= 1;
    }
  }
  return gross.map((g, i) => g - parts[i]);
}

/** Giá trị của `count` đơn vị ĐẦU TIÊN trả về của một dòng — làm tròn theo lũy kế. */
export function cumulativeReturnValue(lineNet: number, quantity: number, count: number): number {
  if (quantity <= 0 || count <= 0) return 0;
  if (count >= quantity) return lineNet;
  return Math.round((lineNet * count) / quantity);
}

export interface ComputedReturnLine {
  orderItemId: string;
  quantity: number;
  /** Giá trị hàng trả của dòng trong phiếu này (đ). */
  amount: number;
  /** Tổng đã trả của dòng sau phiếu này. */
  returnedAfter: number;
}

export type ReturnComputation =
  | { ok: true; lines: ComputedReturnLine[]; goodsValue: number; totalQuantity: number }
  | { ok: false; code: "UNKNOWN_LINE" | "OVER_QUANTITY"; error: string; orderItemId: string; maxQuantity?: number };

/** Tính phiếu trả trên tình trạng HIỆN TẠI của hóa đơn (đã gồm các lần trả trước). */
export function computeReturn(saleLines: readonly ReturnSaleLine[], discount: number, request: readonly ReturnRequestLine[]): ReturnComputation {
  const nets = lineNetValues(saleLines, discount);
  const indexOf = new Map(saleLines.map((l, i) => [l.orderItemId, i]));
  const lines: ComputedReturnLine[] = [];
  for (const r of request) {
    const i = indexOf.get(r.orderItemId);
    if (i === undefined) {
      return { ok: false, code: "UNKNOWN_LINE", error: "Món này không có trong hóa đơn.", orderItemId: r.orderItemId };
    }
    const line = saleLines[i];
    const left = line.quantity - line.returnedQuantity;
    if (r.quantity > left) {
      return {
        ok: false,
        code: "OVER_QUANTITY",
        error: left > 0 ? `Món này chỉ còn trả được ${left}.` : "Món này đã trả hết.",
        orderItemId: r.orderItemId,
        maxQuantity: Math.max(0, left),
      };
    }
    const after = line.returnedQuantity + r.quantity;
    const amount = cumulativeReturnValue(nets[i], line.quantity, after) - cumulativeReturnValue(nets[i], line.quantity, line.returnedQuantity);
    lines.push({ orderItemId: r.orderItemId, quantity: r.quantity, amount, returnedAfter: after });
  }
  return {
    ok: true,
    lines,
    goodsValue: lines.reduce((s, l) => s + l.amount, 0),
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
  };
}

/**
 * Tiền hàng trả đi đâu (docs mục 15 + 26): trừ NỢ CÒN LẠI của chính hóa đơn trước, phần dư mới là tiền trả lại
 * khách — nhưng KHÔNG BAO GIỜ trả nhiều hơn số tiền khách đã thật sự trả cho hóa đơn này (`paidNet` = tiền lúc bán
 * + thu nợ cho hóa đơn − các lần đã trả lại). Phần chênh chỉ xuất hiện khi nợ của hóa đơn từng được ĐIỀU CHỈNH GIẢM
 * (xóa nợ không có tiền): phần đó nằm ở `notRefunded`, không trả bằng tiền.
 * Bỏ `paidNet` = không chặn (màn hình xem trước khi chưa biết số đã thu).
 */
export function splitReturnMoney(
  goodsValue: number,
  debtRemaining: number,
  paidNet: number = Number.POSITIVE_INFINITY
): { debtReduced: number; refund: number; notRefunded: number } {
  const value = Math.max(0, Math.round(goodsValue));
  const debtReduced = Math.min(value, Math.max(0, Math.round(debtRemaining)));
  const refund = Math.min(value - debtReduced, Math.max(0, Math.round(paidNet)));
  return { debtReduced, refund, notRefunded: value - debtReduced - refund };
}
