// ============================================================
// ĐƯỜNG IN VẬN ĐƠN — một cửa cho route in cả lượt và in lại từ kho
// (tách khỏi routes/orders.ts 09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10)
//
// Route chỉ đọc tham số + trả tệp; mọi việc dựng tệp in nằm ở đây:
//   buildPrintFile     → POST /api/orders/bulk/labels: vận đơn sàn (+ phiếu xuất hàng) → MỘT PDF
//   applySavedLabelTemplate → GET /api/orders/:id/saved-label: tờ in lại giống tờ in lần đầu
//
// CỐ Ý không đánh dấu đã in và không tự chép vào kho vận đơn: route gọi `archive()` SAU khi
// đã trả tệp cho khách.
// ============================================================

import { ChannelName, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { buildPickListPdf, mergePdfParts } from "../fulfillment";
import { pickLocationTextForOrders } from "../fulfillment/pick-location";
import { getLabelArchiveSpool } from "../label-archive";
import {
  overlayLabels,
  overlaySupported,
  planOverlay,
  readLabelTemplates,
  type OverlayItem,
  type OverlayPlan,
} from "../label-overlay";
import { CARRIER_LABEL, isExpressShipping } from "../shipping";
import { collectLabels, type PrintFailure } from "./collect";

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
  /** Số vận đơn đã chèn bảng sản phẩm gọn / bật mẫu mà không chèn được (in nguyên phiếu sàn). */
  overlay: { applied: number; missed: number };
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
 * CHÈN BẢNG SẢN PHẨM GỌN (services/label-overlay): chỉ áp cho vận đơn tải RIÊNG từng đơn của
 * sàn đã có luật và chủ shop đang bật mẫu. Ở đây chỉ LẬP KẾ HOẠCH (dòng hàng + vùng chèn);
 * bảng được vẽ lúc ghép tệp (mergePdfParts) nên vận đơn vẫn là tệp GỐC của sàn — kho vận đơn
 * đã in lưu bản gốc. Lỗi chèn không làm hỏng lượt in.
 */
async function planOverlays(
  ownerId: string,
  orders: PrintOrder[],
  single: Map<string, Buffer>
): Promise<Map<string, OverlayPlan>> {
  const plans = new Map<string, OverlayPlan>();
  const overlayOrders = orders.filter((o) => single.has(o.id) && overlaySupported(o.channel.channelName));
  if (overlayOrders.length === 0) return plans;
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { labelTemplates: true } });
  const templates = readLabelTemplates(owner?.labelTemplates);
  for (const platform of new Set(overlayOrders.map((o) => o.channel.channelName))) {
    if (!templates[platform]?.enabled) continue;
    const list = overlayOrders.filter((o) => o.channel.channelName === platform);
    const made = await planOverlay({
      platform,
      template: templates[platform],
      pdfs: new Map(list.map((o) => [o.id, single.get(o.id)!])),
      itemsByOrder: new Map<string, OverlayItem[]>(list.map((o) => [o.id, o.items])),
    });
    for (const [id, plan] of made) plans.set(id, plan);
  }
  return plans;
}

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

  // Vị trí lấy hàng cho phiếu nhặt (đợt 2): chỉ khi shop dùng vị trí.
  const locationText = wantPickList
    ? await pickLocationTextForOrders(
        ownerId,
        rows.map((r) => ({
          id: r.id,
          productIds: r.items.map((i) => i.productId).filter((x): x is string => Boolean(x)),
        }))
      )
    : new Map<string, Map<string, string>>();
  // Giữ đúng thứ tự seller chọn trên bảng
  const byId = new Map(rows.map((r) => [r.id, r]));
  const orders = orderIds.map((id) => byId.get(id)).filter((r): r is PrintOrder => Boolean(r));

  // Không in kèm phiếu xuất hàng → cho sàn trả MỘT tệp cho nhiều đơn.
  const { single, combinedByFirst, inCombined, combinedParts, failed } = await collectLabels(
    wantLabels ? orders : [],
    { combined: !wantPickList }
  );

  const overlayPlans = await planOverlays(ownerId, orders, single);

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
    if (label || pickList) parts.push({ label, pickList, overlay: overlayPlans.get(o.id) ?? null });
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
 * Kho lưu bản GỐC của sàn → in lại cũng chèn bảng sản phẩm gọn theo mẫu ĐANG bật, để tờ in lại
 * giống tờ in lần đầu. Sàn chưa có luật chèn hoặc chèn lỗi → trả nguyên tệp đã lưu.
 */
export async function applySavedLabelTemplate(input: {
  ownerId: string;
  platform: ChannelName;
  orderId: string;
  items: OverlayItem[];
  pdf: Buffer;
}): Promise<Buffer> {
  if (!overlaySupported(input.platform)) return input.pdf;
  const owner = await prisma.user.findUnique({ where: { id: input.ownerId }, select: { labelTemplates: true } });
  const done = await overlayLabels({
    platform: input.platform,
    template: readLabelTemplates(owner?.labelTemplates)[input.platform],
    pdfs: new Map([[input.orderId, input.pdf]]),
    itemsByOrder: new Map<string, OverlayItem[]>([[input.orderId, input.items]]),
  });
  return done.pdfs.get(input.orderId) ?? input.pdf;
}
