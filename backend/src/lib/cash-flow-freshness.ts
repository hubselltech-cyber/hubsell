// ============================================================
// LÀM MỚI DÒNG TIỀN — gian nào VỪA đồng bộ thì không gọi sàn lại
// (docs/CASH-FLOW-DESIGN.md mục "Làm mới: bỏ qua gian vừa đồng bộ", 04/12/2026).
//
// `POST /api/finance/cash-flow/refresh` chạy mỗi lần khách mở bảng Dòng tiền (web) / mở
// tab Tài chính, đổi kỳ (app) và gọi sàn tuần tự từng gian ngay trong request. Worker
// `order-auto-sync` đã gọi đúng các hàm đó cho mỗi gian mỗi 60 phút. Log prod 04/12/2026:
// ~25 lượt ≥ 5 giây trong một giờ, có lượt 178 giây; một shop mở lại 4 lần trong 38 phút.
//
// Luật: lượt TỰ ĐỘNG (mở màn — client gửi `?auto=1`) bỏ qua gian có đủ bằng chứng vừa đồng
// bộ; lượt người dùng BẤM "Làm mới" / kéo xuống luôn kéo đủ mọi gian như trước.
// Cờ là XIN BỎ QUA chứ không phải xin kéo đủ: bản app / tab web cũ không gửi cờ thì giữ
// nguyên hành vi cũ (kéo đủ) — không ai bị đổi cách chạy khi chưa cập nhật.
//
// "Vừa đồng bộ" đọc hai mốc sẵn có trên Channel, CẢ HAI phải mới:
//   · walletBalanceSyncedAt — ví (TikTok ghi mỗi lượt; Shopee chỉ ghi khi cửa sổ 30 ngày có giao dịch);
//   · pendingIncomeSyncedAt — "Chưa thanh toán" (ghi khi sàn trả số).
// Thiếu một mốc → coi là chưa đủ bằng chứng → vẫn kéo (đúng như hành vi cũ). Lazada không
// có mốc nào nên luôn kéo; nó chỉ tốn một lệnh sàn mỗi gian.
// ============================================================

import { ChannelName } from "@prisma/client";

/**
 * Số phút coi là "vừa đồng bộ". 10 là mặc định TỰ CHỌN (chưa có số đo): đủ gom các lượt mở
 * lại / đổi kỳ liên tiếp, ngắn hơn hẳn nhịp 60 phút của worker. Đổi bằng env
 * CASH_FLOW_FRESH_MINUTES; đặt 0 = tắt luật, lượt nào cũng kéo đủ như trước 04/12/2026.
 */
export const DEFAULT_CASH_FLOW_FRESH_MINUTES = 10;

export function cashFlowFreshMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CASH_FLOW_FRESH_MINUTES;
  if (raw === undefined || String(raw).trim() === "") return DEFAULT_CASH_FLOW_FRESH_MINUTES * 60_000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n * 60_000 : DEFAULT_CASH_FLOW_FRESH_MINUTES * 60_000;
}

export interface WalletSyncMarks {
  channelName: ChannelName;
  walletBalanceSyncedAt: Date | null;
  pendingIncomeSyncedAt: Date | null;
}

/** Gian này đã đồng bộ ví + Chưa thanh toán trong `freshMs` gần nhất chưa. */
export function isWalletFresh(ch: WalletSyncMarks, nowMs: number, freshMs: number): boolean {
  if (freshMs <= 0) return false;
  if (ch.channelName !== ChannelName.SHOPEE && ch.channelName !== ChannelName.TIKTOK) return false;
  if (!ch.walletBalanceSyncedAt || !ch.pendingIncomeSyncedAt) return false;
  const oldest = Math.min(ch.walletBalanceSyncedAt.getTime(), ch.pendingIncomeSyncedAt.getTime());
  return nowMs - oldest < freshMs;
}

/** Tách danh sách gian thành phần phải kéo từ sàn và phần bỏ qua vì vừa đồng bộ. */
export function splitByFreshness<T extends WalletSyncMarks>(
  channels: T[],
  opts: { nowMs: number; freshMs: number; force: boolean }
): { pull: T[]; skip: T[] } {
  if (opts.force) return { pull: channels, skip: [] };
  const pull: T[] = [];
  const skip: T[] = [];
  for (const ch of channels) (isWalletFresh(ch, opts.nowMs, opts.freshMs) ? skip : pull).push(ch);
  return { pull, skip };
}

/** Cờ `auto` từ query / body: chỉ nhận đúng các giá trị bật; thiếu / lạ = lượt kéo đủ như cũ. */
export function parseAutoFlag(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}
