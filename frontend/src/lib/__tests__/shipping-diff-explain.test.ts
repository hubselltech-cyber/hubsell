// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// CÂU GIẢI THÍCH BẰNG SỐ của đơn lệch phí ship (02/12/2026, docs DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md
// mục 9): chữ khách đọc ở ô Nguyên nhân phải đúng số của chính đơn, và không bao giờ hứa "đòi được".
import assert from "node:assert/strict";
import { test } from "node:test";

import { shipDiffExplain, shipSurchargeNamesText } from "../shipping-diff-explain";
import type { ShipDiffParts, ShipOutboundDetail, ShipSurchargeItem } from "../shipping-diff-reason";

const parts = (over: Partial<ShipDiffParts> = {}): ShipDiffParts => ({
  outbound: 0,
  returnLeg: 0,
  surcharge: 0,
  reimbursed: 0,
  other: 0,
  ...over,
});
const outbound = (over: Partial<ShipOutboundDetail> = {}): ShipOutboundDetail => ({
  freight: 0,
  customerPaid: 0,
  platformSupport: 0,
  shopVoucher: 0,
  ...over,
});
const fee = (amount: number, over: Partial<ShipSurchargeItem> = {}): ShipSurchargeItem => ({
  key: "logistics_service_fee",
  label: "Phí dịch vụ kho vận",
  provisional: false,
  hint: "Sàn thu theo từng đơn, mức phí theo nấc cân nặng của kiện và tuyến giao",
  amount,
  charged: amount,
  returned: 0,
  ...over,
});
const factsOf = (e: { facts: { label: string; amount: number }[] }) => e.facts.map((f) => `${f.label}=${f.amount}`);

test("đơn khách chụp 02/12: cước vượt mức sàn trợ + phí dịch vụ kho vận đã được trả lại một phần", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ outbound: 74200, surcharge: 9000 }),
    outbound: outbound({ freight: 121800, platformSupport: 47600 }),
    surcharges: [fee(9000, { charged: 12000, returned: 3000 })],
  })!;
  assert.deepEqual(factsOf(e), ["Cước giao đi=121800", "Sàn trợ=-47600", "Phí dịch vụ kho vận=9000", "Shop chịu=83200"]);
  assert.equal(e.conclusion, "Cước 121.800 đ, sàn trợ 47.600 đ, shop chịu 74.200 đ + Phí dịch vụ kho vận 9.000 đ.");
  assert.equal(e.summary, "Cước shop chịu 74.200");
  assert.ok(e.notes.some((n) => n.includes("sàn thu 12.000 đ, sau đó trả lại 3.000 đ ở bản kê sau")));
  assert.ok(e.notes.at(-1)!.includes("nên kiểm tra trọng lượng kiện hàng được tính phí"));
});

test("cước sàn trợ hết: shop chỉ chịu phụ phí; không có dòng 'trả lại' khi sàn không trả lại", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ surcharge: 30000 }),
    outbound: outbound({ freight: 242800, platformSupport: 242800 }),
    surcharges: [fee(30000)],
  })!;
  assert.equal(e.conclusion, "Cước 242.800 đ sàn trợ hết. Shop chỉ chịu Phí dịch vụ kho vận 30.000 đ.");
  assert.equal(e.summary, "Cước sàn trợ hết");
  assert.equal(e.notes.some((n) => n.includes("trả lại")), false);
  assert.equal(e.notes.at(-1), "Nếu phụ phí cao bất thường so với kiện hàng thật, nên kiểm tra Chi tiết quyết toán của đơn trên Seller Center.");
});

test("nhiều khoản: gọi chung là 'phụ phí' trong câu kết luận; tên tạm ghi chú MỘT lần", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ surcharge: 34500 }),
    outbound: outbound({ freight: 61900, customerPaid: 21900, platformSupport: 40000 }),
    surcharges: [
      fee(21000, { key: "non_standard_weight_fee", label: "Phí kiện quá cân", provisional: true }),
      fee(12000),
      fee(1500, { key: "shipping_insurance_fee_amount", label: "Phí bảo hiểm vận chuyển", provisional: true }),
    ],
  })!;
  assert.equal(e.conclusion, "Cước 61.900 đ đã được trả đủ (khách trả 21.900 đ, sàn trợ 40.000 đ). Shop chỉ chịu phụ phí 34.500 đ.");
  assert.equal(e.summary, "Cước đã được trả đủ");
  const provisional = e.notes.filter((n) => n.includes("tạm dịch"));
  assert.deepEqual(provisional, ["Tên “Phí kiện quá cân”, “Phí bảo hiểm vận chuyển” do Hubsell tạm dịch, trên Seller Center có thể ghi khác."]);
});

test("khách trả một phần + shop tự giảm ship: đủ từng dòng dữ kiện, tổng khớp", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ outbound: 40000, surcharge: 3000 }),
    outbound: outbound({ freight: 60000, customerPaid: 15000, platformSupport: 10000, shopVoucher: 5000 }),
    surcharges: [fee(3000)],
  })!;
  assert.deepEqual(factsOf(e), [
    "Cước giao đi=60000",
    "Khách trả=-15000",
    "Sàn trợ=-10000",
    "Shop tự giảm ship cho khách=5000",
    "Phí dịch vụ kho vận=3000",
    "Shop chịu=43000",
  ]);
  assert.equal(
    e.conclusion,
    "Cước 60.000 đ, khách trả 15.000 đ, sàn trợ 10.000 đ, shop tự giảm ship cho khách 5.000 đ, shop chịu 40.000 đ + Phí dịch vụ kho vận 3.000 đ."
  );
});

test("không ai trả cước: shop chịu trọn", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ outbound: 52000, surcharge: 21000 }),
    outbound: outbound({ freight: 52000 }),
    surcharges: [fee(21000)],
  })!;
  assert.equal(e.conclusion, "Cước 52.000 đ không có khoản khách trả hay sàn trợ, shop chịu trọn + Phí dịch vụ kho vận 21.000 đ.");
});

test("bản kê cũ chưa lưu tên: dòng chung 'Phụ phí vận chuyển' + lời giải thích chung, nhắc thêm khi còn chịu cước", () => {
  const covered = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ surcharge: 24000 }),
    outbound: outbound({ freight: 131500, platformSupport: 131500 }),
    surcharges: [],
  })!;
  assert.ok(factsOf(covered).includes("Phụ phí vận chuyển=24000"));
  assert.equal(covered.conclusion, "Cước 131.500 đ sàn trợ hết. Shop chỉ chịu phụ phí 24.000 đ.");
  assert.equal(covered.notes.length, 1);

  const over = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ outbound: 58700, surcharge: 12000 }),
    outbound: outbound({ freight: 98700, platformSupport: 40000 }),
  })!;
  assert.equal(over.notes.length, 2);
  assert.ok(over.notes[1].startsWith("Đơn này shop còn chịu cả một phần cước"));
});

test("đơn trả hàng (có chiều về + sàn bù): chỉ có dữ kiện, không viết kết luận, không có dòng ngắn", () => {
  const e = shipDiffExplain({
    reason: "CUSTOMER_RETURN",
    parts: parts({ outbound: 47600, returnLeg: 15100, surcharge: 3000, reimbursed: 7600 }),
    outbound: outbound({ freight: 47600 }),
    surcharges: [fee(3000)],
  })!;
  assert.deepEqual(factsOf(e), ["Cước giao đi=47600", "Cước chiều về=15100", "Phí dịch vụ kho vận=3000", "Sàn bù lại=-7600", "Shop chịu=58100"]);
  assert.equal(e.conclusion, null);
  assert.equal(e.summary, null);
  assert.equal(e.notes.length, 1); // lời giải thích chung của nhãn Khách trả hàng
});

test("nhãn chính sách (cước vượt mức sàn trợ): có kết luận bằng số nhưng KHÔNG in dòng ngắn dưới viên nhãn", () => {
  const e = shipDiffExplain({
    reason: "OVER_PLATFORM_SUBSIDY",
    parts: parts({ outbound: 30000 }),
    outbound: outbound({ freight: 70000, platformSupport: 40000 }),
  })!;
  assert.equal(e.conclusion, "Cước 70.000 đ, sàn trợ 40.000 đ, shop chịu 30.000 đ.");
  assert.equal(e.summary, null);
});

test("chưa tách được tiền (Shopee, Lazada, backend cũ) → null", () => {
  assert.equal(shipDiffExplain({ reason: "FEE_MISMATCH" }), null);
  assert.equal(shipDiffExplain({ reason: "FEE_MISMATCH", parts: null }), null);
});

test("dòng tổng không dính sai số dấu phẩy động", () => {
  const e = shipDiffExplain({ reason: "OTHER", parts: parts({ outbound: 0.1, surcharge: 0.2 }) })!;
  assert.equal(e.facts.at(-1)!.amount, 0.3);
});

test("không câu nào hứa 'đòi được' hay dùng chữ 'bồi' ở đơn đã gọi được tên phụ phí", () => {
  const e = shipDiffExplain({
    reason: "LOGISTICS_SURCHARGE",
    parts: parts({ outbound: 74200, surcharge: 9000 }),
    outbound: outbound({ freight: 121800, platformSupport: 47600 }),
    surcharges: [fee(9000, { charged: 12000, returned: 3000 })],
  })!;
  const text = [e.conclusion, e.summary, ...e.notes, ...e.facts.map((f) => f.label)].join(" ").toLowerCase();
  assert.equal(/đòi được|bồi/.test(text), false);
});

test("ô Excel 'Tên phụ phí': số ròng từng khoản, rỗng khi chưa gọi được tên", () => {
  assert.equal(
    shipSurchargeNamesText([fee(9000, { charged: 12000, returned: 3000 }), fee(21000, { label: "Phí kiện quá cân" })]),
    "Phí dịch vụ kho vận 9.000; Phí kiện quá cân 21.000"
  );
  assert.equal(shipSurchargeNamesText([]), "");
  assert.equal(shipSurchargeNamesText(undefined), "");
});
