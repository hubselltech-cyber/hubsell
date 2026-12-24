// ============================================================
// TIKTOK SHOP — TẦNG NGHIỆP VỤ (có truy cập DB)
//
// client.ts là các hàm API THUẦN (không biết DB). File này ghép chúng với Prisma:
//   1) getValidAccessToken() — tự refresh access_token khi sắp hết hạn.
//   2) syncTiktokOrders()    — kéo đơn thật → upsert Order + OrderItem.
//   3) syncTiktokSettlements()— kéo đối soát thật → cập nhật số quyết toán/đơn.
// ============================================================

import { costAtSaleForLine } from "../../lib/cost-price";
import { buyerNoteChange, orderNoteCreateFields, sellerNoteChange } from "../../lib/order-note";
import { isTiktokPreOrderLine, preOrderChanges, tiktokPreOrderFields } from "../../lib/pre-order";
import { sampleOrderChange, tiktokSampleOrderFlag } from "../../lib/sample-order";
import { Prisma, type Channel } from "@prisma/client";
import { ChannelName, ShippingDisputeStatus, ShippingStatus } from "@prisma/client";
import { DISCONNECT_REASON } from "../channel-disconnect";
import { prisma } from "../../lib/prisma";
import { AUTH_REJECT_RESET, recordRefreshFailure } from "../auth-loss";
import { carrierFromName, carrierToWrite } from "../../services/shipping";
import { backfillOrderItemImagesTx } from "../order-item-images";
import {
  decimalDiffers,
  fetchExistingOrdersByCode,
  hasPlannedChanges,
  needsItemImageBackfill,
  rowDiffers,
  syncWriteAlways,
} from "../order-sync-write";
import { PLATFORM_FEE_RATE } from "../../marketplace/mockMarketplace";
import {
  deductStockTx,
  hasLeftWarehouse,
  restoreStockTx,
  shipStockTx,
  type StockOutcome,
} from "../order-stock";
import { stageStockPush, type StockPushTicket } from "../inventory-push";
import { expireToDate } from "./config";
import {
  fetchOrders,
  fetchSettlements,
  fetchStatementTransactionsV2,
  fetchUnsettledTransactions,
  getAuthorizedShops,
  getOrderDetail,
  refreshAccessToken,
  type TikTokOrder,
  type TikTokTxBreakdown,
} from "./client";
import { planSettlementWrite, type SettlementWritePlan } from "../settlement-merge";
import { lineKey, resolveOrderLineRows, tiktokLineExternalId } from "../order-line-keys";
import type { SyncCompleteness } from "../sync-contract";
import { noteNewOrder } from "../../services/new-order-notify";
import { CLEAR_CANCEL_REQUEST, notifyOrderCancelledAfterPrepare } from "../cancel-request";
import { touchesAutoArrange } from "../../lib/auto-arrange";
import { pokeAutoArrangeForOrder } from "../../services/auto-arrange-poke";
import { cancelledAfterShipReturnFields, platformTimeOr } from "../cancelled-after-ship";
import {
  cancelledBeforeShipSettlement,
  clearCancelledBeforeShipEstimateTx,
  isCancelledBeforeShip,
} from "./cancelled-before-ship";
import {
  describeTiktokFeeTax,
  groupTiktokLinesByOrder,
  mapTiktokBreakdownToSettlement,
  parseEstimatedSettlement,
  tiktokRevenueIdentityGap,
  type TiktokOrderCols,
} from "./settlements";

// Làm mới token khi còn dưới 5 phút là hết hạn — chừa biên an toàn cho các call
// nối tiếp trong cùng một lượt đồng bộ, tránh token hết hạn giữa chừng.
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

// Chặn phân trang chạy vô tận (đề phòng next_page_token luôn có do lỗi phía sàn).
const MAX_PAGES = 50;
const PAGE_SIZE = 50;

export interface AccessContext {
  accessToken: string;
  shopCipher: string;
}

/**
 * Trả về access_token còn hạn cho một gian TikTok, TỰ ĐỘNG refresh nếu sắp/đã
 * hết hạn rồi lưu token mới xuống DB. Gọi hàm này NGAY TRƯỚC mọi lượt gọi API.
 *
 * Ném lỗi rõ ràng khi gian chưa uỷ quyền hoặc refresh_token đã hết hạn (buộc
 * chủ shop uỷ quyền lại) — để lỗi không lặng lẽ biến thành chữ ký/401 khó truy.
 */
export async function getValidAccessToken(
  channel: Channel,
  bufferMs: number = REFRESH_BUFFER_MS
): Promise<AccessContext> {
  if (channel.channelName !== ChannelName.TIKTOK) {
    throw new Error("Gian hàng này không phải TikTok Shop");
  }
  if (!channel.apiToken || !channel.refreshToken || !channel.shopCipher) {
    throw new Error("Gian hàng chưa uỷ quyền TikTok (thiếu token/shop_cipher)");
  }

  const now = Date.now();
  const accessExp = channel.accessTokenExpireAt?.getTime() ?? 0;

  // Còn hạn dư dả → dùng luôn token hiện có (cron truyền ngưỡng lớn hơn để
  // refresh chủ động).
  if (accessExp - now > bufferMs) {
    return { accessToken: channel.apiToken, shopCipher: channel.shopCipher };
  }

  // Sắp/đã hết hạn → phải refresh. Nếu refresh_token cũng hết hạn thì bó tay.
  const refreshExp = channel.refreshTokenExpireAt?.getTime() ?? 0;
  if (refreshExp && refreshExp < now) {
    // Ủy quyền đã quá hạn → không lượt nào cứu được nữa: hạ gian ngay tại đây để chủ shop
    // có nút Kết nối lại (trước 06/11 chỉ ném lỗi, gian ACTIVE mãi).
    await disconnectExpiredTiktokAuths({ onlyChannelId: channel.id });
    throw new Error(
      "Phiên uỷ quyền TikTok đã hết hạn (refresh_token). Vui lòng kết nối lại gian hàng."
    );
  }

  let t;
  try {
    t = await refreshAccessToken(channel.refreshToken);
  } catch (err) {
    // TikTok từ chối làm mới (token bị thu hồi, shop gỡ app…) → luật mất ủy quyền chung
    // (integrations/auth-loss.ts): đếm theo gian, đủ ngưỡng thì hạ DISCONNECTED.
    await recordRefreshFailure(
      { kind: "channel", id: channel.id, refreshToken: channel.refreshToken, label: `TikTok "${channel.shopName}" (shop ${channel.externalShopId})` },
      err
    );
    throw err;
  }
  await prisma.channel.update({
    where: { id: channel.id },
    data: {
      apiToken: t.access_token,
      refreshToken: t.refresh_token,
      accessTokenExpireAt: expireToDate(t.access_token_expire_in),
      refreshTokenExpireAt: expireToDate(t.refresh_token_expire_in),
      ...AUTH_REJECT_RESET, // sàn đã chấp nhận token → xóa dấu từ chối
    },
  });

  return { accessToken: t.access_token, shopCipher: channel.shopCipher };
}

/**
 * ỦY QUYỀN TIKTOK ĐÃ QUÁ HẠN → DISCONNECTED (06/11/2026, TORANO MENSWEAR).
 *
 * TikTok trả ngày hết hạn ủy quyền trong token (refreshTokenExpireAt; làm mới token KHÔNG
 * dời ngày này — prod: TORANO ủy quyền 22/10 07:09, hạn đúng 06/11 07:09 dù token được làm
 * mới tới 05/11). Qua ngày đó chỉ ủy quyền lại mới chạy tiếp, nên hạ gian là chắc chắn,
 * không cần hỏi sàn. Trước đây bước này chỉ chạy cho gian có access_token sắp hết
 * (cron token-refresh) → access_token vừa làm mới (sống 7 ngày) thì gian quá hạn vẫn
 * ACTIVE thêm tới 7 ngày, worker thử lại vô ích (TORANO 152 lượt), HQ đỏ mục mốc nước.
 *
 * Ghi có điều kiện trong SQL (còn ACTIVE + hạn đã qua) — chủ shop vừa ủy quyền lại thì hạn
 * mới nằm ở tương lai nên không bị hạ oan. Không xóa token. Thẻ gian tự hiện "hết hạn ủy
 * quyền" vì refreshTokenExpireAt ≤ disconnectedAt (frontend lib/channel-auth.ts).
 */
export async function disconnectExpiredTiktokAuths(opts: { onlyChannelId?: string; now?: Date } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const expired = await prisma.channel.findMany({
    where: {
      channelName: ChannelName.TIKTOK,
      status: "ACTIVE",
      refreshToken: { not: null },
      refreshTokenExpireAt: { lt: now },
      ...(opts.onlyChannelId ? { id: opts.onlyChannelId } : {}),
    },
    select: { id: true, shopName: true, externalShopId: true },
  });
  let dropped = 0;
  for (const c of expired) {
    const r = await prisma.channel.updateMany({
      where: { id: c.id, status: "ACTIVE", refreshTokenExpireAt: { lt: now } },
      data: { status: "DISCONNECTED", disconnectedAt: now, disconnectReason: DISCONNECT_REASON.AUTH_EXPIRED },
    });
    if (r.count > 0) {
      dropped += 1;
      console.warn(
        `[Token-refresh] Gian TikTok "${c.shopName}" (shop ${c.externalShopId}) hết hạn uỷ quyền → DISCONNECTED, cần kết nối lại`
      );
    }
  }
  return dropped;
}

// ---------- Ánh xạ trạng thái đơn TikTok → vòng đời của Hubsell ----------

/**
 * Trạng thái đơn: payload orders/search & orders detail đặt ở `status` (đối
 * chiếu thật 16/09/2026); bản nháp cũ đọc `order_status` nên 261 đơn đầu tiên
 * về đều thành PENDING — giữ fallback để webhook/docs cũ không vỡ.
 */
export function tiktokOrderStatus(order: Pick<TikTokOrder, "status" | "order_status">): string | undefined {
  return order.status ?? order.order_status;
}

function mapShippingStatus(tiktokStatus?: string): ShippingStatus {
  switch (tiktokStatus) {
    case "UNPAID":
    case "ON_HOLD":
    case "AWAITING_SHIPMENT":
      return ShippingStatus.PENDING;
    case "PARTIALLY_SHIPPING":
    case "AWAITING_COLLECTION":
      return ShippingStatus.PROCESSED;
    case "IN_TRANSIT":
      return ShippingStatus.SHIPPING;
    case "DELIVERED":
    case "COMPLETED":
      return ShippingStatus.DELIVERED;
    case "CANCELLED":
      return ShippingStatus.CANCELLED;
    default:
      // Trạng thái lạ → PENDING (an toàn: kho không bỏ sót đơn) nhưng ghi log MỘT
      // lần mỗi giá trị để bổ sung bảng ánh xạ (16/09: 3 đơn 18/06 kẹt "chờ xử
      // lý" dù Seller Center không có — nghi trạng thái ngoài docs).
      if (tiktokStatus && !unknownStatusLogged.has(tiktokStatus)) {
        unknownStatusLogged.add(tiktokStatus);
        console.warn(`[TikTok] Trạng thái đơn LẠ chưa ánh xạ: ${JSON.stringify(tiktokStatus)} → tạm PENDING`);
      }
      return ShippingStatus.PENDING;
  }
}
const unknownStatusLogged = new Set<string>();

/**
 * Gộp line_items theo PHÂN LOẠI LÁ (product_id + sku_id), cộng dồn số lượng
 * (202309 tách theo đơn vị). Trước 15/10/2026 gộp theo seller_sku → hai size
 * cùng mã thành một dòng; nay giữ externalId để tra đúng dòng ChannelProduct.
 */
export function aggregateLineItems(order: TikTokOrder) {
  const agg = new Map<
    string,
    {
      channelSku: string;
      externalId: string | null;
      productName: string;
      /** sku_name nguyên văn — null = sản phẩm không có phân loại (19/11/2026, lib/order-line-display). */
      variantName: string | null;
      price: number;
      /** Giá niêm yết (original_price) — null khi sàn không trả. */
      originalPrice: number | null;
      quantity: number;
      imageUrl: string | null;
      /** Dòng hàng đặt trước — sàn đóng dấu trên từng đơn vị (sku_type), lib/pre-order.ts. */
      isPreOrder: boolean;
    }
  >();
  for (const li of order.line_items ?? []) {
    // trim như tiktokChannelSku ở adapter sản phẩm — seller gõ thừa dấu cách
    // là đơn không khớp SKU sàn, giá vốn không tra được (28/09).
    const sku = li.seller_sku?.trim() || li.sku_id || li.id;
    const externalId = tiktokLineExternalId(li.product_id, li.sku_id);
    const key = lineKey({ channelSku: sku, externalId });
    const qty = li.quantity ?? 1;
    const imageUrl = li.sku_image?.trim() || null;
    // "Tên sản phẩm - Tên phân loại" như Shopee (item_name - model_name).
    const name =
      [li.product_name?.trim(), li.sku_name?.trim()].filter(Boolean).join(" - ") || sku;
    const existing = agg.get(key);
    if (existing) {
      existing.quantity += qty;
      if (!existing.imageUrl && imageUrl) existing.imageUrl = imageUrl;
      if (isTiktokPreOrderLine(li)) existing.isPreOrder = true;
    } else {
      agg.set(key, {
        channelSku: sku,
        externalId,
        productName: name,
        variantName: li.sku_name?.trim() || null,
        price: Number(li.sale_price ?? 0) || 0,
        originalPrice: li.original_price != null ? Number(li.original_price) || 0 : null,
        quantity: qty,
        imageUrl,
        isPreOrder: isTiktokPreOrderLine(li),
      });
    }
  }
  return [...agg.values()];
}

export interface SyncOrdersOptions {
  /** Chỉ lấy đơn tạo từ mốc này (Unix seconds). Mặc định 90 ngày gần nhất. */
  createTimeGe?: number;
  createTimeLt?: number;
  /** Cửa sổ N ngày gần nhất (thay cho createTimeGe) — worker quét tự động. */
  daysBack?: number;
  /** true = lọc theo update_time (bắt đơn cũ vừa đổi trạng thái) thay vì create_time. */
  byUpdateTime?: boolean;
  /**
   * Cửa sổ TƯỜNG MINH theo trục update_time (giây Unix, hai đầu đóng) — mốc nước
   * của worker (lát 3.2). Có mặt thì thắng `daysBack` và ép `byUpdateTime`.
   */
  updateTimeFrom?: number;
  updateTimeTo?: number;
  maxPages?: number;
  /**
   * Ngân sách trang cho lượt NẠP LỊCH SỬ theo mốc (lát 3.10): chỉ dùng với MỘT cửa
   * sổ create_time tường minh (createTimeGe + createTimeLt, không quá 15 ngày).
   * Hết ngân sách → `truncated` + `createCoveredFromSec` (integrations/sync-contract.ts).
   */
  pageBudget?: number;
}

/**
 * Thứ tự xin sàn cho orders/search — PHẢI cùng trục với bộ lọc thời gian.
 *
 * Pha A 18/10/2026 (docs/CUNG-HOA-LOP-GOI-SAN.md 3b H1, đo 24/24 gian): không gửi
 * `sort_field` thì TikTok trả đơn theo create_time TĂNG dần (cũ nhất trước) dù lọc
 * theo update_time, nên lượt bị cắt ở trần trang giữ lại phần CŨ và mốc vét của
 * lát 3.2 (= update_time nhỏ nhất đã đọc, giả định "đọc mới nhất trước") trỏ sai →
 * mốc nước Siêu Thị 8686 kẹt. Gửi sort theo đúng trục, DESC, thì giả định ấy đúng
 * (kiểm 24/24 gian đơn điệu giảm). Anh Trung chốt vá ngay 18/10 đêm.
 */
export function tiktokOrderSearchSort(
  byUpdateTime: boolean,
  oldestFirst = false
): {
  sortField: "create_time" | "update_time";
  sortOrder: "ASC" | "DESC";
} {
  // Quét update_time theo MỐC NƯỚC (worker): CŨ → MỚI để lượt bị cắt vẫn ghi nhận
  // được phần đã đọc (coveredUpToSec, sync-contract.ts). Đọc MỚI → CŨ + mốc vét
  // (18/10) làm gian > 2.500 biến động/cửa sổ đọc lại mãi 2.500 đơn mới nhất
  // (Siêu Thị 8686 19/10: mốc tiến 6–13'/chu kỳ 20'). Đường gọi tay (daysBack,
  // không mốc nước) và create_time giữ DESC: mới nhất trước.
  return {
    sortField: byUpdateTime ? "update_time" : "create_time",
    sortOrder: byUpdateTime && oldestFirst ? "ASC" : "DESC",
  };
}

/**
 * Lượt đọc CŨ → MỚI bị cắt: mọi dòng ≤ update_time lớn nhất đã đọc là trọn →
 * trả mốc ấy để mốc nước tiến. Chỉ tin khi dãy update_time không giảm (sàn tôn
 * trọng sort ASC; H1 Pha A đo 24/24 gian tôn trọng DESC, chiều ASC kiểm tại chỗ
 * mỗi lượt) — sai thứ tự thì trả undefined: KHÔNG BAO GIỜ tiến mốc sai.
 * Thuần, không DB — test integrations/__tests__/tiktok-order-search-sort.test.ts.
 */
export function tiktokAscCoveredUpTo(updateTimes: number[], truncated: boolean): number | undefined {
  if (!truncated || updateTimes.length === 0) return undefined;
  for (let i = 1; i < updateTimes.length; i++) {
    if (updateTimes[i] < updateTimes[i - 1]) return undefined;
  }
  return updateTimes[updateTimes.length - 1];
}

/**
 * Lượt đọc theo create_time MỚI → CŨ chạm trần trang: trả mốc `create_time_lt` để
 * đọc TIẾP phần cũ hơn (= giây của đơn cũ nhất đã đọc + 1; +1 vì mốc mở, đơn cùng
 * giây đọc lại một lần, upsert không đổi gì). Trả undefined = KHÔNG đọc tiếp được:
 * chưa thấy create_time nào, sàn không trả đúng thứ tự giảm dần (không biết phần
 * nào đã trọn), hoặc mốc không lùi (cả chuỗi trang cùng một giây).
 * Thuần, không DB — test integrations/__tests__/tiktok-order-search-sort.test.ts.
 */
export function tiktokDescResumeBefore(createTimes: number[], currentTo: number): number | undefined {
  if (createTimes.length === 0) return undefined;
  for (let i = 1; i < createTimes.length; i++) {
    if (createTimes[i] > createTimes[i - 1]) return undefined;
  }
  const next = createTimes[createTimes.length - 1] + 1;
  return next < currentTo ? next : undefined;
}

/**
 * Đọc TRỌN một lát thời gian của orders/search.
 *
 * 21/12/2026 — gian mới nối có hơn 2.500 đơn trong một lát 15 ngày (trần 50 trang
 * × 50): bản cũ dừng ở trần rồi sang lát kế, PHẦN CŨ của lát mất hẳn, cờ nạp lịch
 * sử vẫn hạ → báo cáo trống cả tuần (gian khách: hổng 6 → 13/12 và 25 → 28/11).
 * Nay trục create_time (`resumable`) chạm trần thì neo lại ở đơn cũ nhất đã đọc và
 * đọc tiếp tới khi sàn hết trang; mỗi chuỗi trang vẫn không quá `maxPages`. Không
 * có trần tổng: dừng khi hết đơn hoặc khi mốc không lùi được (`truncated`).
 * Trục update_time (mốc nước của worker) giữ nguyên: chạm trần là `truncated`,
 * lượt sau đọc tiếp theo mốc.
 *
 * `pageBudget` (lát 3.10, nạp lịch sử theo mốc): tổng số trang tối đa của CẢ lượt
 * đọc này. Hết ngân sách mà sàn còn trang → dừng, `truncated`, kèm `coveredFromSec`
 * = mọi đơn có create_time ≥ mốc đó trong cửa sổ đã đọc trọn (undefined nếu không
 * xác nhận được) — nơi gọi lùi mốc nạp lịch sử tới đó, lượt sau đọc tiếp phần cũ hơn.
 * Không DB — `fetchPage` / `onPage` do nơi gọi đưa vào, test bằng trang giả.
 */
export async function readTiktokOrderSlice<T extends { create_time?: number }>(p: {
  from: number;
  to: number;
  maxPages: number;
  resumable: boolean;
  /** Trần tổng số trang của lượt đọc (vắng = đọc tới hết như bản 21/12). */
  pageBudget?: number;
  fetchPage: (
    win: { from: number; to: number },
    pageToken: string | undefined
  ) => Promise<{ orders?: T[]; next_page_token?: string }>;
  onPage: (orders: T[]) => Promise<void>;
}): Promise<{ pages: number; truncated: boolean; resumes: number; coveredFromSec?: number }> {
  const budget = p.pageBudget === undefined ? undefined : Math.max(1, Math.trunc(p.pageBudget));
  let to = p.to;
  let pages = 0;
  let resumes = 0;
  for (;;) {
    let chainPages = 0;
    let pageToken: string | undefined;
    const createTimes: number[] = [];
    do {
      const data = await p.fetchPage({ from: p.from, to }, pageToken);
      pages++;
      chainPages++;
      const orders = data.orders ?? [];
      for (const o of orders) if (o.create_time) createTimes.push(o.create_time);
      await p.onPage(orders);
      pageToken = data.next_page_token || undefined;
    } while (pageToken && chainPages < p.maxPages && (budget === undefined || pages < budget));
    if (!pageToken) return { pages, truncated: false, resumes };
    const next = p.resumable ? tiktokDescResumeBefore(createTimes, to) : undefined;
    if (budget !== undefined && pages >= budget) {
      // Hết ngân sách. Chuỗi đang đọc xác nhận được điểm dừng thì lấy điểm đó; không
      // thì phần chắc chắn đã trọn là mọi thứ từ đầu chuỗi này trở lên (các chuỗi
      // trước đã đọc hết phần mới hơn `to`) — chỉ có khi đã neo lại ít nhất một lần.
      return { pages, truncated: true, resumes, coveredFromSec: next ?? (resumes > 0 ? to : undefined) };
    }
    if (next === undefined) return { pages, truncated: true, resumes };
    to = next;
    resumes++;
  }
}

/**
 * Ghi log HÌNH DẠNG payload thật (tên trường, không giá trị khách) — một lần
 * mỗi lượt đồng bộ, để đối chiếu parser với dữ liệu thật khi nối shop
 * (kế hoạch 16/09/2026). Tắt bằng TIKTOK_SHAPE_LOG=0 khi đã chốt.
 */
function logShape(label: string, sample: unknown): void {
  if (process.env.TIKTOK_SHAPE_LOG === "0" || !sample || typeof sample !== "object") return;
  const o = sample as Record<string, unknown>;
  const keys = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v as object).join(",") : String(v);
  const first = (v: unknown) => (Array.isArray(v) && v.length ? v[0] : undefined);
  const parts = [`keys=[${Object.keys(o).join(",")}]`];
  // Mọi trường con là object / mảng object → in tên trường cấp 2 (bóc tách
  // phí bản kê, payment, line_items… mà không cần biết trước tên).
  for (const [k, v] of Object.entries(o)) {
    const inner = Array.isArray(v) ? first(v) : v;
    if (inner && typeof inner === "object") parts.push(`${k}=[${keys(inner)}]`);
  }
  const show = [
    "order_status", "status", "delivery_option_name", "shipping_provider",
    "shipping_type", "payment_status", "type",
  ];
  for (const k of show) {
    if (k in o) parts.push(`${k}=${JSON.stringify(o[k])}`);
  }
  console.log(`[TikTok] Hình dạng ${label}: ${parts.join(" ")}`);
}

export interface SyncOrdersResult extends SyncCompleteness {
  fetched: number; // số đơn TikTok trả về
  created: number; // số Order tạo mới
  updated: number; // số Order đã có mà sàn báo KHÁC giá trị đang lưu → có UPDATE
  unchanged: number; // số Order đã có, sàn trả đúng giá trị đang lưu → không mở giao dịch (12/10/2026)
  itemsCreated: number; // số OrderItem tạo mới
  pages: number;
  /** true = có lát chạm chốt chặn số trang, còn đơn CHƯA đọc. */
  truncated: boolean;
}

/**
 * Kéo đơn hàng thật từ TikTok Shop và upsert vào DB (idempotent theo
 * (channelId, orderCode)). CỐ Ý KHÔNG trừ tồn kho ở đây: đồng bộ lịch sử chạy
 * lặp nhiều lần, trừ kho theo lô sẽ làm tồn kho sai và không idempotent — việc
 * trừ kho thuộc luồng webhook "đơn mới" riêng.
 */
export async function syncTiktokOrders(
  channel: Channel,
  opts: SyncOrdersOptions = {}
): Promise<SyncOrdersResult> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);

  const nowSec = Math.floor(Date.now() / 1000);
  // Mặc định 120 ngày (không phải 90): đơn tạo sát mép 90 ngày được lượt đầu
  // kéo về rồi rơi khỏi cửa sổ ở lượt sau, trạng thái cũ kẹt mãi (16/09: 4 đơn
  // 18/06 kẹt "chờ xử lý"). Thêm một tháng đệm để lượt bấm tay vét hết.
  const byWatermark = opts.updateTimeFrom !== undefined && opts.updateTimeTo !== undefined;
  if (byWatermark) opts = { ...opts, byUpdateTime: true };
  const fromSec = byWatermark
    ? opts.updateTimeFrom!
    : (opts.createTimeGe ?? nowSec - (opts.daysBack ?? 120) * 24 * 60 * 60);
  // update_time_lt / create_time_lt là mốc MỞ: cửa sổ mốc nước đóng hai đầu nên +1 giây.
  const toSec = byWatermark ? opts.updateTimeTo! + 1 : (opts.createTimeLt ?? nowSec);
  const maxPages = opts.maxPages ?? MAX_PAGES;

  // Quét theo create_time (đồng bộ tay 90 ngày) CẮT LÁT 15 ngày, mỗi lát có trần
  // trang riêng — shop and.not.or 90 ngày = 2.719 đơn vượt trần 50 trang × 50
  // (16/09: lượt đầu dừng ở 2.500, ~200 đơn cũ nhất giữ trạng thái sai). Quét
  // update_time (worker 2 ngày) giữ một lát. Lát 15 ngày tự nó vẫn có thể vượt
  // trần (gian > 167 đơn/ngày) → readTiktokOrderSlice neo lại đọc tiếp (21/12).
  const SLICE_SEC = 15 * 24 * 60 * 60;
  const slices: { from: number; to: number }[] = [];
  if (opts.byUpdateTime || toSec - fromSec <= SLICE_SEC) {
    slices.push({ from: fromSec, to: toSec });
  } else {
    for (let to = toSec; to > fromSec; to -= SLICE_SEC) {
      slices.push({ from: Math.max(fromSec, to - SLICE_SEC), to });
    }
  }
  if (opts.pageBudget !== undefined && (opts.byUpdateTime || slices.length !== 1)) {
    // Ngân sách chia cho nhiều lát thì không còn biết phần nào đã trọn — lỗi lập trình, không im lặng.
    throw new Error("syncTiktokOrders: pageBudget chỉ dùng với MỘT cửa sổ create_time không quá 15 ngày");
  }
  let shapeLogged = false;
  let windowMinUpdate = 0;
  let windowMaxUpdate = 0;
  /** update_time theo thứ tự sàn trả (quét update_time ASC) — kiểm thứ tự khi bị cắt. */
  const updateTimesInOrder: number[] = [];

  // % phí tạm tính (GĐ1) khi đơn chưa được đối soát — số thật thay sau ở settlement.
  const feeRate =
    Number(channel.feeRate) > 0
      ? Number(channel.feeRate)
      : PLATFORM_FEE_RATE[ChannelName.TIKTOK];

  const result: SyncOrdersResult = {
    fetched: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    itemsCreated: 0,
    pages: 0,
    truncated: false,
  };

  for (const slice of slices) {
  const read = await readTiktokOrderSlice({
    from: slice.from,
    to: slice.to,
    maxPages,
    resumable: !opts.byUpdateTime,
    pageBudget: opts.pageBudget,
    fetchPage: (win, pageToken) =>
      fetchOrders({
        accessToken,
        shopCipher,
        ...(opts.byUpdateTime
          ? { updateTimeGe: win.from, updateTimeLt: win.to }
          : { createTimeGe: win.from, createTimeLt: win.to }),
        ...tiktokOrderSearchSort(Boolean(opts.byUpdateTime), byWatermark),
        pageSize: PAGE_SIZE,
        pageToken,
      }),
    onPage: async (pageOrders) => {
    // Đơn đã có đọc MỘT câu cho cả trang rồi so trong RAM — đơn không khác thì
    // không mở giao dịch (12/10/2026, order-sync-write.ts).
    const existingByCode = await fetchExistingOrdersByCode(
      prisma,
      channel.id,
      pageOrders.map((o) => o.id),
      TIKTOK_EXISTING_SELECT
    );
    for (const o of pageOrders) {
      result.fetched++;
      if (!shapeLogged) {
        shapeLogged = true;
        logShape("đơn (orders/search)", o);
      }
      if (o.update_time) {
        if (!windowMinUpdate || o.update_time < windowMinUpdate) windowMinUpdate = o.update_time;
        if (o.update_time > windowMaxUpdate) windowMaxUpdate = o.update_time;
        if (byWatermark) updateTimesInOrder.push(o.update_time);
      }
      const existing = existingByCode.get(o.id) ?? null;
      if (
        existing &&
        !hasPlannedChanges(planTiktokOrderUpdate(existing, o)) &&
        !needsItemImageBackfill(existing.createdAt)
      ) {
        result.unchanged++;
        continue;
      }
      // Đồng bộ lô CỐ Ý không trừ kho (chỉ upsert), nên mỗi đơn một transaction nhẹ.
      const outcome = await prisma.$transaction((tx) =>
        upsertOrderTx(tx, channel, o, feeRate, existing)
      );
      if (outcome.created) {
        result.created++;
        result.itemsCreated += outcome.itemsCreated;
      } else if (outcome.changed) {
        result.updated++;
      } else {
        result.unchanged++; // chỉ điền bù ảnh dòng hàng, Order không đổi
      }
    }
    },
  });
  result.pages += read.pages;
  if (read.truncated) result.truncated = true; // lát này còn trang chưa đọc
  if (read.coveredFromSec !== undefined) result.createCoveredFromSec = read.coveredFromSec;
  if (read.resumes > 0 && opts.pageBudget === undefined) {
    console.log(
      `[TikTok] "${channel.shopName}": lát create_time ${new Date(slice.from * 1000).toISOString()} → ${new Date(slice.to * 1000).toISOString()} vượt ${maxPages} trang — neo lại ${read.resumes} lần, ${read.truncated ? "VẪN CHƯA ĐỦ" : "đã đọc trọn"} (${read.pages} trang)`
    );
  }
  }

  // KIỂM CỬA SỔ (16/09): lượt quét update_time 2 ngày trả về 261/262 đơn — nghi
  // sàn bỏ qua update_time_ge. Ghi min/max update_time của lô so với cửa sổ để
  // đối chiếu; ngoài cửa sổ → cần đổi sang lọc phía Hubsell. Tắt TIKTOK_SHAPE_LOG=0.
  if (opts.byUpdateTime && result.fetched > 0 && process.env.TIKTOK_SHAPE_LOG !== "0") {
    console.log(
      `[TikTok] Cửa sổ update_time ${new Date(fromSec * 1000).toISOString()} → ${new Date(toSec * 1000).toISOString()}: ${result.fetched} đơn, update_time thấp nhất ${windowMinUpdate ? new Date(windowMinUpdate * 1000).toISOString() : "?"}, cao nhất ${windowMaxUpdate ? new Date(windowMaxUpdate * 1000).toISOString() : "?"}`
    );
  }
  if (windowMinUpdate) result.oldestUpdateTime = windowMinUpdate;
  if (byWatermark && result.truncated) {
    // Đọc CŨ → MỚI: phần đã đọc là trọn tới update_time lớn nhất → mốc nước tiến.
    // oldestUpdateTime bỏ đi: mốc vét "phần cũ hơn chưa đọc" chỉ đúng khi đọc mới → cũ.
    result.coveredUpToSec = tiktokAscCoveredUpTo(updateTimesInOrder, true);
    delete result.oldestUpdateTime;
    if (result.coveredUpToSec === undefined) {
      console.warn(
        `[TikTok] "${channel.shopName}": sàn trả update_time KHÔNG tăng dần dù xin sort ASC (${updateTimesInOrder.length} dòng) — lượt cắt không tiến mốc, lượt sau đọc lại`
      );
    }
  }

  return result;
}

/** Cột của đơn đã có cần đọc để lập bản ghi dự kiến (đúng các cột UPDATE có thể ghi). */
export const TIKTOK_EXISTING_SELECT = {
  id: true,
  orderCode: true,
  createdAt: true,
  shippingStatus: true,
  paymentStatus: true,
  totalAmount: true,
  platformSubsidy: true,
  trackingCode: true,
  platformPackageId: true,
  deliveredAt: true,
  carrier: true,
  shippingCarrierName: true,
  buyerNote: true,
  sellerNote: true,
  isSettled: true,
  cancelRequestedAt: true,
  returnStatus: true,
  returnRequestedAt: true,
  // Dấu "đang giữ cho đơn" — KHÔNG phải cột UPDATE ghi; đọc kèm để biết có phải gọi rời kho
  // không mà khỏi tốn thêm câu đọc (kho chuẩn quốc tế mục 14.4).
  stockCommittedAt: true,
  // Hàng đặt trước + hạn gửi (18/12/2026, lib/pre-order.ts).
  shipByAt: true,
  prepDays: true,
  isPreOrder: true,
  // Đơn "Mẫu miễn phí" — chỉ để gắn nhãn (18/12/2026, lib/sample-order.ts).
  isSampleOrder: true,
} satisfies Prisma.OrderSelect;

export type TiktokExistingOrder = Prisma.OrderGetPayload<{ select: typeof TIKTOK_EXISTING_SELECT }>;

/** Các giá trị rút từ payload đơn TikTok mà cả planner lẫn tạo mới cùng dùng. */
function tiktokOrderFields(order: TikTokOrder) {
  const status = tiktokOrderStatus(order);
  const shippingStatus = mapShippingStatus(status);
  return {
    status,
    shippingStatus,
    paymentStatus: status === "UNPAID" ? "UNPAID" : "PAID",
    totalAmount: Number(order.payment?.total_amount ?? 0) || 0,
    trackingCode: order.tracking_number?.trim() || null,
    // Kiện hàng đầu tiên — id cho API in vận đơn/bàn giao (fulfillment packages).
    packageId: order.packages?.[0]?.id?.trim() || null,
    // Trợ giá SÀN lúc đặt đơn (payment.platform_discount — TikTok bù lại phần giảm
    // giá do sàn tài trợ khi giải ngân, cùng nghĩa platform_discount_amount của bản
    // kê) → P&L ước tính real-time; số thật ghi đè khi đối soát. Voucher SHOP
    // KHÔNG ghi: OrderItem.price = sale_price đã trừ giảm giá shop (tránh trừ đôi).
    platformSubsidy: Number(order.payment?.platform_discount ?? 0) || 0,
    // Mốc giao thành công theo SÀN (delivery_time) — chính xác hơn "lúc đồng bộ".
    deliveredAt:
      shippingStatus === ShippingStatus.DELIVERED
        ? order.delivery_time
          ? new Date(order.delivery_time * 1000)
          : new Date()
        : null,
    // Tên PHƯƠNG THỨC + hãng nguyên văn — nguồn bắt hỏa tốc: "Hỏa tốc"/"Giao Trong
    // Ngày" nằm ở delivery_option_name, hãng có thể là J&T giao thường. Ghi ghép
    // "phương thức · hãng" để cùng luật EXPRESS_KEYWORDS với Shopee/Lazada
    // (khảo sát 08/09/2026 — chuỗi VN thật chưa có trong docs, soi log khi nối shop thật).
    carrierName:
      [order.delivery_option_name?.trim(), order.shipping_provider?.trim()]
        .filter(Boolean)
        .join(" · ") || null,
    carrier: carrierFromName(order.shipping_provider),
    // Ghi chú của đơn — giá trị THÔ của sàn (undefined = sàn không trả trường); làm sạch + luật
    // ghi ở lib/order-note.ts.
    buyerNoteRaw: order.buyer_message,
    sellerNoteRaw: order.seller_note,
  };
}

/**
 * Bản ghi dự kiến cho đơn ĐÃ CÓ: chỉ gồm cột mà sàn báo KHÁC giá trị đang lưu.
 * Rỗng = đơn không đổi → tầng gọi không mở giao dịch (12/10/2026). Thuần, không
 * chạm database; giữ nguyên các luật ghi của bản trước:
 *   · đơn đã đối soát: số bản kê là sự thật, không ghi đè platformSubsidy;
 *   · vận đơn / kiện chỉ ghi khi sàn có giá trị (không xóa bằng rỗng);
 *   · mốc giao thành công ghi MỘT lần; hãng chỉ điền khi trống.
 * SYNC_WRITE_ALWAYS=1 → trả đủ cột như trước (đường lui khi nghi so thiếu).
 */
export function planTiktokOrderUpdate(
  existing: TiktokExistingOrder,
  order: TikTokOrder,
  now: Date = new Date()
): Prisma.OrderUpdateInput {
  const f = tiktokOrderFields(order);
  const always = syncWriteAlways();
  const data: Prisma.OrderUpdateInput = {};
  if (always || existing.shippingStatus !== f.shippingStatus) data.shippingStatus = f.shippingStatus;
  // Lát A 29/10/2026: đang giao / đã giao mà sàn hủy (giao thất bại, thất lạc…) = kiện
  // quay đầu → cắm Chờ hàng về ngay trong bản ghi này (../cancelled-after-ship.ts).
  const cancelledReturning = cancelledAfterShipReturnFields(
    existing,
    data.shippingStatus === undefined ? null : f.shippingStatus,
    platformTimeOr(order.cancel_time ?? order.update_time, now)
  );
  if (cancelledReturning) Object.assign(data, cancelledReturning);
  if (always || existing.paymentStatus !== f.paymentStatus) data.paymentStatus = f.paymentStatus;
  if (always || decimalDiffers(existing.totalAmount, f.totalAmount)) data.totalAmount = f.totalAmount;
  // Đơn đã đối soát: số bản kê là sự thật, đồng bộ lô không ghi đè cột tài chính.
  if (!existing.isSettled && (always || decimalDiffers(existing.platformSubsidy, f.platformSubsidy))) {
    data.platformSubsidy = f.platformSubsidy;
  }
  if (f.trackingCode && (always || existing.trackingCode !== f.trackingCode)) data.trackingCode = f.trackingCode;
  if (f.packageId && (always || existing.platformPackageId !== f.packageId)) data.platformPackageId = f.packageId;
  // Mốc GIAO THÀNH CÔNG ghi MỘT lần (Kiểm toán phí sàn rổ #3 đếm từ đây).
  if (f.deliveredAt && !existing.deliveredAt) data.deliveredAt = f.deliveredAt;
  // Điền hãng khi đang trống, sửa khi đang kẹt ở "Hãng khác" — không đè một hãng cụ thể (carrierToWrite).
  const nextCarrier = carrierToWrite(existing.carrier, f.carrier);
  if (nextCarrier) data.carrier = nextCarrier;
  // Tên hãng NGUYÊN VĂN là dữ kiện sàn (nguồn bắt hỏa tốc) — ghi khi khác.
  if (f.carrierName && (always || existing.shippingCarrierName !== f.carrierName)) {
    data.shippingCarrierName = f.carrierName;
  }
  // Ghi chú của đơn (lib/order-note.ts): lời nhắn người mua không xóa bằng rỗng; ghi chú
  // người bán theo đúng sàn, sàn không trả trường thì không đụng.
  const buyerNote = buyerNoteChange(existing.buyerNote, f.buyerNoteRaw, always);
  if (buyerNote !== undefined) data.buyerNote = buyerNote;
  const sellerNote = sellerNoteChange(existing.sellerNote, f.sellerNoteRaw, always);
  if (sellerNote !== undefined) data.sellerNote = sellerNote;
  // Hàng đặt trước + hạn gửi: dữ kiện sàn đóng trên đơn — ghi khi khác, sàn không trả thì không đụng.
  Object.assign(data, preOrderChanges(existing, tiktokPreOrderFields(order, f.status), always));
  // Đơn "Mẫu miễn phí": dấu sàn đóng trên đơn, chỉ để gắn nhãn — sổ cái đơn không đọc cột này.
  const sample = sampleOrderChange(existing.isSampleOrder, tiktokSampleOrderFlag(order), always);
  if (sample !== undefined) data.isSampleOrder = sample;
  // Cờ khách xin hủy hạ khi sàn CHỐT (CANCELLED = đã chấp nhận, DELIVERED = đã giao).
  // Docs nói sang AWAITING_COLLECTION khách hết quyền, nhưng thực tế 23/10 anh Trung
  // gặp khách hủy đơn đã chuẩn bị → không hạ cờ chỉ vì đơn rời Chờ xử lý;
  // cancel-requests.ts (quét sàn) lo trường hợp sàn từ chối / khách rút.
  if (
    existing.cancelRequestedAt &&
    (f.shippingStatus === ShippingStatus.CANCELLED || f.shippingStatus === ShippingStatus.DELIVERED)
  ) {
    Object.assign(data, CLEAR_CANCEL_REQUEST);
  }
  return data;
}

/**
 * Tạo mới hoặc cập nhật MỘT đơn TikTok TRONG một transaction cho trước. Tạo mới
 * thì kèm OrderItem + snapshot giá vốn; đã tồn tại thì chỉ ghi cột KHÁC
 * (planTiktokOrderUpdate) — KHÔNG đụng OrderItem để giữ nguyên snapshot giá vốn.
 *
 * Nhận `tx` từ bên ngoài để webhook có thể GỘP upsert + trừ kho vào cùng một
 * transaction (đảm bảo nguyên tử); luồng đồng bộ lô thì tự bọc `$transaction`
 * và truyền `existing` đã đọc theo lô (không truyền thì tự đọc).
 */
async function upsertOrderTx(
  tx: Prisma.TransactionClient,
  channel: Channel,
  order: TikTokOrder,
  feeRate: number,
  existing?: TiktokExistingOrder | null
): Promise<{ orderId: string; created: boolean; changed: boolean; itemsCreated: number }> {
  const orderCode = order.id;
  const { shippingStatus, paymentStatus, totalAmount, trackingCode, packageId, platformSubsidy, deliveredAt, carrierName, carrier } =
    tiktokOrderFields(order);
  const customerName =
    order.recipient_address?.name?.trim() ||
    [order.recipient_address?.first_name, order.recipient_address?.last_name]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    "Khách TikTok";
  const customerPhone = order.recipient_address?.phone_number?.trim() || null;

  if (existing === undefined) {
    existing = await tx.order.findUnique({
      where: { channelId_orderCode: { channelId: channel.id, orderCode } },
      select: TIKTOK_EXISTING_SELECT,
    });
  }

  if (existing) {
    const data = planTiktokOrderUpdate(existing, order);
    const changed = hasPlannedChanges(data);
    if (changed) {
      await tx.order.update({ where: { id: existing.id }, select: { id: true }, data });
      // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn vừa thành "máy làm được" → đánh thức làn.
      if (touchesAutoArrange(data)) {
        pokeAutoArrangeForOrder(channel, {
          shippingStatus,
          paymentStatus,
          cancelRequested: Boolean(existing.cancelRequestedAt) && !("cancelRequestedAt" in data),
          carrierName: carrierName ?? existing.shippingCarrierName,
          isPreOrder: (data.isPreOrder as boolean | undefined) ?? existing.isPreOrder,
        });
      }
      // Đơn đã chuẩn bị / đang giao mà sàn báo hủy → chuông (23/10 tối).
      if (data.shippingStatus === ShippingStatus.CANCELLED) {
        // Hủy khi kiện chưa rời shop: bỏ ngay cước / phí ước tính từ trước lúc hủy (cancelled-before-ship.ts).
        await clearCancelledBeforeShipEstimateTx(tx, existing.id);
        void notifyOrderCancelledAfterPrepare(channel, orderCode, {
          prevStatus: existing.shippingStatus,
          by: order.cancellation_initiator ?? null,
          reason: order.cancel_reason ?? null,
          returning: data.returnStatus === "AWAITING",
        });
      }
    }
    // RỜI KHO THEO SỰ KIỆN (kho chuẩn quốc tế mục 14.4): sàn báo Đang giao / Đã giao mà đơn còn dấu
    // giữ → ra khỏi bộ đếm ngay trong giao dịch ghi đơn, cho MỌI đường gọi hàm này (webhook, quét
    // lô, làn đọc con trỏ). Chỉ đụng bộ đếm giữ + mốc trên đơn — không đụng sổ, không đẩy sàn —
    // nên không trái quy ước "đồng bộ lô không trừ kho". shipStockTx khóa dòng đơn và tự chống lặp.
    if (existing.stockCommittedAt && hasLeftWarehouse(shippingStatus)) {
      await shipStockTx(tx, existing.id, "PLATFORM");
    }
    if (needsItemImageBackfill(existing.createdAt)) {
      await backfillOrderItemImagesTx(tx, existing.id, aggregateLineItems(order));
    }
    return { orderId: existing.id, created: false, changed, itemsCreated: 0 };
  }

  const lines = aggregateLineItems(order);

  // Nối SKU sàn → sản phẩm gốc (nếu đã liên kết) để snapshot giá vốn & gắn productId.
  // Lấy CẢ dòng chưa liên kết kho: giá vốn khi đó nằm ở cấp SKU sàn (costPrice
  // của ChannelProduct) — khách không nối kho gốc vẫn tính được lãi/lỗ.
  // Tra theo product_id-sku_id trước, seller_sku là đường lui (order-line-keys).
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
      trackingCode,
      platformSubsidy,
      ...(packageId ? { platformPackageId: packageId } : {}),
      ...(deliveredAt ? { deliveredAt } : {}),
      ...(carrier ? { carrier } : {}),
      ...(carrierName ? { shippingCarrierName: carrierName } : {}),
      ...orderNoteCreateFields(order.buyer_message, order.seller_note),
      // Hàng đặt trước + hạn gửi — sàn đóng sẵn trên đơn (lib/pre-order.ts).
      ...tiktokPreOrderFields(order, tiktokOrderStatus(order)),
      // Đơn "Mẫu miễn phí" — chỉ để gắn nhãn (lib/sample-order.ts).
      ...(tiktokSampleOrderFlag(order) ? { isSampleOrder: true } : {}),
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
        // Danh tính thật của dòng = id lá sàn (product-sku); ghi KỂ CẢ khi danh mục chưa có lá — về sau
        // danh mục có là tra được, không phải sửa dòng (docs/MO-HINH-CAY-SAN-PHAM-SAN.md B3, 18/10/2026).
        externalId: mp?.externalId ?? line.externalId,
        productName: line.productName,
        variantName: line.variantName,
        quantity: line.quantity,
        price: line.price,
        originalPrice: line.originalPrice,
        imageUrl: line.imageUrl,
        isPreOrder: line.isPreOrder,
        // Giá riêng của gian, không có thì giá mặc định ở kho; dòng quà 0 đ đã khác món với lá thì giữ 0 (lib/cost-price).
        costPriceAtSale: String(costAtSaleForLine(line, mp)),
      },
    });
  }

  // Chuông + push "đơn mới" (gom đợt; hỏa tốc báo ngay) — chỉ đơn đặt gần đây.
  noteNewOrder({
    ownerId: channel.userId,
    channelId: channel.id,
    shopName: channel.shopName,
    channelName: channel.channelName,
    orderCode,
    totalAmount,
    carrierName: carrierName ?? null,
    placedAt: order.create_time ? new Date(order.create_time * 1000) : null,
  });
  // Tự chuẩn bị hàng chạy theo sự kiện (12/12/2026): đơn mới đủ điều kiện → đánh thức làn.
  pokeAutoArrangeForOrder(channel, {
    shippingStatus,
    paymentStatus,
    cancelRequested: false,
    carrierName,
    isPreOrder: tiktokPreOrderFields(order).isPreOrder,
  });
  return { orderId: created.id, created: true, changed: true, itemsCreated: lines.length };
}

export interface SyncSettlementsOptions {
  maxPages?: number;
  /** Chỉ quét bản kê N ngày gần nhất — worker giờ dùng cửa sổ hẹp. */
  daysBack?: number;
  /**
   * Không có daysBack = BACKFILL toàn bộ: quét từ mốc này (mặc định = ngày tạo
   * đơn TikTok cũ nhất của gian, tối thiểu 01/01/2025) tới nay, theo từng cửa
   * sổ 30 ngày statement_time_ge/lt. Get Statements KHÔNG truyền mốc chỉ trả
   * cửa sổ gần (đối chiếu prod 16/09: T6-T8 trắng dù quét "tất cả").
   */
  since?: Date;
  /** Trần số đơn gom trong RAM trước khi ghi một lô (mặc định SETTLE_FLUSH_ORDERS; test đặt nhỏ). */
  flushOrders?: number;
  /**
   * NẠP LỊCH SỬ theo mốc, pha phí (lát 3.10d, services/history-cursor.ts): MỘT cửa
   * sổ statement_time tường minh [ge, lt) (giây Unix). Có mặt thì thắng daysBack /
   * since. Chỉ bóc các bản kê có statement_time nằm TRONG cửa sổ (tiktokStatementInWindow)
   * — câu hỏi sàn vẫn phải nới mốc cuối 2 ngày, nhưng bản kê ngoài cửa sổ bị bỏ ở phía
   * Hubsell nên các cửa sổ liền nhau không đọc trùng bản kê của nhau.
   */
  window?: { ge: number; lt: number };
}

/**
 * Bản kê có thuộc cửa sổ [ge, lt) không. Bản kê không có statement_time thì KHÔNG
 * loại (không biết xếp vào đâu → thà đọc trùng còn hơn bỏ sót; ghi sao kê idempotent).
 * Thuần — test integrations/__tests__/tiktok-settlements.test.ts.
 */
export function tiktokStatementInWindow(
  st: { statement_time?: number },
  w: { ge: number; lt: number }
): boolean {
  if (st.statement_time === undefined || st.statement_time === null) return true;
  return st.statement_time >= w.ge && st.statement_time < w.lt;
}

export interface SyncSettlementsResult {
  statements: number; // số bản kê quét qua
  transactions: number; // số dòng giao dịch đọc được
  /** Số LƯỢT ghi sao kê đơn (đơn có dòng ở hai lô ghi khác nhau đếm hai lần — chỉ để log/toast). */
  ordersUpdated: number;
  /** Đơn có dòng trên bản kê nhưng số trùng dòng đang lưu → không ghi (20/11/2026). */
  ordersUnchanged: number;
  /** Mã đơn trên bản kê chưa có trong Hubsell, đếm theo lô (mã gặp ở hai lô đếm hai lần). */
  ordersNotFound: number;
  unlinked: number; // dòng cấp shop không gắn đơn (phạt, ship mẫu, nạp ví ads…)
  windows: number; // số cửa sổ thời gian đã quét
  pages: number;
  /** Tổng lượt gọi sàn của lượt này: trang danh sách bản kê + trang giao dịch (lát 3.10d dùng để chỉnh bề rộng cửa sổ). */
  apiCalls: number;
  /** Số bản kê đọc giao dịch chạm trần trang — phần dòng còn lại của bản kê đó CHƯA đọc. */
  statementsTruncated: number;
}

const SETTLE_WINDOW_DAYS = 30;
/**
 * Trần số đơn gom trong RAM trước khi ghi một lô sao kê (21/10/2026, sự cố OOM
 * Bella Look). 20.000 ≈ cửa sổ 7 ngày của gian 3.000 đơn/ngày — mức lượt nhịp
 * giờ đã chạy được trên gói Starter 512 MB. Đổi bằng env TIKTOK_SETTLE_FLUSH_ORDERS.
 */
const SETTLE_FLUSH_ORDERS = Math.max(1, Number(process.env.TIKTOK_SETTLE_FLUSH_ORDERS) || 20_000);
/** API Finance 202501/202507 chỉ có dữ liệu từ 01/01/2025 (epoch giây) — mốc dùng chung với payouts.ts. */
export const SETTLE_BACKFILL_FLOOR = Date.UTC(2025, 0, 1) / 1000;

/** Các bản kê mà sao kê ĐANG LƯU của đơn được dựng từ đó (số ước tính → chưa có). */
function storedStatementIds(
  row: { estimated: boolean; statementId: string | null; statementIds: string[] } | null
): string[] {
  if (!row || row.estimated) return [];
  // Dòng ghi trước 02/10/2026 chưa có danh sách — chỉ biết bản kê ghi sau cùng.
  if (row.statementIds.length > 0) return row.statementIds;
  return row.statementId ? [row.statementId] : [];
}

/**
 * Kéo bản kê giải ngân THẬT (Finance API 202501, có breakdown đặt tên) và ghi
 * cho từng Order: sao kê chi tiết TiktokOrderSettlement (số có dấu) + cột gộp
 * GĐ2 (isSettled/actualPayout/phí…). Sao kê của đơn luôn là TỔNG mọi dòng ở mọi
 * bản kê có đơn đó (quy tắc ở ../settlement-merge.ts) — chạy lại, chạy cửa sổ hẹp
 * hay rộng đều ra đúng một kết quả.
 */
export async function syncTiktokSettlements(
  channel: Channel,
  opts: SyncSettlementsOptions = {}
): Promise<SyncSettlementsResult> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const nowSec = Math.floor(Date.now() / 1000);

  // Cửa sổ quét: nhịp giờ = [now − daysBack, now]; backfill = từng lát 30 ngày.
  const windows: { ge: number; lt: number }[] = [];
  if (opts.window) {
    windows.push({ ge: opts.window.ge, lt: opts.window.lt });
  } else if (opts.daysBack) {
    windows.push({ ge: nowSec - opts.daysBack * 86_400, lt: nowSec });
  } else {
    let start = opts.since ? Math.floor(opts.since.getTime() / 1000) : undefined;
    if (!start) {
      const oldest = await prisma.order.findFirst({
        where: { channelId: channel.id },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      });
      start = oldest ? Math.floor(oldest.createdAt.getTime() / 1000) : nowSec - 90 * 86_400;
    }
    start = Math.max(start, SETTLE_BACKFILL_FLOOR);
    for (let ge = start; ge < nowSec; ge += SETTLE_WINDOW_DAYS * 86_400) {
      windows.push({ ge, lt: Math.min(ge + SETTLE_WINDOW_DAYS * 86_400, nowSec + 60) });
    }
  }

  let stShapeLogged = false;
  let txShapeLogged = false;
  const result: SyncSettlementsResult = {
    statements: 0,
    transactions: 0,
    ordersUpdated: 0,
    ordersUnchanged: 0,
    ordersNotFound: 0,
    unlinked: 0,
    windows: windows.length,
    pages: 0,
    apiCalls: 0,
    statementsTruncated: 0,
  };

  // GHI THEO LÔ, TRẦN SỐ ĐƠN GIỮ TRONG RAM (21/10/2026). Trước đó gom mọi dòng
  // của cùng đơn TRONG MỘT CỬA SỔ 30 ngày rồi ghi một lượt (22/09: đủ cho gian
  // ~185 đơn/ngày). Gian Bella Look (nối 20/10, ~3.100 dòng bản kê/ngày) làm một
  // cửa sổ ≈ 94.000 dòng kèm breakdown → worker Render hết heap 8 lần/đêm, sập
  // TRƯỚC câu UPDATE hạ cờ backfill nên lượt sau làm lại y hệt (vòng lặp sập).
  // Nay: vẫn gom theo đơn (ORDER + REFUND + điều chỉnh cùng đơn về một chỗ; hai
  // bản kê khác ngày trong cùng lô vẫn về một chỗ), nhưng cứ hết MỘT bản kê mà
  // lô đã ≥ flushOrders đơn thì ghi lô rồi bỏ; hết cửa sổ ghi nốt. Đơn có dòng ở
  // bản kê NGOÀI lô đang ghi (bản kê đã ghi từ lượt trước, lô trước hay cửa sổ
  // trước của chính lượt này) → planSettlementWrite bảo đọc lại dòng của đơn ở
  // các bản kê đó (fetchOrderLinesFromStatements) rồi cộng chung mới ghi — cùng
  // đường đã có từ 02/10, số y hệt cách gom cả cửa sổ. Mảnh đã biết của đơn đọc
  // từ DB (statementIds — lô trước của chính lượt này vừa ghi cũng nằm đó) nên
  // KHÔNG giữ gì giữa các lô: RAM không phụ thuộc cỡ gian. Gian thường (một cửa
  // sổ < trần) không đổi hành vi.
  const flushOrders = Math.max(1, opts.flushOrders ?? SETTLE_FLUSH_ORDERS);
  const auth = { accessToken, shopCipher };
  const tally = { merged: 0, incomplete: 0 };
  // Cửa sổ nới mốc cuối 2 ngày nên có thể chồng lấn → mỗi bản kê chỉ bóc MỘT lần.
  const seenStatements = new Set<string>();
  let byOrder: SettlementBatch = new Map();

  for (const w of windows) {
    let stPageToken: string | undefined;
    let stPages = 0;
    do {
      const list = await fetchSettlements({
        accessToken,
        shopCipher,
        statementTimeGe: w.ge,
        // ĐỐI CHIẾU THẬT 16/09: statement_time_lt = now làm sàn BỎ bản kê mới
        // nhất (sinh 00:00 UTC hôm nay, đã SETTLED) — sàn so mốc với CUỐI kỳ
        // của bản kê (docs: "lt = any time on Oct 11" cho bản kê tới Oct 10).
        // Nới thêm 2 ngày; trùng lặp giữa cửa sổ đã có seenStatements chặn.
        statementTimeLt: w.lt + 2 * 86_400,
        pageSize: PAGE_SIZE,
        pageToken: stPageToken,
      });
      result.pages++;
      result.apiCalls++;
      stPages++;

      for (const st of list.statements ?? []) {
        if (seenStatements.has(st.id)) continue;
        // Cửa sổ tường minh (nạp lịch sử theo mốc): bản kê ngoài cửa sổ để lượt của cửa sổ kia đọc.
        if (opts.window && !tiktokStatementInWindow(st, opts.window)) continue;
        seenStatements.add(st.id);
        result.statements++;
        if (!stShapeLogged) {
          stShapeLogged = true;
          logShape("bản kê (statements)", st);
        }

        let txPageToken: string | undefined;
        let txPages = 0;
        do {
          const txData = await fetchStatementTransactionsV2({
            accessToken,
            shopCipher,
            statementId: st.id,
            pageSize: 100,
            pageToken: txPageToken,
          });
          txPages++;
          result.apiCalls++;
          const lines = txData.transactions ?? [];
          if (!txShapeLogged && lines[0]) {
            txShapeLogged = true;
            logShape("giao dịch bản kê 202501", lines[0]);
            // Tên trường phí/thuế THẬT khác 0 của dòng ORDER đầu tiên — đối
            // chiếu bảng mapping (tắt TIKTOK_SHAPE_LOG=0 khi xong).
            const orderLine = lines.find((l) => l.type === "ORDER") ?? lines[0];
            if (process.env.TIKTOK_SHAPE_LOG !== "0") {
              console.log(`[TikTok] Phí/thuế thật dòng ${orderLine.order_id ?? "?"}: ${describeTiktokFeeTax(orderLine)}`);
            }
          }
          const { byOrder: grouped, unlinked } = groupTiktokLinesByOrder(lines);
          result.unlinked += unlinked;
          for (const [orderId, ls] of grouped) {
            result.transactions += ls.length;
            const acc = byOrder.get(orderId) ?? { lines: [], statementIds: new Set<string>() };
            acc.lines.push(...ls);
            // Mốc QUYẾT TOÁN = thời điểm bản kê (statement_time), không phải ngày tạo đơn.
            acc.time = st.statement_time ?? st.payment_time ?? acc.time;
            acc.statementId = st.id;
            acc.statementIds.add(st.id);
            byOrder.set(orderId, acc);
          }
          txPageToken = txData.next_page_token || undefined;
        } while (txPageToken && txPages < maxPages);
        if (txPageToken) {
          // Bản kê còn trang giao dịch CHƯA đọc (trần maxPages × 100 dòng). Trước 21/12/2026 chỗ
          // này im lặng. Chưa sửa cách đọc (cần đo gian trên ~5.000 dòng bản kê / ngày) — nhưng
          // không được im: đếm + báo cùng từ khóa "CHƯA ĐỦ" để lọc trên Render Logs.
          result.statementsTruncated++;
          console.warn(
            `[TikTok] Đối soát "${channel.shopName}" (${channel.id}): bản kê ${st.id} CHƯA ĐỦ — dừng ở ${txPages} trang giao dịch, phần dòng còn lại chưa đọc`
          );
        }

        // Chỉ cắt lô ở RANH BẢN KÊ: mọi dòng của một đơn trong cùng bản kê luôn
        // nằm chung một lô (một bản kê ≤ maxPages × 100 dòng, nhỏ so với trần).
        if (byOrder.size >= flushOrders) {
          await flushSettlementBatch(channel, auth, byOrder, maxPages, result, tally);
          byOrder = new Map();
        }
      }

      stPageToken = list.next_page_token || undefined;
    } while (stPageToken && stPages < maxPages);

    // Hết cửa sổ: ghi nốt lô đang dở.
    await flushSettlementBatch(channel, auth, byOrder, maxPages, result, tally);
    byOrder = new Map();
  }
  const { merged, incomplete } = tally;

  if (result.ordersNotFound > 0 || result.unlinked > 0 || merged > 0 || incomplete > 0) {
    console.log(
      `[TikTok] Đối soát "${channel.shopName}": ${result.ordersUpdated} đơn ghi số thật, ${result.ordersNotFound} mã đơn trên bản kê chưa có trong Hubsell, ${result.unlinked} dòng cấp shop không gắn đơn (${result.statements} bản kê / ${result.windows} cửa sổ` +
        `${merged > 0 ? `, ${merged} đơn cộng thêm dòng từ bản kê ngoài lô` : ""}` +
        `${incomplete > 0 ? `, ${incomplete} đơn CHƯA cộng được bản kê cũ` : ""})`
    );
  }

  return result;
}

/**
 * Cột gộp trên Order mà bản kê THẬT ghi — đọc sẵn để so trước khi ghi. `satisfies`
 * buộc đủ mọi cột của TiktokOrderCols: thêm cột mới mà quên ở đây là tsc báo đỏ
 * (còn nếu vẫn lọt thì rowDiffers coi "thiếu khóa" = khác → ghi như cũ, không sai số).
 */
const SETTLED_ORDER_COLS = {
  fixedFee: true,
  paymentFee: true,
  serviceFee: true,
  affiliateFee: true,
  adWalletTopup: true,
  sellerVoucher: true,
  platformSubsidy: true,
  shippingFeeQuoted: true,
  shippingFeeActual: true,
  shipSubsidyPlatform: true,
  shipSubsidyShop: true,
  shippingFeeDiff: true,
  taxWithheld: true,
  refundedAmount: true,
  actualPayout: true,
} as const satisfies Record<keyof TiktokOrderCols, true>;

/**
 * Cột đọc sẵn của một đơn cho CẢ HAI luồng (bản kê thật + số ước tính): đủ để xét điều kiện
 * (đã quyết toán, hủy trước khi giao) và so mọi cột sắp ghi. Dùng chung một bộ cột để câu đọc
 * theo lô chỉ có một dạng.
 */
const SETTLED_ORDER_SELECT = {
  id: true,
  orderCode: true, // khóa ghép dòng đọc theo lô với mã đơn trên bản kê
  shippingDisputeStatus: true,
  isSettled: true,
  settledAt: true,
  shippingStatus: true,
  returnStatus: true,
  trackingCode: true,
  expectedPayout: true,
  ...SETTLED_ORDER_COLS,
  tiktokSettlement: true,
} as const satisfies Prisma.OrderSelect;

type SettledOrderRow = Prisma.OrderGetPayload<{ select: typeof SETTLED_ORDER_SELECT }>;

/** Cột kiểu enum: SQL thô phải ép về chữ để nhận đúng giá trị như Prisma trả. */
const SETTLED_ORDER_ENUM_COLS = new Set(["shippingDisputeStatus", "shippingStatus", "returnStatus"]);
const SETTLED_ORDER_SQL_COLS = Prisma.raw(
  Object.keys(SETTLED_ORDER_SELECT)
    .filter((k) => k !== "tiktokSettlement")
    .map((k) => (SETTLED_ORDER_ENUM_COLS.has(k) ? `"${k}"::text AS "${k}"` : `"${k}"`))
    .join(", ")
);

/**
 * Đọc đơn + bản kê đang lưu của một lô mã đơn (24/12/2026) — trước đó mỗi đơn một đến hai câu,
 * ~35 nghìn đơn / giờ trên prod. Hai câu SQL thô, mỗi câu MỘT tham số mảng: chữ câu lệnh cố định
 * dù lô dài ngắn thế nào. Viết bằng `in: [...]` của Prisma thì mỗi độ dài lô là một câu khác, lấn
 * bộ nhớ 100 câu của kết nối và làm phình pg_stat_statements. Prod 24/12: kế hoạch chung của cả
 * hai câu là Index Scan (Order_channelId_orderCode_key, tiktok_order_settlements_orderId_key).
 * Bảng bản kê không có cột nào đổi tên (@map) nên SELECT * trả đúng tên trường của Prisma.
 */
async function readOrdersWithSettlement(channelId: string, orderCodes: string[]): Promise<Map<string, SettledOrderRow>> {
  const map = new Map<string, SettledOrderRow>();
  if (orderCodes.length === 0) return map;
  const orders = await prisma.$queryRaw<Omit<SettledOrderRow, "tiktokSettlement">[]>`
    SELECT ${SETTLED_ORDER_SQL_COLS} FROM "Order"
    WHERE "channelId" = ${channelId} AND "orderCode" = ANY(${orderCodes}::text[])`;
  if (orders.length === 0) return map;
  const settlements = await prisma.$queryRaw<NonNullable<SettledOrderRow["tiktokSettlement"]>[]>`
    SELECT * FROM "tiktok_order_settlements" WHERE "orderId" = ANY(${orders.map((o) => o.id)}::text[])`;
  const byOrderId = new Map(settlements.map((s) => [s.orderId, s]));
  for (const o of orders) map.set(o.orderCode, { ...o, tiktokSettlement: byOrderId.get(o.id) ?? null });
  return map;
}

/**
 * Dòng đang lưu của một đơn, đọc sẵn để so trước khi ghi. rowDiffers coi cột thiếu là
 * "khác" → sót cột thì ghi thừa chứ không bỏ sót số.
 */
type StoredSettlement = {
  order: Record<string, unknown>;
  settlement: SettledOrderRow["tiktokSettlement"];
};

/** Số đơn đọc mỗi lô (dòng bản kê rộng nên không lấy lô lớn hơn). */
const SETTLED_READ_CHUNK = 100;

type SettlementAcc = { lines: TikTokTxBreakdown[]; time?: number; statementId?: string; statementIds: Set<string> };
/** Một lô: mã đơn → mọi dòng của đơn đã gom từ các bản kê đang đọc. */
type SettlementBatch = Map<string, SettlementAcc>;

/**
 * Áp số quyết toán của MỘT LÔ đơn vào từng Order đã đồng bộ về trước đó; nơi
 * gọi bỏ lô sau khi hàm trả về. Mảnh đã biết của đơn đọc từ DB
 * (TiktokOrderSettlement.statementIds — lô trước của chính lượt này vừa ghi
 * cũng nằm đó), nên giữa các lô không giữ gì trong RAM.
 */
async function flushSettlementBatch(
  channel: Channel,
  auth: { accessToken: string; shopCipher: string },
  byOrder: SettlementBatch,
  maxPages: number,
  result: SyncSettlementsResult,
  tally: { merged: number; incomplete: number }
): Promise<void> {
  if (byOrder.size === 0) return;
  // (a) Đọc đơn + các bản kê sao kê đang lưu được dựng từ đó → quyết định ghi.
  const pending: {
    orderCode: string;
    order: { id: string; shippingDisputeStatus: ShippingDisputeStatus };
    stored: StoredSettlement;
    acc: SettlementAcc;
    plan: SettlementWritePlan;
  }[] = [];
  const wantedByStatement = new Map<string, Set<string>>(); // bản kê cũ → các mã đơn cần đọc lại
  // Cùng MỘT lượt đọc này vừa quyết định cách ghi (statementIds) vừa là "dòng
  // đang lưu" để so trước khi ghi (20/11/2026) — không thêm câu đọc nào. Đọc theo
  // lô: mọi câu đọc của bước (a) xong trước câu ghi đầu tiên ở (c), mỗi mã đơn chỉ
  // có một lần trong byOrder → số thấy được y như đọc từng đơn.
  const entries = [...byOrder];
  let rows = new Map<string, SettledOrderRow>();
  for (let i = 0; i < entries.length; i++) {
    const [orderCode, acc] = entries[i];
    if (i % SETTLED_READ_CHUNK === 0) {
      const chunk = entries.slice(i, i + SETTLED_READ_CHUNK).map(([code]) => code);
      rows = await readOrdersWithSettlement(channel.id, chunk);
    }
    const order = rows.get(orderCode);
    if (!order) {
      result.ordersNotFound++;
      continue;
    }
    const known = storedStatementIds(order.tiktokSettlement);
    const plan = planSettlementWrite(known, acc.statementIds);
    if (plan.action === "skip") continue;
    if (plan.action === "merge") {
      for (const id of plan.missing) {
        const set = wantedByStatement.get(id);
        if (set) set.add(orderCode);
        else wantedByStatement.set(id, new Set([orderCode]));
      }
    }
    const { tiktokSettlement, ...orderCols } = order;
    pending.push({ orderCode, order, stored: { order: orderCols, settlement: tiktokSettlement }, acc, plan });
  }

  // (b) Đọc lại các bản kê cũ MỘT lượt cho mọi đơn cần cộng (mỗi bản kê một lần).
  const older =
    wantedByStatement.size > 0
      ? await fetchOrderLinesFromStatements(auth, wantedByStatement, maxPages)
      : null;

  // (c) Ghi.
  for (const { orderCode, order, stored, acc, plan } of pending) {
    let lines = acc.lines;
    if (plan.action === "merge") {
      const prevLines: TikTokTxBreakdown[] = [];
      let complete = true;
      for (const id of plan.missing) {
        const found = older?.lines.get(id)?.get(orderCode) ?? [];
        // Bản kê cũ đọc không trọn, hoặc không còn dòng nào của đơn → KHÔNG ghi
        // nửa chừng (thà giữ sao kê cũ còn hơn mất dòng); lượt sau thử lại.
        if (older?.unavailable.has(id) || found.length === 0) complete = false;
        prevLines.push(...found);
      }
      if (!complete) {
        tally.incomplete++;
        console.warn(
          `[TikTok] Đối soát "${channel.shopName}": đơn ${orderCode} có dòng ở bản kê mới nhưng không đọc lại đủ bản kê cũ [${plan.missing.join(",")}] — giữ sao kê đang lưu`
        );
        continue;
      }
      lines = [...prevLines, ...lines];
      tally.merged++;
    }
    // Sàn không trả mốc bản kê (hiếm): giữ mốc quyết toán ĐANG LƯU của bản kê thật
    // thay vì "bây giờ" — không thì mỗi lượt giờ mốc lại trôi và đơn bị ghi lại mãi.
    const keptSettledAt =
      stored.settlement && !stored.settlement.estimated ? stored.settlement.settledAt : null;
    const settledAt = acc.time ? new Date(acc.time * 1000) : keptSettledAt ?? new Date();
    const writes = await writeTiktokSettlement(
      order,
      lines,
      { estimated: false, settledAt, statementId: acc.statementId, statementIds: plan.all },
      stored
    );
    if (writes > 0) result.ordersUpdated++;
    else result.ordersUnchanged++;
  }
}

/**
 * Dòng giao dịch của các đơn cho trước nằm trong các bản kê CŨ (ngoài cửa sổ
 * đang quét) — mỗi bản kê đọc MỘT lần cho mọi đơn cần nó. Đọc lại qua API thay
 * vì giữ dòng cũ trong RAM / database: ca này hiếm (hoàn / điều chỉnh rơi vào
 * bản kê khác với dòng bán) nên tốn vài call, còn dung lượng thì bằng 0.
 * Bản kê lỗi hoặc đọc chưa hết trang → nằm trong `unavailable`, nơi gọi không
 * được ghi các đơn phụ thuộc vào nó.
 */
async function fetchOrderLinesFromStatements(
  auth: { accessToken: string; shopCipher: string },
  wantedByStatement: Map<string, Set<string>>,
  maxPages: number
): Promise<{ lines: Map<string, Map<string, TikTokTxBreakdown[]>>; unavailable: Set<string> }> {
  const lines = new Map<string, Map<string, TikTokTxBreakdown[]>>();
  const unavailable = new Set<string>();
  for (const [statementId, wanted] of wantedByStatement) {
    const byOrder = new Map<string, TikTokTxBreakdown[]>();
    try {
      let pageToken: string | undefined;
      let pages = 0;
      do {
        const data = await fetchStatementTransactionsV2({
          ...auth,
          statementId,
          pageSize: 100,
          pageToken,
        });
        pages++;
        for (const t of data.transactions ?? []) {
          const code = t.order_id || t.adjustment_order_id;
          if (!code || !wanted.has(code)) continue;
          const list = byOrder.get(code);
          if (list) list.push(t);
          else byOrder.set(code, [t]);
        }
        pageToken = data.next_page_token || undefined;
      } while (pageToken && pages < maxPages);
      if (pageToken) unavailable.add(statementId);
    } catch (err) {
      unavailable.add(statementId);
      console.warn(`[TikTok] Không đọc lại được bản kê ${statementId}:`, (err as Error).message);
    }
    lines.set(statementId, byOrder);
  }
  return { lines, unavailable };
}

/**
 * Ghi bản kê của MỘT đơn: sao kê chi tiết (có dấu) + cột gộp Order. Dùng cho
 * cả bản kê đã quyết toán (estimated=false: đặt isSettled/settledAt) và số ước
 * tính unsettled (estimated=true: KHÔNG đụng isSettled, ghi expectedPayout làm
 * mẫu số Kiểm toán phí sàn như Shopee).
 */
/**
 * Trả về số đã ghi (0–2: bản kê chi tiết, cột gộp Order). SO VỚI DÒNG ĐANG LƯU
 * TRƯỚC KHI GHI — số không đổi thì không UPSERT/UPDATE. `stored` = dòng nơi gọi vừa
 * đọc theo lô (24/12/2026), hàm này không tự đọc database:
 *   · Bản kê ƯỚC TÍNH (unsettled, mỗi giờ mọi đơn chưa quyết toán 45 ngày): so từ
 *     lát B 12/10/2026.
 *   · Bản kê THẬT (20/11/2026): trước đó nhánh này ghi vô điều kiện với giả định "một
 *     lần mỗi đơn", nhưng lượt đối soát giờ đọc lại bản kê 7 ngày nên mỗi đơn bị ghi
 *     lại ~21 lần/ngày (prod 20/11: 826 nghìn upsert/ngày trên 38.641 đơn), và trigger
 *     sổ cái trên bảng bản kê không có WHEN nên mỗi lần ghi kéo sổ cái tính lại
 *     (docs/BANG-THONG-WORKER-CO-VIEC-THI-GOI.md mục 8).
 * Đường lui chung: SYNC_WRITE_ALWAYS=1.
 */
async function writeTiktokSettlement(
  order: { id: string; shippingDisputeStatus: ShippingDisputeStatus },
  lines: TikTokTxBreakdown[],
  meta: {
    estimated: boolean;
    settledAt?: Date;
    statementId?: string;
    /** MỌI bản kê có dòng của đơn đã cộng vào sao kê này (bản kê thật). */
    statementIds?: string[];
    estimatedSettlementAt?: Date | null;
    unsettledReason?: string | null;
    /** Đơn hủy khi kiện chưa rời shop → số ước tính của sàn không có giá trị, ghi 0 (cancelled-before-ship.ts). */
    cancelledBeforeShip?: boolean;
  },
  stored: StoredSettlement,
  /** checkOnly = chỉ trả số lượt SẼ ghi, không ghi và không in cảnh báo. */
  opts: { checkOnly?: boolean } = {}
): Promise<number> {
  const mapped = mapTiktokBreakdownToSettlement(lines);
  const { detail, order: cols } =
    meta.estimated && meta.cancelledBeforeShip ? cancelledBeforeShipSettlement(mapped.detail) : mapped;
  // Giá trong giỏ của computePnlRow tin đẳng thức revenue_amount(ORDER) = giá gốc
  // + chiết khấu NBH (29/10/2026). Lệch quá 1đ = bản kê có dòng lạ → cảnh báo
  // kèm mã đơn sàn để đọc payload thô; số vẫn ghi nguyên như sàn trả.
  const identityGap = tiktokRevenueIdentityGap(lines);
  if (!opts.checkOnly && identityGap !== null && Math.abs(identityGap) > 1) {
    console.warn(
      `[TikTok] Bản kê đơn ${lines[0]?.order_id ?? lines[0]?.adjustment_order_id ?? order.id}: revenue_amount dòng ORDER lệch (giá gốc + chiết khấu NBH) ${identityGap}đ — giá trong giỏ ở Lãi/Lỗ có thể sai, đọc payload thô`
    );
  }
  const detailData = {
    ...detail,
    estimated: meta.estimated,
    statementId: meta.statementId ?? null,
    statementIds: meta.estimated ? [] : meta.statementIds ?? (meta.statementId ? [meta.statementId] : []),
    estimatedSettlementAt: meta.estimatedSettlementAt ?? null,
    unsettledReason: meta.unsettledReason ?? null,
    settledAt: meta.estimated ? null : meta.settledAt ?? null,
  };
  const orderData = {
    ...cols,
    ...(meta.estimated
      ? { expectedPayout: cols.actualPayout }
      : { isSettled: true, settledAt: meta.settledAt ?? new Date() }),
    // Phần ship shop chịu trên TikTok là CHÍNH SÁCH (phí ship người bán /
    // SFP), không phải sàn trừ nhầm → giữ làm chi phí trong P&L nhưng
    // không đưa vào rổ "Truy thu phí ship" (chỉ đổi khi còn CHO_KHIEU_NAI —
    // seller đã bấm khiếu nại thì tôn trọng).
    ...(!meta.estimated &&
    cols.shippingFeeDiff > 0 &&
    order.shippingDisputeStatus === ShippingDisputeStatus.CHO_KHIEU_NAI
      ? { shippingDisputeStatus: ShippingDisputeStatus.DA_DOI_SOAT }
      : {}),
  };

  let writeDetail = true;
  let writeOrder = true;
  if (!syncWriteAlways()) {
    writeDetail = rowDiffers(stored.settlement as Record<string, unknown> | null, detailData);
    writeOrder = rowDiffers(stored.order, orderData);
  }
  if (opts.checkOnly) return (writeDetail ? 1 : 0) + (writeOrder ? 1 : 0);

  if (writeDetail) {
    // Cột JSON nullable: Prisma không nhận null trần → DbNull. Việc SO với dòng đang lưu ở trên dùng null
    // trần (rowDiffers coi null = null); đừng đưa DbNull vào detailData kẻo mọi dòng bị coi là khác và ghi lại.
    const detailWrite = { ...detailData, shipOtherDetail: detailData.shipOtherDetail ?? Prisma.DbNull };
    await prisma.tiktokOrderSettlement.upsert({
      where: { orderId: order.id },
      select: { orderId: true },
      create: { orderId: order.id, ...detailWrite },
      update: detailWrite,
    });
  }
  if (writeOrder) {
    await prisma.order.update({ where: { id: order.id }, select: { id: true }, data: orderData });
  }
  return (writeDetail ? 1 : 0) + (writeOrder ? 1 : 0);
}

export interface SyncUnsettledOptions {
  maxPages?: number;
  /** Chỉ đơn tạo trong N ngày gần nhất (search_time_ge) — mặc định 45. */
  daysBack?: number;
}

export interface SyncUnsettledResult {
  transactions: number;
  /** Đơn có số ước tính KHÁC số đang lưu → đã ghi. */
  ordersUpdated: number;
  /** Đơn sàn trả đúng số đang lưu → không ghi (lát B 12/10/2026). */
  ordersUnchanged: number;
  ordersNotFound: number;
  skippedSettled: number; // đơn đã có bản kê thật → không cho số ước tính ghi đè
  unlinked: number;
  pages: number;
}

/**
 * SỐ ƯỚC TÍNH CỦA CHÍNH SÀN cho đơn CHƯA quyết toán (Get Unsettled Transactions
 * 202507) → cùng bộ cột với bản kê thật, isSettled giữ false làm nhãn "chờ đối
 * soát". Cùng vai trò syncShopeePendingEscrowEstimates — không tự ước % phí.
 */
export async function syncTiktokUnsettledEstimates(
  channel: Channel,
  opts: SyncUnsettledOptions = {}
): Promise<SyncUnsettledResult> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const nowSec = Math.floor(Date.now() / 1000);
  const searchTimeGe = Math.max(nowSec - (opts.daysBack ?? 45) * 86_400, SETTLE_BACKFILL_FLOOR);

  const result: SyncUnsettledResult = {
    transactions: 0,
    ordersUpdated: 0,
    ordersUnchanged: 0,
    ordersNotFound: 0,
    skippedSettled: 0,
    unlinked: 0,
    pages: 0,
  };
  let shapeLogged = false;
  const byOrder = new Map<string, TikTokTxBreakdown[]>();

  // THANG DỰ PHÒNG tham số: lượt chạy thật 16/09 trả 36009003 "Internal error"
  // (docs unsettled còn mới, mẫu query ghi sort_field lạ). Trang đầu thử lần
  // lượt: đủ ge+lt → chỉ ge → không lọc thời gian; biến thể nào qua được thì
  // giữ cho các trang sau và ghi log để soi.
  // Lượt thật 16/09 (and.not.or): gửi cả search_time_ge + search_time_lt → sàn
  // báo 36009003 "Internal error"; CHỈ search_time_ge thì chạy (payload est_*
  // đúng docs). Thứ tự thử: ge → ge+lt → không lọc. Trang sau bị 36009003 thì
  // thử lại tối đa 2 lần rồi DỪNG ÊM (giữ số đã lấy), không ném lỗi.
  const variants: { label: string; ge?: number; lt?: number; sortOrder?: "ASC" | "DESC"; pageSize?: number }[] = [
    { label: "ge", ge: searchTimeGe },
    { label: "ge+lt", ge: searchTimeGe, lt: nowSec },
    { label: "không lọc thời gian" },
    { label: "ge, size 20, sort mặc định", ge: searchTimeGe, pageSize: 20, sortOrder: undefined },
  ];
  let variantIdx = 0;
  let pageToken: string | undefined;
  let truncated = false;
  do {
    let data: Awaited<ReturnType<typeof fetchUnsettledTransactions>> | undefined;
    if (!pageToken) {
      for (; variantIdx < variants.length; variantIdx++) {
        const v = variants[variantIdx];
        try {
          data = await fetchUnsettledTransactions({
            accessToken,
            shopCipher,
            searchTimeGe: v.ge,
            searchTimeLt: v.lt,
            pageSize: v.pageSize ?? 100,
            sortOrder: "sortOrder" in v ? v.sortOrder : "DESC",
          });
          if (variantIdx > 0) {
            console.log(`[TikTok] Unsettled "${channel.shopName}": dùng biến thể tham số "${v.label}"`);
          }
          break;
        } catch (err) {
          const msg = (err as Error).message;
          // Chỉ đổi biến thể khi sàn báo lỗi nội bộ; lỗi khác (rate limit,
          // token…) ném ra để nơi gọi ghi nhận.
          if (!msg.includes("36009003") || variantIdx === variants.length - 1) throw err;
          console.warn(`[TikTok] Unsettled "${channel.shopName}": biến thể "${v.label}" bị 36009003, thử biến thể kế`);
        }
      }
    } else {
      const v = variants[variantIdx];
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          data = await fetchUnsettledTransactions({
            accessToken,
            shopCipher,
            searchTimeGe: v.ge,
            searchTimeLt: v.lt,
            pageSize: v.pageSize ?? 100,
            sortOrder: "sortOrder" in v ? v.sortOrder : "DESC",
            pageToken,
          });
          break;
        } catch (err) {
          const msg = (err as Error).message;
          if (!msg.includes("36009003")) throw err;
          if (attempt === 2) {
            truncated = true;
            console.warn(
              `[TikTok] Unsettled "${channel.shopName}": trang ${result.pages + 1} bị 36009003 sau 3 lần, dừng — giữ ${result.transactions} dòng đã lấy`
            );
          } else {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          }
        }
      }
    }
    if (!data) break;
    result.pages++;
    const lines = data.transactions ?? [];
    if (!shapeLogged && lines[0]) {
      shapeLogged = true;
      logShape("giao dịch chưa quyết toán 202507", lines[0]);
      // Tên + giá trị phí/thuế THẬT của dòng ORDER đầu tiên — 29/10/2026 cột "Phí
      // khác" ước tính ≈ 5,5 % doanh thu (= phí giao dịch) và TNCN 0 ở and.not.or:
      // cần tên trường thật của bản ước tính để đặt cột (tắt TIKTOK_SHAPE_LOG=0 khi xong).
      const orderLine = lines.find((l) => (l.type ?? "ORDER") === "ORDER") ?? lines[0];
      if (process.env.TIKTOK_SHAPE_LOG !== "0") {
        console.log(`[TikTok] Phí/thuế ước tính dòng ${orderLine.order_id ?? "?"}: ${describeTiktokFeeTax(orderLine)}`);
      }
    }
    const { byOrder: grouped, unlinked } = groupTiktokLinesByOrder(lines);
    result.unlinked += unlinked;
    for (const [orderId, ls] of grouped) {
      result.transactions += ls.length;
      byOrder.set(orderId, [...(byOrder.get(orderId) ?? []), ...ls]);
    }
    pageToken = data.next_page_token || undefined;
  } while (pageToken && !truncated && result.pages < maxPages);

  // Đọc theo lô, kèm sẵn dòng đang lưu để so trước khi ghi (24/12/2026): trước đó mỗi
  // đơn hai lượt đọc riêng (đơn, rồi đơn + bản kê), mỗi giờ, dù số không đổi.
  const entries = [...byOrder];
  let rows = new Map<string, SettledOrderRow>();
  for (let i = 0; i < entries.length; i++) {
    const [orderId, lines] = entries[i];
    if (i % SETTLED_READ_CHUNK === 0) {
      const chunk = entries.slice(i, i + SETTLED_READ_CHUNK).map(([code]) => code);
      rows = await readOrdersWithSettlement(channel.id, chunk);
    }
    const order = rows.get(orderId);
    if (!order) {
      result.ordersNotFound++;
      continue;
    }
    if (order.isSettled) {
      result.skippedSettled++;
      continue;
    }
    const first = lines.find((l) => l.type === "ORDER") ?? lines[0];
    const write = (o: SettledOrderRow, checkOnly: boolean) =>
      writeTiktokSettlement(
        o,
        lines,
        {
          estimated: true,
          estimatedSettlementAt: parseEstimatedSettlement(first?.estimated_settlement),
          unsettledReason: first?.unsettled_reason ?? null,
          cancelledBeforeShip: isCancelledBeforeShip(o),
        },
        { order: o, settlement: o.tiktokSettlement },
        { checkOnly }
      );
    // Dòng đọc theo lô chỉ dùng để LOẠI NHANH đơn không đổi (đại đa số). Đơn có vẻ cần ghi thì đọc
    // lại riêng đơn đó ngay trước khi ghi, như trước 24/12: bản kê thật vừa về (nút tay trên web) hay
    // webhook vừa hủy đơn chen vào giữa lô không bị số ước tính tính từ dòng cũ ghi đè.
    if ((await write(order, true)) === 0) {
      result.ordersUnchanged++;
      continue;
    }
    const fresh = await prisma.order.findUnique({ where: { id: order.id }, select: SETTLED_ORDER_SELECT });
    if (!fresh) {
      result.ordersNotFound++;
      continue;
    }
    if (fresh.isSettled) {
      result.skippedSettled++;
      continue;
    }
    const writes = await write(fresh, false);
    if (writes > 0) result.ordersUpdated++;
    else result.ordersUnchanged++;
  }

  return result;
}


// ============================================================
// WEBHOOK THỜI GIAN THỰC — đơn mới / đổi trạng thái → upsert + trừ/hoàn kho
//
// Khác luồng đồng bộ lô (chỉ upsert), webhook xử lý TỒN KHO real-time: khi đơn
// đã chốt/chờ giao thì trừ kho; khi đơn hủy thì hoàn kho. Cả hai đều idempotent.
// ============================================================

/**
 * Các trạng thái TikTok mà đơn đã ĐƯỢC CHỐT và cần trừ kho (khách đã trả tiền,
 * shop phải giao). Loại UNPAID/ON_HOLD (chưa chắc chắn) và CANCELLED (xử lý riêng).
 */
function shouldDeductStock(tiktokStatus?: string): boolean {
  switch (tiktokStatus) {
    case "AWAITING_SHIPMENT":
    case "AWAITING_COLLECTION":
    case "PARTIALLY_SHIPPING":
    case "IN_TRANSIT":
    case "DELIVERED":
    case "COMPLETED":
      return true;
    default:
      return false;
  }
}

// deductStockTx/restoreStockTx idempotent nay ở ../order-stock (dùng chung Shopee).

export interface OrderEventResult {
  found: boolean; // TikTok có trả chi tiết đơn không
  created: boolean; // upsert tạo mới hay cập nhật
  orderStatus?: string; // trạng thái TikTok
  inventory: StockOutcome; // kết quả tác động tồn kho
  deducted?: number;
  restored?: number;
  /** SKU kho vừa biến động — route webhook đẩy tồn mới lên các sàn khác + kiểm tra ngưỡng. */
  productIds?: string[];
  /**
   * Phiếu "tồn chờ đẩy" đã ghi CHUNG giao dịch đơn (giai đoạn 2 bước 4). Nơi gọi
   * đưa cho finishStockPush sau khi hàm này trả về (giao dịch đã commit).
   */
  stockTicket?: StockPushTicket;
}

/**
 * XỬ LÝ MỘT SỰ KIỆN ĐỔI TRẠNG THÁI ĐƠN (từ webhook). Payload webhook chỉ có
 * order_id + trạng thái, nên phải gọi getOrderDetail để lấy đầy đủ line_items
 * rồi upsert + tác động tồn kho — TẤT CẢ trong một transaction để nguyên tử.
 */
export async function processTiktokOrderEvent(
  channel: Channel,
  orderId: string
): Promise<OrderEventResult> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const details = await getOrderDetail({ accessToken, shopCipher, orderIds: [orderId] });
  const order = details[0];
  if (!order) {
    return { found: false, created: false, inventory: "none" };
  }
  logShape("đơn (webhook → orders detail)", order);

  const feeRate =
    Number(channel.feeRate) > 0
      ? Number(channel.feeRate)
      : PLATFORM_FEE_RATE[ChannelName.TIKTOK];

  const status = tiktokOrderStatus(order);
  const applyOrder = async (tx: Prisma.TransactionClient): Promise<OrderEventResult> => {
    const up = await upsertOrderTx(tx, channel, order, feeRate);

    // Quyết định tác động tồn kho theo trạng thái TikTok.
    if (status === "CANCELLED") {
      const r = await restoreStockTx(tx, up.orderId, "webhook TikTok");
      return {
        found: true,
        created: up.created,
        orderStatus: status,
        inventory: r.outcome,
        restored: r.restored,
        productIds: r.productIds,
      };
    }

    if (shouldDeductStock(status)) {
      const d = await deductStockTx(tx, up.orderId, "webhook TikTok");
      // Sàn báo đã lấy hàng → hàng rời kho, ra khỏi bộ đếm giữ (lát 1 chạy bóng; sổ không đổi).
      // PARTIALLY_SHIPPING còn là "Đã xử lý": sổ theo cả đơn, chờ IN_TRANSIT mới coi là rời kho.
      if (hasLeftWarehouse(mapShippingStatus(status))) {
        await shipStockTx(tx, up.orderId, "PLATFORM");
      }
      return {
        found: true,
        created: up.created,
        orderStatus: status,
        inventory: d.outcome,
        deducted: d.deducted,
        productIds: d.productIds,
      };
    }

    // UNPAID/ON_HOLD… — đã upsert nhưng chưa đụng kho.
    return {
      found: true,
      created: up.created,
      orderStatus: status,
      inventory: "none",
    };
  };

  // Kho biến động → dòng "tồn chờ đẩy" + việc stock.channel ghi CHUNG giao dịch
  // đơn: đơn đã commit thì việc đẩy tồn chắc chắn tồn tại.
  return prisma.$transaction(async (tx) => {
    const r = await applyOrder(tx);
    if (!r.productIds?.length) return r;
    const stockTicket = await stageStockPush(tx, r.productIds, { source: `webhook TikTok đơn ${orderId}` });
    return { ...r, stockTicket };
  });
}

/**
 * SỰ KIỆN THU HỒI ỦY QUYỀN (webhook type 5 — SELLER_DEAUTHORIZATION). Không tin
 * mù payload: gọi lại sàn xem token còn thao tác được gian này không (cùng
 * cách Shopee: processShopeeAuthorizationEvent). Còn → giữ ACTIVE; mất → ghi
 * DISCONNECTED + disconnectedAt (banner đỏ "gian mất kết nối" trên UI). Chỉ
 * ghi khi trạng thái ĐỔI THẬT để không reset mốc disconnectedAt mỗi sự kiện.
 */
export async function processTiktokAuthorizationEvent(
  shopId: string
): Promise<{ status: string } | null> {
  const channel = await prisma.channel.findFirst({
    where: {
      channelName: ChannelName.TIKTOK,
      externalShopId: shopId,
      refreshToken: { not: null },
    },
  });
  if (!channel) return null;

  let ok = false;
  try {
    const { accessToken } = await getValidAccessToken(channel);
    const shops = await getAuthorizedShops(accessToken);
    ok = shops.some((s) => s.id === shopId);
  } catch {
    ok = false;
  }

  const status = ok ? "ACTIVE" : "DISCONNECTED";
  if (channel.status !== status) {
    await prisma.channel.update({
      where: { id: channel.id },
      data: { status, disconnectedAt: ok ? null : new Date(), disconnectReason: ok ? null : DISCONNECT_REASON.AUTH_REVOKED },
    });
  }
  return { status };
}

/**
 * Tìm gian TikTok của một shop theo shop_id phía TikTok (externalShopId). Webhook
 * là kênh CÔNG KHAI nên chỉ dựa vào shop_id trong payload đã ký để định danh gian.
 */
export async function findTiktokChannelByShopId(
  shopId: string
): Promise<Channel | null> {
  return prisma.channel.findFirst({
    where: {
      channelName: ChannelName.TIKTOK,
      externalShopId: shopId,
      status: "ACTIVE",
      shopCipher: { not: null },
    },
  });
}

/** Đường đọc mới (Pha C lát 2, integrations/order-write-adapters.ts) dùng CHUNG hàm upsert — một luật ghi đơn TikTok. */
export const upsertTiktokOrderTx = upsertOrderTx;
