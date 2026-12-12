// Đánh thức làn tự chuẩn bị hàng khi đơn về (12/12/2026) — trên DB dev thật.
// Kiểm từng ca của câu đánh thức, câu trả việc, và một lượt runLane thật: đơn về
// GIỮA lúc lượt đang chạy thì lượt kế tới sau khoảng gom chứ không ngủ 30′.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";

import { prisma } from "../../lib/prisma";
import { AUTO_ARRANGE } from "../../config/marketplace-read";
import { AUTO_ARRANGE_STREAM } from "../../lib/auto-arrange";
import { runLane, type LeaseItem } from "../sync-lanes";
import { upsertShopeeOrderTx } from "../../integrations/shopee/service";
import type { ShopeeOrderDetail } from "../../integrations/shopee/client";
import {
  AUTO_ARRANGE_BACKOFF,
  AUTO_ARRANGE_IDLE,
  autoArrangeLeaseStore,
  markAutoArrangeIdle,
  pokeAutoArrange,
  pokeAutoArrangeForOrder,
} from "../auto-arrange-poke";

const stamp = Date.now().toString(36);
/** Làn riêng của tệp test — vòng nhặt không đụng dòng làn thật trên DB dev. */
const LANE = `fulfill-test-${stamp}`;
const G = AUTO_ARRANGE.GATHER_MS;
const MIN = 60_000;
const OWNER = `test-${stamp}`;

let userId = "";
let channelId = "";
let item: LeaseItem;

const row = () =>
  prisma.syncCursor.findUniqueOrThrow({ where: { channelId_stream: { channelId, stream: AUTO_ARRANGE_STREAM } } });

async function setRow(over: { dueInMs: number; leasedForMs?: number; lastStatus?: string | null; cursorAt?: Date }) {
  const now = Date.now();
  await prisma.syncCursor.upsert({
    where: { channelId_stream: { channelId, stream: AUTO_ARRANGE_STREAM } },
    update: {
      dueAt: new Date(now + over.dueInMs),
      leaseOwner: over.leasedForMs ? OWNER : null,
      leaseUntil: over.leasedForMs ? new Date(now + over.leasedForMs) : null,
      lastStatus: over.lastStatus ?? null,
      cursorAt: over.cursorAt ?? new Date(now - 60 * MIN),
    },
    create: {
      channelId,
      stream: AUTO_ARRANGE_STREAM,
      lane: LANE,
      windowMs: 0,
      dueAt: new Date(now + over.dueInMs),
      leaseOwner: over.leasedForMs ? OWNER : null,
      leaseUntil: over.leasedForMs ? new Date(now + over.leasedForMs) : null,
      lastStatus: over.lastStatus ?? null,
      cursorAt: over.cursorAt ?? new Date(now - 60 * MIN),
    },
  });
  return row();
}

/** dueAt cách hiện tại bao nhiêu ms (dung sai cho độ trễ câu lệnh + lệch đồng hồ máy / DB). */
const dueIn = (r: { dueAt: Date }) => r.dueAt.getTime() - Date.now();
const near = (ms: number, target: number, tol = 5_000) => Math.abs(ms - target) <= tol;

describe("pokeAutoArrange + autoArrangeLeaseStore (DB dev)", () => {
  beforeAll(async () => {
    const u = await prisma.user.create({
      data: { email: `test-auto-poke-${stamp}@hubsell.test`, passwordHash: "x", fullName: "TEST", role: "ADMIN" },
      select: { id: true },
    });
    userId = u.id;
    const c = await prisma.channel.create({
      data: {
        userId,
        channelName: ChannelName.SHOPEE,
        shopName: `TEST-poke-${stamp}`,
        externalShopId: `92${stamp}`,
        status: "ACTIVE",
        refreshToken: "x",
        autoArrangeEnabledAt: new Date(),
      },
      select: { id: true },
    });
    channelId = c.id;
    item = { channelId, stream: AUTO_ARRANGE_STREAM, lane: LANE };
  });

  beforeEach(async () => {
    await prisma.syncCursor.deleteMany({ where: { channelId } });
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { channelId } });
    await prisma.syncCursor.deleteMany({ where: { channelId } });
    await prisma.channel.deleteMany({ where: { id: channelId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  // ---------- câu đánh thức ----------

  it("gian đang nghỉ xa (hẹn 30′ nữa) → kéo lượt về sau khoảng gom", async () => {
    const before = await setRow({ dueInMs: 30 * MIN });
    expect(await pokeAutoArrange(channelId)).toBe(true);
    const after = await row();
    expect(near(dueIn(after), G)).toBe(true);
    expect(after.cursorAt.getTime()).not.toBe(before.cursorAt.getTime());
  });

  it("gian đã hẹn trong khoảng gom → không ghi gì (đơn về dồn dập chỉ tốn một lượt)", async () => {
    const before = await setRow({ dueInMs: G / 2 });
    expect(await pokeAutoArrange(channelId)).toBe(false);
    const after = await row();
    expect(after.dueAt.getTime()).toBe(before.dueAt.getTime());
    expect(after.cursorAt.getTime()).toBe(before.cursorAt.getTime());
  });

  it("gian đã tới hạn, đang chờ làn nhặt → không ghi gì", async () => {
    const before = await setRow({ dueInMs: -10_000 });
    expect(await pokeAutoArrange(channelId)).toBe(false);
    expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
  });

  it("gian ĐANG CHẠY (còn thuê bao) → chỉ đổi dấu cursorAt, không đụng dueAt / thuê bao", async () => {
    const before = await setRow({ dueInMs: -2_000, leasedForMs: 90_000 });
    expect(await pokeAutoArrange(channelId)).toBe(true);
    const after = await row();
    expect(after.cursorAt.getTime()).not.toBe(before.cursorAt.getTime());
    expect(after.dueAt.getTime()).toBe(before.dueAt.getTime());
    expect(after.leaseOwner).toBe(OWNER);
  });

  it("gian đang LÙI vì lỗi → không kéo lượt về (không dội sàn đang 429)", async () => {
    const before = await setRow({ dueInMs: 5 * MIN, lastStatus: AUTO_ARRANGE_BACKOFF });
    expect(await pokeAutoArrange(channelId)).toBe(false);
    expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
  });

  it("gian đang lùi nhưng lượt thử lại ĐANG CHẠY → vẫn đánh dấu", async () => {
    await setRow({ dueInMs: -1_000, leasedForMs: 90_000, lastStatus: AUTO_ARRANGE_BACKOFF });
    expect(await pokeAutoArrange(channelId)).toBe(true);
  });

  it("thuê bao đã hết hạn (tiến trình chết) coi như không chạy → kéo lượt về", async () => {
    await setRow({ dueInMs: 30 * MIN, leasedForMs: -5_000 });
    expect(await pokeAutoArrange(channelId)).toBe(true);
    expect(near(dueIn(await row()), G)).toBe(true);
  });

  it("gian không có dòng làn (công tắc tắt) → không ghi, không lỗi", async () => {
    expect(await pokeAutoArrange(channelId)).toBe(false);
  });

  // ---------- điểm gắn ở ba sàn ----------

  it("pokeAutoArrangeForOrder: gian tắt công tắc / đơn máy không làm được → không ghi", async () => {
    const before = await setRow({ dueInMs: 30 * MIN });
    const ok = { shippingStatus: "PENDING", paymentStatus: "PAID", cancelRequested: false, carrierName: "SPX Express" };
    pokeAutoArrangeForOrder({ id: channelId, autoArrangeEnabledAt: null }, ok);
    pokeAutoArrangeForOrder({ id: channelId, autoArrangeEnabledAt: new Date() }, { ...ok, paymentStatus: "UNPAID" });
    pokeAutoArrangeForOrder({ id: channelId, autoArrangeEnabledAt: new Date() }, { ...ok, carrierName: "SPX Instant" });
    pokeAutoArrangeForOrder({ id: channelId, autoArrangeEnabledAt: new Date() }, { ...ok, shippingStatus: "PROCESSED" });
    await new Promise((r) => setTimeout(r, 300));
    expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
  });

  it("pokeAutoArrangeForOrder: đơn đủ điều kiện ở gian đang bật → kéo lượt về", async () => {
    await setRow({ dueInMs: 30 * MIN });
    pokeAutoArrangeForOrder(
      { id: channelId, autoArrangeEnabledAt: new Date() },
      { shippingStatus: "PENDING", paymentStatus: "PAID", cancelRequested: false, carrierName: null }
    );
    await expect.poll(async () => near(dueIn(await row()), G), { timeout: 5_000 }).toBe(true);
  });

  // ---------- gắn thật ở hàm ghi đơn Shopee (đường webhook + quét lô dùng chung) ----------

  describe("upsertShopeeOrderTx đánh thức làn", () => {
    const detail = (order_sn: string, order_status: string, shipping_carrier?: string, note?: string): ShopeeOrderDetail => ({
      order_sn,
      order_status,
      total_amount: 0,
      update_time: Math.floor(Date.now() / 1000),
      item_list: [],
      ...(shipping_carrier ? { shipping_carrier } : {}),
      ...(note ? { note } : {}),
    });
    const upsert = async (d: ShopeeOrderDetail) => {
      const channel = await prisma.channel.findUniqueOrThrow({ where: { id: channelId } });
      await prisma.$transaction((tx) => upsertShopeeOrderTx(tx, channel, d, 0));
    };
    const pulled = async () => near(dueIn(await row()), G);
    /** Câu đánh thức không chờ → cho nó 400 ms rồi mới kết luận "không kéo". */
    const settle = () => new Promise((r) => setTimeout(r, 400));

    afterAll(async () => {
      await prisma.order.deleteMany({ where: { channelId } });
    });

    it("đơn MỚI đã thanh toán, chờ xử lý → kéo lượt về", async () => {
      await setRow({ dueInMs: 30 * MIN });
      await upsert(detail(`PK-NEW-${stamp}`, "READY_TO_SHIP", "SPX Express"));
      await expect.poll(pulled, { timeout: 5_000 }).toBe(true);
    });

    it("đơn mới CHƯA thanh toán → không kéo; khách trả tiền (cập nhật) → kéo", async () => {
      const before = await setRow({ dueInMs: 30 * MIN });
      await upsert(detail(`PK-PAY-${stamp}`, "UNPAID"));
      await settle();
      expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
      await upsert(detail(`PK-PAY-${stamp}`, "READY_TO_SHIP"));
      await expect.poll(pulled, { timeout: 5_000 }).toBe(true);
    });

    it("đơn mới hỏa tốc → không kéo (để người làm)", async () => {
      const before = await setRow({ dueInMs: 30 * MIN });
      await upsert(detail(`PK-EXP-${stamp}`, "READY_TO_SHIP", "SPX Instant"));
      await settle();
      expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
    });

    it("đơn đang chờ chỉ đổi ghi chú → không kéo; sàn gán tên hãng → kéo", async () => {
      await upsert(detail(`PK-NOTE-${stamp}`, "READY_TO_SHIP"));
      await settle();
      const before = await setRow({ dueInMs: 30 * MIN });
      await upsert(detail(`PK-NOTE-${stamp}`, "READY_TO_SHIP", undefined, "ghi chú mới"));
      await settle();
      expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
      await upsert(detail(`PK-NOTE-${stamp}`, "READY_TO_SHIP", "SPX Express"));
      await expect.poll(pulled, { timeout: 5_000 }).toBe(true);
    });

    it("gian TẮT công tắc → ghi đơn không đụng dòng làn", async () => {
      await prisma.channel.update({ where: { id: channelId }, data: { autoArrangeEnabledAt: null } });
      try {
        const before = await setRow({ dueInMs: 30 * MIN });
        await upsert(detail(`PK-OFF-${stamp}`, "READY_TO_SHIP", "SPX Express"));
        await settle();
        expect((await row()).dueAt.getTime()).toBe(before.dueAt.getTime());
      } finally {
        await prisma.channel.update({ where: { id: channelId }, data: { autoArrangeEnabledAt: new Date() } });
      }
    });
  });

  // ---------- trả việc ----------

  it("trả việc sau lượt nghỉ bình thường, không có đơn mới → giữ đúng hẹn, lastStatus idle", async () => {
    const r0 = await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    markAutoArrangeIdle(item, r0.cursorAt);
    await autoArrangeLeaseStore.release(item, OWNER, new Date(Date.now() + 30 * MIN));
    const after = await row();
    expect(near(dueIn(after), 30 * MIN)).toBe(true);
    expect(after.lastStatus).toBe(AUTO_ARRANGE_IDLE);
    expect(after.leaseOwner).toBeNull();
    expect(after.leaseUntil).toBeNull();
  });

  it("trả việc sau lượt nghỉ bình thường mà CÓ đơn về trong lúc chạy → hẹn lại sau khoảng gom", async () => {
    const r0 = await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    await pokeAutoArrange(channelId);
    markAutoArrangeIdle(item, r0.cursorAt);
    await autoArrangeLeaseStore.release(item, OWNER, new Date(Date.now() + 30 * MIN));
    const after = await row();
    expect(near(dueIn(after), G)).toBe(true);
    expect(after.lastStatus).toBe(AUTO_ARRANGE_IDLE);
    expect(after.leaseOwner).toBeNull();
  });

  it("lượt 'còn nữa' (hẹn 0) mà có đơn về → vẫn chạy ngay, không bị đẩy ra sau khoảng gom", async () => {
    const r0 = await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    await pokeAutoArrange(channelId);
    markAutoArrangeIdle(item, r0.cursorAt);
    await autoArrangeLeaseStore.release(item, OWNER, new Date());
    expect(dueIn(await row())).toBeLessThan(5_000);
  });

  it("trả việc sau lượt LÙI vì lỗi (không đánh dấu nghỉ) → giữ hẹn lùi dù có đơn về, lastStatus backoff", async () => {
    await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    await pokeAutoArrange(channelId);
    await autoArrangeLeaseStore.release(item, OWNER, new Date(Date.now() + 5 * MIN));
    const after = await row();
    expect(near(dueIn(after), 5 * MIN)).toBe(true);
    expect(after.lastStatus).toBe(AUTO_ARRANGE_BACKOFF);
    // Và đơn về tiếp trong lúc lùi cũng không kéo lượt.
    expect(await pokeAutoArrange(channelId)).toBe(false);
  });

  it("đã mất thuê bao (tiến trình khác nhặt) → trả việc không ghi đè", async () => {
    const r0 = await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    markAutoArrangeIdle(item, r0.cursorAt);
    await autoArrangeLeaseStore.release(item, "tien-trinh-khac", new Date(Date.now() + 30 * MIN));
    const after = await row();
    expect(after.leaseOwner).toBe(OWNER);
    expect(after.dueAt.getTime()).toBe(r0.dueAt.getTime());
  });

  it("dấu nghỉ chỉ dùng một lần: lượt sau lùi vì lỗi không ăn theo dấu của lượt trước", async () => {
    const r0 = await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    markAutoArrangeIdle(item, r0.cursorAt);
    await autoArrangeLeaseStore.release(item, OWNER, new Date(Date.now() + 30 * MIN));
    await setRow({ dueInMs: -1_000, leasedForMs: 90_000 });
    await autoArrangeLeaseStore.release(item, OWNER, new Date(Date.now() + 5 * MIN));
    expect((await row()).lastStatus).toBe(AUTO_ARRANGE_BACKOFF);
  });

  // ---------- cả vòng làn ----------

  it("runLane thật: đơn về GIỮA lượt đang chạy → lượt kế sau khoảng gom, không ngủ 30′", async () => {
    await setRow({ dueInMs: -1_000 });
    const stop = new AbortController();
    let runs = 0;
    const done = runLane({
      lane: LANE,
      concurrency: 1,
      owner: OWNER,
      store: autoArrangeLeaseStore,
      stop: stop.signal,
      idlePollMs: 200,
      handle: async (it) => {
        runs++;
        const seen = (await row()).cursorAt; // đầu lượt: đọc dấu
        await pokeAutoArrange(channelId); // đơn về khi lượt đang chạy
        markAutoArrangeIdle(it, seen);
        return 30 * MIN;
      },
    });
    await expect.poll(() => runs, { timeout: 10_000 }).toBe(1);
    await expect.poll(async () => (await row()).leaseOwner, { timeout: 5_000 }).toBeNull();
    stop.abort();
    await done;
    const after = await row();
    expect(near(dueIn(after), G)).toBe(true);
    expect(after.lastStatus).toBe(AUTO_ARRANGE_IDLE);
    expect(runs).toBe(1);
  });
});
