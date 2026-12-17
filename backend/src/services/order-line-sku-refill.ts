// ============================================================
// ĐIỀN SKU NGƯỜI BÁN VÀO ĐƠN CHƯA GIAO (17/12/2026)
//
// Khách nhập SKU trên sàn SAU khi đơn đã về thì phiếu nhặt hàng, chi tiết đơn, phiếu in vẫn báo
// "Không có SKU": dòng đơn chốt `channelSku` một lần lúc tạo đơn (khi đó là mã máy "SPE-…" / sku_id).
//
// Nay lượt kéo danh mục thấy một phân loại đổi từ MÃ MÁY sang MÃ NGƯỜI BÁN thì điền luôn mã mới vào
// dòng của các đơn chưa giao cho hãng. Danh mục và đơn đổi cùng lúc nên phiếu nhặt hàng không tách
// một món thành hai dòng (có SKU / không SKU).
//
// Bất biến:
//   · Khớp theo `externalId` (id phân loại lá của sàn), không đoán theo tên.
//   · CHỈ thay mã máy. Dòng đã có mã người bán thì không đụng, kể cả khi khách đổi sang mã khác.
//   · Chỉ ghi cột `channelSku`: không đụng giá vốn đã chụp, nối kho, số lượng, tiền.
//   · Bỏ qua đơn đã có hóa đơn điện tử (đối soát thuế tra theo mã đã in trên hóa đơn).
//   · Lazada không áp dụng: dòng đơn Lazada không có `externalId`.
// ============================================================

import { Prisma } from "@prisma/client";
import { isMachineSku } from "../lib/order-line-display";
import { prisma } from "../lib/prisma";
import { timestampConst } from "./order-ledger";

/** Số dòng mỗi lệnh ghi: giao dịch ngắn, ít giữ khóa với luồng ghi đơn. */
const WRITE_BATCH = 200;
/**
 * Tuổi đơn tối đa — hai số TỰ CHỌN. Chờ xử lý phủ hàng đặt trước, đi chỉ mục riêng nên rẻ. Đã xử lý không có
 * chỉ mục riêng, phải đọc mọi đơn trong khoảng ngày: gian 2.400 đơn / ngày để 45 ngày đọc 82.000 đơn, 15 ngày 47.000 (đo prod 17/12,
 * ~10 giây khi dữ liệu nằm trên đĩa; gian thường vài chục ms). Chỉ chạy khi có phân loại vừa được nhập SKU.
 */
const PENDING_DAYS = 45;
const PROCESSED_DAYS = 15;

interface OpenLine {
  id: string;
  channelSku: string;
  externalId: string;
}

/**
 * Điền mã mới cho các phân loại `newKeys` (externalId → khóa danh mục hiện hành) của MỘT gian.
 * Trả số dòng đơn đã ghi. `dryRun` chỉ đếm, không ghi.
 */
export async function refillOpenOrderLineSkus(
  channelId: string,
  newKeys: ReadonlyMap<string, string>,
  opts: { dryRun?: boolean } = {}
): Promise<number> {
  const wanted = [...newKeys].some(([ext, key]) => !isMachineSku(key, ext));
  if (!wanted) return 0;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  // Đi từ ĐƠN CHƯA GIAO ra dòng hàng (MATERIALIZED ép thứ tự): đi từ externalId thì đọc cả lịch sử bán của
  // từng phân loại. Lọc mã + id trong RAM, số dòng chỉ bằng số đơn đang chờ giao của một gian.
  const lines = await prisma.$queryRaw<OpenLine[]>`
    WITH open_orders AS MATERIALIZED (
      SELECT o."id" FROM "Order" o
      WHERE o."channelId" = ${channelId} AND o."shippingStatus" = 'PENDING'
        AND o."createdAt" >= ${timestampConst(daysAgo(PENDING_DAYS))} AND o."einvoiceStatus" IS NULL
      UNION ALL
      SELECT o."id" FROM "Order" o
      WHERE o."channelId" = ${channelId} AND o."shippingStatus" = 'PROCESSED'
        AND o."createdAt" >= ${timestampConst(daysAgo(PROCESSED_DAYS))} AND o."einvoiceStatus" IS NULL
    )
    SELECT oi."id", oi."channelSku", oi."externalId"
    FROM open_orders o JOIN "OrderItem" oi ON oi."orderId" = o."id"
    WHERE oi."externalId" IS NOT NULL`;
  const todo = lines
    .filter((l) => {
      const key = newKeys.get(l.externalId);
      return key !== undefined && !isMachineSku(key, l.externalId) && isMachineSku(l.channelSku, l.externalId);
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1)); // thứ tự khóa dòng ổn định giữa các tiến trình
  if (opts.dryRun) return todo.length;

  let written = 0;
  for (let i = 0; i < todo.length; i += WRITE_BATCH) {
    const values = todo
      .slice(i, i + WRITE_BATCH)
      .map((l) => Prisma.sql`(${l.id}, ${l.channelSku}, ${newKeys.get(l.externalId)!})`);
    // So lại mã cũ lúc ghi: dòng vừa bị luồng khác đổi thì bỏ qua.
    written += await prisma.$executeRaw`
      UPDATE "OrderItem" oi
      SET "channelSku" = v.new_sku
      FROM (VALUES ${Prisma.join(values)}) AS v(id, old_sku, new_sku)
      WHERE oi."id" = v.id AND oi."channelSku" = v.old_sku`;
  }
  return written;
}
