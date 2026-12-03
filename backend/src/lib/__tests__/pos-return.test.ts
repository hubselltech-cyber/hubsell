// Bán tại quầy — trả hàng theo hóa đơn gốc, phần thuần (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26).
// Rủi ro phải chặn: trả dần nhiều lần mà tổng tiền trả lệch tổng hóa đơn; giảm giá cả đơn không được chia vào hàng trả
// (trả lại nhiều hơn khách đã trả); trả quá số lượng; tiền trả lại khách trong khi hóa đơn còn nợ.
import { describe, expect, it } from "vitest";
import {
  computeReturn,
  cumulativeReturnValue,
  lineNetValues,
  parsePosReturn,
  splitReturnMoney,
  type ReturnSaleLine,
} from "../pos-return";

const line = (orderItemId: string, quantity: number, price: number, returnedQuantity = 0): ReturnSaleLine => ({ orderItemId, quantity, price, returnedQuantity });

describe("lineNetValues — chia giảm giá cả hóa đơn vào từng dòng", () => {
  it("không giảm giá → giá trị dòng = số lượng × giá", () => {
    expect(lineNetValues([line("a", 2, 100_000), line("b", 1, 50_000)], 0)).toEqual([200_000, 50_000]);
  });
  it("giảm giá chia theo tỉ trọng, Σ đúng bằng tổng hóa đơn", () => {
    const nets = lineNetValues([line("a", 2, 100_000), line("b", 1, 50_000)], 25_000);
    expect(nets).toEqual([180_000, 45_000]);
    expect(nets.reduce((s, n) => s + n, 0)).toBe(225_000);
  });
  it("chia không hết: đồng lẻ dồn theo phần lẻ lớn nhất, không mất đồng nào", () => {
    const lines = [line("a", 1, 33_333), line("b", 1, 33_333), line("c", 1, 33_334)];
    const nets = lineNetValues(lines, 10_000);
    expect(nets.reduce((s, n) => s + n, 0)).toBe(100_000 - 10_000);
    for (const n of nets) expect(Number.isInteger(n)).toBe(true);
    expect(Math.max(...nets) - Math.min(...nets)).toBeLessThanOrEqual(2);
  });
  it("giảm giá bằng / lớn hơn tiền hàng → mọi dòng về 0, không âm", () => {
    expect(lineNetValues([line("a", 1, 10_000), line("b", 2, 5_000)], 20_000)).toEqual([0, 0]);
    expect(lineNetValues([line("a", 1, 10_000)], 99_000)).toEqual([0]);
  });
  it("dòng giá 0 (quà tặng) không gánh giảm giá", () => {
    expect(lineNetValues([line("a", 1, 100_000), line("qua", 3, 0)], 10_000)).toEqual([90_000, 0]);
  });
});

describe("cumulativeReturnValue — làm tròn theo lũy kế", () => {
  it("trả từng cái một cộng lại đúng giá trị dòng", () => {
    const net = 100_000;
    const quantity = 3;
    const each = [1, 2, 3].map((k) => cumulativeReturnValue(net, quantity, k) - cumulativeReturnValue(net, quantity, k - 1));
    expect(each).toEqual([33_333, 33_334, 33_333]);
    expect(each.reduce((s, v) => s + v, 0)).toBe(net);
  });
  it("0 cái → 0; đủ số lượng → cả dòng", () => {
    expect(cumulativeReturnValue(90_000, 4, 0)).toBe(0);
    expect(cumulativeReturnValue(90_000, 4, 4)).toBe(90_000);
    expect(cumulativeReturnValue(90_000, 4, 9)).toBe(90_000);
  });
});

describe("computeReturn", () => {
  const sale = [line("a", 2, 100_000), line("b", 1, 50_000)];

  it("trả một món của hóa đơn có giảm giá: tiền trả = phần khách thực trả cho món đó", () => {
    const r = computeReturn(sale, 25_000, [{ orderItemId: "a", quantity: 1 }]);
    expect(r).toEqual({ ok: true, lines: [{ orderItemId: "a", quantity: 1, amount: 90_000, returnedAfter: 1 }], goodsValue: 90_000, totalQuantity: 1 });
  });

  it("trả dần ba lần tới hết hóa đơn: tổng tiền trả = tổng hóa đơn, không lệch đồng nào", () => {
    const odd = [line("a", 3, 33_333), line("b", 7, 14_285)];
    const discount = 7_777;
    const total = 3 * 33_333 + 7 * 14_285 - discount;
    let state = odd.map((l) => ({ ...l }));
    let paid = 0;
    const steps = [
      [{ orderItemId: "a", quantity: 1 }, { orderItemId: "b", quantity: 2 }],
      [{ orderItemId: "b", quantity: 4 }],
      [{ orderItemId: "a", quantity: 2 }, { orderItemId: "b", quantity: 1 }],
    ];
    for (const step of steps) {
      const r = computeReturn(state, discount, step);
      if (!r.ok) throw new Error(r.error);
      paid += r.goodsValue;
      state = state.map((l) => ({ ...l, returnedQuantity: r.lines.find((x) => x.orderItemId === l.orderItemId)?.returnedAfter ?? l.returnedQuantity }));
    }
    expect(state.every((l) => l.returnedQuantity === l.quantity)).toBe(true);
    expect(paid).toBe(total);
  });

  it("trả quá số còn lại → từ chối kèm số tối đa; món đã trả hết → 0", () => {
    const part = [line("a", 2, 100_000, 1)];
    expect(computeReturn(part, 0, [{ orderItemId: "a", quantity: 2 }])).toMatchObject({ ok: false, code: "OVER_QUANTITY", maxQuantity: 1 });
    expect(computeReturn([line("a", 2, 100_000, 2)], 0, [{ orderItemId: "a", quantity: 1 }])).toMatchObject({ ok: false, code: "OVER_QUANTITY", maxQuantity: 0 });
  });

  it("món không thuộc hóa đơn → từ chối", () => {
    expect(computeReturn(sale, 0, [{ orderItemId: "khac", quantity: 1 }])).toMatchObject({ ok: false, code: "UNKNOWN_LINE", orderItemId: "khac" });
  });

  it("lần trả sau tính trên phần đã trả trước đó", () => {
    const r = computeReturn([line("a", 3, 33_333, 1)], 0, [{ orderItemId: "a", quantity: 2 }]);
    expect(r).toMatchObject({ ok: true, goodsValue: 99_999 - 33_333 });
  });
});

describe("splitReturnMoney — trừ nợ của chính hóa đơn trước, dư mới trả tiền", () => {
  it("hóa đơn không còn nợ → trả hết bằng tiền", () => {
    expect(splitReturnMoney(90_000, 0)).toEqual({ debtReduced: 0, refund: 90_000, notRefunded: 0 });
  });
  it("nợ lớn hơn hàng trả → chỉ giảm nợ, không trả đồng nào", () => {
    expect(splitReturnMoney(90_000, 300_000)).toEqual({ debtReduced: 90_000, refund: 0, notRefunded: 0 });
  });
  it("nợ nhỏ hơn hàng trả → xóa hết nợ của hóa đơn, phần dư trả khách", () => {
    expect(splitReturnMoney(90_000, 40_000)).toEqual({ debtReduced: 40_000, refund: 50_000, notRefunded: 0 });
  });
  it("số âm / lẻ không làm sai dấu", () => {
    expect(splitReturnMoney(-5, 100)).toEqual({ debtReduced: 0, refund: 0, notRefunded: 0 });
    expect(splitReturnMoney(1_000, -100)).toEqual({ debtReduced: 0, refund: 1_000, notRefunded: 0 });
  });
  it("không bao giờ trả nhiều hơn số khách đã thật sự trả cho hóa đơn (nợ từng được điều chỉnh giảm)", () => {
    // Hóa đơn 300k bán nợ cả, chủ shop xóa nợ 300k (không có tiền) → khách trả hàng 100k: không có đồng nào để trả lại.
    expect(splitReturnMoney(100_000, 0, 0)).toEqual({ debtReduced: 0, refund: 0, notRefunded: 100_000 });
    // Đã trả 60k, trả hàng 100k khi nợ còn 10k → giảm nợ 10k, trả lại tối đa 60k, 30k không trả bằng tiền.
    expect(splitReturnMoney(100_000, 10_000, 60_000)).toEqual({ debtReduced: 10_000, refund: 60_000, notRefunded: 30_000 });
    expect(splitReturnMoney(100_000, 0, -5)).toEqual({ debtReduced: 0, refund: 0, notRefunded: 100_000 });
  });
});

describe("parsePosReturn", () => {
  const ok = { clientRef: "abcdef12-3456", lines: [{ orderItemId: "x", quantity: 1 }], reason: "Khách đổi ý", refundMethod: "CASH", expectedGoodsValue: 1000, expectedRefund: 400 };
  it("đầu vào đúng", () => {
    expect(parsePosReturn(ok)).toEqual({ ok: true, value: ok });
    expect(parsePosReturn({ ...ok, refundMethod: undefined })).toMatchObject({ ok: true, value: { refundMethod: "CASH" } });
    expect(parsePosReturn({ ...ok, refundMethod: "TRANSFER" })).toMatchObject({ ok: true, value: { refundMethod: "TRANSFER" } });
  });
  it("thiếu / sai từng phần → từ chối bằng câu đọc được", () => {
    const bad = (over: Record<string, unknown>) => parsePosReturn({ ...ok, ...over }).ok;
    expect(parsePosReturn(null).ok).toBe(false);
    expect(bad({ clientRef: "ngắn" })).toBe(false);
    expect(bad({ lines: [] })).toBe(false);
    expect(bad({ lines: [{ orderItemId: "x", quantity: 0 }] })).toBe(false);
    expect(bad({ lines: [{ orderItemId: "x", quantity: 1.5 }] })).toBe(false);
    expect(bad({ lines: [{ orderItemId: "x", quantity: 1 }, { orderItemId: "x", quantity: 1 }] })).toBe(false);
    expect(bad({ lines: [{ quantity: 1 }] })).toBe(false);
    expect(bad({ reason: " " })).toBe(false);
    expect(bad({ refundMethod: "CARD" })).toBe(false);
    expect(bad({ expectedGoodsValue: -1 })).toBe(false);
    expect(bad({ expectedGoodsValue: "1000" })).toBe(false);
    expect(bad({ expectedRefund: undefined })).toBe(false);
    expect(bad({ expectedRefund: -1 })).toBe(false);
    expect(bad({ expectedRefund: 1001 })).toBe(false);
  });
  it("lý do dài bị cắt ở 200 ký tự", () => {
    const r = parsePosReturn({ ...ok, reason: "x".repeat(500) });
    expect(r.ok && r.value.reason.length).toBe(200);
  });
});
