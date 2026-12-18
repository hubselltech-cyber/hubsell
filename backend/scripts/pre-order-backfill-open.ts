// ============================================================
// DIEN BU "hang dat truoc + han gui" cho DON CON MO (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md muc 9.2)
//
// Vi sao: ba cot Order.shipByAt / prepDays / isPreOrder chi duoc ghi khi luot dong bo DOC LAI don. Don dang
// Cho xu ly / Da xu ly ma san khong bao doi gi thi khong duoc doc lai -> khong co nhan "Dat truoc", khong co
// han gui, va Tu chuan bi hang van coi la don thuong. Script nay hoi lai san MOT lan cho cac don do.
// Don da gui / da giao KHONG bu (han gui het y nghia).
//
//   npx tsx scripts/pre-order-backfill-open.ts                 # CHI DEM: moi gian bao nhieu don, bao nhieu lenh goi
//   npx tsx scripts/pre-order-backfill-open.ts --apply         # ghi that
//   them: --channel=<doan cuoi ma gian | doan ten gian>   --max-calls=<tran lenh goi san, mac dinh 300>
//
// SO LENH GOI SAN: 50 don / lenh (Shopee get_order_detail, TikTok GET /orders). In truoc khi chay.
// CHI ghi ba cot tren (+ OrderItem.isPreOrder cua dong TikTok dat truoc). Khong doi trang thai, khong dung so
// cai (trigger order_ledger_on_order_update co danh sach cot rieng, khong gom ba cot nay).
// KHONG lam moi token: token con duoi 6 phut thi BO QUA gian (chay lai sau). Gian ngu dong / mat ket noi bo qua.
// Chu in KHONG DAU (Render Shell loi ky tu co dau). Chay tren Render shell worker.
// ============================================================

import "dotenv/config";
import { Prisma, type Channel } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { isTiktokPreOrderLine, preOrderChanges, shopeePreOrderFields, tiktokPreOrderFields, type PreOrderFields } from "../src/lib/pre-order";
import { getOrderDetail as getShopeeOrderDetail } from "../src/integrations/shopee/client";
import { getValidShopeeAccessToken } from "../src/integrations/shopee/service";
import { getOrderDetail as getTiktokOrderDetail } from "../src/integrations/tiktok/client";
import { getValidAccessToken as getValidTiktokAccessToken } from "../src/integrations/tiktok/service";
import { tiktokLineExternalId } from "../src/integrations/order-line-keys";
import { isHibernated } from "../src/services/plan-hibernation";

const MIN_TOKEN_TTL_MS = 6 * 60_000;
const BATCH = 50;
const PAUSE_MS = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

interface OpenRow {
  id: string;
  orderCode: string;
  shipByAt: Date | null;
  prepDays: number | null;
  isPreOrder: boolean;
}

/** Don con mo chua co han gui. Viet thang hang trang thai de di chi muc mot phan theo trang thai. */
async function openRows(channelId: string): Promise<OpenRow[]> {
  const out: OpenRow[] = [];
  for (const status of ["PENDING", "PROCESSED"] as const) {
    out.push(
      ...(await prisma.$queryRaw<OpenRow[]>(Prisma.sql`
        SELECT o."id", o."orderCode", o."shipByAt", o."prepDays", o."isPreOrder"
        FROM "Order" o
        WHERE o."channelId" = ${channelId}
          AND o."shippingStatus" = ${Prisma.raw(`'${status}'`)}
          AND o."shipByAt" IS NULL
        ORDER BY o."createdAt" ASC`))
    );
  }
  return out;
}

async function applyOrder(row: OpenRow, fields: PreOrderFields): Promise<boolean> {
  const data = preOrderChanges(row, fields);
  if (Object.keys(data).length === 0) return false;
  await prisma.order.update({ where: { id: row.id }, select: { id: true }, data });
  return true;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const only = arg("channel")?.toLowerCase();
  const maxCalls = Math.max(1, Number(arg("max-calls")) || 300);

  const channels = (
    await prisma.channel.findMany({ where: { channelName: { in: ["SHOPEE", "TIKTOK"] }, status: "ACTIVE" } })
  ).filter((c) => !only || c.id.toLowerCase().endsWith(only) || c.shopName.toLowerCase().includes(only));

  const plan: { channel: Channel; rows: OpenRow[] }[] = [];
  for (const channel of channels) {
    if (isHibernated(channel)) continue;
    const rows = await openRows(channel.id);
    if (rows.length) plan.push({ channel, rows });
  }
  const totalOrders = plan.reduce((n, p) => n + p.rows.length, 0);
  const totalCalls = plan.reduce((n, p) => n + Math.ceil(p.rows.length / BATCH), 0);
  console.log(`gian co don mo chua co han gui: ${plan.length} / ${channels.length}; don: ${totalOrders}; lenh goi san can: ${totalCalls} (tran ${maxCalls})`);
  for (const p of plan.slice(0, 40)) {
    console.log(`  ${p.channel.channelName} ...${p.channel.id.slice(-5)}: ${p.rows.length} don, ${Math.ceil(p.rows.length / BATCH)} lenh`);
  }
  if (!apply) {
    console.log("CHI DEM. Them --apply de ghi.");
    return;
  }

  let calls = 0;
  let written = 0;
  let preOrders = 0;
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
          console.log(`da ghi ${written} don, trong do ${preOrders} don dat truoc; ${calls} lenh goi san`);
          return;
        }
        const codes = rows.slice(i, i + BATCH).map((r) => r.orderCode);
        calls++;
        if (channel.channelName === "SHOPEE") {
          const a = await getValidShopeeAccessToken(channel);
          for (const o of await getShopeeOrderDetail(a.accessToken, a.shopId, codes)) {
            const row = byCode.get(o.order_sn);
            if (!row) continue;
            const f = shopeePreOrderFields(o);
            if (await applyOrder(row, f)) written++;
            if (f.isPreOrder) preOrders++;
          }
        } else {
          const a = await getValidTiktokAccessToken(channel);
          for (const o of await getTiktokOrderDetail({ accessToken: a.accessToken, shopCipher: a.shopCipher, orderIds: codes })) {
            const row = byCode.get(o.id);
            if (!row) continue;
            const f = tiktokPreOrderFields(o, o.status ?? o.order_status);
            if (await applyOrder(row, f)) written++;
            if (!f.isPreOrder) continue;
            preOrders++;
            // Dong hang dat truoc cua don da tao truoc ban nay: bat co theo dung id la (product-sku) san dong dau.
            const leafIds = (o.line_items ?? [])
              .filter(isTiktokPreOrderLine)
              .map((li) => tiktokLineExternalId(li.product_id, li.sku_id))
              .filter((x): x is string => Boolean(x));
            if (leafIds.length) {
              await prisma.orderItem.updateMany({
                where: { orderId: row.id, externalId: { in: [...new Set(leafIds)] }, isPreOrder: false },
                data: { isPreOrder: true },
              });
            }
          }
        }
        await sleep(PAUSE_MS);
      }
    } catch (e) {
      console.log(`  ...${channel.id.slice(-5)}: LOI ${(e as Error).message.slice(0, 160)} -> sang gian ke`);
    }
  }
  console.log(`XONG: ghi ${written} don, trong do ${preOrders} don dat truoc; ${calls} lenh goi san`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
