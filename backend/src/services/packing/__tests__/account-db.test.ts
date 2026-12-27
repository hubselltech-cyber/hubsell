// ============================================================
// HUBSELL PACKING — tài khoản chỉ quay video đóng hàng, chạy trên Postgres thật (lát 1B, 26/12/2026).
// Rào kiểm: gói PACKING tạo một lần, đúng trần · gán gói + ghi đồng ý video cho tài khoản MỚI · KHÔNG đổi gói của tài khoản
// đang có thuê bao · gói không kỳ hạn nên không bao giờ khóa quay · nối gian sàn và mở gian quầy đều bị máy chủ từ chối ·
// cờ packingOnly cho web / app · các việc tự động của Hubsell (thư giới thiệu tính năng) bỏ qua tài khoản Packing ·
// tham số product đi trọn vòng qua state của Google.
// Tự tạo dữ liệu rồi xóa (riêng dòng gói PACKING để lại — nó là dữ liệu nền, upsert theo mã). Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../../lib/prisma";
import { announceCandidates } from "../../feature-announce";
import { signGoogleState, verifyGoogleState } from "../../google-oauth";
import { ownerPackVideoConsented, PACK_VIDEO_CONSENT_SOURCE } from "../../pack-video/consent";
import { userFeatures } from "../../pack-video/subject";
import { assertChannelSlot, assertStaffSlot, getOwnerPlanState, PlanLimitError } from "../../plan-enforcement";
import { ensurePosChannel } from "../../pos-channel";
import { isPackingProduct, PACKING_PLAN_CODE, PACKING_PLAN_DEFAULTS } from "../../../config/packing";
import {
  PACKING_SIGNUPS_PER_IP_HOUR,
  PackingSignupClosedError,
  assertPackingSignupOpen,
  attachPackingSignup,
  ensurePackingPlan,
  forgetPackingSignupCount,
  forgetPackingSignupIps,
  NOT_PACKING_OWNER,
  notePackingSignup,
  packingSignupCap,
  packingSignupsPerIpHour,
  packingSignupsToday,
  takePackingSignupSlot,
} from "../account";

const PACKING_MAX_STAFF = PACKING_PLAN_DEFAULTS.maxStaff;

const dbReady: boolean = await (async () => {
  try {
    await prisma.servicePlan.findFirst({ select: { id: true } });
    return true;
  } catch {
    return false;
  }
})();

const TAG = `pkg-${Date.now()}`;
const META = { ip: "203.0.113.9", userAgent: "vitest" };

describe("Hubsell Packing — tham số product", () => {
  it("chỉ đúng chữ 'packing' (không phân biệt hoa thường, bỏ khoảng trắng) mới là đăng ký Packing", () => {
    expect(isPackingProduct("packing")).toBe(true);
    expect(isPackingProduct(" Packing ")).toBe(true);
    for (const v of [undefined, null, "", "hubsell", "pack", 1, true, ["packing"]]) expect(isPackingProduct(v)).toBe(false);
  });

  it("state của Google mang được dấu Packing đi trọn vòng; mặc định là không", () => {
    expect(verifyGoogleState(signGoogleState("register", true))).toEqual({ entry: "register", packing: true });
    expect(verifyGoogleState(signGoogleState("register"))).toEqual({ entry: "register", packing: false });
    expect(verifyGoogleState(signGoogleState("login"))).toEqual({ entry: "login", packing: false });
    expect(verifyGoogleState("khong-phai-state")).toBeNull();
  });
});

describe.skipIf(!dbReady)("Hubsell Packing — tài khoản trên sổ thật", () => {
  let packing = ""; // chủ shop đăng ký Packing
  let hubsell = ""; // chủ shop Hubsell thường (đã có thuê bao gói khác)
  let legacy = ""; // chủ shop cũ chưa có thuê bao
  let otherPlan = "";

  const mkUser = async (key: string) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${key}@test.local`, passwordHash: "x", fullName: `${TAG}-${key}`, role: "ADMIN" },
        select: { id: true },
      })
    ).id;

  beforeAll(async () => {
    packing = await mkUser("packing");
    hubsell = await mkUser("hubsell");
    legacy = await mkUser("legacy");
    otherPlan = (
      await prisma.servicePlan.create({
        data: { code: `${TAG}-STARTER`.toUpperCase(), name: `${TAG} Starter`, maxChannels: 3 },
        select: { id: true },
      })
    ).id;
    await prisma.subscription.create({
      data: { userId: hubsell, planId: otherPlan, isTrial: true, currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000) },
    });
  });

  afterAll(async () => {
    const ids = [packing, hubsell, legacy].filter(Boolean);
    if (ids.length === 0) return;
    await prisma.channel.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } }); // thuê bao + lượt đồng ý xóa theo
    if (otherPlan) await prisma.servicePlan.deleteMany({ where: { id: otherPlan } });
  });

  it("gói PACKING: tạo một lần, 0 gian, không bán trên bảng giá, không là gói mặc định", async () => {
    const id = await ensurePackingPlan();
    expect(await ensurePackingPlan()).toBe(id);
    const plan = await prisma.servicePlan.findUniqueOrThrow({ where: { code: PACKING_PLAN_CODE } });
    expect(plan).toMatchObject({ id, maxChannels: 0, maxStaff: PACKING_MAX_STAFF, maxOrdersPerMonth: null, isDefault: false, trialDays: 0 });
    expect(plan.isActive).toBe(false); // không vào danh sách nâng gói / App Store
    expect(Number(plan.priceMonthly)).toBe(0);
  });

  it("tài khoản MỚI: gán gói PACKING không kỳ hạn + ghi đồng ý về video", async () => {
    expect(await attachPackingSignup(packing, META)).toBe(true);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: packing }, include: { plan: { select: { code: true } } } });
    expect(sub).toMatchObject({ isTrial: false, currentPeriodEnd: null, status: "ACTIVE" });
    expect(sub.plan.code).toBe(PACKING_PLAN_CODE);
    const consent = await prisma.termsAcceptance.findMany({ where: { userId: packing, source: PACK_VIDEO_CONSENT_SOURCE } });
    expect(consent).toHaveLength(1);
    expect(consent[0]).toMatchObject({ ip: META.ip, userAgent: META.userAgent });
    expect(await ownerPackVideoConsented(packing, `${TAG}-packing@test.local`)).toBe(true);
  });

  it("gọi lại / tài khoản ĐÃ có thuê bao: không đổi gói, không ghi thêm gì", async () => {
    expect(await attachPackingSignup(packing, META)).toBe(false);
    expect(await prisma.termsAcceptance.count({ where: { userId: packing, source: PACK_VIDEO_CONSENT_SOURCE } })).toBe(1);

    // Khách Hubsell đang dùng thử bấm nhầm lối Packing: vẫn là khách Hubsell.
    expect(await attachPackingSignup(hubsell, META)).toBe(false);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: hubsell } });
    expect(sub).toMatchObject({ planId: otherPlan, isTrial: true });
    expect(await prisma.termsAcceptance.count({ where: { userId: hubsell, source: PACK_VIDEO_CONSENT_SOURCE } })).toBe(0);
  });

  it("gói không kỳ hạn: không bao giờ 'hết hạn rồi khóa quay'", async () => {
    const st = await getOwnerPlanState(packing);
    expect(st.plan).toMatchObject({ code: PACKING_PLAN_CODE, maxChannels: 0, maxStaff: PACKING_MAX_STAFF });
    expect(st.expiry).toMatchObject({ expired: false, locked: false });
    expect(st.locked).toBe(false);
  });

  it("máy chủ từ chối nối gian sàn và mở gian quầy cho tài khoản Packing; tài khoản khác không bị ảnh hưởng", async () => {
    const err = await assertChannelSlot(packing).then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(PlanLimitError);
    expect(err).toMatchObject({ code: "PLAN_LIMIT_CHANNELS", limit: 0 });
    expect((err as Error).message).toContain("Hubsell Packing");

    await expect(ensurePosChannel(packing)).rejects.toBeInstanceOf(PlanLimitError);
    expect(await prisma.channel.count({ where: { userId: packing } })).toBe(0);

    await expect(assertChannelSlot(hubsell)).resolves.toBeUndefined(); // gói thường còn chỗ
    await expect(assertChannelSlot(legacy)).resolves.toBeUndefined(); // tài khoản cũ chưa có thuê bao: không giới hạn
    await expect(assertStaffSlot(packing)).resolves.toBeUndefined(); // nhân viên đóng hàng: còn trong trần
    const pos = await ensurePosChannel(hubsell); // khách Hubsell vẫn mở gian quầy được
    expect(pos.id).toBeTruthy();
  });

  it("cờ packingOnly: chỉ tài khoản Packing (và nhân viên của họ) mới có", async () => {
    const asUser = (id: string, key: string) => ({ id, email: `${TAG}-${key}@test.local`, ownerId: null, permissions: null });
    expect((await userFeatures(asUser(packing, "packing"))).packingOnly).toBe(true);
    expect((await userFeatures(asUser(hubsell, "hubsell"))).packingOnly).toBe(false);
    expect((await userFeatures(asUser(legacy, "legacy"))).packingOnly).toBe(false);
    // Nhân viên: theo gói của CHỦ shop.
    const staff = { id: "staff-khong-ton-tai", email: null, ownerId: packing, permissions: ["orders"] };
    expect((await userFeatures(staff)).packingOnly).toBe(true);
  });

  it("việc tự động của Hubsell bỏ qua tài khoản Packing: mảnh điều kiện + thư giới thiệu tính năng", async () => {
    const rows = await prisma.user.findMany({
      where: { id: { in: [packing, hubsell, legacy] }, ...NOT_PACKING_OWNER },
      select: { id: true },
    });
    expect(rows.map((r) => r.id).sort()).toEqual([hubsell, legacy].sort());

    const seen = new Set<string>();
    for await (const page of announceCandidates()) for (const c of page) seen.add(c.id);
    expect(seen.has(packing)).toBe(false);
    expect(seen.has(hubsell)).toBe(true);
    expect(seen.has(legacy)).toBe(true);
  });
});

// ───────── Mở bán theo nấc (lát S5, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md mục 9) ─────────

describe("Hubsell Packing — trần đăng ký mỗi ngày", () => {
  it("trần đọc từ công tắc: trống = không trần, 0 = đóng, số lạ = không trần", () => {
    expect(packingSignupCap({})).toBeNull();
    expect(packingSignupCap({ PACKING_SIGNUP_PER_DAY: "" })).toBeNull();
    expect(packingSignupCap({ PACKING_SIGNUP_PER_DAY: "0" })).toBe(0);
    expect(packingSignupCap({ PACKING_SIGNUP_PER_DAY: " 20 " })).toBe(20);
    for (const bad of ["-1", "2.5", "abc"]) expect(packingSignupCap({ PACKING_SIGNUP_PER_DAY: bad })).toBeNull();
  });

  it.skipIf(!dbReady)("không trần thì không đọc database; 0 thì đóng; đủ số trong ngày thì từ chối, còn chỗ thì cho", async () => {
    forgetPackingSignupCount();
    await expect(assertPackingSignupOpen({ env: {} })).resolves.toBeUndefined();
    await expect(assertPackingSignupOpen({ env: { PACKING_SIGNUP_PER_DAY: "0" } })).rejects.toMatchObject({ code: "SIGNUP_CAP", reason: "closed" });

    const today = await packingSignupsToday();
    await expect(assertPackingSignupOpen({ env: { PACKING_SIGNUP_PER_DAY: String(today + 1) } })).resolves.toBeUndefined();
    // Vừa tạo xong một tài khoản: số đang nhớ tăng ngay, lượt kế chạm trần mà không cần đọc lại database.
    notePackingSignup();
    expect(await packingSignupsToday()).toBe(today + 1);
    const full = assertPackingSignupOpen({ env: { PACKING_SIGNUP_PER_DAY: String(today + 1) } });
    await expect(full).rejects.toBeInstanceOf(PackingSignupClosedError);
    await expect(full).rejects.toMatchObject({ reason: "full" });
    forgetPackingSignupCount();
  });

  it.skipIf(!dbReady)("số đếm trong ngày chỉ tính CHỦ shop ở gói PACKING tạo từ 00:00 giờ Việt Nam", async () => {
    forgetPackingSignupCount();
    const before = await packingSignupsToday();
    const planId = await ensurePackingPlan();
    const mk = (suffix: string, createdAt: Date) =>
      prisma.user.create({
        data: { email: `${TAG}-cap-${suffix}@test.local`, username: `${TAG}-cap-${suffix}`, passwordHash: "x", fullName: "Cap", role: "ADMIN", createdAt },
        select: { id: true },
      });
    const todayOwner = await mk("today", new Date());
    const oldOwner = await mk("old", new Date(Date.now() - 3 * 86_400_000));
    const hubsellOwner = await mk("hubsell", new Date());
    await prisma.subscription.createMany({
      data: [
        { userId: todayOwner.id, planId, isTrial: false, currentPeriodEnd: null },
        { userId: oldOwner.id, planId, isTrial: false, currentPeriodEnd: null },
      ],
    });
    try {
      forgetPackingSignupCount();
      expect(await packingSignupsToday()).toBe(before + 1);
    } finally {
      await prisma.subscription.deleteMany({ where: { userId: { in: [todayOwner.id, oldOwner.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [todayOwner.id, oldOwner.id, hubsellOwner.id] } } });
      forgetPackingSignupCount();
    }
  });

  it("hạn tốc theo địa chỉ mạng: quá hạn mức trong giờ thì từ chối, sang giờ sau lại cho; không biết địa chỉ thì cho qua", () => {
    forgetPackingSignupIps();
    const t0 = 1_000_000;
    for (let i = 0; i < PACKING_SIGNUPS_PER_IP_HOUR; i++) expect(takePackingSignupSlot("203.0.113.7", t0 + i)).toBe(true);
    expect(takePackingSignupSlot("203.0.113.7", t0 + 100)).toBe(false);
    expect(takePackingSignupSlot("203.0.113.8", t0 + 100)).toBe(true);
    expect(takePackingSignupSlot("203.0.113.7", t0 + 3_600_001)).toBe(true);
    for (let i = 0; i < 20; i++) expect(takePackingSignupSlot(null, t0)).toBe(true);
    forgetPackingSignupIps();
    // Hạn mức chỉnh được bằng biến môi trường; 0 = tắt hẳn (bài thử tải ở máy, buổi hướng dẫn đông người chung mạng).
    expect(packingSignupsPerIpHour({})).toBe(PACKING_SIGNUPS_PER_IP_HOUR);
    expect(packingSignupsPerIpHour({ PACKING_SIGNUPS_PER_IP_HOUR: "50" })).toBe(50);
    expect(packingSignupsPerIpHour({ PACKING_SIGNUPS_PER_IP_HOUR: "abc" })).toBe(PACKING_SIGNUPS_PER_IP_HOUR);
    for (let i = 0; i < 30; i++) expect(takePackingSignupSlot("203.0.113.9", t0, 0)).toBe(true);
    forgetPackingSignupIps();
  });
});

