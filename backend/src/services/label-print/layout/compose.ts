// ============================================================
// DÀN TRANG — nội dung các khối + khung → danh sách lệnh vẽ. THUẦN HÀM: không pdf-lib,
// không database (test `layering.test.ts` chặn).
//
// Thứ tự trong khung, từ trên xuống: hàng dấu (N MÓN · HỎA TỐC · IN LẠI, giờ in canh phải)
// → dòng nhắn của shop → bảng nhặt hàng → ghi chú. Bảng được ưu tiên chỗ: ghi chú giữ trước
// tối đa 2 dòng mỗi cái, bảng không vừa thì ghi chú lùi còn 1 dòng, vẫn không vừa mới báo TRÀN
// (`overflow`) — khi đó khung chỉ ghi "xem tờ kèm" và bảng đầy đủ nằm ở composeSheets().
// ============================================================

import type { AsideContent, BadgeContent, BlockContent, LineContent, NoteContent, TableContent, TableRow } from "./content";
import { fitTable, rowsThatFit, ROW_EXTRA, type TableFit } from "./fit";
import { printable, truncateEnd, truncateStart, wrapText, type TextMeasurer } from "./measure";
import type { Composed, DrawOp, Frame, Ink } from "./ops";

const PAD = 4;
const GAP = 3;
const BADGE = { size: 8, height: 11.5, padX: 4, gap: 4 };
const ASIDE_SIZE = 6.5;
const LINE = { size: 8, height: 13 };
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

// ---------- bảng nhặt hàng ----------

function drawRow(pen: Pen, m: TextMeasurer, row: TableRow, x: number, top: number, width: number, fit: TableFit) {
  const { size, rowHeight } = fit;
  const baseline = top + (rowHeight + size) / 2 - size * 0.22;
  // Ô số lượng: từ 2 trở lên in ĐẢO MÀU — người đóng hàng liếc là thấy đơn lấy nhiều hơn một.
  const qty = String(row.quantity);
  const qtyW = Math.max(size * 1.9, m.width(qty, size, true) + 5);
  if (row.quantity > 1) pen.rect(x, top + 0.8, qtyW, rowHeight - 1.6, { fill: "black" });
  pen.text(x + (qtyW - m.width(qty, size, true)) / 2, baseline, qty, size, true, row.quantity > 1 ? "white" : "black");

  let cursor = x + qtyW + 4;
  let right = x + width;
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
function drawTable(pen: Pen, m: TextMeasurer, rows: TableRow[], x: number, y: number, width: number, fit: TableFit): number {
  const perCol = fit.columns === 2 ? Math.ceil(rows.length / 2) : rows.length;
  const colW = fit.columns === 2 ? (width - COL_GAP) / 2 : width;
  rows.forEach((row, i) => {
    const col = fit.columns === 2 ? Math.floor(i / perCol) : 0;
    const idx = fit.columns === 2 ? i % perCol : i;
    const cx = x + col * (colW + COL_GAP);
    const top = y + idx * fit.rowHeight;
    // Đường kẻ mảnh giữa các dòng — mắt không trượt dòng khi nhặt hàng.
    if (idx > 0) pen.line(cx, top, cx + colW, top, 0.25, "gray");
    drawRow(pen, m, row, cx, top, colW, fit);
  });
  const height = perCol * fit.rowHeight;
  if (fit.columns === 2) {
    const mid = x + colW + COL_GAP / 2;
    pen.line(mid, y, mid, y + height, 0.25, "gray");
  }
  return height;
}

// ---------- ghi chú ----------

interface NotePrep {
  label: string;
  text: string;
  size: number;
  labelW: number;
  /** Số dòng cần để in đủ (chặn 20). */
  needed: number;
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

/** Xếp nội dung vào khung vùng hàng hóa của MỘT vận đơn. */
export function composeZone(contents: BlockContent[], frame: Frame, m: TextMeasurer): Composed {
  const pen = new Pen();
  // Phủ trắng đúng khung rồi viền mảnh — chú thích trông là một khối của tem.
  pen.rect(0, 0, frame.width, frame.height, { fill: "white", stroke: 0.8 });
  const x = PAD;
  const width = frame.width - PAD * 2;
  const bottom = frame.height - PAD;
  let y = PAD;
  const dropped: string[] = [];

  const badges = contents.filter(isBadge);
  const aside = contents.find(isAside);
  if (badges.length > 0 || aside) {
    const row = drawBadgeRow(pen, m, badges, aside ? printable(m, aside.text, false) : null, x, y, width);
    if (row.droppedAside) dropped.push("aside");
    y += BADGE.height + GAP;
  }
  for (const line of contents.filter(isLine)) {
    drawBoxedLine(pen, m, line.text, x, y, width);
    y += LINE.height + GAP;
  }

  const rawNotes = contents.filter(isNote);
  const firstPrep = rawNotes.map((n) => prepNote(m, n, width));
  const reserve = (maxEach: number) =>
    firstPrep.reduce((s, n) => s + Math.min(n.needed, maxEach) * noteLineHeight(n.size), 0) +
    (firstPrep.length > 0 ? GAP : 0);

  const table = contents.find(isTable);
  let overflow = false;
  let tableInfo: Composed["table"] = null;
  if (table && table.rows.length > 0) {
    const count = table.rows.length;
    const fit = fitTable(count, bottom - y - reserve(2)) ?? fitTable(count, bottom - y - reserve(1));
    if (fit) {
      y += drawTable(pen, m, table.rows, x, y, width, fit) + GAP;
      tableInfo = { columns: fit.columns, size: fit.size, rows: count };
    } else {
      overflow = true;
      drawBoxedLine(pen, m, `${count} dòng hàng · ${table.totalQuantity} sản phẩm — xem tờ kèm`, x, y, width);
      y += LINE.height + GAP;
    }
  }

  // Cỡ chữ ghi chú: cỡ lớn nhất mà MỌI ghi chú in đủ trong chỗ còn lại; không cỡ nào đủ thì
  // dùng cỡ nhỏ nhất rồi cắt.
  let notes = firstPrep;
  for (const size of NOTE_SIZES) {
    notes = rawNotes.map((n) => prepNote(m, n, width, size));
    if (notes.reduce((s, n) => s + n.needed, 0) * noteLineHeight(size) <= bottom - y) break;
  }
  let truncatedNotes = false;
  notes.forEach((note, i) => {
    const later = notes.length - 1 - i;
    const linesLeft = Math.floor((bottom - y) / noteLineHeight(note.size));
    const allow = Math.min(note.needed, linesLeft - later);
    if (allow <= 0) {
      truncatedNotes = true;
      return;
    }
    const drawn = drawNote(pen, m, note, x, y, width, allow);
    y += drawn.height;
    truncatedNotes = truncatedNotes || drawn.truncated;
  });

  return { frame, ops: pen.ops, overflow, table: tableInfo, truncatedNotes, dropped };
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
