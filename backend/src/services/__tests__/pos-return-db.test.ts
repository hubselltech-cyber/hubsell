// ============================================================
// BÁN TẠI QUẦY — TRẢ HÀNG trên DATABASE dev (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26).
// Mỗi ca ứng với một rủi ro: trả tiền nhiều hơn khách đã trả, cộng tồn hai lần khi bấm đúp, hai máy cùng trả món
// cuối, trả hàng làm lệch sổ nợ, Lãi/Lỗ không nhận phần trả, hủy chồng lên trả hàng, người bán trả hộ hóa đơn của
// người khác. Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReturnStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PNL_INCLUDE, computePnlRow } from "../../lib/pnl-formula";
import type { PosSaleInput } from "../../lib/pos-totals";
import type { PosReturnInput } from "../../lib/pos-return";
import { ensurePosChannel } from "../pos-channel";
import { createRootLocationTx } from "../stock-ledger";
import { auditCustomerDebt, collectDebt, createCustomer, getCustomer, recordDebtDoc } from "../customer-debt";
import { PosError, cancelPosSale, createPosSale, getPosSale, summarizePosSales, type PosActor, type PosSaleView } from "../pos-sale";
import { createPosReturn, listSaleReturns, returnDeniedReason, summarizePosReturns } from "../pos-return";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pos_returns" LIMIT 1`;
    await prisma.$queryRaw`SELECT "returnedAmount" FROM "pos_sales" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-POSRET-${Date.now()}`;

describe.skipIf(!dbReady)("Bán tại quầy — trả hàng", () => {
  let ownerId = "";
  let locOwnerId = "";
  let staffAId = "";
  let staffBId = "";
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
  const mkProduct = async (opts: { stock: number; price?: number; cost?: number; userId?: string }) => {
    seq += 1;
    return prisma.product.create({
      data: {
        userId: opts.userId ?? ownerId,
        skuCode: `${TAG}-${seq}`,
        productName: `TEST Hàng trả ${seq}`,
        sellingPrice: opts.price ?? 100_000,
        costPrice: opts.cost ?? 60_000,
        quantityInStock: opts.stock,
      },
    });
  };
  const stockOf = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id }, select: { quantityInStock: true } })).quantityInStock;

  const cart = (lines: { productId: string; quantity: number; price?: number }[], over: Partial<PosSaleInput> = {}): PosSaleInput => {
    const full = lines.map((l) => ({ productId: l.productId, quantity: l.quantity, price: l.price ?? 100_000, priceEdited: false }));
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

  /** Phiếu trả theo mã sản phẩm (đổi sang mã dòng của hóa đơn). */
  const ret = (
    sale: PosSaleView,
    lines: { productId: string; quantity: number }[],
    money: { goods: number; refund: number },
    over: Partial<PosReturnInput> = {}
  ): PosReturnInput => ({
    clientRef: randomUUID(),
    lines: lines.map((l) => ({ orderItemId: sale.lines.find((x) => x.productId === l.productId)!.orderItemId, quantity: l.quantity })),
    reason: "khách đổi ý",
    refundMethod: "CASH",
    expectedGoodsValue: money.goods,
    expectedRefund: money.refund,
    ...over,
  });

  const codeOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return "OK";
    } catch (err) {
      if (err instanceof PosError) return err.code;
      throw err;
    }
  };
  const pnlOf = async (orderId: string) => computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: PNL_INCLUDE }));
  const moneyOf = async (orderId: string) =>
    (await prisma.posPayment.findMany({ where: { saleOrderId: orderId }, orderBy: { createdAt: "asc" } })).map((p) => [p.kind, p.method, Number(p.amount)]);

  beforeAll(async () => {
    ownerId = await mkUser("chu");
    staffAId = await mkUser("thu-ngan-a", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    staffBId = await mkUser("thu-ngan-b", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    owner = { userId: ownerId, ownerId, isOwner: true };
    staffA = { userId: staffAId, ownerId, isOwner: false };
    staffB = { userId: staffBId, ownerId, isOwner: false };
  });

  afterAll(async () => {
    for (const uid of [ownerId, locOwnerId]) {
      if (!uid) continue;
      await prisma.customerDebtAllocation.deleteMany({ where: { ownerId: uid } });
      await prisma.customerDebtEntry.deleteMany({ where: { ownerId: uid } });
      await prisma.customer.deleteMany({ where: { ownerId: uid } });
      await prisma.posReturn.deleteMany({ where: { ownerId: uid } });
      await prisma.posPayment.deleteMany({ where: { ownerId: uid } });
      await prisma.posSale.deleteMany({ where: { ownerId: uid } });
      await prisma.order.deleteMany({ where: { channel: { userId: uid } } });
      await prisma.channel.deleteMany({ where: { userId: uid } });
      await prisma.product.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { ownerId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
  });

  describe("trả một phần rồi trả hết", () => {
    it("hóa đơn có giảm giá: tiền trả = phần khách thực trả; tồn về; Lãi/Lỗ thành đơn trả một phần đã thu hồi vốn; trả nốt thì về 0", async () => {
      const a = await mkProduct({ stock: 10, price: 100_000, cost: 60_000 });
      const b = await mkProduct({ stock: 5, price: 50_000, cost: 20_000 });
      // Tiền hàng 250k, giảm 25k → 225k. Dòng a (2 cái) gánh 20k → mỗi cái 90k; dòng b gánh 5k → 45k.
      const { sale } = await createPosSale(staffA, cart([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1, price: 50_000 }], { discount: 25_000 }));
      expect(sale).toMatchObject({ total: 225_000, returnedAmount: 0, returnedQuantity: 0, paidNet: 225_000 });
      expect(await stockOf(a.id)).toBe(8);

      const first = await createPosReturn(staffA, sale.orderId, ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 90_000, refund: 90_000 }));
      expect(first.replayed).toBe(false);
      expect(first.ret.code).toMatch(/^TH-\d{6}-[2-9A-Z]{5}$/);
      expect(first.ret).toMatchObject({
        saleOrderId: sale.orderId,
        goodsValue: 90_000,
        debtReduced: 0,
        refundCash: 90_000,
        refundTransfer: 0,
        notRefunded: 0,
        totalQuantity: 1,
        reason: "khách đổi ý",
        createdById: staffAId,
        createdByName: "TEST thu-ngan-a",
      });
      expect(first.ret.lines).toEqual([expect.objectContaining({ skuCode: a.skuCode, quantity: 1, amount: 90_000, restocked: true })]);
      expect(first.sale).toMatchObject({ returnedAmount: 90_000, returnedQuantity: 1, paidNet: 135_000, cancelledAt: null });
      expect(first.sale.lines.find((l) => l.productId === a.id)).toMatchObject({ quantity: 2, returnedQuantity: 1 });
      // R23: không lộ giá vốn.
      expect(JSON.stringify(first)).not.toMatch(/cost/i);

      // Kho: cộng đúng 1, nhật ký loại riêng, ghi người làm.
      expect(await stockOf(a.id)).toBe(9);
      expect(await stockOf(b.id)).toBe(4);
      const back = await prisma.inventoryLog.findMany({ where: { orderId: sale.orderId, changeQuantity: { gt: 0 } } });
      expect(back.map((l) => [l.productId, l.changeQuantity, l.kind, l.actorId])).toEqual([[a.id, 1, "COUNTER_RETURN", staffAId]]);
      expect(back[0].reason).toBe(`Khách trả hàng tại quầy — phiếu ${first.ret.code}, hóa đơn ${sale.code}`);

      // Đơn: vẫn là đơn đã giao, KHÔNG thành đơn hoàn chờ về, không ghi mốc "đã cộng lại toàn bộ".
      const order = await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, include: { items: true } });
      expect(order).toMatchObject({ shippingStatus: ShippingStatus.DELIVERED, returnStatus: ReturnStatus.NONE, isSettled: true, stockRestoredAt: null });
      expect([Number(order.refundedAmount), Number(order.actualPayout), Number(order.totalAmount)]).toEqual([90_000, 135_000, 225_000]);
      expect(order.items.find((i) => i.productId === a.id)).toMatchObject({ returnedQuantity: 1, returnRestocked: true });
      expect(order.items.find((i) => i.productId === b.id)).toMatchObject({ returnedQuantity: 0, returnRestocked: false });

      // Tiền: thêm MỘT dòng âm, không sửa dòng cũ.
      expect(await moneyOf(sale.orderId)).toEqual([
        ["SALE", "CASH", 225_000],
        ["REFUND", "CASH", -90_000],
      ]);

      // Lãi/Lỗ: doanh thu còn 135k, giá vốn còn 1 cái a + 1 cái b.
      expect(await pnlOf(sale.orderId)).toMatchObject({
        actualRevenue: 225_000,
        refundedAmount: 90_000,
        netRevenue: 135_000,
        platformRevenue: 135_000,
        costSnapshot: 60_000 + 20_000,
        recoveredCost: 60_000,
        profitAfterTax: 135_000 - 80_000,
        returnType: "PARTIAL_RETURN",
        returnedQuantity: 1,
      });

      // Trả nốt bằng chuyển khoản: tổng tiền trả đúng bằng tổng hóa đơn.
      const second = await createPosReturn(
        owner,
        sale.orderId,
        ret(first.sale, [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }], { goods: 135_000, refund: 135_000 }, { refundMethod: "TRANSFER" })
      );
      expect(second.ret).toMatchObject({ goodsValue: 135_000, refundCash: 0, refundTransfer: 135_000, totalQuantity: 2 });
      expect(second.sale).toMatchObject({ returnedAmount: 225_000, returnedQuantity: 3, paidNet: 0 });
      expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([10, 5]);
      const money = await prisma.posPayment.aggregate({ where: { saleOrderId: sale.orderId }, _sum: { amount: true } });
      expect(Number(money._sum.amount)).toBe(0);
      expect(await pnlOf(sale.orderId)).toMatchObject({
        refundedAmount: 225_000,
        netRevenue: 0,
        platformRevenue: 0,
        costSnapshot: 0,
        profitAfterTax: 0,
        returnType: "FULL_RETURN",
      });

      // Hết hàng để trả.
      expect(await codeOf(createPosReturn(owner, sale.orderId, ret(second.sale, [{ productId: a.id, quantity: 1 }], { goods: 90_000, refund: 90_000 })))).toBe("OVER_QUANTITY");
      expect((await listSaleReturns(owner, sale.orderId)).map((r) => r.code)).toEqual([first.ret.code, second.ret.code]);
    });

    it("hóa đơn quầy đã xuất hóa đơn điện tử: bản chi tiết báo số hóa đơn (để màn nhắc điều chỉnh); lượt lỗi / hóa đơn điều chỉnh không tính", async () => {
      const p = await mkProduct({ stock: 5 });
      const { sale } = await createPosSale(owner, cart([{ productId: p.id, quantity: 2 }]));
      expect(sale.eInvoice).toBeNull();
      const log = (status: "ISSUED" | "FAILED", extra: Record<string, unknown> = {}) =>
        prisma.invoiceLog.create({ data: { ownerId, orderId: sale.orderId, orderCode: sale.code, provider: "MISA", status, ...extra } });
      await log("FAILED");
      expect((await getPosSale(owner, sale.orderId))?.eInvoice).toBeNull();
      const issued = await log("ISSUED", { invoiceNo: "00000123", invoiceSeries: "1C26TAA", issuedAt: new Date("2026-12-03T03:00:00.000Z") });
      await log("ISSUED", { invoiceNo: "00000124", invoiceSeries: "1C26TAA", adjustmentForLogId: issued.id });
      expect((await getPosSale(owner, sale.orderId))?.eInvoice).toEqual({
        invoiceNo: "00000123",
        invoiceSeries: "1C26TAA",
        issuedAt: new Date("2026-12-03T03:00:00.000Z"),
      });
      // Trả hàng vẫn làm được (chỉ nhắc, không chặn) và bản trả về sau khi trả vẫn mang lời nhắc.
      const done = await createPosReturn(owner, sale.orderId, ret(sale, [{ productId: p.id, quantity: 1 }], { goods: 100_000, refund: 100_000 }));
      expect(done.sale.eInvoice?.invoiceNo).toBe("00000123");
    });

    it("trả từng cái của dòng 3 cái giá lẻ: ba lần cộng lại đúng giá trị dòng", async () => {
      const a = await mkProduct({ stock: 10, price: 33_333 });
      const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 3, price: 33_333 }], { discount: 9_999 }));
      expect(sale.total).toBe(90_000);
      let view = sale;
      const amounts: number[] = [];
      for (const goods of [30_000, 30_000, 30_000]) {
        const r = await createPosReturn(owner, sale.orderId, ret(view, [{ productId: a.id, quantity: 1 }], { goods, refund: goods }));
        amounts.push(r.ret.goodsValue);
        view = r.sale;
      }
      expect(amounts.reduce((s, v) => s + v, 0)).toBe(90_000);
      expect(view).toMatchObject({ returnedAmount: 90_000, returnedQuantity: 3 });
      expect(await stockOf(a.id)).toBe(10);
    });
  });

  describe("chốt chặn", () => {
    it("gửi lại cùng mã chống trùng (lần lượt và CÙNG LÚC) chỉ ra MỘT phiếu, cộng tồn MỘT lần, trả tiền MỘT lần", async () => {
      const a = await mkProduct({ stock: 10 });
      const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 4 }]));
      const input = ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 });
      const burst = await Promise.all(Array.from({ length: 5 }, () => createPosReturn(owner, sale.orderId, input)));
      expect(new Set(burst.map((r) => r.ret.id)).size).toBe(1);
      expect(burst.filter((r) => !r.replayed)).toHaveLength(1);
      const again = await createPosReturn(owner, sale.orderId, input);
      expect(again.replayed).toBe(true);
      expect(await stockOf(a.id)).toBe(7);
      expect(await prisma.posReturn.count({ where: { saleOrderId: sale.orderId } })).toBe(1);
      expect(await moneyOf(sale.orderId)).toEqual([
        ["SALE", "CASH", 400_000],
        ["REFUND", "CASH", -100_000],
      ]);
    });

    it("hai máy cùng trả MÓN CUỐI bằng hai phiếu khác nhau: đúng một phiếu được ghi", async () => {
      const a = await mkProduct({ stock: 10 });
      const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 1 }]));
      const results = await Promise.all(
        [0, 1].map(() => codeOf(createPosReturn(owner, sale.orderId, ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 }))))
      );
      expect(results.sort()).toEqual(["OK", "OVER_QUANTITY"]);
      expect(await stockOf(a.id)).toBe(10);
      expect(await prisma.posReturn.count({ where: { saleOrderId: sale.orderId } })).toBe(1);
    });

    it("số trên màn hình lệch số máy chủ (giá trị hàng / tiền trả lại), dòng lạ → từ chối, KHÔNG ghi gì", async () => {
      const a = await mkProduct({ stock: 10 });
      const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 2 }]));
      const line = [{ productId: a.id, quantity: 1 }];
      expect(await codeOf(createPosReturn(owner, sale.orderId, ret(sale, line, { goods: 99_000, refund: 99_000 })))).toBe("RETURN_VALUE_MISMATCH");
      expect(await codeOf(createPosReturn(owner, sale.orderId, ret(sale, line, { goods: 100_000, refund: 50_000 })))).toBe("REFUND_MISMATCH");
      expect(
        await codeOf(createPosReturn(owner, sale.orderId, { ...ret(sale, line, { goods: 100_000, refund: 100_000 }), lines: [{ orderItemId: "khong-co", quantity: 1 }] }))
      ).toBe("UNKNOWN_LINE");
      expect(await codeOf(createPosReturn(owner, "khong-co", ret(sale, line, { goods: 100_000, refund: 100_000 })))).toBe("NOT_FOUND");
      expect(await stockOf(a.id)).toBe(8);
      expect(await prisma.posReturn.count({ where: { saleOrderId: sale.orderId } })).toBe(0);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, include: { items: true } });
      expect([Number(order.refundedAmount), Number(order.actualPayout), order.items[0].returnedQuantity]).toEqual([0, 200_000, 0]);
      expect(await prisma.inventoryLog.count({ where: { orderId: sale.orderId, changeQuantity: { gt: 0 } } })).toBe(0);
    });

    it("hóa đơn đã hủy không trả hàng được; hóa đơn đã có trả hàng không hủy được", async () => {
      const a = await mkProduct({ stock: 10 });
      const cancelled = (await createPosSale(owner, cart([{ productId: a.id, quantity: 2 }]))).sale;
      await cancelPosSale(owner, cancelled.orderId, "lập nhầm");
      expect(await codeOf(createPosReturn(owner, cancelled.orderId, ret(cancelled, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 })))).toBe("SALE_CANCELLED");
      expect(await stockOf(a.id)).toBe(10);

      const kept = (await createPosSale(owner, cart([{ productId: a.id, quantity: 2 }]))).sale;
      await createPosReturn(owner, kept.orderId, ret(kept, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 }));
      expect(await codeOf(cancelPosSale(owner, kept.orderId, "muốn hủy"))).toBe("HAS_RETURNS");
      // Từ chối hủy không được để lại dấu vết: tồn vẫn 9, hóa đơn vẫn còn hiệu lực.
      expect(await stockOf(a.id)).toBe(9);
      expect((await getPosSale(owner, kept.orderId))?.cancelledAt).toBeNull();
    });

    it("quyền: người bán chỉ nhận trả hóa đơn CỦA MÌNH trong ngày; chủ shop nhận được hết", async () => {
      const a = await mkProduct({ stock: 10 });
      const { sale } = await createPosSale(staffA, cart([{ productId: a.id, quantity: 3 }]));
      const one = (v: PosSaleView) => ret(v, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 });
      expect(await codeOf(createPosReturn(staffB, sale.orderId, one(sale)))).toBe("RETURN_FORBIDDEN");
      expect(await codeOf(createPosReturn(staffA, sale.orderId, one(sale)))).toBe("OK");
      // Người bán khác không đọc được phiếu trả của hóa đơn này.
      expect(await listSaleReturns(staffB, sale.orderId)).toEqual([]);
      expect(await listSaleReturns(staffA, sale.orderId)).toHaveLength(1);

      await prisma.posSale.update({ where: { orderId: sale.orderId }, data: { createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) } });
      const old = (await getPosSale(owner, sale.orderId))!;
      expect(await codeOf(createPosReturn(staffA, sale.orderId, one(old)))).toBe("RETURN_FORBIDDEN");
      expect(await codeOf(createPosReturn(owner, sale.orderId, one(old)))).toBe("OK");
      expect(await stockOf(a.id)).toBe(9);
    });

    it("luật quyền (thuần): mốc ngày tính theo giờ Việt Nam", () => {
      const sale = { cashierId: "a", createdAt: new Date("2026-12-03T16:30:00Z") }; // 23:30 ngày 03/12 giờ VN
      const seller: PosActor = { userId: "a", ownerId: "o", isOwner: false };
      expect(returnDeniedReason(seller, sale, new Date("2026-12-03T16:59:00Z"))).toBeNull();
      expect(returnDeniedReason(seller, sale, new Date("2026-12-03T17:01:00Z"))).toMatch(/ngày trước/);
      expect(returnDeniedReason({ ...seller, userId: "b" }, sale, new Date("2026-12-03T16:59:00Z"))).toMatch(/người lập/);
      expect(returnDeniedReason({ ...seller, isOwner: true, userId: "o" }, sale, new Date("2027-01-01T00:00:00Z"))).toBeNull();
    });
  });

  describe("hóa đơn bán nợ", () => {
    const debtSale = async (productId: string, quantity: number, paid: number) => {
      const customer = await createCustomer(owner, { name: `TEST Khách trả hàng ${++seq}`, phone: null, note: null });
      const total = quantity * 100_000;
      const { sale } = await createPosSale(owner, cart([{ productId, quantity }], { customerId: customer.id, cash: paid, expectedDebt: total - paid }));
      return { customer, sale };
    };
    const balanceOf = async (customerId: string) => (await getCustomer(ownerId, customerId))!.debtBalance;

    it("trả hàng trừ NỢ CÒN LẠI của chính hóa đơn trước; hết nợ mới trả tiền; sổ nợ vẫn khớp", async () => {
      const a = await mkProduct({ stock: 10 });
      const { customer, sale } = await debtSale(a.id, 3, 100_000); // tổng 300k, trả 100k, nợ 200k
      expect(sale).toMatchObject({ debtAmount: 200_000, debtRemaining: 200_000, paidNet: 100_000 });

      const first = await createPosReturn(owner, sale.orderId, ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 0 }));
      expect(first.ret).toMatchObject({ goodsValue: 100_000, debtReduced: 100_000, refundCash: 0, refundTransfer: 0, notRefunded: 0 });
      expect(first.sale).toMatchObject({ debtRemaining: 100_000, paidNet: 100_000 });
      expect(await balanceOf(customer.id)).toBe(100_000);
      expect(await moneyOf(sale.orderId)).toEqual([["SALE", "CASH", 100_000]]);

      // Trả nốt 2 cái (200k): xóa 100k nợ còn lại, trả lại đúng 100k khách đã trả.
      const second = await createPosReturn(owner, sale.orderId, ret(first.sale, [{ productId: a.id, quantity: 2 }], { goods: 200_000, refund: 100_000 }));
      expect(second.ret).toMatchObject({ debtReduced: 100_000, refundCash: 100_000, notRefunded: 0 });
      expect(second.sale).toMatchObject({ debtRemaining: 0, paidNet: 0, returnedAmount: 300_000 });
      expect(await balanceOf(customer.id)).toBe(0);
      expect(await auditCustomerDebt(ownerId, customer.id)).toMatchObject({ ok: true, balance: 0 });

      const kinds = (await prisma.customerDebtEntry.findMany({ where: { customerId: customer.id }, orderBy: { createdAt: "asc" } })).map((e) => [e.kind, Number(e.amount)]);
      expect(kinds).toEqual([
        ["SALE", 200_000],
        ["SALE_RETURN", -100_000],
        ["SALE_RETURN", -100_000],
      ]);
    });

    it("đã thu nợ một phần rồi mới trả hàng: tiền thu nợ cũng tính là tiền khách đã trả", async () => {
      const a = await mkProduct({ stock: 10 });
      const { customer, sale } = await debtSale(a.id, 3, 0); // nợ cả 300k
      await collectDebt(owner, customer.id, { amount: 250_000, method: "TRANSFER", note: null, clientRef: null });
      const now = (await getPosSale(owner, sale.orderId))!;
      expect(now).toMatchObject({ debtRemaining: 50_000, debtCollected: 250_000, paidNet: 250_000 });
      // Trả 2 cái (200k): xóa 50k nợ, trả lại 150k.
      const r = await createPosReturn(owner, sale.orderId, ret(now, [{ productId: a.id, quantity: 2 }], { goods: 200_000, refund: 150_000 }));
      expect(r.ret).toMatchObject({ debtReduced: 50_000, refundCash: 150_000, notRefunded: 0 });
      expect(r.sale).toMatchObject({ debtRemaining: 0, paidNet: 100_000 });
      expect(await balanceOf(customer.id)).toBe(0);
      expect(await auditCustomerDebt(ownerId, customer.id)).toMatchObject({ ok: true });
    });

    it("nợ của hóa đơn đã được điều chỉnh giảm (không có tiền): trả hàng KHÔNG trả lại quá số khách đã trả", async () => {
      const a = await mkProduct({ stock: 10 });
      const { customer, sale } = await debtSale(a.id, 2, 0); // nợ cả 200k
      await recordDebtDoc(owner, customer.id, { kind: "ADJUST", amount: -200_000, note: "xóa nợ", occurredAt: new Date(), clientRef: null });
      const now = (await getPosSale(owner, sale.orderId))!;
      expect(now).toMatchObject({ debtRemaining: 0, paidNet: 0 });
      // Màn hình đòi trả 100k tiền → máy chủ từ chối; đúng số là 0.
      expect(await codeOf(createPosReturn(owner, sale.orderId, ret(now, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 })))).toBe("REFUND_MISMATCH");
      const r = await createPosReturn(owner, sale.orderId, ret(now, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 0 }));
      expect(r.ret).toMatchObject({ goodsValue: 100_000, debtReduced: 0, refundCash: 0, notRefunded: 100_000 });
      expect(await moneyOf(sale.orderId)).toEqual([]);
      expect(await stockOf(a.id)).toBe(9);
      expect(await auditCustomerDebt(ownerId, customer.id)).toMatchObject({ ok: true, balance: 0 });
    });

    it("thu nợ chen vào giữa lúc màn hình đang mở: số tiền trả lại đổi → từ chối, không trả nhầm", async () => {
      const a = await mkProduct({ stock: 10 });
      const { customer, sale } = await debtSale(a.id, 2, 0); // nợ cả 200k, màn hình thấy "trừ nợ 100k, trả 0đ"
      await collectDebt(owner, customer.id, { amount: 200_000, method: "CASH", note: null, clientRef: null });
      expect(await codeOf(createPosReturn(owner, sale.orderId, ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 0 })))).toBe("REFUND_MISMATCH");
      expect(await stockOf(a.id)).toBe(8);
      expect(await balanceOf(customer.id)).toBe(0);
    });
  });

  describe("kho và tổng kết", () => {
    it("shop dùng VỊ TRÍ kho: hàng trả về đúng vị trí đã trừ; nhiều phiếu trả cùng lúc trên hai sản phẩm chung không khóa chéo", async () => {
      locOwnerId = await mkUser("chu-co-vi-tri");
      const boss: PosActor = { userId: locOwnerId, ownerId: locOwnerId, isOwner: true };
      const p1 = await mkProduct({ stock: 20, userId: locOwnerId });
      const p2 = await mkProduct({ stock: 20, userId: locOwnerId });
      const root = await prisma.$transaction((tx) => createRootLocationTx(tx, locOwnerId));
      await ensurePosChannel(locOwnerId);
      const levelOf = async (productId: string) => (await prisma.productStockLevel.findFirstOrThrow({ where: { productId, locationId: root.id } })).quantity;

      const sales = await Promise.all(
        Array.from({ length: 6 }, (_, i) => {
          const lines = [{ productId: p1.id, quantity: 2 }, { productId: p2.id, quantity: 2 }];
          return createPosSale(boss, cart(i % 2 ? lines.reverse() : lines));
        })
      );
      expect([await levelOf(p1.id), await levelOf(p2.id)]).toEqual([8, 8]);
      const returns = await Promise.all(
        sales.map((s, i) => {
          const lines = [{ productId: p1.id, quantity: 1 }, { productId: p2.id, quantity: 1 }];
          return createPosReturn(boss, s.sale.orderId, ret(s.sale, i % 2 ? lines.reverse() : lines, { goods: 200_000, refund: 200_000 }));
        })
      );
      expect(returns.every((r) => !r.replayed)).toBe(true);
      expect([await stockOf(p1.id), await stockOf(p2.id)]).toEqual([14, 14]);
      expect([await levelOf(p1.id), await levelOf(p2.id)]).toEqual([14, 14]);
      const back = await prisma.inventoryLog.findMany({ where: { orderId: { in: sales.map((s) => s.sale.orderId) }, kind: "COUNTER_RETURN" } });
      expect(back).toHaveLength(12);
      expect(back.every((l) => l.locationId === root.id && l.changeQuantity === 1)).toBe(true);
    });

    it("sản phẩm đã bị xóa khỏi Tổng kho: vẫn nhận trả và trả tiền, không cộng tồn, Lãi/Lỗ không thu hồi vốn dòng đó", async () => {
      const a = await mkProduct({ stock: 10, cost: 60_000 });
      const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 2 }]));
      await prisma.product.delete({ where: { id: a.id } });
      const now = (await getPosSale(owner, sale.orderId))!;
      expect(now.lines[0].productId).toBeNull();
      const r = await createPosReturn(owner, sale.orderId, {
        ...ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 }),
      });
      expect(r.ret.lines[0]).toMatchObject({ productId: null, restocked: false, quantity: 1, amount: 100_000 });
      const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: sale.orderId } });
      expect(item).toMatchObject({ returnedQuantity: 1, returnRestocked: false });
      expect(await pnlOf(sale.orderId)).toMatchObject({ platformRevenue: 100_000, costSnapshot: 120_000, recoveredCost: 0 });
    });

    it("tổng kết: phiếu trả theo người lập; tiền theo phương thức đã trừ phần trả lại", async () => {
      const a = await mkProduct({ stock: 10 });
      const from = new Date();
      const { sale } = await createPosSale(staffB, cart([{ productId: a.id, quantity: 2 }]));
      await createPosReturn(staffB, sale.orderId, ret(sale, [{ productId: a.id, quantity: 1 }], { goods: 100_000, refund: 100_000 }));
      const to = new Date(Date.now() + 1000);
      expect(await summarizePosReturns(staffB, from, to)).toEqual({ count: 1, goodsValue: 100_000, refundCash: 100_000, refundTransfer: 0, debtReduced: 0 });
      expect((await summarizePosReturns(staffA, from, to)).count).toBe(0);
      expect((await summarizePosReturns(owner, from, to)).count).toBe(1);
      expect(await summarizePosSales(staffB, from, to)).toMatchObject({ saleCount: 1, revenue: 200_000, cash: 100_000, transfer: 0 });
    });
  });
});
