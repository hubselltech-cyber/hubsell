import { api } from "./client";
import type {
  ReturnCarrierStatus,
  ReturnShippingFilter,
  ReturnsSummaryResponse,
} from "../types/api";

/**
 * Đối soát đơn hoàn — summary (đếm theo trạng thái + quá hạn) kèm danh sách
 * phân trang. Backend sắp xếp đơn CHỜ LÂU NHẤT lên đầu (thứ cần đi đòi trước).
 * search khớp mã đơn / mã vận đơn / tên khách.
 */
export function fetchReturns(params: {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  /** Lọc theo Trạng thái vận chuyển chiều hoàn (sheet Bộ lọc, tab Chờ nhận hoàn). */
  ship?: ReturnShippingFilter;
  /** Lọc theo sàn — channelScope backend tự đọc, thẻ đếm cũng lọc theo. */
  channelName?: string;
} = {}) {
  const q = new URLSearchParams();
  q.set("page", String(params.page ?? 1));
  q.set("pageSize", String(params.pageSize ?? 20));
  if (params.search) q.set("search", params.search);
  if (params.status) q.set("status", params.status);
  if (params.ship) q.set("ship", params.ship);
  if (params.channelName) q.set("channelName", params.channelName);
  return api<ReturnsSummaryResponse>(`/api/warehouse/returns?${q.toString()}`);
}

/** Chỉ cần summary (trang Tổng quan) — lấy 1 dòng cho nhẹ. */
export function fetchReturnsSummary() {
  return fetchReturns({ page: 1, pageSize: 1 });
}

/** Số đơn tối đa mỗi lần hỏi hãng — khớp RETURN_LEG_BATCH_MAX ở backend. */
export const RETURN_CARRIER_BATCH = 10;

/**
 * Hỏi hãng đã trả kiện chưa cho các kiện GIAO THẤT BẠI quay đầu đang chờ về (tối đa
 * RETURN_CARRIER_BATCH đơn / lần, mỗi đơn 1 lệnh gọi sàn, backend đệm 10 phút). Đơn
 * khách trả hàng không cần hỏi — `returnShipping` trong danh sách đã đủ.
 */
export function fetchReturnCarrierStatus(ids: string[]) {
  return api<{ items: Record<string, ReturnCarrierStatus> }>(
    "/api/warehouse/returns/carrier-status",
    { method: "POST", body: { ids } }
  );
}

// ───────── Xử lý đơn hoàn hàng loạt trên app (03/12/2026) — luật + chữ ở lib/return-bulk.ts ─────────
// Hai đường cộng tồn / báo hỏng nằm dưới /api/orders (nơi duy nhất được cộng kho ở máy chủ, cửa quyền
// "Đơn hàng"); đường chốt hỏng / mất nằm dưới /api/warehouse (cửa quyền "Đối soát đơn hoàn").

/** Kết quả một lượt nhập kho: đơn lỗi riêng lẻ nằm ở `failed`, các đơn khác vẫn xong. */
export interface BulkInboundResult {
  processed: number;
  /** Số sản phẩm THỰC cộng vào tồn (0 khi đơn đã được cộng từ lúc hủy). */
  restockedUnits: number;
  failed: { orderCode: string; error: string }[];
  /** Đơn được tích nhưng không còn ở trạng thái nhập kho được. */
  skipped: number;
}

/**
 * NHẬP KHO các đơn đang tích (tối đa RETURN_BULK_MAX): cộng lại tồn kho → Đã nhập kho.
 * `fromDamaged` = nhập kho LẠI đơn đang "Hàng hỏng · chờ khiếu nại" (hàng hóa ra dùng được) — phải nói rõ,
 * lượt thường máy chủ không bao giờ đụng đơn đã báo hỏng.
 */
export function bulkInboundReturns(ids: string[], opts: { fromDamaged?: boolean } = {}) {
  return api<BulkInboundResult>("/api/orders/returns/bulk-inbound", {
    method: "POST",
    body: { ids, ...(opts.fromDamaged ? { from: "DAMAGED" } : {}) },
  });
}

/** BÁO HỎNG / MẤT các đơn đang tích — không cộng tồn, giá vốn thành Thất thu hàng mất/hỏng. */
export function bulkDamagedReturns(ids: string[], reason?: string) {
  return api<{ processed: number; skipped: number }>("/api/orders/returns/bulk-damaged", {
    method: "POST",
    body: { ids, ...(reason ? { reason } : {}) },
  });
}

/** CHỐT HỎNG / MẤT các đơn đang chờ khiếu nại (không được đền) — không đụng tồn kho. */
export function bulkWriteOffReturns(ids: string[]) {
  return api<{ processed: number; skipped: number }>("/api/warehouse/returns/bulk-write-off", {
    method: "POST",
    body: { ids },
  });
}
