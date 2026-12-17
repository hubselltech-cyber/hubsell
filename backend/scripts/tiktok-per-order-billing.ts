// ============================================================
// TIKTOK — CHIẾN DỊCH THU PHÍ THEO ĐƠN: XEM TRƯỚC / SỬA SỐ CŨ (17/12/2026, docs/ADS-TIKTOK-GMV-MAX.md mục 17)
//
// Lượt đồng bộ quảng cáo tự nhận diện rồi tự sửa số cũ của gian. Script này để (1) xem trước chi phí quảng cáo đổi bao
// nhiêu ở từng gian TRƯỚC khi lên bản mới, (2) sửa gian đã NGỪNG đồng bộ (mất kết nối) — gian đó không tự chữa được.
// Dùng đúng hàm đang chạy thật: detectPerOrderBilling + summarizeAdsSpend.
//
// Chạy (cd backend):
//   npx tsx scripts/tiktok-per-order-billing.ts [--days=30]   ← CHỈ XEM (cần migration 20261217230000)
//   npx tsx scripts/tiktok-per-order-billing.ts --apply       ← ghi cờ + AdSpend.inOrderAmount (cần migration 20261217220000)
// ============================================================
import "dotenv/config";
import { DEFAULT_ADS_VAT_SETTINGS } from "../src/config/ads-vat";
import { detectPerOrderBilling, TIKTOK_UNLIMITED_BUDGET_MIN } from "../src/integrations/tiktok-ads/per-order-billing";
import { rebuildInOrderAmount, refreshPerOrderBilling } from "../src/integrations/tiktok-ads/sync";
import { dateKeyToDbDate, vnDateKey } from "../src/lib/ads-dates";
import { LEDGER_FORMULA_VERSION } from "../src/lib/order-ledger";
import { prisma } from "../src/lib/prisma";
import { summarizeAdsSpend, type AdSpendRow } from "../src/services/ads-spend";

const apply = process.argv.includes("--apply");
const days = Math.min(90, Math.max(1, Number(process.argv.find((a) => a.startsWith("--days="))?.split("=")[1]) || 30));
const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
const key = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  const host = (process.env.DATABASE_URL ?? "").replace(/^.*@/, "").replace(/[/?].*$/, "");
  const from = dateKeyToDbDate(vnDateKey(days - 1));
  console.log(`DB ${host} · ${vnDateKey(days - 1)} → ${vnDateKey(0)} · ${apply ? "GHI" : "CHỈ XEM (thêm --apply để ghi)"}\n`);

  const campaigns = await prisma.adsCampaign.findMany({
    where: { budget: { gte: TIKTOK_UNLIMITED_BUDGET_MIN }, channel: { channelName: "TIKTOK" } },
    select: {
      id: true, channelId: true, name: true, budget: true, roasTarget: true, roasTargetPrev: true,
      channel: { select: { shopName: true, status: true } },
      dailyPerf: { where: { expense: { gt: 0 } }, select: { date: true, expense: true, broadOrder: true, broadGmv: true } },
    },
  });
  const perOrder = campaigns.filter(
    (c) =>
      detectPerOrderBilling({
        budget: Number(c.budget),
        roasTarget: c.roasTarget != null ? Number(c.roasTarget) : null,
        roasTargetPrev: c.roasTargetPrev != null ? Number(c.roasTargetPrev) : null,
        days: c.dailyPerf.map((d) => ({ expense: Number(d.expense), orders: d.broadOrder, gmv: Number(d.broadGmv) })),
      }) === true
  );
  const channelIds = [...new Set(perOrder.map((c) => c.channelId))];
  console.log(`${campaigns.length} chiến dịch ngân sách không giới hạn → ${perOrder.length} thu phí theo đơn, ${channelIds.length} gian.\n`);

  for (const channelId of channelIds) {
    const mine = perOrder.filter((c) => c.channelId === channelId);
    const inOrderOf = new Map<string, number>();
    for (const c of mine) for (const d of c.dailyPerf) inOrderOf.set(key(d.date), (inOrderOf.get(key(d.date)) ?? 0) + Number(d.expense));
    const spend = await prisma.adSpend.findMany({ where: { channelId, date: { gte: from } }, select: { date: true, amount: true } });
    const charged = await prisma.$queryRaw<{ v: unknown }[]>`
      SELECT COALESCE(sum("feeGmvMax" - "feeGmvMaxVoucher"), 0) AS v FROM "order_ledger"
      WHERE "channelId" = ${channelId} AND "createdDate" >= ${from}::date AND "countsAsRevenue"
        AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int AND "feeGmvMax" <> 0`;
    const { shopName, status } = mine[0].channel;
    const rowsOf = (split: boolean): AdSpendRow[] =>
      spend.map((s) => ({
        channelId, channelName: "TIKTOK", shopName, date: s.date, amount: Number(s.amount),
        inOrderAmount: split ? (inOrderOf.get(key(s.date)) ?? 0) : 0,
      }));
    const cost = (split: boolean) => {
      const r = summarizeAdsSpend({
        rows: rowsOf(split),
        chargedInOrderByChannel: new Map([[channelId, Number(charged[0]?.v ?? 0)]]),
        tiktokChannels: [],
        dateKey: key,
        adsVat: DEFAULT_ADS_VAT_SETTINGS,
      });
      return r.total + r.vat;
    };
    const before = cost(false);
    const after = cost(true);
    console.log(
      `${channelId.slice(-5)} ${shopName} (${status}) · ${mine.length} chiến dịch · trừ trong đơn ${vnd(-Number(charged[0]?.v ?? 0))}` +
        ` · cột Chi phí: ${vnd(before)} → ${vnd(after)} (${vnd(after - before)})`
    );
  }

  if (!apply) return;
  for (const channelId of channelIds) {
    const changed = await refreshPerOrderBilling(campaigns.filter((c) => c.channelId === channelId).map((c) => c.id));
    const n = changed ? await rebuildInOrderAmount(channelId) : 0;
    console.log(`GHI ${channelId.slice(-5)}: ${changed ? `${n} ngày` : "không đổi"}`);
  }
}

main()
  .catch((err) => {
    console.error("❌", (err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
