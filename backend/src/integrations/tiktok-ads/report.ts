// ============================================================
// TIKTOK ADS — ĐỌC BÁO CÁO GMV MAX THÀNH DÒNG SẠCH (thuần, không đụng DB)
//
// Bài học probe 17/09/2026:
//   · Tiền là chuỗi VND nguyên ("2396438"), ngày dạng "2026-09-14 00:00:00".
//   · Metric THUỘC TÍNH (tên campaign, tên SP...) chỉ xin được khi dimensions có
//     MỘT chiều ID (campaign_id + stat_time_day thì được; campaign_id +
//     item_group_id thì lỗi 40002). Tầng video buộc 3 chiều ID → không có tên.
//   · Chiều stat_time_day: tối đa 30 ngày mỗi lượt gọi.
//   · Số tiêu của video trễ tới 11 giờ; ROI gộp cả đơn tự nhiên.
// ============================================================

import { getGmvMaxReport, type GmvMaxReportRow } from "./client";
import type { GmvMaxPromotionType } from "./campaign-status";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** Probe 17/09/2026: report KHÔNG có chiều thời gian (tầng sản phẩm / video) nhận khoảng dài tới 366 ngày. */
export const GMV_MAX_MAX_RANGE_DAYS = 366;

const shiftDay = (dateKey: string, days: number): string =>
  new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Khoảng ngày hợp lệ cho report tầng sản phẩm/video, tính theo ngày của sàn (VN).
 * Ưu tiên from/to (bộ lọc thời gian chuẩn của app); thiếu hoặc sai định dạng thì
 * lùi `fallbackDays` ngày tính cả hôm nay. Kẹp: to ≤ hôm nay, from ≤ to, dài tối
 * đa GMV_MAX_MAX_RANGE_DAYS. Hàm thuần — `today` truyền vào để test được.
 */
export function clampGmvMaxRange(
  input: { from?: unknown; to?: unknown; fallbackDays: number },
  today: string
): { startDate: string; endDate: string } {
  const from = typeof input.from === "string" && DATE_KEY.test(input.from) ? input.from : "";
  const to = typeof input.to === "string" && DATE_KEY.test(input.to) ? input.to : "";
  if (!from || !to) {
    const days = Math.min(GMV_MAX_MAX_RANGE_DAYS, Math.max(1, Math.trunc(input.fallbackDays) || 1));
    return { startDate: shiftDay(today, -(days - 1)), endDate: today };
  }
  const endDate = to > today ? today : to;
  const floor = shiftDay(endDate, -(GMV_MAX_MAX_RANGE_DAYS - 1));
  const startDate = from > endDate ? endDate : from < floor ? floor : from;
  return { startDate, endDate };
}

const PAGE_SIZE = 1000;
/** Chặn vòng phân trang vô hạn nếu sàn trả total_page bất thường. */
const MAX_PAGES = 20;

const num = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

interface Scope {
  accessToken: string;
  advertiserId: string;
  storeId: string;
  /** YYYY-MM-DD, tối đa 30 ngày. */
  startDate: string;
  endDate: string;
  /**
   * Tài khoản quảng cáo NGOẠI TỆ (21/12/2026, ./fx.ts): hệ số đổi chi phí / doanh thu sàn trả sang đồng cho tầng sản phẩm /
   * video. Vắng = 1 (tiền Việt). Tầng chiến dịch × ngày KHÔNG dùng — lượt đồng bộ tự đổi theo tỷ giá từng ngày.
   */
  fx?: number;
}

/** Số tiền sàn trả (chuỗi) → đồng theo hệ số của khoảng xem. */
const money = (v: string | undefined, s: Scope): number => num(v) * (s.fx ?? 1);

async function fetchAllPages(
  s: Scope,
  q: { dimensions: string[]; metrics: string[]; filtering?: Record<string, unknown> }
): Promise<GmvMaxReportRow[]> {
  const rows: GmvMaxReportRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await getGmvMaxReport(s.accessToken, {
      advertiserId: s.advertiserId,
      storeId: s.storeId,
      startDate: s.startDate,
      endDate: s.endDate,
      ...q,
      page,
      pageSize: PAGE_SIZE,
    });
    rows.push(...r.list);
    if (!r.page_info || page >= r.page_info.total_page) break;
  }
  return rows;
}

export interface GmvMaxCampaignDay {
  campaignId: string;
  name: string;
  /** ENABLE | DISABLE */
  operationStatus: string;
  /** CUSTOM = ROI mục tiêu; NO_BID = phân phối tối đa */
  bidType: string;
  roasBid: number | null;
  budget: number;
  date: string;
  cost: number;
  orders: number;
  gmv: number;
  /** PRODUCT = Product GMV Max; LIVE = LIVE GMV Max (sync ghi adType theo đây). */
  promotionType: GmvMaxPromotionType;
  /**
   * Loại tiền của tài khoản quảng cáo — cost / gmv / budget ở trên là số NGUYÊN TỆ theo tiền này. "" = không xin (đang tắt
   * quy đổi) hoặc sàn không trả → nơi dùng coi là tiền Việt.
   */
  currency: string;
}

/**
 * Campaign GMV Max × ngày (gồm campaign tạo từ Seller Center lẫn Ads Manager) — MỘT loại mỗi lượt gọi:
 * PRODUCT (mặc định) hoặc LIVE. Sàn bắt buộc lọc `gmv_max_promotion_types`; Seller Center tab "Chiến dịch
 * GMV Max" gộp cả hai nên muốn khớp số phải gọi cả hai (sync.ts).
 */
export async function fetchGmvMaxCampaignDaily(
  s: Scope,
  promotionType: GmvMaxPromotionType = "PRODUCT",
  /** Xin thêm metric `currency` (đo 21/12/2026: sàn trả cùng bộ metric này ở cả PRODUCT lẫn LIVE, không tốn thêm lượt gọi). */
  opts: { withCurrency?: boolean } = {}
): Promise<GmvMaxCampaignDay[]> {
  const rows = await fetchAllPages(s, {
    dimensions: ["campaign_id", "stat_time_day"],
    metrics: [
      "campaign_id", "campaign_name", "operation_status", "bid_type", "roas_bid",
      "target_roi_budget", "max_delivery_budget", "cost", "orders", "gross_revenue",
      ...(opts.withCurrency ? ["currency"] : []),
    ],
    filtering: { gmv_max_promotion_types: [promotionType] },
  });
  return rows.map((r) => {
    const m = r.metrics;
    const bidType = m.bid_type ?? "";
    return {
      promotionType,
      campaignId: r.dimensions.campaign_id ?? m.campaign_id ?? "",
      name: m.campaign_name ?? "",
      operationStatus: m.operation_status ?? "",
      bidType,
      roasBid: bidType === "NO_BID" ? null : num(m.roas_bid) || null,
      budget: num(bidType === "NO_BID" ? m.max_delivery_budget : m.target_roi_budget),
      date: (r.dimensions.stat_time_day ?? "").slice(0, 10),
      cost: num(m.cost),
      orders: num(m.orders),
      gmv: num(m.gross_revenue),
      currency: (m.currency ?? "").trim().toUpperCase(),
    };
  });
}

export interface GmvMaxProductRow {
  spuId: string;
  name: string;
  cost: number;
  orders: number;
  gmv: number;
}

/** Sản phẩm (SPU) trong MỘT campaign, cộng dồn cả khoảng ngày. */
export async function fetchGmvMaxCampaignProducts(s: Scope, campaignId: string): Promise<GmvMaxProductRow[]> {
  const rows = await fetchAllPages(s, {
    dimensions: ["item_group_id"],
    metrics: ["product_name", "item_group_id", "cost", "orders", "gross_revenue"],
    filtering: { campaign_ids: [campaignId] },
  });
  return rows.map((r) => ({
    spuId: r.dimensions.item_group_id ?? "",
    name: r.metrics.product_name ?? "",
    cost: money(r.metrics.cost, s),
    orders: num(r.metrics.orders),
    gmv: money(r.metrics.gross_revenue, s),
  }));
}

export interface GmvMaxVideoRow {
  spuId: string;
  /** item_id = ID bài đăng TikTok; "-1" = thẻ sản phẩm (không phải video). */
  videoId: string;
  deliveryStatus: string;
  cost: number;
  orders: number;
  gmv: number;
  impressions: number;
  clicks: number;
  /** Tỷ lệ bấm quảng cáo (%) — ad_click_rate của sàn. */
  ctr: number;
  /** Tỷ lệ chuyển đổi sau bấm (%) — ad_conversion_rate của sàn. */
  cvr: number;
}

/** Trạng thái video còn được sàn phân phối / đang học — chỉ nhóm này mới đáng soi. */
export const GMV_MAX_LIVE_VIDEO_STATUSES = ["DELIVERING", "LEARNING", "IN_QUEUE"];
/** Video đã bị loại thủ công khỏi campaign — đưa lại được bất cứ lúc nào. */
export const GMV_MAX_EXCLUDED_STATUS = "EXCLUDED";

/**
 * Video của các SPU trong MỘT campaign, cộng dồn khoảng ngày. Một campaign thật
 * có gần 1.800 video mà chỉ vài chục cái tiêu tiền → mặc định lọc nhóm đang
 * phân phối cho nhẹ; truyền statuses=null để lấy hết.
 */
export async function fetchGmvMaxCampaignVideos(
  s: Scope,
  campaignId: string,
  spuIds: string[],
  statuses: string[] | null = GMV_MAX_LIVE_VIDEO_STATUSES
): Promise<GmvMaxVideoRow[]> {
  const out: GmvMaxVideoRow[] = [];
  // Docs: item_group_ids tối đa 100 mỗi lượt.
  for (let i = 0; i < spuIds.length; i += 100) {
    const rows = await fetchAllPages(s, {
      dimensions: ["campaign_id", "item_group_id", "item_id"],
      metrics: [
        "creative_delivery_status", "cost", "orders", "gross_revenue",
        "product_impressions", "product_clicks", "ad_click_rate", "ad_conversion_rate",
      ],
      filtering: {
        campaign_ids: [campaignId],
        item_group_ids: spuIds.slice(i, i + 100),
        ...(statuses ? { creative_delivery_statuses: statuses } : {}),
      },
    });
    for (const r of rows) {
      out.push({
        spuId: r.dimensions.item_group_id ?? "",
        videoId: r.dimensions.item_id ?? "",
        deliveryStatus: r.metrics.creative_delivery_status ?? "",
        cost: money(r.metrics.cost, s),
        orders: num(r.metrics.orders),
        gmv: money(r.metrics.gross_revenue, s),
        impressions: num(r.metrics.product_impressions),
        clicks: num(r.metrics.product_clicks),
        // Probe 17/09: sàn trả SẴN phần trăm dạng số trần ("1.92" = 1,92% — khớp 279 bấm / 14.518 lượt xem).
        ctr: num(r.metrics.ad_click_rate),
        cvr: num(r.metrics.ad_conversion_rate),
      });
    }
  }
  return out;
}

/** Trần khoảng ngày của sàn khi báo cáo có chiều stat_time_day. */
export const GMV_MAX_DAILY_MAX_RANGE_DAYS = 30;

export interface GmvMaxVideoDayRow {
  spuId: string;
  videoId: string;
  /** "YYYY-MM-DD" */
  date: string;
  deliveryStatus: string;
  cost: number;
  orders: number;
  gmv: number;
}

/**
 * Video × NGÀY của một campaign (probe 18/09: tầng video NHẬN thêm chiều stat_time_day —
 * TC054 7 ngày = 225 dòng, 1 trang). Khoảng ngày ≤ 30 (người gọi tự kẹp). Dùng cho bảng
 * đối chiếu diễn tập: số của từng video kể từ ngày máy định loại.
 */
export async function fetchGmvMaxCampaignVideoDays(
  s: Scope,
  campaignId: string,
  spuIds: string[],
  statuses: string[] | null = GMV_MAX_LIVE_VIDEO_STATUSES
): Promise<GmvMaxVideoDayRow[]> {
  const out: GmvMaxVideoDayRow[] = [];
  for (let i = 0; i < spuIds.length; i += 100) {
    const rows = await fetchAllPages(s, {
      dimensions: ["campaign_id", "item_group_id", "item_id", "stat_time_day"],
      metrics: ["creative_delivery_status", "cost", "orders", "gross_revenue"],
      filtering: {
        campaign_ids: [campaignId],
        item_group_ids: spuIds.slice(i, i + 100),
        ...(statuses ? { creative_delivery_statuses: statuses } : {}),
      },
    });
    for (const r of rows) {
      out.push({
        spuId: r.dimensions.item_group_id ?? "",
        videoId: r.dimensions.item_id ?? "",
        date: (r.dimensions.stat_time_day ?? "").slice(0, 10),
        deliveryStatus: r.metrics.creative_delivery_status ?? "",
        cost: money(r.metrics.cost, s),
        orders: num(r.metrics.orders),
        gmv: money(r.metrics.gross_revenue, s),
      });
    }
  }
  return out;
}

/**
 * Trạng thái video Hubsell KHÔNG đưa vào bảng soi (probe 18/09 TC054: 1.586/1.780 video nhưng chỉ 0,5% tiền — không có
 * gì để loại). `NOT_DELIVERYING` là chính tả THẬT của sàn. Chỉ đếm để chủ shop thấy đủ bức tranh.
 */
export const GMV_MAX_OUTSIDE_VIDEO_STATUSES = ["NOT_DELIVERYING", "AUTHORIZATION_NEEDED", "NOT_ACTIVE", "UNAVAILABLE", "REJECTED"];

export interface GmvMaxVideoStatusCount {
  status: string;
  videos: number;
  cost: number;
}

/** Gom dòng video thành số đếm theo trạng thái (bỏ thẻ sản phẩm item_id -1), giữ thứ tự của `order`. Thuần. */
export function tallyVideoStatuses(rows: { videoId: string; deliveryStatus: string; cost: number }[], order: string[]): GmvMaxVideoStatusCount[] {
  const by = new Map<string, GmvMaxVideoStatusCount>();
  for (const r of rows) {
    if (!r.videoId || r.videoId === "-1") continue;
    const cur = by.get(r.deliveryStatus) ?? { status: r.deliveryStatus, videos: 0, cost: 0 };
    cur.videos++;
    cur.cost += r.cost;
    by.set(r.deliveryStatus, cur);
  }
  const rank = (st: string) => (order.indexOf(st) === -1 ? order.length : order.indexOf(st));
  return [...by.values()].sort((a, b) => rank(a.status) - rank(b.status) || b.videos - a.videos);
}
