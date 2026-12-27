import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hubsellStateOf,
  PACKING_PRODUCT,
  PACKING_SIGNUP_CONSENT,
  SIGNUP_PRODUCTS,
  signupProductBody,
  signupProductCopy,
  signupProductFromParam,
} from "../packing";

// Bước chọn sản phẩm ở màn Đăng ký của app (27/12/2026). Chạy: từ backend/, `npx tsx --test <tệp này>`.

test("tham số đường dẫn: chỉ nhận đúng hai sản phẩm, còn lại là phải hỏi khách", () => {
  assert.equal(signupProductFromParam("packing"), "packing");
  assert.equal(signupProductFromParam("hubsell"), "hubsell");
  assert.equal(signupProductFromParam(" Packing "), "packing");
  assert.equal(signupProductFromParam(["packing", "hubsell"]), "packing");
  for (const lạ of [undefined, null, "", "pack", "packing2", "admin", 1, {}, [], ["x"]]) {
    assert.equal(signupProductFromParam(lạ), null, JSON.stringify(lạ));
  }
});

test("thân request: Hubsell không gửi thêm gì (y như trước), Packing gửi đúng giá trị máy chủ nhận", () => {
  assert.deepEqual(signupProductBody("hubsell"), {});
  assert.deepEqual(signupProductBody("packing"), { product: "packing" });
  assert.equal(PACKING_PRODUCT, "packing");
});

test("hai lựa chọn: Hubsell đứng trước, mỗi cái đủ chữ", () => {
  assert.deepEqual(SIGNUP_PRODUCTS.map((p) => p.key), ["hubsell", "packing"]);
  for (const p of SIGNUP_PRODUCTS) {
    assert.ok(p.title.length >= 10 && p.description.length >= 20 && p.formSubtitle.length >= 10, p.key);
    assert.equal(signupProductCopy(p.key), p);
  }
});

test("rào Apple 3.1.1: chữ trên màn Đăng ký không nhắc tới dùng thử / miễn phí / tặng / gói / giá / tiền", () => {
  // Bắt cả chữ "gói" trong "đóng gói": người duyệt đọc bản dịch máy, viết "đóng hàng" cho khỏi phải giải thích.
  const cấm = /dùng thử|miễn phí|tặng|gói|giá|\d\s*đ(\s|$)|thanh toán|mua /i;
  for (const p of SIGNUP_PRODUCTS) {
    for (const chữ of [p.title, p.description, p.formSubtitle]) assert.ok(!cấm.test(chữ), `${p.key}: ${chữ}`);
  }
  assert.ok(!cấm.test(PACKING_SIGNUP_CONSENT));
});

test("câu đồng ý về video khi tạo tài khoản Packing: đủ ba ý máy chủ ghi nhận", () => {
  assert.match(PACKING_SIGNUP_CONSENT, /tem vận đơn/);
  assert.match(PACKING_SIGNUP_CONSENT, /ngoài Việt Nam/);
  assert.match(PACKING_SIGNUP_CONSENT, /40 ngày/);
});

test("câu đồng ý ở app trùng nguyên văn với form web", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  // Web giữ câu này ở MỘT chỗ (frontend/src/lib/packing.ts → PACKING_VIDEO_CONSENT), form đăng ký và hộp chuyển tài khoản cùng dùng.
  const web = readFileSync(fileURLToPath(new URL("../../../../frontend/src/lib/packing.ts", import.meta.url)), "utf8");
  const gọn = (s: string) => s.replace(/\s+/g, " ").trim();
  assert.ok(gọn(web).includes(gọn(PACKING_SIGNUP_CONSENT)), "chữ ở app và ở web đã lệch nhau");
});

test("trạng thái Hubsell của tài khoản (lát 2): đọc theo máy chủ; máy chủ bản cũ thì suy từ cờ giao diện gọn", () => {
  const u = (features: Record<string, unknown> | undefined) => ({ features }) as Parameters<typeof hubsellStateOf>[0];
  assert.equal(hubsellStateOf(u({ packingOnly: true, products: { hubsell: "none", packing: "active" } })), "none");
  assert.equal(hubsellStateOf(u({ packingOnly: true, products: { hubsell: "expired", packing: "active" } })), "expired");
  assert.equal(hubsellStateOf(u({ packingOnly: false, products: { hubsell: "active", packing: "active" } })), "active");
  assert.equal(hubsellStateOf(u({ packingOnly: true })), "none");
  assert.equal(hubsellStateOf(u({})), "active");
  assert.equal(hubsellStateOf(null), "active");
});

