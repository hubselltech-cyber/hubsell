// Bán tại quầy — kết ca + đếm két, phần thuần (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27).
// Rủi ro phải chặn: chuyển khoản lẫn vào tiền két, tiền trả lại khách bị cộng thay vì trừ, sai dấu chênh lệch.
import { describe, expect, it } from "vitest";
import { expectedShiftCash, parseShiftClose, parseShiftOpen, shiftDifference, shiftMoneyOf } from "../pos-shift";

describe("shiftMoneyOf", () => {
  it("tách tiền mặt thu / tiền mặt trả lại / chuyển khoản", () => {
    expect(
      shiftMoneyOf([
        { method: "CASH", amount: 500_000 },
        { method: "CASH", amount: 120_000 },
        { method: "CASH", amount: -90_000 },
        { method: "TRANSFER", amount: 300_000 },
        { method: "TRANSFER", amount: -50_000 },
      ])
    ).toEqual({ cashIn: 620_000, cashRefund: 90_000, transferNet: 250_000 });
  });
  it("ca không có giao dịch → mọi số 0", () => {
    expect(shiftMoneyOf([])).toEqual({ cashIn: 0, cashRefund: 0, transferNet: 0 });
  });
});

describe("expectedShiftCash + shiftDifference", () => {
  const money = { cashIn: 620_000, cashRefund: 90_000 };
  it("tiền mặt theo sổ = đầu ca + thu − trả lại − lấy ra; chuyển khoản không tính", () => {
    expect(expectedShiftCash(200_000, money, 0)).toBe(730_000);
    expect(expectedShiftCash(200_000, money, 500_000)).toBe(230_000);
  });
  it("chênh lệch: âm = thiếu két, dương = thừa, 0 = khớp", () => {
    expect(shiftDifference(700_000, 730_000)).toBe(-30_000);
    expect(shiftDifference(735_000, 730_000)).toBe(5_000);
    expect(shiftDifference(730_000, 730_000)).toBe(0);
  });
  it("ca chỉ có trả lại khách: tiền theo sổ có thể nhỏ hơn đầu ca, kể cả âm (lấy tiền túi ra trả)", () => {
    expect(expectedShiftCash(0, { cashIn: 0, cashRefund: 50_000 }, 0)).toBe(-50_000);
  });
});

describe("parseShiftOpen / parseShiftClose", () => {
  it("mở ca: bỏ trống tiền đầu ca = 0; số âm / lẻ / chuỗi → từ chối", () => {
    expect(parseShiftOpen({})).toEqual({ ok: true, value: { openingCash: 0 } });
    expect(parseShiftOpen({ openingCash: 500_000 })).toEqual({ ok: true, value: { openingCash: 500_000 } });
    for (const bad of [-1, 1.5, "500000", null, 1e12]) expect(parseShiftOpen({ openingCash: bad }).ok).toBe(false);
  });
  it("kết ca: bắt buộc tiền đếm được + số theo sổ màn hình đang hiện; ghi chú cắt 200 ký tự", () => {
    expect(parseShiftClose({ countedCash: 700_000, expectedCash: 730_000 })).toEqual({
      ok: true,
      value: { countedCash: 700_000, cashOut: 0, note: null, expectedCash: 730_000 },
    });
    const full = parseShiftClose({ countedCash: 0, cashOut: 100_000, expectedCash: -50_000, note: `  ${"x".repeat(300)} ` });
    expect(full.ok && full.value).toMatchObject({ countedCash: 0, cashOut: 100_000, expectedCash: -50_000 });
    expect(full.ok && full.value.note?.length).toBe(200);
    expect(parseShiftClose({ expectedCash: 0 }).ok).toBe(false);
    expect(parseShiftClose({ countedCash: 1 }).ok).toBe(false);
    expect(parseShiftClose({ countedCash: -1, expectedCash: 0 }).ok).toBe(false);
    expect(parseShiftClose({ countedCash: 1, cashOut: -1, expectedCash: 0 }).ok).toBe(false);
    expect(parseShiftClose({ countedCash: 1, expectedCash: 0.5 }).ok).toBe(false);
  });
});
