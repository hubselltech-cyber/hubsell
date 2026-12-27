// ============================================================
// TIỀN ĐƠN COD ĐANG TRÊN ĐƯỜNG — tính bóng lúc đồng bộ (27/12/2026, lát 1)
//
// Đo prod 27/12: get_income_overview.pending_amount của Shopee chỉ gồm đơn sàn đã cầm tiền người mua;
// đơn COD còn trên đường không có trong đó (docs/CASH-FLOW-DESIGN.md). Kiểm trên DB dev với một gian tự
// dựng, API sàn giả:
//   1. ledgerCodInTransit chỉ đếm đơn COD + đang giao + sàn chưa thu tiền + chưa quyết toán + còn mới;
//   2. syncShopeePendingIncome lưu số sàn và phần COD cạnh nhau trong MỘT lần ghi gian;
//   3. SHOPEE_COD_TRANSIT=0 → không tính, hai cột giữ số cũ, số sàn vẫn ghi.
// ============================================================
import "./load-env";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName, type ShippingStatus } from "@prisma/client";

const api = vi.hoisted(() => ({ pending: 1_000_000 as number | undefined }));
vi.mock("../shopee/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../shopee/client")>();
  return {
    ...real,
    getIncomeOverview: async () => ({ response: { total_income: { pending_amount: api.pending, released_amount: 0 } } }),
  };
});

import { prisma } from "../../lib/prisma";
import { COD_IN_TRANSIT_MAX_AGE_DAYS } from "../../lib/cod-payment";
import { ensureLedgerFresh, ledgerCodInTransit } from "../../services/order-ledger";
import { syncShopeePendingIncome } from "../shopee/wallet";
import { createStockFixture, type StockFixture } from "./fixtures";

const DAY = 86_400_000;

describe("Shopee — tiền đơn COD đang trên đường (tính bóng)", () => {
  let fx: StockFixture;
  let seq = 0;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });

  interface OrderOver {
    isCod?: boolean | null;
    paidAt?: Date | null;
    shippingStatus?: ShippingStatus;
    isSettled?: boolean;
    expectedPayout?: number | null;
    ageDays?: number;
  }
  async function createOrder(over: OrderOver = {}): Promise<string> {
    seq += 1;
    const o = await prisma.order.create({
      data: {
        channelId: fx.channelId,
        orderCode: `TEST-${fx.suffix}-C${seq}`,
        customerName: "Khách test",
        itemCount: 1,
        totalAmount: 200_000,
        shippingStatus: over.shippingStatus ?? "SHIPPING",
        isSettled: over.isSettled ?? false,
        isCod: over.isCod === undefined ? true : over.isCod,
        paidAt: over.paidAt ?? null,
        expectedPayout: over.expectedPayout === undefined ? 180_000 : over.expectedPayout,
        createdAt: new Date(Date.now() - (over.ageDays ?? 2) * DAY),
        items: { create: { channelSku: `SKU-C${seq}`, productName: "Đèn test", quantity: 1, price: 200_000 } },
      },
    });
    return o.id;
  }
  const refreshLedger = () => ensureLedgerFresh({ userId: fx.userId });

  beforeAll(async () => {
    fx = await createStockFixture("codtransit");
    await prisma.channel.update({
      where: { id: fx.channelId },
      data: {
        channelName: ChannelName.SHOPEE,
        apiToken: "test-token",
        refreshToken: "test-refresh",
        accessTokenExpireAt: new Date(Date.now() + 4 * 3_600_000),
      },
    });
  });
  beforeEach(async () => {
    await prisma.order.deleteMany({ where: { channelId: fx.channelId } });
    await prisma.channel.update({
      where: { id: fx.channelId },
      data: { pendingIncome: null, pendingIncomeSyncedAt: null, codInTransit: null, codInTransitCount: null },
    });
    api.pending = 1_000_000;
  });
  afterEach(() => {
    delete process.env.SHOPEE_COD_TRANSIT;
  });
  afterAll(async () => {
    await fx.cleanup();
  });

  it("chỉ đếm đơn COD đang giao mà sàn chưa thu tiền", { timeout: 60_000 }, async () => {
    await createOrder(); // COD, đang giao, chưa thu → TÍNH (180.000)
    await createOrder({ expectedPayout: null }); // như trên nhưng sàn chưa có ước tính → đếm đơn, cộng 0
    await createOrder({ paidAt: new Date() }); // COD đã giao, sàn đã thu → không
    await createOrder({ isCod: false, paidAt: new Date() }); // trả trước → không (đã nằm trong số sàn)
    await createOrder({ isCod: null }); // đơn cũ chưa có dấu → không
    await createOrder({ shippingStatus: "PROCESSED" }); // COD chưa gửi → không
    await createOrder({ shippingStatus: "DELIVERED" }); // đã giao → không
    await createOrder({ shippingStatus: "CANCELLED" }); // hủy → không
    await createOrder({ isSettled: true }); // đã quyết toán → không
    await createOrder({ ageDays: COD_IN_TRANSIT_MAX_AGE_DAYS + 5 }); // kẹt trạng thái quá lâu → không
    await refreshLedger();

    expect(await ledgerCodInTransit(fx.userId, fx.channelId)).toEqual({ count: 2, amount: 180_000 });
  });

  it("gian không có đơn COD đang giao → 0 đơn, 0 đồng (không phải null)", { timeout: 60_000 }, async () => {
    await createOrder({ isCod: false, paidAt: new Date() });
    await refreshLedger();
    expect(await ledgerCodInTransit(fx.userId, fx.channelId)).toEqual({ count: 0, amount: 0 });
  });

  it("đồng bộ: lưu số sàn và phần COD cạnh nhau", { timeout: 60_000 }, async () => {
    await createOrder();
    await createOrder({ expectedPayout: 95_500 });
    await refreshLedger();

    expect(await syncShopeePendingIncome(await channel())).toBe(1_000_000);
    const ch = await channel();
    expect(Number(ch.pendingIncome)).toBe(1_000_000);
    expect(ch.pendingIncomeSyncedAt).not.toBeNull();
    expect(Number(ch.codInTransit)).toBe(275_500);
    expect(ch.codInTransitCount).toBe(2);
  });

  it("sàn không trả số → không ghi gì, kể cả phần COD", { timeout: 60_000 }, async () => {
    await createOrder();
    await refreshLedger();
    api.pending = undefined;

    expect(await syncShopeePendingIncome(await channel())).toBeNull();
    const ch = await channel();
    expect(ch.pendingIncome).toBeNull();
    expect(ch.codInTransit).toBeNull();
  });

  it("SHOPEE_COD_TRANSIT=0 → vẫn ghi số sàn, hai cột COD giữ số cũ", { timeout: 60_000 }, async () => {
    await createOrder();
    await refreshLedger();
    await prisma.channel.update({ where: { id: fx.channelId }, data: { codInTransit: 42_000, codInTransitCount: 1 } });
    process.env.SHOPEE_COD_TRANSIT = "0";

    expect(await syncShopeePendingIncome(await channel())).toBe(1_000_000);
    const ch = await channel();
    expect(Number(ch.pendingIncome)).toBe(1_000_000);
    expect(Number(ch.codInTransit)).toBe(42_000);
    expect(ch.codInTransitCount).toBe(1);
  });
});
