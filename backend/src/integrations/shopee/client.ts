// ============================================================
// SHOPEE OPEN PLATFORM API CLIENT (v2)
//
// Gói phần "khó" của tích hợp Shopee vào một chỗ:
//   1) Ký request (HMAC-SHA256) — Shopee có 2 kiểu ký:
//        · Public API : base = partner_id + path + timestamp
//        · Shop API   : base = partner_id + path + timestamp + access_token + shop_id
//   2) Dựng URL uỷ quyền (auth_partner).
//   3) Đổi code → access_token/refresh_token, và làm mới token.
//   4) Lấy thông tin gian hàng (get_shop_info).
// ============================================================

import crypto from "crypto";
import { budgetErrorFromDefer, withApiBudget } from "../../services/api-budget";
import { callMarketplace, isGatewayDefer } from "../../services/marketplace-gateway";
import { ADS_CADENCE } from "../../config/ads-cadence";
import { assertShopeeChatAllowed, withShopeeChatGate } from "./chat-gate";
import {
  getShopeeConfig,
  SHOPEE_AUTH_URLS,
  SHOPEE_PATHS,
  type ShopeeConfig,
} from "./config";
import { platformFetch } from "../../lib/platform-http";
import { normalizeVariantName } from "../../marketplace/sku-key";

// ---------- Ký request ----------

/** Chữ ký cho PUBLIC API: HMAC-SHA256(partner_key, partner_id + path + timestamp). */
export function signPublic(
  partnerKey: string,
  partnerId: string,
  path: string,
  timestamp: number
): string {
  const base = `${partnerId}${path}${timestamp}`;
  return crypto.createHmac("sha256", partnerKey).update(base).digest("hex");
}

/** Chữ ký cho SHOP API: base public + access_token + shop_id. */
export function signShop(
  partnerKey: string,
  partnerId: string,
  path: string,
  timestamp: number,
  accessToken: string,
  shopId: string
): string {
  const base = `${partnerId}${path}${timestamp}${accessToken}${shopId}`;
  return crypto.createHmac("sha256", partnerKey).update(base).digest("hex");
}

// ---------- URL uỷ quyền ----------

/**
 * Dựng URL trang uỷ quyền Shopee theo luồng MỚI (developer-guide/20): URL cố
 * định + auth_type=seller, KHÔNG ký sign/timestamp → link không hết hạn 5 phút.
 * `state` đi qua tham số chuẩn, Shopee trả nguyên vẹn về `redirect_uri` kèm
 * `code` + `shop_id` (hoặc `main_account_id` nếu seller đăng nhập main account).
 * Domain của `redirect_uri` phải khớp Live Redirect URL Domain khai trên Console.
 */
export function buildAuthorizeUrl(
  redirectUri: string,
  state: string,
  cfg: ShopeeConfig = getShopeeConfig()
): string {
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    auth_type: "seller",
    redirect_uri: redirectUri,
    response_type: "code",
    state,
  }).toString();
  return `${SHOPEE_AUTH_URLS[cfg.env]}?${qs}`;
}

/**
 * Dựng URL trang uỷ quyền theo LUỒNG CŨ (auth_partner, ký sign như public API).
 * Announcement 902 xác nhận luồng này vẫn hợp lệ — dùng làm mặc định vì trang
 * /auth mới đá seller sang cổng developer (bug sàn, ticket 11/08 chưa hồi âm).
 *
 * Khác luồng mới: KHÔNG có tham số `state` chuẩn, nên `state` được nhét thẳng
 * vào query của `redirect` — Shopee chỉ kiểm DOMAIN của redirect và khi xong
 * sẽ append `code` + `shop_id` vào chính URL đó, callback đọc state như cũ.
 * Link mang timestamp + sign nên HẾT HẠN ~5 PHÚT — FE phải xin link mới mỗi
 * lần bấm Kết nối (đang đúng như vậy: GET /shopee/auth-url lúc click).
 */
export function buildLegacyAuthorizeUrl(
  redirectUri: string,
  state: string,
  cfg: ShopeeConfig = getShopeeConfig()
): string {
  const path = SHOPEE_PATHS.authPartner;
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signPublic(cfg.partnerKey, cfg.partnerId, path, timestamp);
  const sep = redirectUri.includes("?") ? "&" : "?";
  const redirect = `${redirectUri}${sep}state=${encodeURIComponent(state)}`;
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    sign,
    redirect,
  }).toString();
  return `${cfg.apiBase}${path}?${qs}`;
}

// ---------- Kiểu dữ liệu Shopee trả về ----------

/** Bao ngoài chuẩn của Shopee: `error` rỗng ("") là thành công. */
export interface ShopeeEnvelope {
  error?: string;
  message?: string;
  request_id?: string;
  warning?: string;
}

export interface ShopeeTokenData extends ShopeeEnvelope {
  access_token?: string;
  refresh_token?: string;
  /** Thời hạn access_token tính bằng GIÂY kể từ hiện tại (thường 14400 = 4h). */
  expire_in?: number;
}

export interface ShopeeShopInfo extends ShopeeEnvelope {
  shop_name?: string;
  region?: string;
  status?: string;
  /** Thời điểm shop ủy quyền cho app (giây Unix). */
  auth_time?: number;
  /** Thời điểm quyền của shop với app HẾT HẠN (giây Unix) — do chủ shop đặt lúc ủy quyền. */
  expire_time?: number;
}

/**
 * Ngày hết hạn ủy quyền từ get_shop_info. null khi Shopee không trả trường này hoặc
 * trả giá trị không dùng được — nơi gọi khi đó coi là "chưa biết", không đoán.
 */
export function shopAuthExpireAt(info: Pick<ShopeeShopInfo, "expire_time">): Date | null {
  const sec = Number(info.expire_time);
  return Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000) : null;
}

/**
 * Lý do TỪNG DÒNG khi sàn báo lỗi ở lớp ngoài mà để chi tiết trong response.failure_list (update_stock:
 * "Update stock failed, please check failure_list for detailed reason"). Trước 23/12/2026 lớp ngoài ném
 * ngay nên lý do thật (vd "stock less than reserved stock" khi sàn đang giữ tồn cho Flash Sale) bị rơi,
 * bộ phân loại cảnh báo đẩy tồn không nhận ra (đo 22/12 — docs/FLASH-SALE-TU-DONG-KHAO-SAT.md mục 6.2).
 */
export function shopeeFailureDetail(json: unknown): string {
  const list = (json as { response?: { failure_list?: { failed_reason?: unknown }[] } } | null)?.response?.failure_list;
  if (!Array.isArray(list)) return "";
  return [...new Set(list.map((f) => (typeof f?.failed_reason === "string" ? f.failed_reason.trim() : "")).filter(Boolean))]
    .slice(0, 3)
    .join("; ")
    .slice(0, 300);
}

export function ensureOk<T extends ShopeeEnvelope>(json: T, ctx: string): T {
  if (json.error) {
    const detail = shopeeFailureDetail(json);
    throw new Error(`Shopee ${ctx} lỗi: ${json.error} — ${json.message || "không rõ"}${detail ? ` — ${detail}` : ""}`);
  }
  return json;
}

/** Số lần thử lại khi Shopee trả error_rate_limit (1 lần đầu + 3 retry). */
const RATE_LIMIT_MAX_ATTEMPTS = 4;

// ---------- Van an toàn Ads API theo app (services/api-budget.ts, 12/09) ----------

/** Path nhóm Ads API — chỉ nhóm này có 3 mã rate limit riêng partner/shop/global. */
function isAdsPath(path: string): boolean {
  return path.startsWith("/api/v2/ads/");
}

/** Khóa cầu dao/bucket theo app ký chữ ký (app chính hay Hubsell Ads). */
function adsAppKey(cfg: ShopeeConfig): string {
  return `shopee:${cfg.partnerId}`;
}

/**
 * THIẾT KẾ 13.9 BƯỚC A (21/10/2026, docs/ADS-NHIP-CANH-BAO.md): lệnh Ads đi qua CỔNG GỌI SÀN
 * (services/marketplace-gateway.ts — GCRA chung Postgres theo khóa app / app×gian / app×endpoint, AIMD
 * khi 429, dừng app chỉ khi mã cứng) thay cho withApiBudget (token bucket RAM + cầu dao "bão" đóng oan
 * 12 lần/ngày — H4). Cổng bảo "quay lại sau" → ApiBudgetError scope gateway_defer để worker xếp lại gian
 * đúng ngần ấy. Đường lui ADS_GATEWAY=0 = withApiBudget như cũ.
 */
async function callAdsApi<T>(cfg: ShopeeConfig, path: string, shopId: string, call: () => Promise<T>): Promise<T> {
  if (!ADS_CADENCE.GATEWAY) return withApiBudget(adsAppKey(cfg), call, classifyShopeeAdsRateLimit, shopId);
  try {
    return await callMarketplace({ platform: "SHOPEE", app: cfg.partnerId, shop: shopId, endpoint: path }, call);
  } catch (err) {
    if (isGatewayDefer(err)) throw budgetErrorFromDefer(adsAppKey(cfg), err);
    throw err;
  }
}

/**
 * Phân loại lỗi rate limit của Ads API theo tầng (docs Shopee, xem
 * memory hubsell-api-quota-san): partner/global → đóng cầu dao, KHÔNG retry
 * (FAQ 570: retry dồn dập = khóa app); shop → chỉ gian đó lùi lịch.
 *
 * ★ 28/09/2026 — HTTP 429 TRẦN (không kèm mã exceed_partner_api) = tầng SHOP.
 * Sự cố thật: Hubsell Ads (partner 2044679) gọi get_all_cpc_ads_daily_performance
 * MỖI gian 1 call/30' (7 gian ≈ 336 call/ngày, xa trần app) mà vẫn lẻ tẻ dính
 * 429 trên TỪNG gian khác nhau (ANO 00:50 · 04:06 · 20:28, The White Active
 * 13:18, Thanh Thuỷ 18:45, Gia Hân 20:48 · 21:32). Coi là vượt trần theo APP thì
 * MỘT gian dính 429 → cầu dao đóng cả 7 gian, bậc nhân đôi tới 40' → Trợ lý
 * quảng cáo của mọi khách đứng số. Nay: 429 trần → lùi riêng gian đó 15';
 * services/api-budget.ts đếm "bão 429" (≥3 gian/10') mới đóng cầu dao chung.
 */
export function classifyShopeeAdsRateLimit(err: unknown): "partner" | "shop" | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (/exceed_partner_api|exceed_api[^_a-z]|exceed_api$/i.test(msg)) return "partner";
  if (/exceed_shop_api|HTTP 429/i.test(msg)) return "shop";
  return null;
}

/** Đọc thân phản hồi HTTP 429: envelope nếu thân là JSON, kèm nguyên văn. Không bao giờ ném. */
async function readRateLimitBody(res: Response): Promise<{ envelope: ShopeeEnvelope | null; text: string }> {
  const text = await res.text().catch(() => "");
  try {
    const j: unknown = JSON.parse(text);
    return { envelope: j && typeof j === "object" ? (j as ShopeeEnvelope) : null, text };
  } catch {
    return { envelope: null, text };
  }
}

/**
 * Lỗi HTTP 429 kèm THÂN phản hồi (mã error / message / request_id) — Shopee đòi
 * "complete and specific API call logs" khi hỏi trần (ticket 15/09), và mã
 * `ads.rate_limit.exceed_*` trong thân là thứ phân biệt tầng app/shop.
 */
async function rateLimitError(ctx: string, res: Response): Promise<Error> {
  const { envelope: j, text } = await readRateLimitBody(res);
  const detail = j
    ? [j.error, j.message, j.request_id ? `request_id=${j.request_id}` : ""].filter(Boolean).join(" ")
    : text.slice(0, 200);
  return new Error(
    `Shopee ${ctx} lỗi: HTTP 429 — vượt trần gọi API${detail ? ` (${detail})` : ""}`
  );
}
/** Chờ trước retry đầu; các lần sau nhân đôi (1.5s → 3s → 6s). */
const RATE_LIMIT_BASE_DELAY_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  // Mã rate limit của nhóm Ads (ads.rate_limit.*) KHÔNG retry ở đây — van an
  // toàn theo app xử (đóng cầu dao / lùi gian), retry dồn là thứ Shopee cấm.
  if (classifyShopeeAdsRateLimit(err)) return false;
  return /error_rate_limit|rate limit|too many requests/i.test(msg);
}

/**
 * Tự thử lại khi Shopee chặn rate limit (error_rate_limit — hay gặp khi kéo
 * danh mục lớn: get_item_base_info/get_model_list dồn dập). Lỗi khác ném ngay.
 * Áp cho MỌI shop API GET/POST nên adapter/worker không phải tự xử từng chỗ.
 */
async function withRateLimitRetry<T>(ctx: string, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= RATE_LIMIT_MAX_ATTEMPTS) throw err;
      const wait = RATE_LIMIT_BASE_DELAY_MS * 2 ** (attempt - 1);
      console.warn(`[Shopee] ${ctx} bị rate limit — chờ ${wait}ms rồi thử lại (${attempt}/${RATE_LIMIT_MAX_ATTEMPTS})`);
      await sleep(wait);
    }
  }
}

// ---------- Gọi PUBLIC API (POST, ký partner_id+path+timestamp) ----------

async function callPublicPost<T extends ShopeeEnvelope>(
  path: string,
  body: Record<string, unknown>,
  cfg: ShopeeConfig
): Promise<T> {
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signPublic(cfg.partnerKey, cfg.partnerId, path, timestamp);
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    sign,
  }).toString();
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

/** Đổi `code` (nhận ở callback) + shop_id lấy access_token/refresh_token. */
export async function getAccessToken(
  code: string,
  shopId: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeTokenData> {
  const json = await callPublicPost<ShopeeTokenData>(
    SHOPEE_PATHS.tokenGet,
    { code, shop_id: Number(shopId), partner_id: Number(cfg.partnerId) },
    cfg
  );
  return ensureOk(json, "đổi token");
}

/** Làm mới access_token bằng refresh_token trước khi hết hạn. */
export async function refreshAccessToken(
  refreshToken: string,
  shopId: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeTokenData> {
  const json = await callPublicPost<ShopeeTokenData>(
    SHOPEE_PATHS.accessTokenGet,
    { refresh_token: refreshToken, shop_id: Number(shopId), partner_id: Number(cfg.partnerId) },
    cfg
  );
  return ensureOk(json, "refresh token");
}

// ---------- Gọi SHOP API (GET, ký thêm access_token+shop_id) ----------

/**
 * Helper gọi một SHOP API dạng GET: tự ghép partner_id/timestamp/access_token/
 * shop_id + chữ ký shop, kèm các tham số nghiệp vụ, rồi bóc lớp bao (ném nếu error).
 *
 * `extraParams` là MẢNG cặp [key, value] (không phải object) để hỗ trợ tham số
 * LẶP như `item_status` của get_item_list. Chữ ký shop KHÔNG gồm các tham số
 * nghiệp vụ nên thêm bao nhiêu param cũng không ảnh hưởng sign.
 */
export async function callShopGet<T extends ShopeeEnvelope>(
  path: string,
  accessToken: string,
  shopId: string,
  extraParams: Array<[string, string | number]>,
  ctx: string,
  cfg: ShopeeConfig
): Promise<T> {
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(cfg.partnerKey, cfg.partnerId, path, timestamp, accessToken, shopId);
  const params: Array<[string, string]> = [
    ["partner_id", cfg.partnerId],
    ["timestamp", String(timestamp)],
    ["access_token", accessToken],
    ["shop_id", shopId],
    ["sign", sign],
    ...extraParams.map(([k, v]) => [k, String(v)] as [string, string]),
  ];
  const qs = new URLSearchParams(params).toString();
  const call = () =>
    withRateLimitRetry(ctx, async () => {
      const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, { method: "GET" });
      if (res.status === 429) throw await rateLimitError(ctx, res);
      return ensureOk((await res.json()) as T, ctx);
    });
  return isAdsPath(path) ? callAdsApi(cfg, path, shopId, call) : call();
}

/**
 * Helper gọi một SHOP API dạng POST (update_stock...): chữ ký y hệt GET (base
 * string KHÔNG gồm body), tham số định danh nằm trên query, nghiệp vụ trong body.
 */
export async function callShopPost<T extends ShopeeEnvelope>(
  path: string,
  accessToken: string,
  shopId: string,
  body: Record<string, unknown>,
  ctx: string,
  cfg: ShopeeConfig
): Promise<T> {
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(cfg.partnerKey, cfg.partnerId, path, timestamp, accessToken, shopId);
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: accessToken,
    shop_id: shopId,
    sign,
  }).toString();
  const call = () =>
    withRateLimitRetry(ctx, async () => {
      const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 429) throw await rateLimitError(ctx, res);
      return ensureOk((await res.json()) as T, ctx);
    });
  return isAdsPath(path) ? callAdsApi(cfg, path, shopId, call) : call();
}

/** Lấy thông tin gian hàng (tên, khu vực...) để hiển thị. */
export async function getShopInfo(
  accessToken: string,
  shopId: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeShopInfo> {
  return callShopGet<ShopeeShopInfo>(
    SHOPEE_PATHS.shopInfo,
    accessToken,
    shopId,
    [],
    "get_shop_info",
    cfg
  );
}

// ---------- Kéo đơn hàng (Order API v2) ----------

export interface ShopeeOrderListParams {
  accessToken: string;
  shopId: string;
  /** Mốc thời gian (Unix seconds). Shopee giới hạn khoảng ≤ 15 ngày mỗi lần gọi. */
  timeFrom: number;
  timeTo: number;
  pageSize?: number;
  /** Con trỏ phân trang Shopee trả về ở lần gọi trước. */
  cursor?: string;
  /** create_time | update_time */
  timeRangeField?: "create_time" | "update_time";
}

export interface ShopeeOrderListData extends ShopeeEnvelope {
  response?: {
    order_list?: { order_sn: string; order_status?: string }[];
    more?: boolean;
    next_cursor?: string;
  };
}

/** Lấy danh sách order_sn trong một khoảng thời gian (một trang). */
export async function getOrderList(
  params: ShopeeOrderListParams,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeOrderListData> {
  return callShopGet<ShopeeOrderListData>(
    SHOPEE_PATHS.orderList,
    params.accessToken,
    params.shopId,
    [
      ["time_range_field", params.timeRangeField ?? "create_time"],
      ["time_from", params.timeFrom],
      ["time_to", params.timeTo],
      ["page_size", params.pageSize ?? 100],
      ...(params.cursor ? ([["cursor", params.cursor]] as [string, string][]) : []),
    ],
    "get_order_list",
    cfg
  );
}

export interface ShopeeOrderItem {
  item_id?: number;
  item_name?: string;
  item_sku?: string;
  model_id?: number;
  model_name?: string;
  model_sku?: string;
  model_quantity_purchased?: number;
  model_discounted_price?: number;
  model_original_price?: number;
  /** Ảnh phân loại/sản phẩm — get_order_detail trả kèm trong item_list. */
  image_info?: { image_url?: string };
  /**
   * Khuyến mãi áp trên dòng: nhiều nhất một khuyến mãi cấp sản phẩm + một cấp gói. Loại "in_shop_flash_sale"
   * = Flash Sale của Shop, promotion_id = mã đợt (flash_sale_id) — đo trên đơn thật 24/12/2026.
   */
  promotion_list?: { promotion_type?: string; promotion_id?: number | string }[];
}

/**
 * Sinh KHOÁ SKU CHUẨN cho một dòng hàng Shopee — DÙNG CHUNG cho cả đồng bộ sản
 * phẩm lẫn đồng bộ đơn / hoàn, để các luồng luôn khớp khoá.
 *
 * PHÂN LOẠI (có model_id): khoá = model_sku của CHÍNH phân loại đó. KHÔNG mượn
 * item_sku trần — item_sku dùng chung cho mọi phân loại nên mượn nó sẽ gộp nhầm
 * các phân loại khác nhau (vd 3 màu để trống SKU đều thành 1).
 *
 * Trống model_sku (22/10/2026, khách chỉ điền ô "SKU sản phẩm" cấp cha trên
 * Seller Center — rất phổ biến): khoá = `{item_sku} (tên phân loại)` theo đúng
 * luật đuôi tên 15/10 (marketplace/sku-key.ts), ví dụ "VAY01 (Đen, M)" — khách
 * đọc được, mỗi phân loại một dòng. Không có cả item_sku lẫn tên phân loại mới
 * rơi về mã máy `SPE-{item}-{model}`. Người bán cố tình đặt CÙNG model_sku cho
 * nhiều phân loại thì product-sync tự thêm đuôi (resolveChannelSkuKeys).
 *
 * SẢN PHẨM ĐƠN (không model_id): dùng item_sku; trống thì `SPE-{item}`.
 *
 * Dòng cũ đã mang khoá `SPE-…` trong DB: product-sync đổi khoá tại chỗ theo
 * externalId, giữ liên kết kho + giá vốn; đơn/hoàn khớp theo id sàn trước nên
 * không lệch (integrations/order-line-keys.ts).
 */
export function shopeeChannelSku(opts: {
  itemId?: number;
  modelId?: number;
  itemSku?: string;
  modelSku?: string;
  /** model_name của phân loại ("Đen,M") — dùng làm đuôi khi trống model_sku. */
  modelName?: string;
}): string {
  if (opts.modelId) {
    const modelSku = opts.modelSku?.trim();
    if (modelSku) return modelSku;
    const itemSku = opts.itemSku?.trim();
    const variant = normalizeVariantName(opts.modelName);
    if (itemSku && variant) return `${itemSku} (${variant})`;
    return `SPE-${opts.itemId}-${opts.modelId}`;
  }
  return opts.itemSku?.trim() || `SPE-${opts.itemId}`;
}

export interface ShopeeOrderDetail {
  order_sn: string;
  order_status?: string;
  create_time?: number;
  update_time?: number;
  pay_time?: number;
  /**
   * Đơn trả tiền khi nhận hàng — trường MẶC ĐỊNH, không phải xin (đo prod 27/12/2026: 74 / 74 đơn có).
   * Đơn COD chỉ có pay_time sau khi giao xong (lib/cod-payment.ts).
   */
  cod?: boolean;
  /** Tổng tiền đơn (Shopee trả SỐ, không phải chuỗi). */
  total_amount?: number;
  currency?: string;
  buyer_username?: string;
  recipient_address?: { name?: string; phone?: string };
  item_list?: ShopeeOrderItem[];
  /** Tên hãng vận chuyển sàn gán cho đơn (vd "SPX Express") — map sang enum Carrier. */
  shipping_carrier?: string;
  /** Lý do khách nêu khi xin hủy (đơn IN_CANCEL) — docs: "could be empty". */
  buyer_cancel_reason?: string;
  /** Ai hủy: buyer / seller / system (đơn CANCELLED). */
  cancel_by?: string;
  /** Lý do hủy cuối cùng (buyer, seller hay system). */
  cancel_reason?: string;
  /** Lời nhắn người mua lúc đặt. Sàn trả kèm sẵn, không phải xin (đã thấy trên đơn thật 10/12). */
  message_to_seller?: string;
  /** Ghi chú người bán gõ ở Seller Centre — CHỈ có khi xin trường `note` (orderDetailFields). */
  note?: string;
  /**
   * Số ngày chuẩn bị hàng shop cài trên bài đăng — trường MẶC ĐỊNH, không phải xin. Hàng thường 2,
   * hàng đặt trước 5–15 (đo prod 18/12/2026; luật ở lib/pre-order.ts).
   */
  days_to_ship?: number;
  /** Hạn sàn bắt gửi kiện (giây Unix) — trường mặc định; sàn có thể đổi trong đời đơn. */
  ship_by_date?: number;
}

export interface ShopeeOrderDetailData extends ShopeeEnvelope {
  response?: { order_list?: ShopeeOrderDetail[] };
}

// Các trường chi tiết cần Shopee trả về (mặc định API chỉ trả tối thiểu).
// buyer_cancel_reason/cancel_by/cancel_reason (23/10/2026): lý do khách xin hủy
// cho cờ "khách xin hủy" — đọc docs get_order_detail, cùng lệnh gọi, không tốn call.
const ORDER_DETAIL_FIELDS =
  "order_status,create_time,update_time,pay_time,total_amount,currency,buyer_username,recipient_address,item_list,shipping_carrier,buyer_cancel_reason,cancel_by,cancel_reason";

/**
 * Trường xin của lệnh đồng bộ đơn: kèm `note` (ghi chú người bán gõ ở Seller Centre — cùng lệnh gọi,
 * không tốn call). MẶC ĐỊNH BẬT từ 10/12/2026 (anh Trung: ghi chú của shop trên Shopee chưa lên vận
 * đơn): đã thử trên prod 4 gian × 50 đơn — sàn nhận tham số, trả khóa `note` ở 200/200 đơn
 * (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.35). Công tắc tắt gấp không cần deploy:
 * SHOPEE_ORDER_NOTE_FIELD=0 (đặt ở cả web lẫn worker) → lệnh gọi về như trước 10/12. Lời nhắn người
 * mua (`message_to_seller`) sàn trả kèm sẵn, không phụ thuộc công tắc này.
 */
export function orderDetailFields(env: NodeJS.ProcessEnv = process.env): string {
  return env.SHOPEE_ORDER_NOTE_FIELD === "0" ? ORDER_DETAIL_FIELDS : `${ORDER_DETAIL_FIELDS},note`;
}

/** Lấy chi tiết nhiều đơn theo order_sn (tối đa 50 sn/lần). */
export async function getOrderDetail(
  accessToken: string,
  shopId: string,
  orderSnList: string[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeOrderDetail[]> {
  const data = await callShopGet<ShopeeOrderDetailData>(
    SHOPEE_PATHS.orderDetail,
    accessToken,
    shopId,
    [
      ["order_sn_list", orderSnList.join(",")],
      ["response_optional_fields", orderDetailFields()],
    ],
    "get_order_detail",
    cfg
  );
  return data.response?.order_list ?? [];
}

/**
 * Quyết định yêu cầu hủy của NGƯỜI MUA trên đơn đang IN_CANCEL (docs
 * v2.order.handle_buyer_cancellation, đọc 23/10/2026): ACCEPT = hủy đơn (sàn
 * hoàn tiền, kiện đã bàn giao sẽ quay đầu), REJECT = tiếp tục giao. Gọi khi đơn
 * không còn IN_CANCEL → sàn trả order.order_status_invalid.
 */
export async function handleBuyerCancellation(
  accessToken: string,
  shopId: string,
  orderSn: string,
  operation: "ACCEPT" | "REJECT",
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<{ update_time?: number }> {
  const data = await callShopPost<ShopeeEnvelope & { response?: { update_time?: number } }>(
    SHOPEE_PATHS.handleBuyerCancellation,
    accessToken,
    shopId,
    { order_sn: orderSn, operation },
    "handle_buyer_cancellation",
    cfg
  );
  return data.response ?? {};
}

// ---------- Đơn hoàn (Returns API v2) + mã vận đơn (Logistics) ----------

/**
 * MỘT yêu cầu Trả hàng/Hoàn tiền (đọc phòng thủ — chỉ khai trường Hubsell dùng,
 * trường lạ giữ nguyên qua index signature để soi log khi cần).
 */
export interface ShopeeReturnEntry {
  return_sn?: string;
  order_sn?: string;
  /** REQUESTED / PROCESSING / JUDGING / ACCEPTED / COMPLETED / CANCELLED / CLOSED... */
  status?: string;
  /** Mã vận đơn CHIỀU HOÀN (kiện khách gửi trả) — thứ kho quét trên tem. */
  tracking_number?: string;
  reason?: string;
  text_reason?: string;
  create_time?: number;
  update_time?: number;
  /** Tổng tiền sàn hoàn cho khách trên yêu cầu này (pending hoặc đã chốt). */
  refund_amount?: number;
  /** 0 = Return and Refund (hàng về seller), 1 = Refund Only (khách giữ hàng). */
  return_solution?: number;
  /** true = kiện phải gửi về seller (có/không tích hợp vận chuyển). */
  needs_logistics?: boolean;
  /**
   * Tài liệu Shopee (đọc 18/12/2026): "số tiền hoàn thực tế nhỏ hơn mức hoàn tối đa" — dấu trực tiếp
   * của HOÀN TIỀN MỘT PHẦN. Có ở cả get_return_list lẫn get_return_detail. Chưa soi payload thật.
   */
  is_refund_amount_adjusted?: boolean;
  /** Yêu cầu trả MỘT PHẦN số lượng. Chưa dùng (số lượng trả đã đọc từ item[].amount). */
  is_partial_quantity_return?: boolean;
  /**
   * Hạn người bán xử lý sau khi khách đã gửi hàng (giây) = HẠN KHIẾU NẠI. Payload thật
   * 23/11/2026: 0 khi khách chưa gửi; hạn tạm 23:59:59 giờ VN khi kiện trên đường; kiện về
   * thì = update_time + 48 giờ và giữ nguyên sau khi đóng (lib/return-complaint-due.ts).
   */
  return_seller_due_date?: number;
  /** Hạn cuối người bán phản hồi yêu cầu (≈ lúc tạo + 2 ngày). Chưa dùng. */
  due_date?: number;
  /** Hạn khách gửi hàng trả. Chưa dùng. */
  return_ship_due_date?: number;
  /** Dòng hàng trong yêu cầu hoàn — `amount` = SỐ LƯỢNG trả của dòng. */
  item?: ShopeeReturnItem[];
  [k: string]: unknown;
}

export interface ShopeeReturnItem {
  item_id?: number;
  model_id?: number;
  item_sku?: string;
  variation_sku?: string;
  amount?: number;
  item_price?: number;
  /** Tiền hoàn riêng dòng (chỉ shop whitelist Partial Qty RR; không có thì dùng item_price). */
  refund_amount?: number;
}

/** get_return_detail: thêm trạng thái vận chuyển CHIỀU HOÀN so với list. */
export interface ShopeeReturnDetail extends ShopeeReturnEntry {
  /** Trạng thái kiện hoàn mới (docs 11/2025): LOGISTICS_DELIVERY_DONE = đã về tay seller;
   *  với In-transit RR / Return-on-the-Spot là chữ "Delivered". */
  reverse_logistics_status?: string;
  /** Tên field trong response example của docs (số ít) — đọc cả hai cho chắc. */
  reverse_logistic_status?: string;
  /** Legacy, chỉ phản ánh Normal RR. */
  logistics_status?: string;
}

export interface ShopeeReturnDetailData extends ShopeeEnvelope {
  response?: ShopeeReturnDetail;
}

/** Chi tiết MỘT yêu cầu hoàn — cần để biết kiện hoàn đã về tay seller chưa. */
export async function getReturnDetail(
  accessToken: string,
  shopId: string,
  returnSn: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeReturnDetail | null> {
  const data = await callShopGet<ShopeeReturnDetailData>(
    SHOPEE_PATHS.returnDetail,
    accessToken,
    shopId,
    [["return_sn", returnSn]],
    "get_return_detail",
    cfg
  );
  return data.response ?? null;
}

export interface ShopeeReturnListData extends ShopeeEnvelope {
  response?: {
    // Docs đặt tên mảng là "return" (từ khoá xấu nhưng là tên thật của sàn).
    return?: ShopeeReturnEntry[];
    more?: boolean;
  };
}

export interface ShopeeReturnListParams {
  accessToken: string;
  shopId: string;
  /** Trang/offset bắt đầu từ 0 (docs get_return_list: Default is 0; khác get_order_list dùng cursor). */
  pageNo: number;
  pageSize?: number;
  /** Lọc theo BIẾN ĐỘNG — bắt cả yêu cầu mới tạo lẫn đổi trạng thái/thêm tracking. */
  updateTimeFrom?: number;
  updateTimeTo?: number;
}

/**
 * DS yêu cầu Trả hàng/Hoàn tiền của shop. Nguồn duy nhất nhìn thấy yêu cầu hoàn
 * trên đơn đã COMPLETED (order_status không đổi nên mọi luồng quét đơn đều mù).
 */
export async function getReturnList(
  params: ShopeeReturnListParams,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeReturnListData> {
  return callShopGet<ShopeeReturnListData>(
    SHOPEE_PATHS.returnList,
    params.accessToken,
    params.shopId,
    [
      ["page_no", params.pageNo],
      ["page_size", params.pageSize ?? 50],
      ...(params.updateTimeFrom != null
        ? ([["update_time_from", params.updateTimeFrom]] as [string, number][])
        : []),
      ...(params.updateTimeTo != null
        ? ([["update_time_to", params.updateTimeTo]] as [string, number][])
        : []),
    ],
    "get_return_list",
    cfg
  );
}

interface ShopeeTrackingNumberData extends ShopeeEnvelope {
  response?: { tracking_number?: string; plp_number?: string };
}

/**
 * Mã vận đơn CHIỀU ĐI của một đơn — get_order_detail v2 không còn trả tracking
 * nên phải hỏi endpoint logistics riêng (1 call / 1 đơn, dùng có tiết chế).
 * Đơn chưa phát sinh vận đơn (chưa arrange shipment) trả chuỗi rỗng → null.
 */
export async function getTrackingNumber(
  accessToken: string,
  shopId: string,
  orderSn: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<string | null> {
  const data = await callShopGet<ShopeeTrackingNumberData>(
    SHOPEE_PATHS.trackingNumber,
    accessToken,
    shopId,
    [["order_sn", orderSn]],
    "get_tracking_number",
    cfg
  );
  return data.response?.tracking_number?.trim() || null;
}

// ---------- Hành trình vận chuyển chiều đi (get_tracking_info) ----------

/** Một mốc trong hành trình vận chuyển của đơn (tracking_info[]). */
export interface ShopeeTrackingEvent {
  update_time?: number;
  description?: string;
  /** Enum TrackingLogisticsStatus (docs 21/08): DELIVERY_PENDING / DELIVERED /
   *  FAILED_DELIVERED (giao thất bại MỘT LƯỢT) / RETURN_* / CANCELED... */
  logistics_status?: string;
  [k: string]: unknown;
}

export interface ShopeeTrackingInfoData extends ShopeeEnvelope {
  response?: {
    order_sn?: string;
    /** Trạng thái cấp ĐƠN (enum LogisticsStatus) — LOGISTICS_DELIVERY_FAILED
     *  chỉ nhảy khi đơn bị hủy hẳn vì giao thất bại, nên muốn bắt "2 lượt"
     *  phải đếm mốc trong tracking_info chứ không nhìn trường này. */
    logistics_status?: string;
    tracking_info?: ShopeeTrackingEvent[];
  };
}

/**
 * Hành trình vận chuyển CHIỀU ĐI của một đơn (1 call / 1 đơn — dùng tiết chế).
 * Nguồn duy nhất đếm được số lượt giao thất bại: webhook không có sự kiện này.
 */
export async function getTrackingInfo(
  accessToken: string,
  shopId: string,
  orderSn: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeTrackingInfoData> {
  return callShopGet<ShopeeTrackingInfoData>(
    SHOPEE_PATHS.trackingInfo,
    accessToken,
    shopId,
    [["order_sn", orderSn]],
    "get_tracking_info",
    cfg
  );
}

/**
 * user_id NGƯỜI MUA của một đơn — tham số to_id bắt buộc khi chủ động nhắn
 * khách (auto-chat giao thất bại). Luồng đồng bộ đơn thường KHÔNG xin field
 * này (ORDER_DETAIL_FIELDS) nên lúc cần gửi mới hỏi riêng, không đổi schema.
 */
export async function getOrderBuyerUserId(
  accessToken: string,
  shopId: string,
  orderSn: string,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<number | null> {
  const data = await callShopGet<ShopeeOrderDetailData>(
    SHOPEE_PATHS.orderDetail,
    accessToken,
    shopId,
    [
      ["order_sn_list", orderSn],
      ["response_optional_fields", "buyer_user_id"],
    ],
    "get_order_detail",
    cfg
  );
  const raw = (data.response?.order_list?.[0] as { buyer_user_id?: unknown } | undefined)
    ?.buyer_user_id;
  const id = Number(raw);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/** Một đơn trong câu hỏi lại tên hãng (getOrderCarrierNames). */
export interface ShopeeOrderCarrierInfo {
  order_sn: string;
  /** Hãng sàn gán cho đơn — có lúc trống / "Đang Điều Phối ĐVVC" khi đơn vừa về. */
  shipping_carrier?: string;
  /** Kênh vận chuyển khách chọn lúc đặt ("Hỏa Tốc", "Nhanh"…) theo docs Shopee. */
  checkout_shipping_carrier?: string;
}

/**
 * Hỏi lại TÊN HÃNG của tối đa 50 đơn (làn tự chuẩn bị hàng, 09/11/2026): đơn
 * Shopee vừa về có lúc chưa kèm shipping_carrier nên máy không biết có phải hỏa
 * tốc không. Một lệnh get_order_detail chỉ xin hai trường tên.
 *
 * `withCheckout` xin thêm checkout_shipping_carrier. CHƯA soi payload thật của
 * trường này (09/11) nên KHÔNG thêm vào ORDER_DETAIL_FIELDS của luồng đồng bộ
 * chung; nơi gọi tự lùi về `withCheckout = false` nếu sàn từ chối tham số.
 */
export async function getOrderCarrierNames(
  accessToken: string,
  shopId: string,
  orderSnList: string[],
  withCheckout = true,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeOrderCarrierInfo[]> {
  const data = await callShopGet<ShopeeOrderDetailData>(
    SHOPEE_PATHS.orderDetail,
    accessToken,
    shopId,
    [
      ["order_sn_list", orderSnList.join(",")],
      ["response_optional_fields", withCheckout ? "shipping_carrier,checkout_shipping_carrier" : "shipping_carrier"],
    ],
    "get_order_detail",
    cfg
  );
  return (data.response?.order_list ?? []) as ShopeeOrderCarrierInfo[];
}

// ---------- Thông tin XUẤT HÓA ĐƠN khách điền khi đặt hàng ----------

/**
 * invoice_detail thô của get_buyer_invoice_info — chỉ khai các trường VN dùng
 * (TH/PH có thêm address_breakdown/company_branch… mình không đọc). Giá trị có
 * thể BỊ CHE dạng "A****b" tùy trạng thái đơn — caller tự xử lý.
 */
export interface ShopeeBuyerInvoiceDetail {
  name?: string;
  email?: string;
  tax_id?: string;
  address?: string;
  /** Số định danh cá nhân (VN, invoice_type = personal — field thêm 30/07/2026). */
  national_id?: string;
  company_name?: string;
  company_email?: string;
  company_tax_id?: string;
  company_address?: string;
}

export interface ShopeeBuyerInvoiceItem {
  order_sn: string;
  /** "personal" | "company" | "household" — rỗng khi không có yêu cầu. */
  invoice_type?: string;
  invoice_detail?: ShopeeBuyerInvoiceDetail | null;
  /** "receipt settings not found" = khách KHÔNG yêu cầu xuất hóa đơn. */
  error?: string;
}

interface ShopeeBuyerInvoiceData extends ShopeeEnvelope {
  /** Docs 24/08/2026: mảng nằm Ở GỐC response (không bọc trong `response`). */
  invoice_info_list?: ShopeeBuyerInvoiceItem[];
  response?: { invoice_info_list?: ShopeeBuyerInvoiceItem[] };
}

/**
 * Thông tin xuất hóa đơn NGƯỜI MUA cung cấp lúc đặt hàng (VN/TH/PH local
 * seller). Yêu cầu shop đã được Shopee MỞ tính năng (xác thực định danh +
 * CSKH duyệt) — chưa mở thì API trả lỗi vùng/quyền ở envelope.
 */
export async function getBuyerInvoiceInfo(
  accessToken: string,
  shopId: string,
  orderSns: string[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeBuyerInvoiceItem[]> {
  if (orderSns.length === 0) return [];
  const data = await callShopPost<ShopeeBuyerInvoiceData>(
    SHOPEE_PATHS.buyerInvoiceInfo,
    accessToken,
    shopId,
    { queries: orderSns.map((sn) => ({ order_sn: sn })) },
    "get_buyer_invoice_info",
    cfg
  );
  return data.invoice_info_list ?? data.response?.invoice_info_list ?? [];
}

// ---------- Kéo sản phẩm (Product API v2) ----------

/** Các trạng thái item — get_item_list mặc định chỉ trả NORMAL, phải khai đủ. */
export const ALL_ITEM_STATUSES = ["NORMAL", "UNLIST", "BANNED", "DELETED"] as const;

export interface ShopeeItemListParams {
  accessToken: string;
  shopId: string;
  offset: number;
  pageSize?: number;
  /** Mặc định lấy đủ mọi trạng thái để không sót item mới đăng/đang chờ. */
  itemStatus?: readonly string[];
}

export interface ShopeeItemListData extends ShopeeEnvelope {
  response?: {
    item?: { item_id: number; item_status?: string; update_time?: number }[];
    total_count?: number;
    has_next_page?: boolean;
    next_offset?: number;
  };
}

/** Lấy một trang item_id (lọc theo item_status). */
export async function getItemList(
  params: ShopeeItemListParams,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeItemListData> {
  const statuses = params.itemStatus ?? ALL_ITEM_STATUSES;
  return callShopGet<ShopeeItemListData>(
    SHOPEE_PATHS.itemList,
    params.accessToken,
    params.shopId,
    [
      ["offset", params.offset],
      ["page_size", params.pageSize ?? 100],
      // item_status là tham số LẶP: item_status=NORMAL&item_status=UNLIST&...
      ...statuses.map((s) => ["item_status", s] as [string, string]),
    ],
    "get_item_list",
    cfg
  );
}

/** Cấu trúc tồn kho v2 Shopee trả kèm item/model (get_item_base_info / get_model_list). */
export interface ShopeeStockInfoV2 {
  summary_info?: {
    total_reserved_stock?: number;
    total_available_stock?: number;
  };
  seller_stock?: { location_id?: string; stock?: number }[];
}

/**
 * Đọc SỐ TỒN NGƯỜI BÁN từ stock_info_v2 — đối chiếu được với số ta đẩy qua
 * update_stock (cũng là seller_stock). Trả null nếu payload không có dữ liệu
 * tồn (để tầng gọi phân biệt "không đọc được" với "tồn = 0").
 */
/**
 * location_id kho của SKU để gửi kèm update_stock. Shop khai địa điểm kho trên
 * Shopee ("multi warehouse") thì thiếu location là sàn từ chối. Hubsell chỉ có
 * MỘT kho nên chọn địa điểm ĐANG GIỮ NHIỀU HÀNG NHẤT (thường là kho thật, các
 * địa điểm còn lại là địa chỉ lấy hàng để 0); bằng nhau thì lấy địa điểm đầu.
 * Không có location nào → null (kho mặc định).
 */
export function shopeeStockLocationId(info?: ShopeeStockInfoV2): string | null {
  const list = (info?.seller_stock ?? []).filter(
    (s) => typeof s.location_id === "string" && s.location_id
  );
  if (list.length === 0) return null;
  let best = list[0];
  for (const s of list) {
    if ((Number(s.stock) || 0) > (Number(best.stock) || 0)) best = s;
  }
  return best.location_id!;
}

export function shopeeSellerStock(info?: ShopeeStockInfoV2): number | null {
  if (!info) return null;
  const list = info.seller_stock;
  if (list && list.length > 0) {
    return list.reduce((sum, s) => sum + (Number(s.stock) || 0), 0);
  }
  const total = info.summary_info?.total_available_stock;
  return typeof total === "number" ? total : null;
}

export interface ShopeeItemBaseInfo {
  item_id: number;
  item_name?: string;
  item_sku?: string;
  item_status?: string;
  has_model?: boolean;
  image?: { image_url_list?: string[] };
  price_info?: { current_price?: number; original_price?: number }[];
  stock_info_v2?: ShopeeStockInfoV2;
  /** Mô tả sản phẩm — item dùng mô tả mở rộng thì text nằm trong description_info. */
  description?: string;
  description_info?: {
    extended_description?: {
      /** field_type "text" → text; "image" → image_info (ảnh chèn trong mô tả). */
      field_list?: { field_type?: string; text?: string; image_info?: { image_id?: string; image_url?: string } }[];
    };
  };
  /** Thuộc tính seller khai trên sàn (Chất liệu, Xuất xứ…) — ngữ cảnh AI Copilot. */
  attribute_list?: {
    /** Mã thuộc tính / mã giá trị — sao chép cùng sàn ghép theo mã (02/12/2026). value_id 0 = giá trị gõ tay. */
    attribute_id?: number;
    original_attribute_name?: string;
    /** value_unit: đơn vị của thuộc tính đo lường ("ML", "CM"…) — thiếu khi đăng lại là Shopee từ chối (16/12/2026). */
    attribute_value_list?: { value_id?: number; original_value_name?: string; value_unit?: string }[];
  }[];
  /** URL ảnh bảng size (docs get_item_base_info) — chép sang gian khác (sao chép SP, 02/11). */
  size_chart?: string;
}

export interface ShopeeItemBaseData extends ShopeeEnvelope {
  response?: { item_list?: ShopeeItemBaseInfo[] };
}

/** Lấy thông tin cơ bản của nhiều item (≤50 id/lần). */
export async function getItemBaseInfo(
  accessToken: string,
  shopId: string,
  itemIds: number[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeItemBaseInfo[]> {
  const data = await callShopGet<ShopeeItemBaseData>(
    SHOPEE_PATHS.itemBaseInfo,
    accessToken,
    shopId,
    [["item_id_list", itemIds.join(",")]],
    "get_item_base_info",
    cfg
  );
  return data.response?.item_list ?? [];
}

export interface ShopeeModel {
  model_id: number;
  model_name?: string;
  model_sku?: string;
  /** Chỉ số option theo từng tier — ghép ảnh tier 1 (sao chép SP, 29/10). */
  tier_index?: number[];
  price_info?: { current_price?: number; original_price?: number }[];
  stock_info_v2?: ShopeeStockInfoV2;
}

/** Một nhóm phân loại (tier) của item: tên nhóm + các giá trị, ảnh chỉ có ở tier đầu. */
export interface ShopeeTierVariation {
  name?: string;
  option_list?: { option?: string; image?: { image_url?: string } }[];
}

export interface ShopeeModelData extends ShopeeEnvelope {
  response?: { model?: ShopeeModel[]; tier_variation?: ShopeeTierVariation[] };
}

/**
 * get_model_list đầy đủ: model + tier_variation. ★ Nhóm phân loại CHỈ có ở API này —
 * get_item_base_info KHÔNG trả tier_variation (kiểm prod 22/11/2026: 28/28 bản chụp nguồn
 * Shopee có phân loại đều ra options rỗng vì đọc nhầm chỗ, docs SAO-CHEP-SAN-PHAM mục 35).
 */
export async function getModelListWithTiers(
  accessToken: string,
  shopId: string,
  itemId: number,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<{ models: ShopeeModel[]; tierVariation: ShopeeTierVariation[] }> {
  const data = await callShopGet<ShopeeModelData>(
    SHOPEE_PATHS.modelList,
    accessToken,
    shopId,
    [["item_id", itemId]],
    "get_model_list",
    cfg
  );
  return { models: data.response?.model ?? [], tierVariation: data.response?.tier_variation ?? [] };
}

/** Lấy danh sách phân loại (model) của một item — SKU thật thường ở cấp model. */
export async function getModelList(
  accessToken: string,
  shopId: string,
  itemId: number,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeModel[]> {
  return (await getModelListWithTiers(accessToken, shopId, itemId, cfg)).models;
}

// ---------- Cập nhật tồn kho lên sàn ----------

export interface ShopeeUpdateStockData extends ShopeeEnvelope {
  response?: {
    failure_list?: { model_id?: number; failed_reason?: string }[];
    success_list?: { model_id?: number }[];
  };
}

/**
 * Đẩy tồn kho MỚI của một item/model lên Shopee (update_stock v2).
 * `modelId` bỏ trống/0 = sản phẩm đơn không phân loại (Shopee quy ước model_id 0).
 * Shopee có thể trả 200 nhưng kèm failure_list từng model → ném lỗi để tầng
 * gọi retry, không được coi là thành công một nửa.
 */
export async function updateShopeeStock(
  accessToken: string,
  shopId: string,
  itemId: number,
  stock: number,
  modelId?: number,
  /** location_id kho Shopee của SKU (shop có khai địa điểm kho) — null = kho mặc định. */
  locationId?: string | null,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<void> {
  const data = await callShopPost<ShopeeUpdateStockData>(
    SHOPEE_PATHS.updateStock,
    accessToken,
    shopId,
    {
      item_id: itemId,
      stock_list: [
        {
          model_id: modelId ?? 0,
          // seller_stock: kèm location_id khi sàn đã khai địa điểm kho cho SKU
          // (shop nhiều kho từ chối update không có location); kho mặc định bỏ trống.
          seller_stock: [locationId ? { location_id: locationId, stock } : { stock }],
        },
      ],
    },
    "update_stock",
    cfg
  );
  const failed = data.response?.failure_list ?? [];
  if (failed.length > 0) {
    throw new Error(
      `Shopee update_stock từ chối item ${itemId}: ${failed
        .map((f) => f.failed_reason || `model ${f.model_id}`)
        .join("; ")}`
    );
  }
}

// ---------- Chat với người mua (SellerChat API) ----------
// 15/09/2026: MỌI hàm dưới đây đi qua withShopeeChatGate (chat-gate.ts) — app ISV
// ERP System không có Chat API, sàn trả error_api_permission; cổng khóa 6h sau
// lần 403 đầu để khỏi rải lỗi lên log sàn, hết TTL tự thử lại.
// Path theo tài liệu Shopee OpenAPI v2 (module sellerchat). Module này có thể
// cần bật quyền riêng trên Console — lỗi permission nổi nguyên văn lên tầng gọi.

/** Một hội thoại trong get_conversation_list. */
export interface ShopeeConversation {
  conversation_id?: number | string;
  to_id?: number; // user_id người mua — dùng làm to_id khi gửi tin
  to_name?: string;
  to_avatar?: string;
  shop_id?: number;
  unread_count?: number;
  latest_message_content?: { text?: string } | null;
  latest_message_type?: string;
  last_message_timestamp?: number; // NANO giây ở một số region — chuẩn hoá ở tầng gọi
  latest_message_from_id?: number;
}

export interface ShopeeConversationListData extends ShopeeEnvelope {
  // Tuỳ version API, mảng hội thoại nằm TRONG page_result hoặc NGANG HÀNG
  // với nó — khai cả hai, tầng gọi đọc phòng thủ.
  response?: {
    conversations?: ShopeeConversation[];
    page_result?: {
      page_size?: number;
      conversations?: ShopeeConversation[];
      next_cursor?: { next_message_time_nano?: string; conversation_id?: string };
    };
  };
}

/**
 * DS hội thoại của shop (một trang). Docs sellerchat bị Shopee khoá quyền xem
 * nên `direction` + mốc phân trang để hở cho tầng gọi thử nghiệm — xem
 * fetchShopeeConversationsSmart bên routes/operations.ts (tự chọn biến thể
 * trả về hội thoại MỚI nhất).
 */
export async function getConversationList(
  params: {
    accessToken: string;
    shopId: string;
    pageSize?: number;
    /** "latest" | "older" — hành vi thật khác nhau theo version API. */
    direction?: string;
    nextTimestampNano?: string;
    nextConversationId?: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeConversationListData> {
  return withShopeeChatGate(() =>
    callShopGet<ShopeeConversationListData>(
      SHOPEE_PATHS.chatConversationList,
      params.accessToken,
      params.shopId,
      [
        ["direction", params.direction ?? "latest"],
        ["type", "all"],
        ["page_size", params.pageSize ?? 25],
        ...(params.nextTimestampNano
          ? ([["next_timestamp_nano", params.nextTimestampNano]] as [string, string][])
          : []),
        ...(params.nextConversationId
          ? ([["conversation_id", params.nextConversationId]] as [string, string][])
          : []),
      ],
      "get_conversation_list",
      cfg
    )
  );
}

/** Một tin nhắn trong get_message. */
export interface ShopeeChatMessage {
  message_id?: string;
  message_type?: string; // text / image / sticker / order / product...
  from_id?: number;
  from_shop_id?: number;
  to_id?: number;
  // Tin kiểu image: tuỳ region trả image_url / url / thumb_url — đọc phòng thủ
  content?: {
    text?: string;
    item_id?: number;
    order_sn?: string;
    image_url?: string;
    url?: string;
    thumb_url?: string;
    /** bundle_message ("Lịch sử hỏi đáp" với bot): id các tin con — đã probe
     *  14/08: sàn KHÔNG cho lấy nội dung tin con qua get_message (mọi cách
     *  phân trang/offset đều rỗng), chỉ đếm được số lượt. */
    messages?: string[];
  };
  /** faq_liveagent: sàn đính kèm SP/đơn khách đang xem lúc bấm "Chat với
   *  Người bán" — nguồn ngữ cảnh duy nhất thay cho nội dung hỏi đáp bị giấu. */
  source_content?: { item_id?: number; order_sn?: string };
  created_timestamp?: number; // epoch giây
}

export interface ShopeeChatMessagesData extends ShopeeEnvelope {
  response?: {
    messages?: ShopeeChatMessage[];
    page_result?: { next_offset?: string };
  };
}

/** DS tin nhắn của một hội thoại (mới nhất trước; một trang). */
export async function getChatMessages(
  params: {
    accessToken: string;
    shopId: string;
    conversationId: string;
    pageSize?: number;
    offset?: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeChatMessagesData> {
  return withShopeeChatGate(() =>
    callShopGet<ShopeeChatMessagesData>(
      SHOPEE_PATHS.chatMessages,
      params.accessToken,
      params.shopId,
      [
        ["conversation_id", params.conversationId],
        ["page_size", params.pageSize ?? 25],
        ...(params.offset ? ([["offset", params.offset]] as [string, string][]) : []),
      ],
      "get_message",
      cfg
    )
  );
}

export interface ShopeeSendMessageData extends ShopeeEnvelope {
  response?: { message_id?: string };
}

/**
 * Gửi MỘT tin nhắn văn bản tới người mua. `toId` là user_id người mua (trường
 * to_id của hội thoại). Ảnh/voucher làm sau; thẻ sản phẩm xem sendChatItemMessage.
 */
export async function sendChatMessage(
  params: { accessToken: string; shopId: string; toId: number; text: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeSendMessageData> {
  return withShopeeChatGate(() =>
    callShopPost<ShopeeSendMessageData>(
      SHOPEE_PATHS.chatSendMessage,
      params.accessToken,
      params.shopId,
      {
        to_id: params.toId,
        message_type: "text",
        content: { text: params.text },
      },
      "send_message",
      cfg
    )
  );
}

/**
 * Gửi THẺ ĐƠN HÀNG (message_type "order" + order_sn) — khách thấy card đơn
 * của chính họ trong chat. Vai trò then chốt (production 25/08): shop CHỦ ĐỘNG
 * mở hội thoại MỚI với khách bằng tin text trần bị sàn chặn
 * `first_chat_without_order_info` — tin đầu tiên phải đính kèm đơn; gửi thẻ
 * đơn này TRƯỚC là mở được cửa, các tin text sau đi lọt.
 */
export async function sendChatOrderMessage(
  params: { accessToken: string; shopId: string; toId: number; orderSn: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeSendMessageData> {
  return withShopeeChatGate(() =>
    callShopPost<ShopeeSendMessageData>(
      SHOPEE_PATHS.chatSendMessage,
      params.accessToken,
      params.shopId,
      {
        to_id: params.toId,
        message_type: "order",
        content: { order_sn: params.orderSn },
      },
      "send_message",
      cfg
    )
  );
}

/**
 * Gửi THẺ SẢN PHẨM chuẩn sàn (message_type "item" + item_id) — trên app Shopee
 * khách thấy đúng card sản phẩm bấm mua được, không phải link text.
 */
export async function sendChatItemMessage(
  params: { accessToken: string; shopId: string; toId: number; itemId: number },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeSendMessageData> {
  return withShopeeChatGate(() =>
    callShopPost<ShopeeSendMessageData>(
      SHOPEE_PATHS.chatSendMessage,
      params.accessToken,
      params.shopId,
      {
        to_id: params.toId,
        message_type: "item",
        content: { item_id: params.itemId },
      },
      "send_message",
      cfg
    )
  );
}

export interface ShopeeUploadImageData extends ShopeeEnvelope {
  // Tên trường url tuỳ version docs — đọc phòng thủ ở tầng gọi
  response?: {
    url?: string;
    image_url?: string;
    file_server_url?: string;
    thumbnail?: string;
    thumb_width?: number;
    thumb_height?: number;
  };
}

/**
 * Upload MỘT ảnh lên file server chat của Shopee — bước bắt buộc trước khi
 * send_message kiểu image (content.image_url phải là url do Shopee cấp,
 * link ngoài bị từ chối). Multipart field tên "file"; chữ ký shop y hệt
 * callShopPost (base string không gồm body).
 */
export async function uploadChatImage(
  params: {
    accessToken: string;
    shopId: string;
    buffer: Buffer;
    filename: string;
    mime: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<string> {
  assertShopeeChatAllowed();
  const path = SHOPEE_PATHS.chatUploadImage;
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(
    cfg.partnerKey,
    cfg.partnerId,
    path,
    timestamp,
    params.accessToken,
    params.shopId
  );
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: params.accessToken,
    shop_id: params.shopId,
    sign,
  }).toString();
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(params.buffer)], { type: params.mime }),
    params.filename
  );
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    body: form,
  });
  const data = ensureOk(
    (await res.json()) as ShopeeUploadImageData,
    "upload_image"
  );
  const url =
    data.response?.url ?? data.response?.image_url ?? data.response?.file_server_url;
  if (!url) {
    throw new Error("Shopee upload_image không trả url ảnh");
  }
  return url;
}

/** Gửi tin nhắn ẢNH — imageUrl phải là url Shopee cấp từ uploadChatImage. */
export async function sendChatImageMessage(
  params: { accessToken: string; shopId: string; toId: number; imageUrl: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeSendMessageData> {
  return withShopeeChatGate(() =>
    callShopPost<ShopeeSendMessageData>(
      SHOPEE_PATHS.chatSendMessage,
      params.accessToken,
      params.shopId,
      {
        to_id: params.toId,
        message_type: "image",
        content: { image_url: params.imageUrl },
      },
      "send_message",
      cfg
    )
  );
}

// ---------- Đánh giá sản phẩm (get_comment / reply_comment) ----------

/** Một đánh giá trong get_comment. */
export interface ShopeeComment {
  comment_id?: number;
  comment?: string;
  buyer_username?: string;
  item_id?: number;
  model_id?: number;
  order_sn?: string;
  rating_star?: number; // 1..5
  create_time?: number; // epoch giây
  comment_reply?: { reply?: string; hidden?: boolean } | null;
}

export interface ShopeeCommentListData extends ShopeeEnvelope {
  response?: {
    item_comment_list?: ShopeeComment[];
    more?: boolean;
    next_cursor?: string;
  };
}

/**
 * DS đánh giá của shop (một trang, cursor rỗng = trang đầu). Không truyền
 * item_id để lấy TOÀN SHOP — đúng nhu cầu màn "Phản hồi đánh giá".
 */
export async function getComments(
  params: {
    accessToken: string;
    shopId: string;
    cursor?: string;
    pageSize?: number;
    itemId?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeCommentListData> {
  return callShopGet<ShopeeCommentListData>(
    SHOPEE_PATHS.productComments,
    params.accessToken,
    params.shopId,
    [
      ["cursor", params.cursor ?? ""],
      ["page_size", params.pageSize ?? 50],
      ...(params.itemId ? ([["item_id", params.itemId]] as [string, number][]) : []),
    ],
    "get_comment",
    cfg
  );
}

export interface ShopeeReplyCommentData extends ShopeeEnvelope {
  response?: {
    result_list?: { comment_id?: number; fail_error?: string; fail_message?: string }[];
  };
}

/** Trần comment_list của reply_comment theo tài liệu Shopee v2. */
export const SHOPEE_REPLY_COMMENT_MAX = 100;

/**
 * Trả lời NHIỀU đánh giá trong MỘT lượt gọi (≤ SHOPEE_REPLY_COMMENT_MAX) — worker
 * tự trả lời hằng ngày dùng để một gian nhiều đánh giá không đập API từng cái.
 * Trả danh sách comment_id bị từ chối kèm lý do; lỗi cả lượt thì ném.
 */
export async function replyComments(
  params: {
    accessToken: string;
    shopId: string;
    items: { commentId: number; reply: string }[];
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<{ failed: { commentId: number; message: string }[] }> {
  if (params.items.length === 0) return { failed: [] };
  const data = await callShopPost<ShopeeReplyCommentData>(
    SHOPEE_PATHS.productReplyComment,
    params.accessToken,
    params.shopId,
    {
      comment_list: params.items
        .slice(0, SHOPEE_REPLY_COMMENT_MAX)
        .map((i) => ({ comment_id: i.commentId, comment: i.reply })),
    },
    "reply_comment",
    cfg
  );
  return {
    failed: (data.response?.result_list ?? [])
      .filter((r) => r.fail_error && r.comment_id != null)
      .map((r) => ({
        commentId: r.comment_id!,
        message: r.fail_message || r.fail_error || "bị từ chối",
      })),
  };
}

/** Trả lời MỘT đánh giá. Shopee có thể trả 200 kèm fail per-comment → ném lỗi rõ. */
export async function replyComment(
  params: { accessToken: string; shopId: string; commentId: number; reply: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<void> {
  const data = await callShopPost<ShopeeReplyCommentData>(
    SHOPEE_PATHS.productReplyComment,
    params.accessToken,
    params.shopId,
    { comment_list: [{ comment_id: params.commentId, comment: params.reply }] },
    "reply_comment",
    cfg
  );
  const failed = (data.response?.result_list ?? []).filter((r) => r.fail_error);
  if (failed.length > 0) {
    throw new Error(
      `Shopee reply_comment từ chối: ${failed
        .map((f) => f.fail_message || f.fail_error)
        .join("; ")}`
    );
  }
}

// ---------- Ký quỹ / đối soát (Payment API, READ-ONLY) ----------

/** Một dòng của get_escrow_list — đơn đã được sàn GIẢI NGÂN trong khoảng lọc. */
export interface ShopeeEscrowListRow {
  order_sn?: string;
  payout_amount?: number;
  escrow_release_time?: number; // epoch giây — thời điểm sàn giải ngân
}

export interface ShopeeEscrowListData extends ShopeeEnvelope {
  response?: { escrow_list?: ShopeeEscrowListRow[]; more?: boolean };
}

/**
 * DS đơn ĐÃ GIẢI NGÂN ký quỹ theo khoảng release_time. Đây là tín hiệu
 * "quyết toán thật" duy nhất — get_escrow_detail trả được cả số ƯỚC TÍNH cho
 * đơn chưa giải ngân, nên KHÔNG được dùng riêng nó để đánh dấu isSettled.
 */
export async function getEscrowList(
  params: {
    accessToken: string;
    shopId: string;
    releaseTimeFrom: number; // epoch giây
    releaseTimeTo: number;
    pageNo?: number; // Shopee đánh số từ 1
    pageSize?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEscrowListData> {
  return callShopGet<ShopeeEscrowListData>(
    SHOPEE_PATHS.escrowList,
    params.accessToken,
    params.shopId,
    [
      ["release_time_from", params.releaseTimeFrom],
      ["release_time_to", params.releaseTimeTo],
      ["page_no", params.pageNo ?? 1],
      ["page_size", params.pageSize ?? 100],
    ],
    "get_escrow_list",
    cfg
  );
}

/**
 * Bảng thu nhập ký quỹ (order_income) của một đơn — mọi trường là SỐ DƯƠNG
 * (magnitude); chiều thu/chi do ngữ nghĩa từng trường quyết định. Chỉ khai
 * những trường Hubsell dùng; API còn nhiều trường khác (bỏ qua an toàn).
 */
export interface ShopeeOrderIncome {
  // Giá trị hàng & tiền về
  order_selling_price?: number; // Σ đơn giá sau KM sản phẩm (trước bundle) — = Σ model_discounted_price × qty (prod 97 %)
  order_original_price?: number; // giá gốc trước MỌI khuyến mãi
  order_seller_discount?: number; // tổng giảm giá SẢN PHẨM shop chịu của đơn (prod 29/10: original − này = selling 97 %)
  order_discounted_price?: number; // sau cả bundle deal → selling − discounted = giảm giá combo
  escrow_amount?: number; // tiền THỰC về ví (sau mọi cấn trừ)
  // Phí sàn
  commission_fee?: number;
  service_fee?: number;
  seller_transaction_fee?: number;
  credit_card_transaction_fee?: number;
  campaign_fee?: number;
  delivery_seller_protection_fee_premium_amount?: number;
  /** Phí "dịch vụ PiShip" (bảo hiểm giao hàng) — Seller Center VN tách dòng riêng. */
  shipping_seller_protection_fee_amount?: number;
  order_ams_commission_fee?: number; // hoa hồng quảng cáo affiliate (AMS)
  /** Phí quảng cáo tính theo đơn (Pay Per Sale / CPS) — Shopee thêm 29/09/2026:
   * doanh số quy cho quảng cáo / Target ROI, chỉ tính SAU khi đơn hoàn tất, đã
   * trừ sẵn trong escrow_amount. Thư báo ghi "số âm trong Fees & Charges", dấu
   * của trường chưa kiểm trên đơn thật → nơi đọc lấy trị tuyệt đối. */
  pay_per_sale?: number;
  /** Sàn TRÍCH tiền đơn để NẠP VÍ QUẢNG CÁO của shop (shop tự bật trong Quảng cáo
   * Shopee, mức % shop đặt, đã gồm VAT) — đã trừ sẵn trong escrow_amount. Số
   * DƯƠNG. Kiểm prod 10/11/2026: đơn 185.000 đ ước tính 5.994, quyết toán 15.984
   * (= 8 % × 1,08) — một phần chỉ chốt lúc giải ngân. Vế "technical support fee"
   * trong tên là của thị trường khác. → cột Order.adWalletTopup. */
  ads_escrow_top_up_fee_or_technical_support_fee?: number;
  // Voucher / xu
  voucher_from_seller?: number;
  seller_coin_cash_back?: number;
  voucher_from_shopee?: number;
  coins?: number; // xu người mua dùng — sàn hoàn lại cho shop
  /** Sàn GIẢM TRỰC TIẾP vào giá bán và BÙ LẠI cho shop trong escrow — khoản
   * trợ giá sàn DUY NHẤT thực sự vào payout (đối chiếu đơn 260728T943X8PX). */
  shopee_discount?: number;
  original_shopee_discount?: number;
  /** Đơn hoàn: sàn hoàn tiền hàng cho khách (số ÂM) — escrow âm là vì đây. */
  seller_return_refund?: number;
  // Vận chuyển
  estimated_shipping_fee?: number; // cước sàn báo lúc đặt đơn
  actual_shipping_fee?: number;
  buyer_paid_shipping_fee?: number;
  shopee_shipping_rebate?: number;
  shipping_fee_discount_from_3pl?: number;
  final_shipping_fee?: number; // điều chỉnh ship ròng vào payout (có dấu)
  reverse_shipping_fee?: number;
  // Thuế sàn thu hộ. Đơn VN thật (đối chiếu 05/08/2026, đơn 2607303CGEHBCA)
  // KHÔNG dùng escrow_tax/withholding_tax mà tách 2 field VAT/PIT riêng.
  escrow_tax?: number;
  withholding_tax?: number;
  withholding_vat_tax?: number; // Thuế GTGT sàn thu hộ
  withholding_pit_tax?: number; // Thuế TNCN sàn thu hộ
}

export interface ShopeeEscrowDetailData extends ShopeeEnvelope {
  response?: {
    order_sn?: string;
    buyer_user_name?: string;
    return_order_sn_list?: string[];
    order_income?: ShopeeOrderIncome;
  };
}

/** Chi tiết thu nhập ký quỹ của MỘT đơn theo order_sn (read-only). */
export async function getEscrowDetail(
  params: { accessToken: string; shopId: string; orderSn: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEscrowDetailData> {
  return callShopGet<ShopeeEscrowDetailData>(
    SHOPEE_PATHS.escrowDetail,
    params.accessToken,
    params.shopId,
    [["order_sn", params.orderSn]],
    "get_escrow_detail",
    cfg
  );
}

// ---------- Tổng quan thu nhập Seller Center (READ-ONLY) ----------

/**
 * Trạng thái thu nhập Shopee: 1 = Released (đã chi), 2 = Pending (chưa thanh
 * toán). Shop CB mới có 0 = To Release; shop VN (Local) gửi 0 bị error_param.
 */
export type ShopeeIncomeStatus = 0 | 1 | 2;

export interface ShopeeIncomeTotals {
  /** Tổng tiền CHƯA chi (Local: đơn trước ESCROW_PAID) = ô "Chưa thanh toán". */
  pending_amount?: number;
  /** Chỉ shop CB: xếp hàng chi kỳ tới. */
  to_release_amount?: number;
  /** Tổng đã chi về ví. */
  released_amount?: number;
}

export interface ShopeeIncomeOverviewData extends ShopeeEnvelope {
  /** Prod 09/10/2026 (15 gian): total_income nằm TRONG `response`. Ví dụ trong
   *  docs 10/2025 lại đặt ngang hàng error/message — giữ cả hai nhánh, nơi đọc
   *  duy nhất là lib/pending-income.ts (shopeePendingAmount). */
  response?: {
    latest_payout_date?: string;
    total_income?: ShopeeIncomeTotals;
  };
  total_income?: ShopeeIncomeTotals;
}

/** GET get_income_overview — một call/gian, trả tổng theo trạng thái. */
export async function getIncomeOverview(
  params: { accessToken: string; shopId: string; incomeStatus?: ShopeeIncomeStatus },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeIncomeOverviewData> {
  const extra: Array<[string, string | number]> =
    params.incomeStatus == null ? [] : [["income_status", params.incomeStatus]];
  return callShopGet<ShopeeIncomeOverviewData>(
    SHOPEE_PATHS.incomeOverview,
    params.accessToken,
    params.shopId,
    extra,
    "get_income_overview",
    cfg
  );
}

export interface ShopeeIncomeDetailItem {
  order_sn?: string;
  payment_method?: string;
  description?: string; // "Order Income" / "Adjustment"…
  status?: string; // chuỗi mô tả theo ngôn ngữ shop
  currency?: string;
  estimated_escrow_amount?: number; // Pending
  estimated_payout_time?: number; // epoch giây, Pending
  to_release_amount?: number; // CB
  released_amount?: number; // Released
  actual_payout_time?: number; // epoch giây, Released
  creation_date?: number; // epoch giây
}

/**
 * Prod 09/10/2026: danh sách nằm THẲNG ở `response.list` (docs ghi
 * income_detail_list.list — sai). Gian ít đơn: Σ estimated_escrow_amount của
 * list = đúng pending_amount. Trang kế (`next_page.cursor` theo docs) CHƯA thấy
 * trong response thật — gian >50 đơn Pending chưa kiểm.
 */
export interface ShopeeIncomeDetailData extends ShopeeEnvelope {
  response?: {
    list?: ShopeeIncomeDetailItem[];
    next_page?: { cursor?: string; page_size?: number };
  };
}

/**
 * GET get_income_detail — từng đơn trong một trạng thái thu nhập. date_from/
 * date_to bắt buộc gửi nhưng chỉ có nghĩa với Released (≤14 ngày); Pending trả
 * MỌI đơn đang chờ. Cursor: "" trang đầu; sàn trả rỗng/không trả = hết.
 */
export async function getIncomeDetail(
  params: {
    accessToken: string;
    shopId: string;
    incomeStatus: ShopeeIncomeStatus;
    dateFrom: string; // YYYY-MM-DD
    dateTo: string; // YYYY-MM-DD
    cursor?: string;
    pageSize?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeIncomeDetailData> {
  return callShopGet<ShopeeIncomeDetailData>(
    SHOPEE_PATHS.incomeDetail,
    params.accessToken,
    params.shopId,
    [
      ["income_status", params.incomeStatus],
      ["date_from", params.dateFrom],
      ["date_to", params.dateTo],
      ["cursor", params.cursor ?? ""],
      ["page_size", params.pageSize ?? 50],
    ],
    "get_income_detail",
    cfg
  );
}

// ---------- Ví sàn (READ-ONLY) ----------

/** Một dòng giao dịch ví Shopee (rút tiền / giải ngân / phí…). */
export interface ShopeeWalletTxn {
  transaction_id?: number | string;
  status?: string; // vd COMPLETED / SUCCESS / PENDING / FAILED
  amount?: number; // âm/dương tuỳ money_flow; ta lấy trị tuyệt đối cho lệnh rút
  transaction_type?: string; // vd WITHDRAWAL_CREATED / WITHDRAWAL_COMPLETED
  create_time?: number; // epoch giây
  reason?: string;
  /// SỐ DƯ VÍ ngay SAU giao dịch này — Shopee không có API số dư riêng, nên
  /// current_balance của giao dịch MỚI NHẤT chính là số dư ví thật hiện tại.
  current_balance?: number;
  money_flow?: string; // MONEY_IN / MONEY_OUT
}

export interface ShopeeWalletTxnData extends ShopeeEnvelope {
  response?: { transaction_list?: ShopeeWalletTxn[]; more?: boolean };
}

export interface WalletTxnParams {
  accessToken: string;
  shopId: string;
  /** Khoảng thời gian (epoch giây) — Shopee giới hạn cửa sổ, chia lô ở tầng sync. */
  createTimeFrom: number;
  createTimeTo: number;
  pageNo?: number;
  pageSize?: number;
}

/**
 * Lấy LỊCH SỬ GIAO DỊCH VÍ (read-only). Dùng để đối soát dòng tiền rút về ngân
 * hàng. KHÔNG thực hiện bất kỳ thao tác chuyển tiền nào — chỉ đọc.
 */
export async function getWalletTransactionList(
  params: WalletTxnParams,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeWalletTxnData> {
  return callShopGet<ShopeeWalletTxnData>(
    SHOPEE_PATHS.walletTransactionList,
    params.accessToken,
    params.shopId,
    [
      // Trần page_size của endpoint này là 40 (nhỏ hơn các API khác) — truyền
      // quá trần sàn trả lỗi tham số, từng làm cron rút ví câm lặng 0 bản ghi.
      ["page_no", params.pageNo ?? 0],
      ["page_size", Math.min(params.pageSize ?? 40, 40)],
      ["create_time_from", params.createTimeFrom],
      ["create_time_to", params.createTimeTo],
    ],
    "get_wallet_transaction_list",
    cfg
  );
}

// ---------- Chi phí quảng cáo (Ads API, READ-ONLY) ----------

/** Một ngày hiệu suất quảng cáo CPC toàn shop — chỉ quan tâm expense (chi tiêu). */
export interface ShopeeAdsDailyPerformance {
  date?: string; // "DD-MM-YYYY"
  expense?: number;
  impression?: number;
  clicks?: number;
  broad_gmv?: number;
  direct_gmv?: number;
}

export interface ShopeeAdsDailyPerfData extends ShopeeEnvelope {
  // Shopee từng trả cả dạng mảng thẳng lẫn dạng bọc — parse phòng thủ ở tầng sync.
  response?:
    | ShopeeAdsDailyPerformance[]
    | { performance_list?: ShopeeAdsDailyPerformance[] };
}

export interface AdsDailyPerfParams {
  accessToken: string;
  shopId: string;
  /** Định dạng Shopee yêu cầu: "DD-MM-YYYY". */
  startDate: string;
  endDate: string;
}

/**
 * Lấy CHI TIÊU QUẢNG CÁO CPC toàn shop theo ngày (read-only). Ads API có thể
 * cần bật quyền riêng trên Console — lỗi permission ném ra để tầng sync log.
 */
export async function getAdsDailyPerformance(
  params: AdsDailyPerfParams,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsDailyPerfData> {
  return callShopGet<ShopeeAdsDailyPerfData>(
    SHOPEE_PATHS.adsAllCpcDaily,
    params.accessToken,
    params.shopId,
    [
      ["start_date", params.startDate],
      ["end_date", params.endDate],
    ],
    "get_all_cpc_ads_daily_performance",
    cfg
  );
}

// ---------- Trợ lý quảng cáo (Ads API cấp campaign, READ-ONLY) ----------
//
// GĐ1 chỉ dùng nhóm ĐỌC: danh sách campaign + cấu hình + hiệu suất ngày/giờ +
// số dư ví ads. Docs Shopee từng trả response lúc là object lúc là mảng bọc
// shop_id (đa shop) → mọi kiểu dưới đây khai phòng thủ, tầng sync tự bóc.

/** Một campaign trong danh sách id (chưa có tên — tên nằm ở setting_info). */
export interface ShopeeAdsCampaignRef {
  campaign_id?: number;
  ad_type?: string; // "auto" | "manual"
}

export interface ShopeeAdsCampaignIdListData extends ShopeeEnvelope {
  response?: {
    shop_id?: number;
    region?: string;
    has_next_page?: boolean;
    campaign_list?: ShopeeAdsCampaignRef[];
  };
}

/** DS campaign_id quảng cáo sản phẩm (phân trang offset/limit, ad_type "all"). */
export async function getAdsCampaignIdList(
  params: {
    accessToken: string;
    shopId: string;
    adType?: string; // "" | "all" | "auto" | "manual"
    offset?: number;
    limit?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsCampaignIdListData> {
  return callShopGet<ShopeeAdsCampaignIdListData>(
    SHOPEE_PATHS.adsCampaignIdList,
    params.accessToken,
    params.shopId,
    [
      ["ad_type", params.adType ?? "all"],
      ["offset", params.offset ?? 0],
      ["limit", params.limit ?? 100],
    ],
    "get_product_level_campaign_id_list",
    cfg
  );
}

/** Cấu hình chung của một campaign (info_type 1). */
export interface ShopeeAdsCampaignCommonInfo {
  ad_type?: string; // "auto" | "manual"
  ad_name?: string;
  campaign_status?: string; // ongoing | scheduled | ended | paused | deleted | closed
  bidding_method?: string; // "auto" | "manual"
  campaign_placement?: string; // search | discovery | all
  campaign_budget?: number; // 0 = không giới hạn
  campaign_duration?: { start_time?: number; end_time?: number }; // epoch giây, end 0 = không hẹn
  item_id_list?: number[];
}

/** ĐỢT C — info_type 2 (docs đọc 24/09): từ khóa đã chọn + vị trí Khám phá của campaign đấu thầu thủ công. */
export interface ShopeeAdsManualBiddingInfo {
  enhanced_cpc?: boolean;
  selected_keywords?: Array<{
    keyword?: string;
    /** deleted | normal | reserved | blacklist */
    status?: string;
    /** exact | broad */
    match_type?: string;
    bid_price_per_click?: number;
  }>;
  discovery_ads_locations?: Array<{
    /** daily_discover | you_may_also_like */
    location?: string;
    /** active | inactive */
    status?: string;
    bid_price?: number;
  }>;
}

export interface ShopeeAdsCampaignSettingEntry {
  campaign_id?: number;
  common_info?: ShopeeAdsCampaignCommonInfo;
  /** info_type 2 — chỉ có khi hỏi "2" trong info_type_list. */
  manual_bidding_info?: ShopeeAdsManualBiddingInfo;
  auto_bidding_info?: { roas_target?: number };
}

export interface ShopeeAdsCampaignSettingData extends ShopeeEnvelope {
  response?: {
    shop_id?: number;
    region?: string;
    campaign_list?: ShopeeAdsCampaignSettingEntry[];
  };
}

/** Cấu hình campaign theo lô ≤100 id. info_type_list "1,3" = common + ROAS target. */
export async function getAdsCampaignSettingInfo(
  params: {
    accessToken: string;
    shopId: string;
    campaignIds: Array<number | string>; // ≤100 — caller tự chia lô
    infoTypeList?: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsCampaignSettingData> {
  return callShopGet<ShopeeAdsCampaignSettingData>(
    SHOPEE_PATHS.adsCampaignSettingInfo,
    params.accessToken,
    params.shopId,
    [
      ["info_type_list", params.infoTypeList ?? "1,3"],
      ["campaign_id_list", params.campaignIds.join(",")],
    ],
    "get_product_level_campaign_setting_info",
    cfg
  );
}

/** Một điểm hiệu suất ngày (hoặc giờ — thêm trường hour) của campaign. */
export interface ShopeeAdsCampaignMetricPoint {
  date?: string; // "DD-MM-YYYY"
  hour?: number; // 0-23, chỉ có ở API theo giờ
  impression?: number;
  clicks?: number;
  ctr?: number;
  expense?: number;
  broad_gmv?: number;
  broad_order?: number;
  broad_order_amount?: number; // số SẢN PHẨM đã bán (broad) — Seller Center "Sản phẩm đã bán"
  broad_roi?: number;
  direct_gmv?: number;
  direct_order?: number;
  direct_order_amount?: number;
  direct_roi?: number;
  cr?: number;
  cpc?: number;
}

export interface ShopeeAdsCampaignPerfEntry {
  campaign_id?: number;
  ad_type?: string;
  campaign_placement?: string;
  ad_name?: string;
  metrics_list?: ShopeeAdsCampaignMetricPoint[];
}

/** Response hiệu suất: docs mô tả dạng MẢNG bọc theo shop — khai cả hai kiểu. */
export interface ShopeeAdsCampaignPerfData extends ShopeeEnvelope {
  response?:
    | Array<{ shop_id?: number; region?: string; campaign_list?: ShopeeAdsCampaignPerfEntry[] }>
    | { shop_id?: number; region?: string; campaign_list?: ShopeeAdsCampaignPerfEntry[] };
}

/** Hiệu suất THEO NGÀY của từng campaign (lô ≤100 id, cửa sổ start→end). */
export async function getAdsCampaignDailyPerformance(
  params: {
    accessToken: string;
    shopId: string;
    campaignIds: Array<number | string>; // ≤100 — caller tự chia lô
    startDate: string; // "DD-MM-YYYY"
    endDate: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsCampaignPerfData> {
  return callShopGet<ShopeeAdsCampaignPerfData>(
    SHOPEE_PATHS.adsCampaignDailyPerf,
    params.accessToken,
    params.shopId,
    [
      ["start_date", params.startDate],
      ["end_date", params.endDate],
      ["campaign_id_list", params.campaignIds.join(",")],
    ],
    "get_product_campaign_daily_performance",
    cfg
  );
}

export interface ShopeeAdsTotalBalanceData extends ShopeeEnvelope {
  response?: { total_balance?: number; data_timestamp?: number };
}

/**
 * GĐ3 — sửa Manual Product Ads (pause / resume / change_roas_target…).
 * Trả NGUYÊN VĂN envelope (KHÔNG ensureOk) — caller tự đọc error/message để
 * ghi sổ AdsActionLog kèm lỗi sàn nguyên văn. reference_id chống double-fire
 * phía sàn (sàn từ chối reference trùng → mỗi lệnh một mã).
 */
export async function editManualProductAdsRaw(
  params: {
    accessToken: string;
    shopId: string;
    campaignId: number | string;
    /** Enum xác minh docs 14/09: start|pause|resume|stop|delete|change_budget|
     *  change_duration|change_smart_creative|change_location|change_enhanced_cpc|
     *  change_roas_target. */
    editAction: string;
    referenceId: string;
    /** Kèm khi editAction = change_roas_target (Shopee lấy 1 số lẻ). */
    roasTarget?: number;
    /** Kèm khi editAction = change_budget — docs (đọc 24/09): tham số `budget` float =
     *  ngân sách NGÀY; sàn tự chặn mức không hợp lệ (ads.campaign.error_daily_budget_range). */
    budget?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: unknown }> {
  const path = SHOPEE_PATHS.adsEditManualProductAds;
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(
    cfg.partnerKey,
    cfg.partnerId,
    path,
    timestamp,
    params.accessToken,
    params.shopId
  );
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: params.accessToken,
    shop_id: params.shopId,
    sign,
  }).toString();
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      reference_id: params.referenceId,
      campaign_id: Number(params.campaignId),
      edit_action: params.editAction,
      ...(params.roasTarget != null ? { roas_target: params.roasTarget } : {}),
      ...(params.budget != null ? { budget: params.budget } : {}),
    }),
  });
  // HTTP 429 có thể không kèm thân JSON — trả envelope lỗi để executor nhận ra
  // "gọi quá nhịp" (thử lại ở xung kế) thay vì vỡ ở res.json(). Thân có mã
  // ads.rate_limit.* thì giữ nguyên văn mã đó.
  if (res.status === 429) {
    const { envelope, text } = await readRateLimitBody(res);
    return envelope?.error ? envelope : { error: "HTTP 429", message: text.slice(0, 200) };
  }
  return (await res.json()) as ShopeeEnvelope & { response?: unknown };
}

// ---------- ĐỢT D — TÍN HIỆU THỊ TRƯỜNG cho Gợi ý chạy ads (READ-ONLY, 17/09/2026) ----------
// Field theo docs open.shopee.com đọc 17/09; shape thật xác nhận bằng route probe
// trước khi tin — các hàm *Raw trả nguyên envelope để probe in ra.

export interface ShopeeItemExtraInfo {
  item_id: number;
  sale?: number;
  views?: number;
  likes?: number;
  rating_star?: number;
  comment_count?: number;
}

/** Lượt bán / lượt xem / sao / số đánh giá của nhiều item (≤50 id/lần) — app CHÍNH. */
export async function getItemExtraInfoRaw(
  accessToken: string,
  shopId: string,
  itemIds: Array<number | string>,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: { item_list?: ShopeeItemExtraInfo[] } }> {
  return callShopGet(
    SHOPEE_PATHS.itemExtraInfo,
    accessToken,
    shopId,
    [["item_id_list", itemIds.join(",")]],
    "get_item_extra_info",
    cfg
  );
}

export interface ShopeeAdsRecommendedItem {
  item_id: number;
  item_status_list?: string[];
  sku_tag_list?: string[];
  ongoing_ad_type_list?: string[];
}

export async function getAdsRecommendedItemListRaw(
  params: { accessToken: string; shopId: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: ShopeeAdsRecommendedItem[] | { item_list?: ShopeeAdsRecommendedItem[] } }> {
  return callShopGet(SHOPEE_PATHS.adsRecommendedItemList, params.accessToken, params.shopId, [], "get_recommended_item_list", cfg);
}

export interface ShopeeRoiBound {
  value?: number;
  percentile?: number;
}

export async function getAdsRecommendedRoiTargetRaw(
  params: { accessToken: string; shopId: string; itemId: string | number; referenceId: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: { lower_bound?: ShopeeRoiBound; exact?: ShopeeRoiBound; upper_bound?: ShopeeRoiBound } }> {
  return callShopGet(
    SHOPEE_PATHS.adsRecommendedRoiTarget,
    params.accessToken,
    params.shopId,
    [
      ["reference_id", params.referenceId],
      ["item_id", String(params.itemId)],
    ],
    "get_product_recommended_roi_target",
    cfg
  );
}

export async function getAdsBudgetSuggestionRaw(
  params: { accessToken: string; shopId: string; itemId: string | number; referenceId: string; roasTarget: number },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: { budget?: { recommended_budget?: number; min_budget?: number; max_budget?: number } } }> {
  return callShopGet(
    SHOPEE_PATHS.adsBudgetSuggestion,
    params.accessToken,
    params.shopId,
    [
      ["reference_id", params.referenceId],
      ["product_selection", "manual"],
      ["campaign_placement", "all"],
      ["bidding_method", "auto"],
      ["roas_target", String(params.roasTarget)],
      ["item_id", String(params.itemId)],
    ],
    "get_create_product_ad_budget_suggestion",
    cfg
  );
}

export interface ShopeeSuggestedKeyword {
  keyword?: string;
  quality_score?: number;
  search_volume?: number;
  suggested_bid?: number;
}

export async function getAdsRecommendedKeywordListRaw(
  params: {
    accessToken: string;
    shopId: string;
    itemId: string | number;
    /** Docs: "keyword seller typed in the manually add keyword window" — không kèm thì sàn chỉ trả
     *  nhóm "highly recommended" (probe ANO 17/09 trả rỗng); đợt C gọi lại kèm chữ đầu tên SP. */
    inputKeyword?: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: { suggested_keywords?: ShopeeSuggestedKeyword[] } }> {
  return callShopGet(
    SHOPEE_PATHS.adsRecommendedKeywordList,
    params.accessToken,
    params.shopId,
    [
      ["item_id", String(params.itemId)],
      ...(params.inputKeyword ? ([["input_keyword", params.inputKeyword]] as Array<[string, string]>) : []),
    ],
    "get_recommended_keyword_list",
    cfg
  );
}

/**
 * ĐỢT D — TẠO Manual Product Ads cho MỘT sản phẩm (docs v2.ads.create_manual_product_ads).
 * Trả NGUYÊN VĂN envelope như editManualProductAdsRaw — caller ghi sổ + đọc lỗi sàn.
 * Hubsell chỉ dùng đấu thầu tự động theo roas_target (không gửi từ khóa/vị trí).
 */
export async function createManualProductAdsRaw(
  params: {
    accessToken: string;
    shopId: string;
    referenceId: string;
    itemId: string | number;
    budget: number;
    /** "DD-MM-YYYY" — không hẹn ngày tắt thì start phải là hôm nay. */
    startDate: string;
    biddingMethod: "auto" | "manual";
    roasTarget?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: unknown }> {
  const path = SHOPEE_PATHS.adsCreateManualProductAds;
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(cfg.partnerKey, cfg.partnerId, path, timestamp, params.accessToken, params.shopId);
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: params.accessToken,
    shop_id: params.shopId,
    sign,
  }).toString();
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      reference_id: params.referenceId,
      budget: params.budget,
      start_date: params.startDate,
      end_date: "",
      bidding_method: params.biddingMethod,
      item_id: Number(params.itemId),
      ...(params.roasTarget != null ? { roas_target: params.roasTarget } : {}),
    }),
  });
  return (await res.json()) as ShopeeEnvelope & { response?: unknown };
}

export interface ShopeeAdsShopToggleData extends ShopeeEnvelope {
  response?: { data_timestamp?: number; auto_top_up?: boolean; campaign_surge?: boolean };
}

/** ĐỢT B — cờ cấp shop (docs get_shop_toggle_info, đọc 24/09): ví có TỰ NẠP không. */
export async function getAdsShopToggleInfo(
  params: { accessToken: string; shopId: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsShopToggleData> {
  return callShopGet<ShopeeAdsShopToggleData>(
    SHOPEE_PATHS.adsShopToggleInfo,
    params.accessToken,
    params.shopId,
    [],
    "get_shop_toggle_info",
    cfg
  );
}

// ---------- GMS = GMV Max cấp shop (đọc) ----------

export interface ShopeeGmsEligibilityData extends ShopeeEnvelope {
  response?: {
    is_eligible?: boolean;
    /** active_campaign (ĐANG có GMS) | not_whitelisted | not_have_enough_sku | exclusive_with_other_campaign */
    reason?: string;
  };
}

/** Báo cáo GMS (cấp chiến dịch hoặc từng SP) — cùng bộ trường như docs 24/09. */
export interface ShopeeGmsReport {
  expense?: number;
  impression?: number;
  clicks?: number;
  broad_gmv?: number;
  broad_order?: number;
  broad_order_amount?: number;
  broad_roi?: number;
  broad_cir?: number;
  direct_gmv?: number;
  direct_order?: number;
  direct_order_amount?: number;
  direct_roi?: number;
  direct_cir?: number;
  cpc?: number;
  cpdc?: number;
  cr?: number;
  direct_cr?: number;
}

export interface ShopeeGmsCampaignPerfData extends ShopeeEnvelope {
  response?: { campaign_id?: number; report?: ShopeeGmsReport };
}

export interface ShopeeGmsItemPerfData extends ShopeeEnvelope {
  response?: {
    campaign_id?: number;
    result_list?: Array<{ item_id?: number; report?: ShopeeGmsReport }>;
    total?: number;
    has_next_page?: boolean;
  };
}

/** Shop có được tạo GMS không — reason "active_campaign" = shop ĐANG chạy GMS (cách duy nhất biết qua API). */
export async function checkGmsEligibility(
  params: { accessToken: string; shopId: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeGmsEligibilityData> {
  return callShopGet<ShopeeGmsEligibilityData>(
    SHOPEE_PATHS.adsGmsEligibility,
    params.accessToken,
    params.shopId,
    [],
    "check_create_gms_product_campaign_eligibility",
    cfg
  );
}

/**
 * Hiệu suất GMS theo KHOẢNG ngày ("DD-MM-YYYY", start ≠ end, ≤ 1 tháng, lùi ≤ 6 tháng).
 * campaign_id bỏ trống = chiến dịch GMS hiện có của shop (docs: "provide if available").
 */
export async function getGmsCampaignPerformance(
  params: { accessToken: string; shopId: string; startDate: string; endDate: string; campaignId?: number | string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeGmsCampaignPerfData> {
  return callShopPost<ShopeeGmsCampaignPerfData>(
    SHOPEE_PATHS.adsGmsCampaignPerf,
    params.accessToken,
    params.shopId,
    {
      start_date: params.startDate,
      end_date: params.endDate,
      ...(params.campaignId != null ? { campaign_id: Number(params.campaignId) } : {}),
    },
    "get_gms_campaign_performance",
    cfg
  );
}

/** Hiệu suất TỪNG SP trong GMS (chỉ SP có số), phân trang ≤100, sắp theo item_id. */
export async function getGmsItemPerformance(
  params: {
    accessToken: string;
    shopId: string;
    startDate: string;
    endDate: string;
    campaignId?: number | string;
    offset?: number;
    limit?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeGmsItemPerfData> {
  return callShopPost<ShopeeGmsItemPerfData>(
    SHOPEE_PATHS.adsGmsItemPerf,
    params.accessToken,
    params.shopId,
    {
      start_date: params.startDate,
      end_date: params.endDate,
      offset: params.offset ?? 0,
      limit: Math.min(100, params.limit ?? 100),
      ...(params.campaignId != null ? { campaign_id: Number(params.campaignId) } : {}),
    },
    "get_gms_item_performance",
    cfg
  );
}

// ---------- GMS = GMV Max cấp shop (GHI, 25/09/2026) ----------
// Trả NGUYÊN VĂN envelope (kể cả lỗi) như create/editManualProductAdsRaw — caller ghi sổ + đọc mã lỗi sàn
// (ads.campaign.error_daily_budget_range, ads_error_not_whitelisted_for_product_gms,
// ads.campaign.invalid_start_date, ads_error_product_gms_campaign_not_found…).

async function postShopRaw(
  path: string,
  accessToken: string,
  shopId: string,
  body: Record<string, unknown>,
  cfg: ShopeeConfig
): Promise<ShopeeEnvelope & { response?: unknown }> {
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(cfg.partnerKey, cfg.partnerId, path, timestamp, accessToken, shopId);
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: accessToken,
    shop_id: shopId,
    sign,
  }).toString();
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as ShopeeEnvelope & { response?: unknown };
}

/** Tạo GMS (mỗi gian tối đa MỘT). Không hẹn ngày tắt thì start_date PHẢI là hôm nay (giờ VN). */
export async function createGmsProductCampaignRaw(
  params: {
    accessToken: string;
    shopId: string;
    referenceId: string;
    /** "DD-MM-YYYY" */
    startDate: string;
    endDate?: string;
    dailyBudget: number;
    /** undefined/0 = Auto Bidding; >0 = Custom ROAS (sàn lấy 1 số lẻ). */
    roasTarget?: number;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: { campaign_id?: number } }> {
  return postShopRaw(
    SHOPEE_PATHS.adsGmsCreateCampaign,
    params.accessToken,
    params.shopId,
    {
      reference_id: params.referenceId,
      start_date: params.startDate,
      ...(params.endDate ? { end_date: params.endDate } : {}),
      daily_budget: params.dailyBudget,
      ...(params.roasTarget != null ? { roas_target: params.roasTarget } : {}),
    },
    cfg
  ) as Promise<ShopeeEnvelope & { response?: { campaign_id?: number } }>;
}

/** Sửa GMS: pause | resume | start | change_budget (daily_budget) | change_roas_target (roas_target) | change_duration. */
export async function editGmsProductCampaignRaw(
  params: {
    accessToken: string;
    shopId: string;
    referenceId: string;
    campaignId?: number | string | null;
    editAction: string;
    dailyBudget?: number;
    roasTarget?: number;
    startDate?: string;
    endDate?: string;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: unknown }> {
  return postShopRaw(
    SHOPEE_PATHS.adsGmsEditCampaign,
    params.accessToken,
    params.shopId,
    {
      reference_id: params.referenceId,
      ...(params.campaignId != null && params.campaignId !== "" ? { campaign_id: Number(params.campaignId) } : {}),
      edit_action: params.editAction,
      ...(params.dailyBudget != null ? { daily_budget: params.dailyBudget } : {}),
      ...(params.roasTarget != null ? { roas_target: params.roasTarget } : {}),
      ...(params.startDate ? { start_date: params.startDate } : {}),
      ...(params.endDate ? { end_date: params.endDate } : {}),
    },
    cfg
  );
}

/** Loại SP khỏi GMS (remove) / đưa lại (add) — ≤30 item_id một lần. */
export async function editGmsItemProductCampaignRaw(
  params: {
    accessToken: string;
    shopId: string;
    campaignId?: number | string | null;
    editAction: "add" | "remove";
    itemIds: Array<number | string>;
  },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeEnvelope & { response?: unknown }> {
  return postShopRaw(
    SHOPEE_PATHS.adsGmsEditItems,
    params.accessToken,
    params.shopId,
    {
      ...(params.campaignId != null && params.campaignId !== "" ? { campaign_id: Number(params.campaignId) } : {}),
      edit_action: params.editAction,
      item_id_list: params.itemIds.slice(0, 30).map((id) => Number(id)),
    },
    cfg
  );
}

export interface ShopeeGmsDeletedItemsData extends ShopeeEnvelope {
  response?: { campaign_id?: number; item_id_list?: number[]; total?: number; has_next_page?: boolean };
}

/** SP seller đã LOẠI khỏi GMS (đọc, phân trang ≤100). Ném lỗi khi sàn báo lỗi như các hàm đọc khác. */
export async function listGmsUserDeletedItems(
  params: { accessToken: string; shopId: string; offset?: number; limit?: number },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeGmsDeletedItemsData> {
  return callShopPost<ShopeeGmsDeletedItemsData>(
    SHOPEE_PATHS.adsGmsDeletedItems,
    params.accessToken,
    params.shopId,
    { offset: params.offset ?? 0, limit: Math.min(100, params.limit ?? 100) },
    "list_gms_user_deleted_item",
    cfg
  );
}

/** Số dư ví quảng cáo real-time (read-only) — cảnh báo sắp hết tiền ads. */
export async function getAdsTotalBalance(
  params: { accessToken: string; shopId: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeAdsTotalBalanceData> {
  return callShopGet<ShopeeAdsTotalBalanceData>(
    SHOPEE_PATHS.adsTotalBalance,
    params.accessToken,
    params.shopId,
    [],
    "get_total_balance",
    cfg
  );
}

// ============================================================
// SẮP XẾP VẬN CHUYỂN + VẬN ĐƠN (Logistics API — GHI, 04/09/2026)
//
// Đây là nhóm endpoint GHI đầu tiên của Shopee ngoài update_stock/ads. ship_order
// KHÔNG hoàn tác được: seller bấm nhầm là kiện đó đã "chờ shipper" trên sàn.
// Mọi lời gọi đi qua services/fulfillment/shopee.ts — route không gọi thẳng.
// ============================================================

export interface ShopeePickupTimeSlot {
  /** Ngày lấy hàng (Unix giây, 00:00 giờ địa phương). */
  date?: number;
  /** Khung giờ dạng chữ sàn trả ("9:00-18:00"). */
  time_text?: string;
  pickup_time_id?: string;
  flags?: string[];
}

export interface ShopeePickupAddress {
  address_id: number;
  region?: string;
  state?: string;
  city?: string;
  district?: string;
  town?: string;
  address?: string;
  zipcode?: string;
  /** Cờ sàn gắn cho địa chỉ: DEFAULT_ADDRESS / PICKUP_ADDRESS / RETURN_ADDRESS. */
  address_flag?: string[];
  time_slot_list?: ShopeePickupTimeSlot[];
}

export interface ShopeeDropoffBranch {
  branch_id: number;
  region?: string;
  state?: string;
  city?: string;
  district?: string;
  town?: string;
  address?: string;
  zipcode?: string;
}

/**
 * Tham số sắp xếp vận chuyển của MỘT đơn. `info_needed` cho biết phương thức
 * nào khả dụng (có khoá = được phép) và cần điền trường gì:
 *   pickup: ["address_id","pickup_time_id"] · dropoff: [] hoặc ["branch_id"…]
 */
export interface ShopeeShippingParameter {
  info_needed?: { pickup?: string[]; dropoff?: string[]; non_integrated?: string[] };
  pickup?: { address_list?: ShopeePickupAddress[] };
  dropoff?: {
    branch_list?: ShopeeDropoffBranch[];
    slug_list?: { slug?: string; slug_name?: string }[];
  };
}

interface ShopeeShippingParameterData extends ShopeeEnvelope {
  response?: ShopeeShippingParameter;
}

/** Tham số sắp xếp vận chuyển cho một đơn (địa chỉ lấy hàng, khung giờ, bưu cục). */
export async function getShippingParameter(
  accessToken: string,
  shopId: string,
  orderSn: string,
  packageNumber?: string | null,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeShippingParameter> {
  const data = await callShopGet<ShopeeShippingParameterData>(
    SHOPEE_PATHS.shippingParameter,
    accessToken,
    shopId,
    [["order_sn", orderSn], ...(packageNumber ? [["package_number", packageNumber] as [string, string]] : [])],
    "get_shipping_parameter",
    cfg
  );
  return data.response ?? {};
}

export interface ShopeeShipOrderBody {
  order_sn: string;
  package_number?: string;
  pickup?: { address_id: number; pickup_time_id?: string };
  dropoff?: { branch_id?: number; sender_real_name?: string; tracking_number?: string; slug?: string };
  non_integrated?: { tracking_number?: string };
}

/**
 * Sắp xếp vận chuyển (READY_TO_SHIP → PROCESSED). Thành công = envelope không
 * có error; sàn cấp mã vận đơn sau đó (get_tracking_number có thể trống vài giây).
 */
export async function shipOrder(
  accessToken: string,
  shopId: string,
  body: ShopeeShipOrderBody,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<void> {
  await callShopPost<ShopeeEnvelope>(
    SHOPEE_PATHS.shipOrder,
    accessToken,
    shopId,
    body as unknown as Record<string, unknown>,
    "ship_order",
    cfg
  );
}

export type ShopeeShippingDocumentType =
  | "NORMAL_AIR_WAYBILL"
  | "THERMAL_AIR_WAYBILL"
  | "NORMAL_JOB_AIR_WAYBILL"
  | "THERMAL_JOB_AIR_WAYBILL";

export interface ShopeeDocumentParameterRow {
  order_sn: string;
  package_number?: string;
  suggest_shipping_document_type?: string;
  selectable_shipping_document_type?: string[];
  fail_error?: string;
  fail_message?: string;
}

interface ShopeeDocumentParameterData extends ShopeeEnvelope {
  response?: { result_list?: ShopeeDocumentParameterRow[] };
}

/** Loại vận đơn khả dụng/khuyến nghị cho từng đơn (≤50 đơn/lần). */
export async function getShippingDocumentParameter(
  accessToken: string,
  shopId: string,
  orders: { order_sn: string; package_number?: string }[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeDocumentParameterRow[]> {
  const data = await callShopPost<ShopeeDocumentParameterData>(
    SHOPEE_PATHS.shippingDocumentParameter,
    accessToken,
    shopId,
    { order_list: orders },
    "get_shipping_document_parameter",
    cfg
  );
  return data.response?.result_list ?? [];
}

export interface ShopeeDocumentResultRow {
  order_sn: string;
  package_number?: string;
  /** READY / PROCESSING / FAILED */
  status?: string;
  fail_error?: string;
  fail_message?: string;
}

interface ShopeeDocumentResultData extends ShopeeEnvelope {
  response?: { result_list?: ShopeeDocumentResultRow[] };
}

/** Yêu cầu sàn dựng file vận đơn (bất đồng bộ; ≤50 đơn/lần). */
export async function createShippingDocument(
  accessToken: string,
  shopId: string,
  orders: {
    order_sn: string;
    package_number?: string;
    tracking_number?: string;
    shipping_document_type?: ShopeeShippingDocumentType | string;
  }[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeDocumentResultRow[]> {
  const data = await callShopPost<ShopeeDocumentResultData>(
    SHOPEE_PATHS.createShippingDocument,
    accessToken,
    shopId,
    { order_list: orders },
    "create_shipping_document",
    cfg
  );
  return data.response?.result_list ?? [];
}

/** Trạng thái dựng file vận đơn của từng đơn. */
export async function getShippingDocumentResult(
  accessToken: string,
  shopId: string,
  orders: {
    order_sn: string;
    package_number?: string;
    shipping_document_type?: ShopeeShippingDocumentType | string;
  }[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeDocumentResultRow[]> {
  const data = await callShopPost<ShopeeDocumentResultData>(
    SHOPEE_PATHS.shippingDocumentResult,
    accessToken,
    shopId,
    { order_list: orders },
    "get_shipping_document_result",
    cfg
  );
  return data.response?.result_list ?? [];
}

/**
 * Tải file vận đơn PDF. Khác mọi endpoint khác: thành công trả BINARY
 * (application/pdf), lỗi mới trả JSON — nên không đi qua callShopPost.
 */
export async function downloadShippingDocument(
  accessToken: string,
  shopId: string,
  documentType: ShopeeShippingDocumentType | string,
  orders: { order_sn: string; package_number?: string }[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<Buffer> {
  const path = SHOPEE_PATHS.downloadShippingDocument;
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = signShop(cfg.partnerKey, cfg.partnerId, path, timestamp, accessToken, shopId);
  const qs = new URLSearchParams({
    partner_id: cfg.partnerId,
    timestamp: String(timestamp),
    access_token: accessToken,
    shop_id: shopId,
    sign,
  }).toString();
  const res = await platformFetch("SHOPEE", `${cfg.apiBase}${path}?${qs}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ shipping_document_type: documentType, order_list: orders }),
  });
  const contentType = res.headers.get("content-type") ?? "";
  const buf = Buffer.from(await res.arrayBuffer());
  // PDF bắt đầu bằng "%PDF" — kiểm cả nội dung phòng sàn trả content-type lạ
  if (contentType.includes("pdf") || buf.subarray(0, 4).toString("latin1") === "%PDF") {
    return buf;
  }
  let json: ShopeeEnvelope = {};
  try {
    json = JSON.parse(buf.toString("utf8")) as ShopeeEnvelope;
  } catch {
    throw new Error(`Shopee download_shipping_document trả dữ liệu lạ (${contentType || "không rõ"})`);
  }
  ensureOk(json, "download_shipping_document");
  throw new Error("Shopee download_shipping_document không trả file PDF");
}

// ============================================================
// SẮP XẾP VẬN CHUYỂN THEO MẺ — bộ "mass" API (docs 14/10/2026)
//
// Đi theo MÃ KIỆN (package_number, lấy từ get_order_detail field package_list),
// tối đa 50 kiện/lần, các kiện phải CÙNG product_location_id (kho) + CÙNG
// logistics_channel_id (kênh vận chuyển — do người mua chọn lúc đặt). Adapter
// gom nhóm trước khi gọi. Mọi hàm trả success_list/fail_list theo từng kiện,
// envelope error chỉ khi cả mẻ hỏng (sai tham số, token…).
// ============================================================

/** Kiện của một đơn trong get_order_detail (response_optional_fields=package_list). */
export interface ShopeeOrderPackage {
  package_number?: string;
  logistics_status?: string;
  logistics_channel_id?: number;
  shipping_carrier?: string;
  item_list?: { item_id?: number; model_id?: number; product_location_id?: string }[];
  group_shipment_id?: number;
}

interface ShopeeOrderPackagesData extends ShopeeEnvelope {
  response?: { order_list?: { order_sn: string; order_status?: string; package_list?: ShopeeOrderPackage[] }[] };
}

/**
 * Danh sách kiện của NHIỀU đơn (≤50 order_sn/lần) — chỉ xin package_list để
 * payload nhẹ, không đụng luồng đồng bộ đơn (ORDER_DETAIL_FIELDS).
 */
export async function getOrderPackages(
  accessToken: string,
  shopId: string,
  orderSnList: string[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<Map<string, { orderStatus?: string; packages: ShopeeOrderPackage[] }>> {
  const data = await callShopGet<ShopeeOrderPackagesData>(
    SHOPEE_PATHS.orderDetail,
    accessToken,
    shopId,
    [
      ["order_sn_list", orderSnList.join(",")],
      ["response_optional_fields", "package_list"],
    ],
    "get_order_detail(package_list)",
    cfg
  );
  const out = new Map<string, { orderStatus?: string; packages: ShopeeOrderPackage[] }>();
  for (const o of data.response?.order_list ?? []) {
    if (!o.order_sn) continue;
    out.set(o.order_sn, { orderStatus: o.order_status, packages: o.package_list ?? [] });
  }
  return out;
}

export interface ShopeeMassFail {
  package_number?: string;
  fail_reason?: string;
}

/** Khung giờ lấy hàng của mass API: có thêm cờ "recommended" (docs 24/03/2025). */
export interface ShopeeMassShippingParameter extends ShopeeShippingParameter {
  success_list?: { package_number?: string }[];
  fail_list?: ShopeeMassFail[];
}

interface ShopeeMassShippingParameterData extends ShopeeEnvelope {
  response?: ShopeeMassShippingParameter;
}

/**
 * Tham số pickup/dropoff chung cho một nhóm kiện cùng kho + cùng kênh vận chuyển.
 * Kiện không thuộc nhóm (sàn tự kiểm) nằm trong fail_list kèm lý do.
 */
export async function getMassShippingParameter(
  accessToken: string,
  shopId: string,
  params: { packageNumbers: string[]; logisticsChannelId?: number; productLocationId?: string },
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<ShopeeMassShippingParameter> {
  const body: Record<string, unknown> = {
    package_list: params.packageNumbers.map((package_number) => ({ package_number })),
  };
  if (params.logisticsChannelId != null) body.logistics_channel_id = params.logisticsChannelId;
  if (params.productLocationId) body.product_location_id = params.productLocationId;
  const data = await callShopPost<ShopeeMassShippingParameterData>(
    SHOPEE_PATHS.massShippingParameter,
    accessToken,
    shopId,
    body,
    "get_mass_shipping_parameter",
    cfg
  );
  return data.response ?? {};
}

export interface ShopeeMassShipBody {
  package_list: { package_number: string }[];
  logistics_channel_id?: number;
  product_location_id?: string;
  pickup?: { address_id: number; pickup_time_id?: string };
  dropoff?: { branch_id?: number; sender_real_name?: string; tracking_number?: string };
}

interface ShopeeMassShipData extends ShopeeEnvelope {
  response?: { success_list?: { package_number?: string }[]; fail_list?: ShopeeMassFail[] };
}

/** Sắp xếp vận chuyển cho ≤50 kiện một lượt — KHÔNG hoàn tác được. */
export async function massShipOrder(
  accessToken: string,
  shopId: string,
  body: ShopeeMassShipBody,
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<{ success: string[]; failed: ShopeeMassFail[] }> {
  const data = await callShopPost<ShopeeMassShipData>(
    SHOPEE_PATHS.massShipOrder,
    accessToken,
    shopId,
    body as unknown as Record<string, unknown>,
    "mass_ship_order",
    cfg
  );
  return {
    success: (data.response?.success_list ?? []).map((s) => s.package_number ?? "").filter(Boolean),
    failed: data.response?.fail_list ?? [],
  };
}

interface ShopeeMassTrackingData extends ShopeeEnvelope {
  response?: {
    success_list?: { package_number?: string; tracking_number?: string; hint?: string }[];
    fail_list?: ShopeeMassFail[];
  };
}

/**
 * Mã vận đơn của ≤50 kiện một lượt. Kiện sàn chưa cấp mã nằm trong success_list
 * với tracking_number rỗng (docs: hỏi lại trong 5 phút) → map tới null.
 */
export async function getMassTrackingNumber(
  accessToken: string,
  shopId: string,
  packageNumbers: string[],
  cfg: ShopeeConfig = getShopeeConfig()
): Promise<{ tracking: Map<string, string | null>; failed: ShopeeMassFail[] }> {
  const data = await callShopPost<ShopeeMassTrackingData>(
    SHOPEE_PATHS.massTrackingNumber,
    accessToken,
    shopId,
    { package_list: packageNumbers.map((package_number) => ({ package_number })) },
    "get_mass_tracking_number",
    cfg
  );
  const tracking = new Map<string, string | null>();
  for (const s of data.response?.success_list ?? []) {
    if (!s.package_number) continue;
    tracking.set(s.package_number, s.tracking_number?.trim() || null);
  }
  return { tracking, failed: data.response?.fail_list ?? [] };
}
