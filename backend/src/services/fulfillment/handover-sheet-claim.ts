// ============================================================
// BIÊN BẢN BÀN GIAO — câu đọc lại "đơn vừa giành được" + hạn giao dịch (19/12/2026).
// Thiết kế: docs/DONG-GOI-BAN-GIAO.md mục 11.
//
// Lập biên bản = trong MỘT giao dịch: tạo dòng biên bản → updateMany đơn của nhóm WHERE
// handoverSheetId IS NULL → đọc lại đơn nào thật sự mang mã biên bản của mình (người khác bấm cùng
// lúc thì mỗi đơn chỉ vào một tờ) → hàng rời kho → ghi ảnh chụp.
//
// ⚠️ Câu đọc lại PHẢI lọc theo khóa chính (id của các đơn trong nhóm). "Order"."handoverSheetId"
// KHÔNG có chỉ mục — chỉ có chỉ mục một phần cho tập "đã gói, CHƯA lên biên bản". Bản đầu
// (01/11/2026) lọc trần `WHERE "handoverSheetId" = $1`: Postgres quét tuần tự CẢ BẢNG ĐƠN của mọi
// shop ngay trong giao dịch; bảng lớn dần tới lúc lượt quét vượt hạn giao dịch → P2028 → khách bấm
// "Tạo biên bản bàn giao" nhận "Lỗi máy chủ nội bộ".
//
// Câu nằm ở đây (hàm trả Prisma.Sql) để scripts/plan-fence.ts đo đúng câu mã thật chạy.
// ============================================================
import { Prisma } from "@prisma/client";

/** Trong các đơn `orderIds`, đơn nào đang mang đúng mã biên bản `sheetId`. Đi theo khóa chính. */
export function claimedOrderIdsSql(sheetId: string, orderIds: string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT o."id" FROM "Order" o
    WHERE o."id" = ANY(${orderIds}::text[]) AND o."handoverSheetId" = ${sheetId}`;
}

/**
 * Hạn của giao dịch lập MỘT biên bản (tối đa 500 đơn). Mặc định của Prisma là 5 giây chạy + 2 giây
 * chờ kết nối — thiếu cho một tờ đầy:
 *   · mỗi đơn bị ghi HAI lần (gắn mã biên bản; mốc rời kho + xóa dấu giữ), cả hai lần đều đụng cột
 *     nằm trong điều kiện của chỉ mục một phần nên Postgres phải thêm mục vào MỌI chỉ mục của bảng
 *     đơn; 500 đơn = vài chục nghìn trang chỉ mục, trang nguội thì mỗi trang một lượt đọc đĩa;
 *   · câu khóa đơn (FOR UPDATE) còn phải chờ webhook đang giữ đơn đó.
 * 30 giây chạy + 10 giây chờ kết nối: cùng mức với giao dịch bán tại quầy (services/pos-sale.ts
 * SALE_TX_OPTIONS) — số TỰ CHỌN theo tiền lệ trong mã, chưa đo trên production. Vẫn hữu hạn để một
 * giao dịch kẹt không giữ kết nối mãi.
 */
export const HANDOVER_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;
