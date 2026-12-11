// ============================================================
// HÀNG ĐỢI BỀN — phần cấu hình THUẦN (không mở kết nối), có test riêng.
// Thiết kế: docs/HANG-DOI-BEN.md. Module chạy thật: lib/queue.ts.
//
// Tên hàng đợi ở đây phải khớp các hàng đợi đã tạo trong migration
// 20261001200000_queue_foundation — ứng dụng chạy pg-boss với migrate:false và
// KHÔNG tạo hàng đợi lúc chạy, nên thêm hàng đợi = thêm migration + thêm tên ở đây.
// ============================================================

import type { HubsellRole } from "../workers";

/** Schema của pg-boss trong database (tách khỏi "public" của Prisma). */
export const QUEUE_SCHEMA = "pgboss";

export const QUEUES = {
  /** Sự kiện đơn từ sàn — khóa sàn:mã shop:mã đơn, gộp theo khóa. */
  evtOrder: "evt.order",
  /** Sự kiện ủy quyền / thu hồi ủy quyền gian. */
  evtAuth: "evt.auth",
  /** Việc sự kiện sàn hỏng sau khi hết lượt thử. */
  evtDead: "evt.dead",
  /** Đẩy hết tồn đang chờ của một gian — khóa mã gian, gộp theo khóa. */
  stockChannel: "stock.channel",
  /** Đọc lại tồn Shopee sau khi đẩy (việc hẹn giờ). */
  stockVerify: "stock.verify",
  /** Việc đẩy tồn hỏng sau khi hết lượt thử. */
  stockDead: "stock.dead",
  /**
   * Tín hiệu "shop này vừa có yêu cầu phát hành hóa đơn" — khóa mã chủ shop, gộp
   * theo khóa. Việc chỉ gọi làn của shop rồi trả về (bước 5 lát 9); không có hàng
   * đợi lỗi vì mất tín hiệu thì lưới quét invoice_requests nhặt.
   */
  invoiceIssue: "invoice.issue",
  /**
   * Sao chép sản phẩm lên gian đích (29/10/2026, docs/SAO-CHEP-SAN-PHAM.md mục 4):
   * mỗi gian đích một việc {targetId}, policy standard, việc ngắn chạy trong handler.
   */
  listingCopy: "listing.copy",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUES: readonly QueueName[] = Object.values(QUEUES);

/** Hàng đợi lỗi — có việc nằm trong đây là có việc cần người xem. */
export const DEAD_QUEUES: readonly QueueName[] = [QUEUES.evtDead, QUEUES.stockDead];

/**
 * Hàng đợi mà việc CHẠY XONG thì RỜI BẢNG NGAY, không nằm lại ở trạng thái "đã
 * xong" (lát 4.1, 11/12/2026 — docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.6).
 *
 * Vì sao: phần giám sát của pg-boss mỗi phút đếm lại CẢ bảng việc, và hai câu
 * theo khóa (ghi đè việc đang chờ, tìm việc còn sống) cũng quét cả bảng. Bảng
 * riêng của evt.order giữ 1–2 ngày việc đã xong = 174 nghìn dòng / 108 MB; đo
 * prod 23:08 11/12: 107,6 MB đọc đĩa MỖI PHÚT chỉ để đếm. Việc xong rời bảng thì
 * bảng chỉ còn việc đang sống (chờ / đang chạy / hỏng hẳn) — cỡ bảng theo việc
 * tồn, không theo lưu lượng × số ngày giữ.
 *
 * Mất gì: không còn xem lại việc đã xong trong bảng hàng đợi. Nguồn tra soát
 * của sự kiện đơn là webhook_events (trạng thái, số lượt, lỗi, giờ xử lý). Việc
 * HỎNG vẫn nằm lại đủ hạn giữ của hàng đợi để soi.
 *
 * Chỉ evt.order: hàng đợi khác ở bảng chung ít việc (5 MB), giữ 7 ngày như cũ.
 * Tắt gấp: QUEUE_KEEP_DONE=1 ở worker → việc xong nằm lại như trước.
 */
export const DROP_DONE_QUEUES: readonly QueueName[] = [QUEUES.evtOrder];

export function dropsDoneJobs(name: QueueName, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.QUEUE_KEEP_DONE ?? "").trim() === "1") return false;
  return DROP_DONE_QUEUES.includes(name);
}

/** Một việc trong lô, đúng lượt chạy đã nhận (để lệnh xóa chỉ trúng lượt này). */
export interface BatchJob<T> {
  id: string;
  data: T;
  retryCount: number;
}

export type BatchResult =
  | { id: string; status: "completed" }
  | { id: string; status: "failed"; output: { message: string } };

/**
 * Chạy một lô việc và trả kết quả từng việc cho pg-boss. Việc hỏng không kéo
 * việc khác trong lô.
 *
 * `dropDone` (chỉ truyền cho hàng đợi ở DROP_DONE_QUEUES): MỘT lệnh xóa cho mọi
 * việc vừa xong của lô, gọi TRƯỚC khi trả kết quả. Sau đó pg-boss vẫn chạy câu
 * "đánh dấu xong" của nó nhưng không còn dòng nào để đánh dấu. Lệnh xóa hỏng thì
 * chỉ ghi log: việc được đánh dấu xong như cũ và lượt dọn hằng ngày xóa sau —
 * không bao giờ biến một việc đã chạy xong thành việc hỏng.
 */
export async function settleBatch<T>(
  name: string,
  jobs: readonly BatchJob<T>[],
  handler: (job: BatchJob<T>) => Promise<void>,
  dropDone: ((done: { id: string; retryCount: number }[]) => Promise<unknown>) | null
): Promise<BatchResult[]> {
  const results = await Promise.all(
    jobs.map(async (job): Promise<BatchResult> => {
      try {
        await handler({ id: job.id, data: job.data, retryCount: job.retryCount });
        return { id: job.id, status: "completed" };
      } catch (err) {
        const message = String((err as Error)?.message ?? err).slice(0, 2000);
        console.error(`[Queue] ${name} việc ${job.id} hỏng (lượt ${job.retryCount + 1}): ${message}`);
        return { id: job.id, status: "failed", output: { message } };
      }
    })
  );
  if (dropDone) {
    const done = jobs
      .filter((_, i) => results[i].status === "completed")
      .map((job) => ({ id: job.id, retryCount: job.retryCount }));
    if (done.length > 0) {
      try {
        await dropDone(done);
      } catch (err) {
        console.warn(
          `[Queue] ${name}: không xóa được ${done.length} việc đã xong, để lượt dọn hằng ngày xóa — ${(err as Error)?.message ?? err}`
        );
      }
    }
  }
  return results;
}

/**
 * Số kết nối pg-boss tự mở ở tiến trình worker. MẶC ĐỊNH TỰ CHỌN 2: đo trên
 * Supabase 01/10/2026 hai kết nối xử lý 4.000 việc/giây, và trần chế độ phiên
 * của bộ gộp là 30 cho mọi tiến trình (web 5 + worker 3 đã dùng; lúc deploy bản
 * cũ và mới cùng sống). Đổi bằng QUEUE_POOL_MAX.
 */
export const DEFAULT_WORKER_POOL_MAX = 2;
/**
 * Tiến trình web chỉ GỬI việc, và gửi qua kết nối sẵn có của Prisma (xem
 * enqueue ở lib/queue.ts). Pool riêng của pg-boss ở web chỉ để thư viện đọc
 * danh sách hàng đợi; 1 kết nối, tự trả khi nghỉ (đo 01/10: nghỉ 12 giây còn 0).
 */
export const WEB_POOL_MAX = 1;

/**
 * Số việc evt.order chạy cùng lúc ở MỘT tiến trình worker. MẶC ĐỊNH TỰ CHỌN 4
 * (anh Trung nhận làm mặc định 01/10/2026): trước giai đoạn 2 Shopee chạy 1
 * luồng, TikTok 3 làn, và worker có 3 kết nối database. Đổi bằng
 * QUEUE_EVT_ORDER_CONCURRENCY.
 */
export const DEFAULT_EVT_ORDER_CONCURRENCY = 4;

export function evtOrderConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.QUEUE_EVT_ORDER_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEFAULT_EVT_ORDER_CONCURRENCY;
}

/**
 * Tổng số lượt chạy của một việc evt.order trước khi sang hàng đợi lỗi: 1 lượt
 * đầu + retryLimit 2 khai ở migration queue_foundation. Chỉ dùng cho câu chữ
 * cảnh báo; số lượt thật do cấu hình hàng đợi trong database quyết định.
 */
export const EVT_ORDER_MAX_ATTEMPTS = 3;

// ---------- Đẩy tồn (giai đoạn 2 bước 4 — docs/HANG-DOI-BEN.md mục 4.5) ----------

/**
 * Số GIAN được đẩy tồn cùng lúc ở MỘT tiến trình worker (trước bước 4: 1 gian
 * một lúc). MẶC ĐỊNH TỰ CHỌN 4 (anh Trung nhận làm mặc định 02/10/2026), lấy
 * bằng số của evt.order; một lượt đẩy tồn phần lớn thời gian là chờ sàn trả lời
 * và nghỉ giãn nhịp, ít dùng kết nối database. Đổi bằng QUEUE_STOCK_CHANNEL_CONCURRENCY.
 */
export const DEFAULT_STOCK_CHANNEL_CONCURRENCY = 4;

export function stockChannelConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.QUEUE_STOCK_CHANNEL_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEFAULT_STOCK_CHANNEL_CONCURRENCY;
}

/**
 * Hạn thuê một gian, giây. Tiến trình đang đẩy một gian giữ gian đó bằng chính
 * các dòng stock_push_jobs ở RUNNING của lô nó đã nhận; dòng RUNNING lâu hơn
 * hạn này coi là mồ côi (tiến trình cầm nó đã chết) và được trả về hàng chờ.
 * MẶC ĐỊNH TỰ CHỌN 300 giây (anh Trung nhận làm mặc định 02/10/2026): một lô 30 dòng bình thường xong trong 1–2 phút
 * (giãn 0,4 giây + một lệnh gọi sàn mỗi dòng). Số này đặt lúc lệnh gọi sàn chưa
 * có thời hạn chờ; từ bước 6a mỗi lệnh có hạn 30 giây, hạn thuê giữ nguyên tới khi
 * đo thời gian trọn một lô (docs/HANG-DOI-BEN.md mục 4.7).
 */
export const STOCK_PUSH_LEASE_SECONDS = 300;

/**
 * Nhịp lưới quét dòng tới hạn, giây. Mặc định 5 — bằng nhịp vòng quét trước giai
 * đoạn 2, nên trường hợp xấu nhất (tín hiệu qua hàng đợi không tới) vẫn không
 * chậm hơn trước. Đổi bằng STOCK_SWEEP_SECONDS.
 */
export const DEFAULT_STOCK_SWEEP_SECONDS = 5;

export function stockSweepSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.STOCK_SWEEP_SECONDS);
  return Number.isFinite(n) && n >= 1 && n <= 3600 ? n : DEFAULT_STOCK_SWEEP_SECONDS;
}

/** Tham số trong chuỗi kết nối chỉ Prisma hiểu — thư viện `pg` nhận vào sẽ hiểu sai hoặc cảnh báo. */
const PRISMA_ONLY_PARAMS = [
  "schema",
  "connection_limit",
  "pool_timeout",
  "statement_cache_size",
  "pgbouncer",
  "sslmode",
];

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface QueueConnection {
  connectionString: string;
  /** undefined = không TLS (database trên máy mình). */
  ssl: { rejectUnauthorized: false } | undefined;
}

/**
 * Chuỗi kết nối cho pool riêng của pg-boss. QUEUE_DATABASE_URL đặt thì dùng
 * (để sau này trỏ pg-boss sang cổng 6543 — chế độ giao dịch của bộ gộp — mà
 * không sửa mã), không thì dùng DATABASE_URL.
 *
 * TLS: database không nằm trên máy mình thì mã hóa đường truyền nhưng KHÔNG
 * kiểm chuỗi chứng chỉ — đúng hành vi Prisma đang chạy với sslmode=require
 * (chứng chỉ của bộ gộp Supabase do CA riêng của họ ký). sslmode=disable trong
 * chuỗi thì tắt TLS.
 */
export function resolveQueueConnection(env: NodeJS.ProcessEnv = process.env): QueueConnection | null {
  const raw = (env.QUEUE_DATABASE_URL ?? "").trim() || (env.DATABASE_URL ?? "").trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) return null;
  const sslmode = url.searchParams.get("sslmode");
  for (const key of PRISMA_ONLY_PARAMS) url.searchParams.delete(key);
  const useTls = sslmode ? sslmode !== "disable" : !LOCAL_HOSTS.has(url.hostname);
  return {
    connectionString: url.toString(),
    ssl: useTls ? { rejectUnauthorized: false } : undefined,
  };
}

export interface QueueRoleOptions {
  /** Số kết nối tối đa của pool riêng pg-boss. */
  max: number;
  /** Chạy phần giám sát của pg-boss (trả việc quá hạn giữ, dọn việc cũ, đếm hàng đợi). */
  supervise: boolean;
  /** Tiến trình này có nhận việc để xử lý không. */
  consumes: boolean;
  /**
   * Giữ một kết nối LISTEN để được đánh thức ngay khi có việc (mục 3.5 docs). Chỉ
   * tiến trình nhận việc mới cần; web không bao giờ nghe.
   */
  listenNotify: boolean;
}

// ---------- Nhịp hỏi việc (đổi 08/10/2026 vì băng thông Render — docs mục 3.5) ----------
//
// Số đo 05–08/10/2026 (scripts/pgboss-egress-probe.ts): mỗi câu hỏi việc gửi ~1,1 KB
// lên Supabase, Render tính là băng thông ra; số câu/giây = Σ (số vòng ÷ nhịp hỏi).
// Cấu hình cũ (0,5 / 2 giây, ba hàng đợi 2 vòng) = 15 KB/giây = 55 MB/giờ lúc TRỐNG.
// Cách giảm: (1) nhịp hỏi thưa hơn ở dưới, (2) bật LISTEN/NOTIFY — có listener thì
// nhịp hỏi chỉ là lưới đỡ 30 giây, việc mới được đánh thức ngay (đo local: 110–160 ms).
// Đo với cả hai: 1,7 KB/giây = 6,4 MB/giờ. Mất listener thì pg-boss tự về nhịp ở dưới.

/**
 * Hàng đợi sự kiện đơn + đẩy tồn: việc đến từ webhook sàn, chậm thêm nửa giây không
 * ai thấy (một lượt kéo đơn mất vài giây). MẶC ĐỊNH TỰ CHỌN 1 giây (cũ 0,5).
 */
export const POLL_FAST_SECONDS = 1;
/**
 * Ủy quyền / hàng đợi lỗi / đối soát tồn (việc hẹn giờ sau 3 phút): không gấp tới
 * từng giây. MẶC ĐỊNH TỰ CHỌN 5 giây (cũ 2).
 */
export const POLL_SLOW_SECONDS = 5;
/**
 * Tín hiệu hóa đơn bấm tay: chỗ duy nhất khách ngồi chờ vòng xoay → GIỮ mức thấp
 * nhất thư viện cho (0,5 giây). Băng thông giảm ở chỗ khác: 1 vòng thay vì 2
 * (việc chỉ là tín hiệu, trả về ngay, vòng thứ hai không thêm được gì).
 */
export const POLL_MANUAL_SECONDS = 0.5;

/**
 * Nhịp hỏi LƯỚI ĐỠ khi hàng đợi có LISTEN/NOTIFY đang hoạt động. Mặc định 30 giây =
 * mặc định của pg-boss 12 (`notifyPollingIntervalSeconds`); không phải căn cứ đo.
 * Đổi bằng QUEUE_NOTIFY_POLL_SECONDS (0,5–3600).
 */
export const DEFAULT_NOTIFY_POLL_SECONDS = 30;

export function notifyPollSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.QUEUE_NOTIFY_POLL_SECONDS);
  return Number.isFinite(n) && n >= 0.5 && n <= 3600 ? n : DEFAULT_NOTIFY_POLL_SECONDS;
}

export interface WorkerLoopOptions {
  /** Số vòng lấy việc (tối đa 2). */
  loops: number;
  /** Số việc mỗi vòng lấy một lượt; các việc trong lô chạy song song. */
  batchSize: number;
  /** Lô về đầy thì lấy lô kế ngay, không chờ nhịp hỏi. Thư viện bỏ qua khi lô = 1. */
  burstWhenBatchFull: boolean;
  /**
   * Chỉ đặt khi lô = 1: số việc sẵn sàng (số đếm sẵn của hàng đợi) vượt mức này thì
   * xong việc nào lấy việc kế ngay, tới khi một lượt lấy về rỗng.
   */
  burstWhenReadyExceeds?: number;
}

/**
 * Cách chia vòng lấy việc cho một hàng đợi theo số việc chạy cùng lúc.
 *
 * VÌ SAO có burstWhenReadyExceeds (đo prod 09/12/2026, pg-boss 12.35.1): xong một
 * lô, vòng lấy việc NGỦ hết nhịp hỏi rồi mới lấy lô kế — có NOTIFY thì nhịp đó là
 * lưới đỡ 30 giây, và NOTIFY chỉ phát lúc GỬI việc, không phát lúc việc hẹn giờ tới
 * hạn. Hàng đợi lô > 1 thoát nhờ burstWhenBatchFull; hàng đợi lô = 1 (stock.verify,
 * evt.auth, evt.dead, invoice.issue) thì thư viện bỏ qua cờ đó, nên "1 việc một
 * lúc" thành "1 việc mỗi 30 giây". Một khách sửa tồn 659 SKU lúc 12:42 → stock.verify
 * rút đúng 20 việc / 10 phút (mỗi việc chạy 0,16 giây), cần hơn 5 giờ, HQ báo đỏ.
 *
 * Mức 1 = mức thấp nhất thư viện cho: còn từ 2 việc sẵn sàng là rút liên tục. Số
 * đếm do phần giám sát cập nhật ~1 phút một lần nên vào nhịp rút chậm nhất ~2 phút
 * sau khi việc dồn; thoát ngay khi một lượt lấy về rỗng (không quay vòng rỗng).
 */
export function workerLoopOptions(concurrency: number): WorkerLoopOptions {
  const n = Math.max(1, Math.floor(concurrency));
  const loops = Math.min(2, n);
  const batchSize = Math.ceil(n / loops);
  return batchSize > 1
    ? { loops, batchSize, burstWhenBatchFull: true }
    : { loops, batchSize, burstWhenBatchFull: false, burstWhenReadyExceeds: 1 };
}

/**
 * Nghỉ sau MỖI việc đối soát tồn Shopee (stock.verify), mili-giây. Mỗi việc là một
 * lệnh đọc tồn và hàng đợi này chưa đi qua cổng giãn nhịp theo shop; khi rút việc
 * dồn liên tục (workerLoopOptions) mà không nghỉ thì một gian nhận ~6 lệnh / giây
 * (việc chạy 0,16 giây). 400 = đúng PACE_MS của chiều đẩy tồn
 * (integrations/stock-push-worker.ts): việc đối soát sinh ra từ lượt đẩy, nên đọc
 * lại không nhanh hơn nhịp đã đẩy lên cùng gian. Trần của hàng đợi này vì thế
 * ~1,8 việc / giây (~6.400 việc / giờ) cho MỌI gian cộng lại — vượt mức đó phải
 * đưa đối soát qua cổng theo shop, không phải chỉnh số này.
 */
export const STOCK_VERIFY_PACE_MS = 400;

/**
 * Đường lui: QUEUE_LISTEN_NOTIFY=off ở worker thì không giữ kết nối LISTEN, chỉ
 * còn nhịp hỏi ở trên (= 28,5 MB/giờ đo local). Mặc định bật.
 */
export function listenNotifyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.QUEUE_LISTEN_NOTIFY ?? "").trim().toLowerCase();
  return !(raw === "off" || raw === "0" || raw === "false");
}

/**
 * Cấu hình theo vai tiến trình: worker / all giám sát + xử lý việc; web chỉ gửi.
 * Chỉ MỘT nơi cần giám sát; nhiều worker cùng giám sát vẫn an toàn (pg-boss tự
 * nhường nhau bằng khóa trong database).
 */
export function queueOptionsForRole(
  role: HubsellRole,
  env: NodeJS.ProcessEnv = process.env
): QueueRoleOptions {
  if (role === "web") return { max: WEB_POOL_MAX, supervise: false, consumes: false, listenNotify: false };
  const n = Number(env.QUEUE_POOL_MAX);
  const max = Number.isInteger(n) && n >= 1 && n <= 10 ? n : DEFAULT_WORKER_POOL_MAX;
  return { max, supervise: true, consumes: true, listenNotify: listenNotifyEnabled(env) };
}

/**
 * Số SHOP được tự phát hành cùng lúc ở MỘT tiến trình worker. MẶC ĐỊNH TỰ CHỌN 2
 * (anh Trung chốt 01/10/2026, mục 3.8): khóa ứng dụng với nhà cung cấp là khóa
 * chung của Hubsell, nhiều shop bắn cùng lúc là dồn vào một hạn mức chưa có số.
 * Đổi bằng INVOICE_LANE_CONCURRENCY.
 */
export const DEFAULT_INVOICE_LANE_CONCURRENCY = 2;

export function invoiceLaneConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.INVOICE_LANE_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEFAULT_INVOICE_LANE_CONCURRENCY;
}

/**
 * Web chờ kết quả một yêu cầu đơn lẻ tối đa chừng này giây. MẶC ĐỊNH TỰ CHỌN 25:
 * một tờ bình thường xong trong 1–4 giây (tín hiệu ~0,5 giây + một lệnh phát hành
 * 0,35–0,6 giây trên sandbox); 25 giây đủ cho một tờ gặp nhà cung cấp chậm mà vẫn
 * dưới mức trình duyệt / proxy cắt request. Đổi bằng INVOICE_SINGLE_WAIT_SECONDS.
 */
export const DEFAULT_INVOICE_SINGLE_WAIT_SECONDS = 25;

export function invoiceSingleWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.INVOICE_SINGLE_WAIT_SECONDS);
  return (Number.isFinite(n) && n >= 1 && n <= 120 ? n : DEFAULT_INVOICE_SINGLE_WAIT_SECONDS) * 1000;
}

/**
 * Nhịp lưới quét yêu cầu bấm tay tới hạn, giây. Mặc định 5 (docs 4.6 B — bằng lưới
 * quét đẩy tồn): tín hiệu pg-boss không tới thì chủ shop chờ thêm nhiều nhất chừng
 * này. Câu quét đi theo chỉ mục riêng phần chỉ chứa dòng chờ. Đổi bằng
 * INVOICE_REQUEST_SWEEP_SECONDS.
 */
export const DEFAULT_INVOICE_REQUEST_SWEEP_SECONDS = 5;

export function invoiceRequestSweepSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.INVOICE_REQUEST_SWEEP_SECONDS);
  return Number.isFinite(n) && n >= 1 && n <= 3600 ? n : DEFAULT_INVOICE_REQUEST_SWEEP_SECONDS;
}
