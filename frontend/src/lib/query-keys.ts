/**
 * QUERY KEY TẬP TRUNG — nguồn chân lý duy nhất cho tên cache React Query.
 *
 * Vì sao phải tập trung: prefetch khi hover sidebar (lib/prefetch.ts) và trang
 * đích PHẢI sinh ra key giống hệt nhau thì cache mới trúng; mỗi nơi tự bịa key
 * là prefetch thành công mà trang vẫn tải lại từ đầu. Mọi tham số Date/object
 * đều được ép về chuỗi/plain object ổn định trước khi vào key.
 */

import {
  channelFilterToQuery,
  type ChannelFilterQuery,
} from "./api";
import { rangeToQuery, type DateRange } from "./date-range";

export const qk = {
  // ----- Dùng chung -----
  channels: () => ["channels"] as const,
  /** Mẫu chú thích trên vận đơn (trang /orders/print-template + dòng lối vào ở hộp In). */
  printTemplate: () => ["print-template"] as const,
  mySubscription: () => ["my-subscription"] as const,
  /** Chấm đỏ "trả lời mới" của Yêu cầu hỗ trợ (menu avatar). */
  supportUnread: () => ["support-unread"] as const,

  // ----- Sao chép sản phẩm (docs/SAO-CHEP-SAN-PHAM.md) -----
  copyListingChannels: () => ["copy-listing-channels"] as const,
  copyListingSources: (params: Record<string, unknown>) => ["copy-listing-sources", params] as const,
  /** Tiền tố để làm tươi MỌI trang / bộ lọc nguồn sau khi kéo sản phẩm mới từ sàn. */
  copyListingSourcesAll: () => ["copy-listing-sources"] as const,
  copyListingBatches: (page: number) => ["copy-listing-batches", page] as const,
  copyListingBatchesAll: () => ["copy-listing-batches"] as const,
  copyListingBatch: (id: string) => ["copy-listing-batch", id] as const,
  copyListingManualLimits: () => ["copy-listing-manual-limits"] as const,
  copyListingSourceDraft: (channelId: string, key: string) => ["copy-listing-source-draft", channelId, key] as const,

  // ----- Tổng quan -----
  dashboardSummary: () => ["dashboard-summary"] as const,
  analytics: (range?: DateRange, channel?: ChannelFilterQuery) =>
    ["analytics", rangeToQuery(range), channelFilterToQuery(channel)] as const,

  // ----- Đơn hàng -----
  orders: (params: Record<string, unknown>) => ["orders", params] as const,
  /** Cùng tiền tố "orders" để thao tác ghi trên trang đơn làm tươi luôn popup bốc hàng. */
  ordersPickSummary: (params: Record<string, unknown>) => ["orders", "pick-summary", params] as const,

  // ----- Quảng cáo TikTok (GMV Max) -----
  tiktokAds: (params: Record<string, unknown>) => ["tiktok-ads", params] as const,
  tiktokAdsVideos: (campaignRowId: string, from: string, to: string) =>
    ["tiktok-ads-videos", campaignRowId, from, to] as const,
  tiktokAdsOutsideVideos: (campaignRowId: string, from: string, to: string) =>
    ["tiktok-ads-videos-outside", campaignRowId, from, to] as const,
  tiktokAdsVideoHistory: (campaignRowId: string) => ["tiktok-ads-video-history", campaignRowId] as const,
  tiktokVideoMeta: (ids: string[]) => ["tiktok-video-meta", ids.join(",")] as const,
  tiktokAdsAutoRule: (campaignRowId: string) => ["tiktok-ads-auto-rule", campaignRowId] as const,
  tiktokAdsBacktest: (campaignRowId: string) => ["tiktok-ads-backtest", campaignRowId] as const,
  tiktokProductBreakeven: (channelId: string) => ["tiktok-product-breakeven", channelId] as const,
  tiktokProductAds: (channelId: string) => ["tiktok-product-ads", channelId] as const,

  // ----- Tài chính -----
  financeAnalytics: (range?: DateRange, channel?: ChannelFilterQuery) =>
    [
      "finance-analytics",
      rangeToQuery(range),
      channelFilterToQuery(channel),
    ] as const,
  realizedPnl: (params: Record<string, unknown>) =>
    ["realized-pnl", params] as const,
  /** Tab Tổng quan Lợi nhuận — cùng bộ lọc với bảng, không phụ thuộc trang. */
  realizedPnlInsights: (params: Record<string, unknown>) =>
    ["realized-pnl-insights", params] as const,
  feeAudit: (params: Record<string, unknown>) => ["fee-audit", params] as const,
  /** Rổ #1 Kiểm toán phí sàn + trang Đối soát phí ship của kho dùng chung. */
  shippingDiscrepancies: (params: Record<string, unknown>) =>
    ["shipping-discrepancies", params] as const,
  /** Lệch ship gom theo sản phẩm — chung tiền tố để "Làm mới" của trang xóa cả hai. */
  shipDiffByProduct: (params: Record<string, unknown>) =>
    ["shipping-discrepancies", "by-product", params] as const,
  cashFlow: () => ["cash-flow"] as const,
  expenses: (range?: DateRange) => ["expenses", rangeToQuery(range)] as const,
  // Cùng tiền tố "expenses" → invalidate(["expenses"]) làm mới cả bảng thu chi lẫn luật định kỳ.
  recurringExpenses: () => ["expenses", "recurring"] as const,

  // ----- Sổ KOC -----
  kocSummary: (params: Record<string, unknown>) => ["koc-summary", params] as const,
  kocOrders: (params: Record<string, unknown>) => ["koc-orders", params] as const,
  kocPartners: (params: Record<string, unknown>) => ["koc-partners", params] as const,
  kocTopProducts: (params: Record<string, unknown>) =>
    ["koc-top-products", params] as const,
  kocSamples: (params: Record<string, unknown>) => ["koc-samples", params] as const,
  kocExpenses: () => ["koc-expenses"] as const,

  // ----- Kho -----
  products: (params: Record<string, unknown>) => ["products", params] as const,
  /** Dưới tiền tố "products" để mọi thao tác ghi ở Tổng kho làm tươi luôn hộp Thống kê. */
  inventoryStats: () => ["products", "stats"] as const,
  // Kiểm kê theo phiên (kho chuẩn quốc tế lát 5).
  stocktakeSessions: () => ["stocktake-sessions"] as const,
  stocktakeSession: (id: string) => ["stocktake-sessions", id] as const,
  // Báo cáo hàng hỏng / mất / chênh kiểm kê — nằm dưới "inventory-logs" để mọi thao tác ghi kho làm tươi.
  lossReport: (days: number, to: string) => ["inventory-logs", "loss-report", days, to] as const,
  inventoryLogs: (params: Record<string, unknown>) => ["inventory-logs", params] as const,
  stockVouchers: (params: Record<string, unknown>) => ["stock-vouchers", params] as const,
  channelProducts: (params: Record<string, unknown>) => ["channel-products", params] as const,
  channelProductsAll: () => ["channel-products"] as const,
  mappingLogs: (params: Record<string, unknown>) => ["mapping-logs", params] as const,
  autoMatchPreview: (channelId: string) => ["auto-match-preview", channelId] as const,
  stockVoucher: (id: string) => ["stock-voucher", id] as const,
  stockVouchersAll: () => ["stock-vouchers"] as const,
  supplierOptions: () => ["suppliers", "options"] as const,
  suppliers: (params: Record<string, unknown>) => ["suppliers", "list", params] as const,
  suppliersAll: () => ["suppliers"] as const,
  purchaseStats: (params: Record<string, unknown>) => ["purchase-stats", params] as const,
  purchaseStatsAll: () => ["purchase-stats"] as const,
  stockLocations: () => ["stock-locations"] as const,
  productStockLevels: (productId: string) => ["product-stock-levels", productId] as const,
  warehouseReturns: (params: Record<string, unknown>) =>
    ["warehouse-returns", params] as const,

  // ----- Video đóng hàng (docs/VIDEO-DONG-HANG-THIET-KE.md) -----
  packVideos: (params: Record<string, unknown>) => ["pack-videos", "list", params] as const,
  packVideoSummary: (params: Record<string, unknown>) => ["pack-videos", "summary", params] as const,
  packVideoReturns: (params: Record<string, unknown>) => ["pack-videos", "returns", params] as const,
  packVideoStats: (params: Record<string, unknown>) => ["pack-videos", "stats", params] as const,
  packVideoDeleted: (params: Record<string, unknown>) => ["pack-videos", "deleted", params] as const,
  packVideoHours: () => ["pack-videos", "hours"] as const,
  packVideosByOrder: (orderId: string) => ["pack-videos", "by-order", orderId] as const,
  /** Khóa theo đúng danh sách id của một trang đơn — id không đổi thì không gọi lại. */
  packVideoOrderFlags: (orderIds: string[]) => ["pack-videos", "order-flags", orderIds] as const,

  // ----- Bán tại quầy (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md) -----
  posContext: () => ["pos", "context"] as const,
  posGroups: (q: string) => ["pos", "groups", q] as const,
  /** Tiền tố: làm tươi lưới mọi ô tìm sau khi bán (số "còn" đổi). */
  posGroupsAll: () => ["pos", "groups"] as const,
  posVariants: (key: string) => ["pos", "variants", key] as const,
  posVariantsAll: () => ["pos", "variants"] as const,
  posSales: (today: boolean, code: string) => ["pos", "sales", today ? "today" : "all", code] as const,
  /** Tiền tố: làm tươi lịch sử + tổng kết sau khi bán / hủy. */
  posSalesAll: () => ["pos", "sales"] as const,
  posSummary: () => ["pos", "summary"] as const,
  posSale: (orderId: string) => ["pos", "sale", orderId] as const,
  // ----- Ca bán hàng (lát 3) -----
  posShiftCurrent: () => ["pos", "shifts", "current"] as const,
  posShifts: (page: number, pageSize: number) => ["pos", "shifts", "list", page, pageSize] as const,
  /** Tiền tố: hóa đơn / hủy / trả hàng / thu nợ đều đổi số của ca. */
  posShiftsAll: () => ["pos", "shifts"] as const,
  posCustomers: (q: string) => ["pos", "customers", q] as const,
  posCustomersAll: () => ["pos", "customers"] as const,
  /** Một khách (số nợ mới nhất cho dòng khách của hóa đơn). */
  posCustomer: (id: string) => ["pos", "customer", id] as const,
  // ----- Công nợ (lát 2) -----
  debtCustomers: (filter: string, q: string, page: number, pageSize: number) => ["debts", "customers", filter, q, page, pageSize] as const,
  debtCustomersAll: () => ["debts", "customers"] as const,
  debtEntries: (customerId: string) => ["debts", "entries", customerId] as const,
  debtEntriesPage: (customerId: string, page: number, pageSize: number) => ["debts", "entries", customerId, page, pageSize] as const,
  // Tab Nhà cung cấp của màn Công nợ dùng lại khóa của Tổng kho (suppliers / stockVouchers) để hộp trả tiền làm tươi cả hai nơi.
};
