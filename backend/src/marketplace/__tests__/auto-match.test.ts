// ============================================================
// TỰ KHỚP MÃ TRÙNG — luật khớp (23/12/2026). Hàm thuần, không DB.
// Ca khách: một mặt hàng đăng 4 bài trên cùng gian, 9 phân loại, mã người bán giống hệt nhau ở cả 4 bài.
// Khóa `channelSku` dựng bằng CHÍNH resolveChannelSkuKeys (đúng thứ product-sync ghi xuống) để test không
// tự bịa hình dạng đuôi.
// ============================================================
import { describe, expect, it } from "vitest";
import { classifyAutoMatch } from "../auto-match";
import { resolveChannelSkuKeys } from "../sku-key";
import type { NormalizedChannelProduct } from "../types";

function fetched(sku: string, variant: string | null, externalId: string): NormalizedChannelProduct {
  return {
    channelSku: sku,
    productName: "Combo 5 bút mực",
    variantName: variant,
    price: 100,
    imageUrl: null,
    externalId,
    itemSku: null,
    channelStock: 10,
    channelStockLocationId: null,
    status: "ACTIVE",
  };
}

/** Dòng ChannelProduct như sau một lượt đồng bộ danh mục của MỘT gian. */
function synced(channelId: string, list: NormalizedChannelProduct[]) {
  return resolveChannelSkuKeys(list).products.map((p, i) => ({
    id: `${channelId}-${i}`,
    channelId,
    channelSku: p.channelSku,
    externalId: p.externalId,
  }));
}

const wh = (id: string, skuCode: string, isActive = true) => ({ id, skuCode, isActive });

describe("classifyAutoMatch", () => {
  const VARIANTS: [string, string][] = [
    ["BM99-5H30", "Bút bé trai, Mực Xanh"],
    ["BM99-5H30TD", "Bút bé trai, Mực Đen"],
    ["BM99-5H30TT", "Bút bé trai, Mực Tím"],
  ];
  const products = [wh("k1", "BM99-5H30"), wh("k2", "BM99-5H30TD"), wh("k3", "BM99-5H30TT")];

  it("ca khách: 4 bài đăng cùng gian, cùng mã → khóa có đuôi vẫn khớp chắc đủ 12 phân loại", () => {
    const list: NormalizedChannelProduct[] = [];
    for (const item of ["45067710720", "49167704409", "50817679335", "58067681260"]) {
      VARIANTS.forEach(([sku, name], i) => list.push(fetched(sku, name, `${item}-${item.slice(0, 4)}${i}`)));
    }
    const rows = synced("shopee-1", list);
    // Tiền đề của ca này: mã trùng trong gian nên MỌI khóa đều mang đuôi, không khóa nào bằng mã kho.
    expect(rows.every((r) => r.channelSku.includes(" (") && r.channelSku.includes(" #"))).toBe(true);

    const r = classifyAutoMatch(rows, products);
    expect(r.none).toBe(0);
    expect(r.review).toHaveLength(0);
    expect(r.sure).toHaveLength(12);
    expect(r.sure.filter((h) => h.product.id === "k1")).toHaveLength(4);
    expect(new Set(r.sure.map((h) => h.sellerSku))).toEqual(new Set(["BM99-5H30", "BM99-5H30TD", "BM99-5H30TT"]));
  });

  it("mã duy nhất trong gian (khóa trơn) khớp như trước, không phân biệt hoa thường", () => {
    const rows = synced("tiktok-1", [fetched("bm99-5h30", "Xanh", "111-1"), fetched("KHONG-CO", "Đen", "111-2")]);
    const r = classifyAutoMatch(rows, products);
    expect(r.sure.map((h) => h.product.id)).toEqual(["k1"]);
    expect(r.none).toBe(1);
  });

  it("một sản phẩm sàn có nhiều phân loại CHUNG một mã (áp cho tất cả phân loại) → Cần rà, không tự tick", () => {
    const rows = synced("shopee-1", [
      fetched("LT075-HONG", "Hồng, 3-5kg", "900-1"),
      fetched("LT075-HONG", "Hồng, 5-7kg", "900-2"),
      fetched("LT075-HONG", "Hồng, 7-9kg", "900-3"),
    ]);
    const r = classifyAutoMatch(rows, [wh("k", "LT075-HONG")]);
    expect(r.sure).toHaveLength(0);
    expect(r.review).toHaveLength(3);
    expect(r.review[0].reason).toContain("3 phân loại cùng mã LT075-HONG");
  });

  it("cùng mã ở hai GIAN khác nhau: mỗi gian một dòng → khớp chắc cả hai", () => {
    const rows = [...synced("shopee-1", [fetched("BM99-5H30", "Xanh", "1-1")]), ...synced("tiktok-1", [fetched("BM99-5H30", "Xanh", "2-1")])];
    expect(classifyAutoMatch(rows, products).sure).toHaveLength(2);
  });

  it("SKU kho đang Ngừng bán → Cần rà", () => {
    const rows = synced("shopee-1", [fetched("BM99-5H30", "Xanh", "1-1")]);
    const r = classifyAutoMatch(rows, [wh("k1", "BM99-5H30", false)]);
    expect(r.sure).toHaveLength(0);
    expect(r.review[0].reason).toBe("SKU kho đang Ngừng bán");
  });

  it("mã người bán vốn có ngoặc: khóa nguyên trùng mã kho thì khớp theo khóa nguyên, không bỏ đuôi nhầm", () => {
    const rows = synced("shopee-1", [fetched("AO01 (L)", "L", "1-1")]);
    const r = classifyAutoMatch(rows, [wh("a", "AO01"), wh("b", "AO01 (L)")]);
    expect(r.sure.map((h) => h.product.id)).toEqual(["b"]);
  });

  it("dòng sàn để trống mã không khớp vào đâu", () => {
    const rows = [{ id: "x", channelId: "c", channelSku: "  ", externalId: "1-1" }];
    expect(classifyAutoMatch(rows, products)).toMatchObject({ none: 1 });
  });
});
