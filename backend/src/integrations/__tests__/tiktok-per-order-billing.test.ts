import { describe, expect, it } from "vitest";
import type { TiktokBreakeven } from "../../lib/tiktok-breakeven";
import { campaignAdvice, type CampaignAdviceInput } from "../tiktok-ads/campaign-advice";
import {
  campaignEstProfit,
  detectPerOrderBilling,
  perOrderBreakevenTarget,
  tiktokDailyBudget,
  type PerOrderBillingInput,
} from "../tiktok-ads/per-order-billing";

const NO_LIMIT = 99_999_999_900;
const day = (gmv: number, expense: number, orders = 1) => ({ gmv, expense, orders });
const base: PerOrderBillingInput = {
  budget: NO_LIMIT,
  roasTarget: 6,
  roasTargetPrev: null,
  days: [day(113_920, 18_989, 2), day(207_881, 34_657, 5), day(54_957, 9_161)],
};

describe("detectPerOrderBilling — số thật prod 17/12/2026", () => {
  it("mọi ngày chi phí = doanh thu ÷ ROI mục tiêu, ngân sách không giới hạn → thu theo đơn", () => {
    expect(detectPerOrderBilling(base)).toBe(true);
  });

  it("có ngày tiêu tiền mà 0 đơn → chắc chắn chiến dịch thường, dù ngân sách cũng không giới hạn", () => {
    expect(detectPerOrderBilling({ ...base, days: [...base.days, day(0, 14_535, 0)] })).toBe(false);
  });

  it("ngân sách không giới hạn nhưng ROI trồi sụt quanh mục tiêu (gian mục tiêu 15) → chưa kết luận", () => {
    const days = [day(2_300_000, 200_000, 12), day(3_100_000, 210_000, 14), day(1_900_000, 190_000, 9)];
    expect(detectPerOrderBilling({ ...base, roasTarget: 15, days })).toBeNull();
  });

  it("ngân sách khách tự đặt → không phải, kể cả khi số tình cờ khớp", () => {
    expect(detectPerOrderBilling({ ...base, budget: 1_100_000_000 })).toBe(false);
    expect(detectPerOrderBilling({ ...base, budget: 0 })).toBe(false);
  });

  it("phân phối tối đa (không có ROI mục tiêu) → không phải", () => {
    expect(detectPerOrderBilling({ ...base, roasTarget: null })).toBe(false);
  });

  it("mới khớp một ngày → chưa đủ căn cứ; chưa tiêu đồng nào → chưa kết luận", () => {
    expect(detectPerOrderBilling({ ...base, days: base.days.slice(0, 1) })).toBeNull();
    expect(detectPerOrderBilling({ ...base, days: [] })).toBeNull();
  });

  it("khách vừa đổi ROI: ngày cũ khớp mục tiêu trước đó vẫn tính", () => {
    expect(detectPerOrderBilling({ ...base, roasTarget: 5, roasTargetPrev: 6 })).toBe(true);
  });

  it("đổi ROI nhiều lần nên phần lớn ngày cũ không khớp → null (nơi gọi giữ cờ đang có), không phải false", () => {
    const old = [day(300_000, 100_000), day(400_000, 100_000), day(350_000, 100_000), day(320_000, 100_000)];
    expect(detectPerOrderBilling({ ...base, days: [...old, ...base.days] })).toBeNull();
  });
});

it("tiktokDailyBudget: số không giới hạn của TikTok → 0, ngân sách thật giữ nguyên", () => {
  expect(tiktokDailyBudget(NO_LIMIT)).toBe(0);
  expect(tiktokDailyBudget(1_500_000)).toBe(1_500_000);
});

const be = (over: Partial<TiktokBreakeven> = {}): TiktokBreakeven => ({
  breakevenRoi: 5,
  margin: 0.2,
  negativeMargin: false,
  source: "campaign",
  orders: 80,
  cancelledOrders: 20,
  pendingOrders: 0,
  costCoveragePct: 100,
  unlinkedRevenue: 0,
  suspectGiftOrders: 0,
  ...over,
});

describe("hòa vốn của chiến dịch thu theo đơn", () => {
  it("kiểm bằng tay: 100 đơn đặt × 100.000, 20 đơn hủy, lãi trước quảng cáo 25.000 / đơn giao", () => {
    // Biên lãi = 80 × 25.000 ÷ 10.000.000 = 20 % (đơn hủy nằm trong mẫu số) → hòa vốn kiểu thường = 5.
    // Phí mỗi đơn giao ở ROI T = 100.000 × 1,15 ÷ T; huề vốn khi = 25.000 → T = 4,6.
    expect(perOrderBreakevenTarget(be())).toBeCloseTo(4.6, 9);
    // Không có đơn hủy: 5 × 1,15.
    expect(perOrderBreakevenTarget(be({ orders: 100, cancelledOrders: 0 }))).toBeCloseTo(5.75, 9);
  });

  it("lãi ước tính bằng 0 đúng tại mục tiêu hòa vốn; chiến dịch thường giữ phép cũ", () => {
    const gmv = 10_000_000;
    expect(campaignEstProfit(true, gmv, gmv / 4.6, be())).toBeCloseTo(0, 4);
    expect(campaignEstProfit(false, gmv, gmv / 5, be())).toBeCloseTo(0, 4);
    expect(campaignEstProfit(true, gmv, gmv / 5, null)).toBeNull();
  });
});

describe("campaignAdvice", () => {
  const input: CampaignAdviceInput = {
    status: "ongoing",
    roasTarget: 6,
    budget: NO_LIMIT,
    perOrderBilling: true,
    breakeven: be(),
    spend: 1_000_000,
    gmv: 6_000_000,
    orders: 40,
    fullDaysRunning: 10,
    avgDailySpend: 150_000,
  };

  it("đang lãi → không khuyên hạ ROI mục tiêu, không nhắc ngân sách 99,9 tỷ", () => {
    const a = campaignAdvice(input);
    expect(a.kind).toBe("healthy");
    expect(a.budgetUsedPct).toBeNull();
    expect(a.text).not.toContain("ngân sách");
    // Giữ lại = 20 − 100 ÷ 6 × 1,15 × 0,8.
    expect(a.keepPer100).toBeCloseTo(20 - (100 / 6) * 0.92, 6);
  });

  it("mục tiêu dưới mức huề vốn → báo lỗ và nêu đúng mức cần nâng", () => {
    const a = campaignAdvice({ ...input, roasTarget: 4.5, gmv: 4_500_000 });
    expect(a.kind).toBe("losing");
    expect(a.keepPer100).toBeLessThan(0);
    expect(a.conclusion).toContain("4,6");
  });

  it("chiến dịch THƯỜNG để ngân sách không giới hạn: coi như không có trần, hết báo \"tiêu 0% ngân sách\"", () => {
    const a = campaignAdvice({ ...input, perOrderBilling: false });
    expect(a.budgetUsedPct).toBeNull();
    expect(a.kind).toBe("healthy");
    expect(a.text).not.toContain("99.999.999.900");
  });

  it("chiến dịch thường có ngân sách thật: kết luận không đổi", () => {
    // Biên lãi 40 % để còn nấc hạ ROI mục tiêu trên sàn giữ lãi.
    const a = campaignAdvice({ ...input, perOrderBilling: false, budget: 1_500_000, breakeven: be({ margin: 0.4, breakevenRoi: 2.5 }) });
    expect(a.kind).toBe("target_binding");
    expect(a.budgetUsedPct).toBe(10);
  });
});
