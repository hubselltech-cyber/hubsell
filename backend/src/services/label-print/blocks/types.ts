import type { BlockContent } from "../layout/content";
import type { OrderFacts } from "../order-facts";
import type { PrintTemplate } from "../template/schema";

/**
 * MỘT KHỐI chú thích. `build` trả nội dung cho đơn này, hoặc null = KHÔNG IN (khối tắt trong
 * mẫu, hoặc đơn không có thứ để in — "chỉ in khi có"). Khối không biết tọa độ, không đọc database.
 */
export interface PrintBlock {
  key: string;
  build(facts: OrderFacts, template: PrintTemplate): BlockContent | null;
}

/** "08/12 14:20" theo giờ Việt Nam (UTC+7, không đổi giờ mùa). */
export function vnDayTime(at: Date): string {
  const vn = new Date(at.getTime() + 7 * 3_600_000).toISOString();
  return `${vn.slice(8, 10)}/${vn.slice(5, 7)} ${vn.slice(11, 16)}`;
}
