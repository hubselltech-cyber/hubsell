// ============================================================
// NỢ ĐẦU KỲ NHÀ CUNG CẤP — tầng HTTP (06/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 43).
// Chạy app Express thật trên cổng ngẫu nhiên. Kiểm:
//   1. Ghi khoản nợ đầu kỳ → tổng nợ của nhà cung cấp và của shop tăng đúng; gửi lại cùng khóa không ghi thêm.
//   2. Không đụng kho: tồn, sổ kho, purchase_lines y nguyên.
//   3. Trả tiền / xóa lần trả chạy trên chứng từ này bằng đúng đường của phiếu nhập; trả quá bị từ chối.
//   4. Ba chỗ chặn: sửa phiếu (PATCH), danh sách phiếu (lọc loại, người không thấy tài chính), xóa khi đã có lần trả.
//   5. Quyền: kế toán chỉ có lá finance.debts ghi + xóa được; nhân viên kho không thấy tài chính bị 403 và không thấy
//      chứng từ; thu ngân 403.
// Dữ liệu tự tạo và tự dọn. Không nối được DB / chưa có cột kind → cả file tự BỎ QUA.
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
    await prisma.$queryRaw`SELECT "kind" FROM "stock_vouchers" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-ncc-dau-ky-${Date.now()}`;

type Body = Record<string, any>;

describe.skipIf(!dbReady)("Nợ đầu kỳ nhà cung cấp — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let otherOwnerId = "";
  let cashierId = "";
  let accountantId = "";
  let warehouseId = "";
  let productId = "";
  let supplierId = "";
  let voucherId = "";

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

  const stockOf = async () => (await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { quantityInStock: true } })).quantityInStock;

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
    otherOwnerId = await mkUser("chu-khac");
    cashierId = await mkUser("thu-ngan", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    accountantId = await mkUser("ke-toan", { role: "SALES", ownerId, permissions: ["finance.debts"] });
    // Nhân viên kho KHÔNG được xem tài chính (canViewFinancials mặc định của nhân viên là false).
    warehouseId = await mkUser("kho", { role: "SALES", ownerId, permissions: ["warehouse.products"] });
    // /api/inventory đòi shop đã có ít nhất một gian.
    for (const userId of [ownerId, otherOwnerId]) {
      await prisma.channel.create({ data: { userId, channelName: "TIKTOK", shopName: `${TAG}-${userId.slice(-4)}` } });
    }
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-SP`.toUpperCase(), productName: "TEST Hàng nợ đầu kỳ", costPrice: 40_000, quantityInStock: 7 },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [ownerId, otherOwnerId].filter(Boolean)) {
      await prisma.supplierPayment.deleteMany({ where: { ownerId: id } });
      await prisma.purchaseLine.deleteMany({ where: { ownerId: id } });
      await prisma.stockVoucher.deleteMany({ where: { ownerId: id } });
      await prisma.supplier.deleteMany({ where: { ownerId: id } });
      await prisma.inventoryLog.deleteMany({ where: { product: { userId: id } } });
      await prisma.product.deleteMany({ where: { userId: id } });
      await prisma.channel.deleteMany({ where: { userId: id } });
      await prisma.user.deleteMany({ where: { ownerId: id } });
      await prisma.user.deleteMany({ where: { id } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("quyền: chưa đăng nhập 401; thu ngân 403; nhân viên kho không thấy tài chính 403; kế toán + chủ shop qua cổng", async () => {
    const body = { supplierName: "X", amount: 1000 };
    expect((await call(null, "POST", "/api/inventory/suppliers/opening-debt", body)).status).toBe(401);
    expect((await call(cashierId, "POST", "/api/inventory/suppliers/opening-debt", body)).status).toBe(403);
    expect((await call(warehouseId, "POST", "/api/inventory/suppliers/opening-debt", body)).status).toBe(403);
    expect((await call(cashierId, "DELETE", "/api/inventory/vouchers/x/opening-debt")).status).toBe(403);
    expect((await call(warehouseId, "DELETE", "/api/inventory/vouchers/x/opening-debt")).status).toBe(403);
    // Kế toán qua được cổng quyền: thân sai → 400, chứng từ không có → 404 (không còn 403).
    expect((await call(accountantId, "POST", "/api/inventory/suppliers/opening-debt", { amount: 1000 })).status).toBe(400);
    expect((await call(accountantId, "POST", "/api/inventory/suppliers/opening-debt", { supplierName: "X", amount: 0 })).status).toBe(400);
    expect((await call(accountantId, "POST", "/api/inventory/suppliers/opening-debt", { supplierName: "X", amount: 1000, date: "2999-01-01" })).status).toBe(400);
    expect((await call(accountantId, "DELETE", "/api/inventory/vouchers/khong-co/opening-debt")).status).toBe(404);
    // Ba lần thử sai ở trên không được để lại nhà cung cấp "X" nào.
    expect(await prisma.supplier.count({ where: { ownerId } })).toBe(0);
  });

  it("ghi khoản nợ đầu kỳ: nhà cung cấp mới tạo tại chỗ, tổng nợ tăng đúng, gửi lại cùng khóa không ghi thêm, kho không đổi", async () => {
    const stockBefore = await stockOf();
    const logsBefore = await prisma.inventoryLog.count({ where: { productId } });
    const clientRef = randomUUID();
    const made = await call(accountantId, "POST", "/api/inventory/suppliers/opening-debt", {
      supplierName: "  Xưởng may Tân Bình ",
      amount: 12_500_000,
      date: "2026-11-15",
      note: "HĐ giấy 0123",
      clientRef,
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ ok: true, replayed: false, amount: 12_500_000, supplierDebt: 12_500_000, supplier: { name: "Xưởng may Tân Bình" } });
    expect(made.body.voucher.code).toMatch(/^DK-261115-[0-9A-F]{4}$/);
    voucherId = made.body.voucher.id;
    supplierId = made.body.supplier.id;

    // Bấm đúp / mạng gửi lại: cùng khóa → đúng chứng từ cũ, không thêm khoản, không thêm nhà cung cấp.
    const again = await call(accountantId, "POST", "/api/inventory/suppliers/opening-debt", { supplierName: "Tên khác hẳn", amount: 999, clientRef });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ replayed: true, amount: 12_500_000, supplierDebt: 12_500_000, voucher: { id: voucherId } });
    expect(await prisma.stockVoucher.count({ where: { ownerId } })).toBe(1);
    expect(await prisma.supplier.count({ where: { ownerId } })).toBe(1);

    // Khoản thứ hai cho cùng nhà (chọn theo id), không ghi chú, ngày hôm nay.
    const second = await call(ownerId, "POST", "/api/inventory/suppliers/opening-debt", { supplierId, amount: 2_000_000, clientRef: randomUUID() });
    expect(second.status).toBe(201);
    expect(second.body.supplierDebt).toBe(14_500_000);

    const row = await prisma.stockVoucher.findUniqueOrThrow({ where: { id: voucherId } });
    expect(row).toMatchObject({ kind: "OPENING_DEBT", type: "IMPORT", lineCount: 0, totalQuantity: 0, lines: [], reason: "HĐ giấy 0123", supplierId, createdById: accountantId });
    expect([Number(row.totalCost), Number(row.paidAmount), Number(row.debtAmount)]).toEqual([12_500_000, 0, 12_500_000]);
    expect(row.createdAt.toISOString()).toBe("2026-11-15T05:00:00.000Z");
    expect((await prisma.stockVoucher.findUniqueOrThrow({ where: { id: second.body.voucher.id } })).reason).toBe("Nợ đầu kỳ");

    // Không đụng kho, không ghi dòng nhập hàng.
    expect(await stockOf()).toBe(stockBefore);
    expect(await prisma.inventoryLog.count({ where: { productId } })).toBe(logsBefore);
    expect(await prisma.purchaseLine.count({ where: { ownerId } })).toBe(0);

    // Tổng nợ ở danh sách nhà cung cấp (nguồn của tab Nợ nhà cung cấp + tab Nhà cung cấp Tổng kho).
    const suppliers = await call(accountantId, "GET", "/api/inventory/suppliers?includeInactive=1");
    expect(suppliers.body.totalDebt).toBe(14_500_000);
    expect(suppliers.body.items).toHaveLength(1);
    expect(suppliers.body.items[0]).toMatchObject({ id: supplierId, debt: 14_500_000, debtVoucherCount: 2, voucherCount: 0, totalQuantity: 0 });
    // Shop khác không thấy gì.
    expect((await call(otherOwnerId, "GET", "/api/inventory/suppliers")).body).toMatchObject({ items: [], totalDebt: 0 });
    expect((await call(otherOwnerId, "DELETE", `/api/inventory/vouchers/${voucherId}/opening-debt`)).status).toBe(404);
  });

  it("danh sách + chi tiết phiếu: có nhãn loại; lọc Phiếu nhập không lấy; người không thấy tài chính không thấy", async () => {
    const all = await call(accountantId, "GET", "/api/inventory/vouchers");
    expect(all.body.total).toBe(2);
    expect(all.body.items.map((v: Body) => v.kind)).toEqual(["OPENING_DEBT", "OPENING_DEBT"]);
    expect(all.body.debtSummary).toEqual({ voucherCount: 2, total: 14_500_000 });
    const owing = await call(accountantId, "GET", `/api/inventory/vouchers?debt=1&supplierId=${supplierId}`);
    expect(owing.body.items.map((v: Body) => [v.kind, v.totalCost, v.paidAmount, v.debt])).toEqual([
      ["OPENING_DEBT", 2_000_000, 0, 2_000_000],
      ["OPENING_DEBT", 12_500_000, 0, 12_500_000],
    ]);
    expect((await call(accountantId, "GET", "/api/inventory/vouchers?type=IMPORT")).body.total).toBe(0);

    const detail = await call(accountantId, "GET", `/api/inventory/vouchers/${voucherId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.voucher).toMatchObject({ kind: "OPENING_DEBT", lines: [], totalCost: 12_500_000, debt: 12_500_000 });

    // Nhân viên kho không thấy tài chính: danh sách phiếu vẫn mở nhưng không có khoản nợ đầu kỳ; mở thẳng → 404.
    const staff = await call(warehouseId, "GET", "/api/inventory/vouchers");
    expect(staff.status).toBe(200);
    expect(staff.body).toMatchObject({ total: 0, items: [], debtSummary: null });
    expect((await call(warehouseId, "GET", `/api/inventory/vouchers/${voucherId}`)).status).toBe(404);
  });

  it("sửa phiếu (PATCH) bị chặn — không để đường tính lại giá trị từ dòng hàng xóa sạch khoản nợ", async () => {
    const r = await call(ownerId, "PATCH", `/api/inventory/vouchers/${voucherId}`, { supplierId: null });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/nợ đầu kỳ/);
    expect((await call(ownerId, "PATCH", `/api/inventory/vouchers/${voucherId}`, { prices: [] })).status).toBe(400);
    const row = await prisma.stockVoucher.findUniqueOrThrow({ where: { id: voucherId } });
    expect([Number(row.totalCost), Number(row.debtAmount), row.supplierId]).toEqual([12_500_000, 12_500_000, supplierId]);
  });

  it("trả tiền bằng đúng đường của phiếu nhập: trả một phần, trả quá bị từ chối, xóa khoản nợ khi đã có lần trả bị từ chối", async () => {
    const over = await call(accountantId, "POST", `/api/inventory/vouchers/${voucherId}/payments`, { amount: 12_500_001 });
    expect(over.status).toBe(400);
    const paid = await call(accountantId, "POST", `/api/inventory/vouchers/${voucherId}/payments`, { amount: 2_500_000, note: "chuyển khoản đợt 1" });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ totalCost: 12_500_000, paidAmount: 2_500_000, debt: 10_000_000 });
    expect((await call(accountantId, "GET", "/api/inventory/suppliers")).body.totalDebt).toBe(12_000_000);

    const blocked = await call(accountantId, "DELETE", `/api/inventory/vouchers/${voucherId}/opening-debt`);
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toMatch(/lần trả/);
    expect(await prisma.stockVoucher.count({ where: { id: voucherId } })).toBe(1);

    // Xóa lần trả ghi nhầm → nợ quay lại đủ → xóa được khoản nợ.
    const undo = await call(accountantId, "DELETE", `/api/inventory/vouchers/${voucherId}/payments/${paid.body.paymentId}`);
    expect(undo.body).toMatchObject({ paidAmount: 0, debt: 12_500_000 });
    const removed = await call(accountantId, "DELETE", `/api/inventory/vouchers/${voucherId}/opening-debt`);
    expect(removed.status).toBe(200);
    expect(await prisma.stockVoucher.count({ where: { id: voucherId } })).toBe(0);
    const after = await call(accountantId, "GET", "/api/inventory/suppliers");
    expect(after.body.totalDebt).toBe(2_000_000);
    expect(after.body.items[0]).toMatchObject({ debt: 2_000_000, debtVoucherCount: 1 });
  });

  it("phiếu nhập kho thật không xóa được bằng đường xóa nợ đầu kỳ", async () => {
    const real = await prisma.stockVoucher.create({
      data: {
        id: `sv${randomUUID().replace(/-/g, "").slice(0, 22)}`,
        ownerId,
        code: `PN-${TAG.slice(-8)}`,
        type: "IMPORT",
        reason: "nhập thử",
        lineCount: 1,
        totalQuantity: 1,
        totalCost: 40_000,
        supplierId,
        supplierName: "Xưởng may Tân Bình",
        paidAmount: 0,
        debtAmount: 40_000,
      },
    });
    expect(real.kind).toBe("STOCK");
    const r = await call(ownerId, "DELETE", `/api/inventory/vouchers/${real.id}/opening-debt`);
    expect(r.status).toBe(400);
    expect(await prisma.stockVoucher.count({ where: { id: real.id } })).toBe(1);
    // Lọc "Phiếu nhập" chỉ ra phiếu kho thật; không lọc thì ra cả hai loại.
    expect((await call(ownerId, "GET", "/api/inventory/vouchers?type=IMPORT")).body.items.map((v: Body) => v.kind)).toEqual(["STOCK"]);
    expect((await call(ownerId, "GET", "/api/inventory/vouchers")).body.total).toBe(2);
  });
});
