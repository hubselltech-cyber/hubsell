import { describe, expect, it } from "vitest";
import {
  PACKING_PLAN_CODE,
  PACKING_PLAN_DEFAULTS,
  isPackingPlanCode,
  isPackingProduct,
  stripLockedPackingFields,
} from "../packing";

describe("config/packing — hằng số của Hubsell Packing", () => {
  it("gói PACKING: không gian, không bán công khai, không là gói mặc định", () => {
    expect(PACKING_PLAN_DEFAULTS.maxChannels).toBe(0);
    expect(PACKING_PLAN_DEFAULTS.isActive).toBe(false);
    expect(PACKING_PLAN_DEFAULTS.isDefault).toBe(false);
    expect(PACKING_PLAN_DEFAULTS.features).toEqual({ packingOnly: true });
  });

  it("isPackingProduct nhận chữ 'packing' của form đăng ký (không phân biệt hoa thường, bỏ khoảng trắng thừa)", () => {
    for (const v of ["packing", "Packing", "PACKING", " packing "]) expect(isPackingProduct(v)).toBe(true);
    for (const v of ["hubsell", "pack", "", null, undefined, 1, ["packing"]]) expect(isPackingProduct(v)).toBe(false);
  });

  it("isPackingPlanCode so đúng mã gói", () => {
    expect(isPackingPlanCode(PACKING_PLAN_CODE)).toBe(true);
    for (const v of ["FREE", "packing", "", null, undefined]) expect(isPackingPlanCode(v)).toBe(false);
  });

  it("HQ sửa gói PACKING: ba trường khóa bị bỏ qua, trường khác giữ nguyên", () => {
    const body = { name: "Hubsell Packing", maxStaff: 20, maxChannels: null, isActive: true, isDefault: true };
    expect(stripLockedPackingFields(PACKING_PLAN_CODE, body)).toEqual({ name: "Hubsell Packing", maxStaff: 20 });
    // không sửa vào đối tượng gốc (còn dùng để ghi nhật ký quản trị)
    expect(body.maxChannels).toBeNull();
  });

  it("HQ sửa gói khác: không bỏ trường nào", () => {
    const body = { maxChannels: 5, isActive: true, isDefault: false };
    expect(stripLockedPackingFields("PRO", body)).toBe(body);
  });
});
