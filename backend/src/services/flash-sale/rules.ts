// ============================================================
// TẠO FLASH SALE TỰ ĐỘNG — LUẬT TÍNH (hàm thuần, không đọc database, không gọi sàn)
// docs/FLASH-SALE-TU-DONG.md · khảo sát + số đo: docs/FLASH-SALE-TU-DONG-KHAO-SAT.md
//
// Một nơi cho: khung giờ (nhận diện, ghép chiến dịch ↔ khung của sàn, lúc đưa lên sàn), giá khuyến mãi,
// rào "không lỗ", tồn khuyến mãi. Worker (run.ts) và màn hình (routes/flash-sale.ts) cùng gọi các hàm
// này nên con số khách thấy = con số gửi sàn.
//
// Cây: Gian → Chiến dịch (MỘT khung giờ) → Sản phẩm sàn → Lá. Giá + tồn khuyến mãi tính ở LÁ, danh
// tính là ID sàn.
// ============================================================

/** Trần số SẢN PHẨM mỗi đợt của Shopee — đo 22/12/2026 trên 41 gian đang chạy (khảo sát mục 7.4). */
export const MAX_PRODUCTS_PER_CAMPAIGN = 10;
/** Mức giảm sàn cho phép (%) — get_item_criteria đo 21/12/2026, hai bộ điều kiện giống nhau. */
export const DISCOUNT_MIN_PERCENT = 5;
export const DISCOUNT_MAX_PERCENT = 90;
/** Tồn khuyến mãi tối đa một phân loại — bộ điều kiện chặt hơn trong hai bộ đo 21/12/2026. */
export const PROMO_STOCK_PLATFORM_MAX = 1000;
/**
 * Giảm theo % thì giá khuyến mãi làm tròn XUỐNG tới 100 đ. SỐ TỰ CHỌN (không phải luật của sàn): giá
 * lẻ từng đồng trông xấu; làm tròn xuống để mức giảm thật không thấp hơn mức khách đặt. Giảm theo số
 * tiền thì giữ đúng số khách nhập.
 */
export const PRICE_STEP = 100;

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

// ───────────────────────── Giá, rào không lỗ, tồn khuyến mãi ─────────────────────────

/** Vì sao một phân loại không vào đợt. Chữ cho khách ở LEAF_REASON_TEXT. */
export type LeafSkipReason = "excluded" | "no_price" | "discount_range" | "below_floor" | "no_stock";

export const LEAF_REASON_TEXT: Record<LeafSkipReason, string> = {
  excluded: "Bạn đã tắt phân loại này",
  no_price: "Chưa có giá bán trên sàn",
  discount_range: `Mức giảm phải từ ${DISCOUNT_MIN_PERCENT}% đến ${DISCOUNT_MAX_PERCENT}% (luật của sàn)`,
  below_floor: "Giá khuyến mãi thấp hơn giá hòa vốn",
  no_stock: "Hết hàng có thể bán",
};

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
export function promoStockOf(available: number, wanted: number): number {
  if (!(available > 0) || !(wanted > 0)) return 0;
  return Math.min(Math.floor(wanted), Math.floor(available), PROMO_STOCK_PLATFORM_MAX);
}

export interface LeafInput {
  externalId: string;
  variantName: string | null;
  channelSku: string;
  /** Giá đang bán trên sàn. */
  listPrice: number;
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
  promoStock: number;
  allowLoss: boolean;
}

export interface LeafPlan {
  externalId: string;
  variantName: string | null;
  channelSku: string;
  listPrice: number;
  promoPrice: number;
  /** Mức giảm THẬT (%), một chữ số thập phân. */
  discountPercent: number;
  promoStock: number;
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

/** Tính một LÁ: giá, tồn khuyến mãi, lãi, có vào đợt không và vì sao không. */
export function planLeaf(leaf: LeafInput, rule: ProductRule, feeRate: number): LeafPlan {
  const ownPrice = leaf.override?.promoPrice && leaf.override.promoPrice > 0 ? Math.floor(leaf.override.promoPrice) : null;
  const promoPrice = ownPrice ?? promoPriceOf(leaf.listPrice, rule.discountMode, rule.discountValue);
  const discountPercent = leaf.listPrice > 0 ? Math.round(((leaf.listPrice - promoPrice) / leaf.listPrice) * 1000) / 10 : 0;
  const floorPrice = floorPriceOf(leaf.cost, feeRate);
  const belowFloor = floorPrice !== null && promoPrice < floorPrice;
  const promoStock = promoStockOf(leaf.available, leaf.override?.promoStock && leaf.override.promoStock > 0 ? leaf.override.promoStock : rule.promoStock);

  let reason: LeafSkipReason | null = null;
  if (leaf.override?.excluded) reason = "excluded";
  else if (!(leaf.listPrice > 0) || !(promoPrice > 0)) reason = "no_price";
  else if (discountPercent < DISCOUNT_MIN_PERCENT || discountPercent > DISCOUNT_MAX_PERCENT) reason = "discount_range";
  else if (belowFloor && !rule.allowLoss) reason = "below_floor";
  else if (promoStock < 1) reason = "no_stock";

  return {
    externalId: leaf.externalId,
    variantName: leaf.variantName,
    channelSku: leaf.channelSku,
    listPrice: leaf.listPrice,
    promoPrice,
    discountPercent,
    promoStock,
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
export function planProduct(p: ProductInput, feeRate: number): ProductPlan {
  const leaves = p.leaves.map((l) => planLeaf(l, p, feeRate));
  const okLeaves = leaves.filter((l) => l.ok).length;
  let reason: string | null = null;
  if (leaves.length === 0) reason = "Không còn phân loại nào đang bán trên sàn";
  else if (okLeaves === 0) reason = summarizeSkips(leaves);
  return {
    itemId: p.itemId,
    name: p.name,
    imageUrl: p.imageUrl,
    discountMode: p.discountMode,
    discountValue: p.discountValue,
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
export function summarizeSkips(leaves: LeafPlan[]): string {
  const count = new Map<LeafSkipReason, number>();
  for (const l of leaves) if (l.reason) count.set(l.reason, (count.get(l.reason) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? LEAF_REASON_TEXT[top[0]] : "Không có phân loại nào đủ điều kiện";
}

/** Mức giảm khách nhập có hợp lệ không (kiểm thô lúc lưu; từng phân loại còn kiểm lại theo giá thật). */
export function validDiscount(mode: unknown, value: unknown): mode is DiscountMode {
  const v = Number(value);
  if (!Number.isInteger(v)) return false;
  if (mode === "PERCENT") return v >= DISCOUNT_MIN_PERCENT && v <= DISCOUNT_MAX_PERCENT;
  return mode === "AMOUNT" && v > 0 && v < 1_000_000_000;
}
