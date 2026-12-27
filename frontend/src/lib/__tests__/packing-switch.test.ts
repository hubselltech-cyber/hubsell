import { test } from "node:test";
import assert from "node:assert/strict";
import { PACKING_VIDEO_CONSENT, isPackingAllowedPath, isPackingOnly, lastProductOf } from "../packing";

// Hubsell Packing lát 2 — phần thuần của web. Chạy: từ backend/, `npx tsx --test <tệp này>`.
type U = Parameters<typeof isPackingOnly>[0];
const u = (features: Record<string, unknown> | undefined): U => ({ features }) as U;

test("giao diện gọn chỉ theo cờ packingOnly của máy chủ; tài khoản Hubsell hết hạn KHÔNG ở giao diện gọn", () => {
  assert.equal(isPackingOnly(u({ packingOnly: true, products: { hubsell: "none", packing: "active" } })), true);
  // Máy chủ trả packingOnly = false cho tài khoản Hubsell hết hạn (anh Trung 27/12/2026): giữ nguyên giao diện Hubsell.
  assert.equal(isPackingOnly(u({ packingOnly: false, products: { hubsell: "expired", packing: "active" } })), false);
  assert.equal(isPackingOnly(u({ packingOnly: false })), false);
  assert.equal(isPackingOnly(u(undefined)), false);
});

test("đường được phép của giao diện gọn: không có trang Gói dịch vụ hay trang Hubsell nào", () => {
  for (const p of ["/orders/videos", "/orders/videos/record", "/staff", "/settings/general", "/guide"]) assert.equal(isPackingAllowedPath(p), true, p);
  for (const p of ["/", "/orders", "/finance/analytics", "/channels", "/settings/plan"]) assert.equal(isPackingAllowedPath(p), false, p);
});

test("câu đồng ý về video: đủ ba ý máy chủ ghi nhận", () => {
  assert.match(PACKING_VIDEO_CONSENT, /tem vận đơn/);
  assert.match(PACKING_VIDEO_CONSENT, /ngoài Việt Nam/);
  assert.match(PACKING_VIDEO_CONSENT, /40 ngày/);
});

test("máy nhớ sản phẩm lần trước: chỉ tài khoản chỉ quay video mới nhớ 'packing'; Hubsell (kể cả hết hạn, vừa mở Hubsell) thì quên", () => {
  assert.equal(lastProductOf(u({ packingOnly: true })), "packing");
  assert.equal(lastProductOf(u({ packingOnly: false, products: { hubsell: "expired", packing: "active" } })), null);
  assert.equal(lastProductOf(u({ packingOnly: false, videoRematch: true })), null);
  assert.equal(lastProductOf(u(undefined)), null);
  assert.equal(lastProductOf(null), null);
});
