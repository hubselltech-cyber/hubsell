// ============================================================
// BIÊN BẢN BÀN GIAO — tầng HTTP (19/12/2026, docs/DONG-GOI-BAN-GIAO.md mục 11).
// Chạy app Express thật trên cổng ngẫu nhiên, database local. Kiểm đường POST
// /api/orders/packing/handover-sheets sau khi câu đọc lại "đơn vừa giành" đổi sang đi theo khóa chính:
//   1. Mỗi hãng một tờ, đơn mang đúng mã biên bản, ảnh chụp theo thứ tự quét, hàng rời kho.
//   2. Đơn chưa gói / đã hủy / của shop khác không lọt; bấm lần hai không lập trùng.
//   3. Tờ lập sau không lấy đơn của tờ lập trước.
// Câu "tốn theo cỡ bảng" (lọc trần theo handoverSheetId) thì test trên DB dev vài chục nghìn đơn không
// bắt được — phần đó nằm ở scripts/plan-fence.ts.
// Dữ liệu tự tạo và tự dọn. Không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Carrier, ShippingStatus } from "@prisma/client";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import { deductStockTx } from "../../integrations/order-stock";
import { createStockFixture, type StockFixture } from "../../integrations/__tests__/fixtures";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "handover_sheets" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const BASE = "/api/orders/packing/handover-sheets";

type Sheet = { id: string; code: string; carrierLabel: string; orderCount: number };
type Body = { sheets?: Sheet[]; error?: string; code?: string };

describe.skipIf(!dbReady)("Biên bản bàn giao — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let fx: StockFixture;
  let other: StockFixture;
  let packSeq = 0;

  async function post(userId: string, body: unknown) {
    const res = await fetch(`${baseUrl}${BASE}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signToken(userId)}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Body };
  }

  /** Đơn Đã xử lý của hãng cho trước; `packed` = đã quét đóng gói (mốc tăng dần theo thứ tự gọi). */
  async function makeOrder(
    f: StockFixture,
    productId: string,
    opts: { carrier: Carrier | null; packed?: boolean; status?: ShippingStatus; hold?: boolean },
  ): Promise<string> {
    const id = await f.createOrder(productId, 2);
    packSeq += 1;
    await prisma.order.update({
      where: { id },
      data: {
        shippingStatus: opts.status ?? ShippingStatus.PROCESSED,
        carrier: opts.carrier,
        trackingCode: `TESTVD${Date.now()}${packSeq}`,
        packingDoneAt: opts.packed === false ? null : new Date(Date.now() - 3_600_000 + packSeq * 1000),
      },
    });
    if (opts.hold !== false) await prisma.$transaction((tx) => deductStockTx(tx, id, "test bàn giao"));
    return id;
  }

  const orderOf = (id: string) =>
    prisma.order.findUniqueOrThrow({
      where: { id },
      select: { handoverSheetId: true, stockShippedAt: true, stockShipSource: true, stockCommittedAt: true },
    });
  const sheetOrderIds = async (sheetId: string) => {
    const s = await prisma.handoverSheet.findUniqueOrThrow({ where: { id: sheetId } });
    return { count: s.orderCount, ids: (s.orders as { orderId: string }[]).map((l) => l.orderId) };
  };

  beforeAll(async () => {
    fx = await createStockFixture("handover");
    other = await createStockFixture("handover-other");
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // handover_sheets không có khóa ngoại tới User → dọn tay trước khi xóa shop thử.
    await prisma.handoverSheet.deleteMany({ where: { ownerId: { in: [fx.userId, other.userId] } } });
    await fx.cleanup();
    await other.cleanup();
  });

  it("mỗi hãng một tờ; đơn mang mã biên bản, ảnh chụp theo thứ tự quét, hàng rời kho; bấm lần hai không lập trùng", async () => {
    const p = await fx.createProduct(50);
    const spx1 = await makeOrder(fx, p, { carrier: Carrier.SPX });
    const jt1 = await makeOrder(fx, p, { carrier: Carrier.JT });
    const spx2 = await makeOrder(fx, p, { carrier: Carrier.SPX });
    const notPacked = await makeOrder(fx, p, { carrier: Carrier.SPX, packed: false });
    const cancelled = await makeOrder(fx, p, { carrier: Carrier.SPX, status: ShippingStatus.CANCELLED, hold: false });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p } })).committedQuantity).toBe(8);

    const r = await post(fx.userId, {});
    expect(r.status).toBe(201);
    const sheets = r.body.sheets!;
    expect(sheets.map((s) => s.orderCount).sort()).toEqual([1, 2]);
    const spxSheet = sheets.find((s) => s.orderCount === 2)!;
    const jtSheet = sheets.find((s) => s.orderCount === 1)!;
    expect(spxSheet.code).toMatch(/^BG-\d{6}-[0-9A-F]{4}$/);

    // Ảnh chụp: đúng đơn của hãng, theo thứ tự quét đóng gói.
    expect(await sheetOrderIds(spxSheet.id)).toEqual({ count: 2, ids: [spx1, spx2] });
    expect(await sheetOrderIds(jtSheet.id)).toEqual({ count: 1, ids: [jt1] });

    // Đơn mang đúng mã biên bản + đã rời kho (nguồn HANDOVER, dấu giữ bị xóa).
    for (const [id, sheetId] of [[spx1, spxSheet.id], [spx2, spxSheet.id], [jt1, jtSheet.id]] as const) {
      const o = await orderOf(id);
      expect(o.handoverSheetId).toBe(sheetId);
      expect(o.stockShippedAt).not.toBeNull();
      expect(o.stockShipSource).toBe("HANDOVER");
      expect(o.stockCommittedAt).toBeNull();
    }
    // Đơn chưa gói còn giữ hàng (2), đơn đã hủy không vào tờ nào.
    expect((await orderOf(notPacked)).handoverSheetId).toBeNull();
    expect((await orderOf(cancelled)).handoverSheetId).toBeNull();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p } })).committedQuantity).toBe(2);

    // Bấm lần hai: không còn đơn chờ → 409, không sinh tờ rỗng.
    const again = await post(fx.userId, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("NO_PACKED_ORDERS");
    expect(await prisma.handoverSheet.count({ where: { ownerId: fx.userId } })).toBe(2);

    // PDF của hai tờ mở được.
    const pdf = await fetch(`${baseUrl}${BASE}/pdf?ids=${spxSheet.id},${jtSheet.id}`, {
      headers: { authorization: `Bearer ${signToken(fx.userId)}` },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toContain("application/pdf");
  });

  it("chỉ lập cho đơn được tích; đơn của shop khác không lọt; tờ lập sau không lấy đơn của tờ trước", async () => {
    const p = await fx.createProduct(50);
    const mine1 = await makeOrder(fx, p, { carrier: Carrier.GHN, hold: false });
    const mine2 = await makeOrder(fx, p, { carrier: Carrier.GHN, hold: false });
    const po = await other.createProduct(10);
    const foreign = await makeOrder(other, po, { carrier: Carrier.GHN, hold: false });

    const first = await post(fx.userId, { orderIds: [mine1, foreign] });
    expect(first.status).toBe(201);
    expect(first.body.sheets).toHaveLength(1);
    const sheetA = first.body.sheets![0];
    expect(await sheetOrderIds(sheetA.id)).toEqual({ count: 1, ids: [mine1] });
    expect((await orderOf(foreign)).handoverSheetId).toBeNull();
    expect((await orderOf(mine2)).handoverSheetId).toBeNull();

    // Gửi lại cả đơn đã lên tờ A lẫn đơn mới: tờ B chỉ có đơn mới, tờ A giữ nguyên.
    const second = await post(fx.userId, { orderIds: [mine1, mine2] });
    expect(second.status).toBe(201);
    const sheetB = second.body.sheets![0];
    expect(sheetB.id).not.toBe(sheetA.id);
    expect(await sheetOrderIds(sheetB.id)).toEqual({ count: 1, ids: [mine2] });
    expect(await sheetOrderIds(sheetA.id)).toEqual({ count: 1, ids: [mine1] });
    expect((await orderOf(mine1)).handoverSheetId).toBe(sheetA.id);
  });
});
