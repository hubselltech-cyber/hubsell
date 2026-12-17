// ============================================================
// KHÁCH NHẬP SKU SAU KHI ĐƠN ĐÃ VỀ (17/12/2026) — DB dev thật, sàn giả qua registry.
// Lượt kéo danh mục thấy phân loại đổi từ mã máy sang mã người bán → đơn chưa giao nhận mã mới; đơn đã giao,
// đơn có hóa đơn, dòng đã có mã, gian khác đều đứng yên; giá vốn / nối kho / số lượng không đổi.
// ============================================================
import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChannelName, type InvoiceLogStatus, type ShippingStatus } from "@prisma/client";
import type { NormalizedChannelProduct } from "../types";

const platform = vi.hoisted(() => ({ products: [] as unknown[] }));
vi.mock("../registry", () => ({
  getProductAdapter: () => ({
    name: "san-gia",
    supportsIncremental: false,
    fetchProducts: async () => ({ products: platform.products, complete: true, apiCalls: 1 }),
  }),
}));
vi.mock("../../lib/cost-mapping", () => ({ autoFillCostForNewSkus: async () => 0 }));

import { summarizePickLines } from "../../lib/pick-summary";
import { prisma } from "../../lib/prisma";
import { refillOpenOrderLineSkus } from "../../services/order-line-sku-refill";
import { syncChannelProducts } from "../product-sync";

const stamp = Date.now();
let userId = "";
let seq = 0;

const leaf = (model: number, size: string, sku: string | null): NormalizedChannelProduct => ({
  channelSku: sku ?? `SPE-900-${model}`,
  productName: "Set Yếm",
  variantName: size,
  price: 199000,
  imageUrl: null,
  externalId: `900-${model}`,
  itemSku: null,
  channelStock: 10,
  channelStockLocationId: null,
  status: "ACTIVE",
});

async function newChannel() {
  return prisma.channel.create({
    data: { userId, channelName: ChannelName.SHOPEE, shopName: `TEST-REFILL-${++seq}`, externalShopId: `8${stamp}${seq}`, status: "ACTIVE" },
  });
}

async function newOrder(
  channelId: string,
  model: number,
  size: string,
  o: { status?: ShippingStatus; invoice?: InvoiceLogStatus; sku?: string; ageDays?: number } = {}
) {
  const order = await prisma.order.create({
    data: {
      channelId,
      orderCode: `REFILL-${stamp}-${++seq}`,
      customerName: "Khách thử",
      totalAmount: 199000,
      shippingStatus: o.status ?? "PROCESSED",
      einvoiceStatus: o.invoice ?? null,
      createdAt: new Date(Date.now() - (o.ageDays ?? 1) * 86_400_000),
      items: {
        create: {
          channelSku: o.sku ?? `SPE-900-${model}`,
          externalId: `900-${model}`,
          productName: `Set Yếm - ${size}`,
          variantName: size,
          quantity: 2,
          price: 199000,
          costPriceAtSale: 80000,
        },
      },
    },
    select: { items: { select: { id: true } } },
  });
  return order.items[0].id;
}
const line = (id: string) => prisma.orderItem.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `test-refill-${stamp}@hubsell.test`, passwordHash: "x", fullName: "TEST refill", role: "ADMIN" },
  });
  userId = user.id;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
});

describe("điền SKU cho đơn chưa giao khi khách vừa nhập SKU trên sàn", () => {
  it("đơn chưa giao nhận mã mới, chỉ đổi đúng cột mã; phiếu nhặt hàng hiện SKU", async () => {
    const ch = await newChannel();
    platform.products = [leaf(1, "5-8kg", null), leaf(2, "8-11kg", null)];
    await syncChannelProducts(ch);

    const processed = await newOrder(ch.id, 1, "5-8kg");
    const pending = await newOrder(ch.id, 2, "8-11kg", { status: "PENDING", ageDays: 30 });
    const before = await line(processed);

    platform.products = [leaf(1, "5-8kg", "1-size0"), leaf(2, "8-11kg", "1-size1")];
    await syncChannelProducts(ch);

    const after = await line(processed);
    expect(after).toEqual({ ...before, channelSku: "1-size0" });
    expect((await line(pending)).channelSku).toBe("1-size1");

    const pick = summarizePickLines([
      { channelSku: after.channelSku, productName: after.productName, qty: 2, expressQty: 0, imageUrl: null, variantName: after.variantName, externalId: after.externalId },
    ]);
    expect(pick.productGroups[0].variants[0]).toMatchObject({ variantName: "5-8kg", sellerSku: "1-size0", qty: 2 });
  });

  it("đứng yên: đã giao hãng, đã hủy, có hóa đơn, đã có mã người bán, đơn quá cũ, gian khác", async () => {
    const ch = await newChannel();
    const other = await newChannel();
    platform.products = [leaf(1, "5-8kg", null)];
    await syncChannelProducts(ch);
    const ids = {
      shipping: await newOrder(ch.id, 1, "5-8kg", { status: "SHIPPING" }),
      delivered: await newOrder(ch.id, 1, "5-8kg", { status: "DELIVERED" }),
      cancelled: await newOrder(ch.id, 1, "5-8kg", { status: "CANCELLED" }),
      invoiced: await newOrder(ch.id, 1, "5-8kg", { invoice: "ISSUED" }),
      ownSku: await newOrder(ch.id, 1, "5-8kg", { sku: "MA-CU" }),
      oldProcessed: await newOrder(ch.id, 1, "5-8kg", { ageDays: 20 }),
      oldPending: await newOrder(ch.id, 1, "5-8kg", { status: "PENDING", ageDays: 60 }),
      otherShop: await newOrder(other.id, 1, "5-8kg"),
    };
    const open = await newOrder(ch.id, 1, "5-8kg");

    platform.products = [leaf(1, "5-8kg", "1-size0")];
    await syncChannelProducts(ch);

    expect((await line(open)).channelSku).toBe("1-size0");
    for (const [k, id] of Object.entries(ids)) {
      expect([k, (await line(id)).channelSku]).toEqual([k, k === "ownSku" ? "MA-CU" : "SPE-900-1"]);
    }
  });

  it("hai size dùng chung một mã: mỗi dòng đơn nhận đúng khóa có đuôi của size mình", async () => {
    const ch = await newChannel();
    platform.products = [leaf(1, "5-8kg", null), leaf(2, "8-11kg", null)];
    await syncChannelProducts(ch);
    const a = await newOrder(ch.id, 1, "5-8kg");
    const b = await newOrder(ch.id, 2, "8-11kg");
    platform.products = [leaf(1, "5-8kg", "YEM"), leaf(2, "8-11kg", "YEM")];
    await syncChannelProducts(ch);
    expect((await line(a)).channelSku).toBe("YEM (5-8kg)");
    expect((await line(b)).channelSku).toBe("YEM (8-11kg)");
  });

  it("khách đổi từ mã người bán này sang mã khác: đơn cũ giữ mã cũ", async () => {
    const ch = await newChannel();
    platform.products = [leaf(1, "5-8kg", "MA-A")];
    await syncChannelProducts(ch);
    const id = await newOrder(ch.id, 1, "5-8kg", { sku: "MA-A" });
    platform.products = [leaf(1, "5-8kg", "MA-B")];
    await syncChannelProducts(ch);
    expect((await line(id)).channelSku).toBe("MA-A");
  });

  it("chạy bù: chỉ đếm thì không ghi, ghi lần hai không còn gì để ghi; mã máy không bao giờ được điền", async () => {
    const ch = await newChannel();
    const id = await newOrder(ch.id, 1, "5-8kg");
    const keys = new Map([["900-1", "1-size0"]]);
    expect(await refillOpenOrderLineSkus(ch.id, keys, { dryRun: true })).toBe(1);
    expect((await line(id)).channelSku).toBe("SPE-900-1");
    expect(await refillOpenOrderLineSkus(ch.id, new Map([["900-1", "SPE-900-1"]]))).toBe(0);
    expect(await refillOpenOrderLineSkus(ch.id, keys)).toBe(1);
    expect(await refillOpenOrderLineSkus(ch.id, keys)).toBe(0);
  });
});
