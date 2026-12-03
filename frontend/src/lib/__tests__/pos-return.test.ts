// Bán tại quầy — trả hàng, phần tính tiền của màn hình (lát 3, 03/12/2026). Các ca số GIỐNG bộ test máy chủ
// (backend/src/lib/__tests__/pos-return.test.ts): hai bên lệch nhau một đồng là máy chủ từ chối phiếu trả.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cumulativeReturnValue, lineNetValues, previewReturn, splitReturnMoney, type ReturnableLine } from "../pos-return";

const line = (orderItemId: string, quantity: number, price: number, returnedQuantity = 0): ReturnableLine => ({ orderItemId, quantity, price, returnedQuantity });

describe("lineNetValues", () => {
  it("chia giảm giá theo tỉ trọng, Σ đúng bằng tổng hóa đơn", () => {
    assert.deepEqual(lineNetValues([line("a", 2, 100_000), line("b", 1, 50_000)], 0), [200_000, 50_000]);
    assert.deepEqual(lineNetValues([line("a", 2, 100_000), line("b", 1, 50_000)], 25_000), [180_000, 45_000]);
  });
  it("chia không hết: không mất đồng nào; giảm giá ≥ tiền hàng → 0; quà 0 đ không gánh giảm giá", () => {
    const nets = lineNetValues([line("a", 1, 33_333), line("b", 1, 33_333), line("c", 1, 33_334)], 10_000);
    assert.equal(nets.reduce((s, n) => s + n, 0), 90_000);
    assert.deepEqual(lineNetValues([line("a", 1, 10_000), line("b", 2, 5_000)], 20_000), [0, 0]);
    assert.deepEqual(lineNetValues([line("a", 1, 100_000), line("qua", 3, 0)], 10_000), [90_000, 0]);
  });
});

describe("cumulativeReturnValue", () => {
  it("trả từng cái một cộng lại đúng giá trị dòng", () => {
    const each = [1, 2, 3].map((k) => cumulativeReturnValue(100_000, 3, k) - cumulativeReturnValue(100_000, 3, k - 1));
    assert.deepEqual(each, [33_333, 33_334, 33_333]);
    assert.equal(cumulativeReturnValue(90_000, 4, 0), 0);
    assert.equal(cumulativeReturnValue(90_000, 4, 9), 90_000);
  });
});

describe("previewReturn", () => {
  const sale = [line("a", 2, 100_000), line("b", 1, 50_000)];
  it("trả một món của hóa đơn có giảm giá: tiền trả = phần khách thực trả cho món đó", () => {
    assert.deepEqual(previewReturn(sale, 25_000, { a: 1 }), { lines: [{ orderItemId: "a", quantity: 1, amount: 90_000 }], goodsValue: 90_000, totalQuantity: 1 });
  });
  it("trả dần ba lần tới hết: tổng tiền trả = tổng hóa đơn", () => {
    let state = [line("a", 3, 33_333), line("b", 7, 14_285)];
    const discount = 7_777;
    const total = 3 * 33_333 + 7 * 14_285 - discount;
    let paid = 0;
    for (const picks of [{ a: 1, b: 2 }, { b: 4 }, { a: 2, b: 1 }] as Record<string, number>[]) {
      const p = previewReturn(state, discount, picks);
      paid += p.goodsValue;
      state = state.map((l) => ({ ...l, returnedQuantity: l.returnedQuantity + (p.lines.find((x) => x.orderItemId === l.orderItemId)?.quantity ?? 0) }));
    }
    assert.ok(state.every((l) => l.returnedQuantity === l.quantity));
    assert.equal(paid, total);
  });
  it("số muốn trả vượt phần còn lại bị kẹp; 0 / âm / dòng lạ bỏ qua", () => {
    assert.deepEqual(previewReturn([line("a", 2, 100_000, 1)], 0, { a: 5 }), { lines: [{ orderItemId: "a", quantity: 1, amount: 100_000 }], goodsValue: 100_000, totalQuantity: 1 });
    assert.deepEqual(previewReturn(sale, 0, { a: 0, b: -2, khac: 3 }), { lines: [], goodsValue: 0, totalQuantity: 0 });
  });
  it("lần trả sau tính trên phần đã trả trước đó", () => {
    assert.equal(previewReturn([line("a", 3, 33_333, 1)], 0, { a: 2 }).goodsValue, 99_999 - 33_333);
  });
});

describe("splitReturnMoney", () => {
  it("trừ nợ của chính hóa đơn trước, dư mới trả tiền", () => {
    assert.deepEqual(splitReturnMoney(90_000, 0, 90_000), { debtReduced: 0, refund: 90_000, notRefunded: 0 });
    assert.deepEqual(splitReturnMoney(90_000, 300_000, 0), { debtReduced: 90_000, refund: 0, notRefunded: 0 });
    assert.deepEqual(splitReturnMoney(90_000, 40_000, 200_000), { debtReduced: 40_000, refund: 50_000, notRefunded: 0 });
  });
  it("không trả lại quá số khách đã thật sự trả", () => {
    assert.deepEqual(splitReturnMoney(100_000, 0, 0), { debtReduced: 0, refund: 0, notRefunded: 100_000 });
    assert.deepEqual(splitReturnMoney(100_000, 10_000, 60_000), { debtReduced: 10_000, refund: 60_000, notRefunded: 30_000 });
    assert.deepEqual(splitReturnMoney(-5, 100, 100), { debtReduced: 0, refund: 0, notRefunded: 0 });
  });
});
