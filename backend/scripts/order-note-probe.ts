// GHI CHU CUA DON (loi nhan nguoi mua + ghi chu nguoi ban) — do tren du lieu that, CHI DOC.
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md muc 10.34.
//
//   npx tsx scripts/order-note-probe.ts
//       -> dem trong database: moi san co bao nhieu don (dang cho xu ly / da xu ly, tao trong
//          PROBE_DAYS ngay, mac dinh 2) da co buyerNote / sellerNote. Khong goi san.
//   npx tsx scripts/order-note-probe.ts --call [thu hang gian, mac dinh 1]
//       -> them DUNG MOT lenh get_order_detail cua Shopee (toi da 50 don cua mot gian) co xin
//          them truong `note`, de biet san co nhan ten truong va co tra ghi chu khong.
//   npx tsx scripts/order-note-probe.ts --order <ma don Shopee>
//       -> MOT don: database dang luu gi (co / khong co ghi chu) va DUNG MOT lenh get_order_detail cho
//          rieng don do — san dang tra ghi chu khong, `update_time` cua don co nhay khi nguoi ban sua
//          ghi chu khong (de biet dong bo nen co bat duoc viec sua ghi chu khong). Khong dem database.
//
// KHONG in ten gian, ma don, noi dung ghi chu — chi in so dem va do dai chu. Khong ghi gi vao
// database (tru viec lam moi token cua gian neu sap het han — giong moi lenh goi san khac).
import "dotenv/config";
import { ChannelName } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { getOrderDetail, orderDetailFields } from "../src/integrations/shopee/client";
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

/** MOT don Shopee: database dang luu gi, san dang tra gi (mot lenh get_order_detail). Chi in do dai + tuoi cac moc gio. */
async function oneOrder(orderSn: string): Promise<void> {
  const row = await prisma.order.findFirst({
    where: { orderCode: orderSn, channel: { channelName: ChannelName.SHOPEE } },
    select: { buyerNote: true, sellerNote: true, shippingStatus: true, createdAt: true, channel: true },
  });
  if (!row) {
    console.log("Khong thay don Shopee co ma nay trong database");
    return;
  }
  const len = (v: unknown) => (typeof v === "string" ? [...v.trim()].length : 0);
  const nowSec = Math.floor(Date.now() / 1000);
  const age = (sec: unknown) => (typeof sec === "number" && sec > 0 ? `${Math.round((nowSec - sec) / 60)} phut truoc` : "khong co");
  console.log(
    `DATABASE: trang thai ${row.shippingStatus} | loi nhan nguoi mua ${len(row.buyerNote)} ky tu | ghi chu nguoi ban ${len(row.sellerNote)} ky tu | ` +
      `gian ..${row.channel.id.slice(-6)}`
  );
  const { accessToken, shopId } = await getValidShopeeAccessToken(row.channel);
  let list: Awaited<ReturnType<typeof getOrderDetail>>;
  try {
    list = await getOrderDetail(accessToken, shopId, [orderSn]);
  } catch (err) {
    console.log(`SAN TU CHOI / LOI: ${ascii((err as Error).message).slice(0, 300)}`);
    return;
  }
  const o = list[0] as unknown as (Record<string, unknown> & { order_status?: string }) | undefined;
  if (!o) {
    console.log("SAN khong tra don nay");
    return;
  }
  console.log(
    `SAN (mot lenh get_order_detail, xin truong: ...${orderDetailFields().slice(-24)}): trang thai ${o.order_status} | ` +
      `message_to_seller ${len(o.message_to_seller)} ky tu | note ${Object.prototype.hasOwnProperty.call(o, "note") ? `${len(o.note)} ky tu` : "KHONG co khoa"}`
  );
  console.log(`  moc gio: create_time ${age(o.create_time)} | update_time ${age(o.update_time)} | note_update_time ${age(o.note_update_time)}`);
  console.log(`  cac khoa co chu "note" san tra: ${Object.keys(o).filter((k) => k.includes("note")).join(", ") || "-"}`);
  const sanHas = len(o.note) > 0;
  const dbHas = len(row.sellerNote) > 0;
  console.log(
    `  => ${sanHas && !dbHas ? "SAN CO ghi chu, DATABASE CHUA co: don chua duoc dong bo lai tu luc nguoi ban ghi" : sanHas && dbHas ? "ca hai deu co ghi chu" : !sanHas && !dbHas ? "ca hai deu KHONG co ghi chu nguoi ban" : "database co, san khong tra"}`
  );
}

async function main() {
  if (process.argv[2] === "--order") {
    const sn = (process.argv[3] ?? "").trim();
    if (!/^[A-Za-z0-9]{8,32}$/.test(sn)) {
      console.log("Thieu / sai ma don: --order <ma don Shopee>");
      return;
    }
    await oneOrder(sn);
    return;
  }
  await countDb();
  if (process.argv[2] === "--call") await callShopee(Math.min(10, Math.max(1, Number(process.argv[3]) || 1)));
}

main()
  .catch((err) => {
    console.error(ascii((err as Error).message));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
