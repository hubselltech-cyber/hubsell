// BÁN TẠI QUẦY — đọc tài khoản nhận chuyển khoản + tách ô tìm (03/12/2026, lát 1b).
import { describe, expect, it } from "vitest";
import { comparePosVariantNames, likeContains, parsePosBank, posSearchTokens, POS_BANK_ACCOUNT_MAX, POS_SEARCH_MAX_TOKENS } from "../pos-settings";

describe("parsePosBank", () => {
  const good = { bankBin: "970436", bankAccountNumber: "0123 456 789", bankAccountName: "  NGUYEN   VAN A " };

  it("nhận tài khoản hợp lệ, bỏ khoảng trắng trong số tài khoản, gọn tên", () => {
    expect(parsePosBank(good)).toEqual({
      ok: true,
      value: { bankBin: "970436", bankAccountNumber: "0123456789", bankAccountName: "NGUYEN VAN A" },
    });
  });

  it("clear = gỡ tài khoản", () => {
    expect(parsePosBank({ clear: true })).toEqual({ ok: true, value: null });
  });

  it("từ chối: thiếu ngân hàng, BIN không phải 6 số, số tài khoản có ký tự lạ / quá ngắn / quá dài, thiếu tên", () => {
    expect(parsePosBank({ ...good, bankBin: "" }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankBin: "97043" }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankBin: "97043a" }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankAccountNumber: "12-34" }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankAccountNumber: "123" }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankAccountNumber: "1".repeat(POS_BANK_ACCOUNT_MAX + 1) }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankAccountNumber: "1".repeat(POS_BANK_ACCOUNT_MAX) }).ok).toBe(true);
    expect(parsePosBank({ ...good, bankAccountName: "   " }).ok).toBe(false);
    expect(parsePosBank({ ...good, bankAccountName: "A".repeat(81) }).ok).toBe(false);
    expect(parsePosBank(null).ok).toBe(false);
  });
});

describe("posSearchTokens / likeContains", () => {
  it("tách theo khoảng trắng, bỏ từ rỗng, tối đa số từ quy định", () => {
    expect(posSearchTokens("  thun   đen  m ")).toEqual(["thun", "đen", "m"]);
    expect(posSearchTokens("")).toEqual([]);
    expect(posSearchTokens(undefined)).toEqual([]);
    expect(posSearchTokens(["a"])).toEqual([]);
    expect(posSearchTokens("a b c d e f g")).toHaveLength(POS_SEARCH_MAX_TOKENS);
  });

  it("ký tự đại diện của LIKE bị vô hiệu", () => {
    expect(likeContains("50%")).toBe("%50\\%%");
    expect(likeContains("a_b")).toBe("%a\\_b%");
    expect(likeContains("a\\b")).toBe("%a\\\\b%");
    expect(likeContains("áo")).toBe("%áo%");
  });
});

describe("comparePosVariantNames", () => {
  const sort = (names: string[]) => [...names].sort(comparePosVariantNames);

  it("cỡ chữ theo thứ tự trên kệ, không theo bảng chữ cái", () => {
    expect(sort(["2XL", "3XL", "L", "M", "S", "XL", "XS"])).toEqual(["XS", "S", "M", "L", "XL", "2XL", "3XL"]);
    expect(sort(["Size XL", "size s", "Size M"])).toEqual(["size s", "Size M", "Size XL"]);
  });

  it("nhiều thuộc tính: gom theo màu trước, trong mỗi màu xếp theo cỡ", () => {
    expect(sort(["Đen · XL", "Be · 2XL", "Đen · S", "Be · L", "Be · M"])).toEqual(["Be · L", "Be · 2XL", "Be · M", "Đen · S", "Đen · XL"].sort(comparePosVariantNames));
    expect(sort(["Be · 2XL", "Be · L", "Be · M", "Be · S"])).toEqual(["Be · S", "Be · M", "Be · L", "Be · 2XL"]);
    expect(sort(["Trắng/M", "Đen/L", "Đen/S"])).toEqual(["Đen/S", "Đen/L", "Trắng/M"]);
  });

  it("cỡ số so theo số, chữ thường giữ thứ tự tiếng Việt", () => {
    expect(sort(["Size 30", "Size 9", "Size 29"])).toEqual(["Size 9", "Size 29", "Size 30"]);
    expect(sort(["Xanh mint", "Đỏ", "Be"])).toEqual(["Be", "Đỏ", "Xanh mint"]);
  });

  it("chữ giống cỡ nằm trong một từ dài hơn thì không bị coi là cỡ", () => {
    expect(comparePosVariantNames("Small", "Large")).toBeGreaterThan(0);
    expect(comparePosVariantNames("XL", "XL")).toBe(0);
  });
});
