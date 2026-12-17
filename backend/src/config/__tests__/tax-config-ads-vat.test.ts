import { describe, expect, it } from "vitest";
import { ADS_VAT_PLATFORMS } from "../ads-vat";
import { adsVatColumns, adsVatSettingsOf } from "../tax-config";

type Columns = Parameters<typeof adsVatSettingsOf>[0];

const EMPTY: Columns = {
  adsVatShopeeOn: true,
  adsVatShopeeRate: null,
  adsVatTiktokOn: true,
  adsVatTiktokRate: null,
  adsVatLazadaOn: true,
  adsVatLazadaRate: null,
};

describe("thuế GTGT quảng cáo — ghi cột nào đọc lại đúng cột đó", () => {
  it.each(ADS_VAT_PLATFORMS)("%s: chỉ đổi đúng sàn này, hai sàn kia giữ nguyên", (platform) => {
    const saved = { ...EMPTY, ...adsVatColumns(platform, { enabled: false, rate: 0.055 }) } as Columns;
    const settings = adsVatSettingsOf(saved);
    for (const p of ADS_VAT_PLATFORMS) {
      expect(settings[p]).toEqual(
        p === platform ? { enabled: false, customRate: 0.055 } : { enabled: true, customRate: null }
      );
    }
  });

  it("trường không gửi → undefined để Prisma giữ nguyên cột; rate null → về mặc định", () => {
    expect(adsVatColumns("SHOPEE", { enabled: false })).toEqual({ adsVatShopeeOn: false, adsVatShopeeRate: undefined });
    expect(adsVatColumns("SHOPEE", { rate: null }).adsVatShopeeRate).toBeNull();
  });
});
