// ============================================================
// HUBSELL PACKING LÁT 2 — đổi sản phẩm của một tài khoản, chạy app Express thật trên Postgres thật (27/12/2026).
// Rào kiểm (kho hubsell-packing, docs/LAT-2-THIET-KE.md):
//   · tài khoản Packing mở Hubsell: vào gói mặc định với kỳ dùng thử như khách mới, một lần; bấm hai lần / hai lượt cùng lúc
//     không hỏng; giao diện đổi ngay (features.packingOnly);
//   · tài khoản Hubsell chưa nối gian tự chuyển sang chỉ quay video; mở Hubsell lại thì VỀ ĐÚNG gói + hạn cũ, không có kỳ
//     dùng thử thứ hai;
//   · các điều kiện chặn chuyển (đã có gian, đã trả tiền, quá số nhân viên, tài khoản quản trị);
//   · chỉ chính chủ shop bấm được; chuyển sang Packing phải kèm đồng ý về video.
// Tự tạo dữ liệu rồi xóa. Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@prisma/client";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { setRuntimeOverrides } from "../../lib/runtime-switches";
import { signToken } from "../../middleware/auth";
import { PACKING_PLAN_CODE } from "../../config/packing";
import { PACK_VIDEO_CONSENT_SOURCE } from "../../services/pack-video/consent";
import { attachPackingSignup, forgetPackingSignupCount } from "../../services/packing/account";
import {
  ConversionError,
  REMATCH_WINDOW_DAYS,
  conversionState,
  hubsellOpenedAtOf,
  openHubsell,
  switchBlockOf,
  switchToPacking,
} from "../../services/packing/convert";
import { assertChannelSlot, getOwnerPlanState, invalidatePlanState } from "../../services/plan-enforcement";
import { ensureDefaultSubscription, recordPackagePaymentTx } from "../../services/subscription-service";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "packing_conversions" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `cv-${Date.now()}`;
const META = { ip: "203.0.113.5", userAgent: "vitest" };
const DAY = 86_400_000;

describe.skipIf(!dbReady)("Hubsell Packing lát 2 — đổi sản phẩm của một tài khoản", () => {
  let server: Server;
  let baseUrl = "";
  const ids: string[] = [];
  let defaultPlan: { id: string; code: string; trialDays: number } | null = null;

  const mk = async (suffix: string, extra: Record<string, unknown> = {}) => {
    const u = await prisma.user.create({
      // Chủ shop thật có vai ADMIN (đăng ký đặt vậy); nhân viên truyền vai riêng qua `extra`.
      data: { email: `${TAG}-${suffix}@test.local`, passwordHash: "x", fullName: `${TAG} ${suffix}`, role: Role.ADMIN, ...extra },
      select: { id: true },
    });
    ids.push(u.id);
    return u.id;
  };
  const mkPacking = async (suffix: string) => {
    const id = await mk(suffix);
    expect(await attachPackingSignup(id, META)).toBe(true);
    return id;
  };
  const mkHubsell = async (suffix: string) => {
    const id = await mk(suffix);
    await ensureDefaultSubscription(id);
    return id;
  };
  const subOf = (id: string) =>
    prisma.subscription.findUnique({ where: { userId: id }, select: { isTrial: true, currentPeriodEnd: true, plan: { select: { code: true, id: true } } } });
  async function call(userId: string | null, method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(userId ? { authorization: `Bearer ${signToken(userId)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
  }

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    defaultPlan = await prisma.servicePlan.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true, code: true, trialDays: true } });
  });

  afterAll(async () => {
    setRuntimeOverrides([]);
    forgetPackingSignupCount();
    await prisma.packingConversion.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("có gói mặc định để mở Hubsell (điều kiện của cả bộ test)", () => {
    expect(defaultPlan).not.toBeNull();
    expect(defaultPlan!.code).not.toBe(PACKING_PLAN_CODE);
  });

  it("Packing mở Hubsell: gói mặc định + dùng thử như khách mới; mốc mở và cửa sổ gắn video được ghi", async () => {
    const id = await mkPacking("mo");
    const before = await conversionState(id);
    expect(before).toMatchObject({ account: "packing", canOpenHubsell: true, openMode: "trial", canSwitchToPacking: false });
    expect(before.trialDays).toBe(defaultPlan!.trialDays > 0 ? defaultPlan!.trialDays : null);
    await expect(assertChannelSlot(id)).rejects.toThrow(/Hubsell Packing/);

    const t0 = Date.now();
    const r = await openHubsell(id);
    expect(r).toMatchObject({ changed: true, mode: "trial" });
    const sub = await subOf(id);
    expect(sub!.plan.id).toBe(defaultPlan!.id);
    expect(sub!.isTrial).toBe(defaultPlan!.trialDays > 0);
    if (defaultPlan!.trialDays > 0) {
      const end = sub!.currentPeriodEnd!.getTime();
      expect(Math.abs(end - (t0 + defaultPlan!.trialDays * DAY))).toBeLessThan(60_000);
    }
    const conv = await prisma.packingConversion.findUnique({ where: { ownerId: id } });
    expect(Math.abs(conv!.hubsellOpenedAt!.getTime() - t0)).toBeLessThan(60_000);
    expect(Math.abs(conv!.rematchUntil!.getTime() - (t0 + REMATCH_WINDOW_DAYS * DAY))).toBeLessThan(60_000);
    expect((await hubsellOpenedAtOf([id, "khong-co"])).has(id)).toBe(true);

    // Quyền đổi NGAY trong tiến trình này: không còn là tài khoản Packing, nối gian không còn bị câu chặn của Packing.
    const st = await getOwnerPlanState(id);
    expect(st.plan?.code).toBe(defaultPlan!.code);
    await expect(assertChannelSlot(id)).resolves.toBeUndefined();
    const after = await conversionState(id);
    expect(after).toMatchObject({ account: "hubsell", canOpenHubsell: false, openMode: null });
    expect(after.rematch).toMatchObject({ matched: 0, left: null, lastRunAt: null });
  });

  it("bấm Mở Hubsell lần hai, hoặc hai lượt cùng lúc: chỉ MỘT lượt đổi, không cộng dồn kỳ dùng thử", async () => {
    const id = await mkPacking("hai-lan");
    const [a, b] = await Promise.all([openHubsell(id), openHubsell(id)]);
    expect([a.changed, b.changed].sort()).toEqual([false, true]);
    const end1 = (await subOf(id))!.currentPeriodEnd?.getTime() ?? null;
    expect((await openHubsell(id)).changed).toBe(false);
    expect((await subOf(id))!.currentPeriodEnd?.getTime() ?? null).toBe(end1);
  });

  it("Hubsell chưa nối gian tự chuyển sang chỉ quay video → mở Hubsell lại thì VỀ ĐÚNG gói + hạn cũ, không dùng thử lần hai", async () => {
    const id = await mkHubsell("nham-cua");
    const before = (await subOf(id))!;
    expect(before.plan.code).not.toBe(PACKING_PLAN_CODE);
    expect(await conversionState(id)).toMatchObject({ account: "hubsell", canSwitchToPacking: true, switchBlockedBy: null });

    expect(await switchToPacking(id, META)).toBe(true);
    const packing = (await subOf(id))!;
    expect(packing.plan.code).toBe(PACKING_PLAN_CODE);
    expect(packing.currentPeriodEnd).toBeNull();
    expect(packing.isTrial).toBe(false);
    // Đồng ý về video được ghi (khách đã đọc câu đồng ý trong hộp xác nhận), đúng một dòng dù gọi lại.
    expect(await switchToPacking(id, META)).toBe(false);
    expect(await prisma.termsAcceptance.count({ where: { userId: id, source: PACK_VIDEO_CONSENT_SOURCE } })).toBe(1);
    expect(await conversionState(id)).toMatchObject({ account: "packing", canOpenHubsell: true, openMode: "restore", trialDays: null });

    // Giả lập vài ngày trôi qua rồi mở lại: hạn KHÔNG được tính lại từ hôm nay.
    const r = await openHubsell(id, new Date(Date.now() + 3 * DAY));
    expect(r).toMatchObject({ changed: true, mode: "restore" });
    const back = (await subOf(id))!;
    expect(back.plan.id).toBe(before.plan.id);
    expect(back.isTrial).toBe(before.isTrial);
    expect(back.currentPeriodEnd?.getTime() ?? null).toBe(before.currentPeriodEnd?.getTime() ?? null);
    // Gói cũ đã dùng xong: xóa khỏi dòng đổi sản phẩm.
    expect((await prisma.packingConversion.findUnique({ where: { ownerId: id } }))!.prevPlanId).toBeNull();
  });

  it("điều kiện chặn tự chuyển: đã có gian · đã trả tiền · quá số nhân viên · tài khoản quản trị / nhân viên", async () => {
    const fake = (o: { owner?: boolean; admin?: boolean; channels?: number; paid?: number; staff?: number; maxStaff?: number | null }) =>
      ({
        user: {
          findUnique: async () => ({ ownerId: o.owner === false ? "chu-khac" : null, isPlatformAdmin: o.admin ?? false }),
          count: async () => o.staff ?? 0,
        },
        channel: { count: async () => o.channels ?? 0 },
        packagePayment: { count: async () => o.paid ?? 0 },
        servicePlan: { findUnique: async () => ({ maxStaff: o.maxStaff === undefined ? 10 : o.maxStaff }) },
      }) as unknown as Parameters<typeof switchBlockOf>[0];
    expect(await switchBlockOf(fake({}), "x")).toBeNull();
    expect(await switchBlockOf(fake({ channels: 1 }), "x")).toBe("channels");
    expect(await switchBlockOf(fake({ paid: 1 }), "x")).toBe("paid");
    expect(await switchBlockOf(fake({ staff: 11 }), "x")).toBe("staff");
    expect(await switchBlockOf(fake({ staff: 10 }), "x")).toBeNull();
    expect(await switchBlockOf(fake({ staff: 99, maxStaff: null }), "x")).toBeNull();
    expect(await switchBlockOf(fake({ admin: true }), "x")).toBe("admin");
    expect(await switchBlockOf(fake({ owner: false }), "x")).toBe("admin");
    // Thứ tự: có gian được báo trước (lý do khách hiểu nhất).
    expect(await switchBlockOf(fake({ channels: 2, paid: 1, staff: 50 }), "x")).toBe("channels");
  });

  it("mua giờ quay / phí vượt KHÔNG tính là đã trả tiền gói: Packing đã mua giờ, mở Hubsell rồi vẫn tự quay về được", async () => {
    const id = await mkPacking("mua-gio");
    const subId = (await prisma.subscription.findUniqueOrThrow({ where: { userId: id }, select: { id: true } })).id;
    const pay = (kind: "PACK_HOURS" | "OVERAGE" | "PLAN") =>
      prisma.packagePayment.create({
        data: { subscriptionId: subId, userId: id, planCode: "X", planName: "X", cycle: "MONTHLY", amount: 20000, method: "GATEWAY", confirmedByName: "vitest", kind, periodStart: new Date(), periodEnd: new Date() },
      });
    await pay("PACK_HOURS");
    await openHubsell(id);
    await pay("OVERAGE");
    expect(await switchBlockOf(prisma, id)).toBeNull();
    expect((await conversionState(id)).canSwitchToPacking).toBe(true);
    expect(await switchToPacking(id, META)).toBe(true);
    // Còn khoản trả tiền GÓI thì chặn như thiết kế.
    await openHubsell(id);
    await pay("PLAN");
    expect(await switchBlockOf(prisma, id)).toBe("paid");
    await expect(switchToPacking(id, META)).rejects.toMatchObject({ code: "HAS_PAID" });
  });

  it("rời gói chỉ quay video bằng đường KHÁC (thanh toán gói về) cũng ghi mốc: lời hứa ngày quay + 40 và cửa sổ gắn video", async () => {
    const id = await mkPacking("tra-tien");
    expect((await hubsellOpenedAtOf([id])).has(id)).toBe(false);
    const t0 = Date.now();
    // Ngày thu tiền ghi LÙI 3 ngày: mốc vẫn phải là lúc ghi nhận, không phải ngày thu.
    await prisma.$transaction((tx) =>
      recordPackagePaymentTx(tx, { userId: id, planId: defaultPlan!.id, cycle: "MONTHLY", amount: 1000, method: "BANK_TRANSFER", occurredAt: new Date(t0 - 3 * DAY) })
    );
    invalidatePlanState(id);
    expect((await subOf(id))!.plan.id).toBe(defaultPlan!.id);
    const conv = await prisma.packingConversion.findUnique({ where: { ownerId: id } });
    expect(Math.abs(conv!.hubsellOpenedAt!.getTime() - t0)).toBeLessThan(60_000);
    expect(Math.abs(conv!.rematchUntil!.getTime() - (t0 + REMATCH_WINDOW_DAYS * DAY))).toBeLessThan(60_000);

    // Tài khoản Hubsell gia hạn / đổi gói bình thường thì KHÔNG sinh dòng nào.
    const hub = await mkHubsell("gia-han");
    await prisma.$transaction((tx) => recordPackagePaymentTx(tx, { userId: hub, planId: defaultPlan!.id, cycle: "MONTHLY", amount: 1000, method: "BANK_TRANSFER" }));
    expect(await prisma.packingConversion.findUnique({ where: { ownerId: hub } })).toBeNull();
  });

  it("trên DB thật: tài khoản quản trị nền tảng và tài khoản quá số nhân viên bị từ chối, gói KHÔNG đổi", async () => {
    const admin = await mkHubsell("quan-tri");
    await prisma.user.update({ where: { id: admin }, data: { isPlatformAdmin: true } });
    await expect(switchToPacking(admin, META)).rejects.toMatchObject({ code: "PLATFORM_ADMIN" });

    const many = await mkHubsell("nhieu-nv");
    const packingPlan = await prisma.servicePlan.findUnique({ where: { code: PACKING_PLAN_CODE }, select: { maxStaff: true } });
    const n = (packingPlan?.maxStaff ?? 10) + 1;
    for (let i = 0; i < n; i++) await mk(`nv-${i}`, { ownerId: many, role: Role.SALES });
    const before = (await subOf(many))!.plan.code;
    await expect(switchToPacking(many, META)).rejects.toBeInstanceOf(ConversionError);
    await expect(switchToPacking(many, META)).rejects.toMatchObject({ code: "TOO_MANY_STAFF" });
    expect((await subOf(many))!.plan.code).toBe(before);
    expect(await conversionState(many)).toMatchObject({ canSwitchToPacking: false, switchBlockedBy: "staff" });
  });

  it("Packing đang đóng nhận tài khoản mới (trần = 0) thì lối tự chuyển cũng đóng; Mở Hubsell không bị ảnh hưởng", async () => {
    const hub = await mkHubsell("luc-dong");
    const pack = await mkPacking("luc-dong-p");
    setRuntimeOverrides([{ key: "PACKING_SIGNUP_PER_DAY", value: "0" }]);
    forgetPackingSignupCount();
    try {
      await expect(switchToPacking(hub, META)).rejects.toMatchObject({ code: "PACKING_CLOSED" });
      expect((await openHubsell(pack)).changed).toBe(true);
    } finally {
      setRuntimeOverrides([]);
      forgetPackingSignupCount();
    }
  });

  it("gói Hubsell hết hạn quá ân hạn: tài khoản là 'hubsell-expired' — không có nút Mở Hubsell, không có nút chuyển", async () => {
    const id = await mkHubsell("het-han");
    await prisma.subscription.update({ where: { userId: id }, data: { isTrial: false, currentPeriodEnd: new Date(Date.now() - 30 * DAY) } });
    invalidatePlanState(id);
    expect(await conversionState(id)).toMatchObject({
      account: "hubsell-expired",
      canOpenHubsell: false,
      canSwitchToPacking: false,
      switchBlockedBy: "not-hubsell",
    });
    // Máy khách: VẪN là tài khoản Hubsell (không giao diện gọn — màn khóa tính năng nâng cao sẵn có lo phần còn lại), và
    // quay video vẫn dùng được.
    const me = await call(id, "GET", "/api/auth/me");
    expect(me.body!.user.features).toMatchObject({ packingOnly: false, products: { hubsell: "expired", packing: "active" } });
    expect(["open", "consent"]).toContain(me.body!.user.features.packVideo);
  });

  it("tầng HTTP: chưa đăng nhập 401 · nhân viên không bấm được · thiếu đồng ý video 400", async () => {
    const owner = await mkPacking("http");
    const staff = await mk("http-nv", { ownerId: owner, role: Role.SALES, permissions: ["orders"] });
    const staffAdmin = await mk("http-nv-ql", { ownerId: owner, role: Role.ADMIN });
    expect((await call(null, "GET", "/api/subscription/conversion")).status).toBe(401);
    expect((await call(null, "POST", "/api/subscription/open-hubsell")).status).toBe(401);
    // Nhân viên đọc được trạng thái (màn video của họ hiện cùng dòng tiến độ) nhưng không đổi được gói.
    expect((await call(staff, "GET", "/api/subscription/conversion")).body).toMatchObject({ account: "packing" });
    expect((await call(staff, "POST", "/api/subscription/open-hubsell", {})).status).toBe(403);
    expect((await call(staffAdmin, "POST", "/api/subscription/open-hubsell", {})).status).toBe(403);
    expect((await subOf(owner))!.plan.code).toBe(PACKING_PLAN_CODE);

    const hub = await mkHubsell("http-hub");
    expect((await call(hub, "POST", "/api/subscription/to-packing", {})).status).toBe(400);
    expect((await call(hub, "POST", "/api/subscription/to-packing", { acceptVideoTerms: "yes" })).status).toBe(400);
    expect((await subOf(hub))!.plan.code).not.toBe(PACKING_PLAN_CODE);
  });

  it("tầng HTTP: Mở Hubsell xong thì /api/auth/me đổi giao diện ngay; chuyển sang Packing xong thì ngược lại", async () => {
    const owner = await mkPacking("http-mo");
    expect((await call(owner, "GET", "/api/auth/me")).body!.user.features).toMatchObject({ packingOnly: true, products: { hubsell: "none" } });
    const open = await call(owner, "POST", "/api/subscription/open-hubsell", {});
    expect(open.status).toBe(200);
    expect(open.body).toMatchObject({ ok: true, changed: true, mode: "trial", state: { account: "hubsell" } });
    // Kèm cờ "đang gắn video cũ vào đơn" để máy khách biết hiện dòng tiến độ (tài khoản khác không có cờ này).
    expect((await call(owner, "GET", "/api/auth/me")).body!.user.features).toMatchObject({
      packingOnly: false,
      products: { hubsell: "active", packing: "active" },
      videoRematch: true,
    });
    // Bấm lại: 200, không đổi gì.
    expect((await call(owner, "POST", "/api/subscription/open-hubsell", {})).body).toMatchObject({ ok: true, changed: false });

    const hub = await mkHubsell("http-chuyen");
    const sw = await call(hub, "POST", "/api/subscription/to-packing", { acceptVideoTerms: true });
    expect(sw.status).toBe(200);
    expect(sw.body).toMatchObject({ ok: true, changed: true, state: { account: "packing", openMode: "restore" } });
    expect((await call(hub, "GET", "/api/auth/me")).body!.user.features).toMatchObject({ packingOnly: true, products: { hubsell: "none", packing: "active" } });
    expect((await call(hub, "GET", "/api/auth/me")).body!.user.features.videoRematch).toBeUndefined();
  });
});
