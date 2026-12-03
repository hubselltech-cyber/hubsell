// ============================================================
// BÁN TẠI QUẦY — lập / hủy hóa đơn trên DATABASE dev (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 17 + 18).
// Mỗi ca ứng với một rủi ro trong sổ rủi ro: bấm đúp (R1), hủy với shop ON_RECEIVE (R2), tranh món cuối,
// tiền lệch, Lãi/Lỗ nhận đúng số, người bán không thấy hóa đơn / giá vốn của người khác (R23).
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, ReturnStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PNL_INCLUDE, computePnlRow } from "../../lib/pnl-formula";
import type { PosSaleInput } from "../../lib/pos-totals";
import { POS_SHOP_NAME, ensurePosChannel, findPosChannel } from "../pos-channel";
import { createRootLocationTx } from "../stock-ledger";
import {
  PosError,
  cancelDeniedReason,
  cancelPosSale,
  createPosSale,
  getPosSale,
  isTxConflict,
  listPosSales,
  summarizePosSales,
  type PosActor,
} from "../pos-sale";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pos_sales" LIMIT 1`;
    await prisma.$queryRaw`SELECT "isPos" FROM "Channel" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-POS-${Date.now()}`;

describe.skipIf(!dbReady)("Bán tại quầy — service", () => {
  let ownerId = "";
  let otherOwnerId = "";
  let staffAId = "";
  let staffBId = "";
  let locOwnerId = "";
  let owner: PosActor;
  let staffA: PosActor;
  let staffB: PosActor;

  const mkUser = async (tag: string, extra: Record<string, unknown> = {}) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${tag}@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
        select: { id: true },
      })
    ).id;

  let seq = 0;
  const mkProduct = async (opts: { stock: number; price?: number; cost?: number; hold?: number; isActive?: boolean; userId?: string }) => {
    seq += 1;
    return prisma.product.create({
      data: {
        userId: opts.userId ?? ownerId,
        skuCode: `${TAG}-${seq}`,
        productName: `TEST Hàng quầy ${seq}`,
        variantName: seq % 2 === 0 ? "Đen · M" : null,
        sellingPrice: opts.price ?? 100_000,
        costPrice: opts.cost ?? 60_000,
        quantityInStock: opts.stock,
        holdQuantity: opts.hold ?? 0,
        isActive: opts.isActive ?? true,
      },
    });
  };

  const stockOf = async (id: string) =>
    prisma.product.findUniqueOrThrow({
      where: { id },
      select: { quantityInStock: true, holdQuantity: true, committedQuantity: true },
    });

  /** Giỏ trả đủ bằng tiền mặt theo giá đang niêm yết, trừ khi ghi đè. */
  const cart = (lines: { productId: string; quantity: number; price?: number; priceEdited?: boolean }[], over: Partial<PosSaleInput> = {}): PosSaleInput => {
    const full = lines.map((l) => ({ productId: l.productId, quantity: l.quantity, price: l.price ?? 100_000, priceEdited: l.priceEdited ?? false }));
    const discount = over.discount ?? 0;
    const total = full.reduce((s, l) => s + l.quantity * l.price, 0) - discount;
    return {
      clientSaleId: randomUUID(),
      lines: full,
      discount,
      cash: total,
      transfer: 0,
      expectedTotal: total,
      allowOversell: false,
      note: null,
      customerId: null,
      expectedDebt: 0,
      ...over,
    };
  };

  const codeOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return "OK";
    } catch (err) {
      if (err instanceof PosError) return err.code;
      throw err;
    }
  };

  beforeAll(async () => {
    ownerId = await mkUser("chu");
    otherOwnerId = await mkUser("chu-khac");
    staffAId = await mkUser("thu-ngan-a", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    staffBId = await mkUser("thu-ngan-b", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    owner = { userId: ownerId, ownerId, isOwner: true };
    staffA = { userId: staffAId, ownerId, isOwner: false };
    staffB = { userId: staffBId, ownerId, isOwner: false };
  });

  afterAll(async () => {
    for (const uid of [ownerId, otherOwnerId, locOwnerId]) {
      if (!uid) continue;
      await prisma.posPayment.deleteMany({ where: { ownerId: uid } });
      await prisma.posSale.deleteMany({ where: { ownerId: uid } });
      await prisma.order.deleteMany({ where: { channel: { userId: uid } } });
      await prisma.channel.deleteMany({ where: { userId: uid } });
      await prisma.product.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { ownerId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
  });

  describe("gian Cửa hàng", () => {
    it("chưa bán lần nào thì chưa có gian; nhiều lượt gọi cùng lúc chỉ tạo MỘT gian, apiToken rỗng", async () => {
      expect(await findPosChannel(ownerId)).toBeNull();
      const made = await Promise.all(Array.from({ length: 5 }, () => ensurePosChannel(ownerId)));
      expect(new Set(made.map((c) => c.id)).size).toBe(1);
      const rows = await prisma.channel.findMany({ where: { userId: ownerId, isPos: true } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ channelName: ChannelName.OFFLINE, shopName: POS_SHOP_NAME, apiToken: null, status: "ACTIVE" });
    });

    it("shop đã có gian OFFLINE cũ trùng tên → KHÔNG dùng lại gian đó, tạo gian quầy tên dự phòng", async () => {
      const old = await prisma.channel.create({
        data: { userId: otherOwnerId, channelName: ChannelName.OFFLINE, shopName: POS_SHOP_NAME, apiToken: "token-don-thu", status: "ACTIVE" },
      });
      const pos = await ensurePosChannel(otherOwnerId);
      expect(pos.id).not.toBe(old.id);
      expect(pos.shopName).not.toBe(POS_SHOP_NAME);
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: old.id } })).isPos).toBe(false);
    });

    it("gian quầy bị ngắt theo cả tài khoản → lần bán sau tự hoạt động lại", async () => {
      const pos = await ensurePosChannel(ownerId);
      await prisma.channel.update({ where: { id: pos.id }, data: { status: "DISCONNECTED", disconnectedAt: new Date() } });
      await ensurePosChannel(ownerId);
      expect(await prisma.channel.findUniqueOrThrow({ where: { id: pos.id } })).toMatchObject({ status: "ACTIVE", disconnectedAt: null });
    });
  });

  describe("lập hóa đơn", () => {
    it("ghi đủ: đơn đã giao + đã quyết toán, dòng hàng chụp giá vốn, trừ sổ, rời kho nguồn COUNTER, sổ tiền", async () => {
      const a = await mkProduct({ stock: 10, price: 150_000, cost: 90_000 });
      const b = await mkProduct({ stock: 5, price: 19_500, cost: 10_000 });
      const input = cart(
        [
          { productId: a.id, quantity: 2, price: 150_000 },
          { productId: b.id, quantity: 3, price: 19_500 },
        ],
        { discount: 8_500, cash: 200_000, transfer: 200_000, note: "khách quen" }
      );
      const { sale, replayed } = await createPosSale(staffA, input);

      expect(replayed).toBe(false);
      expect(sale.code).toMatch(/^HD-\d{6}-[2-9A-Z]{5}$/);
      expect(sale).toMatchObject({
        subtotal: 358_500,
        discount: 8_500,
        total: 350_000,
        paidAmount: 350_000,
        cashAmount: 150_000,
        transferAmount: 200_000,
        cashTendered: 200_000,
        changeDue: 50_000,
        lineCount: 2,
        totalQuantity: 5,
        note: "khách quen",
        cashierId: staffAId,
        cashierName: "TEST thu-ngan-a",
        cancelledAt: null,
      });
      expect(sale.lines.map((l) => [l.skuCode, l.quantity, l.price, l.amount])).toEqual(
        expect.arrayContaining([
          [a.skuCode, 2, 150_000, 300_000],
          [b.skuCode, 3, 19_500, 58_500],
        ])
      );
      // R23: thứ trả cho màn thu ngân không được chứa giá vốn.
      expect(JSON.stringify(sale)).not.toMatch(/cost/i);

      const order = await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, include: { items: true, channel: true } });
      expect(order.channel).toMatchObject({ isPos: true, userId: ownerId });
      expect(order).toMatchObject({
        orderCode: sale.code,
        customerName: "Khách lẻ",
        itemCount: 2,
        paymentStatus: "PAID",
        shippingStatus: ShippingStatus.DELIVERED,
        returnStatus: ReturnStatus.NONE,
        isSettled: true,
        stockShipSource: "COUNTER",
        stockCommittedAt: null,
        stockRestoredAt: null,
        einvoiceStatus: null,
      });
      expect(Number(order.totalAmount)).toBe(350_000);
      expect(Number(order.actualPayout)).toBe(350_000);
      expect(Number(order.sellerVoucher)).toBe(8_500);
      expect(order.stockDeductedAt).not.toBeNull();
      expect(order.stockShippedAt?.getTime()).toBe(order.createdAt.getTime());
      expect(order.deliveredAt?.getTime()).toBe(order.createdAt.getTime());
      expect(order.settledAt?.getTime()).toBe(order.createdAt.getTime());
      const itemA = order.items.find((i) => i.productId === a.id)!;
      expect(itemA).toMatchObject({ channelSku: a.skuCode, quantity: 2 });
      expect(Number(itemA.costPriceAtSale)).toBe(90_000);

      // Sổ kho: trừ đúng số bán; bộ đếm "đang giữ" về lại như cũ (hàng đã trao tay khách).
      expect(await stockOf(a.id)).toEqual({ quantityInStock: 8, holdQuantity: 0, committedQuantity: 0 });
      expect(await stockOf(b.id)).toEqual({ quantityInStock: 2, holdQuantity: 0, committedQuantity: 0 });
      const logs = await prisma.inventoryLog.findMany({ where: { orderId: sale.orderId, changeQuantity: { lt: 0 } } });
      expect(logs.map((l) => [l.productId, l.changeQuantity]).sort()).toEqual(
        [
          [a.id, -2],
          [b.id, -3],
        ].sort()
      );
      expect(logs.every((l) => l.actorId === staffAId && l.reason === `Bán tại quầy — hóa đơn ${sale.code}`)).toBe(true);
      // Trừ thẳng: mỗi sản phẩm MỘT dòng nhật ký loại "Bán ngoài sàn", không có cặp Giữ cho đơn / Xuất cho đơn.
      expect(logs.every((l) => l.kind === "OFFLINE_SALE" && l.heldChange === 0)).toBe(true);
      expect(await prisma.inventoryLog.count({ where: { orderId: sale.orderId } })).toBe(2);

      const pays = await prisma.posPayment.findMany({ where: { saleOrderId: sale.orderId }, orderBy: { method: "asc" } });
      expect(pays.map((p) => [p.kind, p.method, Number(p.amount), p.createdById])).toEqual([
        ["SALE", "CASH", 150_000, staffAId],
        ["SALE", "TRANSFER", 200_000, staffAId],
      ]);

      // Lãi/Lỗ đọc hóa đơn quầy như một đơn đã quyết toán không phí: không sinh "lệch quyết toán".
      const pnl = computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, include: PNL_INCLUDE }));
      expect(pnl).toMatchObject({
        revenueGross: 358_500,
        sellerVoucher: 8_500,
        actualRevenue: 350_000,
        refundedAmount: 0,
        platformRevenue: 350_000,
        costSnapshot: 2 * 90_000 + 3 * 10_000,
        profitAfterTax: 350_000 - 210_000,
        returnType: null,
        missingCostPrice: false,
      });
    });

    it("R1 — gửi lại cùng mã chống trùng (lần lượt và CÙNG LÚC) chỉ ra MỘT hóa đơn, trừ kho MỘT lần", async () => {
      const p = await mkProduct({ stock: 10 });
      const input = cart([{ productId: p.id, quantity: 1 }]);
      const results = await Promise.all(Array.from({ length: 4 }, () => createPosSale(owner, input)));
      expect(new Set(results.map((r) => r.sale.orderId)).size).toBe(1);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      const again = await createPosSale(owner, input);
      expect(again.replayed).toBe(true);
      expect(again.sale.orderId).toBe(results[0].sale.orderId);

      expect((await stockOf(p.id)).quantityInStock).toBe(9);
      expect(await prisma.posSale.count({ where: { ownerId, clientSaleId: input.clientSaleId } })).toBe(1);
      expect(await prisma.orderItem.count({ where: { productId: p.id } })).toBe(1);
      expect(await prisma.posPayment.count({ where: { saleOrderId: again.sale.orderId } })).toBe(1);
    });

    it("giá kho đổi sau khi món vào giỏ → hỏi lại; thu ngân chủ động sửa giá → bán và ghi lại giá niêm yết", async () => {
      const p = await mkProduct({ stock: 10, price: 120_000 });
      const stale = cart([{ productId: p.id, quantity: 1, price: 100_000 }]);
      const err = await createPosSale(owner, stale).catch((e) => e);
      expect(err).toBeInstanceOf(PosError);
      expect(err).toMatchObject({ statusCode: 409, code: "PRICE_CHANGED" });
      expect(err.payload.changes).toEqual([expect.objectContaining({ productId: p.id, cartPrice: 100_000, currentPrice: 120_000 })]);
      expect((await stockOf(p.id)).quantityInStock).toBe(10);

      const { sale } = await createPosSale(owner, cart([{ productId: p.id, quantity: 1, price: 100_000, priceEdited: true }]));
      expect(sale.total).toBe(100_000);
      expect(sale.priceEdits).toEqual([{ productId: p.id, skuCode: p.skuCode, listPrice: 120_000, price: 100_000 }]);
    });

    it("tổng trên màn hình lệch số máy chủ, trả thiếu, chuyển khoản vượt → từ chối, không ghi gì", async () => {
      const p = await mkProduct({ stock: 10 });
      const line = [{ productId: p.id, quantity: 2 }];
      expect(await codeOf(createPosSale(owner, cart(line, { expectedTotal: 199_999 })))).toBe("TOTAL_MISMATCH");
      expect(await codeOf(createPosSale(owner, cart(line, { cash: 150_000 })))).toBe("PAYMENT_INVALID");
      expect(await codeOf(createPosSale(owner, cart(line, { cash: 0, transfer: 200_001 })))).toBe("PAYMENT_INVALID");
      expect(await codeOf(createPosSale(owner, cart(line, { discount: 200_001, expectedTotal: 0, cash: 0 })))).toBe("INVALID_TOTALS");
      expect((await stockOf(p.id)).quantityInStock).toBe(10);
      expect(await prisma.orderItem.count({ where: { productId: p.id } })).toBe(0);
    });

    it("hàng ngừng bán, hàng của shop khác, mã không tồn tại → từ chối", async () => {
      const off = await mkProduct({ stock: 5, isActive: false });
      const foreign = await mkProduct({ stock: 5, userId: otherOwnerId });
      for (const productId of [off.id, foreign.id, "khong-ton-tai"]) {
        expect(await codeOf(createPosSale(owner, cart([{ productId, quantity: 1 }])))).toBe("PRODUCT_UNAVAILABLE");
      }
      expect((await stockOf(foreign.id)).quantityInStock).toBe(5);
    });

    it("sổ không đủ (đã trừ phần đang giữ cho đơn sàn) → cảnh báo kèm số còn; bấm Vẫn bán → bán, tồn âm, có dấu", async () => {
      const p = await mkProduct({ stock: 5, hold: 3 });
      const err = await createPosSale(owner, cart([{ productId: p.id, quantity: 3 }])).catch((e) => e);
      expect(err).toMatchObject({ statusCode: 409, code: "INSUFFICIENT_STOCK" });
      expect(err.payload.lines).toEqual([expect.objectContaining({ productId: p.id, quantity: 3, available: 2 })]);
      expect((await stockOf(p.id)).quantityInStock).toBe(5);
      expect(await prisma.orderItem.count({ where: { productId: p.id } })).toBe(0);

      const { sale } = await createPosSale(owner, cart([{ productId: p.id, quantity: 3 }], { allowOversell: true }));
      expect(sale.oversold).toEqual([expect.objectContaining({ productId: p.id, quantity: 3, available: 2 })]);
      expect(await stockOf(p.id)).toMatchObject({ quantityInStock: 2, holdQuantity: 3 });
    });

    it("hai quầy cùng bán MÓN CUỐI: đúng một bên bán được, bên kia nhận cảnh báo, tồn không âm", async () => {
      const p = await mkProduct({ stock: 1 });
      const outcomes = await Promise.all([
        codeOf(createPosSale(staffA, cart([{ productId: p.id, quantity: 1 }]))),
        codeOf(createPosSale(staffB, cart([{ productId: p.id, quantity: 1 }]))),
      ]);
      expect(outcomes.sort()).toEqual(["INSUFFICIENT_STOCK", "OK"]);
      expect(await stockOf(p.id)).toMatchObject({ quantityInStock: 0, committedQuantity: 0 });
      expect(await prisma.orderItem.count({ where: { productId: p.id } })).toBe(1);
    });

    it("hóa đơn 0 đồng (hàng tặng): không có dòng tiền, vẫn trừ kho", async () => {
      const p = await mkProduct({ stock: 3, price: 0 });
      const { sale } = await createPosSale(owner, cart([{ productId: p.id, quantity: 1, price: 0 }]));
      expect(sale.total).toBe(0);
      expect(await prisma.posPayment.count({ where: { saleOrderId: sale.orderId } })).toBe(0);
      expect((await stockOf(p.id)).quantityInStock).toBe(2);
    });
  });

  describe("hủy hóa đơn", () => {
    it("R2 — shop đặt ON_RECEIVE vẫn cộng lại tồn NGAY; đơn thành Đã hủy, không thành đơn hoàn; tiền trả đủ", async () => {
      await prisma.shopSyncSetting.upsert({
        where: { userId: ownerId },
        create: { userId: ownerId, restockOnReturn: "ON_RECEIVE" },
        update: { restockOnReturn: "ON_RECEIVE" },
      });
      const p = await mkProduct({ stock: 10, cost: 70_000 });
      const { sale } = await createPosSale(staffA, cart([{ productId: p.id, quantity: 4 }], { cash: 150_000, transfer: 250_000 }));
      expect((await stockOf(p.id)).quantityInStock).toBe(6);

      const first = await cancelPosSale(staffA, sale.orderId, "Khách đổi ý");
      expect(first.alreadyCancelled).toBe(false);
      expect(first.sale.cancelReason).toBe("Khách đổi ý");
      expect(first.sale.cancelledAt).not.toBeNull();
      expect(await stockOf(p.id)).toEqual({ quantityInStock: 10, holdQuantity: 0, committedQuantity: 0 });

      const order = await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId } });
      expect(order).toMatchObject({
        shippingStatus: ShippingStatus.CANCELLED,
        returnStatus: ReturnStatus.NONE,
        paymentStatus: "REFUNDED",
        isSettled: false,
        settledAt: null,
        returnRequestedAt: null,
        platformReturnStatus: null,
      });
      expect(order.stockRestoredAt).not.toBeNull();
      expect(Number(order.actualPayout)).toBe(0);

      // Dòng cộng lại trên Nhật ký kho mang loại RIÊNG của quầy — không lẫn với "Nhận hàng hoàn" của đơn sàn, và
      // không lọt vào số "đã cộng sổ mà kho chưa nhận kiện" (stock-awaiting-ship.ts chỉ đếm kind RETURN / null).
      const back = await prisma.inventoryLog.findMany({ where: { orderId: sale.orderId, changeQuantity: { gt: 0 } } });
      expect(back.map((l) => [l.kind, l.changeQuantity])).toEqual([["COUNTER_CANCEL", 4]]);

      const pays = await prisma.posPayment.findMany({ where: { saleOrderId: sale.orderId } });
      expect(pays.map((x) => [x.kind, x.method, Number(x.amount)]).sort()).toEqual(
        [
          ["SALE", "CASH", 150_000],
          ["SALE", "TRANSFER", 250_000],
          ["REFUND", "CASH", -150_000],
          ["REFUND", "TRANSFER", -250_000],
        ].sort()
      );

      // Lãi/Lỗ: doanh thu về 0, giá vốn thu hồi đủ → hóa đơn hủy không lãi không lỗ.
      const pnl = computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, include: PNL_INCLUDE }));
      expect(pnl).toMatchObject({ refundedAmount: 400_000, platformRevenue: 0, profitAfterTax: 0, returnType: null });

      // Hủy lần nữa (và nhiều lượt cùng lúc): không cộng tồn lần hai, không trả tiền lần hai.
      const again = await Promise.all([
        cancelPosSale(owner, sale.orderId, "bấm lại"),
        cancelPosSale(owner, sale.orderId, "bấm lại"),
      ]);
      expect(again.every((r) => r.alreadyCancelled)).toBe(true);
      expect((await stockOf(p.id)).quantityInStock).toBe(10);
      expect(await prisma.posPayment.count({ where: { saleOrderId: sale.orderId } })).toBe(4);
      expect((await getPosSale(owner, sale.orderId))?.cancelReason).toBe("Khách đổi ý");

      await prisma.shopSyncSetting.delete({ where: { userId: ownerId } });
    });

    it("hai lượt Hủy CÙNG LÚC trên hóa đơn chưa hủy: cộng tồn một lần, trả tiền một lần", async () => {
      const p = await mkProduct({ stock: 5 });
      const { sale } = await createPosSale(owner, cart([{ productId: p.id, quantity: 2 }]));
      const out = await Promise.all([cancelPosSale(owner, sale.orderId, "lý do A"), cancelPosSale(owner, sale.orderId, "lý do B")]);
      expect(out.filter((r) => !r.alreadyCancelled)).toHaveLength(1);
      expect((await stockOf(p.id)).quantityInStock).toBe(5);
      const pays = await prisma.posPayment.findMany({ where: { saleOrderId: sale.orderId } });
      expect(pays.reduce((s, x) => s + Number(x.amount), 0)).toBe(0);
      expect(pays).toHaveLength(2);
    });

    it("quyền hủy: người bán chỉ hủy hóa đơn CỦA MÌNH trong ngày; chủ shop hủy được hết", async () => {
      const p = await mkProduct({ stock: 10 });
      const mine = await createPosSale(staffA, cart([{ productId: p.id, quantity: 1 }]));
      const old = await createPosSale(staffA, cart([{ productId: p.id, quantity: 1 }]));
      await prisma.posSale.update({
        where: { orderId: old.sale.orderId },
        data: { createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000) },
      });

      const denied = await cancelPosSale(staffB, mine.sale.orderId, "không phải của tôi").catch((e) => e);
      expect(denied).toMatchObject({ statusCode: 403, code: "CANCEL_FORBIDDEN" });
      const late = await cancelPosSale(staffA, old.sale.orderId, "hôm qua").catch((e) => e);
      expect(late).toMatchObject({ statusCode: 403, code: "CANCEL_FORBIDDEN" });
      expect((await stockOf(p.id)).quantityInStock).toBe(8);

      expect((await cancelPosSale(staffA, mine.sale.orderId, "của tôi, hôm nay")).alreadyCancelled).toBe(false);
      expect((await cancelPosSale(owner, old.sale.orderId, "chủ shop hủy")).alreadyCancelled).toBe(false);
      expect((await stockOf(p.id)).quantityInStock).toBe(10);

      // Hóa đơn của shop khác coi như không tồn tại.
      const foreign: PosActor = { userId: otherOwnerId, ownerId: otherOwnerId, isOwner: true };
      expect(await codeOf(cancelPosSale(foreign, mine.sale.orderId, "shop khác"))).toBe("NOT_FOUND");
    });

    it("luật quyền hủy (thuần): mốc ngày tính theo giờ Việt Nam", () => {
      const sale = { cashierId: "a", createdAt: new Date("2026-12-03T16:30:00.000Z") }; // 23:30 ngày 03/12 giờ VN
      const a: PosActor = { userId: "a", ownerId: "o", isOwner: false };
      expect(cancelDeniedReason(a, sale, new Date("2026-12-03T16:59:00.000Z"))).toBeNull(); // 23:59 cùng ngày
      expect(cancelDeniedReason(a, sale, new Date("2026-12-03T17:01:00.000Z"))).toMatch(/ngày trước/); // 00:01 hôm sau
      expect(cancelDeniedReason({ ...a, userId: "b" }, sale, new Date("2026-12-03T16:59:00.000Z"))).toMatch(/người lập/);
      expect(cancelDeniedReason({ ...a, userId: "b", isOwner: true }, sale, new Date("2027-01-01T00:00:00.000Z"))).toBeNull();
    });
  });

  describe("nhiều quầy cùng lúc", () => {
    it("shop dùng VỊ TRÍ kho: 8 hóa đơn cùng lúc trên hai sản phẩm chung (thứ tự dòng ngược nhau) rồi hủy cùng lúc — không khóa chéo, số khớp tới từng vị trí", async () => {
      locOwnerId = await mkUser("chu-co-vi-tri");
      const boss: PosActor = { userId: locOwnerId, ownerId: locOwnerId, isOwner: true };
      const p1 = await mkProduct({ stock: 20, userId: locOwnerId });
      const p2 = await mkProduct({ stock: 20, userId: locOwnerId });
      const root = await prisma.$transaction((tx) => createRootLocationTx(tx, locOwnerId));
      await ensurePosChannel(locOwnerId);
      const levelOf = async (productId: string) =>
        (await prisma.productStockLevel.findFirstOrThrow({ where: { productId, locationId: root.id } })).quantity;

      const sales = await Promise.all(
        Array.from({ length: 8 }, (_, i) => {
          const lines = [
            { productId: p1.id, quantity: 1 },
            { productId: p2.id, quantity: 2 },
          ];
          return createPosSale(boss, cart(i % 2 ? lines.reverse() : lines));
        })
      );
      expect(new Set(sales.map((r) => r.sale.code)).size).toBe(8);
      expect(await stockOf(p1.id)).toEqual({ quantityInStock: 12, holdQuantity: 0, committedQuantity: 0 });
      expect(await stockOf(p2.id)).toEqual({ quantityInStock: 4, holdQuantity: 0, committedQuantity: 0 });
      expect([await levelOf(p1.id), await levelOf(p2.id)]).toEqual([12, 4]);

      const cancels = await Promise.all(sales.map((r) => cancelPosSale(boss, r.sale.orderId, "dồn tải")));
      expect(cancels.every((c) => !c.alreadyCancelled)).toBe(true);
      expect((await stockOf(p1.id)).quantityInStock).toBe(20);
      expect((await stockOf(p2.id)).quantityInStock).toBe(20);
      expect([await levelOf(p1.id), await levelOf(p2.id)]).toEqual([20, 20]);
      const money = await prisma.posPayment.aggregate({ where: { ownerId: locOwnerId }, _sum: { amount: true } });
      expect(Number(money._sum.amount)).toBe(0);
    });

    it("nhận ra lỗi khóa chéo của database để chạy lại, không nhầm với lỗi khác", () => {
      expect(isTxConflict(new Error("ERROR: deadlock detected. DETAIL: Process 1 waits for ShareLock"))).toBe(true);
      expect(isTxConflict(new Error("Raw query failed. Code: `40P01`."))).toBe(true);
      expect(isTxConflict(new Error("Unique constraint failed"))).toBe(false);
      expect(isTxConflict(null)).toBe(false);
    });
  });

  describe("đọc", () => {
    it("R23 — người bán chỉ thấy hóa đơn của mình; chủ shop thấy hết; phân trang theo con trỏ không trùng, không sót", async () => {
      const p = await mkProduct({ stock: 50 });
      const a1 = await createPosSale(staffA, cart([{ productId: p.id, quantity: 1 }]));
      const b1 = await createPosSale(staffB, cart([{ productId: p.id, quantity: 1 }]));

      expect(await getPosSale(staffA, b1.sale.orderId)).toBeNull();
      expect((await getPosSale(staffB, b1.sale.orderId))?.orderId).toBe(b1.sale.orderId);
      expect((await getPosSale(owner, a1.sale.orderId))?.orderId).toBe(a1.sale.orderId);

      const listA = await listPosSales(staffA, { limit: 100 });
      expect(listA.sales.length).toBeGreaterThan(0);
      expect(listA.sales.every((s) => s.cashierId === staffAId)).toBe(true);

      const all = await listPosSales(owner, { limit: 100 });
      const paged: string[] = [];
      let cursor: { createdAt: Date; orderId: string } | null = null;
      for (let i = 0; i < 50; i++) {
        const page = await listPosSales(owner, { limit: 3, cursor });
        paged.push(...page.sales.map((s) => s.orderId));
        const last = page.sales[page.sales.length - 1];
        if (!page.nextCursor || !last) break;
        cursor = { createdAt: last.createdAt, orderId: last.orderId };
      }
      expect(paged).toEqual(all.sales.map((s) => s.orderId));
      expect(new Set(paged).size).toBe(paged.length);

      const found = await listPosSales(owner, { code: a1.sale.code.toLowerCase() });
      expect(found.sales.map((s) => s.orderId)).toEqual([a1.sale.orderId]);
    });

    it("tổng kết: doanh thu không tính hóa đơn hủy; tiền theo phương thức đã trừ phần trả lại; người bán chỉ thấy phần mình", async () => {
      const cashier = await mkUser("thu-ngan-c", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
      const c: PosActor = { userId: cashier, ownerId, isOwner: false };
      const p = await mkProduct({ stock: 50 });
      const from = new Date(Date.now() - 60_000);
      await createPosSale(c, cart([{ productId: p.id, quantity: 2 }])); // 200.000 tiền mặt
      await createPosSale(c, cart([{ productId: p.id, quantity: 1 }], { cash: 0, transfer: 100_000 }));
      const gone = await createPosSale(c, cart([{ productId: p.id, quantity: 3 }]));
      await cancelPosSale(c, gone.sale.orderId, "nhập nhầm");
      const to = new Date(Date.now() + 60_000);

      const mine = await summarizePosSales(c, from, to);
      expect(mine).toMatchObject({
        saleCount: 2,
        cancelledCount: 1,
        revenue: 300_000,
        cash: 200_000,
        transfer: 100_000,
        debt: 0,
        collected: 0,
      });
      // Hóa đơn đã hủy liệt kê kèm lý do (docs mục 18.4 điểm 22).
      expect(mine.cancelled.map((x) => [x.orderId, x.total, x.cancelReason])).toEqual([[gone.sale.orderId, 300_000, "nhập nhầm"]]);
      const whole = await summarizePosSales(owner, from, to);
      expect(whole.revenue).toBeGreaterThanOrEqual(300_000);
      expect(await summarizePosSales(staffB, new Date(Date.now() + 3_600_000), new Date(Date.now() + 7_200_000))).toEqual({
        saleCount: 0,
        cancelledCount: 0,
        revenue: 0,
        cash: 0,
        transfer: 0,
        debt: 0,
        collected: 0,
        cancelled: [],
      });
    });
  });
});
