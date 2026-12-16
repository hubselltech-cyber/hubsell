// ============================================================
// MÃ YÊU CẦU HOÀN → MÃ ĐƠN (bảng order_return_codes, 16/12/2026, docs/TIM-MA-YEU-CAU-HOAN-KHAO-SAT.md)
// — chạy trên DB dev với một gian tự dựng; API sàn + token thay bằng bản giả.
//
// Kiểm: ba luồng đều lưu mã, kể cả những ca vòng xử lý từng đơn bỏ qua (đơn chưa có trên Hubsell, yêu
// cầu đã hủy, TikTok để đơn sang lượt sau, sàn quá tải giữa vòng); chạy lại không ghi thêm và không
// gửi câu ghi nào; ghi mã không đụng đơn; lỗi ghi mã không làm hỏng lượt đồng bộ; xóa gian dọn sạch mã.
// ============================================================

import "./load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName, ReturnStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import type { ShopeeReturnEntry } from "../shopee/client";
import type { TikTokReturnOrder } from "../tiktok/client";
import type { LazadaReverseOrder } from "../lazada/client";

const api = vi.hoisted(() => ({
  shopeeList: [] as unknown[],
  tiktokList: [] as unknown[],
  lazadaList: [] as unknown[],
  /** Lỗi get-records của TikTok sẽ ném ra (null = không gọi tới). */
  recordsError: null as Error | null,
}));
vi.mock("../shopee/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../shopee/client")>()),
  getReturnList: async () => ({ response: { return: api.shopeeList, more: false } }),
  getReturnDetail: async () => null,
  getOrderDetail: async () => [],
}));
vi.mock("../shopee/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../shopee/service")>()),
  getValidShopeeAccessToken: async () => ({ accessToken: "t", shopId: "1" }),
}));
vi.mock("../tiktok/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tiktok/client")>()),
  searchReturns: async () => ({ return_orders: api.tiktokList }),
  getReturnRecords: async () => {
    throw api.recordsError ?? new Error("không được gọi records ở ca này");
  },
}));
vi.mock("../tiktok/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tiktok/service")>()),
  getValidAccessToken: async () => ({ accessToken: "t", shopCipher: "c" }),
}));
vi.mock("../lazada/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lazada/client")>()),
  getReverseOrders: async () => ({ items: api.lazadaList }),
}));
vi.mock("../lazada/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lazada/service")>()),
  getValidLazadaAccessToken: async () => "t",
}));

import { syncShopeeReturns } from "../shopee/returns-sync";
import { syncTiktokReturns } from "../tiktok/returns-sync";
import { syncLazadaReturns } from "../lazada/returns-sync";
import { TiktokRateLimitError } from "../tiktok/rate-limit";
import { forgetWrittenReturnCodes, normalizeReturnCode, recordReturnCodes } from "../../services/order-return-codes";
import { startChannelDelete } from "../../services/channel-delete";

const nowSec = Math.floor(Date.now() / 1000);

it("chuẩn hóa mã: bỏ khoảng trắng, viết hoa, rỗng thì bỏ", () => {
  expect(normalizeReturnCode(" 2612140ttdkjx6k\r\n")).toBe("2612140TTDKJX6K");
  expect(normalizeReturnCode(4035318504086604)).toBe("4035318504086604");
  expect(normalizeReturnCode("  ")).toBeNull();
  expect(normalizeReturnCode(undefined)).toBeNull();
});

const tableReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('order_return_codes')::text AS r`;
    return r[0]?.r != null;
  } catch {
    return false;
  }
})();

describe.skipIf(!tableReady)("Lưu mã yêu cầu hoàn từ ba luồng đồng bộ", () => {
  let fx: StockFixture;
  let seq = 0;

  async function newChannel(channelName: ChannelName) {
    seq += 1;
    return prisma.channel.create({
      data: { userId: fx.userId, channelName, shopName: `TEST-${fx.suffix}-RC${seq}`, status: "DISCONNECTED" },
    });
  }
  async function newOrder(channelId: string, over: Record<string, unknown> = {}) {
    seq += 1;
    return prisma.order.create({
      data: {
        channelId,
        orderCode: `TEST-${fx.suffix}-RC${seq}`,
        customerName: "Khách test",
        itemCount: 1,
        totalAmount: 100_000,
        shippingStatus: "DELIVERED",
        ...over,
      },
    });
  }
  const saved = async (channelId: string) =>
    (
      await prisma.orderReturnCode.findMany({ where: { channelId }, orderBy: { code: "asc" } })
    ).map((r) => [r.code, r.orderCode]);

  beforeAll(async () => {
    fx = await createStockFixture("retcodes");
  });
  beforeEach(() => {
    forgetWrittenReturnCodes();
    api.shopeeList = [];
    api.tiktokList = [];
    api.lazadaList = [];
    api.recordsError = null;
  });
  afterAll(async () => {
    await fx?.cleanup();
  });

  it("Shopee: hủy rồi mở lại = hai mã cùng đơn; chỉ hoàn tiền và đơn chưa có trên Hubsell vẫn lưu", async () => {
    const ch = await newChannel(ChannelName.SHOPEE);
    const o = await newOrder(ch.id);
    const refundOnly = await newOrder(ch.id);
    const missing = `TEST-${fx.suffix}-CHUACO`;
    const entry = (return_sn: string, order_sn: string, over: Partial<ShopeeReturnEntry> = {}): ShopeeReturnEntry => ({
      return_sn,
      order_sn,
      status: "REQUESTED",
      return_solution: 0,
      create_time: nowSec - 3600,
      update_time: nowSec - 60,
      ...over,
    });
    api.shopeeList = [
      entry("A1-huy", o.orderCode, { status: "CANCELLED", update_time: nowSec - 1800 }),
      entry("A2-molai", o.orderCode),
      entry("B1-giuhang", refundOnly.orderCode, { return_solution: 1 }),
      entry("C1-donchuaco", missing, { status: "CLOSED" }),
      { ...entry("x", o.orderCode), return_sn: undefined },
    ];
    await syncShopeeReturns(ch);
    expect(await saved(ch.id)).toEqual([
      ["A1-HUY", o.orderCode],
      ["A2-MOLAI", o.orderCode],
      ["B1-GIUHANG", refundOnly.orderCode],
      ["C1-DONCHUACO", missing],
    ]);
    // Quyết định trên đơn vẫn như trước khi có bảng mã.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).returnStatus).toBe(ReturnStatus.AWAITING);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: refundOnly.id } })).returnStatus).toBe(ReturnStatus.NONE);

    // Tiến trình khác (chưa nhớ mã) chạy lại đúng dữ liệu đó → không thêm dòng, không lỗi trùng.
    forgetWrittenReturnCodes();
    await syncShopeeReturns(ch);
    expect(await prisma.orderReturnCode.count({ where: { channelId: ch.id } })).toBe(4);
  });

  it("TikTok: đơn bị để sang lượt sau và lượt bị ngắt vì sàn quá tải vẫn lưu đủ mã", async () => {
    const before = process.env.TIKTOK_RETURN_CLOSURE_CHECK;
    process.env.TIKTOK_RETURN_CLOSURE_CHECK = "on";
    try {
      const ch = await newChannel(ChannelName.TIKTOK);
      const a = await newOrder(ch.id);
      const b = await newOrder(ch.id);
      const ro = (return_id: string, order_id: string): TikTokReturnOrder => ({
        return_id,
        order_id,
        return_type: "RETURN_AND_REFUND",
        return_status: "RETURN_OR_REFUND_REQUEST_COMPLETE",
        create_time: nowSec - 86_400,
        update_time: nowSec - 60,
      });
      // Không đọc được nhật ký lúc yêu cầu vừa đóng → đơn để lượt sau, không ghi gì lên đơn.
      api.tiktokList = [ro("4035000000000000001", a.orderCode)];
      api.recordsError = new Error("giả lập: sàn lỗi");
      expect((await syncTiktokReturns(ch)).closurePending).toBe(1);
      expect(await saved(ch.id)).toEqual([["4035000000000000001", a.orderCode]]);

      // Sàn quá tải giữa vòng → cả lượt ném lỗi, mã của mọi đơn trong lượt đã lưu.
      api.tiktokList = [ro("4035000000000000002", a.orderCode), ro("4035000000000000003", b.orderCode)];
      api.recordsError = Object.assign(Object.create(TiktokRateLimitError.prototype), { message: "giả lập: quá tải" });
      await expect(syncTiktokReturns(ch)).rejects.toBeInstanceOf(TiktokRateLimitError);
      expect((await saved(ch.id)).map(([code]) => code)).toEqual([
        "4035000000000000001",
        "4035000000000000002",
        "4035000000000000003",
      ]);
    } finally {
      if (before === undefined) delete process.env.TIKTOK_RETURN_CLOSURE_CHECK;
      else process.env.TIKTOK_RETURN_CLOSURE_CHECK = before;
    }
  });

  it("Lazada: lưu yêu cầu trả hàng và chỉ hoàn tiền, KHÔNG lưu yêu cầu hủy đơn", async () => {
    const ch = await newChannel(ChannelName.LAZADA);
    const o = await newOrder(ch.id);
    const ro = (id: number, request_type: string): LazadaReverseOrder => ({
      reverse_order_id: id,
      trade_order_id: o.orderCode,
      request_type,
      reverse_order_lines: [],
    });
    api.lazadaList = [ro(101, "RETURN"), ro(102, "ONLY_REFUND"), ro(103, "CANCEL")];
    await syncLazadaReturns(ch);
    expect(await saved(ch.id)).toEqual([
      ["101", o.orderCode],
      ["102", o.orderCode],
    ]);
  });

  it("mã đã ghi thì tiến trình này không gửi câu ghi lần nữa; quá 24 giờ thì gửi lại", async () => {
    const ch = await newChannel(ChannelName.SHOPEE);
    expect(await recordReturnCodes(ch.id, [{ code: "N1", orderCode: "D1" }, { code: "N2", orderCode: "D1" }])).toBe(2);
    await prisma.orderReturnCode.deleteMany({ where: { channelId: ch.id } });
    // Bảng trống mà không ghi lại = không có câu nào được gửi.
    expect(await recordReturnCodes(ch.id, [{ code: "n1", orderCode: "D1" }])).toBe(0);
    expect(await saved(ch.id)).toEqual([]);
    // Cùng mã ở gian khác là mã khác.
    const other = await newChannel(ChannelName.SHOPEE);
    expect(await recordReturnCodes(other.id, [{ code: "N1", orderCode: "D9" }])).toBe(1);

    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
    try {
      expect(await recordReturnCodes(ch.id, [{ code: "N1", orderCode: "D1" }])).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it("nhiều hơn một lô vẫn đủ mã; hai luồng ghi cùng lúc không lỗi, không trùng", async () => {
    const ch = await newChannel(ChannelName.SHOPEE);
    const rows = Array.from({ length: 1203 }, (_, i) => ({ code: `M${i}`, orderCode: `D${i % 900}` }));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const [x, y] = await Promise.all([
        recordReturnCodes(ch.id, rows),
        recordReturnCodes(ch.id, [...rows].reverse()),
      ]);
      expect(x + y).toBe(1203);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
    expect(await prisma.orderReturnCode.count({ where: { channelId: ch.id } })).toBe(1203);
  });

  it("ghi mã lỗi (gian không còn) → không ném lỗi, và không nhớ nhầm là đã ghi", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const gone = `gian-khong-co-${fx.suffix}`;
      expect(await recordReturnCodes(gone, [{ code: "Z1", orderCode: "D1" }])).toBe(0);
      expect(await recordReturnCodes(gone, [{ code: "Z1", orderCode: "D1" }])).toBe(0);
      expect(errors).toHaveBeenCalledTimes(2); // lần hai vẫn thử ghi
    } finally {
      errors.mockRestore();
    }
  });

  it("chỉ ghi mã thì không đụng đơn (sổ cái không bị đánh dấu tính lại)", async () => {
    const ch = await newChannel(ChannelName.SHOPEE);
    const o = await newOrder(ch.id);
    const version = () =>
      prisma.$queryRaw<{ v: string }[]>`SELECT xmin::text || '/' || xmax::text AS v FROM "Order" WHERE id = ${o.id}`;
    const before = await version();
    expect(await recordReturnCodes(ch.id, [{ code: "K1", orderCode: o.orderCode }])).toBe(1);
    expect(await version()).toEqual(before);
  });

  it("xóa gian: mã đi từng lô rồi mới tới dòng gian; gian đang hoạt động thì giữ nguyên", async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ code: `X${i}`, orderCode: `D${i}` }));
    const gone = await newChannel(ChannelName.SHOPEE);
    await recordReturnCodes(gone.id, rows);
    expect((await startChannelDelete(gone.id, { batch: 3, pauseMs: 0 })).status).toBe("deleted");
    expect(await prisma.orderReturnCode.count({ where: { channelId: gone.id } })).toBe(0);

    const live = await newChannel(ChannelName.SHOPEE);
    await prisma.channel.update({ where: { id: live.id }, data: { status: "ACTIVE" } });
    await recordReturnCodes(live.id, rows);
    expect((await startChannelDelete(live.id, { batch: 3, pauseMs: 0 })).status).toBe("reconnected");
    expect(await prisma.orderReturnCode.count({ where: { channelId: live.id } })).toBe(7);
  });
});
