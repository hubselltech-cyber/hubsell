// ============================================================
// GIỚI HẠN THỜI GIAN CÂU LỆNH trên làn của Packing (lát S4, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — trên DB dev thật.
// Tệp riêng vì giới hạn đọc một lần lúc nạp lib/prisma: đặt chung với packing-lane-db.test.ts thì các câu "ngủ" dùng để
// chiếm làn ở đó sẽ bị hủy sớm.
// ⚠️ Test này nối THẲNG Postgres ở máy. Trên production kết nối đi qua bộ gộp của Supabase — chưa kiểm tham số `options`
// có qua được không; phải thử ở đó trước khi dựa vào giới hạn này.
// ============================================================
import { vi } from "vitest";

vi.hoisted(() => {
  process.env.PACKING_DB_POOL = "2";
  process.env.PACKING_STATEMENT_TIMEOUT_MS = "800";
});

import "../../../integrations/__tests__/load-env";
import { afterAll, describe, expect, it } from "vitest";

import { packingLaneEnabled, prisma, prismaPacking } from "../../../lib/prisma";

afterAll(async () => {
  if (packingLaneEnabled) await prismaPacking.$disconnect();
});

const timed = async <T>(p: Promise<T>): Promise<{ ms: number; value?: T; code?: string }> => {
  const t = Date.now();
  try {
    return { value: await p, ms: Date.now() - t };
  } catch (err) {
    return { code: (err as { code?: string }).code ?? "lỗi", ms: Date.now() - t };
  }
};

describe("làn Packing có giới hạn thời gian câu lệnh", () => {
  it("câu chạy quá hạn trên làn Packing bị database hủy; bể chính không bị giới hạn", async () => {
    const onLane = await timed(prismaPacking.$queryRaw`SELECT pg_sleep(3)::text`);
    expect(onLane.value, "câu 3 giây lẽ ra phải bị hủy ở 0,8 giây").toBeUndefined();
    expect(onLane.ms).toBeLessThan(2_000);
    expect(onLane.ms).toBeGreaterThanOrEqual(700);
    // Câu ngắn trên làn vẫn chạy; câu dài trên bể chính của Hubsell không bị đụng tới.
    expect((await timed(prismaPacking.$queryRaw`SELECT 1 AS ok`)).code).toBeUndefined();
    const onMain = await timed(prisma.$queryRaw`SELECT pg_sleep(1.2)::text`);
    expect(onMain.code).toBeUndefined();
    expect(onMain.ms).toBeGreaterThanOrEqual(1_100);
  }, 20_000);
});
