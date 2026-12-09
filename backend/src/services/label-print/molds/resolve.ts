// ============================================================
// TÌM KHUÔN cho một vận đơn: đúng sàn + đúng cỡ trang. Không chắc thì trả null — nơi gọi in
// nguyên phiếu sàn ("không che mò").
// ============================================================

import type { ChannelName } from "@prisma/client";
import { LABEL_MOLDS, PLATFORM_ANNOTATE, type LabelMold } from "../../../config/label-molds";

/** Sai số cỡ trang chấp nhận (pt) — PDF của sàn làm tròn khác nhau vài phần mười. */
const PAGE_TOLERANCE = 2;

/** Sàn giả lập đang bật (máy dev) → được dùng khuôn tem mẫu. Production luôn false. */
export function sampleMoldsAllowed(): boolean {
  return process.env.FULFILLMENT_FAKE === "1" && process.env.NODE_ENV !== "production";
}

/**
 * Sàn này đã có ít nhất một khuôn dùng được chưa — hỏi TRƯỚC khi mở tệp, để lượt in biết đơn
 * của sàn đi bộ khối mới hay còn đi bộ chèn cũ.
 */
export function platformHasMold(platform: ChannelName, opts: { allowSample: boolean; molds?: LabelMold[] }): boolean {
  if (!PLATFORM_ANNOTATE[platform]) return false;
  return (opts.molds ?? LABEL_MOLDS).some((m) => m.platform === platform && (!m.sampleOnly || opts.allowSample));
}

export function resolveMold(
  platform: ChannelName,
  page: { width: number; height: number },
  opts: { allowSample: boolean; molds?: LabelMold[] }
): LabelMold | null {
  if (!PLATFORM_ANNOTATE[platform]) return null;
  for (const mold of opts.molds ?? LABEL_MOLDS) {
    if (mold.platform !== platform) continue;
    if (mold.sampleOnly && !opts.allowSample) continue;
    if (Math.abs(mold.page.width - page.width) > PAGE_TOLERANCE) continue;
    if (Math.abs(mold.page.height - page.height) > PAGE_TOLERANCE) continue;
    return mold;
  }
  return null;
}
