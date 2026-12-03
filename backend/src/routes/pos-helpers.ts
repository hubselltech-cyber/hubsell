// Dùng chung cho các tệp route của /api/pos (routes/pos.ts, routes/pos-shifts.ts): đọc người đang đăng nhập và
// đổi lỗi nghiệp vụ thành câu trả lời HTTP — một hình dạng lỗi cho cả quầy: { error, code, ...payload }.

import type { NextFunction, Response } from "express";
import { Role } from "@prisma/client";
import type { AuthRequest } from "../middleware/auth";
import { DebtError } from "../services/customer-debt";
import { PosError, type PosActor } from "../services/pos-sale";

export function posActorOf(req: AuthRequest): PosActor {
  return { userId: req.userId!, ownerId: req.ownerId!, isOwner: req.userRole === Role.ADMIN };
}

export function posFail(res: Response, next: NextFunction, err: unknown): void {
  // DebtError: bán nợ / thu nợ tại quầy đi qua sổ nợ (services/customer-debt.ts) — cùng hình dạng lỗi.
  if (err instanceof PosError || err instanceof DebtError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, ...err.payload });
    return;
  }
  next(err);
}
