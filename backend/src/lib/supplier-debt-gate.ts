// ============================================================
// CỔNG "CÔNG NỢ NHÀ CUNG CẤP" trên /api/inventory (03/12/2026, lát 2,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24).
//
// Màn Công nợ (lá finance.debts) có tab Nhà cung cấp. Số liệu và việc trả nợ NCC đã có sẵn trong các đường
// của kho — không chép sang /api/debts. Nhưng /api/inventory gác bằng lá kho, nên kế toán chỉ có lá tài chính
// sẽ bị 403. Cổng này mở THÊM đúng danh sách đường dưới đây cho người có lá finance.debts; mọi đường kho khác
// (nhập / xuất / kiểm kê…) vẫn chỉ nhận lá kho như cũ. Trong từng đường, canSeeFinancials vẫn là chốt thứ hai.
// ============================================================

import type { NextFunction, Request, RequestHandler, Response } from "express";

const SUPPLIER_DEBT_ROUTES: { method: string; path: RegExp }[] = [
  { method: "GET", path: /^\/suppliers\/?$/ }, // danh sách NCC + còn nợ
  { method: "GET", path: /^\/vouchers\/?$/ }, // phiếu nhập (lọc theo NCC, còn nợ)
  { method: "GET", path: /^\/vouchers\/[^/]+\/?$/ }, // một phiếu + lịch sử trả
  { method: "POST", path: /^\/vouchers\/[^/]+\/payments\/?$/ }, // ghi một lần trả NCC
  { method: "DELETE", path: /^\/vouchers\/[^/]+\/payments\/[^/]+\/?$/ }, // xóa lần trả ghi nhầm
  { method: "POST", path: /^\/vouchers\/[^/]+\/payable\/?$/ }, // ghi nợ toàn bộ phiếu
  { method: "POST", path: /^\/suppliers\/opening-debt\/?$/ }, // ghi nợ đầu kỳ (06/12/2026, mục 43)
  { method: "DELETE", path: /^\/vouchers\/[^/]+\/opening-debt\/?$/ }, // xóa khoản nợ đầu kỳ ghi nhầm
];

/** `path` là đường SAU tiền tố /api/inventory (req.path trong router đã mount). */
export function isSupplierDebtRequest(method: string, path: string): boolean {
  const m = method.toUpperCase();
  return SUPPLIER_DEBT_ROUTES.some((r) => r.method === m && r.path.test(path));
}

/** Đường thuộc danh sách → dùng cổng `wide` (thêm lá finance.debts); còn lại → cổng `base` như cũ. */
export function supplierDebtGate(base: RequestHandler, wide: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) =>
    (isSupplierDebtRequest(req.method, req.path) ? wide : base)(req, res, next);
}
