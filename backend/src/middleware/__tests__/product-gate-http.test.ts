// ============================================================
// CỔNG SẢN PHẨM qua HTTP thật (lát S2, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// App Express nhỏ trên cổng ngẫu nhiên: bước "xác thực" giả gán chủ shop từ tiêu đề x-owner, rồi tới cổng sản phẩm,
// rồi tới handler chạy chậm có đếm số lượt đang chạy cùng lúc. Một đường của Hubsell đứng cạnh, KHÔNG qua cổng này.
// Không chạm database.
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";

import { productBudget } from "../../config/products";
import { createGate, type GateLimits } from "../../lib/request-gate";
import { createProductGate, formatProductGateWindow, productGateLimits, productGateMode, retryAfterSec } from "../product-gate";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LIMITS: GateLimits = { perOwner: 2, hq: 1, global: 3, waitMs: 400, maxQueue: 2 };

interface Rig {
  url: string;
  peakOwner: Record<string, number>;
  peakTotal: () => number;
  handled: () => number;
  logs: string[];
  clock: { t: number };
  close: () => Promise<void>;
}
let rig: Rig | null = null;

async function start(mode: string, limits: GateLimits = LIMITS): Promise<Rig> {
  const gate = createGate(() => limits);
  const logs: string[] = [];
  const clock = { t: 0 };
  const app = express();
  const running: Record<string, number> = {};
  const peakOwner: Record<string, number> = {};
  let total = 0;
  let peakTotal = 0;
  let handled = 0;
  app.use((req, _res, next) => {
    (req as express.Request & { ownerId?: string }).ownerId = req.header("x-owner") ?? undefined;
    next();
  });
  const slow: express.RequestHandler = async (req, res) => {
    const owner = req.header("x-owner") ?? "?";
    handled++;
    running[owner] = (running[owner] ?? 0) + 1;
    total++;
    peakOwner[owner] = Math.max(peakOwner[owner] ?? 0, running[owner]);
    peakTotal = Math.max(peakTotal, total);
    await sleep(Number(req.query.ms ?? 150));
    running[owner]--;
    total--;
    res.json({ ok: true });
  };
  app.use(
    "/api/pack-videos",
    createProductGate("packing", {
      limits: () => limits,
      gate,
      env: { PACKING_GATE_MODE: mode },
      log: (l) => logs.push(l),
      now: () => (clock.t ? clock.t : Date.now()),
      random: () => 0.5,
    }),
    slow
  );
  app.get("/api/orders", slow);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  rig = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    peakOwner,
    peakTotal: () => peakTotal,
    handled: () => handled,
    logs,
    clock,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  return rig;
}

const hit = (r: Rig, owner: string | null, path = "/api/pack-videos/match", ms = 150) =>
  fetch(`${r.url}${path}?ms=${ms}`, { headers: owner ? { "x-owner": owner } : {} });

afterEach(async () => {
  await rig?.close();
  rig = null;
});

describe("cấu hình", () => {
  it("chế độ đọc từ biến khai trong ngân sách của sản phẩm; trống / lạ = tắt", () => {
    expect(productBudget("packing").gateModeEnv).toBe("PACKING_GATE_MODE");
    expect(productGateMode("packing", {})).toBe("off");
    expect(productGateMode("packing", { PACKING_GATE_MODE: " Shadow " })).toBe("shadow");
    expect(productGateMode("packing", { PACKING_GATE_MODE: "on" })).toBe("on");
    expect(productGateMode("packing", { PACKING_GATE_MODE: "1" })).toBe("off");
    // Cổng của Hubsell bật không kéo theo cổng của Packing.
    expect(productGateMode("packing", { REQUEST_GATE_MODE: "on" })).toBe("off");
  });

  it("trần lấy từ ngân sách; trần cả sản phẩm phải lớn hơn trần một shop", () => {
    const l = productGateLimits("packing");
    const b = productBudget("packing").gate;
    expect(l).toMatchObject({ perOwner: b.perOwner, global: b.global, waitMs: b.waitMs, maxQueue: b.maxQueue });
    expect(l.global).toBeGreaterThan(l.perOwner);
  });

  it("Retry-After 2–5 giây, có ngẫu nhiên", () => {
    expect(retryAfterSec(() => 0)).toBe(2);
    expect(retryAfterSec(() => 0.999)).toBe(5);
    expect(new Set(Array.from({ length: 200 }, () => retryAfterSec())).size).toBeGreaterThan(1);
  });
});

describe("tắt", () => {
  it("không giữ ai lại, không đếm", async () => {
    const r = await start("");
    const res = await Promise.all(Array.from({ length: 8 }, () => hit(r, "A")));
    expect(res.map((x) => x.status)).toEqual(Array(8).fill(200));
    expect(r.peakOwner.A).toBe(8);
  });
});

describe("bật", () => {
  it("một shop bắn dồn: không bao giờ quá trần của shop; shop khác vẫn vào ngay", async () => {
    const r = await start("on", { ...LIMITS, waitMs: 3_000, maxQueue: 20 });
    const a = Array.from({ length: 6 }, () => hit(r, "A"));
    await sleep(40);
    const t0 = Date.now();
    const b = await hit(r, "B");
    const bMs = Date.now() - t0;
    expect(b.status).toBe(200);
    expect(bMs, `shop B mất ${bMs} ms`).toBeLessThan(450); // 150 ms của handler + chờ tối đa một lượt
    expect((await Promise.all(a)).map((x) => x.status)).toEqual(Array(6).fill(200));
    expect(r.peakOwner.A).toBe(2);
    expect(r.peakTotal()).toBeLessThanOrEqual(3);
  });

  it("cả sản phẩm không bao giờ quá trần chung, dù nhiều shop cùng tới", async () => {
    const r = await start("on", { ...LIMITS, waitMs: 3_000, maxQueue: 20 });
    const all = await Promise.all(["A", "B", "C", "D", "E"].flatMap((o) => [hit(r, o), hit(r, o)]));
    expect(all.map((x) => x.status)).toEqual(Array(10).fill(200));
    expect(r.peakTotal()).toBe(3);
  });

  it("chờ quá hạn → 503 SERVER_BUSY kèm Retry-After; handler không chạy cho lượt bị từ chối", async () => {
    const r = await start("on");
    const first = [hit(r, "A", "/api/pack-videos/match", 900), hit(r, "A", "/api/pack-videos/match", 900)];
    await sleep(40);
    const late = await hit(r, "A");
    expect(late.status).toBe(503);
    expect(late.headers.get("retry-after")).toBe("4"); // random 0,5 → 2 + 2
    expect(await late.json()).toMatchObject({ code: "SERVER_BUSY" });
    await Promise.all(first);
    expect(r.handled()).toBe(2);
  });

  it("hàng chờ của một shop đầy → từ chối ngay, không chờ hết hạn", async () => {
    const r = await start("on", { ...LIMITS, waitMs: 5_000 });
    const running = [hit(r, "A", "/api/pack-videos/match", 700), hit(r, "A", "/api/pack-videos/match", 700)];
    await sleep(40);
    const queued = [hit(r, "A"), hit(r, "A")];
    await sleep(40);
    const t0 = Date.now();
    const over = await hit(r, "A");
    expect(over.status).toBe(503);
    expect(Date.now() - t0).toBeLessThan(300);
    expect((await Promise.all([...running, ...queued])).map((x) => x.status)).toEqual([200, 200, 200, 200]);
  });

  it("Packing kín chỗ thì đường của Hubsell vẫn chạy ngay (cổng này không đứng trước Hubsell)", async () => {
    const r = await start("on", { ...LIMITS, waitMs: 3_000, maxQueue: 20 });
    const flood = Array.from({ length: 9 }, (_, i) => hit(r, `S${i % 3}`, "/api/pack-videos/match", 500));
    await sleep(40);
    const t0 = Date.now();
    const hubsell = await hit(r, "S0", "/api/orders", 50);
    expect(hubsell.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(250);
    await Promise.all(flood);
  });

  it("request không có chủ shop đi thẳng (cổng đứng sau bước xác thực)", async () => {
    const r = await start("on");
    expect((await hit(r, null)).status).toBe(200);
  });
});

describe("chạy bóng", () => {
  it("không giữ ai lại nhưng đếm được lượt lẽ ra phải chờ, ghi một dòng mỗi 10 phút", async () => {
    const r = await start("shadow");
    const res = await Promise.all(Array.from({ length: 5 }, () => hit(r, "A")));
    expect(res.map((x) => x.status)).toEqual(Array(5).fill(200));
    expect(r.peakOwner.A).toBe(5);
    expect(r.logs).toEqual([]);
    // Đồng hồ giả nhảy qua 10 phút: lượt kế tiếp đóng cửa sổ cũ và ghi một dòng.
    r.clock.t = Date.now() + 10 * 60_000 + 1;
    await hit(r, "A");
    expect(r.logs).toHaveLength(1);
    expect(r.logs[0]).toContain("[Cổng packing bóng] 10 phút: 5 lượt");
    expect(r.logs[0]).toContain("tới lúc cùng shop đã đủ 2 lượt đang chạy: 3");
    expect(r.logs[0]).toContain("đỉnh một shop 5");
  });

  it("dòng tổng ở chế độ bật có số chờ và số từ chối", () => {
    const line = formatProductGateWindow(
      "packing",
      { start: 0, seen: 40, overOwner: 6, overGlobal: 2, peakOwner: 4, peakTotal: 8, queued: 5, maxWaitMs: 1234, rejected: 1 },
      "on",
      productGateLimits("packing")
    );
    expect(line).toContain("[Cổng packing] 10 phút: 40 lượt");
    expect(line).toContain("phải chờ 5 lượt (lâu nhất 1.2 giây) · từ chối 1");
  });
});
