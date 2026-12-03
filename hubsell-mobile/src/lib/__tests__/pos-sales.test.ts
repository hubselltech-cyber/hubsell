/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dayAndTime,
  eInvoiceLabel,
  emptySalesText,
  mergeSalePages,
  posCanFrom,
  posScopeLabel,
  saleBadges,
  saleCustomerLabel,
  saleMoneyRows,
  summaryStats,
  timeOfDay,
} from "../pos-sales";
import { esc, posReceiptFileName, posReceiptHtml, posReceiptPage } from "../pos-receipt";
import type { PosDaySummary, PosSale, PosSaleHeader } from "../../types/pos";

/**
 * Chạy (không cần RN): từ backend/
 *   npx tsx --test ../hubsell-mobile/src/lib/__tests__/pos-sales.test.ts
 *
 * Bán tại quầy trên app, lát A (03/12/2026): luật thuần của phần XEM + phiếu thanh toán gửi đi.
 */

const header = (over: Partial<PosSaleHeader> = {}): PosSaleHeader => ({
  orderId: "o1",
  code: "HD031226-AB12C",
  createdAt: new Date(2026, 11, 3, 14, 5).toISOString(),
  cashierId: "u1",
  cashierName: "Lan",
  subtotal: 250_000,
  discount: 0,
  total: 250_000,
  paidAmount: 250_000,
  cashAmount: 250_000,
  transferAmount: 0,
  cashTendered: 300_000,
  changeDue: 50_000,
  lineCount: 2,
  totalQuantity: 3,
  note: null,
  cancelledAt: null,
  cancelReason: null,
  returnedAmount: 0,
  returnedQuantity: 0,
  customerId: null,
  customerName: null,
  customerPhone: null,
  debtAmount: 0,
  ...over,
});

const sale = (over: Partial<PosSale> = {}): PosSale => ({
  ...header(),
  debtRemaining: null,
  debtCollected: null,
  debtBalanceAfter: null,
  paidNet: 250_000,
  eInvoice: null,
  lines: [
    { orderItemId: "i1", skuCode: "A1", name: "Áo thun trắng - M", variantName: "M", quantity: 2, returnedQuantity: 0, price: 100_000, amount: 200_000 },
    { orderItemId: "i2", skuCode: "B1", name: "Tất cổ ngắn", variantName: null, quantity: 1, returnedQuantity: 0, price: 50_000, amount: 50_000 },
  ],
  ...over,
});

const summary = (over: Partial<PosDaySummary> = {}): PosDaySummary => ({
  from: new Date(2026, 11, 3).toISOString(),
  saleCount: 12,
  cancelledCount: 0,
  revenue: 3_450_000,
  cash: 2_000_000,
  transfer: 1_250_000,
  debt: 0,
  collected: 0,
  cancelled: [],
  returns: { count: 0, goodsValue: 0, refundCash: 0, refundTransfer: 0, debtReduced: 0 },
  ...over,
});

test("posCanFrom: dùng khối máy chủ trả; máy chủ cũ thì suy từ isOwner", () => {
  const fromServer = { ...posCanFrom({ isOwner: false }), viewAllSales: true };
  // Máy chủ đã trả `can` → dùng nguyên, KHÔNG đè bằng isOwner (sau này tách lá quyền con vẫn đúng).
  assert.equal(posCanFrom({ isOwner: false, can: fromServer }).viewAllSales, true);
  // Máy chủ cũ: chủ shop mọi việc, người bán không có việc của chủ.
  for (const [k, v] of Object.entries(posCanFrom({ isOwner: true }))) assert.equal(v, true, k);
  const cashier = posCanFrom({ isOwner: false });
  assert.deepEqual(
    [cashier.viewAllSales, cashier.cancelAny, cashier.refundAny, cashier.settings],
    [false, false, false, false]
  );
  assert.deepEqual([cashier.sell, cashier.viewSummary, cashier.cancelOwnToday], [true, true, true]);
});

test("posScopeLabel: cả quầy hay hóa đơn của ai", () => {
  assert.equal(posScopeLabel({ viewAllSales: true }, "Lan"), "Cả quầy");
  assert.equal(posScopeLabel({ viewAllSales: false }, "Lan"), "Hóa đơn của Lan");
  assert.equal(posScopeLabel({ viewAllSales: false }, null), "Hóa đơn của bạn");
  assert.equal(posScopeLabel({ viewAllSales: false }, "  "), "Hóa đơn của bạn");
});

test("mergeSalePages: nối trang, bỏ hóa đơn trùng, giữ thứ tự gặp đầu tiên", () => {
  const a = header({ orderId: "a" });
  const b = header({ orderId: "b" });
  const c = header({ orderId: "c" });
  assert.deepEqual(mergeSalePages([[a, b], [b, c]]).map((s) => s.orderId), ["a", "b", "c"]);
  assert.deepEqual(mergeSalePages([]), []);
  assert.deepEqual(mergeSalePages([[], []]), []);
});

test("saleBadges: bình thường không nhãn; hủy; trả một phần / trả hết; vừa trả vừa hủy", () => {
  assert.deepEqual(saleBadges(header()), []);
  assert.deepEqual(saleBadges(header({ cancelledAt: "2026-12-03T08:00:00Z" })).map((b) => b.label), ["Đã hủy"]);
  assert.deepEqual(saleBadges(header({ returnedQuantity: 1 })).map((b) => b.label), ["Trả một phần"]);
  assert.deepEqual(saleBadges(header({ returnedQuantity: 3 })).map((b) => b.label), ["Đã trả hết"]);
  assert.deepEqual(
    saleBadges(header({ cancelledAt: "2026-12-03T08:00:00Z", returnedQuantity: 3 })).map((b) => b.key),
    ["cancelled", "returned"]
  );
  // Số lượng 0 (không xảy ra, nhưng không được ra "Đã trả hết" khi chưa trả gì).
  assert.deepEqual(saleBadges(header({ totalQuantity: 0, returnedQuantity: 0 })), []);
});

test("saleCustomerLabel: khách lẻ, có tên, có tên + số điện thoại", () => {
  assert.equal(saleCustomerLabel(header()), "Khách lẻ");
  assert.equal(saleCustomerLabel(header({ customerName: "Chị Hoa" })), "Chị Hoa");
  assert.equal(saleCustomerLabel(header({ customerName: "Chị Hoa", customerPhone: "0900000001" })), "Chị Hoa · 0900000001");
  // Có số mà không có tên (không xảy ra) → vẫn là khách lẻ, không in số trơ trọi.
  assert.equal(saleCustomerLabel(header({ customerPhone: "0900000001" })), "Khách lẻ");
});

test("giờ và ngày theo đồng hồ máy; chuỗi hỏng ra rỗng", () => {
  const iso = new Date(2026, 11, 3, 9, 7).toISOString();
  assert.equal(timeOfDay(iso), "09:07");
  assert.equal(dayAndTime(iso), "03/12/2026 09:07");
  assert.equal(timeOfDay("không phải ngày"), "");
  assert.equal(dayAndTime(""), "");
});

test("emptySalesText: nói đúng lý do trống", () => {
  assert.equal(emptySalesText({ code: "", today: true }).title, "Hôm nay chưa có hóa đơn nào.");
  assert.ok(emptySalesText({ code: "", today: true }).hint);
  assert.equal(emptySalesText({ code: "", today: false }).title, "Chưa có hóa đơn nào.");
  assert.equal(emptySalesText({ code: "", today: false }).hint, null);
  // Đang tìm mã thì ưu tiên nói về mã, kể cả khi bộ lọc đang là Hôm nay.
  assert.match(emptySalesText({ code: "AB12", today: true }).title, /AB12/);
});

test("summaryStats: sáu ô đúng thứ tự; ngày chưa bán gì toàn số 0, không ô nào đỏ", () => {
  const zero = summaryStats(summary({ saleCount: 0, revenue: 0, cash: 0, transfer: 0 }));
  assert.deepEqual(zero.map((s) => s.key), ["saleCount", "revenue", "cash", "transfer", "debt", "cancelled"]);
  assert.deepEqual(zero.map((s) => s.value), ["0", "0 ₫", "0 ₫", "0 ₫", "0 ₫", "0"]);
  assert.deepEqual(zero.map((s) => s.sub), [null, null, null, null, null, null]);
  assert.equal(zero.some((s) => s.tone === "bad"), false);
  assert.equal(zero[5].tone, "muted");
});

test("summaryStats: có nợ thì ô nợ đỏ; có thu nợ, trả hàng, hủy thì hiện dòng phụ", () => {
  const s = summaryStats(
    summary({
      debt: 500_000,
      collected: 120_000,
      cancelledCount: 2,
      returns: { count: 1, goodsValue: 80_000, refundCash: 80_000, refundTransfer: 0, debtReduced: 0 },
    })
  );
  const by = Object.fromEntries(s.map((x) => [x.key, x]));
  assert.equal(by.revenue.value, "3.450.000 ₫");
  assert.equal(by.revenue.sub, "Khách trả hàng: −80.000 ₫");
  assert.equal(by.cash.sub, "gồm cả tiền thu nợ");
  assert.equal(by.debt.tone, "bad");
  assert.equal(by.debt.sub, "Thu nợ cũ: 120.000 ₫");
  assert.equal(by.cancelled.value, "2 hóa đơn");
  assert.equal(by.cancelled.tone, "normal");
});

test("summaryStats: tiền mặt ÂM (hôm nay trả lại khách nhiều hơn thu) vẫn in dấu trừ", () => {
  const s = summaryStats(summary({ cash: -150_000 }));
  assert.equal(s.find((x) => x.key === "cash")?.value, "-150.000 ₫");
});

test("saleMoneyRows: trả đủ bằng tiền mặt có tiền thừa", () => {
  assert.deepEqual(
    saleMoneyRows(sale()).map((r) => [r.label, r.value, r.weight]),
    [
      ["Tổng tiền hàng (3 món)", "250.000", "normal"],
      ["KHÁCH CẦN TRẢ", "250.000 đ", "total"],
      ["Tiền mặt khách đưa", "300.000", "normal"],
      ["Tiền thừa trả khách", "50.000", "normal"],
    ]
  );
});

test("saleMoneyRows: giảm giá + chuyển khoản; không in dòng số 0", () => {
  const rows = saleMoneyRows(
    sale({ discount: 20_000, total: 230_000, cashTendered: 0, changeDue: 0, cashAmount: 0, transferAmount: 230_000 })
  );
  assert.deepEqual(
    rows.map((r) => [r.label, r.value]),
    [
      ["Tổng tiền hàng (3 món)", "250.000"],
      ["Giảm giá", "−20.000"],
      ["KHÁCH CẦN TRẢ", "230.000 đ"],
      ["Chuyển khoản", "230.000"],
    ]
  );
});

test("saleMoneyRows: bán nợ — ghi nợ, còn nợ, tổng nợ sau hóa đơn; hóa đơn đã hủy chỉ còn dòng ghi nợ", () => {
  const debt = sale({
    cashTendered: 100_000,
    changeDue: 0,
    paidAmount: 100_000,
    debtAmount: 150_000,
    debtRemaining: 50_000,
    debtBalanceAfter: 400_000,
  });
  assert.deepEqual(
    saleMoneyRows(debt).slice(-3).map((r) => [r.label, r.value, r.weight]),
    [
      ["Ghi nợ hóa đơn này", "150.000", "bold"],
      ["Hóa đơn này còn nợ", "50.000", "normal"],
      ["Tổng nợ sau hóa đơn", "400.000", "normal"],
    ]
  );
  // Chưa thu đồng nào và khách không có nợ khác → hai dòng phụ trùng số, không lặp lại.
  const fresh = sale({ debtAmount: 150_000, debtRemaining: 150_000, debtBalanceAfter: 150_000 });
  assert.equal(saleMoneyRows(fresh).filter((r) => /nợ/.test(r.label)).length, 1);
  // Bản danh sách (các ô nợ = null) cũng chỉ một dòng.
  assert.equal(saleMoneyRows(sale({ debtAmount: 150_000 })).filter((r) => /nợ/.test(r.label)).length, 1);
  // Đã hủy: không nói "còn nợ" (nợ đã xóa).
  const cancelled = { ...debt, cancelledAt: "2026-12-03T08:00:00Z" };
  assert.deepEqual(saleMoneyRows(cancelled).filter((r) => /nợ/.test(r.label)).map((r) => r.label), ["Ghi nợ hóa đơn này"]);
});

test("eInvoiceLabel", () => {
  assert.equal(eInvoiceLabel(sale()), null);
  assert.equal(
    eInvoiceLabel(sale({ eInvoice: { invoiceNo: "0000123", invoiceSeries: "1C26TAA", issuedAt: null } })),
    "Đã xuất hóa đơn điện tử 1C26TAA · 0000123"
  );
  assert.equal(eInvoiceLabel(sale({ eInvoice: { invoiceNo: null, invoiceSeries: null, issuedAt: null } })), "Đã xuất hóa đơn điện tử");
});

// ───────── Phiếu thanh toán ─────────

const STORE = { name: "Tiệm Lan", address: "12 Hàng Bài", phone: "0900000002" };

test("posReceiptHtml: đủ đầu phiếu, mã, dòng hàng, dòng tiền, chân phiếu", () => {
  const html = posReceiptHtml(sale(), STORE);
  for (const piece of [
    "Tiệm Lan",
    "12 Hàng Bài",
    "ĐT: 0900000002",
    "PHIẾU THANH TOÁN",
    "Số: HD031226-AB12C",
    "03/12/2026 14:05",
    "Người bán",
    "Khách lẻ",
    "Áo thun trắng - M",
    "2 × 100.000",
    "200.000",
    "KHÁCH CẦN TRẢ",
    "250.000 đ",
    "Tiền thừa trả khách",
    "Phiếu thanh toán — không phải hóa đơn.",
  ]) {
    assert.ok(html.includes(piece), `thiếu: ${piece}`);
  }
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.equal(html.includes("ĐÃ HỦY"), false);
  assert.equal(html.includes("Ghi chú"), false);
});

test("posReceiptHtml: cửa hàng chưa nhập đầu phiếu thì không có khối đầu phiếu rỗng", () => {
  const html = posReceiptHtml(sale({ cashierName: null }), { name: null, address: null, phone: null });
  assert.equal(html.includes('class="store"'), false);
  assert.equal(html.includes("ĐT:"), false);
  assert.equal(html.includes("Người bán"), false);
  assert.ok(html.includes("PHIẾU THANH TOÁN"));
});

test("posReceiptHtml: hóa đơn đã hủy in khung ĐÃ HỦY kèm lý do; có ghi chú thì in", () => {
  const html = posReceiptHtml(sale({ cancelledAt: "2026-12-03T08:00:00Z", cancelReason: "Khách đổi ý", note: "Giao sau 5h" }), STORE);
  assert.ok(html.includes("ĐÃ HỦY — Khách đổi ý"));
  assert.ok(html.includes("Ghi chú: Giao sau 5h"));
});

test("posReceiptHtml: chữ người dùng gõ không chèn được thẻ HTML", () => {
  const evil = '<img src=x onerror="alert(1)">';
  const html = posReceiptHtml(
    sale({
      note: evil,
      customerName: `Hoa ${evil}`,
      cancelledAt: "2026-12-03T08:00:00Z",
      cancelReason: evil,
      lines: [{ orderItemId: "i1", skuCode: "A", name: `Áo ${evil} & quần`, variantName: null, quantity: 1, returnedQuantity: 0, price: 1, amount: 1 }],
    }),
    { name: evil, address: evil, phone: evil }
  );
  assert.equal(html.includes("<img"), false);
  assert.equal(html.includes("onerror=\""), false);
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(html.includes("&amp; quần"));
  assert.equal(esc(`a&b<c>d"e'f`), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
});

test("posReceiptPage: bề ngang cố định, chiều cao tăng theo số dòng, có sàn", () => {
  const one = posReceiptPage(sale({ lines: sale().lines.slice(0, 1) }));
  const forty = posReceiptPage(
    sale({ lines: Array.from({ length: 40 }, (_, i) => ({ ...sale().lines[0], orderItemId: `i${i}` })) })
  );
  assert.equal(one.width, 300);
  assert.equal(forty.width, 300);
  assert.ok(one.height >= 420);
  assert.ok(forty.height > one.height + 40 * 30);
  assert.ok(Number.isInteger(forty.height));
  // Hóa đơn không còn dòng nào (dữ liệu hỏng) vẫn ra một trang hợp lệ.
  assert.ok(posReceiptPage(sale({ lines: [] })).height >= 420);
});

test("phiếu: tên khách / tên cửa hàng dài — dòng thông tin được xuống dòng, trang cao thêm", () => {
  // Soi màn 03/12: tên khách 80 ký tự làm nhãn "Khách hàng" dựng dọc từng chữ và tên tràn khỏi khổ giấy.
  const longName = "Công ty TNHH Thương mại và Dịch vụ Xuất nhập khẩu Phụ kiện Thời trang Hoàng Gia Phát";
  const long = sale({ customerName: longName, customerPhone: "0987654321", lines: Array.from({ length: 12 }, (_, i) => ({ ...sale().lines[0], orderItemId: `i${i}` })) });
  const html = posReceiptHtml(long, STORE);
  assert.match(html, /<div class="row info"><span>Khách hàng<\/span>/);
  assert.match(html, /<div class="row info"><span>Người bán<\/span>/);
  // Dòng tiền KHÔNG mang lớp "info": số tiền không được xuống dòng.
  assert.doesNotMatch(html, /<div class="row info[^"]*"><span>KHÁCH CẦN TRẢ/);
  const short = sale({ lines: long.lines });
  assert.ok(posReceiptPage(long, STORE).height > posReceiptPage(short, STORE).height);
  const longStore = { name: "Túi Xách & Phụ Kiện Minh Anh — Chi nhánh Cầu Giấy", address: "Số 128 ngõ 165 Cầu Giấy, phường Dịch Vọng, quận Cầu Giấy, Hà Nội", phone: null };
  assert.ok(posReceiptPage(short, longStore).height > posReceiptPage(short, STORE).height);
  // Không truyền đầu phiếu vẫn tính được.
  assert.ok(posReceiptPage(short).height >= 420);
});

test("posReceiptFileName: chỉ chữ số, chữ cái, gạch nối", () => {
  assert.equal(posReceiptFileName("HD031226-AB12C"), "phieu-HD031226-AB12C.pdf");
  assert.equal(posReceiptFileName("../../x y?.pdf"), "phieu-xypdf.pdf");
  assert.equal(posReceiptFileName(""), "phieu-hoa-don.pdf");
});
