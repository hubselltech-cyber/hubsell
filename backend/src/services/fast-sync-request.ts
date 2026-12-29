// ============================================================
// XIN QUÉT ĐƠN SỚM THEO GIAN (29/12/2026 — lát 4b, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.8)
//
// Vì sao có tệp này: màn quét mã tra trượt thì máy chủ web từng đồng bộ lần lượt mọi gian của shop NGAY TRONG
// request (đo 25–29/12: 149 lượt từ 40 giây trở lên, 91 % vẫn không ra đơn), và mốc nghỉ giữa hai lượt nằm trong
// một Map của tiến trình web. Sai ba điều của mô hình lớn (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 4–5): trạng thái
// trong RAM (K4), vòng tuần tự qua mọi gian trong request (K5), việc nền không phải bản ghi bền (nguyên tắc 4).
//
// Cách mới — khuôn "ghi mốc xin, worker nhặt" đang chạy ở kéo danh mục (requestProductSyncNow):
//   · Máy chủ web chỉ GHI MỐC `Channel.fastSyncRequestedAt` cho các gian đáng hỏi rồi trả lời ngay.
//   · Worker order-auto-sync nhặt gian có mốc TRƯỚC gian thường, chạy đúng lượt quét nhanh như mọi khi (không có
//     đường gọi sàn riêng), đọc xong đơn + yêu cầu hoàn thì gọi serveFastSyncRequest: xóa mốc, ghi `fastSyncServedAt`.
//   · Lượt quét sớm THAY cho lượt quét thường kế tiếp (hạn kế tính lại từ lúc xong) → số lượt gọi sàn không tăng.
//   · Mỗi gian một lượt một lúc là nhờ khóa `syncLockedAt` có sẵn của worker — đúng cả khi có nhiều worker.
//
// MỘT ĐỊNH NGHĨA cho mọi nơi: route chỉ gọi requestFastSync / fastSyncState / lookupMissMessage; worker chỉ gọi
// serveFastSyncRequest. Các con số dưới đây là giới hạn có hiện cho người dùng (nguyên tắc 3), căn cứ ghi cạnh số.
// ============================================================

import { ChannelName } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { readSwitch } from "../lib/runtime-switches";

/**
 * Khoảng cách tối thiểu giữa hai lượt quét sớm của MỘT gian. TỰ CHỌN: nửa nhịp quét gốc 10 phút
 * (AUTO_SYNC_MINUTES) — gian bị quét trượt liên tục cũng chỉ bị hỏi sàn tối đa khoảng gấp đôi bình thường.
 * Tính từ lần đồng bộ đơn thành công gần nhất HOẶC lần đáp gần nhất, nên gian đang lỗi kết nối cũng bị chặn.
 */
export const FAST_SYNC_MIN_GAP_MS = 5 * 60 * 1000;
/**
 * Màn quét chờ tối đa chừng này kể từ lúc xin. TỰ CHỌN: worker nhặt việc mỗi 20 giây + một lượt quét; lượt đồng bộ
 * cũ (lần lượt từng gian) dài nhất đo được 140 giây, nay các gian chạy song song. Quá hạn thì báo "sàn trả lời chậm".
 */
export const FAST_SYNC_WAIT_MS = 120 * 1000;
/** Mốc xin già hơn ngưỡng này = treo (worker chết / kẹt) → xin lại được. Bằng hạn khóa mồ côi LOCK_STALE_MS của worker. */
export const FAST_SYNC_STALE_MS = 15 * 60 * 1000;
/** Nhịp màn quét hỏi lại. TỰ CHỌN: nhỏ hơn nhịp nhặt 20 giây của worker thì không nhanh thêm. */
export const FAST_SYNC_POLL_MS = 5 * 1000;

const ONLINE: readonly ChannelName[] = [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK];

/** Công tắc tắt gấp (HQ → Sức khỏe → Công tắc vận hành): "off" = quét trượt chỉ trả lời từ dữ liệu đang có. */
export function scanRescueEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readSwitch("SCAN_RESCUE", env).trim().toLowerCase() !== "off";
}

/** Các cột của gian mà luật xin quét sớm cần. */
export interface FastSyncChannel {
  channelName: ChannelName;
  status: string;
  refreshToken: string | null;
  hibernatedAt: Date | null;
  lastSyncAt: Date | null;
  syncFailCount: number;
  fastSyncRequestedAt: Date | null;
  fastSyncServedAt: Date | null;
}

/**
 * Một gian đứng ở đâu so với việc xin quét sớm:
 *   ineligible — không hỏi sàn được (gian quầy / đã ngắt / mất ủy quyền / ngủ đông);
 *   waiting    — đã có mốc xin, còn trong thời gian màn quét chờ;
 *   stuck      — đã có mốc xin nhưng quá thời gian chờ mà worker chưa đáp (chưa tới mức treo để xin lại);
 *   recent     — vừa đồng bộ / vừa đáp trong FAST_SYNC_MIN_GAP_MS → dữ liệu đang mới, không xin;
 *   due        — đáng xin.
 */
export type FastSyncStanding = "ineligible" | "waiting" | "stuck" | "recent" | "due";

/** Mốc gần nhất gian được hỏi sàn (đồng bộ đơn thành công hoặc đáp một lượt xin); null = chưa từng. */
export function lastAskedAt(ch: Pick<FastSyncChannel, "lastSyncAt" | "fastSyncServedAt">): Date | null {
  const a = ch.lastSyncAt?.getTime() ?? 0;
  const b = ch.fastSyncServedAt?.getTime() ?? 0;
  const t = Math.max(a, b);
  return t > 0 ? new Date(t) : null;
}

/** Phần thuần của luật — một gian, một thời điểm. */
export function fastSyncStanding(ch: FastSyncChannel, now: Date): FastSyncStanding {
  if (!ONLINE.includes(ch.channelName) || ch.status !== "ACTIVE" || !ch.refreshToken || ch.hibernatedAt) {
    return "ineligible";
  }
  const t = now.getTime();
  if (ch.fastSyncRequestedAt) {
    const age = t - ch.fastSyncRequestedAt.getTime();
    if (age < FAST_SYNC_WAIT_MS) return "waiting";
    if (age < FAST_SYNC_STALE_MS) return "stuck";
    // Quá hạn treo: coi như chưa xin — rơi xuống xét tiếp.
  }
  const asked = lastAskedAt(ch);
  if (asked && t - asked.getTime() < FAST_SYNC_MIN_GAP_MS) return "recent";
  return "due";
}

/** Bức tranh chung của các gian trong phạm vi một lượt quét — căn cứ để trả lời màn quét. */
export interface FastSyncSummary {
  /** Còn gian đang được hỏi sàn và còn trong thời gian chờ → màn quét nên hỏi lại sau `retryAfterMs`. */
  pending: boolean;
  /** Có gian xin đã lâu mà worker chưa đáp. */
  stuck: boolean;
  /** Lần hỏi sàn gần nhất trong các gian "vừa hỏi" (mili giây trước `now`); null = không gian nào vừa hỏi. */
  recentAgoMs: number | null;
  /** Tên các gian hỏi sàn được nhưng đang lỗi đồng bộ đơn liên tiếp — câu trả lời phải nói thật. */
  failing: string[];
  /** Số gian hỏi sàn được trong phạm vi. */
  eligible: number;
}

export function summarizeFastSync(
  channels: readonly (FastSyncChannel & { shopName: string })[],
  now: Date,
  /** Gian vừa được ghi mốc xin ở chính lượt này (coi là đang chờ). */
  justQueued: ReadonlySet<number> = new Set()
): FastSyncSummary {
  let pending = false;
  let stuck = false;
  let recentAgoMs: number | null = null;
  let eligible = 0;
  const failing: string[] = [];
  channels.forEach((ch, i) => {
    const standing = fastSyncStanding(ch, now);
    if (standing === "ineligible") return;
    eligible++;
    if (ch.syncFailCount > 0) failing.push(ch.shopName);
    if (standing === "waiting" || justQueued.has(i)) pending = true;
    else if (standing === "stuck") stuck = true;
    else if (standing === "recent") {
      const ago = now.getTime() - lastAskedAt(ch)!.getTime();
      if (recentAgoMs === null || ago < recentAgoMs) recentAgoMs = ago;
    }
  });
  return { pending, stuck, recentAgoMs, failing, eligible };
}

const CHANNEL_SELECT = {
  id: true,
  shopName: true,
  channelName: true,
  status: true,
  refreshToken: true,
  hibernatedAt: true,
  lastSyncAt: true,
  syncFailCount: true,
  fastSyncRequestedAt: true,
  fastSyncServedAt: true,
} as const;

/** Gian của chủ shop trong phạm vi người gọi (nhân viên chỉ thấy gian được phân). Một câu đọc theo chỉ mục userId. */
async function scopedChannels(ownerId: string, allowed: string[] | null) {
  return prisma.channel.findMany({
    where: { userId: ownerId, ...(allowed ? { id: { in: allowed } } : {}) },
    select: CHANNEL_SELECT,
    orderBy: { createdAt: "asc" },
  });
}

/** Trạng thái hiện tại, KHÔNG ghi gì — lượt hỏi lại (`recheck=1`) của màn quét dùng. */
export async function fastSyncState(
  ownerId: string,
  allowed: string[] | null,
  now: Date = new Date()
): Promise<FastSyncSummary> {
  return summarizeFastSync(await scopedChannels(ownerId, allowed), now);
}

export interface FastSyncRequestResult extends FastSyncSummary {
  /** Số gian vừa được ghi mốc xin ở lượt này. */
  queued: number;
}

/**
 * XIN quét sớm cho các gian đáng hỏi của chủ shop. Chỉ ghi `fastSyncRequestedAt = now` — worker làm phần còn lại.
 * Câu ghi có điều kiện (mốc còn trống hoặc đã treo) nên hai lượt quét sát nhau không đẩy mốc của nhau, và nhiều
 * máy web cùng xin vẫn chỉ ra một lượt quét cho mỗi gian.
 */
export async function requestFastSync(
  ownerId: string,
  allowed: string[] | null,
  now: Date = new Date()
): Promise<FastSyncRequestResult> {
  const channels = await scopedChannels(ownerId, allowed);
  const due: number[] = [];
  channels.forEach((ch, i) => {
    if (fastSyncStanding(ch, now) === "due") due.push(i);
  });
  if (due.length > 0) {
    const stale = new Date(now.getTime() - FAST_SYNC_STALE_MS);
    await prisma.channel.updateMany({
      where: {
        id: { in: due.map((i) => channels[i].id) },
        OR: [{ fastSyncRequestedAt: null }, { fastSyncRequestedAt: { lt: stale } }],
      },
      data: { fastSyncRequestedAt: now },
    });
  }
  // Gian "due" coi là đang chờ dù câu ghi trên có ghi đè hay lượt khác vừa ghi trước: đằng nào cũng đang có mốc.
  return { ...summarizeFastSync(channels, now, new Set(due)), queued: due.length };
}

/**
 * WORKER gọi khi lượt quét của gian đã đọc xong đơn + yêu cầu hoàn: xóa mốc xin và ghi mốc đáp.
 * Chỉ xóa mốc xin có TRƯỚC lúc lượt quét bắt đầu — mốc ghi giữa chừng lượt (đơn có thể đổi sau khi lượt này đã
 * đọc) được giữ lại cho lượt kế. Trả true nếu có mốc được xóa.
 */
export async function serveFastSyncRequest(channelId: string, runStartedAt: Date, now: Date = new Date()): Promise<boolean> {
  const r = await prisma.channel.updateMany({
    where: { id: channelId, fastSyncRequestedAt: { lte: runStartedAt } },
    data: { fastSyncRequestedAt: null, fastSyncServedAt: now },
  });
  return r.count > 0;
}

/** "N phút" cho câu trả lời — dưới một phút nói thẳng là chưa tới một phút. */
function minutesAgo(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? "chưa tới một phút" : `${m} phút`;
}

/**
 * Câu trả lời khi tra KHÔNG ra đơn — một chỗ cho mọi trường hợp, để web, app mới và app cũ (chỉ in câu này) đều
 * hiểu chuyện gì đang xảy ra và nên làm gì.
 *   asked = lượt này là lượt tra lại SAU khi đã xin worker hỏi sàn.
 */
export function lookupMissMessage(raw: string, s: FastSyncSummary | null, opts: { asked?: boolean } = {}): string {
  const head = `Không tìm thấy đơn nào có mã "${raw}"`;
  if (!s || s.eligible === 0) return head;
  if (s.pending) {
    return `Chưa thấy đơn có mã "${raw}". Hubsell đang hỏi lại sàn, khoảng một phút nữa quét lại mã này.`;
  }
  if (s.stuck) {
    return `Chưa thấy đơn có mã "${raw}". Sàn đang trả lời chậm nên Hubsell chưa hỏi xong. Quét lại mã này sau ít phút.`;
  }
  const check = "Kiểm tra tem có đúng kiện của shop không.";
  if (s.failing.length > 0) {
    const names = s.failing.map((n) => `"${n}"`).join(", ");
    return `${head}. Gian ${names} đang lỗi kết nối với sàn nên Hubsell chưa hỏi được. ${check}`;
  }
  if (opts.asked && s.recentAgoMs !== null) return `${head}. Hubsell đã hỏi lại sàn mà vẫn không có. ${check}`;
  if (s.recentAgoMs !== null) {
    return `${head}. Hubsell vừa hỏi sàn cách đây ${minutesAgo(s.recentAgoMs)} nên chưa hỏi lại. ${check}`;
  }
  return head;
}
