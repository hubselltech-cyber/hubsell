// ============================================================
// XEM TRƯỚC MẪU CHÚ THÍCH trên TEM MẪU (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13)
//
// Dùng ĐÚNG bộ khối + dàn trang + khuôn của đường in thật, chỉ khác là vận đơn là tem mẫu dựng
// tại chỗ và đơn là đơn mẫu (samples.ts) — không gọi sàn, không đọc dữ liệu của shop.
//
//   previewOps  → danh sách lệnh vẽ (JSON) để web / app tự vẽ khung xem trước;
//   previewPdf  → tệp PDF hoàn chỉnh (tem mẫu + chú thích + tờ kèm) để bấm "In thử".
// ============================================================

import type { ChannelName } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { buildFakeLabelPdf } from "../fulfillment/fake-label-pdf";
import { buildBlocks } from "./blocks";
import { composeSheets, composeTail, composeZone, planFooter } from "./layout/compose";
import { zoneStyle } from "./molds/resolve";
import type { Composed } from "./layout/ops";
import { moldPlacement, notesFrame, notesOnlyScope, resolveMold, splitForTrim, tailOnlyPlacement, trimZone } from "./molds/resolve";
import type { OrderFacts } from "./order-facts";
import { embedPrintFonts, pdfMeasurer } from "./paint-pdf";
import { renderOrderLabel } from "./render";
import { PRINT_SAMPLES } from "./samples";
import { sheetFrame } from "./surfaces/extra-sheet";
import { zoneFrame } from "./surfaces/label-zone";
import { notesOn, notesOnlyTemplate, type PrintLayout, type PrintTemplate } from "./template/schema";

export const DEFAULT_SAMPLE_KEY = "C";
const SAMPLE_TRACKING = "860000000001";

export function sampleFacts(key: unknown): OrderFacts {
  const found = PRINT_SAMPLES.find((s) => s.key === key) ?? PRINT_SAMPLES.find((s) => s.key === DEFAULT_SAMPLE_KEY)!;
  return found.facts;
}

/** Tem mẫu của một sàn cho đơn mẫu — cùng tệp mà sàn giả lập trả. */
async function sampleLabel(platform: ChannelName, facts: OrderFacts): Promise<Uint8Array> {
  return buildFakeLabelPdf({
    platform,
    shopName: "Gian hàng mẫu",
    orderCode: facts.orderCode,
    trackingCode: facts.trackingCode ?? SAMPLE_TRACKING,
    // Tem TikTok mẫu vẽ theo tem thật của hãng nhiều đơn nhất → ghi đúng tên hãng đó.
    carrierName: platform === "TIKTOK" ? "J&T EXPRESS" : "Hãng vận chuyển mẫu",
    items: facts.lines.map((l) => ({ name: l.name, variant: l.variant, sku: l.sku ?? "", quantity: l.quantity })),
  });
}

/**
 * Xem trước theo MẪU "CHỈ IN GHI CHÚ": shop đang TẮT tùy chỉnh, công tắc in ghi chú còn bật, và sàn có mẫu này →
 * tờ xem trước là đúng thứ sẽ in lúc này (ghi chú ở chân tem, tem của sàn giữ nguyên).
 */
export function previewsNotesOnly(platform: ChannelName, template: PrintTemplate): boolean {
  return !template.enabled && notesOn(template) && notesOnlyScope(platform, { allowSample: true }) !== null;
}

export interface PreviewOps {
  /** Tờ này vẽ theo mẫu chỉ-in-ghi-chú (tùy chỉnh đang tắt) — `label` rỗng, ghi chú (nếu đơn mẫu có) nằm ở `footer`. */
  notesOnly: boolean;
  /** Cỡ tờ vận đơn (pt). */
  /**
   * Tờ này CHỈ được chèn ở chân tem, ô hàng hóa của sàn giữ nguyên (mẫu chỉ-in-ghi-chú, hoặc mẫu Chuẩn của sàn thuộc
   * TAIL_ONLY_INSIDE) — `label` rỗng; bảng sản phẩm / dấu / giờ in của mẫu không in trên tờ này.
   */
  tailOnly: boolean;
  page: { width: number; height: number };
  /** Khung chú thích trên tờ, gốc TRÊN-TRÁI (pt) — lệnh vẽ trong `label.ops` tính từ góc này. */
  zone: { left: number; top: number; width: number; height: number };
  label: Composed;
  /** Dòng nhắn của shop ở ĐUÔI tờ phiếu: khung (gốc TRÊN-TRÁI) + lệnh vẽ. null = không có / nằm trong `label`. */
  footer: { zone: { left: number; top: number; width: number; height: number }; label: Composed } | null;
  /** Tờ kèm (rỗng khi đơn gọn trong một tờ). */
  sheets: Composed[];
  /** Kiểu mẫu đang vẽ (tem mẫu chưa có chỗ cho kiểu được chọn thì là "inside"). */
  layout: PrintLayout;
  /**
   * Kiểu "Rút gọn": các mảnh của tem sàn được giữ và chỗ mới của chúng, gốc TRÊN-TRÁI (pt) — nơi
   * vẽ cắt hình tem theo `from`, thu theo `scale` rồi dời tới `to`. null = giữ nguyên cả tờ.
   */
  keep:
    | { from: { left: number; top: number; width: number; height: number }; to: { left: number; top: number }; scale: number }[]
    | null;
  /**
   * MẪU KHUYẾT: các ô của tem sàn bị xóa trắng (gốc TRÊN-TRÁI). Có → vẽ ĐỦ hình tem, phủ trắng các ô
   * này, rồi mới vẽ các mảnh `keep` (mảnh được đặt lại, vd dòng tiền thu) và `rules`. null = không khuyết.
   */
  cover: { left: number; top: number; width: number; height: number }[] | null;
  /** Nét kẻ Hubsell vẽ thêm trên trang rút gọn (gốc TRÊN-TRÁI). */
  rules: { x1: number; y1: number; x2: number; y2: number }[];
  /** Hàng của đơn mẫu như sàn in trên tem (tên, phân loại, số lượng) — để hình tem mẫu khớp đơn mẫu. */
  lines: { name: string; variant: string | null; quantity: number }[];
  trackingCode: string;
  orderCode: string;
}

/**
 * Lệnh vẽ của khung chú thích cho (sàn, mẫu, đơn mẫu). null = sàn chưa có khuôn tem mẫu.
 * Mẫu luôn được coi là ĐANG BẬT — xem trước là để thấy sẽ in gì khi bật. Ngoại lệ: tùy chỉnh đang tắt mà sàn có
 * mẫu chỉ-in-ghi-chú (previewsNotesOnly) → vẽ đúng mẫu đó.
 */
export async function previewOps(platform: ChannelName, template: PrintTemplate, sampleKey: unknown): Promise<PreviewOps | null> {
  const facts = sampleFacts(sampleKey);
  const label = await PDFDocument.load(await sampleLabel(platform, facts));
  const page = label.getPage(0).getSize();
  const mold = resolveMold(platform, page, { allowSample: true });
  if (!mold) return null;
  const notesOnly = previewsNotesOnly(platform, template);
  const used: PrintTemplate = notesOnly ? notesOnlyTemplate(template) : { ...template, enabled: true };
  const place = moldPlacement(mold, used.layout);
  const measurer = pdfMeasurer(await embedPrintFonts(await PDFDocument.create()));
  const contents = buildBlocks(facts, used);
  // Mẫu khuyết chỉ áp khi đơn mẫu có ghi chú / dòng nhắn — giống đường in.
  const tailOnly = notesOnly || tailOnlyPlacement(platform, place);
  const split = tailOnly ? null : splitForTrim(place.trim, contents);
  const trim = split ? place.trim : null;
  const side = trim ? trim.notes : place.footer;
  const zone = trimZone(place, trim);
  // Chân tem: ghi chú của đơn + dòng nhắn của shop — cùng một luật chia với đường in (planFooter). Tờ chỉ
  // được chèn ở chân tem: ghi chú + dòng nhắn, dài quá thì cắt, không lùi về ô hàng hóa (composeTail).
  const foot = tailOnly
    ? { footer: place.footer ? composeTail(contents, zoneFrame(place.footer), measurer) : null, main: [] }
    : !split && place.footer
      ? planFooter(contents, zoneFrame(place.footer), measurer)
      : null;
  const footer = split && trim ? composeZone(split.side, notesFrame(trim), measurer, "notes") : (foot?.footer ?? null);
  const main = split ? split.main : foot ? foot.main : contents;
  const pieces = place.compact?.keep ?? trim?.keep ?? null;
  const lines = place.compact?.lines ?? trim?.lines ?? [];
  // Đơn chỉ có ghi chú / dòng nhắn (in ở đuôi): khung chính KHÔNG vẽ gì — giống đường in.
  const composed: Composed =
    !tailOnly && (main.length > 0 || !footer || trim?.zone)
      ? composeZone(main, zoneFrame(zone), measurer, zoneStyle(place.layout))
      : { frame: zoneFrame(zone), ops: [], overflow: false, table: null, truncatedNotes: false, dropped: [] };
  const sheets = composed.overflow
    ? composeSheets(contents, { orderCode: facts.orderCode, trackingCode: facts.trackingCode }, sheetFrame(), measurer)
    : [];
  return {
    notesOnly,
    tailOnly,
    page,
    zone: {
      left: zone.left,
      top: page.height - zone.top,
      width: zone.right - zone.left,
      height: zone.top - zone.bottom,
    },
    label: composed,
    footer:
      footer && side
        ? {
            zone: {
              left: side.left,
              top: page.height - side.top,
              width: side.right - side.left,
              height: side.top - side.bottom,
            },
            label: footer,
          }
        : null,
    sheets,
    layout: place.layout,
    cover:
      trim || place.wipe.length > 0
        ? [...place.wipe, ...(trim?.cover ?? [])].map((c) => ({
            left: c.left,
            top: page.height - c.top,
            width: c.right - c.left,
            height: c.top - c.bottom,
          }))
        : null,
    keep:
      pieces?.map((k) => {
        const scale = k.scale ?? 1;
        const height = k.from.top - k.from.bottom;
        return {
          from: { left: k.from.left, top: page.height - k.from.top, width: k.from.right - k.from.left, height },
          to: { left: k.to.left, top: page.height - (k.to.bottom + height * scale) },
          scale,
        };
      }) ?? null,
    rules: lines.map((l) => ({ x1: l.x1, y1: page.height - l.y1, x2: l.x2, y2: page.height - l.y2 })),
    lines: facts.lines.map((l) => ({ name: l.name, variant: l.variant, quantity: l.quantity })),
    trackingCode: facts.trackingCode ?? SAMPLE_TRACKING,
    orderCode: facts.orderCode,
  };
}

/** Tệp PDF xem thử: tem mẫu đã vẽ chú thích (+ tờ kèm). */
export async function previewPdf(platform: ChannelName, template: PrintTemplate, sampleKey: unknown): Promise<Buffer> {
  const facts = sampleFacts(sampleKey);
  const out = await PDFDocument.create();
  const fonts = await embedPrintFonts(out);
  const notesOnly = previewsNotesOnly(platform, template);
  await renderOrderLabel(out, fonts, {
    labelPdf: await sampleLabel(platform, facts),
    platform,
    facts,
    template: notesOnly ? notesOnlyTemplate(template) : { ...template, enabled: true },
    allowSampleMolds: true,
    notesOnly,
  });
  return Buffer.from(await out.save());
}
