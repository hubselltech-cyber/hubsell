// ============================================================
// PROBE (READ-ONLY): đối chiếu TÍNH BÓNG "tiền đơn COD đang trên đường" với danh sách chờ trả của
// Shopee, MỘT gian mỗi lần (27/12/2026, docs/CASH-FLOW-DESIGN.md mục "Số Shopee THIẾU đơn trả tiền khi
// nhận hàng đang trên đường", lát 1). Không ghi DB.
//
// Luật cần kiểm: get_income_overview.pending_amount chỉ gồm đơn sàn ĐÃ CẦM tiền người mua. Vậy với đơn
// đang giao chưa quyết toán của gian:
//   · đơn app đánh dấu "COD, sàn chưa thu" (isCod + paidAt null) KHÔNG được có trong danh sách chờ trả;
//   · đơn app đánh dấu đã thu tiền (paidAt có) PHẢI có trong danh sách chờ trả;
//   · đơn chưa có dấu (isCod null — đơn đi từ trước ngày lên bản) chỉ in số, không kết luận.
//
// Lượt gọi sàn: 1 get_income_overview + 1 get_income_detail cho mỗi 50 đơn chờ trả (trần 40 trang).
// Kết quả in KHÔNG DẤU để đọc được trong Render Web Shell.
// Chạy:  cd backend && npx tsx scripts/shopee-cod-transit-probe.ts <external_shop_id | channelId>
// ============================================================

import "dotenv/config";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { getIncomeDetail, getIncomeOverview } from "../src/integrations/shopee/client";
import { getValidShopeeAccessToken } from "../src/integrations/shopee/service";
import { COD_IN_TRANSIT_MAX_AGE_DAYS } from "../src/lib/cod-payment";
import { toBusinessDateKey } from "../src/lib/date-range";
import { shopeePendingAmount } from "../src/lib/pending-income";
import { ledgerCodInTransit } from "../src/services/order-ledger";

const MAX_PAGES = 40;
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

interface Row {
  code: string;
  isCod: boolean | null;
  paidAt: Date | null;
  payout: unknown;
}

(async () => {
  const arg = process.argv[2]?.trim();
  if (!arg) {
    console.log("Thieu tham so: external_shop_id hoac channelId (moi lan MOT gian).");
    return;
  }
  const channel = await prisma.channel.findFirst({
    where: { channelName: "SHOPEE", status: "ACTIVE", refreshToken: { not: null }, OR: [{ externalShopId: arg }, { id: arg }] },
  });
  if (!channel) {
    console.log("Khong thay gian Shopee dang noi khop tham so.");
    return;
  }
  console.log(`===== gian ${channel.id} (shop ${channel.externalShopId}) =====`);

  // 1) Số sàn + danh sách chờ trả.
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  const pending = shopeePendingAmount(await getIncomeOverview({ accessToken, shopId }));
  const today = new Date().toISOString().slice(0, 10);
  const onShopee = new Map<string, number>();
  let cursor = "";
  let pages = 0;
  do {
    const d = await getIncomeDetail({ accessToken, shopId, incomeStatus: 2, dateFrom: today, dateTo: today, cursor, pageSize: 50 });
    for (const it of d.response?.list ?? []) {
      if (it.order_sn) onShopee.set(it.order_sn, (onShopee.get(it.order_sn) ?? 0) + Number(it.estimated_escrow_amount ?? 0));
    }
    cursor = d.response?.next_page?.cursor ?? "";
    pages++;
  } while (cursor && pages < MAX_PAGES);
  const listSum = [...onShopee.values()].reduce((a, b) => a + b, 0);
  console.log(`San: pending_amount ${pending == null ? "-" : fmt(pending)} | danh sach cho tra ${onShopee.size} don / ${pages} trang, tong ${fmt(listSum)}${cursor ? " | CHUA DOC HET (cham tran trang)" : ""}`);

  // 2) Đơn đang giao chưa quyết toán của gian — cùng đường đi với câu tính bóng (chỉ mục tiền treo của sổ).
  const since = new Date(Date.now() - COD_IN_TRANSIT_MAX_AGE_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT o."orderCode" AS code, o."isCod", o."paidAt", o."expectedPayout" AS payout
    FROM "order_ledger" l
    JOIN "Order" o ON o."id" = l."orderId"
    WHERE l."ownerId" = ${channel.userId} AND l."channelId" = ${channel.id}
      AND NOT l."isSettled" AND l."shippingStatus" IN ('SHIPPING', 'DELIVERED')
      AND l."shippingStatus" = 'SHIPPING'
      AND l."createdDate" >= ${toBusinessDateKey(since)}::date
      AND NOT o."isSettled" AND o."shippingStatus" = 'SHIPPING'
  `);

  const groups = {
    codUnpaid: { n: 0, sum: 0, onList: [] as string[] },
    paid: { n: 0, sum: 0, offList: [] as string[] },
    noMark: { n: 0, sum: 0, onList: 0, offList: 0, offSum: 0 },
  };
  for (const r of rows) {
    const money = Number(r.payout ?? 0);
    const listed = onShopee.has(r.code);
    if (r.isCod === null) {
      groups.noMark.n++;
      groups.noMark.sum += money;
      if (listed) groups.noMark.onList++;
      else {
        groups.noMark.offList++;
        groups.noMark.offSum += money;
      }
    } else if (r.isCod && !r.paidAt) {
      groups.codUnpaid.n++;
      groups.codUnpaid.sum += money;
      if (listed) groups.codUnpaid.onList.push(r.code);
    } else if (r.paidAt) {
      groups.paid.n++;
      groups.paid.sum += money;
      if (!listed) groups.paid.offList.push(r.code);
    }
  }
  console.log(`App, don dang giao chua quyet toan (${COD_IN_TRANSIT_MAX_AGE_DAYS} ngay): ${rows.length} don`);
  console.log(`  COD san chua thu : ${groups.codUnpaid.n} don, ${fmt(groups.codUnpaid.sum)} | CO trong danh sach san (phai = 0): ${groups.codUnpaid.onList.length}`);
  console.log(`  San da thu tien  : ${groups.paid.n} don, ${fmt(groups.paid.sum)} | KHONG co trong danh sach san (phai = 0): ${groups.paid.offList.length}`);
  console.log(`  Chua co dau      : ${groups.noMark.n} don, ${fmt(groups.noMark.sum)} | co trong danh sach ${groups.noMark.onList}, khong co ${groups.noMark.offList} (${fmt(groups.noMark.offSum)})`);
  for (const c of groups.codUnpaid.onList.slice(0, 5)) console.log(`    LECH (COD chua thu ma san da tinh): ${c}`);
  for (const c of groups.paid.offList.slice(0, 5)) console.log(`    LECH (da thu ma san chua tinh): ${c}`);

  // 3) Số tính bóng: đang lưu trên gian và tính lại ngay bây giờ.
  const fresh = await ledgerCodInTransit(channel.userId, channel.id);
  console.log(
    `Tinh bong: luu tren gian ${channel.codInTransitCount ?? "-"} don / ${channel.codInTransit == null ? "-" : fmt(Number(channel.codInTransit))}` +
      ` (dong bo luc ${channel.pendingIncomeSyncedAt?.toISOString().slice(0, 16) ?? "-"}) | tinh lai bay gio ${fresh.count} don / ${fmt(fresh.amount)}`
  );
  const ok = groups.codUnpaid.onList.length === 0 && groups.paid.offList.length === 0 && !cursor;
  console.log(`KET LUAN: ${ok ? "KHOP luat" : "CO LECH - xem dong LECH o tren"}${groups.noMark.n > 0 ? ` | con ${groups.noMark.n} don chua co dau (don di tu truoc ngay len ban)` : ""}`);
})()
  .catch((e) => console.log("LOI:", (e as Error).message))
  .finally(() => prisma.$disconnect());
