// ============================================================
// BÁN TẠI QUẦY → BÁO CÁO DÒNG TIỀN — trên DATABASE dev (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md R16 + mục 24).
// Rủi ro phải chặn: bán nợ mà báo cáo vẫn ghi "tiền đã về" (R16); tách dòng làm lệch tổng doanh thu; bộ lọc sàn / gian
// khác vẫn dính số quầy; nợ đầu kỳ bị tính thành doanh thu; hóa đơn hủy vẫn nằm ở "Khách còn nợ".
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import type { PosSaleInput } from "../../lib/pos-totals";
import { collectDebt, createCustomer, recordDebtDoc, type DebtActor } from "../customer-debt";
import { loadPosCashflow, scopeIncludesChannel, splitSettledRevenue } from "../pos-cashflow";
import { findPosChannel } from "../pos-channel";
import { cancelPosSale, createPosSale, type PosActor } from "../pos-sale";

describe("splitSettledRevenue — tách dòng, không đổi tổng", () => {
  it("không nợ → y như cũ", () => {
    expect(splitSettledRevenue(1_000_000, 0)).toEqual({ completed: 1_000_000, customerDebt: 0 });
  });
  it("có nợ → hai dòng cộng lại đúng số cũ", () => {
    const s = splitSettledRevenue(1_000_000, 300_000);
    expect(s).toEqual({ completed: 700_000, customerDebt: 300_000 });
    expect(s.completed + s.customerDebt).toBe(1_000_000);
  });
  it("nợ lớn hơn số đang có ở Hoàn thành (sổ cái chưa kịp tính) → co về đúng số đang có, không âm", () => {
    expect(splitSettledRevenue(200_000, 500_000)).toEqual({ completed: 0, customerDebt: 200_000 });
    expect(splitSettledRevenue(0, 500_000)).toEqual({ completed: 0, customerDebt: 0 });
    expect(splitSettledRevenue(-50_000, 500_000)).toEqual({ completed: -50_000, customerDebt: 0 });
  });
  it("số nợ âm / lẻ → không bao giờ làm tăng Hoàn thành", () => {
    expect(splitSettledRevenue(1_000_000, -5)).toEqual({ completed: 1_000_000, customerDebt: 0 });
    expect(splitSettledRevenue(1_000_000, 100.4)).toEqual({ completed: 999_900, customerDebt: 100 });
  });
});

describe("scopeIncludesChannel — bộ lọc có gồm gian quầy không", () => {
  const base = { userId: "u" };
  it("không lọc → có", () => expect(scopeIncludesChannel(base, "pos")).toBe(true));
  it("lọc sàn khác → không; lọc OFFLINE → có", () => {
    expect(scopeIncludesChannel({ ...base, channelName: "SHOPEE" }, "pos")).toBe(false);
    expect(scopeIncludesChannel({ ...base, channelName: "OFFLINE" }, "pos")).toBe(true);
  });
  it("lọc đúng gian quầy → có; gian khác → không", () => {
    expect(scopeIncludesChannel({ ...base, id: "pos" }, "pos")).toBe(true);
    expect(scopeIncludesChannel({ ...base, id: "khac" }, "pos")).toBe(false);
  });
  it("nhân viên bị giới hạn gian: chỉ khi được phân công gian quầy", () => {
    expect(scopeIncludesChannel({ ...base, id: { in: ["a", "pos"] } }, "pos")).toBe(true);
    expect(scopeIncludesChannel({ ...base, id: { in: ["a"] } }, "pos")).toBe(false);
    expect(scopeIncludesChannel({ ...base, id: { in: [] } }, "pos")).toBe(false);
  });
});

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "customer_debt_entries" LIMIT 1`;
    await prisma.$queryRaw`SELECT "debtEntryId" FROM "pos_payments" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-POSCF-${Date.now()}`;

describe.skipIf(!dbReady)("loadPosCashflow — số quầy cho Báo cáo dòng tiền", () => {
  let ownerId = "";
  let emptyOwnerId = "";
  let owner: DebtActor & PosActor;
  let productId = "";
  let posChannelId = "";
  let customerId = "";
  let debtSaleOrderId = "";

  const mkUser = async (tag: string) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${tag}@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN" },
        select: { id: true },
      })
    ).id;

  /** Giỏ một món 100.000 đ × quantity; trả `cash` tiền mặt + `transfer` chuyển khoản, phần thiếu ghi nợ. */
  const sale = (quantity: number, cash: number, transfer: number, cid: string | null): PosSaleInput => {
    const total = quantity * 100_000;
    return {
      clientSaleId: randomUUID(),
      lines: [{ productId, quantity, price: 100_000, priceEdited: false }],
      discount: 0,
      cash,
      transfer,
      expectedTotal: total,
      allowOversell: false,
      note: null,
      customerId: cid,
      expectedDebt: cid ? Math.max(0, total - cash - transfer) : 0,
    };
  };

  const wide = { gte: new Date(Date.now() - 3_600_000), lte: new Date(Date.now() + 3_600_000) };
  const lastYear = { gte: new Date(Date.now() - 400 * 86_400_000), lte: new Date(Date.now() - 300 * 86_400_000) };

  beforeAll(async () => {
    ownerId = await mkUser("chu");
    emptyOwnerId = await mkUser("chua-bat-quay");
    owner = { userId: ownerId, ownerId, isOwner: true };
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-SP`, productName: "TEST Hàng dòng tiền", sellingPrice: 100_000, costPrice: 60_000, quantityInStock: 1_000 },
      })
    ).id;
    customerId = (await createCustomer(owner, { name: "Khách nợ dòng tiền", phone: null, note: null })).id;

    // 1) Khách lẻ trả đủ: 200k tiền mặt.
    await createPosSale(owner, sale(2, 200_000, 0, null));
    // 2) Bán nợ: 500k, trả 100k tiền mặt + 100k chuyển khoản → nợ 300k.
    debtSaleOrderId = (await createPosSale(owner, sale(5, 100_000, 100_000, customerId))).sale.orderId;
    // 3) Nợ đầu kỳ 1.000.000 (không phải doanh thu của kỳ nào).
    await recordDebtDoc(owner, customerId, { kind: "OPENING", amount: 1_000_000, note: null, occurredAt: new Date(Date.now() - 30 * 86_400_000), clientRef: null });
    posChannelId = (await findPosChannel(ownerId))!.id;
  });

  afterAll(async () => {
    for (const uid of [ownerId, emptyOwnerId]) {
      if (!uid) continue;
      await prisma.customerDebtAllocation.deleteMany({ where: { ownerId: uid } });
      await prisma.customerDebtEntry.deleteMany({ where: { ownerId: uid } });
      await prisma.customer.deleteMany({ where: { ownerId: uid } });
      await prisma.posPayment.deleteMany({ where: { ownerId: uid } });
      await prisma.posSale.deleteMany({ where: { ownerId: uid } });
      await prisma.order.deleteMany({ where: { channel: { userId: uid } } });
      await prisma.channel.deleteMany({ where: { userId: uid } });
      await prisma.product.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
  });

  it("shop chưa bật quầy → null (báo cáo giữ nguyên như cũ)", async () => {
    expect(await loadPosCashflow({ userId: emptyOwnerId }, undefined)).toBeNull();
  });

  it("bộ lọc không gồm gian quầy → null", async () => {
    expect(await loadPosCashflow({ userId: ownerId, channelName: "SHOPEE" }, wide)).toBeNull();
    expect(await loadPosCashflow({ userId: ownerId, id: "gian-khac" }, wide)).toBeNull();
    expect(await loadPosCashflow({ userId: ownerId, id: { in: [] } }, wide)).toBeNull();
    expect(await loadPosCashflow({ userId: ownerId, id: posChannelId }, wide)).not.toBeNull();
    expect(await loadPosCashflow({ userId: ownerId, channelName: "OFFLINE" }, wide)).not.toBeNull();
  });

  it("bán nợ: phần chưa thu vào 'Khách còn nợ'; nợ đầu kỳ KHÔNG tính; tiền vào quầy theo cách trả", async () => {
    const cf = (await loadPosCashflow({ userId: ownerId }, wide))!;
    expect(cf.outstanding).toEqual({ amount: 300_000, count: 1 });
    expect(cf.received).toEqual({ cash: 300_000, transfer: 100_000, collected: 0 });
    // Phải thu lúc này = nợ hóa đơn 300k + nợ đầu kỳ 1.000k.
    expect(cf.receivable).toEqual({ total: 1_300_000, customers: 1 });
  });

  it("kỳ không có hóa đơn nào → nợ trong kỳ = 0 nhưng phải thu hiện tại vẫn đủ", async () => {
    const cf = (await loadPosCashflow({ userId: ownerId }, lastYear))!;
    expect(cf.outstanding).toEqual({ amount: 0, count: 0 });
    expect(cf.received).toEqual({ cash: 0, transfer: 0, collected: 0 });
    expect(cf.receivable.total).toBe(1_300_000);
  });

  it("không chọn kỳ (toàn thời gian) → cùng số với kỳ rộng", async () => {
    const cf = (await loadPosCashflow({ userId: ownerId }, undefined))!;
    expect(cf.outstanding).toEqual({ amount: 300_000, count: 1 });
    expect(cf.received.cash + cf.received.transfer).toBe(400_000);
  });

  it("thu nợ: gạt chứng từ cũ nhất trước (nợ đầu kỳ) — 'Khách còn nợ' của kỳ chỉ giảm khi tiền gạt tới hóa đơn", async () => {
    // Thu 1.100k chuyển khoản: 1.000k gạt nợ đầu kỳ (cũ hơn), 100k gạt hóa đơn.
    await collectDebt(owner, customerId, { amount: 1_100_000, method: "TRANSFER", note: null, clientRef: null });
    const cf = (await loadPosCashflow({ userId: ownerId }, wide))!;
    expect(cf.outstanding).toEqual({ amount: 200_000, count: 1 });
    expect(cf.received).toEqual({ cash: 300_000, transfer: 1_200_000, collected: 1_100_000 });
    expect(cf.receivable).toEqual({ total: 200_000, customers: 1 });
  });

  it("hủy hóa đơn nợ → rời khỏi 'Khách còn nợ'; tiền trả lại khách trừ khỏi tiền vào quầy", async () => {
    const before = (await loadPosCashflow({ userId: ownerId }, wide))!;
    const moneyBefore = before.received.cash + before.received.transfer;
    const result = await cancelPosSale(owner, debtSaleOrderId, "test hủy");
    const cf = (await loadPosCashflow({ userId: ownerId }, wide))!;
    expect(cf.outstanding).toEqual({ amount: 0, count: 0 });
    expect(cf.receivable.total).toBe(0);
    // Hóa đơn 500k đã thu 300k (200k lúc bán + 100k thu nợ) → trả lại đúng 300k.
    const refunded = result.refunded!.cash + result.refunded!.transfer;
    expect(refunded).toBe(300_000);
    expect(cf.received.cash + cf.received.transfer).toBe(moneyBefore - refunded);
  });
});
