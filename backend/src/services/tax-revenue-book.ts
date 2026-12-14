// ============================================================
// SỔ DOANH THU BÁN HÀNG THEO NGÀY — số liệu nền cho sổ kế toán của hộ / cá nhân
// kinh doanh bán trên sàn (14/12/2026, docs/SO-DOANH-THU-HO-KINH-DOANH.md).
//
// Khách muốn bỏ sổ doanh thu viết tay. Hubsell đã có doanh thu tính thuế của
// từng đơn trong sổ cái đơn — ở đây gom theo (NGÀY, GIAN) trong đúng khoảng ngày
// và bộ lọc sàn / gian người xem chọn. Giao diện dựng bảng, tệp Excel và tờ in
// theo mẫu sổ từ kết quả này.
//
// CÙNG tập đơn, CÙNG cơ sở cắt kỳ (declarationBasis) và CÙNG công thức doanh thu
// tính thuế với bảng "Số liệu kê khai kỳ" (services/tax-declaration.ts): tổng sổ
// của một quý = đúng số kê khai của quý đó. Đổi luật ở một nơi thì nơi kia đổi theo
// vì cả hai đọc chung declarationSourceSql (services/order-ledger.ts).
//
// KHÔNG tính thuế phải nộp, KHÔNG gán chỉ tiêu tờ khai (cùng lý do với bảng kê khai).
// ============================================================

import { BUSINESS_TZ_OFFSET_MS, toBusinessDateKey, type DateRangeFilter } from "../lib/date-range";
import type { ChannelScope } from "../lib/channel-filter";
import { prisma } from "../lib/prisma";
import { ensureLedgerFresh, ledgerRevenueBookDaily, type RevenueBookRawRow } from "./order-ledger";
import { HOUSEHOLD_TAX_FREE_THRESHOLD } from "../config/tax-config";
import { declarationBasis, loadDeclarationRows, periodRange, sumRows } from "./tax-declaration";

/** Kỳ dài nhất của một sổ: trọn một năm (366 ngày) — sổ kế toán mở theo năm. */
export const REVENUE_BOOK_MAX_DAYS = 366;

export interface RevenueBookRow {
  /** "yyyy-mm-dd" theo ngày Việt Nam. */
  day: string;
  channelId: string;
  channelName: string;
  shopName: string;
  orderCount: number;
  /** Đơn sàn chưa đối soát trong dòng — số khấu trừ của các đơn này chưa chốt. */
  unsettledCount: number;
  grossRevenue: number;
  sellerVoucher: number;
  refundedAmount: number;
  /** Doanh thu tính thuế = Σ max(0, tiền hàng − giảm giá người bán − hoàn) từng đơn. */
  taxableRevenue: number;
  taxWithheldActual: number;
  taxWithheldEstimated: number;
}

export type RevenueBookTotals = Omit<RevenueBookRow, "day" | "channelId" | "channelName" | "shopName">;

export interface RevenueBookResult {
  /** Hai mốc ngày (giờ Việt Nam) của sổ. */
  range: { from: string; to: string };
  /** Cơ sở xếp ngày: ngày sàn báo giao thành công / ngày tạo đơn (như bảng kê khai). */
  basis: "delivered" | "created";
  /** Thông tin đầu sổ lấy từ cấu hình hóa đơn của shop (trống nếu shop chưa khai). */
  seller: { name: string | null; address: string | null; taxCode: string | null };
  rows: RevenueBookRow[];
  total: RevenueBookTotals;
  /**
   * Doanh thu tính thuế lũy kế NĂM của ngày cuối sổ, TOÀN SHOP (không theo bộ lọc
   * gian) so với ngưỡng không chịu thuế — mẫu S1a-HKD chỉ dành cho hộ từ ngưỡng
   * trở xuống (Thông tư 152/2025/TT-BTC Điều 4), vượt thì giao diện phải nhắc.
   */
  annual: { year: number; taxableRevenueToDate: number; threshold: number };
  /** Đơn đã giao chưa có mốc giao — tạm xếp ngày theo ngày tạo đơn. */
  missingDeliveredAt: number;
  /** Đơn của shop còn chờ sổ cái tính lại — số có thể chưa đủ trong vài phút. */
  ledgerPending: number;
}

const round = (n: number) => Math.round(n);

/** Số ngày (theo ngày Việt Nam) của một khoảng, tính cả hai đầu. */
export function rangeDays(range: DateRangeFilter): number {
  const a = Math.floor((range.gte.getTime() + BUSINESS_TZ_OFFSET_MS) / 86_400_000);
  const b = Math.floor((range.lte.getTime() + BUSINESS_TZ_OFFSET_MS) / 86_400_000);
  return b - a + 1;
}

/**
 * Dòng thô của sổ cái → dòng sổ đã làm tròn đồng + tổng. Hàm THUẦN (có test).
 * Tổng cộng từ các dòng ĐÃ làm tròn để tờ in cộng tay ra đúng dòng tổng.
 */
export function buildRevenueBookRows(
  raw: RevenueBookRawRow[],
  shopNames: Map<string, string>
): { rows: RevenueBookRow[]; total: RevenueBookTotals; missingDeliveredAt: number } {
  const total: RevenueBookTotals = {
    orderCount: 0,
    unsettledCount: 0,
    grossRevenue: 0,
    sellerVoucher: 0,
    refundedAmount: 0,
    taxableRevenue: 0,
    taxWithheldActual: 0,
    taxWithheldEstimated: 0,
  };
  let missingDeliveredAt = 0;
  const rows: RevenueBookRow[] = [];
  for (const r of raw) {
    if (r.orderCount === 0) continue;
    const row: RevenueBookRow = {
      day: r.day,
      channelId: r.channelId,
      channelName: r.channelName,
      shopName: shopNames.get(r.channelId) ?? "",
      orderCount: r.orderCount,
      unsettledCount: r.unsettledCount,
      grossRevenue: round(r.grossRevenue),
      sellerVoucher: round(r.sellerVoucher),
      refundedAmount: round(r.refundedAmount),
      taxableRevenue: round(r.taxableRevenue),
      taxWithheldActual: round(r.taxWithheldActual),
      taxWithheldEstimated: round(r.taxWithheldEstimated),
    };
    rows.push(row);
    missingDeliveredAt += r.missingDeliveredAt;
    total.orderCount += row.orderCount;
    total.unsettledCount += row.unsettledCount;
    total.grossRevenue += row.grossRevenue;
    total.sellerVoucher += row.sellerVoucher;
    total.refundedAmount += row.refundedAmount;
    total.taxableRevenue += row.taxableRevenue;
    total.taxWithheldActual += row.taxWithheldActual;
    total.taxWithheldEstimated += row.taxWithheldEstimated;
  }
  return { rows, total, missingDeliveredAt };
}

/**
 * Sổ doanh thu của một khoảng ngày trong phạm vi gian của người xem.
 * `scope` đã gồm bộ lọc sàn / gian và giới hạn gian của nhân viên (channelScope).
 */
export async function buildRevenueBook(
  ownerId: string,
  scope: ChannelScope,
  range: DateRangeFilter
): Promise<RevenueBookResult> {
  // Như bảng kê khai: sổ cắt theo ngày giao nên đơn của kỳ có thể tạo từ kỳ trước
  // → tính nốt dòng bẩn của toàn shop, còn dư thì báo ledgerPending.
  const fresh = await ensureLedgerFresh({ userId: ownerId }, undefined, { maxInline: 500 });
  const basis = declarationBasis();
  const year = Number(toBusinessDateKey(range.lte).slice(0, 4));
  const [raw, yearRows, channels, cfg] = await Promise.all([
    ledgerRevenueBookDaily(scope, range, basis),
    loadDeclarationRows({ userId: ownerId }, periodRange({ year, quarter: null })),
    prisma.channel.findMany({ where: { userId: ownerId }, select: { id: true, shopName: true } }),
    prisma.invoiceConfig.findFirst({
      where: { ownerId, channelId: null },
      select: { companyName: true, companyAddress: true, taxCode: true },
    }),
  ]);
  const built = buildRevenueBookRows(raw, new Map(channels.map((c) => [c.id, c.shopName])));
  return {
    range: { from: toBusinessDateKey(range.gte), to: toBusinessDateKey(range.lte) },
    basis,
    seller: {
      name: cfg?.companyName?.trim() || null,
      address: cfg?.companyAddress?.trim() || null,
      taxCode: cfg?.taxCode?.trim() || null,
    },
    ...built,
    annual: {
      year,
      taxableRevenueToDate: sumRows(yearRows.rows).taxableRevenue,
      threshold: HOUSEHOLD_TAX_FREE_THRESHOLD,
    },
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}
