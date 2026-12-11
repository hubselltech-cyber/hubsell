// ============================================================
// Câu "sổ của phạm vi này sạch chưa" (ledgerFreshness) sau khi thêm rào "cả sổ còn dòng công thức cũ
// không" — lát 4.3, 12/12/2026. Chạy trên DB dev: so từng ca với CÂU CŨ (viết lại nguyên văn ở dưới)
// để chắc rào không đổi một con số nào.
// Chưa áp migration sổ cái → cả tệp tự BỎ QUA.
// ============================================================

import "./load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { createStockFixture, type StockFixture } from "./fixtures";
import { LEDGER_FORMULA_VERSION } from "../../lib/order-ledger";
import {
  drainLedgerOnce,
  ledgerFreshness,
  ledgerFreshnessSql,
  ledgerScopeSql,
} from "../../services/order-ledger";

const ledgerReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('order_ledger')::text AS r`;
    return r[0]?.r != null;
  } catch {
    return false;
  }
})();
if (!ledgerReady) console.log("[ledger-freshness-db.test] BỎ QUA: DB dev chưa có bảng order_ledger");

type Scope = Parameters<typeof ledgerFreshness>[0];
type Range = Parameters<typeof ledgerFreshness>[1];

/** Câu đếm TRƯỚC 12/12/2026, nguyên văn — làm mốc so. */
async function oldFreshness(scope: Scope, range?: Range) {
  const where = ledgerScopeSql(scope, range, { axis: "created" });
  const v = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  const rows = await prisma.$queryRaw<{ dirty: bigint; stale: bigint }[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM "order_ledger" WHERE ${where} AND "dirtyAt" IS NOT NULL) AS dirty,
      (SELECT count(*) FROM "order_ledger"
        WHERE ${where} AND "dirtyAt" IS NULL AND ("formulaVersion" < ${v} OR "formulaVersion" > ${v})) AS stale
  `);
  return { dirty: Number(rows[0].dirty), staleVersion: Number(rows[0].stale) };
}

describe.skipIf(!ledgerReady)("ledgerFreshness — rào cả sổ không đổi kết quả", () => {
  let a: StockFixture;
  let b: StockFixture;
  let ordersA: string[] = [];
  let orderB = "";
  const scopeA = () => ({ userId: a.userId });
  const scopeB = () => ({ userId: b.userId });
  const drain = async (fx: StockFixture) => {
    for (let i = 0; i < 10; i++) {
      const r = await drainLedgerOnce(100, { scope: { userId: fx.userId } });
      if (r.claimed === 0) break;
    }
  };
  const setVersion = (orderId: string, version: number) =>
    prisma.$executeRaw`UPDATE "order_ledger" SET "formulaVersion" = ${version}::int WHERE "orderId" = ${orderId}`;
  const bothAgree = async (scope: Scope, range?: Range) => {
    const now = await ledgerFreshness(scope, range);
    expect(now).toEqual(await oldFreshness(scope, range));
    return now;
  };

  beforeAll(async () => {
    a = await createStockFixture("fresh-a");
    b = await createStockFixture("fresh-b");
    const pa = await a.createProduct(10);
    ordersA = [await a.createOrder(pa, 1), await a.createOrder(pa, 1), await a.createOrder(pa, 1)];
    orderB = await b.createOrder(await b.createProduct(10), 1);
  }, 120_000);
  afterAll(async () => {
    await a?.cleanup();
    await b?.cleanup();
  }, 120_000);

  it("đơn vừa tạo: dòng nháp bẩn → đếm vào dirty, không tính là công thức cũ", async () => {
    expect(await bothAgree(scopeA())).toEqual({ dirty: 3, staleVersion: 0 });
  });

  it("worker tính xong → sạch cả hai số", async () => {
    await drain(a);
    await drain(b);
    expect(await bothAgree(scopeA())).toEqual({ dirty: 0, staleVersion: 0 });
    expect(await bothAgree(scopeB())).toEqual({ dirty: 0, staleVersion: 0 });
  });

  it("dòng sạch mang phiên bản CŨ HƠN hoặc MỚI HƠN → đếm đúng, chỉ trong phạm vi của mình", async () => {
    await setVersion(ordersA[0], LEDGER_FORMULA_VERSION - 1);
    expect(await bothAgree(scopeA())).toEqual({ dirty: 0, staleVersion: 1 });
    await setVersion(ordersA[1], LEDGER_FORMULA_VERSION + 1);
    expect(await bothAgree(scopeA())).toEqual({ dirty: 0, staleVersion: 2 });
    // Dòng công thức cũ của chủ shop A không làm chủ shop B "chưa sạch".
    expect(await bothAgree(scopeB())).toEqual({ dirty: 0, staleVersion: 0 });
    // Ngược lại: dòng của B không lọt vào số của A.
    await setVersion(orderB, LEDGER_FORMULA_VERSION - 1);
    expect(await bothAgree(scopeA())).toEqual({ dirty: 0, staleVersion: 2 });
    expect(await bothAgree(scopeB())).toEqual({ dirty: 0, staleVersion: 1 });
  });

  it("lọc theo kỳ và theo gian vẫn khớp câu cũ", async () => {
    const day = 86_400_000;
    const inRange = { gte: new Date(Date.now() - day), lte: new Date(Date.now() + day) };
    const outRange = { gte: new Date(Date.now() - 400 * day), lte: new Date(Date.now() - 399 * day) };
    expect((await bothAgree(scopeA(), inRange)).staleVersion).toBe(2);
    expect(await bothAgree(scopeA(), outRange)).toEqual({ dirty: 0, staleVersion: 0 });
    expect((await bothAgree({ userId: a.userId, id: a.channelId })).staleVersion).toBe(2);
    expect(await bothAgree({ userId: a.userId, id: { in: [] } })).toEqual({ dirty: 0, staleVersion: 0 });
  });

  it("dòng công thức cũ đang bẩn → tính là dirty, không tính là công thức cũ", async () => {
    await prisma.$executeRaw`UPDATE "order_ledger" SET "dirtyAt" = now() WHERE "orderId" = ${ordersA[0]}`;
    expect(await bothAgree(scopeA())).toEqual({ dirty: 1, staleVersion: 1 });
  });

  it("câu mới có hai rào EXISTS trên cả sổ đứng trước câu đếm theo phạm vi", async () => {
    const text = ledgerFreshnessSql(scopeA()).sql.replace(/\s+/g, " ");
    expect(text).toMatch(/CASE WHEN EXISTS \(SELECT 1 FROM "order_ledger" WHERE "dirtyAt" IS NULL AND "formulaVersion" < \?::int\) OR EXISTS \(SELECT 1 FROM "order_ledger" WHERE "dirtyAt" IS NULL AND "formulaVersion" > \?::int\) THEN/);
    expect(text).toMatch(/ELSE 0 END AS stale/);
  });
});
