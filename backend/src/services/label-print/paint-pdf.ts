// ============================================================
// LỆNH VẼ → PDF (pdf-lib). Nơi DUY NHẤT của đường chú thích biết tới pdf-lib và phông.
// Phông nhúng MỘT lần cho cả tệp ghép (đo 19/11/2026: nhúng + cắt gọn phông ~50 ms / tài liệu).
// ============================================================

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import { loadFonts } from "../fulfillment/pick-list-pdf";
import type { TextMeasurer } from "./layout/measure";
import type { DrawOp, Ink } from "./layout/ops";

export interface PrintFonts {
  regular: PDFFont;
  bold: PDFFont;
}

export async function embedPrintFonts(doc: PDFDocument): Promise<PrintFonts> {
  doc.registerFontkit(fontkit);
  const files = loadFonts();
  return {
    regular: await doc.embedFont(files.regular, { subset: true }),
    bold: await doc.embedFont(files.bold, { subset: true }),
  };
}

/** Bộ đo chữ theo đúng phông sẽ in. */
export function pdfMeasurer(fonts: PrintFonts): TextMeasurer {
  const sets = { regular: new Set(fonts.regular.getCharacterSet()), bold: new Set(fonts.bold.getCharacterSet()) };
  // Bộ xếp dòng thử nhiều cỡ chữ trên cùng một câu, mà mỗi lần đo của pdf-lib phải dàn lại cả chuỗi. Bề rộng tỉ lệ
  // thuận với cỡ chữ và chữ ghép không vắt qua dấu cách → đo từng TỪ một lần ở cỡ 1, rồi cộng lại và nhân cỡ chữ.
  const unitWidths = (font: PDFFont) => {
    const seen = new Map<string, number>();
    const space = font.widthOfTextAtSize(" ", 1);
    return (text: string) => {
      const words = text.split(" ");
      let sum = space * (words.length - 1);
      for (const word of words) {
        if (!word) continue;
        let w = seen.get(word);
        if (w === undefined) {
          w = font.widthOfTextAtSize(word, 1);
          seen.set(word, w);
        }
        sum += w;
      }
      return sum;
    };
  };
  const unit = { regular: unitWidths(fonts.regular), bold: unitWidths(fonts.bold) };
  return {
    width: (text, size, bold) => (bold ? unit.bold : unit.regular)(text) * size,
    has: (codePoint, bold) => (bold ? sets.bold : sets.regular).has(codePoint),
  };
}

const COLOR: Record<Ink, ReturnType<typeof rgb>> = {
  black: rgb(0, 0, 0),
  white: rgb(1, 1, 1),
  gray: rgb(0.55, 0.55, 0.55),
};

/**
 * Vẽ lệnh lên trang. `origin` = góc TRÊN-TRÁI của khung trên trang, theo hệ PDF (gốc dưới-trái):
 * lệnh có y hướng xuống nên y trên trang = origin.top − y.
 */
export function paintOps(page: PDFPage, origin: { left: number; top: number }, ops: DrawOp[], fonts: PrintFonts): void {
  for (const op of ops) {
    if (op.op === "rect") {
      page.drawRectangle({
        x: origin.left + op.x,
        y: origin.top - op.y - op.h,
        width: op.w,
        height: op.h,
        ...(op.fill ? { color: COLOR[op.fill] } : {}),
        ...(op.stroke ? { borderColor: COLOR.black, borderWidth: op.stroke } : {}),
      });
    } else if (op.op === "text") {
      page.drawText(op.text, {
        x: origin.left + op.x,
        y: origin.top - op.y,
        size: op.size,
        font: op.bold ? fonts.bold : fonts.regular,
        color: COLOR[op.ink],
      });
    } else {
      page.drawLine({
        start: { x: origin.left + op.x1, y: origin.top - op.y1 },
        end: { x: origin.left + op.x2, y: origin.top - op.y2 },
        thickness: op.width,
        color: COLOR[op.ink],
      });
    }
  }
}
