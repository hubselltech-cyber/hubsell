// ============================================================
// TỰ ĐỘNG ĐỒNG BỘ ĐA SÀN THEO LỊCH TỪNG GIAN — LƯỚI AN TOÀN CẠNH WEBHOOK
//
// 12/09/2026 — ĐẠI TU cho quy mô thương mại (hàng chục ngàn gian, nhiều
// worker, không gián đoạn seller). Trước đây là MỘT vòng for tuần tự qua mọi
// gian mỗi 10 phút: lên vài nghìn gian thì gian cuối danh sách chờ hàng giờ,
// và hai worker sẽ quét trùng. Nay mỗi gian là MỘT VÉ có hạn riêng trên
// Channel (khuôn StockPushJob / DeliveryTrackingTask):
//
//   · nextFastSyncAt   — tầng NHANH: đơn (Shopee+Lazada), phí ước tính Shopee,
//                        đơn hoàn 2 sàn, backfill vận đơn, yêu cầu hóa đơn,
//                        hàng đợi cứu đơn. Nhịp gốc AUTO_SYNC_MINUTES (10'),
//                        GIÃN DẦN ×2 khi lượt quét không thấy biến động
//                        (gian im ắng) tới trần AUTO_SYNC_MAX_MINUTES (60'),
//                        có biến động là về nhịp gốc. Webhook lo real-time,
//                        tầng này chỉ vét sót → gian vắng khách không đáng
//                        tốn quota mỗi 10'.
//   · nextHourlySyncAt — tầng NHỊP GIỜ: đối soát phí thật (Escrow/Finance),
//                        payout/rút ví, quét cảnh báo điều hành.
//   · nextAdsPulseAt / nextAdsSyncAt — tầng XUNG ADS + ADS LỊCH SỬ. TỪ 19/10/2026
//                        (lát 1 "tách khoang", docs/ADS-NHIP-CANH-BAO.md mục 13)
//                        hai tầng này do worker RIÊNG workers/ads-lane.ts nhặt,
//                        với vé riêng Channel.adsLockedAt và số luồng riêng
//                        ADS_CONCURRENCY — Ads bị chặn / chậm không giữ chỗ của
//                        đơn, tồn, dòng tiền. Hàm tầng: workers/ads-tiers.ts.
//                        Đường lui ADS_LANE=0: vòng này nhặt lại cả hai tầng như
//                        trước 19/10 (adsInOrderSync()).
//
// Vòng đời một vé: tick 20s nhặt gian ĐẾN HẠN (bất kỳ tầng nào) chưa ai cầm,
// CLAIM bằng UPDATE có điều kiện trên syncLockedAt (nhiều worker không nhặt
// trùng), chạy các tầng đến hạn SONG SONG tối đa AUTO_SYNC_CONCURRENCY gian,
// xong ghi hạn kế tiếp + nhả khóa. Worker chết giữa chừng → khóa cũ >15' coi
// như mồ côi, gian được nhặt lại. Mọi sync đều upsert idempotent nên chạy
// lặp vô hại.
//
// TikTok vào vòng quét từ 16/09/2026 (shop nhà and.not.or đã ủy quyền app ISV):
// tầng nhanh quét đơn theo update_time + tầng giờ đối soát.
//
// Cấu hình: AUTO_SYNC_MINUTES (ưu tiên) hoặc SHOPEE_AUTO_SYNC_MINUTES (tương
// thích cũ). Mặc định 10; "0" = tắt toàn bộ.
// ============================================================

import { ChannelName, type Channel, type Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { isShopeeConfigured } from "../integrations/shopee/config";
import { forceTokenRefresh, shouldForceRefreshAfterScanFailure } from "../integrations/auth-loss";
import { syncShopeeOrders } from "../integrations/shopee/service";
import {
  claimDailyEscrowSweep,
  syncShopeePendingEscrowEstimates,
  syncShopeeSettlements,
} from "../integrations/shopee/settlements";
import { syncShopeePendingIncome, syncShopeeWithdrawals } from "../integrations/shopee/wallet";
import {
  backfillShopeeReturnsByOrder,
  backfillShopeeTrackingCodes,
  syncShopeeReturns,
} from "../integrations/shopee/returns-sync";
import { syncShopeeBuyerInvoiceRequests } from "../integrations/shopee/buyer-invoice";
import { processShopeeDeliveryTracking } from "../integrations/shopee/delivery-fail";
import { isLazadaConfigured } from "../integrations/lazada/config";
import { isTikTokConfigured } from "../integrations/tiktok/config";
import {
  syncTiktokOrders,
  syncTiktokSettlements,
  syncTiktokUnsettledEstimates,
} from "../integrations/tiktok/service";
import { backfillTiktokPriceDetails } from "../integrations/tiktok/price-detail";
import {
  backfillTiktokReturnsByOrder,
  syncTiktokReturns,
  tiktokReturnClosureMode,
} from "../integrations/tiktok/returns-sync";
import { syncTiktokCancelRequests } from "../integrations/tiktok/cancel-requests";

/** Cửa sổ quét yêu cầu hủy TikTok (ngày) — sàn tự chấp nhận sau 48 h nên 3 ngày là dư. */
const CANCEL_REQUEST_DAYS_BACK = 3;
import { processTiktokDeliveryTracking } from "../integrations/tiktok/delivery-fail";
import { syncTiktokPendingIncome, syncTiktokWallet } from "../integrations/tiktok/wallet";
import {
  syncLazadaOrders,
  syncLazadaSettlements,
} from "../integrations/lazada/service";
import { syncLazadaPayouts } from "../integrations/lazada/payouts";
import { scanOpsAlerts } from "../services/ops-alerts";
import { syncLazadaReturns } from "../integrations/lazada/returns-sync";
import {
  ADS_BACKFILL_DAYS,
  ADS_SYNC_DAYS_BACK,
  HISTORY_BACKFILL_DAYS,
  HISTORY_BACKFILL_MAX_ATTEMPTS,
  historyBackfillVerdict,
} from "../services/sync-schedule";
import { runAdsHistory, runAdsPulse, type AdsPulseResult } from "./ads-tiers";
import { ADS_CADENCE } from "../config/ads-cadence";
import { incompleteReadMessage, type SyncCompleteness } from "../integrations/sync-contract";
import { nextWatermark, planOrderWindow, watermarkLogLine, type WatermarkWrite } from "../services/order-watermark";
import {
  HISTORY_INITIAL_WINDOW_SEC,
  HISTORY_MAX_CONCURRENT,
  armHistory,
  historyAfterError,
  historyCursorScope,
  historyDue,
  historyModeFor,
  type HistoryWrite,
} from "../services/history-cursor";
import { readHistoryFees, readHistoryOrders, runHistoryTier, type HistoryTierDeps } from "./history-tier";
import { serveFastSyncRequest } from "../services/fast-sync-request";

// ---------- Cấu hình nhịp ----------

const DEFAULT_INTERVAL_MIN = 10;
/** Trần giãn nhịp tầng nhanh cho gian im ắng (phút). */
const DEFAULT_MAX_INTERVAL_MIN = 60;
/** Tầng nhịp giờ. */
const HOURLY_INTERVAL_MIN = 60;
/** Tầng ads LỊCH SỬ (giờ) — nguồn duy nhất config/ads-cadence.ts. */
const DEFAULT_ADS_INTERVAL_HOURS = ADS_CADENCE.FULL_HOURS;
/** Số gian xử lý SONG SONG tối đa trong một worker. */
const DEFAULT_CONCURRENCY = 3;
/** Nhịp nhặt vé (ms). */
const TICK_MS = 20 * 1000;
/** Chạy lượt đầu sớm sau khi boot để không phải đợi trọn một nhịp. */
const FIRST_RUN_DELAY_MS = 15 * 1000;
/** Khóa vé cũ hơn ngưỡng này = worker cầm vé đã chết → nhặt lại. */
const LOCK_STALE_MS = 15 * 60 * 1000;
/** Jitter ±15% trên mọi hạn kế tiếp — gian không bao giờ đồng loạt đến hạn cùng giây. */
const JITTER_RATIO = 0.15;

// ---------- Cửa sổ quét (giữ nguyên từ bản vòng for) ----------

/**
 * Quét đơn có BIẾN ĐỘNG (trục update_time, từ 09/08): trục update phủ cả đơn mới
 * tạo LẪN đơn cũ vừa đổi trạng thái — đặc biệt đơn tạo 1-3 tuần trước mà sàn vừa
 * báo HOÀN, thứ trục create_time cũ bỏ sót. Cửa sổ KHÔNG còn cứng 2 ngày: từ
 * 14/10/2026 (lát 3.2) mỗi gian có MỐC NƯỚC (services/order-watermark.ts) — đọc
 * từ mốc − 30 phút tới hiện tại, bị cắt thì vét dần, mốc chỉ tiến khi đọc đủ.
 * Gian chưa có mốc đọc 2 ngày như cũ; env ORDER_SYNC_WINDOW=fixed là đường lui.
 */
/**
 * Cửa sổ quét YÊU CẦU HOÀN Shopee (Returns API, trục update_time). Yêu cầu hoàn
 * trên đơn COMPLETED không đổi order_status nên quét đơn ở trên KHÔNG thấy —
 * đây là luồng duy nhất bắt được chúng. Lượt thường quét hẹp; lượt trùng nhịp
 * giờ quét sâu hơn để vét yêu cầu đổi trạng thái muộn (thêm tracking, bị hủy...).
 */
const RETURNS_DAYS_BACK = 2;
const RETURNS_DAYS_BACK_DEEP = 7;
/** Mỗi lượt điền tối đa N mã vận đơn chiều đi còn trống (get_tracking_number). */
const TRACKING_BACKFILL_PER_SWEEP = 30;
/** Cửa sổ sao kê cho lượt đối soát tự động — đơn thường quyết toán trong vài ngày. */
const SETTLE_DAYS_BACK = 7;
/** Đơn TikTok chưa quyết toán: quét đơn tạo trong 45 ngày (vòng đời giao + trả hàng). */
const UNSETTLED_DAYS_BACK = 45;
/**
 * Cửa sổ quét ĐỢT CHI TIỀN về bank (Shopee rút ví / Lazada payout) — payout
 * chốt theo tuần và trạng thái có thể đổi muộn (unpaid → paid), nên quét rộng
 * 30 ngày; upsert idempotent theo (channelId, externalTxnId) nên quét lặp vô hại.
 */
const PAYOUT_DAYS_BACK = 30;

// ---------- Hàm thuần (export cho vitest) ----------

export interface SyncCadence {
  baseMin: number;
  maxMin: number;
}

/**
 * Hạn quét NHANH kế tiếp theo bậc giãn: có biến động → về bậc 0 (nhịp gốc);
 * không → bậc +1, nhịp ×2 tới trần maxMin (bậc không tăng thêm khi đã chạm
 * trần — tránh số lớn vô nghĩa). `rand` để test truyền số cố định.
 */
export function nextFastSchedule(
  level: number,
  changed: boolean,
  cadence: SyncCadence,
  rand: () => number = Math.random
): { delayMs: number; level: number } {
  let next = changed ? 0 : Math.max(0, level) + 1;
  let minutes = Math.min(cadence.maxMin, cadence.baseMin * 2 ** next);
  if (minutes >= cadence.maxMin) {
    // bậc nhỏ nhất đạt trần
    next = Math.max(0, Math.ceil(Math.log2(cadence.maxMin / cadence.baseMin)));
    minutes = cadence.maxMin;
  }
  return { delayMs: withJitter(minutes * 60 * 1000, rand), level: next };
}

/** Cộng jitter ±JITTER_RATIO để các gian không đồng loạt đến hạn. */
export function withJitter(ms: number, rand: () => number = Math.random): number {
  const factor = 1 + (rand() * 2 - 1) * JITTER_RATIO;
  return Math.round(ms * factor);
}

/**
 * Tầng nào đến hạn với một gian tại thời điểm `now` (null = chưa từng chạy = đến hạn).
 * `adsHere` = vòng này có nhặt hai tầng ads không — mặc định KHÔNG từ 19/10/2026 (làn Ads
 * riêng workers/ads-lane.ts); chỉ true khi ADS_LANE=0 (đường lui).
 */
export function dueTiers(
  ch: Pick<Channel, "nextFastSyncAt" | "nextHourlySyncAt" | "nextAdsSyncAt" | "nextAdsPulseAt">,
  now: number,
  adsHere = adsInOrderSync()
): { fast: boolean; hourly: boolean; ads: boolean; pulse: boolean } {
  const due = (d: Date | null) => !d || d.getTime() <= now;
  return {
    fast: due(ch.nextFastSyncAt),
    hourly: due(ch.nextHourlySyncAt),
    ads: adsHere && due(ch.nextAdsSyncAt),
    pulse: adsHere && due(ch.nextAdsPulseAt),
  };
}

/** Đường lui ADS_LANE=0: vòng đồng bộ đơn nhặt lại cả xung + lịch sử ads như trước 19/10/2026. */
export function adsInOrderSync(): boolean {
  return !ADS_CADENCE.LANE;
}

/**
 * Điều kiện nhặt gian đang có người xin quét sớm: đủ điều kiện hỏi sàn như gian thường, có mốc xin, chưa ai cầm
 * (hoặc khóa đã mồ côi). Tách ra để test chạy đúng câu này trên database. `"fastSyncRequestedAt" IS NOT NULL` phải
 * khớp vị từ của chỉ mục một phần trong migration 20261229150000_channel_fast_sync_request.
 */
export function fastSyncRequestedWhere(stale: Date, skipIds: string[]): Prisma.ChannelWhereInput {
  return {
    channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
    status: "ACTIVE",
    refreshToken: { not: null },
    hibernatedAt: null,
    fastSyncRequestedAt: { not: null },
    AND: [
      { OR: [{ syncLockedAt: null }, { syncLockedAt: { lt: stale } }] },
      ...(skipIds.length > 0 ? [{ id: { notIn: skipIds } }] : []),
    ],
  };
}

// ---------- Trạng thái worker ----------

let started = false;
/** Gian đang được worker NÀY xử lý — không nhặt lại trong lúc chạy. */
const inFlight = new Set<string>();
/**
 * Số gian đang chạy TẦNG NẠP LỊCH SỬ THEO MỐC trong tiến trình này (lát 3.10) — chỉ để
 * giới hạn HISTORY_MAX_CONCURRENT gian nạp cùng lúc, nhường chỗ cho quét thường. Mất khi
 * tiến trình chết là vô hại: mốc + hạn nằm ở cột Channel, lượt sau nhặt lại.
 */
let historyInFlight = 0;

/** Tầng nào của lượt này: có chạy tầng nạp lịch sử không, và có CHỈ chạy tầng đó không. */
interface ChannelRun {
  history: boolean;
  historyOnly: boolean;
}
const NORMAL_RUN: ChannelRun = { history: false, historyOnly: false };

let cadence: SyncCadence = { baseMin: DEFAULT_INTERVAL_MIN, maxMin: DEFAULT_MAX_INTERVAL_MIN };
let adsIntervalHours = DEFAULT_ADS_INTERVAL_HOURS;
let concurrency = DEFAULT_CONCURRENCY;

function envNumber(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Khởi động worker (gọi 1 lần từ workers/index.ts — KHÔNG gọi trong test, kẻo
 * test gọi API sàn thật). Timer unref để không giữ process sống khi server tắt.
 */
export function startOrderAutoSync(): void {
  if (started) return;
  started = true;

  const min = Number(
    process.env.AUTO_SYNC_MINUTES ??
      process.env.SHOPEE_AUTO_SYNC_MINUTES ??
      DEFAULT_INTERVAL_MIN
  );
  if (!Number.isFinite(min) || min <= 0) {
    console.log("[Auto-sync] TẮT (AUTO_SYNC_MINUTES=0)");
    return;
  }
  cadence = {
    baseMin: min,
    maxMin: Math.max(min, envNumber("AUTO_SYNC_MAX_MINUTES", DEFAULT_MAX_INTERVAL_MIN)),
  };
  adsIntervalHours = DEFAULT_ADS_INTERVAL_HOURS;
  concurrency = Math.max(1, Math.trunc(envNumber("AUTO_SYNC_CONCURRENCY", DEFAULT_CONCURRENCY)));

  setTimeout(() => void tick(), FIRST_RUN_DELAY_MS).unref();
  setInterval(() => void tick(), TICK_MS).unref();
  console.log(
    `[Auto-sync] BẬT — lịch theo gian: quét nhanh ${cadence.baseMin}' (giãn tới ${cadence.maxMin}' khi im ắng), nhịp giờ ${HOURLY_INTERVAL_MIN}', song song ${concurrency} gian${
      adsInOrderSync()
        ? `, ĐƯỜNG LUI ADS_LANE=0: kèm XUNG ads Shopee ${ADS_CADENCE.PULSE_MIN}' / Lazada ${ADS_CADENCE.PULSE_LAZADA_MIN}' / TikTok ${ADS_CADENCE.PULSE_TIKTOK_MIN}' (im ắng ${ADS_CADENCE.PULSE_IDLE_MIN}'), lịch sử ads mỗi ${adsIntervalHours}h (cửa sổ ${ADS_SYNC_DAYS_BACK} ngày, lần đầu ${ADS_BACKFILL_DAYS}), trần ${ADS_CADENCE.APP_QPS} call/s mỗi app Ads`
        : " — hai tầng ads do làn riêng ads-lane nhặt"
    }`
  );
}

/**
 * Một nhịp: nhặt gian đến hạn (bất kỳ tầng) chưa ai cầm, claim, chạy nền.
 * Chỉ lấy đúng số chỗ trống — không đọc cả bảng.
 */
async function tick(): Promise<void> {
  const free = concurrency - inFlight.size;
  if (free <= 0) return;
  try {
    const now = new Date();
    const stale = new Date(now.getTime() - LOCK_STALE_MS);
    let freeLeft = free;

    // LÀN NẠP LỊCH SỬ THEO MỐC (lát 3.10) — nhặt TRƯỚC, bằng câu riêng theo chỉ mục
    // (status, nextHistorySyncAt), tối đa HISTORY_MAX_CONCURRENT gian nạp cùng lúc.
    // Vì sao trước: thử trên DarkMan 21/12 22:12, worker kín 6 / 6 chỗ sau hai lượt triển khai
    // và còn 8 gian thường chờ; bản đầu chỉ nhặt làn nạp khi CÒN chỗ thừa nên làn nạp bị bỏ đói
    // hẳn chừng nào quét thường còn hàng chờ. Anh Trung chốt "1 chỗ cho nạp lịch sử, phần còn lại
    // cho quét thường" = làn nạp có một chỗ RIÊNG: hễ có chỗ trống và làn nạp chưa đủ số thì gian
    // nạp chờ lâu nhất được lấy chỗ đó. Quét thường mất tối đa HISTORY_MAX_CONCURRENT chỗ, và chỉ
    // khi thật sự có gian đang nạp. Không gian nào đi nhánh mốc (công tắc tắt) → bỏ hẳn câu này.
    const scope = historyCursorScope();
    const historyFree = Math.min(freeLeft, HISTORY_MAX_CONCURRENT - historyInFlight);
    if (scope && historyFree > 0) {
      const dueHistory = await prisma.channel.findMany({
        where: {
          channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
          status: "ACTIVE",
          refreshToken: { not: null },
          hibernatedAt: null,
          nextHistorySyncAt: { lte: now },
          AND: [
            { OR: [{ syncLockedAt: null }, { syncLockedAt: { lt: stale } }] },
            ...(inFlight.size > 0 ? [{ id: { notIn: [...inFlight] } }] : []),
            ...(scope === "all" ? [] : [{ id: { in: scope } }]),
          ],
        },
        // Gian chờ lâu nhất đi trước → nhiều gian mới nối cùng ngày xoay vòng nhau.
        orderBy: { nextHistorySyncAt: "asc" },
        take: historyFree,
      });
      for (const c of dueHistory) {
        if (await claimAndRun(c, now, { history: true, historyOnly: true })) freeLeft--;
      }
    }
    if (freeLeft <= 0) return;

    // GIAN CÓ NGƯỜI XIN QUÉT SỚM (lát 4b 29/12/2026, services/fast-sync-request.ts) — nhặt TRƯỚC gian thường: có
    // nhân viên kho đang đứng chờ ở màn quét. Câu riêng theo chỉ mục một phần "Channel_fastSyncRequestedAt_idx"
    // (bình thường 0 dòng), ai xin trước đi trước. Chạy đúng lượt thường (NORMAL_RUN) — không có đường gọi sàn riêng.
    const requested = await prisma.channel.findMany({
      where: fastSyncRequestedWhere(stale, [...inFlight]),
      orderBy: { fastSyncRequestedAt: "asc" },
      take: freeLeft,
    });
    for (const c of requested) {
      if (await claimAndRun(c, now, NORMAL_RUN)) freeLeft--;
    }
    if (freeLeft <= 0) return;

    const candidates = await prisma.channel.findMany({
      where: {
        channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
        status: "ACTIVE",
        refreshToken: { not: null },
        // Gian ngủ đông (chủ shop hết gói quá ân hạn, services/plan-hibernation.ts)
        // không quét; next*At của chúng đã đẩy về 2100 nên chỉ mục cũng bỏ qua.
        hibernatedAt: null,
        ...(inFlight.size > 0 ? { id: { notIn: [...inFlight] } } : {}),
        AND: [
          { OR: [{ syncLockedAt: null }, { syncLockedAt: { lt: stale } }] },
          {
            OR: [
              { nextFastSyncAt: null },
              { nextFastSyncAt: { lte: now } },
              { nextHourlySyncAt: { lte: now } },
              // Hai tầng ads chỉ khi đường lui ADS_LANE=0 — bình thường làn Ads riêng nhặt (ads-lane.ts).
              ...(adsInOrderSync()
                ? [{ nextAdsSyncAt: { lte: now } }, { nextAdsPulseAt: null }, { nextAdsPulseAt: { lte: now } }]
                : []),
            ],
          },
        ],
      },
      // Gian chưa từng chạy (null) lên trước, rồi gian trễ hạn lâu nhất.
      orderBy: { nextFastSyncAt: { sort: "asc", nulls: "first" } },
      take: freeLeft,
    });

    for (const c of candidates) {
      // Gian đến hạn quét thường mà cũng đến hạn nạp lịch sử: chạy luôn tầng nạp nếu còn chỗ nạp.
      const history = historyDue(c, now.getTime()) && historyInFlight < HISTORY_MAX_CONCURRENT;
      await claimAndRun(c, now, { history, historyOnly: false });
    }
  } catch (err) {
    console.error("[Auto-sync] Lỗi nhặt vé:", (err as Error).message);
  }
}

/**
 * CLAIM rồi chạy nền: chỉ thành công nếu syncLockedAt còn đúng như lúc đọc — worker
 * khác vừa cầm thì count = 0, bỏ qua êm. Trả true khi đã cầm được gian (chiếm một chỗ).
 */
async function claimAndRun(c: Channel, now: Date, run: ChannelRun): Promise<boolean> {
  const claimed = await prisma.channel.updateMany({
    where: { id: c.id, syncLockedAt: c.syncLockedAt },
    data: { syncLockedAt: now },
  });
  if (claimed.count === 0) return false;
  inFlight.add(c.id);
  if (run.history) historyInFlight++;
  void processChannel({ ...c, syncLockedAt: now }, run).finally(() => {
    inFlight.delete(c.id);
    if (run.history) historyInFlight--;
  });
  return true;
}

/** Kết quả tầng giờ mà processChannel cần. */
interface HourlyTierResult {
  /** Lượt đối soát phí thật không lỗi. */
  ok: boolean;
  /** Số mã đơn trên bản kê mà Hubsell không có (lượt thường); null = không đo ở lượt này. */
  unknownOrders: number | null;
}

/** Việc gọi sàn / DB của tầng nạp lịch sử (workers/history-tier.ts) — dựng mỗi lượt, không giữ gì. */
function historyTierDeps(): HistoryTierDeps {
  return {
    now: () => Date.now(),
    readOrders: readHistoryOrders,
    readFees: readHistoryFees,
    // Sàn chưa có bộ đọc phí theo cửa sổ: một lượt tầng giờ kiểu "gian mới" (HISTORY_BACKFILL_DAYS ngày).
    settleAll: async (c) => (await runHourlyTier(c, { backfill: true })).ok,
    bumpAttempts: async (channelId, attempts) => {
      // Best-effort: ghi hỏng thì vẫn chạy lượt.
      await prisma.channel
        .update({ where: { id: channelId }, select: { id: true }, data: { historyBackfillAttempts: attempts } })
        .catch((err) => console.warn("[Nạp lịch sử] Không ghi được bộ đếm sập:", (err as Error).message));
    },
    log: (line) => console.log(line),
    warn: (line) => console.warn(line),
  };
}

/** Chạy các tầng đến hạn cho MỘT gian rồi ghi hạn kế tiếp + nhả khóa. (export cho test: order-auto-sync-fast-request-db.test.ts) */
export async function processChannel(channel: Channel, run: ChannelRun = NORMAL_RUN): Promise<void> {
  const startedAt = Date.now();
  // Lượt CHỈ nạp lịch sử (nhặt bằng câu riêng): không chạy tầng nào khác, không đụng lịch quét thường.
  const tiers = run.historyOnly
    ? { fast: false, hourly: false, ads: false, pulse: false }
    : dueTiers(channel, startedAt);
  // Gian đi NHÁNH MỐC (lát 3.10): việc nạp lịch sử do tầng riêng lo theo từng phần có giới hạn —
  // nhánh "một lượt kéo trọn 90 ngày" dưới đây chỉ còn cho gian đi nhánh cũ (đường lui).
  const cursorMode = historyModeFor(channel.id) === "cursor";
  let historyWrite: HistoryWrite | null = null;
  // Gian VỪA NỐI API (historyBackfillPending, đặt lúc tạo Channel): lượt đầu kéo
  // trọn HISTORY_BACKFILL_DAYS ngày đơn + đối soát phí thật — ép tầng giờ chạy
  // ngay, không đợi hạn. Hạ cờ CHỈ khi cả hai lượt xong không lỗi (token hỏng,
  // sàn chập chờn → lượt sau thử lại) VÀ lượt đọc đơn không dừng non (21/12/2026,
  // historyBackfillVerdict). Sự cố 23/09: ANO Official nối xong, đơn
  // T7 sàn đã trả nhưng bản kê chỉ quét 7 ngày → Kiểm toán báo oan 44 đơn.
  let backfill = channel.historyBackfillPending && !cursorMode;
  // ĐẾM LẦN SẬP (21/10/2026): tiến trình chết giữa lượt backfill (OOM) thì khối
  // finally không chạy, cờ không hạ, lượt sau làm lại y hệt → vòng lặp sập. Tăng
  // bộ đếm TRƯỚC khi chạy (ghi bền), về 0 trong finally (lượt kết thúc êm, xong hay
  // lỗi đều về 0 — lỗi token/sàn vẫn thử lại mãi như cũ). Lượt đọc đơn CHƯA ĐỦ
  // (truncated) cũng không về 0 (21/12/2026): giữ cờ để nạp lại, nhưng đếm chung
  // với lượt sập để không lặp vô hạn. Số > 0 lúc nhặt gian = các lượt trước sập
  // hoặc chưa đủ; quá trần thì hạ cờ, chạy nhịp thường.
  let backfillGaveUp = false;
  if (backfill) {
    const attempt = channel.historyBackfillAttempts + 1;
    if (attempt > HISTORY_BACKFILL_MAX_ATTEMPTS) {
      backfill = false;
      backfillGaveUp = true;
      console.warn(
        `[Auto-sync] Gian mới "${channel.shopName}" (${channel.id}): lượt nạp lịch sử ${HISTORY_BACKFILL_DAYS} ngày sập giữa chừng hoặc đọc đơn CHƯA ĐỦ ${channel.historyBackfillAttempts} lần liên tiếp — HẠ CỜ, chuyển nhịp thường; lịch sử CÒN THIẾU, phải soi nhật ký "CHƯA ĐỦ" của gian rồi nạp lại bằng nút Đồng bộ tay`
      );
    } else {
      // Best-effort: ghi hỏng thì vẫn chạy lượt (ngoài try/finally — không được
      // ném ra làm gian giữ khóa tới LOCK_STALE_MS).
      await prisma.channel
        .update({
          where: { id: channel.id },
          select: { id: true },
          data: { historyBackfillAttempts: attempt },
        })
        .catch((err) =>
          console.warn(`[Auto-sync] Không ghi được bộ đếm backfill gian "${channel.shopName}":`, (err as Error).message)
        );
    }
  }
  // DỰNG LẠI SAO KÊ (02/10/2026): cờ bật → tầng giờ đọc lại TOÀN BỘ bản kê của gian
  // thay cho cửa sổ 7 ngày, ép chạy ngay; hạ cờ khi lượt đó xong không lỗi. Hiện
  // chỉ TikTok có đường dựng lại (lượt quét 7 ngày từng ghi đè làm đơn mất dòng bán).
  const rebuild = channel.settlementRebuildPending && channel.channelName === ChannelName.TIKTOK;
  if (!run.historyOnly && (backfill || rebuild)) tiers.hourly = true;
  let changed = false;
  let ordersOk = false;
  let ordersTruncated = false;
  let settlementsOk = false;
  let unknownOrders: number | null = null;
  let adsSynced = false;
  let pulse: AdsPulseResult | null = null;
  let watermark: WatermarkWrite | null = null;
  // ĐÁP LƯỢT XIN QUÉT SỚM (lát 4b): gọi một lần ngay khi lượt đã đọc xong đơn + yêu cầu hoàn (không đợi các bước
  // phí / vận đơn / tầng giờ phía sau), và gọi lại ở finally làm lưới đỡ — lượt thoát sớm hay ném lỗi cũng phải
  // xóa mốc, không thì gian bị nhặt lại mỗi nhịp. Luôn hỏi database (mốc có thể được ghi SAU lúc nhặt gian).
  let fastSyncAnswered = false;
  const answerFastSync = async (): Promise<void> => {
    if (fastSyncAnswered) return;
    fastSyncAnswered = true;
    try {
      const done = Date.now();
      if (await serveFastSyncRequest(channel.id, new Date(startedAt), new Date(done))) {
        const asked = channel.fastSyncRequestedAt?.getTime();
        console.log(
          `[Quét sớm] gian "${channel.shopName}": đọc xong đơn + yêu cầu hoàn sau ${((done - startedAt) / 1000).toFixed(1)} giây` +
            (asked ? `, chờ nhặt ${Math.max(0, (startedAt - asked) / 1000).toFixed(1)} giây` : "")
        );
      }
    } catch (err) {
      fastSyncAnswered = false; // finally thử lại một lần
      console.warn(`[Quét sớm] Không xóa được mốc xin gian "${channel.shopName}":`, (err as Error).message);
    }
  };

  try {
    if (channel.channelName === ChannelName.SHOPEE && !isShopeeConfigured()) return;
    if (channel.channelName === ChannelName.LAZADA && !isLazadaConfigured()) return;
    if (channel.channelName === ChannelName.TIKTOK && !isTikTokConfigured()) return;

    if (!run.historyOnly) {
      // Tầng nhanh chạy MỌI lượt (rẻ, idempotent) — gian được nhặt vì tầng giờ/ads
      // đến hạn thì tiện vét luôn; cửa sổ sâu khi trùng nhịp giờ.
      const fast = await runFastTier(channel, { deep: tiers.hourly, backfill, onReadsDone: answerFastSync });
      changed = fast.changed;
      ordersOk = fast.ordersOk;
      ordersTruncated = fast.ordersTruncated;
      watermark = fast.watermark;
      // Hai tầng ads: chỉ khi đường lui ADS_LANE=0 (dueTiers đã trả false khi làn Ads riêng đang chạy).
      // XUNG ads trước tầng giờ: cảnh báo tiền là thứ cần sớm nhất trong lượt.
      if (tiers.pulse) pulse = await runAdsPulse(channel);
      if (tiers.hourly) {
        const hourly = await runHourlyTier(channel, { backfill, rebuild });
        settlementsOk = hourly.ok;
        unknownOrders = hourly.unknownOrders;
      }
      if (tiers.ads) adsSynced = (await runAdsHistory(channel)).synced;
    }
    // Tầng nạp lịch sử theo mốc: SAU các tầng thường — gian đang nạp vẫn nhận đơn mới đúng nhịp.
    if (run.history) historyWrite = await runHistoryTier(channel, historyTierDeps());
  } catch (err) {
    console.error(`[Auto-sync] Lỗi xử lý gian "${channel.shopName}":`, (err as Error).message);
  } finally {
    // Lượt chỉ nạp lịch sử không đọc đơn mới → không đáp; gian vẫn còn mốc, nhịp kế nhặt bằng lượt thường.
    if (!run.historyOnly) await answerFastSync();
    const now = Date.now();
    if (run.history && !historyWrite) {
      // Được giao chạy tầng nạp mà không tới nơi (sàn chưa cấu hình, tầng trước ném lỗi):
      // dời hạn như một lượt lỗi — không để hạn cũ làm gian bị nhặt lại mỗi nhịp.
      historyWrite = historyAfterError(now);
    } else if (!run.history && cursorMode && channel.historyBackfillPending && !channel.nextHistorySyncAt) {
      // Gian vừa nối (hoặc cờ cũ vừa được bật lại) mà lượt này hết chỗ nạp: chỉ ĐẶT MỐC (không
      // gọi sàn) để câu nhặt riêng thấy gian theo hạn. Đặt mốc ở đây hay trong tầng nạp là như nhau.
      const name = channel.channelName as keyof typeof HISTORY_INITIAL_WINDOW_SEC;
      historyWrite = armHistory(now, HISTORY_BACKFILL_DAYS, HISTORY_INITIAL_WINDOW_SEC[name] ?? null);
    }
    const fast = nextFastSchedule(channel.syncBackoffLevel, changed, cadence);
    const adsFresh = adsSynced || pulse?.synced === true;
    const verdict = historyBackfillVerdict({ ordersOk, settlementsOk, ordersTruncated });
    const backfillDone = backfill && verdict.done;
    const rebuildDone = rebuild && settlementsOk;
    if (rebuildDone) {
      console.log(`[Auto-sync] Gian "${channel.shopName}": đã dựng lại sao kê từ toàn bộ bản kê, hạ cờ`);
    }
    if (backfillDone) {
      console.log(
        `[Auto-sync] Gian mới "${channel.shopName}": đã kéo trọn ${HISTORY_BACKFILL_DAYS} ngày đơn + đối soát, hạ cờ backfill`
      );
    } else if (backfill && !verdict.resetAttempts) {
      console.warn(
        `[Auto-sync] Gian mới "${channel.shopName}" (${channel.id}): lượt nạp lịch sử đọc đơn CHƯA ĐỦ — GIỮ cờ backfill, lượt sau nạp lại (lần ${channel.historyBackfillAttempts + 1}/${HISTORY_BACKFILL_MAX_ATTEMPTS})`
      );
    }
    await prisma.channel
      .update({
        where: { id: channel.id },
        data: {
          syncLockedAt: null,
          // Lượt chỉ nạp lịch sử không chạy tầng nhanh → không dời hạn, không đổi bậc giãn nhịp.
          ...(run.historyOnly ? {} : { nextFastSyncAt: new Date(now + fast.delayMs), syncBackoffLevel: fast.level }),
          ...(tiers.hourly
            ? { nextHourlySyncAt: new Date(now + withJitter(HOURLY_INTERVAL_MIN * 60 * 1000)) }
            : {}),
          ...(tiers.ads
            ? { nextAdsSyncAt: new Date(now + withJitter(adsIntervalHours * 60 * 60 * 1000)) }
            : {}),
          ...(pulse
            ? { nextAdsPulseAt: new Date(now + withJitter(pulse.delayMin * 60 * 1000)) }
            : {}),
          ...(adsFresh ? { lastAdsSyncAt: new Date(now) } : {}),
          ...(adsSynced ? { adsBackfillPending: false } : {}),
          ...(backfillDone ? { historyBackfillPending: false } : {}),
          ...(backfillGaveUp ? { historyBackfillPending: false } : {}),
          // Lượt backfill kết thúc êm (xong hay lỗi) → bộ đếm sập về 0. Lượt đọc đơn
          // CHƯA ĐỦ giữ nguyên số đã tăng lúc nhặt → quá trần thì nhánh trên hạ cờ.
          ...((backfill && verdict.resetAttempts) || backfillGaveUp ? { historyBackfillAttempts: 0 } : {}),
          ...(rebuildDone ? { settlementRebuildPending: false } : {}),
          // Mốc nước (lát 3.2) ghi cùng câu UPDATE lịch — không thêm câu lệnh nào.
          ...(watermark ?? {}),
          // Phát hiện hổng (lát 3.10b, chạy bóng): số đơn lạ trên bản kê của lượt đối soát thường.
          ...(unknownOrders !== null ? { settleUnknownOrders: unknownOrders, settleUnknownAt: new Date(now) } : {}),
          // Mốc nạp lịch sử (lát 3.10) cũng vậy. Nhánh cũ và nhánh mốc không bao giờ cùng ghi cờ
          // historyBackfillPending / bộ đếm: gian đi nhánh mốc thì `backfill` ở trên luôn false.
          ...(historyWrite ?? {}),
        },
      })
      .catch((err) =>
        console.error(`[Auto-sync] Không ghi được lịch gian "${channel.shopName}":`, (err as Error).message)
      );
  }
}

/**
 * Lượt đọc sàn chạm chốt chặn số trang = còn dữ liệu CHƯA đọc (hợp đồng
 * integrations/sync-contract.ts, lát 3.1). Trước 29/09/2026 việc này hoàn toàn
 * im lặng; nay mọi lượt đọc (đơn, yêu cầu hoàn) đều báo một dòng cùng từ khóa
 * "CHƯA ĐỦ". Nạp tiếp phần còn thiếu là việc của mốc nước từng gian (lát 3.2):
 * mốc không tiến khi chưa đủ, lượt sau đọc tiếp. Lượt nạp lịch sử gian mới chưa
 * đủ thì GIỮ cờ backfill, tối đa HISTORY_BACKFILL_MAX_ATTEMPTS lượt liên tiếp
 * (21/12/2026, services/sync-schedule.ts historyBackfillVerdict) — trước đó hạ cờ
 * luôn với lý do "lát 3.2 bù", nhưng mốc nước chỉ quét trục update_time từ lúc
 * nối gian, KHÔNG bù được đơn cũ chưa từng đọc.
 */
function warnIfIncomplete(
  channel: Channel,
  what: "đơn" | "yêu cầu hoàn",
  r: SyncCompleteness & { fetched?: number; scanned?: number },
  backfill?: boolean
): void {
  if (!r.truncated) return;
  console.warn(incompleteReadMessage(channel, what, r, backfill ? "nạp lịch sử" : "quét biến động"));
}

// ============================================================
// TẦNG NHANH — đơn, phí ước tính, đơn hoàn, vận đơn, hóa đơn, cứu đơn.
// Trả về true nếu lượt quét đơn thấy biến động (để tính bậc giãn nhịp).
// ============================================================
async function runFastTier(
  channel: Channel,
  opts: {
    deep: boolean;
    backfill?: boolean;
    /** Gọi ngay khi đã đọc xong ĐƠN + YÊU CẦU HOÀN của gian (thứ màn quét mã cần) — trước các bước phí / vận đơn. */
    onReadsDone?: () => Promise<void>;
  }
): Promise<{ changed: boolean; ordersOk: boolean; ordersTruncated: boolean; watermark: WatermarkWrite | null }> {
  let changed = false;
  let ordersOk = false;
  /** Lượt đọc đơn dừng non (còn đơn chưa đọc) — lượt nạp lịch sử dựa vào đây để giữ cờ. */
  let ordersTruncated = false;
  /** Hai cột mốc nước cần ghi sau lượt đơn (null = không ghi: backfill / lỗi / đường lui). */
  let watermark: WatermarkWrite | null = null;
  // Cửa sổ đọc của lượt — tính TRƯỚC khi gọi sàn (now0 là lúc bắt đầu, không phải lúc xong).
  const plan = opts.backfill ? null : planOrderWindow(channel, Date.now());
  const window = plan ? { updateTimeFrom: plan.fromSec, updateTimeTo: plan.toSec } : null;
  // Mã đơn Shopee vừa tạo / đổi trạng thái lượt này → tầng ước tính escrow hỏi lại (lát B 12/10).
  const escrowCodes: string[] = [];

  // --- Đơn hàng ---
  // Lượt backfill gian mới: trục create_time, cửa sổ HISTORY_BACKFILL_DAYS — đúng
  // tham số nút "Đồng bộ đơn" tay đã chạy thật (cắt lát 15 ngày bên trong service).
  try {
    if (channel.channelName === ChannelName.SHOPEE) {
      const r = window
        ? await syncShopeeOrders(channel, window)
        : await syncShopeeOrders(channel, { daysBack: HISTORY_BACKFILL_DAYS });
      changed = r.created > 0 || r.updated > 0;
      ordersTruncated = r.truncated;
      escrowCodes.push(...r.changedOrderCodes);
      warnIfIncomplete(channel, "đơn", r, opts.backfill);
      if (plan) watermark = nextWatermark(plan, r);
      if (r.created > 0) {
        console.log(
          `[Auto-sync] Shopee "${channel.shopName}": +${r.created} đơn mới (${r.updated} cập nhật, ${r.unchanged} không đổi)`
        );
      }
    } else if (channel.channelName === ChannelName.TIKTOK) {
      // Trục update_time như hai sàn kia — bắt cả đơn cũ vừa hủy/hoàn. Đồng bộ
      // lô KHÔNG trừ kho (webhook lo); chỉ upsert trạng thái/tiền/vận đơn.
      const r = window
        ? await syncTiktokOrders(channel, window)
        : await syncTiktokOrders(channel, { daysBack: HISTORY_BACKFILL_DAYS });
      changed = r.created > 0 || r.updated > 0;
      ordersTruncated = r.truncated;
      warnIfIncomplete(channel, "đơn", r, opts.backfill);
      if (plan) watermark = nextWatermark(plan, r);
      if (r.created > 0) {
        console.log(
          `[Auto-sync] TikTok "${channel.shopName}": +${r.created} đơn mới (${r.updated} cập nhật, ${r.unchanged} không đổi)`
        );
      }
    } else {
      const r = window
        ? await syncLazadaOrders(channel, window)
        : await syncLazadaOrders(channel, { daysBack: HISTORY_BACKFILL_DAYS });
      changed = r.created > 0 || r.updated > 0;
      ordersTruncated = r.truncated;
      warnIfIncomplete(channel, "đơn", r, opts.backfill);
      if (plan) watermark = nextWatermark(plan, r);
      if (r.created > 0) {
        console.log(
          `[Auto-sync] Lazada "${channel.shopName}": +${r.created} đơn mới (${r.updated} cập nhật, ${r.unchanged} không đổi)`
        );
      }
    }
    if (plan) {
      const line = watermarkLogLine(channel, plan, watermark);
      if (line) console.log(line);
    }
    // Đồng bộ đơn OK → reset bộ đếm lỗi (nguồn cảnh báo "sàn trễ đồng bộ"
    // tự đóng). Best-effort: lỗi ghi bookkeeping không được chặn lượt quét.
    await prisma.channel
      .update({
        where: { id: channel.id },
        data: { lastSyncAt: new Date(), lastSyncError: null, syncFailCount: 0 },
      })
      .catch(() => {});
    ordersOk = true;
  } catch (err) {
    // Lỗi một gian (token hết hạn, sàn chập chờn) không được chặn gian khác.
    const message = (err as Error).message;
    console.error(`[Auto-sync] Lỗi đồng bộ đơn gian "${channel.shopName}":`, message);
    // Đếm lượt lỗi LIÊN TIẾP — detector Trung tâm điều hành báo khi ≥ 3.
    const failed = await prisma.channel
      .update({
        where: { id: channel.id },
        data: { lastSyncError: message, syncFailCount: { increment: 1 } },
        select: { syncFailCount: true },
      })
      .catch(() => null);
    // Lưới thứ hai của luật mất ủy quyền (integrations/auth-loss.ts): lỗi LỚP QUYỀN
    // (token/quyền bị sàn từ chối) → ép làm mới token ở lượt kế để luật đếm phán xử,
    // không chờ access_token tự hết hạn (TikTok 7 ngày). Mã lỗi LẠ lặp đủ 3 lượt liên
    // tiếp cũng ép một lần (06/11/2026 — TORANO, TikTok 36009005 không có trong bảng mã).
    // Chỉ 3 sàn API, không Offline.
    const platform = channel.channelName;
    const failCount = failed?.syncFailCount ?? channel.syncFailCount + 1;
    if (
      (platform === ChannelName.SHOPEE || platform === ChannelName.TIKTOK || platform === ChannelName.LAZADA) &&
      shouldForceRefreshAfterScanFailure(platform, err, failCount)
    ) {
      await forceTokenRefresh(channel.id, `${platform} "${channel.shopName}"`, err);
    }
    // Gian lỗi coi như "có biến động": giữ nhịp gốc để phục hồi nhanh khi sàn ổn lại.
    changed = true;
  }

  if (channel.channelName === ChannelName.TIKTOK) {
    // --- ĐƠN HOÀN / HỦY TikTok (Return & Refund API) — số của sàn cho Lãi/Lỗ
    // + danh sách kho.
    try {
      const ret = await syncTiktokReturns(channel, {
        daysBack: opts.deep ? RETURNS_DAYS_BACK_DEEP : RETURNS_DAYS_BACK,
      });
      warnIfIncomplete(channel, "yêu cầu hoàn", ret);
      if (ret.flagged > 0 || ret.unflagged > 0 || ret.itemsUpdated > 0) {
        console.log(
          `[Auto-sync] Đơn hoàn TikTok "${channel.shopName}": +${ret.flagged} chờ về tay, ${ret.unflagged} hạ cờ, ${ret.itemsUpdated} dòng SKU trả (${ret.scanned} yêu cầu)`
        );
      }
      // Yêu cầu trả hàng vừa đóng: đọc nhật ký một lần để biết kiện có về thật không (13/12/2026).
      if (ret.closureChecked > 0 || ret.closurePending > 0) {
        console.log(
          `[Auto-sync] Đơn hoàn TikTok "${channel.shopName}": đọc nhật ký ${ret.closureChecked} yêu cầu vừa đóng — ${ret.closureNoArrival} không có căn cứ kiện về, ${ret.keptByBuyer} khách giữ hàng, ${ret.closurePending} để lượt sau${tiktokReturnClosureMode() === "shadow" ? " — CHẠY BÓNG, dữ liệu vẫn ghi như cũ" : ""}`
        );
      }
    } catch (err) {
      console.error(
        `[Auto-sync] Lỗi đồng bộ đơn hoàn TikTok "${channel.shopName}":`,
        (err as Error).message
      );
    }
    // Đơn + yêu cầu hoàn đã đọc xong → đáp lượt xin quét sớm của màn quét mã (lát 4b), không đợi các bước sau.
    await opts.onReadsDone?.();
    // --- KHÁCH XIN HỦY (cancellations/search, 23/10/2026): lưới đỡ cho webhook
    // type 11 rơi — quét yêu cầu biến động 3 ngày (sàn tự chấp nhận sau 48 h nên
    // không có yêu cầu chờ nào già hơn) + hạ cờ đơn sàn không còn báo chờ.
    try {
      const c = await syncTiktokCancelRequests(channel, {
        sinceMs: Date.now() - CANCEL_REQUEST_DAYS_BACK * 24 * 60 * 60 * 1000,
        historical: opts.backfill,
      });
      if (c.flagged > 0 || c.unflagged > 0) {
        console.log(
          `[Auto-sync] Khách xin hủy TikTok "${channel.shopName}": +${c.flagged} bật cờ, ${c.unflagged} hạ cờ (${c.scanned} yêu cầu)`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi quét yêu cầu hủy TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // --- CỨU ĐƠN GIAO THẤT BẠI (tracking API, cùng khuôn vé DeliveryTrackingTask).
    try {
      const df = await processTiktokDeliveryTracking(channel);
      if (df.noticed > 0 || df.saved > 0 || df.lost > 0 || df.recounted > 0) {
        console.log(
          `[Auto-sync] Cứu đơn TikTok "${channel.shopName}": +${df.noticed} cảnh báo (${df.chatSkipped} chưa nhắn — TikTok chưa nối chat), +${df.saved} cứu được, +${df.lost} mất đơn, ${df.recounted} đếm lại — ${df.ran} call tracking, +${df.enqueued} vé mới, ${df.cleaned} vé dọn`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi hàng đợi cứu đơn TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // Các khối dưới (phí ước tính escrow, tracking backfill, hóa đơn người mua)
    // là API riêng của Shopee — TikTok dừng ở đây.
    return { changed, ordersOk, ordersTruncated, watermark };
  }

  if (channel.channelName === ChannelName.LAZADA) {
    // --- ĐƠN HOÀN Lazada (Reverse Order API) — đọc số của sàn (giải pháp hoàn,
    // tiền hoàn, SKU trả, tracking chiều hoàn) cho Lãi/Lỗ + danh sách kho.
    try {
      const ret = await syncLazadaReturns(channel, {
        daysBack: opts.deep ? RETURNS_DAYS_BACK_DEEP : RETURNS_DAYS_BACK,
      });
      warnIfIncomplete(channel, "yêu cầu hoàn", ret);
      if (ret.flagged > 0 || ret.unflagged > 0 || ret.itemsUpdated > 0) {
        console.log(
          `[Auto-sync] Đơn hoàn Lazada "${channel.shopName}": +${ret.flagged} chờ về tay, ${ret.unflagged} hạ cờ, ${ret.itemsUpdated} dòng SKU trả (${ret.scanned} yêu cầu)`
        );
      }
    } catch (err) {
      console.error(
        `[Auto-sync] Lỗi quét đơn hoàn Lazada "${channel.shopName}":`,
        (err as Error).message
      );
    }
    // Đơn + yêu cầu hoàn đã đọc xong → đáp lượt xin quét sớm của màn quét mã (lát 4b), không đợi các bước sau.
    await opts.onReadsDone?.();
    return { changed, ordersOk, ordersTruncated, watermark };
  }

  // ---------- Shopee ----------

  // --- ĐƠN HOÀN Shopee (Returns API) — nguồn duy nhất thấy yêu cầu Trả
  // hàng/Hoàn tiền trên đơn đã COMPLETED, kèm mã vận đơn CHIỀU HOÀN cho kho quét.
  // Chạy TRƯỚC ước tính phí (12/10): đơn vừa đổi cờ hoàn cần hỏi lại escrow ngay.
  try {
    const ret = await syncShopeeReturns(channel, {
      daysBack: opts.deep ? RETURNS_DAYS_BACK_DEEP : RETURNS_DAYS_BACK,
    });
    warnIfIncomplete(channel, "yêu cầu hoàn", ret);
    escrowCodes.push(...ret.changedOrderCodes);
    if (ret.flagged > 0 || ret.unflagged > 0 || ret.trackingSaved > 0) {
      console.log(
        `[Auto-sync] Đơn hoàn Shopee "${channel.shopName}": +${ret.flagged} chờ về tay, ${ret.unflagged} hạ cờ (yêu cầu hủy), ${ret.trackingSaved} mã vận đơn hoàn, ${ret.ordersFetched} đơn cũ kéo mới`
      );
    }
  } catch (err) {
    console.error(
      `[Auto-sync] Lỗi quét đơn hoàn Shopee "${channel.shopName}":`,
      (err as Error).message
    );
  }
  // Đơn + yêu cầu hoàn đã đọc xong → đáp lượt xin quét sớm của màn quét mã (lát 4b), không đợi các bước sau.
  await opts.onReadsDone?.();

  // --- Phí ƯỚC TÍNH cho đơn chờ đối soát (anh Trung chốt 12/10, lát B băng
  // thông worker): mỗi lượt chỉ hỏi đơn CHƯA CÓ SỐ (chủ shop 06/08: phí đơn mới
  // hiện chậm) + đơn vừa đổi trạng thái giao/hoàn ở hai bước trên; lưới đỡ một
  // lần/ngày cho đơn đã giao chưa quyết toán; gian mới nạp lịch sử thì vét hết.
  // Số không đổi thì không ghi. isSettled vẫn false — giữ nhãn "chờ đối soát".
  try {
    const sweep = opts.backfill ? "all" : claimDailyEscrowSweep(channel.id) ? "delivered" : "new";
    const est = await syncShopeePendingEscrowEstimates(channel, {
      sweep,
      orderCodes: escrowCodes,
      daysBack: opts.backfill ? HISTORY_BACKFILL_DAYS : SETTLE_DAYS_BACK,
    });
    if (est.scanned > 0) {
      console.log(
        `[Auto-sync] Ước tính phí Shopee "${channel.shopName}" (${sweep}): hỏi ${est.scanned} đơn, ${est.updated} đổi số, ${est.unchanged} giữ nguyên${est.errors ? `, ${est.errors} lỗi` : ""}`
      );
    }
  } catch (err) {
    console.error(
      `[Auto-sync] Lỗi ước tính phí gian "${channel.shopName}":`,
      (err as Error).message
    );
  }
  // Điền dần mã vận đơn CHIỀU ĐI còn trống — có tiết chế quota, ưu tiên đơn mới.
  try {
    const bf = await backfillShopeeTrackingCodes(channel, { limit: TRACKING_BACKFILL_PER_SWEEP });
    if (bf.saved > 0) {
      console.log(
        `[Auto-sync] Vận đơn Shopee "${channel.shopName}": điền ${bf.saved}/${bf.checked} mã còn trống`
      );
    }
  } catch (err) {
    console.error(
      `[Auto-sync] Lỗi backfill vận đơn Shopee "${channel.shopName}":`,
      (err as Error).message
    );
  }
  // KHÁCH YÊU CẦU XUẤT HÓA ĐƠN (24/08): đơn vừa ĐÃ GIAO → hỏi get_buyer_invoice_info
  // lưu thông tin người mua TRƯỚC khi Shopee ẩn (30 ngày). Gian chưa mở tính năng → module tự backoff 24h.
  try {
    const inv = await syncShopeeBuyerInvoiceRequests(channel);
    if (inv.requested > 0 || inv.maskedRetry > 0) {
      console.log(
        `[Auto-sync] Yêu cầu hóa đơn Shopee "${channel.shopName}": +${inv.requested} đơn khách cần hóa đơn, ${inv.none} không yêu cầu, ${inv.maskedRetry} còn che (${inv.scanned} đơn hỏi)`
      );
    }
  } catch (err) {
    console.error(
      `[Auto-sync] Lỗi kéo yêu cầu hóa đơn Shopee "${channel.shopName}" (shop có thể chưa được mở tính năng):`,
      (err as Error).message
    );
  }
  // CỨU ĐƠN GIAO THẤT BẠI — hàng đợi DeliveryTrackingTask (26/08): một call gộp
  // dọn vé → phát vé → nhặt vé đến hạn theo TRẦN call/gian/nhịp.
  try {
    const df = await processShopeeDeliveryTracking(channel);
    if (df.noticed > 0 || df.saved > 0 || df.lost > 0 || df.recounted > 0) {
      console.log(
        `[Auto-sync] Cứu đơn Shopee "${channel.shopName}": +${df.noticed} cảnh báo (${df.chatSent} đã nhắn khách, ${df.chatFailed} sàn từ chối, ${df.chatSkipped} bỏ qua), +${df.saved} cứu được, +${df.lost} mất đơn, ${df.recounted} đếm lại lượt hỏng — ${df.ran} call tracking, +${df.enqueued} vé mới, ${df.cleaned} vé dọn`
      );
    }
  } catch (err) {
    console.error(
      `[Auto-sync] Lỗi hàng đợi cứu đơn gian "${channel.shopName}":`,
      (err as Error).message
    );
  }
  return { changed, ordersOk, ordersTruncated, watermark };
}

// ============================================================
// TẦNG NHỊP GIỜ — đối soát phí thật, payout/rút ví, cảnh báo điều hành.
// ============================================================
async function runHourlyTier(
  channel: Channel,
  opts: { backfill?: boolean; rebuild?: boolean } = {}
): Promise<HourlyTierResult> {
  // Cửa sổ đối soát: gian mới = HISTORY_BACKFILL_DAYS, nhịp thường = SETTLE_DAYS_BACK.
  // `ok` = lượt đối soát phí thật KHÔNG lỗi (processChannel dùng để hạ cờ backfill).
  const settleDays = opts.backfill ? HISTORY_BACKFILL_DAYS : SETTLE_DAYS_BACK;
  let settlementsOk = false;
  // Số mã đơn có trên bản kê mà Hubsell không có — chỉ lấy ở lượt THƯỜNG (cửa sổ gần đây): lượt
  // nạp lịch sử / dựng lại đọc cả bản kê trước ngày nối gian nên con số ở đó không nói lên hổng.
  let unknownOrders: number | null = null;
  const regular = !opts.backfill && !opts.rebuild;
  if (channel.channelName === ChannelName.LAZADA) {
    // Bọc try riêng (25/08): đối soát lỗi không được nuốt payout đứng sau.
    try {
      const s = await syncLazadaSettlements(channel, { daysBack: settleDays });
      settlementsOk = true;
      if (regular) unknownOrders = s.ordersNotFound;
      if (s.ordersUpdated > 0) {
        console.log(
          `[Auto-sync] Đối soát Lazada "${channel.shopName}": ${s.ordersUpdated} đơn nhận số phí thật (${s.transactions} dòng sao kê)`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi đối soát Lazada "${channel.shopName}":`, (err as Error).message);
    }
    // Đợt CHI TIỀN về bank (payout theo kỳ sao kê) → WalletWithdrawal.
    try {
      const po = await syncLazadaPayouts(channel, { daysBack: PAYOUT_DAYS_BACK });
      if (po.created > 0 || po.updated > 0) {
        console.log(
          `[Auto-sync] Payout Lazada "${channel.shopName}": +${po.created} đợt mới, ${po.updated} cập nhật`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi sync payout Lazada "${channel.shopName}":`, (err as Error).message);
    }
  } else if (channel.channelName === ChannelName.TIKTOK) {
    // Bản kê giải ngân TikTok 7 ngày gần nhất → số phí/tiền về thật cho từng đơn.
    try {
      // Dựng lại: không truyền mốc → đọc từ đơn cũ nhất của gian, cắt lát 30 ngày.
      // Backfill: chế độ since → cắt lát 30 ngày như nút tay (?full), không dồn 90 ngày một cửa sổ.
      const s = opts.rebuild
        ? await syncTiktokSettlements(channel)
        : opts.backfill
          ? await syncTiktokSettlements(channel, {
              since: new Date(Date.now() - HISTORY_BACKFILL_DAYS * 86_400_000),
            })
          : await syncTiktokSettlements(channel, { daysBack: SETTLE_DAYS_BACK });
      settlementsOk = true;
      if (regular) unknownOrders = s.ordersNotFound;
      if (s.ordersUpdated > 0 || s.ordersUnchanged > 0) {
        console.log(
          `[Auto-sync] Đối soát TikTok "${channel.shopName}": ${s.ordersUpdated} đơn nhận số phí thật, ${s.ordersUnchanged} giữ nguyên (${s.transactions} dòng bản kê)`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi đối soát TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // Số ƯỚC TÍNH CỦA SÀN cho đơn chưa quyết toán (Get Unsettled Transactions
    // 202507) → P&L real-time không bịa % (cùng vai trò escrow ước tính Shopee).
    try {
      const u = await syncTiktokUnsettledEstimates(channel, {
        daysBack: opts.backfill ? HISTORY_BACKFILL_DAYS : UNSETTLED_DAYS_BACK,
      });
      if (u.ordersUpdated > 0 || u.ordersUnchanged > 0) {
        console.log(
          `[Auto-sync] Ước tính TikTok "${channel.shopName}": ${u.ordersUpdated} đơn đổi số, ${u.ordersUnchanged} giữ nguyên (${u.transactions} dòng, ${u.ordersNotFound} chưa có đơn)`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi ước tính unsettled TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // VOUCHER SHOP TỪ GET ORDER PRICE DETAILS (lát 3, 29/10/2026) — chạy SAU bản kê:
    // đơn vừa có bản kê (thật/ước tính) mà chưa đọc price_detail được hỏi sàn MỘT
    // lần, mới nhất trước, tối đa 200 đơn/lượt (90 ngày bù dần). Không có đơn chờ
    // thì chỉ tốn một câu đọc chỉ mục. Số ghi vào Order → trigger đánh bẩn sổ cái.
    try {
      await backfillTiktokPriceDetails(channel, { limit: 200 });
    } catch (err) {
      console.error(`[Auto-sync] Lỗi price_detail TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // QUÉT BÙ YÊU CẦU HOÀN THEO MÃ ĐƠN (02/10/2026) — chạy SAU bản kê: đơn vừa
    // nhận tiền hoàn từ bản kê mà chưa từng đọc yêu cầu hoàn (hoàn xong trước
    // ngày nối gian) được hỏi sàn theo order_ids, mỗi đơn một lần. Không có đơn
    // chờ thì chỉ tốn một câu đọc chỉ mục, không gọi sàn.
    try {
      const b = await backfillTiktokReturnsByOrder(channel);
      if (b.looked > 0 || b.more) {
        console.log(
          `[Auto-sync] Quét bù đơn hoàn TikTok "${channel.shopName}": hỏi sàn ${b.looked} đơn, ${b.withReturns} đơn có yêu cầu hoàn (${b.scanned} yêu cầu) — ${b.delivered} ghi kiện đã về, ${b.keptByBuyer} sàn cho khách giữ hàng, ${b.unflagged} hạ cờ, ${b.itemsUpdated} dòng SKU trả, đọc nhật ký ${b.closureChecked} yêu cầu đã đóng (${b.closureNoArrival} không có căn cứ kiện về, ${b.closurePending} để lượt sau)${b.more ? "; còn đơn chờ lượt sau" : ""}`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi quét bù đơn hoàn TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // Sổ cái ví (withdrawals, 23/10) → Channel.walletBalance + WalletWithdrawal
    // (dòng WITHDRAW/PAYMENT = tiền về bank, cùng cột với Lazada payout).
    try {
      const w = await syncTiktokWallet(channel);
      if (w.created > 0 || w.updated > 0 || w.bankCreated > 0) {
        console.log(
          `[Auto-sync] Ví TikTok "${channel.shopName}": +${w.created} dòng mới, ${w.updated} cập nhật, ${w.bankCreated} đợt về bank mới → số dư ${Math.round(w.walletBalance).toLocaleString("vi-VN")}${w.more ? " (còn trang)" : ""}`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi sổ cái ví TikTok "${channel.shopName}":`, (err as Error).message);
    }
    // "Chưa thanh toán" sàn tự công bố (09/10) → Channel.pendingIncome, một call.
    try {
      await syncTiktokPendingIncome(channel);
    } catch (err) {
      console.error(`[Auto-sync] Lỗi đọc Chưa thanh toán TikTok "${channel.shopName}":`, (err as Error).message);
    }
  } else if (channel.channelName === ChannelName.SHOPEE) {
    // Bọc try riêng (25/08): đối soát ném lỗi không được nuốt rút ví + cảnh báo.
    try {
      // Nhịp giờ thường: đơn đã quyết toán mà sàn không đổi gì thì không hỏi / ghi lại (24/12/2026).
      const s = await syncShopeeSettlements(channel, { daysBack: settleDays, skipUnchanged: regular });
      settlementsOk = true;
      if (regular) unknownOrders = s.ordersNotFound;
      if (s.ordersUpdated > 0 || s.ordersUnchanged > 0) {
        console.log(
          `[Auto-sync] Đối soát Shopee "${channel.shopName}": ${s.ordersUpdated} đơn nhận số phí thật, ${s.ordersUnchanged} giữ nguyên, ${s.ordersSkipped} không hỏi lại (${s.transactions} đơn giải ngân)`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi đối soát Shopee "${channel.shopName}":`, (err as Error).message);
    }
    // QUÉT BÙ YÊU CẦU HOÀN THEO MÃ ĐƠN (02/10/2026, cùng khuôn TikTok) — chạy SAU
    // đối soát: đơn có tiền hoàn trên sao kê mà chưa từng đọc yêu cầu hoàn (hoàn
    // xong trước ngày nối gian) được hỏi sàn qua get_escrow_detail →
    // get_return_detail, mỗi đơn một lần. Không có đơn chờ thì chỉ tốn một câu
    // đọc chỉ mục, không gọi sàn.
    try {
      const b = await backfillShopeeReturnsByOrder(channel);
      if (b.candidates > 0) {
        console.log(
          `[Auto-sync] Quét bù đơn hoàn Shopee "${channel.shopName}": hỏi sàn ${b.looked} đơn, ${b.withReturns} đơn có yêu cầu hoàn (${b.scanned} yêu cầu) — ${b.delivered} ghi kiện đã về, ${b.flagged} cắm chờ kho xác nhận, ${b.itemsUpdated} dòng SKU trả, ${b.failed} đơn lỗi${b.more ? "; còn đơn chờ lượt sau" : ""}`
        );
      }
    } catch (err) {
      console.error(`[Auto-sync] Lỗi quét bù đơn hoàn Shopee "${channel.shopName}":`, (err as Error).message);
    }
    // Lệnh RÚT VÍ về bank (get_wallet_transaction_list, read-only) → WalletWithdrawal.
    try {
      const wd = await syncShopeeWithdrawals(channel, { daysBack: PAYOUT_DAYS_BACK });
      if (wd.created > 0 || wd.updated > 0) {
        console.log(
          `[Auto-sync] Rút ví Shopee "${channel.shopName}": +${wd.created} lệnh mới, ${wd.updated} cập nhật`
        );
      }
    } catch (err) {
      console.error(
        `[Auto-sync] Lỗi sync rút ví Shopee "${channel.shopName}" (app có thể chưa bật quyền ví):`,
        (err as Error).message
      );
    }
    // "Chưa thanh toán" sàn tự công bố (09/10) → Channel.pendingIncome, một call.
    try {
      await syncShopeePendingIncome(channel);
    } catch (err) {
      console.error(`[Auto-sync] Lỗi đọc Chưa thanh toán Shopee "${channel.shopName}":`, (err as Error).message);
    }
  }

  // KIỂM TOÁN PHÍ SÀN (30/08): quét cảnh báo NGAY SAU đối soát — detectFeeAudit
  // cần chạy cả khi không ai mở Dashboard thì chuông mới chủ động. scanOpsAlerts
  // tự throttle 10'/chủ shop + notify chống trùng 24h; hàm không bao giờ ném lỗi.
  await scanOpsAlerts(channel.userId);
  return { ok: settlementsOk, unknownOrders };
}
