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
import { composeSheets, composeZone } from "./layout/compose";
import type { Composed } from "./layout/ops";
import { resolveMold } from "./molds/resolve";
import type { OrderFacts } from "./order-facts";
import { embedPrintFonts, pdfMeasurer } from "./paint-pdf";
import { renderOrderLabel } from "./render";
import { PRINT_SAMPLES } from "./samples";
import { sheetFrame } from "./surfaces/extra-sheet";
import { zoneFrame } from "./surfaces/label-zone";
import type { PrintTemplate } from "./template/schema";

export const DEFAULT_SAMPLE_KEY = "C";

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
    trackingCode: facts.trackingCode ?? "860000000001",
    carrierName: "Hãng vận chuyển mẫu",
    items: facts.lines.map((l) => ({ name: l.name, variant: l.variant, sku: l.sku ?? "", quantity: l.quantity })),
  });
}

export interface PreviewOps {
  /** Cỡ tờ vận đơn (pt). */
  page: { width: number; height: number };
  /** Khung chú thích trên tờ, gốc TRÊN-TRÁI (pt) — lệnh vẽ trong `label.ops` tính từ góc này. */
  zone: { left: number; top: number; width: number; height: number };
  label: Composed;
  /** Tờ kèm (rỗng khi đơn gọn trong một tờ). */
  sheets: Composed[];
}

/**
 * Lệnh vẽ của khung chú thích cho (sàn, mẫu, đơn mẫu). null = sàn chưa có khuôn tem mẫu.
 * Mẫu luôn được coi là ĐANG BẬT — xem trước là để thấy sẽ in gì khi bật.
 */
export async function previewOps(platform: ChannelName, template: PrintTemplate, sampleKey: unknown): Promise<PreviewOps | null> {
  const facts = sampleFacts(sampleKey);
  const label = await PDFDocument.load(await sampleLabel(platform, facts));
  const page = label.getPage(0).getSize();
  const mold = resolveMold(platform, page, { allowSample: true });
  if (!mold) return null;
  const measurer = pdfMeasurer(await embedPrintFonts(await PDFDocument.create()));
  const contents = buildBlocks(facts, { ...template, enabled: true });
  const composed = composeZone(contents, zoneFrame(mold), measurer);
  const sheets = composed.overflow
    ? composeSheets(contents, { orderCode: facts.orderCode, trackingCode: facts.trackingCode }, sheetFrame(), measurer)
    : [];
  return {
    page,
    zone: {
      left: mold.zone.left,
      top: page.height - mold.zone.top,
      width: mold.zone.right - mold.zone.left,
      height: mold.zone.top - mold.zone.bottom,
    },
    label: composed,
    sheets,
  };
}

/** Tệp PDF xem thử: tem mẫu đã vẽ chú thích (+ tờ kèm). */
export async function previewPdf(platform: ChannelName, template: PrintTemplate, sampleKey: unknown): Promise<Buffer> {
  const facts = sampleFacts(sampleKey);
  const out = await PDFDocument.create();
  const fonts = await embedPrintFonts(out);
  await renderOrderLabel(out, fonts, {
    labelPdf: await sampleLabel(platform, facts),
    platform,
    facts,
    template: { ...template, enabled: true },
    allowSampleMolds: true,
  });
  return Buffer.from(await out.save());
}
