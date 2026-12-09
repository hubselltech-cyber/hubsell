// Mặt giấy 2: tờ kèm A6 — CHỈ cho đơn có bảng nhặt hàng không vừa vùng trên vận đơn.
import type { PDFDocument } from "pdf-lib";
import { A6_HEIGHT, A6_WIDTH } from "../../fulfillment/pick-list-pdf";
import type { Composed, Frame } from "../layout/ops";
import { paintOps, type PrintFonts } from "../paint-pdf";

const MARGIN = 12;

export function sheetFrame(): Frame {
  return { width: A6_WIDTH - MARGIN * 2, height: A6_HEIGHT - MARGIN * 2 };
}

export function addExtraSheets(doc: PDFDocument, sheets: Composed[], fonts: PrintFonts): void {
  for (const sheet of sheets) {
    const page = doc.addPage([A6_WIDTH, A6_HEIGHT]);
    paintOps(page, { left: MARGIN, top: A6_HEIGHT - MARGIN }, sheet.ops, fonts);
  }
}
