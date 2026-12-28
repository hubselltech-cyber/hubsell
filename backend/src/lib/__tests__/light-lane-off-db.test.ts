// ============================================================
// ĐỐI CHỨNG: làn nhẹ TẮT (không đặt LIGHT_DB_POOL) — trên DB dev thật.
//
// Cùng kịch bản với ca đầu của light-lane-db.test.ts: báo cáo chiếm hết bể chính 4 giây. Không có làn thì chốt đăng
// nhập phải chờ báo cáo xong — đúng cái production gặp 28/12/2026. Tệp này giữ cho tệp kia có nghĩa: nếu một ngày
// ca dưới đây chạy nhanh, tức test không còn dựng được cảnh nghẽn và ca "bật làn" xanh là xanh giả.
// ============================================================
import { vi } from "vitest";

vi.hoisted(() => {
  delete process.env.LIGHT_DB_POOL;
  delete process.env.REQUEST_GATE_MODE;
});

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lightLaneEnabled } from "../light-lane";
import { prisma } from "../prisma";
import { hogMainPool, makeShop, ping, sleep, startAuthServer } from "./light-lane-helpers";

let shop: Awaited<ReturnType<typeof makeShop>>;
let server: Awaited<ReturnType<typeof startAuthServer>>;

beforeAll(async () => {
  shop = await makeShop("lane-off");
  server = await startAuthServer();
  await prisma.$queryRaw`SELECT 1`;
});

afterAll(async () => {
  await server.close();
  await shop.cleanup();
  await prisma.$disconnect();
});

describe("làn nhẹ tắt (đối chứng)", () => {
  it("bể chính kín chỗ 4 giây: chốt đăng nhập chờ theo báo cáo, hơn 2,5 giây", async () => {
    expect(lightLaneEnabled).toBe(false);
    const hogs = hogMainPool(4);
    await sleep(400);
    const r = await ping(server.url, shop.ownerId);
    expect(r.status).toBe(200);
    expect(r.ms, `chỉ mất ${r.ms} ms — bể chính không kín, test không dựng được cảnh nghẽn`).toBeGreaterThan(2500);
    await Promise.all(hogs);
  }, 20_000);
});
