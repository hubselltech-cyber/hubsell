// ============================================================
// NGÂN SÁCH KẾT NỐI GẮN VÀO PRISMA THẬT (lát C4 + C5, lib/db-budget-prisma.ts) — DB dev, chỉ đọc (SELECT / pg_sleep).
//
// Phải giữ:
//   (1) HÀNG RÀO NÂNG PRISMA: điểm chặn nhận ra câu trong giao dịch (trường nội bộ `__internalParams.transaction`).
//       Đỏ ở đây = KHÔNG được bật `on`: câu trong giao dịch sẽ bị xếp hàng sau chính giao dịch của nó.
//   (2) bản bọc trả kết quả y như bản gốc cho câu của model, câu SQL tay, giao dịch hai dạng;
//   (3) chạy bóng không làm chậm; bật thật giữ đúng trần và shop khác không chờ theo;
//   (4) giao dịch trong ngữ cảnh trần 1 không tự khóa.
// ============================================================
import "../../integrations/__tests__/load-env";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDbBudget, type DbBudget, type DbBudgetMode } from "../db-budget";
import { isInTransaction, wrapWithDbBudget } from "../db-budget-prisma";
import { laneDatabaseUrl } from "../db-url";
import { runInRequestContext } from "../request-context";

let base: PrismaClient;
let wrapped: PrismaClient;
let mode: DbBudgetMode = "off";
let perShop = 2;
let budget: DbBudget;
/** Mỗi câu đi qua điểm chặn: có ngữ cảnh không, có trong giao dịch không. */
const seen: { ctx: string | null; inTx: boolean }[] = [];

const A = { ownerKey: "budget_test_A", path: "/api/test/a" };
const B = { ownerKey: "budget_test_B", path: "/api/test/b" };
const ms = async (fn: () => Promise<unknown>) => {
  const t = Date.now();
  await fn();
  return Date.now() - t;
};
const nap = (c: PrismaClient, sec: number) => c.$queryRaw`SELECT pg_sleep(${sec}::float8)::text AS s`;

beforeAll(async () => {
  // Bể riêng 5 kết nối như bể chính của production, không dùng chung với bể của các test khác.
  base = new PrismaClient({ log: [], datasourceUrl: laneDatabaseUrl(5) });
  budget = createDbBudget({ mode: () => mode, perShop: () => perShop, waitMs: 10_000, now: Date.now });
  const spying: DbBudget = {
    ...budget,
    run(ctx, inTx, exec) {
      seen.push({ ctx: ctx?.ownerKey ?? null, inTx });
      return budget.run(ctx, inTx, exec);
    },
  };
  wrapped = wrapWithDbBudget(base, spying);
  await base.$queryRaw`SELECT 1`;
});

afterAll(async () => {
  await base.$disconnect();
});

describe("HÀNG RÀO NÂNG PRISMA — nhận ra câu trong giao dịch", () => {
  it("câu thường: không; giao dịch dạng callback và dạng mảng: có", async () => {
    seen.length = 0;
    await wrapped.user.findFirst({ select: { id: true } });
    await wrapped.$queryRaw`SELECT 1 AS x`;
    await wrapped.$transaction(async (tx) => {
      await tx.user.findFirst({ select: { id: true } });
      await tx.$queryRaw`SELECT 2 AS x`;
    });
    await wrapped.$transaction([wrapped.user.findFirst({ select: { id: true } }), wrapped.$queryRaw`SELECT 3 AS x`]);
    expect(seen.map((s) => s.inTx)).toEqual([false, false, true, true, true, true]);
    expect(isInTransaction(undefined)).toBe(false);
    expect(isInTransaction({})).toBe(false);
  });
});

describe("bản bọc cho kết quả như bản gốc", () => {
  it("câu của model, câu SQL tay, hai dạng giao dịch", async () => {
    mode = "shadow";
    const viaBase = await base.servicePlan.findMany({ orderBy: { code: "asc" }, take: 3, select: { id: true, code: true } });
    const viaWrapped = await runInRequestContext(A, () =>
      wrapped.servicePlan.findMany({ orderBy: { code: "asc" }, take: 3, select: { id: true, code: true } })
    );
    expect(viaWrapped).toEqual(viaBase);
    const raw = await runInRequestContext(A, () => wrapped.$queryRaw<{ n: number }[]>`SELECT 41 + 1 AS n`);
    expect(raw).toEqual([{ n: 42 }]);
    const inTx = await runInRequestContext(A, () =>
      wrapped.$transaction(async (tx) => (await tx.$queryRaw<{ n: number }[]>`SELECT 7 AS n`)[0].n)
    );
    expect(inTx).toBe(7);
    const batch = await runInRequestContext(A, () =>
      wrapped.$transaction([wrapped.$queryRaw<{ n: number }[]>`SELECT 1 AS n`, wrapped.$queryRaw<{ n: number }[]>`SELECT 2 AS n`])
    );
    expect(batch.map((r) => r[0].n)).toEqual([1, 2]);
    mode = "off";
  });

  it("ngữ cảnh shop tới được điểm chặn; ngoài request thì không có", async () => {
    mode = "shadow";
    seen.length = 0;
    await runInRequestContext(A, async () => {
      await new Promise((r) => setTimeout(r, 5));
      await wrapped.$queryRaw`SELECT 1`;
    });
    await wrapped.$queryRaw`SELECT 1`;
    expect(seen).toEqual([
      { ctx: A.ownerKey, inTx: false },
      { ctx: null, inTx: false },
    ]);
    mode = "off";
  });
});

describe("chạy bóng và bật thật trên database thật", () => {
  const sixNaps = () => runInRequestContext(A, () => Promise.all(Array.from({ length: 6 }, () => nap(wrapped, 0.25))));

  it("chạy bóng: 6 câu 0,25 giây vẫn chạy 5 cái một lượt như không có ngân sách (hai đợt)", async () => {
    mode = "shadow";
    budget.drainLine();
    const t = await ms(sixNaps);
    expect(t).toBeGreaterThanOrEqual(480);
    expect(t).toBeLessThan(740); // ba đợt (trần 2) sẽ là ≥ 750
    expect(budget.drainLine()).toContain("một shop nhiều nhất 6");
    mode = "off";
  });

  it("bật thật trần 2: 6 câu chạy ba đợt; trong lúc đó shop khác KHÔNG chờ theo", async () => {
    mode = "on";
    perShop = 2;
    const t = await ms(sixNaps);
    expect(t).toBeGreaterThanOrEqual(740);
    expect(t).toBeLessThan(1_400);

    // Shop A dồn 12 câu 0,25 giây; 60 mili giây sau shop B gửi một câu nhẹ.
    const a = runInRequestContext(A, () => Promise.all(Array.from({ length: 12 }, () => nap(wrapped, 0.25))));
    await new Promise((r) => setTimeout(r, 60));
    const tB = await ms(() => runInRequestContext(B, () => wrapped.$queryRaw`SELECT 1`));
    expect(tB).toBeLessThan(150);
    await a;
    expect(budget.snapshot()).toEqual({ total: 0, running: {}, queued: {} });
    mode = "off";
  });

  it("KHÔNG có ngân sách thì shop B chờ sau hàng của shop A (đúng sự cố 30/12) — để chắc phép thử trên có nghĩa", async () => {
    mode = "off";
    const a = runInRequestContext(A, () => Promise.all(Array.from({ length: 12 }, () => nap(wrapped, 0.25))));
    await new Promise((r) => setTimeout(r, 60));
    const tB = await ms(() => runInRequestContext(B, () => wrapped.$queryRaw`SELECT 1`));
    expect(tB).toBeGreaterThan(300);
    await a;
  });

  it("giao dịch trong ngữ cảnh trần 1 không tự khóa, kể cả khi shop đang có câu khác chạy", async () => {
    mode = "on";
    perShop = 1;
    const t = await ms(() =>
      runInRequestContext(A, async () => {
        const slow = nap(wrapped, 0.2);
        const r = await wrapped.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1`;
          return (await tx.$queryRaw<{ n: number }[]>`SELECT 5 AS n`)[0].n;
        });
        expect(r).toBe(5);
        await slow;
      })
    );
    expect(t).toBeLessThan(2_000);
    perShop = 2;
    mode = "off";
  });
});
