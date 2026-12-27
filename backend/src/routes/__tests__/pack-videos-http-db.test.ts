// ============================================================
// VIDEO ĐÓNG HÀNG — cổng ở TẦNG HTTP (rào S2): cả nhóm /api/pack-videos phải bị chặn với tài khoản
// chưa mở, và `features.packVideo` trong /api/auth/me phải nói đúng điều middleware làm.
// Chạy app Express thật trên cổng ngẫu nhiên; không gọi R2. Không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@prisma/client";
import { createApp } from "../../app";
import { PACK_VIDEO_PILOT_EMAILS } from "../../config/pack-video";
import { isR2Configured } from "../../integrations/r2/client";
import { buildPackVideoKey } from "../../lib/pack-video-key";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import { attachPackingSignup } from "../../services/packing/account";

/** Tài khoản Hubsell còn hạn dùng được cả hai sản phẩm (services/entitlements.ts, lát S6). */
const BOTH_PRODUCTS = { hubsell: "active", packing: "active" };

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pack_videos" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `pvh-${Date.now()}`;

/** Mọi đường của nhóm — thêm đường mới vào routes/pack-videos.ts thì thêm vào đây. */
const ROUTES: [method: "GET" | "POST" | "DELETE", path: string][] = [
  ["POST", "/"],
  ["POST", "/order-flags"],
  ["POST", "/abc123/parts"],
  ["POST", "/abc123/complete"],
  ["GET", "/"],
  ["GET", "/summary"],
  ["GET", "/returns"],
  ["GET", "/stats"],
  ["GET", "/by-order/abc123"],
  ["GET", "/abc123/url"],
  ["GET", "/deleted"],
  ["DELETE", "/abc123"],
];

describe.skipIf(!dbReady)("Video đóng hàng — cổng ở tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let normalId = "";
  let staffId = "";
  let staffReturnsId = "";
  let staffNoVideoId = "";
  let pilotId: string | null = null;

  async function call(userId: string | null, method: string, path: string) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(userId ? { authorization: `Bearer ${signToken(userId)}` } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  }

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    normalId = (
      await prisma.user.create({
        data: { email: `${TAG}@test.local`, passwordHash: "x", fullName: TAG },
        select: { id: true },
      })
    ).id;
    const pilot = await prisma.user.findFirst({
      where: { email: PACK_VIDEO_PILOT_EMAILS[0], ownerId: null, deletedAt: null },
      select: { id: true },
    });
    pilotId = pilot?.id ?? null;
    if (pilotId) {
      const mkStaff = async (suffix: string, permissions: string[]) =>
        (
          await prisma.user.create({
            data: {
              email: `${TAG}-${suffix}@test.local`,
              passwordHash: "x",
              fullName: `${TAG} ${suffix}`,
              role: Role.SALES,
              ownerId: pilotId,
              permissions,
            },
            select: { id: true },
          })
        ).id;
      staffId = await mkStaff("nv", ["orders", "warehouse.returns"]);
      staffReturnsId = await mkStaff("nv-hoan", ["warehouse.returns"]);
      staffNoVideoId = await mkStaff("nv-kho", ["warehouse.products"]);
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { id: { in: [normalId, staffId, staffReturnsId, staffNoVideoId].filter(Boolean) } },
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("chưa đăng nhập → 401 ở mọi đường", async () => {
    for (const [method, path] of ROUTES) {
      expect((await call(null, method, `/api/pack-videos${path}`)).status, `${method} ${path}`).toBe(401);
    }
  });

  // 26/11/2026 — cổng mở cho mọi chủ shop còn hạn gói: tài khoản thường (chưa có thuê bao = còn dùng được) qua cổng,
  // nhưng CHƯA đồng ý lần đầu thì mọi đường vẫn đóng. Kho R2 chưa cấu hình thì vẫn FEATURE_LOCKED như cũ.
  it("tài khoản thường CHƯA đồng ý → 403 ở mọi đường (CONSENT_REQUIRED khi kho đã cấu hình)", async () => {
    const code = isR2Configured() ? "CONSENT_REQUIRED" : "FEATURE_LOCKED";
    for (const [method, path] of ROUTES) {
      const r = await call(normalId, method, `/api/pack-videos${path}`);
      expect([r.status, r.body?.code], `${method} ${path}`).toEqual([403, code]);
    }
  });

  it("nhân viên thí điểm KHÔNG có quyền Đơn hàng / Đối soát đơn hoàn → 403 FEATURE_LOCKED ở mọi đường", async (ctx) => {
    if (!pilotId) return ctx.skip();
    for (const [method, path] of ROUTES) {
      const r = await call(staffNoVideoId, method, `/api/pack-videos${path}`);
      expect([r.status, r.body?.code], `${method} ${path}`).toEqual([403, "FEATURE_LOCKED"]);
    }
  });

  it("/api/auth/me báo features đúng cho tài khoản thường và từng kiểu nhân viên", async (ctx) => {
    const NONE = { pack: false, unbox: false, manage: false };
    const me = await call(normalId, "GET", "/api/auth/me");
    expect((me.body?.user as { features?: unknown }).features).toEqual({
      packVideo: isR2Configured() ? "consent" : "locked",
      packVideoCaps: NONE,
      packingOnly: false,
      // Quyền dùng từng sản phẩm (services/entitlements.ts, lát S6 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
      products: { hubsell: "active", packing: "active" },
    });
    if (!pilotId) return ctx.skip();
    const open = isR2Configured();
    const feat = async (id: string) =>
      ((await call(id, "GET", "/api/auth/me")).body?.user as { features?: unknown }).features;
    expect(await feat(staffNoVideoId)).toEqual({ packVideo: "locked", packVideoCaps: NONE, packingOnly: false, products: BOTH_PRODUCTS });
    expect(await feat(staffId)).toEqual(
      open
        ? { packVideo: "open", packVideoCaps: { pack: true, unbox: true, manage: false }, packingOnly: false, products: BOTH_PRODUCTS }
        : { packVideo: "locked", packVideoCaps: NONE, packingOnly: false, products: BOTH_PRODUCTS }
    );
    expect(await feat(staffReturnsId)).toEqual(
      open
        ? { packVideo: "open", packVideoCaps: { pack: false, unbox: true, manage: false }, packingOnly: false, products: BOTH_PRODUCTS }
        : { packVideo: "locked", packVideoCaps: NONE, packingOnly: false, products: BOTH_PRODUCTS }
    );
  });

  it("chủ shop thường bấm đồng ý → ghi MỘT dòng sổ đồng ý, cổng mở hẳn, được tặng giờ; bấm lại không sinh dòng thứ hai", async (ctx) => {
    if (!isR2Configured()) return ctx.skip();
    const ok = await call(normalId, "POST", "/api/pack-videos/consent");
    expect([ok.status, ok.body?.ok]).toEqual([200, true]);
    expect((await call(normalId, "POST", "/api/pack-videos/consent")).status).toBe(200);
    const rows = await prisma.termsAcceptance.findMany({
      where: { userId: normalId, source: "pack_video" },
      select: { privacyVersion: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].privacyVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect((await call(normalId, "GET", "/api/pack-videos/summary")).status).toBe(200);
    const me = await call(normalId, "GET", "/api/auth/me");
    expect((me.body?.user as { features?: unknown }).features).toEqual({
      packVideo: "open",
      packVideoCaps: { pack: true, unbox: true, manage: true },
      packingOnly: false, // tài khoản Hubsell thường — cờ Hubsell Packing (26/12/2026) tắt
      products: BOTH_PRODUCTS,
    });
    const hours = await call(normalId, "GET", "/api/pack-videos/hours");
    expect(hours.status).toBe(200);
    await prisma.packHourGrant.deleteMany({ where: { ownerId: normalId } });
  });

  it("nhân viên thí điểm: quay + xem được; tải về / thống kê / đơn hoàn / mua giờ / sổ tiền thì KHÔNG", async (ctx) => {
    if (!pilotId || !isR2Configured()) return ctx.skip();
    const DENIED = [403, "PERMISSION_DENIED"];
    // Xem: danh sách + số chip qua cổng.
    expect((await call(staffId, "GET", "/api/pack-videos?limit=1")).status).toBe(200);
    expect((await call(staffId, "GET", "/api/pack-videos/summary")).status).toBe(200);
    // Việc của chủ shop.
    for (const path of ["/returns", "/stats", "/deleted"]) {
      const r = await call(staffId, "GET", `/api/pack-videos${path}`);
      expect([r.status, r.body?.code], path).toEqual(DENIED);
    }
    // Xóa video: chỉ chủ shop — nhân viên bị chặn TRƯỚC khi máy chủ tìm video.
    const del = await call(staffId, "DELETE", "/api/pack-videos/khong-co");
    expect([del.status, del.body?.code]).toEqual(DENIED);
    const dl = await call(staffId, "GET", "/api/pack-videos/khong-co/url?download=1");
    expect([dl.status, dl.body?.code]).toEqual(DENIED);
    const view = await call(staffId, "GET", "/api/pack-videos/khong-co/url");
    expect([view.status, view.body?.code]).toEqual([404, "NOT_FOUND"]);
    expect((await call(staffId, "POST", "/api/pack-videos/hours/checkout")).status).toBe(403);
    // Số giờ: thấy số dư, sổ (có số tiền) rỗng, không vẽ hộp mua.
    const hours = await call(staffId, "GET", "/api/pack-videos/hours");
    expect(hours.status).toBe(200);
    expect(hours.body?.ledger).toEqual([]);
    expect(hours.body?.salesOpen).toBe(false);
    // Thân sai → 400 (qua cổng rồi mới tới bước đọc thân).
    const bad = await call(staffId, "POST", "/api/pack-videos");
    expect([bad.status, bad.body?.code]).toEqual([400, "BAD_INPUT"]);
  });

  it("nhân viên chỉ có quyền Đối soát đơn hoàn: hỏi tem khui được, đóng hàng thì KHÔNG", async (ctx) => {
    if (!pilotId || !isR2Configured()) return ctx.skip();
    const pack = await call(staffReturnsId, "GET", "/api/pack-videos/match?code=KHONGCO123&kind=PACK");
    expect([pack.status, pack.body?.code]).toEqual([403, "PERMISSION_DENIED"]);
    const unbox = await call(staffReturnsId, "GET", "/api/pack-videos/match?code=KHONGCO123&kind=UNBOX");
    expect(unbox.status).toBe(200);
  });

  it("tài khoản thí điểm: /me và middleware nói CÙNG một điều (mở khi kho đã cấu hình, khóa khi chưa)", async (ctx) => {
    if (!pilotId) return ctx.skip();
    const expected = isR2Configured() ? "open" : "locked";
    const me = await call(pilotId, "GET", "/api/auth/me");
    expect((me.body?.user as { features?: { packVideo?: unknown } }).features?.packVideo).toBe(expected);
    const summary = await call(pilotId, "GET", "/api/pack-videos/summary");
    expect(summary.status).toBe(expected === "open" ? 200 : 403);
    if (expected === "open") {
      expect(Object.keys(summary.body ?? {}).sort()).toEqual(["all", "expiring", "pending", "returns", "unmatched"]);
      // Thân sai → 400 có lời, không phải 500.
      const bad = await call(pilotId, "POST", "/api/pack-videos");
      expect([bad.status, bad.body?.code]).toEqual([400, "BAD_INPUT"]);
      const flags = await call(pilotId, "POST", "/api/pack-videos/order-flags");
      expect([flags.status, flags.body?.code]).toEqual([400, "BAD_INPUT"]);
      const missing = await call(pilotId, "GET", "/api/pack-videos/khong-co/url");
      expect([missing.status, missing.body?.code]).toEqual([404, "NOT_FOUND"]);
      // Các đường đọc trả đúng khuôn hợp đồng, kể cả khi tham số lọc là rác.
      const list = await call(
        pilotId,
        "GET",
        "/api/pack-videos?chip=rac&kind=rac&from=2026-11-01&to=2026-11-30&channelIds=a,b&recordedById=x&q=%25&cursor=rac&limit=abc"
      );
      expect(list.status).toBe(200);
      expect(Object.keys(list.body ?? {}).sort()).toEqual(["items", "nextCursor"]);
      const returns = await call(pilotId, "GET", "/api/pack-videos/returns?card=rac&limit=5");
      expect(returns.status).toBe(200);
      expect(Object.keys(returns.body ?? {}).sort()).toEqual(["cards", "items", "nextCursor"]);
      expect(Object.keys((returns.body?.cards ?? {}) as object).sort()).toEqual([
        "all",
        "damaged_no_unbox",
        "due_soon",
        "has_pack",
        "no_video",
      ]);
      const stats = await call(pilotId, "GET", "/api/pack-videos/stats?from=2026-11-01&to=2026-11-30");
      expect(stats.status).toBe(200);
      expect(Object.keys(stats.body ?? {}).sort()).toEqual([
        "avgSeconds",
        "byChannel",
        "byDay",
        "byRecorder",
        "longest",
        "totalSeconds",
        "totalVideos",
      ]);
      const dossier = await call(pilotId, "GET", "/api/pack-videos/by-order/khong-co");
      expect([dossier.status, dossier.body?.code]).toEqual([404, "NOT_FOUND"]);
    }
  });
  // 26/12/2026 — Hubsell Packing: tài khoản không có gian nên "phạm vi gian được giao" của nhân viên luôn rỗng. Danh sách video
  // lọc theo phạm vi đó thì nhân viên đóng hàng không thấy video nào → trong nhóm /api/pack-videos họ thấy video của cả shop.
  it("Hubsell Packing: nhân viên đóng hàng thấy video của shop (không gắn gian nào), vẫn không tải về được", async (ctx) => {
    if (!isR2Configured()) return ctx.skip();
    const ownerId = (
      await prisma.user.create({
        data: { email: `${TAG}-pk@test.local`, passwordHash: "x", fullName: `${TAG} pk`, role: Role.ADMIN },
        select: { id: true },
      })
    ).id;
    const packerId = (
      await prisma.user.create({
        data: { email: `${TAG}-pk-nv@test.local`, passwordHash: "x", fullName: `${TAG} pk nv`, role: Role.SALES, ownerId, permissions: ["orders"] },
        select: { id: true },
      })
    ).id;
    const videoId = `${TAG.replace(/-/g, "")}pk1`;
    const recordedDate = "2026-12-20";
    try {
      expect(await attachPackingSignup(ownerId, { ip: null, userAgent: "vitest" })).toBe(true);
      await prisma.packVideo.create({
        data: {
          id: videoId,
          recordedDate: new Date(`${recordedDate}T00:00:00.000Z`),
          ownerId,
          clientId: `${TAG}-pk1`,
          trackingCode: `${TAG}-PKVD1`,
          kind: "PACK",
          recordedById: packerId,
          recordedAt: new Date(`${recordedDate}T03:00:00.000Z`),
          durationSec: 40,
          sizeBytes: BigInt(4_000_000),
          objectKey: buildPackVideoKey({ ownerId, recordedDate, id: videoId }),
          status: "STORED",
          uploadedAt: new Date(`${recordedDate}T03:02:00.000Z`),
        },
      });

      const me = await call(packerId, "GET", "/api/auth/me");
      expect((me.body?.user as { features?: unknown }).features).toEqual({
        packVideo: "open",
        packVideoCaps: { pack: true, unbox: false, manage: false },
        packingOnly: true,
        // Quyền dùng từng sản phẩm (services/entitlements.ts, lát S6 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
        products: { hubsell: "none", packing: "active" },
      });
      const list = await call(packerId, "GET", "/api/pack-videos");
      expect(list.status).toBe(200);
      expect(((list.body?.items ?? []) as { id: string }[]).map((v) => v.id)).toEqual([videoId]);
      // Tải về là việc của chủ shop.
      const dl = await call(packerId, "GET", `/api/pack-videos/${videoId}/url?download=1`);
      expect(dl.status).toBe(403);
      // Chủ shop Packing: thấy video, không có gian nào.
      const owner = await call(ownerId, "GET", "/api/pack-videos");
      expect(((owner.body?.items ?? []) as { id: string }[]).map((v) => v.id)).toEqual([videoId]);
      const meOwner = await call(ownerId, "GET", "/api/auth/me");
      expect(meOwner.body?.hasChannels).toBe(false);
    } finally {
      await prisma.packVideo.deleteMany({ where: { ownerId } });
      await prisma.packHourGrant.deleteMany({ where: { ownerId } });
      await prisma.user.deleteMany({ where: { id: { in: [packerId, ownerId] } } });
    }
  });
});
