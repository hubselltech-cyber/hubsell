// ============================================================
// DÀN TRANG — nội dung các khối + khung → danh sách lệnh vẽ. THUẦN HÀM: không pdf-lib,
// không database (test `layering.test.ts` chặn).
//
// Thứ tự trong khung, từ trên xuống: hàng dấu (N MÓN · HỎA TỐC · IN LẠI, giờ in canh phải)
// → bảng nhặt hàng → ghi chú → DÒNG NHẮN của shop ghim ở ĐÁY khung, tự xuống dòng (anh Trung
// 10/12/2026: dòng nhắn một dòng ở đầu khung bị cắt "…", nên đưa xuống đuôi; tem có chỗ riêng ở
// đuôi tờ phiếu thì dòng nhắn in ở đó — composeFooter). Bảng được ưu tiên chỗ: ghi chú giữ trước
// tối đa 2 dòng mỗi cái, bảng không vừa thì ghi chú lùi còn 1 dòng, vẫn không vừa mới báo TRÀN
// (`overflow`) — khi đó khung chỉ ghi "xem tờ kèm" và bảng đầy đủ nằm ở composeSheets().
//
// CÁCH ĐẶT theo dáng khung (`ZoneStyle`, anh Trung 10/12/2026: mẫu tờ phiếu đã sắp lại thì chỗ
// đặt chú thích cũng phải hợp từng mẫu):
//   "stack"  khung ô hàng hóa (Chuẩn): xếp chồng như trên — KHÔNG đổi so với bản đang chạy;
//   "strip"  dải ngang thấp ở đuôi phiếu: Ô SỐ MÓN lớn dựng ở mép trái cao hết dải, phần còn
//            lại xếp chồng bên phải → không mất một hàng cho dấu, bảng được trọn chiều cao;
//   "panel"  khung rộng của tem rút gọn: Ô SỐ MÓN lớn ở góc trên-phải (các dòng nằm ngang ô
//            đó tự thu hẹp), bảng thử chữ to trước, ghi chú chữ to hơn và có nét kẻ ngăn.
// ============================================================

import type { AsideContent, BadgeContent, BlockContent, LineContent, NoteContent, TableContent, TableRow } from "./content";
import { fitTable, rowsThatFit, ROW_EXTRA, SIZES_ONE_COL, SIZES_ONE_COL_ROOMY, type TableFit } from "./fit";
import { printable, truncateEnd, truncateStart, wrapText, type TextMeasurer } from "./measure";
import type { Composed, DrawOp, Frame, Ink } from "./ops";

const PAD = 4;
const GAP = 3;
const BADGE = { size: 8, height: 11.5, padX: 4, gap: 4 };
const ASIDE_SIZE = 6.5;
const LINE = { size: 8, height: 13 };
/** Dòng nhắn của shop: thử cỡ lớn trước; số dòng tối đa theo dáng khung. */
const MSG_SIZES = [8, 7.5, 7, 6.5, 6];
const msgLineHeight = (size: number) => size + 1.8;
const MSG_MAX_LINES: Record<"stack" | "strip" | "panel" | "notes", number> = { stack: 3, strip: 2, panel: 4, notes: 4 };
/** Ghi chú: thử cỡ lớn trước, không đủ chỗ thì co dần rồi mới cắt bằng "…". */
const NOTE_SIZES = [7, 6.5, 6, 5.5];
const noteLineHeight = (size: number) => size + 1.8;
const COL_GAP = 8;
/** Phần bề rộng một dòng dành cho vị trí kệ (còn lại cho mã / phân loại / tên). */
const LOCATION_SHARE = 0.6;
/** Mã người bán quá dài: chừa chỗ cho phân loại / tên đứng sau. */
const LEAD_PART_SHARE = 0.55;
/** Tờ kèm: cỡ chữ bảng khi phải chia nhiều tờ. */
const SHEET_PAGED_SIZE = 7;
const SHEET_NOTE_MAX_LINES = 8;

/** "notes" = khung GHI CHÚ riêng của mẫu khuyết: chỉ có ghi chú + dòng nhắn, chữ to hơn. */
export type ZoneStyle = "stack" | "strip" | "panel" | "notes";
/** Ô số món lớn. strip: cao hết dải, rộng `STRIP_BOX_W`; panel: ô cố định ở góc trên-phải. */
const STRIP_BOX_W = 32;
const PANEL_BOX = { w: 44, h: 34 };
const BOX_GAP = 6;
/** Ghi chú ở khung rộng: thử chữ to hơn trước. */
const NOTE_SIZES_ROOMY = [8, 7.5, ...NOTE_SIZES];
/**
 * Khung ghi chú riêng (mẫu khuyết): chữ lấy cỡ LỚN NHẤT mà mọi ghi chú + dòng nhắn in đủ trong khung — nội dung
 * ít thì chữ to, nhiều thì co dần (anh Trung 10/12: "sao chọn chú thích mà nó viết được có tí"). Trần 13 pt và
 * bước co là số tự chọn; sàn 5,5 pt bằng cỡ ghi chú nhỏ nhất của khung thường.
 */
const NOTE_SIZES_ZONE = [13, 12, 11, 10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5];
/**
 * Chân tem (dải thấp ~25 pt ở đuôi tờ phiếu) khi in GHI CHÚ của đơn: ghi chú ngắn thì chữ to cho người gói nhìn
 * thấy ngay (trần 15 pt — số tự chọn theo ảnh anh Trung gửi 10/12: ghi chú in chữ lớn ở đuôi tem), dài thì co dần.
 * Lề trên / dưới 1,2 pt, không nét ngăn, khối chữ canh giữa chiều cao: dải thấp phải dành hết chỗ cho chữ.
 */
const FOOTER_NOTES: NotesOpts = { sizes: [15, 14, ...NOTE_SIZES_ZONE], padY: 1.2, rule: false, center: true, strict: true };
/**
 * Ghi chú và dòng nhắn của shop chỉ in CHUNG ở chân tem khi chữ còn từ 7 pt (= cỡ ghi chú gốc của khung chính,
 * NOTE_SIZES[0]); phải co nhỏ hơn thì dòng nhắn nhường chỗ, về đáy khung chính, để ghi chú được chữ to hơn.
 */
const FOOTER_BOTH: NotesOpts = { ...FOOTER_NOTES, sizes: FOOTER_NOTES.sizes!.filter((size) => size >= NOTE_SIZES[0]) };

class Pen {
  readonly ops: DrawOp[] = [];
  text(x: number, y: number, text: string, size: number, bold: boolean, ink: Ink = "black") {
    if (text) this.ops.push({ op: "text", x, y, text, size, bold, ink });
  }
  rect(x: number, y: number, w: number, h: number, style: { fill?: Ink; stroke?: number }) {
    this.ops.push({ op: "rect", x, y, w, h, ...style });
  }
  line(x1: number, y1: number, x2: number, y2: number, width: number, ink: Ink = "black") {
    this.ops.push({ op: "line", x1, y1, x2, y2, width, ink });
  }
}

const isBadge = (c: BlockContent): c is BadgeContent => c.type === "badge";
const isAside = (c: BlockContent): c is AsideContent => c.type === "aside";
const isLine = (c: BlockContent): c is LineContent => c.type === "line";
const isTable = (c: BlockContent): c is TableContent => c.type === "table";
const isNote = (c: BlockContent): c is NoteContent => c.type === "note";

// ---------- hàng dấu ----------

function badgeWidth(m: TextMeasurer, text: string): number {
  return m.width(text, BADGE.size, true) + BADGE.padX * 2;
}

/** Chọn bộ chữ vừa bề rộng: chữ đủ + giờ in → chữ rút gọn + giờ in → chữ rút gọn, bỏ giờ in. */
function pickBadgeTexts(m: TextMeasurer, badges: BadgeContent[], aside: string | null, width: number) {
  const full = badges.map((b) => printable(m, b.text, true));
  const short = badges.map((b) => printable(m, b.short ?? b.text, true));
  const variants = [
    { texts: full, aside },
    { texts: short, aside },
    { texts: short, aside: null },
  ];
  for (const v of variants) {
    const badgesW = v.texts.reduce((s, t) => s + badgeWidth(m, t), 0) + BADGE.gap * Math.max(0, v.texts.length - 1);
    const asideW = v.aside ? m.width(v.aside, ASIDE_SIZE, false) + (v.texts.length > 0 ? 6 : 0) : 0;
    if (badgesW + asideW <= width) return v;
  }
  return variants[2];
}

function drawBadgeRow(
  pen: Pen,
  m: TextMeasurer,
  badges: BadgeContent[],
  aside: string | null,
  x: number,
  y: number,
  width: number
): { droppedAside: boolean } {
  const picked = pickBadgeTexts(m, badges, aside, width);
  const baseline = y + BADGE.height - 3.2;
  let cursor = x;
  for (const [i, raw] of picked.texts.entries()) {
    const room = x + width - cursor;
    if (room < 24) break;
    const text = truncateEnd(m, raw, BADGE.size, true, room - BADGE.padX * 2);
    if (!text) break;
    const w = badgeWidth(m, text);
    const solid = badges[i].style === "solid";
    pen.rect(cursor, y, w, BADGE.height, solid ? { fill: "black" } : { stroke: 0.8 });
    pen.text(cursor + BADGE.padX, baseline, text, BADGE.size, true, solid ? "white" : "black");
    cursor += w + BADGE.gap;
  }
  if (picked.aside) {
    pen.text(x + width - m.width(picked.aside, ASIDE_SIZE, false), baseline, picked.aside, ASIDE_SIZE, false);
  }
  return { droppedAside: Boolean(aside) && !picked.aside };
}

function drawBoxedLine(pen: Pen, m: TextMeasurer, text: string, x: number, y: number, width: number) {
  pen.rect(x, y, width, LINE.height, { stroke: 0.6 });
  pen.text(
    x + 4,
    y + LINE.height - 3.6,
    truncateEnd(m, printable(m, text, true), LINE.size, true, width - 8),
    LINE.size,
    true
  );
}

// ---------- dòng nhắn của shop (xuống dòng được) ----------

interface MsgPrep {
  lines: string[];
  size: number;
  truncated: boolean;
}

/** Xuống dòng theo bề rộng, GIỮ chỗ shop tự xuống dòng ("\n"). Hết số dòng thì dòng cuối kết bằng "…". */
function wrapParagraphs(
  m: TextMeasurer,
  text: string,
  size: number,
  width: number | ((line: number) => number),
  maxLines: number
): { lines: string[]; truncated: boolean } {
  const widthAt = typeof width === "number" ? () => width : width;
  const paragraphs = text.split("\n").map((p) => p.trim()).filter(Boolean);
  const lines: string[] = [];
  for (const [i, para] of paragraphs.entries()) {
    const room = maxLines - lines.length;
    if (room <= 0) break;
    const done = lines.length;
    const w = wrapText(m, para, size, true, (k) => widthAt(done + k), room);
    lines.push(...w.lines);
    const more = i < paragraphs.length - 1;
    if (w.truncated || (more && lines.length >= maxLines)) {
      const last = lines.length - 1;
      if (!lines[last].endsWith("…")) lines[last] = truncateEnd(m, `${lines[last]} …`, size, true, widthAt(last)).replace(/\s*…?$/, "…");
      return { lines, truncated: true };
    }
  }
  return { lines, truncated: false };
}

/** Cỡ chữ lớn nhất in ĐỦ dòng nhắn trong `maxLines` dòng (và `maxHeight` nếu có); không cỡ nào đủ → cỡ nhỏ nhất, cắt "…". */
function prepMessage(m: TextMeasurer, text: string, width: number, maxLines: number, maxHeight = Infinity): MsgPrep {
  const clean = text.split("\n").map((p) => printable(m, p, true)).join("\n");
  let last: MsgPrep = { lines: [], size: MSG_SIZES[0], truncated: false };
  for (const size of MSG_SIZES) {
    const fitLines = Math.max(1, Math.min(maxLines, Math.floor(maxHeight / msgLineHeight(size))));
    const w = wrapParagraphs(m, clean, size, width, fitLines);
    last = { lines: w.lines, size, truncated: w.truncated };
    if (!w.truncated) break;
  }
  return last;
}

/** Chiều cao ô dòng nhắn đóng khung (một dòng cỡ 8 = 13 pt, bằng ô một dòng trước đây). */
const messageBoxHeight = (p: MsgPrep) => p.lines.length * msgLineHeight(p.size) + 3.2;

/** Dòng nhắn ở đáy khung: MỘT nét kẻ mảnh phía trên rồi chữ đậm thẳng lề với bảng — không đóng hộp lồng trong khung. */
function drawMessageBox(pen: Pen, p: MsgPrep, x: number, y: number, width: number) {
  pen.line(x, y + 0.3, x + width, y + 0.3, 0.6);
  p.lines.forEach((line, i) => pen.text(x + 1.5, y + p.size + 2.2 + i * msgLineHeight(p.size), line, p.size, true));
}

// ---------- bảng nhặt hàng ----------

function drawRow(pen: Pen, m: TextMeasurer, row: TableRow, x: number, top: number, width: number, fit: TableFit) {
  const { size, rowHeight } = fit;
  const baseline = top + (rowHeight + size) / 2 - size * 0.22;
  // Ô số lượng ở CUỐI dòng (anh Trung 10/12/2026: "chuyển số lượng xuống cuối dòng của SKU"), có chữ
  // "x" để không lẫn với chữ phân loại đứng trước. Từ 2 trở lên in ĐẢO MÀU — người đóng hàng liếc là
  // thấy đơn lấy nhiều hơn một.
  const qty = `x${row.quantity}`;
  const qtyW = Math.max(size * 2.3, m.width(qty, size, true) + 5);
  const qtyX = x + width - qtyW;
  if (row.quantity > 1) pen.rect(qtyX, top + 0.8, qtyW, rowHeight - 1.6, { fill: "black" });
  pen.text(qtyX + (qtyW - m.width(qty, size, true)) / 2, baseline, qty, size, true, row.quantity > 1 ? "white" : "black");

  let cursor = x + 1.5;
  let right = qtyX - 4;
  const textStart = cursor;
  if (row.location) {
    const locSize = Math.max(5.5, size - 1);
    const loc = truncateStart(m, printable(m, row.location, false), locSize, false, (width - qtyW - 4) * LOCATION_SHARE);
    if (loc) {
      const locW = m.width(loc, locSize, false);
      pen.text(right - locW, baseline, loc, locSize, false);
      right -= locW + 5;
    }
  }
  for (const [i, part] of row.parts.entries()) {
    if (i > 0) {
      const sep = " · ";
      const sepW = m.width(sep, size, false);
      if (cursor + sepW >= right) break;
      pen.text(cursor, baseline, sep, size, false);
      cursor += sepW;
    }
    const isLast = i === row.parts.length - 1;
    const room = isLast ? right - cursor : Math.min(right - cursor, (right - textStart) * LEAD_PART_SHARE);
    const text = truncateEnd(m, printable(m, part.text, part.bold), size, part.bold, room);
    if (!text) break;
    pen.text(cursor, baseline, text, size, part.bold);
    cursor += m.width(text, size, part.bold);
  }
}

/** Vẽ bảng theo cột; trả chiều cao đã dùng. */
function drawTable(
  pen: Pen,
  m: TextMeasurer,
  rows: TableRow[],
  x: number,
  y: number,
  width: number,
  fit: TableFit,
  /** Mép phải được phép của một dòng có đỉnh ở `top` (ô số món chiếm góc trên-phải). */
  rightLimit: (top: number) => number = () => Infinity
): number {
  const perCol = fit.columns === 2 ? Math.ceil(rows.length / 2) : rows.length;
  const colW = fit.columns === 2 ? (width - COL_GAP) / 2 : width;
  rows.forEach((row, i) => {
    const col = fit.columns === 2 ? Math.floor(i / perCol) : 0;
    const idx = fit.columns === 2 ? i % perCol : i;
    const cx = x + col * (colW + COL_GAP);
    const top = y + idx * fit.rowHeight;
    // Đường kẻ mảnh giữa các dòng — mắt không trượt dòng khi nhặt hàng.
    const rowW = Math.min(cx + colW, rightLimit(top)) - cx;
    if (idx > 0) pen.line(cx, top, cx + rowW, top, 0.25, "gray");
    drawRow(pen, m, row, cx, top, rowW, fit);
  });
  const height = perCol * fit.rowHeight;
  if (fit.columns === 2) {
    const mid = x + colW + COL_GAP / 2;
    pen.line(mid, y, mid, y + height, 0.25, "gray");
  }
  return height;
}

// ---------- ghi chú ----------

interface NotesOpts {
  /** Các cỡ chữ thử lần lượt, lớn trước (mặc định NOTE_SIZES_ZONE). */
  sizes?: number[];
  /** Lề trên / dưới của chữ (mặc định PAD). Đặt số này = khung thấp: chỗ đo tới CHÂN CHỮ thật, không tính khoảng cách dòng. */
  padY?: number;
  /** Nét kẻ ngăn ghi chú với dòng nhắn (mặc định có). */
  rule?: boolean;
  /** Canh khối chữ giữa chiều cao khung (mặc định xếp từ đỉnh). */
  center?: boolean;
  /** Không cỡ nào in ĐỦ mọi thứ → trả null (người gọi tìm chỗ khác) thay vì cắt chữ. */
  strict?: boolean;
}

interface NotePrep {
  label: string;
  text: string;
  size: number;
  labelW: number;
  /** Số dòng cần để in đủ (chặn 20). */
  needed: number;
}

/** Ô số món lớn: nền đen, số to canh giữa, đơn vị nhỏ bên dưới. Số quá dài thì co chữ cho vừa ô. */
function drawCountBox(pen: Pen, m: TextMeasurer, big: NonNullable<BadgeContent["big"]>, x: number, y: number, w: number, h: number) {
  pen.rect(x, y, w, h, { fill: "black" });
  const unitSize = Math.min(7, h * 0.2);
  let size = Math.min(22, h * 0.56);
  while (size > 8 && m.width(big.value, size, true) > w - 6) size -= 1;
  const blockH = size * 0.74 + 2.5 + unitSize * 0.74;
  const numBase = y + (h - blockH) / 2 + size * 0.74;
  pen.text(x + (w - m.width(big.value, size, true)) / 2, numBase, big.value, size, true, "white");
  const unit = printable(m, big.unit, true);
  pen.text(x + (w - m.width(unit, unitSize, true)) / 2, numBase + 2.5 + unitSize * 0.74, unit, unitSize, true, "white");
}

function prepNote(m: TextMeasurer, note: NoteContent, width: number, size: number = NOTE_SIZES[0]): NotePrep {
  const label = `${printable(m, note.label, true)} `;
  const text = printable(m, note.text, false);
  const labelW = m.width(label, size, true);
  const needed = wrapText(m, text, size, false, (i) => (i === 0 ? width - labelW : width), 20).lines.length;
  return { label, text, size, labelW, needed: Math.max(1, needed) };
}

function drawNote(
  pen: Pen,
  m: TextMeasurer,
  note: NotePrep,
  x: number,
  y: number,
  width: number,
  maxLines: number
): { height: number; truncated: boolean } {
  const { size } = note;
  const lineHeight = noteLineHeight(size);
  const wrapped = wrapText(m, note.text, size, false, (i) => (i === 0 ? width - note.labelW : width), maxLines);
  pen.text(x, y + size, note.label, size, true);
  wrapped.lines.forEach((line, i) => {
    pen.text(i === 0 ? x + note.labelW : x, y + size + i * lineHeight, line, size, false);
  });
  return { height: Math.max(1, wrapped.lines.length) * lineHeight, truncated: wrapped.truncated };
}

// ---------- khung trên vận đơn ----------

/**
 * Khung GHI CHÚ riêng của mẫu khuyết: chỉ có ghi chú (lời nhắn người mua, ghi chú shop) và dòng nhắn của shop.
 * Xếp từ ĐỈNH khung xuống, cả khung dùng MỘT cỡ chữ = cỡ lớn nhất in đủ mọi thứ; dòng nhắn (chữ đậm) đứng sau ghi
 * chú, ngăn bằng một nét kẻ mảnh — không đóng ô nhỏ ở đáy. Không cỡ nào đủ: dùng cỡ nhỏ nhất, dòng nhắn lùi còn một
 * dòng (cắt "…") để nhường ghi chú, ghi chú còn thừa thì cắt "…".
 */
function composeNotes(contents: BlockContent[], frame: Frame, m: TextMeasurer): Composed {
  return layoutNotes(contents, frame, m, {})!;
}

function layoutNotes(contents: BlockContent[], frame: Frame, m: TextMeasurer, opts: NotesOpts): Composed | null {
  const pen = new Pen();
  const notch = frame.notch ?? null;
  if (notch) {
    // Khung khuyết góc trên-trái: phủ trắng hai mảnh, viền chạy theo đúng hình chữ L (góc khuyết là ô của tem).
    pen.rect(notch.width, 0, frame.width - notch.width, notch.height, { fill: "white" });
    pen.rect(0, notch.height, frame.width, frame.height - notch.height, { fill: "white" });
    const edge = (x1: number, y1: number, x2: number, y2: number) => pen.line(x1, y1, x2, y2, 0.8);
    edge(notch.width, 0, frame.width, 0);
    edge(frame.width, 0, frame.width, frame.height);
    edge(0, frame.height, frame.width, frame.height);
    edge(0, notch.height, 0, frame.height);
    edge(0, notch.height, notch.width, notch.height);
    edge(notch.width, 0, notch.width, notch.height);
  } else pen.rect(0, 0, frame.width, frame.height, { fill: "white", stroke: 0.8 });
  const padY = opts.padY ?? PAD;
  const sizes = opts.sizes ?? NOTE_SIZES_ZONE;
  const top = padY;
  const bottom = frame.height - padY;
  const right = frame.width - PAD;
  const framed = pen.ops.length;
  /** Lề trái của một dòng có đỉnh ở `y`: dòng nằm ngang góc khuyết thì né sang phải. */
  const leftAt = (y: number) => (notch && y < notch.height ? notch.width + PAD : PAD);
  /**
   * Góc khuyết: một dòng mà phần lớn thân chữ đã xuống DƯỚI đáy góc khuyết thì không để lưng chừng (thụt vào mà
   * không còn gì bên trái) — dời hẳn xuống dưới đáy góc khuyết, chạy trọn bề rộng. Khối chữ bên phải ô của tem và
   * khối chữ bên dưới tách bạch, lề thẳng.
   */
  const settle = (y: number, size: number) =>
    notch && y < notch.height + 2 && y + size * 0.6 >= notch.height ? notch.height + 2 : y;
  /** Đỉnh của dòng thứ k trong một đoạn bắt đầu ở `y0` (các dòng cách đều, trừ chỗ nhảy qua đáy góc khuyết). */
  const topsFrom = (y0: number, size: number, lh: number) => {
    const tops: number[] = [];
    return (k: number) => {
      while (tops.length <= k) tops.push(settle(tops.length === 0 ? y0 : tops[tops.length - 1] + lh, size));
      return tops[k];
    };
  };
  const rawNotes = contents.filter(isNote);
  const message = contents
    .filter(isLine)
    .map((l) => l.text.split("\n").map((p) => printable(m, p, true)).join("\n"))
    .join("\n");
  const hasMsg = message.trim().length > 0;
  const RULE = opts.rule === false ? 0 : 4;
  const ANY = 60;

  /** Xếp thử ở một cỡ chữ. `tight` = hết cỡ để co: dòng nhắn lùi còn một dòng, ghi chú thừa thì cắt. */
  const run = (size: number, tight: boolean) => {
    const lh = noteLineHeight(size);
    const draws: (() => void)[] = [];
    let y = top;
    let truncatedNotes = false;
    let msgTruncated = false;
    const notesBottom = tight && hasMsg && rawNotes.length > 0 ? bottom - RULE - lh : bottom;
    /** Số dòng còn xếp được từ `y0` tới `limit`. */
    const room = (topOf: (k: number) => number, limit: number) => {
      let n = 0;
      while (n < ANY && topOf(n) + lh <= limit + 1e-6) n++;
      return n;
    };
    rawNotes.forEach((note, i) => {
      const label = `${printable(m, note.label, true)} `;
      const text = printable(m, note.text, false);
      const labelW = m.width(label, size, true);
      const topOf = topsFrom(y, size, lh);
      let max = ANY;
      if (tight) {
        max = room(topOf, notesBottom) - (rawNotes.length - 1 - i);
        if (max <= 0) {
          truncatedNotes = true;
          return;
        }
      }
      const wrapped = wrapText(m, text, size, false, (k) => right - leftAt(topOf(k)) - (k === 0 ? labelW : 0), max);
      const count = Math.max(1, wrapped.lines.length);
      draws.push(() => {
        pen.text(leftAt(topOf(0)), topOf(0) + size, label, size, true);
        wrapped.lines.forEach((line, k) => pen.text(leftAt(topOf(k)) + (k === 0 ? labelW : 0), topOf(k) + size, line, size, false));
      });
      y = topOf(count - 1) + lh;
      truncatedNotes = truncatedNotes || wrapped.truncated;
    });
    if (hasMsg) {
      if (rawNotes.length > 0 && RULE > 0) {
        const ruleY = y + RULE / 2 - 0.5;
        const ruleX = leftAt(ruleY);
        draws.push(() => pen.line(ruleX, ruleY, right, ruleY, 0.6));
        y += RULE;
      }
      const topOf = topsFrom(y, size, lh);
      const max = tight ? (rawNotes.length > 0 ? 1 : Math.max(1, room(topOf, bottom))) : ANY;
      const wrapped = wrapParagraphs(m, message, size, (k) => right - leftAt(topOf(k)), max);
      draws.push(() => wrapped.lines.forEach((line, k) => pen.text(leftAt(topOf(k)), topOf(k) + size, line, size, true)));
      y = wrapped.lines.length > 0 ? topOf(wrapped.lines.length - 1) + lh : y;
      msgTruncated = wrapped.truncated;
    }
    return { size, draws, end: y, truncatedNotes, msgTruncated };
  };

  /** Chỗ chữ chiếm thật. Khung có `padY` riêng (dải thấp): tính tới chân chữ của dòng cuối, không tính khoảng cách dòng. */
  const inkEnd = (p: { end: number; size: number }) =>
    opts.padY === undefined ? p.end : p.end - noteLineHeight(p.size) + p.size * 1.25;
  let pick = run(sizes[0], false);
  for (const size of sizes) {
    pick = run(size, false);
    if (inkEnd(pick) <= bottom + 1e-6) break;
  }
  if (inkEnd(pick) > bottom + 1e-6) {
    if (opts.strict) return null;
    pick = run(sizes[sizes.length - 1], true);
  }
  for (const draw of pick.draws) draw();
  if (opts.center) {
    const dy = Math.max(0, (bottom - inkEnd(pick)) / 2);
    for (const op of pen.ops.slice(framed)) {
      if (op.op === "line") {
        op.y1 += dy;
        op.y2 += dy;
      } else op.y += dy;
    }
  }
  return {
    frame,
    ops: pen.ops,
    overflow: false,
    table: null,
    truncatedNotes: pick.truncatedNotes,
    dropped: pick.msgTruncated ? ["message"] : [],
    textSize: pick.size,
  };
}

/** Xếp nội dung vào khung chú thích của MỘT vận đơn; `style` = cách đặt theo dáng khung (đầu tệp). */
export function composeZone(contents: BlockContent[], frame: Frame, m: TextMeasurer, style: ZoneStyle = "stack"): Composed {
  // Khung ghi chú riêng chỉ nhận ghi chú + dòng nhắn → xếp theo cách riêng (chữ to hết cỡ khung).
  if (style === "notes" && contents.every((c) => isNote(c) || isLine(c))) return composeNotes(contents, frame, m);
  const pen = new Pen();
  // Phủ trắng đúng khung rồi viền mảnh — chú thích trông là một khối của tem.
  pen.rect(0, 0, frame.width, frame.height, { fill: "white", stroke: 0.8 });
  let x = PAD;
  let width = frame.width - PAD * 2;
  let y = PAD;
  const dropped: string[] = [];

  // Ô số món lớn (strip / panel): tách khỏi hàng dấu.
  const count = style === "stack" || style === "notes" ? undefined : contents.filter(isBadge).find((b) => b.big);
  /** panel: đáy của ô số món — dòng nào có đỉnh cao hơn mức này phải né sang trái. */
  let boxBottom = -1;
  let boxLeft = Infinity;
  if (count?.big && style === "strip") {
    drawCountBox(pen, m, count.big, x, y, STRIP_BOX_W, frame.height - PAD - y);
    x += STRIP_BOX_W + BOX_GAP;
    width -= STRIP_BOX_W + BOX_GAP;
  } else if (count?.big && style === "panel") {
    boxLeft = x + width - PANEL_BOX.w;
    boxBottom = y + PANEL_BOX.h;
    drawCountBox(pen, m, count.big, boxLeft, y, PANEL_BOX.w, PANEL_BOX.h);
  }
  const rightAt = (top: number) => (top < boxBottom ? boxLeft - BOX_GAP : x + width);
  const widthAt = (top: number) => rightAt(top) - x;
  const roomy = style === "panel";
  const noteSizes = style === "notes" ? NOTE_SIZES_ZONE : roomy ? NOTE_SIZES_ROOMY : NOTE_SIZES;

  const badges = contents.filter(isBadge).filter((b) => b !== count);
  const aside = contents.find(isAside);
  if (badges.length > 0 || aside) {
    const row = drawBadgeRow(pen, m, badges, aside ? printable(m, aside.text, false) : null, x, y, widthAt(y));
    if (row.droppedAside) dropped.push("aside");
    y += BADGE.height + GAP;
  }
  // Dòng nhắn của shop ghim ở ĐÁY khung: giữ chỗ trước, vẽ sau cùng. Bảng không vừa thì dòng nhắn
  // lùi còn một dòng (cắt "…") trước khi phải ra tờ kèm.
  const messages = contents.filter(isLine);
  const prepMessages = (maxLines: number) => messages.map((l) => prepMessage(m, l.text, width - 8, maxLines));
  const messagesHeight = (list: MsgPrep[]) => list.reduce((s, p) => s + messageBoxHeight(p) + GAP, 0);
  let msgPrep = prepMessages(MSG_MAX_LINES[style]);
  const frameBottom = frame.height - PAD;
  let bottom = frameBottom - messagesHeight(msgPrep);

  const rawNotes = contents.filter(isNote);
  const firstPrep = rawNotes.map((n) => prepNote(m, n, width, noteSizes[0]));
  // panel: thêm chỗ cho nét kẻ ngăn bảng với ghi chú.
  const noteRule = roomy && rawNotes.length > 0 ? 4 : 0;
  const reserve = (maxEach: number) =>
    firstPrep.reduce((s, n) => s + Math.min(n.needed, maxEach) * noteLineHeight(n.size), 0) +
    (firstPrep.length > 0 ? GAP + noteRule : 0);

  const table = contents.find(isTable);
  let overflow = false;
  let tableInfo: Composed["table"] = null;
  if (table && table.rows.length > 0) {
    const rowCount = table.rows.length;
    const sizes = roomy ? SIZES_ONE_COL_ROOMY : SIZES_ONE_COL;
    const tryFit = () =>
      (roomy ? fitTable(rowCount, bottom - y - reserve(4), sizes) : null) ??
      fitTable(rowCount, bottom - y - reserve(2), sizes) ??
      fitTable(rowCount, bottom - y - reserve(1), sizes);
    let fit = tryFit();
    if (!fit && msgPrep.some((p) => p.lines.length > 1)) {
      msgPrep = prepMessages(1);
      bottom = frameBottom - messagesHeight(msgPrep);
      fit = tryFit();
    }
    if (fit) {
      y += drawTable(pen, m, table.rows, x, y, width, fit, rightAt) + GAP;
      tableInfo = { columns: fit.columns, size: fit.size, rows: rowCount };
    } else {
      overflow = true;
      drawBoxedLine(pen, m, `${rowCount} dòng hàng · ${table.totalQuantity} sản phẩm — xem tờ kèm`, x, y, widthAt(y));
      y += LINE.height + GAP;
    }
  }
  // Ghi chú không chen vào ngang ô số món: bảng ngắn thì ghi chú bắt đầu dưới đáy ô.
  if (rawNotes.length > 0 && y < boxBottom + GAP) y = boxBottom + GAP;
  if (noteRule > 0 && bottom - y > noteRule + noteLineHeight(noteSizes[noteSizes.length - 1])) {
    pen.line(x, y + 0.5, x + width, y + 0.5, 0.6);
    y += noteRule;
  }

  // Cỡ chữ ghi chú: cỡ lớn nhất mà MỌI ghi chú in đủ trong chỗ còn lại; không cỡ nào đủ thì
  // dùng cỡ nhỏ nhất rồi cắt.
  let notes = firstPrep;
  for (const size of noteSizes) {
    notes = rawNotes.map((n) => prepNote(m, n, width, size));
    if (notes.reduce((s, n) => s + n.needed, 0) * noteLineHeight(size) <= bottom - y + 1e-6) break;
  }
  let truncatedNotes = false;
  notes.forEach((note, i) => {
    const later = notes.length - 1 - i;
    // + 1e-6: chỗ còn lại vừa KHÍT số dòng thì phép chia số thực không được làm rớt mất một dòng.
    const linesLeft = Math.floor((bottom - y) / noteLineHeight(note.size) + 1e-6);
    const allow = Math.min(note.needed, linesLeft - later);
    if (allow <= 0) {
      truncatedNotes = true;
      return;
    }
    const drawn = drawNote(pen, m, note, x, y, width, allow);
    y += drawn.height;
    truncatedNotes = truncatedNotes || drawn.truncated;
  });

  let msgY = bottom + GAP;
  for (const p of msgPrep) {
    drawMessageBox(pen, p, x, msgY, width);
    msgY += messageBoxHeight(p) + GAP;
  }
  if (msgPrep.some((p) => p.truncated)) dropped.push("message");

  return { frame, ops: pen.ops, overflow, table: tableInfo, truncatedNotes, dropped };
}

/**
 * Khuôn có chỗ riêng ở ĐUÔI tờ phiếu (chân tem): chia nội dung của MỘT đơn thành phần in ở chân tem và phần ở lại
 * khung chính. Anh Trung 10/12: ghi chú của đơn (lời nhắn người mua, ghi chú shop) MẶC ĐỊNH xuống đuôi.
 *   1. Ghi chú + dòng nhắn của shop cùng in ĐỦ ở chân tem với chữ từ 7 pt → cả hai ở chân tem.
 *   2. Không đủ chỗ cho cả hai → GHI CHÚ ở chân tem (mỗi đơn một khác, người gói cần thấy), dòng nhắn về đáy khung chính.
 *   3. Ghi chú quá dài, chân tem in không đủ → như trước: ghi chú ở khung chính, chân tem chỉ có dòng nhắn.
 * Không trường hợp nào cắt bớt chữ để nhét vào chân tem.
 */
export function planFooter(contents: BlockContent[], frame: Frame, m: TextMeasurer): { footer: Composed | null; main: BlockContent[] } {
  const notes = contents.filter(isNote);
  const lines = contents.filter(isLine);
  if (notes.length > 0) {
    const both = lines.length > 0 ? layoutNotes([...notes, ...lines], frame, m, FOOTER_BOTH) : null;
    if (both) return { footer: both, main: contents.filter((c) => !isNote(c) && !isLine(c)) };
    const only = layoutNotes(notes, frame, m, FOOTER_NOTES);
    if (only) return { footer: only, main: contents.filter((c) => !isNote(c)) };
  }
  return { footer: composeFooter(contents, frame, m), main: contents.filter((c) => !isFooterContent(c)) };
}

/**
 * CHỈ CHÈN Ở CHÂN TEM (mẫu "chỉ in ghi chú", và mẫu Chuẩn của sàn giữ nguyên ô hàng hóa — TAIL_ONLY_INSIDE): không có
 * chỗ nào khác để lùi, nên
 *   · ghi chú + dòng nhắn in chung khi chữ còn từ 7 pt (cùng luật FOOTER_BOTH của planFooter);
 *   · không thì CHỈ ghi chú (dòng nhắn nhường chỗ, đơn đó không in dòng nhắn); cỡ nhỏ nhất vẫn không đủ → CẮT bằng "…";
 *   · đơn không có ghi chú → dòng nhắn một mình (composeFooter).
 * Mọi nội dung khác (bảng, dấu, giờ in) bị bỏ qua. null = không có gì để chèn.
 */
export function composeTail(contents: BlockContent[], frame: Frame, m: TextMeasurer): Composed | null {
  const notes = contents.filter(isNote);
  const lines = contents.filter(isLine);
  if (notes.length === 0) return composeFooter(contents, frame, m);
  const both = lines.length > 0 ? layoutNotes([...notes, ...lines], frame, m, FOOTER_BOTH) : null;
  if (both) return both;
  return layoutNotes(notes, frame, m, FOOTER_NOTES) ?? layoutNotes(notes, frame, m, { ...FOOTER_NOTES, strict: false });
}

/** Nội dung nào thuộc ĐUÔI tờ phiếu khi chân tem chỉ in dòng nhắn của shop (ghi chú không vào được). */
export function isFooterContent(c: BlockContent): boolean {
  return c.type === "line";
}

/**
 * Dòng nhắn của shop in ở ĐUÔI tờ phiếu (khuôn có `footer`): phủ trắng đúng khung, viền mảnh, chữ đậm
 * canh giữa theo chiều dọc, tự xuống dòng; cỡ chữ co dần cho vừa chiều cao. null = không có dòng nhắn.
 */
export function composeFooter(contents: BlockContent[], frame: Frame, m: TextMeasurer): Composed | null {
  const text = contents
    .filter(isLine)
    .map((l) => l.text)
    .join("\n");
  if (!text.trim()) return null;
  const pen = new Pen();
  pen.rect(0, 0, frame.width, frame.height, { fill: "white", stroke: 0.8 });
  const width = frame.width - PAD * 2 - 4;
  const p = prepMessage(m, text, width, 6, frame.height - 1);
  const blockH = p.lines.length * msgLineHeight(p.size) - 1.8;
  const top = Math.max(1, (frame.height - blockH) / 2);
  p.lines.forEach((line, i) => pen.text(PAD + 2, top + p.size * 0.86 + i * msgLineHeight(p.size), line, p.size, true));
  return { frame, ops: pen.ops, overflow: false, table: null, truncatedNotes: false, dropped: p.truncated ? ["message"] : [] };
}

// ---------- tờ kèm (chỉ khi bảng tràn) ----------

export interface SheetHeader {
  orderCode: string;
  trackingCode: string | null;
}

/**
 * Tờ kèm cho đơn có bảng không vừa khung: tiêu đề (mã đơn + mã vận đơn để ghép đúng kiện),
 * ghi chú in ĐỦ, rồi cả bảng. Một tờ không đủ thì chia nhiều tờ — không cắt dòng nào.
 */
export function composeSheets(contents: BlockContent[], header: SheetHeader, frame: Frame, m: TextMeasurer): Composed[] {
  const table = contents.find(isTable);
  if (!table || table.rows.length === 0) return [];
  const width = frame.width;
  const notes = contents.filter(isNote).map((n) => prepNote(m, n, width));
  const HEAD_H = 28;
  const notesH =
    notes.reduce((s, n) => s + Math.min(n.needed, SHEET_NOTE_MAX_LINES) * noteLineHeight(n.size), 0) +
    (notes.length > 0 ? GAP + 2 : 0);

  const firstAvail = frame.height - HEAD_H - notesH;
  const restAvail = frame.height - HEAD_H;
  const single = fitTable(table.rows.length, firstAvail);
  const paged: TableFit = { columns: 2, size: SHEET_PAGED_SIZE, rowHeight: SHEET_PAGED_SIZE + ROW_EXTRA };
  const chunks: TableRow[][] = [];
  if (single) chunks.push(table.rows);
  else {
    let from = 0;
    while (from < table.rows.length) {
      const avail = chunks.length === 0 ? firstAvail : restAvail;
      const cap = Math.max(2, rowsThatFit(avail, SHEET_PAGED_SIZE) * 2);
      chunks.push(table.rows.slice(from, from + cap));
      from += cap;
    }
  }

  return chunks.map((rows, page) => {
    const pen = new Pen();
    pen.text(0, 10, truncateEnd(m, printable(m, `TỜ KÈM · Đơn ${header.orderCode}`, true), 11, true, width), 11, true);
    const sub = [
      header.trackingCode ? `Vận đơn ${header.trackingCode}` : null,
      `Tổng ${table.totalQuantity} sản phẩm`,
      `${table.rows.length} dòng`,
      `Tờ ${page + 1}/${chunks.length}`,
    ]
      .filter(Boolean)
      .join(" · ");
    pen.text(0, 21, truncateEnd(m, printable(m, sub, false), 7.5, false, width), 7.5, false);
    pen.line(0, 25, width, 25, 0.8);
    let y = HEAD_H;
    let truncatedNotes = false;
    if (page === 0 && notes.length > 0) {
      for (const note of notes) {
        const drawn = drawNote(pen, m, note, 0, y, width, SHEET_NOTE_MAX_LINES);
        y += drawn.height;
        truncatedNotes = truncatedNotes || drawn.truncated;
      }
      y += GAP;
      pen.line(0, y - 1, width, y - 1, 0.25, "gray");
      y += 1;
    }
    const fit = single ?? paged;
    drawTable(pen, m, rows, 0, y, width, fit);
    return {
      frame,
      ops: pen.ops,
      overflow: false,
      table: { columns: fit.columns, size: fit.size, rows: rows.length },
      truncatedNotes,
      dropped: [],
    };
  });
}
