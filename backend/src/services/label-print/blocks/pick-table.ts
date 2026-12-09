import type { TableRow } from "../layout/content";
import type { FactLine } from "../order-facts";
import type { PickTableOptions } from "../template/schema";
import type { PrintBlock } from "./types";

/**
 * Chữ của một dòng: mã người bán (đậm) · phân loại · tên, theo các cột đang bật. Cột bật mà
 * dòng không có giá trị thì bỏ qua; không còn gì thì lùi về phân loại → tên → mã — không bao
 * giờ in một dòng trống (đơn không đặt SKU, sản phẩm không phân loại).
 */
export function rowParts(line: FactLine, opts: PickTableOptions): TableRow["parts"] {
  const parts: TableRow["parts"] = [];
  if (opts.sku && line.sku) parts.push({ text: line.sku, bold: true });
  if (opts.variant && line.variant) parts.push({ text: line.variant, bold: false });
  if (opts.name && line.name) parts.push({ text: line.name, bold: false });
  if (parts.length > 0) return parts;
  const fallback = line.variant || line.name || line.sku || "(không tên)";
  return [{ text: fallback, bold: false }];
}

export const pickTable: PrintBlock = {
  key: "pickTable",
  build(facts, template) {
    if (!template.pickTable.on || facts.lines.length === 0) return null;
    return {
      type: "table",
      totalQuantity: facts.totalQuantity,
      rows: facts.lines.map((line) => ({
        quantity: line.quantity,
        parts: rowParts(line, template.pickTable),
        location: template.pickTable.location ? line.location : null,
      })),
    };
  },
};
