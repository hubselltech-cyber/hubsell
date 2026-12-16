// ============================================================
// TÌM ĐƠN BẰNG MÃ YÊU CẦU TRẢ HÀNG / HOÀN TIỀN (lát 2, 16/12/2026,
// docs/TIM-MA-YEU-CAU-HOAN-KHAO-SAT.md) — gọi thẳng các đường API thật trên DB dev với shop tự dựng.
//
// Kiểm: sáu đường cùng ra MỘT đơn (bảng hiện 1 mà nút làm hàng loạt ra số khác là lỗi nặng); trượt mã thì
// tìm như cũ; shop khác và gian nhân viên không được phân thì không ra; hai đường lọc (Prisma / SQL) khớp.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, ReturnStatus, ShippingStatus } from "@prisma/client";
import { createStockFixture, type StockFixture } from "../../integrations/__tests__/fixtures";
import { prisma } from "../../lib/prisma";
import type { AuthRequest } from "../../middleware/auth";
import ordersRouter from "../../routes/orders";
import warehouseRouter from "../../routes/warehouse";
import { orderListWhere, parseOrderListFilters, resolveReturnCodeSearch, restOrderIdsPage } from "../order-list";
import { recordReturnCodes, returnCodeNeedle } from "../order-return-codes";

it("chỉ tra khi chuỗi có thể là mã: chữ và số, từ 10 ký tự", () => {
  expect(returnCodeNeedle(" 2612140ttdkjx6k ")).toBe("2612140TTDKJX6K");
  expect(returnCodeNeedle("4035318504086604123")).toBe("4035318504086604123");
  for (const s of ["", "A", "123456789", "Nguyễn Văn An", "TEST-ABC-12345", "100%_________"]) {
    expect(returnCodeNeedle(s), s).toBeNull();
  }
});

const tableReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('order_return_codes')::text AS r`;
    return r[0]?.r != null;
  } catch {
    return false;
  }
})();

describe.skipIf(!tableReady)("Tìm đơn bằng mã yêu cầu hoàn", () => {
  let mine: StockFixture;
  let other: StockFixture;
  let server: Server;
  let base = "";
  /** Nhân viên chỉ được phân các gian này; null = chủ shop. */
  let allowed: string[] | null = null;
  let channel2 = "";
  const stamp = String(Date.now());
  const A = `A${stamp}XY`; // đơn đã xử lý, có yêu cầu trả hàng
  const B1 = `B1${stamp}`; // đơn gian 2: yêu cầu đã hủy rồi mở lại
  const B2 = `B2${stamp}`;
  const P = `P${stamp}Z`; // đơn chờ xử lý
  const MISSING = `M${stamp}Q`; // yêu cầu của đơn chưa có trên Hubsell
  const CLASH = `900${stamp}`; // vừa là mã hoàn của đơn này, vừa là mã đơn của đơn khác
  const id: Record<string, string> = {};

  const get = async (path: string) => {
    const r = await fetch(`${base}${path}`);
    return { status: r.status, body: (await r.json()) as any };
  };
  const listIds = async (query: string) => {
    const r = await get(`/orders?${query}`);
    expect(r.status).toBe(200);
    return { ids: r.body.items.map((o: { id: string }) => o.id).sort(), total: r.body.total, counts: r.body.counts };
  };

  beforeAll(async () => {
    mine = await createStockFixture("rcsearch");
    other = await createStockFixture("rcsearchx");
    channel2 = (
      await prisma.channel.create({
        data: { userId: mine.userId, channelName: ChannelName.TIKTOK, shopName: `TEST-${mine.suffix}-2`, status: "DISCONNECTED" },
      })
    ).id;
    const order = async (key: string, channelId: string, over: Record<string, unknown> = {}) => {
      const o = await prisma.order.create({
        data: {
          channelId,
          orderCode: `TEST-${mine.suffix}-${key}`,
          customerName: `Khách ${key}`,
          itemCount: 1,
          totalAmount: 100_000,
          shippingStatus: ShippingStatus.PROCESSED,
          paymentStatus: "PAID",
          items: { create: { channelSku: `SKU-${key}`, productName: `Hàng ${key}`, quantity: 2, price: 50_000 } },
          ...over,
        },
      });
      id[key] = o.id;
      return o.orderCode;
    };
    const a = await order("a", mine.channelId, {
      returnStatus: ReturnStatus.AWAITING,
      returnRequestedAt: new Date(),
      returnTrackingCode: `HOAN${stamp}`,
    });
    const b = await order("b", channel2, { returnStatus: ReturnStatus.RECEIVED, returnRequestedAt: new Date() });
    const p = await order("p", mine.channelId, { shippingStatus: ShippingStatus.PENDING });
    const c = await order("c", mine.channelId);
    await order("trung", mine.channelId, { orderCode: CLASH });
    await order("thuong", mine.channelId, { trackingCode: `VD${stamp}` });
    const x = await order("x", other.channelId);
    await recordReturnCodes(mine.channelId, [
      { code: A, orderCode: a },
      { code: P, orderCode: p },
      { code: CLASH, orderCode: c },
      { code: MISSING, orderCode: "DON-CHUA-CO" },
    ]);
    await recordReturnCodes(channel2, [
      { code: B1, orderCode: b },
      { code: B2, orderCode: b },
    ]);
    // Shop khác có đúng mã A của mình → không bao giờ được lẫn sang nhau.
    await recordReturnCodes(other.channelId, [{ code: A, orderCode: x }]);

    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req as AuthRequest, { userId: mine.userId, ownerId: mine.userId, role: "ADMIN", allowedChannelIds: allowed });
      next();
    });
    app.use("/orders", ordersRouter);
    app.use("/warehouse", warehouseRouter);
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: err.message });
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await other?.cleanup();
    await mine?.cleanup();
  });

  it("sáu đường cùng ra đúng một đơn", async () => {
    const list = await listIds(`search=${A}`);
    expect(list.ids).toEqual([id.a]);
    expect(list.total).toBe(1);
    // Số trên tab cũng đếm theo kết quả tìm.
    expect(list.counts).toMatchObject({ ALL: 1, PROCESSED: 1, PROCESSED_NOT_PRINTED: 1 });

    const pick = await get(`/orders/pick-summary?shippingStatus=PROCESSED&search=${A}`);
    expect(pick.status).toBe(200);
    expect(JSON.stringify(pick.body)).toContain("Hàng a");
    expect(JSON.stringify(pick.body)).not.toContain("Hàng thuong");

    const queue = await get(`/orders/process-queue?stage=PRINT&search=${A}`);
    expect(queue.body.total).toBe(1);

    // /stats chỉ đếm đơn Chờ xử lý → dùng đơn "p".
    const stats = await get(`/orders/stats?search=${P}`);
    expect(stats.body.totals).toMatchObject({ orders: 1, qty: 2 });

    const returns = await get(`/warehouse/returns?search=${A}`);
    expect(returns.body.items.map((o: { id: string }) => o.id)).toEqual([id.a]);

    const lookup = await get(`/orders/lookup?fast=1&code=${A}`);
    expect(lookup.body.order.id).toBe(id.a);
  });

  it("gõ chữ thường, dính khoảng trắng, hoặc mã của yêu cầu đã hủy vẫn ra", async () => {
    expect((await listIds(`search=${encodeURIComponent(` ${A.toLowerCase()}  `)}`)).ids).toEqual([id.a]);
    expect((await listIds(`search=${B1}`)).ids).toEqual([id.b]);
    expect((await listIds(`search=${B2}`)).ids).toEqual([id.b]);
  });

  it("đứng ở tab khác hoặc lọc sàn khác thì không hiện, số trên tab vẫn chỉ đúng chỗ", async () => {
    const r = await listIds(`search=${A}&shippingStatus=DELIVERED`);
    expect(r.ids).toEqual([]);
    expect(r.counts).toMatchObject({ ALL: 1, PROCESSED: 1 });
    expect((await listIds(`search=${A}&channelName=TIKTOK`)).ids).toEqual([]);
  });

  it("mã trùng số với mã đơn của đơn khác → hiện cả hai; máy quét ưu tiên mã đơn", async () => {
    expect((await listIds(`search=${CLASH}`)).ids).toEqual([id.c, id.trung].sort());
    expect((await get(`/orders/lookup?fast=1&code=${CLASH}`)).body.order.id).toBe(id.trung);
  });

  it("không phải mã yêu cầu hoàn → tìm như cũ; đơn chưa có trên Hubsell → không ra gì", async () => {
    expect((await listIds(`search=VD${stamp}`)).ids).toEqual([id.thuong]);
    expect((await listIds(`search=${encodeURIComponent("Khách a")}`)).ids).toEqual([id.a]);
    // Gõ một phần mã yêu cầu hoàn thì không ra (chỉ khớp đúng cả mã).
    expect((await listIds(`search=${A.slice(0, -1)}`)).ids).toEqual([]);
    expect((await listIds(`search=${MISSING}`)).ids).toEqual([]);
    expect((await get(`/orders/lookup?fast=1&code=${MISSING}`)).status).toBe(404);
  });

  it("nhân viên chỉ thấy đơn của gian được phân", async () => {
    allowed = [channel2];
    try {
      expect((await listIds(`search=${A}`)).ids).toEqual([]);
      expect((await get(`/warehouse/returns?search=${A}`)).body.items).toEqual([]);
      expect((await get(`/orders/lookup?fast=1&code=${A}`)).status).toBe(404);
      expect((await listIds(`search=${B2}`)).ids).toEqual([id.b]);
      allowed = [];
      expect((await listIds(`search=${B2}`)).ids).toEqual([]);
      expect((await get(`/orders/lookup?fast=1&code=${B2}`)).status).toBe(404);
    } finally {
      allowed = null;
    }
  });

  it("Đối soát đơn hoàn tìm được bằng mã vận đơn chiều hoàn", async () => {
    const r = await get(`/warehouse/returns?search=HOAN${stamp}`);
    expect(r.body.items.map((o: { id: string }) => o.id)).toEqual([id.a]);
  });

  it("hai đường lọc (Prisma cho số đếm, SQL cho danh sách) cùng ra một tập đơn", async () => {
    const scope = { userId: mine.userId };
    for (const query of [{ search: A }, { search: CLASH }, { search: B1 }, { search: A, shippingStatus: "PROCESSED" }, { search: P, shippingStatus: "PENDING" }]) {
      const f = await resolveReturnCodeSearch(scope, parseOrderListFilters(query));
      expect(f.searchOrderIds?.length, JSON.stringify(query)).toBeGreaterThan(0);
      const viaPrisma = (await prisma.order.findMany({ where: orderListWhere(scope, f), select: { id: true } })).map((o) => o.id);
      for (const sort of ["newest", "oldest", "sku"] as const) {
        expect((await restOrderIdsPage(scope, f, 0, 50, sort)).sort(), `${JSON.stringify(query)} ${sort}`).toEqual([...viaPrisma].sort());
      }
    }
  });
});
