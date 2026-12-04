// ============================================================
// BÁN TẠI QUẦY — tầng HTTP (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 17 + 19).
// Chạy app Express thật trên cổng ngẫu nhiên. Kiểm ba nhóm:
//   1. Cổng quyền: lá `warehouse.pos` mở cả nhóm /api/pos; shop CHƯA nối sàn vẫn dùng được (không requireChannel);
//      thu ngân không thấy giá vốn, không thấy hóa đơn của người khác.
//   2. Lời trả về của route: mã lỗi + dữ liệu kèm để màn bán hiện đúng hộp cảnh báo.
//   3. Chốt chặn ở đường CŨ: ngắt / xóa gian quầy, đổi trạng thái tay, nhận hàng hoàn, cổng đơn thử,
//      tự xuất hóa đơn điện tử, thư nhắc nối gian.
// Dữ liệu tự tạo và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ShippingStatus } from "@prisma/client";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import { posCanOf } from "../../lib/pos-access";
import { autoIssueCandidateWhere } from "../../workers/invoice-auto-issue";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pos_sales" LIMIT 1`;
    await prisma.$queryRaw`SELECT "isPos" FROM "Channel" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-pos-http-${Date.now()}`;

type Body = Record<string, any>;

describe.skipIf(!dbReady)("Bán tại quầy — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let cashierId = "";
  let cashier2Id = "";
  let noPosStaffId = "";
  let productId = "";
  let barcode = "";
  let sku = "";
  let saleId = "";
  let posChannelId = "";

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

  const cart = (over: Body = {}) => ({
    clientSaleId: randomUUID(),
    lines: [{ productId, quantity: 2, price: 100_000 }],
    cash: 200_000,
    expectedTotal: 200_000,
    ...over,
  });

  const stock = async () => (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).quantityInStock;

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
    cashier2Id = await mkUser("thu-ngan-2", { role: "SALES", ownerId, permissions: ["warehouse.pos"] });
    noPosStaffId = await mkUser("kho", { role: "SALES", ownerId, permissions: ["orders", "warehouse.products", "warehouse.returns"] });

    sku = `${TAG}-AO`.toUpperCase();
    const p = await prisma.product.create({
      data: {
        userId: ownerId,
        skuCode: sku,
        productName: `TEST Áo quầy ${TAG}`,
        variantName: "Đen · M",
        sellingPrice: 100_000,
        costPrice: 61_234,
        quantityInStock: 10,
      },
    });
    productId = p.id;
    barcode = p.barcode ?? "";
  });

  afterAll(async () => {
    if (ownerId) {
      await prisma.posShift.deleteMany({ where: { ownerId } });
      await prisma.posReturn.deleteMany({ where: { ownerId } });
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

  describe("cổng quyền", () => {
    it("chưa đăng nhập → 401; nhân viên không có lá warehouse.pos → 403 ở MỌI đường của nhóm", async () => {
      expect((await call(null, "GET", "/api/pos/context")).status).toBe(401);
      const routes: [string, string][] = [
        ["GET", "/api/pos/context"],
        ["POST", "/api/pos/enable"],
        ["PUT", "/api/pos/settings/bank"],
        ["GET", "/api/pos/products"],
        ["GET", "/api/pos/products/variants?key=x"],
        ["GET", "/api/pos/products/lookup?code=x"],
        ["POST", "/api/pos/sales"],
        ["GET", "/api/pos/sales"],
        ["GET", "/api/pos/sales/summary"],
        ["GET", "/api/pos/sales/abc"],
        ["POST", "/api/pos/sales/abc/cancel"],
        ["POST", "/api/pos/sales/abc/returns"],
        ["GET", "/api/pos/shifts"],
        ["GET", "/api/pos/shifts/current"],
        ["POST", "/api/pos/shifts/open"],
        ["POST", "/api/pos/shifts/abc/close"],
      ];
      for (const [method, path] of routes) {
        const r = await call(noPosStaffId, method, path, method === "GET" ? undefined : {});
        expect(r.status, `${method} ${path}`).toBe(403);
      }
    });

    it("shop CHƯA có gian nào: thu ngân chỉ có lá warehouse.pos vẫn mở được quầy; mở quầy chưa tạo gian", async () => {
      expect(await prisma.channel.count({ where: { userId: ownerId } })).toBe(0);
      const ctx = await call(cashierId, "GET", "/api/pos/context");
      expect(ctx.status).toBe(200);
      expect(ctx.body).toEqual({
        channel: null,
        cashierName: "TEST thu-ngan",
        isOwner: false,
        // Việc người này được làm — app mobile vẽ nút theo khối này (lát A 03/12/2026, lib/pos-access.ts).
        can: posCanOf({ isOwner: false }),
        hasProducts: true,
        hasAnyChannel: false,
        bank: null,
        store: { name: null, address: null, phone: null },
      });
      expect(ctx.body.can).toMatchObject({ sell: true, cancelAny: false, refundAny: false, viewAllSales: false, settings: false });
      const ownerCtx = (await call(ownerId, "GET", "/api/pos/context")).body;
      expect(ownerCtx.isOwner).toBe(true);
      expect(ownerCtx.can).toEqual(posCanOf({ isOwner: true }));
      expect(await prisma.channel.count({ where: { userId: ownerId } })).toBe(0);
    });
  });

  describe("lưới hàng", () => {
    it("mỗi MẪU một thẻ; tìm theo TỪNG TỪ không cần thứ tự; phân loại lấy riêng; KHÔNG trả giá vốn", async () => {
      const name = `TEST Áo quầy ${TAG}`;
      const q = (text: string) => call(cashierId, "GET", `/api/pos/products?q=${encodeURIComponent(text)}`);

      // Một phân loại đang bán → thẻ kèm luôn sản phẩm: bấm là vào giỏ, không cần hộp chọn.
      const one = await q("áo quầy");
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({ nextOffset: null, capped: false });
      expect(one.body.groups).toEqual([
        {
          key: productId,
          name,
          imageUrl: null,
          variantCount: 1,
          minPrice: 100_000,
          maxPrice: 100_000,
          available: 10,
          product: expect.objectContaining({ id: productId, skuCode: sku, variantName: "Đen · M", price: 100_000, available: 10 }),
        },
      ]);
      expect(JSON.stringify(one.body)).not.toMatch(/cost|61234/i);

      // Thêm phân loại thứ hai cùng mẫu (giá khác, đang giữ 2 cho đơn sàn) + một phân loại đã tắt bán.
      const groupKey = name.toLowerCase();
      const l = await prisma.product.create({
        data: {
          userId: ownerId,
          skuCode: `${sku}-L`,
          productName: name,
          variantName: "Đen · L",
          groupKey,
          sellingPrice: 120_000,
          costPrice: 61_234,
          quantityInStock: 5,
          holdQuantity: 2,
        },
      });
      const off = await prisma.product.create({
        data: {
          userId: ownerId,
          skuCode: `${sku}-XL`,
          productName: name,
          variantName: "Đen · XL",
          groupKey,
          sellingPrice: 990_000,
          quantityInStock: 50,
          isActive: false,
        },
      });
      await prisma.product.update({ where: { id: productId }, data: { groupKey } });
      try {
        const two = await q("quầy áo"); // đảo thứ tự từ vẫn ra
        expect(two.body.groups).toEqual([
          expect.objectContaining({ key: groupKey, variantCount: 2, minPrice: 100_000, maxPrice: 120_000, available: 13, product: null }),
        ]);
        // Từ thứ hai chỉ khớp phân loại L → thẻ thu về đúng một phân loại.
        const onlyL = await q(`quầy ${sku}-L`);
        expect(onlyL.body.groups).toEqual([
          expect.objectContaining({ variantCount: 1, product: expect.objectContaining({ id: l.id, price: 120_000, available: 3 }) }),
        ]);
        expect((await q("quầy khong-co-tu-nay")).body.groups).toEqual([]);
        // Ký tự đại diện của LIKE không được hiểu là "gì cũng khớp".
        expect((await q("%")).body.groups).toEqual([]);

        const variants = await call(cashierId, "GET", `/api/pos/products/variants?key=${encodeURIComponent(groupKey)}`);
        expect(variants.status).toBe(200);
        expect(variants.body.truncated).toBe(false);
        expect(variants.body.products.map((v: Body) => v.id)).toEqual([productId, l.id]); // M trước L (thứ tự cỡ trên kệ), không có XL đã tắt
        expect(JSON.stringify(variants.body)).not.toMatch(/cost|61234/i);
        expect((await call(cashierId, "GET", "/api/pos/products/variants")).status).toBe(400);
        // Khóa lạ → rỗng, không lỗi.
        expect((await call(cashierId, "GET", "/api/pos/products/variants?key=khong-co")).body.products).toEqual([]);

        // Tra mã: đúng mã vạch, đúng SKU (kể cả gõ thường); mã của món đã tắt → không khớp nhưng báo "đang tắt".
        for (const code of [barcode, sku, sku.toLowerCase()]) {
          const hit = await call(cashierId, "GET", `/api/pos/products/lookup?code=${encodeURIComponent(code)}`);
          expect(hit.body.matches?.map((m: Body) => m.id), code).toEqual([productId]);
          expect(hit.body.inactive).toBe(0);
          expect(JSON.stringify(hit.body)).not.toMatch(/cost|61234/i);
        }
        expect((await call(cashierId, "GET", `/api/pos/products/lookup?code=${sku}-XL`)).body).toEqual({ matches: [], inactive: 1 });
        expect((await call(cashierId, "GET", "/api/pos/products/lookup?code=khong-co-ma-nay")).body).toEqual({ matches: [], inactive: 0 });
        expect((await call(cashierId, "GET", "/api/pos/products/lookup")).status).toBe(400);
      } finally {
        await prisma.product.deleteMany({ where: { id: { in: [l.id, off.id] } } });
        await prisma.product.update({ where: { id: productId }, data: { groupKey: null } });
      }
    });

    it("lưới kéo theo lượt 20 thẻ, không lặp, không sót", async () => {
      const prefix = `TEST Trang ${TAG}`;
      await prisma.product.createMany({
        data: Array.from({ length: 25 }, (_, i) => ({
          userId: ownerId,
          skuCode: `${sku}-P${String(i).padStart(2, "0")}`,
          productName: `${prefix} ${String(i).padStart(2, "0")}`,
          sellingPrice: 1_000 + i,
          quantityInStock: 1,
        })),
      });
      try {
        const p1 = await call(cashierId, "GET", `/api/pos/products?q=${encodeURIComponent(prefix)}`);
        expect(p1.body.groups).toHaveLength(20);
        expect(p1.body.nextOffset).toBe(20);
        const p2 = await call(cashierId, "GET", `/api/pos/products?q=${encodeURIComponent(prefix)}&offset=20`);
        expect(p2.body.groups).toHaveLength(5);
        expect(p2.body.nextOffset).toBeNull();
        const names = [...p1.body.groups, ...p2.body.groups].map((g: Body) => g.name);
        expect(new Set(names).size).toBe(25);
        expect(names).toEqual([...names].sort());
      } finally {
        await prisma.product.deleteMany({ where: { userId: ownerId, productName: { startsWith: prefix } } });
      }
    });
  });

  describe("lập / xem / hủy hóa đơn", () => {
    it("body sai → 400; giá đã đổi → 409 kèm giá cũ, giá mới; không ghi gì", async () => {
      expect((await call(cashierId, "POST", "/api/pos/sales", {})).body).toMatchObject({ code: "INVALID_INPUT" });
      const stale = await call(cashierId, "POST", "/api/pos/sales", cart({ lines: [{ productId, quantity: 2, price: 90_000 }], cash: 180_000, expectedTotal: 180_000 }));
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: "PRICE_CHANGED", changes: [{ productId, cartPrice: 90_000, currentPrice: 100_000 }] });
      const short = await call(cashierId, "POST", "/api/pos/sales", cart({ lines: [{ productId, quantity: 11, price: 100_000 }], cash: 1_100_000, expectedTotal: 1_100_000 }));
      expect(short.status).toBe(409);
      expect(short.body).toMatchObject({ code: "INSUFFICIENT_STOCK", lines: [{ productId, quantity: 11, available: 10 }] });
      expect(await stock()).toBe(10);
      expect(await prisma.channel.count({ where: { userId: ownerId } })).toBe(0);
    });

    it("thu ngân bán được: 201; gửi lại cùng mã chống trùng: 200 + đúng hóa đơn đó; kho trừ một lần", async () => {
      const body = cart();
      const first = await call(cashierId, "POST", "/api/pos/sales", body);
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({ replayed: false, sale: { total: 200_000, cashierId, lineCount: 1, totalQuantity: 2 } });
      expect(JSON.stringify(first.body)).not.toMatch(/cost|61234/i);
      saleId = first.body.sale.orderId;

      const again = await call(cashierId, "POST", "/api/pos/sales", body);
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ replayed: true, sale: { orderId: saleId } });
      expect(await stock()).toBe(8);

      const pos = await prisma.channel.findMany({ where: { userId: ownerId } });
      expect(pos).toHaveLength(1);
      expect(pos[0]).toMatchObject({ isPos: true, apiToken: null });
      posChannelId = pos[0].id;
      expect((await call(cashierId, "GET", "/api/pos/context")).body.channel).toEqual({ id: posChannelId, shopName: pos[0].shopName });
    });

    it("lịch sử, tổng kết, xem lại: người bán khác không thấy hóa đơn này; chủ shop thấy", async () => {
      const mine = await call(cashierId, "GET", "/api/pos/sales");
      expect(mine.body.sales.map((s: Body) => s.orderId)).toEqual([saleId]);
      expect((await call(cashier2Id, "GET", "/api/pos/sales")).body.sales).toEqual([]);
      expect((await call(cashier2Id, "GET", `/api/pos/sales/${saleId}`)).status).toBe(404);
      const seen = await call(ownerId, "GET", `/api/pos/sales/${saleId}`);
      expect(seen.body.sale.lines).toEqual([expect.objectContaining({ skuCode: sku, quantity: 2, price: 100_000, amount: 200_000 })]);

      expect((await call(cashierId, "GET", "/api/pos/sales/summary")).body).toMatchObject({ saleCount: 1, cancelledCount: 0, revenue: 200_000, cash: 200_000, transfer: 0 });
      expect((await call(cashier2Id, "GET", "/api/pos/sales/summary")).body).toMatchObject({ saleCount: 0, revenue: 0, cash: 0 });
    });
  });

  describe("chốt chặn ở các đường cũ", () => {
    it("R3 — không ngắt, không xóa được gian quầy", async () => {
      const off = await call(ownerId, "POST", `/api/channels/${posChannelId}/disconnect`, {});
      expect(off.status).toBe(409);
      expect(off.body.code).toBe("POS_CHANNEL");
      // Kể cả khi gian đã ở trạng thái ngắt (xóa tài khoản rồi khôi phục) cũng không xóa được.
      await prisma.channel.update({ where: { id: posChannelId }, data: { status: "DISCONNECTED" } });
      const del = await call(ownerId, "DELETE", `/api/channels/${posChannelId}`);
      expect(del.status).toBe(409);
      expect(del.body.code).toBe("POS_CHANNEL");
      await prisma.channel.update({ where: { id: posChannelId }, data: { status: "ACTIVE" } });
      expect(await prisma.order.count({ where: { channelId: posChannelId } })).toBe(1);
    });

    it("R6 — đổi trạng thái tay, nhận hàng hoàn lẻ, quét nhận kiện hoàn đều bị chặn với hóa đơn quầy; kho và đơn không đổi", async () => {
      for (const shippingStatus of ["CANCELLED", "SHIPPING"]) {
        const r = await call(ownerId, "PATCH", `/api/orders/${saleId}/status`, { shippingStatus });
        expect(r.status, shippingStatus).toBe(409);
        expect(r.body.code).toBe("POS_ORDER");
      }
      const ret = await call(ownerId, "POST", `/api/orders/${saleId}/return`, { condition: "INTACT" });
      expect([ret.status, ret.body.code]).toEqual([409, "POS_ORDER"]);
      const recv = await call(ownerId, "POST", `/api/warehouse/returns/${saleId}/receive`, {});
      expect([recv.status, recv.body.code]).toEqual([409, "POS_ORDER"]);

      expect(await stock()).toBe(8);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: saleId } })).toMatchObject({
        shippingStatus: ShippingStatus.DELIVERED,
        returnStatus: "NONE",
        stockRestoredAt: null,
      });
    });

    it("R4 — cổng đơn thử không nhận gian quầy (kể cả khi ai đó gán được token cho gian)", async () => {
      const body = { channelId: posChannelId, webhookToken: "", items: [{ channelSku: sku, quantity: 1 }] };
      expect((await call(null, "POST", "/api/webhooks/mock-order", body)).status).toBe(401);
      await prisma.channel.update({ where: { id: posChannelId }, data: { apiToken: "lo-token" } });
      expect((await call(null, "POST", "/api/webhooks/mock-order", { ...body, webhookToken: "lo-token" })).status).toBe(401);
      await prisma.channel.update({ where: { id: posChannelId }, data: { apiToken: null } });
      expect(await prisma.order.count({ where: { channelId: posChannelId } })).toBe(1);
      expect(await stock()).toBe(8);
    });

    it("R5 — hóa đơn quầy không nằm trong tập tự phát hành hóa đơn điện tử", async () => {
      const where = autoIssueCandidateWhere({ ownerId, trigger: "DELIVERED", autoIssueEnabledAt: null }, new Date());
      expect(where.channel).toEqual({ userId: ownerId, isPos: false });
      expect(await prisma.order.count({ where })).toBe(0);
      // Đối chứng: bỏ điều kiện gian quầy thì chính hóa đơn này lọt vào → điều kiện là thứ đang chặn.
      expect(await prisma.order.count({ where: { ...where, channel: { userId: ownerId } } })).toBe(1);
    });

    it("R22 — shop chỉ có gian quầy vẫn thuộc diện nhận thư nhắc nối gian sàn", async () => {
      const stillNoMarketplace = await prisma.user.count({ where: { id: ownerId, channels: { none: { isPos: false } } } });
      expect(stillNoMarketplace).toBe(1);
      expect(await prisma.user.count({ where: { id: ownerId, channels: { none: {} } } })).toBe(0);
    });
  });

  describe("hủy qua HTTP", () => {
    it("thiếu lý do → 400; người bán khác → 403; chính người bán hủy trong ngày → cộng lại tồn; bấm lại không cộng lần hai", async () => {
      expect((await call(cashierId, "POST", `/api/pos/sales/${saleId}/cancel`, {})).body.code).toBe("INVALID_INPUT");
      const other = await call(cashier2Id, "POST", `/api/pos/sales/${saleId}/cancel`, { reason: "không phải của tôi" });
      expect([other.status, other.body.code]).toEqual([403, "CANCEL_FORBIDDEN"]);
      expect(await stock()).toBe(8);

      const ok = await call(cashierId, "POST", `/api/pos/sales/${saleId}/cancel`, { reason: "Khách trả lại ngay" });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ alreadyCancelled: false, sale: { orderId: saleId, cancelReason: "Khách trả lại ngay" } });
      expect(await stock()).toBe(10);

      const twice = await call(ownerId, "POST", `/api/pos/sales/${saleId}/cancel`, { reason: "bấm lại" });
      expect(twice.body.alreadyCancelled).toBe(true);
      expect(await stock()).toBe(10);
      expect((await call(cashierId, "GET", "/api/pos/sales/summary")).body).toMatchObject({ saleCount: 0, cancelledCount: 1, revenue: 0, cash: 0 });
      expect((await call(ownerId, "POST", "/api/pos/sales/khong-co/cancel", { reason: "thử" })).status).toBe(404);
    });
  });

  describe("shop chưa có gian nào bật quầy + tài khoản nhận chuyển khoản (lát 1b)", () => {
    let owner2 = "";
    let cashierOf2 = "";

    afterAll(async () => {
      if (!owner2) return;
      await prisma.posSetting.deleteMany({ where: { ownerId: owner2 } });
      await prisma.channel.deleteMany({ where: { userId: owner2 } });
      await prisma.user.deleteMany({ where: { ownerId: owner2 } });
      await prisma.user.deleteMany({ where: { id: owner2 } });
    });

    it("chưa bật: Tổng kho còn bị gác; chỉ chủ shop bật được; bật xong dùng được app nhưng vẫn tính là CHƯA nối sàn", async () => {
      const mk = async (tag: string, extra: Body = {}) =>
        (
          await prisma.user.create({
            data: { email: `${TAG}-${tag}@hubsell.test`, passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
            select: { id: true },
          })
        ).id;
      owner2 = await mk("chu-2");
      cashierOf2 = await mk("thu-ngan-chu-2", { role: "SALES", ownerId: owner2, permissions: ["warehouse.pos"] });

      // owner2 vừa tạo = đăng ký sau mốc "khách mới" → cờ màn chọn bật (04/12/2026, lib/onboarding-choice.ts).
      expect((await call(owner2, "GET", "/api/auth/me")).body).toMatchObject({ hasChannels: false, hasMarketplaceChannel: false, onboardingChoice: true });
      // Chủ shop đăng ký TRƯỚC mốc: cờ tắt, kể cả khi người gọi là nhân viên vừa được tạo hôm nay.
      await prisma.user.update({ where: { id: owner2 }, data: { createdAt: new Date("2026-10-01T00:00:00Z") } });
      expect((await call(owner2, "GET", "/api/auth/me")).body.onboardingChoice).toBe(false);
      expect((await call(cashierOf2, "GET", "/api/auth/me")).body.onboardingChoice).toBe(false);
      expect((await call(owner2, "GET", "/api/products")).body.code).toBe("NO_CHANNEL");
      expect((await call(owner2, "GET", "/api/pos/context")).body).toMatchObject({ channel: null, hasProducts: false, hasAnyChannel: false, bank: null });

      const denied = await call(cashierOf2, "POST", "/api/pos/enable", {});
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe("OWNER_ONLY");
      expect(await prisma.channel.count({ where: { userId: owner2 } })).toBe(0);

      const on = await call(owner2, "POST", "/api/pos/enable", {});
      expect(on.status).toBe(200);
      const again = await call(owner2, "POST", "/api/pos/enable", {});
      expect(again.body.channel).toEqual(on.body.channel);
      const rows = await prisma.channel.findMany({ where: { userId: owner2 } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ isPos: true, channelName: "OFFLINE", apiToken: null, status: "ACTIVE" });

      expect((await call(owner2, "GET", "/api/auth/me")).body).toMatchObject({ hasChannels: true, hasMarketplaceChannel: false });
      expect((await call(cashierOf2, "GET", "/api/auth/me")).body).toMatchObject({ hasChannels: true, hasMarketplaceChannel: false });
      expect((await call(owner2, "GET", "/api/products")).status).toBe(200);
    });

    it("shop đã nối sàn: hasMarketplaceChannel = true", async () => {
      const ch = await prisma.channel.create({
        data: { userId: owner2, channelName: "SHOPEE", shopName: `TEST san ${TAG}`, status: "ACTIVE" },
      });
      expect((await call(owner2, "GET", "/api/auth/me")).body).toMatchObject({ hasChannels: true, hasMarketplaceChannel: true });
      await prisma.channel.delete({ where: { id: ch.id } });
    });

    it("tài khoản nhận chuyển khoản: thu ngân không sửa được nhưng đọc được; sai hình dạng → 400; gỡ được", async () => {
      const bank = { bankBin: "970436", bankAccountNumber: "0123 456 789", bankAccountName: " TEST CUA HANG " };
      expect((await call(cashierOf2, "PUT", "/api/pos/settings/bank", bank)).status).toBe(403);
      const bad = await call(owner2, "PUT", "/api/pos/settings/bank", { ...bank, bankAccountNumber: "12" });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe("INVALID_INPUT");
      expect((await call(owner2, "GET", "/api/pos/context")).body.bank).toBeNull();

      const saved = { bankBin: "970436", bankAccountNumber: "0123456789", bankAccountName: "TEST CUA HANG" };
      const ok = await call(owner2, "PUT", "/api/pos/settings/bank", bank);
      expect(ok.status).toBe(200);
      expect(ok.body.bank).toEqual(saved);
      expect((await call(cashierOf2, "GET", "/api/pos/context")).body.bank).toEqual(saved);
      // Shop khác không thấy.
      expect((await call(cashierId, "GET", "/api/pos/context")).body.bank).toBeNull();

      const cleared = await call(owner2, "PUT", "/api/pos/settings/bank", { clear: true });
      expect(cleared.body.bank).toBeNull();
      expect((await call(owner2, "GET", "/api/pos/context")).body.bank).toBeNull();
    });
  });

  describe("trả hàng + ca bán hàng qua HTTP (lát 3)", () => {
    let returnSaleId = "";
    let itemId = "";

    it("trả hàng: body sai → 400; người bán khác → 403; đúng → 201 kèm phiếu + hóa đơn mới; gửi lại → 200; xem lại hóa đơn thấy phiếu trả", async () => {
      const before = await stock();
      const made = await call(cashierId, "POST", "/api/pos/sales", cart({ lines: [{ productId, quantity: 3, price: 100_000 }], cash: 300_000, expectedTotal: 300_000 }));
      expect(made.status).toBe(201);
      returnSaleId = made.body.sale.orderId;
      itemId = made.body.sale.lines[0].orderItemId;
      expect(made.body.sale.lines[0]).toMatchObject({ returnedQuantity: 0 });

      const body = { clientRef: randomUUID(), lines: [{ orderItemId: itemId, quantity: 1 }], reason: "Khách đổi ý", refundMethod: "CASH", expectedGoodsValue: 100_000, expectedRefund: 100_000 };
      expect((await call(cashierId, "POST", `/api/pos/sales/${returnSaleId}/returns`, {})).body.code).toBe("INVALID_INPUT");
      expect((await call(cashierId, "POST", `/api/pos/sales/${returnSaleId}/returns`, { ...body, reason: "" })).status).toBe(400);
      const other = await call(cashier2Id, "POST", `/api/pos/sales/${returnSaleId}/returns`, body);
      expect([other.status, other.body.code]).toEqual([403, "RETURN_FORBIDDEN"]);
      const wrong = await call(cashierId, "POST", `/api/pos/sales/${returnSaleId}/returns`, { ...body, expectedGoodsValue: 90_000, expectedRefund: 90_000 });
      expect([wrong.status, wrong.body.code, wrong.body.serverGoodsValue]).toEqual([409, "RETURN_VALUE_MISMATCH", 100_000]);
      expect(await stock()).toBe(before - 3);

      const ok = await call(cashierId, "POST", `/api/pos/sales/${returnSaleId}/returns`, body);
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({
        replayed: false,
        ret: { goodsValue: 100_000, refundCash: 100_000, debtReduced: 0, totalQuantity: 1, reason: "Khách đổi ý" },
        sale: { orderId: returnSaleId, returnedAmount: 100_000, returnedQuantity: 1 },
      });
      expect(ok.body.returns).toHaveLength(1);
      expect(JSON.stringify(ok.body)).not.toMatch(/cost|61234/i);
      const again = await call(cashierId, "POST", `/api/pos/sales/${returnSaleId}/returns`, body);
      expect([again.status, again.body.replayed, again.body.ret.id]).toEqual([200, true, ok.body.ret.id]);
      expect(await stock()).toBe(before - 2);

      const seen = await call(cashierId, "GET", `/api/pos/sales/${returnSaleId}`);
      expect(seen.body).toMatchObject({ cancelDenied: null, returnDenied: null, sale: { returnedQuantity: 1 } });
      expect(seen.body.returns.map((r: Body) => r.code)).toEqual([ok.body.ret.code]);
      expect(seen.body.sale.lines[0]).toMatchObject({ orderItemId: itemId, quantity: 3, returnedQuantity: 1 });

      const over = await call(ownerId, "POST", `/api/pos/sales/${returnSaleId}/returns`, { ...body, clientRef: randomUUID(), lines: [{ orderItemId: itemId, quantity: 3 }], expectedGoodsValue: 300_000, expectedRefund: 300_000 });
      expect([over.status, over.body.code, over.body.maxQuantity]).toEqual([409, "OVER_QUANTITY", 2]);
      const cancel = await call(ownerId, "POST", `/api/pos/sales/${returnSaleId}/cancel`, { reason: "thử hủy" });
      expect([cancel.status, cancel.body.code]).toEqual([409, "HAS_RETURNS"]);

      const summary = (await call(cashierId, "GET", "/api/pos/sales/summary")).body;
      expect(summary.returns).toEqual({ count: 1, goodsValue: 100_000, refundCash: 100_000, refundTransfer: 0, debtReduced: 0 });
      expect((await call(cashier2Id, "GET", "/api/pos/sales/summary")).body.returns.count).toBe(0);
    });

    it("ca: mở → số sống → kết ca lệch số màn hình → 409 kèm số mới → kết đúng; người bán khác không thấy, không kết được", async () => {
      expect((await call(cashierId, "GET", "/api/pos/shifts/current")).body).toEqual({ shift: null });
      expect((await call(cashierId, "POST", "/api/pos/shifts/open", { openingCash: -5 })).status).toBe(400);
      const opened = await call(cashierId, "POST", "/api/pos/shifts/open", { openingCash: 100_000 });
      expect(opened.status).toBe(201);
      const shiftId = opened.body.shift.id;
      expect((await call(cashierId, "POST", "/api/pos/shifts/open", { openingCash: 999 })).body).toMatchObject({ alreadyOpen: true, shift: { id: shiftId, openingCash: 100_000 } });

      await call(cashierId, "POST", "/api/pos/sales", cart());
      const live = (await call(cashierId, "GET", "/api/pos/shifts/current")).body.shift;
      expect(live).toMatchObject({ cashIn: 200_000, cashRefund: 0, saleCount: 1, expectedCash: 300_000, closedAt: null });

      expect((await call(cashierId, "POST", `/api/pos/shifts/${shiftId}/close`, {})).status).toBe(400);
      const forbidden = await call(cashier2Id, "POST", `/api/pos/shifts/${shiftId}/close`, { countedCash: 0, expectedCash: 0 });
      expect([forbidden.status, forbidden.body.code]).toEqual([403, "SHIFT_FORBIDDEN"]);
      const stale = await call(cashierId, "POST", `/api/pos/shifts/${shiftId}/close`, { countedCash: 100_000, expectedCash: 100_000 });
      expect([stale.status, stale.body.code, stale.body.expectedCash]).toEqual([409, "EXPECTED_CHANGED", 300_000]);

      const closed = await call(cashierId, "POST", `/api/pos/shifts/${shiftId}/close`, { countedCash: 305_000, expectedCash: 300_000, note: "thừa 5k" });
      expect(closed.status).toBe(200);
      expect(closed.body).toMatchObject({ alreadyClosed: false, shift: { expectedCash: 300_000, countedCash: 305_000, difference: 5_000, note: "thừa 5k" } });

      const mine = await call(cashierId, "GET", "/api/pos/shifts?page=1&pageSize=20");
      expect(mine.body).toMatchObject({ total: 1, page: 1, pageSize: 20, pageCount: 1, totalCapped: false });
      expect(mine.body.shifts[0]).toMatchObject({ id: shiftId, difference: 5_000 });
      expect((await call(cashier2Id, "GET", "/api/pos/shifts")).body.shifts).toEqual([]);
      expect((await call(ownerId, "GET", "/api/pos/shifts")).body.total).toBe(1);
    });
  });
});
