// Cảnh báo cháy hàng / sắp hết hàng gom trong DB, không tải cả danh mục vào RAM web (03/11/2026). Chạy trên DB dev.
import "../../integrations/__tests__/load-env";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ChannelName, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { detectLowStock, detectStockouts, stockoutGateEnabled, stockoutGateSql } from "../ops-alerts";

const stamp = Date.now();
let userId = "";
let otherId = "";
let idleId = "";
let chIdleGone = "";
let chIdleOffline = "";
let chIdleLive = "";
let chA = "";
let chB = "";
let chGone = "";
let chOther = "";
const DAY = 86_400_000;

async function product(owner: string, sku: string, qty: number, over: { hold?: number; isActive?: boolean; low?: number } = {}) {
  const p = await prisma.product.create({
    data: {
      userId: owner,
      skuCode: `${sku}-${stamp}`,
      productName: sku,
      quantityInStock: qty,
      holdQuantity: over.hold ?? 0,
      isActive: over.isActive ?? true,
      lowStockThreshold: over.low,
      sellingPrice: 100000,
    },
    select: { id: true },
  });
  return p.id;
}
const link = (channelId: string, sku: string, productId: string) =>
  prisma.channelProduct.create({
    data: { channelId, channelSku: `${sku}-${channelId}`, productName: sku, productId },
    select: { id: true },
  });
async function sale(channelId: string, productId: string, ageDays: number, code: string) {
  await prisma.order.create({
    data: {
      channelId,
      orderCode: `TEST-${stamp}-${code}`,
      customerName: "Khách test",
      itemCount: 1,
      createdAt: new Date(Date.now() - ageDays * DAY),
      items: { create: { channelSku: code, productId, productName: code, quantity: 1, price: 100000 } },
    },
    select: { id: true },
  });
}

describe("detectStockouts / detectLowStock", () => {
  beforeAll(async () => {
    const mkUser = (tag: string) =>
      prisma.user.create({
        data: { email: `test-ops-stock-${tag}-${stamp}@hubsell.test`, passwordHash: "x", fullName: "TEST", role: "ADMIN" },
        select: { id: true },
      });
    userId = (await mkUser("a")).id;
    otherId = (await mkUser("b")).id;
    idleId = (await mkUser("c")).id;
    const mkCh = (owner: string, name: ChannelName, shopName: string, ext: string, status: "ACTIVE" | "DISCONNECTED" = "ACTIVE") =>
      prisma.channel.create({
        data: { userId: owner, channelName: name, shopName, externalShopId: ext, status },
        select: { id: true },
      });
    chA = (await mkCh(userId, ChannelName.SHOPEE, "GIAN-A", `51${stamp}`)).id;
    chB = (await mkCh(userId, ChannelName.TIKTOK, "GIAN-B", `52${stamp}`)).id;
    chGone = (await mkCh(userId, ChannelName.LAZADA, "GIAN-NGAT", `53${stamp}`, "DISCONNECTED")).id;
    chOther = (await mkCh(otherId, ChannelName.SHOPEE, "GIAN-KHAC", `54${stamp}`)).id;

    // A: 4 SKU cháy hàng có đơn gần đây → một thẻ, in 3 mã + "+1".
    for (const s of ["A1", "A2", "A3", "A4"]) {
      const id = await product(userId, s, 0);
      await link(chA, s, id);
      await sale(chA, id, 1, s);
    }
    // Hai dòng sàn cùng một sản phẩm kho: đếm một mã.
    const twin = await product(userId, "B1", 2, { hold: 2 });
    await link(chB, "B1", twin);
    await link(chB, "B1-2", twin);
    await sale(chB, twin, 1, "B1");

    // Không được báo:
    const noSale = await product(userId, "C-KHONG-DON", 0);
    await link(chA, "C-KHONG-DON", noSale);
    const oldSale = await product(userId, "C-DON-CU", 0);
    await link(chA, "C-DON-CU", oldSale);
    await sale(chA, oldSale, 45, "C-CU");
    const inactive = await product(userId, "C-NGUNG", 0, { isActive: false });
    await link(chA, "C-NGUNG", inactive);
    await sale(chA, inactive, 1, "C-NG");
    const inStock = await product(userId, "C-CON", 5, { low: 2 });
    await link(chA, "C-CON", inStock);
    await sale(chA, inStock, 1, "C-CON");
    const onGone = await product(userId, "C-GIAN-NGAT", 0);
    await link(chGone, "C-GIAN-NGAT", onGone);
    await sale(chGone, onGone, 1, "C-NGAT");
    // Đơn của chủ shop khác không làm SKU của chủ shop này thành "đang bán".
    const sharedLook = await product(userId, "C-DON-NGUOI-KHAC", 0);
    await link(chA, "C-DON-NGUOI-KHAC", sharedLook);
    await sale(chOther, sharedLook, 1, "C-KHAC");

    // Chủ shop thứ ba (lát 4.2): CÓ hàng hết + có đơn gần đây, nhưng hàng hết chỉ nối gian đã ngắt / gian
    // quầy; gian đang hoạt động chỉ có dòng sàn chưa nối và một sản phẩm còn hàng → cổng phải đóng ở bước 2.
    chIdleGone = (await mkCh(idleId, ChannelName.SHOPEE, "NHAN-ROI-NGAT", `55${stamp}`, "DISCONNECTED")).id;
    chIdleOffline = (await mkCh(idleId, ChannelName.OFFLINE, "NHAN-ROI-QUAY", `56${stamp}`)).id;
    chIdleLive = (await mkCh(idleId, ChannelName.TIKTOK, "NHAN-ROI-SONG", `57${stamp}`)).id;
    const idleOut = await product(idleId, "D-HET", 0);
    await link(chIdleGone, "D-HET", idleOut);
    await link(chIdleOffline, "D-HET", idleOut);
    await sale(chIdleLive, idleOut, 1, "D-HET");
    const idleIn = await product(idleId, "D-CON", 7);
    await link(chIdleLive, "D-CON", idleIn);
    await sale(chIdleLive, idleIn, 1, "D-CON");
    await prisma.channelProduct.create({
      data: { channelId: chIdleLive, channelSku: `D-CHUA-NOI-${stamp}`, productName: "chưa nối" },
      select: { id: true },
    });

    // Sắp hết: ngưỡng riêng.
    await product(userId, "L-DUOI-NGUONG", 3, { low: 5 });
    await product(userId, "L-TREN-NGUONG", 9, { low: 5 });
    await product(userId, "L-NGUNG", 1, { low: 5, isActive: false });
  }, 120_000);

  afterAll(async () => {
    const channels = [chA, chB, chGone, chOther, chIdleGone, chIdleOffline, chIdleLive];
    await prisma.orderItem.deleteMany({ where: { order: { channelId: { in: channels } } } });
    await prisma.order.deleteMany({ where: { channelId: { in: channels } } });
    await prisma.channelProduct.deleteMany({ where: { channelId: { in: channels } } });
    await prisma.channel.deleteMany({ where: { id: { in: channels } } });
    await prisma.shopSyncSetting.deleteMany({ where: { userId } });
    await prisma.product.deleteMany({ where: { userId: { in: [userId, idleId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId, idleId] } } });
  }, 120_000);

  it("cháy hàng: mỗi gian một thẻ, chỉ SKU đang bán thật, đúng chữ và số", async () => {
    const alerts = await detectStockouts(userId);
    expect(alerts.map((a) => a.dedupeKey).sort()).toEqual([chA, chB].sort());
    const a = alerts.find((x) => x.dedupeKey === chA)!;
    expect(a.type).toBe("stockout");
    expect(a.title).toContain("4 SKU hết hàng");
    expect(a.title).toContain('"GIAN-A"');
    expect(a.summary).toContain("+1 SKU khác");
    const b = alerts.find((x) => x.dedupeKey === chB)!;
    expect(b.title).toContain(`B1-${stamp} hết hàng`); // một SKU: in mã, không in "N SKU"
    for (const x of alerts) expect(`${x.title} ${x.summary}`).not.toMatch(/C-(KHONG-DON|DON-CU|NGUNG|CON|GIAN-NGAT|DON-NGUOI-KHAC)/);
  });

  // ── Lát 4.2 (12/12/2026): câu cổng hỏi trước, không có hàng hết đang nối gian thì không đọc bảng đơn ──
  const gateOf = async (owner: string) =>
    (await prisma.$queryRaw<{ has: boolean }[]>(stockoutGateSql(owner)))[0]?.has;

  /** Mọi nút của kế hoạch (EXPLAIN FORMAT JSON), kể cả nút trong InitPlan / SubPlan. */
  type PlanNode = { "Node Type": string; "Relation Name"?: string; "Actual Loops"?: number; Plans?: PlanNode[] };
  async function gatePlanNodes(owner: string): Promise<PlanNode[]> {
    const r = await prisma.$queryRaw<{ "QUERY PLAN": { Plan: PlanNode }[] }[]>(
      Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${stockoutGateSql(owner)}`
    );
    const out: PlanNode[] = [];
    const walk = (n: PlanNode) => {
      out.push(n);
      for (const c of n.Plans ?? []) walk(c);
    };
    walk(r[0]["QUERY PLAN"][0].Plan);
    return out;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.OPS_STOCKOUT_GATE_OFF;
  });

  it("cổng: mở khi có hàng hết đang nối gian hoạt động, đóng ở hai ca còn lại", async () => {
    expect(await gateOf(userId)).toBe(true);
    expect(await gateOf(otherId)).toBe(false); // không có sản phẩm kho nào
    expect(await gateOf(idleId)).toBe(false); // có hàng hết nhưng chỉ nối gian đã ngắt / gian quầy
  });

  it("cổng: không đụng bảng đơn; chủ shop không có hàng hết thì bước 2 không chạy", async () => {
    const none = await gatePlanNodes(otherId);
    const touched = (nodes: PlanNode[], table: string) =>
      nodes.filter((n) => n["Relation Name"] === table && (n["Actual Loops"] ?? 0) > 0);
    for (const nodes of [none, await gatePlanNodes(idleId), await gatePlanNodes(userId)]) {
      expect(nodes.filter((n) => n["Relation Name"] === "Order" || n["Relation Name"] === "OrderItem")).toEqual([]);
    }
    expect(touched(none, "Product").length).toBeGreaterThan(0); // bước 1 có chạy
    expect(touched(none, "ChannelProduct")).toEqual([]); // bước 2 KHÔNG chạy
    expect(touched(none, "Channel")).toEqual([]);
    // Có hàng hết → bước 2 phải chạy mới biết có nối gian hoạt động không.
    expect(touched(await gatePlanNodes(idleId), "ChannelProduct").length).toBeGreaterThan(0);
  });

  it("cổng đóng → chỉ MỘT câu lệnh, không chạy câu gom đơn 30 ngày", async () => {
    const spy = vi.spyOn(prisma, "$queryRaw");
    expect(await detectStockouts(idleId)).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    expect((await detectStockouts(userId)).length).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2); // cổng mở → thêm câu chính
  });

  it("bật / tắt cổng cho cùng kết quả ở cả ba chủ shop", async () => {
    expect(stockoutGateEnabled({})).toBe(true);
    expect(stockoutGateEnabled({ OPS_STOCKOUT_GATE_OFF: " 1 " })).toBe(false);
    expect(stockoutGateEnabled({ OPS_STOCKOUT_GATE_OFF: "0" })).toBe(true);
    for (const owner of [userId, otherId, idleId]) {
      const withGate = await detectStockouts(owner);
      process.env.OPS_STOCKOUT_GATE_OFF = "1";
      const spy = vi.spyOn(prisma, "$queryRaw");
      const withoutGate = await detectStockouts(owner);
      expect(spy).toHaveBeenCalledTimes(1); // tắt cổng = đúng một câu chính như trước 12/12
      vi.restoreAllMocks();
      delete process.env.OPS_STOCKOUT_GATE_OFF;
      const sorted = (xs: typeof withGate) => [...xs].sort((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
      expect(sorted(withGate)).toEqual(sorted(withoutGate));
    }
  });

  it("chủ shop khác không thấy gì", async () => {
    expect(await detectStockouts(otherId)).toEqual([]);
    expect(await detectLowStock(otherId)).toEqual([]);
  });

  it("sắp hết: theo ngưỡng riêng, ngừng bán không báo, không đặt ngưỡng thì không quét", async () => {
    const keys = (await detectLowStock(userId)).map((a) => a.title);
    expect(keys.some((t) => t.includes("L-DUOI-NGUONG"))).toBe(true);
    expect(keys.some((t) => t.includes("L-TREN-NGUONG"))).toBe(false);
    expect(keys.some((t) => t.includes("L-NGUNG"))).toBe(false);
    expect(keys.some((t) => t.includes("A1"))).toBe(false); // A1 không có ngưỡng, shop chưa đặt mặc định
  });

  it("sắp hết: shop đặt mặc định thì áp cho SKU không có ngưỡng riêng", async () => {
    await prisma.shopSyncSetting.upsert({
      where: { userId },
      create: { userId, lowStockDefault: 1 },
      update: { lowStockDefault: 1 },
    });
    const titles = (await detectLowStock(userId)).map((a) => a.title);
    expect(titles.some((t) => t.includes("A1"))).toBe(true);
    expect(titles.some((t) => t.includes("C-CON"))).toBe(false); // còn 5 > ngưỡng riêng 2
  });
});
