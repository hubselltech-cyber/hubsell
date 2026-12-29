// ============================================================
// SỔ CÁI ĐƠN — TẦNG DATABASE (docs/SO-CAI-DON.md)
//
// Mọi thao tác ghi/đọc hai bảng order_ledger + order_line_ledger đi qua đây:
//   · claimDirtyLedgerRows  : nhặt dòng bẩn (trigger đánh dấu) theo lô, an toàn
//                             nhiều worker (FOR UPDATE SKIP LOCKED + claimedAt).
//   · recomputeLedgerOrders : đọc đơn gốc kèm quan hệ, chạy buildLedgerRows, ghi
//                             sổ bằng SQL theo lô trong một transaction. Chỉ xóa
//                             dirtyAt khi không có mốc bẩn MỚI chen vào giữa lúc
//                             claim và lúc ghi (so IS NOT DISTINCT) → không mất
//                             cập nhật.
//   · ledgerSummary         : cộng theo nhóm × cột TRONG DATABASE (SUM FILTER).
//   · ensureLedgerFresh     : báo cáo gọi trước khi cộng — tính nốt dòng bẩn trong
//                             kỳ (có trần, trả về số còn lại: không im lặng).
//   · auditLedger           : job đêm lấy mẫu tính lại từ đơn gốc so với sổ.
//   · ensureLedgerPartitions, markFormulaVersionStale, markLedgerScope: bảo trì.
//
// Quy ước SQL thô: mọi tham số đều ép kiểu tường minh (::numeric, ::date,
// ::"ShippingStatus"...) vì Prisma gửi chuỗi dưới dạng text. Câu GHI theo lô
// (≤ 100 đơn) gửi cả lô trong MỘT tham số JSON, kiểu từng cột khai ở
// jsonb_to_recordset — chữ câu lệnh cố định (cách VALUES cũ đã gỡ 14/10/2026).
// NGOẠI LỆ cho câu ĐỌC: mốc thời gian / mốc ngày đem so với cột KHÔNG ép kiểu
// từ chuỗi (Postgres đổi kiểu lại ở từng dòng quét) mà viết dạng hằng qua
// tsParam / dayParam — xem timestampConst (cách chuỗi ép kiểu cũ đã gỡ 14/10/2026).
// ============================================================

import { Prisma, type ShippingStatus } from "@prisma/client";
import {
  ADS_CHARGED_IN_ORDER_SQL,
  SALES_SOURCE_AFFILIATE_SQL,
  SALES_SOURCE_PENDING_SQL,
} from "../lib/finance-definitions";
import { prisma } from "../lib/prisma";
import { COD_IN_TRANSIT_MAX_AGE_DAYS } from "../lib/cod-payment";
import {
  buildLedgerRows,
  diffLedgerRows,
  emptyGroupTotals,
  LEDGER_FORMULA_VERSION,
  LEDGER_GROUP_KEYS,
  LEDGER_GROUPS,
  LEDGER_INCLUDE,
  ORDER_LEDGER_MONEY_COLUMNS,
  summarizeLedgerRowsInMemory,
  type LedgerOrder,
  type LedgerSummary,
  type OrderLedgerRow,
  type OrderLineLedgerRow,
} from "../lib/order-ledger";
import {
  buildDamagedLoss,
  damagedAtSql,
  damagedLossAmountSql,
  damagedLossWhereSql,
  type DamagedLoss,
} from "../lib/damaged-loss";
import {
  SHOP_GROUP,
  type LedgerMarginGroup,
  type LedgerMarginMapping,
  type LedgerMarginOptions,
} from "../lib/ads-margin";
import {
  TIKTOK_PACE_RECENT_MS,
  TIKTOK_PACE_WINDOW_MS,
  type LedgerTiktokBreakevenGroup,
  type LedgerTiktokBreakevenMapping,
  type LedgerTiktokBreakevenOptions,
} from "../lib/tiktok-breakeven";
import type { ChannelScope } from "../lib/channel-filter";
import type { LedgerCashFlowBreakdown } from "../lib/cash-flow-totals";
import type { LedgerOverviewBreakdown } from "../lib/overview-totals";
import {
  emptyPnlSummaryTotals,
  escapeLike,
  type LedgerPnlFilter,
  type PnlListCursor,
  type PnlSummaryTotals,
} from "../lib/realized-pnl-totals";
import {
  TOP_PRODUCT_LIMIT,
  TOP_PRODUCT_MIN_ORDERS,
  type DailyPoint,
  type PnlHeatCell,
  type PnlMarginBucketRow,
  type PnlPeriodTotals,
  type PnlPlatformTotals,
  type PnlTopProductRow,
  type PnlTopProducts,
} from "../lib/realized-pnl-insights";
import type { DeclarationRawRow, TaxReportTotals } from "../lib/tax-totals";
import type {
  LossOrderBasis,
  LossOrdersData,
  OpenCashByChannel,
  OpenCashTotals,
  SkuAgg,
} from "../lib/finance-views";
import { toBusinessDateKey, type DateRangeFilter } from "../lib/date-range";

/** Dòng đang được worker cầm quá mốc này coi như worker đã chết → nhặt lại. */
export const LEDGER_CLAIM_STALE_MS = 10 * 60_000;
/** Số đơn mỗi câu INSERT (≈ 50 tham số/dòng đơn, ≈ 40/dòng hàng). */
const WRITE_CHUNK = 100;
/**
 * Nghỉ giữa hai lô ghi (ms) — nhường CPU/kết nối database cho luồng đơn của
 * seller khi dựng sổ hàng chục nghìn đơn. Mặc định tự chọn 250ms: lô 100 đơn
 * ≈ 300–600ms trên Supabase → sổ cái chiếm dưới 2/3 thời gian một kết nối.
 * LEDGER_CHUNK_PAUSE_MS=0 để tắt (chạy script drain lúc vắng khách).
 */
const CHUNK_PAUSE_MS = Math.max(0, Number(process.env.LEDGER_CHUNK_PAUSE_MS ?? 500) || 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface LedgerClaim {
  orderId: string;
  /** Mốc bẩn lúc nhặt — ghi xong chỉ xóa nếu mốc trên dòng vẫn là mốc này. */
  dirtyAt: Date | null;
}

// ------------------------------------------------------------
// Phạm vi (gian + kỳ) → mảnh WHERE dùng chung
// ------------------------------------------------------------

export type LedgerDateAxis = "created" | "delivered" | "settled";

const AXIS_COLUMNS: Record<LedgerDateAxis, { ts: string; date: string }> = {
  created: { ts: `"createdAt"`, date: `"createdDate"` },
  delivered: { ts: `"deliveredAt"`, date: `"deliveredDate"` },
  settled: { ts: `"settledAt"`, date: `"settledDate"` },
};

/**
 * Mốc thời gian / mốc ngày ở dạng BIỂU THỨC BẤT BIẾN trên tham số số nguyên.
 *
 * Prisma gửi chuỗi dưới dạng text, nên `$n::timestamp` / `$n::date` là phép đổi
 * chuỗi → kiểu: Postgres xếp loại "ổn định" chứ không "bất biến", không gộp
 * thành hằng và chạy lại ở TỪNG dòng quét. Đo trên DB dev 30/09/2026: mỗi mốc
 * thời gian thêm khoảng 1,9 micro giây mỗi dòng, mỗi mốc ngày khoảng 1,1 — câu
 * quét 405.000 dòng hàng mất thêm khoảng 2 giây chỉ để đổi kiểu. Viết thành
 * "mốc 1970 + số" thì Postgres gộp thành hằng lúc lập kế hoạch: không tốn gì ở
 * từng dòng, ước lượng số dòng đúng, cắt mảnh tháng ngay lúc lập kế hoạch.
 * Cùng giá trị với `${d.toISOString()}::timestamp` (giờ UTC, không phụ thuộc
 * TimeZone của phiên).
 */
export const timestampConst = (d: Date): Prisma.Sql =>
  Prisma.sql`(TIMESTAMP '1970-01-01 00:00:00' + ${BigInt(d.getTime())} * INTERVAL '1 millisecond')`;

/** "yyyy-mm-dd" → mốc ngày dạng hằng (xem timestampConst). */
export const dateConst = (dateKey: string): Prisma.Sql =>
  Prisma.sql`(DATE '1970-01-01' + ${Math.round(Date.parse(`${dateKey}T00:00:00Z`) / 86_400_000)}::int)`;

/**
 * Mốc thời gian / mốc ngày ("yyyy-mm-dd") của một câu đọc sổ: LUÔN dạng hằng
 * (timestampConst / dateConst) từ 30/09/2026 tối — so trên prod 2.976 lượt 0
 * lệch (docs/QUANG-CAO-GOM-TRONG-DATABASE.md mục 11.8–11.9); cách cũ chuỗi ép
 * `::timestamp` / `::date` và công tắc LEDGER_SCOPE_PARAMS đã gỡ 14/10/2026.
 */
const tsParam = (d: Date): Prisma.Sql => timestampConst(d);
const dayParam = (dateKey: string): Prisma.Sql => dateConst(dateKey);

/**
 * WHERE cho phạm vi gian (cùng nghĩa với `channel: scope` của Prisma) + kỳ.
 * Kỳ lọc trên cột thời gian (đúng biên giờ VN) VÀ cột ngày (để Postgres cắt
 * phân mảnh theo tháng). `alias` = tên bảng/bí danh đứng trước cột.
 */
export function ledgerScopeSql(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  opts: { axis?: LedgerDateAxis; alias?: string } = {}
): Prisma.Sql {
  const a = opts.alias ? Prisma.raw(`${opts.alias}.`) : Prisma.empty;
  const parts: Prisma.Sql[] = [Prisma.sql`${a}"ownerId" = ${scope.userId}`];
  if (typeof scope.id === "string") {
    parts.push(Prisma.sql`${a}"channelId" = ${scope.id}`);
  } else if (scope.id && "in" in scope.id) {
    if (scope.id.in.length === 0) parts.push(Prisma.sql`FALSE`);
    else parts.push(Prisma.sql`${a}"channelId" IN (${Prisma.join(scope.id.in)})`);
  }
  if (scope.channelName) {
    parts.push(Prisma.sql`${a}"channelName" = ${scope.channelName}::"ChannelName"`);
  }
  if (range) {
    const col = AXIS_COLUMNS[opts.axis ?? "created"];
    parts.push(
      Prisma.sql`${a}${Prisma.raw(col.ts)} >= ${tsParam(range.gte)} AND ${a}${Prisma.raw(col.ts)} <= ${tsParam(range.lte)}`
    );
    parts.push(
      Prisma.sql`${a}${Prisma.raw(col.date)} >= ${dayParam(toBusinessDateKey(range.gte))} AND ${a}${Prisma.raw(col.date)} <= ${dayParam(toBusinessDateKey(range.lte))}`
    );
  }
  return Prisma.join(parts, " AND ");
}

// ------------------------------------------------------------
// Nhặt việc
// ------------------------------------------------------------

/**
 * Nhặt tối đa `limit` dòng bẩn, cũ nhất trước (FIFO), ghim claimedAt. Nhiều
 * worker song song không nhặt trùng (SKIP LOCKED). Dòng bị cầm quá
 * LEDGER_CLAIM_STALE_MS được nhặt lại. Tùy chọn thu hẹp theo phạm vi (báo cáo
 * tính nốt đơn của kỳ mình cần).
 */
export async function claimDirtyLedgerRows(
  limit: number,
  opts: { scope?: ChannelScope; range?: DateRangeFilter } = {}
): Promise<LedgerClaim[]> {
  const scopeSql = opts.scope
    ? Prisma.sql`AND ${ledgerScopeSql(opts.scope, opts.range, { alias: "l" })}`
    : Prisma.empty;
  // Lượt CÓ PHẠM VI (báo cáo đang xem, ensureLedgerFresh): nhặt cả dòng còn mang
  // PHIÊN BẢN CÔNG THỨC CŨ dù chưa được worker đánh bẩn — khi đổi version, sweep
  // của worker đánh bẩn 5.000 dòng/2 s nên shop lớn phải chờ hàng chục phút mới
  // tới lượt, trong lúc đó báo cáo cộng thiếu (29/10/2026, sổ v2→v3: khách thấy
  // "lỗi hết cả báo cáo dòng tiền"). Lượt KHÔNG phạm vi (worker) giữ chỉ dòng bẩn.
  const v = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  const pickSql = opts.scope
    ? Prisma.sql`(l."dirtyAt" IS NOT NULL OR l."formulaVersion" < ${v} OR l."formulaVersion" > ${v})`
    : Prisma.sql`l."dirtyAt" IS NOT NULL`;
  const rows = await prisma.$queryRaw<{ orderId: string; dirtyAt: Date | null }[]>(Prisma.sql`
    WITH picked AS (
      SELECT l."createdDate", l."orderId"
      FROM "order_ledger" l
      WHERE ${pickSql}
        AND (l."claimedAt" IS NULL OR l."claimedAt" < now() - (${LEDGER_CLAIM_STALE_MS}::int * INTERVAL '1 millisecond'))
        ${scopeSql}
      ORDER BY l."dirtyAt" NULLS LAST
      LIMIT ${Math.max(1, Math.floor(limit))}::int
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "order_ledger" u
    SET "claimedAt" = now()
    FROM picked p
    WHERE u."createdDate" = p."createdDate" AND u."orderId" = p."orderId"
    RETURNING u."orderId", u."dirtyAt"
  `);
  return rows.map((r) => ({ orderId: r.orderId, dirtyAt: r.dirtyAt }));
}

// ------------------------------------------------------------
// Ghi sổ
// ------------------------------------------------------------

const ORDER_COLUMNS = [
  "orderId", "createdDate", "channelId", "ownerId", "channelName", "orderCode",
  "createdAt", "deliveredAt", "deliveredDate", "settledAt", "settledDate",
  "shippingStatus", "returnStatus", "isSettled", "returnType", "countsAsRevenue", "isReturning", "isLoss",
  "missingCostPrice", "itemCount", "totalQuantity", "returnedQuantity",
  ...ORDER_LEDGER_MONEY_COLUMNS,
  "refundEstimated", "refundSource",
  "formulaVersion", "computedAt", "dirtyAt", "claimedAt",
] as const;

const LINE_COLUMNS = [
  "orderItemId", "createdDate", "orderId", "channelId", "ownerId", "channelName", "productId", "channelSku", "productName",
  "externalId", "itemId",
  "createdAt", "deliveredDate", "settledDate", "shippingStatus", "returnStatus", "isSettled", "countsAsRevenue", "missingCostPrice",
  "quantity", "returnedQuantity", "recoveredQuantity", "price", "costPriceAtSale", "lineGross", "lineCost", "costSnapshot", "recoveredCost",
  "share", "revenueGross", "actualRevenue", "platformRevenue", "platformDeduction", "refundedAmount", "feeGmvMax", "profit", "profitAfterTax",
  "formulaVersion",
] as const;

const quoteList = (cols: readonly string[]) => Prisma.raw(cols.map((c) => `"${c}"`).join(", "));

/** SET của ON CONFLICT: mọi cột tính toán lấy từ EXCLUDED; dirtyAt theo luật "không mất mốc mới". */
const ORDER_UPSERT_SET = Prisma.raw(
  ORDER_COLUMNS.filter((c) => !["orderId", "createdDate", "dirtyAt", "claimedAt"].includes(c))
    .map((c) => `"${c}" = EXCLUDED."${c}"`)
    .join(",\n      ") +
    `,\n      "dirtyAt" = CASE WHEN "order_ledger"."dirtyAt" IS NOT DISTINCT FROM EXCLUDED."claimedAt" THEN NULL ELSE "order_ledger"."dirtyAt" END` +
    `,\n      "claimedAt" = NULL`
);

/**
 * Cách GHI một lô vào sổ (từ 01/10/2026, duy nhất từ 14/10/2026): cả lô đi trong
 * MỘT tham số JSON, database tự tách dòng bằng jsonb_to_recordset → chữ câu lệnh
 * CỐ ĐỊNH. Cách cũ VALUES ghép từng giá trị thành tham số riêng (4.000–5.000
 * tham số một lô 100 đơn, chữ câu lệnh đổi gần như mỗi lô) làm Prisma giữ tới
 * 100 câu đã chuẩn bị cho TỪNG kết nối: đo trên DB dev 01/10/2026
 * (scripts/ledger-memory-probe.ts) một kết nối ghi 40 lô phình từ 5 MB lên
 * 326 MB; prod 30/09/2026 13:04 compute Micro (1 GB RAM) hết bộ nhớ sau đợt
 * dựng sổ. Công tắc LEDGER_WRITE_STYLE=values đã gỡ.
 */

// Kiểu Postgres của từng cột trong gói JSON. Cột tiền gửi dạng CHUỖI đã làm tròn
// (toFixed) để numeric nhận đúng từng số lẻ; mốc thời gian gửi chuỗi ISO như
// cách cũ (ts / tstzOrNull ở trên).
const MONEY_TYPE = "numeric";
const ORDER_JSON_TYPES: Record<string, string> = {
  orderId: "text", createdDate: "date", channelId: "text", ownerId: "text", channelName: `"ChannelName"`, orderCode: "text",
  createdAt: "timestamp", deliveredAt: "timestamp", deliveredDate: "date", settledAt: "timestamp", settledDate: "date",
  shippingStatus: `"ShippingStatus"`, returnStatus: `"ReturnStatus"`, isSettled: "boolean",
  returnType: `"LedgerReturnType"`, countsAsRevenue: "boolean", isReturning: "boolean", isLoss: "boolean",
  missingCostPrice: "boolean", itemCount: "int", totalQuantity: "int", returnedQuantity: "int",
  ...Object.fromEntries(ORDER_LEDGER_MONEY_COLUMNS.map((c) => [c, MONEY_TYPE])),
  refundEstimated: "boolean", refundSource: "text",
  formulaVersion: "int", claimedAt: "timestamptz",
};
const LINE_MONEY_COLUMNS = [
  "price", "costPriceAtSale", "lineGross", "lineCost", "costSnapshot", "recoveredCost",
  "revenueGross", "actualRevenue", "platformRevenue", "platformDeduction", "refundedAmount",
  "feeGmvMax", "profit", "profitAfterTax",
] as const satisfies readonly (keyof OrderLineLedgerRow)[];
const LINE_JSON_TYPES: Record<string, string> = {
  orderItemId: "text", createdDate: "date", orderId: "text", channelId: "text", ownerId: "text", channelName: `"ChannelName"`,
  productId: "text", channelSku: "text", productName: "text", externalId: "text", itemId: "text",
  createdAt: "timestamp", deliveredDate: "date", settledDate: "date",
  shippingStatus: `"ShippingStatus"`, returnStatus: `"ReturnStatus"`, isSettled: "boolean", countsAsRevenue: "boolean", missingCostPrice: "boolean",
  quantity: "int", returnedQuantity: "int", recoveredQuantity: "int",
  ...Object.fromEntries(LINE_MONEY_COLUMNS.map((c) => [c, MONEY_TYPE])),
  share: "numeric",
  formulaVersion: "int",
};

/** Cột của bảng do SQL tự điền (không nằm trong gói JSON). */
const ORDER_SQL_FILLED: Record<string, string> = { computedAt: "now()", dirtyAt: "NULL::timestamptz" };

/** Khai báo `"cột" kiểu, …` cho jsonb_to_recordset + danh sách SELECT đúng thứ tự cột của câu INSERT. */
function jsonRecordSql(
  columns: readonly string[],
  types: Record<string, string>,
  sqlFilled: Record<string, string> = {}
): { record: Prisma.Sql; select: Prisma.Sql } {
  const inJson = columns.filter((c) => !(c in sqlFilled));
  const missing = inJson.filter((c) => !types[c]);
  // Thêm cột vào ORDER_COLUMNS / LINE_COLUMNS mà quên khai kiểu → hỏng ngay lúc nạp, không ghi thiếu cột trong im lặng.
  if (missing.length > 0) throw new Error(`Sổ cái: thiếu kiểu JSON cho cột ${missing.join(", ")}`);
  return {
    record: Prisma.raw(inJson.map((c) => `"${c}" ${types[c]}`).join(", ")),
    select: Prisma.raw(columns.map((c) => sqlFilled[c] ?? `r."${c}"`).join(", ")),
  };
}
const ORDER_JSON_SQL = jsonRecordSql(ORDER_COLUMNS, ORDER_JSON_TYPES, ORDER_SQL_FILLED);
const LINE_JSON_SQL = jsonRecordSql(LINE_COLUMNS, LINE_JSON_TYPES);
const KEY_JSON_RECORD = Prisma.raw(`"createdDate" date, "orderId" text`);

const isoOrNull = (d: Date | null) => (d === null ? null : d.toISOString());

function orderJson(r: OrderLedgerRow, claimedDirtyAt: Date | null): Record<string, unknown> {
  const o: Record<string, unknown> = {
    orderId: r.orderId, createdDate: r.createdDate, channelId: r.channelId, ownerId: r.ownerId, channelName: r.channelName, orderCode: r.orderCode,
    createdAt: r.createdAt.toISOString(), deliveredAt: isoOrNull(r.deliveredAt), deliveredDate: r.deliveredDate,
    settledAt: isoOrNull(r.settledAt), settledDate: r.settledDate,
    shippingStatus: r.shippingStatus, returnStatus: r.returnStatus, isSettled: r.isSettled,
    returnType: r.returnType, countsAsRevenue: r.countsAsRevenue, isReturning: r.isReturning, isLoss: r.isLoss,
    missingCostPrice: r.missingCostPrice, itemCount: r.itemCount, totalQuantity: r.totalQuantity, returnedQuantity: r.returnedQuantity,
    refundEstimated: r.refundEstimated, refundSource: r.refundSource,
    formulaVersion: r.formulaVersion, claimedAt: isoOrNull(claimedDirtyAt),
  };
  for (const c of ORDER_LEDGER_MONEY_COLUMNS) o[c] = r[c].toFixed(2);
  return o;
}

function lineJson(l: OrderLineLedgerRow): Record<string, unknown> {
  const o: Record<string, unknown> = {
    orderItemId: l.orderItemId, createdDate: l.createdDate, orderId: l.orderId, channelId: l.channelId, ownerId: l.ownerId, channelName: l.channelName,
    productId: l.productId, channelSku: l.channelSku, productName: l.productName, externalId: l.externalId, itemId: l.itemId,
    createdAt: l.createdAt.toISOString(), deliveredDate: l.deliveredDate, settledDate: l.settledDate,
    shippingStatus: l.shippingStatus, returnStatus: l.returnStatus, isSettled: l.isSettled, countsAsRevenue: l.countsAsRevenue, missingCostPrice: l.missingCostPrice,
    quantity: l.quantity, returnedQuantity: l.returnedQuantity, recoveredQuantity: l.recoveredQuantity,
    share: l.share.toFixed(10),
    formulaVersion: l.formulaVersion,
  };
  for (const c of LINE_MONEY_COLUMNS) o[c] = l[c].toFixed(2);
  return o;
}

type BuiltLedger = ReturnType<typeof buildLedgerRows>;

/**
 * Điều kiện "dòng thuộc lô này" cho bảng mang bí danh `l`: nối với gói khóa
 * (createdDate, orderId) dạng JSON và kèm biên ngày nhỏ nhất / lớn nhất của lô
 * ở dạng hằng (dateConst) để Postgres vẫn CẮT MẢNH tháng — nối với một hàm trả
 * bảng thì tự nó không cắt được mảnh.
 */
function chunkKeysSql(built: BuiltLedger[]): { from: Prisma.Sql; where: Prisma.Sql } {
  const dates = built.map((b) => b.order.createdDate).sort();
  const keys = JSON.stringify(built.map((b) => ({ createdDate: b.order.createdDate, orderId: b.order.orderId })));
  return {
    from: Prisma.sql`jsonb_to_recordset(${keys}::jsonb) AS k(${KEY_JSON_RECORD})`,
    where: Prisma.sql`l."createdDate" = k."createdDate" AND l."orderId" = k."orderId"
      AND l."createdDate" >= ${dateConst(dates[0])} AND l."createdDate" <= ${dateConst(dates[dates.length - 1])}`,
  };
}

/**
 * Ghi sổ cho các đơn đã nhặt. Đọc đơn gốc kèm quan hệ (LEDGER_INCLUDE), dựng
 * dòng bằng buildLedgerRows, ghi theo lô. Đơn không còn tồn tại → dòng sổ đã
 * bị FK CASCADE xóa, bỏ qua. Trả số đơn ghi + số đơn mất.
 */
export async function recomputeLedgerOrders(
  claims: LedgerClaim[]
): Promise<{ written: number; missing: number; lines: number }> {
  if (claims.length === 0) return { written: 0, missing: 0, lines: 0 };
  const claimedAt = new Map(claims.map((c) => [c.orderId, c.dirtyAt]));
  const ids = claims.map((c) => c.orderId);
  let written = 0;
  let lines = 0;
  const seen = new Set<string>();

  for (let i = 0; i < ids.length; i += WRITE_CHUNK) {
    const chunkIds = ids.slice(i, i + WRITE_CHUNK);
    const orders: LedgerOrder[] = await prisma.order.findMany({
      where: { id: { in: chunkIds } },
      include: LEDGER_INCLUDE,
    });
    if (orders.length === 0) continue;
    const built = orders.map((o) => buildLedgerRows(o));
    for (const o of orders) seen.add(o.id);
    try {
      await writeLedgerChunk(built, claimedAt);
    } catch (err) {
      // Ghi hỏng (DB timeout, mất kết nối) → nhả ngay các dòng đã nhặt để lượt
      // sau thử lại, thay vì đợi hết hạn cầm 10 phút. Không nuốt lỗi.
      const k = chunkKeysSql(built);
      await prisma
        .$executeRaw(Prisma.sql`
          UPDATE "order_ledger" AS l SET "claimedAt" = NULL
          FROM ${k.from}
          WHERE ${k.where} AND l."claimedAt" IS NOT NULL
        `)
        .catch(() => undefined);
      throw err;
    }
    written += built.length;
    lines += built.reduce((s, b) => s + b.lines.length, 0);
    if (CHUNK_PAUSE_MS > 0 && i + WRITE_CHUNK < ids.length) await sleep(CHUNK_PAUSE_MS);
  }
  return { written, missing: ids.length - seen.size, lines };
}

async function writeLedgerChunk(built: BuiltLedger[], claimedAt: Map<string, Date | null>): Promise<void> {
  // Mọi điều kiện đều kèm "createdDate" để Postgres CẮT MẢNH: chỉ chạm 1–2 mảnh
  // tháng thay vì quét chỉ mục của cả 84 mảnh mỗi câu (30/09/2026 trên prod:
  // lô dựng sổ 42.000 đơn làm database chậm, pool 5 kết nối của worker cạn,
  // hàng đợi webhook TikTok và đẩy tồn báo timeout).
  const k = chunkKeysSql(built);
  const claimOf = (b: BuiltLedger) => claimedAt.get(b.order.orderId) ?? null;
  const lines = built.flatMap((b) => b.lines);

  const orderSource = Prisma.sql`SELECT ${ORDER_JSON_SQL.select}
      FROM jsonb_to_recordset(${JSON.stringify(built.map((b) => orderJson(b.order, claimOf(b))))}::jsonb) AS r(${ORDER_JSON_SQL.record})`;
  const lineSource = Prisma.sql`SELECT ${LINE_JSON_SQL.select}
        FROM jsonb_to_recordset(${JSON.stringify(lines.map(lineJson))}::jsonb) AS r(${LINE_JSON_SQL.record})`;

  await prisma.$transaction(async (tx) => {
    // Chữ câu lệnh nay cố định nên Postgres có thể chuyển sang kế hoạch CHUNG sau
    // vài lần chạy: kế hoạch ấy không biết biên ngày của lô, quét cả khoảng ngày
    // của mảnh rồi mới nối với khóa (đo trên DB dev 01/10/2026) — lô trải nhiều
    // tháng của shop lớn sẽ đọc thừa hàng triệu dòng. Ép lập kế hoạch theo giá
    // trị thật của từng lô, như cách cũ vẫn chạy (mỗi câu một kế hoạch riêng).
    await tx.$executeRaw(Prisma.sql`SET LOCAL plan_cache_mode = force_custom_plan`);
    // Đơn đổi ngày tạo sang tháng khác: trigger order_ledger_mark đã dời dòng
    // sang mảnh đúng nên ON CONFLICT trúng. Trường hợp hiếm lọt (đổi ngày đúng
    // lúc worker ghi) sinh dòng đôi → job đối soát đêm đếm và tự sửa
    // (auditLedger.duplicateOrders), không trả giá quét 84 mảnh ở đường nóng.
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "order_ledger" (${quoteList(ORDER_COLUMNS)})
      ${orderSource}
      ON CONFLICT ("createdDate", "orderId") DO UPDATE SET
      ${ORDER_UPSERT_SET}
    `);
    // Dòng vừa INSERT mới (không có dòng nháp) mang claimedAt = mốc nhặt → xóa.
    await tx.$executeRaw(Prisma.sql`
      UPDATE "order_ledger" AS l SET "claimedAt" = NULL
      FROM ${k.from}
      WHERE ${k.where} AND l."claimedAt" IS NOT NULL AND l."dirtyAt" IS NULL
    `);
    await tx.$executeRaw(Prisma.sql`
      DELETE FROM "order_line_ledger" AS l
      USING ${k.from}
      WHERE ${k.where}
    `);
    if (lines.length > 0) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "order_line_ledger" (${quoteList(LINE_COLUMNS)})
        ${lineSource}
      `);
    }
  }, { timeout: 60_000, maxWait: 15_000 });
}

/** Một lượt worker: nhặt → ghi. Trả số đã xử lý (0 = hết việc). */
export async function drainLedgerOnce(
  batch: number,
  opts: { scope?: ChannelScope; range?: DateRangeFilter } = {}
): Promise<{ claimed: number; written: number; missing: number }> {
  const claims = await claimDirtyLedgerRows(batch, opts);
  if (claims.length === 0) return { claimed: 0, written: 0, missing: 0 };
  const r = await recomputeLedgerOrders(claims);
  return { claimed: claims.length, written: r.written, missing: r.missing };
}

// ------------------------------------------------------------
// Đọc: cộng trong database
// ------------------------------------------------------------

export interface LedgerFreshness {
  /** Dòng còn bẩn trong phạm vi (chưa tính lại). */
  dirty: number;
  /** Dòng tính bằng phiên bản công thức cũ. */
  staleVersion: number;
}

/**
 * Câu đếm của ledgerFreshness — tách ra để test + scripts/plan-fence.ts đọc được kế hoạch câu lệnh.
 *
 * Hai câu đếm RIÊNG để mỗi câu đi đúng chỉ mục nhỏ thay vì quét cả phạm vi ở mỗi lượt xem báo cáo: dòng bẩn
 * qua chỉ mục cục bộ "order_ledger_dirty_idx"; dòng công thức cũ qua "order_ledger_formulaVersion_idx" — viết
 * (< hiện tại OR > hiện tại) thay cho <> để B-tree dùng được, và vẫn bắt được dòng do bản MỚI hơn ghi khi vừa
 * lùi bản.
 *
 * ⚠️ ĐÃ THỬ VÀ RÚT LẠI 12/12/2026 (lát 4.3, commit dfd83e1f, production 00:53 → rút ngay): thêm rào "cả sổ còn
 * dòng công thức cũ không" bằng hai EXISTS KHÔNG kèm chủ shop để khỏi lội qua mục chỉ mục chết (câu dưới chạm
 * 13.340 trang / lượt dù cả sổ chỉ 2 dòng cần tính lại). Đo tay bằng EXPLAIN với số viết thẳng thì đẹp (459
 * trang), nhưng trên production — câu chuẩn bị sẵn có tham số — 5 phút đầu đã có một lượt 12,1 giây, đọc 180
 * nghìn trang từ đĩa: EXISTS tìm một dòng KHÔNG TỒN TẠI mà rơi vào kế hoạch quét tuần tự thì quét cả sổ.
 * ĐỪNG thêm lại EXISTS không kèm chủ shop vào câu này. Nhật ký: docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.8.
 */
export function ledgerFreshnessSql(
  scope: ChannelScope,
  range?: DateRangeFilter,
  axis: LedgerDateAxis = "created"
): Prisma.Sql {
  const where = ledgerScopeSql(scope, range, { axis });
  const v = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  return Prisma.sql`
    SELECT
      (SELECT count(*) FROM "order_ledger" WHERE ${where} AND "dirtyAt" IS NOT NULL) AS dirty,
      (SELECT count(*) FROM "order_ledger"
        WHERE ${where} AND "dirtyAt" IS NULL AND ("formulaVersion" < ${v} OR "formulaVersion" > ${v})) AS stale`;
}

export async function ledgerFreshness(
  scope: ChannelScope,
  range?: DateRangeFilter,
  axis: LedgerDateAxis = "created"
): Promise<LedgerFreshness> {
  const rows = await prisma.$queryRaw<{ dirty: bigint; stale: bigint }[]>(
    ledgerFreshnessSql(scope, range, axis)
  );
  return { dirty: Number(rows[0]?.dirty ?? 0), staleVersion: Number(rows[0]?.stale ?? 0) };
}

/**
 * Báo cáo gọi TRƯỚC khi cộng: tính nốt các dòng bẩn của phạm vi (tối đa
 * `maxInline` đơn — mặc định 2.000, chừng 3–6 giây). Trả số còn lại để nơi gọi
 * báo "X đơn đang chờ cập nhật" thay vì cộng thiếu trong im lặng.
 * ĐẾM TRƯỚC: sổ đang sạch (trường hợp thường gặp khi worker chạy) thì trả về
 * ngay sau một câu đếm, không chạy câu nhặt việc (UPDATE … SKIP LOCKED) ở mỗi
 * lượt xem báo cáo.
 */
export async function ensureLedgerFresh(
  scope: ChannelScope,
  range?: DateRangeFilter,
  opts: { maxInline?: number; axis?: LedgerDateAxis } = {}
): Promise<LedgerFreshness & { recomputed: number }> {
  const before = await ledgerFreshness(scope, range, opts.axis);
  // Sạch = không dòng bẩn VÀ không dòng phiên bản cũ (29/10/2026 — xem claimDirtyLedgerRows).
  if (before.dirty === 0 && before.staleVersion === 0) return { ...before, recomputed: 0 };
  const max = opts.maxInline ?? 2000;
  let recomputed = 0;
  while (recomputed < max) {
    const r = await drainLedgerOnce(Math.min(200, max - recomputed), { scope, range });
    if (r.claimed === 0) break;
    recomputed += r.claimed;
  }
  const fresh = await ledgerFreshness(scope, range, opts.axis);
  return { ...fresh, recomputed };
}

/**
 * TỔNG THEO NHÓM × CỘT trong database — một câu SELECT, SUM ... FILTER theo
 * điều kiện nhóm (LEDGER_GROUPS). Chỉ cộng dòng đã tính bằng phiên bản công
 * thức hiện tại (dòng bẩn vẫn cộng theo số cũ của nó — nơi gọi kiểm freshness).
 */
export async function ledgerSummary(
  scope: ChannelScope,
  range?: DateRangeFilter,
  opts: { axis?: LedgerDateAxis } = {}
): Promise<LedgerSummary> {
  const selects: string[] = [];
  for (const g of LEDGER_GROUP_KEYS) {
    const cond = LEDGER_GROUPS[g].sql;
    selects.push(`count(*) FILTER (WHERE ${cond}) AS "${g}__count"`);
    selects.push(`count(*) FILTER (WHERE ${cond} AND "missingCostPrice") AS "${g}__missingCostCount"`);
    selects.push(`count(*) FILTER (WHERE ${cond} AND "isLoss") AS "${g}__lossCount"`);
    selects.push(`count(*) FILTER (WHERE ${cond} AND "returnType" IS NOT NULL) AS "${g}__returnCount"`);
    selects.push(`COALESCE(sum("totalQuantity") FILTER (WHERE ${cond}), 0) AS "${g}__totalQuantity"`);
    for (const c of ORDER_LEDGER_MONEY_COLUMNS) {
      selects.push(`COALESCE(sum("${c}") FILTER (WHERE ${cond}), 0) AS "${g}__${c}"`);
    }
  }
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT ${Prisma.raw(selects.join(",\n      "))}
    FROM "order_ledger"
    WHERE ${ledgerScopeSql(scope, range, { axis: opts.axis })}
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
  `);
  const raw = rows[0] ?? {};
  const out = {} as LedgerSummary;
  for (const g of LEDGER_GROUP_KEYS) {
    const t = emptyGroupTotals();
    for (const k of Object.keys(t) as (keyof typeof t)[]) {
      t[k] = Number(raw[`${g}__${k}`] ?? 0);
    }
    out[g] = t;
  }
  return out;
}

// ------------------------------------------------------------
// Bảo trì
// ------------------------------------------------------------

/** Tạo sẵn phân mảnh tới `monthsAhead` tháng sau (idempotent). Trả số mảnh mới. */
export async function ensureLedgerPartitions(monthsAhead = 3): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT "order_ledger_ensure_partitions"(date_trunc('month', now() AT TIME ZONE 'UTC')::date, ${monthsAhead}::int) AS n
  `);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Đổi công thức: đánh bẩn (theo lô) các dòng còn mang phiên bản cũ để worker
 * tính lại nền. Trả số dòng vừa đánh; gọi lặp tới khi trả 0.
 */
export async function markFormulaVersionStale(limit = 5000): Promise<number> {
  const n = await prisma.$executeRaw(Prisma.sql`
    UPDATE "order_ledger" l SET "dirtyAt" = clock_timestamp(), "dirtyReason" = ${`formula:v${LEDGER_FORMULA_VERSION}`}
    FROM (
      SELECT "createdDate", "orderId" FROM "order_ledger"
      WHERE "formulaVersion" <> ${LEDGER_FORMULA_VERSION}::int AND "dirtyAt" IS NULL
      LIMIT ${limit}::int
    ) s
    WHERE l."createdDate" = s."createdDate" AND l."orderId" = s."orderId"
  `);
  return n;
}

/**
 * Đánh bẩn toàn bộ dòng của một phạm vi (công cụ HQ / script: "tính lại sổ cho
 * shop X kỳ Y"). Đồng thời tạo dòng nháp cho đơn nào chưa có trong sổ (phòng
 * trường hợp trigger từng bị tắt). Trả số dòng đánh + số nháp tạo.
 */
export async function markLedgerScope(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  reason: string
): Promise<{ marked: number; stubbed: number }> {
  const stubbed = await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "order_ledger" (
      "orderId", "createdDate", "channelId", "ownerId", "channelName", "orderCode",
      "createdAt", "shippingStatus", "returnStatus", "dirtyAt", "dirtyReason"
    )
    SELECT o."id", (o."createdAt" + INTERVAL '7 hours')::date, o."channelId", c."userId", c."channelName", o."orderCode",
           o."createdAt", o."shippingStatus", o."returnStatus", clock_timestamp(), ${reason}
    FROM "Order" o
    JOIN "Channel" c ON c."id" = o."channelId"
    WHERE c."userId" = ${scope.userId}
      ${typeof scope.id === "string" ? Prisma.sql`AND c."id" = ${scope.id}` : Prisma.empty}
      ${scope.id && typeof scope.id !== "string" ? (scope.id.in.length ? Prisma.sql`AND c."id" IN (${Prisma.join(scope.id.in)})` : Prisma.sql`AND FALSE`) : Prisma.empty}
      ${scope.channelName ? Prisma.sql`AND c."channelName" = ${scope.channelName}::"ChannelName"` : Prisma.empty}
      ${range ? Prisma.sql`AND o."createdAt" >= ${tsParam(range.gte)} AND o."createdAt" <= ${tsParam(range.lte)}` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM "order_ledger" l WHERE l."orderId" = o."id")
    ON CONFLICT ("createdDate", "orderId") DO NOTHING
  `);
  const marked = await prisma.$executeRaw(Prisma.sql`
    UPDATE "order_ledger" SET "dirtyAt" = clock_timestamp(), "dirtyReason" = ${reason}
    WHERE ${ledgerScopeSql(scope, range)} AND "dirtyAt" IS NULL
  `);
  return { marked, stubbed };
}

// ------------------------------------------------------------
// Đối soát đêm: sổ ↔ đơn gốc
// ------------------------------------------------------------

export interface LedgerAuditResult {
  sampled: number;
  mismatched: number;
  /** Đơn có dòng ở hai mảnh (đã xóa dòng lạc + đánh bẩn). Phải luôn 0. */
  duplicateOrders: number;
  dirtyBacklog: number;
  staleDirty: number;
  defaultRows: number;
  durationMs: number;
  mismatches: { orderId: string; orderCode: string; diffs: ReturnType<typeof diffLedgerRows> }[];
}

/**
 * Lấy mẫu `sampleSize` dòng đã tính (không bẩn, phiên bản hiện tại, tính xong
 * ≥ 1 giờ), tính lại từ đơn gốc và so từng cột tiền. Lệch ≥ 0,5 đồng → ghi
 * chi tiết + đánh bẩn để worker sửa (tự lành). Kết quả lưu order_ledger_audit
 * cho trang HQ; lệch > 0 là dấu hiệu trigger/worker có lỗ hổng, phải điều tra
 * chứ không chỉ sửa số.
 */
export async function auditLedger(
  sampleSize = 200,
  opts: { minAgeMs?: number } = {}
): Promise<LedgerAuditResult> {
  const t0 = Date.now();
  // Mặc định chỉ lấy dòng tính xong ≥ 1 giờ (đêm): dòng vừa ghi vài giây trước
  // mà đơn còn đang được đồng bộ thì so sánh vô nghĩa. Script/HQ có thể đặt 0.
  const minAgeMs = Math.max(0, opts.minAgeMs ?? 3_600_000);
  // Sổ nhỏ: ORDER BY random(); sổ lớn (ước lượng từ pg_class): TABLESAMPLE để
  // không quét toàn bảng mỗi đêm.
  const est = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
    SELECT COALESCE(sum(c.reltuples), 0)::bigint AS n
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = '"order_ledger"'::regclass
  `);
  const estimated = Number(est[0]?.n ?? 0);
  const eligible = Prisma.sql`"dirtyAt" IS NULL AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int AND "computedAt" <= now() - (${minAgeMs}::int * INTERVAL '1 millisecond')`;
  let sample: { orderId: string }[];
  if (estimated < 200_000) {
    sample = await prisma.$queryRaw<{ orderId: string }[]>(Prisma.sql`
      SELECT "orderId" FROM "order_ledger" WHERE ${eligible} ORDER BY random() LIMIT ${sampleSize}::int
    `);
  } else {
    const pct = Math.min(50, Math.max(0.01, ((sampleSize * 20) / estimated) * 100));
    sample = await prisma.$queryRaw<{ orderId: string }[]>(Prisma.sql`
      SELECT "orderId" FROM "order_ledger" TABLESAMPLE SYSTEM (${pct}::real) WHERE ${eligible} LIMIT ${sampleSize}::int
    `);
  }

  const mismatches: LedgerAuditResult["mismatches"] = [];
  if (sample.length > 0) {
    const ids = sample.map((s) => s.orderId);
    const [orders, stored] = await Promise.all([
      prisma.order.findMany({ where: { id: { in: ids } }, include: LEDGER_INCLUDE }) as Promise<LedgerOrder[]>,
      prisma.orderLedger.findMany({ where: { orderId: { in: ids } } }),
    ]);
    const storedById = new Map(stored.map((s) => [s.orderId, s]));
    for (const o of orders) {
      const s = storedById.get(o.id);
      if (!s) continue;
      const fresh = buildLedgerRows(o).order;
      const diffs = diffLedgerRows(s, fresh);
      if (diffs.length > 0) mismatches.push({ orderId: o.id, orderCode: o.orderCode, diffs });
    }
    if (mismatches.length > 0) {
      await prisma.$executeRaw(Prisma.sql`
        UPDATE "order_ledger" SET "dirtyAt" = clock_timestamp(), "dirtyReason" = 'audit:mismatch'
        WHERE "orderId" IN (${Prisma.join(mismatches.map((m) => m.orderId))})
      `);
    }
  }

  // DÒNG ĐÔI: một đơn nằm ở hai mảnh (đổi ngày tạo đúng lúc worker ghi — đường
  // nóng không còn bước "kéo về mảnh" để khỏi quét 84 mảnh). Giữ dòng có
  // createdDate khớp đơn hiện tại, xóa dòng lạc, đánh bẩn để tính lại.
  const duplicates = await prisma.$queryRaw<{ orderId: string }[]>(Prisma.sql`
    SELECT "orderId" FROM "order_ledger" GROUP BY "orderId" HAVING count(*) > 1 LIMIT 1000
  `);
  if (duplicates.length > 0) {
    const dupIds = duplicates.map((d) => d.orderId);
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM "order_ledger" l
      USING "Order" o
      WHERE l."orderId" = o."id" AND l."orderId" IN (${Prisma.join(dupIds)})
        AND l."createdDate" <> (o."createdAt" + INTERVAL '7 hours')::date
    `);
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM "order_line_ledger" l
      USING "Order" o
      WHERE l."orderId" = o."id" AND l."orderId" IN (${Prisma.join(dupIds)})
        AND l."createdDate" <> (o."createdAt" + INTERVAL '7 hours')::date
    `);
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "order_ledger" SET "dirtyAt" = clock_timestamp(), "dirtyReason" = 'audit:duplicate'
      WHERE "orderId" IN (${Prisma.join(dupIds)})
    `);
  }

  const counters = await prisma.$queryRaw<{ dirty: bigint; stale: bigint; def: bigint }[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM "order_ledger" WHERE "dirtyAt" IS NOT NULL) AS dirty,
      (SELECT count(*) FROM "order_ledger" WHERE "dirtyAt" IS NOT NULL AND "dirtyAt" < now() - (${LEDGER_CLAIM_STALE_MS}::int * INTERVAL '1 millisecond')) AS stale,
      (SELECT count(*) FROM "order_ledger_default") AS def
  `);
  const c = counters[0];
  const result: LedgerAuditResult = {
    sampled: sample.length,
    mismatched: mismatches.length,
    duplicateOrders: duplicates.length,
    dirtyBacklog: Number(c?.dirty ?? 0),
    staleDirty: Number(c?.stale ?? 0),
    defaultRows: Number(c?.def ?? 0),
    durationMs: Date.now() - t0,
    mismatches: mismatches.slice(0, 50),
  };
  await prisma.orderLedgerAudit.create({
    data: {
      durationMs: result.durationMs,
      sampled: result.sampled,
      mismatched: result.mismatched,
      dirtyBacklog: result.dirtyBacklog,
      staleDirty: result.staleDirty,
      defaultRows: result.defaultRows,
      details: { duplicateOrders: result.duplicateOrders, mismatches: result.mismatches } as unknown as Prisma.InputJsonValue,
    },
  });
  return result;
}

// ------------------------------------------------------------
// So khớp: SUM trong DB trên sổ ↔ tính lại trong RAM từ đơn gốc
// (công cụ nghiệm thu giai đoạn 1; dùng bởi route HQ và script)
// ------------------------------------------------------------

/** Đọc TOÀN BỘ đơn của phạm vi theo trang, dựng dòng sổ trong RAM — đường đối soát, KHÔNG phải đường báo cáo. */
export async function buildLedgerRowsInMemory(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  max: number
): Promise<{ rows: OrderLedgerRow[]; truncated: boolean }> {
  const rows: OrderLedgerRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page: LedgerOrder[] = await prisma.order.findMany({
      where: { channel: scope, createdAt: range },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: LEDGER_INCLUDE,
      take: 1000,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const o of page) rows.push(buildLedgerRows(o).order);
    if (page.length < 1000) return { rows, truncated: false };
    if (rows.length >= max) return { rows, truncated: true };
    cursor = page[page.length - 1].id;
  }
}

export interface LedgerCompareDiff {
  group: string;
  metric: string;
  ledger: number;
  recomputed: number;
  diff: number;
}

/** Chênh lệch từng nhóm × cột giữa hai bản tổng; bỏ qua lệch dưới 0,5 đồng. */
export function diffLedgerSummaries(sql: LedgerSummary, mem: LedgerSummary): LedgerCompareDiff[] {
  const out: LedgerCompareDiff[] = [];
  const metrics = [
    "count", "missingCostCount", "lossCount", "returnCount", "totalQuantity",
    ...ORDER_LEDGER_MONEY_COLUMNS,
  ] as const;
  for (const g of LEDGER_GROUP_KEYS) {
    for (const m of metrics) {
      const diff = sql[g][m] - mem[g][m];
      if (Math.abs(diff) > 0.5) out.push({ group: g, metric: m, ledger: sql[g][m], recomputed: mem[g][m], diff });
    }
  }
  return out;
}

export interface LedgerCompareResult {
  freshness: LedgerFreshness & { recomputed: number };
  timing: { ledgerMs: number; recomputeMs: number; recomputedOrders: number; recomputeTruncated: boolean };
  match: boolean;
  diffs: LedgerCompareDiff[];
  ledger: LedgerSummary;
  recomputed: LedgerSummary;
}

/**
 * Hai bản tổng cho cùng phạm vi: (1) SUM trong DB trên sổ; (2) đọc đơn gốc,
 * tính lại trong RAM rồi cộng. `fresh` → tính nốt dòng bẩn của kỳ trước khi so.
 */
export async function compareLedger(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  opts: { fresh?: boolean; maxInline?: number; maxOrders?: number } = {}
): Promise<LedgerCompareResult> {
  const freshness = opts.fresh
    ? await ensureLedgerFresh(scope, range, { maxInline: opts.maxInline ?? 5000 })
    : { ...(await ledgerFreshness(scope, range)), recomputed: 0 };
  const t1 = Date.now();
  const ledger = await ledgerSummary(scope, range);
  const ledgerMs = Date.now() - t1;
  const t2 = Date.now();
  const { rows, truncated } = await buildLedgerRowsInMemory(scope, range, opts.maxOrders ?? 50_000);
  const recomputed = summarizeLedgerRowsInMemory(rows);
  const recomputeMs = Date.now() - t2;
  const diffs = diffLedgerSummaries(ledger, recomputed);
  return {
    freshness,
    timing: { ledgerMs, recomputeMs, recomputedOrders: rows.length, recomputeTruncated: truncated },
    match: diffs.length === 0 && !truncated,
    diffs,
    ledger,
    recomputed,
  };
}

// ------------------------------------------------------------
// Trạng thái cho trang HQ
// ------------------------------------------------------------

export interface LedgerStatus {
  formulaVersion: number;
  rows: number;
  computedRows: number;
  dirty: number;
  oldestDirtyAgeSec: number | null;
  claimed: number;
  staleVersion: number;
  defaultRows: number;
  lineRows: number;
  partitions: { name: string; estimatedRows: number }[];
  lastAudit: { ranAt: Date; sampled: number; mismatched: number; dirtyBacklog: number; staleDirty: number; defaultRows: number } | null;
}

export async function ledgerStatus(): Promise<LedgerStatus> {
  const [main, parts, lastAudit] = await Promise.all([
    prisma.$queryRaw<
      { rows: bigint; computed: bigint; dirty: bigint; oldest: Date | null; claimed: bigint; stale: bigint; def: bigint; lines: bigint }[]
    >(Prisma.sql`
      SELECT
        (SELECT count(*) FROM "order_ledger") AS rows,
        (SELECT count(*) FROM "order_ledger" WHERE "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int AND "dirtyAt" IS NULL) AS computed,
        (SELECT count(*) FROM "order_ledger" WHERE "dirtyAt" IS NOT NULL) AS dirty,
        (SELECT min("dirtyAt") FROM "order_ledger" WHERE "dirtyAt" IS NOT NULL) AS oldest,
        (SELECT count(*) FROM "order_ledger" WHERE "claimedAt" IS NOT NULL) AS claimed,
        (SELECT count(*) FROM "order_ledger" WHERE "dirtyAt" IS NULL AND "formulaVersion" <> ${LEDGER_FORMULA_VERSION}::int) AS stale,
        (SELECT count(*) FROM "order_ledger_default") AS def,
        (SELECT count(*) FROM "order_line_ledger") AS lines
    `),
    prisma.$queryRaw<{ name: string; est: number }[]>(Prisma.sql`
      SELECT c.relname AS name, c.reltuples::float8 AS est
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = '"order_ledger"'::regclass
      ORDER BY c.relname
    `),
    prisma.orderLedgerAudit.findFirst({ orderBy: { ranAt: "desc" } }),
  ]);
  const m = main[0];
  return {
    formulaVersion: LEDGER_FORMULA_VERSION,
    rows: Number(m?.rows ?? 0),
    computedRows: Number(m?.computed ?? 0),
    dirty: Number(m?.dirty ?? 0),
    oldestDirtyAgeSec: m?.oldest ? Math.round((Date.now() - m.oldest.getTime()) / 1000) : null,
    claimed: Number(m?.claimed ?? 0),
    staleVersion: Number(m?.stale ?? 0),
    defaultRows: Number(m?.def ?? 0),
    lineRows: Number(m?.lines ?? 0),
    partitions: parts.map((p) => ({ name: p.name, estimatedRows: Math.max(0, Math.round(Number(p.est))) })),
    lastAudit: lastAudit
      ? {
          ranAt: lastAudit.ranAt,
          sampled: lastAudit.sampled,
          mismatched: lastAudit.mismatched,
          dirtyBacklog: lastAudit.dirtyBacklog,
          staleDirty: lastAudit.staleDirty,
          defaultRows: lastAudit.defaultRows,
        }
      : null,
  };
}

// ------------------------------------------------------------
// Báo cáo dòng tiền: ba bảng bóc GROUP BY trong database (lib/cash-flow-totals.ts)
// ------------------------------------------------------------

/**
 * Bóc theo chiều cho nhóm ĐƠN TÍNH DOANH THU của phạm vi — một câu SELECT mỗi
 * chiều, chỉ cộng dòng đã tính bằng phiên bản công thức hiện tại (như
 * ledgerSummary). `byDaySince` = chỉ lấy chuỗi ngày từ mốc này (biểu đồ 14
 * ngày) để không trả về cả năm khi kỳ dài.
 */
export async function ledgerCashFlowBreakdown(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  opts: { byDaySince?: string } = {}
): Promise<LedgerCashFlowBreakdown> {
  const where = Prisma.sql`${ledgerScopeSql(scope, range)}
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND "countsAsRevenue"`;
  const [cogs, gmv, days] = await Promise.all([
    prisma.$queryRaw<{ key: string; v: unknown }[]>(Prisma.sql`
      SELECT "channelName"::text AS key, COALESCE(sum("costSnapshot"), 0) AS v
      FROM "order_ledger" WHERE ${where}
      GROUP BY "channelName"
    `),
    prisma.$queryRaw<{ key: string; v: unknown }[]>(Prisma.sql`
      SELECT "channelId" AS key, COALESCE(sum(${Prisma.raw(ADS_CHARGED_IN_ORDER_SQL)}), 0) AS v
      FROM "order_ledger" WHERE ${where} AND ("feeGmvMax" <> 0 OR "adWalletTopup" <> 0)
      GROUP BY "channelId"
    `),
    prisma.$queryRaw<{ key: Date; rev: unknown; cogs: unknown }[]>(Prisma.sql`
      SELECT "createdDate" AS key, COALESCE(sum("platformRevenue"), 0) AS rev, COALESCE(sum("costSnapshot"), 0) AS cogs
      FROM "order_ledger" WHERE ${where}
      ${opts.byDaySince ? Prisma.sql`AND "createdDate" >= ${dayParam(opts.byDaySince)}` : Prisma.empty}
      GROUP BY "createdDate"
    `),
  ]);
  const byDay = new Map<string, { platformRevenue: number; costSnapshot: number }>();
  for (const d of days) {
    // Cột DATE về dạng Date lúc 00:00 UTC → lấy đúng chuỗi yyyy-mm-dd, không đổi giờ VN.
    const key = d.key instanceof Date ? d.key.toISOString().slice(0, 10) : String(d.key).slice(0, 10);
    byDay.set(key, { platformRevenue: Number(d.rev), costSnapshot: Number(d.cogs) });
  }
  return {
    cogsByChannelName: new Map(cogs.map((r) => [r.key, Number(r.v)])),
    adsChargedByChannelId: new Map(gmv.map((r) => [r.key, Number(r.v)])),
    byDay,
  };
}

// ------------------------------------------------------------
// Thất thu hàng mất/hỏng (lib/damaged-loss.ts) — 13/11/2026
// ------------------------------------------------------------

/** Trần số dòng sổ của đơn hỏng được tính nốt ngay trong một lượt đọc báo cáo (mặc định tự chọn: bằng một lô ghi của ensureLedgerFresh). */
const DAMAGED_FRESHEN_MAX = 200;

/**
 * Dòng "Thất thu hàng mất/hỏng" của phạm vi — KỲ GHI NHẬN = NGÀY KHO BÁO HỎNG
 * (anh Trung chốt 20/11/2026, lib/damaged-loss.ts). Hai câu đọc trên hai trục:
 *   1. Trục NGÀY BÁO HỎNG: đi từ tập nhỏ "đơn kho đã báo hỏng / xóa sổ" của các
 *      gian trong phạm vi (chỉ mục một phần "Order_return_damaged_idx"), lọc mốc
 *      báo hỏng theo kỳ, nối sang sổ cái bằng đúng khóa chính (createdDate, orderId)
 *      để lấy số tiền — không quét sổ theo kỳ. Điều kiện trạng thái lặp lại trên
 *      dòng sổ: số tiền chỉ đúng khi sổ đã tính lại sau lần đổi trạng thái.
 *   2. Trục NGÀY TẠO ĐƠN (như mọi dòng khác): giá vốn hàng hỏng đang nằm trong
 *      giá vốn của đơn tính doanh thu tạo trong kỳ → tách khỏi dòng Giá vốn.
 * `byDaySince` = có dựng chuỗi ngày của phần trừ thêm (`outside`) từ mốc này.
 */
export async function ledgerDamagedLoss(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  opts: { byDaySince?: string } = {}
): Promise<DamagedLoss> {
  const version = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  const damagedAt = Prisma.raw(damagedAtSql("o."));
  // Cùng nghĩa với `channel: scope` của Prisma, viết trên bảng đơn.
  const orderScope: Prisma.Sql[] = [
    Prisma.sql`o."channelId" IN (
      SELECT c."id" FROM "Channel" c
      WHERE c."userId" = ${scope.userId}
        ${scope.channelName ? Prisma.sql`AND c."channelName" = ${scope.channelName}::"ChannelName"` : Prisma.empty}
    )`,
  ];
  if (typeof scope.id === "string") {
    orderScope.push(Prisma.sql`o."channelId" = ${scope.id}`);
  } else if (scope.id && "in" in scope.id) {
    if (scope.id.in.length === 0) orderScope.push(Prisma.sql`FALSE`);
    else orderScope.push(Prisma.sql`o."channelId" IN (${Prisma.join(scope.id.in)})`);
  }
  if (range) {
    orderScope.push(
      Prisma.sql`${damagedAt} >= ${tsParam(range.gte)} AND ${damagedAt} <= ${tsParam(range.lte)}`
    );
  }
  // Đơn kho báo hỏng trong kỳ ⋈ dòng sổ của chính đơn đó (khóa chính → Postgres chỉ chạm
  // đúng mảnh tháng của từng đơn). "stale" = dòng sổ còn bẩn / mang phiên bản cũ: đơn vừa
  // báo hỏng mà worker chưa kịp tính lại — và vì đơn thường TẠO ngoài kỳ đang xem nên
  // ensureLedgerFresh của báo cáo (quét theo ngày tạo) không tính nốt giúp.
  const damagedFrom = Prisma.sql`
      FROM "Order" o
      JOIN "order_ledger" l
        ON l."orderId" = o."id" AND l."createdDate" = (o."createdAt" + INTERVAL '7 hours')::date
      WHERE ${Prisma.raw(damagedLossWhereSql("o."))}
        AND ${Prisma.join(orderScope, " AND ")}`;
  const staleSql = Prisma.sql`(l."dirtyAt" IS NOT NULL OR l."formulaVersion" <> ${version})`;
  const freshSql = Prisma.sql`(${Prisma.raw(damagedLossWhereSql("l."))} AND l."formulaVersion" = ${version})`;
  const readDamaged = () =>
    prisma.$queryRaw<{ day: Date; n: unknown; v: unknown; stale: unknown }[]>(Prisma.sql`
      SELECT (${damagedAt} + INTERVAL '7 hours')::date AS day,
             count(*) FILTER (WHERE ${freshSql}) AS n,
             COALESCE(sum(${Prisma.raw(damagedLossAmountSql("l."))}) FILTER (WHERE ${freshSql}), 0) AS v,
             count(*) FILTER (WHERE ${staleSql}) AS stale
      ${damagedFrom}
      GROUP BY 1
    `);
  const readInActive = () =>
    prisma.$queryRaw<{ ch: string; day: Date; v: unknown }[]>(Prisma.sql`
      SELECT "channelName"::text AS ch, "createdDate" AS day,
             COALESCE(sum(${Prisma.raw(damagedLossAmountSql())}), 0) AS v
      FROM "order_ledger"
      WHERE ${ledgerScopeSql(scope, range)}
        AND "formulaVersion" = ${version}
        AND ${Prisma.raw(damagedLossWhereSql())}
        AND "countsAsRevenue"
      GROUP BY "channelName", "createdDate"
    `);
  let [damagedDays, inActive] = await Promise.all([readDamaged(), readInActive()]);
  if (damagedDays.some((d) => Number(d.stale) > 0)) {
    // Tính nốt ngay các dòng đó (tập nhỏ: đơn hỏng của kỳ; trần DAMAGED_FRESHEN_MAX) rồi đọc
    // lại. Ghi theo đúng luật của worker: chỉ xóa mốc bẩn khi mốc chưa đổi từ lúc đọc.
    const stale = await prisma.$queryRaw<{ orderId: string; dirtyAt: Date | null }[]>(Prisma.sql`
      SELECT l."orderId", l."dirtyAt"
      ${damagedFrom}
        AND ${staleSql}
      LIMIT ${DAMAGED_FRESHEN_MAX}::int
    `);
    await recomputeLedgerOrders(stale);
    [damagedDays, inActive] = await Promise.all([readDamaged(), readInActive()]);
  }
  // Cột DATE về dạng Date lúc 00:00 UTC → lấy đúng chuỗi yyyy-mm-dd, không đổi giờ VN.
  const dayKey = (d: Date | string) =>
    d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  return buildDamagedLoss({
    damagedDays: damagedDays.map((d) => ({
      day: dayKey(d.day),
      count: Number(d.n),
      amount: Number(d.v),
    })),
    inActive: inActive.map((g) => ({
      channelName: g.ch,
      day: dayKey(g.day),
      amount: Number(g.v),
    })),
    byDaySince: opts.byDaySince,
  });
}

// ------------------------------------------------------------
// Tổng quan: hai bảng bóc GROUP BY trong database (lib/overview-totals.ts)
// ------------------------------------------------------------

/**
 * Bóc nhóm ĐƠN TÍNH DOANH THU của phạm vi theo GIAN và theo NGÀY PHÁT SINH
 * (giờ VN). `byDaySince` = chỉ lấy chuỗi ngày từ mốc này (trục biểu đồ ≤ 90
 * ngày) để kỳ dài không trả cả năm. Cùng `formulaVersion` với ledgerSummary.
 */
export async function ledgerOverviewBreakdown(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  opts: { byDaySince?: string } = {}
): Promise<LedgerOverviewBreakdown> {
  const where = Prisma.sql`${ledgerScopeSql(scope, range)}
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND "countsAsRevenue"`;
  const [channels, days] = await Promise.all([
    // Hai nhóm nguồn bán (lib/finance-definitions.ts salesSourceOf) cộng NGAY trong câu gom theo gian này:
    // cùng WHERE, cùng lượt đọc, không thêm câu nào cho thẻ "Doanh số theo nguồn" của Tổng quan.
    prisma.$queryRaw<
      {
        key: string; n: unknown; rev: unknown; gmv: unknown; prof: unknown;
        an: unknown; arev: unknown; afee: unknown; aprof: unknown; pn: unknown; prev: unknown; pprof: unknown;
      }[]
    >(Prisma.sql`
      SELECT "channelId" AS key, count(*) AS n,
             COALESCE(sum("revenueGross"), 0) AS rev, COALESCE(sum(${Prisma.raw(ADS_CHARGED_IN_ORDER_SQL)}), 0) AS gmv,
             count(*) FILTER (WHERE ${Prisma.raw(SALES_SOURCE_AFFILIATE_SQL)}) AS an,
             COALESCE(sum("revenueGross") FILTER (WHERE ${Prisma.raw(SALES_SOURCE_AFFILIATE_SQL)}), 0) AS arev,
             COALESCE(sum("feeAffiliate"), 0) AS afee,
             COALESCE(sum("profitAfterTax"), 0) AS prof,
             COALESCE(sum("profitAfterTax") FILTER (WHERE ${Prisma.raw(SALES_SOURCE_AFFILIATE_SQL)}), 0) AS aprof,
             count(*) FILTER (WHERE ${Prisma.raw(SALES_SOURCE_PENDING_SQL)}) AS pn,
             COALESCE(sum("revenueGross") FILTER (WHERE ${Prisma.raw(SALES_SOURCE_PENDING_SQL)}), 0) AS prev,
             COALESCE(sum("profitAfterTax") FILTER (WHERE ${Prisma.raw(SALES_SOURCE_PENDING_SQL)}), 0) AS pprof
      FROM "order_ledger" WHERE ${where}
      GROUP BY "channelId"
    `),
    prisma.$queryRaw<{ key: Date; n: unknown; rev: unknown; cogs: unknown; ded: unknown }[]>(Prisma.sql`
      SELECT "createdDate" AS key, count(*) AS n,
             COALESCE(sum("revenueGross"), 0) AS rev, COALESCE(sum("costSnapshot"), 0) AS cogs,
             COALESCE(sum("platformDeduction"), 0) AS ded
      FROM "order_ledger" WHERE ${where}
      ${opts.byDaySince ? Prisma.sql`AND "createdDate" >= ${dayParam(opts.byDaySince)}` : Prisma.empty}
      GROUP BY "createdDate"
    `),
  ]);
  const byDay: LedgerOverviewBreakdown["byDay"] = new Map();
  for (const d of days) {
    // Cột DATE về dạng Date lúc 00:00 UTC → lấy đúng chuỗi yyyy-mm-dd, không đổi giờ VN.
    const key = d.key instanceof Date ? d.key.toISOString().slice(0, 10) : String(d.key).slice(0, 10);
    byDay.set(key, {
      count: Number(d.n),
      revenueGross: Number(d.rev),
      costSnapshot: Number(d.cogs),
      platformDeduction: Number(d.ded),
    });
  }
  return {
    byChannelId: new Map(
      channels.map((r) => [
        r.key,
        {
          count: Number(r.n),
          revenueGross: Number(r.rev),
          adsCharged: Number(r.gmv),
          profit: Number(r.prof),
          affiliateCount: Number(r.an),
          affiliateRevenue: Number(r.arev),
          affiliateFee: Number(r.afee),
          affiliateProfit: Number(r.aprof),
          pendingCount: Number(r.pn),
          pendingRevenue: Number(r.prev),
          pendingProfit: Number(r.pprof),
        },
      ])
    ),
    byDay,
  };
}

// ------------------------------------------------------------
// Lãi/Lỗ thực hiện: danh sách phân trang + tổng kết theo bộ lọc của bảng
// (lib/realized-pnl-totals.ts, docs/SO-CAI-DON.md mục 9.3)
// ------------------------------------------------------------

/** WHERE của bảng Lãi/Lỗ trên sổ: phạm vi gian + kỳ + bộ lọc; chỉ dòng đã tính bằng công thức hiện tại. */
function ledgerPnlWhere(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  f: LedgerPnlFilter,
  /** Bí danh bảng khi câu có JOIN (Tổng quan Lợi nhuận nối sổ dòng hàng). */
  alias?: string
): Prisma.Sql {
  const a = alias ? Prisma.raw(`${alias}.`) : Prisma.empty;
  const parts: Prisma.Sql[] = [
    ledgerScopeSql(scope, range, { alias }),
    Prisma.sql`${a}"formulaVersion" = ${LEDGER_FORMULA_VERSION}::int`,
  ];
  if (f.shippingStatus) parts.push(Prisma.sql`${a}"shippingStatus" = ${f.shippingStatus}::"ShippingStatus"`);
  if (f.returnsOnly) parts.push(Prisma.sql`${a}"returnType" IS NOT NULL`);
  if (f.lossOnly) parts.push(Prisma.sql`${a}"isLoss"`);
  if (f.settledOnly) parts.push(Prisma.sql`${a}"isSettled"`);
  // Chứa chuỗi, không phân biệt hoa thường — chỉ mục GIN trigram
  // "order_ledger_orderCode_trgm_idx" phục vụ mẫu từ 3 ký tự trở lên.
  if (f.search) parts.push(Prisma.sql`${a}"orderCode" ILIKE ${`%${escapeLike(f.search)}%`}`);
  return Prisma.join(parts, " AND ");
}

/**
 * MỘT TRANG mã đơn của bảng Lãi/Lỗ, mới nhất trước (createdAt, orderId giảm
 * dần — cùng thứ tự với đường cũ). `cursor` = đọc tiếp SAU dòng đó (xuất Excel:
 * trang nào cũng rẻ như trang đầu nhờ chỉ mục ownerId + createdAt + orderId);
 * không có cursor thì dùng `offset` (lật trang trên giao diện).
 */
export async function ledgerPnlList(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter,
  page: { limit: number; offset?: number; cursor?: PnlListCursor | null }
): Promise<{ orderId: string; createdAt: Date }[]> {
  const limit = Math.max(1, Math.floor(page.limit));
  const offset = page.cursor ? 0 : Math.max(0, Math.floor(page.offset ?? 0));
  return prisma.$queryRaw<{ orderId: string; createdAt: Date }[]>(Prisma.sql`
    SELECT "orderId", "createdAt"
    FROM "order_ledger"
    WHERE ${ledgerPnlWhere(scope, range, filter)}
      ${page.cursor
        ? Prisma.sql`AND ("createdAt", "orderId") < (${tsParam(page.cursor.createdAt)}, ${page.cursor.orderId})`
        : Prisma.empty}
    ORDER BY "createdAt" DESC, "orderId" DESC
    LIMIT ${limit}::int OFFSET ${offset}::int
  `);
}

/**
 * TỔNG KẾT của toàn bộ đơn khớp lọc — ba câu cộng trong database: tổng, theo
 * sàn, theo ngày phát sinh (từ `byDaySince` — đầu trục biểu đồ). Cùng phép cộng
 * với pnlSummaryTotalsFromLedgerRows (test khóa hai bên bằng nhau).
 */
export async function ledgerPnlSummary(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter,
  opts: { byDaySince?: string } = {}
): Promise<PnlSummaryTotals> {
  const where = ledgerPnlWhere(scope, range, filter);
  // Lợi nhuận = Σ profitAfterTax MỌI đơn khớp lọc — đơn thiếu giá vốn tính như giá
  // vốn 0 (04/11/2026, lib/finance-definitions.ts); trước đó FILTER (WHERE NOT "missingCostPrice").
  const profit = Prisma.raw(`COALESCE(sum("profitAfterTax"), 0)`);
  const returnCount = Prisma.raw(`count(*) FILTER (WHERE "returnType" IS NOT NULL)`);
  const returnLoss = Prisma.raw(
    `COALESCE(sum("returnLossCost" + "returnLossPlatformKept" + "returnLossRefund") FILTER (WHERE "returnType" IS NOT NULL), 0)`
  );
  const [totals, platforms, days] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT count(*) AS "count",
             count(*) FILTER (WHERE "isSettled") AS "settledCount",
             COALESCE(sum("netRevenue"), 0) AS "netRevenue",
             ${returnCount} AS "returnCount",
             COALESCE(sum("refundedAmount"), 0) AS "refundedAmount",
             COALESCE(sum("revenueGross"), 0) AS "revenueGross",
             COALESCE(sum("platformTax"), 0) AS "platformTax",
             ${profit} AS "profit",
             count(*) FILTER (WHERE "missingCostPrice") AS "missingCostCount",
             COALESCE(sum("returnLossCost") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlCost",
             COALESCE(sum("returnLossPlatformKept") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlKept",
             COALESCE(sum("returnLossRefund") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlRefund"
      FROM "order_ledger" WHERE ${where}
    `),
    prisma.$queryRaw<{ key: string; n: unknown; profit: unknown; rc: unknown; rl: unknown }[]>(Prisma.sql`
      SELECT "channelName"::text AS key, count(*) AS n, ${profit} AS profit, ${returnCount} AS rc, ${returnLoss} AS rl
      FROM "order_ledger" WHERE ${where}
      GROUP BY "channelName"
    `),
    prisma.$queryRaw<{ key: Date; n: unknown; profit: unknown; rc: unknown; rl: unknown }[]>(Prisma.sql`
      SELECT "createdDate" AS key, count(*) AS n, ${profit} AS profit, ${returnCount} AS rc, ${returnLoss} AS rl
      FROM "order_ledger" WHERE ${where}
      ${opts.byDaySince ? Prisma.sql`AND "createdDate" >= ${dayParam(opts.byDaySince)}` : Prisma.empty}
      GROUP BY "createdDate"
    `),
  ]);
  const r = totals[0] ?? {};
  const num = (k: string) => Number(r[k] ?? 0);
  const out = emptyPnlSummaryTotals();
  out.count = num("count");
  out.settledCount = num("settledCount");
  out.netRevenue = num("netRevenue");
  out.returnCount = num("returnCount");
  out.refundedAmount = num("refundedAmount");
  out.revenueGross = num("revenueGross");
  out.platformTax = num("platformTax");
  out.profit = num("profit");
  out.missingCostCount = num("missingCostCount");
  out.returnLoss = { costLoss: num("rlCost"), platformKept: num("rlKept"), refundLoss: num("rlRefund") };
  for (const p of platforms) {
    out.byPlatform.set(p.key, {
      count: Number(p.n),
      profit: Number(p.profit),
      returnCount: Number(p.rc),
      returnLoss: Number(p.rl),
    });
  }
  for (const d of days) {
    const key = d.key instanceof Date ? d.key.toISOString().slice(0, 10) : String(d.key).slice(0, 10);
    out.byDay.set(key, {
      profit: Number(d.profit),
      returnLoss: Number(d.rl),
      orderCount: Number(d.n),
      returnCount: Number(d.rc),
    });
  }
  return out;
}

// ------------------------------------------------------------
// TỔNG QUAN LỢI NHUẬN của trang Lãi/Lỗ (lib/realized-pnl-insights.ts,
// docs/LAI-LO-TONG-QUAN-LOI-NHUAN.md, 08/11/2026): mọi khối đều là một câu
// SUM/GROUP BY trên sổ với ĐÚNG bộ lọc của bảng (ledgerPnlWhere) — kỳ này và
// kỳ liền trước gọi cùng hàm với range khác nhau.
// ------------------------------------------------------------

const PNL_RETURN_LOSS = Prisma.raw(
  `COALESCE(sum("returnLossCost" + "returnLossPlatformKept" + "returnLossRefund") FILTER (WHERE "returnType" IS NOT NULL), 0)`
);

/** Bộ tổng một kỳ cho thẻ KPI (count, lãi, doanh thu thực nhận, hoàn, lỗ). */
export async function ledgerPnlPeriodTotals(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<PnlPeriodTotals> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT count(*) AS "count",
           count(*) FILTER (WHERE "isSettled") AS "settledCount",
           COALESCE(sum("netRevenue"), 0) AS "netRevenue",
           COALESCE(sum("profitAfterTax"), 0) AS "profit",
           count(*) FILTER (WHERE "returnType" IS NOT NULL) AS "returnCount",
           COALESCE(sum("returnLossCost") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlCost",
           COALESCE(sum("returnLossPlatformKept") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlKept",
           COALESCE(sum("returnLossRefund") FILTER (WHERE "returnType" IS NOT NULL), 0) AS "rlRefund",
           count(*) FILTER (WHERE "isLoss") AS "lossCount",
           COALESCE(sum("profitAfterTax") FILTER (WHERE "isLoss"), 0) AS "lossAmount",
           count(*) FILTER (WHERE "missingCostPrice") AS "missingCostCount"
    FROM "order_ledger" WHERE ${ledgerPnlWhere(scope, range, filter)}
  `);
  const r = rows[0] ?? {};
  const num = (k: string) => Number(r[k] ?? 0);
  const rl = { costLoss: num("rlCost"), platformKept: num("rlKept"), refundLoss: num("rlRefund") };
  return {
    count: num("count"),
    settledCount: num("settledCount"),
    netRevenue: num("netRevenue"),
    profit: num("profit"),
    returnCount: num("returnCount"),
    returnLoss: { ...rl, total: rl.costLoss + rl.platformKept + rl.refundLoss },
    lossCount: num("lossCount"),
    lossAmount: num("lossAmount"),
    missingCostCount: num("missingCostCount"),
  };
}

/** Theo NGÀY PHÁT SINH (giờ VN) — khóa "yyyy-mm-dd". */
export async function ledgerPnlDaily(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<Map<string, DailyPoint>> {
  const rows = await prisma.$queryRaw<{ key: Date | string; n: unknown; profit: unknown; net: unknown; rl: unknown }[]>(Prisma.sql`
    SELECT "createdDate" AS key, count(*) AS n, COALESCE(sum("profitAfterTax"), 0) AS profit,
           COALESCE(sum("netRevenue"), 0) AS net, ${PNL_RETURN_LOSS} AS rl
    FROM "order_ledger" WHERE ${ledgerPnlWhere(scope, range, filter)}
    GROUP BY "createdDate"
  `);
  const out = new Map<string, DailyPoint>();
  for (const d of rows) {
    const key = d.key instanceof Date ? d.key.toISOString().slice(0, 10) : String(d.key).slice(0, 10);
    out.set(key, {
      date: key,
      profit: Number(d.profit),
      netRevenue: Number(d.net),
      orderCount: Number(d.n),
      returnLoss: Number(d.rl),
    });
  }
  return out;
}

/** Theo SÀN: đơn, lãi, doanh thu thực nhận, hoàn, thất thu, đơn lỗ. */
export async function ledgerPnlByPlatform(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<PnlPlatformTotals[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT "channelName"::text AS key, count(*) AS n,
           COALESCE(sum("profitAfterTax"), 0) AS profit,
           COALESCE(sum("netRevenue"), 0) AS "netRevenue",
           count(*) FILTER (WHERE "returnType" IS NOT NULL) AS rc,
           ${PNL_RETURN_LOSS} AS rl,
           count(*) FILTER (WHERE "isLoss") AS "lossCount"
    FROM "order_ledger" WHERE ${ledgerPnlWhere(scope, range, filter)}
    GROUP BY "channelName"
  `);
  return rows.map((r) => ({
    key: String(r.key),
    count: Number(r.n),
    profit: Number(r.profit),
    netRevenue: Number(r.netRevenue),
    returnCount: Number(r.rc),
    returnLoss: Number(r.rl),
    lossCount: Number(r.lossCount),
  }));
}

/**
 * Phân bố đơn theo BẬC BIÊN LÃI (lãi / doanh thu thực nhận) — CÙNG luật với
 * marginBucketKey (lib/realized-pnl-insights.ts; test khóa hai bên bằng nhau).
 * So bằng phép nhân để không chia cho 0 và không mất số lẻ.
 */
export async function ledgerPnlMarginBuckets(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<PnlMarginBucketRow[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT CASE
             WHEN "netRevenue" <= 0 THEN 'none'
             WHEN "profitAfterTax" < 0 THEN 'loss'
             WHEN "profitAfterTax" * 10 < "netRevenue" THEN 'm0'
             WHEN "profitAfterTax" * 5 < "netRevenue" THEN 'm10'
             WHEN "profitAfterTax" * 10 < "netRevenue" * 3 THEN 'm20'
             WHEN "profitAfterTax" * 2 < "netRevenue" THEN 'm30'
             ELSE 'm50'
           END AS key,
           count(*) AS n,
           COALESCE(sum("profitAfterTax"), 0) AS profit,
           COALESCE(sum("netRevenue"), 0) AS "netRevenue"
    FROM "order_ledger" WHERE ${ledgerPnlWhere(scope, range, filter)}
    GROUP BY 1
  `);
  return rows.map((r) => ({
    key: String(r.key) as PnlMarginBucketRow["key"],
    count: Number(r.n),
    profit: Number(r.profit),
    netRevenue: Number(r.netRevenue),
  }));
}

/** Đơn phát sinh theo THỨ × GIỜ (giờ VN) — "giờ vàng". createdAt lưu UTC. */
export async function ledgerPnlHeatmap(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<PnlHeatCell[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT extract(isodow FROM ("createdAt" + INTERVAL '7 hours'))::int AS dow,
           extract(hour FROM ("createdAt" + INTERVAL '7 hours'))::int AS hour,
           count(*) AS n,
           COALESCE(sum("profitAfterTax"), 0) AS profit
    FROM "order_ledger" WHERE ${ledgerPnlWhere(scope, range, filter)}
    GROUP BY 1, 2
  `);
  return rows.map((r) => ({
    dow: Number(r.dow),
    hour: Number(r.hour),
    count: Number(r.n),
    profit: Number(r.profit),
  }));
}

/**
 * TOP SẢN PHẨM theo LÃI, kỳ này so kỳ trước — một câu trên sổ DÒNG HÀNG nối sổ
 * đơn để áp đúng bộ lọc của bảng. Mã = mã kho (Product.skuCode) khi dòng đã
 * nối, không thì mã sàn — cùng khóa với Lãi/Lỗ theo SKU (ledgerSkuAgg). Lãi
 * của dòng = profitAfterTax đã phân bổ theo tỷ trọng giá trị dòng (cột sổ).
 * FULL JOIN để mã bán kỳ trước mà kỳ này im (tụt hẳn) vẫn vào bảng "Giảm mạnh".
 * Xếp hạng bằng window TRONG database, chỉ trả về ≤ 4 × TOP_PRODUCT_LIMIT dòng.
 */
export async function ledgerPnlTopProducts(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  prevRange: DateRangeFilter | undefined,
  filter: LedgerPnlFilter
): Promise<PnlTopProducts> {
  const limit = TOP_PRODUCT_LIMIT;
  const minOrders = TOP_PRODUCT_MIN_ORDERS;
  const agg = (r: DateRangeFilter | undefined) => Prisma.sql`
    SELECT COALESCE(p."skuCode", l."channelSku") AS key,
           (array_agg(l."productName" ORDER BY l."createdAt" DESC, l."orderId" DESC, l."orderItemId"))[1] AS name,
           max(p."imageUrl") AS img,
           count(DISTINCT l."orderId") AS orders,
           COALESCE(sum(l."quantity"), 0) AS qty,
           COALESCE(sum(l."returnedQuantity"), 0) AS retqty,
           COALESCE(sum(l."lineGross"), 0) AS revenue,
           COALESCE(sum(l."lineCost"), 0) AS cost,
           COALESCE(sum(l."profitAfterTax"), 0) AS profit
    FROM "order_line_ledger" l
    JOIN "order_ledger" o ON o."createdDate" = l."createdDate" AND o."orderId" = l."orderId"
    LEFT JOIN "Product" p ON p."id" = l."productId"
    WHERE ${ledgerPnlWhere(scope, r, filter, "o")}
      AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
    GROUP BY 1`;
  const prevSql = prevRange
    ? agg(prevRange)
    : Prisma.sql`SELECT NULL::text AS key, NULL::text AS name, NULL::text AS img, 0::bigint AS orders,
                        0::numeric AS qty, 0::numeric AS retqty, 0::numeric AS revenue, 0::numeric AS cost, 0::numeric AS profit
                 WHERE FALSE`;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    WITH cur AS (${agg(range)}),
         prev AS (${prevSql}),
         j AS (
           SELECT COALESCE(cur.key, prev.key) AS key,
                  COALESCE(cur.name, prev.name) AS name,
                  COALESCE(cur.img, prev.img) AS img,
                  COALESCE(cur.orders, 0) AS orders, COALESCE(cur.qty, 0) AS qty, COALESCE(cur.retqty, 0) AS retqty,
                  COALESCE(cur.revenue, 0) AS revenue, COALESCE(cur.cost, 0) AS cost, COALESCE(cur.profit, 0) AS profit,
                  (prev.key IS NOT NULL) AS has_prev,
                  COALESCE(prev.orders, 0) AS p_orders, COALESCE(prev.qty, 0) AS p_qty,
                  COALESCE(prev.revenue, 0) AS p_revenue, COALESCE(prev.profit, 0) AS p_profit,
                  COALESCE(cur.profit, 0) - COALESCE(prev.profit, 0) AS delta
           FROM cur FULL JOIN prev ON prev.key = cur.key
         ),
         r AS (
           SELECT j.*,
                  row_number() OVER (ORDER BY profit DESC, revenue DESC) AS rk_profit,
                  row_number() OVER (ORDER BY profit ASC, revenue DESC) AS rk_loss,
                  row_number() OVER (ORDER BY delta DESC, profit DESC) AS rk_rise,
                  row_number() OVER (ORDER BY delta ASC, p_profit DESC) AS rk_fall,
                  count(*) FILTER (WHERE orders > 0) OVER () AS sku_count
           FROM j
         )
    SELECT * FROM r
    WHERE (rk_profit <= ${limit}::int AND orders > 0)
       OR (rk_loss <= ${limit}::int AND profit < 0)
       OR (rk_rise <= ${limit}::int AND delta > 0 AND orders >= ${minOrders}::int)
       OR (rk_fall <= ${limit}::int AND delta < 0 AND (orders >= ${minOrders}::int OR p_orders >= ${minOrders}::int))
  `);
  const toRow = (r: Record<string, unknown>): PnlTopProductRow => ({
    sku: String(r.key),
    productName: String(r.name ?? r.key),
    imageUrl: (r.img as string | null) ?? null,
    orders: Number(r.orders),
    quantity: Number(r.qty),
    returnedQuantity: Number(r.retqty),
    revenue: Number(r.revenue),
    cost: Number(r.cost),
    profit: Number(r.profit),
    prev: r.has_prev
      ? { orders: Number(r.p_orders), quantity: Number(r.p_qty), revenue: Number(r.p_revenue), profit: Number(r.p_profit) }
      : null,
  });
  const num = (r: Record<string, unknown>, k: string) => Number(r[k] ?? 0);
  const pick = (rank: string, keep: (r: Record<string, unknown>) => boolean) =>
    rows
      .filter((r) => num(r, rank) <= limit && keep(r))
      .sort((a, b) => num(a, rank) - num(b, rank))
      .map(toRow);
  return {
    byProfit: pick("rk_profit", (r) => num(r, "orders") > 0),
    byLoss: pick("rk_loss", (r) => num(r, "profit") < 0),
    rising: pick("rk_rise", (r) => num(r, "delta") > 0 && num(r, "orders") >= minOrders),
    falling: pick(
      "rk_fall",
      (r) => num(r, "delta") < 0 && (num(r, "orders") >= minOrders || num(r, "p_orders") >= minOrders)
    ),
    skuCount: rows.length ? Number(rows[0].sku_count) : 0,
  };
}

// ------------------------------------------------------------
// Thuế: đối soát kỳ + số liệu kê khai theo sàn (lib/tax-totals.ts,
// docs/SO-CAI-DON.md mục 9.4)
// ------------------------------------------------------------

/** Tổng các đơn KHÔNG HỦY của kỳ (theo ngày tạo) cho /api/tax/report — một câu SELECT. */
export async function ledgerTaxReportTotals(
  scope: ChannelScope,
  range: DateRangeFilter | undefined
): Promise<TaxReportTotals> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT count(*) AS "orderCount",
           count(*) FILTER (WHERE "isSettled") AS "settledCount",
           COALESCE(sum("revenueGross"), 0) AS "grossRevenue",
           COALESCE(sum("profitAfterTax"), 0) AS "profit",
           COALESCE(sum("platformTax") FILTER (WHERE "isSettled"), 0) AS "platformTaxActual",
           COALESCE(sum("platformRevenue") FILTER (WHERE NOT "isSettled"), 0) AS "unsettledPlatformRevenue",
           count(*) FILTER (WHERE "missingCostPrice") AS "missingCostCount"
    FROM "order_ledger"
    WHERE ${ledgerScopeSql(scope, range)}
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND "shippingStatus" <> 'CANCELLED'
  `);
  const r = rows[0] ?? {};
  const num = (k: string) => Number(r[k] ?? 0);
  return {
    orderCount: num("orderCount"),
    settledCount: num("settledCount"),
    grossRevenue: num("grossRevenue"),
    profit: num("profit"),
    platformTaxActual: num("platformTaxActual"),
    unsettledPlatformRevenue: num("unsettledPlatformRevenue"),
    missingCostCount: num("missingCostCount"),
  };
}

const DECLARATION_COLS = Prisma.raw(
  `"channelName", "isSettled", "revenueGross", "sellerVoucher" + "comboDiscount" AS "sellerVoucher", "refundedAmount", "platformTax"`
);
/** Doanh thu tính thuế của MỘT đơn = max(0, tiền hàng − giảm giá người bán − hoàn). */
const DECLARATION_TAXABLE = Prisma.raw(`GREATEST(0, "revenueGross" - "sellerVoucher" - "refundedAmount")`);

/**
 * TẬP ĐƠN của số liệu kê khai (dùng chung cho bảng theo sàn và sổ doanh thu theo
 * ngày — hai nơi không được lệch tập đơn). `cols(axis)` = danh sách cột của từng
 * nhánh; `axis` cho biết nhánh đó xếp ngày theo mốc giao hay ngày tạo.
 */
function declarationSourceSql(
  scope: ChannelScope,
  range: DateRangeFilter,
  basis: "delivered" | "created",
  cols: (axis: "delivered" | "created") => Prisma.Sql
): Prisma.Sql {
  const fv = Prisma.sql`"formulaVersion" = ${LEDGER_FORMULA_VERSION}::int`;
  return basis === "delivered"
    ? Prisma.sql`
          SELECT ${cols("delivered")}, FALSE AS "missing" FROM "order_ledger"
          WHERE ${ledgerScopeSql(scope, range, { axis: "delivered" })}
            AND ${fv} AND "shippingStatus" = 'DELIVERED'
          UNION ALL
          SELECT ${cols("created")}, TRUE AS "missing" FROM "order_ledger"
          WHERE ${ledgerScopeSql(scope, range)}
            AND ${fv} AND "shippingStatus" = 'DELIVERED' AND "deliveredAt" IS NULL`
    : Prisma.sql`
          SELECT ${cols("created")}, FALSE AS "missing" FROM "order_ledger"
          WHERE ${ledgerScopeSql(scope, range)}
            AND ${fv} AND "shippingStatus" <> 'CANCELLED'`;
}

/**
 * Σ THEO SÀN cho bảng số liệu kê khai của một kỳ.
 *   - basis "delivered" (tờ khai cắt theo ngày SÀN BÁO GIAO, chốt 30/09/2026):
 *     chỉ đơn Đã giao có mốc giao trong kỳ, CỘNG đơn Đã giao chưa có mốc giao
 *     mà ngày tạo trong kỳ (tạm xếp theo ngày tạo, đếm riêng missingDeliveredAt).
 *     Nhánh theo ngày giao đi bằng chỉ mục (ownerId|channelId, deliveredDate).
 *   - basis "created": mọi đơn không hủy có ngày tạo trong kỳ.
 * Doanh thu tính thuế = Σ max(0, tiền hàng − giảm giá người bán − hoàn) TỪNG ĐƠN.
 * "Giảm giá người bán" = voucher / xu + combo / mua kèm Shopee (sổ v5, 02/12/2026):
 * hai khoản cùng là shop tự giảm, tờ khai gộp một cột.
 */
export async function ledgerDeclarationByChannel(
  scope: ChannelScope,
  range: DateRangeFilter,
  basis: "delivered" | "created"
): Promise<{ rows: DeclarationRawRow[]; missingDeliveredAt: number }> {
  const src = declarationSourceSql(scope, range, basis, () => DECLARATION_COLS);
  const taxable = DECLARATION_TAXABLE;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    WITH src AS (${src})
    SELECT "channelName"::text AS "channelName",
           count(*) AS "orderCount",
           count(*) FILTER (WHERE "isSettled") AS "settledCount",
           count(*) FILTER (WHERE NOT "isSettled") AS "unsettledCount",
           count(*) FILTER (WHERE "missing") AS "missing",
           COALESCE(sum("revenueGross"), 0) AS "grossRevenue",
           COALESCE(sum("sellerVoucher"), 0) AS "sellerVoucher",
           COALESCE(sum("refundedAmount"), 0) AS "refundedAmount",
           COALESCE(sum(${taxable}), 0) AS "taxableRevenue",
           COALESCE(sum(${taxable}) FILTER (WHERE NOT "isSettled"), 0) AS "unsettledTaxableRevenue",
           COALESCE(sum("platformTax") FILTER (WHERE "isSettled"), 0) AS "taxWithheldActual",
           COALESCE(sum("platformTax") FILTER (WHERE NOT "isSettled"), 0) AS "taxWithheldEstimated"
    FROM src
    GROUP BY "channelName"
  `);
  let missingDeliveredAt = 0;
  const out: DeclarationRawRow[] = rows.map((r) => {
    missingDeliveredAt += Number(r.missing ?? 0);
    return {
      channelName: String(r.channelName),
      orderCount: Number(r.orderCount),
      settledCount: Number(r.settledCount),
      unsettledCount: Number(r.unsettledCount),
      grossRevenue: Number(r.grossRevenue),
      sellerVoucher: Number(r.sellerVoucher),
      refundedAmount: Number(r.refundedAmount),
      taxableRevenue: Number(r.taxableRevenue),
      unsettledTaxableRevenue: Number(r.unsettledTaxableRevenue),
      taxWithheldActual: Number(r.taxWithheldActual),
      taxWithheldEstimated: Number(r.taxWithheldEstimated),
    };
  });
  return { rows: out, missingDeliveredAt };
}

/** Một dòng THÔ của sổ doanh thu: một NGÀY × một GIAN (chưa làm tròn). */
export interface RevenueBookRawRow {
  /** "yyyy-mm-dd" theo ngày Việt Nam. */
  day: string;
  channelId: string;
  channelName: string;
  orderCount: number;
  unsettledCount: number;
  /** Số đơn đã giao chưa có mốc giao — xếp ngày theo ngày tạo đơn. */
  missingDeliveredAt: number;
  grossRevenue: number;
  sellerVoucher: number;
  refundedAmount: number;
  taxableRevenue: number;
  taxWithheldActual: number;
  taxWithheldEstimated: number;
}

/**
 * SỔ DOANH THU THEO NGÀY (14/12/2026): cùng TẬP ĐƠN, cùng cơ sở cắt kỳ và cùng
 * công thức với ledgerDeclarationByChannel — chỉ khác là gom theo (ngày, gian)
 * thay cho theo sàn, nên Σ các dòng của một kỳ = đúng bảng kê khai của kỳ đó
 * (test tax-revenue-book-db). Đường truy cập (WHERE) giữ nguyên như câu kê khai.
 * Số dòng tối đa = số ngày của kỳ × số gian.
 */
export async function ledgerRevenueBookDaily(
  scope: ChannelScope,
  range: DateRangeFilter,
  basis: "delivered" | "created"
): Promise<RevenueBookRawRow[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(revenueBookDailySql(scope, range, basis));
  return rows.map((r) => ({
    day: String(r.day),
    channelId: String(r.channelId),
    channelName: String(r.channelName),
    orderCount: Number(r.orderCount),
    unsettledCount: Number(r.unsettledCount),
    missingDeliveredAt: Number(r.missing ?? 0),
    grossRevenue: Number(r.grossRevenue),
    sellerVoucher: Number(r.sellerVoucher),
    refundedAmount: Number(r.refundedAmount),
    taxableRevenue: Number(r.taxableRevenue),
    taxWithheldActual: Number(r.taxWithheldActual),
    taxWithheldEstimated: Number(r.taxWithheldEstimated),
  }));
}

/** Câu SQL của sổ theo ngày × gian — tách riêng để đo kế hoạch (biết giá trị + kế hoạch chung). */
export function revenueBookDailySql(
  scope: ChannelScope,
  range: DateRangeFilter,
  basis: "delivered" | "created"
): Prisma.Sql {
  const src = declarationSourceSql(
    scope,
    range,
    basis,
    (axis) =>
      Prisma.sql`${DECLARATION_COLS}, "channelId", ${Prisma.raw(axis === "delivered" ? `"deliveredDate"` : `"createdDate"`)} AS "day"`
  );
  const taxable = DECLARATION_TAXABLE;
  return Prisma.sql`
    WITH src AS (${src})
    SELECT to_char("day", 'YYYY-MM-DD') AS "day",
           "channelId",
           min("channelName"::text) AS "channelName",
           count(*) AS "orderCount",
           count(*) FILTER (WHERE NOT "isSettled") AS "unsettledCount",
           count(*) FILTER (WHERE "missing") AS "missing",
           COALESCE(sum("revenueGross"), 0) AS "grossRevenue",
           COALESCE(sum("sellerVoucher"), 0) AS "sellerVoucher",
           COALESCE(sum("refundedAmount"), 0) AS "refundedAmount",
           COALESCE(sum(${taxable}), 0) AS "taxableRevenue",
           COALESCE(sum("platformTax") FILTER (WHERE "isSettled"), 0) AS "taxWithheldActual",
           COALESCE(sum("platformTax") FILTER (WHERE NOT "isSettled"), 0) AS "taxWithheldEstimated"
    FROM src
    GROUP BY "day", "channelId"
    ORDER BY "day", "channelId"
  `;
}

// ------------------------------------------------------------
// Đơn lỗ, dòng tiền theo gian, Lãi/Lỗ theo SKU (lib/finance-views.ts,
// docs/SO-CAI-DON.md mục 9.5)
// ------------------------------------------------------------

/**
 * ĐƠN LỖ của kỳ trên các đơn ĐÃ GIAO: số đếm cả kỳ (một câu SELECT) + danh sách
 * lỗ nặng nhất trước, tối đa `limit` dòng (nối bảng đơn lấy tên khách, bảng gian
 * lấy tên gian). `limit = 0` → chỉ lấy số đếm (cảnh báo Trung tâm điều hành).
 */
export async function ledgerLossOrders(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  limit: number,
  basis: LossOrderBasis = "delivered"
): Promise<LossOrdersData> {
  const fv = Prisma.sql`"formulaVersion" = ${LEDGER_FORMULA_VERSION}::int`;
  // Tập đơn được soát: Đã giao (trang Đơn lỗ) hoặc đơn tính doanh thu (Trợ lý hỏi đáp).
  const inBasis = Prisma.raw(basis === "active" ? `"countsAsRevenue"` : `"shippingStatus" = 'DELIVERED'`);
  const inBasisL = Prisma.raw(basis === "active" ? `l."countsAsRevenue"` : `l."shippingStatus" = 'DELIVERED'`);
  const [stats, list] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT count(*) AS "analyzed",
             count(*) FILTER (WHERE "isLoss") AS "loss",
             count(*) FILTER (WHERE "missingCostPrice") AS "warning",
             count(*) FILTER (WHERE "isLoss" OR "missingCostPrice") AS "listed",
             COALESCE(sum(-"profitAfterTax") FILTER (WHERE "isLoss"), 0) AS "totalLoss"
      FROM "order_ledger"
      WHERE ${ledgerScopeSql(scope, range)} AND ${fv} AND ${inBasis}
    `),
    limit > 0
      ? prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT l."orderId" AS "id", l."orderCode", o."customerName", l."channelName"::text AS "channelName",
                 c."shopName", l."createdAt", l."revenueGross", l."platformDeduction", l."isSettled",
                 l."costSnapshot", l."profitAfterTax", l."missingCostPrice"
          FROM "order_ledger" l
          JOIN "Order" o ON o."id" = l."orderId"
          JOIN "Channel" c ON c."id" = l."channelId"
          WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
            AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
            AND ${inBasisL}
            AND (l."isLoss" OR l."missingCostPrice")
          ORDER BY l."profitAfterTax" ASC, l."createdAt" DESC, l."orderId" DESC
          LIMIT ${Math.floor(limit)}::int
        `)
      : Promise.resolve([]),
  ]);
  const s = stats[0] ?? {};
  return {
    analyzedCount: Number(s.analyzed ?? 0),
    lossCount: Number(s.loss ?? 0),
    warningCount: Number(s.warning ?? 0),
    listTotal: Number(s.listed ?? 0),
    totalLoss: Number(s.totalLoss ?? 0),
    items: list.map((r) => ({
      id: String(r.id),
      orderCode: String(r.orderCode),
      customerName: (r.customerName as string | null) ?? null,
      channelName: String(r.channelName),
      shopName: (r.shopName as string | null) ?? null,
      createdAt: r.createdAt as Date,
      revenueGross: Number(r.revenueGross),
      platformDeduction: Number(r.platformDeduction),
      isSettled: Boolean(r.isSettled),
      costSnapshot: Number(r.costSnapshot),
      profitAfterTax: Number(r.profitAfterTax),
      missingCostPrice: Boolean(r.missingCostPrice),
    })),
  };
}

/**
 * Σ "Tổng tiền" sàn báo của MỌI đơn chưa quyết toán đang giao / đã giao, theo
 * gian — không lọc kỳ. Điều kiện viết đúng như chỉ mục cục bộ
 * "order_ledger_open_cash_idx" để chỉ chạm các đơn còn treo.
 */
export async function ledgerOpenCashByChannel(scope: ChannelScope): Promise<OpenCashByChannel> {
  const rows = await prisma.$queryRaw<{ key: string; status: string; v: unknown }[]>(Prisma.sql`
    SELECT "channelId" AS key, "shippingStatus"::text AS status, COALESCE(sum("platformRevenue"), 0) AS v
    FROM "order_ledger"
    WHERE ${ledgerScopeSql(scope, undefined)}
      AND NOT "isSettled" AND "shippingStatus" IN ('SHIPPING', 'DELIVERED')
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
    GROUP BY "channelId", "shippingStatus"
  `);
  const out: OpenCashByChannel = { inTransit: new Map(), pendingSettle: new Map() };
  for (const r of rows) {
    (r.status === "SHIPPING" ? out.inTransit : out.pendingSettle).set(r.key, Number(r.v));
  }
  return out;
}

/**
 * Tổng + số đơn chưa quyết toán đang giao / đã giao của ĐƠN TÍNH DOANH THU, cả
 * phạm vi (không lọc kỳ) — câu "tiền đang ở đâu" của Trợ lý hỏi đáp. Cùng điều
 * kiện chỉ mục cục bộ với ledgerOpenCashByChannel.
 */
export async function ledgerOpenCashTotals(scope: ChannelScope): Promise<OpenCashTotals> {
  const rows = await prisma.$queryRaw<{ status: string; n: unknown; v: unknown }[]>(Prisma.sql`
    SELECT "shippingStatus"::text AS status, count(*) AS n, COALESCE(sum("platformRevenue"), 0) AS v
    FROM "order_ledger"
    WHERE ${ledgerScopeSql(scope, undefined)}
      AND NOT "isSettled" AND "shippingStatus" IN ('SHIPPING', 'DELIVERED')
      AND "countsAsRevenue"
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
    GROUP BY "shippingStatus"
  `);
  const t: OpenCashTotals = { inTransit: 0, inTransitCount: 0, pendingSettle: 0, pendingCount: 0 };
  for (const r of rows) {
    if (r.status === "SHIPPING") {
      t.inTransit = Number(r.v);
      t.inTransitCount = Number(r.n);
    } else {
      t.pendingSettle = Number(r.v);
      t.pendingCount = Number(r.n);
    }
  }
  return t;
}

/** Tiền + số đơn COD đang trên đường mà sàn chưa thu của một gian. */
export interface CodInTransit {
  count: number;
  amount: number;
}

/**
 * ĐƠN COD ĐANG TRÊN ĐƯỜNG mà sàn CHƯA thu tiền, của MỘT gian Shopee (27/12/2026) — phần mà
 * get_income_overview.pending_amount không gồm (docs/CASH-FLOW-DESIGN.md).
 *   · Đi qua chỉ mục cục bộ "order_ledger_open_cash_idx" (viết ĐÚNG điều kiện của nó) nên chỉ chạm
 *     các đơn còn treo của gian, rồi tra "Order" theo khóa chính lấy dấu COD + giờ thu tiền.
 *   · Chặn theo ngày tạo (COD_IN_TRANSIT_MAX_AGE_DAYS): chỉ chạm vài mảnh tháng gần nhất của sổ, và
 *     đơn kẹt trạng thái không nằm trong tổng mãi.
 *   · Tiền = "expectedPayout" (ước tính CỦA CHÍNH SÀN, get_escrow_detail); đơn chưa có ước tính
 *     cộng 0 — không tự ước.
 * Chỉ gọi lúc ĐỒNG BỘ (worker nhịp giờ + lượt làm mới), KHÔNG gọi trong GET /cash-flow.
 */
export async function ledgerCodInTransit(
  ownerId: string,
  channelId: string,
  now: Date = new Date()
): Promise<CodInTransit> {
  const since = new Date(now.getTime() - COD_IN_TRANSIT_MAX_AGE_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<{ n: unknown; v: unknown }[]>(Prisma.sql`
    SELECT count(*) AS n, COALESCE(sum(o."expectedPayout"), 0) AS v
    FROM "order_ledger" l
    JOIN "Order" o ON o."id" = l."orderId"
    WHERE l."ownerId" = ${ownerId} AND l."channelId" = ${channelId}
      AND NOT l."isSettled" AND l."shippingStatus" IN ('SHIPPING', 'DELIVERED')
      AND l."shippingStatus" = 'SHIPPING'
      AND l."createdDate" >= ${dayParam(toBusinessDateKey(since))}
      AND o."isCod" AND o."paidAt" IS NULL
      AND NOT o."isSettled" AND o."shippingStatus" = 'SHIPPING'
  `);
  return { count: Number(rows[0]?.n ?? 0), amount: Number(rows[0]?.v ?? 0) };
}

/**
 * LÃI/LỖ THEO SKU của đơn ĐÃ GIAO trong kỳ — GROUP BY trên sổ DÒNG HÀNG:
 *   · mã = mã kho (Product.skuCode) nếu dòng đã liên kết sản phẩm, không thì mã sàn;
 *   · doanh thu = Σ giá × SL; giá vốn = Σ giá vốn lúc bán × SL;
 *   · phí phân bổ = Σ phần sàn khấu trừ của đơn chia theo tỷ trọng giá trị dòng
 *     (đơn mà mọi dòng giá 0 thì không phân bổ — đúng luật cũ).
 */
export async function ledgerSkuAgg(
  scope: ChannelScope,
  range: DateRangeFilter | undefined
): Promise<Map<string, SkuAgg>> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT COALESCE(p."skuCode", l."channelSku") AS "sku",
           (array_agg(l."productName" ORDER BY l."createdAt" DESC, l."orderId" DESC, l."orderItemId"))[1] AS "productName",
           max(p."imageUrl") AS "imageUrl",
           COALESCE(sum(l."quantity"), 0) AS "quantitySold",
           COALESCE(sum(l."lineGross"), 0) AS "revenue",
           COALESCE(sum(l."lineCost"), 0) AS "cogs",
           COALESCE(sum(CASE WHEN l."lineGross" > 0 THEN l."platformDeduction" ELSE 0 END), 0) AS "allocatedFee"
    FROM "order_line_ledger" l
    LEFT JOIN "Product" p ON p."id" = l."productId"
    WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
      AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND l."shippingStatus" = 'DELIVERED'
    GROUP BY 1
  `);
  const out = new Map<string, SkuAgg>();
  for (const r of rows) {
    const sku = String(r.sku);
    out.set(sku, {
      sku,
      productName: String(r.productName ?? sku),
      imageUrl: (r.imageUrl as string | null) ?? null,
      quantitySold: Number(r.quantitySold),
      revenue: Number(r.revenue),
      cogs: Number(r.cogs),
      allocatedFee: Number(r.allocatedFee),
    });
  }
  return out;
}

// ------------------------------------------------------------
// Quảng cáo (biên lãi Shopee/Lazada, hòa vốn TikTok): dòng GỌN của từng đơn
// trong cửa sổ của MỘT gian, đọc thẳng từ sổ (docs/SO-CAI-DON.md mục 9.7)
// ------------------------------------------------------------

/** Phần của một đơn mà các phép tính quảng cáo cần — số đã tính sẵn trong sổ, kèm dòng hàng. */
export interface LedgerCompactOrder {
  orderId: string;
  createdAt: Date;
  shippingStatus: ShippingStatus;
  isSettled: boolean;
  actualRevenue: number;
  profit: number;
  missingCostPrice: boolean;
  /** Phí GMV Max TikTok sàn trừ trong đơn (số có dấu, âm = bị trừ), gồm cả voucher. */
  feeGmvMax: number;
  /** Phần voucher GMV Max nằm trong feeGmvMax. */
  feeGmvMaxVoucher: number;
  /** Bản kê TikTok của đơn (null = chưa có); estimated = mới là số ước tính của sàn. Chỉ nạp khi withTiktokSettlement. */
  tiktok: { estimated: boolean } | null;
  /** `itemId` = SPU của dòng (cột itemId của sổ, Lát 1a); null = dòng chưa có id — phép gom khớp theo mã. */
  items: { sku: string; itemId: string | null; price: number; quantity: number; costPriceAtSale: number }[];
}

/**
 * Tối đa `max` đơn MỚI NHẤT của phạm vi (một gian, một cửa sổ ngày) ở dạng gọn,
 * kèm dòng hàng — hai câu SELECT trên sổ, KHÔNG đọc bảng đơn kèm quan hệ, KHÔNG
 * tính lại computePnlRow. `truncated` = cửa sổ có nhiều đơn hơn `max` (phép tính
 * chỉ đại diện các đơn mới nhất — nơi gọi quyết định báo ra).
 */
export async function ledgerCompactOrders(
  scope: ChannelScope,
  range: DateRangeFilter,
  max: number,
  opts: { withTiktokSettlement?: boolean } = {}
): Promise<{ orders: LedgerCompactOrder[]; truncated: boolean }> {
  const limit = Math.max(1, Math.floor(max));
  const heads = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT l."orderId", l."createdAt", l."shippingStatus"::text AS "shippingStatus", l."isSettled",
           l."actualRevenue", l."profit", l."missingCostPrice", l."feeGmvMax", l."feeGmvMaxVoucher"
           ${opts.withTiktokSettlement
             ? Prisma.sql`, (s."orderId" IS NOT NULL) AS "hasTiktok", COALESCE(s."estimated", FALSE) AS "estimated"`
             : Prisma.empty}
    FROM "order_ledger" l
    ${opts.withTiktokSettlement
      ? Prisma.sql`LEFT JOIN "tiktok_order_settlements" s ON s."orderId" = l."orderId"`
      : Prisma.empty}
    WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
      AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
    ORDER BY l."createdAt" DESC, l."orderId" DESC
    LIMIT ${limit + 1}::int
  `);
  const truncated = heads.length > limit;
  const kept = truncated ? heads.slice(0, limit) : heads;
  const byId = new Map<string, LedgerCompactOrder>();
  const orders: LedgerCompactOrder[] = kept.map((r) => {
    const o: LedgerCompactOrder = {
      orderId: String(r.orderId),
      createdAt: r.createdAt as Date,
      shippingStatus: r.shippingStatus as ShippingStatus,
      isSettled: Boolean(r.isSettled),
      actualRevenue: Number(r.actualRevenue),
      profit: Number(r.profit),
      missingCostPrice: Boolean(r.missingCostPrice),
      feeGmvMax: Number(r.feeGmvMax),
      feeGmvMaxVoucher: Number(r.feeGmvMaxVoucher),
      tiktok: opts.withTiktokSettlement && r.hasTiktok ? { estimated: Boolean(r.estimated) } : null,
      items: [],
    };
    byId.set(o.orderId, o);
    return o;
  });
  if (orders.length === 0) return { orders, truncated };

  // Dòng hàng của đúng các đơn đã chọn: khi bị cắt thì chỉ đọc từ mốc đơn cũ nhất còn giữ.
  const oldest = orders[orders.length - 1].createdAt;
  const lineRange: DateRangeFilter = truncated ? { gte: oldest, lte: range.lte } : range;
  const lines = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT "orderId", "channelSku", "itemId", "price", "quantity", "costPriceAtSale"
    FROM "order_line_ledger"
    WHERE ${ledgerScopeSql(scope, lineRange)}
      AND "formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
    ORDER BY "orderItemId"
  `);
  for (const ln of lines) {
    const o = byId.get(String(ln.orderId));
    if (!o) continue;
    o.items.push({
      sku: String(ln.channelSku),
      itemId: ln.itemId == null ? null : String(ln.itemId),
      price: Number(ln.price),
      quantity: Number(ln.quantity),
      costPriceAtSale: Number(ln.costPriceAtSale),
    });
  }
  return { orders, truncated };
}

// ------------------------------------------------------------
// Quảng cáo Shopee/Lazada: GOM biên lãi + nhịp bán theo NHÓM SKU trong database
// (docs/QUANG-CAO-GOM-TRONG-DATABASE.md mục 3) — không kéo đơn lên RAM, không
// phanh số đơn: RAM chỉ nhận một dòng kết quả cho mỗi nhóm.
// ------------------------------------------------------------

/**
 * Gom theo nhóm SKU trên sổ dòng hàng của MỘT gian trong cửa sổ ngày tạo.
 *
 * Nhóm SHOP_GROUP (mọi dòng) tự có, không nằm trong `mapping`.
 * Nhóm không có dòng hàng nào trong cửa sổ thì KHÔNG có trong kết quả.
 *
 * Cùng luật với marginOverRows (lib/ads-margin.ts): bỏ đơn
 * hủy; `settledOnly` → chỉ đơn đã đối soát (Lazada); đơn thiếu giá vốn đứng
 * riêng. Hàm thuần tính "số của đơn × giá trị dòng khớp ÷ giá trị cả đơn" và bỏ
 * cặp (nhóm, đơn) có giá trị dòng khớp ≤ 0. Ở đây cộng thẳng phần sổ ĐÃ phân bổ
 * về từng dòng, chỉ lấy dòng có giá trị > 0 ("paid"), không cần gom theo đơn:
 *   · đơn có dòng có giá: sổ phân bổ theo tỷ trọng giá trị dòng, dòng giá 0
 *     nhận đúng 0 và phần dư làm tròn dồn về dòng giá trị lớn nhất → Σ các dòng
 *     có giá của nhóm = phần của nhóm, lệch tối đa phần làm tròn 2 số lẻ;
 *   · đơn mà mọi dòng giá 0 (chỉ có quà tặng): sổ chia đều nên dòng vẫn mang
 *     tiền, nhưng hàm thuần bỏ cả đơn — lọc "paid" bỏ đúng các dòng đó;
 *   · số đơn = số MÃ ĐƠN PHÂN BIỆT có ít nhất một dòng có giá thuộc nhóm (một
 *     đơn nhiều dòng cùng nhóm đếm một lần).
 * Nhịp bán cộng MỌI dòng của nhóm, kể cả dòng giá 0.
 * Chỉ dòng tính bằng phiên bản công thức hiện tại (như mọi báo cáo trên sổ).
 *
 * Đo trên DB dev 30/09/2026, gian 300.000 đơn / 405.000 dòng hàng trong 30 ngày,
 * 2.000 sản phẩm + 100 chiến dịch (12.000 cặp ánh xạ): khoảng 1,6 giây. Phần lớn
 * thời gian là đếm mã đơn phân biệt trên ~1,1 triệu cặp (nhóm, dòng); đếm theo
 * thứ tự byte (COLLATE "C") vì so chuỗi theo bảng chữ của database chậm gấp ba.
 */
export async function ledgerMarginByGroup(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerMarginMapping,
  opts: LedgerMarginOptions
): Promise<Map<string, LedgerMarginGroup>> {
  const { sql, groupNames } = marginByGroupQuery(scope, range, mapping, opts);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(sql);
  const out = new Map<string, LedgerMarginGroup>();
  for (const r of rows) {
    const index = Number(r.grp);
    out.set(index === 0 ? SHOP_GROUP : groupNames[index - 1], {
      orders: Number(r.orders),
      revenue: Number(r.revenue),
      profit: Number(r.profit),
      missingCostOrders: Number(r.missingCostOrders),
      missingCostRevenue: Number(r.missingCostRevenue),
      suspectGiftOrders: Number(r.suspectGiftOrders),
      suspectGiftRevenue: Number(r.suspectGiftRevenue),
      units: Number(r.units),
      unitsRecent: Number(r.unitsRecent),
      unitsNoCost: Number(r.unitsNoCost),
      placedRevenue: 0, // tự kiểm đi câu riêng: ledgerPlacedRevenueByGroup
    });
  }
  return out;
}

/**
 * Kế hoạch chạy THẬT của câu gom (EXPLAIN ANALYZE) — công cụ đối chiếu dùng để
 * xác nhận câu chỉ chạm mảnh tháng của cửa sổ và xem thời gian từng bước.
 */
export async function explainLedgerMarginByGroup(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerMarginMapping,
  opts: LedgerMarginOptions
): Promise<string[]> {
  const { sql } = marginByGroupQuery(scope, range, mapping, opts);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS) ${sql}`);
  return rows.map((r) => String(r["QUERY PLAN"]));
}

/**
 * Tách bộ nhóm (nhóm theo SỐ THỨ TỰ, khóa dòng hàng) thành hai bộ mảng song song để câu gom nối bằng CỘT THẬT:
 * khóa "i:<itemId>" → (grp, itemId) nối `l."itemId"`; khóa còn lại = mã SKU thô → (grp, sku) nối `l."channelSku"` cho dòng
 * chưa có id. Tách ở đây (không WHERE … LIKE trên CTE) để mỗi bảng nhỏ là một `unnest` có số dòng rõ → planner giữ Hash Join
 * (tách bằng LIKE trong SQL: ước lượng sai, rơi Merge Join, gian thử 300.000 đơn chậm hơn 33%).
 */
function splitGroupKeys(groupIndexes: number[], keys: readonly string[], checkFrom?: readonly string[]) {
  const item = { grp: [] as number[], ids: [] as string[], check: [] as string[] };
  const sku = { grp: [] as number[], skus: [] as string[], check: [] as string[] };
  keys.forEach((key, i) => {
    if (key.startsWith("i:")) {
      item.grp.push(groupIndexes[i]);
      item.ids.push(key.slice(2));
      item.check.push(checkFrom?.[i] ?? "");
    } else {
      sku.grp.push(groupIndexes[i]);
      sku.skus.push(key);
      sku.check.push(checkFrom?.[i] ?? "");
    }
  });
  return { item, sku };
}

/**
 * ĐƠN QUÀ BẤT THƯỜNG của phạm vi: giá vốn trên dòng giá bán 0 đ cao hơn doanh thu đơn — bản SQL của giftCostExceedsRevenue
 * (lib/ads-margin). Chỉ đọc dòng quà có giá vốn (ít hơn nhiều so với cả gian) rồi nối sổ đơn theo khóa, nên là một bảng nhỏ để
 * LEFT JOIN. So cùng cột sổ với đường "rows": costPriceAtSale × quantity, order_ledger.actualRevenue.
 */
function suspectGiftOrdersSql(scope: ChannelScope, range: DateRangeFilter): Prisma.Sql {
  return Prisma.sql`
    SELECT g."orderId"
    FROM "order_line_ledger" g
    JOIN "order_ledger" o ON o."orderId" = g."orderId" AND o."createdDate" = g."createdDate"
    WHERE ${ledgerScopeSql(scope, range, { alias: "g" })}
      AND g."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND o."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND g."lineGross" = 0
      AND g."costPriceAtSale" > 0
    GROUP BY g."orderId", o."actualRevenue"
    HAVING o."actualRevenue" > 0 AND sum(g."costPriceAtSale" * g."quantity") > o."actualRevenue"`;
}

function marginByGroupQuery(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerMarginMapping,
  opts: LedgerMarginOptions
): { sql: Prisma.Sql; groupNames: string[] } {
  if (mapping.groups.length !== mapping.keys.length) {
    throw new Error(`ledgerMarginByGroup: ánh xạ lệch độ dài (${mapping.groups.length} nhóm, ${mapping.keys.length} khóa)`);
  }
  if (mapping.groups.includes(SHOP_GROUP)) {
    throw new Error(`ledgerMarginByGroup: "${SHOP_GROUP}" là khóa dành riêng cho nhóm toàn gian`);
  }
  // Nhóm đi vào câu SQL bằng SỐ THỨ TỰ (0 = toàn gian, i = groupNames[i − 1]):
  // khóa gom 4 byte thay cho chuỗi tên nhóm ở ~3 bản sao của mỗi dòng hàng.
  const groupNames: string[] = [];
  const indexOfName = new Map<string, number>();
  const groupIndexes = mapping.groups.map((name) => {
    let index = indexOfName.get(name);
    if (index === undefined) {
      groupNames.push(name);
      indexOfName.set(name, (index = groupNames.length));
    }
    return index;
  });
  const split = splitGroupKeys(groupIndexes, mapping.keys);
  const sql = Prisma.sql`
    WITH "suspect" AS (${suspectGiftOrdersSql(scope, range)}),
    "lines" AS (
      -- Id trước, mã sau (Lát 1b 18/10/2026): dòng có SPU ("itemId") chỉ khớp khóa "i:<itemId>" của bộ nhóm, dòng chưa có id
      -- khớp mã thô — cùng luật với lineGroupKey (lib/ads-margin). Giữ HAI CỘT THẬT để nối (không nối bằng biểu thức ghép:
      -- planner mất thống kê cột, đổi Hash Join thành Merge Join — đo gian thử 300.000 đơn chậm hơn 65%).
      SELECT l."orderId", l."itemId", l."channelSku", l."quantity", l."actualRevenue", l."profit",
             l."missingCostPrice" AS "missing",
             (NOT l."missingCostPrice" AND sg."orderId" IS NOT NULL) AS "suspect",
             (l."lineGross" > 0) AS "paid",
             (l."createdAt" >= ${tsParam(opts.recentSince)}) AS "recent",
             -- "Sản phẩm chưa có giá vốn" của Gợi ý chạy quảng cáo: cùng luật cờ đơn v4 (04/11/2026) —
             -- chỉ dòng có giá bán > 0; quà 0 đ không đếm (= salesPaceByItem.unitsNoCost, lib/ads-margin).
             (l."costPriceAtSale" <= 0 AND l."lineGross" > 0) AS "noCost"
      FROM "order_line_ledger" l
      LEFT JOIN "suspect" sg ON sg."orderId" = l."orderId"
      WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
        AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
        AND l."shippingStatus" <> 'CANCELLED'
        ${opts.settledOnly ? Prisma.sql`AND l."isSettled"` : Prisma.empty}
    ),
    -- Bộ nhóm tách sẵn hai bảng nhỏ theo loại khóa (splitGroupKeys) để nối bằng CỘT: SPU → mapItem, mã thô → mapSku.
    "mapItem" AS (
      SELECT DISTINCT m."grp", m."itemId"
      FROM unnest(${split.item.grp}::int[], ${split.item.ids}::text[]) AS m("grp", "itemId")
    ),
    "mapSku" AS (
      SELECT DISTINCT m."grp", m."sku"
      FROM unnest(${split.sku.grp}::int[], ${split.sku.skus}::text[]) AS m("grp", "sku")
    ),
    "tagged" AS (
      SELECT 0 AS "grp", x."orderId", x."quantity", x."actualRevenue", x."profit", x."missing", x."suspect", x."paid", x."recent", x."noCost"
      FROM "lines" x
      UNION ALL
      SELECT m."grp", x."orderId", x."quantity", x."actualRevenue", x."profit", x."missing", x."suspect", x."paid", x."recent", x."noCost"
      FROM "lines" x
      JOIN "mapItem" m ON m."itemId" = x."itemId"
      UNION ALL
      SELECT m."grp", x."orderId", x."quantity", x."actualRevenue", x."profit", x."missing", x."suspect", x."paid", x."recent", x."noCost"
      FROM "lines" x
      JOIN "mapSku" m ON m."sku" = x."channelSku"
      WHERE x."itemId" IS NULL
    )
    SELECT "grp",
           count(DISTINCT "orderId" COLLATE "C") FILTER (WHERE "paid" AND NOT "missing" AND NOT "suspect") AS "orders",
           COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND NOT "missing" AND NOT "suspect"), 0) AS "revenue",
           COALESCE(sum("profit") FILTER (WHERE "paid" AND NOT "missing" AND NOT "suspect"), 0) AS "profit",
           count(DISTINCT "orderId" COLLATE "C") FILTER (WHERE "paid" AND "suspect") AS "suspectGiftOrders",
           COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND "suspect"), 0) AS "suspectGiftRevenue",
           count(DISTINCT "orderId" COLLATE "C") FILTER (WHERE "paid" AND "missing") AS "missingCostOrders",
           COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND "missing"), 0) AS "missingCostRevenue",
           COALESCE(sum("quantity"), 0) AS "units",
           COALESCE(sum("quantity") FILTER (WHERE "recent"), 0) AS "unitsRecent",
           COALESCE(sum("quantity") FILTER (WHERE "noCost"), 0) AS "unitsNoCost"
    FROM "tagged"
    GROUP BY "grp"
  `;
  return { sql, groupNames };
}

/**
 * TỰ KIỂM doanh thu (Lát 4, 18/10/2026): doanh thu MỌI đơn đặt (kể cả hủy / chưa đối soát — sàn cũng đếm đơn đặt) của từng nhóm
 * trong khoảng ngày riêng của nhóm (`checkFrom` theo cặp, `checkTo` chung) — cùng luật với placedRevenueOf (lib/ads-margin).
 * Tách khỏi ledgerMarginByGroup để bộ đệm biên lãi (digest theo bộ nhóm) dùng chung giữa Trợ lý / tab sản phẩm / gợi ý không bị
 * vỡ vì khoảng tự kiểm đổi theo ngày; câu này nhẹ (chỉ dòng có giá trong [min checkFrom, checkTo]). Nhóm không tự kiểm (checkFrom
 * "") không có trong kết quả.
 */
export async function ledgerPlacedRevenueByGroup(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerMarginMapping & { checkFrom: readonly string[]; checkTo: string }
): Promise<Map<string, number>> {
  if (mapping.groups.length !== mapping.keys.length || mapping.groups.length !== mapping.checkFrom.length) {
    throw new Error(
      `ledgerPlacedRevenueByGroup: ánh xạ lệch độ dài (${mapping.groups.length} nhóm, ${mapping.keys.length} khóa, ${mapping.checkFrom.length} ngày tự kiểm)`
    );
  }
  const out = new Map<string, number>();
  const checkFromMin = mapping.checkFrom.filter((d) => d !== "").sort()[0];
  if (!checkFromMin || !mapping.checkTo) return out;
  const groupNames: string[] = [];
  const indexOfName = new Map<string, number>();
  const groupIndexes = mapping.groups.map((name) => {
    let index = indexOfName.get(name);
    if (index === undefined) {
      groupNames.push(name);
      indexOfName.set(name, (index = groupNames.length));
    }
    return index;
  });
  const split = splitGroupKeys(groupIndexes, mapping.keys, mapping.checkFrom);
  const rows = await prisma.$queryRaw<{ grp: number; placedRevenue: unknown }[]>`
    WITH "checkLines" AS (
      SELECT l."itemId", l."channelSku", l."actualRevenue", l."createdDate"
      FROM "order_line_ledger" l
      WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
        AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
        AND l."lineGross" > 0
        AND l."createdDate" >= ${dayParam(checkFromMin)} AND l."createdDate" <= ${dayParam(mapping.checkTo)}
    ),
    "mapItem" AS (
      SELECT DISTINCT "grp", "itemId", NULLIF("checkFrom", '')::date AS "checkFrom"
      FROM unnest(${split.item.grp}::int[], ${split.item.ids}::text[], ${split.item.check}::text[]) AS m("grp", "itemId", "checkFrom")
      WHERE "checkFrom" <> ''
    ),
    "mapSku" AS (
      SELECT DISTINCT "grp", "sku", NULLIF("checkFrom", '')::date AS "checkFrom"
      FROM unnest(${split.sku.grp}::int[], ${split.sku.skus}::text[], ${split.sku.check}::text[]) AS m("grp", "sku", "checkFrom")
      WHERE "checkFrom" <> ''
    )
    SELECT t."grp", sum(t."actualRevenue") AS "placedRevenue"
    FROM (
      SELECT m."grp", x."actualRevenue" FROM "checkLines" x JOIN "mapItem" m ON m."itemId" = x."itemId" WHERE x."createdDate" >= m."checkFrom"
      UNION ALL
      SELECT m."grp", x."actualRevenue" FROM "checkLines" x JOIN "mapSku" m ON m."sku" = x."channelSku"
      WHERE x."itemId" IS NULL AND x."createdDate" >= m."checkFrom"
    ) t
    GROUP BY t."grp"`;
  for (const r of rows) out.set(groupNames[Number(r.grp) - 1], Number(r.placedRevenue));
  return out;
}

// ------------------------------------------------------------
// Quảng cáo TikTok: GOM nguyên liệu hòa vốn + tự kiểm mẫu số + đà bán theo NHÓM
// SKU trong database (docs/QUANG-CAO-GOM-TRONG-DATABASE.md mục 12) — không kéo
// đơn lên RAM, không phanh số đơn: RAM chỉ nhận một dòng kết quả cho mỗi nhóm.
// ------------------------------------------------------------

/**
 * Gom theo nhóm SKU trên sổ dòng hàng của MỘT gian TikTok trong cửa sổ ngày tạo.
 *
 * Nhóm SHOP_GROUP (mọi dòng) tự có, không nằm trong `mapping`.
 * Nhóm không có dòng hàng nào trong cửa sổ thì KHÔNG có trong kết quả.
 *
 * Cùng luật với tiktokBreakevenBase / salesPaceByGroup
 * (lib/tiktok-breakeven.ts):
 *   · "đã đối soát THẬT" = sổ đơn ghi isSettled VÀ đơn không hủy VÀ có bản kê
 *     TikTok không phải số ước tính — CTE "settled", nối bảng bản kê ở cấp ĐƠN;
 *   · mốc cùng lứa = ngày tạo của đơn đã đối soát thật mới nhất của gian trong
 *     cửa sổ (tính trên sổ ĐƠN, nên đơn không có dòng hàng vẫn tham gia như ở
 *     hàm thuần);
 *   · đơn có kết cục cuối = đã đối soát thật, hoặc đơn hủy tạo không muộn hơn
 *     mốc cùng lứa; còn lại đếm vào pendingOrders;
 *   · trong đơn có kết cục cuối: thiếu giá vốn (cờ cấp đơn) → doanh thu dồn vào
 *     missingCostRevenue; còn lại cộng doanh thu; đơn không hủy cộng thêm lãi
 *     trước quảng cáo (profit − phí quảng cáo GMV Max) và phí quảng cáo; phí
 *     quảng cáo = feeGmvMax TRỪ phần voucher GMV Max (17/12/2026);
 *   · dòng CHƯA CÓ id lá (itemId NULL) chỉ khớp nhóm bằng mã thô (mapSku): trong
 *     đơn có kết cục cuối thì doanh thu dồn vào unlinkedRevenue — không vào
 *     doanh thu / lãi / số đơn đã đối soát hay hủy, chỉ còn đếm vào pendingOrders
 *     khi đơn chưa có kết cục (28/10/2026 — lỗi cây đo trực tiếp, không so với
 *     doanh thu TikTok nữa); nhóm toàn gian không tách;
 *   · đà bán: số lượng của mọi dòng (kể cả dòng giá 0) của đơn không hủy, tạo từ
 *     mốc 30 ngày / 7 ngày lùi từ `paceNow`.
 * Như ledgerMarginByGroup, tiền cộng thẳng phần sổ ĐÃ phân bổ về từng dòng, chỉ
 * lấy dòng có giá trị > 0 ("paid"); số đơn = số MÃ ĐƠN PHÂN BIỆT có ít nhất một
 * dòng có giá thuộc nhóm. Chỉ dòng tính bằng phiên bản công thức hiện tại.
 *
 * Cách cộng (khác ledgerMarginByGroup, vì cửa sổ 60 ngày + đệm ngắn nên câu này
 * chạy dày hơn): một dòng hàng thuộc nhóm toàn gian, nhóm sản phẩm và các nhóm
 * chiến dịch, nên cộng thẳng theo (nhóm, dòng) phải nhân bản và sắp xếp gấp ba số
 * dòng. Ở đây chỉ phần BẮT BUỘC mới nhân bản:
 *   · tiền, số lượng và số đơn của các đơn chỉ có MỘT dòng có giá ("sole": tỷ
 *     trọng dòng share = 1) cộng dồn được qua SKU → cộng trước theo SKU ("bySku",
 *     vài nghìn dòng) rồi mới nối với bộ nhóm;
 *   · đơn có từ hai dòng có giá thì hai dòng có thể rơi vào cùng một nhóm → phải
 *     đếm mã đơn phân biệt theo nhóm ("multi"), nhưng chỉ trên các dòng của
 *     những đơn đó và chỉ mang theo mã đơn.
 * `share` của một dòng chỉ làm tròn thành 1 khi các dòng có giá còn lại của đơn
 * cộng lại chưa tới 0,5 phần mười tỷ giá trị đơn — tức đơn trên 20 tỷ đồng kèm
 * một dòng 1 đồng; ngoài ca đó "share = 1" đúng bằng "dòng có giá duy nhất".
 */
export async function ledgerTiktokBreakevenByGroup(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerTiktokBreakevenMapping,
  opts: LedgerTiktokBreakevenOptions
): Promise<Map<string, LedgerTiktokBreakevenGroup>> {
  const { sql, groupNames } = tiktokBreakevenByGroupQuery(scope, range, mapping, opts);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(sql);
  const out = new Map<string, LedgerTiktokBreakevenGroup>();
  for (const r of rows) {
    const index = Number(r.grp);
    out.set(index === 0 ? SHOP_GROUP : groupNames[index - 1], {
      hasPaid: Boolean(r.hasPaid),
      settledOrders: Number(r.settledOrders),
      cancelledOrders: Number(r.cancelledOrders),
      revenue: Number(r.revenue),
      profitBeforeAds: Number(r.profitBeforeAds),
      adFee: Number(r.adFee),
      missingCostRevenue: Number(r.missingCostRevenue),
      suspectGiftOrders: Number(r.suspectGiftOrders),
      suspectGiftRevenue: Number(r.suspectGiftRevenue),
      pendingOrders: Number(r.pendingOrders),
      units30d: Number(r.units30d),
      units7d: Number(r.units7d),
      revenue30d: Number(r.revenue30d),
      unlinkedRevenue: Number(r.unlinkedRevenue),
    });
  }
  return out;
}

/** Kế hoạch chạy THẬT của câu gom hòa vốn TikTok (EXPLAIN ANALYZE) — cho công cụ đối chiếu. */
export async function explainLedgerTiktokBreakevenByGroup(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerTiktokBreakevenMapping,
  opts: LedgerTiktokBreakevenOptions
): Promise<string[]> {
  const { sql } = tiktokBreakevenByGroupQuery(scope, range, mapping, opts);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS) ${sql}`);
  return rows.map((r) => String(r["QUERY PLAN"]));
}

function tiktokBreakevenByGroupQuery(
  scope: ChannelScope,
  range: DateRangeFilter,
  mapping: LedgerTiktokBreakevenMapping,
  opts: LedgerTiktokBreakevenOptions
): { sql: Prisma.Sql; groupNames: string[] } {
  if (mapping.groups.length !== mapping.keys.length) {
    throw new Error(`ledgerTiktokBreakevenByGroup: ánh xạ lệch độ dài (${mapping.groups.length} nhóm, ${mapping.keys.length} khóa)`);
  }
  if (mapping.groups.includes(SHOP_GROUP)) {
    throw new Error(`ledgerTiktokBreakevenByGroup: "${SHOP_GROUP}" là khóa dành riêng cho nhóm toàn gian`);
  }
  // Nhóm đi vào câu SQL bằng SỐ THỨ TỰ (0 = toàn gian, i = groupNames[i − 1]) — như ledgerMarginByGroup.
  const groupNames: string[] = [];
  const indexOfName = new Map<string, number>();
  const groupIndexes = mapping.groups.map((name) => {
    let index = indexOfName.get(name);
    if (index === undefined) {
      groupNames.push(name);
      indexOfName.set(name, (index = groupNames.length));
    }
    return index;
  });
  const split = splitGroupKeys(groupIndexes, mapping.keys);
  const since30 = tsParam(new Date(opts.paceNow.getTime() - TIKTOK_PACE_WINDOW_MS));
  const since7 = tsParam(new Date(opts.paceNow.getTime() - TIKTOK_PACE_RECENT_MS));
  const version = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  const sql = Prisma.sql`
    WITH "settled" AS (
      SELECT o."orderId", o."createdAt", o."feeGmvMaxVoucher"
      FROM "order_ledger" o
      JOIN "tiktok_order_settlements" s ON s."orderId" = o."orderId" AND NOT s."estimated"
      WHERE ${ledgerScopeSql(scope, range, { alias: "o" })}
        AND o."formulaVersion" = ${version}
        AND o."isSettled"
        AND o."shippingStatus" <> 'CANCELLED'
    ),
    "cutoff" AS (
      SELECT max("createdAt") AS "at" FROM "settled"
    ),
    "suspect" AS (${suspectGiftOrdersSql(scope, range)}),
    "lines" AS (
      -- "cls" = kết cục của ĐƠN: 0 chưa có kết cục cuối, 1 có kết cục nhưng thiếu giá vốn, 2 đơn hủy cùng lứa, 3 đã đối soát thật,
      -- 4 có kết cục nhưng giá vốn quà cao hơn doanh thu đơn (đứng ngoài biên lãi như cls 1, đếm riêng để nói đúng lý do).
      -- "sku" = KHÓA dòng hàng (lineGroupKey, lib/ads-margin): có SPU → 'i:' || itemId, không → mã SKU thô — id trước, mã sau
      -- (Lát 1b). Khóa ghép chỉ dùng ở bước gom theo SKU ("bySku", vài nghìn dòng); mối nối trên 405.000 dòng ("multi") đi bằng
      -- HAI CỘT THẬT "itemId" / "channelSku" — nối bằng biểu thức ghép làm planner mất thống kê, đổi Hash Join thành Merge Join
      -- (đo gian thử 300.000 đơn: 2,8 giây → 4,5 giây).
      -- "linked" = dòng có id lá; mọi dòng cùng một khóa "sku" đều cùng giá trị linked (khóa 'i:' ⇔ có id).
      SELECT l."orderId", l."itemId", l."channelSku", COALESCE('i:' || l."itemId", l."channelSku") AS "sku",
             (l."itemId" IS NOT NULL) AS "linked",
             l."quantity", l."actualRevenue",
             -- Voucher GMV Max nằm trong feeGmvMax nhưng không phải tiền quảng cáo → không cộng ngược; chia về dòng theo tỷ trọng.
             (l."profit" - l."feeGmvMax" + COALESCE(st."feeGmvMaxVoucher", 0) * l."share") AS "profitBeforeAds",
             (COALESCE(st."feeGmvMaxVoucher", 0) * l."share" - l."feeGmvMax") AS "adFee",
             (l."lineGross" > 0) AS "paid",
             (l."share" = 1) AS "sole",
             (CASE WHEN NOT (CASE WHEN l."shippingStatus" = 'CANCELLED'
                                  THEN COALESCE(l."createdAt" <= (SELECT "at" FROM "cutoff"), FALSE)
                                  ELSE st."orderId" IS NOT NULL END) THEN 0
                   WHEN l."missingCostPrice" THEN 1
                   WHEN sg."orderId" IS NOT NULL THEN 4
                   WHEN l."shippingStatus" = 'CANCELLED' THEN 2
                   ELSE 3 END) AS "cls",
             (l."shippingStatus" <> 'CANCELLED' AND l."createdAt" >= ${since30}) AS "pace30",
             (l."shippingStatus" <> 'CANCELLED' AND l."createdAt" >= ${since7}) AS "pace7"
      FROM "order_line_ledger" l
      LEFT JOIN "settled" st ON st."orderId" = l."orderId"
      LEFT JOIN "suspect" sg ON sg."orderId" = l."orderId"
      WHERE ${ledgerScopeSql(scope, range, { alias: "l" })}
        AND l."formulaVersion" = ${version}
    ),
    "map" AS (
      SELECT DISTINCT m."grp", m."sku"
      FROM unnest(${groupIndexes}::int[], ${[...mapping.keys]}::text[]) AS m("grp", "sku")
    ),
    -- Bộ nhóm tách sẵn hai bảng nhỏ theo loại khóa (splitGroupKeys) để các mối nối lớn đi bằng CỘT: SPU → mapItem, mã → mapSku.
    "mapItem" AS (
      SELECT DISTINCT m."grp", m."itemId"
      FROM unnest(${split.item.grp}::int[], ${split.item.ids}::text[]) AS m("grp", "itemId")
    ),
    "mapSku" AS (
      SELECT DISTINCT m."grp", m."sku"
      FROM unnest(${split.sku.grp}::int[], ${split.sku.skus}::text[]) AS m("grp", "sku")
    ),
    "bySku" AS (
      SELECT "sku",
             bool_or("linked") AS "linked",
             bool_or("paid") AS "hasPaid",
             count(*) FILTER (WHERE "paid" AND "sole" AND "cls" = 3) AS "settledOrders",
             count(*) FILTER (WHERE "paid" AND "sole" AND "cls" = 2) AS "cancelledOrders",
             count(*) FILTER (WHERE "paid" AND "sole" AND "cls" = 0) AS "pendingOrders",
             COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND "cls" IN (2, 3)), 0) AS "revenue",
             COALESCE(sum("profitBeforeAds") FILTER (WHERE "paid" AND "cls" = 3), 0) AS "profitBeforeAds",
             COALESCE(sum("adFee") FILTER (WHERE "paid" AND "cls" = 3), 0) AS "adFee",
             COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND "cls" = 1), 0) AS "missingCostRevenue",
             count(*) FILTER (WHERE "paid" AND "sole" AND "cls" = 4) AS "suspectGiftOrders",
             COALESCE(sum("actualRevenue") FILTER (WHERE "paid" AND "cls" = 4), 0) AS "suspectGiftRevenue",
             COALESCE(sum("quantity") FILTER (WHERE "pace30"), 0) AS "units30d",
             COALESCE(sum("quantity") FILTER (WHERE "pace7"), 0) AS "units7d",
             -- Doanh thu 30 ngày mọi đơn đặt trừ hủy (GMV lịch sử cho công thức ngân sách) — cùng cột actualRevenue (đã chia theo dòng)
             -- và cùng điều kiện "paid" với placedRevenue: dòng giá 0 (quà kèm) có thể mang phần dư làm tròn của đơn, đường duyệt mảng
             -- chia theo tỷ trọng giá trị hàng nên dòng đó luôn 0 → bỏ ở cả hai đường (test tiktok-breakeven-sql-db bắt được lệch −800đ).
             COALESCE(sum("actualRevenue") FILTER (WHERE "pace30" AND "paid"), 0) AS "revenue30d"
      FROM "lines"
      GROUP BY "sku"
    ),
    "multi" AS (
      SELECT t."grp",
             count(DISTINCT t."orderId" COLLATE "C") FILTER (WHERE t."cls" = 3) AS "settledOrders",
             count(DISTINCT t."orderId" COLLATE "C") FILTER (WHERE t."cls" = 2) AS "cancelledOrders",
             count(DISTINCT t."orderId" COLLATE "C") FILTER (WHERE t."cls" = 0) AS "pendingOrders",
             count(DISTINCT t."orderId" COLLATE "C") FILTER (WHERE t."cls" = 4) AS "suspectGiftOrders"
      FROM (
        SELECT 0 AS "grp", x."orderId", x."cls"
        FROM "lines" x
        WHERE x."paid" AND NOT x."sole"
        UNION ALL
        SELECT m."grp", x."orderId", x."cls"
        FROM "lines" x
        JOIN "mapItem" m ON m."itemId" = x."itemId"
        WHERE x."paid" AND NOT x."sole"
        UNION ALL
        -- Dòng chưa có id chỉ khớp mã: trong nhóm chỉ còn đếm đơn CHƯA có kết cục (cls 0) — đơn đã chốt của nó đi vào unlinkedRevenue.
        SELECT m."grp", x."orderId", x."cls"
        FROM "lines" x
        JOIN "mapSku" m ON m."sku" = x."channelSku"
        WHERE x."itemId" IS NULL AND x."paid" AND NOT x."sole" AND x."cls" = 0
      ) t
      GROUP BY t."grp"
    ),
    -- Ghép hai phần về từng nhóm bằng UNION ALL + GROUP BY (mỗi phần tối đa một dòng cho mỗi nhóm; "multi" chỉ có nhóm đã
    -- có trong hai phần đầu vì cùng đi từ "lines"). Khóa mã thô (NOT linked) trong một nhóm: tiền đơn đã chốt (doanh thu +
    -- thiếu giá vốn) dồn sang unlinkedRevenue, số đơn đã đối soát / hủy về 0, đơn chờ vẫn đếm — nhóm toàn gian (grp 0) không tách.
    "parts" AS (
      SELECT 0 AS "grp", a."hasPaid", a."settledOrders", a."cancelledOrders", a."pendingOrders", a."revenue",
             a."profitBeforeAds", a."adFee", a."missingCostRevenue", a."suspectGiftOrders", a."suspectGiftRevenue", a."units30d", a."units7d", a."revenue30d", 0::numeric AS "unlinkedRevenue"
      FROM "bySku" a
      UNION ALL
      SELECT m."grp", a."hasPaid",
             CASE WHEN a."linked" THEN a."settledOrders" ELSE 0 END,
             CASE WHEN a."linked" THEN a."cancelledOrders" ELSE 0 END,
             a."pendingOrders",
             CASE WHEN a."linked" THEN a."revenue" ELSE 0 END,
             CASE WHEN a."linked" THEN a."profitBeforeAds" ELSE 0 END,
             CASE WHEN a."linked" THEN a."adFee" ELSE 0 END,
             CASE WHEN a."linked" THEN a."missingCostRevenue" ELSE 0 END,
             CASE WHEN a."linked" THEN a."suspectGiftOrders" ELSE 0 END,
             CASE WHEN a."linked" THEN a."suspectGiftRevenue" ELSE 0 END,
             a."units30d", a."units7d", a."revenue30d",
             CASE WHEN a."linked" THEN 0::numeric ELSE a."revenue" + a."missingCostRevenue" + a."suspectGiftRevenue" END
      FROM "map" m
      JOIN "bySku" a ON a."sku" = m."sku"
      UNION ALL
      SELECT mu."grp", FALSE, mu."settledOrders", mu."cancelledOrders", mu."pendingOrders", 0, 0, 0, 0, mu."suspectGiftOrders", 0, 0, 0, 0::numeric, 0::numeric
      FROM "multi" mu
    )
    SELECT "grp",
           bool_or("hasPaid") AS "hasPaid",
           sum("settledOrders") AS "settledOrders",
           sum("cancelledOrders") AS "cancelledOrders",
           sum("pendingOrders") AS "pendingOrders",
           sum("revenue") AS "revenue",
           sum("profitBeforeAds") AS "profitBeforeAds",
           sum("adFee") AS "adFee",
           sum("missingCostRevenue") AS "missingCostRevenue",
           sum("suspectGiftOrders") AS "suspectGiftOrders",
           sum("suspectGiftRevenue") AS "suspectGiftRevenue",
           sum("units30d") AS "units30d",
           sum("units7d") AS "units7d",
           sum("revenue30d") AS "revenue30d",
           sum("unlinkedRevenue") AS "unlinkedRevenue"
    FROM "parts"
    GROUP BY "grp"
  `;
  return { sql, groupNames };
}
