// ============================================================
// MẶT TIỀN CỦA TIẾN TRÌNH (lát S8, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): APP_SURFACE=packing thì tiến trình chỉ phục
// vụ đường của Hubsell Packing + phần lõi; mặc định phục vụ mọi đường như trước.
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";

import { cleanPublicApiBase } from "../../config/products";
import { appSurface, createSurfaceGuard, surfaceAllows } from "../app-surface";

let server: Server | null = null;
let reached: string[] = [];

async function start(env: NodeJS.ProcessEnv): Promise<string> {
  const app = express();
  reached = [];
  app.use(createSurfaceGuard(env));
  app.use((req, res) => {
    reached.push(req.path);
    res.json({ ok: true });
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe("appSurface", () => {
  it("mặc định là mọi đường; chỉ đúng chữ packing mới thu hẹp", () => {
    expect(appSurface({})).toBe("all");
    expect(appSurface({ APP_SURFACE: "" })).toBe("all");
    expect(appSurface({ APP_SURFACE: "all" })).toBe("all");
    expect(appSurface({ APP_SURFACE: " Packing " })).toBe("packing");
    expect(appSurface({ APP_SURFACE: "hubsell" })).toBe("all");
  });
});

describe("surfaceAllows", () => {
  it("mặt tiền packing: đường của Packing + phần lõi; không có đường của Hubsell, webhook, HQ", () => {
    for (const p of ["/api/pack-videos", "/api/pack-videos/match?code=X", "/api/auth/me", "/api/auth/login", "/api/subscription/me", "/api/notifications", "/api/staff", "/api/support-requests/mine", "/health"]) {
      expect(surfaceAllows("packing", p), p).toBe(true);
    }
    for (const p of ["/api/orders", "/api/orders/packing/scan", "/api/finance/cash-flow", "/api/channels", "/api/webhooks/shopee", "/api/admin/health", "/api/quang-cao/shopee"]) {
      expect(surfaceAllows("packing", p), p).toBe(false);
    }
  });

  it("mặt tiền mặc định: mọi đường", () => {
    for (const p of ["/api/orders", "/api/pack-videos", "/api/webhooks/shopee", "/bat-ky"]) expect(surfaceAllows("all", p)).toBe(true);
  });
});

describe("qua HTTP", () => {
  it("APP_SURFACE=packing: đường ngoài mặt tiền nhận 404 và không tới lớp sau", async () => {
    const url = await start({ APP_SURFACE: "packing" });
    expect((await fetch(`${url}/api/pack-videos/hours`)).status).toBe(200);
    expect((await fetch(`${url}/api/auth/me`)).status).toBe(200);
    expect((await fetch(`${url}/health`)).status).toBe(200);
    const blocked = await fetch(`${url}/api/orders?page=1`);
    expect(blocked.status).toBe(404);
    expect(await blocked.json()).toMatchObject({ code: "WRONG_SURFACE" });
    expect((await fetch(`${url}/api/webhooks/tiktok`, { method: "POST" })).status).toBe(404);
    expect(reached).toEqual(["/api/pack-videos/hours", "/api/auth/me", "/health"]);
  });

  it("không đặt biến: mọi đường đi qua như trước lát này", async () => {
    const url = await start({});
    for (const p of ["/api/orders", "/api/pack-videos", "/api/webhooks/shopee", "/api/admin/users"]) {
      expect((await fetch(`${url}${p}`)).status, p).toBe(200);
    }
  });
});

describe("địa chỉ API công khai của sản phẩm", () => {
  it("chỉ nhận https + tên miền hubsell.vn, không kèm đường dẫn / tham số / tài khoản", () => {
    expect(cleanPublicApiBase("https://packing-api.hubsell.vn")).toBe("https://packing-api.hubsell.vn");
    expect(cleanPublicApiBase(" https://packing-api.hubsell.vn/ ")).toBe("https://packing-api.hubsell.vn");
    expect(cleanPublicApiBase("https://HUBSELL.vn")).toBe("https://hubsell.vn");
    for (const bad of [
      "",
      undefined,
      null,
      "http://packing-api.hubsell.vn",
      "https://hubsell.vn.evil.com",
      "https://evilhubsell.vn",
      "https://packing-api.hubsell.vn/api",
      "https://packing-api.hubsell.vn?x=1",
      "https://u:p@packing-api.hubsell.vn",
      "https://hubsell-backend-sg.onrender.com",
      "không phải địa chỉ",
    ]) {
      expect(cleanPublicApiBase(bad as string), String(bad)).toBeNull();
    }
  });
});
