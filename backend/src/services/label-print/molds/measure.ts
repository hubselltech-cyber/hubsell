// ============================================================
// ĐO HÌNH DẠNG MỘT TỆP VẬN ĐƠN — để điền SỔ KHUÔN TEM (config/label-molds.ts) bằng số đo từ
// phiếu thật thay vì ước lượng (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 6, 10.16).
//
// Đọc hai thứ của từng trang bằng pdf.js (gói unpdf): LỚP CHỮ (dòng nào nằm ở đâu) và DANH
// SÁCH LỆNH VẼ (nét kẻ, ô tô đặc, ảnh nằm ở đâu). Từ đó trả lời:
//   - ô chứa một dòng mốc ("Nội dung hàng", "Tổng N mặt hàng") nằm ở đâu → khung `zone` của khuôn;
//   - trang còn dải giấy trống nào (tem trần của TikTok có để trống nửa dưới không);
//   - mã vạch / ảnh cách vùng đó bao xa;
//   - hai bản của cùng một kiện khác nhau ở đâu (tem trần ↔ tem kèm bảng; có / không danh sách món).
//
// ⚠ CHỈ script đo (scripts/label-shape-probe.ts) và test gọi tệp này. pdf.js rất tốn bộ nhớ
// (xem label-overlay/read-page.ts) → KHÔNG gọi trong đường in của tiến trình web.
// Mọi tọa độ: pt, gốc ở góc DƯỚI-TRÁI của trang — cùng hệ với `LabelMold.zone`.
// ============================================================

export interface Box {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** Một thứ được vẽ lên trang (không tính chữ). */
export interface Mark extends Box {
  kind: "stroke" | "fill" | "image";
  /** Ô tô màu trắng (nền / miếng che) — không tính là mực. */
  white: boolean;
}

export interface GeoLine {
  text: string;
  /** Mép trái của mẩu chữ đầu dòng. */
  x: number;
  /** Mép phải của mẩu chữ cuối dòng. */
  right: number;
  /** Đường gốc của dòng. */
  y: number;
  height: number;
}

export interface PageGeometry {
  width: number;
  height: number;
  /** Trang bị xoay (độ) — khác 0 thì tọa độ đo được KHÔNG trùng hệ của khuôn, phải nhìn tệp. */
  rotate: number;
  /** Số mẩu chữ — 0 nghĩa là trang không có lớp chữ (tem là ảnh). */
  textItems: number;
  lines: GeoLine[];
  marks: Mark[];
  /**
   * Khung của từng MẨU chữ (không kèm nội dung): `lines` gom cả hàng ngang trang nên không dùng
   * được khi cần biết một cột chữ có nằm trọn trong một mảnh cắt hay không. Thiếu = chưa đọc.
   */
  runs?: Box[];
}

export interface LabelGeometry {
  pageCount: number;
  pages: PageGeometry[];
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Ghép hai phép biến đổi: điểm đi qua `m` trước, rồi qua `ctm`. */
export function concat(ctm: Matrix, m: Matrix): Matrix {
  return [
    ctm[0] * m[0] + ctm[2] * m[1],
    ctm[1] * m[0] + ctm[3] * m[1],
    ctm[0] * m[2] + ctm[2] * m[3],
    ctm[1] * m[2] + ctm[3] * m[3],
    ctm[0] * m[4] + ctm[2] * m[5] + ctm[4],
    ctm[1] * m[4] + ctm[3] * m[5] + ctm[5],
  ];
}

function boxThrough(ctm: Matrix, x0: number, y0: number, x1: number, y1: number): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ]) {
    xs.push(ctm[0] * x + ctm[2] * y + ctm[4]);
    ys.push(ctm[1] * x + ctm[3] * y + ctm[5]);
  }
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
}

function isMatrix(v: unknown): v is Matrix {
  return (Array.isArray(v) || ArrayBuffer.isView(v)) && (v as unknown as number[]).length === 6;
}

/** pdf.js trả màu là chuỗi "#rrggbb" (bản 5) hoặc ba số 0–255 (bản cũ). */
function isWhite(args: unknown): boolean {
  const list = Array.isArray(args) ? args : [];
  if (typeof list[0] === "string") return /^#f[a-f]f[a-f]f[a-f]$/i.test(list[0]);
  return list.length >= 3 && list.slice(0, 3).every((n) => typeof n === "number" && n >= 250);
}

const IMAGE_OPS = new Set([
  "paintImageXObject",
  "paintInlineImageXObject",
  "paintImageMaskXObject",
  "paintImageXObjectRepeat",
  "paintInlineImageXObjectGroup",
  "paintJpegXObject",
  "paintSolidColorImageMask",
]);
const FILL_COLOR_OPS = new Set(["setFillRGBColor", "setFillGray", "setFillCMYKColor", "setFillColor", "setFillColorN"]);

type PdfPage = {
  view: number[];
  rotate: number;
  getTextContent(): Promise<{ items: unknown[] }>;
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
};

/** Gom mẩu chữ cùng dòng (lệch đường gốc ≤ 2 pt), nối theo chiều ngang; chữ chuẩn hóa NFC. */
export function groupGeoLines(items: { str: string; x: number; y: number; width: number; height: number }[]): GeoLine[] {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; height: number; parts: typeof items }[] = [];
  for (const it of sorted) {
    const row = rows.find((r) => Math.abs(r.y - it.y) <= 2);
    if (row) {
      row.parts.push(it);
      row.height = Math.max(row.height, it.height);
    } else rows.push({ y: it.y, height: it.height, parts: [it] });
  }
  return rows.map((r) => {
    const parts = r.parts.sort((a, b) => a.x - b.x);
    return {
      y: r.y,
      height: r.height,
      x: parts[0].x,
      right: Math.max(...parts.map((p) => p.x + p.width)),
      text: parts
        .map((p) => p.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
        .normalize("NFC"),
    };
  });
}

function readMarks(ops: Record<string, number>, list: { fnArray: number[]; argsArray: unknown[] }, origin: [number, number]): Mark[] {
  const name = new Map(Object.entries(ops).map(([k, v]) => [v, k]));
  const marks: Mark[] = [];
  let ctm: Matrix = [1, 0, 0, 1, -origin[0], -origin[1]];
  let fillWhite = false;
  const stack: { ctm: Matrix; fillWhite: boolean }[] = [];
  const push = () => stack.push({ ctm, fillWhite });
  const pop = () => {
    const s = stack.pop();
    if (s) ({ ctm, fillWhite } = s);
  };
  list.fnArray.forEach((fn, i) => {
    const op = name.get(fn) ?? "";
    const args = list.argsArray[i] as unknown[] | null;
    if (op === "save") push();
    else if (op === "restore") pop();
    else if (op === "transform" && isMatrix(args)) ctm = concat(ctm, Array.from(args as unknown as number[]) as Matrix);
    else if (op === "paintFormXObjectBegin") {
      push();
      if (args && isMatrix(args[0])) ctm = concat(ctm, Array.from(args[0] as unknown as number[]) as Matrix);
    } else if (op === "paintFormXObjectEnd") pop();
    else if (FILL_COLOR_OPS.has(op)) fillWhite = isWhite(args);
    else if (op === "constructPath" && args) {
      // pdf.js 5: [lệnh tô / kẻ, dữ liệu đường, [minX, minY, maxX, maxY]]
      const paint = name.get(args[0] as number) ?? "";
      const mm = args[2] as ArrayLike<number> | undefined;
      if (!mm || mm.length < 4 || paint === "endPath" || paint === "") return;
      const kind = /stroke/i.test(paint) ? "stroke" : "fill";
      marks.push({ ...boxThrough(ctm, mm[0], mm[1], mm[2], mm[3]), kind, white: kind === "fill" && fillWhite });
    } else if (IMAGE_OPS.has(op)) {
      marks.push({ ...boxThrough(ctm, 0, 0, 1, 1), kind: "image", white: false });
    }
  });
  return marks;
}

/**
 * Đọc hình dạng `maxPages` trang đầu của một vận đơn. Ném lỗi khi tệp hỏng — nơi gọi (script
 * đo) in lỗi rồi đi tiếp đơn khác.
 */
export async function readLabelGeometry(pdf: Uint8Array, maxPages = 2): Promise<LabelGeometry> {
  const unpdf = await import("unpdf");
  const pdfjs = (await (unpdf as unknown as { getResolvedPDFJS(): Promise<{ OPS: Record<string, number> }> }).getResolvedPDFJS());
  // pdf.js giữ luôn vùng nhớ được trao → trao BẢN SAO.
  const doc = await unpdf.getDocumentProxy(new Uint8Array(pdf));
  try {
    const pages: PageGeometry[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = (await doc.getPage(n)) as unknown as PdfPage;
      const origin: [number, number] = [page.view[0] ?? 0, page.view[1] ?? 0];
      const content = await page.getTextContent();
      const items = (content.items as { str?: string; transform?: number[]; width?: number; height?: number }[])
        .filter((i) => typeof i.str === "string" && Array.isArray(i.transform))
        .map((i) => ({
          str: i.str as string,
          x: i.transform![4] - origin[0],
          y: i.transform![5] - origin[1],
          width: i.width || 0,
          height: i.height || Math.abs(i.transform![3]) || 0,
        }));
      pages.push({
        width: page.view[2] - origin[0],
        height: page.view[3] - origin[1],
        rotate: page.rotate || 0,
        textItems: items.filter((i) => i.str.trim()).length,
        lines: groupGeoLines(items),
        // Thân chữ ≈ từ đường gốc lên 0,75 cỡ chữ (bỏ khoảng trống phía trên và chân chữ).
        runs: items
          .filter((i) => i.str.trim())
          .map((i) => ({ left: i.x, right: i.x + i.width, bottom: i.y, top: i.y + i.height * 0.75 })),
        marks: readMarks(pdfjs.OPS, await page.getOperatorList(), origin),
      });
    }
    return { pageCount: doc.numPages, pages };
  } finally {
    try {
      await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
    } catch {
      // bỏ qua
    }
  }
}

// ── Phân tích thuần (không đụng PDF) ────────────────────────────────────────────

export interface Rule {
  y: number;
  left: number;
  right: number;
}

/**
 * Các nét kẻ NGANG đủ dài (≥ `minShare` bề ngang trang): cạnh trên / dưới của ô có viền, và
 * thanh tô đặc mỏng ≤ 2 pt. Đây là "đường biên" của các ô trên tem.
 */
export function horizontalRules(page: PageGeometry, minShare = 0.4): Rule[] {
  const min = page.width * minShare;
  const out: Rule[] = [];
  const add = (y: number, left: number, right: number) => {
    if (!out.some((r) => Math.abs(r.y - y) <= 0.75 && Math.abs(r.left - left) <= 2 && Math.abs(r.right - right) <= 2)) {
      out.push({ y, left, right });
    }
  };
  for (const m of page.marks) {
    if (m.white || m.kind === "image" || m.right - m.left < min) continue;
    const thin = m.top - m.bottom <= 2;
    if (thin) add((m.top + m.bottom) / 2, m.left, m.right);
    else if (m.kind === "stroke") {
      add(m.top, m.left, m.right);
      add(m.bottom, m.left, m.right);
    }
  }
  return out.sort((a, b) => b.y - a.y);
}

/**
 * Ô chứa một dòng chữ: nét kẻ ngang gần nhất PHÍA TRÊN và PHÍA DƯỚI dòng đó (nét phải phủ qua
 * mép trái của dòng). `bottom` null = không có nét nào bên dưới (ô mở tới đáy trang).
 */
export function boxAround(page: PageGeometry, line: GeoLine): { left: number; right: number; top: number; bottom: number | null } | null {
  const rules = horizontalRules(page).filter((r) => r.left <= line.x + 1 && r.right >= line.x - 1);
  const above = rules.filter((r) => r.y > line.y + 1).sort((a, b) => a.y - b.y)[0];
  if (!above) return null;
  const below = rules.filter((r) => r.y < line.y - 1).sort((a, b) => b.y - a.y)[0];
  return { left: above.left, right: above.right, top: above.y, bottom: below ? below.y : null };
}

export interface Band {
  bottom: number;
  top: number;
}

/**
 * Các DẢI GIẤY TRỐNG chạy hết bề ngang trang, cao ≥ `minHeight` pt, cao nhất trước. "Trống" =
 * không có chữ, không có ô tô đặc / mã vạch, không có ảnh, không có nét kẻ ngang. Nét kẻ DỌC
 * của một ô có viền không tính — ruột một ô để trống vẫn là giấy trống.
 */
export function emptyBands(page: PageGeometry, minHeight = 14): Band[] {
  const busy: Band[] = [];
  for (const l of page.lines) busy.push({ bottom: l.y - l.height * 0.25, top: l.y + l.height });
  for (const m of page.marks) {
    if (m.white) continue;
    if (m.kind === "stroke" && m.top - m.bottom > 2) {
      busy.push({ bottom: m.bottom - 0.5, top: m.bottom + 0.5 }, { bottom: m.top - 0.5, top: m.top + 0.5 });
    } else busy.push({ bottom: m.bottom, top: m.top });
  }
  busy.sort((a, b) => a.bottom - b.bottom);
  const gaps: Band[] = [];
  let cursor = 0;
  for (const b of busy) {
    if (b.bottom - cursor >= minHeight) gaps.push({ bottom: cursor, top: b.bottom });
    cursor = Math.max(cursor, b.top);
  }
  if (page.height - cursor >= minHeight) gaps.push({ bottom: cursor, top: page.height });
  return gaps.sort((a, b) => b.top - b.bottom - (a.top - a.bottom));
}

/** Mép dưới cùng còn có mực (chữ, nét, ảnh) trên trang; null khi trang trắng. */
export function lowestInk(page: PageGeometry): number | null {
  const ys = [...page.lines.map((l) => l.y), ...page.marks.filter((m) => !m.white).map((m) => m.bottom)];
  return ys.length ? Math.min(...ys) : null;
}

/**
 * Khung của MÃ VẠCH và ẢNH (mã QR, logo) trên trang. Mã vạch vẽ bằng nét = một cụm ≥ 10 thanh
 * tô đặc hẹp (≤ 6 pt) cao bằng nhau; mã vạch / QR là ảnh thì lấy khung ảnh.
 */
export function codeBoxes(page: PageGeometry): Box[] {
  const out: Box[] = page.marks.filter((m) => m.kind === "image").map(({ left, bottom, right, top }) => ({ left, bottom, right, top }));
  const groups = new Map<string, Mark[]>();
  for (const m of page.marks) {
    if (m.kind !== "fill" || m.white) continue;
    if (m.right - m.left > 6 || m.top - m.bottom < 12) continue;
    const key = `${Math.round(m.bottom)}:${Math.round(m.top)}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  for (const bars of groups.values()) {
    if (bars.length < 10) continue;
    out.push({
      left: Math.min(...bars.map((b) => b.left)),
      right: Math.max(...bars.map((b) => b.right)),
      bottom: bars[0].bottom,
      top: bars[0].top,
    });
  }
  return out;
}

/** Khoảng cách (pt) giữa hai khung; 0 khi chạm / chồng nhau. */
export function gapBetween(a: Box, b: Box): number {
  const dx = Math.max(0, a.left - b.right, b.left - a.right);
  const dy = Math.max(0, a.bottom - b.top, b.bottom - a.top);
  return Math.hypot(dx, dy);
}

export interface GeometryDiff {
  /** Dòng của tệp gốc vẫn nằm đúng chỗ cũ ở tệp biến thể (cùng trang, cùng chữ, lệch ≤ 2 pt). */
  kept: number;
  /** Dòng của tệp gốc không còn / đã dời chỗ. */
  gone: { page: number; line: GeoLine }[];
  /** Dòng chỉ tệp biến thể có. */
  added: { page: number; line: GeoLine }[];
}

/** So lớp chữ của hai bản cùng một kiện (tệp gốc đang in ↔ một loại phiếu khác). */
export function diffGeometry(base: LabelGeometry, variant: LabelGeometry): GeometryDiff {
  const same = (a: GeoLine, b: GeoLine) => a.text === b.text && Math.abs(a.y - b.y) <= 2 && Math.abs(a.x - b.x) <= 2;
  const out: GeometryDiff = { kept: 0, gone: [], added: [] };
  const pages = Math.max(base.pages.length, variant.pages.length);
  for (let p = 0; p < pages; p++) {
    const a = base.pages[p]?.lines ?? [];
    const b = variant.pages[p]?.lines ?? [];
    for (const line of a) {
      if (b.some((x) => same(x, line))) out.kept += 1;
      else out.gone.push({ page: p + 1, line });
    }
    for (const line of b) if (!a.some((x) => same(x, line))) out.added.push({ page: p + 1, line });
  }
  return out;
}

// ── Vùng hàng hóa theo sàn ─────────────────────────────────────────────────────

/**
 * Chữ của một dòng đưa về dạng để so mốc: bỏ dấu, bỏ MỌI khoảng trắng, chữ thường. Tem Shopee thật
 * (đo 10/12) vẽ chữ có dấu ghép thành từng mảnh rời — lớp chữ đọc ra "N ộ i dung hàng", so thẳng
 * với "nội dung hàng" không bao giờ khớp.
 */
export function anchorKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/**
 * Dòng mốc của vùng hàng hóa trên tem từng sàn — so trên `anchorKey(dòng)` (không dấu, không khoảng
 * trắng). Sàn chưa biết chữ thật thì để nhiều cách viết.
 */
export const GOODS_ANCHORS: Record<"SHOPEE" | "TIKTOK" | "LAZADA", RegExp> = {
  // Bảng sản phẩm của phiếu đóng gói TikTok: tem mẫu ghi "Tổng N mặt hàng"; tem thật (đo 10/12) là
  // dòng tiêu đề tiếng Anh "Product Name | SKU | Seller SKU | Qty".
  TIKTOK: /tong\d+mathang|total\d+items?|productname.*qty/,
  // Ô "Nội dung hàng (Tổng SL sản phẩm: N)" của tem Shopee VN.
  SHOPEE: /noidunghang/,
  // Tem Lazada: CHƯA thấy phiếu thật — đoán theo tem Shopee + cách gọi thường gặp.
  LAZADA: /noidunghang|danhsachsanpham|item(list|name|description)|productname/,
};

export interface GoodsZone {
  anchor: GeoLine;
  left: number;
  right: number;
  top: number;
  /** Đáy của vùng. TikTok: ô mở xuống đáy tem → lấy mép mực thấp nhất của trang. */
  bottom: number;
  /** "box" = đo từ nét kẻ quanh dòng mốc; "guess" = không thấy nét kẻ, ước lượng từ dòng mốc. */
  how: "box" | "guess";
}

/** Vùng hàng hóa trên trang đầu của một tem; null khi không thấy dòng mốc. */
export function measureGoodsZone(platform: keyof typeof GOODS_ANCHORS, page: PageGeometry): GoodsZone | null {
  const anchor = page.lines.find((l) => GOODS_ANCHORS[platform].test(anchorKey(l.text)));
  if (!anchor) return null;
  const box = boxAround(page, anchor);
  const floor = lowestInk(page) ?? 0;
  if (!box) {
    return { anchor, left: anchor.x, right: page.width - anchor.x, top: anchor.y + anchor.height + 5, bottom: floor, how: "guess" };
  }
  // TikTok: bảng sản phẩm chạy từ dòng tiêu đề xuống hết tem, không dừng ở nét kẻ kế tiếp.
  const bottom = platform === "TIKTOK" ? floor : (box.bottom ?? floor);
  return { anchor, left: box.left, right: box.right, top: box.top, bottom, how: "box" };
}

// ---------- soi MẢNH GIỮ của kiểu "Rút gọn" trên một tem ----------

export interface PieceReport {
  /** Theo thứ tự `keep` của khuôn: số mẩu chữ nằm TRỌN trong mảnh, số mẩu bị mép mảnh CẮT NGANG. */
  pieces: { whole: number; cut: Box[] }[];
  /** Mã vạch / ảnh của tem: nằm trọn trong một mảnh · bị mép mảnh cắt · không thuộc mảnh nào (bị bỏ). */
  codes: { whole: number; cut: Box[]; dropped: number };
}

/**
 * Mỗi mảnh giữ là một khung cắt trên trang gốc. Chữ / mã nằm vắt qua mép khung sẽ in ra DỞ DANG —
 * đây là thứ phải bằng 0 trước khi bật kiểu Rút gọn cho một khuôn. Thuần hàm, chỉ đọc hình học.
 */
export function pieceReport(page: PageGeometry, keep: { from: Box }[], tolerance = 0.6): PieceReport {
  const inside = (b: Box, r: Box) =>
    b.left >= r.left - tolerance && b.right <= r.right + tolerance && b.bottom >= r.bottom - tolerance && b.top <= r.top + tolerance;
  const touches = (b: Box, r: Box) =>
    Math.min(b.right, r.right) - Math.max(b.left, r.left) > tolerance && Math.min(b.top, r.top) - Math.max(b.bottom, r.bottom) > tolerance;
  const runs = page.runs ?? [];
  const pieces = keep.map(({ from }) => ({
    whole: runs.filter((b) => inside(b, from)).length,
    cut: runs.filter((b) => touches(b, from) && !inside(b, from)),
  }));
  const codes = { whole: 0, cut: [] as Box[], dropped: 0 };
  for (const c of codeBoxes(page)) {
    if (keep.some(({ from }) => inside(c, from))) codes.whole += 1;
    else if (keep.some(({ from }) => touches(c, from))) codes.cut.push(c);
    else codes.dropped += 1;
  }
  return { pieces, codes };
}

// ---------- KHỐI MỰC: mã QR / mã vạch vẽ bằng nét (không phải ảnh) ----------

export interface InkBlock extends Box {
  /** Số miếng tô đen tạo nên khối (1 = cả khối là một đường vẽ). */
  parts: number;
}

/**
 * Tem TikTok vẽ mã vạch / QR bằng ĐƯỜNG TÔ chứ không nhúng ảnh (đo 10/12/2026: `codeBoxes` chỉ thấy
 * hai logo) → gom các miếng tô không trắng nằm sát nhau (hở ≤ `gap` pt) thành khối, giữ khối đủ lớn
 * (mỗi chiều ≥ `minSide` pt) — ô vuông là QR, dải ngang là mã vạch. Chỉ đọc hình học, không giải mã.
 */
export function inkBlocks(page: PageGeometry, minSide = 12, gap = 1.5): InkBlock[] {
  const fills = page.marks.filter(
    (m) => m.kind === "fill" && !m.white && m.right - m.left < page.width * 0.9 && m.top - m.bottom < page.height * 0.9
  );
  const parent = fills.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < fills.length; i++) {
    for (let j = i + 1; j < fills.length; j++) {
      const a = fills[i];
      const b = fills[j];
      if (a.left - b.right > gap || b.left - a.right > gap || a.bottom - b.top > gap || b.bottom - a.top > gap) continue;
      parent[find(i)] = find(j);
    }
  }
  const blocks = new Map<number, InkBlock>();
  fills.forEach((m, i) => {
    const root = find(i);
    const b = blocks.get(root);
    if (!b) blocks.set(root, { left: m.left, bottom: m.bottom, right: m.right, top: m.top, parts: 1 });
    else {
      b.left = Math.min(b.left, m.left);
      b.bottom = Math.min(b.bottom, m.bottom);
      b.right = Math.max(b.right, m.right);
      b.top = Math.max(b.top, m.top);
      b.parts += 1;
    }
  });
  return [...blocks.values()]
    .filter((b) => b.right - b.left >= minSide && b.top - b.bottom >= minSide)
    .sort((a, b) => b.top - a.top || a.left - b.left);
}
