import { describe, expect, it } from "vitest";
import type { BlockContent, TableRow } from "../layout/content";
import { composeFooter, composeSheets, composeZone, planFooter } from "../layout/compose";
import { printable, truncateEnd, truncateStart, wrapText } from "../layout/measure";
import { expectInside, fakeMeasurer } from "./helpers";
import type { Composed, DrawOp, Frame } from "../layout/ops";
import { fitRows } from "../layout/rows";

const ZONE: Frame = { width: 280, height: 124 };
const row = (i: number, over: Partial<TableRow> = {}): TableRow => ({
  quantity: (i % 3) + 1,
  parts: [
    { role: "variant", text: "Đen, L", bold: false },
    { role: "sku", text: `SKU-${i}`, bold: true },
  ],
  location: null,
  ...over,
});
const tableOf = (n: number, over: Partial<TableRow> = {}): BlockContent => {
  const rows = Array.from({ length: n }, (_, i) => row(i, over));
  return { type: "table", rows, totalQuantity: rows.reduce((s, r) => s + r.quantity, 0) };
};

const texts = (ops: DrawOp[]) => ops.filter((o): o is Extract<DrawOp, { op: "text" }> => o.op === "text");
const skuCount = (c: Composed) => texts(c.ops).filter((t) => t.bold && t.text.startsWith("SKU-")).length;

describe("fitRows — SKU không bao giờ bị cắt (khách báo 17/12)", () => {
  const m = fakeMeasurer;
  const NAME = "Nước xả vải Hygiene Thái Lan đậm đặc hương thơm lâu, mềm vải, chống nhăn, an toàn cho da nhạy cảm";
  const full = (i: number, sku: string | null, variant: string | null = `Hương số ${i}, Chai 1 lít`): TableRow => ({
    quantity: 1 + (i % 3),
    parts: [
      { role: "name", text: NAME, bold: false },
      ...(variant ? [{ role: "variant" as const, text: variant, bold: false }] : []),
      ...(sku ? [{ role: "sku" as const, text: sku, bold: true }] : []),
    ],
    location: null,
  });
  const area = (width: number, height: number) => ({ x: 4, y: 4, width, bottom: 4 + height });
  const boldText = (ops: DrawOp[]) => texts(ops).filter((t) => t.bold && !/^x\d+$/.test(t.text)).map((t) => t.text).join(" ");
  const allText = (ops: DrawOp[]) => texts(ops).map((t) => t.text).join(" ");

  it("ca của khách: ô hàng hóa tem Shopee, một món SKU 26 ký tự → SKU nằm trọn một dòng, thứ tự tên → phân loại → SKU", () => {
    const fit = fitRows(m, [full(1, "XẢ HYGIENE 1L-CAM SUNSHINE")], area(192, 112))!;
    const t = texts(fit.ops);
    expect(allText(fit.ops)).not.toContain("…");
    const nameY = t.find((x) => x.text.startsWith("Nước xả"))!.y;
    const variantY = t.find((x) => x.text.startsWith("Hương số"))!.y;
    const sku = t.find((x) => x.text === "XẢ HYGIENE 1L-CAM SUNSHINE")!;
    expect(nameY).toBeLessThan(variantY);
    expect(variantY).toBeLessThanOrEqual(sku.y);
    expect(sku.size).toBeGreaterThanOrEqual(9);
    // Ô số lượng nằm cùng dòng với SKU.
    expect(t.find((x) => x.text === "x2")!.y).toBeCloseTo(sku.y, 5);
  });

  it.each([1, 2, 3, 5, 8, 12, 16])("%i món, mọi bề rộng khung: hoặc in đủ SKU + phân loại từng món, hoặc báo tràn", (n) => {
    const rows = Array.from({ length: n }, (_, i) => full(i, `BO-THE-THAO-NAM-NU-2026-XANH-NAVY-${i}`));
    for (const [w, h] of [[192, 112], [231, 36], [269, 120], [270, 210]]) {
      const fit = fitRows(m, rows, area(w, h));
      if (!fit) continue;
      const glued = boldText(fit.ops).replace(/ /g, "");
      const plain = allText(fit.ops);
      for (let i = 0; i < n; i++) {
        expect(glued, `${w}×${h}`).toContain(`BO-THE-THAO-NAM-NU-2026-XANH-NAVY-${i}`);
        expect(plain.replace(/ · /g, " "), `${w}×${h}`).toMatch(new RegExp(`Hương số ${i}, Chai 1 lít`.replace(/ /g, "\\s")));
      }
      for (const t of texts(fit.ops)) {
        expect(t.x + m.width(t.text, t.size, t.bold)).toBeLessThanOrEqual(4 + w + 0.01);
        expect(t.y).toBeLessThanOrEqual(4 + h + 0.01);
      }
    }
  });

  it("SKU dài hơn cả dòng: ngắt sau dấu nối, ghép lại đủ từng ký tự", () => {
    const sku = "BO-THE-THAO-NAM-NU-MUA-HE-2026-XANH-NAVY-XL";
    const fit = fitRows(m, [full(1, sku)], area(192, 112))!;
    const lines = texts(fit.ops).filter((t) => t.bold && !/^x\d+$/.test(t.text));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((l) => l.text).join("")).toBe(sku);
    for (const l of lines.slice(0, -1)) expect(l.text.endsWith("-")).toBe(true);
  });

  it("chật chỗ: TÊN nhường trước (rút …); dòng không có SKU vẫn còn tên để nhận ra món", () => {
    const rows = [full(0, "SKU-0"), full(1, "SKU-1"), full(2, null, null), full(3, null, "Đen")];
    const fit = fitRows(m, rows, area(192, 60))!;
    const cut = texts(fit.ops).filter((t) => t.text.endsWith("…"));
    expect(cut.length).toBeGreaterThan(0);
    for (const t of cut) expect(t.text.startsWith("Nước")).toBe(true);
    expect(texts(fit.ops).filter((t) => t.text.startsWith("Nước")).length).toBeGreaterThanOrEqual(2);
    expect(boldText(fit.ops)).toContain("SKU-1");
  });

  it("vị trí kệ dài: lấy dòng riêng, không cắt; SKU vẫn đủ", () => {
    const row = { ...full(1, "AT01-DEN-L", "Đen, L"), location: "Kho Bình Tân › Kệ A1 › Tầng 2" };
    const fit = fitRows(m, [row], area(192, 112))!;
    expect(texts(fit.ops).some((t) => t.text === "Kho Bình Tân › Kệ A1 › Tầng 2")).toBe(true);
    expect(boldText(fit.ops)).toContain("AT01-DEN-L");
  });

  it("chữ co dần khi nhiều dòng; quá sức chứa → null", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => row(i));
    expect(fitRows(m, rows(3), area(272, 100))).toMatchObject({ columns: 1, size: 11 });
    expect(fitRows(m, rows(10), area(272, 100))!.size).toBeLessThan(9);
    expect(fitRows(m, rows(20), area(272, 100))!.columns).toBe(2);
    expect(fitRows(m, rows(200), area(272, 100))).toBeNull();
    expect(fitRows(m, rows(1), area(272, 2))).toBeNull();
  });
});

describe("đo + cắt chữ", () => {
  const m = fakeMeasurer;
  it("printable: bỏ ký tự phông không có, không để khoảng trắng mồ côi trước dấu câu", () => {
    expect(printable(m, "🔥 Áo  thun 新款 cotton", false)).toBe("Áo thun cotton");
    expect(printable(m, "Đen 黑色, L", false)).toBe("Đen, L");
  });
  it("truncateEnd / truncateStart: vừa bề rộng, giữ đúng đầu / đuôi", () => {
    const end = truncateEnd(m, "Áo thun nam cổ tròn", 10, false, 50);
    expect(end.endsWith("…")).toBe(true);
    expect(m.width(end, 10, false)).toBeLessThanOrEqual(50);
    const start = truncateStart(m, "Kho Bình Tân › Kệ A1 › T2", 10, false, 50);
    expect(start.startsWith("…")).toBe(true);
    expect(start.endsWith("T2")).toBe(true);
    expect(truncateEnd(m, "abc", 10, false, 0)).toBe("");
    expect(truncateEnd(m, "abc", 10, false, 100)).toBe("abc");
  });
  it("wrapText: đủ chữ khi không giới hạn; quá số dòng thì dòng cuối có … và báo truncated", () => {
    const text = "một hai ba bốn năm sáu bảy tám chín mười";
    const all = wrapText(m, text, 10, false, () => 60, 99);
    expect(all.truncated).toBe(false);
    expect(all.lines.join(" ")).toBe(text);
    for (const l of all.lines) expect(m.width(l, 10, false)).toBeLessThanOrEqual(60);
    const cut = wrapText(m, text, 10, false, () => 60, 2);
    expect(cut.lines).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    expect(cut.lines[1].endsWith("…")).toBe(true);
    expect(m.width(cut.lines[1], 10, false)).toBeLessThanOrEqual(60);
  });
  it("wrapText: từ dài hơn cả dòng bị cắt theo ký tự, không mất chữ", () => {
    const r = wrapText(m, "A".repeat(50), 10, false, () => 60, 99);
    expect(r.lines.join("")).toBe("A".repeat(50));
  });
});

describe("composeZone", () => {
  const m = fakeMeasurer;
  it("khung luôn được phủ trắng + viền trước tiên", () => {
    const c = composeZone([tableOf(1)], ZONE, m);
    expect(c.ops[0]).toEqual({ op: "rect", x: 0, y: 0, w: 280, h: 124, fill: "white", stroke: 0.8 });
  });

  it.each([1, 3, 8, 9, 10, 15, 20, 26])("%i dòng: in ĐỦ mọi dòng, không lọt khung", (n) => {
    const c = composeZone([tableOf(n)], ZONE, m);
    expect(c.overflow).toBe(false);
    expect(skuCount(c)).toBe(n);
    expect(c.table?.rows).toBe(n);
    expectInside(c, m);
  });

  it("quá sức chứa: báo tràn, KHÔNG in dở bảng, ghi rõ số dòng + số sản phẩm", () => {
    const c = composeZone([{ type: "badge", text: "70 MÓN", style: "solid" }, tableOf(45)], ZONE, m);
    expect(c.overflow).toBe(true);
    expect(c.table).toBeNull();
    expect(skuCount(c)).toBe(0);
    expect(texts(c.ops).some((t) => t.text.startsWith("45 dòng hàng") && t.text.includes("xem tờ kèm"))).toBe(true);
    expectInside(c, m);
  });

  it("số lượng từ 2: ô đảo màu (nền đen, chữ trắng); số lượng 1: chữ đen", () => {
    const c = composeZone([tableOf(1, { quantity: 2 })], ZONE, m);
    expect(c.ops.some((o) => o.op === "rect" && o.fill === "black")).toBe(true);
    expect(texts(c.ops).find((t) => t.text === "x2")?.ink).toBe("white");
    const one = composeZone([tableOf(1, { quantity: 1 })], ZONE, m);
    expect(one.ops.filter((o) => o.op === "rect" && o.fill === "black")).toHaveLength(0);
    expect(texts(one.ops).find((t) => t.text === "x1")?.ink).toBe("black");
  });

  it("số lượng nằm ở CUỐI dòng SKU, sát mép phải; dòng bắt đầu sát mép trái bằng phân loại (anh Trung 10/12, 17/12)", () => {
    const c = composeZone([tableOf(3, { quantity: 2 })], ZONE, m);
    const sku = texts(c.ops).filter((t) => t.text.startsWith("SKU-"));
    const qty = texts(c.ops).filter((t) => t.text === "x2");
    expect(sku).toHaveLength(3);
    expect(qty).toHaveLength(3);
    const variant = texts(c.ops).filter((t) => t.text === "Đen, L");
    expect(variant).toHaveLength(3);
    for (const t of variant) expect(t.x).toBeLessThan(8);
    sku.forEach((t, i) => {
      expect(t.x).toBeGreaterThan(variant[i].x);
      expect(t.y).toBe(qty[i].y);
    });
    for (const t of qty) expect(t.x).toBeGreaterThan(ZONE.width - 30);
    const boxes = c.ops.filter((o): o is Extract<DrawOp, { op: "rect" }> => o.op === "rect" && o.fill === "black");
    for (const b of boxes) expect(b.x + b.w).toBeGreaterThan(ZONE.width - 6);
    expectInside(c, m);
  });

  it("bảng hai cột: mỗi cột có ô số lượng ở cuối CỘT ĐÓ, không dồn hết về mép phải khung", () => {
    const c = composeZone([tableOf(16, { quantity: 3 })], ZONE, m);
    expect(c.table?.columns).toBe(2);
    const qty = texts(c.ops).filter((t) => t.text === "x3");
    expect(qty).toHaveLength(16);
    expect(qty.filter((t) => t.x < ZONE.width / 2)).toHaveLength(8);
    expect(qty.filter((t) => t.x > ZONE.width - 30)).toHaveLength(8);
  });

  it("khung ghi chú riêng của mẫu khuyết (style notes): chữ lấy cỡ lớn nhất vừa khung, xếp từ đỉnh, dòng nhắn đứng sau ghi chú", () => {
    const frame: Frame = { width: 277.6, height: 101.2 };
    const contents: BlockContent[] = [
      { type: "note", label: "Khách nhắn:", text: "Giao giờ hành chính giúp em" },
      { type: "note", label: "Shop ghi:", text: "Tặng kèm móc khóa" },
      { type: "line", text: "Cảm ơn bạn đã mua hàng" },
    ];
    const c = composeZone(contents, frame, m, "notes");
    expect(c.truncatedNotes).toBe(false);
    expect(c.dropped).toEqual([]);
    const note = texts(c.ops).find((t) => t.text.startsWith("Giao giờ"))!;
    // Ba dòng ngắn trong khung cao 101 pt → cỡ trần 13.
    expect(note.size).toBe(13);
    expect(note.y).toBeLessThan(20);
    const msg = texts(c.ops).find((t) => t.text.startsWith("Cảm ơn"))!;
    expect(msg.size).toBe(13);
    expect(msg.y).toBeGreaterThan(note.y);
    // Dòng nhắn không còn đóng ô nhỏ ở đáy: chỉ có khung ngoài là hình chữ nhật.
    expect(c.ops.filter((o) => o.op === "rect")).toHaveLength(1);
    expectInside(c, m);
  });

  it("khung ghi chú chỉ có dòng nhắn của shop: chữ to dùng hết khung, không nằm lọt thỏm ở đáy (anh Trung 10/12)", () => {
    const frame: Frame = { width: 277.6, height: 72.8 };
    const text = "In ở đuôi tờ phiếu, dài thì tự xuống dòng; bấm Enter để tự ngắt dòng (tối đa 3 dòng). Để trống thì không in";
    const c = composeZone([{ type: "line", text }], frame, m, "notes");
    expect(c.dropped).toEqual([]);
    const lines = texts(c.ops);
    // 107 ký tự trong khung 277,6 × 72,8: chữ phải to hơn cỡ 8 của ô dòng nhắn cũ và bắt đầu từ đỉnh khung.
    expect(lines[0].size).toBeGreaterThanOrEqual(10);
    expect(lines[0].y).toBeLessThan(20);
    const last = lines[lines.length - 1];
    expect(frame.height - last.y).toBeLessThan(lines[0].size * 2 + 8);
    expect(lines.map((l) => l.text).join(" ").replace(/\s+/g, " ")).toBe(text);
    expectInside(c, m);
  });

  it("khung ghi chú KHUYẾT GÓC (ôm ô mã QR của tem): không phủ trắng góc khuyết, chữ ngang góc khuyết né sang phải, chữ bên dưới về sát lề", () => {
    const frame: Frame = { width: 266, height: 88.2, notch: { width: 47.4, height: 52.5 } };
    const note = "Shop ơi giao giờ hành chính giúp em, gọi trước khi giao khoảng 15 phút vì nhà trong ngõ sâu khó tìm. Nếu em không nghe máy thì gửi ở quán tạp hóa đầu ngõ, nói là hàng của Hạnh. Áo em lấy đúng màu be nhạt như ảnh thứ ba";
    const c = composeZone(
      [
        { type: "note", label: "Khách nhắn:", text: note },
        { type: "line", text: "Quay video khi mở hàng" },
      ],
      frame,
      m,
      "notes"
    );
    expect(c.truncatedNotes).toBe(false);
    expect(c.dropped).toEqual([]);
    expect(c.textSize).toBeGreaterThanOrEqual(7);
    // Hai mảnh phủ trắng, không mảnh nào chạm góc khuyết; không có viền chữ nhật trùm cả khung.
    const rects = c.ops.filter((o): o is Extract<DrawOp, { op: "rect" }> => o.op === "rect");
    expect(rects).toHaveLength(2);
    for (const r of rects) {
      expect(r.stroke).toBeUndefined();
      expect(r.x < 47.4 && r.y < 52.5).toBe(false);
    }
    // Viền hình chữ L: sáu cạnh + một nét ngăn dòng nhắn; không nét nào cắt ngang góc khuyết.
    const rules = c.ops.filter((o): o is Extract<DrawOp, { op: "line" }> => o.op === "line");
    expect(rules).toHaveLength(7);
    for (const l of rules) expect(Math.min(l.x1, l.x2) < 47.4 - 0.01 && Math.min(l.y1, l.y2) < 52.5 - 0.01).toBe(false);
    // Chữ: dòng có đỉnh còn nằm ngang góc khuyết thì bắt đầu bên phải góc khuyết; có ít nhất một dòng bên dưới về sát lề trái.
    const lines = texts(c.ops);
    for (const t of lines) if (t.y - t.size < 52.5) expect(t.x).toBeGreaterThanOrEqual(47.4);
    expect(lines.some((t) => t.y - t.size > 52.5 && t.x < 10)).toBe(true);
    expect(lines.map((t) => t.text).join(" ")).toContain("Quay video khi mở hàng");
    expectInside(c, m);
  });

  it("khung ghi chú: nội dung dài thì chữ co dần, vẫn in đủ trước khi phải cắt", () => {
    const frame: Frame = { width: 277.6, height: 72.8 };
    const c = composeZone(
      [
        { type: "note", label: "Khách nhắn:", text: "Shop ơi giao giờ hành chính giúp em, gọi trước khi giao khoảng 15 phút vì nhà trong ngõ sâu khó tìm." },
        { type: "note", label: "Shop ghi:", text: "Tặng kèm 1 móc khóa, kiểm tra tem trước khi gói" },
        { type: "line", text: "Quay video khi mở hàng" },
      ],
      frame,
      m,
      "notes"
    );
    expect(c.truncatedNotes).toBe(false);
    expect(c.dropped).toEqual([]);
    const size = texts(c.ops)[0].size;
    expect(size).toBeLessThan(13);
    expect(size).toBeGreaterThanOrEqual(7);
    expect(new Set(texts(c.ops).map((t) => t.size)).size).toBe(1);
    expectInside(c, m);
  });

  it("ghi chú vừa KHÍT chỗ còn lại thì không bị rớt mất ghi chú cuối (lỗi làm tròn 10/12)", () => {
    // Ghi chú quá dài: cỡ chữ co về nhỏ nhất, dòng nhắn lùi còn một dòng, ghi chú đầu cắt bớt nhưng ghi chú thứ hai vẫn phải còn một dòng.
    const frame: Frame = { width: 277.6, height: 72.8 };
    const long = "Shop ơi giao giờ hành chính giúp em, gọi trước khi giao khoảng 15 phút vì nhà trong ngõ sâu khó tìm. ".repeat(12);
    const c = composeZone(
      [
        { type: "note", label: "Khách nhắn:", text: long },
        { type: "note", label: "Shop ghi:", text: "Tặng kèm 1 móc khóa" },
        { type: "line", text: "Quay video khi mở hàng\nCảm ơn bạn đã mua hàng" },
      ],
      frame,
      m,
      "notes"
    );
    expect(texts(c.ops).some((t) => t.text.startsWith("Shop ghi:"))).toBe(true);
    expect(c.truncatedNotes).toBe(true);
    expectInside(c, m);
  });

  it("tên rất dài + mã rất dài + hai vị trí kệ: SKU + phân loại in ĐỦ (xuống dòng), chỉ tên bị rút, không lọt khung", () => {
    const long: BlockContent = {
      type: "table",
      totalQuantity: 1,
      rows: [
        {
          quantity: 1,
          parts: [
            { role: "name", text: "tên ".repeat(200), bold: false },
            { role: "variant", text: "Xanh navy, XL", bold: false },
            { role: "sku", text: "MA-RAT-DAI-".repeat(8), bold: true },
          ],
          location: "Kho Bình Tân › Kệ A1 › T2 ×1; Kệ B3 › T4 ×2",
        },
      ],
    };
    const c = composeZone([long], ZONE, m);
    expectInside(c, m);
    const t = texts(c.ops).map((x) => x.text);
    expect(c.overflow).toBe(false);
    expect(texts(c.ops).filter((x) => x.bold && x.text !== "x1").map((x) => x.text).join("")).toBe("MA-RAT-DAI-".repeat(8));
    expect(t).toContain("Xanh navy, XL");
    expect(t.some((x) => x.startsWith("tên") && x.endsWith("…"))).toBe(true);
    expect(t.some((x) => x.endsWith("T4 ×2"))).toBe(true);
  });

  it("ba dấu + giờ in chật chỗ: dùng chữ rút gọn, vẫn chật thì bỏ giờ in và ghi vào dropped", () => {
    const badges: BlockContent[] = [
      { type: "badge", text: "12 MÓN", style: "solid" },
      { type: "badge", text: "HỎA TỐC", style: "solid" },
      { type: "badge", text: "IN LẠI · lần đầu 08/12 14:20", short: "IN LẠI 08/12 14:20", style: "outline" },
      { type: "aside", text: "In 09/12 21:05" },
    ];
    const wide = composeZone(badges, { width: 400, height: 60 }, m);
    expect(texts(wide.ops).some((t) => t.text === "IN LẠI · lần đầu 08/12 14:20")).toBe(true);
    expect(wide.dropped).toEqual([]);
    const mid = composeZone(badges, { width: 240, height: 60 }, m);
    expect(texts(mid.ops).some((t) => t.text === "IN LẠI 08/12 14:20")).toBe(true);
    expect(texts(mid.ops).some((t) => t.text === "In 09/12 21:05")).toBe(true);
    const narrow = composeZone(badges, { width: 200, height: 60 }, m);
    expect(narrow.dropped).toEqual(["aside"]);
    expect(texts(narrow.ops).some((t) => t.text === "In 09/12 21:05")).toBe(false);
    for (const c of [wide, mid, narrow]) expectInside(c, m);
  });

  it("ghi chú: còn chỗ thì in đủ; chật thì co chữ; hết cỡ mới cắt và báo truncatedNotes", () => {
    const note = (text: string): BlockContent => ({ type: "note", label: "Khách nhắn:", text });
    const short = composeZone([tableOf(2), note("Gọi trước khi giao")], ZONE, m);
    expect(short.truncatedNotes).toBe(false);
    const medium = composeZone([tableOf(2), note("giao giờ hành chính ".repeat(45))], ZONE, m);
    expect(medium.truncatedNotes).toBe(false);
    expect(Math.max(...texts(medium.ops).filter((t) => t.text.startsWith("Khách")).map((t) => t.size))).toBeLessThan(7);
    const long = composeZone([tableOf(2), note("giao giờ hành chính ".repeat(80))], ZONE, m);
    expect(long.truncatedNotes).toBe(true);
    expect(long.overflow).toBe(false);
    for (const c of [short, medium, long]) expectInside(c, m);
  });

  it("bảng được ưu tiên chỗ hơn ghi chú: bảng vẫn in đủ khi ghi chú rất dài", () => {
    const c = composeZone(
      [tableOf(14), { type: "note", label: "Khách nhắn:", text: "dặn dò ".repeat(100) }, { type: "note", label: "Shop ghi:", text: "x" }],
      ZONE,
      m
    );
    expect(c.overflow).toBe(false);
    expect(skuCount(c)).toBe(14);
    expect(texts(c.ops).some((t) => t.text.startsWith("Shop ghi:"))).toBe(true);
    expectInside(c, m);
  });

  it("không có nội dung: chỉ còn khung trắng", () => {
    expect(composeZone([], ZONE, m).ops).toHaveLength(1);
  });
});

describe("composeZone — cách đặt theo dáng khung (strip / panel)", () => {
  const m = fakeMeasurer;
  const COUNT: BlockContent = { type: "badge", text: "6 MÓN", style: "solid", big: { value: "6", unit: "MÓN" } };
  const EXPRESS: BlockContent = { type: "badge", text: "HỎA TỐC", style: "solid" };
  const note: BlockContent = { type: "note", label: "Khách nhắn:", text: "Gọi trước khi giao" };
  const STRIP: Frame = { width: 277.6, height: 43.7 };
  const PANEL: Frame = { width: 279.4, height: 217.7 };
  const rects = (c: Composed) => c.ops.filter((o): o is Extract<DrawOp, { op: "rect" }> => o.op === "rect");
  const blackBoxes = (c: Composed) => rects(c).filter((r) => r.fill === "black");
  const skuTexts = (c: Composed) => texts(c.ops).filter((t) => t.bold && t.text.startsWith("SKU-"));

  it("stack (mặc định) không đổi: dấu số món vẫn là một dấu trên hàng đầu, có đủ chữ '6 MÓN'", () => {
    const c = composeZone([COUNT, tableOf(3)], ZONE, m);
    expect(texts(c.ops).some((t) => t.text === "6 MÓN")).toBe(true);
    expect(c).toEqual(composeZone([COUNT, tableOf(3)], ZONE, m, "stack"));
  });

  it("strip: ô số món dựng ở mép trái cao hết dải, bảng nằm bên phải và được trọn chiều cao (3 dòng một cột cỡ 9)", () => {
    const c = composeZone([COUNT, tableOf(3)], STRIP, m, "strip");
    expectInside(c, m);
    const box = blackBoxes(c).sort((a, b) => b.h - a.h)[0];
    expect(box.x).toBeCloseTo(4, 1);
    expect(box.h).toBeCloseTo(STRIP.height - 8, 1);
    expect(texts(c.ops).some((t) => t.text === "6" && t.ink === "white")).toBe(true);
    expect(texts(c.ops).some((t) => t.text === "6 MÓN")).toBe(false);
    for (const t of skuTexts(c)) expect(t.x).toBeGreaterThan(box.x + box.w);
    expect(c.table).toEqual({ columns: 1, size: 9, rows: 3 });
    // Cùng đơn đó xếp chồng trong dải này thì mất một hàng cho dấu → phải chia hai cột chữ nhỏ.
    expect(composeZone([COUNT, tableOf(3)], STRIP, m, "stack").table!.columns).toBe(2);
  });

  it("strip: đơn một món (không có dấu số món) → không có ô, bảng dùng trọn bề ngang", () => {
    const c = composeZone([tableOf(1, { quantity: 1 })], STRIP, m, "strip");
    expect(blackBoxes(c)).toHaveLength(0);
    expect(texts(c.ops).find((t) => t.text === "Đen, L")!.x).toBeLessThan(30);
  });

  it("strip: dấu khác (hỏa tốc) vẫn nằm trên hàng dấu, bên phải ô số món", () => {
    const c = composeZone([COUNT, EXPRESS, tableOf(2)], STRIP, m, "strip");
    expectInside(c, m);
    const express = texts(c.ops).find((t) => t.text === "HỎA TỐC")!;
    expect(express.x).toBeGreaterThan(4 + 32);
  });

  it("panel: ô số món ở góc trên-phải; dòng nằm ngang ô đó né sang trái, dòng bên dưới dùng trọn bề ngang", () => {
    const long: Partial<TableRow> = {
      parts: [
        { role: "name", text: "tên sản phẩm rất dài ".repeat(6), bold: false },
        { role: "sku", text: "SKU-X", bold: true },
      ],
    };
    const c = composeZone([COUNT, tableOf(8, long)], PANEL, m, "panel");
    expectInside(c, m);
    const box = blackBoxes(c).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    expect(box.x + box.w).toBeCloseTo(PANEL.width - 4, 1);
    expect(box.y).toBeCloseTo(4, 1);
    const right = (t: { x: number; text: string; size: number; bold: boolean }) => t.x + m.width(t.text, t.size, t.bold);
    const beside = texts(c.ops).filter((t) => t.ink === "black" && t.y < box.y + box.h);
    const below = texts(c.ops).filter((t) => t.ink === "black" && t.y - t.size > box.y + box.h + 2);
    expect(beside.length).toBeGreaterThan(0);
    for (const t of beside) expect(right(t), `"${t.text}" đè ô số món`).toBeLessThanOrEqual(box.x - 1);
    expect(Math.max(...below.map(right))).toBeGreaterThan(box.x);
  });

  it("panel: đơn ít dòng in chữ to (cỡ 11), đơn 20 dòng vẫn một cột", () => {
    expect(composeZone([COUNT, tableOf(3)], PANEL, m, "panel").table).toEqual({ columns: 1, size: 11, rows: 3 });
    expect(composeZone([COUNT, tableOf(20)], PANEL, m, "panel").table!.columns).toBe(1);
    expect(composeZone([COUNT, tableOf(45)], PANEL, m, "panel").overflow).toBe(false);
  });

  it("panel: ghi chú bắt đầu DƯỚI ô số món (không chen ngang ô), có nét kẻ ngăn với bảng, chữ cỡ 8", () => {
    const c = composeZone([COUNT, tableOf(1), note], PANEL, m, "panel");
    expectInside(c, m);
    const label = texts(c.ops).find((t) => t.text.startsWith("Khách nhắn:"))!;
    expect(label.size).toBe(8);
    expect(label.y - label.size).toBeGreaterThanOrEqual(4 + 34);
    const rule = c.ops.find((o) => o.op === "line" && o.ink === "black" && o.y1 === o.y2 && o.y1 < label.y);
    expect(rule).toBeDefined();
  });
});

describe("composeSheets — tờ kèm", () => {
  const m = fakeMeasurer;
  const SHEET: Frame = { width: 273, height: 395 };
  const head = { orderCode: "DON123", trackingCode: "SPX999" };

  it("không có bảng: không có tờ kèm", () => {
    expect(composeSheets([{ type: "badge", text: "x", style: "solid" }], head, SHEET, m)).toEqual([]);
  });

  it.each([45, 90, 250])("%i dòng: chia đủ tờ, tổng số dòng in ra đúng bằng số dòng của đơn", (n) => {
    const sheets = composeSheets([tableOf(n)], head, SHEET, m);
    expect(sheets.length).toBeGreaterThanOrEqual(1);
    expect(sheets.reduce((s, c) => s + skuCount(c), 0)).toBe(n);
    sheets.forEach((c, i) => {
      expectInside(c, m);
      const t = texts(c.ops).map((x) => x.text);
      expect(t[0]).toBe("TỜ KÈM · Đơn DON123");
      expect(t[1]).toContain("Vận đơn SPX999");
      expect(t[1]).toContain(`Tờ ${i + 1}/${sheets.length}`);
    });
    if (n === 250) expect(sheets.length).toBeGreaterThan(1);
  });

  it("ghi chú in đủ ở tờ đầu", () => {
    const text = "giao giờ hành chính ".repeat(15).trim();
    const sheets = composeSheets([tableOf(60), { type: "note", label: "Khách nhắn:", text }], head, SHEET, m);
    expect(sheets[0].truncatedNotes).toBe(false);
    const drawn = texts(sheets[0].ops).filter((t) => t.size === 7 && !t.bold).map((t) => t.text).join(" ");
    expect(drawn).toContain(text);
  });
});

describe("dòng nhắn của shop — xuống dòng, ghim đáy khung, chân tem (anh Trung 10/12)", () => {
  const LONG = "Quay video khi mở hàng để được hỗ trợ đổi trả nhé, cảm ơn bạn đã mua hàng của shop rất nhiều";
  const line = (text: string): BlockContent => ({ type: "line", text });
  const msgTexts = (c: Composed, head: string) => texts(c.ops).filter((t) => t.bold && !t.text.startsWith("SKU-") && t.text !== head);

  it("dòng nhắn dài: XUỐNG DÒNG đủ chữ (không còn …), nằm DƯỚI bảng ở đáy khung, không lọt khung", () => {
    const c = composeZone([line(LONG), tableOf(3)], ZONE, fakeMeasurer);
    expectInside(c, fakeMeasurer);
    const msg = texts(c.ops).filter((t) => LONG.includes(t.text) && t.text.length > 10);
    expect(msg.length).toBeGreaterThanOrEqual(2);
    expect(msg.map((t) => t.text).join(" ")).toBe(LONG);
    expect(msg.some((t) => t.text.includes("…"))).toBe(false);
    const lastSku = Math.max(...texts(c.ops).filter((t) => t.text.startsWith("SKU-")).map((t) => t.y));
    expect(Math.min(...msg.map((t) => t.y))).toBeGreaterThan(lastSku);
    expect(Math.max(...msg.map((t) => t.y))).toBeGreaterThan(ZONE.height - 20);
    expect(c.dropped).not.toContain("message");
    expect(skuCount(c)).toBe(3);
  });

  it("shop tự xuống dòng: mỗi dòng của shop là một dòng in", () => {
    const c = composeZone([line("Cảm ơn bạn\nHàng dễ vỡ\nXin nhẹ tay"), tableOf(2)], ZONE, fakeMeasurer);
    const ys = ["Cảm ơn bạn", "Hàng dễ vỡ", "Xin nhẹ tay"].map((t) => texts(c.ops).find((o) => o.text === t)!.y);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
  });

  it("bảng chật chỗ: dòng nhắn lùi còn MỘT dòng (cắt …, ghi dropped) để bảng vẫn in đủ trong tờ", () => {
    const small: Frame = { width: 280, height: 60 };
    const c = composeZone([line(LONG), tableOf(8)], small, fakeMeasurer);
    expectInside(c, fakeMeasurer);
    expect(c.overflow).toBe(false);
    expect(skuCount(c)).toBe(8);
    expect(c.dropped).toContain("message");
    expect(texts(c.ops).filter((t) => t.text.endsWith("…") && LONG.startsWith(t.text.slice(0, 10)))).toHaveLength(1);
  });

  it("composeFooter: không có dòng nhắn → null; có → phủ trắng đúng khung, chữ nằm trọn trong khung", () => {
    const FOOT: Frame = { width: 277.6, height: 24.6 };
    expect(composeFooter([tableOf(3)], FOOT, fakeMeasurer)).toBeNull();
    const c = composeFooter([line(LONG), tableOf(3)], FOOT, fakeMeasurer)!;
    expectInside(c, fakeMeasurer);
    expect(c.ops[0]).toMatchObject({ op: "rect", x: 0, y: 0, w: FOOT.width, h: FOOT.height, fill: "white" });
    expect(skuCount(c)).toBe(0);
    expect(msgTexts(c, "").map((t) => t.text).join(" ")).toBe(LONG);
    // Ba dòng shop tự ngắt vẫn vừa chân tem 24,6 pt (cỡ chữ co xuống).
    const three = composeFooter([line("Cảm ơn bạn\nHàng dễ vỡ\nXin nhẹ tay")], FOOT, fakeMeasurer)!;
    expectInside(three, fakeMeasurer);
    expect(msgTexts(three, "")).toHaveLength(3);
    expect(three.dropped).toEqual([]);
  });

  describe("planFooter: ghi chú của đơn mặc định xuống chân tem", () => {
    const FOOT: Frame = { width: 277.6, height: 24.6 };
    const buyer = (text: string): BlockContent => ({ type: "note", label: "Khách nhắn:", text });
    const seller = (text: string): BlockContent => ({ type: "note", label: "Shop ghi:", text });
    const all = (c: Composed | null) => texts(c?.ops ?? []).map((t) => t.text).join(" ");
    const types = (cs: BlockContent[]) => cs.map((c) => c.type);

    it("ghi chú ngắn: in ở chân tem, chữ to nhất còn vừa, canh giữa chiều cao; khung chính chỉ còn bảng", () => {
      const plan = planFooter([tableOf(3), buyer("2 đen, 2 trắng, 1 đỏ")], FOOT, fakeMeasurer);
      expect(types(plan.main)).toEqual(["table"]);
      const f = plan.footer!;
      expectInside(f, fakeMeasurer);
      expect(f.ops[0]).toMatchObject({ op: "rect", x: 0, y: 0, w: FOOT.width, h: FOOT.height, fill: "white" });
      expect(all(f)).toBe("Khách nhắn:  2 đen, 2 trắng, 1 đỏ");
      expect(f.textSize).toBe(15);
      expect(f.truncatedNotes).toBe(false);
      // Một dòng chữ 15 pt nằm giữa dải 24,6 pt: khoảng trống trên và dưới thân chữ gần bằng nhau.
      const t = texts(f.ops)[0];
      expect(Math.abs(t.y - 15 - (FOOT.height - (t.y + 15 * 0.25)))).toBeLessThan(0.5);
    });

    it("lời nhắn người mua + ghi chú shop: cả hai ở chân tem, mỗi thứ một dòng, không nét ngăn", () => {
      const plan = planFooter([tableOf(3), buyer("2 đen, 2 trắng, 1 đỏ"), seller("Tặng kèm 1 móc khóa")], FOOT, fakeMeasurer);
      const f = plan.footer!;
      expectInside(f, fakeMeasurer);
      expect(all(f)).toContain("2 đen, 2 trắng, 1 đỏ");
      expect(all(f)).toContain("Tặng kèm 1 móc khóa");
      expect(f.ops.filter((o) => o.op === "line")).toHaveLength(0);
      expect(f.textSize).toBeGreaterThanOrEqual(8);
      expect(types(plan.main)).toEqual(["table"]);
    });

    it("ghi chú + dòng nhắn của shop vừa chân tem với chữ từ 7 pt: in chung; khung chính không còn cả hai", () => {
      const plan = planFooter([line("Quay video khi mở hàng"), tableOf(3), buyer("Giao giờ hành chính giúp em")], FOOT, fakeMeasurer);
      expect(all(plan.footer)).toContain("Giao giờ hành chính giúp em");
      expect(all(plan.footer)).toContain("Quay video khi mở hàng");
      expect(plan.footer!.textSize).toBeGreaterThanOrEqual(7);
      expect(types(plan.main)).toEqual(["table"]);
      expectInside(plan.footer!, fakeMeasurer);
    });

    it("chung thì chữ phải nhỏ hơn 7 pt: GHI CHÚ giữ chân tem, dòng nhắn về khung chính", () => {
      const plan = planFooter(
        [line("Quay video khi mở hàng"), tableOf(3), buyer("2 đen, 2 trắng, 1 đỏ"), seller("Tặng kèm 1 móc khóa")],
        FOOT,
        fakeMeasurer
      );
      expect(all(plan.footer)).toContain("2 đen, 2 trắng, 1 đỏ");
      expect(all(plan.footer)).toContain("Tặng kèm 1 móc khóa");
      expect(all(plan.footer)).not.toContain("Quay video");
      expect(types(plan.main)).toEqual(["line", "table"]);
      expect(plan.footer!.textSize).toBeGreaterThanOrEqual(8);
    });

    it("ghi chú quá dài, chân tem in không đủ: KHÔNG cắt chữ — ghi chú ở lại khung chính, chân tem chỉ có dòng nhắn (như trước)", () => {
      const long = "Shop ơi giao giờ hành chính giúp em, gọi trước khi giao khoảng 15 phút vì nhà trong ngõ sâu khó tìm. ".repeat(4);
      const contents = [line("Quay video khi mở hàng"), tableOf(3), buyer(long)];
      const plan = planFooter(contents, FOOT, fakeMeasurer);
      expect(types(plan.main)).toEqual(["table", "note"]);
      expect(plan.footer).toEqual(composeFooter(contents, FOOT, fakeMeasurer));
      // Không có dòng nhắn: chân tem để nguyên (null), ghi chú vẫn ở khung chính.
      const noMsg = planFooter([tableOf(3), buyer(long)], FOOT, fakeMeasurer);
      expect(noMsg.footer).toBeNull();
      expect(types(noMsg.main)).toEqual(["table", "note"]);
    });

    it("đơn không có ghi chú: y như trước — dòng nhắn ở chân tem, không có gì thì null", () => {
      const contents = [line("Quay video khi mở hàng"), tableOf(3)];
      const plan = planFooter(contents, FOOT, fakeMeasurer);
      expect(plan.footer).toEqual(composeFooter(contents, FOOT, fakeMeasurer));
      expect(types(plan.main)).toEqual(["table"]);
      expect(planFooter([tableOf(3)], FOOT, fakeMeasurer)).toEqual({ footer: null, main: [tableOf(3)] });
    });
  });
});
