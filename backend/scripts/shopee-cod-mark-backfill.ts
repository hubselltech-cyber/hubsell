// ============================================================
// ĐIỀN BÙ dấu COD + giờ sàn thu tiền cho đơn ĐANG GIAO của MỘT gian Shopee (27/12/2026,
// docs/CASH-FLOW-DESIGN.md mục "Số Shopee THIẾU đơn trả tiền khi nhận hàng đang trên đường").
//
// Vì sao: hai cột Order.isCod / Order.paidAt có từ bản e6136e5e; đơn đã đi từ TRƯỚC khi lên bản chưa có
// dấu nên số "tiền COD đang trên đường" của gian thấp hơn thật cho tới khi các đơn đó giao xong. Script
// này hỏi lại sàn đúng các đơn đang giao chưa có dấu và ghi HAI cột đó — không đụng cột nào khác, không
// chạy luồng ghi đơn (không kho, không chuông, không sổ cái).
//
// Mặc định DIỄN TẬP (chỉ đọc, in số). Thêm --apply mới ghi; ghi xong gọi syncShopeePendingIncome để số
// sàn và phần COD trên gian được tính lại cùng lúc.
// Lượt gọi sàn: 1 get_order_detail cho mỗi 50 đơn (+ 1 get_income_overview khi --apply).
// Kết quả in KHÔNG DẤU để đọc được trong Render Web Shell.
// Chạy:  cd backend && npx tsx scripts/shopee-cod-mark-backfill.ts <external_shop_id | channelId> [--apply]
// ============================================================

import "dotenv/config";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { getOrderDetail } from "../src/integrations/shopee/client";
import { getValidShopeeAccessToken } from "../src/integrations/shopee/service";
import { syncShopeePendingIncome } from "../src/integrations/shopee/wallet";
import { COD_IN_TRANSIT_MAX_AGE_DAYS, codPaymentChanges, shopeeCodPaymentFields } from "../src/lib/cod-payment";
import { toBusinessDateKey } from "../src/lib/date-range";

const BATCH = 50;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

interface Row {
  id: string;
  code: string;
  payout: unknown;
}

(async () => {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const target = args.find((a) => !a.startsWith("--"))?.trim();
  if (!target) {
    console.log("Thieu tham so: external_shop_id hoac channelId (moi lan MOT gian). Them --apply de ghi.");
    return;
  }
  const channel = await prisma.channel.findFirst({
    where: { channelName: "SHOPEE", status: "ACTIVE", refreshToken: { not: null }, OR: [{ externalShopId: target }, { id: target }] },
  });
  if (!channel) {
    console.log("Khong thay gian Shopee dang noi khop tham so.");
    return;
  }
  console.log(`===== gian ${channel.id} (shop ${channel.externalShopId}) - ${apply ? "GHI THAT" : "DIEN TAP (khong ghi)"} =====`);

  // Đơn đang giao, chưa quyết toán, CHƯA có dấu — cùng đường đi với câu tính (chỉ mục tiền treo của sổ).
  const since = new Date(Date.now() - COD_IN_TRANSIT_MAX_AGE_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT o."id", o."orderCode" AS code, o."expectedPayout" AS payout
    FROM "order_ledger" l
    JOIN "Order" o ON o."id" = l."orderId"
    WHERE l."ownerId" = ${channel.userId} AND l."channelId" = ${channel.id}
      AND NOT l."isSettled" AND l."shippingStatus" IN ('SHIPPING', 'DELIVERED')
      AND l."shippingStatus" = 'SHIPPING'
      AND l."createdDate" >= ${toBusinessDateKey(since)}::date
      AND NOT o."isSettled" AND o."shippingStatus" = 'SHIPPING'
      AND o."isCod" IS NULL
  `);
  console.log(`Don dang giao chua co dau: ${rows.length} (se goi san ${Math.ceil(rows.length / BATCH)} luot)`);
  if (rows.length === 0) return;

  const byCode = new Map(rows.map((r) => [r.code, r]));
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const tally = { codUnpaid: 0, codUnpaidSum: 0, codPaid: 0, prepaid: 0, noField: 0, written: 0 };
  let answered = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const details = await getOrderDetail(accessToken, shopId, rows.slice(i, i + BATCH).map((r) => r.code));
    for (const d of details) {
      const row = byCode.get(d.order_sn);
      if (!row) continue;
      answered++;
      const data = codPaymentChanges({ isCod: null, paidAt: null }, shopeeCodPaymentFields(d));
      if (data.isCod === undefined) {
        tally.noField++;
        continue;
      }
      if (data.isCod && !data.paidAt) {
        tally.codUnpaid++;
        tally.codUnpaidSum += Number(row.payout ?? 0);
      } else if (data.isCod) tally.codPaid++;
      else tally.prepaid++;
      if (apply) {
        // Chỉ ghi khi đơn VẪN chưa có dấu — luồng thường có thể vừa ghi xong đơn này.
        const res = await prisma.order.updateMany({ where: { id: row.id, isCod: null }, data });
        tally.written += res.count;
      }
    }
  }
  console.log(`San tra loi ${answered} / ${rows.length} don`);
  console.log(`  COD san chua thu : ${tally.codUnpaid} don, ${fmt(tally.codUnpaidSum)}`);
  console.log(`  COD da thu       : ${tally.codPaid} don`);
  console.log(`  Tra truoc        : ${tally.prepaid} don`);
  console.log(`  San khong tra truong cod: ${tally.noField} don`);
  if (!apply) {
    console.log("DIEN TAP xong - chua ghi gi. Chay lai kem --apply de ghi.");
    return;
  }
  console.log(`Da ghi dau cho ${tally.written} don.`);
  const pending = await syncShopeePendingIncome(channel);
  const after = await prisma.channel.findUniqueOrThrow({
    where: { id: channel.id },
    select: { pendingIncome: true, codInTransit: true, codInTransitCount: true },
  });
  console.log(
    `Tinh lai tren gian: so san ${pending == null ? "-" : fmt(pending)} | COD dang di ${after.codInTransitCount ?? "-"} don / ${after.codInTransit == null ? "-" : fmt(Number(after.codInTransit))}`
  );
})()
  .catch((e) => console.log("LOI:", (e as Error).message))
  .finally(() => prisma.$disconnect());
