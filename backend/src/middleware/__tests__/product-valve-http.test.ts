// ============================================================
// VAN TỔNG CỦA SẢN PHẨM qua HTTP thật (lát S5, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
// Van đứng TRƯỚC bước xác thực: lượt bị chặn không được chạm bước xác thực (không tốn database).
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";

import { productBudget } from "../../config/products";
import { createProductValve, productValve } from "../product-gate";

let server: Server | null = null;
let authRuns = 0;

async function start(valve: string): Promise<string> {
  const app = express();
  authRuns = 0;
  const auth: express.RequestHandler = (_req, _res, next) => {
    authRuns++;
    next();
  };
  app.use("/api/pack-videos", createProductValve("packing", { env: { PACKING_VALVE: valve }, random: () => 0 }), auth, (req, res) =>
    res.json({ ok: true, path: req.path })
  );
  app.get("/api/orders", (_req, res) => res.json({ ok: true }));
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe("van tổng", () => {
  it("trạng thái đọc từ công tắc của sản phẩm; trống / lạ = mở", () => {
    expect(productBudget("packing").valveEnv).toBe("PACKING_VALVE");
    expect(productValve("packing", {})).toBe("open");
    expect(productValve("packing", { PACKING_VALVE: " ReadOnly " })).toBe("readonly");
    expect(productValve("packing", { PACKING_VALVE: "busy" })).toBe("busy");
    expect(productValve("packing", { PACKING_VALVE: "off" })).toBe("open");
  });

  it("mở: mọi thứ đi qua", async () => {
    const url = await start("");
    expect((await fetch(`${url}/api/pack-videos`, { method: "POST" })).status).toBe(200);
    expect((await fetch(`${url}/api/pack-videos/match?code=X`)).status).toBe(200);
  });

  it("readonly: không nhận video MỚI (hai đường mở video), việc đang dở và việc xem vẫn chạy", async () => {
    const url = await start("readonly");
    for (const path of ["/api/pack-videos", "/api/pack-videos/", "/api/pack-videos/v2"]) {
      const res = await fetch(`${url}${path}`, { method: "POST" });
      expect(res.status, path).toBe(503);
      expect(await res.json()).toMatchObject({ code: "PRODUCT_PAUSED" });
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(60);
    }
    expect(authRuns, "lượt bị van chặn không được tới bước xác thực").toBe(0);
    for (const [method, path] of [
      ["POST", "/api/pack-videos/abc123/complete"],
      ["POST", "/api/pack-videos/v2/complete"],
      ["POST", "/api/pack-videos/session"],
      ["GET", "/api/pack-videos"],
      ["GET", "/api/pack-videos/match?code=X"],
      ["GET", "/api/pack-videos/abc123/url"],
    ] as const) {
      expect((await fetch(`${url}${path}`, { method })).status, `${method} ${path}`).toBe(200);
    }
  });

  it("busy: mọi request của sản phẩm nhận 503, không tới bước xác thực; đường của Hubsell không dính", async () => {
    const url = await start("busy");
    for (const [method, path] of [["GET", "/api/pack-videos"], ["POST", "/api/pack-videos/v2/complete"], ["GET", "/api/pack-videos/hours"]] as const) {
      const res = await fetch(`${url}${path}`, { method });
      expect(res.status, path).toBe(503);
      expect(res.headers.get("retry-after")).toBe("60");
    }
    expect(authRuns).toBe(0);
    expect((await fetch(`${url}/api/orders`)).status).toBe(200);
  });
});
