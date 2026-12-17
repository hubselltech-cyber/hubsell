import { Router } from "express";
import {
  InvoiceLogStatus,
  ShippingStatus,
  TaxCalculationBase,
  TaxFilterPeriod,
  type Prisma,
} from "@prisma/client";

import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { channelScope, readChannelId, readChannelName, type ChannelScope } from "../lib/channel-filter";
import { parseDateRange, toBusinessDateKey, type DateRangeFilter } from "../lib/date-range";
import type { TaxReportTotals } from "../lib/tax-totals";
import { missingCostApiSummary } from "../lib/finance-definitions";
import { ensureLedgerFresh, ledgerTaxReportTotals } from "../services/order-ledger";
import {
  decideScopeFromPlatformReturn,
  PLATFORM_RETURN_DONE_STATUSES,
  type AdjustmentScope,
} from "../integrations/invoice/adjust-order";
import {
  autoRetryExhausted,
  maxAutoIssueAttempts,
  normalizeAutoIssueTrigger,
} from "../integrations/invoice/auto-issue-policy";
import { decryptInvoiceConfig } from "../integrations/invoice/config-secrets";
import { draftSignUrl, isSignOverdue } from "../integrations/invoice/draft-signing";
import { usesWebDraft } from "../integrations/invoice/misa-invoiceweb";
import { getInvoiceProvider } from "../integrations/invoice/index";
import { runInvoiceCqtFollowOnce } from "../workers/invoice-cqt-follow";
import { invoiceSingleWaitMs } from "../lib/queue-config";
import {
  acceptBulkIssue,
  awaitRequest,
  BULK_MAX_ORDERS,
  cancelBatch,
  encodeAdjustScope,
  findActiveBatchId,
  getBatchProgress,
  openIssueRequestCodes,
  REQUEST_KIND_ADJUST,
  REQUEST_KIND_ISSUE,
  submitSingleRequest,
} from "../services/invoice-requests";
import {
  downloadInvoiceFiles,
  type StandardInvoiceConfig,
} from "../integrations/invoice/misa-einvoice";
import { isTaxPilotUser, MISA_SANDBOX_TAX_CODE } from "../services/tax-pilot";
import { buildTaxDeclaration, parseDeclarationPeriod } from "../services/tax-declaration";
import { buildRevenueBook, rangeDays, REVENUE_BOOK_MAX_DAYS } from "../services/tax-revenue-book";
import {
  ADS_VAT_PLATFORMS,
  adsVatRate,
  isAdsVatPlatform,
  nextAdsVatChange,
  type AdsVatSettings,
} from "../config/ads-vat";
// NGUỒN SỐ GỐC dùng chung (SSOT) — doanh thu/khấu trừ/giá vốn của đơn đều
// bóc qua computePnlRow, không tự cộng totalAmount − phí riêng nữa. Từ
// 30/09/2026 đọc kết quả đó từ SỔ CÁI ĐƠN (đường cũ kéo đơn đã gỡ 14/10/2026).
import {
  additionalTaxOn,
  adsVatColumns,
  adsVatSettingsOf,
  getShopTaxConfig,
  PLATFORM_TAX_RATE,
  platformTaxOn,
} from "../config/tax-config";

/**
 * MODULE HÓA ĐƠN & THUẾ — cấu hình "Thuế bổ sung" + báo cáo đối soát thuế.
 *
 *   GET /settings — cấu hình thuế của shop (mặc định khi chưa lưu lần nào).
 *   PUT /settings — lưu % thuế bổ sung, cơ sở tính (lợi nhuận/doanh thu), kỳ áp dụng.
 *   PUT /settings/ads-vat — công tắc + mức % thuế GTGT quảng cáo của MỘT sàn.
 *   GET /report   — tổng hợp thuế sàn trích hộ + thuế bổ sung ước tính theo
 *                   khoảng ngày, kèm nhật ký hóa đơn điện tử (InvoiceLog).
 *
 * % thuế đi qua API ở dạng PHẦN TRĂM (1.5 = 1.5%) cho khớp ô nhập của UI;
 * trong DB lưu phân số (0.015) như Channel.feeRate — chuyển đổi tại đây.
 * Thuế sàn 1.5% là hằng số luật (PLATFORM_TAX_RATE) — chỉ trả về để hiển thị,
 * không có API sửa.
 */

const router = Router();

/**
 * ĐƠN QUÁ HẠN LẬP HÓA ĐƠN (03/09): đơn giao xong quá mốc này mà chưa có hóa
 * đơn thì cắm cờ đỏ ở hàng chờ + đếm vào thẻ "Sót/Quá hạn" của báo cáo.
 * CĂN CỨ (soát lại 19/09): Điều 9 NĐ 254/2026 — bán hàng hóa lập hóa đơn TẠI
 * thời điểm chuyển giao quyền sở hữu (= giao thành công), KHÔNG có hạn ân cho
 * bán nội địa; "chậm nhất ngày làm việc tiếp theo" chỉ áp cho hàng XUẤT KHẨU
 * (ghi chú 03/09 viện nhầm). 48h vì thế là NGƯỠNG NHẮC NỘI BỘ tùy ý — đủ rộng
 * để trạng thái giao của sàn kịp về và worker 15 phút kịp chạy vài lượt — chứ
 * không phải hạn luật cho phép.
 */
export const INVOICE_OVERDUE_MS = 48 * 60 * 60 * 1000;

/**
 * Cửa sổ lọc nhật ký theo KỲ KÊ KHAI = ngày LẬP hóa đơn (issuedAt); bản ghi
 * chưa lập (PENDING/FAILED không có issuedAt) rơi về ngày tạo. Trước 03/09
 * lọc theo createdAt — tờ điều chỉnh lập tháng sau bị tính vào tháng trước.
 */
function logPeriodWhere(range: ReturnType<typeof parseDateRange>) {
  if (!range) return {};
  return { OR: [{ issuedAt: range }, { issuedAt: null, createdAt: range }] };
}

/** Chỉ hóa đơn ĐÃ lập trong kỳ (cho aggregate ISSUED). */
function issuedInRange(range: ReturnType<typeof parseDateRange>) {
  return range ? { issuedAt: range } : {};
}

/** Loại tờ bị CQT TỪ CHỐI khỏi mọi tổng — chưa hợp lệ tới khi gửi lại. */
const NOT_CQT_REJECTED = {
  OR: [{ cqtStatus: null }, { cqtStatus: { not: "REJECTED" } }],
};

/**
 * LỌC NHẬT KÝ HÓA ĐƠN THEO SÀN / GIAN (14/12/2026). Nhật ký không có cột gian —
 * gian nằm ở đơn gốc. Khi người xem có lọc (?channelName / ?channelId) hoặc là
 * nhân viên bị giới hạn gian: tra trước danh sách gian trong phạm vi (bảng gian
 * rất nhỏ) rồi lọc nhật ký theo `order.channelId` — nhật ký luôn đi từ chỉ mục
 * chủ shop, đơn chỉ được tra theo khóa chính.
 * Không lọc gì → trả {} (giữ nguyên hành vi cũ, gồm cả tờ lập ngoài Hubsell
 * không gắn đơn). Có lọc → tờ không gắn đơn KHÔNG hiện vì không biết thuộc gian nào.
 */
async function invoiceChannelWhere(
  req: AuthRequest,
  scope: ChannelScope
): Promise<Prisma.InvoiceLogWhereInput> {
  const filtered = !!readChannelId(req) || !!readChannelName(req) || !!req.allowedChannelIds;
  if (!filtered) return {};
  const ids = (await prisma.channel.findMany({ where: scope, select: { id: true } })).map((c) => c.id);
  return { order: { channelId: { in: ids } } };
}

const CALCULATION_BASES = Object.values(TaxCalculationBase);
const FILTER_PERIODS = Object.values(TaxFilterPeriod);

/** Phân số → phần trăm, khử đuôi số thực (0.07 × 100 = 7.000000000000001). */
const toPercent = (rate: number) => Math.round(rate * 10_000) / 100;

/** Thuế GTGT quảng cáo theo từng sàn cho trang Thuế bổ sung: lựa chọn của shop + mức mặc định hôm nay. */
function serializeAdsVat(settings: AdsVatSettings) {
  const today = toBusinessDateKey(new Date());
  return ADS_VAT_PLATFORMS.map((platform) => {
    const { enabled, customRate } = settings[platform];
    const defaultRate = adsVatRate(platform, today);
    const next = nextAdsVatChange(platform, today);
    return {
      platform,
      enabled,
      ratePercent: toPercent(customRate ?? defaultRate),
      isCustom: customRate !== null,
      defaultPercent: toPercent(defaultRate),
      nextDefault: next ? { from: next.from, percent: toPercent(next.rate) } : null,
    };
  });
}

function serializeSettings(s: {
  customTaxRate: number;
  calculationBase: TaxCalculationBase;
  filterPeriod: TaxFilterPeriod;
  adsVat: AdsVatSettings;
}) {
  return {
    customTaxPercent: s.customTaxRate * 100,
    calculationBase: s.calculationBase,
    filterPeriod: s.filterPeriod,
    // Thuế GTGT quảng cáo sàn thu thêm, theo từng sàn (docs/TAI-CHINH-VAT-QUANG-CAO.md mục 10).
    adsVat: serializeAdsVat(s.adsVat),
    // Tab web mở từ trước 17/12/2026 chỉ biết một công tắc chung.
    adsVatAsCost: ADS_VAT_PLATFORMS.some((p) => s.adsVat[p].enabled),
    platformTaxPercent: PLATFORM_TAX_RATE * 100,
  };
}

// GET /api/tax/settings — cấu hình thuế hiện tại của shop.
router.get("/settings", async (req: AuthRequest, res, next) => {
  try {
    const cfg = await getShopTaxConfig(req.ownerId!);
    res.json({ settings: serializeSettings(cfg) });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tax/settings — lưu cấu hình.
// Body: { customTaxPercent, calculationBase, filterPeriod, adsVatAsCost? }
// adsVatAsCost: công tắc chung của tab web mở từ trước 17/12/2026 → gạt cả ba sàn; bỏ trống = giữ nguyên.
router.put("/settings", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const { customTaxPercent, calculationBase, filterPeriod, adsVatAsCost } = req.body ?? {};
    if (adsVatAsCost !== undefined && typeof adsVatAsCost !== "boolean") {
      res.status(400).json({ error: "Lựa chọn thuế GTGT quảng cáo không hợp lệ" });
      return;
    }

    if (!CALCULATION_BASES.includes(calculationBase)) {
      res.status(400).json({ error: "Cơ sở tính thuế không hợp lệ" });
      return;
    }
    if (!FILTER_PERIODS.includes(filterPeriod)) {
      res.status(400).json({ error: "Kỳ áp dụng không hợp lệ" });
      return;
    }
    const percent = Number(customTaxPercent);
    // Decimal(5,4) chứa tối đa 0.9999 → chặn 0–99.99%.
    if (!Number.isFinite(percent) || percent < 0 || percent > 99.99) {
      res
        .status(400)
        .json({ error: "% thuế bổ sung phải là số từ 0 đến 99.99" });
      return;
    }
    const adsVatOn =
      adsVatAsCost !== undefined
        ? { adsVatShopeeOn: adsVatAsCost, adsVatTiktokOn: adsVatAsCost, adsVatLazadaOn: adsVatAsCost }
        : {};
    // Làm tròn 2 chữ số phần trăm (= 4 chữ số phân số) khớp Decimal(5,4).
    const customTaxRate = Math.round(percent * 100) / 10000;

    const saved = await prisma.shopTaxSetting.upsert({
      where: { ownerId },
      create: {
        ownerId,
        customTaxRate,
        calculationBase,
        filterPeriod,
        ...adsVatOn,
      },
      update: {
        customTaxRate,
        calculationBase,
        filterPeriod,
        ...adsVatOn,
      },
    });

    res.json({
      settings: serializeSettings({
        customTaxRate: Number(saved.customTaxRate),
        calculationBase: saved.calculationBase,
        filterPeriod: saved.filterPeriod,
        adsVat: adsVatSettingsOf(saved),
      }),
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tax/settings/ads-vat — thuế GTGT quảng cáo của MỘT sàn.
// Body: { platform, enabled?, ratePercent? } — trường bỏ trống giữ nguyên. ratePercent = null, hoặc
// bằng đúng mức mặc định hôm nay → về mặc định: shop không chủ ý chọn mức khác thì vẫn tự đổi theo
// luật (Shopee 8 % hết hiệu lực 31/12/2026) thay vì bị ghim ở mức cũ.
router.put("/settings/ads-vat", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const { platform, enabled, ratePercent } = req.body ?? {};
    if (!isAdsVatPlatform(platform)) {
      res.status(400).json({ error: "Sàn không hợp lệ" });
      return;
    }
    if (enabled !== undefined && typeof enabled !== "boolean") {
      res.status(400).json({ error: "Lựa chọn thuế GTGT quảng cáo không hợp lệ" });
      return;
    }
    let rate: number | null | undefined = undefined;
    if (ratePercent === null) {
      rate = null;
    } else if (ratePercent !== undefined) {
      if (typeof ratePercent !== "number" || !Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 99.99) {
        res.status(400).json({ error: "% thuế quảng cáo phải là số từ 0 đến 99,99" });
        return;
      }
      const rounded = Math.round(ratePercent * 100) / 10_000;
      rate = rounded === adsVatRate(platform, toBusinessDateKey(new Date())) ? null : rounded;
    }

    const columns = adsVatColumns(platform, { enabled, rate });
    const saved = await prisma.shopTaxSetting.upsert({
      where: { ownerId },
      create: { ownerId, ...columns },
      update: columns,
    });
    res.json({ adsVat: serializeAdsVat(adsVatSettingsOf(saved)) });
  } catch (err) {
    next(err);
  }
});

/**
 * Tổng các đơn không hủy của kỳ cho khối thuế (lib/tax-totals.ts) từ sổ cái đơn:
 * một câu SELECT trong database, tính nốt dòng bẩn của kỳ trước. `truncated`
 * luôn false (giữ trường cho giao diện; test DB so với taxReportTotalsFromRows).
 */
export async function loadTaxReportTotals(
  scope: ChannelScope,
  range: DateRangeFilter | undefined
): Promise<{ totals: TaxReportTotals; truncated: boolean; ledgerPending: number }> {
  const fresh = await ensureLedgerFresh(scope, range, { maxInline: 500 });
  return {
    totals: await ledgerTaxReportTotals(scope, range),
    truncated: false,
    ledgerPending: fresh.dirty + fresh.staleVersion,
  };
}

// GET /api/tax/report?from&to — báo cáo đối soát thuế của kỳ đang lọc.
router.get("/report", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const range = parseDateRange(req.query);
    const scope = channelScope(req);

    // Phần HÓA ĐƠN của trang cũng theo bộ lọc sàn / gian (14/12/2026).
    const chan = await invoiceChannelWhere(req, scope);

    const [cfg, taxData, logs, invoiceCfg] = await Promise.all([
      getShopTaxConfig(ownerId),
      // Đơn KHÔNG HỦY trong kỳ — cùng tập đơn SSOT với mọi báo cáo tài chính.
      loadTaxReportTotals(scope, range),
      prisma.invoiceLog.findMany({
        where: { ownerId, ...logPeriodWhere(range), AND: [chan] },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          orderCode: true,
          provider: true,
          invoiceNo: true,
          invoiceSeries: true,
          transactionId: true, // mã tra cứu — nuôi nút Tải PDF + link tra cứu công khai
          status: true,
          cqtStatus: true, // trạng thái phía CQT do vòng hỏi invoice-cqt-follow kéo
          cqtCheckedAt: true,
          buyerName: true,
          buyerTaxCode: true,
          totalAmount: true,
          vatAmount: true,
          platformTaxWithheld: true,
          errorMessage: true,
          errorScope: true, // tầm lỗi của dòng FAILED (lát 7)
          orderErrorCount: true, // số lượt lỗi riêng đơn tính tới dòng này (lát 7)
          awaitingSignatureAt: true, // tờ nháp chờ chủ shop ký trên web NCC (lát T1 tenant)
          issuedAt: true,
          createdAt: true,
          adjustmentForLogId: true, // ≠ null = hóa đơn ĐIỀU CHỈNH (tiền âm)
          // Dữ liệu hoàn SÀN BÁO của đơn gốc — nuôi badge "Cần điều chỉnh" +
          // lựa chọn "Theo dữ liệu sàn" trong hộp điều chỉnh.
          order: {
            select: {
              platformReturnStatus: true,
              platformRefundAmount: true,
              items: { select: { returnedQuantity: true } },
            },
          },
        },
      }),
      // Thuế suất GTGT mặc định > 0 = shop khai là DOANH NGHIỆP khấu trừ →
      // sàn KHÔNG khấu trừ 1,5% (NĐ 252 chỉ áp hộ/cá nhân) → không ước tính.
      prisma.invoiceConfig.findFirst({
        where: { ownerId, channelId: null },
        select: { defaultVatRate: true },
      }),
    ]);
    const businessShop = (invoiceCfg?.defaultVatRate ?? 0) > 0;

    // ---- Thống kê HÓA ĐƠN của kỳ (24/08 khuya — anh Trung yêu cầu thẻ tổng
    // hợp xoay quanh hóa đơn thay vì toàn thuế sàn): tính bằng aggregate trên
    // TOÀN KỲ, không cộng từ 200 dòng đang hiển thị kẻo lệch khi kỳ dài.
    // Hóa đơn điều chỉnh mang TIỀN ÂM nên tổng gộp 2 nhóm = giá trị RÒNG.
    // 03/09: kỳ = NGÀY LẬP (issuedAt), tờ CQT từ chối KHÔNG vào tổng.
    const [
      issuedAgg,
      adjustedAgg,
      failedCount,
      cqtRejectedCount,
      cqtWaitingCount,
      cqtUncheckedCount,
      cancelledCount,
      awaitingSignatureCount,
    ] = await Promise.all([
      prisma.invoiceLog.aggregate({
        where: {
          ownerId,
          status: InvoiceLogStatus.ISSUED,
          adjustmentForLogId: null,
          AND: [issuedInRange(range), NOT_CQT_REJECTED, chan],
        },
        _count: true,
        _sum: { totalAmount: true, vatAmount: true },
      }),
      prisma.invoiceLog.aggregate({
        where: {
          ownerId,
          status: InvoiceLogStatus.ISSUED,
          adjustmentForLogId: { not: null },
          AND: [issuedInRange(range), NOT_CQT_REJECTED, chan],
        },
        _count: true,
        _sum: { totalAmount: true, vatAmount: true },
      }),
      prisma.invoiceLog.count({
        where: { ownerId, createdAt: range, status: InvoiceLogStatus.FAILED, AND: [chan] },
      }),
      prisma.invoiceLog.count({
        where: {
          ownerId,
          status: InvoiceLogStatus.ISSUED,
          cqtStatus: "REJECTED",
          ...issuedInRange(range),
          AND: [chan],
        },
      }),
      prisma.invoiceLog.count({
        where: {
          ownerId,
          status: InvoiceLogStatus.ISSUED,
          cqtStatus: { in: ["WAITING", "SEND_ERROR"] },
          ...issuedInRange(range),
          AND: [chan],
        },
      }),
      prisma.invoiceLog.count({
        where: {
          ownerId,
          status: InvoiceLogStatus.ISSUED,
          cqtStatus: null,
          ...issuedInRange(range),
          AND: [chan],
        },
      }),
      prisma.invoiceLog.count({
        where: { ownerId, status: InvoiceLogStatus.CANCELLED, ...logPeriodWhere(range), AND: [chan] },
      }),
      // Tờ nháp chờ chủ shop ký — đếm toàn shop, không theo kỳ (việc phải làm).
      prisma.invoiceLog.count({ where: AWAITING_WHERE(ownerId) }),
    ]);

    // ---- ĐỐI CHIẾU SÓT (03/09 — kế toán trưởng hỏi "kỳ này bao nhiêu đơn
    // giao xong, bao nhiêu tờ, sót bao nhiêu"): đếm trên ĐƠN theo ngày giao
    // (deliveredAt), cùng phạm vi gian của người xem. Đơn cũ chưa có
    // deliveredAt (trước khi cột này được ghi) không vào phép đếm — nói rõ
    // trên UI là "theo ngày giao".
    const overdueCutoff = new Date(Date.now() - INVOICE_OVERDUE_MS);
    const deliveredWhere = {
      channel: scope,
      shippingStatus: ShippingStatus.DELIVERED,
      items: { some: {} },
      deliveredAt: range ?? { not: null },
    };
    const noInvoice = {
      invoiceLogs: {
        none: { status: { in: [InvoiceLogStatus.PENDING, InvoiceLogStatus.ISSUED] } },
      },
    };
    const [deliveredCount, missingCount, overdueCount] = await Promise.all([
      prisma.order.count({ where: deliveredWhere }),
      prisma.order.count({ where: { ...deliveredWhere, ...noInvoice } }),
      prisma.order.count({
        where: {
          ...deliveredWhere,
          ...noInvoice,
          AND: [{ deliveredAt: { lt: overdueCutoff } }],
        },
      }),
    ]);
    const coverage = {
      /** Đơn giao thành công trong kỳ (theo ngày giao). */
      deliveredCount,
      /** Trong đó đã có hóa đơn (đang chờ NCC hoặc đã phát hành). */
      invoicedCount: deliveredCount - missingCount,
      /** Chưa có hóa đơn — còn nằm ở hàng chờ. */
      missingCount,
      /** Chưa có hóa đơn VÀ đã giao quá 48h (ngưỡng nhắc nội bộ — xem INVOICE_OVERDUE_MS). */
      overdueCount,
      overdueHours: INVOICE_OVERDUE_MS / 3_600_000,
    };
    // Đếm "CẦN ĐIỀU CHỈNH" toàn kỳ: hóa đơn bán ISSUED mà đơn gốc đã được sàn
    // chốt hoàn nhưng chưa có hóa đơn điều chỉnh nào (PENDING/ISSUED).
    const needCandidates = await prisma.invoiceLog.findMany({
      where: {
        ownerId,
        ...issuedInRange(range),
        status: InvoiceLogStatus.ISSUED,
        adjustmentForLogId: null,
        AND: [
          chan,
          { order: { platformReturnStatus: { in: [...PLATFORM_RETURN_DONE_STATUSES] } } },
        ],
      },
      select: { id: true },
    });
    const alreadyAdjusted = new Set(
      needCandidates.length > 0
        ? (
            await prisma.invoiceLog.findMany({
              where: {
                adjustmentForLogId: { in: needCandidates.map((c) => c.id) },
                status: { in: [InvoiceLogStatus.PENDING, InvoiceLogStatus.ISSUED] },
              },
              select: { adjustmentForLogId: true },
            })
          ).map((a) => a.adjustmentForLogId!)
        : []
    );

    const invoiceSummary = {
      issuedCount: issuedAgg._count,
      adjustmentCount: adjustedAgg._count,
      failedCount,
      /** Số hóa đơn sàn đã chốt hoàn mà seller CHƯA điều chỉnh — phải xử lý. */
      needsAdjustmentCount: needCandidates.filter((c) => !alreadyAdjusted.has(c.id)).length,
      /** Tổng giá trị hóa đơn RÒNG của kỳ (hóa đơn bán − phần đã điều chỉnh). */
      invoicedAmount:
        Number(issuedAgg._sum.totalAmount ?? 0) + Number(adjustedAgg._sum.totalAmount ?? 0),
      /** Thuế GTGT đầu ra RÒNG của kỳ. */
      invoicedVat:
        Number(issuedAgg._sum.vatAmount ?? 0) + Number(adjustedAgg._sum.vatAmount ?? 0),
      /** Phần giá trị đã điều chỉnh giảm (số DƯƠNG để hiển thị). */
      adjustedAmount: Math.abs(Number(adjustedAgg._sum.totalAmount ?? 0)),
      /** Tờ đã ký nhưng CQT TỪ CHỐI — không hợp lệ, đã loại khỏi tổng trên. */
      cqtRejectedCount,
      /** Tờ đang chờ CQT cấp mã / gửi CQT lỗi (worker sẽ kiểm lại). */
      cqtWaitingCount,
      /** Tờ ISSUED chưa được worker kiểm lần nào. */
      cqtUncheckedCount,
      /** Tờ đã hủy/xóa (trên NCC hoặc qua webhook) trong kỳ. */
      cancelledCount,
      /** Tờ nháp đang chờ chủ shop ký trên web NCC (toàn shop, lát T1 tenant). */
      awaitingSignatureCount,
    };

    // Hóa đơn gốc nào TRONG TRANG này đã có điều chỉnh đang chờ/đã phát hành —
    // FE dựa vào để ẩn nút "Điều chỉnh giảm" (điều chỉnh có thể nằm ngoài kỳ
    // đang xem nên phải hỏi DB, không suy từ 200 dòng đang trả).
    const adjustedIds = new Set(
      (
        await prisma.invoiceLog.findMany({
          where: {
            adjustmentForLogId: { in: logs.map((l) => l.id) },
            status: { in: [InvoiceLogStatus.PENDING, InvoiceLogStatus.ISSUED] },
          },
          select: { adjustmentForLogId: true },
        })
      ).map((a) => a.adjustmentForLogId!)
    );

    // ---- Thuế sàn TMĐT trích hộ ----
    // Đơn ĐÃ quyết toán: dùng số THỰC sàn đã khấu trừ (platformTax của dòng).
    // Đơn CHƯA quyết toán: ước tính % luật trên doanh thu thực tế (sau
    // voucher) — riêng trang thuế được ước vì bản chất là DỰ PHÒNG nghĩa vụ.
    const t = taxData.totals;
    const grossRevenue = t.grossRevenue;
    // Lợi nhuận ước tính của kỳ — cơ sở thuế bổ sung cho DN; cùng công thức
    // chốt: Doanh thu thực tế − giá vốn. Đơn chưa có giá vốn tính như GIÁ VỐN 0
    // (anh Trung chốt 02/11/2026, áp 04/11 — thuế đi theo cùng lợi nhuận kỳ, một
    // đẳng thức; 30/09 → 04/11 bị loại). Hướng này trích DƯ (dè dặt) — UI vẫn
    // cảnh báo số đơn đang tính với giá vốn 0 để khách nhập cho đúng.
    const profit = t.profit;
    const platformTaxActual = t.platformTaxActual;
    const estimateBase = t.unsettledPlatformRevenue; // doanh thu thực tế (sau voucher) của đơn chưa quyết toán
    const settledCount = t.settledCount;
    const missingCost = missingCostApiSummary(t.missingCostCount);
    // 07/09: shop doanh nghiệp không bị sàn khấu trừ → ước tính = 0 (số thật
    // của đơn đã đối soát vẫn giữ — nếu sàn có trừ nhầm thì seller thấy để đi sửa hồ sơ thuế).
    const platformTaxEstimated = businessShop ? 0 : platformTaxOn(estimateBase);
    const additionalTax = additionalTaxOn({ grossRevenue, profit }, cfg);

    res.json({
      settings: serializeSettings(cfg),
      invoiceSummary,
      coverage,
      truncated: taxData.truncated, // luôn false từ 14/10/2026 — giữ trường cho giao diện
      ledgerPending: taxData.ledgerPending, // đơn trong kỳ còn chờ sổ cái tính lại
      summary: {
        orderCount: t.orderCount,
        settledCount,
        grossRevenue,
        platformTaxActual, // sàn ĐÃ trích (số quyết toán thật)
        platformTaxEstimated, // ước tính cho phần đơn chưa quyết toán
        platformTaxTotal: platformTaxActual + platformTaxEstimated,
        // true = shop khai thuế suất doanh nghiệp → không ước 1,5% cho đơn chưa đối soát
        platformTaxEstimateSkipped: businessShop,
        additionalTax, // thuế bổ sung ước tính theo cấu hình
        // Cơ sở tính thuế bổ sung để UI chú thích đúng ("trên doanh thu/lợi nhuận")
        additionalTaxBase:
          cfg.calculationBase === TaxCalculationBase.REVENUE
            ? grossRevenue
            : Math.max(0, profit),
        // Đơn chưa có giá vốn ĐANG TÍNH VỚI GIÁ VỐN 0 trong thuế bổ sung (04/11/2026;
        // giữ tên trường, excludedProfit luôn 0). Chỉ có nghĩa khi thuế tính trên
        // LỢI NHUẬN; tính trên doanh thu thì giá vốn không ảnh hưởng.
        additionalTaxMissingCost:
          cfg.calculationBase === TaxCalculationBase.REVENUE
            ? { orderCount: 0, excludedProfit: 0 }
            : missingCost,
      },
      logs: logs
        .map((l) => {
          const { order, ...rest } = l;
          const platformStatus = order?.platformReturnStatus ?? null;
          const returnDone =
            platformStatus !== null && PLATFORM_RETURN_DONE_STATUSES.has(platformStatus);
          const hasAdjustment = adjustedIds.has(l.id);
          return {
            ...rest,
            totalAmount: Number(l.totalAmount),
            vatAmount: Number(l.vatAmount),
            platformTaxWithheld: Number(l.platformTaxWithheld),
            hasAdjustment,
            // Lát 7: dòng FAILED của hóa đơn gốc đã tới mức máy ngừng tự thử → giao
            // diện ghi "lượt n/n, máy đã ngừng thử" thay cho "Lỗi" trống nghĩa.
            autoRetryStopped:
              l.status === InvoiceLogStatus.FAILED &&
              !l.adjustmentForLogId &&
              autoRetryExhausted(l.orderErrorCount),
            autoRetryMaxAttempts: maxAutoIssueAttempts(),
            // Tờ nháp chờ chủ shop ký trên web NCC (lát T1 tenant) → nhãn "Chờ bạn ký".
            awaitingSignature: l.status === InvoiceLogStatus.PENDING && !!l.awaitingSignatureAt,
            // Sàn đã chốt hoàn mà hóa đơn bán chưa có điều chỉnh → seller phải xử lý.
            needsAdjustment:
              l.status === InvoiceLogStatus.ISSUED &&
              !l.adjustmentForLogId &&
              returnDone &&
              !hasAdjustment,
            returnInfo: returnDone
              ? {
                  platformStatus,
                  refundAmount: Number(order?.platformRefundAmount ?? 0),
                  returnedItems: (order?.items ?? []).reduce(
                    (s, it) => s + (it.returnedQuantity ?? 0),
                    0
                  ),
                }
              : null,
          };
        })
        // GHIM "cần điều chỉnh" lên đầu (anh Trung 25/08: nghìn hóa đơn/ngày
        // phải lòi ngay vài tờ cần xử lý), còn lại giữ mới-nhất-trước.
        .sort((a, b) => Number(b.needsAdjustment) - Number(a.needsAdjustment)),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/tax/declaration?year=2026&quarter=3 — SỐ LIỆU KÊ KHAI KỲ (07/09):
 * doanh thu tính thuế + số sàn đã khấu trừ nộp thay, gom theo SÀN, kèm hạn
 * nộp và lũy kế năm so với ngưỡng 1 tỷ. quarter bỏ trống = cả năm. Thay cho
 * việc seller tải báo cáo thuế từng Seller Center rồi cộng tay mỗi quý.
 * KHÔNG gán chỉ tiêu tờ khai (xem chú thích đầu services/tax-declaration.ts).
 */
router.get("/declaration", async (req: AuthRequest, res, next) => {
  try {
    const period = parseDeclarationPeriod(req.query);
    if (!period) {
      res.status(400).json({ error: "Kỳ không hợp lệ — year=YYYY, quarter=1..4 hoặc bỏ trống (cả năm)" });
      return;
    }
    res.json(await buildTaxDeclaration(req.ownerId!, channelScope(req), period, new Date()));
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/tax/revenue-book?from&to[&channelName][&channelId] — SỔ DOANH THU BÁN
 * HÀNG theo NGÀY × GIAN của khoảng ngày đang lọc (14/12/2026): nền cho bảng trên
 * màn hình + tệp Excel / tờ in theo mẫu sổ kế toán hộ kinh doanh. Cùng tập đơn và
 * công thức với /declaration (xem services/tax-revenue-book.ts). Bắt buộc có
 * khoảng ngày, dài nhất một năm.
 */
router.get("/revenue-book", async (req: AuthRequest, res, next) => {
  try {
    const range = parseDateRange(req.query);
    if (!range) {
      res.status(400).json({ error: "Thiếu khoảng ngày của sổ (from, to dạng yyyy-mm-dd)" });
      return;
    }
    if (rangeDays(range) > REVENUE_BOOK_MAX_DAYS) {
      res.status(400).json({ error: "Sổ doanh thu xem tối đa một năm mỗi lần. Anh/chị chọn kỳ ngắn hơn." });
      return;
    }
    res.json(await buildRevenueBook(req.ownerId!, channelScope(req), range));
  } catch (err) {
    next(err);
  }
});

/**
 * Chặn khách thường phát hành khi cấu hình đang trỏ MST sandbox của MISA —
 * xuất nhầm là hóa đơn mang pháp nhân MISA(SANDBOX). Trả message lỗi hoặc
 * null nếu được phép. Dùng chung cho route đơn lẻ + hàng loạt.
 */
async function sandboxTaxCodeBlocked(req: AuthRequest): Promise<string | null> {
  const shopCfg = await prisma.invoiceConfig.findFirst({
    where: { ownerId: req.ownerId!, channelId: null },
    select: { taxCode: true },
  });
  if (shopCfg?.taxCode === MISA_SANDBOX_TAX_CODE && !isTaxPilotUser(req.userEmail)) {
    return "MST đang cấu hình là MST sandbox của MISA (chỉ dùng để thử nghiệm nội bộ) — vui lòng nhập MST của chính shop.";
  }
  return null;
}

/**
 * Lát 10: CHỜ kết quả một yêu cầu đơn lẻ đã gửi cho làn rồi trả lời đúng hình dạng
 * của đường cũ ({ log, error, code, reason, suggestion } + mã HTTP của lõi). Quá
 * thời gian chờ → 202 { pending: true, message }: việc vẫn chạy, kết quả về chuông.
 */
async function respondSingleRequest(
  res: import("express").Response,
  ownerId: string,
  requestId: string,
  what: string
): Promise<void> {
  const done = await awaitRequest(ownerId, requestId, invoiceSingleWaitMs());
  if (!done) {
    res.status(202).json({
      pending: true,
      message: `Đã nhận yêu cầu ${what}. Shop đang có một lượt xuất hóa đơn chạy nên yêu cầu này xếp sau — xong sẽ có thông báo ở chuông, kết quả xem tại Lịch sử hóa đơn.`,
    });
    return;
  }
  const row = done.resultLogId
    ? await prisma.invoiceLog.findFirst({ where: { id: done.resultLogId, ownerId } })
    : null;
  const log = row
    ? {
        ...row,
        totalAmount: Number(row.totalAmount),
        vatAmount: Number(row.vatAmount),
        platformTaxWithheld: Number(row.platformTaxWithheld),
      }
    : undefined;
  // Yêu cầu bị đóng hàng loạt (lỗi tài khoản ở tờ trước nó) không có kết quả chi tiết.
  const r = done.result ?? {
    httpStatus: done.status === "DONE" ? 201 : 502,
    error: done.error ?? undefined,
    code: done.errorCode ?? undefined,
  };
  res.status(r.httpStatus).json({
    log,
    error: r.error,
    code: r.code,
    reason: r.reason,
    suggestion: r.suggestion,
    // Tờ nháp chờ ký / chờ số (lát T1 tenant): 202, không phải lỗi, kèm câu hướng dẫn.
    awaitingSignature: r.awaitingSignature,
    message: r.message,
  });
}

// POST /api/tax/invoices — PHÁT HÀNH hóa đơn cho MỘT đơn (lõi ở issue-order.ts).
router.post("/invoices", async (req: AuthRequest, res, next) => {
  try {
    const orderCode = String(req.body?.orderCode ?? "").trim();
    if (!orderCode) {
      res.status(400).json({ error: "Thiếu mã đơn hàng (orderCode)" });
      return;
    }
    const blocked = await sandboxTaxCodeBlocked(req);
    if (blocked) {
      res.status(400).json({ error: blocked });
      return;
    }
    // Lát 10: không gọi nhà cung cấp trong request — ghi một yêu cầu, làn của shop
    // phát hành (không chen ngang lượt đang xin số trên cùng ký hiệu), web chờ kết quả.
    // Phạm vi gian của người bấm kiểm NGAY ở đây vì làn chạy với quyền toàn shop.
    // (Đường gọi nhà cung cấp ngay trong request đã gỡ ở bước 6c, 10/10/2026.)
    const inScope = await prisma.order.findFirst({
      where: { orderCode, channel: channelScope(req) },
      select: { id: true },
    });
    if (!inScope) {
      res.status(404).json({ error: `Không tìm thấy đơn ${orderCode} trong phạm vi của bạn` });
      return;
    }
    const submitted = await submitSingleRequest({
      ownerId: req.ownerId!,
      kind: REQUEST_KIND_ISSUE,
      targetKey: orderCode,
      requestedById: req.userId ?? null,
    });
    if (!submitted) {
      res.status(409).json({ error: "Đơn này đang nằm trong một lượt xuất hóa đơn — chờ lượt đó xong." });
      return;
    }
    await respondSingleRequest(res, req.ownerId!, submitted.id, `xuất hóa đơn cho đơn ${orderCode}`);
  } catch (err) {
    next(err);
  }
});

// ---------- TỜ NHÁP CHỜ CHỦ SHOP KÝ (lát T1 tenant, 08/10/2026) ----------
// Chữ ký số từ xa / USB token không ký nền được: Hubsell lập tờ nháp trên web nhà cung
// cấp, chủ shop ký theo lô ở đó. Hai cửa cho giao diện: đếm tờ đang chờ (dải nhắc ở
// Hàng chờ + Lịch sử), và "Tôi đã ký, kiểm ngay" (gọi vòng hỏi cho riêng shop này).

/** Dòng tờ nháp chờ ký của shop — đếm trên toàn shop, không theo kỳ (là việc phải làm). */
const AWAITING_WHERE = (ownerId: string) => ({
  ownerId,
  status: InvoiceLogStatus.PENDING,
  transactionId: null,
  awaitingSignatureAt: { not: null },
});

// GET /api/tax/invoices/awaiting-signature — số tờ đang chờ ký + hạn ký + link web NCC.
router.get("/invoices/awaiting-signature", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const rows = await prisma.invoiceLog.findMany({
      where: AWAITING_WHERE(ownerId),
      select: { awaitingSignatureAt: true, provider: true },
      orderBy: { awaitingSignatureAt: "asc" },
      take: 500,
    });
    const now = new Date();
    const overdueCount = rows.filter((r) => r.awaitingSignatureAt && isSignOverdue(r.awaitingSignatureAt, now)).length;
    let signUrl: string | null = null;
    if (rows.length > 0) {
      try {
        const provider = await getInvoiceProvider(ownerId);
        signUrl = provider ? draftSignUrl(provider) : null;
      } catch {
        signUrl = null; // không đọc được cấu hình: dải vẫn hiện số, thiếu link
      }
    }
    res.json({
      count: rows.length,
      overdueCount,
      oldestAt: rows[0]?.awaitingSignatureAt ?? null,
      signUrl,
    });
  } catch (err) {
    next(err);
  }
});

/** Hai lượt "kiểm ngay" của một shop cách nhau tối thiểu bấy lâu (tự chọn — chống bấm liên tục). */
const AWAITING_CHECK_MIN_GAP_MS = 30_000;

// POST /api/tax/invoices/awaiting-signature/check — chủ shop vừa ký trên web, muốn Hubsell
// nhận số ngay thay vì chờ nhịp 30 phút: dời giờ hỏi của các tờ chờ ký về "bây giờ" rồi
// chạy một lượt vòng hỏi cho riêng shop này (chỉ đọc phía nhà cung cấp).
router.post("/invoices/awaiting-signature/check", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const now = new Date();
    const recent = await prisma.invoiceLog.findFirst({
      where: { ...AWAITING_WHERE(ownerId), cqtCheckedAt: { gte: new Date(now.getTime() - AWAITING_CHECK_MIN_GAP_MS) } },
      select: { id: true },
    });
    if (recent) {
      res.status(429).json({ error: "Vừa kiểm xong — chờ nửa phút rồi bấm lại nếu vẫn chưa thấy số." });
      return;
    }
    const due = await prisma.invoiceLog.updateMany({
      where: AWAITING_WHERE(ownerId),
      data: { cqtNextCheckAt: now },
    });
    if (due.count === 0) {
      res.json({ checked: 0, signed: 0, gone: 0, waiting: 0 });
      return;
    }
    const stats = await runInvoiceCqtFollowOnce(now, { ownerId, budgetMs: 20_000 });
    const remaining = await prisma.invoiceLog.count({ where: AWAITING_WHERE(ownerId) });
    res.json({
      checked: stats.draftsAsked,
      signed: stats.draftsSigned,
      gone: stats.draftsGone,
      waiting: remaining,
      // Vòng quét đang chạy lượt khác trong cùng tiến trình → lượt này bị bỏ, chưa hỏi gì.
      busy: stats.claimed === 0 && stats.draftsAsked === 0,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- XUẤT HÀNG LOẠT CHẠY NỀN (bước 5 lát 9, 03/10/2026) ----------
// POST /api/tax/invoices/batches — NHẬN một lần bấm Xuất: ghi dòng invoice_requests
// rồi trả lời ngay { batchId, queued, skipped }; làn của shop ở worker phát hành lần
// lượt. (Đường cũ /invoices/bulk gọi nhà cung cấp trong request đã gỡ ở bước 6c, 10/10/2026.)
// Body: { orderCodes: string[] } (tối đa BULK_MAX_ORDERS = cỡ trang lớn nhất của hàng chờ).
router.post("/invoices/batches", async (req: AuthRequest, res, next) => {
  try {
    const raw = req.body?.orderCodes;
    const orderCodes: string[] = Array.isArray(raw)
      ? [...new Set(raw.map((c) => String(c).trim()).filter((c) => c !== ""))]
      : [];
    if (orderCodes.length === 0) {
      res.status(400).json({ error: "Thiếu danh sách mã đơn (orderCodes)" });
      return;
    }
    if (orderCodes.length > BULK_MAX_ORDERS) {
      res.status(400).json({ error: `Tối đa ${BULK_MAX_ORDERS} đơn mỗi lần xuất — chia thành nhiều lần bấm.` });
      return;
    }
    const blocked = await sandboxTaxCodeBlocked(req);
    if (blocked) {
      res.status(400).json({ error: blocked });
      return;
    }
    const r = await acceptBulkIssue({
      ownerId: req.ownerId!,
      channelWhere: channelScope(req),
      orderCodes,
      requestedById: req.userId ?? null,
    });
    res.status(r.batchId ? 202 : 409).json({
      ...r,
      ...(r.batchId ? {} : { error: r.skipped[0]?.reason ?? "Không đơn nào xuất được" }),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/tax/invoices/batches/:batchId — tiến độ một lô (giao diện hỏi mỗi 2 giây).
router.get("/invoices/batches/:batchId", async (req: AuthRequest, res, next) => {
  try {
    const p = await getBatchProgress(req.ownerId!, String(req.params.batchId));
    if (!p) {
      res.status(404).json({ error: "Không tìm thấy lượt xuất này" });
      return;
    }
    res.json(p);
  } catch (err) {
    next(err);
  }
});

// POST /api/tax/invoices/batches/:batchId/cancel — "Dừng phần còn lại": yêu cầu chưa
// chạy chuyển CANCELLED; tờ đang gọi dở nhà cung cấp vẫn hoàn tất.
router.post("/invoices/batches/:batchId/cancel", async (req: AuthRequest, res, next) => {
  try {
    const batchId = String(req.params.batchId);
    const cancelled = await cancelBatch(req.ownerId!, batchId);
    const p = await getBatchProgress(req.ownerId!, batchId);
    if (!p) {
      res.status(404).json({ error: "Không tìm thấy lượt xuất này" });
      return;
    }
    res.json({ cancelled, progress: p });
  } catch (err) {
    next(err);
  }
});

// GET /api/tax/invoice-queue — HÀNG CHỜ XUẤT HÓA ĐƠN (học BigSeller): đơn ĐÃ
// GIAO THÀNH CÔNG, chưa hủy, chưa có hóa đơn PENDING/ISSUED — tự nạp, seller
// chỉ việc tick và bấm. Kèm cờ cấu hình tự động xuất để UI vẽ công tắc.
//
// Query ?settled=yes|no lọc theo trạng thái đối soát (UI tab lọc); total và
// settledTotal luôn đếm trên TOÀN hàng chờ để số trên tab không nhảy theo tab
// đang chọn. Cờ `configured` cho UI nhắc sang tab Cấu hình khi chưa đủ điều
// kiện phát hành (24/08 — hàng chờ chỉ dựa TRẠNG THÁI ĐƠN, đã bỏ cảnh báo
// liên kết SKU kho theo chốt của anh Trung).
//
// PHÂN TRANG (24/08 chiều — anh Trung yêu cầu): ?page (từ 1) + ?pageSize
// (20 | 50 | 100, mặc định 20). Sắp xếp ghim "khách cần hóa đơn" là ORDER BY
// toàn cục nên đơn ghim luôn dồn về các trang đầu, không phụ thuộc trang.
const QUEUE_PAGE_SIZES = new Set([20, 50, 100]);
router.get("/invoice-queue", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const scope = channelScope(req);
    const where = {
      channel: scope,
      shippingStatus: ShippingStatus.DELIVERED,
      items: { some: {} },
      invoiceLogs: {
        none: { status: { in: [InvoiceLogStatus.PENDING, InvoiceLogStatus.ISSUED] } },
      },
    };
    const settledParam =
      req.query.settled === "yes" ? true : req.query.settled === "no" ? false : undefined;
    // LÁT 7 (03/10): đơn MÁY ĐÃ NGỪNG TỰ THỬ = có dòng FAILED của hóa đơn gốc mang
    // orderErrorCount ≥ mức dừng. Chip lọc riêng (?stopped=yes) + nhãn trên từng dòng
    // để chủ shop thấy đơn nào phải tự xuất tay và vì sao. Mức dừng 0 = tắt lát 7.
    const maxAttempts = maxAutoIssueAttempts();
    const stoppedLogs = {
      status: InvoiceLogStatus.FAILED,
      adjustmentForLogId: null,
      orderErrorCount: { gte: maxAttempts },
    };
    const stoppedWhere = { AND: [where, { invoiceLogs: { some: stoppedLogs } }] };
    const stoppedParam = maxAttempts > 0 && req.query.stopped === "yes";
    const pageSizeRaw = Number(req.query.pageSize);
    const pageSize = QUEUE_PAGE_SIZES.has(pageSizeRaw) ? pageSizeRaw : 20;
    const pageRaw = Number(req.query.page);
    const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
    const overdueCutoff = new Date(Date.now() - INVOICE_OVERDUE_MS);
    const [total, settledTotal, overdueTotal, stoppedTotal, orders, cfg] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.count({ where: { ...where, isSettled: true } }),
      // Đã giao quá 48h mà chưa có hóa đơn — vi phạm mốc lập hóa đơn (03/09).
      prisma.order.count({ where: { ...where, deliveredAt: { lt: overdueCutoff } } }),
      maxAttempts > 0 ? prisma.order.count({ where: stoppedWhere }) : Promise.resolve(0),
      prisma.order.findMany({
        where: stoppedParam
          ? stoppedWhere
          : settledParam === undefined
            ? where
            : { ...where, isSettled: settledParam },
        // Đơn KHÁCH YÊU CẦU HÓA ĐƠN nổi lên đầu (khách đang chờ, hạn "ngày làm
        // việc tiếp theo"), trong nhóm thì đơn mới trước.
        orderBy: [
          { invoiceRequestType: { sort: "asc", nulls: "last" } },
          { createdAt: "desc" },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          orderCode: true,
          customerName: true,
          totalAmount: true,
          createdAt: true,
          deliveredAt: true,
          isSettled: true,
          invoiceRequestType: true,
          buyerInvoiceInfo: true,
          channel: { select: { channelName: true, shopName: true } },
        },
      }),
      prisma.invoiceConfig.findFirst({
        where: { ownerId, channelId: null },
        select: {
          autoIssueEnabled: true,
          autoIssueTrigger: true,
          autoIssuePausedAt: true,
          autoIssuePauseReason: true,
          autoAdjustEnabled: true,
          invoiceSeries: true,
          meinvoiceUsername: true,
          signMethod: true,
        },
      }),
    ]);
    // Lý do + số lượt của các đơn máy đã ngừng thử TRONG TRANG này (dòng FAILED mới
    // nhất của mỗi đơn): một câu theo chỉ mục orderId, tối đa pageSize đơn.
    const stoppedByOrder = new Map<
      string,
      { attempts: number; lastError: string | null; lastAt: Date }
    >();
    if (maxAttempts > 0 && orders.length > 0) {
      const logs = await prisma.invoiceLog.findMany({
        where: { orderId: { in: orders.map((o) => o.id) }, ...stoppedLogs },
        orderBy: { createdAt: "desc" },
        select: { orderId: true, orderErrorCount: true, errorMessage: true, createdAt: true },
      });
      for (const l of logs) {
        if (!l.orderId || stoppedByOrder.has(l.orderId)) continue;
        stoppedByOrder.set(l.orderId, {
          attempts: l.orderErrorCount ?? maxAttempts,
          lastError: l.errorMessage,
          lastAt: l.createdAt,
        });
      }
    }
    // Lát 9: lô đang chạy của shop (quay lại trang vẫn thấy tiến độ), đơn nào trong
    // trang đang có yêu cầu chờ (nhãn "Đang xuất", không tick lại được). Hai câu nhỏ
    // theo chỉ mục. Cờ `bulkViaLane` giữ hằng true cho bản giao diện cũ còn trong cache
    // (đường cũ gỡ ở bước 6c, 10/10/2026).
    const [activeBatchId, issuingCodes] = await Promise.all([
      findActiveBatchId(ownerId),
      openIssueRequestCodes(
        ownerId,
        orders.map((o) => o.orderCode)
      ),
    ]);
    res.json({
      bulkViaLane: true,
      bulkMaxOrders: BULK_MAX_ORDERS,
      activeBatchId,
      autoIssueEnabled: cfg?.autoIssueEnabled ?? false,
      // Mốc xuất tự động + trạng thái NGẮT MẠCH (19/09) — UI vẽ ô chọn mốc và
      // dải đỏ "đã tạm ngừng vì … / Chạy lại".
      autoIssueTrigger: normalizeAutoIssueTrigger(cfg?.autoIssueTrigger),
      autoIssuePausedAt: cfg?.autoIssuePausedAt ?? null,
      autoIssuePauseReason: cfg?.autoIssuePauseReason ?? null,
      autoAdjustEnabled: cfg?.autoAdjustEnabled ?? false,
      // Đủ điều kiện phát hành tối thiểu: đã chọn ký hiệu + có tài khoản meInvoice.
      configured: Boolean(cfg?.invoiceSeries && cfg?.meinvoiceUsername),
      // Cách ký của shop (lát T1 tenant): DRAFT = eSign/USB → Hubsell lập tờ nháp, shop ký
      // trên web NCC; AUTO = HSM ký nền. Giao diện đổi câu chữ khối Tự động theo đây.
      signMode: cfg ? (usesWebDraft(cfg.signMethod) ? "DRAFT" : "AUTO") : null,
      total,
      settledTotal,
      overdueTotal,
      overdueHours: INVOICE_OVERDUE_MS / 3_600_000,
      // Lát 7: số đơn máy đã ngừng tự thử (chip lọc) + mức dừng để UI ghi "3/3".
      stoppedTotal,
      autoRetryMaxAttempts: maxAttempts,
      page,
      pageSize,
      rows: orders.map((o) => {
        // Gợi ý ngắn cho tooltip badge "Khách cần hóa đơn" — tên cty/khách +
        // MST, KHÔNG gửi nguyên JSON info (email/địa chỉ không cần trên list).
        const info = (o.buyerInvoiceInfo ?? {}) as {
          name?: string;
          taxId?: string;
          nationalId?: string;
          companyName?: string;
          companyTaxId?: string;
        };
        const hintName = info.companyName ?? info.name;
        const hintTax = info.companyTaxId ?? info.taxId ?? info.nationalId;
        return {
          orderCode: o.orderCode,
          customerName: o.customerName,
          totalAmount: Number(o.totalAmount),
          orderedAt: o.createdAt,
          deliveredAt: o.deliveredAt,
          // Giao xong quá 48h chưa có hóa đơn → badge đỏ "Quá hạn".
          overdue: o.deliveredAt !== null && o.deliveredAt < overdueCutoff,
          // Lát 7: máy đã ngừng tự thử đơn này — nhãn + ô lý do; null = chưa.
          autoStopped: stoppedByOrder.get(o.id) ?? null,
          // Lát 9: đơn đang nằm trong một lượt xuất chạy nền.
          issuing: issuingCodes.has(o.orderCode),
          isSettled: o.isSettled,
          channelName: o.channel.channelName,
          shopName: o.channel.shopName,
          invoiceRequest: o.invoiceRequestType
            ? {
                type: o.invoiceRequestType,
                hint: [hintName, hintTax ? `MST/ĐDCN ${hintTax}` : null]
                  .filter(Boolean)
                  .join(" · ") || null,
              }
            : null,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tax/auto-issue — bật/tắt TỰ ĐỘNG PHÁT HÀNH. Endpoint riêng thay vì
// đi qua PUT /invoice-config (route đó ghi đè TOÀN BỘ form — gọi thiếu trường
// là mất dữ liệu). Body (19/09 — mọi trường tuỳ chọn, gửi gì đổi nấy):
//   · enabled: boolean          — công tắc
//   · trigger: DELIVERED|SETTLED — mốc xuất (xem worker invoice-auto-issue)
//   · resume: true              — gỡ NGẮT MẠCH ("Chạy lại") sau khi đã sửa lỗi
// Bật lại công tắc cũng gỡ ngắt mạch — chủ shop tắt đi bật lại là ý "thử lại".
router.put("/auto-issue", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const body = (req.body ?? {}) as { enabled?: unknown; trigger?: unknown; resume?: unknown };
    const existing = await prisma.invoiceConfig.findFirst({
      where: { ownerId, channelId: null },
      select: { id: true, autoIssueEnabled: true },
    });
    if (!existing) {
      res.status(400).json({
        error: "Chưa có cấu hình hóa đơn — lưu trang Kết nối & Xuất hóa đơn trước.",
      });
      return;
    }
    if (body.trigger !== undefined && body.trigger !== "DELIVERED" && body.trigger !== "SETTLED") {
      res.status(400).json({ error: "Mốc xuất không hợp lệ (DELIVERED | SETTLED)" });
      return;
    }
    const enabled = typeof body.enabled === "boolean" ? body.enabled : existing.autoIssueEnabled;
    const clearPause = body.resume === true || body.enabled === true;
    // Chuyển TẮT → BẬT: ghi mốc để worker chỉ xuất đơn giao từ ngày này (đơn cũ
    // có thể đã được lập hóa đơn tay bên NCC — xem worker invoice-auto-issue).
    const turningOn = body.enabled === true && !existing.autoIssueEnabled;
    const saved = await prisma.invoiceConfig.update({
      where: { id: existing.id },
      data: {
        autoIssueEnabled: enabled,
        ...(body.trigger !== undefined ? { autoIssueTrigger: body.trigger as string } : {}),
        ...(clearPause ? { autoIssuePausedAt: null, autoIssuePauseReason: null } : {}),
        ...(turningOn ? { autoIssueEnabledAt: new Date() } : {}),
      },
      select: {
        autoIssueEnabled: true,
        autoIssueTrigger: true,
        autoIssuePausedAt: true,
        autoIssuePauseReason: true,
      },
    });
    // Lát 8: bật công tắc hay bấm Chạy lại → làn của shop tới giờ NGAY, lượt đầu
    // chạy trong một nhịp lưới quét (30 giây) thay vì chờ tới 15 phút. Không được
    // làm hỏng request nếu bảng làn trục trặc (đường cũ không cần nó).
    if (turningOn || body.resume === true) {
      try {
        await prisma.invoiceLane.upsert({
          where: { ownerId },
          create: { ownerId, nextRunAt: new Date() },
          update: { nextRunAt: new Date(), transientStreak: 0 },
        });
      } catch (err) {
        console.warn("[Invoice-lanes] Không đặt được giờ chạy ngay cho shop:", (err as Error).message);
      }
    }
    res.json({
      autoIssueEnabled: saved.autoIssueEnabled,
      autoIssueTrigger: normalizeAutoIssueTrigger(saved.autoIssueTrigger),
      autoIssuePausedAt: saved.autoIssuePausedAt,
      autoIssuePauseReason: saved.autoIssuePauseReason,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tax/auto-adjust — công tắc TỰ ĐỘNG LẬP HÓA ĐƠN ĐIỀU CHỈNH khi đơn
// hoàn nhập kho (endpoint riêng như auto-issue — PUT /invoice-config ghi đè
// toàn form, không dùng cho partial update).
router.put("/auto-adjust", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const enabled = req.body?.enabled === true;
    const existing = await prisma.invoiceConfig.findFirst({
      where: { ownerId, channelId: null },
      select: { id: true },
    });
    if (!existing) {
      res.status(400).json({
        error: "Chưa có cấu hình hóa đơn — lưu trang Kết nối & Xuất hóa đơn trước.",
      });
      return;
    }
    await prisma.invoiceConfig.update({
      where: { id: existing.id },
      data: { autoAdjustEnabled: enabled },
    });
    res.json({ autoAdjustEnabled: enabled });
  } catch (err) {
    next(err);
  }
});

// POST /api/tax/invoices/:id/adjust — LẬP HÓA ĐƠN ĐIỀU CHỈNH GIẢM cho một hóa
// đơn ĐÃ PHÁT HÀNH (:id = InvoiceLog gốc), khách trả hàng hoàn tiền (TT 91/2026
// Đ.10 k.5c) — lõi ở adjust-order.ts. Body.mode:
//   · "PLATFORM" — phạm vi THEO DỮ LIỆU SÀN (dòng trả/số tiền hoàn — một phần
//     chính xác); sàn chưa báo gì thì 400 để seller chọn toàn bộ có chủ đích.
//   · "FULL" (mặc định) — giảm toàn bộ.
router.post("/invoices/:id/adjust", async (req: AuthRequest, res, next) => {
  try {
    const blocked = await sandboxTaxCodeBlocked(req);
    if (blocked) {
      res.status(400).json({ error: blocked });
      return;
    }
    const reason =
      String(req.body?.reason ?? "").trim() || "Khách trả hàng hoàn tiền";
    const mode = req.body?.mode === "PLATFORM" ? "PLATFORM" : "FULL";

    let scope: AdjustmentScope = { kind: "FULL" };
    let finalReason = reason;
    if (mode === "PLATFORM") {
      const original = await prisma.invoiceLog.findFirst({
        where: { id: req.params.id, ownerId: req.ownerId! },
        select: { orderId: true, totalAmount: true },
      });
      if (!original?.orderId) {
        res.status(400).json({ error: "Hóa đơn không còn gắn đơn gốc — chỉ điều chỉnh được toàn bộ." });
        return;
      }
      const decided = await decideScopeFromPlatformReturn(
        original.orderId,
        Number(original.totalAmount)
      );
      if (!decided) {
        res.status(400).json({
          error:
            "Sàn chưa báo dữ liệu hoàn cho đơn này (chưa có dòng hàng trả/số tiền hoàn) — chọn Giảm toàn bộ nếu chắc chắn.",
        });
        return;
      }
      scope = decided.scope;
      finalReason = decided.reason;
    }

    // Lát 10: điều chỉnh tay cũng đi qua làn của shop (xem POST /invoices). Câu trả
    // lời giữ `code` + `reason` + `suggestion` khi Hubsell chủ động KHÔNG lập (không
    // xác nhận được hóa đơn gốc...) — giao diện hiện hộp giải thích thay vì toast.
    const original = await prisma.invoiceLog.findFirst({
      where: { id: req.params.id, ownerId: req.ownerId! },
      select: { orderId: true },
    });
    const inScope =
      original &&
      (!original.orderId ||
        (await prisma.order.findFirst({
          where: { id: original.orderId, channel: channelScope(req) },
          select: { id: true },
        })));
    if (!inScope) {
      res.status(404).json({ error: "Không tìm thấy hóa đơn gốc" });
      return;
    }
    const submitted = await submitSingleRequest({
      ownerId: req.ownerId!,
      kind: REQUEST_KIND_ADJUST,
      targetKey: req.params.id,
      params: { reason: finalReason, scope: encodeAdjustScope(scope) },
      requestedById: req.userId ?? null,
    });
    if (!submitted) {
      res.status(409).json({ error: "Đang có yêu cầu điều chỉnh chờ xử lý cho hóa đơn này." });
      return;
    }
    await respondSingleRequest(res, req.ownerId!, submitted.id, "lập hóa đơn điều chỉnh");
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/tax/invoices/register?from&to[&channelName][&channelId] — BẢNG KÊ HÓA ĐƠN BÁN RA của kỳ
 * (03/09): mọi tờ ĐÃ LẬP (ISSUED + CANCELLED có số) theo NGÀY LẬP, không
 * giới hạn 200 dòng như /report (trần 5000 — nói rõ `truncated` nếu chạm).
 * Kế toán dùng để đối chiếu với dữ liệu trên cổng hoadondientu.gdt.gov.vn
 * trước khi nộp tờ khai; FE dựng Excel từ JSON này (lib/excel.ts).
 * Mỗi dòng tự đủ: ký hiệu, số, ngày lập, người mua + MST (snapshot lúc lập),
 * tiền chưa thuế / thuế / tổng, thuế suất, loại (bán / điều chỉnh cho số…),
 * trạng thái NCC + CQT, mã tra cứu.
 */
const REGISTER_MAX_ROWS = 5000;
router.get("/invoices/register", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const range = parseDateRange(req.query);
    const chan = await invoiceChannelWhere(req, channelScope(req));
    const logs = await prisma.invoiceLog.findMany({
      where: {
        ownerId,
        status: { in: [InvoiceLogStatus.ISSUED, InvoiceLogStatus.CANCELLED] },
        invoiceNo: { not: null },
        ...issuedInRange(range),
        AND: [chan],
      },
      orderBy: [{ issuedAt: "asc" }, { createdAt: "asc" }],
      take: REGISTER_MAX_ROWS,
      select: {
        id: true,
        issuedAt: true,
        createdAt: true,
        invoiceSeries: true,
        invoiceNo: true,
        transactionId: true,
        adjustmentForLogId: true,
        orderCode: true,
        buyerName: true,
        buyerTaxCode: true,
        totalAmount: true,
        vatAmount: true,
        lines: true,
        status: true,
        cqtStatus: true,
        order: {
          select: { channel: { select: { channelName: true, shopName: true } } },
        },
      },
    });

    // Số hóa đơn GỐC cho các tờ điều chỉnh (có thể nằm ngoài kỳ → hỏi DB).
    const origIds = logs.map((l) => l.adjustmentForLogId).filter((x): x is string => !!x);
    const origMap = new Map(
      origIds.length > 0
        ? (
            await prisma.invoiceLog.findMany({
              where: { id: { in: origIds } },
              select: { id: true, invoiceNo: true, invoiceSeries: true },
            })
          ).map((o) => [o.id, o])
        : []
    );

    const rows = logs.map((l) => {
      const lines = Array.isArray(l.lines) ? (l.lines as Array<{ vatRate?: unknown }>) : [];
      const rates = [...new Set(lines.map((x) => Number(x.vatRate)).filter((n) => Number.isFinite(n)))]
        .sort((a, b) => a - b);
      const orig = l.adjustmentForLogId ? origMap.get(l.adjustmentForLogId) : undefined;
      const total = Number(l.totalAmount);
      const vat = Number(l.vatAmount);
      return {
        id: l.id,
        issuedAt: l.issuedAt ?? l.createdAt,
        invoiceSeries: l.invoiceSeries,
        invoiceNo: l.invoiceNo,
        transactionId: l.transactionId,
        kind: l.adjustmentForLogId ? "ADJUSTMENT" : "SALE",
        adjustsInvoiceNo: orig?.invoiceNo ?? null,
        adjustsInvoiceSeries: orig?.invoiceSeries ?? null,
        orderCode: l.orderCode,
        channelName: l.order?.channel.channelName ?? null,
        shopName: l.order?.channel.shopName ?? null,
        buyerName: l.buyerName,
        buyerTaxCode: l.buyerTaxCode,
        amountWithoutVat: total - vat,
        vatAmount: vat,
        totalAmount: total,
        /** Các thuế suất xuất hiện trên tờ (VD [0] hoặc [8, 10]); rỗng với log đời trước snapshot. */
        vatRates: rates,
        status: l.status,
        cqtStatus: l.cqtStatus,
      };
    });
    res.json({ rows, truncated: logs.length >= REGISTER_MAX_ROWS });
  } catch (err) {
    next(err);
  }
});

// GET /api/tax/invoices/:id/pdf — tải BẢN THỂ HIỆN PDF (đã ký) của một hóa đơn
// ĐÃ PHÁT HÀNH trong nhật ký. Trả {fileName, base64} để FE tự tạo blob tải về
// (giữ apiFetch JSON thuần, không phải stream). PDF lấy TƯƠI từ meInvoice mỗi
// lần bấm — không cache file phía Hubsell.
router.get("/invoices/:id/pdf", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const log = await prisma.invoiceLog.findFirst({
      where: { id: req.params.id, ownerId },
      select: { invoiceNo: true, transactionId: true, status: true, provider: true },
    });
    if (!log) {
      res.status(404).json({ error: "Không tìm thấy hóa đơn trong nhật ký" });
      return;
    }
    if (log.provider !== "MISA") {
      res.status(400).json({ error: `NCC ${log.provider} chưa hỗ trợ tải PDF qua Hubsell.` });
      return;
    }
    if (log.status !== InvoiceLogStatus.ISSUED || !log.transactionId) {
      res.status(400).json({ error: "Hóa đơn chưa phát hành thành công — không có file để tải." });
      return;
    }

    const cfgRow = await prisma.invoiceConfig.findFirst({
      where: { ownerId, channelId: null },
    });
    // Mật khẩu meInvoice nằm trong DB dạng đã mã hóa — giải mã trước khi dùng.
    const cfg = cfgRow ? decryptInvoiceConfig(cfgRow) : null;
    const [file] = await downloadInvoiceFiles(
      [log.transactionId],
      "Pdf",
      (cfg ?? undefined) as unknown as StandardInvoiceConfig | undefined
    );
    if (!file?.data || file.errorCode) {
      res.status(502).json({
        error: `meInvoice không trả được file (${file?.errorCode ?? "không có dữ liệu"}) — thử lại sau.`,
      });
      return;
    }
    res.json({
      fileName: `hoa-don-${log.invoiceNo ?? log.transactionId}.pdf`,
      base64: file.data,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
