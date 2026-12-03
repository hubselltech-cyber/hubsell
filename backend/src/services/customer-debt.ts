// ============================================================
// CÔNG NỢ KHÁCH HÀNG — danh bạ khách + sổ nợ (03/12/2026, lát 2,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15, 17 R16–R18, 18.2, 24).
//
// MỘT nguồn số (R18 — bẫy "tổng nợ lệch chi tiết" của phần mềm khác):
//     customers.debtBalance = Σ customer_debt_entries.amount = Σ remaining của chứng từ dương.
// Mọi thay đổi nợ đi qua HAI hàm trong tệp này, luôn dưới khóa dòng khách (SELECT … FOR UPDATE), cùng
// giao dịch với dòng sổ:
//   · addDebtDocTx     — chứng từ TĂNG nợ (bán nợ, nợ đầu kỳ, điều chỉnh tăng), sinh ra kèm "còn nợ";
//   · applyDebtCreditTx — GIẢM nợ (thu nợ, điều chỉnh giảm), trừ vào chứng từ cũ trước, ghi bảng phân bổ.
// Sổ chỉ thêm: sai thì ghi dòng đảo (hủy lần thu = PAYMENT_VOID, hủy hóa đơn = SALE_CANCEL); khách trả hàng của
// hóa đơn còn nợ = SALE_RETURN (returnSaleDebtTx — giảm đúng chứng từ của hóa đơn đó, không phân bổ sang nợ khác).
//
// MỘT đường thu nợ (R17): collectDebt. Tiền thu ghi vào pos_payments (kind COLLECT) — Báo cáo dòng tiền
// đọc ở đó; Lãi/Lỗ KHÔNG đổi khi thu nợ (doanh thu đã ghi lúc bán — NĐ 254 Đ.9 k.1).
//
// Thứ tự khóa: dòng khách luôn khóa SAU CÙNG (sau đơn, sau sản phẩm) ở mọi đường → không khóa chéo.
// Bảng customers không có khóa ngoại trỏ tới nên FOR UPDATE ở đây không đụng khóa KEY SHARE nào.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { toBusinessDateKey } from "../lib/date-range";
import { isUniqueViolation, retryTxConflict } from "../lib/tx-retry";
import {
  DEBT_LIST_MAX_ROWS,
  DEBT_MAX_AMOUNT,
  DEBT_PAGE_SIZE_DEFAULT,
  debtPageWindow,
  type CollectInput,
  type CustomerInput,
  type DebtDocInput,
  type DebtMethod,
  type DebtPageWindow,
  type DebtPaging,
} from "../lib/customer-debt-input";
import { findPosChannel } from "./pos-channel";

type Tx = Prisma.TransactionClient;

/** Lỗi nghiệp vụ — route đổi thẳng thành HTTP `statusCode` + `{ error, code, ...payload }`. */
export class DebtError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly payload: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "DebtError";
  }
}

export interface DebtActor {
  userId: string;
  ownerId: string;
  isOwner: boolean;
}

export const DEBT_KIND = {
  SALE: "SALE",
  OPENING: "OPENING",
  ADJUST: "ADJUST",
  PAYMENT: "PAYMENT",
  SALE_CANCEL: "SALE_CANCEL",
  PAYMENT_VOID: "PAYMENT_VOID",
  /** Khách trả hàng của hóa đơn còn nợ (lát 3): giảm thẳng "còn nợ" của chính hóa đơn đó. */
  SALE_RETURN: "SALE_RETURN",
} as const;
export type DebtKind = (typeof DEBT_KIND)[keyof typeof DEBT_KIND];

/** Hai loại dòng tiền mà sổ nợ ghi vào pos_payments. */
const MONEY_KIND = { COLLECT: "COLLECT", REFUND: "REFUND" } as const;

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 } as const;
const BUSY = () => new DebtError(503, "BUSY", "Hệ thống đang bận, CHƯA ghi được. Bấm lại.");

// ------------------------------------------------------------
// KHÁCH HÀNG
// ------------------------------------------------------------

export interface CustomerView {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  debtBalance: number;
  lastActivityAt: Date | null;
  createdAt: Date;
}

const CUSTOMER_SELECT = {
  id: true,
  name: true,
  phone: true,
  note: true,
  debtBalance: true,
  lastActivityAt: true,
  createdAt: true,
} satisfies Prisma.CustomerSelect;

type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER_SELECT }>;

function customerView(c: CustomerRow): CustomerView {
  return { ...c, debtBalance: Number(c.debtBalance) };
}

/** Điều kiện tìm khách: mỗi từ phải nằm trong tên; chuỗi toàn chữ số thì khớp cả số điện thoại. */
function searchWhere(ownerId: string, q: unknown): Prisma.CustomerWhereInput {
  const text = typeof q === "string" ? q.trim().slice(0, 80) : "";
  if (!text) return { ownerId };
  const digits = text.replace(/[\s.\-()+]/g, "");
  const byName: Prisma.CustomerWhereInput = {
    AND: text
      .split(/\s+/)
      .slice(0, 5)
      .map((t) => ({ name: { contains: t, mode: "insensitive" as const } })),
  };
  if (/^\d{3,}$/.test(digits)) {
    const phone = digits.startsWith("84") && digits.length >= 11 ? `0${digits.slice(2)}` : digits;
    return { ownerId, OR: [{ phone: { contains: phone } }, byName] };
  }
  return { ownerId, ...byName };
}

/** Ô chọn khách ở màn bán: vài khách khớp nhất. Không gõ gì → khách vừa giao dịch gần đây. */
export async function searchCustomers(ownerId: string, q: unknown, limit = 12): Promise<CustomerView[]> {
  const rows = await prisma.customer.findMany({
    where: searchWhere(ownerId, q),
    orderBy: [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: Math.min(Math.max(limit, 1), 50),
    select: CUSTOMER_SELECT,
  });
  return rows.map(customerView);
}

const FIRST_PAGE: DebtPaging = { page: 1, pageSize: DEBT_PAGE_SIZE_DEFAULT };

export type DebtPageInfo = Omit<DebtPageWindow, "skip">;

function pageInfo(w: DebtPageWindow): DebtPageInfo {
  return { total: w.total, totalCapped: w.totalCapped, page: w.page, pageSize: w.pageSize, pageCount: w.pageCount };
}

/**
 * Danh sách của màn Công nợ, phân trang 20 / 50 / 100 dòng. "Đang nợ" xếp nợ lớn trước (chỉ mục một phần); "Tất cả"
 * xếp khách mới trước. Đếm trước (có chặn trên DEBT_LIST_MAX_ROWS) rồi mới lấy trang: trang xin vượt trang cuối thì
 * trả trang cuối.
 */
export async function listCustomers(
  ownerId: string,
  opts: { q?: unknown; owingOnly: boolean; paging?: DebtPaging }
): Promise<{ customers: CustomerView[] } & DebtPageInfo> {
  const where = searchWhere(ownerId, opts.q);
  if (opts.owingOnly) where.debtBalance = { gt: 0 };
  const counted = await prisma.customer.count({ where, take: DEBT_LIST_MAX_ROWS + 1 });
  const w = debtPageWindow(counted, opts.paging ?? FIRST_PAGE);
  const rows = await prisma.customer.findMany({
    where,
    orderBy: opts.owingOnly ? [{ debtBalance: "desc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }],
    skip: w.skip,
    take: w.pageSize,
    select: CUSTOMER_SELECT,
  });
  return { customers: rows.map(customerView), ...pageInfo(w) };
}

/** Hai số đầu màn Công nợ: bao nhiêu khách đang nợ, tổng phải thu. */
export async function customerDebtTotals(ownerId: string): Promise<{ owingCount: number; totalDebt: number; customerCount: number }> {
  const [owing, all] = await Promise.all([
    prisma.customer.aggregate({ where: { ownerId, debtBalance: { gt: 0 } }, _count: { _all: true }, _sum: { debtBalance: true } }),
    prisma.customer.count({ where: { ownerId } }),
  ]);
  return { owingCount: owing._count._all, totalDebt: Number(owing._sum.debtBalance ?? 0), customerCount: all };
}

export async function getCustomer(ownerId: string, id: string): Promise<CustomerView | null> {
  const row = await prisma.customer.findFirst({ where: { id, ownerId }, select: CUSTOMER_SELECT });
  return row ? customerView(row) : null;
}

async function phoneTaken(ownerId: string, phone: string): Promise<DebtError> {
  const existing = await prisma.customer.findFirst({ where: { ownerId, phone }, select: CUSTOMER_SELECT });
  return new DebtError(409, "PHONE_EXISTS", "Số điện thoại này đã có trong danh sách khách.", {
    customer: existing ? customerView(existing) : null,
  });
}

export async function createCustomer(actor: DebtActor, input: CustomerInput): Promise<CustomerView> {
  try {
    const row = await prisma.customer.create({
      data: { ownerId: actor.ownerId, name: input.name, phone: input.phone, note: input.note, createdById: actor.userId },
      select: CUSTOMER_SELECT,
    });
    return customerView(row);
  } catch (err) {
    if (isUniqueViolation(err) && input.phone) throw await phoneTaken(actor.ownerId, input.phone);
    throw err;
  }
}

export async function updateCustomer(actor: DebtActor, id: string, input: CustomerInput): Promise<CustomerView> {
  const found = await prisma.customer.findFirst({ where: { id, ownerId: actor.ownerId }, select: { id: true } });
  if (!found) throw new DebtError(404, "NOT_FOUND", "Không tìm thấy khách hàng.");
  try {
    const row = await prisma.customer.update({
      where: { id },
      data: { name: input.name, phone: input.phone, note: input.note },
      select: CUSTOMER_SELECT,
    });
    return customerView(row);
  } catch (err) {
    if (isUniqueViolation(err) && input.phone) throw await phoneTaken(actor.ownerId, input.phone);
    throw err;
  }
}

// ------------------------------------------------------------
// SỔ NỢ — hai hàm ghi (trong giao dịch, dưới khóa dòng khách)
// ------------------------------------------------------------

export interface LockedCustomer {
  id: string;
  ownerId: string;
  name: string;
  phone: string | null;
  /** Số dư hiện tại — hai hàm ghi bên dưới tự cập nhật trường này sau mỗi dòng sổ. */
  balance: number;
}

/** Khóa dòng khách cho tới hết giao dịch. Không thấy khách (sai shop / đã xóa) → null. */
export async function lockCustomerTx(tx: Tx, ownerId: string, customerId: string): Promise<LockedCustomer | null> {
  const rows = await tx.$queryRaw<{ id: string; name: string; phone: string | null; debtBalance: Prisma.Decimal }[]>`
    SELECT "id", "name", "phone", "debtBalance" FROM "customers"
    WHERE "id" = ${customerId} AND "ownerId" = ${ownerId}
    FOR UPDATE`;
  const c = rows[0];
  return c ? { id: c.id, ownerId, name: c.name, phone: c.phone, balance: Number(c.debtBalance) } : null;
}

interface EntryMeta {
  note: string | null;
  occurredAt: Date;
  clientRef: string | null;
  actorId: string;
  actorName: string | null;
  saleOrderId?: string | null;
}

type EntryRow = Prisma.CustomerDebtEntryGetPayload<Record<string, never>>;

async function saveBalanceTx(tx: Tx, customer: LockedCustomer, balance: number, at: Date): Promise<void> {
  await tx.customer.update({ where: { id: customer.id }, data: { debtBalance: balance, lastActivityAt: at } });
  customer.balance = balance;
}

/** Chứng từ TĂNG nợ: sinh ra với "còn nợ" = cả số tiền. `amount` > 0. */
export async function addDebtDocTx(
  tx: Tx,
  customer: LockedCustomer,
  kind: typeof DEBT_KIND.SALE | typeof DEBT_KIND.OPENING | typeof DEBT_KIND.ADJUST,
  amount: number,
  meta: EntryMeta
): Promise<EntryRow> {
  const balance = customer.balance + amount;
  if (balance > DEBT_MAX_AMOUNT) {
    throw new DebtError(400, "BALANCE_TOO_LARGE", "Nợ của khách này vượt mức sổ ghi được.");
  }
  const entry = await tx.customerDebtEntry.create({
    data: {
      ownerId: customer.ownerId,
      customerId: customer.id,
      kind,
      amount,
      remaining: amount,
      balanceAfter: balance,
      saleOrderId: meta.saleOrderId ?? null,
      note: meta.note,
      occurredAt: meta.occurredAt,
      clientRef: meta.clientRef,
      createdById: meta.actorId,
      createdByName: meta.actorName,
    },
  });
  await saveBalanceTx(tx, customer, balance, entry.createdAt);
  return entry;
}

/** Mỗi lượt đọc chừng này chứng từ còn nợ để trừ — khách nợ hàng nghìn hóa đơn vẫn chạy theo lô, không kéo hết về. */
const ALLOCATE_BATCH = 200;

/**
 * GIẢM nợ `amount` (> 0, không quá số dư): trừ vào chứng từ còn nợ, CŨ TRƯỚC (theo ngày chứng từ), ghi bảng
 * phân bổ. Thu nhiều hơn nợ → từ chối kèm số tối đa (lát 2 chưa nhận tiền trả trước).
 */
export async function applyDebtCreditTx(
  tx: Tx,
  customer: LockedCustomer,
  kind: typeof DEBT_KIND.PAYMENT | typeof DEBT_KIND.ADJUST,
  amount: number,
  meta: EntryMeta & { method?: DebtMethod | null }
): Promise<EntryRow> {
  if (amount > customer.balance) {
    throw new DebtError(
      409,
      "OVER_BALANCE",
      customer.balance > 0
        ? `Khách chỉ còn nợ ${customer.balance.toLocaleString("vi-VN")} đ — không ghi giảm nhiều hơn số đó.`
        : "Khách này không còn nợ.",
      { maxAmount: customer.balance }
    );
  }
  const balance = customer.balance - amount;
  const entry = await tx.customerDebtEntry.create({
    data: {
      ownerId: customer.ownerId,
      customerId: customer.id,
      kind,
      amount: -amount,
      remaining: 0,
      balanceAfter: balance,
      method: meta.method ?? null,
      note: meta.note,
      occurredAt: meta.occurredAt,
      clientRef: meta.clientRef,
      createdById: meta.actorId,
      createdByName: meta.actorName,
    },
  });

  let left = amount;
  while (left > 0) {
    const docs = await tx.customerDebtEntry.findMany({
      where: { ownerId: customer.ownerId, customerId: customer.id, remaining: { gt: 0 } },
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: ALLOCATE_BATCH,
      select: { id: true, remaining: true },
    });
    // Không còn chứng từ nào mà vẫn dư tiền = số dư và sổ đã lệch nhau: dừng, lùi cả giao dịch, không ghi bừa.
    if (docs.length === 0) throw new Error(`customer-debt: số dư lệch sổ nợ (khách ${customer.id}, còn ${left} chưa phân bổ)`);
    for (const doc of docs) {
      if (left <= 0) break;
      const take = Math.min(left, Number(doc.remaining));
      await tx.customerDebtEntry.update({ where: { id: doc.id }, data: { remaining: { decrement: take } } });
      await tx.customerDebtAllocation.create({
        data: { ownerId: customer.ownerId, customerId: customer.id, creditEntryId: entry.id, docEntryId: doc.id, amount: take },
      });
      left -= take;
    }
  }
  await saveBalanceTx(tx, customer, balance, entry.createdAt);
  return entry;
}

/**
 * HỦY HÓA ĐƠN CÒN DÍNH NỢ (gọi từ cancelPosSale, trong giao dịch hủy): xóa phần còn nợ của hóa đơn và trả về
 * số tiền ĐÃ THU NỢ cho chính hóa đơn này theo từng phương thức — nơi gọi ghi dòng hoàn tiền. Hóa đơn không
 * bán nợ → null.
 */
export async function cancelSaleDebtTx(
  tx: Tx,
  ownerId: string,
  saleOrderId: string,
  meta: { saleCode: string; actorId: string; actorName: string | null; at: Date }
): Promise<{ customerId: string; cleared: number; refunds: { method: string; amount: number; debtEntryId: string }[] } | null> {
  const found = await tx.customerDebtEntry.findFirst({
    where: { ownerId, saleOrderId, kind: DEBT_KIND.SALE },
    select: { id: true, customerId: true },
  });
  if (!found) return null;
  const customer = await lockCustomerTx(tx, ownerId, found.customerId);
  if (!customer) return null;
  // Đọc lại dưới khóa: một lượt thu nợ vừa chen vào có thể đã đổi "còn nợ".
  const doc = await tx.customerDebtEntry.findUniqueOrThrow({ where: { id: found.id }, select: { id: true, remaining: true } });
  const remaining = Number(doc.remaining);

  const allocations = await tx.customerDebtAllocation.findMany({
    where: { docEntryId: doc.id, reversedAt: null },
    select: { id: true, creditEntryId: true, amount: true },
  });
  const credits = allocations.length
    ? await tx.customerDebtEntry.findMany({
        where: { id: { in: [...new Set(allocations.map((a) => a.creditEntryId))] } },
        select: { id: true, kind: true, method: true },
      })
    : [];
  const creditById = new Map(credits.map((c) => [c.id, c]));
  // Chỉ phần THU NỢ (có tiền thật) mới hoàn; điều chỉnh giảm không có tiền để trả.
  const refunds = allocations
    .filter((a) => creditById.get(a.creditEntryId)?.kind === DEBT_KIND.PAYMENT)
    .map((a) => ({ method: creditById.get(a.creditEntryId)!.method ?? "CASH", amount: Number(a.amount), debtEntryId: a.creditEntryId }));
  if (allocations.length > 0) {
    await tx.customerDebtAllocation.updateMany({ where: { id: { in: allocations.map((a) => a.id) } }, data: { reversedAt: meta.at } });
  }

  const refunded = refunds.reduce((s, r) => s + r.amount, 0);
  const balance = customer.balance - remaining;
  const entry = await tx.customerDebtEntry.create({
    data: {
      ownerId,
      customerId: customer.id,
      kind: DEBT_KIND.SALE_CANCEL,
      amount: -remaining,
      remaining: 0,
      balanceAfter: balance,
      saleOrderId,
      note:
        refunded > 0
          ? `Hủy hóa đơn ${meta.saleCode} — trả lại khách ${refunded.toLocaleString("vi-VN")} đ đã thu nợ`
          : `Hủy hóa đơn ${meta.saleCode}`,
      occurredAt: meta.at,
      createdById: meta.actorId,
      createdByName: meta.actorName,
    },
  });
  if (remaining > 0) await tx.customerDebtEntry.update({ where: { id: doc.id }, data: { remaining: 0 } });
  await saveBalanceTx(tx, customer, balance, entry.createdAt);
  return { customerId: customer.id, cleared: remaining, refunds };
}

/**
 * KHÁCH TRẢ HÀNG CỦA MỘT HÓA ĐƠN (gọi từ services/pos-return.ts, trong giao dịch trả hàng): giá trị hàng trả trừ
 * vào phần CÒN NỢ của CHÍNH hóa đơn đó trước (docs mục 15) — không đụng nợ của hóa đơn khác, không đụng các lần
 * thu nợ đã ghi. Trả về số nợ đã giảm (≤ goodsValue); phần dư là tiền nơi gọi trả lại khách.
 * Hóa đơn không bán nợ / đã hết nợ → reduced 0, không ghi dòng sổ nào.
 */
export async function returnSaleDebtTx(
  tx: Tx,
  ownerId: string,
  saleOrderId: string,
  goodsValue: number,
  meta: { saleCode: string; returnCode: string; actorId: string; actorName: string | null; at: Date }
): Promise<{ customerId: string | null; reduced: number; remainingAfter: number; collected: number }> {
  const found = await tx.customerDebtEntry.findFirst({
    where: { ownerId, saleOrderId, kind: DEBT_KIND.SALE },
    select: { id: true, customerId: true },
  });
  if (!found) return { customerId: null, reduced: 0, remainingAfter: 0, collected: 0 };
  const customer = await lockCustomerTx(tx, ownerId, found.customerId);
  if (!customer) return { customerId: null, reduced: 0, remainingAfter: 0, collected: 0 };
  // Đọc lại dưới khóa: một lượt thu nợ vừa chen vào có thể đã đổi "còn nợ".
  const doc = await tx.customerDebtEntry.findUniqueOrThrow({ where: { id: found.id }, select: { id: true, remaining: true } });
  const remaining = Number(doc.remaining);
  // Tiền THU NỢ thật đã trừ vào hóa đơn này (không tính điều chỉnh giảm) — nơi gọi dùng để không trả lại quá số đã thu.
  const collectedRows = await tx.$queryRaw<{ total: number | null }[]>`
    SELECT COALESCE(SUM(a."amount"), 0)::float8 AS total
    FROM "customer_debt_allocations" a
    JOIN "customer_debt_entries" c ON c."id" = a."creditEntryId"
    WHERE a."docEntryId" = ${doc.id} AND a."reversedAt" IS NULL AND c."kind" = ${DEBT_KIND.PAYMENT}`;
  const collected = Math.round(Number(collectedRows[0]?.total ?? 0));
  const reduced = Math.min(Math.max(0, Math.round(goodsValue)), Math.max(0, remaining));
  if (reduced <= 0) return { customerId: customer.id, reduced: 0, remainingAfter: remaining, collected };

  const balance = customer.balance - reduced;
  const entry = await tx.customerDebtEntry.create({
    data: {
      ownerId,
      customerId: customer.id,
      kind: DEBT_KIND.SALE_RETURN,
      amount: -reduced,
      remaining: 0,
      balanceAfter: balance,
      saleOrderId,
      note: `Trả hàng ${meta.returnCode} — hóa đơn ${meta.saleCode}`,
      occurredAt: meta.at,
      createdById: meta.actorId,
      createdByName: meta.actorName,
    },
  });
  await tx.customerDebtEntry.update({ where: { id: doc.id }, data: { remaining: { decrement: reduced } } });
  await saveBalanceTx(tx, customer, balance, entry.createdAt);
  return { customerId: customer.id, reduced, remainingAfter: remaining - reduced, collected };
}

// ------------------------------------------------------------
// VIỆC NGƯỜI DÙNG BẤM
// ------------------------------------------------------------

export interface DebtEntryView {
  id: string;
  kind: DebtKind;
  /** Có dấu: dương = tăng nợ. */
  amount: number;
  /** Còn nợ của chứng từ dương; loại khác = 0. */
  remaining: number;
  balanceAfter: number;
  saleOrderId: string | null;
  saleCode: string | null;
  /** Hóa đơn của dòng này đã bị hủy (phần còn nợ về 0 do xóa nợ, không phải khách trả). Chỉ điền ở đường đọc sổ. */
  saleCancelled: boolean;
  method: string | null;
  note: string | null;
  occurredAt: Date;
  createdAt: Date;
  createdById: string | null;
  createdByName: string | null;
  voidedAt: Date | null;
}

function entryView(e: EntryRow, saleCode: string | null = null, saleCancelled = false): DebtEntryView {
  return {
    id: e.id,
    kind: e.kind as DebtKind,
    amount: Number(e.amount),
    remaining: Number(e.remaining),
    balanceAfter: Number(e.balanceAfter),
    saleOrderId: e.saleOrderId,
    saleCode,
    saleCancelled,
    method: e.method,
    note: e.note,
    occurredAt: e.occurredAt,
    createdAt: e.createdAt,
    createdById: e.createdById,
    createdByName: e.createdByName,
    voidedAt: e.voidedAt,
  };
}

async function actorName(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
  return u?.fullName ?? null;
}

/** Bấm đúp / gửi lại: dòng sổ mang cùng khóa đã có → trả lại đúng dòng đó. */
async function replayByClientRef(ownerId: string, clientRef: string | null): Promise<EntryRow | null> {
  if (!clientRef) return null;
  return prisma.customerDebtEntry.findUnique({ where: { ownerId_clientRef: { ownerId, clientRef } } });
}

export interface DebtWriteResult {
  entry: DebtEntryView;
  customer: CustomerView;
  replayed: boolean;
}

async function writeResult(ownerId: string, entry: EntryRow, replayed: boolean): Promise<DebtWriteResult> {
  const customer = await getCustomer(ownerId, entry.customerId);
  if (!customer) throw new DebtError(404, "NOT_FOUND", "Không tìm thấy khách hàng.");
  return { entry: entryView(entry), customer, replayed };
}

/** Khung chung của một lần ghi sổ: chống bấm đúp theo clientRef + chạy lại khi database báo khóa chéo. */
async function writeEntry(
  ownerId: string,
  customerId: string,
  clientRef: string | null,
  write: (tx: Tx, customer: LockedCustomer) => Promise<EntryRow>
): Promise<DebtWriteResult> {
  const already = await replayByClientRef(ownerId, clientRef);
  if (already) return writeResult(ownerId, already, true);
  try {
    const done = await retryTxConflict(() =>
      prisma.$transaction(async (tx) => {
        const customer = await lockCustomerTx(tx, ownerId, customerId);
        if (!customer) throw new DebtError(404, "NOT_FOUND", "Không tìm thấy khách hàng.");
        return write(tx, customer);
      }, TX_OPTIONS)
    );
    if (!done) throw BUSY();
    return writeResult(ownerId, done.value, false);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await replayByClientRef(ownerId, clientRef);
    if (raced) return writeResult(ownerId, raced, true);
    throw err;
  }
}

/**
 * THU NỢ — đường DUY NHẤT (R17). Ghi sổ nợ + dòng tiền (pos_payments COLLECT) trong một giao dịch.
 * Tiền thu nợ không phải doanh thu: Lãi/Lỗ không đổi, chỉ Báo cáo dòng tiền đọc.
 */
export async function collectDebt(actor: DebtActor, customerId: string, input: CollectInput): Promise<DebtWriteResult> {
  const [name, channel] = await Promise.all([actorName(actor.userId), findPosChannel(actor.ownerId)]);
  return writeEntry(actor.ownerId, customerId, input.clientRef, async (tx, customer) => {
    const now = new Date();
    const entry = await applyDebtCreditTx(tx, customer, DEBT_KIND.PAYMENT, input.amount, {
      method: input.method,
      note: input.note,
      occurredAt: now,
      clientRef: input.clientRef,
      actorId: actor.userId,
      actorName: name,
    });
    await tx.posPayment.create({
      data: {
        ownerId: actor.ownerId,
        // Shop ghi nợ đầu kỳ rồi thu mà chưa từng bán tại quầy thì chưa có gian "Cửa hàng": để trống, không tự tạo gian.
        channelId: channel?.id ?? "",
        customerId: customer.id,
        debtEntryId: entry.id,
        kind: MONEY_KIND.COLLECT,
        method: input.method,
        amount: input.amount,
        receivedAt: now,
        note: input.note,
        createdById: actor.userId,
      },
    });
    return entry;
  });
}

/** NỢ ĐẦU KỲ / ĐIỀU CHỈNH — là chứng từ trong sổ (có người + lý do), không phải sửa thẳng số dư. */
export async function recordDebtDoc(actor: DebtActor, customerId: string, input: DebtDocInput): Promise<DebtWriteResult> {
  const name = await actorName(actor.userId);
  const meta = { note: input.note, occurredAt: input.occurredAt, clientRef: input.clientRef, actorId: actor.userId, actorName: name };
  return writeEntry(actor.ownerId, customerId, input.clientRef, (tx, customer) =>
    input.amount > 0
      ? addDebtDocTx(tx, customer, input.kind, input.amount, meta)
      : applyDebtCreditTx(tx, customer, DEBT_KIND.ADJUST, -input.amount, meta)
  );
}

/**
 * Ai được hủy một lần thu nợ — cùng luật hủy hóa đơn (anh Trung chốt 03/12): chủ shop bất kỳ lúc nào; người ghi
 * chỉ hủy lần thu CỦA MÌNH trong đúng ngày thu (giờ Việt Nam). Trả câu từ chối, hoặc null khi được phép.
 */
export function voidDeniedReason(actor: DebtActor, entry: { createdById: string | null; createdAt: Date }, now: Date = new Date()): string | null {
  if (actor.isOwner) return null;
  if (entry.createdById !== actor.userId) return "Chỉ người ghi lần thu này hoặc chủ shop mới hủy được.";
  if (toBusinessDateKey(entry.createdAt) !== toBusinessDateKey(now)) return "Lần thu của ngày trước chỉ chủ shop hủy được.";
  return null;
}

/**
 * HỦY MỘT LẦN THU NHẦM: trả "còn nợ" về các chứng từ đã bị trừ, ghi dòng đảo PAYMENT_VOID + dòng tiền âm.
 * Phần đã được hoàn khi hủy hóa đơn gốc thì bỏ qua (tiền đó đã trả khách rồi).
 */
export async function voidDebtPayment(actor: DebtActor, entryId: string, reason: string): Promise<DebtWriteResult> {
  const found = await prisma.customerDebtEntry.findFirst({ where: { id: entryId, ownerId: actor.ownerId, kind: DEBT_KIND.PAYMENT } });
  if (!found) throw new DebtError(404, "NOT_FOUND", "Không tìm thấy lần thu nợ này.");
  const denied = voidDeniedReason(actor, found);
  if (denied) throw new DebtError(403, "VOID_FORBIDDEN", denied);
  if (found.voidedAt) return writeResult(actor.ownerId, found, true);
  const [name, channel] = await Promise.all([actorName(actor.userId), findPosChannel(actor.ownerId)]);

  const done = await retryTxConflict(() =>
    prisma.$transaction(async (tx) => {
      const customer = await lockCustomerTx(tx, actor.ownerId, found.customerId);
      if (!customer) throw new DebtError(404, "NOT_FOUND", "Không tìm thấy khách hàng.");
      const fresh = await tx.customerDebtEntry.findUniqueOrThrow({ where: { id: entryId } });
      if (fresh.voidedAt) return { entry: fresh, replayed: true };

      const allocations = await tx.customerDebtAllocation.findMany({
        where: { creditEntryId: entryId, reversedAt: null },
        select: { id: true, docEntryId: true, amount: true },
      });
      const restored = allocations.reduce((s, a) => s + Number(a.amount), 0);
      if (restored <= 0) {
        throw new DebtError(409, "NOTHING_TO_VOID", "Số tiền của lần thu này đã được trả lại khách khi hủy hóa đơn — không còn gì để hủy.");
      }
      const now = new Date();
      for (const a of allocations) {
        await tx.customerDebtEntry.update({ where: { id: a.docEntryId }, data: { remaining: { increment: a.amount } } });
      }
      await tx.customerDebtAllocation.updateMany({ where: { id: { in: allocations.map((a) => a.id) } }, data: { reversedAt: now } });

      const balance = customer.balance + restored;
      const entry = await tx.customerDebtEntry.create({
        data: {
          ownerId: actor.ownerId,
          customerId: customer.id,
          kind: DEBT_KIND.PAYMENT_VOID,
          amount: restored,
          remaining: 0,
          balanceAfter: balance,
          method: fresh.method,
          note: `Hủy lần thu ${Math.abs(Number(fresh.amount)).toLocaleString("vi-VN")} đ — ${reason}`,
          occurredAt: now,
          createdById: actor.userId,
          createdByName: name,
        },
      });
      await tx.customerDebtEntry.update({ where: { id: entryId }, data: { voidedAt: now, voidedById: actor.userId } });
      await saveBalanceTx(tx, customer, balance, entry.createdAt);
      await tx.posPayment.create({
        data: {
          ownerId: actor.ownerId,
          channelId: channel?.id ?? "",
          customerId: customer.id,
          debtEntryId: entry.id,
          kind: MONEY_KIND.REFUND,
          method: fresh.method ?? "CASH",
          amount: -restored,
          receivedAt: now,
          note: `Hủy lần thu nợ — ${reason}`,
          createdById: actor.userId,
        },
      });
      return { entry, replayed: false };
    }, TX_OPTIONS)
  );
  if (!done) throw BUSY();
  return writeResult(actor.ownerId, done.value.entry, done.value.replayed);
}

// ------------------------------------------------------------
// ĐỌC SỔ
// ------------------------------------------------------------

/**
 * Sổ nợ của một khách, mới nhất trước, phân trang 20 / 50 / 100 dòng (chỉ mục ownerId + customerId + createdAt).
 * Mỗi dòng gắn với hóa đơn mang theo mã hóa đơn và cờ "hóa đơn đã hủy" — màn không phải dò dòng hủy ở trang khác.
 */
export async function listDebtEntries(
  ownerId: string,
  customerId: string,
  paging: DebtPaging = FIRST_PAGE
): Promise<{ entries: DebtEntryView[] } & DebtPageInfo> {
  const where: Prisma.CustomerDebtEntryWhereInput = { ownerId, customerId };
  const counted = await prisma.customerDebtEntry.count({ where, take: DEBT_LIST_MAX_ROWS + 1 });
  const w = debtPageWindow(counted, paging);
  const rows = await prisma.customerDebtEntry.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: w.skip,
    take: w.pageSize,
  });
  const saleIds = [...new Set(rows.map((e) => e.saleOrderId).filter((v): v is string => v !== null))];
  const sales = saleIds.length
    ? await prisma.posSale.findMany({ where: { ownerId, orderId: { in: saleIds } }, select: { orderId: true, code: true, cancelledAt: true } })
    : [];
  const saleOf = new Map(sales.map((s) => [s.orderId, s]));
  return {
    entries: rows.map((e) => {
      const sale = e.saleOrderId ? saleOf.get(e.saleOrderId) : undefined;
      return entryView(e, sale?.code ?? null, Boolean(sale?.cancelledAt));
    }),
    ...pageInfo(w),
  };
}

/**
 * Soát luật bất biến của MỘT khách (dùng cho test và khi cần tra): số dư = Σ dòng sổ = Σ còn nợ.
 * Không gọi ở đường nóng.
 */
export async function auditCustomerDebt(ownerId: string, customerId: string): Promise<{ balance: number; sumEntries: number; sumRemaining: number; ok: boolean }> {
  const [c, sums] = await Promise.all([
    prisma.customer.findFirst({ where: { id: customerId, ownerId }, select: { debtBalance: true } }),
    prisma.customerDebtEntry.aggregate({ where: { ownerId, customerId }, _sum: { amount: true, remaining: true } }),
  ]);
  const balance = Number(c?.debtBalance ?? 0);
  const sumEntries = Number(sums._sum.amount ?? 0);
  const sumRemaining = Number(sums._sum.remaining ?? 0);
  return { balance, sumEntries, sumRemaining, ok: balance === sumEntries && balance === sumRemaining };
}
