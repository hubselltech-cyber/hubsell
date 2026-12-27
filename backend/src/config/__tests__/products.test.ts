// Danh mục sản phẩm + nhóm lưu lượng (lát S1, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): đường dẫn nào thuộc nhóm nào.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

import { PRODUCTS, TRAFFIC_GROUPS, TRAFFIC_GROUP_NAMES, TRAFFIC_RULES, productBudget, productOfPath, trafficGroupOf } from "../products";

describe("trafficGroupOf", () => {
  it.each([
    // Sản phẩm con
    ["/api/pack-videos", "packing"],
    ["/api/pack-videos/match?code=SPX1&kind=PACK", "packing"],
    ["/api/pack-videos/v2/complete", "packing"],
    ["/api/pack-videos/", "packing"],
    // Màn quét đóng gói CỦA HUBSELL (cần nối gian) — không phải sản phẩm Packing
    ["/api/orders/packing/scan", "hubsell"],
    // Hubsell = mọi thứ còn lại
    ["/api/orders", "hubsell"],
    ["/api/finance/cash-flow", "hubsell"],
    ["/api/quang-cao/shopee", "hubsell"],
    ["/api/channels", "hubsell"],
    ["/duong-dan-la", "hubsell"],
    // Lõi chung
    ["/api/auth/me", "core"],
    ["/api/auth/login", "core"],
    ["/api/subscription/me", "core"],
    ["/api/notifications/stream", "core"],
    ["/api/staff", "core"],
    ["/api/support-requests/unread", "core"],
    ["/api/public/leads", "core"],
    ["/health", "core"],
    // Nằm dưới /api/auth nhưng là việc nối tài khoản quảng cáo của Hubsell
    ["/api/auth/hubsell-ads/callback", "hubsell"],
    ["/api/auth/tiktok-ads", "hubsell"],
    // Tin từ sàn + cổng thanh toán
    ["/api/webhooks/shopee", "webhook"],
    ["/api/webhook", "webhook"],
    ["/v1/webhooks/apple", "webhook"],
    // HQ
    ["/api/admin/health/scoreboard?days=14", "hq"],
    // Ranh giới tên: tiền tố phải dừng ở dấu "/"
    ["/api/pack-videos-cu", "hubsell"],
    ["/api/authority", "hubsell"],
    ["/api/administrator", "hubsell"],
    ["/healthz", "hubsell"],
  ] as const)("%s → %s", (url, expected) => {
    expect(trafficGroupOf(url)).toBe(expected);
  });

  it("productOfPath chỉ trả sản phẩm; nhóm chung trả null", () => {
    expect(productOfPath("/api/pack-videos/hours")).toBe("packing");
    expect(productOfPath("/api/orders")).toBe("hubsell");
    expect(productOfPath("/api/auth/me")).toBeNull();
    expect(productOfPath("/api/webhooks/tiktok")).toBeNull();
    expect(productOfPath("/api/admin/users")).toBeNull();
  });
});

describe("danh mục", () => {
  it("Hubsell là sản phẩm chính: đứng đầu và không khai tiền tố (nhận mọi đường dẫn còn lại)", () => {
    expect(PRODUCTS[0]).toMatchObject({ key: "hubsell", prefixes: [] });
    expect(PRODUCTS.filter((p) => p.prefixes.length === 0).map((p) => p.key)).toEqual(["hubsell"]);
  });

  it("mọi sản phẩm là một nhóm lưu lượng, mọi nhóm có tên", () => {
    for (const p of PRODUCTS) expect(TRAFFIC_GROUPS).toContain(p.key);
    for (const g of TRAFFIC_GROUPS) expect(TRAFFIC_GROUP_NAMES[g]).toBeTruthy();
    expect(new Set(TRAFFIC_GROUPS).size).toBe(TRAFFIC_GROUPS.length);
  });

  it("không tiền tố nào khai hai lần", () => {
    const all = TRAFFIC_RULES.map((r) => r.prefix);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("không có mục chết", () => {
  const src = path.resolve(__dirname, "../..");
  const app = fs.readFileSync(path.join(src, "app.ts"), "utf8");
  const mounts = [...app.matchAll(/app\.(?:use|get)\(\s*"([^"]+)"/g)].map((m) => m[1]);

  it("mọi tiền tố trong bảng nhóm ứng với một chỗ gắn thật trong app.ts", () => {
    expect(TRAFFIC_RULES.map((r) => r.prefix).filter((p) => !mounts.includes(p))).toEqual([]);
  });

  it("phép kiểm trên bắt được tiền tố bịa", () => {
    expect(mounts.includes("/api/khong-co-that")).toBe(false);
  });
});

describe("ngân sách của sản phẩm con (lát S2)", () => {
  it("Hubsell không khai ngân sách (dùng bể chính + cổng theo shop); mọi sản phẩm con phải khai", () => {
    expect(PRODUCTS.find((p) => p.key === "hubsell")!.budget).toBeUndefined();
    expect(() => productBudget("hubsell")).toThrow(/chưa khai ngân sách/);
    for (const p of PRODUCTS.filter((x) => x.key !== "hubsell")) expect(p.budget, p.key).toBeDefined();
  });

  it("ngân sách của Packing hợp lý: làn chờ ngắn hơn bể chính, trần chung lớn hơn trần một shop, hạn tốc chủ shop rộng hơn hạn tốc người dùng", () => {
    const b = productBudget("packing");
    expect(b.dbPoolEnv).toBe("PACKING_DB_POOL");
    expect(b.dbPoolTimeoutSec).toBeGreaterThanOrEqual(1);
    expect(b.dbPoolTimeoutSec).toBeLessThan(30);
    expect(b.gate.global).toBeGreaterThan(b.gate.perOwner);
    expect(b.gate.waitMs).toBeLessThanOrEqual(5_000);
    expect(b.ownerRate.perSec).toBeGreaterThan(5);
    expect(b.ownerRate.burst).toBeGreaterThan(50);
  });
});

