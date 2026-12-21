// ============================================================
// TỶ GIÁ THEO NGÀY (bảng fx_rates) — 21/12/2026
// docs/ADS-TIKTOK-TAI-KHOAN-NGOAI-TE-KHAO-SAT.md mục 4 + 5.2
//
// Dùng để đổi tiền quảng cáo của tài khoản TikTok NGOẠI TỆ sang đồng. Một bảng dùng chung cả hệ thống: mỗi (ngày, loại
// tiền) một dòng, lấy MỘT lần cho mọi khách — số lượt gọi không phụ thuộc số gian.
//
// Nguồn: giá BÁN của Vietcombank theo ngày (người mua ngoại tệ trả giá bán; trang có trả ngày cũ nên tính lại được số
// cũ). Đo 21/12/2026: thứ bảy / chủ nhật trả tỷ giá thứ sáu. Đây là trang của ngân hàng, không phải API có cam kết → mọi
// lỗi đều nuốt: ngày thiếu dòng dùng tỷ giá GẦN NHẤT đã lưu, không bao giờ để về 0.
// Loại tiền Vietcombank không niêm yết: lấy giá tham khảo open.er-api (giá giữa, chỉ có "hôm nay").
// ============================================================

import { fetchReferenceRate } from "../integrations/invoice/input-invoice-reader";
import { dateKey, dateKeyToDbDate, vnDateKey } from "../lib/ads-dates";
import { prisma } from "../lib/prisma";

export const FX_SOURCE_VIETCOMBANK = "vietcombank-sell";
export const FX_SOURCE_REFERENCE = "er-api";

const VIETCOMBANK_URL = "https://www.vietcombank.com.vn/api/exchangerates";
const FETCH_TIMEOUT_MS = 10_000;
/**
 * Tỷ giá HÔM NAY còn đổi trong ngày (Vietcombank cập nhật vài lần) → dòng hôm nay cũ hơn mốc này thì lấy lại. 6 giờ là mặc
 * định tự chọn (cùng số với bộ đệm fetchReferenceRate), không phải số của ngân hàng. Ngày đã qua: lấy một lần là xong.
 */
const TODAY_REFRESH_MS = 6 * 3600_000;
/** Trần số ngày đi lấy trong MỘT lượt gọi (lần đầu tính lại số cũ của một gian có thể thiếu cả tháng) — phần còn lại để lượt sau. */
const MAX_DAYS_PER_CALL = 45;

/** Thân trang Vietcombank → mã tiền → giá bán (đồng cho 1 đơn vị). Thuần — có test. Dòng không có giá bán ("-", 0) bị bỏ. */
export function parseVietcombankRates(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const data = (body as { Data?: unknown })?.Data;
  if (!Array.isArray(data)) return out;
  for (const row of data as { currencyCode?: unknown; sell?: unknown }[]) {
    const code = typeof row?.currencyCode === "string" ? row.currencyCode.trim().toUpperCase() : "";
    const sell = Number(String(row?.sell ?? "").replace(/,/g, ""));
    if (/^[A-Z]{3}$/.test(code) && Number.isFinite(sell) && sell > 0) out.set(code, sell);
  }
  return out;
}

async function fetchVietcombankDay(day: string): Promise<Map<string, number>> {
  try {
    const res = await fetch(`${VIETCOMBANK_URL}?date=${day}`, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return new Map();
    return parseVietcombankRates(await res.json());
  } catch {
    return new Map();
  }
}

/** Lượt lấy đang chạy của từng ngày — nhiều gian đồng bộ cùng lúc chỉ gọi ngân hàng một lần (bộ đệm trong tiến trình, không phải khóa). */
const inflight = new Map<string, Promise<void>>();

async function pullDay(day: string, wanted: readonly string[]): Promise<void> {
  const rates = await fetchVietcombankDay(day);
  const rows = [...rates].map(([currency, rate]) => ({ currency, rate, source: FX_SOURCE_VIETCOMBANK }));
  // Loại tiền ngân hàng không niêm yết (hoặc trang lỗi) mà hôm nay cần: giá tham khảo, chỉ cho ngày hôm nay / hôm qua.
  if (day >= vnDateKey(1)) {
    for (const currency of wanted) {
      if (rates.has(currency)) continue;
      const ref = await fetchReferenceRate(currency);
      if (ref) rows.push({ currency, rate: ref, source: FX_SOURCE_REFERENCE });
    }
  }
  const date = dateKeyToDbDate(day);
  for (const r of rows) {
    await prisma.fxRate.upsert({
      where: { date_currency: { date, currency: r.currency } },
      update: { rate: r.rate, source: r.source, fetchedAt: new Date() },
      create: { date, currency: r.currency, rate: r.rate, source: r.source },
    });
  }
}

/**
 * Bảo đảm bảng có tỷ giá của các ngày `days` cho các loại tiền `currencies` (lấy phần còn thiếu). Không ném lỗi: thiếu thì
 * nơi dùng rơi về tỷ giá gần nhất (rateForDay).
 */
export async function ensureFxRates(currencies: readonly string[], days: readonly string[]): Promise<void> {
  const wanted = [...new Set(currencies.map((c) => c.toUpperCase()).filter((c) => c && c !== "VND"))];
  const today = vnDateKey(0);
  const dayKeys = [...new Set(days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today))];
  if (wanted.length === 0 || dayKeys.length === 0) return;
  try {
    const have = await prisma.fxRate.findMany({
      where: { currency: { in: wanted }, date: { in: dayKeys.map(dateKeyToDbDate) } },
      select: { date: true, currency: true, fetchedAt: true },
    });
    const fresh = new Set<string>();
    for (const r of have) {
      const day = dateKey(r.date);
      if (day === today && Date.now() - r.fetchedAt.getTime() > TODAY_REFRESH_MS) continue;
      fresh.add(`${day}|${r.currency}`);
    }
    const missing = dayKeys.filter((d) => wanted.some((c) => !fresh.has(`${d}|${c}`))).sort().reverse();
    for (const day of missing.slice(0, MAX_DAYS_PER_CALL)) {
      let job = inflight.get(day);
      if (!job) {
        job = pullDay(day, wanted).finally(() => inflight.delete(day));
        inflight.set(day, job);
      }
      await job;
    }
  } catch (err) {
    console.warn(`[Tỷ giá] Không cập nhật được bảng tỷ giá (dùng tỷ giá gần nhất đã lưu): ${(err as Error).message}`);
  }
}

export interface FxDayRate {
  /** YYYY-MM-DD */
  date: string;
  rate: number;
}

/**
 * Tỷ giá dùng cho ngày `day` từ danh sách đã xếp TĂNG theo ngày: dòng gần nhất không sau `day`; `day` sớm hơn mọi dòng thì
 * lấy dòng sớm nhất; danh sách rỗng → null. Thuần — có test.
 */
export function rateForDay(sorted: readonly FxDayRate[], day: string): number | null {
  let pick: number | null = null;
  for (const r of sorted) {
    if (r.date > day) break;
    pick = r.rate;
  }
  return pick ?? sorted[0]?.rate ?? null;
}

/** Tỷ giá đã lưu của một loại tiền quanh khoảng [từ, đến] (kèm dòng gần nhất trước `from` để làm chỗ rơi), xếp tăng theo ngày. */
export async function loadFxRates(currency: string, from: string, to: string): Promise<FxDayRate[]> {
  const cur = currency.toUpperCase();
  const [inRange, before] = await Promise.all([
    prisma.fxRate.findMany({
      where: { currency: cur, date: { gte: dateKeyToDbDate(from), lte: dateKeyToDbDate(to) } },
      orderBy: { date: "asc" },
      select: { date: true, rate: true },
    }),
    prisma.fxRate.findFirst({
      where: { currency: cur, date: { lt: dateKeyToDbDate(from) } },
      orderBy: { date: "desc" },
      select: { date: true, rate: true },
    }),
  ]);
  return [...(before ? [before] : []), ...inRange].map((r) => ({ date: dateKey(r.date), rate: Number(r.rate) }));
}

/** Tỷ giá mới nhất đã lưu của một loại tiền (không sau hôm nay); null = chưa có dòng nào. */
export async function latestFxRate(currency: string): Promise<(FxDayRate & { source: string }) | null> {
  const r = await prisma.fxRate.findFirst({
    where: { currency: currency.toUpperCase(), date: { lte: dateKeyToDbDate(vnDateKey(0)) } },
    orderBy: { date: "desc" },
    select: { date: true, rate: true, source: true },
  });
  return r ? { date: dateKey(r.date), rate: Number(r.rate), source: r.source } : null;
}
