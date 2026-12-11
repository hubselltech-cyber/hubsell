// ============================================================
// CÁCH ĐỌC MỘT DÒNG TỒN KHO trên app — luật hiển thị dùng chung cho danh sách Kho › Tồn kho và hộp mẫu
// (components/stock). Tách khỏi screens/StockPage.tsx 11/12/2026 khi hộp mẫu thành thư mục riêng; luật không đổi.
// Tệp THUẦN, chạy test bằng node:test.
// ============================================================

import type { ProductDto } from "../types/api";
import { formatMoney, groupVN, num } from "./format";

export type StockDirection = "IMPORT" | "EXPORT";

/**
 * SKU này có đẩy tồn lên sàn không? App CHỈ thông báo — nối SKU và bật đồng bộ
 * làm trên web cho chuẩn (anh Trung 04/10).
 *   unlinked = chưa nối gian nào; off = đã nối nhưng chưa gian nào bật đồng bộ.
 */
export function linkState(p: ProductDto): "unlinked" | "off" | "on" {
  const links = p.channelLinks ?? [];
  if (links.length === 0) return "unlinked";
  return links.some((l) => l.stockSyncEnabled) ? "on" : "off";
}

/**
 * KHÔNG CÒN GÌ ĐỂ BÁN = tồn − đang giữ ≤ 0 (cùng luật với ô tồn web InlineStockEditor và
 * cờ isLowStock backend low-stock.ts) — SKU tồn 5 giữ 5 là hết hàng, không phải "sắp hết".
 */
export const isOut = (p: ProductDto) => p.quantityInStock - p.holdQuantity <= 0;

/**
 * KHO CHUẨN QUỐC TẾ (20/11/2026, docs/QUAN-LY-KHO-CHUAN-QUOC-TE.md mục 15): shop chạy cách "hàng
 * trong kho" thì số "Tồn kho" là hàng THỰC CÓ trong kho (gồm hàng đang giữ cho đơn chưa giao), "đang
 * giữ" gồm cả đơn đã chốt. Máy chủ gắn sẵn stockModel / onHand / heldQuantity vào từng SKU; thiếu
 * (máy chủ cũ, shop cách cũ) thì app hiện y như trước. Luật "hết hàng" (isOut) không đổi ở cả hai cách.
 */
export const onHandMode = (p: ProductDto) => p.stockModel === "ON_HAND" && typeof p.onHand === "number";
export const stockShown = (p: ProductDto) => (onHandMode(p) ? (p.onHand as number) : p.quantityInStock);
export const heldShown = (p: ProductDto) => (onHandMode(p) ? (p.heldQuantity ?? p.holdQuantity) : p.holdQuantity);

/**
 * Số "Tồn" sau khi nhập / xuất `qty`, theo đúng cách shop đang xem. Cách "hàng trong kho": nhập / xuất ở vị trí
 * nào cũng đổi hàng trong kho (kệ không bán vẫn là hàng trong kho); cách cũ: kệ không bán KHÔNG đổi tồn bán
 * (sổ kho chỉ cộng sellableDelta vào quantityInStock — backend stock-ledger.ts).
 */
export function stockAfter(p: ProductDto, qty: number, direction: StockDirection, nonSellable: boolean): number {
  const delta = direction === "IMPORT" ? qty : -qty;
  if (onHandMode(p)) return stockShown(p) + delta;
  return nonSellable ? p.quantityInStock : p.quantityInStock + delta;
}

/** Xuất tay chỉ lấy được phần CHƯA có đơn giữ (sổ tồn bán) — ở cả hai cách, khớp máy chủ. */
export function overExport(p: ProductDto, qty: number, direction: StockDirection, nonSellable: boolean): boolean {
  return direction === "EXPORT" && !nonSellable && qty > p.quantityInStock;
}

export function overExportText(p: ProductDto): string {
  return onHandMode(p)
    ? `Xuất được tối đa ${groupVN(Math.max(0, p.quantityInStock))} (giữ ${groupVN(heldShown(p))} cho đơn)`
    : `Kho chỉ còn ${groupVN(p.quantityInStock)}`;
}

/**
 * Giá bán của một mẫu trên thẻ ở Kho › Tồn kho (11/12/2026, anh Trung: "thay phần phân loại bằng giá bán"):
 * một giá khi mọi phân loại bằng nhau, khoảng "thấp – cao" khi lệch. Dòng chưa đặt giá (0) không kéo khoảng
 * về 0; cả mẫu chưa đặt giá → null (thẻ hiện số phân loại như trước, không in "0 ₫").
 */
export function sellingPriceText(rows: readonly Pick<ProductDto, "sellingPrice">[]): string | null {
  const prices = rows.map((p) => num(p.sellingPrice)).filter((v) => v > 0);
  if (prices.length === 0) return null;
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? formatMoney(min) : `${groupVN(min)} – ${formatMoney(max)}`;
}

/** Một MẪU hàng với các phân loại (SKU) của nó — sản phẩm đơn là mẫu một dòng. */
export interface StockGroup {
  /** groupKey của mẫu, hoặc id của SKU đứng một mình. */
  key: string;
  name: string;
  imageUrl: string | null;
  rows: ProductDto[];
  /**
   * TỔNG phân loại của mẫu khi danh sách đang lọc / tìm (máy chủ chỉ trả dòng khớp):
   * mẫu 6 phân loại mà chỉ 1 khớp vẫn phải đọc là "1/6 phân loại", không thành sản phẩm đơn.
   */
  totalRows: number;
}

/** Gom dòng phẳng (máy chủ đã xếp theo mẫu rồi theo phân loại) thành mẫu, giữ thứ tự. */
export function buildGroups(items: ProductDto[], groupTotals: Record<string, number>): StockGroup[] {
  const map = new Map<string, StockGroup>();
  const seen = new Set<string>();
  for (const p of items) {
    // Tải thêm trang trong lúc kho đang đổi có thể trả lại một SKU đã có — bỏ bản lặp.
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const key = p.groupKey ?? p.id;
    let g = map.get(key);
    if (!g) {
      g = { key, name: p.productName, imageUrl: p.imageUrl, rows: [], totalRows: 0 };
      map.set(key, g);
    }
    g.rows.push(p);
    if (!g.imageUrl && p.imageUrl) g.imageUrl = p.imageUrl;
  }
  for (const g of map.values()) {
    g.totalRows = Math.max(g.rows.length, groupTotals[g.key] ?? 0);
  }
  return [...map.values()];
}

/**
 * Thay các dòng của MỘT mẫu trong danh sách đang xem bằng bản mới đọc từ máy chủ, đúng chỗ cũ (danh sách không
 * nhảy): `oldIds` = mọi SKU của mẫu trước khi sửa (dòng đã xóa biến mất), `fresh` = các dòng của mẫu sau khi sửa
 * (dòng mới thêm chen vào cùng chỗ). Mẫu không nằm trong danh sách đang xem thì trả nguyên `items`.
 */
export function replaceGroupRows(items: ProductDto[], oldIds: ReadonlySet<string>, fresh: ProductDto[]): ProductDto[] {
  const at = items.findIndex((x) => oldIds.has(x.id));
  if (at < 0) return items;
  const freshIds = new Set(fresh.map((x) => x.id));
  const keep = (x: ProductDto) => !oldIds.has(x.id) && !freshIds.has(x.id);
  return [...items.slice(0, at).filter(keep), ...fresh, ...items.slice(at).filter(keep)];
}

/** Khe giữa hai ô của lưới ô chọn. */
export const SELECT_GRID_GAP = 8;
/** Phần bề ngang của một ô không dành cho chữ: đệm trái 10 + chừa góc dấu tích 14 + viền 2. */
const SELECT_CHIP_CHROME = 26;

export type SelectColumns = 1 | 2 | 3;

/** Bề ngang một ô của lưới (px nguyên, làm tròn xuống — tròn lên là ô cuối hàng rớt xuống hàng dưới). */
export function selectChipWidth(contentWidth: number, columns: SelectColumns): number {
  return Math.floor((contentWidth - SELECT_GRID_GAP * (columns - 1)) / columns);
}

/**
 * Ước lượng bề ngang (px) của một nhãn ở cỡ chữ của ô chọn (13, đậm vừa): chữ hoa rộng hơn chữ thường, dấu cách
 * và dấu câu hẹp. Chỉ dùng để CHỌN SỐ CỘT — ước lượng lệch thì nhãn xuống thêm dòng, không bao giờ bị cắt.
 */
export function estimateLabelWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (/[\s.,;:'|!()\-]/.test(ch)) width += 4.2;
    else if (/\d/.test(ch)) width += 7.8;
    else if (ch !== ch.toLowerCase()) width += 9.2;
    else width += 7.3;
  }
  return width;
}

/**
 * Số cột của LƯỚI Ô CHỌN ở chế độ Chọn nhiều (11/12/2026). Tên phân loại phải LUÔN hiện đủ chữ (anh Trung: "sku
 * phải luôn đủ ký tự để dễ nhìn") nên ô không cắt chữ; số cột chọn sao cho ô vẫn gọn:
 *   3 cột — nhãn dài nhất vừa MỘT dòng;  2 cột — vừa trong ba dòng;  1 cột — dài hơn nữa.
 * Dòng số dưới nhãn phải vừa một dòng ở số cột đó. Một số chung cho cả hộp để các mục thẳng cột với nhau.
 */
export function selectGridColumns(labelWidth: number, noteChars: number, contentWidth: number, fontScale: number): SelectColumns {
  const scale = Math.min(Math.max(fontScale, 1), 1.3);
  const label = labelWidth * scale;
  const note = noteChars * 6.2 * scale;
  const room = (columns: SelectColumns) => selectChipWidth(contentWidth, columns) - SELECT_CHIP_CHROME;
  if (label <= room(3) && note <= room(3)) return 3;
  // Ba dòng không chứa trọn 3× bề ngang: chữ ngắt theo từ nên cuối mỗi dòng thường hụt.
  if (label <= room(2) * 2.5 && note <= room(2)) return 2;
  return 1;
}
