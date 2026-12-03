import { api } from "./client";
import type { PosContext, PosDaySummary, PosSaleDetail, PosSalesPage } from "../types/pos";

// ───────── Bán tại quầy trên app — lát A: chỉ ĐỌC (03/12/2026) ─────────
// Cửa quyền máy chủ: lá "warehouse.pos". Người bán chỉ nhận hóa đơn + tổng kết CỦA MÌNH, chủ shop nhận cả
// quầy — máy chủ quyết (services/pos-sale.ts → cashierScope), app không lọc lại. Luật hiển thị: lib/pos-sales.ts.

/** Gian quầy, tên người bán, việc người này được làm (`can`), đầu phiếu thanh toán. */
export function fetchPosContext() {
  return api<PosContext>("/api/pos/context");
}

/** Tổng kết HÔM NAY (ngày theo giờ Việt Nam, máy chủ cắt). */
export function fetchPosSummary() {
  return api<PosDaySummary>("/api/pos/sales/summary");
}

/**
 * Lịch sử hóa đơn, mới nhất trước, 30 dòng mỗi lượt, tải tiếp bằng con trỏ `nextCursor` (không đếm tổng).
 * `code` = tìm theo mã hóa đơn; đang tìm thì người gọi bỏ `today` để tìm trên mọi ngày.
 */
export function fetchPosSales(params: { cursor?: string | null; code?: string; today?: boolean } = {}) {
  const q = new URLSearchParams();
  if (params.cursor) q.set("cursor", params.cursor);
  if (params.code) q.set("code", params.code);
  if (params.today) q.set("day", "today");
  const qs = q.toString();
  return api<PosSalesPage>(`/api/pos/sales${qs ? `?${qs}` : ""}`);
}

/** Một hóa đơn kèm dòng hàng + các phiếu trả hàng của nó. */
export function fetchPosSale(orderId: string) {
  return api<PosSaleDetail>(`/api/pos/sales/${encodeURIComponent(orderId)}`);
}
