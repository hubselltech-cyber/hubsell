import { test } from "node:test";
import assert from "node:assert/strict";
import { PACKING_VIDEO_CONSENT, PLAN_PATH, hubsellStateOf, isPackingAllowedPath, isPackingOnly } from "../packing";

// Hubsell Packing lát 2 — phần thuần của web. Chạy: từ backend/, `npx tsx --test <tệp này>`.
type U = Parameters<typeof hubsellStateOf>[0];
const u = (features: Record<string, unknown> | undefined): U => ({ features }) as U;

test("trạng thái Hubsell của tài khoản: đọc theo máy chủ; máy chủ bản cũ thì suy từ cờ giao diện gọn", () => {
  assert.equal(hubsellStateOf(u({ packingOnly: true, products: { hubsell: "none", packing: "active" } })), "none");
  assert.equal(hubsellStateOf(u({ packingOnly: true, products: { hubsell: "expired", packing: "active" } })), "expired");
  assert.equal(hubsellStateOf(u({ packingOnly: false, products: { hubsell: "active", packing: "active" } })), "active");
  // Máy chủ bản cũ không trả `products`.
  assert.equal(hubsellStateOf(u({ packingOnly: true })), "none");
  assert.equal(hubsellStateOf(u({})), "active");
  assert.equal(hubsellStateOf(null), "active");
});

test("tài khoản Hubsell hết hạn ở giao diện gọn PHẢI vào được trang Gói dịch vụ; tài khoản chỉ quay video thì không", () => {
  assert.equal(isPackingAllowedPath(PLAN_PATH, true), true);
  assert.equal(isPackingAllowedPath(`${PLAN_PATH}/checkout`, true), true);
  assert.equal(isPackingAllowedPath(PLAN_PATH, false), false);
  assert.equal(isPackingAllowedPath(PLAN_PATH), false);
  // Các trang của giao diện gọn không đổi theo cờ.
  for (const p of ["/orders/videos", "/orders/videos/record", "/staff", "/settings/general", "/guide"]) {
    assert.equal(isPackingAllowedPath(p, true), true, p);
    assert.equal(isPackingAllowedPath(p, false), true, p);
  }
  // Trang Hubsell vẫn bị đưa về trang video ở cả hai trạng thái.
  for (const p of ["/", "/orders", "/finance/analytics", "/channels", "/settings/planx"]) {
    assert.equal(isPackingAllowedPath(p, true), false, p);
    assert.equal(isPackingAllowedPath(p, false), false, p);
  }
});

test("cờ giao diện gọn không đổi nghĩa", () => {
  assert.equal(isPackingOnly(u({ packingOnly: true })), true);
  assert.equal(isPackingOnly(u({ packingOnly: false })), false);
  assert.equal(isPackingOnly(u(undefined)), false);
});

test("câu đồng ý về video: đủ ba ý máy chủ ghi nhận", () => {
  assert.match(PACKING_VIDEO_CONSENT, /tem vận đơn/);
  assert.match(PACKING_VIDEO_CONSENT, /ngoài Việt Nam/);
  assert.match(PACKING_VIDEO_CONSENT, /40 ngày/);
});
