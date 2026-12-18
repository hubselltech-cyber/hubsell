// ============================================================
// ĐƯỜNG IN VẬN ĐƠN — một cửa cho route in cả lượt và in lại từ kho
// (tách khỏi routes/orders.ts 09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10)
//
// Route chỉ đọc tham số + trả tệp; mọi việc dựng tệp in nằm ở đây:
//   buildPrintFile     → POST /api/orders/bulk/labels: vận đơn sàn (+ phiếu xuất hàng) → MỘT PDF
//   applySavedLabelTemplate → GET /api/orders/:id/saved-label: tờ in lại giống tờ in lần đầu
//
// Chú thích trên vận đơn (mẫu của gian → bộ khối mới / bộ chèn cũ / in nguyên): annotate.ts.
//
// CỐ Ý không đánh dấu đã in và không tự chép vào kho vận đơn: route gọi `archive()` SAU khi
// đã trả tệp cho khách.
// ============================================================

import { ChannelName, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { buildPickListPdf, mergePdfParts } from "../fulfillment";
import { pickLocationTextForOrders } from "../fulfillment/pick-location";
import { getLabelArchiveSpool } from "../label-archive";
import { overlayLabels } from "../label-overlay";
import { CARRIER_LABEL, isExpressShipping } from "../shipping";
import {
  ordersNeedingItemSku,
  ordersNeedingLocation,
  planAnnotations,
  routeOrders,
  type AnnotatePlans,
  type AnnotateRoutes,
  type AnnotateStats,
} from "./annotate";
import { collectLabels, type PrintFailure } from "./collect";
import { itemSkuForOrders } from "./item-sku";
import { refreshNotesForPrint } from "./refresh-notes";
import { loadOwnerTemplateSet } from "./template-store";
import type { OwnerTemplateSet } from "./template/resolve";

export type { PrintFailure } from "./collect";

const CHANNEL_LABEL: Record<ChannelName, string> = {
  SHOPEE: "Shopee",
  LAZADA: "Lazada",
  TIKTOK: "TikTok",
  OFFLINE: "Cửa hàng",
};

const PRINT_ORDER_INCLUDE = {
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
} satisfies Prisma.OrderInclude;

type PrintOrder = Prisma.OrderGetPayload<{ include: typeof PRINT_ORDER_INCLUDE }>;

export interface PrintSummary {
  orders: number;
  labels: number;
  pages: number;
  broken: number;
  failed: PrintFailure[];
  /** Id các đơn KHÔNG có vận đơn sàn trong tệp — giao diện không đánh dấu đã in. */
  failedIds: string[];
  /**
   * Số vận đơn đã chèn chú thích / bật mẫu mà không chèn được (in nguyên phiếu sàn) — TỔNG của
   * cả bộ khối mới lẫn bộ chèn cũ; giao diện hiện tại đọc số này.
   */
  overlay: { applied: number; missed: number };
  /** Riêng bộ khối mới: thêm số tờ kèm, số đơn ghi chú bị cắt, số đơn của sàn chưa có khuôn tem. */
  annotate: AnnotateStats;
}

export type PrintFileResult =
  | { kind: "not-found" }
  | { kind: "nothing"; failed: PrintFailure[] }
  | {
      kind: "ok";
      pdf: Buffer;
      orderCount: number;
      summary: PrintSummary;
      /**
       * LƯU VẬN ĐƠN ĐÃ IN (docs/LUU-VAN-DON-DA-IN.md): xếp hàng phiếu của các gian bật công tắc
       * để chép vào kho. Gọi SAU khi đã trả tệp cho khách; không chờ mạng, không ném.
       */
      archive: () => void;
    };

/**
 * Dựng MỘT tệp PDF cho lượt in: với từng đơn theo thứ tự chọn, trang vận đơn CHÍNH CHỦ của sàn
 * rồi tới phiếu xuất hàng Hubsell (khổ A6 cả hai). Đơn nào sàn chưa cấp vận đơn thì vẫn có
 * phiếu xuất hàng; danh sách lỗi nằm trong `summary.failed`.
 */
export async function buildPrintFile(input: {
  ownerId: string;
  /** Phạm vi gian người gọi được thấy (chủ shop / nhân viên theo gian). */
  channelWhere: Prisma.ChannelWhereInput;
  orderIds: string[];
  labels: boolean;
  pickList: boolean;
}): Promise<PrintFileResult> {
  const { ownerId, orderIds, labels: wantLabels, pickList: wantPickList } = input;
  const rows = await prisma.order.findMany({
    where: { id: { in: orderIds }, channel: input.channelWhere },
    include: PRINT_ORDER_INCLUDE,
  });
  if (rows.length === 0) return { kind: "not-found" };

  // Giữ đúng thứ tự seller chọn trên bảng
  const byId = new Map(rows.map((r) => [r.id, r]));
  const orders = orderIds.map((id) => byId.get(id)).filter((r): r is PrintOrder => Boolean(r));

  // Chú thích trên vận đơn chỉ vẽ được lên vận đơn tải RIÊNG từng đơn (tệp gộp của sàn không tách được trang) →
  // chia đường TRƯỚC khi lấy tem: đơn nào sẽ được chèn (mẫu tùy chỉnh đang bật, hoặc đơn có ghi chú của mẫu
  // chỉ-in-ghi-chú) thì báo adapter tải riêng; đơn còn lại vẫn đi tệp gộp. Trước 10/12/2026 bước này chạy SAU khi
  // lấy tem nên lượt in nhiều đơn Shopee không kèm phiếu xuất hàng ra tệp gộp, không tờ nào được chèn.
  const templates = wantLabels ? await loadTemplatesForPrint(ownerId) : null;
  // Ghi chú người bán gõ sau khi đơn về không tự đồng bộ → hỏi lại sàn ngay trước khi chia đường (1 lệnh / 50 đơn).
  if (templates) await refreshNotesForPrint(templates, orders);
  const planned = templates ? routeOrders(templates, orders) : EMPTY_ROUTES;

  // Không in kèm phiếu xuất hàng → cho sàn trả MỘT tệp cho nhiều đơn.
  const { single, combinedByFirst, inCombined, combinedParts, failed } = await collectLabels(
    wantLabels ? orders : [],
    { combined: !wantPickList, singleIds: new Set(planned.blocks.map((b) => b.order.id)) }
  );

  const routes = templates ? routeOrders(templates, orders.filter((o) => single.has(o.id))) : EMPTY_ROUTES;

  // Vị trí lấy hàng: cho phiếu nhặt (mọi đơn) hoặc cho cột vị trí của bảng trên vận đơn (đơn
  // bật cột đó). Một câu cho cả lượt; shop không dùng vị trí thì ra map rỗng.
  const locationOrders = wantPickList ? orders : ordersNeedingLocation(routes);
  const locationText =
    locationOrders.length > 0
      ? await pickLocationTextForOrders(
          ownerId,
          locationOrders.map((r) => ({
            id: r.id,
            productIds: r.items.map((i) => i.productId).filter((x): x is string => Boolean(x)),
          }))
        )
      : new Map<string, Map<string, string>>();
  const plans = await safePlans(routes, single, locationText, await itemSkuForRoutes(routes, orders));

  const parts = [];
  for (const o of orders) {
    const label = single.get(o.id) ?? combinedByFirst.get(o.id) ?? null;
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
    if (label || pickList) {
      parts.push({
        label,
        pickList,
        overlay: plans.overlay.get(o.id) ?? null,
        annotate: plans.annotate.get(o.id) ?? null,
      });
    }
  }
  if (parts.length === 0) return { kind: "nothing", failed };

  const merged = await mergePdfParts(parts);
  const failedCodes = new Set(failed.map((f) => f.orderCode));
  const summary: PrintSummary = {
    orders: orders.length,
    labels: single.size + inCombined.size,
    pages: merged.pages,
    broken: merged.broken,
    failed,
    failedIds: orders.filter((o) => failedCodes.has(o.orderCode)).map((o) => o.id),
    overlay: merged.overlay,
    annotate: plans.stats,
  };

  const archive = () => {
    const archiveOrders = orders.filter((o) => o.channel.labelArchiveEnabledAt);
    if (archiveOrders.length === 0 || (single.size === 0 && combinedParts.length === 0)) return;
    try {
      getLabelArchiveSpool()?.enqueue({
        orders: archiveOrders.map((o) => ({
          id: o.id,
          channelId: o.channelId,
          platform: o.channel.channelName,
          labelPrintedAt: o.labelPrintedAt,
        })),
        single,
        combined: combinedParts,
      });
    } catch (err) {
      console.error("[label-archive] LỖI xếp hàng lưu phiếu:", err);
    }
  };

  return { kind: "ok", pdf: merged.pdf, orderCount: orders.length, summary, archive };
}

/**
 * Kho lưu bản GỐC của sàn → in lại cũng áp mẫu ĐANG bật của gian, để tờ in lại giống tờ in lần
 * đầu. Không áp được / lỗi → trả nguyên tệp đã lưu.
 */
export async function applySavedLabelTemplate(input: {
  ownerId: string;
  orderId: string;
  pdf: Buffer;
}): Promise<Buffer> {
  try {
    const order = await prisma.order.findFirst({
      where: { id: input.orderId, channel: { userId: input.ownerId } },
      include: PRINT_ORDER_INCLUDE,
    });
    if (!order) return input.pdf;
    const routes = await routeForPrint(input.ownerId, [order]);
    const legacy = routes.legacy[0];
    if (legacy) {
      const done = await overlayLabels({
        platform: legacy.platform,
        template: legacy.template,
        pdfs: new Map([[order.id, input.pdf]]),
        itemsByOrder: new Map([[order.id, order.items]]),
      });
      return done.pdfs.get(order.id) ?? input.pdf;
    }
    if (routes.blocks.length === 0) return input.pdf;
    const needLocation = ordersNeedingLocation(routes).length > 0;
    const locationText = needLocation
      ? await pickLocationTextForOrders(input.ownerId, [
          { id: order.id, productIds: order.items.map((i) => i.productId).filter((x): x is string => Boolean(x)) },
        ])
      : new Map<string, Map<string, string>>();
    const plans = await planAnnotations({
      routes,
      single: new Map([[order.id, input.pdf]]),
      locationText,
      itemSku: await itemSkuForRoutes(routes, [order]),
    });
    const merged = await mergePdfParts([{ label: input.pdf, annotate: plans.annotate.get(order.id) ?? null }]);
    return plans.stats.applied > 0 ? merged.pdf : input.pdf;
  } catch (err) {
    console.error(`[label-print] LỖI áp mẫu cho tờ in lại đơn ${input.orderId} — trả nguyên tệp đã lưu:`, err);
    return input.pdf;
  }
}

const EMPTY_ROUTES: AnnotateRoutes = { blocks: [], legacy: [], notReady: 0 };

/** Đọc mẫu của shop (hai câu cho cả lượt). Lỗi đọc mẫu → null, in nguyên phiếu sàn. */
async function loadTemplatesForPrint(ownerId: string): Promise<OwnerTemplateSet | null> {
  try {
    return await loadOwnerTemplateSet(ownerId);
  } catch (err) {
    console.error(`[label-print] LỖI đọc mẫu chú thích của shop ${ownerId} — in nguyên phiếu sàn:`, err);
    return null;
  }
}

/** Đọc mẫu của shop rồi chia đường cho từng đơn (in lại một tờ từ kho vận đơn đã in). */
async function routeForPrint(ownerId: string, orders: PrintOrder[]): Promise<AnnotateRoutes> {
  if (orders.length === 0) return EMPTY_ROUTES;
  const templates = await loadTemplatesForPrint(ownerId);
  return templates ? routeOrders(templates, orders) : EMPTY_ROUTES;
}

/** SKU cấp sản phẩm cho các đơn có mẫu in cột đó — một câu cho cả lượt; không mẫu nào bật thì không đọc gì. */
async function itemSkuForRoutes(routes: AnnotateRoutes, orders: PrintOrder[]): Promise<Map<string, Map<string, string>>> {
  const need = new Set(ordersNeedingItemSku(routes).map((o) => o.id));
  if (need.size === 0) return new Map();
  return itemSkuForOrders(orders.filter((o) => need.has(o.id)));
}

async function safePlans(
  routes: AnnotateRoutes,
  single: Map<string, Buffer>,
  locationText: Map<string, Map<string, string>>,
  itemSku: Map<string, Map<string, string>>
): Promise<AnnotatePlans> {
  try {
    return await planAnnotations({ routes, single, locationText, itemSku });
  } catch (err) {
    console.error("[label-print] LỖI lập kế hoạch chú thích — in nguyên phiếu sàn:", err);
    return {
      annotate: new Map(),
      overlay: new Map(),
      stats: { applied: 0, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: 0 },
    };
  }
}
