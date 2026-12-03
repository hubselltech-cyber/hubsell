// ============================================================
// BÁN TẠI QUẦY — lập và hủy hóa đơn (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18)
//
// Một hóa đơn quầy = MỘT giao dịch database, không gọi sàn:
//   Order trên gian "Cửa hàng" (đã giao + đã quyết toán + đã rời kho, nguồn COUNTER) → trừ thẳng sổ Tổng kho
//   → dòng đầu hóa đơn `pos_sales` → dòng tiền `pos_payments` → dòng "tồn chờ đẩy" cho các sàn đã nối.
// Vì hóa đơn là một Order bình thường nên Lãi/Lỗ, tờ khai, sổ cái đơn, nhật ký kho tự nhận — không móc tay.
//
// Ba chốt chặn nằm ở đây, không ở trình duyệt:
//   1. Bấm đúp / gửi lại khi mạng chập chờn → khóa duy nhất (ownerId, clientSaleId): chỉ một hóa đơn, lượt sau
//      nhận lại đúng hóa đơn đó.
//   2. Tiền → máy chủ tính lại từ các dòng; lệch với số trình duyệt đang hiện thì từ chối (không âm thầm đổi tiền).
//   3. Tồn → kiểm lại SAU khi trừ, trong cùng giao dịch (dòng Product đang bị khóa bởi câu trừ): hai quầy cùng
//      bán món cuối thì một bên nhận cảnh báo, không bên nào bán âm mà không biết.
//
// Tiền của quầy đứng NGOÀI Order (mục 18.2): Order chỉ mang số mà Lãi/Lỗ cần (doanh thu, giảm giá, thực nhận).
// Tệp này KHÔNG trả giá vốn ra ngoài (R23: thu ngân không thấy giá vốn).
// ============================================================

import { Prisma, ShippingStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { toBusinessDateKey } from "../lib/date-range";
import {
  computePosTotals,
  newPosCode,
  posLineName,
  settlePosPayment,
  type PosSaleInput,
} from "../lib/pos-totals";
import { deductStockTx, restoreCounterSaleTx, type ShipSource } from "../integrations/order-stock";
import { finishStockPush, stageStockPush, type StockPushTicket } from "../integrations/inventory-push";
import { isTxConflict, isUniqueViolation, txBackoff as backoff } from "../lib/tx-retry";
import { ensurePosChannel } from "./pos-channel";
import { getPosProductsByIds, type PosProductView } from "./pos-catalog";
import { DEBT_KIND, addDebtDocTx, cancelSaleDebtTx, lockCustomerTx } from "./customer-debt";

export { isTxConflict };

/** Lỗi nghiệp vụ của quầy — route đổi thẳng thành HTTP `statusCode` + `{ error, code, ...payload }`. */
export class PosError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly payload: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "PosError";
  }
}

export interface PosActor {
  userId: string;
  ownerId: string;
  /** Chủ shop (ADMIN) — hủy được mọi hóa đơn, xem được hóa đơn của mọi người bán. */
  isOwner: boolean;
}

export const POS_WALK_IN_CUSTOMER = "Khách lẻ";
export const POS_PAYMENT_KIND = { SALE: "SALE", REFUND: "REFUND", COLLECT: "COLLECT" } as const;
export const POS_PAYMENT_METHOD = { CASH: "CASH", TRANSFER: "TRANSFER" } as const;

const COUNTER_SHIP_SOURCE: ShipSource = "COUNTER";
/** Loại dòng Nhật ký kho của hóa đơn quầy — dùng lại mã "Bán ngoài sàn" đã có ở cả web lẫn app (lib/stock-reason.ts). */
const COUNTER_LOG_KIND = "OFFLINE_SALE";

// Số lượt chạy lại cả giao dịch. Hai lý do chạy lại, đều an toàn vì giao dịch hỏng đã lùi sạch và giỏ có khóa
// chống trùng: (1) trùng mã hóa đơn — gần như không xảy ra (30^5 mã mỗi ngày); (2) database báo khóa chéo với
// một giao dịch khác đang ghi cùng sản phẩm (đơn sàn về, đơn rời kho) và chọn giao dịch này làm bên nhường.
const SALE_ATTEMPTS = 4;
// Giỏ 200 dòng × vài câu ghi sổ mỗi dòng: cho đủ thời gian, vẫn hữu hạn để không giữ kết nối mãi.
const SALE_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

export interface PosSaleLineView {
  /** Mã dòng hàng của hóa đơn — phiếu trả hàng chỉ đích danh dòng bằng mã này. */
  orderItemId: string;
  productId: string | null;
  skuCode: string;
  name: string;
  variantName: string | null;
  quantity: number;
  /** Khách đã trả lại bao nhiêu của dòng này (lũy kế các phiếu trả). */
  returnedQuantity: number;
  price: number;
  amount: number;
  imageUrl: string | null;
}

export interface PosSaleView {
  orderId: string;
  code: string;
  createdAt: Date;
  cashierId: string | null;
  cashierName: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paidAmount: number;
  /** Phần tiền mặt và chuyển khoản tính vào hóa đơn (tiền mặt đã trừ tiền thừa). */
  cashAmount: number;
  transferAmount: number;
  cashTendered: number;
  changeDue: number;
  lineCount: number;
  totalQuantity: number;
  note: string | null;
  priceEdits: unknown;
  oversold: unknown;
  cancelledAt: Date | null;
  cancelReason: string | null;
  /** Lũy kế hàng khách đã trả của hóa đơn: giá trị (đ) và số lượng (lát 3). */
  returnedAmount: number;
  returnedQuantity: number;
  /** Khách của hóa đơn; null = khách lẻ. Tên + số điện thoại là bản chụp lúc bán. */
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Phần ghi nợ lúc bán (0 = trả đủ). */
  debtAmount: number;
  /**
   * Chỉ có ở bản CHI TIẾT của hóa đơn bán nợ: hiện còn nợ bao nhiêu, đã thu nợ bao nhiêu cho hóa đơn này
   * (để hộp Hủy nói đúng số tiền sẽ trả lại khách). Danh sách không tính — null.
   */
  debtRemaining: number | null;
  debtCollected: number | null;
  /** Tổng nợ của khách NGAY SAU hóa đơn này (in trên phiếu: "Tổng nợ sau hóa đơn"). Chỉ có ở bản chi tiết của hóa đơn bán nợ. */
  debtBalanceAfter: number | null;
  /**
   * Chỉ có ở bản CHI TIẾT: khách đã THẬT SỰ trả bao nhiêu tiền cho hóa đơn này tính tới giờ (tiền lúc bán + thu nợ
   * cho hóa đơn − các lần đã trả lại). Trả hàng không bao giờ trả lại quá số này. Danh sách không tính — null.
   */
  paidNet: number | null;
  /**
   * Chỉ có ở bản CHI TIẾT: hóa đơn điện tử ĐÃ PHÁT HÀNH cho hóa đơn quầy này (chủ shop xuất tay ở Hóa đơn & Thuế —
   * worker tự xuất không đụng đơn quầy), hoặc null. Hủy / trả hàng ở quầy KHÔNG tự lập hóa đơn điều chỉnh (lát 4
   * chưa làm) — màn hình đọc ô này để nhắc người bán. Danh sách không tính — null.
   */
  eInvoice: { invoiceNo: string | null; invoiceSeries: string | null; issuedAt: Date | null } | null;
  lines: PosSaleLineView[];
}

type PosSaleHeader = Omit<PosSaleView, "lines" | "debtRemaining" | "debtCollected" | "debtBalanceAfter" | "paidNet" | "eInvoice">;

type PosSaleRow = Prisma.PosSaleGetPayload<Record<string, never>>;

function headerView(s: PosSaleRow): PosSaleHeader {
  const cashAmount = Number(s.cashTendered) - Number(s.changeDue);
  return {
    orderId: s.orderId,
    code: s.code,
    createdAt: s.createdAt,
    cashierId: s.cashierId,
    cashierName: s.cashierName,
    subtotal: Number(s.subtotal),
    discount: Number(s.discount),
    total: Number(s.total),
    paidAmount: Number(s.paidAmount),
    cashAmount,
    transferAmount: Number(s.paidAmount) - cashAmount,
    cashTendered: Number(s.cashTendered),
    changeDue: Number(s.changeDue),
    lineCount: s.lineCount,
    totalQuantity: s.totalQuantity,
    note: s.note,
    priceEdits: s.priceEdits,
    oversold: s.oversold,
    cancelledAt: s.cancelledAt,
    cancelReason: s.cancelReason,
    returnedAmount: Number(s.returnedAmount),
    returnedQuantity: s.returnedQuantity,
    customerId: s.customerId,
    customerName: s.customerName,
    customerPhone: s.customerPhone,
    debtAmount: Number(s.debtAmount),
  };
}

/** Tình trạng nợ hiện tại của một hóa đơn bán nợ: còn nợ + đã thu nợ (phần thu chưa bị hoàn). */
async function saleDebtState(
  s: PosSaleRow
): Promise<{ debtRemaining: number | null; debtCollected: number | null; debtBalanceAfter: number | null }> {
  const none = { debtRemaining: null, debtCollected: null, debtBalanceAfter: null };
  if (Number(s.debtAmount) <= 0) return none;
  const doc = await prisma.customerDebtEntry.findFirst({
    where: { ownerId: s.ownerId, saleOrderId: s.orderId, kind: DEBT_KIND.SALE },
    select: { id: true, remaining: true, balanceAfter: true },
  });
  if (!doc) return none;
  const allocations = await prisma.customerDebtAllocation.findMany({
    where: { docEntryId: doc.id, reversedAt: null },
    select: { creditEntryId: true, amount: true },
  });
  const payments = allocations.length
    ? await prisma.customerDebtEntry.findMany({
        where: { id: { in: [...new Set(allocations.map((a) => a.creditEntryId))] }, kind: DEBT_KIND.PAYMENT },
        select: { id: true },
      })
    : [];
  const paid = new Set(payments.map((p) => p.id));
  return {
    debtRemaining: Number(doc.remaining),
    debtBalanceAfter: Number(doc.balanceAfter),
    debtCollected: allocations.filter((a) => paid.has(a.creditEntryId)).reduce((sum, a) => sum + Number(a.amount), 0),
  };
}

/** Tiền đã ghi thẳng trên hóa đơn (thu lúc bán − các lần trả lại), chưa gồm thu nợ. Dùng chung cho màn hình và phiếu trả. */
export async function salePaymentsNet(db: Prisma.TransactionClient | typeof prisma, saleOrderId: string): Promise<number> {
  const sum = await db.posPayment.aggregate({ where: { saleOrderId }, _sum: { amount: true } });
  return Math.round(Number(sum._sum.amount ?? 0));
}

async function withLines(s: PosSaleRow): Promise<PosSaleView> {
  const [debt, direct, eInvoice] = await Promise.all([
    saleDebtState(s),
    salePaymentsNet(prisma, s.orderId),
    // Hóa đơn điện tử gốc đã phát hành (không tính hóa đơn điều chỉnh, không tính lượt lỗi / đã hủy). Đi theo chỉ mục orderId.
    prisma.invoiceLog.findFirst({
      where: { orderId: s.orderId, status: "ISSUED", adjustmentForLogId: null },
      orderBy: { createdAt: "desc" },
      select: { invoiceNo: true, invoiceSeries: true, issuedAt: true },
    }),
  ]);
  const items = await prisma.orderItem.findMany({
    where: { orderId: s.orderId },
    orderBy: { id: "asc" },
    select: {
      id: true,
      returnedQuantity: true,
      productId: true,
      channelSku: true,
      productName: true,
      variantName: true,
      quantity: true,
      price: true,
      imageUrl: true,
    },
  });
  return {
    ...headerView(s),
    ...debt,
    paidNet: direct + (debt.debtCollected ?? 0),
    eInvoice,
    lines: items.map((it) => ({
      orderItemId: it.id,
      returnedQuantity: it.returnedQuantity,
      productId: it.productId,
      skuCode: it.channelSku,
      name: it.productName,
      variantName: it.variantName,
      quantity: it.quantity,
      price: Number(it.price),
      amount: it.quantity * Number(it.price),
      imageUrl: it.imageUrl,
    })),
  };
}

/** Người bán chỉ thấy hóa đơn của chính mình; chủ shop thấy tất cả (R23). */
export function cashierScope(actor: PosActor): { cashierId?: string } {
  return actor.isOwner ? {} : { cashierId: actor.userId };
}

interface ShortLine {
  productId: string;
  skuCode: string;
  name: string;
  quantity: number;
  /** Số còn bán được TRƯỚC hóa đơn này (có thể âm). */
  available: number;
}

// ------------------------------------------------------------
// LẬP HÓA ĐƠN
// ------------------------------------------------------------

export async function createPosSale(
  actor: PosActor,
  input: PosSaleInput
): Promise<{ sale: PosSaleView; replayed: boolean }> {
  const { ownerId } = actor;
  const replay = async (): Promise<{ sale: PosSaleView; replayed: boolean } | null> => {
    const existing = await prisma.posSale.findUnique({
      where: { ownerId_clientSaleId: { ownerId, clientSaleId: input.clientSaleId } },
    });
    return existing ? { sale: await withLines(existing), replayed: true } : null;
  };

  // Giỏ này đã thành hóa đơn rồi (bấm đúp, trình duyệt gửi lại) → trả đúng hóa đơn đó, không kiểm gì thêm.
  const already = await replay();
  if (already) return already;

  const ids = input.lines.map((l) => l.productId);
  const products = await prisma.product.findMany({
    where: { userId: ownerId, id: { in: ids } },
    select: {
      id: true,
      skuCode: true,
      productName: true,
      variantName: true,
      imageUrl: true,
      sellingPrice: true,
      costPrice: true,
      quantityInStock: true,
      holdQuantity: true,
      isActive: true,
    },
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const gone = input.lines.filter((l) => !byId.get(l.productId)?.isActive);
  if (gone.length > 0) {
    throw new PosError(409, "PRODUCT_UNAVAILABLE", "Có sản phẩm đã bị xóa hoặc ngừng bán. Bỏ khỏi giỏ rồi thanh toán lại.", {
      products: gone.map((l) => {
        const p = byId.get(l.productId);
        return { productId: l.productId, skuCode: p?.skuCode ?? null, name: p ? posLineName(p.productName, p.variantName) : null };
      }),
    });
  }

  // Giá kho đã đổi từ lúc món vào giỏ mà thu ngân không chủ động sửa giá → hỏi lại, không tự chọn hộ.
  const changed = input.lines.filter((l) => !l.priceEdited && Number(byId.get(l.productId)!.sellingPrice) !== l.price);
  if (changed.length > 0) {
    throw new PosError(409, "PRICE_CHANGED", "Giá bán của một số sản phẩm vừa thay đổi.", {
      changes: changed.map((l) => {
        const p = byId.get(l.productId)!;
        return {
          productId: p.id,
          skuCode: p.skuCode,
          name: posLineName(p.productName, p.variantName),
          cartPrice: l.price,
          currentPrice: Number(p.sellingPrice),
        };
      }),
    });
  }

  const totals = computePosTotals(input.lines, input.discount);
  if (!totals.ok) throw new PosError(400, "INVALID_TOTALS", totals.error);
  const { subtotal, discount, total, totalQuantity } = totals.value;
  if (total !== input.expectedTotal) {
    throw new PosError(409, "TOTAL_MISMATCH", "Tổng tiền trên màn hình khác số máy chủ tính. Kiểm lại giỏ hàng rồi thanh toán lại.", {
      serverTotal: total,
      clientTotal: input.expectedTotal,
    });
  }
  // Khách của hóa đơn (tùy chọn). Trả thiếu chỉ thành GHI NỢ khi có khách; khách lẻ trả thiếu là lỗi.
  const customer = input.customerId
    ? await prisma.customer.findFirst({ where: { id: input.customerId, ownerId }, select: { id: true, name: true, phone: true } })
    : null;
  if (input.customerId && !customer) {
    throw new PosError(409, "CUSTOMER_NOT_FOUND", "Khách hàng đã chọn không còn trong danh sách. Chọn lại khách rồi thanh toán.");
  }
  const settled = settlePosPayment(total, { cash: input.cash, transfer: input.transfer }, { allowDebt: customer !== null });
  if (!settled.ok) {
    throw new PosError(400, "PAYMENT_INVALID", settled.error, settled.shortBy !== undefined ? { shortBy: settled.shortBy } : {});
  }
  const { cashApplied, transfer, change, debt } = settled.value;
  if (debt !== input.expectedDebt) {
    throw new PosError(409, "DEBT_MISMATCH", "Số ghi nợ trên màn hình khác số máy chủ tính. Kiểm lại tiền khách trả rồi thanh toán lại.", {
      serverDebt: debt,
      clientDebt: input.expectedDebt,
    });
  }

  const shortOf = (
    rows: { id: string; quantityInStock: number; holdQuantity: number }[],
    alreadyDeducted: boolean
  ): ShortLine[] => {
    const stock = new Map(rows.map((r) => [r.id, r.quantityInStock - r.holdQuantity]));
    const out: ShortLine[] = [];
    for (const l of input.lines) {
      const before = (stock.get(l.productId) ?? 0) + (alreadyDeducted ? l.quantity : 0);
      if (before < l.quantity) {
        const p = byId.get(l.productId)!;
        out.push({
          productId: p.id,
          skuCode: p.skuCode,
          name: posLineName(p.productName, p.variantName),
          quantity: l.quantity,
          available: before,
        });
      }
    }
    return out;
  };
  const insufficient = (lines: ShortLine[]) =>
    new PosError(409, "INSUFFICIENT_STOCK", "Sổ kho không đủ hàng cho một số sản phẩm.", { lines });

  // Kiểm sớm bằng số vừa đọc để khỏi mở giao dịch khi biết chắc thiếu; số chốt là lượt kiểm trong giao dịch.
  if (!input.allowOversell) {
    const early = shortOf(products, false);
    if (early.length > 0) throw insufficient(early);
  }

  const priceEdits = input.lines
    .filter((l) => Number(byId.get(l.productId)!.sellingPrice) !== l.price)
    .map((l) => {
      const p = byId.get(l.productId)!;
      return { productId: p.id, skuCode: p.skuCode, listPrice: Number(p.sellingPrice), price: l.price };
    });

  const [channel, cashier] = await Promise.all([
    ensurePosChannel(ownerId),
    prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } }),
  ]);

  for (let attempt = 0; attempt < SALE_ATTEMPTS; attempt++) {
    const now = new Date();
    const code = newPosCode(now);
    let ticket: StockPushTicket | null = null;
    try {
      const created = await prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            channelId: channel.id,
            orderCode: code,
            customerName: customer?.name ?? POS_WALK_IN_CUSTOMER,
            totalAmount: total,
            itemCount: input.lines.length,
            paymentStatus: "PAID",
            shippingStatus: ShippingStatus.DELIVERED,
            createdAt: now,
            deliveredAt: now,
            // Hàng đã trao + doanh thu đã phát sinh ngay tại quầy → coi như quyết toán xong: không vào "chờ sàn trả
            // tiền". Bán nợ cũng vậy (doanh thu tính lúc giao hàng — NĐ 254 Đ.9 k.1): actualPayout = giá trị đơn,
            // KHÔNG phải tiền đã thu; phần còn nợ nằm ở sổ nợ khách, tiền thật nằm ở pos_payments (R3).
            isSettled: true,
            settledAt: now,
            actualPayout: total,
            sellerVoucher: discount,
            // Hàng trao tay khách ngay tại quầy: đơn sinh ra đã "rời kho", không qua bộ đếm "đang giữ".
            stockShippedAt: now,
            stockShipSource: COUNTER_SHIP_SOURCE,
            items: {
              create: input.lines.map((l) => {
                const p = byId.get(l.productId)!;
                return {
                  productId: p.id,
                  channelSku: p.skuCode,
                  productName: posLineName(p.productName, p.variantName),
                  variantName: p.variantName,
                  quantity: l.quantity,
                  price: l.price,
                  costPriceAtSale: p.costPrice,
                  imageUrl: p.imageUrl,
                };
              }),
            },
          },
          select: { id: true },
        });

        // Trừ sổ THẲNG (reserve: false): cùng đường khóa với đơn sàn (vị trí → sản phẩm, theo mã tăng dần), không
        // có bước xin khóa FOR UPDATE nào trên Product → hai hóa đơn / một hóa đơn và một đơn sàn không khóa chéo.
        await deductStockTx(tx, order.id, "bán tại quầy", {
          reason: `Bán tại quầy — hóa đơn ${code}`,
          actorId: actor.userId,
          reserve: false,
          kind: COUNTER_LOG_KIND,
        });

        // Kiểm tồn SAU khi trừ: các dòng Product của giỏ đang bị giao dịch này khóa, số đọc ra là số thật.
        const after = await tx.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, quantityInStock: true, holdQuantity: true },
        });
        const short = shortOf(after, true);
        if (short.length > 0 && !input.allowOversell) throw insufficient(short);

        const sale = await tx.posSale.create({
          data: {
            orderId: order.id,
            ownerId,
            channelId: channel.id,
            clientSaleId: input.clientSaleId,
            code,
            cashierId: actor.userId,
            cashierName: cashier?.fullName ?? null,
            customerId: customer?.id ?? null,
            customerName: customer?.name ?? null,
            customerPhone: customer?.phone ?? null,
            subtotal,
            discount,
            total,
            paidAmount: total - debt,
            debtAmount: debt,
            cashTendered: input.cash,
            changeDue: change,
            lineCount: input.lines.length,
            totalQuantity,
            note: input.note,
            priceEdits: priceEdits as unknown as Prisma.InputJsonValue,
            oversold: short as unknown as Prisma.InputJsonValue,
            createdAt: now,
          },
        });

        const payments = [
          { method: POS_PAYMENT_METHOD.CASH, amount: cashApplied },
          { method: POS_PAYMENT_METHOD.TRANSFER, amount: transfer },
        ].filter((p) => p.amount > 0);
        if (payments.length > 0) {
          await tx.posPayment.createMany({
            data: payments.map((p) => ({
              ownerId,
              channelId: channel.id,
              saleOrderId: order.id,
              customerId: customer?.id ?? null,
              kind: POS_PAYMENT_KIND.SALE,
              method: p.method,
              amount: p.amount,
              receivedAt: now,
              createdById: actor.userId,
            })),
          });
        }

        // Sổ nợ ghi SAU CÙNG: dòng khách là khóa cuối của mọi đường (bán, hủy, thu nợ) → không khóa chéo.
        if (customer && debt > 0) {
          const locked = await lockCustomerTx(tx, ownerId, customer.id);
          if (!locked) throw new PosError(409, "CUSTOMER_NOT_FOUND", "Khách hàng đã chọn không còn trong danh sách. Chọn lại khách rồi thanh toán.");
          await addDebtDocTx(tx, locked, DEBT_KIND.SALE, debt, {
            note: `Bán nợ — hóa đơn ${code}`,
            occurredAt: now,
            clientRef: null,
            actorId: actor.userId,
            actorName: cashier?.fullName ?? null,
            saleOrderId: order.id,
          });
        } else if (customer) {
          await tx.customer.update({ where: { id: customer.id }, data: { lastActivityAt: now } });
        }

        ticket = await stageStockPush(tx, ids, { source: `bán tại quầy ${code}` });
        return sale;
      }, SALE_TX_OPTIONS);

      await finishStockPush(ticket);
      return { sale: await withLines(created), replayed: false };
    } catch (err) {
      if (isTxConflict(err)) {
        await backoff(attempt);
        continue;
      }
      if (!isUniqueViolation(err)) throw err;
      // Hai khả năng: (a) lượt gửi song song của CÙNG giỏ đã thắng → trả hóa đơn của nó;
      // (b) trùng mã hóa đơn → sinh mã khác, chạy lại cả giao dịch (giao dịch hỏng đã lùi sạch).
      const raced = await replay();
      if (raced) return raced;
    }
  }
  throw new PosError(503, "BUSY", "Hệ thống đang bận, hóa đơn CHƯA được lập. Bấm Thanh toán lại.");
}

// ------------------------------------------------------------
// HỦY HÓA ĐƠN
// ------------------------------------------------------------

/**
 * Ai được hủy (anh Trung chốt 03/12/2026): chủ shop hủy bất kỳ lúc nào; người bán chỉ hủy hóa đơn CỦA MÌNH
 * trong đúng ngày bán (giờ Việt Nam). Trả về câu từ chối, hoặc null khi được phép.
 */
export function cancelDeniedReason(
  actor: PosActor,
  sale: { cashierId: string | null; createdAt: Date },
  now: Date = new Date()
): string | null {
  if (actor.isOwner) return null;
  if (sale.cashierId !== actor.userId) return "Chỉ người lập hóa đơn hoặc chủ shop mới hủy được hóa đơn này.";
  if (toBusinessDateKey(sale.createdAt) !== toBusinessDateKey(now)) {
    return "Hóa đơn của ngày trước chỉ chủ shop hủy được.";
  }
  return null;
}

export async function cancelPosSale(
  actor: PosActor,
  orderId: string,
  reason: string
): Promise<{ sale: PosSaleView; alreadyCancelled: boolean; refunded: PosCancelRefund | null }> {
  const { ownerId } = actor;
  const found = await prisma.posSale.findFirst({ where: { orderId, ownerId } });
  if (!found) throw new PosError(404, "NOT_FOUND", "Không tìm thấy hóa đơn.");
  const denied = cancelDeniedReason(actor, found);
  if (denied) throw new PosError(403, "CANCEL_FORBIDDEN", denied);
  if (found.cancelledAt) return { sale: await withLines(found), alreadyCancelled: true, refunded: null };
  if (found.returnedQuantity > 0) throw hasReturnsError();
  const canceller = await prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } });

  let ticket: StockPushTicket | null = null;
  const run = () => prisma.$transaction(async (tx) => {
    // Hàm này khóa dòng Order trước tiên → hai lượt Hủy cùng lúc xếp hàng; lượt sau đọc lại thấy đã hủy.
    const restored = await restoreCounterSaleTx(
      tx,
      orderId,
      `Hủy hóa đơn bán tại quầy ${found.code} — ${reason}`,
      actor.userId
    );
    const fresh = await tx.posSale.findUniqueOrThrow({ where: { orderId } });
    if (fresh.cancelledAt) return { sale: fresh, alreadyCancelled: true, refunded: null };
    // Đọc dưới khóa dòng đơn: một phiếu trả hàng vừa chen vào → dừng, giao dịch lùi sạch phần tồn vừa cộng.
    if (fresh.returnedQuantity > 0) throw hasReturnsError();

    const now = new Date();
    // Đưa Order về đúng hình dạng một đơn hủy bình thường (doanh thu 0, không còn "đã quyết toán") để mọi
    // màn tài chính xử lý như đơn sàn bị hủy. KHÔNG đụng returnStatus: hóa đơn hủy không phải đơn hoàn,
    // không được hiện ở Đối soát đơn hoàn. Số tiền gốc vẫn nằm ở pos_sales để in lại / soát.
    await tx.order.update({
      where: { id: orderId },
      data: {
        shippingStatus: ShippingStatus.CANCELLED,
        paymentStatus: "REFUNDED",
        isSettled: false,
        settledAt: null,
        actualPayout: 0,
      },
    });

    // Trả lại đúng số đã thu, theo từng phương thức. Sổ tiền chỉ thêm dòng — không sửa, không xóa dòng cũ.
    const collected = await tx.posPayment.groupBy({
      by: ["method"],
      where: { saleOrderId: orderId },
      _sum: { amount: true },
    });
    const refunds: { method: string; amount: number; debtEntryId: string | null }[] = collected
      .map((c) => ({ method: c.method, amount: Number(c._sum.amount ?? 0), debtEntryId: null }))
      .filter((c) => c.amount > 0);

    // Hóa đơn bán nợ: xóa phần còn nợ; tiền ĐÃ THU NỢ cho chính hóa đơn này cũng trả lại khách (một thao tác,
    // không để lại "khách trả trước"). Khóa dòng khách ở đây — sau đơn và sau sản phẩm.
    const debt = await cancelSaleDebtTx(tx, ownerId, orderId, {
      saleCode: found.code,
      actorId: actor.userId,
      actorName: canceller?.fullName ?? null,
      at: now,
    });
    if (debt) refunds.push(...debt.refunds);

    if (refunds.length > 0) {
      await tx.posPayment.createMany({
        data: refunds.map((r) => ({
          ownerId,
          channelId: fresh.channelId,
          saleOrderId: orderId,
          customerId: fresh.customerId,
          debtEntryId: r.debtEntryId,
          kind: POS_PAYMENT_KIND.REFUND,
          method: r.method,
          amount: -r.amount,
          receivedAt: now,
          note: reason,
          createdById: actor.userId,
        })),
      });
    }
    const sumOf = (method: string) => refunds.filter((r) => r.method === method).reduce((s, r) => s + r.amount, 0);
    const refunded: PosCancelRefund = {
      cash: sumOf(POS_PAYMENT_METHOD.CASH),
      transfer: sumOf(POS_PAYMENT_METHOD.TRANSFER),
      debtCleared: debt?.cleared ?? 0,
    };

    const sale = await tx.posSale.update({
      where: { orderId },
      data: { cancelledAt: now, cancelledById: actor.userId, cancelReason: reason },
    });
    ticket = await stageStockPush(
      tx,
      restored.lines.map((l) => l.productId),
      { source: `hủy hóa đơn quầy ${found.code}` }
    );
    return { sale, alreadyCancelled: false, refunded };
  }, SALE_TX_OPTIONS);

  // Hủy tự chống lặp (mốc stockRestoredAt + cancelledAt đọc dưới khóa dòng đơn) nên chạy lại khi database báo
  // khóa chéo là an toàn.
  let result: Awaited<ReturnType<typeof run>> | null = null;
  for (let attempt = 0; attempt < SALE_ATTEMPTS && !result; attempt++) {
    try {
      result = await run();
    } catch (err) {
      if (!isTxConflict(err)) throw err;
      await backoff(attempt);
    }
  }
  if (!result) throw new PosError(503, "BUSY", "Hệ thống đang bận, hóa đơn CHƯA được hủy. Bấm Hủy lại.");

  await finishStockPush(ticket);
  return { sale: await withLines(result.sale), alreadyCancelled: result.alreadyCancelled, refunded: result.refunded };
}

/**
 * Hóa đơn đã có phiếu trả hàng thì không hủy nữa (lát 3): tiền và tồn của phần đã trả đã được xử lý ở phiếu trả,
 * hủy chồng lên sẽ trả tiền / cộng tồn hai lần. Khách trả nốt → lập phiếu trả phần còn lại.
 */
function hasReturnsError(): PosError {
  return new PosError(409, "HAS_RETURNS", "Hóa đơn này đã có trả hàng nên không hủy được. Khách trả nốt thì bấm Trả hàng cho phần còn lại.");
}

/** Hủy xong thì đã trả lại khách bao nhiêu (theo phương thức) và xóa bao nhiêu nợ — để màn hình nói thẳng. */
export interface PosCancelRefund {
  cash: number;
  transfer: number;
  debtCleared: number;
}

// ------------------------------------------------------------
// ĐỌC
// ------------------------------------------------------------

export async function getPosSale(actor: PosActor, orderId: string): Promise<PosSaleView | null> {
  const sale = await prisma.posSale.findFirst({ where: { orderId, ownerId: actor.ownerId, ...cashierScope(actor) } });
  return sale ? withLines(sale) : null;
}

export const POS_LIST_PAGE = 30;

/**
 * Lịch sử hóa đơn, mới nhất trước. Phân trang theo con trỏ (createdAt, orderId) — không OFFSET, không đếm tổng:
 * shop bán vài trăm hóa đơn mỗi ngày thì trang thứ 100 vẫn nhanh như trang đầu.
 */
export async function listPosSales(
  actor: PosActor,
  opts: {
    cursor?: { createdAt: Date; orderId: string } | null;
    limit?: number;
    code?: string | null;
    /** Chỉ hóa đơn lập trong khoảng [from, to) — "Hôm nay" của màn lịch sử. */
    from?: Date | null;
    to?: Date | null;
  } = {}
): Promise<{ sales: PosSaleHeader[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? POS_LIST_PAGE, 1), 100);
  const where: Prisma.PosSaleWhereInput = { ownerId: actor.ownerId, ...cashierScope(actor) };
  if (opts.code) where.code = { contains: opts.code, mode: "insensitive" };
  if (opts.from || opts.to) {
    where.createdAt = { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lt: opts.to } : {}) };
  }
  if (opts.cursor) {
    where.AND = [
      {
        OR: [
          { createdAt: { lt: opts.cursor.createdAt } },
          { createdAt: opts.cursor.createdAt, orderId: { lt: opts.cursor.orderId } },
        ],
      },
    ];
  }
  const rows = await prisma.posSale.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    sales: page.map(headerView),
    nextCursor: rows.length > limit && last ? encodePosCursor(last) : null,
  };
}

export function encodePosCursor(s: { createdAt: Date; orderId: string }): string {
  return `${s.createdAt.getTime()}_${s.orderId}`;
}

export function decodePosCursor(v: unknown): { createdAt: Date; orderId: string } | null {
  if (typeof v !== "string") return null;
  const cut = v.indexOf("_");
  if (cut <= 0) return null;
  const ms = Number(v.slice(0, cut));
  const orderId = v.slice(cut + 1);
  if (!Number.isSafeInteger(ms) || !orderId) return null;
  return { createdAt: new Date(ms), orderId };
}

/**
 * "SAO CHÉP THÀNH HÓA ĐƠN MỚI" (docs mục 15: sửa hóa đơn = hủy + sao chép). Trả các món CÒN BÁN của hóa đơn kèm
 * giá + tồn hiện tại, số lượng và đơn giá đã bán; món đã xóa / tắt bán nằm ở `missing` để màn hình nói rõ.
 */
export async function getPosSaleCopy(
  actor: PosActor,
  orderId: string
): Promise<{
  code: string;
  lines: { product: PosProductView; quantity: number; price: number }[];
  missing: { name: string; skuCode: string }[];
  discount: number;
  note: string | null;
  customer: { id: string; name: string; phone: string | null; debtBalance: number } | null;
} | null> {
  const sale = await getPosSale(actor, orderId);
  if (!sale) return null;
  const ids = sale.lines.map((l) => l.productId).filter((v): v is string => v !== null);
  const [products, customer] = await Promise.all([
    getPosProductsByIds(actor.ownerId, ids),
    sale.customerId
      ? prisma.customer.findFirst({
          where: { id: sale.customerId, ownerId: actor.ownerId },
          select: { id: true, name: true, phone: true, debtBalance: true },
        })
      : null,
  ]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: { product: PosProductView; quantity: number; price: number }[] = [];
  const missing: { name: string; skuCode: string }[] = [];
  for (const l of sale.lines) {
    const product = l.productId ? byId.get(l.productId) : undefined;
    if (product) lines.push({ product, quantity: l.quantity, price: l.price });
    else missing.push({ name: l.name, skuCode: l.skuCode });
  }
  return {
    code: sale.code,
    lines,
    missing,
    discount: sale.discount,
    note: sale.note,
    customer: customer ? { ...customer, debtBalance: Number(customer.debtBalance) } : null,
  };
}

/** Số hóa đơn đã hủy liệt kê kèm lý do trong tổng kết (đủ cho một ngày bán bình thường; mức tự chọn). */
const SUMMARY_CANCELLED_MAX = 20;

export interface PosDaySummary {
  /** Số hóa đơn lập trong khoảng, không tính hóa đơn đã hủy. */
  saleCount: number;
  cancelledCount: number;
  /** Doanh thu các hóa đơn còn hiệu lực lập trong khoảng (gồm cả phần bán nợ). */
  revenue: number;
  /** Tiền thực vào / ra trong khoảng theo phương thức — gồm thu nợ, đã trừ tiền trả lại do hủy (kể cả hủy hóa đơn ngày trước). */
  cash: number;
  transfer: number;
  /** Phần GHI NỢ của các hóa đơn còn hiệu lực lập trong khoảng. */
  debt: number;
  /** Trong cash + transfer có bao nhiêu là tiền THU NỢ (đã trừ các lần thu bị hủy). */
  collected: number;
  /** Các hóa đơn lập trong khoảng đã bị hủy, mới nhất trước, kèm lý do. */
  cancelled: { orderId: string; code: string; total: number; cancelReason: string | null; cancelledAt: Date | null; cashierName: string | null }[];
}

/** Tổng kết một khoảng thời gian [from, to). Người bán chỉ thấy phần của mình. */
export async function summarizePosSales(actor: PosActor, from: Date, to: Date): Promise<PosDaySummary> {
  const scope = cashierScope(actor);
  const cancelledWhere = { ownerId: actor.ownerId, ...scope, createdAt: { gte: from, lt: to }, cancelledAt: { not: null } };
  const moneyWhere = {
    ownerId: actor.ownerId,
    receivedAt: { gte: from, lt: to },
    ...(actor.isOwner ? {} : { createdById: actor.userId }),
  };
  const [sales, cancelledCount, cancelled, money, debtMoney] = await Promise.all([
    prisma.posSale.aggregate({
      where: { ownerId: actor.ownerId, ...scope, createdAt: { gte: from, lt: to }, cancelledAt: null },
      _count: { _all: true },
      _sum: { total: true, debtAmount: true },
    }),
    prisma.posSale.count({ where: cancelledWhere }),
    prisma.posSale.findMany({
      where: cancelledWhere,
      orderBy: [{ cancelledAt: "desc" }, { orderId: "desc" }],
      take: SUMMARY_CANCELLED_MAX,
      select: { orderId: true, code: true, total: true, cancelReason: true, cancelledAt: true, cashierName: true },
    }),
    prisma.posPayment.groupBy({ by: ["method"], where: moneyWhere, _sum: { amount: true } }),
    // Tiền thu nợ = dòng COLLECT, trừ các dòng hoàn của chính sổ nợ (hủy lần thu / hủy hóa đơn đã thu nợ).
    prisma.posPayment.aggregate({
      where: { ...moneyWhere, OR: [{ kind: POS_PAYMENT_KIND.COLLECT }, { kind: POS_PAYMENT_KIND.REFUND, debtEntryId: { not: null } }] },
      _sum: { amount: true },
    }),
  ]);
  const byMethod = new Map(money.map((m) => [m.method, Number(m._sum.amount ?? 0)]));
  return {
    saleCount: sales._count._all,
    cancelledCount,
    revenue: Number(sales._sum.total ?? 0),
    cash: byMethod.get(POS_PAYMENT_METHOD.CASH) ?? 0,
    transfer: byMethod.get(POS_PAYMENT_METHOD.TRANSFER) ?? 0,
    debt: Number(sales._sum.debtAmount ?? 0),
    collected: Number(debtMoney._sum.amount ?? 0),
    cancelled: cancelled.map((c) => ({ ...c, total: Number(c.total) })),
  };
}
