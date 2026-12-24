// ============================================================
// ĐỒNG BỘ ĐƠN HOÀN TIKTOK — RETURN & REFUND API (returns/search)
//
// Mirror luồng Lazada returns-sync (20/08, chốt anh Trung "không bịa giá"):
// đọc SỐ CỦA SÀN về yêu cầu hoàn — giải pháp (RETURN_AND_REFUND/REPLACEMENT =
// hàng về / REFUND = khách giữ hàng), tiền hoàn, trạng thái nguyên văn, số
// lượng SKU trả, mã vận đơn chiều hoàn — ghi vào cùng bộ cột Order mà
// computePnlRow đọc. Nhờ đó Lãi/Lỗ TikTok không phải tạm tính hoàn.
//
// Enum return_status theo docs 202309 (đối chiếu lại bằng log hình dạng khi
// shop and.not.or có yêu cầu hoàn thật): nhận diện CHẾT qua REJECT/CANCEL,
// XONG qua SUCCESS/COMPLETE. Với yêu cầu TRẢ HÀNG, sàn chỉ chuyển SUCCESS/
// COMPLETE sau khi kiện đã về seller (đối chiếu thật 16/09: yêu cầu
// RETURN_AND_REFUND ở RETURN_OR_REFUND_REQUEST_COMPLETE) → ghi returnDeliveredAt
// = update_time để P&L thu hồi giá vốn như Shopee LOGISTICS_DELIVERY_DONE.
//
// KHÁCH GIỮ HÀNG (02/10/2026, anh Trung: "khách được giữ hàng thì coi như mất cả
// giá vốn"): docs 202309 có cờ can_buyer_keep_item — sàn cho khách giữ hàng dù
// yêu cầu là trả hàng / đổi hàng. Cờ bật → coi như CHỈ HOÀN TIỀN: không cắm
// AWAITING, không ghi mốc kiện về, Lãi/Lỗ tính mất nguyên giá vốn. Dữ liệu thật
// 02/10/2026 (khoảng 360 đơn hoàn của 3 gian) CHƯA đơn nào mang cờ này và mẫu
// log hình dạng không có trường đó → nhánh này mới chỉ được kiểm bằng test.
//
// QUÉT BÙ THEO MÃ ĐƠN (02/10/2026, cơ chế chung ở ../return-lookup.ts): yêu
// cầu hoàn đã xong TRƯỚC ngày nối gian không bao giờ lọt vào lượt quét 2 / 7
// ngày → đơn có tiền hoàn trên bản kê bị coi là khách giữ hàng (đơn
// 585860564513293743 gian Giày Dép Đức Khải: lỗ 144.620 thay vì 4.620).
// backfillTiktokReturnsByOrder hỏi returns/search theo order_ids cho các đơn đó.
//
// KIỆN TRẢ ĐÃ VỀ TỚI SHOP KHI YÊU CẦU CHƯA ĐÓNG (23/11/2026, đơn 587267766969206097,
// docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 18): return_status đứng ở
// BUYER_SHIPPED_ITEM suốt từ lúc khách gửi tới khi hết hạn người bán kiểm hàng (~48
// giờ SAU khi hãng giao kiện về shop) — nhật ký records và hành trình đơn đều không
// có mốc "đã giao về shop". Dấu hiệu duy nhất: seller_next_action_response
// SELLER_RESPOND_RECEIVE_PACKAGE đổi hạn — xem tiktokReturnParcelArrivedAt.
//
// YÊU CẦU TRẢ HÀNG ĐÓNG ≠ KIỆN ĐÃ VỀ (13/12/2026, đơn 587293641962128754, docs/DOI-SOAT-DON-
// HOAN-HANG-LOAT-VA-THAT-THU.md mục 20–21): giả định 16/09 ở trên SAI cho ba ca — nhật ký
// records của 20 đơn thật:
//   · người bán hoàn tiền thẳng (DIRECT_REFUND, "không yêu cầu trả hàng") → không kiện nào về;
//   · khách tự gửi, sàn tự đóng khi hết hạn 14 ngày (SELLER_REJECT_RECEIVE_TIMEOUT) → sàn
//     không biết kiện đã về hay chưa;
//   · kiện về thật (SELLER_CONFIRM_RECEIVE / SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT) nhưng
//     Hubsell thấy yêu cầu lần đầu khi nó đã đóng → mốc bị ghi bằng update_time (trễ tới 12 ngày).
// returns/search không có trường nào tách được ba ca → lúc yêu cầu VỪA ĐÓNG mà đơn chưa có mốc
// kiện về và kho chưa cầm kiện, hỏi records MỘT lần (classifyTiktokReturnClosure). Không thêm
// cột: quyết định lúc đóng nằm ngay trong returnSolution / returnDeliveredAt, các lượt quét
// sau thấy trạng thái đã lưu là "đã đóng" thì không hỏi lại và không ghi đè.
//
// An toàn dữ liệu: trục returnStatus CHỈ đổi NONE ↔ AWAITING; đơn kho đã xử
// lý (RECEIVED trở đi) tuyệt đối không đụng. Hủy đơn (cancellations) nằm trên
// trục shippingStatus qua đồng bộ đơn, không phải trục hoàn.
// ============================================================

import type { Carrier, Channel, Prisma } from "@prisma/client";
import { ReturnSolution, ReturnStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { notify } from "../../services/notifications";
import { PLATFORM_RETURN_DONE_STATUSES } from "../invoice/adjust-order";
import { autoAdjustOnPlatformReturn } from "../../services/invoice-requests";
import { recordReturnCodes } from "../../services/order-return-codes";
import { returnLegCarrierOf } from "../../lib/return-carrier";
import { findOrdersPendingReturnLookup, markReturnLookupDone } from "../return-lookup";
import { getReturnRecords, searchReturns, type TikTokReturnOrder, type TikTokReturnRecord } from "./client";
import { TiktokRateLimitError } from "./rate-limit";
import { GatewayDeferError } from "../../services/marketplace-gateway";
import { getValidAccessToken } from "./service";
import type { SyncCompleteness } from "../sync-contract";
import { expandReturnKeys, needsReturnKeyExpand, returnedQtyOf } from "../order-line-keys";
import { complaintDuePatch } from "../../lib/return-complaint-due";

/** Trần trang mỗi lượt (50 yêu cầu/trang). */
const MAX_PAGES = 40;

/** Yêu cầu đã CHẾT — bị từ chối/hủy, không còn gì quay về. */
export function isDeadTiktokReturn(ro: Pick<TikTokReturnOrder, "return_status">): boolean {
  const s = (ro.return_status ?? "").toUpperCase();
  return s.includes("REJECT") || s.includes("CANCEL");
}

/** Yêu cầu trả hàng / đổi hàng mà sàn cho khách GIỮ HÀNG (can_buyer_keep_item). */
export function isTiktokBuyerKeepsItem(
  ro: Pick<TikTokReturnOrder, "return_type" | "can_buyer_keep_item">
): boolean {
  const t = (ro.return_type ?? "").toUpperCase();
  return ro.can_buyer_keep_item === true && (t.includes("RETURN") || t.includes("REPLACEMENT"));
}

/**
 * Giải pháp hoàn từ return_type: RETURN_AND_REFUND / REPLACEMENT → hàng về
 * (kho cần đón kiện; đổi hàng cũng là kiện quay lại); REFUND → khách giữ hàng.
 * Sàn bật can_buyer_keep_item → khách giữ hàng dù loại yêu cầu là trả / đổi.
 */
export function tiktokReturnSolutionOf(
  ro: Pick<TikTokReturnOrder, "return_type" | "can_buyer_keep_item">
): ReturnSolution | null {
  const t = (ro.return_type ?? "").toUpperCase();
  if (!t) return null;
  if (isTiktokBuyerKeepsItem(ro)) return ReturnSolution.REFUND_ONLY;
  if (t.includes("RETURN") || t.includes("REPLACEMENT")) return ReturnSolution.RETURN_REFUND;
  if (t.includes("REFUND")) return ReturnSolution.REFUND_ONLY;
  return null;
}

/** Tiền hoàn sàn báo của một yêu cầu (refund_total; thiếu thì cộng từng dòng). */
export function tiktokRefundOf(ro: TikTokReturnOrder): number {
  const total = Number(ro.refund_amount?.refund_total ?? 0) || 0;
  if (total > 0) return total;
  return (ro.return_line_items ?? []).reduce(
    (s, li) => s + (Number(li.refund_amount?.refund_total ?? 0) || 0),
    0
  );
}

/** Trạng thái sàn = kiện trả đã về tay seller (chỉ áp cho giải pháp TRẢ HÀNG). */
export function isTiktokReturnDelivered(status?: string | null): boolean {
  const s = (status ?? "").toUpperCase();
  return s.endsWith("_SUCCESS") || s.endsWith("_COMPLETE");
}

/** Hạn sàn cho người bán kiểm hàng sau khi kiện trả về tới shop. */
const RECEIVE_PACKAGE_WINDOW_SEC = 48 * 60 * 60;
/** Dung sai khi so hạn (tự chọn; cả 6 mẫu thật lệch đúng 0 giây). */
const RECEIVE_PACKAGE_TOLERANCE_SEC = 60 * 60;

/**
 * Mốc hãng giao KIỆN TRẢ về tới shop khi yêu cầu còn ở BUYER_SHIPPED_ITEM — null nếu
 * chưa về / không đủ căn cứ.
 *
 * Căn cứ (payload thật 23/11/2026, 10 yêu cầu của một gian, scripts/tiktok-return-leg-probe.ts):
 *   · kiện còn trên đường (4 / 4): hạn SELLER_RESPOND_RECEIVE_PACKAGE = lúc khách gửi + 14 ngày;
 *   · kiện đã về shop (6 / 6, kho đã quét nhận ngay sau đó): sàn cập nhật yêu cầu KHÔNG kèm
 *     dòng nhật ký nào và đặt lại hạn = update_time + đúng 48 giờ → update_time chính là
 *     lúc kiện về.
 * So chặt (48 giờ ± 1 giờ) để thà sót còn hơn báo "đã về" oan: sót thì giữ như trước
 * (chờ yêu cầu sang SUCCESS / COMPLETE). Sàn đổi số giờ kiểm hàng → hàm này trả null,
 * không báo sai.
 */
export function tiktokReturnParcelArrivedAt(
  ro: Pick<TikTokReturnOrder, "return_status" | "update_time" | "seller_next_action_response">
): Date | null {
  if ((ro.return_status ?? "").toUpperCase() !== "BUYER_SHIPPED_ITEM") return null;
  const updated = Number(ro.update_time ?? 0);
  if (!(updated > 0)) return null;
  const next = Array.isArray(ro.seller_next_action_response) ? ro.seller_next_action_response : [];
  const receive = next.find((a) => (a?.action ?? "").toUpperCase() === "SELLER_RESPOND_RECEIVE_PACKAGE");
  const deadline = Number(receive?.deadline ?? 0);
  if (!(deadline > 0)) return null;
  const gap = deadline - updated;
  if (Math.abs(gap - RECEIVE_PACKAGE_WINDOW_SEC) > RECEIVE_PACKAGE_TOLERANCE_SEC) return null;
  return new Date(updated * 1000);
}

/**
 * HẠN KHIẾU NẠI sàn trả cho kiện trả ĐÃ VỀ shop = hạn SELLER_RESPOND_RECEIVE_PACKAGE (quá hạn
 * sàn tự hoàn tiền cho khách) — null khi kiện chưa về / sàn không cho hạn.
 *
 * Chỉ nhận hạn khi nó đúng là "kiện về + 48 giờ": so với update_time (lượt đọc ngay lúc kiện
 * về) hoặc với mốc kiện về đã lưu (yêu cầu bị cập nhật thêm sau đó, update_time trôi đi).
 * Kiện còn trên đường thì cùng trường này mang "khách gửi + 14 ngày" — không phải hạn khiếu
 * nại, không lấy (docs/HAN-KHIEU-NAI-DON-HOAN.md mục 1.2).
 */
export function tiktokReturnSellerDue(
  ro: Pick<TikTokReturnOrder, "return_status" | "update_time" | "seller_next_action_response">,
  deliveredAt: Date | null
): Date | null {
  if ((ro.return_status ?? "").toUpperCase() !== "BUYER_SHIPPED_ITEM") return null;
  const next = Array.isArray(ro.seller_next_action_response) ? ro.seller_next_action_response : [];
  const receive = next.find((a) => (a?.action ?? "").toUpperCase() === "SELLER_RESPOND_RECEIVE_PACKAGE");
  const deadline = Number(receive?.deadline ?? 0);
  if (!(deadline > 0)) return null;
  const anchors = [Number(ro.update_time ?? 0), deliveredAt ? Math.floor(deliveredAt.getTime() / 1000) : 0];
  const matches = anchors.some(
    (a) => a > 0 && Math.abs(deadline - a - RECEIVE_PACKAGE_WINDOW_SEC) <= RECEIVE_PACKAGE_TOLERANCE_SEC
  );
  return matches ? new Date(deadline * 1000) : null;
}

// ───────── Yêu cầu trả hàng ĐÓNG mà đơn chưa có mốc kiện về (13/12/2026) ─────────

/** Sàn đóng yêu cầu trả hàng theo cách nào — đọc từ nhật ký records của yêu cầu. */
export type TiktokReturnClosure =
  /** Người bán hoàn tiền thẳng, khách chưa gửi gì: khách giữ hàng, không kiện nào về. */
  | { kind: "KEPT_BY_BUYER" }
  /** Kiện về thật: hãng giao về shop ("carrier") hoặc người bán bấm đã nhận ("seller"). */
  | { kind: "ARRIVED"; at: Date; by: "carrier" | "seller" }
  /** Sàn hoàn tiền / tự đóng mà không có căn cứ kiện đã về — chỉ kho quét mới xác nhận được. */
  | { kind: "NO_ARRIVAL" }
  /** Nhật ký không thuộc mẫu nào đã đối chiếu (trọng tài, sự kiện lạ…) → giữ cách ghi cũ. */
  | { kind: "UNKNOWN" };

const recordMs = (r: TikTokReturnRecord): number => {
  const n = Number(r.create_time ?? 0);
  if (!(n > 0)) return 0;
  return n > 1e12 ? n : n * 1000;
};

/**
 * Phân loại cách sàn đóng một yêu cầu TRẢ HÀNG từ nhật ký records — hàm thuần.
 *
 * Căn cứ (payload thật 12–13/12/2026, 20 đơn / 8 gian, docs mục 20–21):
 *   · SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT (SYSTEM): hết hạn 48 giờ kiểm hàng SAU KHI hãng
 *     giao kiện về shop → kiện về lúc sự kiện − 48 giờ (1 / 1 đơn có mốc 48 giờ đã lưu khớp
 *     tới giây; 10 / 10 đơn mang sự kiện này đều là kiện sàn tự gom);
 *   · SELLER_CONFIRM_RECEIVE (SELLER): người bán bấm đã nhận → mốc = giờ bấm (2 đơn có mốc
 *     48 giờ: bấm sau lúc kiện về 12 phút và 3 giờ);
 *   · DIRECT_REFUND (SELLER, "hoàn tiền mà không yêu cầu trả hàng") khi khách CHƯA gửi kiện
 *     → khách giữ hàng (4 / 4); khách đã gửi rồi mới hoàn thẳng → kiện có thể còn về, chưa có căn cứ;
 *   · SELLER_REJECT_RECEIVE_TIMEOUT (SYSTEM, không có chữ DELIVERED): khách tự gửi, hết hạn
 *     "khách gửi + 14 ngày" sàn tự hoàn tiền — sàn không theo dõi kiện này (1 / 1);
 *   · HOÀN TIỀN MỘT PHẦN (13/12/2026, 4 / 4 đơn — chạy chỉ xem 68 đơn cũ): người bán đề nghị
 *     hoàn một phần, khách đồng ý và giữ hàng. Hai bước đó trong nhật ký KHÔNG có tên sự kiện
 *     (event trống) nên nhận bằng chính yêu cầu của returns/search
 *     (isTiktokPartialRefundAccepted) + nhật ký không có BUYER_SHIPPED.
 * Còn lại → UNKNOWN: thà giữ cách ghi cũ còn hơn đoán.
 */
export function classifyTiktokReturnClosure(
  records: TikTokReturnRecord[],
  request?: TikTokReturnOrder
): TiktokReturnClosure {
  const of = (name: string) => records.filter((r) => (r.event ?? "").trim().toUpperCase() === name);
  const delivered = of("SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT");
  const confirmed = of("SELLER_CONFIRM_RECEIVE");
  if (delivered.length > 0 || confirmed.length > 0) {
    const marks: { at: number; by: "carrier" | "seller" }[] = [];
    for (const r of delivered) {
      const t = recordMs(r);
      if (t > 0) marks.push({ at: t - RECEIVE_PACKAGE_WINDOW_SEC * 1000, by: "carrier" });
    }
    for (const r of confirmed) {
      const t = recordMs(r);
      if (t > 0) marks.push({ at: t, by: "seller" });
    }
    if (marks.length === 0) return { kind: "UNKNOWN" };
    const first = marks.reduce((a, b) => (b.at < a.at ? b : a));
    return { kind: "ARRIVED", at: new Date(first.at), by: first.by };
  }
  const shipped = of("BUYER_SHIPPED").length > 0;
  if (of("DIRECT_REFUND").length > 0) return shipped ? { kind: "NO_ARRIVAL" } : { kind: "KEPT_BY_BUYER" };
  if (of("SELLER_REJECT_RECEIVE_TIMEOUT").length > 0) return { kind: "NO_ARRIVAL" };
  if (!shipped && request && isTiktokPartialRefundAccepted(request)) return { kind: "KEPT_BY_BUYER" };
  return { kind: "UNKNOWN" };
}

/**
 * Yêu cầu trả hàng đã chuyển thành HOÀN TIỀN MỘT PHẦN: người bán đề nghị, khách không từ chối.
 * Payload thật 13/12/2026 (4 đơn / 4 gian): seller_proposed_return_type = "PARTIAL_REFUND",
 * partial_refund = { amount, currency }, buyer_rejected_partial_refund = false; yêu cầu vẫn là
 * RETURN_AND_REFUND và đóng ở ..._COMPLETE, không có mã vận đơn hoàn.
 */
export function isTiktokPartialRefundAccepted(ro: TikTokReturnOrder): boolean {
  if (String(ro.seller_proposed_return_type ?? "").trim().toUpperCase() !== "PARTIAL_REFUND") return false;
  if (ro.partial_refund == null || typeof ro.partial_refund !== "object") return false;
  return ro.buyer_rejected_partial_refund !== true;
}

/** Trạng thái hoàn hiện tại của đơn — phần planner cần nhìn (mirror Lazada). */
export interface TiktokReturnFlagState {
  returnStatus: ReturnStatus;
  returnRequestedAt: Date | null;
  returnTrackingCode: string | null;
  /** Hãng chiều hoàn đang lưu (24/12/2026). Không truyền = nơi gọi không đọc cột này → chỉ ghi khi mã hoàn đổi. */
  returnCarrier?: Carrier | null;
  returnSolution?: ReturnSolution | null;
  platformRefundAmount?: number;
  platformReturnStatus?: string | null;
  returnDeliveredAt?: Date | null;
  /** Hạn khiếu nại sàn trả đang lưu (23/11/2026) — thiếu = chưa có. */
  returnComplaintDueAt?: Date | null;
  returnComplaintDueProvisional?: boolean;
}

export interface TiktokReturnUpdatePlan {
  data: {
    returnStatus?: ReturnStatus;
    returnRequestedAt?: Date | null;
    returnTrackingCode?: string | null;
    returnCarrier?: Carrier | null;
    returnSolution?: ReturnSolution | null;
    platformRefundAmount?: number;
    platformReturnStatus?: string | null;
    returnDeliveredAt?: Date | null;
    returnComplaintDueAt?: Date | null;
    returnComplaintDueProvisional?: boolean;
  };
  flagged: boolean;
  unflagged: boolean;
  trackingSaved: boolean;
  /** Vừa ghi mốc kiện hoàn về tay theo sàn. */
  delivered: boolean;
  /** Có yêu cầu trả / đổi hàng còn sống mà sàn cho khách giữ hàng. */
  keptByBuyer: boolean;
  /** Số lượng trả theo seller_sku (mỗi return_line_item = 1 đơn vị) — null =
   *  không có dữ liệu; map RỖNG khi chỉ hoàn tiền. */
  itemReturns: Map<string, number> | null;
  /**
   * Cùng số lượng theo sku_id (return_line_items không có product_id): khớp
   * phần sku_id của OrderItem.externalId (id trước, mã sau — 18/10/2026); dòng
   * chưa có id tra khóa có đuôi "-skuId" qua ChannelProduct (expandReturnKeys).
   */
  itemReturnsBySkuId: Map<string, number> | null;
}

export interface PlanTiktokReturnOptions {
  /**
   * Lượt QUÉT BÙ lịch sử: yêu cầu trả hàng đã xong từ trước khi Hubsell đọc
   * được → vẫn ghi giải pháp / tiền hoàn / mốc kiện về, nhưng KHÔNG cắm
   * AWAITING (kho không còn kiện nào để quét, cắm vào là sinh cảnh báo "quá hạn
   * chưa về tay" oan cho đơn đã xong cả tháng).
   */
  historical?: boolean;
  /**
   * Cách sàn đóng yêu cầu, theo return_id — nơi gọi hỏi records cho yêu cầu mà
   * tiktokReturnClosureToAsk chỉ ra. Không có mục cho một yêu cầu = không hỏi → ghi như cũ.
   */
  closures?: ReadonlyMap<string, TiktokReturnClosure>;
  /**
   * XÉT LẠI đơn cũ (scripts/tiktok-return-closure-recheck.ts): yêu cầu đã đóng từ trước và
   * mốc kiện về đã ghi theo cách cũ → cho phép sửa lại theo `closures`. Lượt quét thường
   * KHÔNG bật: ở đó trạng thái đã lưu "đã đóng" nghĩa là đã quyết, không ghi đè.
   */
  recheckClosed?: boolean;
}

const toMs = (sec: number | undefined) => (sec && sec > 0 ? sec * 1000 : 0);

/**
 * QUYẾT ĐỊNH thuần (không API, không DB) cho MỘT đơn từ các yêu cầu hoàn của
 * nó. Export để vitest kiểm bằng payload chuẩn.
 */
export function planTiktokReturnUpdate(
  group: TikTokReturnOrder[],
  order: TiktokReturnFlagState,
  nowMs: number,
  opts: PlanTiktokReturnOptions = {}
): TiktokReturnUpdatePlan {
  const plan: TiktokReturnUpdatePlan = {
    data: {},
    flagged: false,
    unflagged: false,
    trackingSaved: false,
    delivered: false,
    keptByBuyer: false,
    itemReturns: null,
    itemReturnsBySkuId: null,
  };

  const relevant = group.filter((ro) => tiktokReturnSolutionOf(ro) !== null);
  const alive = relevant.filter((ro) => !isDeadTiktokReturn(ro));
  const newestOf = (list: TikTokReturnOrder[]) =>
    [...list].sort((a, b) => toMs(b.update_time) - toMs(a.update_time))[0];

  if (alive.length === 0) {
    if (order.returnStatus === ReturnStatus.AWAITING) {
      plan.data.returnStatus = ReturnStatus.NONE;
      plan.data.returnRequestedAt = null;
      plan.data.returnTrackingCode = null;
      plan.data.returnCarrier = null;
      plan.unflagged = true;
    }
    if (order.returnSolution != null) plan.data.returnSolution = null;
    if ((order.platformRefundAmount ?? 0) !== 0) plan.data.platformRefundAmount = 0;
    if (relevant.length > 0) {
      const st = (newestOf(relevant)?.return_status ?? "").toUpperCase() || null;
      if (st !== (order.platformReturnStatus ?? null)) plan.data.platformReturnStatus = st;
    }
    // Yêu cầu chết hết → không còn hạn khiếu nại nào.
    Object.assign(plan.data, complaintDuePatch(null, order));
    return plan;
  }

  const newest = newestOf(alive);
  const status = (newest.return_status ?? "").toUpperCase() || null;
  const closure = opts.closures?.get(String(newest.return_id));
  /** Yêu cầu đã đóng từ lượt trước → cách đóng đã quyết lúc đó (xem đầu tệp, 13/12/2026). */
  const wasDone = opts.recheckClosed !== true && isTiktokReturnDelivered(order.platformReturnStatus);
  // Lúc đóng đã chốt "khách giữ hàng" (người bán hoàn tiền thẳng) → các lượt sau giữ nguyên,
  // không lật về "hàng về" chỉ vì return_type vẫn là RETURN_AND_REFUND.
  const keptAtClosure =
    wasDone &&
    !closure &&
    order.returnSolution === ReturnSolution.REFUND_ONLY &&
    isTiktokReturnDelivered(status) &&
    tiktokReturnSolutionOf(newest) === ReturnSolution.RETURN_REFUND;
  const solutionOf = (ro: TikTokReturnOrder): ReturnSolution | null => {
    const base = tiktokReturnSolutionOf(ro);
    if (base !== ReturnSolution.RETURN_REFUND || ro !== newest) return base;
    if (closure?.kind === "KEPT_BY_BUYER" || keptAtClosure) return ReturnSolution.REFUND_ONLY;
    return base;
  };

  // Có bất kỳ yêu cầu TRẢ HÀNG còn sống → hàng sẽ về; chỉ toàn REFUND → khách giữ.
  const hasReturn = alive.some((ro) => solutionOf(ro) === ReturnSolution.RETURN_REFUND);
  const solution = hasReturn ? ReturnSolution.RETURN_REFUND : ReturnSolution.REFUND_ONLY;
  const refundOnly = solution === ReturnSolution.REFUND_ONLY;
  plan.keptByBuyer = alive.some(
    (ro) => isTiktokBuyerKeepsItem(ro) || tiktokReturnSolutionOf(ro) !== solutionOf(ro)
  );

  const refund = alive.reduce((s, ro) => s + tiktokRefundOf(ro), 0);
  // Yêu cầu còn sống mới nhất CÓ mã vận đơn hoàn — lấy cả tên hãng sàn ghi trên chính yêu cầu đó.
  const trackingSource =
    [...alive]
      .sort((a, b) => toMs(b.update_time) - toMs(a.update_time))
      .find((ro) => ro.return_tracking_number?.trim()) ?? null;
  const tracking = trackingSource?.return_tracking_number?.trim() ?? null;
  const requestedMs = Math.min(...alive.map((ro) => toMs(ro.create_time) || nowMs));

  const finishedBeforeSeen = opts.historical === true && isTiktokReturnDelivered(status);
  if (order.returnStatus === ReturnStatus.NONE && !refundOnly && !finishedBeforeSeen) {
    plan.data.returnStatus = ReturnStatus.AWAITING;
    plan.data.returnRequestedAt = new Date(requestedMs || nowMs);
    plan.flagged = true;
  } else if (order.returnStatus === ReturnStatus.AWAITING && refundOnly) {
    plan.data.returnStatus = ReturnStatus.NONE;
    plan.data.returnRequestedAt = null;
    plan.data.returnTrackingCode = null;
    plan.data.returnCarrier = null;
    plan.unflagged = true;
  } else if (order.returnStatus === ReturnStatus.AWAITING && !order.returnRequestedAt && requestedMs) {
    plan.data.returnRequestedAt = new Date(requestedMs);
  }
  if (!refundOnly && tracking) {
    // Hãng chiều hoàn đi cùng mã vận đơn hoàn (lib/return-carrier.ts); đơn cũ đã có mã mà chưa có hãng thì điền nốt.
    const leg = returnLegCarrierOf({ providerName: trackingSource?.return_provider_name, trackingCode: tracking });
    if (tracking !== order.returnTrackingCode) {
      plan.data.returnTrackingCode = tracking;
      plan.data.returnCarrier = leg;
      plan.trackingSaved = true;
    } else if (order.returnCarrier !== undefined && order.returnCarrier !== leg) {
      plan.data.returnCarrier = leg;
    }
  }

  if (solution !== (order.returnSolution ?? null)) plan.data.returnSolution = solution;
  if (refund !== (order.platformRefundAmount ?? 0)) plan.data.platformRefundAmount = refund;
  if (status !== (order.platformReturnStatus ?? null)) plan.data.platformReturnStatus = status;

  // Kiện trả đã về tay theo sàn — ghi MỘT lần; kho quét nhận sau vẫn là mốc vật lý
  // riêng (returnStatus). Hai căn cứ:
  //   · yêu cầu TRẢ HÀNG sang SUCCESS / COMPLETE (mốc = update_time lúc đó);
  //   · yêu cầu còn BUYER_SHIPPED_ITEM nhưng sàn đã mở hạn 48 giờ kiểm hàng = hãng vừa
  //     giao kiện về shop (tiktokReturnParcelArrivedAt) — sớm hơn căn cứ trên ~2 ngày,
  //     đúng lúc kho cần biết để quét nhận.
  //
  // Yêu cầu ĐÓNG mà chưa có mốc (13/12/2026): đóng chưa chắc là kiện đã về — nơi gọi hỏi
  // records một lần (`closures`). Kiện về thật → mốc đúng giờ về; không có căn cứ → KHÔNG ghi
  // (kho quét mới xác nhận); không hỏi được / không phân loại được → ghi update_time như cũ.
  const inHand = order.returnStatus !== ReturnStatus.NONE && order.returnStatus !== ReturnStatus.AWAITING;
  if (!refundOnly && !order.returnDeliveredAt) {
    let arrivedAt: Date | null = null;
    if (isTiktokReturnDelivered(status)) {
      if (closure?.kind === "ARRIVED") arrivedAt = new Date(Math.min(closure.at.getTime(), nowMs));
      else if (closure?.kind === "NO_ARRIVAL") arrivedAt = null;
      // Lượt trước đã thấy yêu cầu đóng và cố ý để trống mốc → không ghi lại bằng update_time.
      else if (!closure && wasDone && !inHand) arrivedAt = null;
      else arrivedAt = new Date(toMs(newest.update_time) || nowMs);
    } else if (solutionOf(newest) === ReturnSolution.RETURN_REFUND) {
      arrivedAt = tiktokReturnParcelArrivedAt(newest);
    }
    if (arrivedAt) {
      plan.data.returnDeliveredAt = arrivedAt;
      plan.delivered = true;
    }
  } else if (
    !refundOnly &&
    order.returnDeliveredAt &&
    opts.recheckClosed === true &&
    closure &&
    !inHand &&
    isTiktokReturnDelivered(status)
  ) {
    // XÉT LẠI đơn cũ: mốc đã ghi bằng update_time lúc yêu cầu đóng.
    if (closure.kind === "NO_ARRIVAL") {
      plan.data.returnDeliveredAt = null;
    } else if (closure.kind === "ARRIVED") {
      const at = Math.min(closure.at.getTime(), nowMs);
      if (Math.abs(at - order.returnDeliveredAt.getTime()) >= 60_000) plan.data.returnDeliveredAt = new Date(at);
    }
  }
  // Khách giữ hàng mà trước đây đã lỡ ghi mốc kiện về (bản chưa đọc cờ
  // can_buyer_keep_item) → gỡ mốc, kẻo Lãi/Lỗ thu hồi giá vốn của hàng không về.
  // Kho đã quét nhận (RECEIVED trở đi) thì Lãi/Lỗ tin kho, không phụ thuộc mốc này.
  if (refundOnly && order.returnDeliveredAt) {
    plan.data.returnDeliveredAt = null;
  }

  // Hạn khiếu nại sàn trả: chỉ có khi kiện trả đã về shop (hạn 48 giờ kiểm hàng). Yêu cầu
  // đóng rồi thì sàn thôi trả trường này → giữ hạn đã lưu. Khách giữ hàng → xóa.
  if (refundOnly) {
    Object.assign(plan.data, complaintDuePatch(null, order));
  } else if (solutionOf(newest) === ReturnSolution.RETURN_REFUND) {
    const due = tiktokReturnSellerDue(newest, plan.data.returnDeliveredAt ?? order.returnDeliveredAt ?? null);
    Object.assign(plan.data, complaintDuePatch(due ? { dueAt: due, provisional: false } : "keep", order));
  }

  const map = new Map<string, number>();
  const bySkuId = new Map<string, number>();
  if (!refundOnly) {
    for (const ro of alive) {
      if (solutionOf(ro) !== ReturnSolution.RETURN_REFUND) continue;
      for (const li of ro.return_line_items ?? []) {
        const sku = li.seller_sku?.trim() || li.sku_id?.trim() || "";
        if (!sku) continue;
        map.set(sku, (map.get(sku) ?? 0) + 1);
        const skuId = li.sku_id?.trim();
        if (skuId) bySkuId.set(skuId, (bySkuId.get(skuId) ?? 0) + 1);
      }
    }
  }
  plan.itemReturns = map;
  plan.itemReturnsBySkuId = bySkuId;
  return plan;
}

/**
 * Yêu cầu cần hỏi records để biết sàn đóng nó theo cách nào — null = không cần hỏi. Hàm thuần.
 *
 * TIẾT CHẾ lệnh gọi sàn — chỉ hỏi khi câu trả lời đổi được điều sẽ ghi:
 *   · yêu cầu mới nhất còn sống là TRẢ HÀNG và sàn vừa đóng nó (trạng thái ĐÃ LƯU chưa phải
 *     "đã đóng" → mỗi yêu cầu hỏi đúng một lần);
 *   · đơn chưa có mốc kiện về (kiện về lúc Hubsell đang theo dõi thì mốc 48 giờ đã ghi rồi —
 *     prod từ 26/11: 3.391 / 5.456 yêu cầu đóng thuộc diện này, không hỏi);
 *   · kho chưa cầm kiện (kho quét rồi thì kho là căn cứ).
 * `recheck` = xét lại đơn cũ: bỏ hai điều kiện "vừa đóng" + "chưa có mốc", thay bằng "mốc đã
 * ghi lúc đóng" (đơn chưa từng có hạn 48 giờ — có hạn tức hãng đã báo kiện về).
 */
export function tiktokReturnClosureToAsk(
  group: TikTokReturnOrder[],
  order: TiktokReturnFlagState,
  opts: { recheck?: boolean } = {}
): TikTokReturnOrder | null {
  const alive = group.filter((ro) => tiktokReturnSolutionOf(ro) !== null && !isDeadTiktokReturn(ro));
  if (alive.length === 0) return null;
  const newest = [...alive].sort((a, b) => toMs(b.update_time) - toMs(a.update_time))[0];
  if (!newest.return_id) return null;
  if (tiktokReturnSolutionOf(newest) !== ReturnSolution.RETURN_REFUND) return null;
  if (!isTiktokReturnDelivered(newest.return_status)) return null;
  if (order.returnStatus !== ReturnStatus.NONE && order.returnStatus !== ReturnStatus.AWAITING) return null;
  if (opts.recheck) {
    if (order.returnSolution !== ReturnSolution.RETURN_REFUND) return null;
    if (!order.returnDeliveredAt || order.returnComplaintDueAt) return null;
    return newest;
  }
  if (isTiktokReturnDelivered(order.platformReturnStatus)) return null;
  if (order.returnDeliveredAt) return null;
  return newest;
}

/**
 * Công tắc hỏi records lúc yêu cầu trả hàng đóng — env TIKTOK_RETURN_CLOSURE_CHECK:
 *   · "on" / "1"   = BẬT: ghi theo nhật ký;
 *   · "0" / "off"  = tắt hẳn (không hỏi, ghi như trước 13/12/2026);
 *   · còn lại / không đặt = CHẠY BÓNG: có hỏi + ghi log quyết định (tìm "[closure-shadow]")
 *     nhưng dữ liệu ghi Y NHƯ CŨ — không đổi mốc kiện về, không đổi Lãi/Lỗ.
 * Mặc định là chạy bóng (anh Trung 13/12/2026: "Push chạy bóng"): chỉ bật sau khi đã soi log
 * + mô phỏng quảng cáo trước / sau. Bật = đặt env, không cần deploy mã.
 */
export function tiktokReturnClosureMode(): "off" | "shadow" | "on" {
  const v = (process.env.TIKTOK_RETURN_CLOSURE_CHECK ?? "").trim().toLowerCase();
  if (v === "0" || v === "off") return "off";
  if (v === "on" || v === "1") return "on";
  return "shadow";
}

/**
 * Trần số lần hỏi records mỗi lượt ghi của một gian (env TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP).
 * 60 là số TỰ CHỌN: prod 26/11–12/12 có ~120 yêu cầu / ngày cần hỏi trên TOÀN hệ thống; chỉ
 * gian mới nối mới dồn (gian nhiều nhất 725 yêu cầu trong tuần đầu) — phần vượt trần để lượt sau.
 */
function closureCheckBudget(): number {
  const v = Math.trunc(Number(process.env.TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP));
  return Number.isFinite(v) && v >= 0 ? v : 60;
}

/** Hỏi records lỗi mà yêu cầu vừa đổi trong khoảng này → để lượt sau hỏi lại; cũ hơn → ghi như cũ. */
const CLOSURE_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface SyncTiktokReturnsResult extends SyncCompleteness {
  scanned: number;
  flagged: number;
  unflagged: number;
  trackingSaved: number;
  /** Số đơn vừa ghi mốc kiện hoàn về tay theo sàn. */
  delivered: number;
  itemsUpdated: number;
  ordersNotFound: number;
  /** Số đơn có yêu cầu trả / đổi hàng mà sàn cho khách giữ hàng. */
  keptByBuyer: number;
  /** Số yêu cầu vừa đóng đã hỏi records (1 lệnh gọi sàn mỗi yêu cầu). */
  closureChecked: number;
  /** Trong đó: sàn đóng mà không có căn cứ kiện về → không ghi mốc. */
  closureNoArrival: number;
  /** Đơn để lượt sau: vượt trần hỏi của lượt, hoặc hỏi lỗi khi yêu cầu vừa đóng. */
  closurePending: number;
}

export interface SyncTiktokReturnsOptions {
  /** Quét yêu cầu hoàn BIẾN ĐỘNG trong N ngày gần nhất. Mặc định 7. */
  daysBack?: number;
}

let shapeLogged = false;

/** Đọc đơn theo lô mã đơn — một câu cho cả lô, không hỏi database từng đơn. */
const ORDER_LOAD_CHUNK = 100;

const RETURN_ORDER_SELECT = {
  id: true,
  orderCode: true,
  returnStatus: true,
  returnRequestedAt: true,
  returnTrackingCode: true,
  returnCarrier: true,
  returnSolution: true,
  platformRefundAmount: true,
  platformReturnStatus: true,
  returnDeliveredAt: true,
  returnComplaintDueAt: true,
  returnComplaintDueProvisional: true,
  returnLookupAt: true,
  items: { select: { id: true, channelSku: true, externalId: true, returnedQuantity: true } },
} satisfies Prisma.OrderSelect;

/** Gom yêu cầu hoàn theo mã đơn. */
function groupReturnsByOrder(returns: Iterable<TikTokReturnOrder>): Map<string, TikTokReturnOrder[]> {
  const byOrder = new Map<string, TikTokReturnOrder[]>();
  for (const ro of returns) {
    const code = String(ro.order_id ?? "").trim();
    if (!code) continue;
    const list = byOrder.get(code);
    if (list) list.push(ro);
    else byOrder.set(code, [ro]);
  }
  return byOrder;
}

function emptyReturnsResult(): SyncTiktokReturnsResult {
  return {
    pages: 0,
    truncated: false,
    scanned: 0,
    flagged: 0,
    unflagged: 0,
    trackingSaved: 0,
    delivered: 0,
    itemsUpdated: 0,
    ordersNotFound: 0,
    keptByBuyer: 0,
    closureChecked: 0,
    closureNoArrival: 0,
    closurePending: 0,
  };
}

/** Quyết định cho một đơn — lượt xét lại đơn cũ dùng để in báo cáo. */
export interface TiktokReturnApplyPreview {
  orderId: string;
  orderCode: string;
  returnId: string | null;
  closure: TiktokReturnClosure | null;
  plan: TiktokReturnUpdatePlan;
}

interface ApplyTiktokReturnOptions extends Omit<PlanTiktokReturnOptions, "closures"> {
  /** Nhận quyết định của từng đơn (để in báo cáo) — không đổi việc ghi. */
  observe?: (row: TiktokReturnApplyPreview) => void;
  /** CHỈ XEM: không ghi đơn, không lập điều chỉnh hóa đơn, không gửi chuông. */
  dryRun?: boolean;
  /**
   * Số lần hỏi records còn lại của CẢ lượt — nơi gọi chia lô (quét bù theo mã đơn) truyền
   * cùng một đối tượng cho mọi lô. Không truyền = một trần riêng cho lần gọi này.
   */
  closureBudget?: { left: number };
}

/**
 * Phản ánh các nhóm yêu cầu hoàn (đã gom theo mã đơn) vào Order — phần GHI dùng
 * chung cho lượt quét theo thời gian và lượt quét bù theo mã đơn. Đơn nào đi qua
 * đây cũng được đóng mốc returnLookupAt (đã đọc yêu cầu hoàn của sàn một lần).
 */
async function applyTiktokReturnGroups(
  channel: Channel,
  byOrder: Map<string, TikTokReturnOrder[]>,
  result: SyncTiktokReturnsResult,
  opts: ApplyTiktokReturnOptions = {}
): Promise<{ pendingOrderIds: string[] }> {
  const nowMs = Date.now();
  const pendingOrderIds: string[] = [];
  const closureMode = opts.recheckClosed ? "on" : tiktokReturnClosureMode();
  const closureBudget = opts.closureBudget ?? { left: closureCheckBudget() };
  let closureAuth: { accessToken: string; shopCipher: string } | null = null;
  const codes = [...byOrder.keys()];
  // Lưu return_id để tìm đơn bằng mã yêu cầu hoàn. Trước vòng dưới: vòng đó có nhánh để đơn sang lượt
  // sau và ném lỗi giữa chừng khi sàn quá tải.
  if (!opts.dryRun) {
    await recordReturnCodes(
      channel.id,
      [...byOrder].flatMap(([orderCode, group]) => group.map((ro) => ({ code: ro.return_id, orderCode })))
    );
  }
  for (let i = 0; i < codes.length; i += ORDER_LOAD_CHUNK) {
    const chunk = codes.slice(i, i + ORDER_LOAD_CHUNK);
    const orders = await prisma.order.findMany({
      where: { channelId: channel.id, orderCode: { in: chunk } },
      select: RETURN_ORDER_SELECT,
    });
    result.ordersNotFound += chunk.length - orders.length;

    for (const order of orders) {
      const group = byOrder.get(order.orderCode) ?? [];
      const state: TiktokReturnFlagState = {
        returnStatus: order.returnStatus,
        returnRequestedAt: order.returnRequestedAt,
        returnTrackingCode: order.returnTrackingCode,
        returnCarrier: order.returnCarrier,
        returnSolution: order.returnSolution,
        platformRefundAmount: Number(order.platformRefundAmount),
        platformReturnStatus: order.platformReturnStatus,
        returnDeliveredAt: order.returnDeliveredAt,
        returnComplaintDueAt: order.returnComplaintDueAt,
        returnComplaintDueProvisional: order.returnComplaintDueProvisional,
      };

      // Yêu cầu trả hàng vừa đóng mà đơn chưa có mốc kiện về → hỏi records một lần (đầu tệp).
      let closure: TiktokReturnClosure | null = null;
      const ask =
        closureMode === "off" ? null : tiktokReturnClosureToAsk(group, state, { recheck: opts.recheckClosed === true });
      if (ask && closureMode === "shadow") {
        // CHẠY BÓNG: hỏi + ghi log, KHÔNG đổi gì ở việc ghi. Hết trần / sàn lỗi → thôi hỏi,
        // đơn vẫn ghi ngay như cũ (không hoãn, không ném lỗi ra ngoài).
        if (closureBudget.left > 0) {
          closureBudget.left--;
          try {
            closureAuth ??= await getValidAccessToken(channel);
            const records = await getReturnRecords({ ...closureAuth, returnId: String(ask.return_id) });
            const seen = classifyTiktokReturnClosure(records, ask);
            result.closureChecked++;
            if (seen.kind === "NO_ARRIVAL") result.closureNoArrival++;
            const detail =
              seen.kind === "ARRIVED"
                ? ` luc ${seen.at.toISOString()} (${seen.by}); cach ghi cu = ${new Date(toMs(ask.update_time) || nowMs).toISOString()}`
                : seen.kind === "UNKNOWN"
                  ? ` su kien: ${records.map((r) => r.event ?? "?").join(" > ") || "(rong)"}`
                  : "";
            console.log(
              `[TikTok][closure-shadow] don ${order.orderCode} yeu cau ${ask.return_id}: ${seen.kind}${detail}`
            );
          } catch (err) {
            // Sàn quá tải / cổng hoãn → thôi hỏi tới hết lượt này.
            if (err instanceof TiktokRateLimitError || err instanceof GatewayDeferError) closureBudget.left = 0;
            console.warn(
              `[TikTok][closure-shadow] don ${order.orderCode} yeu cau ${ask.return_id}: LOI doc nhat ky —`,
              err instanceof Error ? err.message : err
            );
          }
        }
      } else if (ask) {
        if (closureBudget.left <= 0) {
          result.closurePending++;
          pendingOrderIds.push(order.id);
          continue;
        }
        closureBudget.left--;
        try {
          closureAuth ??= await getValidAccessToken(channel);
          closure = classifyTiktokReturnClosure(
            await getReturnRecords({ ...closureAuth, returnId: String(ask.return_id) }),
            ask
          );
          result.closureChecked++;
          if (closure.kind === "NO_ARRIVAL") result.closureNoArrival++;
        } catch (err) {
          // Sàn quá tải / cổng hoãn: để tầng gọi xếp lại cả việc — đơn đã ghi ở trên giữ nguyên.
          if (err instanceof TiktokRateLimitError || err instanceof GatewayDeferError) throw err;
          const fresh = nowMs - toMs(ask.update_time) < CLOSURE_RETRY_WINDOW_MS;
          console.warn(
            `[TikTok] Đơn ${order.orderCode} gian "${channel.shopName}": không đọc được nhật ký yêu cầu hoàn ${ask.return_id} — ${fresh || opts.recheckClosed ? "để lượt sau" : "ghi như cũ"}:`,
            err instanceof Error ? err.message : err
          );
          if (fresh || opts.recheckClosed) {
            result.closurePending++;
            pendingOrderIds.push(order.id);
            continue;
          }
        }
      }
      // Lượt xét lại đơn cũ chỉ đụng đúng đơn đã hỏi được nhật ký — đơn khác trong lô để nguyên.
      const recheckThis = opts.recheckClosed === true && !!ask && !!closure;
      const plan = planTiktokReturnUpdate(group, state, nowMs, {
        historical: opts.historical,
        recheckClosed: recheckThis,
        closures: ask && closure ? new Map([[String(ask.return_id), closure]]) : undefined,
      });
      opts.observe?.({
        orderId: order.id,
        orderCode: order.orderCode,
        returnId: ask ? String(ask.return_id) : null,
        closure,
        plan,
      });
      if (opts.dryRun || (opts.recheckClosed === true && !recheckThis)) continue;
      if (plan.flagged) result.flagged++;
      if (plan.unflagged) result.unflagged++;
      if (plan.trackingSaved) result.trackingSaved++;
      if (plan.delivered) result.delivered++;
      if (plan.keptByBuyer) result.keptByBuyer++;

      // Lát 11 (03/10/2026): trạng thái hoàn sắp CHUYỂN VÀO nhóm đã chốt → ghi yêu cầu điều
      // chỉnh tự động TRƯỚC khi ghi đơn (ghi-trước + chỉ mục duy nhất: tiến trình chết giữa
      // chừng thì lượt đồng bộ sau thấy lại đúng lần chuyển này, không mất và không trùng).
      const returnJustDone =
        PLATFORM_RETURN_DONE_STATUSES.has(
          (plan.data.platformReturnStatus !== undefined ? plan.data.platformReturnStatus : order.platformReturnStatus) ?? ""
        ) && !PLATFORM_RETURN_DONE_STATUSES.has(order.platformReturnStatus ?? "");
      if (returnJustDone) await autoAdjustOnPlatformReturn(channel.userId, order.id, "before");
      const data: Prisma.OrderUpdateInput = { ...plan.data };
      if (!order.returnLookupAt) data.returnLookupAt = new Date(nowMs);
      if (Object.keys(data).length > 0) {
        await prisma.order.update({ where: { id: order.id }, data });
      }

      if (plan.itemReturns) {
        // Id lá trước (externalId "product-sku" so phần sku_id), mã sau; dòng chưa có
        // id mang khóa có đuôi phân loại → tra qua ChannelProduct (chỉ khi cần).
        const bySkuId = plan.itemReturnsBySkuId;
        const expanded =
          bySkuId?.size && needsReturnKeyExpand(order.items, plan.itemReturns, bySkuId, true)
            ? await expandReturnKeys(prisma, channel.id, bySkuId)
            : new Map<string, number>();
        for (const it of order.items) {
          const qty = returnedQtyOf(it, plan.itemReturns, bySkuId, expanded, true);
          if (qty !== it.returnedQuantity) {
            await prisma.orderItem.update({ where: { id: it.id }, data: { returnedQuantity: qty } });
            result.itemsUpdated++;
          }
        }
      }

      // Tự động lập hóa đơn điều chỉnh khi sàn CHỐT hoàn (cùng khuôn Shopee/Lazada).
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

      if (plan.flagged) {
        await notify(channel.userId, {
          type: "return",
          channelIds: [channel.id],
          title: `Đơn ${order.orderCode} đang hoàn về — Hubsell đã chuyển sang Chờ nhận hàng hoàn`,
          body: `TikTok · gian ${channel.shopName}. Đơn này đã được tách khỏi doanh thu cho tới khi nhận lại hàng; kho chỉ cần quét mã khi kiện về tay.`,
          link: "/warehouse/returns",
        });
      }
    }
  }
  return { pendingOrderIds };
}

/**
 * Quét Return & Refund API rồi phản ánh số của sàn vào Order. Idempotent —
 * chạy lặp bao nhiêu lần cũng ra cùng trạng thái.
 */
export async function syncTiktokReturns(
  channel: Channel,
  opts: SyncTiktokReturnsOptions = {}
): Promise<SyncTiktokReturnsResult> {
  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const nowSec = Math.floor(Date.now() / 1000);
  const daysBack = opts.daysBack ?? 7;

  const result = emptyReturnsResult();

  const byId = new Map<string, TikTokReturnOrder>();
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const page = await searchReturns({
      accessToken,
      shopCipher,
      updateTimeGe: nowSec - daysBack * 24 * 60 * 60,
      updateTimeLt: nowSec,
      pageSize: 50,
      pageToken,
    });
    pages++;
    for (const ro of page.return_orders) {
      if (!shapeLogged && process.env.TIKTOK_SHAPE_LOG !== "0") {
        shapeLogged = true;
        const li = ro.return_line_items?.[0];
        console.log(
          `[TikTok] Hình dạng yêu cầu hoàn (returns/search): keys=[${Object.keys(ro).join(",")}] refund_amount=[${Object.keys(ro.refund_amount ?? {}).join(",")}] line_item=[${Object.keys(li ?? {}).join(",")}] return_type=${JSON.stringify(ro.return_type)} return_status=${JSON.stringify(ro.return_status)}`
        );
      }
      byId.set(String(ro.return_id), ro);
    }
    pageToken = page.next_page_token || undefined;
  } while (pageToken && pages < MAX_PAGES);
  result.pages = pages;
  // Còn trang mà đã chạm MAX_PAGES → CHƯA ĐỦ (hợp đồng lát 3.1).
  if (pageToken) result.truncated = true;
  result.scanned = byId.size;
  if (byId.size === 0) return result;

  await applyTiktokReturnGroups(channel, groupReturnsByOrder(byId.values()), result);
  return result;
}

// ============================================================
// QUÉT BÙ THEO MÃ ĐƠN — đơn có tiền hoàn mà chưa từng đọc yêu cầu hoàn
// ============================================================

/**
 * Số đơn hỏi sàn mỗi lượt gọi. Docs returns/search 202309 KHÔNG ghi trần độ dài
 * order_ids → 20 là mức tự chọn, sàn nhận được trên prod 02/10/2026 (3 gian,
 * 360 đơn); chỉnh bằng env TIKTOK_RETURN_LOOKUP_BATCH. Kết quả vẫn đọc hết
 * trang nên đúng với mọi cỡ lô.
 */
const LOOKUP_BATCH_DEFAULT = 20;
/**
 * Mỗi lượt xử lý tối đa N đơn của một gian (mức tự chọn: 200 đơn = 10 lượt gọi
 * sàn), phần còn lại để lượt giờ sau — gian mới nối có vài trăm đơn hoàn cũ cũng
 * xong trong vài giờ mà không dồn một lúc.
 */
const LOOKUP_ORDERS_PER_SWEEP = 200;
/** Nghỉ giữa hai lượt gọi sàn (ms) — việc nền phải có nhịp nghỉ. */
const LOOKUP_PAUSE_MS = 300;

export interface BackfillTiktokReturnsResult extends SyncTiktokReturnsResult {
  /** Đơn cần hỏi tìm thấy ở lượt này (tối đa LOOKUP_ORDERS_PER_SWEEP). */
  candidates: number;
  /** Đơn đã hỏi sàn xong và đóng mốc returnLookupAt. */
  looked: number;
  /** Trong số đã hỏi, đơn mà sàn có ít nhất một yêu cầu hoàn. */
  withReturns: number;
  /** Chạm trần số đơn mỗi lượt — còn đơn chờ lượt sau. */
  more: boolean;
}

function lookupBatchSize(): number {
  const v = Math.trunc(Number(process.env.TIKTOK_RETURN_LOOKUP_BATCH));
  return Number.isFinite(v) && v > 0 ? v : LOOKUP_BATCH_DEFAULT;
}

/**
 * Hỏi sàn THEO MÃ ĐƠN cho các đơn có tiền hoàn trên bản kê mà chưa từng đọc yêu
 * cầu hoàn (findOrdersPendingReturnLookup) rồi ghi vào đơn bằng đúng bộ quyết
 * định của lượt quét thường. Lô nào sàn lỗi thì không đóng mốc, lượt sau hỏi lại.
 */
export async function backfillTiktokReturnsByOrder(
  channel: Channel
): Promise<BackfillTiktokReturnsResult> {
  const result: BackfillTiktokReturnsResult = {
    ...emptyReturnsResult(),
    candidates: 0,
    looked: 0,
    withReturns: 0,
    more: false,
  };

  const rows = await findOrdersPendingReturnLookup(channel.id, LOOKUP_ORDERS_PER_SWEEP + 1);
  result.more = rows.length > LOOKUP_ORDERS_PER_SWEEP;
  const candidates = rows.slice(0, LOOKUP_ORDERS_PER_SWEEP);
  result.candidates = candidates.length;
  if (candidates.length === 0) return result;

  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const batchSize = lookupBatchSize();
  /** Một trần hỏi records cho CẢ lượt quét bù của gian (không phải mỗi lô). */
  const closureBudget = { left: closureCheckBudget() };

  for (let i = 0; i < candidates.length; i += batchSize) {
    if (i > 0) await new Promise((r) => setTimeout(r, LOOKUP_PAUSE_MS));
    const batch = candidates.slice(i, i + batchSize);

    const wanted = new Set(batch.map((o) => o.orderCode));
    const byId = new Map<string, TikTokReturnOrder>();
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const page = await searchReturns({
        accessToken,
        shopCipher,
        orderIds: [...wanted],
        pageSize: 50,
        pageToken,
      });
      pages++;
      for (const ro of page.return_orders) {
        // Sàn trả yêu cầu của đơn mình KHÔNG hỏi = bộ lọc order_ids không có tác
        // dụng → dừng cả lượt (không ghi, không đóng mốc) thay vì lật hết trang
        // yêu cầu hoàn của shop cho từng lô.
        if (!wanted.has(String(ro.order_id ?? "").trim())) {
          throw new Error(
            `returns/search trả yêu cầu hoàn của đơn ${ro.order_id ?? "?"} không nằm trong order_ids đã hỏi`
          );
        }
        byId.set(String(ro.return_id), ro);
      }
      pageToken = page.next_page_token || undefined;
    } while (pageToken && pages < MAX_PAGES);
    if (pageToken) {
      // Chưa đọc hết yêu cầu hoàn của lô → không ghi nửa chừng, không đóng mốc.
      console.warn(
        `[TikTok] Quét bù đơn hoàn "${channel.shopName}": lô ${batch.length} đơn vượt ${MAX_PAGES} trang yêu cầu hoàn, bỏ qua lượt này`
      );
      continue;
    }

    const byOrder = groupReturnsByOrder(byId.values());
    result.scanned += byId.size;
    result.withReturns += byOrder.size;
    const { pendingOrderIds } = await applyTiktokReturnGroups(channel, byOrder, result, {
      historical: true,
      closureBudget,
    });

    // Đóng mốc cả lô: đơn sàn không có yêu cầu hoàn nào cũng không hỏi lại. Trừ đơn còn chờ
    // đọc nhật ký lúc yêu cầu đóng (vượt trần / sàn lỗi) — lượt sau hỏi lại.
    const pending = new Set(pendingOrderIds);
    const done = batch.filter((o) => !pending.has(o.id));
    await markReturnLookupDone(done.map((o) => o.id));
    result.looked += done.length;
    if (pending.size > 0) {
      // Còn đơn chưa đọc được nhật ký → lượt sau làm tiếp; hết trần thì dừng luôn, khỏi tốn
      // lệnh returns/search cho những lô chắc chắn phải hỏi lại.
      result.more = true;
      if (closureBudget.left <= 0) break;
    }
  }

  return result;
}

// ============================================================
// HỎI YÊU CẦU HOÀN THEO MÃ ĐƠN (29/10/2026 — màn quét kho, integrations/return-refresh.ts)
// ============================================================

export interface SyncTiktokReturnsForOrdersResult extends SyncTiktokReturnsResult {
  /** Trong số đơn hỏi, đơn mà sàn có ít nhất một yêu cầu hoàn. */
  withReturns: number;
}

/**
 * Hỏi `returns/search` lọc `order_ids` cho đúng vài đơn rồi ghi bằng cùng bộ
 * quyết định của lượt quét thường (không phải quét bù lịch sử: yêu cầu đang sống
 * vẫn cắm AWAITING). Chỉ dùng cho lưới đỡ màn quét kho (integrations/return-refresh.ts,
 * docs mục 8.6) — KHÔNG nối vào webhook: anh Trung 29/10 chốt không gọi thêm sàn
 * theo từng sự kiện, lượt quét tầng nhanh đọc cả gian bằng một call là đủ.
 *
 * Sàn trả yêu cầu của đơn KHÔNG hỏi = bộ lọc vô hiệu → ném lỗi, không ghi
 * (như quét bù). Lỗi ở đây do tầng gọi nuốt, không làm hỏng việc đơn.
 */
export async function syncTiktokReturnsForOrders(
  channel: Channel,
  orderIds: string[]
): Promise<SyncTiktokReturnsForOrdersResult> {
  const result: SyncTiktokReturnsForOrdersResult = { ...emptyReturnsResult(), withReturns: 0 };
  const wanted = new Set(orderIds.map((s) => String(s).trim()).filter(Boolean));
  if (wanted.size === 0) return result;

  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const byId = new Map<string, TikTokReturnOrder>();
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const page = await searchReturns({ accessToken, shopCipher, orderIds: [...wanted], pageSize: 50, pageToken });
    pages++;
    for (const ro of page.return_orders) {
      if (!wanted.has(String(ro.order_id ?? "").trim())) {
        throw new Error(
          `returns/search trả yêu cầu hoàn của đơn ${ro.order_id ?? "?"} không nằm trong order_ids đã hỏi`
        );
      }
      byId.set(String(ro.return_id), ro);
    }
    pageToken = page.next_page_token || undefined;
  } while (pageToken && pages < MAX_PAGES);
  result.pages = pages;
  if (pageToken) result.truncated = true;
  result.scanned = byId.size;
  if (byId.size === 0) return result;

  const byOrder = groupReturnsByOrder(byId.values());
  result.withReturns = byOrder.size;
  await applyTiktokReturnGroups(channel, byOrder, result);
  return result;
}

// ============================================================
// XÉT LẠI ĐƠN CŨ: yêu cầu trả hàng đã đóng, mốc kiện về ghi theo cách cũ (13/12/2026)
// ============================================================

export interface RecheckTiktokClosedReturnsResult extends SyncTiktokReturnsResult {
  /** Quyết định của từng đơn tìm thấy (kể cả đơn không cần hỏi / không đổi gì). */
  rows: TiktokReturnApplyPreview[];
}

/**
 * Hỏi lại sàn cho các đơn đã ghi "kiện đã về" chỉ vì yêu cầu trả hàng đóng (trước 13/12/2026)
 * rồi sửa theo nhật ký records: người bán hoàn tiền thẳng → khách giữ hàng (hạ cờ Chờ hàng
 * về, gỡ mốc, Lãi/Lỗ thôi thu hồi giá vốn); sàn tự đóng không căn cứ → gỡ mốc; kiện về thật
 * → sửa mốc về đúng giờ về. Đơn kho đã cầm kiện và đơn từng có hạn 48 giờ KHÔNG bị đụng.
 *
 * Mặc định CHỈ XEM (không ghi). Mỗi đơn hỏi tốn 1 lệnh records + phần chia của 1 lệnh
 * returns/search mỗi lô; không áp trần mỗi lượt (nơi gọi tự giới hạn số đơn). Đơn đọc nhật
 * ký lỗi nằm ở `closurePending` — chạy lại để làm tiếp. Dùng bởi
 * scripts/tiktok-return-closure-recheck.ts.
 */
export async function recheckTiktokClosedReturns(
  channel: Channel,
  orderCodes: string[],
  opts: { apply?: boolean } = {}
): Promise<RecheckTiktokClosedReturnsResult> {
  const result: RecheckTiktokClosedReturnsResult = { ...emptyReturnsResult(), rows: [] };
  const codes = [...new Set(orderCodes.map((c) => String(c).trim()).filter(Boolean))];
  if (codes.length === 0) return result;

  const { accessToken, shopCipher } = await getValidAccessToken(channel);
  const batchSize = lookupBatchSize();
  for (let i = 0; i < codes.length; i += batchSize) {
    if (i > 0) await new Promise((r) => setTimeout(r, LOOKUP_PAUSE_MS));
    const wanted = new Set(codes.slice(i, i + batchSize));
    const byId = new Map<string, TikTokReturnOrder>();
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const page = await searchReturns({ accessToken, shopCipher, orderIds: [...wanted], pageSize: 50, pageToken });
      pages++;
      for (const ro of page.return_orders) {
        if (!wanted.has(String(ro.order_id ?? "").trim())) {
          throw new Error(
            `returns/search trả yêu cầu hoàn của đơn ${ro.order_id ?? "?"} không nằm trong order_ids đã hỏi`
          );
        }
        byId.set(String(ro.return_id), ro);
      }
      pageToken = page.next_page_token || undefined;
    } while (pageToken && pages < MAX_PAGES);
    result.pages += pages;
    if (pageToken) {
      // Chưa đọc hết yêu cầu hoàn của lô → không xét nửa chừng.
      result.truncated = true;
      continue;
    }
    result.scanned += byId.size;
    await applyTiktokReturnGroups(channel, groupReturnsByOrder(byId.values()), result, {
      recheckClosed: true,
      closureBudget: { left: Number.POSITIVE_INFINITY },
      dryRun: opts.apply !== true,
      observe: (row) => result.rows.push(row),
    });
  }
  return result;
}
