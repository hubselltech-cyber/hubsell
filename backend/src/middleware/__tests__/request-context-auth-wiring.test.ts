// ============================================================
// NGỮ CẢNH REQUEST ĐƯỢC MỞ ĐÚNG CHỖ: `requireAuth` THẬT → handler đọc lại được "request này của shop nào"
// (lib/request-context.ts, lát C4 + C5 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17).
//
// Tầng gọi database chia ngân sách kết nối theo ngữ cảnh này. Sai ở đây thì hoặc không đếm được gì (mất ngữ cảnh sau
// một lần await), hoặc đếm nhầm shop (nhân viên không chung khóa với chủ), hoặc lẫn giữa hai request chạy song song.
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ userFindUnique: vi.fn(), staffFindMany: vi.fn() }));

vi.mock("../../lib/prisma", () => ({
  prisma: {
    user: { findUnique: db.userFindUnique, update: vi.fn().mockResolvedValue({}) },
    staffChannel: { findMany: db.staffFindMany },
  },
}));

import { currentRequestContext } from "../../lib/request-context";
import { requireAuth, signToken } from "../auth";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const USERS: Record<string, { role: string; ownerId: string | null }> = {
  ownerA: { role: "ADMIN", ownerId: null },
  staffA: { role: "SALES", ownerId: "ownerA" },
  ownerB: { role: "ADMIN", ownerId: null },
};

let server: Server;
let url = "";

beforeAll(async () => {
  db.userFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const u = USERS[where.id];
    return u
      ? { id: where.id, email: `${where.id}@test.local`, role: u.role, ownerId: u.ownerId, isPlatformAdmin: false, permissions: [], lastActiveAt: new Date(), deletedAt: null }
      : null;
  });
  db.staffFindMany.mockResolvedValue([]);
  const app = express();
  // Handler đọc ngữ cảnh ở ba thời điểm: ngay lúc vào, sau một lần chờ, và trong một hàm async lồng bên trong.
  const probe: express.RequestHandler = async (req, res) => {
    const atEntry = currentRequestContext();
    await sleep(Number(req.query.ms ?? 20));
    const afterAwait = currentRequestContext();
    const nested = await Promise.all([1, 2].map(async () => (await sleep(5), currentRequestContext())));
    res.json({ atEntry, afterAwait, nested });
  };
  app.get("/api/finance/analytics", requireAuth, probe);
  app.get("/api/orders/:id/journey", requireAuth, probe);
  app.get("/open", (_req, res) => res.json({ ctx: currentRequestContext() ?? null }));
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  delete process.env.REQUEST_GATE_MODE;
  delete process.env.REQUEST_GATE_PER_SHOP;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

type Ctx = { ownerKey: string; path: string };
type Probe = { atEntry: Ctx; afterAwait: Ctx; nested: Ctx[]; ctx?: Ctx | null };

const get = async (path: string, user?: string): Promise<Probe> =>
  (await (await fetch(`${url}${path}`, { headers: user ? { Authorization: `Bearer ${signToken(user)}` } : {} })).json()) as Probe;

describe("requireAuth mở ngữ cảnh request", () => {
  it("chủ shop: khóa = mã chủ shop, đường dẫn không kèm tham số; còn nguyên sau await và trong hàm lồng", async () => {
    const expected = { ownerKey: "ownerA", path: "/api/finance/analytics" };
    const r = await get("/api/finance/analytics?from=2026-12-01&to=2026-12-30", "ownerA");
    expect(r.atEntry).toEqual(expected);
    expect(r.afterAwait).toEqual(expected);
    expect(r.nested).toEqual([expected, expected]);
  });

  it("nhân viên dùng CHUNG khóa với chủ shop", async () => {
    const r = await get("/api/orders/abc123/journey", "staffA");
    expect(r.atEntry).toEqual({ ownerKey: "ownerA", path: "/api/orders/abc123/journey" });
  });

  it("hai shop chạy song song không lẫn ngữ cảnh của nhau", async () => {
    const [a, b] = await Promise.all([get("/api/finance/analytics?ms=60", "ownerA"), get("/api/finance/analytics?ms=10", "ownerB")]);
    expect(a.afterAwait.ownerKey).toBe("ownerA");
    expect(b.afterAwait.ownerKey).toBe("ownerB");
    expect(a.nested.map((c) => c.ownerKey)).toEqual(["ownerA", "ownerA"]);
  });

  it("request phải CHỜ ở cổng theo shop rồi mới chạy vẫn giữ ngữ cảnh", async () => {
    process.env.REQUEST_GATE_MODE = "on";
    process.env.REQUEST_GATE_PER_SHOP = "1";
    const rs = await Promise.all([1, 2, 3].map(() => get("/api/finance/analytics?ms=40", "ownerA")));
    for (const r of rs) expect(r.afterAwait).toEqual({ ownerKey: "ownerA", path: "/api/finance/analytics" });
  });

  it("đường không đăng nhập: không có ngữ cảnh", async () => {
    expect(await get("/open")).toEqual({ ctx: null });
  });
});
