// Luật tính của "Tạo flash sale tự động" — hàm thuần (services/flash-sale/rules.ts).
import { describe, expect, it } from "vitest";
import {
  campaignMatchesSlot,
  createAtOf,
  floorPriceOf,
  isDue,
  MIN_CREATE_MARGIN_MS,
  planLeaf,
  planProduct,
  promoPriceOf,
  promoStockOf,
  slotClock,
  slotLabel,
  slotPatterns,
  syntheticSlots,
  upcomingSessions,
  validDiscount,
  type CampaignSchedule,
  type LeafInput,
  type ProductRule,
  type SlotLike,
} from "../rules";

const FEE = 0.12;
const RULE: ProductRule = { discountMode: "PERCENT", discountValue: 10, promoStock: 10, allowLoss: false };
const leaf = (over: Partial<LeafInput> = {}): LeafInput => ({ externalId: "100-1", variantName: "Đen, M", channelSku: "AO-DEN-M", listPrice: 75_000, cost: 40_000, available: 60, linked: true, ...over });

/** Khung theo giờ Việt Nam của một ngày: slot("2026-12-24", 12, 15). */
const slot = (date: string, startH: number, endH: number, id = `${date}-${startH}`): SlotLike => {
  const base = new Date(`${date}T00:00:00+07:00`).getTime();
  return { timeslotId: id, startAt: new Date(base + startH * 3_600_000), endAt: new Date(base + endH * 3_600_000) };
};
const campaign = (over: Partial<CampaignSchedule> = {}): CampaignSchedule => ({ id: "c1", slotStartMin: 720, slotEndMin: 900, repeatDaily: true, runDateKey: null, leadMinutes: 10, enabled: true, ...over });

describe("khung giờ — nhận diện bằng giờ bắt đầu + giờ kết thúc", () => {
  it("đổi khung của sàn sang giờ đồng hồ Việt Nam", () => {
    expect(slotClock(slot("2026-12-24", 12, 15))).toEqual({ startMin: 720, endMin: 900, dateKey: "2026-12-24" });
    expect(slotClock(slot("2026-12-24", 21, 24))).toEqual({ startMin: 1260, endMin: 1440, dateKey: "2026-12-24" });
    expect(slotLabel(1260, 1440)).toBe("21:00–24:00");
    expect(slotLabel(720, 750)).toBe("12:00–12:30");
  });
  it("chiến dịch 12:00–15:00 KHÔNG ghép vào khung ngày sale 12:00–12:30 dù cùng giờ bắt đầu (đo 23/12/2026)", () => {
    expect(campaignMatchesSlot(campaign(), slot("2026-12-24", 12, 15))).toBe(true);
    expect(campaignMatchesSlot(campaign(), slot("2026-12-25", 12, 12.5))).toBe(false);
    expect(campaignMatchesSlot(campaign({ slotStartMin: 900, slotEndMin: 1020 }), slot("2026-12-25", 15, 18))).toBe(false);
  });
  it("không lặp lại thì chỉ chạy đúng ngày đã chọn", () => {
    const once = campaign({ repeatDaily: false, runDateKey: "2026-12-24" });
    expect(campaignMatchesSlot(once, slot("2026-12-24", 12, 15))).toBe(true);
    expect(campaignMatchesSlot(once, slot("2026-12-26", 12, 15))).toBe(false);
  });
  it("gom khung của sàn theo kiểu ngày: ngày thường + ngày sale kèm đúng ngày", () => {
    const normal = [[0, 2], [2, 9], [9, 12], [12, 15], [15, 17], [17, 19], [19, 21], [21, 24]];
    const sale = [[0, 0.5], [0.5, 1], [1, 9], [9, 10], [10, 12], [12, 12.5], [12.5, 13], [13, 15], [15, 18], [18, 21], [21, 22], [22, 24]];
    const days = ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2027-01-01"];
    const all = days.flatMap((d) => (d === "2026-12-25" || d === "2027-01-01" ? sale : normal).map(([a, b]) => slot(d, a, b)));
    // Hôm nay chỉ còn 2 khung cuối (các khung trước đã qua) — không được thành một "kiểu ngày" riêng.
    all.push(slot("2026-12-23", 19, 21), slot("2026-12-23", 21, 24));
    const p = slotPatterns(all);
    expect(p.map((x) => [x.kind, x.slots.length, x.dates])).toEqual([
      ["normal", 8, ["2026-12-24", "2026-12-26", "2026-12-27"]],
      ["sale", 12, ["2026-12-25", "2027-01-01"]],
    ]);
  });
  it("khung dự kiến: chỉ các khung còn ở phía trước, mã bắt đầu bằng du-kien-", () => {
    const now = new Date("2026-12-23T03:00:00Z"); // 10:00 giờ Việt Nam
    const s = syntheticSlots(now, 2);
    expect(s).toHaveLength(13); // hôm nay còn 5 khung (12, 15, 17, 19, 21) + 8 khung ngày mai
    expect(s.every((x) => x.timeslotId.startsWith("du-kien-"))).toBe(true);
    expect(slotClock(s[0])).toMatchObject({ startMin: 720, endMin: 900 });
  });
});

describe("lúc đưa lên sàn", () => {
  const s = slot("2026-12-24", 12, 15);
  it("giờ chạy − số phút khách đặt − độ lệch của gian (chỉ sớm hơn, không muộn hơn)", () => {
    expect(createAtOf(s.startAt, 10, 0).toISOString()).toBe("2026-12-24T04:50:00.000Z"); // 11:50
    expect(createAtOf(s.startAt, 5, 30_000).toISOString()).toBe("2026-12-24T04:54:30.000Z"); // 11:54:30
  });
  it("tới hạn từ mốc đó cho tới khi còn kịp tạo; quá sát giờ thì thôi", () => {
    const due = { slot: s, createAt: createAtOf(s.startAt, 10, 0) };
    expect(isDue(due, new Date("2026-12-24T04:49:59Z"))).toBe(false);
    expect(isDue(due, new Date("2026-12-24T04:50:00Z"))).toBe(true);
    expect(isDue(due, new Date(s.startAt.getTime() - MIN_CREATE_MARGIN_MS))).toBe(true);
    expect(isDue(due, new Date(s.startAt.getTime() - MIN_CREATE_MARGIN_MS + 1000))).toBe(false);
  });
  it("lịch của gian: mỗi chiến dịch đang bật ghép với mọi khung sàn mở đúng giờ của nó, khung gần trước", () => {
    const slots = [slot("2026-12-24", 12, 15), slot("2026-12-24", 21, 24), slot("2026-12-25", 12, 12.5), slot("2026-12-26", 12, 15)];
    const list = upcomingSessions(
      [campaign(), campaign({ id: "c2", slotStartMin: 1260, slotEndMin: 1440, enabled: false })],
      slots,
      new Date("2026-12-24T01:00:00Z"),
      0
    );
    // 25/12 là ngày sale: không có khung 12:00–15:00 → chiến dịch tự nghỉ hôm đó. Chiến dịch đang tắt không vào lịch.
    expect(list.map((x) => [x.campaign.id, slotClock(x.slot).dateKey])).toEqual([["c1", "2026-12-24"], ["c1", "2026-12-26"]]);
  });
});

describe("giá khuyến mãi", () => {
  it("theo %: làm tròn XUỐNG 100 đ", () => {
    expect(promoPriceOf(75_000, "PERCENT", 10)).toBe(67_500);
    expect(promoPriceOf(75_050, "PERCENT", 10)).toBe(67_500);
    expect(promoPriceOf(90, "PERCENT", 10)).toBe(81); // hàng dưới một bậc làm tròn: giữ số nguyên đồng
  });
  it("theo số tiền: trừ đúng số khách nhập, không âm", () => {
    expect(promoPriceOf(245_000, "AMOUNT", 20_000)).toBe(225_000);
    expect(promoPriceOf(15_000, "AMOUNT", 20_000)).toBe(0);
  });
  it("kiểm thô mức giảm lúc lưu", () => {
    expect(validDiscount("PERCENT", 10)).toBe(true);
    expect(validDiscount("PERCENT", 3)).toBe(false);
    expect(validDiscount("PERCENT", 91)).toBe(false);
    expect(validDiscount("AMOUNT", 20_000)).toBe(true);
    expect(validDiscount("AMOUNT", 0)).toBe(false);
    expect(validDiscount("KHAC", 10)).toBe(false);
  });
});

describe("rào không lỗ + tồn khuyến mãi", () => {
  it("giá hòa vốn = giá vốn / (1 − phí), làm tròn lên; chưa có giá vốn thì không tính, không chặn", () => {
    expect(floorPriceOf(40_000, FEE)).toBe(45_455);
    expect(floorPriceOf(0, FEE)).toBeNull();
    const p = planLeaf(leaf({ cost: 0 }), RULE, FEE);
    expect(p).toMatchObject({ ok: true, profit: null, floorPrice: null });
  });
  it("giá dưới hòa vốn → loại phân loại; khách bấm Vẫn chạy thì chạy nhưng còn cờ", () => {
    const loss = leaf({ cost: 62_000 }); // hòa vốn 70.455 > 67.500
    expect(planLeaf(loss, RULE, FEE)).toMatchObject({ ok: false, reason: "below_floor", profit: 67_500 - 62_000 - 8_100 });
    expect(planLeaf(loss, { ...RULE, allowLoss: true }, FEE)).toMatchObject({ ok: true, belowFloor: true });
  });
  it("tồn khuyến mãi = số khách đặt, không vượt số còn bán được", () => {
    expect(promoStockOf(60, 10)).toBe(10);
    expect(promoStockOf(4, 10)).toBe(4);
    expect(promoStockOf(-6, 10)).toBe(0); // Có thể bán âm
    expect(planLeaf(leaf({ available: 0 }), RULE, FEE).reason).toBe("no_stock");
  });
  it("mức giảm thật ngoài 5–90 % → loại, kể cả khi giảm theo số tiền", () => {
    expect(planLeaf(leaf(), { ...RULE, discountMode: "AMOUNT", discountValue: 1_000 }, FEE).reason).toBe("discount_range"); // 1,3 %
    expect(planLeaf(leaf({ cost: 0 }), { ...RULE, discountMode: "AMOUNT", discountValue: 70_000 }, FEE).reason).toBe("discount_range"); // 93 %
    expect(planLeaf(leaf(), { ...RULE, discountMode: "AMOUNT", discountValue: 10_000 }, FEE)).toMatchObject({ ok: true, promoPrice: 65_000, discountPercent: 13.3 });
  });
  it("ghi đè riêng một phân loại: giá, tồn, tắt", () => {
    expect(planLeaf(leaf({ override: { promoPrice: 59_000 } }), RULE, FEE).promoPrice).toBe(59_000);
    expect(planLeaf(leaf({ override: { promoStock: 3 } }), RULE, FEE).promoStock).toBe(3);
    expect(planLeaf(leaf({ override: { excluded: true } }), RULE, FEE).reason).toBe("excluded");
  });
  it("sản phẩm vào đợt khi còn ít nhất một phân loại đạt; không còn thì nêu lý do gặp nhiều nhất", () => {
    const base = { itemId: "100", name: "Áo", imageUrl: null, ...RULE };
    const some = planProduct({ ...base, leaves: [leaf(), leaf({ externalId: "100-2", available: 0 })] }, FEE);
    expect(some).toMatchObject({ inSession: true, okLeaves: 1 });
    const none = planProduct({ ...base, leaves: [leaf({ cost: 70_000 }), leaf({ externalId: "100-2", cost: 70_000 })] }, FEE);
    expect(none).toMatchObject({ inSession: false, needsLossConfirm: true, reason: "Giá khuyến mãi thấp hơn giá hòa vốn" });
  });
});
