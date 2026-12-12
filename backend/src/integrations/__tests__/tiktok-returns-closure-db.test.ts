// ============================================================
// YÊU CẦU TRẢ HÀNG TIKTOK ĐÓNG ≠ KIỆN ĐÃ VỀ (13/12/2026) — đường GHI trên DB dev với một gian
// tự dựng; returns/search + records + token thay bằng bản giả. Cùng khuôn
// tiktok-returns-for-orders-db.test.ts.
//
// Kiểm điều test thuần không thấy được: hỏi records ĐÚNG MỘT LẦN cho mỗi yêu cầu vừa đóng,
// lượt sau không hỏi lại và không lật quyết định; sàn lỗi thì đơn để nguyên cho lượt sau;
// trần hỏi mỗi lượt; công tắc env; lượt xét lại đơn cũ chỉ xem / có ghi.
// Nhật ký dùng đúng số payload thật đêm 12/12/2026 (docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 20–21).
// ============================================================

import "./load-env";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName, ReturnSolution, ReturnStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import type { TikTokReturnOrder, TikTokReturnRecord } from "../tiktok/client";

const api = vi.hoisted(() => ({
  recordCalls: [] as string[],
  respond: (_orderIds: string[]): unknown[] => [],
  records: (_returnId: string): unknown[] => [],
  failRecords: false,
}));
vi.mock("../tiktok/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../tiktok/client")>();
  return {
    ...real,
    searchReturns: async (p: { orderIds?: string[] }) => ({
      return_orders: api.respond(p.orderIds ?? []) as TikTokReturnOrder[],
    }),
    getReturnRecords: async (p: { returnId: string }) => {
      api.recordCalls.push(p.returnId);
      if (api.failRecords) throw new Error("giả lập: sàn lỗi");
      return api.records(p.returnId) as TikTokReturnRecord[];
    },
  };
});
vi.mock("../tiktok/service", async (importOriginal) => {
  const real = await importOriginal<typeof import("../tiktok/service")>();
  return { ...real, getValidAccessToken: async () => ({ accessToken: "t", shopCipher: "c" }) };
});

import {
  backfillTiktokReturnsByOrder,
  recheckTiktokClosedReturns,
  syncTiktokReturnsForOrders,
} from "../tiktok/returns-sync";

const vnSec = (s: string) => Date.parse(`${s}+07:00`) / 1000;
const rec = (at: string, event: string, role = "SYSTEM"): TikTokReturnRecord => ({ create_time: vnSec(at), event, role });
const REC_TIMEOUT = [
  rec("2026-11-26T13:32:03", "BUYER_SHIPPED", "BUYER"),
  rec("2026-12-10T13:32:04", "SELLER_REJECT_RECEIVE_TIMEOUT"),
  rec("2026-12-10T13:32:07", "REFUND_SUCCESS"),
];
const REC_DIRECT = [
  rec("2026-12-10T15:19:39", "SELLER_AGGREE_RETURN", "SELLER"),
  rec("2026-12-10T15:32:36", "DIRECT_REFUND", "SELLER"),
  rec("2026-12-10T15:32:39", "REFUND_SUCCESS"),
];
const REC_DELIVERED = [
  rec("2026-12-05T13:14:38", "BUYER_SHIPPED", "BUYER"),
  rec("2026-12-05T13:14:42", "REFUND_SUCCESS"),
  rec("2026-12-09T15:08:19", "SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT"),
];

describe("TikTok — yêu cầu trả hàng đóng: hỏi nhật ký một lần rồi mới ghi mốc kiện về", () => {
  let fx: StockFixture;
  let seq = 0;
  const envKeys = ["TIKTOK_RETURN_CLOSURE_CHECK", "TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP"] as const;
  const envBefore: Record<string, string | undefined> = {};

  const channel = () => prisma.channel.findUniqueOrThrow({ where: { id: fx.channelId } });
  const load = (id: string) =>
    prisma.order.findUniqueOrThrow({ where: { id }, include: { items: { select: { returnedQuantity: true } } } });

  async function createDeliveredOrder(): Promise<{ id: string; code: string }> {
    seq += 1;
    const code = `TEST-${fx.suffix}-C${seq}`;
    const o = await prisma.order.create({
      data: {
        channelId: fx.channelId,
        orderCode: code,
        customerName: "Khách test",
        itemCount: 1,
        totalAmount: 224_100,
        shippingStatus: "DELIVERED",
        items: {
          create: { channelSku: `SKU-C${seq}`, productName: "Giày test", quantity: 1, price: 224_100, costPriceAtSale: 140_000 },
        },
      },
    });
    return { id: o.id, code };
  }

  /** Yêu cầu trả hàng của một đơn; `sku` khớp dòng hàng để lượt ghi đếm số lượng trả. */
  const ret = (code: string, over: Partial<TikTokReturnOrder> = {}): TikTokReturnOrder => ({
    return_id: `RET-${code}`,
    order_id: code,
    return_type: "RETURN_AND_REFUND",
    return_status: "BUYER_SHIPPED_ITEM",
    create_time: vnSec("2026-11-25T11:36:33"),
    update_time: vnSec("2026-11-26T13:32:03"),
    refund_amount: { currency: "VND", refund_total: "224100" },
    return_line_items: [{ return_line_item_id: "L1", seller_sku: `SKU-C${code.split("-C").pop()}` }],
    return_tracking_number: "862768044278",
    ...over,
  });
  const closed = (code: string, over: Partial<TikTokReturnOrder> = {}) =>
    ret(code, { return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE", update_time: vnSec("2026-12-10T13:32:14"), ...over });

  beforeAll(async () => {
    fx = await createStockFixture("ttretclosure");
    await prisma.channel.update({ where: { id: fx.channelId }, data: { channelName: ChannelName.TIKTOK } });
    for (const k of envKeys) envBefore[k] = process.env[k];
  });

  beforeEach(() => {
    api.recordCalls = [];
    api.respond = () => [];
    api.records = () => [];
    api.failRecords = false;
    for (const k of envKeys) delete process.env[k];
    // Mặc định trên prod là CHẠY BÓNG; các ca dưới kiểm bản BẬT trừ ca ghi rõ.
    process.env.TIKTOK_RETURN_CLOSURE_CHECK = "on";
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (envBefore[k] === undefined) delete process.env[k];
      else process.env[k] = envBefore[k];
    }
  });

  afterAll(async () => {
    await fx?.cleanup();
  });

  it("khách tự gửi, sàn tự đóng khi hết hạn → KHÔNG ghi mốc kiện về, đơn vẫn Chờ hàng về; lượt sau không hỏi lại", async () => {
    const o = await createDeliveredOrder();
    api.respond = (ids) => ids.map((c) => ret(c));
    await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect((await load(o.id)).returnStatus).toBe(ReturnStatus.AWAITING);
    expect(api.recordCalls).toEqual([]); // yêu cầu chưa đóng → không hỏi

    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = () => REC_TIMEOUT;
    const r = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(r).toMatchObject({ closureChecked: 1, closureNoArrival: 1, closurePending: 0, delivered: 0 });
    let after = await load(o.id);
    expect(after.returnDeliveredAt).toBeNull();
    expect(after.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(after.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(after.platformReturnStatus).toBe("RETURN_OR_REFUND_REQUEST_COMPLETE");

    const again = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(again).toMatchObject({ closureChecked: 0, delivered: 0 });
    expect(api.recordCalls).toEqual([`RET-${o.code}`]); // vẫn chỉ một lần
    after = await load(o.id);
    expect(after.returnDeliveredAt).toBeNull();
  });

  it("người bán hoàn tiền thẳng (lần đầu thấy đã đóng) → khách giữ hàng: không Chờ hàng về, không mốc, số lượng trả 0; lượt sau không lật lại", async () => {
    const o = await createDeliveredOrder();
    api.respond = (ids) => ids.map((c) => closed(c, { return_tracking_number: undefined, update_time: vnSec("2026-12-10T15:32:39") }));
    api.records = () => REC_DIRECT;
    const r = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(r).toMatchObject({ closureChecked: 1, keptByBuyer: 1, flagged: 0, delivered: 0 });
    let after = await load(o.id);
    expect(after.returnStatus).toBe(ReturnStatus.NONE);
    expect(after.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(after.returnDeliveredAt).toBeNull();
    expect(Number(after.platformRefundAmount)).toBe(224_100);
    expect(after.items[0].returnedQuantity).toBe(0);

    const again = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(again).toMatchObject({ closureChecked: 0, flagged: 0 });
    expect(api.recordCalls).toHaveLength(1);
    after = await load(o.id);
    expect(after.returnStatus).toBe(ReturnStatus.NONE);
    expect(after.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
  });

  it("hoàn tiền một phần, khách giữ hàng → hạ cờ Chờ hàng về, không mốc, tiền hoàn = phần sàn trả", async () => {
    const o = await createDeliveredOrder();
    const partial = (c: string, over: Partial<TikTokReturnOrder> = {}) =>
      ret(c, {
        return_tracking_number: undefined,
        create_time: vnSec("2026-11-23T14:26:42"),
        update_time: vnSec("2026-11-23T14:28:53"),
        refund_amount: { currency: "VND", refund_total: "52620" },
        ...over,
      });
    // Khách vừa mở yêu cầu trả hàng → cắm Chờ hàng về như mọi yêu cầu trả hàng.
    api.respond = (ids) => ids.map((c) => partial(c, { return_status: "RETURN_OR_REFUND_REQUEST_PENDING" }));
    await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect((await load(o.id)).returnStatus).toBe(ReturnStatus.AWAITING);

    api.respond = (ids) =>
      ids.map((c) =>
        partial(c, {
          return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE",
          update_time: vnSec("2026-11-23T14:37:38"),
          seller_proposed_return_type: "PARTIAL_REFUND",
          partial_refund: { amount: "52620", currency: "VND" },
          buyer_rejected_partial_refund: false,
        })
      );
    api.records = () => [
      rec("2026-11-23T14:26:41", "ORDER_RETURN", "BUYER"),
      rec("2026-11-23T14:26:42", "SELLER_AGGREE_RETURN", "SELLER"),
      { create_time: vnSec("2026-11-23T14:28:53"), role: "SELLER" },
      { create_time: vnSec("2026-11-23T14:37:33"), role: "BUYER" },
      rec("2026-11-23T14:37:37", "REFUND_SUCCESS"),
    ];
    const r = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(r).toMatchObject({ closureChecked: 1, keptByBuyer: 1, unflagged: 1, delivered: 0 });
    const after = await load(o.id);
    expect(after.returnStatus).toBe(ReturnStatus.NONE);
    expect(after.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    expect(after.returnDeliveredAt).toBeNull();
    expect(Number(after.platformRefundAmount)).toBe(52_620);
    expect(after.items[0].returnedQuantity).toBe(0);
  });

  it("kiện về thật mà Hubsell thấy yêu cầu lần đầu khi đã đóng → mốc = giờ kiện về (hết hạn 48 giờ − 48 giờ), số lượng trả đúng", async () => {
    const o = await createDeliveredOrder();
    api.respond = (ids) => ids.map((c) => closed(c, { update_time: vnSec("2026-12-12T18:36:55") }));
    api.records = () => REC_DELIVERED;
    const r = await syncTiktokReturnsForOrders(await channel(), [o.code]);
    expect(r).toMatchObject({ closureChecked: 1, closureNoArrival: 0, delivered: 1, flagged: 1 });
    const after = await load(o.id);
    expect(after.returnDeliveredAt?.toISOString()).toBe(new Date("2026-12-07T15:08:19+07:00").toISOString());
    expect(after.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(after.items[0].returnedQuantity).toBe(1);
  });

  it("đọc nhật ký lỗi khi yêu cầu vừa đóng → đơn để nguyên cho lượt sau; yêu cầu đóng đã lâu → ghi như cũ", async () => {
    const fresh = await createDeliveredOrder();
    const nowSec = Math.floor(Date.now() / 1000);
    api.failRecords = true;
    api.respond = (ids) => ids.map((c) => closed(c, { update_time: nowSec - 600 }));
    const r1 = await syncTiktokReturnsForOrders(await channel(), [fresh.code]);
    expect(r1).toMatchObject({ closureChecked: 0, closurePending: 1, delivered: 0, flagged: 0 });
    let after = await load(fresh.id);
    expect(after.platformReturnStatus).toBeNull(); // chưa ghi gì → lượt sau còn thấy "vừa đóng"
    expect(after.returnStatus).toBe(ReturnStatus.NONE);

    api.failRecords = false;
    api.records = () => REC_TIMEOUT;
    const r2 = await syncTiktokReturnsForOrders(await channel(), [fresh.code]);
    expect(r2).toMatchObject({ closureChecked: 1, closureNoArrival: 1, flagged: 1 });
    after = await load(fresh.id);
    expect(after.returnDeliveredAt).toBeNull();
    expect(after.returnStatus).toBe(ReturnStatus.AWAITING);

    const old = await createDeliveredOrder();
    api.failRecords = true;
    api.respond = (ids) => ids.map((c) => closed(c)); // đóng 10/12, hơn 24 giờ trước
    const r3 = await syncTiktokReturnsForOrders(await channel(), [old.code]);
    expect(r3).toMatchObject({ closurePending: 0, delivered: 1 });
    expect((await load(old.id)).returnDeliveredAt?.getTime()).toBe(vnSec("2026-12-10T13:32:14") * 1000);
  });

  it("vượt trần hỏi mỗi lượt → đơn thừa để lượt sau, không ghi nửa chừng", async () => {
    const a = await createDeliveredOrder();
    const b = await createDeliveredOrder();
    process.env.TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP = "1";
    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = () => REC_TIMEOUT;
    const r = await syncTiktokReturnsForOrders(await channel(), [a.code, b.code]);
    expect(r).toMatchObject({ closureChecked: 1, closurePending: 1 });
    const rows = await Promise.all([load(a.id), load(b.id)]);
    expect(rows.filter((o) => o.platformReturnStatus === null)).toHaveLength(1);

    const r2 = await syncTiktokReturnsForOrders(await channel(), [a.code, b.code]);
    expect(r2).toMatchObject({ closureChecked: 1, closurePending: 0 });
    expect(api.recordCalls).toHaveLength(2);
  });

  it("quét bù theo mã đơn: hết trần → đơn thừa KHÔNG bị đóng mốc đã hỏi, lượt sau làm tiếp", async () => {
    // Đơn đủ điều kiện quét bù: có tiền hoàn từ bản kê, chưa từng đọc yêu cầu hoàn.
    const mk = async () => {
      const o = await createDeliveredOrder();
      await prisma.order.update({ where: { id: o.id }, data: { refundedAmount: 224_100 } });
      return o;
    };
    const a = await mk();
    const b = await mk();
    process.env.TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP = "1";
    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = () => REC_TIMEOUT;

    const r1 = await backfillTiktokReturnsByOrder(await channel());
    expect(r1.closureChecked).toBe(1);
    expect(r1.closurePending).toBeGreaterThanOrEqual(1);
    expect(r1.more).toBe(true);
    const after1 = await Promise.all([load(a.id), load(b.id)]);
    expect(after1.filter((o) => o.returnLookupAt === null)).toHaveLength(1);
    // Quét bù lịch sử + sàn tự đóng không căn cứ: không cắm Chờ hàng về, không ghi mốc.
    const doneOne = after1.find((o) => o.returnLookupAt !== null)!;
    expect(doneOne.returnStatus).toBe(ReturnStatus.NONE);
    expect(doneOne.returnDeliveredAt).toBeNull();
    expect(doneOne.returnSolution).toBe(ReturnSolution.RETURN_REFUND);

    const r2 = await backfillTiktokReturnsByOrder(await channel());
    expect(r2).toMatchObject({ closureChecked: 1, closurePending: 0 });
    const after2 = await Promise.all([load(a.id), load(b.id)]);
    expect(after2.every((o) => o.returnLookupAt !== null && o.returnDeliveredAt === null)).toBe(true);
    expect(api.recordCalls).toHaveLength(2);
  });

  it("công tắc tắt → không hỏi, ghi mốc như trước", async () => {
    const off = await createDeliveredOrder();
    process.env.TIKTOK_RETURN_CLOSURE_CHECK = "0";
    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = () => REC_TIMEOUT;
    await syncTiktokReturnsForOrders(await channel(), [off.code]);
    expect(api.recordCalls).toEqual([]);
    expect((await load(off.id)).returnDeliveredAt?.getTime()).toBe(vnSec("2026-12-10T13:32:14") * 1000);
  });

  it("CHẠY BÓNG (mặc định khi không đặt env): có hỏi nhưng dữ liệu ghi y như cũ — kể cả khi sàn lỗi, quá tải hay hết trần", async () => {
    delete process.env.TIKTOK_RETURN_CLOSURE_CHECK;
    const legacyMark = vnSec("2026-12-10T13:32:14") * 1000;
    api.respond = (ids) => ids.map((c) => closed(c));

    // Sàn tự đóng hết hạn: bản bật sẽ không ghi mốc — chạy bóng vẫn ghi mốc cũ.
    const timeout = await createDeliveredOrder();
    api.records = () => REC_TIMEOUT;
    const r = await syncTiktokReturnsForOrders(await channel(), [timeout.code]);
    expect(r).toMatchObject({ closureChecked: 1, closureNoArrival: 1, closurePending: 0, delivered: 1, flagged: 1 });
    expect(api.recordCalls).toEqual([`RET-${timeout.code}`]);
    expect((await load(timeout.id)).returnDeliveredAt?.getTime()).toBe(legacyMark);

    // Người bán hoàn tiền thẳng: bản bật sẽ hạ cờ — chạy bóng vẫn cắm Chờ hàng về + mốc cũ.
    const direct = await createDeliveredOrder();
    api.records = () => REC_DIRECT;
    await syncTiktokReturnsForOrders(await channel(), [direct.code]);
    const d = await load(direct.id);
    expect(d.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(d.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(d.returnDeliveredAt?.getTime()).toBe(legacyMark);

    // Đọc nhật ký lỗi lúc yêu cầu VỪA đóng: bản bật sẽ hoãn đơn — chạy bóng ghi ngay như cũ.
    const failing = await createDeliveredOrder();
    const nowSec = Math.floor(Date.now() / 1000);
    api.failRecords = true;
    api.respond = (ids) => ids.map((c) => closed(c, { update_time: nowSec - 600 }));
    const rf = await syncTiktokReturnsForOrders(await channel(), [failing.code]);
    expect(rf).toMatchObject({ closureChecked: 0, closurePending: 0, delivered: 1 });
    expect((await load(failing.id)).returnDeliveredAt?.getTime()).toBe((nowSec - 600) * 1000);
    api.failRecords = false;

    // Hết trần: bản bật sẽ để đơn thừa lượt sau — chạy bóng không hỏi nữa nhưng vẫn ghi đủ.
    const a = await createDeliveredOrder();
    const b = await createDeliveredOrder();
    process.env.TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP = "1";
    api.recordCalls = [];
    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = () => REC_TIMEOUT;
    const rc = await syncTiktokReturnsForOrders(await channel(), [a.code, b.code]);
    expect(rc).toMatchObject({ closureChecked: 1, closurePending: 0, delivered: 2 });
    expect(api.recordCalls).toHaveLength(1);
    for (const o of [a, b]) expect((await load(o.id)).returnDeliveredAt?.getTime()).toBe(legacyMark);
  });

  it("xét lại đơn cũ: mặc định chỉ xem (không ghi); --apply gỡ mốc ghi oan + hạ cờ khách giữ hàng; đơn từng có hạn 48 giờ không bị đụng", async () => {
    // Ba đơn đã ghi theo cách cũ: Chờ hàng về + mốc = giờ sàn đóng.
    const mk = async (extra: Record<string, unknown> = {}) => {
      const o = await createDeliveredOrder();
      await prisma.order.update({
        where: { id: o.id },
        data: {
          returnStatus: ReturnStatus.AWAITING,
          returnRequestedAt: new Date("2026-11-25T11:36:33+07:00"),
          returnSolution: ReturnSolution.RETURN_REFUND,
          platformRefundAmount: 224_100,
          platformReturnStatus: "RETURN_OR_REFUND_REQUEST_COMPLETE",
          returnTrackingCode: "862768044278",
          returnDeliveredAt: new Date("2026-12-10T13:32:14+07:00"),
          ...extra,
        },
      });
      return o;
    };
    const timeout = await mk();
    const direct = await mk();
    const hadWindow = await mk({ returnComplaintDueAt: new Date("2026-12-09T15:08:19+07:00") });
    const byReturn: Record<string, TikTokReturnRecord[]> = {
      [`RET-${timeout.code}`]: REC_TIMEOUT,
      [`RET-${direct.code}`]: REC_DIRECT,
      [`RET-${hadWindow.code}`]: REC_TIMEOUT,
    };
    api.respond = (ids) => ids.map((c) => closed(c));
    api.records = (id) => byReturn[id] ?? [];
    const codes = [timeout.code, direct.code, hadWindow.code];

    const dry = await recheckTiktokClosedReturns(await channel(), codes);
    expect(dry).toMatchObject({ closureChecked: 2, closureNoArrival: 1 });
    expect(dry.rows.find((r) => r.orderCode === timeout.code)?.plan.data.returnDeliveredAt).toBeNull();
    expect(dry.rows.find((r) => r.orderCode === hadWindow.code)?.closure).toBeNull();
    for (const o of [timeout, direct, hadWindow]) {
      expect((await load(o.id)).returnDeliveredAt).not.toBeNull(); // chỉ xem: chưa ghi gì
    }

    await recheckTiktokClosedReturns(await channel(), codes, { apply: true });
    const t = await load(timeout.id);
    expect(t.returnDeliveredAt).toBeNull();
    expect(t.returnStatus).toBe(ReturnStatus.AWAITING);
    const d = await load(direct.id);
    expect(d.returnDeliveredAt).toBeNull();
    expect(d.returnStatus).toBe(ReturnStatus.NONE);
    expect(d.returnSolution).toBe(ReturnSolution.REFUND_ONLY);
    const h = await load(hadWindow.id);
    expect(h.returnDeliveredAt?.toISOString()).toBe(new Date("2026-12-10T13:32:14+07:00").toISOString());
    expect(h.returnStatus).toBe(ReturnStatus.AWAITING);

    // Lượt quét thường sau khi xét lại: không hỏi thêm, không ghi lại mốc đã gỡ.
    api.recordCalls = [];
    await syncTiktokReturnsForOrders(await channel(), codes);
    expect(api.recordCalls).toEqual([]);
    expect((await load(timeout.id)).returnDeliveredAt).toBeNull();
    expect((await load(direct.id)).returnStatus).toBe(ReturnStatus.NONE);
  });
});
