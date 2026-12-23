// ============================================================
// SHOPEE — MÃ CHIẾN DỊCH SÀN TỪ CHỐI, trên DATABASE THẬT (docs/ADS-NHIP-CANH-BAO.md mục 16, 23/12/2026).
//
// Bản logic thuần + client giả ở ads-shopee-perf-reject.test.ts. Tệp này chứng minh đường đi qua Postgres:
// cột AdsCampaign.perfRejectedAt được ghi đúng dòng, số của các chiến dịch còn lại vào bảng thật, lượt sau không
// gửi lại mã hỏng, và tới hạn hỏi lại mà sàn nhận thì dấu được gỡ. Tái hiện đúng ca production: lượt lịch sử
// 30 ngày của một gian có MỘT chiến dịch cũ bị sàn từ chối.
// DB dev + gian tự dựng; chỉ tầng gọi sàn và cấp quyền được MOCK.
// ============================================================
import "./load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";

const sent: string[][] = [];
let rejectByShopee = new Set<string>();

vi.mock("../shopee/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../shopee/client")>();
  return {
    ...mod,
    getAdsCampaignDailyPerformance: vi.fn(async (p: { campaignIds: Array<string | number> }) => {
      const ids = p.campaignIds.map(String);
      sent.push(ids);
      const bad = ids.filter((id) => rejectByShopee.has(id));
      if (bad.length > 0) {
        throw new Error(
          `Shopee get_product_campaign_daily_performance lỗi: error_param — Wrong parameters. campaign_id_list: has invalid product ads campaign ids- ${bad.join(",")};`
        );
      }
      return {
        response: {
          campaign_list: ids.map((id) => ({
            campaign_id: Number(id),
            metrics_list: [
              { date: "22-12-2026", expense: 20_000, broad_gmv: 300_000, broad_order: 2 },
              { date: "23-12-2026", expense: 10_000, broad_gmv: 100_000, broad_order: 1 },
            ],
          })),
        },
      };
    }),
  };
});
vi.mock("../hubsell-ads", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../hubsell-ads")>();
  return { ...mod, resolveShopeeAdsAccess: vi.fn().mockResolvedValue({ accessToken: "t", shopId: "1", cfg: {} }) };
});

import { syncShopeeAdsPerfWindow } from "../shopee/ads-campaigns";
import { ADS_CADENCE } from "../../config/ads-cadence";

describe("syncShopeeAdsPerfWindow — một mã sàn từ chối không làm mất số 30 ngày của gian", () => {
  let fx: StockFixture;
  const base = Date.now();
  const OLD = `${base}9`; // chiến dịch tự động đời cũ, sàn không nhận
  const A = `${base}1`;
  const B = `${base}2`;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });
  const row = (campaignId: string) =>
    prisma.adsCampaign.findUniqueOrThrow({
      where: { channelId_campaignId: { channelId: fx.channelId, campaignId } },
      include: { dailyPerf: { orderBy: { date: "asc" } } },
    });

  beforeAll(async () => {
    fx = await createStockFixture("adsreject");
    await prisma.adsCampaign.createMany({
      data: [
        { channelId: fx.channelId, campaignId: A, name: "Đang chạy A", status: "ongoing", adType: "manual" },
        { channelId: fx.channelId, campaignId: OLD, name: "Tự động đời cũ", status: "paused", adType: "auto" },
        { channelId: fx.channelId, campaignId: B, name: "Đã kết thúc B", status: "ended", adType: "manual" },
      ],
    });
  });
  beforeEach(() => {
    sent.length = 0;
    rejectByShopee = new Set([OLD]);
  });
  afterAll(async () => {
    await fx?.cleanup();
  });

  it("lượt đầu: mã hỏng được ghi dấu (trạng thái giữ nguyên), hai chiến dịch còn lại có đủ số", async () => {
    const r = await syncShopeeAdsPerfWindow(await channel(), 30);
    expect(sent).toHaveLength(2); // 1 lệnh bị từ chối + 1 lệnh gọi lại không có mã hỏng
    expect(sent[1]).not.toContain(OLD);
    expect(r).toEqual({ campaigns: 3, perfDaysUpserted: 4, perfFailedBatches: 0 });

    const old = await row(OLD);
    expect(old.perfRejectedAt).toBeInstanceOf(Date);
    expect(old.status).toBe("paused");
    expect(old.dailyPerf).toHaveLength(0);
    for (const id of [A, B]) {
      const c = await row(id);
      expect(c.perfRejectedAt).toBeNull();
      expect(c.dailyPerf.map((p) => Number(p.expense))).toEqual([20_000, 10_000]);
    }
  });

  it("lượt sau: mã có dấu không được gửi lại — đúng 1 lệnh, không lệnh hỏng", async () => {
    const r = await syncShopeeAdsPerfWindow(await channel(), 30);
    expect(sent).toHaveLength(1);
    expect(sent[0].sort()).toEqual([A, B].sort());
    expect(r.perfFailedBatches).toBe(0);
  });

  it("tới hạn hỏi lại mà sàn vẫn từ chối: gửi lại MỘT lần rồi ghi dấu mới", async () => {
    const stale = new Date(Date.now() - (ADS_CADENCE.PERF_REJECT_RECHECK_DAYS + 1) * 86_400_000);
    await prisma.adsCampaign.updateMany({ where: { channelId: fx.channelId, campaignId: OLD }, data: { perfRejectedAt: stale } });
    await syncShopeeAdsPerfWindow(await channel(), 30);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain(OLD);
    expect((await row(OLD)).perfRejectedAt!.getTime()).toBeGreaterThan(stale.getTime());
  });

  it("tới hạn hỏi lại mà sàn nhận lại: dấu được gỡ, chiến dịch có số", async () => {
    const stale = new Date(Date.now() - (ADS_CADENCE.PERF_REJECT_RECHECK_DAYS + 1) * 86_400_000);
    await prisma.adsCampaign.updateMany({ where: { channelId: fx.channelId, campaignId: OLD }, data: { perfRejectedAt: stale } });
    rejectByShopee = new Set();
    const r = await syncShopeeAdsPerfWindow(await channel(), 30);
    expect(sent).toHaveLength(1);
    expect(r.perfDaysUpserted).toBe(6);
    const old = await row(OLD);
    expect(old.perfRejectedAt).toBeNull();
    expect(old.dailyPerf).toHaveLength(2);
  });
});
