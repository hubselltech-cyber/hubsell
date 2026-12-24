// ============================================================
// LAZADA — TẦNG NGHIỆP VỤ (có truy cập DB)
//
// client.ts là các hàm API THUẦN. File này ghép chúng với Prisma:
//   1) signOauthState/verifyOauthState — mang ownerId xuyên qua Lazada an toàn.
//   2) getValidLazadaAccessToken()     — tự refresh access_token khi sắp hết hạn.
//   3) handleLazadaCallback()          — đổi code → token → lưu/cập nhật Channel.
//
// CHƯA có đồng bộ đơn/sản phẩm — bước này chỉ lo KẾT NỐI gian hàng. Đồng bộ
// nghiệp vụ làm sau khi luồng OAuth đã kiểm chứng chạy thật (như trình tự Shopee).
// ============================================================

import { costAtSaleForLine } from "../../lib/cost-price";
import { buyerNoteChange, orderNoteCreateFields } from "../../lib/order-note";
import jwt from "jsonwebtoken";
import type { Channel, Prisma } from "@prisma/client";
import { ChannelName, ReturnSolution, ReturnStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { correctedDeliveredAt, deliveredAtFromPlatform } from "../../lib/delivered-at";
import { withDbLock } from "../../lib/db-lock";
import { AUTH_REJECT_RESET, recordRefreshFailure } from "../auth-loss";
import { backfillOrderItemImagesTx } from "../order-item-images";
import {
  decimalDiffers,
  fetchExistingOrdersByCode,
  hasPlannedChanges,
  needsItemImageBackfill,
  syncWriteAlways,
} from "../order-sync-write";
import { CHANNEL_LABEL } from "../../marketplace/mockMarketplace";
import { assertChannelSlot } from "../../services/plan-enforcement";
import { carrierFromName, carrierToWrite } from "../../services/shipping";
import {
  deductStockTx,
  hasLeftWarehouse,
  holdStockTx,
  releaseStockHoldTx,
  restoreStockTx,
  shipStockTx,
} from "../order-stock";
import { finishStockPush, stageStockPush } from "../inventory-push";
import { planSettlementWrite } from "../settlement-merge";
import { noticeLazadaDeliveryFail } from "./delivery-fail";
import type { SyncCompleteness } from "../sync-contract";
import { noteNewOrder } from "../../services/new-order-notify";
import { CLEAR_CANCEL_REQUEST, notifyOrderCancelledAfterPrepare } from "../cancel-request";
import { touchesAutoArrange } from "../../lib/auto-arrange";
import { pokeAutoArrangeForOrder } from "../../services/auto-arrange-poke";
import { cancelledAfterShipReturnFields } from "../cancelled-after-ship";
import {
  createToken,
  getMultipleOrderItems,
  getOrders,
  getSellerInfo,
  getTransactionDetails,
  lazadaChannelSku,
  refreshToken,
  type LazadaOrder,
  type LazadaOrderItem,
  type LazadaTokenData,
  type LazadaTransaction,
} from "./client";

// Refresh khi access_token còn <30 phút là hết hạn. Token Lazada sống 7 ngày
// nên biên rộng hơn Shopee (4h) một chút cũng không tốn thêm lượt refresh nào.
const REFRESH_BUFFER_MS = 30 * 60 * 1000;
// Phòng hờ khi Lazada không trả expires: access 7 ngày / refresh 30 ngày (theo
// cấu hình app trên Console).
const FALLBACK_ACCESS_TTL_S = 7 * 24 * 60 * 60;
const FALLBACK_REFRESH_TTL_S = 30 * 24 * 60 * 60;

const STATE_SECRET = process.env.JWT_SECRET ?? "hubsell_dev_jwt_secret_change_me";

// FE của CHÍNH môi trường này. Nhét vào state lúc sinh URL uỷ quyền để callback
// (luôn chạy trên Render vì Lazada bắt https) biết luồng khởi phát từ đâu.
const STATE_FRONTEND_URL = process.env.APP_FRONTEND_URL ?? "http://localhost:3000";

// ---------- State chống CSRF + mang ownerId ----------
//
// Callback Lazada là endpoint CÔNG KHAI (không JWT) nên không tự biết đang kết
// nối cho chủ shop nào. Ta ký ownerId vào `state` (JWT ngắn hạn) lúc sinh URL
// uỷ quyền, Lazada trả lại nguyên vẹn ở callback — vừa định danh vừa chống giả mạo.

/** Nội dung state sau khi verify. targetChannelId có = luồng KẾT NỐI LẠI một gian cụ thể. */
export interface OauthStatePayload {
  ownerId: string;
  targetChannelId?: string;
  /** "app" = luồng khởi phát từ app mobile → callback nảy về deep link (integrations/app-return.ts). */
  client?: "app";
}

export function signOauthState(
  ownerId: string,
  targetChannelId?: string,
  client?: "app"
): string {
  return jwt.sign(
    {
      ownerId,
      purpose: "lazada_oauth",
      fe: STATE_FRONTEND_URL,
      ...(client ? { client } : {}),
      // Gian đích khi bấm "Kết nối lại" từ MỘT dòng shop cụ thể — callback đối
      // chiếu seller_id Lazada trả về với gian này, tránh upsert nhầm gian khác.
      ...(targetChannelId ? { target: targetChannelId } : {}),
    },
    STATE_SECRET,
    { expiresIn: "10m" }
  );
}

export function verifyOauthState(token: string): OauthStatePayload | null {
  try {
    const payload = jwt.verify(token, STATE_SECRET) as jwt.JwtPayload;
    if (payload.purpose !== "lazada_oauth" || !payload.ownerId) return null;
    return {
      ownerId: String(payload.ownerId),
      targetChannelId: typeof payload.target === "string" ? payload.target : undefined,
      ...(payload.client === "app" ? { client: "app" as const } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Đọc origin FE từ state mà KHÔNG kiểm chữ ký — dùng khi state do MÔI TRƯỜNG
 * KHÁC ký (dev local ký bằng secret khác nên Render không verify được). Vì
 * không tin được nội dung, chỉ chấp nhận origin localhost để bật code về máy
 * dev; mọi giá trị khác trả null (chặn open-redirect).
 */
export function decodeOauthStateOrigin(token: string): string | null {
  try {
    const payload = jwt.decode(token) as jwt.JwtPayload | null;
    if (!payload || payload.purpose !== "lazada_oauth") return null;
    const fe = typeof payload.fe === "string" ? payload.fe : "";
    return /^https?:\/\/localhost(:\d+)?$/.test(fe) ? fe : null;
  } catch {
    return null;
  }
}

// ---------- Tự refresh access_token ----------

/**
 * Trả access_token còn hạn cho một gian Lazada, TỰ refresh nếu sắp/đã hết hạn
 * rồi lưu token mới xuống DB. Gọi NGAY TRƯỚC mọi lượt gọi API nghiệp vụ Lazada.
 */
export async function getValidLazadaAccessToken(channel: Channel): Promise<string> {
  if (channel.channelName !== ChannelName.LAZADA) {
    throw new Error("Gian hàng này không phải Lazada");
  }
  if (!channel.apiToken || !channel.refreshToken) {
    throw new Error("Gian hàng chưa uỷ quyền Lazada (thiếu token)");
  }

  const accessExp = channel.accessTokenExpireAt?.getTime() ?? 0;
  if (accessExp - Date.now() > REFRESH_BUFFER_MS) {
    return channel.apiToken;
  }

  // Hai tầng khóa như Shopee (12/09): Map gom luồng cùng tiến trình, khóa
  // advisory DB chặn tiến trình khác đua rotate refresh_token cùng gian.
  const inFlight = refreshInFlight.get(channel.id);
  if (inFlight) return inFlight;
  const job = refreshLazadaTokenLocked(channel.id)
    .catch(async (err) => {
      // Ghi dấu NGOÀI giao dịch của khóa (ném trong giao dịch là rollback mất dấu).
      // Lazada từ chối làm mới → luật mất ủy quyền chung (integrations/auth-loss.ts).
      await recordRefreshFailure(
        { kind: "channel", id: channel.id, refreshToken: channel.refreshToken, label: `Lazada "${channel.shopName}" (seller ${channel.externalShopId})` },
        err
      );
      throw err;
    })
    .finally(() => {
      refreshInFlight.delete(channel.id);
    });
  refreshInFlight.set(channel.id, job);
  return job;
}

const refreshInFlight = new Map<string, Promise<string>>();

/** Thân refresh trong khóa: đọc lại DB (double-check) rồi mới gọi Lazada. */
async function refreshLazadaTokenLocked(channelId: string): Promise<string> {
  return withDbLock(`lazada-token:${channelId}`, async (tx) => {
    const channel = await tx.channel.findUnique({ where: { id: channelId } });
    if (!channel?.apiToken || !channel.refreshToken) {
      throw new Error("Gian hàng chưa uỷ quyền Lazada (thiếu token)");
    }
    const now = Date.now();
    const accessExp = channel.accessTokenExpireAt?.getTime() ?? 0;
    if (accessExp - now > REFRESH_BUFFER_MS) {
      return channel.apiToken;
    }

    const refreshExp = channel.refreshTokenExpireAt?.getTime() ?? 0;
    if (refreshExp && refreshExp < now) {
      throw new Error("Phiên uỷ quyền Lazada đã hết hạn (refresh_token). Vui lòng kết nối lại.");
    }

    const t = await refreshToken(channel.refreshToken);
    if (!t.access_token || !t.refresh_token) {
      throw new Error("Lazada không trả token khi refresh");
    }
    await tx.channel.update({
      where: { id: channel.id },
      data: { ...tokenFields(t, now), ...AUTH_REJECT_RESET }, // sàn đã chấp nhận token → xóa dấu từ chối
    });
    return t.access_token;
  });
}

/** Các cột token của Channel tính từ payload token Lazada. */
function tokenFields(t: LazadaTokenData, nowMs: number) {
  return {
    apiToken: t.access_token,
    refreshToken: t.refresh_token,
    accessTokenExpireAt: new Date(nowMs + (t.expires_in ?? FALLBACK_ACCESS_TTL_S) * 1000),
    refreshTokenExpireAt: new Date(
      nowMs + (t.refresh_expires_in ?? FALLBACK_REFRESH_TTL_S) * 1000
    ),
  };
}

// ---------- Xử lý callback: đổi token + lưu Channel ----------

export interface LazadaConnectResult {
  id: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  status: string;
  /** true = gian vừa được TẠO ở lượt này; false = gian đã có, chỉ cập nhật token. */
  isNew: boolean;
}

/**
 * Đổi `code` (Lazada trả ở callback) lấy token, lấy seller_id + tên gian rồi
 * tạo mới / cập nhật Channel cho chủ shop `ownerId`. Định danh gian theo
 * (userId, channelName=LAZADA, externalShopId=seller_id) — idempotent khi kết
 * nối lại. Lazada KHÔNG kiểm redirect_uri ở bước đổi token nên hàm này dùng
 * được cho cả callback tự động (Render) lẫn luồng dán code thủ công (local).
 *
 * `targetChannelId` (luồng KẾT NỐI LẠI một gian cụ thể): đối chiếu seller_id
 * Lazada trả về với gian đích trước khi ghi — trình duyệt có thể đang đăng
 * nhập sẵn TÀI KHOẢN LAZADA KHÁC, không đối chiếu sẽ ghi token nhầm gian.
 */
export async function handleLazadaCallback(
  ownerId: string,
  code: string,
  targetChannelId?: string
): Promise<LazadaConnectResult> {
  const token = await createToken(code);
  if (!token.access_token || !token.refresh_token) {
    throw new Error("Lazada không trả access_token/refresh_token");
  }

  // seller_id ưu tiên lấy từ payload token (thị trường VN); thiếu thì hỏi
  // /seller/get. Tên gian lấy từ /seller/get — lỗi ở bước lấy tên không được
  // làm hỏng cả kết nối.
  let sellerId =
    token.country_user_info?.find((c) => (c.country ?? "").toLowerCase() === "vn")
      ?.seller_id ??
    token.country_user_info?.[0]?.seller_id ??
    null;
  let externalShopName: string | null = null;
  try {
    const info = await getSellerInfo(token.access_token);
    externalShopName = info.name?.trim() || null;
    if (!sellerId && info.seller_id != null) sellerId = String(info.seller_id);
  } catch {
    externalShopName = null;
  }
  if (!sellerId) {
    throw new Error("Lazada không trả seller_id — không định danh được gian hàng");
  }
  const shopId = String(sellerId);

  const now = Date.now();
  const tokenData = {
    ...tokenFields(token, now),
    authorizedAt: new Date(now), // mốc ủy quyền (callback), refresh không ghi
    externalShopName,
    status: "ACTIVE",
    disconnectedAt: null, // nối lại → tắt đồng hồ ẩn khỏi bảng dòng tiền
    disconnectReason: null,
    ...AUTH_REJECT_RESET, // ủy quyền lại → xóa dấu sàn từ chối + lý do mất quyền
  };

  // ---- Luồng KẾT NỐI LẠI gian cụ thể: verify seller_id khớp gian đích ----
  if (targetChannelId) {
    const target = await prisma.channel.findFirst({
      where: { id: targetChannelId, userId: ownerId, channelName: ChannelName.LAZADA },
    });
    if (!target) {
      throw new Error("Không tìm thấy gian hàng cần kết nối lại (có thể đã bị xoá)");
    }
    if (target.externalShopId && target.externalShopId !== shopId) {
      throw new Error(
        `Tài khoản Lazada vừa đăng nhập (seller ID: ${shopId}` +
          `${externalShopName ? ` — "${externalShopName}"` : ""}) không trùng khớp với gian ` +
          `cần kết nối lại "${target.shopName}" (seller ID: ${target.externalShopId}). ` +
          "Hãy đăng xuất Lazada Seller Center trên trình duyệt, đăng nhập đúng tài khoản " +
          "của gian này rồi bấm Kết nối lại."
      );
    }
    // Khớp (hoặc bản ghi cũ chưa có externalShopId) → cập nhật ĐÚNG gian đích.
    const updated = await prisma.channel.update({
      where: { id: target.id },
      data: { ...tokenData, externalShopId: shopId },
    });
    return toResult(updated, false);
  }

  const existing = await prisma.channel.findFirst({
    where: {
      userId: ownerId,
      channelName: ChannelName.LAZADA,
      externalShopId: shopId,
    },
  });

  if (existing) {
    const updated = await prisma.channel.update({
      where: { id: existing.id },
      data: tokenData,
    });
    return toResult(updated, false);
  }

  // Tên gian mặc định = tên phía Lazada, tránh trùng tên gian đã có trong cùng sàn.
  let shopName = externalShopName || `${CHANNEL_LABEL[ChannelName.LAZADA]} ${shopId}`;
  const clash = await prisma.channel.findFirst({
    where: { userId: ownerId, channelName: ChannelName.LAZADA, shopName },
    select: { id: true },
  });
  if (clash) shopName = `${shopName} (${shopId.slice(-4)})`;

  // Trần gian hàng của gói (GĐ2): tới được đây nghĩa là gian MỚI (2 nhánh kết
  // nối lại ở trên đã return) — hỏi trần trước khi tạo. PlanLimitError nổi lên
  // caller: route /lazada/connect trả 409, callback công khai redirect kèm message.
  await assertChannelSlot(ownerId);

  // KHÔNG gán feeRate % mặc định: từ chốt sổ đối soát 30-31/07, Lazada không
  // dùng phí ước % ở bất kỳ báo cáo nào — phí chỉ có từ sao kê Finance API.
  const created = await prisma.channel.create({
    data: {
      userId: ownerId,
      channelName: ChannelName.LAZADA,
      shopName,
      externalShopId: shopId,
      historyBackfillPending: true, // gian mới: worker kéo trọn 90 ngày (services/sync-schedule.ts)
      nextProductSyncAt: new Date(), // gian mới: worker kéo danh mục SP ngay (workers/product-catalog-sync.ts)
      ...tokenData,
    },
  });
  return toResult(created, true);
}

function toResult(c: Channel, isNew: boolean): LazadaConnectResult {
  return {
    id: c.id,
    channelName: c.channelName,
    shopName: c.shopName,
    externalShopId: c.externalShopId,
    status: c.status,
    isNew,
  };
}

// ============================================================
// ĐỒNG BỘ ĐƠN HÀNG LAZADA — kéo đơn thật → upsert vào DB
//
// Cấu trúc mirror Shopee: phân trang, upsert idempotent theo (channelId,
// orderCode), snapshot giá vốn qua mapping SKU. CỐ Ý KHÔNG trừ tồn kho (đồng bộ
// lô chạy lặp) — trừ kho real-time là việc của luồng webhook sau này (nếu làm).
// ============================================================

const ORDER_LIST_PAGE_SIZE = 100; // Lazada cho tối đa 100 đơn/trang orders/get
const ORDER_ITEMS_BATCH = 50; // tối đa 50 order_id/lần orders/items/get
const MAX_PAGES = 100; // chốt chặn phân trang vô tận

/**
 * Ánh xạ trạng thái đơn Lazada → vòng đời của Hubsell. Lazada trả trạng thái
 * theo TỪNG KIỆN (mảng statuses); tầng gọi đã chọn trạng thái đại diện.
 */
function mapLazadaStatus(status?: string): ShippingStatus {
  switch (status) {
    case "unpaid":
    case "pending":
      return ShippingStatus.PENDING;
    case "packed":
    case "repacked":
    case "ready_to_ship":
    case "ready_to_ship_pending":
      return ShippingStatus.PROCESSED;
    case "shipped":
    case "shipping":
      return ShippingStatus.SHIPPING;
    case "delivered":
    case "confirmed":
    case "returned": // hàng đã giao rồi mới hoàn — trục hoàn xử lý riêng bên dưới
      return ShippingStatus.DELIVERED;
    case "canceled":
    case "cancelled":
    case "failed":
    case "failed_delivery":
    // Giao thất bại, kiện đang/đã quay về seller (enum docs GetOrders 19/08) —
    // trước đây rơi default PENDING làm đơn hiện "Chờ xử lý" oan. Kho cộng lại
    // tồn như đơn hủy (mirror Shopee CANCELLED sau giao thất bại).
    case "shipped_back":
    case "shipped_back_success":
      return ShippingStatus.CANCELLED;
    default:
      return ShippingStatus.PENDING;
  }
}

/**
 * Trạng thái Lazada mà đơn đã CHỐT (khách đã thanh toán / COD xác nhận) → trừ
 * kho thật. Mirror shouldDeductShopeeStock: loại "unpaid" (chưa chắc — chỉ
 * hold), nhóm hủy (hoàn kho, xử lý riêng) và trạng thái lạ (không đụng kho).
 * Lưu ý "pending" của Lazada là ĐÃ thanh toán chờ xử lý (khác UNPAID Shopee).
 */
function lazadaShouldDeductStock(status?: string): boolean {
  switch (status) {
    case "pending":
    case "packed":
    case "repacked":
    case "ready_to_ship":
    case "ready_to_ship_pending":
    case "shipped":
    case "shipping":
    case "delivered":
    case "confirmed":
    case "returned": // đã giao rồi mới hoàn — cộng kho là việc của luồng nhận hàng hoàn
      return true;
    default:
      return false;
  }
}

/** Đơn CHƯA CHỐT (khách chưa thanh toán) — GIỮ tồn khả dụng, chưa trừ thật. */
function lazadaShouldHoldStock(status?: string): boolean {
  return status === "unpaid";
}

/**
 * Đơn Lazada đang HOÀN/TRẢ → cờ trên trục returnStatus (độc lập shippingStatus).
 * Nhận diện mọi trạng thái chứa "return" (returned / return_initiated /
 * shipped_back...). CHỈ nhận diện, KHÔNG tự cộng kho — cộng kho khi hàng về là
 * của luồng nhận hàng hoàn ở kho (như Shopee).
 */
function lazadaReturnStatus(status?: string): ReturnStatus | null {
  return status && status.includes("return") ? ReturnStatus.AWAITING : null;
}

/**
 * Chọn TRẠNG THÁI ĐẠI DIỆN cho đơn từ mảng statuses theo kiện: ưu tiên trạng
 * thái "đi xa nhất" trong vòng đời để đơn giao một phần không bị tụt về PENDING;
 * riêng đơn toàn kiện huỷ mới coi là huỷ.
 */
function pickLazadaStatus(statuses?: string[]): string | undefined {
  const list = (statuses ?? []).filter(Boolean);
  if (list.length === 0) return undefined;
  const rank = (s: string): number => {
    if (s.includes("return")) return 5;
    switch (mapLazadaStatus(s)) {
      case ShippingStatus.DELIVERED:
        return 4;
      case ShippingStatus.SHIPPING:
        return 3;
      case ShippingStatus.PROCESSED:
        return 2;
      case ShippingStatus.PENDING:
        return 1;
      case ShippingStatus.CANCELLED:
        return 0; // huỷ chỉ thắng khi MỌI kiện đều huỷ (min rank)
    }
  };
  const allCancelled = list.every((s) => mapLazadaStatus(s) === ShippingStatus.CANCELLED);
  if (allCancelled) return list[0];
  const active = list.filter((s) => mapLazadaStatus(s) !== ShippingStatus.CANCELLED);
  return active.sort((a, b) => rank(b) - rank(a))[0];
}

/**
 * Gộp dòng hàng theo SKU người bán. ĐẶC THÙ LAZADA: mỗi dòng item là MỘT ĐƠN VỊ
 * (khách mua 3 = 3 dòng lặp, không có trường quantity) → quantity = số dòng
 * trùng SKU, giá lấy paid_price của từng đơn vị.
 */
function aggregateLazadaItems(items: LazadaOrderItem[]) {
  const agg = new Map<
    string,
    {
      channelSku: string;
      productName: string;
      /** variation nguyên văn — null = sản phẩm không có phân loại (19/11/2026, lib/order-line-display). */
      variantName: string | null;
      price: number;
      quantity: number;
      imageUrl: string | null;
    }
  >();
  for (const it of items) {
    const sku = lazadaChannelSku({
      sellerSku: it.sku,
      shopSku: it.shop_sku,
      itemId: it.product_id,
      skuId: it.order_item_id,
    });
    const price = Number(it.paid_price ?? it.item_price ?? 0) || 0;
    const name = [it.name, it.variation].filter(Boolean).join(" - ") || sku;
    const imageUrl = it.product_main_image?.toString().trim() || null;
    const ex = agg.get(sku);
    if (ex) {
      ex.quantity += 1;
      if (!ex.imageUrl && imageUrl) ex.imageUrl = imageUrl;
    } else
      agg.set(sku, {
        channelSku: sku,
        productName: name,
        variantName: it.variation?.trim() || null,
        price,
        quantity: 1,
        imageUrl,
      });
  }
  return [...agg.values()];
}

export interface SyncLazadaOrdersOptions {
  /** Lấy đơn tạo trong bao nhiêu ngày gần nhất. Mặc định 90. */
  daysBack?: number;
  maxPages?: number;
  /**
   * true → lọc theo trục BIẾN ĐỘNG (update_after) thay vì ngày tạo: đơn cũ vừa
   * đổi trạng thái — đặc biệt sàn báo HOÀN — vẫn lọt cửa sổ quét hẹp của worker.
   */
  byUpdateTime?: boolean;
  /**
   * Cửa sổ TƯỜNG MINH theo trục biến động (giây Unix, hai đầu đóng) — mốc nước
   * của worker (lát 3.2). Có mặt thì thắng `daysBack` và ép `byUpdateTime`.
   */
  updateTimeFrom?: number;
  updateTimeTo?: number;
  /**
   * NẠP LỊCH SỬ theo mốc (lát 3.10, services/history-cursor.ts): MỘT cửa sổ ngày
   * tạo tường minh từ `createdFromSec` tới `createdBeforeSec` (giây Unix) đọc với
   * `pageBudget` trang. Có mặt thì thắng `daysBack`. Hết ngân sách mà sàn còn đơn →
   * `truncated` + `createCoveredFromSec` khi dãy ngày tạo đã đọc giảm dần
   * (integrations/sync-contract.ts); không kiểm được thì vắng.
   */
  createdFromSec?: number;
  createdBeforeSec?: number;
  pageBudget?: number;
}

export interface SyncLazadaOrdersResult extends SyncCompleteness {
  fetched: number;
  created: number;
  /** Đơn đã có mà sàn báo KHÁC giá trị đang lưu → có ghi. */
  updated: number;
  /** Đơn đã có, sàn trả đúng giá trị đang lưu → không mở giao dịch (12/10/2026). */
  unchanged: number;
  itemsCreated: number;
  pages: number;
  /** true = dừng vì chạm chốt chặn số trang, còn đơn CHƯA đọc. */
  truncated: boolean;
  /**
   * MẪU dữ liệu THÔ (đơn + dòng hàng đầu tiên) — FE in console để soi tên
   * trường thật Lazada trả về (tránh vòng đoán tên như bài học fee_name).
   */
  sample?: { order: unknown; item: unknown };
}

/** Giây Unix của một mốc thời gian Lazada trả (chuỗi kèm múi giờ); không đọc được → undefined. */
function lazadaTimeSec(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/**
 * Lượt đọc theo ngày tạo MỚI → CŨ chạm trần trang: trả mốc `created_before` (giây)
 * để đọc TIẾP phần cũ hơn = giây của đơn cũ nhất đã đọc + 1. Tài liệu ghi
 * created_before là "before or on"; +1 để dù sàn hiểu mốc đóng hay mở thì đơn cùng
 * giây ở chỗ neo vẫn được đọc lại (upsert không đổi gì), không sót.
 * Trả undefined = KHÔNG đọc tiếp được: chưa thấy ngày tạo nào, sàn không trả đúng
 * thứ tự giảm dần (không biết phần nào đã trọn), hoặc mốc không lùi (cả chuỗi
 * trang cùng một giây). `currentBefore` undefined = chuỗi đầu, chưa có mốc trên.
 * Thuần, không DB — test integrations/__tests__/lazada-order-read.test.ts.
 */
export function lazadaDescResumeBefore(createdSecs: number[], currentBefore: number | undefined): number | undefined {
  if (createdSecs.length === 0) return undefined;
  for (let i = 1; i < createdSecs.length; i++) {
    if (createdSecs[i] > createdSecs[i - 1]) return undefined;
  }
  const next = createdSecs[createdSecs.length - 1] + 1;
  return currentBefore === undefined || next < currentBefore ? next : undefined;
}

/**
 * Đọc TRỌN danh sách đơn Lazada của một lượt, ghi TỪNG TRANG.
 *
 * 21/12/2026 — bản cũ đọc tối đa 100 trang × 100 đơn cho cả lượt, chạm trần là bỏ
 * phần cũ hơn, cờ nạp lịch sử vẫn hạ (cùng kiểu lỗi TikTok, docs/DONG-BO-GIAI-DOAN-3.md
 * mục 9); và gom hết đơn vào RAM rồi mới lấy dòng hàng + ghi. Nay:
 *   · mỗi trang đọc xong đưa ngay cho `onPage` — nơi gọi ghi luôn ở trục ngày tạo
 *     (bộ nhớ chỉ giữ một trang, không theo số đơn của cả 90 ngày);
 *   · trục ngày tạo (`resumable`) chạm trần thì neo `created_before` ở đơn cũ nhất
 *     đã đọc rồi đọc tiếp từ offset 0 — offset không bao giờ sâu hơn mức bản cũ đã
 *     dùng. Không có trần tổng: dừng khi sàn hết đơn, hoặc khi mốc không lùi được /
 *     sàn trả sai thứ tự (`truncated`, không lặng lẽ coi là đủ).
 * Trục biến động (mốc nước của worker) giữ nguyên: chạm trần là `truncated`, lượt
 * sau vét tiếp theo mốc.
 *
 * Lát 3.10 (nạp lịch sử theo mốc): `initialBefore` = mốc trên của cửa sổ (gửi
 * created_before ngay từ chuỗi trang đầu); `pageBudget` = trần tổng số trang của
 * lượt đọc — hết ngân sách mà sàn còn đơn thì dừng, `truncated`, kèm
 * `coveredFromSec` = mọi đơn có ngày tạo ≥ mốc đó trong cửa sổ đã đọc trọn
 * (undefined nếu không xác nhận được).
 * Không DB — `fetchPage` / `onPage` do nơi gọi đưa vào, test bằng sàn giả.
 */
export async function readLazadaOrderList<T extends { created_at?: string }>(p: {
  maxPages: number;
  pageSize: number;
  resumable: boolean;
  /** Mốc trên của cửa sổ (giây); vắng = không gửi mốc trên ở chuỗi trang đầu. */
  initialBefore?: number;
  /** Trần tổng số trang của lượt đọc (vắng = đọc tới hết). */
  pageBudget?: number;
  /** `createdBeforeSec` undefined = không gửi mốc trên (chuỗi trang đầu). */
  fetchPage: (createdBeforeSec: number | undefined, offset: number) => Promise<T[]>;
  onPage: (orders: T[]) => Promise<void>;
}): Promise<{ pages: number; truncated: boolean; resumes: number; coveredFromSec?: number }> {
  const budget = p.pageBudget === undefined ? undefined : Math.max(1, Math.trunc(p.pageBudget));
  let before: number | undefined = p.initialBefore;
  let pages = 0;
  let resumes = 0;
  for (;;) {
    let chainPages = 0;
    let offset = 0;
    let budgetHit = false;
    const createdSecs: number[] = [];
    for (;;) {
      const rows = await p.fetchPage(before, offset);
      pages++;
      chainPages++;
      for (const o of rows) {
        const t = lazadaTimeSec(o.created_at);
        if (t !== undefined) createdSecs.push(t);
      }
      await p.onPage(rows);
      offset += rows.length;
      if (rows.length < p.pageSize) return { pages, truncated: false, resumes };
      if (budget !== undefined && pages >= budget) {
        budgetHit = true;
        break;
      }
      if (chainPages >= p.maxPages) break;
    }
    const next = p.resumable ? lazadaDescResumeBefore(createdSecs, before) : undefined;
    if (budgetHit) {
      // Hết ngân sách. Chuỗi đang đọc xác nhận được điểm dừng thì lấy điểm đó; không
      // thì phần chắc chắn đã trọn là mọi thứ từ mốc neo của chuỗi này trở lên — chỉ
      // có khi đã neo lại ít nhất một lần (các chuỗi trước đã đọc hết phần mới hơn).
      return { pages, truncated: true, resumes, coveredFromSec: next ?? (resumes > 0 ? before : undefined) };
    }
    if (next === undefined) return { pages, truncated: true, resumes };
    before = next;
    resumes++;
  }
}

/**
 * Kéo đơn hàng thật từ Lazada và upsert vào DB (idempotent theo (channelId,
 * order_number)). orders/get phân trang offset; dòng hàng lấy theo lô ≤50 đơn.
 * Trục ngày tạo (nạp lịch sử, "Đồng bộ đơn" tay): đọc trang nào ghi trang ấy, đọc
 * trọn dù vượt trần trang (readLazadaOrderList). Trục biến động: như cũ.
 */
export async function syncLazadaOrders(
  channel: Channel,
  opts: SyncLazadaOrdersOptions = {}
): Promise<SyncLazadaOrdersResult> {
  const accessToken = await getValidLazadaAccessToken(channel);

  const daysBack = opts.daysBack ?? 90;
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const byWatermark = opts.updateTimeFrom !== undefined && opts.updateTimeTo !== undefined;
  const byHistoryWindow = opts.createdFromSec !== undefined && opts.createdBeforeSec !== undefined;
  if (byHistoryWindow && (byWatermark || opts.byUpdateTime)) {
    throw new Error("syncLazadaOrders: cửa sổ nạp lịch sử (createdFromSec/BeforeSec) chỉ dùng trên trục ngày tạo");
  }
  if (opts.pageBudget !== undefined && !byHistoryWindow) {
    // Ngân sách không gắn với một cửa sổ thì mốc trả về vô nghĩa — lỗi lập trình, không im lặng.
    throw new Error("syncLazadaOrders: pageBudget chỉ dùng với MỘT cửa sổ createdFromSec/BeforeSec");
  }
  const since = byWatermark
    ? new Date(opts.updateTimeFrom! * 1000).toISOString()
    : byHistoryWindow
      ? new Date(opts.createdFromSec! * 1000).toISOString()
      : new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString();
  const byUpdateAxis = byWatermark || Boolean(opts.byUpdateTime);
  const timeFilter = byWatermark
    ? { updatedAfter: since, updatedBefore: new Date(opts.updateTimeTo! * 1000).toISOString() }
    : opts.byUpdateTime
      ? { updatedAfter: since }
      : { createdAfter: since };

  const result: SyncLazadaOrdersResult = {
    fetched: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    itemsCreated: 0,
    pages: 0,
    truncated: false,
  };

  // Lấy dòng hàng + ghi cho MỘT mẻ đơn (một trang ở trục ngày tạo; cả lượt ở trục biến động).
  const writeOrders = async (pageOrders: LazadaOrder[]): Promise<void> => {
    for (const o of pageOrders) {
      const t = lazadaTimeSec(o.updated_at);
      if (t !== undefined && (result.oldestUpdateTime === undefined || t < result.oldestUpdateTime)) {
        result.oldestUpdateTime = t;
      }
    }
    // Lấy dòng hàng theo lô ≤50 order_id rồi upsert từng đơn.
    const withId = pageOrders.filter((o) => o.order_id != null);
    for (let i = 0; i < withId.length; i += ORDER_ITEMS_BATCH) {
      const batch = withId.slice(i, i + ORDER_ITEMS_BATCH);
      const itemsByOrder = await getMultipleOrderItems(
        accessToken,
        batch.map((o) => o.order_id!)
      );
      // Đơn đã có đọc MỘT câu cho cả lô rồi so trong RAM — đơn không khác (kể cả
      // chi tiết ship) thì không mở giao dịch (12/10/2026, order-sync-write.ts).
      const existingByCode = await fetchExistingOrdersByCode(
        prisma,
        channel.id,
        batch.map((o) => String(o.order_number ?? o.order_id)),
        LAZADA_EXISTING_SELECT
      );
      for (const order of batch) {
        result.fetched++;
        const items = itemsByOrder.get(String(order.order_id)) ?? [];
        if (!result.sample) {
          result.sample = { order, item: items[0] ?? null };
        }
        const existing = existingByCode.get(String(order.order_number ?? order.order_id)) ?? null;
        if (existing && !lazadaOrderNeedsWrite(existing, order, items)) {
          result.unchanged++;
          continue;
        }
        // Kho biến động → dòng "tồn chờ đẩy" + việc stock.channel ghi CHUNG giao
        // dịch đơn (giai đoạn 2 bước 4); chốt phiếu sau commit ở dưới.
        const { outcome, stockTicket } = await prisma.$transaction(async (tx) => {
          const r = await upsertLazadaOrderTx(tx, channel, order, items, existing);
          const ticket = r.stockSync
            ? await stageStockPush(tx, r.stockSync.productIds, {
                source: `đồng bộ Lazada đơn ${order.order_number ?? order.order_id}`,
                oldAvailable: r.stockSync.oldAvailable,
              })
            : null;
          return { outcome: r, stockTicket: ticket };
        });
        if (outcome.created) {
          result.created++;
          result.itemsCreated += outcome.itemsCreated;
        } else if (outcome.changed) {
          result.updated++;
        } else {
          result.unchanged++; // chỉ điền bù ảnh dòng hàng, Order không đổi
        }
        // Chốt phiếu đẩy tồn SAU commit (chỉ ghi DB, không gọi API sàn — không chậm vòng quét).
        await finishStockPush(stockTicket);
        // Sàn báo giao không thành công → chuông Cứu đơn giao thất bại (SAU
        // commit; check thuần trước nên đơn thường không tốn query, tự nuốt lỗi).
        await noticeLazadaDeliveryFail(channel, order);
      }
    }
  };

  // Trục ngày tạo: trang nào đọc xong ghi ngay — tập đơn [since, mốc neo] không đổi
  // trong lúc đọc (ngày tạo không đổi; đơn mới chỉ chen lên đầu, trang sau đọc trùng).
  // Trục biến động (mốc nước): GIỮ cách cũ, đọc hết danh sách rồi mới ghi — đơn đổi
  // giữa lượt rời khỏi cửa sổ update_before làm các trang sau dồn lên, đọc danh sách
  // càng nhanh càng ít hụt dòng ở biên trang; bộ nhớ ở trục này đã bị trần trang chặn.
  const gathered: LazadaOrder[] = [];
  const read = await readLazadaOrderList<LazadaOrder>({
    maxPages,
    pageSize: ORDER_LIST_PAGE_SIZE,
    resumable: !byUpdateAxis,
    initialBefore: byHistoryWindow ? opts.createdBeforeSec : undefined,
    pageBudget: opts.pageBudget,
    fetchPage: async (createdBeforeSec, offset) => {
      const page = await getOrders({
        accessToken,
        ...timeFilter,
        ...(createdBeforeSec !== undefined ? { createdBefore: new Date(createdBeforeSec * 1000).toISOString() } : {}),
        offset,
        limit: ORDER_LIST_PAGE_SIZE,
      });
      return page.orders;
    },
    onPage: async (pageOrders) => {
      if (byUpdateAxis) gathered.push(...pageOrders);
      else await writeOrders(pageOrders);
    },
  });
  if (byUpdateAxis) await writeOrders(gathered);
  result.pages = read.pages;
  result.truncated = read.truncated;
  if (read.coveredFromSec !== undefined) result.createCoveredFromSec = read.coveredFromSec;
  if (read.resumes > 0 && opts.pageBudget === undefined) {
    console.log(
      `[Lazada] "${channel.shopName}": lượt ngày tạo từ ${since} vượt ${maxPages} trang — neo lại ${read.resumes} lần, ${read.truncated ? "VẪN CHƯA ĐỦ" : "đã đọc trọn"} (${read.pages} trang)`
    );
  }

  return result;
}

export interface LazadaOrderUpsertResult {
  created: boolean;
  /** true khi có ghi Order / chi tiết ship (đơn đã có mà khác) hoặc tạo mới. */
  changed: boolean;
  itemsCreated: number;
  /**
   * Kho có biến động (hold/trừ/hoàn) → tầng gọi enqueue đẩy tồn SAU khi
   * transaction commit. oldAvailable là snapshot tồn khả dụng TRƯỚC biến động
   * (cột "số cũ" của nhật ký sync) — mirror stockSync của Shopee.
   */
  stockSync?: { productIds: string[]; oldAvailable: Record<string, number> };
}

/**
 * TÁC ĐỘNG TỒN KHO cho một đơn Lazada theo trạng thái đại diện — dùng chung
 * lõi order-stock.ts với Shopee/TikTok nên idempotent tuyệt đối (vòng quét 10'
 * và webhook LPM đẩy lại cùng đơn bao nhiêu lần cũng không trừ trùng):
 *   unpaid → HOLD; đã chốt (pending/packed/.../delivered) → TRỪ thật;
 *   nhóm hủy (canceled/failed_delivery...) → nhả hold + hoàn kho.
 * Đơn lịch sử trước deploy đã được migration đóng dấu stockDeductedAt nên
 * không bị trừ kho retroactive.
 */
async function applyLazadaStockTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  repStatus: string | undefined
): Promise<LazadaOrderUpsertResult["stockSync"]> {
  const itemRows = await tx.orderItem.findMany({
    where: { orderId, productId: { not: null } },
    select: { productId: true },
  });
  const ids = [...new Set(itemRows.map((i) => i.productId!))];
  if (ids.length === 0) return undefined;

  // Snapshot tồn khả dụng TRƯỚC biến động — chụp trong transaction.
  const before = await tx.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, quantityInStock: true, holdQuantity: true },
  });
  const oldAvailable = Object.fromEntries(
    before.map((p) => [p.id, p.quantityInStock - p.holdQuantity])
  );

  let touched: string[] = [];
  if (mapLazadaStatus(repStatus) === ShippingStatus.CANCELLED) {
    // Đơn hủy: nhả hold (nếu chưa từng chốt) + hoàn kho (nếu đã trừ thật).
    const rel = await releaseStockHoldTx(tx, orderId);
    const r = await restoreStockTx(tx, orderId, "đồng bộ Lazada");
    touched = [...new Set([...rel.productIds, ...r.productIds])];
  } else if (lazadaShouldDeductStock(repStatus)) {
    touched = (await deductStockTx(tx, orderId, "đồng bộ Lazada")).productIds;
    // Sàn báo đã lấy hàng → hàng rời kho, ra khỏi bộ đếm giữ (lát 1 chạy bóng; sổ không đổi).
    if (hasLeftWarehouse(mapLazadaStatus(repStatus))) {
      await shipStockTx(tx, orderId, "PLATFORM");
    }
  } else if (lazadaShouldHoldStock(repStatus)) {
    touched = (await holdStockTx(tx, orderId)).productIds;
  }
  if (touched.length === 0) return undefined;
  return { productIds: touched, oldAvailable };
}

/**
 * Tạo mới / cập nhật MỘT đơn Lazada trong transaction. Tạo mới kèm OrderItem +
 * snapshot giá vốn; đã tồn tại thì chỉ cập nhật trường biến động (trạng thái,
 * tổng tiền) — không đụng OrderItem để giữ nguyên snapshot. Mirror Shopee.
 * Kèm tác động tồn kho (hold/trừ/hoàn) — xem applyLazadaStockTx.
 */
/** Lời nhắn người mua trong payload đơn Lazada (`buyer_note`) — đọc phòng thủ, chưa soi payload thật. */
function lazadaBuyerNote(order: LazadaOrder): unknown {
  return order.buyer_note;
}

/** Cột của đơn đã có cần đọc để lập bản ghi dự kiến (đúng các cột UPDATE có thể ghi + chi tiết ship). */
export const LAZADA_EXISTING_SELECT = {
  id: true,
  orderCode: true,
  createdAt: true,
  shippingStatus: true,
  paymentStatus: true,
  totalAmount: true,
  trackingCode: true,
  carrier: true,
  shippingCarrierName: true,
  buyerNote: true,
  deliveredAt: true,
  returnStatus: true,
  returnSolution: true, // chỉ đọc — không phải cột UPDATE ghi ở đây
  returnRequestedAt: true,
  cancelRequestedAt: true,
  lazadaSettlement: {
    select: { shipFee: true, shipFeeCustomer: true, shipDiscountPlatform: true, shipDiscountSeller: true },
  },
} satisfies Prisma.OrderSelect;

export type LazadaExistingOrder = Prisma.OrderGetPayload<{ select: typeof LAZADA_EXISTING_SELECT }>;

/** Các giá trị rút từ đơn + dòng hàng Lazada mà planner, chi tiết ship và tạo mới cùng dùng. */
function lazadaOrderFields(order: LazadaOrder, items: LazadaOrderItem[]) {
  const repStatus = pickLazadaStatus(order.statuses);
  // ---- CHI TIẾT PHÍ VẬN CHUYỂN từ Order API (Seller-Center mirror) ----
  // Khoản ship KHÔNG chảy qua ví người bán nên sao kê Finance không có dòng
  // nào — nguồn duy nhất là dữ liệu đơn/dòng hàng. Ghi vào cùng bảng
  // LazadaOrderSettlement (nhóm cột vận chuyển); phần phí ví do luồng đối
  // soát ghi, hai luồng không giẫm cột của nhau.
  let shipOriginal = 0; // cước gốc (+)
  let shipCustomer = 0; // khách trả (+)
  let shipDiscPlatform = 0; // nền tảng bù (lưu ÂM như dòng giảm giá)
  let shipDiscSeller = 0; // người bán chịu (lưu ÂM)
  for (const it of items) {
    shipOriginal += Math.abs(
      parseLazadaAmount(it.shipping_fee_original ?? it.shipping_service_cost)
    );
    shipCustomer += Math.abs(parseLazadaAmount(it.shipping_amount));
    shipDiscPlatform -= Math.abs(parseLazadaAmount(it.shipping_fee_discount_platform));
    shipDiscSeller -= Math.abs(parseLazadaAmount(it.shipping_fee_discount_seller));
  }
  if (shipCustomer === 0) {
    shipCustomer = Math.abs(parseLazadaAmount(order.shipping_fee));
  }
  const hasShipDetail =
    shipOriginal !== 0 || shipCustomer !== 0 || shipDiscPlatform !== 0 || shipDiscSeller !== 0;
  // ---- MÃ VẬN ĐƠN + HÃNG từ dòng hàng (đã nằm sẵn trong call items — 0 call
  // thêm). Kho quét tem trên kiện (cả chiều đi lẫn kiện giao thất bại quay đầu
  // — Lazada giữ nguyên mã) nên thiếu là tra trượt. Đơn nhiều kiện lấy mã kiện
  // đầu có mã; lookup còn đường khớp lỏng "chứa" cho các kiện sau.
  const trackingCode =
    items
      .map((it) => (it.tracking_code ?? it.tracking_code_pre ?? "").toString().trim())
      .find(Boolean) || null;
  const rawProvider =
    items.map((it) => it.shipment_provider?.toString().trim()).find(Boolean) ||
    null;
  return {
    repStatus,
    shippingStatus: mapLazadaStatus(repStatus),
    returning: lazadaReturnStatus(repStatus),
    paymentStatus: repStatus === "unpaid" ? "UNPAID" : "PAID",
    totalAmount: Number(order.price ?? 0) || 0,
    // Mốc giao = thời điểm sàn cập nhật đơn (lib/delivered-at.ts), không phải giờ đồng bộ.
    platformUpdatedAt: order.updated_at ? new Date(order.updated_at) : null,
    ship: hasShipDetail
      ? {
          shipFee: shipOriginal,
          shipFeeCustomer: shipCustomer,
          shipDiscountPlatform: shipDiscPlatform,
          shipDiscountSeller: shipDiscSeller,
        }
      : null,
    trackingCode,
    rawProvider,
    carrier: carrierFromName(rawProvider),
  };
}

/**
 * Bản ghi dự kiến cho đơn ĐÃ CÓ: chỉ gồm cột mà sàn báo KHÁC giá trị đang lưu.
 * Rỗng = Order không đổi (chi tiết ship xét riêng: lazadaShipDetailDiffers).
 * Thuần, không chạm database; giữ nguyên các luật ghi của bản trước:
 *   · mốc giao thành công ghi MỘT lần / kéo về mốc sàn (lib/delivered-at.ts);
 *   · vận đơn chỉ ghi khi sàn có và khác (không ghi đè bằng rỗng);
 *   · hãng chỉ điền khi trống; tên hãng nguyên văn ghi khi khác;
 *   · cờ hoàn chỉ TIẾN NONE → AWAITING, kèm mốc "sàn báo hoàn".
 * SYNC_WRITE_ALWAYS=1 → trả đủ cột như trước (đường lui khi nghi so thiếu).
 */
export function planLazadaOrderUpdate(
  existing: LazadaExistingOrder,
  order: LazadaOrder,
  items: LazadaOrderItem[],
  now: Date = new Date()
): Prisma.OrderUpdateInput {
  const f = lazadaOrderFields(order, items);
  const always = syncWriteAlways();
  const deliveredAt =
    f.shippingStatus === ShippingStatus.DELIVERED
      ? correctedDeliveredAt(existing.deliveredAt, f.platformUpdatedAt, now)
      : null;
  const data: Prisma.OrderUpdateInput = {};
  if (always || existing.shippingStatus !== f.shippingStatus) data.shippingStatus = f.shippingStatus;
  // Lát A 29/10/2026: đang giao / đã giao mà sàn chuyển Đã hủy (failed_delivery,
  // shipped_back…) = kiện quay đầu → cắm Chờ hàng về ngay (../cancelled-after-ship.ts).
  const cancelledReturning = cancelledAfterShipReturnFields(
    existing,
    data.shippingStatus === undefined ? null : f.shippingStatus,
    f.platformUpdatedAt ?? now
  );
  if (cancelledReturning) Object.assign(data, cancelledReturning);
  if (always || existing.paymentStatus !== f.paymentStatus) data.paymentStatus = f.paymentStatus;
  if (always || decimalDiffers(existing.totalAmount, f.totalAmount)) data.totalAmount = f.totalAmount;
  // Mốc GIAO THÀNH CÔNG — ghi MỘT lần khi thấy DELIVERED (Kiểm toán phí sàn rổ
  // #3 đếm "quá hạn sàn chưa trả tiền" từ mốc này); null = mốc đang có đã đúng.
  if (deliveredAt) data.deliveredAt = deliveredAt;
  // Điền vận chuyển khi có dữ liệu mới — sàn cấp vận đơn SAU khi tạo đơn nên
  // bản ghi cũ thường trống; không ghi đè bằng giá trị rỗng.
  if (f.trackingCode && f.trackingCode !== existing.trackingCode) data.trackingCode = f.trackingCode;
  const nextCarrier = carrierToWrite(existing.carrier, f.carrier);
  if (nextCarrier) data.carrier = nextCarrier;
  // Tên hãng NGUYÊN VĂN là dữ kiện sàn (nguồn bắt hỏa tốc) — ghi khi khác.
  if (f.rawProvider && (always || existing.shippingCarrierName !== f.rawProvider)) {
    data.shippingCarrierName = f.rawProvider;
  }
  // Lời nhắn người mua (lib/order-note.ts) — không xóa bằng rỗng. Lazada chưa có nguồn ghi chú
  // người bán; trường `remarks` chưa rõ ai viết nên KHÔNG đọc (docs CHU-THICH-VAN-DON mục 10.12).
  const buyerNote = buyerNoteChange(existing.buyerNote, lazadaBuyerNote(order), always);
  if (buyerNote !== undefined) data.buyerNote = buyerNote;
  // Chỉ TIẾN cờ hoàn NONE → AWAITING; KHÔNG đụng nếu kho đã xử lý xong.
  // Kèm mốc "sàn báo hoàn" cho trang Đối soát đơn hoàn tính tuổi đơn.
  // Đã biết khách giữ hàng (chỉ hoàn tiền) thì không cắm lại — cùng luật với Shopee (15/12/2026).
  if (f.returning && existing.returnStatus === ReturnStatus.NONE) {
    if (existing.returnSolution !== ReturnSolution.REFUND_ONLY) {
      data.returnStatus = f.returning;
      data.returnRequestedAt = now;
    }
  } else if (f.returning && existing.returnStatus === ReturnStatus.AWAITING && !existing.returnRequestedAt) {
    data.returnRequestedAt = now;
  }
  // Sàn đã hủy hẳn → yêu cầu hủy (nếu có) đã được chấp nhận: hạ cờ (23/10/2026).
  // Từ chối / khách rút thì lượt quét reverse order (returns-sync) hạ.
  if (existing.cancelRequestedAt && f.shippingStatus === ShippingStatus.CANCELLED) {
    Object.assign(data, CLEAR_CANCEL_REQUEST);
  }
  return data;
}

/** Chi tiết ship (4 cột LazadaOrderSettlement) sàn báo có khác bản đang lưu không. */
export function lazadaShipDetailDiffers(existing: LazadaExistingOrder, order: LazadaOrder, items: LazadaOrderItem[]): boolean {
  const { ship } = lazadaOrderFields(order, items);
  if (!ship) return false;
  const stored = existing.lazadaSettlement;
  if (!stored) return true;
  return (
    syncWriteAlways() ||
    decimalDiffers(stored.shipFee, ship.shipFee) ||
    decimalDiffers(stored.shipFeeCustomer, ship.shipFeeCustomer) ||
    decimalDiffers(stored.shipDiscountPlatform, ship.shipDiscountPlatform) ||
    decimalDiffers(stored.shipDiscountSeller, ship.shipDiscountSeller)
  );
}

/**
 * Đơn đã có cần mở giao dịch không: Order khác, chi tiết ship khác, hoặc đơn cũ
 * cần điền bù ảnh. Trạng thái không đổi thì tác động kho (hold/trừ/hoàn) đã
 * được ghi trong chính giao dịch lần trước (idempotent theo mốc trên Order),
 * nên không cần chạy lại.
 */
export function lazadaOrderNeedsWrite(existing: LazadaExistingOrder, order: LazadaOrder, items: LazadaOrderItem[]): boolean {
  return (
    hasPlannedChanges(planLazadaOrderUpdate(existing, order, items)) ||
    lazadaShipDetailDiffers(existing, order, items) ||
    needsItemImageBackfill(existing.createdAt)
  );
}

export async function upsertLazadaOrderTx(
  tx: Prisma.TransactionClient,
  channel: Channel,
  order: LazadaOrder,
  items: LazadaOrderItem[],
  existing?: LazadaExistingOrder | null
): Promise<LazadaOrderUpsertResult> {
  const orderCode = String(order.order_number ?? order.order_id);
  const f = lazadaOrderFields(order, items);
  const { repStatus, shippingStatus, returning, paymentStatus, totalAmount, trackingCode, rawProvider, carrier } = f;
  const shipName = [order.address_shipping?.first_name, order.address_shipping?.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  const buyerName = [order.customer_first_name, order.customer_last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  const customerName = shipName || buyerName || "Khách Lazada";
  const customerPhone = order.address_shipping?.phone?.trim() || null;
  const deliveredAt = deliveredAtFromPlatform(f.platformUpdatedAt);

  const writeShipDetail = async (orderId: string) => {
    if (!f.ship) return;
    await tx.lazadaOrderSettlement.upsert({
      where: { orderId },
      select: { orderId: true },
      create: { orderId, ...f.ship },
      update: f.ship,
    });
  };

  if (existing === undefined) {
    existing = await tx.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode } },
      select: LAZADA_EXISTING_SELECT,
    });
  }

  if (existing) {
    const data = planLazadaOrderUpdate(existing, order, items);
    const orderChanged = hasPlannedChanges(data);
    if (orderChanged) {
      await tx.order.update({ where: { id: existing.id }, select: { id: true }, data });
      // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn vừa thành "máy làm được" → đánh thức làn.
      if (touchesAutoArrange(data)) {
        pokeAutoArrangeForOrder(channel, {
          shippingStatus,
          paymentStatus,
          cancelRequested: Boolean(existing.cancelRequestedAt) && !("cancelRequestedAt" in data),
          carrierName: rawProvider ?? existing.shippingCarrierName,
        });
      }
      // Đơn đã chuẩn bị / đang giao mà sàn báo hủy → chuông (23/10 tối). Lazada
      // không trả ai hủy → coi là khách.
      if (data.shippingStatus === ShippingStatus.CANCELLED) {
        void notifyOrderCancelledAfterPrepare(channel, orderCode, {
          prevStatus: existing.shippingStatus,
          by: null,
          reason: null,
          returning: data.returnStatus === "AWAITING",
        });
      }
    }
    const shipChanged = lazadaShipDetailDiffers(existing, order, items);
    if (shipChanged) await writeShipDetail(existing.id);
    if (needsItemImageBackfill(existing.createdAt)) {
      await backfillOrderItemImagesTx(tx, existing.id, aggregateLazadaItems(items));
    }
    // Tác động kho chỉ khi trạng thái đổi (idempotent theo mốc trên Order; webhook
    // Lazada truyền existing = undefined nên vẫn đi qua planner như trên).
    const statusChanged = data.shippingStatus !== undefined || data.paymentStatus !== undefined;
    const stockSync = statusChanged ? await applyLazadaStockTx(tx, existing.id, repStatus) : undefined;
    return { created: false, changed: orderChanged || shipChanged, itemsCreated: 0, stockSync };
  }

  const lines = aggregateLazadaItems(items);
  const skus = lines.map((l) => l.channelSku);
  // Lấy CẢ dòng chưa liên kết kho: giá vốn khi đó nằm ở cấp SKU sàn (costPrice
  // của ChannelProduct) — khách không nối kho gốc vẫn tính được lãi/lỗ.
  const mappings = skus.length
    ? await tx.channelProduct.findMany({
        where: { channelId: channel.id, channelSku: { in: skus } },
        select: {
          channelSku: true,
          productId: true,
          costPrice: true,
          product: { select: { costPrice: true } },
          productName: true,
          variantName: true,
        },
      })
    : [];
  const mapBySku = new Map(mappings.map((m) => [m.channelSku, m]));

  const created = await tx.order.create({
    select: { id: true },
    data: {
      channelId: channel.id,
      orderCode,
      customerName,
      customerPhone,
      totalAmount,
      // KHÔNG ước phí % kênh (chốt sổ đối soát 30-31/07): mọi khoản phí chỉ
      // ghi khi sàn trả số thật qua syncLazadaSettlements.
      paymentStatus,
      shippingStatus,
      // Đơn nạp lịch sử về đã DELIVERED sẵn: mốc giao theo thời điểm sàn cập
      // nhật đơn, không phải lúc nạp.
      ...(shippingStatus === ShippingStatus.DELIVERED ? { deliveredAt } : {}),
      ...(trackingCode ? { trackingCode } : {}),
      ...(carrier ? { carrier } : {}),
      ...(rawProvider ? { shippingCarrierName: rawProvider } : {}),
      ...orderNoteCreateFields(lazadaBuyerNote(order), undefined),
      ...(returning ? { returnStatus: returning, returnRequestedAt: new Date() } : {}),
      itemCount: lines.length,
      createdAt: order.created_at ? new Date(order.created_at) : undefined,
    },
  });

  for (const line of lines) {
    const mp = mapBySku.get(line.channelSku);
    await tx.orderItem.create({
      select: { id: true },
      data: {
        orderId: created.id,
        productId: mp?.productId ?? null,
        channelSku: line.channelSku,
        // externalId để NULL: dòng đơn Lazada chưa dựng được id lá (payload có product_id + shop_sku, chưa có mẫu
        // sku_id thật). Anh Trung chốt 18/10/2026: Lazada "mã trước, id khi có mẫu" — docs/MO-HINH-CAY-SAN-PHAM-SAN.md 6.2.
        productName: line.productName,
        variantName: line.variantName,
        quantity: line.quantity,
        price: line.price,
        imageUrl: line.imageUrl,
        // Giá riêng của gian, không có thì giá mặc định ở kho; dòng quà 0 đ đã khác món với lá thì giữ 0 (lib/cost-price).
        costPriceAtSale: String(costAtSaleForLine(line, mp)),
      },
    });
  }

  const stockSync = await applyLazadaStockTx(tx, created.id, repStatus);
  // Chuông + push "đơn mới" (gom đợt; hỏa tốc báo ngay) — chỉ đơn đặt gần đây.
  noteNewOrder({
    ownerId: channel.userId,
    channelId: channel.id,
    shopName: channel.shopName,
    channelName: channel.channelName,
    orderCode,
    totalAmount,
    carrierName: rawProvider ?? null,
    placedAt: order.created_at ? new Date(order.created_at) : null,
  });
  // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn mới đủ điều kiện → đánh thức làn.
  pokeAutoArrangeForOrder(channel, { shippingStatus, paymentStatus, cancelRequested: false, carrierName: rawProvider });
  return { created: true, changed: true, itemsCreated: lines.length, stockSync };
}


// ============================================================
// ĐỒNG BỘ QUYẾT TOÁN LAZADA — SAO KÊ CHI TIẾT 100% TỪ FINANCE API
//
// /finance/transaction/details/get trả sao kê THEO DÒNG: mỗi đơn quyết toán
// gồm nhiều dòng phí/ghi có với TÊN TIẾNG VIỆT (Lazada VN). Ta gom theo mã đơn
// (order_no ↔ Order.orderCode), BÓC TÁCH từng tên phí bằng classifyLazadaFee()
// rồi ghi:
//   1. LazadaOrderSettlement — số CÓ DẤU NGUYÊN BẢN từng cột chi tiết (nguồn
//      cho bảng Lãi/Lỗ Thực Hiện tab Lazada). TUYỆT ĐỐI không % tạm tính.
//   2. Cột GĐ2 gộp của Order (fixedFee/serviceFee/.../actualPayout) — để
//      orderPlatformFee & Báo cáo dòng tiền dùng chung không cần biết chi tiết.
//
// CHỐT CHẶN AN TOÀN: dòng ÂM không nhận diện được → feeOther; DƯƠNG lạ →
// subsidyOther — tổng đại số mọi dòng LUÔN = actualPayout = tiền thực về ví,
// bất kể phân loại đúng sai đến đâu.
// ============================================================

/** Cửa sổ tối đa mỗi lần gọi Finance API (giới hạn Lazada ~30 ngày). */
const SETTLE_WINDOW_DAYS = 30;
const SETTLE_PAGE_SIZE = 500;
const SETTLE_MAX_PAGES = 200; // chốt chặn phân trang vô tận toàn lượt chạy

/**
 * Đọc số tiền từ sao kê Lazada VỀ SỐ CHUẨN. Lazada VN có thể trả "−1.208,00"
 * (chấm ngăn nghìn, phẩy thập phân, dấu trừ unicode) — Number() thuần sẽ ra
 * NaN và nuốt mất phí. Quy tắc: ký tự , hoặc . đứng SAU CÙNG là dấu thập phân.
 */
export function parseLazadaAmount(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  let s = String(v ?? "")
    .trim()
    .replace(/−/g, "-") // dấu trừ unicode → ASCII
    .replace(/[^0-9,.\-]/g, ""); // bỏ ký hiệu tiền tệ, khoảng trắng
  if (!s) return 0;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) {
    s = s.replace(/\./g, "").replace(",", "."); // kiểu VN/EU: 1.208,50
  } else {
    s = s.replace(/,/g, ""); // kiểu US: 1,208.50
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Các cột chi tiết của LazadaOrderSettlement mà classifier có thể trỏ tới. */
type LazadaFeeBucket =
  | "itemRevenue"
  | "shipFee"
  | "shipFeeCustomer"
  | "shipDiscountPlatform"
  | "shipDiscountSeller"
  | "shipFeeReturn"
  | "shipFeeAdjustment"
  | "feeFixed"
  | "feeOrderProcessing"
  | "feePayment"
  | "feeCommission"
  | "feeShipSeller"
  | "shipSubsidySeller"
  | "feeFreeshipMax"
  | "feeCashbackMax"
  | "feeSponsoredDiscovery"
  | "feeLazadaBonus"
  | "bonusLzdCofund"
  | "feeBuyerReview"
  | "feeLazpick"
  | "feeCampaign"
  | "feeAffiliate"
  | "feeInfrastructure"
  | "sellerVoucher"
  | "vatFee"
  | "incomeTaxFee"
  | "feeOther"
  | "subsidyOther";

type LazadaDetailAcc = Record<LazadaFeeBucket, number> & {
  total: number;
  lines: number;
  lastDate?: Date;
  /** Số dòng theo NGÀY giao dịch (chuỗi ngày nguyên văn của sàn) — xem lazadaLineDayKeys. */
  days: Map<string, number>;
};

function emptyDetailAcc(): LazadaDetailAcc {
  return {
    itemRevenue: 0, shipFee: 0, shipFeeCustomer: 0, shipDiscountPlatform: 0,
    shipDiscountSeller: 0, shipFeeReturn: 0, shipFeeAdjustment: 0,
    feeFixed: 0, feeOrderProcessing: 0,
    feePayment: 0, feeCommission: 0, feeShipSeller: 0, shipSubsidySeller: 0,
    feeFreeshipMax: 0, feeCashbackMax: 0, feeSponsoredDiscovery: 0,
    feeLazadaBonus: 0, bonusLzdCofund: 0, feeBuyerReview: 0, feeLazpick: 0,
    feeCampaign: 0, feeAffiliate: 0, feeInfrastructure: 0,
    sellerVoucher: 0, vatFee: 0, incomeTaxFee: 0, feeOther: 0, subsidyOther: 0,
    total: 0, lines: 0, days: new Map<string, number>(),
  };
}

/** Một dòng sao kê đã đọc về dạng chuẩn. */
interface LazadaLine {
  orderNo: string;
  feeName: string;
  amount: number;
  bucket: LazadaFeeBucket;
  /** Ngày giao dịch NGUYÊN VĂN của sàn (không đổi múi giờ) — khóa "mảnh" của sao kê. */
  day: string;
  date: Date | null;
}

function readLazadaLine(trx: LazadaTransaction): LazadaLine {
  const feeName = String(trx.fee_name ?? trx.feeName ?? "?");
  const amount = parseLazadaAmount(trx.amount);
  const day = String(trx.transaction_date ?? trx.transactionDate ?? "").trim();
  const d = new Date(day);
  return {
    orderNo: String(trx.order_no ?? trx.orderNo ?? "").trim(),
    feeName,
    amount,
    bucket: classifyLazadaFee(feeName, Math.sign(amount)),
    day: day || "?",
    date: Number.isNaN(d.getTime()) ? null : d,
  };
}

/** Cộng MỘT dòng vào bộ gom của đơn — dùng chung lượt quét cửa sổ và lượt đọc trọn theo đơn. */
function addLazadaLine(acc: LazadaDetailAcc, line: LazadaLine): void {
  acc[line.bucket] += line.amount;
  acc.total += line.amount;
  acc.lines++;
  acc.days.set(line.day, (acc.days.get(line.day) ?? 0) + 1);
  if (line.date && (!acc.lastDate || line.date > acc.lastDate)) acc.lastDate = line.date;
}

/**
 * Khóa các NGÀY đã cộng vào một sao kê: "ngày#số dòng". Ngày là "mảnh" (xem
 * ../settlement-merge.ts): cùng ngày mà số dòng đổi nghĩa là sàn vừa ghi thêm.
 */
export function lazadaLineDayKeys(days: Map<string, number>): string[] {
  return [...days].map(([day, count]) => `${day}#${count}`).sort();
}

/** Khóa "ngày#số dòng" → ngày. */
export function lazadaDayOfKey(key: string): string {
  const i = key.lastIndexOf("#");
  return i < 0 ? key : key.slice(0, i);
}

/** Docs: khoảng start_time–end_time của một lần gọi phải dưới 180 ngày → cắt lát 170 ngày. */
const ORDER_LINES_SLICE_DAYS = 170;
/** Chốt chặn số trang khi đọc trọn giao dịch của MỘT đơn (500 dòng/trang — một đơn không thể tới mức này). */
const ORDER_LINES_MAX_PAGES = 10;

/**
 * MỌI dòng sao kê của một đơn, từ ngày tạo đơn tới nay (lọc trade_order_id).
 * Trả null khi không đọc trọn được (chạm chốt chặn trang) — nơi gọi không được
 * ghi nửa chừng.
 */
async function fetchLazadaOrderLines(
  accessToken: string,
  orderNo: string,
  orderCreatedAt: Date,
  now: Date
): Promise<LazadaDetailAcc | null> {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const acc = emptyDetailAcc();
  const sliceMs = ORDER_LINES_SLICE_DAYS * 24 * 60 * 60 * 1000;
  let pages = 0;
  // Lùi 1 ngày phòng lệch múi giờ giữa mốc tạo đơn và ngày giao dịch của sàn.
  for (let start = new Date(orderCreatedAt.getTime() - 24 * 60 * 60 * 1000); start < now; start = new Date(start.getTime() + sliceMs)) {
    const end = new Date(Math.min(start.getTime() + sliceMs, now.getTime()));
    for (let offset = 0; ; offset += SETTLE_PAGE_SIZE) {
      if (pages >= ORDER_LINES_MAX_PAGES) return null;
      pages++;
      const rows = await getTransactionDetails({
        accessToken,
        startTime: fmt(start),
        endTime: fmt(end),
        offset,
        limit: SETTLE_PAGE_SIZE,
        tradeOrderId: orderNo,
      });
      for (const trx of rows) {
        const line = readLazadaLine(trx);
        // Phòng khi sàn bỏ qua bộ lọc trade_order_id: chỉ nhận dòng đúng đơn.
        if (line.orderNo === orderNo) addLazadaLine(acc, line);
      }
      if (rows.length < SETTLE_PAGE_SIZE) break;
    }
  }
  return acc;
}

/**
 * BÓC TÁCH một tên phí sao kê Lazada VN về đúng cột chi tiết. Danh mục đối
 * chiếu từ sao kê THẬT (đơn Hi.Bé 527296226771786) + tài liệu Finance API;
 * giữ kèm từ khoá tiếng Anh phòng Lazada đổi ngôn ngữ trả về.
 *
 * THỨ TỰ KIỂM TRA CÓ CHỦ ĐÍCH: nhánh đặc thù (Lazpick, Freeship Max, giảm giá
 * VC...) phải đứng TRƯỚC nhánh chung ("hoa hồng", "vận chuyển") kẻo bị nuốt.
 * `sign` dùng cho nhánh mặc định (chốt chặn an toàn) phân theo chiều tiền.
 */
export function classifyLazadaFee(rawName: string, sign: number): LazadaFeeBucket {
  const name = rawName.toLowerCase();
  const has = (...keys: string[]) => keys.some((k) => name.includes(k));

  switch (true) {
    // ----- Doanh thu -----
    case has("giá trị sản phẩm", "item price"):
      return "itemRevenue";
    // ----- Phí chương trình đặc thù (trước nhánh chung kẻo bị nuốt) -----
    case has("lazpick", "laztop"):
      return "feeLazpick";
    case has("freeship"):
      return "feeFreeshipMax";
    case has("cashback"):
      return "feeCashbackMax";
    case has("discovery"):
      return "feeSponsoredDiscovery";
    case has("đồng tài trợ", "co-fund", "cofund"):
      return "bonusLzdCofund";
    case has("lazada bonus"):
      return "feeLazadaBonus";
    case has("đánh giá người mua", "review"):
      return "feeBuyerReview";
    // API: "LazCoins Discount Promotion Fee" = PHÍ tham gia chương trình →
    // Phí chiến dịch; PHẢI bắt TRƯỚC "LazCoins Discount" (giảm giá) bên dưới.
    case has("promotion fee", "phí tham gia"):
      return "feeCampaign";
    // API: "LazCoins Discount" = "Giảm Giá Bằng Xu" — voucher NGƯỜI BÁN chịu.
    case has("lazcoins discount", "giảm giá bằng xu", "giảm giá từ cửa hàng"):
      return "sellerVoucher";
    case has("lazcoin", "chiến dịch", "campaign"):
      return "feeCampaign";
    case has("tiếp thị liên kết", "affiliate", "sponsor"):
      return "feeAffiliate";
    case has("hạ tầng", "infrastructure"):
      return "feeInfrastructure";
    // ----- Vận chuyển (nhánh con đứng trước nhánh chung) -----
    case has("điều chỉnh") && has("vận chuyển", "shipping"):
      return "shipFeeAdjustment";
    case has("vận chuyển", "shipping", "giao hàng") && has("hoàn", "return"):
      return "shipFeeReturn";
    case has("vận chuyển", "shipping") && has("khách", "người mua", "customer", "buyer"):
      return "shipFeeCustomer"; // "Phí vận chuyển khách trả" (+)
    case has("giảm giá", "voucher", "miễn phí") && has("vận chuyển", "shipping"):
      // "Miễn phí vận chuyển" = Lazada trợ giá ship → Giảm giá nền tảng;
      // dòng ghi rõ người bán/cửa hàng chịu → Giảm giá người bán.
      return has("người bán", "seller", "cửa hàng")
        ? "shipDiscountSeller"
        : "shipDiscountPlatform";
    case has("trợ giá") && has("vận chuyển", "shipping"):
      return "shipSubsidySeller";
    case has("vận chuyển", "shipping") && has("người bán", "seller"):
      return "feeShipSeller";
    case has("phí vận chuyển", "shipping fee", "logistic"):
      return "shipFee";
    // ----- Voucher người bán (giảm giá shop chịu, ngoài LazCoins ở trên) -----
    case has("giảm giá", "voucher", "discount") &&
      has("cửa hàng", "người bán", "seller"):
      return "sellerVoucher";
    // ----- Phí lõi: MỖI KHOẢN MỘT CỘT, tuyệt đối không gộp.
    // ĐỐI CHIẾU SAO KÊ THẬT: API "Commission" = nhãn "Phí cố định" trên Seller
    // Center; API "Payment Fee" = nhãn "Phí xử lý đơn hàng". -----
    case has("phí cố định", "fixed fee", "commission", "hoa hồng"):
      return "feeFixed";
    case has("xử lý đơn", "order processing", "payment"):
      return "feeOrderProcessing";
    // ----- Thuế sàn thu hộ (PIT bắt trước nhánh tax chung) -----
    case has("pit", "tncn", "income tax"):
      return "incomeTaxFee";
    case has("vat", "gtgt"):
      return "vatFee";
    case has("thuế", "tax", "tcs", "withholding"):
      return "vatFee"; // thuế chưa rõ loại — gộp về GTGT
    // ----- CHỐT CHẶN AN TOÀN: không bao giờ bỏ sót tiền -----
    default:
      return sign < 0 ? "feeOther" : "subsidyOther";
  }
}

export interface SyncLazadaSettlementsOptions {
  /** Quét sao kê trong bao nhiêu ngày gần nhất. Mặc định 90 (chia cửa sổ 30 ngày). */
  daysBack?: number;
}

export interface SyncLazadaSettlementsResult {
  transactions: number; // số dòng sao kê đọc được
  ordersUpdated: number; // số Order được ghi số quyết toán thật
  ordersNotFound: number; // sao kê có mã đơn nhưng đơn chưa đồng bộ về Hubsell
  /**
   * Danh mục fee_name THẬT gặp trong lượt chạy + bucket đã gán — trả về FE để
   * đối chiếu bộ bóc tách với sao kê thực tế (tên trong API có thể KHÁC tên
   * hiển thị trên Seller Center).
   */
  feeNames: { name: string; count: number; sum: number; bucket: string }[];
}

/**
 * Kéo sao kê tài chính thật của một gian Lazada, bóc tách chi tiết từng loại
 * phí rồi ghi vào LazadaOrderSettlement + cột gộp GĐ2 của Order. Sao kê của đơn
 * luôn là TỔNG mọi dòng ở mọi ngày — chạy lặp, cửa sổ hẹp hay rộng đều ra một
 * kết quả (trước 02/10/2026 lượt 7 ngày ghi đè bằng riêng phần nó thấy).
 */
export async function syncLazadaSettlements(
  channel: Channel,
  opts: SyncLazadaSettlementsOptions = {}
): Promise<SyncLazadaSettlementsResult> {
  const accessToken = await getValidLazadaAccessToken(channel);
  const daysBack = opts.daysBack ?? 90;

  const result: SyncLazadaSettlementsResult = {
    transactions: 0,
    ordersUpdated: 0,
    ordersNotFound: 0,
    feeNames: [],
  };

  // Gom theo mã đơn trên TOÀN lượt chạy (một đơn có thể quyết toán rải ngày
  // vắt qua 2 cửa sổ) rồi mới ghi DB một thể.
  const byOrder = new Map<string, LazadaDetailAcc>();
  // Thống kê fee_name thật + bucket đã gán — log cuối lượt để đối chiếu bộ
  // bóc tách với danh mục phí thực tế (danh mục Lazada không có tài liệu đóng).
  const byFeeName = new Map<string, { count: number; sum: number; bucket: string }>();
  const fmt = (d: Date) => d.toISOString().slice(0, 10); // YYYY-MM-DD

  let pages = 0;
  const now = new Date();
  for (
    let winStart = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
    winStart < now && pages < SETTLE_MAX_PAGES;
    winStart = new Date(winStart.getTime() + SETTLE_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  ) {
    const winEnd = new Date(
      Math.min(winStart.getTime() + SETTLE_WINDOW_DAYS * 24 * 60 * 60 * 1000, now.getTime())
    );

    for (let offset = 0; pages < SETTLE_MAX_PAGES; offset += SETTLE_PAGE_SIZE) {
      pages++;
      const rows = await getTransactionDetails({
        accessToken,
        startTime: fmt(winStart),
        endTime: fmt(winEnd),
        offset,
        limit: SETTLE_PAGE_SIZE,
      });
      for (const trx of rows) {
        const line = readLazadaLine(trx);

        const stat = byFeeName.get(line.feeName) ?? { count: 0, sum: 0, bucket: line.bucket };
        stat.count++;
        stat.sum += line.amount;
        byFeeName.set(line.feeName, stat);

        if (!line.orderNo) continue; // dòng không gắn đơn (phí thuê bao, nạp ví...) — ngoài phạm vi đơn
        result.transactions++;

        const acc = byOrder.get(line.orderNo) ?? emptyDetailAcc();
        addLazadaLine(acc, line);
        byOrder.set(line.orderNo, acc);
      }
      if (rows.length < SETTLE_PAGE_SIZE) break; // hết trang của cửa sổ này
    }
  }

  // Danh mục phí thật + bucket đã gán — log server + trả về FE để đối chiếu.
  result.feeNames = [...byFeeName.entries()].map(([name, s]) => ({ name, ...s }));
  if (result.feeNames.length > 0) {
    console.log(
      "[Lazada Settle] Gian \"" + channel.shopName + "\" — fee_name gặp trong sao kê:",
      JSON.stringify(result.feeNames)
    );
  }

  // Ghi số quyết toán vào từng đơn theo (channelId, orderCode). Sao kê của đơn
  // là TỔNG mọi dòng ở mọi ngày (quy tắc ở ../settlement-merge.ts): lượt quét
  // hẹp thấy dòng mới mà đơn còn dòng ở ngày nằm ngoài cửa sổ thì đọc trọn giao
  // dịch của đơn (trade_order_id) rồi mới ghi; không có gì mới thì không ghi.
  let merged = 0;
  let incomplete = 0;
  for (const [orderNo, windowAcc] of byOrder) {
    const order = await prisma.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode: orderNo } },
      select: { id: true, createdAt: true, lazadaSettlement: { select: { lineDayKeys: true } } },
    });
    if (!order) {
      result.ordersNotFound++;
      continue;
    }

    const stored = order.lazadaSettlement;
    // Sao kê ghi trước 02/10/2026 chưa có danh sách ngày → không biết nó gồm
    // những dòng nào → đọc trọn theo đơn một lần rồi ghi lại kèm danh sách.
    const legacy = stored != null && stored.lineDayKeys.length === 0;
    const action = legacy
      ? "merge"
      : planSettlementWrite(stored?.lineDayKeys ?? [], lazadaLineDayKeys(windowAcc.days), lazadaDayOfKey).action;
    if (action === "skip") continue;

    let acc = windowAcc;
    if (action === "merge") {
      let full: LazadaDetailAcc | null = null;
      try {
        full = await fetchLazadaOrderLines(accessToken, orderNo, order.createdAt, now);
      } catch (err) {
        console.warn(`[Lazada Settle] Không đọc trọn được giao dịch đơn ${orderNo}:`, (err as Error).message);
      }
      // Đọc trọn phải thấy ít nhất các dòng cửa sổ vừa thấy; thiếu thì KHÔNG ghi
      // nửa chừng (giữ sao kê đang lưu), lượt sau thử lại.
      if (!full || full.lines < windowAcc.lines) {
        incomplete++;
        console.warn(
          `[Lazada Settle] Gian "${channel.shopName}": đơn ${orderNo} có dòng mới nhưng chưa đọc trọn được giao dịch của đơn — giữ sao kê đang lưu`
        );
        continue;
      }
      acc = full;
      merged++;
    }

    const settledAt = acc.lastDate ?? new Date();

    // (1) Bảng chi tiết — số CÓ DẤU NGUYÊN BẢN từ sao kê, ghi đè trọn bộ.
    // RIÊNG 4 cột ship nguồn Order API (cước gốc/khách trả/giảm giá): sao kê
    // chỉ được ghi đè khi CÓ dòng ship thật (COD, hoàn...), không thì giữ số
    // luồng đồng bộ đơn đã điền — hai luồng không giẫm cột của nhau.
    const shipFromStatement = {
      ...(acc.shipFee !== 0 ? { shipFee: acc.shipFee } : {}),
      ...(acc.shipFeeCustomer !== 0 ? { shipFeeCustomer: acc.shipFeeCustomer } : {}),
      ...(acc.shipDiscountPlatform !== 0
        ? { shipDiscountPlatform: acc.shipDiscountPlatform }
        : {}),
      ...(acc.shipDiscountSeller !== 0
        ? { shipDiscountSeller: acc.shipDiscountSeller }
        : {}),
    };
    const detail = {
      itemRevenue: acc.itemRevenue,
      shipFeeReturn: acc.shipFeeReturn,
      shipFeeAdjustment: acc.shipFeeAdjustment,
      feeFixed: acc.feeFixed,
      feeOrderProcessing: acc.feeOrderProcessing,
      feePayment: acc.feePayment,
      feeCommission: acc.feeCommission,
      feeShipSeller: acc.feeShipSeller,
      shipSubsidySeller: acc.shipSubsidySeller,
      feeFreeshipMax: acc.feeFreeshipMax,
      feeCashbackMax: acc.feeCashbackMax,
      feeSponsoredDiscovery: acc.feeSponsoredDiscovery,
      feeLazadaBonus: acc.feeLazadaBonus,
      bonusLzdCofund: acc.bonusLzdCofund,
      feeBuyerReview: acc.feeBuyerReview,
      feeLazpick: acc.feeLazpick,
      feeCampaign: acc.feeCampaign,
      feeAffiliate: acc.feeAffiliate,
      feeInfrastructure: acc.feeInfrastructure,
      feeOther: acc.feeOther,
      subsidyOther: acc.subsidyOther,
      sellerVoucher: acc.sellerVoucher,
      vatFee: acc.vatFee,
      incomeTaxFee: acc.incomeTaxFee,
      actualPayout: acc.total,
      settledAt,
      lineDayKeys: lazadaLineDayKeys(acc.days),
    };
    await prisma.lazadaOrderSettlement.upsert({
      where: { orderId: order.id },
      select: { orderId: true },
      create: { orderId: order.id, ...detail, ...shipFromStatement },
      update: { ...detail, ...shipFromStatement },
    });

    // (2) Cột GĐ2 gộp của Order — công thức dùng chung (orderPlatformFee,
    // Báo cáo dòng tiền) đọc từ đây. Đổi số CÓ DẤU → cột LƯU DƯƠNG:
    //   · Vận chuyển: gom mọi dòng ship ÂM (sàn trừ) vs DƯƠNG (khách trả/bù);
    //     chênh lệch âm ròng vào shippingFeeDiff, dư dương vào trợ giá.
    //   · serviceFee = mọi phí nền tảng ngoài hoa hồng/thanh toán/affiliate/
    //     khuyến mãi (Freeship Max, Cashback, Bonus, hạ tầng, phí lạ...).
    const shipNeg =
      Math.min(acc.shipFee, 0) + Math.min(acc.feeShipSeller, 0) +
      Math.min(acc.shipFeeReturn, 0) + Math.min(acc.shipFeeAdjustment, 0) +
      Math.min(acc.shipDiscountSeller, 0);
    const shipPos =
      Math.max(acc.shipFee, 0) + Math.max(acc.shipFeeCustomer, 0) +
      Math.max(acc.shipDiscountPlatform, 0) + Math.max(acc.shipSubsidySeller, 0) +
      Math.max(acc.shipFeeAdjustment, 0);
    // LZD đồng tài trợ: phần DƯƠNG là trợ giá (vào platformSubsidy bên dưới),
    // phần ÂM (sàn thu hồi) là phí — gom vào đây kẻo rơi khỏi mọi bucket gộp.
    const otherPlatformFees = -(
      acc.feeInfrastructure + acc.feeFreeshipMax + acc.feeCashbackMax +
      acc.feeSponsoredDiscovery + acc.feeLazadaBonus + acc.feeBuyerReview +
      acc.feeLazpick + acc.feeCampaign + acc.feeOther +
      Math.min(acc.bonusLzdCofund, 0)
    );

    await prisma.order.update({
      where: { id: order.id },
      select: { id: true },
      data: {
        isSettled: true,
        settledAt,
        fixedFee: -(acc.feeFixed + acc.feeCommission),
        paymentFee: -(acc.feePayment + acc.feeOrderProcessing),
        serviceFee: otherPlatformFees,
        affiliateFee: -acc.feeAffiliate,
        // Voucher người bán ("Giảm giá từ Cửa hàng"/LazCoins) KHÔNG ghi vào
        // cột gộp: orderPlatformFee cộng sellerVoucher như một khoản phí, mà
        // totalAmount Lazada là giá GỐC chưa trừ giảm giá (đối chiếu đơn thật
        // 527296226771786: totalAmount 248.000 = Item Price Credit sao kê) —
        // ghi vào đây sẽ lệch các trang dùng totalAmount − orderPlatformFee.
        // Số thật nằm ở LazadaOrderSettlement.sellerVoucher; computePnlRow
        // (routes/finance.ts) tự bóc lên dòng "Voucher trợ giá của shop".
        sellerVoucher: 0,
        shippingFeeActual: -shipNeg,
        shippingFeeQuoted: shipPos,
        shippingFeeDiff: Math.max(-shipNeg - shipPos, 0),
        platformSubsidy:
          acc.subsidyOther + Math.max(acc.bonusLzdCofund, 0) +
          Math.max(shipPos + shipNeg, 0),
        taxWithheld: Math.max(-(acc.vatFee + acc.incomeTaxFee), 0),
        actualPayout: acc.total,
      },
    });
    result.ordersUpdated++;
  }
  if (merged > 0 || incomplete > 0) {
    console.log(
      `[Lazada Settle] Gian "${channel.shopName}": ${merged} đơn cộng thêm dòng ở ngày ngoài cửa sổ` +
        `${incomplete > 0 ? `, ${incomplete} đơn CHƯA đọc trọn được` : ""}`
    );
  }

  return result;
}
