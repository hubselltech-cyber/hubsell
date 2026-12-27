// ============================================================
// SHOPEE — TẦNG NGHIỆP VỤ (có truy cập DB)
//
// client.ts là các hàm API THUẦN. File này ghép chúng với Prisma:
//   1) signOauthState/verifyOauthState — mang ownerId xuyên qua Shopee an toàn.
//   2) getValidShopeeAccessToken()     — tự refresh access_token khi sắp hết hạn.
//   3) handleShopeeCallback()          — đổi code → token → lưu/ cập nhật Channel.
// ============================================================

import { costAtSaleForLine } from "../../lib/cost-price";
import { buyerNoteChange, orderNoteCreateFields, sellerNoteChange } from "../../lib/order-note";
import { preOrderChanges, shopeePreOrderFields } from "../../lib/pre-order";
import { codPaymentChanges, shopeeCodPaymentFields } from "../../lib/cod-payment";
import jwt from "jsonwebtoken";
import { DISCONNECT_REASON } from "../channel-disconnect";
import type { Channel, Prisma } from "@prisma/client";
import { ChannelName, ReturnSolution, ReturnStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { correctedDeliveredAt, deliveredAtFromPlatform } from "../../lib/delivered-at";
import { withDbLock } from "../../lib/db-lock";
import { AUTH_REJECT_RESET, isShopeeAccessExpiredError, recordRefreshFailure } from "../auth-loss";
import { CHANNEL_LABEL, PLATFORM_FEE_RATE } from "../../marketplace/mockMarketplace";
import { assertChannelSlot } from "../../services/plan-enforcement";
import { backfillOrderItemImagesTx } from "../order-item-images";
import {
  decimalDiffers,
  fetchExistingOrdersByCode,
  hasPlannedChanges,
  needsItemImageBackfill,
  syncWriteAlways,
  type OrderUpsertOutcome,
} from "../order-sync-write";
import { carrierFromName, carrierToWrite } from "../../services/shipping";
import {
  deductStockTx,
  hasLeftWarehouse,
  holdStockTx,
  releaseStockHoldTx,
  restoreStockTx,
  shipStockTx,
  type StockOutcome,
} from "../order-stock";
import { stageStockPush, type StockPushTicket } from "../inventory-push";
import { lineKey, resolveOrderLineRows, shopeeLineExternalId } from "../order-line-keys";
import { shopeeFlashSaleLines } from "./order-promo";
import type { StockSyncRequest } from "./inventory-sync";
import type { SyncCompleteness } from "../sync-contract";
import { noteNewOrder } from "../../services/new-order-notify";
import { CLEAR_CANCEL_REQUEST, notifyCancelRequest, notifyOrderCancelledAfterPrepare } from "../cancel-request";
import { touchesAutoArrange } from "../../lib/auto-arrange";
import { pokeAutoArrangeForOrder } from "../../services/auto-arrange-poke";
import { cancelledAfterShipReturnFields, platformTimeOr } from "../cancelled-after-ship";
import {
  getAccessToken,
  getOrderDetail,
  getOrderList,
  getShopInfo,
  shopAuthExpireAt,
  getTrackingNumber,
  refreshAccessToken,
  shopeeChannelSku,
  type ShopeeOrderDetail,
} from "./client";

// Refresh khi access_token còn <5 phút là hết hạn (chừa biên cho call nối tiếp).
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
// Refresh_token của Shopee sống 30 ngày — hết thì buộc uỷ quyền lại.
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const STATE_SECRET = process.env.JWT_SECRET ?? "hubsell_dev_jwt_secret_change_me";

// FE của CHÍNH môi trường này. Nhét vào state lúc sinh URL uỷ quyền để callback
// (chạy trên Render khi redirect đăng ký là domain Render) biết luồng khởi phát
// từ đâu — cùng cơ chế "trạm trung chuyển" với Lazada.
const STATE_FRONTEND_URL = process.env.APP_FRONTEND_URL ?? "http://localhost:3000";

// ---------- State chống CSRF + mang ownerId ----------
//
// Callback Shopee là endpoint CÔNG KHAI (không JWT) nên không tự biết đang kết nối
// cho chủ shop nào. Ta ký ownerId vào `state` (JWT ngắn hạn) lúc sinh URL uỷ quyền,
// Shopee trả lại nguyên vẹn ở callback để khôi phục ownerId — vừa định danh vừa
// chống giả mạo.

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
      purpose: "shopee_oauth",
      fe: STATE_FRONTEND_URL,
      ...(client ? { client } : {}),
      // Gian đích khi bấm "Kết nối lại" từ MỘT dòng shop cụ thể — callback đối
      // chiếu shop_id Shopee trả về với gian này, tránh upsert nhầm gian khác.
      ...(targetChannelId ? { target: targetChannelId } : {}),
    },
    STATE_SECRET,
    { expiresIn: "10m" }
  );
}

export function verifyOauthState(token: string): OauthStatePayload | null {
  try {
    const payload = jwt.verify(token, STATE_SECRET) as jwt.JwtPayload;
    if (payload.purpose !== "shopee_oauth" || !payload.ownerId) return null;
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
    if (!payload || payload.purpose !== "shopee_oauth") return null;
    const fe = typeof payload.fe === "string" ? payload.fe : "";
    return /^https?:\/\/localhost(:\d+)?$/.test(fe) ? fe : null;
  } catch {
    return null;
  }
}

// ---------- Tự refresh access_token ----------

export interface ShopeeAccessContext {
  accessToken: string;
  shopId: string;
}

/**
 * MUTEX REFRESH THEO TỪNG SHOP. refresh_token của Shopee bị ROTATE mỗi lần
 * refresh (dùng một lần) — hai luồng (webhook + cron sync) cùng refresh một shop
 * thì luồng đến sau cầm refresh_token đã chết → invalid_refresh_token, chủ shop
 * phải uỷ quyền lại. Map giữ promise refresh đang chạy của từng channel: luồng
 * đến sau chờ chung kết quả thay vì bắn thêm request.
 *
 * 12/09/2026 — HAI TẦNG KHÓA: Map trong RAM chỉ gom luồng CÙNG tiến trình
 * (rẻ, không tốn kết nối DB); thân refresh chạy thêm dưới khóa advisory
 * Postgres theo gian (lib/db-lock.ts) để nhiều tiến trình (web + worker, 2
 * worker) không đua rotate refresh_token của cùng một gian.
 */
const refreshInFlight = new Map<string, Promise<ShopeeAccessContext>>();

/**
 * Trả access_token còn hạn cho một gian Shopee, TỰ refresh nếu sắp/đã hết hạn rồi
 * lưu token mới xuống DB. Gọi NGAY TRƯỚC mọi lượt gọi API nghiệp vụ Shopee.
 * An toàn khi gọi đồng thời cho cùng một shop (xem refreshInFlight).
 *
 * `minTtlMs` — ngưỡng "còn sống đủ lâu": mặc định 5 phút cho luồng gọi API;
 * cron token-refresh truyền ngưỡng dài hơn để chủ động làm mới sớm.
 */
export async function getValidShopeeAccessToken(
  channel: Channel,
  minTtlMs: number = REFRESH_BUFFER_MS
): Promise<ShopeeAccessContext> {
  if (channel.channelName !== ChannelName.SHOPEE) {
    throw new Error("Gian hàng này không phải Shopee");
  }
  if (!channel.apiToken || !channel.refreshToken || !channel.externalShopId) {
    throw new Error("Gian hàng chưa uỷ quyền Shopee (thiếu token/shop_id)");
  }

  const accessExp = channel.accessTokenExpireAt?.getTime() ?? 0;
  if (accessExp - Date.now() > minTtlMs) {
    return { accessToken: channel.apiToken, shopId: channel.externalShopId };
  }

  const inFlight = refreshInFlight.get(channel.id);
  if (inFlight) return inFlight;

  const job = refreshShopeeTokenLocked(channel.id, minTtlMs)
    .catch(async (err) => {
      // Ghi dấu hạ NGOÀI giao dịch của khóa: ném trong giao dịch là rollback mất dấu
      // (cùng lý do với markDisconnected ở hubsell-ads/token.ts).
      await recordRefreshFailure(
        { kind: "channel", id: channel.id, refreshToken: channel.refreshToken, label: `Shopee "${channel.shopName}" (shop ${channel.externalShopId})` },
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

/**
 * Sàn từ chối làm mới token (shop_access_expired 03/10/2026, shop_no_linked 26/10/2026, mã
 * khác…): luật chung ở integrations/auth-loss.ts — mã chắc chắn hạ ngay, mã khác đếm 3 lần
 * trải 30′ với cùng refresh_token rồi hạ; ghi có điều kiện nên chủ shop vừa ủy quyền lại
 * (token mới) không bị hạ oan. Tên cũ giữ cho nơi đang import.
 */
export { isShopeeAccessExpiredError };

/**
 * Thân refresh chạy TRONG khóa. Đọc lại channel từ DB trước khi gọi Shopee
 * (double-check): luồng khác có thể vừa refresh xong trong lúc mình chờ khóa —
 * token trong DB đã mới thì dùng luôn, không đốt thêm một lượt rotate.
 */
async function refreshShopeeTokenLocked(
  channelId: string,
  minTtlMs: number
): Promise<ShopeeAccessContext> {
  // Khóa advisory theo gian: tiến trình khác đang refresh cùng gian thì đứng
  // chờ ở đây; vào được rồi đọc lại bằng `tx` — token có thể đã mới.
  return withDbLock(`shopee-token:${channelId}`, async (tx) => {
    const channel = await tx.channel.findUnique({ where: { id: channelId } });
    if (!channel?.apiToken || !channel.refreshToken || !channel.externalShopId) {
      throw new Error("Gian hàng chưa uỷ quyền Shopee (thiếu token/shop_id)");
    }

    const now = Date.now();
    const accessExp = channel.accessTokenExpireAt?.getTime() ?? 0;
    if (accessExp - now > minTtlMs) {
      return { accessToken: channel.apiToken, shopId: channel.externalShopId };
    }

    const refreshExp = channel.refreshTokenExpireAt?.getTime() ?? 0;
    if (refreshExp && refreshExp < now) {
      throw new Error("Phiên uỷ quyền Shopee đã hết hạn (refresh_token). Vui lòng kết nối lại.");
    }

    const t = await refreshAccessToken(channel.refreshToken, channel.externalShopId);
    if (!t.access_token || !t.refresh_token) {
      throw new Error("Shopee không trả token khi refresh");
    }
    await tx.channel.update({
      where: { id: channel.id },
      data: {
        apiToken: t.access_token,
        refreshToken: t.refresh_token,
        // Number(): expire_in là GIÂY, phòng API trả chuỗi — cộng thẳng chuỗi vào
        // timestamp sẽ ra Invalid Date và Prisma từ chối ghi cột DateTime.
        accessTokenExpireAt: new Date(now + Number(t.expire_in ?? 0) * 1000),
        ...AUTH_REJECT_RESET, // sàn đã chấp nhận token → xóa dấu từ chối (luật mất ủy quyền chung)
        refreshTokenExpireAt: new Date(now + REFRESH_TOKEN_TTL_MS),
      },
    });
    return { accessToken: t.access_token, shopId: channel.externalShopId };
  });
}

// ---------- Xử lý callback: đổi token + lưu Channel ----------

export interface ShopeeConnectResult {
  id: string;
  channelName: ChannelName;
  shopName: string;
  externalShopId: string | null;
  status: string;
  /** true = gian vừa được TẠO ở lượt này; false = gian đã có, chỉ cập nhật token. */
  isNew: boolean;
}

/**
 * Đổi `code`+`shop_id` (Shopee trả ở callback) lấy token, lấy tên gian rồi
 * UPSERT Channel cho chủ shop `ownerId` theo khóa unique (userId, channelName,
 * externalShopId) — atomic ở tầng DB: bấm "Liên kết" lại bao nhiêu lần (kể cả
 * hai callback về cùng lúc) cũng chỉ có đúng MỘT bản ghi cho mỗi shop.
 */
export async function handleShopeeCallback(
  ownerId: string,
  code: string,
  shopId: string,
  targetChannelId?: string
): Promise<ShopeeConnectResult> {
  // KẾT NỐI LẠI một gian cụ thể: shop_id Shopee trả ngay ở callback nên đối
  // chiếu TRƯỚC khi đổi code (code chỉ dùng được một lần — đừng đốt vô ích).
  // Trình duyệt có thể đang đăng nhập sẵn TÀI KHOẢN SHOPEE KHÁC; không đối
  // chiếu sẽ upsert token nhầm sang gian của tài khoản đó.
  if (targetChannelId) {
    const target = await prisma.channel.findFirst({
      where: { id: targetChannelId, userId: ownerId, channelName: ChannelName.SHOPEE },
      select: { shopName: true, externalShopId: true },
    });
    if (!target) {
      throw new Error("Không tìm thấy gian hàng cần kết nối lại (có thể đã bị xoá)");
    }
    if (target.externalShopId && target.externalShopId !== shopId) {
      throw new Error(
        `Tài khoản Shopee vừa uỷ quyền (shop ID: ${shopId}) không trùng khớp với gian ` +
          `cần kết nối lại "${target.shopName}" (shop ID: ${target.externalShopId}). ` +
          "Hãy đăng xuất Shopee trên trình duyệt, đăng nhập đúng tài khoản của gian này " +
          "rồi bấm Kết nối lại."
      );
    }
  }

  const token = await getAccessToken(code, shopId);
  if (!token.access_token || !token.refresh_token) {
    throw new Error("Shopee không trả access_token/refresh_token");
  }

  // Lấy tên gian để hiển thị — lỗi ở bước này không được làm hỏng cả kết nối.
  let externalShopName: string | null = null;
  // Ngày hết hạn ủy quyền đi cùng câu trả lời đó; không lấy được thì để trống, lượt hỏi
  // hằng ngày (auth-expiry.ts) lấy sau.
  let authExpireAt: Date | null = null;
  let authExpireCheckedAt: Date | null = null;
  try {
    const info = await getShopInfo(token.access_token, shopId);
    externalShopName = info.shop_name?.trim() || null;
    authExpireAt = shopAuthExpireAt(info);
    authExpireCheckedAt = new Date();
  } catch {
    externalShopName = null;
  }

  const now = Date.now();
  const tokenData = {
    apiToken: token.access_token,
    refreshToken: token.refresh_token,
    // Number(): expire_in là GIÂY, phòng API trả chuỗi (xem ghi chú ở refresh).
    accessTokenExpireAt: new Date(now + Number(token.expire_in ?? 0) * 1000),
    refreshTokenExpireAt: new Date(now + REFRESH_TOKEN_TTL_MS),
    authorizedAt: new Date(now), // mốc ủy quyền (callback), refresh không ghi
    externalShopName,
    authExpireAt,
    authExpireCheckedAt,
    status: "ACTIVE",
    disconnectedAt: null, // nối lại → tắt đồng hồ ẩn khỏi bảng dòng tiền
    disconnectReason: null,
    ...AUTH_REJECT_RESET, // ủy quyền lại → xóa dấu sàn từ chối + lý do mất quyền
  };

  // Tên gian mặc định = tên phía Shopee, tránh trùng tên gian đã có trong cùng
  // sàn (unique [userId, channelName, shopName]). Chỉ dùng khi TẠO MỚI — kết nối
  // lại giữ nguyên shopName chủ shop đã tự đặt.
  let shopName = externalShopName || `${CHANNEL_LABEL[ChannelName.SHOPEE]} ${shopId}`;
  const clash = await prisma.channel.findFirst({
    where: {
      userId: ownerId,
      channelName: ChannelName.SHOPEE,
      shopName,
      NOT: { externalShopId: shopId },
    },
    select: { id: true },
  });
  if (clash) shopName = `${shopName} (${shopId.slice(-4)})`;

  // Trần gian hàng của gói (GĐ2): upsert gộp create/update trong một call nên
  // phải hỏi TRƯỚC — chỉ gian CHƯA TỒN TẠI (kết nối mới) mới tính vào trần,
  // kết nối lại gian cũ luôn được qua. PlanLimitError nổi lên caller: route
  // /shopee/connect trả 409, callback công khai redirect kèm message.
  const existedBefore = await prisma.channel.findUnique({
    where: {
      userId_channelName_externalShopId: {
        userId: ownerId,
        channelName: ChannelName.SHOPEE,
        externalShopId: shopId,
      },
    },
    select: { id: true },
  });
  if (!existedBefore) await assertChannelSlot(ownerId);

  const saved = await prisma.channel.upsert({
    where: {
      userId_channelName_externalShopId: {
        userId: ownerId,
        channelName: ChannelName.SHOPEE,
        externalShopId: shopId,
      },
    },
    update: tokenData,
    create: {
      userId: ownerId,
      channelName: ChannelName.SHOPEE,
      shopName,
      externalShopId: shopId,
      feeRate: PLATFORM_FEE_RATE[ChannelName.SHOPEE],
      historyBackfillPending: true, // gian mới: worker kéo trọn 90 ngày (services/sync-schedule.ts)
      nextProductSyncAt: new Date(), // gian mới: worker kéo danh mục SP ngay (workers/product-catalog-sync.ts)
      ...tokenData,
    },
  });
  return toResult(saved, !existedBefore);
}

function toResult(c: Channel, isNew: boolean): ShopeeConnectResult {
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
// ĐỒNG BỘ ĐƠN HÀNG SHOPEE — kéo đơn thật → upsert vào DB
//
// Cấu trúc mirror TikTok: phân trang, upsert idempotent theo (channelId, orderCode),
// snapshot giá vốn qua mapping SKU. CỐ Ý KHÔNG trừ tồn kho (đồng bộ lô chạy lặp) —
// việc trừ kho là của luồng webhook "đơn mới" riêng.
// ============================================================

const ORDER_LIST_PAGE_SIZE = 100;
const ORDER_DETAIL_BATCH = 50; // Shopee cho tối đa 50 order_sn/lần lấy chi tiết
const WINDOW_SEC = 15 * 24 * 60 * 60; // Shopee giới hạn ≤15 ngày mỗi lần get_order_list
// Chốt chặn phân trang vô tận. Trục update_time (mốc nước của worker): trần số trang
// của CẢ lượt, chạm là `truncated`, lượt sau vét tiếp theo mốc. Trục create_time
// (nạp lịch sử / "Đồng bộ đơn" tay): KHÔNG phải trần khối lượng — chỉ là số trang
// LIÊN TIẾP không có đơn mới nào thì coi là sàn lặp (readShopeeOrderRange, 21/12/2026).
const MAX_PAGES = 100;

/**
 * Ánh xạ trạng thái đơn Shopee → vòng đời của Hubsell.
 *
 * RETRY_SHIP (17/09): shop ĐÃ sắp xếp vận chuyển, sàn đã cấp mã vận đơn nhưng
 * lượt lấy hàng hỏng (SPX Instant chưa tìm được tài xế, bưu tá lỡ hẹn) nên sàn
 * xếp lại lượt lấy. Seller Center vẫn để đơn ở "Đã xử lý" — trước đây rơi vào
 * default thành Chờ xử lý, chủ shop tưởng Hubsell sót đồng bộ.
 */
export function mapShopeeStatus(status?: string): ShippingStatus {
  switch (status) {
    case "UNPAID":
    case "READY_TO_SHIP":
    case "INVOICE_PENDING":
      return ShippingStatus.PENDING;
    case "PROCESSED":
    case "RETRY_SHIP":
      return ShippingStatus.PROCESSED;
    case "SHIPPED":
    case "TO_CONFIRM_RECEIVE":
      return ShippingStatus.SHIPPING;
    case "COMPLETED":
    case "TO_RETURN":
      return ShippingStatus.DELIVERED;
    case "CANCELLED":
      return ShippingStatus.CANCELLED;
    // IN_CANCEL = khách XIN hủy, sàn đang chờ shop chấp nhận/từ chối (docs
    // handle_buyer_cancellation, 23/10/2026). Trước đây ánh xạ thẳng Đã hủy →
    // shop tưởng đơn đã hủy trong khi sàn chờ mình. Nay là cờ riêng
    // (cancelRequestedAt); trạng thái vận chuyển GIỮ NGUYÊN bản đang lưu
    // (planShopeeOrderUpdate không ghi cột này khi IN_CANCEL) — đơn chưa từng
    // thấy thì coi là Chờ xử lý (chưa biết đã chuẩn bị hàng chưa).
    case "IN_CANCEL":
    default:
      return ShippingStatus.PENDING;
  }
}

/** Đơn Shopee đang có yêu cầu hủy của người mua chờ shop quyết. */
export function isShopeeCancelRequested(status?: string): boolean {
  return status === "IN_CANCEL";
}

/**
 * Hạn shop trả lời yêu cầu hủy Shopee: ~2 ngày rồi sàn tự hủy — nguồn blog
 * người bán (chưa thấy trong docs Open Platform), chỉ để hiện "còn N giờ".
 */
export const SHOPEE_CANCEL_DECISION_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/** Cột cờ "khách xin hủy" rút từ chi tiết đơn Shopee (thuần). */
export function shopeeCancelRequestFields(order: ShopeeOrderDetail, now: Date) {
  const reason = (order.buyer_cancel_reason || order.cancel_reason || "").trim() || null;
  return {
    cancelRequestedAt: now,
    cancelRequestReason: reason,
    cancelRequestRef: null as string | null,
    cancelRequestDueAt: new Date(now.getTime() + SHOPEE_CANCEL_DECISION_WINDOW_MS),
  };
}


/**
 * Đơn Shopee đang HOÀN/TRẢ → cờ trên trục returnStatus (độc lập shippingStatus).
 * TO_RETURN = người mua yêu cầu trả hàng/hoàn tiền. Nhờ cờ này, báo cáo Tổng quan
 * tách đơn hoàn ra khỏi "Thành công" và khỏi doanh thu. CHỈ nhận diện, KHÔNG tự
 * cộng kho — việc cộng kho khi hàng về là của luồng nhận hàng hoàn ở kho.
 */
function shopeeReturnStatus(status?: string): ReturnStatus | null {
  return status === "TO_RETURN" ? ReturnStatus.AWAITING : null;
}

/**
 * Gộp item_list theo PHÂN LOẠI LÁ (item_id + model_id), cộng dồn số lượng.
 * Trước 15/10/2026 gộp theo SKU người bán → hai size cùng mã thành một dòng;
 * nay giữ externalId để tra đúng dòng ChannelProduct (order-line-keys.ts).
 */
export function aggregateShopeeItems(order: ShopeeOrderDetail) {
  const agg = new Map<
    string,
    {
      channelSku: string;
      externalId: string | null;
      productName: string;
      /** model_name nguyên văn — null = sản phẩm không có phân loại (19/11/2026, lib/order-line-display). */
      variantName: string | null;
      price: number;
      /** Giá niêm yết (model_original_price) — null khi sàn không trả. */
      originalPrice: number | null;
      quantity: number;
      imageUrl: string | null;
    }
  >();
  for (const it of order.item_list ?? []) {
    // Cùng hàm sinh khoá với đồng bộ sản phẩm → đơn luôn khớp đúng ChannelProduct
    // kể cả dòng cũ chưa có externalId (người bán để trống SKU → khóa tổng hợp).
    const sku = shopeeChannelSku({
      itemId: it.item_id,
      modelId: it.model_id,
      itemSku: it.item_sku,
      modelSku: it.model_sku,
      modelName: it.model_name,
    });
    const externalId = shopeeLineExternalId(it.item_id, it.model_id);
    const key = lineKey({ channelSku: sku, externalId });
    const qty = it.model_quantity_purchased ?? 1;
    const price = Number(it.model_discounted_price ?? it.model_original_price ?? 0) || 0;
    const originalPrice = it.model_original_price != null ? Number(it.model_original_price) || 0 : null;
    const name = [it.item_name, it.model_name].filter(Boolean).join(" - ") || sku;
    const imageUrl = it.image_info?.image_url?.trim() || null;
    const ex = agg.get(key);
    if (ex) {
      ex.quantity += qty;
      if (!ex.imageUrl && imageUrl) ex.imageUrl = imageUrl;
    } else
      agg.set(key, {
        channelSku: sku,
        externalId,
        productName: name,
        variantName: it.model_name?.trim() || null,
        price,
        originalPrice,
        quantity: qty,
        imageUrl,
      });
  }
  return [...agg.values()];
}


export interface SyncShopeeOrdersOptions {
  /** Lấy đơn tạo trong bao nhiêu ngày gần nhất. Mặc định 90 (chia cửa sổ 15 ngày). */
  daysBack?: number;
  /**
   * Cửa sổ TƯỜNG MINH theo trục update_time (giây Unix, hai đầu đóng) — mốc nước
   * của worker (lát 3.2). Có mặt thì thắng `daysBack` và ép `timeRangeField=update_time`.
   */
  updateTimeFrom?: number;
  updateTimeTo?: number;
  maxPages?: number;
  /**
   * Trục thời gian lọc đơn. Worker nền dùng "update_time": đơn CŨ (tạo cả tháng
   * trước) vừa đổi trạng thái — đặc biệt sàn báo HOÀN — vẫn lọt cửa sổ quét hẹp.
   * Mặc định "create_time" (đồng bộ tay/backfill theo ngày tạo như cũ).
   */
  timeRangeField?: "create_time" | "update_time";
  /**
   * NẠP LỊCH SỬ theo mốc (lát 3.10, services/history-cursor.ts): MỘT cửa sổ
   * create_time tường minh [createTimeFrom, createTimeTo] (giây Unix, không quá 15
   * ngày) đọc với `pageBudget` trang danh sách. Có mặt thì thắng `daysBack`.
   * Hết ngân sách mà sàn còn trang → `truncated`. get_order_list không trả thời
   * điểm tạo đơn và tài liệu không ghi thứ tự, nên Shopee KHÔNG báo
   * `createCoveredFromSec`: lượt chưa hết cửa sổ thì mốc đứng yên, cửa sổ hẹp lại.
   */
  createTimeFrom?: number;
  createTimeTo?: number;
  pageBudget?: number;
}

export interface SyncShopeeOrdersResult extends SyncCompleteness {
  fetched: number;
  created: number;
  /** Đơn đã có mà sàn báo KHÁC giá trị đang lưu → có UPDATE. */
  updated: number;
  /** Đơn đã có, sàn trả lại đúng giá trị đang lưu → không mở giao dịch (12/10/2026). */
  unchanged: number;
  /**
   * Mã đơn vừa tạo hoặc vừa đổi shippingStatus / returnStatus trong lượt này —
   * tầng ước tính phí escrow hỏi lại đúng các đơn này (lát B, 12/10/2026).
   * CHỈ gom ở trục update_time. Trục create_time (nạp lịch sử, "Đồng bộ đơn" tay)
   * để rỗng: lượt nạp lịch sử vét phí ước tính kiểu "all" nên không dùng danh sách
   * này, mà từ 21/12/2026 lượt ấy đọc trọn 90 ngày — gom thì mảng lớn theo cả gian.
   */
  changedOrderCodes: string[];
  itemsCreated: number;
  pages: number;
  /** true = dừng vì chạm chốt chặn số trang, còn đơn CHƯA đọc (phần cũ nhất của kỳ). */
  truncated: boolean;
}

/** Một trang get_order_list đã rút gọn cho bộ đọc. */
export interface ShopeeOrderListPage {
  sns: string[];
  more: boolean;
  nextCursor?: string;
}

/** Vì sao một cửa sổ trục create_time dừng non (ghi vào nhật ký, không phải số liệu). */
export type ShopeeReadStop = "không có con trỏ trang kế" | "con trỏ lặp" | "nhiều trang liền không có đơn mới";

/**
 * Đọc danh sách mã đơn Shopee trong [startFrom, endSec], cắt cửa sổ ≤ 15 ngày, đi
 * lùi từ mốc trên.
 *
 * 21/12/2026 — bản cũ dùng MỘT trần `maxPages` (100 trang × 100 đơn) cho CẢ lượt:
 * gian trên khoảng 111 đơn / ngày nạp lịch sử 90 ngày thì chạm trần giữa chừng,
 * các cửa sổ cũ hơn không được đụng tới, cờ nạp lịch sử vẫn hạ → mất đơn lặng lẽ
 * (cùng kiểu lỗi TikTok, docs/DONG-BO-GIAI-DOAN-3.md mục 9). Gốc sai: lấy trần
 * KHỐI LƯỢNG làm chốt chặn VÒNG LẶP.
 *
 * `readToEnd` (trục create_time): đi theo con trỏ tới khi sàn báo hết trang, cửa sổ
 * nào cũng đọc. Không có trần tổng. Chốt chặn chỉ bắt dấu hiệu KHÔNG TIẾN:
 *   · sàn báo còn trang mà không đưa con trỏ;
 *   · con trỏ trang kế trùng một con trỏ đã dùng trong cửa sổ;
 *   · `maxPages` trang LIÊN TIẾP không có mã đơn nào mới (trang rỗng / toàn mã đã đọc).
 * Gặp một trong ba → cửa sổ ấy `truncated`, các cửa sổ cũ hơn VẪN đọc tiếp.
 * Không dựa vào thứ tự sàn trả (tài liệu get_order_list không ghi thứ tự; đo
 * 18/10 "đọc hết trang là đủ", docs/CUNG-HOA-LOP-GOI-SAN.md H2). Mã đã thấy trong
 * cửa sổ không đưa lại cho `onPage` (khỏi tốn lượt lấy chi tiết lần hai).
 *
 * `pageBudget` (lát 3.10, chỉ cùng `readToEnd`): trần tổng số trang của lượt đọc.
 * Hết ngân sách mà sàn còn trang → dừng hẳn (không sang cửa sổ cũ hơn), `truncated`,
 * KHÔNG gọi `onStop` (đây là dừng theo kế hoạch, không phải dấu hiệu kẹt).
 *
 * Không `readToEnd` (trục update_time, mốc nước): GIỮ NGUYÊN hành vi cũ — trần
 * `maxPages` cho cả lượt, chạm là dừng + `truncated`.
 * Không DB — `fetchPage` / `onPage` do nơi gọi đưa vào, test bằng sàn giả
 * (integrations/__tests__/shopee-order-read.test.ts).
 */
export async function readShopeeOrderRange(p: {
  startFrom: number;
  endSec: number;
  maxPages: number;
  readToEnd: boolean;
  /** Trần tổng số trang của lượt đọc trục create_time (vắng = đọc tới hết). */
  pageBudget?: number;
  fetchPage: (win: { from: number; to: number }, cursor: string | undefined) => Promise<ShopeeOrderListPage>;
  onPage: (sns: string[]) => Promise<void>;
  /** Gọi khi một cửa sổ trục create_time dừng non — nơi gọi ghi nhật ký. */
  onStop?: (win: { from: number; to: number }, why: ShopeeReadStop, windowPages: number) => void;
}): Promise<{ pages: number; truncated: boolean }> {
  const budget = p.pageBudget === undefined ? undefined : Math.max(1, Math.trunc(p.pageBudget));
  let pages = 0;
  let truncated = false;
  for (let winTo = p.endSec; winTo > p.startFrom; winTo -= WINDOW_SEC) {
    const win = { from: Math.max(winTo - WINDOW_SEC, p.startFrom), to: winTo };
    let cursor: string | undefined;

    if (!p.readToEnd) {
      if (pages >= p.maxPages) {
        truncated = true; // còn cửa sổ chưa đụng tới
        break;
      }
      do {
        const page = await p.fetchPage(win, cursor);
        pages++;
        await p.onPage(page.sns);
        cursor = page.more ? page.nextCursor || undefined : undefined;
      } while (cursor && pages < p.maxPages);
      if (cursor) {
        truncated = true; // cửa sổ này còn trang chưa đọc
        break;
      }
      continue;
    }

    // Mã đơn + con trỏ đã thấy CỦA CỬA SỔ NÀY — bỏ khi sang cửa sổ kế, nên bộ nhớ
    // chỉ theo số đơn của 15 ngày (không theo cả lượt 90 ngày).
    const seenSns = new Set<string>();
    const seenCursors = new Set<string>();
    let windowPages = 0;
    let stalePages = 0;
    let stop: ShopeeReadStop | null = null;
    let budgetHit = false;
    for (;;) {
      const page = await p.fetchPage(win, cursor);
      pages++;
      windowPages++;
      const fresh: string[] = [];
      for (const sn of page.sns) {
        if (seenSns.has(sn)) continue;
        seenSns.add(sn);
        fresh.push(sn);
      }
      if (fresh.length > 0) await p.onPage(fresh);
      if (!page.more) break; // sàn báo hết trang: cửa sổ đọc trọn
      if (budget !== undefined && pages >= budget) {
        budgetHit = true; // hết ngân sách, sàn còn trang
        break;
      }
      stalePages = fresh.length > 0 ? 0 : stalePages + 1;
      const next = page.nextCursor || undefined;
      if (!next) stop = "không có con trỏ trang kế";
      else if (next === cursor || seenCursors.has(next)) stop = "con trỏ lặp";
      else if (stalePages >= p.maxPages) stop = "nhiều trang liền không có đơn mới";
      if (stop) break;
      seenCursors.add(next!);
      cursor = next;
    }
    if (budgetHit) {
      truncated = true;
      break; // dừng theo kế hoạch: không đọc sang cửa sổ cũ hơn
    }
    if (stop) {
      truncated = true;
      p.onStop?.(win, stop, windowPages);
    }
  }
  return { pages, truncated };
}

/**
 * Kéo đơn hàng thật từ Shopee và upsert vào DB (idempotent theo (channelId,
 * order_sn)). Shopee giới hạn get_order_list ≤15 ngày/lần nên phải chia cửa sổ.
 * Cửa sổ chạy MỚI NHẤT TRƯỚC. Trục create_time (nạp lịch sử, "Đồng bộ đơn" tay)
 * đọc trọn mọi cửa sổ; trục update_time giữ trần trang cả lượt, chạm thì phần bị
 * bỏ là đơn cũ nhất và mốc nước vét tiếp (readShopeeOrderRange).
 */
export async function syncShopeeOrders(
  channel: Channel,
  opts: SyncShopeeOrdersOptions = {}
): Promise<SyncShopeeOrdersResult> {
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);

  const nowSec = Math.floor(Date.now() / 1000);
  const daysBack = opts.daysBack ?? 90;
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const byWatermark = opts.updateTimeFrom !== undefined && opts.updateTimeTo !== undefined;
  const byHistoryWindow = opts.createTimeFrom !== undefined && opts.createTimeTo !== undefined;
  if (byHistoryWindow && (byWatermark || opts.timeRangeField === "update_time")) {
    throw new Error("syncShopeeOrders: cửa sổ nạp lịch sử (createTimeFrom/To) chỉ dùng trên trục create_time");
  }
  if (byHistoryWindow && opts.createTimeTo! - opts.createTimeFrom! > WINDOW_SEC) {
    throw new Error("syncShopeeOrders: cửa sổ nạp lịch sử không được quá 15 ngày");
  }
  if (opts.pageBudget !== undefined && !byHistoryWindow) {
    // Ngân sách trải qua nhiều cửa sổ thì không biết phần nào đã trọn — lỗi lập trình, không im lặng.
    throw new Error("syncShopeeOrders: pageBudget chỉ dùng với MỘT cửa sổ createTimeFrom/To");
  }
  const endSec = byWatermark ? opts.updateTimeTo! : byHistoryWindow ? opts.createTimeTo! : nowSec;
  const startFrom = byWatermark
    ? opts.updateTimeFrom!
    : byHistoryWindow
      ? opts.createTimeFrom!
      : nowSec - daysBack * 24 * 60 * 60;
  const timeRangeField = byWatermark ? "update_time" : opts.timeRangeField;

  const feeRate =
    Number(channel.feeRate) > 0
      ? Number(channel.feeRate)
      : PLATFORM_FEE_RATE[ChannelName.SHOPEE];

  const result: SyncShopeeOrdersResult = {
    fetched: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    changedOrderCodes: [],
    itemsCreated: 0,
    pages: 0,
    truncated: false,
  };

  // Chia [startFrom, endSec] thành các cửa sổ ≤15 ngày, đi lùi từ mốc trên. Trục
  // create_time đọc trọn mọi cửa sổ; trục update_time giữ trần trang cả lượt.
  const byUpdateAxis = timeRangeField === "update_time";
  const read = await readShopeeOrderRange({
    startFrom,
    endSec,
    maxPages,
    readToEnd: !byUpdateAxis,
    pageBudget: opts.pageBudget,
    fetchPage: async (win, cursor) => {
      const list = await getOrderList({
        accessToken,
        shopId,
        timeFrom: win.from,
        timeTo: win.to,
        pageSize: ORDER_LIST_PAGE_SIZE,
        cursor,
        timeRangeField,
      });
      return {
        sns: (list.response?.order_list ?? []).map((o) => o.order_sn),
        more: Boolean(list.response?.more),
        nextCursor: list.response?.next_cursor || undefined,
      };
    },
    onStop: (win, why, windowPages) =>
      console.warn(
        `[Shopee] "${channel.shopName}": cửa sổ create_time ${new Date(win.from * 1000).toISOString()} → ${new Date(win.to * 1000).toISOString()} CHƯA ĐỦ — dừng ở trang ${windowPages} vì ${why}; các cửa sổ cũ hơn vẫn đọc tiếp`
      ),
    onPage: async (sns) => {
      // Lấy chi tiết theo lô ≤50; đơn đã có đọc MỘT câu cho cả lô rồi so trong
      // RAM — đơn không khác thì không mở giao dịch (12/10/2026, order-sync-write.ts).
      for (let i = 0; i < sns.length; i += ORDER_DETAIL_BATCH) {
        const batch = sns.slice(i, i + ORDER_DETAIL_BATCH);
        const details = await getOrderDetail(accessToken, shopId, batch);
        const existingByCode = await fetchExistingOrdersByCode(
          prisma,
          channel.id,
          details.map((d) => d.order_sn),
          SHOPEE_EXISTING_SELECT
        );
        for (const d of details) {
          result.fetched++;
          if (d.update_time && (result.oldestUpdateTime === undefined || d.update_time < result.oldestUpdateTime)) {
            result.oldestUpdateTime = d.update_time;
          }
          const existing = existingByCode.get(d.order_sn) ?? null;
          const plan = existing ? planShopeeOrderUpdate(existing, d) : null;
          if (existing && plan && !hasPlannedChanges(plan) && !needsItemImageBackfill(existing.createdAt)) {
            result.unchanged++;
            continue;
          }
          const outcome = await prisma.$transaction((tx) =>
            upsertShopeeOrderTx(tx, channel, d, feeRate, existing)
          );
          // Đơn mới hoặc đổi trạng thái giao / hoàn → tầng ước tính escrow hỏi lại.
          if (byUpdateAxis && (outcome.created || plan?.shippingStatus !== undefined || plan?.returnStatus !== undefined)) {
            result.changedOrderCodes.push(d.order_sn);
          }
          if (outcome.created) {
            result.created++;
            result.itemsCreated += outcome.itemsCreated;
          } else if (outcome.changed) {
            result.updated++;
          } else {
            result.unchanged++; // chỉ điền bù ảnh dòng hàng, Order không đổi
          }
        }
      }
    },
  });
  result.pages = read.pages;
  result.truncated = read.truncated;

  return result;
}

/** Cột của đơn đã có cần đọc để lập bản ghi dự kiến (đúng các cột UPDATE có thể ghi). */
export const SHOPEE_EXISTING_SELECT = {
  id: true,
  orderCode: true,
  createdAt: true,
  shippingStatus: true,
  paymentStatus: true,
  totalAmount: true,
  shippingCarrierName: true,
  buyerNote: true,
  sellerNote: true,
  carrier: true,
  deliveredAt: true,
  returnStatus: true,
  returnSolution: true, // chỉ đọc — không phải cột UPDATE ghi ở đây
  returnRequestedAt: true,
  cancelRequestedAt: true,
  // Dấu "đang giữ cho đơn" — KHÔNG phải cột UPDATE ghi; đọc kèm để biết có phải gọi rời kho
  // không mà khỏi tốn thêm câu đọc (kho chuẩn quốc tế mục 14.4).
  stockCommittedAt: true,
  // Hàng đặt trước + hạn gửi (18/12/2026, lib/pre-order.ts).
  shipByAt: true,
  prepDays: true,
  isPreOrder: true,
  // Đơn COD + giờ sàn thu tiền (27/12/2026, lib/cod-payment.ts).
  isCod: true,
  paidAt: true,
} satisfies Prisma.OrderSelect;

export type ShopeeExistingOrder = Prisma.OrderGetPayload<{ select: typeof SHOPEE_EXISTING_SELECT }>;

/**
 * Bản ghi dự kiến cho đơn ĐÃ CÓ: chỉ gồm cột mà sàn báo KHÁC giá trị đang lưu.
 * Rỗng = đơn không đổi → tầng gọi không mở giao dịch (12/10/2026). Thuần, không
 * chạm database; giữ nguyên các luật ghi của bản trước:
 *   · mốc giao thành công ghi MỘT lần / kéo về mốc sàn (lib/delivered-at.ts);
 *   · hãng vận chuyển chỉ điền khi trống (không ghi đè chọn tay của kho);
 *   · tên hãng nguyên văn là dữ kiện sàn — cập nhật khi khác;
 *   · cờ hoàn chỉ TIẾN NONE → AWAITING, kèm mốc "sàn báo hoàn".
 * SYNC_WRITE_ALWAYS=1 → trả đủ cột như trước (đường lui khi nghi so thiếu).
 */
export function planShopeeOrderUpdate(
  existing: ShopeeExistingOrder,
  order: ShopeeOrderDetail,
  now: Date = new Date()
): Prisma.OrderUpdateInput {
  const totalAmount = Number(order.total_amount ?? 0) || 0;
  const shippingStatus = mapShopeeStatus(order.order_status);
  const returning = shopeeReturnStatus(order.order_status);
  const paymentStatus = order.order_status === "UNPAID" ? "UNPAID" : "PAID";
  const carrier = carrierFromName(order.shipping_carrier);
  // Mốc giao = thời điểm sàn cập nhật đơn (lib/delivered-at.ts), không phải giờ đồng bộ.
  const platformUpdatedAt = order.update_time ? new Date(order.update_time * 1000) : null;
  const deliveredAt =
    shippingStatus === ShippingStatus.DELIVERED
      ? correctedDeliveredAt(existing.deliveredAt, platformUpdatedAt, now)
      : null;
  const always = syncWriteAlways();
  const cancelRequested = isShopeeCancelRequested(order.order_status);

  const data: Prisma.OrderUpdateInput = {};
  // IN_CANCEL: GIỮ trạng thái vận chuyển đang lưu (đã chuẩn bị hàng thì vẫn
  // "Đã xử lý"), chỉ bật cờ khách xin hủy; sàn chốt xong mới đổi trạng thái.
  if (!cancelRequested && (always || existing.shippingStatus !== shippingStatus)) {
    data.shippingStatus = shippingStatus;
  }
  // Lát A 29/10/2026: đang giao / đã giao mà sàn hủy (Failed Delivery, Parcel lost…) =
  // kiện quay đầu → cắm Chờ hàng về ngay trong bản ghi này (../cancelled-after-ship.ts).
  const cancelledReturning = cancelledAfterShipReturnFields(
    existing,
    data.shippingStatus === undefined ? null : shippingStatus,
    platformTimeOr(order.update_time, now)
  );
  if (cancelledReturning) Object.assign(data, cancelledReturning);
  if (cancelRequested && !existing.cancelRequestedAt) {
    Object.assign(data, shopeeCancelRequestFields(order, now));
  } else if (!cancelRequested && existing.cancelRequestedAt) {
    Object.assign(data, CLEAR_CANCEL_REQUEST);
  }
  if (always || existing.paymentStatus !== paymentStatus) data.paymentStatus = paymentStatus;
  if (always || decimalDiffers(existing.totalAmount, totalAmount)) data.totalAmount = totalAmount;
  // Mốc GIAO THÀNH CÔNG — ghi MỘT lần khi thấy DELIVERED (Kiểm toán phí sàn rổ
  // #3 đếm "quá hạn sàn chưa trả tiền" từ mốc này); correctedDeliveredAt trả
  // null khi mốc đang có đã đúng.
  if (deliveredAt) data.deliveredAt = deliveredAt;
  // Điền hãng khi đang trống, sửa khi đang kẹt ở "Hãng khác" — không đè một hãng cụ thể (carrierToWrite).
  const nextCarrier = carrierToWrite(existing.carrier, carrier);
  if (nextCarrier) data.carrier = nextCarrier;
  // Tên hãng NGUYÊN VĂN là dữ kiện sàn (nguồn bắt hỏa tốc) — ghi khi khác.
  if (order.shipping_carrier && (always || existing.shippingCarrierName !== order.shipping_carrier)) {
    data.shippingCarrierName = order.shipping_carrier;
  }
  // Ghi chú của đơn (lib/order-note.ts): lời nhắn người mua không xóa bằng rỗng; ghi chú
  // người bán theo đúng sàn, sàn không trả trường thì không đụng.
  const buyerNote = buyerNoteChange(existing.buyerNote, order.message_to_seller, always);
  if (buyerNote !== undefined) data.buyerNote = buyerNote;
  const sellerNote = sellerNoteChange(existing.sellerNote, order.note, always);
  if (sellerNote !== undefined) data.sellerNote = sellerNote;
  // Hàng đặt trước + hạn gửi: dữ kiện sàn đóng trên đơn — ghi khi khác, sàn không trả thì không đụng.
  Object.assign(data, preOrderChanges(existing, shopeePreOrderFields(order), always));
  // Đơn COD + giờ sàn thu tiền: dữ kiện sàn trả kèm sẵn — ghi khi khác, sàn không trả thì không đụng.
  Object.assign(data, codPaymentChanges(existing, shopeeCodPaymentFields(order), always));
  // Chỉ TIẾN cờ hoàn NONE → AWAITING; KHÔNG đụng nếu kho đã xử lý xong
  // (RECEIVED_INTACT / CLAIM_SETTLED…) để không regress tiến độ hoàn. Kèm mốc
  // "sàn báo hoàn" để trang Đối soát đơn hoàn tính tuổi đơn.
  // TO_RETURN gồm cả yêu cầu CHỈ HOÀN TIỀN: lượt quét đơn hoàn đã biết khách giữ hàng thì không
  // cắm lại Chờ hàng về (15/12/2026); khách mở yêu cầu trả hàng mới thì returns-sync tự cắm.
  if (returning && existing.returnStatus === ReturnStatus.NONE) {
    if (existing.returnSolution !== ReturnSolution.REFUND_ONLY) {
      data.returnStatus = returning;
      data.returnRequestedAt = now;
    }
  } else if (returning && existing.returnStatus === ReturnStatus.AWAITING && !existing.returnRequestedAt) {
    data.returnRequestedAt = now;
  }
  return data;
}

/**
 * Tạo mới / cập nhật MỘT đơn Shopee trong transaction. Tạo mới kèm OrderItem +
 * snapshot giá vốn; đã tồn tại thì chỉ ghi cột KHÁC (planShopeeOrderUpdate) —
 * không đụng OrderItem để giữ nguyên snapshot. `existing` truyền từ tầng đọc
 * theo lô (đồng bộ lô); không truyền (webhook, quét đơn hoàn) thì tự đọc.
 */
export async function upsertShopeeOrderTx(
  tx: Prisma.TransactionClient,
  channel: Channel,
  order: ShopeeOrderDetail,
  feeRate: number,
  existing?: ShopeeExistingOrder | null
): Promise<OrderUpsertOutcome> {
  const orderCode = order.order_sn;
  const totalAmount = Number(order.total_amount ?? 0) || 0;
  const shippingStatus = mapShopeeStatus(order.order_status);
  const returning = shopeeReturnStatus(order.order_status);
  const paymentStatus = order.order_status === "UNPAID" ? "UNPAID" : "PAID";
  const customerName =
    order.recipient_address?.name?.trim() || order.buyer_username?.trim() || "Khách Shopee";
  const customerPhone = order.recipient_address?.phone?.trim() || null;

  // Hãng vận chuyển từ tên chữ sàn trả ("SPX Express"...) — cho bộ lọc kho.
  const carrier = carrierFromName(order.shipping_carrier);
  // Mốc giao = thời điểm sàn cập nhật đơn (lib/delivered-at.ts), không phải giờ đồng bộ.
  const platformUpdatedAt = order.update_time ? new Date(order.update_time * 1000) : null;
  const deliveredAt = deliveredAtFromPlatform(platformUpdatedAt);

  if (existing === undefined) {
    existing = await tx.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode } },
      select: SHOPEE_EXISTING_SELECT,
    });
  }

  if (existing) {
    const data = planShopeeOrderUpdate(existing, order);
    const changed = hasPlannedChanges(data);
    if (changed) {
      await tx.order.update({ where: { id: existing.id }, select: { id: true }, data });
      // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn vừa thành "máy làm được" (khách
      // trả tiền, sàn gán hãng, khách rút yêu cầu hủy) → đánh thức làn, không chờ lượt quét 30′.
      if (touchesAutoArrange(data)) {
        pokeAutoArrangeForOrder(channel, {
          shippingStatus,
          paymentStatus,
          cancelRequested: isShopeeCancelRequested(order.order_status),
          carrierName: order.shipping_carrier || existing.shippingCarrierName,
          isPreOrder: (data.isPreOrder as boolean | undefined) ?? existing.isPreOrder,
        });
      }
      // Đơn ĐÃ chuẩn bị hàng / đang giao mà sàn báo hủy → chuông "hủy sau chuẩn bị"
      // (lưới đỡ khi pha IN_CANCEL trôi qua giữa hai lượt đọc; anh Trung 23/10 tối).
      if (data.shippingStatus === ShippingStatus.CANCELLED) {
        void notifyOrderCancelledAfterPrepare(channel, orderCode, {
          prevStatus: existing.shippingStatus,
          by: order.cancel_by ?? null,
          reason: order.buyer_cancel_reason || order.cancel_reason || null,
          returning: data.returnStatus === "AWAITING",
        });
      }
      // Vừa bật cờ khách xin hủy → chuông (ngoài giao dịch, không ném lỗi).
      if (data.cancelRequestedAt) {
        void notifyCancelRequest(
          channel,
          orderCode,
          (data.cancelRequestReason as string | null) ?? null,
          (data.cancelRequestDueAt as Date | null) ?? null,
          { prevStatus: existing.shippingStatus }
        );
      }
    }
    // RỜI KHO THEO SỰ KIỆN (kho chuẩn quốc tế mục 14.4): sàn báo Đang giao / Đã giao mà đơn còn dấu
    // giữ → ra khỏi bộ đếm ngay trong giao dịch ghi đơn, cho MỌI đường gọi hàm này (webhook, quét
    // lô, làn đọc con trỏ). Chỉ đụng bộ đếm giữ + mốc trên đơn — không đụng sổ, không đẩy sàn —
    // nên không trái quy ước "quét lô không trừ kho". shipStockTx khóa dòng đơn và tự chống lặp.
    if (existing.stockCommittedAt && hasLeftWarehouse(shippingStatus)) {
      await shipStockTx(tx, existing.id, "PLATFORM");
    }
    if (needsItemImageBackfill(existing.createdAt)) {
      await backfillOrderItemImagesTx(tx, existing.id, aggregateShopeeItems(order));
    }
    return { created: false, changed, itemsCreated: 0 };
  }

  const lines = aggregateShopeeItems(order);
  // Lấy CẢ dòng chưa liên kết kho: giá vốn khi đó nằm ở cấp SKU sàn (costPrice
  // của ChannelProduct) — khách không nối kho gốc vẫn tính được lãi/lỗ.
  // Tra theo item_id-model_id trước, mã người bán là đường lui (order-line-keys).
  const rowByLine = await resolveOrderLineRows(tx, channel.id, lines);

  const created = await tx.order.create({
    select: { id: true },
    data: {
      channelId: channel.id,
      orderCode,
      customerName,
      customerPhone,
      totalAmount,
      platformFee: Math.round(totalAmount * feeRate), // GĐ1 — tạm tính
      paymentStatus,
      shippingStatus,
      // Đơn nạp lịch sử về đã DELIVERED sẵn: mốc giao theo thời điểm sàn cập
      // nhật đơn, không phải lúc nạp.
      ...(shippingStatus === ShippingStatus.DELIVERED ? { deliveredAt } : {}),
      ...(carrier ? { carrier } : {}),
      ...(order.shipping_carrier
        ? { shippingCarrierName: order.shipping_carrier }
        : {}),
      ...orderNoteCreateFields(order.message_to_seller, order.note),
      // Hàng đặt trước + hạn gửi — sàn đóng sẵn trên đơn (lib/pre-order.ts).
      ...shopeePreOrderFields(order),
      // Đơn COD + giờ sàn thu tiền (lib/cod-payment.ts).
      ...shopeeCodPaymentFields(order),
      ...(returning ? { returnStatus: returning, returnRequestedAt: new Date() } : {}),
      ...(isShopeeCancelRequested(order.order_status)
        ? shopeeCancelRequestFields(order, new Date())
        : {}),
      itemCount: lines.length,
      createdAt: order.create_time ? new Date(order.create_time * 1000) : undefined,
    },
  });

  for (const line of lines) {
    const mp = rowByLine.get(lineKey(line));
    await tx.orderItem.create({
      select: { id: true },
      data: {
        orderId: created.id,
        productId: mp?.productId ?? null,
        // Khóa dòng sàn khớp được (có đuôi phân loại nếu mã trùng); không khớp → mã thô.
        channelSku: mp?.channelSku ?? line.channelSku,
        // Danh tính thật của dòng = id lá sàn (item-model); ghi KỂ CẢ khi danh mục chưa có lá — về sau
        // danh mục có là tra được, không phải sửa dòng (docs/MO-HINH-CAY-SAN-PHAM-SAN.md B3, 18/10/2026).
        externalId: mp?.externalId ?? line.externalId,
        productName: line.productName,
        variantName: line.variantName,
        quantity: line.quantity,
        price: line.price,
        originalPrice: line.originalPrice,
        imageUrl: line.imageUrl,
        // Giá riêng của gian, không có thì giá mặc định ở kho; dòng quà 0 đ đã khác món với lá thì giữ 0 (lib/cost-price).
        costPriceAtSale: String(costAtSaleForLine(line, mp)),
      },
    });
  }

  // Dòng mua trong đợt Flash Sale của Shop → bảng thưa riêng, để báo kết quả từng đợt (số đơn, hủy, lãi)
  // mà không phải thêm cột vào bảng dòng đơn. Sàn ghi sẵn mã đợt trên dòng đơn — không gọi thêm lệnh nào.
  const promoLines = shopeeFlashSaleLines(order);
  if (promoLines.length > 0) {
    const orderedAt = order.create_time ? new Date(order.create_time * 1000) : new Date();
    await tx.flashSaleOrderLine.createMany({ data: promoLines.map((l) => ({ channelId: channel.id, orderId: created.id, orderedAt, ...l })) });
  }

  if (isShopeeCancelRequested(order.order_status)) {
    const f = shopeeCancelRequestFields(order, new Date());
    void notifyCancelRequest(channel, orderCode, f.cancelRequestReason, f.cancelRequestDueAt);
  }

  // Chuông + push "đơn mới" (gom đợt; hỏa tốc báo ngay) — chỉ đơn đặt gần đây.
  noteNewOrder({
    ownerId: channel.userId,
    channelId: channel.id,
    shopName: channel.shopName,
    channelName: channel.channelName,
    orderCode,
    totalAmount,
    carrierName: order.shipping_carrier ?? null,
    placedAt: order.create_time ? new Date(order.create_time * 1000) : null,
  });
  // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn mới đủ điều kiện → đánh thức làn.
  pokeAutoArrangeForOrder(channel, {
    shippingStatus,
    paymentStatus,
    cancelRequested: isShopeeCancelRequested(order.order_status),
    carrierName: order.shipping_carrier,
    isPreOrder: shopeePreOrderFields(order).isPreOrder,
  });
  return { created: true, changed: true, itemsCreated: lines.length };
}

// ============================================================
// WEBHOOK THỜI GIAN THỰC — đơn mới / đổi trạng thái → upsert + trừ/hoàn kho
//
// Khác luồng đồng bộ lô (chỉ upsert), webhook xử lý TỒN KHO real-time: đơn đã
// chốt thì trừ kho, đơn hủy thì hoàn kho — mirror TikTok, dùng chung order-stock.
// Payload push của Shopee chỉ có order_sn + status nên phải gọi get_order_detail
// lấy đủ dòng hàng rồi mới upsert, tất cả trong MỘT transaction.
// ============================================================

/** Tìm gian Shopee ĐANG HOẠT ĐỘNG theo shop_id trong payload (đã qua verify chữ ký). */
export async function findShopeeChannelByShopId(
  shopId: string
): Promise<Channel | null> {
  return prisma.channel.findFirst({
    where: {
      channelName: ChannelName.SHOPEE,
      externalShopId: shopId,
      status: "ACTIVE",
      refreshToken: { not: null },
    },
  });
}

/**
 * Các trạng thái Shopee mà đơn đã ĐƯỢC CHỐT và cần trừ kho (khách đã thanh
 * toán/COD xác nhận, shop phải giao). Loại UNPAID/INVOICE_PENDING (chưa chắc),
 * IN_CANCEL (chờ duyệt hủy — chưa hoàn vội) và CANCELLED (hoàn kho, xử lý riêng).
 */
function shouldDeductShopeeStock(status?: string): boolean {
  switch (status) {
    case "READY_TO_SHIP":
    case "PROCESSED":
    case "RETRY_SHIP":
    case "SHIPPED":
    case "TO_CONFIRM_RECEIVE":
    case "COMPLETED":
      return true;
    default:
      return false;
  }
}

/**
 * Đơn ở trạng thái CHƯA CHỐT (khách chưa thanh toán xong) — không trừ thật
 * nhưng phải GIỮ (hold) tồn khả dụng ngay để hai khách cùng lúc không mua
 * trùng một món hàng cuối cùng.
 */
function shouldHoldShopeeStock(status?: string): boolean {
  return status === "UNPAID" || status === "INVOICE_PENDING";
}

export interface ShopeeOrderEventResult {
  found: boolean; // Shopee có trả chi tiết đơn không
  created: boolean; // upsert tạo mới hay cập nhật
  orderStatus?: string;
  inventory: StockOutcome;
  deducted?: number;
  restored?: number;
  held?: number;
  /**
   * Kho có biến động → yêu cầu đẩy tồn khả dụng mới lên sàn. Worker webhook
   * thực hiện SAU khi transaction này đã commit (đẩy sàn có retry riêng,
   * không được nằm trong transaction kẻo giữ khoá DB suốt các lần chờ retry).
   */
  stockSync?: StockSyncRequest;
  /**
   * Phiếu "tồn chờ đẩy" đã ghi CHUNG giao dịch đơn (giai đoạn 2 bước 4). Nơi gọi
   * đưa cho finishStockPush sau khi hàm này trả về (giao dịch đã commit).
   */
  stockTicket?: StockPushTicket;
}

/**
 * XỬ LÝ MỘT SỰ KIỆN ĐƠN HÀNG (code 3 logistics / code 4 order status). Kéo chi
 * tiết đơn mới nhất từ API rồi upsert + tác động tồn kho. Idempotent toàn phần:
 * upsert theo (channelId, order_sn); trừ/hoàn kho chặn bằng stockDeductedAt/
 * stockRestoredAt — Shopee retry bao nhiêu lần cũng không ghi trùng.
 */
export async function processShopeeOrderEvent(
  channel: Channel,
  orderSn: string,
  opts: {
    /** Mã vận đơn kèm sẵn trong push code 4 — có thì khỏi tốn call hỏi lại. */
    trackingNo?: string;
  } = {}
): Promise<ShopeeOrderEventResult> {
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  let order: ShopeeOrderDetail | undefined;
  try {
    const details = await getOrderDetail(accessToken, shopId, [orderSn]);
    order = details[0];
  } catch (err) {
    // "Đơn không tồn tại" là lỗi VĨNH VIỄN (sn sai/đơn bị xoá) — trả found:false
    // để hàng đợi KHÔNG retry vô ích; lỗi khác (mạng, token) ném tiếp cho retry.
    if ((err as Error).message.includes("error_not_found")) {
      return { found: false, created: false, inventory: "none" };
    }
    throw err;
  }
  if (!order) {
    return { found: false, created: false, inventory: "none" };
  }

  const feeRate =
    Number(channel.feeRate) > 0
      ? Number(channel.feeRate)
      : PLATFORM_FEE_RATE[ChannelName.SHOPEE];

  const applyOrder = async (tx: Prisma.TransactionClient): Promise<ShopeeOrderEventResult> => {
    const up = await upsertShopeeOrderTx(tx, channel, order, feeRate);
    const orderRow = await tx.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode: orderSn } },
      select: { id: true },
    });
    if (!orderRow) {
      return { found: true, created: up.created, orderStatus: order.order_status, inventory: "none" as StockOutcome };
    }

    // Snapshot tồn KHẢ DỤNG trước biến động — cột "số cũ" của log đối soát.
    const itemRows = await tx.orderItem.findMany({
      where: { orderId: orderRow.id, productId: { not: null } },
      select: { productId: true },
    });
    const itemProductIds = [...new Set(itemRows.map((i) => i.productId!))];
    const before = itemProductIds.length
      ? await tx.product.findMany({
          where: { id: { in: itemProductIds } },
          select: { id: true, quantityInStock: true, holdQuantity: true },
        })
      : [];
    const oldAvailable = Object.fromEntries(
      before.map((p) => [p.id, p.quantityInStock - p.holdQuantity])
    );
    const syncFor = (productIds: string[]): StockSyncRequest | undefined =>
      productIds.length > 0 ? { orderSn, productIds, oldAvailable } : undefined;

    const base = { found: true, created: up.created, orderStatus: order.order_status };

    if (order.order_status === "CANCELLED") {
      // Đơn hủy: nhả hold (nếu đơn chưa từng chốt) + hoàn kho (nếu đã trừ thật).
      const rel = await releaseStockHoldTx(tx, orderRow.id);
      const r = await restoreStockTx(tx, orderRow.id, "webhook Shopee");
      const productIds = [...new Set([...rel.productIds, ...r.productIds])];
      return {
        ...base,
        inventory: r.outcome === "none" && rel.released > 0 ? ("restored" as StockOutcome) : r.outcome,
        restored: r.restored,
        stockSync: syncFor(productIds),
      };
    }

    if (shouldDeductShopeeStock(order.order_status)) {
      const d = await deductStockTx(tx, orderRow.id, "webhook Shopee");
      // Sàn báo đã lấy hàng → hàng rời kho, ra khỏi bộ đếm giữ (lát 1 chạy bóng; sổ không đổi).
      if (hasLeftWarehouse(mapShopeeStatus(order.order_status))) {
        await shipStockTx(tx, orderRow.id, "PLATFORM");
      }
      return { ...base, inventory: d.outcome, deducted: d.deducted, stockSync: syncFor(d.productIds) };
    }

    if (shouldHoldShopeeStock(order.order_status)) {
      const h = await holdStockTx(tx, orderRow.id);
      return { ...base, inventory: h.outcome, held: h.held, stockSync: syncFor(h.productIds) };
    }

    return { ...base, inventory: "none" as StockOutcome };
  };

  // Kho biến động → dòng "tồn chờ đẩy" + việc stock.channel ghi CHUNG giao dịch
  // đơn: đơn đã commit thì việc đẩy tồn chắc chắn tồn tại.
  const result = await prisma.$transaction(async (tx) => {
    const r = await applyOrder(tx);
    if (!r.stockSync) return r;
    const stockTicket = await stageStockPush(tx, r.stockSync.productIds, {
      source: `webhook Shopee đơn ${orderSn}`,
      oldAvailable: r.stockSync.oldAvailable,
    });
    return { ...r, stockTicket };
  });

  // LƯU MÃ VẬN ĐƠN CHIỀU ĐI (ngoài transaction — best-effort, lỗi không được
  // làm hỏng job webhook đã xong): push code 4 mang sẵn tracking_no thì dùng
  // luôn; không có thì hỏi get_tracking_number MỘT lần cho đơn đã cấp vận đơn.
  // Kho quét tem kiện quay đầu (giao thất bại) là quét đúng mã này.
  try {
    const row = await prisma.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode: orderSn } },
      select: { id: true, trackingCode: true },
    });
    if (row && !row.trackingCode) {
      const HAS_TRACKING_STATUSES = new Set([
        "PROCESSED",
        "RETRY_SHIP",
        "SHIPPED",
        "TO_CONFIRM_RECEIVE",
        "COMPLETED",
        "TO_RETURN",
        "CANCELLED", // đơn hủy sau khi đã giao cho vận chuyển — kiện sẽ quay đầu
      ]);
      const tracking =
        opts.trackingNo?.trim() ||
        (HAS_TRACKING_STATUSES.has(order.order_status ?? "")
          ? await getTrackingNumber(accessToken, shopId, orderSn)
          : null);
      if (tracking) {
        await prisma.order.update({
          where: { id: row.id },
          select: { id: true },
          data: { trackingCode: tracking },
        });
      }
    }
  } catch (err) {
    console.warn(
      `[Shopee] Chưa lưu được mã vận đơn ${orderSn} (backfill nền sẽ vét lại):`,
      (err as Error).message
    );
  }

  return result;
}

/**
 * XỬ LÝ SỰ KIỆN UỶ QUYỀN (code 5): shop gia hạn/thu hồi quyền app. Payload không
 * nói rõ chiều thay đổi nên KIỂM CHỨNG bằng chính API: gọi get_shop_info — token
 * còn dùng được → giữ/khôi phục ACTIVE; bị sàn từ chối → đánh dấu DISCONNECTED
 * để UI nhắc kết nối lại. Không xoá token (thu hồi nhầm còn tự phục hồi được).
 */
export async function processShopeeAuthorizationEvent(
  shopId: string
): Promise<{ status: string } | null> {
  const channel = await prisma.channel.findFirst({
    where: {
      channelName: ChannelName.SHOPEE,
      externalShopId: shopId,
      refreshToken: { not: null },
    },
  });
  if (!channel) return null;

  let ok = false;
  try {
    const { accessToken } = await getValidShopeeAccessToken(channel);
    const info = await getShopInfo(accessToken, shopId);
    ok = Boolean(info.shop_name || info.region || info.status);
  } catch {
    ok = false;
  }

  const status = ok ? "ACTIVE" : "DISCONNECTED";
  if (channel.status !== status) {
    await prisma.channel.update({
      where: { id: channel.id },
      // Guard status đổi thật mới ghi → không reset đồng hồ 30 ngày mỗi event.
      data: { status, disconnectedAt: ok ? null : new Date(), disconnectReason: ok ? null : DISCONNECT_REASON.AUTH_REVOKED },
    });
  }
  return { status };
}
