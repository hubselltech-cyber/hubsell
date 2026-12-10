// ============================================================
// MẪU CHÚ THÍCH TRÊN VẬN ĐƠN — tầng HTTP (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13).
// Chạy app Express thật trên cổng ngẫu nhiên, database local. Kiểm:
//   1. App CŨ (1.5.0 → 1.6.1, ba đường gốc) vẫn đọc / lưu được, trước và sau khi shop có mẫu mới.
//   2. Đường mới /v2: mẫu Mặc định, mẫu riêng + gán gian, xem trước.
//   3. Quyền: nhân viên chỉ xem; gian của shop khác không gán được.
// Dữ liệu tự tạo và tự dọn. Không nối được DB / chưa có bảng → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import { loadOwnerTemplateSet } from "../../services/label-print/template-store";
import { resolveTemplate } from "../../services/label-print/template/resolve";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "label_templates" LIMIT 1`;
    await prisma.$queryRaw`SELECT "labelTemplateId" FROM "Channel" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-label-tpl-${Date.now()}`;
const BASE = "/api/orders/label-template";

type Body = Record<string, any>;

describe.skipIf(!dbReady)("Mẫu chú thích trên vận đơn — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  let staffId = "";
  let otherOwnerId = "";
  let tiktokId = "";
  let shopeeId = "";
  let posId = "";
  let otherChannelId = "";

  async function raw(userId: string | null, method: string, path: string, body?: unknown) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(userId ? { authorization: `Bearer ${signToken(userId)}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }
  async function call(userId: string | null, method: string, path: string, body?: unknown) {
    const res = await raw(userId, method, path, body);
    return { status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Body };
  }
  const tiktokOf = (body: Body) => (body.platforms as Body[]).find((p) => p.platform === "TIKTOK")!;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const mkUser = async (tag: string, extra: Body = {}) =>
      (
        await prisma.user.create({
          data: { email: `${TAG}-${tag}@hubsell.test`, passwordHash: "x", fullName: `TEST ${tag}`, role: "ADMIN", ...extra },
          select: { id: true },
        })
      ).id;
    ownerId = await mkUser("chu");
    staffId = await mkUser("nv", { role: "SALES", ownerId, permissions: ["orders"] });
    otherOwnerId = await mkUser("chu-khac");
    const mkChannel = async (userId: string, channelName: "TIKTOK" | "SHOPEE" | "OFFLINE", extra: Body = {}) =>
      (
        await prisma.channel.create({
          data: { userId, channelName, shopName: `TEST ${channelName} ${TAG}`, status: "ACTIVE", ...extra },
          select: { id: true },
        })
      ).id;
    tiktokId = await mkChannel(ownerId, "TIKTOK");
    shopeeId = await mkChannel(ownerId, "SHOPEE");
    posId = await mkChannel(ownerId, "OFFLINE", { isPos: true });
    otherChannelId = await mkChannel(otherOwnerId, "SHOPEE");
  });

  afterAll(async () => {
    for (const id of [ownerId, otherOwnerId].filter(Boolean)) {
      await prisma.labelPrintTemplate.deleteMany({ where: { ownerId: id } });
      await prisma.channel.deleteMany({ where: { userId: id } });
      await prisma.user.deleteMany({ where: { ownerId: id } });
      await prisma.user.deleteMany({ where: { id } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  describe("app cũ — shop CHƯA có mẫu mới", () => {
    it("GET: khuôn dữ liệu cũ y nguyên, mẫu mặc định tắt", async () => {
      const r = await call(ownerId, "GET", BASE);
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual(["autoDetect", "canEdit", "limits", "platforms"]);
      expect(r.body.limits).toEqual({ noteMax: 80, zoneMinMm: 20, zoneMaxMm: 70 });
      expect(r.body.canEdit).toBe(true);
      const tiktok = tiktokOf(r.body);
      expect(tiktok.supported).toBe(true);
      expect(Object.keys(tiktok.template).sort()).toEqual(
        ["enabled", "manualZoneMm", "note", "onePage", "showName", "showSku", "showVariant"].sort()
      );
      expect(tiktok.template.enabled).toBe(false);
    });

    it("PUT: lưu vào chỗ cũ (User.labelTemplates), KHÔNG tạo mẫu mới; đường in đi bộ chèn cũ", async () => {
      const template = { enabled: true, showSku: true, showVariant: false, showName: true, note: "Cảm ơn bạn", onePage: true, manualZoneMm: 40 };
      expect((await call(staffId, "PUT", BASE, { platform: "TIKTOK", template })).status).toBe(403);
      const saved = await call(ownerId, "PUT", BASE, { platform: "TIKTOK", template });
      expect(saved.status).toBe(200);
      expect(await prisma.labelPrintTemplate.count({ where: { ownerId } })).toBe(0);
      expect(tiktokOf((await call(ownerId, "GET", BASE)).body).template).toMatchObject(template);

      const set = await loadOwnerTemplateSet(ownerId);
      expect(resolveTemplate(set, { labelTemplateId: null, platform: "TIKTOK" })).toMatchObject({
        engine: "legacy",
        template: { enabled: true, note: "Cảm ơn bạn", manualZoneMm: 40 },
      });
      expect(resolveTemplate(set, { labelTemplateId: null, platform: "SHOPEE" })).toEqual({ engine: "none" });
    });

    it("POST /preview (đường cũ) vẫn trả PDF", async () => {
      const res = await raw(ownerId, "POST", `${BASE}/preview`, { platform: "TIKTOK", template: { enabled: true } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/pdf");
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    });
  });

  describe("đường mới /v2", () => {
    it("GET khi chưa lưu: mở ra với ĐÚNG thứ shop đang in ở app cũ; nhân viên xem được, không sửa được", async () => {
      const r = await call(ownerId, "GET", `${BASE}/v2`);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ canEdit: true, saved: false, fromLegacy: true });
      expect(r.body.template).toMatchObject({
        enabled: true,
        pickTable: { on: true, sku: true, variant: false, name: true, location: false },
        shopMessage: "Cảm ơn bạn",
        itemCount: false,
        // Ghi chú của đơn: công tắc riêng, bật sẵn cho mọi shop (10/12/2026).
        orderNotes: true,
        buyerNote: true,
      });
      // Gian quầy không có vận đơn sàn → không nằm trong danh sách gán mẫu.
      expect((r.body.channels as Body[]).map((c) => c.id).sort()).toEqual([tiktokId, shopeeId].sort());
      expect(r.body.overrides).toEqual([]);
      expect((r.body.samples as Body[]).length).toBeGreaterThan(5);
      expect((r.body.platforms as Body[]).find((p) => p.platform === "TIKTOK")).toMatchObject({ legacy: true });
      expect((r.body.platforms as Body[]).find((p) => p.platform === "SHOPEE")).toMatchObject({ legacy: false });

      const staff = await call(staffId, "GET", `${BASE}/v2`);
      expect(staff.status).toBe(200);
      expect(staff.body.canEdit).toBe(false);
      for (const [method, path] of [
        ["PUT", "/v2/default"],
        ["POST", "/v2/overrides"],
        ["PUT", "/v2/overrides/x"],
        ["DELETE", "/v2/overrides/x"],
      ]) {
        expect((await call(staffId, method, `${BASE}${path}`, {})).status, `${method} ${path}`).toBe(403);
      }
      expect((await call(null, "GET", `${BASE}/v2`)).status).toBe(401);
    });

    it("PUT /v2/default: làm sạch dữ liệu lạ, lưu hai lần vẫn MỘT dòng", async () => {
      const template = {
        enabled: true,
        pickTable: { on: true, sku: true, variant: true, name: false, location: true },
        itemCount: true,
        buyerNote: true,
        sellerNote: "sai kiểu",
        shopMessage: `Xem thêm tại https://vi-du.test nhé ${"a".repeat(200)}`,
        truongLa: 1,
      };
      const [a, b] = await Promise.all([
        call(ownerId, "PUT", `${BASE}/v2/default`, { template }),
        call(ownerId, "PUT", `${BASE}/v2/default`, { template }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await prisma.labelPrintTemplate.count({ where: { ownerId, isDefault: true } })).toBe(1);
      const got = (await call(ownerId, "GET", `${BASE}/v2`)).body;
      expect(got).toMatchObject({ saved: true, fromLegacy: false });
      expect(got.template.pickTable.location).toBe(true);
      expect(got.template.sellerNote).toBe(true); // sai kiểu → mặc định
      expect(got.template).not.toHaveProperty("truongLa");
      expect(got.template.shopMessage.length).toBeLessThanOrEqual(got.limits.shopMessageMax);
      expect(got.template.shopMessage).not.toContain("http");
    });

    it("mẫu riêng: tạo + gán gian, đổi gian, xóa → gian quay về mẫu Mặc định", async () => {
      const bad = await call(ownerId, "POST", `${BASE}/v2/overrides`, { template: {}, channelIds: [otherChannelId] });
      expect(bad.status).toBe(400);
      expect((await call(ownerId, "POST", `${BASE}/v2/overrides`, { template: {}, channelIds: [posId] })).status).toBe(400);

      const made = await call(ownerId, "POST", `${BASE}/v2/overrides`, {
        name: "  Gian   Shopee  ",
        template: { enabled: true, shopMessage: "Riêng Shopee" },
        channelIds: [shopeeId],
      });
      expect(made.status).toBe(201);
      const id = made.body.id as string;
      let got = (await call(ownerId, "GET", `${BASE}/v2`)).body;
      expect(got.overrides).toEqual([
        expect.objectContaining({ id, name: "Gian Shopee", channelIds: [shopeeId], template: expect.objectContaining({ shopMessage: "Riêng Shopee" }) }),
      ]);
      expect((got.channels as Body[]).find((c) => c.id === shopeeId)?.templateId).toBe(id);
      expect((got.channels as Body[]).find((c) => c.id === tiktokId)?.templateId).toBeNull();

      let set = await loadOwnerTemplateSet(ownerId);
      expect(resolveTemplate(set, { labelTemplateId: id, platform: "SHOPEE" })).toMatchObject({ source: "channel" });

      // Đổi gian: gỡ Shopee, gán TikTok.
      expect((await call(ownerId, "PUT", `${BASE}/v2/overrides/${id}`, { channelIds: [tiktokId] })).status).toBe(200);
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: shopeeId } })).labelTemplateId).toBeNull();
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: tiktokId } })).labelTemplateId).toBe(id);
      // Shop khác không sửa / xóa được mẫu của shop này.
      expect((await call(otherOwnerId, "PUT", `${BASE}/v2/overrides/${id}`, { name: "x" })).status).toBe(404);
      expect((await call(otherOwnerId, "DELETE", `${BASE}/v2/overrides/${id}`)).status).toBe(404);

      expect((await call(ownerId, "DELETE", `${BASE}/v2/overrides/${id}`)).status).toBe(200);
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: tiktokId } })).labelTemplateId).toBeNull();
      got = (await call(ownerId, "GET", `${BASE}/v2`)).body;
      expect(got.overrides).toEqual([]);
      set = await loadOwnerTemplateSet(ownerId);
      expect(resolveTemplate(set, { labelTemplateId: null, platform: "TIKTOK" })).toMatchObject({ source: "default" });
    });

    it("POST /v2/preview: lệnh vẽ nằm trong khung; format pdf trả tệp", async () => {
      // Tùy chỉnh tắt + công tắc in ghi chú bật (mặc định) + Shopee → xem trước theo MẪU CHỈ IN GHI CHÚ:
      // ô hàng hóa không vẽ gì, ghi chú của đơn mẫu nằm ở chân tem; đơn mẫu không có ghi chú thì không vẽ gì.
      const notes = await call(staffId, "POST", `${BASE}/v2/preview`, { platform: "SHOPEE", template: { enabled: false }, sample: "O" });
      expect(notes.body).toMatchObject({ notesOnly: true, layout: "inside", sheets: [] });
      expect(notes.body.label.ops).toEqual([]);
      expect((notes.body.footer.label.ops as Body[]).some((op) => op.op === "text" && String(op.text).includes("Shop ghi"))).toBe(true);
      const plain = await call(staffId, "POST", `${BASE}/v2/preview`, { platform: "SHOPEE", template: { enabled: false }, sample: "C" });
      expect(plain.body).toMatchObject({ notesOnly: true, footer: null });
      expect(plain.body.label.ops).toEqual([]);
      // TikTok không có mẫu này → vẫn xem trước "sẽ in gì khi bật".
      expect((await call(staffId, "POST", `${BASE}/v2/preview`, { platform: "TIKTOK", template: { enabled: false }, sample: "C" })).body.notesOnly).toBe(false);

      const template = { enabled: false, orderNotes: false, buyerNote: true };
      // Shopee mẫu Chuẩn giữ nguyên ô hàng hóa của sàn (anh Trung 10/12): xem trước "khi bật" cũng không vẽ gì vào ô
      // hàng hóa; ghi chú của đơn mẫu + dòng nhắn của shop nằm ở chân tem.
      const tail = await call(staffId, "POST", `${BASE}/v2/preview`, { platform: "SHOPEE", template: { enabled: true, shopMessage: "Xin cảm ơn", buyerNote: false }, sample: "O" });
      expect(tail.body).toMatchObject({ notesOnly: false, tailOnly: true, layout: "inside", sheets: [] });
      expect(tail.body.label.ops).toEqual([]);
      const tailText = (tail.body.footer.label.ops as Body[]).filter((op) => op.op === "text").map((op) => String(op.text)).join(" ");
      expect(tailText).toContain("Shop ghi");
      expect(tailText).toContain("Xin cảm ơn");
      const r = await call(staffId, "POST", `${BASE}/v2/preview`, { platform: "TIKTOK", template, sample: "C" });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ notesOnly: false, tailOnly: false });
      expect(r.body.page.width).toBeGreaterThan(200);
      expect(r.body.zone.width).toBeGreaterThan(50);
      expect((r.body.label.ops as Body[]).length).toBeGreaterThan(0);
      for (const op of r.body.label.ops as Body[]) {
        const xs: number[] = op.op === "line" ? [op.x1, op.x2] : op.op === "rect" ? [op.x, op.x + op.w] : [op.x];
        const ys: number[] = op.op === "line" ? [op.y1, op.y2] : op.op === "rect" ? [op.y, op.y + op.h] : [op.y];
        for (const x of xs) {
          expect(x).toBeGreaterThanOrEqual(-0.01);
          expect(x).toBeLessThanOrEqual(r.body.zone.width + 0.01);
        }
        for (const y of ys) {
          expect(y).toBeGreaterThanOrEqual(-0.01);
          expect(y).toBeLessThanOrEqual(r.body.zone.height + 0.01);
        }
      }
      const pdf = await raw(staffId, "POST", `${BASE}/v2/preview`, { platform: "TIKTOK", template, sample: "F", format: "pdf" });
      expect(pdf.headers.get("content-type")).toContain("application/pdf");
      expect((await call(ownerId, "POST", `${BASE}/v2/preview`, { platform: "KHAC", template })).status).toBe(400);
    });
  });

  describe("app cũ — shop ĐÃ có mẫu mới", () => {
    it("GET: thấy mẫu mới đổi về khuôn cũ, giữ chiều cao vùng đã đặt", async () => {
      const t = tiktokOf((await call(ownerId, "GET", BASE)).body).template;
      expect(t).toMatchObject({ enabled: true, showSku: true, showVariant: true, showName: false, onePage: true, manualZoneMm: 40 });
      expect(t.note.length).toBeLessThanOrEqual(80);
    });

    it("PUT: cập nhật cả mẫu mới (đúng ô app cũ biết), khối mới giữ nguyên", async () => {
      const template = { enabled: true, showSku: false, showVariant: true, showName: true, note: "Từ app cũ", onePage: false, manualZoneMm: 45 };
      expect((await call(ownerId, "PUT", BASE, { platform: "TIKTOK", template })).status).toBe(200);
      const got = (await call(ownerId, "GET", `${BASE}/v2`)).body.template;
      expect(got.pickTable).toEqual({ on: true, sku: false, variant: true, name: true, location: true });
      expect(got.shopMessage).toBe("Từ app cũ");
      expect([got.itemCount, got.buyerNote]).toEqual([true, true]);
      expect(tiktokOf((await call(ownerId, "GET", BASE)).body).template).toMatchObject(template);

      // App cũ TẮT mẫu → mẫu mới tắt theo: lượt in sau in nguyên phiếu sàn.
      expect((await call(ownerId, "PUT", BASE, { platform: "TIKTOK", template: { ...template, enabled: false } })).status).toBe(200);
      const set = await loadOwnerTemplateSet(ownerId);
      expect(set.defaultTemplate?.enabled).toBe(false);
      expect(tiktokOf((await call(ownerId, "GET", BASE)).body).template.enabled).toBe(false);
    });
  });
});
