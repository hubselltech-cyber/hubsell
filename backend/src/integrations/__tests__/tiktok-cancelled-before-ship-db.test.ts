// ============================================================
// ĐƠN TIKTOK HỦY TRƯỚC KHI GỬI: số ước tính của sàn phải thành 0 (17/12/2026)
// Ba dạng thấy trên prod + các ca KHÔNG được đụng. Chạy trên DB dev với gian tự dựng;
// API giao dịch chưa quyết toán và chi tiết đơn của sàn thay bằng bản giả.
// ============================================================

import "./load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName, Prisma, type ReturnStatus, type ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import type { TikTokOrder, TikTokTxBreakdown } from "../tiktok/client";

const api = vi.hoisted(() => ({ lines: [] as unknown[] }));
vi.mock("../tiktok/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../tiktok/client")>();
  return { ...real, fetchUnsettledTransactions: async () => ({ transactions: api.lines }) };
});

import { syncTiktokUnsettledEstimates, upsertTiktokOrderTx } from "../tiktok/service";
import {
  cancelledBeforeShipSettlement,
  isCancelledBeforeShip,
  sweepCancelledBeforeShipEstimates,
} from "../tiktok/cancelled-before-ship";
import { computePnlRow, PNL_INCLUDE } from "../../lib/pnl-formula";

/** Dạng (a) — đúng số đơn khách hỏi: hoàn đủ, riêng cước 12.600. */
const shipOnly = (code: string): TikTokTxBreakdown =>
  ({
    type: "ORDER", order_id: code, est_settlement_amount: "-12600", est_revenue_amount: "0",
    est_shipping_cost_amount: "-12600", est_fee_tax_amount: "0", unsettled_reason: "WAITING_FOR_PACKAGE_DELIVERY",
    revenue_breakdown: {
      subtotal_before_discount_amount: "299999", seller_discount_amount: "-70000",
      refund_subtotal_before_discount_amount: "-299999", seller_discount_refund_amount: "70000",
    },
    shipping_cost_breakdown: { actual_shipping_fee_amount: "-12600" },
  }) as unknown as TikTokTxBreakdown;

/** Dạng (b) — chỉ có dòng hoàn, thiếu dòng bán: tiền về âm gần bằng giá hàng. */
const refundOnly = (code: string): TikTokTxBreakdown =>
  ({
    type: "REFUND", order_id: code, est_settlement_amount: "-159623", est_revenue_amount: "-238800",
    est_fee_tax_amount: "79177",
    revenue_breakdown: { refund_subtotal_before_discount_amount: "-398000", seller_discount_refund_amount: "159200" },
    fee_tax_breakdown: { fee: { platform_commission_amount: "79177" } },
  }) as unknown as TikTokTxBreakdown;

/** Dạng (c) — ước tính của đơn còn sống: có doanh thu, phí, cước. */
const alive = (code: string): TikTokTxBreakdown =>
  ({
    type: "ORDER", order_id: code, est_settlement_amount: "170000", est_revenue_amount: "229999",
    est_shipping_cost_amount: "-9999", est_fee_tax_amount: "-50000",
    revenue_breakdown: { subtotal_before_discount_amount: "299999", seller_discount_amount: "-70000" },
    shipping_cost_breakdown: { actual_shipping_fee_amount: "-9999" },
    fee_tax_breakdown: { fee: { platform_commission_amount: "-50000" } },
  }) as unknown as TikTokTxBreakdown;

describe("luật hủy trước khi gửi (thuần)", () => {
  const base = { shippingStatus: "CANCELLED", returnStatus: "NONE", trackingCode: null, isSettled: false } as const;
  it("chỉ nhận đơn hủy, không vận đơn, không trục hoàn, chưa có sao kê thật", () => {
    expect(isCancelledBeforeShip(base)).toBe(true);
    expect(isCancelledBeforeShip({ ...base, trackingCode: "" })).toBe(true);
    expect(isCancelledBeforeShip({ ...base, trackingCode: "GHN1" })).toBe(false);
    expect(isCancelledBeforeShip({ ...base, returnStatus: "AWAITING" })).toBe(false);
    expect(isCancelledBeforeShip({ ...base, shippingStatus: "PROCESSED" })).toBe(false);
    expect(isCancelledBeforeShip({ ...base, isSettled: true })).toBe(false);
  });

  it("mọi khoản về 0, giá hàng hoàn đủ; thiếu dòng bán thì lấy giá từ dòng hoàn", () => {
    for (const goods of [
      { grossSales: 398000, sellerDiscount: -159200, refundGross: -398000, sellerDiscountRefund: 159200 },
      { grossSales: 398000, sellerDiscount: -159200, refundGross: 0, sellerDiscountRefund: 0 },
      { grossSales: 0, sellerDiscount: 0, refundGross: -398000, sellerDiscountRefund: 159200 },
    ]) {
      const { detail, order } = cancelledBeforeShipSettlement(goods);
      const { grossSales, sellerDiscount, refundGross, sellerDiscountRefund, ...rest } = detail;
      expect([grossSales, sellerDiscount, refundGross, sellerDiscountRefund]).toEqual([398000, -159200, -398000, 159200]);
      expect(Object.entries(rest).filter(([, v]) => v !== null && Number(v) !== 0)).toEqual([]);
      const { refundedAmount, sellerVoucher, ...orderRest } = order;
      expect([refundedAmount, sellerVoucher]).toEqual([238800, 159200]);
      expect(Object.entries(orderRest).filter(([, v]) => Number(v) !== 0)).toEqual([]);
    }
  });
});

describe("đơn TikTok hủy trước khi gửi — ghi vào DB", () => {
  let fx: StockFixture;
  let seq = 0;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });

  async function mk(over: {
    shippingStatus?: ShippingStatus; returnStatus?: ReturnStatus; trackingCode?: string | null; isSettled?: boolean;
  } = {}) {
    seq += 1;
    const code = `TEST-${fx.suffix}-H${seq}`;
    const o = await prisma.order.create({
      data: {
        channelId: fx.channelId, orderCode: code, customerName: "Khách test", itemCount: 1, totalAmount: 229_999,
        shippingStatus: "CANCELLED", ...over,
        items: { create: { channelSku: `S-${seq}`, productName: "Set ren test", quantity: 1, price: 229_999 } },
      },
    });
    return { id: o.id, code };
  }
  const rowOf = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { tiktokSettlement: true } });
  const pnlOf = async (id: string) =>
    computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id }, include: PNL_INCLUDE }));
  const sync = async (...lines: TikTokTxBreakdown[]) => {
    api.lines = lines;
    return syncTiktokUnsettledEstimates(await channel());
  };
  const payload = (code: string, over: Partial<TikTokOrder>) =>
    ({
      id: code, status: "CANCELLED", create_time: Math.floor(Date.now() / 1000), update_time: Math.floor(Date.now() / 1000),
      payment: { total_amount: "229999", platform_discount: "0" }, line_items: [], ...over,
    }) as unknown as TikTokOrder;

  beforeAll(async () => {
    fx = await createStockFixture("tthuytruocgui");
    await prisma.channel.update({
      where: { id: fx.channelId },
      data: {
        channelName: ChannelName.TIKTOK, apiToken: "test-access-token", shopCipher: "test-cipher",
        accessTokenExpireAt: new Date(Date.now() + 3_600_000),
      },
    });
  });
  beforeEach(() => {
    api.lines = [];
  });
  afterAll(async () => {
    await fx?.cleanup();
  });

  it("đơn khách hỏi: sàn trả cước 12.600 sau khi hủy → không lệch cước, Lãi/Lỗ 0; lượt sau không ghi lại", async () => {
    const o = await mk();
    await sync(shipOnly(o.code));
    const row = await rowOf(o.id);
    expect(Number(row.shippingFeeDiff)).toBe(0);
    expect(Number(row.shippingFeeActual)).toBe(0);
    expect(Number(row.actualPayout)).toBe(0);
    expect(Number(row.expectedPayout)).toBe(0);
    expect(Number(row.refundedAmount)).toBe(229_999);
    expect(Number(row.tiktokSettlement!.shippingCost)).toBe(0);
    expect(row.tiktokSettlement!.estimated).toBe(true);
    const pnl = await pnlOf(o.id);
    expect(pnl.platformRevenue).toBe(0);
    expect(pnl.profitAfterTax).toBe(0);
    expect(await sync(shipOnly(o.code))).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 1 });
  });

  it("sàn chỉ trả dòng hoàn (thiếu dòng bán) → không còn lỗ ảo bằng giá hàng", async () => {
    const o = await mk();
    await sync(refundOnly(o.code));
    const row = await rowOf(o.id);
    expect(Number(row.actualPayout)).toBe(0);
    expect(Number(row.platformSubsidy)).toBe(0);
    expect(Number(row.tiktokSettlement!.settlementAmount)).toBe(0);
    expect((await pnlOf(o.id)).profitAfterTax).toBe(0);
  });

  it.each([
    ["đã có mã vận đơn", { trackingCode: "GHN-1" }],
    ["kiện đang quay về", { trackingCode: "GHN-2", returnStatus: "AWAITING" as const }],
    ["có trục hoàn dù thiếu mã", { returnStatus: "AWAITING" as const }],
    ["chưa hủy", { shippingStatus: "PROCESSED" as const }],
  ])("KHÔNG đụng: đơn %s vẫn giữ cước ước tính của sàn", async (_label, over) => {
    const o = await mk(over);
    await sync(shipOnly(o.code));
    const row = await rowOf(o.id);
    expect(Number(row.shippingFeeDiff)).toBe(12_600);
    expect(Number(row.actualPayout)).toBe(-12_600);
  });

  it("đơn đang có ước tính rồi sàn báo hủy → về 0 ngay trong giao dịch ghi đơn", async () => {
    const o = await mk({ shippingStatus: "PENDING" });
    await sync(alive(o.code));
    expect(Number((await rowOf(o.id)).shippingFeeDiff)).toBe(9_999);
    const ch = await channel();
    await prisma.$transaction((tx) => upsertTiktokOrderTx(tx, ch, payload(o.code, {}), 0));
    const row = await rowOf(o.id);
    expect(row.shippingStatus).toBe("CANCELLED");
    expect([row.shippingFeeDiff, row.fixedFee, row.actualPayout].map(Number)).toEqual([0, 0, 0]);
    expect(Number(row.tiktokSettlement!.feeCommission)).toBe(0);
    expect(Number(row.tiktokSettlement!.refundGross)).toBe(-299_999);
  });

  it("đơn ĐANG GIAO bị hủy (kiện quay đầu) → giữ nguyên cước ước tính", async () => {
    const o = await mk({ shippingStatus: "SHIPPING", trackingCode: "GHN-3" });
    await sync(alive(o.code));
    const ch = await channel();
    await prisma.$transaction((tx) => upsertTiktokOrderTx(tx, ch, payload(o.code, {}), 0));
    const row = await rowOf(o.id);
    expect(row.returnStatus).toBe("AWAITING");
    expect(Number(row.shippingFeeDiff)).toBe(9_999);
  });

  it("đơn hủy đúng lúc sàn vừa cấp mã vận đơn → không coi là chưa gửi", async () => {
    const o = await mk({ shippingStatus: "PENDING" });
    await sync(alive(o.code));
    const ch = await channel();
    await prisma.$transaction((tx) => upsertTiktokOrderTx(tx, ch, payload(o.code, { tracking_number: "GHN-4" }), 0));
    expect(Number((await rowOf(o.id)).shippingFeeDiff)).toBe(9_999);
  });

  it("chạy bù: đếm thử không ghi, --apply sửa đơn kẹt, không đụng sao kê thật và đơn có vận đơn, chạy lại = 0", async () => {
    const stuck = async (over: Parameters<typeof mk>[0], estimated: boolean) => {
      const o = await mk(over);
      await prisma.order.update({ where: { id: o.id }, data: { shippingFeeDiff: 5_100, actualPayout: -5_100 } });
      await prisma.tiktokOrderSettlement.create({
        data: {
          orderId: o.id, estimated, grossSales: 299_999, sellerDiscount: -70_000, refundGross: -299_999,
          sellerDiscountRefund: 70_000, shipActual: -5_100, shippingCost: -5_100, settlementAmount: -5_100,
          shipOtherDetail: { logistics_service_fee: { charged: -100, returned: 0 } } as Prisma.InputJsonValue,
        },
      });
      return o;
    };
    const bad = await stuck({}, true);
    const tracked = await stuck({ trackingCode: "GHN-5" }, true);
    const settled = await stuck({ isSettled: true }, false);

    const dry = await sweepCancelledBeforeShipEstimates(prisma, { apply: false, channelId: fx.channelId });
    expect(dry).toMatchObject({ found: 1, channels: 1, shippingDiff: 5_100, negativePayout: -5_100, fixed: 0 });
    expect(Number((await rowOf(bad.id)).shippingFeeDiff)).toBe(5_100);

    const run = await sweepCancelledBeforeShipEstimates(prisma, { apply: true, channelId: fx.channelId });
    expect(run.fixed).toBe(1);
    const fixed = await rowOf(bad.id);
    expect(Number(fixed.shippingFeeDiff)).toBe(0);
    expect(Number(fixed.actualPayout)).toBe(0);
    expect(fixed.tiktokSettlement!.shipOtherDetail).toBeNull();
    for (const keep of [tracked, settled]) expect(Number((await rowOf(keep.id)).shippingFeeDiff)).toBe(5_100);
    expect((await sweepCancelledBeforeShipEstimates(prisma, { apply: true, channelId: fx.channelId })).found).toBe(0);
  });
});
