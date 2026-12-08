// ============================================================
// TEST TRỢ LÝ QUẢNG CÁO SHOPEE → TRUNG TÂM ĐIỀU HÀNH — logic thuần, KHÔNG DB.
//
// Ba lớp: (1) triggers có cấu trúc của rule engine (phân biệt Zero Order Drain
// với ROAS Risk mà không parse chuỗi), (2) gom campaign vào 3 kịch bản báo
// động đỏ, (3) ước giờ cạn ví + dựng thẻ cảnh báo (deep-link, severity).
// ============================================================

import { describe, expect, it } from "vitest";
import {
  evaluateShopeeCampaign,
  type AssistantCampaignInput,
  type AssistantWindowMetrics,
} from "../shopee/ads-assistant-rules";
import {
  buildHubsellAdsLinkAlert,
  hubsellAdsNeverLinkedGap,
  buildShopeeAdsAssistantAlerts,
  estimateAdsWalletHoursLeft,
  groupShopeeAdsScenarios,
  type ShopeeAdsCampaignSignal,
} from "../../services/ops-alerts";

const ZERO: AssistantWindowMetrics = { spend: 0, clicks: 0, broadOrder: 0, broadGmv: 0 };

function mkInput(
  partial: Partial<Record<"today" | "3d" | "7d" | "30d", Partial<AssistantWindowMetrics>>>,
  opts: { breakeven?: number | null; avgDaily?: number } = {}
): AssistantCampaignInput {
  const w = (k: "today" | "3d" | "7d" | "30d"): AssistantWindowMetrics => ({
    ...ZERO,
    ...(partial[k] ?? {}),
  });
  return {
    status: "ongoing",
    breakevenRoas: opts.breakeven === undefined ? 4 : opts.breakeven,
    avgDailySpend7d: opts.avgDaily ?? 0,
    windows: { today: w("today"), "3d": w("3d"), "7d": w("7d"), "30d": w("30d") },
  };
}

function signal(p: Partial<ShopeeAdsCampaignSignal>): ShopeeAdsCampaignSignal {
  return {
    campaignId: "111",
    name: "Áo thun",
    verdict: null,
    triggers: [],
    decisionActive: false,
    spendToday: 0,
    spend7d: 0,
    ...p,
  };
}

// ---------- (1) triggers có cấu trúc từ rule engine ----------

describe("AssistantAssessment.triggers", () => {
  it("tiêu lớn 0 đơn (chưa rõ hòa vốn) → pause_now kèm trigger zero_order", () => {
    // breakeven null để cô lập nhánh zero_order (GMV 0 mà biết hòa vốn thì
    // nhánh below_breakeven cũng nổ — ca "đủ cả hai" ở dưới).
    const out = evaluateShopeeCampaign(
      mkInput(
        { "7d": { spend: 300_000, clicks: 120, broadOrder: 0, broadGmv: 0 } },
        { breakeven: null }
      )
    );
    expect(out.verdict).toBe("pause_now");
    expect(out.triggers).toEqual(["zero_order"]);
  });

  it("ROAS dưới ngưỡng nguy hiểm (có đơn) → pause_now kèm trigger below_breakeven", () => {
    // hòa vốn 4, ROAS = 300k GMV / 300k spend = 1 < 4×0.95
    const out = evaluateShopeeCampaign(
      mkInput({ "7d": { spend: 300_000, clicks: 120, broadOrder: 5, broadGmv: 300_000 } })
    );
    expect(out.verdict).toBe("pause_now");
    expect(out.triggers).toEqual(["below_breakeven"]);
  });

  it("vừa 0 đơn vừa dưới hòa vốn → đủ cả hai trigger", () => {
    const out = evaluateShopeeCampaign(
      mkInput({ "7d": { spend: 300_000, clicks: 120, broadOrder: 0, broadGmv: 100_000 } })
    );
    expect(out.verdict).toBe("pause_now");
    expect(out.triggers).toEqual(["zero_order", "below_breakeven"]);
  });

  it("grace (công thần) kế thừa triggers của Q1", () => {
    // Q1 below_breakeven nhưng 40 đơn/7 ngày ≥ ngưỡng grace 30 → grace
    const out = evaluateShopeeCampaign(
      mkInput({ "7d": { spend: 400_000, clicks: 200, broadOrder: 40, broadGmv: 400_000 } })
    );
    expect(out.verdict).toBe("grace");
    expect(out.triggers).toEqual(["below_breakeven"]);
  });

  it("spike/healthy không mang triggers", () => {
    const spike = evaluateShopeeCampaign(
      mkInput(
        { today: { spend: 400_000, broadGmv: 0 } },
        { avgDaily: 100_000 }
      )
    );
    expect(spike.verdict).toBe("spike");
    expect(spike.triggers).toBeUndefined();

    const healthy = evaluateShopeeCampaign(
      mkInput({ "7d": { spend: 300_000, clicks: 120, broadOrder: 20, broadGmv: 2_000_000 } })
    );
    expect(healthy.verdict).toBe("healthy");
    expect(healthy.triggers).toBeUndefined();
  });
});

// ---------- (2) gom kịch bản ----------

describe("groupShopeeAdsScenarios", () => {
  it("chia đúng spike / zero-order / roas-risk, bỏ verdict khác", () => {
    const groups = groupShopeeAdsScenarios([
      signal({ campaignId: "1", verdict: "spike" }),
      signal({ campaignId: "2", verdict: "pause_now", triggers: ["zero_order"] }),
      signal({ campaignId: "3", verdict: "pause_now", triggers: ["below_breakeven"] }),
      signal({ campaignId: "4", verdict: "review" }),
      signal({ campaignId: "5", verdict: "grace", triggers: ["below_breakeven"] }),
      signal({ campaignId: "6", verdict: "healthy" }),
      signal({ campaignId: "7", verdict: "insufficient_data" }),
    ]);
    expect(groups.spendSpike.map((c) => c.campaignId)).toEqual(["1"]);
    expect(groups.zeroOrderDrain.map((c) => c.campaignId)).toEqual(["2"]);
    expect(groups.roasRisk.map((c) => c.campaignId)).toEqual(["3"]);
  });

  it("dính cả hai trigger → xếp zero-order-drain (một campaign một nhóm)", () => {
    const groups = groupShopeeAdsScenarios([
      signal({
        verdict: "pause_now",
        triggers: ["zero_order", "below_breakeven"],
      }),
    ]);
    expect(groups.zeroOrderDrain).toHaveLength(1);
    expect(groups.roasRisk).toHaveLength(0);
  });

  it("chủ shop đã quyết (decisionActive) → loại khỏi mọi nhóm", () => {
    const groups = groupShopeeAdsScenarios([
      signal({ verdict: "spike", decisionActive: true }),
      signal({ verdict: "pause_now", triggers: ["zero_order"], decisionActive: true }),
    ]);
    expect(groups.spendSpike).toHaveLength(0);
    expect(groups.zeroOrderDrain).toHaveLength(0);
  });
});

// ---------- (3) ước giờ cạn ví ----------

describe("estimateAdsWalletHoursLeft", () => {
  it("không có nhịp đốt nào → null (shop không chạy ads thì không báo)", () => {
    expect(
      estimateAdsWalletHoursLeft({
        balance: 500_000,
        spendToday: 0,
        hoursElapsedToday: 10,
        avgDailySpend7d: 0,
      })
    ).toBeNull();
  });

  it("nhịp hôm nay thắng khi đang vọt chi: 100k/2h đốt 50k/h → 200k còn 4h", () => {
    expect(
      estimateAdsWalletHoursLeft({
        balance: 200_000,
        spendToday: 100_000,
        hoursElapsedToday: 2,
        avgDailySpend7d: 240_000, // 10k/h — thua nhịp hôm nay
      })
    ).toBeCloseTo(4);
  });

  it("sáng sớm chưa tiêu gì → nhịp 7 ngày giữ mẫu (240k/ngày = 10k/h)", () => {
    expect(
      estimateAdsWalletHoursLeft({
        balance: 100_000,
        spendToday: 0,
        hoursElapsedToday: 0.5, // kẹp thành 1h — không chia 0
        avgDailySpend7d: 240_000,
      })
    ).toBeCloseTo(10);
  });
});

// ---------- (4) dựng thẻ cảnh báo ----------

const SHOP = { channelId: "ch-1", shopName: "DarkMan Store" };
const NO_GROUPS = { spendSpike: [], zeroOrderDrain: [], roasRisk: [] };

describe("buildShopeeAdsAssistantAlerts", () => {
  it("không kịch bản nào + ví khỏe → không thẻ nào", () => {
    expect(
      buildShopeeAdsAssistantAlerts(SHOP, NO_GROUPS, {
        balance: 5_000_000,
        hoursLeft: 100,
      })
    ).toEqual([]);
  });

  it("1 campaign lẻ → deep-link kèm campaign_id; badge nguồn Shopee", () => {
    const [alert] = buildShopeeAdsAssistantAlerts(
      SHOP,
      {
        ...NO_GROUPS,
        zeroOrderDrain: [
          signal({ campaignId: "987", verdict: "pause_now", triggers: ["zero_order"], spend7d: 200_000 }),
        ],
      },
      null
    );
    expect(alert.type).toBe("ads-zero-order-drain");
    expect(alert.severity).toBe("high");
    expect(alert.payload.href).toBe("/ads/shopee?channelId=ch-1&campaign_id=987");
    expect(alert.payload.label).toBe("Xử lý chiến dịch");
    expect(alert.payload.source).toBe("Shopee");
  });

  it("nhiều campaign → deep-link needs_action=1, tiêu đề nêu số lượng", () => {
    const [alert] = buildShopeeAdsAssistantAlerts(
      SHOP,
      {
        ...NO_GROUPS,
        spendSpike: [
          signal({ campaignId: "1", verdict: "spike", spendToday: 300_000 }),
          signal({ campaignId: "2", verdict: "spike", spendToday: 200_000 }),
        ],
      },
      null
    );
    expect(alert.type).toBe("ads-spend-spike");
    expect(alert.payload.href).toBe("/ads/shopee?channelId=ch-1&needs_action=1");
    expect(alert.title).toContain("2 chiến dịch");
    expect(alert.summary).toContain("500.000");
  });

  it("roas-risk: severity theo tổng chi 7 ngày (≥500k → high, dưới → medium)", () => {
    const mk = (spend7d: number) =>
      buildShopeeAdsAssistantAlerts(
        SHOP,
        {
          ...NO_GROUPS,
          roasRisk: [
            signal({ verdict: "pause_now", triggers: ["below_breakeven"], spend7d }),
          ],
        },
        null
      )[0];
    expect(mk(600_000).severity).toBe("high");
    expect(mk(200_000).severity).toBe("medium");
  });

  it("ví dưới 24h → thẻ ads-low-balance; đủ tiền hoặc không ước được → im lặng", () => {
    const low = buildShopeeAdsAssistantAlerts(SHOP, NO_GROUPS, {
      balance: 120_000,
      hoursLeft: 6,
    });
    expect(low).toHaveLength(1);
    expect(low[0].type).toBe("ads-low-balance");
    expect(low[0].summary).toContain("6 giờ");
    expect(low[0].payload.href).toBe("/ads/shopee?channelId=ch-1");

    expect(
      buildShopeeAdsAssistantAlerts(SHOP, NO_GROUPS, { balance: 9_000_000, hoursLeft: 80 })
    ).toEqual([]);
    expect(
      buildShopeeAdsAssistantAlerts(SHOP, NO_GROUPS, { balance: 0, hoursLeft: null })
    ).toEqual([]);
  });

  it("mỗi kịch bản một thẻ — 3 nhóm cùng nổ vẫn chỉ 3 thẻ + ví = 4", () => {
    const alerts = buildShopeeAdsAssistantAlerts(
      SHOP,
      {
        spendSpike: [signal({ campaignId: "1", verdict: "spike" })],
        zeroOrderDrain: [
          signal({ campaignId: "2", verdict: "pause_now", triggers: ["zero_order"] }),
        ],
        roasRisk: [
          signal({ campaignId: "3", verdict: "pause_now", triggers: ["below_breakeven"] }),
        ],
      },
      { balance: 50_000, hoursLeft: 2 }
    );
    expect(alerts.map((a) => a.type)).toEqual([
      "ads-spend-spike",
      "ads-zero-order-drain",
      "ads-roas-risk",
      "ads-low-balance",
    ]);
  });
});

// ---------- 14/09/2026: máy làm gì cũng phải nói — thẻ từ cờ Hubsell + sổ hành động ----------
import { buildAdsActionLogAlert, buildAdsAutoPausedAlert } from "../../services/ops-alerts";

const CAMP = {
  campaignRowId: "row1",
  campaignId: "112233",
  campaignName: "Túi Đeo Chéo Nam ANO",
  channelId: "ch1",
  shopName: "ANO Official Store",
  platform: { label: "Shopee", path: "/ads/shopee" },
};

describe("buildAdsAutoPausedAlert — thẻ 'Trợ lý đã tạm dừng' sống chừng nào cờ còn", () => {
  it("nút Bật lại (kind ads-resume) + deep-link campaign + lối thoát cho seller", () => {
    const a = buildAdsAutoPausedAlert(
      CAMP,
      new Date("2026-09-14T00:05:54Z"),
      "today",
      ["Cửa sổ hôm nay: ROAS 4,96x dưới ngưỡng nguy hiểm 6,3x."],
      1.1
    );
    expect(a.type).toBe("ads-auto-paused");
    expect(a.dedupeKey).toBe("row1");
    expect(a.severity).toBe("high");
    expect(a.title).toContain("Trợ lý đã tạm dừng");
    expect(a.summary).toContain("07:05");
    expect(a.summary).toContain("Bỏ qua cảnh báo");
    expect(a.payload.kind).toBe("ads-resume");
    expect(a.payload.campaignRowId).toBe("row1");
    expect(a.payload.platform).toBe("shopee");
    expect(a.payload.href).toContain("campaign_id=112233");
  });
});

describe("buildAdsActionLogAlert — diễn tập / sàn từ chối / máy bật lại", () => {
  const base = { reasons: "Lý do A\nLý do B", error: null, createdAt: new Date() };
  it("dry_run PLANNED → không còn thẻ riêng từng chiến dịch (đã gom theo gian, 01/10)", () => {
    expect(buildAdsActionLogAlert(CAMP, { ...base, action: "pause", mode: "dry_run", status: "PLANNED" })).toBeNull();
  });
  it("live FAILED → thẻ sàn từ chối kèm lỗi nguyên văn", () => {
    const a = buildAdsActionLogAlert(CAMP, { ...base, action: "pause", mode: "live", status: "FAILED", error: "ads.edit.invalid_action" });
    expect(a?.type).toBe("ads-auto-failed");
    expect(a?.summary).toContain("ads.edit.invalid_action");
    expect(a?.title).toContain("không tạm dừng được");
  });
  it("thẻ sàn từ chối hiện câu tiếng Việt, vẫn kèm mã sàn để tra (08/12)", () => {
    const a = buildAdsActionLogAlert(CAMP, {
      ...base,
      action: "pause",
      mode: "live",
      status: "FAILED",
      error: "error_server: Something wrong. Please try later.",
    });
    expect(a?.summary).toContain("Lỗi sàn: Shopee chưa nhận lệnh");
    expect(a?.summary).toContain("(mã sàn: error_server)");
    expect(a?.summary).not.toContain("Something wrong");
  });
  it("thẻ sàn từ chối nói đúng loại lệnh (hạ / trả ngân sách không còn bị gọi là 'tạm dừng')", () => {
    const failed = (action: string) =>
      buildAdsActionLogAlert(CAMP, { ...base, action, mode: "live", status: "FAILED", error: "ads.campaign.error_daily_budget_range" });
    expect(failed("restore_budget")?.title).toContain("không trả ngân sách gốc được");
    expect(failed("cut_budget")?.title).toContain("không hạ ngân sách được");
    expect(failed("resume")?.title).toContain("không bật lại được");
  });
  it("live resume SUCCESS → thẻ đã bật lại (low)", () => {
    const a = buildAdsActionLogAlert(CAMP, { ...base, action: "resume", mode: "live", status: "SUCCESS" });
    expect(a?.type).toBe("ads-auto-resumed");
    expect(a?.severity).toBe("low");
  });
  it("seller bấm Bật lại trong Hubsell (manual) hay pause SUCCESS live → không thêm thẻ (đã có thẻ cờ)", () => {
    expect(buildAdsActionLogAlert(CAMP, { ...base, action: "resume", mode: "manual", status: "SUCCESS" })).toBeNull();
    expect(buildAdsActionLogAlert(CAMP, { ...base, action: "pause", mode: "live", status: "SUCCESS" })).toBeNull();
  });
});

// ---------- 01/10/2026: bỏ trần lệnh → thẻ diễn tập GOM theo gian; lệnh quá nhịp chờ thử lại ----------
import { buildAdsDeferredAlert, buildAdsPlannedGroupAlert } from "../../services/ops-alerts";

describe("buildAdsPlannedGroupAlert — một thẻ diễn tập mỗi gian mỗi ngày", () => {
  const SHOP = { channelId: "ch1", shopName: "ANO Official Store", platform: { label: "Shopee", path: "/ads/shopee" } };
  const row = (n: number, action = "pause") => ({
    campaignRowId: `row${n}`,
    campaignId: `90${n}`,
    campaignName: `Chiến dịch ${n}`,
    action,
    reasons: "Lý do A\nLý do B",
    createdAt: new Date("2026-10-01T03:00:00Z"),
  });

  it("một chiến dịch → giữ câu chữ + căn cứ + deep-link thẳng chiến dịch", () => {
    const a = buildAdsPlannedGroupAlert(SHOP, [row(1)], "2026-10-01");
    expect(a?.type).toBe("ads-auto-planned");
    expect(a?.dedupeKey).toBe("ch1|2026-10-01");
    expect(a?.title).toContain('ĐỊNH tạm dừng chiến dịch "Chiến dịch 1"');
    expect(a?.summary).toContain("Lý do A Lý do B");
    expect(a?.payload.href).toContain("campaign_id=901");
  });

  it("40 chiến dịch → MỘT thẻ: đếm theo loại lệnh, 3 tên đầu + số còn lại, mở bộ lọc cần xử lý", () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => row(i + 1)),
      ...Array.from({ length: 10 }, (_, i) => row(i + 31, "cut_budget")),
    ];
    const a = buildAdsPlannedGroupAlert(SHOP, rows, "2026-10-01");
    expect(a?.title).toBe('Diễn tập: Trợ lý ĐỊNH xử lý 40 chiến dịch — gian "ANO Official Store"');
    expect(a?.summary).toContain("tạm dừng 30 chiến dịch, hạ ngân sách 10 chiến dịch");
    expect(a?.summary).toContain("+37");
    expect(a?.payload.href).toBe("/ads/shopee?channelId=ch1&needs_action=1");
    expect(a?.severity).toBe("medium");
  });

  it("hôm sau là thẻ khác (khóa kèm ngày); không có dòng nào → không có thẻ", () => {
    expect(buildAdsPlannedGroupAlert(SHOP, [row(1)], "2026-10-02")?.dedupeKey).toBe("ch1|2026-10-02");
    expect(buildAdsPlannedGroupAlert(SHOP, [], "2026-10-01")).toBeNull();
  });

  it("lệnh thật bị sàn báo quá nhịp → một thẻ mức cao mỗi gian, nói rõ sẽ tự thử lại", () => {
    const a = buildAdsDeferredAlert(SHOP, [row(1)]);
    expect(a?.type).toBe("ads-auto-deferred");
    expect(a?.dedupeKey).toBe("ch1");
    expect(a?.severity).toBe("high");
    expect(a?.title).toContain("1 lệnh của Trợ lý chưa gửi được");
    expect(a?.summary).toContain("tự thử lại");
    expect(buildAdsDeferredAlert(SHOP, [])).toBeNull();
  });
});

// ---------- (6) Hubsell Ads: gian chưa nối / hết hạn ủy quyền app quảng cáo (17/09) ----------

describe("buildHubsellAdsLinkAlert", () => {
  const SHOP = { channelId: "ch-1", shopName: "ANO Official Store" };

  it("chưa nối → thẻ ads-app-not-linked high, deep-link đúng gian, nêu mốc số đang đứng", () => {
    const a = buildHubsellAdsLinkAlert(SHOP, "not_linked", new Date("2026-09-17T03:05:00Z"));
    expect(a.type).toBe("ads-app-not-linked");
    expect(a.severity).toBe("high");
    expect(a.tag).toBe("ads");
    expect(a.dedupeKey).toBe("ch-1");
    expect(a.payload).toMatchObject({
      kind: "navigate",
      href: "/ads/shopee?channelId=ch-1",
      source: "Shopee",
    });
    expect(a.title).toContain("ANO Official Store");
    expect(a.summary).toContain("đang đứng ở 10:05"); // 03:05Z = 10:05 giờ VN
    expect(a.summary).toContain("không ảnh hưởng");
  });

  it("hết hạn → thẻ ads-app-expired, nút Kết nối lại; chưa có mốc số thì không nhắc mốc", () => {
    const a = buildHubsellAdsLinkAlert(SHOP, "expired", null);
    expect(a.type).toBe("ads-app-expired");
    expect(a.severity).toBe("high");
    expect(a.payload.label).toBe("Kết nối lại Hubsell Ads");
    expect(a.summary).not.toContain("đang đứng");
    expect(a.summary).toContain("KHÔNG tạm dừng được");
  });

  it("gian MỚI nối chưa ủy quyền → cùng type not-linked (một thẻ/gian), mức medium, nói rõ báo cáo thiếu tiền ads", () => {
    const a = buildHubsellAdsLinkAlert(SHOP, "new_shop", null);
    expect(a.type).toBe("ads-app-not-linked");
    expect(a.severity).toBe("medium");
    expect(a.dedupeKey).toBe("ch-1");
    expect(a.title).toContain("mới nối");
    expect(a.summary).toContain("Báo cáo dòng tiền");
    expect(a.summary).toContain("tự ẩn sau 7 ngày");
    expect(a.payload).toMatchObject({ href: "/ads/shopee?channelId=ch-1", label: "Kết nối Hubsell Ads" });
  });
});

// ---------- (7) Gian chưa từng nối: chạy ads → not_linked; mới nối → new_shop; cũ không ads → im (30/10) ----------

describe("hubsellAdsNeverLinkedGap", () => {
  const newSince = new Date("2026-10-23T00:00:00Z");
  const yes = async () => true;
  const no = async () => false;

  it("có AdSpend/campaign trong DB → not_linked bất kể ngày nối", async () => {
    expect(await hubsellAdsNeverLinkedGap({ id: "c", createdAt: new Date("2026-08-01") }, newSince, yes)).toBe("not_linked");
  });

  it("không có số ads nhưng nối app chính trong cửa sổ → new_shop (ca khách phamgiathang nối 27/10)", async () => {
    expect(await hubsellAdsNeverLinkedGap({ id: "c", createdAt: new Date("2026-10-27T15:55:11Z") }, newSince, no)).toBe("new_shop");
  });

  it("gian cũ, không số ads → null, không làm phiền", async () => {
    expect(await hubsellAdsNeverLinkedGap({ id: "c", createdAt: new Date("2026-08-01") }, newSince, no)).toBeNull();
  });
});
