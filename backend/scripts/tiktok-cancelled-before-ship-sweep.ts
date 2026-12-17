// Chạy bù MỘT LẦN (17/12/2026): đơn TikTok hủy trước khi gửi còn giữ cước / phí ước tính → 0.
// Luật và số đo: src/integrations/tiktok/cancelled-before-ship.ts. Không gọi sàn, chạy lại vô hại.
//   npx tsx scripts/tiktok-cancelled-before-ship-sweep.ts                        chỉ đếm
//   npx tsx scripts/tiktok-cancelled-before-ship-sweep.ts --apply                ghi thật
//   npx tsx scripts/tiktok-cancelled-before-ship-sweep.ts --channel=<id> [...]   một gian
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { sweepCancelledBeforeShipEstimates } from "../src/integrations/tiktok/cancelled-before-ship";

async function main() {
  const apply = process.argv.includes("--apply");
  const channelId = process.argv.find((a) => a.startsWith("--channel="))?.slice("--channel=".length) || undefined;
  const r = await sweepCancelledBeforeShipEstimates(prisma, { apply, channelId });
  console.log(
    `${apply ? "DA GHI" : "CHI DEM"}: ${r.found} don / ${r.channels} gian, cuoc sai ${r.shippingDiff}, lo ao ${r.negativePayout}, da sua ${r.fixed}`
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
