import { Router, type RequestHandler, type Response as ExpressResponse } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import {
  ChannelName,
  ChannelProductStatus,
  ExpenseType,
  FeeAuditStatus,
  Prisma,
  ReturnStatus,
  ShippingDisputeStatus,
  ShippingStatus,
  TransactionDirection,
  WithdrawalSource,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requirePermission, type AuthRequest } from "../middleware/auth";
import {
  findChannelsPendingCatalog,
  listCatalogSyncState,
  requestProductSyncNow,
} from "../workers/product-catalog-sync";
import { admitHeavyRequest, heavyRouteGuard } from "../lib/request-ledger";
import { countSkuSearchEverywhere, loadSkuCatalogPage } from "../lib/sku-catalog-page";
import {
  applyChannelCostPrice,
  applyChannelCostPriceIn,
  checkGiftCost,
  applyCostPrice,
  applyCostPriceIn,
  backfillOwnerCostPrices,
  effectiveSkuCost,
  invalidateOwnerCostCaches,
} from "../lib/cost-price";
import { catalogRowLimit, findCostSiblings } from "../lib/cost-mapping";
import { loadCostImportData } from "../lib/cost-import-load";
import { saveCostPlan } from "../lib/cost-import-apply";
import {
  applyCostFromWarehouse,
  FROM_WAREHOUSE_ROW_LIMIT,
  previewCostFromWarehouse,
  type WarehouseCostScope,
} from "../lib/cost-from-warehouse";
import {
  SearchApplyChangedError,
  SearchApplyInputError,
  applySearchCost,
  previewSearchApply,
  readSearchApplyFilters,
  summarizeSearchApply,
} from "../lib/cost-search-apply";
import { loadVariantNames, type OrderLineRef } from "../lib/order-line-names";
import {
  isClaimableReason,
  shippingDiffReasonMatcher,
  type ShippingDiffReason,
} from "../lib/shipping-diff-reason";
import {
  loadShipDiffByProduct,
  SHIP_REASON_SELECT,
  shipGuaranteeGapOf,
  shipGuaranteeGapWhere,
  shipOutboundOf,
  shipPartsOf,
  shipSurchargeViewOf,
  shipDiffWhere,
  shipReasonOf,
} from "../services/shipping-diff";
import type { ShipDiffProductSort } from "../lib/shipping-diff-products";
import { planCostImport, type CostImportRow } from "../lib/cost-import";
import costMappingRouter from "./cost-mapping";
import {
  businessDayStart,
  dateKeyLabel,
  parseDateRange,
  toBusinessDateKey,
  type DateRangeFilter,
} from "../lib/date-range";
import { countsAsRevenue, missingCostApiSummary } from "../lib/finance-definitions";
import {
  computePnlRow,
  computeReturnLoss,
  PNL_INCLUDE,
  returnGoodsRecovered,
  type PnlOrder,
  type PnlRow,
} from "../lib/pnl-formula";
import {
  channelScope,
  manualTxnScope as manualTxnScopeOf,
  type ChannelScope,
} from "../lib/channel-filter";
import { loadPosCashflow, splitSettledRevenue } from "../services/pos-cashflow";
import {
  additionalTaxOn,
  getShopTaxConfig,
  type ShopTaxConfig,
  PLATFORM_TAX_RATE,
} from "../config/tax-config";
import { syncShopeePendingIncome, syncShopeeWithdrawals } from "../integrations/shopee/wallet";
import { syncLazadaPayouts } from "../integrations/lazada/payouts";
import { reconcileTiktokWallet, syncTiktokPendingIncome, syncTiktokWallet } from "../integrations/tiktok/wallet";
import { loadOffOrderCostInputs } from "../services/off-order-costs";
import { fillMissingSkuImages } from "../lib/sku-images";
import { cashFlowNetProfit } from "../lib/net-profit";
import { cashFlowFreshMs, parseAutoFlag, splitByFreshness } from "../lib/cash-flow-freshness";
import { codInTransitMode, pendingWithCod } from "../lib/cod-payment";
import { DAMAGED_LOSS_HINT, DAMAGED_LOSS_LABEL } from "../lib/damaged-loss";
import {
  alignDaily,
  MARGIN_BUCKETS,
  previousRangeOf,
  rangeDays,
} from "../lib/realized-pnl-insights";
import {
  cashFlowTotalsFromLedger,
  computeGrossDeductions,
  computeGrossDeductionsFromTotals,
  type CashFlowTotals,
} from "../lib/cash-flow-totals";
import {
  encodePnlCursor,
  parsePnlCursor,
  type LedgerPnlFilter,
  type PnlListCursor,
  type PnlSummaryTotals,
} from "../lib/realized-pnl-totals";
import {
  LOSS_ORDER_LIST_LIMIT,
  LOSS_ORDERS_PAGE_FEATURE,
  toLossOrderItem,
  type LossOrderBasis,
  type LossOrdersData,
  type OpenCashByChannel,
  type OpenCashTotals,
  type SkuAgg,
} from "../lib/finance-views";
import {
  ensureLedgerFresh,
  ledgerCashFlowBreakdown,
  ledgerDamagedLoss,
  ledgerLossOrders,
  ledgerOpenCashByChannel,
  ledgerOpenCashTotals,
  ledgerPnlByPlatform,
  ledgerPnlDaily,
  ledgerPnlHeatmap,
  ledgerPnlList,
  ledgerPnlMarginBuckets,
  ledgerPnlPeriodTotals,
  ledgerPnlSummary,
  ledgerPnlTopProducts,
  ledgerScopeSql,
  ledgerSkuAgg,
  ledgerSummary,
} from "../services/order-ledger";
import { LEDGER_FORMULA_VERSION } from "../lib/order-ledger";
import { buildOrderPnlStatement } from "../lib/order-pnl-statement";

const router = Router();

// Công thức Lãi/Lỗ đã dời sang lib/pnl-formula.ts (30/09/2026) — re-export để
// các nơi import cũ (Tổng quan, Trợ lý, KOC, thuế, quảng cáo, test) không đổi.
export { computePnlRow, computeReturnLoss, returnGoodsRecovered };
export type { PnlOrder, PnlRow };

// ============================================================
// SIẾT QUYỀN THEO LÁ (mount app.ts chỉ mở CỬA cho ai có một trong ba nhóm
// finance / warehouse.shipping-alerts / operations.loss-orders — tại đây mỗi
// nhánh route bó về đúng LÁ của trang dùng nó, người "bẻ khóa URL" gọi chéo
// sang nhánh khác bị 403 dù đã qua được cửa mount). ADMIN luôn qua.
// ============================================================
// Báo cáo dòng tiền (trang /finance/analytics)
router.use("/cash-flow", requirePermission("finance.analytics"));
router.use("/withdrawals", requirePermission("finance.analytics"));
router.use("/expenses", requirePermission("finance.analytics"));
router.use("/analytics", requirePermission("finance.analytics"));
// Lãi/Lỗ Thực Hiện (trang /finance/realized-pnl)
router.use("/realized-pnl", requirePermission("finance.realized-pnl"));
router.use("/sku-pnl", requirePermission("finance.realized-pnl"));
// Cấu hình Giá vốn (trang /finance/cost-prices). Riêng update-cost mở thêm cho
// realized-pnl vì bảng SKU P&L cho sửa giá vốn ngay tại dòng.
router.use("/sku-products", requirePermission("finance.cost-prices"));
router.use("/sync-products", requirePermission("finance.cost-prices"));
router.use("/cost-prices", requirePermission("finance.cost-prices"));
// Tab "Mapping giá vốn": bảng giá tự nhập + xem trước/áp dụng (routes/cost-mapping.ts).
router.use("/cost-prices", costMappingRouter);
router.use("/update-cost", requirePermission("finance.cost-prices", "finance.realized-pnl"));
router.use("/update-cost-bulk", requirePermission("finance.cost-prices", "finance.realized-pnl"));
// Đối soát phí ship (trang /warehouse/shipping-alerts — nghiệp vụ kho vận).
// Mở thêm cho finance.fee-audit: rổ #1 trang Kiểm toán phí sàn tái dùng đúng
// cặp endpoint này (một nguồn số, hai góc nhìn kho/tài chính — không nhân bản).
router.use("/shipping-discrepancies", requirePermission("warehouse.shipping-alerts", "finance.fee-audit"));
// Kiểm toán phí sàn (trang /finance/fee-audit)
router.use("/fee-audit", requirePermission("finance.fee-audit"));
// Cảnh báo & P&L Sản phẩm (trang /operations-assistant/loss-orders) — cũng là
// dữ liệu lãi/lỗ nên mở cho cả người có quyền Lãi/Lỗ Thực Hiện.
router.use("/orders-analysis", requirePermission("operations.loss-orders", "finance.realized-pnl"));
// ĐÓNG BĂNG 27/11/2026 (cờ LOSS_ORDERS_PAGE_FEATURE, lib/finance-views.ts): hai đường
// chỉ trang Cảnh báo & P&L Sản phẩm gọi → trả 410 ngay, không chạm sổ cái. Chặn ở đây
// để cả tab trình duyệt còn mở bản web cũ cũng thôi gọi được.
const lossOrdersPageFrozen: RequestHandler = (_req, res, next) => {
  if (LOSS_ORDERS_PAGE_FEATURE) return next();
  res.status(410).json({ error: "Trang Cảnh báo & P&L Sản phẩm đã ngừng. Anh/chị xem ở Lãi/Lỗ Thực Hiện." });
};
router.use("/orders-analysis", lossOrdersPageFrozen);
router.use("/sku-pnl", lossOrdersPageFrozen);

// Nhận file Excel vào bộ nhớ (không lưu ra đĩa), giới hạn 5MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(xlsx|xls)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error("Chỉ chấp nhận file Excel (.xlsx hoặc .xls)"));
    }
  },
});

// ============================================================
// MODULE TÀI CHÍNH CHUYÊN SÂU (Hubsell Finance)
// - GET  /orders-analysis : quét đơn Đã giao, tìm ĐƠN HÀNG LỖ
// - GET  /analytics       : doanh thu / lãi gộp / lãi thuần + chuỗi ngày
// (Thu/chi vận hành CRUD nằm ở routes/expenses.ts.)
// Giá vốn của đơn ưu tiên lấy từ OrderItem.costPriceAtSale (snapshot lúc bán);
// đơn cũ chưa có OrderItem thì fallback qua InventoryLog × giá vốn hiện tại.
// ============================================================


// Tỷ lệ % của một khoản so với tổng (làm tròn 2 chữ số, tránh chia cho 0)
function pct(amount: number, total: number): number {
  if (!total) return 0;
  return Math.round((amount / total) * 10000) / 100;
}

// Bucket theo NGÀY GIỜ VN — toBusinessDateKey/businessDayStart/dateKeyLabel
// import từ date-range.ts (ghim UTC+7, không lệ thuộc giờ máy chủ Render=UTC).

/**
 * ĐƠN LỖ của kỳ từ sổ cái đơn (lib/finance-views.ts, docs/SO-CAI-DON.md mục 9.5):
 * số đếm cả kỳ + danh sách lỗ nặng nhất lấy bằng SQL. `truncated` luôn false —
 * giữ trường để giao diện không đổi (đường cũ kéo đơn có phanh 20.000 đã gỡ 14/10/2026).
 */
export async function loadLossOrders(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  limit: number = LOSS_ORDER_LIST_LIMIT,
  basis: LossOrderBasis = "delivered"
): Promise<LossOrdersData & { truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
  return {
    ...(await ledgerLossOrders(scope, range, limit, basis)),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

/** Tiền đơn chưa quyết toán theo gian (bảng Phân bổ dòng tiền) từ sổ cái — không lọc kỳ. */
export async function loadOpenCash(
  scope: ChannelScope
): Promise<OpenCashByChannel & { truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, undefined, { maxInline: 500 });
  return {
    ...(await ledgerOpenCashByChannel(scope)),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

/** Tổng + số đơn chưa quyết toán của đơn tính doanh thu (Trợ lý hỏi đáp: "tiền đang ở đâu") từ sổ cái. */
export async function loadOpenCashTotals(
  scope: ChannelScope
): Promise<OpenCashTotals & { truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, undefined, { maxInline: 500 });
  return {
    ...(await ledgerOpenCashTotals(scope)),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

/**
 * Phần gom TỪ ĐƠN của Lãi/Lỗ theo SKU (đơn Đã giao có dòng hàng): GROUP BY trên
 * sổ DÒNG HÀNG trong database (luật phân bổ phí cũ ghi ở lib/finance-views.ts).
 */
export async function loadSkuAgg(
  scope: ChannelScope,
  range: DateRangeFilter | undefined
): Promise<{ bySku: Map<string, SkuAgg>; truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
  return {
    bySku: await ledgerSkuAgg(scope, range),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

// GET /api/finance/orders-analysis — quét đơn Đã giao tìm ĐƠN LỖ.
// NGUỒN SỐ: computePnlRow (SSOT) — Lợi nhuận đơn = Doanh thu thực tế
// (platformRevenue, "Tổng tiền" sàn báo) − Giá vốn; Sàn khấu trừ = Giá trị
// đơn − Doanh thu thực tế. < 0 ⇒ ĐƠN LỖ (lib/finance-definitions.ts).
// Đơn chứa SKU chưa cấu hình giá vốn ⇒ kèm warning để chủ shop đi nhập giá vốn.
router.get("/orders-analysis", async (req: AuthRequest, res, next) => {
  try {
    // Số đếm là của CẢ KỲ; danh sách trả tối đa LOSS_ORDER_LIST_LIMIT dòng lỗ
    // nặng nhất, kèm listTotal để giao diện nói rõ.
    const data = await loadLossOrders(channelScope(req), parseDateRange(req.query));

    // Đơn LỖ và cả đơn THIẾU GIÁ VỐN (số liệu chưa đáng tin, cần đối soát) — lỗ
    // nặng nhất lên đầu.
    const orders = data.items.map(toLossOrderItem);

    res.json({
      analyzedCount: data.analyzedCount,
      lossCount: data.lossCount,
      warningCount: data.warningCount,
      listTotal: data.listTotal,
      listLimit: LOSS_ORDER_LIST_LIMIT,
      truncated: data.truncated,
      ledgerPending: data.ledgerPending,
      orders,
      // Giữ tên cũ để tương thích ngược
      lossOrders: orders.filter((o) => o.isLoss),
    });
  } catch (err) {
    next(err);
  }
});

/** Nhãn trạng thái đơn ở bộ lọc → giá trị shippingStatus. Thiếu = "tất cả". */
const RECON_STATUS: Record<string, ShippingStatus> = {
  delivered: ShippingStatus.DELIVERED,
  shipping: ShippingStatus.SHIPPING,
  cancelled: ShippingStatus.CANCELLED,
};

// ============================================================
// NGUỒN SỐ GỐC DUY NHẤT (SINGLE SOURCE OF TRUTH) CỦA MODULE TÀI CHÍNH
//
// Mọi con số tài chính của MỘT đơn (doanh thu gốc, từng bucket phí, giá vốn,
// thuế, lợi nhuận) sinh ra từ đúng MỘT hàm computePnlRow() (lib/pnl-formula.ts).
// Từ 30/09/2026 kết quả đó được GHI XUỐNG SỔ CÁI ĐƠN (services/order-ledger.ts,
// docs/SO-CAI-DON.md) và mọi báo cáo đọc sổ bằng SUM / GROUP BY trong database:
//   - /realized-pnl : lọc + cắt trang trên sổ, dòng chi tiết dựng lại bằng
//     computePnlRow cho đúng các đơn của trang;
//   - /analytics, Tổng quan, Thuế, Đơn lỗ, SKU, Trợ lý: CHỈ cộng cột của sổ,
//     TUYỆT ĐỐI không tự query/tính lại theo công thức riêng.
// Muốn đổi công thức phí/thuế/lãi: sửa MỘT chỗ ở computePnlRow, tăng
// LEDGER_FORMULA_VERSION để worker tính lại sổ, mọi trang tự khớp nhau.
//
// Đường cũ "kéo đơn lên RAM rồi cộng bằng JS" (fetchPnlRows / forEachPnlOrderPage,
// phanh 20.000 đơn — gốc sự cố 29/09/2026) đã GỠ 14/10/2026; bản đối soát chỉ
// còn ở integrations/__tests__/pnl-rows-oracle.ts cho test DB dev.
//
// Quy ước: các trường phí bóc riêng để hai bảng tự chọn cột. Đơn ĐÃ QUYẾT TOÁN
// dùng phí thực tế (chính xác); CHƯA quyết toán mọi bucket phí/thuế = 0 ("chờ
// đối soát" — quyết định chủ shop 30/07: sổ đối soát không bịa phí % kênh).
// netRevenue = doanh thu sau khi trừ toàn bộ phí sàn; profit = netRevenue − giá vốn.
// ============================================================

// ============================================================
// LÃI/LỖ THỰC HIỆN — CHI TIẾT TỪNG ĐƠN THEO SÀN (Shopee / TikTok / Lazada)
// Trả về "detail row" GIÀU trường (superset) kèm dòng sản phẩm; frontend tách
// theo từng sàn để render đúng cột đặc thù. Có phân trang + tóm tắt theo sàn.
// ============================================================

const PNL_PAGE_SIZES = [20, 50, 100];

/**
 * Dữ liệu của bảng Lãi/Lỗ từ sổ cái (docs/SO-CAI-DON.md mục 9.3): lọc + sắp xếp
 * + cắt trang TRÊN SỔ, chỉ lấy mã của ≤ 100 đơn của trang, rồi đọc đúng các đơn
 * đó và dựng dòng chi tiết bằng computePnlRow (dòng hàng, bản kê Lazada/TikTok
 * như cũ). Tổng kết = ba câu cộng trong database với cùng điều kiện lọc.
 * `cursor` = đọc tiếp sau dòng đó (xuất Excel); `rowsOnly` = bỏ tổng kết.
 */
export async function loadRealizedPnl(
  scope: ChannelScope,
  range: DateRangeFilter | undefined,
  filter: LedgerPnlFilter,
  opts: {
    page: number;
    pageSize: number;
    cursor?: PnlListCursor | null;
    rowsOnly?: boolean;
    byDaySince?: string;
  }
): Promise<{
  rows: PnlRow[];
  nextCursor: string | null;
  totals: PnlSummaryTotals | null;
  truncated: boolean;
  ledgerPending: number;
}> {
  const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
  const [ids, totals] = await Promise.all([
    // Xin dư một dòng để biết còn trang sau hay không (con trỏ của xuất Excel).
    ledgerPnlList(scope, range, filter, {
      limit: opts.pageSize + 1,
      offset: (opts.page - 1) * opts.pageSize,
      cursor: opts.cursor,
    }),
    opts.rowsOnly
      ? Promise.resolve(null)
      : ledgerPnlSummary(scope, range, filter, { byDaySince: opts.byDaySince }),
  ]);
  const pageIds = ids.slice(0, opts.pageSize);
  const orders = pageIds.length
    ? await prisma.order.findMany({
        // Kèm phạm vi gian lần nữa: mã lấy từ sổ đã đúng chủ, đây là chốt chặn thứ hai.
        where: { id: { in: pageIds.map((i) => i.orderId) }, channel: scope },
        include: PNL_INCLUDE,
      })
    : [];
  const byId = new Map(orders.map((o) => [o.id, o]));
  // Tên phân loại cho cột "Chi tiết sản phẩm" — tra một lượt cho cả trang
  // (khách vài nghìn SKU 22/10: chỉ có mã thì không biết là hàng gì).
  const variantOf = await loadVariantNames(
    orders.flatMap((o) =>
      o.items.map((it) => ({
        channelId: o.channelId,
        externalId: it.externalId,
        channelSku: it.channelSku,
        productVariantName: it.product?.variantName,
        variantName: it.variantName,
      }))
    )
  );
  const rows: PnlRow[] = [];
  for (const i of pageIds) {
    const o = byId.get(i.orderId);
    if (!o) continue;
    const row = computePnlRow(o);
    // computePnlRow giữ nguyên thứ tự o.items → ghép theo chỉ số
    row.items = row.items.map((line, idx) => {
      const it = o.items[idx];
      return it
        ? {
            ...line,
            variation: variantOf({
              channelId: o.channelId,
              externalId: it.externalId,
              channelSku: it.channelSku,
              productVariantName: it.product?.variantName,
              variantName: it.variantName,
            }),
          }
        : line;
    });
    rows.push(row);
  }
  const lastId = pageIds[pageIds.length - 1];
  return {
    rows,
    nextCursor: lastId && ids.length > opts.pageSize ? encodePnlCursor(lastId) : null,
    totals,
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

// GET /api/finance/realized-pnl — bảng lãi/lỗ thực hiện chi tiết theo sàn
router.get("/realized-pnl", async (req: AuthRequest, res, next) => {
  try {
    const statusKey =
      typeof req.query.status === "string"
        ? req.query.status.toLowerCase()
        : "";
    const shippingStatus = RECON_STATUS[statusKey]; // undefined = tất cả

    const rawSize = Number(req.query.pageSize);
    const pageSize = PNL_PAGE_SIZES.includes(rawSize) ? rawSize : 20;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);

    // Cấu hình thuế (trang "Thuế bổ sung") — tính thuế sàn từng đơn + thuế
    // bổ sung của kỳ, cùng công thức với /analytics và /api/tax/report.
    const taxCfg = await getShopTaxConfig(req.ownerId!);

    const scope = channelScope(req);
    const dateRange = parseDateRange(req.query);

    // BỘ LỌC CỦA BẢNG — áp cho cả danh sách lẫn tóm tắt để mọi con số khớp đúng
    // những gì bảng hiển thị:
    //   · tab trạng thái giao (shippingStatus); tab "Hoàn/Trả" nằm trên trục
    //     returnStatus ĐỘC LẬP với shippingStatus (đơn "vừa DELIVERED vừa đang
    //     hoàn" là chuyện thường) nên lọc theo returnType, không map RECON_STATUS;
    //   · "Lợi nhuận âm": đơn LỖ theo ĐÚNG cột lợi nhuận bảng hiển thị
    //     (profitAfterTax = tiền về ví − giá vốn);
    //   · tìm theo MÃ ĐƠN (chứa chuỗi, không phân biệt hoa thường).
    const lossOnly =
      req.query.lossOnly === "true" || req.query.lossOnly === "1";
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().toLowerCase()
        : "";
    const filter: LedgerPnlFilter = {
      ...(shippingStatus ? { shippingStatus } : {}),
      ...(statusKey === "returning" ? { returnsOnly: true } : {}),
      ...(lossOnly ? { lossOnly: true } : {}),
      ...(search ? { search } : {}),
    };

    // Xuất Excel gọi rowsOnly=1 + cursor: chỉ lấy dòng, đọc tiếp theo con trỏ,
    // không tính lại tóm tắt ở mỗi trang.
    const rowsOnly = req.query.rowsOnly === "true" || req.query.rowsOnly === "1";
    const cursor = parsePnlCursor(req.query.cursor);

    // Trục ngày liền mạch (lấp ngày trống = 0) cho biểu đồ Lãi/Lỗ & Tỷ lệ hoàn.
    // Mốc đầu/cuối là 00:00 GIỜ VN (businessDayStart); không lọc ngày → 30
    // ngày gần nhất; kỳ quá dài cắt còn PNL_MAX_POINTS điểm cuối cho nhẹ chart.
    const DAY_MS = 86_400_000;
    const PNL_MAX_POINTS = 92;
    const chartEnd = businessDayStart(dateRange ? dateRange.lte : new Date());
    let chartStart = dateRange
      ? businessDayStart(dateRange.gte)
      : new Date(chartEnd.getTime() - 29 * DAY_MS);
    const spanDays =
      Math.round((chartEnd.getTime() - chartStart.getTime()) / DAY_MS) + 1;
    if (spanDays > PNL_MAX_POINTS) {
      chartStart = new Date(chartEnd.getTime() - (PNL_MAX_POINTS - 1) * DAY_MS);
    }

    const data = await loadRealizedPnl(scope, dateRange, filter, {
      page,
      pageSize,
      cursor,
      rowsOnly,
      byDaySince: toBusinessDateKey(chartStart),
    });

    if (rowsOnly || !data.totals) {
      res.json({
        rows: data.rows,
        nextCursor: data.nextCursor,
        truncated: data.truncated,
        ledgerPending: data.ledgerPending,
      });
      return;
    }

    // ===== TÓM TẮT THEO SÀN + THẤT THU ĐƠN HOÀN + CHUỖI NGÀY + TỔNG KỲ =====
    // (trên TOÀN BỘ đơn khớp lọc, không chỉ trang hiện tại) — mọi trục cùng MỘT
    // cột lợi nhuận với bảng (profitAfterTax mọi đơn; đơn thiếu giá vốn = giá vốn 0, 04/11/2026).
    const t = data.totals;
    const totalProfit = t.profit;
    const additionalTax = additionalTaxOn(
      { grossRevenue: t.revenueGross, profit: totalProfit },
      taxCfg
    );
    const returnLoss = {
      total: t.returnLoss.costLoss + t.returnLoss.platformKept + t.returnLoss.refundLoss,
      costLoss: t.returnLoss.costLoss,
      platformKept: t.returnLoss.platformKept,
      refundLoss: t.returnLoss.refundLoss,
    };
    const daily: {
      date: string;
      label: string;
      profit: number;
      returnLoss: number;
      orderCount: number;
      returnCount: number;
      returnRatePercent: number;
    }[] = [];
    for (let ts = chartStart.getTime(); ts <= chartEnd.getTime(); ts += DAY_MS) {
      const key = toBusinessDateKey(new Date(ts));
      const d = t.byDay.get(key);
      daily.push({
        date: key,
        label: dateKeyLabel(key),
        profit: d?.profit ?? 0,
        returnLoss: d?.returnLoss ?? 0,
        orderCount: d?.orderCount ?? 0,
        returnCount: d?.returnCount ?? 0,
        returnRatePercent:
          d && d.orderCount > 0 ? (d.returnCount / d.orderCount) * 100 : 0,
      });
    }

    const total = t.count;

    res.json({
      rows: data.rows,
      page,
      pageSize,
      total,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      nextCursor: data.nextCursor,
      truncated: data.truncated, // luôn false từ 14/10/2026 — giữ trường cho giao diện
      ledgerPending: data.ledgerPending, // đơn trong kỳ còn chờ sổ cái tính lại
      summary: {
        count: total,
        settledCount: t.settledCount,
        // Doanh thu thực nhận = Σ netRevenue — ĐÃ trừ tiền hoàn trả khách
        totalNetRevenue: t.netRevenue,
        // Bức tranh hoàn/trả của kỳ: số đơn hoàn + tổng tiền đã/tạm tính hoàn
        returnCount: t.returnCount,
        totalRefunded: t.refundedAmount,
        // Thất thu do đơn hoàn (3 khoản, xem computeReturnLoss) + chuỗi ngày
        // — nuôi dashboard "Tổng quan Lợi nhuận" phía frontend.
        returnLoss,
        daily,
        // Lợi nhuận = Σ profitAfterTax (tiền về ví − giá vốn) — ĐÃ net phí &
        // thuế sàn trong payout; totalPlatformTax chỉ để hiển thị "trong đó".
        totalProfit,
        totalPlatformTax: t.platformTax,
        additionalTax,
        totalProfitAfterTax: totalProfit - additionalTax,
        // Đơn chưa có giá vốn: đang tính với giá vốn 0 — UI ghi rõ số đơn để nhắc nhập;
        // excludedProfit luôn 0 (hợp đồng mobile cũ, lib/finance-definitions.ts).
        missingCost: missingCostApiSummary(t.missingCostCount),
        taxSettings: {
          calculationBase: taxCfg.calculationBase,
          platformTaxPercent: PLATFORM_TAX_RATE * 100,
          customTaxPercent: taxCfg.customTaxRate * 100,
        },
        byPlatform: Object.fromEntries(t.byPlatform),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/realized-pnl/order/:orderId — BẢNG LÃI / LỖ CỦA MỘT ĐƠN cho tab
// "Lãi lỗ đơn hàng" trong hộp chi tiết đơn của app (10/12/2026,
// docs/MOBILE-LAI-LO-DON-HANG.md). Nằm dưới nhánh /realized-pnl nên cùng cửa quyền
// "finance.realized-pnl" với trang Lãi/Lỗ thực hiện; chỉ đọc database (1 đơn + tên
// phân loại), không hỏi sàn. Số = computePnlRow của chính đơn đó.
router.get("/realized-pnl/order/:orderId", async (req: AuthRequest, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: { id: String(req.params.orderId), channel: channelScope(req) },
      include: PNL_INCLUDE,
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    const lineRef = (it: (typeof order.items)[number]): OrderLineRef => ({
      channelId: order.channelId,
      externalId: it.externalId,
      channelSku: it.channelSku,
      productVariantName: it.product?.variantName,
      variantName: it.variantName,
    });
    const variantOf = await loadVariantNames(order.items.map(lineRef));
    res.json(buildOrderPnlStatement(order, { variationOf: (i) => variantOf(lineRef(order.items[i])) }));
  } catch (err) {
    next(err);
  }
});

// ============================================================
// TỔNG QUAN LỢI NHUẬN (tab đầu của trang Lãi/Lỗ thực hiện) — 08/11/2026,
// docs/LAI-LO-TONG-QUAN-LOI-NHUAN.md. Mọi số là SUM/GROUP BY trên sổ cái với
// ĐÚNG bộ lọc của bảng; kỳ liền trước cùng độ dài để so tăng/giảm. Khối "cầu
// nối" dựng từ cùng bộ tổng + chi phí ngoài đơn của Báo cáo dòng tiền nên
// Lợi nhuận ròng ở đây = thẻ Lợi nhuận ròng bên đó (cashFlowNetProfit).
// ============================================================

/**
 * Bộ lọc của bảng Lãi/Lỗ từ query — cùng luật với GET /realized-pnl: tab trạng
 * thái giao, "Hoàn/Trả" theo trục returnType, "Lợi nhuận âm", tìm mã đơn.
 */
function pnlFilterFromQuery(q: AuthRequest["query"]): LedgerPnlFilter {
  const statusKey = typeof q.status === "string" ? q.status.toLowerCase() : "";
  const shippingStatus = RECON_STATUS[statusKey];
  const lossOnly = q.lossOnly === "true" || q.lossOnly === "1";
  const search = typeof q.search === "string" ? q.search.trim().toLowerCase() : "";
  return {
    ...(shippingStatus ? { shippingStatus } : {}),
    ...(statusKey === "returning" ? { returnsOnly: true } : {}),
    ...(lossOnly ? { lossOnly: true } : {}),
    ...(search ? { search } : {}),
  };
}

// GET /api/finance/realized-pnl/insights — số liệu cho tab Tổng quan Lợi nhuận
router.get("/realized-pnl/insights", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const scope = channelScope(req);
    const range = parseDateRange(req.query);
    const filter = pnlFilterFromQuery(req.query);
    const prevRange = previousRangeOf(range);
    const manualTxnScope = manualTxnScopeOf(req, scope);
    // Cầu nối sang Lợi nhuận ròng chỉ có nghĩa khi xem ĐỦ đơn của kỳ (chip "Tất
    // cả", không tìm mã, không chỉ đơn lỗ) — lọc hẹp thì thẻ chỉ là một phần kỳ.
    const plainFilter =
      !filter.shippingStatus && !filter.returnsOnly && !filter.lossOnly && !filter.search;

    // Trục ngày của biểu đồ — cùng luật với GET /realized-pnl (mốc 00:00 giờ VN,
    // không lọc ngày → 30 ngày gần nhất, kỳ dài cắt còn 92 điểm cuối).
    const DAY_MS = 86_400_000;
    const PNL_MAX_POINTS = 92;
    const chartEnd = businessDayStart(range ? range.lte : new Date());
    const spanDays = range ? rangeDays(range) : 30;
    const days = Math.min(spanDays, PNL_MAX_POINTS);
    const chartStart = new Date(chartEnd.getTime() - (days - 1) * DAY_MS);
    const prevStart = prevRange ? new Date(chartStart.getTime() - spanDays * DAY_MS) : null;
    const dailyRange: DateRangeFilter = range ?? {
      gte: chartStart,
      lte: new Date(chartEnd.getTime() + DAY_MS - 1),
    };

    const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
    const [
      current,
      previous,
      dailyCur,
      dailyPrev,
      platCur,
      platPrev,
      bucketRows,
      heatmap,
      topProducts,
      cash,
      offOrder,
      taxCfg,
    ] = await Promise.all([
      ledgerPnlPeriodTotals(scope, range, filter),
      prevRange ? ledgerPnlPeriodTotals(scope, prevRange, filter) : Promise.resolve(null),
      ledgerPnlDaily(scope, dailyRange, filter),
      prevRange ? ledgerPnlDaily(scope, prevRange, filter) : Promise.resolve(new Map()),
      ledgerPnlByPlatform(scope, range, filter),
      prevRange ? ledgerPnlByPlatform(scope, prevRange, filter) : Promise.resolve([]),
      ledgerPnlMarginBuckets(scope, range, filter),
      ledgerPnlHeatmap(scope, range, filter),
      ledgerPnlTopProducts(scope, range, prevRange, filter),
      plainFilter ? loadCashFlowTotals(scope, range) : Promise.resolve(null),
      plainFilter
        ? loadOffOrderCostInputs({ ownerId, scope, manualTxnScope, range })
        : Promise.resolve(null),
      getShopTaxConfig(ownerId),
    ]);

    // Ảnh: SQL chỉ lấy được ảnh kho qua productId — dòng chưa nối kho (đa số)
    // tra ảnh sản phẩm trên sàn / ảnh dòng đơn theo mã sàn (lib/sku-images.ts, 08/11).
    await fillMissingSkuImages(scope, [
      ...topProducts.byProfit,
      ...topProducts.byLoss,
      ...topProducts.rising,
      ...topProducts.falling,
    ]);

    const daily = alignDaily({
      days,
      dateKeyOf: (i) => toBusinessDateKey(new Date(chartStart.getTime() + i * DAY_MS)),
      prevKeyOf: prevStart
        ? (i) => toBusinessDateKey(new Date(prevStart.getTime() + i * DAY_MS))
        : null,
      labelOf: dateKeyLabel,
      current: dailyCur,
      previous: dailyPrev,
    });

    const prevPlat = new Map(platPrev.map((p) => [p.key, p]));
    const byPlatform = platCur
      .map((p) => ({ ...p, prev: prevPlat.get(p.key) ?? null }))
      .sort((a, b) => b.profit - a.profit);

    const bucketMap = new Map(bucketRows.map((b) => [b.key, b]));
    const marginBuckets = MARGIN_BUCKETS.map((b) => ({
      key: b.key,
      label: b.label,
      count: bucketMap.get(b.key)?.count ?? 0,
      profit: bucketMap.get(b.key)?.profit ?? 0,
      netRevenue: bucketMap.get(b.key)?.netRevenue ?? 0,
    }));

    // CẦU NỐI: Lãi đơn hàng (thẻ) → Lợi nhuận ròng (Báo cáo dòng tiền), cùng
    // bộ tổng + cùng chi phí ngoài đơn + cùng phép tính với /analytics.
    let bridge: null | {
      orderProfit: number;
      nonRevenueOrdersProfit: number;
      activeOrderProfit: number;
      adsSpend: number;
      /** Trong đó: thuế GTGT sàn cộng thêm trên tiền quảng cáo (đã nằm trong adsSpend). */
      adsVat: number;
      /** Mức thuế đã áp trong kỳ: "Shopee 8%, TikTok 10%". */
      adsVatRateLabel: string;
      adsNotes: string[];
      operatingExpense: number;
      operatingIncome: number;
      additionalTax: number;
      netProfit: number;
    } = null;
    if (cash && offOrder) {
      const t = cash.totals;
      const ads = offOrder.adsSummary(t.adsChargedByChannelId, taxCfg.adsVat);
      // Quảng cáo trừ vào lợi nhuận = số sàn báo (phần ngoài đơn) + thuế GTGT sàn cộng thêm.
      const adsWithVat = ads.total + ads.vat;
      const gd = computeGrossDeductionsFromTotals(t.active);
      const activeOrderProfit = t.settled.profitAfterTax + t.pending.profitAfterTax;
      const operatingExpense = offOrder.fixedExpenseTotal + offOrder.variableExpenseTotal;
      // Thất thu hàng mất/hỏng: Lợi nhuận ròng trừ thêm `outside` (thất thu của kỳ
      // theo NGÀY BÁO HỎNG − phần đã nằm trong giá vốn đơn tạo trong kỳ, 20/11/2026
      // — lib/damaged-loss.ts). Lãi đơn hàng (tab Tất cả) tính theo ngày tạo đơn nên
      // phần lệch kỳ của hàng hỏng nằm trong bước "Bỏ đơn hủy & đang hoàn".
      const damaged = await ledgerDamagedLoss(scope, range);
      const np = cashFlowNetProfit({
        orderProfit: activeOrderProfit,
        adsSpend: adsWithVat,
        operatingExpense,
        operatingIncome: offOrder.operatingIncomeTotal,
        damagedLossOutside: damaged.outside,
        additionalTaxOf: (p) => additionalTaxOn({ grossRevenue: gd.grossValue, profit: p }, taxCfg),
      });
      bridge = {
        orderProfit: current.profit,
        // Lãi/Lỗ "Tất cả" cộng cả đơn hủy + đơn đang hoàn; Dòng tiền chỉ cộng
        // đơn tính doanh thu → phần chênh là của hai nhóm đó (thường nhỏ, có thể âm).
        nonRevenueOrdersProfit: current.profit - activeOrderProfit + damaged.outside,
        activeOrderProfit,
        adsSpend: adsWithVat,
        adsVat: ads.vat,
        adsVatRateLabel: ads.vatRateLabel,
        adsNotes: ads.notes,
        operatingExpense,
        operatingIncome: offOrder.operatingIncomeTotal,
        additionalTax: np.additionalTax,
        netProfit: np.netProfit,
      };
    }

    res.json({
      ledgerPending: fresh.dirty + fresh.staleVersion,
      range: range ? { from: toBusinessDateKey(range.gte), to: toBusinessDateKey(range.lte) } : null,
      previousRange: prevRange
        ? { from: toBusinessDateKey(prevRange.gte), to: toBusinessDateKey(prevRange.lte) }
        : null,
      current,
      previous,
      missingCost: missingCostApiSummary(current.missingCostCount),
      daily,
      byPlatform,
      marginBuckets,
      heatmap,
      topProducts,
      bridge,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// PHÂN BỔ DÒNG TIỀN THEO GIAN HÀNG (Cash Flow allocation)
// Thiết kế lại 14/08 (chốt chủ shop): mỗi cột trả lời "tiền đang ở đâu",
// KHÔNG mô phỏng — cột nào không có số THẬT thì để trống chứ không bịa:
//   - inTransit     : đơn ĐÃ BÀN GIAO vận chuyển (SHIPPING), chưa quyết toán.
//     Đơn PENDING/PROCESSED cố ý KHÔNG tính — chưa bàn giao thì tỷ lệ hủy cao,
//     đưa vào dòng tiền dự kiến là lạc quan ảo.
//   - pendingSettle : đơn đã giao NHƯNG sàn chưa quyết toán (chờ về ví).
//     ⚠️ 09/10/2026: hai cột trên tính từ ĐƠN trong app nên phồng ảo khi đơn
//     lịch sử không được đánh dấu quyết toán (ANO: 1.885 đơn đã giao >30 ngày
//     còn "chờ đối soát" 399,8tr trong khi Seller Center báo 16tr). Vẫn trả về
//     để đối chiếu, nhưng bảng KHÔNG dùng nữa.
//   - pendingIncome : "CHƯA THANH TOÁN" SÀN TỰ CÔNG BỐ — tiền sàn sẽ trả shop của
//     mọi đơn đã bàn giao vận chuyển mà sàn chưa chi (gồm cả đang giao lẫn đã
//     giao chờ chi, ĐÃ trừ phí). Shopee get_income_overview.pending_amount;
//     TikTok Σ ước tính /orders/unsettled; Lazada không có API → tính từ đơn
//     (pendingIncomeSource = ORDERS); Offline null. Anh Trung chốt 09/10/2026.
//     27/12/2026: số Shopee chỉ gồm đơn sàn ĐÃ CẦM tiền người mua → thiếu đơn COD còn trên đường. Khi
//     SHOPEE_COD_TRANSIT=show, pendingIncome của gian Shopee = số sàn + codInTransit (tính sẵn lúc đồng
//     bộ, lib/cod-payment.ts); pendingIncomePlatform giữ số sàn nguyên bản; codInTransit(+Count) = phần cộng.
//   - walletBalance : số dư ví THẬT của sàn. Shopee = current_balance giao dịch
//     ví mới nhất (sync lưu Channel.walletBalance); TikTok = cộng dồn sổ cái
//     withdrawals từ 90 ngày trước ủy quyền (tiktok/wallet.ts, 23/10/2026, cũng
//     lưu Channel.walletBalance); Lazada không có ví giữ tiền → dùng Σ kỳ sao
//     kê đã chốt nhưng CHƯA chi (WalletWithdrawal PENDING từ
//     /finance/payout/status/get — cùng bản chất "tiền sàn đang giữ", số thật);
//     Offline = null.
//   - withdrawn30d  : tiền đã về ngân hàng 30 NGÀY GẦN NHẤT (lũy kế all-time
//     phình mãi, vô nghĩa quản trị) — số đối chiếu sổ bank theo tháng.
//   - totalExpected : pendingIncome + walletBalance = "Tổng doanh thu dự kiến"
//     — tiền còn nằm ngoài ngân hàng, SẼ về tay chủ shop. Tiền đã về bank là
//     quá khứ đã cầm chắc, không thuộc "dự kiến". (Trước 09/10: inTransit +
//     pendingSettle + walletBalance.)
// Đơn ĐÃ quyết toán không cộng theo từng đơn nữa — tiền của chúng đã nằm trong
// số dư ví thật/sổ bank, cộng thêm là đếm hai lần. Chi phí vận hành nguồn
// PLATFORM_WALLET/BANK_ACCOUNT cũng bỏ khỏi bảng này vì lý do đó (số dư thật
// đã tự phản ánh) — chúng vẫn nằm nguyên trong các trang P&L.
// Liệt kê theo DANH SÁCH CHANNEL (kể cả gian chưa phát sinh đơn) để kết nối
// thêm gian là bảng tự có thêm dòng, không hardcode.
// ============================================================

// GET /api/finance/cash-flow — phân bổ dòng tiền theo từng gian hàng
router.get("/cash-flow", async (req: AuthRequest, res, next) => {
  try {
    const scope = channelScope(req);
    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const [channels, openCash, pendingPayouts, recentWithdrawals] =
      await Promise.all([
        prisma.channel.findMany({
          // Gian đã NGẮT KẾT NỐI quá 30 ngày → ẨN khỏi bảng (tiền đang giao/chờ
          // đối soát đã kịp về hết trong 30 ngày đó; giữ tiếp chỉ còn dòng chết).
          // Trong 30 ngày đầu vẫn hiển thị kèm cờ disconnected để hiểu vì sao
          // số không cập nhật nữa. Đơn/lịch sử của gian KHÔNG bị xóa đâu cả.
          where: {
            AND: [
              scope,
              // Gian BÁN TẠI QUẦY không vào bảng này (03/12/2026): bảng trả lời "tiền đang nằm ở SÀN nào" — quầy thu
              // tiền tận tay, không có sàn giữ hộ, không có ví. Tiền quầy xem ở dải "Bán tại quầy" phía trên bảng.
              { isPos: false },
              {
                OR: [
                  { status: { not: "DISCONNECTED" } },
                  { disconnectedAt: null },
                  { disconnectedAt: { gte: since30d } },
                ],
              },
            ],
          },
          orderBy: [{ channelName: "asc" }, { shopName: "asc" }],
          select: {
            id: true,
            channelName: true,
            shopName: true,
            status: true,
            walletBalance: true,
            walletBalanceSyncedAt: true,
            walletReconciledAt: true,
            pendingIncome: true,
            pendingIncomeSyncedAt: true,
            codInTransit: true,
            codInTransitCount: true,
          },
        }),
        // NGUỒN SỐ GỐC: cùng công thức computePnlRow với mọi báo cáo (chốt
        // SSOT) — không tự tính totalAmount − phí riêng. Bảng không lọc kỳ: chỉ
        // cộng đơn chưa quyết toán, đang giao / đã giao, theo gian.
        loadOpenCash(scope),
        // "Ví sàn" Lazada: kỳ sao kê đã chốt nhưng sàn CHƯA chi (paid=0 từ
        // /finance/payout/status/get, sync ghi status=PENDING) — số thật.
        prisma.walletWithdrawal.groupBy({
          by: ["channelId"],
          _sum: { amount: true },
          where: { channel: scope, status: "PENDING", source: "SYNC" },
        }),
        // Tiền ĐÃ VỀ ngân hàng 30 ngày gần nhất (sync sàn + kế toán nhập tay).
        prisma.walletWithdrawal.groupBy({
          by: ["channelId"],
          _sum: { amount: true },
          where: {
            channel: scope,
            status: "SUCCESS",
            transactionTime: { gte: since30d },
          },
        }),
      ]);

    const pendingByChannel = new Map(
      pendingPayouts.map((p) => [p.channelId, Number(p._sum.amount ?? 0)])
    );
    const withdrawn30dByChannel = new Map(
      recentWithdrawals.map((w) => [w.channelId, Number(w._sum.amount ?? 0)])
    );

    // Doanh thu theo giai đoạn vận đơn. Tiền của MỖI đơn = platformRevenue
    // ("Tổng tiền" sàn báo — không ước phí %). Đơn đã quyết toán bỏ qua: tiền
    // của nó đã nằm trong số dư ví thật/sổ bank.
    const inTransitByChannel = openCash.inTransit;
    const pendingSettleByChannel = openCash.pendingSettle;

    const showCod = codInTransitMode() === "show";
    const rows = channels.map((c) => {
      const inTransit = inTransitByChannel.get(c.id) ?? 0;
      const pendingSettle = pendingSettleByChannel.get(c.id) ?? 0;
      // Số dư ví theo sàn: Shopee + TikTok = số đã sync vào Channel.walletBalance
      // (TikTok = cộng dồn sổ cái withdrawals, 23/10/2026; chưa sync → null);
      // Lazada = Σ sao kê chưa chi; Offline = null (frontend hiển thị "—").
      let walletBalance: number | null = null;
      if (c.channelName === ChannelName.SHOPEE || c.channelName === ChannelName.TIKTOK) {
        if (c.walletBalance != null) walletBalance = Number(c.walletBalance);
      } else if (c.channelName === ChannelName.LAZADA) {
        walletBalance = pendingByChannel.get(c.id) ?? 0;
      }
      // "Chưa thanh toán": Shopee/TikTok = số sàn đã sync (chưa sync → null,
      // KHÔNG lùi về số đơn vì số đơn đang phồng); Lazada không có API → tổng
      // đang giao + chờ đối soát từ đơn, gắn nguồn ORDERS để UI nói rõ.
      // Shopee (27/12/2026): số sàn KHÔNG gồm đơn COD còn trên đường (sàn chưa thu tiền) → cộng phần đã
      // tính sẵn lúc đồng bộ (Channel.codInTransit) khi SHOPEE_COD_TRANSIT=show; kèm số sàn riêng để chú
      // thích tách hai phần. Không thêm câu truy vấn nào ở đây — chỉ đọc cột đã lưu.
      let pendingIncome: number | null = null;
      let pendingIncomeSource: "PLATFORM" | "ORDERS" | null = null;
      let pendingIncomePlatform: number | null = null;
      let codInTransit: number | null = null;
      let codInTransitCount: number | null = null;
      if (c.channelName === ChannelName.SHOPEE || c.channelName === ChannelName.TIKTOK) {
        if (c.pendingIncome != null) {
          const withCod = pendingWithCod(
            Number(c.pendingIncome),
            { amount: c.codInTransit == null ? null : Number(c.codInTransit), count: c.codInTransitCount },
            showCod && c.channelName === ChannelName.SHOPEE
          );
          ({ pendingIncome, pendingIncomePlatform, codInTransit, codInTransitCount } = withCod);
          pendingIncomeSource = "PLATFORM";
        }
      } else if (c.channelName === ChannelName.LAZADA) {
        pendingIncome = inTransit + pendingSettle;
        pendingIncomeSource = "ORDERS";
      }
      return {
        channelId: c.id,
        channelName: c.channelName,
        shopName: c.shopName,
        // Gian đã ngắt (còn trong 30 ngày hiển thị) — frontend gắn nhãn mờ.
        disconnected: c.status === "DISCONNECTED",
        inTransit,
        pendingSettle,
        pendingIncome,
        pendingIncomeSource,
        pendingIncomePlatform,
        codInTransit,
        codInTransitCount,
        pendingIncomeSyncedAt:
          pendingIncomeSource === "PLATFORM" ? (c.pendingIncomeSyncedAt?.toISOString() ?? null) : null,
        walletBalance,
        // Ví Shopee + TikTok có mốc sync (Lazada tính live từ sao kê mỗi request).
        walletSyncedAt:
          c.channelName === ChannelName.SHOPEE || c.channelName === ChannelName.TIKTOK
            ? (c.walletBalanceSyncedAt?.toISOString() ?? null)
            : null,
        // TikTok: lần chủ shop đối chiếu số dư với Seller Center (null = chưa, số dư đang là ước đoán "ví cạn tại đáy").
        walletReconciledAt:
          c.channelName === ChannelName.TIKTOK ? (c.walletReconciledAt?.toISOString() ?? null) : null,
        withdrawn30d: withdrawn30dByChannel.get(c.id) ?? 0,
        totalExpected: (pendingIncome ?? 0) + (walletBalance ?? 0),
      };
    });

    res.json({ rows, truncated: openCash.truncated, ledgerPending: openCash.ledgerPending });
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/cash-flow/reconcile — ĐỐI CHIẾU SỐ DƯ VÍ TIKTOK (23/10/2026).
// Sổ giao dịch TikTok không có số dư; app cộng dồn và đoán "ví cạn tại đáy" nên
// lệch phần lẻ khi shop rút chẵn. Chủ shop nhập "Số tiền rút khả dụng" trên
// Seller Center một lần → lưu số đầu sổ, từ đó số dư = Σ thô + số đầu sổ.
router.post("/cash-flow/reconcile", async (req: AuthRequest, res, next) => {
  try {
    const { channelId, platformBalance } = req.body ?? {};
    if (typeof channelId !== "string" || !channelId) {
      res.status(400).json({ error: "Thiếu gian hàng (channelId)" });
      return;
    }
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, userId: req.ownerId! },
      select: { id: true, shopName: true, channelName: true },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }
    if (channel.channelName !== ChannelName.TIKTOK) {
      res.status(400).json({ error: "Chỉ gian TikTok mới cần đối chiếu số dư (Shopee đọc thẳng từ sàn)" });
      return;
    }
    const bal = typeof platformBalance === "string" ? Number(platformBalance) : platformBalance;
    if (typeof bal !== "number" || !Number.isFinite(bal) || bal < 0) {
      res.status(400).json({ error: "Số dư trên sàn phải là số không âm" });
      return;
    }
    const r = await reconcileTiktokWallet(channel, bal);
    res.json(r);
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/cash-flow/refresh — kéo số dư ví/kỳ chi tiền MỚI NHẤT từ
// sàn rồi để frontend GET lại bảng. Lỗi từng gian gom vào mảng (token hết hạn,
// app thiếu quyền ví…) — không chặn các gian còn lại.
//
// `?auto=1` (04/12/2026) = lượt TỰ ĐỘNG khi mở màn: bỏ qua gian Shopee / TikTok vừa đồng bộ
// trong CASH_FLOW_FRESH_MINUTES (mặc định 10, tự chọn; 0 = tắt) — worker đã kéo đúng các
// hàm này mỗi giờ, mở lại bảng liên tiếp không cần gọi sàn lại. Không có cờ (nút "Làm mới",
// kéo xuống trên app, bản app cũ) = kéo đủ mọi gian như trước. Luật ở lib/cash-flow-freshness.ts.
router.post("/cash-flow/refresh", async (req: AuthRequest, res, next) => {
  try {
    const startedAt = Date.now();
    const auto = parseAutoFlag(req.query.auto) || parseAutoFlag((req.body as { auto?: unknown } | undefined)?.auto);
    const channels = await prisma.channel.findMany({
      where: {
        AND: [
          channelScope(req),
          // Chỉ gian ACTIVE — gian đã ngắt gọi API chỉ sinh lỗi token gây nhiễu
          // cảnh báo (số của nó đóng băng có chủ đích cho tới khi bị ẩn/nối lại).
          {
            channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
            status: "ACTIVE",
            // Chỉ gian đã ủy quyền API thật (có refreshToken). Gian thủ công /
            // gian demo không có token thì gọi sàn kiểu gì cũng lỗi "chưa uỷ
            // quyền" → hiện dòng đỏ vô nghĩa dưới bảng; số dư của nó là số nhập
            // tay, giữ nguyên.
            refreshToken: { not: null },
          },
        ],
      },
    });
    const { pull, skip } = splitByFreshness(channels, {
      nowMs: startedAt,
      freshMs: cashFlowFreshMs(),
      force: !auto,
    });
    let synced = 0;
    const errors: string[] = [];
    for (const ch of pull) {
      let failed: string | null = null;
      const collect = (err: unknown) => {
        failed ??= (err as Error).message;
      };
      try {
        // Ví/đợt chi tiền + "Chưa thanh toán" (09/10): hai call độc lập, call
        // sau vẫn chạy khi call trước lỗi; lỗi nào cũng ghi tên gian một lần.
        if (ch.channelName === ChannelName.SHOPEE) {
          await syncShopeeWithdrawals(ch, { daysBack: 30 }).catch(collect);
          await syncShopeePendingIncome(ch).catch(collect);
        } else if (ch.channelName === ChannelName.TIKTOK) {
          await syncTiktokWallet(ch).catch(collect);
          await syncTiktokPendingIncome(ch).catch(collect);
        } else {
          await syncLazadaPayouts(ch, { daysBack: 30 });
        }
        if (failed) throw new Error(failed);
        synced++;
      } catch (err) {
        errors.push(`${ch.shopName}: ${(err as Error).message}`);
      }
    }
    // Một dòng mỗi lượt để ĐO sau khi lên prod: bao nhiêu lượt tự động, bỏ qua được mấy gian.
    console.log(
      `[Dòng tiền làm mới] ${auto ? "tự động" : "kéo đủ"} · kéo ${pull.length} gian · bỏ qua ${skip.length} gian vừa đồng bộ · lỗi ${errors.length} · ${Date.now() - startedAt} ms`
    );
    res.json({ synced, skipped: skip.length, errors });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// RÚT VÍ SÀN → NGÂN HÀNG (WalletWithdrawal)
// Ghi nhận tiền rời ví sàn về bank. Hai nguồn: SYNC (đọc API ví sàn) và MANUAL
// (kế toán tự xác nhận). Các endpoint dưới đây phục vụ luồng NHẬP TAY + tra cứu;
// luồng SYNC nằm ở integrations/shopee/wallet.ts.
// ============================================================

// GET /api/finance/withdrawals?channelId= — liệt kê lệnh rút (mới nhất trước)
router.get("/withdrawals", async (req: AuthRequest, res, next) => {
  try {
    const channelId =
      typeof req.query.channelId === "string" && req.query.channelId
        ? req.query.channelId
        : undefined;
    const rows = await prisma.walletWithdrawal.findMany({
      where: {
        channel: { userId: req.ownerId!, ...(channelId ? { id: channelId } : {}) },
      },
      orderBy: { transactionTime: "desc" },
      include: { channel: { select: { channelName: true, shopName: true } } },
      take: 200,
    });
    res.json({
      items: rows.map((w) => ({
        id: w.id,
        channelId: w.channelId,
        channelName: w.channel.channelName,
        shopName: w.channel.shopName,
        amount: Number(w.amount),
        status: w.status,
        source: w.source,
        externalTxnId: w.externalTxnId,
        transactionTime: w.transactionTime,
        note: w.note,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/withdrawals — KẾ TOÁN xác nhận đã rút ví thủ công.
// Body: { channelId, amount, transactionTime?, note? }
router.post("/withdrawals", async (req: AuthRequest, res, next) => {
  try {
    const { channelId, amount, transactionTime, note } = req.body ?? {};

    if (typeof channelId !== "string" || !channelId) {
      res.status(400).json({ error: "Thiếu gian hàng (channelId)" });
      return;
    }
    // Gian hàng phải thuộc chủ shop đang đăng nhập — chặn ghi chéo shop.
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, userId: req.ownerId! },
      select: { id: true },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }

    const amt = typeof amount === "string" ? Number(amount) : amount;
    if (typeof amt !== "number" || Number.isNaN(amt) || amt <= 0) {
      res.status(400).json({ error: "Số tiền rút phải là số dương" });
      return;
    }

    let when = new Date();
    if (transactionTime !== undefined && transactionTime !== "") {
      const d = new Date(transactionTime);
      if (Number.isNaN(d.getTime())) {
        res.status(400).json({ error: "Thời điểm rút không hợp lệ" });
        return;
      }
      when = d;
    }

    const created = await prisma.walletWithdrawal.create({
      data: {
        channelId,
        amount: amt,
        status: "SUCCESS",
        source: WithdrawalSource.MANUAL,
        transactionTime: when,
        note: typeof note === "string" && note.trim() ? note.trim() : null,
      },
    });
    res.status(201).json({ id: created.id, amount: Number(created.amount) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/finance/withdrawals/:id — xoá một lệnh rút NHẬP TAY (sửa sai).
// Chỉ cho xoá bản ghi MANUAL; bản ghi SYNC là ảnh chụp từ sàn, không tự ý xoá.
router.delete("/withdrawals/:id", async (req: AuthRequest, res, next) => {
  try {
    const w = await prisma.walletWithdrawal.findFirst({
      where: { id: req.params.id, channel: { userId: req.ownerId! } },
      select: { id: true, source: true },
    });
    if (!w) {
      res.status(404).json({ error: "Không tìm thấy lệnh rút" });
      return;
    }
    if (w.source !== WithdrawalSource.MANUAL) {
      res.status(400).json({
        error: "Chỉ xoá được lệnh rút nhập tay; bản ghi đồng bộ từ sàn không xoá.",
      });
      return;
    }
    await prisma.walletWithdrawal.delete({ where: { id: w.id } });
    res.json({ id: w.id, deleted: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/expenses — danh sách chi phí vận hành
router.get("/expenses", async (req: AuthRequest, res, next) => {
  try {
    const expenses = await prisma.operatingExpense.findMany({
      where: {
        userId: req.ownerId!,
        direction: TransactionDirection.EXPENSE,
        expenseDate: parseDateRange(req.query),
      },
      orderBy: { expenseDate: "desc" },
    });
    res.json(expenses);
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/sku-products?channel=all|shopee|tiktok|lazada|offline
// Danh sách SKU (đã đồng bộ từ sàn) để chủ shop nhập giá vốn.
// Mỗi dòng = một SKU trên MỘT gian (kèm channelId để trang lọc theo gian). Từ
// 11/10/2026 giá vốn theo gian: giá riêng của gian thắng giá mặc định ở kho
// (lib/cost-price effectiveSkuCost).
// - Sàn cụ thể  → các SKU sàn của mọi gian trên sàn đó
// - offline     → sản phẩm kho chưa liên kết sàn nào (bán tại quầy)
// - all         → cả hai
//
// Gian lớn (03/11/2026, lát 3.8 docs/DONG-BO-GIAI-DOAN-3.md mục 6): vượt catalogRowLimit() thì
//   · `paged=1` → lọc, tìm, đếm và chia trang ở DB (lib/sku-catalog-page.ts), web chỉ giữ một trang;
//   · không `paged` (lọc theo kỳ) → trả `limit` dòng đầu ưu tiên đang bán chưa có giá, kèm `truncated`;
//   · chỉ SELECT đúng cột dùng; CHỈ lượt của gian lớn qua rào (quá 2 request hoặc RSS sát trần → 503).
// Gian nhỏ tải hết, lọc trên trình duyệt như cũ, KHÔNG bao giờ bị rào chặn (25/11/2026: RSS kẹt sau đỉnh của trang
// Quảng cáo làm rào chặn cả gian 31 dòng — docs/DONG-BO-GIAI-DOAN-3.md mục 8).
router.get("/sku-products", async (req: AuthRequest, res, next) => {
  try {
    const startedAt = Date.now();
    const raw = typeof req.query.channel === "string" ? req.query.channel : "all";
    const channel = raw.toLowerCase();
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const maxRows = catalogRowLimit();
    let truncated = false;
    let totalRows = 0;
    let missingCostDb: number | null = null;
    // ★ Lát 3.8 (03/11/2026): giao diện gửi paged=1 → gian vượt trần được lọc + chia trang ở DB
    // (lib/sku-catalog-page.ts) thay vì 5.000 dòng đầu. Gian nhỏ không đổi gì.
    const paged = req.query.paged === "1";
    let pageInfo: {
      page: number;
      pageSize: number;
      filteredRows: number;
      totalGroups: number;
      delistedCount: number;
      shops: { key: string; name: string }[];
    } | null = null;

    const rows: {
      skuId: string; // id dùng để cập nhật giá vốn (mapping id hoặc product id)
      productId: string; // "" nếu SKU sàn chưa liên kết kho gốc
      sku: string;
      /** Mã kho của sản phẩm đã nối; null nếu chưa nối. Có thể khác mã SKU sàn. */
      stockSku: string | null;
      productName: string;
      variantName: string | null; // phân loại (màu/size) — tên hiển thị trên sàn
      channelName: ChannelName;
      channelId: string; // "" với hàng kho nội bộ (Offline)
      shopName: string; // gian hàng cụ thể — phân biệt 2 shop cùng một sàn
      imageUrl: string | null;
      sellingPrice: string;
      costPrice: string; // giá vốn HIỆU LỰC
      /**
       * Giá đang dùng lấy từ đâu: "shop" = giá riêng của gian, "default" = giá
       * mặc định của sản phẩm kho đã nối (gian chưa đặt giá riêng), "none" = chưa có.
       */
      costSource: "shop" | "default" | "none";
      /** false = SKU sàn chưa nối kho gốc. */
      linked: boolean;
      /**
       * ACTIVE = đang bán trên sàn; DELISTED = sàn đã gỡ/ẩn/xóa (đồng bộ giữ
       * dòng để đơn cũ còn tra được giá vốn). Bộ lọc "Đang bán / Đã gỡ" của
       * trang dùng cột này (khách 28/09: không lọc được mặt hàng đang hoạt động).
       */
      status: ChannelProductStatus;
      /**
       * MÃ SẢN PHẨM trên sàn (Shopee item_id, TikTok product_id, Lazada item_id)
       * và MÃ PHÂN LOẠI (model_id / sku_id) — bóc từ externalId "item-model".
       * Anh Trung 28/09 (học Salework): nhiều seller quản theo mã sàn hơn tên.
       * null = hàng kho nội bộ / sàn không trả.
       */
      itemId: string | null;
      modelId: string | null;
      /** Danh tính dòng trên sàn nguyên văn ("item-model") — khớp với dòng đơn thiếu giá vốn. */
      externalId: string | null;
    }[] = [];

    // 1) SKU trên sàn — CẢ đã lẫn CHƯA liên kết kho gốc. Giá vốn = giá riêng
    // của gian (ChannelProduct.costPrice), không có thì giá mặc định của sản
    // phẩm kho đã nối — costSource cho trang biết đang dùng giá nào.
    if (channel !== "offline") {
      const whereChannel = {
        channel: {
          userId: req.ownerId!,
          ...(channel !== "all" && CHANNEL_BY_KEY[channel]
            ? { channelName: CHANNEL_BY_KEY[channel] }
            : { channelName: { not: ChannelName.OFFLINE } }),
        },
      };
      // Đếm cả gian (không tính ô tìm) → biết có phải gian lớn không.
      totalRows = await prisma.channelProduct.count({ where: whereChannel });
      truncated = totalRows > maxRows;
      // Rào chỉ cho gian lớn: gian ≤ trần nạp tối đa maxRows dòng, không đủ sức đẩy máy tới OOM.
      if (truncated && !admitHeavyRequest("sku-products", req, res)) return;
      const whereSearch =
        q !== ""
          ? {
              OR: [
                { channelSku: { contains: q, mode: "insensitive" as const } },
                { productName: { contains: q, mode: "insensitive" as const } },
                { variantName: { contains: q, mode: "insensitive" as const } },
                { itemSku: { contains: q, mode: "insensitive" as const } },
                { externalId: { contains: q, mode: "insensitive" as const } },
                { product: { skuCode: { contains: q, mode: "insensitive" as const } } },
              ],
            }
          : {};
      if (truncated) {
        // Số "còn thiếu giá vốn" của CẢ gian tính ở DB (trang không còn đủ dòng để đếm):
        // đang bán, không có giá riêng, và không nối kho hoặc kho cũng chưa có giá.
        missingCostDb = await prisma.channelProduct.count({
          where: {
            ...whereChannel,
            status: ChannelProductStatus.ACTIVE,
            AND: [
              { OR: [{ costPrice: null }, { costPrice: 0 }] },
              { OR: [{ productId: null }, { product: { costPrice: 0 } }] },
            ],
          },
        });
      }
      let pageIds: string[] | null = null;
      if (truncated && paged) {
        const num = (v: unknown, fallback: number) => {
          const n = Math.floor(Number(v));
          return Number.isFinite(n) && n > 0 ? n : fallback;
        };
        const page = num(req.query.page, 1);
        const pageSize = Math.min(100, num(req.query.pageSize, 20));
        const statusQ = req.query.status === "missing" || req.query.status === "filled" ? req.query.status : "all";
        const listingQ = req.query.listing === "delisted" || req.query.listing === "all" ? req.query.listing : "active";
        const [result, delistedCount, shopRows] = await Promise.all([
          loadSkuCatalogPage({
            ownerId: req.ownerId!,
            channelName: channel !== "all" && CHANNEL_BY_KEY[channel] ? CHANNEL_BY_KEY[channel] : null,
            channelId: typeof req.query.shop === "string" && req.query.shop !== "all" ? req.query.shop : null,
            q,
            status: statusQ,
            listing: listingQ,
            page,
            pageSize,
          }),
          prisma.channelProduct.count({
            where: { ...whereChannel, status: { not: ChannelProductStatus.ACTIVE } },
          }),
          prisma.channel.findMany({
            where: {
              userId: req.ownerId!,
              channelProducts: { some: {} },
              ...(channel !== "all" && CHANNEL_BY_KEY[channel]
                ? { channelName: CHANNEL_BY_KEY[channel] }
                : { channelName: { not: ChannelName.OFFLINE } }),
            },
            select: { id: true, shopName: true },
            orderBy: { createdAt: "asc" },
          }),
        ]);
        pageIds = result.ids;
        pageInfo = {
          page,
          pageSize,
          filteredRows: result.filteredRows,
          totalGroups: result.totalGroups,
          delistedCount,
          shops: shopRows.map((s) => ({ key: s.id, name: s.shopName })),
        };
      }
      const channelProducts = await prisma.channelProduct.findMany({
        where: pageIds ? { id: { in: pageIds } } : { ...whereChannel, ...(truncated ? whereSearch : {}) },
        // Gian lớn: ưu tiên ĐANG BÁN (ACTIVE < DELISTED theo chữ) rồi CHƯA CÓ GIÁ RIÊNG (null/0 trước), cắt maxRows.
        orderBy: truncated
          ? [
              { status: "asc" as const },
              { costPrice: { sort: "asc" as const, nulls: "first" as const } },
              { createdAt: "desc" as const },
            ]
          : [{ createdAt: "desc" as const }],
        take: truncated ? maxRows : undefined,
        select: {
          id: true,
          productId: true,
          channelSku: true,
          productName: true,
          variantName: true,
          price: true,
          imageUrl: true,
          externalId: true,
          costPrice: true,
          status: true,
          product: { select: { skuCode: true, productName: true, imageUrl: true, sellingPrice: true, costPrice: true } },
          channel: { select: { id: true, channelName: true, shopName: true } },
        },
      });

      // Trang từ DB: giữ đúng thứ tự mẫu mà SQL đã chia.
      if (pageIds) {
        const rank = new Map(pageIds.map((id, i) => [id, i]));
        channelProducts.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      }

      for (const cp of channelProducts) {
        const linked = Boolean(cp.productId && cp.product);
        const [itemId, modelId] = (cp.externalId ?? "").split("-");
        const ownCost = Number(cp.costPrice ?? 0);
        const cost = effectiveSkuCost(cp);
        rows.push({
          skuId: cp.id,
          productId: cp.productId ?? "",
          sku: cp.channelSku,
          stockSku: linked ? cp.product!.skuCode : null,
          productName: linked ? cp.product!.productName : cp.productName,
          // Để null khi sàn không có phân loại — trước đây gán tạm = tên sản
          // phẩm làm giao diện in tên hai lần và Excel xuất "Phân loại" sai
          // (khách vài nghìn SKU 22/10: cần thấy đúng tên phân loại cạnh mã).
          variantName: cp.variantName,
          channelName: cp.channel.channelName,
          channelId: cp.channel.id,
          shopName: cp.channel.shopName,
          imageUrl: linked ? (cp.product!.imageUrl ?? cp.imageUrl) : cp.imageUrl,
          sellingPrice: String(linked ? cp.product!.sellingPrice : cp.price),
          costPrice: String(cost),
          costSource: ownCost > 0 ? "shop" : cost > 0 ? "default" : "none",
          linked,
          status: cp.status,
          itemId: itemId || null,
          modelId: modelId || null,
          externalId: cp.externalId ?? null,
        });
      }
    }

    // 2) Sản phẩm kho chưa liên kết sàn nào → coi là hàng bán Offline
    //    (gian lớn đang cắt bớt thì chỉ hiện khi xem riêng tab Offline).
    if (channel === "offline" || (channel === "all" && !truncated)) {
      const unmapped = await prisma.product.findMany({
        where: { userId: req.ownerId!, channelProducts: { none: {} } },
        select: { id: true, skuCode: true, productName: true, imageUrl: true, sellingPrice: true, costPrice: true },
        orderBy: { createdAt: "desc" },
      });
      for (const p of unmapped) {
        rows.push({
          skuId: p.id,
          productId: p.id,
          sku: p.skuCode,
          stockSku: null,
          productName: p.productName,
          variantName: null,
          channelName: ChannelName.OFFLINE,
          channelId: "",
          shopName: "Kho nội bộ",
          imageUrl: p.imageUrl,
          sellingPrice: String(p.sellingPrice),
          costPrice: String(p.costPrice),
          costSource: Number(p.costPrice) > 0 ? "default" : "none",
          linked: true, // sản phẩm kho gốc — giá vốn nằm ngay trên nó
          status: ChannelProductStatus.ACTIVE,
          itemId: null,
          modelId: null,
          externalId: null,
        });
      }
    }

    if (rows.length > 2000 || truncated) {
      console.log(
        `[sku-products] chủ shop ${req.ownerId}: ${rows.length} dòng${truncated ? ` (CẮT từ ${totalRows}, q="${q}")` : ""} (channel=${channel}) trong ${Date.now() - startedAt} ms, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`
      );
    }
    res.json({
      channel,
      total: rows.length,
      // Gian lớn bị cắt: cho trang biết để hiện dải + chuyển ô tìm sang hỏi máy chủ.
      truncated,
      totalRows: truncated ? totalRows : rows.length,
      limit: maxRows,
      // Có = trang này do máy chủ chia; lọc, tìm, đếm đều đã làm ở DB.
      serverPage: pageInfo,
      // Chỉ đếm SKU ĐANG BÁN: hàng sàn đã gỡ không cần giá vốn, đếm vào chỉ
      // làm con số "còn thiếu" phình lên vô nghĩa (khách 2.231 mã, 28/09).
      missingCostCount:
        missingCostDb ??
        rows.filter(
          (r) => r.status === ChannelProductStatus.ACTIVE && Number(r.costPrice) <= 0
        ).length,
      // Gian vừa nối, danh mục chưa kéo xong lần đầu → trang báo "đang kéo" thay
      // vì bảng trống, rồi hỏi nhịp endpoint nhẹ bên dưới để tự nạp lại.
      catalogPending: await findChannelsPendingCatalog(req.ownerId!),
      items: rows,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/sku-products/search-summary — số mã khớp từ khóa + bộ lọc cho dải áp giá trên trang Giá vốn.
router.get("/sku-products/search-summary", async (req: AuthRequest, res, next) => {
  try {
    res.json(await summarizeSearchApply(readSearchApplyFilters(req.ownerId!, req.query)));
  } catch (err) {
    if (err instanceof SearchApplyInputError) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});

// POST /api/finance/cost-prices/apply-search/preview — hộp xác nhận: đúng những gì sẽ ghi với giá này.
// POST /api/finance/cost-prices/apply-search — ghi. Máy chủ tự tính danh sách theo từ khóa + bộ lọc (lib/cost-search-apply.ts).
// Body chung: { q, channel, shop, listing, status, costPrice, overwrite }; ghi thêm expectedRows.
function readSearchApplyCost(raw: unknown): number | null {
  const cost = typeof raw === "string" ? Number(raw) : raw;
  return typeof cost === "number" && Number.isFinite(cost) && cost > 0 ? cost : null;
}
function sendSearchApplyError(err: unknown, res: ExpressResponse): boolean {
  if (err instanceof SearchApplyInputError) {
    res.status(400).json({ error: err.message });
    return true;
  }
  if (err instanceof SearchApplyChangedError) {
    res.status(409).json({ error: err.message });
    return true;
  }
  return false;
}
router.post("/cost-prices/apply-search/preview", async (req: AuthRequest, res, next) => {
  try {
    const cost = readSearchApplyCost(req.body?.costPrice);
    if (cost === null) {
      res.status(400).json({ error: "Giá vốn phải là số lớn hơn 0" });
      return;
    }
    res.json(
      await previewSearchApply(readSearchApplyFilters(req.ownerId!, req.body ?? {}), cost, req.body?.overwrite === true)
    );
  } catch (err) {
    if (!sendSearchApplyError(err, res)) next(err);
  }
});
router.post("/cost-prices/apply-search", heavyRouteGuard("apply-search"), async (req: AuthRequest, res, next) => {
  try {
    const cost = readSearchApplyCost(req.body?.costPrice);
    const expected = Number(req.body?.expectedRows);
    if (cost === null || !Number.isInteger(expected) || expected < 0) {
      res.status(400).json({ error: "Thiếu giá vốn hoặc số mã đã xác nhận" });
      return;
    }
    const filters = readSearchApplyFilters(req.ownerId!, req.body ?? {});
    const overwrite = req.body?.overwrite === true;
    const startedAt = Date.now();
    const r = await applySearchCost(filters, cost, overwrite, expected);
    console.log(
      `[cost-apply-search] chủ shop ${req.ownerId}: q="${filters.q}", ghi đè=${overwrite}, ${r.updated} ô, vá ${r.backfilled} dòng đơn, ${Date.now() - startedAt} ms`
    );
    res.json({ updated: r.updated, backfilledOrderLines: r.backfilled });
  } catch (err) {
    if (!sendSearchApplyError(err, res)) next(err);
  }
});

// ── "LẤY GIÁ VỐN TỪ TỔNG KHO" (lát B, 27/11/2026 — lib/cost-from-warehouse.ts) ──
// POST /api/finance/cost-prices/from-warehouse/preview  { channel, shop }            → số SKU bằng giá kho + các dòng lệch giá
// POST /api/finance/cost-prices/from-warehouse          { channel, shop, applyIds }  → bỏ giá riêng của gian, SKU theo giá kho
// `channel` = tab sàn của trang (all | shopee | tiktok | lazada), `shop` = "all" hoặc id gian — đúng phạm vi khách đang lọc.
function readWarehouseCostScope(ownerId: string, body: Record<string, unknown>): WarehouseCostScope {
  const channel = typeof body.channel === "string" ? body.channel.toLowerCase() : "all";
  const shop = typeof body.shop === "string" ? body.shop : "all";
  const channelName = CHANNEL_BY_KEY[channel];
  return {
    ownerId,
    channelName: channelName && channelName !== ChannelName.OFFLINE ? channelName : null,
    channelId: shop && shop !== "all" && shop !== "offline" ? shop : null,
  };
}
router.post("/cost-prices/from-warehouse/preview", async (req: AuthRequest, res, next) => {
  try {
    res.json(await previewCostFromWarehouse(readWarehouseCostScope(req.ownerId!, req.body ?? {})));
  } catch (err) {
    next(err);
  }
});
router.post("/cost-prices/from-warehouse", async (req: AuthRequest, res, next) => {
  try {
    const raw: unknown = req.body?.applyIds ?? [];
    if (!Array.isArray(raw) || !raw.every((x) => typeof x === "string") || raw.length > FROM_WAREHOUSE_ROW_LIMIT) {
      res.status(400).json({ error: `Danh sách SKU không hợp lệ (tối đa ${FROM_WAREHOUSE_ROW_LIMIT} dòng mỗi lần).` });
      return;
    }
    res.json(await applyCostFromWarehouse(readWarehouseCostScope(req.ownerId!, req.body ?? {}), raw as string[]));
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/sku-products/search-count?q= — từ khóa khớp bao nhiêu dòng trong TOÀN BỘ gian, bỏ qua mọi bộ
// lọc. Trang chỉ hỏi khi đang ra 0 kết quả, để báo "có N mã đang bị bộ lọc che" thay vì "không tìm thấy".
router.get("/sku-products/search-count", async (req: AuthRequest, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    res.json({ rows: q ? await countSkuSearchEverywhere(req.ownerId!, q) : 0 });
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/sku-products/catalog-pending — bản NHẸ để trang Giá vốn hỏi
// theo nhịp trong lúc chờ danh mục về (không kéo lại cả danh sách SKU).
// `pending` = gian đang kéo (gian mới / vừa xin kéo); `channels` = trạng thái mọi gian
// online để nút "Đồng bộ từ sàn" biết lượt mình xin đã xong hay lỗi (03/11/2026).
router.get("/sku-products/catalog-pending", async (req: AuthRequest, res, next) => {
  try {
    const state = await listCatalogSyncState(req.ownerId!);
    res.json({
      pending: state
        .filter((s) => s.pending)
        .map(({ id, channelName, shopName }) => ({ id, channelName, shopName })),
      channels: state,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// BÁO CÁO LỜI/LỖ THEO SẢN PHẨM (SKU P&L)
//
// Nguyên tắc phân bổ:
//  - Doanh thu & giá vốn: lấy trực tiếp từ OrderItem (đã snapshot giá vốn lúc bán)
//  - Phí sàn & phí ship của đơn: PHÂN BỔ cho từng SKU theo TỶ TRỌNG doanh thu
//    của dòng hàng đó trong đơn (đơn nhiều SKU thì chia theo tỷ lệ)
//  - Chi phí VARIABLE có appliedSku: cộng thẳng vào đúng SKU đó
//  - Chi phí FIXED: KHÔNG phân bổ vào SKU (trừ vào tổng lợi nhuận toàn shop)
//
// Phạm vi: đơn ĐÃ GIAO có dữ liệu dòng hàng (OrderItem).
// ============================================================
router.get("/sku-pnl", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const range = parseDateRange(req.query);

    /** Phần gom từ đơn + chi phí biến đổi gắn riêng SKU. */
    type SkuRow = SkuAgg & { marketingCost: number };

    const [skuData, variableExpenses] = await Promise.all([
      // NGUỒN SỐ GỐC: sổ dòng hàng — đơn ĐÃ GIAO có dòng hàng.
      loadSkuAgg(channelScope(req), range),
      prisma.operatingExpense.findMany({
        where: {
          userId: ownerId,
          direction: TransactionDirection.EXPENSE,
          type: ExpenseType.VARIABLE,
          appliedSku: { not: null },
          expenseDate: range,
        },
        select: { appliedSku: true, amount: true },
      }),
    ]);
    const truncated = skuData.truncated;
    const bySku = new Map<string, SkuRow>();
    for (const [sku, agg] of skuData.bySku) bySku.set(sku, { ...agg, marketingCost: 0 });

    // Cộng chi phí biến đổi (Ads/KOC) vào đúng SKU được gắn
    for (const e of variableExpenses) {
      const sku = (e.appliedSku ?? "").toUpperCase();
      if (!sku) continue;
      const row = bySku.get(sku);
      if (row) {
        row.marketingCost += Number(e.amount);
      } else {
        // SKU chưa phát sinh đơn nào nhưng đã tốn tiền quảng cáo → vẫn hiện để thấy đang lỗ
        bySku.set(sku, {
          sku,
          productName: sku,
          imageUrl: null,
          quantitySold: 0,
          revenue: 0,
          cogs: 0,
          allocatedFee: 0,
          marketingCost: Number(e.amount),
        });
      }
    }

    const items = Array.from(bySku.values())
      .map((r) => {
        const allocatedFee = Math.round(r.allocatedFee);
        const profit = r.revenue - r.cogs - allocatedFee - r.marketingCost;

        // ===== PHÂN TÍCH ĐIỂM HÒA VỐN (Break-Even Analysis) =====
        // Chỉ tính khi SKU đã cấu hình giá vốn (> 0) và đã bán được hàng,
        // vì mọi chỉ số đều quy về "trên một sản phẩm".
        const canAnalyze = r.cogs > 0 && r.quantitySold > 0 && r.revenue > 0;

        // Lợi nhuận gộp GỐC — trước khi trừ chi phí marketing
        const grossBeforeMarketing = r.revenue - r.cogs - allocatedFee;

        const breakEven = canAnalyze
          ? (() => {
              const unitCogs = r.cogs / r.quantitySold; // giá vốn / sp
              const unitFee = allocatedFee / r.quantitySold; // phí sàn+ship / sp
              const avgSellingPrice = r.revenue / r.quantitySold;
              // 1. Giá bán hòa vốn: bán dưới mức này là chắc chắn âm tiền túi
              const floorPrice = Math.round(unitCogs + unitFee);
              // 2. Mức giảm giá tối đa còn hòa vốn (% trên giá bán hiện tại)
              const maxDiscountPercent = pct(grossBeforeMarketing, r.revenue);
              // 3. Trần chi phí quảng cáo cho mỗi đơn (Target CPA)
              const targetCpa = Math.round(grossBeforeMarketing / r.quantitySold);
              // Chi phí marketing THỰC TẾ đang tiêu cho mỗi đơn
              const actualCpa = Math.round(r.marketingCost / r.quantitySold);
              return {
                unitCogs: Math.round(unitCogs),
                unitFee: Math.round(unitFee),
                avgSellingPrice: Math.round(avgSellingPrice),
                floorPrice,
                maxDiscountPercent,
                targetCpa,
                actualCpa,
                // Đang đốt tiền quảng cáo vượt ngưỡng cho phép ⇒ cần tắt/tối ưu ngay
                isOverspending: r.marketingCost > 0 && actualCpa > targetCpa,
              };
            })()
          : null;

        // BÓC TÁCH LÝ DO LỖ — hai loại lỗ này cần hai cách chữa khác hẳn nhau:
        //   ADS  : bản thân mặt hàng vẫn có lãi, tiền quảng cáo ăn hết phần lãi đó
        //          → tắt/tối ưu chiến dịch là hết lỗ, không phải đụng vào giá.
        //   COST : lỗ ngay từ trước khi tiêu một đồng quảng cáo nào
        //          → phải sửa giá nhập hoặc giá bán, tắt Ads cũng vẫn lỗ.
        // Mã chưa nhập giá vốn thì chưa kết luận được, để null. SKU bán ra chỉ ở giá 0
        // (quà tặng kèm) không vào tab "chưa có giá vốn" — cùng luật cờ đơn v4 (04/11/2026).
        const missingCost = r.quantitySold > 0 && r.cogs <= 0 && r.revenue > 0;
        let lossReason: "ADS" | "COST" | null = null;
        if (profit <= 0 && !missingCost) {
          lossReason = grossBeforeMarketing > 0 ? "ADS" : "COST";
        }

        return {
          sku: r.sku,
          productName: r.productName,
          imageUrl: r.imageUrl,
          quantitySold: r.quantitySold,
          revenue: r.revenue,
          cogs: r.cogs,
          allocatedFee,
          marketingCost: r.marketingCost,
          grossBeforeMarketing,
          profit,
          // Biên lợi nhuận trên doanh thu của chính SKU đó
          margin: pct(profit, r.revenue),
          // Đã bán nhưng giá vốn = 0 ⇒ số liệu lời/lỗ chưa đáng tin
          missingCost,
          lossReason,
          breakEven,
        };
      })
      // "Gà đẻ trứng vàng" lên đầu, mã gánh lỗ xuống cuối
      .sort((a, b) => b.profit - a.profit);
    // Ảnh cho mã chưa nối kho: tra ảnh sàn / ảnh dòng đơn (lib/sku-images.ts, 08/11/2026).
    await fillMissingSkuImages(channelScope(req), items);

    // Chi phí cố định KHÔNG phân bổ vào SKU — trừ vào tổng lợi nhuận toàn shop
    const fixedTotal = await prisma.operatingExpense.aggregate({
      where: { userId: ownerId, direction: TransactionDirection.EXPENSE, type: ExpenseType.FIXED },
      _sum: { amount: true },
    });
    const fixedExpense = Number(fixedTotal._sum.amount ?? 0);
    const skuProfitTotal = items.reduce((s, r) => s + r.profit, 0);

    res.json({
      items,
      truncated, // luôn false từ 14/10/2026 — giữ trường cho giao diện
      ledgerPending: skuData.ledgerPending,
      summary: {
        skuCount: items.length,
        skuProfitTotal, // tổng lợi nhuận cộng dồn từ các SKU
        fixedExpense, // chi phí cố định toàn shop
        shopProfit: skuProfitTotal - fixedExpense, // lợi nhuận cuối cùng
        // Số SKU đang chi quảng cáo vượt ngưỡng an toàn ⇒ cần xử lý ngay
        overspendingCount: items.filter((i) => i.breakEven?.isOverspending).length,
        // Số liệu cho các tab lọc nhanh trên giao diện. Tính ở đây để tab đếm
        // đúng toàn bộ tập dữ liệu, không phụ thuộc trang đang hiển thị.
        urgentCount: items.filter(
          (i) => i.lossReason !== null || i.breakEven?.isOverspending
        ).length,
        missingCostCount: items.filter((i) => i.missingCost).length,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// SKU BÁN TRONG KỲ MÀ CHƯA CÓ GIÁ VỐN (khách vài nghìn SKU, 22/10/2026)
//
// Dòng "N đơn chưa có giá vốn" ở Báo cáo dòng tiền / Tổng quan chỉ là con số:
// khách vài nghìn phân loại không thể dò tay xem đơn nào. Đơn vị để SỬA là SKU
// (nhập một giá vốn là mọi đơn chứa SKU đó tự tính lại), nên trả về danh sách
// SKU theo danh tính sàn (gian + id lá + mã), kèm số đơn bị ảnh hưởng để trang
// Giá vốn lọc đúng những dòng này và xếp dòng gây nhiều đơn lên đầu.
//
// NGUỒN SỐ: sổ dòng hàng — cùng phạm vi đơn với số "N đơn" (countsAsRevenue:
// không tính hủy, đang hoàn) và cùng cột ngày tạo đơn. Một câu GROUP BY, không
// đọc bảng đơn; trần 5.000 SKU (thực tế mỗi kỳ vài chục–vài trăm mã).
// Cùng luật cờ đơn v4 (04/11/2026): chỉ dòng GIÁ BÁN > 0 (lineGross > 0) mới
// là "chưa có giá vốn" — quà tặng 0 đ không vào danh sách, khớp số "N đơn".
// ============================================================
const MISSING_COST_SKU_LIMIT = 5000;

router.get("/sku-products/missing-cost", async (req: AuthRequest, res, next) => {
  try {
    const scope = channelScope(req);
    const range = parseDateRange(req.query);
    const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
    const where = Prisma.sql`
      ${ledgerScopeSql(scope, range, { alias: "l" })}
      AND l."formulaVersion" = ${LEDGER_FORMULA_VERSION}::int
      AND l."countsAsRevenue" = TRUE
      AND l."quantity" > 0
      AND l."costPriceAtSale" <= 0
      AND l."lineGross" > 0`;
    const [rows, totals] = await Promise.all([
      prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT l."channelId", l."externalId", l."channelSku",
               (array_agg(l."productName" ORDER BY l."createdAt" DESC, l."orderItemId"))[1] AS "productName",
               count(DISTINCT l."orderId")::int AS "orders",
               COALESCE(sum(l."quantity"), 0)::int AS "quantity"
        FROM "order_line_ledger" l
        WHERE ${where}
        GROUP BY 1, 2, 3
        ORDER BY "orders" DESC, "quantity" DESC
        LIMIT ${MISSING_COST_SKU_LIMIT}
      `),
      prisma.$queryRaw<{ skus: number; orders: number }[]>(Prisma.sql`
        SELECT count(DISTINCT (l."channelId", l."externalId", l."channelSku"))::int AS "skus",
               count(DISTINCT l."orderId")::int AS "orders"
        FROM "order_line_ledger" l
        WHERE ${where}
      `),
    ]);
    res.json({
      items: rows.map((r) => ({
        channelId: String(r.channelId),
        externalId: (r.externalId as string | null) ?? null,
        channelSku: String(r.channelSku),
        productName: String(r.productName ?? r.channelSku),
        orders: Number(r.orders),
        quantity: Number(r.quantity),
      })),
      skuCount: Number(totals[0]?.skus ?? 0),
      orderCount: Number(totals[0]?.orders ?? 0),
      truncated: rows.length >= MISSING_COST_SKU_LIMIT,
      ledgerPending: fresh.dirty + fresh.staleVersion,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// ĐỐI SOÁT & KHIẾU NẠI CHÊNH LỆCH PHÍ VẬN CHUYỂN
// Gom các đơn bị sàn trừ phí ship cao hơn mức đã báo, để chủ shop
// xuất danh sách gửi khiếu nại đòi lại tiền.
// LƯU Ý QUY ƯỚC: DB lưu shippingFeeDiff DƯƠNG = số tiền bị trừ thêm.
// API trả `discrepancy` ÂM (góc nhìn shop bị mất tiền) cho khớp giao diện.
// ============================================================

/**
 * Dòng hàng gọn cho các bảng Kiểm toán phí (khách 22/10: danh sách đơn bị truy
 * thu chỉ có mã đơn, không biết là sản phẩm gì). Include dùng chung + hàm dựng.
 */
const AUDIT_ITEMS_INCLUDE = {
  channel: { select: { channelName: true, shopName: true } },
  items: {
    select: {
      channelSku: true,
      productName: true,
      quantity: true,
      externalId: true,
      variantName: true,
      product: { select: { variantName: true } },
    },
  },
} satisfies Prisma.OrderInclude;

type AuditOrder = Prisma.OrderGetPayload<{ include: typeof AUDIT_ITEMS_INCLUDE }>;

async function auditItemsOf(orders: AuditOrder[]) {
  const ref = (o: AuditOrder, it: AuditOrder["items"][number]): OrderLineRef => ({
    channelId: o.channelId,
    externalId: it.externalId,
    channelSku: it.channelSku,
    productVariantName: it.product?.variantName,
    variantName: it.variantName,
  });
  const variantOf = await loadVariantNames(orders.flatMap((o) => o.items.map((it) => ref(o, it))));
  return (o: AuditOrder) =>
    o.items.map((it) => ({
      sku: it.channelSku,
      name: it.productName,
      variation: variantOf(ref(o, it)),
      quantity: it.quantity,
    }));
}

const DISPUTE_STATUSES: ShippingDisputeStatus[] = [
  ShippingDisputeStatus.CHO_KHIEU_NAI,
  ShippingDisputeStatus.DANG_KHIEU_NAI,
  ShippingDisputeStatus.DA_DOI_SOAT,
];

const CHANNEL_BY_KEY: Record<string, ChannelName> = {
  shopee: ChannelName.SHOPEE,
  tiktok: ChannelName.TIKTOK,
  lazada: ChannelName.LAZADA,
  offline: ChannelName.OFFLINE,
};

// GET /api/finance/shipping-discrepancies?page&pageSize&channel&status&reason
//   reason: CLAIMABLE (ca khiếu nại được — mặc định trang) | POLICY (shop chịu
//   theo chính sách sàn) | một mã ShippingDiffReason | rỗng = tất cả.
//   guarantee=1: chỉ đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà vẫn lệch.
router.get("/shipping-discrepancies", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const statusKey =
      typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
    const reasonKey =
      typeof req.query.reason === "string" ? req.query.reason.toUpperCase() : "";
    const guaranteeOnly = req.query.guarantee === "1";

    const where: Prisma.OrderWhereInput = {
      ...shipDiffWhere(channelScope(req), parseDateRange(req.query)), // chỉ đơn bị trừ thêm
      ...(DISPUTE_STATUSES.includes(statusKey as ShippingDisputeStatus)
        ? { shippingDisputeStatus: statusKey as ShippingDisputeStatus }
        : {}),
    };

    // Bước 1: mọi đơn khớp bộ lọc DB, cột nhẹ, đã sắp thứ tự → phân loại.
    const all = (
      await prisma.order.findMany({
        where,
        orderBy: [{ settledAt: "desc" }, { createdAt: "desc" }],
        select: SHIP_REASON_SELECT,
      })
    ).map((o) => {
      const reason = shipReasonOf(o);
      return { o, reason, claimable: isClaimableReason(reason), guaranteeGap: shipGuaranteeGapOf(o, reason) };
    });

    const matchesReason = shippingDiffReasonMatcher(reasonKey);
    const filtered = all.filter((r) => matchesReason(r.reason) && (!guaranteeOnly || r.guaranteeGap !== null));

    // Hai thẻ tiền KHÔNG theo bộ lọc nguyên nhân: "cần đòi lại" chỉ cộng ca khiếu
    // nại được, phần còn lại là chi phí ship theo chính sách sàn — để khách thấy
    // cả hai số dù đang lọc gì.
    let claimableSum = 0;
    let policySum = 0;
    const reasonCounts: Partial<Record<ShippingDiffReason, number>> = {};
    // Đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà vẫn lệch (cũng không theo bộ lọc nguyên nhân).
    const guaranteeGap = { orders: 0, amount: 0, notReimbursed: 0, partial: 0 };
    for (const r of all) {
      const d = Number(r.o.shippingFeeDiff);
      if (r.claimable) claimableSum += d;
      else policySum += d;
      reasonCounts[r.reason] = (reasonCounts[r.reason] ?? 0) + 1;
      if (r.guaranteeGap) {
        guaranteeGap.orders += 1;
        guaranteeGap.amount += d;
        if (r.guaranteeGap === "PARTIAL") guaranteeGap.partial += 1;
        else guaranteeGap.notReimbursed += 1;
      }
    }
    const pendingCount = filtered.filter(
      (r) => r.o.shippingDisputeStatus === ShippingDisputeStatus.CHO_KHIEU_NAI
    ).length;

    // Bước 2: chỉ trang hiện tại mới đọc đủ cột + dòng hàng.
    const pageSlice = filtered.slice((page - 1) * pageSize, page * pageSize);
    const reasonById = new Map(pageSlice.map((r, i) => [r.o.id, { ...r, i }]));
    const rows = await prisma.order.findMany({
      where: { id: { in: pageSlice.map((r) => r.o.id) } },
      include: AUDIT_ITEMS_INCLUDE,
    });
    rows.sort((a, b) => reasonById.get(a.id)!.i - reasonById.get(b.id)!.i);
    const itemsOf = await auditItemsOf(rows);

    res.json({
      summary: {
        totalOrders: filtered.length, // tổng số đơn lệch (theo bộ lọc)
        totalDiscrepancy: -claimableSum, // ÂM: số tiền cần đòi lại (chỉ ca khiếu nại được)
        policyDiscrepancy: -policySum, // ÂM: shop chịu theo chính sách sàn, không khiếu nại
        pendingCount, // số đơn chưa gửi khiếu nại (theo bộ lọc)
        reasonCounts, // số đơn từng nguyên nhân (không theo bộ lọc nguyên nhân)
        allOrders: all.length, // mọi đơn lệch của bộ lọc DB, không theo bộ lọc nguyên nhân (chip "Tất cả")
        guaranteeGap, // tiền DƯƠNG
      },
      page,
      pageSize,
      pageCount: Math.ceil(filtered.length / pageSize),
      items: rows.map((o) => {
        const r = reasonById.get(o.id)!;
        const actual = Number(o.shippingFeeActual);
        const diff = Number(o.shippingFeeDiff);
        return {
          id: o.id,
          orderCode: o.orderCode,
          trackingCode: o.trackingCode,
          channelName: o.channel.channelName,
          shopName: o.channel.shopName,
          settledAt: o.settledAt,
          createdAt: o.createdAt,
          shippingFeeQuoted: Number(o.shippingFeeQuoted), // Shopee: cước sàn báo lúc đặt; TikTok: khách trả
          shippingFeeActual: actual, // cước thực tế sàn trừ
          // Phần cước ĐÃ ĐƯỢC PHỦ (khách trả + sàn trợ): nhất quán 3 sàn để
          // dòng nào cũng "được phủ − thực tế = shop chịu" (TikTok quoted chỉ là
          // khách trả nên không trừ ra nhau được).
          coveredFee: actual - diff,
          discrepancy: -diff, // ÂM = shop bị mất tiền
          status: o.shippingDisputeStatus,
          reason: r.reason,
          claimable: r.claimable,
          // Tiền lệch tách theo thành phần (DƯƠNG = shop chịu; reimbursed = sàn bồi lại). null = chưa tách được.
          parts: shipPartsOf(r.o),
          // Cước chiều đi bóc thành từng số (02/12/2026) — câu giải thích bằng số của chính đơn.
          outbound: shipOutboundOf(r.o),
          // Tên từng khoản phụ phí + nhãn chip: `surcharges`, `surchargeChip`.
          ...shipSurchargeViewOf(r.o),
          guaranteeGap: r.guaranteeGap,
          items: itemsOf(o),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/finance/shipping-discrepancies/by-product?page&pageSize&channel&from&to&reason&sort&dir
//   Tiền ship shop chịu thêm GOM THEO SẢN PHẨM trên sàn, kèm nguyên nhân (Kiểm toán
//   phí › Truy thu phí ship › Theo sản phẩm, 10/11/2026). Cùng bộ lọc DB với thẻ
//   "Truy thu phí ship" nên Σ các dòng = số trên thẻ. sort: amount | orders | avg.
const SHIP_DIFF_PRODUCT_SORTS: readonly ShipDiffProductSort[] = ["amount", "orders", "avg"];

router.get("/shipping-discrepancies/by-product", async (req: AuthRequest, res, next) => {
  try {
    const sortKey = typeof req.query.sort === "string" ? req.query.sort : "";
    res.json(
      await loadShipDiffByProduct({
        scope: channelScope(req),
        range: parseDateRange(req.query),
        reasonKey: typeof req.query.reason === "string" ? req.query.reason : "",
        sort: SHIP_DIFF_PRODUCT_SORTS.find((s) => s === sortKey) ?? "amount",
        dir: req.query.dir === "asc" ? "asc" : "desc",
        page: Math.max(1, Number(req.query.page) || 1),
        pageSize: Math.min(100, Math.max(1, Number(req.query.pageSize) || 20)),
      })
    );
  } catch (err) {
    next(err);
  }
});

// PATCH /api/finance/shipping-discrepancies/:id/status — đổi trạng thái khiếu nại
router.patch(
  "/shipping-discrepancies/:id/status",
  async (req: AuthRequest, res, next) => {
    try {
      const { status } = req.body ?? {};
      if (!DISPUTE_STATUSES.includes(status)) {
        res.status(400).json({
          error: `Trạng thái không hợp lệ. Chọn: ${DISPUTE_STATUSES.join(", ")}`,
        });
        return;
      }

      const order = await prisma.order.findFirst({
        where: { id: req.params.id, channel: { userId: req.ownerId! } },
      });
      if (!order) {
        res.status(404).json({ error: "Không tìm thấy đơn hàng" });
        return;
      }

      const updated = await prisma.order.update({
        where: { id: order.id },
        data: { shippingDisputeStatus: status as ShippingDisputeStatus },
      });

      res.json({
        id: updated.id,
        orderCode: updated.orderCode,
        status: updated.shippingDisputeStatus,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// KIỂM TOÁN PHÍ SÀN — trang /finance/fee-audit (30/08/2026)
//
// Ba rổ tiền mất, mỗi rổ một nguồn số THẬT (không bịa từ % ước lượng):
//   #1 Truy thu phí ship — shippingFeeDiff (tái dùng GET/PATCH
//      /shipping-discrepancies phía trên; trang Kiểm toán chỉ đọc thêm summary).
//   #2 Sàn trả THIẾU — payoutShortfall = số ước tính CỦA CHÍNH SÀN (snapshot
//      expectedPayout trước giải ngân) − escrow thật lúc quyết toán. Chỉ có ở
//      Shopee: Lazada không cấp API số ước tính, mà "sổ đối soát không bịa số"
//      thì thiếu mẫu số là không buộc tội — không soi mò.
//   #3 Giao xong QUÁ HẠN sàn chưa trả — DELIVERED, không hoàn, chưa isSettled,
//      quá hạn từ mốc giao (đơn cũ trước migration chưa có mốc giao thì đếm
//      từ ngày đặt với biên rộng hơn hẳn — thà muộn còn hơn báo oan).
// ============================================================

/** Lệch payout dưới ngưỡng này coi là làm tròn/lệch vặt — không báo. */
const PAYOUT_SHORTFALL_MIN = 1_000;
/** Rổ #3: có mốc giao → quá 7 ngày chưa giải ngân là đáng hỏi (Shopee thường trả 3–5 ngày sau giao). */
const PENDING_DELIVERED_DAYS = 7;
/** Đơn cũ chưa có mốc giao → đếm từ ngày đặt, chừa hẳn 21 ngày cho trọn chặng giao. */
const PENDING_FALLBACK_DAYS = 21;
/** Rổ #3 chỉ soi đơn đặt trong 90 ngày — trùng cửa sổ worker quét đối soát
 *  (daysBack=90). Đơn cổ hơn (backfill lịch sử, kết nối muộn) nằm ngoài tầm
 *  sao kê của sàn nên mãi mãi "chưa isSettled": smoke test 30/08 dính 717 đơn
 *  Lazada từ 2023 báo oan 71,9tr — ngoài cửa sổ này sàn cũng hết đường đòi. */
const PENDING_MAX_AGE_DAYS = 90;
/** Rổ #3 chỉ soi sàn ĐÃ có luồng đối soát thật chạy (TikTok từ 16/09/2026: bản kê statements mỗi giờ). */
const SETTLING_CHANNELS: ChannelName[] = [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK];

const FEE_AUDIT_STATUSES: FeeAuditStatus[] = [
  FeeAuditStatus.CHO_XU_LY,
  FeeAuditStatus.DANG_KHIEU_NAI,
  FeeAuditStatus.DA_XU_LY,
  FeeAuditStatus.BO_QUA,
];

/** where rổ #2 — khoản sàn trả thiếu đáng kể (kèm bộ lọc trạng thái nếu có). */
function payoutShortfallWhere(req: AuthRequest): Prisma.OrderWhereInput {
  const statusKey =
    typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
  return {
    channel: channelScope(req),
    payoutShortfall: { gte: PAYOUT_SHORTFALL_MIN },
    createdAt: parseDateRange(req.query),
    ...(FEE_AUDIT_STATUSES.includes(statusKey as FeeAuditStatus)
      ? { payoutAuditStatus: statusKey as FeeAuditStatus }
      : {}),
  };
}

/** where rổ #3 — giao thành công quá hạn mà sàn chưa giải ngân. */
function pendingSettleWhere(req: AuthRequest): Prisma.OrderWhereInput {
  const scope = channelScope(req);
  // Thu hẹp về sàn có luồng đối soát; người dùng lọc sàn ngoài danh sách → rỗng
  // (đè id bằng {in: []}) thay vì âm thầm mở rộng ra sàn khác.
  const channel: Prisma.ChannelWhereInput =
    scope.channelName === undefined
      ? { ...scope, channelName: { in: SETTLING_CHANNELS } }
      : SETTLING_CHANNELS.includes(scope.channelName)
        ? scope
        : { ...scope, id: { in: [] as string[] } };
  const now = Date.now();
  // Bộ lọc ngày của trang (from/to theo ngày đặt) GIAO với cửa sổ 90 ngày:
  // người dùng chọn khoảng cũ hơn 90 ngày vẫn không mở rộng tầm soi.
  const floor = new Date(now - PENDING_MAX_AGE_DAYS * 86_400_000);
  const range = parseDateRange(req.query);
  const createdAt: Prisma.DateTimeFilter = {
    gte: range && range.gte > floor ? range.gte : floor,
    ...(range ? { lte: range.lte } : {}),
  };
  return {
    channel,
    isSettled: false,
    shippingStatus: ShippingStatus.DELIVERED,
    // Đơn đang hoàn/đã hoàn: tiền không về là chính đáng — thuộc trang Đối soát
    // đơn hoàn, không phải rổ này.
    returnStatus: ReturnStatus.NONE,
    // Trần tuổi đơn đứng NGOÀI OR: cả hai nhánh đều phải nằm trong cửa sổ.
    createdAt,
    OR: [
      { deliveredAt: { lt: new Date(now - PENDING_DELIVERED_DAYS * 86_400_000) } },
      {
        deliveredAt: null,
        createdAt: { lt: new Date(now - PENDING_FALLBACK_DAYS * 86_400_000) },
      },
    ],
  };
}

// GET /api/finance/fee-audit?tab=payout|pending&page&pageSize&channel&status&from&to
// Trả summary CẢ BA rổ (thẻ KPI đầu trang) + items của tab đang xem. Riêng tab
// "ship" frontend gọi thẳng GET /shipping-discrepancies có sẵn — không nhân bản.
// Mọi số tiền trong summary trả DƯƠNG (= số tiền liên quan), frontend tự tô sắc.
router.get("/fee-audit", async (req: AuthRequest, res, next) => {
  try {
    const tab = req.query.tab === "pending" ? "pending" : "payout";
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

    // Cùng bộ lọc với danh sách đơn lệch và bảng theo sản phẩm → thẻ = Σ hai bảng đó.
    const shipWhere = shipDiffWhere(channelScope(req), parseDateRange(req.query));
    const payoutWhere = payoutShortfallWhere(req);
    const pendingWhere = pendingSettleWhere(req);

    const [shipAgg, shipGuaranteeAgg, shipOpen, payoutAgg, payoutOpen, pendingRows] =
      await Promise.all([
        prisma.order.aggregate({
          where: shipWhere,
          _count: { _all: true },
          _sum: { shippingFeeDiff: true },
        }),
        prisma.order.aggregate({
          where: shipGuaranteeGapWhere(channelScope(req), parseDateRange(req.query)),
          _count: { _all: true },
          _sum: { shippingFeeDiff: true },
        }),
        prisma.order.count({
          where: {
            ...shipWhere,
            shippingDisputeStatus: ShippingDisputeStatus.CHO_KHIEU_NAI,
          },
        }),
        prisma.order.aggregate({
          where: payoutWhere,
          _count: { _all: true },
          _sum: { payoutShortfall: true },
        }),
        prisma.order.count({
          where: { ...payoutWhere, payoutAuditStatus: FeeAuditStatus.CHO_XU_LY },
        }),
        // Rổ #3 nhỏ (đơn kẹt), lấy trọn để cộng "tiền đang treo" =
        // expectedPayout (ước tính của sàn) nếu có, không thì giá trị đơn.
        prisma.order.findMany({
          where: pendingWhere,
          select: { expectedPayout: true, totalAmount: true },
        }),
      ]);

    const summary = {
      ship: {
        orders: shipAgg._count._all,
        totalMissing: Number(shipAgg._sum.shippingFeeDiff ?? 0),
        pendingCount: shipOpen,
        // Đơn hủy / trả hàng đã trả phí Bảo đảm phí vận chuyển mà shop vẫn chịu thêm (nằm trong totalMissing).
        guaranteeGap: {
          orders: shipGuaranteeAgg._count._all,
          amount: Number(shipGuaranteeAgg._sum.shippingFeeDiff ?? 0),
        },
      },
      payout: {
        orders: payoutAgg._count._all,
        totalMissing: Number(payoutAgg._sum.payoutShortfall ?? 0),
        pendingCount: payoutOpen,
      },
      pending: {
        orders: pendingRows.length,
        totalWaiting: pendingRows.reduce(
          (s, o) => s + Number(o.expectedPayout ?? o.totalAmount),
          0
        ),
      },
    };

    if (tab === "payout") {
      const [total, rows] = await Promise.all([
        prisma.order.count({ where: payoutWhere }),
        prisma.order.findMany({
          where: payoutWhere,
          orderBy: [{ payoutShortfall: "desc" }, { settledAt: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: AUDIT_ITEMS_INCLUDE,
        }),
      ]);
      const itemsOf = await auditItemsOf(rows);
      res.json({
        summary,
        tab,
        page,
        pageSize,
        pageCount: Math.ceil(total / pageSize),
        items: rows.map((o) => ({
          id: o.id,
          orderCode: o.orderCode,
          channelName: o.channel.channelName,
          shopName: o.channel.shopName,
          settledAt: o.settledAt,
          expectedPayout: Number(o.expectedPayout ?? 0),
          actualPayout: Number(o.actualPayout),
          shortfall: Number(o.payoutShortfall),
          // Bảng diff từng thành phần (ghi lúc quyết toán) — FE hiện "trả
          // thiếu VÌ ĐÂU". null = đơn tính theo chế độ tương thích cũ.
          detail: o.payoutShortfallDetail ?? null,
          status: o.payoutAuditStatus,
          items: itemsOf(o),
        })),
      });
      return;
    }

    const [total, rows] = await Promise.all([
      prisma.order.count({ where: pendingWhere }),
      prisma.order.findMany({
        where: pendingWhere,
        // Kẹt lâu nhất lên đầu — deliveredAt null (đơn cũ) coi như lâu nhất.
        orderBy: [{ deliveredAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: AUDIT_ITEMS_INCLUDE,
      }),
    ]);
    const itemsOf = await auditItemsOf(rows);
    res.json({
      summary,
      tab,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      items: rows.map((o) => {
        const since = o.deliveredAt ?? o.createdAt;
        return {
          id: o.id,
          orderCode: o.orderCode,
          channelName: o.channel.channelName,
          shopName: o.channel.shopName,
          createdAt: o.createdAt,
          deliveredAt: o.deliveredAt,
          amountWaiting: Number(o.expectedPayout ?? o.totalAmount),
          // Mốc đếm hiển thị để chủ shop biết "kẹt bao lâu rồi"; đơn cũ không
          // có mốc giao dùng ngày đặt (FE chú thích "tính từ ngày đặt").
          daysWaiting: Math.floor((Date.now() - since.getTime()) / 86_400_000),
          sinceDelivered: o.deliveredAt !== null,
          items: itemsOf(o),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/finance/fee-audit/:id/status — đổi trạng thái xử lý khoản trả thiếu
router.patch("/fee-audit/:id/status", async (req: AuthRequest, res, next) => {
  try {
    const { status } = req.body ?? {};
    if (!FEE_AUDIT_STATUSES.includes(status)) {
      res.status(400).json({
        error: `Trạng thái không hợp lệ. Chọn: ${FEE_AUDIT_STATUSES.join(", ")}`,
      });
      return;
    }

    const order = await prisma.order.findFirst({
      where: { id: req.params.id, channel: { userId: req.ownerId! } },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { payoutAuditStatus: status as FeeAuditStatus },
    });

    res.json({
      id: updated.id,
      orderCode: updated.orderCode,
      status: updated.payoutAuditStatus,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/sync-products — XIN KÉO DANH MỤC TỪ CÁC SÀN ĐÃ KẾT NỐI.
// Body: { channelId? } — một gian, hoặc bỏ trống để xin cho mọi gian online đang hoạt động.
//
// ★ 03/11/2026 (lát 3.7 giai đoạn 3, anh chốt làm trước 3.3): web KHÔNG kéo danh mục trong
// request nữa. Sự cố: gian TikTok ongbocute.vn (~621 SP) bấm nút này → web Render (512 MB)
// OOM 7 lần trong 25 phút, mọi khách mất kết nối. Nay route chỉ ghi mốc xin kéo
// (requestProductSyncNow) → worker product-catalog-sync kéo ở lượt poll kế (≤ 5') rồi xóa
// mốc; giao diện hỏi /sku-products/catalog-pending để báo "Đang kéo trong vài phút" và tự
// nạp lại. Trả 202 + perChannel giữ khuôn cũ (scanned/created = 0) kèm outcome + message
// phổ thông; gian không đủ điều kiện (chưa ủy quyền / ngủ đông) mang `error`.
router.post("/sync-products", async (req: AuthRequest, res, next) => {
  try {
    const onlyChannelId =
      typeof req.body?.channelId === "string" ? req.body.channelId : "";
    const results = await requestProductSyncNow(
      req.ownerId!,
      onlyChannelId ? [onlyChannelId] : undefined
    );
    if (results.length === 0) {
      res.status(409).json({
        error:
          "Chưa có gian hàng online nào đang hoạt động. Hãy kết nối Shopee/TikTok/Lazada trước.",
      });
      return;
    }
    res.status(202).json({
      queued: true,
      created: 0,
      updated: 0,
      costAutoFilled: 0,
      perChannel: results.map((r) => ({
        channelId: r.channelId,
        channelName: r.channelName,
        shopName: r.shopName,
        scanned: 0,
        created: 0,
        outcome: r.outcome,
        message: r.message,
        ...(r.outcome === "ineligible" ? { error: r.message } : {}),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Mã vừa nhập giá còn nằm ở gian nào khác chưa có giá? Trả kèm response để tab
 * Nhập giá vốn gợi ý "áp luôn cho N gian" ngay tại chỗ. Chỉ có nghĩa khi lưu theo
 * sku_id (popup SKU P&L lưu theo sku_code vốn đã áp cho mọi gian trùng mã).
 */
function siblingsOf(skuId: unknown, ownerId: string) {
  return typeof skuId === "string" && skuId ? findCostSiblings(ownerId, [skuId]) : null;
}

// PATCH /api/finance/update-cost — cập nhật giá vốn cho một SKU.
// Body: { sku_id, cost_price } — sku_id là id ChannelProduct hoặc id Product.
// Hoặc:  { sku_code, cost_price } — dùng cho popup nhập nhanh ở bảng SKU P&L,
// nơi mỗi dòng chỉ có mã SKU (chuỗi) chứ không mang theo id sản phẩm gốc.
router.patch("/update-cost", async (req: AuthRequest, res, next) => {
  try {
    const skuId = req.body?.sku_id ?? req.body?.skuId ?? req.body?.variant_id;
    const rawCost = req.body?.cost_price ?? req.body?.costPrice;
    const skuCodeRaw = req.body?.sku_code ?? req.body?.skuCode;
    const skuCode =
      typeof skuCodeRaw === "string" ? skuCodeRaw.trim().toUpperCase() : "";

    if ((typeof skuId !== "string" || !skuId) && !skuCode) {
      res.status(400).json({ error: "Thiếu sku_id hoặc sku_code" });
      return;
    }
    const cost = typeof rawCost === "string" ? Number(rawCost) : rawCost;
    if (typeof cost !== "number" || Number.isNaN(cost) || cost < 0) {
      res.status(400).json({ error: "Giá vốn phải là số không âm" });
      return;
    }

    // Dòng của MỘT GIAN (id ChannelProduct) → giá riêng của gian đó, kể cả SKU
    // đã nối kho (giá vốn theo gian, 11/10/2026). Id sản phẩm kho (hàng Offline)
    // hoặc mã trùng mã kho (popup SKU P&L) → giá mặc định ở kho.
    let productId: string | null = null;
    let shopCpIds: string[] = [];
    if (skuCode) {
      const product = await prisma.product.findUnique({
        where: { userId_skuCode: { userId: req.ownerId!, skuCode } },
        select: { id: true },
      });
      productId = product?.id ?? null;
      if (!productId) {
        // Mã chỉ tồn tại trên sàn (popup SKU P&L không mang gian): áp cho MỌI
        // gian có mã đó của shop này.
        const cps = await prisma.channelProduct.findMany({
          where: {
            channelSku: { equals: skuCode, mode: "insensitive" },
            channel: { userId: req.ownerId! },
          },
          select: { id: true },
        });
        shopCpIds = cps.map((c) => c.id);
      }
    } else {
      const channelProduct = await prisma.channelProduct.findFirst({
        where: { id: skuId, channel: { userId: req.ownerId! } },
        select: { id: true },
      });
      if (channelProduct) {
        shopCpIds = [channelProduct.id];
      } else {
        const product = await prisma.product.findFirst({
          where: { id: skuId, userId: req.ownerId! },
          select: { id: true },
        });
        productId = product?.id ?? null;
      }
    }

    if (!productId && shopCpIds.length === 0) {
      res.status(404).json({
        error: skuCode
          ? `Không tìm thấy mã SKU "${skuCode}" trong kho lẫn trên sàn.`
          : "Không tìm thấy SKU / sản phẩm",
      });
      return;
    }

    if (productId) {
      const { backfilledOrderLines } = await applyCostPrice(
        [productId],
        cost,
        req.ownerId!
      );
      const updated = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
        select: { id: true, productName: true, costPrice: true },
      });

      res.json({
        skuId,
        productId: updated.id,
        productName: updated.productName,
        costPrice: String(updated.costPrice),
        // Số dòng hàng đã bán được vá lại giá vốn — để giao diện nói rõ với chủ
        // shop rằng báo cáo của các đơn cũ vừa được tính lại.
        backfilledOrderLines,
        siblings: await siblingsOf(skuId, req.ownerId!),
      });
      return;
    }

    // Giá riêng của gian: lưu trên ChannelProduct + vá đơn cũ theo (gian, mã SKU).
    const { backfilledOrderLines, sample } = await applyChannelCostPrice(
      shopCpIds,
      cost,
      req.ownerId!
    );
    res.json({
      skuId,
      productId: "",
      productName: sample?.productName ?? "",
      costPrice: String(cost),
      backfilledOrderLines,
      siblings: await siblingsOf(skuId, req.ownerId!),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/cost-prices/gift-check — mã đang là quà mà nhập giá này thì bao nhiêu đơn có giá vốn quà vượt doanh thu.
// Chỉ đọc, để web hỏi lại trước khi lưu (components/finance/gift-cost-guard.tsx). Body: { sku_ids: string[], cost_price: number }
router.post("/cost-prices/gift-check", async (req: AuthRequest, res, next) => {
  try {
    const skuIds = Array.isArray(req.body?.sku_ids) ? req.body.sku_ids.filter((x: unknown): x is string => typeof x === "string").slice(0, 500) : [];
    const cost = Number(req.body?.cost_price);
    res.json(await checkGiftCost(req.ownerId!, skuIds, Number.isFinite(cost) ? cost : 0));
  } catch (err) {
    next(err);
  }
});

// PATCH /api/finance/update-cost-bulk — áp một giá vốn cho NHIỀU SKU cùng lúc.
// Dùng cho nút "Áp dụng cho tất cả phân loại" (size M/L/XL của cùng một mẫu).
// Body: { sku_ids: string[], cost_price: number }
router.patch("/update-cost-bulk", async (req: AuthRequest, res, next) => {
  try {
    const skuIds = req.body?.sku_ids ?? req.body?.skuIds;
    const rawCost = req.body?.cost_price ?? req.body?.costPrice;

    if (!Array.isArray(skuIds) || skuIds.length === 0) {
      res.status(400).json({ error: "Thiếu danh sách sku_ids" });
      return;
    }
    if (!skuIds.every((s) => typeof s === "string" && s)) {
      res.status(400).json({ error: "sku_ids phải là mảng chuỗi" });
      return;
    }
    // Chặn payload khổng lồ làm treo transaction
    if (skuIds.length > 500) {
      res.status(400).json({ error: "Tối đa 500 SKU mỗi lần áp dụng" });
      return;
    }
    const cost = typeof rawCost === "string" ? Number(rawCost) : rawCost;
    if (typeof cost !== "number" || Number.isNaN(cost) || cost < 0) {
      res.status(400).json({ error: "Giá vốn phải là số không âm" });
      return;
    }

    // Dòng của gian (id ChannelProduct) → giá riêng của gian, kể cả SKU đã nối
    // kho; id sản phẩm kho (hàng Offline) → giá mặc định ở kho.
    const [shopCps, products] = await Promise.all([
      prisma.channelProduct.findMany({
        where: { id: { in: skuIds }, channel: { userId: req.ownerId! } },
        select: { id: true },
      }),
      prisma.product.findMany({
        where: { id: { in: skuIds }, userId: req.ownerId! },
        select: { id: true },
      }),
    ]);
    const productIds = new Set(products.map((p) => p.id));
    if (productIds.size === 0 && shopCps.length === 0) {
      res.status(404).json({ error: "Không tìm thấy SKU / sản phẩm nào" });
      return;
    }

    let backfilledOrderLines = 0;
    if (productIds.size > 0) {
      // Cùng một transaction: hoặc đổi hết, hoặc không đổi gì
      const r = await applyCostPrice([...productIds], cost, req.ownerId!);
      backfilledOrderLines += r.backfilledOrderLines;
    }
    let updatedShop = 0;
    if (shopCps.length > 0) {
      const r = await applyChannelCostPrice(
        shopCps.map((c) => c.id),
        cost,
        req.ownerId!
      );
      updatedShop = r.updated;
      backfilledOrderLines += r.backfilledOrderLines;
    }

    res.json({
      updated: productIds.size + updatedShop,
      costPrice: String(cost),
      backfilledOrderLines,
      siblings: await findCostSiblings(req.ownerId!, skuIds),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/cost-prices/backfill-orders — nút "Áp giá vốn cho đơn cũ".
// Mọi dòng hàng đã bán còn giá vốn = 0 mà SKU nay đã có giá vốn → nhận giá vốn
// hiện tại. Khách 28/09: "sau khi cập nhật giá vốn không có cách nào tính lại
// cho các đơn cũ, báo cáo dòng tiền 30 ngày sai" — đường nhập tay vốn tự vá,
// nhưng giá nhập TRƯỚC khi có vá theo mã SKU sàn thì cần lượt này.
router.post("/cost-prices/backfill-orders", async (req: AuthRequest, res, next) => {
  try {
    // { backfilledOrderLines, remainingZeroLines, unmatchedZeroLines } — mọi đơn,
    // không giới hạn ngày; kèm chẩn đoán để khách biết vì sao còn dòng = 0.
    res.json(await backfillOwnerCostPrices(req.ownerId!));
  } catch (err) {
    next(err);
  }
});

// POST /api/finance/cost-prices/import — nhập giá vốn hàng loạt từ Excel.
// Cột chuẩn: [Mã SKU, Giá vốn] + tùy chọn [Gian hàng, Kênh bán] — luật khớp ở
// lib/cost-import.ts. SKU không tìm thấy → báo lỗi theo dòng, không chặn các
// dòng hợp lệ còn lại.
router.post(
  "/cost-prices/import",
  upload.single("file"),
  async (req: AuthRequest, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Chưa chọn file Excel để tải lên" });
        return;
      }

      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) {
        res.status(400).json({ error: "File Excel không có sheet nào" });
        return;
      }
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[sheetName],
        { defval: "" }
      );
      if (rows.length === 0) {
        res.status(400).json({ error: "File Excel không có dòng dữ liệu nào" });
        return;
      }

      const ownerId = req.ownerId!;
      const errors: { row: number; message: string }[] = [];
      const parsed: CostImportRow[] = [];

      rows.forEach((row, idx) => {
        const excelRow = idx + 2; // +1 header, +1 đếm từ 1
        const pick = (...keys: string[]) => {
          for (const k of keys) {
            const found = Object.keys(row).find(
              (rk) => rk.trim().toLowerCase() === k.toLowerCase()
            );
            if (found && String(row[found]).trim() !== "") return String(row[found]).trim();
          }
          return "";
        };

        const sku = pick("Mã SKU", "MaSKU", "SKU", "sku_code", "skuCode");
        const rawCost = pick("Giá vốn", "GiaVon", "cost_price", "costPrice");

        if (!sku) {
          errors.push({ row: excelRow, message: "Thiếu Mã SKU" });
          return;
        }
        // Bỏ dấu phân tách hàng nghìn người dùng gõ trong Excel (52.000 / 52,000)
        const cost = Number(rawCost.replace(/[.,\s]/g, ""));
        if (rawCost === "" || Number.isNaN(cost) || cost < 0) {
          errors.push({
            row: excelRow,
            message: `Giá vốn không hợp lệ ("${rawCost}")`,
          });
          return;
        }
        parsed.push({
          row: excelRow,
          sku,
          cost,
          // Cột tùy chọn (11/10/2026): có gian → chỉ ghi giá riêng của gian đó.
          shop: pick("Gian hàng", "GianHang", "Gian", "shop", "shopName"),
          channel: pick("Kênh bán", "KenhBan", "Kênh", "channel"),
        });
      });

      if (parsed.length === 0) {
        res.status(400).json({
          error: "Không có dòng nào hợp lệ trong file",
          errors,
        });
        return;
      }

      const importStartedAt = Date.now();
      // Chỉ đọc các mã có trong file: số dòng theo cỡ file, không theo cỡ gian (03/11/2026).
      const [{ products, channelProducts }, channels] = await Promise.all([
        loadCostImportData(ownerId, parsed.map((r) => r.sku)),
        prisma.channel.findMany({
          where: { userId: ownerId },
          select: { id: true, channelName: true, shopName: true },
        }),
      ]);
      const plan = planCostImport(parsed, {
        products,
        channels,
        channelProducts: channelProducts.map((cp) => ({
          id: cp.id,
          channelId: cp.channelId,
          channelSku: cp.channelSku,
          productId: cp.productId,
          ownCost: Number(cp.costPrice ?? 0),
          currentCost: effectiveSkuCost(cp),
        })),
      });
      errors.push(...plan.errors);

      if (plan.matchedRows === 0) {
        res.status(400).json({
          error: "Không có SKU nào trong file khớp với sản phẩm trong hệ thống",
          errors,
        });
        return;
      }

      const result = await saveCostPlan(plan, ownerId);
      console.log(
        `[cost-import] chủ shop ${ownerId}: file ${rows.length} dòng, khớp ${plan.matchedRows}, ghi ${result.updated} ô, vá ${result.backfilled} dòng đơn, ${errors.length} lỗi, ${Date.now() - importStartedAt} ms`
      );

      res.json({
        updated: result.updated,
        backfilledOrderLines: result.backfilled,
        totalRows: rows.length,
        errors,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================
// THẺ "TỔNG GIÁ TRỊ SẢN PHẨM" — BÓC KHẤU TRỪ SÀN: hàm thuần đã dời sang
// lib/cash-flow-totals.ts (30/09/2026, cùng bộ tổng CashFlowTotals đọc từ sổ
// cái). Re-export để test và nơi import cũ không đổi.
// ============================================================
export { computeGrossDeductions };

/**
 * Bộ tổng của Báo cáo dòng tiền từ sổ cái đơn: tính nốt dòng bẩn trong phạm vi
 * (tối đa 500 đơn ≈ vài giây) rồi SUM trong database — RAM không kéo đơn, không
 * có phanh 20.000. Dòng bẩn còn dư → ledgerPending. `truncated` luôn false (giữ
 * trường cho giao diện; test DB so với cashFlowTotalsFromRows trên đơn gốc).
 */
export async function loadCashFlowTotals(
  scope: ChannelScope,
  range: DateRangeFilter | undefined
): Promise<{ totals: CashFlowTotals; truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
  // Chuỗi ngày chỉ cần 14 ngày gần nhất (biểu đồ) — không kéo cả năm về.
  const byDaySince = toBusinessDateKey(
    new Date(businessDayStart(new Date()).getTime() - 13 * 86_400_000)
  );
  const [summary, breakdown] = await Promise.all([
    ledgerSummary(scope, range),
    ledgerCashFlowBreakdown(scope, range, { byDaySince }),
  ]);
  return {
    totals: cashFlowTotalsFromLedger(summary, breakdown),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

// GET /api/finance/analytics — 3 chỉ số chính + chuỗi Doanh thu vs Tổng chi phí theo ngày.
// Mọi số tiền trả về là SỐ ĐẦY ĐỦ (không viết tắt).
router.get("/analytics", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;

    const range = parseDateRange(req.query);
    const scope = channelScope(req);

    // THU/CHI VẬN HÀNH NHẬP TAY — luật lọc theo sàn/gian dùng chung với Tổng
    // quan (lib/channel-filter.ts manualTxnScope — xem chú thích ở đó).
    const manualTxnScope = manualTxnScopeOf(req, scope);

    // NGUỒN SỐ: sổ cái đơn (SUM trong database — docs/SO-CAI-DON.md). Cùng tập
    // đơn + cùng công thức với trang Lãi/Lỗ Thực Hiện (tab "Tất cả", đọc ĐỦ kỳ).
    const [{ totals, truncated, ledgerPending }, offOrder, taxCfg, counter] = await Promise.all([
      loadCashFlowTotals(scope, range),
      // CHI PHÍ NGOÀI ĐƠN — quảng cáo sàn (AdSpend) + thu/chi vận hành nhập tay
      // (services/off-order-costs.ts). Tổng quan Lợi nhuận của trang Lãi/Lỗ đọc
      // cùng hàm này nên cầu nối "Lãi đơn hàng → Lợi nhuận ròng" không lệch trang này.
      loadOffOrderCostInputs({ ownerId, scope, manualTxnScope, range }),
      // Cấu hình thuế của shop (trang "Thuế bổ sung") — dùng ở khối THUẾ dưới cùng.
      getShopTaxConfig(ownerId),
      // BÁN TẠI QUẦY (03/12/2026, services/pos-cashflow.ts): phần khách còn nợ của hóa đơn quầy trong kỳ + tiền
      // thực vào quầy. null khi shop chưa bật quầy hoặc bộ lọc không gồm gian quầy → mọi số bên dưới y như cũ.
      loadPosCashflow(scope, range),
    ]);
    const { expenses, operatingIncomeTotal } = offOrder;
    // THẤT THU HÀNG MẤT/HỎNG (13/11/2026, lib/damaged-loss.ts) — kỳ ghi nhận là
    // NGÀY KHO BÁO HỎNG (20/11/2026). Đọc SAU bộ tổng để sổ đã được tính nốt dòng
    // bẩn của kỳ; chuỗi ngày 14 ngày như biểu đồ.
    const damaged = await ledgerDamagedLoss(scope, range, {
      byDaySince: toBusinessDateKey(
        new Date(businessDayStart(new Date()).getTime() - 13 * 86_400_000)
      ),
    });

    // ============================================================
    // VIEW TỔNG HỢP TỪ NGUỒN SỐ GỐC — mọi con số bên dưới CHỈ là SUM() các
    // trường của dòng computePnlRow: trang Lãi/Lỗ có đơn nào thì đây có đơn
    // đó, Lãi/Lỗ hiển thị số nào thì đây cộng đúng số đó. Không tính lại.
    // ============================================================
    const { active, settled, pending, cancelled, returning, delivered } = totals;
    // Nhóm đúng trục tab lọc bên Lãi/Lỗ: hủy / đang hoàn-trả (KHÔNG tính doanh
    // thu — anh Trung chốt 30/09/2026, lib/finance-definitions.ts) / tính doanh
    // thu / đã quyết toán / chờ quyết toán (= sàn chưa giải ngân: đang đi đường
    // HOẶC đã giao chưa đối soát, theo trục isSettled) / đã giao.

    // ===== DÒNG TIỀN TREO =====
    const settledPayout = settled.actualPayout; // đã về ví
    const pendingNetRevenue = pending.netRevenue; // chờ về

    // --- CỘT 1 & 2: TỔNG GIÁ TRỊ SẢN PHẨM, KHẤU TRỪ, DOANH THU THỰC TẾ ---
    // Hàm thuần computeGrossDeductionsFromTotals: Giá trị SP − Tổng khấu trừ =
    // Doanh thu (Σ platformRevenue = "Tổng tiền" sàn báo) khớp từng đồng mọi bộ lọc.
    const gd = computeGrossDeductionsFromTotals(active);
    const { grossValue, totalDeduction, actualRevenueTotal } = gd;
    // Thuế sàn TMĐT tách THẬT (đơn quyết toán) / ƯỚC TÍNH (đơn chờ) cho khối Thuế.
    const platformTaxActual = settled.platformTax;
    const platformTaxEstimated = pending.platformTax;
    const platformTaxTotal = platformTaxActual + platformTaxEstimated;
    const settledActualRevenue = settled.platformRevenue;
    // Hóa đơn quầy bán NỢ nằm trong nhóm "đã quyết toán" với đủ giá trị đơn → tách phần khách chưa trả ra dòng
    // riêng "Khách còn nợ". CHỈ tách dòng của thẻ Doanh thu: tổng doanh thu, lợi nhuận, thuế không đổi một đồng.
    const revenueSplit = splitSettledRevenue(settledActualRevenue, counter?.outstanding.amount ?? 0);
    const pendingActualRevenue = pending.platformRevenue;
    const cancelledValue = cancelled.revenueGross;
    const cancelRate = pct(cancelled.count, totals.orderCount);
    const returningValue = returning.revenueGross;
    const returningRate = pct(returning.count, totals.orderCount);

    // --- CỘT 3: CHI PHÍ (giá vốn + chi phí vận hành nhập tay + thuế bổ sung).
    // KHÔNG còn dòng Phí sàn/Thuế sàn (đã cấn trừ trong Doanh thu, giữ lại là
    // trừ trùng — chốt chủ shop 31/07; chi tiết phí vẫn xem ở thẻ Tổng giá
    // trị SP + bảng Lãi/Lỗ). ---
    // Giá vốn hàng kho đã báo hỏng nằm ở dòng riêng "Thất thu hàng mất/hỏng" (ghi
    // ở kỳ báo hỏng) → tách phần đang lẫn trong giá vốn đơn tính doanh thu tạo
    // trong kỳ này để cả đời đơn không bị cộng hai lần.
    const cogsAll = active.costSnapshot - damaged.inActive;
    const damagedLossTotal = damaged.total;
    // Chi phí cố định/biến đổi CHỈ là khoản NHẬP TAY từ Thu chi vận hành (đã
    // qua luật lọc manualTxnScope) — tuyệt đối không gom phí sàn vào đây.
    const variableExpenseTotal = expenses
      .filter((e) => e.type === ExpenseType.VARIABLE)
      .reduce((s, e) => s + Number(e.amount), 0);
    const fixedExpenseTotal = expenses
      .filter((e) => e.type === ExpenseType.FIXED)
      .reduce((s, e) => s + Number(e.amount), 0);
    // + Chi phí quảng cáo sàn (AdSpend — sync tự động, tách khỏi khoản nhập
    // tay). Gian bị sàn thu tiền quảng cáo ngay trong đơn (TikTok GMV Max, Shopee
    // nạp ví quảng cáo — đã nằm trong cột Khấu trừ) thì chỉ cộng phần AdSpend vượt
    // khoản đó — không trừ hai lần (lib/finance-definitions.ts adsChargedInOrder).
    const adsSpend = offOrder.adsSummary(totals.adsChargedByChannelId, taxCfg.adsVat);
    const adsSpendTotal = adsSpend.total;
    const adsByDay = adsSpend.byDay;
    // + THUẾ GTGT sàn cộng thêm lúc nạp tiền quảng cáo (26/11/2026, config/ads-vat.ts) — dòng
    // riêng ngay dưới Ads để dòng Ads vẫn khớp số Seller Center; 0 khi shop tắt.
    const adsVatTotal = adsSpend.vat;
    const adsVatByDay = adsSpend.vatByDay;
    const totalCostColumn =
      cogsAll +
      damagedLossTotal +
      variableExpenseTotal +
      fixedExpenseTotal +
      adsSpendTotal +
      adsVatTotal;

    // BÓC CHI TIẾT TỪNG KHOẢN CHI PHÍ (anh Trung 22/08 — donut Cơ cấu chi phí
    // trên app cần "chi tiết các loại"): giá vốn + Ads bóc theo SÀN, chi phí
    // nhập tay bóc theo DANH MỤC; percent tính trên CHÍNH khoản cha đó.
    const CHANNEL_VI: Record<string, string> = {
      SHOPEE: "Shopee",
      LAZADA: "Lazada",
      TIKTOK: "TikTok",
      OFFLINE: "Cửa hàng",
    };
    const EXPENSE_CATEGORY_VI: Record<string, string> = {
      RENT: "Mặt bằng",
      SALARY: "Lương nhân viên",
      PACKAGING: "Đóng gói",
      ADS: "Quảng cáo (nhập tay)",
      OTHER: "Khác",
    };
    const sumInto = (m: Map<string, number>, k: string, v: number) =>
      m.set(k, (m.get(k) ?? 0) + v);
    const breakdownOf = (
      sums: Map<string, number>,
      labelOf: (k: string) => string,
      parentTotal: number
    ) =>
      [...sums.entries()]
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => ({
          key: k,
          label: labelOf(k),
          amount: v,
          percent: pct(v, parentTotal),
        }));
    const cogsByChannel = new Map(totals.cogsByChannelName);
    for (const [ch, v] of damaged.inActiveByChannelName) {
      cogsByChannel.set(ch, (cogsByChannel.get(ch) ?? 0) - v);
    }
    const adsByChannel = adsSpend.byChannel;
    const variableByCategory = new Map<string, number>();
    const fixedByCategory = new Map<string, number>();
    for (const e of expenses) {
      sumInto(
        e.type === ExpenseType.FIXED ? fixedByCategory : variableByCategory,
        e.category,
        Number(e.amount)
      );
    }
    const channelLabelOf = (k: string) => CHANNEL_VI[k] ?? k;
    const categoryLabelOf = (k: string) => EXPENSE_CATEGORY_VI[k] ?? k;

    // --- CỘT 4: LỢI NHUẬN ---
    // Thực tế = Σ cột "Lãi sau thuế" (profitAfterTax) của đơn ĐÃ QUYẾT TOÁN
    // trên Lãi/Lỗ − chi phí vận hành nhập tay. KHÔNG gồm THU vận hành (tách
    // dòng riêng), không trừ phí sàn lần nữa (netRevenue đã trừ).
    // ĐƠN CHƯA CÓ GIÁ VỐN tính như giá vốn 0 (anh Trung chốt 02/11/2026, áp 04/11 —
    // lib/finance-definitions.ts; 30/09 → 04/11 bị loại). Đẳng thức: Doanh thu −
    // Chi phí + Thu khác − Thuế dự phòng = LN ròng. Số đơn vẫn trả để UI nhắc nhập.
    const missingCost = missingCostApiSummary(active.missingCostCount);
    // Thất thu hàng mất/hỏng: phần đã nằm trong profitAfterTax của đơn tính doanh
    // thu tạo trong kỳ không trừ lại; chỉ trừ thêm `outside` = thất thu của kỳ −
    // phần đó (âm được khi đơn tạo trong kỳ nhưng báo hỏng ở kỳ khác) — đẳng thức
    // Doanh thu − Chi phí + Thu khác vẫn đóng.
    const actualProfit =
      settled.profitAfterTax -
      variableExpenseTotal -
      fixedExpenseTotal -
      adsSpendTotal -
      adsVatTotal -
      damaged.outside;
    // Dự kiến = Σ cột "Lãi sau thuế" (profitAfterTax) của đơn chờ quyết toán.
    // Nhóm này CHƯA bị trừ phí/thuế nào (bucket = 0, chờ đối soát) — cột Chi
    // phí cũng không chứa khoản ước tính nào của nhóm.
    const expectedProfit = pending.profitAfterTax;
    // TỔNG LỢI NHUẬN TẠM TÍNH = Thực tế + Dự kiến + THU vận hành khác (chốt
    // chủ shop 31/07 chiều: khoản thu nhập tay PHẢI cộng vào tổng lợi nhuận —
    // dời từ cuối cột Doanh thu về lại cột Lợi nhuận làm dòng thứ 3). Đẳng
    // thức thác nước thành: thẻ Lợi nhuận = Doanh thu − Chi phí + Thu khác.
    // Một phép tính cho cả trang này lẫn cầu nối của Tổng quan Lợi nhuận
    // (lib/net-profit.ts cashFlowNetProfit): thuế bổ sung tính trên LN trước thuế.
    const netBridge = cashFlowNetProfit({
      orderProfit: settled.profitAfterTax + pending.profitAfterTax,
      adsSpend: adsSpendTotal + adsVatTotal,
      operatingExpense: variableExpenseTotal + fixedExpenseTotal,
      operatingIncome: operatingIncomeTotal,
      damagedLossOutside: damaged.outside,
      additionalTaxOf: (p) => additionalTaxOn({ grossRevenue: grossValue, profit: p }, taxCfg),
    });
    const provisionalProfit = netBridge.provisionalProfit;

    // Tổng doanh thu + tổng giá vốn + tổng phí sàn (đơn Đã giao) — cùng các
    // trường dòng Lãi/Lỗ: doanh thu gốc, giá vốn snapshot, 3 bucket phí sàn + affiliate.
    const totalRevenue = delivered.revenueGross;
    const totalCost = delivered.costSnapshot;
    const totalPlatformFee = delivered.platformFee;

    // ===== CHUỖI NGÀY cho biểu đồ — PHẢI khớp định nghĩa các thẻ phía trên =====
    // Trước đây chuỗi chỉ cộng đơn ĐÃ GIAO nên 3–7 ngày gần nhất luôn tụt về 0
    // (đơn mới còn đang đi đường) — chủ shop nhìn tưởng doanh thu sập (bug anh
    // Trung báo 08/08). Sửa theo đúng phạm vi trang:
    //   Doanh thu/ngày = Σ platformRevenue của đơn PHÁT SINH trong ngày (Đã
    //     giao + Đang giao, trừ hủy) — cùng nguồn với thẻ DOANH THU (cột 2).
    //   Chi phí/ngày  = giá vốn đơn phát sinh + quảng cáo AdSpend + chi phí
    //     vận hành nhập tay — đúng cơ cấu cột CHI PHÍ (cột 3). KHÔNG cộng phí
    //     sàn: phí sàn là khấu trừ của Doanh thu (chốt 31/07), cộng vào chi
    //     phí là trừ trùng.
    const revenueByDay = totals.revenueByDay;
    const cogsByDay = totals.cogsByDay;
    // Lợi nhuận gộp = Doanh thu − Giá vốn (giữ nguyên chuẩn kế toán)
    const grossProfit = totalRevenue - totalCost;

    // Chi phí vận hành: tổng + phân rã cố định/biến đổi + theo ngày chi
    let totalOperatingExpense = 0;
    let fixedExpense = 0;
    let variableExpense = 0;
    const expenseByDay = new Map<string, number>();
    for (const e of expenses) {
      const amt = Number(e.amount);
      totalOperatingExpense += amt;
      if (e.type === ExpenseType.FIXED) fixedExpense += amt;
      else variableExpense += amt;
      const key = toBusinessDateKey(e.expenseDate);
      expenseByDay.set(key, (expenseByDay.get(key) ?? 0) + amt);
    }

    // Lợi nhuận thuần = Lợi nhuận gộp − Phí sàn − Chi phí vận hành
    const netProfit = grossProfit - totalPlatformFee - totalOperatingExpense;

    // ============================================================
    // THUẾ (module Hóa đơn & Thuế) — đọc cấu hình trang "Thuế bổ sung"
    // qua tax-config.ts, cùng công thức với /api/tax/report.
    // (Thuế sàn TMĐT platformTaxActual/Estimated/Total đã tính ở CỘT 1 —
    // từ 31/07 là dòng khấu trừ của thẻ Tổng giá trị SP.)
    // ============================================================
    // Thuế bổ sung: cơ sở tính theo cấu hình (lợi nhuận tạm tính / doanh thu).
    const additionalTax = netBridge.additionalTax;

    // LỢI NHUẬN RÒNG SAU THUẾ = Tổng lợi nhuận tạm tính − Thuế bổ sung dự
    // phòng. KHÔNG trừ thuế sàn nữa: thuế THẬT đã nằm sẵn trong actualPayout
    // (tức trong provisionalProfit) — trừ thêm là trừ trùng.
    // Cơ sở tính thuế là LN TRƯỚC thuế (provisionalProfit) — không lấy số sau
    // thuế kẻo thành công thức vòng lặp.
    const netProfitAfterTax = netBridge.netProfit;

    // Từ 07/08 (chốt nghiệp vụ kế toán): thuế bổ sung KHÔNG nằm trong cột
    // CHI PHÍ nữa — thuế thu nhập không phải chi phí vận hành, để chung làm
    // méo cơ cấu (có kỳ thuế chiếm >90% "chi phí"). Nó thành DÒNG KHẤU TRỪ
    // cuối cột Lợi nhuận: LN trước thuế − Thuế dự phòng = LN ròng (chuẩn P&L).

    // Chuỗi 14 ngày: Doanh thu vs Tổng chi phí — mốc "hôm nay" và nhãn ngày
    // đều theo GIỜ VN. Thành phần từng ngày xem chú thích khối CHUỖI NGÀY trên.
    const days = 14;
    const todayStart = businessDayStart(new Date());
    const series: { date: string; label: string; revenue: number; cost: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const key = toBusinessDateKey(new Date(todayStart.getTime() - i * 86_400_000));
      series.push({
        date: key,
        label: dateKeyLabel(key),
        revenue: revenueByDay.get(key) ?? 0,
        cost:
          (cogsByDay.get(key) ?? 0) +
          (damaged.outsideByDay.get(key) ?? 0) +
          (expenseByDay.get(key) ?? 0) +
          (adsByDay.get(key) ?? 0) +
          (adsVatByDay.get(key) ?? 0),
      });
    }

    res.json({
      truncated, // luôn false từ 14/10/2026 — giữ trường cho giao diện
      ledgerPending, // đơn trong kỳ còn chờ sổ cái tính lại
      deliveredOrderCount: delivered.count,
      totalRevenue,
      totalCost,
      totalPlatformFee,
      // Dòng tiền treo
      pendingPayout: pendingNetRevenue, // doanh thu chờ sàn đối soát (CHƯA trừ phí — không ước tính)
      settledPayout, // tiền thực tế đã quyết toán về ví
      pendingOrderCount: pending.count,
      settledOrderCount: settled.count,
      // Tiền thực vào quầy trong kỳ + khách đang nợ lúc này — dải "Bán tại quầy" của trang; null = không hiện.
      counter: counter
        ? {
            cash: counter.received.cash,
            transfer: counter.received.transfer,
            collected: counter.received.collected,
            receivableNow: counter.receivable.total,
            owingCount: counter.receivable.customers,
          }
        : null,

      // ===== BÓC TÁCH DÒNG TIỀN 4 CỘT =====
      breakdown: {
        // Cột 1 — Tổng giá trị sản phẩm
        gross: {
          total: grossValue,
          orderCount: active.count,
          items: gd.items,
          totalDeduction,
        },

        // Cột 2 — DOANH THU THỰC TẾ theo trạng thái (Σ platformRevenue =
        // "Tổng tiền" sàn báo — từ 31/07 chính là cột "Doanh thu trên sàn"
        // của bảng Lãi/Lỗ; = Giá trị sản phẩm − Tổng khấu trừ của thẻ 1)
        revenue: {
          total: actualRevenueTotal,
          items: [
            {
              key: "completed",
              label: "Hoàn thành",
              hint: "Tiền các đơn sàn đã đối soát xong và trả về ví — số thật, đã trừ hết phí.",
              amount: revenueSplit.completed,
              percent: pct(revenueSplit.completed, actualRevenueTotal),
              count: settled.count,
            },
            // Chỉ có khi shop bán nợ tại quầy và còn hóa đơn chưa thu đủ. `count` = số hóa đơn còn nợ (các hóa
            // đơn này vẫn được đếm ở "Hoàn thành" vì phần đã trả của chúng nằm ở đó).
            ...(revenueSplit.customerDebt > 0
              ? [
                  {
                    key: "customerDebt",
                    label: "Khách còn nợ",
                    hint: "Phần chưa thu của các hóa đơn bán nợ tại quầy lập trong kỳ — đã tính vào doanh thu nhưng tiền chưa về. Khách trả tới đâu, số này chuyển sang Hoàn thành tới đó. Thu nợ ở mục Công nợ.",
                    amount: revenueSplit.customerDebt,
                    percent: pct(revenueSplit.customerDebt, actualRevenueTotal),
                    count: counter?.outstanding.count ?? 0,
                  },
                ]
              : []),
            {
              key: "pending",
              label: "Chờ xử lý",
              hint: "Tiền các đơn đang chờ sàn đối soát — tạm tính, chưa trừ phí sàn.",
              amount: pendingActualRevenue,
              percent: pct(pendingActualRevenue, actualRevenueTotal),
              count: pending.count,
            },
            {
              key: "cancelled",
              label: "Đã hủy",
              hint: "Tổng giá trị đơn bị hủy hoặc bom hàng — không tính vào doanh thu.",
              amount: cancelledValue,
              percent: cancelRate,
              count: cancelled.count,
            },
            {
              key: "returning",
              label: "Đang hoàn/trả",
              hint: "Tổng giá trị đơn đang hoàn/trả chưa xử lý xong — không tính vào doanh thu. Xử lý xong (nhập kho hoặc chốt khiếu nại) đơn mới quay lại báo cáo, tiền hoàn nằm ở dòng Tiền hoàn trả khách.",
              amount: returningValue,
              percent: returningRate,
              count: returning.count,
            },
            // (Khoản THU vận hành nhập tay đã dời về cột Lợi nhuận — dòng thứ
            // 3, CỘNG vào tổng lợi nhuận tạm tính; chốt chủ shop 31/07 chiều.)
          ],
        },

        // Cột 3 — Chi phí = giá vốn + vận hành nhập tay (thuần chi phí VẬN
        // HÀNH). Phí sàn & Thuế sàn KHÔNG ở đây (chốt 31/07): đã bị sàn cấn
        // trừ TRƯỚC KHI ra thẻ Doanh thu. Thuế bổ sung dự phòng cũng KHÔNG ở
        // đây (chốt 07/08) — nó là dòng khấu trừ của cột Lợi nhuận.
        costs: {
          total: totalCostColumn,
          items: [
            {
              key: "cogs",
              label: "Giá vốn sản phẩm",
              hint: "Tiền vốn nhập hàng của các đơn trong kỳ (theo giá vốn đã cấu hình cho từng sản phẩm).",
              amount: cogsAll,
              percent: pct(cogsAll, totalCostColumn),
              items: breakdownOf(cogsByChannel, channelLabelOf, cogsAll),
            },
            {
              key: "adsSpend",
              label: "Chi phí quảng cáo sàn (Ads)",
              // Ghi chú phụ (gian TikTok chưa nối…) = gạch đầu dòng ngắn trong tooltip,
              // không nhắc trong thẻ (anh Trung 26/09).
              hint: [
                "Tiền quảng cáo đã tiêu trên sàn theo ngày, hệ thống tự lấy về, không cần nhập tay.",
                ...adsSpend.notes.map((n) => `• ${n}`),
              ].join("\n"),
              amount: adsSpendTotal,
              percent: pct(adsSpendTotal, totalCostColumn),
              items: breakdownOf(adsByChannel, channelLabelOf, adsSpendTotal),
            },
            // Thuế GTGT quảng cáo — chỉ hiện khi có số (shop không chạy quảng cáo / đã tắt thì ẩn).
            ...(adsVatTotal > 0
              ? [
                  {
                    key: "adsVat",
                    label: "Thuế GTGT quảng cáo",
                    hint: [
                      `Thuế sàn cộng thêm khi bạn nạp tiền quảng cáo (${adsSpend.vatRateLabel}). Hubsell ước theo chi phí quảng cáo sàn báo × thuế suất.`,
                      "• Phần quảng cáo sàn trừ thẳng trong đơn đã gồm thuế, không cộng lại ở đây",
                      "• Tắt hoặc đổi mức từng sàn ở Hóa đơn & Thuế › Thuế bổ sung",
                    ].join("\n"),
                    amount: adsVatTotal,
                    percent: pct(adsVatTotal, totalCostColumn),
                    items: breakdownOf(adsSpend.vatByChannel, channelLabelOf, adsVatTotal),
                  },
                ]
              : []),
            {
              key: "variable",
              label: "Chi phí biến đổi",
              hint: "Chi phí phát sinh theo đơn bạn nhập ở Thu chi vận hành (đóng gói, book KOC…).",
              amount: variableExpenseTotal,
              percent: pct(variableExpenseTotal, totalCostColumn),
              items: breakdownOf(variableByCategory, categoryLabelOf, variableExpenseTotal),
            },
            {
              key: "fixed",
              label: "Chi phí cố định",
              hint: "Chi phí hằng tháng bạn nhập ở Thu chi vận hành (mặt bằng, lương nhân sự…).",
              amount: fixedExpenseTotal,
              percent: pct(fixedExpenseTotal, totalCostColumn),
              items: breakdownOf(fixedByCategory, categoryLabelOf, fixedExpenseTotal),
            },
            // Dòng CUỐI cột (anh Trung 13/11: "chuyển thất thu xuống dưới cùng"); chỉ
            // hiện khi có phát sinh — đa số shop không có đơn báo hỏng.
            ...(damagedLossTotal > 0
              ? [
                  {
                    key: "damagedLoss",
                    label: DAMAGED_LOSS_LABEL,
                    hint: DAMAGED_LOSS_HINT,
                    amount: damagedLossTotal,
                    percent: pct(damagedLossTotal, totalCostColumn),
                  },
                ]
              : []),
          ],
        },

        // Cột 4 — TỔNG LỢI NHUẬN TẠM TÍNH = Thực tế + Dự kiến + Thu vận hành
        // khác (dòng 3 — chốt chủ shop 31/07 chiều: khoản thu nhập tay phải
        // CỘNG vào tổng; trước đó nằm tham khảo cuối cột Doanh thu).
        //
        // Từ 07/08 (chuẩn P&L kế toán): 3 dòng trên = LN TRƯỚC thuế; dòng 4
        // "Thuế bổ sung dự phòng" amount ÂM (colorBySign của FE tự render
        // "− đỏ") → tổng thẻ = Σ items = LN RÒNG sau thuế dự phòng. Đẳng thức
        // thác nước: Doanh thu − Chi phí + Thu khác − Thuế dự phòng = LN ròng.
        profit: {
          total: netProfitAfterTax,
          // Đơn chưa có giá vốn: đang tính với giá vốn 0 — UI ghi rõ số đơn để nhắc nhập.
          missingCost,
          items: [
            // % ở đây là BIÊN LỢI NHUẬN (lãi / dòng tiền tương ứng),
            // không phải tỷ trọng — vì tổng lợi nhuận có thể âm.
            {
              key: "actual",
              label: "Lợi nhuận thực tế",
              hint: "Lãi của các đơn sàn đã đối soát xong — đã trừ đủ phí sàn, giá vốn và chi phí vận hành.",
              amount: actualProfit,
              percent: pct(actualProfit, settledActualRevenue),
            },
            {
              key: "expected",
              label: "Lợi nhuận dự kiến",
              hint: "Lãi tạm tính của đơn chưa đối soát — chưa trừ phí sàn nên số cuối có thể thấp hơn một chút.",
              amount: expectedProfit,
              percent: pct(expectedProfit, pendingActualRevenue),
            },
            {
              key: "operatingIncome",
              label: "Thu nhập vận hành khác",
              hint: "Khoản thu ngoài đơn hàng (đền bù, thưởng, hoàn tiền…) bạn nhập ở Thu chi vận hành.",
              amount: operatingIncomeTotal,
              percent: pct(operatingIncomeTotal, actualRevenueTotal),
            },
            // Dòng khấu trừ thuế (amount ÂM): trích lập dự phòng thuế thu
            // nhập — đứng DƯỚI lợi nhuận trước thuế theo chuẩn P&L, không
            // phải chi phí vận hành. % = tỷ lệ ăn vào LN trước thuế. Shop
            // chưa cấu hình % (thuế = 0) thì ẨN dòng cho gọn — thẻ về đúng
            // 3 dòng như trước, tổng không đổi.
            ...(additionalTax > 0
              ? [
                  {
                    key: "additionalTax",
                    label: "Thuế bổ sung dự phòng",
                    // KHÔNG nêu con số % trong câu (mỗi shop cài một mức khác
                    // nhau) — tỷ lệ thật đã hiện ở dòng note ngay dưới số tiền.
                    hint:
                      "Trích một phần " +
                      (taxCfg.calculationBase === "REVENUE"
                        ? "doanh thu"
                        : "lợi nhuận") +
                      " theo mức % bạn cài đặt để dành nộp thuế — chỉnh ở Hóa đơn & Thuế → Thuế bổ sung.",
                    amount: -additionalTax,
                    percent: pct(additionalTax, provisionalProfit),
                  },
                ]
              : []),
          ],
        },
      },

      grossProfit,
      totalOperatingExpense,
      fixedExpense,
      variableExpense,
      netProfit,

      // ===== THUẾ (từ cấu hình trang "Thuế bổ sung") =====
      taxes: {
        calculationBase: taxCfg.calculationBase,
        platformTaxPercent: PLATFORM_TAX_RATE * 100,
        customTaxPercent: taxCfg.customTaxRate * 100,
        filterPeriod: taxCfg.filterPeriod,
        platformTaxActual, // sàn ĐÃ trích — chỉ để đối soát, đã nằm trong actualPayout
        platformTaxEstimated, // luôn 0 từ 30/07 (không ước thuế đơn chờ) — giữ field cho FE cũ
        platformTaxTotal,
        additionalTax,
        netProfitAfterTax,
      },
      series,
      // Từ 30/07: thu/chi vận hành đã LỌC theo sàn/gian (manualTxnScope) nên
      // không còn cảnh "lọc gian nhưng chi phí của cả shop" — giữ field để
      // tương thích ngược, luôn false.
      operatingExpenseIsShopWide: false,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
