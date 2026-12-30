// ============================================================
// SỐ ĐƠN CỦA KỲ ĐẾM LÀ KẾT QUẢ VIỆC NỀN (lát B3, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17 — 30/12/2026).
//
// Vì sao: mỗi lượt tính trạng thái gói (theo request của khách: `subscription/me`, `auth/me`, mọi route có khóa gói) tự
// đếm đơn trên bảng "Order" — thuê bao đã trả tiền đếm HAI lần (tháng dương lịch + chu kỳ gói). Sáng 30/12/2026 đây là
// câu tốn thời gian database nhiều nhất (205 lượt / 353 giây trong giờ 09h), nằm NGOÀI cổng theo shop và chạy trên bể
// chính 5 kết nối, nên khi đĩa chạm trần thì cả việc kiểm đăng nhập cũng chờ theo. Khuôn K9 của mô hình lớn: lượt đọc
// của khách kéo theo việc tính.
//
// Cách làm: worker đếm lại theo VÉ từng chủ shop (cột `subscriptions.usageNextCountAt` là hạn; nhặt bằng
// FOR UPDATE SKIP LOCKED nên nhiều worker chạy song song vô hại) rồi ghi số + giờ đếm lên dòng thuê bao. Request chỉ
// đọc dòng đó. Đếm bằng ĐÚNG hai định nghĩa sẵn có (cycleOverageFor cho kỳ đã trả tiền, countOrdersSince cho tháng
// dương lịch) nên con số không thể lệch định nghĩa với phiếu phí vượt.
//
// ĐÂY KHÔNG PHẢI "bảng số đếm lưu sẵn" đã cấm ở mục 5 của bản thiết kế: không cộng dồn theo từng lượt ghi đơn (thứ sẽ
// trôi lệch với 6 cửa ghi đơn + xóa gian). Mỗi lần ghi là kết quả của MỘT LƯỢT ĐẾM LẠI TỪ ĐẦU; sai ở lượt này tự hết ở
// lượt sau. Phiếu phí vượt cuối chu kỳ (closeCycleOverage) vẫn đếm thật, không đọc số lưu.
//
// Ba chế độ theo công tắc PLAN_USAGE_MODE (đổi được lúc đang chạy ở HQ → Công tắc vận hành):
//   (trống)  đường cũ — request tự đếm; worker không chạy.
//   shadow   khách vẫn nhận số của đường cũ; worker đếm + ghi; mỗi lượt tính so số lưu với số vừa đếm, in dòng
//            `[Gói bóng] 10 phút`. Dùng để biết số lưu trễ bao nhiêu trước khi chuyển.
//   stored   request chỉ đọc số lưu.
// ============================================================

import { ChannelName, Prisma } from "@prisma/client";

import { prisma } from "../lib/prisma";
import { readSwitch } from "../lib/runtime-switches";
import { cycleOverageFor, vnMonthBounds, vnMonthKey, type CycleOverageRow } from "./plan-overage";

export type PlanUsageMode = "live" | "shadow" | "stored";

/** Chế độ đang chạy. Giá trị lạ = đường cũ. */
export function planUsageMode(env: NodeJS.ProcessEnv = process.env): PlanUsageMode {
  const v = readSwitch("PLAN_USAGE_MODE", env).trim().toLowerCase();
  return v === "shadow" || v === "stored" ? v : "live";
}

const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;

/**
 * Các số của nhịp đếm lại — MẶC ĐỊNH TỰ CHỌN, chưa có nguồn ngoài; đổi ở đây, có test khóa cách tính.
 *   MIN 15 phút   — đường cũ cho số cũ tối đa khoảng 6 phút (bộ đệm 60 giây + 5 phút trả số cũ); mọi luật dựa vào số
 *                   này tính bằng ngày (ân hạn 7 ngày, chuông mỗi mốc một lần), nên 15 phút không đổi quyết định nào.
 *   MAX 24 giờ    — shop còn xa mốc thì mỗi ngày một lượt; khách mở trang Gói dịch vụ thì xin đếm lại (requestUsageRecount).
 *   OVER 60 phút  — kỳ đã vượt trần của gói tính tiền phần vượt: số "tạm tính" trên trang Gói cũ tối đa một giờ.
 *   SPIKE × 10    — ngày sale đơn về nhanh hơn ngày thường; CHƯA có số đo của Hubsell, sau ngày sale 01/01/2027 đọc
 *                   dòng `[Gói bóng]` (cột "khác mốc") rồi chốt lại.
 *   SAFETY 0,5    — đếm lại khi mới đi được nửa quãng tới mốc kế (theo tốc độ đã nhân SPIKE).
 *   LEASE 10 phút — worker chết giữa lượt thì 10 phút sau dòng đó tới hạn lại.
 */
export const USAGE_MIN_INTERVAL_MS = 15 * MIN_MS;
export const USAGE_MAX_INTERVAL_MS = 24 * HOUR_MS;
export const USAGE_OVER_INTERVAL_MS = 60 * MIN_MS;
export const USAGE_SPIKE_FACTOR = 10;
export const USAGE_SAFETY = 0.5;
export const USAGE_LEASE_MS = 10 * MIN_MS;
/**
 * SỐ LƯU QUÁ CŨ thì request không tin nữa mà tự đếm như đường cũ: lâu hơn nhịp thưa nhất (MAX) cộng một giờ dư cho
 * hàng vé. Vì sao phải có (lượt rà độc lập 30/12/2026): worker ngừng nhiều giờ, hoặc công tắc từng bật rồi tắt vài
 * ngày rồi bật lại, thì số lưu thấp hơn số thật rất xa — đọc nó là mở khóa nhầm shop đang vượt trần và đặt lại đồng hồ
 * ân hạn. Có mốc này thì worker chết chỉ làm hệ thống lùi về đúng hành vi cũ, không sai số.
 */
export const USAGE_STALE_MS = USAGE_MAX_INTERVAL_MS + HOUR_MS;
/** Shop chưa có đơn nào trong kỳ nhưng CÒN gian đang nối: đếm lại mỗi giờ (đơn nạp về sau khi nối gian mang ngày của sàn). */
export const USAGE_IDLE_ACTIVE_INTERVAL_MS = 60 * MIN_MS;

/** Số lưu còn dùng được cho request không: đã từng đếm và chưa quá USAGE_STALE_MS. */
export function usageIsFresh(countedAt: Date | null, now: Date): boolean {
  return countedAt !== null && now.getTime() - countedAt.getTime() <= USAGE_STALE_MS;
}

/** Các mốc tỷ lệ của trần đơn mà luật gói có phản ứng (chuông 80 %, vượt 100 %, khóa mềm 120 %). */
const MARK_RATIOS = [0.8, 1, 1.2] as const;

/** Date → 'yyyy-MM-dd HH:mm:ss.SSS' UTC cho cột TIMESTAMP(3) không múi giờ (không phụ thuộc múi giờ phiên database). */
function ts(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

/**
 * ĐƠN TÍNH VÀO TRẦN theo mốc thời gian — MỘT định nghĩa cho kỳ tháng dương lịch (dùng thử / chưa có kỳ trả tiền):
 * mọi gian TRÊN SÀN của chủ shop, kể cả đơn hủy; đơn bán tại quầy (gian OFFLINE) không tính (anh Trung chốt 11/11/2026).
 * Kỳ đã trả tiền đếm bằng cycleOverageFor (cùng luật, viết trong câu của phiếu phí vượt).
 */
export function countOrdersSince(ownerId: string, since: Date): Promise<number> {
  return prisma.order.count({
    where: {
      channel: { userId: ownerId, channelName: { not: ChannelName.OFFLINE } },
      createdAt: { gte: since },
    },
  });
}

/** Khóa kỳ đếm của một chu kỳ gói — cùng chuỗi mà cột `quotaMonth` đang dùng. */
export function cycleUsageKey(cycleStart: Date): string {
  return `c:${cycleStart.toISOString().slice(0, 16)}`;
}

export interface UsagePeriod {
  /** Khóa kỳ đếm: "c:<đầu chu kỳ>" (kỳ đã trả tiền) hoặc "yyyy-MM" (tháng dương lịch giờ Việt Nam). */
  key: string;
  start: Date;
  end: Date;
  /** Chu kỳ gói đang chạy (hai đầu, trần, đơn giá — chưa có số đơn); null = đang đếm theo tháng dương lịch. */
  cycle: CycleOverageRow | null;
}

/** Kỳ tháng dương lịch (giờ Việt Nam) chứa `now`. */
export function monthUsagePeriod(now: Date): UsagePeriod {
  const key = vnMonthKey(now);
  const { start, end } = vnMonthBounds(key);
  return { key, start, end, cycle: null };
}

/** Kỳ đếm ứng với một chu kỳ gói. */
export function cycleUsagePeriod(cycle: CycleOverageRow): UsagePeriod {
  return { key: cycleUsageKey(cycle.cycleStart), start: cycle.cycleStart, end: cycle.cycleEnd, cycle };
}

export interface UsageColumns {
  usageOrders: number | null;
  usageKey: string | null;
  usageCountedAt: Date | null;
}

export interface StoredUsage {
  orders: number;
  countedAt: Date;
}

/** Số lưu của ĐÚNG kỳ `key`; null = chưa có, hoặc số lưu thuộc kỳ khác (vừa sang kỳ mới, worker chưa đếm). */
export function storedUsageFor(row: UsageColumns, key: string): StoredUsage | null {
  if (row.usageKey !== key || row.usageOrders == null || !row.usageCountedAt) return null;
  return { orders: row.usageOrders, countedAt: row.usageCountedAt };
}

/**
 * BAO LÂU NỮA ĐẾM LẠI (hàm thuần). Ý: shop còn xa mốc kế thì không cần đếm dày; càng gần mốc càng dày.
 *   · Lượt đếm ĐẦU TIÊN của một kỳ (chưa có lượt trước cùng kỳ): MIN — phải có hai điểm mới thấy được tốc độ gần đây
 *     (vừa nối gian, đơn đang nạp về; vừa sang kỳ mới).
 *   · Chưa có đơn nào: shop còn gian đang nối thì mỗi giờ, không còn gian nào thì MAX.
 *   · Không có trần, hoặc đã qua mốc cuối: MAX.
 *   · Gói tính tiền phần vượt đã vượt trần: OVER (số tạm tính cần mới hơn).
 *   · Còn lại: thời gian tới mốc kế theo tốc độ nhanh nhất đã thấy (trung bình cả kỳ, hoặc từ lượt đếm trước) nhân
 *     SPIKE, lấy SAFETY của quãng đó, kẹp trong [MIN, MAX].
 *   · Không bao giờ quá cuối kỳ: sang kỳ mới là phải đếm lại (số của kỳ cũ hết giá trị).
 */
export function nextCountDelayMs(input: {
  orders: number;
  /** Trần đơn của kỳ; null / 0 = không giới hạn. */
  limit: number | null;
  /** Kỳ đang đếm có tính tiền phần vượt không (vượt trần không khóa). */
  billable: boolean;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
  /** Lượt đếm trước CỦA CÙNG KỲ, nếu có — để thấy tốc độ gần đây. */
  previous?: StoredUsage | null;
  /** Chủ shop còn gian trên sàn đang nối không (mặc định có). */
  hasActiveChannel?: boolean;
}): number {
  const { orders, limit, billable, now } = input;
  const nowMs = now.getTime();
  const untilPeriodEnd = input.periodEnd.getTime() - nowMs;
  const cap = (ms: number) => {
    const bounded = Math.min(Math.max(ms, USAGE_MIN_INTERVAL_MS), USAGE_MAX_INTERVAL_MS);
    // Kỳ đã hết (worker tới trễ) → đếm lại sớm nhất có thể; còn kỳ → không vượt quá cuối kỳ.
    return untilPeriodEnd > 0 ? Math.min(bounded, Math.max(untilPeriodEnd, MIN_MS)) : USAGE_MIN_INTERVAL_MS;
  };
  if (!limit || limit <= 0) return cap(USAGE_MAX_INTERVAL_MS);
  if (!input.previous) return cap(USAGE_MIN_INTERVAL_MS);
  if (orders <= 0) return cap(input.hasActiveChannel === false ? USAGE_MAX_INTERVAL_MS : USAGE_IDLE_ACTIVE_INTERVAL_MS);
  if (billable && orders >= limit) return cap(USAGE_OVER_INTERVAL_MS);

  const nextMark = MARK_RATIOS.map((r) => Math.ceil(r * limit)).find((m) => m > orders);
  if (nextMark === undefined) return cap(USAGE_MAX_INTERVAL_MS);

  const sinceStart = Math.max(nowMs - input.periodStart.getTime(), MIN_MS);
  let rate = orders / sinceStart; // đơn / mili giây, trung bình cả kỳ
  const prev = input.previous;
  if (prev && orders > prev.orders) {
    const gap = nowMs - prev.countedAt.getTime();
    if (gap >= MIN_MS) rate = Math.max(rate, (orders - prev.orders) / gap);
  }
  if (!(rate > 0)) return cap(USAGE_MAX_INTERVAL_MS);
  const eta = (nextMark - orders) / (rate * USAGE_SPIKE_FACTOR);
  return cap(eta * USAGE_SAFETY);
}

export interface RecountTarget extends UsageColumns {
  id: string;
  userId: string;
  isTrial: boolean;
  plan: { maxOrdersPerMonth: number | null; minOrdersPerMonth: number | null };
  /** Chủ shop còn gian trên sàn đang nối không (claimDueUsage điền; bỏ trống = coi như có). */
  hasActiveChannel?: boolean;
  /**
   * Hạn thuê mà claimDueUsage vừa đặt cho dòng này. Có thì lúc ghi kết quả, nếu `usageNextCountAt` KHÔNG còn bằng hạn
   * thuê (ai đó vừa xin đếm lại trong lúc đang đếm — thanh toán, đổi gói) thì giữ nguyên lời xin đó.
   */
  leaseUntil?: Date;
}

export interface RecountResult {
  key: string;
  orders: number;
  countedAt: Date;
  nextCountAt: Date;
  elapsedMs: number;
}

/**
 * ĐẾM LẠI số đơn của kỳ hiện tại cho một thuê bao rồi ghi lên dòng thuê bao. Đây là chỗ DUY NHẤT ghi bốn cột `usage*`.
 * Ghi bằng SQL thẳng để không chạm `updatedAt` (cột đó là "thuê bao đổi lúc nào", không phải "đếm lúc nào").
 * Trần dùng để chọn nhịp: chu kỳ đã trả tiền lấy trần của chu kỳ; còn lại lấy trần của gói (gói tính theo đơn: mức tối
 * thiểu). Trần chỉ ảnh hưởng NHỊP đếm, không ảnh hưởng con số.
 */
export async function recountUsage(target: RecountTarget, now: Date = new Date()): Promise<RecountResult> {
  const startedAt = Date.now();
  // Kỳ đã trả tiền: đếm bằng ĐÚNG câu của phiếu phí vượt (một câu cho cả chu kỳ lẫn số đơn). Lỗi ở đây phải NÉM RA,
  // không được nuốt rồi rơi về tháng dương lịch: làm vậy là ghi số của nhầm kỳ cho khách đang trả tiền (lượt rà độc
  // lập 30/12/2026). Dòng lỗi tự tới hạn lại khi hết hạn thuê.
  const counted = target.isTrial ? null : await cycleOverageFor(target.userId, { at: now });
  const period = counted ? cycleUsagePeriod(counted) : monthUsagePeriod(now);
  const orders = counted ? counted.ordersCounted : await countOrdersSince(target.userId, period.start);

  const limit = period.cycle ? period.cycle.orderCap : (target.plan.minOrdersPerMonth ?? target.plan.maxOrdersPerMonth);
  const delay = nextCountDelayMs({
    orders,
    limit,
    billable: period.cycle !== null,
    periodStart: period.start,
    periodEnd: period.end,
    now,
    previous: storedUsageFor(target, period.key),
    hasActiveChannel: target.hasActiveChannel,
  });
  // Nhịp thưa nhất được rải ±10 % để các shop không dồn về cùng một giờ mỗi ngày (giờ bật công tắc).
  const spread = delay >= USAGE_MAX_INTERVAL_MS ? delay * (0.9 + Math.random() * 0.2) : delay;
  const untilEnd = period.end.getTime() - now.getTime();
  const nextCountAt = new Date(now.getTime() + (untilEnd > 0 ? Math.min(spread, Math.max(untilEnd, MIN_MS)) : spread));
  // Có người xin đếm lại TRONG LÚC đang đếm (hạn không còn bằng hạn thuê) → giữ lời xin, lượt kế đếm lại ngay.
  const nextSql = target.leaseUntil
    ? Prisma.sql`CASE WHEN "usageNextCountAt" IS DISTINCT FROM ${ts(target.leaseUntil)}::timestamp THEN "usageNextCountAt" ELSE ${ts(nextCountAt)}::timestamp END`
    : Prisma.sql`${ts(nextCountAt)}::timestamp`;
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "subscriptions"
    SET "usageOrders" = ${orders}::int,
        "usageKey" = ${period.key},
        "usageCountedAt" = ${ts(now)}::timestamp,
        "usageNextCountAt" = ${nextSql}
    WHERE "id" = ${target.id}
  `);
  return { key: period.key, orders, countedAt: now, nextCountAt, elapsedMs: Date.now() - startedAt };
}

/**
 * NHẶT VÉ: tối đa `limit` thuê bao tới hạn đếm (hạn NULL = chưa từng đếm, đi trước), đẩy hạn của chúng ra LEASE để
 * worker khác không nhặt trùng. Một câu UPDATE … FOR UPDATE SKIP LOCKED — không vòng for qua mọi chủ shop, không khóa
 * trong RAM. Dòng nhặt rồi mà worker chết: hết LEASE tự tới hạn lại.
 * `ownerIds`: chỉ nhặt trong các chủ shop này (test; HQ đếm tay một shop) — bỏ trống = mọi thuê bao.
 */
export async function claimDueUsage(limit: number, now: Date = new Date(), ownerIds?: readonly string[]): Promise<RecountTarget[]> {
  const lease = new Date(now.getTime() + USAGE_LEASE_MS);
  const ownerFilter = ownerIds ? Prisma.sql`AND s."userId" IN (${Prisma.join(ownerIds.length ? [...ownerIds] : [""])})` : Prisma.empty;
  const rows = await prisma.$queryRaw<RecountTarget[]>(Prisma.sql`
    WITH due AS (
      SELECT s."id"
      FROM "subscriptions" s
      WHERE (s."usageNextCountAt" IS NULL OR s."usageNextCountAt" <= ${ts(now)}::timestamp)
        ${ownerFilter}
      ORDER BY s."usageNextCountAt" ASC NULLS FIRST
      LIMIT ${limit}::int
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "subscriptions" s
    SET "usageNextCountAt" = ${ts(lease)}::timestamp
    FROM due, "service_plans" p
    WHERE s."id" = due."id" AND p."id" = s."planId"
    RETURNING s."id", s."userId", s."isTrial", s."usageOrders", s."usageKey", s."usageCountedAt",
      json_build_object('maxOrdersPerMonth', p."maxOrdersPerMonth", 'minOrdersPerMonth', p."minOrdersPerMonth") AS "plan",
      -- Cùng định nghĩa "gian tính vào trần" với countedChannelWhere ở plan-enforcement: gian trên sàn đang nối.
      EXISTS (
        SELECT 1 FROM "Channel" c
        WHERE c."userId" = s."userId" AND c."status" = 'ACTIVE' AND c."channelName" <> 'OFFLINE'
      ) AS "hasActiveChannel"
  `);
  return rows.map((r) => ({ ...r, leaseUntil: lease }));
}

/**
 * XIN ĐẾM LẠI SỚM cho một chủ shop: kéo hạn về bây giờ, worker nhặt ở nhịp kế. Gọi sau các việc làm đổi kỳ / trần
 * (thanh toán, đổi gói — invalidatePlanState) và khi khách mở trang Gói dịch vụ (`minGapMs` để rê qua rê lại không
 * thành đếm dồn). Chế độ đường cũ thì không làm gì. Trả true nếu có dòng được kéo hạn.
 */
export async function requestUsageRecount(ownerId: string, opts: { minGapMs?: number; now?: Date } = {}): Promise<boolean> {
  if (planUsageMode() === "live") return false;
  const now = opts.now ?? new Date();
  const gap = opts.minGapMs ?? 0;
  const notAfter = new Date(now.getTime() - gap);
  const n = await prisma.$executeRaw(Prisma.sql`
    UPDATE "subscriptions"
    SET "usageNextCountAt" = ${ts(now)}::timestamp
    WHERE "userId" = ${ownerId}
      AND ("usageNextCountAt" IS NULL OR "usageNextCountAt" > ${ts(now)}::timestamp)
      AND ("usageCountedAt" IS NULL OR "usageCountedAt" <= ${ts(notAfter)}::timestamp)
  `);
  return n > 0;
}

/** Tình trạng hàng vé — cho dòng log của worker và dấu hiệu sức khỏe: bao nhiêu dòng quá hạn, quá hạn lâu nhất. */
export async function usageBacklog(now: Date = new Date()): Promise<{ due: number; neverCounted: number; oldestOverdueMin: number }> {
  const rows = await prisma.$queryRaw<{ due: number; never: number; oldest: Date | null }[]>(Prisma.sql`
    SELECT
      (count(*) FILTER (WHERE "usageNextCountAt" IS NULL OR "usageNextCountAt" <= ${ts(now)}::timestamp))::int AS "due",
      (count(*) FILTER (WHERE "usageCountedAt" IS NULL))::int AS "never",
      min("usageNextCountAt") FILTER (WHERE "usageNextCountAt" <= ${ts(now)}::timestamp) AS "oldest"
    FROM "subscriptions"
  `);
  const r = rows[0];
  return {
    due: r?.due ?? 0,
    neverCounted: r?.never ?? 0,
    oldestOverdueMin: r?.oldest ? Math.max(0, Math.round((now.getTime() - r.oldest.getTime()) / MIN_MS)) : 0,
  };
}

// ------------------------------------------------------------
// THƯỚC ĐO CHẠY BÓNG — số nằm trong RAM của tiến trình web là chấp nhận được vì đây là số đo (như lib/ingest-meter.ts),
// không phải trạng thái dùng để quyết định.
// ------------------------------------------------------------

/** Mốc của luật gói ứng với một tỷ lệ (0 / 80 / 100 / 120) — chỉ theo tỷ lệ, không xét ân hạn theo ngày. */
export function quotaLevelOf(orders: number, limit: number | null): number {
  if (!limit || limit <= 0) return 0;
  const ratio = orders / limit;
  return ratio >= 1.2 ? 120 : ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0;
}

interface ShadowWindow {
  compared: number;
  missing: number;
  exact: number;
  diffSum: number;
  diffMax: number;
  ageSumMs: number;
  ageMaxMs: number;
  levelMismatch: number;
}

const freshShadow = (): ShadowWindow => ({ compared: 0, missing: 0, exact: 0, diffSum: 0, diffMax: 0, ageSumMs: 0, ageMaxMs: 0, levelMismatch: 0 });

export interface ShadowMeter {
  /** Một lượt tính ở chế độ bóng: `live` = số vừa đếm, `stored` = số lưu của cùng kỳ (null = chưa có). */
  note(sample: { live: number; stored: StoredUsage | null; limit: number | null; now: Date }): void;
  /** Dòng tổng của cửa sổ vừa qua rồi mở cửa sổ mới; null = không có lượt nào. */
  drain(): string | null;
}

export function createShadowMeter(onFirstNote: () => void = () => undefined): ShadowMeter {
  let w = freshShadow();
  let announced = false;
  return {
    note({ live, stored, limit, now }) {
      if (!announced) {
        announced = true;
        onFirstNote();
      }
      if (!stored) {
        w.missing++;
        return;
      }
      w.compared++;
      const diff = Math.abs(live - stored.orders);
      if (diff === 0) w.exact++;
      w.diffSum += diff;
      w.diffMax = Math.max(w.diffMax, diff);
      const age = Math.max(0, now.getTime() - stored.countedAt.getTime());
      w.ageSumMs += age;
      w.ageMaxMs = Math.max(w.ageMaxMs, age);
      if (quotaLevelOf(live, limit) !== quotaLevelOf(stored.orders, limit)) w.levelMismatch++;
    },
    drain() {
      const total = w.compared + w.missing;
      if (total === 0) return null;
      const avg = (sum: number) => (w.compared ? sum / w.compared : 0);
      const line =
        `[Gói bóng] 10 phút: ${total} lượt tính · chưa có số lưu ${w.missing} · so được ${w.compared}` +
        ` · khớp tuyệt đối ${w.exact} · lệch trung bình ${avg(w.diffSum).toFixed(1)} đơn (lớn nhất ${w.diffMax})` +
        ` · tuổi số lưu trung bình ${Math.round(avg(w.ageSumMs) / MIN_MS)} phút (lớn nhất ${Math.round(w.ageMaxMs / MIN_MS)})` +
        ` · KHÁC MỐC ${w.levelMismatch}`;
      w = freshShadow();
      return line;
    },
  };
}

const SHADOW_LOG_WINDOW_MS = 10 * MIN_MS;

/** Thước đo của tiến trình này. Lượt ghi đầu tiên tự bật dòng tổng 10 phút (timer unref, không giữ tiến trình sống). */
export const shadowMeter: ShadowMeter = createShadowMeter(() => {
  setInterval(() => {
    const line = shadowMeter.drain();
    if (line) console.log(line);
  }, SHADOW_LOG_WINDOW_MS).unref();
});
