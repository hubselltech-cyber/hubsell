import { describe, expect, it } from "vitest";
import {
  adsChargedInOrderIncludesVat,
  adsVatRate,
  DEFAULT_ADS_VAT_SETTINGS,
  nextAdsVatChange,
  shopAdsVatRate,
} from "../ads-vat";

describe("adsVatRate — thuế suất GTGT quảng cáo theo sàn + ngày", () => {
  it("TikTok: 5 % trước 01/07/2025, 10 % từ đó", () => {
    expect(adsVatRate("TIKTOK", "2025-06-30")).toBe(0.05);
    expect(adsVatRate("TIKTOK", "2025-07-01")).toBe(0.1);
    expect(adsVatRate("TIKTOK", "2027-03-01")).toBe(0.1);
  });

  it("Shopee: 10 % → 8 % (01/07/2025 – 31/12/2026) → 10 %", () => {
    expect(adsVatRate("SHOPEE", "2025-06-30")).toBe(0.1);
    expect(adsVatRate("SHOPEE", "2025-07-01")).toBe(0.08);
    expect(adsVatRate("SHOPEE", "2026-12-31")).toBe(0.08);
    expect(adsVatRate("SHOPEE", "2027-01-01")).toBe(0.1);
  });

  it("Lazada / Offline / sàn lạ: 0 (chưa có nguồn)", () => {
    expect(adsVatRate("LAZADA", "2026-11-26")).toBe(0);
    expect(adsVatRate("OFFLINE", "2026-11-26")).toBe(0);
    expect(adsVatRate("KHAC", "2026-11-26")).toBe(0);
  });

  it("khoản trừ trong đơn đã gồm thuế: chỉ Shopee", () => {
    expect(adsChargedInOrderIncludesVat("SHOPEE")).toBe(true);
    expect(adsChargedInOrderIncludesVat("TIKTOK")).toBe(false);
  });
});

describe("shopAdsVatRate — lựa chọn của shop theo từng sàn", () => {
  it("chưa chỉnh → đúng mức mặc định của ngày", () => {
    expect(shopAdsVatRate(DEFAULT_ADS_VAT_SETTINGS, "SHOPEE", "2026-12-17")).toBe(0.08);
    expect(shopAdsVatRate(DEFAULT_ADS_VAT_SETTINGS, "SHOPEE", "2027-01-01")).toBe(0.1);
    expect(shopAdsVatRate(DEFAULT_ADS_VAT_SETTINGS, "TIKTOK", "2026-12-17")).toBe(0.1);
    expect(shopAdsVatRate(DEFAULT_ADS_VAT_SETTINGS, "LAZADA", "2026-12-17")).toBe(0);
    expect(shopAdsVatRate(DEFAULT_ADS_VAT_SETTINGS, "OFFLINE", "2026-12-17")).toBe(0);
  });

  it("mức tự nhập 0 % là 0, không rơi về mặc định; tắt thì bỏ qua mức tự nhập", () => {
    const s = { ...DEFAULT_ADS_VAT_SETTINGS, TIKTOK: { enabled: true, customRate: 0 } };
    expect(shopAdsVatRate(s, "TIKTOK", "2026-12-17")).toBe(0);
    s.TIKTOK = { enabled: false, customRate: 0.05 };
    expect(shopAdsVatRate(s, "TIKTOK", "2026-12-17")).toBe(0);
    expect(shopAdsVatRate(s, "SHOPEE", "2026-12-17")).toBe(0.08);
  });
});

describe("nextAdsVatChange — báo trước lần đổi mức mặc định", () => {
  it("Shopee trong 2026 báo mốc 01/01/2027; qua mốc rồi thì hết báo", () => {
    expect(nextAdsVatChange("SHOPEE", "2026-12-17")).toEqual({ from: "2027-01-01", rate: 0.1 });
    expect(nextAdsVatChange("SHOPEE", "2025-01-01")).toEqual({ from: "2025-07-01", rate: 0.08 });
    expect(nextAdsVatChange("SHOPEE", "2027-01-01")).toBeNull();
    expect(nextAdsVatChange("TIKTOK", "2026-12-17")).toBeNull();
    expect(nextAdsVatChange("LAZADA", "2026-12-17")).toBeNull();
  });
});
