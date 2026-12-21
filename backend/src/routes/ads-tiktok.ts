// ============================================================
// ROUTES QUẢNG CÁO TIKTOK (GMV Max — TikTok Marketing API) — CHỈ ĐỌC
//
// Mount /api/quang-cao/tiktok (JWT + lá ads.tiktok + gói + có gian). Tách khỏi
// routes/ads.ts vì GMV Max khác bản chất Shopee/Lazada: không ví, không từ
// khóa, một bộ số (không direct/broad), và thứ chủ shop cần soi là VIDEO.
//
//   GET  /                       — tổng quan: campaign + số theo ngày (đọc DB, worker kéo)
//   GET  /campaigns/:id/videos   — soi SỐNG sản phẩm → video của một campaign
//   GET  /campaigns/:id/videos/outside — đếm video NGOÀI bảng soi theo trạng thái sàn (FE gọi sau, không chặn bảng)
//   POST /campaigns/:id/videos/action — LOẠI / KHÔI PHỤC video (lệnh ghi duy nhất, chỉ chủ shop)
//   GET  /video-meta?ids=        — ảnh bìa + kênh + caption (oEmbed công khai, có nhớ đệm)
//   POST /refresh                — nút Làm mới (kéo hạn xung về ngay)
//   GET  /campaigns/:id/auto-rule         — cấu hình LOẠI TỰ ĐỘNG của chiến dịch (+ mặc định gợi ý)
//   PUT  /campaigns/:id/auto-rule         — lưu cấu hình / đổi chế độ Tắt · Diễn tập · Tự loại thật (chủ shop)
//   POST /campaigns/:id/auto-rule/preview — CHẠY THỬ cấu hình trên số thật, không ghi gì
//   POST /campaigns/:id/auto-rule/copy    — sao chép cấu hình sang chiến dịch khác cùng gian
//   GET  /campaigns/:id/auto-rule/backtest — ĐỐI CHIẾU DIỄN TẬP: video máy định loại, từ đó đến nay chạy ra sao
//
// Lệnh ghi (17/09/2026): chỉ THỦ CÔNG theo tay chủ shop, mỗi lệnh một dòng
// AdsActionLog (action exclude_video | restore_video, mode live, verdict manual).
// Sàn áp dụng sau ~20 phút và không trả kết quả từng video → video vừa thao tác
// được đánh dấu "đang chờ" từ chính sổ hành động cho tới khi report đổi trạng thái.
//
// Cách ly: mọi truy vấn đi qua gian của req.ownerId + TiktokAdsStoreLink của
// chính gian đó — token có thể thấy shop của seller khác (người chạy quảng cáo
// thuê) nhưng không đường nào ở đây chạm tới shop ngoài.
//
// Chưa có ROAS hòa vốn như Shopee: lợi nhuận đơn TikTok ĐÃ trừ phí GMV Max
// (quyết toán trừ trong đơn) nên biên lãi "chưa trừ ads" phải bóc riêng — để
// đợt sau, không đoán.
// ============================================================

import { Router } from "express";
import { ChannelName } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAdmin, type AuthRequest } from "../middleware/auth";
import { nudgeAdsSyncIfStale, requestAdsRefresh } from "../services/sync-schedule";
import { dateKey, vnDateKey, vnDateKeyOf } from "../lib/ads-dates";
import {
  GMV_MAX_CREATIVE_BATCH,
  getTiktokAdsLinkStatus,
  isTiktokAdsConfigured,
  updateGmvMaxCreatives,
} from "../integrations/tiktok-ads";
import { TIKTOK_AD_TYPE_LIVE, compareTiktokCampaigns, isTiktokLiveCampaign } from "../integrations/tiktok-ads/campaign-status";
import { getTiktokAdsScope, recordTiktokAdsFailure, tiktokReportRange, verifyTiktokAdsLink } from "../integrations/tiktok-ads/sync";
import {
  DEFAULT_FX_CONFIG,
  feeFactorOf,
  isForeignCurrency,
  loadFxConfigs,
  rebuildTiktokAdSpend,
  recomputeTiktokFx,
  sanitizeFxConfig,
  tiktokFxDisabled,
  type FxConfig,
} from "../integrations/tiktok-ads/fx";
import { ensureFxRates, latestFxRate } from "../services/fx-rates";
import {
  VIDEO_ACTIONS,
  VIDEO_ACTION_EXCLUDE,
  VIDEO_ACTION_RESTORE,
  VIDEO_ACTION_CONFIG_CHANGE,
  VIDEO_HISTORY_ACTIONS,
  VIDEO_VERDICT_MANUAL,
  CUSTOM_VIDEO_SELECTION_HELP,
  buildVideoActionReasons,
  clampHistoryLimit,
  decodeHistoryCursor,
  encodeHistoryCursor,
  historyCursorWhere,
  isCustomVideoSelectionError,
  parseVideoActionReasons,
  serializeVideoActionLog,
  videoActionNote,
} from "../integrations/tiktok-ads/action-log";
import {
  GMV_MAX_EXCLUDED_STATUS,
  GMV_MAX_LIVE_VIDEO_STATUSES,
  GMV_MAX_DAILY_MAX_RANGE_DAYS,
  GMV_MAX_OUTSIDE_VIDEO_STATUSES,
  clampGmvMaxRange,
  fetchGmvMaxCampaignProducts,
  fetchGmvMaxCampaignVideoDays,
  fetchGmvMaxCampaignVideos,
  tallyVideoStatuses,
} from "../integrations/tiktok-ads/report";
import { backtestStartDate, buildDryRunBacktest, type DryRunPlan } from "../integrations/tiktok-ads/backtest";
import {
  computeTiktokAdsBreakeven,
  computeTiktokProductBreakevens,
  saveCampaignProductIds,
} from "../integrations/tiktok-ads/breakeven";
import { campaignEstProfit, perOrderBreakevenTarget, tiktokDailyBudget } from "../integrations/tiktok-ads/per-order-billing";
import { TIKTOK_MARGIN_WINDOW_DAYS, type TiktokBreakeven } from "../lib/tiktok-breakeven";
import { avgDailySpendOf, campaignAdvice, type CampaignAdvice, noOrdersWindowOk } from "../integrations/tiktok-ads/campaign-advice";
import { loadCampaignFullDays, loadMinKeepPer100, loadStepChecks, saveMinKeepPer100 } from "../integrations/tiktok-ads/advice-inputs";
import { MIN_ORDERS_FOR_MARGIN } from "../integrations/shopee/ads-insights";
import { VIDEO_STATUS_SENDING, sendVideoCommand } from "../integrations/tiktok-ads/send-command";
import { VIDEO_META_MAX_IDS, getTiktokVideoMeta } from "../integrations/tiktok-ads/video-meta";
import {
  AUTO_RULE_MODES,
  BREAKEVEN_MIN_COVERAGE_PCT,
  autoCommandReferenceId,
  breakevenUnusableReason,
  describeConfigChanges,
  parseRehearsedConfig,
  resolveHardLevel,
  ruleNumbersChanged,
  staleRehearsalDays,
  sanitizeAutoRuleConfig,
  summarizeAutoPlan,
  unrehearsedFields,
  type AutoRuleMode,
} from "../integrations/tiktok-ads/auto-rules";
import {
  AUTO_RUN_EARLIEST_HOUR,
  VIDEO_VERDICT_AUTO,
  applyAutoPlan,
  autoPlanDataProblem,
  buildAutoPlan,
  defaultAutoRuleFor,
  ruleRowToConfig,
  trackCampaignVideos,
  vnHourNow,
} from "../integrations/tiktok-ads/auto-run";

export const adsTiktokRouter = Router();

/** LIVE GMV Max chỉ có số chiến dịch × ngày — sàn không có tầng sản phẩm/video cho loại này. */
const LIVE_CAMPAIGN_NO_VIDEOS =
  "Chiến dịch LIVE GMV Max không có danh sách video để soi hay loại — Hubsell chỉ ghi chi phí, đơn và doanh thu theo ngày.";

function parseDays(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(30, Math.max(1, Math.trunc(n))) : 7;
}

/** ROI hòa vốn gửi cho UI (số làm tròn ở FE). null = gian chưa tính được gì. */
/** `perOrderBilling`: chiến dịch thu phí theo đơn có mức hòa vốn riêng — cùng số với nhận định (per-order-billing.ts). */
function breakevenForUi(b: TiktokBreakeven | undefined | null, perOrderBilling = false) {
  if (!b) return null;
  // Lát 0 (18/10) từng trả `problem` + `check` (so với doanh thu TikTok) — bỏ 28/10/2026: phần chưa nối được sản phẩm nằm trong
  // costCoveragePct / unlinkedRevenue; mobile đọc `problem` tùy chọn nên thiếu trường vẫn chạy.
  return {
    roi: perOrderBilling ? perOrderBreakevenTarget(b) : b.breakevenRoi,
    perOrderBilling,
    margin: b.margin,
    negativeMargin: b.negativeMargin,
    source: b.source,
    orders: b.orders,
    cancelledOrders: b.cancelledOrders,
    pendingOrders: b.pendingOrders,
    costCoveragePct: b.costCoveragePct,
    unlinkedRevenue: b.unlinkedRevenue,
    suspectGiftOrders: b.suspectGiftOrders,
  };
}

/** Biên lãi để tính sàn nấc hạ ROI (loadStepChecks). */
function trustedMargin(b: TiktokBreakeven | undefined | null): number | null | undefined {
  return b?.margin;
}

async function ownedTiktokChannels(ownerId: string) {
  return prisma.channel.findMany({
    where: { userId: ownerId, channelName: ChannelName.TIKTOK, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    select: { id: true, shopName: true, lastAdsSyncAt: true },
  });
}

// TAB "HÒA VỐN SẢN PHẨM" (anh Trung 18/09 khuya): ROI hòa vốn của từng sản phẩm, hoàn toàn từ Lãi/Lỗ thực hiện — chỉ đơn ĐÃ
// ĐỐI SOÁT (giao thành công / hoàn xong). Chỉ đọc DB, không gọi TikTok → gian CHƯA nối quảng cáo vẫn xem được (đúng lúc cần
// nhất: trước khi quyết định chạy quảng cáo cho sản phẩm nào).
adsTiktokRouter.get("/product-breakeven", async (req: AuthRequest, res, next) => {
  try {
    const channels = await ownedTiktokChannels(req.ownerId!);
    const requestedId = typeof req.query.channelId === "string" ? req.query.channelId : "";
    const selected = channels.find((c) => c.id === requestedId) ?? channels[0] ?? null;
    const base = { channels: channels.map((c) => ({ id: c.id, shopName: c.shopName })), selectedChannelId: selected?.id ?? null };
    if (!selected) {
      res.json({ ...base, windowDays: TIKTOK_MARGIN_WINDOW_DAYS, minOrders: MIN_ORDERS_FOR_MARGIN, minCoveragePct: BREAKEVEN_MIN_COVERAGE_PCT, shop: null, products: [] });
      return;
    }
    const r = await computeTiktokProductBreakevens({ id: selected.id, userId: req.ownerId! }, BREAKEVEN_MIN_COVERAGE_PCT);
    res.json({
      ...base,
      windowDays: r.windowDays,
      /** Dưới số đơn đã đối soát này thì con số chỉ để tham khảo (cùng mốc với hòa vốn chiến dịch). */
      minOrders: MIN_ORDERS_FOR_MARGIN,
      minCoveragePct: BREAKEVEN_MIN_COVERAGE_PCT,
      shop: breakevenForUi(r.shop),
      products: r.products.map((p) => ({ ...p, breakeven: breakevenForUi(p.breakeven) })),
    });
  } catch (err) {
    next(err);
  }
});

// ROI QUẢNG CÁO THẬT CỦA TỪNG SẢN PHẨM cho tab Hòa vốn sản phẩm — tách riêng vì phải gọi TikTok (1 call / chiến dịch ĐANG
// CHẠY, 30 ngày) còn bảng hòa vốn chỉ đọc DB: FE gọi endpoint này SAU khi bảng đã lên. Gian chưa nối quảng cáo → linked false.
// Lưu ý đọc số: doanh thu GMV Max của sản phẩm gồm cả đơn tự nhiên → ROI thật của riêng quảng cáo chỉ có thể THẤP hơn số này.
const PRODUCT_ADS_DAYS = 30;
const PRODUCT_ADS_MAX_CAMPAIGNS = 20;

adsTiktokRouter.get("/product-breakeven/ads", async (req: AuthRequest, res, next) => {
  try {
    const channels = await ownedTiktokChannels(req.ownerId!);
    const requestedId = typeof req.query.channelId === "string" ? req.query.channelId : "";
    const selected = channels.find((c) => c.id === requestedId) ?? channels[0] ?? null;
    const scope = selected ? await getTiktokAdsScope(selected.id) : null;
    const from = vnDateKey(PRODUCT_ADS_DAYS - 1);
    const to = vnDateKey(0);
    if (!selected || !scope) {
      res.json({ linked: false, from, to, campaigns: 0, products: {} });
      return;
    }
    const campaigns = await prisma.adsCampaign.findMany({
      where: { channelId: selected.id, status: "ongoing", adType: { not: TIKTOK_AD_TYPE_LIVE } },
      orderBy: { lastSyncedAt: "desc" },
      take: PRODUCT_ADS_MAX_CAMPAIGNS,
      select: { id: true, campaignId: true, itemIds: true, name: true, roasTarget: true, budget: true, perOrderBilling: true, roasTargetChangedAt: true, roasTargetPrev: true, maxDeliverySince: true },
    });
    const range = await tiktokReportRange(scope, from, to);
    const products: Record<string, { cost: number; orders: number; gmv: number; roi: number | null; advice: CampaignAdvice | null; adviceCampaign: string }> = {};
    /** Chiến dịch tiêu nhiều nhất cho từng sản phẩm — mục tiêu + ngân sách của nó là thứ đem ra chẩn đoán. */
    const mainCampaignOf = new Map<string, { campaign: (typeof campaigns)[number]; cost: number }>();
    try {
      for (const c of campaigns) {
        const rows = await fetchGmvMaxCampaignProducts(range, c.campaignId);
        await saveCampaignProductIds(c.id, c.itemIds, rows.map((r) => r.spuId)).catch(() => {});
        for (const r of rows) {
          if (!r.spuId) continue;
          const cur = (products[r.spuId] ??= { cost: 0, orders: 0, gmv: 0, roi: null, advice: null, adviceCampaign: "" });
          cur.cost += r.cost;
          cur.orders += r.orders;
          cur.gmv += r.gmv;
          const main = mainCampaignOf.get(r.spuId);
          if (!main || r.cost > main.cost) mainCampaignOf.set(r.spuId, { campaign: c, cost: r.cost });
        }
      }
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số quảng cáo từ TikTok: ${(err as Error).message}` });
      return;
    }
    for (const p of Object.values(products)) p.roi = p.cost > 0 ? p.gmv / p.cost : null;

    // NHẬN ĐỊNH CỦA SẢN PHẨM ĐANG CHẠY = đúng bộ chẩn đoán của trang chiến dịch (campaign-advice.ts) — hai trang phải nói cùng một câu
    // (anh Trung 19/09). Hòa vốn lấy của CHÍNH sản phẩm; mục tiêu + ngân sách + % ngân sách lấy của chiến dịch tiêu nhiều nhất cho nó.
    const perf = await prisma.adsCampaignDailyPerf.findMany({
      where: { adsCampaignId: { in: campaigns.map((c) => c.id) }, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      select: { adsCampaignId: true, date: true, expense: true },
    });
    const daysOf = new Map<string, { date: string; expense: number }[]>();
    for (const d of perf) {
      const list = daysOf.get(d.adsCampaignId) ?? [];
      list.push({ date: dateKey(d.date), expense: Number(d.expense) });
      daysOf.set(d.adsCampaignId, list);
    }
    const be = await computeTiktokProductBreakevens({ id: selected.id, userId: req.ownerId! }, BREAKEVEN_MIN_COVERAGE_PCT).catch(() => null);
    const rowOf = new Map((be?.products ?? []).map((r) => [r.productId, r] as const));
    // Lãi mong muốn của gian + so lãi trước/sau nấc hạ: biên của chiến dịch = biên của sản phẩm chính nó đang chạy.
    const minKeepPer100 = await loadMinKeepPer100(selected.id);
    const marginOfCampaign = new Map<string, number | null>();
    for (const spuId of Object.keys(products)) {
      const main = mainCampaignOf.get(spuId)?.campaign;
      const row = rowOf.get(spuId);
      if (main && row && !marginOfCampaign.has(main.id)) marginOfCampaign.set(main.id, row.breakeven?.margin ?? null);
    }
    const stepChecks = await loadStepChecks(
      campaigns.map((c) => ({
        id: c.id,
        roasTarget: c.roasTarget != null ? Number(c.roasTarget) : null,
        roasTargetChangedAt: c.roasTargetChangedAt,
        roasTargetPrev: c.roasTargetPrev != null ? Number(c.roasTargetPrev) : null,
      })),
      (id) => marginOfCampaign.get(id)
    );
    const fullDays = await loadCampaignFullDays(campaigns.map((c) => c.id), vnDateKey(0));
    for (const [spuId, p] of Object.entries(products)) {
      const main = mainCampaignOf.get(spuId)?.campaign;
      const row = rowOf.get(spuId);
      if (!main || !row) continue;
      p.adviceCampaign = main.name;
      p.advice = campaignAdvice({
        status: "ongoing",
        roasTarget: main.roasTarget != null ? Number(main.roasTarget) : null,
        budget: Number(main.budget),
        perOrderBilling: main.perOrderBilling,
        breakeven: row.breakeven,
        breakevenProblem: row.verdict === "ok" || row.verdict === "target_below" ? "" : row.reason,
        spend: p.cost,
        gmv: p.gmv,
        orders: p.orders,
        fullDaysRunning: fullDays.get(main.id) ?? 0,
        avgDailySpend: avgDailySpendOf(daysOf.get(main.id) ?? [], to),
        roasTargetChangedAt: main.roasTargetChangedAt,
        minKeepPer100,
        stepCheck: stepChecks.get(main.id) ?? null,
        maxDeliverySince: main.maxDeliverySince,
        roasTargetPrev: main.roasTargetPrev != null ? Number(main.roasTargetPrev) : null,
      });
    }
    res.json({ linked: true, from, to, campaigns: campaigns.length, products, minKeepPer100 });
  } catch (err) {
    next(err);
  }
});

adsTiktokRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const configured = isTiktokAdsConfigured();
    const channels = await ownedTiktokChannels(req.ownerId!);
    const requestedId = typeof req.query.channelId === "string" ? req.query.channelId : "";
    const selected = channels.find((c) => c.id === requestedId) ?? channels[0] ?? null;
    // Khoảng ngày theo lịch VN (?from=&to= của bộ lọc chuẩn; ?days= là đường cũ).
    const period = clampGmvMaxRange(
      { from: req.query.from, to: req.query.to, fallbackDays: parseDays(req.query.days) },
      vnDateKey(0)
    );
    // Bảng "gian ↔ tài khoản quảng cáo": mỗi gian có thể nối một tài khoản khác nhau.
    const links = await prisma.tiktokAdsStoreLink.findMany({
      where: { channelId: { in: channels.map((c) => c.id) } },
      select: { channelId: true, status: true, advertiserName: true, lastSyncError: true, auth: { select: { status: true } } },
    });
    const linkOf = new Map(links.map((l) => [l.channelId, l]));
    const base = {
      configured,
      channels: channels.map((c) => {
        const l = linkOf.get(c.id);
        return {
          id: c.id,
          shopName: c.shopName,
          ads: l
            ? {
                status: l.auth.status === "ACTIVE" ? l.status : "REVOKED",
                advertiserName: l.advertiserName,
                problem:
                  l.auth.status !== "ACTIVE"
                    ? "Tài khoản TikTok đã hủy ủy quyền."
                    : l.status !== "ACTIVE"
                      ? l.lastSyncError || "Tài khoản quảng cáo không còn quyền trên gian."
                      : null,
              }
            : null,
        };
      }),
      selectedChannelId: selected?.id ?? null,
      from: period.startDate,
      to: period.endDate,
    };
    if (!selected) {
      res.json({ ...base, dataFrom: null, breakeven: null, link: null, summary: null, campaigns: [], series: [], adsRefreshing: false, adsSyncedAt: null });
      return;
    }

    const link = await getTiktokAdsLinkStatus(selected.id);
    const rows = await prisma.adsCampaign.findMany({
      where: { channelId: selected.id },
      include: {
        // Cột @db.Date lưu 00:00 UTC của ngày SÀN (giờ VN) → so bằng mốc UTC của chính ngày đó.
        dailyPerf: {
          where: {
            date: { gte: new Date(`${period.startDate}T00:00:00Z`), lte: new Date(`${period.endDate}T00:00:00Z`) },
          },
        },
        tiktokAutoRule: { select: { mode: true, lastRunOn: true, lastRunSummary: true } },
      },
    });
    // Ngày sớm nhất Hubsell có số của gian (lần nối đầu chỉ kéo lùi 30 ngày) — FE báo khi khoảng xem vượt quá.
    const oldest = await prisma.adsCampaignDailyPerf.aggregate({
      where: { adsCampaign: { channelId: selected.id } },
      _min: { date: true },
    });

    // ROI HÒA VỐN (đơn ĐÃ ĐỐI SOÁT trong 60 ngày, không theo bộ lọc): căn cứ thật cho ROI mục tiêu / mức loại. Hỏng thì trang vẫn lên.
    const breakeven = await computeTiktokAdsBreakeven({ id: selected.id, userId: req.ownerId! }).catch((err) => {
      console.error("[TikTok Ads] Tính ROI hòa vốn lỗi:", (err as Error).message);
      return null;
    });

    // Lãi mong muốn của gian (cấu hình) + so lãi trước/sau nấc hạ gần nhất — hai đầu vào phụ của chẩn đoán.
    const minKeepPer100 = await loadMinKeepPer100(selected.id);
    const stepChecks = await loadStepChecks(
      rows.map((c) => ({
        id: c.id,
        roasTarget: c.roasTarget != null ? Number(c.roasTarget) : null,
        roasTargetChangedAt: c.roasTargetChangedAt,
        roasTargetPrev: c.roasTargetPrev != null ? Number(c.roasTargetPrev) : null,
      })),
      (id) => trustedMargin(breakeven?.byCampaignRowId.get(id))
    );

    // Số ngày trọn chiến dịch đã có số — ca "không ra đơn" (15/10/2026).
    const fullDays = await loadCampaignFullDays(rows.map((c) => c.id), vnDateKey(0));
    // Chỉ xét ca "không ra đơn" khi khoảng xem có đủ 3 ngày trọn VÀ kết nối quảng cáo còn hiệu lực (mất kết nối → số DB không cập nhật,
    // 0 đơn là do thiếu số chứ không phải TikTok không phân phối — gian demo 15/10 báo nhầm cả 6 chiến dịch).
    const selLink = selected ? linkOf.get(selected.id) : undefined;
    const noOrdersOk = !!selLink && selLink.auth.status === "ACTIVE" && selLink.status === "ACTIVE" && noOrdersWindowOk(period.startDate, period.endDate, vnDateKey(0));
    const seriesMap = new Map<string, { spend: number; gmv: number; orders: number }>();
    // TÀI KHOẢN QUẢNG CÁO NGOẠI TỆ (21/12/2026, integrations/tiktok-ads/fx.ts): cột expense / broadGmv đã là đồng (chưa phí nạp).
    // Phí nạp khách khai chỉ cộng vào SỐ TIỀN hiển thị (Chi phí, Chi phí / đơn, Lãi-lỗ ước tính, chuỗi theo ngày); ROI thực + nhận
    // định giữ đúng tỷ lệ TikTok báo. Đang tắt gấp → không trả trường ngoại tệ nào, trang hiện như trước.
    const fxOn = !tiktokFxDisabled();
    const foreignOf = (c: { currency: string }) => fxOn && isForeignCurrency(c.currency);
    const fxConfigs = rows.some(foreignOf) ? await loadFxConfigs(selected.id) : new Map<string, FxConfig>();
    const fxConfigOf = (currency: string) => fxConfigs.get(currency) ?? DEFAULT_FX_CONFIG;
    /** Theo loại tiền → theo ngày: nguyên tệ sàn báo, tỷ giá đã dùng, chi phí quy đổi (có phí nạp) — bảng của tab Cài đặt tỷ giá. */
    const fxDays = new Map<string, Map<string, { spendOrig: number; rate: number; spend: number }>>();
    let spendBeforeFee = 0;
    const campaigns = rows.map((c) => {
      const live = isTiktokLiveCampaign(c);
      const foreign = foreignOf(c);
      const fee = foreign ? feeFactorOf(fxConfigOf(c.currency)) : 1;
      /** Chi phí đồng CHƯA phí nạp — mẫu số của ROI thực và đầu vào của nhận định. */
      let spend = 0;
      let orders = 0;
      let gmv = 0;
      let spendOrig = 0;
      let gmvOrig = 0;
      for (const p of c.dailyPerf) {
        spend += Number(p.expense);
        orders += p.broadOrder;
        gmv += Number(p.broadGmv);
        const key = dateKey(p.date);
        const point = seriesMap.get(key) ?? { spend: 0, gmv: 0, orders: 0 };
        point.spend += Number(p.expense) * fee;
        point.gmv += Number(p.broadGmv);
        point.orders += p.broadOrder;
        seriesMap.set(key, point);
        if (foreign && p.expenseOrig != null) {
          spendOrig += Number(p.expenseOrig);
          gmvOrig += Number(p.gmvOrig ?? 0);
          const byDay = fxDays.get(c.currency) ?? new Map<string, { spendOrig: number; rate: number; spend: number }>();
          const d = byDay.get(key) ?? { spendOrig: 0, rate: 0, spend: 0 };
          d.spendOrig += Number(p.expenseOrig);
          d.rate = Math.max(d.rate, Number(p.fxRate ?? 0));
          d.spend += Number(p.expense) * fee;
          byDay.set(key, d);
          fxDays.set(c.currency, byDay);
        }
      }
      spendBeforeFee += spend;
      // Chiến dịch ngoại tệ: ROI lấy thẳng từ số nguyên tệ (tỷ giá mỗi ngày một khác nên tỷ lệ của số đồng lệch vài phần nghìn).
      const roi = foreign && spendOrig > 0 ? gmvOrig / spendOrig : spend > 0 ? gmv / spend : null;
      /** Tiền quảng cáo thật trả trong kỳ (có phí nạp) — số khách nhìn ở cột Chi phí. */
      const spendPaid = spend * fee;
      const roasTarget = c.roasTarget != null ? Number(c.roasTarget) : null;
      return {
        id: c.id,
        campaignId: c.campaignId,
        name: c.name,
        status: c.status,
        /** true = LIVE GMV Max (quảng cáo phiên live): có số chiến dịch × ngày, KHÔNG soi video / luật tự động / hòa vốn SP. */
        live,
        biddingMethod: c.biddingMethod,
        /** Lúc Hubsell thấy chiến dịch chuyển sang Phân phối tối đa (08/11/2026); null = ROI mục tiêu / chưa có mốc. */
        maxDeliverySince: c.maxDeliverySince,
        roasTarget,
        /** 0 = không giới hạn. */
        budget: tiktokDailyBudget(Number(c.budget)),
        /** true = chiến dịch Doanh số thuần: TikTok trừ phí thẳng vào đơn, không trừ số dư quảng cáo (per-order-billing.ts). */
        perOrderBilling: c.perOrderBilling,
        spend: spendPaid,
        orders,
        gmv,
        roi,
        costPerOrder: orders > 0 ? spendPaid / orders : null,
        // Chiến dịch ngoại tệ: loại tiền + số NGUYÊN TỆ sàn báo (khách đối chiếu Ads Manager; ngân sách là số khách tự gõ).
        ...(foreign
          ? { currency: c.currency, spendOrig, gmvOrig, budgetOrig: c.budgetOrig != null ? Number(c.budgetOrig) : null }
          : {}),
        /** Đang chạy, có tiêu tiền, mà ROI thực thấp hơn ROI mục tiêu đã đặt (thu phí theo đơn thì ROI luôn bằng mục tiêu, chỉ lệch do làm tròn). */
        belowTarget: c.status === "ongoing" && !c.perOrderBilling && roasTarget != null && roi != null && roi < roasTarget,
        breakeven: breakevenForUi(breakeven?.byCampaignRowId.get(c.id), c.perOrderBilling),
        /** Lãi/lỗ ước tính trong kỳ xem = doanh thu × biên lãi trước quảng cáo − chi phí (lib/tiktok-breakeven.ts). null = chưa có biên lãi. */
        estProfit: campaignEstProfit(c.perOrderBilling, gmv, spendPaid, breakeven?.byCampaignRowId.get(c.id)),
        /** Loại video tự động: chế độ + lượt xét gần nhất (null = chưa cấu hình = Tắt). */
        auto: c.tiktokAutoRule ? autoStatusOf(c.tiktokAutoRule) : null,
        /** Nhận định (campaign-advice.ts) — cùng bộ chẩn đoán với trang chiến dịch và tab Hòa vốn sản phẩm (anh Trung 08/10:
            khách phải xem được nhận định của mọi chiến dịch đang chạy ngay trên bảng, không phải mở từng cái).
            Chiến dịch LIVE: không có tầng video/sản phẩm để làm theo lời khuyên → không nhận định. */
        advice: live ? null : campaignAdvice({
          status: c.status,
          roasTarget,
          budget: Number(c.budget),
          ...(foreign ? { currency: c.currency, budgetOrig: c.budgetOrig != null ? Number(c.budgetOrig) : null } : {}),
          perOrderBilling: c.perOrderBilling,
          breakeven: breakeven?.byCampaignRowId.get(c.id) ?? null,
          spend,
          gmv,
          orders,
          fullDaysRunning: noOrdersOk ? (fullDays.get(c.id) ?? 0) : null,
          avgDailySpend: avgDailySpendOf(
            c.dailyPerf.map((p) => ({ date: dateKey(p.date), expense: Number(p.expense) })),
            vnDateKey(0)
          ),
          roasTargetChangedAt: c.roasTargetChangedAt,
          minKeepPer100,
          stepCheck: stepChecks.get(c.id) ?? null,
          maxDeliverySince: c.maxDeliverySince,
          roasTargetPrev: c.roasTargetPrev != null ? Number(c.roasTargetPrev) : null,
        }),
      };
    });
    // NHÓM trạng thái trước (đang chạy luôn trên cùng → tạm dừng → đã dừng), trong nhóm
    // tiêu nhiều đứng trước. Trước 07/10 xếp theo chi tiêu trước nên chiến dịch đã tắt mà
    // tuần trước tiêu nhiều vẫn chèn lên trên chiến dịch đang chạy (anh Trung).
    campaigns.sort(compareTiktokCampaigns);

    const spend = campaigns.reduce((s, c) => s + c.spend, 0);
    const orders = campaigns.reduce((s, c) => s + c.orders, 0);
    const gmv = campaigns.reduce((s, c) => s + c.gmv, 0);

    // Tab "Cài đặt tỷ giá": mỗi loại tiền ngoại tệ của gian một mục (kể cả kỳ đang xem không tiêu đồng nào).
    const fx = [];
    for (const currency of [...new Set(rows.filter(foreignOf).map((c) => c.currency))].sort()) {
      const cfg = fxConfigOf(currency);
      let latest = await latestFxRate(currency);
      if (!latest) {
        await ensureFxRates([currency], [vnDateKey(0)]);
        latest = await latestFxRate(currency);
      }
      const base = cfg.mode === "fixed" && cfg.fixedRate ? cfg.fixedRate : (latest?.rate ?? 0);
      const days = [...(fxDays.get(currency) ?? new Map<string, { spendOrig: number; rate: number; spend: number }>()).entries()]
        .map(([date, d]) => ({ date, spendOrig: Math.round(d.spendOrig * 100) / 100, rate: d.rate, feePct: cfg.feePct, spend: Math.round(d.spend) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      fx.push({
        advertiserName: link.advertiserName ?? "",
        currency,
        mode: cfg.mode,
        fixedRate: cfg.fixedRate,
        /** Giá bán Vietcombank gần nhất (chưa phí) — chưa lấy được thì bằng tỷ giá tự nhập. */
        rate: latest?.rate ?? cfg.fixedRate ?? 0,
        rateDate: latest?.date ?? vnDateKey(0),
        feePct: cfg.feePct,
        effectiveRate: Math.round(base * feeFactorOf(cfg)),
        spendOrig: Math.round(days.reduce((s, d) => s + d.spendOrig, 0) * 100) / 100,
        days,
      });
    }
    // Tổng lãi/lỗ ước tính: chỉ cộng chiến dịch đã có biên lãi; cả gian chưa có thì null (thẻ số hiện "—").
    const withProfit = campaigns.filter((c) => c.estProfit != null);
    const estProfit = withProfit.length ? withProfit.reduce((s, c) => s + (c.estProfit as number), 0) : null;

    res.json({
      ...base,
      dataFrom: oldest._min.date ? dateKey(oldest._min.date) : null,
      breakeven: breakevenForUi(breakeven?.shop),
      /** Lãi tối thiểu muốn giữ sau quảng cáo (đ/100đ doanh thu) — sàn hạ ROI mục tiêu; khách sửa qua PUT /profit-config. */
      minKeepPer100,
      link,
      summary: {
        spend,
        orders,
        gmv,
        // ROI toàn gian theo đúng tỷ lệ TikTok báo: mẫu số là chi phí CHƯA phí nạp (gian tiền Việt: hai số bằng nhau).
        roi: spendBeforeFee > 0 ? gmv / spendBeforeFee : null,
        costPerOrder: orders > 0 ? spend / orders : null,
        liveCampaigns: campaigns.filter((c) => c.status === "ongoing").length,
        belowTargetCount: campaigns.filter((c) => c.belowTarget).length,
        estProfit,
      },
      campaigns,
      /** Tài khoản quảng cáo ngoại tệ của gian + cài đặt tỷ giá đang dùng; [] = gian chỉ tiêu tiền Việt. */
      fx,
      series: [...seriesMap.entries()]
        .map(([date, v]) => ({ date, ...v }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      // Gian đã nối mà số cũ → kéo hạn xung về ngay; FE tự nạp lại sau ít giây.
      adsRefreshing: link.linked && link.status === "ACTIVE" ? await nudgeAdsSyncIfStale(selected.id) : false,
      adsSyncedAt: selected.lastAdsSyncAt?.toISOString() ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// LỊCH SỬ LOẠI / KHÔI PHỤC — CHIA TRANG (anh Trung 24/10/2026: "đã chia trang chưa hay dàn hết một trang?"). Chỉ đọc DB,
// KHÔNG gọi TikTok (payload /videos là 2–3 lệnh sàn, không nên gọi lại chỉ để lật trang sổ). Keyset theo (createdAt, id)
// DESC, 20 mục/trang, `total` để FE ghi "Tải thêm N lệnh". Trạng thái HIỆN TẠI của từng video (còn bị loại?) FE lấy từ
// payload /videos đang có — route này không lặp lại việc đó.
adsTiktokRouter.get("/campaigns/:id/videos/history", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await prisma.adsCampaign.findFirst({
      where: { id: String(req.params.id), channel: { userId: req.ownerId!, channelName: ChannelName.TIKTOK } },
      select: { id: true },
    });
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const limit = clampHistoryLimit(req.query.limit);
    const cursor = decodeHistoryCursor(req.query.cursor);
    const baseWhere = { adsCampaignId: campaign.id, action: { in: VIDEO_HISTORY_ACTIONS } };
    const [total, logs] = await Promise.all([
      prisma.adsActionLog.count({ where: baseWhere }),
      prisma.adsActionLog.findMany({
        where: cursor ? { AND: [baseWhere, historyCursorWhere(cursor)] } : baseWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1, // dư 1 để biết còn trang sau mà không đếm lại
        select: { id: true, action: true, mode: true, verdict: true, status: true, error: true, reasons: true, createdAt: true },
      }),
    ]);
    const page = logs.slice(0, limit);
    const last = page[page.length - 1];
    res.json({
      items: page.map(serializeVideoActionLog),
      nextCursor: logs.length > limit && last ? encodeHistoryCursor(last) : null,
      total,
    });
  } catch (err) {
    next(err);
  }
});

// VIDEO NGOÀI BẢNG SOI (anh Trung 18/09: chiến dịch được bồi video liên tục — cho thấy đủ bức tranh mà không làm rối
// bảng): đếm theo trạng thái những nhóm Hubsell không đưa vào bảng (TikTok tự ngưng rải, chờ creator cấp quyền, không
// hoạt động…). Tách endpoint riêng để trang gọi SAU khi bảng đã lên — nhóm này của TC054 là ~1.600 dòng (2 trang report).
adsTiktokRouter.get("/campaigns/:id/videos/outside", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await prisma.adsCampaign.findFirst({
      where: { id: String(req.params.id), channel: { userId: req.ownerId!, channelName: ChannelName.TIKTOK } },
      select: { id: true, campaignId: true, channelId: true, itemIds: true, adType: true },
    });
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    if (isTiktokLiveCampaign(campaign)) {
      res.status(400).json({ error: LIVE_CAMPAIGN_NO_VIDEOS });
      return;
    }
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok hoặc kết nối đã hết hiệu lực." });
      return;
    }
    const period = clampGmvMaxRange(
      { from: req.query.from, to: req.query.to, fallbackDays: parseDays(req.query.days) },
      vnDateKey(0)
    );
    const range = await tiktokReportRange(scope, period.startDate, period.endDate);
    try {
      // Sản phẩm của chiến dịch đã được lượt ngày / trang soi video lưu sẵn → khỏi tốn thêm một call.
      const spuIds = campaign.itemIds
        ? campaign.itemIds.split(",")
        : (await fetchGmvMaxCampaignProducts(range, campaign.campaignId)).map((p) => p.spuId).filter(Boolean);
      const rows = spuIds.length > 0 ? await fetchGmvMaxCampaignVideos(range, campaign.campaignId, spuIds, GMV_MAX_OUTSIDE_VIDEO_STATUSES) : [];
      res.json({ from: period.startDate, to: period.endDate, groups: tallyVideoStatuses(rows, GMV_MAX_OUTSIDE_VIDEO_STATUSES) });
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số từ TikTok: ${(err as Error).message}` });
    }
  } catch (err) {
    next(err);
  }
});

/** Sàn cần ~20 phút để đổi trạng thái video; quá mốc này coi như lệnh đã ngấm (hoặc đã hỏng). */
const PENDING_WINDOW_MS = 30 * 60 * 1000;

/** videoId → hành động còn đang chờ sàn áp dụng, đọc từ sổ hành động gần đây của campaign. */
async function pendingVideoActions(adsCampaignId: string): Promise<Map<string, "REMOVE" | "ADD">> {
  const logs = await prisma.adsActionLog.findMany({
    where: {
      adsCampaignId,
      action: { in: VIDEO_ACTIONS },
      // SENDING = đã ghi sổ, lệnh có thể đã tới sàn nhưng chưa chốt được kết quả → vẫn coi là đang chờ sàn áp dụng.
      status: { in: ["SUCCESS", VIDEO_STATUS_SENDING] },
      createdAt: { gte: new Date(Date.now() - PENDING_WINDOW_MS) },
    },
    orderBy: { createdAt: "asc" }, // lệnh sau đè lệnh trước trên cùng video
    select: { action: true, reasons: true },
  });
  const out = new Map<string, "REMOVE" | "ADD">();
  for (const l of logs) {
    for (const v of parseVideoActionReasons(l.reasons).videos) {
      out.set(v.videoId, l.action === VIDEO_ACTION_EXCLUDE ? "REMOVE" : "ADD");
    }
  }
  return out;
}

/**
 * Chiến dịch đang để chế độ TỰ CHỌN VIDEO? (27/11/2026) Suy từ lệnh loại / khôi phục THẬT gần nhất đã có kết quả: sàn vừa từ
 * chối vì lý do đó → true. Không gọi thêm sàn, không cột mới; khách đổi chế độ trên TikTok rồi bấm lại thành công thì dòng
 * mới nhất là SUCCESS → dải nhắc tự tắt. Vì vậy trang CHỈ NHẮC, không khóa nút (khóa thì không còn đường nào tự gỡ).
 */
async function campaignVideoSelectionCustom(adsCampaignId: string): Promise<boolean> {
  const last = await prisma.adsActionLog.findFirst({
    where: { adsCampaignId, action: { in: VIDEO_ACTIONS }, mode: "live", status: { in: ["SUCCESS", "FAILED"] } },
    orderBy: { createdAt: "desc" },
    select: { status: true, error: true },
  });
  return last?.status === "FAILED" && isCustomVideoSelectionError(last.error);
}

// Soi SỐNG một campaign: sản phẩm (SPU) + video đang được phân phối, cộng dồn
// `days` ngày. Không lưu DB (một campaign thật có gần 1.800 video). 2–3 call/lượt.
adsTiktokRouter.get("/campaigns/:id/videos", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await prisma.adsCampaign.findFirst({
      where: {
        id: String(req.params.id),
        channel: { userId: req.ownerId!, channelName: ChannelName.TIKTOK },
      },
      select: {
        id: true,
        campaignId: true,
        name: true,
        channelId: true,
        status: true,
        roasTarget: true,
        roasTargetChangedAt: true,
        roasTargetPrev: true,
        maxDeliverySince: true,
        budget: true,
        perOrderBilling: true,
        biddingMethod: true,
        itemIds: true,
        adType: true,
        channel: { select: { shopName: true } },
        tiktokAutoRule: { select: { mode: true, lastRunOn: true, lastRunSummary: true } },
      },
    });
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    if (isTiktokLiveCampaign(campaign)) {
      res.status(400).json({ error: LIVE_CAMPAIGN_NO_VIDEOS });
      return;
    }
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok hoặc kết nối đã hết hiệu lực." });
      return;
    }
    const period = clampGmvMaxRange(
      { from: req.query.from, to: req.query.to, fallbackDays: parseDays(req.query.days) },
      vnDateKey(0)
    );
    const range = await tiktokReportRange(scope, period.startDate, period.endDate);

    try {
      const products = await fetchGmvMaxCampaignProducts(range, campaign.campaignId);
      const spuIds = products.map((p) => p.spuId).filter(Boolean);
      // Ghi lại sản phẩm của chiến dịch (nguồn nối chiến dịch → SKU) rồi mới tính hòa vốn cho đúng SKU.
      if (period.endDate === vnDateKey(0)) await saveCampaignProductIds(campaign.id, campaign.itemIds, spuIds).catch(() => {});
      const breakeven = await computeTiktokAdsBreakeven({ id: campaign.channelId, userId: req.ownerId! }).catch(() => null);
      const campaignBreakeven = breakeven?.byCampaignRowId.get(campaign.id);
      const minKeepPer100 = await loadMinKeepPer100(campaign.channelId);
      const fullDays = await loadCampaignFullDays([campaign.id], vnDateKey(0));
      // Khoảng xem phải đủ 3 ngày trọn mới xét ca "không ra đơn" (scope đã kiểm kết nối còn hiệu lực ở trên).
      const noOrdersOk = noOrdersWindowOk(period.startDate, period.endDate, vnDateKey(0));
      const stepChecks = await loadStepChecks(
        [
          {
            id: campaign.id,
            roasTarget: campaign.roasTarget != null ? Number(campaign.roasTarget) : null,
            roasTargetChangedAt: campaign.roasTargetChangedAt,
            roasTargetPrev: campaign.roasTargetPrev != null ? Number(campaign.roasTargetPrev) : null,
          },
        ],
        () => trustedMargin(campaignBreakeven)
      );
      // Chi tiêu từng ngày của chiến dịch trong khoảng xem (đã có trong DB từ lượt đồng bộ) → % ngân sách ngày đang dùng.
      const perfDays = await prisma.adsCampaignDailyPerf.findMany({
        where: {
          adsCampaignId: campaign.id,
          date: { gte: new Date(`${period.startDate}T00:00:00Z`), lte: new Date(`${period.endDate}T00:00:00Z`) },
        },
        select: { date: true, expense: true },
      });
      const videos =
        spuIds.length > 0
          ? await fetchGmvMaxCampaignVideos(range, campaign.campaignId, spuIds, [
              ...GMV_MAX_LIVE_VIDEO_STATUSES,
              GMV_MAX_EXCLUDED_STATUS,
            ])
          : [];
      const pending = await pendingVideoActions(campaign.id);
      const videoSelectionCustom = await campaignVideoSelectionCustom(campaign.id);
      // Kết luận gần nhất của luật tự động cho từng video (bảng theo dõi) — chip "Máy sẽ loại" / "Cần xem".
      const watches = await prisma.tiktokAdsVideoWatch.findMany({
        where: { adsCampaignId: campaign.id, lastVerdict: { not: "" } },
        select: { videoId: true, lastVerdict: true, lastReason: true, lastVerdictOn: true, graduatedOn: true },
      });
      const watchOf = new Map(watches.map((w) => [w.videoId, w]));
      // Sổ thao tác video của chiến dịch (10 lệnh gần nhất) — đủ sổ ở route /videos/history.
      const logs = await prisma.adsActionLog.findMany({
        where: { adsCampaignId: campaign.id, action: { in: VIDEO_HISTORY_ACTIONS } },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, action: true, mode: true, verdict: true, status: true, error: true, reasons: true, createdAt: true },
      });
      // Thẻ sản phẩm (item_id -1) không phải video — không loại được, bỏ khỏi bảng soi.
      const rows = videos
        .filter((v) => v.videoId && v.videoId !== "-1")
        .map((v) => {
          const wait = pending.get(v.videoId) ?? null;
          const excluded = v.deliveryStatus === GMV_MAX_EXCLUDED_STATUS;
          return {
            ...v,
            roi: v.cost > 0 ? v.gmv / v.cost : null,
            /** Tiêu tiền mà không ra đơn nào trong khoảng ngày đang xem. */
            noOrder: v.cost > 0 && v.orders === 0,
            excluded,
            /** Lệnh vừa gửi mà report chưa đổi trạng thái (sàn áp dụng sau ~20 phút). */
            pending: wait === "REMOVE" && !excluded ? "REMOVE" : wait === "ADD" && excluded ? "ADD" : null,
            /** Kết luận lượt xét tự động gần nhất (null = chưa xét / chiến dịch chưa bật tự động). */
            auto: (() => {
              const w = watchOf.get(v.videoId);
              return w ? { verdict: w.lastVerdict, reason: w.lastReason, on: w.lastVerdictOn, graduatedOn: w.graduatedOn } : null;
            })(),
          };
        })
        .sort((a, b) => Number(b.noOrder) - Number(a.noOrder) || b.cost - a.cost);

      const active = rows.filter((v) => !v.excluded);
      const videoSpend = active.reduce((s, v) => s + v.cost, 0);
      const noOrder = active.filter((v) => v.noOrder);
      res.json({
        campaign: {
          id: campaign.id,
          campaignId: campaign.campaignId,
          name: campaign.name,
          shopName: campaign.channel.shopName,
          channelId: campaign.channelId,
          status: campaign.status,
          biddingMethod: campaign.biddingMethod,
          maxDeliverySince: campaign.maxDeliverySince,
          /** true = lệnh loại / khôi phục gần nhất bị TikTok từ chối vì chiến dịch để chế độ tự chọn video → trang hiện dải nhắc. */
          videoSelectionCustom,
          videoSelectionHelp: videoSelectionCustom ? CUSTOM_VIDEO_SELECTION_HELP : null,
          roasTarget: campaign.roasTarget != null ? Number(campaign.roasTarget) : null,
          spend: products.reduce((s, x) => s + x.cost, 0),
          orders: products.reduce((s, x) => s + x.orders, 0),
          gmv: products.reduce((s, x) => s + x.gmv, 0),
          auto: campaign.tiktokAutoRule ? autoStatusOf(campaign.tiktokAutoRule) : null,
          breakeven: breakevenForUi(campaignBreakeven, campaign.perOrderBilling),
          estProfit: campaignEstProfit(
            campaign.perOrderBilling,
            products.reduce((s, x) => s + x.gmv, 0),
            products.reduce((s, x) => s + x.cost, 0),
            campaignBreakeven
          ),
          budget: tiktokDailyBudget(Number(campaign.budget)),
          perOrderBilling: campaign.perOrderBilling,
          /** Chẩn đoán + việc nên làm (campaign-advice.ts) — khách tự sửa trong Seller Center, Hubsell không sửa được qua API. */
          advice: campaignAdvice({
            status: campaign.status,
            roasTarget: campaign.roasTarget != null ? Number(campaign.roasTarget) : null,
            budget: Number(campaign.budget),
            perOrderBilling: campaign.perOrderBilling,
            breakeven: campaignBreakeven ?? null,
            spend: products.reduce((s, x) => s + x.cost, 0),
            gmv: products.reduce((s, x) => s + x.gmv, 0),
            orders: products.reduce((s, x) => s + x.orders, 0),
            fullDaysRunning: noOrdersOk ? (fullDays.get(campaign.id) ?? 0) : null,
            avgDailySpend: avgDailySpendOf(
              perfDays.map((p) => ({ date: dateKey(p.date), expense: Number(p.expense) })),
              vnDateKey(0)
            ),
            roasTargetChangedAt: campaign.roasTargetChangedAt,
            minKeepPer100,
            stepCheck: stepChecks.get(campaign.id) ?? null,
            maxDeliverySince: campaign.maxDeliverySince,
            roasTargetPrev: campaign.roasTargetPrev != null ? Number(campaign.roasTargetPrev) : null,
          }),
        },
        from: period.startDate,
        to: period.endDate,
        products,
        videos: rows,
        // 10 lệnh mới nhất — đủ cho app mobile 1.4.0 (đọc `actions`) và để web biết có tab Lịch sử hay không; tab web đọc
        // đủ sổ qua GET /campaigns/:id/videos/history (chia trang, 24/10/2026).
        actions: logs.map(serializeVideoActionLog),
        totals: {
          videoCount: active.length,
          spendingCount: active.filter((v) => v.cost > 0).length,
          excludedCount: rows.length - active.length,
          videoSpend,
          noOrderCount: noOrder.length,
          noOrderSpend: noOrder.reduce((s, v) => s + v.cost, 0),
        },
      });
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số từ TikTok: ${(err as Error).message}` });
    }
  } catch (err) {
    next(err);
  }
});

// LOẠI / KHÔI PHỤC video — lệnh GHI, chỉ chủ shop. body: { action: "REMOVE"|"ADD",
// items: [{ videoId, spuId, cost?, orders? }] } (cost/orders chỉ để ghi sổ cho dễ tra).
adsTiktokRouter.post("/campaigns/:id/videos/action", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const action = req.body?.action === "ADD" ? "ADD" : req.body?.action === "REMOVE" ? "REMOVE" : null;
    const rawItems: unknown[] = Array.isArray(req.body?.items) ? req.body.items : [];
    const bySpu = new Map<string, { spuIds: Set<string>; cost: number; orders: number }>();
    for (const it of rawItems as Record<string, unknown>[]) {
      const videoId = String(it?.videoId ?? "");
      const spuId = String(it?.spuId ?? "");
      if (!/^\d{15,22}$/.test(videoId) || !/^\d{10,22}$/.test(spuId)) continue;
      const cur = bySpu.get(videoId) ?? { spuIds: new Set<string>(), cost: 0, orders: 0 };
      cur.spuIds.add(spuId);
      cur.cost += Number(it.cost) || 0;
      cur.orders += Number(it.orders) || 0;
      bySpu.set(videoId, cur);
    }
    if (!action || bySpu.size === 0) {
      res.status(400).json({ error: "Thiếu hành động hoặc danh sách video" });
      return;
    }
    if (bySpu.size > GMV_MAX_CREATIVE_BATCH) {
      res.status(400).json({ error: `Mỗi lần chỉ thao tác tối đa ${GMV_MAX_CREATIVE_BATCH} video` });
      return;
    }

    const campaign = await prisma.adsCampaign.findFirst({
      where: { id: String(req.params.id), channel: { userId: req.ownerId!, channelName: ChannelName.TIKTOK } },
      select: { id: true, campaignId: true, name: true, channelId: true, status: true, adType: true },
    });
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    if (isTiktokLiveCampaign(campaign)) {
      res.status(400).json({ error: LIVE_CAMPAIGN_NO_VIDEOS });
      return;
    }
    if (campaign.status !== "ongoing") {
      res.status(409).json({ error: "TikTok chỉ cho loại hoặc khôi phục video khi chiến dịch đang bật." });
      return;
    }
    // Tài khoản quảng cáo là thực thể rời shop → kiểm lại quyền NGAY TRƯỚC lệnh ghi.
    await verifyTiktokAdsLink(campaign.channelId);
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Kết nối quảng cáo của gian không còn hiệu lực. Hãy kết nối lại ở tab Kết nối." });
      return;
    }

    const items = [...bySpu.entries()].map(([itemId, v]) => ({ itemId, spuIds: [...v.spuIds] }));
    const logBase = {
      channelId: campaign.channelId,
      adsCampaignId: campaign.id,
      action: action === "REMOVE" ? VIDEO_ACTION_EXCLUDE : VIDEO_ACTION_RESTORE,
      mode: "live",
      verdict: VIDEO_VERDICT_MANUAL,
      reasons: buildVideoActionReasons(
        [...bySpu.entries()].map(([videoId, v]) => ({ videoId, note: videoActionNote(v.cost, v.orders) }))
      ),
      referenceId: `ttv-${campaign.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    };
    // A3 — GHI SỔ TRƯỚC, GỌI SÀN SAU: cùng một nguyên tắc với lệnh tự động (send-command.ts).
    const sent = await sendVideoCommand(logBase, () =>
      updateGmvMaxCreatives(scope.accessToken, {
        advertiserId: scope.advertiserId,
        campaignId: campaign.campaignId,
        action,
        items,
      })
    );
    if (!sent.ok) {
      // Chiến dịch tự chọn video: sàn không cho loại / khôi phục qua API — nói việc khách cần làm thay vì dán nguyên lỗi tiếng Anh.
      if (isCustomVideoSelectionError(sent.error)) {
        res.status(409).json({ error: CUSTOM_VIDEO_SELECTION_HELP, code: "custom_video_selection" });
        return;
      }
      res.status(502).json({ error: `TikTok từ chối lệnh: ${sent.error}` });
      return;
    }
    if (action === "ADD") {
      // Khách khôi phục tay → luật tự động chỉ gắn cờ, KHÔNG loại lại video đó trong 30 ngày.
      const now = new Date();
      for (const [videoId, v] of bySpu) {
        await prisma.tiktokAdsVideoWatch.upsert({
          where: { adsCampaignId_videoId: { adsCampaignId: campaign.id, videoId } },
          update: { restoredByUserAt: now, violationSince: "" },
          create: {
            adsCampaignId: campaign.id,
            videoId,
            spuId: [...v.spuIds][0] ?? "",
            firstSeenOn: vnDateKey(0),
            restoredByUserAt: now,
          },
        });
      }
    }
    res.json({
      ok: true,
      count: items.length,
      message:
        action === "REMOVE"
          ? `Đã gửi lệnh loại ${items.length} video. TikTok áp dụng sau khoảng 20 phút.`
          : `Đã gửi lệnh khôi phục ${items.length} video. TikTok áp dụng sau khoảng 20 phút.`,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// LOẠI VIDEO TỰ ĐỘNG — cấu hình THEO TỪNG CHIẾN DỊCH (anh Trung 18/09/2026)
// ============================================================

/** Tóm tắt trạng thái tự động của một chiến dịch cho UI (chip + dòng lượt gần nhất). */
function autoStatusOf(rule: { mode: string; lastRunOn: string; lastRunSummary: unknown }) {
  const s = (rule.lastRunSummary ?? null) as Record<string, unknown> | null;
  return {
    mode: rule.mode as AutoRuleMode,
    lastRunOn: rule.lastRunOn || null,
    /** Chế độ của CHÍNH lượt chấm gần nhất (khác `mode` khi khách vừa đổi chế độ sau lượt đó) — UI phải gọi tên lượt theo cái này. */
    lastRunMode: s && (s.mode === "live" || s.mode === "dry_run") ? (s.mode as AutoRuleMode) : null,
    lastRunSummary: s && typeof s.summary === "string" ? s.summary : null,
    lastRunExclude: s && typeof s.exclude === "number" ? s.exclude : 0,
    lastRunSkipped: s && typeof s.skipped === "string" ? s.skipped : null,
    lastRunError: s && typeof s.error === "string" ? s.error : null,
  };
}

/** Chiến dịch Product GMV Max của chủ shop cho các route luật tự động. LIVE GMV Max không có video để loại → coi như không có. */
async function ownedTiktokCampaign(ownerId: string, id: string) {
  return prisma.adsCampaign.findFirst({
    where: { id, channel: { userId: ownerId, channelName: ChannelName.TIKTOK }, adType: { not: TIKTOK_AD_TYPE_LIVE } },
    select: {
      id: true,
      campaignId: true,
      name: true,
      channelId: true,
      status: true,
      roasTarget: true,
      tiktokAutoRule: true,
    },
  });
}

adsTiktokRouter.get("/campaigns/:id/auto-rule", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const roasTarget = campaign.roasTarget != null ? Number(campaign.roasTarget) : null;
    const rule = campaign.tiktokAutoRule;
    const breakeven =
      (await computeTiktokAdsBreakeven({ id: campaign.channelId, userId: req.ownerId! }).catch(() => null))?.byCampaignRowId.get(campaign.id) ?? null;
    // Chiến dịch khác cùng gian — cho nút "Sao chép sang chiến dịch khác".
    const others = await prisma.adsCampaign.findMany({
      where: { channelId: campaign.channelId, id: { not: campaign.id }, adType: { not: TIKTOK_AD_TYPE_LIVE } },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: { id: true, name: true, status: true, tiktokAutoRule: { select: { mode: true } } },
    });
    res.json({
      configured: rule != null,
      mode: (rule?.mode ?? "off") as AutoRuleMode,
      config: rule ? ruleRowToConfig(rule) : defaultAutoRuleFor(roasTarget),
      /** ROI mục tiêu TikTok đang đặt cho campaign (để popup gợi ý). */
      roasTarget,
      /** ROI hòa vốn của chiến dịch — popup nhắc khi ROI mục tiêu / mức loại đặt DƯỚI hòa vốn. */
      breakeven: breakevenForUi(breakeven),
      /** Rỗng = hòa vốn ĐỦ TIN để làm mức loại; có chữ = lý do lượt chấm sẽ tạm rơi về % mục tiêu. */
      breakevenUnusable: breakevenUnusableReason(breakeven),
      status: rule ? autoStatusOf(rule) : null,
      lastRun: (rule?.lastRunSummary as Record<string, unknown> | null) ?? null,
      /** B6: cấu hình mà lượt chấm thật gần nhất đã dùng — popup so với số đang nhập để biết "cấu hình này đã diễn tập chưa". */
      rehearsedConfig: parseRehearsedConfig(rule?.lastRunConfig),
      others: others.map((o) => ({ id: o.id, name: o.name, status: o.status, mode: (o.tiktokAutoRule?.mode ?? "off") as AutoRuleMode })),
    });
  } catch (err) {
    next(err);
  }
});

adsTiktokRouter.put("/campaigns/:id/auto-rule", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode = AUTO_RULE_MODES.includes(body.mode as AutoRuleMode) ? (body.mode as AutoRuleMode) : "off";
    // RÀO CỨNG (anh Trung 18/09): phải DIỄN TẬP ít nhất 1 ngày — tức đã có một lượt chấm
    // hằng ngày thật (lastRunOn) — mới được bật Tự loại thật. Chạy thử tại chỗ KHÔNG tính.
    // Lý do: khách bật thật ngay, mất tiền rồi đổ cho Hubsell; bắt họ nhìn thấy máy định
    // loại gì qua một lượt thật trước.
    if (mode === "live" && !campaign.tiktokAutoRule?.lastRunOn) {
      res.status(409).json({
        error:
          "Chiến dịch chưa diễn tập ngày nào. Hãy để chế độ Diễn tập, đợi lượt chấm sau 12h trưa (chuông sẽ báo video máy định loại), xem thấy đúng rồi mới bật Tự loại thật.",
      });
      return;
    }
    const roasTarget = campaign.roasTarget != null ? Number(campaign.roasTarget) : null;
    const base = campaign.tiktokAutoRule ? ruleRowToConfig(campaign.tiktokAutoRule) : defaultAutoRuleFor(roasTarget);
    const cfg = sanitizeAutoRuleConfig(body, base);
    // B6 — bật thật bằng cấu hình KHÁC cấu hình lượt chấm gần nhất đã dùng (diễn tập số nhẹ rồi sửa số nặng, hoặc đang chạy
    // thật mà sửa số). Anh Trung chốt 18/09 khuya: KHÔNG bắt diễn tập lại, chỉ cảnh báo — popup hỏi, khách bấm "Bỏ qua" thì
    // gửi skipRehearsal = true. Thiếu cờ đó (client cũ, gọi API tay) → 409 để không ai lọt qua mà chưa thấy cảnh báo.
    const rehearsed = parseRehearsedConfig(campaign.tiktokAutoRule?.lastRunConfig);
    // Cùng khuôn "chỉ cảnh báo": BẬT thật (đang không chạy thật) mà lượt diễn tập gần nhất đã quá cũ so với cửa sổ soi.
    const staleDays =
      mode === "live" && campaign.tiktokAutoRule?.mode !== "live"
        ? staleRehearsalDays(campaign.tiktokAutoRule?.lastRunOn ?? "", vnDateKey(0), cfg.windowDays)
        : null;
    if (mode === "live" && (unrehearsedFields(rehearsed, cfg).length > 0 || staleDays != null) && body.skipRehearsal !== true) {
      res.status(409).json({
        error:
          staleDays != null
            ? `Lượt diễn tập gần nhất đã cách đây ${staleDays} ngày. Để có kết quả chuẩn xác hãy lưu ở chế độ Diễn tập và đợi lượt chấm sau 12h trưa; nếu vẫn muốn bật thật ngay, hãy xác nhận bỏ qua diễn tập lại.`
            : "Anh/chị đã đổi thông số so với lượt diễn tập gần nhất. Để an toàn hãy lưu ở chế độ Diễn tập và đợi lượt chấm sau 12h trưa; nếu vẫn muốn bật thật ngay, hãy xác nhận bỏ qua diễn tập lại.",
        code: staleDays != null ? "stale_rehearsal" : "unrehearsed",
        unrehearsedFields: unrehearsedFields(rehearsed, cfg),
        staleDays,
      });
      return;
    }
    const data = { mode, ...cfg };
    const rule = await prisma.tiktokAdsAutoRule.upsert({
      where: { adsCampaignId: campaign.id },
      update: data,
      create: { adsCampaignId: campaign.id, ...data },
    });
    // NHẬT KÝ ĐỔI THÔNG SỐ (anh Trung 18/09 khuya): lần Lưu nào có đổi chế độ / đổi số thì ghi một dòng trung tính vào sổ —
    // tab Lịch sử trả lời được "vì sao từ hôm đó máy loại khác đi". Ghi hỏng không được làm hỏng việc lưu cấu hình.
    const changes = describeConfigChanges(
      campaign.tiktokAutoRule ? { mode: campaign.tiktokAutoRule.mode as AutoRuleMode, config: base } : null,
      { mode, config: cfg }
    );
    if (changes.length > 0) {
      await prisma.adsActionLog
        .create({
          data: {
            channelId: campaign.channelId,
            adsCampaignId: campaign.id,
            action: VIDEO_ACTION_CONFIG_CHANGE,
            mode,
            verdict: VIDEO_VERDICT_MANUAL,
            status: "SUCCESS",
            referenceId: `ttcfg-${campaign.id}-${Date.now()}`,
            reasons: changes.join("\n"),
          },
        })
        .catch((e) => console.error(`[TikTok Ads] Không ghi được nhật ký đổi thông số "${campaign.name}":`, (e as Error).message));
    }
    res.json({ ok: true, mode: rule.mode as AutoRuleMode, config: ruleRowToConfig(rule), status: autoStatusOf(rule) });
  } catch (err) {
    next(err);
  }
});

// CHẠY THỬ: chấm điểm bằng cấu hình trong body trên số thật của TikTok, KHÔNG ghi sổ,
// không gọi lệnh loại. Bảng theo dõi video vẫn được cập nhật trạng thái (đó là việc
// theo dõi thường ngày, vô hại). 3+ call sàn nên chỉ chạy khi người dùng bấm.
adsTiktokRouter.post("/campaigns/:id/auto-rule/preview", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok hoặc kết nối đã hết hiệu lực." });
      return;
    }
    const roasTarget = campaign.roasTarget != null ? Number(campaign.roasTarget) : null;
    const base = campaign.tiktokAutoRule ? ruleRowToConfig(campaign.tiktokAutoRule) : defaultAutoRuleFor(roasTarget);
    const cfg = sanitizeAutoRuleConfig((req.body ?? {}) as Record<string, unknown>, base);
    const today = vnDateKey(0);
    try {
      const track = await trackCampaignVideos(scope, campaign, today);
      const breakeven =
        cfg.hardBasis === "breakeven"
          ? ((await computeTiktokAdsBreakeven({ id: campaign.channelId, userId: req.ownerId! }).catch(() => null))?.byCampaignRowId.get(campaign.id) ?? null)
          : null;
      const bundle = await buildAutoPlan(scope, campaign, cfg, track, today, breakeven);
      const plan = bundle.plan;
      const pick = (a: { videoId: string; spuId: string; cost: number; orders: number; gmv: number; reason: string; verdict: string }) => ({
        videoId: a.videoId,
        spuId: a.spuId,
        cost: a.cost,
        orders: a.orders,
        gmv: a.gmv,
        roi: a.cost > 0 ? a.gmv / a.cost : null,
        verdict: a.verdict,
        reason: a.reason,
      });
      res.json({
        config: cfg,
        windowFrom: bundle.windowFrom,
        windowTo: bundle.windowTo,
        summary: summarizeAutoPlan(plan, cfg),
        /** A2: "" = số liệu video ổn; có chữ = lượt chấm thật sẽ BỎ LƯỢT vì báo cáo video của sàn đang thiếu. */
        dataProblem: await autoPlanDataProblem(campaign.id, bundle),
        /** Mức loại ROI lượt chạy thử dùng (theo % hay hòa vốn; fallbackReason ≠ "" = muốn hòa vốn nhưng phải rơi về %). */
        hard: plan.hard,
        counts: plan.counts,
        excludeSpend: plan.excludeSpend,
        excludeOrders: plan.excludeOrders,
        exclude: plan.exclude.map(pick),
        heldByCap: plan.heldByCap.map(pick),
        heldByFloor: plan.heldByFloor.map(pick),
        grace: plan.assessments.filter((a) => a.verdict === "grace").map(pick),
        flag: plan.assessments.filter((a) => a.verdict === "flag").map(pick),
        protected: plan.assessments.filter((a) => a.verdict === "protected").map(pick),
        tracking: { seen: track.seen, newVideos: track.newVideos, graduated: track.graduated, relearning: track.relearning },
      });
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số từ TikTok: ${(err as Error).message}` });
    }
  } catch (err) {
    next(err);
  }
});

// LOẠI NGAY (anh Trung 18/09 đêm: "trước đó đã diễn tập một khoảng thời gian rồi nên thực thi ngay ở lượt đầu khi chuyển sang
// chế độ loại thật là hợp lý" — bật thật buổi tối mà phải chờ tới trưa hôm sau máy mới làm việc đầu tiên thì quá dài).
// Khách bật Tự loại thật → popup chấm lại tại chỗ (route preview) và hiện ĐÚNG danh sách sẽ loại → khách bấm "Loại ngay" →
// route này. Không tin danh sách FE gửi lên: backend CHẤM LẠI, và chỉ gửi lệnh khi danh sách mới TRÙNG KHÍT danh sách khách
// vừa thấy (`expectedVideoIds`) — thấy gì thì loại đúng cái đó. Lệnh đi qua đúng `applyAutoPlan` của lượt chấm hằng ngày nên
// giữ nguyên mọi chốt: số liệu sàn hỏng thì bỏ lượt (A2), kiểm quyền TKQC + chiến dịch còn bật, ghi sổ trước khi gọi sàn (A3),
// trần video/ngày, giữ tối thiểu N video ra đơn, MỘT lệnh loại thật mỗi ngày (mã `…-live`). Chỉ chạy sau 12h trưa — trước
// giờ đó số hôm qua của TikTok chưa ổn định (chi phí video trễ tới 11 giờ), cùng căn cứ với giờ của lượt chấm hằng ngày.
adsTiktokRouter.post("/campaigns/:id/auto-rule/run-now", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const rule = campaign.tiktokAutoRule;
    if (!rule || rule.mode !== "live") {
      res.status(409).json({ error: "Chiến dịch chưa bật Tự loại thật." });
      return;
    }
    if (vnHourNow() < AUTO_RUN_EARLIEST_HOUR) {
      res.status(409).json({
        error: `Số hôm qua của TikTok chưa ổn định trước ${AUTO_RUN_EARLIEST_HOUR}h trưa. Lượt loại thật đầu tiên sẽ tự chạy trong khoảng ${AUTO_RUN_EARLIEST_HOUR}h–14h hôm nay.`,
      });
      return;
    }
    const today = vnDateKey(0);
    if (await prisma.adsActionLog.findUnique({ where: { referenceId: autoCommandReferenceId(campaign.id, today, "live") }, select: { id: true } })) {
      res.status(409).json({ error: "Hôm nay Trợ lý đã gửi một lệnh loại thật cho chiến dịch này. Lượt kế tiếp là trưa mai." });
      return;
    }
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok hoặc kết nối đã hết hiệu lực." });
      return;
    }
    const expected: string[] = (Array.isArray(req.body?.expectedVideoIds) ? req.body.expectedVideoIds : []).map(String).sort();
    const cfg = ruleRowToConfig(rule);
    try {
      const track = await trackCampaignVideos(scope, campaign, today);
      const breakeven =
        cfg.hardBasis === "breakeven"
          ? ((await computeTiktokAdsBreakeven({ id: campaign.channelId, userId: req.ownerId! }).catch(() => null))?.byCampaignRowId.get(campaign.id) ?? null)
          : null;
      const bundle = await buildAutoPlan(scope, campaign, cfg, track, today, breakeven);
      const fresh = bundle.plan.exclude.map((a) => a.videoId).sort();
      if (fresh.length !== expected.length || fresh.some((id, i) => id !== expected[i])) {
        res.status(409).json({ error: "Danh sách video sẽ loại vừa thay đổi so với lúc anh/chị xem. Hãy xem lại danh sách mới rồi bấm Loại ngay.", code: "plan_changed" });
        return;
      }
      const outcome = await applyAutoPlan(scope, campaign, rule, cfg, bundle, today, req.ownerId!, true);
      const after = await prisma.tiktokAdsAutoRule.findUnique({ where: { adsCampaignId: campaign.id } });
      const status = after ? autoStatusOf(after) : null;
      res.json({
        outcome,
        excluded: outcome === "executed" ? fresh.length : 0,
        message:
          outcome === "executed"
            ? `Đã gửi lệnh loại ${fresh.length} video lên TikTok. Có hiệu lực sau khoảng 20 phút; khôi phục được ở tab Lịch sử.`
            : outcome === "nothing"
              ? "Hiện không có video nào tới mức loại."
              : outcome === "failed"
                ? `TikTok từ chối lệnh: ${status?.lastRunError ?? "không rõ lý do"}`
                : (status?.lastRunSkipped ?? "Lượt này bị bỏ qua, chưa loại video nào."),
        status,
      });
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số từ TikTok: ${(err as Error).message}` });
    }
  } catch (err) {
    next(err);
  }
});

// ĐỐI CHIẾU DIỄN TẬP (anh Trung 18/09 — căn cứ để quyết bật Tự loại thật): những video máy
// ĐỊNH loại trong các lượt diễn tập, từ hôm sau ngày định loại tới nay tiêu bao nhiêu, ra mấy
// đơn. Đọc sổ PLANNED (DB) → chưa có lượt nào định loại gì thì trả rỗng, KHÔNG gọi sàn;
// có thì 2 call (sản phẩm + video×ngày). Luật thuần ở integrations/tiktok-ads/backtest.ts.
const BACKTEST_MAX_PLANS = 60;

adsTiktokRouter.get("/campaigns/:id/auto-rule/backtest", async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign) {
      res.status(404).json({ error: "Không tìm thấy chiến dịch" });
      return;
    }
    const roasTarget = campaign.roasTarget != null ? Number(campaign.roasTarget) : null;
    const cfg = campaign.tiktokAutoRule ? ruleRowToConfig(campaign.tiktokAutoRule) : defaultAutoRuleFor(roasTarget);
    // Mốc "Máy đúng" = đúng MỨC LOẠI lượt chấm đang dùng (% mục tiêu hoặc hòa vốn hôm nay).
    const hard = resolveHardLevel(
      cfg,
      cfg.hardBasis === "breakeven"
        ? ((await computeTiktokAdsBreakeven({ id: campaign.channelId, userId: req.ownerId! }).catch(() => null))?.byCampaignRowId.get(campaign.id) ?? null)
        : null
    );
    const marks = { roiTarget: cfg.roiTarget, hardRoi: hard.hardRoi, hardBasis: hard.basis, minSpend: cfg.minSpend };
    const today = vnDateKey(0);

    // Khách ĐỔI BỘ SỐ giữa chừng (anh Trung duyệt 18/09 khuya) → chỉ đối chiếu các lượt diễn tập SAU lần đổi gần nhất: lượt cũ
    // chấm bằng bộ luật khác, cộng chung thì câu kết luận "máy đúng hay sai" lẫn hai bộ luật. Mốc lấy từ nhật ký đổi thông số
    // (chỉ đổi chế độ thì không tính); lần đổi trước khi có nhật ký thì không biết → tính hết như cũ.
    const changeLogs = await prisma.adsActionLog.findMany({
      where: { adsCampaignId: campaign.id, action: VIDEO_ACTION_CONFIG_CHANGE },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { reasons: true, createdAt: true },
    });
    const changedAt = changeLogs.find((l) => ruleNumbersChanged(l.reasons))?.createdAt ?? null;
    const planWhere = { adsCampaignId: campaign.id, action: VIDEO_ACTION_EXCLUDE, verdict: VIDEO_VERDICT_AUTO, mode: "dry_run", status: "PLANNED" };
    const logs = await prisma.adsActionLog.findMany({
      where: { ...planWhere, ...(changedAt ? { createdAt: { gt: changedAt } } : {}) },
      orderBy: { createdAt: "desc" },
      take: BACKTEST_MAX_PLANS,
      select: { referenceId: true, reasons: true, createdAt: true },
    });
    const since = {
      /** Ngày VN khách đổi bộ số gần nhất — bảng chỉ tính lượt diễn tập sau mốc này; null = chưa đổi lần nào (có nhật ký). */
      configChangedOn: changedAt ? vnDateKeyOf(changedAt) : null,
      /** Số lượt diễn tập chạy bằng bộ số CŨ, không đưa vào bảng. */
      plansBeforeChange: changedAt ? await prisma.adsActionLog.count({ where: { ...planWhere, createdAt: { lte: changedAt } } }) : 0,
    };
    const plans: DryRunPlan[] = logs.map((l) => {
      // referenceId "ttauto-{rowId}-{YYYY-MM-DD}" mang ngày VN của lượt; thiếu thì suy từ giờ ghi sổ.
      const tail = (l.referenceId ?? "").slice(-10);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(tail) ? tail : vnDateKeyOf(l.createdAt);
      return { date, videos: parseVideoActionReasons(l.reasons).videos };
    });

    const wanted = backtestStartDate(plans, today);
    if (!wanted) {
      res.json({ ...buildDryRunBacktest(plans, [], marks, today), marks, from: null, to: today, truncated: false, planDays: plans.length, ...since });
      return;
    }
    const scope = await getTiktokAdsScope(campaign.channelId);
    if (!scope) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok hoặc kết nối đã hết hiệu lực." });
      return;
    }
    // Sàn chỉ cho 30 ngày khi có chiều ngày → diễn tập lâu hơn thì phần đầu bị cắt (FE nói rõ).
    const floor = clampGmvMaxRange({ fallbackDays: GMV_MAX_DAILY_MAX_RANGE_DAYS }, today).startDate;
    const from = wanted < floor ? floor : wanted;
    const range = await tiktokReportRange(scope, from, today);
    try {
      const products = await fetchGmvMaxCampaignProducts(range, campaign.campaignId);
      const spuIds = products.map((p) => p.spuId).filter(Boolean);
      const dayRows =
        spuIds.length > 0
          ? await fetchGmvMaxCampaignVideoDays(range, campaign.campaignId, spuIds, [...GMV_MAX_LIVE_VIDEO_STATUSES, GMV_MAX_EXCLUDED_STATUS])
          : [];
      res.json({ ...buildDryRunBacktest(plans, dayRows, marks, today), marks, from, to: today, truncated: wanted < floor, planDays: plans.length, ...since });
    } catch (err) {
      await recordTiktokAdsFailure(scope.linkId, err);
      res.status(502).json({ error: `Không đọc được số từ TikTok: ${(err as Error).message}` });
    }
  } catch (err) {
    next(err);
  }
});

// SAO CHÉP cấu hình sang chiến dịch khác cùng gian. Chế độ "live" KHÔNG sao chép
// (đích nhận "dry_run") — bật thật phải là quyết định riêng cho từng chiến dịch.
adsTiktokRouter.post("/campaigns/:id/auto-rule/copy", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const campaign = await ownedTiktokCampaign(req.ownerId!, String(req.params.id));
    if (!campaign?.tiktokAutoRule) {
      res.status(404).json({ error: "Chiến dịch chưa có cấu hình để sao chép" });
      return;
    }
    const targetIds = (Array.isArray(req.body?.targetIds) ? req.body.targetIds : []).map(String).filter((x: string) => x && x !== campaign.id);
    const targets = await prisma.adsCampaign.findMany({
      where: { id: { in: targetIds }, channelId: campaign.channelId, adType: { not: TIKTOK_AD_TYPE_LIVE } },
      select: { id: true, name: true },
    });
    const src = campaign.tiktokAutoRule;
    const mode: AutoRuleMode = src.mode === "live" ? "dry_run" : (src.mode as AutoRuleMode);
    const data = { mode, ...ruleRowToConfig(src) };
    for (const t of targets) {
      await prisma.tiktokAdsAutoRule.upsert({
        where: { adsCampaignId: t.id },
        update: data,
        create: { adsCampaignId: t.id, ...data },
      });
    }
    res.json({
      ok: true,
      copied: targets.length,
      message:
        targets.length === 0
          ? "Không có chiến dịch nào được chọn."
          : `Đã sao chép sang ${targets.length} chiến dịch${src.mode === "live" ? " (ở chế độ Diễn tập — bật Tự loại thật riêng cho từng chiến dịch)" : ""}.`,
    });
  } catch (err) {
    next(err);
  }
});

// Ảnh bìa + kênh + caption cho các video của TRANG ĐANG XEM (≤24 id/lượt).
// Không gắn với gian nào: dữ liệu công khai của TikTok, chỉ cần đã qua cổng quyền ads.tiktok.
// PUT /api/quang-cao/tiktok/fx-config — cài đặt tỷ giá cho tài khoản quảng cáo NGOẠI TỆ của một gian (21/12/2026,
// integrations/tiktok-ads/fx.ts). Body: { channelId, currency, mode: "auto" | "fixed", fixedRate, feePct }. Lưu xong tính lại
// mọi ngày của các chiến dịch ngoại tệ từ số nguyên tệ đã lưu + ghi lại tiền quảng cáo theo ngày của gian; không gọi TikTok.
adsTiktokRouter.put("/fx-config", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const body = req.body as { channelId?: unknown; currency?: unknown; mode?: unknown; fixedRate?: unknown; feePct?: unknown };
    const channelId = String(body.channelId ?? "");
    const currency = String(body.currency ?? "").trim().toUpperCase();
    const cfg = sanitizeFxConfig(body);
    if (typeof cfg === "string") {
      res.status(400).json({ error: cfg });
      return;
    }
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.TIKTOK },
      select: { id: true },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian TikTok" });
      return;
    }
    // Chỉ nhận loại tiền mà gian thật sự có chiến dịch — không cho tạo cấu hình mồ côi.
    const used = isForeignCurrency(currency)
      ? await prisma.adsCampaign.findFirst({ where: { channelId: channel.id, currency }, select: { id: true } })
      : null;
    if (!used) {
      res.status(400).json({ error: "Gian không có tài khoản quảng cáo dùng loại tiền này" });
      return;
    }
    await prisma.tiktokAdsFxConfig.upsert({
      where: { channelId_currency: { channelId: channel.id, currency } },
      update: { mode: cfg.mode, fixedRate: cfg.fixedRate, feePct: cfg.feePct },
      create: { channelId: channel.id, currency, mode: cfg.mode, fixedRate: cfg.fixedRate, feePct: cfg.feePct },
    });
    await recomputeTiktokFx(channel.id);
    await rebuildTiktokAdSpend(channel.id);
    res.json({ message: "Đã lưu cài đặt tỷ giá. Số quảng cáo đã được tính lại." });
  } catch (err) {
    next(err);
  }
});

// PUT /api/quang-cao/tiktok/profit-config — lãi tối thiểu muốn giữ sau quảng cáo (đ/100đ doanh thu) của một gian: sàn để gợi
// ý hạ ROI mục tiêu dừng lại (profitFloorRoas). Body: { channelId, minKeepPer100 }. Lưu vào AdsAssistantConfig.config.profit.
adsTiktokRouter.put("/profit-config", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const body = req.body as { channelId?: unknown; minKeepPer100?: unknown };
    const channelId = String(body.channelId ?? "");
    const value = Number(body.minKeepPer100);
    if (!Number.isFinite(value) || value < 0 || value >= 100) {
      res.status(400).json({ error: "Lãi mong muốn phải là số từ 0 đến dưới 100 (đ trên mỗi 100đ doanh thu)." });
      return;
    }
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.TIKTOK },
      select: { id: true },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian TikTok" });
      return;
    }
    const minKeepPer100 = await saveMinKeepPer100(channel.id, Math.round(value * 10) / 10);
    res.json({ message: "Đã lưu mức lãi mong muốn", minKeepPer100 });
  } catch (err) {
    next(err);
  }
});

adsTiktokRouter.get("/video-meta", async (req: AuthRequest, res, next) => {
  try {
    const ids = String(req.query.ids ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, VIDEO_META_MAX_IDS);
    res.json({ items: await getTiktokVideoMeta(ids) });
  } catch (err) {
    next(err);
  }
});

adsTiktokRouter.post("/refresh", async (req: AuthRequest, res, next) => {
  try {
    const channelId = typeof req.body?.channelId === "string" ? req.body.channelId : "";
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.TIKTOK },
      select: { id: true },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian TikTok" });
      return;
    }
    if (!(await getTiktokAdsScope(channel.id))) {
      res.status(409).json({ error: "Gian chưa kết nối quảng cáo TikTok." });
      return;
    }
    res.json(await requestAdsRefresh(channel.id));
  } catch (err) {
    next(err);
  }
});
