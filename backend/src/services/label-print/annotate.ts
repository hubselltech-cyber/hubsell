// ============================================================
// LẬP KẾ HOẠCH CHÚ THÍCH CHO MỘT LƯỢT IN (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13)
//
// Với từng vận đơn tải RIÊNG của sàn, quyết định MỘT trong ba đường:
//   · bộ KHỐI mới (render.ts)  — gian có mẫu mới đang bật VÀ sàn đã có khuôn tem;
//   · bộ CHÈN cũ (label-overlay) — shop còn dùng mẫu cũ theo sàn, hoặc có mẫu mới nhưng sàn chưa
//     có khuôn mà bộ chèn cũ làm được (TikTok): chèn bảng gọn y như trước;
//   · in nguyên phiếu sàn.
// Ở đây chỉ LẬP KẾ HOẠCH; chữ được vẽ lúc ghép tệp (fulfillment/merge-pdf.ts) nên vận đơn vẫn là
// tệp GỐC của sàn — kho vận đơn đã in lưu bản gốc. Lỗi ở đây không làm hỏng lượt in.
//
// Quy mô: hai câu đọc mẫu cho cả lượt (template-store), không câu nào theo từng đơn.
// ============================================================

import type { ChannelName } from "@prisma/client";
import type { PDFDocument } from "pdf-lib";
import type { AnnotateFn } from "../fulfillment/merge-pdf";
import { overlaySupported, planOverlay, type OverlayItem, type OverlayPlan } from "../label-overlay";
import type { LabelTemplate } from "../label-overlay/template";
import { isExpressShipping } from "../shipping";
import { platformHasMold, sampleMoldsAllowed } from "./molds/resolve";
import { buildOrderFacts } from "./order-facts";
import { embedPrintFonts, type PrintFonts } from "./paint-pdf";
import { renderOrderLabel } from "./render";
import { printToLegacyTemplate } from "./template/legacy";
import { resolveTemplate, type OwnerTemplateSet } from "./template/resolve";
import type { PrintTemplate } from "./template/schema";

/** Phần của một đơn mà việc chú thích cần — đường in cả lượt và in lại từ kho cùng đưa khuôn này. */
export interface AnnotateOrder {
  id: string;
  orderCode: string;
  trackingCode: string | null;
  buyerNote: string | null;
  sellerNote: string | null;
  shippingCarrierName: string | null;
  /** Mốc in lần đầu — có rồi thì tờ này là tờ in lại. */
  labelPrintedAt: Date | null;
  channel: { channelName: ChannelName; labelTemplateId: string | null };
  items: (OverlayItem & { productId: string | null })[];
}

export interface AnnotateStats {
  /** Vận đơn đã vẽ chú thích bằng bộ khối. */
  applied: number;
  /** Bật mẫu, sàn có khuôn, mà tờ này không vẽ được (cỡ trang lạ, dàn trang lỗi). */
  missed: number;
  /** Tờ kèm đã thêm cho đơn bảng hàng không vừa. */
  extraSheets: number;
  /** Đơn có ghi chú bị cắt bớt vì hết chỗ. */
  truncatedNotes: number;
  /** Gian bật mẫu nhưng SÀN chưa có khuôn tem — in nguyên phiếu sàn, không tính là lỗi. */
  notReady: number;
}

/** Cách đi của từng đơn, quyết TRƯỚC khi đọc vị trí kệ / mở tệp. */
export interface AnnotateRoutes {
  blocks: { order: AnnotateOrder; template: PrintTemplate }[];
  /** Đơn đi bộ chèn cũ, gom theo (sàn, mẫu) để lập kế hoạch một lượt. */
  legacy: { platform: ChannelName; template: LabelTemplate; orders: AnnotateOrder[] }[];
  notReady: number;
}

export function routeOrders(
  set: OwnerTemplateSet,
  orders: AnnotateOrder[],
  opts: { allowSampleMolds: boolean } = { allowSampleMolds: sampleMoldsAllowed() }
): AnnotateRoutes {
  const routes: AnnotateRoutes = { blocks: [], legacy: [], notReady: 0 };
  const legacyGroups = new Map<string, AnnotateRoutes["legacy"][number]>();
  const toLegacy = (order: AnnotateOrder, template: LabelTemplate) => {
    const platform = order.channel.channelName;
    const key = `${platform}|${JSON.stringify(template)}`;
    const group = legacyGroups.get(key) ?? { platform, template, orders: [] };
    group.orders.push(order);
    legacyGroups.set(key, group);
  };
  for (const order of orders) {
    const platform = order.channel.channelName;
    const resolved = resolveTemplate(set, { labelTemplateId: order.channel.labelTemplateId, platform });
    if (resolved.engine === "legacy") {
      if (overlaySupported(platform)) toLegacy(order, resolved.template);
      continue;
    }
    if (resolved.engine !== "blocks" || !resolved.template.enabled) continue;
    if (platformHasMold(platform, { allowSample: opts.allowSampleMolds })) {
      routes.blocks.push({ order, template: resolved.template });
      continue;
    }
    // Sàn chưa có khuôn tem. Bộ chèn cũ làm được sàn này thì vẫn chèn bảng gọn như trước.
    const old = overlaySupported(platform) ? printToLegacyTemplate(resolved.template, set.legacy[platform]) : null;
    if (old?.enabled) toLegacy(order, old);
    else routes.notReady += 1;
  }
  routes.legacy = [...legacyGroups.values()];
  return routes;
}

/** Đơn nào cần chữ vị trí kệ cho bảng nhặt hàng trên vận đơn. */
export function ordersNeedingLocation(routes: AnnotateRoutes): AnnotateOrder[] {
  return routes.blocks.filter((b) => b.template.pickTable.on && b.template.pickTable.location).map((b) => b.order);
}

export interface AnnotatePlans {
  annotate: Map<string, AnnotateFn>;
  overlay: Map<string, OverlayPlan>;
  stats: AnnotateStats;
}

/**
 * Dựng kế hoạch cho từng đơn. `single` = vận đơn tải riêng theo id đơn; `locationText` = chữ
 * vị trí theo (đơn → sản phẩm kho), thiếu thì cột vị trí để trống.
 */
export async function planAnnotations(input: {
  routes: AnnotateRoutes;
  single: Map<string, Buffer>;
  locationText: Map<string, Map<string, string>>;
  printedAt?: Date;
  allowSampleMolds?: boolean;
}): Promise<AnnotatePlans> {
  const { routes, single, locationText } = input;
  const printedAt = input.printedAt ?? new Date();
  const allowSampleMolds = input.allowSampleMolds ?? sampleMoldsAllowed();
  const stats: AnnotateStats = { applied: 0, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: routes.notReady };
  const annotate = new Map<string, AnnotateFn>();
  const overlay = new Map<string, OverlayPlan>();

  // Phông nhúng MỘT lần cho mỗi tệp ghép, và chỉ khi có đơn cần vẽ.
  const fontsByDoc = new WeakMap<PDFDocument, PrintFonts>();
  for (const { order, template } of routes.blocks) {
    const facts = buildOrderFacts({
      orderCode: order.orderCode,
      trackingCode: order.trackingCode,
      items: order.items.map((it) => ({
        ...it,
        locationText:
          template.pickTable.location && it.productId ? (locationText.get(order.id)?.get(it.productId) ?? null) : null,
      })),
      buyerNote: order.buyerNote,
      sellerNote: order.sellerNote,
      isExpress: isExpressShipping(order.shippingCarrierName),
      firstPrintedAt: order.labelPrintedAt,
      printedAt,
    });
    annotate.set(order.id, async (out, label) => {
      try {
        let fonts = fontsByDoc.get(out);
        if (!fonts) {
          fonts = await embedPrintFonts(out);
          fontsByDoc.set(out, fonts);
        }
        const done = await renderOrderLabel(out, fonts, {
          labelPdf: label,
          platform: order.channel.channelName,
          facts,
          template,
          carrier: order.shippingCarrierName,
          allowSampleMolds,
        });
        const missed = done.skipped === "no-mold" || done.skipped === "layout-error";
        if (done.applied) {
          stats.applied += 1;
          stats.extraSheets += done.extraSheets;
          // Mẫu khuyết: ghi chú nằm ở khung riêng (`footer`) → cắt ở đó cũng tính.
          if (done.composed?.truncatedNotes || done.footer?.truncatedNotes) stats.truncatedNotes += 1;
        } else if (missed) {
          stats.missed += 1;
        }
        return { applied: done.applied, missed };
      } catch (err) {
        stats.missed += 1;
        throw err;
      }
    });
  }

  for (const group of routes.legacy) {
    const made = await planOverlay({
      platform: group.platform,
      template: group.template,
      pdfs: new Map(group.orders.filter((o) => single.has(o.id)).map((o) => [o.id, single.get(o.id)!])),
      itemsByOrder: new Map<string, OverlayItem[]>(group.orders.map((o) => [o.id, o.items])),
    });
    for (const [id, plan] of made) overlay.set(id, plan);
  }
  return { annotate, overlay, stats };
}
