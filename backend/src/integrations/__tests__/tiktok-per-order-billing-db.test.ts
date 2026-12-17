// Đường đồng bộ quảng cáo TikTok với chiến dịch thu phí theo đơn (docs/ADS-TIKTOK-GMV-MAX.md mục 17): nhận diện → cờ →
// AdSpend.inOrderAmount, gồm cả ngày cũ hơn cửa sổ đồng bộ. DB dev, TikTok giả ở tầng client — không gọi sàn.
import "./load-env";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChannelName } from "@prisma/client";

const api = vi.hoisted(() => ({ rows: [] as Record<string, string>[] }));
vi.mock("../tiktok-ads/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tiktok-ads/client")>()),
  getGmvMaxReport: async (_t: string, q: { filtering?: { gmv_max_promotion_types?: string[] } }) => ({
    list:
      q.filtering?.gmv_max_promotion_types?.[0] === "PRODUCT"
        ? api.rows.map((m) => ({ dimensions: { campaign_id: m.campaign_id, stat_time_day: `${m.day} 00:00:00` }, metrics: m }))
        : [],
    page_info: { page: 1, total_page: 1 },
  }),
  getGmvMaxCampaigns: async () => [...new Set(api.rows.map((r) => r.campaign_id))].map((campaign_id) => ({ campaign_id, operation_status: "ENABLE" })),
}));

import { dateKeyToDbDate, vnDateKey } from "../../lib/ads-dates";
import { SHOP_GROUP } from "../../lib/ads-margin";
import { prisma } from "../../lib/prisma";
import { ensureLedgerFresh, ledgerCashFlowBreakdown, ledgerOverviewBreakdown, ledgerTiktokBreakevenByGroup } from "../../services/order-ledger";
import { syncTiktokAdsCampaigns } from "../tiktok-ads/sync";
import { createStockFixture, type StockFixture } from "./fixtures";

const row = (campaign_id: string, daysAgo: number, cost: number, orders: number, gmv: number, roi: number, budget: number) => ({
  campaign_id, day: vnDateKey(daysAgo), campaign_name: campaign_id, operation_status: "ENABLE", bid_type: "CUSTOM",
  roas_bid: String(roi), target_roi_budget: String(budget), cost: String(cost), orders: String(orders), gross_revenue: String(gmv),
});
const NO_LIMIT = 99_999_999_900;

describe("đồng bộ quảng cáo TikTok — chiến dịch thu phí theo đơn", () => {
  let fx: StockFixture;
  let nso = "";
  let thuong = "";
  const adSpend = async (daysAgo: number) => {
    const r = await prisma.adSpend.findUnique({
      where: { channelId_date: { channelId: fx.channelId, date: dateKeyToDbDate(vnDateKey(daysAgo)) } },
    });
    return r && { amount: Number(r.amount), inOrder: Number(r.inOrderAmount) };
  };
  const flagOf = async (campaignId: string) =>
    (await prisma.adsCampaign.findUniqueOrThrow({ where: { channelId_campaignId: { channelId: fx.channelId, campaignId } } })).perOrderBilling;

  beforeAll(async () => {
    fx = await createStockFixture("ttperorder");
    nso = `NSO-${fx.suffix}`;
    thuong = `TH-${fx.suffix}`;
    await prisma.channel.update({ where: { id: fx.channelId }, data: { channelName: ChannelName.TIKTOK } });
    const auth = await prisma.tiktokAdsAuth.create({ data: { userId: fx.userId, accessToken: "gia" } });
    await prisma.tiktokAdsStoreLink.create({ data: { channelId: fx.channelId, authId: auth.id, advertiserId: "1", storeId: "1" } });
    // Ngày cũ ngoài cửa sổ 7 ngày: DB đã có số của chiến dịch từ trước khi có bản này.
    const c = await prisma.adsCampaign.create({ data: { channelId: fx.channelId, campaignId: nso, adType: "gmv_max", roasTarget: 6, budget: NO_LIMIT } });
    await prisma.adsCampaignDailyPerf.create({
      data: { adsCampaignId: c.id, date: dateKeyToDbDate(vnDateKey(20)), expense: 50_000, broadOrder: 3, broadGmv: 300_000 },
    });
    await prisma.adSpend.create({ data: { channelId: fx.channelId, date: dateKeyToDbDate(vnDateKey(20)), amount: 50_000 } });
  });
  afterAll(async () => {
    await fx.cleanup();
    await prisma.$disconnect();
  });

  it("nhận ra chiến dịch, tách tiền từng ngày, sửa luôn ngày cũ; số sàn báo giữ nguyên", async () => {
    api.rows = [
      row(nso, 2, 100_000, 4, 600_000, 6, NO_LIMIT),
      row(nso, 1, 20_000, 1, 120_000, 6, NO_LIMIT),
      // Chiến dịch thường, ngân sách cũng không giới hạn, có ngày tiêu tiền mà 0 đơn.
      row(thuong, 2, 70_000, 0, 0, 15, NO_LIMIT),
      row(thuong, 1, 80_000, 3, 1_200_000, 15, NO_LIMIT),
    ];
    const r = await syncTiktokAdsCampaigns({ id: fx.channelId }, { daysBack: 7 });
    expect(r.linked).toBe(true);
    expect(await flagOf(nso)).toBe(true);
    expect(await flagOf(thuong)).toBe(false);
    expect(await adSpend(2)).toEqual({ amount: 170_000, inOrder: 100_000 });
    expect(await adSpend(1)).toEqual({ amount: 100_000, inOrder: 20_000 });
    expect(await adSpend(20)).toEqual({ amount: 50_000, inOrder: 50_000 });
  });

  it("chạy lại cùng số → không đổi gì", async () => {
    await syncTiktokAdsCampaigns({ id: fx.channelId }, { daysBack: 7 });
    expect(await adSpend(2)).toEqual({ amount: 170_000, inOrder: 100_000 });
    expect(await adSpend(20)).toEqual({ amount: 50_000, inOrder: 50_000 });
  });

  it("chiến dịch đã đánh dấu bị khách XÓA (sàn không trả nữa) → tiền cũ vẫn tách đúng", async () => {
    api.rows = api.rows.filter((r) => r.campaign_id === thuong);
    await syncTiktokAdsCampaigns({ id: fx.channelId }, { daysBack: 7 });
    expect(await adSpend(2)).toEqual({ amount: 170_000, inOrder: 100_000 });
  });

  it("xuất hiện bằng chứng ngược (tiêu tiền mà 0 đơn) → gỡ cờ, trả lại toàn bộ chi phí, cả ngày cũ", async () => {
    api.rows = [row(nso, 2, 100_000, 4, 600_000, 6, NO_LIMIT), row(nso, 1, 20_000, 1, 120_000, 6, NO_LIMIT), row(nso, 0, 9_000, 0, 0, 6, NO_LIMIT)];
    await syncTiktokAdsCampaigns({ id: fx.channelId }, { daysBack: 7 });
    expect(await flagOf(nso)).toBe(false);
    expect(await adSpend(2)).toEqual({ amount: 170_000, inOrder: 0 });
    expect(await adSpend(20)).toEqual({ amount: 50_000, inOrder: 0 });
  });

  it("voucher GMV Max không tính là tiền quảng cáo đã thu trong đơn, ở cả chi phí lẫn hòa vốn", async () => {
    const order = async (code: string, feeGmvMax: number, feeGmvMaxVoucher: number) =>
      prisma.order.create({
        data: {
          channelId: fx.channelId, orderCode: `${code}-${fx.suffix}`, customerName: "Khách test", itemCount: 1, totalAmount: 100_000,
          shippingStatus: "DELIVERED", isSettled: true,
          items: { create: { channelSku: "A", productName: "A", quantity: 1, price: 100_000, costPriceAtSale: 40_000 } },
          tiktokSettlement: { create: { estimated: false, feeGmvMax, feeGmvMaxVoucher } },
        },
      });
    const a = await order("V1", -23_000, -3_450); // phí theo đơn 19.550 + voucher 3.450
    await order("V2", -3_450, -3_450); // chỉ voucher
    const scope = { userId: fx.userId, id: fx.channelId };
    await ensureLedgerFresh(scope, undefined);
    expect((await ledgerCashFlowBreakdown(scope, undefined)).adsChargedByChannelId.get(fx.channelId)).toBeCloseTo(-19_550, 2);
    expect((await ledgerOverviewBreakdown(scope, undefined)).byChannelId.get(fx.channelId)?.adsCharged).toBeCloseTo(-19_550, 2);

    // Hòa vốn: chỉ 19.550 phí quảng cáo được cộng ngược vào lãi; 6.900 voucher của hai đơn vẫn là chi phí.
    const range = { gte: new Date(Date.now() - 5 * 86_400_000), lte: new Date(Date.now() + 60_000) };
    const shop = (await ledgerTiktokBreakevenByGroup(scope, range, { groups: [], keys: [] }, { paceNow: range.lte })).get(SHOP_GROUP)!;
    const profit = (await prisma.orderLedger.findMany({ where: { channelId: fx.channelId } })).reduce((t, o) => t + Number(o.profit), 0);
    expect(shop.settledOrders).toBe(2);
    expect(shop.adFee).toBeCloseTo(19_550, 2);
    expect(shop.profitBeforeAds).toBeCloseTo(profit + 19_550, 2);

    const row = await prisma.orderLedger.findFirstOrThrow({ where: { orderId: a.id } });
    expect(Number(row.feeGmvMaxVoucher)).toBe(-3_450);
    expect(Number(row.feeGmvMax)).toBe(-23_000);
  });
});
