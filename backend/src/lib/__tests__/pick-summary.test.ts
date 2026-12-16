import { describe, expect, it } from "vitest";

import { summarizePickLines, type PickLineGroup } from "../pick-summary";

const line = (over: Partial<PickLineGroup>): PickLineGroup => ({
  channelSku: "SKU-A",
  productName: "Sản phẩm A",
  qty: 1,
  expressQty: 0,
  imageUrl: null,
  ...over,
});

describe("summarizePickLines", () => {
  it("không có dòng nào thì mọi tổng bằng 0 và danh sách rỗng", () => {
    expect(summarizePickLines([])).toEqual({
      totals: { qty: 0, expressQty: 0, skuCount: 0, productCount: 0 },
      bySku: [],
      byProduct: [],
      productGroups: [],
    });
  });

  it("cùng SKU ở hai gian đặt tên khác nhau cộng thành một dòng SKU, hai dòng sản phẩm", () => {
    const r = summarizePickLines([
      line({ channelSku: "TUI-DEN", productName: "Túi đen (Shopee)", qty: 2 }),
      line({ channelSku: "TUI-DEN", productName: "Túi đen (TikTok)", qty: 3 }),
    ]);
    expect(r.bySku).toHaveLength(1);
    expect(r.bySku[0]).toMatchObject({ sku: "TUI-DEN", qty: 5 });
    expect(r.byProduct.map((p) => p.qty)).toEqual([3, 2]);
    expect(r.totals).toMatchObject({ qty: 5, skuCount: 1, productCount: 2 });
  });

  it("một sản phẩm nhiều SKU: dòng sản phẩm đếm số SKU và không gắn mã đại diện", () => {
    const r = summarizePickLines([
      line({ channelSku: "AO-M", productName: "Áo", qty: 2 }),
      line({ channelSku: "AO-L", productName: "Áo", qty: 4 }),
    ]);
    expect(r.byProduct).toEqual([
      expect.objectContaining({ name: "Áo", qty: 6, skuCount: 2, sku: null }),
    ]);
    expect(r.bySku.map((s) => s.sku)).toEqual(["AO-L", "AO-M"]);
  });

  it("sản phẩm một SKU: dòng sản phẩm hiện đúng mã đó", () => {
    const r = summarizePickLines([line({ channelSku: "MU-01", productName: "Mũ", qty: 1 })]);
    expect(r.byProduct[0]).toMatchObject({ sku: "MU-01", skuCount: 1 });
  });

  it("dòng không có SKU tách theo tên, không dồn hàng khác nhau làm một", () => {
    const r = summarizePickLines([
      line({ channelSku: "", productName: "Khăn", qty: 1 }),
      line({ channelSku: "  ", productName: "Găng tay", qty: 2 }),
    ]);
    expect(r.bySku.map((s) => [s.name, s.sku, s.qty])).toEqual([
      ["Găng tay", null, 2],
      ["Khăn", null, 1],
    ]);
    expect(r.totals.skuCount).toBe(2);
  });

  it("SKU thật trùng chữ với tên của dòng không SKU vẫn là hai dòng", () => {
    const r = summarizePickLines([
      line({ channelSku: "Khăn", productName: "Khăn đỏ", qty: 1 }),
      line({ channelSku: "", productName: "Khăn", qty: 1 }),
    ]);
    expect(r.bySku).toHaveLength(2);
  });

  it("hỏa tốc lên đầu dù số lượng ít hơn, cùng hỏa tốc thì số lượng lớn trước", () => {
    const r = summarizePickLines([
      line({ channelSku: "NHIEU", productName: "Nhiều", qty: 50 }),
      line({ channelSku: "HT-1", productName: "Hỏa tốc 1", qty: 2, expressQty: 1 }),
      line({ channelSku: "HT-2", productName: "Hỏa tốc 2", qty: 3, expressQty: 1 }),
    ]);
    expect(r.bySku.map((s) => s.sku)).toEqual(["HT-2", "HT-1", "NHIEU"]);
    expect(r.totals.expressQty).toBe(2);
  });

  it("không cắt danh sách dù có rất nhiều SKU", () => {
    const groups = Array.from({ length: 300 }, (_, i) =>
      line({ channelSku: `SKU-${i}`, productName: `SP ${i}` })
    );
    const r = summarizePickLines(groups);
    expect(r.bySku).toHaveLength(300);
    expect(r.byProduct).toHaveLength(300);
  });

  it("lấy ảnh đầu tiên có được trong nhóm", () => {
    const r = summarizePickLines([
      line({ productName: "Áo", channelSku: "AO-1", imageUrl: null }),
      line({ productName: "Áo", channelSku: "AO-2", imageUrl: "https://anh/ao.jpg" }),
    ]);
    expect(r.byProduct[0].imageUrl).toBe("https://anh/ao.jpg");
  });
});

describe("summarizePickLines — chữ hiển thị (19/11/2026)", () => {
  it("không đặt SKU: dòng mang tên phân loại, mã máy của sàn không in ra; khóa gom giữ nguyên", () => {
    const r = summarizePickLines([
      line({
        channelSku: "1733668291614771234",
        productName: "Đồ bộ tole - REN DÀI 17, Size M",
        variantName: "REN DÀI 17, Size M",
        externalId: "1729-1733668291614771234",
        qty: 3,
      }),
      // Đơn cũ chưa có cột phân loại → tìm điểm cắt qua danh mục
      line({
        channelSku: "VAY01-DEN-M",
        productName: "Váy xòe - Đen,M",
        catalog: { productName: "Váy xòe", variantName: "Đen, M" },
        qty: 1,
      }),
    ]);
    expect(r.bySku.map((s) => [s.sku, s.baseName, s.variantName, s.sellerSku])).toEqual([
      ["1733668291614771234", "Đồ bộ tole", "REN DÀI 17, Size M", null],
      ["VAY01-DEN-M", "Váy xòe", "Đen, M", "VAY01-DEN-M"],
    ]);
    expect(r.byProduct.map((p) => [p.name, p.sellerSku])).toEqual([
      ["Đồ bộ tole - REN DÀI 17, Size M", null],
      ["Váy xòe - Đen,M", "VAY01-DEN-M"],
    ]);
  });

  it("một tên mà hai mã khác nhau: dòng theo sản phẩm không in mã nào", () => {
    const r = summarizePickLines([
      line({ channelSku: "TUI-A", productName: "Túi đen", qty: 1 }),
      line({ channelSku: "TUI-B", productName: "Túi đen", qty: 1 }),
    ]);
    expect(r.byProduct[0]).toMatchObject({ skuCount: 2, sku: null, sellerSku: null });
  });
});

describe("summarizePickLines — thẻ sản phẩm cho dạng lưới (16/12/2026)", () => {
  const v = (base: string, variant: string, sku: string, qty: number, over: Partial<PickLineGroup> = {}) =>
    line({ channelSku: sku, productName: `${base} - ${variant}`, variantName: variant, qty, ...over });

  it("tên dòng đơn có đuôi phân loại vẫn về một thẻ; trong thẻ xếp theo size", () => {
    const r = summarizePickLines([
      v("Set yếm", "11-13kg", "Y-13", 1),
      v("Set yếm", "5-8kg", "Y-8", 1),
      v("Set yếm", "8-11kg", "Y-11", 2),
      v("Body", "8-11kg", "B-11", 1),
    ]);
    expect(r.productGroups.map((g) => [g.baseName, g.qty, g.variants.map((x) => x.variantName)])).toEqual([
      ["Set yếm", 4, ["5-8kg", "8-11kg", "11-13kg"]],
      ["Body", 1, ["8-11kg"]],
    ]);
  });

  it("byProduct giữ nguyên từng phân loại: bản app khách đang cài đọc size ở đó", () => {
    const r = summarizePickLines([v("Áo", "M", "A-M", 1), v("Áo", "L", "A-L", 2)]);
    expect(r.byProduct.map((p) => [p.baseName, p.variantName, p.qty])).toEqual([
      ["Áo", "L", 2],
      ["Áo", "M", 1],
    ]);
    expect(r.productGroups).toHaveLength(1);
  });

  it("cùng phân loại khác SKU là hai dòng; trùng cả phân loại lẫn chữ SKU thì cộng một dòng", () => {
    const r = summarizePickLines([
      v("Áo", "M", "A-M", 1),
      v("Áo", "M", "A-M2", 1),
      v("Áo", "L", "1733668291614771234", 2),
      v("Áo", "L", "1733668291614779999", 3),
    ]);
    expect(r.productGroups[0].variants.map((x) => [x.variantName, x.sellerSku, x.qty])).toEqual([
      ["M", "A-M", 1],
      ["M", "A-M2", 1],
      ["L", null, 5],
    ]);
  });

  it("SKU trùng ở hai sản phẩm khác nhau không kéo hai sản phẩm vào một thẻ", () => {
    const r = summarizePickLines([v("Áo", "M", "M", 1), v("Quần", "M", "M", 4)]);
    expect(r.productGroups.map((g) => [g.baseName, g.qty])).toEqual([
      ["Quần", 4],
      ["Áo", 1],
    ]);
  });

  it("thẻ có hàng hỏa tốc lên đầu; tổng các thẻ và các dòng đều bằng tổng phiếu", () => {
    const r = summarizePickLines([
      v("Nhiều", "S", "N-S", 50),
      v("Gấp", "S", "G-S", 2, { expressQty: 1 }),
      v("Gấp", "M", "G-M", 1),
      line({ channelSku: "", productName: "Khăn - tắm", qty: 3 }),
    ]);
    expect(r.productGroups.map((g) => g.baseName)).toEqual(["Gấp", "Nhiều", "Khăn - tắm"]);
    expect(r.productGroups.reduce((a, g) => a + g.qty, 0)).toBe(r.totals.qty);
    expect(r.productGroups.flatMap((g) => g.variants).reduce((a, x) => a + x.qty, 0)).toBe(r.totals.qty);
    expect(r.productGroups.reduce((a, g) => a + g.expressQty, 0)).toBe(r.totals.expressQty);
  });
});
