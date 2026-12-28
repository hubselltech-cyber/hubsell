// ============================================================
// TRẠNG THÁI GÓI: trả số vừa hết hạn, tính lại ở nền (tầng C, services/plan-enforcement.ts — STALE_OK_MS) — DB dev.
//
// Lượt tính có câu đếm đơn của kỳ; lúc database nghẽn (28/12/2026) nó mất 34–90 giây và `subscription/me` chờ theo.
// Luật mới chỉ áp cho nơi gọi bật `allowStale`. Phải giữ: (1) không bật thì y như cũ; (2) sau `invalidatePlanState`
// luôn tính mới; (3) số quá cũ thì không trả; (4) lượt nền lỗi không làm sập tiến trình.
// ============================================================
import "../../integrations/__tests__/load-env";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { prisma } from "../../lib/prisma";
import { STALE_OK_MS, getOwnerPlanState, invalidatePlanState } from "../plan-enforcement";

const STAMP = Date.now();
let ownerId = "";
let channelId = "";

const realNow = Date.now.bind(Date);
let skew = 0;
const jump = (ms: number) => {
  skew += ms;
};

async function addChannel(tag: string): Promise<void> {
  await prisma.channel.create({
    data: { userId: ownerId, channelName: "TIKTOK", shopName: `TEST stale ${STAMP} ${tag}`, apiToken: `test_stale_${STAMP}_${tag}`, status: "ACTIVE" },
  });
}

const flush = async () => {
  // Chờ lượt tính ở nền xong: lượt không bật allowStale dùng chung lượt đang chạy (hoặc tự tính nếu đã xong).
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 25));
};

beforeAll(async () => {
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
  const owner = await prisma.user.create({
    data: { email: `test-stale-${STAMP}@hubsell.test`, passwordHash: "x", fullName: `TEST stale-${STAMP}`, role: "ADMIN" },
  });
  ownerId = owner.id;
  const channel = await prisma.channel.create({
    data: { userId: ownerId, channelName: "SHOPEE", shopName: `TEST stale ${STAMP}`, apiToken: `test_stale_${STAMP}`, status: "ACTIVE" },
  });
  channelId = channel.id;
});

afterEach(() => {
  invalidatePlanState(ownerId);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await prisma.order.deleteMany({ where: { channelId } });
  await prisma.notification.deleteMany({ where: { ownerId } });
  await prisma.user.deleteMany({ where: { OR: [{ id: ownerId }, { ownerId }] } });
  await prisma.$disconnect();
});

describe("getOwnerPlanState — allowStale", () => {
  it("số vừa hết hạn: nơi bật allowStale nhận NGAY số cũ, lượt kế nhận số mới; nơi không bật vẫn chờ số mới", async () => {
    const first = await getOwnerPlanState(ownerId);
    expect(first.usage.channels).toBe(1);
    await addChannel("a");

    // Còn trong 60 giây: ai cũng nhận số trong bộ đệm.
    expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels).toBe(1);

    jump(61_000);
    const t0 = realNow();
    const stale = await getOwnerPlanState(ownerId, { allowStale: true });
    expect(stale.usage.channels, "phải trả số cũ ngay").toBe(1);
    expect(realNow() - t0, "không được chờ lượt tính").toBeLessThan(20);

    await flush();
    expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels, "lượt nền đã tính xong").toBe(2);

    // Nơi không bật: hết hạn là tính mới, như trước.
    await addChannel("b");
    jump(61_000);
    expect((await getOwnerPlanState(ownerId)).usage.channels).toBe(3);
  });

  it("sau invalidatePlanState (thanh toán, thêm gian…): allowStale cũng phải tính MỚI, không trả số cũ", async () => {
    const before = (await getOwnerPlanState(ownerId)).usage.channels;
    await addChannel("c");
    jump(61_000);
    invalidatePlanState(ownerId);
    expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels).toBe(before + 1);
  });

  it(`số cũ quá ${STALE_OK_MS / 60_000} phút thì không trả nữa, kể cả khi bật allowStale`, async () => {
    const before = (await getOwnerPlanState(ownerId)).usage.channels;
    await addChannel("d");
    jump(60_000 + STALE_OK_MS + 1_000);
    expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels).toBe(before + 1);
  });

  it("nhiều request cùng trượt bộ đệm: mỗi request nhận số cũ ngay, chỉ MỘT lượt tính chạy ở nền", async () => {
    await getOwnerPlanState(ownerId);
    jump(61_000);
    const spy = vi.spyOn(prisma.subscription, "findUnique");
    const before = spy.mock.calls.length;
    await Promise.all(Array.from({ length: 12 }, () => getOwnerPlanState(ownerId, { allowStale: true })));
    await flush();
    expect(spy.mock.calls.length - before).toBe(1);
    spy.mockRestore();
  });

  it("lượt tính ở nền lỗi: request vẫn nhận số cũ, không có lỗi nào lọt ra ngoài; hết hạn số cũ thì lỗi mới tới nơi gọi", async () => {
    const good = await getOwnerPlanState(ownerId);
    jump(61_000);
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    const errLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = vi.spyOn(prisma.subscription, "findUnique").mockImplementation((() => {
      throw new Error("database rớt");
    }) as never);
    try {
      expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels).toBe(good.usage.channels);
      await flush();
      expect(unhandled).toEqual([]);
      expect(errLog.mock.calls.some((c) => String(c[0]).includes("Tính lại trạng thái gói ở nền lỗi"))).toBe(true);
      // Số cũ vẫn dùng được trong hạn…
      expect((await getOwnerPlanState(ownerId, { allowStale: true })).usage.channels).toBe(good.usage.channels);
      await flush();
      // …quá hạn thì nơi gọi nhận lỗi thật (requirePlanUnlocked cho qua, subscription/me trả lỗi) — như trước khi có luật này.
      jump(STALE_OK_MS + 1_000);
      await expect(getOwnerPlanState(ownerId, { allowStale: true })).rejects.toThrow("database rớt");
    } finally {
      broken.mockRestore();
      errLog.mockRestore();
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
