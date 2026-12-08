import { Router } from "express";
import { ChannelName } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requirePermission, type AuthRequest } from "../middleware/auth";
import { editManualProductAdsRaw } from "../integrations/shopee/client";
import { getHubsellAdsLinkStatus, resolveShopeeAdsAccess } from "../integrations/hubsell-ads";
import { nudgeAdsSyncIfStale, requestAdsRefresh } from "../services/sync-schedule";
import { normalizeAssistantConfig, recommendAction } from "../integrations/shopee/ads-assistant-rules";
import { ADS_RANGE_MAX_DAYS, dateKey, dateKeyToDbDate, resolveAdsDateRange } from "../lib/ads-dates";
import { MARGIN_WINDOW_DAYS } from "../lib/ads-margin";
import {
  computeChannelAdsInsights,
  computeChannelProductBreakeven,
} from "../integrations/shopee/ads-insights";
import {
  getAdsAdgroupList,
  getAdsKeywordReport,
  lazAdsNum,
  updateAdsCampaignSwitchRaw,
} from "../integrations/lazada/client";
import { getValidLazadaAccessToken } from "../integrations/lazada/service";
import {
  pauseCampaignByOwner,
  restoreBudgetByOwner,
  resumeCampaignByOwner,
  setRoasTargetByOwner,
} from "../integrations/shopee/ads-auto-execute";
import {
  addShopeeGroupCampaign,
  probeShopeeCampaignById,
  removeShopeeGroupCampaign,
} from "../integrations/shopee/ads-group-campaigns";
import { adsWriteErrorText, roasTargetWriteBlock } from "../integrations/shopee/ads-error-text";
import { isApiBudgetError } from "../services/api-budget";
import { loadAssistantScorecard } from "../integrations/shopee/ads-scorecard-data";
import { getCampaignKeywordSuggestions, parseManualBidding } from "../integrations/shopee/ads-keywords";
import {
  createShopeeGmsCampaign,
  editShopeeGmsCampaign,
  editShopeeGmsItems,
  getShopeeGmsItems,
  getShopeeGmsOverview,
  listShopeeGmsExcludedItems,
  probeShopeeGms,
} from "../integrations/shopee/ads-gms";
import {
  computeChannelAdsRecommendations,
  createCampaignFromRecommendation,
} from "../integrations/shopee/ads-recommend-data";
import {
  probeAdsItemSignals,
  syncAdsItemProposal,
  syncShopeeAdsItemSignals,
} from "../integrations/shopee/ads-item-signals";

/** Gian đang chạy lượt nền tín hiệu do nút bấm (chống bấm dồn trong một tiến trình;
 *  chốt thật là mốc baseSyncedAt <10' trong DB). */
const signalSyncRunning = new Set<string>();
import { scanOpsAlerts } from "../services/ops-alerts";

const router = Router();

// Siết quyền theo LÁ: mount app.ts chỉ kiểm "có lá ads.* bất kỳ", từng nhánh
// sàn bó đúng lá của nó. TikTok (GMV Max) khác bản chất nên có router riêng —
// routes/ads-tiktok.ts, mount /api/quang-cao/tiktok TRƯỚC router này.
router.use("/shopee", requirePermission("ads.shopee"));
router.use("/lazada", requirePermission("ads.lazada"));

// ============================================================
// TRỢ LÝ QUẢNG CÁO — DASHBOARD DỮ LIỆU THẬT (READ-ONLY) + RULE ENGINE
//
// GET /api/quang-cao/{shopee|lazada}?channelId=&days=7|30
//
// HAI SÀN DÙNG CHUNG toàn bộ handler (bảng AdsCampaign/DailyPerf trung lập
// sàn, lõi ads-insights nhận channelName) — chỉ khác: ví ads (đọc từ DB, xung
// ads ghi mỗi 30') hiện mới có số dư Shopee; Lazada chỉ có cờ hết tiền.
//
// Điểm khác biệt so với Seller Center: mỗi campaign được gắn thêm ROAS HÒA VỐN
// tính từ P&L THẬT của chính các SKU trong campaign (giá vốn + phí sàn đã đối
// soát/ước tính — computePnlRow là SSOT, không bịa %):
//
//   biên lãi ròng m = lợi nhuận (chưa trừ ads) / doanh thu thực tế
//   ROAS hòa vốn   = 1 / m   (ROAS ads dưới ngưỡng này là ĐỐT TIỀN dù ROAS dương)
//
// Phân bổ P&L đơn → campaign theo TỶ TRỌNG DOANH THU của các SKU thuộc campaign
// trong từng đơn (đơn ghép nhiều SP không bị tính trùng). Campaign quá ít đơn
// (<MIN_ORDERS_FOR_MARGIN) rơi về biên lãi TOÀN SHOP, đánh dấu marginSource để
// UI nói thật với người dùng số này lấy từ đâu.
//
// Chỉ ADMIN (mount adminOnly ở app.ts) — chi phí Ads là dữ liệu tài chính.
// ============================================================

/** Cấu hình từng sàn cho bộ handler dùng chung. */
const ADS_PLATFORMS = {
  shopee: { channelName: ChannelName.SHOPEE, label: "Shopee" },
  lazada: { channelName: ChannelName.LAZADA, label: "Lazada" },
} as const;
type AdsPlatformKey = keyof typeof ADS_PLATFORMS;

/** Quyết định của chủ shop còn hiệu lực khi verdict CHƯA đổi loại từ lúc quyết. */
function decisionActive(
  decision: string,
  decisionVerdict: string,
  currentVerdict: string | null
): boolean {
  return decision !== "" && currentVerdict !== null && decisionVerdict === currentVerdict;
}

/** Các quyết định hợp lệ của chủ shop với một cảnh báo (xem schema AdsCampaign). */
const VALID_DECISIONS = ["", "HANDLED", "WATCHING", "IGNORED"];

function registerAdsPlatform(platform: AdsPlatformKey) {
  const { channelName, label } = ADS_PLATFORMS[platform];

  router.get(`/${platform}`, async (req: AuthRequest, res, next) => {
    try {
      // ---- Gian của sàn thuộc shop (ADMIN thấy hết — không cần allowedChannelIds) ----
      const channels = await prisma.channel.findMany({
        where: {
          userId: req.ownerId!,
          channelName,
          status: "ACTIVE",
        },
        orderBy: { createdAt: "asc" },
        select: { id: true, shopName: true, externalShopId: true },
      });
      if (channels.length === 0) {
        res.json({ channels: [], selectedChannelId: null, days: 7, wallet: null, adsApp: null, summary: null, campaigns: [], series: [] });
        return;
      }

      const requestedId =
        typeof req.query.channelId === "string" ? req.query.channelId : "";
      const selected =
        channels.find((c) => c.id === requestedId) ?? channels[0];
      // Khoảng ngày của bộ lọc chuẩn (?from=&to= theo ngày sàn; ?days= là đường
      // cũ). Trần ADS_RANGE_MAX_DAYS, ngày đầu bị kéo lên thì báo rangeClamped.
      const range = resolveAdsDateRange(req.query);
      const { fromKey, toKey, days } = range;
      const inRange = (d: Date) => {
        const k = dateKey(d);
        return k >= fromKey && k <= toKey;
      };

      // ---- Lõi tính toán dùng chung với executor GĐ3 (ads-insights.ts):
      // perf 30 ngày (nạp rộng thêm khi bộ lọc xem xa hơn) + windows + biên
      // lãi/hòa vốn + verdict rule engine ----
      const insights = await computeChannelAdsInsights(
        { id: selected.id, userId: req.ownerId!, channelName },
        { perfFromKey: fromKey }
      );
      // Chiến dịch đã kết thúc, không có số trong khoảng nên không nạp — FE nói rõ để khách không tưởng mất dữ liệu.
      const hiddenEndedCount =
        (await prisma.adsCampaign.count({ where: { channelId: selected.id } })) - insights.items.length;
      const assistantConfig = insights.config;
      const shopMargin = insights.shop.margin;
      const shopBreakeven = insights.shop.breakevenRoas;

      // Lý do lệnh dừng của Hubsell (cho nhãn "Hubsell tạm dừng" + tooltip) —
      // một query cho mọi campaign đang cắm cờ.
      const pauseLogIds = insights.items
        .map((it) => it.row.hubsellPauseLogId)
        .filter((x): x is string => !!x);
      const pauseLogs = pauseLogIds.length
        ? await prisma.adsActionLog.findMany({
            where: { id: { in: pauseLogIds } },
            select: { id: true, reasons: true },
          })
        : [];
      const pauseReasons = new Map(
        pauseLogs.map((l) => [l.id, l.reasons.split("\n").filter(Boolean)])
      );

      // ---- Lớp HIỂN THỊ: cắt khoảng ngày bộ lọc + trải phẳng cho FE ----
      const campaigns = insights.items.map((it) => {
        const c = it.row;
        // Hiển thị: chỉ cộng các ngày thuộc khoảng from→to đang xem.
        const perf = c.dailyPerf.reduce(
          (acc, p) => {
            if (!inRange(p.date)) return acc;
            acc.spend += Number(p.expense);
            acc.impression += p.impression;
            acc.clicks += p.clicks;
            acc.broadOrder += p.broadOrder;
            acc.broadGmv += Number(p.broadGmv);
            acc.directOrder += p.directOrder;
            acc.directGmv += Number(p.directGmv);
            acc.broadOrderAmount += p.broadOrderAmount;
            return acc;
          },
          { spend: 0, impression: 0, clicks: 0, broadOrder: 0, broadGmv: 0, directOrder: 0, directGmv: 0, broadOrderAmount: 0 }
        );

        // Lãi/lỗ ước tính của campaign trong cửa sổ: lãi ròng của GMV broad trừ
        // tiền ads. Dùng broad — CÙNG rổ đơn với ROAS hiển thị và rule engine
        // Trợ lý, để dấu của cột tiền luôn lật đúng tại điểm ROAS cắt hòa vốn
        // (chốt với anh Trung 11/08: hết cảnh "Ổn" đứng cạnh số âm, khách đỡ hỏi;
        // direct từng dùng trước đây bi quan quá — campaign toàn đơn broad bị
        // phán "mất trắng" dù ROAS gấp mấy lần hòa vốn).
        const estProfit =
          it.margin != null ? perf.broadGmv * it.margin - perf.spend : null;

        const assessment = it.assessment;
        return {
          assistant: {
            verdict: assessment.verdict,
            reasons: assessment.reasons,
            // Dòng kết luận "nên làm gì" — app + web hiện nguyên văn sau các căn cứ.
            recommendation: recommendAction({
              verdict: assessment.verdict,
              triggers: assessment.triggers,
              lossBeforeAds: it.margin != null && it.margin <= 0,
              roasTargetCheck: it.roasTargetCheck,
              delivery: it.deliveryCheck,
              hubsellPaused: c.hubsellPausedAt != null,
              hubsellBudgetCut: c.hubsellBudgetCutAt != null && c.hubsellBudgetBefore != null,
            }),
            window: assessment.window ?? null,
            decision: c.assistantDecision,
            // Quyết định cũ hết hiệu lực khi verdict ĐỔI LOẠI → cảnh báo hiện lại.
            decisionActive: decisionActive(
              c.assistantDecision,
              c.assistantDecisionVerdict,
              assessment.verdict
            ),
          },
          id: c.id,
          campaignId: c.campaignId,
          name: c.name,
          adType: c.adType,
          status: c.status,
          placement: c.placement,
          biddingMethod: c.biddingMethod,
          budget: Number(c.budget),
          roasTarget: c.roasTarget != null ? Number(c.roasTarget) : null,
          startTime: c.startTime,
          endTime: c.endTime,
          itemCount: it.itemIds.length,
          ...perf,
          roasBroad: perf.spend > 0 ? perf.broadGmv / perf.spend : null,
          roasDirect: perf.spend > 0 ? perf.directGmv / perf.spend : null,
          margin: it.margin,
          marginSource: it.marginSource,
          marginOrders: it.marginOrders,
          breakevenRoas: it.breakevenRoas,
          // Lát 4 (18/10/2026): tự kiểm một chiều với direct_gmv — có lý do là hòa vốn đã bị xóa (chưa tin được).
          breakevenProblem: it.breakevenProblem,
          check: it.check,
          // Đợt A: mục tiêu ROAS trên sàn so với hòa vốn (below/tight/ok | null).
          roasTargetCheck: it.roasTargetCheck,
          // 08/12: lý do KHÔNG gửi được lệnh đổi mục tiêu (chiến dịch tạm dừng / đã kết thúc) — giao diện
          // làm mờ nút "Nâng lên" và hiện đúng câu này. null = gửi được. Chỉ Shopee có lệnh này.
          roasTargetWriteBlock: platform === "shopee" ? roasTargetWriteBlock(c.status) : null,
          // Đợt E: đang lãi nhưng bị ngân sách chặn / mục tiêu bó — chỉ gợi ý.
          delivery: it.deliveryCheck,
          estProfit,
          // margin ≤ 0: SKU này đang LỖ ngay cả trước ads — cảnh báo riêng.
          lossBeforeAds: it.margin != null && it.margin <= 0,
          // Cờ nguồn dừng (14/09): khác null = chính Trợ lý Hubsell đã tạm dừng.
          hubsellPause: c.hubsellPausedAt
            ? {
                at: c.hubsellPausedAt,
                window: c.hubsellPauseWindow,
                reasons: pauseReasons.get(c.hubsellPauseLogId ?? "") ?? [],
              }
            : null,
          // ĐỢT C: từ khóa + vị trí Khám phá campaign thủ công (chỉ cấu hình, không hiệu suất).
          keywords: platform === "shopee" ? parseManualBidding(c.manualBidding) : null,
          // ĐỢT B: Trợ lý đã hạ ngân sách ngày (còn giữ số gốc) — nhãn + nút "Trả lại ngân sách".
          hubsellBudgetCut:
            c.hubsellBudgetCutAt && c.hubsellBudgetBefore != null
              ? {
                  at: c.hubsellBudgetCutAt,
                  before: Number(c.hubsellBudgetBefore),
                  cut: c.hubsellBudgetCut != null ? Number(c.hubsellBudgetCut) : Number(c.budget),
                }
              : null,
        };
      });
      // Trạng thái trước, chi tiêu sau (anh Trung 23/08): "Đang chạy" là thứ
      // seller cần soi ngay nên luôn trên đầu; campaign đã kết thúc dù từng
      // tiêu nhiều cũng chỉ là lịch sử. Trạng thái lạ xếp cạnh "ended".
      const statusRank: Record<string, number> = {
        ongoing: 0,
        scheduled: 1,
        paused: 2,
        ended: 3,
        closed: 3,
        deleted: 4,
      };
      campaigns.sort(
        (a, b) =>
          (statusRank[a.status] ?? 3) - (statusRank[b.status] ?? 3) ||
          b.spend - a.spend
      );

      // ---- Chuỗi ngày cho biểu đồ (gộp mọi campaign) ----
      const seriesMap = new Map<string, { spend: number; broadGmv: number; directGmv: number }>();
      for (const it of insights.items) {
        for (const p of it.row.dailyPerf) {
          if (!inRange(p.date)) continue; // chart cũng theo khoảng đang xem
          const key = dateKey(p.date);
          const point = seriesMap.get(key) ?? { spend: 0, broadGmv: 0, directGmv: 0 };
          point.spend += Number(p.expense);
          point.broadGmv += Number(p.broadGmv);
          point.directGmv += Number(p.directGmv);
          seriesMap.set(key, point);
        }
      }
      // dailyPerf chỉ còn dòng khác 0 (25/11/2026) — ngày mà mọi chiến dịch đều 0 vẫn phải có điểm 0 trên biểu đồ như cũ.
      for (const key of insights.perfDays) {
        if (!seriesMap.has(key) && inRange(dateKeyToDbDate(key))) {
          seriesMap.set(key, { spend: 0, broadGmv: 0, directGmv: 0 });
        }
      }
      const series = [...seriesMap.entries()]
        .map(([date, v]) => ({ date, ...v }))
        .sort((a, b) => a.date.localeCompare(b.date));

      // ---- Chi tiêu ads TOÀN SHOP từ AdSpend (nguồn đối chiếu — gồm cả loại
      // quảng cáo không nằm trong campaign sản phẩm; hiện chỉ Shopee có nguồn) ----
      const adSpendAgg = await prisma.adSpend.aggregate({
        where: {
          channelId: selected.id,
          date: { gte: dateKeyToDbDate(fromKey), lte: dateKeyToDbDate(toKey) },
        },
        _sum: { amount: true },
      });

      // Ngày sớm nhất gian có số hiệu suất (mốc bắt đầu kéo) — bộ lọc chọn
      // trước mốc này thì UI nói rõ "chưa có số" thay vì để bảng trống im lặng.
      const earliestPerf = await prisma.adsCampaignDailyPerf.findFirst({
        where: { adsCampaign: { channelId: selected.id } },
        orderBy: { date: "asc" },
        select: { date: true },
      });
      const perfSince = earliestPerf ? dateKey(earliestPerf.date) : null;

      // GMS = GMV Max cấp shop (24/09): đọc DB (lượt lịch sử 6h ghi) — null khi chưa hỏi sàn / Lazada.
      const gmsChannel =
        platform === "shopee"
          ? await prisma.channel.findUnique({
              where: { id: selected.id },
              select: { id: true, adsGmsStatus: true, adsGmsCheckedAt: true },
            })
          : null;
      const gms = gmsChannel ? await getShopeeGmsOverview(gmsChannel, shopBreakeven) : null;

      const totals = campaigns.reduce(
        (acc, c) => {
          acc.spend += c.spend;
          acc.broadOrder += c.broadOrder;
          acc.broadGmv += c.broadGmv;
          acc.directOrder += c.directOrder;
          acc.directGmv += c.directGmv;
          acc.broadOrderAmount += c.broadOrderAmount;
          if (c.estProfit != null) acc.estProfit += c.estProfit;
          return acc;
        },
        { spend: 0, broadOrder: 0, broadGmv: 0, directOrder: 0, directGmv: 0, broadOrderAmount: 0, estProfit: 0 }
      );

      // ---- Ví ads: Shopee có SỐ DƯ; Lazada không có API số dư, chỉ có cờ
      // adAccountBalanceStatus trên searchCampaignList — xung ghi
      // adsWalletBalance = 0 khi hết tiền trên campaign đang bật (null = còn
      // tiền/không rõ) → `walletEmpty` cho dải đỏ trên trang (14/09). ----
      let wallet: { balance: number; syncedAt: string | null; autoTopUp: boolean | null } | null = null;
      let walletEmpty = false;
      // Trạng thái liên kết app Hubsell Ads của gian (null với Lazada) — FE
      // hiện màn mời ủy quyền khi app Ads riêng đã bật mà gian chưa nối.
      const adsApp = platform === "shopee" ? await getHubsellAdsLinkStatus(selected.id) : null;
      // Ví ads ĐỌC TỪ DB (xung ads ghi mỗi 30', docs/ADS-NHIP-CANH-BAO.md) — hết
      // gọi sống mỗi lần mở trang; mở trang mà cũ >30' đã có nudge xung bên dưới.
      const schedule = await prisma.channel.findUnique({
        where: { id: selected.id },
        select: { lastAdsSyncAt: true, adsWalletBalance: true, adsWalletSyncedAt: true, adsAutoTopUp: true },
      });
      if (platform === "shopee" && schedule?.adsWalletBalance != null) {
        wallet = {
          balance: Number(schedule.adsWalletBalance),
          syncedAt: schedule.adsWalletSyncedAt?.toISOString() ?? null,
          // ĐỢT B: cờ auto_top_up của sàn (null = chưa đọc được).
          autoTopUp: schedule.adsAutoTopUp,
        };
      } else if (platform === "lazada" && schedule?.adsWalletBalance != null) {
        walletEmpty = Number(schedule.adsWalletBalance) === 0;
      }

      // ---- Tổng hợp Trợ lý cho banner: chỉ đếm cảnh báo CHƯA được chủ shop quyết ----
      const counts = { spike: 0, pauseNow: 0, grace: 0, review: 0 };
      // Đợt A: campaign ĐANG CHẠY đặt mục tiêu ROAS dưới hòa vốn — dải riêng trên trang.
      const targetBelowCount = campaigns.filter(
        (c) => c.status === "ongoing" && c.roasTargetCheck?.status === "below"
      ).length;
      // Đợt E: campaign đang lãi mà bị chặn phân phối — dải xanh "có thể thêm đơn".
      const deliveryCount = campaigns.filter((c) => c.delivery != null).length;
      for (const c of campaigns) {
        if (c.assistant.decisionActive) continue;
        if (c.assistant.verdict === "spike") counts.spike++;
        else if (c.assistant.verdict === "pause_now") counts.pauseNow++;
        else if (c.assistant.verdict === "grace") counts.grace++;
        else if (c.assistant.verdict === "review") counts.review++;
      }

      // Số ads cũ >30' → nudge worker kéo tươi (không gọi API sàn trong request);
      // FE thấy adsRefreshing thì tự nạp lại sau ~45s. adsSyncedAt = mốc số
      // hiện có — nút Làm mới so mốc này để biết lượt kéo mới đã xong.
      const adsRefreshing = await nudgeAdsSyncIfStale(selected.id);

      res.json({
        channels,
        selectedChannelId: selected.id,
        // Khoảng đang xem (ngày sàn) — days = số ngày trong khoảng, FE dùng
        // để tính chi tiêu trung bình/ngày cho cảnh báo ví sắp cạn.
        from: fromKey,
        to: toKey,
        days,
        rangeClamped: range.clamped,
        rangeMaxDays: ADS_RANGE_MAX_DAYS,
        perfSince,
        gms: gms
          ? {
              ...gms,
              checkedAt: gms.checkedAt?.toISOString() ?? null,
              reports: gms.reports.map((r) => ({ ...r, syncedAt: r.syncedAt.toISOString() })),
            }
          : null,
        wallet,
        walletEmpty,
        adsApp,
        adsRefreshing,
        adsSyncedAt: schedule?.lastAdsSyncAt?.toISOString() ?? null,
        assistant: {
          config: assistantConfig,
          counts,
          needsAction: counts.spike + counts.pauseNow + counts.review,
          targetBelowCount,
          deliveryCount,
        },
        summary: {
          ...totals,
          roasBroad: totals.spend > 0 ? totals.broadGmv / totals.spend : null,
          roasDirect: totals.spend > 0 ? totals.directGmv / totals.spend : null,
          adSpendTotal: Number(adSpendAgg._sum.amount ?? 0),
          shopMargin,
          shopBreakevenRoas: shopBreakeven,
          marginWindowDays: MARGIN_WINDOW_DAYS,
          pnlOrders: insights.shop.pnlOrders,
          missingCostOrders: insights.shop.missingCostOrders,
          suspectGiftOrders: insights.shop.suspectGiftOrders,
          costCoveragePct: insights.shop.costCoveragePct,
        },
        campaigns,
        hiddenEndedCount,
        series,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/quang-cao/{sàn}/product-breakeven?channelId= — BẢNG ROAS HÒA VỐN THEO
  // SẢN PHẨM: tra cứu TRƯỚC khi tạo campaign (SP này đặt ROAS mục tiêu bao nhiêu
  // thì không lỗ). Nhóm theo item_id sàn, biên lãi từ P&L 30 ngày cùng SSOT với
  // hòa vốn campaign — hai bảng không bao giờ lệch số.
  router.get(`/${platform}/product-breakeven`, async (req: AuthRequest, res, next) => {
    try {
      const channelId =
        typeof req.query.channelId === "string" ? req.query.channelId : "";
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const data = await computeChannelProductBreakeven({
        id: channel.id,
        userId: req.ownerId!,
        channelName,
      });
      res.json({ ...data, marginWindowDays: MARGIN_WINDOW_DAYS });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/quang-cao/{sàn}/recommendations?channelId= — ĐỢT D (17/09): GỢI Ý CHẠY ADS
  // theo sản phẩm (cổng loại → điểm → đề xuất mục tiêu + ngân sách). Thuần đọc DB.
  router.get(`/${platform}/recommendations`, async (req: AuthRequest, res, next) => {
    try {
      const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      res.json(
        await computeChannelAdsRecommendations({ id: channel.id, userId: req.ownerId!, channelName })
      );
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/shopee/recommendations/sync — nút "Cập nhật số của sàn": chạy LƯỢT NỀN
  // tín hiệu thị trường ở nền (≈1–2 phút với gian lớn), trả ngay; FE hỏi lại GET tới khi
  // signalsSyncedAt đổi. Chống spam: đang chạy hoặc vừa chạy <10' thì không chạy lại.
  router.post(`/${platform}/recommendations/sync`, async (req: AuthRequest, res, next) => {
    try {
      if (platform !== "shopee") {
        res.status(400).json({ error: "Số thị trường mới hỗ trợ Shopee." });
        return;
      }
      const channel = await prisma.channel.findFirst({
        where: { id: String((req.body as { channelId?: unknown })?.channelId ?? ""), userId: req.ownerId!, channelName, status: "ACTIVE" },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const link = await getHubsellAdsLinkStatus(channel.id);
      if (link.required && link.status !== "ACTIVE") {
        res.status(409).json({ error: "Gian chưa kết nối Hubsell Ads — kết nối trước khi lấy số của sàn." });
        return;
      }
      const last = await prisma.adsItemSignal.findFirst({
        where: { channelId: channel.id, baseSyncedAt: { not: null } },
        orderBy: { baseSyncedAt: "desc" },
        select: { baseSyncedAt: true },
      });
      const fresh = last?.baseSyncedAt && Date.now() - last.baseSyncedAt.getTime() < 10 * 60_000;
      if (signalSyncRunning.has(channel.id) || fresh) {
        res.json({ started: false, running: signalSyncRunning.has(channel.id) });
        return;
      }
      signalSyncRunning.add(channel.id);
      void syncShopeeAdsItemSignals(channel)
        .then((r) =>
          console.log(
            `[Ads-signals] "${channel.shopName}" (nút): ${r.extraInfo}/${r.items} SP có lượt xem, ${r.recommended} SP sàn gợi ý, ${r.proposals} ứng viên đủ số${r.errors.length ? ` · lỗi: ${r.errors.slice(0, 3).join(" | ")}` : ""}`
          )
        )
        .catch((err) => console.error(`[Ads-signals] "${channel.shopName}" (nút) lỗi:`, (err as Error).message))
        .finally(() => signalSyncRunning.delete(channel.id));
      res.json({ started: true, running: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/shopee/recommendations/refresh-item — 3 call tín hiệu ads cho MỘT SP
  // (seller mở hộp thoại SP nằm ngoài top ứng viên). Body: { channelId, itemId, safeRoas }.
  router.post(`/${platform}/recommendations/refresh-item`, async (req: AuthRequest, res) => {
    try {
      if (platform !== "shopee") {
        res.status(400).json({ error: "Số thị trường mới hỗ trợ Shopee." });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const itemId = String(body.itemId ?? "");
      const channel = await prisma.channel.findFirst({
        where: { id: String(body.channelId ?? ""), userId: req.ownerId!, channelName, status: "ACTIVE" },
      });
      if (!channel || !/^\d+$/.test(itemId)) {
        res.status(404).json({ error: `Không tìm thấy gian ${label} hoặc sản phẩm` });
        return;
      }
      const safeRoas = Number(body.safeRoas);
      await syncAdsItemProposal(channel, itemId, Number.isFinite(safeRoas) && safeRoas > 0 ? safeRoas : null);
      res.json(await computeChannelAdsRecommendations({ id: channel.id, userId: req.ownerId!, channelName }));
    } catch (err) {
      res.status(502).json({ error: `Không lấy được số của sàn: ${(err as Error).message}` });
    }
  });

  // GET /api/quang-cao/shopee/gms/probe?channelId= — ĐỌC THUẦN (đợt GMS 24/09): eligibility + báo cáo
  // GMV Max cấp shop 7 ngày trọn + từng SP + so với tổng chi cấp shop. Chốt cách lưu sau khi soi số thật.
  if (platform === "shopee") {
    router.get(`/${platform}/gms/probe`, async (req: AuthRequest, res, next) => {
      try {
        const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        res.json(await probeShopeeGms(channel));
      } catch (err) {
        next(err);
      }
    });

    // GET /api/quang-cao/shopee/campaigns/probe?channelId=&campaignId= — ĐỌC THUẦN (mục 15 docs
    // ADS-SHOPEE-KHAI-THAC-API, 19/10): soi MỘT chiến dịch theo id lấy từ URL Seller Center — nhóm
    // endpoint product_level và nhóm GMS có trả id ấy không. Dùng khi seller nói "chiến dịch đang
    // chạy mà Hubsell không thấy" (Chiến dịch Nhóm nhiều SP). Không ghi sàn, không ghi DB.
    router.get(`/${platform}/campaigns/probe`, async (req: AuthRequest, res, next) => {
      try {
        const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
        const campaignId = typeof req.query.campaignId === "string" ? req.query.campaignId.trim() : "";
        if (!/^\d{1,20}$/.test(campaignId)) {
          res.status(400).json({ error: "campaignId phải là số (lấy từ URL chiến dịch trên Seller Center)" });
          return;
        }
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        res.json(await probeShopeeCampaignById(channel, campaignId));
      } catch (err) {
        next(err);
      }
    });

    // POST /api/quang-cao/shopee/campaigns/group {channelId, campaignId} — THÊM chiến dịch Nhóm nhiều SP theo
    // id Seller Center (mục 15.7): sàn không liệt kê loại này nhưng trả số theo ngày khi biết id. 1 call xác
    // nhận + 1 call kéo 30 ngày. Lỗi id → 409 kèm câu của sàn.
    router.post(`/${platform}/campaigns/group`, async (req: AuthRequest, res, next) => {
      try {
        const body = (req.body ?? {}) as { channelId?: unknown; campaignId?: unknown };
        const channelId = typeof body.channelId === "string" ? body.channelId : "";
        const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim() : String(body.campaignId ?? "");
        if (!/^\d{1,20}$/.test(campaignId)) {
          res.status(400).json({ error: "campaignId phải là số (lấy từ URL chiến dịch trên Seller Center)" });
          return;
        }
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName, status: "ACTIVE" },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        try {
          const r = await addShopeeGroupCampaign(channel, campaignId);
          res.json({ ...r, message: `Đã thêm "${r.name || campaignId}" vào bảng — Hubsell kéo số theo ngày từ giờ.` });
        } catch (err) {
          if (isApiBudgetError(err)) throw err;
          res.status(409).json({ error: (err as Error).message });
        }
      } catch (err) {
        next(err);
      }
    });

    // DELETE /api/quang-cao/shopee/campaigns/group/:id?channelId= — bỏ theo dõi (xóa dòng + số theo ngày).
    router.delete(`/${platform}/campaigns/group/:id`, async (req: AuthRequest, res, next) => {
      try {
        const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const ok = await removeShopeeGroupCampaign(channel, String(req.params.id));
        if (!ok) {
          res.status(404).json({ error: "Không tìm thấy chiến dịch Nhóm này trong bảng" });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    });

    // GET /api/quang-cao/shopee/gms/items?channelId= — từng SP trong GMV Max cấp shop (7 ngày trọn, DB)
    // kèm hòa vốn của chính SP — SP lỗ thì seller loại khỏi GMV Max trên Seller Center (chưa có lệnh ghi).
    router.get(`/${platform}/gms/items`, async (req: AuthRequest, res, next) => {
      try {
        const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const out = await getShopeeGmsItems(channel);
        res.json({ ...out, syncedAt: out.syncedAt?.toISOString() ?? null });
      } catch (err) {
        next(err);
      }
    });

    // ===== LỆNH GHI GMS (25/09/2026, task Shopee Open Platform "Integrate Shop GMV Max Ads API") =====
    // Chỉ chủ shop bấm — không executor tự động. Gian phải ACTIVE + đã nối Hubsell Ads.
    const findActiveChannel = async (req: AuthRequest) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      return prisma.channel.findFirst({
        where: { id: String(body.channelId ?? ""), userId: req.ownerId!, channelName, status: "ACTIVE" },
      });
    };

    // POST /api/quang-cao/shopee/gms/create — BẬT GMV Max cấp shop. Body: { channelId, dailyBudget, roasTarget? }
    router.post(`/${platform}/gms/create`, async (req: AuthRequest, res, next) => {
      try {
        const channel = await findActiveChannel(req);
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const body = req.body as { dailyBudget?: unknown; roasTarget?: unknown };
        const out = await createShopeeGmsCampaign(channel, { dailyBudget: body.dailyBudget, roasTarget: body.roasTarget });
        if (!out.ok) {
          res.status(409).json({ error: out.error ?? `${label} từ chối lệnh bật GMV Max cấp shop` });
          return;
        }
        res.json({ message: "Đã bật GMV Max cấp shop — Shopee bắt đầu chạy từ hôm nay", campaignId: out.campaignId });
      } catch (err) {
        next(err);
      }
    });

    // POST /api/quang-cao/shopee/gms/edit — pause | resume | change_budget | change_roas_target.
    // Body: { channelId, action, dailyBudget?, roasTarget? }
    router.post(`/${platform}/gms/edit`, async (req: AuthRequest, res, next) => {
      try {
        const channel = await findActiveChannel(req);
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const body = req.body as { action?: unknown; dailyBudget?: unknown; roasTarget?: unknown };
        const out = await editShopeeGmsCampaign(channel, { action: body.action, dailyBudget: body.dailyBudget, roasTarget: body.roasTarget });
        if (!out.ok) {
          res.status(409).json({ error: out.error ?? `${label} từ chối lệnh sửa GMV Max cấp shop` });
          return;
        }
        const msg =
          body.action === "pause"
            ? "Đã tạm dừng GMV Max cấp shop"
            : body.action === "resume"
              ? "Đã bật lại GMV Max cấp shop"
              : body.action === "change_budget"
                ? "Đã đổi ngân sách GMV Max cấp shop"
                : "Đã đổi mục tiêu ROAS GMV Max cấp shop";
        res.json({ message: msg, campaignId: out.campaignId });
      } catch (err) {
        next(err);
      }
    });

    // POST /api/quang-cao/shopee/gms/items/edit — loại (remove) / đưa lại (add) SP. Body: { channelId, action, itemIds[] }
    router.post(`/${platform}/gms/items/edit`, async (req: AuthRequest, res, next) => {
      try {
        const channel = await findActiveChannel(req);
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const body = req.body as { action?: unknown; itemIds?: unknown };
        const out = await editShopeeGmsItems(channel, { action: body.action, itemIds: body.itemIds });
        if (!out.ok) {
          res.status(409).json({ error: out.error ?? `${label} từ chối lệnh sửa sản phẩm GMV Max`, done: out.done });
          return;
        }
        res.json({
          message: body.action === "remove" ? `Đã loại ${out.done} sản phẩm khỏi GMV Max cấp shop` : `Đã đưa ${out.done} sản phẩm vào lại GMV Max cấp shop`,
          done: out.done,
        });
      } catch (err) {
        next(err);
      }
    });

    // GET /api/quang-cao/shopee/gms/excluded?channelId= — SP đã loại khỏi GMS, đọc SỐNG từ sàn (1–3 call).
    router.get(`/${platform}/gms/excluded`, async (req: AuthRequest, res) => {
      try {
        const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
        const channel = await prisma.channel.findFirst({
          where: { id: channelId, userId: req.ownerId!, channelName },
        });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        res.json(await listShopeeGmsExcludedItems(channel));
      } catch (err) {
        res.status(502).json({ error: `Không đọc được danh sách từ sàn: ${(err as Error).message}` });
      }
    });
  }

  // GET /api/quang-cao/shopee/recommendations/probe?channelId=&itemId= — ĐỌC THUẦN, in nguyên văn
  // 5 endpoint tín hiệu cho một SP (chốt shape + ngưỡng trên số thật trước khi tin).
  router.get(`/${platform}/recommendations/probe`, async (req: AuthRequest, res, next) => {
    try {
      const channel = await prisma.channel.findFirst({
        where: { id: String(req.query.channelId ?? ""), userId: req.ownerId!, channelName: ChannelName.SHOPEE },
      });
      const itemId = String(req.query.itemId ?? "");
      if (!channel || !/^\d+$/.test(itemId)) {
        res.status(404).json({ error: "Cần channelId gian Shopee và itemId số" });
        return;
      }
      res.json(await probeAdsItemSignals(channel, itemId));
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/recommendations/create — tạo chiến dịch 1 SP từ gợi ý (lệnh
  // GHI THẬT lên sàn, chỉ Shopee). Body: { channelId, itemId, roasTarget, dailyBudget, snapshot }.
  router.post(`/${platform}/recommendations/create`, async (req: AuthRequest, res, next) => {
    try {
      if (platform !== "shopee") {
        res.status(400).json({ error: "Tạo chiến dịch từ Hubsell mới hỗ trợ Shopee." });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const channel = await prisma.channel.findFirst({
        where: { id: String(body.channelId ?? ""), userId: req.ownerId!, channelName, status: "ACTIVE" },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const out = await createCampaignFromRecommendation(channel, {
        itemId: String(body.itemId ?? ""),
        roasTarget: Number(body.roasTarget),
        dailyBudget: Number(body.dailyBudget),
        proposalSnapshot:
          body.snapshot && typeof body.snapshot === "object" ? (body.snapshot as Record<string, unknown>) : {},
      });
      if (!out.ok) {
        res.status(409).json({ error: out.error ?? `${label} từ chối lệnh tạo chiến dịch` });
        return;
      }
      res.json({ message: "Đã tạo chiến dịch — Trợ lý bắt đầu gác", campaignId: out.campaignId });
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/quang-cao/{sàn}/assistant-config — lưu luật Trợ lý riêng của một gian.
  // Body: { channelId, config } — config được normalize trước khi lưu (giá trị
  // rác/âm tự về default từng trường, schema cũ không vỡ khi thêm luật mới).
  router.put(`/${platform}/assistant-config`, async (req: AuthRequest, res, next) => {
    try {
      const { channelId, config } = req.body as { channelId?: string; config?: unknown };
      const channel = await prisma.channel.findFirst({
        where: {
          id: channelId ?? "",
          userId: req.ownerId!,
          channelName,
        },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const normalized = normalizeAssistantConfig(config);
      // Prisma Json input đòi index signature — config là object phẳng thuần nên
      // structuredClone qua JSON là đủ (không hàm, không Date).
      const jsonConfig = JSON.parse(JSON.stringify(normalized)) as object;
      await prisma.adsAssistantConfig.upsert({
        where: { channelId: channel.id },
        update: { config: jsonConfig },
        create: { channelId: channel.id, config: jsonConfig },
      });
      res.json({ message: "Đã lưu cấu hình Trợ lý", config: normalized });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/refresh — nút LÀM MỚI (12/09): seller chủ động kéo số
  // ads. KHÔNG gọi sàn trong request — kéo hạn ads của gian về ngay, worker
  // chạy đủ chi phí + campaign + Trợ lý trong ≤1 nhịp; FE so adsSyncedAt để
  // biết xong. Chống spam 2' (services/sync-schedule.ts). Body: { channelId }.
  router.post(`/${platform}/refresh`, async (req: AuthRequest, res, next) => {
    try {
      const channelId = String((req.body as { channelId?: unknown })?.channelId ?? "");
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName, status: "ACTIVE" },
        select: { id: true },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      if (platform === "shopee") {
        const link = await getHubsellAdsLinkStatus(channel.id);
        if (link.required && link.status !== "ACTIVE") {
          res.status(409).json({ error: "Gian chưa kết nối Hubsell Ads — kết nối trước khi làm mới" });
          return;
        }
      }
      res.json(await requestAdsRefresh(channel.id));
    } catch (err) {
      next(err);
    }
  });

  // GET /api/quang-cao/{sàn}/assistant-scorecard?channelId=&days=7 — BẢNG ĐIỂM Trợ lý
  // (bước 6, 14/09): máy phán đúng/sai trong N ngày qua trên số của chính shop
  // (diễn tập → nhìn tiếp những ngày sau) + đếm hành động thật. Thuần đọc.
  router.get(`/${platform}/assistant-scorecard`, async (req: AuthRequest, res, next) => {
    try {
      const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName },
        select: { id: true },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      // Cùng khoảng ngày với bộ lọc trang (?from=&to=, ngày sàn) — hiệu suất nạp
      // từ đúng ngày đầu khoảng đó (xem ads-scorecard-data.ts).
      res.json(
        await loadAssistantScorecard(
          { id: channel.id, userId: req.ownerId!, channelName },
          resolveAdsDateRange(req.query)
        )
      );
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/campaigns/:id/resume — chủ shop BẬT LẠI ngay trong
  // Hubsell một campaign Trợ lý đã tạm dừng (nút trên thẻ Trung tâm điều hành
  // và bảng chiến dịch). Lệnh GHI THẬT lên sàn, không qua luật, không phụ
  // thuộc mode; chỉ campaign đang cắm cờ Hubsell (người tắt → bật trên sàn).
  router.post(`/${platform}/campaigns/:id/resume`, async (req: AuthRequest, res, next) => {
    try {
      const campaign = await prisma.adsCampaign.findFirst({
        where: { id: req.params.id, channel: { userId: req.ownerId!, channelName } },
        select: { id: true, channelId: true },
      });
      if (!campaign) {
        res.status(404).json({ error: "Không tìm thấy chiến dịch" });
        return;
      }
      const channel = await prisma.channel.findUnique({ where: { id: campaign.channelId } });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const out = await resumeCampaignByOwner(channel, campaign.id);
      if (!out.ok) {
        res.status(409).json({ error: adsWriteErrorText(out.error) ?? `${label} từ chối lệnh bật lại` });
        return;
      }
      // Thẻ "Trợ lý đã tạm dừng" đóng ngay, không đợi lượt quét kế.
      await scanOpsAlerts(req.ownerId!, true);
      res.json({ message: "Đã bật lại chiến dịch", status: out.status });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/campaigns/:id/pause — chủ shop TẠM DỪNG ngay trong Hubsell
  // (25/09). FE hỏi xác nhận trước; lệnh GHI THẬT lên sàn, ghi sổ mode manual, KHÔNG cắm cờ
  // Trợ lý (người dừng → máy không tự bật lại). Cả Shopee lẫn Lazada.
  router.post(`/${platform}/campaigns/:id/pause`, async (req: AuthRequest, res, next) => {
    try {
      const campaign = await prisma.adsCampaign.findFirst({
        where: { id: req.params.id, channel: { userId: req.ownerId!, channelName } },
        select: { id: true, channelId: true },
      });
      if (!campaign) {
        res.status(404).json({ error: "Không tìm thấy chiến dịch" });
        return;
      }
      const channel = await prisma.channel.findUnique({ where: { id: campaign.channelId } });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const out = await pauseCampaignByOwner(channel, campaign.id);
      if (!out.ok) {
        res.status(409).json({ error: adsWriteErrorText(out.error) ?? `${label} từ chối lệnh tạm dừng` });
        return;
      }
      res.json({ message: "Đã tạm dừng chiến dịch", status: out.status });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/quang-cao/shopee/campaigns/:id/keyword-suggestions — ĐỢT C (24/09): từ khóa Shopee
  // gợi ý cho SP của campaign (cache 24h, tối đa 2 call khi bấm) đối chiếu với từ khóa
  // đang chọn: chưa có trong campaign / đang trả giá hớ. CHỈ ĐỌC — người sửa trên Seller Center.
  if (platform === "shopee") {
    router.get(`/${platform}/campaigns/:id/keyword-suggestions`, async (req: AuthRequest, res, next) => {
      try {
        const campaign = await prisma.adsCampaign.findFirst({
          where: { id: req.params.id, channel: { userId: req.ownerId!, channelName } },
          select: { id: true, channelId: true, itemIds: true, manualBidding: true },
        });
        if (!campaign) {
          res.status(404).json({ error: "Không tìm thấy chiến dịch" });
          return;
        }
        const channel = await prisma.channel.findUnique({ where: { id: campaign.channelId } });
        if (!channel) {
          res.status(404).json({ error: `Không tìm thấy gian ${label}` });
          return;
        }
        const out = await getCampaignKeywordSuggestions(channel, campaign);
        res.json({ ...out, syncedAt: out.syncedAt?.toISOString() ?? null });
      } catch (err) {
        next(err);
      }
    });
  }

  // POST /api/quang-cao/{sàn}/campaigns/:id/restore-budget — ĐỢT B (24/09): chủ shop TRẢ
  // LẠI ngân sách gốc cho campaign Trợ lý đã hạ (campaign vẫn chạy). Lệnh GHI THẬT
  // (change_budget), ghi sổ mode manual. Chỉ Shopee.
  router.post(`/${platform}/campaigns/:id/restore-budget`, async (req: AuthRequest, res, next) => {
    try {
      const campaign = await prisma.adsCampaign.findFirst({
        where: { id: req.params.id, channel: { userId: req.ownerId!, channelName } },
        select: { id: true, channelId: true },
      });
      if (!campaign) {
        res.status(404).json({ error: "Không tìm thấy chiến dịch" });
        return;
      }
      const channel = await prisma.channel.findUnique({ where: { id: campaign.channelId } });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const out = await restoreBudgetByOwner(channel, campaign.id);
      if (!out.ok) {
        res.status(409).json({ error: adsWriteErrorText(out.error) ?? `${label} từ chối lệnh đổi ngân sách` });
        return;
      }
      res.json({ message: "Đã trả lại ngân sách", budget: out.budget });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/campaigns/:id/roas-target — ĐỢT A (17/09): chủ shop nâng
  // mục tiêu ROAS của campaign đấu thầu tự động ngay trong Hubsell. Lệnh GHI THẬT
  // (change_roas_target), ghi sổ mode manual. Body: { roasTarget }. Chỉ Shopee.
  router.post(`/${platform}/campaigns/:id/roas-target`, async (req: AuthRequest, res, next) => {
    try {
      const roasTarget = Number((req.body as { roasTarget?: unknown })?.roasTarget);
      if (!Number.isFinite(roasTarget) || roasTarget <= 0) {
        res.status(400).json({ error: "Thiếu roasTarget (số dương)" });
        return;
      }
      const campaign = await prisma.adsCampaign.findFirst({
        where: { id: req.params.id, channel: { userId: req.ownerId!, channelName } },
        select: { id: true, channelId: true },
      });
      if (!campaign) {
        res.status(404).json({ error: "Không tìm thấy chiến dịch" });
        return;
      }
      const channel = await prisma.channel.findUnique({ where: { id: campaign.channelId } });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const out = await setRoasTargetByOwner(channel, campaign.id, roasTarget);
      if (!out.ok) {
        res.status(409).json({ error: adsWriteErrorText(out.error) ?? `${label} từ chối lệnh đổi mục tiêu` });
        return;
      }
      res.json({ message: `Đã đặt mục tiêu ROAS ${out.roasTarget}x trên ${label}`, roasTarget: out.roasTarget });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/quang-cao/{sàn}/campaigns/:id/decision — chủ shop quyết một cảnh báo.
  // Body: { decision, verdict } — verdict là loại cảnh báo ĐANG hiển thị lúc bấm;
  // lưu kèm để verdict đổi loại thì cảnh báo tự hiện lại ("" = gỡ quyết định).
  router.post(
    `/${platform}/campaigns/:id/decision`,
    async (req: AuthRequest, res, next) => {
      try {
        const { decision, verdict } = req.body as {
          decision?: string;
          verdict?: string;
        };
        if (!VALID_DECISIONS.includes(decision ?? "_")) {
          res.status(400).json({ error: "Quyết định không hợp lệ" });
          return;
        }
        const campaign = await prisma.adsCampaign.findFirst({
          where: {
            id: req.params.id,
            channel: { userId: req.ownerId!, channelName },
          },
        });
        if (!campaign) {
          res.status(404).json({ error: "Không tìm thấy chiến dịch" });
          return;
        }
        const cleared = decision === "";
        await prisma.adsCampaign.update({
          where: { id: campaign.id },
          data: {
            assistantDecision: decision ?? "",
            assistantDecisionVerdict: cleared ? "" : (verdict ?? ""),
            assistantDecisionAt: cleared ? null : new Date(),
          },
        });
        res.json({ message: cleared ? "Đã gỡ quyết định" : "Đã ghi nhận quyết định" });
      } catch (err) {
        next(err);
      }
    }
  );
}

// GET /api/quang-cao/{sàn}/action-log?channelId=&limit= — SỔ HÀNH ĐỘNG của Trợ lý
// (GĐ3): mọi lần diễn tập/thực thi, kèm căn cứ + lỗi sàn nguyên văn. Bảng
// AdsActionLog dùng chung hai sàn — handler đăng ký trong registerAdsPlatform.
function registerActionLog(platform: AdsPlatformKey) {
  const { channelName, label } = ADS_PLATFORMS[platform];
  router.get(`/${platform}/action-log`, async (req: AuthRequest, res, next) => {
    try {
      const channelId =
        typeof req.query.channelId === "string" ? req.query.channelId : "";
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName },
      });
      if (!channel) {
        res.status(404).json({ error: `Không tìm thấy gian ${label}` });
        return;
      }
      const limitRaw = Number(req.query.limit);
      const limit = Number.isFinite(limitRaw)
        ? Math.min(100, Math.max(1, Math.trunc(limitRaw)))
        : 50;
      const rows = await prisma.adsActionLog.findMany({
        where: { channelId: channel.id },
        orderBy: { createdAt: "desc" },
        take: limit,
        include: { adsCampaign: { select: { name: true, campaignId: true } } },
      });
      res.json({
        logs: rows.map((r) => ({
          id: r.id,
          adsCampaignId: r.adsCampaignId,
          campaignName:
            r.adsCampaign.name || `Chiến dịch #${r.adsCampaign.campaignId}`,
          action: r.action,
          mode: r.mode,
          verdict: r.verdict,
          reasons: r.reasons ? r.reasons.split("\n").filter(Boolean) : [],
          status: r.status,
          // error = NGUYÊN VĂN mã sàn (giữ để tra khiếu nại); errorText = câu tiếng Việt cho người đọc (08/12).
          error: r.error,
          errorText: adsWriteErrorText(r.error),
          createdAt: r.createdAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });
}

registerAdsPlatform("shopee");
registerAdsPlatform("lazada");
registerActionLog("shopee");
registerActionLog("lazada");

// GET /api/quang-cao/lazada/campaigns/:id/live-detail?days= — SOI SỐNG MỘT CHIẾN
// DỊCH LAZADA: từng SẢN PHẨM (adgroup) + từng TỪ KHÓA, lấy thẳng từ Sponsored
// Solutions lúc mở modal (không bảng DB mới — dữ liệu luôn tươi, đỡ SQL tay).
// Đây là vũ khí riêng của Lazada: Shopee KHÔNG có API hiệu suất keyword.
// Mỗi dòng gắn kèm ROAS hòa vốn của chính SP (map itemId → biên lãi P&L thật)
// để chỉ mặt "từ khóa/SP đốt tiền": spend > 0 mà 0 đơn, hoặc ROAS < hòa vốn.
router.get(
  "/lazada/campaigns/:id/live-detail",
  async (req: AuthRequest, res, next) => {
    try {
      const campaign = await prisma.adsCampaign.findFirst({
        where: {
          id: req.params.id,
          channel: { userId: req.ownerId!, channelName: ChannelName.LAZADA },
        },
        include: { channel: true },
      });
      if (!campaign) {
        res.status(404).json({ error: "Không tìm thấy chiến dịch Lazada" });
        return;
      }
      // Cùng khoảng ngày với bộ lọc trang (?from=&to=; ?days= là đường cũ).
      // Sàn Lazada chấp nhận khoảng dài bao nhiêu chưa xác minh — lỗi (nếu có)
      // trả nguyên văn về modal.
      const { fromKey: startDate, toKey: endDate, days } = resolveAdsDateRange(req.query);

      const accessToken = await getValidLazadaAccessToken(campaign.channel);
      const [adgroupPage, keywordPage, breakeven] = await Promise.all([
        getAdsAdgroupList({
          accessToken,
          campaignId: campaign.campaignId,
          startDate,
          endDate,
          pageNo: 1,
          pageSize: 100,
        }),
        getAdsKeywordReport({
          accessToken,
          campaignId: campaign.campaignId,
          startDate,
          endDate,
          pageNo: 1,
          pageSize: 100,
          useRtTable: true,
        }),
        computeChannelProductBreakeven({
          id: campaign.channelId,
          userId: req.ownerId!,
          channelName: ChannelName.LAZADA,
        }),
      ]);

      const breakevenByItemId = new Map(
        breakeven.rows.map((r) => [r.itemId, r])
      );
      const itemIdByAdgroupId = new Map<string, string>();

      const adgroups = adgroupPage.adgroups.map((g) => {
        const itemId = g.itemId != null ? String(g.itemId) : "";
        const adgroupId = g.adgroupId != null ? String(g.adgroupId) : "";
        if (adgroupId && itemId) itemIdByAdgroupId.set(adgroupId, itemId);
        const be = breakevenByItemId.get(itemId);
        const spend = lazAdsNum(g.spend);
        const storeRevenue = lazAdsNum(g.storeRevenue);
        return {
          adgroupId,
          name: g.adgroupName ?? "",
          itemId,
          bidPrice: lazAdsNum(g.bidPrice),
          // 1 = ad đang bật trong campaign; 0 = chủ shop đã tắt SP này.
          adSwitchOn: lazAdsNum(g.adSwitchStatus) === 1,
          spend,
          clicks: Math.trunc(lazAdsNum(g.clicks)),
          impressions: Math.trunc(lazAdsNum(g.impressions)),
          storeOrders: Math.trunc(lazAdsNum(g.storeOrders)),
          storeRevenue,
          roas: spend > 0 ? storeRevenue / spend : null,
          breakevenRoas: be?.breakevenRoas ?? null,
          lossBeforeAds: be?.lossBeforeAds ?? false,
        };
      });

      const keywords = keywordPage.rows.map((k) => {
        const adgroupId = k.adgroupId != null ? String(k.adgroupId) : "";
        const itemId = itemIdByAdgroupId.get(adgroupId) ?? "";
        const be = breakevenByItemId.get(itemId);
        const spend = lazAdsNum(k.spend);
        const storeRevenue = lazAdsNum(k.storeRevenue);
        return {
          keyword: k.keyword ?? "",
          adgroupName: k.adgroupName ?? "",
          maxBid: lazAdsNum(k.maxBid),
          cpc: lazAdsNum(k.cpc),
          spend,
          clicks: Math.trunc(lazAdsNum(k.clicks)),
          impressions: Math.trunc(lazAdsNum(k.impressions)),
          storeOrders: Math.trunc(lazAdsNum(k.storeOrders)),
          storeRevenue,
          roas: spend > 0 ? storeRevenue / spend : null,
          breakevenRoas: be?.breakevenRoas ?? null,
        };
      });
      // Từ khóa tiêu nhiều đứng trước — đúng mạch "soi chỗ chảy máu to trước".
      keywords.sort((a, b) => b.spend - a.spend);
      adgroups.sort((a, b) => b.spend - a.spend);

      res.json({ from: startDate, to: endDate, days, adgroups, keywords });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/quang-cao/lazada/write-probe — DỤNG CỤ XÁC MINH GĐ3 LAZADA (chỉ ADMIN,
// dùng tay). Bắn MỘT lệnh updateCampaign switchStatus lên MỘT campaign chỉ
// định và trả NGUYÊN VĂN envelope (kể cả lỗi) — xác minh quyền write + hành vi
// thật của updateCampaign trước khi bật autoExecute live. Khuyến nghị chạy
// trên campaign ĐÃ TẮT SẴN với switchStatus=0 (tắt một campaign đang tắt là
// vô hại), làm cùng chủ shop.
router.post("/lazada/write-probe", async (req: AuthRequest, res, next) => {
  try {
    const { channelId, campaignId, switchStatus, confirm } = req.body as {
      channelId?: string;
      campaignId?: string | number;
      switchStatus?: number;
      confirm?: boolean;
    };
    if (
      confirm !== true ||
      !campaignId ||
      (switchStatus !== 0 && switchStatus !== 1)
    ) {
      res.status(400).json({
        error:
          "Cần đủ: channelId, campaignId, switchStatus (0|1) và confirm=true (đây là lệnh GHI THẬT lên sàn)",
      });
      return;
    }
    const channel = await prisma.channel.findFirst({
      where: {
        id: channelId ?? "",
        userId: req.ownerId!,
        channelName: ChannelName.LAZADA,
      },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian Lazada" });
      return;
    }
    const accessToken = await getValidLazadaAccessToken(channel);
    const raw = await updateAdsCampaignSwitchRaw({
      accessToken,
      campaignId,
      switchStatus,
    });
    res.json({ probe: { campaignId, switchStatus }, lazadaResponse: raw });
  } catch (err) {
    next(err);
  }
});

// POST /api/quang-cao/shopee/write-probe — DỤNG CỤ XÁC MINH GĐ3 (chỉ ADMIN, dùng tay).
//
// Bắn MỘT lệnh edit_manual_product_ads lên MỘT campaign chỉ định và trả về
// NGUYÊN VĂN envelope của Shopee (kể cả lỗi) — để xác minh enum edit_action +
// quyền write trước khi bật autoExecute mode live. Đây là thao tác GHI THẬT
// lên gian hàng: đòi confirm=true tường minh; khuyến nghị chạy trên campaign
// test/đã tạm dừng, làm cùng chủ shop.
router.post("/shopee/write-probe", async (req: AuthRequest, res, next) => {
  try {
    const { channelId, campaignId, editAction, confirm, budget, roasTarget } = req.body as {
      channelId?: string;
      campaignId?: string | number;
      editAction?: string;
      confirm?: boolean;
      /** Kèm khi editAction = change_budget (ngân sách ngày) / change_roas_target — xác minh sống 24/09. */
      budget?: number;
      roasTarget?: number;
    };
    if (confirm !== true || !campaignId || !editAction) {
      res.status(400).json({
        error:
          "Cần đủ: channelId, campaignId, editAction và confirm=true (đây là lệnh GHI THẬT lên sàn)",
      });
      return;
    }
    const channel = await prisma.channel.findFirst({
      where: { id: channelId ?? "", userId: req.ownerId!, channelName: ChannelName.SHOPEE },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian Shopee" });
      return;
    }
    const { accessToken, shopId, cfg } = await resolveShopeeAdsAccess(channel);
    const raw = await editManualProductAdsRaw(
      {
        accessToken,
        shopId,
        campaignId,
        editAction,
        referenceId: `probe-${campaignId}-${Date.now()}`,
        ...(typeof budget === "number" ? { budget } : {}),
        ...(typeof roasTarget === "number" ? { roasTarget } : {}),
      },
      cfg
    );
    res.json({ probe: { campaignId, editAction, budget, roasTarget }, shopeeResponse: raw });
  } catch (err) {
    next(err);
  }
});

export default router;
