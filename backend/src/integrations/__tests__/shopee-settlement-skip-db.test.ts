// ============================================================
// ĐỐI SOÁT SHOPEE: KHÔNG HỎI LẠI, KHÔNG GHI LẠI ĐƠN KHÔNG ĐỔI (24/12/2026)
//
// Đo prod 24/12: mỗi giờ mọi đơn giải ngân 7 ngày bị gọi get_escrow_detail + UPDATE dù số không
// đổi (34–37 nghìn đơn / giờ). Kiểm trên DB dev với một gian tự dựng, API sàn giả:
//   1. số không đổi → không UPDATE (dấu vết ghi đo bằng xmin của Postgres);
//   2. nhịp giờ (skipUnchanged) không gọi lại sàn cho đơn dấu không đổi;
//   3. mọi thứ phải hỏi lại NGAY: sàn đổi tiền / mốc giải ngân, đơn đổi trạng thái giao, luồng khác
//      ghi lên đơn, vừa ghi xong (hỏi xác nhận), sang ngày VN mới, worker khởi động lại, lần trước lỗi;
//      đơn có DẤU VẾT HOÀN thì không bao giờ bỏ qua (tiền hoàn vào escrow muộn → gỡ "sàn trả thiếu");
//   4. nút tay / nạp lịch sử (không skipUnchanged) và SYNC_WRITE_ALWAYS=1 vẫn hỏi đủ.
// ============================================================
import "./load-env";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName } from "@prisma/client";

const api = vi.hoisted(() => ({
  list: [] as { order_sn: string; payout_amount?: number; escrow_release_time?: number }[],
  income: new Map<string, Record<string, number>>(),
  broken: new Set<string>(),
  asked: [] as string[],
}));
vi.mock("../shopee/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../shopee/client")>();
  return {
    ...real,
    getEscrowList: async (p: { releaseTimeFrom: number; releaseTimeTo: number }) => ({
      response: {
        escrow_list: api.list.filter(
          (r) =>
            r.escrow_release_time == null ||
            (r.escrow_release_time >= p.releaseTimeFrom && r.escrow_release_time < p.releaseTimeTo)
        ),
        more: false,
      },
    }),
    getEscrowDetail: async (p: { orderSn: string }) => {
      api.asked.push(p.orderSn);
      if (api.broken.has(p.orderSn)) throw new Error("giả lập: sàn lỗi");
      return { response: { order_sn: p.orderSn, order_income: api.income.get(p.orderSn) } };
    },
  };
});

import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import { escrowCheckMark, hasReturnTrace, resetEscrowMarks, syncShopeeSettlements } from "../shopee/settlements";

const HOUR = 3_600;
const release = Math.floor(Date.now() / 1000) - 2 * 24 * HOUR;

describe("Shopee — đối soát giờ chỉ hỏi và ghi đơn có thay đổi", () => {
  let fx: StockFixture;
  let seq = 0;
  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });
  const hourly = async () => syncShopeeSettlements(await channel(), { daysBack: 7, skipUnchanged: true });
  const xminOf = async (id: string) =>
    (await prisma.$queryRaw<{ x: string }[]>`SELECT xmin::text AS x FROM "Order" WHERE "id" = ${id}`)[0].x;
  const rowOf = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });

  /** Đơn 200.000, phí 20.000 → về ví 180.000; đã có số ước tính của sàn từ trước. */
  async function createOrder(over: Record<string, number> = {}): Promise<{ id: string; code: string }> {
    seq += 1;
    const code = `TEST-${fx.suffix}-E${seq}`;
    const income = { order_selling_price: 200_000, order_discounted_price: 200_000, order_original_price: 220_000,
      order_seller_discount: 20_000, commission_fee: 12_000, service_fee: 8_000, escrow_amount: 180_000, ...over };
    const o = await prisma.order.create({
      data: {
        channelId: fx.channelId, orderCode: code, customerName: "Khách test", itemCount: 1, totalAmount: 200_000,
        shippingStatus: "DELIVERED", createdAt: new Date(Date.now() - 5 * 24 * HOUR * 1000),
        expectedPayout: 180_000, expectedIncome: income,
        items: { create: { channelSku: `SKU-E${seq}`, productName: "Đèn test", quantity: 1, price: 200_000 } },
      },
    });
    api.income.set(code, income);
    api.list.push({ order_sn: code, payout_amount: income.escrow_amount, escrow_release_time: release });
    return { id: o.id, code };
  }
  /** Đưa đơn tới trạng thái ổn định: lượt 1 ghi, lượt 2 hỏi xác nhận, từ lượt 3 bỏ qua. */
  async function settleDown() {
    await hourly();
    await hourly();
    api.asked = [];
  }

  beforeAll(async () => {
    fx = await createStockFixture("spsettleskip");
    await prisma.channel.update({
      where: { id: fx.channelId },
      data: { channelName: ChannelName.SHOPEE, apiToken: "test-token", refreshToken: "test-refresh",
        accessTokenExpireAt: new Date(Date.now() + 4 * HOUR * 1000) },
    });
  });
  beforeEach(async () => {
    await prisma.order.deleteMany({ where: { channelId: fx.channelId } });
    api.list = [];
    api.income.clear();
    api.broken.clear();
    api.asked = [];
    resetEscrowMarks();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.SYNC_WRITE_ALWAYS;
  });
  afterAll(async () => {
    await fx.cleanup();
  });

  it("lượt đầu ghi số thật; lượt hai hỏi lại nhưng KHÔNG ghi; từ lượt ba không hỏi, không ghi", async () => {
    const o = await createOrder();
    const r1 = await hourly();
    expect(r1).toMatchObject({ transactions: 1, ordersUpdated: 1, ordersUnchanged: 0, ordersSkipped: 0 });
    const row = await rowOf(o.id);
    expect(row.isSettled).toBe(true);
    expect(row.settledAt?.getTime()).toBe(release * 1000);
    expect(Number(row.actualPayout)).toBe(180_000);
    expect(Number(row.fixedFee)).toBe(12_000);

    const x = await xminOf(o.id);
    expect(await hourly()).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 1, ordersSkipped: 0 });
    expect(api.asked).toHaveLength(2);
    expect(await hourly()).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 0, ordersSkipped: 1 });
    expect(api.asked).toHaveLength(2);
    expect(await xminOf(o.id)).toBe(x);
  });

  it("sàn đổi SỐ TIỀN sau giải ngân → hỏi lại ngay lượt đó và ghi số mới", async () => {
    const o = await createOrder();
    await settleDown();
    api.income.set(o.code, { ...api.income.get(o.code)!, service_fee: 18_000, escrow_amount: 170_000 });
    api.list[0].payout_amount = 170_000;
    expect(await hourly()).toMatchObject({ ordersUpdated: 1, ordersSkipped: 0 });
    const row = await rowOf(o.id);
    expect(Number(row.actualPayout)).toBe(170_000);
    expect(Number(row.payoutShortfall)).toBe(10_000); // sàn thu dịch vụ vượt 10.000 so với lời hứa
    expect(row.payoutShortfallDetail).not.toBeNull();
    // Vừa ghi xong → lượt kế PHẢI hỏi lại để xác nhận (không bỏ qua); có chi tiết "sàn trả thiếu"
    // (JSON) mà số không đổi thì không ghi lại; xác nhận xong mới thôi hỏi.
    const x = await xminOf(o.id);
    expect(await hourly()).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 1, ordersSkipped: 0 });
    expect(await hourly()).toMatchObject({ ordersUnchanged: 0, ordersSkipped: 1 });
    expect(await xminOf(o.id)).toBe(x);
  });

  it("sàn trả lệch NHẤT THỜI một lượt → lượt kế hỏi lại và sửa về số đúng (dấu chỉ ghi khi số đã ổn định)", async () => {
    const o = await createOrder();
    await hourly(); // ghi lần đầu
    const good = api.income.get(o.code)!;
    api.income.set(o.code, { ...good, escrow_amount: 1 }); // lượt xác nhận gặp câu trả lời hỏng
    expect(await hourly()).toMatchObject({ ordersUpdated: 1 });
    api.income.set(o.code, good);
    expect(await hourly()).toMatchObject({ ordersUpdated: 1, ordersSkipped: 0 });
    expect(Number((await rowOf(o.id)).actualPayout)).toBe(180_000);
  });

  it("luồng khác ghi lên đơn (tiền về trong DB đổi) → hỏi lại ngay và trả về số của sàn", async () => {
    const o = await createOrder();
    await settleDown();
    await prisma.order.update({ where: { id: o.id }, data: { actualPayout: 123 } });
    expect(await hourly()).toMatchObject({ ordersUpdated: 1, ordersSkipped: 0 });
    expect(Number((await rowOf(o.id)).actualPayout)).toBe(180_000);
  });

  it("đơn có DẤU VẾT HOÀN không bao giờ bị bỏ qua; tiền hoàn vào escrow muộn → gỡ 'sàn trả thiếu' ngay lượt kế", async () => {
    // Quyết toán với phí dịch vụ thu vượt 10.000 so với lời hứa → có cảnh báo sàn trả thiếu.
    const o = await createOrder();
    api.income.set(o.code, { ...api.income.get(o.code)!, service_fee: 18_000, escrow_amount: 170_000 });
    api.list[0].payout_amount = 170_000;
    await settleDown();
    expect(Number((await rowOf(o.id)).payoutShortfall)).toBe(10_000);
    expect(await hourly()).toMatchObject({ ordersSkipped: 1 }); // chưa có dấu vết hoàn → bỏ qua được

    // Khách hoàn hàng: luồng quét đơn hoàn ghi trạng thái của sàn lên đơn.
    await prisma.order.update({ where: { id: o.id }, data: { platformReturnStatus: "ACCEPTED" } });
    api.asked = [];
    await hourly();
    await hourly();
    expect(api.asked).toEqual([o.code, o.code]); // hỏi MỖI lượt dù sàn chưa đổi gì

    // Nhiều giờ sau tiền hoàn mới vào escrow; danh sách giải ngân KHÔNG đổi số, trạng thái không đổi.
    api.income.set(o.code, { ...api.income.get(o.code)!, seller_return_refund: -200_000, escrow_amount: -30_000 });
    expect(await hourly()).toMatchObject({ ordersUpdated: 1 });
    const row = await rowOf(o.id);
    expect(Number(row.refundedAmount)).toBe(200_000);
    expect(Number(row.payoutShortfall)).toBe(0);
    expect(row.payoutShortfallDetail).toBeNull();
    // Đã có tiền hoàn → vẫn hỏi mỗi lượt.
    api.asked = [];
    await hourly();
    expect(api.asked).toEqual([o.code]);
  });

  it("hasReturnTrace: trạng thái hoàn nội bộ, trạng thái hoàn của sàn hoặc tiền hoàn khác 0 đều tính", () => {
    const clean = { returnStatus: "NONE", platformReturnStatus: null, refundedAmount: 0 };
    expect(hasReturnTrace(clean)).toBe(false);
    expect(hasReturnTrace({ ...clean, returnStatus: "AWAITING" })).toBe(true);
    expect(hasReturnTrace({ ...clean, platformReturnStatus: "CANCELLED" })).toBe(true);
    expect(hasReturnTrace({ ...clean, refundedAmount: 1 })).toBe(true);
  });

  it("đơn đổi trạng thái giao → hỏi lại ngay dù sàn chưa đổi tiền, rồi lại thôi", async () => {
    const o = await createOrder();
    await settleDown();
    await prisma.order.update({ where: { id: o.id }, data: { shippingStatus: "CANCELLED" } });
    await hourly();
    expect(api.asked).toEqual([o.code]);
    await hourly();
    expect(api.asked).toEqual([o.code]);
  });

  it("đơn chuyển sang chờ hàng hoàn về (trạng thái hoàn nội bộ) → hỏi mỗi lượt", async () => {
    const o = await createOrder();
    await settleDown();
    await prisma.order.update({ where: { id: o.id }, data: { returnStatus: "AWAITING" } });
    await hourly();
    await hourly();
    expect(api.asked).toEqual([o.code, o.code]);
  });

  it("đổi mốc giải ngân → hỏi lại và ghi mốc mới", async () => {
    const o = await createOrder();
    await settleDown();
    api.list[0].escrow_release_time = release + HOUR;
    expect(await hourly()).toMatchObject({ ordersUpdated: 1 });
    expect((await rowOf(o.id)).settledAt?.getTime()).toBe((release + HOUR) * 1000);
  });

  it("dấu đổi theo NGÀY VN (lưới đỡ một lần / ngày), không theo giờ", () => {
    const row = { shippingStatus: "DELIVERED", actualPayout: 180_000 };
    const rel = { releasedAt: new Date(release * 1000), payoutAmount: 180_000 };
    const a = escrowCheckMark(row, rel, new Date("2026-12-24T01:00:00Z")); // 08:00 VN 24/12
    expect(escrowCheckMark(row, rel, new Date("2026-12-24T16:59:00Z"))).toBe(a); // 23:59 VN 24/12
    expect(escrowCheckMark(row, rel, new Date("2026-12-24T17:01:00Z"))).not.toBe(a); // 00:01 VN 25/12
  });

  it("worker khởi động lại (quên dấu) → hỏi thừa một lượt, không ghi", async () => {
    await createOrder();
    await settleDown();
    resetEscrowMarks();
    expect(await hourly()).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 1 });
    expect(await hourly()).toMatchObject({ ordersSkipped: 1 });
  });

  it("sàn lỗi một đơn → đơn đó được hỏi lại lượt sau, đơn khác vẫn chạy", async () => {
    const bad = await createOrder();
    const good = await createOrder();
    api.broken.add(bad.code);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await hourly()).toMatchObject({ ordersUpdated: 1 });
    err.mockRestore();
    expect((await rowOf(good.id)).isSettled).toBe(true);
    expect((await rowOf(bad.id)).isSettled).toBe(false);
    api.broken.clear();
    expect(await hourly()).toMatchObject({ ordersUpdated: 1, ordersUnchanged: 1 });
    expect((await rowOf(bad.id)).isSettled).toBe(true);
  });

  it("sàn không trả mốc giải ngân → mốc quyết toán không trôi, không ghi lại", async () => {
    const o = await createOrder();
    delete api.list[0].escrow_release_time;
    await hourly();
    const at = (await rowOf(o.id)).settledAt?.getTime();
    const x = await xminOf(o.id);
    expect(await hourly()).toMatchObject({ ordersUpdated: 0, ordersUnchanged: 1 });
    expect((await rowOf(o.id)).settledAt?.getTime()).toBe(at);
    expect(await xminOf(o.id)).toBe(x);
  });

  it("đơn chưa có trong Hubsell vẫn đếm mỗi lượt; hơn một lô đọc (120 đơn) vẫn đủ từng đơn", async () => {
    for (let i = 0; i < 120; i++) await createOrder({ escrow_amount: 180_000 - i, service_fee: 8_000 + i });
    api.list.push({ order_sn: "KHONG-CO", payout_amount: 1, escrow_release_time: release });
    expect(await hourly()).toMatchObject({ transactions: 121, ordersUpdated: 120, ordersNotFound: 1 });
    const rows = await prisma.order.findMany({ where: { channelId: fx.channelId }, select: { orderCode: true, actualPayout: true } });
    for (const r of rows) expect(Number(r.actualPayout)).toBe(api.income.get(r.orderCode)!.escrow_amount);
    await hourly();
    api.asked = [];
    expect(await hourly()).toMatchObject({ ordersSkipped: 120, ordersNotFound: 1 });
    expect(api.asked).toHaveLength(0);
  }, 60_000);

  it("nút tay / nạp lịch sử (không skipUnchanged) luôn hỏi đủ; SYNC_WRITE_ALWAYS=1 hỏi và ghi như cũ", async () => {
    const o = await createOrder();
    await settleDown();
    expect(await syncShopeeSettlements(await channel(), { daysBack: 7 })).toMatchObject({ ordersUnchanged: 1, ordersSkipped: 0 });
    expect(api.asked).toHaveLength(1);
    const x = await xminOf(o.id);
    process.env.SYNC_WRITE_ALWAYS = "1";
    expect(await hourly()).toMatchObject({ ordersUpdated: 1, ordersSkipped: 0 });
    expect(await xminOf(o.id)).not.toBe(x);
  });
});
