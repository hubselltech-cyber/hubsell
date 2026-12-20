/**
 * MẪU CHÚ THÍCH TRÊN VẬN ĐƠN — phần thuần của trang /orders/print-template
 * (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.14). Gọi API nằm ở lib/api.ts.
 *
 * Câu chữ của từng ô tích nói LUÔN "khi nào in" — khách không phải đọc tài liệu để hiểu vì sao
 * có đơn có dấu, có đơn không.
 */

import type { ChannelName, LabelSummary, PrintLayout, PrintTemplate, PrintTemplateState } from "@/lib/api";

export type BlockKey = "itemCount" | "express" | "printedAt";

/**
 * Thứ tự = thứ tự hiện trên màn (thứ người gói cần nhất đứng trước). Lời nhắn của người mua + ghi chú của shop
 * KHÔNG còn ở đây: từ 10/12/2026 là công tắc riêng "In ghi chú của đơn" (anh Trung: mẫu riêng, chỉ một nút bật).
 */
export const BLOCK_OPTIONS: { key: BlockKey; title: string; hint: string }[] = [
  { key: "itemCount", title: "Dấu số món", hint: "Chỉ in khi đơn từ 2 món, để người gói đếm đủ" },
  { key: "express", title: "Dấu HỎA TỐC", hint: "Chỉ in với đơn giao hỏa tốc" },
  { key: "printedAt", title: "Giờ in", hint: "In trên mọi đơn" },
];

export type TableColumnKey = "sku" | "itemSku" | "variant" | "name" | "location";

/**
 * Thứ tự = ĐÚNG thứ tự in trên phiếu: cấp sản phẩm trước (tên, SKU sản phẩm), cấp phân loại sau (phân loại, SKU phân
 * loại) — tên → phân loại → SKU là thứ tự anh Trung chốt 17/12/2026; "SKU sản phẩm" thêm 18/12/2026, tên hai ô SKU
 * theo đúng chữ trên Shopee Seller Center.
 */
export const TABLE_COLUMNS: { key: TableColumnKey; title: string }[] = [
  { key: "name", title: "Tên sản phẩm" },
  { key: "itemSku", title: "SKU sản phẩm" },
  { key: "variant", title: "Phân loại" },
  { key: "sku", title: "SKU phân loại" },
  { key: "location", title: "Vị trí kệ" },
];

/** Dòng chú dưới các ô cột khi bật "SKU sản phẩm" — nói đúng dòng nào có mã này. */
export const ITEM_SKU_NOTE =
  "SKU sản phẩm lấy từ ô “SKU sản phẩm” của Shopee. Sản phẩm chưa điền ô đó, đơn TikTok và Lazada thì in SKU phân loại.";

/** Hai bản nháp giống nhau không (so từng ô, không phụ thuộc thứ tự khóa). */
export function sameTemplate(a: PrintTemplate, b: PrintTemplate): boolean {
  return (
    a.enabled === b.enabled &&
    a.layout === b.layout &&
    a.pickTable.on === b.pickTable.on &&
    a.pickTable.sku === b.pickTable.sku &&
    Boolean(a.pickTable.itemSku) === Boolean(b.pickTable.itemSku) &&
    a.pickTable.variant === b.pickTable.variant &&
    a.pickTable.name === b.pickTable.name &&
    a.pickTable.location === b.pickTable.location &&
    a.itemCount === b.itemCount &&
    a.express === b.express &&
    a.orderNotes === b.orderNotes &&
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

/** Kiểu mẫu mà BẢNG SẢN PHẨM của Hubsell in thay danh sách hàng của sàn — cùng luật với máy chủ (molds/resolve.ts writesGoodsBox). */
export function writesGoodsBox(layout: PrintLayout): boolean {
  return layout === "trim1" || layout === "trim2" || layout === "compact";
}

/**
 * Hãng vận chuyển của sàn mà đơn in được chú thích THEO KIỂU MẪU đang chọn (null = mọi hãng). Máy chủ bản cũ chưa trả
 * `printCarriers` thì dùng danh sách chung `carriers`.
 */
export function printCarriersFor(state: PrintTemplateState, platform: ChannelName, layout: PrintLayout): string[] | null {
  const p = state.platforms.find((x) => x.platform === platform);
  if (!p) return null;
  return p.printCarriers ? (p.printCarriers[layout] ?? null) : (p.carriers ?? null);
}

/**
 * Câu phạm vi của các kiểu mẫu cùng áp cho một phần đơn (`only`, vd "Shopee giao qua SPX Express"). Kiểu có bảng sản
 * phẩm thì đơn của hãng khác VẪN in bảng (vào ô hàng hóa), chỉ thiếu chỗ in riêng của kiểu đó; kiểu còn lại thì về Chuẩn.
 */
export function layoutScopeSentence(titles: string[], only: string, table: boolean): string {
  return table
    ? `Mẫu ${titles.join(", ")} hiện in đúng kiểu với đơn ${only}. Đơn của hãng khác vẫn in bảng sản phẩm vào ô hàng hóa; ghi chú nằm cùng ô đó hoặc ở đuôi tem.`
    : `Mẫu ${titles.join(", ")} hiện áp dụng cho đơn ${only}. Đơn khác in theo mẫu Chuẩn.`;
}

/** Công tắc "In ghi chú của đơn" đang bật không (bản lưu từ app cũ có thể đã bỏ cả hai loại ghi chú → coi là tắt). */
export function notesSwitchOn(t: PrintTemplate): boolean {
  return t.orderNotes && (t.buyerNote || t.sellerNote);
}

/** Gạt công tắc "In ghi chú của đơn": bật là bật CẢ hai loại ghi chú (web không có ô riêng từng loại). */
export function setNotesSwitch(t: PrintTemplate, on: boolean): PrintTemplate {
  return on ? { ...t, orderNotes: true, buyerNote: true, sellerNote: true } : { ...t, orderNotes: false };
}

/** Sàn này có mẫu "chỉ in ghi chú" (in ghi chú ở đuôi vận đơn mà không cần bật tùy chỉnh) không. */
export function platformNotes(state: PrintTemplateState, platform: ChannelName): { carriers: string[] | null } | null {
  return state.platforms.find((x) => x.platform === platform)?.notes ?? null;
}

/**
 * Mẫu "chỉ in ghi chú" áp cho đơn nào của shop, vd "Shopee giao qua SPX Express, SPX Express - Trong Ngày".
 * null = chưa sàn nào của shop có mẫu này.
 */
export function notesScope(state: PrintTemplateState, channelIds?: string[]): string | null {
  const parts = previewPlatforms(state, channelIds)
    .map((p) => ({ p, notes: platformNotes(state, p) }))
    .filter((x) => x.notes !== null)
    .map((x) => (x.notes!.carriers ? `${SCOPE_LABEL[x.p]} giao qua ${x.notes!.carriers.join(", ")}` : SCOPE_LABEL[x.p]));
  return parts.length > 0 ? parts.join("; ") : null;
}

/**
 * Các sàn của shop mà mẫu Chuẩn GIỮ NGUYÊN ô hàng hóa của sàn (chỉ in ghi chú + dòng nhắn ở đuôi vận đơn), vd
 * "Shopee". null = không sàn nào như vậy.
 */
export function tailOnlyScope(state: PrintTemplateState, channelIds?: string[]): string | null {
  const parts = previewPlatforms(state, channelIds)
    .filter((p) => state.platforms.find((x) => x.platform === p)?.tailOnlyInside)
    .map((p) => SCOPE_LABEL[p]);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * Bản nháp này in trên sàn `platform` theo mẫu Chuẩn-giữ-nguyên-ô-hàng-hóa không. Kiểu mẫu sàn chưa in được thì về
 * Chuẩn — TRỪ kiểu có bảng sản phẩm (writesGoodsBox): kiểu đó luôn in bảng vào ô hàng hóa, không thuộc luật này.
 */
export function tailOnlyOn(state: PrintTemplateState, platform: ChannelName, t: PrintTemplate): boolean {
  const p = state.platforms.find((x) => x.platform === platform);
  if (!p?.tailOnlyInside) return false;
  return t.layout === "inside" || (!writesGoodsBox(t.layout) && !(p.layouts ?? []).includes(t.layout));
}

/** Bật mẫu mà không tích ô nào và không có dòng nhắn → tờ in ra y như phiếu sàn. */
export function printsNothing(t: PrintTemplate): boolean {
  return (
    !t.pickTable.on &&
    !t.itemCount &&
    !t.express &&
    !notesSwitchOn(t) &&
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
  { key: "G", label: "Tên, SKU dài" },
  { key: "O", label: "Ghi chú ngắn" },
  { key: "K", label: "Ghi chú dài" },
  { key: "L", label: "Hỏa tốc" },
  { key: "M", label: "Có vị trí kệ" },
];

export const DEFAULT_SAMPLE = "C";
/** Đơn mẫu mở sẵn khi shop chỉ in ghi chú (tùy chỉnh tắt): đơn có ghi chú, để thấy ngay ghi chú nằm ở đâu. */
export const NOTES_SAMPLE = "O";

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

/** Shop đang in ghi chú của đơn (mẫu Mặc định hoặc một mẫu riêng đã gán gian) — cho dòng lối vào ở hộp In. */
export function notesPrintingOn(state: PrintTemplateState): boolean {
  if (state.overrides.some((o) => notesSwitchOn(o.template) && o.channelIds.length > 0)) return true;
  return notesSwitchOn(state.template);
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
