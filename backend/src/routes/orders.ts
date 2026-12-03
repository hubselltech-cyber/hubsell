import express, { Router } from "express";
import {
  Carrier,
  ChannelName,
  Prisma,
  ReturnStatus,
  ShippingStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { ORDER_PAYMENT_INCLUDE, orderPaymentDetail } from "../lib/order-payment-detail";
import {
  hasLeftWarehouse,
  releaseStockHoldTx,
  restoreReturnedStockTx,
  restoreStockTx,
  shipStockTx,
} from "../integrations/order-stock";
import { pickLocationTextForOrders } from "../services/fulfillment/pick-location";
import { mockSettlement } from "../marketplace/mockMarketplace";
import { channelScope } from "../lib/channel-filter";
import {
  orderListWhere,
  parseOrderListFilters,
  parseOrderListSort,
  pinnedOrderIdsBySku,
  pinnedOrderWhere,
  restOrderIdsPage,
  restOrderWhere,
} from "../services/order-list";
import { exactLookupWheres, lookupChannelIds, looseLookupIds } from "../services/order-lookup";
import { getLabelArchiveSpool, getLabelStore, loadSavedLabel, LABEL_ARCHIVE_DAYS } from "../services/label-archive";
import { summarizePickLines } from "../lib/pick-summary";
import { groupQueue, parseQueueStage } from "../lib/process-queue";
import {
  overlayLabels,
  overlaySupported,
  planOverlay,
  readLabelTemplates,
  type OverlayItem,
  type OverlayPlan,
} from "../services/label-overlay";
import { parseDateRange } from "../lib/date-range";
import { attachItemImages } from "../services/item-images";
import {
  CARRIER_LABEL,
  expressShippingWhere,
  isExpressShipping,
  notExpressShippingWhere,
} from "../services/shipping";
import {
  buildPickListPdf,
  getFulfillmentAdapter,
  mergePdfParts,
  readFulfillDefaults,
  type FulfillChoice,
  type FulfillOrderRef,
  UNPAID_REASON,
  humanizeArrangeError,
} from "../services/fulfillment";
import {
  findLiveRunningBatches,
  getFulfillmentBatch,
  startFulfillmentBatch,
} from "../services/fulfillment/batch-runner";
import {
  CANCELLED_REASON,
  IN_RUNNING_BATCH_REASON,
  LEFT_PENDING_REASON,
  NOT_FOUND_REASON,
  NO_READY_ORDERS_CODE,
  describeNoReadyOrders,
  splitByRunningBatches,
} from "../services/fulfillment/confirm-skip";
import { CancelDecideError, decideCancelRequest } from "../services/cancel-request-decide";
import { OrderTrackingError, getOrderTrackingForOwner } from "../services/order-tracking";
import { isShopeeConfigured } from "../integrations/shopee/config";
import { syncShopeeOrders } from "../integrations/shopee/service";
import { syncShopeeReturns } from "../integrations/shopee/returns-sync";
import { isLazadaConfigured } from "../integrations/lazada/config";
import { syncLazadaOrders } from "../integrations/lazada/service";
import { isTikTokConfigured } from "../integrations/tiktok/config";
import { POS_ORDER_LOCKED } from "../services/pos-channel";
import { syncTiktokOrders } from "../integrations/tiktok/service";
import { needsReturnRefresh, refreshReturnStateForOrder } from "../integrations/return-refresh";
import {
  BULK_PROCESS_FROM,
  REINBOUND_NOTE,
  RETURN_BULK_MAX,
  appendReturnNote,
  bulkInboundStatuses,
  parseBulkIds,
  parseBulkInboundFrom,
} from "../lib/return-bulk";
import {
  finishStockPush,
  finishStockPushes,
  stageStockPush,
  type StockPushTicket,
} from "../integrations/inventory-push";

const router = Router();

const VALID_STATUSES = Object.values(ShippingStatus);

/** Kỳ dài nhất của thống kê sản phẩm theo ngày giao thành công (mặc định tự chọn: một tháng). */
const PICK_DELIVERED_MAX_DAYS = 31;

/** Giá trị có phải trạng thái vận chuyển hợp lệ không. */
function isStatus(value: unknown): value is ShippingStatus {
  return (VALID_STATUSES as string[]).includes(value as string);
}

/**
 * Dựng mảnh `where` từ CHUNG một bộ query lọc của màn Đơn hàng — dùng cho cả
 * danh sách (GET /) lẫn thống kê (GET /stats) để hai nơi luôn cùng phạm vi.
 * Luật lọc nằm ở services/order-list.ts (có bản SQL song song cho câu lấy trang).
 */
function ordersWhere(req: AuthRequest): Prisma.OrderWhereInput {
  return orderListWhere(channelScope(req), parseOrderListFilters(req.query));
}

/** Cỡ trang lớn nhất của bảng Đơn hàng web = số đơn tích được một lần (bằng BULK_MAX). */
const LIST_PAGE_MAX = 300;
/** Số đơn một lượt "làm theo bộ lọc" của app mobile (GET /process-queue). */
const QUEUE_MAX = 200;

// GET /api/orders?page=1&pageSize=20&shippingStatus=PENDING&channelId=...
// Danh sách đơn hàng gom về từ TẤT CẢ các kênh, có bộ lọc + phân trang.
router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    // Trần LIST_PAGE_MAX: cho phép chủ shop mở rộng 20 → 50 → 100 → 200 → 300 đơn/trang
    // khi soát / chuẩn bị đơn hàng loạt, nhưng không để gõ tay ?pageSize=100000 làm nghẽn
    // truy vấn. 27/11/2026 nâng 100 → 300 (khách kho lớn chuẩn bị 300 đơn một lần).
    const pageSize = Math.min(LIST_PAGE_MAX, Math.max(1, Number(req.query.pageSize) || 20));
    const scope = channelScope(req);
    const filters = parseOrderListFilters(req.query);
    const where = orderListWhere(scope, filters);
    // ?sort=oldest|sku (01/12/2026) — chỉ có tác dụng ở tab Chờ xử lý / Đã xử lý và chỉ đổi thứ tự
    // nhóm "đơn thường"; nhóm ghim bên dưới giữ nguyên. Phiếu in ra theo thứ tự bảng.
    const sort = parseOrderListSort(req.query, filters);

    // GHIM ĐƠN HỎA TỐC CHƯA BÀN GIAO LÊN ĐẦU (anh Trung 19/08, nới 22/08):
    // đơn hỏa tốc phải đứng trên mọi đơn khác dù ra đơn sớm hơn, để seller
    // phát hiện và bàn giao vận chuyển ngay; giữ ghim CẢ Chờ xử lý lẫn Đã xử
    // lý (in vận đơn xong vẫn chưa ra khỏi tay mình) — chỉ nhả về thứ tự thời
    // gian khi nhảy sang Đang giao. Prisma không orderBy theo biểu thức được
    // nên chia 2 nhóm — nhóm ghim lấy trước, nhóm còn lại điền tiếp — và tự
    // cắt trang trên tổng 2 nhóm để phân trang vẫn đúng.
    // GHIM THÊM đơn KHÁCH ĐANG XIN HỦY (23/10/2026) ở MỌI tab — đơn giữ nguyên
    // tab theo trạng thái vận chuyển (Đã xử lý vẫn ở Đã xử lý) nhưng phải nổi
    // lên đầu vì sàn đang đếm giờ chờ shop trả lời; xếp đơn xin hủy trước đơn hỏa tốc.
    const pinnedWhere = pinnedOrderWhere(where);
    // Phần bù: không xin hủy VÀ (đã bàn giao trở đi hoặc không hỏa tốc, kể cả chưa có tên hãng).
    const restWhere = restOrderWhere(where);
    const listInclude = {
      // labelArchiveEnabledAt (06/11/2026): để bảng biết đơn nào có bản lưu vận đơn → nút "In lại phiếu".
      // isPos (03/12/2026): hóa đơn Bán tại quầy — bảng đơn ẩn nút "Cập nhật" (chỉ hủy được ở màn Bán tại quầy).
      channel: { select: { channelName: true, shopName: true, labelArchiveEnabledAt: true, isPos: true } },
      // Kèm dòng hàng để bảng hiện được tên + SKU + số lượng sản phẩm
      items: {
        select: {
          id: true,
          productName: true,
          channelSku: true,
          // externalId + variantName (19/11/2026): attachItemImages tách tên / phân loại / SKU người bán.
          externalId: true,
          variantName: true,
          quantity: true,
          price: true,
          imageUrl: true, // ảnh chụp từ payload đơn của sàn (08/09)
          // productId (05/11/2026): null = dòng chưa nối kho → bảng đơn hiện nút "Nối" (nối ngay trên đơn).
          productId: true,
          // Ảnh lấy từ sản phẩm gốc để bảng hiện thumbnail; sản phẩm đã bị
          // xoá thì productId là null nên phải cho phép thiếu.
          product: { select: { imageUrl: true } },
        },
      },
    } satisfies Prisma.OrderInclude;
    const offset = (page - 1) * pageSize;
    /** Nạp chi tiết theo danh sách id, giữ đúng thứ tự database đã xếp; đơn vừa bị xóa giữa hai câu thì bỏ qua. */
    const loadInOrder = async (ids: string[]) => {
      if (ids.length === 0) return [];
      const rows = await prisma.order.findMany({ where: { id: { in: ids } }, include: listInclude });
      const byId = new Map(rows.map((r) => [r.id, r]));
      return ids.flatMap((id) => byId.get(id) ?? []);
    };
    const fetchPage = async () => {
      const pinnedTotal = await prisma.order.count({ where: pinnedWhere });
      const pinned =
        offset >= pinnedTotal
          ? []
          : sort === "sku"
            ? // Theo SKU: khối ghim cũng gom theo SKU (đơn xin hủy vẫn trên cùng) — services/order-list.ts.
              await loadInOrder(await pinnedOrderIdsBySku(scope, filters, offset, pageSize))
            : await prisma.order.findMany({
                where: pinnedWhere,
                // Đơn xin hủy lên trước (hạn gần nhất trước), rồi hỏa tốc theo thời gian — chiều thời
                // gian đi theo ô Sắp xếp để khối ghim không ngược với phần còn lại của bảng.
                orderBy: [
                  { cancelRequestDueAt: { sort: "asc", nulls: "last" } },
                  { cancelRequestedAt: { sort: "asc", nulls: "last" } },
                  { createdAt: sort === "oldest" ? "asc" : "desc" },
                  { id: sort === "oldest" ? "asc" : "desc" },
                ],
                skip: offset,
                take: pageSize,
                include: listInclude,
              });
      const remain = pageSize - pinned.length;
      const restSkip = Math.max(0, offset - pinnedTotal);
      // ĐƠN THƯỜNG — lấy id theo TỪNG GIAN rồi mới nạp chi tiết (25/11/2026, services/order-list.ts):
      // câu cũ (lọc gian qua quan hệ + ORDER BY createdAt LIMIT) bị Postgres đi lùi chỉ mục ngày tạo
      // của CẢ BẢNG — đo prod 232 MB đọc đĩa / lượt, TB 14 giây. Đường lui: ORDERS_LIST_LEGACY=1.
      let rest: typeof pinned = [];
      if (remain > 0 && process.env.ORDERS_LIST_LEGACY === "1") {
        rest = await prisma.order.findMany({
          where: restWhere,
          orderBy: { createdAt: "desc" },
          skip: restSkip,
          take: remain,
          include: listInclude,
        });
      } else if (remain > 0) {
        rest = await loadInOrder(await restOrderIdsPage(scope, filters, restSkip, remain, sort));
      }
      return [...pinned, ...rest];
    };

    const [total, items, cancelRequestedCount, statusCounts, notPrinted, alreadyPrinted, packed] =
      await Promise.all([
      prisma.order.count({ where }),
      fetchPage(),
      // Đơn khách đang xin hủy — đếm trên MỌI tab (bỏ lọc trạng thái + lọc chính
      // nó) để nút lọc luôn có số; chỉ mục một phần Order_cancel_request_pending_idx.
      prisma.order.count({
        where: { ...where, shippingStatus: undefined, cancelRequestedAt: { not: null } },
      }),
      // Đếm số đơn theo từng trạng thái để hiện badge trên tab.
      // Cố ý BỎ shippingStatus VÀ printed khỏi điều kiện đếm — nếu không thì
      // tab/bộ lọc con đang mở sẽ là chỗ duy nhất có số, các tab khác luôn 0.
      prisma.order.groupBy({
        by: ["shippingStatus"],
        _count: { _all: true },
        where: { ...where, shippingStatus: undefined, labelPrintedAt: undefined, packingDoneAt: undefined },
      }),
      // Riêng nhóm "Đã xử lý" cần tách chưa in / đã in (chưa gói) / đã đóng gói
      // cho 3 bộ lọc con — mỗi đếm ĐÈ điều kiện in/gói đang lọc bằng điều kiện của chính nhóm đó để số
      // không về 0. Ba nhóm rời nhau (02/12/2026: "chưa in" không tính đơn đã đóng gói), khớp orderListWhere.
      prisma.order.count({
        where: {
          ...where,
          shippingStatus: ShippingStatus.PROCESSED,
          labelPrintedAt: null,
          packingDoneAt: null,
        },
      }),
      prisma.order.count({
        where: {
          ...where,
          shippingStatus: ShippingStatus.PROCESSED,
          labelPrintedAt: { not: null },
          packingDoneAt: null,
        },
      }),
      prisma.order.count({
        where: {
          ...where,
          shippingStatus: ShippingStatus.PROCESSED,
          labelPrintedAt: undefined,
          packingDoneAt: { not: null },
        },
      }),
    ]);

    const counts: Record<string, number> = { ALL: 0 };
    for (const g of statusCounts) {
      counts[g.shippingStatus] = g._count._all;
      counts.ALL += g._count._all;
    }
    counts.PROCESSED_NOT_PRINTED = notPrinted;
    counts.PROCESSED_PRINTED = alreadyPrinted;
    counts.PROCESSED_PACKED = packed;
    counts.CANCEL_REQUESTED = cancelRequestedCount;

    res.json({
      // Gắn ảnh dòng hàng: SP kho gốc → fallback ảnh ChannelProduct
      items: await attachItemImages(items),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      counts,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// GET /api/orders/stats — PHIẾU BỐC HÀNG: thống kê SẢN PHẨM / SKU cần nhặt.
//
// CỐ ĐỊNH phạm vi trạng thái = CHỜ XỬ LÝ (anh Trung đổi 03/10, trước đó là
// Chờ xử lý + Đã xử lý từ 13/08): mục đích duy nhất là nhân viên kho nhìn
// vào biết có bao nhiêu sản phẩm VỪA VỀ để bốc — đơn đã xử lý là đã bốc
// xong, đơn đã giao đi không còn gì để nhặt. Các bộ lọc còn lại (sàn/shop/
// hãng VC/tìm kiếm) + ?days= (0 = không giới hạn ngày) vẫn nhận nguyên từ
// query danh sách. Trả 3 bảng: theo sản phẩm, theo SKU, theo HÃNG VẬN CHUYỂN
// (kho xếp hàng theo từng hãng đến lấy; Hỏa tốc tách nhóm riêng đứng đầu).
// Gộp bằng JS sau MỘT lượt findMany: cần doanh số = SUM(price×quantity) mà
// groupBy Prisma không nhân được 2 cột; cỡ vài nghìn dòng là nhẹ.
// ============================================================
router.get("/stats", async (req: AuthRequest, res, next) => {
  try {
    const daysRaw = Number(req.query.days);
    const days = Number.isFinite(daysRaw)
      ? Math.min(365, Math.max(0, Math.floor(daysRaw)))
      : 0;
    const since =
      days > 0 ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;
    const rows = await prisma.orderItem.findMany({
      where: {
        order: {
          ...ordersWhere(req),
          // Đè MỌI lựa chọn trạng thái từ query — phiếu bốc hàng chỉ có
          // nghĩa với đơn vừa về, chưa xử lý
          shippingStatus: ShippingStatus.PENDING,
          ...(since ? { createdAt: { gte: since } } : {}),
        },
      },
      select: {
        orderId: true,
        productName: true,
        channelSku: true,
        quantity: true,
        price: true,
        // Cờ hỏa tốc tính từ tên hãng nguyên văn của ĐƠN chứa dòng hàng;
        // carrier (enum) để gộp bảng theo hãng vận chuyển
        order: { select: { shippingCarrierName: true, carrier: true } },
      },
      // Trần an toàn — đơn đang chờ xử lý hiếm khi vượt nổi con số này
      take: 20000,
    });

    interface Agg {
      name: string;
      sku: string | null;
      qty: number;
      /** Số món thuộc đơn HỎA TỐC — kho phải nhặt TRƯỚC. */
      expressQty: number;
      revenue: number;
      orderIds: Set<string>;
    }
    const blank = (name: string, sku: string | null): Agg => ({
      name,
      sku,
      qty: 0,
      expressQty: 0,
      revenue: 0,
      orderIds: new Set<string>(),
    });
    const byProduct = new Map<string, Agg>();
    const bySku = new Map<string, Agg>();
    // Theo hãng VC: khóa "EXPRESS" (hỏa tốc mọi sàn, cùng khóa với bộ lọc
    // ?carrier=EXPRESS) hoặc mã enum Carrier; không có hãng → KHAC.
    const byCarrier = new Map<string, Agg>();
    const allOrderIds = new Set<string>();
    let totalQty = 0;
    let totalExpressQty = 0;
    let totalRevenue = 0;
    for (const r of rows) {
      const revenue = Number(r.price) * r.quantity;
      const express = isExpressShipping(r.order.shippingCarrierName);

      const p = byProduct.get(r.productName) ?? blank(r.productName, null);
      p.qty += r.quantity;
      if (express) p.expressQty += r.quantity;
      p.revenue += revenue;
      p.orderIds.add(r.orderId);
      // Nhớ MỘT sku đại diện để tra ảnh ChannelProduct cho dòng sản phẩm
      if (!p.sku && r.channelSku) p.sku = r.channelSku;
      byProduct.set(r.productName, p);

      const skuKey = r.channelSku || "(không có SKU)";
      const s = bySku.get(skuKey) ?? blank(r.productName, skuKey);
      s.qty += r.quantity;
      if (express) s.expressQty += r.quantity;
      s.revenue += revenue;
      s.orderIds.add(r.orderId);
      bySku.set(skuKey, s);

      const carrierKey = express ? "EXPRESS" : (r.order.carrier ?? "KHAC");
      const c = byCarrier.get(carrierKey) ?? blank(carrierKey, null);
      c.qty += r.quantity;
      if (express) c.expressQty += r.quantity;
      c.revenue += revenue;
      c.orderIds.add(r.orderId);
      byCarrier.set(carrierKey, c);

      allOrderIds.add(r.orderId);
      totalQty += r.quantity;
      if (express) totalExpressQty += r.quantity;
      totalRevenue += revenue;
    }

    // HỎA TỐC nổi lên ĐẦU danh sách (kho nhặt trước), trong nhóm xếp theo qty
    const top = (m: Map<string, Agg>) =>
      [...m.values()]
        .sort((a, b) => b.expressQty - a.expressQty || b.qty - a.qty)
        .slice(0, 50)
        .map(({ orderIds, ...rest }) => ({ ...rest, orders: orderIds.size }));
    const topProducts = top(byProduct);
    const topSkus = top(bySku);
    // Hãng VC: Hỏa tốc đứng đầu, còn lại theo SỐ ĐƠN (kho đếm kiện theo hãng)
    const carriers = [...byCarrier.values()]
      .sort(
        (a, b) =>
          Number(b.name === "EXPRESS") - Number(a.name === "EXPRESS") ||
          b.orderIds.size - a.orderIds.size
      )
      .map(({ orderIds, name, ...rest }) => ({
        ...rest,
        carrier: name,
        orders: orderIds.size,
      }));

    // Ảnh cho từng dòng: tra ChannelProduct theo sku (ưu tiên ảnh sàn — cùng
    // luật với danh sách đơn); một lượt query cho cả hai bảng xếp hạng
    const skuSet = new Set<string>();
    for (const r of [...topProducts, ...topSkus]) if (r.sku) skuSet.add(r.sku);
    const imageMap = new Map<string, string>();
    if (skuSet.size > 0) {
      const imgs = await prisma.channelProduct.findMany({
        where: {
          channel: channelScope(req),
          channelSku: { in: [...skuSet] },
          imageUrl: { not: null },
        },
        select: { channelSku: true, imageUrl: true },
      });
      for (const i of imgs) {
        if (i.imageUrl && !imageMap.has(i.channelSku)) {
          imageMap.set(i.channelSku, i.imageUrl);
        }
      }
    }
    const withImage = <T extends { sku: string | null }>(r: T) => ({
      ...r,
      imageUrl: r.sku ? (imageMap.get(r.sku) ?? null) : null,
    });

    res.json({
      days,
      totals: {
        qty: totalQty,
        expressQty: totalExpressQty,
        orders: allOrderIds.size,
        revenue: totalRevenue,
      },
      byProduct: topProducts.map(withImage),
      bySku: topSkus.map(withImage),
      byCarrier: carriers,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// GET /api/orders/pick-summary — THỐNG KÊ BỐC HÀNG của trang Đơn hàng web (04/11/2026).
//
// Khác /stats (mobile, cố định Chờ xử lý, top 50, trần 20.000 dòng): route này theo
// ĐÚNG bộ lọc đang xem trên bảng (chip Đang đóng gói, sàn, hãng, loại đơn, từ khóa) và
// trả ĐỦ mọi SKU. Gom bằng SQL nên số dòng về RAM chỉ bằng số SKU, không theo số đơn.
// ============================================================
//
// 12/11/2026 — app mobile xem thống kê sản phẩm của cả đơn ĐÃ GIAO: thêm kỳ
// ?deliveredFrom=&deliveredTo= (yyyy-mm-dd, giờ VN, lọc theo deliveredAt — chỉ mục
// channelId + deliveredAt). Không có kỳ thì "Đã giao" là cả lịch sử: số vô nghĩa và
// quét rất rộng, nên kỳ dài quá PICK_DELIVERED_MAX_DAYS bị từ chối.
router.get("/pick-summary", async (req: AuthRequest, res, next) => {
  try {
    const delivered = parseDateRange({ from: req.query.deliveredFrom, to: req.query.deliveredTo });
    if (delivered && delivered.lte.getTime() - delivered.gte.getTime() > PICK_DELIVERED_MAX_DAYS * 86_400_000) {
      res.status(400).json({ error: `Chỉ xem được tối đa ${PICK_DELIVERED_MAX_DAYS} ngày một lần` });
      return;
    }
    const where: Prisma.OrderWhereInput = delivered
      ? { AND: [ordersWhere(req), { deliveredAt: delivered }] }
      : ordersWhere(req);
    const groupKeys: ["channelSku", "productName"] = ["channelSku", "productName"];
    const [orderCount, lines, expressLines] = await Promise.all([
      prisma.order.count({ where }),
      prisma.orderItem.groupBy({
        by: groupKeys,
        where: { order: where },
        _sum: { quantity: true },
        // variantName / externalId: cùng (mã, tên) thì cùng một phân loại → MAX chỉ để lấy giá trị khác NULL.
        _max: { imageUrl: true, variantName: true, externalId: true },
      }),
      prisma.orderItem.groupBy({
        by: groupKeys,
        where: { order: { AND: [where, expressShippingWhere()] } },
        _sum: { quantity: true },
      }),
    ]);

    const lineKey = (l: { channelSku: string; productName: string }) =>
      JSON.stringify([l.channelSku, l.productName]);
    const expressQty = new Map(expressLines.map((l) => [lineKey(l), l._sum.quantity ?? 0]));

    // Ảnh + tên phân loại ưu tiên lấy từ dòng đơn (đỡ một lượt truy vấn); dòng thiếu một
    // trong hai (đơn cũ chưa có ảnh, đơn tạo trước 19/11/2026 chưa có cột phân loại) mới
    // tra danh mục sàn theo SKU — vẫn MỘT câu cho cả phiếu.
    const lookupSkus = [
      ...new Set(
        lines.filter((l) => l.channelSku && (!l._max.imageUrl || !l._max.variantName)).map((l) => l.channelSku)
      ),
    ];
    const listingImage = new Map<string, string>();
    const listingText = new Map<string, { productName: string; variantName: string | null }>();
    if (lookupSkus.length > 0) {
      const listings = await prisma.channelProduct.findMany({
        where: {
          channel: channelScope(req),
          channelSku: { in: lookupSkus },
        },
        select: { channelSku: true, imageUrl: true, productName: true, variantName: true },
      });
      for (const l of listings) {
        if (l.imageUrl && !listingImage.has(l.channelSku)) listingImage.set(l.channelSku, l.imageUrl);
        if (!listingText.has(l.channelSku)) {
          listingText.set(l.channelSku, { productName: l.productName, variantName: l.variantName });
        }
      }
    }

    const summary = summarizePickLines(
      lines.map((l) => ({
        channelSku: l.channelSku,
        productName: l.productName,
        qty: l._sum.quantity ?? 0,
        expressQty: expressQty.get(lineKey(l)) ?? 0,
        imageUrl: l._max.imageUrl ?? listingImage.get(l.channelSku) ?? null,
        variantName: l._max.variantName,
        externalId: l._max.externalId,
        catalog: listingText.get(l.channelSku) ?? null,
      }))
    );

    res.json({ ...summary, totals: { ...summary.totals, orders: orderCount } });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// GET /api/orders/process-queue?stage=ARRANGE|PRINT|REPRINT — HÀNG CHỜ XỬ LÝ cho app mobile
// (19/11/2026, docs/MOBILE-CHUAN-BI-HANG-IN-PHIEU.md).
//
// App bấm một nút là làm cả nhóm đơn (không tích từng dòng như web) nên cần danh sách id
// của nhóm, gom theo gian → hãng vận chuyển. Cùng bộ lọc sàn / gian / hãng / từ khóa với
// GET /api/orders; trạng thái bị ĐÈ theo `stage`. Chỉ đọc bảng Order, không gọi sàn.
//   ARRANGE = Chờ xử lý (bỏ đơn khách chưa thanh toán — sàn chưa cho chuẩn bị; đếm riêng)
//   PRINT   = Đã xử lý, chưa in phiếu, chưa quét đóng gói (đơn đã gói không còn việc in — 02/12/2026)
//   REPRINT = đã in phiếu, chưa quét đóng gói (in lại)
// Trả tối đa QUEUE_MAX đơn (app mobile; giữ 200 khi web nâng BULK_MAX lên 300 ngày 27/11/2026,
// vì app gửi cả lượt vào MỘT request /bulk/labels): hỏa tốc trước, rồi đơn cũ trước.
// `truncated` = còn đơn ngoài lượt này, app nói rõ "làm tiếp sau lượt này".
// ============================================================
router.get("/process-queue", async (req: AuthRequest, res, next) => {
  try {
    const stage = parseQueueStage(req.query.stage);
    if (!stage) {
      res.status(400).json({ error: "Thiếu công đoạn cần xử lý" });
      return;
    }
    const base: Prisma.OrderWhereInput = {
      ...ordersWhere(req),
      shippingStatus: stage === "ARRANGE" ? ShippingStatus.PENDING : ShippingStatus.PROCESSED,
      ...(stage === "ARRANGE"
        ? { labelPrintedAt: undefined, packingDoneAt: undefined }
        : stage === "PRINT"
          ? { labelPrintedAt: null, packingDoneAt: null }
          : { labelPrintedAt: { not: null }, packingDoneAt: null }),
    };
    const where: Prisma.OrderWhereInput =
      stage === "ARRANGE" ? { AND: [base, { paymentStatus: { not: "UNPAID" } }] } : base;
    const select = {
      id: true,
      channelId: true,
      carrier: true,
      shippingCarrierName: true,
      cancelRequestedAt: true,
      channel: { select: { channelName: true, shopName: true } },
    } satisfies Prisma.OrderSelect;

    const [total, unpaid, express] = await Promise.all([
      prisma.order.count({ where }),
      stage === "ARRANGE"
        ? prisma.order.count({ where: { AND: [base, { paymentStatus: "UNPAID" }] } })
        : Promise.resolve(0),
      prisma.order.findMany({
        where: { AND: [where, expressShippingWhere()] },
        select,
        orderBy: { createdAt: "asc" },
        take: QUEUE_MAX,
      }),
    ]);
    const rest =
      express.length < QUEUE_MAX
        ? await prisma.order.findMany({
            where: { AND: [where, notExpressShippingWhere()] },
            select,
            orderBy: { createdAt: "asc" },
            take: QUEUE_MAX - express.length,
          })
        : [];
    const rows = [...express, ...rest];

    res.json({
      stage,
      total,
      taken: rows.length,
      truncated: total > rows.length,
      max: QUEUE_MAX,
      unpaid,
      groups: groupQueue(
        rows.map((o) => ({
          id: o.id,
          channelId: o.channelId,
          channelName: o.channel.channelName,
          shopName: o.channel.shopName,
          carrier: o.carrier,
          shippingCarrierName: o.shippingCarrierName,
          cancelRequested: o.cancelRequestedAt !== null,
        }))
      ),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/orders/:id/status — chuyển trạng thái vận chuyển của đơn.
// Đặc biệt: chuyển sang CANCELLED (Đã hủy) sẽ TỰ ĐỘNG CỘNG HOÀN LẠI tồn kho
// cho các sản phẩm gốc mà đơn này từng trừ, và ghi log hệ thống — trong 1 transaction.
// POST /api/orders/:id/cancel-request/decide { accept: boolean }
// Shop CHẤP NHẬN / TỪ CHỐI yêu cầu hủy của khách trên sàn (23/10/2026). Gọi API
// sàn tương ứng rồi kéo lại đơn (CANCELLED → hoàn kho như webhook). Lỗi sàn trả
// 502 kèm thông điệp để chủ shop làm tay trên Seller Center nếu cần.
router.post("/:id/cancel-request/decide", async (req: AuthRequest, res, next) => {
  try {
    const accept = req.body?.accept;
    if (typeof accept !== "boolean") {
      res.status(400).json({ error: "Thiếu quyết định: accept = true (chấp nhận hủy) hoặc false (từ chối)" });
      return;
    }
    const result = await decideCancelRequest({
      ownerId: req.ownerId!,
      allowedChannelIds: req.allowedChannelIds,
      orderId: req.params.id,
      accept,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof CancelDecideError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    next(err);
  }
});

// GET /api/orders/:id/tracking — HÀNH TRÌNH VẬN CHUYỂN của một đơn, hỏi sàn theo yêu cầu
// (12/11/2026, cuối hộp Chi tiết đơn hàng trên app). Tiết chế số call + đệm 10 phút ở
// services/order-tracking.ts. Sàn lỗi → 502 kèm câu để app hiện nút Thử lại.
router.get("/:id/tracking", async (req: AuthRequest, res, next) => {
  try {
    res.json(
      await getOrderTrackingForOwner({
        ownerId: req.ownerId!,
        allowedChannelIds: req.allowedChannelIds,
        orderId: req.params.id,
      })
    );
  } catch (err) {
    if (err instanceof OrderTrackingError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    next(err);
  }
});

router.patch("/:id/status", async (req: AuthRequest, res, next) => {
  try {
    const { shippingStatus } = req.body ?? {};
    if (!isStatus(shippingStatus)) {
      res.status(400).json({
        error: `Trạng thái không hợp lệ. Chọn một trong: ${VALID_STATUSES.join(", ")}`,
      });
      return;
    }
    const newStatus = shippingStatus;

    const order = await prisma.order.findFirst({
      where: { id: req.params.id, channel: { userId: req.ownerId! } },
      include: { channel: { select: { channelName: true, shopName: true, isPos: true } } },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    // Hóa đơn bán tại quầy: tiền và tồn đi theo sổ của quầy (pos_sales / pos_payments). Đổi trạng thái tay ở đây
    // sẽ cộng lại tồn mà không ghi dòng trả tiền → chỉ hủy được ở màn Bán tại quầy (services/pos-sale.ts).
    if (order.channel.isPos) {
      res.status(409).json(POS_ORDER_LOCKED);
      return;
    }
    // Gian SÀN (Shopee/TikTok/Lazada): số quyết toán chỉ được đến từ sàn.
    const isOffline = order.channel.channelName === ChannelName.OFFLINE;
    // Nhân viên bị giới hạn kênh không được xử lý đơn của kênh ngoài phạm vi
    if (req.allowedChannelIds && !req.allowedChannelIds.includes(order.channelId)) {
      res.status(403).json({ error: "Bạn không có quyền xử lý đơn của kênh này" });
      return;
    }
    if (order.shippingStatus === "CANCELLED") {
      res.status(409).json({ error: "Đơn đã hủy — không thể đổi trạng thái nữa" });
      return;
    }
    if (order.shippingStatus === newStatus) {
      res.status(400).json({ error: "Đơn đang ở trạng thái này rồi" });
      return;
    }

    // Trường hợp thường: chỉ đổi trạng thái
    if (newStatus !== "CANCELLED") {
      // Đổi tay sang "Đã giao" CHỈ tự quyết toán cho gian OFFLINE (bán trực tiếp:
      // không phí, tiền về = tiền hàng). Gian sàn BỎ HẲN (anh Trung chốt 30/09/2026):
      // trước đó nhánh này ghi phí + tiền về GIẢ LẬP và isSettled=true vào đơn
      // thật, số đó đi thẳng vào Lãi/Lỗ và chặn luôn lượt đối soát thật.
      let settlementData: Prisma.OrderUpdateInput = {};
      if (newStatus === "DELIVERED" && !order.isSettled && isOffline) {
        const s = mockSettlement(
          order.channel.channelName,
          Number(order.totalAmount),
          order.orderCode
        );
        settlementData = {
          isSettled: true,
          settledAt: new Date(),
          fixedFee: s.fixedFee,
          serviceFee: s.serviceFee,
          paymentFee: s.paymentFee,
          affiliateFee: s.affiliateFee,
          sellerVoucher: s.sellerVoucher,
          shippingFeeQuoted: s.shippingFeeQuoted,
          shippingFeeActual: s.shippingFeeActual,
          shippingFeeDiff: s.shippingFeeDiff,
          platformSubsidy: s.platformSubsidy,
          actualPayout: s.actualPayout,
        };
      }

      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.order.update({
          where: { id: order.id },
          data: { shippingStatus: newStatus, ...settlementData },
          include: { channel: { select: { channelName: true, shopName: true } } },
        });
        // Đổi tay sang Đang giao / Đã giao = hàng rời kho → ra khỏi bộ đếm "đang giữ" ngay tại đây
        // (kho chuẩn quốc tế mục 14.4; chỉ bộ đếm + mốc trên đơn, sổ không đổi; tự chống lặp).
        if (hasLeftWarehouse(newStatus)) await shipStockTx(tx, order.id, "MANUAL");
        return row;
      });
      res.json({ order: updated, restored: [] });
      return;
    }

    // Trường hợp HỦY ĐƠN: hoàn kho trong 1 transaction
    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const result = await prisma.$transaction(async (tx) => {
      // Đơn chưa thanh toán bị hủy tay: nhả phần giữ tạm (trước 20/11/2026 đường này bỏ sót →
      // holdQuantity treo, Có thể bán thấp oan). Hàm tự chống lặp bằng mốc của nó.
      const hold = await releaseStockHoldTx(tx, order.id);
      // MỘT bộ hàm cho mọi đường hủy (kho chuẩn quốc tế lát 2): khóa dòng đơn, đọc mốc
      // stockRestoredAt dưới khóa (webhook hủy tới cùng lúc cũng chỉ cộng một lần), nhả giữ; hàng
      // chưa rời kho thì cộng lại sổ đúng vị trí đã trừ; hàng ĐÃ rời kho thì theo cài đặt của shop
      // (cộng ngay, hoặc chờ kho nhận kiện).
      const r = await restoreStockTx(tx, order.id, "hủy tay", {
        actorId: req.userId ?? null,
        reason: `Hoàn kho tự động do hủy đơn ${order.orderCode}`,
      });
      const restored = r.lines;

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          shippingStatus: ShippingStatus.CANCELLED,
          // Có cộng lại sổ → coi như hàng đã ở kho. Không cộng (đơn chưa từng trừ kho, hoặc shop
          // chờ kho nhận kiện) → vào "Chờ hàng về", mốc đếm ngày đối soát bắt đầu từ đây. Đơn đã
          // được đường khác cộng trước đó thì giữ nguyên trạng thái hoàn đang có.
          ...(restored.length > 0
            ? { returnStatus: ReturnStatus.RECEIVED_INTACT, returnedAt: new Date() }
            : r.outcome === "already-restored"
              ? {}
              : { returnStatus: ReturnStatus.AWAITING, returnRequestedAt: new Date() }),
        },
        include: { channel: { select: { channelName: true, shopName: true } } },
      });

      // Hủy đơn vừa hoàn kho / nhả giữ → dòng chờ đẩy tồn khả dụng mới lên các sàn đã liên kết.
      stockTicket = await stageStockPush(
        tx,
        [...new Set([...restored.map((l) => l.productId), ...hold.productIds])],
        { source: `hủy đơn ${order.orderCode}` }
      );
      return { order: updatedOrder, restored, awaitingReturn: r.outcome === "awaiting-return" };
    });

    await finishStockPush(stockTicket);

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ============================================================
// XỬ LÝ ĐƠN TẬP TRUNG — chuẩn bị hàng THẬT qua API sàn + in vận đơn (04/09/2026)
//
// Trước 04/09 ba nút BulkBar chỉ đổi trạng thái trong DB (placeholder thời demo)
// — anh Trung phát hiện trên prod: bấm "chuẩn bị" mà Shopee vẫn im, phiếu in
// không có mã vạch nên shipper không quét được. Giờ:
//   shipping-options → hỏi sàn phương án (pickup/dropoff, địa chỉ, khung giờ)
//   confirm          → ship_order / pack+rts THẬT, sàn OK mới ghi PROCESSED
//   labels           → PDF vận đơn CHÍNH CHỦ của sàn + phiếu nhặt hàng Hubsell,
//                      ghép thành một file A6 in một lượt
// Mọi việc gọi sàn nằm trong services/fulfillment/* theo adapter từng sàn.
// ============================================================

// 27/11/2026 — khách kho lớn muốn chuẩn bị 300 đơn một lần (docs/CHUAN-BI-HANG-THEO-ME.md mục 7).
// Chuẩn bị hàng chạy nền, gọi sàn theo mẻ 50 nên 300 đơn một lần hay ba lần 100 đơn là cùng số
// lượt gọi sàn → nâng trần lên 300. RIÊNG /bulk/labels là MỘT request đồng bộ ghép PDF trong RAM
// (đo 27/11: 300 tờ +156 MB, tệp ra ~57 MB, phía sàn 30 giây – 2 phút) → giữ LABELS_MAX = 200
// cho app mobile; web tự cắt ≤100 đơn / request rồi ghép trên trình duyệt (lib/print-labels-chunked).
const BULK_MAX = 300;
const LABELS_MAX = 200;

/** Số đơn mẫu tối đa thử khi hỏi sàn phương án vận chuyển cho một gian. */
const SAMPLE_TRIES = 3;

/** Đọc + kiểm mảng orderIds trong body; trả null khi đã trả lỗi cho client. */
function readBulkOrderIds(
  req: AuthRequest,
  res: express.Response,
  max = BULK_MAX
): string[] | null {
  const { orderIds } = req.body ?? {};
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    res.status(400).json({ error: "Chưa chọn đơn hàng nào" });
    return null;
  }
  if (!orderIds.every((id) => typeof id === "string" && id)) {
    res.status(400).json({ error: "orderIds phải là mảng chuỗi" });
    return null;
  }
  if (orderIds.length > max) {
    res.status(400).json({ error: `Tối đa ${max} đơn mỗi lần xử lý` });
    return null;
  }
  return orderIds as string[];
}

const CHANNEL_LABEL: Record<ChannelName, string> = {
  SHOPEE: "Shopee",
  LAZADA: "Lazada",
  TIKTOK: "TikTok",
  OFFLINE: "Cửa hàng",
};

function toFulfillRef(o: {
  id: string;
  orderCode: string;
  trackingCode: string | null;
  platformPackageId: string | null;
}): FulfillOrderRef {
  return {
    id: o.id,
    orderCode: o.orderCode,
    trackingCode: o.trackingCode,
    platformPackageId: o.platformPackageId,
  };
}

/** Đọc lựa chọn sắp xếp vận chuyển theo gian từ body (phòng thủ với dữ liệu lạ). */
function readChoices(raw: unknown): Record<string, FulfillChoice> {
  const out: Record<string, FulfillChoice> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [channelId, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const c = v as Record<string, unknown>;
    if (c.method !== "PICKUP" && c.method !== "DROPOFF") continue;
    out[channelId] = {
      method: c.method,
      addressId: typeof c.addressId === "string" ? c.addressId : undefined,
      pickupTimeId: typeof c.pickupTimeId === "string" ? c.pickupTimeId : undefined,
      branchId: typeof c.branchId === "string" ? c.branchId : undefined,
    };
  }
  return out;
}

/**
 * POST /api/orders/bulk/shipping-options — hỏi sàn phương án vận chuyển cho
 * các gian có đơn đang chọn. Body: { orderIds }
 *
 * Trả một nhóm mỗi gian: mode PLATFORM (sàn cho chọn/không cần chọn), INTERNAL
 * (kênh offline — chỉ đổi trạng thái), UNSUPPORTED (sàn chưa có adapter),
 * ERROR (không hỏi được sàn — thường do gian mất kết nối). Hộp thoại "Chuẩn bị
 * hàng" dựng form từ đây, điền sẵn lựa chọn lần trước của gian.
 */
router.post("/bulk/shipping-options", async (req: AuthRequest, res, next) => {
  try {
    const orderIds = readBulkOrderIds(req, res);
    if (!orderIds) return;

    const pendingRows = await prisma.order.findMany({
      where: {
        id: { in: orderIds },
        channel: channelScope(req),
        shippingStatus: ShippingStatus.PENDING,
      },
      select: {
        id: true,
        orderCode: true,
        paymentStatus: true,
        trackingCode: true,
        platformPackageId: true,
        channelId: true,
        channel: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // Đơn KHÁCH CHƯA THANH TOÁN: sàn không cho sắp xếp vận chuyển (Seller
    // Center xếp ở "Chờ xác nhận") — loại ngay ở đây, không hỏi sàn, báo thẳng
    // cho hộp thoại. Sự cố 09/09: 5 đơn UNPAID lọt vào mẻ, sàn trả lỗi tiếng
    // Anh "package is not ready to be shipped", chủ shop tưởng Hubsell sót đơn.
    const excluded = pendingRows
      .filter((o) => o.paymentStatus === "UNPAID")
      .map((o) => ({
        orderCode: o.orderCode,
        reason: UNPAID_REASON,
        channelId: o.channelId,
        channelName: o.channel.channelName,
        shopName: o.channel.shopName,
      }));
    const orders = pendingRows.filter((o) => o.paymentStatus !== "UNPAID");

    const groups = new Map<string, { channel: (typeof orders)[number]["channel"]; orders: typeof orders }>();
    for (const o of orders) {
      const g = groups.get(o.channelId) ?? { channel: o.channel, orders: [] };
      g.orders.push(o);
      groups.set(o.channelId, g);
    }

    const result = await Promise.all(
      [...groups.values()].map(async ({ channel, orders: list }) => {
        const base = {
          channelId: channel.id,
          channelName: channel.channelName,
          shopName: channel.shopName,
          orderCount: list.length,
          defaults: readFulfillDefaults(channel.fulfillmentSettings),
          methods: [] as string[],
          pickupAddresses: [] as unknown[],
          dropoffBranches: [] as unknown[],
          note: undefined as string | undefined,
        };
        const adapter = getFulfillmentAdapter(channel.channelName);
        if (!adapter) {
          return { ...base, mode: "INTERNAL", note: "Kênh offline — chỉ ghi nhận đã chuẩn bị trong Hubsell" };
        }
        if (!adapter.supported) {
          const opts = await adapter.getShippingOptions(channel, toFulfillRef(list[0]));
          return { ...base, mode: "UNSUPPORTED", note: opts.note };
        }
        // Hỏi sàn bằng một đơn mẫu; đơn mẫu bị sàn từ chối (vừa được sắp xếp
        // trên Seller Center, đơn lạ…) thì thử đơn kế tiếp thay vì đánh lỗi cả
        // gian — trước 09/09 một đơn hỏng là cả gian "sẽ bỏ qua".
        let lastError = "Không hỏi được sàn";
        for (const sample of list.slice(0, SAMPLE_TRIES)) {
          try {
            const opts = await adapter.getShippingOptions(channel, toFulfillRef(sample));
            return { ...base, ...opts, mode: "PLATFORM" };
          } catch (err) {
            const raw = err instanceof Error ? err.message : String(err);
            // Ghi lỗi THÔ của sàn (UI chỉ hiện bản dịch tiếng người) để tra
            // soát — 16/09 TikTok báo "mất kết nối" mà không biết sàn từ chối vì gì.
            console.warn(
              `[Fulfillment] Hỏi phương án vận chuyển gian "${channel.shopName}" (${channel.channelName}) đơn ${sample.orderCode} lỗi:`,
              raw
            );
            lastError = humanizeArrangeError(raw);
          }
        }
        return { ...base, mode: "ERROR", note: lastError };
      })
    );

    res.json({
      groups: result,
      pendingCount: orders.length,
      excluded,
      unpaidCount: excluded.length,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/bulk/confirm — "Chuẩn bị hàng" THẬT cho nhiều đơn.
 * Body: { orderIds: string[], choices?: { [channelId]: FulfillChoice } }
 *
 * 14/10/2026 — CHẠY NỀN + THEO MẺ: request chỉ kiểm đơn, tạo một lượt
 * FulfillmentBatch rồi trả 202 { batchId, total, skipped } NGAY. Việc gọi sàn
 * (Shopee mass_ship_order 50 kiện/lần, TikTok Batch Ship, Lazada từng đơn) chạy
 * tiếp trong services/fulfillment/batch-runner; giao diện hỏi
 * GET /bulk/confirm/:batchId mỗi ~1,5s để hiện "đã sắp xếp x/y" và lấy kết
 * quả cuối. Sàn OK mới ghi PROCESSED + packedAt + mã vận đơn/kiện cho từng đơn;
 * sàn từ chối thì đơn ở nguyên Chờ xử lý kèm lý do — không "giả vờ đã xử lý".
 * Kênh offline: đổi trạng thái nội bộ. Lựa chọn của từng gian lưu làm mặc định.
 *
 * Bỏ qua có chọn lọc thay vì fail cả mẻ: 50 đơn mà 1 đơn hỏng thì báo riêng
 * đơn đó, 49 đơn còn lại vẫn chạy.
 *
 * 15/10 — KHÔNG CHỒNG LƯỢT: đơn đang nằm trong một lượt RUNNING còn sống
 * (updatedAt trong 3 phút = STALE_MS của batch-runner) của cùng chủ shop thì bỏ
 * qua với IN_RUNNING_BATCH_REASON, không gọi sàn lần hai (sự cố 08:40: bấm lại
 * sau 6 giây → 20 đơn Shopee bị gọi lại, sàn từ chối "not eligible for
 * rescheduling"). Mọi đơn sẵn sàng đều ở đúng MỘT lượt → trả 202
 * { batchId: lượt cũ, reattached: true } để giao diện theo dõi tiếp lượt đó.
 */
router.post("/bulk/confirm", async (req: AuthRequest, res, next) => {
  try {
    const orderIds = readBulkOrderIds(req, res);
    if (!orderIds) return;
    const choices = readChoices(req.body?.choices);

    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds }, channel: channelScope(req) },
      select: {
        id: true,
        orderCode: true,
        shippingStatus: true,
        paymentStatus: true,
        trackingCode: true,
        platformPackageId: true,
        channelId: true,
        channel: true,
      },
    });

    const found = new Set(orders.map((o) => o.id));
    const skipped: { orderCode: string; reason: string }[] = [];
    let ready: typeof orders = [];

    for (const o of orders) {
      if (o.shippingStatus === ShippingStatus.PENDING) {
        // Khách chưa thanh toán → sàn không nhận ship_order; loại trước, không gọi sàn.
        if (o.paymentStatus === "UNPAID") skipped.push({ orderCode: o.orderCode, reason: UNPAID_REASON });
        else ready.push(o);
      } else if (o.shippingStatus === ShippingStatus.CANCELLED)
        skipped.push({ orderCode: o.orderCode, reason: CANCELLED_REASON });
      else skipped.push({ orderCode: o.orderCode, reason: LEFT_PENDING_REASON });
    }
    for (const id of orderIds.filter((x) => !found.has(x))) {
      skipped.push({ orderCode: id, reason: NOT_FOUND_REASON });
    }

    // Đơn còn Chờ xử lý nhưng đang ở một lượt RUNNING còn sống → không gọi lại.
    // Chỉ hỏi DB khi còn đơn sẵn sàng (đơn đã PROCESSED đã bị loại ở trên).
    if (ready.length > 0) {
      const running = await findLiveRunningBatches(req.ownerId!);
      if (running.length > 0) {
        const split = splitByRunningBatches(running, ready.map((o) => o.id));
        if (split.reattachTo) {
          const prev = running.find((b) => b.id === split.reattachTo)!;
          console.warn(
            `[fulfillment] bulk/confirm owner=${req.ownerId} ${ready.length} đơn đều đang ở lượt ${prev.id} ` +
              `(RUNNING) — không tạo lượt mới, giao diện theo dõi tiếp`
          );
          res.status(202).json({ batchId: prev.id, total: prev.total, skipped, reattached: true });
          return;
        }
        if (split.held.size > 0) {
          for (const o of ready) {
            if (split.held.has(o.id)) skipped.push({ orderCode: o.orderCode, reason: IN_RUNNING_BATCH_REASON });
          }
          console.warn(
            `[fulfillment] bulk/confirm owner=${req.ownerId} bỏ qua ${split.held.size} đơn đang ở lượt ` +
              `${[...new Set(split.held.values())].join(",")} (RUNNING), còn ${split.free.length} đơn tạo lượt mới`
          );
          ready = ready.filter((o) => !split.held.has(o.id));
        }
      }
    }

    if (ready.length === 0) {
      // 15/10: nói rõ VÌ SAO (30 đơn đã rời Chờ xử lý = sàn đã nhận ở lượt trước)
      // + mã lỗi để giao diện đóng hộp thoại và tải lại bảng; ghi log để tra soát
      // vì người dùng thường chỉ chụp màn hình câu báo.
      const { error, counts } = describeNoReadyOrders(skipped);
      console.warn(
        `[fulfillment] bulk/confirm 409 owner=${req.ownerId} chọn ${orderIds.length} đơn, không đơn nào gọi sàn được:`,
        JSON.stringify(counts),
        "mẫu:",
        skipped.slice(0, 3).map((s) => s.orderCode).join(", ")
      );
      res.status(409).json({
        error,
        code: NO_READY_ORDERS_CODE,
        confirmed: 0,
        confirmedIds: [],
        skipped,
        failed: [],
      });
      return;
    }

    // Giữ thứ tự seller chọn trong từng gian để tiến độ chạy theo thứ tự bảng.
    const position = new Map(orderIds.map((id, i) => [id, i]));
    ready.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
    const groups = new Map<string, typeof ready>();
    for (const o of ready) {
      groups.set(o.channelId, [...(groups.get(o.channelId) ?? []), o]);
    }

    const { batchId, total } = await startFulfillmentBatch({ ownerId: req.ownerId!, groups, choices, skipped });
    res.status(202).json({ batchId, total, skipped });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/bulk/confirm/:batchId — tiến độ + kết quả một lượt Chuẩn bị
 * hàng. RUNNING: { done, total }; DONE: thêm confirmed/confirmedIds/failed/notes;
 * FAILED: error (máy chủ khởi động lại giữa chừng…).
 */
router.get("/bulk/confirm/:batchId", async (req: AuthRequest, res, next) => {
  try {
    const snap = await getFulfillmentBatch(String(req.params.batchId), req.ownerId!);
    if (!snap) {
      res.status(404).json({ error: "Không tìm thấy lượt chuẩn bị hàng này" });
      return;
    }
    res.json(snap);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/bulk/label-readiness — sàn đã cấp vận đơn cho đơn nào? (05/09)
 * Body: { orderIds: string[] }
 *
 * Bước ĐỢI giữa "Chuẩn bị hàng" và "In": ship_order xong, Shopee cần vài giây
 * tới vài chục giây mới có tracking_number; xin PDF ngay là đơn chưa có mã bị
 * rơi khỏi file in. Giao diện gọi endpoint này mỗi ~2,5s tới khi waiting rỗng
 * (hoặc hết kiên nhẫn ~45s) rồi mới gọi /bulk/labels MỘT lần cho cả mẻ.
 *
 * Chỉ hỏi sàn cho đơn còn thiếu mã (rẻ); mã khám phá được ghi luôn vào Order.
 * Đơn không ở trạng thái in được / kênh offline / sàn giữ chỗ → coi là "ready"
 * để không chặn mẻ — /bulk/labels sẽ báo lý do đúng cho từng đơn đó.
 */
router.post("/bulk/label-readiness", async (req: AuthRequest, res, next) => {
  try {
    const orderIds = readBulkOrderIds(req, res);
    if (!orderIds) return;

    const rows = await prisma.order.findMany({
      where: { id: { in: orderIds }, channel: channelScope(req) },
      select: {
        id: true,
        orderCode: true,
        shippingStatus: true,
        trackingCode: true,
        platformPackageId: true,
        channelId: true,
        channel: true,
      },
    });

    const ready: string[] = [];
    const waiting: { id: string; orderCode: string; reason?: string }[] = [];
    const failed: { orderCode: string; reason: string }[] = [];
    const groups = new Map<string, typeof rows>();
    for (const o of rows) {
      const printable =
        o.shippingStatus === ShippingStatus.PROCESSED || o.shippingStatus === ShippingStatus.SHIPPING;
      const adapter = getFulfillmentAdapter(o.channel.channelName);
      if (!printable || !adapter || !adapter.supported || !adapter.probeLabelReadiness) {
        ready.push(o.id);
        continue;
      }
      groups.set(o.channelId, [...(groups.get(o.channelId) ?? []), o]);
    }

    await Promise.all(
      [...groups.values()].map(async (list) => {
        const channel = list[0].channel;
        const adapter = getFulfillmentAdapter(channel.channelName)!;
        try {
          const r = await adapter.probeLabelReadiness!(channel, list.map(toFulfillRef));
          ready.push(...r.ready);
          for (const w of r.waiting) waiting.push({ id: w.orderId, orderCode: w.orderCode, reason: w.reason });
          for (const [id, d] of r.discovered) {
            await prisma.order.update({
              where: { id },
              data: {
                ...(d.trackingCode ? { trackingCode: d.trackingCode } : {}),
                ...(d.packageId ? { platformPackageId: d.packageId } : {}),
              },
            });
          }
        } catch (err) {
          // Lỗi cả gian (token hỏng…) — không chặn mẻ, /bulk/labels sẽ báo rõ
          const reason = err instanceof Error ? err.message : "Không hỏi được sàn";
          for (const o of list) {
            ready.push(o.id);
            failed.push({ orderCode: o.orderCode, reason });
          }
        }
      })
    );

    res.json({ ready, waiting, failed });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/bulk/labels — in vận đơn + phiếu nhặt hàng.
 * Body: { orderIds: string[], labels?: boolean (mặc định true), pickList?: boolean (mặc định true) }
 *
 * Trả MỘT file PDF (application/pdf): với từng đơn theo thứ tự chọn, trang vận
 * đơn CHÍNH CHỦ của sàn rồi tới phiếu nhặt hàng Hubsell (khổ A6 cả hai). Đơn
 * nào sàn chưa cấp vận đơn thì vẫn có phiếu nhặt hàng; danh sách lỗi gửi kèm
 * header X-Hubsell-Labels (base64 JSON) để giao diện báo đúng đơn nào thiếu.
 *
 * CỐ Ý KHÔNG đánh dấu đã in ở đây — endpoint chỉ ĐỌC. Đánh dấu nằm ở
 * /bulk/mark-printed, frontend gọi SAU khi hộp thoại in đã mở: đánh dấu sớm
 * mà trình duyệt chặn pop-up là đơn rơi khỏi nhóm "Chưa in" dù chưa có tờ nào.
 */
router.post("/bulk/labels", async (req: AuthRequest, res, next) => {
  try {
    const orderIds = readBulkOrderIds(req, res, LABELS_MAX);
    if (!orderIds) return;
    const wantLabels = req.body?.labels !== false;
    const wantPickList = req.body?.pickList !== false;
    if (!wantLabels && !wantPickList) {
      res.status(400).json({ error: "Phải chọn in vận đơn hoặc phiếu nhặt hàng" });
      return;
    }

    const rows = await prisma.order.findMany({
      where: { id: { in: orderIds }, channel: channelScope(req) },
      include: {
        channel: true,
        items: {
          select: {
            productName: true,
            channelSku: true,
            quantity: true,
            productId: true,
            variantName: true,
            externalId: true,
          },
        },
      },
    });
    if (rows.length === 0) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng nào" });
      return;
    }
    // Vị trí lấy hàng cho phiếu nhặt (đợt 2): chỉ khi shop dùng vị trí.
    const locationText = wantPickList
      ? await pickLocationTextForOrders(
          req.ownerId!,
          rows.map((r) => ({
            id: r.id,
            productIds: r.items.map((i) => i.productId).filter((x): x is string => Boolean(x)),
          }))
        )
      : new Map<string, Map<string, string>>();
    // Giữ đúng thứ tự seller chọn trên bảng
    const byId = new Map(rows.map((r) => [r.id, r]));
    const orders = orderIds.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r));

    const labelPdfs = new Map<string, Buffer>();
    /** PDF gộp nhiều đơn của sàn, đặt ở vị trí đơn đầu tiên của phần gộp. */
    const combinedByFirst = new Map<string, Buffer>();
    const inCombined = new Set<string>();
    /** Nguyên các tệp gộp sàn trả — để chép vào kho vận đơn đã in (gian bật công tắc). */
    const combinedParts: { orderIds: string[]; pdf: Buffer }[] = [];
    const failed: { orderCode: string; reason: string }[] = [];

    if (wantLabels) {
      const groups = new Map<string, typeof orders>();
      for (const o of orders) {
        if (o.shippingStatus !== ShippingStatus.PROCESSED && o.shippingStatus !== ShippingStatus.SHIPPING) {
          failed.push({
            orderCode: o.orderCode,
            reason:
              o.shippingStatus === ShippingStatus.PENDING
                ? "Chưa chuẩn bị hàng — sàn chưa cấp vận đơn"
                : "Đơn không ở trạng thái in được vận đơn",
          });
          continue;
        }
        groups.set(o.channelId, [...(groups.get(o.channelId) ?? []), o]);
      }
      await Promise.all(
        [...groups.values()].map(async (list) => {
          const channel = list[0].channel;
          const adapter = getFulfillmentAdapter(channel.channelName);
          if (!adapter) return; // offline: không có vận đơn sàn, chỉ phiếu nhặt
          try {
            // Không in kèm phiếu xuất hàng → cho sàn trả MỘT file cho nhiều đơn
            // (Shopee 50 đơn/lượt) thay vì tải từng đơn — nhanh hơn ~10 lần.
            const r = await adapter.fetchLabels(channel, list.map(toFulfillRef), { combined: !wantPickList });
            for (const [id, pdf] of r.pdfs) labelPdfs.set(id, pdf);
            for (const part of r.combined ?? []) {
              if (part.orderIds.length === 0) continue;
              combinedByFirst.set(part.orderIds[0], part.pdf);
              combinedParts.push(part);
              for (const id of part.orderIds) inCombined.add(id);
            }
            for (const f of r.failed) failed.push({ orderCode: f.orderCode, reason: f.reason });
            // Mã vận đơn/kiện khám phá được trong lúc lấy phiếu → lưu lại
            for (const [id, d] of r.discovered) {
              await prisma.order.update({
                where: { id },
                data: {
                  ...(d.trackingCode ? { trackingCode: d.trackingCode } : {}),
                  ...(d.packageId ? { platformPackageId: d.packageId } : {}),
                },
              });
              const o = byId.get(id);
              if (o && d.trackingCode) o.trackingCode = d.trackingCode;
            }
          } catch (err) {
            const reason = err instanceof Error ? err.message : "Không lấy được vận đơn từ sàn";
            for (const o of list) failed.push({ orderCode: o.orderCode, reason });
          }
        })
      );
    }

    // CHÈN BẢNG SẢN PHẨM GỌN (19/11/2026, services/label-overlay): chỉ áp cho vận đơn tải RIÊNG
    // từng đơn của sàn đã có luật và chủ shop đang bật mẫu. Ở đây chỉ LẬP KẾ HOẠCH (dòng hàng +
    // vùng chèn); bảng được vẽ lúc ghép tệp (mergePdfParts) nên `labelPdfs` vẫn là tệp GỐC của
    // sàn — kho vận đơn đã in lưu bản gốc. Lỗi chèn không làm hỏng lượt in.
    const overlayPlans = new Map<string, OverlayPlan>();
    const overlayOrders = orders.filter((o) => labelPdfs.has(o.id) && overlaySupported(o.channel.channelName));
    if (overlayOrders.length > 0) {
      const owner = await prisma.user.findUnique({
        where: { id: req.ownerId! },
        select: { labelTemplates: true },
      });
      const templates = readLabelTemplates(owner?.labelTemplates);
      for (const platform of new Set(overlayOrders.map((o) => o.channel.channelName))) {
        if (!templates[platform]?.enabled) continue;
        const list = overlayOrders.filter((o) => o.channel.channelName === platform);
        const plans = await planOverlay({
          platform,
          template: templates[platform],
          pdfs: new Map(list.map((o) => [o.id, labelPdfs.get(o.id)!])),
          itemsByOrder: new Map<string, OverlayItem[]>(list.map((o) => [o.id, o.items])),
        });
        for (const [id, plan] of plans) overlayPlans.set(id, plan);
      }
    }

    const parts = [];
    for (const o of orders) {
      const label = labelPdfs.get(o.id) ?? combinedByFirst.get(o.id) ?? null;
      const pickList = wantPickList
        ? await buildPickListPdf({
            orderCode: o.orderCode,
            channelLabel: CHANNEL_LABEL[o.channel.channelName] ?? o.channel.channelName,
            shopName: o.channel.shopName,
            trackingCode: o.trackingCode,
            carrierLabel: o.carrier ? CARRIER_LABEL[o.carrier] : o.shippingCarrierName || "Chưa gán",
            isExpress: isExpressShipping(o.shippingCarrierName),
            createdAt: o.createdAt,
            items: o.items.map((i) => ({
              sku: i.channelSku,
              name: i.productName,
              quantity: i.quantity,
              location: i.productId ? (locationText.get(o.id)?.get(i.productId) ?? null) : null,
            })),
          })
        : null;
      if (label || pickList) parts.push({ label, pickList, overlay: overlayPlans.get(o.id) ?? null });
    }
    if (parts.length === 0) {
      res.status(409).json({ error: "Không có phiếu nào để in", failed });
      return;
    }

    const merged = await mergePdfParts(parts);
    // id các đơn KHÔNG có vận đơn sàn trong file — frontend không đánh dấu đã in
    const failedCodes = new Set(failed.map((f) => f.orderCode));
    const summary = {
      orders: orders.length,
      labels: labelPdfs.size + inCombined.size,
      pages: merged.pages,
      broken: merged.broken,
      failed,
      failedIds: orders.filter((o) => failedCodes.has(o.orderCode)).map((o) => o.id),
      // Số vận đơn đã chèn bảng sản phẩm gọn / bật mẫu mà không chèn được (in nguyên phiếu sàn).
      overlay: merged.overlay,
    };
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="hubsell-phieu-${orders.length}-don.pdf"`);
    res.setHeader("X-Hubsell-Labels", Buffer.from(JSON.stringify(summary), "utf8").toString("base64"));
    res.send(merged.pdf);

    // LƯU VẬN ĐƠN ĐÃ IN (06/11/2026, docs/LUU-VAN-DON-DA-IN.md): SAU khi đã trả tệp cho khách, XẾP
    // HÀNG phiếu của các gian bật công tắc để chép vào kho. enqueue không chờ mạng, không ném —
    // tải lên chạy nhỏ giọt ở nền, lỗi chỉ ghi log [label-archive], không đụng tới lượt in.
    const archiveOrders = orders.filter((o) => o.channel.labelArchiveEnabledAt);
    if (archiveOrders.length > 0 && (labelPdfs.size > 0 || combinedParts.length > 0)) {
      try {
        getLabelArchiveSpool()?.enqueue({
          orders: archiveOrders.map((o) => ({
            id: o.id,
            channelId: o.channelId,
            platform: o.channel.channelName,
            labelPrintedAt: o.labelPrintedAt,
          })),
          single: labelPdfs,
          combined: combinedParts,
        });
      } catch (err) {
        console.error("[label-archive] LỖI xếp hàng lưu phiếu:", err);
      }
    }
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/:id/saved-label — IN LẠI vận đơn từ bản đã lưu (06/11/2026,
 * docs/LUU-VAN-DON-DA-IN.md). Sàn không trả phiếu nữa sau khi hãng vận chuyển lấy kiện, nên
 * đơn Đang giao / Đã giao chỉ in lại được từ bản Hubsell đã chép lúc khách in.
 *
 * Trả application/pdf. Header X-Hubsell-Saved-Label (base64 JSON { wholeBatch, count }):
 * wholeBatch = true khi phiếu nằm trong tệp gộp mà không tách được đúng trang → trả CẢ tệp
 * gộp `count` đơn để giao diện nói rõ. Không có link công khai: tệp chỉ đi ra qua đây, sau khi
 * đã kiểm đúng chủ gian + quyền nhân viên theo gian (channelScope) và công tắc của gian đang bật.
 */
router.get("/:id/saved-label", async (req: AuthRequest, res, next) => {
  try {
    const store = getLabelStore();
    if (!store) {
      res.status(404).json({ error: "Hệ thống chưa bật lưu vận đơn đã in" });
      return;
    }
    const order = await prisma.order.findFirst({
      where: { id: req.params.id, channel: channelScope(req) },
      select: {
        id: true,
        channelId: true,
        orderCode: true,
        labelPrintedAt: true,
        channel: { select: { labelArchiveEnabledAt: true, channelName: true } },
        items: {
          select: { productName: true, channelSku: true, quantity: true, variantName: true, externalId: true },
        },
      },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    if (!order.channel.labelArchiveEnabledAt) {
      res.status(403).json({ error: "Gian này chưa bật Lưu vận đơn đã in" });
      return;
    }
    let found;
    try {
      found = await loadSavedLabel(store, order);
    } catch (err) {
      console.error(`[label-archive] LỖI đọc phiếu đơn ${order.id}: ${(err as Error).message}`);
      res.status(502).json({ error: "Kho tệp đang lỗi, chưa lấy được vận đơn đã lưu — thử lại sau ít phút" });
      return;
    }
    if (found.kind === "not-printed") {
      res.status(404).json({ error: "Đơn này chưa in vận đơn qua Hubsell nên không có bản lưu" });
      return;
    }
    if (found.kind === "expired") {
      res
        .status(410)
        .json({ error: `Vận đơn của đơn này đã in quá ${LABEL_ARCHIVE_DAYS} ngày nên hệ thống đã xóa bản lưu` });
      return;
    }
    if (found.kind === "missing") {
      res.status(404).json({
        error:
          "Không có bản lưu vận đơn của đơn này — phiếu được in trước khi gian bật Lưu vận đơn, hoặc lần in đó lưu bị lỗi",
      });
      return;
    }
    console.log(
      `[label-archive] in lại đơn ${order.id} gian ${order.channelId}: ${(found.pdf.length / 1024).toFixed(1)} KB` +
        (found.wholeBatch ? ` — trả CẢ tệp gộp ${found.count} đơn (số trang khác số đơn)` : "")
    );
    // Kho lưu bản GỐC của sàn → in lại cũng chèn bảng sản phẩm gọn theo mẫu ĐANG bật, để tờ
    // in lại giống tờ in lần đầu. Tệp gộp cả lượt (không tách được trang) thì để nguyên.
    let pdfOut = found.pdf;
    if (!found.wholeBatch && overlaySupported(order.channel.channelName)) {
      const owner = await prisma.user.findUnique({
        where: { id: req.ownerId! },
        select: { labelTemplates: true },
      });
      const done = await overlayLabels({
        platform: order.channel.channelName,
        template: readLabelTemplates(owner?.labelTemplates)[order.channel.channelName],
        pdfs: new Map([[order.id, found.pdf]]),
        itemsByOrder: new Map<string, OverlayItem[]>([[order.id, order.items]]),
      });
      pdfOut = done.pdfs.get(order.id) ?? found.pdf;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="hubsell-van-don-${order.orderCode}.pdf"`);
    res.setHeader(
      "X-Hubsell-Saved-Label",
      Buffer.from(JSON.stringify({ wholeBatch: found.wholeBatch, count: found.count }), "utf8").toString("base64")
    );
    res.send(pdfOut);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/bulk/mark-printed — đánh dấu đã in phiếu.
 * Body: { orderIds: string[] }
 *
 * Gọi SAU khi hộp thoại in đã mở thành công (xem chú thích ở /bulk/labels).
 * Chỉ ghi cho đơn chưa từng in: in lại lần hai vẫn được nhưng GIỮ NGUYÊN mốc
 * lần đầu, vì cái shop cần biết là "phiếu này đã ra giấy từ lúc nào", không
 * phải lần in gần nhất.
 */
router.post("/bulk/mark-printed", async (req: AuthRequest, res, next) => {
  try {
    const { orderIds } = req.body ?? {};
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      res.status(400).json({ error: "Chưa chọn đơn hàng nào" });
      return;
    }
    if (orderIds.length > BULK_MAX) {
      res.status(400).json({ error: `Tối đa ${BULK_MAX} đơn mỗi lần` });
      return;
    }

    const result = await prisma.order.updateMany({
      where: {
        id: { in: orderIds },
        labelPrintedAt: null, // chỉ đơn chưa từng in
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
      },
      data: { labelPrintedAt: new Date() },
    });

    res.json({ markedPrinted: result.count });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/lookup?code=... — tra một đơn theo mã quét được.
 *
 * Máy quét bắn ra chuỗi gì thì tra chuỗi đó: tem vận đơn Shopee/TikTok in cả
 * mã vận đơn lẫn mã đơn, và mã QR thường chứa thêm ký tự thừa. Nên thử lần
 * lượt: khớp chính xác mã vận đơn (CẢ HAI CHIỀU — kiện hoàn Shopee mang mã
 * riêng ở returnTrackingCode) → mã đơn → cuối cùng mới khớp lỏng (chứa).
 * Khớp lỏng để cuối vì nó dễ ra nhiều kết quả; ra nhiều thì báo rõ chứ không
 * đoán bừa lấy đơn đầu tiên — quét nhầm đơn là cộng kho nhầm sản phẩm.
 *
 * TỰ CHỮA LÀNH: tra trượt mà user có gian sàn thật → đồng bộ nhanh (đơn trục
 * update 2 ngày + yêu cầu hoàn Shopee) rồi tra lại MỘT lần. Nhân viên kho quét
 * kiện vừa về là ra đơn ngay cả khi worker nền chưa tới nhịp — không ai phải
 * biết nút "Đồng bộ" ở đâu. Cooldown theo user chống đốt quota khi quét liên
 * tiếp nhiều mã lạ (mã hỏng, tem đơn vị khác).
 */
const LOOKUP_SYNC_COOLDOWN_MS = 90 * 1000;
/** ownerId → lần đồng bộ cứu quét gần nhất (in-memory, mất khi restart là vô hại). */
const lastLookupSyncAt = new Map<string, number>();

router.get("/lookup", async (req: AuthRequest, res, next) => {
  try {
    const raw = typeof req.query.code === "string" ? req.query.code.trim() : "";
    if (!raw) {
      res.status(400).json({ error: "Chưa có mã để tra cứu" });
      return;
    }
    // Máy quét hay kèm khoảng trắng/xuống dòng ở cuối; mã QR có thể là URL
    const code = raw.replace(/\s+/g, "");

    const scope: Prisma.OrderWhereInput = {
      channel: { userId: req.ownerId! },
      ...(req.allowedChannelIds
        ? { channelId: { in: req.allowedChannelIds } }
        : {}),
    };
    const include = {
      channel: { select: { channelName: true, shopName: true } },
      items: {
        select: {
          id: true,
          productName: true,
          channelSku: true,
          externalId: true,
          variantName: true,
          quantity: true,
          price: true,
          imageUrl: true,
          productId: true,
          product: { select: { imageUrl: true } },
        },
      },
    };

    /** Một lượt tra trọn vẹn: khớp chính xác → khớp lỏng. Phần đọc database ở services/order-lookup.ts. */
    const findByCode = async () => {
      const channelIds = await lookupChannelIds(req.ownerId!, req.allowedChannelIds ?? null);
      if (channelIds.length === 0) return { order: null, ambiguous: null };
      const inScope = { channelId: { in: channelIds } };

      // 1) Khớp chính xác — mã vận đơn chiều đi → mã đơn → mã vận đơn chiều hoàn
      for (const where of exactLookupWheres(code)) {
        const exact = await prisma.order.findFirst({ where: { ...inScope, ...where }, include });
        if (exact) return { order: exact, ambiguous: null };
      }

      // 2) Khớp lỏng — dành cho mã quét thiếu tiền tố / hậu tố của sàn
      if (code.length < 6) return { order: null, ambiguous: null };
      const ids = await looseLookupIds(channelIds, code);
      if (ids.length === 0) return { order: null, ambiguous: null };
      const loose = await prisma.order.findMany({ where: { id: { in: ids } }, include });
      if (loose.length > 1) return { order: null, ambiguous: loose };
      return { order: loose[0] ?? null, ambiguous: null };
    };

    let { order, ambiguous } = await findByCode();
    let resynced = false;
    // ?fast=1 (app mobile, chế độ Quét nhiều 12/11/2026): CHỈ đọc DB, không hỏi sàn lần nào.
    // Quét liên tục cả xấp kiện mà tem nào cũng có mã phân tuyến (không ra đơn) — để nguyên
    // thì mỗi mã lạ kích một lượt đồng bộ mọi gian, vừa chậm vừa tốn call sàn.
    const fast = req.query.fast === "1";

    // LÁT C (29/10/2026, docs/DON-HOAN-VA-SAO-KE.md mục 8): đơn thấy nhưng trục hoàn
    // còn NONE mà kiện ĐÃ RỜI SHOP (đang giao / đã giao) → hỏi sàn đúng đơn này một
    // lần (chi tiết đơn + yêu cầu hoàn, nghỉ 5' mỗi đơn) rồi tra lại, thay vì trả
    // "Không hoàn" trong khi webhook còn nằm hàng đợi / lượt quét chưa tới nhịp.
    // Chỉ cho lượt quét đơn hoàn (không phải ?detail=1 xem chi tiết).
    let askedPlatform = false;
    if (order && !ambiguous && !fast && req.query.detail !== "1" && needsReturnRefresh(order)) {
      const channel = await prisma.channel.findUnique({ where: { id: order.channelId } });
      if (channel) {
        const r = await refreshReturnStateForOrder(channel, order);
        if (r.asked) {
          askedPlatform = true;
          ({ order, ambiguous } = await findByCode());
        }
      }
    }

    // 3) TỰ CHỮA LÀNH — tra trượt thì hỏi thẳng sàn rồi tra lại một lần.
    if (!order && !ambiguous && !fast) {
      const now = Date.now();
      const last = lastLookupSyncAt.get(req.ownerId!) ?? 0;
      if (now - last > LOOKUP_SYNC_COOLDOWN_MS) {
        const realChannels = await prisma.channel.findMany({
          where: {
            userId: req.ownerId!,
            ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
            channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
            status: "ACTIVE",
            refreshToken: { not: null },
            hibernatedAt: null, // gian ngủ đông (hết gói quá ân hạn) không hỏi sàn
          },
        });
        if (realChannels.length > 0) {
          lastLookupSyncAt.set(req.ownerId!, now);
          resynced = true;
          for (const channel of realChannels) {
            try {
              if (channel.channelName === ChannelName.SHOPEE) {
                if (!isShopeeConfigured()) continue;
                await syncShopeeOrders(channel, {
                  daysBack: 2,
                  timeRangeField: "update_time",
                });
                await syncShopeeReturns(channel, { daysBack: 7 });
              } else if (channel.channelName === ChannelName.TIKTOK) {
                if (!isTikTokConfigured()) continue;
                await syncTiktokOrders(channel, { daysBack: 2, byUpdateTime: true });
              } else {
                if (!isLazadaConfigured()) continue;
                await syncLazadaOrders(channel, { daysBack: 2, byUpdateTime: true });
              }
            } catch (err) {
              // Một gian lỗi không chặn gian khác — mục tiêu là cứu lượt quét.
              console.warn(
                `[Lookup] Đồng bộ cứu quét lỗi gian "${channel.shopName}":`,
                (err as Error).message
              );
            }
          }
          ({ order, ambiguous } = await findByCode());
        }
      }
    }

    if (ambiguous) {
      res.status(409).json({
        error: `Mã "${raw}" khớp với ${ambiguous.length} đơn — quét lại hoặc nhập chính xác mã vận đơn`,
        candidates: ambiguous.map((o) => ({
          orderCode: o.orderCode,
          trackingCode: o.trackingCode,
        })),
      });
      return;
    }

    if (!order) {
      res.status(404).json({
        error: resynced
          ? `Không tìm thấy đơn nào có mã "${raw}" — đã hỏi lại sàn vẫn không có. Kiểm tra tem có đúng kiện của shop không.`
          : `Không tìm thấy đơn nào có mã "${raw}"`,
      });
      return;
    }

    // ?detail=1 (app mobile, nút QR "Chi tiết đơn hàng" — anh Trung 04/10): kèm
    // khối THÔNG TIN THANH TOÁN theo số của sàn (phí, thuế, tiền sàn trả về).
    // Cố ý KHÔNG có giá vốn / lợi nhuận — màn quét ai cầm máy cũng xem được.
    // Lượt quét đơn hoàn của kho không xin nên không tốn thêm câu truy vấn.
    let payment: ReturnType<typeof orderPaymentDetail> | null = null;
    if (req.query.detail === "1") {
      const full = await prisma.order.findFirst({
        where: { id: order.id, ...scope },
        include: ORDER_PAYMENT_INCLUDE,
      });
      if (full) payment = orderPaymentDetail(full);
    }

    res.json({
      order: (await attachItemImages([order]))[0],
      ...(payment ? { payment } : {}),
      ...(askedPlatform ? { askedPlatform: true } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/** Đơn đã đổi trạng thái hoàn giữa lúc đọc và lúc ghi — lùi giao dịch của riêng đơn đó, tính là "bỏ qua". */
class StaleReturnStateError extends Error {}

/**
 * POST /api/orders/returns/bulk-inbound — NHẬP KHO CÁC ĐƠN ĐANG TÍCH.
 * Body: { ids: string[] } — các đơn tích trên một trang, tối đa 100 (13/11/2026;
 * chế độ "mọi đơn đã nhận" không cần ids đã gỡ cùng nút "Nhập kho tất cả").
 *
 * Đơn Đã nhận hoặc Chờ hàng về (xử lý tắt như route lẻ) → cộng ngược tồn kho
 * rồi chuyển RECEIVED_INTACT. Không ghi shippingStatus (hủy theo API sàn).
 *
 * Mỗi đơn chạy trong MỘT transaction riêng: một đơn lỗi không kéo sập cả lô,
 * các đơn đã nhập xong giữ nguyên kết quả. Chốt chặn stockRestoredAt vẫn áp
 * dụng từng đơn — đơn đã cộng kho lúc hủy chỉ đổi trạng thái, không cộng thêm.
 *
 * `from: "DAMAGED"` (03/12/2026, app mobile Kho › Đơn hoàn) = NHẬP KHO LẠI đơn đang
 * "Hàng hỏng · chờ khiếu nại": hàng hóa ra dùng được → cộng tồn như trên, gỡ mốc báo hỏng
 * (đơn rời dòng Thất thu hàng mất/hỏng — sổ cái tự tính lại nhờ trigger đổi returnStatus),
 * nối một dòng vào ghi chú. Phải nói rõ `from`: lượt thường không bao giờ đụng đơn đã báo hỏng.
 */
router.post("/returns/bulk-inbound", async (req: AuthRequest, res, next) => {
  try {
    const ids = parseBulkIds(req.body?.ids);
    if (!ids) {
      res.status(400).json({
        error: `Cần danh sách đơn đang tích (1–${RETURN_BULK_MAX} đơn)`,
      });
      return;
    }
    const from = parseBulkInboundFrom(req.body?.from);
    if (!from) {
      res.status(400).json({ error: "from chỉ nhận DAMAGED (nhập kho lại đơn đang báo hỏng) hoặc bỏ trống" });
      return;
    }
    const fromStatuses = bulkInboundStatuses(from);
    const orders = await prisma.order.findMany({
      where: {
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
        id: { in: ids },
        returnStatus: { in: fromStatuses },
      },
      select: { id: true, orderCode: true, stockRestoredAt: true, returnedAt: true, returnNote: true },
      orderBy: { returnedAt: "asc" },
    });

    const results: {
      orderCode: string;
      restored: {
        productId: string;
        productName: string;
        restoredQuantity: number;
        newQuantity: number;
      }[];
    }[] = [];
    const failed: { orderCode: string; error: string }[] = [];
    // Mỗi đơn một giao dịch → mỗi đơn một phiếu "tồn chờ đẩy" lập trong giao dịch
    // của nó (giai đoạn 2 bước 4), chốt cả loạt sau vòng lặp.
    const stockTickets: StockPushTicket[] = [];
    // Đơn đổi trạng thái giữa lúc đọc danh sách và lúc khóa dòng (người khác vừa xử lý) → bỏ qua, không lỗi.
    let staleSkipped = 0;

    for (const order of orders) {
      try {
        const restored = await prisma.$transaction(async (tx) => {
          // Khóa dòng đơn + đọc mốc stockRestoredAt DƯỚI khóa (kho chuẩn quốc tế lát 2): đơn đã
          // cộng sổ từ lúc hủy thì chỉ đổi trạng thái; hàm tự ghi mốc khi có cộng.
          const { lines } = await restoreReturnedStockTx(
            tx,
            order.id,
            from === "DAMAGED"
              ? `Nhập kho lại hàng hoàn từng báo hỏng — đơn ${order.orderCode}`
              : `Nhập kho hàng hoàn (hàng loạt) — đơn ${order.orderCode}`,
            req.userId ?? null
          );
          // Điều kiện trạng thái lặp lại ở câu ghi, DƯỚI khóa dòng đơn: đơn vừa bị xử lý ở nơi khác
          // (chốt khiếu nại, báo hỏng, nhập kho trùng) thì cả giao dịch lùi lại — không cộng tồn, không đè.
          const written = await tx.order.updateMany({
            where: { id: order.id, returnStatus: { in: fromStatuses } },
            data: {
              returnStatus: ReturnStatus.RECEIVED_INTACT,
              // Đơn đi tắt từ Chờ hàng về chưa có mốc "đã cầm hàng" → ghi tại đây.
              returnedAt: order.returnedAt ?? new Date(),
              ...(from === "DAMAGED"
                ? {
                    // Gỡ mốc ghi nhận Thất thu (lib/damaged-loss.ts) + để lại dấu vết trong ghi chú.
                    returnDamagedAt: null,
                    returnNote: appendReturnNote(order.returnNote, REINBOUND_NOTE),
                  }
                : {}),
            },
          });
          if (written.count === 0) throw new StaleReturnStateError();
          // Hàng hoàn vừa nhập lại kho → dòng chờ đẩy tồn khả dụng mới lên các sàn đã liên kết.
          const ticket = await stageStockPush(
            tx,
            lines.map((l) => l.productId),
            { source: "nhập kho hàng hoàn (hàng loạt)" }
          );
          return { lines, ticket };
        });
        stockTickets.push(restored.ticket);
        results.push({ orderCode: order.orderCode, restored: restored.lines });
      } catch (err) {
        if (err instanceof StaleReturnStateError) {
          staleSkipped++;
          continue;
        }
        failed.push({
          orderCode: order.orderCode,
          error: err instanceof Error ? err.message : "Lỗi không xác định",
        });
      }
    }

    // Hàng hoàn vừa nhập lại kho → chốt các phiếu đẩy tồn một lượt.
    await finishStockPushes(stockTickets);

    res.json({
      processed: results.length,
      restockedUnits: results.reduce(
        (sum, r) => sum + r.restored.reduce((s, l) => s + l.restoredQuantity, 0),
        0
      ),
      orders: results,
      failed,
      // Đơn được tích nhưng không ở trạng thái nhập kho được (đã xử lý, ngoài phạm vi).
      skipped: ids.length - orders.length + staleSkipped,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/returns/bulk-damaged — BÁO HỎNG / MẤT các đơn đang tích (13/11/2026).
 * Body: { ids: string[], reason?: string, note?: string } — tối đa 100 đơn.
 *
 * Đơn Chờ hàng về / Đã nhận → Hàng hỏng · chờ khiếu nại. KHÔNG cộng tồn kho.
 * Giá vốn phần hàng này thành "Thất thu hàng mất/hỏng" ở báo cáo (sổ cái tự
 * tính lại nhờ trigger đổi returnStatus). Lý do + ghi chú nối vào returnNote.
 * Không ghi shippingStatus (hủy theo API sàn — xem bulk-receive ở routes/warehouse.ts).
 */
router.post("/returns/bulk-damaged", async (req: AuthRequest, res, next) => {
  try {
    const ids = parseBulkIds(req.body?.ids);
    if (!ids) {
      res.status(400).json({
        error: `Cần danh sách đơn đang tích (1–${RETURN_BULK_MAX} đơn)`,
      });
      return;
    }
    const { reason, note } = req.body ?? {};
    if (
      (reason !== undefined && typeof reason !== "string") ||
      (note !== undefined && typeof note !== "string")
    ) {
      res.status(400).json({ error: "Lý do và ghi chú phải là chuỗi" });
      return;
    }
    const orders = await prisma.order.findMany({
      where: {
        id: { in: ids },
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds ? { channelId: { in: req.allowedChannelIds } } : {}),
        returnStatus: { in: BULK_PROCESS_FROM },
      },
      select: { id: true, returnNote: true, returnedAt: true },
    });
    const now = new Date();
    // Mỗi đơn một câu (ghi chú nối riêng từng đơn) trong MỘT giao dịch; điều kiện
    // trạng thái lặp lại ở câu ghi để lượt bấm trùng không đè đơn vừa xử lý.
    const written = await prisma.$transaction(
      orders.map((o) =>
        prisma.order.updateMany({
          where: { id: o.id, returnStatus: { in: BULK_PROCESS_FROM } },
          data: {
            returnStatus: ReturnStatus.DAMAGED,
            returnNote: appendReturnNote(o.returnNote, reason, note),
            returnedAt: o.returnedAt ?? now,
            // Mốc ghi nhận dòng Thất thu hàng mất/hỏng (lib/damaged-loss.ts).
            returnDamagedAt: now,
          },
        })
      )
    );
    const processed = written.reduce((n, w) => n + w.count, 0);
    res.json({ processed, skipped: ids.length - processed });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/:id/return — CÔNG ĐOẠN 2 xử lý lẻ: chốt số phận kiện hàng
 * hoàn kho đang cầm trên tay.
 * Body: { condition: "INTACT" | "DAMAGED", note?: string }
 *
 * INTACT  → NHẬP KHO: cộng NGƯỢC tồn kho cho từng SKU, ghi InventoryLog.
 * DAMAGED → KHÔNG cộng kho, gắn cờ chờ khiếu nại sàn/đơn vị vận chuyển.
 *
 * Gọi được từ AWAITING (xử lý tắt, bỏ qua bước quét nhận) lẫn RECEIVED (luồng
 * chuẩn 2 công đoạn). Cộng kho chỉ xảy ra ĐÚNG MỘT LẦN nhờ mốc stockRestoredAt:
 * đơn hủy trước khi giao đã được cộng kho ngay lúc hủy, nếu nhân viên còn quét
 * nhận hoàn nữa thì chỉ đổi trạng thái chứ không cộng thêm.
 */
router.post("/:id/return", async (req: AuthRequest, res, next) => {
  try {
    const { condition, note } = req.body ?? {};
    if (condition !== "INTACT" && condition !== "DAMAGED") {
      res.status(400).json({
        error: "condition phải là INTACT (nguyên vẹn) hoặc DAMAGED (hư hỏng/mất)",
      });
      return;
    }
    if (note !== undefined && typeof note !== "string") {
      res.status(400).json({ error: "Ghi chú phải là chuỗi" });
      return;
    }

    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
      },
      select: {
        id: true,
        orderCode: true,
        shippingStatus: true,
        returnStatus: true,
        returnNote: true,
        returnedAt: true,
        stockRestoredAt: true,
        channel: { select: { isPos: true } },
      },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    // Hóa đơn bán tại quầy không đi qua luồng hàng hoàn của sàn (không có kiện nào quay về).
    if (order.channel.isPos) {
      res.status(409).json(POS_ORDER_LOCKED);
      return;
    }
    // Chỉ xử lý được đơn đang chờ về tay hoặc đã quét nhận. Các trạng thái sau
    // đó (đã nhập kho / đang khiếu nại / đã chốt) đều là đã xử lý xong.
    if (
      order.returnStatus !== ReturnStatus.AWAITING &&
      order.returnStatus !== ReturnStatus.RECEIVED &&
      order.returnStatus !== ReturnStatus.NONE
    ) {
      res.status(409).json({
        error: `Đơn ${order.orderCode} đã được xử lý hoàn trước đó rồi`,
      });
      return;
    }

    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const result = await prisma.$transaction(async (tx) => {
      // Chỉ cộng kho khi hàng nguyên vẹn VÀ đơn này chưa từng được cộng. Mốc stockRestoredAt đọc
      // DƯỚI khóa dòng đơn trong hàm (kho chuẩn quốc tế lát 2) — không tin số đọc ngoài giao dịch.
      const back =
        condition === "INTACT"
          ? await restoreReturnedStockTx(
              tx,
              order.id,
              `Nhận hàng hoàn nguyên vẹn — đơn ${order.orderCode}`,
              req.userId ?? null
            )
          : { lines: [], alreadyRestored: false };
      const restored = back.lines;
      const shouldRestore = condition === "INTACT" && !back.alreadyRestored;

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          returnStatus:
            condition === "INTACT"
              ? ReturnStatus.RECEIVED_INTACT
              : ReturnStatus.DAMAGED,
          // Ghi chú mới nối vào ghi chú cũ (nếu có từ lúc quét nhận) — đè mất
          // là mất căn cứ đối soát
          returnNote:
            typeof note === "string" && note.trim()
              ? [order.returnNote, note.trim()].filter(Boolean).join(" · ")
              : order.returnNote,
          // Mốc "đã cầm hàng trên tay" ghi ở lần quét nhận; xử lý tắt từ
          // AWAITING thì ghi tại đây
          returnedAt: order.returnedAt ?? new Date(),
          // Báo hỏng: mốc ghi nhận dòng Thất thu hàng mất/hỏng (lib/damaged-loss.ts).
          ...(condition === "DAMAGED" ? { returnDamagedAt: new Date() } : {}),
          // Đơn hoàn về thì coi như đã kết thúc vòng đời giao hàng
          shippingStatus: ShippingStatus.CANCELLED,
        },
        include: { channel: { select: { channelName: true, shopName: true } } },
      });

      // Hàng hoàn nguyên vẹn vừa cộng kho → dòng chờ đẩy tồn mới lên các sàn đã liên kết.
      stockTicket = await stageStockPush(
        tx,
        restored.map((l) => l.productId),
        { source: `nhận hàng hoàn — đơn ${order.orderCode}` }
      );
      return { order: updatedOrder, restored, shouldRestore, alreadyRestored: back.alreadyRestored };
    });

    await finishStockPush(stockTicket);

    // LƯU Ý (25/08): KHÔNG cắm hook hóa đơn điều chỉnh vào đây — anh Trung chốt
    // luồng thuế THUẦN THEO API SÀN, kho vật lý chỉ kiểm soát nội bộ (xem
    // adjust-order.ts, hook nằm ở returns-sync của từng sàn).
    res.json({
      order: result.order,
      restored: result.restored,
      // Nói rõ vì sao không cộng kho, để giao diện hiển thị đúng lý do
      stockSkippedReason:
        condition === "DAMAGED"
          ? "Hàng hư hỏng/mất — không cộng lại tồn kho, đã gắn cờ chờ khiếu nại"
          : result.alreadyRestored
            ? "Đơn này đã được cộng lại tồn kho từ trước (lúc hủy đơn) — không cộng thêm lần nữa"
            : null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
