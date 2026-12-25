// ============================================================
// VÁ ĐƠN CŨ: CÁCH "THEO KHÓA" PHẢI CHO ĐÚNG KẾT QUẢ CỦA CÁCH "QUÉT THEO GIAN" (25/12/2026,
// docs/GIA-VON-VA-DON-CU-THEO-MA-THIET-KE.md) — trên DB dev.
//
// Một shop hai gian có đủ các ca của luật khớp: dòng có id lá, dòng cũ khớp theo mã, khóa sku_id, khóa "SPE-",
// dòng quà 0 đ, dòng đã có giá thật, giá riêng của gian thắng giá kho, dòng mang productId. Kèm một shop KHÁC
// trùng cả id lá lẫn mã — dòng của shop đó không được đổi. Mỗi ca chạy hai lần trong giao dịch rồi hủy: một lần
// quét, một lần theo khóa; hai ảnh chụp (dòng → giá) phải bằng nhau.
//
// Không dựng ca hai lá trùng id cùng mức ưu tiên: câu vá chọn một trong hai không theo thứ tự nào (có từ trước),
// nên hai cách có thể chọn khác nhau mà không cách nào sai.
// ============================================================

import "./load-env";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ChannelName, type Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import {
  backfillOrderLinesByChannelProducts,
  backfillOrderLinesByProducts,
  KEYED_MAX_LEAVES,
  quietly,
} from "../../lib/cost-price";

const ROLLBACK = new Error("hủy giao dịch của test");
type Tx = Prisma.TransactionClient;

describe("Vá đơn cũ theo khóa = vá bằng cách quét theo gian", () => {
  let fx: StockFixture;
  let other: StockFixture;
  let chB: string;
  const leaf: Record<string, string> = {};
  const line: Record<string, string> = {};
  let p1: string;
  let p2: string;
  const savedMode = process.env.COST_BACKFILL_MODE;

  const mkLeaf = async (
    name: string,
    channelId: string,
    data: { externalId: string | null; costPrice?: number; productId?: string; productName?: string }
  ) => {
    leaf[name] = (
      await prisma.channelProduct.create({
        data: { channelId, channelSku: `TEST-${fx.suffix}-${name}`, productName: data.productName ?? name, ...data },
      })
    ).id;
  };
  const mkLine = async (
    name: string,
    channelId: string,
    item: { channelSku: string; externalId?: string | null; price?: number; productName?: string; productId?: string; costPriceAtSale?: number }
  ) => {
    const order = await prisma.order.create({
      data: {
        channelId,
        orderCode: `TEST-${fx.suffix}-${name}`,
        customerName: "Khách test",
        itemCount: 1,
        items: { create: { productName: "Hàng test", quantity: 1, price: 150_000, ...item } },
      },
      include: { items: true },
    });
    line[name] = order.items[0].id;
  };

  /** Chạy `run` ở chế độ `mode` trong một giao dịch rồi HỦY; trả số dòng câu vá báo + ảnh chụp (tên dòng → giá). */
  const shot = async (mode: string, run: (tx: Tx) => Promise<number>) => {
    process.env.COST_BACKFILL_MODE = mode;
    let n = -1;
    let costs: Record<string, number> = {};
    await prisma
      .$transaction(async (tx) => {
        n = await run(tx);
        const rows = await tx.orderItem.findMany({
          where: { id: { in: Object.values(line) } },
          select: { id: true, costPriceAtSale: true },
        });
        const byId = new Map(rows.map((r) => [r.id, Number(r.costPriceAtSale)]));
        costs = Object.fromEntries(Object.entries(line).map(([name, id]) => [name, byId.get(id)!]));
        throw ROLLBACK;
      })
      .catch((err) => {
        if (err !== ROLLBACK) throw err;
      });
    return { n, costs };
  };

  beforeAll(async () => {
    fx = await createStockFixture("costkeyed");
    other = await createStockFixture("costkeyedx");
    const t = Date.now();
    chB = (
      await prisma.channel.create({
        data: { userId: fx.userId, channelName: ChannelName.TIKTOK, shopName: `TEST-${fx.suffix}-B` },
      })
    ).id;
    p1 = await fx.createProduct(0);
    p2 = await fx.createProduct(0);
    await prisma.product.update({ where: { id: p1 }, data: { costPrice: 100_000 } });
    await prisma.product.update({ where: { id: p2 }, data: { costPrice: 55_000 } });

    const A = fx.channelId;
    await mkLeaf("RED", A, { externalId: `${t}1-1`, costPrice: 70_000 });
    await mkLeaf("BLUE", A, { externalId: `${t}1-2`, costPrice: 80_000 });
    await mkLeaf("OLD", A, { externalId: null, costPrice: 60_000 });
    await mkLeaf("TK", chB, { externalId: `${t}5-${t}77`, costPrice: 40_000 });
    await mkLeaf("SOLO", A, { externalId: `${t}9`, costPrice: 30_000 });
    await mkLeaf("GIFT", A, { externalId: `${t}3-1`, costPrice: 20_000, productName: "Quà tặng" });
    await mkLeaf("LOWN", A, { externalId: `${t}7-1`, costPrice: 110_000, productId: p1 });
    await mkLeaf("LKHO", chB, { externalId: `${t}7-2`, productId: p1 });

    const sku = (name: string) => `TEST-${fx.suffix}-${name}`;
    await mkLine("byId", A, { channelSku: "MA-KHAC", externalId: `${t}1-1` });
    await mkLine("byIdBlue", A, { channelSku: sku("RED"), externalId: `${t}1-2` }); // mã ghi Đỏ, id là Xanh → theo id
    await mkLine("byCode", A, { channelSku: sku("OLD") });
    await mkLine("bySkuId", chB, { channelSku: `${t}77` });
    await mkLine("bySpe", A, { channelSku: `SPE-${t}9` });
    await mkLine("giftOk", A, { channelSku: sku("GIFT"), externalId: `${t}3-1`, price: 0, productName: "Quà tặng" });
    await mkLine("giftOther", A, { channelSku: sku("GIFT"), externalId: `${t}3-1`, price: 0, productName: "Món khác hẳn" });
    await mkLine("frozen", A, { channelSku: "MA-KHAC", externalId: `${t}1-1`, costPriceAtSale: 50_000 });
    await mkLine("p1Own", A, { channelSku: sku("LOWN"), externalId: `${t}7-1` });
    await mkLine("p1Kho", chB, { channelSku: sku("LKHO"), externalId: `${t}7-2` });
    await mkLine("p1Direct", A, { channelSku: "KHONG-CO-LA", productId: p1 });
    await mkLine("p2Direct", chB, { channelSku: "KHONG-CO-LA-2", productId: p2 });
    // Shop khác trùng cả id lá lẫn mã của shop đang thử.
    await mkLine("otherById", other.channelId, { channelSku: "MA-KHAC", externalId: `${t}1-1` });
    await mkLine("otherByCode", other.channelId, { channelSku: sku("OLD") });
  });

  afterEach(() => {
    if (savedMode === undefined) delete process.env.COST_BACKFILL_MODE;
    else process.env.COST_BACKFILL_MODE = savedMode;
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await fx?.cleanup();
    await other?.cleanup();
  });

  const cases: [string, (tx: Tx) => Promise<number>][] = [
    ["một mã sàn", (tx) => backfillOrderLinesByChannelProducts(tx, [leaf.RED])],
    [
      "sáu mã sàn ở hai gian",
      (tx) => backfillOrderLinesByChannelProducts(tx, ["RED", "BLUE", "OLD", "TK", "SOLO", "GIFT"].map((k) => leaf[k])),
    ],
    ["một sản phẩm kho", (tx) => backfillOrderLinesByProducts(tx, [p1], fx.userId)],
    ["hai sản phẩm kho", (tx) => backfillOrderLinesByProducts(tx, [p1, p2], fx.userId)],
  ];

  it.each(cases)("%s: theo khóa ra đúng tập (dòng, giá) của cách quét", async (_name, run) => {
    const scan = await shot("", run);
    const keyed = await shot("keyed", run);
    expect(scan.n).toBeGreaterThan(0);
    expect(keyed).toEqual(scan);
  });

  it("luật khớp giữ nguyên ở cách theo khóa: id trước mã sau, khóa dự phòng, dòng quà, dòng đã có giá, shop khác", async () => {
    const { n, costs } = await shot("keyed", cases[1][1]);
    expect(costs).toMatchObject({
      byId: 70_000,
      byIdBlue: 80_000,
      byCode: 60_000,
      bySkuId: 40_000,
      bySpe: 30_000,
      giftOk: 20_000,
      giftOther: 0, // dòng quà đã khác món với lá → không nhận giá
      frozen: 50_000, // đã có giá thật → không đụng
      otherById: 0,
      otherByCode: 0,
    });
    expect(n).toBe(6);
  });

  it("vá theo sản phẩm kho ở cách theo khóa: giá riêng của gian thắng, dòng mang productId nhận giá kho", async () => {
    const { costs } = await shot("keyed", cases[3][1]);
    expect(costs).toMatchObject({ p1Own: 0, p1Kho: 100_000, p1Direct: 100_000, p2Direct: 55_000, byId: 0 });
  });

  it("chạy bóng: ghi bằng cách quét, tính thử theo khóa, báo KHỚP", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scan = await shot("", cases[1][1]);
    const shadow = await shot("shadow", cases[1][1]);
    expect(shadow).toEqual(scan);
    expect(log.mock.calls.flat().join("\n")).toContain("[Vá giá vốn bóng] KHỚP theo mã sàn: quét 6 dòng, theo khóa 6 dòng");
    expect(error).not.toHaveBeenCalled();
  });

  it(`lượt lưu quá ${KEYED_MAX_LEAVES} mã sàn thì quét theo gian, không tính theo khóa`, async () => {
    const extra = Array.from({ length: KEYED_MAX_LEAVES }, (_, i) => ({
      channelId: fx.channelId,
      channelSku: `TEST-${fx.suffix}-NHIEU-${i}`,
      productName: "x",
      costPrice: 1_000,
    }));
    await prisma.channelProduct.createMany({ data: extra });
    const many = await prisma.channelProduct.findMany({
      where: { channelId: fx.channelId, channelSku: { startsWith: `TEST-${fx.suffix}-NHIEU-` } },
      select: { id: true },
    });
    const ids = [leaf.RED, ...many.map((m) => m.id)];
    expect(ids.length).toBe(KEYED_MAX_LEAVES + 1);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const run = (tx: Tx) => backfillOrderLinesByChannelProducts(tx, ids);
    const scan = await shot("", run);
    expect(await shot("shadow", run)).toEqual(scan); // không có log bóng = không tính theo khóa
    expect(log).not.toHaveBeenCalled();
    expect(await shot("keyed", run)).toEqual(scan);
    expect(scan.costs.byId).toBe(70_000);
  });

  it("câu tính thử lỗi không làm hỏng giao dịch đang mở, cũng không ném ra ngoài", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const inTx = await prisma.$transaction(async (tx) => {
      const out = await quietly(tx, () => tx.$queryRaw`SELECT 1 / 0`);
      const after = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
      return { out, ok: after[0].ok };
    });
    expect(inTx).toEqual({ out: null, ok: 1 });
    expect(await quietly(prisma as unknown as Tx, () => prisma.$queryRaw`SELECT 1 / 0`)).toBeNull();
    expect(await quietly(prisma as unknown as Tx, async () => 7)).toBe(7);
  });
});
