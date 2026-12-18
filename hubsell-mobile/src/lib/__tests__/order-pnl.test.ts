/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatPercent,
  payoutLabel,
  returnTypeLabel,
  pnlCostExtras,
  profitMoney,
  percentOfOrder,
  pnlShares,
  pnlStatus,
  pnlVerdict,
  signedMoney,
} from "../order-pnl";
import { accessOf } from "../permissions";
import type { AuthUser, OrderPnlDto } from "../../types/api";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/order-pnl.test.ts
 *
 * Tab "Lãi lỗ đơn hàng" (10/12/2026): phần chữ + thanh tỉ trọng, và cửa quyền của tab. Rà theo
 * checklist ca âm / 0 / rỗng: đơn lỗ, đơn hòa vốn, đơn hủy, đơn chưa có giá vốn, giá trị đơn 0.
 */
const dto = (over: Partial<OrderPnlDto> = {}): OrderPnlDto => ({
  orderId: "o1",
  orderCode: "261210HY1K6BH2",
  channelName: "SHOPEE",
  status: "settled",
  cancelled: false,
  returnType: null,
  orderValue: 249000,
  sections: [
    { key: "fee", label: "Phí sàn", total: -79674, lines: [] },
    { key: "tax", label: "Thuế sàn khấu trừ", total: -3735, lines: [] },
  ],
  payout: 165591,
  cost: { total: -120000, recovered: 0, lines: [], missing: false },
  profit: 45591,
  ...over,
});

const staff = (permissions: string[]) => ({ role: "SALES", permissions }) as unknown as AuthUser;

test("quyền: tab Lãi lỗ đơn hàng chỉ theo lá finance.realized-pnl, không theo quyền Đơn hàng", () => {
  assert.equal(accessOf({ role: "ADMIN", permissions: [] } as unknown as AuthUser).orderPnl, true);
  // Nhân viên kho / vận hành: xem được đơn nhưng KHÔNG có tab lãi lỗ.
  assert.equal(accessOf(staff(["orders", "warehouse.products", "warehouse.returns"])).orderPnl, false);
  // Lá tài chính khác cũng không mở: Báo cáo dòng tiền, Giá vốn, Thu chi.
  assert.equal(accessOf(staff(["orders", "finance.analytics", "finance.cost-prices", "finance.expenses"])).orderPnl, false);
  assert.equal(accessOf(staff(["orders", "finance.realized-pnl"])).orderPnl, true);
  // Máy chủ chỉ lưu LÁ (sanitizePermissions) và so lá phải đúng lá: tên nhóm trần không mở được tab.
  assert.equal(accessOf(staff(["orders", "finance"])).orderPnl, false);
  assert.equal(accessOf(null).orderPnl, false);
});

test("thanh tỉ trọng đơn lãi: giá vốn + khoản trừ + lợi nhuận = giá trị đơn, lợi nhuận đứng cuối", () => {
  const shares = pnlShares(dto());
  assert.deepEqual(shares.map((s) => s.key), ["cost", "fee", "tax", "profit"]);
  assert.equal(shares.reduce((s, x) => s + x.amount, 0), 249000);
  const total = shares.reduce((s, x) => s + (x.percent ?? 0), 0);
  assert.ok(Math.abs(total - 100) < 1e-9);
});

test("thanh tỉ trọng đơn lỗ: không có đoạn lợi nhuận, tổng phần trăm vượt 100", () => {
  const shares = pnlShares(dto({ cost: { total: -200000, recovered: 0, lines: [], missing: false }, profit: -34409 }));
  assert.deepEqual(shares.map((s) => s.key), ["cost", "fee", "tax"]);
  assert.ok(shares.reduce((s, x) => s + (x.percent ?? 0), 0) > 100);
});

test("thanh tỉ trọng: nhóm ghi có (sàn trợ giá) không phải khoản trừ; đơn hủy / đơn trống → rỗng", () => {
  const withSubsidy = pnlShares(
    dto({
      sections: [
        { key: "subsidy", label: "Sàn trợ giá / ghi có", total: 4000, lines: [] },
        { key: "fee", label: "Phí sàn", total: -79674, lines: [] },
      ],
      payout: 173326,
      profit: 53326,
    })
  );
  assert.deepEqual(withSubsidy.map((s) => s.key), ["cost", "fee", "profit"]);
  assert.deepEqual(pnlShares(dto({ cancelled: true })), []);
  assert.deepEqual(
    pnlShares(dto({ sections: [], payout: 0, orderValue: 0, cost: { total: 0, recovered: 0, lines: [], missing: true }, profit: 0 })),
    []
  );
});

test("đơn chưa có giá vốn (giá vốn 0): thanh chỉ còn khoản trừ của sàn và lợi nhuận", () => {
  const shares = pnlShares(dto({ cost: { total: 0, recovered: 0, lines: [], missing: true }, profit: 165591 }));
  assert.deepEqual(shares.map((s) => s.key), ["fee", "tax", "profit"]);
});

test("phần trăm: giá trị đơn 0 không chia; số nhỏ không làm tròn về 0", () => {
  assert.equal(percentOfOrder(1000, 0), null);
  assert.equal(percentOfOrder(-79674, 249000)?.toFixed(1), "-32.0");
  assert.equal(formatPercent(32), "32 %");
  assert.equal(formatPercent(8.54), "8,5 %");
  assert.equal(formatPercent(-13.82), "−13,8 %");
  assert.equal(formatPercent(0.01), "< 0,1 %");
  assert.equal(formatPercent(0), "0 %");
  assert.equal(formatPercent(138.26), "138,3 %");
});

test("số có dấu: trừ dùng dấu trừ thật, cộng có dấu +, làm tròn về 0 thì không mang dấu", () => {
  assert.equal(signedMoney(-47559), "−47.559 ₫");
  assert.equal(signedMoney(4000), "+4.000 ₫");
  assert.equal(signedMoney(0), "0 ₫");
  assert.equal(signedMoney(-0.4), "0 ₫");
  assert.equal(signedMoney(-1234567.6), "−1.234.568 ₫");
});

test("lãi / lỗ / hòa vốn: bằng 0 không phải lỗ", () => {
  assert.equal(pnlVerdict(45591), "profit");
  assert.equal(pnlVerdict(-1), "loss");
  assert.equal(pnlVerdict(0), "even");
  assert.equal(pnlVerdict(-0.3), "even");
});

test("nhãn độ chắc của số + dòng tiền sàn trả về", () => {
  assert.equal(pnlStatus({ status: "settled", cancelled: false }).label, "Đã đối soát");
  assert.equal(pnlStatus({ status: "estimated", cancelled: false }).label, "Sàn ước tính");
  assert.equal(pnlStatus({ status: "provisional", cancelled: false }).label, "Tạm tính");
  assert.ok(pnlStatus({ status: "provisional", cancelled: false }).hint.includes("chưa trừ phí sàn"));
  // Đơn hủy: không nói "ước tính" dù sàn còn số ước tính từ trước khi hủy.
  assert.equal(pnlStatus({ status: "estimated", cancelled: true }).label, "Đơn đã hủy");
  assert.equal(payoutLabel({ channelName: "SHOPEE", status: "estimated", cancelled: false }), "Tiền sàn trả về (ước tính)");
  assert.equal(payoutLabel({ channelName: "SHOPEE", status: "estimated", cancelled: true }), "Tiền sàn trả về");
  assert.equal(payoutLabel({ channelName: "TIKTOK", status: "settled", cancelled: false }), "Tiền sàn trả về");
  assert.equal(payoutLabel({ channelName: "OFFLINE", status: "settled", cancelled: false }), "Doanh thu");
});

test("giá vốn: dòng hàng + dòng phụ luôn khép về tổng", () => {
  const line = (amount: number) => ({
    name: "Áo", variation: "", sku: "A", quantity: 1, unitCost: -amount, amount, missing: false,
  });
  // Đơn thường: không có dòng phụ.
  assert.deepEqual(pnlCostExtras({ total: -120000, recovered: 0, lines: [line(-120000)], missing: false }), []);
  // Hoàn cả đơn, hàng về kho: thu hồi đủ → tổng 0.
  assert.deepEqual(pnlCostExtras({ total: 0, recovered: 120000, lines: [line(-120000)], missing: false }), [
    { label: "Thu hồi giá vốn (hàng hoàn về kho)", amount: 120000 },
  ]);
  // Trả một phần: thu hồi một dòng.
  const partial = pnlCostExtras({ total: -70000, recovered: 50000, lines: [line(-70000), line(-50000)], missing: false });
  assert.equal(partial.length, 1);
  assert.equal(-70000 - 50000 + partial[0].amount, -70000);
  // Đơn cũ không có dòng hàng: chỉ có tổng, không bịa dòng chốt.
  assert.deepEqual(pnlCostExtras({ total: -90000, recovered: 0, lines: [], missing: false }), []);
  // Dòng không khép (dữ liệu lệch) → có dòng chốt để người xem vẫn cộng ra tổng.
  assert.deepEqual(pnlCostExtras({ total: -100000, recovered: 0, lines: [line(-120000)], missing: false }), [
    { label: "Điều chỉnh giá vốn khác", amount: 20000 },
  ]);
});

test("số chốt: lãi không dấu cộng, lỗ dấu trừ thật, 0 không âm", () => {
  assert.equal(profitMoney(45591), "45.591 ₫");
  assert.equal(profitMoney(-12000.4), "−12.000 ₫");
  assert.equal(profitMoney(-0.2), "0 ₫");
});

test("nhãn hoàn / trả có dấu hoàn một phần của Shopee: chỉ đổi chữ", () => {
  assert.equal(returnTypeLabel("REFUND_ONLY"), "Hoàn tiền 100%");
  assert.equal(returnTypeLabel("FULL_RETURN", false), "Hoàn toàn bộ");
  assert.equal(returnTypeLabel("FULL_RETURN", null), "Hoàn toàn bộ");
  assert.equal(returnTypeLabel("REFUND_ONLY", true), "Hoàn 1 phần");
  assert.equal(returnTypeLabel("FULL_RETURN", true), "Trả hàng · hoàn 1 phần");
  assert.equal(returnTypeLabel("PARTIAL_REFUND", true), "Hoàn 1 phần");
  assert.equal(returnTypeLabel("PARTIAL_RETURN", true), "Trả 1 phần SP");
});
