// ============================================================
// TIKTOK SHOP API CLIENT (bản 202309)
//
// Gói toàn bộ phần "khó" của tích hợp TikTok Shop vào một chỗ:
//   1) Ký request (HMAC-SHA256) — mọi call API nghiệp vụ đều phải ký đúng.
//   2) Đổi auth_code → access_token / refresh_token (OAuth2).
//   3) Lấy danh sách gian hàng đã uỷ quyền + shop_cipher.
//   4) KHUNG kéo Đơn hàng & Đối soát (chưa ghi vào DB — để phiên sau).
//
// Route và phần còn lại của hệ thống chỉ gọi các hàm ở đây, không tự dựng
// chữ ký hay ghép URL — giữ một nguồn sự thật duy nhất cho quy tắc ký của TikTok.
// ============================================================

import crypto from "crypto";
import { getTikTokConfig, TIKTOK_ENDPOINTS, type TikTokConfig } from "./config";
import { platformFetch } from "../../lib/platform-http";
import {
  acquireTiktokSlot,
  isTiktokThrottleSignal,
  noteTiktokThrottled,
  parseRetryAfterMs,
  TIKTOK_RATE_LIMIT,
  tiktokBackoffMs,
  tiktokCallKind,
  TiktokRateLimitError,
  tiktokRateLimitDeps,
  type TiktokCallKind,
} from "./rate-limit";
import { currentTiktokGatewayScope } from "./gateway-scope";
import { callMarketplace } from "../../services/marketplace-gateway";

// ---------- Kiểu dữ liệu TikTok trả về ----------

/** Bao ngoài chuẩn của mọi phản hồi TikTok Shop: code=0 là thành công. */
interface TikTokEnvelope<T> {
  code: number;
  message: string;
  request_id?: string;
  data: T;
}

export interface TikTokTokenData {
  access_token: string;
  /** Thời điểm access_token hết hạn — GIÂY kể từ epoch (Unix seconds). */
  access_token_expire_in: number;
  refresh_token: string;
  refresh_token_expire_in: number;
  open_id?: string;
  seller_name?: string;
}

export interface TikTokAuthorizedShop {
  id: string; // shop_id phía TikTok
  name: string; // tên gian hàng
  region: string; // ví dụ: VN
  seller_type?: string;
  /** shop_cipher — BẮT BUỘC gửi kèm mọi request API 202309 của gian này. */
  cipher: string;
  code?: string;
}

// ---------- Ký request ----------

/**
 * Sinh chữ ký HMAC-SHA256 theo đúng thuật toán của TikTok Shop Open API:
 *   1. Loại 2 tham số `sign` và `access_token` khỏi danh sách query.
 *   2. Sắp xếp các tham số còn lại theo tên (a→z).
 *   3. Nối liền: path + (key+value cho từng tham số đã sắp xếp).
 *   4. Với body JSON (POST/PUT): nối tiếp chuỗi body thô vào cuối.
 *   5. Bọc hai đầu bằng app_secret rồi HMAC-SHA256 bằng chính app_secret → hex.
 *
 * `path` là đường dẫn API (vd "/authorization/202309/shops"), KHÔNG kèm host.
 */
export function signRequest(
  appSecret: string,
  path: string,
  query: Record<string, string | number>,
  body?: string
): string {
  const keys = Object.keys(query)
    .filter((k) => k !== "sign" && k !== "access_token")
    .sort();

  let input = path;
  for (const k of keys) input += k + query[k];
  if (body) input += body;

  const wrapped = `${appSecret}${input}${appSecret}`;
  return crypto.createHmac("sha256", appSecret).update(wrapped).digest("hex");
}

/**
 * XÁC THỰC CHỮ KÝ WEBHOOK của TikTok Shop (khác cách ký request API ở trên).
 *
 * TikTok ký payload webhook bằng: HMAC-SHA256( app_key + rawBody , app_secret ) → hex,
 * đặt trong header `Authorization`. Ta tính lại trên THÂN REQUEST THÔ (nguyên văn
 * chuỗi JSON nhận được — không được serialize lại vì thứ tự/khoảng trắng đổi là
 * sai chữ ký) rồi so khớp theo kiểu hằng-thời-gian để chống dò chữ ký.
 *
 * @param rawBody chuỗi body thô đúng nguyên văn TikTok gửi.
 * @param signature giá trị header `Authorization`.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string | undefined,
  cfg: TikTokConfig = getTikTokConfig()
): boolean {
  if (!signature) return false;
  const expected = crypto
    .createHmac("sha256", cfg.appSecret)
    .update(`${cfg.appKey}${rawBody}`)
    .digest("hex");

  // So khớp hằng-thời-gian; timingSafeEqual ném lỗi nếu độ dài lệch nên bọc try.
  try {
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signature, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// ---------- Gọi máy chủ xác thực (token) ----------
// Các endpoint token KHÔNG cần chữ ký — chỉ cần app_key + app_secret trong query.

async function callAuth<T>(
  path: string,
  params: Record<string, string>
): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const url = `${TIKTOK_ENDPOINTS.auth}${path}?${qs}`;
  const res = await platformFetch("TIKTOK", url, { method: "GET" });
  const json = (await res.json()) as TikTokEnvelope<T>;
  if (json.code !== 0) {
    throw new Error(
      `TikTok auth lỗi (code ${json.code}): ${json.message || "không rõ"}`
    );
  }
  return json.data;
}

/** Đổi auth_code (nhận được sau khi người bán uỷ quyền) lấy bộ token. */
export async function getAccessToken(
  authCode: string,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokTokenData> {
  return callAuth<TikTokTokenData>("/api/v2/token/get", {
    app_key: cfg.appKey,
    app_secret: cfg.appSecret,
    auth_code: authCode,
    grant_type: "authorized_code",
  });
}

/** Làm mới access_token bằng refresh_token trước khi nó hết hạn. */
export async function refreshAccessToken(
  refreshToken: string,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokTokenData> {
  return callAuth<TikTokTokenData>("/api/v2/token/refresh", {
    app_key: cfg.appKey,
    app_secret: cfg.appSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
}

// ---------- Gọi máy chủ API nghiệp vụ (có ký) ----------

interface ApiCallOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  path: string; // vd "/order/202309/orders/search"
  accessToken: string;
  shopCipher?: string; // đa số API 202309 bắt buộc
  /** Tham số query nghiệp vụ (ngoài app_key/timestamp/sign/shop_cipher). */
  query?: Record<string, string | number>;
  /** Payload body cho POST/PUT — sẽ được JSON.stringify và ký kèm. */
  body?: unknown;
  /** Lệnh đọc hay ghi (giới hạn nhịp riêng). Bỏ trống → suy từ method + path (tiktokCallKind). */
  kind?: TiktokCallKind;
  /**
   * Có tự nghỉ rồi thử lại khi sàn báo quá tải không. Mặc định: lệnh đọc CÓ,
   * lệnh ghi KHÔNG (thử lại lệnh ghi có thể ghi trùng — chỉ bật khi lệnh đó gọi
   * lặp vẫn ra một kết quả).
   */
  retryWhenThrottled?: boolean;
}

/**
 * Gọi một endpoint API nghiệp vụ của TikTok Shop: tự ghép app_key, timestamp,
 * shop_cipher, ký chữ ký, gắn header access_token rồi bóc lớp bao chuẩn.
 *
 * MỌI lời gọi đi qua lớp giới hạn ở ./rate-limit.ts: chờ tới lượt của gian (làm
 * mượt), nhận diện quá tải (HTTP 429 hoặc mã 36009002), giảm nhịp gian đó rồi
 * nghỉ-thử-lại đúng công thức sàn hướng dẫn. Hết lượt thử → TiktokRateLimitError.
 */
export async function callApi<T>(
  opts: ApiCallOptions,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<T> {
  const method = opts.method ?? "GET";
  const kind = opts.kind ?? tiktokCallKind(method, opts.path);
  const bodyStr =
    opts.body !== undefined ? JSON.stringify(opts.body) : undefined;

  // Lát 1 mục 5e (07/12/2026, ./gateway-scope.ts): lệnh ĐỌC của đúng gian đang ở
  // trong phạm vi "đi qua cổng" → không chờ làn RAM, không nghỉ-thử-lại tại chỗ.
  // Cổng xin lượt ở Postgres, gọi MỘT lần; sàn báo quá tải thì cổng lùi đúng khóa
  // và ném GatewayDeferError cho nơi gọi xếp lại việc. Lệnh ghi và lệnh của gian
  // khác (phạm vi lọt sang việc nền) vẫn đi đường cũ ở dưới.
  const scope = currentTiktokGatewayScope();
  if (scope && kind === "read" && opts.shopCipher === scope.shopCipher) {
    return callMarketplace(
      { platform: "TIKTOK", app: cfg.appKey, shop: scope.shop, endpoint: opts.path },
      async () => {
        const r = await sendTiktokOnce<T>(opts, cfg, method, bodyStr);
        if (r.ok) return r.data;
        console.warn(
          `[TikTok] QUA TAI ${opts.path} (${kind}) HTTP ${r.httpStatus} code ${r.code ?? "-"} request_id ${r.requestId ?? "-"} retry-after ${r.retryAfterMs ?? "-"} — qua cổng (gian ${scope.shop}), không thử lại tại chỗ`
        );
        throw new TiktokRateLimitError(
          { path: opts.path, kind, httpStatus: r.httpStatus, code: r.code, requestId: r.requestId, retryAfterMs: r.retryAfterMs, attempts: 1 },
          `TikTok API lỗi (code ${r.code ?? r.httpStatus}): ${r.message || "Too many requests"} — sàn báo quá tải`
        );
      },
      scope.gatewayDeps
    );
  }

  const laneKey = opts.shopCipher ?? "(app)";
  const maxRetries = (opts.retryWhenThrottled ?? kind === "read") ? TIKTOK_RATE_LIMIT.MAX_RETRIES : 0;

  for (let attempt = 0; ; attempt++) {
    await acquireTiktokSlot(laneKey, kind);

    const r = await sendTiktokOnce<T>(opts, cfg, method, bodyStr);
    if (r.ok) return r.data;

    const rps = noteTiktokThrottled(laneKey, kind);
    const giveUp = attempt >= maxRetries;
    const waitMs = giveUp ? 0 : tiktokBackoffMs(attempt, r.retryAfterMs, tiktokRateLimitDeps.random());
    // Ghi cả HTTP status lẫn mã nghiệp vụ + request_id (sàn đòi khi mở ticket).
    console.warn(
      `[TikTok] QUA TAI ${opts.path} (${kind}) HTTP ${r.httpStatus} code ${r.code ?? "-"} request_id ${r.requestId ?? "-"} retry-after ${r.retryAfterMs ?? "-"} — nhịp gian còn ${rps.toFixed(2)}/s, ` +
        (giveUp ? `dừng sau ${attempt} lượt thử lại` : `thử lại lần ${attempt + 1} sau ${waitMs} ms`)
    );
    if (giveUp) {
      throw new TiktokRateLimitError(
        {
          path: opts.path,
          kind,
          httpStatus: r.httpStatus,
          code: r.code,
          requestId: r.requestId,
          retryAfterMs: r.retryAfterMs,
          attempts: attempt + 1,
        },
        `TikTok API lỗi (code ${r.code ?? r.httpStatus}): ${r.message || "Too many requests"} — sàn báo quá tải, đã thử lại ${attempt} lần`
      );
    }
    await tiktokRateLimitDeps.sleep(waitMs);
  }
}

/** Kết quả MỘT lượt gửi: dữ liệu, hoặc tín hiệu quá tải của sàn (HTTP 429 / mã 36009002). */
type TiktokAttempt<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      httpStatus: number;
      code: number | null;
      requestId: string | null;
      message: string | null;
      retryAfterMs: number | null;
    };

/**
 * Ký + gửi ĐÚNG MỘT lượt, bóc lớp bao. Quá tải → trả tín hiệu cho nơi gọi quyết
 * định (đường cũ: hạ làn RAM rồi nghỉ-thử-lại; qua cổng: ném cho cổng lùi). Lỗi
 * nghiệp vụ khác ném ngay.
 */
async function sendTiktokOnce<T>(
  opts: ApiCallOptions,
  cfg: TikTokConfig,
  method: "GET" | "POST" | "PUT" | "DELETE",
  bodyStr: string | undefined
): Promise<TiktokAttempt<T>> {
  // Ký lại mỗi lượt: chữ ký gắn với timestamp lúc gửi.
  const query: Record<string, string | number> = {
    app_key: cfg.appKey,
    timestamp: Math.floor(Date.now() / 1000),
    ...(opts.shopCipher ? { shop_cipher: opts.shopCipher } : {}),
    ...(opts.query ?? {}),
  };
  query.sign = signRequest(cfg.appSecret, opts.path, query, bodyStr);
  const qs = new URLSearchParams(
    Object.entries(query).map(([k, v]) => [k, String(v)] as [string, string])
  ).toString();
  const url = `${TIKTOK_ENDPOINTS.api}${opts.path}?${qs}`;

  const res = await platformFetch("TIKTOK", url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-tts-access-token": opts.accessToken,
    },
    body: bodyStr,
  });

  let json: TikTokEnvelope<T> | null;
  try {
    json = (await res.json()) as TikTokEnvelope<T>;
  } catch (err) {
    // 429 có thể không kèm thân JSON; lỗi đọc thân ở phản hồi khác thì giữ nguyên như cũ.
    if (res.status !== 429) throw err;
    json = null;
  }

  if (isTiktokThrottleSignal(res.status, json?.code)) {
    return {
      ok: false,
      httpStatus: res.status,
      code: json?.code ?? null,
      requestId: json?.request_id ?? null,
      message: json?.message ?? null,
      retryAfterMs: parseRetryAfterMs(res.headers?.get?.("retry-after"), tiktokRateLimitDeps.now()),
    };
  }

  if (!json || json.code !== 0) {
    throw new Error(
      `TikTok API lỗi (code ${json?.code ?? "?"}): ${json?.message || "không rõ"}`
    );
  }
  return { ok: true, data: json.data };
}

// ---------- Sau uỷ quyền: lấy gian hàng + shop_cipher ----------

/**
 * Lấy danh sách gian hàng mà access_token này được phép thao tác, kèm
 * shop_cipher của từng gian. Gọi NGAY sau khi có token vì mọi API nghiệp vụ
 * về sau đều cần shop_cipher.
 */
export async function getAuthorizedShops(
  accessToken: string,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokAuthorizedShop[]> {
  const data = await callApi<{ shops: TikTokAuthorizedShop[] }>(
    { path: "/authorization/202309/shops", accessToken },
    cfg
  );
  return data.shops ?? [];
}

// ============================================================
// KÉO ĐƠN HÀNG (Order API 202309)
//
// Tên trường ĐÃ ĐỐI CHIẾU với payload thật của shop and.not.or ngày 16/09/2026
// (log "[TikTok] Hình dạng đơn"): trạng thái nằm ở `status` (KHÔNG phải
// `order_status` như bản nháp theo docs); mỗi line_item là MỘT đơn vị (không có
// quantity); phí ship/giảm giá nằm trong `payment`; kiện hàng ở `packages`.
// ============================================================

/** Một dòng hàng trong đơn TikTok — 202309 mỗi phần tử là MỘT đơn vị. */
export interface TikTokLineItem {
  id: string;
  product_id?: string;
  product_name?: string;
  sku_id?: string;
  seller_sku?: string;
  /** Tên phân loại ("Đen, XL") — ghép sau tên sản phẩm như model_name Shopee. */
  sku_name?: string;
  sku_type?: string;
  sku_image?: string;
  /** Giá bán một đơn vị (chuỗi số). */
  sale_price?: string;
  original_price?: string;
  seller_discount?: string;
  platform_discount?: string;
  currency?: string;
  /** Trạng thái riêng của dòng (UNPAID/AWAITING_SHIPMENT/…/CANCELLED). */
  display_status?: string;
  package_id?: string;
  package_status?: string;
  tracking_number?: string;
  shipping_provider_id?: string;
  shipping_provider_name?: string;
  is_gift?: boolean;
  /** Không có trong payload thật 16/09 — giữ để tương thích nếu sàn thêm sau. */
  quantity?: number;
}

export interface TikTokOrderPayment {
  currency?: string;
  /** Khách trả tổng cộng (đã gồm ship, trừ giảm giá). */
  total_amount?: string;
  sub_total?: string;
  original_total_product_price?: string;
  /** Phí ship khách trả sau giảm. */
  shipping_fee?: string;
  original_shipping_fee?: string;
  shipping_fee_seller_discount?: string;
  shipping_fee_platform_discount?: string;
  shipping_fee_cofunded_discount?: string;
  /** Giảm giá do SHOP chịu (voucher shop) / do SÀN chịu. */
  seller_discount?: string;
  platform_discount?: string;
  tax?: string;
}

export interface TikTokRecipientAddress {
  name?: string;
  first_name?: string;
  last_name?: string;
  phone_number?: string;
  full_address?: string;
  address_detail?: string;
  address_line1?: string;
  postal_code?: string;
  region_code?: string;
  district_info?: { address_level_name?: string; address_name?: string; address_level?: string }[];
}

export interface TikTokOrder {
  id: string;
  /** Trạng thái đơn — TÊN THẬT là `status` (UNPAID / ON_HOLD / AWAITING_SHIPMENT /
   *  AWAITING_COLLECTION / PARTIALLY_SHIPPING / IN_TRANSIT / DELIVERED /
   *  COMPLETED / CANCELLED). `order_status` chỉ có trong payload WEBHOOK. */
  status?: string;
  order_status?: string;
  create_time?: number; // Unix seconds
  update_time?: number;
  paid_time?: number;
  delivery_time?: number;
  collection_time?: number;
  rts_time?: number;
  /** Hạn SÀN bắt bàn giao (Unix seconds) — quá là đơn bị hủy/phạt. */
  shipping_due_time?: number;
  collection_due_time?: number;
  rts_sla_time?: number;
  tts_sla_time?: number;
  cancel_order_sla_time?: number;
  cancel_reason?: string;
  cancel_time?: number;
  cancellation_initiator?: string;
  payment?: TikTokOrderPayment;
  payment_method_name?: string;
  is_cod?: boolean;
  is_on_hold_order?: boolean;
  /** Đơn "Mẫu miễn phí" gửi nhà sáng tạo — có ở cả lệnh tìm đơn lẫn chi tiết (lib/sample-order.ts). */
  is_sample_order?: boolean;
  /** Chỉ lệnh chi tiết trả đủ: SELLER_FUND_FREE_SAMPLE / PLATFORM_SUBSIDY_SAMPLE = đơn mẫu; REPLACEMENT… */
  order_type?: string;
  is_replacement_order?: boolean;
  buyer_message?: string;
  /** Ghi chú người bán gõ ở Seller Center (đọc phòng thủ — chưa soi payload thật, 09/12/2026). */
  seller_note?: string;
  buyer_email?: string;
  user_id?: string;
  recipient_address?: TikTokRecipientAddress;
  tracking_number?: string;
  shipping_provider?: string;
  shipping_provider_id?: string;
  /** "TIKTOK" = sàn điều vận (platform logistics) / "SELLER" = shop tự giao. */
  shipping_type?: string;
  fulfillment_type?: string;
  /** Tên phương thức giao người mua chọn ("Standard shipping", "Hỏa tốc",
   *  "Giao Trong Ngày"…) — nguồn DUY NHẤT nhận diện hỏa tốc khi hãng là J&T
   *  giao thường (payload thật 16/09: "Standard shipping" + "J&T Express"). */
  delivery_option_name?: string;
  delivery_option_id?: string;
  delivery_type?: string;
  warehouse_id?: string;
  /** Kiện hàng — id dùng cho API in vận đơn (fulfillment/202309/packages). */
  packages?: { id: string }[];
  line_items?: TikTokLineItem[];
}

export interface TikTokOrderSearchData {
  total_count?: number;
  next_page_token?: string;
  orders?: TikTokOrder[];
}

export interface FetchOrdersParams {
  accessToken: string;
  shopCipher: string;
  /** Lọc theo thời gian tạo đơn (Unix seconds). */
  createTimeGe?: number;
  createTimeLt?: number;
  /** Lọc theo thời gian CẬP NHẬT (Unix seconds) — worker quét tự động dùng trục
   *  này để bắt cả đơn cũ vừa đổi trạng thái (hủy/hoàn), như Shopee/Lazada. */
  updateTimeGe?: number;
  updateTimeLt?: number;
  pageSize?: number;
  /** Con trỏ phân trang TikTok trả về ở lần gọi trước. */
  pageToken?: string;
  /** Trường sắp xếp (docs 202309: create_time | update_time, mặc định sàn = create_time).
   *  Không truyền = không gửi, giữ nguyên hành vi cũ. Pha A (18/10/2026) dùng để kiểm H1. */
  sortField?: "create_time" | "update_time";
  /** Chiều sắp xếp (mặc định sàn = DESC). Không truyền = không gửi. */
  sortOrder?: "ASC" | "DESC";
}

/**
 * Tìm đơn hàng của gian. Endpoint /order/202309/orders/search là POST, bộ lọc
 * thời gian nằm trong body; page_size/page_token/sort_* nằm trên query.
 */
export async function fetchOrders(
  params: FetchOrdersParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokOrderSearchData> {
  const query: Record<string, string | number> = { page_size: params.pageSize ?? 50 };
  if (params.pageToken) query.page_token = params.pageToken;
  if (params.sortField) query.sort_field = params.sortField;
  if (params.sortOrder) query.sort_order = params.sortOrder;

  const body: Record<string, unknown> = {};
  if (params.createTimeGe) body.create_time_ge = params.createTimeGe;
  if (params.createTimeLt) body.create_time_lt = params.createTimeLt;
  if (params.updateTimeGe) body.update_time_ge = params.updateTimeGe;
  if (params.updateTimeLt) body.update_time_lt = params.updateTimeLt;

  return callApi<TikTokOrderSearchData>(
    {
      method: "POST",
      path: "/order/202309/orders/search",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
      body,
    },
    cfg
  );
}

export interface FetchOrderDetailParams {
  accessToken: string;
  shopCipher: string;
  /** Tối đa 50 id/lần theo giới hạn TikTok. */
  orderIds: string[];
}

/**
 * Lấy CHI TIẾT đầy đủ của một/nhiều đơn theo id. Webhook đổi trạng thái chỉ gửi
 * order_id + trạng thái mới, nên phải gọi hàm này để có line_items/địa chỉ… rồi
 * mới upsert được như luồng đồng bộ.
 *
 * Endpoint GET /order/202309/orders nhận `ids` là danh sách ngăn cách bằng dấu phẩy.
 */
export async function getOrderDetail(
  params: FetchOrderDetailParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokOrder[]> {
  const data = await callApi<TikTokOrderSearchData>(
    {
      path: "/order/202309/orders",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: { ids: params.orderIds.join(",") },
    },
    cfg
  );
  return data.orders ?? [];
}

// ============================================================
// KÉO ĐỐI SOÁT / DÒNG TIỀN (Finance API 202309)
//
// Hai tầng: statements (bản kê giải ngân theo đợt) → statement_transactions
// (chi tiết TỪNG ĐƠN trong một bản kê, có order_id + settlement_amount).
// ============================================================

/** Bản kê giải ngân — payload thật 16/09: {id, statement_time, payment_status,
 *  payment_id, payment_time, settlement/revenue/fee/adjustment/shipping_cost/
 *  net_sales_amount, currency}. */
export interface TikTokStatement {
  id: string;
  statement_time?: number; // Unix seconds
  currency?: string;
  settlement_amount?: string;
  revenue_amount?: string;
  fee_amount?: string;
  adjustment_amount?: string;
  shipping_cost_amount?: string;
  net_sales_amount?: string;
  payment_status?: string; // SETTLED | PAID | PROCESSING …
  payment_id?: string;
  payment_time?: number;
}

export interface TikTokStatementListData {
  next_page_token?: string;
  total_count?: number;
  statements?: TikTokStatement[];
}


export interface FetchSettlementsParams {
  accessToken: string;
  shopCipher: string;
  /** Chỉ lấy bản kê từ mốc này (Unix seconds) — worker giờ quét cửa sổ hẹp. */
  statementTimeGe?: number;
  statementTimeLt?: number;
  pageSize?: number;
  pageToken?: string;
  sortOrder?: "ASC" | "DESC";
}

/**
 * Kéo danh sách bản kê giải ngân (statements). Từng bản kê sau đó được bóc chi
 * tiết theo đơn qua {@link fetchStatementTransactionsV2} (bản 202501).
 */
export async function fetchSettlements(
  params: FetchSettlementsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokStatementListData> {
  const query: Record<string, string | number> = {
    page_size: params.pageSize ?? 50,
    sort_field: "statement_time",
    // Mới nhất trước: cửa sổ đối soát theo nhịp chỉ cần vài bản kê gần nhất.
    sort_order: params.sortOrder ?? "DESC",
  };
  if (params.statementTimeGe) query.statement_time_ge = params.statementTimeGe;
  if (params.statementTimeLt) query.statement_time_lt = params.statementTimeLt;
  if (params.pageToken) query.page_token = params.pageToken;

  return callApi<TikTokStatementListData>(
    {
      path: "/finance/202309/statements",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
    },
    cfg
  );
}

export interface FetchStatementTransactionsParams {
  accessToken: string;
  shopCipher: string;
  statementId: string;
  pageSize?: number;
  pageToken?: string;
}


// ============================================================
// BẢN KÊ THEO ĐƠN (Finance API 202309) — bóc tách phí từng đơn
//
// GET /finance/202309/orders/{order_id}/statement_transactions: trả các dòng
// giao dịch của MỘT đơn kèm breakdown doanh thu / phí / ship (tên trường con
// đối chiếu qua log "[TikTok] Hình dạng" khi chạy thật — parser phòng thủ).
// ============================================================

/** Bản đồ "tên trường → chuỗi số có dấu" của một khối breakdown (docs 202501/202507);
 *  khối con (supplementary_component) lồng cùng kiểu. */
export type TikTokAmountMap = { [k: string]: string | TikTokAmountMap | undefined };

/**
 * GIAO DỊCH BẢN KÊ BẢN 202501 — CÓ BREAKDOWN ĐẶT TÊN (docs Get Transactions by
 * Statement 202501, tải JSON docs 16/09/2026): mỗi dòng = ORDER | REFUND |
 * RESERVE | <loại điều chỉnh>; số CÓ DẤU (âm = sàn trừ shop). Cùng khuôn với
 * dòng của Get Unsettled Transactions 202507 (chỉ khác tiền tố `est_` ở các
 * tổng) nên parser tiktok/settlements.ts đọc chung.
 *   revenue_breakdown      : subtotal_before_discount / seller_discount / refund_* …
 *   shipping_cost_breakdown: actual_shipping_fee / customer_paid_shipping_fee /
 *                            shipping_fee_discount / return_shipping_fee … +
 *                            supplementary_component (platform_shipping_fee_discount,
 *                            shipping_fee_subsidy, seller_shipping_fee_discount…)
 *   fee_tax_breakdown.fee  : platform_commission / transaction_fee /
 *                            vn_fix_infrastructure_fee / sfp_service_fee /
 *                            voucher_xtra / flash_sales / affiliate_* / gmv_max_* …
 *   fee_tax_breakdown.tax  : local_vat_amount / pit_amount (GTGT + TNCN sàn nộp hộ) …
 *   supplementary_component: platform_discount_amount / customer_refund_amount
 *                            (chỉ có ở bản kê đã quyết toán; tham chiếu, không
 *                            cộng vào settlement)
 */
export interface TikTokTxBreakdown {
  id?: string;
  /** ORDER | REFUND | RESERVE | SHIPPING_FEE_ADJUSTMENT | PLATFORM_PENALTY … */
  type?: string;
  status?: string;
  currency?: string;
  order_id?: string;
  order_create_time?: number;
  order_delivery_time?: number;
  adjustment_id?: string;
  /** Đơn liên quan của dòng điều chỉnh (dòng điều chỉnh không có order_id). */
  adjustment_order_id?: string;
  settlement_amount?: string;
  revenue_amount?: string;
  shipping_cost_amount?: string;
  fee_tax_amount?: string;
  adjustment_amount?: string;
  // Bản unsettled 202507 dùng tiền tố est_ cho các tổng
  est_settlement_amount?: string;
  est_revenue_amount?: string;
  est_shipping_cost_amount?: string;
  est_fee_tax_amount?: string;
  est_adjustment_amount?: string;
  /** Unsettled: mốc quyết toán dự kiến — unix giây (đã giao) hoặc chuỗi "x days after delivery". */
  estimated_settlement?: string;
  unsettled_reason?: string;
  revenue_breakdown?: TikTokAmountMap;
  shipping_cost_breakdown?: TikTokAmountMap;
  fee_tax_breakdown?: { fee?: TikTokAmountMap; tax?: TikTokAmountMap };
  supplementary_component?: TikTokAmountMap;
  [k: string]: unknown;
}

export interface TikTokStatementTransactionsV2Data {
  next_page_token?: string;
  id?: string;
  create_time?: number;
  status?: string;
  currency?: string;
  total_settlement_amount?: string;
  total_count?: number;
  transactions?: TikTokTxBreakdown[];
}

/**
 * GET /finance/202501/statements/{statement_id}/statement_transactions — dòng
 * giao dịch của MỘT bản kê, có breakdown đặt tên (thay bản 202309 phẳng).
 * sort_field bắt buộc (chỉ nhận order_create_time), page_size tối đa 100.
 */
export async function fetchStatementTransactionsV2(
  params: FetchStatementTransactionsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokStatementTransactionsV2Data> {
  const query: Record<string, string | number> = {
    page_size: params.pageSize ?? 100,
    sort_field: "order_create_time",
    sort_order: "DESC",
  };
  if (params.pageToken) query.page_token = params.pageToken;
  return callApi<TikTokStatementTransactionsV2Data>(
    {
      path: `/finance/202501/statements/${params.statementId}/statement_transactions`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
    },
    cfg
  );
}

/**
 * GET /finance/202501/orders/{order_id}/statement_transactions — bản kê THEO
 * ĐƠN, chi tiết tới từng SKU. Dùng cho công cụ tra bản kê thô (HQ) để đối
 * chiếu từng số với mapping; luồng đồng bộ dùng bản theo statement ở trên.
 */
export async function getOrderStatementTransactionsV2(
  params: { accessToken: string; shopCipher: string; orderId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<Record<string, unknown>> {
  return callApi<Record<string, unknown>>(
    {
      path: `/finance/202501/orders/${params.orderId}/statement_transactions`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
}

// ============================================================
// GIAO DỊCH CHƯA QUYẾT TOÁN (Finance API 202507 — unsettled)
//
// GET /finance/202507/orders/unsettled: MỌI đơn/điều chỉnh chưa quyết toán kèm
// breakdown phí ƯỚC TÍNH CỦA CHÍNH SÀN (docs: "estimated amount, subject to
// change before settlement"). Đây là nguồn số cho đơn "chờ đối soát" — cùng
// vai trò get_escrow_detail của Shopee, KHÔNG tự ước % phí. Chỉ có giao dịch
// tạo sau 01/01/2025; đơn quyết toán xong tự biến mất khỏi API này.
// ============================================================

export interface FetchUnsettledParams {
  accessToken: string;
  shopCipher: string;
  /** Lọc theo thời điểm tạo giao dịch (unix giây). Bỏ trống → từ 01/01/2025. */
  searchTimeGe?: number;
  searchTimeLt?: number;
  pageSize?: number;
  pageToken?: string;
  /** undefined = không gửi sort_order (sàn mặc định ASC). */
  sortOrder?: "ASC" | "DESC";
}

export interface TikTokUnsettledData {
  next_page_token?: string;
  total_count?: number;
  sum_est_settlement_amount?: string;
  sum_est_revenue_amount?: string;
  sum_est_fee_amount?: string;
  transactions?: TikTokTxBreakdown[];
}

export async function fetchUnsettledTransactions(
  params: FetchUnsettledParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokUnsettledData> {
  const query: Record<string, string | number> = {
    page_size: params.pageSize ?? 100,
    sort_field: "order_create_time",
  };
  if (params.sortOrder) query.sort_order = params.sortOrder;
  if (params.searchTimeGe) query.search_time_ge = params.searchTimeGe;
  if (params.searchTimeLt) query.search_time_lt = params.searchTimeLt;
  if (params.pageToken) query.page_token = params.pageToken;
  return callApi<TikTokUnsettledData>(
    {
      path: "/finance/202507/orders/unsettled",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
    },
    cfg
  );
}

// ============================================================
// SỔ CÁI VÍ (Finance API 202309 — "Get Seller Financial Transactions")
//
// GET /finance/202309/withdrawals: từng dòng giao dịch tài chính của gian
// (docs đọc 23/10/2026, workspace API Reference). Sàn KHÔNG có API số dư ví →
// số dư = cộng dồn các dòng (tiktok/wallet.ts). Read-only.
//   query : types (BẮT BUỘC, gửi dạng "WITHDRAW,SETTLE,…" — cùng cách nối mảng
//           như ids của đơn), create_time_ge/lt (giây), page_size 1–100,
//           page_token (trang sau phải gửi lại đúng types + ge + lt).
//   data  : withdrawals[] {id, type, amount (CHUỖI), currency, status,
//           create_time (giây)}, next_page_token, total_count.
// Mã lỗi riêng: 22005007 (merchant không tồn tại), 36009003 (internal).
// Lệnh /finance/202309/payments docs ghi "currently unavailable" → KHÔNG dùng.
// ============================================================

export interface TikTokWalletTxn {
  id: string;
  /// WITHDRAW | SETTLE | TRANSFER | REVERSE | PAYMENT | REFUND | REWARD |
  /// POLICY_VIOLATION_DEDUCTION | UNKNOWN
  type?: string;
  /// SUCCESS | INIT | ORDERED | PROCESSING | RECEIVED | PROCESSED | FAILED |
  /// REVERSED | EXCEPTION | CLOSED | UNKNOWN
  status?: string;
  amount?: string | number;
  currency?: string;
  create_time?: number; // Unix seconds
  [k: string]: unknown;
}

/** 6 loại docs cho phép gửi ở tham số types (REWARD/POLICY_VIOLATION_DEDUCTION chỉ xuất hiện ở response). */
export const TIKTOK_WALLET_QUERY_TYPES = [
  "WITHDRAW",
  "SETTLE",
  "TRANSFER",
  "REVERSE",
  "PAYMENT",
  "REFUND",
] as const;

export interface FetchWithdrawalsParams {
  accessToken: string;
  shopCipher: string;
  types?: readonly string[];
  createTimeGe?: number;
  createTimeLt?: number;
  pageSize?: number;
  pageToken?: string;
}

export async function fetchWithdrawals(
  params: FetchWithdrawalsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ withdrawals: TikTokWalletTxn[]; next_page_token?: string; total_count?: number }> {
  const query: Record<string, string | number> = {
    types: (params.types ?? TIKTOK_WALLET_QUERY_TYPES).join(","),
    page_size: params.pageSize ?? 100,
  };
  if (params.createTimeGe) query.create_time_ge = params.createTimeGe;
  if (params.createTimeLt) query.create_time_lt = params.createTimeLt;
  if (params.pageToken) query.page_token = params.pageToken;
  return callApi<{ withdrawals?: TikTokWalletTxn[]; next_page_token?: string; total_count?: number }>(
    {
      path: "/finance/202309/withdrawals",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
    },
    cfg
  ).then((d) => ({
    withdrawals: d.withdrawals ?? [],
    next_page_token: d.next_page_token,
    total_count: d.total_count,
  }));
}

// ============================================================
// HOÀN / TRẢ (Return & Refund API 202309) — READ-ONLY
//
// POST /return_refund/202309/returns/search: yêu cầu hoàn/trả của shop (khách
// mở sau khi nhận hàng hoặc đang giao). Mỗi return_line_item = MỘT đơn vị
// hàng (cùng quy ước line_items của đơn). Enum return_status theo docs:
// RETURN_OR_REFUND_REQUEST_PENDING, REFUND_OR_RETURN_REQUEST_REJECT,
// AWAITING_BUYER_SHIP, BUYER_SHIPPED_ITEM, REJECT_RECEIVE_PACKAGE,
// RETURN_OR_REFUND_REQUEST_SUCCESS, RETURN_OR_REFUND_REQUEST_CANCEL,
// RETURN_OR_REFUND_REQUEST_COMPLETE, REPLACEMENT_REQUEST_PENDING… — tầng
// returns-sync chỉ nhận diện CHẾT qua REJECT/CANCEL, XONG qua SUCCESS/COMPLETE.
// ============================================================

export interface TikTokRefundAmount {
  currency?: string;
  refund_total?: string;
  refund_subtotal?: string;
  refund_shipping_fee?: string;
  refund_tax?: string;
  [k: string]: unknown;
}

export interface TikTokReturnLineItem {
  return_line_item_id?: string;
  order_line_item_id?: string;
  sku_id?: string;
  seller_sku?: string;
  product_name?: string;
  sku_name?: string;
  product_image?: { url?: string };
  refund_amount?: TikTokRefundAmount;
  [k: string]: unknown;
}

export interface TikTokReturnOrder {
  return_id: string;
  order_id?: string;
  /** REFUND | RETURN_AND_REFUND | REPLACEMENT */
  return_type?: string;
  return_status?: string;
  return_reason?: string;
  return_reason_text?: string;
  /** BUYER | SELLER | SYSTEM — ai mở yêu cầu. */
  role?: string;
  create_time?: number;
  update_time?: number;
  refund_amount?: TikTokRefundAmount;
  return_line_items?: TikTokReturnLineItem[];
  return_tracking_number?: string;
  return_provider_name?: string;
  return_provider_id?: string;
  shipment_type?: string;
  /** Sàn cho khách GIỮ HÀNG dù yêu cầu là trả hàng / đổi hàng (docs 202309). */
  can_buyer_keep_item?: boolean;
  /**
   * Việc kế tiếp của người bán + hạn (Unix giây). action: SELLER_RESPOND_REFUND /
   * SELLER_RESPOND_RETURN / SELLER_RESPOND_RECEIVE_PACKAGE / SELLER_RESPOND_REPLACEMENT.
   * Hạn của SELLER_RESPOND_RECEIVE_PACKAGE là dấu hiệu DUY NHẤT sàn cho biết kiện trả
   * đã về tới shop trước khi yêu cầu đóng — returns-sync.ts tiktokReturnParcelArrivedAt.
   */
  seller_next_action_response?: { action?: string; deadline?: number }[];
  [k: string]: unknown;
}

export interface SearchReturnsParams {
  accessToken: string;
  shopCipher: string;
  updateTimeGe?: number;
  updateTimeLt?: number;
  createTimeGe?: number;
  createTimeLt?: number;
  orderIds?: string[];
  pageSize?: number;
  pageToken?: string;
}

export async function searchReturns(
  params: SearchReturnsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ return_orders: TikTokReturnOrder[]; next_page_token?: string }> {
  const query: Record<string, string | number> = {
    page_size: params.pageSize ?? 50,
    sort_field: "update_time",
    sort_order: "DESC",
  };
  if (params.pageToken) query.page_token = params.pageToken;
  const body: Record<string, unknown> = {};
  if (params.updateTimeGe) body.update_time_ge = params.updateTimeGe;
  if (params.updateTimeLt) body.update_time_lt = params.updateTimeLt;
  if (params.createTimeGe) body.create_time_ge = params.createTimeGe;
  if (params.createTimeLt) body.create_time_lt = params.createTimeLt;
  if (params.orderIds?.length) body.order_ids = params.orderIds;
  const d = await callApi<{ return_orders?: TikTokReturnOrder[]; next_page_token?: string }>(
    {
      method: "POST",
      path: "/return_refund/202309/returns/search",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
      body,
    },
    cfg
  );
  return { return_orders: d.return_orders ?? [], next_page_token: d.next_page_token };
}

/**
 * Một dòng nhật ký của yêu cầu hoàn (GET returns/{return_id}/records). Tên `event` là mã
 * của sàn, không đổi theo ngôn ngữ — payload thật 12/12/2026 (docs/DOI-SOAT-DON-HOAN-HANG-
 * LOAT-VA-THAT-THU.md mục 20): ORDER_RETURN, SELLER_AGGREE_RETURN, BUYER_SHIPPED,
 * REFUND_SUCCESS, DIRECT_REFUND, SELLER_CONFIRM_RECEIVE, SELLER_REJECT_RECEIVE_TIMEOUT,
 * SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT… `create_time` là Unix giây.
 */
export interface TikTokReturnRecord {
  create_time?: number;
  event?: string;
  /** BUYER | SELLER | SYSTEM */
  role?: string;
  description?: string;
  note?: string;
  [k: string]: unknown;
}

/** Nhật ký sự kiện của MỘT yêu cầu hoàn — 1 lệnh gọi sàn. */
export async function getReturnRecords(
  params: { accessToken: string; shopCipher: string; returnId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokReturnRecord[]> {
  const d = await callApi<{ records?: TikTokReturnRecord[] }>(
    {
      path: `/return_refund/202309/returns/${encodeURIComponent(params.returnId)}/records`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: { locale: "vi-VN" },
    },
    cfg
  );
  return d.records ?? [];
}

// ============================================================
// YÊU CẦU HỦY ĐƠN (Return & Refund API 202309 — cancellations)
//
// Docs đọc 23/10/2026 (docs/HUY-DON-SAU-CHUAN-BI-HANG-KHAO-SAT.md): khách chỉ
// xin hủy được khi đơn còn AWAITING_SHIPMENT; shop có 48 h (24 h nếu trước SLA
// 2 ngày làm việc), im lặng = sàn tự chấp nhận. BUYER_CANCEL = cần shop duyệt;
// CANCEL = seller/system hủy thẳng. Hình dạng từng phần tử docs không tải được
// (trang SPA) → khai phòng thủ + log hình dạng lần đầu (cancel-requests.ts).
// ============================================================

export interface TikTokCancellation {
  cancel_id?: string;
  order_id?: string;
  /** CANCEL (seller/system) / BUYER_CANCEL (cần shop duyệt). */
  cancel_type?: string;
  /** CANCELLATION_REQUEST_PENDING / _SUCCESS / _CANCEL / _COMPLETE. */
  cancel_status?: string;
  /** Ai mở yêu cầu: BUYER / SELLER / SYSTEM / OPERATOR — tên trường docs có thể là role. */
  role?: string;
  cancel_user?: string;
  cancel_reason?: string;
  cancel_reason_text?: string;
  create_time?: number;
  update_time?: number;
  /** Hạn shop phải trả lời (Unix giây) — có trong payload thật thì dùng, không thì tự tính 48 h. */
  seller_next_response_due_time?: number;
  [k: string]: unknown;
}

export interface SearchCancellationsParams {
  accessToken: string;
  shopCipher: string;
  orderIds?: string[];
  cancelIds?: string[];
  cancelTypes?: string[];
  cancelStatus?: string[];
  updateTimeGe?: number;
  updateTimeLt?: number;
  pageSize?: number;
  pageToken?: string;
}

/** POST /return_refund/202309/cancellations/search — tối đa 50/trang. */
export async function searchCancellations(
  params: SearchCancellationsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ cancellations: TikTokCancellation[]; next_page_token?: string }> {
  const query: Record<string, string | number> = {
    page_size: params.pageSize ?? 50,
    sort_field: "update_time",
    sort_order: "DESC",
  };
  if (params.pageToken) query.page_token = params.pageToken;
  const body: Record<string, unknown> = {};
  if (params.orderIds?.length) body.order_ids = params.orderIds;
  if (params.cancelIds?.length) body.cancel_ids = params.cancelIds;
  if (params.cancelTypes?.length) body.cancel_types = params.cancelTypes;
  if (params.cancelStatus?.length) body.cancel_status = params.cancelStatus;
  if (params.updateTimeGe) body.update_time_ge = params.updateTimeGe;
  if (params.updateTimeLt) body.update_time_lt = params.updateTimeLt;
  const d = await callApi<{ cancellations?: TikTokCancellation[]; next_page_token?: string }>(
    {
      method: "POST",
      path: "/return_refund/202309/cancellations/search",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
      body,
    },
    cfg
  );
  return { cancellations: d.cancellations ?? [], next_page_token: d.next_page_token };
}

/** POST /return_refund/202309/cancellations/{cancel_id}/approve — chỉ khi yêu cầu còn chờ shop. */
export async function approveCancellation(
  params: { accessToken: string; shopCipher: string; cancelId: string; idempotencyKey: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<void> {
  await callApi<unknown>(
    {
      method: "POST",
      path: `/return_refund/202309/cancellations/${encodeURIComponent(params.cancelId)}/approve`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: { idempotency_key: params.idempotencyKey },
      body: {},
      kind: "write",
    },
    cfg
  );
}

/** Lý do từ chối sàn cho phép (GET /return_refund/202309/reject_reasons) — đọc phòng thủ. */
export interface TikTokRejectReason {
  reason_key?: string;
  reason_text?: string;
  [k: string]: unknown;
}

export async function getRejectReasons(
  params: { accessToken: string; shopCipher: string; orderId: string; locale?: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokRejectReason[]> {
  const d = await callApi<{ reasons?: TikTokRejectReason[]; reject_reasons?: TikTokRejectReason[] }>(
    {
      method: "GET",
      path: "/return_refund/202309/reject_reasons",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: { return_or_order_id: params.orderId, locale: params.locale ?? "vi-VN" },
    },
    cfg
  );
  return d.reasons ?? d.reject_reasons ?? [];
}

/** POST /return_refund/202309/cancellations/{cancel_id}/reject — cần reason_key hợp lệ của sàn. */
export async function rejectCancellation(
  params: {
    accessToken: string;
    shopCipher: string;
    cancelId: string;
    idempotencyKey: string;
    rejectReason: string;
    comment?: string;
  },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<void> {
  await callApi<unknown>(
    {
      method: "POST",
      path: `/return_refund/202309/cancellations/${encodeURIComponent(params.cancelId)}/reject`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: { idempotency_key: params.idempotencyKey },
      body: {
        reject_reason: params.rejectReason,
        ...(params.comment ? { comment: params.comment } : {}),
      },
      kind: "write",
    },
    cfg
  );
}

// ============================================================
// THEO DÕI HÀNH TRÌNH GIAO (Fulfillment API 202309)
//
// GET /fulfillment/202309/orders/{order_id}/tracking: mốc vận chuyển của đơn
// (mô tả + thời điểm ms). Nguồn bắt "giao thất bại từng lượt" cho Cứu đơn.
// ============================================================

export interface TikTokTrackingEvent {
  update_time_millis?: number;
  description?: string;
  /** Mã hành động của mốc (payload thật 16/09 có trường này thay tracking_event_type). */
  action_code?: string;
  tracking_event_type?: string;
  [k: string]: unknown;
}

export async function getOrderTracking(
  params: { accessToken: string; shopCipher: string; orderId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokTrackingEvent[]> {
  const d = await callApi<{ tracking?: TikTokTrackingEvent[] }>(
    {
      path: `/fulfillment/202309/orders/${params.orderId}/tracking`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
  return d.tracking ?? [];
}

// ============================================================
// KIỆN HÀNG — SẮP XẾP VẬN CHUYỂN + VẬN ĐƠN (Fulfillment API 202309)
// ============================================================

export interface TikTokPackageDetail {
  package_id?: string;
  package_status?: string;
  tracking_number?: string;
  shipping_provider_id?: string;
  shipping_provider_name?: string;
  order_line_item_ids?: string[];
  orders?: { id?: string; skus?: { id?: string; quantity?: number }[] }[];
  create_time?: number;
  update_time?: number;
  [k: string]: unknown;
}

export async function getPackageDetail(
  params: { accessToken: string; shopCipher: string; packageId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokPackageDetail> {
  return callApi<TikTokPackageDetail>(
    {
      path: `/fulfillment/202309/packages/${params.packageId}`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
}

export interface TikTokHandoverSlot {
  start_time?: number;
  end_time?: number;
  avaliable?: boolean;
  available?: boolean;
  [k: string]: unknown;
}

/** Khung giờ LSP tới lấy hàng cho một kiện (pickup). */
export async function getHandoverTimeSlots(
  params: { accessToken: string; shopCipher: string; packageId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ can_pickup?: boolean; drop_off_option?: boolean; handover_time_slots?: TikTokHandoverSlot[] }> {
  return callApi(
    {
      path: `/fulfillment/202309/packages/${params.packageId}/handover_time_slots`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
}

/**
 * Sắp xếp vận chuyển cho MỘT kiện: PICKUP (LSP tới lấy, kèm khung giờ) hoặc
 * DROP_OFF (seller tự mang ra bưu cục). Sàn cấp tracking_number ngay hoặc vài
 * giây sau — adapter probe lại qua getPackageDetail.
 */
export async function shipPackage(
  params: {
    accessToken: string;
    shopCipher: string;
    packageId: string;
    handoverMethod: "PICKUP" | "DROP_OFF";
    pickupSlot?: { start_time: number; end_time: number };
  },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = { handover_method: params.handoverMethod };
  if (params.pickupSlot) body.pickup_slot = params.pickupSlot;
  return callApi<Record<string, unknown>>(
    {
      method: "POST",
      path: `/fulfillment/202309/packages/${params.packageId}/ship`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      body,
    },
    cfg
  );
}

/** Vận đơn PDF chính chủ của sàn (A6) — chỉ kiện "TikTok Shipping" đã ship. */
export async function getShippingDocument(
  params: {
    accessToken: string;
    shopCipher: string;
    packageId: string;
    documentType?: "SHIPPING_LABEL" | "PACKING_SLIP" | "SHIPPING_LABEL_AND_PACKING_SLIP";
    documentSize?: "A5" | "A6";
  },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ doc_url?: string; [k: string]: unknown }> {
  return callApi(
    {
      path: `/fulfillment/202309/packages/${params.packageId}/shipping_documents`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query: {
        document_type: params.documentType ?? "SHIPPING_LABEL",
        document_size: params.documentSize ?? "A6",
      },
    },
    cfg
  );
}

// ============================================================
// SẢN PHẨM & TỒN KHO (Product API 202309)
//
// POST /product/202309/products/search: danh sách sản phẩm + SKU (seller_sku,
// giá, tồn theo kho). GET /product/202309/products/{id}: chi tiết đủ ảnh +
// thuộc tính phân loại. POST /product/202309/products/{id}/inventory/update:
// ghi tồn TUYỆT ĐỐI theo (sku, warehouse). GET /logistics/202309/warehouses:
// kho bán hàng của shop (mặc định = kho đẩy tồn).
// ============================================================

export interface TikTokProductSku {
  id: string;
  seller_sku?: string;
  price?: { sale_price?: string; tax_exclusive_price?: string; currency?: string; [k: string]: unknown };
  inventory?: { warehouse_id?: string; quantity?: number }[];
  // sku_img theo docs 202309 là {uri, urls[], thumb_urls[], width, height} — KHÔNG có `url`
  // (giữ `url` phòng sàn đổi shape). main_images cùng shape.
  sales_attributes?: {
    id?: string;
    name?: string;
    value_id?: string;
    value_name?: string;
    sku_img?: { url?: string; uri?: string; urls?: string[]; thumb_urls?: string[] };
  }[];
  [k: string]: unknown;
}

export interface TikTokProduct {
  id: string;
  title?: string;
  status?: string; // ACTIVATE | DEACTIVATE | ... (docs 202309: ALL/DRAFT/PENDING/FAILED/ACTIVATE/SELLER_DEACTIVATED/PLATFORM_DEACTIVATED/FREEZE/DELETED)
  skus?: TikTokProductSku[];
  main_images?: { url?: string; urls?: string[]; thumb_urls?: string[] }[];
  create_time?: number;
  update_time?: number;
  [k: string]: unknown;
}

export interface SearchProductsParams {
  accessToken: string;
  shopCipher: string;
  /** Lọc trạng thái — bỏ trống = tất cả. */
  status?: string;
  pageSize?: number;
  pageToken?: string;
  /**
   * Chỉ sản phẩm sàn báo đổi từ mốc này (giây epoch) — body `update_time_ge`. Docs Search Products
   * 202309 (đọc 05/11/2026): bỏ trống `update_time_le` thì sàn lấy tới hiện tại; kết quả lọc vượt
   * 10.000 sản phẩm thì sàn trả lỗi 12052180.
   */
  updateTimeGe?: number;
}

export async function searchProducts(
  params: SearchProductsParams,
  cfg: TikTokConfig = getTikTokConfig()
): Promise<{ products: TikTokProduct[]; next_page_token?: string; total_count?: number }> {
  const query: Record<string, string | number> = { page_size: params.pageSize ?? 100 };
  if (params.pageToken) query.page_token = params.pageToken;
  const body: Record<string, unknown> = {};
  if (params.status) body.status = params.status;
  if (params.updateTimeGe) body.update_time_ge = params.updateTimeGe;
  const d = await callApi<{ products?: TikTokProduct[]; next_page_token?: string; total_count?: number }>(
    {
      method: "POST",
      path: "/product/202309/products/search",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      query,
      body,
    },
    cfg
  );
  return { products: d.products ?? [], next_page_token: d.next_page_token, total_count: d.total_count };
}

export async function getProduct(
  params: { accessToken: string; shopCipher: string; productId: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokProduct> {
  return callApi<TikTokProduct>(
    {
      path: `/product/202309/products/${params.productId}`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
}

export interface TikTokWarehouse {
  id: string;
  name?: string;
  effect_status?: string; // ENABLED | DISABLED
  type?: string; // SALES_WAREHOUSE | RETURN_WAREHOUSE
  sub_type?: string; // DOMESTIC_WAREHOUSE | ...
  is_default?: boolean;
  [k: string]: unknown;
}

export async function getWarehouses(
  params: { accessToken: string; shopCipher: string },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<TikTokWarehouse[]> {
  const d = await callApi<{ warehouses?: TikTokWarehouse[] }>(
    {
      path: "/logistics/202309/warehouses",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
    },
    cfg
  );
  return d.warehouses ?? [];
}

/**
 * Ghi tồn TUYỆT ĐỐI cho một SKU tại một kho. Sàn trả code=0 khi nhận; lỗi
 * (SKU không thuộc sản phẩm, kho sai, thiếu quyền) ném Error để worker retry
 * theo lịch riêng.
 */
export async function updateTiktokInventory(
  params: {
    accessToken: string;
    shopCipher: string;
    productId: string;
    skuId: string;
    warehouseId: string;
    quantity: number;
  },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<void> {
  await callApi(
    {
      method: "POST",
      path: `/product/202309/products/${params.productId}/inventory/update`,
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      body: {
        skus: [
          {
            id: params.skuId,
            inventory: [{ warehouse_id: params.warehouseId, quantity: Math.max(0, Math.trunc(params.quantity)) }],
          },
        ],
      },
    },
    cfg
  );
}

/** Một kiện trong lỗi riêng lẻ của Batch Ship Packages (data.errors[]). */
export interface TikTokBatchShipError {
  code?: number;
  message?: string;
  detail?: { package_id?: string };
}

/**
 * Sắp xếp vận chuyển cho NHIỀU kiện một lượt (Batch Ship Packages, docs 14/10/2026:
 * POST /fulfillment/202309/packages/ship, body `packages[]`, tài liệu không ghi
 * trần số kiện). Sàn trả code 0 nhưng vẫn có thể có `data.errors[]` theo từng
 * kiện (vd "package in freeze status") — hàm trả map package_id → lỗi.
 */
export async function batchShipPackages(
  params: {
    accessToken: string;
    shopCipher: string;
    packages: {
      id: string;
      handoverMethod: "PICKUP" | "DROP_OFF";
      pickupSlot?: { start_time: number; end_time: number };
    }[];
  },
  cfg: TikTokConfig = getTikTokConfig()
): Promise<Map<string, string>> {
  const body = {
    packages: params.packages.map((p) => ({
      id: p.id,
      handover_method: p.handoverMethod,
      ...(p.pickupSlot ? { pickup_slot: p.pickupSlot } : {}),
    })),
  };
  const data = await callApi<{ errors?: TikTokBatchShipError[] }>(
    {
      method: "POST",
      path: "/fulfillment/202309/packages/ship",
      accessToken: params.accessToken,
      shopCipher: params.shopCipher,
      body,
    },
    cfg
  );
  const errors = new Map<string, string>();
  for (const e of data?.errors ?? []) {
    const id = e.detail?.package_id?.trim();
    if (!id) continue;
    errors.set(id, `${e.message || "sàn từ chối"}${e.code ? ` (${e.code})` : ""}`);
  }
  return errors;
}
