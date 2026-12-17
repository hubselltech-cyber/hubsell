import { api, apiShared } from "./client";
import type {
  AnalyticsResponse,
  CashFlowResponse,
  OrderPnlDto,
  OverviewAnalytics,
} from "../types/api";

/**
 * Phạm vi gian hàng của mọi API báo cáo (backend lib/channel-filter.ts):
 *   không có gì → mọi gian · channelName → cả sàn · channelId → đúng MỘT gian
 * (channelId thắng channelName khi có cả hai).
 */
export interface ReportScope {
  channelName?: string;
  channelId?: string;
}

/**
 * Mọi API báo cáo backend nhận cùng bộ lọc: ?from&to (yyyy-mm-dd, giờ VN)
 * + ?channelName=SHOPEE|LAZADA|TIKTOK + ?channelId=<gian>. Vẫn nhận chuỗi
 * sàn trần cho chỗ gọi cũ.
 */
function reportQuery(from: string, to: string, scope?: string | ReportScope): string {
  const q = new URLSearchParams({ from, to });
  const s: ReportScope = typeof scope === "string" ? { channelName: scope } : (scope ?? {});
  if (s.channelName) q.set("channelName", s.channelName);
  if (s.channelId) q.set("channelId", s.channelId);
  return q.toString();
}

/**
 * TỔNG QUAN — đúng endpoint của Tổng quan web (frontend fetchAnalytics →
 * /api/analytics): doanh thu, số đơn phát sinh, lợi nhuận dự kiến, kỳ trước,
 * trend 14 ngày, đơn theo gian. Backend đòi shop đã có gian hàng (409 nếu chưa).
 */
export function fetchOverview(from: string, to: string, scope?: string | ReportScope) {
  return apiShared<OverviewAnalytics>(`/api/analytics?${reportQuery(from, to, scope)}`);
}

/** Thác nước 4 cột: Giá trị SP → Khấu trừ sàn → Doanh thu → Chi phí → LN. */
export function fetchAnalytics(from: string, to: string, scope?: string | ReportScope) {
  return apiShared<AnalyticsResponse>(
    `/api/finance/analytics?${reportQuery(from, to, scope)}`
  );
}

/**
 * Bảng lãi / lỗ của MỘT đơn — tab "Lãi lỗ đơn hàng" trong hộp chi tiết đơn. Cùng cửa quyền với trang
 * Lãi/Lỗ thực hiện ("finance.realized-pnl"); chỉ đọc database, không hỏi sàn.
 */
export function fetchOrderPnl(orderId: string) {
  return api<OrderPnlDto>(`/api/finance/realized-pnl/order/${encodeURIComponent(orderId)}`);
}

/** Vị trí thực của dòng tiền theo gian hàng (lũy kế, không lọc ngày). */
export function fetchCashFlow() {
  return api<CashFlowResponse>("/api/finance/cash-flow");
}

/**
 * Kéo số dư ví / tiền đang giao MỚI NHẤT từ sàn rồi đọc lại bảng — web mở
 * bảng Tiền theo gian hàng là gọi bước này (cash-flow-table refreshCashFlow);
 * app trước 26/10/2026 chỉ đọc số cron gần nhất nên hai bên lệch thật khi so
 * cùng lúc. Lỗi từng gian backend gom lại, không ném — nơi gọi vẫn catch cho chắc.
 *
 * ⚠️ CHẬM: backend lặp TUẦN TỰ từng gian ACTIVE, mỗi gian 5–7 call sàn (Shopee
 * 30 ngày ví = 5 cửa sổ 7 ngày + Chưa thanh toán) → 2–3 gian là 15–20 giây.
 * Chỉ gọi NGẦM sau khi màn đã hiện số DB (FinancePage.pullWalletInBackground),
 * KHÔNG đặt vào Promise.all chặn màn, KHÔNG gọi theo nhịp tự làm mới 60 giây.
 *
 * `auto: true` (04/12/2026) = lượt tự động khi mở màn / đổi kỳ / đổi gian: backend bỏ
 * qua gian vừa đồng bộ trong 10 phút. Không truyền = người dùng KÉO XUỐNG: kéo đủ mọi gian.
 */
export function refreshCashFlow(opts: { auto?: boolean } = {}) {
  return api<unknown>(`/api/finance/cash-flow/refresh${opts.auto ? "?auto=1" : ""}`, { method: "POST" });
}
