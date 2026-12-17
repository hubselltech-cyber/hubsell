import { describe, expect, it } from "vitest";
import { DEFAULT_ADS_VAT_SETTINGS, type AdsVatSettings } from "../../config/ads-vat";
import { adSpendDateRange, summarizeAdsSpend, type AdSpendRow } from "../ads-spend";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const key = (x: Date) => x.toISOString().slice(0, 10);

const OFF: AdsVatSettings = {
  SHOPEE: { enabled: false, customRate: null },
  TIKTOK: { enabled: false, customRate: null },
  LAZADA: { enabled: false, customRate: null },
};

const rows: AdSpendRow[] = [
  { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-09-25"), amount: 100_000 },
  { channelId: "tt", channelName: "TIKTOK", shopName: "ANO", date: d("2026-09-25"), amount: 300_000 },
  { channelId: "tt", channelName: "TIKTOK", shopName: "ANO", date: d("2026-09-26"), amount: 543_529 },
];

describe("summarizeAdsSpend", () => {
  it("cộng ads TikTok như Shopee khi sàn KHÔNG trừ GMV Max trong đơn (ANO 26/09)", () => {
    const s = summarizeAdsSpend({
      rows,
      chargedInOrderByChannel: new Map([["tt", 0]]),
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
      dateKey: key,
    });
    expect(s.total).toBe(943_529);
    expect(s.byDay.get("2026-09-26")).toBe(543_529);
    expect(s.byChannel.get("TIKTOK")).toBe(843_529);
    expect(s.byChannel.get("SHOPEE")).toBe(100_000);
    expect(s.notes).toEqual([]);
  });

  it("gian bị sàn thu TRỌN ads theo đơn → không cộng lại (không trừ hai lần)", () => {
    const s = summarizeAdsSpend({
      rows,
      chargedInOrderByChannel: new Map([["tt", -843_529]]),
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
      dateKey: key,
    });
    expect(s.total).toBe(100_000);
    expect(s.byChannel.has("TIKTOK")).toBe(false);
    expect(s.byDay.get("2026-09-26")).toBeUndefined();
    expect(s.notes).toEqual(["TikTok đã trừ một phần tiền quảng cáo trong đơn, ở đây chỉ cộng phần còn lại"]);
  });

  it("gian trả ads bằng tài khoản quảng cáo nhưng có phí coupon GMV Max trong đơn → chỉ trừ đúng phần đã thu, không bỏ cả gian (69Minh Đương 20/10)", () => {
    const s = summarizeAdsSpend({
      rows,
      chargedInOrderByChannel: new Map([["tt", -120_000]]),
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
      dateKey: key,
    });
    // TikTok: 843.529 − 120.000 = 723.529, chia theo tỷ lệ lên hai ngày; Shopee cộng đủ.
    expect(s.total).toBeCloseTo(823_529, 6);
    expect(s.byChannel.get("TIKTOK")).toBeCloseTo(723_529, 6);
    expect(s.byChannel.get("SHOPEE")).toBe(100_000);
    const factor = 723_529 / 843_529;
    expect(s.byDay.get("2026-09-26")).toBeCloseTo(543_529 * factor, 6);
    expect(s.byDay.get("2026-09-25")).toBeCloseTo(100_000 + 300_000 * factor, 6);
    expect(s.notes).toEqual(["TikTok đã trừ một phần tiền quảng cáo trong đơn, ở đây chỉ cộng phần còn lại"]);
  });

  it("khoản thu trong đơn lớn hơn AdSpend (lệch kỳ quyết toán) → kẹp 0, không ra số âm", () => {
    const s = summarizeAdsSpend({
      rows,
      chargedInOrderByChannel: new Map([["tt", -2_000_000]]),
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
      dateKey: key,
    });
    expect(s.total).toBe(100_000);
    expect(s.byChannel.has("TIKTOK")).toBe(false);
  });

  it("gian TikTok chưa nối quảng cáo → ghi chú rõ, không im lặng", () => {
    const s = summarizeAdsSpend({
      rows: rows.filter((r) => r.channelId !== "tt"),
      chargedInOrderByChannel: new Map(),
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: false }],
      dateKey: key,
    });
    expect(s.total).toBe(100_000);
    expect(s.notes).toEqual(["TikTok cần kết nối tài khoản quảng cáo"]);
  });

  it("gian Shopee chưa ủy quyền Hubsell Ads → ghi chú rõ (30/10, khách phamgiathang); đã nối thì im", () => {
    const base = { rows, chargedInOrderByChannel: new Map(), tiktokChannels: [], dateKey: key };
    const chua = summarizeAdsSpend({
      ...base,
      shopeeChannels: [{ id: "sp", shopName: "QA giầy", adsLinked: false }],
    });
    expect(chua.notes).toEqual(["Shopee cần kết nối Hubsell Ads (ứng dụng quảng cáo riêng) để lấy tiền ads"]);
    const da = summarizeAdsSpend({ ...base, shopeeChannels: [{ id: "sp", shopName: "QA giầy", adsLinked: true }] });
    expect(da.notes).toEqual([]);
    // Caller cũ không truyền shopeeChannels → không ghi chú (không đổi hành vi).
    expect(summarizeAdsSpend(base).notes).toEqual([]);
  });

  it("Shopee trích tiền đơn nạp ví quảng cáo → dòng Ads chỉ cộng phần tiêu VƯỢT số đã trích, có ghi chú (10/11, gian Mẹ mua đi)", () => {
    const base = {
      rows,
      tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
      shopeeChannels: [{ id: "sp", shopName: "DarkMan", adsLinked: true }],
      dateKey: key,
    };
    // Trích 60.000 trong đơn, tiêu 100.000 → cộng thêm 40.000; TikTok không bị ảnh hưởng.
    const motPhan = summarizeAdsSpend({ ...base, chargedInOrderByChannel: new Map([["sp", -60_000]]) });
    expect(motPhan.byChannel.get("SHOPEE")).toBeCloseTo(40_000, 6);
    expect(motPhan.total).toBeCloseTo(883_529, 6);
    expect(motPhan.notes).toEqual(["Shopee đã trích một phần tiền đơn để nạp ví quảng cáo, ở đây chỉ cộng phần còn lại"]);
    // Kỳ nạp nhiều hơn tiêu → kẹp 0, không ra số âm.
    const nhieuHon = summarizeAdsSpend({ ...base, chargedInOrderByChannel: new Map([["sp", -250_000]]) });
    expect(nhieuHon.byChannel.has("SHOPEE")).toBe(false);
    expect(nhieuHon.total).toBe(843_529);
    // Gian không bật nạp ví từ đơn → cộng đủ như cũ, không ghi chú.
    const khong = summarizeAdsSpend({ ...base, chargedInOrderByChannel: new Map() });
    expect(khong.total).toBe(943_529);
    expect(khong.notes).toEqual([]);
  });
});

describe("adSpendDateRange — khoảng giờ VN → khoảng NGÀY cho cột @db.Date", () => {
  it("Hôm nay 26/09 (00:00 → 23:59:59 VN) chỉ lấy đúng ngày 26/09, không kéo 25/09", () => {
    // parseDateRange("2026-09-26") = 25/09 17:00Z → 26/09 16:59:59.999Z
    const r = adSpendDateRange({
      gte: new Date("2026-09-25T17:00:00.000Z"),
      lte: new Date("2026-09-26T16:59:59.999Z"),
    });
    expect(r.gte.toISOString()).toBe("2026-09-26T00:00:00.000Z");
    expect(r.lte.toISOString()).toBe("2026-09-26T00:00:00.000Z");
  });

  it("30 ngày qua giữ đúng hai mốc đầu/cuối theo ngày VN", () => {
    const r = adSpendDateRange({
      gte: new Date("2026-08-27T17:00:00.000Z"),
      lte: new Date("2026-09-26T16:59:59.999Z"),
    });
    expect(r.gte.toISOString()).toBe("2026-08-28T00:00:00.000Z");
    expect(r.lte.toISOString()).toBe("2026-09-26T00:00:00.000Z");
  });
});

// ============================================================
// THUẾ GTGT QUẢNG CÁO (26/11/2026, docs/TAI-CHINH-VAT-QUANG-CAO.md): sàn cộng thuế thêm lúc
// nạp tiền quảng cáo → phần quảng cáo NGOÀI ĐƠN cộng thêm thuế theo thuế suất của ngày tiêu.
// ============================================================
describe("summarizeAdsSpend — thuế GTGT quảng cáo", () => {
  const base = {
    tiktokChannels: [{ id: "tt", shopName: "ANO", adsLinked: true }],
    shopeeChannels: [{ id: "sp", shopName: "DarkMan", adsLinked: true }],
    dateKey: key,
  };

  it("không truyền cấu hình (hoặc tắt cả ba sàn) → y như trước: vat = 0, total không đổi", () => {
    for (const adsVat of [undefined, OFF]) {
      const s = summarizeAdsSpend({ ...base, rows, chargedInOrderByChannel: new Map(), adsVat });
      expect(s.total).toBe(943_529);
      expect(s.vat).toBe(0);
      expect(s.vatByDay.size).toBe(0);
    }
  });

  it("tự nạp hết: TikTok 10 %, Shopee 8 % trên số sàn báo; total vẫn là số CHƯA thuế", () => {
    const s = summarizeAdsSpend({ ...base, rows, chargedInOrderByChannel: new Map(), adsVat: DEFAULT_ADS_VAT_SETTINGS });
    expect(s.total).toBe(943_529);
    expect(s.vatByChannel.get("TIKTOK")).toBeCloseTo(84_352.9, 6);
    expect(s.vatByChannel.get("SHOPEE")).toBeCloseTo(8_000, 6);
    expect(s.vat).toBeCloseTo(92_352.9, 6);
    // Theo ngày: 25/09 = 100.000 × 8 % + 300.000 × 10 %; 26/09 = 543.529 × 10 %.
    expect(s.vatByDay.get("2026-09-25")).toBeCloseTo(38_000, 6);
    expect(s.vatByDay.get("2026-09-26")).toBeCloseTo(54_352.9, 6);
  });

  it("Shopee trích từ đơn ĐÃ gồm thuế → bóc thuế trước khi trừ; tổng tiền quảng cáo = tiền thật rời túi", () => {
    // Tháng tiêu 10.000.000 (sàn báo, chưa thuế); 5.400.000 trích từ đơn (= 5.000.000 + thuế 8 %).
    const sp: AdSpendRow[] = [
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-10-10"), amount: 4_000_000 },
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-10-20"), amount: 6_000_000 },
    ];
    const s = summarizeAdsSpend({
      ...base,
      rows: sp,
      chargedInOrderByChannel: new Map([["sp", -5_400_000]]),
      adsVat: DEFAULT_ADS_VAT_SETTINGS,
    });
    expect(s.total).toBeCloseTo(5_000_000, 4); // ngoài đơn, chưa thuế
    expect(s.vat).toBeCloseTo(400_000, 4); // 8 % của phần ngoài đơn
    // Trong đơn 5.400.000 + ngoài đơn 5.000.000 + thuế 400.000 = 10.800.000 = 10.000.000 × 1,08.
    expect(5_400_000 + s.total + s.vat).toBeCloseTo(10_800_000, 4);
    // Tắt thuế → phép trừ cũ (không bóc thuế): 10.000.000 − 5.400.000.
    const off = summarizeAdsSpend({
      ...base,
      rows: sp,
      chargedInOrderByChannel: new Map([["sp", -5_400_000]]),
      adsVat: OFF,
    });
    expect(off.total).toBeCloseTo(4_600_000, 4);
    expect(off.vat).toBe(0);
  });

  it("Shopee trích trọn từ đơn (nạp ví = chi tiêu × 1,08) → không còn phần ngoài đơn, không cộng thuế", () => {
    const sp: AdSpendRow[] = [
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-10-10"), amount: 1_000_000 },
    ];
    const s = summarizeAdsSpend({
      ...base,
      rows: sp,
      chargedInOrderByChannel: new Map([["sp", -1_080_000]]),
      adsVat: DEFAULT_ADS_VAT_SETTINGS,
    });
    expect(s.total).toBeCloseTo(0, 4);
    expect(s.vat).toBeCloseTo(0, 4);
  });

  it("TikTok trừ trong đơn: CHƯA biết đã gồm thuế chưa → giữ phép trừ cũ, thuế chỉ trên phần vượt", () => {
    const s = summarizeAdsSpend({
      ...base,
      rows,
      chargedInOrderByChannel: new Map([["tt", -120_000]]),
      adsVat: DEFAULT_ADS_VAT_SETTINGS,
    });
    expect(s.byChannel.get("TIKTOK")).toBeCloseTo(723_529, 6);
    expect(s.vatByChannel.get("TIKTOK")).toBeCloseTo(72_352.9, 6);
  });

  it("kỳ vắt qua 31/12/2026: Shopee 8 % tới hết năm, 10 % từ 01/01/2027", () => {
    const sp: AdSpendRow[] = [
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-12-31"), amount: 1_000_000 },
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2027-01-01"), amount: 1_000_000 },
    ];
    const s = summarizeAdsSpend({ ...base, rows: sp, chargedInOrderByChannel: new Map(), adsVat: DEFAULT_ADS_VAT_SETTINGS });
    expect(s.vatByDay.get("2026-12-31")).toBeCloseTo(80_000, 6);
    expect(s.vatByDay.get("2027-01-01")).toBeCloseTo(100_000, 6);
    expect(s.vat).toBeCloseTo(180_000, 6);
  });

  it("Lazada: chưa có nguồn nêu thuế suất → 0", () => {
    const lz: AdSpendRow[] = [
      { channelId: "lz", channelName: "LAZADA", shopName: "L", date: d("2026-10-10"), amount: 1_000_000 },
    ];
    const s = summarizeAdsSpend({ ...base, rows: lz, chargedInOrderByChannel: new Map(), adsVat: DEFAULT_ADS_VAT_SETTINGS });
    expect(s.total).toBe(1_000_000);
    expect(s.vat).toBe(0);
  });

  it("ADS_VAT_OFF=1 (đường lui toàn hệ thống) → như tắt, kể cả khi shop bật", () => {
    process.env.ADS_VAT_OFF = "1";
    try {
      const s = summarizeAdsSpend({ ...base, rows, chargedInOrderByChannel: new Map(), adsVat: DEFAULT_ADS_VAT_SETTINGS });
      expect(s.vat).toBe(0);
      expect(s.total).toBe(943_529);
    } finally {
      delete process.env.ADS_VAT_OFF;
    }
  });

  // ---- Từng sàn một công tắc + mức % riêng (17/12/2026, docs mục 10) ----

  it("tắt riêng Shopee → chỉ TikTok còn thuế; dòng Ads không đổi", () => {
    const s = summarizeAdsSpend({
      ...base,
      rows,
      chargedInOrderByChannel: new Map(),
      adsVat: { ...DEFAULT_ADS_VAT_SETTINGS, SHOPEE: { enabled: false, customRate: 0.08 } },
    });
    expect(s.total).toBe(943_529);
    expect(s.vatByChannel.has("SHOPEE")).toBe(false);
    expect(s.vat).toBeCloseTo(84_352.9, 6);
    expect(s.vatRateLabel).toBe("TikTok 10%");
  });

  it("mức shop tự nhập đè mức mặc định ở mọi ngày, kể cả sau mốc đổi luật", () => {
    const sp: AdSpendRow[] = [
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-12-31"), amount: 1_000_000 },
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2027-01-01"), amount: 1_000_000 },
    ];
    const s = summarizeAdsSpend({
      ...base,
      rows: sp,
      chargedInOrderByChannel: new Map(),
      adsVat: { ...DEFAULT_ADS_VAT_SETTINGS, SHOPEE: { enabled: true, customRate: 0.055 } },
    });
    expect(s.vat).toBeCloseTo(110_000, 6);
    expect(s.vatRateLabel).toBe("Shopee 5,5%");
  });

  it("Lazada: shop nhập mức theo hóa đơn → cộng thuế", () => {
    const lz: AdSpendRow[] = [
      { channelId: "lz", channelName: "LAZADA", shopName: "L", date: d("2026-10-10"), amount: 1_000_000 },
    ];
    const s = summarizeAdsSpend({
      ...base,
      rows: lz,
      chargedInOrderByChannel: new Map(),
      adsVat: { ...DEFAULT_ADS_VAT_SETTINGS, LAZADA: { enabled: true, customRate: 0.08 } },
    });
    expect(s.vatByChannel.get("LAZADA")).toBeCloseTo(80_000, 6);
  });

  it("Shopee trích một phần từ đơn: mức nào thì tổng tiền quảng cáo cũng = chi phí sàn báo × (1 + mức); tắt = mức 0", () => {
    const sp: AdSpendRow[] = [
      { channelId: "sp", channelName: "SHOPEE", shopName: "DarkMan", date: d("2026-10-10"), amount: 10_000_000 },
    ];
    const tong = (shopee: { enabled: boolean; customRate: number | null }) => {
      const s = summarizeAdsSpend({
        ...base,
        rows: sp,
        chargedInOrderByChannel: new Map([["sp", -5_400_000]]),
        adsVat: { ...DEFAULT_ADS_VAT_SETTINGS, SHOPEE: shopee },
      });
      return 5_400_000 + s.total + s.vat;
    };
    expect(tong({ enabled: true, customRate: null })).toBeCloseTo(10_800_000, 4);
    expect(tong({ enabled: true, customRate: 0.1 })).toBeCloseTo(11_000_000, 4);
    expect(tong({ enabled: true, customRate: 0 })).toBeCloseTo(10_000_000, 4);
    expect(tong({ enabled: false, customRate: 0.1 })).toBeCloseTo(10_000_000, 4);
  });

  it("nhãn mức thuế: theo đúng mức đã áp trong kỳ, kỳ vắt qua ngày đổi mức ghi cả hai", () => {
    const run = (r: AdSpendRow[], adsVat?: AdsVatSettings) =>
      summarizeAdsSpend({ ...base, rows: r, chargedInOrderByChannel: new Map(), adsVat }).vatRateLabel;
    expect(run(rows, DEFAULT_ADS_VAT_SETTINGS)).toBe("Shopee 8%, TikTok 10%");
    expect(
      run([rows[0], { ...rows[0], date: d("2027-01-05") }], DEFAULT_ADS_VAT_SETTINGS)
    ).toBe("Shopee 8% và 10%");
    expect(run(rows, OFF)).toBe("");
  });
});

// ============================================================
// CHIẾN DỊCH TIKTOK THU PHÍ THEO ĐƠN (17/12/2026, docs/ADS-TIKTOK-GMV-MAX.md mục 17): tiền thật nằm trong phí của đơn.
// ============================================================
describe("summarizeAdsSpend — chiến dịch thu phí theo đơn", () => {
  const base = { tiktokChannels: [{ id: "tt", shopName: "T", adsLinked: true }], dateKey: key, adsVat: DEFAULT_ADS_VAT_SETTINGS };
  const tt = (date: string, amount: number, inOrderAmount = 0): AdSpendRow => ({
    channelId: "tt", channelName: "TIKTOK", shopName: "T", date: d(date), amount, inOrderAmount,
  });

  it("gian chỉ chạy loại này: cột Chi phí không cộng đồng nào, kể cả phần của đơn hủy", () => {
    // 10 đơn đặt × 100.000, ROI 5: sàn báo 200.000; 6 đơn giao bị trừ 6 × 100.000 ÷ 5 × 1,15 = 138.000.
    const s = summarizeAdsSpend({ ...base, rows: [tt("2026-12-01", 200_000, 200_000)], chargedInOrderByChannel: new Map([["tt", -138_000]]) });
    expect(s.total).toBe(0);
    expect(s.vat).toBe(0);
    expect(s.notes).toEqual(["TikTok đã trừ một phần tiền quảng cáo trong đơn, ở đây chỉ cộng phần còn lại"]);
  });

  it("chạy cả hai loại: cộng ĐÚNG phần trả bằng số dư, đúng ngày, có thuế của phần đó", () => {
    const s = summarizeAdsSpend({
      ...base,
      rows: [tt("2026-12-01", 500_000, 200_000), tt("2026-12-02", 700_000)],
      chargedInOrderByChannel: new Map([["tt", -138_000]]),
    });
    expect(s.total).toBeCloseTo(1_000_000, 6);
    expect(s.byDay.get("2026-12-01")).toBeCloseTo(300_000, 6);
    expect(s.byDay.get("2026-12-02")).toBeCloseTo(700_000, 6);
    expect(s.vat).toBeCloseTo(100_000, 6);
  });

  it("đơn chưa có bản kê hoặc phí còn nằm trong Phí khác (khoản trừ đọc được = 0) → vẫn không cộng trùng", () => {
    const s = summarizeAdsSpend({ ...base, rows: [tt("2026-12-01", 500_000, 200_000)], chargedInOrderByChannel: new Map() });
    expect(s.total).toBeCloseTo(300_000, 6);
  });

  it("khoản trừ trong đơn vượt phí của các chiến dịch này (voucher GMV Max) → phần vượt cấn như cũ", () => {
    const s = summarizeAdsSpend({
      ...base,
      rows: [tt("2026-12-01", 500_000, 200_000)],
      chargedInOrderByChannel: new Map([["tt", -280_000]]),
    });
    // 280.000 − 200.000 × 1,15 = 50.000 cấn vào 300.000 tự nạp.
    expect(s.total).toBeCloseTo(250_000, 6);
  });

  it("chưa nhận diện được chiến dịch (inOrderAmount 0 hoặc thiếu) → y hệt phép tính cũ", () => {
    for (const row of [tt("2026-12-01", 500_000), { ...tt("2026-12-01", 500_000), inOrderAmount: undefined }]) {
      const s = summarizeAdsSpend({ ...base, rows: [row], chargedInOrderByChannel: new Map([["tt", -138_000]]) });
      expect(s.total).toBeCloseTo(362_000, 6);
    }
  });
});
