// ============================================================
// BA CÂU CỦA CHUÔNG CẢNH BÁO TRÊN BẢNG ĐƠN — hỏi đúng "điều kiện hiếm", không đi hết đơn của shop
// (28/12/2026, lát L2 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)
//
// Ba bộ dò ở services/ops-alerts.ts chạy cho MỖI chủ shop 30 phút một lượt, cả ngày lẫn đêm:
//   · chênh phí ship chờ khiếu nại      · sàn trả thiếu chờ xử lý      · giao xong quá hạn chưa được trả tiền
// Trước lát L2 chúng là câu Prisma: đi mọi đơn 30–90 ngày của shop, mở từng dòng, để tìm vài đơn thỏa điều kiện —
// mà phần lớn shop không có đơn nào. Production 28/12/2026, 08h → 15h: ~19 GB đọc đĩa; ban đêm chúng chiếm gần một
// phần tư lượng đọc của cả database.
//
// Cách mới: mỗi điều kiện có một chỉ mục MỘT PHẦN chỉ chứa đúng các đơn thỏa nó (định nghĩa ở
// services/online-index.ts), và câu hỏi viết SQL với HẰNG VIẾT THẲNG. Phải viết thẳng vì Prisma gửi giá trị enum dưới
// dạng `CAST($n::text AS "Enum")`; phép ép đó không cố định theo thời gian (nhãn enum đổi được) nên Postgres không dùng
// nó để chứng minh "câu này nằm trong chỉ mục một phần" — đo ở máy 28/12: có chỉ mục mà câu Prisma vẫn đi 7.000–24.000
// trang, kể cả khi ép kế hoạch theo giá trị. Hằng ở đây là hằng của mã (enum, ngưỡng), không có chữ nào của người dùng.
//
// Kết quả phải Y NHƯ câu Prisma cũ: test db so từng con số và từng mã đơn với đúng các câu cũ
// (__tests__/ops-alert-order-queries-db.test.ts). Hàng rào kế hoạch đo ba câu này trên shop nằm xen
// (scripts/plan-fence.ts).
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

/** Một đơn đính kèm cảnh báo — cùng hình với AlertOrderRef của ops-alerts.ts (khai lại ở đây để hai tệp không nhập vòng). */
export interface AlertOrderRow {
  code: string;
  channelName: string;
  shopName: string | null;
  amount: number;
}

/** Sàn có luồng đối soát thật — cùng danh sách với bộ dò "giao xong quá hạn chưa trả". Viết thẳng (hằng enum). */
const SETTLING_MARKETPLACES = Prisma.raw(`'SHOPEE', 'LAZADA', 'TIKTOK'`);

/** Các gian của chủ shop; `settlingOnly` = chỉ gian trên sàn có đối soát. */
const ownerChannels = (ownerId: string, settlingOnly = false) =>
  Prisma.sql`SELECT c."id" FROM "Channel" c WHERE c."userId" = ${ownerId}${
    settlingOnly ? Prisma.sql` AND c."channelName" IN (${SETTLING_MARKETPLACES})` : Prisma.empty
  }`;

/**
 * Mốc thời gian đưa vào câu lệnh. Cột ngày của "Order" là `timestamp` KHÔNG múi giờ, lưu giờ UTC. Ép thẳng tham số
 * `::timestamp` thì Postgres đổi theo múi giờ của PHIÊN (database dev ở máy là Asia/Bangkok → lệch 7 giờ); viết thế này
 * thì luôn ra giờ UTC, phiên đặt múi giờ nào cũng vậy.
 */
const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

type Numeric = Prisma.Decimal | number | string | null;
const num = (v: Numeric): number => Number(v ?? 0);

async function refs(sql: Prisma.Sql): Promise<AlertOrderRow[]> {
  const rows = await prisma.$queryRaw<{ code: string; channelName: string; shopName: string | null; amount: Numeric }[]>(sql);
  return rows.map((r) => ({ code: r.code, channelName: r.channelName, shopName: r.shopName, amount: num(r.amount) }));
}

// ───────── 1. Chênh phí ship chờ khiếu nại — chỉ mục "Order_ship_diff_pending_idx" ─────────

const shipDiffWhere = (since: Date) => Prisma.sql`
  o."shippingFeeDiff" > 0 AND o."shippingDisputeStatus" = 'CHO_KHIEU_NAI' AND o."createdAt" >= ${utc(since)}`;

export function shipDiffSummarySql(ownerId: string, since: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int AS "n", COALESCE(sum(o."shippingFeeDiff"), 0) AS "total"
    FROM "Order" o
    WHERE o."channelId" IN (${ownerChannels(ownerId)}) AND ${shipDiffWhere(since)}`;
}

export function shipDiffRefsSql(ownerId: string, since: Date, limit: number): Prisma.Sql {
  return Prisma.sql`
    SELECT o."orderCode" AS "code", c."channelName"::text AS "channelName", c."shopName", o."shippingFeeDiff" AS "amount"
    FROM "Channel" c JOIN "Order" o ON o."channelId" = c."id"
    WHERE c."userId" = ${ownerId} AND ${shipDiffWhere(since)}
    ORDER BY o."shippingFeeDiff" DESC, o."id"
    LIMIT ${limit}::int`;
}

/** Đơn bị sàn trừ thêm phí ship, còn chờ khiếu nại, đặt từ `since`: số đơn + tổng tiền. */
export async function shipDiffSummary(ownerId: string, since: Date): Promise<{ count: number; total: number }> {
  const rows = await prisma.$queryRaw<{ n: number; total: Numeric }[]>(shipDiffSummarySql(ownerId, since));
  return { count: Number(rows[0]?.n ?? 0), total: num(rows[0]?.total ?? 0) };
}

export const shipDiffRefs = (ownerId: string, since: Date, limit: number) => refs(shipDiffRefsSql(ownerId, since, limit));

// ───────── 2. Sàn trả thiếu chờ xử lý — chỉ mục "Order_payout_short_pending_idx" ─────────

const shortfallWhere = (min: number, since: Date) => Prisma.sql`
  o."payoutShortfall" > 0 AND o."payoutShortfall" >= ${min}::numeric AND o."payoutAuditStatus" = 'CHO_XU_LY' AND o."createdAt" >= ${utc(since)}`;

export function payoutShortSummarySql(ownerId: string, min: number, since: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int AS "n", COALESCE(sum(o."payoutShortfall"), 0) AS "total"
    FROM "Order" o
    WHERE o."channelId" IN (${ownerChannels(ownerId)}) AND ${shortfallWhere(min, since)}`;
}

export function payoutShortRefsSql(ownerId: string, min: number, since: Date, limit: number): Prisma.Sql {
  return Prisma.sql`
    SELECT o."orderCode" AS "code", c."channelName"::text AS "channelName", c."shopName", o."payoutShortfall" AS "amount"
    FROM "Channel" c JOIN "Order" o ON o."channelId" = c."id"
    WHERE c."userId" = ${ownerId} AND ${shortfallWhere(min, since)}
    ORDER BY o."payoutShortfall" DESC, o."id"
    LIMIT ${limit}::int`;
}

/** Đơn sàn trả thiếu từ `min` đồng, còn chờ xử lý, đặt từ `since`: số đơn + tổng tiền thiếu. */
export async function payoutShortSummary(ownerId: string, min: number, since: Date): Promise<{ count: number; total: number }> {
  const rows = await prisma.$queryRaw<{ n: number; total: Numeric }[]>(payoutShortSummarySql(ownerId, min, since));
  return { count: Number(rows[0]?.n ?? 0), total: num(rows[0]?.total ?? 0) };
}

export const payoutShortRefs = (ownerId: string, min: number, since: Date, limit: number) =>
  refs(payoutShortRefsSql(ownerId, min, since, limit));

// ───────── 3. Giao xong quá hạn chưa được trả tiền — chỉ mục "Order_unsettled_delivered_idx" ─────────

/** Mốc thời gian của bộ dò: đơn đặt từ `since`; quá hạn khi giao trước `deliveredBefore`, hoặc chưa có mốc giao mà đặt trước `createdBefore`. */
export interface PendingPayoutWindow {
  since: Date;
  deliveredBefore: Date;
  createdBefore: Date;
}

const pendingWhere = (w: PendingPayoutWindow) => Prisma.sql`
  NOT o."isSettled" AND o."shippingStatus" = 'DELIVERED' AND o."returnStatus" = 'NONE'
  AND o."createdAt" >= ${utc(w.since)}
  AND (o."deliveredAt" < ${utc(w.deliveredBefore)} OR (o."deliveredAt" IS NULL AND o."createdAt" < ${utc(w.createdBefore)}))`;

export function pendingPayoutSummarySql(ownerId: string, w: PendingPayoutWindow): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int AS "n",
           COALESCE(sum(COALESCE(o."expectedPayout", o."totalAmount")), 0) AS "total"
    FROM "Order" o
    WHERE o."channelId" IN (${ownerChannels(ownerId, true)}) AND ${pendingWhere(w)}`;
}

export function pendingPayoutRefsSql(ownerId: string, w: PendingPayoutWindow, limit: number): Prisma.Sql {
  return Prisma.sql`
    SELECT o."orderCode" AS "code", c."channelName"::text AS "channelName", c."shopName",
           COALESCE(o."expectedPayout", o."totalAmount") AS "amount"
    FROM "Channel" c JOIN "Order" o ON o."channelId" = c."id"
    WHERE c."userId" = ${ownerId} AND c."channelName" IN (${SETTLING_MARKETPLACES}) AND ${pendingWhere(w)}
    ORDER BY o."expectedPayout" DESC NULLS LAST, o."id"
    LIMIT ${limit}::int`;
}

/**
 * Đơn giao thành công, không hoàn, chưa quyết toán, đã quá hạn: số đơn + tiền treo. Tiền treo của một đơn = số sàn ước
 * tính ("expectedPayout"), chưa có thì giá trị đơn — một câu thay cho hai câu gộp (có / không có số ước tính) của bản cũ.
 */
export async function pendingPayoutSummary(ownerId: string, w: PendingPayoutWindow): Promise<{ count: number; total: number }> {
  const rows = await prisma.$queryRaw<{ n: number; total: Numeric }[]>(pendingPayoutSummarySql(ownerId, w));
  return { count: Number(rows[0]?.n ?? 0), total: num(rows[0]?.total ?? 0) };
}

export const pendingPayoutRefs = (ownerId: string, w: PendingPayoutWindow, limit: number) =>
  refs(pendingPayoutRefsSql(ownerId, w, limit));
