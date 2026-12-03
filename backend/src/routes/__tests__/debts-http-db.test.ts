// ============================================================
// CÔNG NỢ — tầng HTTP (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 19 + 24).
// Chạy app Express thật trên cổng ngẫu nhiên. Kiểm:
//   1. Cổng quyền: /api/debts chỉ mở cho lá finance.debts; thu ngân (warehouse.pos) tìm khách + bán nợ + thu nợ tại quầy
//      nhưng không vào được màn Công nợ; kế toán có finance.debts đọc + trả được nợ NHÀ CUNG CẤP qua đường kho,
//      còn mọi đường kho khác vẫn 403.
//   2. Lời trả về: mã lỗi + dữ liệu kèm để màn hình nói đúng (PHONE_EXISTS kèm khách cũ, OVER_BALANCE kèm số tối đa…).
// Dữ liệu tự tạo và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "customer_debt_entries" LIMIT 1`;
    await prisma.$queryRaw`SELECT "debtEntryId" FROM "pos_payments" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-debt-http-${Date.now()}`;

type Body = Record<string, any>;

describe.skipIf(!dbReady)("Công nợ — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let cashierId = "";
  let accountantId = "";
  let warehouseId = "";
  let productId = "";
  let customerId = "";

  async function call(userId: string | null, method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(userId ? { authorization: `Bearer ${signToken(userId)}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Body };
  }

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const mkUser = async (tag: string, extra: Body = {}) =>
      (
        await prisma.user.create({
          data: { email: `${TAG}-${tag}@hubsell.test`, passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
          select: { id: true },
        })
      ).id;
    ownerId = await mkUser("chu");
    cashierId = await mkUser("thu-ngan", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    accountantId = await mkUser("ke-toan", { role: "SALES", ownerId, permissions: ["finance.debts"] });
    warehouseId = await mkUser("kho", { role: "SALES", ownerId, permissions: ["warehouse.products"] });
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-SP`.toUpperCase(), productName: "TEST Hàng công nợ", sellingPrice: 100_000, costPrice: 55_555, quantityInStock: 50 },
      })
    ).id;
  });

  afterAll(async () => {
    if (ownerId) {
      await prisma.customerDebtAllocation.deleteMany({ where: { ownerId } });
      await prisma.customerDebtEntry.deleteMany({ where: { ownerId } });
      await prisma.customer.deleteMany({ where: { ownerId } });
      await prisma.posPayment.deleteMany({ where: { ownerId } });
      await prisma.posSale.deleteMany({ where: { ownerId } });
      await prisma.order.deleteMany({ where: { channel: { userId: ownerId } } });
      await prisma.channel.deleteMany({ where: { userId: ownerId } });
      await prisma.product.deleteMany({ where: { userId: ownerId } });
      await prisma.user.deleteMany({ where: { ownerId } });
      await prisma.user.deleteMany({ where: { id: ownerId } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("cổng /api/debts: chưa đăng nhập 401; thu ngân và nhân viên kho 403 ở MỌI đường; kế toán + chủ shop vào được", async () => {
    expect((await call(null, "GET", "/api/debts/customers")).status).toBe(401);
    const routes: [string, string][] = [
      ["GET", "/api/debts/customers"],
      ["POST", "/api/debts/customers"],
      ["GET", "/api/debts/customers/x"],
      ["PATCH", "/api/debts/customers/x"],
      ["GET", "/api/debts/customers/x/entries"],
      ["POST", "/api/debts/customers/x/entries"],
      ["POST", "/api/debts/customers/x/collect"],
      ["POST", "/api/debts/entries/x/void"],
    ];
    for (const who of [cashierId, warehouseId]) {
      for (const [method, path] of routes) {
        const r = await call(who, method, path, method === "GET" ? undefined : {});
        expect(r.status, `${method} ${path}`).toBe(403);
      }
    }
    expect((await call(accountantId, "GET", "/api/debts/customers")).status).toBe(200);
    const mine = await call(ownerId, "GET", "/api/debts/customers?filter=all");
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ customers: [], total: 0, totalCapped: false, page: 1, pageSize: 20, pageCount: 1, totals: { owingCount: 0, totalDebt: 0, customerCount: 0 } });
  });

  it("thu ngân tại quầy: thêm khách, trùng số điện thoại nhận lại khách cũ, bán nợ, thu nợ — không thấy giá vốn", async () => {
    const made = await call(cashierId, "POST", "/api/pos/customers", { name: " Chị  Hoa ", phone: "0912 000 111" });
    expect(made.status).toBe(201);
    expect(made.body.customer).toMatchObject({ name: "Chị Hoa", phone: "0912000111", debtBalance: 0 });
    customerId = made.body.customer.id;

    const dup = await call(cashierId, "POST", "/api/pos/customers", { name: "Hoa khác", phone: "+84912000111" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("PHONE_EXISTS");
    expect(dup.body.customer.id).toBe(customerId);
    expect((await call(cashierId, "POST", "/api/pos/customers", { name: "" })).status).toBe(400);

    // Khách lẻ trả thiếu → lỗi; có khách → hóa đơn ghi nợ.
    const cart = { clientSaleId: randomUUID(), lines: [{ productId, quantity: 3, price: 100_000 }], cash: 100_000, expectedTotal: 300_000 };
    const short = await call(cashierId, "POST", "/api/pos/sales", cart);
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: "PAYMENT_INVALID", shortBy: 200_000 });
    const wrong = await call(cashierId, "POST", "/api/pos/sales", { ...cart, customerId, expectedDebt: 150_000 });
    expect(wrong.status).toBe(409);
    expect(wrong.body).toMatchObject({ code: "DEBT_MISMATCH", serverDebt: 200_000 });
    const sold = await call(cashierId, "POST", "/api/pos/sales", { ...cart, customerId, expectedDebt: 200_000 });
    expect(sold.status).toBe(201);
    expect(sold.body.sale).toMatchObject({ total: 300_000, paidAmount: 100_000, debtAmount: 200_000, customerName: "Chị Hoa", debtRemaining: 200_000 });
    expect(JSON.stringify(sold.body)).not.toMatch(/costPrice|55555/);

    const found = await call(cashierId, "GET", "/api/pos/customers?q=hoa");
    expect(found.body.customers.map((c: Body) => [c.id, c.debtBalance])).toEqual([[customerId, 200_000]]);

    const over = await call(cashierId, "POST", "/api/pos/customers/" + customerId + "/collect", { amount: 200_001, method: "CASH" });
    expect(over.status).toBe(409);
    expect(over.body).toMatchObject({ code: "OVER_BALANCE", maxAmount: 200_000 });
    const paid = await call(cashierId, "POST", "/api/pos/customers/" + customerId + "/collect", { amount: 50_000, method: "TRANSFER", clientRef: randomUUID() });
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({ replayed: false, customer: { debtBalance: 150_000 }, entry: { kind: "PAYMENT", amount: -50_000, balanceAfter: 150_000 } });
    expect((await call(cashierId, "GET", "/api/pos/customers/" + customerId)).body.customer.debtBalance).toBe(150_000);

    // Tổng kết hôm nay của thu ngân: doanh thu cả hóa đơn, tách phần ghi nợ và tiền thu nợ.
    const sum = await call(cashierId, "GET", "/api/pos/sales/summary");
    expect(sum.body).toMatchObject({ saleCount: 1, revenue: 300_000, cash: 100_000, transfer: 50_000, debt: 200_000, collected: 50_000 });
    const today = await call(cashierId, "GET", "/api/pos/sales?day=today");
    expect(today.body.sales).toHaveLength(1);
    expect(today.body.sales[0]).toMatchObject({ debtAmount: 200_000, customerName: "Chị Hoa" });
  });

  it("màn Công nợ (kế toán): danh sách + hai số đầu, sổ nợ, nợ đầu kỳ, điều chỉnh bắt lý do, hủy lần thu", async () => {
    const list = await call(accountantId, "GET", "/api/debts/customers");
    expect(list.body.totals).toMatchObject({ owingCount: 1, totalDebt: 150_000, customerCount: 1 });
    expect(list.body.customers[0]).toMatchObject({ id: customerId, debtBalance: 150_000 });

    const opened = await call(accountantId, "POST", `/api/debts/customers/${customerId}/entries`, { kind: "OPENING", amount: 1_000_000, date: "2026-01-15", note: "sổ cũ" });
    expect(opened.status).toBe(201);
    expect(opened.body.customer.debtBalance).toBe(1_150_000);
    expect((await call(accountantId, "POST", `/api/debts/customers/${customerId}/entries`, { kind: "ADJUST", amount: 10_000, direction: "DOWN" })).status).toBe(400);
    const adjusted = await call(accountantId, "POST", `/api/debts/customers/${customerId}/entries`, { kind: "ADJUST", amount: 50_000, direction: "DOWN", note: "bớt cho khách" });
    expect(adjusted.body.customer.debtBalance).toBe(1_100_000);

    const ledger = await call(accountantId, "GET", `/api/debts/customers/${customerId}/entries`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.entries.map((e: Body) => e.kind)).toEqual(["ADJUST", "OPENING", "PAYMENT", "SALE"]);
    expect(ledger.body.entries[3].saleCode).toMatch(/^HD-/);
    const payment = ledger.body.entries[2];

    // Kế toán không phải người ghi lần thu (thu ngân ghi) và không phải chủ shop → không hủy được; chủ shop hủy được.
    const denied = await call(accountantId, "POST", `/api/debts/entries/${payment.id}/void`, { reason: "nhầm" });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("VOID_FORBIDDEN");
    expect((await call(ownerId, "POST", `/api/debts/entries/${payment.id}/void`, {})).status).toBe(400);
    const voided = await call(ownerId, "POST", `/api/debts/entries/${payment.id}/void`, { reason: "thu nhầm khách" });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ entry: { kind: "PAYMENT_VOID", amount: 50_000 }, customer: { debtBalance: 1_150_000 } });

    const edited = await call(accountantId, "PATCH", `/api/debts/customers/${customerId}`, { name: "Chị Hoa (sỉ)", phone: "0912000111", note: "lấy hàng thứ 2" });
    expect(edited.body.customer).toMatchObject({ name: "Chị Hoa (sỉ)", note: "lấy hàng thứ 2" });
    expect((await call(accountantId, "GET", "/api/debts/customers/khong-co")).status).toBe(404);
  });

  it("kế toán chỉ có lá finance.debts: đọc + trả được nợ NHÀ CUNG CẤP qua đường kho, mọi đường kho khác vẫn 403", async () => {
    // Shop đã có gian "Cửa hàng" (sinh ở hóa đơn đầu tiên) nên qua được chốt "có gian".
    const suppliers = await call(accountantId, "GET", "/api/inventory/suppliers");
    expect(suppliers.status).toBe(200);
    expect(suppliers.body.totalDebt).not.toBeUndefined();
    expect((await call(accountantId, "GET", "/api/inventory/vouchers?debt=1")).status).toBe(200);
    // Đường trả tiền: qua được cổng quyền (không còn 403) — phiếu không tồn tại nên 404.
    expect((await call(accountantId, "POST", "/api/inventory/vouchers/khong-co/payments", { amount: 1000 })).status).toBe(404);

    for (const [method, path] of [
      ["POST", "/api/inventory/suppliers"],
      ["POST", "/api/inventory/adjust-bulk"],
      ["GET", "/api/inventory/logs"],
      ["PATCH", "/api/inventory/vouchers/khong-co"],
    ] as const) {
      expect((await call(accountantId, method, path, method === "GET" ? undefined : {})).status, `${method} ${path}`).toBe(403);
    }
    // Thu ngân không có lá công nợ lẫn lá kho → vẫn 403 ở đường NCC.
    expect((await call(cashierId, "GET", "/api/inventory/suppliers")).status).toBe(403);
    // Nhân viên kho giữ nguyên quyền cũ.
    expect((await call(warehouseId, "GET", "/api/inventory/suppliers")).status).toBe(200);
  });
});
