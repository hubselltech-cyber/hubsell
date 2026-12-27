import { Router } from "express";
import {
  ConsultLeadStatus,
  SupportRequestStatus,
  LedgerDirection,
  LedgerInvoiceStatus,
  LedgerSource,
  PlatformCareStatus,
  PlatformCareStatusSource,
  Prisma,
  WebhookJobStatus,
} from "@prisma/client";
import { parseLedgerPeriod } from "../lib/ledger-period";
import {
  APPLE_RECEIVABLE_WHERE,
  APPLE_SALE_SQL_NOT,
  estimateApplePayout,
  groupApplePayouts,
  isAppleReceivable,
  isAppleSale,
  ledgerCashTotals,
} from "../services/apple-receivable";
import {
  AppleSettlementError,
  cancelAppleSettlement,
  computeSettlement,
  createAppleSettlement,
  listAppleReceivables,
} from "../services/apple-settlement";
import { prisma } from "../lib/prisma";
import { StaleCache } from "../lib/stale-cache";
import { countOwnersWithOrders, ownersActiveByMonth } from "../services/investor-activity";
import { inSequence } from "../lib/in-sequence";
import { countAllOrders } from "../lib/approx-row-count";
import { countChannelsByOwner, countStaffAndProductsByOwner } from "../lib/relation-count";
import {
  requirePlatformAdmin,
  requirePlatformPermission,
  type AuthRequest,
} from "../middleware/auth";
import { writeAuditLog } from "../services/platform-audit";
import {
  DEFAULT_COMMISSION_PERCENT,
  isPartnerRateActive,
} from "../services/referral-wallet";
import {
  previewVoidPackagePayment,
  voidPackagePayment,
  VoidPaymentError,
} from "../services/void-package-payment";
import { notifyCustomerSupportUpdate } from "./support";
import { createSignedUrls } from "../lib/supabase-storage";
import {
  INVOICE_PATTERN_RE,
  INVOICE_SERIES_RE,
  TAX_CODE_RE,
  downloadInvoiceFiles,
  publishStandardInvoice,
  standardConfigMissing,
  testStandardConnection,
} from "../integrations/invoice/misa-einvoice";
import {
  encryptPlatformInvoiceSecret,
  type PlatformInvoiceSecretField,
} from "../integrations/invoice/config-secrets";
import {
  buildHqInvoiceInput,
  hqStandardConfig,
  isHqVatMode,
  type HqVatMode,
} from "../integrations/invoice/issue-hq";
import { isPublishAllowed } from "../integrations/invoice/misa-safety";
import {
  cleanupHqWebDraft,
  getPlatformInvoiceConfigRow,
  isWaitingError,
  processHqLedgerInvoice,
  settleHqWebDraft,
  usesWebDraft,
} from "../integrations/invoice/hq-auto-invoice";
import adminPlansRouter from "./admin-plans";
import adminHealthRouter from "./admin-health";
import adminSwitchesRouter from "./admin-switches";
import { NOT_PACKING_OWNER } from "../services/packing/account";
import { IS_PACKING_OWNER, notPackingOwnerSql, packingHqStats } from "../services/packing/hq-stats";
import adminInputInvoicesRouter from "./admin-input-invoices";
import adminLedgerRouter from "./admin-ledger";
import { getValidAccessToken as getTiktokAccessToken } from "../integrations/tiktok/service";
import { getOrderStatementTransactionsV2 } from "../integrations/tiktok/client";

// ============================================================
// QUẢN TRỊ NỀN TẢNG (/api/admin) — chủ nền tảng (cờ isPlatformAdmin) và nhân
// viên ĐIỀU HÀNH HUBSELL (cây quyền hq.* — platform-permission-registry.ts).
// Cửa mount ở app.ts đã chặn "có lá hq.* bất kỳ"; từng route dưới đây siết
// đúng lá của mình (Sale thấy khách hàng nhưng không thấy nhật ký webhook).
//
// Khác mọi router còn lại: dữ liệu ở đây KHÔNG bó theo ownerId — đây là góc
// nhìn của chủ nền tảng Hubsell trên TOÀN BỘ hệ thống (mọi shop đăng ký).
// Vì vậy tuyệt đối không thêm endpoint ghi/sửa dữ liệu shop ở đây; chỉ đọc
// số liệu vận hành: người dùng đăng ký, gian hàng đã nối, nhật ký webhook.
// (Endpoint GHI tương lai phải gác requirePlatformAdmin — chỉ chủ nền tảng.)
// ============================================================
const router = Router();

// Số liệu tổng quan toàn nền tảng.
async function computePlatformStats() {
  const now = Date.now();
  const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const d30 = new Date(now - 30 * 24 * 60 * 60 * 1000);

  const [
    totalOwners,
    totalStaff,
    newOwners7d,
    newOwners30d,
    channelsByPlatform,
    channelsDisconnected,
    totalOrders,
    orders24h,
    shopeeWebhookByStatus,
    misaWebhookByStatus,
    tiktokWebhookByStatus,
  ] = await inSequence([
    // LẦN LƯỢT, không Promise.all (04/12/2026, lib/in-sequence.ts): 11 câu cùng lúc chiếm
    // hết bể 5 kết nối của web, request của khách treo theo.
    // Chủ shop = tài khoản gốc (ownerId null); nhân viên tính riêng.
    // 27/12/2026: KHÔNG gồm tài khoản Hubsell Packing (gói PACKING, không gian, không đơn) — chúng có khối số riêng
    // (services/packing/hq-stats.ts), trộn vào thì tổng khách phình mà tỷ lệ nối gian tụt.
    () => prisma.user.count({ where: { ownerId: null, ...NOT_PACKING_OWNER } }),
    () => prisma.user.count({ where: { ownerId: { not: null } } }),
    () => prisma.user.count({ where: { ownerId: null, createdAt: { gte: d7 }, ...NOT_PACKING_OWNER } }),
    () => prisma.user.count({ where: { ownerId: null, createdAt: { gte: d30 }, ...NOT_PACKING_OWNER } }),
    // 09/10/2026: chỉ đếm gian ĐANG HOẠT ĐỘNG — trước đây gộp cả gian đã
    // ngắt nên thẻ "Gian hàng đã kết nối" phình số. Gian đã ngắt đếm riêng.
    () =>
      prisma.channel.groupBy({
        by: ["channelName"],
        where: { status: "ACTIVE" },
        _count: { _all: true },
      }),
    () => prisma.channel.count({ where: { status: { not: "ACTIVE" } } }),
    // Tổng đơn: số ƯỚC của Postgres khi bảng lớn (lib/approx-row-count.ts) — không đếm cả bảng.
    () => countAllOrders(),
    () =>
      prisma.order.count({
        where: { createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } },
      }),
    () => prisma.shopeeWebhookLog.groupBy({ by: ["status"], _count: { _all: true } }),
    () => prisma.misaWebhookLog.groupBy({ by: ["status"], _count: { _all: true } }),
    () => prisma.tiktokWebhookLog.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  // Từ giai đoạn 2 bước 2 (01/10/2026) sự kiện TikTok mới nằm ở webhook_events;
  // bảng cũ chỉ còn lịch sử tới khi dọn. Cộng hai nguồn để số trên HQ không tụt.
  const inboxByStatus = await prisma.webhookEvent.groupBy({
    by: ["source", "status"],
    where: { source: { in: ["TIKTOK", "SHOPEE"] } },
    _count: { _all: true },
  });
  const mergeCounts = (source: string, legacy: { status: string; _count: { _all: number } }[]) => {
    const counts = new Map<string, number>();
    for (const s of [...legacy, ...inboxByStatus.filter((x) => x.source === source)]) {
      counts.set(s.status, (counts.get(s.status) ?? 0) + s._count._all);
    }
    return [...counts].map(([status, count]) => ({ status, count }));
  };

  // Khối số riêng của Hubsell Packing. Hỏng thì trả null — không được làm hỏng cả trang Tổng quan.
  const packing = await packingHqStats(now).catch((err) => {
    console.error("[HQ] Số Hubsell Packing lỗi:", err instanceof Error ? err.message : err);
    return null;
  });

  return {
    users: {
      totalOwners,
      totalStaff,
      newOwners7d,
      newOwners30d,
    },
    packing,
    channelsByPlatform: channelsByPlatform.map((c) => ({
      platform: c.channelName,
      count: c._count._all,
    })),
    channelsDisconnected,
    orders: { total: totalOrders.count, totalApprox: totalOrders.approx, last24h: orders24h },
    webhooks: {
      shopee: mergeCounts("SHOPEE", shopeeWebhookByStatus),
      tiktok: mergeCounts("TIKTOK", tiktokWebhookByStatus),
      misa: misaWebhookByStatus.map((s) => ({
        status: s.status,
        count: s._count._all,
      })),
    },
  };
}

// Các câu gom nhóm webhook vẫn quét cả bảng (prod 04/12/2026: cả lượt 11–49 giây khi còn đếm
// cả bảng đơn; sau khi đổi CHƯA đo lại). 5 phút / 30 phút là mặc định tự chọn.
const platformStatsCache = new StaleCache("số tổng quan HQ", computePlatformStats, 5 * 60_000, 30 * 60_000);

// GET /api/admin/stats
router.get("/stats", requirePlatformPermission("hq.overview"), async (_req, res, next) => {
  try {
    res.json(await platformStatsCache.get());
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/overview — DASHBOARD ĐIỀU HÀNH (GĐ5): biểu đồ đăng ký theo
// tuần, phân bố trạng thái chăm sóc, tỷ lệ đang hoạt động / rời bỏ, gia hạn.
// Bổ trợ cho /stats (số đếm thô) — trang Tổng quan gọi cả hai.
router.get("/overview", requirePlatformPermission("hq.overview"), async (_req, res, next) => {
  try {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const d30 = new Date(now - 30 * DAY);
    // 12 tuần: neo tuần theo THỨ HAI để cột cuối là "tuần này" (đang chạy dở).
    const monday = new Date(now);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const chartStart = new Date(monday.getTime() - 11 * 7 * DAY);

    const [totalOwners, newOwners30d, recentSignups, careGroups, activeChannels, renewAllAgg, renew30dAgg] =
      // Lần lượt như /stats (lib/in-sequence.ts) — trang Tổng quan gọi cả hai route cùng lúc.
      await inSequence([
        // Chủ shop của Hubsell: không gồm tài khoản Hubsell Packing (27/12/2026, như /stats).
        () => prisma.user.count({ where: { ownerId: null, ...NOT_PACKING_OWNER } }),
        () => prisma.user.count({ where: { ownerId: null, createdAt: { gte: d30 }, ...NOT_PACKING_OWNER } }),
        () =>
          prisma.user.findMany({
            where: { ownerId: null, createdAt: { gte: chartStart }, ...NOT_PACKING_OWNER },
            select: { createdAt: true },
          }),
        // Hồ sơ chăm sóc cũng chỉ tính của khách Hubsell, để "MỚI ngầm định" = tổng chủ shop − đã có hồ sơ còn đúng.
        () =>
          prisma.platformCustomerCare.groupBy({
            by: ["status"],
            where: { user: { ownerId: null, ...NOT_PACKING_OWNER } },
            _count: { _all: true },
          }),
        // Shop "đang hoạt động" = có đơn phát sinh trong 30 ngày (distinct chủ shop).
        () =>
          prisma.channel.findMany({
            where: { orders: { some: { createdAt: { gte: d30 } } } },
            select: { userId: true },
            distinct: ["userId"],
          }),
        () =>
          prisma.walletTransaction.aggregate({
            where: { type: "PACKAGE_RENEWAL" },
            _sum: { amount: true },
            _count: true,
          }),
        () =>
          prisma.walletTransaction.aggregate({
            where: { type: "PACKAGE_RENEWAL", createdAt: { gte: d30 } },
            _sum: { amount: true },
            _count: true,
          }),
      ]);

    // Gom đăng ký theo 12 tuần — số chủ shop nhỏ nên bó trong JS cho gọn.
    const weeks = Array.from({ length: 12 }, (_, i) => {
      const start = new Date(chartStart.getTime() + i * 7 * DAY);
      return { start, count: 0 };
    });
    for (const u of recentSignups) {
      const idx = Math.floor((u.createdAt.getTime() - chartStart.getTime()) / (7 * DAY));
      if (idx >= 0 && idx < 12) weeks[idx].count += 1;
    }

    // Khách chưa có hồ sơ care = NEW ngầm định.
    const careCount = new Map(careGroups.map((g) => [g.status, g._count._all]));
    const trackedTotal = careGroups.reduce((s, g) => s + g._count._all, 0);
    const careDistribution = (Object.values(PlatformCareStatus) as PlatformCareStatus[]).map(
      (status) => ({
        status,
        count:
          status === PlatformCareStatus.NEW
            ? (careCount.get(status) ?? 0) + Math.max(0, totalOwners - trackedTotal)
            : careCount.get(status) ?? 0,
      })
    );
    const churned = careCount.get(PlatformCareStatus.CHURNED) ?? 0;
    const pct = (part: number, whole: number) =>
      whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

    res.json({
      totals: {
        owners: totalOwners,
        newOwners30d,
        active30d: activeChannels.length,
        activePct: pct(activeChannels.length, totalOwners),
        churnRisk: careCount.get(PlatformCareStatus.CHURN_RISK) ?? 0,
        churned,
        churnedPct: pct(churned, totalOwners),
      },
      signupsByWeek: weeks.map((w) => ({
        weekStart: w.start.toISOString(),
        label: `${String(w.start.getDate()).padStart(2, "0")}/${String(w.start.getMonth() + 1).padStart(2, "0")}`,
        count: w.count,
      })),
      careDistribution,
      // Gia hạn gói qua Ví Hubsell — KHUNG DEMO chờ thương mại hóa (amount âm
      // trong sổ ví → trả về số dương cho dễ đọc).
      renewals: {
        countTotal: renewAllAgg._count,
        amountTotal: Math.abs(toNumber(renewAllAgg._sum.amount)),
        count30d: renew30dAgg._count,
        amount30d: Math.abs(toNumber(renew30dAgg._sum.amount)),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users?page=1&pageSize=20&careStatus=NEW — danh sách CHỦ SHOP
// đã đăng ký (mới nhất trước), kèm số nhân viên / gian hàng / đơn của từng shop
// + hồ sơ CHĂM SÓC (CRM nội bộ GĐ2) + đơn gần nhất (tín hiệu còn hoạt động).
// KHÔNG trả passwordHash hay bất kỳ trường bí mật nào.
router.get("/users", requirePlatformPermission("hq.customers"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

    // Lọc theo trạng thái chăm sóc. Khách CHƯA có hồ sơ care = NEW ngầm định
    // (hồ sơ tạo lười) — lọc NEW phải gom cả nhóm chưa có hồ sơ.
    const careRaw = String(req.query.careStatus ?? "");
    const careStatus = (Object.values(PlatformCareStatus) as string[]).includes(careRaw)
      ? (careRaw as PlatformCareStatus)
      : undefined;
    // Tìm nhanh theo tên / email / SĐT / username — thương mại hóa vài trăm
    // khách thì sale không thể lật trang tay tìm người.
    const q = String(req.query.q ?? "").trim();
    // Chip "Chưa có SĐT" (anh Trung 27/09): khách vào bằng Google không có số,
    // sale lọc riêng nhóm này để chăm qua email/chat thay vì gọi. Ghép được
    // với lọc chăm sóc + tìm nhanh.
    const noPhone = req.query.noPhone === "1";
    // Lọc theo sản phẩm (27/12/2026): "hubsell" = khách Hubsell, "packing" = tài khoản chỉ quay video; không truyền = tất cả.
    const productRaw = String(req.query.product ?? "");
    const productWhere: Prisma.UserWhereInput =
      productRaw === "packing" ? IS_PACKING_OWNER : productRaw === "hubsell" ? NOT_PACKING_OWNER : {};
    const where: Prisma.UserWhereInput = {
      ownerId: null,
      ...productWhere,
      ...(noPhone ? { OR: [{ phone: null }, { phone: "" }] } : {}),
      // NEW dùng OR riêng, gói trong AND để không đè OR của noPhone.
      ...(careStatus
        ? careStatus === PlatformCareStatus.NEW
          ? { AND: [{ OR: [{ careProfile: null }, { careProfile: { status: careStatus } }] }] }
          : { careProfile: { status: careStatus } }
        : {}),
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                  { username: { contains: q, mode: "insensitive" } },
                  // SĐT lưu E.164 (+84…) — khách gõ "0965" vẫn phải trúng.
                  { phone: { contains: q.replace(/^0/, "") } },
                ],
              },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          username: true,
          fullName: true,
          country: true,
          phone: true,
          adSpendBand: true,
          createdAt: true,
          // Đăng nhập gần nhất: middleware auth chạm tối đa 1 lần/6 giờ khi
          // khách gọi API (xem middleware/auth.ts) — độ chính xác "trong 6 giờ".
          lastActiveAt: true,
          // googleId là dữ liệu liên kết OAuth — chỉ trả CÓ/KHÔNG, không trả giá trị.
          googleId: true,
          // Số nhân viên / gian / sản phẩm KHÔNG lấy bằng `_count` quan hệ (gom cả bảng User + Channel + Product của mọi
          // shop — prod 23/12/2026: 2.340 lượt, trung bình 0,8 s, có lượt 14,8 s); đếm theo trang ở dưới.
          careProfile: {
            select: {
              status: true,
              statusSource: true,
              statusChangedAt: true,
              note: true,
              updatedAt: true,
              assignee: { select: { id: true, fullName: true } },
            },
          },
          // Gói hiện tại — kế toán "Ghi nhận thanh toán" bên /admin/plans là
          // cột này tự nhảy theo (Subscription là nguồn sự thật duy nhất).
          subscription: {
            select: {
              isTrial: true,
              currentPeriodEnd: true,
              plan: { select: { code: true, name: true } },
            },
          },
        },
      }),
    ]);

    // Tổng tiền ĐÃ THU của từng khách (mọi PackagePayment) — căn cứ tính hoa
    // hồng sale. MỘT groupBy cho cả trang, không N+1.
    const paidAgg = await prisma.packagePayment.groupBy({
      by: ["userId"],
      where: { userId: { in: users.map((u) => u.id) } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    const paidByUser = new Map(
      paidAgg.map((p) => [
        p.userId,
        { total: Number(p._sum.amount ?? 0), count: p._count._all },
      ])
    );

    // Đơn không gắn thẳng user mà qua Channel → đếm bằng MỘT groupBy theo
    // channelId rồi cộng dồn về từng shop, thay vì N+1 truy vấn con.
    const channels = await prisma.channel.findMany({
      where: { userId: { in: users.map((u) => u.id) } },
      select: { id: true, userId: true },
    });
    const channelOwner = new Map(channels.map((c) => [c.id, c.userId]));
    // Số gian của từng khách cộng ngay từ danh sách gian vừa nạp; nhân viên + sản phẩm đếm theo trang (lib/relation-count.ts).
    const channelsByUser = new Map<string, number>();
    for (const c of channels) channelsByUser.set(c.userId, (channelsByUser.get(c.userId) ?? 0) + 1);
    const assetsByUser = await countStaffAndProductsByOwner(users.map((u) => u.id));
    const orderCounts = await prisma.order.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channels.map((c) => c.id) } },
      _count: { _all: true },
    });
    const ordersByUser = new Map<string, number>();
    for (const o of orderCounts) {
      const ownerId = channelOwner.get(o.channelId);
      if (!ownerId) continue;
      ordersByUser.set(
        ownerId,
        (ordersByUser.get(ownerId) ?? 0) + o._count._all
      );
    }

    res.json({
      total,
      page,
      pageSize,
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        username: u.username,
        fullName: u.fullName,
        country: u.country,
        phone: u.phone,
        adSpendBand: u.adSpendBand,
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt,
        hasGoogle: u.googleId !== null,
        staffCount: assetsByUser.get(u.id)?.staff ?? 0,
        channelCount: channelsByUser.get(u.id) ?? 0,
        productCount: assetsByUser.get(u.id)?.products ?? 0,
        orderCount: ordersByUser.get(u.id) ?? 0,
        care: u.careProfile,
        plan: u.subscription
          ? {
              code: u.subscription.plan.code,
              name: u.subscription.plan.name,
              isTrial: u.subscription.isTrial,
              currentPeriodEnd: u.subscription.currentPeriodEnd,
            }
          : null,
        paidTotal: paidByUser.get(u.id)?.total ?? 0,
        paidCount: paidByUser.get(u.id)?.count ?? 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/hq-staff — danh sách nhân viên điều hành (để chọn "người phụ
// trách" trong hộp thoại chăm sóc). Trả cả CHỦ nền tảng để tự nhận việc được.
router.get("/hq-staff", requirePlatformPermission("hq.customers"), async (req: AuthRequest, res, next) => {
  try {
    const members = await prisma.user.findMany({
      where: { OR: [{ id: req.ownerId! }, { ownerId: req.ownerId! }] },
      orderBy: { createdAt: "asc" },
      select: { id: true, fullName: true, staffUsername: true },
    });
    res.json({
      members: members.map((m) => ({
        id: m.id,
        fullName: m.fullName,
        staffUsername: m.staffUsername,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/customers/:userId/care — cập nhật hồ sơ chăm sóc một chủ
// shop: { status?, assigneeId?, note? } (trường vắng mặt giữ nguyên; assigneeId
// null = bỏ phân công; note chuỗi rỗng = xoá ghi chú). Ghi PlatformAuditLog.
router.patch(
  "/customers/:userId/care",
  requirePlatformPermission("hq.customers"),
  async (req: AuthRequest, res, next) => {
    try {
      const { status, assigneeId, note } = req.body ?? {};

      const customer = await prisma.user.findFirst({
        where: { id: req.params.userId, ownerId: null },
        select: { id: true, email: true, fullName: true, createdAt: true },
      });
      if (!customer) {
        res.status(404).json({ error: "Không tìm thấy chủ shop này" });
        return;
      }

      if (
        status !== undefined &&
        !(Object.values(PlatformCareStatus) as string[]).includes(status)
      ) {
        res.status(400).json({ error: "Trạng thái chăm sóc không hợp lệ" });
        return;
      }
      if (note !== undefined && note !== null && typeof note !== "string") {
        res.status(400).json({ error: "Ghi chú không hợp lệ" });
        return;
      }
      // Người phụ trách phải là thành viên khu điều hành (chủ nền tảng hoặc
      // nhân viên của chủ nền tảng) — không cho gán bừa id ngoài hệ.
      if (assigneeId !== undefined && assigneeId !== null) {
        const assignee = await prisma.user.findFirst({
          where: {
            id: String(assigneeId),
            OR: [{ id: req.ownerId! }, { ownerId: req.ownerId! }],
          },
          select: { id: true },
        });
        if (!assignee) {
          res.status(400).json({ error: "Người phụ trách không thuộc đội điều hành" });
          return;
        }
      }

      const noteValue =
        note === undefined ? undefined : note === null || note.trim() === "" ? null : note.trim();
      // Nguồn + mốc đổi trạng thái (CRM tự chuyển 22/10/2026): chỉ ghi "đặt tay"
      // khi trạng thái THỰC SỰ đổi so với hiện tại (chưa có hồ sơ = NEW ngầm
      // định) — lưu ghi chú/phân công mà giữ nguyên trạng thái không được tính
      // là quyết định tay, kẻo worker bỏ qua khách ấy khi hết gói.
      const existing = await prisma.platformCustomerCare.findUnique({
        where: { userId: customer.id },
        select: { status: true },
      });
      const statusChanged =
        status !== undefined && status !== (existing?.status ?? PlatformCareStatus.NEW);
      const patch = {
        ...(status !== undefined ? { status: status as PlatformCareStatus } : {}),
        ...(statusChanged
          ? { statusSource: PlatformCareStatusSource.MANUAL, statusChangedAt: new Date() }
          : {}),
        ...(assigneeId !== undefined ? { assigneeId: assigneeId as string | null } : {}),
        ...(noteValue !== undefined ? { note: noteValue } : {}),
        updatedById: req.userId!,
      };

      const care = await prisma.platformCustomerCare.upsert({
        where: { userId: customer.id },
        // Hồ sơ mới mà trạng thái vẫn NEW: "mới đăng ký" từ lúc đăng ký, không
        // phải từ lúc ghi chú — để mốc này không chặn luật hết gói → rời bỏ.
        create: {
          userId: customer.id,
          ...patch,
          ...(statusChanged ? {} : { statusChangedAt: customer.createdAt }),
        },
        update: patch,
        select: {
          status: true,
          statusSource: true,
          statusChangedAt: true,
          note: true,
          updatedAt: true,
          assignee: { select: { id: true, fullName: true } },
        },
      });

      await writeAuditLog(req, {
        action: "care.update",
        targetUserId: customer.id,
        targetLabel: `${customer.fullName} (${customer.email ?? customer.id})`,
        detail: {
          ...(status !== undefined ? { status } : {}),
          ...(assigneeId !== undefined ? { assigneeId } : {}),
          ...(noteValue !== undefined ? { note: noteValue } : {}),
        },
      });

      res.json({ care });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// LEAD TƯ VẤN từ landing (lá hq.customers — cùng khu làm việc của Sale).
// Gói khách CHỐT không nằm ở lead: nguồn sự thật là PackagePayment lúc kế
// toán "Ghi nhận thanh toán" trên /admin/plans. Ở đây chỉ MATCH lead ↔ tài
// khoản theo email/SĐT để sale thấy "lead này đã đăng ký, đang gói nào".
// ============================================================

// GET /api/admin/consult-leads?status=&page=&pageSize=
router.get(
  "/consult-leads",
  requirePlatformPermission("hq.customers"),
  async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
      const statusRaw = String(req.query.status ?? "");
      const status = (Object.values(ConsultLeadStatus) as string[]).includes(statusRaw)
        ? (statusRaw as ConsultLeadStatus)
        : undefined;
      const where = status ? { status } : {};

      const [total, newCount, leads] = await Promise.all([
        prisma.consultLead.count({ where }),
        prisma.consultLead.count({ where: { status: ConsultLeadStatus.NEW } }),
        prisma.consultLead.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { assignee: { select: { id: true, fullName: true } } },
        }),
      ]);

      // Match lead ↔ tài khoản đã đăng ký theo email HOẶC SĐT (lead.phone đã
      // chuẩn hóa E.164 lúc nhận nên so thẳng với User.phone được).
      const emails = [...new Set(leads.map((l) => l.email))];
      const phones = [...new Set(leads.map((l) => l.phone))];
      const accounts = leads.length
        ? await prisma.user.findMany({
            where: {
              ownerId: null,
              OR: [{ email: { in: emails } }, { phone: { in: phones } }],
            },
            select: {
              id: true,
              email: true,
              phone: true,
              fullName: true,
              createdAt: true,
              subscription: {
                select: {
                  isTrial: true,
                  status: true,
                  plan: { select: { code: true, name: true } },
                },
              },
            },
          })
        : [];
      const byEmail = new Map(accounts.map((u) => [u.email?.toLowerCase(), u]));
      const byPhone = new Map(accounts.filter((u) => u.phone).map((u) => [u.phone, u]));

      res.json({
        total,
        newCount,
        page,
        pageSize,
        leads: leads.map((l) => {
          const acc = byEmail.get(l.email.toLowerCase()) ?? byPhone.get(l.phone) ?? null;
          return {
            id: l.id,
            name: l.name,
            email: l.email,
            phone: l.phone,
            source: l.source,
            status: l.status,
            note: l.note,
            assignee: l.assignee,
            createdAt: l.createdAt,
            updatedAt: l.updatedAt,
            account: acc
              ? {
                  userId: acc.id,
                  fullName: acc.fullName,
                  registeredAt: acc.createdAt,
                  planCode: acc.subscription?.plan.code ?? null,
                  planName: acc.subscription?.plan.name ?? null,
                  isTrial: acc.subscription?.isTrial ?? false,
                }
              : null,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/admin/consult-leads/:id — { status?, assigneeId?, note? } (trường
// vắng mặt giữ nguyên; assigneeId null = bỏ phân công). Ghi PlatformAuditLog.
router.patch(
  "/consult-leads/:id",
  requirePlatformPermission("hq.customers"),
  async (req: AuthRequest, res, next) => {
    try {
      const { status, assigneeId, note } = req.body ?? {};

      const lead = await prisma.consultLead.findUnique({ where: { id: req.params.id } });
      if (!lead) {
        res.status(404).json({ error: "Không tìm thấy lead này" });
        return;
      }
      if (
        status !== undefined &&
        !(Object.values(ConsultLeadStatus) as string[]).includes(status)
      ) {
        res.status(400).json({ error: "Trạng thái lead không hợp lệ" });
        return;
      }
      if (note !== undefined && note !== null && typeof note !== "string") {
        res.status(400).json({ error: "Ghi chú không hợp lệ" });
        return;
      }
      if (assigneeId !== undefined && assigneeId !== null) {
        const assignee = await prisma.user.findFirst({
          where: {
            id: String(assigneeId),
            OR: [{ id: req.ownerId! }, { ownerId: req.ownerId! }],
          },
          select: { id: true },
        });
        if (!assignee) {
          res.status(400).json({ error: "Người phụ trách không thuộc đội điều hành" });
          return;
        }
      }

      const noteValue =
        note === undefined ? undefined : note === null || note.trim() === "" ? null : note.trim();
      const updated = await prisma.consultLead.update({
        where: { id: lead.id },
        data: {
          ...(status !== undefined ? { status: status as ConsultLeadStatus } : {}),
          ...(assigneeId !== undefined ? { assigneeId: assigneeId as string | null } : {}),
          ...(noteValue !== undefined ? { note: noteValue } : {}),
        },
        include: { assignee: { select: { id: true, fullName: true } } },
      });

      await writeAuditLog(req, {
        action: "lead.update",
        targetLabel: `${lead.name} (${lead.email})`,
        detail: {
          leadId: lead.id,
          ...(status !== undefined ? { status } : {}),
          ...(assigneeId !== undefined ? { assigneeId } : {}),
          ...(noteValue !== undefined ? { note: noteValue } : {}),
        },
      });

      res.json({ lead: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// YÊU CẦU HỖ TRỢ từ khách ĐÃ ĐĂNG NHẬP (lá hq.customers, anh Trung 27/09):
// khách gõ nội dung ở app, tự đính kèm tài khoản. HQ đổi trạng thái, phân
// công, ghi câu trả lời (khách thấy) + ghi chú nội bộ (khách không thấy).
// ============================================================

// GET /api/admin/support-requests?status=&page=&pageSize=
router.get(
  "/support-requests",
  requirePlatformPermission("hq.customers"),
  async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
      const statusRaw = String(req.query.status ?? "");
      const status = (Object.values(SupportRequestStatus) as string[]).includes(statusRaw)
        ? (statusRaw as SupportRequestStatus)
        : undefined;
      const where = status ? { status } : {};

      const [total, newCount, rows] = await Promise.all([
        prisma.supportRequest.count({ where }),
        prisma.supportRequest.count({ where: { status: SupportRequestStatus.NEW } }),
        prisma.supportRequest.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            assignee: { select: { id: true, fullName: true } },
            user: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phone: true,
                subscription: {
                  select: { isTrial: true, plan: { select: { code: true, name: true } } },
                },
              },
            },
          },
        }),
      ]);
      // Số gian của từng tài khoản: đếm theo trang (lib/relation-count.ts), không dùng `_count` quan hệ.
      const channelCounts = await countChannelsByOwner([...new Set(rows.map((r) => r.user.id))]);

      res.json({
        total,
        newCount,
        page,
        pageSize,
        requests: rows.map((r) => ({
          id: r.id,
          requesterName: r.requesterName,
          content: r.content,
          phone: r.phone,
          status: r.status,
          reply: r.reply,
          note: r.note,
          assignee: r.assignee,
          attachmentCount: r.attachments.length,
          attachmentsPurgedAt: r.attachmentsPurgedAt,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          account: {
            userId: r.user.id,
            fullName: r.user.fullName,
            email: r.user.email,
            phone: r.user.phone,
            planCode: r.user.subscription?.plan.code ?? null,
            planName: r.user.subscription?.plan.name ?? null,
            isTrial: r.user.subscription?.isTrial ?? false,
            channelCount: channelCounts.get(r.user.id) ?? 0,
          },
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/support-requests/:id/attachment-urls — link xem ảnh đính kèm
// (bucket private → link ký, hết hạn 10 phút; chỉ tải khi HQ mở hộp xử lý,
// không kéo kèm bảng để khỏi tốn egress).
router.get(
  "/support-requests/:id/attachment-urls",
  requirePlatformPermission("hq.customers"),
  async (req, res, next) => {
    try {
      const request = await prisma.supportRequest.findUnique({
        where: { id: req.params.id },
        select: { attachments: true, attachmentsPurgedAt: true },
      });
      if (!request) {
        res.status(404).json({ error: "Không tìm thấy yêu cầu này" });
        return;
      }
      const urls = (await createSignedUrls(request.attachments, 10 * 60)).filter(Boolean);
      res.json({ urls, purgedAt: request.attachmentsPurgedAt });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/admin/support-requests/:id — { status?, assigneeId?, reply?, note? }
// (trường vắng mặt giữ nguyên; assigneeId null = bỏ phân công). Ghi audit log.
router.patch(
  "/support-requests/:id",
  requirePlatformPermission("hq.customers"),
  async (req: AuthRequest, res, next) => {
    try {
      const { status, assigneeId, reply, note } = req.body ?? {};

      const request = await prisma.supportRequest.findUnique({
        where: { id: req.params.id },
        include: { user: { select: { fullName: true, email: true } } },
      });
      if (!request) {
        res.status(404).json({ error: "Không tìm thấy yêu cầu này" });
        return;
      }
      if (
        status !== undefined &&
        !(Object.values(SupportRequestStatus) as string[]).includes(status)
      ) {
        res.status(400).json({ error: "Trạng thái không hợp lệ" });
        return;
      }
      for (const [label, v] of [
        ["Câu trả lời", reply],
        ["Ghi chú", note],
      ] as const) {
        if (v !== undefined && v !== null && typeof v !== "string") {
          res.status(400).json({ error: `${label} không hợp lệ` });
          return;
        }
      }
      if (assigneeId !== undefined && assigneeId !== null) {
        const assignee = await prisma.user.findFirst({
          where: {
            id: String(assigneeId),
            OR: [{ id: req.ownerId! }, { ownerId: req.ownerId! }],
          },
          select: { id: true },
        });
        if (!assignee) {
          res.status(400).json({ error: "Người phụ trách không thuộc đội điều hành" });
          return;
        }
      }

      const clean = (v: unknown) =>
        v === undefined ? undefined : v === null || String(v).trim() === "" ? null : String(v).trim();
      const replyValue = clean(reply);
      const noteValue = clean(note);

      // Câu trả lời MỚI (khác câu cũ) hoặc vừa chuyển DONE → báo khách + xóa
      // mốc "đã xem" để chấm đỏ trên avatar khách bật lại (cờ, không so giờ).
      const replyChanged = typeof replyValue === "string" && replyValue !== request.reply;
      const justDone = status === "DONE" && request.status !== "DONE";
      // Mốc đếm 7 ngày xóa ảnh: đặt khi vừa chuyển DONE, mở lại thì bỏ.
      const reopened = status !== undefined && status !== "DONE" && request.status === "DONE";

      const updated = await prisma.supportRequest.update({
        where: { id: request.id },
        data: {
          ...(status !== undefined ? { status: status as SupportRequestStatus } : {}),
          ...(assigneeId !== undefined ? { assigneeId: assigneeId as string | null } : {}),
          ...(replyValue !== undefined ? { reply: replyValue } : {}),
          ...(noteValue !== undefined ? { note: noteValue } : {}),
          ...(replyChanged || justDone ? { customerSeenAt: null } : {}),
          ...(justDone ? { doneAt: new Date() } : reopened ? { doneAt: null } : {}),
        },
        include: { assignee: { select: { id: true, fullName: true } } },
      });

      if (replyChanged || justDone) {
        void notifyCustomerSupportUpdate({
          customerEmail: request.user.email,
          customerName: request.user.fullName || "bạn",
          content: request.content,
          reply: replyValue ?? request.reply,
          done: status === "DONE",
        });
      }

      await writeAuditLog(req, {
        action: "support.update",
        targetUserId: request.userId,
        targetLabel: `${request.user.fullName} (${request.user.email ?? "—"})`,
        detail: {
          requestId: request.id,
          ...(status !== undefined ? { status } : {}),
          ...(assigneeId !== undefined ? { assigneeId } : {}),
          ...(replyValue !== undefined ? { reply: replyValue } : {}),
          ...(noteValue !== undefined ? { note: noteValue } : {}),
        },
      });

      res.json({ request: updated });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/webhook-logs?source=shopee|tiktok|misa&status=&page=&pageSize=
// Nhật ký webhook toàn hệ thống (mới nhất trước). Lazada xử lý trực tiếp
// không ghi bảng log nên chưa có ở đây. Không trả payload (nặng) — chỉ metadata
// đủ để tra soát; cần soi payload thì tra DB theo id.
/**
 * Một trang dòng sự kiện của hộp thư đến chung (webhook_events) cho một sàn,
 * mới nhất trước, đã đưa về hình dạng dòng của bảng nhật ký cũ (eventCode /
 * orderSn) để FE HQ vẽ chung một bảng. `skip` vượt quá tổng thì trả mảng rỗng
 * (nơi gọi đọc tiếp sang bảng cũ).
 */
async function loadInboxPage(
  source: "TIKTOK" | "SHOPEE",
  status: WebhookJobStatus | undefined,
  skip: number,
  take: number
) {
  const where = { source, ...(status ? { status } : {}) };
  const total = await prisma.webhookEvent.count({ where });
  const found =
    skip < total
      ? await prisma.webhookEvent.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take,
          select: {
            id: true,
            eventType: true,
            shopId: true,
            entityId: true,
            status: true,
            attempts: true,
            lastError: true,
            processedAt: true,
            createdAt: true,
          },
        })
      : [];
  const rows = found.map(({ eventType, entityId, ...l }) => ({
    ...l,
    eventCode: Number(eventType) || 0,
    orderSn: entityId,
  }));
  return { total, rows };
}

router.get("/webhook-logs", requirePlatformPermission("hq.webhooks"), async (req, res, next) => {
  try {
    const source =
      req.query.source === "misa" ? "misa" : req.query.source === "tiktok" ? "tiktok" : "shopee";
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const statusRaw = String(req.query.status ?? "");
    const status = (Object.values(WebhookJobStatus) as string[]).includes(
      statusRaw
    )
      ? (statusRaw as WebhookJobStatus)
      : undefined;

    if (source === "misa") {
      const where = status ? { status } : {};
      const [total, logs] = await Promise.all([
        prisma.misaWebhookLog.count({ where }),
        prisma.misaWebhookLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            eventType: true,
            invoiceNo: true,
            orderCode: true,
            status: true,
            attempts: true,
            lastError: true,
            processedAt: true,
            createdAt: true,
          },
        }),
      ]);
      res.json({ source, total, page, pageSize, logs });
      return;
    }

    if (source === "tiktok") {
      // Hai nguồn nối đuôi nhau: sự kiện MỚI ở webhook_events (từ giai đoạn 2 bước
      // 2, 01/10/2026) rồi tới lịch sử ở tiktok_webhook_logs. Dòng ở bảng mới luôn
      // mới hơn dòng ở bảng cũ (trừ vài giây lúc chuyển), nên phân trang là: hết
      // bảng mới mới sang bảng cũ — mỗi bảng vẫn đọc theo chỉ mục của nó.
      const where = status ? { status } : {};
      const skip = (page - 1) * pageSize;
      const [{ total: inboxTotal, rows: inboxRows }, legacyTotal] = await Promise.all([
        loadInboxPage("TIKTOK", status, skip, pageSize),
        prisma.tiktokWebhookLog.count({ where }),
      ]);
      const legacyRows =
        inboxRows.length < pageSize
          ? await prisma.tiktokWebhookLog.findMany({
              where,
              orderBy: { createdAt: "desc" },
              skip: Math.max(0, skip - inboxTotal),
              take: pageSize - inboxRows.length,
              select: {
                id: true,
                eventType: true,
                shopId: true,
                orderId: true,
                status: true,
                attempts: true,
                lastError: true,
                processedAt: true,
                createdAt: true,
              },
            })
          : [];
      // Cùng hình dạng dòng Shopee (eventCode/orderSn) để FE HQ vẽ chung một bảng.
      res.json({
        source,
        total: inboxTotal + legacyTotal,
        page,
        pageSize,
        logs: [
          ...inboxRows.map((l) => ({ ...l, eventType: l.eventCode, orderId: l.orderSn })),
          ...legacyRows.map((l) => ({ ...l, eventCode: l.eventType, orderSn: l.orderId })),
        ],
      });
      return;
    }

    // Shopee: cùng cách nối hai nguồn như TikTok (giai đoạn 2 bước 3).
    const where = status ? { status } : {};
    const skip = (page - 1) * pageSize;
    const [{ total: inboxTotal, rows: inboxRows }, legacyTotal] = await Promise.all([
      loadInboxPage("SHOPEE", status, skip, pageSize),
      prisma.shopeeWebhookLog.count({ where }),
    ]);
    const legacyRows =
      inboxRows.length < pageSize
        ? await prisma.shopeeWebhookLog.findMany({
            where,
            orderBy: { createdAt: "desc" },
            skip: Math.max(0, skip - inboxTotal),
            take: pageSize - inboxRows.length,
            select: {
              id: true,
              eventCode: true,
              shopId: true,
              orderSn: true,
              status: true,
              attempts: true,
              lastError: true,
              processedAt: true,
              createdAt: true,
            },
          })
        : [];
    res.json({ source, total: inboxTotal + legacyTotal, page, pageSize, logs: [...inboxRows, ...legacyRows] });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// KẾ TOÁN NỘI BỘ (GĐ3 — lá hq.finance): Ví Hubsell toàn hệ thống + duyệt lệnh
// rút tiền hoa hồng giới thiệu (trả nợ ghi chú "duyệt là việc của platform
// admin" trong routes/referral.ts). Doanh thu gói cước chưa thương mại hóa —
// FE tự chú thích, không trả số giả từ đây.
// ============================================================

const toNumber = (d: Prisma.Decimal | null | undefined) => (d ? Number(d) : 0);

const WITHDRAWAL_SELECT = {
  id: true,
  amount: true,
  bankName: true,
  bankAccountNumber: true,
  bankAccountName: true,
  status: true,
  reviewNote: true,
  processedAt: true,
  createdAt: true,
  user: { select: { id: true, email: true, fullName: true } },
} as const;

// GET /api/admin/finance — số liệu ví + lệnh rút chờ duyệt + lịch sử đã xử lý.
router.get("/finance", requirePlatformPermission("hq.finance"), async (_req, res, next) => {
  try {
    const [balanceAgg, commissionAgg, paidAgg, pendingAgg, pending, processed] =
      await Promise.all([
        // Tổng số dư mọi Ví Hubsell = khoản nền tảng ĐANG NỢ người dùng.
        prisma.hubsellWallet.aggregate({ _sum: { balance: true } }),
        prisma.walletTransaction.aggregate({
          where: { type: "COMMISSION", status: { not: "REJECTED" } },
          _sum: { amount: true },
          _count: true,
        }),
        prisma.withdrawalRequest.aggregate({
          where: { status: "APPROVED" },
          _sum: { amount: true },
          _count: true,
        }),
        prisma.withdrawalRequest.aggregate({
          where: { status: "PENDING" },
          _sum: { amount: true },
          _count: true,
        }),
        // Lệnh chờ duyệt: CŨ NHẤT trước — đến trước duyệt trước.
        prisma.withdrawalRequest.findMany({
          where: { status: "PENDING" },
          orderBy: { createdAt: "asc" },
          select: WITHDRAWAL_SELECT,
        }),
        prisma.withdrawalRequest.findMany({
          where: { status: { not: "PENDING" } },
          orderBy: { processedAt: "desc" },
          take: 20,
          select: WITHDRAWAL_SELECT,
        }),
      ]);

    res.json({
      wallet: {
        totalBalance: toNumber(balanceAgg._sum.balance),
        totalCommission: toNumber(commissionAgg._sum.amount),
        commissionCount: commissionAgg._count,
        totalPaidOut: toNumber(paidAgg._sum.amount),
        paidOutCount: paidAgg._count,
        pendingAmount: toNumber(pendingAgg._sum.amount),
        pendingCount: pendingAgg._count,
      },
      pendingWithdrawals: pending.map((w) => ({ ...w, amount: toNumber(w.amount) })),
      processedWithdrawals: processed.map((w) => ({ ...w, amount: toNumber(w.amount) })),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/withdrawals/:id/approve — xác nhận ĐÃ CHUYỂN KHOẢN cho lệnh
// rút (tiền đã bị trừ ví ngay lúc đặt lệnh — duyệt chỉ chốt sổ, không đụng số
// dư). Body: { reviewNote? } — thường là mã giao dịch chuyển khoản.
router.post(
  "/withdrawals/:id/approve",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const { reviewNote } = req.body ?? {};
      const noteValue =
        typeof reviewNote === "string" && reviewNote.trim() ? reviewNote.trim() : null;

      // Tên người duyệt — snapshot vào bút toán sổ quỹ tự sinh bên dưới.
      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { fullName: true },
      });

      const result = await prisma.$transaction(async (tx) => {
        // updateMany có điều kiện status=PENDING: hai kế toán bấm duyệt cùng
        // lúc thì người sau tự trượt, không duyệt đúp.
        const updated = await tx.withdrawalRequest.updateMany({
          where: { id: req.params.id, status: "PENDING" },
          data: { status: "APPROVED", reviewNote: noteValue, processedAt: new Date() },
        });
        if (updated.count !== 1) return null;
        await tx.walletTransaction.updateMany({
          where: { withdrawalRequestId: req.params.id, type: "WITHDRAWAL" },
          data: { status: "COMPLETED" },
        });
        const wr = await tx.withdrawalRequest.findUniqueOrThrow({
          where: { id: req.params.id },
          select: WITHDRAWAL_SELECT,
        });
        // SỔ QUỸ (GĐ5): duyệt chi trả = một khoản tiền RA — tự ghi bút toán,
        // kế toán không phải nhập tay. withdrawalRequestId unique nên lệnh
        // nào cũng chỉ có đúng một bút toán.
        await tx.platformLedgerEntry.create({
          data: {
            direction: LedgerDirection.OUT,
            source: LedgerSource.REFERRAL_PAYOUT,
            expenseCategory: "REFERRAL",
            paymentMethod: "BANK",
            amount: wr.amount,
            note: `Chi trả hoa hồng giới thiệu — ${wr.bankName} · ${wr.bankAccountNumber}${noteValue ? ` (${noteValue})` : ""}`,
            customerId: wr.user.id,
            withdrawalRequestId: wr.id,
            createdById: req.userId!,
            createdByName: actor?.fullName ?? "(không rõ)",
          },
        });
        return wr;
      });
      if (!result) {
        res.status(409).json({ error: "Lệnh rút không tồn tại hoặc đã được xử lý" });
        return;
      }

      await writeAuditLog(req, {
        action: "withdrawal.approve",
        targetUserId: result.user.id,
        targetLabel: `${result.user.fullName} (${result.user.email ?? result.user.id})`,
        detail: {
          amount: toNumber(result.amount),
          bank: `${result.bankName} — ${result.bankAccountNumber}`,
          reviewNote: noteValue,
        },
      });
      res.json({ withdrawal: { ...result, amount: toNumber(result.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/withdrawals/:id/reject — từ chối lệnh rút, HOÀN TIỀN vào ví
// bằng giao dịch ADJUSTMENT (đúng thiết kế sổ cái append-only của referral).
// Body: { reviewNote } — LÝ DO BẮT BUỘC, hiển thị cho người dùng.
router.post(
  "/withdrawals/:id/reject",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const { reviewNote } = req.body ?? {};
      if (typeof reviewNote !== "string" || !reviewNote.trim()) {
        res.status(400).json({ error: "Vui lòng nhập lý do từ chối" });
        return;
      }
      const reason = reviewNote.trim();

      const result = await prisma.$transaction(async (tx) => {
        const updated = await tx.withdrawalRequest.updateMany({
          where: { id: req.params.id, status: "PENDING" },
          data: { status: "REJECTED", reviewNote: reason, processedAt: new Date() },
        });
        if (updated.count !== 1) return null;

        const wr = await tx.withdrawalRequest.findUniqueOrThrow({
          where: { id: req.params.id },
          select: WITHDRAWAL_SELECT,
        });
        await tx.walletTransaction.updateMany({
          where: { withdrawalRequestId: wr.id, type: "WITHDRAWAL" },
          data: { status: "REJECTED" },
        });
        // Hoàn tiền: cộng lại balance + bản ghi ADJUSTMENT dương đối ứng.
        await tx.hubsellWallet.update({
          where: { userId: wr.user.id },
          data: { balance: { increment: wr.amount } },
        });
        await tx.walletTransaction.create({
          data: {
            userId: wr.user.id,
            type: "ADJUSTMENT",
            amount: wr.amount,
            status: "COMPLETED",
            withdrawalRequestId: wr.id,
            note: `Hoàn tiền lệnh rút bị từ chối — ${reason}`,
          },
        });
        return wr;
      });
      if (!result) {
        res.status(409).json({ error: "Lệnh rút không tồn tại hoặc đã được xử lý" });
        return;
      }

      await writeAuditLog(req, {
        action: "withdrawal.reject",
        targetUserId: result.user.id,
        targetLabel: `${result.user.fullName} (${result.user.email ?? result.user.id})`,
        detail: { amount: toNumber(result.amount), reviewNote: reason },
      });
      res.json({ withdrawal: { ...result, amount: toNumber(result.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// SỔ QUỸ NỘI BỘ (GĐ5 — lá hq.finance): mỗi dòng một khoản tiền vào/ra của
// CHÍNH công ty Hubsell. Chi hoa hồng TỰ SINH khi duyệt lệnh rút (ở trên);
// thu phí gói/khoản khác kế toán ghi tay chờ ngày có cổng thanh toán. Mỗi
// khoản THU mang nghĩa vụ hóa đơn (PENDING → ISSUED kèm số HĐ) — không bao
// giờ lọt khoản thu chưa xuất hóa đơn.
// ============================================================

const LEDGER_SELECT = {
  id: true,
  direction: true,
  source: true,
  amount: true,
  note: true,
  invoiceStatus: true,
  invoiceNo: true,
  einvoiceTransactionId: true,
  invoiceBuyerName: true,
  invoiceBuyerTaxCode: true,
  einvoiceAutoAttempts: true,
  einvoiceAutoError: true,
  einvoiceAutoTriedAt: true,
  invoiceEmailTo: true,
  invoiceEmailSentAt: true,
  invoiceEmailError: true,
  occurredAt: true,
  createdByName: true,
  withdrawalRequestId: true,
  packagePaymentId: true,
  expenseCategory: true,
  vendorName: true,
  vendorTaxCode: true,
  inputInvoiceNo: true,
  paymentMethod: true,
  recurringExpenseId: true,
  appleSettlementId: true,
  customer: { select: { id: true, email: true, fullName: true } },
} as const;

// Khoản mục CHI hợp lệ — nhãn hiển thị nằm ở frontend (hq-expense-categories.ts),
// backend chỉ giữ bộ key để validate. REFERRAL không ghi tay được (tự sinh từ
// duyệt lệnh rút, cùng lý do chặn source REFERRAL_PAYOUT).
const HQ_EXPENSE_CATEGORY_KEYS = [
  "RENT",
  "SALARY",
  "INSURANCE",
  "SOFTWARE",
  "MARKETING",
  "BANK_FEE",
  "TAX_FEE",
  "EQUIPMENT",
  "REFERRAL",
  // Hoa hồng + thuế Apple trừ khi chuyển tiền bán gói App Store (tự sinh từ đợt Apple chuyển, 17/11/2026).
  "APP_STORE_FEE",
  "OTHER_EXPENSE",
] as const;

/** Khoản mục hiển thị/tổng hợp của một bút toán CHI (dòng cũ chưa phân loại
 *  + chi hoa hồng tự sinh đời đầu vẫn lên đúng nhóm). */
function ledgerExpenseCategory(e: { expenseCategory: string | null; source: LedgerSource }): string {
  if (e.expenseCategory) return e.expenseCategory;
  return e.source === LedgerSource.REFERRAL_PAYOUT ? "REFERRAL" : "OTHER_EXPENSE";
}

const HQ_PAYMENT_METHODS = ["BANK", "CASH"] as const;

// GET /api/admin/finance/ledger?from=yyyy-mm-dd&to=yyyy-mm-dd — sổ quỹ một kỳ
// (tháng / quý / năm / khoảng tùy chọn) + tổng kết. `?month=YYYY-MM` đời đầu
// vẫn nhận. Checklist chi cố định chỉ trả khi kỳ là TRỌN một tháng.
router.get(
  "/finance/ledger",
  requirePlatformPermission("hq.finance"),
  async (req, res, next) => {
    try {
      const { from, to, month, range } = parseLedgerPeriod(req.query);
      const [entries, recurringList, appleAll] = await Promise.all([
        prisma.platformLedgerEntry.findMany({
          where: { occurredAt: range },
          orderBy: { occurredAt: "desc" },
          select: {
            ...LEDGER_SELECT,
            packagePayment: { select: { method: true, kind: true, confirmedById: true } },
          },
        }),
        month
          ? prisma.platformRecurringExpense.findMany({
              where: { active: true },
              orderBy: [{ dayOfMonth: "asc" }, { createdAt: "asc" }],
            })
          : Promise.resolve([]),
        // Phải thu Apple TOÀN BỘ (không theo kỳ): khoản mua cuối tháng này
        // Apple chuyển ở tháng sau nữa — xem kỳ nào cũng phải thấy đủ.
        // Bảng sổ quỹ nhỏ (vài chục dòng/tháng) — đọc thẳng để gom theo đợt chuyển dự kiến.
        prisma.platformLedgerEntry.findMany({
          where: APPLE_RECEIVABLE_WHERE,
          select: { occurredAt: true, amount: true },
          orderBy: { occurredAt: "asc" },
        }),
      ]);
      const appleItems = appleAll.map((a) => ({ occurredAt: a.occurredAt, amount: toNumber(a.amount) }));
      const cash = ledgerCashTotals(
        entries.map((e) => ({
          direction: e.direction,
          amount: toNumber(e.amount),
          packagePayment: e.packagePayment,
          appleSettlementId: e.appleSettlementId,
        }))
      );
      let pendingInvoices = 0;
      // Cơ cấu CHI theo khoản mục trong tháng — để kế toán thấy tiền ra nằm ở
      // đâu (thuê VP / lương / phần mềm...) thay vì một cục "Khoản khác".
      const byCategory = new Map<string, number>();
      for (const e of entries) {
        if (e.direction === LedgerDirection.OUT) {
          const key = ledgerExpenseCategory(e);
          byCategory.set(key, (byCategory.get(key) ?? 0) + toNumber(e.amount));
        }
        if (e.invoiceStatus === LedgerInvoiceStatus.PENDING) pendingInvoices += 1;
      }
      // Checklist chi phí cố định của THÁNG ĐANG XEM: mỗi danh mục ghép với bút
      // toán đã ghi trong tháng (nếu có) — chưa ghi thì frontend nhắc.
      const loggedByRecurring = new Map<string, (typeof entries)[number]>();
      for (const e of entries) {
        if (e.recurringExpenseId && !loggedByRecurring.has(e.recurringExpenseId)) {
          loggedByRecurring.set(e.recurringExpenseId, e);
        }
      }
      const recurring = recurringList.map((r) => {
        const logged = loggedByRecurring.get(r.id);
        return {
          id: r.id,
          name: r.name,
          category: r.category,
          vendorName: r.vendorName,
          expectedAmount: toNumber(r.expectedAmount),
          dayOfMonth: r.dayOfMonth,
          note: r.note,
          loggedEntry: logged
            ? { id: logged.id, amount: toNumber(logged.amount), occurredAt: logged.occurredAt }
            : null,
        };
      });
      res.json({
        from,
        to,
        month,
        // in/out/net = tiền ĐÃ vào/ra tài khoản. Khoản App Store tách riêng.
        totals: {
          in: cash.in,
          out: cash.out,
          net: cash.net,
          pendingInvoices,
          appleAwaitingInPeriod: cash.appleAwaiting,
        },
        appleReceivable: {
          amount: appleItems.reduce((s, a) => s + a.amount, 0),
          count: appleItems.length,
          oldestAt: appleItems[0]?.occurredAt ?? null,
          // Đợt Apple chuyển dự kiến (ƯỚC — services/apple-receivable.ts), sớm trước.
          payouts: groupApplePayouts(appleItems),
        },
        byCategory: [...byCategory.entries()]
          .map(([key, out]) => ({ key, out }))
          .sort((a, b) => b.out - a.out),
        recurring,
        entries: entries.map(({ packagePayment, ...e }) => {
          const probe = { direction: e.direction, amount: 0, packagePayment, appleSettlementId: e.appleSettlementId };
          const awaitingApple = isAppleReceivable(probe);
          return {
            ...e,
            amount: toNumber(e.amount),
            // Khoản BÁN qua App Store (doanh thu + hóa đơn, không phải tiền quỹ).
            appleSale: isAppleSale(probe),
            awaitingApple,
            applePayout: awaitingApple ? estimateApplePayout(e.occurredAt) : null,
            // Khoản thu gói do HQ TỰ BẤM xác nhận (không phải payOS / Apple tự ghi) và
            // chưa có hóa đơn → hiện nút "Hủy ghi nhận" (services/void-package-payment.ts
            // kiểm lại đầy đủ khi bấm).
            voidablePayment:
              packagePayment?.method === "BANK_TRANSFER" &&
              packagePayment.kind === "PLAN" &&
              Boolean(packagePayment.confirmedById) &&
              e.invoiceStatus !== LedgerInvoiceStatus.ISSUED &&
              !e.einvoiceTransactionId &&
              !e.invoiceNo,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/ledger — GHI TAY một bút toán (phiếu thu/chi).
// Body: { direction, source, amount, note?, customerEmail?, occurredAt?,
//         invoiceStatus?, invoiceNo?,
//         // riêng phiếu CHI (direction=OUT):
//         expenseCategory?, vendorName?, vendorTaxCode?, inputInvoiceNo?,
//         paymentMethod?, recurringExpenseId? }
// REFERRAL_PAYOUT không ghi tay được — nguồn đó chỉ tự sinh từ duyệt lệnh rút.
router.post(
  "/finance/ledger",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const {
        direction,
        source,
        amount,
        note,
        customerEmail,
        occurredAt,
        invoiceStatus,
        invoiceNo,
        expenseCategory,
        vendorName,
        vendorTaxCode,
        inputInvoiceNo,
        paymentMethod,
        recurringExpenseId,
      } = req.body ?? {};

      if (!(Object.values(LedgerDirection) as string[]).includes(direction)) {
        res.status(400).json({ error: "Chiều dòng tiền không hợp lệ (IN/OUT)" });
        return;
      }
      if (
        !(Object.values(LedgerSource) as string[]).includes(source) ||
        source === LedgerSource.REFERRAL_PAYOUT
      ) {
        res.status(400).json({ error: "Nguồn bút toán không hợp lệ" });
        return;
      }
      const value = Math.floor(Number(amount));
      if (!Number.isFinite(value) || value <= 0) {
        res.status(400).json({ error: "Số tiền phải là số dương" });
        return;
      }
      const when = occurredAt ? new Date(occurredAt) : new Date();
      if (Number.isNaN(when.getTime())) {
        res.status(400).json({ error: "Ngày phát sinh không hợp lệ" });
        return;
      }
      let customerId: string | null = null;
      if (typeof customerEmail === "string" && customerEmail.trim()) {
        const customer = await prisma.user.findFirst({
          where: { email: customerEmail.trim().toLowerCase(), ownerId: null },
          select: { id: true },
        });
        if (!customer) {
          res.status(400).json({ error: "Không tìm thấy chủ shop với email này" });
          return;
        }
        customerId = customer.id;
      }
      // Nghĩa vụ hóa đơn: khoản THU mặc định PENDING (phải xuất), khoản CHI = NONE.
      const invStatus = (Object.values(LedgerInvoiceStatus) as string[]).includes(invoiceStatus)
        ? (invoiceStatus as LedgerInvoiceStatus)
        : direction === LedgerDirection.IN
          ? LedgerInvoiceStatus.PENDING
          : LedgerInvoiceStatus.NONE;

      // Khoản mục + chứng từ đầu vào — chỉ có nghĩa với phiếu CHI.
      const isOut = direction === LedgerDirection.OUT;
      let category: string | null = null;
      if (isOut) {
        if (
          expenseCategory !== undefined &&
          (!(HQ_EXPENSE_CATEGORY_KEYS as readonly string[]).includes(expenseCategory) ||
            expenseCategory === "REFERRAL")
        ) {
          res.status(400).json({ error: "Khoản mục chi không hợp lệ" });
          return;
        }
        category = expenseCategory ?? "OTHER_EXPENSE";
      }
      if (
        paymentMethod !== undefined &&
        !(HQ_PAYMENT_METHODS as readonly string[]).includes(paymentMethod)
      ) {
        res.status(400).json({ error: "Hình thức thanh toán không hợp lệ (BANK/CASH)" });
        return;
      }
      let recurringId: string | null = null;
      if (isOut && typeof recurringExpenseId === "string" && recurringExpenseId) {
        const recurring = await prisma.platformRecurringExpense.findUnique({
          where: { id: recurringExpenseId },
          select: { id: true },
        });
        if (!recurring) {
          res.status(400).json({ error: "Không tìm thấy khoản chi cố định này" });
          return;
        }
        recurringId = recurring.id;
      }
      const cleanText = (v: unknown) =>
        typeof v === "string" && v.trim() ? v.trim() : null;

      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { fullName: true },
      });
      const entry = await prisma.platformLedgerEntry.create({
        data: {
          direction: direction as LedgerDirection,
          source: source as LedgerSource,
          amount: value,
          note: typeof note === "string" && note.trim() ? note.trim() : null,
          customerId,
          occurredAt: when,
          invoiceStatus: invStatus,
          invoiceNo:
            typeof invoiceNo === "string" && invoiceNo.trim() ? invoiceNo.trim() : null,
          expenseCategory: category,
          vendorName: isOut ? cleanText(vendorName) : null,
          vendorTaxCode: isOut ? cleanText(vendorTaxCode) : null,
          inputInvoiceNo: isOut ? cleanText(inputInvoiceNo) : null,
          paymentMethod: isOut ? ((paymentMethod as string | undefined) ?? "BANK") : null,
          recurringExpenseId: recurringId,
          createdById: req.userId!,
          createdByName: actor?.fullName ?? "(không rõ)",
        },
        select: LEDGER_SELECT,
      });

      await writeAuditLog(req, {
        action: "ledger.create",
        targetUserId: customerId,
        detail: {
          direction,
          source,
          amount: value,
          note: entry.note,
          occurredAt: when.toISOString(),
          expenseCategory: category,
        },
      });
      res.status(201).json({ entry: { ...entry, amount: toNumber(entry.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/admin/finance/ledger/:id — sửa bút toán. Bút toán TỰ SINH (từ
// lệnh rút) chỉ sửa được diễn giải; bút toán ghi tay sửa được mọi trường.
router.patch(
  "/finance/ledger/:id",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const {
        note,
        invoiceStatus,
        invoiceNo,
        occurredAt,
        amount,
        expenseCategory,
        vendorName,
        vendorTaxCode,
        inputInvoiceNo,
        paymentMethod,
      } = req.body ?? {};
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          direction: true,
          withdrawalRequestId: true,
          packagePaymentId: true,
          appleSettlementId: true,
        },
      });
      if (!entry) {
        res.status(404).json({ error: "Không tìm thấy bút toán" });
        return;
      }
      // Bút toán do đợt Apple chuyển sinh ra: số liệu khóa theo đợt — sai thì hủy cả đợt.
      if (
        entry.appleSettlementId !== null &&
        entry.packagePaymentId === null &&
        Object.keys(req.body ?? {}).some((k) => k !== "note")
      ) {
        res.status(400).json({
          error: "Bút toán tự sinh từ đợt Apple chuyển — chỉ sửa được diễn giải; nhập sai thì hủy cả đợt",
        });
        return;
      }
      const expenseFieldTouched =
        expenseCategory !== undefined ||
        vendorName !== undefined ||
        vendorTaxCode !== undefined ||
        inputInvoiceNo !== undefined ||
        paymentMethod !== undefined;
      // Khoản mục/chứng từ đầu vào chỉ tồn tại trên phiếu CHI ghi tay.
      if (expenseFieldTouched && entry.direction !== LedgerDirection.OUT) {
        res.status(400).json({ error: "Khoản mục chi chỉ áp dụng cho phiếu CHI" });
        return;
      }
      if (
        entry.withdrawalRequestId !== null &&
        (invoiceStatus !== undefined || invoiceNo !== undefined || occurredAt !== undefined || amount !== undefined || expenseFieldTouched)
      ) {
        res.status(400).json({
          error: "Bút toán tự sinh từ lệnh rút — chỉ sửa được diễn giải; nguồn sự thật là lệnh rút",
        });
        return;
      }
      // Bút toán thu phí gói tự sinh: số tiền/ngày theo chứng từ thanh toán,
      // nhưng kế toán VẪN phải đánh dấu hóa đơn đã xuất được (nghĩa vụ hóa đơn
      // nằm trên sổ) — nên chỉ khóa amount + occurredAt.
      if (entry.packagePaymentId !== null && (occurredAt !== undefined || amount !== undefined)) {
        res.status(400).json({
          error:
            "Bút toán tự sinh từ thanh toán gói — số tiền/ngày theo chứng từ thanh toán, chỉ sửa được diễn giải và hóa đơn",
        });
        return;
      }

      const patch: Prisma.PlatformLedgerEntryUpdateInput = {};
      if (note !== undefined) {
        if (note !== null && typeof note !== "string") {
          res.status(400).json({ error: "Diễn giải không hợp lệ" });
          return;
        }
        patch.note = note === null || note.trim() === "" ? null : note.trim();
      }
      if (invoiceStatus !== undefined) {
        if (!(Object.values(LedgerInvoiceStatus) as string[]).includes(invoiceStatus)) {
          res.status(400).json({ error: "Trạng thái hóa đơn không hợp lệ" });
          return;
        }
        patch.invoiceStatus = invoiceStatus as LedgerInvoiceStatus;
      }
      if (invoiceNo !== undefined) {
        patch.invoiceNo =
          typeof invoiceNo === "string" && invoiceNo.trim() ? invoiceNo.trim() : null;
      }
      if (occurredAt !== undefined) {
        const when = new Date(occurredAt);
        if (Number.isNaN(when.getTime())) {
          res.status(400).json({ error: "Ngày phát sinh không hợp lệ" });
          return;
        }
        patch.occurredAt = when;
      }
      if (amount !== undefined) {
        const value = Math.floor(Number(amount));
        if (!Number.isFinite(value) || value <= 0) {
          res.status(400).json({ error: "Số tiền phải là số dương" });
          return;
        }
        patch.amount = value;
      }
      if (expenseCategory !== undefined) {
        if (
          !(HQ_EXPENSE_CATEGORY_KEYS as readonly string[]).includes(expenseCategory) ||
          expenseCategory === "REFERRAL"
        ) {
          res.status(400).json({ error: "Khoản mục chi không hợp lệ" });
          return;
        }
        patch.expenseCategory = expenseCategory;
      }
      if (paymentMethod !== undefined) {
        if (!(HQ_PAYMENT_METHODS as readonly string[]).includes(paymentMethod)) {
          res.status(400).json({ error: "Hình thức thanh toán không hợp lệ (BANK/CASH)" });
          return;
        }
        patch.paymentMethod = paymentMethod;
      }
      const patchText = (v: unknown) =>
        typeof v === "string" && v.trim() ? v.trim() : null;
      if (vendorName !== undefined) patch.vendorName = patchText(vendorName);
      if (vendorTaxCode !== undefined) patch.vendorTaxCode = patchText(vendorTaxCode);
      if (inputInvoiceNo !== undefined) patch.inputInvoiceNo = patchText(inputInvoiceNo);

      const updated = await prisma.platformLedgerEntry.update({
        where: { id: entry.id },
        data: patch,
        select: LEDGER_SELECT,
      });
      // HQ tự quyết hóa đơn của dòng thu (không cần / đã lập tay) trong khi tờ
      // nháp của máy còn chờ ký trên meinvoice.vn → xóa nháp kẻo ký thành tờ thừa.
      if (
        invoiceStatus !== undefined &&
        invoiceStatus !== LedgerInvoiceStatus.PENDING &&
        !updated.einvoiceTransactionId
      ) {
        void cleanupHqWebDraft(entry.id);
      }
      await writeAuditLog(req, {
        action: "ledger.update",
        targetUserId: updated.customer?.id ?? null,
        detail: JSON.parse(JSON.stringify({ id: entry.id, ...req.body })),
      });
      res.json({ entry: { ...updated, amount: toNumber(updated.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/finance/ledger/:id — chỉ xoá được bút toán GHI TAY (nhập
// nhầm); bút toán tự sinh sống chết theo lệnh rút, không xoá lẻ.
router.delete(
  "/finance/ledger/:id",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          direction: true,
          source: true,
          amount: true,
          note: true,
          withdrawalRequestId: true,
          packagePaymentId: true,
          appleSettlementId: true,
        },
      });
      if (!entry) {
        res.status(404).json({ error: "Không tìm thấy bút toán" });
        return;
      }
      if (entry.withdrawalRequestId !== null) {
        res.status(400).json({ error: "Bút toán tự sinh từ lệnh rút — không xoá được" });
        return;
      }
      if (entry.appleSettlementId !== null) {
        res.status(400).json({ error: "Bút toán thuộc đợt Apple chuyển — hủy cả đợt thay vì xoá lẻ" });
        return;
      }
      if (entry.packagePaymentId !== null) {
        res.status(400).json({ error: "Bút toán tự sinh từ thanh toán gói — không xoá được" });
        return;
      }
      await prisma.platformLedgerEntry.delete({ where: { id: entry.id } });
      await writeAuditLog(req, {
        action: "ledger.delete",
        detail: {
          direction: entry.direction,
          source: entry.source,
          amount: toNumber(entry.amount),
          note: entry.note,
        },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/finance/ledger/:id/void-payment — XEM TRƯỚC việc hủy ghi nhận một
// khoản thu gói do HQ bấm xác nhận tay (ghi trùng với payOS / ghi nhầm): hạn gói
// của khách trước → sau, tờ nháp hóa đơn, hoa hồng giới thiệu. Không đổi gì.
router.get(
  "/finance/ledger/:id/void-payment",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      res.json({ preview: await previewVoidPackagePayment(String(req.params.id)) });
    } catch (err) {
      if (err instanceof VoidPaymentError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      next(err);
    }
  }
);

// POST /api/admin/finance/ledger/:id/void-payment — HỦY GHI NHẬN: xóa tờ nháp trên
// meinvoice.vn + trả hạn gói + xóa bút toán và chứng từ + thu hồi hoa hồng. Toàn bộ
// khoản bị gỡ được chép vào nhật ký thao tác (chứng từ đã xóa không còn chỗ nào khác).
router.post(
  "/finance/ledger/:id/void-payment",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const done = await voidPackagePayment(String(req.params.id));
      await writeAuditLog(req, {
        action: "subscription.payment.void",
        targetUserId: done.customer?.id ?? null,
        targetLabel: done.customer
          ? `${done.customer.fullName} (${done.customer.email ?? done.customer.id})`
          : null,
        detail: JSON.parse(JSON.stringify(done)),
      });
      res.json({ ok: true, done });
    } catch (err) {
      if (err instanceof VoidPaymentError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      next(err);
    }
  }
);

// ============================================================
// ĐỢT APPLE CHUYỂN TIỀN (lát B phải thu Apple, 17/11/2026 — services/apple-settlement.ts)
// ============================================================

// GET /api/admin/finance/apple-receivables — khoản bán qua App Store còn chờ Apple chuyển.
router.get(
  "/finance/apple-receivables",
  requirePlatformPermission("hq.finance"),
  async (_req, res, next) => {
    try {
      const items = await listAppleReceivables();
      res.json({
        items: items.map((i) => ({ ...i, applePayout: estimateApplePayout(i.occurredAt) })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/apple-settlements — ghi nhận một lần Apple chuyển tiền.
// Body: { entryIds[], receivedOn "yyyy-mm-dd", bankAmount, taxWithheldAmount?,
//         bankRef?, reportRef?, note?, dryRun? } — dryRun=true chỉ tính, không ghi.
router.post(
  "/finance/apple-settlements",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const { entryIds, receivedOn, bankAmount, taxWithheldAmount, bankRef, reportRef, note, dryRun } =
        req.body ?? {};
      if (!Array.isArray(entryIds)) {
        res.status(400).json({ error: "Chưa chọn khoản bán nào" });
        return;
      }
      const bank = Math.round(Number(bankAmount));
      const tax = taxWithheldAmount === undefined || taxWithheldAmount === "" ? 0 : Math.round(Number(taxWithheldAmount));
      if (dryRun) {
        const rows = await prisma.platformLedgerEntry.findMany({
          where: { ...APPLE_RECEIVABLE_WHERE, id: { in: entryIds.filter((x: unknown) => typeof x === "string") } },
          select: { amount: true },
        });
        res.json({ math: computeSettlement(rows.reduce((s, r) => s + toNumber(r.amount), 0), bank, tax) });
        return;
      }
      const actor = await prisma.user.findUnique({ where: { id: req.userId! }, select: { fullName: true } });
      const result = await createAppleSettlement({
        entryIds,
        receivedOn: String(receivedOn ?? ""),
        bankAmount: bank,
        taxWithheldAmount: tax,
        bankRef,
        reportRef,
        note,
        actorId: req.userId!,
        actorName: actor?.fullName ?? "(không rõ)",
      });
      await writeAuditLog(req, {
        action: "ledger.apple_settlement.create",
        detail: {
          settlementId: result.settlement.id,
          receivedOn,
          saleCount: result.saleCount,
          gross: result.math.gross,
          bank: result.math.bank,
          commission: result.math.commission,
          tax: result.math.tax,
          bankRef: result.settlement.bankRef,
          reportRef: result.settlement.reportRef,
        },
      });
      res.status(201).json({ id: result.settlement.id, math: result.math, saleCount: result.saleCount });
    } catch (err) {
      if (err instanceof AppleSettlementError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      next(err);
    }
  }
);

// DELETE /api/admin/finance/apple-settlements/:id — hủy đợt nhập sai.
router.delete(
  "/finance/apple-settlements/:id",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const r = await cancelAppleSettlement(String(req.params.id));
      await writeAuditLog(req, {
        action: "ledger.apple_settlement.cancel",
        detail: {
          settlementId: r.settlement.id,
          receivedAt: r.settlement.receivedAt.toISOString(),
          gross: toNumber(r.settlement.grossAmount),
          bank: toNumber(r.settlement.bankAmount),
          removedEntries: r.removedEntries,
          reopenedSales: r.reopenedSales,
        },
      });
      res.json({ ok: true, removedEntries: r.removedEntries, reopenedSales: r.reopenedSales });
    } catch (err) {
      if (err instanceof AppleSettlementError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      next(err);
    }
  }
);

// ============================================================
// CHI PHÍ CỐ ĐỊNH HÀNG THÁNG (tab Sổ quỹ HQ — lá hq.finance): danh mục các
// khoản chi lặp lại (thuê VP, lương, bảo hiểm, phần mềm AI...). Chỉ là
// DANH MỤC NHẮC — trạng thái đã chi/chưa chi của từng tháng suy ra từ bút
// toán có recurringExpenseId trong tháng đó (trả kèm GET /finance/ledger).
// ============================================================

/** Đọc + validate body danh mục chi cố định (dùng chung POST/PATCH). */
function parseRecurringBody(body: Record<string, unknown>, partial: boolean) {
  const out: {
    name?: string;
    category?: string;
    vendorName?: string | null;
    expectedAmount?: number;
    dayOfMonth?: number;
    note?: string | null;
    active?: boolean;
  } = {};
  const { name, category, vendorName, expectedAmount, dayOfMonth, note, active } = body;
  if (name !== undefined || !partial) {
    if (typeof name !== "string" || !name.trim()) return { error: "Tên khoản chi không được trống" };
    out.name = name.trim();
  }
  if (category !== undefined || !partial) {
    if (
      typeof category !== "string" ||
      !(HQ_EXPENSE_CATEGORY_KEYS as readonly string[]).includes(category) ||
      category === "REFERRAL"
    ) {
      return { error: "Khoản mục chi không hợp lệ" };
    }
    out.category = category;
  }
  if (expectedAmount !== undefined || !partial) {
    const value = Math.floor(Number(expectedAmount));
    if (!Number.isFinite(value) || value <= 0) return { error: "Số tiền dự kiến phải là số dương" };
    out.expectedAmount = value;
  }
  if (dayOfMonth !== undefined || !partial) {
    const day = Math.floor(Number(dayOfMonth ?? 5));
    if (!Number.isFinite(day) || day < 1 || day > 28) {
      return { error: "Hạn chi hàng tháng phải từ ngày 1 đến 28" };
    }
    out.dayOfMonth = day;
  }
  if (vendorName !== undefined) {
    out.vendorName = typeof vendorName === "string" && vendorName.trim() ? vendorName.trim() : null;
  }
  if (note !== undefined) {
    out.note = typeof note === "string" && note.trim() ? note.trim() : null;
  }
  if (active !== undefined) {
    if (typeof active !== "boolean") return { error: "Trạng thái active không hợp lệ" };
    out.active = active;
  }
  return { data: out };
}

// GET /api/admin/finance/recurring-expenses — toàn bộ danh mục (kể cả tạm ngưng).
router.get(
  "/finance/recurring-expenses",
  requirePlatformPermission("hq.finance"),
  async (_req, res, next) => {
    try {
      const items = await prisma.platformRecurringExpense.findMany({
        orderBy: [{ active: "desc" }, { dayOfMonth: "asc" }, { createdAt: "asc" }],
      });
      res.json({
        items: items.map((r) => ({ ...r, expectedAmount: toNumber(r.expectedAmount) })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/recurring-expenses — thêm một khoản chi cố định.
router.post(
  "/finance/recurring-expenses",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const parsed = parseRecurringBody(req.body ?? {}, false);
      if ("error" in parsed) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const item = await prisma.platformRecurringExpense.create({
        data: {
          name: parsed.data.name!,
          category: parsed.data.category!,
          expectedAmount: parsed.data.expectedAmount!,
          dayOfMonth: parsed.data.dayOfMonth!,
          vendorName: parsed.data.vendorName ?? null,
          note: parsed.data.note ?? null,
        },
      });
      await writeAuditLog(req, {
        action: "ledger.recurring.create",
        detail: { name: item.name, category: item.category, expectedAmount: toNumber(item.expectedAmount) },
      });
      res.status(201).json({ item: { ...item, expectedAmount: toNumber(item.expectedAmount) } });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/admin/finance/recurring-expenses/:id — sửa / tạm ngưng (active=false).
router.patch(
  "/finance/recurring-expenses/:id",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const existing = await prisma.platformRecurringExpense.findUnique({
        where: { id: req.params.id },
        select: { id: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Không tìm thấy khoản chi cố định" });
        return;
      }
      const parsed = parseRecurringBody(req.body ?? {}, true);
      if ("error" in parsed) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const item = await prisma.platformRecurringExpense.update({
        where: { id: existing.id },
        data: parsed.data,
      });
      await writeAuditLog(req, {
        action: "ledger.recurring.update",
        detail: JSON.parse(JSON.stringify({ id: existing.id, ...req.body })),
      });
      res.json({ item: { ...item, expectedAmount: toNumber(item.expectedAmount) } });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/finance/recurring-expenses/:id — xoá hẳn khỏi danh mục.
// Bút toán đã ghi KHÔNG mất gì: khoản mục/NCC đã copy lên từng bút toán,
// FK recurringExpenseId chỉ SetNull.
router.delete(
  "/finance/recurring-expenses/:id",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const existing = await prisma.platformRecurringExpense.findUnique({
        where: { id: req.params.id },
        select: { id: true, name: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Không tìm thấy khoản chi cố định" });
        return;
      }
      await prisma.platformRecurringExpense.delete({ where: { id: existing.id } });
      await writeAuditLog(req, {
        action: "ledger.recurring.delete",
        detail: { name: existing.name },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// CHECKLIST LỊCH THUẾ (tab Lịch thuế /admin/finance — lá hq.finance):
// đánh dấu từng mốc thủ tục thuế của CHÍNH công ty Hubsell là đã xử lý.
// Danh mục mốc là dữ liệu TĨNH phía frontend; backend chỉ giữ trạng thái
// theo itemKey để mọi người trong HQ cùng thấy (không lưu localStorage).
// ============================================================

const TAX_CHECK_KEY_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

// GET /api/admin/finance/tax-checklist — toàn bộ mốc đã đánh dấu.
router.get(
  "/finance/tax-checklist",
  requirePlatformPermission("hq.finance"),
  async (_req, res, next) => {
    try {
      const items = await prisma.platformTaxCheckItem.findMany({
        select: { itemKey: true, doneAt: true, doneByName: true },
      });
      res.json({ items });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/finance/tax-checklist/:itemKey — body { done: boolean }.
// done=true upsert (bấm lại không nhân đôi), done=false xoá dấu.
router.put(
  "/finance/tax-checklist/:itemKey",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const itemKey = req.params.itemKey;
      if (!TAX_CHECK_KEY_RE.test(itemKey)) {
        res.status(400).json({ error: "Mã mốc không hợp lệ" });
        return;
      }
      const done = req.body?.done === true;
      if (done) {
        const actor = await prisma.user.findUnique({
          where: { id: req.userId! },
          select: { fullName: true },
        });
        const item = await prisma.platformTaxCheckItem.upsert({
          where: { itemKey },
          create: {
            itemKey,
            doneById: req.userId!,
            doneByName: actor?.fullName ?? "(không rõ)",
          },
          update: {},
          select: { itemKey: true, doneAt: true, doneByName: true },
        });
        await writeAuditLog(req, {
          action: "taxcal.check",
          detail: { itemKey },
        });
        res.json({ item });
        return;
      }
      await prisma.platformTaxCheckItem.deleteMany({ where: { itemKey } });
      await writeAuditLog(req, {
        action: "taxcal.uncheck",
        detail: { itemKey },
      });
      res.json({ item: null });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// HĐĐT CỦA CHÍNH HUBSELL (tab Sổ quỹ HQ): cấu hình meInvoice công ty (singleton
// platform_invoice_config — CHỈ chủ nền tảng vì chứa mật khẩu) + xuất hóa đơn
// cho bút toán THU (hq.finance). Tầng client meInvoice tái dùng của tenant;
// chốt an toàn MISA_ALLOW_PUBLISH vẫn gác publish như mọi luồng khác.
// ============================================================

/** Bản ghi cấu hình duy nhất (tạo rỗng nếu chưa có) — dùng chung với luồng tự xuất. */
const hqInvoiceConfigRow = getPlatformInvoiceConfigRow;

/** Che trường mật — GET không bao giờ trả mật khẩu, chỉ báo đã lưu hay chưa. */
function maskHqInvoiceConfig(row: Awaited<ReturnType<typeof hqInvoiceConfigRow>>) {
  const { meinvoicePassword, esignSecretKey, esignPassword, ...rest } = row;
  return {
    ...rest,
    hasMeinvoicePassword: Boolean(meinvoicePassword),
    hasEsignSecretKey: Boolean(esignSecretKey),
    hasEsignPassword: Boolean(esignPassword),
  };
}

// GET /api/admin/finance/invoice-config — cấu hình (đã che mật khẩu) + trạng
// thái sẵn sàng. Mở cho hq.finance để dialog xuất HĐ biết thiếu gì; sửa/test
// vẫn chỉ chủ nền tảng.
router.get(
  "/finance/invoice-config",
  requirePlatformPermission("hq.finance"),
  async (_req, res, next) => {
    try {
      const row = await hqInvoiceConfigRow();
      res.json({
        config: maskHqInvoiceConfig(row),
        missing: standardConfigMissing(hqStandardConfig(row)),
        publishAllowed: isPublishAllowed(),
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/finance/invoice-config — cập nhật. Trường mật khẩu chỉ ghi đè
// khi gửi chuỗi KHÔNG rỗng (form để trống = giữ giá trị cũ).
router.put(
  "/finance/invoice-config",
  requirePlatformAdmin,
  async (req: AuthRequest, res, next) => {
    try {
      const b = req.body ?? {};
      const text = (v: unknown) =>
        typeof v === "string" ? v.trim() || null : undefined;

      const taxCode = text(b.taxCode);
      if (taxCode && !TAX_CODE_RE.test(taxCode)) {
        res.status(400).json({ error: "MST không hợp lệ (10/12/13 số)" });
        return;
      }
      const invoicePattern = text(b.invoicePattern);
      if (invoicePattern && !INVOICE_PATTERN_RE.test(invoicePattern)) {
        res.status(400).json({ error: "Mẫu số không hợp lệ (1/2/5/6)" });
        return;
      }
      const invoiceSeries = text(b.invoiceSeries)?.toUpperCase();
      if (invoiceSeries && !INVOICE_SERIES_RE.test(invoiceSeries)) {
        res.status(400).json({ error: 'Ký hiệu không hợp lệ (7 ký tự, VD "1C26THB")' });
        return;
      }
      if (b.signMethod !== undefined && !["USB_TOKEN", "ESIGN_CLOUD", "HSM"].includes(b.signMethod)) {
        res.status(400).json({ error: "signMethod không hợp lệ" });
        return;
      }
      if (b.vatMode !== undefined && !isHqVatMode(b.vatMode)) {
        res.status(400).json({ error: "vatMode không hợp lệ (KCT/0/5/8/10)" });
        return;
      }
      if (b.autoIssueEnabled !== undefined && typeof b.autoIssueEnabled !== "boolean") {
        res.status(400).json({ error: "autoIssueEnabled phải là true/false" });
        return;
      }
      if (b.autoEmailEnabled !== undefined && typeof b.autoEmailEnabled !== "boolean") {
        res.status(400).json({ error: "autoEmailEnabled phải là true/false" });
        return;
      }

      const row = await hqInvoiceConfigRow();
      // Mốc tự xuất (autoIssueEnabledAt): HQ chọn được ngày "áp dụng cho khoản
      // thu phát sinh từ" (autoIssueFrom, ISO) — VD lùi về sáng nay để xuất
      // luôn cho khách vừa mua trước khi bật. Không chọn: chuyển TẮT → BẬT lấy
      // "bây giờ"; tắt công tắc thì xóa mốc. Mốc không được ở tương lai.
      let autoIssueEnabledAt: Date | null | undefined;
      if (b.autoIssueEnabled === false) {
        autoIssueEnabledAt = null;
      } else if (typeof b.autoIssueFrom === "string" && b.autoIssueFrom.trim()) {
        const from = new Date(b.autoIssueFrom);
        if (Number.isNaN(from.getTime()) || from.getTime() > Date.now() + 60_000) {
          res.status(400).json({ error: "Ngày áp dụng tự xuất không hợp lệ (không được ở tương lai)" });
          return;
        }
        autoIssueEnabledAt = from;
      } else if (b.autoIssueEnabled === true && !row.autoIssueEnabled) {
        autoIssueEnabledAt = new Date();
      }
      // Để trống = giữ nguyên (undefined); có nhập = MÃ HÓA trước khi ghi DB.
      const secret = (field: PlatformInvoiceSecretField, v: unknown) =>
        typeof v === "string" && v.trim()
          ? (encryptPlatformInvoiceSecret(field, v.trim()) ?? undefined)
          : undefined;
      const updated = await prisma.platformInvoiceConfig.update({
        where: { id: row.id },
        data: {
          taxCode,
          companyName: text(b.companyName),
          companyAddress: text(b.companyAddress),
          invoicePattern,
          invoiceSeries,
          meinvoiceUsername: text(b.meinvoiceUsername),
          meinvoicePassword: secret("meinvoicePassword", b.meinvoicePassword),
          signMethod: b.signMethod,
          esignClientId: text(b.esignClientId),
          esignSecretKey: secret("esignSecretKey", b.esignSecretKey),
          esignUsername: text(b.esignUsername),
          esignPassword: secret("esignPassword", b.esignPassword),
          certSerial: text(b.certSerial),
          vatMode: b.vatMode,
          autoIssueEnabled: b.autoIssueEnabled,
          autoIssueEnabledAt,
          autoEmailEnabled: b.autoEmailEnabled,
        },
      });
      await writeAuditLog(req, {
        action: "hq-invoice.config-update",
        detail: {
          taxCode: updated.taxCode,
          invoiceSeries: updated.invoiceSeries,
          autoIssueEnabled: updated.autoIssueEnabled,
          autoEmailEnabled: updated.autoEmailEnabled,
        },
      });
      res.json({
        config: maskHqInvoiceConfig(updated),
        missing: standardConfigMissing(hqStandardConfig(updated)),
        publishAllowed: isPublishAllowed(),
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/invoice-config/test — thử lấy token meInvoice.
router.post(
  "/finance/invoice-config/test",
  requirePlatformAdmin,
  async (_req, res) => {
    try {
      const row = await hqInvoiceConfigRow();
      const result = await testStandardConnection(hqStandardConfig(row));
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        error: `Kết nối meInvoice thất bại: ${(err as Error).message}`,
      });
    }
  }
);

// POST /api/admin/finance/ledger/:id/issue-invoice — xuất HĐĐT cho bút toán
// THU. Body: { buyerName, buyerTaxCode?, buyerAddress?, buyerEmail?, itemName }.
// Số tiền hóa đơn = ĐÚNG amount của bút toán (không cho sửa lệch sổ).
router.post(
  "/finance/ledger/:id/issue-invoice",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          direction: true,
          amount: true,
          invoiceStatus: true,
          einvoiceTransactionId: true,
        },
      });
      if (!entry) {
        res.status(404).json({ error: "Không tìm thấy bút toán" });
        return;
      }
      if (entry.direction !== LedgerDirection.IN) {
        res.status(400).json({ error: "Chỉ xuất hóa đơn cho khoản THU" });
        return;
      }
      if (entry.invoiceStatus === LedgerInvoiceStatus.ISSUED) {
        res.status(400).json({ error: "Khoản thu này đã có hóa đơn" });
        return;
      }

      const buyerName =
        typeof req.body?.buyerName === "string" ? req.body.buyerName.trim() : "";
      const itemName =
        typeof req.body?.itemName === "string" ? req.body.itemName.trim() : "";
      if (!buyerName || !itemName) {
        res.status(400).json({ error: "Thiếu tên người mua hoặc nội dung dòng hóa đơn" });
        return;
      }
      const buyerTaxCode =
        typeof req.body?.buyerTaxCode === "string" ? req.body.buyerTaxCode.trim() : "";
      if (buyerTaxCode && !TAX_CODE_RE.test(buyerTaxCode)) {
        res.status(400).json({ error: "MST người mua không hợp lệ" });
        return;
      }

      const row = await hqInvoiceConfigRow();
      const cfg = hqStandardConfig(row);
      const missing = standardConfigMissing(cfg);
      if (missing.length > 0) {
        res.status(400).json({
          error: `Chưa cấu hình meInvoice của Hubsell — thiếu: ${missing.join(", ")}`,
        });
        return;
      }

      const input = buildHqInvoiceInput({
        refId: `HQLEDGER-${entry.id}`,
        buyerName,
        buyerTaxCode,
        buyerAddress:
          typeof req.body?.buyerAddress === "string" ? req.body.buyerAddress.trim() : "",
        buyerEmail:
          typeof req.body?.buyerEmail === "string" ? req.body.buyerEmail.trim() : "",
        buyerPhone:
          typeof req.body?.buyerPhone === "string" ? req.body.buyerPhone.trim() : "",
        buyerIdNumber:
          typeof req.body?.buyerIdNumber === "string" ? req.body.buyerIdNumber.trim() : "",
        itemName,
        amount: toNumber(entry.amount),
        vatMode: row.vatMode as HqVatMode,
      });

      // eSign / USB token (08/10/2026): đẩy TỜ NHÁP lên web app meInvoice rồi chờ
      // anh ký trên web — settleHqWebDraft ném lời nhắn chờ (không phải lỗi) sau
      // khi đã lưu người mua; tờ đã ký ở lần trước thì nối số luôn.
      if (usesWebDraft(cfg.signMethod)) {
        const full = await prisma.platformLedgerEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { id: true, invoiceEmailTo: true },
        });
        let message: string | null = null;
        let settled: { invoiceNo: string | null; einvoiceTransactionId: string | null } | null = null;
        try {
          settled = await settleHqWebDraft(
            full as Parameters<typeof settleHqWebDraft>[0],
            input,
            cfg,
            { name: buyerName, taxCode: buyerTaxCode || null, email: input.buyerEmail ?? null }
          );
        } catch (err) {
          const msg = (err as Error).message;
          if (!isWaitingError(msg)) {
            res.status(502).json({ error: msg });
            return;
          }
          message = msg;
        }
        const updated = await prisma.platformLedgerEntry.update({
          where: { id: entry.id },
          data: { einvoiceAutoError: message },
          select: LEDGER_SELECT,
        });
        if (settled?.einvoiceTransactionId && row.autoEmailEnabled) {
          void processHqLedgerInvoice(entry.id, { trigger: "manual", ignoreEligibility: true });
        }
        await writeAuditLog(req, {
          action: "hq-invoice.issue",
          detail: {
            ledgerEntryId: entry.id,
            buyerName,
            amount: toNumber(entry.amount),
            invoiceNo: settled?.invoiceNo ?? null,
            transactionId: settled?.einvoiceTransactionId ?? null,
            webDraft: true,
          },
        });
        res.json({
          entry: { ...updated, amount: toNumber(updated.amount) },
          invoiceNo: settled?.invoiceNo ?? null,
          transactionId: settled?.einvoiceTransactionId ?? null,
          pendingNumber: !settled?.invoiceNo,
          webDraft: !settled?.einvoiceTransactionId,
          message,
        });
        return;
      }

      let published;
      try {
        published = await publishStandardInvoice(input, cfg);
      } catch (err) {
        res.status(502).json({ error: (err as Error).message });
        return;
      }

      // meInvoice có thể cấp số trễ (webhook) — khi đó giữ PENDING kèm
      // TransactionID, kế toán tra trên meInvoice rồi điền số tay vào bút toán.
      const issued = Boolean(published.invoiceNo);
      const updated = await prisma.platformLedgerEntry.update({
        where: { id: entry.id },
        data: {
          einvoiceTransactionId: published.transactionId,
          invoiceBuyerName: buyerName,
          invoiceBuyerTaxCode: buyerTaxCode || null,
          invoiceEmailTo: input.buyerEmail ?? null,
          einvoiceAutoError: null,
          ...(issued
            ? {
                invoiceStatus: LedgerInvoiceStatus.ISSUED,
                invoiceNo: published.invoiceNo,
              }
            : {}),
        },
        select: LEDGER_SELECT,
      });
      // Xuất tay xong cũng gửi PDF cho khách nếu công tắc tự gửi đang bật
      // (fire-and-forget; chưa có số thì worker lấy số rồi gửi sau).
      if (row.autoEmailEnabled && input.buyerEmail) {
        void processHqLedgerInvoice(entry.id, { trigger: "manual", ignoreEligibility: true });
      }
      await writeAuditLog(req, {
        action: "hq-invoice.issue",
        detail: {
          ledgerEntryId: entry.id,
          buyerName,
          amount: toNumber(entry.amount),
          invoiceNo: published.invoiceNo,
          transactionId: published.transactionId,
        },
      });
      res.json({
        entry: { ...updated, amount: toNumber(updated.amount) },
        invoiceNo: published.invoiceNo,
        transactionId: published.transactionId,
        pendingNumber: !issued,
      });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/finance/ledger/:id/invoice-pdf — bản thể hiện PDF (đã ký).
router.get(
  "/finance/ledger/:id/invoice-pdf",
  requirePlatformPermission("hq.finance"),
  async (req, res, next) => {
    try {
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: { invoiceNo: true, einvoiceTransactionId: true },
      });
      if (!entry?.einvoiceTransactionId) {
        res.status(400).json({ error: "Bút toán chưa có hóa đơn xuất qua API" });
        return;
      }
      const row = await hqInvoiceConfigRow();
      const [file] = await downloadInvoiceFiles(
        [entry.einvoiceTransactionId],
        "Pdf",
        hqStandardConfig(row)
      );
      if (!file?.data || file.errorCode) {
        res.status(502).json({
          error: `meInvoice không trả được file (${file?.errorCode ?? "không có dữ liệu"}) — thử lại sau.`,
        });
        return;
      }
      res.json({
        fileName: `hoa-don-${entry.invoiceNo ?? entry.einvoiceTransactionId}.pdf`,
        base64: file.data,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/ledger/:id/auto-invoice — chạy lại luồng tự động
// (phát hành → lấy số → email) cho MỘT bút toán thu phí gói: nút "Thử lại"
// trên Sổ quỹ sau khi HQ sửa nguyên nhân (cấu hình, hồ sơ khách…). Mọi luật ở
// hq-auto-invoice.ts; lỗi trả 200 kèm step=failed để UI hiện đúng lời nhắn.
router.post(
  "/finance/ledger/:id/auto-invoice",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: { id: true, direction: true, packagePaymentId: true, customerId: true },
      });
      if (!entry) {
        res.status(404).json({ error: "Không tìm thấy bút toán" });
        return;
      }
      if (entry.direction !== LedgerDirection.IN) {
        res.status(400).json({ error: "Chỉ xuất hóa đơn cho khoản THU" });
        return;
      }
      if (!entry.packagePaymentId && !entry.customerId) {
        res.status(400).json({
          error: "Bút toán không gắn khách hàng — dùng nút Xuất hóa đơn để nhập người mua tay",
        });
        return;
      }
      const result = await processHqLedgerInvoice(entry.id, {
        trigger: "manual",
        ignoreEligibility: true,
      });
      await writeAuditLog(req, {
        action: "hq-invoice.auto-retry",
        detail: { ledgerEntryId: entry.id, step: result.step, invoiceNo: result.invoiceNo, error: result.error },
      });
      const updated = await prisma.platformLedgerEntry.findUniqueOrThrow({
        where: { id: entry.id },
        select: LEDGER_SELECT,
      });
      res.json({ result, entry: { ...updated, amount: toNumber(updated.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/finance/ledger/:id/send-invoice-email — gửi (lại) email PDF
// hóa đơn cho khách. Body: { to? } — ghi đè địa chỉ nhận (khách đổi email).
router.post(
  "/finance/ledger/:id/send-invoice-email",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const entry = await prisma.platformLedgerEntry.findUnique({
        where: { id: req.params.id },
        select: { id: true, invoiceNo: true, einvoiceTransactionId: true },
      });
      if (!entry) {
        res.status(404).json({ error: "Không tìm thấy bút toán" });
        return;
      }
      if (!entry.einvoiceTransactionId) {
        res.status(400).json({ error: "Bút toán chưa có hóa đơn xuất qua API — không có PDF để gửi" });
        return;
      }
      if (!entry.invoiceNo) {
        res.status(400).json({ error: "Hóa đơn chưa được cấp số — bấm Thử lại để hỏi meInvoice trước" });
        return;
      }
      const to = typeof req.body?.to === "string" ? req.body.to.trim() : "";
      if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        res.status(400).json({ error: "Email nhận không hợp lệ" });
        return;
      }
      const result = await processHqLedgerInvoice(entry.id, {
        trigger: "manual",
        ignoreEligibility: true,
        resendEmail: true,
        emailTo: to || null,
      });
      await writeAuditLog(req, {
        action: "hq-invoice.send-email",
        detail: { ledgerEntryId: entry.id, to: result.emailedTo, step: result.step, error: result.error },
      });
      const updated = await prisma.platformLedgerEntry.findUniqueOrThrow({
        where: { id: entry.id },
        select: LEDGER_SELECT,
      });
      res.json({ result, entry: { ...updated, amount: toNumber(updated.amount) } });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// MARKETING & GIỚI THIỆU (GĐ4 — lá hq.marketing): hiệu quả chương trình
// "Kiếm Tiền Cùng Hubsell" trên toàn hệ thống — dữ liệu THẬT từ ReferralTree
// (User.referredById) + sổ cái hoa hồng.
// ============================================================

// GET /api/admin/marketing — tổng quan + top người giới thiệu.
router.get("/marketing", requirePlatformPermission("hq.marketing"), async (_req, res, next) => {
  try {
    const d30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [totalReferred, referred30d, groups, commissionByUser] = await Promise.all([
      prisma.user.count({ where: { referredById: { not: null } } }),
      prisma.user.count({
        where: { referredById: { not: null }, createdAt: { gte: d30 } },
      }),
      prisma.user.groupBy({
        by: ["referredById"],
        where: { referredById: { not: null } },
        _count: { _all: true },
      }),
      prisma.walletTransaction.groupBy({
        by: ["userId"],
        where: { type: "COMMISSION", status: { not: "REJECTED" } },
        _sum: { amount: true },
      }),
    ]);

    const commissionMap = new Map(
      commissionByUser.map((c) => [c.userId, toNumber(c._sum.amount)])
    );
    // Số nhóm = số người từng giới thiệu được ai đó — nhỏ, sort JS cho gọn.
    const top = groups
      .map((g) => ({ userId: g.referredById!, referredCount: g._count._all }))
      .sort((a, b) => b.referredCount - a.referredCount)
      .slice(0, 10);
    const referrers = await prisma.user.findMany({
      where: { id: { in: top.map((t) => t.userId) } },
      select: { id: true, fullName: true, email: true, referralCode: true },
    });
    const referrerById = new Map(referrers.map((r) => [r.id, r]));

    res.json({
      totalReferred,
      referred30d,
      activeReferrers: groups.length,
      topReferrers: top.map((t) => {
        const u = referrerById.get(t.userId);
        return {
          userId: t.userId,
          fullName: u?.fullName ?? "(đã xoá)",
          email: u?.email ?? null,
          referralCode: u?.referralCode ?? null,
          referredCount: t.referredCount,
          totalCommission: commissionMap.get(t.userId) ?? 0,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// CỘNG TÁC VIÊN ĐẶC BIỆT (07/11/2026 — lá hq.marketing, tab 2 của trang
// Marketing & Giới thiệu). Anh Trung: "đây đã được coi là cộng tác viên rồi,
// mình chỉ thêm tab cho cộng tác viên đặc biệt để nâng hoặc hạ mức hoa hồng và
// thời gian thôi". Mọi tài khoản vốn là CTV 10% vĩnh viễn; ở đây HQ chọn một
// tài khoản đã đăng ký và đặt % riêng trong một khoảng thời gian (bảng
// referral_partners). % áp lúc KHÁCH THANH TOÁN (services/referral-wallet.ts);
// hoa hồng đã cộng không tính lại. Mọi lần lưu/gỡ ghi Nhật ký thao tác.
// ============================================================

/** Tối đa 100% (HQ có thể trả trọn gói đầu cho CTV lớn); làm tròn 2 chữ số. */
function parseCommissionPercent(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw.replace(",", ".")) : Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

/** "YYYY-MM-DD" (ô ngày của trình duyệt) hoặc ISO → Date; rỗng/null → null; sai → undefined. */
function parseDateInput(raw: unknown): Date | null | undefined {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") return undefined;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Dòng CTV đặc biệt kèm số liệu để HQ nhìn một hàng là đủ. */
async function listReferralPartners() {
  const partners = await prisma.referralPartner.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          referralCode: true,
          deletedAt: true,
          hubsellWallet: { select: { balance: true } },
        },
      },
    },
  });
  if (partners.length === 0) return [];
  const ids = partners.map((p) => p.userId);
  const [referredGroups, commissionGroups] = await Promise.all([
    prisma.user.groupBy({
      by: ["referredById"],
      where: { referredById: { in: ids } },
      _count: { _all: true },
    }),
    prisma.walletTransaction.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, type: "COMMISSION", status: { not: "REJECTED" } },
      _sum: { amount: true },
    }),
  ]);
  const referredMap = new Map(referredGroups.map((g) => [g.referredById!, g._count._all]));
  const commissionMap = new Map(commissionGroups.map((g) => [g.userId, toNumber(g._sum.amount)]));
  const now = new Date();
  return partners.map((p) => {
    const row = {
      commissionPercent: toNumber(p.commissionPercent),
      startsAt: p.startsAt,
      endsAt: p.endsAt,
    };
    return {
      userId: p.userId,
      fullName: p.user.deletedAt ? "(đã xoá tài khoản)" : p.user.fullName,
      email: p.user.email,
      referralCode: p.user.referralCode,
      commissionPercent: row.commissionPercent,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      note: p.note,
      /** active = đang áp % riêng; upcoming = chưa tới ngày; expired = đã hết hạn (đang về 10%). */
      status: isPartnerRateActive(row, now)
        ? "active"
        : now < p.startsAt
          ? "upcoming"
          : "expired",
      referredCount: referredMap.get(p.userId) ?? 0,
      totalCommission: commissionMap.get(p.userId) ?? 0,
      walletBalance: toNumber(p.user.hubsellWallet?.balance),
      updatedAt: p.updatedAt,
    };
  });
}

// GET /api/admin/marketing/partners — danh sách CTV đặc biệt + số liệu.
router.get(
  "/marketing/partners",
  requirePlatformPermission("hq.marketing"),
  async (_req, res, next) => {
    try {
      res.json({
        defaultCommissionPercent: DEFAULT_COMMISSION_PERCENT,
        partners: await listReferralPartners(),
      });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/marketing/partners/search?q= — tìm CHỦ SHOP đã đăng ký để chọn
// làm CTV đặc biệt (email / tên / username / mã giới thiệu). Tối đa 8 dòng.
router.get(
  "/marketing/partners/search",
  requirePlatformPermission("hq.marketing"),
  async (req, res, next) => {
    try {
      const q = String(req.query.q ?? "").trim();
      if (q.length < 2) {
        res.json({ users: [] });
        return;
      }
      const users = await prisma.user.findMany({
        where: {
          ownerId: null,
          deletedAt: null,
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { fullName: { contains: q, mode: "insensitive" } },
            { username: { contains: q, mode: "insensitive" } },
            { referralCode: { equals: q.toUpperCase() } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 8,
        select: {
          id: true,
          fullName: true,
          email: true,
          referralCode: true,
          createdAt: true,
          referralPartner: { select: { commissionPercent: true } },
        },
      });
      res.json({
        users: users.map((u) => ({
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          referralCode: u.referralCode,
          createdAt: u.createdAt,
          currentPercent: u.referralPartner ? toNumber(u.referralPartner.commissionPercent) : null,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/marketing/partners/:userId — đặt / sửa mức riêng (upsert).
router.put(
  "/marketing/partners/:userId",
  requirePlatformPermission("hq.marketing"),
  async (req: AuthRequest, res, next) => {
    try {
      const { commissionPercent, startsAt, endsAt, note } = req.body ?? {};
      const user = await prisma.user.findFirst({
        where: { id: req.params.userId, ownerId: null, deletedAt: null },
        select: { id: true, email: true, fullName: true },
      });
      if (!user) {
        res.status(404).json({ error: "Không tìm thấy chủ shop này" });
        return;
      }
      const percent = parseCommissionPercent(commissionPercent);
      if (percent === null) {
        res.status(400).json({ error: "Phần trăm hoa hồng phải từ 0 đến 100" });
        return;
      }
      const starts = parseDateInput(startsAt);
      const ends = parseDateInput(endsAt);
      if (starts === undefined || ends === undefined) {
        res.status(400).json({ error: "Ngày không hợp lệ" });
        return;
      }
      if (starts && ends && ends <= starts) {
        res.status(400).json({ error: "Ngày hết hạn phải sau ngày bắt đầu" });
        return;
      }
      if (note !== undefined && note !== null && typeof note !== "string") {
        res.status(400).json({ error: "Ghi chú không hợp lệ" });
        return;
      }
      const noteValue = typeof note === "string" && note.trim() ? note.trim().slice(0, 500) : null;

      const before = await prisma.referralPartner.findUnique({
        where: { userId: user.id },
        select: { commissionPercent: true, startsAt: true, endsAt: true, note: true },
      });
      if (before && ends && !starts && ends <= before.startsAt) {
        res.status(400).json({ error: "Ngày hết hạn phải sau ngày bắt đầu" });
        return;
      }
      const saved = await prisma.referralPartner.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          commissionPercent: percent,
          ...(starts ? { startsAt: starts } : {}),
          endsAt: ends,
          note: noteValue,
          createdById: req.userId!,
          updatedById: req.userId!,
        },
        update: {
          commissionPercent: percent,
          // Không gửi ngày bắt đầu khi sửa = giữ mốc cũ (đừng tự dời về hôm nay).
          ...(starts ? { startsAt: starts } : {}),
          endsAt: ends,
          note: noteValue,
          updatedById: req.userId!,
        },
      });
      await writeAuditLog(req, {
        action: before ? "referral-partner.update" : "referral-partner.create",
        targetUserId: user.id,
        targetLabel: user.email ?? user.fullName,
        detail: {
          before: before
            ? {
                commissionPercent: toNumber(before.commissionPercent),
                startsAt: before.startsAt,
                endsAt: before.endsAt,
                note: before.note,
              }
            : null,
          after: {
            commissionPercent: percent,
            startsAt: saved.startsAt,
            endsAt: saved.endsAt,
            note: noteValue,
          },
        },
      });
      res.json({ ok: true, partners: await listReferralPartners() });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/marketing/partners/:userId — gỡ mức riêng → về 10% từ giờ.
router.delete(
  "/marketing/partners/:userId",
  requirePlatformPermission("hq.marketing"),
  async (req: AuthRequest, res, next) => {
    try {
      const existing = await prisma.referralPartner.findUnique({
        where: { userId: req.params.userId },
        include: { user: { select: { email: true, fullName: true } } },
      });
      if (!existing) {
        res.status(404).json({ error: "Tài khoản này không có mức hoa hồng riêng" });
        return;
      }
      await prisma.referralPartner.delete({ where: { userId: existing.userId } });
      await writeAuditLog(req, {
        action: "referral-partner.delete",
        targetUserId: existing.userId,
        targetLabel: existing.user.email ?? existing.user.fullName,
        detail: {
          before: {
            commissionPercent: toNumber(existing.commissionPercent),
            startsAt: existing.startsAt,
            endsAt: existing.endsAt,
            note: existing.note,
          },
        },
      });
      res.json({ ok: true, partners: await listReferralPartners() });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// NHẬT KÝ THAO TÁC (GĐ4) — CHỈ CHỦ NỀN TẢNG (requirePlatformAdmin, không có
// lá nào cấp được cho nhân viên): giám sát chính đội điều hành thì người bị
// giám sát không được tự xem/soát sổ.
// ============================================================

// ============================================================
// BÁO CÁO NHÀ ĐẦU TƯ (GĐ6) — CHỈ CHỦ NỀN TẢNG: các chỉ số nhà đầu tư SaaS
// soi khi thẩm định (traction / retention / hiệu quả tăng trưởng), tính từ dữ
// liệu thật, đệm tối đa 24 giờ — không soạn tay trước buổi pitch. Số chưa có
// (MRR/ARPU) trả 0 kèm ghi chú "chờ thương mại hóa", tuyệt đối không vẽ.
// ============================================================

/** Khóa "YYYY-MM" và nhãn "MM/YY" của một mốc Date (theo giờ máy chủ). */
const monthKeyOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthLabelOf = (d: Date) =>
  `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)}`;

async function computeInvestorReport() {
  const now = new Date();
  const monthStart = (back: number) =>
    new Date(now.getFullYear(), now.getMonth() - back, 1);
  const start12 = monthStart(11); // chuỗi 12 tháng cho đăng ký + GMV
  const start6 = monthStart(5); // 6 tháng cho cohort + sổ quỹ
  const months6 = Array.from({ length: 6 }, (_, i) => monthStart(5 - i));
  const d30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    signupRows,
    gmvRows,
    channelOwners,
    hasOrder,
    totalOwners,
    referredTotal,
    ledgerRows,
    activeMonths,
    cohortOwners,
    mau30d,
  ] = await inSequence([
    // LẦN LƯỢT (04/12/2026, lib/in-sequence.ts): mỗi lúc chỉ giữ một kết nối của web. Còn câu GMV
    // quét bảng đơn 12 tháng (prod trung bình 2,7 giây, đĩa bận tới 27 giây).
    () => prisma.$queryRaw<{ m: Date; count: bigint }[]>`
      SELECT date_trunc('month', "createdAt") AS m, COUNT(*)::bigint AS count
      FROM "User" WHERE "ownerId" IS NULL AND "createdAt" >= ${start12} AND ${notPackingOwnerSql("User")}
      GROUP BY 1`,
    () => prisma.$queryRaw<{ m: Date; gmv: Prisma.Decimal | null }[]>`
      SELECT date_trunc('month', o."createdAt") AS m, SUM(o."totalAmount") AS gmv
      FROM "Order" o WHERE o."createdAt" >= ${start12}
      GROUP BY 1`,
    // Funnel bậc 2: chủ shop đã kết nối ít nhất 1 gian hàng.
    () => prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(DISTINCT "userId")::bigint AS count FROM "Channel"`,
    // Funnel bậc 3: chủ shop đã có đơn chạy qua hệ thống.
    countOwnersWithOrders,
    // Phễu và các tỷ lệ là của Hubsell: tài khoản Hubsell Packing không nối gian nên không đứng trong mẫu số (27/12/2026).
    () => prisma.user.count({ where: { ownerId: null, ...NOT_PACKING_OWNER } }),
    () => prisma.user.count({ where: { referredById: { not: null } } }),
    () => prisma.$queryRaw<{ m: Date; direction: string; total: Prisma.Decimal | null }[]>`
      SELECT date_trunc('month', l."occurredAt") AS m, l."direction"::text AS direction,
             SUM(l.amount) AS total
      FROM "platform_ledger_entries" l
      WHERE l."occurredAt" >= ${start6} AND ${Prisma.raw(APPLE_SALE_SQL_NOT)}
      GROUP BY 1, 2`,
    // Cohort: chủ shop nào CÓ ĐƠN trong tháng nào (6 tháng).
    () => ownersActiveByMonth(months6, monthStart(-1)),
    () =>
      prisma.user.findMany({
        where: { ownerId: null, createdAt: { gte: start6 }, ...NOT_PACKING_OWNER },
        select: { id: true, createdAt: true },
      }),
    // MAU đúng nghĩa (đăng nhập/hoạt động) — dữ liệu tích lũy từ 13/08/2026.
    () => prisma.user.count({ where: { ownerId: null, lastActiveAt: { gte: d30 }, ...NOT_PACKING_OWNER } }),
  ]);

  // ----- Chuỗi 12 tháng: đăng ký + GMV, kèm tăng trưởng MoM % -----
  const signupByKey = new Map(signupRows.map((r) => [monthKeyOf(r.m), Number(r.count)]));
  const gmvByKey = new Map(gmvRows.map((r) => [monthKeyOf(r.m), toNumber(r.gmv)]));
  const momPct = (cur: number, prev: number | null) =>
    prev !== null && prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;

  const months12 = Array.from({ length: 12 }, (_, i) => monthStart(11 - i));
  let prevSignup: number | null = null;
  let prevGmv: number | null = null;
  const signupsByMonth = months12.map((d) => {
    const count = signupByKey.get(monthKeyOf(d)) ?? 0;
    const row = { month: monthKeyOf(d), label: monthLabelOf(d), count, momPct: momPct(count, prevSignup) };
    prevSignup = count;
    return row;
  });
  const gmvByMonth = months12.map((d) => {
    const gmv = gmvByKey.get(monthKeyOf(d)) ?? 0;
    const row = { month: monthKeyOf(d), label: monthLabelOf(d), gmv, momPct: momPct(gmv, prevGmv) };
    prevGmv = gmv;
    return row;
  });

  // ----- Retention cohort 6 tháng: % cohort còn CÓ ĐƠN sau k tháng -----
  const cohorts = months6.map((cohortMonth, idx) => {
    const members = cohortOwners.filter(
      (o) => monthKeyOf(o.createdAt) === monthKeyOf(cohortMonth)
    );
    const maxOffset = months6.length - 1 - idx; // chỉ tính tới tháng hiện tại
    const activePct = Array.from({ length: maxOffset + 1 }, (_, k) => {
      if (members.length === 0) return null;
      const active = members.filter((m) => activeMonths.get(m.id)?.has(idx + k)).length;
      return Math.round((active / members.length) * 1000) / 10;
    });
    return {
      month: monthKeyOf(cohortMonth),
      label: monthLabelOf(cohortMonth),
      size: members.length,
      activePct,
    };
  });

  // ----- Sổ quỹ 6 tháng: thu/chi + burn trung bình các tháng có phát sinh -----
  const ledgerByKey = new Map<string, { in: number; out: number }>();
  for (const r of ledgerRows) {
    const key = monthKeyOf(r.m);
    const cur = ledgerByKey.get(key) ?? { in: 0, out: 0 };
    if (r.direction === "IN") cur.in += toNumber(r.total);
    else cur.out += toNumber(r.total);
    ledgerByKey.set(key, cur);
  }
  const burnByMonth = months6.map((d) => {
    const v = ledgerByKey.get(monthKeyOf(d)) ?? { in: 0, out: 0 };
    return { month: monthKeyOf(d), label: monthLabelOf(d), in: v.in, out: v.out };
  });
  const activeBurnMonths = burnByMonth.filter((m) => m.in > 0 || m.out > 0);
  const avgMonthlyBurn =
    activeBurnMonths.length > 0
      ? Math.round(activeBurnMonths.reduce((s, m) => s + m.out, 0) / activeBurnMonths.length)
      : 0;

  const connectedChannel = Number(channelOwners[0]?.count ?? 0);
  const pct = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

  return {
    generatedAt: now.toISOString(),
    signupsByMonth,
    gmvByMonth,
    funnel: {
      registered: totalOwners,
      connectedChannel,
      connectedPct: pct(connectedChannel, totalOwners),
      hasOrder,
      hasOrderPct: pct(hasOrder, totalOwners),
    },
    retention: cohorts,
    viral: {
      totalReferred: referredTotal,
      pctOfSignups: pct(referredTotal, totalOwners),
    },
    burn: { byMonth: burnByMonth, avgMonthlyBurn },
    activity: {
      mau30d,
      // MAU chỉ đáng tin sau khi cột lastActiveAt tích lũy đủ 30 ngày.
      trackedSince: "2026-08-13",
    },
    revenue: { mrr: 0, arpu: 0, note: "MRR/ARPU tính tự động ở GĐ sau — xem tạm Doanh thu gói tại /admin/plans" },
  };
}

// Số theo tháng đổi chậm mà mỗi lượt tính vẫn phải cộng GMV 12 tháng từ bảng đơn. 1 giờ / 24 giờ là mặc định tự chọn.
const investorReportCache = new StaleCache("báo cáo nhà đầu tư", computeInvestorReport, 60 * 60_000, 24 * 60 * 60_000);

// GET /api/admin/investor-report
router.get("/investor-report", requirePlatformAdmin, async (_req, res, next) => {
  try {
    res.json(await investorReportCache.get());
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/audit-logs?page=&pageSize=
router.get("/audit-logs", requirePlatformAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const [total, logs] = await Promise.all([
      prisma.platformAuditLog.count(),
      prisma.platformAuditLog.findMany({
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          actorName: true,
          action: true,
          targetLabel: true,
          detail: true,
          createdAt: true,
        },
      }),
    ]);
    res.json({ total, page, pageSize, logs });
  } catch (err) {
    next(err);
  }
});

// Gói dịch vụ & thuê bao (GĐ1 thương mại hóa) — router con cùng cửa /api/admin.
router.use(adminPlansRouter);
// Sức khỏe nền tảng (radar sức chứa + timeline nâng cấp) — cùng cửa /api/admin.
router.use(adminHealthRouter);
router.use(adminSwitchesRouter);
// Hóa đơn đầu vào của công ty (nạp tệp → máy đọc → sổ quỹ → xuất khai thuế).
router.use(adminInputInvoicesRouter);
// Sổ cái đơn (giai đoạn 1 kiến trúc quy mô): trạng thái + đối soát sổ ↔ đơn gốc.
router.use(adminLedgerRouter);

// ============================================================
// TRA BẢN KÊ TIKTOK THÔ THEO ĐƠN (16/09/2026) — công cụ đối chiếu mapping:
// gọi thẳng Finance API 202501 theo order_id (chi tiết tới SKU) và trả kèm
// dòng TiktokOrderSettlement + cột gộp Order đã ghi, để so từng số với tên
// phí trước khi tin bảng Lãi/Lỗ. Chỉ platform admin; read-only.
// GET /api/admin/tiktok/settlement-raw?orderCode=586...
// ============================================================
router.get("/tiktok/settlement-raw", requirePlatformAdmin, async (req, res, next) => {
  try {
    const orderCode = String(req.query.orderCode ?? "").trim();
    if (!orderCode) {
      res.status(400).json({ error: "Thiếu orderCode (mã đơn TikTok)" });
      return;
    }
    const order = await prisma.order.findFirst({
      where: { orderCode, channel: { channelName: "TIKTOK" } },
      include: { channel: true, tiktokSettlement: true },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn TikTok với mã này trong Hubsell" });
      return;
    }
    const { accessToken, shopCipher } = await getTiktokAccessToken(order.channel);
    const raw = await getOrderStatementTransactionsV2({ accessToken, shopCipher, orderId: orderCode });
    res.json({
      orderCode,
      shopName: order.channel.shopName,
      raw, // nguyên văn sàn trả (revenue/shipping/fee_tax breakdown từng SKU)
      mapped: order.tiktokSettlement, // dòng sao kê chi tiết Hubsell đã bóc
      orderColumns: {
        isSettled: order.isSettled,
        settledAt: order.settledAt,
        fixedFee: order.fixedFee,
        paymentFee: order.paymentFee,
        serviceFee: order.serviceFee,
        affiliateFee: order.affiliateFee,
        sellerVoucher: order.sellerVoucher,
        platformSubsidy: order.platformSubsidy,
        shippingFeeQuoted: order.shippingFeeQuoted,
        shippingFeeActual: order.shippingFeeActual,
        shipSubsidyPlatform: order.shipSubsidyPlatform,
        shipSubsidyShop: order.shipSubsidyShop,
        shippingFeeDiff: order.shippingFeeDiff,
        taxWithheld: order.taxWithheld,
        refundedAmount: order.refundedAmount,
        actualPayout: order.actualPayout,
        expectedPayout: order.expectedPayout,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
