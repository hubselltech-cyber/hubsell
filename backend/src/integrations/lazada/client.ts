// ============================================================
// LAZADA OPEN PLATFORM API CLIENT
//
// Gói phần "khó" của tích hợp Lazada vào một chỗ:
//   1) Ký request (HMAC-SHA256) — MỘT kiểu ký cho mọi API:
//        base = apiPath + concat(key+value của MỌI param, sort theo ASCII)
//        sign = HMAC-SHA256(app_secret, base) → hex CHỮ HOA
//      Khác Shopee: timestamp tính bằng MILI-GIÂY, access_token nằm trong
//      params thường (cũng bị ký) chứ không có kiểu ký riêng cho shop API.
//   2) Đổi code → access_token/refresh_token, và làm mới token (host auth).
//   3) Lấy thông tin người bán (/seller/get) — request "hello world" kiểm chữ ký.
// ============================================================

import crypto from "crypto";
import { lazadaShopKey, withApiBudget } from "../../services/api-budget";
import {
  getLazadaConfig,
  LAZADA_ADS_BIZ_CODE,
  LAZADA_ENDPOINTS,
  LAZADA_PATHS,
  type LazadaConfig,
} from "./config";
import { platformFetch } from "../../lib/platform-http";

// ---------- Ký request ----------

/**
 * Chữ ký Lazada: sort MỌI param (common + nghiệp vụ) theo khoá ASCII, nối
 * key+value liền nhau, thêm apiPath phía trước rồi HMAC-SHA256 → hex CHỮ HOA.
 */
export function signLazada(
  appSecret: string,
  apiPath: string,
  params: Record<string, string>
): string {
  const base =
    apiPath +
    Object.keys(params)
      .sort()
      .map((k) => `${k}${params[k]}`)
      .join("");
  return crypto
    .createHmac("sha256", appSecret)
    .update(base)
    .digest("hex")
    .toUpperCase();
}

// ---------- Kiểu dữ liệu Lazada trả về ----------

/** Bao ngoài chuẩn của Lazada: `code` "0" là thành công. */
export interface LazadaEnvelope {
  code?: string;
  type?: string;
  message?: string;
  request_id?: string;
}

/** Payload token (cả create lẫn refresh) — các trường nằm Ở NGOÀI, không bọc data. */
export interface LazadaTokenData extends LazadaEnvelope {
  access_token?: string;
  refresh_token?: string;
  /** Thời hạn access_token tính bằng GIÂY kể từ hiện tại (app này: 7 ngày). */
  expires_in?: number;
  /** Thời hạn refresh_token tính bằng GIÂY kể từ hiện tại (app này: 30 ngày). */
  refresh_expires_in?: number;
  /** Nước + seller_id của từng thị trường mà tài khoản uỷ quyền. */
  country_user_info?: {
    country?: string;
    user_id?: string;
    seller_id?: string;
    short_code?: string;
  }[];
  /** Email/tài khoản Seller Center đã uỷ quyền. */
  account?: string;
  country?: string;
}

export interface LazadaSellerInfo {
  seller_id?: number | string;
  name?: string;
  short_code?: string;
  email?: string;
  location?: string;
  status?: string;
}

interface LazadaSellerData extends LazadaEnvelope {
  data?: LazadaSellerInfo;
}

function ensureOk<T extends LazadaEnvelope>(json: T, ctx: string): T {
  // Lazada trả code "0" (chuỗi) khi thành công; mã khác kèm type/message.
  if (json.code && json.code !== "0") {
    throw new Error(
      `Lazada ${ctx} lỗi: ${json.code} — ${json.message || json.type || "không rõ"}`
    );
  }
  return json;
}

// ---------- Gọi API (chung cho host auth lẫn host nghiệp vụ) ----------

/**
 * Helper gọi một API Lazada dạng GET: tự ghép common params (app_key,
 * timestamp ms, sign_method) + params truyền vào, ký rồi bóc lớp bao.
 * `host` phân biệt máy chủ xác thực (auth.lazada.com/rest) với máy chủ
 * nghiệp vụ (api.lazada.vn/rest) — path token nằm bên auth.
 */
export async function callLazada<T extends LazadaEnvelope>(
  host: string,
  path: string,
  params: Record<string, string>,
  ctx: string,
  cfg: LazadaConfig
): Promise<T> {
  const all: Record<string, string> = {
    ...params,
    app_key: cfg.appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()), // Lazada dùng MILI-GIÂY (khác Shopee dùng giây)
  };
  const sign = signLazada(cfg.appSecret, path, all);
  const qs = new URLSearchParams({ ...all, sign }).toString();
  const call = async () => {
    const res = await platformFetch("LAZADA", `${host}${path}?${qs}`, { method: "GET" });
    if (res.status === 429) throw new Error(`Lazada ${ctx} lỗi: HTTP 429 — vượt trần gọi API`);
    return ensureOk((await res.json()) as T, ctx);
  };
  // Van an toàn theo app cho Sponsored Solutions (Ads) — services/api-budget.ts.
  return isLazadaAdsPath(path)
    ? withApiBudget(`lazada:${cfg.appKey}`, call, classifyLazadaAdsRateLimit, lazadaShopKey(params.access_token))
    : call();
}

/** Path nhóm quảng cáo Lazada (Sponsored Solutions). */
function isLazadaAdsPath(path: string): boolean {
  return path.includes("/sponsor/");
}

/**
 * Lazada không tách mã theo tầng rõ như Shopee: "ApiCallLimit"/"call limit"
 * là trần theo app (quota ngày) → đóng cầu dao; 901 "retry in the next
 * second" là nghẽn thoáng theo shop → chỉ lùi gian.
 */
export function classifyLazadaAdsRateLimit(err: unknown): "partner" | "shop" | null {
  const msg = err instanceof Error ? err.message : String(err);
  // ApiCallLimit = hạn mức gọi của APP (LazOP) → cầu dao. 28/09: HTTP 429 /
  // "too many" trần không có mã app → tầng SHOP (như Shopee), api-budget đếm
  // bão nhiều gian mới đóng cầu dao chung.
  if (/ApiCallLimit|CallLimit|call limit/i.test(msg)) return "partner";
  if (/rate limit|too many|HTTP 429|(^|[^0-9])901([^0-9]|$)/i.test(msg)) return "shop";
  return null;
}

/**
 * Helper gọi API Lazada dạng POST (im/message/send...): chữ ký tính y hệt GET
 * trên TOÀN BỘ param, nhưng param gửi trong body x-www-form-urlencoded theo
 * chuẩn LazOP (SDK chính hãng cũng gửi form, không phải JSON).
 */
export async function callLazadaPost<T extends LazadaEnvelope>(
  host: string,
  path: string,
  params: Record<string, string>,
  ctx: string,
  cfg: LazadaConfig
): Promise<T> {
  const all: Record<string, string> = {
    ...params,
    app_key: cfg.appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
  };
  const sign = signLazada(cfg.appSecret, path, all);
  const body = new URLSearchParams({ ...all, sign }).toString();
  const res = await platformFetch("LAZADA", `${host}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  return ensureOk((await res.json()) as T, ctx);
}

// ---------- Token ----------

/** Đổi `code` (nhận ở callback) lấy access_token/refresh_token. */
export async function createToken(
  code: string,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaTokenData> {
  return callLazada<LazadaTokenData>(
    LAZADA_ENDPOINTS.auth,
    LAZADA_PATHS.tokenCreate,
    { code },
    "đổi token",
    cfg
  );
}

/** Làm mới access_token bằng refresh_token trước khi hết hạn. */
export async function refreshToken(
  refresh: string,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaTokenData> {
  return callLazada<LazadaTokenData>(
    LAZADA_ENDPOINTS.auth,
    LAZADA_PATHS.tokenRefresh,
    { refresh_token: refresh },
    "refresh token",
    cfg
  );
}

// ---------- Đơn hàng (Order API) ----------

/** Một đơn trong danh sách /orders/get (chỉ các trường Hubsell dùng). */
export interface LazadaOrder {
  order_id?: number | string;
  /** Mã đơn hiển thị cho người bán — Hubsell dùng làm orderCode. */
  order_number?: number | string;
  /** Lazada trả MẢNG trạng thái (đơn nhiều kiện có thể lệch nhau). */
  statuses?: string[];
  /** Tổng tiền đơn — Lazada trả CHUỖI ("259000.00"). */
  price?: string;
  /** Phí vận chuyển KHÁCH TRẢ ở cấp đơn (nếu Lazada trả về). */
  shipping_fee?: number | string;
  created_at?: string; // ISO 8601 kèm múi giờ, vd "2026-07-28T17:49:00+0700"
  updated_at?: string;
  customer_first_name?: string;
  customer_last_name?: string;
  address_shipping?: { first_name?: string; last_name?: string; phone?: string };
  items_count?: number;
  /** Trường khác Lazada trả kèm — đọc phòng thủ, soi bằng sample log. */
  [k: string]: unknown;
}

interface LazadaOrderListData extends LazadaEnvelope {
  data?: { count?: number; orders?: LazadaOrder[] };
}

export interface LazadaOrderListParams {
  accessToken: string;
  /** Mốc ISO 8601 — chỉ lấy đơn TẠO sau thời điểm này. */
  createdAfter?: string;
  /**
   * Mốc ISO 8601 trên của trục ngày tạo (đi cùng createdAfter; tài liệu: "before or
   * on") — lượt nạp lịch sử chạm trần trang thì neo lại ở đây để đọc tiếp phần cũ
   * hơn (readLazadaOrderList, 21/12/2026). Bỏ trống = tới hiện tại.
   */
  createdBefore?: string;
  /**
   * Mốc ISO 8601 — lấy đơn có BIẾN ĐỘNG (đổi trạng thái, kể cả sàn báo hoàn)
   * sau thời điểm này. Ưu tiên hơn createdAfter khi truyền cả hai: worker nền
   * quét trục update để bắt đơn cũ vừa chuyển "đang hoàn".
   */
  updatedAfter?: string;
  /** Mốc ISO 8601 trên của trục biến động (đi cùng updatedAfter) — mốc nước của worker. */
  updatedBefore?: string;
  offset?: number;
  /** Tối đa 100 đơn/trang theo giới hạn Lazada. */
  limit?: number;
}

/** Lấy một trang danh sách đơn theo mốc `createdAfter` HOẶC `updatedAfter`. */
export async function getOrders(
  params: LazadaOrderListParams,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ count: number; orders: LazadaOrder[] }> {
  const byUpdate = Boolean(params.updatedAfter);
  const data = await callLazada<LazadaOrderListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.orderList,
    {
      access_token: params.accessToken,
      ...(byUpdate
        ? {
            update_after: params.updatedAfter!,
            ...(params.updatedBefore ? { update_before: params.updatedBefore } : {}),
          }
        : {
            created_after: params.createdAfter!,
            ...(params.createdBefore ? { created_before: params.createdBefore } : {}),
          }),
      offset: String(params.offset ?? 0),
      limit: String(params.limit ?? 100),
      sort_by: byUpdate ? "updated_at" : "created_at",
      // MỚI NHẤT TRƯỚC (14/10/2026, lát 3.1): chạm chốt chặn số trang thì phần
      // bị bỏ là đơn CŨ nhất, như Shopee/TikTok — trước đây ASC nên bị cắt là
      // mất đúng đơn MỚI NHẤT. Với phân trang offset, DESC còn an toàn hơn khi
      // có biến động giữa chừng: đơn vừa đổi nhảy lên ĐẦU, các trang sau chỉ đọc
      // trùng (upsert vô hại); ASC thì đơn đó nhảy xuống CUỐI, trang kế bị hụt
      // một dòng ở biên — mất đơn mà không ai biết.
      sort_direction: "DESC",
    },
    "orders/get",
    cfg
  );
  return { count: data.data?.count ?? 0, orders: data.data?.orders ?? [] };
}

interface LazadaSingleOrderData extends LazadaEnvelope {
  data?: LazadaOrder;
}

/**
 * Lấy chi tiết MỘT đơn theo order_id (webhook đơn real-time chỉ có
 * trade_order_id, không có mốc thời gian để lọc qua /orders/get).
 * LƯU Ý: /order/get trả `statuses` cùng dạng MẢNG như /orders/get.
 */
export async function getOrder(
  accessToken: string,
  orderId: number | string,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaOrder | null> {
  const data = await callLazada<LazadaSingleOrderData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.orderGet,
    { access_token: accessToken, order_id: String(orderId) },
    "order/get",
    cfg
  );
  return data.data ?? null;
}

/**
 * Một dòng hàng trong /orders/items/get. LƯU Ý đặc thù Lazada: MỖI DÒNG LÀ MỘT
 * ĐƠN VỊ SẢN PHẨM (khách mua 3 cái = 3 dòng lặp), không có trường quantity —
 * tầng sync phải tự đếm số dòng trùng SKU.
 */
export interface LazadaOrderItem {
  order_item_id?: number | string;
  name?: string;
  /** SKU người bán tự đặt (SellerSku) — khoá liên kết kho Hubsell. */
  sku?: string;
  /** SKU hệ thống Lazada sinh (đuôi định danh sàn). */
  shop_sku?: string;
  variation?: string;
  /** Giá khách thực trả cho đơn vị này (sau khuyến mãi người bán). */
  paid_price?: number | string;
  item_price?: number | string;
  status?: string;
  product_main_image?: string;
  product_id?: number | string;
  // ---- Chi tiết vận chuyển & voucher cấp dòng hàng (đọc phòng thủ) ----
  /** Phí vận chuyển KHÁCH TRẢ cho dòng hàng này. */
  shipping_amount?: number | string;
  /** Cước vận chuyển gốc trước giảm giá. */
  shipping_fee_original?: number | string;
  /** Giảm giá vận chuyển do NỀN TẢNG bù. */
  shipping_fee_discount_platform?: number | string;
  /** Giảm giá vận chuyển do NGƯỜI BÁN chịu. */
  shipping_fee_discount_seller?: number | string;
  /** Chi phí dịch vụ vận chuyển (một số bản API dùng tên này). */
  shipping_service_cost?: number | string;
  voucher_platform?: number | string;
  voucher_seller?: number | string;
  // ---- Vận chuyển: mã vận đơn + hãng (cấp DÒNG HÀNG — Lazada tách kiện) ----
  /** Mã vận đơn của kiện chứa dòng hàng này — thứ kho quét trên tem. */
  tracking_code?: string;
  /** Mã vận đơn tạm cấp trước (một số luồng dùng tên này khi chưa chốt). */
  tracking_code_pre?: string;
  /** Tên hãng vận chuyển ("Ninja Van", "GHN"...) — map sang enum Carrier. */
  shipment_provider?: string;
  /** Trường khác Lazada trả kèm — soi bằng sample log. */
  [k: string]: unknown;
}

interface LazadaMultiOrderItemsData extends LazadaEnvelope {
  data?: {
    order_id?: number | string;
    order_number?: number | string;
    order_items?: LazadaOrderItem[];
  }[];
}

/** Lấy dòng hàng của NHIỀU đơn (≤50 order_id/lần) — trả map theo order_id. */
export async function getMultipleOrderItems(
  accessToken: string,
  orderIds: (number | string)[],
  cfg: LazadaConfig = getLazadaConfig()
): Promise<Map<string, LazadaOrderItem[]>> {
  const data = await callLazada<LazadaMultiOrderItemsData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.orderItemsGet,
    {
      access_token: accessToken,
      // Lazada nhận mảng JSON trong query: order_ids=[123,456]
      order_ids: `[${orderIds.map((id) => String(id)).join(",")}]`,
    },
    "orders/items/get",
    cfg
  );
  const bySn = new Map<string, LazadaOrderItem[]>();
  for (const row of data.data ?? []) {
    if (row.order_id == null) continue;
    bySn.set(String(row.order_id), row.order_items ?? []);
  }
  return bySn;
}

// ---------- Sản phẩm (Product API) ----------

/** Một biến thể (SKU) trong /products/get — tên trường của Lazada viết HOA đầu. */
export interface LazadaProductSku {
  SkuId?: number | string;
  SellerSku?: string;
  ShopSku?: string;
  quantity?: number;
  price?: number | string;
  special_price?: number | string;
  Status?: string; // active / inactive / deleted
  Images?: string[];
  /** Chuỗi thuộc tính phân loại, vd "Đỏ, XL" — payload thật thường KHÔNG có. */
  Variation?: string;
  /** Thuộc tính phân loại thật của /products/get, vd {color_family: "Nâu", size: "3-5kg"}. */
  saleProp?: Record<string, unknown>;
}

export interface LazadaProduct {
  item_id?: number | string;
  status?: string;
  attributes?: { name?: string };
  images?: string[];
  skus?: LazadaProductSku[];
  /** Mili-giây epoch dạng chuỗi (response mẫu docs /products/get: "1611554725000"). */
  updated_time?: string | number;
}

interface LazadaProductListData extends LazadaEnvelope {
  data?: { total_products?: number; products?: LazadaProduct[] };
}

/**
 * Lấy một trang sản phẩm (filter=all để không sót hàng ẩn/hết lượt bán).
 * `updateAfter` (ISO 8601) = chỉ sản phẩm cập nhật từ mốc đó trở đi — docs /products/get (đọc
 * 05/11/2026): "updated after or on the specified date"; offset tối đa 10.000, limit tối đa 50.
 */
export async function getProducts(
  accessToken: string,
  offset: number,
  limit: number,
  cfg: LazadaConfig = getLazadaConfig(),
  updateAfter?: string
): Promise<{ total: number; products: LazadaProduct[] }> {
  const data = await callLazada<LazadaProductListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.productsGet,
    {
      access_token: accessToken,
      filter: "all",
      offset: String(offset),
      limit: String(limit),
      ...(updateAfter ? { update_after: updateAfter } : {}),
    },
    "products/get",
    cfg
  );
  return {
    total: data.data?.total_products ?? 0,
    products: data.data?.products ?? [],
  };
}

/**
 * Sinh KHOÁ SKU CHUẨN cho một dòng hàng/biến thể Lazada — DÙNG CHUNG cho cả
 * đồng bộ sản phẩm lẫn đồng bộ đơn để hai luồng luôn khớp khoá (như Shopee).
 * Ưu tiên SellerSku người bán tự đặt; trống thì dựng khoá tổng hợp từ id sàn.
 */
export function lazadaChannelSku(opts: {
  sellerSku?: string;
  shopSku?: string;
  itemId?: number | string;
  skuId?: number | string;
}): string {
  const seller = opts.sellerSku?.trim();
  if (seller) return seller;
  const shop = opts.shopSku?.trim();
  if (shop) return shop;
  return `LZD-${opts.itemId ?? "0"}-${opts.skuId ?? "0"}`;
}

// ---------- Reverse Order API (hoàn/trả — READ-ONLY) ----------

/**
 * MỘT DÒNG của yêu cầu hoàn (mỗi dòng = MỘT ĐƠN VỊ hàng, cùng quy ước với dòng
 * đơn Lazada). Sàn trả toàn chuỗi — parse số ở tầng dùng. Đối chiếu response
 * example docs GetReverseOrdersForSeller 19/08/2026.
 */
export interface LazadaReverseOrderLine {
  reverse_order_line_id?: string | number;
  trade_order_line_id?: string | number;
  seller_sku_id?: string;
  platform_sku_id?: string;
  /** "true"/"false" dạng chuỗi — dòng này có hoàn tiền cho khách không. */
  is_need_refund?: string | boolean;
  refund_amount?: string | number;
  item_unit_price?: string | number;
  /** Trạng thái yêu cầu hoàn của dòng (vd REQUEST_INITIATE...) — docs KHÔNG
   *  liệt kê đủ enum, lưu nguyên văn, chỉ nhận diện chết qua CANCEL/REJECT. */
  reverse_status?: string;
  /** Trạng thái kho vận chiều hoàn (vd RETURN_CANCELED, INITIAL...). */
  ofc_status?: string;
  /** QC kho: scrap / return_to_merchant / return_to_customer / not_returned... */
  whqc_decision?: string;
  tracking_number?: string;
  reason_text?: string;
  reason_code?: string | number;
  return_order_line_gmt_create?: string | number;
  return_order_line_gmt_modified?: string | number;
  is_dispute?: string | boolean;
  [k: string]: unknown;
}

export interface LazadaReverseOrder {
  reverse_order_id?: string | number;
  trade_order_id?: string | number;
  /** CANCEL (hủy trước giao) / RETURN / ONLY_REFUND... — docs không liệt kê đủ. */
  request_type?: string;
  /** true = kiện hoàn trả về NGƯỜI BÁN (RTM), false = về kho sàn (RTW). */
  is_rtm?: string | boolean;
  reverse_order_lines?: LazadaReverseOrderLine[];
  /** GetReverseOrderDetail đặt tên khác cho cùng mảng dòng. */
  reverseOrderLineDTOList?: LazadaReverseOrderLine[];
  [k: string]: unknown;
}

interface LazadaReverseOrdersData extends LazadaEnvelope {
  result?: {
    total?: string | number;
    page_no?: string | number;
    page_size?: string | number;
    items?: LazadaReverseOrder[];
  };
}

export interface LazadaReverseOrdersParams {
  accessToken: string;
  /** Trang bắt đầu từ 1 (response example "page_no": "1"). */
  pageNo: number;
  pageSize?: number;
  /** Lọc theo BIẾN ĐỘNG dòng hoàn — docs ghi "Milliseconds" nhưng DATA THẬT
   *  trả GIÂY (probe 20/08: return_order_line_gmt_modified 1734669213);
   *  đơn vị truyền vào do caller quyết qua giá trị. */
  modifiedFromMs?: number;
  modifiedToMs?: number;
  /** Lọc thẳng theo MỘT đơn gốc (trade_order_id). */
  tradeOrderId?: string;
}

/** DS yêu cầu hoàn/hủy của shop — trang kết quả + tổng để caller tự phân trang. */
export async function getReverseOrders(
  params: LazadaReverseOrdersParams,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ items: LazadaReverseOrder[]; total: number }> {
  const data = await callLazada<LazadaReverseOrdersData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.reverseOrders,
    {
      access_token: params.accessToken,
      page_no: String(params.pageNo),
      page_size: String(params.pageSize ?? 50),
      ...(params.modifiedFromMs != null
        ? { ReverseOrderLineModifiedTimeRangeStart: String(params.modifiedFromMs) }
        : {}),
      ...(params.modifiedToMs != null
        ? { ReverseOrderLineModifiedTimeRangeEnd: String(params.modifiedToMs) }
        : {}),
      ...(params.tradeOrderId ? { trade_order_id: params.tradeOrderId } : {}),
    },
    "reverse/getreverseordersforseller",
    cfg
  );
  return {
    items: data.result?.items ?? [],
    total: Number(data.result?.total ?? 0) || 0,
  };
}

/**
 * Quyết định yêu cầu hủy của người mua (reverse order request_type CANCEL):
 * agree = true → hủy đơn, false → tiếp tục giao. Mô tả docs ghi "Seller
 * initiates a cancelation" nhưng tham số agree_cancel cho thấy đây là quyết
 * định trên yêu cầu đã có — CHƯA thử thật (23/10/2026), log lỗi E0131 nếu sai.
 */
export async function decideReverseOrderCancel(
  params: { accessToken: string; reverseOrderId: string; agree: boolean; reasonCode?: number },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<void> {
  await callLazada<LazadaEnvelope>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.reverseCancelDecide,
    {
      access_token: params.accessToken,
      reverse_order_id: params.reverseOrderId,
      agree_cancel: params.agree ? "true" : "false",
      ...(params.reasonCode != null ? { reason_code: String(params.reasonCode) } : {}),
    },
    "reverse/cancel/seller/decide",
    cfg
  );
}

// ---------- Cập nhật tồn kho lên sàn ----------

/** Escape 5 ký tự đặc biệt XML — SellerSku người bán đặt có thể chứa "&", "<"... */
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Đẩy tồn KHẢ BÁN tuyệt đối của MỘT SKU lên Lazada (UpdateSellableQuantity).
 * Định danh bằng ItemId + SkuId (bóc từ ChannelProduct.externalId "itemId-skuId")
 * — KHÔNG dùng channelSku vì có thể là khoá tổng hợp "LZD-..." khi người bán
 * không đặt SellerSku. Lazada trả code "0" khi thành công; 501 kèm detail theo
 * SKU, 901 là rate-limit ("retry in the next second") — đều ném lỗi để worker
 * retry theo lịch riêng.
 */
export async function updateLazadaSellableStock(
  params: {
    accessToken: string;
    itemId: string;
    skuId: string;
    quantity: number;
    /** SellerSku thật (nếu biết) — gửi kèm cho khớp demo tài liệu, không bắt buộc. */
    sellerSku?: string;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<void> {
  const sellerSkuTag = params.sellerSku
    ? `<SellerSku>${escapeXml(params.sellerSku)}</SellerSku>`
    : "";
  const payload =
    `<Request><Product><Skus><Sku>` +
    `<ItemId>${escapeXml(params.itemId)}</ItemId>` +
    `<SkuId>${escapeXml(params.skuId)}</SkuId>` +
    sellerSkuTag +
    `<SellableQuantity>${Math.max(0, Math.trunc(params.quantity))}</SellableQuantity>` +
    `</Sku></Skus></Product></Request>`;

  await callLazadaPost(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.stockSellableUpdate,
    { access_token: params.accessToken, payload },
    "product/stock/sellable/update",
    cfg
  );
}

// ---------- Tài chính (Finance API) ----------

/**
 * MỘT DÒNG PHÍ trong sao kê /finance/transaction/details/get. Mỗi đơn quyết
 * toán sinh NHIỀU dòng: tiền hàng (+), hoa hồng (−), phí thanh toán (−), phí
 * vận chuyển (±), voucher (±)... `amount` là CHUỖI CÓ DẤU ("−" là sàn trừ shop).
 * Tên trường Lazada trả không đồng nhất giữa bản docs (snake/camel) — tầng
 * service đọc phòng thủ cả hai kiểu.
 */
export interface LazadaTransaction {
  order_no?: number | string;
  orderNo?: number | string;
  fee_name?: string;
  feeName?: string;
  transaction_type?: string;
  transactionType?: string;
  amount?: string | number;
  paid_status?: string;
  paidStatus?: string;
  transaction_date?: string;
  transactionDate?: string;
  statement?: string;
  [k: string]: unknown;
}

interface LazadaTransactionData extends LazadaEnvelope {
  data?: LazadaTransaction[];
}

export interface LazadaTransactionParams {
  accessToken: string;
  /** Mốc đầu/cuối dạng YYYY-MM-DD — Lazada giới hạn mỗi lần gọi ≤30 ngày. */
  startTime: string;
  endTime: string;
  offset?: number;
  /** Tối đa 500 dòng/trang theo giới hạn Lazada. */
  limit?: number;
  /**
   * Chỉ lấy giao dịch của MỘT đơn (tham số trade_order_id — docs
   * /finance/transaction/details/get, đọc 02/10/2026). Docs ghi khoảng
   * start_time–end_time phải dưới 180 ngày.
   */
  tradeOrderId?: string;
}

/** Lấy một trang sao kê giao dịch tài chính (mọi loại — trans_type=-1). */
export async function getTransactionDetails(
  params: LazadaTransactionParams,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaTransaction[]> {
  const data = await callLazada<LazadaTransactionData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.transactionDetails,
    {
      access_token: params.accessToken,
      trans_type: "-1",
      start_time: params.startTime,
      end_time: params.endTime,
      offset: String(params.offset ?? 0),
      limit: String(params.limit ?? 500),
      ...(params.tradeOrderId ? { trade_order_id: params.tradeOrderId } : {}),
    },
    "finance/transaction/details/get",
    cfg
  );
  return data.data ?? [];
}

/**
 * MỘT ĐỢT CHI TIỀN (payout statement) trong /finance/payout/status/get — mỗi
 * kỳ sao kê Lazada chốt một đợt chuyển tiền về ngân hàng người bán.
 *
 * Docs open.lazada.com chặn đọc tự động nên tên trường khai PHÒNG THỦ cả
 * snake/camel (cùng bài học fee_name của getTransactionDetails); hình dạng
 * THẬT đối chiếu bằng scripts/lazada-payout-probe.ts trên shop đã liên kết
 * trước khi tin — tầng service chỉ đọc qua các hàm chuẩn hoá bên payouts.ts.
 */
export interface LazadaPayout {
  statement_number?: string;
  statementNumber?: string;
  payout_amount?: string | number;
  payoutAmount?: string | number;
  /** Trạng thái đã chi — Lazada từng trả "paid"/"unpaid" hoặc cờ boolean. */
  paid?: string | boolean;
  paid_status?: string;
  paidStatus?: string;
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  updatedAt?: string;
  [k: string]: unknown;
}

interface LazadaPayoutData extends LazadaEnvelope {
  /** Bao ngoài có thể là mảng thẳng hoặc bọc thêm một lớp — chuẩn hoá ở dưới. */
  data?: unknown;
}

/**
 * Lấy danh sách đợt chi tiền tạo sau mốc `createdAfter` (YYYY-MM-DD).
 * READ-ONLY — tuyệt đối không có thao tác chuyển/rút tiền nào ở đây.
 */
export async function getPayoutStatus(
  params: { accessToken: string; createdAfter: string },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaPayout[]> {
  const data = await callLazada<LazadaPayoutData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.payoutStatus,
    {
      access_token: params.accessToken,
      created_after: params.createdAfter,
    },
    "finance/payout/status/get",
    cfg
  );
  // Chuẩn hoá lớp bao: mảng thẳng, hoặc object chứa đúng MỘT mảng bên trong.
  const raw = data.data;
  if (Array.isArray(raw)) return raw as LazadaPayout[];
  if (raw && typeof raw === "object") {
    const firstArray = Object.values(raw).find((v) => Array.isArray(v));
    if (firstArray) return firstArray as LazadaPayout[];
  }
  return [];
}

// ---------- Đánh giá sản phẩm (Product Review API) ----------
// Path đã đối chiếu tài liệu open.lazada.com (07/08/2026). Đặc thù Lazada:
// KHÔNG có API list review toàn shop — /review/seller/list bắt buộc item_id,
// tầng service phải quét theo danh sách sản phẩm của shop.

/** Một đánh giá trong /review/seller/list. */
export interface LazadaReview {
  id?: number | string;
  review_content?: string;
  seller_reply?: string;
  create_time?: string | number; // epoch MILI-giây (Lazada trả chuỗi)
  review_type?: string; // PRODUCT_REVIEW / SELLER_REVIEW...
  review_images?: unknown[];
  review_videos?: unknown[];
}

/** Một cụm đánh giá của MỘT đơn hàng trên MỘT sản phẩm. */
export interface LazadaReviewGroup {
  item_id?: number | string;
  order_id?: number | string;
  ratings?: {
    product_rating?: string | number;
    seller_rating?: string | number;
    logistics_rating?: string | number;
  };
  reviews?: LazadaReview[];
}

interface LazadaReviewListData extends LazadaEnvelope {
  data?: { current?: string | number; total?: string | number; data?: LazadaReviewGroup[] };
}

/** DS đánh giá của MỘT sản phẩm (page_size ≤50; status_filter NOT_REPLIED được). */
export async function getItemReviews(
  params: {
    accessToken: string;
    itemId: number | string;
    pageSize?: number;
    current?: number;
    statusFilter?: "NOT_REPLIED";
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaReviewGroup[]> {
  const data = await callLazada<LazadaReviewListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.reviewList,
    {
      access_token: params.accessToken,
      item_id: String(params.itemId),
      page_size: String(params.pageSize ?? 50),
      current: String(params.current ?? 1),
      ...(params.statusFilter ? { status_filter: params.statusFilter } : {}),
    },
    "review/seller/list",
    cfg
  );
  return data.data?.data ?? [];
}

/** Trả lời một đánh giá theo review id (content ≤500 ký tự, chỉ text). */
export async function replyReview(
  params: { accessToken: string; reviewId: number | string; content: string },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<void> {
  await callLazada(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.reviewReplyAdd,
    {
      access_token: params.accessToken,
      id: String(params.reviewId),
      content: params.content.slice(0, 500),
    },
    "review/seller/reply/add",
    cfg
  );
}

// ---------- Chat với người mua (Instant Messaging API) ----------

/** Một hội thoại trong /im/session/list (tên trường đọc phòng thủ). */
export interface LazadaImSession {
  session_id?: string;
  sessionId?: string;
  title?: string; // tên người mua
  buyer_id?: number | string;
  last_message_content?: string;
  latest_message_content?: string;
  unread_count?: number;
  unreadCount?: number;
  last_message_time?: number | string;
  [k: string]: unknown;
}

interface LazadaImSessionListData extends LazadaEnvelope {
  data?: {
    session_list?: LazadaImSession[];
    sessionList?: LazadaImSession[];
    next_start_time?: number | string;
    last_session_id?: string;
    has_more?: boolean;
  };
}

/** DS hội thoại chat (trang đầu: start_time = hiện tại theo MILI-giây). */
export async function getImSessions(
  params: {
    accessToken: string;
    pageSize?: number;
    startTime?: number;
    lastSessionId?: string;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaImSession[]> {
  const data = await callLazada<LazadaImSessionListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.imSessionList,
    {
      access_token: params.accessToken,
      start_time: String(params.startTime ?? Date.now()),
      page_size: String(params.pageSize ?? 20),
      ...(params.lastSessionId ? { last_session_id: params.lastSessionId } : {}),
    },
    "im/session/list",
    cfg
  );
  return data.data?.session_list ?? data.data?.sessionList ?? [];
}

/** Một tin nhắn trong /im/message/list (tên trường đọc phòng thủ). */
export interface LazadaImMessage {
  message_id?: string;
  messageId?: string;
  /** 1 = text; các template khác (ảnh/đơn/voucher) hiển thị dạng mô tả. */
  template_id?: number | string;
  templateId?: number | string;
  content?: string; // JSON string {"txt":"..."} với template 1
  from_account_type?: number | string; // phân biệt shop/người mua
  fromAccountType?: number | string;
  send_time?: number | string;
  sendTime?: number | string;
  [k: string]: unknown;
}

interface LazadaImMessageListData extends LazadaEnvelope {
  data?: {
    message_list?: LazadaImMessage[];
    messageList?: LazadaImMessage[];
    next_start_time?: number | string;
    last_message_id?: string;
    has_more?: boolean;
  };
}

/** DS tin nhắn một hội thoại (trang đầu: start_time = hiện tại MILI-giây). */
export async function getImMessages(
  params: {
    accessToken: string;
    sessionId: string;
    pageSize?: number;
    startTime?: number;
    lastMessageId?: string;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaImMessage[]> {
  const data = await callLazada<LazadaImMessageListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.imMessageList,
    {
      access_token: params.accessToken,
      session_id: params.sessionId,
      start_time: String(params.startTime ?? Date.now()),
      page_size: String(params.pageSize ?? 25),
      ...(params.lastMessageId ? { last_message_id: params.lastMessageId } : {}),
    },
    "im/message/list",
    cfg
  );
  return data.data?.message_list ?? data.data?.messageList ?? [];
}

/** Gửi MỘT tin nhắn văn bản vào hội thoại (template_id=1). */
export async function sendImMessage(
  params: { accessToken: string; sessionId: string; text: string },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<void> {
  await callLazadaPost(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.imMessageSend,
    {
      access_token: params.accessToken,
      session_id: params.sessionId,
      template_id: "1",
      txt: params.text,
    },
    "im/message/send",
    cfg
  );
}

// ---------- Trợ lý quảng cáo (Sponsored Solutions API, READ-ONLY) ----------
//
// Envelope nhóm LSS KHÁC các API seller thường: payload nằm ở `result` cấp 1
// (searchCampaignList/searchAdgroupList) hoặc `result.result` (nhóm report),
// KHÔNG có `data`. Metric trống Lazada trả CHUỖI "-" (đã thấy trong probe thật
// 12/08/2026 trên shop DarkMan) — mọi số đi qua lazAdsNum, đừng Number() thẳng.

/** Đổi giá trị LSS (number | chuỗi | "-") về number; "-"/rác → 0. */
export function lazAdsNum(v: unknown): number {
  if (v == null || v === "-" || v === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Một campaign trong searchCampaignList (tên trường đọc phòng thủ). */
export interface LazadaAdsCampaign {
  campaignId?: number | string;
  campaignName?: string;
  /** 1 = đang online; 0 = offline (tắt); 9 = đã xóa. */
  status?: number | string;
  /** Công tắc bật/tắt của chủ shop (1/0) — tách khỏi status tổng hợp. */
  campaignSwitchStatus?: number | string;
  campaignScheduleStatus?: number | string;
  /** 0 = HẾT ngân sách ngày (nguyên liệu cảnh báo). */
  campaignDailyBudgetStatus?: number | string;
  /** 0 = VÍ ADS HẾT TIỀN (nguyên liệu cảnh báo, khỏi gọi API ví riêng). */
  adAccountBalanceStatus?: number | string;
  haveActiveAdStatus?: number | string;
  /** VND nguyên; -1 = không giới hạn. */
  dailyBudget?: number | string;
  startDate?: string; // yyyy-MM-dd
  /** "3020-12-30" = không hẹn ngày tắt. */
  endDate?: string;
  spend?: number | string;
  clicks?: number | string;
  impressions?: number | string;
  ctr?: number | string;
  cpc?: number | string;
  storeRevenue?: number | string;
  storeOrders?: number | string;
  storeUnitsSold?: number | string;
  storeRoi?: number | string;
  [k: string]: unknown;
}

interface LazadaAdsCampaignListData extends LazadaEnvelope {
  result?: LazadaAdsCampaign[];
  totalCount?: number | string;
  success?: boolean | string;
  errorMsg?: string;
}

/**
 * DS campaign Sponsored Solutions (phân trang). startDate/endDate là tham số
 * BẮT BUỘC của sàn nhưng lọc rất lỏng (probe: range 1 năm vẫn trả campaign tạo
 * 2022) — cứ truyền cửa sổ rộng để không sót campaign cũ đang tắt.
 */
export async function getAdsCampaignList(
  params: {
    accessToken: string;
    startDate: string; // yyyy-MM-dd
    endDate: string;
    pageNo: number;
    pageSize?: number;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ campaigns: LazadaAdsCampaign[]; totalCount: number }> {
  const data = await callLazada<LazadaAdsCampaignListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.adsCampaignList,
    {
      access_token: params.accessToken,
      bizCode: LAZADA_ADS_BIZ_CODE,
      startDate: params.startDate,
      endDate: params.endDate,
      pageNo: String(params.pageNo),
      pageSize: String(params.pageSize ?? 100),
    },
    "sponsor/campaign/searchCampaignList",
    cfg
  );
  return {
    campaigns: data.result ?? [],
    totalCount: lazAdsNum(data.totalCount),
  };
}

/** Một adgroup (= MỘT sản phẩm chạy ads) trong searchAdgroupList. */
export interface LazadaAdsAdgroup {
  adgroupId?: number | string;
  adgroupName?: string;
  /** item_id sàn — khớp ChannelProduct.externalId dạng "itemId-skuId". */
  itemId?: number | string;
  bidPrice?: number | string;
  adSwitchStatus?: number | string;
  adApproveStatus?: number | string;
  productStockStatus?: number | string;
  status?: number | string;
  spend?: number | string;
  storeRevenue?: number | string;
  storeOrders?: number | string;
  [k: string]: unknown;
}

interface LazadaAdsAdgroupListData extends LazadaEnvelope {
  result?: LazadaAdsAdgroup[];
  totalCount?: number | string;
}

/** DS adgroup (sản phẩm) của MỘT campaign — nguồn itemIds để map biên lãi SKU. */
export async function getAdsAdgroupList(
  params: {
    accessToken: string;
    campaignId: string | number;
    startDate: string;
    endDate: string;
    pageNo: number;
    pageSize?: number;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ adgroups: LazadaAdsAdgroup[]; totalCount: number }> {
  const data = await callLazada<LazadaAdsAdgroupListData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.adsAdgroupList,
    {
      access_token: params.accessToken,
      bizCode: LAZADA_ADS_BIZ_CODE,
      campaignId: String(params.campaignId),
      startDate: params.startDate,
      endDate: params.endDate,
      pageNo: String(params.pageNo),
      pageSize: String(params.pageSize ?? 100),
    },
    "sponsor/adgroup/searchAdgroupList",
    cfg
  );
  return {
    adgroups: data.result ?? [],
    totalCount: lazAdsNum(data.totalCount),
  };
}

/** Một dòng báo cáo campaign trong getDiscoveryReportCampaign. */
export interface LazadaAdsCampaignReportRow {
  campaignId?: number | string;
  campaignName?: string;
  /** 1 Manual | 2 Automated. */
  campaignType?: number | string;
  /** N Sponsored Search | J Sponsored Product. */
  productType?: string;
  dayBudget?: number | string;
  spend?: number | string;
  impressions?: number | string;
  clicks?: number | string;
  ctr?: number | string;
  cpc?: number | string;
  /** Rổ STORE = broad (mọi đơn của gian trong 30 ngày sau click). */
  storeRevenue?: number | string;
  storeOrders?: number | string;
  storeUnitSold?: number | string;
  storeRoi?: number | string;
  storeCvr?: number | string;
  /** Rổ PRODUCT = direct (đơn của chính SP chạy ads). */
  productRevenue?: number | string;
  productOrders?: number | string;
  productUnitSold?: number | string;
  productCvr?: number | string;
  [k: string]: unknown;
}

interface LazadaAdsCampaignReportData extends LazadaEnvelope {
  result?: {
    result?: LazadaAdsCampaignReportRow[];
    totalCount?: number | string;
    success?: boolean | string;
    errorMsg?: string;
  };
}

/**
 * Báo cáo hiệu suất cấp campaign trong [startDate, endDate] (AGGREGATE cả
 * khoảng — muốn số theo NGÀY thì gọi từng ngày startDate=endDate=D).
 * useRtTable=true khi endDate là hôm nay để lấy số realtime.
 */
export async function getAdsCampaignReport(
  params: {
    accessToken: string;
    startDate: string;
    endDate: string;
    pageNo: number;
    pageSize?: number;
    useRtTable?: boolean;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ rows: LazadaAdsCampaignReportRow[]; totalCount: number }> {
  const data = await callLazada<LazadaAdsCampaignReportData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.adsReportCampaign,
    {
      access_token: params.accessToken,
      startDate: params.startDate,
      endDate: params.endDate,
      pageNo: String(params.pageNo),
      pageSize: String(params.pageSize ?? 100),
      ...(params.useRtTable ? { useRtTable: "true" } : {}),
    },
    "sponsor/report/getDiscoveryReportCampaign",
    cfg
  );
  return {
    rows: data.result?.result ?? [],
    totalCount: lazAdsNum(data.result?.totalCount),
  };
}

/** Một dòng báo cáo từ khóa trong getDiscoveryReportKeyword. */
export interface LazadaAdsKeywordReportRow {
  keyword?: string;
  keywordId?: number | string;
  campaignId?: number | string;
  adgroupId?: number | string;
  adgroupName?: string;
  /** Giá thầu tối đa chủ shop đặt cho từ khóa. */
  maxBid?: number | string;
  spend?: number | string;
  impressions?: number | string;
  clicks?: number | string;
  ctr?: number | string;
  cpc?: number | string;
  storeRevenue?: number | string;
  storeOrders?: number | string;
  storeRoi?: number | string;
  productRevenue?: number | string;
  productOrders?: number | string;
  [k: string]: unknown;
}

interface LazadaAdsKeywordReportData extends LazadaEnvelope {
  result?: {
    result?: LazadaAdsKeywordReportRow[];
    totalCount?: number | string;
  };
}

/**
 * Báo cáo hiệu suất TỪNG TỪ KHÓA trong [startDate, endDate] — vũ khí riêng của
 * Lazada (Shopee không có API keyword). READ-ONLY: nhóm keyword không có API
 * ghi, hành động chỉnh bid/tắt từ khóa là của chủ shop trên Seller Center.
 */
export async function getAdsKeywordReport(
  params: {
    accessToken: string;
    campaignId?: string | number;
    startDate: string;
    endDate: string;
    pageNo: number;
    pageSize?: number;
    useRtTable?: boolean;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<{ rows: LazadaAdsKeywordReportRow[]; totalCount: number }> {
  const data = await callLazada<LazadaAdsKeywordReportData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.adsReportKeyword,
    {
      access_token: params.accessToken,
      ...(params.campaignId != null
        ? { campaignId: String(params.campaignId) }
        : {}),
      startDate: params.startDate,
      endDate: params.endDate,
      pageNo: String(params.pageNo),
      pageSize: String(params.pageSize ?? 100),
      ...(params.useRtTable ? { useRtTable: "true" } : {}),
    },
    "sponsor/report/getDiscoveryReportKeyword",
    cfg
  );
  return {
    rows: data.result?.result ?? [],
    totalCount: lazAdsNum(data.result?.totalCount),
  };
}

/**
 * GHI DUY NHẤT của Trợ lý (GĐ3): bật/tắt một campaign qua updateCampaign.
 * Trả NGUYÊN VĂN envelope (không ném lỗi theo code) — executor và write-probe
 * cần cả phần lỗi để ghi sổ AdsActionLog làm tư liệu chỉnh khi có sự cố thật.
 * POST theo chuẩn LazOP (form-urlencoded, chữ ký y hệt GET).
 */
export async function updateAdsCampaignSwitchRaw(
  params: {
    accessToken: string;
    campaignId: string | number;
    /** 1 = bật (Online), 0 = tắt (Offline). */
    switchStatus: 0 | 1;
  },
  cfg: LazadaConfig = getLazadaConfig()
): Promise<
  LazadaEnvelope & { result?: unknown; success?: boolean | string; errorMsg?: string }
> {
  const path = LAZADA_PATHS.adsCampaignUpdate;
  const all: Record<string, string> = {
    access_token: params.accessToken,
    bizCode: LAZADA_ADS_BIZ_CODE,
    campaignId: String(params.campaignId),
    switchStatus: String(params.switchStatus),
    app_key: cfg.appKey,
    sign_method: "sha256",
    timestamp: String(Date.now()),
  };
  const sign = signLazada(cfg.appSecret, path, all);
  const body = new URLSearchParams({ ...all, sign }).toString();
  const res = await platformFetch("LAZADA", `${LAZADA_ENDPOINTS.api}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  // HTTP 429 có thể không kèm thân JSON — trả envelope lỗi để executor nhận ra
  // "gọi quá nhịp" (thử lại ở xung kế) thay vì vỡ ở res.json().
  if (res.status === 429) {
    const text = await res.text().catch(() => "");
    return { code: "HTTP 429", message: text.slice(0, 200), success: false };
  }
  return (await res.json()) as LazadaEnvelope & {
    result?: unknown;
    success?: boolean | string;
    errorMsg?: string;
  };
}

/** Đọc envelope updateCampaign: thành công khi code "0" và success không phải false. */
export function lazAdsWriteOk(raw: {
  code?: string;
  success?: boolean | string;
}): boolean {
  return (
    (raw.code == null || raw.code === "0") &&
    raw.success !== false &&
    raw.success !== "false"
  );
}

// ---------- Thông tin người bán ----------

/** Lấy thông tin gian hàng (tên, seller_id...) để hiển thị + định danh gian. */
export async function getSellerInfo(
  accessToken: string,
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaSellerInfo> {
  const data = await callLazada<LazadaSellerData>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.sellerGet,
    { access_token: accessToken },
    "seller/get",
    cfg
  );
  return data.data ?? {};
}

// ============================================================
// SẮP XẾP VẬN CHUYỂN + VẬN ĐƠN (Fulfillment API mới — GHI, 04/09/2026)
//
// Lazada không có bước "chọn pickup/dropoff" qua API: cách lấy hàng quyết định
// bởi cài đặt gian trên Seller Center. Hubsell chỉ pack → RTS → tải PDF.
// Hình dạng response đọc PHÒNG THỦ vì tài liệu open.lazada.com không fetch
// được từ máy dev — lần chạy thật đầu tiên log nguyên văn để đối chiếu.
// ============================================================

export interface LazadaPackItemResult {
  order_item_id?: number | string;
  package_id?: string;
  tracking_number?: string;
  shipment_provider?: string;
  /** "0" = thành công; khác 0 kèm msg là lỗi cấp dòng hàng. */
  item_err_code?: string | number;
  msg?: string;
}

export interface LazadaPackOrderResult {
  order_id?: number | string;
  order_item_list?: LazadaPackItemResult[];
}

/**
 * Bóc một khoá khỏi response Fulfillment API — sàn bọc KHÔNG nhất quán: probe
 * thật 04/09 (document/get, Hi.Bé) trả `result` ở TẦNG NGOÀI CÙNG
 * ({result:{data:{pdf_url,file},success:true},code:"0"}), không nằm trong `data`
 * như Order API cũ. Dò lần lượt mọi tầng hay gặp thay vì đoán một hình dạng.
 */
function pickLazadaResult<T>(raw: unknown, key: string): T | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);
  const data = obj(r.data);
  const result = obj(r.result) ?? obj(data?.result);
  const candidates = [r, data, result, obj(result?.data), obj(data?.data)];
  for (const c of candidates) {
    if (c && c[key] !== undefined) return c[key] as T;
  }
  return undefined;
}

/** Sàn báo lỗi nghiệp vụ ở lớp result (success=false) dù envelope code="0". */
function ensureLazadaResultOk(raw: unknown, ctx: string): void {
  const r = (raw ?? {}) as Record<string, unknown>;
  const data = r.data && typeof r.data === "object" ? (r.data as Record<string, unknown>) : undefined;
  const result = (r.result ?? data?.result) as Record<string, unknown> | undefined;
  if (result && (result.success === false || result.success === "false")) {
    const msg =
      (result.error_msg as string) ||
      (result.errorMsg as string) ||
      (result.message as string) ||
      "không rõ";
    throw new Error(`Lazada ${ctx} lỗi: ${msg}`);
  }
}

/**
 * Đóng gói (pending → packed). Sàn cấp package_id + tracking_number ngay.
 * shipping_allocate_type TFS = sàn tự chọn hãng (local seller VN); ≤20 đơn/lần.
 */
export async function packOrders(
  accessToken: string,
  orders: { orderId: number | string; orderItemIds: (number | string)[] }[],
  cfg: LazadaConfig = getLazadaConfig()
): Promise<LazadaPackOrderResult[]> {
  // Đối chiếu ví dụ docs (mirror developer.alibaba.com, 04/09) SAU khi sàn trả
  // "UnsupportedParamMapping — argument type mismatch" ở đơn thật đầu tiên:
  // order_id và order_item_list là SỐ (Long), order_item_list là MẢNG SỐ chứ
  // không phải mảng object. Gửi chuỗi/object là lệch kiểu.
  const num = (v: number | string) => (typeof v === "number" ? v : Number(v));
  const packReq = {
    delivery_type: "dropship",
    shipping_allocate_type: "TFS",
    pack_order_list: orders.map((o) => ({
      order_id: num(o.orderId),
      order_item_list: o.orderItemIds.map(num),
    })),
  };
  const raw = await callLazadaPost<LazadaEnvelope & { data?: unknown }>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.fulfillPack,
    { access_token: accessToken, packReq: JSON.stringify(packReq) },
    "order/fulfill/pack",
    cfg
  );
  console.log("[lazada.pack] raw:", JSON.stringify(raw).slice(0, 1500));
  ensureLazadaResultOk(raw, "order/fulfill/pack");
  return pickLazadaResult<LazadaPackOrderResult[]>(raw, "pack_order_list") ?? [];
}

/** Sẵn sàng giao (packed → ready_to_ship) cho các kiện đã pack. */
export async function readyToShipPackages(
  accessToken: string,
  packageIds: string[],
  cfg: LazadaConfig = getLazadaConfig()
): Promise<void> {
  const readyToShipReq = { packages: packageIds.map((id) => ({ package_id: id })) };
  const raw = await callLazadaPost<LazadaEnvelope & { data?: unknown }>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.packageRts,
    { access_token: accessToken, readyToShipReq: JSON.stringify(readyToShipReq) },
    "order/package/rts",
    cfg
  );
  console.log("[lazada.rts] raw:", JSON.stringify(raw).slice(0, 1500));
  ensureLazadaResultOk(raw, "order/package/rts");
}

export interface LazadaPackageDocument {
  /** Link PDF sống ~10 phút (ưu tiên). */
  pdfUrl?: string;
  /** Nội dung base64 (một số thị trường trả thẳng file). */
  file?: string;
  mimeType?: string;
}

/** Tải vận đơn của các kiện (≤20 kiện/lần) dạng PDF. */
export async function getPackageDocument(
  accessToken: string,
  packageIds: string[],
  cfg: LazadaConfig = getLazadaConfig(),
  // Chỉ script đo phiếu (scripts/label-shape-probe.ts, giả thuyết G6) bật printItemList;
  // đường in hằng ngày luôn xin tem KHÔNG kèm danh sách món.
  opts: { printItemList?: boolean } = {}
): Promise<LazadaPackageDocument> {
  const getDocumentReq = {
    doc_type: "PDF",
    print_item_list: opts.printItemList === true,
    packages: packageIds.map((id) => ({ package_id: id })),
  };
  const raw = await callLazada<LazadaEnvelope & { data?: unknown }>(
    LAZADA_ENDPOINTS.api,
    LAZADA_PATHS.packageDocumentGet,
    { access_token: accessToken, getDocumentReq: JSON.stringify(getDocumentReq) },
    "order/package/document/get",
    cfg
  );
  ensureLazadaResultOk(raw, "order/package/document/get");
  // Ưu tiên pdf_url; fallback file base64 (bóc ở mọi tầng bọc)
  const pdfUrl = pickLazadaResult<string>(raw, "pdf_url");
  const file = pickLazadaResult<string>(raw, "file");
  const mimeType = pickLazadaResult<string>(raw, "mime_type");
  if (!pdfUrl && !file) {
    console.log("[lazada.document] raw:", JSON.stringify(raw).slice(0, 1500));
  }
  return { pdfUrl, file, mimeType };
}
