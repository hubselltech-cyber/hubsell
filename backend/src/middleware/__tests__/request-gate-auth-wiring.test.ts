// ============================================================
// CỔNG ĐƯỢC GỌI ĐÚNG CHỖ: `requireAuth` THẬT → cổng của tiến trình (lát 2, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// request-gate-http.test.ts thử cổng với bước đăng nhập giả. Tệp này thử chỗ nối thật: token thật qua
// `requireAuth` thật (database giả), rồi tới đúng đối tượng cổng mà production dùng, đọc đúng biến môi trường
// REQUEST_GATE_MODE của tiến trình. Bắt lỗi kiểu "quên gọi cổng", "lấy nhầm khóa", "đọc nhầm đường dẫn".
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

import { scoreboard } from "../../lib/request-scoreboard";
import { requireAuth, signToken } from "../auth";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Chủ shop A, nhân viên của A, chủ shop B. */
const USERS: Record<string, { role: string; ownerId: string | null }> = {
  ownerA: { role: "ADMIN", ownerId: null },
  staffA: { role: "SALES", ownerId: "ownerA" },
  ownerB: { role: "ADMIN", ownerId: null },
};

let server: Server;
let url = "";
const running: Record<string, number> = {};
const peak: Record<string, number> = {};

beforeAll(async () => {
  db.userFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const u = USERS[where.id];
    return u
      ? { id: where.id, email: `${where.id}@test.local`, role: u.role, ownerId: u.ownerId, isPlatformAdmin: false, permissions: [], lastActiveAt: new Date(), deletedAt: null }
      : null;
  });
  db.staffFindMany.mockResolvedValue([]);
  const app = express();
  const slow: express.RequestHandler = async (req, res) => {
    const owner = (req as express.Request & { ownerId?: string }).ownerId ?? "?";
    running[owner] = (running[owner] ?? 0) + 1;
    peak[owner] = Math.max(peak[owner] ?? 0, running[owner]);
    await sleep(120);
    running[owner]--;
    res.json({ ok: true });
  };
  app.use("/api/finance", requireAuth, slow);
  app.use("/api/auth", requireAuth, (_req, res) => res.json({ ok: true }));
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

afterEach(() => {
  delete process.env.REQUEST_GATE_MODE;
  for (const k of Object.keys(peak)) delete peak[k];
  scoreboard.drain();
});

const call = async (userId: string, path = "/api/finance/analytics?range=30d") => {
  const t0 = Date.now();
  const res = await fetch(`${url}${path}`, { headers: { authorization: `Bearer ${signToken(userId)}` } });
  await res.text();
  return { status: res.status, ms: Date.now() - t0 };
};

describe("requireAuth → cổng của tiến trình", () => {
  it("không đặt REQUEST_GATE_MODE: y như trước khi có cổng", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => call("ownerA")));
    expect(all.every((x) => x.status === 200)).toBe(true);
    expect(peak.ownerA).toBe(5);
    expect(scoreboard.drain().size).toBe(0);
  });

  it("on: chủ shop và nhân viên của shop đó CHUNG một hàng (2 lượt một lúc); shop khác không chờ theo", async () => {
    process.env.REQUEST_GATE_MODE = "on";
    const mine = Promise.all([call("ownerA"), call("staffA"), call("ownerA"), call("staffA"), call("ownerA"), call("staffA")]);
    await sleep(40);
    const [other, light] = await Promise.all([call("ownerB"), call("ownerA", "/api/auth/me")]);
    const all = await mine;
    expect(all.every((x) => x.status === 200)).toBe(true);
    // Khóa của cổng là CHỦ SHOP: sáu lượt của chủ + nhân viên dồn về một hàng, mỗi lúc hai lượt.
    expect(peak.ownerA).toBe(2);
    expect(other.status).toBe(200);
    expect(other.ms).toBeLessThan(330);
    expect(light.status).toBe(200);
    expect(light.ms).toBeLessThan(300);
    const counts = [...scoreboard.drain().values()][0];
    expect(counts.gateHeavy).toBe(7); // đường dẫn có ?tham-số vẫn được nhận đúng lớp; lượt /api/auth/me không tính
    expect(counts.gateQueued).toBe(4);
  });

  it("shadow: đếm nhưng không giữ ai lại", async () => {
    process.env.REQUEST_GATE_MODE = "shadow";
    const all = await Promise.all(Array.from({ length: 5 }, () => call("ownerA")));
    expect(all.every((x) => x.status === 200)).toBe(true);
    expect(peak.ownerA).toBe(5);
    const counts = [...scoreboard.drain().values()][0];
    expect(counts.gateHeavy).toBe(5);
    expect(counts.gateOver2).toBe(3);
    expect(counts.gateQueued).toBe(0);
  });

  it("token sai vẫn 401 và không tới cổng", async () => {
    process.env.REQUEST_GATE_MODE = "on";
    const res = await fetch(`${url}/api/finance/analytics`, { headers: { authorization: "Bearer sai" } });
    expect(res.status).toBe(401);
    expect(scoreboard.drain().size).toBe(0);
  });
});
