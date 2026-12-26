// Trọn một lượt "Tạo flash sale tự động" cho GIAN TIKTOK, trên DB dev với SÀN GIẢ (không gọi TikTok).
// Những chỗ TikTok khác Shopee (rules.ts › PLATFORM_TRAITS.TIKTOK): shop tự đặt giờ nên không hỏi khung
// của sàn; sàn không giữ tồn nên không đụng tới "Đang giữ" của Tổng kho; số lượng được bỏ trống; một
// sản phẩm không nằm trong hai chiến dịch chồng giờ; sàn từ chối theo từng SẢN PHẨM.
import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, type Channel } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { createStockFixture, setStockSettings, type StockFixture } from "../../../integrations/__tests__/fixtures";
import { TIKTOK_PROMOTION_WRITE_SCOPE_AT } from "../../../integrations/tiktok/scopes";
import { CampaignInputError, copyCampaign, deleteCampaign, saveCampaign, setCampaignEnabled } from "../campaigns";
import type { FlashSaleDriver, SessionProductInput, SessionSpec } from "../driver";
import { runFlashSaleForChannel, spreadOffsetMs, type SessionPayload } from "../run";

const vn = (iso: string) => new Date(`2026-12-${iso}+07:00`);
const NOW = vn("26T08:00:00");

/** Sàn giả kiểu TikTok: không có khung giờ để hỏi, không có phần giữ tồn để đọc; từ chối theo sản phẩm. */
function fakeTiktok() {
  const sessions = new Map<string, { spec: SessionSpec; products: SessionProductInput[] }>();
  const calls = { create: 0, cancel: 0, stop: 0 };
  const reject = new Map<string, string>();
  let failNext: string | null = null;
  let seq = 0;
  const driver: FlashSaleDriver = {
    async create(_c: Channel, spec: SessionSpec, products: SessionProductInput[]) {
      calls.create++;
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw new Error(e);
      }
      const platformId = `77${++seq}`;
      sessions.set(platformId, { spec, products: products.filter((p) => !reject.has(p.itemId)) });
      return { platformId, failed: products.filter((p) => reject.has(p.itemId)).map((p) => ({ externalId: p.itemId, reason: reject.get(p.itemId)! })) };
    },
    async cancel(_c: Channel, platformId: string) {
      calls.cancel++;
      sessions.delete(platformId);
    },
    async stop(_c: Channel, platformId: string) {
      calls.stop++;
      sessions.delete(platformId);
    },
    async removeProducts() {
      throw new Error("TikTok không giữ tồn: bộ chạy không được gọi gỡ sản phẩm (lưới đỡ)");
    },
    errorKind: (err) => (/NOI_DUNG/.test(String(err)) ? "business" : "transient"),
  };
  return { driver, sessions, calls, reject, failNextWith: (m: string) => (failNext = m) };
}

describe("Tạo flash sale tự động — gian TikTok (shop tự đặt giờ, sàn không giữ tồn)", () => {
  let fx: StockFixture;
  let channel: { id: string; userId: string; channelName: ChannelName };
  let productId: string;
  let campaignId: string;
  const A = "1730000000000000001";
  const B = "1730000000000000002";
  const A1 = `${A}-9001`;
  const A2 = `${A}-9002`;
  const B1 = `${B}-9003`;
  /** 09:00–11:00, lặp lại mỗi ngày; sản phẩm A để không giới hạn, B đặt 5 cái mỗi phân loại. */
  const FORM = {
    slotStartMin: 540,
    slotEndMin: 660,
    repeatDaily: true,
    leadMinutes: 10,
    purchaseLimit: 3,
    products: [
      { itemId: A, discountMode: "PERCENT", discountValue: 10, promoStock: 0 },
      { itemId: B, discountMode: "AMOUNT", discountValue: 20_000, promoStock: 5 },
    ],
  };
  /** Mốc đưa lên sàn của khung 09:00 một ngày với mức 10 phút = 08:50 trừ độ lệch của gian. */
  const createAt = (day = "26") => new Date(vn(`${day}T08:50:00`).getTime() - spreadOffsetMs(channel.id));
  const run = (p: ReturnType<typeof fakeTiktok>, when: Date, mode: "live" | "shadow" = "live") => runFlashSaleForChannel(channel.id, when, { driver: p.driver, mode, reservedWaitsMs: [0] });
  const sessions = () => prisma.flashSaleSession.findMany({ where: { channelId: channel.id }, orderBy: { startAt: "asc" } });
  const reset = async (form: Record<string, unknown> = FORM) => {
    await prisma.flashSaleSession.deleteMany({ where: { channelId: channel.id } });
    await prisma.flashSaleCampaign.deleteMany({ where: { channelId: channel.id } });
    campaignId = (await saveCampaign(channel, null, form, NOW)).id;
  };

  beforeAll(async () => {
    fx = await createStockFixture("flash-sale-tt");
    await setStockSettings(fx.userId, { stockModel: "ON_HAND" });
    const tt = await prisma.channel.create({
      data: {
        userId: fx.userId,
        channelName: ChannelName.TIKTOK,
        shopName: `TEST-${fx.suffix}-TT`,
        externalShopId: `7${Date.now()}`,
        refreshToken: "x",
        status: "ACTIVE",
        stockSyncEnabled: true,
        authorizedAt: new Date(TIKTOK_PROMOTION_WRITE_SCOPE_AT.getTime() + 60_000),
      },
    });
    channel = { id: tt.id, userId: fx.userId, channelName: ChannelName.TIKTOK };
    productId = await fx.createProduct(50);
    await prisma.product.update({ where: { id: productId }, data: { costPrice: 40_000 } });
    const base = { channelId: tt.id, productName: "Áo thun test", price: 75_000, channelStock: 50 };
    await prisma.channelProduct.createMany({
      data: [
        // A1 đã nối Tổng kho (50 cái); A2 chưa nối, tồn sàn 8; B1 chưa nối, tồn sàn 3 (ít hơn số khách đặt).
        { ...base, productId, channelSku: `TT-${fx.suffix}-A1`, externalId: A1, variantName: "Đen" },
        { ...base, channelSku: `TT-${fx.suffix}-A2`, externalId: A2, variantName: "Trắng", channelStock: 8, costPrice: 40_000 },
        { ...base, productName: "Quần test", price: 200_000, channelSku: `TT-${fx.suffix}-B1`, externalId: B1, channelStock: 3 },
      ],
    });
  });

  afterAll(async () => {
    await fx.cleanup();
  });

  it("chưa tới mốc: không tạo đợt, hẹn đúng mốc 08:50 trừ độ lệch của gian — khung lấy từ giờ khách đặt, không hỏi sàn", async () => {
    await reset();
    const p = fakeTiktok();
    const r = await run(p, NOW);
    expect(p.calls.create).toBe(0);
    expect(await sessions()).toEqual([]);
    expect(r.nextRunAt?.getTime()).toBe(createAt().getTime());
  });

  it("tới mốc: tạo MỘT đợt đúng giờ + tên chiến dịch; bỏ trống số lượng gửi 'không giới hạn', có đặt thì không vượt tồn; KHÔNG đụng Đang giữ của Tổng kho", async () => {
    await reset();
    const p = fakeTiktok();
    const r = await run(p, createAt());
    expect(r).toMatchObject({ status: "ok", created: 1, error: null });
    const [made] = [...p.sessions.values()];
    expect(made.spec).toMatchObject({ startAt: vn("26T09:00:00"), endAt: vn("26T11:00:00"), name: "Flash Sale 09:00–11:00" });
    expect(made.spec.timeslotId.startsWith("tu-dat-")).toBe(true);
    expect(made.products).toEqual([
      // 75.000 giảm 10 % = 67.500; không giới hạn → stock null.
      { itemId: A, purchaseLimit: 3, leaves: [{ externalId: A1, price: 67_500, stock: null }, { externalId: A2, price: 67_500, stock: null }] },
      // 200.000 giảm 20.000; khách đặt 5 nhưng sàn còn 3.
      { itemId: B, purchaseLimit: 3, leaves: [{ externalId: B1, price: 180_000, stock: 3 }] },
    ]);
    const [s] = await sessions();
    expect(s).toMatchObject({ status: "CREATED", platformId: "771", campaignId, productCount: 2, leafCount: 3, failedCount: 0 });
    expect((s.payload as unknown as SessionPayload).products[0].leaves[0]).toMatchObject({ unlimited: true, promoStock: 0, state: "ok" });
    expect((s.payload as unknown as SessionPayload).products[1].leaves[0]).toMatchObject({ promoStock: 3, state: "ok" });
    // Sàn không giữ tồn cho đợt shop tự tạo → gian không được tính phần giữ, Tổng kho không đổi.
    expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).reservedStockCounted).toBe(false);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).promoHoldQuantity).toBe(0);
    // Lượt kế: cuối đợt (11:00) hay mốc ngày mai, cái nào tới trước.
    expect(r.nextRunAt?.getTime()).toBe(vn("26T11:00:01").getTime());
  });

  it("chạy lại ngay: không tạo trùng; hôm sau tới mốc thì tạo đợt mới của ngày mới", async () => {
    await reset();
    const p = fakeTiktok();
    await run(p, createAt());
    await run(p, new Date(createAt().getTime() + 30_000));
    expect(p.calls.create).toBe(1);
    const ended = await run(p, vn("26T11:00:01"));
    // Mốc ngày mai còn xa hơn 6 giờ → gian nghỉ tối đa 6 giờ rồi tự soát lại (như Shopee).
    expect(ended.nextRunAt?.getTime()).toBe(vn("26T17:00:01").getTime());
    await run(p, createAt("27"));
    expect(p.calls.create).toBe(2);
    expect((await sessions()).map((s) => [s.status, s.startAt.toISOString()])).toEqual([
      ["ENDED", vn("26T09:00:00").toISOString()],
      ["CREATED", vn("27T09:00:00").toISOString()],
    ]);
  });

  it("chiến dịch chỉ chạy một ngày: tới đúng ngày mới tạo, ngày khác không", async () => {
    await reset({ ...FORM, repeatDaily: false, runDate: "2026-12-27" });
    const p = fakeTiktok();
    const today = await run(p, createAt());
    expect(p.calls.create).toBe(0);
    expect(today.nextRunAt?.getTime()).toBe(Math.min(createAt("27").getTime(), createAt().getTime() + 6 * 3_600_000));
    await run(p, createAt("27"));
    expect(p.calls.create).toBe(1);
    await run(p, createAt("28"));
    expect(p.calls.create).toBe(1);
  });

  it("CHẠY THỬ: ghi lại đợt sẽ tạo, KHÔNG gửi lệnh nào lên sàn", async () => {
    await reset();
    const p = fakeTiktok();
    const r = await run(p, createAt(), "shadow");
    expect(r.status).toBe("shadow");
    expect(p.calls).toEqual({ create: 0, cancel: 0, stop: 0 });
    expect((await sessions()).map((s) => [s.status, s.platformId, s.leafCount])).toEqual([["SHADOW", null, 3]]);
  });

  it("sàn từ chối MỘT sản phẩm: đợt vẫn lên với sản phẩm còn lại, mọi phân loại của sản phẩm bị từ chối ghi đúng lý do", async () => {
    await reset();
    const p = fakeTiktok();
    p.reject.set(B, "Mức giảm vượt mức TikTok cho phép với sản phẩm này");
    const r = await run(p, createAt());
    expect(r).toMatchObject({ status: "ok", created: 1 });
    const [s] = await sessions();
    expect(s).toMatchObject({ status: "CREATED", leafCount: 2, failedCount: 1 });
    const payload = s.payload as unknown as SessionPayload;
    expect(payload.products[0].leaves.map((l) => l.state)).toEqual(["ok", "ok"]);
    expect(payload.products[1].leaves[0]).toMatchObject({ state: "rejected", reason: "Mức giảm vượt mức TikTok cho phép với sản phẩm này" });
  });

  it("số bị từ chối đếm theo PHÂN LOẠI: sàn từ chối một sản phẩm có hai phân loại thì ghi 2", async () => {
    await reset();
    const p = fakeTiktok();
    p.reject.set(A, "Sản phẩm đang không bán được trên TikTok");
    await run(p, createAt());
    expect((await sessions())[0]).toMatchObject({ status: "CREATED", leafCount: 1, failedCount: 2 });
  });

  it("sàn từ chối MỌI sản phẩm: dừng đợt rỗng trên sàn, ghi đợt lỗi kèm lý do, không tạo lại khung đó", async () => {
    await reset();
    const p = fakeTiktok();
    p.reject.set(A, "Sản phẩm đang không bán được trên TikTok");
    p.reject.set(B, "Sản phẩm đang không bán được trên TikTok");
    const r = await run(p, createAt());
    expect(r.status).toBe("failed");
    expect(p.calls.cancel).toBe(1);
    expect(p.sessions.size).toBe(0);
    expect((await sessions()).map((s) => [s.status, s.reason])).toEqual([["FAILED", "Sàn từ chối mọi phân loại: Sản phẩm đang không bán được trên TikTok"]]);
    await run(p, new Date(createAt().getTime() + 45_000));
    expect(p.calls.create).toBe(1);
  });

  it("lỗi tạm lúc tạo (sàn bận): không ghi gì, 45 giây sau thử lại và thành công; lỗi nội dung thì ghi đợt lỗi, không thử lại", async () => {
    await reset();
    const p = fakeTiktok();
    p.failNextWith("TikTok API lỗi (code 36009003): Internal error");
    const first = await run(p, createAt());
    expect(first).toMatchObject({ status: "failed", created: 0 });
    expect(await sessions()).toEqual([]);
    expect(first.nextRunAt?.getTime()).toBe(createAt().getTime() + 45_000);
    expect((await run(p, first.nextRunAt!)).created).toBe(1);

    await reset();
    const q = fakeTiktok();
    q.failNextWith("NOI_DUNG Gian chưa cấp quyền khuyến mãi cho Hubsell. Vào Kênh bán, bấm Kết nối lại gian.");
    await run(q, createAt());
    expect((await sessions()).map((s) => [s.status, s.reason])).toEqual([["FAILED", "NOI_DUNG Gian chưa cấp quyền khuyến mãi cho Hubsell. Vào Kênh bán, bấm Kết nối lại gian."]]);
    await run(q, new Date(createAt().getTime() + 45_000));
    expect(q.calls.create).toBe(1);
  });

  it("khách TẮT chiến dịch lúc đợt chưa chạy: gỡ đợt khỏi sàn; lúc đợt ĐANG chạy: dừng đợt, nhật ký ghi Đã dừng", async () => {
    await reset();
    const p = fakeTiktok();
    await run(p, createAt());
    await setCampaignEnabled(channel.id, campaignId, false, new Date(createAt().getTime() + 60_000));
    const off = await run(p, new Date(createAt().getTime() + 90_000));
    expect(p.calls).toMatchObject({ cancel: 1, stop: 0 });
    expect(await sessions()).toEqual([]);
    expect(off).toMatchObject({ status: "off", nextRunAt: null });

    await reset();
    const q = fakeTiktok();
    await run(q, createAt());
    await setCampaignEnabled(channel.id, campaignId, false, vn("26T09:30:00"));
    await run(q, vn("26T09:30:30"));
    expect(q.calls).toMatchObject({ cancel: 0, stop: 1 });
    expect((await sessions()).map((s) => s.status)).toEqual(["STOPPED"]);
  });

  it("khách XÓA chiến dịch lúc đợt đang chạy: dừng đợt trên sàn", async () => {
    await reset();
    const p = fakeTiktok();
    await run(p, createAt());
    await deleteCampaign(channel.id, campaignId, vn("26T09:30:00"));
    await run(p, vn("26T09:30:30"));
    expect(p.calls.stop).toBe(1);
    expect((await sessions()).map((s) => [s.status, s.campaignId])).toEqual([["STOPPED", null]]);
  });

  it("rào lúc lưu: hai chiến dịch chồng giờ có chung sản phẩm thì chặn, nêu tên chiến dịch đang trùng; khác sản phẩm hoặc không chồng giờ thì được", async () => {
    await reset();
    const save = (over: Record<string, unknown>) => saveCampaign(channel, null, { ...FORM, ...over }, NOW);
    const onlyA = [{ itemId: A, discountMode: "PERCENT", discountValue: 10, promoStock: 0 }];
    const onlyB = [{ itemId: B, discountMode: "PERCENT", discountValue: 10, promoStock: 5 }];
    // 10:00–12:00 chồng với 09:00–11:00, cùng có sản phẩm A.
    await expect(save({ slotStartMin: 600, slotEndMin: 720, products: onlyA })).rejects.toThrow("Có 1 sản phẩm đã nằm trong chiến dịch “Flash Sale 09:00–11:00” trùng giờ với chiến dịch này.");
    // Chiến dịch một ngày vẫn trùng với chiến dịch lặp lại mỗi ngày.
    await expect(save({ slotStartMin: 600, slotEndMin: 720, repeatDaily: false, runDate: "2027-01-05", products: onlyA })).rejects.toThrow(CampaignInputError);
    // Chạm đầu mút (11:00–13:00) không tính là chồng giờ.
    const next = await save({ slotStartMin: 660, slotEndMin: 780, products: onlyA });
    // Sửa chính chiến dịch đó không tự trùng với mình.
    await expect(saveCampaign(channel, next.id, { ...FORM, slotStartMin: 660, slotEndMin: 780, products: onlyA }, NOW)).resolves.toMatchObject({ id: next.id });
    // Sửa giờ của nó lấn sang 09:00–11:00 thì chặn.
    await expect(saveCampaign(channel, next.id, { ...FORM, slotStartMin: 630, slotEndMin: 780, products: onlyA }, NOW)).rejects.toThrow(CampaignInputError);
    await prisma.flashSaleCampaign.delete({ where: { id: next.id } });
    // Chồng giờ nhưng sản phẩm khác hẳn: được. Chiến dịch gốc bị thu lại còn A để hai bên không chung sản phẩm.
    await saveCampaign(channel, campaignId, { ...FORM, products: onlyA }, NOW);
    await expect(save({ slotStartMin: 600, slotEndMin: 720, products: onlyB })).resolves.toBeTruthy();
  });

  it("rào lúc lưu theo luật TikTok: tối đa 30 sản phẩm, số lượng bỏ trống được, giới hạn mua kẹp ở 99, mức giảm 1–99 %", async () => {
    await reset();
    const save = (over: Record<string, unknown>) => saveCampaign(channel, null, { ...FORM, slotStartMin: 780, slotEndMin: 840, ...over }, NOW);
    const one = (over: Record<string, unknown>) => [{ itemId: A, discountMode: "PERCENT", discountValue: 10, promoStock: 0, ...over }];
    await prisma.flashSaleCampaign.deleteMany({ where: { channelId: channel.id } });
    await expect(save({ products: Array.from({ length: 31 }, (_, i) => ({ itemId: String(880000 + i), discountMode: "PERCENT", discountValue: 10, promoStock: 0 })) })).rejects.toThrow("tối đa 30 sản phẩm");
    await expect(save({ products: one({ discountValue: 100 }) })).rejects.toThrow("từ 1 đến 99");
    await expect(save({ products: one({ promoStock: 1001 }) })).rejects.toThrow("hoặc bỏ trống nếu không giới hạn");
    const saved = await save({ purchaseLimit: 500, products: one({ discountValue: 3 }) });
    expect(saved.purchaseLimit).toBe(99);
    const [row] = await prisma.flashSaleCampaignProduct.findMany({ where: { campaignId: saved.id } });
    expect(row).toMatchObject({ itemId: A, discountValue: 3, promoStock: 0 });
  });

  it("chiến dịch một ngày mà giờ bắt đầu đã qua (hoặc còn dưới 90 giây): chặn lúc lưu, vì sẽ không bao giờ chạy", async () => {
    await prisma.flashSaleSession.deleteMany({ where: { channelId: channel.id } });
    await prisma.flashSaleCampaign.deleteMany({ where: { channelId: channel.id } });
    const oneOff = (runDate: string, when: Date) => saveCampaign(channel, null, { ...FORM, repeatDaily: false, runDate }, when);
    await expect(oneOff("2026-12-26", vn("26T09:00:00"))).rejects.toThrow("đã qua hoặc còn quá sát");
    await expect(oneOff("2026-12-26", vn("26T08:59:00"))).rejects.toThrow("đã qua hoặc còn quá sát");
    await expect(oneOff("2026-12-25", NOW)).rejects.toThrow(CampaignInputError);
    await expect(oneOff("2026-12-26", NOW)).resolves.toMatchObject({ repeatDaily: false });
  });

  it("SAO CHÉP sang giờ khác: giờ đích chồng với chiến dịch gốc thì bỏ qua (cùng sản phẩm), không chồng thì tạo", async () => {
    await reset();
    const r = await copyCampaign(channel, campaignId, [{ startMin: 600, endMin: 720 }, { startMin: 1200, endMin: 1320 }], NOW);
    expect(r).toEqual({ created: 1, skipped: 1 });
    const all = await prisma.flashSaleCampaign.findMany({ where: { channelId: channel.id }, orderBy: { slotStartMin: "asc" } });
    expect(all.map((c) => [c.slotStartMin, c.slotEndMin, c.name])).toEqual([
      [540, 660, "Flash Sale 09:00–11:00"],
      [1200, 1320, "Flash Sale 20:00–22:00"],
    ]);
  });
});
