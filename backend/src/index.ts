import "dotenv/config";
import fs from "fs";
import http from "http";
import https from "https";
import { createApp } from "./app";
import { backfillInvoiceSecrets } from "./integrations/invoice/config-secrets";
import { stopProductCatalogSync } from "./workers/product-catalog-sync";
import { startMemoryWatch } from "./lib/memory-watch";
import { startScoreboard } from "./services/request-scoreboard-store";
import { startRuntimeSwitches } from "./services/runtime-switch-store";
import { ingestPoolSize } from "./lib/db-url";
import { ingestLaneEnabled, packingLaneEnabled, packingLanePool } from "./lib/prisma";
import { probeLightLane } from "./lib/light-lane";
import { installProcessNet } from "./lib/process-net";
import { startQueue, stopQueue } from "./lib/queue";
import { checkSecretBoxAtBoot, secretBoxEnabled } from "./lib/secret-box";
import { startNotificationSseBridge } from "./services/notifications";
import { resolveHubsellRole, startAllWorkers } from "./workers";
import { registerEventQueueWorkers } from "./workers/event-queue";
import { registerStockQueueWorkers, stopStockRunners } from "./workers/stock-queue";
import { registerInvoiceQueueWorkers, stopInvoiceLanes } from "./workers/invoice-lanes";
import { registerListingCopyQueueWorkers } from "./workers/listing-copy-queue";

// Lưới cấp tiến trình (lát S4 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): một lỗi bất đồng bộ không ai bắt được ghi log
// + đếm thay vì làm cả tiến trình thoát. Gắn sớm nhất có thể, cho mọi vai (web, worker).
installProcessNet();

// Công tắc đổi được lúc đang chạy (lát S5): nạp bảng platform_switches ngay và 30 giây một lần, cho mọi vai.
startRuntimeSwitches();

const PORT = Number(process.env.PORT) || 4000;

// ============================================================
// VAI TIẾN TRÌNH (HUBSELL_ROLE, 12/09/2026) — xem workers/index.ts.
//   all (mặc định): web + worker cùng tiến trình (production hôm nay).
//   web           : chỉ API + SSE, không worker.
//   worker        : chỉ worker nền, KHÔNG mở cổng HTTP (Render Background Worker).
// Worker khởi động ở đây (KHÔNG ở app.ts) để test dựng createApp() không gọi API sàn.
// ============================================================
const role = resolveHubsellRole();
console.log(`[Role] Tiến trình chạy vai "${role}"`);
// Heap limit + canh đỉnh RAM (lib/memory-watch.ts) — sự cố OOM 19–22/09/2026.
startMemoryWatch();

// ============================================================
// MÃ HÓA BÍ MẬT TRONG DB (19/09/2026 — lib/secret-box.ts). Kiểm NGAY lúc khởi
// động, TRƯỚC khi mở cổng / chạy worker: SECRET_ENC_KEYS sai định dạng (hoặc
// SECRET_ENC_REQUIRED=1 mà thiếu khóa) thì ném lỗi cho tiến trình DỪNG — Render
// giữ bản đang chạy; thà không lên còn hơn lên mà ghi mật khẩu khách ra chữ thường.
// Có khóa → chuyển đổi dữ liệu cũ ở nền (lặp lại vô hại, an toàn khi nhiều tiến
// trình cùng chạy — xem backfillInvoiceSecrets). Log chỉ in SỐ ĐẾM.
// ============================================================
console.log(checkSecretBoxAtBoot());
if (secretBoxEnabled()) {
  void backfillInvoiceSecrets()
    .then((r) =>
      console.log(
        `[SecretBox] Chuyển đổi bí mật NCC hóa đơn: quét ${r.scanned} ô, mã hóa ${r.encrypted}, lỗi ${r.failed}` +
          (r.failed > 0 ? " ⚠️ có ô không xử lý được (thiếu khóa cũ trong SECRET_ENC_KEYS?) — ĐÃ GIỮ NGUYÊN, không ghi đè" : "")
      )
    )
    .catch((err) => console.error(`[SecretBox] Chuyển đổi lỗi: ${(err as Error).message}`));
}

// ============================================================
// HÀNG ĐỢI BỀN (giai đoạn 2 — lib/queue.ts, docs/HANG-DOI-BEN.md). Khởi động ở
// MỌI vai: web chỉ gửi việc, worker / all nhận việc + giám sát. Không chờ và
// không ném: hàng đợi hỏng (vd migration chưa áp) chỉ ghi log "[Queue] KHÔNG
// khởi động được", ứng dụng vẫn lên.
// Sẵn sàng rồi mới đăng ký worker nhận việc; ở vai web việc đăng ký tự bỏ qua:
//   · sự kiện từ sàn (evt.order / evt.auth / evt.dead) — workers/event-queue.ts
//   · đẩy tồn (tín hiệu stock.channel + đối soát stock.verify) — workers/stock-queue.ts
//   · hóa đơn bấm tay (tín hiệu invoice.issue) — workers/invoice-lanes.ts
// Việc đẩy tồn tự nó KHÔNG phụ thuộc hàng đợi này lên hay không: bộ chạy theo
// gian + lưới quét khởi động ở startAllWorkers và đọc thẳng bảng stock_push_jobs.
// ============================================================
void startQueue(role)
  .then(async (ok) => {
    if (!ok) return;
    await registerEventQueueWorkers();
    await registerStockQueueWorkers();
    await registerInvoiceQueueWorkers();
    await registerListingCopyQueueWorkers();
  })
  .catch((err) => console.error("[Queue] Không đăng ký được worker:", (err as Error).message));

if (role === "worker" || role === "all") {
  startAllWorkers();
}

/** Render cho 30 giây từ SIGTERM tới SIGKILL — dành 20 giây cho việc đang chạy xong. */
const QUEUE_STOP_TIMEOUT_MS = 20_000;

if (role === "worker") {
  // Không có HTTP — giữ tiến trình sống bằng chính các timer worker (timer đã
  // unref nên cần một mỏ neo); thoát êm khi Render gửi SIGTERM lúc deploy.
  const anchor = setInterval(() => {}, 60 * 60 * 1000);
  let stopping = false;
  const shutdown = (sig: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[Role] Worker nhận ${sig} — dừng`);
    clearInterval(anchor);
    // Chờ việc của hàng đợi bền đang chạy xong rồi mới thoát; việc chưa xong
    // không mất (hết hạn giữ thì được trả lại hàng chờ). Bộ chạy đẩy tồn dừng sau
    // dòng đang đẩy và trả các dòng chưa đụng tới về hàng chờ. Chốt cứng phòng treo.
    setTimeout(() => process.exit(0), QUEUE_STOP_TIMEOUT_MS + 2_000).unref();
    void Promise.allSettled([
      stopQueue(QUEUE_STOP_TIMEOUT_MS),
      stopStockRunners(QUEUE_STOP_TIMEOUT_MS),
      // Kéo danh mục (lát 3.7): trả gian đang dở về hàng chờ, khỏi kẹt 60' (03/11/2026).
      stopProductCatalogSync(),
      // Làn hóa đơn (lát 8): dừng sau tờ đang dở, hẹn lại ngay, trả làn.
      stopInvoiceLanes(QUEUE_STOP_TIMEOUT_MS),
    ]).finally(() =>
      process.exit(0)
    );
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  console.log("✅ Hubsell worker đang chạy (không mở cổng HTTP)");
} else {
  startWebServer();
}

/**
 * GIỮ KẾT NỐI RẢNH LÂU HƠN PROXY (13/12/2026 — docs/DONG-GOI-BAN-GIAO.md mục 8).
 *
 * Node mặc định đóng kết nối keep-alive sau 5 giây rảnh. Proxy của Render dùng lại kết nối tới tiến trình web;
 * khi tiến trình khựng vài giây (DB chậm, ghép PDF), request được proxy gửi vào một kết nối đang rảnh sẽ bị Node
 * cắt ngay lúc hết khựng (bộ hẹn giờ 5 giây chạy TRƯỚC khi đọc dữ liệu đang chờ) → proxy trả 502, mã mình không
 * thấy request nên không có dòng log nào. Dựng lại được trên máy local bằng http thuần: rảnh 3 giây + khựng 4 giây
 * → ECONNRESET; đặt 120 giây thì request được phục vụ. Sáng 13/12 Render ghi 19 lỗi 502 cả buổi, 18 lỗi rơi đúng
 * ba phút một khách vừa lấy xong 300 vận đơn và gửi lệnh ghi dấu đã in — hai trong ba lượt mất dấu.
 *
 * 120 giây là SỐ TỰ CHỌN (chưa có số của Render về thời gian proxy giữ kết nối rảnh; chọn dài hơn hẳn 5 giây và
 * hơn mọi cú khựng từng thấy). HTTP_KEEP_ALIVE_MS=0 → về mặc định của Node (đường lui không cần deploy mã).
 * headersTimeout phải lớn hơn keepAliveTimeout, nếu không Node cắt kết nối rảnh theo số nhỏ hơn.
 */
function tuneKeepAlive(server: http.Server): void {
  const raw = process.env.HTTP_KEEP_ALIVE_MS;
  const ms = raw === undefined || raw === "" ? 120_000 : Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) return;
  server.keepAliveTimeout = ms;
  if (server.headersTimeout <= ms) server.headersTimeout = ms + 5_000;
}

function startWebServer(): void {
  const app = createApp();
  // Bảng điểm tốc độ: mỗi phút cộng dồn số đếm request của tiến trình này vào database.
  startScoreboard();
  console.log(
    ingestLaneEnabled
      ? `[DB] Làn webhook BẬT: bể riêng ${ingestPoolSize()} kết nối (INGEST_DB_POOL)`
      : "[DB] Làn webhook tắt: webhook dùng chung bể chính (đặt INGEST_DB_POOL để bật)"
  );
  console.log(
    packingLaneEnabled
      ? `[DB] Làn Hubsell Packing BẬT: bể riêng ${packingLanePool} kết nối (PACKING_DB_POOL)`
      : "[DB] Làn Hubsell Packing tắt: Packing dùng chung bể chính (đặt PACKING_DB_POOL để bật)"
  );
  // Làn nhẹ (tầng C): mở thử một kết nối rồi mới ghi log, để dòng log nói đúng làn có dùng được không.
  void probeLightLane().then((line) => console.log(line));
  // Cầu SSE: worker ở tiến trình khác ghi thông báo vào DB → web đẩy tới trình
  // duyệt đang mở (vai "all" thì notify() đẩy thẳng, cầu chỉ là lưới an toàn).
  startNotificationSseBridge();

  // ============================================================
  // HTTP mặc định; bật HTTPS khi có SSL_KEY_FILE + SSL_CERT_FILE trỏ tới cert hợp lệ.
  //
  // HTTPS cần cho việc test OAuth/webhook TikTok thật ở local: trang callback chạy
  // https://localhost:3000 gọi API — nếu API còn http sẽ bị chặn mixed-content.
  // Tạo cert bằng `bash scripts/gen-certs.sh`. Bỏ trống 2 biến = chạy HTTP như cũ.
  // ============================================================
  const keyFile = process.env.SSL_KEY_FILE;
  const certFile = process.env.SSL_CERT_FILE;
  const hasCertConfig = Boolean(keyFile && certFile);
  const certFilesExist =
    hasCertConfig && fs.existsSync(keyFile!) && fs.existsSync(certFile!);

  if (certFilesExist) {
    const server = https.createServer(
      { key: fs.readFileSync(keyFile!), cert: fs.readFileSync(certFile!) },
      app
    );
    tuneKeepAlive(server);
    server.listen(PORT, () => {
      console.log(`✅ Hubsell backend (HTTPS) đang chạy tại https://localhost:${PORT}`);
      console.log(`   Kiểm tra:  https://localhost:${PORT}/health`);
      console.log(`   (Cert tự ký — mở link trên 1 lần rồi bấm "vẫn tiếp tục" để trình duyệt tin.)`);
    });
  } else {
    const server = http.createServer(app);
    tuneKeepAlive(server);
    server.listen(PORT, () => {
      console.log(`✅ Hubsell backend đang chạy tại http://localhost:${PORT}`);
      console.log(`   Kiểm tra:  http://localhost:${PORT}/health`);
      if (hasCertConfig) {
        console.log(
          `   ⚠️  Đã đặt SSL_KEY_FILE/SSL_CERT_FILE nhưng không thấy file cert → đang chạy HTTP. Chạy: bash scripts/gen-certs.sh`
        );
      }
    });
  }

  // ============================================================
  // LISTENER HTTP PHỤ (mặc định tắt) — chỉ để callback OAuth Shopee tới được.
  //
  // Shopee đăng ký redirect domain http://hubsell.tech (cổng 80, http). Sau khi
  // map hubsell.tech → 127.0.0.1 bằng file hosts, trình duyệt gọi callback vào
  // cổng 80. Server chính vẫn HTTPS :4000 phục vụ frontend; đây chỉ mở thêm một
  // listener HTTP dùng chung `app` cho callback. CHỈ dùng ở LOCAL.
  // ============================================================
  const extraHttpPort = Number(process.env.SHOPEE_CALLBACK_HTTP_PORT) || 0;
  if (extraHttpPort && extraHttpPort !== PORT) {
    const httpServer = http.createServer(app);
    httpServer.on("error", (e) => {
      console.error(
        `   ⚠️  Không mở được cổng HTTP phụ ${extraHttpPort} (callback Shopee): ${
          (e as Error).message
        } — server chính vẫn chạy bình thường.`
      );
    });
    httpServer.listen(extraHttpPort, () => {
      console.log(
        `   ↪ Cổng HTTP phụ cho callback Shopee: http://localhost:${extraHttpPort} (vd http://hubsell.tech)`
      );
    });
  }
}
