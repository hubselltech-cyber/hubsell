// ============================================================
// TIKTOK SHOP — PROMOTION API, phần Flash Sale shop tự tạo (activity_type = FLASHSALE)
//
// Tài liệu từng lệnh đọc 21/12 và 26/12/2026 (partner.tiktokshop.com): Create Promotion Activity, Update
// Promotion Activity Products, Remove Promotion Activity Products, Deactivate Activity. Scope cần:
// Promotion Modify (seller.promotion.write) — app Hubsell bật 25/12/2026, gian ủy quyền trước mốc phải
// Kết nối lại (./scopes.ts). CHƯA GỌI THẬT lệnh ghi nào trên gian thật — mọi điều dưới đây là theo tài liệu.
//
// Điều tài liệu nói, mã phụ thuộc vào:
//   · tạo đợt xong mới thêm sản phẩm (hai lệnh); tên đợt phải KHÔNG TRÙNG với mọi đợt khác của gian,
//     tối đa 50 ký tự; giờ bắt đầu phải ở tương lai, đợt dài ít nhất 10 phút, Flash Sale tối đa 3 ngày;
//   · product_level = VARIATION: giá và số lượng đặt ở từng SKU; ở cấp sản phẩm hai trường giới hạn
//     phải là -1; mỗi lệnh thêm tối đa 300 SKU;
//   · lệnh thêm sản phẩm KHÔNG trả danh sách dòng bị từ chối: một sản phẩm sai là cả lệnh lỗi → khi một
//     lô lỗi vì nội dung, gửi lại TỪNG SẢN PHẨM để biết sản phẩm nào bị từ chối và vì sao;
//   · dừng đợt sắp / đang chạy bằng Deactivate (không có lệnh xóa);
//   · sàn không khóa tồn cho đợt shop tự tạo (đo 23/12/2026 trên 252 gian, khảo sát mục 7.5).
//
// MỌI lệnh đi qua CỔNG GỌI SÀN với trần riêng theo gian × nhóm lệnh (config/marketplace-read.ts ›
// "TIKTOK /promotion/"): sàn báo quá tải thì chỉ nhóm lệnh này của gian đó bị lùi, đồng bộ đơn và đẩy tồn
// của gian không bị kéo theo. Cổng ném GatewayDeferError = "chưa gọi được, quay lại sau".
// ============================================================

import { callMarketplace } from "../../services/marketplace-gateway";
import { callApi } from "./client";
import { getTikTokConfig } from "./config";

/** Khóa endpoint dùng cho cổng: KHÔNG kèm mã đợt (mỗi đợt một khóa thì bảng trạng thái cổng phình vô hạn). */
const ENDPOINT = {
  create: "/promotion/202309/activities",
  products: "/promotion/202309/activities/{id}/products",
  deactivate: "/promotion/202309/activities/{id}/deactivate",
} as const;

const TITLE_MAX = 50;
const SKUS_PER_REQUEST = 300;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const two = (n: number) => String(n).padStart(2, "0");

export interface PromotionAuth {
  accessToken: string;
  shopCipher: string;
  /** Mã gian phía sàn (Channel.externalShopId) — khóa gian của cổng. */
  shopId: string;
}

export interface PromotionRequest {
  method: "POST" | "PUT" | "DELETE";
  /** Đường dẫn thật (có mã đợt). */
  path: string;
  /** Khóa endpoint cho cổng (không có mã đợt). */
  endpoint: string;
  body?: unknown;
}

/** Gửi một lệnh Promotion. Mặc định: qua cổng gọi sàn. Test thay bằng bản giả để không gọi sàn. */
export type PromotionSend = <T>(auth: PromotionAuth, req: PromotionRequest) => Promise<T>;

export const sendPromotion: PromotionSend = (auth, req) => {
  const cfg = getTikTokConfig();
  return callMarketplace({ platform: "TIKTOK", app: cfg.appKey, shop: auth.shopId, endpoint: req.endpoint }, () =>
    callApi({ method: req.method, path: req.path, accessToken: auth.accessToken, shopCipher: auth.shopCipher, body: req.body }, cfg)
  );
};

// ───────────────────────── Phân loại lỗi ─────────────────────────

/** Mã lỗi nghiệp vụ trong câu lỗi của callApi ("TikTok API lỗi (code 17029022): …"); không có thì null. */
export function tiktokErrorCode(err: unknown): number | null {
  const m = /\(code (\d+)\)/.exec(err instanceof Error ? err.message : String(err));
  return m ? Number(m[1]) : null;
}

/** Lỗi tạm của nhóm lệnh Promotion (sàn bảo thử lại): lỗi nội bộ, quá hạn, bị giãn nhịp. */
const TRANSIENT_CODES = new Set([36009003, 17029055, 17029054, 17027107, 17027802]);
/** Đợt không còn sửa được: không tồn tại / đã dừng / đã hết — với lệnh dừng và gỡ thì coi như đã xong. */
const GONE_CODES = new Set([17029009, 17029010, 17029012]);
const DUPLICATE_TITLE_CODES = new Set([17029004, 17011102]);
/** Gian chưa cấp scope cho lệnh này (token cấp trước khi app bật Promotion Modify). */
const NO_SCOPE_CODE = 105005;

/**
 * Lỗi do NỘI DUNG lệnh hoặc tình trạng gian — gửi lại y nguyên cũng vậy: mọi mã nhóm khuyến mãi 17xxxxxx
 * (trừ các mã tạm) và thiếu scope. Lỗi khác (mạng, quá tải, token, mã lạ) coi là tạm: thử lại không hại
 * gì vì đợt chỉ được tạo trước giờ chạy, quá giờ thì khung tự qua.
 */
export function isPromotionBusinessError(err: unknown): boolean {
  const code = tiktokErrorCode(err);
  if (code === null || TRANSIENT_CODES.has(code)) return false;
  return code === NO_SCOPE_CODE || (code >= 17_000_000 && code < 18_000_000);
}

const isGone = (err: unknown) => GONE_CODES.has(tiktokErrorCode(err) ?? -1);

const REASON_BY_CODE: Record<number, string> = {
  17029016: "Phân loại không còn trên gian TikTok",
  17029017: "Sản phẩm không thuộc gian TikTok này",
  17029051: "Sản phẩm không còn trên gian TikTok",
  17029053: "Phân loại không thuộc sản phẩm này trên TikTok",
  17029018: "Số lượng Flash Sale lớn hơn tồn đang có trên TikTok",
  17029019: "Số lượng Flash Sale lớn hơn tồn đang có trên TikTok",
  17029020: "Mức giảm vượt mức TikTok cho phép với sản phẩm này",
  17029021: "Mức giảm vượt mức TikTok cho phép với sản phẩm này",
  17029062: "Mức giảm thấp hơn mức TikTok yêu cầu với sản phẩm này",
  17029063: "Mức giảm thấp hơn mức TikTok yêu cầu với sản phẩm này",
  17029022: "Sản phẩm đang nằm trong một đợt khuyến mãi khác sắp hoặc đang chạy trên TikTok",
  17029079: "Sản phẩm đang nằm trong một chương trình khuyến mãi khác trên TikTok",
  17029103: "Sản phẩm đang nằm trong một chương trình khuyến mãi khác trùng giờ trên TikTok",
  17029014: "Giới hạn mua mỗi khách nằm ngoài khoảng TikTok cho phép",
  17029050: "Số lượng hoặc giới hạn mua nằm ngoài khoảng TikTok cho phép",
  17029056: "Sản phẩm đang không bán được trên TikTok",
  17029064: "Sản phẩm đang không bán được trên TikTok",
  17029060: "Ngành hàng của sản phẩm không được chạy khuyến mãi này",
  17029067: "Sản phẩm đấu giá không chạy được khuyến mãi",
  17029035: "TikTok chặn gian này tạo khuyến mãi (kiểm tra rủi ro của sàn)",
  17029005: "Giờ bắt đầu đã qua",
  17029006: "Khung giờ quá ngắn (TikTok cần ít nhất 10 phút)",
  17029008: "Khung giờ quá dài (Flash Sale TikTok tối đa 3 ngày)",
  [NO_SCOPE_CODE]: "Gian chưa cấp quyền khuyến mãi cho Hubsell. Vào Kênh bán, bấm Kết nối lại gian.",
};

/** Lý do sàn từ chối, viết cho khách đọc. Mã chưa có câu riêng thì giữ nguyên câu của sàn kèm mã. */
export function promotionErrorText(err: unknown): string {
  const code = tiktokErrorCode(err);
  const known = code === null ? undefined : REASON_BY_CODE[code];
  if (known) return known;
  const raw = (err instanceof Error ? err.message : String(err)).replace(/^TikTok API lỗi \(code \d+\):\s*/, "").slice(0, 200);
  return code === null ? raw : `TikTok từ chối: ${raw} (mã ${code})`;
}

// ───────────────────────── Tạo đợt ─────────────────────────

/**
 * Tên đợt trên sàn: tên chiến dịch + ngày chạy (giờ Việt Nam), gọn trong 50 ký tự. Dấu gạch dài của tên
 * mặc định ("09:00–12:00") đổi thành gạch thường — chưa biết sàn có nhận ký tự đó không, không thử trên
 * gian của khách.
 */
export function flashSaleTitle(name: string, startAt: Date, suffix = ""): string {
  const d = new Date(startAt.getTime() + VN_OFFSET_MS);
  const tail = ` ${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}${suffix}`;
  const base = name.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim() || "Flash Sale";
  return `${[...base].slice(0, TITLE_MAX - tail.length).join("").trim()}${tail}`;
}

interface CreateData {
  activity_id?: string;
  status?: string;
}

/**
 * Tạo một đợt Flash Sale RỖNG (chưa có sản phẩm). Tên trùng một đợt cũ của gian (đợt vừa bị gỡ để tạo
 * lại cùng ngày) → thử lại MỘT lần với giờ phút giây hiện tại gắn sau tên.
 */
export async function createFlashSaleActivity(
  auth: PromotionAuth,
  spec: { name: string; startAt: Date; endAt: Date },
  now: Date = new Date(),
  send: PromotionSend = sendPromotion
): Promise<string> {
  const create = (title: string) =>
    send<CreateData>(auth, {
      method: "POST",
      path: ENDPOINT.create,
      endpoint: ENDPOINT.create,
      body: {
        title,
        activity_type: "FLASHSALE",
        product_level: "VARIATION",
        begin_time: Math.floor(spec.startAt.getTime() / 1000),
        end_time: Math.floor(spec.endAt.getTime() / 1000),
      },
    });
  let data: CreateData;
  try {
    data = await create(flashSaleTitle(spec.name, spec.startAt));
  } catch (err) {
    if (!DUPLICATE_TITLE_CODES.has(tiktokErrorCode(err) ?? -1)) throw err;
    const t = new Date(now.getTime() + VN_OFFSET_MS);
    data = await create(flashSaleTitle(spec.name, spec.startAt, ` ${two(t.getUTCHours())}${two(t.getUTCMinutes())}${two(t.getUTCSeconds())}`));
  }
  if (!data?.activity_id) throw new Error("TikTok Create Promotion Activity không trả activity_id");
  return String(data.activity_id);
}

// ───────────────────────── Thêm sản phẩm ─────────────────────────

export interface ActivityProductInput {
  productId: string;
  /** Giới hạn mua mỗi khách của từng SKU; 0 = không giới hạn. Sàn nhận 1–99. */
  perUserLimit: number;
  /** quantity null = không giới hạn số bán ở giá Flash Sale. */
  skus: { skuId: string; price: number; quantity: number | null }[];
}

export interface ActivityProductFailure {
  productId: string;
  reason: string;
}

function productBody(p: ActivityProductInput) {
  const perUser = p.perUserLimit > 0 ? Math.min(99, Math.floor(p.perUserLimit)) : -1;
  return {
    id: p.productId,
    // product_level = VARIATION: hai giới hạn ở cấp sản phẩm phải là -1, đặt ở từng SKU (tài liệu, mã 17029015).
    quantity_limit: -1,
    quantity_per_user: -1,
    skus: p.skus.map((s) => ({
      id: s.skuId,
      // Việt Nam: giá là số đồng nguyên.
      activity_price_amount: String(Math.floor(s.price)),
      quantity_limit: s.quantity === null ? -1 : Math.max(1, Math.floor(s.quantity)),
      quantity_per_user: perUser,
    })),
  };
}

/** Chia sản phẩm thành các lô không quá 300 SKU (trần một lệnh của sàn); một sản phẩm không bị cắt đôi. */
export function chunkBySkuCount(products: ActivityProductInput[], max = SKUS_PER_REQUEST): ActivityProductInput[][] {
  const out: ActivityProductInput[][] = [];
  let cur: ActivityProductInput[] = [];
  let count = 0;
  for (const p of products) {
    if (cur.length > 0 && count + p.skus.length > max) {
      out.push(cur);
      cur = [];
      count = 0;
    }
    cur.push(p);
    count += p.skus.length;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Thêm sản phẩm + giá + số lượng vào một đợt. Trả các SẢN PHẨM sàn từ chối kèm lý do (phần còn lại đã
 * vào đợt). Lệnh của sàn hỏng cả lô khi một sản phẩm sai và không nói sản phẩm nào → lô lỗi vì nội dung
 * thì gửi lại từng sản phẩm (lệnh là "thêm hoặc sửa" nên gửi lại sản phẩm đã vào đợt không sinh trùng).
 * Lỗi tạm thì ném ra cho nơi gọi thử lại cả đợt.
 */
export async function addActivityProducts(
  auth: PromotionAuth,
  activityId: string,
  products: ActivityProductInput[],
  send: PromotionSend = sendPromotion
): Promise<ActivityProductFailure[]> {
  const put = (batch: ActivityProductInput[]) =>
    send(auth, {
      method: "PUT",
      path: `${ENDPOINT.create}/${activityId}/products`,
      endpoint: ENDPOINT.products,
      body: { activity_id: activityId, products: batch.map(productBody) },
    });
  const failed: ActivityProductFailure[] = [];
  for (const batch of chunkBySkuCount(products.filter((p) => p.skus.length > 0))) {
    try {
      await put(batch);
      continue;
    } catch (err) {
      if (!isPromotionBusinessError(err)) throw err;
      if (batch.length === 1) {
        failed.push({ productId: batch[0].productId, reason: promotionErrorText(err) });
        continue;
      }
    }
    for (const p of batch) {
      try {
        await put([p]);
      } catch (err) {
        if (!isPromotionBusinessError(err)) throw err;
        failed.push({ productId: p.productId, reason: promotionErrorText(err) });
      }
    }
  }
  return failed;
}

// ───────────────────────── Dừng đợt, gỡ sản phẩm ─────────────────────────

/** Dừng một đợt sắp hoặc đang chạy. Đợt không còn / đã dừng / đã hết thì coi như xong. */
export async function deactivateActivity(auth: PromotionAuth, activityId: string, send: PromotionSend = sendPromotion): Promise<void> {
  try {
    await send(auth, { method: "POST", path: `${ENDPOINT.create}/${activityId}/deactivate`, endpoint: ENDPOINT.deactivate });
  } catch (err) {
    if (!isGone(err)) throw err;
  }
}

/** Gỡ vài sản phẩm (mọi SKU của chúng) khỏi một đợt. Đợt không còn, hoặc sản phẩm không còn trong đợt, thì coi như xong. */
export async function removeActivityProducts(auth: PromotionAuth, activityId: string, productIds: string[], send: PromotionSend = sendPromotion): Promise<void> {
  if (productIds.length === 0) return;
  try {
    await send(auth, { method: "DELETE", path: `${ENDPOINT.create}/${activityId}/products`, endpoint: ENDPOINT.products, body: { product_ids: productIds } });
  } catch (err) {
    // 17029023 = sản phẩm không nằm trong đợt.
    if (!isGone(err) && tiktokErrorCode(err) !== 17029023) throw err;
  }
}
