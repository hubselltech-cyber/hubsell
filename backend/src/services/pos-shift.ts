// ============================================================
// BÁN TẠI QUẦY — CA BÁN HÀNG: mở ca, kết ca + đếm két (lát 3, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27)
//
// Ca KHÔNG chặn việc bán: không mở ca vẫn lập hóa đơn được; ca chỉ là khung thời gian để đối chiếu két.
// Tiền của ca KHÔNG có sổ riêng — đọc thẳng pos_payments do chính người bán ghi trong [mở ca, kết ca):
// một nguồn số với Tổng kết ngày và Báo cáo dòng tiền, không thể lệch nhau.
//
//   Đang mở  → số đọc sống mỗi lần xem.
//   Kết ca   → chụp số một lần dưới khóa dòng ca (FOR UPDATE), sau đó không sửa: phiếu kết ca in lại luôn y nguyên.
//
// Mỗi người bán tối đa MỘT ca đang mở — chỉ mục duy nhất một phần ở database (pos_shifts_one_open_idx) chặn hai
// lượt "Bắt đầu ca" cùng lúc. Người bán chỉ thấy / kết ca của mình; chủ shop thấy và kết được ca của mọi người.
//
// Giới hạn đã biết (ghi ở docs mục 27): chủ shop kết ca HỘ đúng lúc người bán đang bấm Thanh toán thì hóa đơn
// đó có thể rơi vào khe giữa hai ca (ghi sau khi chụp số, mốc thời gian trước giờ kết ca). Người tự kết ca của
// mình không gặp vì không thể vừa bán vừa kết ca.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { DEBT_LIST_MAX_ROWS, debtPageWindow, type DebtPageWindow, type DebtPaging } from "../lib/customer-debt-input";
import { expectedShiftCash, shiftDifference, shiftMoneyOf, type ShiftCloseInput, type ShiftMoney, type ShiftOpenInput } from "../lib/pos-shift";
import { isUniqueViolation } from "../lib/tx-retry";
import { PosError, type PosActor } from "./pos-sale";

type Db = Prisma.TransactionClient | typeof prisma;
type PosShiftRow = Prisma.PosShiftGetPayload<Record<string, never>>;

export interface PosShiftView {
  id: string;
  cashierId: string;
  cashierName: string | null;
  openedAt: Date;
  openingCash: number;
  /** null = ca đang mở; các số bên dưới khi đó là số SỐNG tới lúc đọc (cashOut 0, chưa có tiền đếm). */
  closedAt: Date | null;
  closedByName: string | null;
  cashIn: number;
  cashRefund: number;
  transferNet: number;
  saleCount: number;
  cashOut: number;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  note: string | null;
}

/** Tiền + số hóa đơn của một người bán trong [from, to). */
async function shiftActivity(db: Db, ownerId: string, cashierId: string, from: Date, to: Date): Promise<ShiftMoney & { saleCount: number }> {
  const [groups, saleCount] = await Promise.all([
    db.posPayment.groupBy({
      by: ["method", "kind"],
      where: { ownerId, createdById: cashierId, receivedAt: { gte: from, lt: to } },
      _sum: { amount: true },
    }),
    db.posSale.count({ where: { ownerId, cashierId, createdAt: { gte: from, lt: to }, cancelledAt: null } }),
  ]);
  return { ...shiftMoneyOf(groups.map((g) => ({ method: g.method, amount: Number(g._sum.amount ?? 0) }))), saleCount };
}

function closedView(s: PosShiftRow): PosShiftView {
  return {
    id: s.id,
    cashierId: s.cashierId,
    cashierName: s.cashierName,
    openedAt: s.openedAt,
    openingCash: Number(s.openingCash),
    closedAt: s.closedAt,
    closedByName: s.closedByName,
    cashIn: Number(s.cashIn ?? 0),
    cashRefund: Number(s.cashRefund ?? 0),
    transferNet: Number(s.transferNet ?? 0),
    saleCount: s.saleCount ?? 0,
    cashOut: Number(s.cashOut ?? 0),
    expectedCash: Number(s.expectedCash ?? 0),
    countedCash: s.countedCash === null ? null : Number(s.countedCash),
    difference: s.difference === null ? null : Number(s.difference),
    note: s.note,
  };
}

async function shiftView(s: PosShiftRow, now: Date = new Date()): Promise<PosShiftView> {
  if (s.closedAt) return closedView(s);
  const live = await shiftActivity(prisma, s.ownerId, s.cashierId, s.openedAt, now);
  return {
    ...closedView(s),
    ...live,
    cashOut: 0,
    expectedCash: expectedShiftCash(Number(s.openingCash), live, 0),
    countedCash: null,
    difference: null,
  };
}

/** Ca đang mở của chính người đang đăng nhập (kèm số sống), hoặc null. */
export async function getCurrentShift(actor: PosActor): Promise<PosShiftView | null> {
  const open = await prisma.posShift.findFirst({ where: { ownerId: actor.ownerId, cashierId: actor.userId, closedAt: null } });
  return open ? shiftView(open) : null;
}

/** Bắt đầu ca cho chính mình. Đang có ca mở (bấm đúp, mở ở máy khác) → trả ca đó, không tạo thêm. */
export async function openShift(actor: PosActor, input: ShiftOpenInput): Promise<{ shift: PosShiftView; alreadyOpen: boolean }> {
  const existing = await getCurrentShift(actor);
  if (existing) return { shift: existing, alreadyOpen: true };
  const cashier = await prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } });
  try {
    const created = await prisma.posShift.create({
      data: { ownerId: actor.ownerId, cashierId: actor.userId, cashierName: cashier?.fullName ?? null, openingCash: input.openingCash },
    });
    return { shift: await shiftView(created), alreadyOpen: false };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await getCurrentShift(actor);
    if (!raced) throw err;
    return { shift: raced, alreadyOpen: true };
  }
}

/**
 * Kết ca: chụp số dưới khóa dòng ca. "Tiền mặt theo sổ" máy chủ tính phải bằng số màn hình đang hiện — lệch nghĩa là
 * vừa có tiền vào / ra sau khi người bán mở hộp kết ca → từ chối kèm số mới để đếm lại.
 */
export async function closeShift(
  actor: PosActor,
  shiftId: string,
  input: ShiftCloseInput
): Promise<{ shift: PosShiftView; alreadyClosed: boolean }> {
  const closer = await prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } });
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "pos_shifts" WHERE "id" = ${shiftId} AND "ownerId" = ${actor.ownerId} FOR UPDATE`;
    if (locked.length === 0) throw new PosError(404, "NOT_FOUND", "Không tìm thấy ca bán hàng.");
    const shift = await tx.posShift.findUniqueOrThrow({ where: { id: shiftId } });
    if (!actor.isOwner && shift.cashierId !== actor.userId) {
      throw new PosError(403, "SHIFT_FORBIDDEN", "Chỉ người mở ca hoặc chủ shop mới kết được ca này.");
    }
    if (shift.closedAt) return { shift, alreadyClosed: true };

    const now = new Date();
    const activity = await shiftActivity(tx, shift.ownerId, shift.cashierId, shift.openedAt, now);
    const expectedCash = expectedShiftCash(Number(shift.openingCash), activity, input.cashOut);
    if (expectedCash !== input.expectedCash) {
      throw new PosError(409, "EXPECTED_CHANGED", "Tiền mặt theo sổ vừa thay đổi (có hóa đơn, thu nợ hoặc trả hàng mới). Xem số mới rồi kết ca lại.", {
        expectedCash,
      });
    }
    const closed = await tx.posShift.update({
      where: { id: shiftId },
      data: {
        closedAt: now,
        closedById: actor.userId,
        closedByName: closer?.fullName ?? null,
        cashIn: activity.cashIn,
        cashRefund: activity.cashRefund,
        transferNet: activity.transferNet,
        saleCount: activity.saleCount,
        cashOut: input.cashOut,
        expectedCash,
        countedCash: input.countedCash,
        difference: shiftDifference(input.countedCash, expectedCash),
        note: input.note,
      },
    });
    return { shift: closed, alreadyClosed: false };
  });
  return { shift: closedView(result.shift), alreadyClosed: result.alreadyClosed };
}

export type PosShiftPage = { shifts: PosShiftView[] } & Omit<DebtPageWindow, "skip">;

/** Các ca, mới nhất trước, phân trang 20 / 50 / 100. Người bán chỉ thấy ca của mình. */
export async function listShifts(actor: PosActor, paging: DebtPaging): Promise<PosShiftPage> {
  const where: Prisma.PosShiftWhereInput = { ownerId: actor.ownerId, ...(actor.isOwner ? {} : { cashierId: actor.userId }) };
  const counted = await prisma.posShift.count({ where, take: DEBT_LIST_MAX_ROWS + 1 });
  const { skip, ...window } = debtPageWindow(counted, paging);
  const rows = await prisma.posShift.findMany({
    where,
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    skip,
    take: window.pageSize,
  });
  // Ca đang mở trên trang (nhiều nhất bằng số người bán đang trong ca) đọc số sống; ca đã kết đọc số đã chụp.
  const now = new Date();
  return { shifts: await Promise.all(rows.map((r) => shiftView(r, now))), ...window };
}
