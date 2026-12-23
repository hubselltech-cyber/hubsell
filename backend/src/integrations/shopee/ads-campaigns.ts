// ============================================================
// SHOPEE — ĐỒNG BỘ CHIẾN DỊCH QUẢNG CÁO + HIỆU SUẤT NGÀY (Ads API, READ-ONLY)
//
// Trục dữ liệu của Trợ lý quảng cáo Shopee (GĐ1):
//   1. get_product_level_campaign_id_list  → toàn bộ campaign_id (phân trang)
//   2. get_product_level_campaign_setting_info (lô ≤100, info_type 1+3)
//      → tên/trạng thái/ngân sách/ROAS target/item_id_list → upsert AdsCampaign
//   3. get_product_campaign_daily_performance (lô ≤100, cửa sổ daysBack)
//      → upsert AdsCampaignDailyPerf theo (campaign, ngày)
//
// 12/09/2026 — tách 3 bước thành hàm dùng lại cho XUNG (ads-pulse.ts: bước
// 1+2 mỗi 30' cho campaign còn sống + bước 3 chỉ ngày hôm nay) và cho tầng
// LỊCH SỬ (syncShopeeAdsPerfWindow: chỉ bước 3 cửa sổ 7 ngày). Hàm cũ
// syncShopeeAdsCampaigns = trọn 3 bước (lần đầu / backfill 30 ngày / nút cũ).
//
// Idempotent toàn tuyến: sàn sửa số trong ngày thì chạy lặp ghi đè. KHÔNG có
// bất kỳ lệnh ghi nào lên sàn. Lỗi permission ném lên caller (try-catch riêng
// trong worker — không được chặn các luồng sync khác, cùng luật với ads-spend).
// ============================================================

import { Prisma, type Channel } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import {
  getAdsCampaignDailyPerformance,
  getAdsCampaignIdList,
  getAdsCampaignSettingInfo,
  type ShopeeAdsCampaignPerfData,
  type ShopeeAdsCampaignPerfEntry,
  type ShopeeAdsCampaignRef,
} from "./client";
import { resolveShopeeAdsAccess, type ShopeeAdsAccess } from "../hubsell-ads";
import { isApiBudgetError } from "../../services/api-budget";
import { fromShopeeDate } from "./ads-spend";
import { ADS_PERF_METRICS, upsertAdsPerfBatch, type AdsPerfRow } from "../ads-perf-batch";
import { shopeeDateParam, vnDayWindow } from "../../lib/ads-dates";
import { ADS_CADENCE } from "../../config/ads-cadence";
import { reconcileHubsellPauseFlags, recordMarketplaceStatusChange } from "./ads-pause-flag";

export interface SyncShopeeAdsCampaignsOptions {
  /** Lấy hiệu suất N ngày gần nhất. Mặc định 30. */
  daysBack?: number;
}

export interface SyncShopeeAdsCampaignsResult {
  campaignsFound: number; // số campaign sàn trả về
  campaignsUpserted: number; // số campaign ghi được vào DB
  perfDaysUpserted: number; // tổng số dòng (campaign, ngày) hiệu suất đã ghi
  /** Số lô hiệu suất KHÔNG lấy được số (xem ShopeePerfUpsertResult) — > 0 nghĩa là lượt nạp chưa đủ. */
  perfFailedBatches: number;
}

/** Chia mảng thành lô ≤size — giới hạn 100 id/lượt của setting_info + perf. */
export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Bóc campaign_list từ response hiệu suất — docs mô tả cả dạng object lẫn mảng bọc shop. */
export function unwrapPerfCampaignList(
  raw:
    | Array<{ campaign_list?: ShopeeAdsCampaignPerfEntry[] }>
    | { campaign_list?: ShopeeAdsCampaignPerfEntry[] }
    | undefined
): ShopeeAdsCampaignPerfEntry[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.flatMap((s) => s.campaign_list ?? []);
  return raw.campaign_list ?? [];
}

/** Trần an toàn: shop bất thường trả mãi has_next_page → dừng ở 5.000 campaign. */
const MAX_CAMPAIGNS = 5000;

/**
 * CHIẾN DỊCH NHÓM NHIỀU SẢN PHẨM (Seller Center `manual-mpd`, docs ADS-SHOPEE-KHAI-THAC-API mục 15.7, soi
 * thật ANO 19/10/2026): `get_product_level_campaign_id_list` KHÔNG liệt kê, `setting_info` từ chối
 * (error_param "auto & manual product ad types only"), nhưng `get_product_campaign_daily_performance`
 * TRẢ ĐƯỢC theo id. → Chủ shop nhập id một lần, Hubsell lưu `adType = "group"` và chỉ kéo số theo ngày;
 * không có ngân sách / ROAS mục tiêu / trạng thái / item list (sàn không cho đọc), không lệnh ghi.
 */
export const ADS_AD_TYPE_GROUP = "group";

/**
 * Chia id thành các lô gọi perf: id thường gom ≤100/lô như cũ; MỖI id nhóm một lô riêng — sàn từ chối
 * CẢ LÔ khi có một id không hợp lệ (probe 19/10: "has invalid product ads campaign ids"), nên chiến dịch
 * Nhóm bị xóa trên sàn không được kéo theo số của mọi campaign khác.
 */
export function splitPerfBatches(ids: string[], groupIds: ReadonlySet<string>): Array<{ ids: string[]; group: boolean }> {
  const normal = ids.filter((id) => !groupIds.has(id));
  const out: Array<{ ids: string[]; group: boolean }> = chunk(normal, 100).map((b) => ({ ids: b, group: false }));
  for (const id of ids) if (groupIds.has(id)) out.push({ ids: [id], group: true });
  return out;
}

// ---------- Bước 1: toàn bộ campaign_id (1 call / 100 campaign) ----------

export async function fetchShopeeCampaignRefs(
  access: ShopeeAdsAccess
): Promise<Map<string, string>> {
  const { accessToken, shopId, cfg } = access;
  const idToAdType = new Map<string, string>();
  const PAGE = 100;
  let count = 0;
  for (let offset = 0; ; offset += PAGE) {
    const page = await getAdsCampaignIdList(
      { accessToken, shopId, adType: "all", offset, limit: PAGE },
      cfg
    );
    const list: ShopeeAdsCampaignRef[] = page.response?.campaign_list ?? [];
    for (const r of list) {
      if (r.campaign_id != null) idToAdType.set(String(r.campaign_id), r.ad_type ?? "");
    }
    count += list.length;
    if (!page.response?.has_next_page || list.length === 0) break;
    if (count >= MAX_CAMPAIGNS) break;
  }
  return idToAdType;
}

// ---------- Bước 2: cấu hình theo lô → upsert AdsCampaign (1 call / 100) ----------

/** Trả map campaign_id sàn → id dòng DB của các campaign upsert được. */
export async function upsertShopeeCampaignSettings(
  channel: Channel,
  access: ShopeeAdsAccess,
  idToAdType: Map<string, string>,
  ids: string[] = [...idToAdType.keys()]
): Promise<Map<string, string>> {
  const { accessToken, shopId, cfg } = access;
  const rowIdByCampaignId = new Map<string, string>();
  // Trạng thái TRƯỚC khi đồng bộ — để ghi sổ "Tắt/Bật trên sàn" (thao tác ngoài Hubsell).
  const prevRows = await prisma.adsCampaign.findMany({
    where: { channelId: channel.id, campaignId: { in: ids } },
    select: { campaignId: true, status: true, hubsellPausedAt: true, roasTarget: true },
  });
  const prevByCampaignId = new Map(prevRows.map((r) => [r.campaignId, r] as const));
  for (const batch of chunk(ids, 100)) {
    const setting = await getAdsCampaignSettingInfo(
      {
        accessToken,
        shopId,
        campaignIds: batch,
        // 1 = common info, 2 = manual bidding (từ khóa đã chọn + vị trí Khám phá — đợt C 24/09,
        // cùng call nên 0 call thêm), 3 = auto bidding (roas_target)
        infoTypeList: "1,2,3",
      },
      cfg
    );
    for (const entry of setting.response?.campaign_list ?? []) {
      if (entry.campaign_id == null) continue;
      const campaignId = String(entry.campaign_id);
      const common = entry.common_info;
      const startTime = common?.campaign_duration?.start_time;
      const endTime = common?.campaign_duration?.end_time;
      const roas = entry.auto_bidding_info?.roas_target;
      // Đợt C: giữ nguyên văn khối manual_bidding_info (JSON) — chỉ campaign thủ công có; trống → null.
      const mb = entry.manual_bidding_info;
      const manualBidding =
        mb && ((mb.selected_keywords?.length ?? 0) > 0 || (mb.discovery_ads_locations?.length ?? 0) > 0)
          ? (mb as Prisma.InputJsonValue)
          : Prisma.JsonNull;
      const data = {
        manualBidding,
        adType: common?.ad_type ?? idToAdType.get(campaignId) ?? "",
        name: common?.ad_name ?? "",
        status: common?.campaign_status ?? "",
        placement: common?.campaign_placement ?? "",
        biddingMethod: common?.bidding_method ?? "",
        budget: Number(common?.campaign_budget ?? 0) || 0,
        roasTarget: roas != null && roas > 0 ? roas : null,
        startTime: startTime ? new Date(startTime * 1000) : null,
        endTime: endTime ? new Date(endTime * 1000) : null,
        itemIds: (common?.item_id_list ?? []).join(","),
      };
      const prev = prevByCampaignId.get(campaignId);
      // Mục tiêu ROAS trên sàn khác số đang lưu = có người vừa đổi (Seller Center hoặc
      // Hubsell) → ghi mốc để gợi ý hạ mục tiêu khóa 48 giờ. Campaign mới thấy lần đầu
      // thì không tính là "đổi".
      const prevTarget = prev?.roasTarget != null ? Number(prev.roasTarget) : null;
      const targetChanged = prev != null && prevTarget !== data.roasTarget;
      const row = await prisma.adsCampaign.upsert({
        where: {
          channelId_campaignId: { channelId: channel.id, campaignId },
        },
        update: targetChanged ? { ...data, roasTargetChangedAt: new Date(), roasTargetPrev: prevTarget } : data,
        create: { channelId: channel.id, campaignId, ...data },
      });
      rowIdByCampaignId.set(campaignId, row.id);
      await recordMarketplaceStatusChange({
        channelId: channel.id,
        rowId: row.id,
        prevStatus: prev?.status,
        nextStatus: data.status,
        hubsellPaused: prev?.hubsellPausedAt != null,
      });
    }
  }
  // Campaign Hubsell đã dừng mà sàn báo đang chạy = người bật lại → xóa cờ,
  // ván mới (máy trạng thái 14/09, ads-pause-flag.ts).
  await reconcileHubsellPauseFlags(channel.id);
  return rowIdByCampaignId;
}

// ---------- Mã sàn từ chối trong lô hiệu suất (23/12/2026, docs/ADS-NHIP-CANH-BAO.md mục 16) ----------
//
// Shopee từ chối CẢ LÔ ≤ 100 mã khi lẫn một mã nó không nhận ("has invalid product ads campaign ids- …": chiến dịch
// đã kết thúc rồi bị xóa, chiến dịch tự động đời cũ). Trước 23/12 lỗi ấy ném thẳng lên: số của mọi chiến dịch cùng
// lô mất, các lô sau không chạy, và lặp lại ở MỌI lượt (đo prod: 8 gian / 21 giờ, có gian hỏng cả tháng).
// Nay: sàn nêu mã nào → ghi dấu AdsCampaign.perfRejectedAt cho đúng mã ấy, gọi lại phần còn lại; các lượt sau bỏ
// sẵn mã có dấu nên KHÔNG tốn lệnh hỏng mỗi lượt (planPerfCampaigns). Lỗi tham số của một lô không chặn lô khác;
// lỗi quyền / mạng / quá nhịp vẫn ném lên vì lệnh kế cũng sẽ dính.

/** Sau lệnh đầu, một lô được gọi lại tối đa chừng này lần — mỗi lần phải bỏ được ít nhất một mã sàn vừa nêu. */
export const PERF_REJECT_MAX_RETRIES = 2;

/**
 * Mã chiến dịch sàn nêu trong câu lỗi "… has invalid product ads campaign ids- 33726429;" (nhiều mã cách nhau dấu
 * phẩy). Chỉ nhận mã CÓ TRONG lô vừa gửi — một con số lạ trong câu lỗi không được làm loại nhầm mã khác. Hàm thuần.
 */
export function rejectedPerfCampaignIds(message: string, sent: readonly string[]): string[] {
  const m = /invalid product ads campaign ids?\s*-?\s*([\d\s,]+)/i.exec(message);
  if (!m) return [];
  const named = new Set(m[1].split(/[\s,]+/).filter(Boolean));
  return sent.filter((id) => named.has(id));
}

/** Lỗi THAM SỐ của riêng lệnh vừa gửi — khác lỗi quyền / mạng / quá nhịp là những lỗi lệnh kế cũng dính. Hàm thuần. */
export function isShopeeParamError(message: string): boolean {
  return /error_param/i.test(message);
}

/** Dấu perfRejectedAt: còn hiệu lực ("skip"), đã tới hạn hỏi lại ("recheck"), hay không có dấu ("ok"). Hàm thuần. */
export function perfRejectState(rejectedAt: Date | null | undefined, now: number): "ok" | "skip" | "recheck" {
  if (!rejectedAt) return "ok";
  return now - rejectedAt.getTime() < ADS_CADENCE.PERF_REJECT_RECHECK_DAYS * 86_400_000 ? "skip" : "recheck";
}

/**
 * Lọc mã TRƯỚC khi hỏi hiệu suất: bỏ mã sàn vừa từ chối (dấu còn hiệu lực); mã tới hạn hỏi lại được giữ và ghi vào
 * `recheckIds` để lượt gọi gỡ dấu khi sàn nhận. Mã không có trong `rejectedAtByCampaignId` = không có dấu.
 * Hàm thuần, không chạm DB — nơi gọi đã đọc sẵn dòng chiến dịch thì đọc kèm perfRejectedAt, không thêm câu truy vấn.
 */
export function planPerfCampaigns(
  rowIdByCampaignId: ReadonlyMap<string, string>,
  rejectedAtByCampaignId: ReadonlyMap<string, Date | null | undefined>,
  now: number = Date.now()
): { ids: Map<string, string>; recheckIds: Set<string>; skipped: number } {
  const ids = new Map<string, string>();
  const recheckIds = new Set<string>();
  let skipped = 0;
  for (const [campaignId, rowId] of rowIdByCampaignId) {
    const state = perfRejectState(rejectedAtByCampaignId.get(campaignId), now);
    if (state === "skip") {
      skipped++;
      continue;
    }
    if (state === "recheck") recheckIds.add(campaignId);
    ids.set(campaignId, rowId);
  }
  return { ids, recheckIds, skipped };
}

/** Kết quả một lượt ghi hiệu suất. */
export interface ShopeePerfUpsertResult {
  /** Số dòng (chiến dịch, ngày) đã ghi. */
  upserted: number;
  /** Mã sàn từ chối ở lượt này — đã ghi dấu perfRejectedAt và bỏ khỏi lô. */
  rejectedIds: string[];
  /** Số lô KHÔNG lấy được số (lỗi tham số không tách được mã, hoặc hết lượt gọi lại). Các lô khác vẫn chạy. */
  failedBatches: number;
}

type PerfWindow = { startKey: string; endKey: string };

/**
 * Hỏi hiệu suất MỘT lô thường. Sàn nêu mã không hợp lệ → ghi dấu, bỏ mã ấy, gọi lại phần còn lại (tối đa
 * PERF_REJECT_MAX_RETRIES lần). Trả null khi lô không còn mã nào hoặc không lấy được số (đã cộng failedBatches).
 */
async function fetchPerfBatch(
  access: ShopeeAdsAccess,
  ids: string[],
  window: PerfWindow,
  rowIdByCampaignId: ReadonlyMap<string, string>,
  result: ShopeePerfUpsertResult
): Promise<{ perf: ShopeeAdsCampaignPerfData; ids: string[] } | null> {
  const { accessToken, shopId, cfg } = access;
  let rest = ids;
  for (let attempt = 0; rest.length > 0; attempt++) {
    try {
      const perf = await getAdsCampaignDailyPerformance(
        {
          accessToken,
          shopId,
          campaignIds: rest,
          startDate: shopeeDateParam(window.startKey),
          endDate: shopeeDateParam(window.endKey),
        },
        cfg
      );
      return { perf, ids: rest };
    } catch (err) {
      // Lỗi ngân sách / 429 ném lên để làn Ads lùi đúng luật — không gọi tiếp lệnh nào.
      if (isApiBudgetError(err)) throw err;
      const message = (err as Error).message;
      const bad = rejectedPerfCampaignIds(message, rest);
      if (bad.length === 0) {
        // Không phải lỗi tham số (quyền, mạng, sàn sập) → lô kế cũng dính: dừng như cũ, không đốt thêm lệnh.
        if (!isShopeeParamError(message)) throw err;
        result.failedBatches++;
        console.warn(
          `[Ads] Shopee gian ${shopId}: sàn từ chối một lô hiệu suất ${rest.length} chiến dịch mà không nêu mã hỏng, bỏ lô này, các lô khác vẫn chạy: ${message.slice(0, 200)}`
        );
        return null;
      }
      const rowIds = bad.map((id) => rowIdByCampaignId.get(id)).filter((v): v is string => v != null);
      await prisma.adsCampaign.updateMany({ where: { id: { in: rowIds } }, data: { perfRejectedAt: new Date() } });
      result.rejectedIds.push(...bad);
      const drop = new Set(bad);
      rest = rest.filter((id) => !drop.has(id));
      console.warn(
        `[Ads] Shopee gian ${shopId}: sàn từ chối đọc số ${bad.length} chiến dịch (${bad.slice(0, 10).join(", ")}${bad.length > 10 ? ", …" : ""}), bỏ khỏi lô, hỏi lại sau ${ADS_CADENCE.PERF_REJECT_RECHECK_DAYS} ngày`
      );
      if (rest.length > 0 && attempt >= PERF_REJECT_MAX_RETRIES) {
        result.failedBatches++;
        console.warn(`[Ads] Shopee gian ${shopId}: lô hiệu suất vẫn bị từ chối sau ${attempt + 1} lệnh, dừng lô này, lượt sau thử lại`);
        return null;
      }
    }
  }
  return null;
}

/** Hỏi hiệu suất MỘT chiến dịch Nhóm (mỗi id một lô). Sàn từ chối id (đã xóa trên Seller Center) → đóng dòng, trả null. */
async function fetchGroupPerf(
  access: ShopeeAdsAccess,
  campaignId: string,
  window: PerfWindow,
  rowIdByCampaignId: ReadonlyMap<string, string>
): Promise<ShopeeAdsCampaignPerfData | null> {
  const { accessToken, shopId, cfg } = access;
  try {
    return await getAdsCampaignDailyPerformance(
      {
        accessToken,
        shopId,
        campaignIds: [campaignId],
        startDate: shopeeDateParam(window.startKey),
        endDate: shopeeDateParam(window.endKey),
      },
      cfg
    );
  } catch (err) {
    // Lỗi ngân sách/429 vẫn ném lên để làn Ads lùi đúng luật.
    if (!isApiBudgetError(err) && /error_param|invalid/i.test((err as Error).message)) {
      const rowId = rowIdByCampaignId.get(campaignId);
      if (rowId) {
        await prisma.adsCampaign.update({ where: { id: rowId }, data: { status: "closed" } });
        console.warn(`[Ads] Chiến dịch Nhóm ${campaignId} bị sàn từ chối → đóng dòng:`, (err as Error).message);
      }
      return null;
    }
    throw err;
  }
}

// ---------- Bước 3: hiệu suất theo ngày → upsert AdsCampaignDailyPerf (1 call / 100, ghi theo lô) ----------

/**
 * `window`: khoảng NGÀY SÀN "YYYY-MM-DD" (giờ VN) — lấy từ vnDayWindow, không tự tính bằng giờ máy chủ.
 * `rowIdByCampaignId` nên đi qua planPerfCampaigns trước (bỏ mã sàn vừa từ chối); `recheckIds` = mã tới hạn hỏi lại.
 */
export async function upsertShopeeCampaignPerf(
  access: ShopeeAdsAccess,
  rowIdByCampaignId: ReadonlyMap<string, string>,
  window: PerfWindow,
  opts: { groupIds?: ReadonlySet<string>; recheckIds?: ReadonlySet<string> } = {}
): Promise<ShopeePerfUpsertResult> {
  const result: ShopeePerfUpsertResult = { upserted: 0, rejectedIds: [], failedBatches: 0 };
  const groupIds = opts.groupIds ?? new Set<string>();
  for (const batch of splitPerfBatches([...rowIdByCampaignId.keys()], groupIds)) {
    let perf: ShopeeAdsCampaignPerfData;
    if (batch.group) {
      const got = await fetchGroupPerf(access, batch.ids[0], window, rowIdByCampaignId);
      if (!got) continue;
      perf = got;
    } else {
      const got = await fetchPerfBatch(access, batch.ids, window, rowIdByCampaignId, result);
      if (!got) continue;
      perf = got.perf;
      // Mã tới hạn hỏi lại mà sàn vừa nhận → gỡ dấu (chỉ chạm DB khi lô có mã như vậy).
      const healed = got.ids
        .filter((id) => opts.recheckIds?.has(id))
        .map((id) => rowIdByCampaignId.get(id))
        .filter((v): v is string => v != null);
      if (healed.length > 0) {
        await prisma.adsCampaign.updateMany({ where: { id: { in: healed } }, data: { perfRejectedAt: null } });
      }
    }
    // Gom cả lô sàn trả rồi ghi MỘT câu (ads-perf-batch) — trước đây mỗi (chiến
    // dịch, ngày) một upsert: 100 chiến dịch × 30 ngày = 3.000 lượt đi-về DB.
    const perfRows: AdsPerfRow[] = [];
    for (const entry of unwrapPerfCampaignList(perf.response)) {
      if (entry.campaign_id == null) continue;
      const rowId = rowIdByCampaignId.get(String(entry.campaign_id));
      if (!rowId) continue;
      for (const point of entry.metrics_list ?? []) {
        const date = point.date ? fromShopeeDate(point.date) : null;
        if (!date) continue;
        const data = {
          impression: Math.trunc(Number(point.impression ?? 0)) || 0,
          clicks: Math.trunc(Number(point.clicks ?? 0)) || 0,
          expense: Number(point.expense ?? 0) || 0,
          broadOrder: Math.trunc(Number(point.broad_order ?? 0)) || 0,
          broadGmv: Number(point.broad_gmv ?? 0) || 0,
          directOrder: Math.trunc(Number(point.direct_order ?? 0)) || 0,
          directGmv: Number(point.direct_gmv ?? 0) || 0,
          // 15.11: số SP đã bán — cùng call, 0 lệnh thêm; bảng Hubsell khớp hai số với Seller Center.
          broadOrderAmount: Math.trunc(Number(point.broad_order_amount ?? 0)) || 0,
          directOrderAmount: Math.trunc(Number(point.direct_order_amount ?? 0)) || 0,
        };
        perfRows.push({ adsCampaignId: rowId, date, ...data });
      }
    }
    result.upserted += await upsertAdsPerfBatch(perfRows, ADS_PERF_METRICS);
  }
  return result;
}

// ---------- Trọn 3 bước (lần đầu / backfill / nút cũ) ----------

export async function syncShopeeAdsCampaigns(
  channel: Channel,
  opts: SyncShopeeAdsCampaignsOptions = {}
): Promise<SyncShopeeAdsCampaignsResult> {
  // Quyền Ads API đi qua điểm chốt Hubsell Ads (app Ads riêng; fallback app
  // chính khi chưa cấu hình) — cfg quyết định partner nào ký chữ ký.
  const access = await resolveShopeeAdsAccess(channel);
  const daysBack = opts.daysBack ?? 30;

  const idToAdType = await fetchShopeeCampaignRefs(access);
  const result: SyncShopeeAdsCampaignsResult = {
    campaignsFound: idToAdType.size,
    campaignsUpserted: 0,
    perfDaysUpserted: 0,
    perfFailedBatches: 0,
  };
  if (idToAdType.size === 0) return result;

  const rowIdByCampaignId = await upsertShopeeCampaignSettings(channel, access, idToAdType);
  result.campaignsUpserted = rowIdByCampaignId.size;

  // Lượt nạp trọn chạy hiếm (lần đầu / nối lại) → một câu đọc riêng các dòng đang mang dấu "sàn từ chối".
  const marked = await prisma.adsCampaign.findMany({
    where: { channelId: channel.id, perfRejectedAt: { not: null } },
    select: { campaignId: true, perfRejectedAt: true },
  });
  const plan = planPerfCampaigns(rowIdByCampaignId, new Map(marked.map((r) => [r.campaignId, r.perfRejectedAt] as const)));
  const perf = await upsertShopeeCampaignPerf(access, plan.ids, vnDayWindow(daysBack), { recheckIds: plan.recheckIds });
  result.perfDaysUpserted = perf.upserted;
  result.perfFailedBatches = perf.failedBatches;
  return result;
}

// ---------- Tầng LỊCH SỬ: chỉ bước 3 cho campaign đã có trong DB ----------

/**
 * Kéo lại hiệu suất `daysBack` ngày của các campaign đã biết (sàn chỉnh số
 * muộn: đơn hủy sau click...). Không gọi id list / setting — xung đã lo phần
 * "hiện tại". 1 call / 100 campaign.
 */
export async function syncShopeeAdsPerfWindow(
  channel: Channel,
  daysBack: number
): Promise<{ campaigns: number; perfDaysUpserted: number; perfFailedBatches: number }> {
  const rows = await prisma.adsCampaign.findMany({
    where: { channelId: channel.id, status: { notIn: ["deleted", "closed"] } },
    select: { id: true, campaignId: true, adType: true, perfRejectedAt: true },
  });
  if (rows.length === 0) return { campaigns: 0, perfDaysUpserted: 0, perfFailedBatches: 0 };
  const access = await resolveShopeeAdsAccess(channel);
  // Bỏ sẵn mã sàn vừa từ chối (mục 16) — không thì một mã hỏng làm mất số 30 ngày của cả lô ở MỌI lượt.
  const plan = planPerfCampaigns(
    new Map(rows.map((r) => [r.campaignId, r.id] as const)),
    new Map(rows.map((r) => [r.campaignId, r.perfRejectedAt] as const))
  );
  const groupIds = new Set(rows.filter((r) => r.adType === ADS_AD_TYPE_GROUP).map((r) => r.campaignId));
  const perf = await upsertShopeeCampaignPerf(access, plan.ids, vnDayWindow(daysBack), { groupIds, recheckIds: plan.recheckIds });
  return { campaigns: rows.length, perfDaysUpserted: perf.upserted, perfFailedBatches: perf.failedBatches };
}
