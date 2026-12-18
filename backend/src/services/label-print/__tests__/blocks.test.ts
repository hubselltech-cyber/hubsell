import { describe, expect, it } from "vitest";
import { buildBlocks, PRINT_BLOCKS } from "../blocks";
import { rowParts } from "../blocks/pick-table";
import { vnDayTime } from "../blocks/types";
import type { BlockContent, TableContent } from "../layout/content";
import { buildOrderFacts, compactLocation, type OrderFacts } from "../order-facts";
import { cleanShopMessage, SHOP_MESSAGE_MAX } from "../template/content-rules";
import { DEFAULT_PRINT_TEMPLATE, parsePrintTemplate, parsePrintTemplateForSave, type PrintTemplate } from "../template/schema";

const ON: PrintTemplate = { ...DEFAULT_PRINT_TEMPLATE, enabled: true };

function facts(over: Partial<OrderFacts> = {}): OrderFacts {
  return {
    orderCode: "DON1",
    trackingCode: "VD1",
    lines: [{ sku: "AT01", itemSku: null, variant: "Đen, L", name: "Áo thun", quantity: 1, location: "Kệ A1" }],
    totalQuantity: 1,
    buyerNote: null,
    sellerNote: null,
    isExpress: false,
    printedAt: new Date("2026-12-09T14:05:00Z"),
    ...over,
  };
}
const types = (c: BlockContent[]) => c.map((x) => x.type);
const table = (c: BlockContent[]) => c.find((x): x is TableContent => x.type === "table")!;

describe("khối chú thích — chỉ in khi có", () => {
  it("mẫu tắt: không khối nào", () => {
    expect(buildBlocks(facts({ totalQuantity: 5, isExpress: true }), { ...ON, enabled: false })).toEqual([]);
  });

  it("đơn 1 món, không ghi chú, in lần đầu: chỉ có bảng", () => {
    expect(types(buildBlocks(facts(), ON))).toEqual(["table"]);
  });

  it("dấu N MÓN: từ 2 món, đếm theo tổng SỐ LƯỢNG chứ không theo số dòng", () => {
    expect(buildBlocks(facts({ totalQuantity: 1 }), ON).some((c) => c.type === "badge")).toBe(false);
    const c = buildBlocks(facts({ totalQuantity: 5 }), ON);
    expect(c[0]).toEqual({ type: "badge", text: "5 MÓN", style: "solid", big: { value: "5", unit: "MÓN" } });
  });

  it("hỏa tốc + nhiều món: hai dấu đúng thứ tự", () => {
    const c = buildBlocks(facts({ totalQuantity: 3, isExpress: true }), ON);
    expect(c.filter((x) => x.type === "badge")).toEqual([
      { type: "badge", text: "3 MÓN", style: "solid", big: { value: "3", unit: "MÓN" } },
      { type: "badge", text: "HỎA TỐC", style: "solid" },
    ]);
  });

  it("ghi chú: có mới in; tắt trong mẫu thì không in dù đơn có", () => {
    const f = facts({ buyerNote: "Gọi trước khi giao", sellerNote: "Tặng móc khóa" });
    expect(buildBlocks(f, ON).filter((c) => c.type === "note")).toEqual([
      { type: "note", label: "Khách nhắn:", text: "Gọi trước khi giao" },
      { type: "note", label: "Shop ghi:", text: "Tặng móc khóa" },
    ]);
    expect(buildBlocks(f, { ...ON, buyerNote: false, sellerNote: false }).some((c) => c.type === "note")).toBe(false);
  });

  it("giờ in và dòng nhắn: tắt sẵn; bật thì in trên mọi đơn; dòng nhắn bị bỏ đường liên kết", () => {
    expect(types(buildBlocks(facts(), ON))).not.toContain("aside");
    const c = buildBlocks(facts(), { ...ON, printedAt: true, shopMessage: "Hàng dễ vỡ  xem shop.vn/abc nhé" });
    expect(c).toContainEqual({ type: "aside", text: "In 09/12 21:05" });
    expect(c).toContainEqual({ type: "line", text: "Hàng dễ vỡ xem nhé" });
  });

  it("bảng: cột theo mẫu; vị trí kệ chỉ khi bật; tắt bảng thì không có", () => {
    expect(table(buildBlocks(facts(), ON)).rows[0]).toEqual({
      quantity: 1,
      parts: [
        { role: "variant", text: "Đen, L", bold: false },
        { role: "sku", text: "AT01", bold: true },
      ],
      location: null,
    });
    const full = { ...ON, pickTable: { on: true, sku: true, itemSku: false, variant: true, name: true, location: true } };
    expect(table(buildBlocks(facts(), full)).rows[0].location).toBe("Kệ A1");
    // Thứ tự anh Trung chốt 17/12/2026: tên sản phẩm → phân loại → SKU.
    expect(table(buildBlocks(facts(), full)).rows[0].parts.map((p) => p.text)).toEqual(["Áo thun", "Đen, L", "AT01"]);
    expect(types(buildBlocks(facts(), { ...ON, pickTable: { ...ON.pickTable, on: false } }))).toEqual([]);
  });

  it("mỗi khối có khóa riêng", () => {
    const keys = PRINT_BLOCKS.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("rowParts — không bao giờ in dòng trống", () => {
  const opts = DEFAULT_PRINT_TEMPLATE.pickTable; // mã + phân loại
  const base = { quantity: 1, location: null, itemSku: null };
  it("thiếu mã người bán → phân loại", () => {
    expect(rowParts({ ...base, sku: null, variant: "Đen", name: "Áo" }, opts)).toEqual([{ role: "variant", text: "Đen", bold: false }]);
  });
  it("thiếu cả mã lẫn phân loại → tên, dù cột tên đang tắt", () => {
    expect(rowParts({ ...base, sku: null, variant: null, name: "Áo" }, opts)).toEqual([{ role: "name", text: "Áo", bold: false }]);
  });
  it("tắt hết cột mà dòng có đủ → lùi về phân loại", () => {
    const off = { on: true, sku: false, itemSku: false, variant: false, name: false, location: false };
    expect(rowParts({ ...base, sku: "A", variant: "Đen", name: "Áo" }, off)).toEqual([{ role: "variant", text: "Đen", bold: false }]);
  });
});

describe("rowParts — SKU sản phẩm (18/12/2026)", () => {
  const texts = (parts: ReturnType<typeof rowParts>) => parts.map((p) => p.text);
  const line = { quantity: 1, location: null, sku: "NG-DEN-1L8", itemSku: "NG", variant: "Đen, 1L8", name: "Nước giặt" };
  const cols = (over: Partial<typeof DEFAULT_PRINT_TEMPLATE.pickTable>) => ({
    on: true,
    sku: false,
    itemSku: false,
    variant: false,
    name: false,
    location: false,
    ...over,
  });
  it("bốn cột bật: tên → SKU sản phẩm → phân loại → SKU phân loại, hai mã in đậm", () => {
    const parts = rowParts(line, cols({ name: true, itemSku: true, variant: true, sku: true }));
    expect(texts(parts)).toEqual(["Nước giặt", "NG", "Đen, 1L8", "NG-DEN-1L8"]);
    expect(parts.map((p) => p.bold)).toEqual([false, true, false, true]);
  });
  it("SKU sản phẩm + phân loại (ca khách xin): không còn SKU phân loại lặp chữ", () => {
    expect(texts(rowParts(line, cols({ itemSku: true, variant: true })))).toEqual(["NG", "Đen, 1L8"]);
  });
  it("mặc định (cột SKU sản phẩm tắt): y như trước, có SKU sản phẩm cũng không in", () => {
    expect(texts(rowParts(line, DEFAULT_PRINT_TEMPLATE.pickTable))).toEqual(["Đen, 1L8", "NG-DEN-1L8"]);
  });
  it("hai mã trùng nhau (sản phẩm không phân loại, shop chỉ điền SKU sản phẩm) → in một lần", () => {
    const same = { ...line, sku: "NG", variant: null };
    expect(texts(rowParts(same, cols({ itemSku: true, sku: true })))).toEqual(["NG"]);
    expect(texts(rowParts(same, cols({ itemSku: true })))).toEqual(["NG"]);
  });
  it("dòng không có SKU sản phẩm (TikTok, Lazada, shop chưa điền) → in SKU phân loại thay, không in hai lần", () => {
    const none = { ...line, itemSku: null };
    expect(texts(rowParts(none, cols({ itemSku: true, variant: true })))).toEqual(["Đen, 1L8", "NG-DEN-1L8"]);
    expect(texts(rowParts(none, cols({ itemSku: true, variant: true, sku: true })))).toEqual(["Đen, 1L8", "NG-DEN-1L8"]);
  });
  it("không có mã nào → lùi về phân loại như cũ", () => {
    expect(texts(rowParts({ ...line, sku: null, itemSku: null }, cols({ itemSku: true })))).toEqual(["Đen, 1L8"]);
  });
});

describe("dữ liệu đơn", () => {
  it("compactLocation: bỏ nhãn, bỏ đoạn đầu trùng từ chỗ thứ hai", () => {
    expect(compactLocation(null)).toBeNull();
    expect(compactLocation("Vị trí: Kho 2 › Kệ A1")).toBe("Kho 2 › Kệ A1");
    expect(compactLocation("Vị trí: Kho 2 › Kệ A1 › T1 ×1\nVị trí: Kho 2 › Kệ B3 › T4 ×2")).toBe(
      "Kho 2 › Kệ A1 › T1 ×1; Kệ B3 › T4 ×2"
    );
    expect(compactLocation("Vị trí: Kho 1 ×1\nVị trí: Kho 2 ×2")).toBe("Kho 1 ×1; Kho 2 ×2");
    expect(compactLocation("Vị trí: Kho chính (còn 40)")).toBe("Kho chính (còn 40)");
  });

  it("buildOrderFacts: mã máy của sàn không thành mã người bán; ghi chú toàn khoảng trắng = không có", () => {
    const f = buildOrderFacts({
      orderCode: "D1",
      trackingCode: null,
      items: [
        { productName: "Áo thun", channelSku: "1733668291614220001", variantName: "Đen, L", quantity: 2 },
        { productName: "Quần", channelSku: "QS07", quantity: 3, locationText: "Vị trí: Kệ B" },
      ],
      buyerNote: "  \n ",
      sellerNote: " gói kỹ ",
      isExpress: false,
        printedAt: new Date(),
    });
    expect(f.totalQuantity).toBe(5);
    expect(f.lines[0]).toMatchObject({ sku: null, variant: "Đen, L", quantity: 2, location: null });
    expect(f.lines[1]).toMatchObject({ sku: "QS07", location: "Kệ B" });
    expect(f.buyerNote).toBeNull();
    expect(f.sellerNote).toBe("gói kỹ");
  });

  it("vnDayTime: qua nửa đêm theo giờ Việt Nam", () => {
    expect(vnDayTime(new Date("2026-12-08T17:30:00Z"))).toBe("09/12 00:30");
  });
});

describe("mẫu + luật nội dung", () => {
  it("kiểu mẫu: giá trị lạ → inside; app bản cũ lưu mà không gửi layout thì GIỮ kiểu đang lưu", () => {
    expect(parsePrintTemplate({ layout: "tail" }).layout).toBe("tail");
    expect(parsePrintTemplate({ layout: "ngang" }).layout).toBe("inside");
    expect(parsePrintTemplate({}).layout).toBe("inside");
    // App không gửi `layout` → giữ "compact" khách đã chọn trên web; web gửi rõ "inside" → đổi về inside.
    expect(parsePrintTemplateForSave({ enabled: true }, { layout: "compact" }).layout).toBe("compact");
    expect(parsePrintTemplateForSave({ enabled: true, layout: "inside" }, { layout: "compact" }).layout).toBe("inside");
    expect(parsePrintTemplateForSave({ enabled: true }, null).layout).toBe("inside");
  });

  it("cột SKU sản phẩm: mặc định tắt; bản web / app cũ lưu mà không gửi ô này thì GIỮ giá trị đang lưu", () => {
    expect(parsePrintTemplate({}).pickTable.itemSku).toBe(false);
    expect(parsePrintTemplate({ pickTable: { itemSku: true } }).pickTable.itemSku).toBe(true);
    const saved = { pickTable: { on: true, sku: false, itemSku: true, variant: true, name: false, location: false } };
    const fromOld = { enabled: true, pickTable: { on: true, sku: true, variant: true, name: false, location: false } };
    expect(parsePrintTemplateForSave(fromOld, saved).pickTable).toMatchObject({ sku: true, itemSku: true });
    expect(parsePrintTemplateForSave({ ...fromOld, pickTable: { ...fromOld.pickTable, itemSku: false } }, saved).pickTable.itemSku).toBe(false);
    expect(parsePrintTemplateForSave(fromOld, null).pickTable.itemSku).toBe(false);
  });

  it("parsePrintTemplate: dữ liệu lạ → mặc định; giữ đúng ô hợp lệ", () => {
    expect(parsePrintTemplate(null)).toEqual(DEFAULT_PRINT_TEMPLATE);
    expect(parsePrintTemplate("x")).toEqual(DEFAULT_PRINT_TEMPLATE);
    const t = parsePrintTemplate({ enabled: true, itemCount: "có", pickTable: { name: true, sku: 1 }, shopMessage: 5 });
    expect(t.enabled).toBe(true);
    expect(t.itemCount).toBe(true);
    expect(t.pickTable).toEqual({ ...DEFAULT_PRINT_TEMPLATE.pickTable, name: true });
    expect(t.shopMessage).toBe("");
    expect(parsePrintTemplate(null).pickTable).not.toBe(DEFAULT_PRINT_TEMPLATE.pickTable);
  });

  it("dòng nhắn: bỏ liên kết, gộp khoảng trắng, cắt đúng trần", () => {
    expect(cleanShopMessage("ghé https://tiktok.com/@shop")).toBe("ghé");
    expect(cleanShopMessage("ghé WWW.shop.vn")).toBe("ghé");
    expect(cleanShopMessage("zalo shopabc.vn/sale nha")).toBe("zalo nha");
    expect(cleanShopMessage("Hàng dễ vỡ. Xin nhẹ tay")).toBe("Hàng dễ vỡ. Xin nhẹ tay");
    expect(cleanShopMessage("Size 1.5 kg, cao 3.2m")).toBe("Size 1.5 kg, cao 3.2m");
    // Chỗ shop tự xuống dòng được GIỮ (10/12); khoảng trắng trong từng dòng vẫn gộp, dòng trống bỏ.
    expect(cleanShopMessage("  Cảm ơn\n bạn   https://x.com/abc  nhiều ")).toBe("Cảm ơn\nbạn nhiều");
    expect(cleanShopMessage("Cảm ơn   bạn \r\n\r\n  nhiều")).toBe("Cảm ơn bạn\nnhiều");
    // Quá 3 dòng: dòng thừa nối vào dòng cuối.
    expect(cleanShopMessage("a\nb\nc\nd\ne")).toBe("a\nb\nc d e");
    expect([...cleanShopMessage("á".repeat(300))]).toHaveLength(SHOP_MESSAGE_MAX);
  });
});
