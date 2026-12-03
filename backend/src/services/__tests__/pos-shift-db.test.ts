// ============================================================
// BÁN TẠI QUẦY — CA BÁN HÀNG trên DATABASE dev (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27).
// Rủi ro: hai ca mở cùng lúc cho một người, tiền của người khác / của ca trước lọt vào ca này, kết ca theo một con số
// đã cũ, kết ca hai lần ghi đè số đã chốt, người bán xem / kết ca của người khác.
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import type { PosSaleInput } from "../../lib/pos-totals";
import { PosError, cancelPosSale, createPosSale, type PosActor } from "../pos-sale";
import { createPosReturn } from "../pos-return";
import { closeShift, getCurrentShift, listShifts, openShift } from "../pos-shift";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pos_shifts" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-POSSHIFT-${Date.now()}`;

describe.skipIf(!dbReady)("Bán tại quầy — ca bán hàng", () => {
  let ownerId = "";
  let staffAId = "";
  let staffBId = "";
  let owner: PosActor;
  let staffA: PosActor;
  let staffB: PosActor;
  let productId = "";

  const mkUser = async (tag: string, extra: Record<string, unknown> = {}) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${tag}@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
        select: { id: true },
      })
    ).id;

  const sell = (actor: PosActor, quantity: number, pay: { cash?: number; transfer?: number } = {}) => {
    const total = quantity * 100_000;
    const input: PosSaleInput = {
      clientSaleId: randomUUID(),
      lines: [{ productId, quantity, price: 100_000, priceEdited: false }],
      discount: 0,
      cash: pay.cash ?? (pay.transfer !== undefined ? total - pay.transfer : total),
      transfer: pay.transfer ?? 0,
      expectedTotal: total,
      allowOversell: false,
      note: null,
      customerId: null,
      expectedDebt: 0,
    };
    return createPosSale(actor, input);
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
    staffAId = await mkUser("thu-ngan-a", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    staffBId = await mkUser("thu-ngan-b", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    owner = { userId: ownerId, ownerId, isOwner: true };
    staffA = { userId: staffAId, ownerId, isOwner: false };
    staffB = { userId: staffBId, ownerId, isOwner: false };
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-1`, productName: "TEST Hàng ca", sellingPrice: 100_000, costPrice: 60_000, quantityInStock: 500 },
      })
    ).id;
  });

  afterAll(async () => {
    if (!ownerId) return;
    await prisma.posShift.deleteMany({ where: { ownerId } });
    await prisma.posReturn.deleteMany({ where: { ownerId } });
    await prisma.posPayment.deleteMany({ where: { ownerId } });
    await prisma.posSale.deleteMany({ where: { ownerId } });
    await prisma.order.deleteMany({ where: { channel: { userId: ownerId } } });
    await prisma.channel.deleteMany({ where: { userId: ownerId } });
    await prisma.product.deleteMany({ where: { userId: ownerId } });
    await prisma.user.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  });

  it("chưa mở ca thì không có ca; vẫn bán được; mở ca cùng lúc nhiều lượt chỉ ra MỘT ca", async () => {
    expect(await getCurrentShift(staffA)).toBeNull();
    // Hóa đơn lập TRƯỚC khi mở ca không được lọt vào ca.
    await sell(staffA, 1);
    await new Promise((r) => setTimeout(r, 15));

    const opened = await Promise.all(Array.from({ length: 4 }, () => openShift(staffA, { openingCash: 200_000 })));
    expect(new Set(opened.map((o) => o.shift.id)).size).toBe(1);
    expect(opened.filter((o) => !o.alreadyOpen)).toHaveLength(1);
    expect(await prisma.posShift.count({ where: { ownerId, cashierId: staffAId, closedAt: null } })).toBe(1);

    const now = (await getCurrentShift(staffA))!;
    expect(now).toMatchObject({
      cashierId: staffAId,
      cashierName: "TEST thu-ngan-a",
      openingCash: 200_000,
      closedAt: null,
      cashIn: 0,
      cashRefund: 0,
      transferNet: 0,
      saleCount: 0,
      expectedCash: 200_000,
      countedCash: null,
      difference: null,
    });
  });

  it("số sống của ca: chỉ tiền do CHÍNH người bán ghi trong ca; hủy và trả hàng trừ đúng phương thức", async () => {
    const s1 = (await sell(staffA, 3)).sale; // tiền mặt 300k
    await sell(staffA, 2, { transfer: 200_000 }); // chuyển khoản 200k
    const s3 = (await sell(staffA, 1)).sale; // tiền mặt 100k rồi hủy
    await cancelPosSale(staffA, s3.orderId, "lập nhầm");
    await createPosReturn(staffA, s1.orderId, {
      clientRef: randomUUID(),
      lines: [{ orderItemId: s1.lines[0].orderItemId, quantity: 1 }],
      reason: "khách trả",
      refundMethod: "CASH",
      expectedGoodsValue: 100_000,
      expectedRefund: 100_000,
    });
    // Người bán khác và chủ shop bán trong cùng lúc — không thuộc ca của A.
    await sell(staffB, 5);
    await sell(owner, 7);

    expect(await getCurrentShift(staffA)).toMatchObject({
      cashIn: 400_000, // 300k + 100k (hóa đơn sau đó bị hủy vẫn là tiền đã vào két)
      cashRefund: 200_000, // trả lại do hủy 100k + trả hàng 100k
      transferNet: 200_000,
      saleCount: 2, // không tính hóa đơn đã hủy
      expectedCash: 200_000 + 400_000 - 200_000,
    });
    expect(await getCurrentShift(staffB)).toBeNull();
  });

  it("kết ca: số trên màn hình đã cũ → từ chối kèm số mới; đúng số → chốt, chênh lệch đúng dấu; kết lần hai không ghi đè", async () => {
    const shift = (await getCurrentShift(staffA))!;
    // Màn hình đang hiện 400k (chưa khai tiền lấy ra) nhưng người bán khai lấy ra 150k → số theo sổ phải là 250k.
    expect(await codeOf(closeShift(staffA, shift.id, { countedCash: 250_000, cashOut: 150_000, note: null, expectedCash: 400_000 }))).toBe("EXPECTED_CHANGED");
    // Có hóa đơn mới chen vào sau khi mở hộp kết ca.
    await sell(staffA, 1);
    expect(await codeOf(closeShift(staffA, shift.id, { countedCash: 250_000, cashOut: 150_000, note: null, expectedCash: 250_000 }))).toBe("EXPECTED_CHANGED");
    expect((await getCurrentShift(staffA))?.closedAt).toBeNull();

    // Người bán khác không kết được ca của A.
    expect(await codeOf(closeShift(staffB, shift.id, { countedCash: 0, cashOut: 0, note: null, expectedCash: 0 }))).toBe("SHIFT_FORBIDDEN");
    expect(await codeOf(closeShift(staffA, "khong-co", { countedCash: 0, cashOut: 0, note: null, expectedCash: 0 }))).toBe("NOT_FOUND");

    const closed = await closeShift(staffA, shift.id, { countedCash: 340_000, cashOut: 150_000, note: "thiếu 10k tiền lẻ", expectedCash: 350_000 });
    expect(closed.alreadyClosed).toBe(false);
    expect(closed.shift).toMatchObject({
      openingCash: 200_000,
      cashIn: 500_000,
      cashRefund: 200_000,
      transferNet: 200_000,
      saleCount: 3,
      cashOut: 150_000,
      expectedCash: 350_000,
      countedCash: 340_000,
      difference: -10_000,
      note: "thiếu 10k tiền lẻ",
      closedByName: "TEST thu-ngan-a",
    });
    expect(closed.shift.closedAt).not.toBeNull();

    // Kết lần hai (bấm đúp) với số khác: trả ca đã chốt, không đổi gì.
    const again = await closeShift(staffA, shift.id, { countedCash: 1, cashOut: 0, note: "khác", expectedCash: 999 });
    expect(again.alreadyClosed).toBe(true);
    expect(again.shift).toMatchObject({ countedCash: 340_000, difference: -10_000, note: "thiếu 10k tiền lẻ" });

    // Bán sau khi kết ca không đổi số đã chốt; không còn ca mở; mở ca mới bắt đầu từ 0.
    await sell(staffA, 4);
    expect(await getCurrentShift(staffA)).toBeNull();
    const next = await openShift(staffA, { openingCash: 0 });
    expect(next.alreadyOpen).toBe(false);
    expect(next.shift).toMatchObject({ cashIn: 0, saleCount: 0, expectedCash: 0 });
    expect((await prisma.posShift.findUniqueOrThrow({ where: { id: shift.id } })).cashIn?.toString()).toBe("500000");
  });

  it("danh sách ca: người bán chỉ thấy ca của mình; chủ shop thấy hết và kết hộ được; phân trang có tổng", async () => {
    await openShift(staffB, { openingCash: 50_000 });
    await sell(staffB, 2);

    const mine = await listShifts(staffA, { page: 1, pageSize: 20 });
    expect(mine.total).toBe(2);
    expect(mine.shifts.every((s) => s.cashierId === staffAId)).toBe(true);
    // Mới nhất trước: ca đang mở rồi tới ca đã kết.
    expect(mine.shifts.map((s) => s.closedAt === null)).toEqual([true, false]);

    const all = await listShifts(owner, { page: 1, pageSize: 20 });
    expect(all).toMatchObject({ total: 3, page: 1, pageCount: 1, totalCapped: false });
    const openB = all.shifts.find((s) => s.cashierId === staffBId)!;
    expect(openB).toMatchObject({ closedAt: null, openingCash: 50_000, cashIn: 200_000, expectedCash: 250_000 });

    const byOwner = await closeShift(owner, openB.id, { countedCash: 250_000, cashOut: 0, note: null, expectedCash: 250_000 });
    expect(byOwner.shift).toMatchObject({ difference: 0, closedByName: "TEST chu", cashierName: "TEST thu-ngan-b" });

    const paged = await listShifts(owner, { page: 9, pageSize: 20 });
    expect(paged.page).toBe(1);
  });
});
