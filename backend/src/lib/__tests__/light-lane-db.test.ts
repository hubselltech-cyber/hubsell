// ============================================================
// LÀN NHẸ BẬT (tầng C, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md) — trên DB dev thật.
//
// Dựng lại đúng cảnh hai cú nghẽn 28/12/2026: báo cáo chiếm HẾT bể chính trong nhiều giây.
//   · Chốt đăng nhập + chốt "đã nối gian" của shop khác vẫn xong trong dưới 1,5 giây (trước đây chờ theo báo cáo).
//   · Làn tự bảo vệ: câu chạy quá 5 giây trên làn bị database cắt; làn kín chỗ thì sau 3 giây việc rơi về bể chính.
// Tệp đối chứng light-lane-off-db.test.ts chạy đúng kịch bản đầu với làn TẮT và phải CHẬM — không có nó thì ca ở đây
// xanh cũng không chứng minh được gì.
// ============================================================
import { vi } from "vitest";

// Phải đặt TRƯỚC khi lib/prisma-light được nạp: cỡ làn đọc một lần lúc khởi động.
vi.hoisted(() => {
  process.env.LIGHT_DB_POOL = "2";
  delete process.env.LIGHT_DB_STATEMENT_TIMEOUT_MS;
  delete process.env.REQUEST_GATE_MODE;
});

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { LIGHT_POOL_TIMEOUT_SEC, LIGHT_STATEMENT_TIMEOUT_MS } from "../db-url";
import { lightFallbackReason, lightLaneEnabled, onLightLane, probeLightLane } from "../light-lane";
import { prisma } from "../prisma";
import { prismaLightOrNull } from "../prisma-light";
import { hogMainPool, makeShop, me, ping, sleep, startAuthServer } from "./light-lane-helpers";

let shop: Awaited<ReturnType<typeof makeShop>>;
let server: Awaited<ReturnType<typeof startAuthServer>>;

beforeAll(async () => {
  shop = await makeShop("lane-on");
  server = await startAuthServer();
  // Mở sẵn kết nối của hai bể để ca đo thời gian không tính lúc bắt tay.
  await prisma.$queryRaw`SELECT 1`;
  await onLightLane("warmup", (db) => db.$queryRaw`SELECT 1`);
});

afterAll(async () => {
  await server.close();
  await shop.cleanup();
  await prismaLightOrNull?.$disconnect();
  await prisma.$disconnect();
});

describe("làn nhẹ bật", () => {
  it("LIGHT_DB_POOL=2: có bể riêng, giới hạn mỗi câu đúng 5 giây ở phía database", async () => {
    expect(lightLaneEnabled).toBe(true);
    expect(prismaLightOrNull).not.toBeNull();
    const line = await probeLightLane();
    expect(line).toContain("Làn nhẹ BẬT: bể riêng 2 kết nối");
    expect(line).toContain("đang là 5s");
    const onMain = await prisma.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    expect(onMain[0].statement_timeout, "giới hạn câu chỉ được áp cho làn, không lan sang bể chính").not.toBe("5s");
  });

  it("bể chính kín chỗ 4 giây: chốt đăng nhập của chủ shop và của nhân viên vẫn xong dưới 1,5 giây", async () => {
    const hogs = hogMainPool(4);
    await sleep(400);
    const blockedOnMain = prisma.$queryRaw`SELECT 1`.then(() => Date.now());
    const t0 = Date.now();

    const [owner, staff] = await Promise.all([ping(server.url, shop.ownerId), ping(server.url, shop.staffId)]);
    expect(owner.status).toBe(200);
    expect(owner.body.ownerId).toBe(shop.ownerId);
    expect(owner.body.allowed).toBeNull();
    expect(staff.status).toBe(200);
    expect(staff.body.ownerId, "nhân viên chung dữ liệu với chủ shop").toBe(shop.ownerId);
    expect(staff.body.allowed, "phạm vi gian của nhân viên phải đọc được qua làn").toHaveLength(1);
    expect(owner.ms, `chủ shop mất ${owner.ms} ms trong lúc bể chính kín`).toBeLessThan(1500);
    expect(staff.ms, `nhân viên mất ${staff.ms} ms trong lúc bể chính kín`).toBeLessThan(1500);

    const mainWaited = (await blockedOnMain) - t0;
    expect(mainWaited, "bể chính lẽ ra phải kín — test không dựng được tình huống").toBeGreaterThan(2500);
    await Promise.all(hogs);
  }, 20_000);

  it("GET /api/auth/me (chủ shop chưa đồng ý quay video, và nhân viên) cũng không chờ bể chính", async () => {
    // Người đang dùng app luôn có trạng thái gói trong bộ đệm của tiến trình (60 giây, sau đó trả số cũ và tính lại ở
    // nền — plan-state-stale-db.test.ts). Gọi một lượt trước để có bộ đệm đó, như một phiên đang mở.
    expect((await me(server.url, shop.ownerId)).status).toBe(200);
    expect((await me(server.url, shop.staffId)).status).toBe(200);

    const hogs = hogMainPool(4);
    await sleep(400);
    const [owner, staff] = await Promise.all([me(server.url, shop.ownerId), me(server.url, shop.staffId)]);
    expect(owner.status).toBe(200);
    expect(owner.body.user?.id).toBe(shop.ownerId);
    expect(owner.body.hasChannels).toBe(true);
    expect(owner.body.user?.features, "cờ tính năng phải đọc được, không rơi vào nhánh 'hỏng thì đóng'").toBeTruthy();
    expect(staff.status).toBe(200);
    expect(staff.body.user?.id).toBe(shop.staffId);
    expect(owner.ms, `chủ shop: /me mất ${owner.ms} ms trong lúc bể chính kín`).toBeLessThan(1500);
    expect(staff.ms, `nhân viên: /me mất ${staff.ms} ms trong lúc bể chính kín`).toBeLessThan(1500);
    await Promise.all(hogs);
  }, 20_000);

  it("câu chạy quá 5 giây trên làn bị database cắt, rồi việc được chạy lại trên bể chính", async () => {
    const seen: string[] = [];
    const t0 = Date.now();
    const out = await onLightLane("test.slow", async (db) => {
      const which = db === prisma ? "main" : "light";
      seen.push(which);
      if (which === "light") await db.$queryRaw`SELECT pg_sleep(8)::text`;
      return which;
    });
    const ms = Date.now() - t0;
    expect(out).toBe("main");
    expect(seen).toEqual(["light", "main"]);
    expect(ms, `bị cắt sau ${ms} ms`).toBeGreaterThan(LIGHT_STATEMENT_TIMEOUT_MS - 300);
    expect(ms).toBeLessThan(LIGHT_STATEMENT_TIMEOUT_MS + 1500);
  }, 20_000);

  it("lỗi câu bị cắt của Prisma được nhận ra là 'timeout'", async () => {
    const err = await prismaLightOrNull!.$queryRaw`SELECT pg_sleep(8)::text`.then(
      () => null,
      (e: unknown) => e
    );
    expect(err).not.toBeNull();
    expect(lightFallbackReason(err)).toBe("timeout");
  }, 20_000);

  it("làn kín chỗ: sau 3 giây chờ, chốt đăng nhập rơi về bể chính và vẫn trả đúng", async () => {
    // Hai câu ngủ 4,5 giây chiếm cả hai kết nối của làn (dưới mức 5 giây bị cắt).
    const laneHogs = [0, 1].map(() => prismaLightOrNull!.$queryRaw`SELECT pg_sleep(4.5)::text`.catch(() => undefined));
    await sleep(300);
    const r = await ping(server.url, shop.ownerId);
    expect(r.status).toBe(200);
    expect(r.body.ownerId).toBe(shop.ownerId);
    expect(r.ms, `mất ${r.ms} ms`).toBeGreaterThan(LIGHT_POOL_TIMEOUT_SEC * 1000 - 400);
    // Câu đọc tài khoản rơi về bể chính ở giây thứ 3; câu "đã nối gian chưa" sau đó lại thử làn và được chỗ khi hai
    // câu ngủ xong (~giây 4,2). Trần 6 giây = không được phép chờ trọn hai lần hạn của làn.
    expect(r.ms, "không được chờ lâu hơn hạn của làn cho mỗi câu").toBeLessThan(LIGHT_POOL_TIMEOUT_SEC * 2000);
    await Promise.all(laneHogs);
  }, 20_000);
});
