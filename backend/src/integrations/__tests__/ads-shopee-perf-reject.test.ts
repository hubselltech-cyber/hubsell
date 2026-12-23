// ============================================================
// SHOPEE — MỘT MÃ CHIẾN DỊCH HỎNG KHÔNG ĐƯỢC LÀM MẤT SỐ CỦA CẢ LÔ (docs/ADS-NHIP-CANH-BAO.md mục 16, 23/12/2026).
//
// Sàn từ chối CẢ LÔ ≤ 100 mã khi lẫn một mã nó không nhận. Trước 23/12 lỗi ấy ném thẳng lên: số của mọi chiến dịch
// cùng lô mất, các lô sau không chạy, bước chi phí + ví của xung cũng không chạy, lặp lại ở mọi lượt.
// Test với client sàn GIẢ + prisma GIẢ (không DB, không gọi sàn) — khóa các bất biến:
//   · sàn nêu mã nào thì chỉ mã ấy bị loại + ghi dấu, phần còn lại của lô vẫn có số;
//   · số lệnh gọi lại có TRẦN; một lô hỏng không chặn lô khác;
//   · mã đã có dấu không được gửi lại (không tốn lệnh hỏng mỗi lượt) cho tới hạn hỏi lại;
//   · lỗi quá nhịp / quyền vẫn dừng ngay — không đốt thêm lệnh;
//   · xung: bước 3 hỏng vì tham số không chặn bước 4 (chi phí cấp gian) + bước 5 (ví).
// ============================================================

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel } from "@prisma/client";

const sent: string[][] = [];
/** Mỗi lệnh gọi lấy một phản hồi ở đầu hàng; hết hàng → trả số cho mọi mã vừa gửi. */
let script: Array<(ids: string[]) => unknown> = [];
const perfOk = (ids: string[]) => ({
  response: { campaign_list: ids.map((id) => ({ campaign_id: Number(id), metrics_list: [{ date: "23-12-2026", expense: 1000 }] })) },
});
const invalid = (...ids: string[]) => () => {
  throw new Error(
    `Shopee get_product_campaign_daily_performance lỗi: error_param — Wrong parameters. campaign_id_list: has invalid product ads campaign ids- ${ids.join(",")};`
  );
};

vi.mock("../shopee/client", async (orig) => {
  const m = await orig<typeof import("../shopee/client")>();
  return {
    ...m,
    getAdsCampaignDailyPerformance: vi.fn(async (p: { campaignIds: Array<string | number> }) => {
      const ids = p.campaignIds.map(String);
      sent.push(ids);
      const next = script.shift();
      return next ? next(ids) : perfOk(ids);
    }),
    getAdsTotalBalance: vi.fn(async () => ({ response: { total_balance: 5000 } })),
  };
});
vi.mock("../ads-perf-batch", async (orig) => {
  const m = await orig<typeof import("../ads-perf-batch")>();
  return { ...m, upsertAdsPerfBatch: vi.fn(async (rows: readonly unknown[]) => rows.length) };
});
vi.mock("../hubsell-ads", async (orig) => {
  const m = await orig<typeof import("../hubsell-ads")>();
  return { ...m, resolveShopeeAdsAccess: vi.fn(async () => ({ accessToken: "t", shopId: "999", cfg: {} })) };
});
vi.mock("../shopee/ads-spend", async (orig) => {
  const m = await orig<typeof import("../shopee/ads-spend")>();
  return { ...m, syncShopeeAdsSpend: vi.fn(async () => ({ daysReturned: 1, daysUpserted: 1 })) };
});
vi.mock("../../lib/prisma", () => ({
  prisma: {
    adsCampaign: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 0 })),
      update: vi.fn(async () => ({})),
    },
    channel: { update: vi.fn(async () => ({})) },
  },
}));

import { prisma } from "../../lib/prisma";
import { upsertAdsPerfBatch } from "../ads-perf-batch";
import { getAdsTotalBalance } from "../shopee/client";
import { syncShopeeAdsSpend } from "../shopee/ads-spend";
import { ApiBudgetError } from "../../services/api-budget";
import { ADS_CADENCE } from "../../config/ads-cadence";
import {
  ADS_AD_TYPE_GROUP,
  isShopeeParamError,
  PERF_REJECT_MAX_RETRIES,
  perfRejectState,
  planPerfCampaigns,
  rejectedPerfCampaignIds,
  syncShopeeAdsPerfWindow,
  upsertShopeeCampaignPerf,
} from "../shopee/ads-campaigns";
import { pulseShopeeAds, SHOPEE_PULSE_STEP } from "../shopee/ads-pulse";

const access = { accessToken: "t", shopId: "999", cfg: {} } as never;
const win = { startKey: "2026-12-23", endKey: "2026-12-23" };
const DAY = 86_400_000;
const now = Date.parse("2026-12-23T10:00:00Z");
/** Map mã sàn → id dòng DB ("r<mã>"). */
const rowsOf = (ids: string[]) => new Map(ids.map((id) => [id, `r${id}`] as const));
const seq = (n: number, from = 1000) => Array.from({ length: n }, (_, i) => String(from + i));
const marks = () => vi.mocked(prisma.adsCampaign.updateMany).mock.calls.map((c) => c[0]);
const findMany = vi.mocked(prisma.adsCampaign.findMany) as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  sent.length = 0;
  script = [];
  vi.clearAllMocks();
  findMany.mockImplementation(async () => []);
});

describe("rejectedPerfCampaignIds — đọc mã sàn nêu trong câu lỗi", () => {
  const msg = (ids: string) =>
    `Shopee get_product_campaign_daily_performance lỗi: error_param — Wrong parameters. campaign_id_list: has invalid product ads campaign ids- ${ids};`;

  it("một mã (nguyên văn nhật ký production 23/12)", () => {
    expect(rejectedPerfCampaignIds(msg("33726429"), ["1", "33726429", "2"])).toEqual(["33726429"]);
  });
  it("nhiều mã cách nhau dấu phẩy (gian có 10 mã hỏng một lô)", () => {
    const ten = "201813532,206022400,205317254,199805991,199815041,199821434,199823231,201776701,201777570,201807685";
    expect(rejectedPerfCampaignIds(msg(ten), [...ten.split(","), "5"])).toEqual(ten.split(","));
  });
  it("chỉ nhận mã CÓ TRONG lô vừa gửi — con số lạ không làm loại nhầm", () => {
    expect(rejectedPerfCampaignIds(msg("777"), ["1", "2"])).toEqual([]);
    expect(rejectedPerfCampaignIds(msg("1, 777"), ["1", "2"])).toEqual(["1"]);
  });
  it("câu lỗi khác → không có mã nào", () => {
    expect(rejectedPerfCampaignIds("Shopee x lỗi: error_param — Wrong parameters. start_date", ["1"])).toEqual([]);
    expect(rejectedPerfCampaignIds("Shopee x lỗi: HTTP 429 — vượt trần gọi API", ["429"])).toEqual([]);
  });
  it("isShopeeParamError: chỉ lỗi tham số, không phải quyền / quá nhịp / mạng", () => {
    expect(isShopeeParamError(msg("1"))).toBe(true);
    expect(isShopeeParamError("Shopee x lỗi: error_auth — Invalid access_token")).toBe(false);
    expect(isShopeeParamError("Shopee x lỗi: HTTP 429 — vượt trần gọi API")).toBe(false);
    expect(isShopeeParamError("fetch failed")).toBe(false);
  });
});

describe("perfRejectState / planPerfCampaigns — mã có dấu bị bỏ khỏi lô tới hạn hỏi lại", () => {
  const recheckMs = ADS_CADENCE.PERF_REJECT_RECHECK_DAYS * DAY;

  it("không dấu = ok; dấu mới = skip; dấu quá hạn = recheck", () => {
    expect(perfRejectState(null, now)).toBe("ok");
    expect(perfRejectState(undefined, now)).toBe("ok");
    expect(perfRejectState(new Date(now - 60_000), now)).toBe("skip");
    expect(perfRejectState(new Date(now - recheckMs + 1), now)).toBe("skip");
    expect(perfRejectState(new Date(now - recheckMs), now)).toBe("recheck");
  });
  it("lọc: bỏ mã skip, giữ mã recheck và ghi vào recheckIds, mã không có trong bảng dấu = bình thường", () => {
    const plan = planPerfCampaigns(
      rowsOf(["1", "2", "3", "4"]),
      new Map<string, Date | null>([
        ["1", null],
        ["2", new Date(now - DAY)],
        ["3", new Date(now - recheckMs - DAY)],
      ]),
      now
    );
    expect([...plan.ids.keys()]).toEqual(["1", "3", "4"]);
    expect([...plan.recheckIds]).toEqual(["3"]);
    expect(plan.skipped).toBe(1);
  });
});

describe("upsertShopeeCampaignPerf — cô lập mã hỏng, lô hỏng", () => {
  it("một mã hỏng trong lô: gọi lại KHÔNG có mã ấy, các mã còn lại vẫn có số, mã hỏng được ghi dấu", async () => {
    script = [invalid("33726429")];
    const r = await upsertShopeeCampaignPerf(access, rowsOf(["1", "33726429", "2"]), win);
    expect(sent).toEqual([["1", "33726429", "2"], ["1", "2"]]);
    expect(r).toEqual({ upserted: 2, rejectedIds: ["33726429"], failedBatches: 0 });
    expect(marks()).toEqual([{ where: { id: { in: ["r33726429"] } }, data: { perfRejectedAt: expect.any(Date) } }]);
    const written = vi.mocked(upsertAdsPerfBatch).mock.calls[0][0] as ReadonlyArray<{ adsCampaignId: string }>;
    expect(written.map((w) => w.adsCampaignId)).toEqual(["r1", "r2"]);
  });

  it("mọi mã trong lô đều hỏng: không gọi lại lô rỗng, không tính là lô lỗi", async () => {
    script = [invalid("1", "2")];
    const r = await upsertShopeeCampaignPerf(access, rowsOf(["1", "2"]), win);
    expect(sent).toHaveLength(1);
    expect(r).toEqual({ upserted: 0, rejectedIds: ["1", "2"], failedBatches: 0 });
  });

  it("sàn từ chối liên tục (mỗi lần nêu một mã): dừng ở TRẦN lệnh, lô sau vẫn chạy", async () => {
    const ids = seq(150); // 2 lô: 100 + 50
    script = [invalid(ids[0]), invalid(ids[1]), invalid(ids[2]), invalid(ids[3])];
    const r = await upsertShopeeCampaignPerf(access, rowsOf(ids), win);
    // Lô 1: 1 lệnh đầu + PERF_REJECT_MAX_RETRIES lệnh gọi lại rồi dừng; lô 2: 1 lệnh (ăn phản hồi hỏng thứ 4 của kịch bản
    // nhưng mã nêu không thuộc lô 2 → coi là lỗi tham số không tách được mã).
    expect(sent.slice(0, 1 + PERF_REJECT_MAX_RETRIES).map((s) => s.length)).toEqual([100, 99, 98]);
    expect(sent).toHaveLength(1 + PERF_REJECT_MAX_RETRIES + 1);
    expect(r.rejectedIds).toEqual([ids[0], ids[1], ids[2]]);
    expect(r.failedBatches).toBe(2);
    expect(r.upserted).toBe(0);
  });

  it("lô đầu hỏng vì tham số mà sàn không nêu mã: KHÔNG ném, lô sau vẫn có số", async () => {
    const ids = seq(150);
    script = [
      () => {
        throw new Error("Shopee get_product_campaign_daily_performance lỗi: error_param — Wrong parameters. something new");
      },
    ];
    const r = await upsertShopeeCampaignPerf(access, rowsOf(ids), win);
    expect(sent.map((s) => s.length)).toEqual([100, 50]);
    expect(r).toEqual({ upserted: 50, rejectedIds: [], failedBatches: 1 });
    expect(marks()).toEqual([]);
  });

  it("quá nhịp / cổng hoãn: ném ngay, KHÔNG gọi lô sau", async () => {
    script = [
      () => {
        throw new ApiBudgetError("shopee:1", "gateway_defer", "quay lại sau", 60_000, "rate_limit");
      },
    ];
    await expect(upsertShopeeCampaignPerf(access, rowsOf(seq(150)), win)).rejects.toBeInstanceOf(ApiBudgetError);
    expect(sent).toHaveLength(1);
  });

  it("lỗi quyền (token hỏng): ném ngay, KHÔNG gọi lô sau — lô nào cũng sẽ dính", async () => {
    script = [
      () => {
        throw new Error("Shopee get_product_campaign_daily_performance lỗi: error_auth — Invalid access_token");
      },
    ];
    await expect(upsertShopeeCampaignPerf(access, rowsOf(seq(150)), win)).rejects.toThrow(/error_auth/);
    expect(sent).toHaveLength(1);
  });

  it("mã tới hạn hỏi lại mà sàn nhận: gỡ dấu; lô không có mã như vậy thì không chạm DB", async () => {
    const r = await upsertShopeeCampaignPerf(access, rowsOf(["1", "2"]), win, { recheckIds: new Set(["2"]) });
    expect(r.failedBatches).toBe(0);
    expect(marks()).toEqual([{ where: { id: { in: ["r2"] } }, data: { perfRejectedAt: null } }]);

    vi.mocked(prisma.adsCampaign.updateMany).mockClear();
    await upsertShopeeCampaignPerf(access, rowsOf(["1", "2"]), win);
    expect(marks()).toEqual([]);
  });

  it("mã tới hạn hỏi lại mà sàn VẪN từ chối: dấu mới, không gỡ", async () => {
    script = [invalid("2")];
    await upsertShopeeCampaignPerf(access, rowsOf(["1", "2"]), win, { recheckIds: new Set(["2"]) });
    expect(marks()).toEqual([{ where: { id: { in: ["r2"] } }, data: { perfRejectedAt: expect.any(Date) } }]);
  });

  it("chiến dịch Nhóm giữ luật cũ: sàn từ chối id → đóng dòng, lô thường không bị ảnh hưởng", async () => {
    script = [(ids) => perfOk(ids), invalid("202942166")];
    const r = await upsertShopeeCampaignPerf(access, rowsOf(["1", "202942166"]), win, { groupIds: new Set(["202942166"]) });
    expect(sent).toEqual([["1"], ["202942166"]]);
    expect(r).toEqual({ upserted: 1, rejectedIds: [], failedBatches: 0 });
    expect(vi.mocked(prisma.adsCampaign.update).mock.calls[0][0]).toEqual({ where: { id: "r202942166" }, data: { status: "closed" } });
  });
});

describe("syncShopeeAdsPerfWindow — lượt lịch sử không gửi lại mã sàn vừa từ chối", () => {
  it("mã có dấu còn hiệu lực bị bỏ khỏi lệnh → 1 lệnh, không lệnh hỏng nào", async () => {
    findMany.mockImplementation(async () => [
      { id: "r1", campaignId: "1", adType: "manual", perfRejectedAt: null },
      { id: "r33726429", campaignId: "33726429", adType: "auto", perfRejectedAt: new Date(Date.now() - DAY) },
      { id: "r9", campaignId: "9", adType: ADS_AD_TYPE_GROUP, perfRejectedAt: null },
    ]);
    const r = await syncShopeeAdsPerfWindow({ id: "ch1" } as Channel, 30);
    expect(sent).toEqual([["1"], ["9"]]);
    expect(r).toEqual({ campaigns: 3, perfDaysUpserted: 2, perfFailedBatches: 0 });
  });
});

describe("pulseShopeeAds — bước 3 hỏng không chặn bước 4 + 5", () => {
  const channel = { id: "ch1", shopName: "Gian thử", adsGmsStatus: "inactive" } as unknown as Channel;
  /** Chạy tiếp từ bước 3: dòng chiến dịch sống lấy từ DB, không gọi id_list / setting_info. */
  const liveRows = (rows: Array<{ campaignId: string; perfRejectedAt?: Date | null }>) =>
    findMany.mockImplementation(async (args: { where?: { adType?: string } }) =>
      args?.where?.adType ? [] : rows.map((r) => ({ id: `r${r.campaignId}`, campaignId: r.campaignId, perfRejectedAt: r.perfRejectedAt ?? null }))
    );
  const from3 = { resumeFrom: SHOPEE_PULSE_STEP.PERF_TODAY };

  it("sàn nêu mã hỏng ở bước 3: số các chiến dịch còn lại về, chi phí cấp gian + ví VẪN được kéo", async () => {
    liveRows([{ campaignId: "30836760" }, { campaignId: "1" }, { campaignId: "2" }]);
    script = [invalid("30836760")];
    const r = await pulseShopeeAds(channel, from3);
    expect(sent).toEqual([["30836760", "1", "2"], ["1", "2"]]);
    expect(r.perfTodayUpserted).toBe(2);
    expect(syncShopeeAdsSpend).toHaveBeenCalledTimes(1);
    expect(getAdsTotalBalance).toHaveBeenCalledTimes(1);
    expect(r.walletBalance).toBe(5000);
  });

  it("lượt sau: mã đã có dấu KHÔNG được gửi lại → đúng 1 lệnh hiệu suất", async () => {
    liveRows([{ campaignId: "30836760", perfRejectedAt: new Date(Date.now() - 3_600_000) }, { campaignId: "1" }]);
    await pulseShopeeAds(channel, from3);
    expect(sent).toEqual([["1"]]);
  });

  it("lỗi tham số không nêu mã ở bước 3: xung không ném, bước 4 + 5 vẫn chạy", async () => {
    liveRows([{ campaignId: "1" }]);
    script = [
      () => {
        throw new Error("Shopee get_product_campaign_daily_performance lỗi: error_param — Wrong parameters.");
      },
    ];
    const r = await pulseShopeeAds(channel, from3);
    expect(r.perfTodayUpserted).toBe(0);
    expect(syncShopeeAdsSpend).toHaveBeenCalledTimes(1);
    expect(getAdsTotalBalance).toHaveBeenCalledTimes(1);
  });

  it("cổng hoãn ở bước 3: ném kèm số bước, KHÔNG gọi bước 4 + 5 (luật cũ giữ nguyên)", async () => {
    liveRows([{ campaignId: "1" }]);
    script = [
      () => {
        throw new ApiBudgetError("shopee:1", "gateway_defer", "quay lại sau", 60_000, "throttled");
      },
    ];
    await expect(pulseShopeeAds(channel, from3)).rejects.toMatchObject({ pulseStep: SHOPEE_PULSE_STEP.PERF_TODAY });
    expect(syncShopeeAdsSpend).not.toHaveBeenCalled();
    expect(getAdsTotalBalance).not.toHaveBeenCalled();
  });

  it("hai cờ bỏ 'hôm nay' độc lập: lượt lịch sử chỉ lấy được chi phí cấp gian → xung vẫn kéo số từng chiến dịch", async () => {
    liveRows([{ campaignId: "1" }]);
    await pulseShopeeAds(channel, { ...from3, skipSpendToday: true });
    expect(sent).toEqual([["1"]]);
    expect(syncShopeeAdsSpend).not.toHaveBeenCalled();

    sent.length = 0;
    await pulseShopeeAds(channel, { ...from3, skipPerfToday: true });
    expect(sent).toEqual([]);
    expect(syncShopeeAdsSpend).toHaveBeenCalledTimes(1);
  });
});
