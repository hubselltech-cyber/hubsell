// ============================================================
// DANH BẠ KHỐI chú thích. Thêm một khối = một tệp trong thư mục này + một dòng ở đây + một
// ca test. Thứ tự trong danh sách = thứ tự các dấu trên hàng đầu khung; vị trí của bảng,
// dòng nhắn, ghi chú do bộ dàn trang quyết (layout/compose.ts).
// Dấu "IN LẠI · lần đầu …" đã BỎ 10/12/2026 (anh Trung: "Phần này không cần thiết, loại bỏ") — trường `reprint`
// của mẫu còn giữ để dữ liệu đã lưu / app bản cũ gửi lên không lỗi, nhưng không còn in gì.
// ============================================================

import type { BlockContent } from "../layout/content";
import type { OrderFacts } from "../order-facts";
import type { PrintTemplate } from "../template/schema";
import { buyerNote } from "./buyer-note";
import { expressBadge } from "./express-badge";
import { itemCountBadge } from "./item-count-badge";
import { pickTable } from "./pick-table";
import { printedAt } from "./printed-at";
import { sellerNote } from "./seller-note";
import { shopMessage } from "./shop-message";
import type { PrintBlock } from "./types";

export const PRINT_BLOCKS: PrintBlock[] = [
  itemCountBadge,
  expressBadge,
  printedAt,
  shopMessage,
  pickTable,
  buyerNote,
  sellerNote,
];

/** Nội dung các khối cho MỘT đơn theo mẫu; mẫu tắt → rỗng. */
export function buildBlocks(facts: OrderFacts, template: PrintTemplate): BlockContent[] {
  if (!template.enabled) return [];
  const out: BlockContent[] = [];
  for (const block of PRINT_BLOCKS) {
    const content = block.build(facts, template);
    if (content) out.push(content);
  }
  return out;
}

export type { PrintBlock } from "./types";
