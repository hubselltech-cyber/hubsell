// ============================================================
// WORKER HÀNG ĐỢI BỀN — SỰ KIỆN TỪ SÀN (giai đoạn 2, docs/HANG-DOI-BEN.md)
//
// Đăng ký hàm xử lý cho ba hàng đợi pg-boss:
//   · evt.order — "kéo lại đơn X của shop Y": gọi handler của đúng sàn, xong thì
//     đánh dấu mọi dòng webhook_events đang chờ của đơn đó là SUCCESS. Handler
//     ném lỗi → ghi lỗi vào dòng, ném tiếp cho pg-boss tự thử lại theo cấu hình
//     hàng đợi (không tự hẹn giờ ở đây).
//   · evt.auth  — sự kiện ủy quyền / thu hồi ủy quyền: mỗi sự kiện một việc,
//     đánh dấu đúng dòng của nó.
//   · evt.dead  — việc của hai hàng đợi trên đã hết lượt thử: dòng còn chờ →
//     FAILED + cảnh báo cho chủ shop.
//   · Vòng quét dòng mồ côi (không phải hàng đợi): dòng sự kiện đơn PENDING quá
//     lâu mà không còn việc nào sống → xếp lại việc kéo đơn (sweepOrphanOrderEvents).
//
// Không có trạng thái nào trong RAM: nhận việc, hạn giữ, không chạy chồng một
// đơn trên nhiều tiến trình đều do pg-boss lo (evt.order là hàng đợi "gộp theo khóa").
//
// Sàn chuyển sang đường này lần lượt: Lazada (bước 1) → TikTok (bước 2) →
// Shopee (bước 3). Thêm một sàn = thêm một dòng vào mỗi bảng dưới đây, và ĐƯA
// LÊN HAI LẦN: lần một chỉ có worker biết sàn mới (web vẫn đi đường cũ), thấy
// worker bản mới chạy rồi mới bật ở web — xem sự việc 01/10/2026 ở docs mục 4.3.
// MỖI HÀNG ĐỢI CHỈ ĐĂNG KÝ MỘT LẦN, ở tệp này: hai hàm xử lý cùng nhận một
// hàng đợi thì việc rơi vào hàm nào cũng được.
// ============================================================

import { WebhookJobStatus } from "@prisma/client";

import { alertLazadaOrderJobFailed, handleLazadaOrderJob } from "../integrations/lazada/webhook";
import {
  alertShopeeJobFailed,
  handleShopeeAuthJob,
  handleShopeeOrderJob,
} from "../integrations/shopee/webhook-queue";
import {
  alertTiktokJobFailed,
  handleTiktokAuthJob,
  handleTiktokOrderJob,
} from "../integrations/tiktok/webhook-queue";
import { enqueue, hasLiveJob, QUEUES, registerWorker } from "../lib/queue";
import { EVT_ORDER_MAX_ATTEMPTS, evtOrderConcurrency, POLL_FAST_SECONDS, POLL_SLOW_SECONDS } from "../lib/queue-config";
import { prisma } from "../lib/prisma";
import { GATEWAY } from "../config/marketplace-read";
import { isGatewayDefer, type GatewayDeferError } from "../services/marketplace-gateway";
import {
  findStalePendingOrderEvents,
  markEventById,
  markOrderEventsDone,
  markOrderEventsError,
  markOrderEventsFailed,
  orderEventKey,
  type AuthEventJob,
  type OrderEventJob,
  type OrderEventSource,
} from "../services/webhook-inbox";

/** Trả ghi chú khi không có gì để làm (lưu vào dòng sự kiện để tra soát), null khi xử lý trọn vẹn. */
type OrderHandler = (job: OrderEventJob) => Promise<string | null>;
type AuthHandler = (job: AuthEventJob) => Promise<string | null>;
/** `orderId` null = sự kiện ủy quyền (không gắn đơn). */
type FailureAlert = (shopId: string, orderId: string | null, attempts: number, message: string) => Promise<void>;

const ORDER_HANDLERS: Partial<Record<OrderEventSource, OrderHandler>> = {
  LAZADA: (job) => handleLazadaOrderJob(job.shopId, job.orderId),
  TIKTOK: (job) => handleTiktokOrderJob(job.shopId, job.orderId, job.eventType),
  SHOPEE: (job) => handleShopeeOrderJob(job.shopId, job.orderId, job.trackingNo),
};

const AUTH_HANDLERS: Partial<Record<OrderEventSource, AuthHandler>> = {
  TIKTOK: (job) => handleTiktokAuthJob(job.shopId),
  SHOPEE: (job) => handleShopeeAuthJob(job.shopId),
};

const FAILURE_ALERTS: Partial<Record<OrderEventSource, FailureAlert>> = {
  // Lazada chỉ có sự kiện đơn đi qua hàng đợi.
  LAZADA: (shopId, orderId, attempts, message) =>
    orderId ? alertLazadaOrderJobFailed(shopId, orderId, attempts, message) : Promise.resolve(),
  TIKTOK: alertTiktokJobFailed,
  SHOPEE: alertShopeeJobFailed,
};

const errorMessage = (err: unknown): string => String((err as Error)?.message ?? err);

/**
 * Worker này CHƯA BIẾT sàn của việc vừa nhận. Xảy ra lúc deploy: web bản mới đã
 * gửi việc của một sàn mới trong khi worker bản cũ còn sống vài phút (gặp thật
 * 01/10/2026 khi chuyển TikTok). Không coi là lỗi — tính lỗi sẽ đốt lượt thử và
 * đẩy việc sang hàng đợi lỗi oan. Xếp lại chính việc đó, hẹn sau một lúc, cho
 * worker bản mới nhận.
 */
const UNKNOWN_SOURCE_DEFER_SECONDS = 30;

// ---------- Hoãn việc khi cổng gọi sàn chưa cho gọi (lát 1 mục 5e, 07/12/2026) ----------
// Việc webhook của gian đang bị sàn bóp trước đây NGỦ chờ làn ngay trong slot (4 slot
// chung cho mọi gian, cả ba sàn) → gian khác chờ theo. Nay handler ném GatewayDeferError,
// việc được xếp lại hẹn giờ và slot trả ngay cho việc khác.

/**
 * Hẹn lại sau bao nhiêu giây khi cổng báo phải chờ `waitMs`. Hàm thuần.
 *   · Sàn dưới = GATEWAY.MAX_INLINE_WAIT_MS: cổng chỉ ném hoãn khi phải chờ lâu hơn
 *     mức đó (ngắn hơn thì nó đã ngủ tại chỗ) → quay lại sớm hơn là quay lại đúng
 *     lúc còn nghẽn.
 *   · Trần = trần lùi theo gian của cổng (GATEWAY.SHOP_BACKOFF.capMs, 15 phút).
 *   · Cộng lệch ngẫu nhiên 0–20 % (TỰ CHỌN): các việc của một gian bị hoãn cùng
 *     lúc không quay lại cùng một giây.
 */
export function orderEventDeferSeconds(waitMs: number, rand: number): number {
  const base = Math.min(Math.max(waitMs, GATEWAY.MAX_INLINE_WAIT_MS), GATEWAY.SHOP_BACKOFF.capMs);
  return Math.ceil((base * (1 + 0.2 * rand)) / 1000);
}

/**
 * Xếp lại việc vừa bị cổng hoãn. Việc mới cùng khóa gộp: đã có một việc CHỜ của
 * đơn này (sự kiện đến sau tạo ra) thì không tạo thêm — việc đó sẽ kéo đơn. Dòng
 * webhook_events giữ PENDING, không đổi số lượt thử; còn việc sống nên vòng quét
 * dòng mồ côi không đụng.
 */
async function deferOrderEventJob(job: OrderEventJob, err: GatewayDeferError): Promise<void> {
  const seconds = orderEventDeferSeconds(err.waitMs, Math.random());
  const deferrals = (job.deferrals ?? 0) + 1;
  const sent = await enqueue(
    QUEUES.evtOrder,
    { ...job, deferrals },
    { key: orderEventKey(job), startAfterSeconds: seconds }
  );
  console.warn(
    `[Event-queue] HOÃN ${job.source} đơn ${job.orderId} (shop ${job.shopId}) ${seconds} giây, lần ${deferrals}` +
      `${sent.queued ? "" : " — đã có việc chờ của đơn này, không tạo thêm"}: ${err.reason} ${err.key}`
  );
}

/** Xử lý một việc evt.order. Tách khỏi phần đăng ký để test gọi thẳng. */
export async function runOrderEventJob(job: OrderEventJob, retryCount: number): Promise<void> {
  const handler = ORDER_HANDLERS[job.source];
  if (!handler) {
    console.warn(
      `[Event-queue] Worker bản này chưa có hàm xử lý sự kiện đơn cho sàn ${job.source} — hẹn lại ${UNKNOWN_SOURCE_DEFER_SECONDS} giây cho worker bản mới (đơn ${job.orderId})`
    );
    await enqueue(QUEUES.evtOrder, job, { key: orderEventKey(job), startAfterSeconds: UNKNOWN_SOURCE_DEFER_SECONDS });
    return;
  }
  const attempt = retryCount + 1;
  try {
    const note = await handler(job);
    await markOrderEventsDone(job, attempt, note);
  } catch (err) {
    // Cổng gọi sàn bảo "chưa gọi được, quay lại sau": KHÔNG phải một lượt hỏng —
    // xếp lại việc rồi kết thúc êm, không đốt lượt thử, không ghi lỗi vào dòng.
    if (isGatewayDefer(err)) {
      await deferOrderEventJob(job, err);
      return;
    }
    // Ghi lỗi vào dòng sự kiện là phụ; không được che lỗi gốc.
    await markOrderEventsError(job, attempt, errorMessage(err)).catch((e) =>
      console.error("[Event-queue] Không ghi được lỗi vào webhook_events:", errorMessage(e))
    );
    throw err;
  }
}

/** Xử lý một việc evt.auth. */
export async function runAuthEventJob(job: AuthEventJob, retryCount: number): Promise<void> {
  const handler = AUTH_HANDLERS[job.source];
  if (!handler) {
    console.warn(
      `[Event-queue] Worker bản này chưa có hàm xử lý sự kiện ủy quyền cho sàn ${job.source} — hẹn lại ${UNKNOWN_SOURCE_DEFER_SECONDS} giây cho worker bản mới`
    );
    await enqueue(QUEUES.evtAuth, job, { startAfterSeconds: UNKNOWN_SOURCE_DEFER_SECONDS });
    return;
  }
  const attempt = retryCount + 1;
  try {
    const note = await handler(job);
    await markEventById(job.eventId, WebhookJobStatus.SUCCESS, attempt, note);
  } catch (err) {
    await markEventById(job.eventId, WebhookJobStatus.PENDING, attempt, errorMessage(err)).catch((e) =>
      console.error("[Event-queue] Không ghi được lỗi vào webhook_events:", errorMessage(e))
    );
    throw err;
  }
}

/**
 * Xử lý một việc evt.dead — bản sao của một việc evt.order hoặc evt.auth đã hết
 * lượt thử (pg-boss chép nguyên dữ liệu việc sang). Phân biệt bằng trường có mặt:
 * việc ủy quyền mang `eventId`, việc đơn mang `orderId`.
 */
export async function runDeadEventJob(job: OrderEventJob | AuthEventJob): Promise<void> {
  if ("eventId" in job) {
    const row = await prisma.webhookEvent.findUnique({
      where: { id: job.eventId },
      select: { status: true, lastError: true },
    });
    if (!row || row.status !== WebhookJobStatus.PENDING) return;
    const message = row.lastError ?? "không rõ lỗi";
    await markEventById(job.eventId, WebhookJobStatus.FAILED, EVT_ORDER_MAX_ATTEMPTS, message);
    console.error(`[Event-queue] ${job.source} sự kiện ủy quyền shop ${job.shopId} hỏng sau ${EVT_ORDER_MAX_ATTEMPTS} lần: ${message}`);
    await FAILURE_ALERTS[job.source]?.(job.shopId, null, EVT_ORDER_MAX_ATTEMPTS, message);
    return;
  }
  // Hàng đợi "gộp theo khóa" chỉ có một chỗ chờ thử lại cho mỗi đơn: việc này có
  // thể bị đẩy sang đây ngay lượt hỏng đầu tiên vì một việc KHÁC của cùng đơn đang
  // giữ chỗ đó và vẫn còn lượt. Còn việc sống thì chưa kết luận gì: việc sống xong
  // sẽ đánh dấu các dòng; nó cũng hết lượt thì chính nó sẽ sang đây và báo.
  if (await hasLiveJob(QUEUES.evtOrder, orderEventKey(job))) {
    console.warn(
      `[Event-queue] ${job.source} đơn ${job.orderId}: một việc bị chuyển sang hàng đợi lỗi nhưng còn việc khác của cùng đơn đang chờ / thử lại — chưa đánh dấu hỏng`
    );
    return;
  }
  const { failed, lastError } = await markOrderEventsFailed(job);
  // Không còn dòng nào chờ = một việc khác của cùng đơn đã xử lý xong sau đó → không báo.
  if (failed === 0) return;
  const message = lastError ?? "không rõ lỗi";
  console.error(
    `[Event-queue] ${job.source} đơn ${job.orderId} (shop ${job.shopId}) hỏng sau ${EVT_ORDER_MAX_ATTEMPTS} lần: ${message}`
  );
  await FAILURE_ALERTS[job.source]?.(job.shopId, job.orderId, EVT_ORDER_MAX_ATTEMPTS, message);
}

// ---------- Vòng quét dòng mồ côi ----------
// Dòng PENDING mà không còn việc nào trỏ tới (kẽ hở đánh dấu ở services/webhook-inbox.ts,
// gặp thật 17/10/2026; hoặc nguyên nhân chưa biết khác) thì không bao giờ tự xong.
// Xếp lại một việc kéo đơn là cách chữa an toàn cho mọi nguyên nhân: handler luôn kéo
// trạng thái mới nhất từ sàn rồi đánh dấu mọi dòng chờ của đơn — tốn một lệnh gọi sàn
// cho mỗi đơn mồ côi (hiếm). Đơn còn việc sống (đang chạy / chờ thử lại) thì để yên.

/**
 * Dòng chờ quá ngần này phút mới bị coi là mồ côi. Số TỰ CHỌN: gấp đôi hạn giữ việc
 * của evt.order (expireInSeconds 300) — việc bình thường xử lý trong vài giây, việc
 * đang thử lại thì còn việc sống nên không bị đụng.
 */
const ORPHAN_AFTER_MINUTES = 10;
/** Nhịp quét. 10' + 5' vẫn dưới ngưỡng đỏ hộp thư đến của HQ (webhookOldestMin = 30'). */
const ORPHAN_SWEEP_MS = 5 * 60 * 1000;
/** Trần đơn mỗi lượt quét — worker chết lâu thì dòng dồn nhiều nhưng đều còn việc sống. */
const ORPHAN_SWEEP_LIMIT = 100;

/** Một lượt quét. Trả số đơn đã xếp lại việc. Tách riêng để test gọi thẳng. */
export async function sweepOrphanOrderEvents(): Promise<number> {
  const candidates = await findStalePendingOrderEvents(ORPHAN_AFTER_MINUTES, ORPHAN_SWEEP_LIMIT);
  if (candidates.length === 0) return 0;
  const requeued = await Promise.all(
    candidates.map(async (job) => {
      if (await hasLiveJob(QUEUES.evtOrder, orderEventKey(job))) return false;
      await enqueue(QUEUES.evtOrder, job, { key: orderEventKey(job) });
      return true;
    })
  );
  const keys = candidates.filter((_, i) => requeued[i]).map(orderEventKey);
  if (keys.length > 0) {
    console.warn(
      `[Event-queue] Xếp lại việc cho ${keys.length} đơn có dòng sự kiện mồ côi (chờ > ${ORPHAN_AFTER_MINUTES}' không còn việc sống): ${keys.slice(0, 5).join(", ")}${keys.length > 5 ? "…" : ""}`
    );
  }
  return keys.length;
}

let sweepStarted = false;
let sweepRunning = false;
function startOrphanSweep(): void {
  if (sweepStarted) return;
  sweepStarted = true;
  setInterval(() => {
    if (sweepRunning) return;
    sweepRunning = true;
    sweepOrphanOrderEvents()
      .catch((err) => console.error("[Event-queue] Vòng quét dòng mồ côi lỗi:", errorMessage(err)))
      .finally(() => {
        sweepRunning = false;
      });
  }, ORPHAN_SWEEP_MS).unref();
}

/**
 * Đăng ký worker cho các hàng đợi sự kiện. Gọi SAU khi startQueue() báo sẵn
 * sàng; ở vai web hàm đăng ký tự bỏ qua (web chỉ gửi việc).
 */
export async function registerEventQueueWorkers(): Promise<void> {
  const consumes = await registerWorker<OrderEventJob>(
    QUEUES.evtOrder,
    { concurrency: evtOrderConcurrency(), pollSeconds: POLL_FAST_SECONDS },
    (job) => runOrderEventJob(job.data, job.retryCount)
  );
  // Chỉ tiến trình nhận việc mới quét (web chỉ gửi việc). Nhiều worker cùng quét vẫn
  // an toàn: xếp việc theo khóa gộp, đơn đã có việc chờ thì không tạo thêm.
  if (consumes && process.env.NODE_ENV !== "test") startOrphanSweep();
  // Sự kiện ủy quyền hiếm và không gấp tới từng giây: 1 việc một lúc, nhịp hỏi thưa.
  await registerWorker<AuthEventJob>(QUEUES.evtAuth, { concurrency: 1, pollSeconds: POLL_SLOW_SECONDS }, (job) =>
    runAuthEventJob(job.data, job.retryCount)
  );
  await registerWorker<OrderEventJob | AuthEventJob>(
    QUEUES.evtDead,
    { concurrency: 2, pollSeconds: POLL_SLOW_SECONDS },
    (job) => runDeadEventJob(job.data)
  );
}
