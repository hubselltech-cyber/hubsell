// ============================================================
// XIN QUÉT ĐƠN SỚM (lát 4b 29/12/2026, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.8) — chạy đường API thật
// GET /api/orders/lookup trên DB dev với shop tự dựng. KHÔNG có worker và KHÔNG gọi sàn: worker được đóng vai
// bằng đúng hàm nó gọi (serveFastSyncRequest) và đúng câu nó nhặt gian (fastSyncRequestedWhere).
//
// Kiểm: tra trượt trả lời NGAY kèm pending và chỉ ghi mốc lên gian đáng hỏi; hai lượt sát nhau / chạy song song
// không đẩy mốc của nhau; hỏi lại khi còn chờ không tra; worker đáp xong thì tra lại ra đơn; tra lại không bao giờ
// xin thêm; gặp giới hạn 5 phút thì nói rõ; nhân viên chỉ xin gian được phân; công tắc tắt thì không xin.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { createStockFixture, type StockFixture } from "../../integrations/__tests__/fixtures";
import { prisma } from "../../lib/prisma";
import type { AuthRequest } from "../../middleware/auth";
import ordersRouter from "../../routes/orders";
import { fastSyncRequestedWhere } from "../../workers/order-auto-sync";
import {
  FAST_SYNC_POLL_MS,
  FAST_SYNC_STALE_MS,
  FAST_SYNC_WAIT_MS,
  requestFastSync,
  serveFastSyncRequest,
} from "../fast-sync-request";

const columnsReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM information_schema.columns
      WHERE table_name = 'Channel' AND column_name IN ('fastSyncRequestedAt', 'fastSyncServedAt')`;
    return Number(r[0]?.n ?? 0) === 2;
  } catch {
    return false;
  }
})();

describe.skipIf(!columnsReady)("Xin quét đơn sớm — đường tra mã", () => {
  let mine: StockFixture;
  let other: StockFixture;
  let server: Server;
  let base = "";
  /** Nhân viên chỉ được phân các gian này; null = chủ shop. */
  let allowed: string[] | null = null;
  let shopee = ""; // gian Shopee của fixture: hỏi sàn được
  let tiktok = ""; // gian thứ hai: hỏi sàn được
  let gone = ""; // gian đã ngắt
  let pos = ""; // gian quầy
  const stamp = String(Date.now());
  const MISS = `KHONGCO${stamp}`;

  const get = async (path: string) => {
    const t0 = Date.now();
    const r = await fetch(`${base}${path}`);
    return { status: r.status, body: (await r.json()) as any, ms: Date.now() - t0 };
  };
  const marks = async () => {
    const rows = await prisma.channel.findMany({
      where: { id: { in: [shopee, tiktok, gone, pos, other.channelId] } },
      select: { id: true, fastSyncRequestedAt: true, fastSyncServedAt: true },
    });
    const by = new Map(rows.map((r) => [r.id, r]));
    return {
      shopee: by.get(shopee)!,
      tiktok: by.get(tiktok)!,
      gone: by.get(gone)!,
      pos: by.get(pos)!,
      other: by.get(other.channelId)!,
    };
  };
  /** Đưa mọi gian thử về trạng thái "lâu chưa hỏi sàn, không ai xin". */
  const reset = async (over: Record<string, unknown> = {}) => {
    await prisma.channel.updateMany({
      where: { id: { in: [shopee, tiktok, gone, pos, other.channelId] } },
      data: {
        fastSyncRequestedAt: null,
        fastSyncServedAt: null,
        lastSyncAt: new Date(Date.now() - 3600_000),
        syncFailCount: 0,
        syncLockedAt: null,
        hibernatedAt: null,
        ...over,
      },
    });
  };
  /** Worker đáp lượt xin của mọi gian đang có mốc (lượt quét bắt đầu sau lúc xin). */
  const workerServes = async () => {
    const started = new Date(Date.now() + 1000);
    for (const id of [shopee, tiktok]) await serveFastSyncRequest(id, started);
  };

  beforeAll(async () => {
    mine = await createStockFixture("fastsync");
    other = await createStockFixture("fastsyncx");
    shopee = mine.channelId;
    const mk = (channelName: ChannelName, name: string, over: Record<string, unknown> = {}) =>
      prisma.channel.create({
        data: { userId: mine.userId, channelName, shopName: `TEST-${mine.suffix}-${name}`, status: "ACTIVE", refreshToken: "t", ...over },
      });
    tiktok = (await mk(ChannelName.TIKTOK, "tt")).id;
    gone = (await mk(ChannelName.LAZADA, "gone", { status: "DISCONNECTED" })).id;
    pos = (await mk(ChannelName.OFFLINE, "pos", { refreshToken: null })).id;

    const app = express();
    app.use((req, _res, next) => {
      Object.assign(req as AuthRequest, { userId: mine.userId, ownerId: mine.userId, role: "ADMIN", allowedChannelIds: allowed });
      next();
    });
    app.use("/orders", ordersRouter);
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: err.message });
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await other?.cleanup();
    await mine?.cleanup();
  });
  beforeEach(async () => {
    allowed = null;
    delete process.env.SCAN_RESCUE;
    await reset();
  });

  it("chỉ mục một phần có đúng vị từ mà câu nhặt của worker dùng", async () => {
    const r = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'Channel_fastSyncRequestedAt_idx'`;
    expect(r).toHaveLength(1);
    expect(r[0].indexdef).toContain('WHERE ("fastSyncRequestedAt" IS NOT NULL)');
  });

  it("tra trượt: trả lời ngay kèm pending, chỉ ghi mốc lên gian hỏi sàn được của chính shop", async () => {
    const r = await get(`/orders/lookup?code=${MISS}`);
    expect(r.status).toBe(404);
    expect(r.body.pending).toBe(true);
    expect(r.body.retryAfterMs).toBe(FAST_SYNC_POLL_MS);
    expect(r.body.error).toContain("đang hỏi lại sàn");
    // Không còn đồng bộ trong request: trước đây lượt này dài 88–140 giây trên production.
    expect(r.ms).toBeLessThan(3000);
    const m = await marks();
    expect(m.shopee.fastSyncRequestedAt).not.toBeNull();
    expect(m.tiktok.fastSyncRequestedAt).not.toBeNull();
    expect(m.gone.fastSyncRequestedAt).toBeNull();
    expect(m.pos.fastSyncRequestedAt).toBeNull();
    expect(m.other.fastSyncRequestedAt).toBeNull();
  });

  it("quét tiếp mã lạ khi đang chờ: vẫn pending, KHÔNG đẩy mốc xin (mỗi gian một lượt)", async () => {
    await get(`/orders/lookup?code=${MISS}`);
    const first = await marks();
    await new Promise((r) => setTimeout(r, 30));
    const again = await get(`/orders/lookup?code=${MISS}B`);
    expect(again.body.pending).toBe(true);
    const second = await marks();
    expect(second.shopee.fastSyncRequestedAt).toEqual(first.shopee.fastSyncRequestedAt);
    expect(second.tiktok.fastSyncRequestedAt).toEqual(first.tiktok.fastSyncRequestedAt);
  });

  it("tám lượt trượt cùng lúc: tất cả được trả lời, mỗi gian vẫn chỉ một mốc", async () => {
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => get(`/orders/lookup?code=${MISS}P${i}`)));
    for (const r of all) expect(r.status).toBe(404);
    expect(all.some((r) => r.body.pending)).toBe(true);
    const m = await marks();
    expect(m.shopee.fastSyncRequestedAt).not.toBeNull();
    // Xin lại ngay: mốc không đổi.
    await requestFastSync(mine.userId, null);
    expect((await marks()).shopee.fastSyncRequestedAt).toEqual(m.shopee.fastSyncRequestedAt);
  });

  it("hỏi lại khi còn chờ: không tra; worker đáp xong thì tra lại ra đơn; không xin thêm", async () => {
    const code = `VDMOI${stamp}`;
    expect((await get(`/orders/lookup?code=${code}`)).body.pending).toBe(true);
    // Đơn về database trong lúc worker còn đang chạy lượt quét (chưa đáp).
    const productId = await mine.createProduct(5);
    const orderId = await mine.createOrder(productId, 1, `TEST-${mine.suffix}-moi`);
    await prisma.order.update({ where: { id: orderId }, data: { trackingCode: code } });
    const waiting = await get(`/orders/lookup?code=${code}&recheck=1`);
    expect(waiting.status).toBe(404);
    expect(waiting.body.pending).toBe(true);

    await workerServes();
    const done = await get(`/orders/lookup?code=${code}&recheck=1`);
    expect(done.status).toBe(200);
    expect(done.body.order.id).toBe(orderId);
    const m = await marks();
    expect(m.shopee.fastSyncRequestedAt).toBeNull();
    expect(m.shopee.fastSyncServedAt).not.toBeNull();
    expect(m.tiktok.fastSyncRequestedAt).toBeNull();
  });

  it("worker đáp xong mà vẫn không có: tra lại trả lời dứt khoát và KHÔNG xin nữa", async () => {
    await get(`/orders/lookup?code=${MISS}`);
    await workerServes();
    const final = await get(`/orders/lookup?code=${MISS}&recheck=1`);
    expect(final.status).toBe(404);
    expect(final.body.pending).toBe(false);
    expect(final.body.error).toContain("Hubsell đã hỏi lại sàn mà vẫn không có");
    const m = await marks();
    expect(m.shopee.fastSyncRequestedAt).toBeNull();
    expect(m.tiktok.fastSyncRequestedAt).toBeNull();
  });

  it("vừa hỏi sàn xong (giới hạn 5 phút): mã lạ kế tiếp được trả lời ngay, nói rõ lý do, không xin lại", async () => {
    await get(`/orders/lookup?code=${MISS}`);
    await workerServes();
    const next = await get(`/orders/lookup?code=${MISS}C`);
    expect(next.status).toBe(404);
    expect(next.body.pending).toBe(false);
    expect(next.body.retryAfterMs).toBeUndefined();
    expect(next.body.error).toContain("vừa hỏi sàn cách đây chưa tới một phút nên chưa hỏi lại");
    expect((await marks()).shopee.fastSyncRequestedAt).toBeNull();
  });

  it("gian đang lỗi kết nối: sau một lượt đáp cũng bị giới hạn 5 phút, và câu trả lời kể tên gian", async () => {
    await reset({ syncFailCount: 3, lastSyncAt: new Date(Date.now() - 6 * 3600_000) });
    expect((await get(`/orders/lookup?code=${MISS}`)).body.pending).toBe(true);
    await workerServes();
    const next = await get(`/orders/lookup?code=${MISS}D`);
    expect(next.body.pending).toBe(false);
    expect(next.body.error).toContain("đang lỗi kết nối với sàn");
    expect((await marks()).shopee.fastSyncRequestedAt).toBeNull();
  });

  it("worker chưa đáp quá thời gian chờ: thôi bắt màn quét chờ, không ghi đè mốc; quá hạn treo thì xin lại", async () => {
    const old = new Date(Date.now() - FAST_SYNC_WAIT_MS - 5000);
    await reset({ fastSyncRequestedAt: old });
    const stuck = await get(`/orders/lookup?code=${MISS}`);
    expect(stuck.body.pending).toBe(false);
    expect(stuck.body.error).toContain("chưa hỏi xong");
    expect((await marks()).shopee.fastSyncRequestedAt).toEqual(old);
    const recheck = await get(`/orders/lookup?code=${MISS}&recheck=1`);
    expect(recheck.body.pending).toBe(false);
    expect(recheck.body.error).toContain("chưa hỏi xong");

    await reset({ fastSyncRequestedAt: new Date(Date.now() - FAST_SYNC_STALE_MS - 5000) });
    const again = await get(`/orders/lookup?code=${MISS}`);
    expect(again.body.pending).toBe(true);
    expect((await marks()).shopee.fastSyncRequestedAt!.getTime()).toBeGreaterThan(Date.now() - 10_000);
  });

  it("worker chỉ xóa mốc xin có TRƯỚC lúc lượt quét bắt đầu", async () => {
    const asked = new Date();
    await prisma.channel.update({ where: { id: shopee }, data: { fastSyncRequestedAt: asked } });
    expect(await serveFastSyncRequest(shopee, new Date(asked.getTime() - 1000))).toBe(false);
    expect((await marks()).shopee.fastSyncRequestedAt).toEqual(asked);
    expect(await serveFastSyncRequest(shopee, new Date(asked.getTime() + 1000))).toBe(true);
    const m = await marks();
    expect(m.shopee.fastSyncRequestedAt).toBeNull();
    expect(m.shopee.fastSyncServedAt).not.toBeNull();
    // Gian không có mốc: không ghi gì.
    expect(await serveFastSyncRequest(pos, new Date())).toBe(false);
    expect((await marks()).pos.fastSyncServedAt).toBeNull();
  });

  it("chế độ Quét nhiều (fast=1) và công tắc tắt: không xin, câu trả lời gọn như cũ", async () => {
    const fast = await get(`/orders/lookup?fast=1&code=${MISS}`);
    expect(fast.status).toBe(404);
    expect(fast.body).toEqual({ error: `Không tìm thấy đơn nào có mã "${MISS}"` });
    expect((await marks()).shopee.fastSyncRequestedAt).toBeNull();

    process.env.SCAN_RESCUE = "off";
    const off = await get(`/orders/lookup?code=${MISS}`);
    expect(off.body).toEqual({ error: `Không tìm thấy đơn nào có mã "${MISS}"` });
    expect((await marks()).shopee.fastSyncRequestedAt).toBeNull();
  });

  it("nhân viên chỉ xin được gian mình được phân", async () => {
    allowed = [tiktok];
    expect((await get(`/orders/lookup?code=${MISS}`)).body.pending).toBe(true);
    const m = await marks();
    expect(m.tiktok.fastSyncRequestedAt).not.toBeNull();
    expect(m.shopee.fastSyncRequestedAt).toBeNull();
  });

  it("shop chỉ có gian không hỏi sàn được: trả lời ngay, không pending", async () => {
    allowed = [gone, pos];
    const r = await get(`/orders/lookup?code=${MISS}`);
    expect(r.status).toBe(404);
    expect(r.body.pending).toBe(false);
    expect(r.body.error).toBe(`Không tìm thấy đơn nào có mã "${MISS}"`);
  });

  it("câu nhặt của worker: ai xin trước đi trước; bỏ gian đang có người cầm, gian đã ngắt, gian ngủ đông", async () => {
    const mine4 = [shopee, tiktok, gone, pos];
    const pick = async (skip: string[] = []) => {
      const stale = new Date(Date.now() - 15 * 60_000);
      const rows = await prisma.channel.findMany({
        where: { AND: [fastSyncRequestedWhere(stale, skip), { id: { in: mine4 } }] },
        orderBy: { fastSyncRequestedAt: "asc" },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    };
    expect(await pick()).toEqual([]);
    const t = Date.now();
    await prisma.channel.update({ where: { id: tiktok }, data: { fastSyncRequestedAt: new Date(t - 9000) } });
    await prisma.channel.update({ where: { id: shopee }, data: { fastSyncRequestedAt: new Date(t - 3000) } });
    await prisma.channel.update({ where: { id: gone }, data: { fastSyncRequestedAt: new Date(t - 20_000) } });
    expect(await pick()).toEqual([tiktok, shopee]);
    expect(await pick([tiktok])).toEqual([shopee]);
    // Đang có worker cầm → bỏ; khóa mồ côi (quá 15 phút) → nhặt lại.
    await prisma.channel.update({ where: { id: tiktok }, data: { syncLockedAt: new Date() } });
    expect(await pick()).toEqual([shopee]);
    await prisma.channel.update({ where: { id: tiktok }, data: { syncLockedAt: new Date(t - 16 * 60_000) } });
    expect(await pick()).toEqual([tiktok, shopee]);
    await prisma.channel.update({ where: { id: shopee }, data: { hibernatedAt: new Date() } });
    expect(await pick()).toEqual([tiktok]);
  });
});
