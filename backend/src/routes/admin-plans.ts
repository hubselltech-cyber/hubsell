// ============================================================
// GÓI DỊCH VỤ & THUÊ BAO (/api/admin — GĐ1 thương mại hóa 22/08).
//
// Phân quyền 2 tầng có chủ đích:
//  - ĐỌC gói/thuê bao + GHI NHẬN THANH TOÁN: lá hq.finance (việc của kế toán).
//  - SỬA BẢNG GIÁ (tạo/sửa/xoá gói): CHỈ chủ nền tảng (requirePlatformAdmin)
//    — nhân viên kế toán không tự đổi giá bán được.
// ============================================================

import { Router } from "express";
import { BillingCycle, PackagePaymentMethod, Prisma } from "@prisma/client";
import { PACKING_PLAN_CODE, isPackingPlanCode, stripLockedPackingFields } from "../config/packing";
import { markLeftPacking } from "../services/packing/left-packing";
import { forgetRematchOpen } from "../services/packing/convert";
import { prisma } from "../lib/prisma";
import {
  requirePlatformAdmin,
  requirePlatformPermission,
  type AuthRequest,
} from "../middleware/auth";
import { writeAuditLog } from "../services/platform-audit";
import { invalidatePlanState, vnMonthStart } from "../services/plan-enforcement";
import { notify } from "../services/notifications";
import {
  effectiveSubscriptionStatus,
  recordPackagePayment,
} from "../services/subscription-service";
import {
  OverageChargeError,
  recordOveragePayment,
  waiveOverageCharge,
} from "../services/plan-overage-payment";

const router = Router();

const toNumber = (d: Prisma.Decimal | number | null | undefined) => (d ? Number(d) : 0);

const PLAN_SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  tier: true,
  priceMonthly: true,
  priceQuarterly: true,
  priceSemiannual: true,
  priceYearly: true,
  pricePerOrder: true,
  minOrdersPerMonth: true,
  maxChannels: true,
  maxOrdersPerMonth: true,
  maxStaff: true,
  features: true,
  isActive: true,
  isDefault: true,
  trialDays: true,
  createdAt: true,
  _count: { select: { subscriptions: true } },
} as const;

function serializePlan(p: {
  id: string;
  code: string;
  name: string;
  description: string | null;
  tier: number;
  priceMonthly: Prisma.Decimal;
  priceQuarterly: Prisma.Decimal;
  priceSemiannual: Prisma.Decimal;
  priceYearly: Prisma.Decimal;
  pricePerOrder: Prisma.Decimal | null;
  minOrdersPerMonth: number | null;
  maxChannels: number | null;
  maxOrdersPerMonth: number | null;
  maxStaff: number | null;
  features: Prisma.JsonValue;
  isActive: boolean;
  isDefault: boolean;
  trialDays: number;
  createdAt: Date;
  _count: { subscriptions: number };
}) {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    tier: p.tier,
    priceMonthly: toNumber(p.priceMonthly),
    priceQuarterly: toNumber(p.priceQuarterly),
    priceSemiannual: toNumber(p.priceSemiannual),
    priceYearly: toNumber(p.priceYearly),
    pricePerOrder: p.pricePerOrder === null ? null : Number(p.pricePerOrder),
    minOrdersPerMonth: p.minOrdersPerMonth,
    maxChannels: p.maxChannels,
    maxOrdersPerMonth: p.maxOrdersPerMonth,
    maxStaff: p.maxStaff,
    features: p.features,
    isActive: p.isActive,
    isDefault: p.isDefault,
    trialDays: p.trialDays,
    createdAt: p.createdAt,
    subscriberCount: p._count.subscriptions,
  };
}

/** Đọc + kiểm tra các trường ghi của gói từ body (POST lẫn PATCH dùng chung). */
function parsePlanBody(body: Record<string, unknown>, partial: boolean) {
  const errors: string[] = [];
  const out: Prisma.ServicePlanUncheckedUpdateInput = {};

  const str = (key: "name" | "description") => {
    if (body[key] === undefined) return partial ? undefined : null;
    return typeof body[key] === "string" ? (body[key] as string).trim() : null;
  };
  const name = str("name");
  if (name !== undefined) {
    if (!name) errors.push("Tên gói không được trống");
    else out.name = name;
  }
  const description = str("description");
  if (description !== undefined) out.description = description || null;

  const int = (
    key:
      | "tier"
      | "priceMonthly"
      | "priceQuarterly"
      | "priceSemiannual"
      | "priceYearly"
      | "trialDays",
    min = 0
  ) => {
    if (body[key] === undefined) return;
    const v = Math.floor(Number(body[key]));
    if (!Number.isFinite(v) || v < min) errors.push(`Trường ${key} không hợp lệ`);
    else out[key] = v;
  };
  int("tier");
  int("priceMonthly");
  int("priceQuarterly");
  int("priceSemiannual");
  int("priceYearly");
  int("trialDays");

  // Giá công bố ₫/đơn (gói tư vấn): null/rỗng = không công bố → bảng giá ghi "Liên hệ".
  if (body.pricePerOrder !== undefined) {
    if (body.pricePerOrder === null || body.pricePerOrder === "") {
      out.pricePerOrder = null;
    } else {
      const v = Number(body.pricePerOrder);
      if (!Number.isFinite(v) || v <= 0) errors.push("Giá công bố ₫/đơn phải > 0 hoặc để trống");
      else out.pricePerOrder = Math.round(v * 100) / 100;
    }
  }

  // Gói TÍNH THEO ĐƠN tự phục vụ (Enterprise, 11/11/2026): số đơn tối thiểu khách
  // phải chọn; null/rỗng = gói thường. Có số này thì 4 ô giá là giá Ở ĐÚNG mức đó.
  if (body.minOrdersPerMonth !== undefined) {
    if (body.minOrdersPerMonth === null || body.minOrdersPerMonth === "") {
      out.minOrdersPerMonth = null;
    } else {
      const v = Math.floor(Number(body.minOrdersPerMonth));
      if (!Number.isFinite(v) || v <= 0) errors.push("Số đơn tối thiểu phải > 0 hoặc để trống");
      else out.minOrdersPerMonth = v;
    }
  }

  // Giới hạn: null/rỗng = không giới hạn.
  for (const key of ["maxChannels", "maxOrdersPerMonth", "maxStaff"] as const) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === "") {
      out[key] = null;
      continue;
    }
    const v = Math.floor(Number(body[key]));
    if (!Number.isFinite(v) || v < 1) errors.push(`Trường ${key} phải ≥ 1 hoặc để trống`);
    else out[key] = v;
  }

  for (const key of ["isActive", "isDefault"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") errors.push(`Trường ${key} phải là true/false`);
    else out[key] = body[key] as boolean;
  }

  return { out, errors };
}

// GET /api/admin/plans — toàn bộ bảng giá (kể cả gói tắt) + số thuê bao mỗi gói.
router.get("/plans", requirePlatformPermission("hq.finance"), async (_req, res, next) => {
  try {
    const plans = await prisma.servicePlan.findMany({
      orderBy: [{ tier: "asc" }, { createdAt: "asc" }],
      select: PLAN_SELECT,
    });
    res.json({ plans: plans.map(serializePlan) });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/plans — tạo gói mới (CHỈ chủ nền tảng).
router.post("/plans", requirePlatformAdmin, async (req: AuthRequest, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9_]{2,20}$/.test(code)) {
      res.status(400).json({ error: "Mã gói: 2-20 ký tự A-Z 0-9 _ (vd BETA, STARTER, PRO)" });
      return;
    }
    const { out, errors } = parsePlanBody(body, false);
    if (out.name === undefined) errors.push("Thiếu tên gói");
    if (errors.length) {
      res.status(400).json({ error: errors[0] });
      return;
    }

    const plan = await prisma.$transaction(async (tx) => {
      // Tối đa MỘT gói mặc định — bật ở gói này thì tắt ở mọi gói khác.
      if (out.isDefault === true) {
        await tx.servicePlan.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      }
      return tx.servicePlan.create({
        data: { ...(out as Prisma.ServicePlanUncheckedCreateInput), code, name: out.name as string },
        select: PLAN_SELECT,
      });
    });

    await writeAuditLog(req, {
      action: "plan.create",
      detail: { code, name: plan.name, priceMonthly: toNumber(plan.priceMonthly) },
    });
    res.status(201).json({ plan: serializePlan(plan) });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      res.status(409).json({ error: "Mã gói này đã tồn tại" });
      return;
    }
    next(err);
  }
});

// PATCH /api/admin/plans/:id — sửa gói (CHỈ chủ nền tảng). `code` bất biến —
// nó là snapshot trên chứng từ thanh toán, đổi là vỡ lịch sử đối chiếu.
router.patch("/plans/:id", requirePlatformAdmin, async (req: AuthRequest, res, next) => {
  try {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    if (raw.code !== undefined) {
      res.status(400).json({ error: "Mã gói không đổi được sau khi tạo" });
      return;
    }
    // Gói PACKING (Hubsell Packing) có ba trường khóa cứng — config/packing.ts. Phải biết mã gói trước khi kiểm dữ liệu.
    const target = await prisma.servicePlan.findUnique({ where: { id: req.params.id }, select: { code: true } });
    if (!target) {
      res.status(404).json({ error: "Không tìm thấy gói" });
      return;
    }
    const body = stripLockedPackingFields(target.code, raw);
    const { out, errors } = parsePlanBody(body, true);
    if (errors.length) {
      res.status(400).json({ error: errors[0] });
      return;
    }

    const plan = await prisma.$transaction(async (tx) => {
      const existing = await tx.servicePlan.findUnique({
        where: { id: req.params.id },
        select: { id: true },
      });
      if (!existing) return null;
      if (out.isDefault === true) {
        await tx.servicePlan.updateMany({
          where: { isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });
      }
      return tx.servicePlan.update({
        where: { id: existing.id },
        data: out,
        select: PLAN_SELECT,
      });
    });
    if (!plan) {
      res.status(404).json({ error: "Không tìm thấy gói" });
      return;
    }

    await writeAuditLog(req, {
      action: "plan.update",
      detail: JSON.parse(JSON.stringify({ id: plan.id, ...body })),
    });
    res.json({ plan: serializePlan(plan) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/plans/:id — chỉ xoá được gói CHƯA TỪNG có thuê bao (tạo
// nhầm); gói đã có người dùng thì tắt isActive thay vì xoá.
router.delete("/plans/:id", requirePlatformAdmin, async (req: AuthRequest, res, next) => {
  try {
    const plan = await prisma.servicePlan.findUnique({
      where: { id: req.params.id },
      select: { id: true, code: true, name: true, _count: { select: { subscriptions: true } } },
    });
    if (!plan) {
      res.status(404).json({ error: "Không tìm thấy gói" });
      return;
    }
    if (plan._count.subscriptions > 0) {
      res.status(400).json({
        error: `Gói đang có ${plan._count.subscriptions} thuê bao — hãy tắt "Đang bán" thay vì xoá`,
      });
      return;
    }
    await prisma.servicePlan.delete({ where: { id: plan.id } });
    await writeAuditLog(req, { action: "plan.delete", detail: { code: plan.code, name: plan.name } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const EXPIRING_SOON_DAYS = 7;
/** Cửa sổ hỏi lại "khách vừa có khoản mua gói" khi HQ ghi tay — xem POST /subscriptions/:userId/payment. */
const RECENT_PAYMENT_WINDOW_MS = 48 * 60 * 60 * 1000;

// GET /api/admin/subscriptions?filter=all|expiring|expired&q=<email/tên>&page=1&pageSize=20
// Danh sách thuê bao (kèm khách + gói, phân trang) + thẻ số + thanh toán gần đây.
router.get(
  "/subscriptions",
  requirePlatformPermission("hq.finance"),
  async (req, res, next) => {
    try {
      const now = new Date();
      const soon = new Date(now.getTime() + EXPIRING_SOON_DAYS * 24 * 60 * 60 * 1000);
      const filter = String(req.query.filter ?? "all");
      const q = String(req.query.q ?? "").trim();
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

      const where: Prisma.SubscriptionWhereInput = {
        ...(filter === "expiring"
          ? { status: "ACTIVE", currentPeriodEnd: { gte: now, lte: soon } }
          : filter === "expired"
            ? { status: "ACTIVE", currentPeriodEnd: { lt: now } }
            : {}),
        ...(q
          ? {
              user: {
                OR: [
                  { email: { contains: q, mode: "insensitive" } },
                  { fullName: { contains: q, mode: "insensitive" } },
                ],
              },
            }
          : {}),
      };

      // Biên tháng theo GIỜ VIỆT NAM — Render chạy UTC, giờ máy lệch 7 tiếng.
      const monthStart = vnMonthStart(now);
      const [subs, total, activeCount, trialingCount, expiringCount, expiredCount, monthAgg, recentPayments, upgradeRequests] =
        await Promise.all([
          prisma.subscription.findMany({
            where,
            // Sắp hết hạn lên đầu (null = vô thời hạn xuống cuối), mới tạo trước.
            orderBy: [{ currentPeriodEnd: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
            select: {
              id: true,
              status: true,
              isTrial: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              createdAt: true,
              user: { select: { id: true, email: true, fullName: true } },
              plan: { select: { id: true, code: true, name: true, maxOrdersPerMonth: true } },
            },
          }),
          prisma.subscription.count({ where }),
          // "Thuê bao còn hạn" là số của Hubsell: tài khoản Hubsell Packing (gói PACKING, giá 0, không kỳ hạn) không tính —
          // số tài khoản Packing xem ở dòng gói PACKING của bảng gói (GET /plans đếm thuê bao theo gói).
          prisma.subscription.count({
            where: {
              status: "ACTIVE",
              OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gte: now } }],
              plan: { code: { not: PACKING_PLAN_CODE } },
            },
          }),
          prisma.subscription.count({
            where: { status: "ACTIVE", isTrial: true, currentPeriodEnd: { gte: now } },
          }),
          prisma.subscription.count({
            where: { status: "ACTIVE", currentPeriodEnd: { gte: now, lte: soon } },
          }),
          prisma.subscription.count({
            where: { status: "ACTIVE", currentPeriodEnd: { lt: now } },
          }),
          prisma.packagePayment.aggregate({
            where: { occurredAt: { gte: monthStart } },
            _sum: { amount: true },
            _count: true,
          }),
          prisma.packagePayment.findMany({
            orderBy: { createdAt: "desc" },
            take: 20,
            select: {
              id: true,
              kind: true,
              committedOrders: true,
              packHours: true,
              planName: true,
              cycle: true,
              amount: true,
              method: true,
              periodEnd: true,
              occurredAt: true,
              note: true,
              confirmedByName: true,
              user: { select: { id: true, email: true, fullName: true } },
            },
          }),
          // Yêu cầu mua/nâng gói khách tự gửi từ /settings/plan (GĐ3) — hàng
          // nóng nhất trang: khách ĐANG CHỜ được liên hệ hướng dẫn thanh toán.
          prisma.planUpgradeRequest.findMany({
            where: { status: "PENDING" },
            orderBy: { createdAt: "asc" }, // ai chờ lâu nhất lên đầu
            take: 50,
            select: {
              id: true,
              planId: true,
              planName: true,
              cycle: true,
              listedPrice: true,
              contactPhone: true,
              createdAt: true,
              user: { select: { id: true, email: true, fullName: true, phone: true } },
            },
          }),
        ]);

      // %TRẦN ĐƠN THÁNG của từng thuê bao đang hiển thị (GĐ2) — để HQ gọi
      // khách chủ động mời nâng gói trước khi bị khóa. 1 findMany gian +
      // 1 groupBy đơn cho cả trang, không N+1.
      const ownerIds = [...new Set(subs.map((s) => s.user.id))];
      const ownerChannels = ownerIds.length
        ? await prisma.channel.findMany({
            // Cùng định nghĩa với trần phía khách: đơn gian OFFLINE (bán tại quầy) không tính.
            where: { userId: { in: ownerIds }, channelName: { not: "OFFLINE" } },
            select: { id: true, userId: true },
          })
        : [];
      const channelOwner = new Map(ownerChannels.map((c) => [c.id, c.userId]));
      const orderGroups = ownerChannels.length
        ? await prisma.order.groupBy({
            by: ["channelId"],
            where: {
              channelId: { in: ownerChannels.map((c) => c.id) },
              createdAt: { gte: monthStart },
            },
            _count: { _all: true },
          })
        : [];
      const ordersByOwner = new Map<string, number>();
      for (const g of orderGroups) {
        const owner = channelOwner.get(g.channelId);
        if (!owner) continue;
        ordersByOwner.set(owner, (ordersByOwner.get(owner) ?? 0) + g._count._all);
      }

      res.json({
        summary: {
          active: activeCount,
          trialing: trialingCount,
          expiringSoon: expiringCount,
          expired: expiredCount,
          revenueThisMonth: toNumber(monthAgg._sum.amount),
          paymentsThisMonth: monthAgg._count,
        },
        total,
        page,
        pageSize,
        subscriptions: subs.map((s) => ({
          id: s.id,
          user: s.user,
          plan: { id: s.plan.id, code: s.plan.code, name: s.plan.name },
          ordersThisMonth: ordersByOwner.get(s.user.id) ?? 0,
          orderLimit: s.plan.maxOrdersPerMonth,
          status: effectiveSubscriptionStatus(s),
          isTrial: s.isTrial,
          currentPeriodStart: s.currentPeriodStart,
          currentPeriodEnd: s.currentPeriodEnd,
          daysLeft: s.currentPeriodEnd
            ? Math.ceil((s.currentPeriodEnd.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
            : null,
          createdAt: s.createdAt,
        })),
        recentPayments: recentPayments.map((p) => ({ ...p, amount: toNumber(p.amount) })),
        upgradeRequests: upgradeRequests.map((r) => ({
          ...r,
          listedPrice: toNumber(r.listedPrice),
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/upgrade-requests — danh sách + số đếm yêu cầu mua/tư vấn ĐANG
// CHỜ cho tab "Mua gói" ở HQ Khách hàng (11/11/2026: yêu cầu tư vấn Enterprise
// của khách bị lọt một ngày vì chỉ hiện ở trang Gói dịch vụ). Endpoint nhẹ riêng:
// một truy vấn trên chỉ mục status, không kéo theo thuê bao / doanh thu. Sale
// (hq.customers) xem được — đây là việc gọi khách, không có số tiền đã thu.
router.get(
  "/upgrade-requests",
  requirePlatformPermission("hq.customers", "hq.finance"),
  async (_req: AuthRequest, res, next) => {
    try {
      const where = { status: "PENDING" as const };
      const [pendingCount, requests] = await Promise.all([
        prisma.planUpgradeRequest.count({ where }),
        prisma.planUpgradeRequest.findMany({
          where,
          orderBy: { createdAt: "asc" }, // ai chờ lâu nhất lên đầu
          take: 100,
          select: {
            id: true,
            planId: true,
            planName: true,
            cycle: true,
            listedPrice: true,
            contactPhone: true,
            createdAt: true,
            user: { select: { id: true, email: true, fullName: true, phone: true } },
          },
        }),
      ]);
      res.json({
        pendingCount,
        requests: requests.map((r) => ({ ...r, listedPrice: toNumber(r.listedPrice) })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/upgrade-requests/:id/cancel — HQ hủy một yêu cầu mua đang
// chờ (khách đổi ý qua điện thoại). Chốt thành công thì KHÔNG cần nút riêng:
// "Ghi nhận thanh toán" tự đóng DONE mọi PENDING của khách.
router.post(
  "/upgrade-requests/:id/cancel",
  requirePlatformPermission("hq.customers", "hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { fullName: true },
      });
      const updated = await prisma.planUpgradeRequest.updateMany({
        where: { id: req.params.id, status: "PENDING" },
        data: {
          status: "CANCELLED",
          resolvedAt: new Date(),
          resolvedByName: actor?.fullName ?? "Hubsell HQ",
        },
      });
      if (updated.count === 0) {
        res.status(404).json({ error: "Yêu cầu không tồn tại hoặc đã được xử lý" });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// PHÍ VƯỢT TRẦN ĐƠN (11/11/2026) — HQ xem phiếu, MIỄN (ghi lý do) hoặc GHI NHẬN chuyển
// khoản tay. Khách tự trả qua payOS thì không cần vào đây.
// ============================================================

// GET /api/admin/overage-charges?status=OPEN|PAID|WAIVED — phiếu có tiền (bỏ dòng NONE),
// chờ trả lên đầu, quá hạn trước.
router.get(
  "/overage-charges",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const raw = String(req.query.status ?? "");
      const status = raw === "OPEN" || raw === "PAID" || raw === "WAIVED" ? raw : null;
      const now = new Date();
      const [rows, openAgg] = await Promise.all([
        prisma.planOverageCharge.findMany({
          where: { status: status ?? { in: ["OPEN", "PAID", "WAIVED"] } },
          orderBy: [{ status: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }],
          take: 100,
          include: { owner: { select: { id: true, email: true, fullName: true, phone: true } } },
        }),
        prisma.planOverageCharge.aggregate({
          where: { status: "OPEN" },
          _sum: { amount: true },
          _count: true,
        }),
      ]);
      res.json({
        openCount: openAgg._count,
        openAmount: toNumber(openAgg._sum.amount),
        charges: rows.map((c) => ({
          id: c.id,
          month: c.month,
          cycleStart: c.cycleStart,
          cycleEnd: c.cycleEnd,
          planName: c.planName,
          orderCap: c.orderCap,
          ordersCounted: c.ordersCounted,
          overOrders: c.overOrders,
          unitPrice: toNumber(c.unitPrice),
          amount: toNumber(c.amount),
          status: c.status,
          dueAt: c.dueAt,
          overdue: c.status === "OPEN" && c.dueAt.getTime() <= now.getTime(),
          paidAt: c.paidAt,
          waivedAt: c.waivedAt,
          waivedByName: c.waivedByName,
          waivedNote: c.waivedNote,
          owner: c.owner,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

function sendOverageError(res: import("express").Response, err: unknown, next: import("express").NextFunction) {
  if (err instanceof OverageChargeError) {
    res.status(400).json({ error: err.message });
    return;
  }
  next(err);
}

// POST /api/admin/overage-charges/:id/waive { note } — miễn, bắt buộc lý do, có nhật ký.
router.post(
  "/overage-charges/:id/waive",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const actor = await prisma.user.findUnique({ where: { id: req.userId! }, select: { fullName: true } });
      const charge = await waiveOverageCharge({
        chargeId: String(req.params.id),
        note: typeof req.body?.note === "string" ? req.body.note : "",
        actorName: actor?.fullName ?? "Hubsell HQ",
      });
      await writeAuditLog(req, {
        action: "overage.waive",
        detail: { ownerId: charge.ownerId, month: charge.month, cycleStart: charge.cycleStart, cycleEnd: charge.cycleEnd, overOrders: charge.overOrders, amount: toNumber(charge.amount), note: charge.waivedNote },
      });
      res.json({ ok: true });
    } catch (err) {
      sendOverageError(res, err, next);
    }
  }
);

// POST /api/admin/overage-charges/:id/record-payment { amount?, occurredAt?, note? } —
// khách chuyển khoản tay: cùng lõi với payOS (chứng từ → sổ quỹ → HĐĐT → hoa hồng).
router.post(
  "/overage-charges/:id/record-payment",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const actor = await prisma.user.findUnique({ where: { id: req.userId! }, select: { fullName: true } });
      const amountRaw = req.body?.amount;
      const amount = amountRaw === undefined || amountRaw === null || amountRaw === "" ? undefined : Number(amountRaw);
      if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
        res.status(400).json({ error: "Số tiền không hợp lệ" });
        return;
      }
      const occurredAt = req.body?.occurredAt ? new Date(String(req.body.occurredAt)) : undefined;
      if (occurredAt && Number.isNaN(occurredAt.getTime())) {
        res.status(400).json({ error: "Ngày nhận tiền không hợp lệ" });
        return;
      }
      const r = await recordOveragePayment({
        chargeId: String(req.params.id),
        amount,
        method: PackagePaymentMethod.BANK_TRANSFER,
        occurredAt,
        note: typeof req.body?.note === "string" ? req.body.note : null,
        actorId: req.userId!,
        actorName: actor?.fullName ?? "Hubsell HQ",
      });
      res.json({ ok: true, paymentId: r.payment.id });
    } catch (err) {
      sendOverageError(res, err, next);
    }
  }
);

// POST /api/admin/subscriptions/:userId/change-plan — HQ ĐỔI GÓI GIỮ NGUYÊN
// KỲ: { planId, note? }. Dùng khi khách dùng thử chạm trần (anh Trung 25/09:
// Châu Huỳnh Ngọc 1.459/1.000 đơn trên Growth) hay HQ tặng/gỡ gói theo thỏa
// thuận — KHÔNG sinh chứng từ, không đụng sổ quỹ/hoa hồng, không đổi hạn và
// cờ dùng thử. Trần đơn tháng tự "lành" ở lần đọc kế (plan-enforcement xóa
// overQuotaSince khi ratio < 1) nên chỉ cần xóa cache trạng thái gói.
router.post(
  "/subscriptions/:userId/change-plan",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const { planId, note } = req.body ?? {};
      const sub = await prisma.subscription.findUnique({
        where: { userId: req.params.userId },
        include: {
          plan: { select: { id: true, name: true, code: true } },
          user: { select: { id: true, email: true, fullName: true } },
        },
      });
      if (!sub) {
        res.status(404).json({ error: "Khách này chưa có thuê bao" });
        return;
      }
      const plan = await prisma.servicePlan.findUnique({
        where: { id: String(planId ?? "") },
        select: { id: true, name: true, code: true, maxOrdersPerMonth: true },
      });
      if (!plan) {
        res.status(400).json({ error: "Gói không hợp lệ" });
        return;
      }
      if (plan.id === sub.planId) {
        res.status(400).json({ error: `Khách đang ở gói ${plan.name} rồi` });
        return;
      }
      // Tài khoản chỉ quay video được HQ đưa sang gói Hubsell: ghi cùng mốc như khi khách tự bấm Mở Hubsell, để video đã quay
      // không bị xóa sớm hơn ngày quay + 40 và được gắn vào đơn sau khi nối gian (services/packing/left-packing.ts).
      const leavesPacking = isPackingPlanCode(sub.plan.code) && !isPackingPlanCode(plan.code);
      const updated = await prisma.$transaction(async (tx) => {
        const u = await tx.subscription.update({
          where: { id: sub.id },
          data: { planId: plan.id },
          select: { id: true, planId: true, isTrial: true, currentPeriodEnd: true, status: true },
        });
        if (leavesPacking) await markLeftPacking(tx, sub.userId);
        return u;
      });
      invalidatePlanState(sub.userId);
      if (leavesPacking) forgetRematchOpen();

      await writeAuditLog(req, {
        action: "subscription.change-plan",
        targetUserId: sub.userId,
        targetLabel: sub.user.email ?? sub.user.fullName,
        detail: {
          from: sub.plan.name,
          to: plan.name,
          isTrial: sub.isTrial,
          currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
          note: typeof note === "string" && note.trim() ? note.trim() : null,
        },
      });
      const cap =
        plan.maxOrdersPerMonth != null
          ? `${plan.maxOrdersPerMonth.toLocaleString("vi-VN")} đơn/tháng`
          : "không giới hạn đơn";
      await notify(sub.userId, {
        type: "PLAN_CHANGED",
        title: `Hubsell đã chuyển bạn sang gói ${plan.name}`,
        body: `Gói ${sub.plan.name} → ${plan.name} (${cap})${
          sub.isTrial ? ", kỳ dùng thử" : ", kỳ hiện tại"
        } giữ nguyên hạn${
          sub.currentPeriodEnd ? ` đến ${sub.currentPeriodEnd.toLocaleDateString("vi-VN")}` : ""
        }.`,
        link: "/settings/plan",
      });

      res.json({
        ok: true,
        subscription: {
          ...updated,
          currentPeriodEnd: updated.currentPeriodEnd?.toISOString() ?? null,
          planName: plan.name,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/subscriptions/:userId/payment — KẾ TOÁN XÁC NHẬN đã nhận
// chuyển khoản: { planId, cycle, amount?, occurredAt?, note?, confirmDuplicate? }. Một lệnh tự
// sinh đủ: gia hạn thuê bao + chứng từ + bút toán THU (chờ hóa đơn) + hoa hồng.
router.post(
  "/subscriptions/:userId/payment",
  requirePlatformPermission("hq.finance"),
  async (req: AuthRequest, res, next) => {
    try {
      const { planId, cycle, amount, occurredAt, note } = req.body ?? {};

      const customer = await prisma.user.findFirst({
        where: { id: req.params.userId, ownerId: null },
        select: { id: true, email: true, fullName: true },
      });
      if (!customer) {
        res.status(404).json({ error: "Không tìm thấy chủ shop này" });
        return;
      }
      if (!(Object.values(BillingCycle) as string[]).includes(cycle)) {
        res.status(400).json({ error: "Chu kỳ không hợp lệ (MONTHLY/YEARLY)" });
        return;
      }
      const plan = await prisma.servicePlan.findUnique({
        where: { id: String(planId ?? "") },
        select: { id: true },
      });
      if (!plan) {
        res.status(400).json({ error: "Gói không hợp lệ" });
        return;
      }
      let amountValue: number | undefined;
      if (amount !== undefined && amount !== null && amount !== "") {
        amountValue = Math.floor(Number(amount));
        if (!Number.isFinite(amountValue) || amountValue < 0) {
          res.status(400).json({ error: "Số tiền không hợp lệ" });
          return;
        }
      }
      let when: Date | undefined;
      if (occurredAt) {
        when = new Date(occurredAt);
        if (Number.isNaN(when.getTime())) {
          res.status(400).json({ error: "Ngày thu tiền không hợp lệ" });
          return;
        }
      }

      // Chống GHI TRÙNG (26/11/2026): khách tự chuyển qua payOS, máy đã ghi, HQ thấy
      // tiền về lại bấm xác nhận thêm lần nữa → hai khoản thu + gia hạn gấp đôi. Khách
      // vừa có một khoản mua gói trong cửa sổ gần đây thì HỎI LẠI, không khóa cứng —
      // gửi kèm confirmDuplicate=true là ghi. 48 giờ là mặc định tự chọn: đủ trùm ca
      // "tiền về hôm qua, hôm nay mới ghi", và không ai mua cùng một gói hai lần trong hai ngày.
      if (req.body?.confirmDuplicate !== true) {
        const recent = await prisma.packagePayment.findFirst({
          where: {
            userId: customer.id,
            kind: "PLAN",
            createdAt: { gte: new Date(Date.now() - RECENT_PAYMENT_WINDOW_MS) },
          },
          orderBy: { createdAt: "desc" },
          select: {
            amount: true,
            planName: true,
            method: true,
            createdAt: true,
            confirmedByName: true,
          },
        });
        if (recent) {
          const parts = Object.fromEntries(
            new Intl.DateTimeFormat("en-GB", {
              timeZone: "Asia/Ho_Chi_Minh",
              hour: "2-digit",
              minute: "2-digit",
              day: "2-digit",
              month: "2-digit",
              hour12: false,
            })
              .formatToParts(recent.createdAt)
              .map((p) => [p.type, p.value])
          );
          const at = `${parts.hour}:${parts.minute} ngày ${parts.day}/${parts.month}`;
          const by =
            recent.method === PackagePaymentMethod.GATEWAY
              ? "máy tự ghi từ payOS"
              : recent.method === PackagePaymentMethod.APPLE_IAP
                ? "máy tự ghi từ App Store"
                : recent.method === PackagePaymentMethod.WALLET
                  ? "khách trả bằng Ví Hubsell"
                  : `${recent.confirmedByName} ghi tay`;
          res.status(409).json({
            code: "RECENT_PAYMENT",
            error: `Khách này vừa có một khoản mua gói ${recent.planName} ${toNumber(recent.amount).toLocaleString("vi-VN")}₫ lúc ${at} (${by}). Nếu đây là CÙNG lần chuyển khoản đó thì đừng ghi nữa — ghi thêm là gia hạn gấp đôi và sinh thêm một tờ hóa đơn.`,
          });
          return;
        }
      }

      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { fullName: true },
      });

      const { payment, subscription } = await recordPackagePayment({
        userId: customer.id,
        planId: plan.id,
        cycle: cycle as BillingCycle,
        amount: amountValue,
        method: PackagePaymentMethod.BANK_TRANSFER,
        occurredAt: when,
        note: typeof note === "string" ? note : null,
        actorId: req.userId!,
        actorName: actor?.fullName ?? "(không rõ)",
      });

      await writeAuditLog(req, {
        action: "subscription.payment",
        targetUserId: customer.id,
        targetLabel: `${customer.fullName} (${customer.email ?? customer.id})`,
        detail: {
          plan: payment.planName,
          cycle: payment.cycle,
          amount: toNumber(payment.amount),
          periodEnd: payment.periodEnd.toISOString(),
        },
      });

      res.status(201).json({
        payment: { ...payment, amount: toNumber(payment.amount) },
        subscription: {
          id: subscription.id,
          currentPeriodEnd: subscription.currentPeriodEnd,
          status: subscription.status,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
