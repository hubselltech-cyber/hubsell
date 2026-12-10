/**
 * MẪU CHÚ THÍCH TRÊN VẬN ĐƠN — phần thuần của trang /orders/print-template
 * (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14). Gọi API nằm ở lib/api.ts.
 *
 * Câu chữ của từng ô tích nói LUÔN "khi nào in" — khách không phải đọc tài liệu để hiểu vì sao
 * có đơn có dấu, có đơn không.
 */

import type { ChannelName, LabelSummary, PrintLayout, PrintTemplate, PrintTemplateState } from "@/lib/api";

export type BlockKey = "buyerNote" | "sellerNote" | "itemCount" | "express" | "reprint" | "printedAt";

/** Thứ tự = thứ tự hiện trên màn (thứ người gói cần nhất đứng trước). */
export const BLOCK_OPTIONS: { key: BlockKey; title: string; hint: string }[] = [
  { key: "buyerNote", title: "Lời nhắn của người mua", hint: "Chỉ in khi đơn có lời nhắn" },
  { key: "sellerNote", title: "Ghi chú của shop", hint: "Chỉ in khi shop có ghi chú trên đơn" },
  { key: "itemCount", title: "Dấu số món", hint: "Chỉ in khi đơn từ 2 món, để người gói đếm đủ" },
  { key: "express", title: "Dấu HỎA TỐC", hint: "Chỉ in với đơn giao hỏa tốc" },
  { key: "reprint", title: "Dấu IN LẠI", hint: "Chỉ in từ lần in thứ hai, kèm giờ in lần đầu" },
  { key: "printedAt", title: "Giờ in", hint: "In trên mọi đơn" },
];

export type TableColumnKey = "sku" | "variant" | "name" | "location";

export const TABLE_COLUMNS: { key: TableColumnKey; title: string }[] = [
  { key: "sku", title: "Mã SKU" },
  { key: "variant", title: "Phân loại" },
  { key: "name", title: "Tên sản phẩm" },
  { key: "location", title: "Vị trí kệ" },
];

/** Hai bản nháp giống nhau không (so từng ô, không phụ thuộc thứ tự khóa). */
export function sameTemplate(a: PrintTemplate, b: PrintTemplate): boolean {
  return (
    a.enabled === b.enabled &&
    a.layout === b.layout &&
    a.pickTable.on === b.pickTable.on &&
    a.pickTable.sku === b.pickTable.sku &&
    a.pickTable.variant === b.pickTable.variant &&
    a.pickTable.name === b.pickTable.name &&
    a.pickTable.location === b.pickTable.location &&
    a.itemCount === b.itemCount &&
    a.express === b.express &&
    a.reprint === b.reprint &&
    a.buyerNote === b.buyerNote &&
    a.sellerNote === b.sellerNote &&
    a.printedAt === b.printedAt &&
    a.shopMessage.trim() === b.shopMessage.trim()
  );
}

/** Các kiểu mẫu — thứ tự hiện trên màn. Chữ viết cho người bán, không nhắc tới "khung" hay "khuôn". */
export const LAYOUT_OPTIONS: { key: PrintLayout; title: string; hint: string }[] = [
  { key: "inside", title: "Chuẩn", hint: "In vào ô hàng hóa của vận đơn. Ghi chú của đơn in ở đuôi tem khi tem có chỗ." },
  { key: "tail", title: "Chèn đuôi phiếu", hint: "In vào đuôi tờ vận đơn, dưới ô chữ ký. Danh sách hàng của sàn giữ nguyên; dòng chỉ dẫn giao hàng và chân tem của hãng bị che." },
  { key: "compact", title: "Rút gọn", hint: "Sắp lại tem cho gọn: mã vạch, người nhận, tiền thu, mã phân tuyến, mã QR dồn lên trên; phần còn lại dành cho sản phẩm. Bỏ ô người gửi và ô chữ ký." },
  { key: "trim1", title: "Thêm ô ghi chú", hint: "Bỏ bớt phần cuối tem của sàn để có ô riêng in lời nhắn của người mua và ghi chú của shop. Tiền thu vẫn giữ. Đơn không có ghi chú thì tem in như mẫu Chuẩn." },
  { key: "trim2", title: "Ô ghi chú lớn", hint: "Như mẫu Thêm ô ghi chú nhưng bỏ nhiều hơn để ô ghi chú rộng hơn, chữ to hơn." },
];

/** Kiểu mẫu mà ÍT NHẤT một sàn đang xem in ra được thật — kiểu khác không cho chọn. */
export function availableLayouts(state: PrintTemplateState, channelIds?: string[]): PrintLayout[] {
  const platforms = previewPlatforms(state, channelIds);
  const found = new Set<PrintLayout>(["inside"]);
  for (const p of state.platforms) if (platforms.includes(p.platform)) for (const l of p.layouts ?? []) found.add(l);
  return LAYOUT_OPTIONS.map((o) => o.key).filter((k) => found.has(k));
}

/** Kiểu mẫu mà ÍT NHẤT một sàn (bất kỳ) in ra được thật — kiểu chưa sàn nào in được thì KHÔNG hiện thẻ. */
export function knownLayouts(state: PrintTemplateState): PrintLayout[] {
  const found = new Set<PrintLayout>(["inside"]);
  for (const p of state.platforms) for (const l of p.layouts ?? []) found.add(l);
  return LAYOUT_OPTIONS.map((o) => o.key).filter((k) => found.has(k));
}

const SCOPE_LABEL: Record<ChannelName, string> = { SHOPEE: "Shopee", TIKTOK: "TikTok", LAZADA: "Lazada", OFFLINE: "Cửa hàng" };

/**
 * Kiểu mẫu chỉ in được với MỘT PHẦN đơn của shop (vài sàn / vài hãng vận chuyển) → câu nói rõ phần nào, vd
 * "Shopee giao qua SPX Express". null = mọi đơn in được chú thích đều theo kiểu này (không cần nói thêm).
 */
export function layoutScope(state: PrintTemplateState, layout: PrintLayout, channelIds?: string[]): string | null {
  if (layout === "inside") return null;
  const platforms = previewPlatforms(state, channelIds)
    .map((p) => state.platforms.find((x) => x.platform === p))
    .filter((p): p is NonNullable<typeof p> => Boolean(p && (p.ready || p.legacy)));
  const able = platforms.filter((p) => (p.layouts ?? []).includes(layout));
  if (able.length === 0) return null;
  const limited = able.some((p) => (p.layoutCarriers?.[layout] ?? null) !== null);
  if (able.length === platforms.length && !limited) return null;
  return able
    .map((p) => {
      const carriers = p.layoutCarriers?.[layout] ?? null;
      return carriers ? `${SCOPE_LABEL[p.platform]} giao qua ${carriers.join(", ")}` : SCOPE_LABEL[p.platform];
    })
    .join("; ");
}

/** Bật mẫu mà không tích ô nào và không có dòng nhắn → tờ in ra y như phiếu sàn. */
export function printsNothing(t: PrintTemplate): boolean {
  return (
    !t.pickTable.on &&
    !t.itemCount &&
    !t.express &&
    !t.reprint &&
    !t.buyerNote &&
    !t.sellerNote &&
    !t.printedAt &&
    t.shopMessage.trim() === ""
  );
}

/**
 * Dãy nút "đơn mẫu" trên khung xem trước: chọn sẵn vài ca đủ để khách thấy mỗi loại đơn ra giấy
 * thế nào. Máy chủ có 13 ca (cho test); ca nào máy chủ không còn thì tự rơi khỏi dãy.
 */
const FEATURED_SAMPLES: { key: string; label: string }[] = [
  { key: "A", label: "1 món" },
  { key: "C", label: "3 món" },
  { key: "E", label: "20 món" },
  { key: "F", label: "45 món" },
  { key: "O", label: "Ghi chú ngắn" },
  { key: "K", label: "Ghi chú dài" },
  { key: "L", label: "Hỏa tốc, in lại" },
  { key: "M", label: "Có vị trí kệ" },
];

export const DEFAULT_SAMPLE = "C";

export function featuredSamples(samples: PrintTemplateState["samples"]): { key: string; label: string }[] {
  const known = new Set(samples.map((s) => s.key));
  const picked = FEATURED_SAMPLES.filter((s) => known.has(s.key));
  return picked.length > 0 ? picked : samples.slice(0, 6).map((s) => ({ key: s.key, label: s.title }));
}

const PLATFORM_ORDER: ChannelName[] = ["SHOPEE", "TIKTOK", "LAZADA"];

/**
 * Sàn hiện trên khung xem trước: sàn shop ĐANG có gian (mẫu riêng: sàn của các gian được gán).
 * Chưa có gian nào / mẫu riêng chưa gán gian → mọi sàn máy chủ biết.
 */
export function previewPlatforms(state: PrintTemplateState, channelIds?: string[]): ChannelName[] {
  const pool = channelIds ? state.channels.filter((c) => channelIds.includes(c.id)) : state.channels;
  const used = new Set(pool.map((c) => c.platform));
  const known = PLATFORM_ORDER.filter((p) => state.platforms.some((x) => x.platform === p));
  const picked = known.filter((p) => used.has(p));
  return picked.length > 0 ? picked : known;
}

/**
 * Sàn này in được tới đâu: "full" đủ các khối · "table-only" chỉ bảng sản phẩm + dòng nhắn ·
 * "none" chưa in được chú thích (in nguyên phiếu sàn).
 */
export function platformSupport(state: PrintTemplateState, platform: ChannelName): "full" | "table-only" | "none" {
  const p = state.platforms.find((x) => x.platform === platform);
  if (p?.ready) return "full";
  return p?.legacy ? "table-only" : "none";
}

/** Có gian nào đang in chú thích không — cho dòng lối vào ở hộp In. */
export function annotationOn(state: PrintTemplateState): boolean {
  if (state.overrides.some((o) => o.template.enabled && o.channelIds.length > 0)) return true;
  return state.template.enabled;
}

/** Gian chưa gán mẫu riêng nào (hoặc đang thuộc mẫu `exceptId`) — cho hộp chọn gian của mẫu riêng. */
export function assignableChannels(state: PrintTemplateState, exceptId?: string) {
  return state.channels.map((c) => {
    const owner = c.templateId && c.templateId !== exceptId ? state.overrides.find((o) => o.id === c.templateId) : undefined;
    return { ...c, takenBy: owner?.name ?? null };
  });
}

const n = (x: number) => x.toLocaleString("vi-VN");

/**
 * Câu báo sau khi in — CHỈ khi có chuyện (docs mục 10.2 điểm 4). Đơn in gọn một tờ thì không nói gì.
 */
export function annotateNotices(summary: LabelSummary | null): string[] {
  if (!summary) return [];
  const out: string[] = [];
  const extra = summary.annotate?.extraSheets ?? 0;
  if (extra > 0) out.push(`Có đơn nhiều sản phẩm, bảng hàng không vừa vận đơn — đã in thêm ${n(extra)} tờ kèm ngay sau vận đơn đó`);
  const missed = summary.overlay?.missed ?? 0;
  if (missed > 0) out.push(`${n(missed)} vận đơn chưa in được chú thích nên in nguyên phiếu sàn`);
  return out;
}
