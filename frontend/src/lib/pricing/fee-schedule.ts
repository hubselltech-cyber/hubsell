// ============================================================
// BẢNG PHÍ BA SÀN CHO MÀN "TÍNH GIÁ BÁN" (Trợ lý vận hành) — docs/TINH-GIA-BAN.md.
//
// MỘT NƠI DUY NHẤT giữ mức phí: sàn đổi phí thì THÊM một bản có `effectiveFrom` mới vào cuối
// mảng của sàn đó (không sửa bản cũ), màn tự đổi mức đúng ngày. Mỗi mức ghi nguồn + ngày soát.
//
// Mức phí % ở đây là mức sàn công bố, ĐÃ GỒM thuế GTGT của phí (sàn thu gộp). Tệp này không
// import gì của giao diện để test chạy được bằng node (src/lib/__tests__/pricing-*.test.ts).
// ============================================================

export type PricingPlatform = "SHOPEE" | "TIKTOK" | "LAZADA";
export type ShopType = "normal" | "mall";

export const PRICING_PLATFORMS: readonly PricingPlatform[] = ["SHOPEE", "TIKTOK", "LAZADA"];

/**
 * Căn cứ của một mức phí:
 *  - official: trang / tệp chính thức của sàn → hiện cố định;
 *  - reference: số tham khảo (đo trên đơn đã quyết toán ở Hubsell, hoặc mức kỳ trước của sàn) → điền sẵn,
 *               khách sửa được;
 *  - unknown:  chưa có nguồn chính thức → để trống, khách tự nhập mức sàn đang thu của shop.
 */
export type RateBasis = "official" | "reference" | "unknown";

export interface FeeLine {
  id: string;
  label: string;
  /** % trên giá bán sau giảm giá của shop. null = chưa có mức (basis "unknown"). */
  percent: number | null;
  /** Số tiền cố định mỗi đơn (đ). */
  perOrder: number;
  /** Trần của phần % cho mỗi sản phẩm (đ); null = không trần. */
  capPerItem: number | null;
  basis: RateBasis;
}

/** Tệp phí theo ngành dạng cây, sinh bởi tools/bang-phi-san/boc-bang-phi.py. */
export interface CategoryNode {
  /** Tên ngành ở cấp này. */
  n: string;
  /** Ngành con. */
  c?: CategoryNode[];
  /** Mức % của shop thường. */
  r?: number;
  /** Mức % của shop Mall. */
  m?: number;
  /** Mã ngành của sàn (Shopee, Lazada có; lát chọn sản phẩm sẽ khớp theo mã này). */
  id?: string;
  /**
   * Tên KHÁC của ngành, chỉ để tìm: tên sàn ghi trong tệp phí khi khác tên trên Seller Center
   * ("Áo thun" bị ghi "Áo Thể Thao"), và tên các ngành con sâu hơn cấp mà tệp phí dừng lại.
   */
  a?: string[];
}

export interface CategoryFeeFile {
  platform: string;
  effectiveFrom: string;
  source: string;
  leafCount: number;
  tree: CategoryNode[];
  /** Cây đã xếp theo cây ngành khách thấy trên sàn (tools/bang-phi-san/xep-theo-cay-san.mjs); trống = còn nguyên thứ tự tệp PDF. */
  arranged?: string;
}

export interface FeeSchedule {
  platform: PricingPlatform;
  /** Ngày bắt đầu áp dụng, dạng 2027-01-01 (giờ Việt Nam). */
  effectiveFrom: string;
  /** Ngày em mở trang nguồn để soát mức phí. */
  checkedOn: string;
  sourceLabel: string;
  sourceUrl: string;
  /** Tên sàn gọi khoản phí theo ngành ("Phí cố định" / "Phí hoa hồng"). */
  categoryFeeLabel: string;
  /** Nạp bảng phí theo ngành (tách tệp, chỉ tải khi mở màn). */
  loadCategories: () => Promise<CategoryFeeFile>;
  /** Phí shop nào cũng chịu, ngoài phí theo ngành. */
  required: FeeLine[];
  /** Gói shop tự đăng ký → nút bật tắt. */
  programs: FeeLine[];
}

const line = (
  id: string,
  label: string,
  rate: { percent?: number | null; perOrder?: number; capPerItem?: number; basis?: RateBasis }
): FeeLine => ({
  id,
  label,
  percent: rate.percent ?? null,
  perOrder: rate.perOrder ?? 0,
  capPerItem: rate.capPerItem ?? null,
  basis: rate.basis ?? "official",
});

const asFile = (mod: { default: unknown }) => mod.default as CategoryFeeFile;

/**
 * Các bản bảng phí của từng sàn, XẾP TĂNG DẦN theo `effectiveFrom`.
 *
 * Shopee + Lazada: mức áp dụng từ 01/01/2027 (thuế GTGT trên phí 8 % → 10 %), đọc ngày 25/12/2026.
 * TikTok Shop: mức đang áp dụng (hoa hồng shop thường từ 03/07/2026, Mall từ 20/10/2026, phí giao
 * dịch 6 % từ 09/05/2026); ngày 25/12/2026 chưa thấy TikTok thông báo đổi mức cho 2027.
 */
export const FEE_SCHEDULES: Record<PricingPlatform, FeeSchedule[]> = {
  SHOPEE: [
    {
      platform: "SHOPEE",
      effectiveFrom: "2027-01-01",
      checkedOn: "2026-12-25",
      sourceLabel: "Trung tâm hỗ trợ Người bán Shopee",
      sourceUrl: "https://banhang.shopee.vn/edu/article/29056",
      categoryFeeLabel: "Phí cố định",
      loadCategories: () => import("./data/shopee-2027-01-01.json").then(asFile),
      required: [
        line("transaction", "Phí xử lý giao dịch", { percent: 6.11 }),
        line("infrastructure", "Phí hạ tầng", { perOrder: 3056 }),
      ],
      programs: [
        line("voucher-xtra", "Voucher Xtra", { percent: 5.6, capPerItem: 50_000 }),
        line("piship", "PiShip", { perOrder: 2750 }),
      ],
    },
  ],
  TIKTOK: [
    {
      platform: "TIKTOK",
      effectiveFrom: "2026-07-03",
      checkedOn: "2026-12-25",
      sourceLabel: "Học viện Nhà bán hàng TikTok Shop",
      sourceUrl: "https://seller-vn.tiktok.com/university/essay?knowledge_id=8858869405370113&default_language=vi-VN",
      categoryFeeLabel: "Phí hoa hồng",
      loadCategories: () => import("./data/tiktok-2026-07-03.json").then(asFile),
      required: [
        line("transaction", "Phí giao dịch", { percent: 6 }),
        line("order-processing", "Phí xử lý đơn hàng", { perOrder: 3000 }),
      ],
      programs: [
        line("voucher-extra", "Voucher Extra", { percent: 5, capPerItem: 50_000 }),
        line("freeship-xtra", "Freeship Xtra", { basis: "unknown" }),
        // Hai mức dưới đây đo trên đơn TikTok đã quyết toán ở Hubsell (cột feeShipGuarantee,
        // feeBonusCashback của bảng quyết toán), TikTok không công bố thành một con số.
        line("shipping-refund", "Hoàn phí vận chuyển", { perOrder: 1620, basis: "reference" }),
        line("bonus-cashback", "Bonus Cashback", { percent: 1.5, basis: "reference" }),
      ],
    },
  ],
  LAZADA: [
    {
      platform: "LAZADA",
      effectiveFrom: "2027-01-01",
      checkedOn: "2026-12-25",
      sourceLabel: "Trung tâm hỗ trợ Lazada Seller Center",
      sourceUrl: "https://sellercenter.lazada.vn/helpcenter/s/faq/knowledge?language=vi&m_station=BuyerHelp&questionId=1000149699",
      categoryFeeLabel: "Phí cố định",
      loadCategories: () => import("./data/lazada-2027-01-01.json").then(asFile),
      required: [
        line("order-processing", "Phí xử lý đơn hàng", { percent: 6.11 }),
        line("infrastructure", "Phí hạ tầng", { perOrder: 3056 }),
      ],
      programs: [
        // Lazada công bố 3,93 % (đã gồm thuế GTGT 8 %), chưa đăng mức cho 2027 → khách sửa được.
        line("voucher-max", "Voucher Max", { percent: 3.93, capPerItem: 100_000, basis: "reference" }),
        line("freeship-max", "Freeship Max", { basis: "unknown" }),
      ],
    },
  ],
};

/** Ngày hôm nay theo giờ Việt Nam, dạng 2026-12-25 (mức phí đổi theo ngày Việt Nam). */
export function vietnamDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Bản bảng phí đang áp dụng ở ngày `date`: bản mới nhất có `effectiveFrom` ≤ ngày đó.
 * Chưa tới ngày của bản đầu tiên (Shopee, Lazada trước 01/01/2027) → dùng bản đầu và báo
 * `upcoming` để màn ghi rõ "tính theo mức áp dụng từ …": giá khách đặt hôm nay bán sang kỳ mới,
 * và mức mới cao hơn nên không tính hụt phí.
 */
export function scheduleFor(platform: PricingPlatform, date: string = vietnamDate()): { schedule: FeeSchedule; upcoming: boolean } {
  const list = FEE_SCHEDULES[platform];
  const current = [...list].reverse().find((s) => s.effectiveFrom <= date);
  return current ? { schedule: current, upcoming: false } : { schedule: list[0], upcoming: true };
}

/**
 * Thuế sàn khấu trừ thay cho hộ, cá nhân kinh doanh: 1 % GTGT + 0,5 % TNCN trên doanh thu.
 * Cùng con số với PLATFORM_TAX_RATE ở backend/src/config/tax-config.ts; công ty không bị khấu trừ.
 */
export const HOUSEHOLD_TAX_PERCENT = 1.5;
