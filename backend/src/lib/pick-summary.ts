// ============================================================
// THỐNG KÊ BỐC HÀNG (04/11/2026) — cộng số lượng cần lấy theo SKU và theo sản phẩm.
//
// Đầu vào là các nhóm (SKU, tên) đã gom sẵn bằng SQL ở route GET
// /api/orders/pick-summary. Hàm thuần để test được mà không cần DB.
//
// Danh sách bốc hàng phải ĐỦ: không cắt top N như /api/orders/stats của mobile,
// thiếu một dòng là kho thiếu hàng mà không biết.
//
// Đơn hỏa tốc lên đầu vì kho phải nhặt trước, cùng luật với /api/orders/stats.
//
// 19/11/2026 — mỗi dòng kèm chữ hiển thị theo luật chung lib/order-line-display.ts
// (`baseName` / `variantName` / `sellerSku`): khách không đặt SKU trước đây thấy tiêu đề
// dòng là dãy id sàn. KHÓA GOM KHÔNG ĐỔI (vẫn `channelSku`, không SKU thì theo tên) —
// chỉ thêm chữ để giao diện in.
//
// 16/12/2026 — `productGroups` cho DẠNG LƯỚI trên web: mỗi sản phẩm một thẻ, trong thẻ là
// từng phân loại. `byProduct` gom theo `productName`, mà tên này có sẵn đuôi phân loại nên
// thực tế vẫn tách từng phân loại. KHÔNG sửa `byProduct`: app mobile mở sẵn tab này và kho
// đọc phân loại ở đó, gộp lại thì bản app khách đang cài chỉ còn "6 SKU × 7", mất size.
// ============================================================

import { lineDisplay, type LineCatalogHint } from "./order-line-display";
import { comparePosVariantNames } from "./pos-settings";

export interface PickLineGroup {
  channelSku: string;
  productName: string;
  qty: number;
  /** Phần số lượng thuộc đơn hỏa tốc. */
  expressQty: number;
  imageUrl: string | null;
  /** OrderItem.variantName / externalId của nhóm + dòng danh mục cùng mã — chỉ để dựng chữ hiển thị. */
  variantName?: string | null;
  externalId?: string | null;
  catalog?: LineCatalogHint | null;
}

/** Chữ hiển thị của một dòng (lib/order-line-display.ts). */
export interface PickLineText {
  /** Tên sản phẩm không đuôi phân loại. */
  baseName: string;
  /** Tên phân loại; null = sản phẩm đơn / không tách được. */
  variantName: string | null;
  /** Mã người bán tự đặt; null khi mã là mã máy của sàn (đừng in ra). */
  sellerSku: string | null;
}

export interface PickSkuRow extends PickLineText {
  /** null = dòng đơn không có SKU, gom riêng theo tên để không dồn hàng khác nhau làm một. */
  sku: string | null;
  name: string;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
}

export interface PickProductRow extends PickLineText {
  name: string;
  /** Số SKU khác nhau của sản phẩm — kho biết phải lấy mấy loại. */
  skuCount: number;
  /** Mã SKU khi sản phẩm chỉ có đúng một SKU; nhiều SKU thì null. */
  sku: string | null;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
}

/** Một phân loại trong thẻ sản phẩm. */
export interface PickVariantLine {
  /** null = sản phẩm đơn / đơn cũ không tách được phân loại. */
  variantName: string | null;
  sellerSku: string | null;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
}

/** Một thẻ của dạng lưới: sản phẩm + mọi phân loại cần lấy. */
export interface PickProductGroup {
  /** Khóa ổn định của thẻ (React key), không phải chữ để in ra. */
  key: string;
  baseName: string;
  qty: number;
  expressQty: number;
  imageUrl: string | null;
  variants: PickVariantLine[];
}

export interface PickSummary {
  totals: { qty: number; expressQty: number; skuCount: number; productCount: number };
  bySku: PickSkuRow[];
  byProduct: PickProductRow[];
  productGroups: PickProductGroup[];
}

/** Hỏa tốc trước, rồi số lượng giảm dần, rồi tên để thứ tự ổn định giữa các lần mở. */
function byPickOrder<T extends { expressQty: number; qty: number; name: string }>(a: T, b: T): number {
  return b.expressQty - a.expressQty || b.qty - a.qty || a.name.localeCompare(b.name, "vi");
}

/** Trong thẻ xếp theo size (S, M, L… / 5-8kg, 8-11kg…) để kho dò theo kệ; trùng tên thì theo SKU. */
function byVariantOrder(a: PickVariantLine, b: PickVariantLine): number {
  return (
    comparePosVariantNames(a.variantName ?? "", b.variantName ?? "") ||
    (a.sellerSku ?? "").localeCompare(b.sellerSku ?? "", "vi", { numeric: true })
  );
}

export function summarizePickLines(groups: PickLineGroup[]): PickSummary {
  const skus = new Map<string, PickSkuRow>();
  const products = new Map<string, PickProductRow & { skuSet: Set<string> }>();
  const cards = new Map<string, PickProductGroup & { lines: Map<string, PickVariantLine> }>();
  let totalQty = 0;
  let totalExpress = 0;

  for (const g of groups) {
    const sku = g.channelSku.trim() || null;
    // Không SKU thì tên là thứ duy nhất phân biệt được hàng; tiền tố để không đụng
    // một SKU thật trùng chữ với tên.
    const skuKey = sku ? `sku:${sku}` : `name:${g.productName}`;
    const text = lineDisplay(
      { productName: g.productName, channelSku: sku, externalId: g.externalId, variantName: g.variantName },
      g.catalog
    );

    const s = skus.get(skuKey) ?? {
      sku,
      ...text,
      name: g.productName,
      qty: 0,
      expressQty: 0,
      imageUrl: null,
    };
    s.qty += g.qty;
    s.expressQty += g.expressQty;
    s.imageUrl ??= g.imageUrl;
    skus.set(skuKey, s);

    const p = products.get(g.productName) ?? {
      ...text,
      name: g.productName,
      skuCount: 0,
      sku: null,
      qty: 0,
      expressQty: 0,
      imageUrl: null,
      skuSet: new Set<string>(),
    };
    p.qty += g.qty;
    p.expressQty += g.expressQty;
    p.imageUrl ??= g.imageUrl;
    p.skuSet.add(skuKey);
    p.sku = p.skuSet.size === 1 ? sku : null;
    // Một tên mà nhiều mã (cùng món ở hai gian đặt mã khác) → không in mã nào.
    if (p.skuSet.size > 1) p.sellerSku = null;
    products.set(g.productName, p);

    // Thẻ lưới: chỉ dòng CÓ phân loại mới gom theo tên sản phẩm, cùng luật với
    // groupOrderLines của web; dòng không tách được phân loại gom theo đúng tên của nó.
    const cardKey = text.variantName ? `v:${text.baseName.toLowerCase()}` : `n:${g.productName}`;
    const card = cards.get(cardKey) ?? {
      key: cardKey,
      baseName: text.baseName,
      qty: 0,
      expressQty: 0,
      imageUrl: null,
      variants: [],
      lines: new Map<string, PickVariantLine>(),
    };
    card.qty += g.qty;
    card.expressQty += g.expressQty;
    card.imageUrl ??= g.imageUrl;
    // Hai gian đăng cùng sản phẩm, không đặt SKU: chữ in ra giống hệt nhau thì cộng một dòng,
    // để riêng thì kho thấy hai dòng trùng mà không biết khác ở đâu. Khác SKU thì vẫn hai dòng.
    const lineKey = JSON.stringify([text.variantName, text.sellerSku]);
    const v = card.lines.get(lineKey) ?? {
      variantName: text.variantName,
      sellerSku: text.sellerSku,
      qty: 0,
      expressQty: 0,
      imageUrl: null,
    };
    v.qty += g.qty;
    v.expressQty += g.expressQty;
    v.imageUrl ??= g.imageUrl;
    card.lines.set(lineKey, v);
    cards.set(cardKey, card);

    totalQty += g.qty;
    totalExpress += g.expressQty;
  }

  return {
    totals: {
      qty: totalQty,
      expressQty: totalExpress,
      skuCount: skus.size,
      productCount: products.size,
    },
    bySku: [...skus.values()].sort(byPickOrder),
    byProduct: [...products.values()]
      .map(({ skuSet, ...rest }) => ({ ...rest, skuCount: skuSet.size }))
      .sort(byPickOrder),
    productGroups: [...cards.values()]
      .map(({ lines, ...rest }) => ({ ...rest, variants: [...lines.values()].sort(byVariantOrder) }))
      .sort((a, b) => byPickOrder({ ...a, name: a.baseName }, { ...b, name: b.baseName })),
  };
}
