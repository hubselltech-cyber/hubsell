// ============================================================
// LẬP KẾ HOẠCH CHÚ THÍCH CHO MỘT LƯỢT IN (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13)
//
// Với từng vận đơn tải RIÊNG của sàn, quyết định MỘT trong ba đường:
//   · bộ KHỐI mới (render.ts)  — gian có mẫu mới đang bật VÀ sàn đã có khuôn tem;
//   · bộ CHÈN cũ (label-overlay) — shop còn dùng mẫu cũ theo sàn, hoặc có mẫu mới nhưng sàn chưa
//     có khuôn mà bộ chèn cũ làm được (TikTok): chèn bảng gọn y như trước;
//   · in nguyên phiếu sàn.
// Thêm 10/12/2026 — MẪU "CHỈ IN GHI CHÚ": shop không bật tùy chỉnh (kể cả shop chưa từng lưu mẫu) mà công tắc
// "In ghi chú của đơn" còn bật (mặc định) → đơn CÓ ghi chú của sàn ở NOTES_ONLY_PLATFORMS, hãng có chân tem, đi bộ
// khối với mẫu cố định chỉ-ghi-chú (`notesOnly`). Đơn không có ghi chú không vào đường nào — tem không bị mở ra.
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
import { notesOnlyFits, platformHasMold, sampleMoldsAllowed, tailOnlyFor } from "./molds/resolve";
import { buildOrderFacts } from "./order-facts";
import { embedPrintFonts, type PrintFonts } from "./paint-pdf";
import { renderOrderLabel } from "./render";
import { printToLegacyTemplate } from "./template/legacy";
import { resolveTemplate, type OwnerTemplateSet } from "./template/resolve";
import { DEFAULT_PRINT_TEMPLATE, notesOn, notesOnlyTemplate, type PrintTemplate } from "./template/schema";

/** Phần của một đơn mà việc chú thích cần — đường in cả lượt và in lại từ kho cùng đưa khuôn này. */
export interface AnnotateOrder {
  id: string;
  orderCode: string;
  trackingCode: string | null;
  buyerNote: string | null;
  sellerNote: string | null;
  shippingCarrierName: string | null;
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
  blocks: { order: AnnotateOrder; template: PrintTemplate; /** Mẫu cố định chỉ in ghi chú ở chân tem. */ notesOnly?: boolean }[];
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
    if (resolved.engine === "legacy" && overlaySupported(platform)) {
      toLegacy(order, resolved.template);
      continue;
    }
    const own = resolved.engine === "blocks" ? resolved.template : null;
    /** Đơn có ghi chú mà mẫu `t` sẽ in không. */
    const hasNote = (t: PrintTemplate) =>
      notesOn(t) && Boolean((t.buyerNote && order.buyerNote?.trim()) || (t.sellerNote && order.sellerNote?.trim()));
    if (!own?.enabled) {
      // Không bật tùy chỉnh (mẫu tắt, chưa lưu mẫu, hoặc mẫu cũ của sàn khác): chỉ in ghi chú của đơn.
      const base = own ?? DEFAULT_PRINT_TEMPLATE;
      if (hasNote(base) && notesOnlyFits(platform, order.shippingCarrierName, { allowSample: opts.allowSampleMolds })) {
        routes.blocks.push({ order, template: notesOnlyTemplate(base), notesOnly: true });
      }
      continue;
    }
    if (platformHasMold(platform, { allowSample: opts.allowSampleMolds })) {
      // Mẫu Chuẩn của sàn giữ nguyên ô hàng hóa (TAIL_ONLY_INSIDE): chỉ chèn ghi chú + dòng nhắn ở chân tem → đơn
      // không có gì để chèn, hoặc tem của hãng không có chân tem, thì KHÔNG vào đường vẽ (khỏi tải tem riêng).
      const tail = tailOnlyFor(platform, own.layout, order.shippingCarrierName, { allowSample: opts.allowSampleMolds });
      if (!tail) routes.blocks.push({ order, template: own });
      // Bảng sản phẩm không in ở tem này → tắt trong bản mẫu của đơn, để lượt in khỏi đọc vị trí kệ cho nó.
      else if (tail.hasFooter && (hasNote(own) || own.shopMessage.trim() !== "")) {
        routes.blocks.push({ order, template: { ...own, pickTable: { ...own.pickTable, on: false } } });
      }
      continue;
    }
    // Sàn chưa có khuôn tem. Bộ chèn cũ làm được sàn này thì vẫn chèn bảng gọn như trước.
    const old = overlaySupported(platform) ? printToLegacyTemplate(own, set.legacy[platform]) : null;
    if (old?.enabled) toLegacy(order, old);
    else routes.notReady += 1;
  }
  routes.legacy = [...legacyGroups.values()];
  return routes;
}

/** Đơn nào có mẫu in cột "SKU sản phẩm" → đường in tra danh mục sàn cho các đơn này (item-sku.ts). */
export function ordersNeedingItemSku(routes: AnnotateRoutes): AnnotateOrder[] {
  return routes.blocks.filter((b) => b.template.pickTable.on && b.template.pickTable.itemSku).map((b) => b.order);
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
 * vị trí theo (đơn → sản phẩm kho), thiếu thì cột vị trí để trống; `itemSku` = SKU cấp sản phẩm theo
 * (đơn → externalId của dòng), thiếu thì dòng in SKU phân loại.
 */
export async function planAnnotations(input: {
  routes: AnnotateRoutes;
  single: Map<string, Buffer>;
  locationText: Map<string, Map<string, string>>;
  itemSku?: Map<string, Map<string, string>>;
  printedAt?: Date;
  allowSampleMolds?: boolean;
}): Promise<AnnotatePlans> {
  const { routes, single, locationText, itemSku } = input;
  const printedAt = input.printedAt ?? new Date();
  const allowSampleMolds = input.allowSampleMolds ?? sampleMoldsAllowed();
  const stats: AnnotateStats = { applied: 0, missed: 0, extraSheets: 0, truncatedNotes: 0, notReady: routes.notReady };
  const annotate = new Map<string, AnnotateFn>();
  const overlay = new Map<string, OverlayPlan>();

  // Phông nhúng MỘT lần cho mỗi tệp ghép, và chỉ khi có đơn cần vẽ.
  const fontsByDoc = new WeakMap<PDFDocument, PrintFonts>();
  for (const { order, template, notesOnly } of routes.blocks) {
    const facts = buildOrderFacts({
      orderCode: order.orderCode,
      trackingCode: order.trackingCode,
      items: order.items.map((it) => ({
        ...it,
        locationText:
          template.pickTable.location && it.productId ? (locationText.get(order.id)?.get(it.productId) ?? null) : null,
        itemSku: template.pickTable.itemSku && it.externalId ? (itemSku?.get(order.id)?.get(it.externalId) ?? null) : null,
      })),
      buyerNote: order.buyerNote,
      sellerNote: order.sellerNote,
      isExpress: isExpressShipping(order.shippingCarrierName),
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
          notesOnly: notesOnly === true,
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
