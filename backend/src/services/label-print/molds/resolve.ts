// ============================================================
// TÌM KHUÔN cho một vận đơn: đúng sàn + đúng cỡ trang + đúng hãng vận chuyển (khuôn nào có ghi
// `carriers`). Không chắc thì trả null — nơi gọi in nguyên phiếu sàn ("không che mò").
// ============================================================

import type { ZoneStyle } from "../layout/compose";
import type { Frame } from "../layout/ops";
import type { ChannelName } from "@prisma/client";
import { LABEL_MOLDS, PLATFORM_ANNOTATE, type LabelMold, type MoldCompact, type MoldRect, type MoldTrim } from "../../../config/label-molds";
import type { PrintLayout } from "../template/schema";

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
  if (key === "") return false;
  return mold.carriers.some((c) => (mold.carrierMatch === "contains" ? key.includes(carrierKey(c)) : carrierKey(c) === key));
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

/** Cách đặt chú thích trong khung theo kiểu mẫu (layout/compose.ts): đuôi phiếu là dải ngang, tem rút gọn là khung rộng. */
export function zoneStyle(layout: PrintLayout): ZoneStyle {
  return layout === "tail" ? "strip" : layout === "compact" ? "panel" : "stack";
}

/** Chỗ in chú thích trên một tem, theo kiểu mẫu. */
export interface MoldPlacement {
  /** Kiểu THỰC SỰ dùng — tem chưa đo (hoặc chưa bật) chỗ cho kiểu khách chọn thì về "inside". */
  layout: PrintLayout;
  zone: MoldRect;
  /** Phần phiếu của sàn phải phủ trắng trước khi vẽ khung chính (khung Hubsell hẹp hơn phần phiếu của sàn). */
  wipe: MoldRect[];
  /** Chỉ kiểu "compact": cách sắp lại tem trên trang mới. null = giữ nguyên cả trang. */
  compact: MoldCompact | null;
  /** Chỉ kiểu "inside": đuôi tờ phiếu dành cho dòng nhắn của shop. null = dòng nhắn nằm ở đáy `zone`. */
  footer: MoldRect | null;
  /** Mẫu khuyết: phần tem bị bỏ + khung ghi chú — chỉ áp khi đơn có ghi chú / dòng nhắn; không thì in như "inside". */
  trim: MoldTrim | null;
}

const layoutLive = (mold: LabelMold, layout: PrintLayout, allowTrial: boolean) =>
  allowTrial || !mold.trialLayouts?.includes(layout);

export function moldPlacement(mold: LabelMold, layout: PrintLayout, opts: { allowTrial?: boolean } = {}): MoldPlacement {
  const allowTrial = opts.allowTrial === true;
  if (layout === "compact" && mold.compact && layoutLive(mold, layout, allowTrial)) {
    return { layout, zone: mold.compact.zone, wipe: [], compact: mold.compact, footer: null, trim: null };
  }
  if (layout === "tail" && mold.tail && layoutLive(mold, layout, allowTrial)) return { layout, zone: mold.tail, wipe: [], compact: null, footer: null, trim: null };
  const footer = mold.footer && (!mold.footerTrial || allowTrial) ? mold.footer : null;
  const wipe = mold.wipe ?? [];
  if (layout === "trim1" || layout === "trim2") {
    const trim = mold.trims?.[layout];
    // `zone` ở đây là khung chính khi mẫu khuyết KHÔNG áp (đơn không có ghi chú); áp thì dùng `trimZone`.
    if (trim && layoutLive(mold, layout, allowTrial)) return { layout, zone: mold.zone, wipe, compact: null, footer, trim };
  }
  return { layout: "inside", zone: mold.zone, wipe, compact: null, footer, trim: null };
}

/**
 * Các kiểu mẫu mà sàn này in được (ít nhất một khuôn dùng được đã đo VÀ đã bật chỗ cho kiểu đó) —
 * để màn chỉ cho khách chọn kiểu in ra được thật. "inside" luôn có khi sàn có khuôn.
 */
export function platformLayouts(platform: ChannelName, opts: { allowSample: boolean; molds?: LabelMold[] }): PrintLayout[] {
  if (!PLATFORM_ANNOTATE[platform]) return [];
  const usable = (opts.molds ?? LABEL_MOLDS).filter(
    (m) => m.platform === platform && !m.trial && (opts.allowSample ? m.sampleOnly : !m.sampleOnly)
  );
  if (usable.length === 0) return [];
  const out: PrintLayout[] = ["inside"];
  if (usable.some((m) => m.tail && layoutLive(m, "tail", false))) out.push("tail");
  if (usable.some((m) => m.compact && layoutLive(m, "compact", false))) out.push("compact");
  for (const key of ["trim1", "trim2"] as const) if (usable.some((m) => m.trims?.[key] && layoutLive(m, key, false))) out.push(key);
  return out;
}

const moldHasLayout = (m: LabelMold, layout: PrintLayout): boolean =>
  layout === "inside" || (layout === "tail" ? Boolean(m.tail) : layout === "compact" ? Boolean(m.compact) : Boolean(m.trims?.[layout]));

/**
 * Kiểu mẫu này in ra được thật với đơn của HÃNG VẬN CHUYỂN nào trên sàn (khuôn đã bật chỗ cho kiểu đó) — để
 * màn nói rõ "áp dụng cho đơn giao qua …", đơn hãng khác in theo Chuẩn. null = mọi hãng mà sàn in được chú thích.
 */
export function layoutCarriers(platform: ChannelName, layout: PrintLayout, opts: { allowSample: boolean; molds?: LabelMold[] }): string[] | null {
  const usable = (opts.molds ?? LABEL_MOLDS).filter(
    (m) => m.platform === platform && !m.trial && (opts.allowSample ? m.sampleOnly : !m.sampleOnly)
  );
  const has = usable.filter((m) => moldHasLayout(m, layout) && layoutLive(m, layout, false));
  if (has.length === 0 || has.length === usable.length || has.some((m) => !m.carriers?.length)) return null;
  return [...new Set(has.flatMap((m) => m.carriers ?? []))];
}

/** Khung chính của một tem khi mẫu khuyết ĐƯỢC ÁP (`trim` khác null) — mẫu khuyết có thể thu khung chính lại. */
export function trimZone(place: MoldPlacement, trim: MoldTrim | null): MoldRect {
  return trim?.zone ?? place.zone;
}

/** Khung ghi chú của mẫu khuyết (kèm góc khuyết nếu có) — cỡ khung cho `composeZone` kiểu "notes". */
export function notesFrame(trim: MoldTrim): Frame {
  const frame: Frame = { width: trim.notes.right - trim.notes.left, height: trim.notes.top - trim.notes.bottom };
  return trim.notch ? { ...frame, notch: trim.notch } : frame;
}

/**
 * Mẫu khuyết: chia nội dung của MỘT đơn thành phần vào khung ghi chú (`side`) và phần ở lại ô hàng hóa
 * (`main`). null = đơn không có gì cho khung ghi chú → không khuyết, in như kiểu Chuẩn.
 */
export function splitForTrim<T extends { type: string }>(trim: MoldTrim | null, contents: T[]): { side: T[]; main: T[] } | null {
  if (!trim) return null;
  const goesSide = (c: T) => c.type === "note" || (trim.takes !== "notes" && c.type === "line");
  const side = contents.filter(goesSide);
  return side.length > 0 ? { side, main: contents.filter((c) => !goesSide(c)) } : null;
}
