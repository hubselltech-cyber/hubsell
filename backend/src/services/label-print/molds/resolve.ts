// ============================================================
// TÌM KHUÔN cho một vận đơn: đúng sàn + đúng cỡ trang + đúng hãng vận chuyển (khuôn nào có ghi
// `carriers`). Không chắc thì trả null — nơi gọi in nguyên phiếu sàn ("không che mò").
// ============================================================

import type { ZoneStyle } from "../layout/compose";
import type { Frame } from "../layout/ops";
import type { ChannelName } from "@prisma/client";
import { LABEL_MOLDS, NOTES_ONLY_PLATFORMS, PLATFORM_ANNOTATE, TAIL_ONLY_INSIDE, type LabelMold, type MoldCompact, type MoldRect, type MoldTrim } from "../../../config/label-molds";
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

/**
 * Kiểu mẫu mà BẢNG SẢN PHẨM của Hubsell in THAY danh sách hàng của sàn trong ô hàng hóa (hai mẫu khuyết, Rút gọn) —
 * khác "inside" (Chuẩn) và "tail" (Chèn đuôi phiếu) là hai kiểu GIỮ NGUYÊN ô hàng hóa của sàn. Shop đã chọn một kiểu
 * như vậy mà tem của hãng chưa đo chỗ riêng cho kiểu đó (chưa có ô ghi chú riêng / chưa sắp lại được tem) thì bảng vẫn
 * in vào ô hàng hóa `zone` của khuôn, ghi chú + dòng nhắn ở chân tem (khuôn có `footer`) hoặc đáy ô hàng hóa — không rơi
 * về luật "mẫu Chuẩn chỉ chèn chân tem" (khách báo 20/12/2026: đơn hỏa tốc và hãng khác in nguyên phiếu sàn).
 */
export function writesGoodsBox(layout: PrintLayout): boolean {
  return layout === "trim1" || layout === "trim2" || layout === "compact";
}

/** Chỗ in chú thích trên một tem, theo kiểu mẫu. */
export interface MoldPlacement {
  /** Kiểu THỰC SỰ dùng — tem chưa đo (hoặc chưa bật) chỗ cho kiểu khách chọn thì về "inside". */
  layout: PrintLayout;
  /** Kiểu khách CHỌN — để biết khi về "inside" thì ô hàng hóa giữ nguyên (Chuẩn, Chèn đuôi phiếu) hay in bảng (writesGoodsBox). */
  requested: PrintLayout;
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
    return { layout, requested: layout, zone: mold.compact.zone, wipe: [], compact: mold.compact, footer: null, trim: null };
  }
  if (layout === "tail" && mold.tail && layoutLive(mold, layout, allowTrial)) {
    return { layout, requested: layout, zone: mold.tail, wipe: [], compact: null, footer: null, trim: null };
  }
  const footer = mold.footer && (!mold.footerTrial || allowTrial) ? mold.footer : null;
  const wipe = mold.wipe ?? [];
  if (layout === "trim1" || layout === "trim2") {
    const trim = mold.trims?.[layout];
    // `zone` ở đây là khung chính khi mẫu khuyết KHÔNG áp (đơn không có ghi chú); áp thì dùng `trimZone`.
    if (trim && layoutLive(mold, layout, allowTrial)) return { layout, requested: layout, zone: mold.zone, wipe, compact: null, footer, trim };
  }
  return { layout: "inside", requested: layout, zone: mold.zone, wipe, compact: null, footer, trim: null };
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

const footerLive = (m: LabelMold): boolean => Boolean(m.footer) && !m.footerTrial;

/**
 * Tem này (sàn + kiểu THỰC SỰ dùng) chỉ được chèn ở chân tem, ô hàng hóa của sàn giữ nguyên — xem TAIL_ONLY_INSIDE.
 * Không áp khi shop CHỌN kiểu có bảng sản phẩm của Hubsell (writesGoodsBox): khi đó bảng in vào ô hàng hóa của khuôn.
 */
export function tailOnlyPlacement(platform: ChannelName, place: { layout: PrintLayout; requested: PrintLayout }): boolean {
  return place.layout === "inside" && !writesGoodsBox(place.requested) && TAIL_ONLY_INSIDE.includes(platform);
}

/**
 * Hỏi TRƯỚC khi có tệp tem: đơn của (sàn, hãng) in theo kiểu mẫu này thì rơi vào luật chỉ-chèn-chân-tem không, và
 * nếu có thì tem của hãng có chân tem không. null = không thuộc luật (sàn khác, hoặc khuôn của hãng in được kiểu
 * mẫu khuyết đã chọn) → đơn đi đường vẽ thường. Hãng chưa có khuôn: đằng nào cũng in nguyên phiếu sàn → coi như
 * không có chân tem (khỏi tải tem riêng cho đơn đó). Cùng thứ tự chọn khuôn với resolveMold, chỉ thiếu bước so cỡ trang.
 */
export function tailOnlyFor(
  platform: ChannelName,
  layout: PrintLayout,
  carrier: string | null | undefined,
  opts: { allowSample: boolean; molds?: LabelMold[] }
): { hasFooter: boolean } | null {
  if (!PLATFORM_ANNOTATE[platform] || !TAIL_ONLY_INSIDE.includes(platform)) return null;
  const mold = (opts.molds ?? LABEL_MOLDS).find(
    (m) => m.platform === platform && !m.trial && (!m.sampleOnly || opts.allowSample) && moldFitsCarrier(m, carrier)
  );
  if (!mold) return { hasFooter: false };
  if (writesGoodsBox(layout) || moldPlacement(mold, layout).layout !== "inside") return null;
  return { hasFooter: footerLive(mold) };
}

/**
 * Các hãng vận chuyển mà sàn này THỰC SỰ in thêm được gì đó — để màn nói đúng với khách. Sàn thuộc TAIL_ONLY_INSIDE:
 * chỉ hãng có chân tem hoặc có mẫu khuyết đã bật (hãng chỉ có khung ô hàng hóa thì mẫu Chuẩn không in gì). Sàn khác:
 * như realMoldCarriers. null = mọi hãng (hoặc sàn chưa có khuôn thật).
 */
export function annotatableCarriers(platform: ChannelName, molds: LabelMold[] = LABEL_MOLDS): string[] | null {
  if (!TAIL_ONLY_INSIDE.includes(platform)) return realMoldCarriers(platform, molds);
  const real = molds.filter((m) => m.platform === platform && !m.sampleOnly && !m.trial);
  if (real.length === 0) return null;
  const able = real.filter(
    (m) => footerLive(m) || (["trim1", "trim2"] as const).some((k) => m.trims?.[k] && layoutLive(m, k, false))
  );
  if (able.some((m) => !m.carriers?.length)) return null;
  return [...new Set(able.flatMap((m) => m.carriers ?? []))];
}

/**
 * Shop chọn kiểu mẫu này thì đơn của HÃNG VẬN CHUYỂN nào trên sàn được in thêm gì đó (không còn là nguyên phiếu sàn) —
 * để màn nói đúng theo kiểu đang chọn. Kiểu có bảng sản phẩm (writesGoodsBox): mọi hãng đã có khuôn (bảng vào ô hàng
 * hóa). Chuẩn / Chèn đuôi phiếu trên sàn TAIL_ONLY_INSIDE: chỉ hãng có chân tem hoặc có chỗ riêng cho kiểu đó. Sàn khác:
 * mọi hãng đã có khuôn. null = mọi hãng của sàn (hoặc sàn chưa có khuôn thật).
 */
export function printableCarriers(platform: ChannelName, layout: PrintLayout, molds: LabelMold[] = LABEL_MOLDS): string[] | null {
  const real = molds.filter((m) => m.platform === platform && !m.sampleOnly && !m.trial);
  if (real.length === 0) return null;
  const able =
    !TAIL_ONLY_INSIDE.includes(platform) || writesGoodsBox(layout)
      ? real
      : real.filter((m) => footerLive(m) || (layout !== "inside" && moldHasLayout(m, layout) && layoutLive(m, layout, false)));
  if (able.some((m) => !m.carriers?.length)) return null;
  return [...new Set(able.flatMap((m) => m.carriers ?? []))];
}

/**
 * MẪU "CHỈ IN GHI CHÚ" in được với đơn nào của sàn: null = sàn không có mẫu này (không ở NOTES_ONLY_PLATFORMS,
 * hoặc chưa khuôn nào có chân tem); `carriers` = các hãng vận chuyển có chân tem (null = mọi hãng).
 */
export function notesOnlyScope(platform: ChannelName, opts: { allowSample: boolean; molds?: LabelMold[] }): { carriers: string[] | null } | null {
  if (!PLATFORM_ANNOTATE[platform] || !NOTES_ONLY_PLATFORMS.includes(platform)) return null;
  const usable = (opts.molds ?? LABEL_MOLDS).filter(
    (m) => m.platform === platform && !m.trial && (opts.allowSample ? m.sampleOnly : !m.sampleOnly) && footerLive(m)
  );
  if (usable.length === 0) return null;
  return { carriers: usable.some((m) => !m.carriers?.length) ? null : [...new Set(usable.flatMap((m) => m.carriers ?? []))] };
}

/**
 * Hỏi TRƯỚC khi có tệp tem (chưa biết cỡ trang): đơn của hãng này có khuôn nào in được ghi chú ở chân tem không.
 * Cùng thứ tự chọn với resolveMold, chỉ thiếu bước so cỡ trang — lúc vẽ vẫn so lại, không khớp thì in nguyên phiếu sàn.
 */
export function notesOnlyFits(platform: ChannelName, carrier: string | null | undefined, opts: { allowSample: boolean; molds?: LabelMold[] }): boolean {
  if (!PLATFORM_ANNOTATE[platform] || !NOTES_ONLY_PLATFORMS.includes(platform)) return false;
  const mold = (opts.molds ?? LABEL_MOLDS).find(
    (m) => m.platform === platform && !m.trial && (!m.sampleOnly || opts.allowSample) && moldFitsCarrier(m, carrier)
  );
  return Boolean(mold && footerLive(mold));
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
