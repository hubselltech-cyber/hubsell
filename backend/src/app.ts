import { installAsyncErrorNet } from "./lib/express-async-net";
import { notePoolTimeout } from "./lib/request-scoreboard";
import { SERVER_BUSY_CODE, trackInFlight } from "./lib/request-ledger";
import { DbBudgetBusyError } from "./lib/db-budget";
import express from "express";
import cors from "cors";
import compression from "compression";

import { Role } from "@prisma/client";
import {
  requireAuth,
  requireChannel,
  requirePermission,
  requirePlatformPermission,
  requireRole,
} from "./middleware/auth";
import { packVideoGateway } from "./middleware/pack-session";
import { createSurfaceGuard } from "./middleware/app-surface";
import { createProductGate, createProductValve } from "./middleware/product-gate";
import adminRouter from "./routes/admin";
import authRouter from "./routes/auth";
import analyticsRouter from "./routes/analytics";
import expensesRouter from "./routes/expenses";
import dashboardRouter from "./routes/dashboard";
import productsRouter from "./routes/products";
import ordersRouter from "./routes/orders";
import packingRouter from "./routes/packing";
import labelTemplateRouter from "./routes/label-template";
import packVideosRouter from "./routes/pack-videos";
import warehouseRouter from "./routes/warehouse";
import posRouter from "./routes/pos";
import debtsRouter from "./routes/debts";
import { supplierDebtGate } from "./lib/supplier-debt-gate";
import channelsRouter from "./routes/channels";
import inventoryRouter from "./routes/inventory";
import stockLocationsRouter from "./routes/stock-locations";
import stocktakesRouter from "./routes/stocktakes";
import mappingsRouter from "./routes/mappings";
import webhooksRouter from "./routes/webhooks";
import publicRouter from "./routes/public";
import staffRouter from "./routes/staff";
import financeRouter from "./routes/finance";
import commandCenterRouter from "./routes/command-center";
import invoiceConfigRouter from "./routes/invoice-config";
import taxRouter from "./routes/tax";
import testMisaSandboxRouter from "./routes/test-misa-sandbox";
import operationsRouter from "./routes/operations";
import listingCopyRouter from "./routes/listing-copy";
import flashSaleRouter from "./routes/flash-sale";
import { LOCAL_UPLOAD_DIR, LOCAL_UPLOAD_ENABLED } from "./services/listing-copy/images";
import kocRouter from "./routes/koc";
import referralRouter from "./routes/referral";
import adsRouter from "./routes/ads";
import { hubsellAdsCallbackRouter, hubsellAdsRouter } from "./routes/hubsell-ads";
import { tiktokAdsPublicRouter, tiktokAdsRouter } from "./routes/tiktok-ads";
import { adsTiktokRouter } from "./routes/ads-tiktok";
import assistantRouter from "./routes/assistant";
import subscriptionRouter from "./routes/subscription";
import supportRouter from "./routes/support";
import { requirePlanUnlocked } from "./services/plan-enforcement";
import { notificationsRouter, notificationStream } from "./services/notifications";

// ============================================================
// CORS — ALLOWLIST thay cho mở toang (beta multi-user).
//
// Chỉ nhận request trình duyệt từ frontend chính thức + môi trường dev local.
// Thêm origin (vd URL preview Vercel của một PR) bằng env CORS_ORIGINS, phân
// tách dấu phẩy — KHÔNG mở khoá *.vercel.app vì bất kỳ ai cũng host được app
// lạ dưới domain đó.
//
// Request KHÔNG có header Origin (webhook sàn gọi server-to-server, curl,
// health-check của Render) vẫn đi qua: CORS là hàng rào của TRÌNH DUYỆT, các
// luồng máy-gọi-máy được bảo vệ bằng chữ ký webhook / JWT riêng.
// ============================================================
function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>([
    "https://hubsell.tech",
    "https://www.hubsell.tech",
    // Tên miền .vn (đăng ký 09/2026, chạy song song .tech cho tới khi chuyển hẳn
    // sau ISV Shopee). Chưa kích hoạt DNS thì origin này chỉ nằm chờ, vô hại.
    "https://hubsell.vn",
    "https://www.hubsell.vn",
    "https://app.hubsell.vn",
    "http://localhost:3000",
    "https://localhost:3000",
  ]);
  if (process.env.APP_FRONTEND_URL) origins.add(process.env.APP_FRONTEND_URL);
  for (const o of (process.env.CORS_ORIGINS ?? "").split(",")) {
    const trimmed = o.trim().replace(/\/$/, "");
    if (trimmed) origins.add(trimmed);
  }
  return origins;
}

/** Host chạy dev tại máy — không phát HSTS cho các host này (xem chú thích trong createApp). */
export function isLocalHost(hostname: string | undefined): boolean {
  const h = (hostname ?? "").toLowerCase();
  // Không rõ host (request thiếu Host) → coi như dev, không phát HSTS cho an toàn.
  return (
    h === "" || h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost")
  );
}

/** Middleware nén phản hồi dùng chung (export để test riêng bộ lọc SSE). */
export function responseCompression() {
  return compression({
    filter: (req, res) => {
      const contentType = String(res.getHeader("Content-Type") ?? "");
      if (contentType.startsWith("text/event-stream")) return false;
      return compression.filter(req, res);
    },
  });
}

export function createApp() {
  // Lưới bắt lỗi bất đồng bộ (lát S4): phải gắn TRƯỚC khi đăng ký bất kỳ đường dẫn nào.
  installAsyncErrorNet();
  const app = express();

  // ============================================================
  // HEADER BẢO MẬT HTTP (hồ sơ ISV Shopee: URL live phải TLS ≥1.2 + xếp hạng
  // bảo mật "A"). Frontend trên Vercel đã tự phát HSTS; backend Render thì
  // chưa — SSL Labs 10/09/2026 chấm A (thiếu HSTS thì không lên A+) và lộ
  // "X-Powered-By: Express". Không kéo thêm helmet chỉ vì 4 header.
  //
  // HSTS CHỈ phát khi host không phải localhost: HSTS ghi nhớ theo HOST, bỏ qua
  // cổng — backend https://localhost:4000 mà phát HSTS thì trình duyệt ép cả
  // http://localhost:3000 (frontend dev) lên https → vỡ môi trường dev.
  // ============================================================
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (!isLocalHost(req.hostname)) {
      res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    }
    next();
  });

  const allowedOrigins = buildAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        // Origin lạ: trả false (không set header CORS) chứ KHÔNG ném lỗi —
        // ném lỗi sẽ rơi vào error-handler thành 500 gây nhiễu log.
        callback(null, !origin || allowedOrigins.has(origin));
      },
      // Header tóm tắt in vận đơn (đơn nào thiếu phiếu) phải lộ ra cho frontend
      // đọc — mặc định CORS chỉ cho đọc vài header chuẩn.
      // Retry-After: màn quay video đọc số giây máy chủ bảo chờ khi nhận 429 / 503 (M2.6).
      exposedHeaders: ["X-Hubsell-Labels", "X-Hubsell-Saved-Label", "Content-Disposition", "Retry-After"],
    })
  );
  // NÉN GZIP/BROTLI mọi phản hồi (JSON dashboard/tài chính nặng vài trăm KB; Render
  // workspace Hobby chỉ kèm 5 GB băng thông/tháng, 20/09/2026 vượt trần). Trừ
  // luồng SSE của chuông thông báo: nén sẽ đệm sự kiện, client không nhận ": ping".
  app.use(responseCompression());
  // Giữ lại THÂN REQUEST THÔ (req.rawBody) khi parse JSON — webhook TikTok phải
  // ký/kiểm chữ ký trên đúng nguyên văn body, serialize lại là sai chữ ký.
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  // Sổ request đang chạy (lib/request-ledger.ts): memory-watch in sổ này khi RSS
  // sát trần container → biết route nào đang chạy lúc web sắp chết (03/11/2026).
  app.use(trackInFlight);

  // Kiểm tra sức khỏe máy chủ (công khai). version = SHA commit đang chạy
  // (Render tự đặt RENDER_GIT_COMMIT) — để xác minh deploy đã lên code mới.
  // Mặt tiền của tiến trình (lát S8): APP_SURFACE=packing thì chỉ phục vụ đường của Hubsell Packing + phần lõi. Mặc định
  // (trống) phục vụ mọi đường như trước. Đặt sau CORS để câu 404 của nó vẫn đọc được từ trình duyệt.
  app.use(createSurfaceGuard());

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "hubsell-backend",
      version: process.env.RENDER_GIT_COMMIT ?? "dev",
    });
  });

  // Callback OAuth của app Hubsell Ads (công khai, Shopee redirect về) — mount
  // TRƯỚC /api/auth để không lẫn với các callback trong authRouter.
  app.use("/api/auth/hubsell-ads", hubsellAdsCallbackRouter);
  // TikTok Ads — trang FE /ads/tiktok/callback gọi vào sau khi TikTok trả auth_code
  // (công khai: người ủy quyền có thể là người chạy quảng cáo thuê, danh tính ở state đã ký).
  app.use("/api/auth/tiktok-ads", tiktokAdsPublicRouter);

  // Đăng nhập / đăng ký (công khai)
  app.use("/api/auth", authRouter);

  // Webhook từ sàn (công khai — xác thực bằng CHỮ KÝ trên body, không dùng JWT).
  // Mount cả 2 dạng: /api/webhooks (TikTok đã đăng ký từ trước) và /api/webhook
  // (số ít — URL đăng ký Push Shopee: http://hubsell.tech/api/webhook/shopee).
  app.use("/api/webhooks", webhooksRouter);
  app.use("/api/webhook", webhooksRouter);
  // Dạng /v1 — URL đăng ký với MISA meInvoice: /v1/webhooks/misa-meinvoice.
  app.use("/v1/webhooks", webhooksRouter);

  // Form public từ landing hubsell.tech (lead "Đăng ký tư vấn") — tự phòng thủ
  // bằng rate-limit + honeypot bên trong, không JWT.
  app.use("/api/public", publicRouter);

  // ============================================================
  // PHÂN QUYỀN 3 LỚP (mô hình cây phân quyền 10/08)
  //
  // Lớp 1 — QUYỀN TÍNH NĂNG quyết định vào được nhóm API nào (chặn ngay tại
  //   đây bằng requirePermission): ADMIN toàn quyền; nhân viên phải có khóa
  //   quyền tương ứng trong User.permissions (cây lá ở permission-registry.ts).
  //   Nhiều khóa = CÓ MỘT là qua (vd /api/finance mở cho cả người chỉ được
  //   "Đối soát phí ship" — route lẻ bên trong router tự siết đúng lá).
  //
  // Lớp 2 — PHẠM VI GIAN HÀNG quyết định thấy bao nhiêu dữ liệu trong API đó.
  //   Nạp ở requireAuth (req.allowedChannelIds), áp bởi channelScope() ở từng
  //   truy vấn. Nhân viên bó theo gian được phân công; ADMIN thấy hết.
  //
  // Lớp 3 — Chỉ số nhạy cảm (giá vốn, lợi nhuận, chi phí) lọc thêm ngay trong
  //   controller bằng canSeeFinancials(req): "tick gì thấy nấy" — nhân viên có
  //   quyền finance.* mới nhận các trường này.
  //
  // requireChannel = Onboarding guard: shop chưa có gian nào → 409 NO_CHANNEL.
  // Các khu VĨNH VIỄN CHỈ CHỦ SHOP (staff/mappings/channels/referral/…) vẫn gác
  // adminOnly — cố tình không nằm trong cây phân quyền.
  // ============================================================
  const adminOnly = requireRole(Role.ADMIN);

  // GĐ2 CƯỠNG CHẾ TRẦN (22/08): requirePlanUnlocked khóa TẦNG GIÁ TRỊ GIA TĂNG
  // (tài chính/thuế/trợ lý/quảng cáo/KOC) khi vượt ân hạn trần đơn hoặc gói hết
  // hạn quá ân hạn. Nhóm SỐNG CÒN (dashboard/analytics/đơn/kho/kênh/nhân viên/
  // referral) CỐ TÌNH không gắn — đơn + tồn kho vẫn đồng bộ khi vượt trần đơn
  // (hết gói quá ân hạn thì gian NGỦ ĐÔNG — services/plan-hibernation.ts, 15/10),
  // và /api/referral phải luôn mở vì đó là đường thanh toán bằng Ví để tự cứu.
  app.use("/api/dashboard", requireAuth, requirePermission("dashboard"), requireChannel, dashboardRouter);
  // /api/analytics phục vụ biểu đồ trang Tổng quan → đi cùng quyền dashboard.
  app.use("/api/analytics", requireAuth, requirePermission("dashboard"), requireChannel, analyticsRouter);
  app.use("/api/expenses", requireAuth, requirePermission("finance.expenses"), requirePlanUnlocked, requireChannel, expensesRouter);
  // Router finance chứa cả 2 route mà trang Kho/Vận hành cần (shipping-discrepancies,
  // orders-analysis) → cửa mount mở cho 3 nhóm quyền, từng route bên trong siết đúng lá.
  app.use(
    "/api/finance",
    requireAuth,
    requirePermission("finance", "warehouse.shipping-alerts", "operations.loss-orders"),
    requirePlanUnlocked,
    requireChannel,
    financeRouter
  );
  app.use("/api/products", requireAuth, requirePermission("warehouse.products", "orders"), requireChannel, productsRouter);
  // Đóng gói & bàn giao (01/11/2026) — mount TRƯỚC /api/orders vì router đơn có /:id.
  app.use("/api/orders/packing", requireAuth, requirePermission("orders"), requireChannel, packingRouter);
  // Tùy chỉnh phiếu in (19/11/2026) — cũng mount TRƯỚC /api/orders; không lọc theo gian nên không cần requireChannel.
  app.use("/api/orders/label-template", requireAuth, requirePermission("orders"), labelTemplateRouter);
  app.use("/api/orders", requireAuth, requirePermission("orders"), requireChannel, ordersRouter);
  // Video đóng hàng (16/11/2026, docs/VIDEO-DONG-HANG-THIET-KE.md) — cổng requirePackVideo chặn CẢ NHÓM:
  // bản thí điểm chỉ một tài khoản mở, mọi tài khoản khác nhận 403 FEATURE_LOCKED.
  // 26/11/2026 (M2.1): cửa hai lối — đường nóng của màn quay có vé phiên quay thì không đọc database để xác thực;
  // còn lại vẫn requireAuth → requirePackVideo (middleware/pack-session.ts).
  // Cổng sản phẩm (lát S2 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): đứng SAU bước xác thực (đã biết chủ shop),
  // TRƯỚC router — Packing vượt ngân sách thì chính nó chờ / nhận "bận". Tắt mặc định (PACKING_GATE_MODE).
  // Van tổng (lát S5) đứng TRƯỚC bước xác thực: lượt bị chặn không chạm database. Đổi bằng bảng platform_switches.
  app.use("/api/pack-videos", createProductValve("packing"), packVideoGateway, createProductGate("packing"), packVideosRouter);
  // 03/12/2026: màn Công nợ (lá finance.debts) đọc + trả nợ NHÀ CUNG CẤP bằng chính các đường sẵn có của kho —
  // supplierDebtGate chỉ mở thêm đúng các đường đó cho người có lá finance.debts, mọi đường kho khác giữ nguyên cổng.
  app.use(
    "/api/inventory",
    requireAuth,
    supplierDebtGate(requirePermission("warehouse.products", "orders"), requirePermission("warehouse.products", "orders", "finance.debts")),
    requireChannel,
    inventoryRouter
  );
  // Vị trí chứa hàng (đợt B 24/09) — cùng quyền với Hàng hóa.
  app.use("/api/stock-locations", requireAuth, requirePermission("warehouse.products", "orders"), requireChannel, stockLocationsRouter);
  // Kiem ke theo phien (kho chuan quoc te lat 5, 20/11/2026) - cung quyen voi cac route kho.
  app.use("/api/stocktakes", requireAuth, requirePermission("warehouse.products", "orders"), requireChannel, stocktakesRouter);
  app.use("/api/warehouse", requireAuth, requirePermission("warehouse.returns"), requireChannel, warehouseRouter);
  // Bán tại quầy (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md). CỐ Ý không có requireChannel: shop chưa nối
  // sàn nào vẫn bán tại quầy được. Lá quyền warehouse.pos là cổng vào gian "Cửa hàng" (không lọc theo gian của nhân viên).
  app.use("/api/pos", requireAuth, requirePermission("warehouse.pos"), posRouter);
  // Công nợ khách hàng (lát 2). Không requireChannel / requirePlanUnlocked — đi cùng Bán tại quầy (mọi gói, shop chưa nối sàn).
  app.use("/api/debts", requireAuth, requirePermission("finance.debts"), debtsRouter);
  app.use("/api/mappings", requireAuth, adminOnly, requireChannel, mappingsRouter);

  // QUẢN TRỊ NỀN TẢNG — chủ nền tảng (cờ isPlatformAdmin) và NHÂN VIÊN ĐIỀU
  // HÀNH HUBSELL do chủ nền tảng tạo (cây quyền hq.* riêng — xem
  // platform-permission-registry.ts). Cửa mount = có lá hq.* bất kỳ; từng
  // route trong admin.ts tự siết đúng lá. Không gác requireChannel: số liệu
  // toàn hệ thống không phụ thuộc shop của người xem có gian hay không.
  app.use("/api/admin", requireAuth, requirePlatformPermission("hq"), adminRouter);

  // Quản lý nhân viên + phân quyền gian hàng — chỉ Admin
  app.use("/api/staff", requireAuth, adminOnly, staffRouter);
  // Yêu cầu hỗ trợ: mọi tài khoản đã đăng nhập (chủ + nhân viên), không cần
  // gian hàng hay gói — khách bí ngay lúc chưa nối gian cũng phải gửi được.
  app.use("/api/support-requests", requireAuth, supportRouter);

  // Trung tâm điều hành — khối demo trên Dashboard, chỉ Admin thấy nên gác adminOnly.
  // KHÔNG gác requireChannel: trạng thái (đã xử lý/chat/nhật ký) không phụ thuộc kênh.
  app.use("/api/command-center", requireAuth, adminOnly, commandCenterRouter);

  // Cấu hình Hóa đơn điện tử & Chữ ký số (Multi-Vendor) — khóa "invoicing"
  // (nguyên khối cùng /api/tax: cấp Hóa đơn & Thuế là cấp trọn gói).
  // 24/08 tối: MỞ THƯƠNG MẠI — gỡ requireTaxPilot (thí điểm 23-24/08); chặn
  // MST sandbox với khách thường vẫn nằm ở routes/tax.ts (sandboxTaxCodeBlocked).
  app.use("/api/invoice-config", requireAuth, requirePermission("invoicing"), requirePlanUnlocked, invoiceConfigRouter);

  // Test sandbox MISA (Hóa đơn đầu vào + eSign) — chỉ Admin; trên production
  // router tự chặn 503 trừ khi bật MISA_SANDBOX_TEST_ENABLED=1 (xem file route).
  app.use("/api/test/misa-sandbox", requireAuth, adminOnly, testMisaSandboxRouter);

  // Hóa đơn & Thuế: cấu hình Thuế bổ sung + Báo cáo thuế + PHÁT HÀNH hóa đơn
  // — khóa "invoicing". Không gác requireChannel (giống invoice-config) để
  // trang cấu hình thuế vẫn mở được khi shop chưa nối gian nào.
  // 24/08 tối: MỞ THƯƠNG MẠI — gỡ requireTaxPilot (thí điểm 23-24/08).
  app.use("/api/tax", requireAuth, requirePermission("invoicing"), requirePlanUnlocked, taxRouter);

  // Trợ lý vận hành (CSKH đa kênh): chat + đánh giá + ngữ cảnh sản phẩm.
  // Cửa mount = có BẤT KỲ lá operations.* nào; route chat/reviews bên trong
  // router tự siết đúng lá của mình.
  app.use("/api/operations", requireAuth, requirePermission("operations"), requirePlanUnlocked, requireChannel, operationsRouter);

  // Sao chép sản phẩm lên nhiều gian 3 sàn (29/10/2026, docs/SAO-CHEP-SAN-PHAM.md); đường
  // dẫn không chứa ad/ads để bộ lọc chặn quảng cáo không cắt. Dò thử adapter trên một gian:
  // scripts/probe-listing-adapter.ts. Ảnh sản phẩm "Tạo mới" khi local CHƯA cấu hình
  // Supabase Storage (không bao giờ ở production).
  if (LOCAL_UPLOAD_ENABLED) app.use("/local-uploads", express.static(LOCAL_UPLOAD_DIR, { maxAge: "1h" }));
  app.use(
    "/api/sao-chep-san-pham",
    requireAuth,
    requirePermission("operations.copy-listing"),
    requirePlanUnlocked,
    requireChannel,
    listingCopyRouter
  );

  // Tạo flash sale tự động (23/12/2026, docs/FLASH-SALE-TU-DONG.md) — mục con của Trợ lý vận hành.
  app.use(
    "/api/flash-sale",
    requireAuth,
    requirePermission("operations.flash-sale"),
    requirePlanUnlocked,
    requireChannel,
    flashSaleRouter
  );

  // Mạng lưới KOC & Affiliate: đọc dữ liệu affiliate THẬT từ đối soát sàn
  // (Order.affiliateFee). Mục nguyên khối trong cây phân quyền — khóa "koc".
  app.use("/api/koc", requireAuth, requirePermission("koc"), requirePlanUnlocked, requireChannel, kocRouter);

  // Trợ lý quảng cáo: cửa mount = có lá ads.* bất kỳ; nhánh /shopee bên trong
  // router siết đúng lá từng sàn (Shopee/Lazada ở đây; TikTok có router riêng).
  //
  // ĐƯỜNG DẪN LÀ /api/quang-cao, KHÔNG PHẢI /api/ads (25/09): EasyList có luật
  // "||onrender.com/api/ads/" nên mọi trình chặn quảng cáo (uBlock, AdBlock,
  // AdGuard, Cốc Cốc, Brave) hủy request ngay tại máy khách → trang Quảng cáo
  // báo "Failed to fetch" + "Chưa có gian nào được kết nối" dù server bình
  // thường. Slug tiếng Việt không khớp luật nào trong EasyList/EasyPrivacy
  // (đã grep 138k dòng). Mount /api/ads giữ lại làm alias cho tab cũ / bản
  // mobile chưa cập nhật; gỡ sau khi app mobile lên store bản mới.
  // Quảng cáo TikTok (GMV Max — TikTok Marketing API): router riêng, mount TRƯỚC router chung.
  const adsTiktokChain = [requireAuth, requirePermission("ads.tiktok"), requirePlanUnlocked, requireChannel, adsTiktokRouter] as const;
  const adsChain = [requireAuth, requirePermission("ads"), requirePlanUnlocked, requireChannel, adsRouter] as const;
  app.use("/api/quang-cao/tiktok", ...adsTiktokChain);
  app.use("/api/quang-cao", ...adsChain);
  app.use("/api/ads/tiktok", ...adsTiktokChain); // alias cũ — bị adblock chặn
  app.use("/api/ads", ...adsChain); // alias cũ — bị adblock chặn

  // Hubsell Ads — ủy quyền app Ads Service riêng cho gian Shopee (chỉ chủ shop;
  // nghiệp vụ ở integrations/hubsell-ads/). Chưa đặt env HUBSELL_ADS_* thì
  // Trợ lý quảng cáo vẫn chạy bằng app chính, các route này chỉ báo chưa cấu hình.
  app.use("/api/hubsell-ads", requireAuth, adminOnly, hubsellAdsRouter);

  // TikTok Ads — ủy quyền tài khoản quảng cáo TikTok Marketing API (GMV Max) cho
  // gian TikTok đã nối app chính. Chưa đặt env TIKTOK_ADS_* thì chỉ báo chưa cấu hình.
  app.use("/api/tiktok-ads", requireAuth, adminOnly, tiktokAdsRouter);

  // Affiliate Tiếp Thị & Ví Hubsell — referral của CHÍNH nền tảng (khác /api/koc).
  // Chỉ chủ shop; KHÔNG gác requireChannel: chưa kết nối gian vẫn giới thiệu được.
  app.use("/api/referral", requireAuth, adminOnly, referralRouter);

  // Kênh bán: xem danh sách cho mọi người đã đăng nhập (KHÔNG gác requireChannel để
  // onboarding còn kết nối được), kết nối/ngắt/danh mục sàn thì chỉ Admin (gác trong router).
  app.use("/api/channels", requireAuth, channelsRouter);

  // Chuông thông báo (Tầng 3): stream SSE đứng TRƯỚC router và KHÔNG qua
  // requireAuth — EventSource không gắn được header Authorization, token đi
  // qua query và được verify bên trong. Stream vẫn chỉ chủ shop; các đường REST mở
  // cho nhân viên theo quyền + gian được giao từ 23/11/2026 (tự gác trong router:
  // services/notifications.ts readScopeOf + requireAdmin cho cài đặt / gửi thử).
  app.get("/api/notifications/stream", notificationStream);
  app.use("/api/notifications", requireAuth, notificationsRouter);

  // Trợ lý Hubsell (bong bóng chat hỏi số liệu vận hành — tầng luật): câu trả
  // lời chạm đủ mảng tài chính nên GĐ1 chỉ CHỦ SHOP, như chuông thông báo.
  // KHÔNG gác requireChannel: shop chưa nối gian vẫn chat được (số về 0).
  app.use("/api/assistant", requireAuth, adminOnly, requirePlanUnlocked, assistantRouter);

  // Gói của tôi (phía khách) — mở cho MỌI vai trò đã đăng nhập: nhân viên cũng
  // cần biết trạng thái gói của chủ shop để màn khóa giải thích được vì sao.
  app.use("/api/subscription", requireAuth, subscriptionRouter);

  // Xử lý route không tồn tại
  app.use((_req, res) => {
    res.status(404).json({ error: "Không tìm thấy đường dẫn (route)" });
  });

  // Xử lý lỗi tập trung
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      notePoolTimeout(err, Date.now(), req.originalUrl || req.url);
      // Ngân sách kết nối theo shop (lib/db-budget.ts): câu của CHÍNH shop này chờ quá hạn vì shop đang chạy quá nhiều
      // câu cùng lúc → báo bận như cổng theo shop (web tự thử lại theo Retry-After), không phải lỗi máy chủ.
      if (err instanceof DbBudgetBusyError) {
        if (res.headersSent) return;
        res.setHeader("Retry-After", "5");
        res.status(503).json({ error: "Tài khoản đang tải nhiều dữ liệu cùng lúc. Vui lòng thử lại sau ít giây.", code: SERVER_BUSY_CODE });
        return;
      }
      console.error("[Lỗi API]", err);
      // Handler đã trả lời rồi mới lỗi (lưới lib/express-async-net.ts đưa về đây): không trả lời lần hai.
      if (res.headersSent) return;
      res.status(500).json({ error: "Lỗi máy chủ nội bộ" });
    }
  );

  return app;
}
