// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pricing-calc.test.ts"
// Hàm tính giá của màn "Tính giá bán" (Trợ lý vận hành) — docs/TINH-GIA-BAN.md.
import assert from "node:assert/strict";
import { test } from "node:test";

import { breakdownAt, deductionAmount, formatPercent, parsePercent, priceForMargin, suggestPrice, type Deduction, type PriceInput } from "../pricing/price-calc";

const d = (id: string, group: Deduction["group"], percent: number, perOrder = 0, cap: number | null = null): Deduction => ({
  id,
  label: id,
  group,
  percent,
  cap,
  perOrder,
});

// Shopee từ 01/01/2027, thời trang nữ shop thường 16,81 %, có Voucher Xtra + PiShip, thuế hộ 1,5 %, tiếp thị liên kết 10 %.
const shopee = (cost: number, extraCost = 3000): PriceInput => ({
  cost,
  extraCost,
  deductions: [
    d("category", "category", 16.81),
    d("transaction", "required", 6.11),
    d("infrastructure", "required", 0, 3056),
    d("voucher-xtra", "program", 5.6, 0, 50_000),
    d("piship", "program", 0, 2750),
    d("tax", "tax", 1.5),
    d("affiliate", "marketing", 10),
  ],
});

test("chia tiền một đơn: từng dòng cộng lại đúng bằng tổng, lãi = giá − khoản trừ − vốn", () => {
  const b = breakdownAt(shopee(85_000), 149_000);
  assert.deepEqual(
    b.lines.map((l) => l.amount),
    [25_047, 9_104, 3_056, 8_344, 2_750, 2_235, 14_900]
  );
  assert.equal(b.deducted, 65_436);
  assert.equal(b.baseCost, 88_000);
  assert.equal(b.profit, -4_436);
  assert.equal(b.byGroup.category + b.byGroup.required + b.byGroup.program + b.byGroup.tax + b.byGroup.marketing, b.deducted);
  assert.equal(b.price - b.deducted - b.baseCost, b.profit);
});

test("ca mẫu đối chiếu công cụ ngoài: bán 200.000, vốn + khác 105.000, phí 16,5 % + 6 % + 3.000 đ, thuế 1,5 %", () => {
  const input: PriceInput = {
    cost: 100_000,
    extraCost: 5_000,
    deductions: [d("category", "category", 16.5), d("transaction", "required", 6, 3000), d("tax", "tax", 1.5)],
  };
  const b = breakdownAt(input, 200_000);
  assert.equal(b.deducted, 51_000);
  assert.equal(b.profit, 44_000);
  assert.equal(Math.round(priceForMargin(input, 0) as number), 142_105);
});

test("giá hòa vốn và giá theo mức lãi: gợi ý làm tròn lên nghìn và luôn đạt mức đặt", () => {
  const input = shopee(85_000);
  assert.equal(suggestPrice(input, 0), 157_000);
  assert.equal(suggestPrice(input, 10), 188_000);
  for (const margin of [0, 5, 10, 20, 30]) {
    const price = suggestPrice(input, margin) as number;
    const at = breakdownAt(input, price);
    assert.ok(at.profit >= (price * margin) / 100, `giá ${price} phải lãi ≥ ${margin} %`);
    // Lùi một bước nghìn thì không còn đạt: gợi ý là giá tròn nghìn THẤP NHẤT đạt mức.
    const below = breakdownAt(input, price - 1000);
    assert.ok(below.profit < ((price - 1000) * margin) / 100, `giá ${price - 1000} chưa đạt ${margin} %`);
  }
});

test("khoản có trần: qua ngưỡng trần ÷ % thì tính thành số tiền cố định", () => {
  const voucher = d("voucher-xtra", "program", 5.6, 0, 50_000);
  assert.equal(deductionAmount(voucher, 800_000), 44_800);
  assert.equal(deductionAmount(voucher, 892_857), 50_000);
  assert.equal(deductionAmount(voucher, 3_000_000), 50_000);

  // Vốn 2 triệu: giá hòa vốn nằm trên ngưỡng 892.857 đ nên Voucher Xtra chỉ trừ 50.000 đ.
  const input = shopee(2_000_000);
  const price = priceForMargin(input, 0) as number;
  assert.ok(price > 892_857);
  // (2.003.000 + 3.056 + 2.750 + 50.000) ÷ (1 − 34,42 %)
  assert.ok(Math.abs(price - 2_058_806 / 0.6558) < 1);
  const at = breakdownAt(input, suggestPrice(input, 0) as number);
  assert.equal(at.lines.find((l) => l.deduction.id === "voucher-xtra")?.amount, 50_000);
  assert.ok(at.profit >= 0 && at.profit < 1000);
});

test("nghiệm nằm đúng khúc: vốn thấp thì trần chưa chạm, kết quả bằng công thức một khúc", () => {
  const input = shopee(85_000);
  assert.ok(Math.abs((priceForMargin(input, 0) as number) - 93_806 / (1 - 0.4002)) < 0.01);
});

test("mức lãi quá cao: khúc chưa chạm trần không có nghiệm thì xét khúc đã chạm trần; hết khúc → không có giá", () => {
  const input = shopee(85_000);
  // Phí 40,02 % + lãi 60 % vượt 100 % khi Voucher Xtra còn tính theo %. Qua ngưỡng 892.857 đ khoản
  // này chỉ còn 50.000 đ nên vẫn có giá đạt: (93.806 + 50.000) ÷ (1 − 34,42 % − 60 %).
  const high = priceForMargin(input, 60) as number;
  assert.ok(Math.abs(high - 143_806 / 0.0558) < 1);
  const at = breakdownAt(input, suggestPrice(input, 60) as number);
  assert.ok(at.marginPercent >= 60);
  // Từ 65,58 % trở lên (100 % − 34,42 %) thì không giá nào đạt, và không chia cho 0.
  assert.equal(priceForMargin(input, 65.58), null);
  assert.equal(suggestPrice(input, 90), null);
  // Không có khoản nào có trần: phí 30 % + lãi 70 % = 100 % → không có giá.
  assert.equal(priceForMargin({ cost: 10_000, extraCost: 0, deductions: [d("category", "category", 30)] }, 70), null);
});

test("ca rỗng và 0: giá vốn 0, giá bán 0, không khoản trừ", () => {
  const empty: PriceInput = { cost: 0, extraCost: 0, deductions: [] };
  assert.equal(breakdownAt(empty, 0).profit, 0);
  assert.equal(breakdownAt(empty, 0).marginPercent, 0);
  assert.equal(priceForMargin(empty, 0), 0);
  assert.equal(suggestPrice(empty, 0), 1000);
  const b = breakdownAt(shopee(0, 0), 0);
  assert.equal(b.profit, -5806);
  assert.equal(b.marginPercent, 0);
  assert.equal(suggestPrice({ cost: 50_000, extraCost: 0, deductions: [] }, 0), 50_000);
});

test("ô nhập %: nhận dấu phẩy và dấu chấm, chặn chữ, số âm, quá 100", () => {
  assert.equal(parsePercent("5,6"), 5.6);
  assert.equal(parsePercent("5.6"), 5.6);
  assert.equal(parsePercent(" 10 "), 10);
  assert.equal(parsePercent("7,"), 7);
  assert.equal(parsePercent("0"), 0);
  assert.equal(parsePercent(""), null);
  assert.equal(parsePercent(undefined), null);
  assert.equal(parsePercent(null), null);
  assert.equal(parsePercent("abc"), null);
  assert.equal(parsePercent("-3"), null);
  assert.equal(parsePercent("101"), null);
  assert.equal(parsePercent("1.2.3"), null);
  assert.equal(formatPercent(16.81), "16,81 %");
  assert.equal(formatPercent(6), "6 %");
});
