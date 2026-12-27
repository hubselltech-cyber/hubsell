// ============================================================
// HQ × HUBSELL PACKING, chạy app Express thật trên Postgres thật (27/12/2026):
//   · số chủ shop của HQ KHÔNG gồm tài khoản Packing; khối số riêng của Packing đếm đúng;
//   · danh sách khách lọc được theo sản phẩm;
//   · API công tắc: chỉ quản trị nền tảng, giá trị sai bị từ chối, đổi xong có hiệu lực ngay và có nhật ký.
// Tự tạo dữ liệu rồi xóa; công tắc đụng tới được trả về đúng trạng thái trước test. Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { readSwitch } from "../../lib/runtime-switches";
import { signToken } from "../../middleware/auth";
import { NOT_PACKING_OWNER, attachPackingSignup } from "../../services/packing/account";
import { IS_PACKING_OWNER, packingHqStats } from "../../services/packing/hq-stats";
import { listSwitchRows, refreshRuntimeSwitches, writeSwitch } from "../../services/runtime-switch-store";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "platform_switches" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `hqp-${Date.now()}`;
const META = { ip: "203.0.113.7", userAgent: "vitest" };
const KEY = "PACKING_SIGNUP_PER_DAY";

describe.skipIf(!dbReady)("HQ × Hubsell Packing", () => {
  let server: Server;
  let baseUrl = "";
  let adminId = "";
  let hubsellId = "";
  let noPlanId = "";
  let packingId = "";
  let packingRecordedId = "";
  let savedRow: { value: string; note: string | null; updatedBy: string | null } | null = null;

  async function call(userId: string | null, method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(userId ? { authorization: `Bearer ${signToken(userId)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
  }
  const mk = async (suffix: string, extra: Record<string, unknown> = {}) =>
    (await prisma.user.create({ data: { email: `${TAG}-${suffix}@test.local`, passwordHash: "x", fullName: `${TAG} ${suffix}`, ...extra }, select: { id: true } })).id;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    savedRow = (await listSwitchRows()).find((r) => r.key === KEY) ?? null;

    adminId = await mk("admin", { isPlatformAdmin: true });
    noPlanId = await mk("khong-goi");
    hubsellId = await mk("hubsell");
    const anyPlan = await prisma.servicePlan.findFirst({ where: { code: { not: "PACKING" } }, select: { id: true } });
    if (anyPlan) await prisma.subscription.create({ data: { userId: hubsellId, planId: anyPlan.id, isTrial: true } });
    packingId = await mk("packing");
    packingRecordedId = await mk("packing-da-quay");
    expect(await attachPackingSignup(packingId, META)).toBe(true);
    expect(await attachPackingSignup(packingRecordedId, META)).toBe(true);
    await prisma.$executeRaw`
      INSERT INTO "pack_hour_grants" ("id", "ownerId", "seconds", "kind", "note", "paymentRef", "amountVnd")
      VALUES (${`${TAG}-g`}, ${packingRecordedId}, 3600, 'PURCHASE', 'vitest', ${`${TAG}-ref`}, 2000)`;
    await prisma.$executeRaw`
      INSERT INTO "pack_videos" ("id", "recordedDate", "ownerId", "clientId", "trackingCode", "kind", "recordedById", "recordedAt",
        "durationSec", "sizeBytes", "objectKey", "status")
      VALUES (${`${TAG}-v`}, CURRENT_DATE, ${packingRecordedId}, ${`${TAG}-c`}, 'VITEST123', 'PACK', ${packingRecordedId}, now(), 10, 1000,
        ${`vitest/${TAG}.mp4`}, 'STORED')`;
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "pack_videos" WHERE "id" = ${`${TAG}-v`}`;
    await prisma.$executeRaw`DELETE FROM "pack_hour_grants" WHERE "id" = ${`${TAG}-g`}`;
    await prisma.platformAuditLog.deleteMany({ where: { actorId: adminId } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, hubsellId, noPlanId, packingId, packingRecordedId].filter(Boolean) } } });
    // Trả công tắc về đúng như trước test.
    if (savedRow) await writeSwitch({ key: KEY, value: savedRow.value, note: savedRow.note, updatedBy: savedRow.updatedBy ?? "vitest" });
    else await writeSwitch({ key: KEY, value: null, note: null, updatedBy: "vitest" });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("mảnh lọc: chủ shop chưa có thuê bao và chủ shop gói khác là khách Hubsell; chỉ gói PACKING là tài khoản Packing", async () => {
    const ids = [hubsellId, noPlanId, packingId, packingRecordedId];
    const hubsell = await prisma.user.findMany({ where: { id: { in: ids }, ...NOT_PACKING_OWNER }, select: { id: true } });
    const packing = await prisma.user.findMany({ where: { id: { in: ids }, ...IS_PACKING_OWNER }, select: { id: true } });
    expect(hubsell.map((u) => u.id).sort()).toEqual([hubsellId, noPlanId].sort());
    expect(packing.map((u) => u.id).sort()).toEqual([packingId, packingRecordedId].sort());
  });

  it("khối số của Packing: đếm đúng tài khoản, số đã quay và số đã mua giờ", async () => {
    const before = await packingHqStats();
    expect(before.owners).toBeGreaterThanOrEqual(2);
    expect(before.new7d).toBeGreaterThanOrEqual(2);
    expect(before.recorded).toBeGreaterThanOrEqual(1);
    expect(before.purchased).toBeGreaterThanOrEqual(1);
    expect(before.recorded).toBeLessThanOrEqual(before.owners);
    // Xóa video + lượt mua của tài khoản thử → hai số đó giảm đúng 1, số tài khoản không đổi.
    await prisma.$executeRaw`UPDATE "pack_videos" SET "ownerId" = ${hubsellId} WHERE "id" = ${`${TAG}-v`}`;
    await prisma.$executeRaw`DELETE FROM "pack_hour_grants" WHERE "id" = ${`${TAG}-g`}`;
    const after = await packingHqStats();
    expect(after.owners).toBe(before.owners);
    expect(after.recorded).toBe(before.recorded - 1);
    expect(after.purchased).toBe(before.purchased - 1);
  });

  it("danh sách khách của HQ lọc theo sản phẩm; không truyền thì có cả hai", async () => {
    const q = encodeURIComponent(TAG);
    const all = await call(adminId, "GET", `/api/admin/users?q=${q}&pageSize=50`);
    const hub = await call(adminId, "GET", `/api/admin/users?q=${q}&pageSize=50&product=hubsell`);
    const pack = await call(adminId, "GET", `/api/admin/users?q=${q}&pageSize=50&product=packing`);
    expect(all.status).toBe(200);
    const idsOf = (r: typeof all) => (r.body!.users as { id: string }[]).map((u) => u.id).sort();
    expect(idsOf(all)).toEqual([adminId, hubsellId, noPlanId, packingId, packingRecordedId].sort());
    expect(idsOf(hub)).toEqual([adminId, hubsellId, noPlanId].sort());
    expect(idsOf(pack)).toEqual([packingId, packingRecordedId].sort());
    expect((pack.body!.users as { plan: { code: string } }[]).every((u) => u.plan.code === "PACKING")).toBe(true);
    // Lọc sản phẩm ghép được với tìm nhanh và chip "Chưa có SĐT" (không đè điều kiện của nhau).
    const combo = await call(adminId, "GET", `/api/admin/users?q=${q}&pageSize=50&product=packing&noPhone=1&careStatus=NEW`);
    expect(idsOf(combo)).toEqual([packingId, packingRecordedId].sort());
  });

  it("API công tắc: chưa đăng nhập 401, chủ shop thường 403", async () => {
    expect((await call(null, "GET", "/api/admin/switches")).status).toBe(401);
    expect((await call(hubsellId, "GET", "/api/admin/switches")).status).toBe(403);
    expect((await call(hubsellId, "PUT", `/api/admin/switches/${KEY}`, { value: "5", note: "thử chặn quyền" })).status).toBe(403);
  });

  it("API công tắc: liệt kê đủ khóa, mỗi khóa có nhãn và giá trị đang dùng", async () => {
    const r = await call(adminId, "GET", "/api/admin/switches");
    expect(r.status).toBe(200);
    const keys = (r.body!.switches as { key: string }[]).map((s) => s.key);
    expect(keys).toContain("PACKING_VALVE");
    expect(keys).toContain(KEY);
    for (const s of r.body!.switches as Record<string, unknown>[]) {
      expect(typeof s.label).toBe("string");
      expect(typeof s.effectiveLabel).toBe("string");
      expect(["choice", "int", "url"]).toContain(s.kind);
    }
    expect(r.body!.refreshSeconds).toBe(30);
  });

  it("API công tắc: khóa lạ 404; thiếu lý do, giá trị sai đều 400 và KHÔNG ghi gì", async () => {
    const rowsBefore = JSON.stringify(await listSwitchRows());
    expect((await call(adminId, "PUT", "/api/admin/switches/DATABASE_URL", { value: "x", note: "thử khóa lạ" })).status).toBe(404);
    expect((await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: "5" })).status).toBe(400);
    expect((await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: "5", note: "ab" })).status).toBe(400);
    expect((await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: "năm", note: "thử giá trị sai" })).status).toBe(400);
    expect((await call(adminId, "PUT", "/api/admin/switches/PACKING_VALVE", { value: "tat-het", note: "thử giá trị sai" })).status).toBe(400);
    expect((await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { note: "thiếu giá trị" })).status).toBe(400);
    expect(JSON.stringify(await listSwitchRows())).toBe(rowsBefore);
  });

  it("API công tắc: đặt → có hiệu lực ngay + có nhật ký cũ → mới; bỏ đè → về biến môi trường", async () => {
    const set = await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: " 07 ", note: "vitest đặt trần thử" });
    expect(set.status).toBe(200);
    expect(set.body!.switch.override.value).toBe("7");
    expect(set.body!.switch.effective).toBe("7");
    expect(readSwitch(KEY)).toBe("7");
    expect((await listSwitchRows()).find((r) => r.key === KEY)).toMatchObject({ value: "7", note: "vitest đặt trần thử", updatedBy: adminId });
    // Giờ đổi đọc lại phải là LÚC NÀY (lệch dưới một phút), không lệch theo múi giờ của phiên database.
    const at = new Date(set.body!.switch.override.updatedAt).getTime();
    expect(Math.abs(Date.now() - at)).toBeLessThan(60_000);

    const zero = await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: "0", note: "vitest đóng đăng ký" });
    expect(zero.body!.switch.effectiveLabel).toBe("Đóng đăng ký");
    // Ép về trống là MỘT DÒNG ĐÈ có giá trị rỗng, khác với bỏ đè.
    const empty = await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: "", note: "vitest ép về trống" });
    expect(empty.body!.switch.override).toMatchObject({ value: "" });
    expect(readSwitch(KEY)).toBe("");

    const clear = await call(adminId, "PUT", `/api/admin/switches/${KEY}`, { value: null, note: "vitest bỏ đè" });
    expect(clear.status).toBe(200);
    expect(clear.body!.switch.override).toBeNull();
    expect((await listSwitchRows()).some((r) => r.key === KEY)).toBe(false);
    expect(readSwitch(KEY)).toBe(process.env[KEY] ?? "");

    const logs = await prisma.platformAuditLog.findMany({ where: { actorId: adminId, targetLabel: KEY }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } });
    expect(logs.map((l) => l.action)).toEqual(["switch.set", "switch.set", "switch.set", "switch.clear"]);
    expect(logs[0].detail).toMatchObject({ to: "7", effectiveTo: "7", note: "vitest đặt trần thử" });
    expect(logs[1].detail).toMatchObject({ from: "7", to: "0" });
    expect(logs[3].detail).toMatchObject({ from: "", to: null });
    await refreshRuntimeSwitches();
  });
});
