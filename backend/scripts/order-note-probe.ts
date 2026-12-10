// GHI CHU CUA DON (loi nhan nguoi mua + ghi chu nguoi ban) — do tren du lieu that, CHI DOC.
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md muc 10.34.
//
//   npx tsx scripts/order-note-probe.ts
//       -> dem trong database: moi san co bao nhieu don (dang cho xu ly / da xu ly, tao trong
//          PROBE_DAYS ngay, mac dinh 2) da co buyerNote / sellerNote. Khong goi san.
//   npx tsx scripts/order-note-probe.ts --call [thu hang gian, mac dinh 1]
//       -> them DUNG MOT lenh get_order_detail cua Shopee (toi da 50 don cua mot gian) co xin
//          them truong `note`, de biet san co nhan ten truong va co tra ghi chu khong.
//
// KHONG in ten gian, ma don, noi dung ghi chu — chi in so dem va do dai chu. Khong ghi gi vao
// database (tru viec lam moi token cua gian neu sap het han — giong moi lenh goi san khac).
import "dotenv/config";
import { ChannelName } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { getOrderDetail } from "../src/integrations/shopee/client";
import { getValidShopeeAccessToken } from "../src/integrations/shopee/service";

const DAYS = Math.min(30, Math.max(1, Number(process.env.PROBE_DAYS) || 2));
const ascii = (s: string) => s.normalize("NFD").replace(/[^\x20-\x7e]/g, "");

async function countDb(): Promise<void> {
  const rows = await prisma.$queryRaw<{ platform: string; n: bigint; buyer: bigint; seller: bigint; shops: bigint; noteShops: bigint; idleMin: unknown }[]>`
    SELECT c."channelName"::text AS platform,
           count(*) AS n,
           count(o."buyerNote") AS buyer,
           count(o."sellerNote") AS seller,
           count(DISTINCT o."channelId") AS shops,
           round(extract(epoch FROM ((now() AT TIME ZONE 'utc') - max(o."createdAt"))) / 60) AS "idleMin",
           count(DISTINCT o."channelId") FILTER (WHERE o."buyerNote" IS NOT NULL OR o."sellerNote" IS NOT NULL) AS "noteShops"
    FROM "Order" o
    JOIN "Channel" c ON c."id" = o."channelId"
    WHERE o."shippingStatus" IN ('PENDING', 'PROCESSED')
      AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${DAYS}::int * interval '1 day')
    GROUP BY 1
    ORDER BY 2 DESC`;
  console.log(`DATABASE (don cho xu ly / da xu ly, tao trong ${DAYS} ngay):`);
  for (const r of rows) {
    console.log(
      `  ${r.platform}: ${r.n} don / ${r.shops} gian | co loi nhan nguoi mua ${r.buyer} | co ghi chu nguoi ban ${r.seller} | gian co it nhat mot ghi chu ${r.noteShops} | don moi nhat tao cach day ${String(r.idleMin)} phut`
    );
  }
}

async function callShopee(rank: number): Promise<void> {
  const ranked = await prisma.$queryRaw<{ channelId: string; n: bigint }[]>`
    SELECT o."channelId", count(*) AS n
    FROM "Order" o
    JOIN "Channel" c ON c."id" = o."channelId"
    WHERE o."shippingStatus" IN ('PENDING', 'PROCESSED')
      AND o."createdAt" >= (now() AT TIME ZONE 'utc') - (${DAYS}::int * interval '1 day')
      AND c."channelName"::text = 'SHOPEE'
      AND c."status" = 'ACTIVE'
      AND c."apiToken" IS NOT NULL
      AND c."refreshToken" IS NOT NULL
    GROUP BY o."channelId"
    ORDER BY n DESC
    LIMIT 10`;
  const pick = ranked[rank - 1];
  if (!pick) {
    console.log(`Khong co gian Shopee thu hang ${rank} (co ${ranked.length} gian)`);
    return;
  }
  const channel = await prisma.channel.findUnique({ where: { id: pick.channelId } });
  if (!channel || channel.channelName !== ChannelName.SHOPEE) return;
  const orders = await prisma.order.findMany({
    where: { channelId: channel.id, createdAt: { gte: new Date(Date.now() - DAYS * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { orderCode: true, buyerNote: true, sellerNote: true },
  });
  if (orders.length === 0) {
    console.log("Gian nay khong co don nao trong khoang do");
    return;
  }
  const inDb = new Map(orders.map((o) => [o.orderCode, o]));
  console.log(`SHOPEE gian ..${channel.id.slice(-6)} (thu hang ${rank}/${ranked.length}): MOT lenh get_order_detail, ${orders.length} don, xin them truong note`);
  // Chi tien trinh nay xin them `note` — may chu dang chay khong doi.
  process.env.SHOPEE_ORDER_NOTE_FIELD = "1";
  const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
  let list: Awaited<ReturnType<typeof getOrderDetail>>;
  try {
    list = await getOrderDetail(accessToken, shopId, orders.map((o) => o.orderCode));
  } catch (err) {
    console.log(`  => SAN TU CHOI / LOI: ${ascii((err as Error).message).slice(0, 300)}`);
    return;
  }
  const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const buyerKey = list.filter((o) => has(o, "message_to_seller")).length;
  const buyerText = list.filter((o) => text(o.message_to_seller)).length;
  const noteKey = list.filter((o) => has(o, "note")).length;
  const noteText = list.filter((o) => text(o.note)).length;
  const lengths = (key: "message_to_seller" | "note") =>
    list
      .map((o) => [...text(o[key])].length)
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
      .join(",") || "-";
  // So voi database: don san co loi nhan ma cot buyerNote con trong = duong luu chua chay toi don do.
  let buyerSaved = 0;
  let sellerSaved = 0;
  for (const o of list) {
    const row = inDb.get((o as { order_sn?: string }).order_sn ?? "");
    if (text(o.message_to_seller) && row?.buyerNote) buyerSaved++;
    if (text(o.note) && row?.sellerNote) sellerSaved++;
  }
  console.log(`  => SAN NHAN lenh goi, tra ${list.length} don`);
  console.log(`  message_to_seller: co khoa ${buyerKey}/${list.length}, co chu ${buyerText} (do dai: ${lengths("message_to_seller")}) | da luu trong database ${buyerSaved}/${buyerText}`);
  console.log(`  note:              co khoa ${noteKey}/${list.length}, co chu ${noteText} (do dai: ${lengths("note")}) | da luu trong database ${sellerSaved}/${noteText}`);
  const keys = [...new Set(list.flatMap((o) => Object.keys(o)))].sort();
  console.log(`  cac khoa san tra: ${keys.join(", ")}`);
}

async function main() {
  await countDb();
  if (process.argv[2] === "--call") await callShopee(Math.min(10, Math.max(1, Number(process.argv[3]) || 1)));
}

main()
  .catch((err) => {
    console.error(ascii((err as Error).message));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
