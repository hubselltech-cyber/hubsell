// ============================================================
// ĐỒNG BỘ ĐƠN HOÀN SHOPEE — RETURNS API (v2.returns.get_return_list)
//
// Vì sao cần luồng RIÊNG ngoài quét đơn trục update_time:
//   · Yêu cầu Trả hàng/Hoàn tiền trên đơn đã COMPLETED nằm ở module Returns
//     (return_sn) — KHÔNG đổi order_status, nên cả webhook order_status_push
//     lẫn get_order_list trục update đều KHÔNG nhìn thấy. Đây chính là lỗ hổng
//     khiến trang "Đối soát đơn hoàn" trước đây phải chờ người bấm đồng bộ tay.
//   · Kiện hoàn đi CHIỀU NGƯỢC có mã vận đơn riêng (tracking_number của return)
//     — kho quét tem trên kiện hoàn là quét mã này, phải lưu vào
//     Order.returnTrackingCode thì lookup mới khớp.
//
// Luồng: quét get_return_list theo BIẾN ĐỘNG (update_time) → gom yêu cầu theo
// order_sn (một đơn có thể có nhiều yêu cầu, cái sau thay cái trước bị hủy) →
// gắn/hạ cờ AWAITING trên trục returnStatus + lưu mã vận đơn hoàn.
//
// An toàn dữ liệu: CHỈ đổi qua lại NONE ↔ AWAITING. Đơn kho đã xử lý
// (RECEIVED trở đi) tuyệt đối không đụng — không regress tiến độ nhập kho.
//
// QUÉT BÙ THEO MÃ ĐƠN (02/10/2026, cơ chế chung ở ../return-lookup.ts): yêu
// cầu hoàn đã xong TRƯỚC ngày nối gian không bao giờ lọt vào lượt quét 2 / 7
// ngày → đơn có tiền hoàn trên sao kê bị Lãi/Lỗ coi là khách giữ hàng (prod
// 02/10: 237 đơn / 10 gian). get_return_list KHÔNG lọc được theo order_sn (docs:
// chỉ có khoảng ngày tạo / cập nhật tối đa 15 ngày + trạng thái), nên
// backfillShopeeReturnsByOrder đi hai bước: get_escrow_detail (order_sn) →
// return_order_sn_list → get_return_detail.
// ============================================================

import type { Carrier, Channel, Prisma } from "@prisma/client";
import { ChannelName, ReturnSolution, ReturnStatus } from "@prisma/client";
import { notify } from "../../services/notifications";
import { prisma } from "../../lib/prisma";
import { PLATFORM_FEE_RATE } from "../../marketplace/mockMarketplace";
import { PLATFORM_RETURN_DONE_STATUSES } from "../invoice/adjust-order";
import { autoAdjustOnPlatformReturn } from "../../services/invoice-requests";
import { recordReturnCodes } from "../../services/order-return-codes";
import { returnLegCarrierOf } from "../../lib/return-carrier";
import {
  getOrderDetail,
  getReturnDetail,
  getReturnList,
  getEscrowDetail,
  shopeeChannelSku,
  getTrackingNumber,
  type ShopeeReturnDetail,
  type ShopeeReturnEntry,
} from "./client";
import { getValidShopeeAccessToken, upsertShopeeOrderTx } from "./service";
import { mapShopeeEscrowFields } from "./settlements";
import { findOrdersPendingReturnLookup, markReturnLookupDone } from "../return-lookup";
import type { SyncCompleteness } from "../sync-contract";
import { complaintDuePatch, shopeeSellerDue } from "../../lib/return-complaint-due";
import { expandReturnKeys, needsReturnKeyExpand, returnedQtyOf, shopeeLineExternalId } from "../order-line-keys";

/** Chốt chặn phân trang vô tận (50 yêu cầu/trang → 2500 yêu cầu/lượt là quá đủ). */
const MAX_RETURN_PAGES = 50;
/** Trần số lần hỏi get_return_detail mỗi lượt quét (kiện hoàn về tay chưa). */
const MAX_DETAIL_CALLS_PER_SWEEP = 40;

/** Yêu cầu hoàn đã CHẾT — không còn hàng nào sẽ quay về kho từ yêu cầu này. */
export function isDeadReturn(status?: string): boolean {
  const s = (status ?? "").toUpperCase();
  return s === "CANCELLED" || s === "CLOSED";
}

/** Trạng thái hoàn hiện tại của đơn — phần planReturnUpdate cần nhìn. */
export interface ReturnFlagState {
  returnStatus: ReturnStatus;
  returnRequestedAt: Date | null;
  returnTrackingCode: string | null;
  /** Hãng chiều hoàn đang lưu (24/12/2026). Không truyền = nơi gọi không đọc cột này → chỉ ghi khi mã hoàn đổi. */
  returnCarrier?: Carrier | null;
  /** Số của sàn đã lưu — để chỉ ghi khi ĐỔI (idempotent). Thiếu = chưa có. */
  returnSolution?: ReturnSolution | null;
  platformRefundAmount?: number;
  platformReturnStatus?: string | null;
  /** Dấu "hoàn ít hơn mức tối đa" đang lưu (18/12/2026) — thiếu / null = chưa có. */
  returnRefundAdjusted?: boolean | null;
  /** Hạn khiếu nại sàn trả đang lưu (23/11/2026) — thiếu = chưa có. */
  returnComplaintDueAt?: Date | null;
  returnComplaintDueProvisional?: boolean;
}

export interface ReturnUpdatePlan {
  data: {
    returnStatus?: ReturnStatus;
    returnRequestedAt?: Date | null;
    returnTrackingCode?: string | null;
    returnCarrier?: Carrier | null;
    returnSolution?: ReturnSolution | null;
    platformRefundAmount?: number;
    platformReturnStatus?: string | null;
    returnRefundAdjusted?: boolean | null;
    returnDeliveredAt?: Date | null;
    returnComplaintDueAt?: Date | null;
    returnComplaintDueProvisional?: boolean;
  };
  flagged: boolean;
  unflagged: boolean;
  trackingSaved: boolean;
  /**
   * SỐ LƯỢNG TRẢ theo channelSku từ `item[]` của yêu cầu sống mới nhất —
   * null = không có dữ liệu dòng hàng (không đụng OrderItem.returnedQuantity).
   * Chỉ hoàn tiền (khách giữ hàng) → map rỗng → mọi dòng về 0.
   */
  itemReturns: Map<string, number> | null;
  /**
   * Cùng số lượng trả nhưng theo id phân loại lá "item_id-model_id": khớp thẳng
   * OrderItem.externalId (id trước, mã sau — 18/10/2026); dòng chưa có id tra
   * khóa có đuôi phân loại qua ChannelProduct (order-line-keys.expandReturnKeys).
   */
  itemReturnsByExternalId: Map<string, number> | null;
  /** Yêu cầu sống mới nhất (để vòng sync hỏi chi tiết kiện hoàn về tay chưa). */
  latestAlive: ShopeeReturnEntry | null;
}

/**
 * Giải pháp hoàn từ một yêu cầu: return_solution (0 hàng về / 1 khách giữ) là
 * nguồn chính; thiếu thì suy từ needs_logistics; cả hai thiếu → null (đơn cờ
 * kiểu cũ — Lãi/Lỗ không đoán, coi như chưa biết).
 */
export function returnSolutionOf(e: ShopeeReturnEntry): ReturnSolution | null {
  if (e.return_solution === 0) return ReturnSolution.RETURN_REFUND;
  if (e.return_solution === 1) return ReturnSolution.REFUND_ONLY;
  if (typeof e.needs_logistics === "boolean") {
    return e.needs_logistics ? ReturnSolution.RETURN_REFUND : ReturnSolution.REFUND_ONLY;
  }
  return null;
}

/**
 * Dấu HOÀN TIỀN MỘT PHẦN của một yêu cầu: `is_refund_amount_adjusted` (tài liệu Shopee: "số tiền hoàn
 * thực tế nhỏ hơn mức hoàn tối đa"). `undefined` = sàn không trả trường → không đụng giá trị đang lưu.
 * Shopee không có giải pháp "hoàn một phần" riêng: hoàn một phần = hạ số tiền trên "trả hàng + hoàn
 * tiền" HOẶC "chỉ hoàn tiền", nên dấu này độc lập với returnSolution.
 */
export function refundAdjustedOf(e: ShopeeReturnEntry | null | undefined): boolean | undefined {
  return typeof e?.is_refund_amount_adjusted === "boolean" ? e.is_refund_amount_adjusted : undefined;
}

export interface PlanReturnOptions {
  /**
   * Lượt QUÉT BÙ lịch sử (02/10/2026): yêu cầu trả hàng đã xong VÀ sàn báo kiện
   * đã về tay từ trước khi Hubsell đọc được → vẫn ghi giải pháp / tiền hoàn /
   * SKU trả, nhưng KHÔNG cắm AWAITING (kho không còn kiện nào để quét, cắm vào
   * là sinh cảnh báo "quá hạn chưa về tay" oan cho đơn đã xong cả tháng).
   */
  skipAwaiting?: boolean;
}

/** Yêu cầu hoàn CÒN SỐNG mới nhất của một đơn (theo update_time) — null nếu chết hết. */
export function latestAliveReturn<T extends ShopeeReturnEntry>(group: T[]): T | null {
  return (
    group
      .filter((e) => !isDeadReturn(e.status))
      .sort((a, b) => (b.update_time ?? 0) - (a.update_time ?? 0))[0] ?? null
  );
}

/** Sàn báo KIỆN HOÀN ĐÃ VỀ TAY (get_return_detail) — Normal RR lẫn In-transit / Return-on-the-Spot. */
export function isShopeeReturnParcelDelivered(d: ShopeeReturnDetail | null | undefined): boolean {
  const rl = String(
    d?.reverse_logistics_status ?? d?.reverse_logistic_status ?? d?.logistics_status ?? ""
  ).toUpperCase();
  return rl === "LOGISTICS_DELIVERY_DONE" || rl === "DELIVERED";
}

/**
 * QUYẾT ĐỊNH thuần (không API, không DB) cho một đơn từ nhóm yêu cầu hoàn của
 * nó: gắn cờ AWAITING, hạ cờ khi mọi yêu cầu đã hủy, lưu mã vận đơn chiều hoàn,
 * và (19/08) chép SỐ CỦA SÀN: giải pháp hoàn, tiền hoàn sàn báo, trạng thái
 * yêu cầu, số lượng SKU trả. Bất biến quan trọng: trục returnStatus CHỈ đổi
 * qua lại NONE ↔ AWAITING — đơn kho đã xử lý (RECEIVED trở đi) không bao giờ
 * bị đụng. Yêu cầu CHỈ HOÀN TIỀN (khách giữ hàng) không có kiện nào về nên
 * KHÔNG gắn AWAITING (và hạ cờ AWAITING nếu trước đó đã gắn nhầm) — danh sách
 * "Chờ về tay" của kho chỉ giữ đơn thực sự có hàng quay về.
 */
export function planReturnUpdate(
  group: ShopeeReturnEntry[],
  order: ReturnFlagState,
  nowSec: number,
  opts: PlanReturnOptions = {}
): ReturnUpdatePlan {
  const alive = group.filter((e) => !isDeadReturn(e.status));
  const aliveNewestFirst = [...alive].sort(
    (a, b) => (b.update_time ?? 0) - (a.update_time ?? 0)
  );
  const latest = aliveNewestFirst[0] ?? null;
  // Mã vận đơn hoàn: ưu tiên của yêu cầu CÒN SỐNG mới nhất (yêu cầu cũ bị hủy
  // có thể mang tracking không còn dùng).
  const tracking =
    aliveNewestFirst.map((e) => e.tracking_number?.trim()).find(Boolean) ?? null;
  // Mốc "sàn báo hoàn" = lúc tạo yêu cầu SỚM nhất còn sống — số ngày chờ là
  // căn cứ khiếu nại bưu cục nên lấy mốc thật của sàn, không lấy lúc mình quét.
  const requestedSec = alive.length
    ? Math.min(...alive.map((e) => e.create_time ?? nowSec))
    : null;

  const plan: ReturnUpdatePlan = {
    data: {},
    flagged: false,
    unflagged: false,
    trackingSaved: false,
    itemReturns: null,
    itemReturnsByExternalId: null,
    latestAlive: latest,
  };

  const solution = latest ? returnSolutionOf(latest) : null;
  const refundOnly = solution === ReturnSolution.REFUND_ONLY;

  if (alive.length > 0) {
    if (order.returnStatus === ReturnStatus.NONE && !refundOnly && !opts.skipAwaiting) {
      plan.data.returnStatus = ReturnStatus.AWAITING;
      plan.data.returnRequestedAt = new Date((requestedSec ?? nowSec) * 1000);
      plan.flagged = true;
    } else if (order.returnStatus === ReturnStatus.AWAITING && refundOnly) {
      // Sàn chốt "chỉ hoàn tiền" — không có kiện nào về, bỏ khỏi danh sách chờ.
      plan.data.returnStatus = ReturnStatus.NONE;
      plan.data.returnRequestedAt = null;
      plan.data.returnTrackingCode = null;
      plan.data.returnCarrier = null;
      plan.unflagged = true;
    } else if (
      order.returnStatus === ReturnStatus.AWAITING &&
      !order.returnRequestedAt &&
      requestedSec
    ) {
      plan.data.returnRequestedAt = new Date(requestedSec * 1000);
    }
    if (!refundOnly && tracking) {
      // Hãng chiều hoàn đi cùng mã vận đơn hoàn (lib/return-carrier.ts); đơn cũ đã có mã mà chưa có hãng thì điền nốt.
      const leg = returnLegCarrierOf({ trackingCode: tracking });
      if (tracking !== order.returnTrackingCode) {
        plan.data.returnTrackingCode = tracking;
        plan.data.returnCarrier = leg;
        plan.trackingSaved = true;
      } else if (order.returnCarrier !== undefined && order.returnCarrier !== leg) {
        plan.data.returnCarrier = leg;
      }
    }

    // ---- Số của sàn (chỉ ghi khi đổi) ----
    const refund = Number(latest?.refund_amount ?? 0) || 0;
    const status = (latest?.status ?? "").toUpperCase() || null;
    if (solution !== (order.returnSolution ?? null)) plan.data.returnSolution = solution;
    if (refund !== (order.platformRefundAmount ?? 0)) plan.data.platformRefundAmount = refund;
    if (status !== (order.platformReturnStatus ?? null)) plan.data.platformReturnStatus = status;
    // Dấu hoàn tiền một phần của sàn — chỉ để gắn nhãn. Sàn không trả trường thì không đụng.
    const adjusted = refundAdjustedOf(latest);
    if (adjusted !== undefined && adjusted !== (order.returnRefundAdjusted ?? null)) {
      plan.data.returnRefundAdjusted = adjusted;
    }
    // Dòng hàng trả: chỉ khi hàng về; khách giữ hàng → không dòng nào bị trả.
    if (latest?.item && latest.item.length > 0) {
      const map = new Map<string, number>();
      const byExt = new Map<string, number>();
      if (!refundOnly) {
        for (const it of latest.item) {
          const sku = shopeeChannelSku({
            itemId: it.item_id,
            modelId: it.model_id,
            itemSku: it.item_sku,
            modelSku: it.variation_sku,
          });
          map.set(sku, (map.get(sku) ?? 0) + (it.amount ?? 0));
          const ext = shopeeLineExternalId(it.item_id, it.model_id);
          if (ext) byExt.set(ext, (byExt.get(ext) ?? 0) + (it.amount ?? 0));
        }
      }
      plan.itemReturns = map;
      plan.itemReturnsByExternalId = byExt;
    }
    // Hạn khiếu nại sàn trả (return_seller_due_date của yêu cầu sống mới nhất). Khách giữ
    // hàng → không có kiện nào về để khiếu nại → xóa hạn nếu trước đó đã lưu.
    Object.assign(
      plan.data,
      complaintDuePatch(
        refundOnly || !latest ? null : shopeeSellerDue(latest.return_seller_due_date, order),
        order
      )
    );
  } else {
    if (order.returnStatus === ReturnStatus.AWAITING) {
      // Mọi yêu cầu hoàn của đơn trong cửa sổ đều đã hủy → hạ cờ để danh sách
      // "Chờ về tay" không nuôi đơn không bao giờ về. Kiện sẽ không quay lại nên
      // mã vận đơn hoàn cũng xoá — giữ lại là lookup khớp nhầm kiện ma. (Người
      // mua mở yêu cầu MỚI thì nó nằm cùng cửa sổ biến động và đã vào `alive`.)
      plan.data.returnStatus = ReturnStatus.NONE;
      plan.data.returnRequestedAt = null;
      plan.data.returnTrackingCode = null;
      plan.data.returnCarrier = null;
      plan.unflagged = true;
    }
    // Yêu cầu chết hết → không còn tiền hoàn nào treo: xoá giải pháp + tiền
    // sàn báo; trạng thái lưu nguyên văn CLOSED/CANCELLED (chỉ khi trước đó có
    // ghi — đơn chưa từng có số của sàn thì để yên, giữ idempotent).
    if (order.returnSolution != null) plan.data.returnSolution = null;
    if (order.returnRefundAdjusted != null) plan.data.returnRefundAdjusted = null;
    if ((order.platformRefundAmount ?? 0) !== 0) plan.data.platformRefundAmount = 0;
    if (order.platformReturnStatus != null) {
      const dead = [...group].sort((a, b) => (b.update_time ?? 0) - (a.update_time ?? 0))[0];
      const deadStatus = (dead?.status ?? "").toUpperCase() || null;
      if (deadStatus !== order.platformReturnStatus) plan.data.platformReturnStatus = deadStatus;
    }
    // Yêu cầu chết hết → không còn hạn khiếu nại nào.
    Object.assign(plan.data, complaintDuePatch(null, order));
  }

  return plan;
}

export interface SyncShopeeReturnsResult extends SyncCompleteness {
  /** Số yêu cầu hoàn đọc được trong cửa sổ. */
  scanned: number;
  /** Số đơn MỚI được gắn cờ chờ về tay (NONE → AWAITING). */
  flagged: number;
  /** Số đơn được hạ cờ vì mọi yêu cầu hoàn đã hủy (AWAITING → NONE). */
  unflagged: number;
  /** Số đơn được lưu/cập nhật mã vận đơn chiều hoàn. */
  trackingSaved: number;
  /** Số đơn phải kéo mới từ sàn vì DB chưa có (đơn cũ ngoài mọi cửa sổ quét). */
  ordersFetched: number;
  /** Số đơn vừa ghi mốc KIỆN HOÀN ĐÃ VỀ TAY (sàn xác nhận hoặc kho đã quét). */
  delivered: number;
  /** Số dòng hàng được cập nhật số lượng trả theo sàn. */
  itemsUpdated: number;
  /** Số đơn đã đối soát được đọc lại escrow để lấy số hoàn sao kê còn thiếu. */
  escrowRefreshed: number;
  /** Mã đơn vừa đổi cờ hoàn (gắn / hạ) lượt này — tầng ước tính escrow hỏi lại (lát B, 12/10/2026). */
  changedOrderCodes: string[];
}

export interface SyncShopeeReturnsOptions {
  /** Quét yêu cầu hoàn có BIẾN ĐỘNG trong N ngày gần nhất. Mặc định 7. */
  daysBack?: number;
}

function emptyReturnsResult(): SyncShopeeReturnsResult {
  return {
    pages: 0,
    truncated: false,
    scanned: 0,
    flagged: 0,
    unflagged: 0,
    trackingSaved: 0,
    ordersFetched: 0,
    delivered: 0,
    itemsUpdated: 0,
    escrowRefreshed: 0,
    changedOrderCodes: [],
  };
}

const RETURN_ORDER_SELECT = {
  id: true,
  returnStatus: true,
  returnRequestedAt: true,
  returnTrackingCode: true,
  returnCarrier: true,
  returnSolution: true,
  platformRefundAmount: true,
  platformReturnStatus: true,
  returnRefundAdjusted: true,
  returnDeliveredAt: true,
  returnComplaintDueAt: true,
  returnComplaintDueProvisional: true,
  returnLookupAt: true,
  isSettled: true,
  refundedAmount: true,
  items: { select: { id: true, channelSku: true, externalId: true, returnedQuantity: true } },
} as const;

/** Lưu return_sn để tìm đơn bằng mã yêu cầu hoàn — gọi trước khi xử lý từng đơn. */
function recordShopeeReturnCodes(channelId: string, entries: ShopeeReturnEntry[]): Promise<number> {
  return recordReturnCodes(
    channelId,
    entries.map((e) => ({ code: e.return_sn, orderCode: e.order_sn }))
  );
}

/** Ngữ cảnh một lượt ghi yêu cầu hoàn vào đơn — dùng chung lượt quét thường và lượt quét bù. */
interface ShopeeReturnApplyCtx {
  channel: Channel;
  accessToken: string;
  shopId: string;
  nowSec: number;
  feeRate: number;
  result: SyncShopeeReturnsResult;
  /** Bộ đếm lượt gọi sàn của cả lượt quét (trần MAX_DETAIL_CALLS_PER_SWEEP mỗi loại). */
  calls: { detail: number; escrowRefresh: number };
  /** Chi tiết yêu cầu hoàn ĐÃ đọc sẵn theo return_sn (lượt quét bù) — khỏi gọi get_return_detail lần hai. */
  details?: Map<string, ShopeeReturnDetail>;
  /** Lượt quét bù lịch sử: không kéo đơn thiếu, không rung chuông, xem PlanReturnOptions.skipAwaiting. */
  historical?: boolean;
}

/**
 * Phản ánh các yêu cầu hoàn của MỘT đơn vào Order — phần GHI dùng chung cho
 * lượt quét theo thời gian và lượt quét bù theo mã đơn. Đơn nào đi qua đây cũng
 * được đóng mốc returnLookupAt (đã đọc yêu cầu hoàn của sàn một lần).
 */
async function applyShopeeReturnGroup(
  ctx: ShopeeReturnApplyCtx,
  orderSn: string,
  group: ShopeeReturnEntry[]
): Promise<void> {
  const { channel, accessToken, shopId, nowSec, result } = ctx;
  const alive = group.filter((e) => !isDeadReturn(e.status));

  let order = await prisma.order.findUnique({
    where: { channelId_orderCode: { channelId: channel.id, orderCode: orderSn } },
    select: RETURN_ORDER_SELECT,
  });

  // Đơn chưa có trong DB (tạo từ lâu, ngoài mọi cửa sổ đồng bộ) → kéo về đã.
  if (!order && alive.length > 0 && !ctx.historical) {
    try {
      const details = await getOrderDetail(accessToken, shopId, [orderSn]);
      if (details[0]) {
        await prisma.$transaction((tx) =>
          upsertShopeeOrderTx(tx, channel, details[0], ctx.feeRate)
        );
        result.ordersFetched++;
        order = await prisma.order.findUnique({
          where: {
            channelId_orderCode: { channelId: channel.id, orderCode: orderSn },
          },
          select: RETURN_ORDER_SELECT,
        });
      }
    } catch (err) {
      // Một đơn kéo hỏng không được chặn các đơn còn lại của lượt quét.
      console.error(
        `[Shopee Returns] Không kéo được đơn ${orderSn} của yêu cầu hoàn:`,
        (err as Error).message
      );
    }
  }
  if (!order) return;

  // Quét bù: yêu cầu trả hàng sàn đã chốt hoàn VÀ kiện đã về tay từ trước →
  // không cắm "chờ nhận hàng hoàn". Sàn CHƯA báo kiện về thì vẫn cắm như thường
  // để kho xác nhận (hàng có thể thất lạc chiều về).
  const latestSeen = latestAliveReturn(group);
  const seenDetail = latestSeen?.return_sn ? ctx.details?.get(latestSeen.return_sn) : undefined;
  const finishedBeforeSeen =
    ctx.historical === true &&
    latestSeen != null &&
    PLATFORM_RETURN_DONE_STATUSES.has((latestSeen.status ?? "").toUpperCase()) &&
    isShopeeReturnParcelDelivered(seenDetail);

  const plan = planReturnUpdate(
    group,
    {
      returnStatus: order.returnStatus,
      returnRequestedAt: order.returnRequestedAt,
      returnTrackingCode: order.returnTrackingCode,
      returnCarrier: order.returnCarrier,
      returnSolution: order.returnSolution,
      platformRefundAmount: Number(order.platformRefundAmount),
      platformReturnStatus: order.platformReturnStatus,
      returnRefundAdjusted: order.returnRefundAdjusted,
      returnComplaintDueAt: order.returnComplaintDueAt,
      returnComplaintDueProvisional: order.returnComplaintDueProvisional,
    },
    nowSec,
    { skipAwaiting: finishedBeforeSeen }
  );
  if (plan.flagged) result.flagged++;
  if (plan.unflagged) result.unflagged++;
  if (plan.flagged || plan.unflagged) result.changedOrderCodes.push(orderSn);
  if (plan.trackingSaved) result.trackingSaved++;

  // KIỆN HOÀN ĐÃ VỀ TAY? Chỉ hỏi get_return_detail khi: hàng phải về
  // (RETURN_REFUND), chưa ghi mốc về, yêu cầu đã qua bước khách gửi
  // (PROCESSING trở đi) — REQUESTED thì khách còn chưa gửi, hỏi phí call.
  // Kho đã quét (RECEIVED trở đi) = chắc chắn về tay → ghi mốc luôn, khỏi hỏi.
  let deliveredAt: Date | null = null;
  const latest = plan.latestAlive;
  const solution =
    plan.data.returnSolution !== undefined ? plan.data.returnSolution : order.returnSolution;
  if (latest && solution === ReturnSolution.RETURN_REFUND && !order.returnDeliveredAt) {
    const st = (latest.status ?? "").toUpperCase();
    const kept =
      order.returnStatus !== ReturnStatus.NONE && order.returnStatus !== ReturnStatus.AWAITING;
    if (kept) {
      deliveredAt = new Date();
    } else if (latest.return_sn && st !== "REQUESTED") {
      let d: ShopeeReturnDetail | null = ctx.details?.get(latest.return_sn) ?? null;
      if (!d && ctx.calls.detail < MAX_DETAIL_CALLS_PER_SWEEP) {
        ctx.calls.detail++;
        try {
          d = await getReturnDetail(accessToken, shopId, latest.return_sn);
        } catch (err) {
          console.warn(
            `[Shopee Returns] Không đọc được chi tiết yêu cầu ${latest.return_sn}:`,
            (err as Error).message
          );
        }
      }
      if (isShopeeReturnParcelDelivered(d)) {
        deliveredAt = new Date((d?.update_time ?? latest.update_time ?? nowSec) * 1000);
      }
    }
  }
  if (deliveredAt) {
    plan.data.returnDeliveredAt = deliveredAt;
    result.delivered++;
  }

  // Lát 11 (03/10/2026): trạng thái hoàn sắp CHUYỂN VÀO nhóm đã chốt → ghi yêu cầu điều
  // chỉnh tự động TRƯỚC khi ghi đơn (ghi-trước + chỉ mục duy nhất: tiến trình chết giữa
  // chừng thì lượt đồng bộ sau thấy lại đúng lần chuyển này, không mất và không trùng).
  const returnJustDone =
    PLATFORM_RETURN_DONE_STATUSES.has(
      (plan.data.platformReturnStatus !== undefined ? plan.data.platformReturnStatus : order.platformReturnStatus) ?? ""
    ) && !PLATFORM_RETURN_DONE_STATUSES.has(order.platformReturnStatus ?? "");
  if (returnJustDone) await autoAdjustOnPlatformReturn(channel.userId, order.id, "before");
  const data: Prisma.OrderUpdateInput = { ...plan.data };
  if (!order.returnLookupAt) data.returnLookupAt = new Date(nowSec * 1000);
  if (Object.keys(data).length > 0) {
    await prisma.order.update({ where: { id: order.id }, data });
  }

  // TỰ ĐỘNG LẬP HÓA ĐƠN ĐIỀU CHỈNH THEO SÀN (25/08 — anh Trung chốt: mốc là
  // sàn xác nhận hoàn, không chờ hàng về kho): bắn đúng lần trạng thái yêu
  // cầu CHUYỂN VÀO tập "hoàn đã chốt". Fire-and-forget, hook tự kiểm công
  // tắc + chống trùng — không chặn vòng sync.
  {
    const prevStatus = order.platformReturnStatus ?? "";
    const nextStatus =
      (plan.data.platformReturnStatus !== undefined
        ? plan.data.platformReturnStatus
        : prevStatus) ?? "";
    if (
      PLATFORM_RETURN_DONE_STATUSES.has(nextStatus) &&
      !PLATFORM_RETURN_DONE_STATUSES.has(prevStatus)
    ) {
      await autoAdjustOnPlatformReturn(channel.userId, order.id, "after");
    }
  }

  // TỰ CHỮA SỐ HOÀN SAO KÊ: đơn ĐÃ đối soát, yêu cầu hoàn đã ACCEPTED mà DB
  // chưa có refundedAmount (đối soát hồi trước 05/08 khi chưa map
  // seller_return_refund, hoặc hoàn sau khi giải ngân) → đọc lại escrow của
  // đúng đơn này (escrow thật 2607194YFVJ17J có seller_return_refund -230.000
  // nhưng DB = 0, 20/08). Cap theo lượt để không đốt quota.
  const stNow = (latest?.status ?? "").toUpperCase();
  if (
    order.isSettled &&
    Number(order.refundedAmount) === 0 &&
    stNow === "ACCEPTED" &&
    ctx.calls.escrowRefresh < MAX_DETAIL_CALLS_PER_SWEEP
  ) {
    ctx.calls.escrowRefresh++;
    try {
      const detail = await getEscrowDetail({ accessToken, shopId, orderSn });
      const income = detail.response?.order_income;
      if (income) {
        await prisma.order.update({
          where: { id: order.id },
          data: mapShopeeEscrowFields(income),
        });
        result.escrowRefreshed++;
      }
    } catch (err) {
      console.warn(
        `[Shopee Returns] Không đọc lại được escrow đơn ${orderSn}:`,
        (err as Error).message
      );
    }
  }

  // Số lượng trả theo dòng đơn (chỉ ghi dòng có thay đổi — idempotent): id lá
  // trước, mã sau (order-line-keys.returnedQtyOf); dòng chưa có id mang khóa có
  // đuôi phân loại → tra qua ChannelProduct (một truy vấn, chỉ khi cần).
  if (plan.itemReturns) {
    const byId = plan.itemReturnsByExternalId;
    const expanded =
      byId?.size && needsReturnKeyExpand(order.items, plan.itemReturns, byId)
        ? await expandReturnKeys(prisma, channel.id, byId)
        : new Map<string, number>();
    for (const it of order.items) {
      const qty = returnedQtyOf(it, plan.itemReturns, byId, expanded);
      if (qty !== it.returnedQuantity) {
        await prisma.orderItem.update({
          where: { id: it.id },
          data: { returnedQuantity: qty },
        });
        result.itemsUpdated++;
      }
    }
  }

  // CHUÔNG THÔNG BÁO (Tầng 3): sàn vừa báo hoàn một đơn MỚI (NONE→AWAITING)
  // — kho cần biết ngay để đón kiện. notify tự chống trùng + nuốt lỗi. Lượt
  // quét bù không rung chuông: yêu cầu hoàn cũ cả tháng, đơn vẫn hiện ở danh
  // sách "Chờ nhận hàng hoàn" nếu sàn chưa báo kiện về.
  if (plan.flagged && !ctx.historical) {
    await notify(channel.userId, {
      type: "return",
      channelIds: [channel.id],
      title: `Đơn ${orderSn} đang hoàn về — Hubsell đã chuyển sang Chờ nhận hàng hoàn`,
      body: `Shopee · gian ${channel.shopName}. Đơn này đã được tách khỏi doanh thu cho tới khi nhận lại hàng; kho chỉ cần quét mã khi kiện về tay.`,
      link: "/warehouse/returns",
    });
  }
}

function shopeeFeeRate(channel: Channel): number {
  return Number(channel.feeRate) > 0 ? Number(channel.feeRate) : PLATFORM_FEE_RATE[ChannelName.SHOPEE];
}

/**
 * Quét yêu cầu Trả hàng/Hoàn tiền rồi phản ánh vào trục returnStatus của đơn.
 * Idempotent hoàn toàn — chạy lặp bao nhiêu lần cũng ra cùng trạng thái.
 */
export async function syncShopeeReturns(
  channel: Channel,
  opts: SyncShopeeReturnsOptions = {}
): Promise<SyncShopeeReturnsResult> {
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const nowSec = Math.floor(Date.now() / 1000);
  const daysBack = opts.daysBack ?? 7;

  const result = emptyReturnsResult();

  // (1) Gom toàn bộ yêu cầu hoàn trong cửa sổ biến động — CẮT LÁT tối đa
  // 15 ngày/lần gọi (Shopee giới hạn khoảng update_time như get_order_list;
  // backfill 120 ngày gọi một phát bị sàn từ chối, 19/08). Trùng return_sn
  // giữa các lát → giữ bản mới nhất.
  const bySn = new Map<string, ShopeeReturnEntry>();
  const SLICE_SEC = 15 * 24 * 60 * 60;
  const floorSec = nowSec - daysBack * 24 * 60 * 60;
  for (let to = nowSec; to > floorSec; to -= SLICE_SEC) {
    const from = Math.max(floorSec, to - SLICE_SEC);
    // page_no BẮT ĐẦU TỪ 0 (docs: "Specifies the starting entry... Default is 0")
    // — trước gửi 1 nên trang đầu bị bỏ qua, API trả RỖNG suốt từ 13/08 (phát
    // hiện 20/08 khi backfill: scanned=0 dù gian có đơn hoàn). Khớp return_sn
    // giữa các trang nên dù sàn hiểu là offset hay page vẫn không trùng.
    let more = false;
    for (let pageNo = 0; pageNo < MAX_RETURN_PAGES; pageNo++) {
      const page = await getReturnList({
        accessToken,
        shopId,
        pageNo,
        pageSize: 50,
        updateTimeFrom: from,
        updateTimeTo: to,
      });
      result.pages++;
      const list = page.response?.return ?? [];
      for (const e of list) {
        const key = e.return_sn ?? `${e.order_sn}-${e.create_time}`;
        const prev = bySn.get(key);
        if (!prev || (e.update_time ?? 0) >= (prev.update_time ?? 0)) bySn.set(key, e);
      }
      more = Boolean(page.response?.more) && list.length > 0;
      if (!more) break;
    }
    // Hết MAX_RETURN_PAGES mà sàn vẫn báo còn → lát này CHƯA ĐỦ (hợp đồng lát 3.1).
    if (more) result.truncated = true;
  }
  const entries = [...bySn.values()];
  result.scanned = entries.length;
  if (entries.length === 0) return result;
  await recordShopeeReturnCodes(channel.id, entries);

  // (2) Gom theo đơn — một đơn có thể có nhiều yêu cầu (hủy rồi mở lại).
  const byOrder = new Map<string, ShopeeReturnEntry[]>();
  for (const e of entries) {
    const sn = e.order_sn?.trim();
    if (!sn) continue;
    const list = byOrder.get(sn);
    if (list) list.push(e);
    else byOrder.set(sn, [e]);
  }

  const ctx: ShopeeReturnApplyCtx = {
    channel,
    accessToken,
    shopId,
    nowSec,
    feeRate: shopeeFeeRate(channel),
    result,
    calls: { detail: 0, escrowRefresh: 0 },
  };
  for (const [orderSn, group] of byOrder) {
    await applyShopeeReturnGroup(ctx, orderSn, group);
  }

  return result;
}

// ============================================================
// QUÉT BÙ THEO MÃ ĐƠN — đơn có tiền hoàn mà chưa từng đọc yêu cầu hoàn
// ============================================================

/**
 * Mỗi lượt xử lý tối đa N đơn của một gian — lấy đúng trần MAX_DETAIL_CALLS_PER_SWEEP
 * (40 lượt hỏi chi tiết / lượt quét) đang dùng cho lượt quét thường. Mỗi đơn tốn
 * 1 lượt get_escrow_detail + 1 lượt get_return_detail cho mỗi yêu cầu hoàn.
 */
const LOOKUP_ORDERS_PER_SWEEP = MAX_DETAIL_CALLS_PER_SWEEP;
/** Nghỉ giữa hai đơn (ms) — việc nền phải có nhịp nghỉ. Mức tự chọn. */
const LOOKUP_PAUSE_MS = 200;
/**
 * Đơn hỏi sàn bị lỗi thì nghỉ 6 giờ mới hỏi lại (cùng mức với backfill mã vận
 * đơn bên dưới) — không để vài đơn lỗi hoài chiếm hết suất của lượt, đơn khác
 * không bao giờ tới lượt. Nhớ trong RAM: mất khi restart, vô hại.
 */
const LOOKUP_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const lookupFailedAt = new Map<string, number>();
let lookupShapeLogged = false;

export interface BackfillShopeeReturnsResult extends SyncShopeeReturnsResult {
  /** Đơn chờ hỏi nhặt được ở lượt này (đã bỏ đơn đang nghỉ sau lỗi). */
  candidates: number;
  /** Đơn đã hỏi sàn xong và đóng mốc returnLookupAt. */
  looked: number;
  /** Trong số đã hỏi, đơn mà sàn có ít nhất một yêu cầu hoàn. */
  withReturns: number;
  /** Đơn hỏi sàn bị lỗi — chưa đóng mốc, nghỉ rồi hỏi lại. */
  failed: number;
  /** Còn đơn chờ lượt sau. */
  more: boolean;
}

/**
 * Hỏi sàn THEO MÃ ĐƠN cho các đơn có tiền hoàn trên sao kê mà chưa từng đọc yêu
 * cầu hoàn (findOrdersPendingReturnLookup): get_escrow_detail trả
 * return_order_sn_list → get_return_detail từng yêu cầu → ghi vào đơn bằng đúng
 * bộ quyết định của lượt quét thường. Đơn nào sàn lỗi thì không đóng mốc.
 */
export async function backfillShopeeReturnsByOrder(
  channel: Channel
): Promise<BackfillShopeeReturnsResult> {
  const result: BackfillShopeeReturnsResult = {
    ...emptyReturnsResult(),
    candidates: 0,
    looked: 0,
    withReturns: 0,
    failed: 0,
    more: false,
  };

  // Nhặt dư gấp 3 để trừ hao đơn đang nghỉ sau lỗi.
  const rows = await findOrdersPendingReturnLookup(channel.id, LOOKUP_ORDERS_PER_SWEEP * 3 + 1);
  const now = Date.now();
  const rested = rows.filter((o) => now - (lookupFailedAt.get(o.id) ?? 0) > LOOKUP_RETRY_COOLDOWN_MS);
  const candidates = rested.slice(0, LOOKUP_ORDERS_PER_SWEEP);
  result.candidates = candidates.length;
  result.more = rested.length > candidates.length;
  if (candidates.length === 0) return result;

  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const nowSec = Math.floor(now / 1000);
  const ctx: ShopeeReturnApplyCtx = {
    channel,
    accessToken,
    shopId,
    nowSec,
    feeRate: shopeeFeeRate(channel),
    result,
    calls: { detail: 0, escrowRefresh: 0 },
    details: new Map(),
    historical: true,
  };

  for (let i = 0; i < candidates.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, LOOKUP_PAUSE_MS));
    const o = candidates[i];
    try {
      const escrow = await getEscrowDetail({ accessToken, shopId, orderSn: o.orderCode });
      const returnSns = (escrow.response?.return_order_sn_list ?? [])
        .map((sn) => String(sn ?? "").trim())
        .filter(Boolean);

      const group: ShopeeReturnDetail[] = [];
      for (const sn of returnSns) {
        const d = await getReturnDetail(accessToken, shopId, sn);
        if (!d) throw new Error(`get_return_detail ${sn} trả rỗng`);
        // Chi tiết có thể không lặp lại return_sn / order_sn → điền từ lời hỏi.
        const entry: ShopeeReturnDetail = { ...d, return_sn: d.return_sn ?? sn, order_sn: o.orderCode };
        group.push(entry);
        ctx.details!.set(entry.return_sn!, entry);
        if (!lookupShapeLogged) {
          lookupShapeLogged = true;
          console.log(
            `[Shopee Returns] Hình dạng quét bù: escrow keys=[${Object.keys(escrow.response ?? {}).join(",")}] return_order_sn_list=${returnSns.length} | detail keys=[${Object.keys(d).join(",")}] status=${JSON.stringify(d.status)} return_solution=${JSON.stringify(d.return_solution)} reverse_logistics_status=${JSON.stringify(d.reverse_logistics_status ?? d.reverse_logistic_status)} logistics_status=${JSON.stringify(d.logistics_status)}`
          );
        }
      }

      if (group.length > 0) {
        result.scanned += group.length;
        result.withReturns++;
        await recordShopeeReturnCodes(channel.id, group);
        await applyShopeeReturnGroup(ctx, o.orderCode, group);
      }
      // Đóng mốc: đơn sàn không có yêu cầu hoàn nào cũng không hỏi lại.
      await markReturnLookupDone([o.id]);
      result.looked++;
    } catch (err) {
      lookupFailedAt.set(o.id, now);
      result.failed++;
      console.warn(
        `[Shopee Returns] Quét bù đơn ${o.orderCode} gian "${channel.shopName}" lỗi, nghỉ 6 giờ rồi hỏi lại:`,
        (err as Error).message
      );
    }
  }

  return result;
}

// ============================================================
// BACKFILL MÃ VẬN ĐƠN CHIỀU ĐI — get_tracking_number (1 call / 1 đơn)
//
// get_order_detail v2 không trả tracking nên đơn Shopee đồng bộ về trước giờ
// trống trackingCode — kho quét tem chiều đi (kiện giao thất bại quay đầu)
// là tra trượt. Backfill chạy TIẾT CHẾ theo nhịp worker: mỗi lượt tối đa
// `limit` đơn, ưu tiên đơn mới; đơn hỏi rồi mà sàn chưa có tracking thì nghỉ
// ATTEMPT_COOLDOWN_MS mới hỏi lại (chống đốt quota vào cùng một đơn).
// ============================================================

const ATTEMPT_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 giờ
/** orderId → lần hỏi tracking gần nhất (in-memory: mất khi restart, vô hại). */
const lastAttemptAt = new Map<string, number>();

export interface BackfillTrackingResult {
  checked: number;
  saved: number;
}

/**
 * Điền dần trackingCode cho đơn Shopee còn trống. Chỉ hỏi đơn đã qua bước
 * chuẩn bị hàng (PROCESSED trở đi — trước đó sàn chưa cấp vận đơn, hỏi phí
 * call), trong 60 ngày gần nhất (kiện cũ hơn không còn về kho nữa).
 */
export async function backfillShopeeTrackingCodes(
  channel: Channel,
  opts: { limit?: number } = {}
): Promise<BackfillTrackingResult> {
  const limit = opts.limit ?? 30;
  const candidates = await prisma.order.findMany({
    where: {
      channelId: channel.id,
      trackingCode: null,
      shippingStatus: { in: ["PROCESSED", "SHIPPING", "DELIVERED", "CANCELLED"] },
      createdAt: { gte: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, orderCode: true },
    // Lấy dư để trừ hao số đơn đang trong thời gian nghỉ giữa hai lần hỏi.
    take: limit * 3,
  });

  const now = Date.now();
  const due = candidates
    .filter((o) => now - (lastAttemptAt.get(o.id) ?? 0) > ATTEMPT_COOLDOWN_MS)
    .slice(0, limit);
  if (due.length === 0) return { checked: 0, saved: 0 };

  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  let saved = 0;
  for (const o of due) {
    lastAttemptAt.set(o.id, now);
    try {
      const tracking = await getTrackingNumber(accessToken, shopId, o.orderCode);
      if (tracking) {
        await prisma.order.update({
          where: { id: o.id },
          data: { trackingCode: tracking },
        });
        saved++;
      }
    } catch (err) {
      // Lỗi một đơn (đơn quá cũ, sàn chập chờn) không chặn các đơn còn lại.
      console.warn(
        `[Shopee Tracking] Chưa lấy được vận đơn ${o.orderCode}:`,
        (err as Error).message
      );
    }
  }
  return { checked: due.length, saved };
}

// ============================================================
// HỎI YÊU CẦU HOÀN CỦA MỘT ĐƠN NGAY (lát C, 29/10/2026 — màn quét đơn hoàn)
// ============================================================

export interface SyncShopeeReturnsForOrderResult extends SyncShopeeReturnsResult {
  /** Sàn có ít nhất một yêu cầu hoàn trên đơn này. */
  withReturns: boolean;
}

/**
 * Kho quét kiện mà đơn còn "Không hoàn" → hỏi sàn đúng đơn này một lần trước
 * khi trả kết quả (docs DON-HOAN-VA-SAO-KE.md mục 8). Cùng đường đi của quét bù
 * (`get_escrow_detail` → `return_order_sn_list` → `get_return_detail`, vì
 * `get_return_list` không lọc được theo mã đơn) nhưng KHÔNG phải lịch sử: yêu
 * cầu đang sống vẫn cắm Chờ hàng về. 1 + N call (N = số yêu cầu hoàn, thường 0–1).
 */
export async function syncShopeeReturnsForOrder(
  channel: Channel,
  orderCode: string
): Promise<SyncShopeeReturnsForOrderResult> {
  const result: SyncShopeeReturnsForOrderResult = { ...emptyReturnsResult(), withReturns: false };
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const ctx: ShopeeReturnApplyCtx = {
    channel,
    accessToken,
    shopId,
    nowSec: Math.floor(Date.now() / 1000),
    feeRate: shopeeFeeRate(channel),
    result,
    calls: { detail: 0, escrowRefresh: 0 },
    details: new Map(),
  };
  const escrow = await getEscrowDetail({ accessToken, shopId, orderSn: orderCode });
  const returnSns = (escrow.response?.return_order_sn_list ?? [])
    .map((sn) => String(sn ?? "").trim())
    .filter(Boolean);
  const group: ShopeeReturnDetail[] = [];
  for (const sn of returnSns) {
    const d = await getReturnDetail(accessToken, shopId, sn);
    if (!d) throw new Error(`get_return_detail ${sn} trả rỗng`);
    const entry: ShopeeReturnDetail = { ...d, return_sn: d.return_sn ?? sn, order_sn: orderCode };
    group.push(entry);
    ctx.details!.set(entry.return_sn!, entry);
  }
  result.scanned = group.length;
  if (group.length > 0) {
    result.withReturns = true;
    await recordShopeeReturnCodes(channel.id, group);
    await applyShopeeReturnGroup(ctx, orderCode, group);
  }
  return result;
}
