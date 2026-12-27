// ============================================================
// LÀN KẾT NỐI CỦA PACKING (lát S2, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — trên DB dev thật.
//
// Hai chiều của "chặn lây":
//   1. Packing chiếm HẾT làn của nó → câu của Hubsell trên bể chính vẫn chạy ngay; Packing thì nhận lỗi hết kết nối
//      sau ~3 giây (hạn chờ ngắn của làn), không dồn 30 giây.
//   2. Hubsell chiếm HẾT bể chính → Packing trên làn riêng vẫn chạy ngay.
// Ca 1 là đúng tình huống bài thử tải 27/12/2026 (mục 16): trước lát này Packing bị dội thì Hubsell chờ tới 18 giây.
// ============================================================
import { vi } from "vitest";

// Phải đặt TRƯỚC khi lib/prisma được nạp: cỡ làn đọc một lần lúc khởi động.
vi.hoisted(() => {
  process.env.PACKING_DB_POOL = "2";
});

import "../../../integrations/__tests__/load-env";
import { afterAll, describe, expect, it } from "vitest";

import { productBudget } from "../../../config/products";
import { resolveDatabaseUrl } from "../../../lib/db-url";
import { packingLaneEnabled, packingLanePool, prisma, prismaPacking } from "../../../lib/prisma";
import { isPoolTimeout } from "../../../lib/request-scoreboard";

afterAll(async () => {
  if (packingLaneEnabled) await prismaPacking.$disconnect();
});

const timed = async <T>(p: Promise<T>): Promise<{ ms: number; value?: T; code?: string }> => {
  const t = Date.now();
  try {
    return { value: await p, ms: Date.now() - t };
  } catch (err) {
    return { code: (err as { code?: string }).code, ms: Date.now() - t };
  }
};

describe("làn Packing", () => {
  it("bật bằng PACKING_DB_POOL: là một PrismaClient khác bể chính, cỡ đúng như đặt", () => {
    expect(packingLaneEnabled).toBe(true);
    expect(prismaPacking).not.toBe(prisma);
    expect(packingLanePool).toBe(2);
  });

  it("Packing kín làn: Hubsell trên bể chính chạy ngay; Packing nhận lỗi hết kết nối sau hạn chờ ngắn", async () => {
    const hogs = Array.from({ length: packingLanePool }, () => prismaPacking.$queryRaw`SELECT pg_sleep(5)::text`.catch(() => undefined));
    await new Promise((r) => setTimeout(r, 300));

    const hubsell = await timed(prisma.$queryRaw`SELECT 1 AS ok`);
    expect(hubsell.code, "câu của Hubsell không được lỗi").toBeUndefined();
    expect(hubsell.ms, `câu của Hubsell mất ${hubsell.ms} ms trong lúc làn Packing kín`).toBeLessThan(500);

    const packing = await timed(prismaPacking.$queryRaw`SELECT 1 AS ok`);
    expect(isPoolTimeout({ code: packing.code }), `Packing lẽ ra phải hết kết nối, nhận: ${packing.code}`).toBe(true);
    const limitMs = productBudget("packing").dbPoolTimeoutSec * 1000;
    expect(packing.ms).toBeGreaterThanOrEqual(limitMs - 300);
    expect(packing.ms, "làn phải báo bận sớm, không chờ 30 giây như bể chính").toBeLessThan(limitMs + 1500);
    await Promise.all(hogs);
  }, 20_000);

  it("Hubsell kín bể chính: Packing trên làn riêng vẫn chạy ngay", async () => {
    const mainPool = Number(new URL(resolveDatabaseUrl()!).searchParams.get("connection_limit"));
    const hogs = Array.from({ length: mainPool }, () => prisma.$queryRaw`SELECT pg_sleep(3)::text`.catch(() => undefined));
    await new Promise((r) => setTimeout(r, 300));
    // Bằng chứng bể chính đã kín thật: một giao dịch trên bể chính hết hạn chờ 2 giây.
    const onMain = timed(prisma.$transaction(async (tx) => tx.$queryRaw`SELECT 1`));
    const packing = await timed(prismaPacking.$queryRaw`SELECT 1 AS ok`);
    expect(packing.code).toBeUndefined();
    expect(packing.ms, `Packing mất ${packing.ms} ms trong lúc bể chính kín`).toBeLessThan(500);
    expect((await onMain).code, "bể chính lẽ ra phải kín — test không dựng được tình huống").toBe("P2028");
    await Promise.all(hogs);
  }, 20_000);
});
