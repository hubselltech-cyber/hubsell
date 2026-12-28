// Lớp của request (lát 2, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md): đường dẫn nào qua cổng, đường dẫn nào không.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

import { HEAVY_EXCEPT, HEAVY_RULES, HQ_RULES, classifyRequest } from "../request-lanes";

describe("classifyRequest", () => {
  it.each([
    // Các đường dẫn chậm nhiều lượt nhất 20–26/12/2026 → nặng
    ["GET", "/api/orders", "heavy"],
    ["GET", "/api/finance/analytics", "heavy"],
    ["GET", "/api/finance/cash-flow", "heavy"],
    ["PATCH", "/api/finance/update-cost", "heavy"],
    ["POST", "/api/finance/cost-prices/backfill-orders", "heavy"],
    ["GET", "/api/analytics", "heavy"],
    ["GET", "/api/dashboard/summary", "heavy"],
    ["GET", "/api/quang-cao/shopee", "heavy"],
    ["GET", "/api/quang-cao/tiktok/product-breakeven", "heavy"],
    ["GET", "/api/ads/shopee", "heavy"],
    ["GET", "/api/warehouse/returns", "heavy"],
    ["GET", "/api/expenses", "heavy"],
    ["POST", "/api/mappings/link-batch", "heavy"],
    ["GET", "/api/tax/declaration", "heavy"],
    // Trang HQ → hàng riêng
    ["GET", "/api/admin/users", "hq"],
    ["GET", "/api/admin/health/scoreboard", "hq"],
    // Thẻ "Công tắc vận hành" là nút bật / LÙI của chính cổng → không được xếp hàng sau các trang HQ khác
    ["GET", "/api/admin/switches", null],
    ["PUT", "/api/admin/switches/REQUEST_GATE_MODE", null],
    ["GET", "/api/admin/switches-khac", "hq"],
    // Việc nhẹ và việc của kho không bao giờ qua cổng
    ["GET", "/api/auth/me", null],
    ["GET", "/api/subscription/me", null],
    ["GET", "/api/notifications", null],
    ["GET", "/api/channels", null],
    ["POST", "/api/orders/packing/scan", null],
    ["GET", "/api/orders/cmxyz123/tracking", null],
    ["POST", "/api/orders", null],
    ["GET", "/api/warehouse/stock", null],
    // Chờ sàn là chính → để lát 4
    ["POST", "/api/finance/cash-flow/refresh", null],
    ["POST", "/api/finance/sync-products", null],
    ["GET", "/api/orders/lookup", null],
    ["POST", "/api/orders/bulk/labels", null],
    // Ranh giới tên: tiền tố phải dừng ở dấu "/"
    ["GET", "/api/adsense", null],
    ["GET", "/api/administrator", null],
    ["GET", "/api/finances", null],
  ] as const)("%s %s → %s", (method, url, expected) => {
    expect(classifyRequest(method, url)).toBe(expected);
  });

  it("không phân biệt hoa thường của phương thức, bỏ dấu / cuối", () => {
    expect(classifyRequest("get", "/api/orders/")).toBe("heavy");
    expect(classifyRequest("post", "/api/orders/")).toBeNull();
    expect(classifyRequest("GET", "/api/finance/")).toBe("heavy");
  });
});

describe("không có mục chết", () => {
  const src = path.resolve(__dirname, "../..");
  const app = fs.readFileSync(path.join(src, "app.ts"), "utf8");
  const mounts = [...app.matchAll(/app\.use\(\s*"([^"]+)"/g)].map((m) => m[1]);
  const routes = fs
    .readdirSync(path.join(src, "routes"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => fs.readFileSync(path.join(src, "routes", f), "utf8"))
    .join("\n");

  /** Đường dẫn phải ứng với một chỗ gắn router thật; phần đuôi (nếu có) phải là một route có thật. */
  function exists(url: string): boolean {
    const mount = mounts.filter((m) => url === m || url.startsWith(`${m}/`)).sort((a, b) => b.length - a.length)[0];
    if (!mount) return false;
    const rest = url.slice(mount.length);
    return rest === "" || routes.includes(`"${rest}"`);
  }

  it("mọi tiền tố / đường dẫn trong bảng lớp ứng với một đường dẫn thật trong app.ts + routes/", () => {
    const listed = [
      ...HEAVY_RULES.map((r) => r.prefix ?? r.exact!),
      ...HQ_RULES.map((r) => r.prefix ?? r.exact!),
      ...HEAVY_EXCEPT,
    ];
    expect(listed.filter((u) => !exists(u))).toEqual([]);
  });

  it("phép kiểm trên bắt được đường dẫn bịa", () => {
    expect(exists("/api/khong-co-that")).toBe(false);
    expect(exists("/api/finance/duong-dan-bia")).toBe(false);
  });
});
