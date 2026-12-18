// ============================================================
// DIEN BU co "Mau mien phi" cho DON TIKTOK CU (18/12/2026,
// docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md muc 6)
//
// Vi sao: cot Order.isSampleOrder chi duoc ghi khi luot dong bo DOC LAI don. Don da giao / da doi soat
// khong duoc doc lai -> khong co nhan "Mau mien phi". Script nay hoi lai san MOT lan cho cac don do.
//
// UNG VIEN = don TikTok khach tra 0 d (totalAmount = 0) trong N ngay, chua co co. Day la uoc luong: tai
// lieu san khong noi don mau luon co tong tien 0 -> don mau co tong tien khac 0 (neu co) se khong duoc bu
// o day, van nhan co binh thuong o lan dong bo ke tiep cua don do.
//
//   npx tsx scripts/sample-order-backfill.ts                # CHI DEM: moi gian bao nhieu don, bao nhieu lenh goi
//   npx tsx scripts/sample-order-backfill.ts --apply        # ghi that
//   them: --days=<so ngay lui, mac dinh 90>  --channel=<doan cuoi ma gian | doan ten gian>
//         --max-calls=<tran lenh goi san, mac dinh 300>
//
// SO LENH GOI SAN: 50 don / lenh (TikTok GET /order/202309/orders). In truoc khi chay.
// CHI ghi MOT cot Order.isSampleOrder = true. Khong doi trang thai, khong doi mot cot tien nao, khong dung
// so cai (trigger order_ledger_on_order_update co danh sach cot rieng, khong gom cot nay).
// KHONG lam moi token: token con duoi 6 phut thi BO QUA gian. Gian ngu dong / mat ket noi bo qua.
// Chu in KHONG DAU (Render Shell loi ky tu co dau). Chay tren Render shell worker.
// ============================================================

import "dotenv/config";
import { Prisma, type Channel } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { tiktokSampleOrderFlag } from "../src/lib/sample-order";
import { getOrderDetail as getTiktokOrderDetail } from "../src/integrations/tiktok/client";
import { getValidAccessToken as getValidTiktokAccessToken } from "../src/integrations/tiktok/service";
import { isHibernated } from "../src/services/plan-hibernation";

const MIN_TOKEN_TTL_MS = 6 * 60_000;
const BATCH = 50;
const PAUSE_MS = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

interface Row {
  id: string;
  orderCode: string;
}

/** Don 0 d chua co co cua MOT gian trong cua so ngay — di chi muc (channelId, createdAt). */
function candidateRows(channelId: string, since: Date): Promise<Row[]> {
  return prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT o."id", o."orderCode"
    FROM "Order" o
    WHERE o."channelId" = ${channelId}
      AND o."createdAt" >= ${since}
      AND o."totalAmount" = 0
      AND NOT o."isSampleOrder"
    ORDER BY o."createdAt" ASC`);
}

async function main() {
  const apply = process.argv.includes("--apply");
  const only = arg("channel")?.toLowerCase();
  const days = Math.min(365, Math.max(1, Number(arg("days")) || 90));
  const maxCalls = Math.max(1, Number(arg("max-calls")) || 300);
  const since = new Date(Date.now() - days * 86_400_000);

  const channels = (
    await prisma.channel.findMany({ where: { channelName: "TIKTOK", status: "ACTIVE" } })
  ).filter((c) => !only || c.id.toLowerCase().endsWith(only) || c.shopName.toLowerCase().includes(only));

  const plan: { channel: Channel; rows: Row[] }[] = [];
  for (const channel of channels) {
    if (isHibernated(channel)) continue;
    const rows = await candidateRows(channel.id, since);
    if (rows.length) plan.push({ channel, rows });
  }
  const totalOrders = plan.reduce((n, p) => n + p.rows.length, 0);
  const totalCalls = plan.reduce((n, p) => n + Math.ceil(p.rows.length / BATCH), 0);
  console.log(
    `${days} ngay: gian TikTok co don 0 d chua co co: ${plan.length} / ${channels.length}; don: ${totalOrders}; lenh goi san can: ${totalCalls} (tran ${maxCalls})`
  );
  for (const p of [...plan].sort((a, b) => b.rows.length - a.rows.length).slice(0, 40)) {
    console.log(`  ...${p.channel.id.slice(-5)}: ${p.rows.length} don, ${Math.ceil(p.rows.length / BATCH)} lenh`);
  }
  if (!apply) {
    console.log("CHI DEM. Them --apply de ghi.");
    return;
  }

  let calls = 0;
  let asked = 0;
  let samples = 0;
  let noFlag = 0;
  for (const { channel, rows } of plan) {
    if ((channel.accessTokenExpireAt?.getTime() ?? 0) - Date.now() < MIN_TOKEN_TTL_MS) {
      console.log(`  ...${channel.id.slice(-5)}: token sap het han -> BO QUA`);
      continue;
    }
    const byCode = new Map(rows.map((r) => [r.orderCode, r]));
    try {
      for (let i = 0; i < rows.length; i += BATCH) {
        if (calls >= maxCalls) {
          console.log(`DUNG: cham tran ${maxCalls} lenh. Chay lai de lam tiep (don da ghi khong bi hoi lai).`);
          console.log(`da hoi ${asked} don, ${samples} don mau da ghi, ${noFlag} don san khong tra dau; ${calls} lenh goi san`);
          return;
        }
        const codes = rows.slice(i, i + BATCH).map((r) => r.orderCode);
        calls++;
        const a = await getValidTiktokAccessToken(channel);
        const ids: string[] = [];
        for (const o of await getTiktokOrderDetail({ accessToken: a.accessToken, shopCipher: a.shopCipher, orderIds: codes })) {
          const row = byCode.get(o.id);
          if (!row) continue;
          asked++;
          const flag = tiktokSampleOrderFlag(o);
          if (flag === undefined) noFlag++;
          if (flag) ids.push(row.id);
        }
        if (ids.length) {
          const r = await prisma.order.updateMany({ where: { id: { in: ids }, isSampleOrder: false }, data: { isSampleOrder: true } });
          samples += r.count;
        }
        await sleep(PAUSE_MS);
      }
    } catch (e) {
      console.log(`  ...${channel.id.slice(-5)}: LOI ${(e as Error).message.slice(0, 160)} -> sang gian ke`);
    }
  }
  console.log(`XONG: hoi ${asked} don, ghi ${samples} don mau, ${noFlag} don san khong tra dau; ${calls} lenh goi san`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
