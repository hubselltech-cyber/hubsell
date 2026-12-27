// ============================================================
// CỔNG CÔNG BẰNG THEO SHOP qua HTTP thật (lát 2, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Dựng một app Express nhỏ trên cổng ngẫu nhiên: bước "đăng nhập" giả chỉ gán chủ shop từ tiêu đề
// x-owner (đúng thứ requireAuth làm trước khi gọi cổng), rồi tới cổng, rồi tới handler chạy chậm có
// đếm số lượt đang chạy cùng lúc. Không chạm database.
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";

import { createGate, type GateLimits } from "../../lib/request-gate";
import { scoreboard } from "../../lib/request-scoreboard";
import { createGateMiddleware } from "../request-gate";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LIMITS: GateLimits = { perOwner: 2, hq: 1, global: 6, waitMs: 5_000, maxQueue: 30 };

interface Rig {
  url: string;
  /** Số lượt handler chậm đang chạy cùng lúc, cao nhất từng thấy, theo chủ shop. */
  peak: Record<string, number>;
  gate: ReturnType<typeof createGate>;
  /** Số lượt handler chậm đã bắt đầu chạy. */
  handled: () => number;
  logs: string[];
  close: () => Promise<void>;
}

let rig: Rig | null = null;

async function start(mode: string, limits: GateLimits = LIMITS): Promise<Rig> {
  const gate = createGate(() => limits);
  const logs: string[] = [];
  const app = express();
  const running: Record<string, number> = {};
  const peak: Record<string, number> = {};
  let handled = 0;
  // `?authMs=` giả lập requireAuth đang chờ database (bể kết nối kín chỗ) trước khi tới cổng.
  app.use(async (req, _res, next) => {
    const authMs = Number(req.query.authMs ?? 0);
    if (authMs > 0) await sleep(authMs);
    (req as express.Request & { ownerId?: string }).ownerId = req.header("x-owner") ?? undefined;
    next();
  });
  app.use(createGateMiddleware({ gate, env: { REQUEST_GATE_MODE: mode }, log: (l) => logs.push(l) }));
  const slow: express.RequestHandler = async (req, res) => {
    const owner = req.header("x-owner") ?? "?";
    handled++;
    running[owner] = (running[owner] ?? 0) + 1;
    peak[owner] = Math.max(peak[owner] ?? 0, running[owner]);
    await sleep(Number(req.query.ms ?? 150));
    running[owner]--;
    res.json({ ok: true, owner });
  };
  app.get("/api/finance/analytics", slow);
  app.get("/api/admin/stats", slow);
  app.get("/api/auth/me", (_req, res) => res.json({ ok: true }));
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  rig = {
    url: `http://127.0.0.1:${port}`,
    peak,
    gate,
    handled: () => handled,
    logs,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  return rig;
}

const call = (r: Rig, owner: string, path = "/api/finance/analytics", init: RequestInit = {}) =>
  fetch(`${r.url}${path}`, { ...init, headers: { "x-owner": owner } });

/** Gọi và đo: mã trả về + mili giây. */
async function timed(r: Rig, owner: string, path?: string) {
  const t0 = Date.now();
  const res = await call(r, owner, path);
  const body = (await res.json()) as { code?: string };
  return { status: res.status, ms: Date.now() - t0, body, retryAfter: res.headers.get("retry-after") };
}

afterEach(async () => {
  await rig?.close();
  rig = null;
  scoreboard.drain();
});

describe("tắt (mặc định)", () => {
  it("không giữ ai lại và không đếm gì", async () => {
    const r = await start("");
    scoreboard.drain();
    const all = await Promise.all(Array.from({ length: 6 }, () => timed(r, "A")));
    expect(all.every((x) => x.status === 200)).toBe(true);
    expect(r.peak.A).toBe(6);
    expect(scoreboard.drain().size).toBe(0);
  });
});

describe("bật thật", () => {
  it("shop A bắn 8 báo cáo: chỉ 2 chạy cùng lúc; shop B và việc nhẹ của A không phải chờ theo", async () => {
    const r = await start("on");
    scoreboard.drain();
    const aAll = Promise.all(Array.from({ length: 8 }, () => timed(r, "A")));
    await sleep(40); // A đã chiếm đủ chỗ và có hàng chờ
    const [b, light] = await Promise.all([timed(r, "B"), timed(r, "A", "/api/auth/me")]);
    const a = await aAll;

    expect(a.every((x) => x.status === 200)).toBe(true);
    expect(r.peak.A).toBe(2);
    // 8 lượt × 150 ms, hai lượt một lúc → lượt cuối của A phải đợi ít nhất ba đợt.
    expect(Math.max(...a.map((x) => x.ms))).toBeGreaterThanOrEqual(550);
    // B chạy ngay: xấp xỉ đúng 150 ms của handler, không cộng hàng chờ của A.
    expect(b.status).toBe(200);
    expect(b.ms).toBeLessThan(400);
    // Việc nhẹ của chính A (kiểm đăng nhập) không qua cổng.
    expect(light.status).toBe(200);
    expect(light.ms).toBeLessThan(300);

    const counts = [...scoreboard.drain().values()][0];
    expect(counts.gateHeavy).toBe(9); // 8 của A + 1 của B; lượt nhẹ không tính
    expect(counts.gateQueued).toBe(6); // A: 2 vào ngay, 6 phải chờ
    expect(counts.gateRejected).toBe(0);
    expect(counts.gateWaitMs).toBeGreaterThan(0);
    expect(r.gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });

  it("chờ quá hạn: 503 SERVER_BUSY kèm Retry-After; xong lượt trước thì lượt sau lại vào được", async () => {
    const r = await start("on", { ...LIMITS, perOwner: 1, waitMs: 200 });
    scoreboard.drain();
    const long = timed(r, "A", "/api/finance/analytics?ms=600");
    await sleep(40);
    const refused = await timed(r, "A");
    expect(refused.status).toBe(503);
    expect(refused.body.code).toBe("SERVER_BUSY");
    expect(refused.retryAfter).toBe("5");
    expect(refused.ms).toBeGreaterThanOrEqual(180);
    expect(refused.ms).toBeLessThan(500);
    expect((await long).status).toBe(200);
    expect((await timed(r, "A")).status).toBe(200);
    expect([...scoreboard.drain().values()][0].gateRejected).toBe(1);
    expect(r.gate.snapshot().total).toBe(0);
  });

  it("khách ngắt kết nối khi đang chờ: không chiếm chỗ, người sau vẫn tới lượt", async () => {
    const r = await start("on", { ...LIMITS, perOwner: 1 });
    const first = timed(r, "A", "/api/finance/analytics?ms=300");
    await sleep(40);
    const abort = new AbortController();
    const gone = call(r, "A", "/api/finance/analytics", { signal: abort.signal }).catch((e: Error) => e.name);
    await sleep(40);
    const third = timed(r, "A");
    await sleep(40);
    abort.abort();
    expect(await gone).toBe("AbortError");
    expect((await first).status).toBe(200);
    expect((await third).status).toBe(200);
    expect(r.peak.A).toBe(1);
    await sleep(30);
    expect(r.gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });

  it("trang HQ: mọi tài khoản HQ chung một hàng, mỗi lúc một lượt", async () => {
    const r = await start("on");
    const all = await Promise.all([
      timed(r, "admin1", "/api/admin/stats"),
      timed(r, "admin2", "/api/admin/stats"),
      timed(r, "admin1", "/api/admin/stats"),
    ]);
    expect(all.every((x) => x.status === 200)).toBe(true);
    // Ba lượt 150 ms nối đuôi nhau: lượt chậm nhất ít nhất ~450 ms.
    expect(Math.max(...all.map((x) => x.ms))).toBeGreaterThanOrEqual(400);
    // HQ không dùng chỗ của các shop: shop thường vẫn vào ngay trong lúc HQ đang chạy.
    const [hq, shop] = await Promise.all([timed(r, "admin1", "/api/admin/stats"), timed(r, "S")]);
    expect(hq.status).toBe(200);
    expect(shop.ms).toBeLessThan(400);
  });
});

describe("chạy bóng", () => {
  it("không giữ ai lại, nhưng đếm được lượt lẽ ra phải chờ", async () => {
    const r = await start("shadow");
    scoreboard.drain();
    const all = await Promise.all(Array.from({ length: 6 }, () => timed(r, "A")));
    expect(all.every((x) => x.status === 200)).toBe(true);
    expect(r.peak.A).toBe(6); // đúng như khi tắt: cả 6 chạy cùng lúc
    expect(Math.max(...all.map((x) => x.ms))).toBeLessThan(450);

    const counts = [...scoreboard.drain().values()][0];
    expect(counts.gateHeavy).toBe(6);
    // Lượt thứ 2..6 thấy đã có ≥1 lượt của cùng shop; thứ 3..6 thấy ≥2; … (cộng dồn)
    expect([counts.gateOver1, counts.gateOver2, counts.gateOver3, counts.gateOver4]).toEqual([5, 4, 3, 2]);
    expect(counts.gateBusy4).toBe(2); // lượt thứ 5 và 6 tới khi cả máy đã có ≥4
    expect(counts.gateBusy6).toBe(0);
    expect(counts.gateQueued).toBe(0);
    expect(counts.gateRejected).toBe(0);
    await sleep(30);
    expect(r.gate.snapshot().total).toBe(0);
  });
});

// 27/12/2026, production: một shop mở app lúc máy đang nghẽn, app tự ngắt 6 request ở giây 5,3 khi requireAuth
// còn chờ database. Phản hồi đã đóng TRƯỚC khi request tới cổng, nên sự kiện "close" không bao giờ tới nữa.
// Bản chạy bóng cũ vẫn tính các lượt đó là "đang chạy" cho tới khi web khởi động lại: 13h có 761 / 761 lượt
// nặng bị đếm là chạm trần cả máy (docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.4).
describe("khách ngắt kết nối khi requireAuth còn chờ database (tới cổng thì phản hồi đã đóng)", () => {
  async function abortDuringAuth(r: Rig, owner: string, count: number): Promise<void> {
    const abort = new AbortController();
    const gone = Array.from({ length: count }, () =>
      call(r, owner, "/api/finance/analytics?authMs=150", { signal: abort.signal }).catch((e: Error) => e.name)
    );
    await sleep(50);
    abort.abort();
    expect(await Promise.all(gone)).toEqual(Array.from({ length: count }, () => "AbortError"));
    await sleep(350); // bước đăng nhập giả xong, request đã tới cổng, handler (nếu chạy) đã xong
  }

  it("chạy bóng: không tính là đang chạy, không đếm; handler vẫn chạy như khi chưa có cổng", async () => {
    const r = await start("shadow");
    scoreboard.drain();
    await abortDuringAuth(r, "A", 5);
    expect(r.gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
    expect(scoreboard.drain().size).toBe(0);
    expect(r.handled()).toBe(5); // chạy bóng không được đổi hành vi

    // Lượt kế của cùng shop phải thấy cổng trống.
    expect((await timed(r, "A")).status).toBe(200);
    const counts = [...scoreboard.drain().values()][0];
    expect(counts.gateHeavy).toBe(1);
    expect(counts.gateOver1 ?? 0).toBe(0);
  });

  it("bật thật: không chiếm chỗ, không xếp hàng, không đếm là từ chối, không chạy handler", async () => {
    const r = await start("on", { ...LIMITS, perOwner: 1, waitMs: 200 });
    const long = timed(r, "A", "/api/finance/analytics?ms=600"); // giữ chỗ duy nhất của A
    await sleep(40);
    scoreboard.drain();
    await abortDuringAuth(r, "A", 3);
    expect(r.gate.snapshot()).toEqual({ total: 1, running: { A: 1 }, queued: {} });
    expect(scoreboard.drain().size).toBe(0);
    expect(r.handled()).toBe(1); // chỉ lượt dài
    expect((await long).status).toBe(200);
    await sleep(30);
    expect(r.gate.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
  });
});
