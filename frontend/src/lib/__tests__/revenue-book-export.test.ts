// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/revenue-book-export.test.ts"
// Sổ doanh thu mẫu S1a-HKD (14/12/2026): diễn giải từng dòng + tờ in giữ nguyên văn chữ của mẫu.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RevenueBookResponse } from "../api";
import { bookRowDescription, buildRevenueBookHtml, dayLabel, EMPTY_BOOK_HEADER } from "../revenue-book-export";

type Row = RevenueBookResponse["rows"][number];

const row = (over: Partial<Row>): Row => ({
  day: "2026-12-01",
  channelId: "c1",
  channelName: "SHOPEE",
  shopName: "Gian Áo Dài Hà Nội",
  orderCount: 12,
  unsettledCount: 0,
  grossRevenue: 3_000_000,
  sellerVoucher: 200_000,
  refundedAmount: 100_000,
  taxableRevenue: 2_700_000,
  taxWithheldActual: 40_500,
  taxWithheldEstimated: 0,
  ...over,
});

const sum = (rows: Row[], key: keyof Row) => rows.reduce((s, r) => s + (r[key] as number), 0);

const book = (rows: Row[]): RevenueBookResponse => ({
  range: { from: "2026-12-01", to: "2026-12-31" },
  basis: "delivered",
  seller: { name: null, address: null, taxCode: null },
  rows,
  total: {
    orderCount: sum(rows, "orderCount"),
    unsettledCount: 0,
    grossRevenue: sum(rows, "grossRevenue"),
    sellerVoucher: sum(rows, "sellerVoucher"),
    refundedAmount: sum(rows, "refundedAmount"),
    taxableRevenue: sum(rows, "taxableRevenue"),
    taxWithheldActual: sum(rows, "taxWithheldActual"),
    taxWithheldEstimated: 0,
  },
  annual: { year: 2026, taxableRevenueToDate: 0, threshold: 1_000_000_000 },
  missingDeliveredAt: 0,
  ledgerPending: 0,
});

test("đổi ngày sang ngày/tháng/năm", () => {
  assert.equal(dayLabel("2026-12-01"), "01/12/2026");
});

test("diễn giải nêu sàn, gian và số đơn; tên gian trùng tên sàn thì không lặp", () => {
  assert.equal(
    bookRowDescription(row({}), "delivered"),
    "Doanh thu bán hàng trên Shopee - gian Gian Áo Dài Hà Nội (12 đơn giao thành công)"
  );
  assert.equal(
    bookRowDescription(row({ channelName: "TIKTOK", shopName: "TikTok Shop", orderCount: 1500 }), "created"),
    "Doanh thu bán hàng trên TikTok Shop (1.500 đơn)"
  );
  assert.equal(
    bookRowDescription(row({ channelName: "OFFLINE", shopName: "Quầy Cầu Giấy", orderCount: 3 }), "created"),
    "Doanh thu bán hàng ngoài sàn - Quầy Cầu Giấy (3 đơn)"
  );
});

test("tờ in giữ nguyên văn các chữ của mẫu và ghi đúng tổng cộng", () => {
  const b = book([row({}), row({ day: "2026-12-02", taxableRevenue: 1_300_000 })]);
  const html = buildRevenueBookHtml(
    b,
    { ...EMPTY_BOOK_HEADER, businessName: "Hộ kinh doanh A", taxCode: "8012345678" },
    "Tháng 12/2026",
    new Date(2026, 11, 14)
  );
  for (const text of [
    "HỘ, CÁ NHÂN KINH DOANH: Hộ kinh doanh A",
    "Mã số thuế: 8012345678",
    "Mẫu số S1a-HKD",
    "(Kèm theo Thông tư số 152/2025/TT-BTC",
    "SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ",
    "Kỳ kê khai: Tháng 12/2026",
    '<th class="c-day">Ngày tháng</th><th>Diễn giải</th><th class="c-amount">Số tiền</th>',
    "Ngày 14 tháng 12 năm 2026",
    "(Ký, ghi rõ họ tên, đóng dấu (nếu có))",
  ]) {
    assert.ok(html.includes(text), `thiếu: ${text}`);
  }
  // Tổng = cộng các dòng đã in (2.700.000 + 1.300.000).
  assert.ok(html.includes('<td class="label">Tổng cộng</td><td class="c-amount">4.000.000</td>'));
  // Ô chưa điền để chỗ chấm như mẫu giấy, không in chữ "undefined".
  assert.match(html, /Địa chỉ: \.{10,}/);
  assert.ok(!html.includes("undefined"));
});

test("tên hộ / tên gian có ký tự HTML không chạy được trong tờ in", () => {
  const html = buildRevenueBookHtml(
    book([row({ shopName: "<img src=x onerror=alert(1)>" })]),
    { ...EMPTY_BOOK_HEADER, businessName: "<script>alert(1)</script>" },
    "Quý 4/2026"
  );
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;"));
});
