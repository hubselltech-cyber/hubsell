// Mặt giấy 1: tờ vận đơn của sàn — chỉ vẽ TRONG khung mà khuôn tem cho, theo kiểu mẫu.
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFDocument, type PDFPage } from "pdf-lib";
import type { MoldCompact, MoldRect, MoldTrim } from "../../../config/label-molds";
import type { Composed, Frame } from "../layout/ops";
import { paintOps, type PrintFonts } from "../paint-pdf";

export function zoneFrame(zone: MoldRect): Frame {
  return { width: zone.right - zone.left, height: zone.top - zone.bottom };
}

/** Phủ trắng các ô của tem sàn (phần phiếu của sàn mà khung Hubsell thay thế). */
export function wipeRects(page: PDFPage, rects: MoldRect[]): void {
  for (const c of rects) {
    page.drawRectangle({ x: c.left, y: c.bottom, width: c.right - c.left, height: c.top - c.bottom, color: rgb(1, 1, 1) });
  }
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
/** Vẽ lại các mảnh `keep` của trang gốc ở chỗ mới qua khung cắt (trang gốc nhúng MỘT lần), rồi kẻ các nét `lines`. */
async function drawPieces(out: PDFDocument, page: PDFPage, source: PDFPage, keep: MoldCompact["keep"], lines: MoldCompact["lines"]): Promise<void> {
  const embedded = keep.length > 0 ? await out.embedPage(source) : null;
  if (embedded)
  for (const piece of keep) {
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
  for (const l of lines ?? []) {
    page.drawLine({ start: { x: l.x1, y: l.y1 }, end: { x: l.x2, y: l.y2 }, thickness: 0.9, color: rgb(0, 0, 0) });
  }
}

export async function addCompactPage(out: PDFDocument, source: PDFPage, compact: MoldCompact): Promise<PDFPage> {
  const page = out.addPage([source.getWidth(), source.getHeight()]);
  await drawPieces(out, page, source, compact.keep, compact.lines);
  return page;
}

/**
 * MẪU KHUYẾT: trên trang vận đơn ĐÃ CHÉP sang `out`, xóa trắng các ô `cover` rồi đặt lại các mảnh cần
 * giữ của trang gốc (vd dòng tiền thu) ở chỗ mới + kẻ nét. Phần còn lại của tem không đụng tới. Mảnh
 * giữ lấy từ trang gốc nhúng thêm một lần (chỉ khi có mảnh) — phần bị xóa không in ra nhưng vẫn nằm
 * trong tệp, như kiểu Rút gọn.
 */
export async function applyTrim(out: PDFDocument, page: PDFPage, source: PDFPage, trim: MoldTrim): Promise<void> {
  wipeRects(page, trim.cover);
  await drawPieces(out, page, source, trim.keep, trim.lines);
}
