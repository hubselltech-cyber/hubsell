// Luật đăng sản phẩm theo sàn — phần thuần (docs/SAO-CHEP-SAN-PHAM.md).
import { describe, expect, it } from "vitest";
import { activeVariants, adjustPrice, computeMissing, computeWarnings, dimsComplete, effectiveMissing, effectiveOptions, normalizeDims, PLATFORM_LISTING_RULES } from "../rules";
import type { CategoryRequirements, NormalizedListing } from "../types";

const base: NormalizedListing = {
  title: "Chân váy chữ A dáng dài vải tuyết mưa",
  description: "Mô tả đủ dài để qua ngưỡng tối thiểu hai mươi ký tự.",
  images: ["https://img/1.jpg"],
  descriptionImages: [],
  categoryId: null,
  categoryPath: null,
  brandName: null,
  weightGrams: null,
  dimensionsCm: null,
  options: [{ name: "Size", values: ["M", "L"] }],
  variants: [
    { sku: "CV-M", name: "M", price: 150000, stock: 5, imageUrl: null },
    { sku: "CV-L", name: "L", price: 150000, stock: 3, imageUrl: null },
  ],
  attributes: [],
};

const state = { categoryId: "SP-1000", attributes: {}, brandId: null, logisticIds: ["spx"], weightGrams: 300, dimensionsCm: null };

describe("computeMissing", () => {
  it("Shopee đủ điều kiện khi có danh mục, cân nặng, vận chuyển", () => {
    expect(computeMissing("SHOPEE", base, state, null)).toEqual([]);
  });

  it("Lazada đòi thương hiệu + kích thước; TikTok đòi tên ≥ 25 ký tự", () => {
    expect(computeMissing("LAZADA", base, state, null)).toEqual(["brand", "dimensions"]);
    expect(computeMissing("TIKTOK", { ...base, title: "Chân váy ngắn" }, state, null)).toEqual(["title_short"]);
  });

  it("thuộc tính bắt buộc của danh mục + SKU đã có trên gian đích", () => {
    const req: CategoryRequirements = {
      ...PLATFORM_LISTING_RULES.SHOPEE,
      attributes: [
        { id: "material", name: "Chất liệu", required: true, type: "select", options: ["Cotton"] },
        { id: "style", name: "Kiểu", required: false, type: "text" },
      ],
    };
    expect(computeMissing("SHOPEE", base, { ...state, existingSkus: ["CV-M"] }, req)).toEqual(["sku_exists", "attr:material"]);
    expect(computeMissing("SHOPEE", base, { ...state, attributes: { material: "Cotton" } }, req)).toEqual([]);
  });

  it("chưa có danh mục, không ảnh, giá 0 → báo đủ các mã", () => {
    const listing = { ...base, images: [], variants: [{ ...base.variants[0], price: 0 }] };
    const m = computeMissing("SHOPEE", listing, { ...state, categoryId: null, logisticIds: [] }, null);
    expect(m).toEqual(["category", "images", "price", "logistics"]);
  });

  it("Shopee không bắt kích thước, nhưng điền dở 1–2 số thì báo thiếu (sàn từ chối số 0)", () => {
    expect(computeMissing("SHOPEE", base, { ...state, dimensionsCm: { length: 20, width: 0, height: 0 } }, null)).toEqual(["dimensions"]);
    expect(computeMissing("SHOPEE", base, { ...state, dimensionsCm: { length: 0, width: 0, height: 0 } }, null)).toEqual([]);
    expect(computeMissing("SHOPEE", base, { ...state, dimensionsCm: { length: 20, width: 10, height: 5 } }, null)).toEqual([]);
  });
});

describe("normalizeDims / dimsComplete", () => {
  it("TikTok trả chuỗi \"0\" hoặc bảng {0,0,0} → null; chuỗi số → số; điền dở giữ lại", () => {
    expect(normalizeDims({ length: "0", width: "0", height: "0" })).toBeNull();
    expect(normalizeDims({ length: 0, width: 0, height: 0 })).toBeNull();
    expect(normalizeDims(null)).toBeNull();
    expect(normalizeDims("abc")).toBeNull();
    expect(normalizeDims({ length: "20", width: "10.5", height: 5 })).toEqual({ length: 20, width: 10.5, height: 5 });
    expect(normalizeDims({ length: 20 })).toEqual({ length: 20, width: 0, height: 0 });
    expect(normalizeDims({ length: -3, width: "x", height: 2 })).toEqual({ length: 0, width: 0, height: 2 });
  });
  it("dimsComplete chỉ đúng khi đủ 3 số > 0", () => {
    expect(dimsComplete({ length: 20, width: 10, height: 5 })).toBe(true);
    expect(dimsComplete({ length: 20, width: 0, height: 5 })).toBe(false);
    expect(dimsComplete(null)).toBe(false);
  });
});

describe("adjustPrice", () => {
  it("làm tròn tới 100 đồng, không âm", () => {
    expect(adjustPrice(150000, 10)).toBe(165000);
    expect(adjustPrice(99990, -5)).toBe(95000);
    expect(adjustPrice(1000, -100)).toBe(0);
  });
});

describe("phân loại bỏ đăng + mã SKU (30/10/2026)", () => {
  const colors = Array.from({ length: 17 }, (_, i) => `Màu ${i + 1}`);
  const qty = ["3 gói", "5 gói", "1 hộp 10 gói"];
  const big: NormalizedListing = {
    ...base,
    options: [
      { name: "Màu sắc", values: colors },
      { name: "Số lượng", values: qty },
    ],
    variants: colors.flatMap((c) => qty.map((q) => ({ sku: "", name: `${c}, ${q}`, price: 90000, stock: 10, imageUrl: null }))),
  };

  it("17 màu × 3 = 51 phân loại không mã → Shopee báo quá số; thiếu SKU chỉ còn là cảnh báo", () => {
    expect(computeMissing("SHOPEE", big, state, null)).toEqual(["too_many_variants"]);
    expect(computeWarnings("SHOPEE", big)).toEqual(["sku_missing"]);
  });

  it("thiếu mã SKU: Shopee / TikTok không chặn, chỉ cảnh báo; Lazada vẫn chặn (sàn bắt buộc SellerSku)", () => {
    // Anh chốt 02/12/2026 — prod 35 ngày: 244 / 272 bài Shopee → TikTok kẹt vì luật này.
    const noSku: NormalizedListing = { ...base, variants: [{ ...base.variants[0], sku: "" }, { ...base.variants[1], sku: "  " }] };
    expect(computeMissing("SHOPEE", noSku, state, null)).not.toContain("sku");
    expect(computeMissing("TIKTOK", noSku, state, null)).not.toContain("sku");
    expect(computeWarnings("TIKTOK", noSku)).toEqual(["sku_missing"]);
    expect(computeMissing("LAZADA", noSku, state, null)).toContain("sku");
    expect(computeWarnings("LAZADA", noSku)).toEqual([]);
    // Bài đã lưu mã "sku" từ trước: Shopee / TikTok đọc ra không còn mã này, Lazada giữ.
    expect(effectiveMissing("TIKTOK", ["sku", "attr:100149"])).toEqual(["attr:100149"]);
    expect(effectiveMissing("LAZADA", ["sku", "brand"])).toEqual(["sku", "brand"]);
    // Phân loại khách bỏ khỏi bài đăng không tính.
    const excluded: NormalizedListing = { ...base, variants: [base.variants[0], { ...base.variants[1], sku: "", excluded: true }] };
    expect(computeWarnings("SHOPEE", excluded)).toEqual([]);
  });

  it("bỏ 3 phân loại của một màu + điền mã → đủ; nhóm Màu rút còn 16 giá trị", () => {
    const l: NormalizedListing = {
      ...big,
      variants: big.variants.map((v, i) => ({ ...v, sku: `DG-${i + 1}`, excluded: v.name!.startsWith("Màu 17,") })),
    };
    expect(computeMissing("SHOPEE", l, state, null)).toEqual([]);
    expect(effectiveOptions(l)[0].values).toHaveLength(16);
    expect(effectiveOptions(l)[1].values).toEqual(qty);
    expect(activeVariants(l)).toHaveLength(48);
  });

  it("một nhóm > 20 giá trị → báo riêng (Shopee 20/nhóm); mã trùng → báo trùng; bỏ hết → no_variants", () => {
    const wide: NormalizedListing = {
      ...base,
      options: [{ name: "Màu", values: Array.from({ length: 21 }, (_, i) => `M${i}`) }],
      variants: Array.from({ length: 21 }, (_, i) => ({ sku: `S${i}`, name: `M${i}`, price: 1000, stock: 1, imageUrl: null })),
    };
    expect(computeMissing("SHOPEE", wide, state, null)).toEqual(["too_many_option_values"]);
    expect(computeMissing("TIKTOK", wide, state, null)).toEqual([]);
    // Mã trùng: Shopee/TikTok chấp nhận (chỉ cảnh báo), Lazada chặn (docs mục 23).
    const dup = { ...base, variants: [{ ...base.variants[0], sku: "cv-m" }, { ...base.variants[1], sku: "CV-M " }] };
    expect(computeMissing("SHOPEE", dup, state, null)).toEqual([]);
    expect(computeMissing("TIKTOK", dup, state, null)).toEqual([]);
    expect(computeMissing("LAZADA", dup, { ...state, brandId: "b1", dimensionsCm: { length: 1, width: 1, height: 1 } }, null)).toEqual(["sku_duplicate"]);
    expect(computeWarnings("SHOPEE", dup)).toEqual(["sku_duplicate"]);
    expect(computeWarnings("TIKTOK", dup)).toEqual(["sku_duplicate"]);
    expect(computeWarnings("LAZADA", dup)).toEqual([]);
    expect(computeWarnings("SHOPEE", base)).toEqual([]);
    // Bỏ một phân loại trùng → hết cảnh báo.
    const dupOneOff = { ...dup, variants: [dup.variants[0], { ...dup.variants[1], excluded: true }] };
    expect(computeWarnings("SHOPEE", dupOneOff)).toEqual([]);
    const none = { ...base, variants: base.variants.map((v) => ({ ...v, excluded: true })) };
    expect(computeMissing("SHOPEE", none, state, null)).toEqual(["no_variants"]);
  });
});
