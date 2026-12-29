// Luật tính của "Tạo flash sale tự động" — hàm thuần (services/flash-sale/rules.ts).
import { describe, expect, it } from "vitest";
import {
  campaignMatchesSlot,
  createAtOf,
  floorPriceOf,
  freeSlots,
  isDue,
  leafReasonText,
  MIN_CREATE_MARGIN_MS,
  PLATFORM_TRAITS,
  planLeaf,
  planProduct,
  platformTraits,
  promoPriceOf,
  promoStockOf,
  slotClock,
  slotLabel,
  slotPatterns,
  slotsOverlap,
  syntheticSlots,
  upcomingSessions,
  validDiscount,
  basePriceOf,
  percentInputMin,
  percentStockOf,
  validStock,
  type CampaignSchedule,
  type LeafInput,
  type ProductRule,
  type SlotLike,
} from "../rules";

const FEE = 0.12;
const SHOPEE = PLATFORM_TRAITS.SHOPEE;
const TIKTOK = PLATFORM_TRAITS.TIKTOK;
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
    expect(validDiscount("PERCENT", 10, SHOPEE)).toBe(true);
    // Shopee tính mức giảm trên GIÁ GỐC: "giảm 3 % so với giá đang bán" vẫn có thể đủ 5 % so với giá gốc
    // → lúc lưu không chặn; từng phân loại kiểm theo giá thật (planLeaf).
    expect(validDiscount("PERCENT", 3, SHOPEE)).toBe(true);
    expect(validDiscount("PERCENT", 0, SHOPEE)).toBe(false);
    expect(percentInputMin(SHOPEE)).toBe(1);
    expect(validDiscount("PERCENT", 91, SHOPEE)).toBe(false);
    expect(validDiscount("AMOUNT", 20_000, SHOPEE)).toBe(true);
    expect(validDiscount("AMOUNT", 0, SHOPEE)).toBe(false);
    expect(validDiscount("KHAC", 10, SHOPEE)).toBe(false);
  });
});

describe("rào không lỗ + tồn khuyến mãi", () => {
  it("giá hòa vốn = giá vốn / (1 − phí), làm tròn lên; chưa có giá vốn thì không tính, không chặn", () => {
    expect(floorPriceOf(40_000, FEE)).toBe(45_455);
    expect(floorPriceOf(0, FEE)).toBeNull();
    const p = planLeaf(leaf({ cost: 0 }), RULE, FEE, SHOPEE);
    expect(p).toMatchObject({ ok: true, profit: null, floorPrice: null });
  });
  it("giá dưới hòa vốn → loại phân loại; khách bấm Vẫn chạy thì chạy nhưng còn cờ", () => {
    const loss = leaf({ cost: 62_000 }); // hòa vốn 70.455 > 67.500
    expect(planLeaf(loss, RULE, FEE, SHOPEE)).toMatchObject({ ok: false, reason: "below_floor", profit: 67_500 - 62_000 - 8_100 });
    expect(planLeaf(loss, { ...RULE, allowLoss: true }, FEE, SHOPEE)).toMatchObject({ ok: true, belowFloor: true });
  });
  it("tồn khuyến mãi = số khách đặt, không vượt số còn bán được", () => {
    expect(promoStockOf(60, 10, SHOPEE.promoStockMax)).toBe(10);
    expect(promoStockOf(4, 10, SHOPEE.promoStockMax)).toBe(4);
    expect(promoStockOf(-6, 10, SHOPEE.promoStockMax)).toBe(0); // Có thể bán âm
    expect(planLeaf(leaf({ available: 0 }), RULE, FEE, SHOPEE).reason).toBe("no_stock");
  });
  it("mức giảm thật ngoài 5–90 % → loại, kể cả khi giảm theo số tiền", () => {
    expect(planLeaf(leaf(), { ...RULE, discountMode: "AMOUNT", discountValue: 1_000 }, FEE, SHOPEE).reason).toBe("discount_range"); // 1,3 %
    expect(planLeaf(leaf({ cost: 0 }), { ...RULE, discountMode: "AMOUNT", discountValue: 70_000 }, FEE, SHOPEE).reason).toBe("discount_range"); // 93 %
    expect(planLeaf(leaf(), { ...RULE, discountMode: "AMOUNT", discountValue: 10_000 }, FEE, SHOPEE)).toMatchObject({ ok: true, promoPrice: 65_000, discountPercent: 13.3 });
  });
  it("ghi đè riêng một phân loại: giá, tồn, tắt", () => {
    expect(planLeaf(leaf({ override: { promoPrice: 59_000 } }), RULE, FEE, SHOPEE).promoPrice).toBe(59_000);
    expect(planLeaf(leaf({ override: { promoStock: 3 } }), RULE, FEE, SHOPEE).promoStock).toBe(3);
    expect(planLeaf(leaf({ override: { excluded: true } }), RULE, FEE, SHOPEE).reason).toBe("excluded");
  });
  it("sản phẩm vào đợt khi còn ít nhất một phân loại đạt; không còn thì nêu lý do gặp nhiều nhất", () => {
    const base = { itemId: "100", name: "Áo", imageUrl: null, ...RULE };
    const some = planProduct({ ...base, leaves: [leaf(), leaf({ externalId: "100-2", available: 0 })] }, FEE, SHOPEE);
    expect(some).toMatchObject({ inSession: true, okLeaves: 1 });
    const none = planProduct({ ...base, leaves: [leaf({ cost: 70_000 }), leaf({ externalId: "100-2", cost: 70_000 })] }, FEE, SHOPEE);
    expect(none).toMatchObject({ inSession: false, needsLossConfirm: true, reason: "Giá khuyến mãi thấp hơn giá hòa vốn" });
  });
});

describe("Shopee tính mức giảm trên GIÁ GỐC — số đo 29/12/2026 trên gian nhà (docs mục 8b)", () => {
  // Sản phẩm thử: giá gốc 350.000, đang bán 269.000 (đang trong chương trình giảm giá của shop).
  const onSale = (over: Partial<LeafInput> = {}) => leaf({ listPrice: 269_000, originalPrice: 350_000, cost: 0, ...over });
  const priced = (promoPrice: number, over: Partial<LeafInput> = {}) => planLeaf(onSale({ override: { promoPrice }, ...over }), RULE, FEE, SHOPEE);

  it("bớt 1.000 đ so với giá đang bán: đủ điều kiện (sàn nhận 268.000) — ca hai khách kêu", () => {
    expect(planLeaf(onSale(), { ...RULE, discountMode: "AMOUNT", discountValue: 1_000 }, FEE, SHOPEE)).toMatchObject({ ok: true, promoPrice: 268_000, basePrice: 350_000, discountPercent: 23.4 });
    // Ca khách kêu: giảm 10.000 trên giá đang bán 209.000 (trước đây 4,8 % → loại).
    expect(planLeaf(onSale({ listPrice: 209_000, originalPrice: 260_000 }), { ...RULE, discountMode: "AMOUNT", discountValue: 10_000 }, FEE, SHOPEE)).toMatchObject({ ok: true, promoPrice: 199_000 });
  });
  it("ranh giới đúng 5,0 % so với giá gốc: 332.500 đạt, 333.000 và 340.000 bị loại", () => {
    const nearOriginal = { listPrice: 345_000 }; // giá đang bán gần giá gốc để chỉ điều kiện 5 % quyết định
    expect(priced(332_500, nearOriginal)).toMatchObject({ ok: true, discountPercent: 5 });
    expect(priced(333_000, nearOriginal).reason).toBe("discount_range");
    expect(priced(340_000, nearOriginal).reason).toBe("discount_range");
  });
  it("so bằng số nguyên đồng: 4,97 % làm tròn ra 5,0 % vẫn bị loại", () => {
    expect(priced(332_600, { listPrice: 345_000 })).toMatchObject({ ok: false, reason: "discount_range", discountPercent: 5 });
  });
  it("sàn KHÔNG chặn giá Flash Sale bằng / cao hơn giá đang bán (269.000 và 300.000 được nhận) → Hubsell tự chặn", () => {
    expect(priced(269_000).reason).toBe("not_below_list");
    expect(priced(300_000).reason).toBe("not_below_list");
    expect(leafReasonText("not_below_list", SHOPEE)).toBe("Giá Flash Sale phải thấp hơn giá đang bán");
  });
  it("chưa có giá gốc (chưa đồng bộ lại, hoặc sản phẩm không giảm giá): mốc là giá đang bán như trước", () => {
    expect(planLeaf(onSale({ originalPrice: null }), { ...RULE, discountMode: "AMOUNT", discountValue: 1_000 }, FEE, SHOPEE)).toMatchObject({ ok: false, reason: "discount_range", basePrice: 269_000 });
    expect(basePriceOf({ listPrice: 269_000 }, SHOPEE)).toBe(269_000);
    expect(basePriceOf({ listPrice: 269_000, originalPrice: 200_000 }, SHOPEE)).toBe(269_000); // giá gốc thấp hơn giá đang bán = dữ liệu lệch, bỏ
  });
  it("sàn tính trên giá đang bán (TikTok) thì không dùng giá gốc; câu lý do chỉ Shopee mới ghi 'so với giá gốc'", () => {
    expect(basePriceOf({ listPrice: 269_000, originalPrice: 350_000 }, TIKTOK)).toBe(269_000);
    expect(leafReasonText("discount_range", SHOPEE)).toContain("so với giá gốc");
    expect(leafReasonText("discount_range", TIKTOK)).not.toContain("giá gốc");
  });
});

describe("luật riêng từng sàn", () => {
  it("Shopee và TikTok có bảng luật; sàn chưa mở thì không", () => {
    expect(platformTraits("SHOPEE")).toMatchObject({ slotMode: "platform", holdsStock: true, maxProducts: 10, stockLimitOptional: false });
    expect(platformTraits("TIKTOK")).toMatchObject({ slotMode: "free", holdsStock: false, ordersCarrySessionId: false, stockLimitOptional: true, purchaseLimitMax: 99 });
    expect(platformTraits("LAZADA")).toBeNull();
    expect(platformTraits("toString")).toBeNull();
  });

  it("khoảng mức giảm theo sàn: 3 % bị loại ở Shopee, chạy ở TikTok; câu lý do nêu đúng khoảng của sàn", () => {
    const rule: ProductRule = { ...RULE, discountMode: "AMOUNT", discountValue: 2_250 }; // 3 % của 75.000
    expect(planLeaf(leaf(), rule, FEE, SHOPEE).reason).toBe("discount_range");
    expect(planLeaf(leaf(), rule, FEE, TIKTOK)).toMatchObject({ ok: true, discountPercent: 3 });
    expect(leafReasonText("discount_range", SHOPEE)).toContain("5% đến 90%");
    expect(leafReasonText("discount_range", TIKTOK)).toContain("1% đến 99%");
    expect(validDiscount("PERCENT", 3, TIKTOK)).toBe(true);
    expect(validDiscount("PERCENT", 100, TIKTOK)).toBe(false);
  });

  it("TikTok bỏ trống số lượng = không giới hạn: phân loại còn hàng thì chạy, hết hàng thì loại", () => {
    const open: ProductRule = { ...RULE, promoStock: 0 };
    expect(planLeaf(leaf(), open, FEE, TIKTOK)).toMatchObject({ ok: true, unlimited: true, promoStock: 0 });
    expect(planLeaf(leaf({ available: 0 }), open, FEE, TIKTOK)).toMatchObject({ ok: false, reason: "no_stock" });
    expect(planLeaf(leaf({ available: -6 }), open, FEE, TIKTOK).reason).toBe("no_stock");
    // Phân loại có số riêng thì theo số riêng dù sản phẩm để không giới hạn.
    expect(planLeaf(leaf({ override: { promoStock: 3 } }), open, FEE, TIKTOK)).toMatchObject({ unlimited: false, promoStock: 3 });
    // Có đặt số lượng thì như Shopee: không vượt số còn bán được.
    expect(planLeaf(leaf({ available: 4 }), RULE, FEE, TIKTOK)).toMatchObject({ unlimited: false, promoStock: 4 });
  });

  it("Shopee KHÔNG có không giới hạn: số lượng 0 là hết chỗ, loại phân loại", () => {
    expect(planLeaf(leaf(), { ...RULE, promoStock: 0 }, FEE, SHOPEE)).toMatchObject({ ok: false, reason: "no_stock", unlimited: false });
  });
});

describe("khung giờ ở sàn cho shop tự đặt giờ (TikTok)", () => {
  const NOW = new Date("2026-12-26T03:00:00Z"); // 10:00 giờ Việt Nam
  const vn = (iso: string) => new Date(`${iso}+07:00`);

  it("chiến dịch lặp lại: mỗi ngày một khung đúng giờ khách đặt; khung đã bắt đầu thì bỏ", () => {
    const slots = freeSlots([campaign({ slotStartMin: 540, slotEndMin: 660 }), campaign({ id: "c2", slotStartMin: 1200, slotEndMin: 1440 })], NOW);
    expect(slots.map((s) => [s.startAt.toISOString(), s.endAt.toISOString()])).toEqual([
      [vn("2026-12-26T20:00:00").toISOString(), vn("2026-12-27T00:00:00").toISOString()],
      [vn("2026-12-27T09:00:00").toISOString(), vn("2026-12-27T11:00:00").toISOString()],
      [vn("2026-12-27T20:00:00").toISOString(), vn("2026-12-28T00:00:00").toISOString()],
      [vn("2026-12-28T09:00:00").toISOString(), vn("2026-12-28T11:00:00").toISOString()],
      [vn("2026-12-28T20:00:00").toISOString(), vn("2026-12-29T00:00:00").toISOString()],
    ]);
    expect(slots.every((s) => s.timeslotId.startsWith("tu-dat-"))).toBe(true);
    expect(new Set(slots.map((s) => s.timeslotId)).size).toBe(slots.length);
  });

  it("chiến dịch một ngày: chỉ ra khung của đúng ngày đó, kể cả khi còn xa; ngày đã qua thì không ra gì", () => {
    const oneOff = campaign({ slotStartMin: 540, slotEndMin: 660, repeatDaily: false, runDateKey: "2027-01-05" });
    expect(freeSlots([oneOff], NOW).map((s) => s.startAt.toISOString())).toEqual([vn("2027-01-05T09:00:00").toISOString()]);
    expect(freeSlots([{ ...oneOff, runDateKey: "2026-12-25" }], NOW)).toEqual([]);
    expect(freeSlots([{ ...oneOff, runDateKey: null }], NOW)).toEqual([]);
  });

  it("khung dựng ra ghép lại đúng chiến dịch của nó, đúng mốc đưa lên sàn", () => {
    const a = campaign({ id: "a", slotStartMin: 540, slotEndMin: 660 });
    // 10:00–12:00 hôm nay bắt đầu đúng lúc này → đã qua mốc tạo, khung kế là ngày mai.
    const b = campaign({ id: "b", slotStartMin: 600, slotEndMin: 720, leadMinutes: 30 });
    const plan = upcomingSessions([a, b], freeSlots([a, b], NOW), NOW, 0);
    expect(plan.slice(0, 2).map((p) => [p.campaign.id, p.createAt.toISOString()])).toEqual([
      ["a", vn("2026-12-27T08:50:00").toISOString()],
      ["b", vn("2026-12-27T09:30:00").toISOString()],
    ]);
    // Mỗi khung chỉ thuộc MỘT chiến dịch dù hai chiến dịch chồng giờ nhau.
    expect(plan.filter((p) => p.slot.startAt.getTime() === vn("2026-12-27T09:00:00").getTime()).map((p) => p.campaign.id)).toEqual(["a"]);
  });

  it("hai khung chồng giờ: có phần chung thì tính, chạm đầu mút thì không", () => {
    expect(slotsOverlap({ startMin: 540, endMin: 660 }, { startMin: 600, endMin: 720 })).toBe(true);
    expect(slotsOverlap({ startMin: 540, endMin: 660 }, { startMin: 660, endMin: 720 })).toBe(false);
    expect(slotsOverlap({ startMin: 0, endMin: 1440 }, { startMin: 700, endMin: 710 })).toBe(true);
  });
});

describe("số lượng theo % tồn (anh Trung 29/12/2026: 'theo % số lượng hàng tồn… lấy phần chẵn', dưới 1 cái thì 'Bỏ khỏi đợt')", () => {
  const PCT = (percent: number): ProductRule => ({ ...RULE, stockMode: "PERCENT", promoStock: percent });

  it("lấy phần NGUYÊN của số còn bán được × %", () => {
    expect(percentStockOf(60, 10)).toBe(6);
    expect(percentStockOf(47, 20)).toBe(9); // 9,4
    expect(percentStockOf(19, 10)).toBe(1); // 1,9 → 1, không làm tròn lên
    expect(percentStockOf(7, 10)).toBe(0); // 0,7
    expect(percentStockOf(1, 99)).toBe(0);
    expect(percentStockOf(1, 100)).toBe(1);
    expect(percentStockOf(333, 100)).toBe(333);
    expect(percentStockOf(-6, 50)).toBe(0); // Có thể bán âm
    expect(percentStockOf(60, 0)).toBe(0);
    expect(percentStockOf(60, 250)).toBe(60); // % lọt quá 100 thì coi như 100, không đưa quá số có
    // Phép chia số nguyên, không lệch dấu phẩy động: 29 % của 100 phải là 29 (0,29 × 100 = 28,999… ở số thực).
    expect(percentStockOf(100, 29)).toBe(29);
    expect(percentStockOf(1000, 57)).toBe(570);
  });

  it("phân loại đủ hàng: vào đợt với đúng số tính ra; vẫn kẹp trần của sàn", () => {
    expect(planLeaf(leaf(), PCT(10), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: 6, unlimited: false });
    expect(planLeaf(leaf({ available: 47 }), PCT(20), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: 9 });
    expect(planLeaf(leaf({ available: 5000 }), PCT(50), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: SHOPEE.promoStockMax });
    expect(planLeaf(leaf({ available: 3 }), PCT(100), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: 3 });
  });

  it("ra dưới 1 cái → BỎ phân loại khỏi đợt với lý do riêng, không ép lên 1", () => {
    const low = planLeaf(leaf({ available: 7 }), PCT(10), FEE, SHOPEE);
    expect(low).toMatchObject({ ok: false, reason: "stock_percent_low", promoStock: 0 });
    expect(leafReasonText("stock_percent_low", SHOPEE)).toBe("Mức % tồn kho đang đặt chưa đủ 1 cái");
    // Hết hàng thật thì vẫn là lý do hết hàng, không đổ cho mức %.
    expect(planLeaf(leaf({ available: 0 }), PCT(10), FEE, SHOPEE).reason).toBe("no_stock");
    expect(planLeaf(leaf({ available: -6 }), PCT(10), FEE, SHOPEE).reason).toBe("no_stock");
  });

  it("số riêng gõ ở phân loại luôn là SỐ CÁI, đè lên mức % của sản phẩm", () => {
    expect(planLeaf(leaf({ available: 7, override: { promoStock: 3 } }), PCT(10), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: 3 });
    expect(planLeaf(leaf({ override: { promoStock: 30 } }), PCT(10), FEE, SHOPEE)).toMatchObject({ ok: true, promoStock: 30 });
  });

  it("sàn cho bỏ trống số lượng (TikTok): đặt theo % thì KHÔNG thành không giới hạn, kể cả khi ra 0", () => {
    expect(planLeaf(leaf(), PCT(25), FEE, TIKTOK)).toMatchObject({ ok: true, unlimited: false, promoStock: 15 });
    expect(planLeaf(leaf({ available: 2 }), PCT(25), FEE, TIKTOK)).toMatchObject({ ok: false, unlimited: false, reason: "stock_percent_low" });
  });

  it("sản phẩm: phân loại ít hàng rơi ra, phân loại đủ hàng vẫn chạy; rơi hết thì nêu đúng lý do", () => {
    const base = { itemId: "100", name: "Áo", imageUrl: null, ...PCT(10) };
    const mixed = planProduct({ ...base, leaves: [leaf(), leaf({ externalId: "100-2", available: 9 })] }, FEE, SHOPEE);
    expect(mixed).toMatchObject({ inSession: true, okLeaves: 1, stockMode: "PERCENT", promoStock: 10 });
    const none = planProduct({ ...base, leaves: [leaf({ available: 9 }), leaf({ externalId: "100-2", available: 4 })] }, FEE, SHOPEE);
    expect(none).toMatchObject({ inSession: false, reason: "Mức % tồn kho đang đặt chưa đủ 1 cái" });
    // Không ghi cách đặt = số cái như trước nay.
    expect(planProduct({ itemId: "100", name: "Áo", imageUrl: null, ...RULE, leaves: [leaf()] }, FEE, SHOPEE)).toMatchObject({ stockMode: "COUNT", promoStock: 10 });
  });

  it("kiểm lúc lưu: % từ 1 đến 100; số cái theo trần sàn, bỏ trống chỉ ở sàn cho bỏ trống", () => {
    expect(validStock("PERCENT", 1, SHOPEE)).toBe(true);
    expect(validStock("PERCENT", 100, SHOPEE)).toBe(true);
    expect(validStock("PERCENT", 0, SHOPEE)).toBe(false);
    expect(validStock("PERCENT", 0, TIKTOK)).toBe(false); // theo % thì không có "bỏ trống"
    expect(validStock("PERCENT", 101, SHOPEE)).toBe(false);
    expect(validStock("PERCENT", 12.5, SHOPEE)).toBe(false);
    expect(validStock("COUNT", 0, SHOPEE)).toBe(false);
    expect(validStock("COUNT", 0, TIKTOK)).toBe(true);
    expect(validStock("COUNT", 1000, SHOPEE)).toBe(true);
    expect(validStock("COUNT", 1001, SHOPEE)).toBe(false);
  });
});
