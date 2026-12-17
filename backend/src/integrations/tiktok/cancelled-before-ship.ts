// ============================================================
// ĐƠN TIKTOK HỦY TRƯỚC KHI GỬI = KHÔNG MẤT ĐỒNG NÀO (17/12/2026)
//
// Khách hỏi: đơn 587864252821309068 chưa đi sao lại bị trừ 12.600 đ. Get Unsettled
// Transactions của TikTok vẫn trả cước / phí ước tính cho đơn đã hủy, theo ba dạng thấy
// trên prod: (a) cước chiều đi của kiện chưa từng có vận đơn; (b) dòng hoàn mà thiếu dòng
// bán → tiền về âm gần bằng giá hàng; (c) số ước tính từ TRƯỚC lúc hủy, sàn không trả lại
// nữa nên nằm nguyên. Sao kê THẬT thì 114.725 / 114.725 đơn loại này (256 gian, 90 ngày)
// đều 0 đ: hoàn đủ tiền hàng, không cước, không phí, không thuế.
//
// → Đơn khớp luật dưới đây thì số ước tính ghi đúng hình của sao kê thật: giá hàng hoàn
// đủ, mọi khoản khác 0. Sao kê thật (isSettled) vẫn ghi đè như cũ, không qua đây.
// KHÔNG áp cho đơn đã có mã vận đơn hoặc có trục hoàn: kiện có thể đã rời kho, cước là thật.
// Docs: DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md mục 10.
// ============================================================

import { Prisma, ReturnStatus, ShippingStatus, type PrismaClient } from "@prisma/client";
import { mapTiktokBreakdownToSettlement, type TiktokSettlementDetailCols } from "./settlements";

/** Đủ cột để biết đơn hủy khi kiện chưa rời shop. */
export interface CancelledBeforeShipInput {
  shippingStatus: ShippingStatus;
  returnStatus: ReturnStatus;
  trackingCode: string | null;
  isSettled: boolean;
}

/** Đơn đã hủy, chưa từng có mã vận đơn, không có hàng hoàn, chưa có sao kê thật. */
export function isCancelledBeforeShip(o: CancelledBeforeShipInput): boolean {
  return (
    o.shippingStatus === ShippingStatus.CANCELLED &&
    o.returnStatus === ReturnStatus.NONE &&
    !o.trackingCode &&
    !o.isSettled
  );
}

/** Cùng luật viết thành bộ lọc DB — script chạy bù chọn đơn và chặn ghi nhầm bằng đúng câu này. */
export const CANCELLED_BEFORE_SHIP_WHERE = {
  shippingStatus: ShippingStatus.CANCELLED,
  returnStatus: ReturnStatus.NONE,
  OR: [{ trackingCode: null }, { trackingCode: "" }],
  isSettled: false,
} satisfies Prisma.OrderWhereInput;

type GoodsCols = Pick<
  TiktokSettlementDetailCols,
  "grossSales" | "sellerDiscount" | "refundGross" | "sellerDiscountRefund"
>;

/**
 * Sao kê của đơn hủy trước khi gửi: giá hàng hoàn đủ, còn lại 0. Đi qua CHÍNH bộ bóc bản
 * kê nên cột gộp Order luôn cùng luật với sao kê thật. Thiếu dòng bán (dạng b) thì lấy giá
 * hàng từ dòng hoàn.
 */
export function cancelledBeforeShipSettlement(goods: GoodsCols) {
  const gross = goods.grossSales !== 0 ? goods.grossSales : -goods.refundGross;
  const discount = goods.grossSales !== 0 ? goods.sellerDiscount : -goods.sellerDiscountRefund;
  return mapTiktokBreakdownToSettlement([
    {
      type: "ORDER",
      revenue_breakdown: {
        subtotal_before_discount_amount: String(gross),
        seller_discount_amount: String(discount),
        refund_subtotal_before_discount_amount: String(-gross),
        seller_discount_refund_amount: String(-discount),
      },
    },
  ]);
}

/**
 * Đưa số ước tính ĐANG LƯU của một đơn về hình "hủy trước khi gửi". Không có bản kê ước
 * tính thì không làm gì; điều kiện đơn kiểm lại ngay trong câu ghi nên sao kê thật vừa về
 * không bị đè. Trả true khi có sửa. Không đụng platformSubsidy: cột đó do luồng đồng bộ đơn
 * giữ khi chưa đối soát, và không được cộng vào đâu khi tiền về = 0.
 */
export async function clearCancelledBeforeShipEstimateTx(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<boolean> {
  const stored = await tx.tiktokOrderSettlement.findFirst({
    where: { orderId, estimated: true, order: CANCELLED_BEFORE_SHIP_WHERE },
    select: { grossSales: true, sellerDiscount: true, refundGross: true, sellerDiscountRefund: true },
  });
  if (!stored) return false;
  const { detail, order } = cancelledBeforeShipSettlement({
    grossSales: Number(stored.grossSales),
    sellerDiscount: Number(stored.sellerDiscount),
    refundGross: Number(stored.refundGross),
    sellerDiscountRefund: Number(stored.sellerDiscountRefund),
  });
  const { platformSubsidy: _kept, ...orderCols } = order;
  const updated = await tx.order.updateMany({
    where: { id: orderId, ...CANCELLED_BEFORE_SHIP_WHERE },
    data: { ...orderCols, expectedPayout: orderCols.actualPayout },
  });
  if (updated.count === 0) return false;
  await tx.tiktokOrderSettlement.updateMany({
    where: { orderId, estimated: true },
    data: { ...detail, shipOtherDetail: Prisma.DbNull },
  });
  return true;
}

export interface CancelledBeforeShipSweep {
  /** Đơn hủy trước khi gửi còn mang cước / phí / tiền về ước tính khác 0. */
  found: number;
  channels: number;
  /** Cước shop chịu đang hiện sai (Σ Order.shippingFeeDiff). */
  shippingDiff: number;
  /** Tiền về ước tính âm đang thành lỗ ảo ở Lãi/Lỗ. */
  negativePayout: number;
  fixed: number;
}

/**
 * Chạy bù cho số đã lưu trước bản sửa — gồm cả gian ngừng đồng bộ, nơi không còn lượt nào
 * ghi đè. Không gọi sàn. apply=false chỉ đếm. Mỗi đơn một giao dịch nhẹ; chạy lại vô hại.
 */
export async function sweepCancelledBeforeShipEstimates(
  db: PrismaClient,
  opts: { apply: boolean; channelId?: string }
): Promise<CancelledBeforeShipSweep> {
  const rows = await db.tiktokOrderSettlement.findMany({
    where: {
      estimated: true,
      OR: [{ settlementAmount: { not: 0 } }, { shippingCost: { not: 0 } }, { feeTaxAmount: { not: 0 } }],
      order: { ...CANCELLED_BEFORE_SHIP_WHERE, ...(opts.channelId ? { channelId: opts.channelId } : {}) },
    },
    select: {
      orderId: true,
      order: { select: { channelId: true, shippingFeeDiff: true, actualPayout: true } },
    },
  });
  const result: CancelledBeforeShipSweep = {
    found: rows.length,
    channels: new Set(rows.map((r) => r.order.channelId)).size,
    shippingDiff: rows.reduce((s, r) => s + Number(r.order.shippingFeeDiff), 0),
    negativePayout: rows.reduce((s, r) => s + Math.min(Number(r.order.actualPayout), 0), 0),
    fixed: 0,
  };
  if (!opts.apply) return result;
  for (const r of rows) {
    if (await db.$transaction((tx) => clearCancelledBeforeShipEstimateTx(tx, r.orderId))) result.fixed++;
  }
  return result;
}
