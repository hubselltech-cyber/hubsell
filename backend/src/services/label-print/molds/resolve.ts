// ============================================================
// TÌM KHUÔN cho một vận đơn: đúng sàn + đúng cỡ trang + đúng hãng vận chuyển (khuôn nào có ghi
// `carriers`). Không chắc thì trả null — nơi gọi in nguyên phiếu sàn ("không che mò").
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
  return (opts.molds ?? LABEL_MOLDS).some((m) => m.platform === platform && !m.trial && (!m.sampleOnly || opts.allowSample));
}

/**
 * Các hãng vận chuyển mà khuôn THẬT của sàn này áp cho — để màn nói rõ với khách đơn hãng nào in
 * được chú thích. null = không giới hạn theo hãng (hoặc sàn chưa có khuôn thật).
 */
export function realMoldCarriers(platform: ChannelName, molds: LabelMold[] = LABEL_MOLDS): string[] | null {
  const real = molds.filter((m) => m.platform === platform && !m.sampleOnly && !m.trial);
  if (real.length === 0 || real.some((m) => !m.carriers?.length)) return null;
  return [...new Set(real.flatMap((m) => m.carriers ?? []))];
}

/** Tên hãng vận chuyển đưa về dạng để so: bỏ dấu, bỏ khoảng trắng, chữ thường. */
export function carrierKey(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/** Khuôn có áp cho hãng này không. Khuôn không ghi `carriers` áp cho mọi hãng của sàn. */
export function moldFitsCarrier(mold: LabelMold, carrier: string | null | undefined): boolean {
  if (!mold.carriers?.length) return true;
  const key = carrierKey(carrier);
  return key !== "" && mold.carriers.some((c) => carrierKey(c) === key);
}

/** Cỡ trang có khớp khuôn không (sai số `PAGE_TOLERANCE`). */
export function moldFitsPage(mold: LabelMold, page: { width: number; height: number }): boolean {
  return Math.abs(mold.page.width - page.width) <= PAGE_TOLERANCE && Math.abs(mold.page.height - page.height) <= PAGE_TOLERANCE;
}

export function resolveMold(
  platform: ChannelName,
  page: { width: number; height: number },
  opts: { allowSample: boolean; molds?: LabelMold[]; carrier?: string | null; /** Chỉ script đo: dùng cả khuôn đang thử. */ allowTrial?: boolean }
): LabelMold | null {
  if (!PLATFORM_ANNOTATE[platform]) return null;
  for (const mold of opts.molds ?? LABEL_MOLDS) {
    if (mold.platform !== platform) continue;
    if (mold.trial && !opts.allowTrial) continue;
    if (mold.sampleOnly && !opts.allowSample) continue;
    if (!moldFitsPage(mold, page)) continue;
    if (!moldFitsCarrier(mold, opts.carrier)) continue;
    return mold;
  }
  return null;
}
