import type { PickProductGroup, PickSummary, PickSummaryRow } from "./api";
import { lineText } from "./order-lines";

/**
 * XẾP THẺ CỦA PHIẾU NHẶT HÀNG (17/12/2026, anh Trung): sản phẩm nhiều phân loại đứng cạnh nhau,
 * xếp từ nhiều tới ít, để các thẻ cùng hàng cao gần bằng nhau.
 *
 * Hàng hỏa tốc vẫn phải nhặt trước nên tách thành khối riêng ở trên: trộn chung một lưới thì
 * thẻ hỏa tốc một phân loại lại nằm cạnh thẻ bốn phân loại, so le như cũ.
 */

/** Nhiều phân loại trước, rồi số lượng nhiều trước, rồi tên để thứ tự không đổi giữa các lần mở. */
function byVariantCount(a: PickProductGroup, b: PickProductGroup): number {
  return (
    b.variants.length - a.variants.length || b.qty - a.qty || a.baseName.localeCompare(b.baseName, "vi")
  );
}

export function arrangePickGroups(groups: PickProductGroup[]): {
  express: PickProductGroup[];
  rest: PickProductGroup[];
} {
  return {
    express: groups.filter((g) => g.expressQty > 0).sort(byVariantCount),
    rest: groups.filter((g) => g.expressQty <= 0).sort(byVariantCount),
  };
}

/** Một dòng theo SKU → thẻ một phân loại, để tab Theo SKU cũng xem được dạng lưới. */
export function groupOfRow(r: PickSummaryRow): PickProductGroup {
  const { baseName, variantName, sellerSku } = lineText({
    productName: r.name,
    channelSku: r.sku,
    baseName: r.baseName,
    variantName: r.variantName,
    sellerSku: r.sellerSku,
  });
  const { qty, expressQty, imageUrl } = r;
  return {
    key: `${r.sku ?? ""}|${r.name}`,
    baseName,
    qty,
    expressQty,
    imageUrl,
    variants: [{ variantName, sellerSku, qty, expressQty, imageUrl }],
  };
}

/**
 * Web có thể lên trước máy chủ vài phút lúc phát hành: chưa có `productGroups` thì mỗi dòng
 * `byProduct` thành một thẻ, còn hơn báo nhầm là không có hàng cần lấy.
 */
export function productGroupsOf(data: PickSummary | null | undefined): PickProductGroup[] {
  if (!data) return [];
  return (data.productGroups as PickProductGroup[] | undefined) ?? data.byProduct.map(groupOfRow);
}

/** Các phân loại chung một ảnh thì ảnh của sản phẩm là đủ, lặp lại từng dòng chỉ thêm rối. */
export function hasVariantImages(group: PickProductGroup): boolean {
  return new Set(group.variants.map((v) => v.imageUrl).filter(Boolean)).size > 1;
}
