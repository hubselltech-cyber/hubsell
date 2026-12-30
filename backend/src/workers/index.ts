// ============================================================
// BOOTSTRAP WORKER NỀN — 12/09/2026, tách vai tiến trình theo HUBSELL_ROLE
//
// Mọi worker nền (quét sàn theo lịch, hàng đợi webhook, đẩy tồn, refresh
// token, cron hóa đơn/thuế/báo cáo...) khởi động qua MỘT hàm này. index.ts
// gọi theo vai:
//   · HUBSELL_ROLE=all    (mặc định) — web + worker cùng tiến trình như trước.
//     Production hôm nay đi nhánh này cho tới khi tạo service worker riêng.
//   · HUBSELL_ROLE=web    — chỉ API + SSE; KHÔNG chạy worker. Web chỉ ENQUEUE
//     (webhook → hàng đợi bền trong DB), worker tiêu thụ.
//   · HUBSELL_ROLE=worker — chỉ worker, không mở cổng HTTP.
//
// Vì sao tách: deploy/restart web không cắt ngang lượt quét; lượt quét nặng
// không làm API của seller chậm; sau này scale worker độc lập với web. Mọi
// hàng đợi đều bền trong DB + claim bằng UPDATE có điều kiện nên chạy 2 worker
// song song vẫn an toàn (không job nào bị xử lý đôi).
//
// Webhook Shopee / TikTok / Lazada đi qua hàng đợi bền pg-boss (web ghi
// webhook_events + xếp việc, worker xử lý ở workers/event-queue.ts — đăng ký ở
// index.ts sau khi hàng đợi sẵn sàng). Đường cũ của ba sàn và vòng quét đẩy tồn
// một luồng đã gỡ ở bước 6b (05/10/2026).
// ============================================================

import { startInvoiceLaneScheduler, startInvoiceRequestScheduler } from "./invoice-lanes";
import { startInvoiceCqtFollowWorker } from "./invoice-cqt-follow";
import { startInvoiceUnknownRecheckWorker } from "./invoice-unknown-recheck";
import { startLogCleanupWorker } from "./log-cleanup";
import { startOrderAutoSync } from "./order-auto-sync";
import { startStockReconcileWorker } from "./stock-reconcile";
import { startTokenRefreshWorker } from "./token-refresh";
import { startWeeklyReportWorker } from "./weekly-report";
import { startAdsDailySummaryWorker } from "./ads-daily-summary";
import { startTaxDeadlineReminderWorker } from "./tax-deadline-reminder";
import { startLazadaRenewalReminderWorker } from "./lazada-renewal-reminder";
import { startSubscriptionReminderWorker } from "./subscription-reminder";
import { startOnboardingReminderWorker } from "./onboarding-reminder";
import { startFeatureAnnounceDripWorker } from "./feature-announce-drip";
import { startHqInvoiceAutoWorker } from "./hq-invoice-auto";
import { startReviewerDemoTopupWorker } from "./reviewer-demo-topup";
import { startMisaWebhookWorker } from "../integrations/invoice/misa-webhook-queue";
import { startHealthWatchWorker } from "./health-watch";
import { startDbStatementWatchWorker } from "./db-statement-watch";
import { startOnlineIndexWorker } from "./online-index";
import { startProductCatalogSyncWorker } from "./product-catalog-sync";
import { startOrderLedgerWorker } from "./order-ledger";
import { startStockPushScheduler } from "./stock-queue";
import { startReviewAutoReplyWorker } from "./review-auto-reply";
import { startPackVideoJanitorWorker } from "./pack-video-janitor";
import { startPackingRematchWorker } from "./packing-rematch";
import { startPlanHibernateWorker } from "./plan-hibernate";
import { startPlanOverageCloseWorker } from "./plan-overage-close";
import { startPlanUsageWorker } from "./plan-usage";
import { startRecurringExpenseWorker } from "./recurring-expense";
import { startLineIdBackfillWorker } from "./order-line-id-backfill";
import { startProductBarcodeBackfillWorker } from "./product-barcode-backfill";
import { startStockCommittedWorker } from "./stock-committed";
import { startListingCopyReviewWorker } from "./listing-copy-review";
import { startReadLanes } from "./read-lanes";
import { startAdsLane } from "./ads-lane";
import { startAutoArrangeLane } from "./auto-arrange-lane";
import { startFlashSaleWorker } from "./flash-sale";

export type HubsellRole = "all" | "web" | "worker";

/** Vai của tiến trình này theo env HUBSELL_ROLE (giá trị lạ → "all" + cảnh báo). */
export function resolveHubsellRole(): HubsellRole {
  const raw = (process.env.HUBSELL_ROLE ?? "all").trim().toLowerCase();
  if (raw === "web" || raw === "worker" || raw === "all") return raw;
  console.warn(`[Role] HUBSELL_ROLE="${raw}" không hợp lệ — chạy như "all"`);
  return "all";
}

let started = false;

/** Khởi động toàn bộ worker nền (gọi 1 lần; KHÔNG gọi trong test). */
export function startAllWorkers(): void {
  if (started) return;
  started = true;

  // Hàng đợi webhook MISA (bảng misa_webhook_logs, gỡ ở bước 6c): nhặt lại job dở
  // dang sau restart, quét job đến hạn retry theo nhịp.
  startMisaWebhookWorker();
  // Worker quét sàn theo LỊCH TỪNG GIAN (đơn, đối soát) — claim vé theo
  // gian, song song có trần, giãn nhịp gian im ắng.
  startOrderAutoSync();
  // LÀN ADS RIÊNG (19/10/2026, docs/ADS-NHIP-CANH-BAO.md mục 13 lát 1): xung + lịch sử
  // ads có vé riêng (adsLockedAt) + số luồng riêng (ADS_CONCURRENCY) — Ads bị chặn /
  // chậm không giữ chỗ của đơn, tồn, dòng tiền. ADS_LANE=0 = về vòng trên như cũ.
  startAdsLane();
  // Lớp đọc sàn MỚI (Pha C lát 1, 19/10/2026): làn "orders" nhặt gian đã ghi danh
  // trong sync_cursors — đọc bóng đơn, ghi sync_shadow_orders, không đụng Order.
  // Chưa ghi danh gian nào thì chỉ hỏi DB mỗi 5 s. READ_LANES=0 tắt.
  startReadLanes();
  // Tự chuẩn bị hàng theo gian (04/11/2026, docs/TU-CHUAN-BI-HANG.md): làn "fulfill"
  // nhặt gian đã bật công tắc (sync_cursors stream auto-arrange), chạy mẻ Chuẩn bị
  // hàng như nút bấm tay. Chưa gian nào bật → chỉ hỏi DB 5 s/lần. AUTO_ARRANGE_LANE=0 tắt.
  startAutoArrangeLane();
  // Ngủ đông gian của chủ shop hết gói quá ân hạn (15/10/2026): đặt cờ để worker
  // trên bỏ qua gian, webhook nhận rồi bỏ; gia hạn là thức lại trong giao dịch
  // thanh toán (services/plan-hibernation.ts). Token vẫn làm mới bên dưới.
  // Cùng lượt: CRM HQ chuyển hồ sơ chăm sóc "Đã rời bỏ" (services/care-auto-status.ts, 22/10).
  startPlanHibernateWorker();
  // Chốt phí vượt trần đơn tháng trước từ 06:00 mùng 2 (11/11/2026, một câu INSERT … SELECT).
  startPlanOverageCloseWorker();
  // Số đơn của kỳ cho trạng thái gói: đếm theo vé từng chủ shop (lát B3). Tự đứng yên khi công tắc PLAN_USAGE_MODE trống.
  startPlanUsageWorker();
  // Chi phí định kỳ (26/11/2026): mỗi giờ ghi các khoản chi tới hạn của mọi luật còn chạy —
  // mỗi lô một câu INSERT … SELECT theo mốc, ngừng mấy ngày thì tự ghi bù; tắt RECURRING_EXPENSE_OFF=1.
  startRecurringExpenseWorker();
  // Cron refresh token Shopee (app chính + Hubsell Ads) — lưới an toàn cạnh
  // lazy-refresh, quét DB lọc token sắp hết hạn rồi làm mới có giãn cách.
  startTokenRefreshWorker();
  // Dọn log kỹ thuật xoay vòng 7/30 ngày.
  startLogCleanupWorker();
  // Đẩy tồn khả dụng đa sàn — tiêu thụ bảng stock_push_jobs: bộ chạy theo gian +
  // lưới quét (workers/stock-queue.ts).
  startStockPushScheduler();
  // Đối soát tồn sàn ↔ Hubsell mỗi 6h cho gian đang bật đồng bộ.
  startStockReconcileWorker();
  // Sáng thứ 2 đẩy báo cáo tuần qua chuông cho từng chủ shop.
  startWeeklyReportWorker();
  // Tóm tắt cuối ngày Trợ lý quảng cáo (bước 6 sự cố 14/09) — chuông 20h VN.
  startAdsDailySummaryWorker();
  // Tự phát hành hóa đơn cho đơn ĐÃ GIAO (ngủ khi chưa bật MISA): làn theo shop thuê
  // ở database + lưới quét (workers/invoice-lanes.ts, bước 5 lát 8). Vòng chung một
  // cờ RAM của đường cũ đã gỡ ở bước 6c (10/10/2026).
  startInvoiceLaneScheduler();
  // Yêu cầu xuất hóa đơn bấm tay (bước 5 lát 9): lưới quét invoice_requests gọi làn
  // của shop.
  startInvoiceRequestScheduler();
  // Hỏi trạng thái hóa đơn với nhà cung cấp / CQT (meInvoice không có webhook): vòng
  // quét theo giờ hỏi kế tiếp qua adapter (workers/invoice-cqt-follow.ts, bước 5 lát
  // 12). Vòng 12 giờ gọi thẳng MISA của đường cũ đã gỡ ở bước 6c (10/10/2026).
  startInvoiceCqtFollowWorker();
  // Tra lại các tờ hóa đơn gửi đi mà chưa rõ kết quả (bước 5 lát 6b).
  startInvoiceUnknownRecheckWorker();
  // Nhắc hạn kê khai thuế quý qua chuông.
  startTaxDeadlineReminderWorker();
  // Nhắc gia hạn kỳ dịch vụ Lazada (app ISV: token sống theo kỳ đăng ký 6 tháng).
  startLazadaRenewalReminderWorker();
  // Nhắc hạn gói Hubsell (thư billing@ + chuông) 7 ngày / 1 ngày trước hạn.
  startSubscriptionReminderWorker();
  // Nhắc khách mới đăng ký 1 ngày mà chưa nối gian (thư noreply@, anh Trung 09/10).
  startOnboardingReminderWorker();
  // Gửi nốt thư báo tính năng app 1.4.2 mỗi ngày 50 thư (anh Trung 06/11 — Zoho chặn khi gửi dồn).
  startFeatureAnnounceDripWorker();
  // Lưới an toàn tự xuất HĐĐT bán gói + gửi PDF cho khách (06/10): nhặt bút
  // toán lỡ sau restart / MISA lỗi tạm / chờ cấp số / mail lỗi.
  startHqInvoiceAutoWorker();
  // Bồi đơn tài khoản trial reviewer (Xét duyệt app TikTok 16/09, 10-12 ngày) —
  // tắt bằng REVIEWER_DEMO_TOPUP_MINUTES=0 khi có kết quả.
  startReviewerDemoTopupWorker();
  // Radar sức chứa HQ: snapshot + kiểm mốc 2 lần/ngày (chỉ ghi DB, trang HQ tự đỏ).
  startHealthWatchWorker();
  // Thước đo câu lệnh: chụp chênh pg_stat_statements mỗi giờ cho thẻ HQ "Câu lệnh đọc đĩa nhiều nhất".
  startDbStatementWatchWorker();
  // Dựng chỉ mục còn thiếu trên bảng lớn vào khung giờ vắng (28/12/2026, services/online-index.ts).
  startOnlineIndexWorker();
  // Danh mục sản phẩm: gian vừa nối kéo ngay, làm mới mỗi đêm (anh Trung 28/09).
  startProductCatalogSyncWorker();
  // Sổ cái đơn (giai đoạn 1 kiến trúc quy mô): tính lại dòng trigger đánh dấu,
  // tạo phân mảnh tháng, đối soát đêm sổ ↔ đơn gốc.
  startOrderLedgerWorker();
  // Video đóng hàng (18/11/2026): gộp giờ đã quay theo ngày + gán hạn giữ theo trạng thái đơn + video tới
  // hạn CHẠY BÓNG (không xóa tệp) — PACK_VIDEO_DELETE_ENABLED=1 mới xóa thật; PACK_VIDEO_JANITOR_OFF=1 tắt.
  startPackVideoJanitorWorker();
  // Hubsell Packing lát 2: gắn video cũ vào đơn cho tài khoản vừa mở Hubsell (một câu nhỏ mỗi phút).
  startPackingRematchWorker();
  // Tự trả lời đánh giá theo số sao — mỗi shop 1 lần/ngày (anh Trung 10/10).
  startReviewAutoReplyWorker();
  // Bù id lá sàn cho dòng đơn cũ 90 ngày (Lát 2 cây sản phẩm sàn, anh Trung 18/10) —
  // một gian một lúc, hỏi sàn 50 đơn/lượt, nghỉ 2 s; tắt ORDER_LINE_ID_BACKFILL_OFF=1.
  startLineIdBackfillWorker();
  // Sao chép sản phẩm: hỏi lại TikTok bài "Chờ sàn duyệt" mỗi 10 phút (anh Trung 29/10).
  startListingCopyReviewWorker();
  // Tự điền mã vạch quản lý cho sản phẩm kho có từ trước 05/11/2026 (anh Trung: "Máy tự điền chậm") —
  // 100 dòng / 15 giây, nhớ tiến độ ở maintenance_jobs, xong là thôi; tắt PRODUCT_BARCODE_BACKFILL_OFF=1.
  startProductBarcodeBackfillWorker();
  // Kho chuẩn quốc tế, lát 1 CHẠY BÓNG (12/11/2026): bộ đếm "đang giữ cho đơn" — ngày chuyển một lần,
  // quét bù đơn đã giao / gian không còn hoạt động mỗi 2 phút, đối chiếu mỗi ngày. Chưa màn nào đọc,
  // số đẩy sàn không dùng; tắt STOCK_COMMITTED_OFF=1.
  startStockCommittedWorker();
  // Tạo flash sale tự động (23/12/2026, docs/FLASH-SALE-TU-DONG.md): vé theo gian ở flash_sale_channels,
  // tới mốc của từng chiến dịch mới đưa lên sàn. Từ 29/12/2026 Shopee GỬI SÀN THẬT, TikTok còn chạy thử (run.ts ›
  // flashSaleMode); FLASH_SALE_MODE=shadow ép mọi sàn về chạy thử; tắt hẳn FLASH_SALE_OFF=1.
  startFlashSaleWorker();
}
