// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — /api/flash-sale (23/12/2026, docs/FLASH-SALE-TU-DONG.md)
// Mục con của Trợ lý vận hành. Mount ở app.ts với requireAuth + requirePermission("operations.flash-sale")
// + requirePlanUnlocked + requireChannel.
//
//   GET    /                                       các gian (hai tab Shopee · TikTok), kèm gian TikTok nào phải Kết nối lại
//   GET    /channels/:id                           khung giờ của sàn + chiến dịch của gian + nhật ký đợt
//   GET    /channels/:id/candidates                tìm sản phẩm TRÊN SÀN của gian để thêm (theo trang)
//   POST   /channels/:id/preview                   tính thử giá / tồn / lãi cho form đang gõ (không lưu)
//   GET    /channels/:id/campaigns/:cid            một chiến dịch để sửa (kèm phép tính)
//   POST   /channels/:id/campaigns                 lưu chiến dịch mới (cả form một lần)
//   PUT    /channels/:id/campaigns/:cid            lưu chiến dịch đang sửa
//   PATCH  /channels/:id/campaigns/:cid            { enabled } bật / tắt
//   POST   /channels/:id/campaigns/:cid/copy       { slots } sao chép sang khung giờ khác
//   DELETE /channels/:id/campaigns/:cid
//   GET    /channels/:id/sessions/:sid             chi tiết một đợt (từng phân loại + lý do sàn từ chối)
//
// Request KHÔNG gọi sàn: ghi database + hẹn worker (services/flash-sale/campaigns.ts). Mọi đường đều siết
// theo gian nhân viên được giao (req.allowedChannelIds). Mọi con số giá / tồn / lãi tính bằng đúng hàm
// worker dùng khi gửi sàn (services/flash-sale/rules.ts) — màn hình không tự tính. Giới hạn của từng sàn
// (số sản phẩm, khoảng mức giảm, cách chọn giờ, số lượng có bắt buộc không) trả kèm ở `limits` để màn
// hình vẽ theo, không viết cứng theo tên sàn.
//
// GIAN TIKTOK ỦY QUYỀN TRƯỚC KHI APP CÓ QUYỀN KHUYẾN MÃI (integrations/tiktok/scopes.ts): mọi đường GHI
// trả 400 kèm câu nhắc Kết nối lại; đường đọc trả `needsReauth` để màn hình hiện đúng một nút. Anh Trung
// 26/12/2026: gian nào muốn dùng thì tự Kết nối lại — không nhắc ở nơi khác.
// ============================================================

import { Router } from "express";
import { ChannelName, Prisma, type Channel } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { countProductsByCampaign } from "../lib/relation-count";
import { canSeeFinancials, type AuthRequest } from "../middleware/auth";
import {
  CAMPAIGN_NAME_MAX,
  CampaignInputError,
  copyCampaign,
  deleteCampaign,
  MAX_CAMPAIGNS_PER_CHANNEL,
  saveCampaign,
  setCampaignEnabled,
} from "../services/flash-sale/campaigns";
import { tiktokNeedsReauthForPromotion } from "../integrations/tiktok/scopes";
import { campaignDrafts, feeRateOf, ITEM_ID_RE, loadProducts, PLATFORM_NOTE, REAUTH_NOTE, stockModeOf, traitsOf, type ProductDraft } from "../services/flash-sale/data";
import {
  freeSlots,
  LEAD_MINUTES_DEFAULT,
  LEAD_MINUTES_OPTIONS,
  leafReasonText,
  percentInputMin,
  PLATFORM_TRAITS,
  planProduct,
  slotPatterns,
  STOCK_PERCENT_MAX,
  STOCK_PERCENT_MIN,
  upcomingSessions,
  validDiscount,
  type DiscountMode,
  type PlatformTraits,
  type ProductPlan,
} from "../services/flash-sale/rules";
import { sessionLeafSales, sessionResults, type SessionResult } from "../services/flash-sale/results";
import { flashSaleMode, scheduleOf, spreadOffsetMs, type SessionPayload } from "../services/flash-sale/run";
import { upcomingSlots } from "../services/flash-sale/slots";

const router = Router();

const SELLING: ChannelName[] = [ChannelName.SHOPEE, ChannelName.TIKTOK, ChannelName.LAZADA];
const supported = (c: Pick<Channel, "channelName">) => traitsOf(c) !== null;
/** Luật của sàn để vẽ màn; sàn chưa mở thì mượn luật Shopee cho đủ khuôn (màn không cho tạo gì ở sàn đó). */
const traitsFor = (c: Pick<Channel, "channelName">): PlatformTraits => traitsOf(c) ?? PLATFORM_TRAITS.SHOPEE;

/** Đường GHI: gian phải thuộc sàn đã mở và token phải có quyền khuyến mãi. */
function assertWritable(channel: Channel): void {
  if (!supported(channel)) throw new CampaignInputError("Sàn này chưa hỗ trợ tạo Flash Sale tự động.");
  if (tiktokNeedsReauthForPromotion(channel)) throw new CampaignInputError(REAUTH_NOTE);
}

/** Gian của chủ shop mà người gọi được phép đụng tới; null = không có / không được giao. */
async function findChannel(req: AuthRequest, id: string): Promise<Channel | null> {
  if (req.allowedChannelIds && !req.allowedChannelIds.includes(id)) return null;
  return prisma.channel.findFirst({ where: { id, userId: req.ownerId!, status: "ACTIVE", channelName: { in: SELLING } } });
}

/** Bọc một đường theo gian: tìm gian (404 nếu không có), lỗi dữ liệu khách nhập → 400 kèm câu đọc được. */
function withChannel(handler: (req: AuthRequest, channel: Channel) => Promise<unknown>) {
  return async (req: AuthRequest, res: import("express").Response, next: import("express").NextFunction) => {
    try {
      const channel = await findChannel(req, String(req.params.id));
      if (!channel) {
        res.status(404).json({ error: "Không tìm thấy gian hàng" });
        return;
      }
      const out = await handler(req, channel);
      if (out === null) res.status(404).json({ error: "Không tìm thấy chiến dịch này" });
      else res.json(out);
    } catch (err) {
      if (err instanceof CampaignInputError) res.status(400).json({ error: err.message });
      else next(err);
    }
  };
}

// ---------- Danh sách gian ----------
router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const channels = await prisma.channel.findMany({
      where: {
        userId: req.ownerId!,
        status: "ACTIVE",
        isPos: false,
        channelName: { in: SELLING },
        ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
      },
      select: { id: true, shopName: true, channelName: true, hibernatedAt: true, authorizedAt: true },
      orderBy: [{ channelName: "asc" }, { shopName: "asc" }],
    });
    // Một câu gom cho mọi gian: số chiến dịch + số đang bật.
    const counts = await prisma.flashSaleCampaign.groupBy({
      by: ["channelId", "enabled"],
      where: { channelId: { in: channels.map((c) => c.id) } },
      _count: { _all: true },
    });
    const total = new Map<string, number>();
    const on = new Map<string, number>();
    for (const c of counts) {
      total.set(c.channelId, (total.get(c.channelId) ?? 0) + c._count._all);
      if (c.enabled) on.set(c.channelId, c._count._all);
    }
    res.json({
      channels: channels.map((c) => ({
        id: c.id,
        shopName: c.shopName,
        channelName: c.channelName,
        supported: supported(c),
        note: supported(c) ? null : (PLATFORM_NOTE[c.channelName] ?? null),
        needsReauth: tiktokNeedsReauthForPromotion(c),
        hibernated: Boolean(c.hibernatedAt),
        campaignCount: total.get(c.id) ?? 0,
        enabledCount: on.get(c.id) ?? 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/** Ẩn giá vốn / lãi với người không được xem tài chính; cờ "dưới hòa vốn" vẫn giữ để họ biết vì sao bị loại. */
function planDTO(p: ProductPlan, seesCost: boolean, traits: PlatformTraits) {
  return {
    itemId: p.itemId,
    name: p.name,
    imageUrl: p.imageUrl,
    discountMode: p.discountMode,
    discountValue: p.discountValue,
    stockMode: p.stockMode ?? "COUNT",
    promoStock: p.promoStock,
    allowLoss: p.allowLoss,
    okLeaves: p.okLeaves,
    needsLossConfirm: p.needsLossConfirm,
    inSession: p.inSession,
    reason: p.reason,
    leaves: p.leaves.map((l) => ({
      externalId: l.externalId,
      variantName: l.variantName,
      channelSku: l.channelSku,
      listPrice: l.listPrice,
      // Giá làm mốc tính mức giảm theo luật sàn (Shopee: giá gốc khi sản phẩm đang giảm giá sẵn).
      basePrice: l.basePrice,
      promoPrice: l.promoPrice,
      discountPercent: l.discountPercent,
      promoStock: l.promoStock,
      unlimited: l.unlimited,
      available: l.available,
      cost: seesCost ? l.cost : null,
      floorPrice: seesCost ? l.floorPrice : null,
      profit: seesCost ? l.profit : null,
      linked: l.linked,
      ok: l.ok,
      reason: l.reason,
      reasonText: l.reason ? leafReasonText(l.reason, traits) : null,
      belowFloor: l.belowFloor,
    })),
  };
}

/** Bản nháp sản phẩm từ thân request của màn hình (chỉ để TÍNH THỬ — lúc lưu campaigns.ts kiểm chặt hơn). */
function draftsFromBody(raw: unknown, traits: PlatformTraits): ProductDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductDraft[] = [];
  for (const r of (raw as Record<string, unknown>[]).slice(0, traits.maxProducts)) {
    const itemId = String(r?.itemId ?? "");
    if (!ITEM_ID_RE.test(itemId)) continue;
    const ok = validDiscount(r.discountMode, r.discountValue, traits);
    out.push({
      itemId,
      // Ô đang gõ dở (trống / ngoài khoảng) vẫn tính thử được: phép tính sẽ báo mức giảm ngoài khoảng của sàn.
      discountMode: ok ? (r.discountMode as DiscountMode) : r.discountMode === "AMOUNT" ? "AMOUNT" : "PERCENT",
      discountValue: Math.max(0, Math.floor(Number(r.discountValue) || 0)),
      stockMode: stockModeOf(r.stockMode),
      promoStock: Math.max(0, Math.floor(Number(r.promoStock) || 0)),
      allowLoss: r.allowLoss === true,
      leaves: (Array.isArray(r.leaves) ? (r.leaves as Record<string, unknown>[]) : []).slice(0, 300).map((l) => ({
        externalId: String(l?.externalId ?? ""),
        promoPrice: Number(l?.promoPrice) > 0 ? Math.floor(Number(l.promoPrice)) : null,
        promoStock: Number(l?.promoStock) > 0 ? Math.floor(Number(l.promoStock)) : null,
        excluded: l?.excluded === true,
      })),
    });
  }
  return out;
}

async function planFor(channel: Channel, drafts: ProductDraft[], seesCost: boolean) {
  const row = await prisma.flashSaleChannel.findUnique({ where: { channelId: channel.id }, select: { feeRate: true } });
  const feeRate = feeRateOf(channel, row);
  const traits = traitsFor(channel);
  const products = await loadProducts(channel, drafts);
  return { feeRate, feeSource: Number(row?.feeRate ?? 0) > 0 ? "settled" : "default", products: products.map((p) => planDTO(planProduct(p, feeRate, traits), seesCost, traits)) };
}

// ---------- Trang của một gian: khung giờ + chiến dịch + nhật ký ----------
router.get(
  "/channels/:id",
  withChannel(async (req, channel) => {
    const now = new Date();
    const traits = traitsFor(channel);
    const free = traits.slotMode === "free";
    // Đường ĐỌC: không ghi gì (gian chưa từng lưu chiến dịch thì chưa có dòng vé — row = null).
    const [row, campaigns, platformSlots, sessions] = await Promise.all([
      prisma.flashSaleChannel.findUnique({ where: { channelId: channel.id } }),
      prisma.flashSaleCampaign.findMany({ where: { channelId: channel.id }, orderBy: [{ slotStartMin: "asc" }, { slotEndMin: "asc" }] }),
      // Sàn tự định khung: chỉ đọc bộ đệm khung giờ (request không gọi sàn); trống thì ra khung dự kiến.
      free ? null : upcomingSlots(channel.channelName, now),
      prisma.flashSaleSession.findMany({
        where: { channelId: channel.id, startAt: { gt: new Date(now.getTime() - 3 * 86_400_000) } },
        select: { id: true, campaignId: true, platformId: true, startAt: true, endAt: true, status: true, productCount: true, leafCount: true, failedCount: true, reason: true },
        orderBy: { startAt: "desc" },
        take: 60,
      }),
    ]);
    const schedules = campaigns.map(scheduleOf);
    // Sàn cho shop tự đặt giờ: khung chính là giờ của từng chiến dịch, không có bộ khung nào để chọn.
    const slotSource = platformSlots ?? { slots: freeSlots(schedules, now), synthetic: false };
    const next = upcomingSessions(schedules, slotSource.slots, now, spreadOffsetMs(channel.id));
    // Đếm sản phẩm theo đúng các chiến dịch của gian (không dùng _count quan hệ của Prisma — lib/relation-count.ts).
    const productCount = await countProductsByCampaign(campaigns.map((c) => c.id));
    // Kết quả các đợt đã lên sàn (số đơn, hủy, bán, doanh thu, lãi ước tính): MỘT câu gom cho cả trang.
    const seesCost = canSeeFinancials(req);
    // Sàn không ghi mã đợt trên đơn (TikTok) thì không gom được kết quả từng đợt — trả null, không trả số 0 giả.
    const results = traits.ordersCarrySessionId
      ? await sessionResults(channel.id, sessions.flatMap((s) => (s.platformId ? [s.platformId] : [])), feeRateOf(channel, row))
      : null;
    return {
      // Chế độ của SÀN mà gian thuộc về (Shopee gửi sàn thật, TikTok còn chạy thử — run.ts › flashSaleMode).
      mode: flashSaleMode(channel.channelName),
      channel: {
        id: channel.id,
        shopName: channel.shopName,
        channelName: channel.channelName,
        supported: supported(channel),
        note: supported(channel) ? null : (PLATFORM_NOTE[channel.channelName] ?? null),
        needsReauth: tiktokNeedsReauthForPromotion(channel),
      },
      fee: { rate: feeRateOf(channel, row), source: Number(row?.feeRate ?? 0) > 0 ? "settled" : "default" },
      limits: {
        productsPerCampaign: traits.maxProducts,
        campaignsPerChannel: MAX_CAMPAIGNS_PER_CHANNEL,
        nameMax: CAMPAIGN_NAME_MAX,
        leadMinutesOptions: LEAD_MINUTES_OPTIONS,
        leadMinutesDefault: LEAD_MINUTES_DEFAULT,
        discountMinPercent: traits.discountMinPercent,
        discountMaxPercent: traits.discountMaxPercent,
        // Mức % nhỏ nhất khách được NHẬP (sàn tính mức giảm trên giá gốc thì nhập 1 % vẫn có thể đủ điều kiện).
        percentInputMin: percentInputMin(traits),
        promoStockMax: traits.promoStockMax,
        // Khoảng % tồn khách được nhập khi đặt số lượng theo % (rules.ts › percentStockOf).
        stockPercentMin: STOCK_PERCENT_MIN,
        stockPercentMax: STOCK_PERCENT_MAX,
        purchaseLimitMax: traits.purchaseLimitMax,
      },
      // Những điểm màn hình phải vẽ khác theo sàn (rules.ts › PLATFORM_TRAITS).
      traits: { slotMode: traits.slotMode, holdsStock: traits.holdsStock, stockLimitOptional: traits.stockLimitOptional, sessionResults: traits.ordersCarrySessionId, discountBase: traits.discountBase },
      seesCost,
      // Bộ khung của sàn gom theo kiểu ngày (ngày thường / ngày sale) — màn chọn khung + nút sao chép dùng.
      // Sàn cho shop tự đặt giờ thì không có bộ khung nào (patterns rỗng).
      slots: { synthetic: slotSource.synthetic, patterns: free ? [] : slotPatterns(slotSource.slots) },
      lastRun: { at: row?.lastRunAt ?? null, status: row?.lastRunStatus ?? null, error: row?.lastRunError ?? null },
      campaigns: campaigns.map((c) => {
        const upcoming = next.find((n) => n.campaign.id === c.id);
        return {
          id: c.id,
          name: c.name,
          slotStartMin: c.slotStartMin,
          slotEndMin: c.slotEndMin,
          repeatDaily: c.repeatDaily,
          runDate: c.runDate ? c.runDate.toISOString().slice(0, 10) : null,
          leadMinutes: c.leadMinutes,
          purchaseLimit: c.purchaseLimit,
          enabled: c.enabled,
          productCount: productCount.get(c.id) ?? 0,
          // Lần chạy kế: khung nào của sàn, và Hubsell đưa lên sàn lúc nào. null = sàn chưa mở khung này trong tầm nhìn.
          next: upcoming ? { startAt: upcoming.slot.startAt, endAt: upcoming.slot.endAt, createAt: upcoming.createAt } : null,
        };
      }),
      // result = null: đợt chưa từng lên sàn (chạy thử / bỏ khung / lỗi), hoặc sàn không cho biết đơn nào thuộc đợt.
      sessions: sessions.map(({ platformId, ...s }) => ({ ...s, result: platformId && results ? resultView(results.get(platformId), seesCost) : null })),
    };
  })
);

// ---------- Tìm sản phẩm TRÊN SÀN của gian để thêm ----------
router.get(
  "/channels/:id/candidates",
  withChannel(async (req, channel) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = 20;
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
    // Thoát % _ \ để chữ khách gõ không thành ký tự đại diện.
    const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const filter = search
      ? Prisma.sql`AND (cp."productName" ILIKE ${like} OR cp."channelSku" ILIKE ${like} OR cp."externalId" LIKE ${`${search.replace(/\D/g, "") || "~"}%`})`
      : Prisma.empty;
    // Gom theo SẢN PHẨM SÀN (phần đầu của ID sàn) — một dòng một sản phẩm như sàn hiển thị. Lấy dư một dòng để biết còn trang sau.
    const rows = await prisma.$queryRaw<{ itemId: string; name: string; imageUrl: string | null; leaves: number; minPrice: number; maxPrice: number; stock: number }[]>`
      SELECT split_part(cp."externalId", '-', 1) AS "itemId",
             min(cp."productName") AS "name",
             min(cp."imageUrl") AS "imageUrl",
             count(*)::int AS "leaves",
             min(cp."price")::float8 AS "minPrice",
             max(cp."price")::float8 AS "maxPrice",
             COALESCE(sum(GREATEST(COALESCE(cp."channelStock", 0) - cp."channelReservedStock", 0)), 0)::int AS "stock"
        FROM "ChannelProduct" cp
       WHERE cp."channelId" = ${channel.id} AND cp."status" = 'ACTIVE' AND cp."externalId" IS NOT NULL
             ${filter}
       GROUP BY 1
       ORDER BY 2, 1
       LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`;
    return { items: rows.slice(0, pageSize).filter((r) => ITEM_ID_RE.test(r.itemId)), page, hasMore: rows.length > pageSize };
  })
);

// ---------- Tính thử cho form đang gõ ----------
router.post(
  "/channels/:id/preview",
  withChannel(async (req, channel) => planFor(channel, draftsFromBody((req.body as { products?: unknown })?.products, traitsFor(channel)), canSeeFinancials(req)))
);

// ---------- Chiến dịch ----------
router.get(
  "/channels/:id/campaigns/:cid",
  withChannel(async (req, channel) => {
    const c = await prisma.flashSaleCampaign.findFirst({ where: { id: String(req.params.cid), channelId: channel.id } });
    if (!c) return null;
    const drafts = await campaignDrafts(c.id);
    return {
      id: c.id,
      name: c.name,
      slotStartMin: c.slotStartMin,
      slotEndMin: c.slotEndMin,
      repeatDaily: c.repeatDaily,
      runDate: c.runDate ? c.runDate.toISOString().slice(0, 10) : null,
      leadMinutes: c.leadMinutes,
      purchaseLimit: c.purchaseLimit,
      enabled: c.enabled,
      drafts,
      ...(await planFor(channel, drafts, canSeeFinancials(req))),
    };
  })
);

router.post(
  "/channels/:id/campaigns",
  withChannel(async (req, channel) => {
    assertWritable(channel);
    const saved = await saveCampaign(channel, null, (req.body ?? {}) as Record<string, unknown>);
    return { id: saved.id };
  })
);

router.put(
  "/channels/:id/campaigns/:cid",
  withChannel(async (req, channel) => {
    assertWritable(channel);
    const saved = await saveCampaign(channel, String(req.params.cid), (req.body ?? {}) as Record<string, unknown>);
    return { id: saved.id };
  })
);

router.patch(
  "/channels/:id/campaigns/:cid",
  withChannel(async (req, channel) => {
    const enabled = (req.body as { enabled?: unknown })?.enabled;
    if (typeof enabled !== "boolean") throw new CampaignInputError("Thiếu trạng thái bật / tắt.");
    // TẮT thì luôn cho (kể cả gian phải Kết nối lại); chỉ BẬT mới cần quyền.
    if (enabled) assertWritable(channel);
    return (await setCampaignEnabled(channel.id, String(req.params.cid), enabled)) ? { enabled } : null;
  })
);

router.post(
  "/channels/:id/campaigns/:cid/copy",
  withChannel(async (req, channel) => {
    const raw = (req.body as { slots?: unknown })?.slots;
    const slots = (Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []).map((s) => ({ startMin: Number(s?.startMin), endMin: Number(s?.endMin) }));
    assertWritable(channel);
    return copyCampaign(channel, String(req.params.cid), slots);
  })
);

router.delete(
  "/channels/:id/campaigns/:cid",
  withChannel(async (req, channel) => ((await deleteCampaign(channel.id, String(req.params.cid))) ? { deleted: true } : null))
);

/** Kết quả một đợt cho màn hình. Người không được xem số tài chính thì không nhận lãi + số thiếu giá vốn. */
function resultView(r: SessionResult | undefined, seesCost: boolean) {
  const x = r ?? { orders: 0, cancelledOrders: 0, units: 0, revenue: 0, profit: 0, missingCostUnits: 0 };
  return { orders: x.orders, cancelledOrders: x.cancelledOrders, units: x.units, revenue: x.revenue, profit: seesCost ? x.profit : null, missingCostUnits: seesCost ? x.missingCostUnits : 0 };
}

// ---------- Chi tiết một đợt ----------
router.get(
  "/channels/:id/sessions/:sid",
  withChannel(async (req, channel) => {
    const s = await prisma.flashSaleSession.findFirst({ where: { id: String(req.params.sid), channelId: channel.id } });
    if (!s) return null;
    const payload = (s.payload as unknown as SessionPayload | null) ?? { products: [], skipped: [] };
    const seesCost = canSeeFinancials(req);
    // Đợt đã lên sàn: kết quả chung + số bán từng phân loại (hai câu gom, chỉ cho MỘT đợt đang mở).
    const onPlatform = traitsFor(channel).ordersCarrySessionId ? s.platformId : null;
    const [results, sold] = onPlatform
      ? await Promise.all([
          prisma.flashSaleChannel
            .findUnique({ where: { channelId: channel.id }, select: { feeRate: true } })
            .then((row) => sessionResults(channel.id, [onPlatform], feeRateOf(channel, row))),
          sessionLeafSales(channel.id, onPlatform),
        ])
      : [null, null];
    return {
      id: s.id,
      startAt: s.startAt,
      endAt: s.endAt,
      status: s.status,
      reason: s.reason,
      productCount: s.productCount,
      leafCount: s.leafCount,
      failedCount: s.failedCount,
      skipped: payload.skipped,
      result: results && onPlatform ? resultView(results.get(onPlatform), seesCost) : null,
      // sold = null: đợt chưa lên sàn. Số cái đã bán không tính đơn hủy / hoàn.
      products: payload.products.map((p) => ({
        ...p,
        leaves: p.leaves.map((l) => ({ ...l, profit: seesCost ? l.profit : null, sold: sold ? (sold.get(l.externalId)?.units ?? 0) : null })),
      })),
    };
  })
);

export default router;
