import { describe, expect, it } from "vitest";
import {
  appleProductId,
  buildAppleCatalog,
  isAppleSellablePlanCode,
  parseAppleProductId,
} from "../apple-iap/products";

describe("apple-iap/products — mã sản phẩm App Store ↔ (gói, kỳ)", () => {
  it("sinh mã theo khuôn vn.hubsell.app.<code thường>.<kỳ>", () => {
    expect(appleProductId("STARTER", "MONTHLY")).toBe("vn.hubsell.app.starter.monthly");
    expect(appleProductId("Pro", "QUARTERLY")).toBe("vn.hubsell.app.pro.quarterly");
    expect(appleProductId("BUSINESS", "SEMIANNUAL")).toBe("vn.hubsell.app.business.semiannual");
    expect(appleProductId("SCALE", "YEARLY")).toBe("vn.hubsell.app.scale.yearly");
  });

  it("Enterprise (bán bằng tư vấn) và mã có ký tự lạ không có sản phẩm", () => {
    expect(appleProductId("ENTERPRISE", "MONTHLY")).toBeNull();
    expect(appleProductId("PRO-2026", "MONTHLY")).toBeNull();
    expect(appleProductId("GÓI", "MONTHLY")).toBeNull();
    expect(isAppleSellablePlanCode("GROWTH")).toBe(true);
    expect(isAppleSellablePlanCode("enterprise")).toBe(false);
  });

  it("giải mã ngược đúng gói + kỳ, khứ hồi với sinh mã", () => {
    for (const code of ["STARTER", "GROWTH", "PRO", "BUSINESS", "SCALE"]) {
      for (const cycle of ["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"] as const) {
        const id = appleProductId(code, cycle);
        expect(id).not.toBeNull();
        expect(parseAppleProductId(id)).toEqual({ planCodeLower: code.toLowerCase(), cycle });
      }
    }
  });

  // Bảng giá web chốt 10/10/2026 (docs APPLE-IAP mục 2) — app iOS lấy webPrice làm "giá gói".
  const WEB: Record<string, [number, number, number, number]> = {
    STARTER: [99_000, 297_000, 594_000, 1_089_000],
    GROWTH: [199_000, 597_000, 1_194_000, 2_189_000],
    PRO: [399_000, 1_129_000, 2_129_000, 3_990_000],
    BUSINESS: [699_000, 1_979_000, 3_729_000, 6_990_000],
    SCALE: [1_199_000, 3_399_000, 6_399_000, 11_990_000],
  };
  const priceFor = (p: { code: string }, cycle: string) =>
    WEB[p.code]?.[["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"].indexOf(cycle)] ?? 0;

  it("danh mục: mỗi (gói, kỳ) kèm đúng giá web của kỳ đó — 5 gói × 4 kỳ = 20 mục", () => {
    const cat = buildAppleCatalog(Object.keys(WEB).map((code) => ({ code })), priceFor);
    expect(cat).toHaveLength(20);
    const find = (id: string) => cat.find((c) => c.productId === id);
    expect(find("vn.hubsell.app.growth.monthly")?.webPrice).toBe(199_000);
    expect(find("vn.hubsell.app.pro.quarterly")?.webPrice).toBe(1_129_000);
    expect(find("vn.hubsell.app.scale.yearly")?.webPrice).toBe(11_990_000);
    for (const c of cat) expect(Number.isInteger(c.webPrice) && c.webPrice > 0).toBe(true);
  });

  it("danh mục: bỏ Enterprise, kỳ giá 0 và giá không phải số", () => {
    const plans = [{ code: "ENTERPRISE" }, { code: "PRO" }, { code: "FREE" }, { code: "LOI" }];
    const cat = buildAppleCatalog(plans, (p, cycle) =>
      p.code === "FREE" ? 0 : p.code === "LOI" ? NaN : cycle === "YEARLY" ? 0 : 399_000
    );
    expect(cat.map((c) => c.productId)).toEqual([
      "vn.hubsell.app.pro.monthly",
      "vn.hubsell.app.pro.quarterly",
      "vn.hubsell.app.pro.semiannual",
    ]);
  });

  it("từ chối mã không thuộc Hubsell hoặc sai kỳ", () => {
    expect(parseAppleProductId(null)).toBeNull();
    expect(parseAppleProductId("")).toBeNull();
    expect(parseAppleProductId("com.other.app.pro.monthly")).toBeNull();
    expect(parseAppleProductId("vn.hubsell.app.pro.weekly")).toBeNull();
    expect(parseAppleProductId("vn.hubsell.app.pro")).toBeNull();
    expect(parseAppleProductId("vn.hubsell.app.pro.monthly.extra")).toBeNull();
    expect(parseAppleProductId("vn.hubsell.app.PRO.monthly")).toBeNull();
  });
});
