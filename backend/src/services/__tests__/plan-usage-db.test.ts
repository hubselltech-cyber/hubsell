// ============================================================
// SỐ ĐƠN CỦA KỲ LÀ KẾT QUẢ VIỆC NỀN (lát B3, services/plan-usage.ts + workers/plan-usage.ts) — DB dev.
//
// Phải giữ:
//   (1) công tắc trống: y như cũ (request tự đếm);
//   (2) đường mới cho ĐÚNG con số, mốc, tiền vượt của đường cũ khi worker vừa đếm xong;
//   (3) đường mới KHÔNG đếm trên bảng Order trong lượt tính của request;
//   (4) số lưu của kỳ khác / chưa đếm → `pending`, không dùng nhầm số kỳ trước;
//   (5) nhặt vé: không nhặt trùng trong hạn thuê, dòng chưa từng đếm đi trước;
//   (6) các việc đổi kỳ / trần (invalidatePlanState) kéo hạn đếm về ngay; khách xin đếm lại thì có khoảng nghỉ.
// ============================================================
import "../../integrations/__tests__/load-env";
import { PackagePaymentMethod } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { prisma } from "../../lib/prisma";
import { runPlanUsageTick } from "../../workers/plan-usage";
import { getOwnerPlanState, invalidatePlanState } from "../plan-enforcement";
import { cycleOverageFor } from "../plan-overage";
import {
  USAGE_LEASE_MS,
  USAGE_STALE_MS,
  claimDueUsage,
  cycleUsageKey,
  recountUsage,
  requestUsageRecount,
  shadowMeter,
  usageBacklog,
  type RecountTarget,
} from "../plan-usage";

const STAMP = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const NOW = Date.now();

const ids = { trial: "", paid: "", planTrial: "", planPaid: "", subTrial: "", subPaid: "" };
const channels: Record<string, string> = {};

async function makeOwner(tag: string): Promise<string> {
  const u = await prisma.user.create({
    data: { email: `test-usage-${tag}-${STAMP}@hubsell.test`, passwordHash: "x", fullName: `TEST usage-${tag}-${STAMP}`, role: "ADMIN" },
  });
  return u.id;
}

async function makeChannel(ownerId: string, tag: string, channelName: "SHOPEE" | "TIKTOK" | "OFFLINE"): Promise<string> {
  const c = await prisma.channel.create({
    data: { userId: ownerId, channelName, shopName: `TEST usage ${STAMP} ${tag}`, apiToken: `test_usage_${STAMP}_${tag}`, status: "ACTIVE" },
  });
  channels[tag] = c.id;
  return c.id;
}

async function makeOrders(channelTag: string, n: number, createdAt: Date, label: string): Promise<void> {
  await prisma.order.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      channelId: channels[channelTag],
      orderCode: `TEST-USAGE-${STAMP}-${channelTag}-${label}-${i}`,
      customerName: "Khách test",
      itemCount: 1,
      createdAt,
    })),
  });
}

/** Trạng thái TƯƠI ở chế độ cho trước (bỏ bộ đệm 60 giây). invalidate ở chế độ "live" để không kéo hạn đếm. */
async function stateIn(mode: "" | "shadow" | "stored", ownerId: string) {
  delete process.env.PLAN_USAGE_MODE;
  invalidatePlanState(ownerId);
  if (mode) process.env.PLAN_USAGE_MODE = mode;
  try {
    return await getOwnerPlanState(ownerId);
  } finally {
    delete process.env.PLAN_USAGE_MODE;
  }
}

const usageRow = (subId: string) =>
  prisma.subscription.findUniqueOrThrow({
    where: { id: subId },
    select: { usageOrders: true, usageKey: true, usageCountedAt: true, usageNextCountAt: true, updatedAt: true },
  });

const targetOf = async (subId: string): Promise<RecountTarget> => {
  const s = await prisma.subscription.findUniqueOrThrow({
    where: { id: subId },
    include: { plan: { select: { maxOrdersPerMonth: true, minOrdersPerMonth: true } } },
  });
  return { id: s.id, userId: s.userId, isTrial: s.isTrial, usageOrders: s.usageOrders, usageKey: s.usageKey, usageCountedAt: s.usageCountedAt, plan: s.plan };
};

const clearUsage = (subId: string) =>
  prisma.subscription.update({ where: { id: subId }, data: { usageOrders: null, usageKey: null, usageCountedAt: null, usageNextCountAt: null } });

beforeAll(async () => {
  ids.trial = await makeOwner("trial");
  ids.paid = await makeOwner("paid");
  await makeChannel(ids.trial, "trialShopee", "SHOPEE");
  await makeChannel(ids.trial, "trialPos", "OFFLINE");
  await makeChannel(ids.paid, "paidTiktok", "TIKTOK");

  ids.planTrial = (
    await prisma.servicePlan.create({
      data: { code: `TSTUT${STAMP}`, name: "Test Usage Trial", priceMonthly: 99_000, maxOrdersPerMonth: 10, maxChannels: 5, maxStaff: 1, isActive: true },
    })
  ).id;
  // Trần 7 đơn, 99.000 ₫ / tháng → đơn giá vượt 14.142,86 ₫ (số lẻ, để lộ mọi sai khác khi làm tròn tiền).
  ids.planPaid = (
    await prisma.servicePlan.create({
      data: { code: `TSTUP${STAMP}`, name: "Test Usage Paid", priceMonthly: 99_000, maxOrdersPerMonth: 7, maxChannels: 5, maxStaff: 1, isActive: true },
    })
  ).id;

  ids.subTrial = (
    await prisma.subscription.create({ data: { userId: ids.trial, planId: ids.planTrial, isTrial: true, currentPeriodEnd: new Date(NOW + 10 * DAY) } })
  ).id;
  const subPaid = await prisma.subscription.create({
    data: { userId: ids.paid, planId: ids.planPaid, isTrial: false, currentPeriodStart: new Date(NOW - 3 * DAY), currentPeriodEnd: new Date(NOW + 27 * DAY) },
  });
  ids.subPaid = subPaid.id;
  await prisma.packagePayment.create({
    data: {
      subscriptionId: subPaid.id,
      userId: ids.paid,
      planCode: `TSTUP${STAMP}`,
      planName: "Test Usage Paid",
      cycle: "MONTHLY",
      amount: 99_000,
      method: PackagePaymentMethod.BANK_TRANSFER,
      periodStart: new Date(NOW - 3 * DAY),
      periodEnd: new Date(NOW + 27 * DAY),
      confirmedByName: "Test",
    },
  });

  // Dùng thử: 8 đơn trên sàn vừa xong (tính) + 2 đơn bán tại quầy (không tính) + 3 đơn từ 40 ngày trước (ngoài tháng).
  const justNow = new Date(NOW - 1000);
  await makeOrders("trialShopee", 8, justNow, "now");
  await makeOrders("trialPos", 2, justNow, "pos");
  await makeOrders("trialShopee", 3, new Date(NOW - 40 * DAY), "old");
  // Đã trả tiền: 13 đơn trong chu kỳ (vượt trần 7 → 6 đơn vượt) + 4 đơn TRƯỚC ngày mua (không tính vào chu kỳ).
  await makeOrders("paidTiktok", 13, new Date(NOW - 1 * DAY), "cycle");
  await makeOrders("paidTiktok", 4, new Date(NOW - 5 * DAY), "before");
});

afterEach(() => {
  delete process.env.PLAN_USAGE_MODE;
  vi.restoreAllMocks();
});

afterAll(async () => {
  delete process.env.PLAN_USAGE_MODE;
  await prisma.order.deleteMany({ where: { channelId: { in: Object.values(channels) } } });
  await prisma.notification.deleteMany({ where: { ownerId: { in: [ids.trial, ids.paid] } } });
  await prisma.packagePayment.deleteMany({ where: { userId: { in: [ids.trial, ids.paid] } } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.trial, ids.paid] } } });
  await prisma.servicePlan.deleteMany({ where: { id: { in: [ids.planTrial, ids.planPaid] } } });
  await prisma.$disconnect();
});

describe("công tắc trống — đường cũ không đổi", () => {
  it("request tự đếm: dùng thử theo tháng dương lịch, đã trả tiền theo chu kỳ gói; không ghi gì lên dòng thuê bao", async () => {
    const trial = await stateIn("", ids.trial);
    // 8 đơn trên sàn trong tháng (đầu tháng mà chạy test thì 3 đơn cũ vẫn ngoài tháng vì cách 40 ngày).
    expect(trial.orders.used).toBe(8);
    expect(trial.orders).toMatchObject({ limit: 10, state: "warn", countedAt: null, pending: false });
    expect(trial.overage.billable).toBe(false);

    const paid = await stateIn("", ids.paid);
    expect(paid.orders).toMatchObject({ used: 13, limit: 7, countedAt: null, pending: false });
    expect(paid.overage).toMatchObject({ billable: true, estOverOrders: 6 });

    expect(await usageRow(ids.subTrial)).toMatchObject({ usageOrders: null, usageKey: null, usageCountedAt: null });
    expect(await requestUsageRecount(ids.trial)).toBe(false); // đường cũ: không ai đọc số lưu, không kéo hạn
  });
});

describe("đường mới — request chỉ đọc số worker đã ghi", () => {
  it("thuê bao CHƯA TỪNG được đếm (vừa đăng ký / vừa bật công tắc): tự đếm như đường cũ, không coi là 0 đơn", async () => {
    await clearUsage(ids.subTrial);
    await clearUsage(ids.subPaid);
    expect((await stateIn("stored", ids.trial)).orders).toMatchObject({ used: 8, state: "warn", pending: false, countedAt: null });
    const paid = await stateIn("stored", ids.paid);
    expect(paid.orders).toMatchObject({ used: 13, pending: false, countedAt: null });
    expect(paid.overage.estOverOrders).toBe(6);
  });

  it("worker đã từng đếm nhưng chưa đếm kỳ đang chạy: pending, số tạm là 0, và lượt tính KHÔNG đếm trên bảng Order", async () => {
    const stale = { usageOrders: 999, usageKey: "c:2001-01-01T00:00", usageCountedAt: new Date(NOW - 60 * MIN) };
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: stale });
    await prisma.subscription.update({ where: { id: ids.subPaid }, data: stale });
    const orderCount = vi.spyOn(prisma.order, "count");
    const raw = vi.spyOn(prisma, "$queryRaw");

    const trial = await stateIn("stored", ids.trial);
    expect(trial.orders).toMatchObject({ used: 0, pending: true, countedAt: null, state: "ok" });
    const paid = await stateIn("stored", ids.paid);
    expect(paid.orders).toMatchObject({ used: 0, limit: 7, pending: true, countedAt: null });
    expect(paid.overage).toMatchObject({ billable: true, estOverOrders: 0, estAmount: 0 });

    expect(orderCount).not.toHaveBeenCalled();
    const sqlTexts = raw.mock.calls.map((c) => (c[0] as { strings?: readonly string[] }).strings?.join("?") ?? "");
    expect(sqlTexts.length).toBeGreaterThan(0);
    for (const t of sqlTexts) expect(t).not.toContain('"Order"');
  });

  it("số lưu QUÁ CŨ (worker ngừng, hoặc công tắc từng tắt lâu rồi bật lại): không tin, tự đếm như đường cũ", async () => {
    // Cùng kỳ, nhưng đếm từ hơn 25 giờ trước và THẤP hơn số thật (3 so với 8 đơn): đọc nó là tụt mốc 80 %.
    const month = (await recountUsage(await targetOf(ids.subTrial), new Date())).key;
    const old = { usageOrders: 3, usageKey: month, usageCountedAt: new Date(Date.now() - USAGE_STALE_MS - 60_000) };
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: old });
    expect((await stateIn("stored", ids.trial)).orders).toMatchObject({ used: 8, state: "warn", pending: false, countedAt: null });
    // Còn trong hạn thì đọc số lưu (kể cả khi nó thấp hơn số thật: đó là độ trễ đã chấp nhận).
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: { ...old, usageCountedAt: new Date(Date.now() - 60 * MIN) } });
    expect((await stateIn("stored", ids.trial)).orders).toMatchObject({ used: 3, state: "ok", pending: false });
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: { quotaMonth: null, overQuotaSince: null, quotaNotifiedLevel: 0 } });
  });

  it("đếm lại ghi đúng số, đúng kỳ, hạn đếm kế; không chạm updatedAt", async () => {
    const before = await usageRow(ids.subTrial);
    const now = new Date();
    const r = await recountUsage(await targetOf(ids.subTrial), now);
    expect(r.orders).toBe(8);
    expect(r.key).toMatch(/^\d{4}-\d{2}$/);
    const row = await usageRow(ids.subTrial);
    expect(row).toMatchObject({ usageOrders: 8, usageKey: r.key });
    expect(row.usageCountedAt!.getTime()).toBe(now.getTime());
    expect(row.usageNextCountAt!.getTime()).toBe(r.nextCountAt.getTime());
    // 8 / 10 đơn = đúng mốc 80 %; mốc kế là 100 % (còn 2 đơn) → hẹn dày, không quá một ngày.
    expect(r.nextCountAt.getTime() - now.getTime()).toBeGreaterThanOrEqual(60 * 1000);
    expect(r.nextCountAt.getTime() - now.getTime()).toBeLessThan(DAY);
    expect(row.updatedAt.getTime()).toBe(before.updatedAt.getTime());

    // Lượt đếm ĐẦU của chu kỳ: hẹn mức tối thiểu (15 phút) để lượt sau thấy được tốc độ.
    await prisma.subscription.update({ where: { id: ids.subPaid }, data: { usageOrders: null, usageKey: null } });
    const first = await recountUsage(await targetOf(ids.subPaid), now);
    expect(Math.round((first.nextCountAt.getTime() - now.getTime()) / MIN)).toBe(15);
    const p = await recountUsage(await targetOf(ids.subPaid), now);
    const exact = await cycleOverageFor(ids.paid, { at: now });
    expect(p.orders).toBe(13);
    expect(p.orders).toBe(exact!.ordersCounted);
    expect(p.key).toBe(cycleUsageKey(exact!.cycleStart));
    // Đã có lượt trước cùng kỳ + đã vượt trần của gói tính tiền phần vượt → mỗi giờ một lượt.
    expect(Math.round((p.nextCountAt.getTime() - now.getTime()) / MIN)).toBe(60);
  });

  it("sau khi worker đếm: MỌI con số khách thấy bằng đúng đường cũ (đơn, mốc, tiền vượt, khóa)", async () => {
    await recountUsage(await targetOf(ids.subTrial), new Date());
    await recountUsage(await targetOf(ids.subPaid), new Date());
    for (const owner of [ids.trial, ids.paid]) {
      const live = await stateIn("", owner);
      const stored = await stateIn("stored", owner);
      expect(stored.orders.pending).toBe(false);
      expect(stored.orders.countedAt).toBeInstanceOf(Date);
      const strip = (s: typeof live) => ({
        ...s,
        usage: { ...s.usage, ordersThisMonth: 0 },
        orders: { ...s.orders, countedAt: null, pending: false },
        subscription: s.subscription && { ...s.subscription, daysLeft: null },
      });
      expect(strip(stored)).toEqual(strip(live));
      // Ở đường mới trường này là số đơn của KỲ ĐANG ĐẾM (không còn câu đếm riêng theo tháng dương lịch).
      expect(stored.usage.ordersThisMonth).toBe(stored.orders.used);
    }
    // Tiền vượt ghép từ số lưu = đúng tiền của câu chốt phiếu (làm tròn kiểu numeric).
    const exact = await cycleOverageFor(ids.paid, { at: new Date() });
    const stored = await stateIn("stored", ids.paid);
    expect(stored.overage).toMatchObject({ estOverOrders: exact!.overOrders, estAmount: exact!.amount });
    expect(exact!.overOrders).toBe(6);
  });

  it("số lưu thuộc kỳ khác (vừa sang kỳ mới): không dùng nhầm, báo pending, và KHÔNG xóa mốc chuông / đồng hồ ân hạn", async () => {
    // Shop đang vượt trần của kỳ này: đã báo mốc 100, đồng hồ ân hạn chạy từ hôm qua.
    const month = (await recountUsage(await targetOf(ids.subTrial), new Date())).key;
    const overSince = new Date(NOW - DAY);
    await prisma.subscription.update({
      where: { id: ids.subTrial },
      data: { quotaMonth: month, overQuotaSince: overSince, quotaNotifiedLevel: 100, usageOrders: 999, usageKey: "2001-01", usageCountedAt: new Date() },
    });
    const notices = await prisma.notification.count({ where: { ownerId: ids.trial } });
    const st = await stateIn("stored", ids.trial);
    expect(st.orders).toMatchObject({ used: 0, pending: true, countedAt: null });
    expect(st.locked).toBe(false);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { id: ids.subTrial } });
    expect(row).toMatchObject({ quotaMonth: month, quotaNotifiedLevel: 100 });
    expect(row.overQuotaSince!.getTime()).toBe(overSince.getTime());
    expect(await prisma.notification.count({ where: { ownerId: ids.trial } })).toBe(notices);
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: { quotaMonth: null, overQuotaSince: null, quotaNotifiedLevel: 0 } });
  });

  it("khóa mềm của gói dùng thử: vượt 100 %, chạm 120 %, hết 7 ngày ân hạn — đường mới ra đúng như đường cũ", async () => {
    const sameAsLive = async (expectState: string, expectLocked: boolean) => {
      await recountUsage(await targetOf(ids.subTrial), new Date());
      const live = await stateIn("", ids.trial);
      const stored = await stateIn("stored", ids.trial);
      expect(live.orders.state).toBe(expectState);
      expect(live.locked).toBe(expectLocked);
      expect({ used: stored.orders.used, state: stored.orders.state, ratio: stored.orders.ratio, locked: stored.locked, reason: stored.lockedReason }).toEqual({
        used: live.orders.used,
        state: live.orders.state,
        ratio: live.orders.ratio,
        locked: live.locked,
        reason: live.lockedReason,
      });
      expect(stored.orders.graceDeadline?.getTime() ?? null).toBe(live.orders.graceDeadline?.getTime() ?? null);
    };
    try {
      await makeOrders("trialShopee", 3, new Date(NOW - 1000), "extra11"); // 11 / 10 đơn
      await sameAsLive("over", false);
      // Đồng hồ ân hạn đã chạy 8 ngày → khóa dù mới 110 %.
      await prisma.subscription.update({ where: { id: ids.subTrial }, data: { overQuotaSince: new Date(Date.now() - 8 * DAY) } });
      await sameAsLive("locked", true);
      await prisma.subscription.update({ where: { id: ids.subTrial }, data: { overQuotaSince: new Date() } });
      await makeOrders("trialShopee", 1, new Date(NOW - 1000), "extra12"); // 12 / 10 đơn = 120 %
      await sameAsLive("locked", true);
    } finally {
      await prisma.order.deleteMany({ where: { channelId: channels.trialShopee, orderCode: { contains: "-extra1" } } });
      await prisma.subscription.update({ where: { id: ids.subTrial }, data: { quotaMonth: null, overQuotaSince: null, quotaNotifiedLevel: 0 } });
      await prisma.notification.deleteMany({ where: { ownerId: ids.trial } });
    }
  });

  it("chạy bóng: khách nhận số đường cũ; thước đo ghi lại số lưu lệch bao nhiêu", async () => {
    shadowMeter.drain();
    await recountUsage(await targetOf(ids.subPaid), new Date());
    await makeOrders("paidTiktok", 2, new Date(NOW - 2 * 60 * 1000), "late"); // 2 đơn về sau lượt đếm
    const st = await stateIn("shadow", ids.paid);
    expect(st.orders).toMatchObject({ used: 15, countedAt: null, pending: false });
    const line = shadowMeter.drain();
    expect(line).toContain("so được 1");
    expect(line).toContain("lệch trung bình 2.0 đơn (lớn nhất 2)");
    expect(line).toContain("KHÁC MỐC 0");
  });
});

describe("nhặt vé và xin đếm lại", () => {
  const owners = () => [ids.trial, ids.paid];

  it("dòng chưa từng đếm đi trước; nhặt rồi thì trong hạn thuê không ai nhặt lại; hết hạn thuê thì tới hạn lại", async () => {
    await clearUsage(ids.subPaid); // chưa từng đếm
    await prisma.subscription.update({ where: { id: ids.subTrial }, data: { usageNextCountAt: new Date(NOW - 5 * MIN) } }); // quá hạn 5 phút
    const now = new Date();
    const first = await claimDueUsage(1, now, owners());
    expect(first.map((t) => t.id)).toEqual([ids.subPaid]);
    expect(first[0]).toMatchObject({ userId: ids.paid, isTrial: false, hasActiveChannel: true, plan: { maxOrdersPerMonth: 7, minOrdersPerMonth: null } });
    expect(first[0].leaseUntil!.getTime()).toBe(now.getTime() + USAGE_LEASE_MS);
    const second = await claimDueUsage(5, now, owners());
    expect(second.map((t) => t.id)).toEqual([ids.subTrial]);
    expect(await claimDueUsage(5, now, owners())).toEqual([]);
    expect((await usageRow(ids.subPaid)).usageNextCountAt!.getTime()).toBe(now.getTime() + USAGE_LEASE_MS);
    // Worker chết giữa lượt: qua hạn thuê là nhặt lại được.
    const later = new Date(now.getTime() + USAGE_LEASE_MS + 1000);
    expect((await claimDueUsage(5, later, owners())).map((t) => t.id).sort()).toEqual([ids.subPaid, ids.subTrial].sort());
  });

  it("một lượt của worker: nhặt, đếm, ghi; lượt sau không còn gì tới hạn", async () => {
    await clearUsage(ids.subTrial);
    await clearUsage(ids.subPaid);
    const r = await runPlanUsageTick(new Date(), 5, owners());
    expect(r).toMatchObject({ claimed: 2, counted: 2, failed: 0 });
    expect(await usageRow(ids.subTrial)).toMatchObject({ usageOrders: 8 });
    expect(await usageRow(ids.subPaid)).toMatchObject({ usageOrders: 15 });
    expect(await runPlanUsageTick(new Date(), 5, owners())).toMatchObject({ claimed: 0, counted: 0 });
    // Hàng vé: cho hai dòng của test quá hạn 50 phút → số tới hạn tăng đúng 2, quá hạn lâu nhất ít nhất 50 phút.
    const before = await usageBacklog();
    await prisma.subscription.updateMany({ where: { id: { in: [ids.subTrial, ids.subPaid] } }, data: { usageNextCountAt: new Date(Date.now() - 50 * MIN) } });
    const after = await usageBacklog();
    expect(after.due - before.due).toBe(2);
    expect(after.oldestOverdueMin).toBeGreaterThanOrEqual(50);
    expect(after.neverCounted).toBe(before.neverCounted);
  });

  it("có người xin đếm lại TRONG LÚC worker đang đếm (vừa thanh toán): lời xin không bị ghi đè, lượt kế đếm lại ngay", async () => {
    await prisma.subscription.update({ where: { id: ids.subPaid }, data: { usageNextCountAt: new Date(Date.now() - MIN) } });
    const now = new Date();
    const [claimed] = await claimDueUsage(1, now, [ids.paid]);
    expect(claimed.id).toBe(ids.subPaid);
    // Giữa lúc nhặt vé và lúc ghi kết quả: thanh toán xong, hạn bị kéo về bây giờ.
    process.env.PLAN_USAGE_MODE = "stored";
    expect(await requestUsageRecount(ids.paid, { now })).toBe(true);
    delete process.env.PLAN_USAGE_MODE;
    await recountUsage(claimed, new Date());
    const row = await usageRow(ids.subPaid);
    expect(row.usageOrders).toBe(15); // số vẫn được ghi
    expect(row.usageNextCountAt!.getTime()).toBe(now.getTime()); // hạn giữ nguyên lời xin
    expect((await claimDueUsage(1, new Date(), [ids.paid])).map((t) => t.id)).toEqual([ids.subPaid]);
    // Không ai xin chen vào thì ghi hạn kế như thường.
    const [again] = await claimDueUsage(1, new Date(Date.now() + USAGE_LEASE_MS + 1000), [ids.paid]);
    await recountUsage(again, new Date());
    expect((await usageRow(ids.subPaid)).usageNextCountAt!.getTime()).toBeGreaterThan(Date.now() + 10 * MIN);
  });

  it("worker lỗi khi đọc chu kỳ của khách đang trả tiền: NÉM lỗi, không ghi số của nhầm kỳ", async () => {
    const before = await usageRow(ids.subPaid);
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(Object.assign(new Error("Timed out fetching a new connection"), { code: "P2024" }));
    await expect(recountUsage(await targetOf(ids.subPaid), new Date())).rejects.toThrow("Timed out");
    const row = await usageRow(ids.subPaid);
    expect(row.usageKey).toBe(before.usageKey);
    expect(row.usageOrders).toBe(before.usageOrders);
    expect(row.usageCountedAt!.getTime()).toBe(before.usageCountedAt!.getTime());
  });

  it("invalidatePlanState ở đường mới kéo hạn đếm về ngay; khách xin đếm lại thì có khoảng nghỉ", async () => {
    await recountUsage(await targetOf(ids.subTrial), new Date());
    const far = (await usageRow(ids.subTrial)).usageNextCountAt!;
    expect(far.getTime()).toBeGreaterThan(Date.now());

    // Khách mở trang Gói: mới đếm xong (trong khoảng nghỉ 15 phút) → không kéo hạn.
    process.env.PLAN_USAGE_MODE = "stored";
    expect(await requestUsageRecount(ids.trial, { minGapMs: 15 * MIN })).toBe(false);
    expect((await usageRow(ids.subTrial)).usageNextCountAt!.getTime()).toBe(far.getTime());

    // Thanh toán / đổi gói: kéo hạn về ngay, không cần khoảng nghỉ.
    invalidatePlanState(ids.trial);
    for (let i = 0; i < 200; i++) {
      if ((await usageRow(ids.subTrial)).usageNextCountAt!.getTime() <= Date.now()) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect((await usageRow(ids.subTrial)).usageNextCountAt!.getTime()).toBeLessThanOrEqual(Date.now());
    // Đã tới hạn rồi thì xin thêm lần nữa không đổi gì.
    expect(await requestUsageRecount(ids.trial)).toBe(false);
  });
});
