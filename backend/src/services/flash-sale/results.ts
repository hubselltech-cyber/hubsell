// ============================================================
// KẾT QUẢ TỪNG ĐỢT FLASH SALE — số đơn, đơn hủy, số bán, doanh thu, lãi ước tính (24/12/2026)
// docs/FLASH-SALE-TU-DONG.md mục "Kết quả từng đợt" · khảo sát mục 7.9
//
// Anh Trung 24/12/2026: "Kiểu xem chi tiết từng phiên chạy xem ra bao nhiêu đơn, hủy bao nhiêu, lợi nhuận
// bao nhiêu". Sàn không có lệnh báo kết quả theo đợt → gom từ ĐƠN, ghép bằng MÃ ĐỢT CỦA SÀN ghi trên dòng
// đơn (bảng thưa flash_sale_order_lines, ghi lúc đơn về — shopee/order-promo.ts). KHÔNG ghép bằng "đơn đặt
// trong khung giờ + đúng phân loại": đợt bị dừng giữa khung hoặc hết tồn khuyến mãi thì sàn bán lại giá
// thường, đơn đó không thuộc đợt (gặp thật 24/12).
//
// ĐỊNH NGHĨA (bám lib/finance-definitions: đơn hủy = 0)
//   Đơn            mọi đơn có dòng mua trong đợt, kể cả đơn về sau bị hủy / hoàn.
//   Hủy / hoàn     đơn đang ở trạng thái CANCELLED (Hubsell gộp hủy và hoàn trả vào một trạng thái).
//   Đã bán         số cái của các đơn KHÔNG hủy / hoàn.
//   Doanh thu      Σ số cái × đơn giá trên dòng đơn (giá trong giỏ), đơn hủy / hoàn không tính.
//   Lãi ước tính   Doanh thu × (1 − phí sàn của gian) − Σ giá vốn lúc bán. CÙNG công thức với rào không lỗ
//                  trên form chiến dịch (rules.ts) nên hai chỗ không cãi nhau. Dòng thiếu giá vốn tính như
//                  0 đ và đếm riêng để màn hình nhắc. Đây là số ƯỚC TÍNH — chưa trừ mã giảm giá, phí vận
//                  chuyển, quảng cáo; lãi thật của từng đơn xem ở Lãi lỗ đơn hàng sau khi quyết toán.
//
// QUY MÔ: tính lúc đọc bằng MỘT câu gom cho cả trang (không vòng lặp từng đợt), đi chỉ mục
// (channelId, activityId) của bảng thưa rồi tra đơn bằng khóa chính. Không lưu sẵn kết quả: đơn hủy và
// hoàn tới sau khi đợt hết, số lưu sẵn sẽ cũ. Mọi câu đều kèm channelId của gian đang xem.
// ============================================================

import { prisma } from "../../lib/prisma";

export interface SessionResult {
  orders: number;
  cancelledOrders: number;
  /** Số cái của đơn không hủy / hoàn. */
  units: number;
  revenue: number;
  profit: number;
  /** Số cái (đã bán) mà dòng đơn chưa có giá vốn — lãi ước tính đang coi giá vốn 0 đ. */
  missingCostUnits: number;
}

interface ResultRow {
  activityId: string;
  orders: number;
  cancelledOrders: number;
  units: number;
  revenue: number;
  cost: number;
  missingCostUnits: number;
}

/** Kết quả của nhiều đợt cùng một gian (theo mã đợt phía sàn). Đợt chưa có đơn nào thì vắng trong kết quả. */
export async function sessionResults(channelId: string, activityIds: string[], feeRate: number): Promise<Map<string, SessionResult>> {
  const ids = [...new Set(activityIds)].filter(Boolean);
  const out = new Map<string, SessionResult>();
  if (ids.length === 0) return out;
  const rows = await prisma.$queryRaw<ResultRow[]>`
    SELECT l."activityId",
           COUNT(DISTINCT l."orderId")::int AS "orders",
           (COUNT(DISTINCT l."orderId") FILTER (WHERE o."shippingStatus" = 'CANCELLED'))::int AS "cancelledOrders",
           COALESCE(SUM(l."quantity") FILTER (WHERE o."shippingStatus" <> 'CANCELLED'), 0)::int AS "units",
           COALESCE(SUM(l."quantity" * l."unitPrice") FILTER (WHERE o."shippingStatus" <> 'CANCELLED'), 0)::float8 AS "revenue",
           COALESCE(SUM(l."quantity" * COALESCE(i."cost", 0)) FILTER (WHERE o."shippingStatus" <> 'CANCELLED'), 0)::float8 AS "cost",
           COALESCE(SUM(l."quantity") FILTER (WHERE o."shippingStatus" <> 'CANCELLED' AND COALESCE(i."cost", 0) <= 0), 0)::int AS "missingCostUnits"
      FROM "flash_sale_order_lines" l
      JOIN "Order" o ON o."id" = l."orderId" AND o."channelId" = ${channelId}
      LEFT JOIN LATERAL (
        SELECT MAX(oi."costPriceAtSale") AS "cost"
          FROM "OrderItem" oi
         WHERE oi."orderId" = l."orderId" AND oi."externalId" = l."externalId"
      ) i ON true
     WHERE l."channelId" = ${channelId} AND l."activityId" = ANY(${ids}::text[])
     GROUP BY l."activityId"`;
  for (const r of rows) {
    out.set(r.activityId, {
      orders: r.orders,
      cancelledOrders: r.cancelledOrders,
      units: r.units,
      revenue: r.revenue,
      profit: Math.round(r.revenue * (1 - feeRate) - r.cost),
      missingCostUnits: r.missingCostUnits,
    });
  }
  return out;
}

export interface LeafSales {
  /** Số cái của đơn không hủy / hoàn. */
  units: number;
  cancelledUnits: number;
}

/** Số bán theo từng phân loại của MỘT đợt — cho phần chi tiết khi khách bấm vào dòng đợt. */
export async function sessionLeafSales(channelId: string, activityId: string): Promise<Map<string, LeafSales>> {
  const rows = await prisma.$queryRaw<{ externalId: string; units: number; cancelledUnits: number }[]>`
    SELECT l."externalId",
           COALESCE(SUM(l."quantity") FILTER (WHERE o."shippingStatus" <> 'CANCELLED'), 0)::int AS "units",
           COALESCE(SUM(l."quantity") FILTER (WHERE o."shippingStatus" = 'CANCELLED'), 0)::int AS "cancelledUnits"
      FROM "flash_sale_order_lines" l
      JOIN "Order" o ON o."id" = l."orderId" AND o."channelId" = ${channelId}
     WHERE l."channelId" = ${channelId} AND l."activityId" = ${activityId}
     GROUP BY l."externalId"`;
  return new Map(rows.map((r) => [r.externalId, { units: r.units, cancelledUnits: r.cancelledUnits }]));
}
