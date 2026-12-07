// ============================================================
// CHUÔNG GÓI KHÔNG PHÁT TRÙNG (07/12/2026) — kiểm trên DB dev.
//
// Lỗi đã đo trên prod: khách mở app là 8–23 request song song cùng trượt cache trạng thái
// gói, mỗi request tự tính lại và tự phát chuông "Gói … hết hạn ngày …" → khách nhận cả
// chùm (14 ngày: 286 cụm / 56 khách / 1.964 dòng `plan_expiry`; `plan_quota` 21 cụm).
//
// Các ca ở đây giả lập nhiều TIẾN TRÌNH cùng tính một lúc bằng cách xóa cache trước mỗi
// lệnh gọi (invalidatePlanState gỡ luôn lượt đang tính dở) — nên phần chống trùng được
// kiểm là phần ở DATABASE (giành quyền phát trên dòng thuê bao), không phải phần gộp
// lệnh trong RAM.
// ============================================================
import "./load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { getOwnerPlanState, invalidatePlanState } from "../../services/plan-enforcement";

const STAMP = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

let ownerId = "";
let planId = "";
let channelId = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** N lượt tính THẬT chạy song song (mỗi lượt như một tiến trình chưa có cache). */
function stampede(n: number) {
  return Promise.all(
    Array.from({ length: n }, () => {
      invalidatePlanState(ownerId);
      return getOwnerPlanState(ownerId);
    })
  );
}

/**
 * Chuông phát kiểu "bắn rồi quên" (void notify) nên phải chờ cho lắng: đếm tới khi hai
 * lần đọc liền nhau cách 400 ms ra cùng một số và đã có ít nhất `atLeast` dòng.
 */
async function settledCount(type: string, atLeast: number, titleContains?: string): Promise<number> {
  const where = { ownerId, type, ...(titleContains ? { title: { contains: titleContains } } : {}) };
  let last = -1;
  for (let i = 0; i < 25; i++) {
    const n = await prisma.notification.count({ where });
    if (n === last && n >= atLeast) return n;
    last = n;
    await sleep(400);
  }
  return last;
}

async function setOrderCount(n: number) {
  await prisma.order.deleteMany({ where: { channelId } });
  for (let i = 0; i < n; i++) {
    await prisma.order.create({
      data: { channelId, orderCode: `TEST-PLANC-${STAMP}-${i}`, customerName: "Khách test", itemCount: 1 },
    });
  }
}

beforeAll(async () => {
  const owner = await prisma.user.create({
    data: { email: `test-planc-${STAMP}@hubsell.test`, passwordHash: "x", fullName: `TEST planc-${STAMP}`, role: "ADMIN" },
  });
  ownerId = owner.id;
  const channel = await prisma.channel.create({
    data: {
      userId: ownerId,
      channelName: "SHOPEE",
      shopName: `TEST planc ${STAMP}`,
      apiToken: `test_planc_${STAMP}`,
      status: "ACTIVE",
    },
  });
  channelId = channel.id;
  const plan = await prisma.servicePlan.create({
    data: {
      code: `TSTC${STAMP}`,
      name: "Test Chime",
      priceMonthly: 99_000,
      maxOrdersPerMonth: 10,
      maxChannels: 1,
      maxStaff: 1,
      isActive: true,
    },
  });
  planId = plan.id;
  await prisma.subscription.create({
    data: { userId: ownerId, planId, isTrial: true, currentPeriodEnd: new Date(Date.now() + 2 * DAY_MS) },
  });
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { ownerId } });
  await prisma.user.deleteMany({ where: { OR: [{ id: ownerId }, { ownerId }] } });
  await prisma.servicePlan.deleteMany({ where: { id: planId } });
  await prisma.$disconnect();
});

describe("chuông kỳ hạn gói — không phát trùng", () => {
  it("gói còn 2 ngày, 20 lượt tính song song → đúng MỘT chuông sắp hết hạn", async () => {
    await stampede(20);
    expect(await settledCount("plan_expiry", 1)).toBe(1);
  });

  it("khách đọc xong thì trong ngày KHÔNG phát lại", async () => {
    await prisma.notification.updateMany({ where: { ownerId }, data: { readAt: new Date() } });
    await stampede(5);
    await sleep(800);
    expect(await settledCount("plan_expiry", 1)).toBe(1);
  });

  it("sang ngày mới (dòng thuê bao còn mang khóa của ngày cũ) → nhắc lại đúng một bản", async () => {
    await prisma.subscription.update({
      where: { userId: ownerId },
      data: { expiryNotifiedKey: "soon:1999-01-01T00:00:00.000Z:1999-01-01" },
    });
    await stampede(20);
    expect(await settledCount("plan_expiry", 2)).toBe(2);
  });

  it("gói đã hết hạn 2 ngày, 20 lượt song song → đúng MỘT chuông đã hết hạn", async () => {
    await prisma.subscription.update({
      where: { userId: ownerId },
      data: { currentPeriodEnd: new Date(Date.now() - 2 * DAY_MS) },
    });
    await stampede(20);
    expect(await settledCount("plan_expiry", 1, "đã hết hạn")).toBe(1);
  });
});

describe("chuông trần đơn — không phát trùng", () => {
  it("chạm 80 %, 20 lượt song song → một chuông, mốc ghi 80", async () => {
    await prisma.subscription.update({
      where: { userId: ownerId },
      data: { isTrial: false, currentPeriodEnd: new Date(Date.now() + 30 * DAY_MS) },
    });
    await setOrderCount(8);
    const states = await stampede(20);
    expect(states.every((s) => s.orders.state === "warn")).toBe(true);
    expect(await settledCount("plan_quota", 1)).toBe(1);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: ownerId } });
    expect(sub.quotaNotifiedLevel).toBe(80);
  });

  it("lên 100 %, 20 lượt song song → thêm đúng một chuông, mốc ghi 100, có mốc ân hạn", async () => {
    await setOrderCount(10);
    await stampede(20);
    expect(await settledCount("plan_quota", 2)).toBe(2);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: ownerId } });
    expect(sub.quotaNotifiedLevel).toBe(100);
    expect(sub.overQuotaSince).not.toBeNull();
  });

  it("đã báo mốc 100 rồi thì các lượt sau không báo lại, mốc không tụt", async () => {
    await stampede(10);
    await sleep(800);
    expect(await settledCount("plan_quota", 2)).toBe(2);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: ownerId } });
    expect(sub.quotaNotifiedLevel).toBe(100);
  });
});

describe("getOwnerPlanState — gộp các lệnh đang tính dở", () => {
  it("20 lệnh cùng lúc khi cache trống → chung MỘT lượt tính (cùng một kết quả)", async () => {
    invalidatePlanState(ownerId);
    const states = await Promise.all(Array.from({ length: 20 }, () => getOwnerPlanState(ownerId)));
    expect(states.every((s) => s === states[0])).toBe(true);
  });

  it("xóa cache giữa lúc đang tính → lệnh sau tính lại, kết quả cũ không được ghi đè vào cache", async () => {
    invalidatePlanState(ownerId);
    const p1 = getOwnerPlanState(ownerId);
    invalidatePlanState(ownerId); // vd vừa ghi nhận thanh toán
    const p2 = getOwnerPlanState(ownerId);
    const [s1, s2] = await Promise.all([p1, p2]);
    expect(s1).not.toBe(s2);
    expect(await getOwnerPlanState(ownerId)).toBe(s2);
  });
});
