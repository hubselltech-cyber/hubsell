// ============================================================
// BÁN TẠI QUẦY → BÁO CÁO DÒNG TIỀN (lát 2, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md R16 + mục 24).
//
// Đơn quầy sinh ra ở trạng thái "đã giao, đã quyết toán" với tiền về = GIÁ TRỊ ĐƠN (pos-sale.ts) — đúng khi khách trả
// đủ. Khi bán NỢ, phần khách chưa trả vẫn đang nằm trong dòng "Hoàn thành" của thẻ Doanh thu dù tiền chưa về.
// Tệp này trả về đúng HAI nhóm số để route /api/finance/analytics sửa điều đó mà KHÔNG đụng sổ cái đơn:
//
//   1. `outstanding` — phần CÒN NỢ (remaining hiện tại) của các hóa đơn quầy lập trong kỳ. Route trừ số này khỏi
//      "Hoàn thành" và thêm dòng "Khách còn nợ" đúng bằng số đó → TỔNG doanh thu không đổi một đồng, chỉ tách dòng.
//      Khách trả nợ → remaining giảm → tiền tự chuyển từ "Khách còn nợ" sang "Hoàn thành" của ĐÚNG KỲ BÁN (cùng
//      cách đơn sàn chuyển từ "Chờ xử lý" sang "Hoàn thành" theo ngày đặt, không theo ngày tiền về).
//   2. `received` — tiền THỰC vào quầy trong kỳ theo ngày nhận (tiền bán + thu nợ − trả lại do hủy), để trang hiện
//      một dải "tiền mặt / chuyển khoản / trong đó thu nợ". Nợ đầu kỳ và điều chỉnh không phải doanh thu của kỳ nào
//      nên chỉ xuất hiện ở đây (khi thu được) và ở màn Công nợ.
//
// Quy mô: mọi câu hỏi đi theo ownerId + chỉ mục có sẵn (pos_payments(ownerId, receivedAt); chứng từ còn nợ có chỉ
// mục một phần customer_debt_entries_open_idx — chỉ chứa dòng remaining > 0 nên nhỏ dù shop bán triệu hóa đơn).
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { ChannelScope } from "../lib/channel-filter";
import type { DateRangeFilter } from "../lib/date-range";
import { customerDebtTotals, DEBT_KIND } from "./customer-debt";
import { timestampConst } from "./order-ledger";
import { findPosChannel } from "./pos-channel";
import { POS_PAYMENT_KIND, POS_PAYMENT_METHOD } from "./pos-sale";

export interface PosCashflow {
  /** Phần còn nợ của các hóa đơn quầy lập trong kỳ (đang nằm trong doanh thu "đã quyết toán"). */
  outstanding: { amount: number; count: number };
  /** Tiền thực vào quầy trong kỳ, theo ngày nhận. `collected` = phần thu nợ nằm trong cash + transfer. */
  received: { cash: number; transfer: number; collected: number };
  /** Khách đang nợ shop lúc này (không theo kỳ). */
  receivable: { total: number; customers: number };
}

/** Bộ lọc gian / sàn của báo cáo có bao gồm gian quầy không. */
export function scopeIncludesChannel(scope: ChannelScope, channelId: string): boolean {
  if (scope.channelName !== undefined && scope.channelName !== "OFFLINE") return false;
  if (scope.id === undefined) return true;
  return typeof scope.id === "string" ? scope.id === channelId : scope.id.in.includes(channelId);
}

/**
 * Số liệu quầy cho Báo cáo dòng tiền. null = shop chưa bật quầy hoặc bộ lọc đang xem không gồm gian quầy — route
 * giữ nguyên mọi số như trước (shop chỉ bán sàn không tốn thêm câu hỏi nào ngoài một lượt tìm gian quầy).
 */
export async function loadPosCashflow(scope: ChannelScope, range: DateRangeFilter | undefined): Promise<PosCashflow | null> {
  const ownerId = scope.userId;
  const channel = await findPosChannel(ownerId);
  if (!channel || !scopeIncludesChannel(scope, channel.id)) return null;

  // Cột thời gian là `timestamp` KHÔNG múi giờ (giờ UTC): tham số Date đưa thẳng vào SQL thô sẽ bị Postgres đổi theo
  // múi giờ của phiên → lệch 7 giờ. timestampConst cho mốc UTC dạng hằng (services/order-ledger.ts).
  const saleRange = range
    ? Prisma.sql`AND s."createdAt" >= ${timestampConst(range.gte)} AND s."createdAt" <= ${timestampConst(range.lte)}`
    : Prisma.empty;
  const moneyWhere = { ownerId, ...(range ? { receivedAt: { gte: range.gte, lte: range.lte } } : {}) };

  const [outstanding, money, debtMoney, receivable] = await Promise.all([
    prisma.$queryRaw<{ amount: number | null; count: number }[]>`
      SELECT COALESCE(SUM(e."remaining"), 0)::float8 AS amount, COUNT(*)::int AS count
      FROM "customer_debt_entries" e
      JOIN "pos_sales" s ON s."orderId" = e."saleOrderId"
      WHERE e."ownerId" = ${ownerId}
        AND e."kind" = ${DEBT_KIND.SALE}
        AND e."remaining" > 0
        AND s."cancelledAt" IS NULL
        ${saleRange}`,
    prisma.posPayment.groupBy({ by: ["method"], where: moneyWhere, _sum: { amount: true } }),
    prisma.posPayment.aggregate({
      where: { ...moneyWhere, OR: [{ kind: POS_PAYMENT_KIND.COLLECT }, { kind: POS_PAYMENT_KIND.REFUND, debtEntryId: { not: null } }] },
      _sum: { amount: true },
    }),
    customerDebtTotals(ownerId),
  ]);

  const byMethod = new Map(money.map((m) => [m.method, Number(m._sum.amount ?? 0)]));
  return {
    outstanding: { amount: Math.round(Number(outstanding[0]?.amount ?? 0)), count: outstanding[0]?.count ?? 0 },
    received: {
      cash: byMethod.get(POS_PAYMENT_METHOD.CASH) ?? 0,
      transfer: byMethod.get(POS_PAYMENT_METHOD.TRANSFER) ?? 0,
      collected: Number(debtMoney._sum.amount ?? 0),
    },
    receivable: { total: receivable.totalDebt, customers: receivable.owingCount },
  };
}

/**
 * Tách dòng "Hoàn thành" của thẻ Doanh thu thành "Hoàn thành" + "Khách còn nợ" (hàm thuần — có test). Không bao giờ
 * trừ quá số đang có ở "Hoàn thành": dữ liệu lệch (sổ cái chưa kịp tính hóa đơn vừa lập) thì dòng nợ co theo, tổng
 * vẫn khớp.
 */
export function splitSettledRevenue(settledRevenue: number, outstandingDebt: number): { completed: number; customerDebt: number } {
  const customerDebt = Math.max(0, Math.min(Math.round(outstandingDebt), Math.max(0, settledRevenue)));
  return { completed: settledRevenue - customerDebt, customerDebt };
}
