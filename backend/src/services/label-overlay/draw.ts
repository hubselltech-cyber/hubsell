// ============================================================
// VẼ BẢNG SẢN PHẨM GỌN CỦA HUBSELL lên vùng chèn của vận đơn (19/11/2026)
//
// Phủ trắng đúng vùng bảng sản phẩm của sàn rồi vẽ: dòng nhắn của shop (nếu có) → dòng
// tổng → từng món "tên · phân loại · SKU", số lượng ở cuối. Phần vận chuyển của sàn phía
// trên vùng chèn KHÔNG đụng tới. Bảng tự co cho vừa vùng; cuối cùng mới cắt bớt và ghi rõ còn
// bao nhiêu dòng chưa in.
// ============================================================

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import { loadFonts } from "../fulfillment/pick-list-pdf";
import type { TableRow } from "../label-print/layout/content";
import { ROW_EXTRA } from "../label-print/layout/fit";
import type { TextMeasurer } from "../label-print/layout/measure";
import type { DrawOp } from "../label-print/layout/ops";
import { fillTwoColumns, fitRows } from "../label-print/layout/rows";
import { paintOps, pdfMeasurer } from "../label-print/paint-pdf";
import type { GoodsZone } from "./locate";
import { rowText, type LabelTemplate, type OverlayRow } from "./template";

const INK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);

/** Cỡ chữ khi bảng quá dài phải cắt bớt dòng (dưới 5,5 pt máy nhiệt 203 dpi in nhòe). */
const MIN_SIZE = 5.5;

/**
 * Xếp bảng vào vùng rộng `width`, cao `height` (pt) bằng CÙNG bộ xếp dòng với mẫu mới (label-print/layout/rows.ts:
 * tự xuống dòng, SKU không bị cắt). Không vừa: in tối đa, chừa chỗ dưới cùng cho câu "còn N dòng".
 */
export function layoutTable(
  m: TextMeasurer,
  rows: TableRow[],
  width: number,
  height: number
): { ops: DrawOp[]; fit: number; moreY: number | null } {
  const whole = fitRows(m, rows, { x: 0, y: 0, width, bottom: height });
  if (whole) return { ops: whole.ops, fit: rows.length, moreY: null };
  const bottom = height - MIN_SIZE - ROW_EXTRA;
  const part = fillTwoColumns(m, rows, { x: 0, y: 0, width, bottom }, MIN_SIZE, { nameLines: 0 });
  return { ops: part.ops, fit: part.count, moreY: height - ROW_EXTRA / 2 - MIN_SIZE * 0.22 };
}

/** Bỏ ký tự phông Roboto không có (emoji, chữ Hán…) để không ra ô vuông trên tem. */
const charSets = new WeakMap<PDFFont, Set<number>>();

function printable(text: string, font: PDFFont): string {
  let has = charSets.get(font);
  if (!has) {
    has = new Set(font.getCharacterSet());
    charSets.set(font, has);
  }
  const known = has;
  return [...text.replace(/\s+/g, " ")]
    .filter((ch) => known.has(ch.codePointAt(0)!))
    .join("")
    .trim();
}

function truncate(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 1 && font.widthOfTextAtSize(`${chars.join("")}…`, size) > maxWidth) chars.pop();
  return `${chars.join("")}…`;
}

/**
 * Nhúng hai phông của bảng gọn vào MỘT tài liệu. Đo 19/11/2026: nhúng + cắt gọn phông tốn
 * ~50 ms mỗi tài liệu — nên route in nhúng MỘT lần vào tệp ghép rồi vẽ mọi bảng lên đó
 * (merge-pdf.ts), không nhúng riêng cho từng vận đơn.
 */
export async function embedOverlayFonts(doc: PDFDocument): Promise<OverlayFonts> {
  doc.registerFontkit(fontkit);
  const files = loadFonts();
  return {
    regular: await doc.embedFont(files.regular, { subset: true }),
    bold: await doc.embedFont(files.bold, { subset: true }),
  };
}

export interface OverlayFonts {
  regular: PDFFont;
  bold: PDFFont;
}

/**
 * Chèn bảng gọn vào vùng `zone` của TRANG ĐẦU một vận đơn. `dropExtraPages` = bỏ các trang
 * sau (phần tràn của bảng sản phẩm sàn). Trả tệp PDF mới; tệp vào không bị sửa. Dùng cho
 * phiếu lẻ (in lại, xem phiếu mẫu); in cả lượt thì vẽ lúc ghép tệp.
 */
export async function drawGoodsTable(
  pdf: Uint8Array,
  zone: GoodsZone,
  rows: OverlayRow[],
  template: LabelTemplate,
  dropExtraPages: boolean
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const fonts = await embedOverlayFonts(doc);
  drawTableOnPage(doc.getPage(0), fonts, zone, rows, template);
  if (dropExtraPages) {
    for (let i = doc.getPageCount() - 1; i >= 1; i--) doc.removePage(i);
  }
  return doc.save();
}

/** Vẽ bảng gọn lên một trang đã có sẵn (trang của tài liệu mang `fonts`). */
export function drawTableOnPage(
  page: PDFPage,
  fonts: OverlayFonts,
  zone: GoodsZone,
  rows: OverlayRow[],
  template: LabelTemplate
): void {
  const width = zone.right - zone.left;

  // Phủ trắng vùng bảng của sàn, viền mảnh để bảng mới trông là một khối của tem.
  page.drawRectangle({
    x: zone.left,
    y: zone.bottom,
    width,
    height: zone.top - zone.bottom,
    color: WHITE,
    borderColor: INK,
    borderWidth: 0.8,
  });

  const pad = 4;
  let y = zone.top - pad;
  const innerLeft = zone.left + pad;
  const innerW = width - pad * 2;

  // Dòng nhắn của shop — đậm, có nền viền riêng, luôn ở trên cùng.
  const note = printable(template.note, fonts.bold);
  if (note) {
    const size = 8;
    const h = size + 5;
    page.drawRectangle({ x: innerLeft, y: y - h, width: innerW, height: h, borderColor: INK, borderWidth: 0.6 });
    page.drawText(truncate(note, fonts.bold, size, innerW - 8), {
      x: innerLeft + 4,
      y: y - h + 3.6,
      size,
      font: fonts.bold,
      color: INK,
    });
    y -= h + 3;
  }

  // Dòng tổng: kho đếm số món trước khi dán tem.
  const totalQty = rows.reduce((s, r) => s + r.quantity, 0);
  const head = `Tổng ${totalQty} sản phẩm · ${rows.length} dòng`;
  page.drawText(head, { x: innerLeft, y: y - 7, size: 7, font: fonts.bold, color: INK });
  y -= 10;
  page.drawLine({ start: { x: innerLeft, y }, end: { x: innerLeft + innerW, y }, thickness: 0.6, color: INK });
  y -= 1.5;

  const m = pdfMeasurer(fonts);
  const table = layoutTable(
    m,
    rows.map((r) => ({ quantity: r.quantity, parts: rowText(r, template), location: null })),
    innerW,
    y - zone.bottom - pad
  );
  paintOps(page, { left: innerLeft, top: y }, table.ops, fonts);
  if (table.moreY !== null) {
    const more = `+ ${rows.length - table.fit} dòng nữa — xem phiếu xuất hàng`;
    page.drawText(truncate(more, fonts.bold, MIN_SIZE, innerW), {
      x: innerLeft,
      y: y - table.moreY,
      size: MIN_SIZE,
      font: fonts.bold,
      color: INK,
    });
  }
}
