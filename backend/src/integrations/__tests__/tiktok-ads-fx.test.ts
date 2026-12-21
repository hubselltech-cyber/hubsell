import { describe, expect, it } from "vitest";
import {
  budgetToVnd,
  feeFactorOf,
  fxRateOfDay,
  isForeignCurrency,
  normalizeCurrency,
  sanitizeFxConfig,
  tiktokFxDisabled,
  toVnd,
} from "../tiktok-ads/fx";
import { campaignAdvice } from "../tiktok-ads/campaign-advice";
import { parseVietcombankRates, rateForDay } from "../../services/fx-rates";
import type { TiktokBreakeven } from "../../lib/tiktok-breakeven";

// TÀI KHOẢN QUẢNG CÁO TIKTOK NGOẠI TỆ (21/12/2026) — docs/ADS-TIKTOK-TAI-KHOAN-NGOAI-TE-KHAO-SAT.md.
// Số mẫu là số thật đo ngày 21/12/2026: Vietcombank bán USD 26.240 (15/12) … 26.300 (21/12); thứ bảy / chủ nhật = thứ sáu.

describe("parseVietcombankRates", () => {
  it("lấy giá BÁN theo mã tiền; dòng không có giá bán bị bỏ", () => {
    const rates = parseVietcombankRates({
      Count: 3,
      Data: [
        { currencyCode: "USD", cash: "25830.00", transfer: "25860.00", sell: "26240.00" },
        { currencyCode: "GBP", cash: "32,524.62", transfer: "32,853.15", sell: "33,905.66" },
        { currencyCode: "KWD", cash: "-", transfer: "84000", sell: "-" },
      ],
    });
    expect(rates.get("USD")).toBe(26240);
    expect(rates.get("GBP")).toBe(33905.66);
    expect(rates.has("KWD")).toBe(false);
  });
  it("thân trang lạ → rỗng, không ném lỗi", () => {
    expect(parseVietcombankRates(null).size).toBe(0);
    expect(parseVietcombankRates({ Data: "x" }).size).toBe(0);
  });
});

describe("rateForDay", () => {
  const rates = [
    { date: "2026-12-17", rate: 26290 },
    { date: "2026-12-18", rate: 26250 },
    { date: "2026-12-21", rate: 26300 },
  ];
  it("đúng ngày thì lấy ngày đó", () => expect(rateForDay(rates, "2026-12-18")).toBe(26250));
  it("ngày thiếu dòng (cuối tuần, lỗi mạng) lấy dòng gần nhất TRƯỚC đó", () => {
    expect(rateForDay(rates, "2026-12-19")).toBe(26250);
    expect(rateForDay(rates, "2026-12-20")).toBe(26250);
  });
  it("sớm hơn mọi dòng → dòng sớm nhất; bảng rỗng → null (nơi gọi bỏ dòng, không ghi sai đơn vị)", () => {
    expect(rateForDay(rates, "2026-12-01")).toBe(26290);
    expect(rateForDay([], "2026-12-18")).toBeNull();
  });
});

describe("cấu hình tỷ giá", () => {
  it("mã tiền: rỗng / lạ coi là tiền Việt", () => {
    expect(normalizeCurrency(" usd ")).toBe("USD");
    expect(normalizeCurrency("")).toBe("VND");
    expect(normalizeCurrency(undefined)).toBe("VND");
    expect(isForeignCurrency("VND")).toBe(false);
    expect(isForeignCurrency("GBP")).toBe(true);
  });
  it("nhận cấu hình hợp lệ, làm tròn phí một số lẻ", () => {
    expect(sanitizeFxConfig({ mode: "auto", fixedRate: null, feePct: "4" })).toEqual({ mode: "auto", fixedRate: null, feePct: 4 });
    expect(sanitizeFxConfig({ mode: "fixed", fixedRate: 26800, feePct: 2.56 })).toEqual({ mode: "fixed", fixedRate: 26800, feePct: 2.6 });
  });
  it("từ chối phí ngoài 0–30 %, tỷ giá tự nhập ≤ 0, cách lấy lạ", () => {
    expect(typeof sanitizeFxConfig({ mode: "auto", feePct: 40 })).toBe("string");
    expect(typeof sanitizeFxConfig({ mode: "auto", feePct: -1 })).toBe("string");
    expect(typeof sanitizeFxConfig({ mode: "fixed", fixedRate: 0, feePct: 0 })).toBe("string");
    expect(typeof sanitizeFxConfig({ mode: "off", feePct: 0 })).toBe("string");
  });
  it("tự nhập → một tỷ giá cho mọi ngày; theo ngân hàng → theo bảng", () => {
    const rates = [{ date: "2026-12-18", rate: 26250 }];
    expect(fxRateOfDay({ mode: "fixed", fixedRate: 26800, feePct: 0 }, rates, "2026-12-18")).toBe(26800);
    expect(fxRateOfDay({ mode: "auto", fixedRate: 26800, feePct: 0 }, rates, "2026-12-20")).toBe(26250);
  });
  it("ca thật 17/12: 247,17 USD × 26.290 = 6.498.099 ₫; phí 4 % → hệ số 1,04", () => {
    expect(Math.round(toVnd(247.17, 26290))).toBe(6_498_099);
    expect(feeFactorOf({ feePct: 4 })).toBeCloseTo(1.04);
  });
  it("ngân sách: 600 USD → 15.780.000 ₫; số 'không giới hạn' đổi ra vẫn là không giới hạn và không tràn cột", () => {
    expect(budgetToVnd(600, 26300)).toBe(15_780_000);
    expect(budgetToVnd(99_999_999.9, 26300)).toBe(99_999_999_900);
  });
  it("công tắc tắt gấp", () => {
    expect(tiktokFxDisabled({ ADS_TIKTOK_FX_OFF: "1" })).toBe(true);
    expect(tiktokFxDisabled({})).toBe(false);
  });
});

describe("campaignAdvice với chiến dịch ngoại tệ", () => {
  const be: TiktokBreakeven = {
    breakevenRoi: 5,
    margin: 0.2,
    negativeMargin: false,
    source: "campaign",
    orders: 40,
    cancelledOrders: 0,
    pendingOrders: 0,
    costCoveragePct: 100,
    unlinkedRevenue: 0,
    suspectGiftOrders: 0,
  } as TiktokBreakeven;
  it("ngân sách đang chặn → câu gợi ý nói bằng NGUYÊN TỆ (600 USD → 780 USD), không làm tròn 10.000đ", () => {
    const a = campaignAdvice({
      status: "ongoing",
      roasTarget: 10,
      budget: 15_780_000,
      currency: "USD",
      budgetOrig: 600,
      breakeven: be,
      spend: 100_000_000,
      gmv: 1_150_000_000, // ROI 11,5 ≥ 90 % mục tiêu
      avgDailySpend: 14_500_000, // 92 % ngân sách
    });
    expect(a.kind).toBe("budget_capped");
    expect(a.text).toContain("600 USD");
    expect(a.text).toContain("780 USD");
    expect(a.text).not.toContain("15.780.000");
  });
  it("chiến dịch tiền Việt giữ nguyên câu cũ", () => {
    const a = campaignAdvice({ status: "ongoing", roasTarget: 10, budget: 1_500_000, breakeven: be, spend: 10_000_000, gmv: 115_000_000, avgDailySpend: 1_400_000 });
    expect(a.kind).toBe("budget_capped");
    expect(a.text).toContain("1.500.000đ");
  });
});
