// ============================================================
// BÁN TẠI QUẦY — CA BÁN HÀNG: /api/pos/shifts (lát 3, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27)
//
//   GET  /current     ca đang mở của người đang đăng nhập (kèm số sống) — null khi chưa mở ca
//   POST /open        { openingCash? }  bắt đầu ca cho chính mình; đang có ca mở thì trả ca đó
//   POST /:id/close   { countedCash, cashOut?, note?, expectedCash }  kết ca + đếm két
//   GET  /            ?page=&pageSize=  các ca, mới nhất trước — người bán chỉ thấy ca của mình
//
// Gắn dưới routes/pos.ts nên đã qua requireAuth + requirePermission("warehouse.pos"). Route chỉ đọc đầu vào rồi
// gọi services/pos-shift.ts.
// ============================================================

import { Router } from "express";
import type { AuthRequest } from "../middleware/auth";
import { parseDebtPaging } from "../lib/customer-debt-input";
import { parseShiftClose, parseShiftOpen } from "../lib/pos-shift";
import { closeShift, getCurrentShift, listShifts, openShift } from "../services/pos-shift";
import { posActorOf, posFail } from "./pos-helpers";

const router = Router();

router.get("/current", async (req: AuthRequest, res, next) => {
  try {
    res.json({ shift: await getCurrentShift(posActorOf(req)) });
  } catch (err) {
    next(err);
  }
});

router.post("/open", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseShiftOpen(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    const result = await openShift(posActorOf(req), parsed.value);
    res.status(result.alreadyOpen ? 200 : 201).json(result);
  } catch (err) {
    posFail(res, next, err);
  }
});

router.post("/:id/close", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseShiftClose(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    res.json(await closeShift(posActorOf(req), String(req.params.id), parsed.value));
  } catch (err) {
    posFail(res, next, err);
  }
});

router.get("/", async (req: AuthRequest, res, next) => {
  try {
    res.json(await listShifts(posActorOf(req), parseDebtPaging(req.query)));
  } catch (err) {
    next(err);
  }
});

export default router;
