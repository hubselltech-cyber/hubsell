// Điền bù SKU người bán cho đơn chưa giao của MỘT gian (17/12/2026) — dùng khi danh mục đã có SKU từ trước
// bản sửa, nên lượt kéo không còn thấy "vừa đổi mã" (src/services/order-line-sku-refill.ts).
//   npx tsx scripts/order-line-sku-refill.ts <channelId>            chỉ đếm
//   npx tsx scripts/order-line-sku-refill.ts <channelId> --apply    ghi thật
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { refillOpenOrderLineSkus } from "../src/services/order-line-sku-refill";

async function main() {
  const channelId = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!channelId || channelId.startsWith("--")) throw new Error("Thieu channelId");
  const rows = await prisma.channelProduct.findMany({
    where: { channelId, status: "ACTIVE", externalId: { not: null } },
    select: { externalId: true, channelSku: true },
  });
  const keys = new Map(rows.map((r) => [r.externalId!, r.channelSku]));
  const n = await refillOpenOrderLineSkus(channelId, keys, { dryRun: !apply });
  console.log(`${apply ? "DA GHI" : "CHI DEM"}: ${keys.size} phan loai dang ban, ${n} dong don chua giao`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
