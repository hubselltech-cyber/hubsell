// ============================================================
// LÀN TỰ CHUẨN BỊ HÀNG (04/11/2026) — docs/TU-CHUAN-BI-HANG.md
//
// Làn "fulfill" của services/sync-lanes: nhặt các gian đã bật công tắc (dòng
// sync_cursors stream "auto-arrange"; "auto-arrange-shadow" = chỉ log). Mỗi lượt
// một gian: chọn đơn Chờ xử lý đủ điều kiện (lib/auto-arrange) → chạy ĐÚNG mẻ
// Chuẩn bị hàng của nút bấm tay (batch-runner, source AUTO) → phân loại lỗi
// từng đơn → hẹn lượt kế. Không giữ trạng thái ở biến tiến trình.
// Tắt cả làn: AUTO_ARRANGE_LANE=0. Tắt một gian: gạt công tắc (xóa dòng).
//
// 12/12/2026 — CHẠY THEO SỰ KIỆN (docs mục 9): lượt không còn chỉ tới theo nhịp 30′.
// Đơn đủ điều kiện vừa ghi vào DB thì services/auto-arrange-poke kéo lượt kế của gian
// về sau AUTO_ARRANGE.GATHER_MS; nhịp 30′ (INTERVAL_MS) còn lại là lượt quét lưới.
// Lượt kết thúc kiểu "nghỉ bình thường" phải đi qua idle() để lúc trả việc biết xét
// dấu đơn mới; lượt lùi vì lỗi thì trả thẳng số ms (đánh thức không kéo lượt lùi).
// ============================================================

import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import { ShippingStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AUTO_ARRANGE, LANES, LEASE } from "../config/marketplace-read";
import { runLane, type LeaseItem } from "../services/sync-lanes";
import { autoArrangeLeaseStore, markAutoArrangeIdle } from "../services/auto-arrange-poke";
import {
  AUTO_ARRANGE_LANE,
  AUTO_ARRANGE_SHADOW_STREAM,
  AUTO_ARRANGE_STREAM,
  carrierAskDue,
  carrierNameRequired,
  carrierRecheckDelayMs,
  classifyArrangeFailure,
  isAuthFailure,
  isCarrierUnknown,
  isChannelWideFailure,
  jittered,
  selectAutoArrangeCandidates,
  type SkipReason,
} from "../lib/auto-arrange";
import { refreshShopeeCarrierNames } from "../integrations/shopee/carrier-names";
import { getFulfillmentAdapter } from "../services/fulfillment";
import { findLiveRunningBatches, runFulfillmentBatchNow, type BatchOrderRow } from "../services/fulfillment/batch-runner";
import { notify } from "../services/notifications";

/** Gian không còn chạy được (ngắt, ngủ đông, tắt công tắc) → hỏi lại sau 1 giờ, không gọi sàn. */
const SKIP_RECHECK_MS = 60 * 60_000;

const SKIP_LABEL: Record<SkipReason, string> = {
  unpaid: "chưa thanh toán",
  cancel_requested: "khách xin hủy",
  pre_order: "đặt trước",
  express: "hỏa tốc",
  carrier_unknown: "chưa rõ hãng",
  blocked: "đã chặn",
  max_attempts: "quá số lần",
  tried_recently: "vừa thử",
  in_running_batch: "đang trong mẻ khác",
};

function describeSkipped(skipped: Record<SkipReason, number>): string {
  const parts = (Object.keys(skipped) as SkipReason[]).filter((k) => skipped[k] > 0).map((k) => `${SKIP_LABEL[k]} ${skipped[k]}`);
  return parts.length ? parts.join(", ") : "không";
}

export async function handleAutoArrangeItem(item: LeaseItem, _signal: AbortSignal): Promise<number> {
  const shadow = item.stream === AUTO_ARRANGE_SHADOW_STREAM;
  if (!shadow && item.stream !== AUTO_ARRANGE_STREAM) {
    console.warn(`[auto-arrange] luồng lạ ${item.stream} (${item.channelId}) — bỏ qua 1 giờ`);
    return SKIP_RECHECK_MS;
  }
  const channel = await prisma.channel.findUnique({ where: { id: item.channelId } });
  if (!channel) return SKIP_RECHECK_MS;
  const tag = `[auto-arrange] ${channel.channelName} "${channel.shopName}"${shadow ? " bóng" : ""}`;

  // Công tắc đã tắt mà dòng làn còn sót (ghi tay / lỗi giữa giao dịch) → tự dọn.
  if (!shadow && !channel.autoArrangeEnabledAt) {
    await prisma.syncCursor.deleteMany({ where: { channelId: channel.id, stream: AUTO_ARRANGE_STREAM } });
    console.warn(`${tag}: công tắc đã tắt, xóa dòng làn`);
    return SKIP_RECHECK_MS;
  }
  if (channel.status !== "ACTIVE" || channel.hibernatedAt) return SKIP_RECHECK_MS;
  const adapter = getFulfillmentAdapter(channel.channelName);
  if (!adapter || !adapter.supported) {
    console.warn(`${tag}: sàn chưa có bộ sắp xếp vận chuyển — bỏ qua 1 giờ`);
    return SKIP_RECHECK_MS;
  }

  const now = new Date();
  // Dấu "đơn mới báo về" đọc TRƯỚC khi đọc đơn: lúc trả việc mà dấu đã đổi nghĩa là có
  // đơn ghi vào trong lúc lượt chạy → chạy lại sau GATHER_MS thay vì ngủ tới lượt quét.
  const seenCursorAt = shadow
    ? null
    : ((
        await prisma.syncCursor.findUnique({
          where: { channelId_stream: { channelId: channel.id, stream: AUTO_ARRANGE_STREAM } },
          select: { cursorAt: true },
        })
      )?.cursorAt ?? null);
  /** Kết thúc lượt kiểu nghỉ bình thường (không phải lùi vì lỗi). */
  const idle = (ms: number): number => {
    if (seenCursorAt) markAutoArrangeIdle(item, seenCursorAt);
    return ms;
  };
  const maxPerRun = adapter.arrangeShipmentBatch ? AUTO_ARRANGE.MAX_PER_RUN : AUTO_ARRANGE.MAX_PER_RUN_SEQUENTIAL;
  // Chỉ mục một phần Order_auto_arrange_pending_idx (channelId, createdAt) WHERE PENDING.
  // Lọc thô ở DB, luật đầy đủ ở hàm thuần (một chỗ để test).
  const pending = await prisma.order.findMany({
    where: {
      channelId: channel.id,
      shippingStatus: ShippingStatus.PENDING,
      autoArrangeBlockedAt: null,
      autoArrangeAttempts: { lt: AUTO_ARRANGE.MAX_ATTEMPTS },
      // Đơn đặt trước để người làm (lib/auto-arrange.ts). Lọc NGAY ở database: đơn đặt trước nằm chờ
      // nhiều ngày nên là đơn CŨ NHẤT của gian — để chúng vào cửa sổ đọc (cũ nhất trước, có trần) thì
      // gian có vài trăm đơn đặt trước sẽ không bao giờ tới lượt đơn thường (đo prod 18/12: một gian
      // 232 đơn đặt trước đang chờ).
      isPreOrder: false,
    },
    select: {
      id: true,
      orderCode: true,
      createdAt: true,
      paymentStatus: true,
      cancelRequestedAt: true,
      shippingCarrierName: true,
      autoArrangeTriedAt: true,
      autoArrangeAttempts: true,
      autoArrangeBlockedAt: true,
      trackingCode: true,
      platformPackageId: true,
    },
    orderBy: { createdAt: "asc" },
    // Đọc dư một ít so với trần lượt để biết "còn nữa" sau khi loại.
    take: maxPerRun * 2 + 50,
  });

  // Sàn phải biết hãng mới được chuẩn bị (Shopee): đơn chưa rõ hãng có thể là hỏa
  // tốc → hỏi lại sàn tên hãng (một lệnh đọc, ≤ 50 đơn) rồi mới chọn đơn.
  // Hỏi không được / vẫn chưa rõ → đơn chờ lượt sau. Luồng bóng không gọi sàn.
  // Từ 12/12 lượt tới theo sự kiện nên KHÔNG hỏi mọi đơn ở mọi lượt: đơn mới hỏi mỗi
  // lượt, đơn đã cũ hơn RETRY_MS chỉ hỏi lại cách ≥ RETRY_MS (carrierAskDue).
  const requireCarrierName = carrierNameRequired(channel.channelName);
  const isWaitingCarrier = (o: (typeof pending)[number]) =>
    o.paymentStatus !== "UNPAID" && !o.cancelRequestedAt && isCarrierUnknown(o.shippingCarrierName);
  let carrierAskFailed = false;
  if (requireCarrierName && !shadow) {
    const unknown = pending.filter(isWaitingCarrier);
    const askable = unknown.filter((o) => carrierAskDue(o, now, AUTO_ARRANGE.RETRY_MS));
    if (askable.length > 0) {
      try {
        const r = await refreshShopeeCarrierNames(channel, askable);
        for (const o of pending) {
          const name = r.names.get(o.id);
          if (name) o.shippingCarrierName = name;
        }
        // Đơn CŨ vừa hỏi mà sàn vẫn chưa trả tên → ghi mốc hỏi để RETRY_MS nữa mới hỏi lại.
        // (Đơn mới không ghi: tên về qua đồng bộ thường là đem đi ngay, không vướng "vừa thử".)
        const staleIds = askable
          .slice(0, r.asked)
          .filter((o) => !r.names.has(o.id) && now.getTime() - o.createdAt.getTime() >= AUTO_ARRANGE.RETRY_MS)
          .map((o) => o.id);
        if (staleIds.length) {
          await prisma.order.updateMany({ where: { id: { in: staleIds } }, data: { autoArrangeTriedAt: now } });
        }
        console.log(
          `${tag}: ${unknown.length} đơn chưa rõ hãng, hỏi sàn ${r.asked} → biết ${r.names.size}` +
            ` (hãng ${r.fromCarrier}, kênh khách chọn ${r.fromCheckout})${r.samples.length ? `: ${r.samples.join(", ")}` : ""}`
        );
      } catch (err) {
        carrierAskFailed = true;
        console.warn(`${tag}: không hỏi được tên hãng ${askable.length} đơn, để chờ lượt sau — ${(err as Error).message}`);
      }
    }
  }
  // Còn đơn MỚI chưa rõ hãng → hẹn hỏi lại giãn dần theo tuổi đơn, không chờ lượt quét 30′.
  const carrierRecheckMs =
    requireCarrierName && !shadow
      ? carrierRecheckDelayMs(
          pending.filter(isWaitingCarrier).map((o) => o.createdAt),
          now,
          { minMs: AUTO_ARRANGE.CARRIER_RECHECK_MIN_MS, freshMs: AUTO_ARRANGE.RETRY_MS }
        )
      : null;

  const running = await findLiveRunningBatches(channel.userId);
  const runningOrderIds = new Set(running.flatMap((b) => b.orderIds));
  const sel = selectAutoArrangeCandidates(pending, {
    now,
    runningOrderIds,
    maxAttempts: AUTO_ARRANGE.MAX_ATTEMPTS,
    retryAfterMs: AUTO_ARRANGE.RETRY_MS,
    maxPerRun,
    requireCarrierName,
  });
  /**
   * Hẹn lượt kế khi lượt này xong việc. Hỏi tên hãng vừa LỖI (sàn 429 / mạng) → lùi 5′ và
   * KHÔNG qua idle(): đơn mới về trong 5′ đó không kéo lượt lại, khỏi dội sàn đang lỗi.
   */
  const nextIdle = (): number => {
    if (carrierAskFailed) return LEASE.ERROR_RETRY_MS;
    const sweep = jittered(AUTO_ARRANGE.INTERVAL_MS, AUTO_ARRANGE.JITTER_MS);
    return idle(carrierRecheckMs === null ? sweep : Math.min(sweep, carrierRecheckMs));
  };

  if (sel.ready.length === 0) {
    if (pending.length > 0) console.log(`${tag}: 0/${pending.length} đơn đủ điều kiện (${describeSkipped(sel.skipped)})`);
    return nextIdle();
  }

  if (shadow) {
    console.log(
      `${tag}: sẽ chuẩn bị ${sel.ready.length} đơn${sel.more ? " (còn nữa)" : ""} — ${sel.ready
        .slice(0, 10)
        .map((o) => o.orderCode)
        .join(", ")}${sel.ready.length > 10 ? "…" : ""}; bỏ qua: ${describeSkipped(sel.skipped)}`
    );
    return nextIdle();
  }

  // Đánh dấu "đã thử" TRƯỚC khi gọi sàn: worker chết giữa lượt thì các đơn này
  // không bị gọi lại ngay lượt sau (chờ INTERVAL), tránh "not eligible for rescheduling".
  const readyIds = sel.ready.map((o) => o.id);
  await prisma.order.updateMany({ where: { id: { in: readyIds } }, data: { autoArrangeTriedAt: now } });

  const rows: BatchOrderRow[] = sel.ready.map((o) => ({
    id: o.id,
    orderCode: o.orderCode,
    channelId: channel.id,
    channel,
    trackingCode: o.trackingCode,
    platformPackageId: o.platformPackageId,
  }));
  const snap = await runFulfillmentBatchNow({
    ownerId: channel.userId,
    groups: new Map([[channel.id, rows]]),
    choices: {}, // mặc định gian đã lưu khi bấm tay; chưa có → PICKUP như nút bấm tay
    skipped: [],
    source: "AUTO",
  });

  // Lỗi cả gian: không đánh dấu đơn (lượt sau sẽ thử lại cả lượt), hẹn gian lại.
  if (isChannelWideFailure(snap.failed, snap.total)) {
    const reason = snap.failed[0].reason;
    await prisma.order.updateMany({ where: { id: { in: readyIds } }, data: { autoArrangeTriedAt: null } });
    console.warn(`${tag}: lỗi cả gian, ${snap.total} đơn không gọi được — ${reason}`);
    return isAuthFailure(reason) ? AUTO_ARRANGE.AUTH_RETRY_MS : LEASE.ERROR_RETRY_MS;
  }

  const byCode = new Map(sel.ready.map((o) => [o.orderCode, o]));
  const retryIds: string[] = [];
  const blocked: { id: string; orderCode: string; reason: string }[] = [];
  for (const f of snap.failed) {
    const o = byCode.get(f.orderCode);
    if (!o) continue;
    const cls = classifyArrangeFailure(f.reason);
    if (cls === "retry") {
      // Lần cuối "chưa sẵn sàng" → chặn với lý do nói rõ số lần, không thử nữa.
      if (o.autoArrangeAttempts + 1 >= AUTO_ARRANGE.MAX_ATTEMPTS) {
        blocked.push({ id: o.id, orderCode: o.orderCode, reason: `Sàn báo chưa sẵn sàng sau ${AUTO_ARRANGE.MAX_ATTEMPTS} lần thử — ${f.reason}` });
      } else retryIds.push(o.id);
    } else {
      // "channel" lẻ tẻ (không phải cả gian) coi như lỗi riêng đơn để không treo mãi.
      blocked.push({ id: o.id, orderCode: o.orderCode, reason: f.reason });
    }
  }
  if (retryIds.length) {
    await prisma.order.updateMany({ where: { id: { in: retryIds } }, data: { autoArrangeAttempts: { increment: 1 } } });
  }
  for (const b of blocked) {
    await prisma.order.updateMany({
      where: { id: b.id, shippingStatus: ShippingStatus.PENDING },
      data: { autoArrangeBlockedAt: now, autoArrangeBlockedReason: b.reason.slice(0, 500), autoArrangeAttempts: { increment: 1 } },
    });
  }

  console.log(
    `${tag}: lượt ${snap.batchId} ${snap.confirmed}/${snap.total} sàn nhận, thử lại ${retryIds.length}, chặn ${blocked.length}` +
      `${sel.more ? ", còn nữa" : ""}; bỏ qua: ${describeSkipped(sel.skipped)}`
  );
  if (blocked.length) {
    const sample = blocked.slice(0, 3).map((b) => b.orderCode).join(", ");
    await notify(channel.userId, {
      type: "auto-arrange",
      channelIds: [channel.id],
      title: `Tự chuẩn bị hàng: gian ${channel.shopName} có đơn cần làm tay`,
      body: `${blocked.length} đơn máy không chuẩn bị được (${sample}${blocked.length > 3 ? "…" : ""}). Mở Đơn hàng → Chờ xử lý, trỏ vào nhãn để xem lý do.`,
      link: "/orders?tab=pending",
    });
  }

  return sel.more ? idle(0) : nextIdle();
}

export function startAutoArrangeLane(): AbortController | null {
  if ((process.env.AUTO_ARRANGE_LANE ?? "1").trim() === "0") {
    console.log("[auto-arrange] AUTO_ARRANGE_LANE=0 — không chạy làn tự chuẩn bị hàng");
    return null;
  }
  const stop = new AbortController();
  const owner = `${hostname()}:${process.pid}:${randomBytes(3).toString("hex")}`;
  const lane = AUTO_ARRANGE_LANE;
  console.log(
    `[auto-arrange] làn ${lane} × ${LANES.fulfill.concurrency} luồng, owner ${owner}; ` +
      (AUTO_ARRANGE.ON_EVENT
        ? `chạy theo sự kiện (gom ${Math.round(AUTO_ARRANGE.GATHER_MS / 1000)} giây), quét lưới ${Math.round(AUTO_ARRANGE.INTERVAL_MS / 60_000)}′`
        : `AUTO_ARRANGE_ON_EVENT=0 — chỉ chạy theo nhịp ${Math.round(AUTO_ARRANGE.INTERVAL_MS / 60_000)}′`)
  );
  void runLane({
    lane,
    concurrency: LANES.fulfill.concurrency,
    owner,
    store: autoArrangeLeaseStore,
    handle: handleAutoArrangeItem,
    stop: stop.signal,
    errorRetryMs: LEASE.ERROR_RETRY_MS,
  }).then((s) => console.log(`[auto-arrange] làn ${lane} dừng: ${s.runs} lượt, ${s.errors} lỗi, ${s.lost} mất thuê bao`));
  return stop;
}
