// ============================================================
// LÀN WEBHOOK (lát 1, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md) — trên DB dev thật.
//
// Dựng lại đúng tình huống production 26/12/2026: báo cáo của khách chiếm HẾT bể kết nối chính.
//   · Một giao dịch mở trên bể chính lúc đó phải thất bại P2028 sau 2 giây — đây chính là cái webhook
//     gặp trước khi có làn riêng, và là bằng chứng bể chính đã kín thật (không có nó thì ca dưới vô nghĩa).
//   · Cùng lúc, recordOrderEvent (đi làn riêng) vẫn ghi được webhook_events + xếp việc, dưới 1,5 giây.
// ============================================================
import { vi } from "vitest";

// Phải đặt TRƯỚC khi lib/prisma được nạp: cỡ làn đọc một lần lúc khởi động.
vi.hoisted(() => {
  process.env.INGEST_DB_POOL = "2";
});

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveDatabaseUrl } from "../../lib/db-url";
import { ingestLaneEnabled, prisma, prismaIngest } from "../../lib/prisma";
import { startQueue, stopQueue } from "../../lib/queue";
import { orderEventKey, recordOrderEvent } from "../webhook-inbox";

const SHOP_ID = `lane-test-${Date.now()}`;
const ORDER_ID = `LANE-${Date.now()}`;
const job = { source: "TIKTOK" as const, shopId: SHOP_ID, orderId: ORDER_ID };

async function cleanup() {
  await prisma.$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'evt.order' AND singleton_key = $1`, orderEventKey(job));
  await prisma.webhookEvent.deleteMany({ where: { shopId: SHOP_ID } });
}

beforeAll(async () => {
  expect(await startQueue("web"), "hàng đợi không khởi động — DB dev đã áp migration queue_foundation chưa?").toBe(true);
});

afterAll(async () => {
  await cleanup();
  await stopQueue(5000);
  if (ingestLaneEnabled) await prismaIngest.$disconnect();
});

describe("làn webhook", () => {
  it("bật bằng INGEST_DB_POOL: là một PrismaClient khác bể chính", () => {
    expect(ingestLaneEnabled).toBe(true);
    expect(prismaIngest).not.toBe(prisma);
  });

  it("bể chính kín chỗ: giao dịch trên bể chính P2028, webhook đi làn riêng vẫn ghi được", async () => {
    const mainPool = Number(new URL(resolveDatabaseUrl()!).searchParams.get("connection_limit"));
    expect(mainPool).toBeGreaterThan(0);
    // Chiếm đúng bằng số kết nối của bể chính, mỗi câu ngủ 4 giây.
    const hogs = Array.from({ length: mainPool }, () => prisma.$queryRaw`SELECT pg_sleep(4)::text`.catch(() => undefined));
    await new Promise((r) => setTimeout(r, 400));

    const onMain = prisma.$transaction(async (tx) => tx.$queryRaw`SELECT 1`).then(
      () => "ok",
      (err: { code?: string }) => err.code
    );
    const started = Date.now();
    const result = await recordOrderEvent({
      ...job,
      eventType: "ORDER_STATUS_CHANGE",
      rawBody: JSON.stringify({ ...job, at: started }),
      payload: { ...job, at: started },
    });
    const elapsed = Date.now() - started;

    expect(result).toEqual({ duplicate: false, queued: true });
    expect(elapsed, `webhook mất ${elapsed} ms trong lúc bể chính kín`).toBeLessThan(1500);
    expect(await onMain, "bể chính lẽ ra phải kín — test không dựng được tình huống").toBe("P2028");
    await Promise.all(hogs);

    const rows = await prisma.webhookEvent.count({ where: { shopId: SHOP_ID, entityId: ORDER_ID } });
    expect(rows).toBe(1);
    const queued = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'evt.order' AND singleton_key = $1`,
      orderEventKey(job)
    );
    expect(queued[0].n).toBe(1);
  });
});
