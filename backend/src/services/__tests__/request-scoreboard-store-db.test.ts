// Bảng điểm tốc độ — phần ghi / đọc database (lát 0, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md), trên DB dev thật.
// Mọi dòng test nằm ở NĂM 2001 và mang mã máy riêng: không lẫn số thật, và câu dọn dòng quá hạn chạy với
// "bây giờ" giả ở 2001 nên không xóa dòng thật nào.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "../../lib/prisma";
import { createScoreboard } from "../../lib/request-scoreboard";
import { SCOREBOARD_TARGETS, flushScoreboard, readScoreboard, vnDay, vnDayStartMs } from "../request-scoreboard-store";

const H = 3_600_000;
const INSTANCE = `test-${Date.now().toString(36)}`;
/** 12:00 trưa 10/01/2001 giờ Việt Nam. */
const NOON = Date.UTC(2001, 0, 10, 5, 0, 0);
/** 23:59 cùng ngày: thẻ chỉ đọc tới "bây giờ", nên đọc ở cuối ngày mới thấy đủ các giờ đã gieo. */
const LATE = NOON + 12 * 3_600_000 - 60_000;

const wipe = () =>
  prisma.$executeRaw`DELETE FROM "request_hourly_stats" WHERE "bucketStart" < '2002-01-01'::timestamp`;

beforeAll(wipe);
afterAll(wipe);

describe("ngày giờ Việt Nam", () => {
  it("00:00 Việt Nam = 17:00 UTC hôm trước", () => {
    expect(vnDay(NOON)).toBe("2001-01-10");
    expect(new Date(vnDayStartMs(NOON)).toISOString()).toBe("2001-01-09T17:00:00.000Z");
    expect(new Date(vnDayStartMs(NOON, 2)).toISOString()).toBe("2001-01-07T17:00:00.000Z");
    // 23:59 Việt Nam vẫn là ngày đó, 00:00 là ngày sau.
    expect(vnDay(vnDayStartMs(NOON) + 24 * H - 1)).toBe("2001-01-10");
    expect(vnDay(vnDayStartMs(NOON) + 24 * H)).toBe("2001-01-11");
  });
});

describe("ghi và đọc", () => {
  it("hai lượt ghi cùng giờ cộng dồn; hai máy cộng lại; ngày tách theo giờ Việt Nam", async () => {
    const board = createScoreboard();
    const day10 = vnDayStartMs(NOON);
    // Ngày 10/01: giờ 09 có 40 request chậm, giờ 13 có 10.
    board.bump("requests", day10 + 9 * H, 1000);
    board.bump("slowRequests", day10 + 9 * H, 30);
    board.bump("poolTimeouts", day10 + 9 * H, 7);
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON })).toBe(1);
    board.bump("slowRequests", day10 + 9 * H, 10);
    board.bump("slowRequests", day10 + 13 * H, 10);
    board.bump("webhookRejected", day10 + 13 * H, 5);
    // 23:30 ngày 09/01 giờ Việt Nam: phải rơi vào ngày 09, không phải ngày 10.
    board.bump("poolTimeouts", day10 - H / 2, 3);
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON })).toBe(3);
    // Máy thứ hai (một lần deploy giữa giờ) ghi cùng giờ 09.
    board.bump("slowRequests", day10 + 9 * H, 2);
    expect(await flushScoreboard({ board, instance: `${INSTANCE}-b`, now: NOON })).toBe(1);
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON })).toBe(0);

    const report = await readScoreboard({ days: 3, now: LATE });
    expect(report.today).toBe("2001-01-10");
    expect(report.targets).toEqual(SCOREBOARD_TARGETS);
    expect(report.days).toEqual([
      { day: "2001-01-10", requests: 1000, slowRequests: 52, poolTimeouts: 7, webhookRejected: 5, peakHourSlow: 42, hours: 2 },
      { day: "2001-01-09", requests: 0, slowRequests: 0, poolTimeouts: 3, webhookRejected: 0, peakHourSlow: 0, hours: 1 },
    ]);
    // Đọc lúc 12:00 thì chưa thấy giờ 13 (không cộng số của tương lai).
    expect((await readScoreboard({ days: 1, now: NOON })).days[0]).toMatchObject({ slowRequests: 42, hours: 1 });
    // Khoảng 1 ngày chỉ lấy hôm nay.
    expect((await readScoreboard({ days: 1, now: LATE })).days.map((d) => d.day)).toEqual(["2001-01-10"]);
  });

  it("số đếm của cổng (lát 2) cũng cộng dồn theo giờ", async () => {
    const board = createScoreboard();
    const hour = vnDayStartMs(NOON) + 3 * H;
    board.bump("gateHeavy", hour, 40);
    board.bump("gateOver2", hour, 7);
    board.bump("gateWaitMs", hour, 12_345);
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON })).toBe(1);
    board.bump("gateHeavy", hour, 2);
    board.bump("gateRejected", hour, 1);
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON })).toBe(1);
    const rows = await prisma.$queryRaw<Record<string, number>[]>`
      SELECT "gateHeavy", "gateOver1", "gateOver2", "gateBusy4", "gateQueued", "gateWaitMs", "gateRejected", "requests"
      FROM "request_hourly_stats"
      WHERE "instance" = ${INSTANCE} AND "bucketStart" = ${new Date(hour).toISOString().slice(0, 23).replace("T", " ")}::timestamp`;
    expect(rows).toEqual([
      { gateHeavy: 42, gateOver1: 0, gateOver2: 7, gateBusy4: 0, gateQueued: 0, gateWaitMs: 12_345, gateRejected: 1, requests: 0 },
    ]);
  });

  it("database lỗi lúc ghi: không ném, số đếm giữ nguyên cho lượt sau", async () => {
    const board = createScoreboard();
    board.bump("poolTimeouts", NOON, 9);
    const broken = {
      $executeRaw: () => Promise.reject(new Error("Timed out fetching a new connection from the connection pool")),
      $queryRaw: () => Promise.resolve([]),
    };
    expect(await flushScoreboard({ board, instance: INSTANCE, now: NOON, db: broken as never })).toBe(0);
    expect(board.drain().get(Math.floor(NOON / H) * H)!.poolTimeouts).toBe(9);
  });
});
