// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — LUẬT TÍNH (hàm thuần, không đọc database, không gọi sàn)
// docs/FLASH-SALE-TU-DONG.md · khảo sát + số đo: docs/FLASH-SALE-TU-DONG-KHAO-SAT.md
//
// Một nơi cho: khung giờ (nhận diện, ghép chiến dịch ↔ khung của sàn, lúc đưa lên sàn), giá khuyến mãi,
// rào "không lỗ", tồn khuyến mãi. Worker (run.ts) và màn hình (routes/flash-sale.ts) cùng gọi các hàm
// này nên con số khách thấy = con số gửi sàn.
//
// Cây: Gian → Chiến dịch (MỘT khung giờ) → Sản phẩm sàn → Lá. Giá + tồn khuyến mãi tính ở LÁ, danh
// tính là ID sàn. Chỗ hai sàn khác nhau nằm ở PLATFORM_TRAITS — các hàm dưới nhận luật của sàn làm tham số.
// ============================================================

/**
 * Giảm theo % thì giá khuyến mãi làm tròn XUỐNG tới 100 đ. SỐ TỰ CHỌN (không phải luật của sàn): giá
 * lẻ từng đồng trông xấu; làm tròn xuống để mức giảm thật không thấp hơn mức khách đặt. Giảm theo số
 * tiền thì giữ đúng số khách nhập.
 */
export const PRICE_STEP = 100;

// ───────────────────────── Luật riêng từng sàn ─────────────────────────

/**
 * NHỮNG ĐIỂM HAI SÀN KHÁC NHAU, gom một chỗ. Luật tính, bộ chạy, API và màn hình đều đọc từ đây thay vì
 * rẽ nhánh theo tên sàn ở từng nơi → thêm sàn = thêm một dòng ở PLATFORM_TRAITS + một bản driver.
 */
export interface PlatformTraits {
  /**
   * "platform": khung giờ do SÀN định, shop chỉ được chọn (Shopee). "free": shop tự đặt giờ bắt đầu / kết
   * thúc (TikTok — Create Activity nhận begin_time / end_time bất kỳ, tối thiểu 10 phút).
   */
  slotMode: "platform" | "free";
  /** Sàn cắt riêng tồn cho đợt từ lúc đợt được tạo → phải đọc lại phần sàn giữ, có lưới đỡ nhả tồn. */
  holdsStock: boolean;
  /**
   * Khi không đặt biến FLASH_SALE_MODE: true = GỬI LỆNH GHI THẬT lên sàn, false = chạy thử. Chỉ bật cho sàn
   * đã đo đủ lệnh ghi trên gian nhà (run.ts › flashSaleMode).
   */
  liveByDefault: boolean;
  /** Dòng đơn mang mã đợt của sàn → gom được số đơn / lãi của từng đợt (services/flash-sale/results.ts). */
  ordersCarrySessionId: boolean;
  /** Trần số SẢN PHẨM một chiến dịch. */
  maxProducts: number;
  /** Mức giảm thật cho phép (%), tính trên giá ở `discountBase`. */
  discountMinPercent: number;
  discountMaxPercent: number;
  /**
   * Sàn tính mức giảm trên giá nào: "original" = giá GỐC chưa trừ khuyến mãi đang chạy; "list" = giá đang
   * bán. Giá Flash Sale thì ở sàn nào cũng phải THẤP hơn giá đang bán — đó là rào của Hubsell (planLeaf).
   */
  discountBase: "original" | "list";
  /** true = ô số lượng được bỏ trống, nghĩa là không giới hạn số bán ở giá Flash Sale. */
  stockLimitOptional: boolean;
  /** Số lượng tối đa một phân loại khi có đặt. */
  promoStockMax: number;
  /** Giới hạn mua mỗi khách tối đa (0 = không giới hạn). */
  purchaseLimitMax: number;
}

/**
 * SHOPEE — đo trên gian thật 21–22/12/2026 (khảo sát mục 7.2–7.4): tối đa 10 sản phẩm mỗi đợt (41 gian
 * đang chạy), mức giảm 5–90 % và tồn khuyến mãi tối đa 1.000 mỗi phân loại (get_item_criteria, bộ điều
 * kiện chặt hơn trong hai bộ), sàn giữ tồn từ lúc tạo đợt, dòng đơn ghi mã đợt (đo 24/12).
 * Mức giảm 5 % tính trên GIÁ GỐC, không phải giá đang bán — đo 29/12/2026 trên gian nhà bằng lệnh ghi
 * (docs/FLASH-SALE-TU-DONG.md mục 8b): sản phẩm giá gốc 350.000, đang bán 269.000; sàn nhận 268.000,
 * 269.000, 300.000, 332.500 (đúng 5,0 %), từ chối 333.000 (4,86 %) và 340.000. Sàn KHÔNG chặn giá Flash
 * Sale cao hơn giá đang bán.
 * GỬI SÀN THẬT mặc định từ 29/12/2026 (anh Trung: "Làm trọn vẹn, push lên cho khách dùng thật luôn"): lệnh
 * tạo đợt / thêm phân loại / xóa / tắt đã gọi thật trên gian nhà ngày 22, 24 và 29/12.
 * TikTok vẫn chạy thử mặc định: CHƯA gọi lệnh ghi nào của TikTok trên gian thật (docs mục 7c, chín điểm chưa đo).
 *
 * TIKTOK — tài liệu Promotion API đọc 21/12 và 26/12/2026 + số đo 23/12 (khảo sát mục 3, 7.5, 7.9):
 *   · không có khung giờ của sàn; đợt shop tự tạo KHÔNG giữ tồn (252 gian, 625 SKU đang chạy);
 *   · 622 / 625 SKU đang chạy không đặt giới hạn số lượng → ô số lượng được bỏ trống;
 *   · giới hạn mua mỗi khách 1–99 (tài liệu Update Activity Product);
 *   · đơn Việt Nam KHÔNG mang mã đợt (đo 29/10/2026);
 *   · tài liệu không nêu khoảng mức giảm cố định ("varies based on products and regions") → 1–99 % chỉ
 *     để chặn số vô nghĩa, sàn tự từ chối từng sản phẩm ngoài mức của nó;
 *   · 30 sản phẩm một chiến dịch và 1.000 cái một phân loại là SỐ TỰ CHỌN (sàn cho tới 10.000 sản phẩm một
 *     đợt, 300 SKU một lệnh) để mọi câu đọc của một chiến dịch có trần. CHƯA đo trần số lượng thật của sàn.
 */
export const PLATFORM_TRAITS = {
  SHOPEE: {
    slotMode: "platform",
    holdsStock: true,
    liveByDefault: true,
    ordersCarrySessionId: true,
    maxProducts: 10,
    discountMinPercent: 5,
    discountMaxPercent: 90,
    discountBase: "original",
    stockLimitOptional: false,
    promoStockMax: 1000,
    purchaseLimitMax: 999,
  },
  TIKTOK: {
    slotMode: "free",
    holdsStock: false,
    liveByDefault: false,
    ordersCarrySessionId: false,
    maxProducts: 30,
    discountMinPercent: 1,
    discountMaxPercent: 99,
    discountBase: "list",
    stockLimitOptional: true,
    promoStockMax: 1000,
    purchaseLimitMax: 99,
  },
} as const satisfies Record<string, PlatformTraits>;

export type FlashSalePlatform = keyof typeof PLATFORM_TRAITS;

/** Luật của một sàn; null = sàn chưa chạy được tính năng. */
export function platformTraits(platform: string): PlatformTraits | null {
  return Object.prototype.hasOwnProperty.call(PLATFORM_TRAITS, platform) ? PLATFORM_TRAITS[platform as FlashSalePlatform] : null;
}

/**
 * "ĐƯA LÊN SÀN TRƯỚC GIỜ CHẠY" (phút) — anh Trung 23/12/2026: "Ví dụ lên trước 5 phút hoặc 10 phút".
 * Sàn giữ tồn từ lúc đợt được tạo nên càng sát giờ càng ít ôm tồn.
 * ĐÃ ĐO 24/12/2026 trên gian nhà, khung 17:00 (khảo sát mục 7.8): tạo đợt + thêm sản phẩm ở mốc 10 phút
 * và mốc 5 phút sàn đều nhận ngay (tạo ~0,3 giây, cả hai lệnh ~0,9 giây), phân loại được bật luôn, đợt tạo
 * ở mốc 5 phút vẫn chạy đúng 17:00. Mức 5 là mức NHỎ NHẤT đã đo; 30 và 60 là mức rộng hơn cho khách muốn
 * xem lại trên sàn trước giờ chạy. Mặc định 10 (số tự chọn): còn chỗ cho vài lần thử lại 45 giây nếu sàn
 * lỗi tạm. Đổi ở đây là đổi cả màn hình lẫn worker.
 */
export const LEAD_MINUTES_OPTIONS = [5, 10, 30, 60] as const;
export const LEAD_MINUTES_DEFAULT = 10;
/**
 * Còn ít hơn ngần này tới giờ chạy thì thôi không tạo. Số TỰ CHỌN: hai lệnh tạo + thêm chỉ mất ~1 giây
 * (đo 24/12), 90 giây là chỗ cho các lần thử lại thêm sản phẩm (tổng 35 giây) + đọc lại phần sàn giữ.
 * CHƯA ĐO sàn có nhận đợt tạo dưới 5 phút trước giờ chạy không — nếu sàn từ chối thì đợt ghi lỗi, mất
 * khung đó, không hại gì khác.
 */
export const MIN_CREATE_MARGIN_MS = 90_000;

export type DiscountMode = "PERCENT" | "AMOUNT";

/**
 * Cách đặt SỐ LƯỢNG của một sản phẩm trong chiến dịch: "COUNT" = số cái mỗi phân loại; "PERCENT" = số % của
 * số còn bán được của từng phân loại lúc đưa lên sàn (anh Trung 29/12/2026: "theo % số lượng hàng tồn… lấy
 * phần chẵn"). Ghi đè riêng ở lá luôn là số cái.
 */
export type StockMode = "COUNT" | "PERCENT";
/** Khoảng % tồn khách được nhập. 100 = đưa hết số còn bán được vào đợt (vẫn kẹp trần của sàn). */
export const STOCK_PERCENT_MIN = 1;
export const STOCK_PERCENT_MAX = 100;

// ───────────────────────── Khung giờ ─────────────────────────

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, "0");

export interface SlotLike {
  timeslotId: string;
  startAt: Date;
  endAt: Date;
}

/** Khung giờ theo đồng hồ Việt Nam: phút bắt đầu / kết thúc trong ngày (kết thúc 1440 = 24:00) + ngày. */
export interface SlotClock {
  startMin: number;
  endMin: number;
  /** "2026-12-24" theo lịch Việt Nam. */
  dateKey: string;
}

/**
 * Một khung của sàn → giờ đồng hồ Việt Nam. Khung phải được nhận diện bằng CẢ giờ bắt đầu lẫn giờ kết
 * thúc: ngày sale sàn dùng bộ khung khác hẳn ngày thường (có khung 12:00–12:30, 15:00–18:00… — đo
 * 23/12/2026), chỉ so giờ bắt đầu là ghép nhầm.
 */
export function slotClock(slot: Pick<SlotLike, "startAt" | "endAt">): SlotClock {
  const s = new Date(slot.startAt.getTime() + VN_OFFSET_MS);
  const startMin = s.getUTCHours() * 60 + s.getUTCMinutes();
  const lengthMin = Math.round((slot.endAt.getTime() - slot.startAt.getTime()) / 60_000);
  return { startMin, endMin: startMin + lengthMin, dateKey: s.toISOString().slice(0, 10) };
}

/** "12:00–15:00" (kết thúc nửa đêm viết 24:00). */
export function slotLabel(startMin: number, endMin: number): string {
  const hm = (m: number) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
  return `${hm(startMin)}–${hm(endMin)}`;
}

/** Khung hợp lệ: nằm trọn trong một ngày, dài ít nhất 10 phút. */
export function validSlotMinutes(startMin: number, endMin: number): boolean {
  return Number.isInteger(startMin) && Number.isInteger(endMin) && startMin >= 0 && endMin <= 1440 && endMin - startMin >= 10;
}

export interface CampaignSchedule {
  id: string;
  slotStartMin: number;
  slotEndMin: number;
  repeatDaily: boolean;
  /** "2026-12-24" — chỉ dùng khi không lặp lại. */
  runDateKey: string | null;
  leadMinutes: number;
  enabled: boolean;
}

/** Chiến dịch có chạy ở khung này của sàn không: đúng giờ bắt đầu + kết thúc, và đúng ngày nếu không lặp lại. */
export function campaignMatchesSlot(c: CampaignSchedule, slot: Pick<SlotLike, "startAt" | "endAt">): boolean {
  const k = slotClock(slot);
  if (k.startMin !== c.slotStartMin || k.endMin !== c.slotEndMin) return false;
  return c.repeatDaily || c.runDateKey === k.dateKey;
}

/**
 * Lúc đưa đợt lên sàn = giờ chạy − số phút khách đặt − độ lệch của gian. Độ lệch đẩy mốc SỚM hơn (không
 * bao giờ muộn hơn mức khách đặt) để các gian — vốn chung giờ khung của sàn — không gọi sàn cùng một giây.
 */
export function createAtOf(slotStart: Date, leadMinutes: number, spreadOffsetMs: number): Date {
  return new Date(slotStart.getTime() - leadMinutes * 60_000 - spreadOffsetMs);
}

export interface DueSession<C extends CampaignSchedule> {
  campaign: C;
  slot: SlotLike;
  createAt: Date;
}

/**
 * Các (chiến dịch, khung) của một gian từ `now` trở đi, khung gần nhất trước — mỗi chiến dịch đang bật
 * ghép với mọi khung sàn mở đúng giờ của nó.
 */
export function upcomingSessions<C extends CampaignSchedule>(campaigns: C[], slots: SlotLike[], now: Date, spreadOffsetMs: number): DueSession<C>[] {
  const out: DueSession<C>[] = [];
  for (const slot of slots) {
    if (slot.startAt.getTime() <= now.getTime()) continue;
    for (const campaign of campaigns) {
      if (!campaign.enabled || !campaignMatchesSlot(campaign, slot)) continue;
      out.push({ campaign, slot, createAt: createAtOf(slot.startAt, campaign.leadMinutes, spreadOffsetMs) });
    }
  }
  return out.sort((a, b) => a.slot.startAt.getTime() - b.slot.startAt.getTime());
}

/** Đã tới lúc đưa lên sàn và vẫn còn kịp (chưa sát giờ quá mức tạo được). */
export function isDue(s: Pick<DueSession<CampaignSchedule>, "slot" | "createAt">, now: Date): boolean {
  const t = now.getTime();
  return t >= s.createAt.getTime() && t <= s.slot.startAt.getTime() - MIN_CREATE_MARGIN_MS;
}

/**
 * BỘ KHUNG CỦA SÀN, gom theo "kiểu ngày": các ngày có cùng bộ khung thành một nhóm. Nhóm nhiều ngày
 * nhất = ngày thường, các nhóm còn lại = ngày sale (kèm đúng những ngày đó). Màn chọn khung và nút sao
 * chép lấy danh sách từ đây — không viết cứng khung nào.
 */
export interface SlotPattern {
  kind: "normal" | "sale";
  /** Các ngày (theo lịch Việt Nam) sàn mở bộ khung này trong tầm nhìn hiện có. */
  dates: string[];
  slots: { startMin: number; endMin: number }[];
}

export function slotPatterns(slots: SlotLike[]): SlotPattern[] {
  const byDate = new Map<string, { startMin: number; endMin: number }[]>();
  for (const s of slots) {
    const k = slotClock(s);
    byDate.set(k.dateKey, [...(byDate.get(k.dateKey) ?? []), { startMin: k.startMin, endMin: k.endMin }]);
  }
  const groups = new Map<string, SlotPattern>();
  for (const [date, list] of [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const sorted = list.sort((a, b) => a.startMin - b.startMin);
    const key = sorted.map((x) => `${x.startMin}-${x.endMin}`).join(",");
    const g = groups.get(key) ?? { kind: "sale" as const, dates: [], slots: sorted };
    g.dates.push(date);
    groups.set(key, g);
  }
  const out = [...groups.values()].sort((a, b) => b.dates.length - a.dates.length);
  // Ngày ĐẦU của tầm nhìn có thể thiếu các khung đã qua → bộ khung "cụt" của nó không phải một kiểu ngày riêng.
  const full = out.filter((g, i) => i === 0 || !out.some((o) => o !== g && g.slots.every((x) => o.slots.some((y) => y.startMin === x.startMin && y.endMin === x.endMin))));
  if (full[0]) full[0].kind = "normal";
  return full;
}

/** Bộ khung đo 23/12/2026 trên gian thật (khảo sát mục 7.7) — CHỈ để dựng khung dự kiến khi chưa hỏi được sàn. */
const NORMAL_DAY: [number, number][] = [[0, 120], [120, 540], [540, 720], [720, 900], [900, 1020], [1020, 1140], [1140, 1260], [1260, 1440]];
export const SYNTHETIC_SLOT_PREFIX = "du-kien-";

/**
 * Khung giờ DỰ KIẾN khi chưa hỏi được sàn (máy không có token): bộ 8 khung ngày thường cho vài ngày tới.
 * Mã khung bắt đầu bằng "du-kien-" và KHÔNG BAO GIỜ được gửi lên sàn (run.ts chặn).
 */
export function syntheticSlots(now: Date, days = 4): SlotLike[] {
  const vnMidnight = Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
  const out: SlotLike[] = [];
  for (let d = 0; d < days; d++) {
    for (const [a, b] of NORMAL_DAY) {
      const startAt = new Date(vnMidnight + d * DAY_MS + a * 60_000);
      out.push({ timeslotId: `${SYNTHETIC_SLOT_PREFIX}${startAt.getTime() / 1000}`, startAt, endAt: new Date(vnMidnight + d * DAY_MS + b * 60_000) });
    }
  }
  return out.filter((s) => s.startAt.getTime() > now.getTime());
}

export const FREE_SLOT_PREFIX = "tu-dat-";
/** Sàn cho shop tự đặt giờ: dựng sẵn khung của hôm nay + ngần này ngày tới (đủ cho mốc đưa lên sàn kế tiếp). */
const FREE_SLOT_DAYS_AHEAD = 2;

/**
 * KHUNG GIỜ Ở SÀN CHO SHOP TỰ ĐẶT GIỜ (TikTok): không có gì để hỏi sàn — khung chính là giờ khách đặt cho
 * chiến dịch, dựng cho từng ngày chiến dịch chạy. Mã khung ghép từ giờ bắt đầu + kết thúc nên một chiến
 * dịch một ngày chỉ ra đúng một mã (dòng đợt duy nhất theo gian + mã khung).
 */
export function freeSlots(campaigns: Pick<CampaignSchedule, "slotStartMin" | "slotEndMin" | "repeatDaily" | "runDateKey">[], now: Date): SlotLike[] {
  const vnMidnight = Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
  const out = new Map<string, SlotLike>();
  for (const c of campaigns) {
    const days = c.repeatDaily
      ? Array.from({ length: FREE_SLOT_DAYS_AHEAD + 1 }, (_, d) => vnMidnight + d * DAY_MS)
      : c.runDateKey
        ? [new Date(`${c.runDateKey}T00:00:00Z`).getTime() - VN_OFFSET_MS]
        : [];
    for (const day of days) {
      const startAt = new Date(day + c.slotStartMin * 60_000);
      if (startAt.getTime() <= now.getTime()) continue;
      const endAt = new Date(day + c.slotEndMin * 60_000);
      const timeslotId = `${FREE_SLOT_PREFIX}${startAt.getTime() / 1000}-${endAt.getTime() / 1000}`;
      out.set(timeslotId, { timeslotId, startAt, endAt });
    }
  }
  return [...out.values()].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/** Hai khung trong ngày có chồng giờ lên nhau không (đầu mút chạm nhau thì không tính). */
export function slotsOverlap(a: { startMin: number; endMin: number }, b: { startMin: number; endMin: number }): boolean {
  return a.startMin < b.endMin && b.startMin < a.endMin;
}

// ───────────────────────── Giá, rào không lỗ, tồn khuyến mãi ─────────────────────────

/** Vì sao một phân loại không vào đợt. Chữ cho khách ở leafReasonText. */
export type LeafSkipReason = "excluded" | "no_price" | "not_below_list" | "discount_range" | "below_floor" | "no_stock" | "stock_percent_low";

/** Câu cho khách về lý do một phân loại không vào đợt. */
export function leafReasonText(reason: LeafSkipReason, traits: PlatformTraits): string {
  switch (reason) {
    case "excluded":
      return "Bạn đã tắt phân loại này";
    case "no_price":
      return "Chưa có giá bán trên sàn";
    case "not_below_list":
      return "Giá Flash Sale phải thấp hơn giá đang bán";
    case "discount_range":
      return `Mức giảm phải từ ${traits.discountMinPercent}% đến ${traits.discountMaxPercent}%${traits.discountBase === "original" ? " so với giá gốc" : ""}`;
    case "below_floor":
      return "Giá khuyến mãi thấp hơn giá hòa vốn";
    case "no_stock":
      return "Hết hàng có thể bán";
    case "stock_percent_low":
      return "Mức % tồn kho đang đặt chưa đủ 1 cái";
  }
}

/** Giá khuyến mãi từ giá đang bán + mức giảm (% hoặc số tiền). Không bao giờ âm. */
export function promoPriceOf(listPrice: number, mode: DiscountMode, value: number): number {
  if (!(listPrice > 0)) return 0;
  if (mode === "AMOUNT") return Math.max(0, Math.floor(listPrice - value));
  const raw = (listPrice * (100 - value)) / 100;
  const stepped = Math.floor(raw / PRICE_STEP) * PRICE_STEP;
  // Hàng rất rẻ (dưới một bậc làm tròn) thì giữ số nguyên đồng thay vì về 0.
  return stepped > 0 ? stepped : Math.max(0, Math.floor(raw));
}

/**
 * GIÁ HÒA VỐN của một phân loại: giá thấp nhất mà sau phí sàn không lỗ: giá − giá vốn − phí × giá ≥ 0
 * ⇔ giá ≥ giá vốn / (1 − phí). Chưa có giá vốn → null ("chưa tính được", không đoán).
 */
export function floorPriceOf(cost: number, feeRate: number): number | null {
  if (!(cost > 0)) return null;
  const keep = 1 - feeRate;
  return keep <= 0 ? Number.MAX_SAFE_INTEGER : Math.ceil(cost / keep);
}

/** Lãi ước tính mỗi cái ở một mức giá (sau phí sàn). null khi chưa có giá vốn. */
export function unitProfitOf(price: number, cost: number, feeRate: number): number | null {
  if (!(cost > 0)) return null;
  return Math.round(price - cost - price * feeRate);
}

/** Tồn khuyến mãi của một phân loại: số khách đặt, không vượt số còn bán được và trần của sàn. */
export function promoStockOf(available: number, wanted: number, platformMax: number): number {
  if (!(available > 0) || !(wanted > 0)) return 0;
  return Math.min(Math.floor(wanted), Math.floor(available), platformMax);
}

/**
 * SỐ LƯỢNG THEO % TỒN: phần NGUYÊN của (số còn bán được × % ÷ 100). Ra 0 (ví dụ 10 % của 7 cái) thì phân
 * loại không vào đợt — anh Trung chốt 29/12/2026 "Bỏ khỏi đợt", KHÔNG ép lên 1 cái (phân loại còn 1 cái
 * mà ép 1 là đưa 100 %, ngược ý giữ hàng). Hai số đều nguyên nên phép chia không lệch dấu phẩy động.
 */
export function percentStockOf(available: number, percent: number): number {
  if (!(available > 0) || !(percent > 0)) return 0;
  return Math.floor((Math.floor(available) * Math.min(STOCK_PERCENT_MAX, Math.floor(percent))) / 100);
}

/** Số lượng khách nhập có hợp lệ không theo cách đặt (kiểm lúc lưu). Ở sàn cho bỏ trống, 0 cái = không giới hạn. */
export function validStock(mode: StockMode, value: number, traits: Pick<PlatformTraits, "stockLimitOptional" | "promoStockMax">): boolean {
  if (!Number.isInteger(value)) return false;
  if (mode === "PERCENT") return value >= STOCK_PERCENT_MIN && value <= STOCK_PERCENT_MAX;
  return (traits.stockLimitOptional && value === 0) || (value >= 1 && value <= traits.promoStockMax);
}

export interface LeafInput {
  externalId: string;
  variantName: string | null;
  channelSku: string;
  /** Giá đang bán trên sàn (đã gồm khuyến mãi đang chạy của shop). */
  listPrice: number;
  /** Giá gốc trên sàn khi cao hơn giá đang bán; null / thiếu = bằng giá đang bán hoặc chưa biết. */
  originalPrice?: number | null;
  /** Giá vốn hiệu lực (lib/cost-price › effectiveSkuCost); 0 = chưa có. */
  cost: number;
  /** Số còn bán được để đưa vào đợt (đã trừ đơn đang giữ + phần sàn / gian khác đang giữ). */
  available: number;
  /** Đã nối Tổng kho + bật đồng bộ tồn → `available` lấy từ Tổng kho. */
  linked: boolean;
  override?: { promoPrice?: number | null; promoStock?: number | null; excluded?: boolean } | null;
}

export interface ProductRule {
  discountMode: DiscountMode;
  discountValue: number;
  /** Cách đặt số lượng; thiếu = "COUNT". */
  stockMode?: StockMode;
  /**
   * Số lượng mỗi phân loại theo `stockMode`: số cái (0 = không giới hạn, chỉ ở sàn cho bỏ trống —
   * PlatformTraits.stockLimitOptional) hoặc số % của số còn bán được.
   */
  promoStock: number;
  allowLoss: boolean;
}

export interface LeafPlan {
  externalId: string;
  variantName: string | null;
  channelSku: string;
  listPrice: number;
  /** Giá làm mốc tính mức giảm theo luật của sàn: giá gốc (sàn tính trên giá gốc và có giá gốc), ngược lại giá đang bán. */
  basePrice: number;
  promoPrice: number;
  /** Mức giảm THẬT so với `basePrice` (%), một chữ số thập phân — chỉ để hiển thị; luật so bằng số nguyên đồng. */
  discountPercent: number;
  /** Số lượng đưa vào đợt; 0 khi `unlimited`. */
  promoStock: number;
  /** Không giới hạn số bán ở giá Flash Sale (bán tới khi hết tồn hoặc hết giờ). */
  unlimited: boolean;
  available: number;
  cost: number;
  /** null = chưa có giá vốn nên chưa tính được. */
  floorPrice: number | null;
  profit: number | null;
  linked: boolean;
  ok: boolean;
  reason: LeafSkipReason | null;
  /** Giá dưới hòa vốn (kể cả khi khách đã bấm "Vẫn chạy") — màn hình tô để khách thấy. */
  belowFloor: boolean;
}

/**
 * Giá làm mốc cho mức giảm tối thiểu / tối đa của sàn. Sàn tính trên giá gốc (Shopee) mà phân loại đang có
 * giá gốc cao hơn giá đang bán → giá gốc; mọi ca khác (sàn tính trên giá đang bán, chưa đồng bộ được giá
 * gốc, không có chương trình giảm giá) → giá đang bán, tức đúng luật cũ.
 */
export function basePriceOf(leaf: Pick<LeafInput, "listPrice" | "originalPrice">, traits: Pick<PlatformTraits, "discountBase">): number {
  const original = Number(leaf.originalPrice ?? 0);
  return traits.discountBase === "original" && original > leaf.listPrice ? original : leaf.listPrice;
}

/**
 * Tính một LÁ: giá, tồn khuyến mãi, lãi, có vào đợt không và vì sao không. Mức giảm khách đặt (% hoặc số
 * tiền) luôn trừ từ giá ĐANG BÁN; điều kiện mức giảm của sàn thì so với `basePriceOf`.
 */
export function planLeaf(leaf: LeafInput, rule: ProductRule, feeRate: number, traits: PlatformTraits): LeafPlan {
  const ownPrice = leaf.override?.promoPrice && leaf.override.promoPrice > 0 ? Math.floor(leaf.override.promoPrice) : null;
  const promoPrice = ownPrice ?? promoPriceOf(leaf.listPrice, rule.discountMode, rule.discountValue);
  const basePrice = basePriceOf(leaf, traits);
  const discountPercent = basePrice > 0 ? Math.round(((basePrice - promoPrice) / basePrice) * 1000) / 10 : 0;
  // So bằng số nguyên đồng, không so số đã làm tròn một chữ số: 4,96 % làm tròn thành 5,0 % nhưng sàn vẫn từ chối.
  const cut = (basePrice - promoPrice) * 100;
  const inRange = cut >= traits.discountMinPercent * basePrice && cut <= traits.discountMaxPercent * basePrice;
  const floorPrice = floorPriceOf(leaf.cost, feeRate);
  const belowFloor = floorPrice !== null && promoPrice < floorPrice;
  // Số riêng của phân loại luôn là SỐ CÁI; không có thì theo sản phẩm: số cái, hoặc % của số còn bán được.
  const ownStock = leaf.override?.promoStock && leaf.override.promoStock > 0 ? leaf.override.promoStock : null;
  const byPercent = ownStock === null && rule.stockMode === "PERCENT";
  const wanted = ownStock ?? (byPercent ? percentStockOf(leaf.available, rule.promoStock) : rule.promoStock);
  // Đặt theo % thì không bao giờ là "không giới hạn": % ra 0 nghĩa là phân loại không đủ hàng để vào đợt.
  const unlimited = traits.stockLimitOptional && !byPercent && !(wanted > 0);
  const promoStock = unlimited ? 0 : promoStockOf(leaf.available, wanted, traits.promoStockMax);

  let reason: LeafSkipReason | null = null;
  if (leaf.override?.excluded) reason = "excluded";
  else if (!(leaf.listPrice > 0) || !(promoPrice > 0)) reason = "no_price";
  // Sàn không chặn giá Flash Sale cao hơn giá đang bán (đo 29/12/2026) → Hubsell tự chặn.
  else if (promoPrice >= leaf.listPrice) reason = "not_below_list";
  else if (!inRange) reason = "discount_range";
  else if (belowFloor && !rule.allowLoss) reason = "below_floor";
  // Không giới hạn vẫn phải còn hàng để bán: phân loại hết hàng không đưa vào đợt.
  else if (unlimited ? !(leaf.available > 0) : promoStock < 1) reason = byPercent && leaf.available > 0 ? "stock_percent_low" : "no_stock";

  return {
    externalId: leaf.externalId,
    variantName: leaf.variantName,
    channelSku: leaf.channelSku,
    listPrice: leaf.listPrice,
    basePrice,
    promoPrice,
    discountPercent,
    promoStock,
    unlimited,
    available: leaf.available,
    cost: leaf.cost,
    floorPrice,
    profit: unitProfitOf(promoPrice, leaf.cost, feeRate),
    linked: leaf.linked,
    ok: reason === null,
    reason,
    belowFloor,
  };
}

export interface ProductInput extends ProductRule {
  itemId: string;
  name: string;
  imageUrl: string | null;
  leaves: LeafInput[];
}

export interface ProductPlan extends ProductRule {
  itemId: string;
  name: string;
  imageUrl: string | null;
  leaves: LeafPlan[];
  okLeaves: number;
  /** Có phân loại bị loại vì giá dưới hòa vốn (khách chưa bấm "Vẫn chạy") → màn hình hiện hộp cảnh báo. */
  needsLossConfirm: boolean;
  /** Sản phẩm có vào đợt không; false kèm lý do đọc được. */
  inSession: boolean;
  reason: string | null;
}

/** Tính mọi phân loại của một sản phẩm trong chiến dịch. */
export function planProduct(p: ProductInput, feeRate: number, traits: PlatformTraits): ProductPlan {
  const leaves = p.leaves.map((l) => planLeaf(l, p, feeRate, traits));
  const okLeaves = leaves.filter((l) => l.ok).length;
  let reason: string | null = null;
  if (leaves.length === 0) reason = "Không còn phân loại nào đang bán trên sàn";
  else if (okLeaves === 0) reason = summarizeSkips(leaves, traits);
  return {
    itemId: p.itemId,
    name: p.name,
    imageUrl: p.imageUrl,
    discountMode: p.discountMode,
    discountValue: p.discountValue,
    stockMode: p.stockMode ?? "COUNT",
    promoStock: p.promoStock,
    allowLoss: p.allowLoss,
    leaves,
    okLeaves,
    needsLossConfirm: leaves.some((l) => l.reason === "below_floor"),
    inSession: okLeaves > 0,
    reason,
  };
}

/** Một câu cho sản phẩm không có phân loại nào vào đợt: lý do gặp nhiều nhất. */
export function summarizeSkips(leaves: LeafPlan[], traits: PlatformTraits): string {
  const count = new Map<LeafSkipReason, number>();
  for (const l of leaves) if (l.reason) count.set(l.reason, (count.get(l.reason) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? leafReasonText(top[0], traits) : "Không có phân loại nào đủ điều kiện";
}

/**
 * Mức giảm theo % nhỏ nhất khách được NHẬP. Sàn tính mức giảm trên giá gốc thì "giảm thêm 1 % so với giá
 * đang bán" vẫn có thể đủ điều kiện (sản phẩm đã giảm sẵn) → chỉ chặn số vô nghĩa; điều kiện thật kiểm ở
 * từng phân loại (planLeaf).
 */
export function percentInputMin(traits: Pick<PlatformTraits, "discountBase" | "discountMinPercent">): number {
  return traits.discountBase === "original" ? 1 : traits.discountMinPercent;
}

/** Mức giảm khách nhập có hợp lệ không (kiểm thô lúc lưu; từng phân loại còn kiểm lại theo giá thật). */
export function validDiscount(mode: unknown, value: unknown, traits: PlatformTraits): mode is DiscountMode {
  const v = Number(value);
  if (!Number.isInteger(v)) return false;
  if (mode === "PERCENT") return v >= percentInputMin(traits) && v <= traits.discountMaxPercent;
  return mode === "AMOUNT" && v > 0 && v < 1_000_000_000;
}
