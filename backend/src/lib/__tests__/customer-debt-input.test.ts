// Công nợ khách hàng — đọc đầu vào (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24).
import { describe, expect, it } from "vitest";
import {
  DEBT_LIST_MAX_ROWS,
  debtPageWindow,
  normalizePhone,
  parseCollectInput,
  parseCustomerInput,
  parseDebtDocInput,
  parseDebtPaging,
  parseDocDate,
  parseVoidReason,
} from "../customer-debt-input";
import { isSupplierDebtRequest } from "../supplier-debt-gate";

describe("parseDebtPaging — ?page=&pageSize= của hai bảng Công nợ", () => {
  it("thiếu / sai → trang 1, 20 dòng", () => {
    expect(parseDebtPaging({})).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: "abc", pageSize: "7" })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: "0", pageSize: "1000" })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: "-3" })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: "2.5" })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: 3, pageSize: 50 })).toEqual({ page: 1, pageSize: 20 });
    expect(parseDebtPaging({ page: ["2"], pageSize: ["50"] })).toEqual({ page: 1, pageSize: 20 });
  });
  it("chỉ nhận 20 / 50 / 100 dòng", () => {
    expect(parseDebtPaging({ page: "3", pageSize: "50" })).toEqual({ page: 3, pageSize: 50 });
    expect(parseDebtPaging({ page: "2", pageSize: "100" })).toEqual({ page: 2, pageSize: 100 });
  });
  it("trang xin quá xa bị chặn ở trần lật trang", () => {
    expect(parseDebtPaging({ page: "999999", pageSize: "20" })).toEqual({ page: DEBT_LIST_MAX_ROWS / 20, pageSize: 20 });
    expect(parseDebtPaging({ page: "999999", pageSize: "100" })).toEqual({ page: DEBT_LIST_MAX_ROWS / 100, pageSize: 100 });
  });
});

describe("debtPageWindow — khung trang từ số dòng đếm được", () => {
  it("không có dòng nào → vẫn là trang 1/1", () => {
    expect(debtPageWindow(0, { page: 1, pageSize: 20 })).toEqual({ total: 0, totalCapped: false, page: 1, pageSize: 20, pageCount: 1, skip: 0 });
  });
  it("44 dòng, 20 dòng/trang → 3 trang; trang 3 bỏ qua 40 dòng", () => {
    expect(debtPageWindow(44, { page: 3, pageSize: 20 })).toMatchObject({ total: 44, page: 3, pageCount: 3, skip: 40 });
    expect(debtPageWindow(40, { page: 2, pageSize: 20 })).toMatchObject({ pageCount: 2, skip: 20 });
  });
  it("trang xin vượt trang cuối (danh sách vừa ngắn lại) → kéo về trang cuối", () => {
    expect(debtPageWindow(21, { page: 5, pageSize: 20 })).toMatchObject({ page: 2, pageCount: 2, skip: 20 });
    expect(debtPageWindow(0, { page: 5, pageSize: 50 })).toMatchObject({ page: 1, pageCount: 1, skip: 0 });
  });
  it("đếm chạm trần → báo totalCapped, không lật quá trần", () => {
    const w = debtPageWindow(DEBT_LIST_MAX_ROWS + 1, { page: 500, pageSize: 20 });
    expect(w).toMatchObject({ total: DEBT_LIST_MAX_ROWS, totalCapped: true, page: 500, pageCount: 500, skip: 9_980 });
    expect(debtPageWindow(DEBT_LIST_MAX_ROWS, { page: 1, pageSize: 100 })).toMatchObject({ totalCapped: false, pageCount: 100 });
  });
});

describe("normalizePhone", () => {
  it("bỏ khoảng trắng / chấm / gạch và đổi +84, 84 về 0", () => {
    expect(normalizePhone("0912 345 678")).toBe("0912345678");
    expect(normalizePhone("0912.345.678")).toBe("0912345678");
    expect(normalizePhone("+84912345678")).toBe("0912345678");
    expect(normalizePhone("84912345678")).toBe("0912345678");
  });
  it("trống → null; có chữ / quá ngắn → INVALID", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("   ")).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
    expect(normalizePhone("09abc")).toBe("INVALID");
    expect(normalizePhone("12345")).toBe("INVALID");
    expect(normalizePhone(912345678)).toBe("INVALID");
  });
});

describe("parseCustomerInput", () => {
  it("gom khoảng trắng trong tên, số điện thoại tùy chọn", () => {
    expect(parseCustomerInput({ name: "  Chị   Lan  " })).toEqual({ ok: true, value: { name: "Chị Lan", phone: null, note: null } });
    expect(parseCustomerInput({ name: "Anh Tú", phone: "0912 345 678", note: " khách sỉ " })).toEqual({
      ok: true,
      value: { name: "Anh Tú", phone: "0912345678", note: "khách sỉ" },
    });
  });
  it("thiếu tên / số điện thoại sai → lỗi", () => {
    expect(parseCustomerInput({ name: " " }).ok).toBe(false);
    expect(parseCustomerInput({ name: "A", phone: "abc" }).ok).toBe(false);
    expect(parseCustomerInput({ name: "x".repeat(121) }).ok).toBe(false);
  });
});

describe("parseCollectInput", () => {
  it("nhận số nguyên dương + phương thức", () => {
    expect(parseCollectInput({ amount: 500_000, method: "CASH" })).toEqual({
      ok: true,
      value: { amount: 500_000, method: "CASH", note: null, clientRef: null },
    });
  });
  it("0, số âm, số lẻ, thiếu phương thức, khóa chống trùng lạ → lỗi", () => {
    expect(parseCollectInput({ amount: 0, method: "CASH" }).ok).toBe(false);
    expect(parseCollectInput({ amount: -5, method: "CASH" }).ok).toBe(false);
    expect(parseCollectInput({ amount: 1.5, method: "CASH" }).ok).toBe(false);
    expect(parseCollectInput({ amount: 1000 }).ok).toBe(false);
    expect(parseCollectInput({ amount: 1000, method: "CARD" }).ok).toBe(false);
    expect(parseCollectInput({ amount: 1000, method: "CASH", clientRef: "a b" }).ok).toBe(false);
  });
});

describe("parseDebtDocInput", () => {
  const now = new Date("2026-12-03T03:00:00Z"); // 10:00 ngày 03/12 giờ Việt Nam
  it("nợ đầu kỳ: luôn dương, không bắt lý do", () => {
    const r = parseDebtDocInput({ kind: "OPENING", amount: 2_000_000, date: "2026-11-30" }, now);
    expect(r.ok && r.value.amount).toBe(2_000_000);
    expect(r.ok && r.value.occurredAt.toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(parseDebtDocInput({ kind: "OPENING", amount: 100, direction: "DOWN" }, now).ok).toBe(false);
  });
  it("điều chỉnh: bắt buộc lý do; DOWN → số âm", () => {
    expect(parseDebtDocInput({ kind: "ADJUST", amount: 50_000 }, now).ok).toBe(false);
    const down = parseDebtDocInput({ kind: "ADJUST", amount: 50_000, direction: "DOWN", note: "bớt cho khách quen" }, now);
    expect(down.ok && down.value.amount).toBe(-50_000);
    const up = parseDebtDocInput({ kind: "ADJUST", amount: 50_000, direction: "UP", note: "ghi thiếu" }, now);
    expect(up.ok && up.value.amount).toBe(50_000);
  });
  it("loại lạ → lỗi", () => {
    expect(parseDebtDocInput({ kind: "PAYMENT", amount: 1 }, now).ok).toBe(false);
  });
});

describe("parseDocDate", () => {
  const now = new Date("2026-12-03T18:30:00Z"); // 01:30 ngày 04/12 giờ Việt Nam
  it("không gửi → bây giờ; hôm nay theo giờ Việt Nam → bây giờ", () => {
    expect(parseDocDate(undefined, now)).toEqual({ ok: true, value: now });
    expect(parseDocDate("2026-12-04", now)).toEqual({ ok: true, value: now });
  });
  it("ngày tương lai / sai dạng → lỗi", () => {
    expect(parseDocDate("2026-12-05", now).ok).toBe(false);
    expect(parseDocDate("04/12/2026", now).ok).toBe(false);
    expect(parseDocDate("2026-13-40", now).ok).toBe(false);
  });
});

describe("parseVoidReason", () => {
  it("bắt buộc có lý do", () => {
    expect(parseVoidReason(" ").ok).toBe(false);
    expect(parseVoidReason("gõ nhầm số")).toEqual({ ok: true, value: "gõ nhầm số" });
  });
});

describe("isSupplierDebtRequest — cổng mở thêm cho lá finance.debts", () => {
  it("chỉ các đường đọc + trả nợ nhà cung cấp", () => {
    expect(isSupplierDebtRequest("GET", "/suppliers")).toBe(true);
    expect(isSupplierDebtRequest("GET", "/vouchers")).toBe(true);
    expect(isSupplierDebtRequest("GET", "/vouchers/abc123")).toBe(true);
    expect(isSupplierDebtRequest("POST", "/vouchers/abc123/payments")).toBe(true);
    expect(isSupplierDebtRequest("DELETE", "/vouchers/abc123/payments/p1")).toBe(true);
    expect(isSupplierDebtRequest("POST", "/vouchers/abc123/payable")).toBe(true);
  });
  it("mọi đường kho khác vẫn đóng với người chỉ có lá công nợ", () => {
    expect(isSupplierDebtRequest("POST", "/suppliers")).toBe(false);
    expect(isSupplierDebtRequest("PATCH", "/suppliers/s1")).toBe(false);
    expect(isSupplierDebtRequest("PATCH", "/vouchers/abc123")).toBe(false);
    expect(isSupplierDebtRequest("POST", "/adjust-bulk")).toBe(false);
    expect(isSupplierDebtRequest("GET", "/logs")).toBe(false);
    expect(isSupplierDebtRequest("GET", "/vouchers/abc123/payments/p1")).toBe(false);
    expect(isSupplierDebtRequest("GET", "/purchase-stats/products")).toBe(false);
  });
});
