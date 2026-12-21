// ============================================================
// TIKTOK ADS — TÀI KHOẢN QUẢNG CÁO NGOẠI TỆ: QUY ĐỔI SANG ĐỒNG (21/12/2026)
// docs/ADS-TIKTOK-TAI-KHOAN-NGOAI-TE-KHAO-SAT.md
//
// TikTok báo chi phí / doanh thu / ngân sách theo tiền của TÀI KHOẢN QUẢNG CÁO (đã gặp USD, GBP), kèm trường `currency`.
// Trước đây Hubsell coi mọi số là đồng → 980 USD thành 980 ₫. Luật ở đây:
//   · Loại tiền gắn ở CHIẾN DỊCH (một gian có thể mang chiến dịch đồng lẫn chiến dịch đô khi đổi tài khoản quảng cáo).
//   · Dòng số theo ngày giữ CẢ HAI: expenseOrig / gmvOrig (nguyên tệ) + fxRate, còn expense / broadGmv / directGmv là số
//     ĐỒNG = nguyên tệ × fxRate → mọi mã đang đọc các cột cũ không phải sửa; ROI vẫn đúng tỷ lệ TikTok báo.
//   · Tỷ giá: mặc định giá bán Vietcombank của TỪNG NGÀY tiêu tiền (services/fx-rates.ts); khách có thể tự nhập một tỷ giá
//     cố định. Đổi cài đặt → tính lại mọi ngày từ số nguyên tệ đã lưu, không gọi lại sàn.
//   · PHÍ NẠP (%) khách tự khai (phí đại lý / phí chuyển đổi của thẻ): KHÔNG nằm trong expense — cộng ở hai nơi là tiền thật
//     rời túi: AdSpend (Dòng tiền, Lãi/Lỗ, Tổng quan) và cột Chi phí / Chi phí mỗi đơn / Lãi-lỗ ước tính của Trợ lý. ROI thực,
//     nhận định, luật tự loại video giữ đúng số TikTok — cùng cách với thuế GTGT quảng cáo.
//   · Số tầng sản phẩm / video đọc sống từ sàn (không lưu): nhân MỘT hệ số của cả khoảng xem = Σ expense ÷ Σ expenseOrig
//     đã lưu của gian trong khoảng đó, để tổng tầng video vẫn khớp tầng chiến dịch.
// Tắt gấp: env ADS_TIKTOK_FX_OFF=1 → không xin `currency`, ghi số như trước 21/12 (dòng của chiến dịch ngoại tệ ghi trong
// lúc tắt bị xóa dấu nguyên tệ, bật lại thì lượt đồng bộ kế tự đổi).
// ============================================================

import { Prisma } from "@prisma/client";
import { dateKey, dateKeyToDbDate } from "../../lib/ads-dates";
import { prisma } from "../../lib/prisma";
import { ensureFxRates, latestFxRate, loadFxRates, rateForDay, type FxDayRate } from "../../services/fx-rates";
import { TIKTOK_UNLIMITED_BUDGET_MIN } from "./per-order-billing";

export const BASE_CURRENCY = "VND";
/** Trần phí nạp khách được khai (%) — mặc định tự chọn: bảng giá đại lý công khai cao nhất thấy 25 %. */
export const FX_FEE_MAX_PCT = 30;
/** Số TikTok tự điền cho "không giới hạn ngân sách" ở tài khoản tiền Việt — chiến dịch ngoại tệ đổi ra vượt mức này thì ghi đúng số này. */
const UNLIMITED_BUDGET_VND = 99_999_999_900;

export function tiktokFxDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ADS_TIKTOK_FX_OFF === "1";
}

/** Chuẩn hóa mã tiền sàn trả: rỗng / lạ → "VND" (coi như tiền Việt, đúng cách cũ). */
export function normalizeCurrency(raw: unknown): string {
  const c = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(c) ? c : BASE_CURRENCY;
}

export const isForeignCurrency = (currency: string | null | undefined): boolean => !!currency && currency !== BASE_CURRENCY;

export type FxMode = "auto" | "fixed";
export interface FxConfig {
  mode: FxMode;
  /** Đồng cho 1 đơn vị ngoại tệ; chỉ dùng khi mode = fixed. */
  fixedRate: number | null;
  feePct: number;
}
export const DEFAULT_FX_CONFIG: FxConfig = { mode: "auto", fixedRate: null, feePct: 0 };

/** Cấu hình khách gửi lên → cấu hình hợp lệ, hoặc câu lỗi tiếng Việt. Thuần — có test. */
export function sanitizeFxConfig(raw: { mode?: unknown; fixedRate?: unknown; feePct?: unknown }): FxConfig | string {
  const mode: FxMode | null = raw.mode === "auto" || raw.mode === "fixed" ? raw.mode : null;
  if (!mode) return "Cách lấy tỷ giá không hợp lệ";
  const fee = Number(raw.feePct);
  if (!Number.isFinite(fee) || fee < 0 || fee > FX_FEE_MAX_PCT) return `Phí nạp phải từ 0 đến ${FX_FEE_MAX_PCT}%`;
  const fixed = Number(raw.fixedRate);
  if (mode === "fixed" && !(Number.isFinite(fixed) && fixed > 0 && fixed < 1_000_000_000)) return "Tỷ giá tự nhập phải lớn hơn 0";
  return { mode, fixedRate: mode === "fixed" ? Math.round(fixed * 10_000) / 10_000 : null, feePct: Math.round(fee * 10) / 10 };
}

/** Hệ số cộng phí nạp lên tiền quảng cáo thật trả. */
export const feeFactorOf = (cfg: Pick<FxConfig, "feePct">): number => 1 + cfg.feePct / 100;

/** Tỷ giá (chưa phí) của một ngày theo cấu hình: tự nhập → một số cho mọi ngày; còn lại theo bảng tỷ giá. Thuần — có test. */
export function fxRateOfDay(cfg: FxConfig, rates: readonly FxDayRate[], day: string): number | null {
  if (cfg.mode === "fixed" && cfg.fixedRate && cfg.fixedRate > 0) return cfg.fixedRate;
  return rateForDay(rates, day);
}

/** Ngân sách nguyên tệ → đồng; vượt mức "không giới hạn" thì ghi đúng số TikTok dùng cho tài khoản tiền Việt. Thuần. */
export function budgetToVnd(budgetOrig: number, rate: number): number {
  const v = Math.round(budgetOrig * rate);
  return v >= TIKTOK_UNLIMITED_BUDGET_MIN ? UNLIMITED_BUDGET_VND : v;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
/** Một khoản nguyên tệ → đồng (2 số lẻ như cột Decimal). */
export const toVnd = (orig: number, rate: number): number => round2(orig * rate);

/** Cấu hình tỷ giá của gian theo từng loại tiền (thiếu dòng = mặc định). */
export async function loadFxConfigs(channelId: string): Promise<Map<string, FxConfig>> {
  const rows = await prisma.tiktokAdsFxConfig.findMany({ where: { channelId } });
  return new Map(
    rows.map((r) => [
      r.currency,
      { mode: r.mode === "fixed" ? "fixed" : "auto", fixedRate: r.fixedRate != null ? Number(r.fixedRate) : null, feePct: Number(r.feePct) } as FxConfig,
    ])
  );
}

/** Hàm tra tỷ giá (chưa phí) theo ngày cho MỘT loại tiền của gian, đã bảo đảm bảng tỷ giá có các ngày cần. */
export async function fxRateLookup(cfg: FxConfig, currency: string, days: readonly string[]): Promise<(day: string) => number | null> {
  if (cfg.mode === "fixed" && cfg.fixedRate) return () => cfg.fixedRate;
  const sorted = [...new Set(days)].sort();
  if (sorted.length === 0) return () => null;
  await ensureFxRates([currency], sorted);
  const rates = await loadFxRates(currency, sorted[0], sorted[sorted.length - 1]);
  return (day) => rateForDay(rates, day);
}

// ------------------------------------------------------------
// GHI số nguyên tệ + tỷ giá của các dòng vừa upsert (chung giao dịch với upsertAdsPerfBatch)
// ------------------------------------------------------------

export interface FxPerfOrig {
  adsCampaignId: string;
  /** YYYY-MM-DD */
  date: string;
  expenseOrig: number;
  gmvOrig: number;
  fxRate: number;
}

export async function writeFxPerfOrig(rows: readonly FxPerfOrig[], db: Pick<typeof prisma, "$executeRaw"> = prisma): Promise<void> {
  for (let i = 0; i < rows.length; i += 1000) {
    const part = rows.slice(i, i + 1000);
    await db.$executeRaw`
      UPDATE "AdsCampaignDailyPerf" p
      SET "expenseOrig" = v.e, "gmvOrig" = v.g, "fxRate" = v.r
      FROM unnest(
        ${part.map((r) => r.adsCampaignId)}::text[],
        ${part.map((r) => r.date)}::date[],
        ${part.map((r) => r.expenseOrig)}::numeric[],
        ${part.map((r) => r.gmvOrig)}::numeric[],
        ${part.map((r) => r.fxRate)}::numeric[]
      ) AS v(id, d, e, g, r)
      WHERE p."adsCampaignId" = v.id AND p."date" = v.d`;
  }
}

/** Xóa dấu nguyên tệ của các dòng (đang tắt gấp: cột expense vừa bị ghi lại số nguyên tệ) → bật lại thì được nhận lại và đổi. */
export async function clearFxPerfOrig(adsCampaignIds: readonly string[], from: string, to: string): Promise<void> {
  if (adsCampaignIds.length === 0) return;
  await prisma.adsCampaignDailyPerf.updateMany({
    where: { adsCampaignId: { in: [...adsCampaignIds] }, date: { gte: dateKeyToDbDate(from), lte: dateKeyToDbDate(to) }, expenseOrig: { not: null } },
    data: { expenseOrig: null, gmvOrig: null, fxRate: null },
  });
}

// ------------------------------------------------------------
// TÍNH LẠI từ số nguyên tệ đã lưu (đổi cài đặt, hoặc nhận lại dòng ghi trước khi có quy đổi)
// ------------------------------------------------------------

/** Tỷ giá (chưa phí) áp cho một dòng: tự nhập → số cố định; còn lại → dòng fx_rates gần nhất không sau ngày đó (không có thì dòng sớm nhất). */
const RATE_SQL = Prisma.sql`
  CASE WHEN f."mode" = 'fixed' AND f."fixedRate" > 0 THEN f."fixedRate"
       ELSE COALESCE(
         (SELECT r."rate" FROM "fx_rates" r WHERE r."currency" = c."currency" AND r."date" <= p."date" ORDER BY r."date" DESC LIMIT 1),
         (SELECT r."rate" FROM "fx_rates" r WHERE r."currency" = c."currency" ORDER BY r."date" ASC LIMIT 1))
  END`;

/**
 * Đổi (lại) các dòng số của chiến dịch NGOẠI TỆ của gian từ số nguyên tệ. `onlyPending` = chỉ dòng chưa có tỷ giá (dòng ghi
 * trước khi có quy đổi — cột expense còn chứa số nguyên tệ — được nhận lại ở bước 1). Trả số dòng đã đổi.
 * Không gọi sàn; chỉ gọi ngân hàng cho những ngày bảng tỷ giá còn thiếu.
 */
export async function recomputeTiktokFx(channelId: string, opts: { onlyPending?: boolean } = {}): Promise<number> {
  const campaigns = await prisma.adsCampaign.findMany({
    where: { channelId, currency: { not: BASE_CURRENCY } },
    select: { id: true, currency: true },
  });
  if (campaigns.length === 0) return 0;
  const ids = campaigns.map((c) => c.id);

  // 1. Nhận lại dòng cũ: chiến dịch ngoại tệ mà chưa có số nguyên tệ = cột expense / broadGmv đang chứa số nguyên tệ.
  await prisma.$executeRaw`
    UPDATE "AdsCampaignDailyPerf" p
    SET "expenseOrig" = p."expense", "gmvOrig" = p."broadGmv"
    WHERE p."adsCampaignId" = ANY(${ids}::text[]) AND p."expenseOrig" IS NULL`;

  // 2. Bảng tỷ giá phải có các ngày sắp đổi (gian để "tự nhập" thì không cần).
  const configs = await loadFxConfigs(channelId);
  const autoCurrencies = [...new Set(campaigns.map((c) => c.currency))].filter((cur) => (configs.get(cur) ?? DEFAULT_FX_CONFIG).mode !== "fixed");
  if (autoCurrencies.length > 0) {
    const days = await prisma.adsCampaignDailyPerf.findMany({
      where: { adsCampaignId: { in: ids }, expenseOrig: { not: null }, ...(opts.onlyPending ? { fxRate: null } : {}) },
      select: { date: true },
      distinct: ["date"],
    });
    await ensureFxRates(autoCurrencies, days.map((d) => dateKey(d.date)));
  }

  // 3. Đổi. Dòng chưa tìm được tỷ giá nào (bảng rỗng) để nguyên, lượt sau làm tiếp.
  const pending = opts.onlyPending ? Prisma.sql`AND p."fxRate" IS NULL` : Prisma.empty;
  const changed = await prisma.$executeRaw`
    WITH x AS (
      SELECT p."id", ${RATE_SQL} AS rate
      FROM "AdsCampaignDailyPerf" p
      JOIN "AdsCampaign" c ON c."id" = p."adsCampaignId"
      LEFT JOIN "tiktok_ads_fx_configs" f ON f."channelId" = c."channelId" AND f."currency" = c."currency"
      WHERE p."adsCampaignId" = ANY(${ids}::text[]) AND p."expenseOrig" IS NOT NULL ${pending}
    )
    UPDATE "AdsCampaignDailyPerf" p
    SET "fxRate" = x.rate,
        "expense" = round(p."expenseOrig" * x.rate, 2),
        "broadGmv" = round(COALESCE(p."gmvOrig", 0) * x.rate, 2),
        "directGmv" = round(COALESCE(p."gmvOrig", 0) * x.rate, 2),
        "updatedAt" = now()
    FROM x
    WHERE p."id" = x."id" AND x.rate IS NOT NULL`;

  // 4. Ngân sách (đồng) theo tỷ giá mới nhất.
  if (!opts.onlyPending) {
    const withBudget = await prisma.adsCampaign.findMany({
      where: { id: { in: ids }, budgetOrig: { not: null } },
      select: { id: true, currency: true, budgetOrig: true },
    });
    for (const cur of new Set(withBudget.map((c) => c.currency))) {
      const cfg = configs.get(cur) ?? DEFAULT_FX_CONFIG;
      const rate = cfg.mode === "fixed" && cfg.fixedRate ? cfg.fixedRate : (await latestFxRate(cur))?.rate;
      if (!rate) continue;
      for (const c of withBudget.filter((x) => x.currency === cur)) {
        await prisma.adsCampaign.update({ where: { id: c.id }, data: { budget: budgetToVnd(Number(c.budgetOrig), rate) } });
      }
    }
  }
  return Number(changed);
}

// ------------------------------------------------------------
// AdSpend (tiền quảng cáo cấp gian theo ngày) — nơi phí nạp được cộng
// ------------------------------------------------------------

export interface TiktokPerfDayTotal {
  /** YYYY-MM-DD */
  date: string;
  /** Σ chi phí các chiến dịch trong ngày, chiến dịch ngoại tệ ĐÃ cộng phí nạp. */
  total: number;
  /** Phần của `total` thuộc chiến dịch thu phí theo đơn. */
  inOrder: number;
}

/** Tổng chi phí theo ngày của gian từ số chiến dịch trong DB (có phí nạp); bỏ `from`/`to` = mọi ngày. */
export async function tiktokPerfTotalsByDay(channelId: string, from?: string, to?: string): Promise<TiktokPerfDayTotal[]> {
  const range = from && to ? Prisma.sql`AND p."date" >= ${from}::date AND p."date" <= ${to}::date` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ date: Date; total: unknown; inOrder: unknown }[]>`
    SELECT p."date",
           SUM(p."expense" * k.fee) AS total,
           COALESCE(SUM(p."expense" * k.fee) FILTER (WHERE c."perOrderBilling"), 0) AS "inOrder"
    FROM "AdsCampaign" c
    JOIN "AdsCampaignDailyPerf" p ON p."adsCampaignId" = c."id"
    LEFT JOIN "tiktok_ads_fx_configs" f ON f."channelId" = c."channelId" AND f."currency" = c."currency"
    CROSS JOIN LATERAL (SELECT CASE WHEN c."currency" <> 'VND' THEN 1 + COALESCE(f."feePct", 0) / 100.0 ELSE 1 END AS fee) k
    WHERE c."channelId" = ${channelId} ${range}
    GROUP BY p."date"`;
  return rows.map((r) => ({ date: dateKey(r.date), total: round2(Number(r.total ?? 0)), inOrder: round2(Number(r.inOrder ?? 0)) }));
}

/** Ghi lại AdSpend MỌI ngày đã có dòng của gian theo số chiến dịch hiện tại (sau khi đổi cài đặt tỷ giá / nhận lại dòng cũ). */
export async function rebuildTiktokAdSpend(channelId: string): Promise<number> {
  const totals = await tiktokPerfTotalsByDay(channelId);
  if (totals.length === 0) return 0;
  return Number(
    await prisma.$executeRaw`
      UPDATE "AdSpend" a
      SET "amount" = v.total, "inOrderAmount" = v.in_order, "updatedAt" = now()
      FROM unnest(
        ${totals.map((t) => t.date)}::date[],
        ${totals.map((t) => t.total)}::numeric[],
        ${totals.map((t) => t.inOrder)}::numeric[]
      ) AS v(d, total, in_order)
      WHERE a."channelId" = ${channelId} AND a."date" = v.d AND (a."amount" <> v.total OR a."inOrderAmount" <> v.in_order)`
  );
}

// ------------------------------------------------------------
// Số tầng sản phẩm / video đọc sống từ sàn
// ------------------------------------------------------------

/**
 * Hệ số đổi số nguyên tệ đọc sống từ sàn (tầng sản phẩm / video, không có chiều ngày) sang đồng cho khoảng [from, to]:
 * Σ expense ÷ Σ expenseOrig các dòng đã lưu của gian trong khoảng (tổng tầng video khớp tầng chiến dịch); khoảng chưa có dòng
 * nào → tỷ giá mới nhất / tự nhập. Tiền Việt, đang tắt gấp, hoặc chưa có tỷ giá nào → 1.
 */
export async function liveReportFxRate(channelId: string, currency: string, from: string, to: string): Promise<number> {
  if (!isForeignCurrency(currency) || tiktokFxDisabled()) return 1;
  const sums = await prisma.adsCampaignDailyPerf.aggregate({
    where: {
      adsCampaign: { channelId, currency },
      date: { gte: dateKeyToDbDate(from), lte: dateKeyToDbDate(to) },
      fxRate: { not: null },
      expenseOrig: { gt: 0 },
    },
    _sum: { expense: true, expenseOrig: true },
  });
  const orig = Number(sums._sum.expenseOrig ?? 0);
  if (orig > 0) return Number(sums._sum.expense ?? 0) / orig;
  const cfg = (await loadFxConfigs(channelId)).get(currency) ?? DEFAULT_FX_CONFIG;
  if (cfg.mode === "fixed" && cfg.fixedRate) return cfg.fixedRate;
  return (await latestFxRate(currency))?.rate ?? 1;
}
