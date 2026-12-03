// Bán tại quầy — phần thuần (03/12/2026). Không đụng database.
import { describe, expect, it } from "vitest";
import {
  POS_MAX_AMOUNT,
  POS_MAX_LINES,
  computePosTotals,
  newPosCode,
  parseCancelReason,
  parsePosSale,
  posLineName,
  settlePosPayment,
} from "../pos-totals";

const base = {
  clientSaleId: "3f2c1a9e-5b7d-4c11-9a0e-7d2f6b1c8e44",
  lines: [{ productId: "p1", quantity: 2, price: 150_000 }],
  cash: 300_000,
  expectedTotal: 300_000,
};

describe("parsePosSale", () => {
  it("giỏ hợp lệ: giá trị mặc định cho các ô không gửi", () => {
    const r = parsePosSale(base);
    expect(r).toEqual({
      ok: true,
      value: {
        clientSaleId: base.clientSaleId,
        lines: [{ productId: "p1", quantity: 2, price: 150_000, priceEdited: false }],
        discount: 0,
        cash: 300_000,
        transfer: 0,
        expectedTotal: 300_000,
        allowOversell: false,
        note: null,
        customerId: null,
        expectedDebt: 0,
      },
    });
  });

  it("khách + số ghi nợ: nhận mã khách hợp lệ, từ chối mã lạ / số nợ âm", () => {
    const ok = parsePosSale({ ...base, customerId: "cmabc123", expectedDebt: 50_000 });
    expect(ok.ok && ok.value.customerId).toBe("cmabc123");
    expect(ok.ok && ok.value.expectedDebt).toBe(50_000);
    expect(parsePosSale({ ...base, customerId: "a b" }).ok).toBe(false);
    expect(parsePosSale({ ...base, customerId: 5 }).ok).toBe(false);
    expect(parsePosSale({ ...base, expectedDebt: -1 }).ok).toBe(false);
  });

  it("thiếu / sai mã chống trùng → từ chối", () => {
    expect(parsePosSale({ ...base, clientSaleId: "" }).ok).toBe(false);
    expect(parsePosSale({ ...base, clientSaleId: "a b c d e f g h" }).ok).toBe(false);
    expect(parsePosSale({ ...base, clientSaleId: "x".repeat(65) }).ok).toBe(false);
  });

  it("giỏ rỗng, giỏ quá dài, body rỗng → từ chối", () => {
    expect(parsePosSale({ ...base, lines: [] }).ok).toBe(false);
    expect(parsePosSale(null).ok).toBe(false);
    const many = Array.from({ length: POS_MAX_LINES + 1 }, (_, i) => ({ productId: `p${i}`, quantity: 1, price: 1000 }));
    expect(parsePosSale({ ...base, lines: many }).ok).toBe(false);
  });

  it("số lượng 0, âm, lẻ, chữ → từ chối", () => {
    for (const quantity of [0, -1, 1.5, "2", null, Number.NaN]) {
      expect(parsePosSale({ ...base, lines: [{ productId: "p1", quantity, price: 1000 }] }).ok).toBe(false);
    }
  });

  it("đơn giá âm, lẻ, vượt trần → từ chối; giá 0 (hàng tặng) được", () => {
    for (const price of [-1, 0.5, POS_MAX_AMOUNT + 1, "abc"]) {
      expect(parsePosSale({ ...base, lines: [{ productId: "p1", quantity: 1, price }] }).ok).toBe(false);
    }
    expect(parsePosSale({ ...base, lines: [{ productId: "p1", quantity: 1, price: 0 }], expectedTotal: 0 }).ok).toBe(true);
  });

  it("trùng sản phẩm trên hai dòng → từ chối", () => {
    const r = parsePosSale({
      ...base,
      lines: [
        { productId: "p1", quantity: 1, price: 1000 },
        { productId: "p1", quantity: 1, price: 1000 },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it("ghi chú: cắt khoảng trắng, rỗng thành null, sai kiểu thì từ chối", () => {
    const ok = parsePosSale({ ...base, note: "  khách quen  " });
    expect(ok.ok && ok.value.note).toBe("khách quen");
    const empty = parsePosSale({ ...base, note: "   " });
    expect(empty.ok && empty.value.note).toBe(null);
    expect(parsePosSale({ ...base, note: 5 }).ok).toBe(false);
  });

  it("cờ sửa giá / vẫn bán chỉ bật khi đúng true", () => {
    const r = parsePosSale({ ...base, allowOversell: "true", lines: [{ productId: "p1", quantity: 2, price: 150_000, priceEdited: 1 }] });
    expect(r.ok && r.value.allowOversell).toBe(false);
    expect(r.ok && r.value.lines[0].priceEdited).toBe(false);
  });
});

describe("computePosTotals", () => {
  it("cộng dòng, trừ giảm giá", () => {
    const r = computePosTotals(
      [
        { quantity: 2, price: 150_000 },
        { quantity: 3, price: 19_500 },
      ],
      8_500
    );
    expect(r).toEqual({ ok: true, value: { subtotal: 358_500, discount: 8_500, total: 350_000, totalQuantity: 5 } });
  });

  it("giảm giá bằng đúng tiền hàng → tổng 0; lớn hơn → lỗi", () => {
    expect(computePosTotals([{ quantity: 1, price: 50_000 }], 50_000)).toMatchObject({ ok: true, value: { total: 0 } });
    expect(computePosTotals([{ quantity: 1, price: 50_000 }], 50_001).ok).toBe(false);
  });

  it("tổng vượt trần cột tiền → lỗi, không tràn số", () => {
    expect(computePosTotals([{ quantity: 100_000, price: POS_MAX_AMOUNT }], 0).ok).toBe(false);
  });
});

describe("settlePosPayment", () => {
  it("tiền mặt dư → tiền thừa", () => {
    expect(settlePosPayment(350_000, { cash: 500_000, transfer: 0 })).toEqual({
      ok: true,
      value: { cashApplied: 350_000, transfer: 0, change: 150_000, debt: 0 },
    });
  });

  it("chuyển khoản đủ, không tiền mặt", () => {
    expect(settlePosPayment(350_000, { cash: 0, transfer: 350_000 })).toEqual({
      ok: true,
      value: { cashApplied: 0, transfer: 350_000, change: 0, debt: 0 },
    });
  });

  it("vừa chuyển khoản vừa tiền mặt: tiền thừa chỉ tính trên tiền mặt", () => {
    expect(settlePosPayment(350_000, { cash: 200_000, transfer: 200_000 })).toEqual({
      ok: true,
      value: { cashApplied: 150_000, transfer: 200_000, change: 50_000, debt: 0 },
    });
  });

  it("khách lẻ trả thiếu → lỗi kèm số còn thiếu", () => {
    const r = settlePosPayment(350_000, { cash: 100_000, transfer: 200_000 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.shortBy).toBe(50_000);
  });

  it("hóa đơn có khách trả thiếu → phần thiếu thành ghi nợ, không có tiền thừa", () => {
    expect(settlePosPayment(350_000, { cash: 100_000, transfer: 200_000 }, { allowDebt: true })).toEqual({
      ok: true,
      value: { cashApplied: 100_000, transfer: 200_000, change: 0, debt: 50_000 },
    });
  });

  it("có khách, không đưa đồng nào → nợ cả hóa đơn", () => {
    expect(settlePosPayment(350_000, { cash: 0, transfer: 0 }, { allowDebt: true })).toEqual({
      ok: true,
      value: { cashApplied: 0, transfer: 0, change: 0, debt: 350_000 },
    });
  });

  it("có khách nhưng trả đủ → không ghi nợ, tiền thừa như thường", () => {
    expect(settlePosPayment(350_000, { cash: 400_000, transfer: 0 }, { allowDebt: true })).toEqual({
      ok: true,
      value: { cashApplied: 350_000, transfer: 0, change: 50_000, debt: 0 },
    });
  });

  it("chuyển khoản vượt số cần trả → lỗi", () => {
    expect(settlePosPayment(350_000, { cash: 0, transfer: 350_001 }).ok).toBe(false);
  });

  it("hóa đơn 0 đồng không cần đưa tiền", () => {
    expect(settlePosPayment(0, { cash: 0, transfer: 0 })).toEqual({ ok: true, value: { cashApplied: 0, transfer: 0, change: 0, debt: 0 } });
  });
});

describe("newPosCode", () => {
  it("ngày theo giờ Việt Nam: 17:30 UTC ngày 02/12 đã là 03/12", () => {
    const code = newPosCode(new Date("2026-12-02T17:30:00.000Z"), () => 0);
    expect(code).toBe("HD-261203-22222");
  });

  it("đuôi 5 ký tự, không có chữ dễ nhầm", () => {
    for (let i = 0; i < 200; i++) {
      expect(newPosCode(new Date())).toMatch(/^HD-\d{6}-[2-9A-HJKMNP-TV-Z]{5}$/);
    }
  });
});

describe("posLineName / parseCancelReason", () => {
  it("tên dòng có phân loại", () => {
    expect(posLineName("Áo thun", "Đen · M")).toBe("Áo thun - Đen · M");
    expect(posLineName("Cốc sứ", null)).toBe("Cốc sứ");
    expect(posLineName("Cốc sứ", "  ")).toBe("Cốc sứ");
  });

  it("lý do hủy bắt buộc", () => {
    expect(parseCancelReason("").ok).toBe(false);
    expect(parseCancelReason(" a ").ok).toBe(false);
    expect(parseCancelReason(undefined).ok).toBe(false);
    expect(parseCancelReason("  Khách đổi ý  ")).toEqual({ ok: true, value: "Khách đổi ý" });
  });
});
