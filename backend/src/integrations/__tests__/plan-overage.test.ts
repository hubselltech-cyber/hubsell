// ============================================================
// PHÍ VƯỢT TRẦN ĐƠN "TÍNH THẲNG" (anh Trung chốt 11/11/2026), đếm theo CHU KỲ THÁNG CỦA GÓI
// (anh Trung chốt 29/11/2026) — services/plan-overage.ts
//   · Đơn giá vượt = giá 1 tháng ÷ trần: ra đúng bảng trong docs (330 / 199 / 133 / 69,9
//     / Scale 59,95 → sàn 65 / Enterprise 65); không nấc, không trần phí.
//   · Một câu SQL cho tạm tính lẫn chốt: chu kỳ tính từ ngày mua được TRỌN trần gói (ca
//     khách thật 29/11: mua 20/11 không còn bị chia 3.528), kỳ nhiều tháng đếm lại từ 0 mỗi
//     chu kỳ, đổi gói giữa chu kỳ, không vượt (dòng NONE), chạy lại không sinh trùng, đơn
//     về sau lúc chốt không tính thêm, dùng thử không có phí, hạn trả = hết chu kỳ + 1 ngày.
// ============================================================
import "./load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PackagePaymentMethod } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import {
  OVERAGE_FIRST_MONTH,
  OVERAGE_GRACE_HOURS,
  closeCycleOverage,
  cycleLabel,
  cycleOverageFor,
  overageDueAt,
  overageUnitPrice,
  upgradeBreakEvenOrder,
  vnDueLabel,
  vnMonthBounds,
  vnMonthKey,
} from "../../services/plan-overage";
import { recordPackagePayment } from "../../services/subscription-service";
import { perOrderPlanPrice } from "../../services/per-order-plan";
import {
  OverageChargeError,
  recordOveragePayment,
  waiveOverageCharge,
} from "../../services/plan-overage-payment";
import { getOwnerPlanState, invalidatePlanState } from "../../services/plan-enforcement";
import { hqItemNameFor } from "../invoice/hq-auto-invoice";

const plan = (priceMonthly: number, maxOrdersPerMonth: number | null) => ({
  priceMonthly,
  maxOrdersPerMonth,
  minOrdersPerMonth: null,
  pricePerOrder: null,
});
const ENTERPRISE = { priceMonthly: 1_300_000, maxOrdersPerMonth: null, minOrdersPerMonth: 20_000, pricePerOrder: 65 };

describe("đơn giá vượt = giá 1 tháng ÷ trần (bảng giá thật 11/2026)", () => {
  it("Starter 330 · Growth 199 · Pro 133 · Business 69,9", () => {
    expect(overageUnitPrice(plan(99_000, 300), 65)).toBe(330);
    expect(overageUnitPrice(plan(199_000, 1_000), 65)).toBe(199);
    expect(overageUnitPrice(plan(399_000, 3_000), 65)).toBe(133);
    expect(overageUnitPrice(plan(699_000, 10_000), 65)).toBe(69.9);
  });
  it("Scale 59,95 bị nâng lên sàn 65; bỏ sàn thì giữ 59,95", () => {
    expect(overageUnitPrice(plan(1_199_000, 20_000), 65)).toBe(65);
    expect(overageUnitPrice(plan(1_199_000, 20_000), null)).toBe(59.95);
  });
  it("Enterprise (gói tính theo đơn) = giá công bố 65; không có giá công bố thì giá tháng ÷ mức tối thiểu", () => {
    expect(overageUnitPrice(ENTERPRISE, 65)).toBe(65);
    expect(overageUnitPrice({ ...ENTERPRISE, pricePerOrder: null }, null)).toBe(65);
  });
  it("gói không trần đơn hoặc giá 0 → không có phí vượt", () => {
    expect(overageUnitPrice(plan(99_000, null), 65)).toBeNull();
    expect(overageUnitPrice(plan(0, 300), 65)).toBeNull();
  });
});

// 18/12/2026 anh Trung: Enterprise vượt 70 ₫ (mua vẫn 65 ₫/đơn) + "Scale theo lên 70" — sàn của
// gói thường = đơn giá vượt Enterprise. Bịt lỗ "mua mức thấp rồi để vượt" ở cả hai gói.
describe("18/12/2026 — Enterprise vượt 70, sàn gói thường theo lên 70", () => {
  const ENT70 = { ...ENTERPRISE, pricePerOrder: 70 };
  const floor = 70;
  it("Enterprise 70 · Scale 59,95 → 70 · Business 69,9 → 70 · Starter / Growth / Pro không đổi", () => {
    expect(overageUnitPrice(ENT70, floor)).toBe(70);
    expect(overageUnitPrice(plan(1_199_000, 20_000), floor)).toBe(70);
    expect(overageUnitPrice(plan(699_000, 10_000), floor)).toBe(70);
    expect(overageUnitPrice(plan(399_000, 3_000), floor)).toBe(133);
    expect(overageUnitPrice(plan(199_000, 1_000), floor)).toBe(199);
    expect(overageUnitPrice(plan(99_000, 300), floor)).toBe(330);
  });
  it("shop 40.000 đơn: mua đúng 40.000 rẻ hơn mua 20.000 rồi để vượt (Enterprise lẫn Scale)", () => {
    const ENT_PRICES = { ...ENT70, priceQuarterly: 3_690_000, priceSemiannual: 6_990_000, priceYearly: 12_990_000 };
    const buyExact = perOrderPlanPrice(ENT_PRICES, "MONTHLY", 40_000);
    expect(buyExact).toBe(2_600_000);
    const entLowPlusOver = perOrderPlanPrice(ENT_PRICES, "MONTHLY", 20_000) + 20_000 * overageUnitPrice(ENT70, floor)!;
    expect(entLowPlusOver).toBe(2_700_000);
    const scalePlusOver = 1_199_000 + 20_000 * overageUnitPrice(plan(1_199_000, 20_000), floor)!;
    expect(scalePlusOver).toBe(2_599_000);
    expect(entLowPlusOver).toBeGreaterThan(buyExact);
    // Scale + vượt chỉ rẻ hơn 1.000 ₫ (Scale 59,95 ₫/đơn ở mức 20.000) — trước đây sàn 65 rẻ hơn 101.000 ₫.
    expect(buyExact - scalePlusOver).toBeLessThanOrEqual(1_000);
  });
});

describe("mốc báo — tính thẳng thì KHÔNG có nấc / trần phí, chỉ có mốc để báo", () => {
  it("mốc BÁO 'nâng gói rẻ hơn': Starter đơn 603 · Growth 2.005 · Pro 5.255 · Business 17.153", () => {
    expect(upgradeBreakEvenOrder(300, 330, 99_000, 199_000)).toBe(603);
    expect(upgradeBreakEvenOrder(1_000, 199, 199_000, 399_000)).toBe(2_005);
    expect(upgradeBreakEvenOrder(3_000, 133, 399_000, 699_000)).toBe(5_255);
    expect(upgradeBreakEvenOrder(10_000, 69.9, 699_000, 1_199_000)).toBe(17_153);
    expect(upgradeBreakEvenOrder(20_000, 65, 1_199_000, null)).toBeNull();
  });
});

describe("lịch giờ Việt Nam + hạn trả", () => {
  it("tháng 12/2026 = [30/11 17:00Z, 31/12 17:00Z); 31/12 18:00Z đã là tháng 1", () => {
    const b = vnMonthBounds("2026-12");
    expect(b.start.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(b.end.toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(vnMonthKey(new Date("2026-12-31T18:00:00Z"))).toBe("2027-01");
  });
  it("hạn: hết chu kỳ + 1 ngày (anh chốt 29/11); phiếu ra trễ thì còn ít nhất 12 giờ", () => {
    expect(OVERAGE_GRACE_HOURS).toBe(24);
    const end = new Date("2026-12-20T03:00:00Z"); // 10:00 20/12 giờ VN
    expect(overageDueAt(end).toISOString()).toBe("2026-12-21T03:00:00.000Z");
    expect(overageDueAt(end, new Date("2026-12-20T03:40:00Z")).toISOString()).toBe("2026-12-21T03:00:00.000Z");
    expect(overageDueAt(end, new Date("2026-12-23T00:00:00Z")).toISOString()).toBe("2026-12-23T12:00:00.000Z");
  });
  it("câu chữ: tên chu kỳ + mốc hạn theo giờ VN", () => {
    expect(cycleLabel(new Date("2026-11-20T03:00:00Z"), new Date("2026-12-20T03:00:00Z"))).toBe("20/11–20/12");
    expect(cycleLabel(new Date("2026-11-30T18:00:00Z"), new Date("2026-12-31T18:00:00Z"))).toBe("01/12–01/01");
    expect(vnDueLabel(new Date("2026-12-21T03:00:00Z"))).toBe("10:00 21/12");
  });
});

// ---------------- DB dev ----------------

const STAMP = Date.now();
const owners: Record<string, { id: string; channelId: string }> = {};
let planA = ""; // trần 10 đơn, 3.300 ₫/tháng → 330 ₫/đơn vượt
let planB = ""; // trần 30 đơn, 6.000 ₫/tháng → 200 ₫/đơn vượt
let planPO = ""; // gói tính theo đơn: tối thiểu 10 đơn, 65 ₫/đơn

async function makeOwner(key: string) {
  const u = await prisma.user.create({
    data: { email: `test-overage-${key}-${STAMP}@hubsell.test`, passwordHash: "x", fullName: `TEST overage ${key}`, role: "ADMIN" },
  });
  const ch = await prisma.channel.create({
    data: { userId: u.id, channelName: "TIKTOK", shopName: `TEST overage ${key} ${STAMP}`, apiToken: `test_ovg_${key}_${STAMP}`, status: "ACTIVE" },
  });
  owners[key] = { id: u.id, channelId: ch.id };
}

async function makeOrders(key: string, n: number, createdAt: string, tag: string) {
  await prisma.order.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      channelId: owners[key].channelId,
      orderCode: `TEST-OVG-${STAMP}-${key}-${tag}-${i}`,
      customerName: "Khách test",
      itemCount: 1,
      createdAt: new Date(createdAt),
    })),
  });
}

const pay = (key: string, planId: string, cycle: "MONTHLY" | "QUARTERLY", occurredAt: string) =>
  recordPackagePayment({
    userId: owners[key].id,
    planId,
    cycle,
    method: PackagePaymentMethod.BANK_TRANSFER,
    occurredAt: new Date(occurredAt),
    actorName: "Test",
  });

const chargeOf = (key: string, cycleStart: string) =>
  prisma.planOverageCharge.findUniqueOrThrow({
    where: { ownerId_cycleStart: { ownerId: owners[key].id, cycleStart: new Date(cycleStart) } },
  });

/** 10:00 giờ VN — mọi mốc mua trong test đặt giờ này. */
const T = (day: string) => `${day}T03:00:00Z`;

beforeAll(async () => {
  for (const k of ["full", "mid", "up", "down", "ok", "trial", "edge"]) await makeOwner(k);
  const mk = (code: string, price: number, cap: number) =>
    prisma.servicePlan.create({
      data: { code: `${code}${STAMP}`, name: `Test ${code}`, priceMonthly: price, priceQuarterly: price * 3, maxOrdersPerMonth: cap, isActive: false },
    });
  planA = (await mk("TSTOVA", 3_300, 10)).id;
  planB = (await mk("TSTOVB", 6_000, 30)).id;
});

afterAll(async () => {
  const ids = Object.values(owners).map((o) => o.id);
  await prisma.notification.deleteMany({ where: { ownerId: { in: ids } } });
  await prisma.platformLedgerEntry.deleteMany({ where: { customerId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.servicePlan.deleteMany({ where: { id: { in: [planA, planB, planPO].filter(Boolean) } } });
  await prisma.$disconnect();
});

describe("một câu SQL cho tạm tính và chốt — đếm theo chu kỳ tháng của gói", () => {
  it("chứng từ mua gói chụp trần + đơn giá vượt", async () => {
    // Trả 10:00 20/11 giờ VN, kỳ 3 tháng → ba chu kỳ 20/11–20/12, 20/12–20/01, 20/01–20/02.
    const r = await pay("full", planA, "QUARTERLY", T("2026-11-20"));
    expect(r.payment.kind).toBe("PLAN");
    expect(r.payment.orderCap).toBe(10);
    expect(Number(r.payment.overageUnitPrice)).toBe(330);
  });

  it("chu kỳ đầu tính từ ngày mua được TRỌN trần 10 (không chia theo tháng dương lịch); đơn trước lúc mua không tính", async () => {
    await makeOrders("full", 5, T("2026-11-10"), "truoc"); // trước khi mua — không tính
    await makeOrders("full", 3, T("2026-11-25"), "nov");
    await makeOrders("full", 11, T("2026-12-10"), "dec");
    const est = await cycleOverageFor(owners.full.id, { at: new Date(T("2026-12-15")) });
    expect(est).toMatchObject({ orderCap: 10, ordersCounted: 14, overOrders: 4, unitPrice: 330, amount: 1_320 });
    expect(est!.cycleStart.toISOString()).toBe("2026-11-20T03:00:00.000Z");
    expect(est!.cycleEnd.toISOString()).toBe("2026-12-20T03:00:00.000Z");
    // Ca khách thật 29/11/2026: ngày 29/11 trần vẫn là 10 (luật cũ chia còn 4), mới đếm đơn tới lúc hỏi.
    const early = await cycleOverageFor(owners.full.id, {
      at: new Date(T("2026-11-29")),
      countUntil: new Date(T("2026-11-29")),
    });
    expect(early).toMatchObject({ orderCap: 10, ordersCounted: 3, overOrders: 0, amount: 0 });
  });

  it("đơn bán tại quầy (gian OFFLINE) không tính vào số đơn vượt", async () => {
    const offline = await prisma.channel.create({
      data: { userId: owners.full.id, channelName: "OFFLINE", shopName: `TEST overage quay ${STAMP}`, apiToken: `test_ovg_off_${STAMP}`, status: "ACTIVE" },
    });
    await prisma.order.createMany({
      data: Array.from({ length: 50 }, (_, i) => ({
        channelId: offline.id,
        orderCode: `TEST-OVG-${STAMP}-quay-${i}`,
        customerName: "Khách tại quầy",
        itemCount: 1,
        createdAt: new Date(T("2026-12-12")),
      })),
    });
    const est = await cycleOverageFor(owners.full.id, { at: new Date(T("2026-12-15")) });
    expect(est).toMatchObject({ ordersCounted: 14, overOrders: 4, amount: 1_320 });
  });

  it("kỳ nhiều tháng: sang chu kỳ 2 (20/12–20/01) đếm lại từ 0", async () => {
    await makeOrders("full", 2, T("2026-12-22"), "ck2");
    const est = await cycleOverageFor(owners.full.id, { at: new Date(T("2026-12-25")) });
    expect(est).toMatchObject({ orderCap: 10, ordersCounted: 2, overOrders: 0, amount: 0 });
    expect(est!.cycleStart.toISOString()).toBe("2026-12-20T03:00:00.000Z");
    expect(est!.cycleEnd.toISOString()).toBe("2027-01-20T03:00:00.000Z");
  });

  it("chốt: chu kỳ chưa kết thúc thì không chốt; hết chu kỳ sinh đúng một phiếu OPEN, hạn = hết chu kỳ + 1 ngày; chạy lại không sinh thêm; đơn về sau không tính", async () => {
    const before = await closeCycleOverage(new Date("2026-12-20T02:59:00Z"), owners.full.id);
    expect(before.created).toBe(0);

    const first = await closeCycleOverage(new Date("2026-12-20T03:30:00Z"), owners.full.id);
    expect(first.created).toBe(1);
    expect(first.open).toHaveLength(1);
    expect(first.open[0]).toMatchObject({ orderCap: 10, ordersCounted: 14, overOrders: 4, amount: 1_320 });
    expect(first.open[0].cycleStart.toISOString()).toBe("2026-11-20T03:00:00.000Z");
    expect(first.open[0].dueAt.toISOString()).toBe("2026-12-21T03:00:00.000Z");

    await makeOrders("full", 5, T("2026-12-18"), "late"); // đơn của chu kỳ 1 về trễ sau lúc chốt
    const again = await closeCycleOverage(new Date("2026-12-20T05:00:00Z"), owners.full.id);
    expect(again.created).toBe(0);
    const charge = await chargeOf("full", T("2026-11-20"));
    expect(charge).toMatchObject({ status: "OPEN", overOrders: 4, month: "2026-12" });
    expect(Number(charge.amount)).toBe(1_320);
    expect(charge.cycleEnd.toISOString()).toBe("2026-12-20T03:00:00.000Z");
  });

  it("mua 1 tháng ngày 20/11 (ca khách thật): một chu kỳ 20/11–20/12, trần trọn 10", async () => {
    await makeOrders("mid", 5, T("2026-11-10"), "truoc"); // lúc chưa mua — không tính
    await pay("mid", planA, "MONTHLY", T("2026-11-20"));
    await makeOrders("mid", 12, T("2026-11-28"), "sau");
    const est = await cycleOverageFor(owners.mid.id, { at: new Date(T("2026-11-29")) });
    expect(est).toMatchObject({ orderCap: 10, ordersCounted: 12, overOrders: 2, amount: 660 });
    expect(est!.cycleEnd.toISOString()).toBe("2026-12-20T03:00:00.000Z");
    // Hết kỳ mà không gia hạn: sau 20/12 không còn chu kỳ nào đang chạy.
    expect(await cycleOverageFor(owners.mid.id, { at: new Date(T("2026-12-22")) })).toBeNull();
  });

  it("nâng gói giữa chu kỳ: đoạn đã chạy tính theo trần gói mới (30), gói mới đếm lại từ 0", async () => {
    await pay("up", planA, "QUARTERLY", T("2026-11-20"));
    await makeOrders("up", 20, T("2026-12-05"), "a");
    await pay("up", planB, "MONTHLY", T("2026-12-15"));
    await makeOrders("up", 35, T("2026-12-20"), "b");
    // Chu kỳ cũ bị cắt tại 15/12: 20 đơn / trần 30 của gói mới → không vượt (gói cũ sẽ là 10 × 330).
    const closed = await closeCycleOverage(new Date("2026-12-15T04:00:00Z"), owners.up.id);
    expect(closed.created).toBe(1);
    expect(closed.open).toHaveLength(0);
    const cut = await chargeOf("up", T("2026-11-20"));
    expect(cut).toMatchObject({ status: "NONE", orderCap: 30, ordersCounted: 20, overOrders: 0, planName: "Test TSTOVB" });
    expect(cut.cycleEnd.toISOString()).toBe("2026-12-15T03:00:00.000Z");
    // Chu kỳ của gói mới 15/12–15/01: 35 đơn / trần 30 → vượt 5 × 200.
    const est = await cycleOverageFor(owners.up.id, { at: new Date(T("2026-12-25")) });
    expect(est).toMatchObject({ orderCap: 30, ordersCounted: 35, overOrders: 5, unitPrice: 200, amount: 1_000 });
    expect(est!.cycleStart.toISOString()).toBe("2026-12-15T03:00:00.000Z");
  });

  it("hạ gói giữa chu kỳ: đoạn đã chạy vẫn hưởng trần cũ (30); gói mới trần 10 đếm lại từ 0", async () => {
    await pay("down", planB, "MONTHLY", T("2026-11-20"));
    await makeOrders("down", 25, T("2026-11-25"), "a");
    await pay("down", planA, "MONTHLY", T("2026-12-01"));
    await makeOrders("down", 12, T("2026-12-05"), "b");
    const closed = await closeCycleOverage(new Date("2026-12-01T04:00:00Z"), owners.down.id);
    expect(closed.created).toBe(1);
    expect(closed.open).toHaveLength(0);
    expect(await chargeOf("down", T("2026-11-20"))).toMatchObject({ status: "NONE", orderCap: 30, ordersCounted: 25 });
    const est = await cycleOverageFor(owners.down.id, { at: new Date(T("2026-12-10")) });
    expect(est).toMatchObject({ orderCap: 10, ordersCounted: 12, overOrders: 2, unitPrice: 330, amount: 660 });
  });

  it("không vượt → dòng NONE (đã chốt, không có gì phải trả)", async () => {
    await pay("ok", planA, "QUARTERLY", T("2026-11-20"));
    await makeOrders("ok", 7, T("2026-12-10"), "dec");
    const r = await closeCycleOverage(new Date("2026-12-20T04:00:00Z"), owners.ok.id);
    expect(r.created).toBe(1);
    expect(r.open).toHaveLength(0);
    expect(await chargeOf("ok", T("2026-11-20"))).toMatchObject({ status: "NONE", ordersCounted: 7, overOrders: 0 });
  });

  it("mua ngày 31/01: các chu kỳ nối nhau không hở, chu kỳ cuối kết đúng ngày hết kỳ của chứng từ", async () => {
    const r = await pay("edge", planA, "QUARTERLY", T("2027-01-31"));
    const c1 = await cycleOverageFor(owners.edge.id, { at: new Date(T("2027-02-10")) });
    const c2 = await cycleOverageFor(owners.edge.id, { at: new Date(T("2027-03-15")) });
    const c3 = await cycleOverageFor(owners.edge.id, { at: new Date(T("2027-04-15")) });
    expect(c1!.cycleStart.toISOString()).toBe("2027-01-31T03:00:00.000Z");
    expect(c1!.cycleEnd.getTime()).toBe(c2!.cycleStart.getTime());
    expect(c2!.cycleEnd.getTime()).toBe(c3!.cycleStart.getTime());
    expect(c3!.cycleEnd.getTime()).toBe(r.payment.periodEnd.getTime());
  });

  it("trang Gói dịch vụ: thanh mức dùng là chu kỳ đang chạy với trọn trần; phiếu còn hạn không khóa; quá hạn chưa trả khóa OVERAGE_UNPAID", async () => {
    invalidatePlanState(owners.full.id);
    let st = await getOwnerPlanState(owners.full.id);
    if (st.overage.billable) {
      // Đồng hồ thật đang nằm trong một chu kỳ của kỳ 20/11/2026–20/02/2027.
      expect(st.orders.limit).toBe(10);
      expect(st.orders.planCap).toBe(10);
      expect(st.orders.cycleStart).not.toBeNull();
    }
    expect(st.overage.openCharges).toHaveLength(1);
    expect(st.overage.openCharges[0]).toMatchObject({ overOrders: 4, amount: 1_320 });
    expect(st.overage.openCharges[0].cycleStart.toISOString()).toBe("2026-11-20T03:00:00.000Z");

    const charge = await chargeOf("full", T("2026-11-20"));
    await prisma.planOverageCharge.update({ where: { id: charge.id }, data: { dueAt: new Date(Date.now() + 3_600_000) } });
    invalidatePlanState(owners.full.id);
    st = await getOwnerPlanState(owners.full.id);
    expect(st.overage.openCharges[0].overdue).toBe(false);
    expect(st.lockedReason).not.toBe("OVERAGE_UNPAID");

    await prisma.planOverageCharge.update({ where: { id: charge.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    invalidatePlanState(owners.full.id);
    st = await getOwnerPlanState(owners.full.id);
    expect(st.locked).toBe(true);
    expect(st.lockedReason).toBe("OVERAGE_UNPAID");
  });

  it("trả phiếu = mua thêm N đơn: chứng từ OVERAGE + sổ quỹ, KHÔNG gia hạn thuê bao, mở khóa ngay", async () => {
    const before = await prisma.subscription.findUniqueOrThrow({ where: { userId: owners.full.id } });
    const charge = await chargeOf("full", T("2026-11-20"));
    const r = await recordOveragePayment({
      chargeId: charge.id,
      method: PackagePaymentMethod.BANK_TRANSFER,
      actorName: "Test",
    });
    expect(r.payment).toMatchObject({ kind: "OVERAGE", overageChargeId: charge.id, committedOrders: 4 });
    expect(Number(r.payment.amount)).toBe(1_320);
    expect(r.payment.periodStart.toISOString()).toBe("2026-11-20T03:00:00.000Z");
    expect(r.payment.periodEnd.toISOString()).toBe("2026-12-20T03:00:00.000Z");

    const after = await prisma.subscription.findUniqueOrThrow({ where: { userId: owners.full.id } });
    expect(after.currentPeriodEnd?.getTime()).toBe(before.currentPeriodEnd?.getTime());
    expect(after.planId).toBe(before.planId);

    const ledger = await prisma.platformLedgerEntry.findUniqueOrThrow({ where: { packagePaymentId: r.payment.id } });
    expect(ledger.note).toContain("mua thêm 4 đơn hàng chu kỳ 20/11–20/12");
    expect(Number(ledger.amount)).toBe(1_320);
    // Tên dòng hóa đơn đúng câu anh chốt.
    expect(hqItemNameFor(r.payment)).toBe("Gói phần mềm Hubsell - mua thêm 4 đơn hàng");

    const paid = await prisma.planOverageCharge.findUniqueOrThrow({ where: { id: charge.id } });
    expect(paid).toMatchObject({ status: "PAID", packagePaymentId: r.payment.id });
    const st = await getOwnerPlanState(owners.full.id); // recordOveragePayment đã xóa cache
    expect(st.lockedReason).not.toBe("OVERAGE_UNPAID");
    expect(st.overage.openCharges).toHaveLength(0);

    // Trả đôi (webhook bắn lặp / HQ ghi tay sau khi cổng đã ghi) → từ chối, không thu hai lần.
    await expect(
      recordOveragePayment({ chargeId: charge.id, method: PackagePaymentMethod.BANK_TRANSFER, actorName: "Test" })
    ).rejects.toThrow(OverageChargeError);
    expect(await prisma.packagePayment.count({ where: { overageChargeId: charge.id } })).toBe(1);
  });

  it("kỳ hạn gói không bị khoản OVERAGE làm lệch: chu kỳ vẫn theo kỳ PLAN", async () => {
    const est = await cycleOverageFor(owners.full.id, { at: new Date(T("2026-12-25")) });
    expect(est).toMatchObject({ orderCap: 10, unitPrice: 330 });
    expect(est!.cycleStart.toISOString()).toBe("2026-12-20T03:00:00.000Z");
  });

  it("HQ miễn: bắt buộc lý do; miễn xong không trả được nữa và hết khóa", async () => {
    const r = await closeCycleOverage(new Date("2026-12-20T04:00:00Z"), owners.mid.id);
    expect(r.open[0]).toMatchObject({ overOrders: 2, amount: 660 });
    const id = r.open[0].id;
    await prisma.planOverageCharge.update({ where: { id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    invalidatePlanState(owners.mid.id);
    expect((await getOwnerPlanState(owners.mid.id)).lockedReason).toBe("OVERAGE_UNPAID");

    await expect(waiveOverageCharge({ chargeId: id, note: "  ", actorName: "Test" })).rejects.toThrow(/lý do/);
    const waived = await waiveOverageCharge({ chargeId: id, note: "Khách mới, tặng tháng đầu", actorName: "Test" });
    expect(waived).toMatchObject({ status: "WAIVED", waivedByName: "Test", waivedNote: "Khách mới, tặng tháng đầu" });
    expect((await getOwnerPlanState(owners.mid.id)).lockedReason).not.toBe("OVERAGE_UNPAID");
    await expect(
      recordOveragePayment({ chargeId: id, method: PackagePaymentMethod.BANK_TRANSFER, actorName: "Test" })
    ).rejects.toThrow(OverageChargeError);
  });

  it("vừa hết hạn gói quá ân hạn vừa nợ phí vượt: lý do khóa là EXPIRED (gia hạn trước)", async () => {
    const r = await closeCycleOverage(new Date("2027-01-15T04:00:00Z"), owners.up.id);
    expect(r.open[0]).toMatchObject({ overOrders: 5, amount: 1_000 });
    expect(r.open[0].dueAt.toISOString()).toBe("2027-01-16T03:00:00.000Z");
    await prisma.planOverageCharge.update({ where: { id: r.open[0].id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    await prisma.subscription.update({
      where: { userId: owners.up.id },
      data: { currentPeriodEnd: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) },
    });
    invalidatePlanState(owners.up.id);
    const st = await getOwnerPlanState(owners.up.id);
    expect(st.locked).toBe(true);
    expect(st.lockedReason).toBe("EXPIRED");
    expect(st.overage.openCharges[0].overdue).toBe(true);
  });

  it("dùng thử (chưa trả tiền) không có phí vượt dù đơn nhiều", async () => {
    await prisma.subscription.create({
      data: { userId: owners.trial.id, planId: planA, isTrial: true, currentPeriodEnd: new Date("2027-01-15T00:00:00Z") },
    });
    await makeOrders("trial", 40, T("2026-12-10"), "dec");
    expect(await cycleOverageFor(owners.trial.id, { at: new Date(T("2026-12-20")) })).toBeNull();
    const r = await closeCycleOverage(new Date("2027-01-01T23:00:00Z"), owners.trial.id);
    expect(r.created).toBe(0);
  });
});

describe("rào khi lên prod: không tính cho người chưa từng được báo luật này", () => {
  it("gói tính theo đơn: khoản HQ ghi tay kiểu cũ (không có số đơn đã chọn) không bị tính; có số thì tính", async () => {
    planPO = (
      await prisma.servicePlan.create({
        data: { code: `TSTOVPO${STAMP}`, name: "Test PO", priceMonthly: 650, pricePerOrder: 65, minOrdersPerMonth: 10, isActive: false },
      })
    ).id;
    await makeOwner("legacy");
    const sub = await prisma.subscription.create({
      data: { userId: owners.legacy.id, planId: planPO, currentPeriodEnd: new Date("2027-02-01T00:00:00Z") },
    });
    const legacyPay = await prisma.packagePayment.create({
      data: {
        subscriptionId: sub.id,
        userId: owners.legacy.id,
        planCode: `TSTOVPO${STAMP}`,
        planName: "Test PO",
        cycle: "QUARTERLY",
        amount: 1_950,
        method: PackagePaymentMethod.BANK_TRANSFER,
        periodStart: new Date("2026-11-01T00:00:00Z"),
        periodEnd: new Date("2027-02-01T00:00:00Z"),
        confirmedByName: "Test",
      },
    });
    await makeOrders("legacy", 30, T("2026-12-10"), "dec");
    const at = new Date(T("2026-12-20"));
    expect(await cycleOverageFor(owners.legacy.id, { at })).toBeNull();

    await prisma.packagePayment.update({ where: { id: legacyPay.id }, data: { committedOrders: 10 } });
    const est = await cycleOverageFor(owners.legacy.id, { at });
    expect(est).toMatchObject({ orderCap: 10, ordersCounted: 30, overOrders: 20, unitPrice: 65, amount: 1_300 });
    expect(est!.cycleStart.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(est!.cycleEnd.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("chu kỳ BẮT ĐẦU trước 01/11/2026 không bao giờ có phiếu, kể cả khi kết thúc trong tháng 11", async () => {
    expect(OVERAGE_FIRST_MONTH).toBe("2026-11");
    await prisma.packagePayment.updateMany({
      where: { userId: owners.legacy.id },
      data: { periodStart: new Date("2026-09-25T00:00:00Z") },
    });
    await makeOrders("legacy", 40, T("2026-10-10"), "oct");
    await makeOrders("legacy", 40, T("2026-11-05"), "nov");
    // Chu kỳ 25/09–25/10 và 25/10–25/11 đều bắt đầu trước mốc → không tạm tính, không chốt.
    expect(await cycleOverageFor(owners.legacy.id, { at: new Date(T("2026-10-15")) })).toBeNull();
    expect(await cycleOverageFor(owners.legacy.id, { at: new Date(T("2026-11-10")) })).toBeNull();
    const r = await closeCycleOverage(new Date("2026-11-25T01:00:00Z"), owners.legacy.id);
    expect(r.created).toBe(0);
    // Chu kỳ kế (bắt đầu 25/11) thì tính.
    expect(await cycleOverageFor(owners.legacy.id, { at: new Date(T("2026-11-27")) })).not.toBeNull();
  });
});
