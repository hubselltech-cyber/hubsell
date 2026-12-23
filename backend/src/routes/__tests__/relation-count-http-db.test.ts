// ============================================================
// ĐẾM DÒNG CON KHÔNG DÙNG `_count` QUAN HỆ — tầng HTTP (23/12/2026, lib/relation-count.ts,
// docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.13). Khách đứng 46 giây ở màn "Sửa sản phẩm" vì câu
// đếm gom cả bảng ChannelProduct của mọi shop. Đổi cách đếm thì CON SỐ khách thấy phải y như cũ:
//   1. GET  /api/products/:id/group      — "đang nối N SKU sàn" của từng phân loại.
//   2. DELETE /api/products/:id + POST /api/products/bulk — lý do không xóa được (dòng đơn, SKU sàn).
//   3. GET  /api/sao-chep-san-pham/channels — số sản phẩm của từng gian.
//   4. GET  /api/inventory/sync-settings — số SKU đã nối (chỉ dòng đang bán, có mã sàn).
//   5. DELETE /api/stock-locations/:id   — còn vị trí con thì chặn.
// Kèm một shop LẠ có dữ liệu cùng kiểu: số của shop này không được lẫn sang.
// Chạy app Express thật trên cổng ngẫu nhiên, dữ liệu tự tạo và tự dọn. Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { productGroupKey } from "../../lib/product-group";
import {
  countChannelProductsByChannel,
  countChannelProductsByProduct,
  countChannelsByOwner,
  countKocSamplesByProduct,
  countOrderItemsByProduct,
  countStaffAndProductsByOwner,
} from "../../lib/relation-count";
import { signToken } from "../../middleware/auth";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
})();
if (!dbReady) console.log("[relation-count-http-db.test] BỎ QUA: không nối được DB dev");

const TAG = `test-relcount-${Date.now()}`;
const NAME = `TEST áo đếm ${TAG}`;

describe.skipIf(!dbReady)("đếm dòng con theo danh sách cha — số khách thấy giữ nguyên", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let strangerId = "";
  let channelId = "";
  let emptyChannelId = "";
  let idM = "";
  let idL = "";
  let idFree = "";
  let idFree2 = "";
  let parentLoc = "";
  let leafLoc = "";

  async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${signToken(ownerId)}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  const mkUser = async (suffix: string, extra: Record<string, unknown> = {}) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${suffix}@hubsell.test`, passwordHash: "x", fullName: `TEST ${suffix}`, role: "ADMIN", ...extra },
        select: { id: true },
      })
    ).id;
  const mkProduct = async (userId: string, code: string, name: string, variant: string | null) =>
    (
      await prisma.product.create({
        data: { userId, skuCode: `${TAG}-${code}`.toUpperCase(), productName: name, variantName: variant, groupKey: productGroupKey(name, variant) },
        select: { id: true },
      })
    ).id;
  const mkChannel = async (userId: string, shop: string) =>
    (
      await prisma.channel.create({
        data: { userId, channelName: "SHOPEE", shopName: `TEST ${TAG} ${shop}`, status: "ACTIVE" },
        select: { id: true },
      })
    ).id;
  const mkListing = (chId: string, key: string, extra: Record<string, unknown> = {}) =>
    prisma.channelProduct.create({
      data: { channelId: chId, channelSku: `${TAG}-${key}`, productName: "TEST áo trên sàn", externalId: `9${Date.now()}-${key}`, ...extra },
    });

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    ownerId = await mkUser("chu");
    strangerId = await mkUser("la");
    await mkUser("nv", { ownerId, role: "SALES", staffUsername: "nv1" });

    idM = await mkProduct(ownerId, "m", NAME, "M");
    idL = await mkProduct(ownerId, "l", NAME, "L");
    idFree = await mkProduct(ownerId, "tu-do", `${NAME} rời`, null);
    idFree2 = await mkProduct(ownerId, "tu-do-2", `${NAME} rời hai`, null);

    channelId = await mkChannel(ownerId, "chinh");
    emptyChannelId = await mkChannel(ownerId, "trong");
    // Gian chính: 4 dòng sàn — M nối 2 dòng (1 đang bán, 1 sàn đã gỡ), 1 dòng chưa nối, 1 dòng nối nhưng thiếu mã sàn.
    await mkListing(channelId, "m-ban", { productId: idM });
    await mkListing(channelId, "m-go", { productId: idM, status: "DELISTED" });
    await mkListing(channelId, "chua-noi");
    await mkListing(channelId, "l-thieu-ma", { productId: idL, externalId: null });

    // Một dòng đơn dính vào M.
    await prisma.order.create({
      data: {
        channelId,
        orderCode: `TEST-${TAG}-1`,
        customerName: "Khách test",
        itemCount: 1,
        items: { create: [{ productId: idM, channelSku: `${TAG}-m-ban`, productName: "TEST áo", quantity: 1, price: 100_000 }] },
      },
    });

    // Shop lạ: cùng kiểu dữ liệu, nhiều hơn hẳn — không được lẫn vào số của shop đang xét.
    const strangerProduct = await mkProduct(strangerId, "la", NAME, "M");
    const strangerChannel = await mkChannel(strangerId, "la");
    for (let i = 0; i < 5; i++) await mkListing(strangerChannel, `la-${i}`, { productId: strangerProduct });

    parentLoc = (await prisma.stockLocation.create({ data: { userId: ownerId, name: `TEST kệ ${TAG}` }, select: { id: true } })).id;
    leafLoc = (
      await prisma.stockLocation.create({ data: { userId: ownerId, name: `TEST ô ${TAG}`, parentId: parentLoc }, select: { id: true } })
    ).id;
  });

  afterAll(async () => {
    const owners = [ownerId, strangerId].filter(Boolean);
    if (owners.length) {
      const channels = await prisma.channel.findMany({ where: { userId: { in: owners } }, select: { id: true } });
      const chIds = channels.map((c) => c.id);
      await prisma.order.deleteMany({ where: { channelId: { in: chIds } } });
      await prisma.channelProduct.deleteMany({ where: { channelId: { in: chIds } } });
      await prisma.stockLocation.deleteMany({ where: { userId: { in: owners }, parentId: { not: null } } });
      await prisma.stockLocation.deleteMany({ where: { userId: { in: owners } } });
      await prisma.product.deleteMany({ where: { userId: { in: owners } } });
      await prisma.channel.deleteMany({ where: { userId: { in: owners } } });
      await prisma.user.deleteMany({ where: { ownerId: { in: owners } } });
      await prisma.user.deleteMany({ where: { id: { in: owners } } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("các hàm đếm: đúng số của từng cha, cha không có dòng thì vắng / 0, không lẫn shop lạ", async () => {
    const byProduct = await countChannelProductsByProduct([idM, idL, idFree]);
    expect([byProduct.get(idM), byProduct.get(idL), byProduct.get(idFree)]).toEqual([2, 1, undefined]);
    expect((await countChannelProductsByProduct([])).size).toBe(0);

    const byChannel = await countChannelProductsByChannel([channelId, emptyChannelId]);
    expect([byChannel.get(channelId), byChannel.get(emptyChannelId)]).toEqual([4, undefined]);
    const active = await countChannelProductsByChannel([channelId], { productId: { not: null }, externalId: { not: null }, status: "ACTIVE" });
    expect(active.get(channelId)).toBe(1);

    const lines = await countOrderItemsByProduct([idM, idL]);
    expect([lines.get(idM), lines.get(idL)]).toEqual([1, undefined]);
    expect((await countKocSamplesByProduct(ownerId, [idM])).size).toBe(0);

    const assets = await countStaffAndProductsByOwner([ownerId, strangerId]);
    expect(assets.get(ownerId)).toEqual({ staff: 1, products: 4 });
    expect(assets.get(strangerId)).toEqual({ staff: 0, products: 1 });
    const channels = await countChannelsByOwner([ownerId, strangerId]);
    expect([channels.get(ownerId), channels.get(strangerId)]).toEqual([2, 1]);
  });

  it("màn Sửa sản phẩm: số SKU sàn đang nối của từng phân loại", async () => {
    const r = await call("GET", `/api/products/${idM}/group`);
    expect(r.status).toBe(200);
    const linked = Object.fromEntries(r.body.variants.map((v: { id: string; linkedChannels: number }) => [v.id, v.linkedChannels]));
    expect(linked).toEqual({ [idM]: 2, [idL]: 1 });
  });

  it("xóa một SKU: dính dòng đơn + SKU sàn thì 409 kèm đúng con số; SKU sạch thì xóa được", async () => {
    const blocked = await call("DELETE", `/api/products/${idM}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("PRODUCT_IN_USE");
    expect(blocked.body.error).toContain("đã có 1 dòng đơn hàng");
    expect(blocked.body.error).toContain("đang nối 2 SKU sàn");

    const ok = await call("DELETE", `/api/products/${idFree}`);
    expect(ok.status).toBe(200);
    expect(await prisma.product.count({ where: { id: idFree } })).toBe(0);
  });

  it("xóa hàng loạt: bỏ qua SKU đang dính kèm lý do, xóa SKU sạch", async () => {
    const r = await call("POST", "/api/products/bulk", { action: "delete", ids: [idL, idFree2] });
    expect(r.status).toBe(200);
    expect(r.body.affected).toBe(1);
    expect(r.body.skipped).toHaveLength(1);
    expect(r.body.skipped[0]).toMatchObject({ id: idL });
    expect(r.body.skipped[0].reason).toContain("đang nối 1 SKU sàn");
    expect(await prisma.product.count({ where: { id: { in: [idL, idFree2] } } })).toBe(1);
  });

  it("Sao chép sản phẩm: số sản phẩm của từng gian, gian trống = 0", async () => {
    const r = await call("GET", "/api/sao-chep-san-pham/channels");
    expect(r.status).toBe(200);
    const counts = Object.fromEntries(r.body.items.map((c: { id: string; productCount: number }) => [c.id, c.productCount]));
    expect(counts).toEqual({ [channelId]: 4, [emptyChannelId]: 0 });
  });

  it("Đồng bộ tồn theo gian: số SKU đã nối chỉ tính dòng đang bán có mã sàn", async () => {
    const r = await call("GET", "/api/inventory/sync-settings");
    expect(r.status).toBe(200);
    const counts = Object.fromEntries(r.body.channels.map((c: { id: string; linkedCount: number }) => [c.id, c.linkedCount]));
    expect(counts).toEqual({ [channelId]: 1, [emptyChannelId]: 0 });
  });

  it("xóa vị trí kho: còn vị trí con thì chặn kèm số con", async () => {
    const r = await call("DELETE", `/api/stock-locations/${parentLoc}`);
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("còn 1 vị trí con");
    expect(await prisma.stockLocation.count({ where: { id: { in: [parentLoc, leafLoc] } } })).toBe(2);
  });
});
