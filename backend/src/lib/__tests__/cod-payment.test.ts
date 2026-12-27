// Đơn COD + giờ sàn thu tiền (27/12/2026) — hàm thuần của lib/cod-payment.ts.
import { describe, expect, it } from "vitest";
import {
  codInTransitEnabled,
  codInTransitMode,
  codPaymentChanges,
  pendingWithCod,
  shopeeCodPaymentFields,
} from "../cod-payment";

const PAID_SEC = Math.floor(new Date("2026-12-26T10:00:00+07:00").getTime() / 1000);

describe("shopeeCodPaymentFields", () => {
  it("đơn COD đang trên đường: có dấu COD, chưa có giờ thu tiền", () => {
    expect(shopeeCodPaymentFields({ cod: true })).toEqual({ isCod: true });
    expect(shopeeCodPaymentFields({ cod: true, pay_time: 0 })).toEqual({ isCod: true });
    expect(shopeeCodPaymentFields({ cod: true, pay_time: null })).toEqual({ isCod: true });
  });

  it("đơn COD đã giao: sàn trả pay_time → có giờ thu tiền", () => {
    expect(shopeeCodPaymentFields({ cod: true, pay_time: PAID_SEC })).toEqual({
      isCod: true,
      paidAt: new Date(PAID_SEC * 1000),
    });
  });

  it("đơn trả trước: không phải COD, có giờ thu tiền ngay", () => {
    expect(shopeeCodPaymentFields({ cod: false, pay_time: PAID_SEC })).toEqual({
      isCod: false,
      paidAt: new Date(PAID_SEC * 1000),
    });
  });

  it("sàn không trả trường nào → không đụng cột nào", () => {
    expect(shopeeCodPaymentFields({})).toEqual({});
    expect(shopeeCodPaymentFields({ cod: null, pay_time: Number.NaN })).toEqual({});
  });
});

describe("codPaymentChanges — chỉ cột khác", () => {
  const paidAt = new Date(PAID_SEC * 1000);

  it("đơn chưa có dấu (cột null) → ghi dấu lần đầu, kể cả giá trị false", () => {
    expect(codPaymentChanges({ isCod: null, paidAt: null }, { isCod: true })).toEqual({ isCod: true });
    expect(codPaymentChanges({ isCod: null, paidAt: null }, { isCod: false, paidAt })).toEqual({ isCod: false, paidAt });
  });

  it("đã lưu đúng → không ghi gì", () => {
    expect(codPaymentChanges({ isCod: true, paidAt: null }, { isCod: true })).toEqual({});
    expect(codPaymentChanges({ isCod: true, paidAt }, { isCod: true, paidAt: new Date(paidAt.getTime()) })).toEqual({});
  });

  it("đơn COD vừa giao xong → chỉ ghi giờ thu tiền", () => {
    expect(codPaymentChanges({ isCod: true, paidAt: null }, { isCod: true, paidAt })).toEqual({ paidAt });
  });

  it("sàn không trả pay_time → giữ giờ thu tiền đã lưu, không xóa", () => {
    expect(codPaymentChanges({ isCod: true, paidAt }, { isCod: true })).toEqual({});
    expect(codPaymentChanges({ isCod: true, paidAt }, {})).toEqual({});
  });

  it("always → ghi đủ cột sàn có trả", () => {
    expect(codPaymentChanges({ isCod: true, paidAt }, { isCod: true, paidAt }, true)).toEqual({ isCod: true, paidAt });
    expect(codPaymentChanges({ isCod: true, paidAt }, {}, true)).toEqual({});
  });
});

describe("công tắc SHOPEE_COD_TRANSIT", () => {
  it("trống = chạy bóng (tính, chưa hiện); 0 = tắt; show = tính + hiện", () => {
    expect(codInTransitMode({})).toBe("shadow");
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: "" })).toBe("shadow");
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: "0" })).toBe("off");
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: "show" })).toBe("show");
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: " SHOW " })).toBe("show");
  });

  it("giá trị lạ không bật hiện — về chạy bóng", () => {
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: "1" })).toBe("shadow");
    expect(codInTransitMode({ SHOPEE_COD_TRANSIT: "on" })).toBe("shadow");
  });

  it("câu tính chạy ở cả chạy bóng lẫn hiện, chỉ tắt khi 0", () => {
    expect(codInTransitEnabled({})).toBe(true);
    expect(codInTransitEnabled({ SHOPEE_COD_TRANSIT: "show" })).toBe(true);
    expect(codInTransitEnabled({ SHOPEE_COD_TRANSIT: "0" })).toBe(false);
  });
});

describe("pendingWithCod — ô Tiền đang giao của gian Shopee", () => {
  const cod = { amount: 8_999_928, count: 17 };

  it("hiện: ô = số sàn + phần COD, giữ riêng số sàn để chú thích (số đo gian thật 27/12)", () => {
    expect(pendingWithCod(10_948_360, cod, true)).toEqual({
      pendingIncome: 19_948_288,
      pendingIncomePlatform: 10_948_360,
      codInTransit: 8_999_928,
      codInTransitCount: 17,
    });
  });

  it("chạy bóng: ô giữ nguyên số sàn, không lộ phần COD", () => {
    expect(pendingWithCod(10_948_360, cod, false)).toEqual({
      pendingIncome: 10_948_360,
      pendingIncomePlatform: 10_948_360,
      codInTransit: null,
      codInTransitCount: null,
    });
  });

  it("hiện nhưng gian chưa được tính lần nào → như số sàn", () => {
    expect(pendingWithCod(500_000, { amount: null, count: null }, true)).toEqual({
      pendingIncome: 500_000,
      pendingIncomePlatform: 500_000,
      codInTransit: null,
      codInTransitCount: null,
    });
  });

  it("hiện, không có đơn COD nào đang đi → cộng 0, vẫn báo 0 đơn", () => {
    expect(pendingWithCod(500_000, { amount: 0, count: 0 }, true)).toEqual({
      pendingIncome: 500_000,
      pendingIncomePlatform: 500_000,
      codInTransit: 0,
      codInTransitCount: 0,
    });
  });

  it("sàn chưa báo số → mọi trường null, không lấy phần COD đứng một mình", () => {
    expect(pendingWithCod(null, cod, true)).toEqual({
      pendingIncome: null,
      pendingIncomePlatform: null,
      codInTransit: null,
      codInTransitCount: null,
    });
  });
});
