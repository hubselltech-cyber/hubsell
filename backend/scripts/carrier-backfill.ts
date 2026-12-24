// ============================================================
// DIEN BU HANG VAN CHUYEN CHO DON CU — 24/12/2026
// (docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md muc 23).
//
// Hai viec, ca hai CHI doc / ghi database, 0 lenh goi san:
//   A. Hang chieu DI: don dang la "Hang khac" (KHAC) ma ten hang san da ghi (shippingCarrierName) nay
//      nhan ra duoc -> sua lai (VNPost, Ahamove, beDelivery, Xanh SM; ca don ket "Hang khac" du ten
//      la "SPX Express"). Cung luat voi luot dong bo: services/shipping.ts carrierFromName.
//   B. Hang chieu HOAN: don hoan da co ma van don hoan ma cot returnCarrier con trong -> nhan theo
//      dang ma (lib/return-carrier.ts returnLegCarrierOf). Don moi luot quet don hoan tu ghi.
//
// MAC DINH CHI XEM: in so don se doi, khong ghi gi. Them --apply moi ghi.
// So cai don KHONG doc hai cot nay (trigger khong theo doi) -> khong tinh lai so, khong doi so tai chinh.
//
// Pham vi (--pham-vi):
//   hoan    (mac dinh) chi don co phat sinh hoan — di chi muc Order(channelId, returnStatus), nhe,
//           du cho trang Doi soat don hoan.
//   tat-ca  moi don cua gian (viec A) — doc het don cua gian, CHI chay ngoai gio ban.
//
// Chay tren Render Shell worker (in KHONG DAU vi shell mat dau):
//   npx tsx scripts/carrier-backfill.ts <channelId> [--pham-vi hoan|tat-ca] [--apply]
//   npx tsx scripts/carrier-backfill.ts --moi-gian [--pham-vi hoan|tat-ca] [--nghi-ms 300] [--apply]
//       -> lan luot tung gian, nghi giua hai gian (mac dinh 300 ms) de khong don tai len database.
// ============================================================
import "dotenv/config";
import { Carrier, ChannelName, Prisma, ReturnStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { carrierFromName } from "../src/services/shipping";
import { returnLegCarrierOf } from "../src/lib/return-carrier";

const RETURN_FLOW = Object.values(ReturnStatus).filter((s) => s !== ReturnStatus.NONE);
const UPDATE_CHUNK = 500;

/** Bo dau tieng Viet + ky tu ngoai ASCII de doc duoc tren Render Shell. */
const ascii = (s: unknown): string =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/[^ -~]/g, "?");

const argOf = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? "").trim() || null : null;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Tally = Map<string, number>;
const bump = (tally: Tally, key: string, n: number) => tally.set(key, (tally.get(key) ?? 0) + n);

/** Viec A — hang chieu di: "Hang khac" ma ten hang nhan ra duoc. Tra so don (se) doi. */
async function fixOutbound(channelId: string, returnsOnly: boolean, apply: boolean, tally: Tally): Promise<number> {
  const scope: Prisma.OrderWhereInput = {
    channelId,
    ...(returnsOnly ? { returnStatus: { in: RETURN_FLOW } } : {}),
    carrier: Carrier.KHAC,
  };
  const names = await prisma.order.groupBy({
    by: ["shippingCarrierName"],
    orderBy: { shippingCarrierName: "asc" },
    _count: { _all: true },
    where: scope,
  });
  let changed = 0;
  for (const g of names) {
    const next = carrierFromName(g.shippingCarrierName);
    if (!next || next === Carrier.KHAC) {
      bump(tally, `giu Hang khac: "${ascii(g.shippingCarrierName ?? "(khong ten)")}"`, g._count._all);
      continue;
    }
    bump(tally, `chieu di -> ${next}: "${ascii(g.shippingCarrierName)}"`, g._count._all);
    changed += g._count._all;
    if (apply) {
      await prisma.order.updateMany({
        where: { ...scope, shippingCarrierName: g.shippingCarrierName },
        data: { carrier: next },
      });
    }
  }
  return changed;
}

/** Viec B — hang chieu hoan: don hoan co ma van don hoan, cot returnCarrier con trong. */
async function fillReturnLeg(channelId: string, apply: boolean, tally: Tally): Promise<number> {
  const rows = await prisma.order.findMany({
    where: {
      channelId,
      returnStatus: { in: RETURN_FLOW },
      returnTrackingCode: { not: null },
      returnCarrier: null,
    },
    select: { id: true, returnTrackingCode: true },
  });
  const idsByCarrier = new Map<Carrier, string[]>();
  for (const r of rows) {
    const leg = returnLegCarrierOf({ trackingCode: r.returnTrackingCode });
    if (!leg) continue;
    idsByCarrier.set(leg, [...(idsByCarrier.get(leg) ?? []), r.id]);
  }
  let changed = 0;
  for (const [leg, ids] of idsByCarrier) {
    bump(tally, `chieu hoan -> ${leg}`, ids.length);
    changed += ids.length;
    if (!apply) continue;
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      await prisma.order.updateMany({
        where: { id: { in: ids.slice(i, i + UPDATE_CHUNK) }, returnCarrier: null },
        data: { returnCarrier: leg },
      });
    }
  }
  return changed;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const everyChannel = process.argv.includes("--moi-gian");
  const scopeArg = argOf("--pham-vi") ?? "hoan";
  if (scopeArg !== "hoan" && scopeArg !== "tat-ca") throw new Error(`--pham-vi chi nhan "hoan" hoac "tat-ca", khong nhan "${scopeArg}"`);
  const returnsOnly = scopeArg === "hoan";
  const pauseMs = Math.max(0, Number(argOf("--nghi-ms") ?? 300) || 0);
  const firstArg = process.argv[2];
  const oneChannelId = !everyChannel && firstArg && !firstArg.startsWith("--") ? firstArg : null;
  if (!everyChannel && !oneChannelId) {
    throw new Error("Thieu <channelId> hoac --moi-gian. Xem huong dan o dau tep.");
  }

  const channels = await prisma.channel.findMany({
    where: oneChannelId ? { id: oneChannelId } : { channelName: { not: ChannelName.OFFLINE } },
    select: { id: true, channelName: true },
    orderBy: { id: "asc" },
  });
  if (channels.length === 0) throw new Error("Khong tim thay gian nao.");

  console.log(
    `[carrier-backfill] ${apply ? "GHI THAT (--apply)" : "CHI XEM (them --apply de ghi)"} | pham vi ${scopeArg} | ${channels.length} gian`
  );
  const tally: Tally = new Map();
  let outbound = 0;
  let returnLeg = 0;
  let touched = 0;
  for (const [i, ch] of channels.entries()) {
    const a = await fixOutbound(ch.id, returnsOnly, apply, tally);
    const b = await fillReturnLeg(ch.id, apply, tally);
    outbound += a;
    returnLeg += b;
    if (a + b > 0) {
      touched += 1;
      console.log(`  ${ch.channelName} ${ch.id}: chieu di ${a} don, chieu hoan ${b} don`);
    }
    if (i < channels.length - 1 && pauseMs > 0) await sleep(pauseMs);
  }

  console.log(`\n[carrier-backfill] ${apply ? "DA GHI" : "SE GHI"}: chieu di ${outbound} don, chieu hoan ${returnLeg} don, o ${touched} / ${channels.length} gian`);
  for (const [key, n] of [...tally.entries()].sort((x, y) => y[1] - x[1])) console.log(`  ${String(n).padStart(7)}  ${key}`);
}

main()
  .catch((err) => {
    console.error(`[carrier-backfill] LOI: ${ascii((err as Error)?.message ?? err)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
