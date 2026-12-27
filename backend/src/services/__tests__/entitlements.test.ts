// Quyền dùng sản phẩm (lát S6, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — phần suy từ trạng thái gói, không chạm database.
import { describe, expect, it } from "vitest";

import { PACKING_PLAN_CODE } from "../../config/packing";
import { entitlementsFromPlan, expiredKeepsPacking } from "../entitlements";
import type { OwnerPlanState } from "../plan-enforcement";

const plan = (code: string | null, locked: boolean): Pick<OwnerPlanState, "plan" | "expiry"> => ({
  plan: code === null ? null : ({ code } as OwnerPlanState["plan"]),
  expiry: { locked } as OwnerPlanState["expiry"],
});

describe("entitlementsFromPlan", () => {
  it("gói PACKING: chỉ có Packing, không có Hubsell", () => {
    expect(entitlementsFromPlan(plan(PACKING_PLAN_CODE, false))).toEqual({ products: { hubsell: "none", packing: "active" }, packingOnly: true });
    // Gói PACKING không có kỳ hạn; dù cờ khóa có bật nhầm cũng không khóa Packing.
    expect(entitlementsFromPlan(plan(PACKING_PLAN_CODE, true)).products.packing).toBe("active");
  });

  it("gói Hubsell còn dùng được (kể cả dùng thử, ân hạn): có cả hai", () => {
    expect(entitlementsFromPlan(plan("STARTER", false))).toEqual({ products: { hubsell: "active", packing: "active" }, packingOnly: false });
  });

  it("tài khoản cũ chưa có thuê bao: coi như còn, có cả hai", () => {
    expect(entitlementsFromPlan(plan(null, false))).toEqual({ products: { hubsell: "active", packing: "active" }, packingOnly: false });
  });

  it("Hubsell hết hạn quá ân hạn, luật CHƯA bật (mặc định): quay video cũng khóa, đúng như trước lát này", () => {
    expect(entitlementsFromPlan(plan("STARTER", true), { expiredKeepsPacking: false })).toEqual({
      products: { hubsell: "expired", packing: "expired" },
      packingOnly: false,
    });
  });

  it("Hubsell hết hạn, luật BẬT: tài khoản về chỉ Packing, video và giờ quay vẫn dùng", () => {
    expect(entitlementsFromPlan(plan("STARTER", true), { expiredKeepsPacking: true })).toEqual({
      products: { hubsell: "expired", packing: "active" },
      packingOnly: true,
    });
  });
});

describe("công tắc luật hết hạn", () => {
  it("mặc định bật (lát 2); chỉ đúng giá trị 0 mới tắt", () => {
    // Từ lát 2 (anh Trung chốt 27/12/2026) luật BẬT mặc định; chỉ đúng chữ "0" mới tắt (đường lui).
    expect(expiredKeepsPacking({})).toBe(true);
    expect(expiredKeepsPacking({ HUBSELL_EXPIRED_KEEPS_PACKING: "true" })).toBe(true);
    expect(expiredKeepsPacking({ HUBSELL_EXPIRED_KEEPS_PACKING: " 1 " })).toBe(true);
    expect(expiredKeepsPacking({ HUBSELL_EXPIRED_KEEPS_PACKING: " 0 " })).toBe(false);
  });
});
