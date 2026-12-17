// ============================================================
// CHI PHÍ QUẢNG CÁO SÀN (bảng AdSpend) — nạp + gom cho Báo cáo dòng tiền.
//
// Ba sàn cùng ghi AdSpend theo NGÀY: Shopee/Lazada từ Ads API cấp shop, TikTok
// = Σ cost chiến dịch GMV Max của gian (tiktok-ads/sync.ts). Kiểm số thật
// 26/09/2026 (gian ANO, 692 đơn): TikTok KHÔNG trừ GMV Max trong đơn, tiền ads
// trả bằng số dư tài khoản quảng cáo → phải cộng vào cột Chi phí như Shopee.
//
// Chốt chặn tính chồng (sửa 20/10/2026): gian TikTok nào trong kỳ có phí GMV Max
// ≠ 0 trên bản kê (TikTok thu theo đơn — khoản đó đã nằm trong "Phí nền tảng" cột
// Khấu trừ) thì cột Chi phí chỉ cộng PHẦN AdSpend VƯỢT khoản đã thu trong đơn:
// max(0, Σ AdSpend − |Σ feeGmvMax|). Trước đây chỉ cần MỘT đơn có phí GMV Max là
// bỏ cả gian khỏi tổng — mà feeGmvMax gộp cả gmv_max_coupon_fee (phí coupon GMV
// Max, có ở gian trả ads bằng tài khoản quảng cáo) → khách 69Minh Đương trả ads
// bằng hóa đơn tài khoản quảng cáo (9,7tr) mà dòng tiền chỉ thấy 3tr. Gian trả
// TRỌN ads qua đơn: |feeGmvMax| ≈ AdSpend → phần cộng thêm ≈ 0, vẫn không trừ hai lần.
// 17/12/2026: voucher GMV Max (coupon_fee) thôi không cấn nữa — TikTok thu riêng, không nằm trong AdSpend.
// Gian TikTok chưa nối quảng cáo: một gạch đầu dòng ngắn trong tooltip dòng Ads
// (anh Trung 26/09: không nhắc nhở dài trong thẻ, seller tự hiểu).
// 30/10/2026: gian Shopee chưa ủy quyền app Hubsell Ads cũng ghi chú như vậy —
// trước đó im lặng, khách phamgiathang nhìn báo cáo không biết vì sao thiếu tiền ads
// Shopee (Ads API Shopee chỉ đi qua app Ads riêng, chưa nối thì AdSpend trống).
//
// 26/11/2026 — THUẾ GTGT QUẢNG CÁO (docs/TAI-CHINH-VAT-QUANG-CAO.md): AdSpend là số sàn
// báo, CHƯA gồm thuế sàn cộng thêm lúc nạp tiền (TikTok 10 %, Shopee 8 % — config/ads-vat.ts).
// Sàn nào shop để bật "tính thuế GTGT quảng cáo" (mặc định, chỉnh theo từng sàn từ 17/12/2026)
// thì phần quảng cáo NGOÀI ĐƠN được cộng thêm thuế = phần ngoài đơn × thuế suất của ngày tiêu, trả ở trường `vat` (tách
// khỏi `total` để dòng Ads vẫn đối chiếu được với Seller Center). Phần sàn đã trừ trong đơn
// không cộng thuế lần nữa; riêng Shopee khoản trừ trong đơn ĐÃ gồm thuế nên bóc thuế ra
// trước khi so với chi phí sàn báo (hai vế cùng gốc chưa thuế).
//
// 17/12/2026 — CHIẾN DỊCH TIKTOK THU PHÍ THEO ĐƠN (docs/ADS-TIKTOK-GMV-MAX.md mục 17): sàn báo chi phí trên MỌI đơn đặt
// nhưng chỉ thu ở đơn giao được, trừ thẳng trong đơn. Phép "phần vượt" ở trên biến phí của đơn hủy thành tiền tự nạp. Nay
// AdSpend.inOrderAmount tách sẵn phần đó: không cộng vào cột Chi phí đồng nào, và khoản trừ trong đơn tương ứng cũng không
// đem đi cấn vào quảng cáo tự nạp. Gian chưa nhận diện được chiến dịch → inOrderAmount = 0 → đúng phép tính cũ.
// ============================================================

import type { Prisma } from "@prisma/client";
import { ChannelAppKind } from "@prisma/client";
import {
  ADS_VAT_PLATFORMS,
  adsChargedInOrderIncludesVat,
  adsVatGloballyOff,
  shopAdsVatRate,
  TIKTOK_PER_ORDER_FEE_TAX_RATE,
  type AdsVatSettings,
} from "../config/ads-vat";
import { isHubsellAdsConfigured } from "../integrations/hubsell-ads";
import { dateKeyToDbDate } from "../lib/ads-dates";
import { toBusinessDateKey } from "../lib/date-range";
import { prisma } from "../lib/prisma";

export interface AdSpendRow {
  channelId: string;
  channelName: string;
  shopName: string;
  date: Date;
  /** Chi phí sàn báo trong ngày, gồm cả phần inOrderAmount. */
  amount: number;
  /** Phần của `amount` sàn thu ngay trong đơn (chiến dịch TikTok thu phí theo đơn); thiếu = 0. */
  inOrderAmount?: number;
}

/** Chi phí sàn báo trả bằng SỐ DƯ quảng cáo — phần duy nhất có thể là tiền ngoài đơn. */
const balanceSpendOf = (r: AdSpendRow) => Math.max(0, r.amount - (r.inOrderAmount ?? 0));

export interface TiktokAdsChannel {
  id: string;
  shopName: string;
  /** Đã nối tài khoản quảng cáo TikTok (có tiktokAdsStoreLink). */
  adsLinked: boolean;
}

/** Gian Shopee + đã ủy quyền app Hubsell Ads (ChannelAppAuth ACTIVE) hay chưa. */
export interface ShopeeAdsChannel {
  id: string;
  shopName: string;
  adsLinked: boolean;
}

export interface AdsSpendSummary {
  /** Tổng CỘNG VÀO cột Chi phí (đã loại gian tham chiếu) — số sàn báo, CHƯA gồm thuế GTGT. */
  total: number;
  /** Theo ngày (khóa ngày nghiệp vụ) — chuỗi Doanh thu vs Chi phí. */
  byDay: Map<string, number>;
  /** Theo sàn (channelName) — bóc chi tiết dòng Ads. */
  byChannel: Map<string, number>;
  /**
   * Thuế GTGT sàn cộng thêm trên phần quảng cáo ngoài đơn (0 khi shop tắt / ADS_VAT_OFF).
   * KHÔNG nằm trong `total` — nơi tính lợi nhuận phải cộng `total + vat`.
   */
  vat: number;
  vatByDay: Map<string, number>;
  vatByChannel: Map<string, number>;
  /** Mức thuế ĐÃ ÁP trong kỳ để ghi vào chú thích: "Shopee 8%, TikTok 10%". Không có thuế → "". */
  vatRateLabel: string;
  /** Gạch đầu dòng ngắn nối vào tooltip dòng Ads (gian chưa nối / khoản chỉ tham chiếu). */
  notes: string[];
}

const PLATFORM_LABEL = { SHOPEE: "Shopee", TIKTOK: "TikTok", LAZADA: "Lazada" } as const;

/** {0.08} → "8%"; kỳ vắt qua ngày đổi mức {0.08, 0.1} → "8% và 10%". Dấu thập phân kiểu Việt. */
function formatRates(rates: Set<number>): string {
  return [...rates]
    .sort((a, b) => a - b)
    .map((r) => `${String(Math.round(r * 10_000) / 100).replace(".", ",")}%`)
    .join(" và ");
}

/**
 * Gom AdSpend cho dòng "Chi phí quảng cáo sàn (Ads)" — thuần, có test.
 * chargedInOrderByChannel: Σ adsChargedInOrder theo channelId (lib/finance-definitions.ts
 * — TikTok: phí GMV Max trên bản kê; Shopee: tiền sàn trích từ đơn nạp ví quảng
 * cáo; số có dấu, ≠ 0 nghĩa là sàn đã thu trong đơn của kỳ). Gian có khoản này chỉ cộng
 * phần AdSpend vượt khoản đã thu, chia đều theo tỷ lệ lên từng ngày (chuỗi
 * Doanh thu vs Chi phí vẫn khớp tổng).
 */
export function summarizeAdsSpend(input: {
  rows: AdSpendRow[];
  chargedInOrderByChannel: Map<string, number>;
  tiktokChannels: TiktokAdsChannel[];
  /** Gian Shopee trong phạm vi — thiếu = không ghi chú (caller cũ). */
  shopeeChannels?: ShopeeAdsChannel[];
  dateKey: (d: Date) => string;
  /**
   * Công tắc + mức thuế GTGT quảng cáo theo từng sàn (cấu hình thuế của shop). Thiếu, sàn tắt
   * hoặc env ADS_VAT_OFF=1 → thuế suất 0: `vat` = 0, phép trừ không bóc thuế (như trước 26/11/2026).
   */
  adsVat?: AdsVatSettings;
}): AdsSpendSummary {
  const summary: AdsSpendSummary = {
    total: 0,
    byDay: new Map(),
    byChannel: new Map(),
    vat: 0,
    vatByDay: new Map(),
    vatByChannel: new Map(),
    vatRateLabel: "",
    notes: [],
  };
  const adsVat = adsVatGloballyOff() ? undefined : input.adsVat;
  const rateOf = (channelName: string, day: string) =>
    adsVat ? shopAdsVatRate(adsVat, channelName, day) : 0;
  const ratesApplied = new Map<string, Set<number>>();

  // Mỗi gian: Σ chi phí sàn báo (chưa thuế) + Σ thuế nếu TỰ NẠP hết (theo thuế suất từng ngày)
  // → thuế suất bình quân của gian trong kỳ, dùng để bóc thuế khỏi khoản đã trừ trong đơn.
  const spendByChannel = new Map<string, number>();
  const fullVatByChannel = new Map<string, number>();
  const platformOf = new Map<string, string>();
  // Phí (đã gồm thuế) mà các chiến dịch thu theo đơn có thể đã trừ trong đơn — cận trên, vì gồm cả đơn hủy.
  const perOrderFeeByChannel = new Map<string, number>();
  for (const r of input.rows) {
    spendByChannel.set(r.channelId, (spendByChannel.get(r.channelId) ?? 0) + balanceSpendOf(r));
    platformOf.set(r.channelId, r.channelName);
    if (r.inOrderAmount) {
      perOrderFeeByChannel.set(
        r.channelId,
        (perOrderFeeByChannel.get(r.channelId) ?? 0) + r.inOrderAmount * (1 + TIKTOK_PER_ORDER_FEE_TAX_RATE)
      );
    }
    const v = balanceSpendOf(r) * rateOf(r.channelName, input.dateKey(r.date));
    fullVatByChannel.set(r.channelId, (fullVatByChannel.get(r.channelId) ?? 0) + v);
  }

  // Hệ số cộng của từng gian: 1 = cộng đủ; gian bị thu trong đơn = phần vượt / Σ AdSpend (0 khi thu trọn).
  const factorOf = new Map<string, number>();
  const offsetChannels = new Set<string>(perOrderFeeByChannel.keys());
  for (const [channelId, fee] of input.chargedInOrderByChannel) {
    if (fee === 0) continue;
    offsetChannels.add(channelId);
    const spend = spendByChannel.get(channelId) ?? 0;
    // Khoản trừ trong đơn đã gồm thuế (Shopee) → bóc thuế để so cùng gốc với chi phí sàn báo.
    // Sàn tắt thuế → avgRate = 0 → không bóc gì.
    const avgRate = spend > 0 ? (fullVatByChannel.get(channelId) ?? 0) / spend : 0;
    const includesVat = adsChargedInOrderIncludesVat(platformOf.get(channelId) ?? "");
    // Phí của chiến dịch thu theo đơn không đụng tới số dư quảng cáo → không được cấn vào phần tự nạp.
    const chargedGross = Math.max(0, Math.abs(fee) - (perOrderFeeByChannel.get(channelId) ?? 0));
    const charged = includesVat ? chargedGross / (1 + avgRate) : chargedGross;
    const extra = Math.max(0, spend - charged);
    factorOf.set(channelId, spend > 0 ? extra / spend : 0);
  }

  for (const r of input.rows) {
    const amount = balanceSpendOf(r) * (factorOf.get(r.channelId) ?? 1);
    if (amount === 0) continue;
    summary.total += amount;
    const day = input.dateKey(r.date);
    summary.byDay.set(day, (summary.byDay.get(day) ?? 0) + amount);
    summary.byChannel.set(r.channelName, (summary.byChannel.get(r.channelName) ?? 0) + amount);
    const rate = rateOf(r.channelName, day);
    const vat = amount * rate;
    if (vat === 0) continue;
    ratesApplied.set(r.channelName, (ratesApplied.get(r.channelName) ?? new Set()).add(rate));
    summary.vat += vat;
    summary.vatByDay.set(day, (summary.vatByDay.get(day) ?? 0) + vat);
    summary.vatByChannel.set(r.channelName, (summary.vatByChannel.get(r.channelName) ?? 0) + vat);
  }

  summary.vatRateLabel = ADS_VAT_PLATFORMS.filter((p) => ratesApplied.has(p))
    .map((p) => `${PLATFORM_LABEL[p]} ${formatRates(ratesApplied.get(p)!)}`)
    .join(", ");

  const hasOffset = input.tiktokChannels.some((ch) => offsetChannels.has(ch.id));
  const hasShopeeOffset = (input.shopeeChannels ?? []).some((ch) => offsetChannels.has(ch.id));
  const hasUnlinked = input.tiktokChannels.some((ch) => !offsetChannels.has(ch.id) && !ch.adsLinked);
  if (hasOffset) summary.notes.push("TikTok đã trừ một phần tiền quảng cáo trong đơn, ở đây chỉ cộng phần còn lại");
  if (hasUnlinked) summary.notes.push("TikTok cần kết nối tài khoản quảng cáo");
  if (hasShopeeOffset) {
    summary.notes.push("Shopee đã trích một phần tiền đơn để nạp ví quảng cáo, ở đây chỉ cộng phần còn lại");
  }
  if ((input.shopeeChannels ?? []).some((ch) => !ch.adsLinked)) {
    summary.notes.push("Shopee cần kết nối Hubsell Ads (ứng dụng quảng cáo riêng) để lấy tiền ads");
  }
  return summary;
}

/**
 * Khoảng lọc cho cột AdSpend.date (@db.Date, 00:00 UTC theo ngày sàn) từ khoảng
 * GIỜ VN của bộ lọc trang. Không đưa thẳng mốc giờ vào: so với cột DATE thì giờ
 * bị cắt, "hôm nay" 00:00 VN (= 17:00 UTC hôm qua) kéo luôn cả ngày hôm qua
 * (26/09/2026: dòng tiền "Hôm nay" = AdSpend 25 + 26/09). Thuần, có test.
 */
export function adSpendDateRange(range: { gte: Date; lte: Date }): { gte: Date; lte: Date } {
  return {
    gte: dateKeyToDbDate(toBusinessDateKey(range.gte)),
    lte: dateKeyToDbDate(toBusinessDateKey(range.lte)),
  };
}

/** Dòng AdSpend trong phạm vi gian + khoảng ngày (undefined = toàn bộ). */
export async function loadAdSpendRows(
  scope: Prisma.ChannelWhereInput,
  range?: { gte: Date; lte: Date }
): Promise<AdSpendRow[]> {
  const rows = await prisma.adSpend.findMany({
    where: { channel: scope, ...(range ? { date: adSpendDateRange(range) } : {}) },
    select: {
      channelId: true,
      date: true,
      amount: true,
      inOrderAmount: true,
      channel: { select: { channelName: true, shopName: true } },
    },
  });
  return rows.map((r) => ({
    channelId: r.channelId,
    channelName: r.channel.channelName,
    shopName: r.channel.shopName,
    date: r.date,
    amount: Number(r.amount),
    inOrderAmount: Number(r.inOrderAmount),
  }));
}

/**
 * Tiền quảng cáo sàn của kỳ trên ĐÚNG tập đơn tính doanh thu — MỘT cách gom cho
 * Tổng quan và Trợ lý hỏi đáp, cùng luật với Báo cáo dòng tiền: gian bị sàn thu
 * tiền quảng cáo ngay trong đơn (TikTok GMV Max, Shopee nạp ví quảng cáo) thì
 * khoản đó đã nằm trong tiền về ví, không cộng lần nữa.
 * `adsVat`: công tắc + mức thuế GTGT quảng cáo theo từng sàn (cấu hình thuế của shop).
 */
export async function platformAdsSpend(
  scope: Prisma.ChannelWhereInput,
  range: { gte: Date; lte: Date } | undefined,
  revenueRows: { channelId: string; adsCharged: number }[],
  adsVat: AdsVatSettings
): Promise<AdsSpendSummary> {
  const [rows, tiktokChannels, shopeeChannels] = await Promise.all([
    loadAdSpendRows(scope, range),
    loadTiktokAdsChannels(scope),
    loadShopeeAdsChannels(scope),
  ]);
  const chargedInOrderByChannel = new Map<string, number>();
  for (const r of revenueRows) {
    if (r.adsCharged === 0) continue;
    chargedInOrderByChannel.set(
      r.channelId,
      (chargedInOrderByChannel.get(r.channelId) ?? 0) + r.adsCharged
    );
  }
  return summarizeAdsSpend({
    rows,
    chargedInOrderByChannel,
    tiktokChannels,
    shopeeChannels,
    dateKey: toBusinessDateKey,
    adsVat,
  });
}

/**
 * Gian Shopee trong phạm vi + đã ủy quyền Hubsell Ads hay chưa. Hubsell Ads chưa cấu
 * hình (env) → Ads API đi app chính → coi như đã nối (cùng luật hasShopeeAdsAccess).
 */
export async function loadShopeeAdsChannels(scope: Prisma.ChannelWhereInput): Promise<ShopeeAdsChannel[]> {
  const configured = isHubsellAdsConfigured();
  const rows = await prisma.channel.findMany({
    where: { ...scope, channelName: "SHOPEE" },
    select: {
      id: true,
      shopName: true,
      appAuths: { where: { app: ChannelAppKind.HUBSELL_ADS }, select: { status: true } },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    shopName: c.shopName,
    adsLinked: !configured || c.appAuths[0]?.status === "ACTIVE",
  }));
}

/** Gian TikTok trong phạm vi + đã nối quảng cáo hay chưa. */
export async function loadTiktokAdsChannels(scope: Prisma.ChannelWhereInput): Promise<TiktokAdsChannel[]> {
  const rows = await prisma.channel.findMany({
    where: { ...scope, channelName: "TIKTOK" },
    select: { id: true, shopName: true, tiktokAdsStoreLink: { select: { id: true } } },
  });
  return rows.map((c) => ({ id: c.id, shopName: c.shopName, adsLinked: c.tiktokAdsStoreLink !== null }));
}
