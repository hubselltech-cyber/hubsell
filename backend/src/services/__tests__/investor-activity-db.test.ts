// Chạy trên database dev: hai câu đi chỉ mục phải ra ĐÚNG kết quả của câu ghép cả bảng mà chúng thay.
import "../../integrations/__tests__/load-env";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { countOwnersWithOrders, ownersActiveByMonth } from "../investor-activity";

const utcMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 1));

afterAll(() => prisma.$disconnect());

describe("investor-activity", () => {
  it("số chủ shop có đơn khớp câu ghép cả bảng", async () => {
    const [old] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(DISTINCT c."userId")::int AS n FROM "Order" o JOIN "Channel" c ON c.id = o."channelId"`;
    expect(await countOwnersWithOrders()).toBe(old.n);
  });

  it("chủ shop có đơn theo tháng khớp câu ghép cả bảng, kể cả đơn sát biên tháng", async () => {
    const now = new Date();
    const at = (back: number) => utcMonth(now.getUTCFullYear(), now.getUTCMonth() - back);
    const months = Array.from({ length: 12 }, (_, i) => at(11 - i));
    const rows = await prisma.$queryRaw<{ userId: string; m: string }[]>`
      SELECT DISTINCT c."userId" AS "userId", to_char(o."createdAt", 'YYYY-MM') AS m
      FROM "Order" o JOIN "Channel" c ON c.id = o."channelId"
      WHERE o."createdAt" >= ${months[0].toISOString()}::timestamptz AT TIME ZONE 'UTC'
        AND o."createdAt" < ${at(-1).toISOString()}::timestamptz AT TIME ZONE 'UTC'`;
    const expected = rows.map((r) => `${r.userId} ${r.m}`).sort();
    const got = [...(await ownersActiveByMonth(months, at(-1)))]
      .flatMap(([userId, set]) => [...set].map((i) => `${userId} ${months[i].toISOString().slice(0, 7)}`))
      .sort();
    expect(got).toEqual(expected);
  });

  it("không có tháng nào → rỗng", async () => {
    expect((await ownersActiveByMonth([], new Date())).size).toBe(0);
  });
});
