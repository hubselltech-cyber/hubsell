import { HOUSEHOLD_TAX_PERCENT, PRICING_PLATFORMS, type FeeLine, type FeeSchedule, type PricingPlatform, type ShopType } from "@/lib/pricing/fee-schedule";
import { parsePercent, type Deduction } from "@/lib/pricing/price-calc";

/**
 * TRẠNG THÁI MÀN "TÍNH GIÁ BÁN" — xếp theo mô hình cây của Hubsell (docs/MO-HINH-CAY-SAN-PHAM-SAN.md),
 * để lát sau (chọn sản phẩm có sẵn, lấy phí thật của gian) điền đúng tầng mà không phải đổi hình dạng:
 *
 *   GIAN (ShopSetup)            loại shop + gói shop đăng ký: thuộc về gian, mọi sản phẩm của gian chịu chung.
 *   SẢN PHẨM SÀN (ListingSetup) ngành hàng trên sàn đó (mỗi sàn một cây ngành riêng) + giá bán trên gian đó.
 *   LÁ (cost, extraCost)        giá vốn đi theo lá (bất biến B7): một con số dùng chung cho cả ba sàn.
 *
 * Ô nhập giữ CHUỖI khách gõ (tiền: chữ số thô của CurrencyInput; %: nguyên văn "5,6") để gõ dở không bị sửa.
 */
export interface ShopSetup {
  shopType: ShopType;
  /** Gói đang bật, theo mã khoản phí của bảng phí. */
  programs: Record<string, boolean>;
  /** Mức % khách tự sửa cho các gói chưa có mức chính thức. */
  rates: Record<string, string>;
  /**
   * "Phí khác": % giá bán khách tự nhập cho khoản sàn thu mà bảng phí chưa có (gói mới của sàn, bậc PLUS,
   * phí riêng của ngành…). Rỗng = không có. Khoản cố định theo đơn thì nhập ở ô "Đóng gói, chi phí khác".
   */
  otherFee: string;
}

export interface ListingSetup {
  /** Khóa ngành (CategoryLeaf.key) trong cây ngành của sàn; null = chưa chọn. */
  categoryKey: string | null;
  price: string;
}

export interface PricingState {
  cost: string;
  extraCost: string;
  /** Mức lãi muốn đạt, % giá bán. */
  margin: string;
  tax: boolean;
  affiliateOn: boolean;
  affiliate: string;
  adsOn: boolean;
  ads: string;
  shops: Record<PricingPlatform, ShopSetup>;
  listings: Record<PricingPlatform, ListingSetup>;
}

const byPlatform = <T>(make: () => T) => Object.fromEntries(PRICING_PLATFORMS.map((p) => [p, make()])) as Record<PricingPlatform, T>;

/**
 * Mặc định lần đầu mở: thuế khấu trừ BẬT (tính dư an toàn hơn tính thiếu; công ty thì tắt), mọi gói TẮT
 * (khách bật đúng gói shop mình đăng ký), mức lãi 10 % chỉ là điểm bắt đầu để có giá gợi ý.
 */
export function defaultState(): PricingState {
  return {
    cost: "",
    extraCost: "",
    margin: "10",
    tax: true,
    affiliateOn: false,
    affiliate: "",
    adsOn: false,
    ads: "",
    shops: byPlatform<ShopSetup>(() => ({ shopType: "normal", programs: {}, rates: {}, otherFee: "" })),
    listings: byPlatform<ListingSetup>(() => ({ categoryKey: null, price: "" })),
  };
}

/** Lưu trên trình duyệt để lần sau mở lại còn nguyên gói, ngành, giá đang tính dở. Không gửi máy chủ. */
const STORAGE_KEY = "hubsell.pricing.v1";

export function loadState(): PricingState {
  const base = defaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<PricingState>;
    const merged: PricingState = { ...base, ...saved, shops: base.shops, listings: base.listings };
    for (const p of PRICING_PLATFORMS) {
      merged.shops[p] = { ...base.shops[p], ...saved.shops?.[p] };
      // Trường thêm sau (bản lưu cũ chưa có) hoặc bị ghi sai kiểu → về rỗng, không để màn vỡ.
      if (typeof merged.shops[p].otherFee !== "string") merged.shops[p].otherFee = "";
      merged.listings[p] = { ...base.listings[p], ...saved.listings?.[p] };
    }
    return merged;
  } catch {
    // Dữ liệu lưu hỏng hoặc trình duyệt chặn lưu → dùng mặc định, không chặn màn.
    return base;
  }
}

export function saveState(state: PricingState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Chế độ riêng tư / hết chỗ: bỏ qua, màn vẫn tính bình thường.
  }
}

/** Mã khoản trừ của dòng "Phí khác" (không trùng mã gói nào trong bảng phí). */
export const OTHER_FEE_ID = "other";

export const toNumber = (digits: string): number => Number(digits) || 0;

/** Gói này khách có sửa được mức % không: mọi gói tính theo % mà mức không lấy từ trang chính thức. */
export const isEditable = (line: FeeLine): boolean => line.basis !== "official" && line.perOrder === 0;

/** Chữ đang nằm trong ô % của một gói: khách đã sửa thì lấy chữ khách gõ, chưa thì mức điền sẵn. */
export function programRateText(line: FeeLine, shop: ShopSetup): string {
  return shop.rates[line.id] ?? (line.percent === null ? "" : String(line.percent).replace(".", ","));
}

/** Mức % đang áp cho một gói; null = gói bật nhưng chưa có mức (khách chưa nhập hoặc nhập sai). */
export function programPercent(line: FeeLine, shop: ShopSetup): number | null {
  return isEditable(line) ? parsePercent(programRateText(line, shop)) : line.percent;
}

/**
 * Danh sách khoản trừ đang áp dụng cho một sàn, theo đúng thứ tự hiện trên màn: phí theo ngành → phí bắt
 * buộc → gói đang bật → phí khác → thuế → tiếp thị. Gói bật mà chưa có mức thì tính 0 đ (màn nhắc khách nhập).
 */
export function buildDeductions(state: PricingState, schedule: FeeSchedule, categoryPercent: number): Deduction[] {
  const shop = state.shops[schedule.platform];
  const out: Deduction[] = [{ id: "category", label: schedule.categoryFeeLabel, group: "category", percent: categoryPercent, cap: null, perOrder: 0 }];
  for (const l of schedule.required) {
    out.push({ id: l.id, label: l.label, group: "required", percent: l.percent ?? 0, cap: l.capPerItem, perOrder: l.perOrder });
  }
  for (const l of schedule.programs) {
    if (!shop.programs[l.id]) continue;
    out.push({ id: l.id, label: l.label, group: "program", percent: programPercent(l, shop) ?? 0, cap: l.capPerItem, perOrder: l.perOrder });
  }
  const other = parsePercent(shop.otherFee);
  if (other) out.push({ id: OTHER_FEE_ID, label: "Phí khác", group: "program", percent: other, cap: null, perOrder: 0 });
  if (state.tax) out.push({ id: "tax", label: "Thuế sàn khấu trừ", group: "tax", percent: HOUSEHOLD_TAX_PERCENT, cap: null, perOrder: 0 });
  const affiliate = state.affiliateOn ? parsePercent(state.affiliate) : null;
  if (affiliate) out.push({ id: "affiliate", label: "Hoa hồng tiếp thị liên kết", group: "marketing", percent: affiliate, cap: null, perOrder: 0 });
  const ads = state.adsOn ? parsePercent(state.ads) : null;
  if (ads) out.push({ id: "ads", label: "Quảng cáo", group: "marketing", percent: ads, cap: null, perOrder: 0 });
  return out;
}
