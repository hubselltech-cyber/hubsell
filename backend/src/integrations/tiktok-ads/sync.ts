// ============================================================
// TIKTOK ADS — ĐỒNG BỘ CAMPAIGN GMV MAX VÀO BẢNG ADS DÙNG CHUNG (chỉ đọc)
//
// Ghi vào AdsCampaign + AdsCampaignDailyPerf — cùng bảng với Shopee/Lazada, sàn
// suy từ Channel.channelName. Kéo CẢ HAI loại GMV Max (20/10/2026 — khách 69Minh
// Đương nối gian 19/10: Seller Center tab "Chiến dịch GMV Max" 26,9tr, Hubsell 9,7tr
// vì chỉ kéo Product): Product GMV Max (adType gmv_max) + LIVE GMV Max (adType
// gmv_max_live, chỉ có số chiến dịch × ngày — không soi video, không luật tự động).
// Sàn bắt buộc lọc một loại mỗi call → 2 call báo cáo + 2 call danh sách mỗi lượt.
// LIVE hỏng (sàn đổi tham số, thiếu quyền) thì ghi log và vẫn ghi Product như cũ.
// Ánh xạ từ vựng:
//   operation_status ENABLE/DISABLE → status ongoing/paused (campaign-status.ts)
//   vắng ở /gmv_max/campaign/get/     → status ended (đã xóa / kết thúc trên TikTok —
//     báo cáo chỉ có chiến dịch TIÊU TIỀN trong kỳ nên một mình nó không nói được
//     chiến dịch nào đã biến mất; xem reconcileTiktokCampaignStatuses)
//   roas_bid (ROI mục tiêu)         → roasTarget (NO_BID = phân phối tối đa → NULL)
//   cost / orders / gross_revenue   → expense / broad* VÀ direct* (GMV Max chỉ
//     có MỘT bộ số: đơn của chính SP trong campaign, gộp cả đơn tự nhiên —
//     không tách direct/broad như Shopee nên ghi trùng hai cặp).
//   impression / clicks             → 0 (tầng campaign của GMV Max không có).
//
// AdSpend (chi phí ads cấp gian theo NGÀY, cùng bảng với Shopee/Lazada) = Σ cost
// của mọi chiến dịch GMV Max trong ngày ĐỌC TỪ DB (20/10/2026: gồm cả chiến dịch
// khách đã xóa — sàn bỏ hẳn lịch sử của chúng khỏi báo cáo). Kiểm số thật 26/09/2026 (gian ANO, 692
// đơn): sàn KHÔNG trừ GMV Max trong đơn (gmv_max_ad_fee_amount = 0), tiền ads trả
// bằng số dư tài khoản quảng cáo → không ghi AdSpend thì dòng tiền THIẾU hẳn ads
// TikTok. Chiến dịch sàn thu THEO ĐƠN (mục tiêu Doanh số thuần, per-order-billing.ts)
// được tách sang AdSpend.inOrderAmount → services/ads-spend.ts không cộng lại.
//
// Một lượt = 1 call (campaign × ngày, ≤1000 dòng/trang). Tầng sản phẩm/video
// không lưu DB — soi sống khi chủ shop mở campaign (routes/ads-tiktok.ts).
// ============================================================

import type { Channel } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { dateKeyToDbDate, vnDateKey, vnDayStart } from "../../lib/ads-dates";
import { notify } from "../../services/notifications";
import { NOTIFY_TYPE_TIKTOK_ADVICE } from "./advice-alerts";
import { detectPerOrderBilling, TIKTOK_UNLIMITED_BUDGET_MIN } from "./per-order-billing";
import {
  TIKTOK_AD_TYPE_LIVE,
  TIKTOK_AD_TYPE_PRODUCT,
  reconcileTiktokCampaignStatuses,
  tiktokAdTypeOf,
  tiktokCampaignStatusOf,
} from "./campaign-status";
import { TiktokAdsApiError, getGmvMaxCampaigns, getGmvMaxStores, type GmvMaxCampaignListItem, type GmvMaxStore } from "./client";
import { fetchGmvMaxCampaignDaily, type GmvMaxCampaignDay } from "./report";
import { upsertAdsPerfBatch, type AdsPerfRow } from "../ads-perf-batch";
import {
  BASE_CURRENCY,
  DEFAULT_FX_CONFIG,
  budgetToVnd,
  clearFxPerfOrig,
  fxRateLookup,
  isForeignCurrency,
  liveReportFxRate,
  loadFxConfigs,
  normalizeCurrency,
  rebuildTiktokAdSpend,
  recomputeTiktokFx,
  tiktokFxDisabled,
  tiktokPerfTotalsByDay,
  toVnd,
  writeFxPerfOrig,
  type FxPerfOrig,
} from "./fx";

/** 40105 = access token sai hoặc đã bị thu hồi (docs Appendix - Return codes). */
const TOKEN_DEAD_CODES = new Set([40105]);

export interface TiktokAdsScope {
  linkId: string;
  channelId: string;
  accessToken: string;
  advertiserId: string;
  storeId: string;
  /** Loại tiền của tài khoản quảng cáo đang nối ("VND" = tiền Việt) — số đọc sống từ sàn theo tiền này (./fx.ts). */
  currency: string;
}

/**
 * Khoảng báo cáo tầng sản phẩm / video cho một gian: token + khoảng ngày + hệ số đổi sang đồng (tài khoản ngoại tệ).
 * MỌI nơi đọc sống tầng sản phẩm / video phải dựng khoảng qua hàm này để số tiền luôn là đồng.
 */
export async function tiktokReportRange(scope: TiktokAdsScope, startDate: string, endDate: string) {
  return {
    accessToken: scope.accessToken,
    advertiserId: scope.advertiserId,
    storeId: scope.storeId,
    startDate,
    endDate,
    fx: await liveReportFxRate(scope.channelId, scope.currency, startDate, endDate),
  };
}

/** Link quảng cáo còn dùng được của gian, hoặc null (chưa nối / token chết / mất quyền). */
export async function getTiktokAdsScope(channelId: string): Promise<TiktokAdsScope | null> {
  const link = await prisma.tiktokAdsStoreLink.findUnique({
    where: { channelId },
    select: {
      id: true,
      status: true,
      advertiserId: true,
      storeId: true,
      currency: true,
      auth: { select: { accessToken: true, status: true } },
    },
  });
  if (!link || link.status !== "ACTIVE" || link.auth.status !== "ACTIVE") return null;
  return {
    linkId: link.id,
    channelId,
    accessToken: link.auth.accessToken,
    advertiserId: link.advertiserId,
    storeId: link.storeId,
    currency: link.currency,
  };
}

/** Ghi hậu quả của một lỗi sàn lên link/auth để UI nói thật và worker thôi gọi. */
export async function recordTiktokAdsFailure(linkId: string, err: unknown): Promise<void> {
  const message = (err as Error).message.slice(0, 500);
  const code = err instanceof TiktokAdsApiError ? err.code : 0;
  if (TOKEN_DEAD_CODES.has(code)) {
    const link = await prisma.tiktokAdsStoreLink.findUnique({ where: { id: linkId }, select: { authId: true } });
    if (link) {
      await prisma.tiktokAdsAuth.update({
        where: { id: link.authId },
        data: { status: "REVOKED", revokedAt: new Date() },
      });
    }
  }
  await prisma.tiktokAdsStoreLink
    .update({
      where: { id: linkId },
      data: { lastSyncError: message },
    })
    .catch(() => {});
}

export type TiktokAdsLinkCheck = "ok" | "switched" | "no_access" | "skipped";

/**
 * KIỂM LẠI "AI ĐANG CHẠY GMV MAX CHO GIAN NÀY" (anh Trung 17/09/2026). Khác
 * Shopee — quyền ads gắn chết vào shop — ở TikTok tài khoản quảng cáo là thực
 * thể RỜI: chủ shop đổi người chạy thuê / chuyển quyền độc quyền GMV Max sang
 * tài khoản khác bất cứ lúc nào. Không kiểm thì Hubsell cứ đọc tài khoản cũ, số
 * lặng lẽ về 0. Một call store/list mỗi lượt lịch sử (6h):
 *   · tài khoản độc quyền vẫn là cái đang nối            → ok
 *   · đã đổi sang tài khoản KHÁC mà token này cũng thấy   → tự chuyển link
 *   · đã đổi sang tài khoản token không thấy / mất quyền  → NO_ACCESS kèm lý do
 *     nói thẳng tên tài khoản mới để chủ shop biết phải nhờ ai ủy quyền lại.
 * Lỗi mạng/lỗi sàn tạm thời → skipped, không đổi gì.
 */
export async function verifyTiktokAdsLink(channelId: string): Promise<TiktokAdsLinkCheck> {
  const link = await prisma.tiktokAdsStoreLink.findUnique({
    where: { channelId },
    select: {
      id: true,
      status: true,
      advertiserId: true,
      advertiserName: true,
      storeId: true,
      auth: { select: { accessToken: true, status: true, advertiserIds: true } },
    },
  });
  if (!link || link.status !== "ACTIVE" || link.auth.status !== "ACTIVE") return "skipped";

  let stores: GmvMaxStore[];
  try {
    stores = await getGmvMaxStores(link.auth.accessToken, link.advertiserId);
  } catch (err) {
    await recordTiktokAdsFailure(link.id, err);
    return "skipped";
  }

  const store = stores.find((x) => String(x.store_id ?? "") === link.storeId);
  const ex = store?.exclusive_authorized_advertiser_info;
  const exId = ex?.advertiser_id ? String(ex.advertiser_id) : "";
  if (exId === link.advertiserId) return "ok";

  const noAccess = async (reason: string): Promise<TiktokAdsLinkCheck> => {
    await prisma.tiktokAdsStoreLink.update({
      where: { id: link.id },
      data: { status: "NO_ACCESS", lastSyncError: reason },
    });
    return "no_access";
  };
  if (!store) {
    return noAccess(
      `Tài khoản quảng cáo "${link.advertiserName || link.advertiserId}" không còn quyền quảng cáo cho gian này trên TikTok.`
    );
  }
  if (!exId) {
    return noAccess("Gian hiện không cấp quyền chạy GMV Max cho tài khoản quảng cáo nào trên TikTok.");
  }
  if (link.auth.advertiserIds.split(",").includes(exId)) {
    await prisma.tiktokAdsStoreLink.update({
      where: { id: link.id },
      data: { advertiserId: exId, advertiserName: ex?.advertiser_name ?? "", lastSyncError: "" },
    });
    return "switched";
  }
  return noAccess(
    `Gian đã chuyển quyền chạy GMV Max sang tài khoản quảng cáo "${ex?.advertiser_name || exId}". Hãy kết nối lại bằng tài khoản TikTok quản lý tài khoản quảng cáo đó.`
  );
}

/** Link đã báo "thiếu quyền Campaign" một lần trong tiến trình — khỏi lặp log mỗi xung vài phút. */
const campaignListDenied = new Set<string>();

/**
 * Kéo /gmv_max/campaign/get/ rồi áp luật đối soát (campaign-status.ts) lên AdsCampaign
 * của gian. Trả về số chiến dịch đang chạy sau đối soát, hoặc null khi không đối soát
 * (lỗi sàn, hoặc hai nguồn mâu thuẫn: danh sách rỗng mà báo cáo vẫn có chiến dịch →
 * nhiều khả năng sàn trả thiếu, gán "ended" hàng loạt rồi lượt sau sống lại chỉ gây hoang mang).
 */
async function reconcileTiktokCampaignsWithList(
  channelId: string,
  scope: TiktokAdsScope,
  reported: ReadonlySet<string>
): Promise<number | null> {
  let listed: (GmvMaxCampaignListItem & { adType: string })[];
  try {
    const product = await getGmvMaxCampaigns(scope.accessToken, scope.advertiserId, scope.storeId, "PRODUCT_GMV_MAX");
    listed = product.map((l) => ({ ...l, adType: TIKTOK_AD_TYPE_PRODUCT }));
  } catch (err) {
    const code = err instanceof TiktokAdsApiError ? err.code : 0;
    if (code === 40001) {
      if (!campaignListDenied.has(scope.linkId)) {
        campaignListDenied.add(scope.linkId);
        console.warn(`[TikTok Ads] Token của link ${scope.linkId} chưa có quyền Campaign — chiến dịch đã xóa trên TikTok sẽ không tự về "Đã dừng" cho tới khi ủy quyền lại.`);
      }
    } else {
      console.warn(`[TikTok Ads] Không đọc được danh sách chiến dịch (bỏ qua đối soát): ${(err as Error).message}`);
    }
    return null;
  }
  // LIVE liệt kê riêng; hỏng thì KHÔNG đối soát nhóm LIVE (kẻo gán "ended" oan cả loạt) nhưng Product vẫn đối soát.
  let liveListed = true;
  try {
    const live = await getGmvMaxCampaigns(scope.accessToken, scope.advertiserId, scope.storeId, "LIVE_GMV_MAX");
    listed.push(...live.map((l) => ({ ...l, adType: TIKTOK_AD_TYPE_LIVE })));
  } catch (err) {
    liveListed = false;
    console.warn(`[TikTok Ads] Không đọc được danh sách chiến dịch LIVE GMV Max (bỏ qua đối soát LIVE): ${(err as Error).message}`);
  }
  if (listed.length === 0 && reported.size > 0) {
    console.warn(`[TikTok Ads] Danh sách chiến dịch rỗng trong khi báo cáo có ${reported.size} chiến dịch — bỏ qua đối soát lượt này.`);
    return null;
  }

  const knownAll = await prisma.adsCampaign.findMany({
    where: { channelId },
    select: { id: true, campaignId: true, status: true, name: true, adType: true },
  });
  const known = liveListed ? knownAll : knownAll.filter((k) => k.adType !== TIKTOK_AD_TYPE_LIVE);
  const r = reconcileTiktokCampaignStatuses({
    known,
    listed: listed.map((l) => ({
      campaignId: String(l.campaign_id ?? ""),
      name: l.campaign_name ?? "",
      operationStatus: l.operation_status ?? "",
      secondaryStatus: l.secondary_status,
      adType: l.adType,
    })),
    reported,
  });
  for (const u of r.updates) {
    await prisma.adsCampaign.update({ where: { id: u.id }, data: { status: u.status, ...(u.name != null ? { name: u.name } : {}) } });
  }
  for (const c of r.creates) {
    await prisma.adsCampaign.upsert({
      where: { channelId_campaignId: { channelId, campaignId: c.campaignId } },
      update: { status: c.status, name: c.name, adType: c.adType },
      create: { channelId, campaignId: c.campaignId, name: c.name, status: c.status, adType: c.adType },
    });
  }
  // liveCampaigns trả về = số chiến dịch Product + LIVE đang bật (nhịp xung chỉ cần biết "có gì đang tiêu tiền không").
  return r.liveCampaigns;
}

export interface SyncTiktokAdsResult {
  /** false = gian chưa nối quảng cáo (hoặc link hỏng) → worker giãn nhịp. */
  linked: boolean;
  campaignsUpserted: number;
  perfDaysUpserted: number;
  /** Số ngày ghi AdSpend (Σ cost chiến dịch theo ngày). */
  adSpendDaysUpserted: number;
  liveCampaigns: number;
  /** Có chi tiêu trong 2 ngày gần nhất — quyết nhịp xung. */
  spentRecently: boolean;
}

export async function syncTiktokAdsCampaigns(
  channel: Pick<Channel, "id">,
  opts: { daysBack?: number } = {}
): Promise<SyncTiktokAdsResult> {
  const result: SyncTiktokAdsResult = {
    linked: false,
    campaignsUpserted: 0,
    perfDaysUpserted: 0,
    adSpendDaysUpserted: 0,
    liveCampaigns: 0,
    spentRecently: false,
  };
  const scope = await getTiktokAdsScope(channel.id);
  if (!scope) return result;
  result.linked = true;

  // Gian chưa có dòng AdSpend nào (nối lần đầu / vừa thêm tính năng) → kéo trọn
  // 30 ngày một lần để dòng tiền không thủng lịch sử; các lượt sau theo nhịp thường.
  const firstFill = (await prisma.adSpend.count({ where: { channelId: channel.id } })) === 0;
  const daysBack = firstFill ? 30 : Math.min(30, Math.max(1, opts.daysBack ?? 7));
  const reportScope = {
    accessToken: scope.accessToken,
    advertiserId: scope.advertiserId,
    storeId: scope.storeId,
    startDate: vnDateKey(daysBack - 1),
    endDate: vnDateKey(0),
  };
  // TÀI KHOẢN NGOẠI TỆ (21/12/2026, ./fx.ts): xin kèm loại tiền; đang tắt gấp thì đọc như trước (mọi số coi là đồng).
  const fxOn = !tiktokFxDisabled();
  const pull = async (range: typeof reportScope): Promise<GmvMaxCampaignDay[]> => {
    let list = await fetchGmvMaxCampaignDaily(range, "PRODUCT", { withCurrency: fxOn });
    // LIVE GMV Max: cùng call, lọc LIVE. Hỏng thì chỉ thiếu LIVE lượt này (log), Product không bị ảnh hưởng.
    try {
      list = list.concat(await fetchGmvMaxCampaignDaily(range, "LIVE", { withCurrency: fxOn }));
    } catch (err) {
      console.warn(`[TikTok Ads] Không đọc được báo cáo LIVE GMV Max của link ${scope.linkId} (chỉ ghi Product lượt này): ${(err as Error).message}`);
    }
    return list;
  };
  let rows: GmvMaxCampaignDay[];
  try {
    rows = await pull(reportScope);
    // Lần ĐẦU thấy tài khoản đang nối là ngoại tệ: kéo lại trọn 30 ngày để các chiến dịch vừa dừng cũng được gắn loại tiền
    // (số cũ của chúng đang nằm sai đơn vị). Chỉ một lần cho mỗi kết nối.
    const linkCurrency = fxOn ? normalizeCurrency(rows.find((r) => r.currency)?.currency) : scope.currency;
    if (fxOn && isForeignCurrency(linkCurrency) && linkCurrency !== scope.currency && daysBack < 30) {
      reportScope.startDate = vnDateKey(29);
      rows = await pull(reportScope);
    }
    if (fxOn && rows.some((r) => r.currency) && linkCurrency !== scope.currency) {
      await prisma.tiktokAdsStoreLink.update({ where: { id: scope.linkId }, data: { currency: linkCurrency } });
    }
  } catch (err) {
    await recordTiktokAdsFailure(scope.linkId, err);
    throw err;
  }

  // Thuộc tính campaign lặp lại trên mọi dòng ngày — lấy dòng MỚI NHẤT làm chuẩn.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (!r.campaignId) continue;
    const cur = latest.get(r.campaignId);
    if (!cur || r.date > cur.date) latest.set(r.campaignId, r);
  }

  // Mục tiêu ROI đang lưu của từng chiến dịch — để nhận ra lần khách đổi trong Seller Center (Hubsell không sửa
  // được GMV Max qua API) và ghi mốc roasTargetChangedAt: gợi ý hạ mục tiêu khóa 48 giờ sau mỗi lần đổi (cùng luật Shopee).
  const prevTargetOf = new Map<string, number | null>();
  const prevModeOf = new Map<string, MaxDeliveryPrev>();
  const prevCurrencyOf = new Map<string, { rowId: string; currency: string }>();
  /** Chiến dịch cần xét "thu phí theo đơn" ở lượt này: ngân sách không giới hạn, hoặc đang được đánh dấu. */
  const billingCandidates = new Set<string>();
  if (latest.size > 0) {
    const prevRows = await prisma.adsCampaign.findMany({
      where: { channelId: channel.id, campaignId: { in: [...latest.keys()] } },
      select: { id: true, campaignId: true, roasTarget: true, biddingMethod: true, maxDeliverySince: true, perOrderBilling: true, currency: true },
    });
    for (const r of prevRows) {
      prevCurrencyOf.set(r.campaignId, { rowId: r.id, currency: r.currency });
      if (r.perOrderBilling) billingCandidates.add(r.campaignId);
      prevTargetOf.set(r.campaignId, r.roasTarget != null ? Number(r.roasTarget) : null);
      prevModeOf.set(r.campaignId, { biddingMethod: r.biddingMethod, maxDeliverySince: r.maxDeliverySince });
    }
  }
  // Ngày sớm nhất báo cáo trả NO_BID cho từng chiến dịch — cận dưới của mốc chuyển khi chiến dịch thấy lần đầu đã Phân phối tối đa.
  const firstNoBidDay = new Map<string, string>();
  for (const r of rows) {
    if (r.bidType !== "NO_BID" || !r.campaignId || !r.date) continue;
    const cur = firstNoBidDay.get(r.campaignId);
    if (!cur || r.date < cur) firstNoBidDay.set(r.campaignId, r.date);
  }
  // Loại tiền của từng chiến dịch (dòng mới nhất) + hàm tra tỷ giá theo ngày cho từng loại tiền ngoại tệ của lượt này.
  // Đang tắt gấp: mọi chiến dịch coi là tiền Việt (ghi số như trước), loại tiền đã lưu giữ nguyên.
  const currencyOf = new Map<string, string>();
  // Sàn không trả loại tiền cho một dòng: giữ loại tiền ĐÃ BIẾT của chiến dịch (không lật chiến dịch ngoại tệ về đồng); chưa biết → đồng.
  for (const [campaignId, c] of latest) {
    const known = prevCurrencyOf.get(campaignId)?.currency ?? BASE_CURRENCY;
    currencyOf.set(campaignId, !fxOn ? BASE_CURRENCY : c.currency ? normalizeCurrency(c.currency) : known);
  }
  const rateOf = new Map<string, (day: string) => number | null>();
  const foreignCurrencies = [...new Set(currencyOf.values())].filter(isForeignCurrency);
  if (foreignCurrencies.length > 0) {
    const configs = await loadFxConfigs(channel.id);
    for (const cur of foreignCurrencies) {
      const days = rows.filter((r) => currencyOf.get(r.campaignId) === cur && r.date).map((r) => r.date);
      rateOf.set(cur, await fxRateLookup(configs.get(cur) ?? DEFAULT_FX_CONFIG, cur, [...days, vnDateKey(0)]));
    }
  }
  /** Tỷ giá (chưa phí) của một dòng; 1 = tiền Việt; null = ngoại tệ mà chưa có tỷ giá nào → bỏ dòng lượt này, không ghi sai đơn vị. */
  const rateFor = (campaignId: string, day: string): number | null => {
    const cur = currencyOf.get(campaignId) ?? BASE_CURRENCY;
    return isForeignCurrency(cur) ? (rateOf.get(cur)?.(day) ?? null) : 1;
  };
  const now = new Date();
  const switchedToMaxDelivery: { rowId: string; name: string; budget: number; prevTarget: number | null }[] = [];
  const rowIdByCampaignId = new Map<string, string>();
  for (const [campaignId, c] of latest) {
    const biddingMethod = c.bidType === "NO_BID" ? "max_delivery" : "target_roi";
    // PHÂN PHỐI TỐI ĐA (08/11/2026): giữ mốc chuyển để campaign-advice đếm ngày trọn; khách bấm "Chuyển sang Phân phối tối đa" trong
    // Seller Center / Ads Manager → lượt đồng bộ kế thấy bid_type NO_BID → chuông ngay (không đợi lượt chấm ngày).
    const md = maxDeliverySinceOf(prevModeOf.get(campaignId) ?? null, biddingMethod, now, firstNoBidDay.get(campaignId));
    const currency = currencyOf.get(campaignId) ?? BASE_CURRENCY;
    const foreign = isForeignCurrency(currency);
    const budgetRate = foreign ? rateFor(campaignId, vnDateKey(0)) : 1;
    // Ngân sách (đồng). Ngoại tệ chưa có tỷ giá → không đụng cột budget lượt này (giữ số đang lưu).
    const budgetVnd = foreign ? (budgetRate != null ? budgetToVnd(c.budget, budgetRate) : null) : c.budget;
    const data = {
      name: c.name,
      adType: tiktokAdTypeOf(c.promotionType),
      status: tiktokCampaignStatusOf(c),
      biddingMethod,
      ...(budgetVnd != null ? { budget: budgetVnd } : {}),
      roasTarget: c.roasBid,
      maxDeliverySince: md.since,
      // Loại tiền chỉ ghi khi đang bật quy đổi (tắt gấp không được xóa dấu "chiến dịch ngoại tệ" đã biết).
      ...(fxOn ? { currency, budgetOrig: foreign ? c.budget : null } : {}),
    };
    // Chiến dịch thấy lần đầu không tính là "đổi".
    const targetChanged = prevTargetOf.has(campaignId) && prevTargetOf.get(campaignId) !== (c.roasBid ?? null);
    const row = await prisma.adsCampaign.upsert({
      where: { channelId_campaignId: { channelId: channel.id, campaignId } },
      // Giữ cả mục tiêu CŨ (roasTargetPrev) để biết lần đổi là hạ hay nâng (so lãi trước/sau nấc hạ) — và là mức "quay về" sau
      // Phân phối tối đa (chuyển sang NO_BID cũng là một lần đổi: roasTarget số → NULL).
      update: targetChanged ? { ...data, roasTargetChangedAt: now, roasTargetPrev: prevTargetOf.get(campaignId) ?? null } : data,
      create: { channelId: channel.id, campaignId, ...data },
    });
    rowIdByCampaignId.set(campaignId, row.id);
    if ((budgetVnd ?? 0) >= TIKTOK_UNLIMITED_BUDGET_MIN) billingCandidates.add(campaignId);
    result.campaignsUpserted++;
    if (data.status === "ongoing") result.liveCampaigns++;
    if (md.switched && data.status === "ongoing") {
      switchedToMaxDelivery.push({ rowId: row.id, name: c.name, budget: budgetVnd ?? 0, prevTarget: prevTargetOf.get(campaignId) ?? null });
    }
  }
  if (switchedToMaxDelivery.length > 0) await notifyMaxDeliverySwitch(channel.id, switchedToMaxDelivery);

  // ĐỐI SOÁT với danh sách chiến dịch còn tồn tại: chiến dịch tắt lâu không tiêu tiền
  // vẫn hiện (tạm dừng), chiến dịch TikTok không còn liệt kê → "ended". Hỏng (thiếu
  // quyền Campaign ở token cũ, lỗi mạng) thì bỏ qua — báo cáo vẫn là xương sống.
  const live = await reconcileTiktokCampaignsWithList(channel.id, scope, new Set(latest.keys()));
  if (live != null) result.liveCampaigns = live;

  // Gom rồi ghi theo lô (ads-perf-batch) — trước đây mỗi (chiến dịch, ngày) một upsert.
  // Chỉ 5 cột TikTok có số: impression/clicks/*OrderAmount không bị đè (như update: data cũ).
  const recentFrom = vnDateKey(1);
  const perfRows: AdsPerfRow[] = [];
  /** Dòng của chiến dịch ngoại tệ: số nguyên tệ + tỷ giá đã dùng, ghi cùng giao dịch với số đồng. */
  const origRows: FxPerfOrig[] = [];
  let skippedNoRate = 0;
  for (const r of rows) {
    const rowId = rowIdByCampaignId.get(r.campaignId);
    if (!rowId || !r.date) continue;
    if (r.cost <= 0 && r.orders <= 0 && r.gmv <= 0) continue; // dòng 0 không mang thông tin
    const rate = rateFor(r.campaignId, r.date);
    if (rate == null) {
      skippedNoRate++;
      continue;
    }
    const foreign = isForeignCurrency(currencyOf.get(r.campaignId));
    const orders = Math.trunc(r.orders);
    const expense = foreign ? toVnd(r.cost, rate) : r.cost;
    const gmv = foreign ? toVnd(r.gmv, rate) : r.gmv;
    perfRows.push({
      adsCampaignId: rowId,
      date: dateKeyToDbDate(r.date),
      expense,
      broadOrder: orders,
      broadGmv: gmv,
      directOrder: orders,
      directGmv: gmv,
    });
    if (foreign) origRows.push({ adsCampaignId: rowId, date: r.date, expenseOrig: r.cost, gmvOrig: r.gmv, fxRate: rate });
    if (r.cost > 0 && r.date >= recentFrom) result.spentRecently = true;
  }
  if (skippedNoRate > 0) {
    console.warn(`[TikTok Ads] Gian ${channel.id}: ${skippedNoRate} dòng ngoại tệ chưa có tỷ giá, bỏ qua lượt này (không ghi sai đơn vị).`);
  }
  const perfColumns = ["expense", "broadOrder", "broadGmv", "directOrder", "directGmv"] as const;
  if (origRows.length > 0) {
    // Số đồng và số nguyên tệ phải vào cùng lúc: dòng có số đồng mà thiếu dấu nguyên tệ sẽ bị coi là "dòng cũ chưa đổi".
    result.perfDaysUpserted += await prisma.$transaction(async (tx) => {
      const n = await upsertAdsPerfBatch(perfRows, perfColumns, tx);
      await writeFxPerfOrig(origRows, tx);
      return n;
    });
  } else {
    result.perfDaysUpserted += await upsertAdsPerfBatch(perfRows, perfColumns);
  }
  // Chiến dịch ĐÃ BIẾT là ngoại tệ của gian (kể cả cái không có trong báo cáo lượt này).
  const knownForeign = [...prevCurrencyOf.values()].filter((p) => isForeignCurrency(p.currency)).map((p) => p.rowId);
  let fxAdopted = 0;
  if (!fxOn) {
    // Đang tắt gấp: các dòng vừa ghi của chiến dịch ngoại tệ là số nguyên tệ → xóa dấu để lúc bật lại được đổi.
    await clearFxPerfOrig(knownForeign, reportScope.startDate, reportScope.endDate);
  } else if (foreignCurrencies.length > 0 || knownForeign.length > 0) {
    // Dòng ghi TRƯỚC khi có quy đổi (cũ hơn cửa sổ lượt này, hoặc ghi lúc tắt gấp) → nhận lại và đổi một lần.
    fxAdopted = await recomputeTiktokFx(channel.id, { onlyPending: true }).catch((err) => {
      console.warn(`[TikTok Ads] Gian ${channel.id}: chưa đổi được dòng ngoại tệ cũ: ${(err as Error).message}`);
      return 0;
    });
  }

  // Chi phí ads cấp gian theo ngày = Σ AdsCampaignDailyPerf của gian trong DB, KHÔNG phải Σ dòng báo cáo lượt này:
  // chiến dịch khách XÓA biến khỏi MỌI tầng báo cáo của sàn (kể cả tổng tài khoản) nhưng tiền vẫn đã tiêu —
  // DB là nơi duy nhất còn giữ. Trước 20/10 lấy Σ dòng lượt này → dòng 0₫ của chiến dịch còn sống đè ngày của
  // chiến dịch đã xóa về 0 (khách 69Minh Đương: 13–18/10 mất 5,3tr, dòng tiền 3,75tr vs màn quảng cáo 9,75tr).
  // Ngày sàn có trả dòng (dù 0₫) hoặc DB có số thì ghi; ngày khác để nguyên.
  const billingChanged = await refreshPerOrderBilling([...billingCandidates].flatMap((id) => rowIdByCampaignId.get(id) ?? []));
  // Chiến dịch ngoại tệ: tổng ĐÃ cộng phí nạp khách khai (./fx.ts) — AdSpend là tiền thật rời túi.
  const perfByDay = await tiktokPerfTotalsByDay(channel.id, reportScope.startDate, reportScope.endDate);
  const dbTotals = new Map(perfByDay.map((p) => [p.date, p.total]));
  const inOrderOf = new Map(perfByDay.map((p) => [p.date, p.inOrder]));
  for (const [date, amount] of tiktokAdSpendByDay(rows, dbTotals)) {
    const inOrderAmount = inOrderOf.get(date) ?? 0;
    await prisma.adSpend.upsert({
      where: { channelId_date: { channelId: channel.id, date: dateKeyToDbDate(date) } },
      update: { amount, inOrderAmount },
      create: { channelId: channel.id, date: dateKeyToDbDate(date), amount, inOrderAmount },
    });
    result.adSpendDaysUpserted++;
  }
  // Vừa đổi kết luận về cách thu tiền → sửa luôn những ngày cũ hơn cửa sổ đồng bộ, để kỳ báo cáo cũ không lệch với kỳ mới.
  if (billingChanged) await rebuildInOrderAmount(channel.id);
  // Vừa đổi được dòng ngoại tệ cũ → tiền quảng cáo của các ngày ngoài cửa sổ lượt này cũng phải theo.
  if (fxAdopted > 0) await rebuildTiktokAdSpend(channel.id);

  await prisma.tiktokAdsStoreLink.update({
    where: { id: scope.linkId },
    data: { lastSyncedAt: new Date(), lastSyncError: "" },
  });
  return result;
}

/**
 * Xét lại cờ "thu phí theo đơn" của các chiến dịch trên TOÀN BỘ số đã lưu (per-order-billing.ts). Gọi SAU khi ghi số ngày.
 * Hầu hết gian không có chiến dịch ngân sách không giới hạn → danh sách rỗng, không chạm DB. Trả true khi có cờ đổi.
 */
export async function refreshPerOrderBilling(campaignRowIds: string[]): Promise<boolean> {
  if (campaignRowIds.length === 0) return false;
  const campaigns = await prisma.adsCampaign.findMany({
    where: { id: { in: campaignRowIds } },
    select: {
      id: true,
      budget: true,
      roasTarget: true,
      roasTargetPrev: true,
      perOrderBilling: true,
      dailyPerf: { where: { expense: { gt: 0 } }, select: { expense: true, broadOrder: true, broadGmv: true } },
    },
  });
  let changed = false;
  for (const c of campaigns) {
    const next = detectPerOrderBilling({
      budget: Number(c.budget),
      roasTarget: c.roasTarget != null ? Number(c.roasTarget) : null,
      roasTargetPrev: c.roasTargetPrev != null ? Number(c.roasTargetPrev) : null,
      days: c.dailyPerf.map((d) => ({ expense: Number(d.expense), orders: d.broadOrder, gmv: Number(d.broadGmv) })),
    });
    if (next == null || next === c.perOrderBilling) continue;
    await prisma.adsCampaign.update({ where: { id: c.id }, data: { perOrderBilling: next } });
    changed = true;
  }
  return changed;
}

/** Tính lại AdSpend.inOrderAmount MỌI ngày của gian từ số chiến dịch trong DB; `amount` không đụng. Trả số ngày đổi. */
export async function rebuildInOrderAmount(channelId: string): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "AdSpend" a SET "inOrderAmount" = s."v", "updatedAt" = now()
    FROM (
      SELECT p."date", COALESCE(SUM(p."expense") FILTER (WHERE c."perOrderBilling"), 0) AS "v"
      FROM "AdsCampaign" c
      JOIN "AdsCampaignDailyPerf" p ON p."adsCampaignId" = c."id"
      WHERE c."channelId" = ${channelId}
      GROUP BY p."date"
    ) s
    WHERE a."channelId" = ${channelId} AND a."date" = s."date" AND a."inOrderAmount" <> s."v"`;
}

export interface MaxDeliveryPrev {
  biddingMethod: string;
  maxDeliverySince: Date | null;
}

/**
 * Mốc Phân phối tối đa của một chiến dịch sau lượt đồng bộ (thuần — có test). `prev` = dòng đang lưu (null = thấy lần đầu),
 * `next` = chế độ báo cáo vừa trả, `firstNoBidDay` = ngày sớm nhất báo cáo trả NO_BID ("YYYY-MM-DD" VN).
 *   · không phải max_delivery            → since null (quay về ROI mục tiêu thì xóa mốc), không chuông.
 *   · đang max_delivery từ trước         → giữ mốc cũ; dòng cũ chưa có mốc (trước 08/11) → cận dưới = ngày NO_BID sớm nhất, không chuông.
 *   · vừa từ ROI mục tiêu chuyển sang    → mốc = bây giờ, CHUÔNG (khách vừa bấm "Chuyển sang Phân phối tối đa").
 *   · thấy lần đầu đã max_delivery       → cận dưới = ngày NO_BID sớm nhất trong báo cáo (lần nối đầu kéo 30 ngày), không chuông.
 */
export function maxDeliverySinceOf(
  prev: MaxDeliveryPrev | null,
  next: string,
  now: Date,
  firstNoBidDay: string | undefined
): { since: Date | null; switched: boolean } {
  if (next !== "max_delivery") return { since: null, switched: false };
  const lowerBound = firstNoBidDay ? vnDayStart(firstNoBidDay) : now;
  if (!prev) return { since: lowerBound, switched: false };
  if (prev.biddingMethod === "max_delivery") return { since: prev.maxDeliverySince ?? lowerBound, switched: false };
  return { since: now, switched: prev.biddingMethod === "target_roi" };
}

/** Chuông ngay khi thấy chiến dịch chuyển sang Phân phối tối đa (08/11/2026) — một bản mỗi chiến dịch, link vào trang chiến dịch. */
async function notifyMaxDeliverySwitch(channelId: string, items: { rowId: string; name: string; budget: number; prevTarget: number | null }[]): Promise<void> {
  const owner = await prisma.channel.findUnique({ where: { id: channelId }, select: { userId: true } });
  if (!owner) return;
  const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
  for (const it of items) {
    await notify(owner.userId, {
      type: NOTIFY_TYPE_TIKTOK_ADVICE,
      channelIds: [channelId],
      title: `${it.name || "Chiến dịch GMV Max"}: vừa chuyển sang Phân phối tối đa`,
      body:
        `TikTok sẽ tiêu trọn ${it.budget > 0 ? vnd(it.budget) + "/ngày" : "ngân sách"} để đẩy doanh thu — không còn ROI mục tiêu` +
        `${it.prevTarget != null ? ` (trước đó ${it.prevTarget.toLocaleString("vi-VN")})` : ""} chặn lỗ và không được bảo vệ ROI. ` +
        `TikTok khuyên chạy 3–5 ngày rồi đánh giá; Hubsell chấm lại mỗi ngày theo hòa vốn sản phẩm và báo khi lỗ. ` +
        `Nhớ hẹn ngày kết thúc — không hẹn thì TikTok không tự quay về ROI mục tiêu.`,
      link: `/ads/tiktok/campaign?id=${it.rowId}`,
    }).catch((err) => console.warn(`[TikTok Ads] Chuông Phân phối tối đa lỗi (${it.name}): ${(err as Error).message}`));
  }
}

/**
 * AdSpend cần ghi theo ngày (thuần — có test): ngày = hợp của ngày sàn trả dòng lượt này và ngày DB có số;
 * số tiền = Σ chiến dịch trong DB (dbTotals, gồm cả chiến dịch đã xóa), ngày DB chưa có thì 0. Ngày tăng dần.
 */
export function tiktokAdSpendByDay(rows: { date: string }[], dbTotals: Map<string, number>): Map<string, number> {
  const days = new Set<string>(dbTotals.keys());
  for (const r of rows) if (r.date) days.add(r.date);
  return new Map(
    [...days].sort().map((d) => {
      const v = dbTotals.get(d) ?? 0;
      return [d, Number.isFinite(v) ? v : 0];
    })
  );
}
