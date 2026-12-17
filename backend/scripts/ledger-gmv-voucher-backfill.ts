// ============================================================
// SỔ CÁI — BÙ order_ledger.feeGmvMaxVoucher CHO DÒNG GHI TRƯỚC 17/12/2026 (docs/ADS-TIKTOK-GMV-MAX.md mục 18)
//
// Nguồn = đúng cột computePnlRow đọc nên kết quả bằng worker tính lại. Chỉ đụng đơn CÓ voucher; cột mới không nằm trong
// chỉ mục nào; không đụng dirtyAt. Chưa chạy thì báo cáo của đơn cũ giữ số cũ, không hỏng gì.
// KHÔNG để trong migration: câu bù chạy hơn 10 giây làm dịch vụ deploy sau chờ khóa cố vấn của Prisma quá hạn (P1002).
//
// Chạy (cd backend), chạy lại bao nhiêu lần cũng được:
//   npx tsx scripts/ledger-gmv-voucher-backfill.ts            ← CHỈ ĐẾM
//   npx tsx scripts/ledger-gmv-voucher-backfill.ts --apply    ← ghi, 1.000 đơn một lô, nghỉ 300 ms giữa lô
// ============================================================
import "dotenv/config";
import { prisma } from "../src/lib/prisma";

const apply = process.argv.includes("--apply");
const BATCH = 1000;
const PAUSE_MS = 300;

async function main() {
  const host = (process.env.DATABASE_URL ?? "").replace(/^.*@/, "").replace(/[/?].*$/, "");
  const rows = await prisma.tiktokOrderSettlement.findMany({
    where: { feeGmvMaxVoucher: { not: 0 } },
    select: { orderId: true, feeGmvMaxVoucher: true },
    orderBy: { orderId: "asc" },
  });
  console.log(`DB ${host} - ${rows.length} don co voucher GMV Max - ${apply ? "GHI" : "CHI DEM (them --apply de ghi)"}`);
  let changed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const ids = part.map((r) => r.orderId);
    const values = part.map((r) => r.feeGmvMaxVoucher.toString());
    if (apply) {
      changed += await prisma.$executeRaw`
        UPDATE "order_ledger" l SET "feeGmvMaxVoucher" = v."amount"::numeric
        FROM unnest(${ids}::text[], ${values}::text[]) AS v("orderId", "amount")
        WHERE l."orderId" = v."orderId" AND l."feeGmvMaxVoucher" <> v."amount"::numeric`;
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    } else {
      const n = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM unnest(${ids}::text[], ${values}::text[]) AS v("orderId", "amount")
        JOIN "order_ledger" l ON l."orderId" = v."orderId" WHERE l."feeGmvMaxVoucher" <> v."amount"::numeric`;
      changed += n[0].n;
    }
  }
  console.log(`${apply ? "Da ghi" : "Can ghi"} ${changed} dong so.`);
}

main()
  .catch((err) => {
    console.error("LOI:", (err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
