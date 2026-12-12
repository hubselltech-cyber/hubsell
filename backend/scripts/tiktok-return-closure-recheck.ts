// ============================================================
// XET LAI DON TIKTOK DA GHI "KIEN DA VE" CHI VI YEU CAU TRA HANG DONG — 13/12/2026
// (docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md muc 20-21).
//
// Vi sao: truoc 13/12/2026 Hubsell ghi moc "san bao kien da ve" (returnDeliveredAt) ngay
// khi yeu cau tra hang o trang thai ..._COMPLETE / ..._SUCCESS. Nhat ky records cua 20 don
// that cho thay ba ca sai:
//   · nguoi ban hoan tien thang (DIRECT_REFUND) -> khach giu hang, khong kien nao ve;
//   · khach tu gui, san tu dong khi het han 14 ngay (SELLER_REJECT_RECEIVE_TIMEOUT) -> san
//     khong biet kien ve hay chua;
//   · kien ve that nhung moc ghi bang gio san dong (tre toi 12 ngay so voi gio kien ve).
// Ma dong bo moi (returns-sync.ts) chi sua cho yeu cau dong TU NAY; script nay xet lai don CU.
//
// MAC DINH CHI XEM: khong ghi DB, khong ghi san. Them --apply moi ghi — CHI chay --apply sau
// khi anh Trung duyet (doi moc nay doi Lai/Lo: gia von thoi duoc tinh la thu hoi).
//
// So lenh goi san: moi lo 20 don = 1 lenh returns/search + toi da 20 lenh records
// (1 lenh / don can hoi). --limit 20 (mac dinh) = toi da 21 lenh.
//
// Chay tren Render Shell worker (in KHONG DAU vi shell mat dau):
//   npx tsx scripts/tiktok-return-closure-recheck.ts --dem
//       -> dem don ung vien theo gian (CHI doc DB, 0 lenh goi san)
//   npx tsx scripts/tiktok-return-closure-recheck.ts <channelId> [--nhom khong-ma|tu-14-ngay|tat-ca] [--limit N] [--apply]
//       khong-ma   = don khong co ma van don hoan (nghi nguoi ban hoan tien thang) — MAC DINH
//       tu-14-ngay = san dong sau khi khach mo yeu cau tu 14 ngay (nghi san tu dong het han)
//       tat-ca     = moi don da dong, chua tung co han 48 gio kiem hang
//   npx tsx scripts/tiktok-return-closure-recheck.ts <channelId> --don <maDon1,maDon2,...> [--apply]
//
// Ung vien: don TikTok dang "Cho hang ve", giai phap tra hang, co moc kien ve, CHUA tung co
// han 48 gio (co han = hang da bao giao kien — moc do dung), kho chua quet. Don da ha co
// (quet bu lich su) khong nam trong --nhom; muon xet thi dua ma don qua --don.
// ============================================================
import "dotenv/config";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { recheckTiktokClosedReturns, type TiktokReturnApplyPreview } from "../src/integrations/tiktok/returns-sync";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;

/** Bo dau tieng Viet + ky tu ngoai ASCII de doc duoc tren Render Shell. */
const ascii = (s: unknown): string =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/[^ -~]/g, "?");

/** Gio Viet Nam. */
const vn = (d: Date | null | undefined): string =>
  d ? new Date(d.getTime() + 7 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19) : "-";

const argOf = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? "").trim() || null : null;
};

// Dieu kien ung vien — gia tri enum viet THANG trong cau (khong qua tham so) de Postgres dung
// duoc chi muc mot phan Order_return_awaiting_idx o ca ke hoach chung (bay 12/12/2026).
const CANDIDATE = Prisma.sql`
  o."returnStatus" = 'AWAITING'
  AND o."returnSolution" = 'RETURN_REFUND'
  AND o."returnDeliveredAt" IS NOT NULL
  AND o."returnComplaintDueAt" IS NULL
  AND (o."platformReturnStatus" LIKE '%\\_COMPLETE' OR o."platformReturnStatus" LIKE '%\\_SUCCESS')`;

async function countByChannel(): Promise<void> {
  const rows = await prisma.$queryRaw<
    { channelId: string; total: bigint; noCode: bigint; late: bigint }[]
  >(Prisma.sql`
    SELECT o."channelId",
           count(*) AS total,
           count(*) FILTER (WHERE o."returnTrackingCode" IS NULL OR o."returnTrackingCode" = '') AS "noCode",
           count(*) FILTER (WHERE o."returnDeliveredAt" - o."returnRequestedAt" >= interval '14 days') AS late
    FROM "Order" o
    JOIN "Channel" c ON c.id = o."channelId" AND c."channelName" = 'TIKTOK'
    WHERE ${CANDIDATE}
    GROUP BY o."channelId"
    ORDER BY count(*) FILTER (WHERE o."returnTrackingCode" IS NULL OR o."returnTrackingCode" = '') DESC, count(*) DESC`);
  let total = 0;
  let noCode = 0;
  let late = 0;
  console.log("gian (channelId)                 tat-ca  khong-ma  tu-14-ngay");
  for (const r of rows) {
    total += Number(r.total);
    noCode += Number(r.noCode);
    late += Number(r.late);
    if (Number(r.noCode) + Number(r.late) === 0) continue;
    console.log(`${r.channelId.padEnd(32)} ${String(r.total).padStart(6)} ${String(r.noCode).padStart(9)} ${String(r.late).padStart(11)}`);
  }
  console.log(`TONG ${rows.length} gian: tat-ca=${total} khong-ma=${noCode} tu-14-ngay=${late} (gian khong co don khong-ma / tu-14-ngay khong in)`);
}

async function candidateCodes(channelId: string, group: string, limit: number): Promise<string[]> {
  const extra =
    group === "khong-ma"
      ? Prisma.sql`AND (o."returnTrackingCode" IS NULL OR o."returnTrackingCode" = '')`
      : group === "tu-14-ngay"
        ? Prisma.sql`AND o."returnDeliveredAt" - o."returnRequestedAt" >= interval '14 days'`
        : Prisma.empty;
  const rows = await prisma.$queryRaw<{ orderCode: string }[]>(Prisma.sql`
    SELECT o."orderCode"
    FROM "Order" o
    WHERE o."channelId" = ${channelId} AND ${CANDIDATE} ${extra}
    ORDER BY o."returnDeliveredAt" DESC
    LIMIT ${limit}`);
  return rows.map((r) => r.orderCode);
}

/** Mot dong bao cao cho mot don. */
function describe(row: TiktokReturnApplyPreview, before: { returnDeliveredAt: Date | null; cost: number } | undefined): string {
  const c = row.closure;
  const kind = !c ? "KHONG-HOI" : c.kind === "ARRIVED" ? `ARRIVED(${c.by})` : c.kind;
  const d = row.plan.data;
  const changes: string[] = [];
  if ("returnDeliveredAt" in d) changes.push(`moc ${vn(before?.returnDeliveredAt)} -> ${vn(d.returnDeliveredAt ?? null)}`);
  if (d.returnStatus) changes.push(`co -> ${d.returnStatus}`);
  if (d.returnSolution) changes.push(`giaiPhap -> ${d.returnSolution}`);
  const lostRecovery = "returnDeliveredAt" in d && d.returnDeliveredAt === null;
  return (
    `[DON] ${ascii(row.orderCode)} dong=${kind} ` +
    (changes.length ? changes.join("; ") : "khong doi") +
    (lostRecovery ? ` | giaVonThoiThuHoi=${Math.round(before?.cost ?? 0)}` : "")
  );
}

async function main() {
  if (process.argv.includes("--dem")) {
    await countByChannel();
    return;
  }
  const channelId = (process.argv[2] ?? "").trim();
  if (!channelId || channelId.startsWith("--")) {
    console.log("Cach dung:");
    console.log("  npx tsx scripts/tiktok-return-closure-recheck.ts --dem");
    console.log("  npx tsx scripts/tiktok-return-closure-recheck.ts <channelId> [--nhom khong-ma|tu-14-ngay|tat-ca] [--limit N] [--apply]");
    console.log("  npx tsx scripts/tiktok-return-closure-recheck.ts <channelId> --don <maDon1,maDon2,...> [--apply]");
    return;
  }
  const apply = process.argv.includes("--apply");
  const group = argOf("--nhom") ?? "khong-ma";
  if (!["khong-ma", "tu-14-ngay", "tat-ca"].includes(group)) {
    console.log(`--nhom khong hop le: ${ascii(group)}`);
    return;
  }
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(argOf("--limit") ?? DEFAULT_LIMIT)) || DEFAULT_LIMIT));

  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel || channel.channelName !== "TIKTOK") {
    console.log(`Khong thay gian TikTok id ${ascii(channelId)}`);
    return;
  }

  const explicit = (argOf("--don") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_LIMIT);
  const codes = explicit.length > 0 ? explicit : await candidateCodes(channelId, group, limit);
  console.log(
    `Gian ${channelId}: ${codes.length} don ${explicit.length > 0 ? "(theo --don)" : `(nhom ${group}, limit ${limit})`} — ${apply ? "CO GHI (--apply)" : "CHI XEM"}`
  );
  if (codes.length === 0) return;

  // So truoc khi xet: moc dang luu + gia von dang duoc tinh la thu hoi (dong co so luong tra,
  // khong co thi ca don).
  const stored = await prisma.order.findMany({
    where: { channelId, orderCode: { in: codes } },
    select: {
      orderCode: true,
      returnDeliveredAt: true,
      items: { select: { quantity: true, returnedQuantity: true, costPriceAtSale: true } },
    },
  });
  const before = new Map(
    stored.map((o) => {
      const hasLine = o.items.some((it) => it.returnedQuantity > 0);
      const cost = o.items.reduce(
        (s, it) => s + Number(it.costPriceAtSale) * (hasLine ? it.returnedQuantity : it.quantity),
        0
      );
      return [o.orderCode, { returnDeliveredAt: o.returnDeliveredAt, cost }] as const;
    })
  );

  const r = await recheckTiktokClosedReturns(channel, codes, { apply });

  const tally: Record<string, number> = {};
  let costLost = 0;
  let cleared = 0;
  let moved = 0;
  for (const row of r.rows) {
    const b = before.get(row.orderCode);
    console.log(describe(row, b));
    const kind = row.closure?.kind ?? "KHONG-HOI";
    tally[kind] = (tally[kind] ?? 0) + 1;
    if ("returnDeliveredAt" in row.plan.data) {
      if (row.plan.data.returnDeliveredAt === null) {
        cleared++;
        costLost += b?.cost ?? 0;
      } else moved++;
    }
  }
  console.log(
    `\nTONG: ${r.rows.length} don tim thay / ${codes.length} hoi; ` +
      Object.entries(tally)
        .map(([k, n]) => `${k}=${n}`)
        .join(" ") +
      `; goMoc=${cleared} suaMoc=${moved} giaVonThoiThuHoi=${Math.round(costLost)}`
  );
  console.log(
    `Lenh goi san: returns/search=${r.pages} records=${r.closureChecked}` +
      (r.closurePending > 0 ? `; ${r.closurePending} don chua hoi duoc (vuot tran / san loi) — chay lai` : "") +
      (r.truncated ? "; CO LO chua doc het yeu cau hoan — khong xet" : "")
  );
  if (!apply) console.log("CHI XEM — chua ghi gi. Them --apply de ghi (sau khi anh Trung duyet).");
}

main()
  .catch((e) => {
    console.error("LOI:", ascii(e instanceof Error ? e.message : e));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
