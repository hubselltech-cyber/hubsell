// Mặt giấy 1: tờ vận đơn của sàn — chỉ vẽ TRONG khung mà khuôn tem cho, theo kiểu mẫu.
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFDocument, type PDFPage } from "pdf-lib";
import type { MoldCompact, MoldRect } from "../../../config/label-molds";
import type { Composed, Frame } from "../layout/ops";
import { paintOps, type PrintFonts } from "../paint-pdf";

export function zoneFrame(zone: MoldRect): Frame {
  return { width: zone.right - zone.left, height: zone.top - zone.bottom };
}

export function paintLabelZone(page: PDFPage, zone: MoldRect, composed: Composed, fonts: PrintFonts): void {
  paintOps(page, { left: zone.left, top: zone.top }, composed.ops, fonts);
}

/**
 * Kiểu "Rút gọn": thêm vào `out` một trang TRẮNG cùng khổ rồi cho hiện từng mảnh `keep` của trang
 * vận đơn gốc ở chỗ mới, kẻ thêm các nét `lines`. Trang gốc nhúng MỘT lần, mỗi mảnh là một lần vẽ
 * lại qua khung cắt (đo 10/12/2026: nhúng riêng từng mảnh thì nội dung trang bị chép đủ số mảnh →
 * tệp ghép phình). Mảnh không ghi `scale` giữ nguyên tỉ lệ — mã vạch / QR không co giãn. Phần ngoài
 * khung cắt không in ra nhưng vẫn nằm trong tệp (lớp chữ còn đủ) — đây là tệp in của chính shop.
 */
export async function addCompactPage(out: PDFDocument, source: PDFPage, compact: MoldCompact): Promise<PDFPage> {
  const page = out.addPage([source.getWidth(), source.getHeight()]);
  const embedded = await out.embedPage(source);
  for (const piece of compact.keep) {
    const scale = piece.scale ?? 1;
    const width = (piece.from.right - piece.from.left) * scale;
    const height = (piece.from.top - piece.from.bottom) * scale;
    page.pushOperators(pushGraphicsState(), rectangle(piece.to.left, piece.to.bottom, width, height), clip(), endPath());
    page.drawPage(embedded, {
      x: piece.to.left - piece.from.left * scale,
      y: piece.to.bottom - piece.from.bottom * scale,
      xScale: scale,
      yScale: scale,
    });
    page.pushOperators(popGraphicsState());
  }
  for (const l of compact.lines ?? []) {
    page.drawLine({ start: { x: l.x1, y: l.y1 }, end: { x: l.x2, y: l.y2 }, thickness: 0.9, color: rgb(0, 0, 0) });
  }
  return page;
}
