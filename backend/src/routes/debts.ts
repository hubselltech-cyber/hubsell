// ============================================================
// CÔNG NỢ KHÁCH HÀNG — /api/debts (03/12/2026, lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 19 + 24)
//
//   GET   /customers                 ?q=&filter=owing|all&page=&pageSize=20|50|100   danh sách có phân trang + hai số đầu màn
//   POST  /customers                 { name, phone?, note? }        trùng số điện thoại → 409 PHONE_EXISTS kèm khách cũ
//   GET   /customers/:id             một khách
//   PATCH /customers/:id             sửa tên / số điện thoại / ghi chú
//   GET   /customers/:id/entries     ?page=&pageSize=20|50|100   sổ nợ của khách, mới nhất trước
//   POST  /customers/:id/entries     { kind: OPENING|ADJUST, amount, direction?: UP|DOWN, date?, note?, clientRef? }
//   POST  /customers/:id/collect     { amount, method: CASH|TRANSFER, note?, clientRef? }   — đường thu nợ DUY NHẤT
//   POST  /entries/:id/void          { reason }   hủy một lần thu nhầm (chủ shop; người ghi: trong ngày)
//
// Mount: requireAuth + requirePermission("finance.debts"). Không requireChannel (shop chỉ bán tại quầy vẫn dùng).
// Phần NHÀ CUNG CẤP của màn Công nợ gọi lại /api/inventory/suppliers + /api/inventory/vouchers sẵn có — không chép.
// Thu nợ ngay tại quầy đi đường /api/pos/customers/:id/collect (lá warehouse.pos), cùng service.
// Route chỉ đọc đầu vào rồi gọi services/customer-debt.ts.
// ============================================================

import { Router, type NextFunction, type Response } from "express";
import { Role } from "@prisma/client";
import type { AuthRequest } from "../middleware/auth";
import { parseCollectInput, parseCustomerInput, parseDebtDocInput, parseDebtPaging, parseVoidReason } from "../lib/customer-debt-input";
import {
  DebtError,
  collectDebt,
  createCustomer,
  customerDebtTotals,
  getCustomer,
  listCustomers,
  listDebtEntries,
  recordDebtDoc,
  updateCustomer,
  voidDebtPayment,
  type DebtActor,
} from "../services/customer-debt";

const router = Router();

export function debtActorOf(req: AuthRequest): DebtActor {
  return { userId: req.userId!, ownerId: req.ownerId!, isOwner: req.userRole === Role.ADMIN };
}

export function failDebt(res: Response, next: NextFunction, err: unknown): void {
  if (err instanceof DebtError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, ...err.payload });
    return;
  }
  next(err);
}

const invalid = (res: Response, error: string) => res.status(400).json({ error, code: "INVALID_INPUT" });
const notFound = (res: Response) => res.status(404).json({ error: "Không tìm thấy khách hàng.", code: "NOT_FOUND" });

router.get("/customers", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const [list, totals] = await Promise.all([
      listCustomers(ownerId, { q: req.query.q, owingOnly: req.query.filter !== "all", paging: parseDebtPaging(req.query) }),
      // Hai số đầu màn đi kèm mọi trang (hai câu gộp theo ownerId, có chỉ mục) — lật trang không phải nhớ số cũ.
      customerDebtTotals(ownerId),
    ]);
    res.json({ ...list, totals });
  } catch (err) {
    next(err);
  }
});

router.post("/customers", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseCustomerInput(req.body);
    if (!parsed.ok) return void invalid(res, parsed.error);
    res.status(201).json({ customer: await createCustomer(debtActorOf(req), parsed.value) });
  } catch (err) {
    failDebt(res, next, err);
  }
});

router.get("/customers/:id", async (req: AuthRequest, res, next) => {
  try {
    const customer = await getCustomer(req.ownerId!, String(req.params.id));
    if (!customer) return void notFound(res);
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

router.patch("/customers/:id", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseCustomerInput(req.body);
    if (!parsed.ok) return void invalid(res, parsed.error);
    res.json({ customer: await updateCustomer(debtActorOf(req), String(req.params.id), parsed.value) });
  } catch (err) {
    failDebt(res, next, err);
  }
});

router.get("/customers/:id/entries", async (req: AuthRequest, res, next) => {
  try {
    const customer = await getCustomer(req.ownerId!, String(req.params.id));
    if (!customer) return void notFound(res);
    const page = await listDebtEntries(req.ownerId!, customer.id, parseDebtPaging(req.query));
    res.json({ customer, ...page });
  } catch (err) {
    next(err);
  }
});

router.post("/customers/:id/entries", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseDebtDocInput(req.body);
    if (!parsed.ok) return void invalid(res, parsed.error);
    res.status(201).json(await recordDebtDoc(debtActorOf(req), String(req.params.id), parsed.value));
  } catch (err) {
    failDebt(res, next, err);
  }
});

router.post("/customers/:id/collect", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseCollectInput(req.body);
    if (!parsed.ok) return void invalid(res, parsed.error);
    res.status(201).json(await collectDebt(debtActorOf(req), String(req.params.id), parsed.value));
  } catch (err) {
    failDebt(res, next, err);
  }
});

router.post("/entries/:id/void", async (req: AuthRequest, res, next) => {
  try {
    const reason = parseVoidReason((req.body ?? {}).reason);
    if (!reason.ok) return void invalid(res, reason.error);
    res.json(await voidDebtPayment(debtActorOf(req), String(req.params.id), reason.value));
  } catch (err) {
    failDebt(res, next, err);
  }
});

export default router;
