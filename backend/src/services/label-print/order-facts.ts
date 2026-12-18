// ============================================================
// DỮ LIỆU MỘT ĐƠN cho các khối chú thích — mọi thứ khối cần, đã gom sẵn, không khối nào
// tự đọc database. Thuần hàm: nơi gọi (đường in) tải dòng đơn + vị trí kệ rồi đưa vào.
// ============================================================

import { lineDisplay } from "../../lib/order-line-display";

export interface FactLine {
  /** Mã NGƯỜI BÁN tự đặt; null khi sàn chỉ có mã máy. */
  sku: string | null;
  /** SKU cấp SẢN PHẨM của sàn (Shopee item_sku); null = sàn không có / shop chưa điền / mẫu không in cột này. */
  itemSku: string | null;
  variant: string | null;
  name: string;
  quantity: number;
  /** Vị trí kệ đã gọn chữ; null = shop không dùng vị trí. */
  location: string | null;
}

export interface OrderFacts {
  orderCode: string;
  trackingCode: string | null;
  lines: FactLine[];
  totalQuantity: number;
  buyerNote: string | null;
  sellerNote: string | null;
  isExpress: boolean;
  /** Lúc dựng tệp in này. */
  printedAt: Date;
}

export interface FactItemInput {
  productName: string;
  channelSku: string | null;
  variantName?: string | null;
  externalId?: string | null;
  /** SKU cấp sản phẩm tra từ danh mục sàn (item-sku.ts) — chỉ đường in đưa vào, và chỉ khi mẫu bật cột đó. */
  itemSku?: string | null;
  quantity: number;
  /** Chữ của pickLocationText ("Vị trí: Kho 2 › Kệ A1", nhiều chỗ ngăn bằng "\n"). */
  locationText?: string | null;
}

/**
 * "Vị trí: Kho 2 › Kệ A1 ×1\nVị trí: Kho 2 › Kệ B3 ×2" → "Kho 2 › Kệ A1 ×1; Kệ B3 ×2": bỏ nhãn,
 * và từ chỗ thứ hai trở đi bỏ đoạn đầu TRÙNG với chỗ thứ nhất (cùng kho, cùng dãy) cho đỡ dài.
 */
export function compactLocation(text: string | null | undefined): string | null {
  if (!text) return null;
  const parts = text
    .split("\n")
    .map((s) => s.replace(/^Vị trí:\s*/, "").trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const SEP = " › ";
  const first = parts[0].split(SEP);
  const rest = parts.slice(1).map((p) => {
    const segs = p.split(SEP);
    let same = 0;
    while (same < segs.length - 1 && same < first.length - 1 && segs[same] === first[same]) same++;
    return segs.slice(same).join(SEP);
  });
  return [parts[0], ...rest].join("; ");
}

const note = (s: string | null | undefined): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t || null;
};

export function buildOrderFacts(input: {
  orderCode: string;
  trackingCode: string | null;
  items: FactItemInput[];
  buyerNote?: string | null;
  sellerNote?: string | null;
  isExpress: boolean;
  printedAt: Date;
}): OrderFacts {
  const lines = input.items.map((it) => {
    const d = lineDisplay(it);
    return {
      sku: d.sellerSku,
      itemSku: it.itemSku?.trim() || null,
      variant: d.variantName,
      name: d.baseName,
      quantity: it.quantity,
      location: compactLocation(it.locationText),
    };
  });
  return {
    orderCode: input.orderCode,
    trackingCode: input.trackingCode,
    lines,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    buyerNote: note(input.buyerNote),
    sellerNote: note(input.sellerNote),
    isExpress: input.isExpress,
    printedAt: input.printedAt,
  };
}
