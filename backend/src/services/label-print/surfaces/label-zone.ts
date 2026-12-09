// Mặt giấy 1: vùng hàng hóa trên vận đơn của sàn — chỉ vẽ TRONG khung của khuôn tem.
import type { PDFPage } from "pdf-lib";
import type { LabelMold } from "../../../config/label-molds";
import type { Composed, Frame } from "../layout/ops";
import { paintOps, type PrintFonts } from "../paint-pdf";

export function zoneFrame(mold: LabelMold): Frame {
  return { width: mold.zone.right - mold.zone.left, height: mold.zone.top - mold.zone.bottom };
}

export function paintLabelZone(page: PDFPage, mold: LabelMold, composed: Composed, fonts: PrintFonts): void {
  paintOps(page, { left: mold.zone.left, top: mold.zone.top }, composed.ops, fonts);
}
