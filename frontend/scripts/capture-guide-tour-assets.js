/**
 * Chụp ảnh GIAO DIỆN THẬT + TỌA ĐỘ mục tiêu cho 2 TOUR ĐỘNG của trang
 * Hướng dẫn sử dụng (/guide): Đơn hàng & dòng tiền, Hóa đơn.
 * (Tour "Quản lý kho" đã XÓA 06/12/2026 — mục kho ở /guide chỉ còn video.)
 * (Tour "Liên kết gian hàng" tái dùng bộ ảnh onboarding — không chụp ở đây.)
 *
 * Cùng cơ chế capture-onboarding-assets.js: mở frontend thật (localhost:3000)
 * bằng Chromium headless, chặn /api/* trả dữ liệu mẫu. Ảnh 1440x960 (khớp
 * khung 3:2 của TourPlayer), lưu public/guide-assets/tour/.
 *
 * In ra TỌA ĐỘ % của từng mục tiêu — dán vào lib/guide-tours.ts mỗi lần
 * chụp lại, kẻo con trỏ ảo chỉ trật chỗ.
 *
 * Chạy: node scripts/capture-guide-tour-assets.js [donhang|hoadon]
 * (không truyền = chụp cả 2). Cần frontend dev server ở localhost:3000; KHÔNG
 * cần backend — mọi /api/* bị chặn trả mock.
 */
const { chromium } = require("playwright");
const path = require("path");

const OUT = "D:/Claude Code/Hubsell/frontend/public/guide-assets/tour";
const VIEW = { width: 1440, height: 960 };

const user = {
  id: "u1",
  fullName: "Chủ shop",
  email: "shop@hubsell.vn",
  role: "ADMIN",
  isPlatformAdmin: false,
  createdAt: "2026-06-01T00:00:00.000Z",
};

// ===== Gian hàng (trang Kênh bán + filter mọi trang) =====
const channels = [
  {
    id: "c1", channelName: "SHOPEE", shopName: "Sunny Closet",
    externalShopId: "281534907", externalShopName: "Sunny Closet",
    apiToken: "shpk_live_5f2a81c9d3e7b640", status: "ACTIVE", feeRate: "0",
    createdAt: "2026-08-20T09:00:00.000Z", apiConnected: true,
    accessTokenExpireAt: "2026-09-20T09:00:00.000Z",
    _count: { orders: 1284, channelProducts: 96 }, matchedProductCount: 42,
  },
];

// ===== Hàng hóa: SKU kho (tab Tồn kho) =====
const products = [
  {
    id: "p1", skuCode: "BLT002-CAFE14",
    productName: "Túi Xách Nữ Công Sở Sunny, Cặp Đựng Laptop 14, 15.6 inch BLT002",
    costPrice: 145000, sellingPrice: 279000, quantityInStock: 41, holdQuantity: 0,
    createdAt: "2026-08-01T00:00:00.000Z",
    channelLinks: [{ channelSku: "BLT002-CAFE14", channelName: "SHOPEE", shopName: "Sunny Closet", state: "match", channelStock: 41 }],
    hasSyncAlert: false,
  },
  {
    id: "p2", skuCode: "SNC01-LOGO",
    productName: "Túi đeo chéo Sunny CHIBI nhiều ngăn khóa chống thấm SNC02",
    costPrice: 98000, sellingPrice: 239000, quantityInStock: 1023, holdQuantity: 0,
    createdAt: "2026-08-01T00:00:00.000Z",
    channelLinks: [{ channelSku: "SNC01-LOGO", channelName: "SHOPEE", shopName: "Sunny Closet", state: "match", channelStock: 1023 }],
    hasSyncAlert: false,
  },
  {
    id: "p3", skuCode: "AK001-GACON",
    productName: "JumpSuit bé yêu, body áo khoác lông lót bông cho bé 3-10Kg AK001",
    costPrice: 62000, sellingPrice: 300000, quantityInStock: 68, holdQuantity: 3,
    createdAt: "2026-08-01T00:00:00.000Z",
    channelLinks: [{ channelSku: "AK001-GACON", channelName: "SHOPEE", shopName: "Sunny Closet", state: "match", channelStock: 65 }],
    hasSyncAlert: false,
  },
  {
    id: "p4", skuCode: "AGN01-DEN",
    productName: "Áo gió nam nữ 2 lớp chống tia UV, chống nước AGN",
    costPrice: 55000, sellingPrice: 149000, quantityInStock: 7, holdQuantity: 0,
    createdAt: "2026-08-01T00:00:00.000Z", channelLinks: [], hasSyncAlert: false,
  },
];

// ===== Hàng hóa: sản phẩm sàn chưa nối (tab Chờ liên kết) =====
const mkCp = (i, sku, name, price) => ({
  id: `cp${i}`, channelSku: sku, productName: name, variantName: null,
  price, imageUrl: null, status: "ACTIVE", lastSyncedAt: "2026-08-24T13:00:00.000Z",
  createdAt: "2026-08-01T00:00:00.000Z", productId: null,
  channel: { id: "c1", channelName: "SHOPEE", shopName: "Sunny Closet" },
  product: null,
});
const channelProducts = [
  mkCp(1, "SNC01-CHIBI", "Túi đeo chéo Sunny CHIBI nhiều ngăn khóa chống thấm SNC02", 350000),
  mkCp(2, "SNC02-LOVE", "Túi đeo chéo Sunny CHIBI nhiều ngăn khóa chống thấm SNC02", 239000),
  mkCp(3, "SNT01-TRANG-L", "Áo thun nam nữ cotton Sunny basic SNT01", 300000),
  mkCp(4, "SNT01-TRANG-M", "Áo thun nam nữ cotton Sunny basic SNT01", 300000),
  mkCp(5, "BL003-DEN", "Balo da Sunny chính hãng, đựng laptop 15,6 inch BL003", 530000),
];

// ===== Đơn hàng =====
const mkOrder = (i, code, name, amount, status, carrier, tracking) => ({
  id: `o${i}`, channelId: "c1", orderCode: code, customerName: name,
  customerPhone: null, totalAmount: amount, paymentStatus: "PAID",
  shippingStatus: status, carrier, shippingCarrierName: null,
  trackingCode: tracking, returnTrackingCode: null, packedAt: null,
  labelPrintedAt: null, itemCount: 1, returnStatus: "NONE", returnNote: null,
  returnedAt: null, returnRequestedAt: null, compensationAmount: 0,
  stockRestoredAt: null, createdAt: `2026-08-2${(i % 5) + 1}T0${i}:12:00.000Z`,
  channel: { channelName: "SHOPEE", shopName: "Sunny Closet" },
});
const orders = [
  mkOrder(1, "2508250SNKXR7T", "Ngọc Anh", 356000, "PENDING", "SPX", "SPXVN0512345671"),
  mkOrder(2, "2508250QWE2MHA", "Trần Văn Hùng", 512000, "PENDING", "SPX", "SPXVN0512345672"),
  mkOrder(3, "2508240P1L9KDD", "Mai Phương", 189000, "PROCESSED", "GHTK", "GHTK512345673"),
  mkOrder(4, "2508230MB4TQ8N", "Phạm Quốc Bảo", 268000, "SHIPPING", "SPX", "SPXVN0512345674"),
  mkOrder(5, "2508220XCV81LP", "Vũ Hải Yến", 320000, "DELIVERED", "GHN", "GHN512345675"),
  mkOrder(6, "2508210ZTR55KM", "Bùi Anh Tuấn", 615000, "DELIVERED", "SPX", "SPXVN0512345676"),
];
const orderList = {
  items: orders,
  counts: { all: 1284, PENDING: 12, PROCESSED: 36, SHIPPING: 54, DELIVERED: 1163, CANCELLED: 19 },
  total: orders.length, page: 1, pageSize: 20, pageCount: 1,
};

// ===== Cấu hình Giá vốn =====
const skuProducts = {
  channel: "all",
  total: 4,
  missingCostCount: 1,
  items: [
    { skuId: "s1", productId: "p1", sku: "BLT002-CAFE14", productName: "Túi Xách Nữ Công Sở Sunny BLT002", variantName: "Cafe 14 inch", channelName: "SHOPEE", imageUrl: null, sellingPrice: "279000", costPrice: "145000", linked: true },
    { skuId: "s2", productId: "p2", sku: "SNC01-LOGO", productName: "Túi đeo chéo Sunny CHIBI SNC02", variantName: null, channelName: "SHOPEE", imageUrl: null, sellingPrice: "239000", costPrice: "98000", linked: true },
    { skuId: "s3", productId: "p3", sku: "AK001-GACON", productName: "JumpSuit bé yêu AK001", variantName: "Gà con", channelName: "SHOPEE", imageUrl: null, sellingPrice: "300000", costPrice: "62000", linked: true },
    { skuId: "s4", productId: "", sku: "AGN01-DEN", productName: "Áo gió nam nữ 2 lớp AGN", variantName: "Đen", channelName: "SHOPEE", imageUrl: null, sellingPrice: "149000", costPrice: "0", linked: false },
  ],
};

// ===== Hóa đơn (cùng bộ mẫu capture-invoice-assets.js) =====
const invoiceConfig = {
  taxCode: "0109734512", companyName: "HỘ KINH DOANH SUNNY CLOSET",
  companyAddress: "123 Nguyễn Trãi, P. Thượng Đình, Q. Thanh Xuân, Hà Nội",
  provider: "MISA", partnerCode: "HUBSELL-ISV-2026", clientId: "", customApiUrl: "",
  invoicePattern: "1", invoiceSeries: "1C26TAA", hasSecretKey: false, secretKeyMasked: null,
  meinvoiceUsername: "sunnycloset@gmail.com", hasMeinvoicePassword: true,
  meinvoicePasswordMasked: "su••••••et", signMethod: "ESIGN_CLOUD",
  esignClientId: "", esignUsername: "", certSerial: "", hasEsignSecretKey: false,
  esignSecretKeyMasked: null, hasEsignPassword: false, esignPasswordMasked: null,
  posProvider: "MISA", posClientId: "", posCodePrefix: "", posMachineId: "",
  posSeries: "", hasPosSecretKey: false, posSecretKeyMasked: null,
  defaultInvoiceType: "STANDARD", defaultVatRate: 0,
};
const invTemplates = [
  { invSeries: "1C26TAA", invTemplateNo: "1", templateName: "Hóa đơn GTGT - có mã - cơ bản" },
  { invSeries: "2C26TAB", invTemplateNo: "2", templateName: "Hóa đơn bán hàng - có mã" },
];
const queueRows = [
  { orderCode: "2508190SNKXR7T", customerName: "Ngọc Anh", totalAmount: 356000, orderedAt: "2026-08-19T09:12:00.000Z", isSettled: true, channelName: "SHOPEE", shopName: "Sunny Closet", invoiceRequest: { type: "COMPANY", hint: "MST 0312456789 — CTY TNHH Hoa Ban Mai" } },
  { orderCode: "2508200QWE2MHA", customerName: "Trần Văn Hùng", totalAmount: 512000, orderedAt: "2026-08-20T14:03:00.000Z", isSettled: true, channelName: "SHOPEE", shopName: "Sunny Closet", invoiceRequest: null },
  { orderCode: "2508210P1L9KDD", customerName: "Mai Phương", totalAmount: 189000, orderedAt: "2026-08-21T08:45:00.000Z", isSettled: true, channelName: "SHOPEE", shopName: "Sunny Closet", invoiceRequest: null },
  { orderCode: "2508220MB4TQ8N", customerName: "Phạm Quốc Bảo", totalAmount: 268000, orderedAt: "2026-08-22T10:02:00.000Z", isSettled: false, channelName: "SHOPEE", shopName: "Sunny Closet", invoiceRequest: null },
  { orderCode: "2508230XCV81LP", customerName: "Vũ Hải Yến", totalAmount: 320000, orderedAt: "2026-08-23T11:18:00.000Z", isSettled: false, channelName: "SHOPEE", shopName: "Sunny Closet", invoiceRequest: null },
];
const invoiceQueue = {
  autoIssueEnabled: false, autoAdjustEnabled: false, configured: true,
  total: 23, settledTotal: 15, page: 1, pageSize: 20, rows: queueRows,
};
const logBase = {
  provider: "MISA", platformTaxWithheld: 0, errorMessage: null,
  adjustmentForLogId: null, hasAdjustment: false, needsAdjustment: false, returnInfo: null,
  invoiceSeries: "1C26TAA", cqtStatus: "ACCEPTED", cqtCheckedAt: "2026-08-24T11:00:00.000Z",
  buyerName: "Người mua không lấy hóa đơn", buyerTaxCode: null,
};
const invoiceLogs = [
  { ...logBase, id: "l3", orderCode: "2508190SNKXR7T", invoiceNo: "00000132", transactionId: "TX-132", status: "ISSUED", totalAmount: 356000, vatAmount: 0, issuedAt: "2026-08-24T10:15:00.000Z", createdAt: "2026-08-24T10:15:00.000Z" },
  { ...logBase, id: "l2", orderCode: "2508180K2M7QQA", invoiceNo: "00000131", transactionId: "TX-131", status: "ISSUED", totalAmount: 428000, vatAmount: 0, issuedAt: "2026-08-23T09:02:00.000Z", createdAt: "2026-08-23T09:02:00.000Z" },
  { ...logBase, id: "l1", orderCode: "2508160A4B9NNC", invoiceNo: "00000130", transactionId: "TX-130", status: "ISSUED", totalAmount: 199000, vatAmount: 0, issuedAt: "2026-08-21T10:05:00.000Z", createdAt: "2026-08-21T10:05:00.000Z" },
];
const taxReport = {
  settings: { customTaxPercent: 0, calculationBase: "REVENUE", filterPeriod: "MONTH", platformTaxPercent: 1.5 },
  summary: { orderCount: 214, settledCount: 178, grossRevenue: 86400000, platformTaxActual: 1074000, platformTaxEstimated: 222000, platformTaxTotal: 1296000, additionalTax: 0, additionalTaxBase: 86400000 },
  invoiceSummary: { issuedCount: 128, adjustmentCount: 3, failedCount: 0, needsAdjustmentCount: 1, invoicedAmount: 41250000, invoicedVat: 0, adjustedAmount: 878000,
    cqtRejectedCount: 0, cqtWaitingCount: 2, cqtUncheckedCount: 0, cancelledCount: 0 },
  coverage: { deliveredCount: 178, invoicedCount: 128, missingCount: 50, overdueCount: 3, overdueHours: 24 },
  logs: invoiceLogs,
};
// Tab "Kê khai thuế" (07/09): số liệu kỳ theo sàn + ngưỡng năm.
const declRow = (channelName, orderCount, gross) => ({
  channelName, orderCount, settledCount: Math.round(orderCount * 0.85), unsettledCount: Math.round(orderCount * 0.15),
  grossRevenue: gross, sellerVoucher: Math.round(gross * 0.04), refundedAmount: Math.round(gross * 0.02),
  taxableRevenue: Math.round(gross * 0.94), unsettledTaxableRevenue: Math.round(gross * 0.14),
  taxWithheldActual: Math.round(gross * 0.94 * 0.85 * 0.015), taxWithheldEstimated: Math.round(gross * 0.14 * 0.015),
});
const declRows = [declRow("SHOPEE", 1284, 386400000), declRow("TIKTOK", 312, 98600000), declRow("LAZADA", 118, 41200000)];
const declTotal = declRows.reduce((t, r) => {
  for (const k of Object.keys(r)) if (typeof r[k] === "number") t[k] = (t[k] || 0) + r[k];
  return t;
}, { channelName: "SHOPEE" });
const taxDeclaration = {
  period: { year: 2026, quarter: 3, key: "2026-Q3", label: "Quý 3/2026",
    deadline: { date: "2026-10-31", label: "31/10/2026", description: "Hạn nộp tờ khai quý 3/2026", daysLeft: 36 } },
  rows: declRows,
  total: { ...declTotal, withheldSplit: { vat: Math.round(declTotal.taxWithheldActual * 2 / 3), pit: Math.round(declTotal.taxWithheldActual / 3) } },
  annual: { year: 2026, taxableRevenueToDate: 1264000000, threshold: 3000000000,
    tier: { tier: 3, label: "Trên 1 tỷ đến 3 tỷ", obligation: "Kê khai theo phương pháp khoán / kê khai, sàn khấu trừ 1,5%" },
    percentOfThreshold: 42.1, truncated: false },
  truncated: false,
};

// ===== Hàng hóa: MỘT trạng thái cố định =====
// Các trang của tour đơn hàng / hóa đơn vẫn có chỗ gọi API kho (khung trang, bộ lọc) → giữ đúng
// dữ liệu chúng nhận trước giờ: đã kéo danh mục, 42 / 96 đã nối, chưa bật đồng bộ, chưa dùng vị trí.
const whCounts = { all: 96, linked: 42, unlinked: 54 };
const syncChannel = {
  id: "c1", channelName: "SHOPEE", shopName: "Sunny Closet", connected: true,
  stockSyncEnabled: false, stockSyncEnabledAt: null,
  linkedCount: 42, lastReconcileAt: null, lastReconcileMismatch: null,
};

const ONLY = process.argv[2]; // donhang | hoadon | undefined

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: 2,
    locale: "vi-VN",
    ignoreHTTPSErrors: true,
  });

  await ctx.route("**/api/**", (route) => {
    const req = route.request();
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = req.url();
    const json = (o) =>
      route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(o) });
    if (url.includes("/api/auth/me")) return json({ user, hasChannels: true });
    if (/\/api\/channels(\?|$)/.test(url)) return json(channels);
    if (url.includes("/api/notifications")) return json({ items: [], unread: 0 });
    if (url.includes("/api/subscription/me")) {
      return json({
        exempt: true, hasSubscription: false, plan: null, subscription: null,
        usage: { channels: 1, staff: 0, ordersThisMonth: 214 },
        orders: { limit: null, used: 214, ratio: null, state: "OK", graceDeadline: null },
        expiry: { expired: false, lockDeadline: null, locked: false },
        locked: false, lockedReason: null, upgradePlans: [], payment: null, pendingUpgradeRequest: null,
      });
    }
    // Hàng hóa (một trạng thái cố định — xem khối mock phía trên)
    if (url.includes("/api/inventory/sync-settings"))
      return json({
        channels: [syncChannel],
        enabledCount: 0, safetyStockDefault: 0, initialStockMode: "MAX",
        lowStockDefault: 0, updatedAt: null, pendingJobs: 0,
      });
    if (url.includes("/api/inventory/sync-alerts")) return json([]);
    if (url.includes("/api/inventory/sync-logs")) return json([]);
    if (url.includes("/api/inventory/sync-pending")) return json({ pending: 0 });
    if (url.includes("/channel-links")) return json([]);
    if (url.includes("/api/stock-locations")) return json({ items: [], enabled: false });
    if (url.includes("/api/products"))
      return json({
        items: products, total: products.length, page: 1, pageSize: 10,
        pageCount: 1, safetyStockDefault: 0, lowStockDefault: 0,
      });
    if (url.includes("/api/mappings"))
      return json({
        items: channelProducts, total: whCounts.all, page: 1, pageSize: 20,
        pageCount: 5, counts: whCounts,
      });
    // Đơn hàng
    if (url.includes("/api/orders")) return json(orderList);
    // Giá vốn
    if (url.includes("/api/finance/sku-products")) return json(skuProducts);
    // Hóa đơn
    if (url.includes("/api/invoice-config/templates")) return json({ templates: invTemplates, source: "meinvoice" });
    if (url.includes("/api/invoice-config/test-meinvoice"))
      return json({ ok: true, message: "Kết nối meInvoice OK — tài khoản hợp lệ." });
    if (url.includes("/api/invoice-config")) return json({ config: invoiceConfig, channelKeys: [] });
    if (url.includes("/api/tax/invoice-queue")) return json(invoiceQueue);
    if (url.includes("/api/tax/report")) return json(taxReport);
    if (url.includes("/api/tax/declaration")) return json(taxDeclaration);
    if (url.includes("/api/tax/invoices/register")) return json({ rows: [], truncated: false });
    return json({});
  });

  // Ẩn nút "N" của Next dev (nextjs-portal) kẻo lọt vào góc ảnh tour.
  await ctx.addInitScript(() => {
    const st = document.createElement("style");
    st.textContent = "nextjs-portal{display:none!important}";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(st));
  });
  await ctx.addInitScript(([u]) => {
    localStorage.setItem("hubsell_token", "demo-token");
    localStorage.setItem("hubsell_user", JSON.stringify(u));
  }, [user]);

  const page = await ctx.newPage();

  const r = (v) => Math.round(v * 100) / 100;
  const pct = async (locator) => {
    const b = await locator.boundingBox();
    if (!b) throw new Error("Không lấy được boundingBox");
    return {
      x: r(((b.x + b.width / 2) / VIEW.width) * 100),
      y: r(((b.y + b.height / 2) / VIEW.height) * 100),
      w: r((b.width / VIEW.width) * 100),
      h: r((b.height / VIEW.height) * 100),
    };
  };
  // Gộp bbox 2 locator thành một khung (vd 2 mục menu liền nhau)
  const pctUnion = async (l1, l2) => {
    const a = await l1.boundingBox();
    const b = await l2.boundingBox();
    if (!a || !b) throw new Error("Không lấy được boundingBox (union)");
    const x1 = Math.min(a.x, b.x), y1 = Math.min(a.y, b.y);
    const x2 = Math.max(a.x + a.width, b.x + b.width);
    const y2 = Math.max(a.y + a.height, b.y + b.height);
    return {
      x: r(((x1 + x2) / 2 / VIEW.width) * 100),
      y: r(((y1 + y2) / 2 / VIEW.height) * 100),
      w: r(((x2 - x1) / VIEW.width) * 100),
      h: r(((y2 - y1) / VIEW.height) * 100),
    };
  };
  const targets = { donhang: {}, hoadon: {} };

  // ================= TOUR ĐƠN HÀNG =================
  if (!ONLY || ONLY === "donhang") {
  // Ảnh 1: trang Đơn hàng
  await page.goto("http://localhost:3000/orders", { waitUntil: "domcontentloaded" });
  await page.getByText("2508250SNKXR7T").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  targets.donhang.navOrders = await pct(page.getByRole("link", { name: "Đơn hàng" }));
  targets.donhang.ordersTable = await pct(page.locator("table").first());
  targets.donhang.statusTabs = await pct(page.getByRole("tablist", { name: "Lọc theo trạng thái đơn hàng" }));
  targets.donhang.tabCancelled = await pct(page.getByRole("tab", { name: /^Đơn hủy/ }));
  await page.screenshot({ path: path.join(OUT, "dh-orders.png") });

  // Ảnh 1b: tick 2 đơn Chờ xử lý → thanh xử lý hàng loạt (Chuẩn bị hàng / In phiếu)
  const rowCheck = (i) => page.locator("table tbody tr").nth(i).locator("[role=checkbox], input[type=checkbox]").first();
  await rowCheck(0).click();
  await rowCheck(1).click();
  const bulkPrepare = page.getByRole("button", { name: /^Chuẩn bị hàng \(/ });
  await bulkPrepare.waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  targets.donhang.bulkPrepare = await pct(bulkPrepare);
  targets.donhang.bulkPrint = await pct(page.getByRole("button", { name: /^In phiếu \(/ }));
  targets.donhang.bulkBar = await pct(bulkPrepare.locator("xpath=ancestor::div[contains(@class,'fixed') or contains(@class,'sticky')][1]"));
  // Tick ô làm trang cuộn xuống — kéo về đầu để dải tab còn trong ảnh (thanh hàng loạt cố định đáy).
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, "dh-orders-bulk.png") });

  // Ảnh 2: trang Kênh bán — nút Đồng bộ đơn / Đồng bộ đối soát
  await page.goto("http://localhost:3000/channels", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Đồng bộ đơn", exact: true }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  targets.donhang.btnSyncOrders = await pct(page.getByRole("button", { name: "Đồng bộ đơn", exact: true }));
  targets.donhang.btnSyncSettle = await pct(page.getByRole("button", { name: "Đồng bộ đối soát" }));
  await page.screenshot({ path: path.join(OUT, "dh-channels.png") });

  // Ảnh 3: Cấu hình Giá vốn (sidebar nhóm Tài chính đang mở)
  await page.goto("http://localhost:3000/finance/cost-prices", { waitUntil: "domcontentloaded" });
  await page.getByText("BLT002-CAFE14").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  targets.donhang.navCostPrices = await pct(page.getByRole("link", { name: "Cấu hình Giá vốn" }));
  targets.donhang.costInput = await pct(page.locator("table input").first());
  targets.donhang.navReports = await pctUnion(
    page.getByRole("link", { name: "Báo cáo dòng tiền" }),
    page.getByRole("link", { name: "Lãi/Lỗ Thực Hiện" })
  );
  await page.screenshot({ path: path.join(OUT, "dh-costs.png") });
  }

  // ================= TOUR HÓA ĐƠN =================
  if (!ONLY || ONLY === "hoadon") {
  // Ảnh 1: tab Cấu hình kết nối (form đã điền)
  await page.goto("http://localhost:3000/invoicing/connect", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Cấu hình kết nối" }).waitFor({ timeout: 30000 });
  await page.getByText("2508190SNKXR7T").waitFor();
  await page.waitForTimeout(1200);
  // Ảnh 1a: ĐẦU TRANG tab Xuất hóa đơn — dải tab + khối thời điểm xuất / Tự động phát hành
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  targets.hoadon.tabConfig = await pct(page.getByRole("tab", { name: "Cấu hình kết nối" }));
  targets.hoadon.switchAutoIssue = await pct(page.getByText("Tự động phát hành").first());
  targets.hoadon.whenBlock = await pct(page.getByText("Xuất hóa đơn vào lúc nào?").first());
  await page.screenshot({ path: path.join(OUT, "hd-issue-top.png") });
  // Ảnh 1b: tick 3 đơn đã đối soát → thanh "Xuất 3 hóa đơn" (trang tự cuộn tới bảng)
  for (const code of ["2508190SNKXR7T", "2508200QWE2MHA", "2508210P1L9KDD"]) {
    await page.getByRole("checkbox", { name: `Chọn đơn ${code}` }).check();
  }
  const issueBtn = page.getByRole("button", { name: /Xuất 3 hóa đơn/ });
  await issueBtn.waitFor();
  await page.waitForTimeout(400);
  targets.hoadon.btnIssue = await pct(issueBtn);
  targets.hoadon.queueChips = await pct(page.getByRole("tab", { name: /^Đã đối soát/ }));
  await page.screenshot({ path: path.join(OUT, "hd-issue.png") });

  // Ảnh 2: tab Cấu hình kết nối
  await page.getByRole("tab", { name: "Cấu hình kết nối" }).click();
  const legalBlock = page.getByText("1 · Thông tin Pháp nhân / Hộ kinh doanh");
  await legalBlock.waitFor();
  await page.waitForTimeout(600);
  targets.hoadon.blockLegal = await pct(legalBlock);
  targets.hoadon.btnTest = await pct(page.getByRole("button", { name: "Test" }));
  await page.screenshot({ path: path.join(OUT, "hd-config.png") });

  // Ảnh 3: sau Test — cuộn tới cuối form (ký hiệu + thuế suất + Lưu cấu hình)
  await page.getByRole("button", { name: "Test" }).click();
  await page.getByText("Đã kết nối").waitFor();
  await page.waitForTimeout(4800); // đợi toast tự tắt cho ảnh sạch
  await page.getByRole("button", { name: "Lưu cấu hình" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  targets.hoadon.btnSave = await pct(page.getByRole("button", { name: "Lưu cấu hình" }));
  await page.screenshot({ path: path.join(OUT, "hd-config-bottom.png") });

  // Ảnh 4: Lịch sử & Báo cáo thuế — nút Tải PDF
  await page.goto("http://localhost:3000/invoicing/history", { waitUntil: "domcontentloaded" });
  // Trang Lịch sử & Báo cáo thuế (19/09): tab mặc định "Kê khai thuế", hóa đơn ở tab "Lịch sử hóa đơn"
  const tabInvoices = page.getByRole("tab", { name: /^Lịch sử hóa đơn/ });
  await tabInvoices.waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  targets.hoadon.tabDeclaration = await pct(page.getByRole("tab", { name: /^Kê khai thuế/ }));
  targets.hoadon.tabInvoices = await pct(tabInvoices);
  await page.screenshot({ path: path.join(OUT, "hd-declaration.png") });
  await tabInvoices.click();
  await page.getByText("00000131").waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  targets.hoadon.coverageBox = await pct(page.getByText("Đối chiếu kỳ").first().locator("xpath=ancestor::div[contains(@class,'rounded')][1]"));
  await page.screenshot({ path: path.join(OUT, "hd-history.png") });
  // Ảnh 5b: cuộn tới bảng nhật ký — nút Tải nằm mép phải bảng rộng (cuộn ngang)
  const dl = page.getByRole("button", { name: "Tải", exact: true }).first();
  await dl.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  targets.hoadon.btnDownload = await pct(dl);
  targets.hoadon.logTable = await pct(page.locator("table").last());
  await page.screenshot({ path: path.join(OUT, "hd-history-table.png") });
  }

  await browser.close();
  console.log("DONE: anh da luu vao", OUT);
  console.log("TOA DO MUC TIEU (% viewport) — dan vao lib/guide-tours.ts:");
  console.log(JSON.stringify(targets, null, 2));
})().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
