// ============================================================
// ĐỐI SOÁT TIKTOK: ĐỌC ĐƠN THEO LÔ (24/12/2026)
//
// Trước đó mỗi đơn trên bản kê là một câu đọc riêng (đơn + bản kê), ~35 nghìn đơn / giờ trên prod.
// Kiểm trên DB dev, API sàn giả, số đơn VƯỢT một lô (100): mỗi đơn nhận đúng số của chính nó, đơn
// lạ được đếm, lượt sau không ghi lại; cả hai luồng: bản kê thật và số ước tính chưa quyết toán.
// ============================================================
import "./load-env";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChannelName } from "@prisma/client";
import type { TikTokTxBreakdown } from "../tiktok/client";

const api = vi.hoisted(() => ({ settled: [] as unknown[], unsettled: [] as unknown[] }));
vi.mock("../tiktok/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../tiktok/client")>();
  const at = Math.floor(Date.now() / 1000) - 86_400;
  return {
    ...real,
    fetchSettlements: async (p: { statementTimeGe?: number; statementTimeLt?: number }) => ({
      statements: at >= (p.statementTimeGe ?? 0) && at < (p.statementTimeLt ?? Infinity) ? [{ id: "BK-LO", statement_time: at }] : [],
    }),
    fetchStatementTransactionsV2: async () => ({ transactions: api.settled as TikTokTxBreakdown[] }),
    fetchUnsettledTransactions: async () => ({ transactions: api.unsettled as TikTokTxBreakdown[] }),
  };
});

import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import { syncTiktokSettlements, syncTiktokUnsettledEstimates } from "../tiktok/service";

const N = 130;

describe("TikTok — đọc đơn theo lô, mỗi đơn đúng số của mình", () => {
  let fx: StockFixture;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });
  const code = (kind: string, i: number) => `TEST-${fx.suffix}-${kind}${i}`;
  const line = (kind: string, i: number): TikTokTxBreakdown => ({
    type: "ORDER",
    order_id: code(kind, i),
    settlement_amount: String(90_000 - i),
    revenue_amount: "100000",
    fee_tax_amount: String(-10_000 - i),
    revenue_breakdown: { subtotal_before_discount_amount: "100000" },
    fee_tax_breakdown: { fee: { platform_commission_amount: String(-10_000 - i) } },
  });
  const xmins = async () =>
    prisma.$queryRaw<{ x: string }[]>`SELECT o.xmin::text || '/' || s.xmin::text AS x FROM "Order" o
      JOIN tiktok_order_settlements s ON s."orderId" = o."id" WHERE o."channelId" = ${fx.channelId} ORDER BY o."id"`;

  async function createOrders(kind: string) {
    await prisma.order.createMany({
      data: Array.from({ length: N }, (_, i) => ({
        channelId: fx.channelId, orderCode: code(kind, i), customerName: "Khách test", itemCount: 1, totalAmount: 100_000,
        shippingStatus: "DELIVERED" as const, trackingCode: `VD${kind}${i}`,
      })),
    });
  }

  beforeAll(async () => {
    fx = await createStockFixture("ttbatchread");
    await prisma.channel.update({
      where: { id: fx.channelId },
      data: { channelName: ChannelName.TIKTOK, apiToken: "t", shopCipher: "c", accessTokenExpireAt: new Date(Date.now() + 3_600_000) },
    });
  });
  afterAll(async () => {
    await fx.cleanup();
  });

  it("bản kê THẬT: 130 đơn + 1 đơn lạ → đúng số từng đơn; lượt sau không ghi đơn nào", async () => {
    await createOrders("S");
    api.settled = [...Array.from({ length: N }, (_, i) => line("S", i)), line("LA", 0)];
    expect(await syncTiktokSettlements(await channel(), { daysBack: 7 })).toMatchObject({ ordersUpdated: N, ordersNotFound: 1 });
    const rows = await prisma.order.findMany({
      where: { channelId: fx.channelId }, include: { tiktokSettlement: true },
    });
    for (const r of rows) {
      const i = Number(r.orderCode.split("-S").at(-1));
      expect(r.isSettled).toBe(true);
      expect(Number(r.actualPayout)).toBe(90_000 - i);
      expect(Number(r.fixedFee)).toBe(10_000 + i);
      expect(r.tiktokSettlement?.statementIds).toEqual(["BK-LO"]);
    }
    const before = await xmins();
    expect(before).toHaveLength(N);
    expect(await syncTiktokSettlements(await channel(), { daysBack: 7 })).toMatchObject({ ordersUpdated: 0, ordersUnchanged: N, ordersNotFound: 1 });
    expect(await xmins()).toEqual(before);
  }, 60_000);

  it("số ƯỚC TÍNH: 130 đơn chưa quyết toán đúng số từng đơn; đơn đã quyết toán không bị đè; lượt sau không ghi", async () => {
    await createOrders("U");
    api.unsettled = [...Array.from({ length: N }, (_, i) => line("U", i)), { ...line("S", 5), settlement_amount: "1" }, line("LA", 1)];
    expect(await syncTiktokUnsettledEstimates(await channel())).toMatchObject({ ordersUpdated: N, skippedSettled: 1, ordersNotFound: 1 });
    const rows = await prisma.order.findMany({
      where: { channelId: fx.channelId, orderCode: { contains: "-U" } }, include: { tiktokSettlement: true },
    });
    expect(rows).toHaveLength(N);
    for (const r of rows) {
      const i = Number(r.orderCode.split("-U").at(-1));
      expect(r.isSettled).toBe(false);
      expect(Number(r.expectedPayout)).toBe(90_000 - i);
      expect(r.tiktokSettlement?.estimated).toBe(true);
    }
    const settled5 = await prisma.order.findFirstOrThrow({ where: { channelId: fx.channelId, orderCode: code("S", 5) } });
    expect(Number(settled5.actualPayout)).toBe(90_000 - 5);
    const before = await xmins();
    expect(await syncTiktokUnsettledEstimates(await channel())).toMatchObject({ ordersUpdated: 0, ordersUnchanged: N });
    expect(await xmins()).toEqual(before);
  }, 60_000);

  it("số ƯỚC TÍNH: bản kê thật chen vào SAU lúc đọc lô, TRƯỚC lúc ghi → không bị số ước tính ghi đè", async () => {
    // Sàn đổi số ước tính của mọi đơn U → lượt này phải ghi cả 130 đơn. Ngay trước khi đơn U7 được đọc
    // lại để ghi, một luồng khác (nút tay trên web) ghi bản kê thật cho nó.
    api.unsettled = Array.from({ length: N }, (_, i) => ({ ...line("U", i), settlement_amount: String(80_000 - i) }));
    const target = await prisma.order.findFirstOrThrow({ where: { channelId: fx.channelId, orderCode: code("U", 7) } });
    const real = prisma.order.findUnique.bind(prisma.order);
    const spy = vi.spyOn(prisma.order, "findUnique").mockImplementation(((args: { where: { id?: string } }) => {
      if (args.where.id !== target.id) return real(args as never);
      return prisma.order
        .update({ where: { id: target.id }, data: { isSettled: true, settledAt: new Date(), actualPayout: 77_777 } })
        .then(() => real(args as never));
    }) as never);
    try {
      expect(await syncTiktokUnsettledEstimates(await channel())).toMatchObject({ ordersUpdated: N - 1, skippedSettled: 1 });
    } finally {
      spy.mockRestore();
    }
    const after = await prisma.order.findUniqueOrThrow({ where: { id: target.id }, include: { tiktokSettlement: true } });
    expect(Number(after.actualPayout)).toBe(77_777); // số thật giữ nguyên
    expect(Number(after.expectedPayout)).toBe(90_000 - 7); // số ước tính cũ, không bị lượt này đụng
    const other = await prisma.order.findFirstOrThrow({ where: { channelId: fx.channelId, orderCode: code("U", 8) } });
    expect(Number(other.expectedPayout)).toBe(80_000 - 8);
  }, 60_000);
});
