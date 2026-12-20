// ============================================================
// VẬN ĐƠN MẪU cho adapter giả lập (fake.ts) và cho test lớp chèn thông tin lên phiếu.
//
// KHÔNG phải vận đơn thật: bố cục chỉ BẮT CHƯỚC các dạng phiếu hay gặp để có thứ soi
// giao diện và kiểm thuật toán — tem TikTok kèm bảng sản phẩm ở nửa dưới (bảng dài thì
// tràn sang trang 2); tem Shopee vẽ theo số đo tem SPX Express thật (10/12/2026, docs
// CHU-THICH-VAN-DON mục 10.18: hai nét kẻ của ô "Nội dung hàng", mã QR, dòng lưu ý) — phần đầu
// tem và phần đuôi chưa đo, dựng theo hình anh Trung gửi; nửa trên tem TikTok vẽ theo số đo tem
// thật của dịch vụ có nhiều đơn nhất (Standard shipping, đo 10/12/2026, docs mục 10.23: mã vạch,
// HAI mã QR, cột mã phân tuyến); đơn Shopee của hãng "SPX Instant" vẽ theo số đo tem HỎA TỐC thật (20/12/2026,
// nhật ký mục 10.52 — bố cục khác tem SPX Express); tem Lazada là bố cục minh họa chung.
// Vị trí thật của từng khối trên phiếu thật phải đo bằng scripts/label-shape-probe.ts.
// ============================================================

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import type { ChannelName } from "@prisma/client";
import { A6_HEIGHT, A6_WIDTH, drawBarcode, loadFonts } from "./pick-list-pdf";

const INK = rgb(0, 0, 0);

export interface FakeLabelInput {
  platform: ChannelName;
  shopName: string;
  orderCode: string;
  trackingCode: string;
  carrierName: string;
  items: { name: string; variant: string | null; sku: string; quantity: number }[];
  /**
   * Loại phiếu KHÁC của cùng một kiện — chỉ để script đo (scripts/label-shape-probe.ts) có hai
   * bản mà so trên máy dev. Hình dạng thật của hai loại này CHƯA ai thấy (giả thuyết G6, G11):
   *   "bare"      tem TikTok trần (SHIPPING_LABEL): không có bảng sản phẩm, nửa dưới để trống;
   *   "item-list" tem Lazada xin kèm danh sách món (print_item_list): thêm trang danh sách ở sau.
   * Bỏ trống = tem đang in hằng ngày.
   */
  variant?: "bare" | "item-list";
}

function box(page: PDFPage, x: number, y: number, w: number, h: number) {
  page.drawRectangle({ x, y, width: w, height: h, borderColor: INK, borderWidth: 0.8 });
}

function fit(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}…`, size) > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

/** Số dòng sản phẩm vừa trang đầu của tem TikTok mẫu — dòng thứ 5 trở đi sang trang 2. */
export const FAKE_TIKTOK_ROWS_PAGE1 = 4;
/** Mép trên của bảng sản phẩm trên tem TikTok mẫu (pt, tính từ đáy trang). */
export const FAKE_TIKTOK_TABLE_TOP = 132;
/** Ô "Nội dung hàng" trên tem Lazada mẫu: mép trên (pt, tính từ đáy trang) và chiều cao. */
export const FAKE_CONTENT_BOX_TOP = A6_HEIGHT - 8 - 20 - 44 - 20 - 118;
export const FAKE_CONTENT_BOX_HEIGHT = 96;

/**
 * Số đo của tem Shopee mẫu (pt, gốc DƯỚI-TRÁI) = số ĐO ĐƯỢC trên tem SPX Express thật của 3 gian
 * (10/12/2026, docs CHU-THICH-VAN-DON mục 10.18 + 10.20; chú thích đầy đủ ở config/label-molds.ts).
 * Chữ trên tem mẫu là chữ giả; cỡ chữ ở vài chỗ nhỏ hơn tem thật cho vừa phông Roboto.
 */
export const FAKE_SPX = {
  /** Hai nét kẻ của ô "Nội dung hàng" chạy từ `left` tới `right`. */
  left: 9.7,
  right: 287.3,
  top: 415.7,
  bottom: 5.0,
  headerBottom: 352.1,
  addressBottom: 279.5,
  goodsTop: 251.8,
  goodsBottom: 102.2,
  barcode: { left: 136.9, bottom: 385.4, right: 282.8, top: 413.1 },
  qr: { left: 214.7, bottom: 182.6, right: 285.8, top: 250.7 },
  noteTop: 128.8,
  signature: { left: 148.5, bottom: 50.6, right: 282.4, top: 89.5 },
  /** Đường chân chữ của số tiền thu — kiểu "Chèn đuôi phiếu" phải nằm DƯỚI dòng này. */
  codBaseline: 58.5,
  footerRule: 31.1,
} as const;

/** Ô vuông đen-trắng trông như mã QR (không mang dữ liệu) — suy từ mã vận đơn để mỗi đơn một hình. */
function drawFakeQr(page: PDFPage, seed: string, left: number, bottom: number, size: number) {
  const n = 25;
  const cell = size / n;
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const finder = (r: number, c: number) => {
    const inBox = (r0: number, c0: number) => r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7;
    const ring = (r0: number, c0: number) => {
      const dr = r - r0;
      const dc = c - c0;
      return dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
    };
    for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) if (inBox(r0, c0)) return ring(r0, c0);
    return null;
  };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      h = Math.imul(h ^ (r * 31 + c), 16777619);
      const dark = finder(r, c) ?? ((h >>> 13) & 1) === 1;
      if (dark) page.drawRectangle({ x: left + c * cell, y: bottom + size - (r + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: INK });
    }
  }
}

/**
 * Số đo nửa TRÊN của tem TikTok mẫu (pt, gốc DƯỚI-TRÁI) = số ĐO ĐƯỢC trên tem TikTok thật, dịch vụ
 * Standard shipping (nhiều đơn nhất 3 ngày gần đây), hai gian giống hệt nhau (10/12/2026, docs
 * CHU-THICH-VAN-DON mục 10.23). Tem của dịch vụ / hãng khác có bố cục khác. Phần tem của sàn kết
 * thúc ở nét kẻ `bottom`; bên dưới là phiếu đóng gói (bảng sản phẩm) — chỗ Hubsell in chú thích.
 */
export const FAKE_TIKTOK = {
  left: 14.5,
  right: 280.5,
  top: 396.3,
  bottom: 135.7,
  /** Ô đen ở góc trên-phải (tem mẫu ghi "MẪU THỬ" vào đây). */
  headBlock: { left: 193.6, bottom: 396.3, right: 280.0, top: 415.0 },
  sideBlock: { left: 14.7, bottom: 362.7, right: 26.9, top: 396.1 },
  barcode: { left: 46.6, bottom: 362.5, right: 253.3, top: 392.6 },
  trackingBaseline: 341.2,
  trackingRule: 339.0,
  senderRule: 322.9,
  /** Cột mã phân tuyến bên phải: mép trái + ba nét kẻ ngang + đường chân chữ của ba mã. */
  routeLeft: 188.3,
  routeRules: [301.9, 278.6, 257.8],
  routeBaselines: [304.5, 284.3, 261.0],
  /** Mã QR lớn trong cột phải. */
  qr: { left: 203.7, bottom: 192.5, size: 62.6 },
  footTop: 188.2,
  /** Mã QR nhỏ ở góc dưới-trái. */
  smallQr: { left: 17.4, bottom: 143.4, size: 41.9 },
  footSplits: [61.9, 142.5],
  footRightRule: 157.4,
} as const;

function drawTikTokTop(page: PDFPage, input: FakeLabelInput, regular: PDFFont, bold: PDFFont) {
  const G = FAKE_TIKTOK;
  const hline = (y: number, x1: number = G.left, x2: number = G.right) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.8 });
  const vline = (x: number, y1: number, y2: number) => page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: 0.8 });
  const white = rgb(1, 1, 1);

  // Đầu tem: logo sàn · logo hãng · ô đen.
  page.drawText("TikTok Shop", { x: 22.8, y: 400.5, size: 11, font: bold });
  page.drawText(fit(input.carrierName, bold, 9, 66), { x: 123.3, y: 401, size: 9, font: bold });
  const hb = G.headBlock;
  page.drawRectangle({ x: hb.left, y: hb.bottom, width: hb.right - hb.left, height: hb.top - hb.bottom, color: INK });
  const tag = "MẪU THỬ";
  page.drawText(tag, { x: hb.left + (hb.right - hb.left - bold.widthOfTextAtSize(tag, 9)) / 2, y: hb.bottom + 6, size: 9, font: bold, color: white });

  box(page, G.left, G.bottom, G.right - G.left, G.top - G.bottom);
  const sb = G.sideBlock;
  page.drawRectangle({ x: sb.left, y: sb.bottom, width: sb.right - sb.left, height: sb.top - sb.bottom, color: INK });
  page.drawText("COD", { x: 29.5, y: 388.9, size: 6, font: bold });
  drawBarcode(page, input.trackingCode, G.barcode.left, G.barcode.top, G.barcode.right - G.barcode.left, G.barcode.top - G.barcode.bottom);
  const tw = bold.widthOfTextAtSize(input.trackingCode, 17);
  page.drawText(input.trackingCode, { x: (G.left + G.right - tw) / 2, y: G.trackingBaseline + 1.5, size: 17, font: bold });
  hline(G.trackingRule);
  page.drawText(`Người gửi: ${fit(input.shopName, regular, 6.5, 200)}`, { x: 17.9, y: 328.5, size: 6.5, font: regular });
  hline(G.senderRule);

  // Người nhận (trái) + cột mã phân tuyến và mã QR lớn (phải).
  vline(G.routeLeft, G.senderRule, G.footTop);
  for (const y of G.routeRules) hline(y, G.routeLeft);
  for (const [i, code] of ["420", "C226A02", "006"].entries()) {
    page.drawText(code, { x: G.routeLeft + (G.right - G.routeLeft - bold.widthOfTextAtSize(code, 14)) / 2, y: G.routeBaselines[i] + 1.5, size: 14, font: bold });
  }
  page.drawText("Người nhận", { x: 17.9, y: 311.8, size: 5.7, font: regular });
  page.drawText("n****m", { x: 50.6, y: 307.2, size: 12.8, font: bold });
  page.drawText("(+84)36*****94", { x: 50.6, y: 294.5, size: 7.5, font: regular });
  page.drawText("Số 6* ngõ 1*, P******* D** T**,", { x: 17.9, y: 265.2, size: 9.5, font: bold });
  page.drawText("N*** B***", { x: 17.9, y: 252.5, size: 9.5, font: bold });
  drawFakeQr(page, input.trackingCode, G.qr.left, G.qr.bottom, G.qr.size);

  // Dải đáy tem: mã QR nhỏ · thông tin giao · khối lượng + mã đơn.
  hline(G.footTop);
  for (const x of G.footSplits) vline(x, G.footTop, G.bottom);
  drawFakeQr(page, `${input.trackingCode}#2`, G.smallQr.left, G.smallQr.bottom, G.smallQr.size);
  page.drawText("(Thông tin giao hàng", { x: 63.6, y: 165.1, size: 5.5, font: regular });
  page.drawText("của hãng — tem mẫu)", { x: 63.6, y: 156.3, size: 5.5, font: regular });
  page.drawText("Khối lượng: 1.300 g", { x: 147.3, y: 180.3, size: 6.5, font: regular });
  page.drawText(fit(`Order ID: ${input.orderCode}`, regular, 6.5, 128), { x: 147.7, y: 170.2, size: 6.5, font: regular });
  hline(G.footRightRule, G.footSplits[1]);
}

function drawSpxLabel(page: PDFPage, input: FakeLabelInput, regular: PDFFont, bold: PDFFont) {
  const G = FAKE_SPX;
  const hline = (y: number, x1: number = G.left, x2 = 288.8) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.8 });
  const vline = (x: number, y1: number, y2: number) => page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: 0.8 });
  const centered = (text: string, font: PDFFont, size: number, x1: number, x2: number, y: number) =>
    page.drawText(text, { x: x1 + (x2 - x1 - font.widthOfTextAtSize(text, size)) / 2, y, size, font });
  page.drawRectangle({ x: 9.2, y: G.bottom, width: 279.4, height: G.top - G.bottom, borderColor: INK, borderWidth: 1 });

  // Dải đầu: logo sàn, logo hãng, mã vạch, mã vận đơn, mã đơn hàng.
  page.drawText("Shopee", { x: 30, y: 391, size: 22, font: bold });
  page.drawText("SPX", { x: 37, y: 357.5, size: 30, font: bold });
  drawBarcode(page, input.trackingCode, G.barcode.left, G.barcode.top, G.barcode.right - G.barcode.left, G.barcode.top - G.barcode.bottom);
  page.drawText(fit(`Mã vận đơn: ${input.trackingCode}`, bold, 7.5, 140), { x: 141.4, y: 371.9, size: 7.5, font: bold });
  page.drawText(fit(`Mã đơn hàng: ${input.orderCode}`, regular, 7.5, 112), { x: 140.4, y: 359.2, size: 7.5, font: regular });
  page.drawRectangle({ x: 256, y: 355.5, width: 30, height: 9, color: INK });
  page.drawText("MẪU THỬ", { x: 258, y: 358, size: 5.5, font: bold, color: rgb(1, 1, 1) });
  hline(G.headerBottom);

  // Từ / Đến.
  vline(148.5, G.addressBottom, G.headerBottom);
  page.drawText("Từ:", { x: 11.3, y: 344.2, size: 7.5, font: bold });
  page.drawText(fit(input.shopName, bold, 7.5, 132), { x: 11.3, y: 333.8, size: 7.5, font: bold });
  page.drawText("Hẻm 9*, đường T*** N***, Xã N** B*,", { x: 11.3, y: 326.3, size: 7, font: regular });
  page.drawText("Thành phố H* C** M***", { x: 11.3, y: 318.8, size: 7, font: regular });
  page.drawText("Đến:", { x: 151.3, y: 344.2, size: 7.5, font: bold });
  page.drawText("n****m", { x: 151.3, y: 333.8, size: 7.5, font: bold });
  page.drawText("Số 6* ngõ 1*, P******* D** T**,", { x: 151.3, y: 326.3, size: 7, font: regular });
  page.drawText("Phường T** M*, Quận H*** M**,", { x: 151.3, y: 318.8, size: 7, font: regular });
  page.drawText("Thành phố H* N**", { x: 151.3, y: 311.3, size: 7, font: regular });
  hline(G.addressBottom);

  // Hàng mã phân tuyến.
  vline(205, G.goodsTop, G.addressBottom);
  centered("HN-21-08-HN03-N", bold, 17.2, G.left, 205, 260.4);
  centered("HN - 01", bold, 14, 205, 288.8, 261);
  hline(G.goodsTop, G.left, G.right);

  // Ô "Nội dung hàng": danh sách của sàn + dòng lưu ý ở cột trái, QR + mã phụ + ngày đặt ở cột phải.
  const total = input.items.reduce((s, i) => s + i.quantity, 0);
  page.drawText(`Nội dung hàng (Tổng SL sản phẩm: ${total})`, { x: 11.3, y: 242.5, size: 7, font: bold });
  let yy = 230.5;
  for (const [i, it] of input.items.slice(0, 13).entries()) {
    const line = `${i + 1}. ${it.name}${it.variant ? `, ${it.variant}` : ""}, SL: ${it.quantity}`;
    page.drawText(fit(line, regular, 6.8, 194), { x: 11.3, y: yy, size: 6.8, font: regular });
    yy -= 7.5;
  }
  // Khung ảnh QR trên tem thật rộng 71,1 × cao 68,1 → ô QR vuông cạnh 68,1, canh giữa theo bề ngang.
  const qrSize = G.qr.top - G.qr.bottom;
  drawFakeQr(page, input.trackingCode, G.qr.left + (G.qr.right - G.qr.left - qrSize) / 2, G.qr.bottom, qrSize);
  centered("HCA-51-13-", bold, 12, G.qr.left, G.qr.right, 165.4);
  centered("8PX-N", bold, 12, G.qr.left, G.qr.right, 153.5);
  page.drawText("Ngày đặt hàng:", { x: 214.7, y: 137.8, size: 7.5, font: regular });
  centered("08-12-2026", bold, 11, G.qr.left, G.qr.right, 122.8);
  centered("23:34", bold, 11, G.qr.left, G.qr.right, 110.8);
  for (const [i, line] of [
    "Người gửi cam kết hàng hóa có đủ hóa đơn, chứng từ theo quy định và",
    "chịu trách nhiệm về nội dung hàng hóa. Kiểm tra tên sản phẩm và đối",
    "chiếu Mã vận đơn / Mã đơn hàng trên ứng dụng trước khi nhận hàng",
    "(dòng lưu ý của sàn trên tem mẫu).",
  ].entries()) {
    page.drawText(fit(line, regular, 5.6, 196), { x: 11.3, y: 122.8 - i * 6, size: 5.6, font: regular });
  }
  hline(G.goodsBottom, G.left, G.right);

  // Đuôi phiếu: tiền thu, khối lượng, ô chữ ký người nhận, chỉ dẫn giao hàng, chân tem của hãng.
  const S = G.signature;
  page.drawText("Tiền thu Người nhận:", { x: 12.7, y: 93.6, size: 7.5, font: regular });
  page.drawText("Khối lượng tối đa: 1.300 g", { x: 151, y: 93.6, size: 7.5, font: regular });
  centered("0 VND", bold, 17.2, 9.7, 145.8, G.codBaseline);
  box(page, S.left, S.bottom, S.right - S.left, S.top - S.bottom);
  centered("Chữ ký người nhận", bold, 7.5, S.left, S.right, 82.4);
  centered("Xác nhận hàng nguyên vẹn, không", regular, 6.5, S.left, S.right, 73.4);
  centered("móp/méo, bể/vỡ", regular, 6.5, S.left, S.right, 65.9);
  page.drawText("Chỉ dẫn giao hàng: Không đồng kiểm; Chuyển hoàn sau 3 lần phát; Lưu kho tối đa 5 ngày", {
    x: 11.3,
    y: 41.2,
    size: 6.3,
    font: bold,
  });
  hline(G.footerRule, G.left, G.right);
  centered("(Chân tem của hãng: tuyển dụng, tổng đài — tem mẫu)", regular, 7, G.left, G.right, 15.8);
}

/**
 * Số đo của tem Shopee · SPX Instant (HỎA TỐC) mẫu (pt, gốc DƯỚI-TRÁI) = số ĐO ĐƯỢC trên 12 tem thật đã in của 4 gian
 * (20/12/2026, nhật ký CHU-THICH-VAN-DON mục 10.52; chú thích đầy đủ ở config/label-molds.ts). Khác tem SPX Express:
 * không có hàng mã phân tuyến, không có ba dòng chân tem; ô chữ ký xuống sát đáy, dòng chỉ dẫn giao hàng ở góc dưới-trái.
 */
export const FAKE_INSTANT = {
  frame: { left: 3.7, bottom: 8.3, right: 291.8, top: 415.3 },
  headerBottom: 355.1,
  addressBottom: 284.8,
  goodsHeadTop: 269.0,
  goodsTop: 256.3,
  goodsBottom: 98.5,
  /** Nét kẻ dọc giữa danh sách hàng và cột mã QR. */
  goodsRight: 211.0,
  barcode: { left: 136.9, bottom: 377.9, right: 282.8, top: 403.3 },
  qr: { left: 216.2, bottom: 181.9, right: 287.3, top: 252.2 },
  qrBoxBottom: 177.8,
  /** Dòng hàng đầu của sàn (đường chân chữ) và khoảng cách dòng. */
  itemBaseline: 249.2,
  itemPitch: 7.5,
  /** Ba dòng lưu ý của sàn ở đáy ô hàng hóa (đường chân chữ, cỡ 6,9). */
  noteBaselines: [115.3, 108.6, 101.8],
  signature: { left: 141.8, bottom: 17.7, right: 283.9, top: 86.5 },
  codLabelBaseline: 88.4,
  codBaseline: 67.4,
  instructionBaseline: 10.6,
} as const;

/** Đơn giao bằng dịch vụ hỏa tốc của SPX (tem bố cục riêng) — so tên hãng bỏ dấu, bỏ hoa thường. */
export function isSpxInstantCarrier(carrierName: string | null | undefined): boolean {
  return /spx\s*instant/i.test(carrierName ?? "");
}

/** Ngắt một dòng dài thành nhiều dòng theo bề rộng (tem thật của sàn tự xuống dòng tên sản phẩm). */
function wrapText(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
    else {
      out.push(line);
      line = word;
      if (out.length === maxLines) return out;
    }
  }
  if (line) out.push(line);
  return out.slice(0, maxLines);
}

function drawSpxInstantLabel(page: PDFPage, input: FakeLabelInput, regular: PDFFont, bold: PDFFont) {
  const G = FAKE_INSTANT;
  const F = G.frame;
  const line = (x1: number, y1: number, x2: number, y2: number, dash?: number[]) =>
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.6, ...(dash ? { dashArray: dash } : {}) });
  const centered = (text: string, font: PDFFont, size: number, x1: number, x2: number, y: number) =>
    page.drawText(text, { x: x1 + (x2 - x1 - font.widthOfTextAtSize(text, size)) / 2, y, size, font });
  page.drawRectangle({ x: F.left, y: F.bottom, width: F.right - F.left, height: F.top - F.bottom, borderColor: INK, borderWidth: 1 });

  // Dải đầu: logo sàn + logo hãng, "Hỏa Tốc", mã vạch, mã đơn hàng (tem hỏa tốc không in mã vận đơn).
  page.drawText("Shopee", { x: 27, y: 391, size: 21, font: bold });
  page.drawText("SPX", { x: 16, y: 360.5, size: 28, font: bold });
  page.drawText("Hỏa Tốc", { x: 86, y: 368.9, size: 10.5, font: bold });
  drawBarcode(page, input.trackingCode, G.barcode.left, G.barcode.top, G.barcode.right - G.barcode.left, G.barcode.top - G.barcode.bottom);
  page.drawText(fit(`Mã đơn hàng: ${input.orderCode}`, bold, 9, 150), { x: 134, y: 368.9, size: 9, font: bold });
  page.drawRectangle({ x: 258, y: 404.5, width: 30, height: 9, color: INK });
  page.drawText("MẪU THỬ", { x: 260, y: 407, size: 5.5, font: bold, color: rgb(1, 1, 1) });
  line(3.0, G.headerBottom, 289.5, G.headerBottom, [3, 2]);

  // Từ / Đến.
  line(144.8, G.addressBottom, 144.8, G.headerBottom, [3, 2]);
  page.drawText("Từ:", { x: 8.5, y: 348.0, size: 7.5, font: bold });
  page.drawText(fit(input.shopName, regular, 7.5, 132), { x: 8.5, y: 339.7, size: 7.5, font: regular });
  page.drawText("Hẻm 9*, đường T*** N***, Xã N** B*,", { x: 8.5, y: 327.8, size: 7, font: regular });
  page.drawText("Thành phố H* C** M***", { x: 8.5, y: 320.3, size: 7, font: regular });
  page.drawText("Đến:", { x: 148.4, y: 348.0, size: 7.5, font: bold });
  page.drawText("X*** N***", { x: 148.4, y: 339.7, size: 7.5, font: regular });
  page.drawText("4**/6*, Đường 3 T**** 2, Phường H** H***,", { x: 148.4, y: 324.0, size: 7, font: regular });
  page.drawText("Thành phố H* C** M***", { x: 148.4, y: 316.5, size: 7, font: regular });
  line(3.0, G.addressBottom, 289.5, G.addressBottom, [3, 2]);
  line(3.0, G.goodsHeadTop, 289.5, G.goodsHeadTop, [3, 2]);

  // Ô "Nội dung hàng": danh sách của sàn (tự xuống dòng) + ba dòng lưu ý ở cột trái, mã QR ở cột phải.
  const total = input.items.reduce((s, i) => s + i.quantity, 0);
  page.drawText(`Nội dung hàng (Tổng SL sản phẩm: ${total})`, { x: 8.5, y: 261.2, size: 7.5, font: bold });
  line(3.0, G.goodsTop, G.goodsRight, G.goodsTop, [3, 2]);
  line(213.2, G.goodsTop, 291.0, G.goodsTop, [3, 2]);
  line(G.goodsRight, G.goodsBottom, G.goodsRight, G.goodsTop, [3, 2]);
  let yy: number = G.itemBaseline;
  // Sàn in tối đa 17 dòng (dòng thứ 18 sẽ đè lên dòng lưu ý).
  const floor = G.itemBaseline - 16 * G.itemPitch;
  for (const [i, it] of input.items.entries()) {
    const text = `${i + 1}. ${it.name}${it.variant ? `,${it.variant}` : ""},SL: ${it.quantity}`;
    for (const part of wrapText(text, regular, 7, 198, 3)) {
      if (yy < floor - 0.01) break;
      page.drawText(part, { x: 8.5, y: yy, size: 7, font: regular });
      yy -= G.itemPitch;
    }
  }
  const qrSize = G.qr.top - G.qr.bottom;
  drawFakeQr(page, input.trackingCode, G.qr.left + (G.qr.right - G.qr.left - qrSize) / 2, G.qr.bottom, qrSize);
  line(213.2, G.qrBoxBottom, 291.0, G.qrBoxBottom, [3, 2]);
  for (const [i, text] of [
    "Kiểm tra tên sản phẩm và đối chiếu Mã vận đơn/Mã đơn hàng",
    "trên ứng dụng Shopee trước khi nhận hàng (Lưu ý: Một số sản",
    "phẩm có thể bị ẩn do danh sách quá dài).",
  ].entries()) {
    page.drawText(fit(text, regular, 6.4, 198), { x: 9.9, y: G.noteBaselines[i], size: 6.4, font: regular });
  }
  line(3.0, G.goodsBottom, G.goodsRight, G.goodsBottom, [3, 2]);
  line(214.7, G.goodsBottom, 291.0, G.goodsBottom, [3, 2]);

  // Đuôi phiếu: tiền thu (cột trái), khối lượng + ô chữ ký (cột phải), chỉ dẫn giao hàng ở góc dưới-trái.
  const S = G.signature;
  page.drawText("Tiền thu Người nhận:", { x: 8.5, y: G.codLabelBaseline, size: 8.2, font: regular });
  page.drawText("Khối lượng tối đa: 30,000 g", { x: 168.8, y: 90.6, size: 7.5, font: regular });
  centered("0 VND", bold, 16.5, F.left, S.left, G.codBaseline);
  page.drawRectangle({ x: S.left, y: S.bottom, width: S.right - S.left, height: S.top - S.bottom, borderColor: INK, borderWidth: 0.6 });
  centered("Chữ ký người nhận", bold, 7.5, S.left, S.right, 78.6);
  centered("Xác nhận hàng nguyên vẹn, không móp/méo,", regular, 6.6, S.left, S.right, 67.4);
  centered("bể/vỡ", regular, 6.6, S.left, S.right, 59.2);
  page.drawText("Chỉ dẫn giao hàng: Không đồng kiểm.", { x: 7.1, y: G.instructionBaseline, size: 7.3, font: bold });
}

export async function buildFakeLabelPdf(input: FakeLabelInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = loadFonts();
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  const M = 8;
  const W = A6_WIDTH - M * 2;

  const page = doc.addPage([A6_WIDTH, A6_HEIGHT]);
  if (input.platform === "SHOPEE") {
    if (isSpxInstantCarrier(input.carrierName)) drawSpxInstantLabel(page, input, regular, bold);
    else drawSpxLabel(page, input, regular, bold);
    return doc.save();
  }
  let y = A6_HEIGHT - M;
  if (input.platform === "TIKTOK") drawTikTokTop(page, input, regular, bold);
  else {

  // Tem Lazada (minh họa chung) — đầu tem: sàn · hãng · dịch vụ
  const platformLabel = "Lazada";
  page.drawText(platformLabel, { x: M + 2, y: y - 12, size: 11, font: bold });
  page.drawText(fit(input.carrierName, bold, 11, 110), { x: M + 96, y: y - 12, size: 11, font: bold });
  page.drawRectangle({ x: A6_WIDTH - M - 78, y: y - 16, width: 78, height: 15, color: INK });
  page.drawText("MẪU THỬ", { x: A6_WIDTH - M - 62, y: y - 12, size: 9, font: bold, color: rgb(1, 1, 1) });
  y -= 20;

  drawBarcode(page, input.trackingCode, M, y, W, 40);
  y -= 44;
  const tw = bold.widthOfTextAtSize(input.trackingCode, 15);
  page.drawText(input.trackingCode, { x: M + (W - tw) / 2, y: y - 13, size: 15, font: bold });
  y -= 20;

  // Khối người gửi / người nhận / mã phân tuyến
  const blockH = 118;
  box(page, M, y - blockH, W, blockH);
  page.drawLine({ start: { x: M + W * 0.62, y }, end: { x: M + W * 0.62, y: y - blockH }, thickness: 0.8 });
  page.drawText(`Người gửi: ${fit(input.shopName, regular, 7, 120)}`, { x: M + 4, y: y - 11, size: 7, font: regular });
  page.drawText("Người nhận", { x: M + 4, y: y - 26, size: 6, font: regular });
  page.drawText("n****m", { x: M + 44, y: y - 28, size: 11, font: bold });
  page.drawText("(+84)36*****94", { x: M + 44, y: y - 41, size: 7.5, font: regular });
  page.drawText("Số 6* ngõ 1*, P******* D** T**,", { x: M + 4, y: y - 58, size: 8.5, font: bold });
  page.drawText("N*** B***", { x: M + 4, y: y - 70, size: 8.5, font: bold });
  page.drawText(`Order ID: ${input.orderCode}`, { x: M + 4, y: y - 108, size: 6, font: regular });
  for (const [i, code] of ["420", "C226A02", "006"].entries()) {
    page.drawText(code, { x: M + W * 0.62 + 8, y: y - 20 - i * 22, size: 15, font: bold });
  }
  y -= blockH;
  }

  if (input.platform === "TIKTOK" && input.variant === "bare") {
    // Tem trần: dừng ở khối người nhận, phần còn lại của trang để trống.
  } else if (input.platform === "TIKTOK") {
    // Bảng sản phẩm của sàn ở nửa dưới — dài thì tràn sang trang 2 ("in sang 2 tờ").
    const total = input.items.reduce((s, i) => s + i.quantity, 0);
    const rowH = 26;
    const drawRows = (p: PDFPage, top: number, rows: FakeLabelInput["items"], withHeader: boolean) => {
      let yy = top;
      if (withHeader) {
        box(p, M, yy - 14, W, 14);
        p.drawLine({ start: { x: M + 20, y: yy }, end: { x: M + 20, y: yy - 14 }, thickness: 0.8 });
        p.drawText(String(total), { x: M + 6, y: yy - 10, size: 7, font: regular });
        const head = `Tổng ${input.items.length} mặt hàng`;
        p.drawText(head, { x: M + 20 + (W - 20 - regular.widthOfTextAtSize(head, 7)) / 2, y: yy - 10, size: 7, font: regular });
        yy -= 14;
      }
      for (const it of rows) {
        box(p, M, yy - rowH, W, rowH);
        p.drawLine({ start: { x: M + 20, y: yy }, end: { x: M + 20, y: yy - rowH }, thickness: 0.8 });
        p.drawText(String(it.quantity), { x: M + 6, y: yy - 15, size: 9, font: bold });
        const variant = it.variant ?? "Default";
        p.drawText(fit(variant, bold, 6.5, W - 28), { x: M + 24, y: yy - 10, size: 6.5, font: bold });
        p.drawText(fit(it.name, regular, 6.5, W - 28), { x: M + 24, y: yy - 20, size: 6.5, font: regular });
        yy -= rowH;
      }
    };
    // Bảng luôn bắt đầu ở FAKE_TIKTOK_TABLE_TOP để test có mốc cố định.
    drawRows(page, FAKE_TIKTOK_TABLE_TOP, input.items.slice(0, FAKE_TIKTOK_ROWS_PAGE1), true);
    const rest = input.items.slice(FAKE_TIKTOK_ROWS_PAGE1);
    for (let i = 0; i < rest.length; i += 14) {
      const p2 = doc.addPage([A6_WIDTH, A6_HEIGHT]);
      drawRows(p2, A6_HEIGHT - M, rest.slice(i, i + 14), false);
    }
  } else {
    // Lazada: ô "Nội dung hàng" ở giữa, dòng tiền thu + chữ ký ở đáy.
    const total = input.items.reduce((s, i) => s + i.quantity, 0);
    const contentH = FAKE_CONTENT_BOX_HEIGHT;
    box(page, M, y - contentH, W, contentH);
    page.drawText(`Nội dung hàng (Tổng SL sản phẩm: ${total})`, { x: M + 4, y: y - 10, size: 7, font: bold });
    let yy = y - 21;
    for (const [i, it] of input.items.slice(0, 7).entries()) {
      const line = `${i + 1}. ${it.name}${it.variant ? `, ${it.variant}` : ""}, SL: ${it.quantity}`;
      page.drawText(fit(line, regular, 6.5, W - 10), { x: M + 4, y: yy, size: 6.5, font: regular });
      yy -= 10;
    }
    if (input.items.length > 7) {
      page.drawText(`… và ${input.items.length - 7} sản phẩm khác`, { x: M + 4, y: yy, size: 6.5, font: regular });
    }
    y -= contentH;
    box(page, M, M, W, y - M);
    page.drawText("Tiền thu Người nhận:", { x: M + 4, y: y - 14, size: 7.5, font: regular });
    page.drawText("0 VND", { x: M + 4, y: y - 32, size: 15, font: bold });
    page.drawText("Chữ ký người nhận", { x: M + W * 0.62, y: y - 14, size: 7, font: regular });
    if (input.variant === "item-list") {
      const rows = 30;
      for (let i = 0; i < Math.max(1, input.items.length); i += rows) {
        const p2 = doc.addPage([A6_WIDTH, A6_HEIGHT]);
        let yy = A6_HEIGHT - M - 12;
        p2.drawText(`Danh sách sản phẩm - ${input.orderCode}`, { x: M + 4, y: yy, size: 8, font: bold });
        yy -= 14;
        for (const [k, it] of input.items.slice(i, i + rows).entries()) {
          const line = `${i + k + 1}. ${it.sku} - ${it.name}${it.variant ? `, ${it.variant}` : ""} x ${it.quantity}`;
          p2.drawText(fit(line, regular, 6.5, W - 10), { x: M + 4, y: yy, size: 6.5, font: regular });
          yy -= 11;
        }
      }
    }
  }

  return doc.save();
}
