// ============================================================
// CÔNG NỢ KHÁCH HÀNG — sổ nợ trên DATABASE dev (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 17 R16–R18 + 24).
// Mỗi ca ứng với một rủi ro: tổng nợ lệch chi tiết (R18), thu nợ ghi hai lần (R17), doanh thu sai với đơn trả thiếu (R3),
// bấm đúp, hai quầy thu nợ cùng lúc, hủy hóa đơn đã thu nợ một phần, hủy lần thu nhầm.
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { PNL_INCLUDE, computePnlRow } from "../../lib/pnl-formula";
import type { PosSaleInput } from "../../lib/pos-totals";
import {
  DEBT_KIND,
  DebtError,
  auditCustomerDebt,
  collectDebt,
  createCustomer,
  getCustomer,
  listCustomers,
  listDebtEntries,
  customerDebtTotals,
  recordDebtDoc,
  searchCustomers,
  updateCustomer,
  voidDebtPayment,
  voidDeniedReason,
  type DebtActor,
} from "../customer-debt";
import { PosError, cancelPosSale, createPosSale, getPosSale, getPosSaleCopy, summarizePosSales, type PosActor } from "../pos-sale";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "customer_debt_entries" LIMIT 1`;
    await prisma.$queryRaw`SELECT "debtEntryId" FROM "pos_payments" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-DEBT-${Date.now()}`;

describe.skipIf(!dbReady)("Công nợ khách hàng — sổ nợ", () => {
  let ownerId = "";
  let otherOwnerId = "";
  let staffId = "";
  let owner: DebtActor & PosActor;
  let staff: DebtActor & PosActor;
  let productId = "";

  const mkUser = async (tag: string, extra: Record<string, unknown> = {}) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${tag}@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
        select: { id: true },
      })
    ).id;

  let seq = 0;
  const mkCustomer = (name = "Khách") => {
    seq += 1;
    return createCustomer(owner, { name: `${name} ${seq}`, phone: null, note: null });
  };

  const codeOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return "OK";
    } catch (err) {
      if (err instanceof DebtError || err instanceof PosError) return err.code;
      throw err;
    }
  };

  const collect = (customerId: string, amount: number, over: Record<string, unknown> = {}, actor: DebtActor = owner) =>
    collectDebt(actor, customerId, { amount, method: "CASH", note: null, clientRef: null, ...over });
  const opening = (customerId: string, amount: number) =>
    recordDebtDoc(owner, customerId, { kind: "OPENING", amount, note: null, occurredAt: new Date(), clientRef: null });
  const adjust = (customerId: string, amount: number) =>
    recordDebtDoc(owner, customerId, { kind: "ADJUST", amount, note: "test", occurredAt: new Date(), clientRef: null });

  /** Giỏ một món 100.000 đ × quantity; khách trả `cash` tiền mặt, phần thiếu ghi nợ cho `customerId`. */
  const sale = (quantity: number, cash: number, customerId: string | null, over: Partial<PosSaleInput> = {}): PosSaleInput => {
    const total = quantity * 100_000;
    return {
      clientSaleId: randomUUID(),
      lines: [{ productId, quantity, price: 100_000, priceEdited: false }],
      discount: 0,
      cash,
      transfer: 0,
      expectedTotal: total,
      allowOversell: false,
      note: null,
      customerId,
      expectedDebt: customerId ? Math.max(0, total - cash) : 0,
      ...over,
    };
  };

  const moneyOf = async (where: Record<string, unknown>) =>
    Number((await prisma.posPayment.aggregate({ where: { ownerId, ...where }, _sum: { amount: true } }))._sum.amount ?? 0);

  beforeAll(async () => {
    ownerId = await mkUser("chu");
    otherOwnerId = await mkUser("chu-khac");
    staffId = await mkUser("thu-ngan", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    owner = { userId: ownerId, ownerId, isOwner: true };
    staff = { userId: staffId, ownerId, isOwner: false };
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-SP`, productName: "TEST Hàng bán nợ", sellingPrice: 100_000, costPrice: 60_000, quantityInStock: 1_000 },
      })
    ).id;
  });

  afterAll(async () => {
    for (const uid of [ownerId, otherOwnerId]) {
      if (!uid) continue;
      await prisma.customerDebtAllocation.deleteMany({ where: { ownerId: uid } });
      await prisma.customerDebtEntry.deleteMany({ where: { ownerId: uid } });
      await prisma.customer.deleteMany({ where: { ownerId: uid } });
      await prisma.posPayment.deleteMany({ where: { ownerId: uid } });
      await prisma.posSale.deleteMany({ where: { ownerId: uid } });
      await prisma.order.deleteMany({ where: { channel: { userId: uid } } });
      await prisma.channel.deleteMany({ where: { userId: uid } });
      await prisma.product.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { ownerId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
  });

  describe("khách hàng", () => {
    it("số điện thoại duy nhất trong một shop: trùng → PHONE_EXISTS kèm khách cũ; shop khác dùng lại được", async () => {
      const a = await createCustomer(owner, { name: "Chị Lan", phone: "0911000001", note: null });
      try {
        await createCustomer(owner, { name: "Lan khác", phone: "0911000001", note: null });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(DebtError);
        expect((err as DebtError).code).toBe("PHONE_EXISTS");
        expect(((err as DebtError).payload.customer as { id: string }).id).toBe(a.id);
      }
      const other = { userId: otherOwnerId, ownerId: otherOwnerId, isOwner: true };
      expect((await createCustomer(other, { name: "Lan shop khác", phone: "0911000001", note: null })).phone).toBe("0911000001");
      // Không có số điện thoại thì tạo bao nhiêu khách cũng được.
      await createCustomer(owner, { name: "Không số 1", phone: null, note: null });
      await createCustomer(owner, { name: "Không số 2", phone: null, note: null });
    });

    it("tìm theo từng từ trong tên và theo số điện thoại; không thấy khách của shop khác", async () => {
      await createCustomer(owner, { name: "Nguyễn Văn Tìm Kiếm", phone: "0911000777", note: null });
      expect((await searchCustomers(ownerId, "kiếm nguyễn")).map((c) => c.phone)).toContain("0911000777");
      expect((await searchCustomers(ownerId, "000777")).map((c) => c.name)).toContain("Nguyễn Văn Tìm Kiếm");
      expect(await searchCustomers(otherOwnerId, "Tìm Kiếm")).toHaveLength(0);
    });

    it("sửa khách: đổi sang số đã có → PHONE_EXISTS; khách của shop khác → NOT_FOUND", async () => {
      const a = await createCustomer(owner, { name: "Sửa A", phone: "0911000011", note: null });
      const b = await createCustomer(owner, { name: "Sửa B", phone: "0911000012", note: null });
      expect(await codeOf(updateCustomer(owner, b.id, { name: "Sửa B", phone: "0911000011", note: null }))).toBe("PHONE_EXISTS");
      expect((await updateCustomer(owner, a.id, { name: "Sửa A2", phone: null, note: "ghi chú" })).name).toBe("Sửa A2");
      const other = { userId: otherOwnerId, ownerId: otherOwnerId, isOwner: true };
      expect(await codeOf(updateCustomer(other, a.id, { name: "x", phone: null, note: null }))).toBe("NOT_FOUND");
    });
  });

  describe("sổ nợ — một nguồn số (R18)", () => {
    it("nợ đầu kỳ → thu một phần → thu hết: số dư, còn nợ từng chứng từ, số dư sau từng dòng đều khớp", async () => {
      const c = await mkCustomer();
      await opening(c.id, 1_000_000);
      await opening(c.id, 500_000);
      const r1 = await collect(c.id, 1_200_000);
      expect(r1.customer.debtBalance).toBe(300_000);
      expect(r1.entry.balanceAfter).toBe(300_000);

      const { entries } = await listDebtEntries(ownerId, c.id);
      // Mới nhất trước: [thu, đầu kỳ 500k, đầu kỳ 1tr]. Thu trừ chứng từ CŨ trước.
      expect(entries.map((e) => [e.kind, e.amount, e.remaining])).toEqual([
        [DEBT_KIND.PAYMENT, -1_200_000, 0],
        [DEBT_KIND.OPENING, 500_000, 300_000],
        [DEBT_KIND.OPENING, 1_000_000, 0],
      ]);
      await collect(c.id, 300_000, { method: "TRANSFER" });
      expect(await auditCustomerDebt(ownerId, c.id)).toEqual({ balance: 0, sumEntries: 0, sumRemaining: 0, ok: true });
      expect(await moneyOf({ customerId: c.id, kind: "COLLECT" })).toBe(1_500_000);
    });

    it("thu nhiều hơn nợ → OVER_BALANCE kèm số tối đa, không ghi gì", async () => {
      const c = await mkCustomer();
      await opening(c.id, 200_000);
      try {
        await collect(c.id, 200_001);
        expect.unreachable();
      } catch (err) {
        expect((err as DebtError).code).toBe("OVER_BALANCE");
        expect((err as DebtError).payload.maxAmount).toBe(200_000);
      }
      expect((await getCustomer(ownerId, c.id))!.debtBalance).toBe(200_000);
      expect(await moneyOf({ customerId: c.id })).toBe(0);
      expect(await codeOf(collect((await mkCustomer()).id, 1_000))).toBe("OVER_BALANCE");
    });

    it("điều chỉnh là chứng từ: tăng → thêm chứng từ còn nợ; giảm → trừ chứng từ cũ, KHÔNG sinh dòng tiền", async () => {
      const c = await mkCustomer();
      await opening(c.id, 300_000);
      await adjust(c.id, 100_000);
      await adjust(c.id, -350_000);
      const audit = await auditCustomerDebt(ownerId, c.id);
      expect(audit).toMatchObject({ balance: 50_000, ok: true });
      expect(await moneyOf({ customerId: c.id })).toBe(0);
      expect(await codeOf(adjust(c.id, -50_001))).toBe("OVER_BALANCE");
    });

    it("bấm đúp (cùng clientRef, tuần tự + song song) chỉ ghi MỘT lần thu", async () => {
      const c = await mkCustomer();
      await opening(c.id, 900_000);
      const ref = randomUUID();
      const first = await collect(c.id, 100_000, { clientRef: ref });
      const again = await collect(c.id, 100_000, { clientRef: ref });
      expect(again.replayed).toBe(true);
      expect(again.entry.id).toBe(first.entry.id);

      const ref2 = randomUUID();
      const burst = await Promise.all(Array.from({ length: 5 }, () => collect(c.id, 200_000, { clientRef: ref2 })));
      expect(new Set(burst.map((b) => b.entry.id)).size).toBe(1);
      expect(await auditCustomerDebt(ownerId, c.id)).toMatchObject({ balance: 600_000, ok: true });
      expect(await moneyOf({ customerId: c.id, kind: "COLLECT" })).toBe(300_000);
    });

    it("hai quầy thu nợ cùng lúc trên cùng khách: không thu quá nợ, sổ vẫn khớp", async () => {
      const c = await mkCustomer();
      await opening(c.id, 500_000);
      const results = await Promise.all(Array.from({ length: 8 }, () => codeOf(collect(c.id, 100_000))));
      expect(results.filter((r) => r === "OK")).toHaveLength(5);
      expect(results.filter((r) => r === "OVER_BALANCE")).toHaveLength(3);
      expect(await auditCustomerDebt(ownerId, c.id)).toEqual({ balance: 0, sumEntries: 0, sumRemaining: 0, ok: true });
    });

    it("50 phát sinh ngẫu nhiên (đầu kỳ, điều chỉnh ±, thu, hủy lần thu): số dư = Σ sổ = Σ còn nợ sau TỪNG bước", async () => {
      const c = await mkCustomer("Ngẫu nhiên");
      // Bộ sinh số cố định hạt giống — test đỏ thì chạy lại ra đúng chuỗi đó.
      let seed = 20261203;
      const rnd = (max: number) => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % max;
      };
      let expected = 0;
      const payments: string[] = [];
      for (let i = 0; i < 50; i++) {
        const roll = rnd(10);
        const amount = (rnd(20) + 1) * 10_000;
        if (roll < 3) {
          await opening(c.id, amount);
          expected += amount;
        } else if (roll < 5) {
          await adjust(c.id, amount);
          expected += amount;
        } else if (roll < 6) {
          const down = Math.min(amount, expected);
          if (down > 0) {
            await adjust(c.id, -down);
            expected -= down;
          }
        } else if (roll < 9) {
          const pay = Math.min(amount, expected);
          if (pay > 0) {
            payments.push((await collect(c.id, pay)).entry.id);
            expected -= pay;
          }
        } else if (payments.length > 0) {
          const id = payments.splice(rnd(payments.length), 1)[0];
          const before = (await getCustomer(ownerId, c.id))!.debtBalance;
          const after = (await voidDebtPayment(owner, id, "test hủy")).customer.debtBalance;
          expected += after - before;
          expect(after).toBeGreaterThan(before);
        }
        const audit = await auditCustomerDebt(ownerId, c.id);
        expect(audit, `bước ${i}`).toEqual({ balance: expected, sumEntries: expected, sumRemaining: expected, ok: true });
      }
      // Tiền thật trong sổ tiền = Σ các lần thu còn hiệu lực.
      const live = await prisma.customerDebtEntry.aggregate({
        where: { ownerId, customerId: c.id, kind: DEBT_KIND.PAYMENT, voidedAt: null },
        _sum: { amount: true },
      });
      expect(await moneyOf({ customerId: c.id })).toBe(-Number(live._sum.amount ?? 0));
    }, 60_000);
  });

  describe("hủy một lần thu nhầm", () => {
    it("trả còn nợ về đúng chứng từ, ghi dòng đảo + dòng tiền âm; hủy lần hai không ghi thêm", async () => {
      const c = await mkCustomer();
      await opening(c.id, 400_000);
      const pay = await collect(c.id, 250_000, { method: "TRANSFER" });
      const voided = await voidDebtPayment(owner, pay.entry.id, "gõ nhầm số");
      expect(voided.entry.kind).toBe(DEBT_KIND.PAYMENT_VOID);
      expect(voided.customer.debtBalance).toBe(400_000);
      const again = await voidDebtPayment(owner, pay.entry.id, "gõ nhầm số");
      expect(again.replayed).toBe(true);
      expect(await auditCustomerDebt(ownerId, c.id)).toMatchObject({ balance: 400_000, ok: true });
      expect(await moneyOf({ customerId: c.id })).toBe(0);
      expect(await moneyOf({ customerId: c.id, method: "TRANSFER", kind: "REFUND" })).toBe(-250_000);
    });

    it("ai được hủy: chủ shop luôn được; người ghi chỉ trong ngày, không hủy lần thu của người khác", () => {
      const now = new Date("2026-12-03T05:00:00Z");
      const mine = { createdById: staffId, createdAt: new Date("2026-12-03T01:00:00Z") };
      expect(voidDeniedReason(staff, mine, now)).toBeNull();
      expect(voidDeniedReason(staff, { ...mine, createdAt: new Date("2026-12-02T10:00:00Z") }, now)).toMatch(/ngày trước/);
      expect(voidDeniedReason(staff, { ...mine, createdById: ownerId }, now)).toMatch(/Chỉ người ghi/);
      expect(voidDeniedReason(owner, { ...mine, createdAt: new Date("2026-01-01T00:00:00Z") }, now)).toBeNull();
    });
  });

  describe("bán nợ tại quầy", () => {
    it("khách lẻ trả thiếu → PAYMENT_INVALID; có khách → ghi nợ đúng phần thiếu, doanh thu vẫn là cả hóa đơn (R3)", async () => {
      expect(await codeOf(createPosSale(owner, sale(5, 200_000, null)))).toBe("PAYMENT_INVALID");

      const c = await mkCustomer("Mua chịu");
      const { sale: s } = await createPosSale(owner, sale(5, 200_000, c.id));
      expect(s).toMatchObject({ total: 500_000, paidAmount: 200_000, debtAmount: 300_000, customerId: c.id, cashAmount: 200_000, changeDue: 0 });
      expect(s.customerName).toBe(c.name);
      expect(s.debtRemaining).toBe(300_000);
      expect(s.debtCollected).toBe(0);
      expect((await getCustomer(ownerId, c.id))!.debtBalance).toBe(300_000);
      expect(await moneyOf({ saleOrderId: s.orderId })).toBe(200_000);

      // Lãi/Lỗ: doanh thu 500k (cả phần nợ), vốn 300k → lãi 200k. Tiền chưa thu KHÔNG làm giảm doanh thu.
      const order = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId }, include: PNL_INCLUDE });
      expect(Number(order.actualPayout)).toBe(500_000);
      expect(order.isSettled).toBe(true);
      expect(order.customerName).toBe(c.name);
      const pnl = computePnlRow(order);
      expect(pnl.actualPayout).toBe(500_000);
      expect(pnl.profit).toBe(200_000);
    });

    it("số ghi nợ màn hình khác số máy chủ tính → DEBT_MISMATCH; khách của shop khác → CUSTOMER_NOT_FOUND", async () => {
      const c = await mkCustomer();
      expect(await codeOf(createPosSale(owner, sale(2, 50_000, c.id, { expectedDebt: 100_000 })))).toBe("DEBT_MISMATCH");
      const foreign = await createCustomer({ userId: otherOwnerId, ownerId: otherOwnerId, isOwner: true }, { name: "Shop khác", phone: null, note: null });
      expect(await codeOf(createPosSale(owner, sale(1, 0, foreign.id)))).toBe("CUSTOMER_NOT_FOUND");
      expect((await getCustomer(ownerId, c.id))!.debtBalance).toBe(0);
    });

    it("bấm đúp hóa đơn bán nợ → một hóa đơn, nợ ghi một lần", async () => {
      const c = await mkCustomer();
      const input = sale(3, 0, c.id);
      const results = await Promise.all([createPosSale(owner, input), createPosSale(owner, input), createPosSale(owner, input)]);
      expect(new Set(results.map((r) => r.sale.orderId)).size).toBe(1);
      expect(await auditCustomerDebt(ownerId, c.id)).toMatchObject({ balance: 300_000, ok: true });
    });

    it("thu nợ không đổi Lãi/Lỗ của đơn (R17); tổng kết ngày tách tiền thu nợ và phần ghi nợ", async () => {
      const day0 = new Date(Date.now() - 60_000);
      const before = await summarizePosSales(owner, day0, new Date(Date.now() + 60_000));
      const c = await mkCustomer();
      const { sale: s } = await createPosSale(owner, sale(4, 100_000, c.id));
      const pnlBefore = computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id: s.orderId }, include: PNL_INCLUDE }));
      await collect(c.id, 150_000, { method: "TRANSFER" });
      const pnlAfter = computePnlRow(await prisma.order.findUniqueOrThrow({ where: { id: s.orderId }, include: PNL_INCLUDE }));
      expect(pnlAfter).toEqual(pnlBefore);

      const after = await summarizePosSales(owner, day0, new Date(Date.now() + 60_000));
      expect(after.revenue - before.revenue).toBe(400_000);
      expect(after.debt - before.debt).toBe(300_000);
      expect(after.cash - before.cash).toBe(100_000);
      expect(after.transfer - before.transfer).toBe(150_000);
      expect(after.collected - before.collected).toBe(150_000);
      const detail = await getPosSale(owner, s.orderId);
      expect(detail).toMatchObject({ debtRemaining: 150_000, debtCollected: 150_000 });
    });

    it("hủy hóa đơn còn nợ, đã thu nợ một phần: xóa phần còn nợ + trả lại cả tiền lúc bán lẫn tiền đã thu nợ", async () => {
      const c = await mkCustomer();
      await opening(c.id, 50_000); // chứng từ cũ hơn — lần thu sẽ trừ nó trước
      const { sale: s } = await createPosSale(owner, sale(5, 200_000, c.id)); // nợ 300k
      await collect(c.id, 150_000, { method: "TRANSFER" }); // 50k vào đầu kỳ, 100k vào hóa đơn
      const stockBefore = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).quantityInStock;

      const result = await cancelPosSale(owner, s.orderId, "khách trả lại hàng");
      expect(result.refunded).toEqual({ cash: 200_000, transfer: 100_000, debtCleared: 200_000 });
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).quantityInStock).toBe(stockBefore + 5);
      // Nợ của khách: đầu kỳ đã trả hết, hóa đơn bị hủy → 0.
      expect(await auditCustomerDebt(ownerId, c.id)).toEqual({ balance: 0, sumEntries: 0, sumRemaining: 0, ok: true });
      // Tiền của hóa đơn: thu 200k + (hoàn 200k + hoàn 100k đã thu nợ) = −100k; tiền thu nợ còn lại đúng 50k của đầu kỳ.
      expect(await moneyOf({ saleOrderId: s.orderId })).toBe(-100_000);
      expect(await moneyOf({ customerId: c.id })).toBe(50_000);

      // Hủy lần hai: không trả tiền lần nữa.
      const again = await cancelPosSale(owner, s.orderId, "bấm lại");
      expect(again.alreadyCancelled).toBe(true);
      expect(await moneyOf({ customerId: c.id })).toBe(50_000);
    });

    it("hủy lần thu SAU khi hóa đơn gốc đã hủy: chỉ đảo phần chưa hoàn; phần đã hoàn hết thì báo NOTHING_TO_VOID", async () => {
      const c = await mkCustomer();
      await opening(c.id, 50_000);
      const { sale: s } = await createPosSale(owner, sale(2, 0, c.id)); // nợ 200k
      const pay = await collect(c.id, 120_000); // 50k đầu kỳ + 70k hóa đơn
      await cancelPosSale(owner, s.orderId, "hủy"); // hoàn 70k, xóa 130k
      const voided = await voidDebtPayment(owner, pay.entry.id, "thu nhầm");
      expect(voided.entry.amount).toBe(50_000);
      expect(await auditCustomerDebt(ownerId, c.id)).toMatchObject({ balance: 50_000, ok: true });
      expect(await moneyOf({ customerId: c.id })).toBe(0);

      const c2 = await mkCustomer();
      const { sale: s2 } = await createPosSale(owner, sale(1, 0, c2.id));
      const pay2 = await collect(c2.id, 100_000);
      await cancelPosSale(owner, s2.orderId, "hủy");
      expect(await codeOf(voidDebtPayment(owner, pay2.entry.id, "thu nhầm"))).toBe("NOTHING_TO_VOID");
      expect(await auditCustomerDebt(ownerId, c2.id)).toMatchObject({ balance: 0, ok: true });
    });

    it("bán nợ + thu nợ + hủy chạy chen nhau trên cùng khách: không khóa chết, sổ vẫn khớp", async () => {
      const c = await mkCustomer("Chen nhau");
      await opening(c.id, 1_000_000);
      const made = await Promise.all(Array.from({ length: 4 }, () => createPosSale(owner, sale(1, 0, c.id))));
      await Promise.all([
        ...made.slice(0, 2).map((m) => cancelPosSale(owner, m.sale.orderId, "hủy chen")),
        ...Array.from({ length: 4 }, () => codeOf(collect(c.id, 100_000))),
        createPosSale(owner, sale(1, 0, c.id)),
      ]);
      const audit = await auditCustomerDebt(ownerId, c.id);
      expect(audit.ok).toBe(true);
      expect(audit.balance).toBeGreaterThanOrEqual(0);
    }, 30_000);

    it("sao chép hóa đơn: trả món còn bán kèm giá hiện tại + khách; món đã tắt bán nằm ở missing", async () => {
      const c = await mkCustomer();
      const gone = await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-GONE`, productName: "TEST Sắp ngừng bán", sellingPrice: 30_000, costPrice: 10_000, quantityInStock: 10 },
      });
      const input: PosSaleInput = {
        ...sale(2, 260_000, c.id),
        lines: [
          { productId, quantity: 2, price: 100_000, priceEdited: false },
          { productId: gone.id, quantity: 2, price: 30_000, priceEdited: false },
        ],
        expectedTotal: 260_000,
        expectedDebt: 0,
      };
      const { sale: s } = await createPosSale(owner, input);
      await prisma.product.update({ where: { id: gone.id }, data: { isActive: false } });
      const copy = await getPosSaleCopy(owner, s.orderId);
      expect(copy!.lines.map((l) => [l.product.id, l.quantity, l.price])).toEqual([[productId, 2, 100_000]]);
      expect(copy!.missing.map((m) => m.skuCode)).toEqual([`${TAG}-GONE`]);
      expect(copy!.customer).toMatchObject({ id: c.id, debtBalance: 0 });
      expect(JSON.stringify(copy)).not.toMatch(/costPrice/);
      // Thu ngân khác không sao chép được hóa đơn không phải của mình.
      expect(await getPosSaleCopy(staff, s.orderId)).toBeNull();
    });
  });

  describe("danh sách màn Công nợ", () => {
    it("lọc Đang nợ xếp nợ lớn trước; hai số đầu màn = Σ số dư", async () => {
      const { customers, total } = await listCustomers(ownerId, { owingOnly: true, paging: { page: 1, pageSize: 100 } });
      expect(total).toBe(customers.length);
      expect(customers.length).toBeGreaterThan(0);
      expect(customers.every((c) => c.debtBalance > 0)).toBe(true);
      const sorted = [...customers].sort((a, b) => b.debtBalance - a.debtBalance);
      expect(customers.map((c) => c.debtBalance)).toEqual(sorted.map((c) => c.debtBalance));
      const totals = await customerDebtTotals(ownerId);
      const sum = await prisma.customerDebtEntry.aggregate({ where: { ownerId }, _sum: { amount: true } });
      expect(totals.totalDebt).toBe(Number(sum._sum.amount ?? 0));
      expect(totals.owingCount).toBe(customers.length);
    });

    it("phân trang danh sách khách: đủ tổng, các trang không trùng nhau, trang vượt cuối kéo về trang cuối", async () => {
      const mark = `PGKH${Date.now()}`;
      for (let i = 0; i < 23; i += 1) await createCustomer(owner, { name: `${mark} số ${i}`, phone: null, note: null });
      const p1 = await listCustomers(ownerId, { q: mark, owingOnly: false, paging: { page: 1, pageSize: 20 } });
      expect([p1.customers.length, p1.total, p1.totalCapped, p1.page, p1.pageSize, p1.pageCount]).toEqual([20, 23, false, 1, 20, 2]);
      const p2 = await listCustomers(ownerId, { q: mark, owingOnly: false, paging: { page: 2, pageSize: 20 } });
      expect([p2.customers.length, p2.page]).toEqual([3, 2]);
      expect(new Set([...p1.customers, ...p2.customers].map((c) => c.id)).size).toBe(23);
      const far = await listCustomers(ownerId, { q: mark, owingOnly: false, paging: { page: 9, pageSize: 20 } });
      expect([far.page, far.customers.map((c) => c.id)]).toEqual([2, p2.customers.map((c) => c.id)]);
      const all = await listCustomers(ownerId, { q: mark, owingOnly: false, paging: { page: 1, pageSize: 50 } });
      expect([all.customers.length, all.pageCount]).toEqual([23, 1]);
      // Chưa ai nợ → lọc Đang nợ rỗng nhưng vẫn là trang 1/1.
      const owing = await listCustomers(ownerId, { q: mark, owingOnly: true });
      expect([owing.customers.length, owing.total, owing.page, owing.pageCount]).toEqual([0, 0, 1, 1]);
    });

    it("phân trang sổ nợ: mới nhất trước, số dư sau từng dòng nối liền qua hai trang", async () => {
      const c = await mkCustomer("Khách sổ dài");
      for (let i = 1; i <= 22; i += 1) await opening(c.id, i * 1_000);
      const p1 = await listDebtEntries(ownerId, c.id, { page: 1, pageSize: 20 });
      const p2 = await listDebtEntries(ownerId, c.id, { page: 2, pageSize: 20 });
      expect([p1.entries.length, p1.total, p1.pageCount, p2.entries.length, p2.page]).toEqual([20, 22, 2, 2, 2]);
      const amounts = [...p1.entries, ...p2.entries].map((e) => e.amount);
      expect(amounts).toEqual(Array.from({ length: 22 }, (_, i) => (22 - i) * 1_000));
      // Số dư sau dòng mới nhất = tổng nợ; dòng đầu trang 2 = số dư ngay trước dòng cuối trang 1.
      expect(p1.entries[0].balanceAfter).toBe((22 * 23 * 1_000) / 2);
      expect(p2.entries[0].balanceAfter).toBe(p1.entries[19].balanceAfter - p1.entries[19].amount);
      expect((await listDebtEntries(ownerId, c.id, { page: 7, pageSize: 20 })).page).toBe(2);
      expect((await listDebtEntries(ownerId, c.id)).pageSize).toBe(20);
    });

    it("dòng bán nợ của hóa đơn đã hủy mang cờ saleCancelled — không cần thấy dòng hủy ở cùng trang", async () => {
      const c = await mkCustomer("Khách hủy hóa đơn");
      const kept = await createPosSale(owner, sale(2, 0, c.id));
      const gone = await createPosSale(owner, sale(3, 0, c.id));
      await cancelPosSale(owner, gone.sale.orderId, "test hủy");
      const { entries } = await listDebtEntries(ownerId, c.id);
      const flags = entries.map((e) => [e.kind, e.saleOrderId === gone.sale.orderId, e.saleCancelled]);
      expect(flags).toEqual([
        [DEBT_KIND.SALE_CANCEL, true, true],
        [DEBT_KIND.SALE, true, true],
        [DEBT_KIND.SALE, false, false],
      ]);
      expect(entries[2].saleOrderId).toBe(kept.sale.orderId);
    });
  });
});
