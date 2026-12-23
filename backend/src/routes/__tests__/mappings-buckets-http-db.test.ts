// ============================================================
// SẢN PHẨM TRÊN SÀN — nhóm nào bày phân loại nào (22/12/2026). Tầng HTTP, app Express thật, database local.
//
// Ca khách báo: một sản phẩm Shopee sửa phân loại nhiều lần → danh mục có 3 phân loại ĐANG BÁN + nhiều phân loại
// sàn ĐÃ GỠ. Trước khi sửa: "Cần nối" bày đủ mọi dòng, nối hết 3 dòng đang bán mà chip vẫn "Nối 3/15".
// Kiểm:
//   1. Cần nối / Đã nối / Chưa bật đồng bộ chỉ trả phân loại đang bán, không bị bỏ qua.
//   2. Sàn đã gỡ chỉ trả phân loại đã gỡ (kể cả của sản phẩm còn bán).
//   3. Nối đủ phân loại đang bán → sản phẩm sang Đã nối với ĐÚNG số dòng đang bán.
//   4. /lookup (nối từ dòng đơn): phân loại đang bán + chính phân loại của dòng đơn dù đã gỡ.
//   5. Tìm kiếm chọn theo SẢN PHẨM (có phân loại khớp), không lọc từng phân loại.
//   6. Tổng kho › Bán trên (GET /api/products): không tính liên kết tới phân loại sàn đã gỡ.
// Dữ liệu tự tạo và tự dọn. Không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT "ignoredAt" FROM "ChannelProduct" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-map-bucket-${Date.now()}`;
const ITEM = `9${Date.now()}`; // id sản phẩm sàn giả, không dấu gạch

type Row = { id: string; channelSku: string; status: string; productId: string | null };
type Body = { items: Row[]; total: number; buckets: Record<string, number> | null };

describe.skipIf(!dbReady)("Sản phẩm trên sàn — mỗi nhóm chỉ bày phân loại của nhóm đó", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let channelId = "";
  let productId = "";
  const ids: Record<string, string> = {};

  async function get(path: string): Promise<{ status: number; body: Body }> {
    const res = await fetch(`${baseUrl}${path}`, { headers: { authorization: `Bearer ${signToken(ownerId)}` } });
    return { status: res.status, body: (await res.json()) as Body };
  }
  const bucket = (b: string) => get(`/api/mappings?view=grouped&bucket=${b}&channelId=${channelId}&pageSize=100`);
  const skus = (b: Body) => b.items.map((r) => r.channelSku).sort();

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    ownerId = (
      await prisma.user.create({
        data: { email: `${TAG}@hubsell.test`, passwordHash: "x", fullName: "TEST nối kho", role: "ADMIN" },
        select: { id: true },
      })
    ).id;
    channelId = (
      await prisma.channel.create({
        data: { userId: ownerId, channelName: "SHOPEE", shopName: `TEST ${TAG}`, status: "ACTIVE" },
        select: { id: true },
      })
    ).id;
    productId = (
      await prisma.product.create({
        data: { userId: ownerId, skuCode: `${TAG}-KHO`, productName: "TEST sản phẩm kho", quantityInStock: 7 },
        select: { id: true },
      })
    ).id;

    // 3 phân loại đang bán (1 cái đã nối) + 4 phân loại sàn đã gỡ (1 cái còn nối) + 1 phân loại khách bỏ qua.
    const mk = async (key: string, leaf: number, extra: Record<string, unknown> = {}) => {
      const r = await prisma.channelProduct.create({
        data: {
          channelId,
          channelSku: `${TAG}-${key}`,
          productName: "TEST set bé gái",
          variantName: key,
          externalId: `${ITEM}-${leaf}`,
          channelStock: 100,
          ...extra,
        },
        select: { id: true },
      });
      ids[key] = r.id;
    };
    await mk("ban-1", 1, { productId });
    await mk("ban-2", 2);
    await mk("ban-3", 3);
    await mk("go-1", 11, { status: "DELISTED" });
    await mk("go-2", 12, { status: "DELISTED" });
    await mk("go-3", 13, { status: "DELISTED" });
    await mk("go-noi", 14, { status: "DELISTED", productId });
    await mk("bo-qua", 21, { ignoredAt: new Date() });
  });

  afterAll(async () => {
    if (ownerId) {
      await prisma.channelProduct.deleteMany({ where: { channelId } });
      await prisma.mappingLog.deleteMany({ where: { ownerId } }).catch(() => undefined);
      await prisma.inventoryLog.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.product.deleteMany({ where: { userId: ownerId } });
      await prisma.channel.deleteMany({ where: { userId: ownerId } });
      await prisma.user.deleteMany({ where: { id: ownerId } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("Cần nối: chỉ 3 phân loại đang bán — không lẫn dòng sàn đã gỡ hay dòng bỏ qua", async () => {
    const r = await bucket("queue");
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(skus(r.body)).toEqual([`${TAG}-ban-1`, `${TAG}-ban-2`, `${TAG}-ban-3`]);
    expect(r.body.items.every((x) => x.status === "ACTIVE")).toBe(true);
    expect(r.body.buckets).toMatchObject({ queue: 1, linked: 0, delisted: 1, ignored: 1 });
  });

  it("Sàn đã gỡ: chỉ 4 phân loại đã gỡ, kể cả khi sản phẩm còn bán", async () => {
    const r = await bucket("delisted");
    expect(skus(r.body)).toEqual([`${TAG}-go-1`, `${TAG}-go-2`, `${TAG}-go-3`, `${TAG}-go-noi`]);
  });

  it("Bỏ qua: chỉ phân loại khách đã bỏ qua", async () => {
    const r = await bucket("ignored");
    expect(skus(r.body)).toEqual([`${TAG}-bo-qua`]);
  });

  it("Chưa bật đồng bộ: sản phẩm có dòng đã nối đang tắt — vẫn chỉ bày phân loại đang bán", async () => {
    const r = await bucket("syncOff");
    expect(r.body.total).toBe(1);
    expect(skus(r.body)).toEqual([`${TAG}-ban-1`, `${TAG}-ban-2`, `${TAG}-ban-3`]);
  });

  it("/lookup từ dòng đơn: phân loại đang bán + chính phân loại của dòng đơn dù sàn đã gỡ", async () => {
    const live = await get(`/api/mappings/lookup?channelId=${channelId}&sku=${encodeURIComponent(`${TAG}-ban-2`)}`);
    expect(skus(live.body)).toEqual([`${TAG}-ban-1`, `${TAG}-ban-2`, `${TAG}-ban-3`, `${TAG}-bo-qua`]);
    const old = await get(`/api/mappings/lookup?channelId=${channelId}&sku=${encodeURIComponent(`${TAG}-go-2`)}`);
    expect(skus(old.body)).toEqual([`${TAG}-ban-1`, `${TAG}-ban-2`, `${TAG}-ban-3`, `${TAG}-bo-qua`, `${TAG}-go-2`]);
  });

  it("Tổng kho › Bán trên: chỉ tính phân loại sàn đang bán, liên kết tới phân loại đã gỡ đếm riêng", async () => {
    const res = await fetch(`${baseUrl}/api/products?search=${encodeURIComponent(`${TAG}-KHO`)}`, {
      headers: { authorization: `Bearer ${signToken(ownerId)}` },
    });
    const body = (await res.json()) as { items: { channelLinks: { channelSku: string }[]; delistedLinkCount: number; stockMismatch: boolean }[] };
    expect(body.items).toHaveLength(1);
    // Đang nối 2 dòng sàn: "ban-1" (đang bán) + "go-noi" (sàn đã gỡ).
    expect(body.items[0].channelLinks.map((l) => l.channelSku)).toEqual([`${TAG}-ban-1`]);
    expect(body.items[0].delistedLinkCount).toBe(1);
  });

  it("Tìm theo mã của MỘT phân loại đã nối: sản phẩm vẫn ở Cần nối với đủ 3 phân loại, không lọt sang Đã nối", async () => {
    const q = encodeURIComponent(`${TAG}-ban-1`);
    const queue = await get(`/api/mappings?view=grouped&bucket=queue&channelId=${channelId}&search=${q}`);
    expect(queue.body.total).toBe(1);
    expect(skus(queue.body)).toEqual([`${TAG}-ban-1`, `${TAG}-ban-2`, `${TAG}-ban-3`]);
    expect(queue.body.buckets).toMatchObject({ queue: 1, linked: 0 });
    const linked = await get(`/api/mappings?view=grouped&bucket=linked&channelId=${channelId}&search=${q}`);
    expect(linked.body.total).toBe(0);
    // Từ khóa không khớp phân loại nào → không ra sản phẩm.
    const none = await get(`/api/mappings?view=grouped&bucket=queue&channelId=${channelId}&search=${encodeURIComponent("khong-co-ma-nay-xyz")}`);
    expect(none.body.total).toBe(0);
    // Từ khóa chỉ khớp phân loại ĐÃ GỠ → không kéo sản phẩm vào Cần nối, chỉ ra ở Sàn đã gỡ.
    const old = encodeURIComponent(`${TAG}-go-2`);
    expect((await get(`/api/mappings?view=grouped&bucket=queue&channelId=${channelId}&search=${old}`)).body.total).toBe(0);
    const gone = await get(`/api/mappings?view=grouped&bucket=delisted&channelId=${channelId}&search=${old}`);
    expect(gone.body.total).toBe(1);
    expect(gone.body.items).toHaveLength(4);
  });

  it("Nối nốt 2 phân loại đang bán → sang Đã nối với đúng 3 dòng (không phải 3/8)", async () => {
    await prisma.channelProduct.updateMany({ where: { id: { in: [ids["ban-2"], ids["ban-3"]] } }, data: { productId } });
    const queue = await bucket("queue");
    expect(queue.body.total).toBe(0);
    expect(queue.body.items).toEqual([]);
    const linked = await bucket("linked");
    expect(linked.body.total).toBe(1);
    expect(linked.body.items).toHaveLength(3);
    expect(linked.body.items.every((x) => x.productId === productId && x.status === "ACTIVE")).toBe(true);
  });

  // 23/12/2026 — khách đăng một mặt hàng thành nhiều sản phẩm cùng mã: khóa `channelSku` mang đuôi "(phân loại) #id",
  // bản cũ so nguyên khóa với mã kho nên "Tự khớp mã trùng" không khớp dòng nào. Đứng CUỐI tệp vì thêm dòng vào gian.
  it("Tự khớp mã trùng: khóa có đuôi vẫn khớp theo mã người bán; nhiều phân loại chung mã trong MỘT sản phẩm → Cần rà", async () => {
    const mk = (key: string, externalId: string) =>
      prisma.channelProduct.create({
        data: { channelId, channelSku: key, productName: "TEST nhiều bài cùng mã", variantName: "Xanh", externalId, channelStock: 10 },
        select: { id: true },
      });
    const a = await mk(`${TAG}-KHO (Xanh) #7001`, `8${ITEM}-7001`);
    const b = await mk(`${TAG}-KHO (Xanh) #7002`, `7${ITEM}-7002`);
    const s = await mk(`${TAG}-KHO (Size S)`, `6${ITEM}-7003`);
    const m = await mk(`${TAG}-KHO (Size M)`, `6${ITEM}-7004`);

    const res = await fetch(`${baseUrl}/api/mappings/auto-match/preview?channelId=${channelId}`, {
      headers: { authorization: `Bearer ${signToken(ownerId)}` },
    });
    type Hit = { channelProductId: string; productId: string; sellerSku: string; reason: string | null };
    const body = (await res.json()) as { sure: Hit[]; review: Hit[]; none: number; scanned: number };
    expect(res.status).toBe(200);
    expect(body.sure.map((x) => x.channelProductId).sort()).toEqual([a.id, b.id].sort());
    expect(body.sure.every((x) => x.productId === productId && x.sellerSku === `${TAG}-KHO`)).toBe(true);
    expect(body.review.map((x) => x.channelProductId).sort()).toEqual([s.id, m.id].sort());
    expect(body.review[0].reason).toContain("2 phân loại cùng mã");
    expect(body.none).toBe(0);
  });
});
