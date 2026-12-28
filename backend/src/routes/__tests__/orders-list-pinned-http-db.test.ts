// ============================================================
// MÀN ĐƠN HÀNG — nhóm ghim đi đường mới thì CÂU TRẢ LỜI khách nhận phải y như đường cũ (28/12/2026, lát L1 của
// docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md). Gọi GET /api/orders của app Express thật ba lần cho mỗi bộ lọc, mỗi lần
// một mức của công tắc ORDER_LIST_PINNED_MODE (đường cũ · chạy bóng · đường mới), so nguyên văn JSON.
// Chạy bóng còn phải: trả đúng như đường cũ, và lượt so phía sau không báo LỆCH.
// Dữ liệu tự tạo và tự dọn. Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ShippingStatus } from "@prisma/client";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import * as orderList from "../../services/order-list";
import * as shadow from "../../services/order-list-shadow";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT "cancelRequestDueAt" FROM "Order" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();
if (!dbReady) console.log("[orders-list-pinned-http-db.test] BỎ QUA: không nối được DB dev");

const TAG = `test-pinned-${Date.now()}`;
const BASE = Date.parse("2026-12-01T00:00:00.000Z");

describe.skipIf(!dbReady)("GET /api/orders — ba mức của công tắc nhóm ghim cho cùng câu trả lời", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  const channelIds: string[] = [];
  const prevMode = process.env.ORDER_LIST_PINNED_MODE;

  async function list(mode: string, query: string): Promise<{ status: number; body: any }> {
    process.env.ORDER_LIST_PINNED_MODE = mode;
    const res = await fetch(`${baseUrl}/api/orders?${query}`, { headers: { authorization: `Bearer ${signToken(ownerId)}` } });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  beforeAll(async () => {
    ownerId = (
      await prisma.user.create({
        data: { email: `${TAG}@hubsell.test`, passwordHash: "x", fullName: `TEST ${TAG}`, role: "ADMIN" },
        select: { id: true },
      })
    ).id;
    for (const [channelName, n] of [["SHOPEE", "sp"], ["TIKTOK", "tt"]] as const) {
      channelIds.push(
        (await prisma.channel.create({ data: { userId: ownerId, channelName, shopName: `TEST ${TAG} ${n}`, status: "ACTIVE" }, select: { id: true } })).id
      );
    }
    const statuses = Object.values(ShippingStatus);
    const carrierNames = [null, "SPX Express", "Hỏa Tốc - Ahamove", "J&T Express", "SPX Instant", "GrabExpress", "Giao Hàng Nhanh"];
    const data = [];
    for (let i = 0; i < 140; i++) {
      const cancel = i % 11 === 0;
      data.push({
        channelId: channelIds[i % 2],
        orderCode: `${TAG}-${String(i).padStart(4, "0")}`,
        customerName: `Khách ${i}`,
        totalAmount: 100000 + i,
        shippingStatus: statuses[i % statuses.length],
        shippingCarrierName: carrierNames[i % carrierNames.length],
        itemCount: 1 + (i % 2),
        cancelRequestedAt: cancel ? new Date(BASE + (i % 3) * 60_000) : null,
        cancelRequestDueAt: cancel && i % 22 !== 0 ? new Date(BASE + (i % 4) * 3_600_000) : null,
        createdAt: new Date(BASE + Math.floor(i / 3) * 60_000),
      });
    }
    await prisma.order.createMany({ data });
    // Đường mới chỉ chạy khi chỉ mục của nó đã có (effectivePinnedMode). Database dev thiếu chỉ mục thì test này vô nghĩa:
    // chạy `npx tsx scripts/online-index.ts --now` (hoặc migration 20261228160000) trước.
    expect(await shadow.refreshPinnedIndexReady(), 'database dev chưa có chỉ mục "Order_list_cells_idx"').toBe(true);
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (prevMode === undefined) delete process.env.ORDER_LIST_PINNED_MODE;
    else process.env.ORDER_LIST_PINNED_MODE = prevMode;
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    if (channelIds.length) {
      await prisma.order.deleteMany({ where: { channelId: { in: channelIds } } });
      const like = `${TAG}-%`;
      await prisma.$executeRaw`
        DELETE FROM "order_line_ledger" l WHERE l."orderId" IN (
          SELECT o."orderId" FROM "order_ledger" o
          WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId"))`;
      await prisma.$executeRaw`
        DELETE FROM "order_ledger" o
        WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId")`;
      await prisma.channel.deleteMany({ where: { id: { in: channelIds } } });
    }
    if (ownerId) await prisma.user.deleteMany({ where: { id: ownerId } });
  }, 60_000);

  const QUERIES = [
    "page=1&pageSize=20",
    "page=2&pageSize=20",
    "page=1&pageSize=5",
    "page=3&pageSize=5",
    "page=1&pageSize=300",
    "shippingStatus=PENDING&pageSize=10",
    "shippingStatus=PENDING&pageSize=10&sort=oldest",
    "shippingStatus=PROCESSED&pageSize=10&sort=oldest&page=2",
    "shippingStatus=PROCESSED&pageSize=10&sort=sku",
    "shippingStatus=DELIVERED&pageSize=10",
    "shippingStatus=SHIPPING&pageSize=10",
    "cancelRequested=1&pageSize=10",
    "carrier=EXPRESS&pageSize=10",
    "orderType=single&pageSize=10&page=2",
    `search=${encodeURIComponent(`${TAG}-00`)}&pageSize=10`,
  ];

  it("đường mới (sql) trả nguyên văn như đường cũ trên mọi bộ lọc / trang / kiểu xếp", async () => {
    const newCount = vi.spyOn(orderList, "pinnedOrderCount");
    let pinnedSeen = 0;
    for (const q of QUERIES) {
      const legacy = await list("", q);
      expect(newCount, `${q}: đường cũ không được gọi câu mới`).not.toHaveBeenCalled();
      const next = await list("sql", q);
      expect(newCount, `${q}: mức sql phải đi câu mới`).toHaveBeenCalledTimes(1);
      newCount.mockClear();
      expect(legacy.status, q).toBe(200);
      expect(next.status, q).toBe(200);
      expect(next.body, q).toEqual(legacy.body);
      if (legacy.body.items.some((o: { cancelRequestedAt: string | null }) => o.cancelRequestedAt)) pinnedSeen++;
    }
    // Chống test "xanh vì không có đơn ghim": nhiều bộ lọc phải thật sự có đơn xin hủy trên trang.
    expect(pinnedSeen).toBeGreaterThan(5);
  }, 120_000);

  it("trang đầu của tab Tất cả: đơn xin hủy đứng trên cùng theo hạn trả lời, rồi hỏa tốc còn trong tay shop", async () => {
    const { body } = await list("sql", "page=1&pageSize=40");
    const items: { cancelRequestedAt: string | null; cancelRequestDueAt: string | null; shippingStatus: string; shippingCarrierName: string | null }[] = body.items;
    const firstNonCancel = items.findIndex((o) => !o.cancelRequestedAt);
    expect(firstNonCancel).toBeGreaterThan(3);
    expect(items.slice(firstNonCancel).every((o) => !o.cancelRequestedAt)).toBe(true);
    const dues = items.slice(0, firstNonCancel).map((o) => (o.cancelRequestDueAt ? Date.parse(o.cancelRequestDueAt) : Infinity));
    expect(dues).toEqual([...dues].sort((a, b) => a - b));
    // Ngay sau khối xin hủy là đơn hỏa tốc Chờ xử lý / Đã xử lý.
    const express = items[firstNonCancel];
    expect(["PENDING", "PROCESSED"]).toContain(express.shippingStatus);
    expect(express.shippingCarrierName ?? "").toMatch(/hỏa tốc|instant|grab/i);
  });

  it("chạy bóng: câu trả lời y như đường cũ, lượt so phía sau chạy và KHỚP", async () => {
    const sample = vi.spyOn(shadow, "shouldShadowPinned").mockReturnValue(true);
    const compare = vi.spyOn(shadow, "shadowComparePinned");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const picked = [QUERIES[0], QUERIES[2], QUERIES[5], QUERIES[6], QUERIES[9], QUERIES[11]];
    for (const q of picked) {
      const legacy = await list("", q);
      const shadowed = await list("shadow", q);
      expect(shadowed.body, q).toEqual(legacy.body);
    }
    expect(sample).toHaveBeenCalled();
    expect(compare).toHaveBeenCalledTimes(picked.length);
    const verdicts = await Promise.all(compare.mock.results.map((r) => r.value));
    expect(verdicts).toEqual(picked.map(() => ({ ok: true })));
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("Đơn ghim bóng"))).toEqual([]);
  }, 120_000);

  it("chạy bóng KHÔNG so khi bảng xếp theo SKU (khối ghim đi câu riêng) và không so ở đường cũ / đường mới", async () => {
    vi.spyOn(shadow, "shouldShadowPinned").mockReturnValue(true);
    const compare = vi.spyOn(shadow, "shadowComparePinned");
    await list("shadow", "shippingStatus=PROCESSED&pageSize=10&sort=sku");
    await list("", "page=1&pageSize=20");
    await list("sql", "page=1&pageSize=20");
    expect(compare).not.toHaveBeenCalled();
  });
});
