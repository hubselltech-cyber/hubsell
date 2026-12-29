// Trọn một lượt "Tạo flash sale tự động" theo mô hình CHIẾN DỊCH, trên DB dev với SÀN GIẢ (không gọi
// Shopee): đưa lên sàn đúng mốc, phần sàn giữ vào "Đang giữ" của Tổng kho, số gửi riêng từng gian, chạy
// thử, khung đã có đợt, lỗi tạm thì thử lại, sửa / tắt / sao chép chiến dịch, nhả khi kho thiếu.
import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, type Channel } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { availableNet, channelPushValue } from "../../../integrations/inventory-push";
import { createStockFixture, setStockSettings, type StockFixture } from "../../../integrations/__tests__/fixtures";
import { CampaignInputError, copyCampaign, deleteCampaign, ensureChannelRow, saveCampaign, setCampaignEnabled } from "../campaigns";
import { campaignDrafts, unpollutedListPrice } from "../data";
import type { FlashSaleDriver, LeafStock, SessionProductInput, SessionSpec } from "../driver";
import { flashSaleMode, runFlashSaleForChannel, spreadOffsetMs, type SessionPayload } from "../run";

const NOW = new Date("2026-12-23T03:00:00Z"); // 10:00 giờ Việt Nam
const at = (iso: string) => new Date(`2026-12-${iso}Z`);
/** Khung của sàn giả: hôm nay 12–15 và 21–24, mai 12–15, ngày kia (ngày sale) 12:00–12:30. */
const SLOTS = [
  { timeslotId: "910001", startAt: at("23T05:00:00"), endAt: at("23T08:00:00") },
  { timeslotId: "910002", startAt: at("23T14:00:00"), endAt: at("23T17:00:00") },
  { timeslotId: "910003", startAt: at("24T05:00:00"), endAt: at("24T08:00:00") },
  { timeslotId: "910004", startAt: at("25T05:00:00"), endAt: at("25T05:30:00") },
];

/** Sàn giả: giữ tồn đúng bằng tồn khuyến mãi của các đợt đang có, y như Shopee (đo 22/12/2026). */
function fakePlatform() {
  const sessions = new Map<string, { slot: string; products: SessionProductInput[] }>();
  const taken = new Set<string>();
  const calls = { create: 0, cancel: 0, remove: 0, stop: 0 };
  let failNext: string | null = null;
  let seq = 0;
  const reservedOf = (externalId: string) =>
    [...sessions.values()].reduce((n, s) => n + s.products.flatMap((p) => p.leaves).filter((l) => l.externalId === externalId).reduce((a, l) => a + (l.stock ?? 0), 0), 0);
  const driver: FlashSaleDriver = {
    async slots() {
      return SLOTS;
    },
    async create(_c: Channel, { timeslotId }: SessionSpec, products: SessionProductInput[]) {
      calls.create++;
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw new Error(e);
      }
      if (taken.has(timeslotId)) throw new Error("Shopee create_shop_flash_sale lỗi: shop_flash_sale_already_exist — exists");
      const platformId = String(++seq);
      sessions.set(platformId, { slot: timeslotId, products });
      return { platformId, failed: [] };
    },
    async cancel(_c: Channel, platformId: string) {
      calls.cancel++;
      sessions.delete(platformId);
    },
    // Sàn thật: đợt đã tắt nằm lại trong danh sách nhưng thôi giữ tồn → sàn giả bỏ hẳn khỏi sổ giữ tồn.
    async stop(_c: Channel, platformId: string) {
      calls.stop++;
      sessions.delete(platformId);
    },
    async removeProducts(_c: Channel, platformId: string, itemIds: string[]) {
      calls.remove++;
      const s = sessions.get(platformId);
      if (s) s.products = s.products.filter((p) => !itemIds.includes(p.itemId));
    },
    async readStock(_c: Channel, externalIds: string[]) {
      return new Map<string, LeafStock>(externalIds.map((id) => [id, { sellerStock: null, reserved: reservedOf(id) }]));
    },
    errorKind: (err) => (/shop_flash_sale_already_exist/.test(String(err)) ? "slot_taken" : /error_param/.test(String(err)) ? "business" : "transient"),
  };
  return { driver, sessions, taken, calls, reservedOf, failNextWith: (m: string) => (failNext = m) };
}

describe("Tạo flash sale tự động — chiến dịch một khung giờ", () => {
  let fx: StockFixture;
  let channel: { id: string; userId: string; channelName: ChannelName };
  let otherChannelId: string;
  let productId: string;
  let campaignId: string;
  const ITEM = "770001";
  const LEAF = `${ITEM}-1`;
  const LEAF2 = `${ITEM}-2`;
  const FORM = { slotStartMin: 720, slotEndMin: 900, repeatDaily: true, leadMinutes: 10, products: [{ itemId: ITEM, discountMode: "PERCENT", discountValue: 10, promoStock: 10 }] };
  /** Mốc đưa lên sàn của khung 12:00 hôm nay với mức 10 phút = 11:50 trừ độ lệch của gian. */
  const createAt = () => new Date(at("23T04:50:00").getTime() - spreadOffsetMs(channel.id));
  const run = (p: ReturnType<typeof fakePlatform>, when: Date, mode: "live" | "shadow" = "live") =>
    // Khung giờ đưa thẳng vào lượt chạy: test không đụng bảng bộ đệm khung giờ dùng chung cả hệ thống.
    runFlashSaleForChannel(channel.id, when, { driver: p.driver, mode, reservedWaitsMs: [0], slots: SLOTS });
  const product = () => prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true } });
  const sessions = () => prisma.flashSaleSession.findMany({ where: { channelId: channel.id }, orderBy: { startAt: "asc" } });
  const reset = async () => {
    await prisma.flashSaleSession.deleteMany({ where: { channelId: channel.id } });
    await prisma.flashSaleCampaign.deleteMany({ where: { channelId: channel.id } });
    await prisma.channelProduct.updateMany({ where: { channelId: channel.id }, data: { channelReservedStock: 0 } });
    await prisma.channel.update({ where: { id: channel.id }, data: { reservedStockCounted: false } });
    await prisma.product.update({ where: { id: productId }, data: { promoHoldQuantity: 0, holdQuantity: 0, quantityInStock: 50 } });
    await prisma.stockPushJob.deleteMany({ where: { channelId: { in: [channel.id, otherChannelId] } } });
    campaignId = (await saveCampaign(channel, null, FORM, NOW)).id;
  };

  beforeAll(async () => {
    fx = await createStockFixture("flash-sale");
    channel = { id: fx.channelId, userId: fx.userId, channelName: ChannelName.SHOPEE };
    await setStockSettings(fx.userId, { stockModel: "ON_HAND" });
    await prisma.channel.update({ where: { id: fx.channelId }, data: { stockSyncEnabled: true } });
    const other = await prisma.channel.create({
      data: { userId: fx.userId, channelName: ChannelName.TIKTOK, shopName: `TEST-${fx.suffix}-TT`, externalShopId: `8${Date.now()}`, refreshToken: "x", status: "ACTIVE", stockSyncEnabled: true },
    });
    otherChannelId = other.id;
    productId = await fx.createProduct(50);
    await prisma.product.update({ where: { id: productId }, data: { costPrice: 40_000 } });
    const base = { productName: "Áo thun test", price: 75_000, productId, channelStock: 50 };
    await prisma.channelProduct.createMany({
      data: [
        { ...base, channelId: fx.channelId, channelSku: `FS-${fx.suffix}-1`, externalId: LEAF, variantName: "Đen" },
        // Phân loại thứ hai CHƯA nối kho: lấy tồn từ số sàn.
        { ...base, productId: null, channelId: fx.channelId, channelSku: `FS-${fx.suffix}-2`, externalId: LEAF2, variantName: "Trắng", channelStock: 8, costPrice: 40_000 },
        { ...base, channelId: otherChannelId, channelSku: `FS-${fx.suffix}-TT`, externalId: "880001-1" },
      ],
    });
  });

  afterAll(async () => {
    await fx.cleanup();
  });

  it("chưa tới mốc: KHÔNG đưa lên sàn (không ôm tồn sớm), hẹn đúng mốc 11:50 trừ độ lệch của gian", async () => {
    await reset();
    const p = fakePlatform();
    const r = await run(p, NOW);
    expect(p.calls.create).toBe(0);
    expect(await sessions()).toHaveLength(0);
    expect(r.nextRunAt!.getTime()).toBe(createAt().getTime());
  });

  it("tới mốc: tạo đúng MỘT đợt cho khung của chiến dịch; phần sàn giữ vào Đang giữ; gian giữ nhận bể chung + phần nó giữ", async () => {
    const p = fakePlatform();
    const r = await run(p, createAt());
    expect(r).toMatchObject({ status: "ok", created: 1, error: null });
    const [s] = await sessions();
    expect(s).toMatchObject({ status: "CREATED", campaignId, timeslotId: "910001", productCount: 1, leafCount: 2 });
    // Lá đã nối kho: 10 cái (Tổng kho còn 50); lá chưa nối: tồn sàn chỉ 8 → 8. Giá 75.000 − 10 % = 67.500.
    expect((s.payload as unknown as SessionPayload).products[0].leaves.map((l) => [l.externalId, l.promoPrice, l.promoStock])).toEqual([
      [LEAF, 67_500, 10],
      [LEAF2, 67_500, 8],
    ]);
    const prod = await product();
    expect(prod.promoHoldQuantity).toBe(10); // chỉ lá ĐÃ NỐI mới vào Đang giữ của SKU kho
    expect(availableNet(prod, 0)).toBe(40);
    const ch = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(ch.reservedStockCounted).toBe(true);
    expect(channelPushValue(prod, 0, { channelReservedStock: 10 }, ch)).toBe(50); // gian đang giữ: tổng không đổi
    expect(await prisma.stockPushJob.count({ where: { channelId: otherChannelId, productId } })).toBe(1); // gian khác nhận 40
    // Lượt kế: cuối khung (15:00) để đọc lại phần sàn giữ — khung 21:00 không thuộc chiến dịch nào.
    expect(r.nextRunAt!.getTime()).toBe(at("23T08:00:01").getTime());
  });

  it("chạy lại ngay: không tạo trùng", async () => {
    const p = fakePlatform();
    await run(p, new Date(createAt().getTime() + 30_000));
    expect(p.calls.create).toBe(0);
    expect(await sessions()).toHaveLength(1);
  });

  it("hết khung: đóng đợt, phần sàn giữ về 0; mốc kế còn xa thì gian nghỉ tối đa 6 giờ rồi tự soát lại", async () => {
    const p = fakePlatform(); // sàn giả mới = sàn đã nhả hết
    const r = await run(p, at("23T08:00:05"));
    expect((await sessions())[0].status).toBe("ENDED");
    expect((await product()).promoHoldQuantity).toBe(0);
    // Mốc đưa lên sàn kế (11:50 ngày mai) còn hơn 6 giờ → lượt kế = 6 giờ nữa (làm mới khung giờ, soát lại lịch).
    expect(r.nextRunAt!.getTime()).toBe(at("23T14:00:05").getTime());
    expect(r.nextRunAt!.getTime()).toBeLessThan(at("24T04:50:00").getTime() - spreadOffsetMs(channel.id));
  });

  it("sát giờ quá (còn 1 phút) thì thôi không tạo — mất một khung, không tạo vội", async () => {
    await reset();
    const p = fakePlatform();
    const r = await run(p, at("23T04:59:00"));
    expect(p.calls.create).toBe(0);
    expect(r.error).toBeNull();
  });

  it("CHẠY THỬ: ghi lại đợt sẽ tạo, KHÔNG gửi lệnh ghi, không giữ tồn", async () => {
    await reset();
    const p = fakePlatform();
    const r = await run(p, createAt(), "shadow");
    expect(r).toMatchObject({ status: "shadow", created: 1 });
    expect(p.calls.create).toBe(0);
    expect((await sessions()).map((s) => [s.status, s.platformId])).toEqual([["SHADOW", null]]);
    expect((await product()).promoHoldQuantity).toBe(0);
  });

  it("chế độ theo sàn: Shopee gửi sàn thật, TikTok chạy thử; biến FLASH_SALE_MODE ép cả hệ thống (shadow = đường lui)", () => {
    expect(flashSaleMode("SHOPEE", {})).toBe("live");
    expect(flashSaleMode("TIKTOK", {})).toBe("shadow");
    expect(flashSaleMode("LAZADA", {})).toBe("shadow");
    expect(flashSaleMode("SHOPEE", { FLASH_SALE_MODE: "shadow" })).toBe("shadow");
    expect(flashSaleMode("TIKTOK", { FLASH_SALE_MODE: "live" })).toBe("live");
  });

  it("gian vừa chuyển từ chạy thử sang gửi sàn thật: dòng chạy thử của khung chưa tới được thay bằng đợt thật", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt(), "shadow");
    expect((await sessions()).map((s) => [s.status, s.platformId])).toEqual([["SHADOW", null]]);
    const r = await run(p, new Date(createAt().getTime() + 30_000));
    expect(r).toMatchObject({ status: "ok", created: 1 });
    expect(p.calls.create).toBe(1);
    const [s] = await sessions();
    expect(s.status).toBe("CREATED");
    expect(s.platformId).not.toBeNull();
  });

  it("khung khách đã tự tạo đợt trên sàn → bỏ khung đó, không coi là lỗi", async () => {
    await reset();
    const p = fakePlatform();
    p.taken.add("910001");
    const r = await run(p, createAt());
    expect(r).toMatchObject({ status: "skipped", created: 0, skipped: 1, error: null });
    expect((await sessions())[0]).toMatchObject({ status: "SKIPPED" });
  });

  it("sàn lỗi tạm lúc tạo: không ghi gì, 45 giây sau thử lại và thành công", async () => {
    await reset();
    const p = fakePlatform();
    p.failNextWith("fetch failed");
    const first = await run(p, createAt());
    expect(first).toMatchObject({ status: "failed", created: 0 });
    expect(await sessions()).toHaveLength(0);
    expect(first.nextRunAt!.getTime()).toBe(createAt().getTime() + 45_000);
    const second = await run(p, first.nextRunAt!);
    expect(second).toMatchObject({ status: "ok", created: 1, error: null });
  });

  it("khách sửa chiến dịch (giảm theo số tiền) khi đợt đã lên sàn: gỡ đợt cũ, tạo lại theo mức mới", async () => {
    const p = fakePlatform();
    await reset();
    await run(p, createAt());
    await saveCampaign(channel, campaignId, { ...FORM, products: [{ itemId: ITEM, discountMode: "AMOUNT", discountValue: 15_000, promoStock: 5 }] }, new Date(createAt().getTime() + 60_000));
    expect((await sessions()).map((s) => s.status)).toEqual(["STALE"]);
    await run(p, new Date(createAt().getTime() + 90_000));
    expect(p.calls.cancel).toBe(1);
    const [s] = await sessions();
    expect(s.status).toBe("CREATED");
    expect((s.payload as unknown as SessionPayload).products[0].leaves[0]).toMatchObject({ promoPrice: 60_000, promoStock: 5 });
  });

  it("LƯỚI ĐỠ: kênh khác bán gần hết → Có thể bán âm → gỡ sản phẩm khỏi đợt chưa chạy, sàn nhả tồn", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt());
    await prisma.product.update({ where: { id: productId }, data: { holdQuantity: 45 } }); // 50 − 45 − 10 = −5
    expect(availableNet(await product(), 0)).toBe(-5);
    await run(p, new Date(createAt().getTime() + 120_000));
    expect(p.calls.remove).toBe(1);
    const prod = await product();
    expect(prod.promoHoldQuantity).toBe(0);
    expect(availableNet(prod, 0)).toBe(5);
    expect((await sessions())[0].leafCount).toBe(0);
  });

  it("khách TẮT chiến dịch: gỡ đợt chưa chạy, thôi tính phần giữ, không hẹn lượt nữa", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt());
    await setCampaignEnabled(channel.id, campaignId, false, new Date(createAt().getTime() + 60_000));
    const r = await run(p, new Date(createAt().getTime() + 90_000));
    expect(r).toMatchObject({ status: "off", nextRunAt: null });
    expect(await sessions()).toHaveLength(0);
    expect(p.sessions.size).toBe(0);
    expect((await product()).promoHoldQuantity).toBe(0);
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).reservedStockCounted).toBe(false);
  });

  it("khách TẮT chiến dịch lúc đợt ĐANG chạy: dừng luôn đợt trên sàn, phần giữ về 0, nhật ký ghi Đã dừng, khung đó không tạo lại", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt());
    const mid = at("23T05:30:00"); // 12:30, giữa khung 12:00–15:00
    await setCampaignEnabled(channel.id, campaignId, false, mid);
    const r = await run(p, mid);
    expect(p.calls).toMatchObject({ stop: 1, cancel: 0 });
    expect(p.sessions.size).toBe(0);
    const [s] = await sessions();
    expect(s.status).toBe("STOPPED");
    expect(s.reason).toContain("tắt chiến dịch");
    expect((await product()).promoHoldQuantity).toBe(0);
    expect(r).toMatchObject({ status: "off", error: null, nextRunAt: null });
    // Bật lại ngay trong khung: không tạo lại đợt cho khung đang chạy, không gọi dừng lần nữa.
    await setCampaignEnabled(channel.id, campaignId, true, mid);
    await run(p, new Date(mid.getTime() + 60_000));
    expect(p.calls).toMatchObject({ create: 1, stop: 1 });
    expect((await sessions()).map((x) => x.status)).toEqual(["STOPPED"]);
  });

  it("khách SỬA chiến dịch lúc đợt đang chạy: đợt đang chạy giữ nguyên; XÓA chiến dịch thì dừng đợt", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt());
    const mid = at("23T05:30:00");
    await saveCampaign(channel, campaignId, { ...FORM, products: [{ itemId: ITEM, discountMode: "AMOUNT", discountValue: 5000, promoStock: 10 }] }, mid);
    await run(p, mid);
    expect(p.calls).toMatchObject({ stop: 0, cancel: 0 });
    expect((await sessions()).map((x) => x.status)).toEqual(["CREATED"]);
    await deleteCampaign(channel.id, campaignId, mid);
    await run(p, new Date(mid.getTime() + 60_000));
    expect(p.calls.stop).toBe(1);
    const [s] = await sessions();
    expect(s).toMatchObject({ status: "STOPPED", campaignId: null });
    expect(s.reason).toContain("xóa chiến dịch");
  });

  it("sàn nhả tồn CHẬM sau khi gỡ đợt (đo 24/12: giây thứ 5 vẫn chưa nhả): đọc lại tới khi số đổi, không kẹt số cũ", async () => {
    await reset();
    const p = fakePlatform();
    await run(p, createAt());
    const held = () => prisma.channelProduct.findMany({ where: { channelId: channel.id, externalId: { in: [LEAF, LEAF2] } }, orderBy: { externalId: "asc" }, select: { channelReservedStock: true } });
    expect((await held()).map((r) => r.channelReservedStock)).toEqual([10, 8]);
    await setCampaignEnabled(channel.id, campaignId, false, new Date(createAt().getTime() + 60_000));
    // Lần đọc đầu sau khi gỡ: sàn vẫn trả số cũ. Lần hai mới trả số đã nhả.
    let reads = 0;
    const slow: FlashSaleDriver = {
      ...p.driver,
      readStock: async (c, ids) =>
        ++reads === 1 ? new Map<string, LeafStock>(ids.map((id) => [id, { sellerStock: null, reserved: id === LEAF ? 10 : 8 }])) : p.driver.readStock!(c, ids),
    };
    await runFlashSaleForChannel(channel.id, new Date(createAt().getTime() + 90_000), { driver: slow, mode: "live", reservedWaitsMs: [0, 0, 0], slots: SLOTS });
    expect(reads).toBe(2);
    expect((await held()).map((r) => r.channelReservedStock)).toEqual([0, 0]);
  });

  it("SAO CHÉP sang khung khác: mỗi khung một chiến dịch riêng cùng sản phẩm + giá; khung đã có thì bỏ qua", async () => {
    await reset();
    const r = await copyCampaign(channel, campaignId, [{ startMin: 1260, endMin: 1440 }, { startMin: 720, endMin: 900 }], NOW);
    expect(r).toEqual({ created: 1, skipped: 1 });
    const copy = await prisma.flashSaleCampaign.findFirstOrThrow({ where: { channelId: channel.id, slotStartMin: 1260 }, include: { products: true } });
    expect(copy).toMatchObject({ name: "Flash Sale 21:00–24:00", repeatDaily: true, leadMinutes: 10 });
    expect(copy.products.map((x) => [x.itemId, x.discountMode, x.discountValue, x.promoStock])).toEqual([[ITEM, "PERCENT", 10, 10]]);
    // Hai chiến dịch → hai khung trong ngày đều có mốc đưa lên sàn riêng.
    const p = fakePlatform();
    await run(p, createAt());
    const second = await run(p, new Date(at("23T13:50:00").getTime() - spreadOffsetMs(channel.id)));
    expect(second.created).toBe(1);
    expect((await sessions()).map((s) => s.timeslotId)).toEqual(["910001", "910002"]);
  });

  it("RÀO GIẢM CHỒNG: lượt đồng bộ ghi giá Flash Sale của đợt trước vào giá đang bán → đợt nối khung vẫn tính từ giá thường", async () => {
    await reset();
    await saveCampaign(channel, null, { ...FORM, slotStartMin: 1260, slotEndMin: 1440 }, NOW);
    const p = fakePlatform();
    await run(p, createAt()); // đợt 12:00–15:00 lên sàn: 75.000 → 67.500
    const leafRow = { channelId_channelSku: { channelId: channel.id, channelSku: `FS-${fx.suffix}-1` } };
    try {
      // Đồng bộ sản phẩm chạy lúc đợt đang chạy: sàn trả giá "đang bán" = giá Flash Sale (đo 24/12/2026).
      await prisma.channelProduct.update({ where: leafRow, data: { price: 67_500 } });
      const second = await run(p, new Date(at("23T13:50:00").getTime() - spreadOffsetMs(channel.id)));
      expect(second.created).toBe(1);
      const s2 = (await sessions()).find((s) => s.timeslotId === "910002")!;
      // Không có rào: 67.500 − 10 % = 60.700. Có rào: lấy lại giá đang bán 75.000 đã ghi trong đợt trước.
      // (Phân loại thứ hai không vào đợt này: sàn giả còn giữ hết 8 cái tồn của nó cho đợt trước.)
      expect((s2.payload as unknown as SessionPayload).products[0].leaves.map((l) => [l.externalId, l.listPrice, l.promoPrice])).toEqual([[LEAF, 75_000, 67_500]]);
    } finally {
      await prisma.channelProduct.update({ where: leafRow, data: { price: 75_000 } });
    }
    // Hàm thuần: giá đang lưu khác giá Flash Sale đợt trước (người bán đổi giá thật) thì dùng giá đang lưu.
    expect(unpollutedListPrice(67_500, { listPrice: 75_000, promoPrice: 67_500 })).toBe(75_000);
    expect(unpollutedListPrice(70_000, { listPrice: 75_000, promoPrice: 67_500 })).toBe(70_000);
    expect(unpollutedListPrice(67_500, undefined)).toBe(67_500);
  });

  it("giá gốc do lượt đồng bộ ghi: giảm 1.000 đ so với giá đang bán vẫn vào đợt (Shopee tính 5 % trên giá gốc)", async () => {
    await reset();
    await saveCampaign(channel, campaignId, { ...FORM, products: [{ itemId: ITEM, discountMode: "AMOUNT", discountValue: 1_000, promoStock: 5 }] }, NOW);
    const where = { channelId: channel.id, externalId: { in: [LEAF, LEAF2] } };
    try {
      // Chưa có giá gốc: 1.000 / 75.000 = 1,3 % → cả hai phân loại bị loại, khung bị bỏ.
      const before = await run(fakePlatform(), createAt(), "shadow");
      expect(before).toMatchObject({ created: 0, skipped: 1 });
      await prisma.flashSaleSession.deleteMany({ where: { channelId: channel.id } });
      // Đồng bộ ghi giá gốc 100.000 (đang bán 75.000 = đã giảm 25 %) → 74.000 là giảm 26 % so với giá gốc.
      await prisma.channelProduct.updateMany({ where, data: { originalPrice: 100_000 } });
      const p = fakePlatform();
      expect(await run(p, createAt())).toMatchObject({ status: "ok", created: 1 });
      expect([...p.sessions.values()][0].products[0].leaves.map((l) => l.price)).toEqual([74_000, 74_000]);
    } finally {
      await prisma.channelProduct.updateMany({ where, data: { originalPrice: null } });
    }
  });

  it("tạo dòng vé của gian: nhiều lượt cùng lúc không tranh nhau (gặp thật 23/12: upsert song song vỡ khóa duy nhất)", async () => {
    await prisma.flashSaleCampaign.deleteMany({ where: { channelId: channel.id } });
    await prisma.flashSaleChannel.deleteMany({ where: { channelId: channel.id } });
    await Promise.all(Array.from({ length: 8 }, () => ensureChannelRow(channel.id, channel.userId)));
    expect(await prisma.flashSaleChannel.count({ where: { channelId: channel.id } })).toBe(1);
  });

  it("rào lúc lưu: trùng khung, quá 10 sản phẩm, thiếu sản phẩm, sản phẩm không có trên gian", async () => {
    await reset();
    const save = (over: Record<string, unknown>) => saveCampaign(channel, null, { ...FORM, slotStartMin: 540, slotEndMin: 720, ...over }, NOW);
    await expect(saveCampaign(channel, null, FORM, NOW)).rejects.toThrow(CampaignInputError); // khung 12–15 đã có
    await expect(save({ products: [] })).rejects.toThrow("Chưa chọn sản phẩm");
    await expect(save({ products: Array.from({ length: 11 }, (_, i) => ({ itemId: String(880000 + i), discountMode: "PERCENT", discountValue: 10, promoStock: 5 })) })).rejects.toThrow("tối đa 10 sản phẩm");
    await expect(save({ products: [{ itemId: "999999999", discountMode: "PERCENT", discountValue: 10, promoStock: 5 }] })).rejects.toThrow("không còn bán trên gian");
    await expect(save({ products: [{ itemId: ITEM, discountMode: "PERCENT", discountValue: 95, promoStock: 5 }] })).rejects.toThrow("Mức giảm không hợp lệ");
    // Số lượng theo % tồn: ngoài 1–100 thì không lưu.
    const pct = (promoStock: number) => save({ products: [{ itemId: ITEM, discountMode: "PERCENT", discountValue: 10, stockMode: "PERCENT", promoStock }] });
    await expect(pct(0)).rejects.toThrow("theo % tồn kho phải từ 1 đến 100");
    await expect(pct(101)).rejects.toThrow("theo % tồn kho phải từ 1 đến 100");
  });

  it("SỐ LƯỢNG THEO % TỒN (anh Trung 29/12): phần nguyên của số còn bán được lúc đưa lên sàn; dưới 1 cái thì phân loại không vào đợt", async () => {
    await reset();
    const percent = (promoStock: number) => saveCampaign(channel, campaignId, { ...FORM, products: [{ itemId: ITEM, discountMode: "PERCENT", discountValue: 10, stockMode: "PERCENT", promoStock }] }, NOW);
    const leavesOf = async () => ((await sessions())[0].payload as unknown as SessionPayload).products[0].leaves.map((l) => [l.externalId, l.promoStock, l.state]);

    // 30 %: lá đã nối kho — Tổng kho còn 50 → 15; lá chưa nối — tồn sàn 8 → 2,4 → 2.
    await percent(30);
    expect((await campaignDrafts(campaignId)).map((d) => [d.stockMode, d.promoStock])).toEqual([["PERCENT", 30]]);
    const p = fakePlatform();
    expect(await run(p, createAt())).toMatchObject({ status: "ok", created: 1 });
    expect(await leavesOf()).toEqual([
      [LEAF, 15, "ok"],
      [LEAF2, 2, "ok"],
    ]);
    expect(p.reservedOf(LEAF)).toBe(15); // đúng số gửi lên sàn
    expect((await product()).promoHoldQuantity).toBe(15);

    // Tồn đổi thì lượt sau tính lại theo tồn mới: kho còn 20 → 30 % = 6.
    await reset();
    await percent(30);
    await prisma.product.update({ where: { id: productId }, data: { quantityInStock: 20 } });
    expect(await run(fakePlatform(), createAt())).toMatchObject({ status: "ok", created: 1 });
    expect((await leavesOf())[0]).toEqual([LEAF, 6, "ok"]);

    // 10 %: lá chưa nối 8 cái → 0,8 → KHÔNG vào đợt (không ép 1 cái); lá đã nối 50 → 5 vẫn chạy.
    await reset();
    await percent(10);
    const q = fakePlatform();
    expect(await run(q, createAt())).toMatchObject({ status: "ok", created: 1 });
    expect(await leavesOf()).toEqual([[LEAF, 5, "ok"]]);
    expect(q.reservedOf(LEAF2)).toBe(0);

    // Sao chép giữ nguyên cách đặt theo %.
    await copyCampaign(channel, campaignId, [{ startMin: 1260, endMin: 1440 }], NOW);
    const copy = await prisma.flashSaleCampaign.findFirstOrThrow({ where: { channelId: channel.id, slotStartMin: 1260 }, include: { products: true } });
    expect(copy.products.map((x) => [x.stockMode, x.promoStock])).toEqual([["PERCENT", 10]]);
  });
});
