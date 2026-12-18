import type { TableRow } from "../layout/content";
import type { FactLine } from "../order-facts";
import type { PickTableOptions } from "../template/schema";
import type { PrintBlock } from "./types";

/**
 * Chữ của một dòng: TÊN · SKU SẢN PHẨM (đậm) · PHÂN LOẠI · SKU PHÂN LOẠI (đậm), theo các cột đang bật — cấp sản phẩm
 * trước, cấp phân loại sau; tên → phân loại → SKU là thứ tự anh Trung chốt 17/12/2026. Cột bật mà dòng không có giá
 * trị thì bỏ qua; không còn gì thì lùi về phân loại → tên → mã — không bao giờ in một dòng trống (đơn không đặt SKU,
 * sản phẩm không phân loại).
 *
 * SKU sản phẩm (18/12/2026) in nguyên như sàn trả, hai điều kèm theo:
 *   · trùng với SKU phân loại đang in (sản phẩm không phân loại, shop chỉ điền SKU sản phẩm) → in MỘT lần;
 *   · cột bật mà dòng không có (TikTok, Lazada, shop chưa điền) và cột SKU phân loại tắt → in SKU phân loại thay,
 *     để dòng vẫn có một mã nhận ra món hàng.
 */
export function rowParts(line: FactLine, opts: PickTableOptions): TableRow["parts"] {
  const parts: TableRow["parts"] = [];
  const ownSku = opts.sku || (opts.itemSku && !line.itemSku) ? line.sku : null;
  const itemSku = opts.itemSku && line.itemSku !== ownSku ? line.itemSku : null;
  if (opts.name && line.name) parts.push({ role: "name", text: line.name, bold: false });
  if (itemSku) parts.push({ role: "sku", text: itemSku, bold: true });
  if (opts.variant && line.variant) parts.push({ role: "variant", text: line.variant, bold: false });
  if (ownSku) parts.push({ role: "sku", text: ownSku, bold: true });
  if (parts.length > 0) return parts;
  if (line.variant) return [{ role: "variant", text: line.variant, bold: false }];
  if (line.name) return [{ role: "name", text: line.name, bold: false }];
  return [{ role: "sku", text: line.sku || "(không tên)", bold: false }];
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
