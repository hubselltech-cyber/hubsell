// ============================================================
// BÁN TẠI QUẦY — TRẢ HÀNG theo hóa đơn gốc (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26)
//
// Một phiếu trả = MỘT giao dịch database, không gọi sàn. Thứ tự khóa giống đường bán / hủy (đơn → sản phẩm →
// khách) nên không khóa chéo với chúng:
//   khóa dòng đơn → đọc dòng hàng + số đã trả → tính giá trị hàng trả (lib/pos-return.ts) → cộng lại sổ kho đúng
//   vị trí đã trừ → ghi số đã trả lên dòng hàng + tiền hoàn lên đơn (Lãi/Lỗ tự nhận như một đơn trả hàng một phần)
//   → trừ NỢ CÒN LẠI của chính hóa đơn → phần dư ghi dòng tiền âm (pos_payments REFUND) → phiếu trả `pos_returns`
//   → dòng "tồn chờ đẩy" cho các sàn đã nối.
//
// Bốn chốt chặn nằm ở đây, không ở trình duyệt:
//   1. Bấm đúp / gửi lại → khóa duy nhất (ownerId, clientRef), đọc lại DƯỚI khóa dòng đơn: chỉ một phiếu.
//   2. Trả quá số lượng → "còn trả được" đọc dưới khóa dòng đơn; hai máy cùng trả một món thì một bên bị từ chối.
//   3. Tiền → máy chủ tính lại giá trị hàng trả VÀ số tiền trả lại khách; lệch số màn hình đang hiện thì từ chối
//      (thu ngân không bao giờ đưa tiền theo một con số máy chủ không ghi).
//   4. Không trả lại quá số khách đã thật sự trả cho hóa đơn (nợ từng được điều chỉnh giảm thì phần đó không có tiền).
//
// Hóa đơn đã hủy không trả hàng được; hóa đơn đã có trả hàng không hủy được (pos-sale.ts) — hai đường không chồng.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { toBusinessDateKey } from "../lib/date-range";
import { newPosReturnCode } from "../lib/pos-totals";
import { computeReturn, splitReturnMoney, type PosReturnInput } from "../lib/pos-return";
import { isUniqueViolation, retryTxConflict } from "../lib/tx-retry";
import { lockOrderTx, restoreCounterReturnTx } from "../integrations/order-stock";
import { finishStockPush, stageStockPush, type StockPushTicket } from "../integrations/inventory-push";
import { returnSaleDebtTx } from "./customer-debt";
import {
  POS_PAYMENT_KIND,
  POS_PAYMENT_METHOD,
  PosError,
  cashierScope,
  getPosSale,
  salePaymentsNet,
  type PosActor,
  type PosSaleView,
} from "./pos-sale";

const RETURN_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;
/** Số lượt sinh lại mã phiếu khi trùng (30^5 mã mỗi ngày — gần như không xảy ra). */
const CODE_ATTEMPTS = 3;

export interface PosReturnLineView {
  orderItemId: string;
  productId: string | null;
  skuCode: string;
  name: string;
  quantity: number;
  amount: number;
  /** Đã cộng lại sổ Tổng kho. false = sản phẩm đã bị xóa khỏi Tổng kho, không còn sổ để cộng. */
  restocked: boolean;
}

export interface PosReturnView {
  id: string;
  code: string;
  saleOrderId: string;
  createdAt: Date;
  createdById: string | null;
  createdByName: string | null;
  reason: string;
  totalQuantity: number;
  goodsValue: number;
  /** Phần trừ vào nợ còn lại của chính hóa đơn. */
  debtReduced: number;
  refundCash: number;
  refundTransfer: number;
  /** Phần không trả bằng tiền vì khách chưa từng trả (nợ đã được điều chỉnh giảm trước đó). Bình thường = 0. */
  notRefunded: number;
  lines: PosReturnLineView[];
}

type PosReturnRow = Prisma.PosReturnGetPayload<Record<string, never>>;

function returnView(r: PosReturnRow): PosReturnView {
  const goodsValue = Number(r.goodsValue);
  const debtReduced = Number(r.debtReduced);
  const refundCash = Number(r.refundCash);
  const refundTransfer = Number(r.refundTransfer);
  return {
    id: r.id,
    code: r.code,
    saleOrderId: r.saleOrderId,
    createdAt: r.createdAt,
    createdById: r.createdById,
    createdByName: r.createdByName,
    reason: r.reason,
    totalQuantity: r.totalQuantity,
    goodsValue,
    debtReduced,
    refundCash,
    refundTransfer,
    notRefunded: goodsValue - debtReduced - refundCash - refundTransfer,
    lines: Array.isArray(r.lines) ? (r.lines as unknown as PosReturnLineView[]) : [],
  };
}

/**
 * Ai được lập phiếu trả — CÙNG luật với hủy hóa đơn (mức tự chọn, chờ anh Trung quyết có nới không): chủ shop bất
 * kỳ lúc nào; người bán chỉ với hóa đơn CỦA MÌNH trong đúng ngày bán (giờ Việt Nam). Lý do: trả hàng là đường tiền
 * đi RA khỏi két — khách mang hàng tới sau ngày bán thì chủ shop là người quyết.
 */
export function returnDeniedReason(
  actor: PosActor,
  sale: { cashierId: string | null; createdAt: Date },
  now: Date = new Date()
): string | null {
  if (actor.isOwner) return null;
  if (sale.cashierId !== actor.userId) return "Chỉ người lập hóa đơn hoặc chủ shop mới nhận trả hàng cho hóa đơn này.";
  if (toBusinessDateKey(sale.createdAt) !== toBusinessDateKey(now)) {
    return "Hóa đơn của ngày trước chỉ chủ shop nhận trả hàng được.";
  }
  return null;
}

const SALE_CANCELLED = () => new PosError(409, "SALE_CANCELLED", "Hóa đơn này đã hủy nên không trả hàng được nữa.");

export async function createPosReturn(
  actor: PosActor,
  orderId: string,
  input: PosReturnInput
): Promise<{ ret: PosReturnView; sale: PosSaleView; replayed: boolean }> {
  const { ownerId } = actor;
  const found = await prisma.posSale.findFirst({ where: { orderId, ownerId } });
  if (!found) throw new PosError(404, "NOT_FOUND", "Không tìm thấy hóa đơn.");
  const denied = returnDeniedReason(actor, found);
  if (denied) throw new PosError(403, "RETURN_FORBIDDEN", denied);

  const done = async (row: PosReturnRow, replayed: boolean) => {
    const sale = await getPosSale({ ...actor, isOwner: true }, row.saleOrderId);
    if (!sale) throw new PosError(404, "NOT_FOUND", "Không tìm thấy hóa đơn.");
    return { ret: returnView(row), sale, replayed };
  };
  const replayOf = (db: Prisma.TransactionClient | typeof prisma) =>
    db.posReturn.findUnique({ where: { ownerId_clientRef: { ownerId, clientRef: input.clientRef } } });

  const already = await replayOf(prisma);
  if (already) return done(already, true);
  if (found.cancelledAt) throw SALE_CANCELLED();
  const cashier = await prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } });

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    let ticket: StockPushTicket | null = null;
    try {
      const ran = await retryTxConflict(() =>
        prisma.$transaction(async (tx) => {
          ticket = null;
          await lockOrderTx(tx, orderId);
          // Dưới khóa dòng đơn: lượt gửi song song của CÙNG phiếu đã xong → trả đúng phiếu đó.
          const raced = await replayOf(tx);
          if (raced) return { row: raced, replayed: true };
          const sale = await tx.posSale.findUniqueOrThrow({ where: { orderId } });
          if (sale.cancelledAt) throw SALE_CANCELLED();

          const items = await tx.orderItem.findMany({
            where: { orderId },
            orderBy: { id: "asc" },
            select: { id: true, productId: true, channelSku: true, productName: true, quantity: true, returnedQuantity: true, price: true },
          });
          const computed = computeReturn(
            items.map((it) => ({ orderItemId: it.id, quantity: it.quantity, returnedQuantity: it.returnedQuantity, price: Number(it.price) })),
            Number(sale.discount),
            input.lines
          );
          if (!computed.ok) {
            throw new PosError(409, computed.code, computed.error, {
              orderItemId: computed.orderItemId,
              ...(computed.maxQuantity !== undefined ? { maxQuantity: computed.maxQuantity } : {}),
            });
          }
          if (computed.goodsValue !== input.expectedGoodsValue) {
            throw new PosError(409, "RETURN_VALUE_MISMATCH", "Giá trị hàng trả trên màn hình khác số máy chủ tính. Mở lại hóa đơn rồi trả hàng lại.", {
              serverGoodsValue: computed.goodsValue,
              clientGoodsValue: input.expectedGoodsValue,
            });
          }

          const now = new Date();
          const code = newPosReturnCode(now);
          const itemById = new Map(items.map((it) => [it.id, it]));

          // KHO: cộng lại ngay, đúng vị trí đã trừ. Dòng mà sản phẩm đã bị xóa khỏi Tổng kho thì không còn sổ để cộng.
          const restored = await restoreCounterReturnTx(
            tx,
            orderId,
            computed.lines.flatMap((l) => {
              const productId = itemById.get(l.orderItemId)!.productId;
              return productId ? [{ productId, quantity: l.quantity }] : [];
            }),
            `Khách trả hàng tại quầy — phiếu ${code}, hóa đơn ${sale.code}`,
            actor.userId
          );
          if (restored.cancelled) throw SALE_CANCELLED();

          // ĐƠN: số đã trả từng dòng + tiền hoàn lũy kế. Lãi/Lỗ đọc đúng các cột này như một đơn sàn trả hàng một
          // phần đã nhập lại kho (returnRestocked → thu hồi giá vốn phần trả). KHÔNG đụng returnStatus: hàng đã
          // nằm lại trên kệ, không có kiện nào "chờ về" để hiện ở Đối soát đơn hoàn.
          for (const l of computed.lines) {
            const it = itemById.get(l.orderItemId)!;
            await tx.orderItem.update({
              where: { id: it.id },
              data: { returnedQuantity: l.returnedAfter, ...(it.productId ? { returnRestocked: true } : {}) },
            });
          }
          const returnedAmount = Number(sale.returnedAmount) + computed.goodsValue;
          await tx.order.update({
            where: { id: orderId },
            data: { refundedAmount: returnedAmount, actualPayout: Number(sale.total) - returnedAmount },
          });

          // NỢ rồi TIỀN: trừ nợ còn lại của chính hóa đơn trước; phần dư trả lại khách, không quá số khách đã trả.
          const debt = await returnSaleDebtTx(tx, ownerId, orderId, computed.goodsValue, {
            saleCode: sale.code,
            returnCode: code,
            actorId: actor.userId,
            actorName: cashier?.fullName ?? null,
            at: now,
          });
          const paidNet = (await salePaymentsNet(tx, orderId)) + debt.collected;
          const money = splitReturnMoney(computed.goodsValue - debt.reduced, 0, paidNet);
          if (money.refund !== input.expectedRefund) {
            throw new PosError(409, "REFUND_MISMATCH", "Số tiền trả lại khách vừa thay đổi (hóa đơn có thu nợ hoặc trả hàng ở máy khác). Mở lại hóa đơn rồi trả hàng lại.", {
              serverRefund: money.refund,
              clientRefund: input.expectedRefund,
            });
          }
          if (money.refund > 0) {
            await tx.posPayment.create({
              data: {
                ownerId,
                channelId: sale.channelId,
                saleOrderId: orderId,
                customerId: sale.customerId,
                kind: POS_PAYMENT_KIND.REFUND,
                method: input.refundMethod,
                amount: -money.refund,
                receivedAt: now,
                note: `Trả hàng ${code} — ${input.reason}`,
                createdById: actor.userId,
              },
            });
          }

          const row = await tx.posReturn.create({
            data: {
              ownerId,
              channelId: sale.channelId,
              saleOrderId: orderId,
              code,
              clientRef: input.clientRef,
              customerId: sale.customerId,
              goodsValue: computed.goodsValue,
              debtReduced: debt.reduced,
              refundCash: input.refundMethod === POS_PAYMENT_METHOD.CASH ? money.refund : 0,
              refundTransfer: input.refundMethod === POS_PAYMENT_METHOD.TRANSFER ? money.refund : 0,
              totalQuantity: computed.totalQuantity,
              reason: input.reason,
              lines: computed.lines.map((l): PosReturnLineView => {
                const it = itemById.get(l.orderItemId)!;
                return {
                  orderItemId: it.id,
                  productId: it.productId,
                  skuCode: it.channelSku,
                  name: it.productName,
                  quantity: l.quantity,
                  amount: l.amount,
                  restocked: it.productId !== null,
                };
              }) as unknown as Prisma.InputJsonValue,
              createdById: actor.userId,
              createdByName: cashier?.fullName ?? null,
              createdAt: now,
            },
          });
          await tx.posSale.update({
            where: { orderId },
            data: { returnedAmount, returnedQuantity: { increment: computed.totalQuantity } },
          });
          ticket = await stageStockPush(
            tx,
            restored.lines.map((l) => l.productId),
            { source: `trả hàng quầy ${code}` }
          );
          return { row, replayed: false };
        }, RETURN_TX_OPTIONS)
      );
      if (!ran) throw new PosError(503, "BUSY", "Hệ thống đang bận, phiếu trả hàng CHƯA được ghi. Bấm lại.");
      if (!ran.value.replayed) await finishStockPush(ticket);
      return done(ran.value.row, ran.value.replayed);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // (a) lượt gửi song song của CÙNG phiếu đã thắng → trả phiếu của nó; (b) trùng mã phiếu → sinh mã khác, chạy lại.
      const raced = await replayOf(prisma);
      if (raced) return done(raced, true);
    }
  }
  throw new PosError(503, "BUSY", "Hệ thống đang bận, phiếu trả hàng CHƯA được ghi. Bấm lại.");
}

/** Các phiếu trả của một hóa đơn, cũ trước. Người bán chỉ đọc được phiếu trên hóa đơn của mình (R23). */
export async function listSaleReturns(actor: PosActor, orderId: string): Promise<PosReturnView[]> {
  const sale = await prisma.posSale.findFirst({ where: { orderId, ownerId: actor.ownerId, ...cashierScope(actor) }, select: { orderId: true } });
  if (!sale) return [];
  const rows = await prisma.posReturn.findMany({
    where: { ownerId: actor.ownerId, saleOrderId: orderId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map(returnView);
}

export interface PosReturnSummary {
  count: number;
  goodsValue: number;
  refundCash: number;
  refundTransfer: number;
  debtReduced: number;
}

/** Trả hàng trong khoảng [from, to) theo ngày lập phiếu. Người bán chỉ thấy phiếu do mình lập. */
export async function summarizePosReturns(actor: PosActor, from: Date, to: Date): Promise<PosReturnSummary> {
  const sum = await prisma.posReturn.aggregate({
    where: {
      ownerId: actor.ownerId,
      createdAt: { gte: from, lt: to },
      ...(actor.isOwner ? {} : { createdById: actor.userId }),
    },
    _count: { _all: true },
    _sum: { goodsValue: true, refundCash: true, refundTransfer: true, debtReduced: true },
  });
  return {
    count: sum._count._all,
    goodsValue: Number(sum._sum.goodsValue ?? 0),
    refundCash: Number(sum._sum.refundCash ?? 0),
    refundTransfer: Number(sum._sum.refundTransfer ?? 0),
    debtReduced: Number(sum._sum.debtReduced ?? 0),
  };
}
