// ============================================================
// SỐ ĐẾM CỦA MÀN ĐƠN HÀNG — một câu gom cho mọi con số trên màn (19/12/2026,
// docs/DON-HANG-SO-DEM-THEO-HANG.md).
//
// Màn Đơn hàng có bốn nhóm số: tổng đơn khớp bộ lọc (phân trang), số trên từng tab trạng thái, số trên
// ba chip con của tab Đã xử lý, và số đơn theo TỪNG HÃNG VẬN CHUYỂN trong ô lọc hãng. Cả bốn đều là
// một phép đếm trên CÙNG tập đơn (mọi bộ lọc còn lại của màn), chỉ khác nhau ở ba chiều: trạng thái,
// hãng, in / gói. Nên đếm MỘT lần theo ba chiều đó rồi cộng ô — thay cho năm câu đếm riêng, mỗi câu
// giữ một kết nối và câu nào cũng đi lại đơn của shop.
//
// Luật của từng con số (cộng ô ở foldOrderListCounts):
//   total            mọi bộ lọc đang bật.
//   counts[tab]      BỎ lọc trạng thái + lọc in / gói, GIỮ lọc hãng — không thì chỉ tab đang mở có số.
//   counts[chip]     tab Đã xử lý, mỗi chip đè lọc in / gói bằng điều kiện của chính nó, GIỮ lọc hãng.
//   carrierCounts    BỎ lọc hãng, GIỮ trạng thái + in / gói — bấm vào dòng nào của ô lọc hãng thì bảng ra đúng
//                    số đó (khóa ALL = dòng "mọi hãng").
//
// Bộ lọc dùng lại nguyên orderListFilterSql (services/order-list.ts) nên không có bản luật lọc thứ ba;
// test db so từng con số với đường Prisma orderListWhere (__tests__/order-list-db.test.ts).
// ============================================================

import { Carrier, Prisma, ShippingStatus } from "@prisma/client";
import type { ChannelScope } from "../lib/channel-filter";
import { prisma } from "../lib/prisma";
import { expressSql, orderListFilterSql, scopeChannelsSql, type OrderListFilters } from "./order-list";

/** Ba nhóm rời nhau của chiều in / gói — cùng luật với bộ lọc `printed` ở orderListWhere. */
type PrintedState = NonNullable<OrderListFilters["printed"]>;

/** Một ô của bảng đếm: số đơn có cùng trạng thái, hãng, cờ hỏa tốc và nhóm in / gói. */
export interface OrderCountCell {
  status: ShippingStatus;
  carrier: Carrier | null;
  express: boolean;
  printed: PrintedState;
  n: number;
}

/** Giá trị "nhóm hỏa tốc" của ô lọc hãng — cùng chữ với ?carrier=EXPRESS. */
export const EXPRESS_CARRIER_KEY = "EXPRESS";
/** Dòng "mọi hãng" của ô lọc hãng — số đơn khi bỏ lọc hãng (gồm cả đơn chưa gán hãng). */
export const ALL_CARRIERS_KEY = "ALL";

export interface OrderListCounts {
  total: number;
  /** ALL + từng trạng thái có đơn + ba chip PROCESSED_* (khóa mà web và app đang đọc). */
  counts: Record<string, number>;
  /** ALL + EXPRESS + mọi mã hãng (hãng không có đơn = 0). Đơn chưa gán hãng chỉ nằm trong ALL. */
  carrierCounts: Record<string, number>;
}

/**
 * Câu gom. Bước trong gom theo TÊN HÃNG NGUYÊN VĂN (vài chục giá trị), bước ngoài mới xét hỏa tốc trên
 * các tên đã gom — cùng biểu thức ILIKE với bộ lọc ?carrier=EXPRESS nhưng chỉ chạy trên vài trăm dòng
 * thay vì trên từng đơn của shop. Tách hàm để scripts/plan-fence.ts đo đúng câu của mã thật.
 */
export function orderCountCellsSql(scope: ChannelScope, f: OrderListFilters): Prisma.Sql {
  const rest: OrderListFilters = { ...f, shippingStatus: null, carrier: null, printed: null };
  return Prisma.sql`
    SELECT
      g."status",
      g."carrier",
      COALESCE(${expressSql(Prisma.raw("g"))}, FALSE) AS "express",
      g."printed",
      sum(g."n")::int AS "n"
    FROM (
      SELECT
        o."shippingStatus" AS "status",
        o."carrier",
        o."shippingCarrierName",
        CASE
          WHEN o."packingDoneAt" IS NOT NULL THEN 'packed'
          WHEN o."labelPrintedAt" IS NOT NULL THEN 'yes'
          ELSE 'no'
        END AS "printed",
        count(*) AS "n"
      FROM "Order" o
      WHERE o."channelId" IN (${scopeChannelsSql(scope)})
        AND ${orderListFilterSql(rest, "o")}
      GROUP BY 1, 2, 3, 4
    ) g
    GROUP BY 1, 2, 3, 4
  `;
}

/** Cộng các ô thành những con số màn Đơn hàng hiện — hàm thuần, không chạm database. */
export function foldOrderListCounts(cells: OrderCountCell[], f: OrderListFilters): OrderListCounts {
  const inCarrier = (c: OrderCountCell) =>
    f.carrier === EXPRESS_CARRIER_KEY ? c.express : f.carrier ? c.carrier === f.carrier : true;
  const inStatus = (c: OrderCountCell) => !f.shippingStatus || c.status === f.shippingStatus;
  const inPrinted = (c: OrderCountCell) => !f.printed || c.printed === f.printed;

  const chips: Record<PrintedState, number> = { no: 0, yes: 0, packed: 0 };
  const counts: Record<string, number> = { ALL: 0 };
  const carrierCounts: Record<string, number> = { [ALL_CARRIERS_KEY]: 0, [EXPRESS_CARRIER_KEY]: 0 };
  for (const carrier of Object.values(Carrier)) carrierCounts[carrier] = 0;
  let total = 0;

  for (const c of cells) {
    if (inCarrier(c)) {
      counts.ALL += c.n;
      counts[c.status] = (counts[c.status] ?? 0) + c.n;
      if (c.status === ShippingStatus.PROCESSED) chips[c.printed] += c.n;
      if (inStatus(c) && inPrinted(c)) total += c.n;
    }
    if (inStatus(c) && inPrinted(c)) {
      carrierCounts[ALL_CARRIERS_KEY] += c.n;
      if (c.express) carrierCounts[EXPRESS_CARRIER_KEY] += c.n;
      if (c.carrier) carrierCounts[c.carrier] += c.n;
    }
  }
  counts.PROCESSED_NOT_PRINTED = chips.no;
  counts.PROCESSED_PRINTED = chips.yes;
  counts.PROCESSED_PACKED = chips.packed;
  return { total, counts, carrierCounts };
}

/** Mọi con số của màn Đơn hàng cho một bộ lọc — một câu lệnh, một kết nối. */
export async function orderListCounts(scope: ChannelScope, f: OrderListFilters): Promise<OrderListCounts> {
  const cells = await prisma.$queryRaw<OrderCountCell[]>(orderCountCellsSql(scope, f));
  return foldOrderListCounts(cells, f);
}
