// ============================================================
// BẢNG ĐIỂM TỐC ĐỘ — phần chạm database (26/12/2026, lát 0 của
// docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md). Bộ đếm ở lib/request-scoreboard.ts.
//
//   · flushScoreboard: mỗi phút tiến trình web cộng dồn phần vừa đếm vào request_hourly_stats
//     (một câu, một dòng mỗi giờ × mã máy). Ghi hỏng thì giữ lại, lượt sau ghi tiếp.
//   · readScoreboard: số theo NGÀY giờ Việt Nam cho thẻ HQ "Bảng điểm tốc độ".
//
// Bảng nhỏ (24 dòng / ngày / máy), giữ SCOREBOARD_KEEP_DAYS ngày, tự dọn mỗi giờ.
// ============================================================

import os from "os";
import { Prisma } from "@prisma/client";

import { prisma } from "../lib/prisma";
import { SLOW_REQUEST_MS, scoreboard, type ScoreCounts } from "../lib/request-scoreboard";

type Db = Pick<typeof prisma, "$executeRaw" | "$queryRaw">;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Việt Nam không đổi giờ theo mùa: lệch cố định +7 so với UTC. */
const VN_OFFSET_MS = 7 * HOUR_MS;

/** Nhịp ghi xuống database. */
export const SCOREBOARD_FLUSH_MS = 60_000;
/** Giữ số theo giờ bấy nhiêu ngày (≈ 2.200 dòng mỗi máy). MẶC ĐỊNH TỰ CHỌN: đủ so ba tháng liền. */
export const SCOREBOARD_KEEP_DAYS = 90;

/**
 * Đích nghiệm thu, đặt 11/12/2026 (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.3): lỗi hết kết nối
 * dưới 20 / ngày; request từ 5 giây dưới 30 trong giờ đông nhất của ngày.
 */
export const SCOREBOARD_TARGETS = { poolTimeoutsPerDay: 20, slowPerPeakHour: 30 } as const;

/** Mã máy: Render đặt RENDER_INSTANCE_ID cho từng bản chạy; ở máy dev lấy tên máy. */
export function scoreboardInstance(env: NodeJS.ProcessEnv = process.env): string {
  return ((env.RENDER_INSTANCE_ID ?? "").trim() || os.hostname() || "local").slice(0, 80);
}

/** Cột DateTime của Prisma là `timestamp` không múi giờ, lưu UTC → luôn truyền chuỗi UTC rồi ép kiểu. */
const utcStamp = (ms: number): string => new Date(ms).toISOString().slice(0, 23).replace("T", " ");

let lastPrunedHour = 0;

/**
 * Cộng dồn phần đang đếm vào bảng. Trả số giờ đã ghi (0 = không có gì để ghi).
 * KHÔNG ném: ghi hỏng thì trả phần đã rút về bộ đếm và ghi log một dòng.
 */
export async function flushScoreboard(
  opts: { db?: Db; instance?: string; now?: number; board?: typeof scoreboard } = {}
): Promise<number> {
  const db = opts.db ?? prisma;
  const board = opts.board ?? scoreboard;
  const instance = opts.instance ?? scoreboardInstance();
  const now = opts.now ?? Date.now();
  const taken = board.drain();
  if (taken.size === 0) return 0;
  const hours = [...taken.keys()];
  const col = (field: keyof ScoreCounts) => hours.map((h) => taken.get(h)![field]);
  try {
    await db.$executeRaw`
      INSERT INTO "request_hourly_stats"
        ("bucketStart", "instance", "requests", "slowRequests", "poolTimeouts", "webhookRejected", "updatedAt")
      SELECT t.b, ${instance}, t.r, t.s, t.p, t.w, (now() AT TIME ZONE 'UTC')
      FROM unnest(
        ${hours.map(utcStamp)}::timestamp[],
        ${col("requests")}::int[], ${col("slowRequests")}::int[],
        ${col("poolTimeouts")}::int[], ${col("webhookRejected")}::int[]
      ) AS t(b, r, s, p, w)
      ON CONFLICT ("bucketStart", "instance") DO UPDATE SET
        "requests" = "request_hourly_stats"."requests" + EXCLUDED."requests",
        "slowRequests" = "request_hourly_stats"."slowRequests" + EXCLUDED."slowRequests",
        "poolTimeouts" = "request_hourly_stats"."poolTimeouts" + EXCLUDED."poolTimeouts",
        "webhookRejected" = "request_hourly_stats"."webhookRejected" + EXCLUDED."webhookRejected",
        "updatedAt" = EXCLUDED."updatedAt"`;
  } catch (err) {
    board.restore(taken);
    console.warn("[Bảng điểm] Chưa ghi được số đếm, giữ lại cho lượt sau:", (err as Error).message.split("\n").pop());
    return 0;
  }
  // Dọn dòng quá hạn một lần mỗi giờ (đi qua khóa chính, vài chục dòng).
  const hour = Math.floor(now / HOUR_MS);
  if (hour !== lastPrunedHour) {
    lastPrunedHour = hour;
    await db.$executeRaw`
      DELETE FROM "request_hourly_stats"
      WHERE "bucketStart" < ${utcStamp(now - SCOREBOARD_KEEP_DAYS * DAY_MS)}::timestamp`.catch(() => undefined);
  }
  return hours.length;
}

let timer: NodeJS.Timeout | null = null;

/** Bật nhịp ghi cho tiến trình web. Gọi lại là vô hại. */
export function startScoreboard(): void {
  if (timer) return;
  timer = setInterval(() => void flushScoreboard(), SCOREBOARD_FLUSH_MS);
  timer.unref();
}

export interface ScoreboardDay extends ScoreCounts {
  /** Ngày giờ Việt Nam, dạng YYYY-MM-DD. */
  day: string;
  /** Số request chậm của giờ đông nhất trong ngày. */
  peakHourSlow: number;
  /** Số giờ có số đo trong ngày (dưới 24 = ngày chưa đủ: hôm nay, hoặc ngày đầu bật máy đo). */
  hours: number;
}

export interface ScoreboardReport {
  /** Mới nhất trước. */
  days: ScoreboardDay[];
  targets: typeof SCOREBOARD_TARGETS;
  slowMs: number;
  /** Hôm nay theo giờ Việt Nam. */
  today: string;
}

/** Ngày giờ Việt Nam (YYYY-MM-DD) của một thời điểm. */
export const vnDay = (ms: number): string => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);

/** Thời điểm UTC (mili giây) của 00:00 giờ Việt Nam, lùi `daysBack` ngày so với ngày chứa `ms`. */
export const vnDayStartMs = (ms: number, daysBack = 0): number =>
  Math.floor((ms + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS - daysBack * DAY_MS;

/** Số theo ngày cho thẻ HQ. Đọc tối đa `days` × 24 × số máy dòng theo khóa chính. */
export async function readScoreboard(
  opts: { days?: number; now?: number; db?: Db } = {}
): Promise<ScoreboardReport> {
  const db = opts.db ?? prisma;
  const now = opts.now ?? Date.now();
  const days = Math.min(Math.max(Math.trunc(opts.days ?? 14), 1), SCOREBOARD_KEEP_DAYS);
  const from = utcStamp(vnDayStartMs(now, days - 1));
  const rows = await db.$queryRaw<(ScoreboardDay & { day: string })[]>(Prisma.sql`
    WITH h AS (
      SELECT "bucketStart" AS b,
             sum("requests")::int AS r, sum("slowRequests")::int AS s,
             sum("poolTimeouts")::int AS p, sum("webhookRejected")::int AS w
      FROM "request_hourly_stats"
      WHERE "bucketStart" >= ${from}::timestamp AND "bucketStart" <= ${utcStamp(now)}::timestamp
      GROUP BY "bucketStart"
    )
    SELECT to_char((b + interval '7 hours')::date, 'YYYY-MM-DD') AS "day",
           sum(r)::int AS "requests", sum(s)::int AS "slowRequests",
           sum(p)::int AS "poolTimeouts", sum(w)::int AS "webhookRejected",
           max(s)::int AS "peakHourSlow", count(*)::int AS "hours"
    FROM h
    GROUP BY 1
    ORDER BY 1 DESC`);
  return { days: rows, targets: SCOREBOARD_TARGETS, slowMs: SLOW_REQUEST_MS, today: vnDay(now) };
}
