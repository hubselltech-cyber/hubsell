// ============================================================
// BÁN TẠI QUẦY — TRẢ HÀNG: phần tính tiền của MÀN HÌNH (lát 3, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26).
//
// Bản soi gương của backend/src/lib/pos-return.ts: màn hình tính trước giá trị hàng trả + số tiền trả lại khách để thu
// ngân nhìn thấy TRƯỚC khi bấm; máy chủ tính lại và từ chối nếu hai bên lệch (expectedGoodsValue / expectedRefund).
// Sửa công thức ở đây thì phải sửa cả bên máy chủ — hai bộ test dùng chung các ca số.
// Phần thuần, kiểm thử bằng node:test.
// ============================================================

export interface ReturnableLine {
  orderItemId: string;
  quantity: number;
  /** Đã trả ở các phiếu trước. */
  returnedQuantity: number;
  price: number;
}

/** Giá trị THỰC của từng dòng sau khi chia giảm giá cả hóa đơn (đồng nguyên; Σ = Σ tiền hàng − giảm giá). */
export function lineNetValues(lines: readonly Pick<ReturnableLine, "quantity" | "price">[], discount: number): number[] {
  const gross = lines.map((l) => Math.max(0, Math.round(l.quantity * l.price)));
  const subtotal = gross.reduce((s, g) => s + g, 0);
  const cut = Math.max(0, Math.min(Math.round(discount), subtotal));
  if (cut === 0 || subtotal === 0) return gross;
  const exact = gross.map((g) => (cut * g) / subtotal);
  const parts = exact.map((e) => Math.floor(e));
  let left = cut - parts.reduce((s, p) => s + p, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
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

export interface ReturnPreviewLine {
  orderItemId: string;
  quantity: number;
  amount: number;
}

export interface ReturnPreview {
  lines: ReturnPreviewLine[];
  goodsValue: number;
  totalQuantity: number;
}

/**
 * Xem trước một phiếu trả. `picks`: mã dòng → số lượng muốn trả; số vượt "còn trả được" bị kẹp về tối đa, số ≤ 0 bỏ qua
 * (ô nhập của màn hình đã chặn — kẹp ở đây để con số xem trước không bao giờ vượt thứ máy chủ sẽ nhận).
 */
export function previewReturn(saleLines: readonly ReturnableLine[], discount: number, picks: Readonly<Record<string, number>>): ReturnPreview {
  const nets = lineNetValues(saleLines, discount);
  const lines: ReturnPreviewLine[] = [];
  saleLines.forEach((line, i) => {
    const left = Math.max(0, line.quantity - line.returnedQuantity);
    const want = Math.min(left, Math.max(0, Math.trunc(picks[line.orderItemId] ?? 0)));
    if (want <= 0) return;
    const after = line.returnedQuantity + want;
    const amount = cumulativeReturnValue(nets[i], line.quantity, after) - cumulativeReturnValue(nets[i], line.quantity, line.returnedQuantity);
    lines.push({ orderItemId: line.orderItemId, quantity: want, amount });
  });
  return {
    lines,
    goodsValue: lines.reduce((s, l) => s + l.amount, 0),
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
  };
}

/**
 * Tiền hàng trả đi đâu: trừ NỢ CÒN LẠI của chính hóa đơn trước; phần dư trả lại khách nhưng không quá số khách đã
 * thật sự trả cho hóa đơn (`paidNet`). `notRefunded` > 0 chỉ khi nợ của hóa đơn từng được điều chỉnh giảm.
 */
export function splitReturnMoney(goodsValue: number, debtRemaining: number, paidNet: number): { debtReduced: number; refund: number; notRefunded: number } {
  const value = Math.max(0, Math.round(goodsValue));
  const debtReduced = Math.min(value, Math.max(0, Math.round(debtRemaining)));
  const refund = Math.min(value - debtReduced, Math.max(0, Math.round(paidNet)));
  return { debtReduced, refund, notRefunded: value - debtReduced - refund };
}
