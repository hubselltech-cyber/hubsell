// ============================================================
// LỊCH SYNC THEO GIAN — điểm chạm dùng chung cho route/oauth (12/09/2026)
//
// Worker workers/order-auto-sync.ts là nơi DUY NHẤT chạy sync theo lịch; các
// nơi khác chỉ "nudge" hạn kế tiếp về NGAY để worker nhặt trong ≤1 nhịp (20s),
// không tự gọi API sàn trong request (tách vai web/worker, chống gọi trùng).
//
// Từ tối 12/09 (docs/ADS-NHIP-CANH-BAO.md): nudge / Làm mới kích XUNG
// (nextAdsPulseAt — cấu hình + số hôm nay + ví), không kích tầng lịch sử.
// Nhịp lấy từ config/ads-cadence.ts.
// ============================================================

import { ChannelName } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ADS_CADENCE } from "../config/ads-cadence";

/** Cửa sổ kéo lại mỗi lượt lịch sử (ngày). */
export const ADS_SYNC_DAYS_BACK = ADS_CADENCE.WINDOW_DAYS;
/** Cửa sổ lần đầu / vừa nối Hubsell Ads (ngày). */
export const ADS_BACKFILL_DAYS = ADS_CADENCE.BACKFILL_DAYS;
/** Mở trang Trợ lý mà số ads cũ hơn ngưỡng này → nudge xung. */
export const ADS_STALE_MS = ADS_CADENCE.STALE_NUDGE_MIN * 60 * 1000;
/** Hai lần bấm Làm mới cách nhau dưới ngưỡng này → không kéo lại (chống spam quota). */
export const ADS_REFRESH_MIN_GAP_MS = ADS_CADENCE.REFRESH_GAP_MIN * 60 * 1000;

/**
 * Cửa sổ LỊCH SỬ kéo về khi gian VỪA NỐI API (ngày): đơn (trục create_time, đúng
 * tham số nút "Đồng bộ đơn" tay) + đối soát phí thật (bản kê / escrow / sao kê).
 * 90 ngày = trùng cửa sổ Kiểm toán phí sàn (PENDING_MAX_AGE_DAYS) và đủ vòng đời
 * giao – trả – quyết toán của cả 3 sàn. Đơn cũ hơn KHÔNG kéo về — anh Trung 23/09:
 * đã chốt kéo 3 tháng thì phải NÓI RÕ với khách (HISTORY_BACKFILL_NOTICE; FE chép
 * tay cùng nội dung ở app/channels/page.tsx — đổi một nơi phải đổi cả hai).
 * Cờ Channel.historyBackfillPending đặt lúc TẠO gian, worker hạ khi xong cả hai lượt.
 */
export const HISTORY_BACKFILL_DAYS = 90;
/**
 * Lượt nạp lịch sử SẬP giữa chừng (tiến trình chết trước câu UPDATE hạ cờ — OOM
 * 20–21/10/2026, Bella Look 8 lần/đêm) được thử lại tối đa chừng này lần liên
 * tiếp (Channel.historyBackfillAttempts, tăng trước khi chạy, về 0 khi lượt kết
 * thúc êm). Quá trần → worker hạ cờ, gian chạy nhịp thường; phần lịch sử thiếu bù
 * bằng mốc nước / nút "Đồng bộ đơn" + "?full" tay, kèm log [Auto-sync] để soi.
 * Từ 21/12/2026 lượt đọc đơn CHƯA ĐỦ (truncated) cũng đếm vào đây — xem
 * historyBackfillVerdict bên dưới. 3 là số có sẵn từ 21/10, không đổi.
 */
export const HISTORY_BACKFILL_MAX_ATTEMPTS = 3;

/**
 * Lượt nạp lịch sử vừa kết thúc ÊM (không sập): hạ cờ chưa, bộ đếm về 0 chưa.
 *
 * 21/12/2026 — trước đó `xong = đơn không lỗi + đối soát không lỗi`, KHÔNG xét
 * `truncated`: lượt đọc đơn dừng non (còn đơn chưa đọc) vẫn hạ cờ, không lượt nào
 * đọc lại → gian mới nối thiếu đơn lặng lẽ (docs/DONG-BO-GIAI-DOAN-3.md mục 9).
 * Nay đọc đơn chưa đủ thì GIỮ cờ để lượt sau nạp lại. Để không lặp vô hạn (mỗi
 * lượt đọc lại 90 ngày), lượt chưa đủ KHÔNG đưa bộ đếm `historyBackfillAttempts`
 * về 0 — nó đếm chung với lượt sập, quá HISTORY_BACKFILL_MAX_ATTEMPTS lần liên
 * tiếp thì worker hạ cờ kèm cảnh báo (nhánh có sẵn từ 21/10).
 * Lượt LỖI (token hỏng, sàn chập chờn) như cũ: giữ cờ, bộ đếm về 0, thử lại mãi.
 * Thuần, không DB — test workers/__tests__/order-auto-sync-schedule.test.ts.
 */
export function historyBackfillVerdict(r: {
  ordersOk: boolean;
  settlementsOk: boolean;
  /** Lượt đọc đơn dừng non — còn đơn CHƯA đọc (integrations/sync-contract.ts). */
  ordersTruncated: boolean;
}): { done: boolean; resetAttempts: boolean } {
  const incomplete = r.ordersOk && r.ordersTruncated;
  return {
    done: r.ordersOk && r.settlementsOk && !incomplete,
    resetAttempts: !incomplete,
  };
}

export const HISTORY_BACKFILL_NOTICE =
  "Hubsell đang kéo danh mục sản phẩm, đơn hàng và số đối soát của 3 tháng gần nhất (90 ngày) về, thường xong trong vài phút. Đơn cũ hơn 3 tháng không được kéo về.";

/**
 * Gian vừa nối (lại) Hubsell Ads: lượt lịch sử kế tiếp kéo lùi 30 ngày và
 * đến hạn ngay, xung cũng đến hạn ngay. Best-effort — không ném lỗi ra OAuth.
 */
export async function markAdsBackfill(channelId: string): Promise<void> {
  await prisma.channel
    .update({
      where: { id: channelId },
      data: { adsBackfillPending: true, nextAdsSyncAt: new Date(), nextAdsPulseAt: new Date() },
    })
    .catch(() => {});
}

/**
 * Trang Trợ lý quảng cáo mở: số ads cũ quá ngưỡng thì kéo hạn XUNG về ngay.
 * Trả true khi worker SẼ (hoặc đang) kéo — FE dựa vào đó tự nạp lại sau vài
 * chục giây. Không ném lỗi (chỉ là tiện ích làm tươi).
 */
export async function nudgeAdsSyncIfStale(channelId: string, now = Date.now()): Promise<boolean> {
  try {
    const ch = await prisma.channel.findUnique({
      where: { id: channelId },
      select: { lastAdsSyncAt: true, nextAdsPulseAt: true },
    });
    if (!ch) return false;
    const fresh = ch.lastAdsSyncAt && now - ch.lastAdsSyncAt.getTime() < ADS_STALE_MS;
    if (fresh) return false;
    // Đã đến hạn / đang có worker cầm gian → không cần đụng, chỉ báo FE chờ.
    if (!ch.nextAdsPulseAt || ch.nextAdsPulseAt.getTime() <= now) return true;
    await prisma.channel.update({
      where: { id: channelId },
      data: { nextAdsPulseAt: new Date(now) },
    });
    return true;
  } catch {
    return false;
  }
}

export interface AdsRefreshResult {
  /** true = đã kéo hạn xung về ngay, worker chạy trong ≤1 nhịp (20s) + thời gian kéo. */
  queued: boolean;
  /** Mốc số ads hiện có (FE so sánh để biết lượt mới đã xong). */
  adsSyncedAt: string | null;
  message: string;
}

/**
 * Seller bấm "Làm mới" trên trang Trợ lý quảng cáo: kéo hạn XUNG về ngay để
 * worker chạy (không gọi API sàn trong request). Chống spam: số vừa cập nhật
 * <2' thì trả queued=false kèm mốc, FE hiện "vừa cập nhật".
 */
export async function requestAdsRefresh(channelId: string, now = Date.now()): Promise<AdsRefreshResult> {
  const ch = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { lastAdsSyncAt: true, nextAdsPulseAt: true, nextAdsSyncAt: true, channelName: true },
  });
  if (!ch) return { queued: false, adsSyncedAt: null, message: "Không tìm thấy gian" };
  const adsSyncedAt = ch.lastAdsSyncAt?.toISOString() ?? null;
  if (ch.lastAdsSyncAt && now - ch.lastAdsSyncAt.getTime() < ADS_REFRESH_MIN_GAP_MS) {
    return { queued: false, adsSyncedAt, message: "Số quảng cáo vừa được cập nhật, thử lại sau ít phút" };
  }
  // Đã đến hạn (worker sắp/đang kéo) thì không cần ghi thêm.
  const data: { nextAdsPulseAt?: Date; nextAdsSyncAt?: Date } = {};
  if (!ch.nextAdsPulseAt || ch.nextAdsPulseAt.getTime() > now) data.nextAdsPulseAt = new Date(now);
  // 19/10/2026 (anh Trung: "ấn lại đối soát lên luôn không?"): với Shopee, Làm mới kéo luôn cả tầng LỊCH SỬ
  // (cửa sổ 30 ngày — một call ≤ 1 tháng cho perf + một cho chi cấp shop, rẻ) thay vì chỉ hôm nay. Lazada giữ
  // nguyên (lịch sử 1 call/ngày × 7, để tầng 6h lo). Van chống spam 2' ở trên vẫn áp cho cả hai.
  if (ch.channelName === ChannelName.SHOPEE && (!ch.nextAdsSyncAt || ch.nextAdsSyncAt.getTime() > now)) {
    data.nextAdsSyncAt = new Date(now);
  }
  if (Object.keys(data).length > 0) {
    await prisma.channel.update({ where: { id: channelId }, data });
  }
  return {
    queued: true,
    adsSyncedAt,
    message:
      ch.channelName === ChannelName.SHOPEE
        ? "Đang kéo số mới từ sàn (hôm nay + 30 ngày gần nhất), bảng sẽ tự cập nhật trong khoảng một phút"
        : "Đang kéo số mới từ sàn, bảng sẽ tự cập nhật trong khoảng một phút",
  };
}
