// ============================================================
// XẾP DÒNG HÀNG của bảng nhặt hàng. Thuần hàm.
//
// Luật (anh Trung 17/12/2026, khách báo "mã SKU bị cắt ngắn không đọc được"):
//   · thứ tự cố định: TÊN SẢN PHẨM → PHÂN LOẠI → SKU (blocks/pick-table.ts xếp sẵn);
//   · một sản phẩm được chiếm NHIỀU dòng chữ; hết bề ngang thì xuống dòng;
//   · SKU và PHÂN LOẠI không bao giờ bị cắt "…" hay bỏ bớt (có shop đặt CHUNG một SKU cho nhiều phân loại → thiếu
//     phân loại là nhặt nhầm hàng). Thiếu chỗ thì TÊN nhường: bớt số dòng → chỉ còn phần thừa trên dòng → bỏ tên
//     (chỉ ở dòng có SKU); rồi co chữ, chia hai cột. Vẫn không vừa: trả null, nơi gọi in tờ kèm;
//   · ô số lượng ở cuối dòng chữ cuối cùng (= cuối dòng SKU, anh Trung 10/12).
// ============================================================

import type { TableRow } from "./content";
import { LINE_PITCH, ROW_EXTRA, SIZES_ONE_COL, SIZES_DENSE } from "./fit";
import { printable, truncateEnd, truncateStart, wrapText, type TextMeasurer } from "./measure";
import type { DrawOp } from "./ops";

const COL_GAP = 8;
/** Sai số làm tròn khi so bề rộng / chiều cao. */
const EPS = 1e-6;
/** Phần bề rộng dòng đầu dành tối đa cho vị trí kệ. */
const LOCATION_SHARE = 0.6;
/** Chữ bị rút ngắn phải còn ít nhất chừng này × cỡ chữ (~10 ký tự) mới đáng in; ngắn hơn thì bỏ hẳn. */
const MIN_STUB = 5;

/** Cỡ chữ từ mức này trở lên: ưu tiên cỡ mà mọi SKU nằm trọn một dòng, hơn là chữ to hơn nhưng SKU phải ngắt đôi. */
const WHOLE_SKU_FROM = 9;

/** Số dòng chữ tối đa của TÊN: Infinity = in đủ; 0 = tên chỉ lấy phần thừa trên dòng của phân loại + SKU. */
type NameLines = number;

interface RowLayout {
  height: number;
  ops: DrawOp[];
  /** SKU dài phải ngắt sang dòng sau (vẫn in đủ). */
  skuBroken: boolean;
}

export interface RowsFit {
  columns: 1 | 2;
  size: number;
  /** Chiều cao đã dùng. */
  height: number;
  ops: DrawOp[];
}

const rowHeight = (size: number, lines: number) => size + ROW_EXTRA + (lines - 1) * (size + LINE_PITCH);

/**
 * Một sản phẩm, gốc (0, 0) = góc trên-trái của ô. `widthAt(dy)` = bề rộng của dòng chữ có đỉnh ở `dy` — các dòng nằm
 * ngang ô số món hẹp hơn, xuống dưới ô đó thì rộng ra lại.
 */
function layoutRow(m: TextMeasurer, row: TableRow, size: number, widthAt: (dy: number) => number, nameLines: NameLines): RowLayout {
  const ops: DrawOp[] = [];
  const baseOf = (line: number) => ROW_EXTRA / 2 + size * 0.78 + line * (size + LINE_PITCH);
  const left = 1.5;
  const qty = `x${row.quantity}`;
  const qtyTextW = m.width(qty, size, true);
  const qtyW = Math.max(size * 2.3, qtyTextW + 5);
  const qtyXAt = (i: number) => widthAt(i * (size + LINE_PITCH)) - qtyW;
  const right = qtyXAt(0) - 4;

  let line = 0;
  let cursor = left;
  // Vị trí kệ: canh phải ở dòng ĐẦU. Dài quá phần chia thì lấy trọn một dòng riêng (chữ từ 8 pt); chữ nhỏ hơn thì
  // cắt từ đầu chuỗi, giữ ngăn cụ thể nhất.
  let firstRight = right;
  if (row.location) {
    const locSize = Math.max(5.5, size - 1);
    const full = printable(m, row.location, false);
    const ownLine = size >= 8 && m.width(full, locSize, false) > right * LOCATION_SHARE;
    const loc = truncateStart(m, full, locSize, false, ownLine ? right - left : right * LOCATION_SHARE);
    if (loc) {
      const locW = m.width(loc, locSize, false);
      ops.push({ op: "text", x: right - locW, y: baseOf(0), text: loc, size: locSize, bold: false, ink: "black" });
      if (ownLine) line = 1;
      else firstRight = right - locW - 5;
    }
  }
  const roomAt = (i: number) => (i === 0 ? firstRight : qtyXAt(i) - 4) - left;

  const SEP = " · ";
  const sepW = m.width(SEP, size, false);
  let skuBroken = false;
  const put = (text: string, bold: boolean) => {
    if (cursor > left) {
      ops.push({ op: "text", x: cursor, y: baseOf(line), text: SEP, size, bold: false, ink: "black" });
      cursor += sepW;
    }
    ops.push({ op: "text", x: cursor, y: baseOf(line), text, size, bold, ink: "black" });
    cursor += m.width(text, size, bold);
  };
  const newLine = () => {
    line += 1;
    cursor = left;
  };
  /** Chỗ còn lại của dòng đang viết, đã trừ dấu ngăn. */
  const left0 = () => left + roomAt(line) - cursor - (cursor > left ? sepW : 0);
  /** In ĐỦ một mẩu: vừa thì đi tiếp cùng dòng, không vừa thì sang dòng mới; dài hơn cả dòng mới phải ngắt. */
  const flow = ({ role, text, bold }: TableRow["parts"][number], maxLines = Infinity) => {
    const w = m.width(text, size, bold);
    if (w <= left0() + EPS) return put(text, bold);
    if (cursor > left) newLine();
    // Dòng này hẹp (chia chỗ với vị trí kệ / ô số món) mà cả mẩu vừa trọn dòng dưới → để nguyên vẹn ở dòng dưới.
    else if (role !== "name" && w > roomAt(line) && w <= roomAt(line + 1)) newLine();
    if (w <= roomAt(line) + EPS) return put(text, bold);
    const from = line;
    const wrapped = wrapText(m, text, size, bold, (i) => roomAt(from + i), maxLines === Infinity ? 200 : maxLines);
    if (role === "sku" && wrapped.lines.length > 1) skuBroken = true;
    wrapped.lines.forEach((t, i) => {
      if (i > 0) newLine();
      put(t, bold);
    });
  };
  const inline = (parts: TableRow["parts"]) =>
    parts.reduce((s, p, i) => s + m.width(p.text, size, p.bold) + (i > 0 ? sepW : 0), 0);

  const parts = row.parts.map((p) => ({ ...p, text: printable(m, p.text, p.bold) })).filter((p) => p.text);
  const name = parts.find((p) => p.role === "name");
  const rest = parts.filter((p) => p !== name);
  const hasSku = rest.some((p) => p.role === "sku");

  // Dòng không có SKU thì tên là thứ để nhận ra món hàng → luôn giữ ít nhất một dòng tên.
  const keep = hasSku ? nameLines : Math.max(1, nameLines);

  if (name && rest.length === 0) {
    flow(name, keep);
  } else if (name && inline(parts) <= roomAt(line)) {
    put(name.text, name.bold);
  } else if (name && keep >= 1) {
    // Tên nằm riêng; phân loại + SKU luôn bắt đầu ở dòng mới để mắt tìm thấy ngay.
    flow(name, keep);
    newLine();
  } else if (name) {
    const spare = roomAt(line) - inline(rest) - sepW;
    const stub = spare >= size * MIN_STUB ? truncateEnd(m, name.text, size, name.bold, spare) : "";
    if (stub) put(stub, name.bold);
  }
  for (const part of rest) flow(part);

  // Số lượng: từ 2 trở lên in ĐẢO MÀU — người đóng hàng liếc là thấy đơn lấy nhiều hơn một.
  const inverted = row.quantity > 1;
  const qtyX = qtyXAt(line);
  const boxTop = line * (size + LINE_PITCH) + 0.8;
  if (inverted) ops.push({ op: "rect", x: qtyX, y: boxTop, w: qtyW, h: size + ROW_EXTRA - 1.6, fill: "black" });
  ops.push({
    op: "text",
    x: qtyX + (qtyW - qtyTextW) / 2,
    y: baseOf(line),
    text: qty,
    size,
    bold: true,
    ink: inverted ? "white" : "black",
  });
  return { height: rowHeight(size, line + 1), ops, skuBroken };
}

function shift(ops: DrawOp[], dx: number, dy: number): DrawOp[] {
  return ops.map((op) =>
    op.op === "line"
      ? { ...op, x1: op.x1 + dx, x2: op.x2 + dx, y1: op.y1 + dy, y2: op.y2 + dy }
      : { ...op, x: op.x + dx, y: op.y + dy }
  );
}

/** Xếp một cột từ `y` xuống; dừng ở dòng không còn vừa `bottom`. `widthAt` = bề rộng của dòng có đỉnh ở đó. */
function fillColumn(
  m: TextMeasurer,
  rows: TableRow[],
  x: number,
  y: number,
  bottom: number,
  size: number,
  nameLines: NameLines,
  widthAt: (top: number) => number
): { count: number; end: number; ops: DrawOp[]; skuBroken: boolean } {
  const ops: DrawOp[] = [];
  let skuBroken = false;
  let top = y;
  let count = 0;
  for (const row of rows) {
    if (top + rowHeight(size, 1) > bottom + EPS) break;
    const rowTop = top;
    const laid = layoutRow(m, row, size, (dy) => widthAt(rowTop + dy), nameLines);
    if (top + laid.height > bottom + EPS) break;
    // Đường kẻ mảnh giữa các sản phẩm — mắt không trượt dòng khi nhặt hàng.
    if (count > 0) ops.push({ op: "line", x1: x, y1: top, x2: x + widthAt(top), y2: top, width: 0.25, ink: "gray" });
    ops.push(...shift(laid.ops, x, top));
    top += laid.height;
    skuBroken = skuBroken || laid.skuBroken;
    count += 1;
  }
  return { count, end: top, ops, skuBroken };
}

const midRule = (x: number, colW: number, y1: number, y2: number): DrawOp => ({
  op: "line",
  x1: x + colW + COL_GAP / 2,
  y1,
  x2: x + colW + COL_GAP / 2,
  y2,
  width: 0.25,
  ink: "gray",
});

export interface RowsArea {
  x: number;
  y: number;
  width: number;
  bottom: number;
  /** Mép phải được phép của một dòng có đỉnh ở `top` (ô số món chiếm góc trên-phải). */
  rightLimit?: (top: number) => number;
}

function tryOneColumn(m: TextMeasurer, rows: TableRow[], a: RowsArea, size: number, nameLines: NameLines, wholeSku = false): RowsFit | null {
  if (rows.length * rowHeight(size, 1) > a.bottom - a.y + EPS) return null;
  const widthAt = (top: number) => Math.min(a.x + a.width, a.rightLimit?.(top) ?? Infinity) - a.x;
  const col = fillColumn(m, rows, a.x, a.y, a.bottom, size, nameLines, widthAt);
  if (wholeSku && col.skuBroken) return null;
  return col.count === rows.length ? { columns: 1, size, height: col.end - a.y, ops: col.ops } : null;
}

function tryTwoColumns(m: TextMeasurer, rows: TableRow[], a: RowsArea, size: number, nameLines: NameLines): RowsFit | null {
  if (rows.length < 2 || Math.ceil(rows.length / 2) * rowHeight(size, 1) > a.bottom - a.y + EPS) return null;
  const colW = (a.width - COL_GAP) / 2;
  const x2 = a.x + colW + COL_GAP;
  const width2 = (top: number) => Math.min(x2 + colW, a.rightLimit?.(top) ?? Infinity) - x2;
  // Cột phải có thể hẹp hơn ở đầu (né ô số món) — chỗ hẹp quá thì coi như không chia được.
  if (width2(a.y) < colW * 0.6) return null;
  const heights = rows.map((row) => layoutRow(m, row, size, () => colW, nameLines).height);
  const total = heights.reduce((s, h) => s + h, 0);
  let split = rows.length - 1;
  let best = Infinity;
  for (let k = 1, sum = 0; k < rows.length; k++) {
    sum += heights[k - 1];
    const tall = Math.max(sum, total - sum);
    // Bằng nhau thì cột trái nhận nhiều hơn.
    if (tall <= best + EPS) {
      best = tall;
      split = k;
    }
  }
  if (best > a.bottom - a.y + EPS) return null;
  const c1 = fillColumn(m, rows.slice(0, split), a.x, a.y, a.bottom, size, nameLines, () => colW);
  const c2 = fillColumn(m, rows.slice(split), x2, a.y, a.bottom, size, nameLines, width2);
  if (c1.count < split || c2.count < rows.length - split) return null;
  const end = Math.max(c1.end, c2.end);
  return { columns: 2, size, height: end - a.y, ops: [...c1.ops, ...c2.ops, midRule(a.x, colW, a.y, end)] };
}

/**
 * Cách xếp tốt nhất cho mọi dòng vào vùng `area`; null = không vừa dù đã nhường hết mức (SKU + phân loại vẫn nguyên vẹn).
 * Ưu tiên chữ to + tên đủ; thà rút tên còn hơn co chữ xuống dưới 7 pt. Các ngưỡng cỡ chữ là số tự chọn.
 * `comfortable` = chỉ nhận cách xếp một cột, chữ từ 8 pt (dùng khi còn muốn chừa chỗ cho ghi chú in đủ).
 */
export function fitRows(m: TextMeasurer, rows: TableRow[], area: RowsArea, opts: { comfortable?: boolean } = {}): RowsFit | null {
  if (rows.length === 0) return { columns: 1, size: SIZES_ONE_COL[0], height: 0, ops: [] };
  const named = rows.some((r) => r.parts.some((p) => p.role === "name"));
  const steps: [nameLines: NameLines, from: number][] = named ? [[Infinity, 8], [2, 8], [1, 7.5], [0, 7]] : [[0, 7]];
  for (const [nameLines, from] of steps) {
    for (const wholeSku of [true, false]) {
      const floor = Math.max(from, wholeSku ? WHOLE_SKU_FROM : 0, opts.comfortable ? 8 : 0);
      for (const size of SIZES_ONE_COL) {
        if (size < floor) break;
        const fit = tryOneColumn(m, rows, area, size, nameLines, wholeSku);
        if (fit) return fit;
      }
    }
  }
  if (opts.comfortable) return null;
  // Bảng dài: cỡ chữ lớn hơn được ưu tiên, cùng cỡ thì một cột trước hai cột.
  for (const size of SIZES_DENSE) {
    const fit = tryOneColumn(m, rows, area, size, 0) ?? tryTwoColumns(m, rows, area, size, 0);
    if (fit) return fit;
  }
  return null;
}

/**
 * Xếp hai cột được bao nhiêu dòng thì xếp (tờ kèm chia nhiều tờ; bộ chèn cũ khi tràn). Luôn nhận ít nhất một dòng
 * khi `atLeastOne` — để việc chia tờ chắc chắn kết thúc.
 */
export function fillTwoColumns(
  m: TextMeasurer,
  rows: TableRow[],
  area: RowsArea,
  size: number,
  opts: { nameLines: NameLines; atLeastOne?: boolean }
): { count: number; end: number; ops: DrawOp[] } {
  const { nameLines } = opts;
  const colW = (area.width - COL_GAP) / 2;
  const c1 = fillColumn(m, rows, area.x, area.y, area.bottom, size, nameLines, () => colW);
  if (c1.count === 0 && opts.atLeastOne && rows.length > 0) {
    const only = fillColumn(m, rows.slice(0, 1), area.x, area.y, Infinity, size, 0, () => area.width);
    return { count: 1, end: only.end, ops: only.ops };
  }
  const c2 = fillColumn(m, rows.slice(c1.count), area.x + colW + COL_GAP, area.y, area.bottom, size, nameLines, () => colW);
  const end = Math.max(c1.end, c2.end);
  return { count: c1.count + c2.count, end, ops: [...c1.ops, ...c2.ops, ...(c2.count > 0 ? [midRule(area.x, colW, area.y, end)] : [])] };
}
