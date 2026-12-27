// Địa chỉ API theo sản phẩm (lát S8, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — hàm thuần.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { apiBaseForPath, productOfApiPath, trustedApiBase } from "../api-base";

const MAIN = "https://hubsell-backend-sg.onrender.com";
const PACK = "https://packing-api.hubsell.vn";

describe("productOfApiPath", () => {
  it("chỉ các đường của Hubsell Packing thuộc sản phẩm packing", () => {
    for (const p of ["/api/pack-videos", "/api/pack-videos/match?code=X", "/api/pack-videos?limit=20", "/api/pack-videos/abc/complete"]) {
      assert.equal(productOfApiPath(p), "packing", p);
    }
    // Màn quét đóng gói của Hubsell, phần lõi, và tên gần giống: không phải sản phẩm Packing.
    for (const p of ["/api/orders/packing/scan", "/api/auth/me", "/api/subscription/me", "/api/pack-videos-cu", "/api/orders"]) {
      assert.equal(productOfApiPath(p), null, p);
    }
  });
});

describe("trustedApiBase", () => {
  it("nhận https thuộc tên miền hubsell.vn, bỏ dấu / cuối", () => {
    assert.equal(trustedApiBase(PACK, MAIN), PACK);
    assert.equal(trustedApiBase(`${PACK}/`, MAIN), PACK);
    assert.equal(trustedApiBase("https://hubsell.vn", MAIN), "https://hubsell.vn");
  });

  it("nhận đúng địa chỉ chung đang dùng (kể cả http ở máy dev)", () => {
    assert.equal(trustedApiBase(MAIN, MAIN), MAIN);
    assert.equal(trustedApiBase("http://localhost:4010", "http://localhost:4010"), "http://localhost:4010");
  });

  it("từ chối mọi thứ có thể đưa mã đăng nhập ra ngoài", () => {
    for (const bad of [
      "http://packing-api.hubsell.vn", // không mã hóa
      "https://hubsell.vn.evil.com",
      "https://evilhubsell.vn",
      "https://packing-api.hubsell.vn/duong-dan",
      "https://packing-api.hubsell.vn?x=1",
      "https://user:pw@packing-api.hubsell.vn",
      "https://example.com",
      "javascript:alert(1)",
      "//packing-api.hubsell.vn",
      "",
      "   ",
    ]) {
      assert.equal(trustedApiBase(bad, MAIN), null, bad);
    }
    assert.equal(trustedApiBase(undefined, MAIN), null);
    assert.equal(trustedApiBase(null, MAIN), null);
  });
});

describe("apiBaseForPath", () => {
  it("chưa có địa chỉ riêng: mọi đường gọi chung một địa chỉ (đúng như trước lát này)", () => {
    assert.equal(apiBaseForPath("/api/pack-videos/hours", MAIN, {}), MAIN);
    assert.equal(apiBaseForPath("/api/pack-videos/hours", MAIN, { packing: null }), MAIN);
    assert.equal(apiBaseForPath("/api/orders", MAIN, {}), MAIN);
  });

  it("có địa chỉ riêng: chỉ đường của Packing đi sang đó; Hubsell và phần lõi vẫn ở địa chỉ chung", () => {
    const bases = { packing: PACK };
    assert.equal(apiBaseForPath("/api/pack-videos", MAIN, bases), PACK);
    assert.equal(apiBaseForPath("/api/pack-videos/match?code=X&kind=PACK", MAIN, bases), PACK);
    assert.equal(apiBaseForPath("/api/auth/me", MAIN, bases), MAIN);
    assert.equal(apiBaseForPath("/api/orders/packing/scan", MAIN, bases), MAIN);
  });
});
