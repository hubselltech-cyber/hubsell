// ============================================================
// CHÚ THÍCH TRÊN VẬN ĐƠN — phần thuần của màn "Thiết lập phiếu in" (viết lại 09/12/2026, theo kịp web
// 10/12/2026; hiện trạng ở docs/CHU-THICH-VAN-DON.md). Gọi API nằm ở api/label-template.ts.
//
// Bản 19/11 chép tay luật ghép chữ của máy chủ để tự vẽ khung xem trước → hai nguồn. Bản này
// KHÔNG còn luật vẽ nào: khung xem trước vẽ từ danh sách lệnh vẽ máy chủ trả về, tệp này chỉ
// giữ kiểu dữ liệu, câu chữ của các ô và vài phép so / chọn. Cùng nội dung với
// frontend/src/lib/print-template.ts — sửa câu chữ một bên thì sửa bên kia.
// ============================================================

export type TemplatePlatform = "TIKTOK" | "SHOPEE" | "LAZADA";

/** Kiểu mẫu: chú thích nằm ở đâu trên tờ vận đơn. */
export type PrintLayout = "inside" | "tail" | "compact" | "trim1" | "trim2";

export interface PrintTemplate {
  /** Công tắc "In thêm thông tin đóng hàng". Tắt = không in bảng, dấu, dòng nhắn. */
  enabled: boolean;
  layout: PrintLayout;
  /** `itemSku` = cột "SKU sản phẩm" (18/12/2026); máy chủ bản cũ chưa trả ô này → coi như tắt. */
  pickTable: { on: boolean; sku: boolean; itemSku?: boolean; variant: boolean; name: boolean; location: boolean };
  itemCount: boolean;
  express: boolean;
  /**
   * Công tắc "In ghi chú của đơn" — độc lập với `enabled`, mặc định bật. Tắt tùy chỉnh mà công tắc này bật thì
   * đơn có ghi chú vẫn được in ghi chú ở đuôi vận đơn (sàn có `notes` ở PrintTemplatePlatform).
   */
  orderNotes: boolean;
  /** Hai loại ghi chú — màn không còn ô riêng, đi theo `orderNotes`. */
  buyerNote: boolean;
  sellerNote: boolean;
  printedAt: boolean;
  /** Dòng nhắn in trên mọi đơn; rỗng = không in. */
  shopMessage: string;
}

export interface PrintTemplatePlatform {
  platform: TemplatePlatform;
  /** Sàn đã có khuôn tem → in được đủ các ô. */
  ready: boolean;
  /** Chưa có khuôn nhưng bộ chèn cũ làm được: chỉ bảng sản phẩm + dòng nhắn. */
  legacy: boolean;
  /** Chỉ đơn của các hãng vận chuyển này in được chú thích; null / thiếu = mọi hãng. */
  carriers?: string[] | null;
  /**
   * Như `carriers` nhưng THEO KIỂU MẪU đang chọn (máy chủ từ 20/12/2026): mẫu có bảng sản phẩm (hai mẫu ô ghi chú, Rút
   * gọn) in được với mọi hãng đã có khuôn, mẫu Chuẩn của Shopee chỉ với hãng có chỗ ở đuôi tem. Thiếu = máy chủ bản cũ.
   */
  printCarriers?: Partial<Record<PrintLayout, string[] | null>> | null;
  /** Kiểu mẫu in ra được thật với sàn này; kiểu không có ở đây thì in theo "inside". */
  layouts?: PrintLayout[];
  /** Kiểu mẫu chỉ in được với đơn của các hãng này trên sàn (null / thiếu = mọi hãng sàn in được chú thích). */
  layoutCarriers?: Partial<Record<PrintLayout, string[] | null>>;
  /** Mẫu "chỉ in ghi chú" (không cần bật tùy chỉnh): null / thiếu = chưa có; `carriers` = chỉ đơn của các hãng này. */
  notes?: { carriers: string[] | null } | null;
  /** Mẫu Chuẩn của sàn này GIỮ NGUYÊN ô hàng hóa của sàn: chỉ in ghi chú + dòng nhắn ở đuôi vận đơn. */
  tailOnlyInside?: boolean;
}

export interface PrintTemplateOverride {
  id: string;
  name: string;
  template: PrintTemplate;
  channelIds: string[];
}

export interface PrintTemplateState {
  /** Chỉ chủ shop đổi được mẫu; nhân viên chỉ xem. */
  canEdit: boolean;
  limits: { shopMessageMax: number; overrideMax: number; nameMax: number };
  /** Shop đã lưu mẫu chung bản mới chưa. */
  saved: boolean;
  /** Chưa lưu, đang hiện đúng mẫu shop dùng ở bản app cũ. */
  fromLegacy: boolean;
  template: PrintTemplate;
  platforms: PrintTemplatePlatform[];
  /** Mẫu riêng cho từng gian (tạo trên web). */
  overrides: PrintTemplateOverride[];
  channels: { id: string; shopName: string; platform: TemplatePlatform; templateId: string | null }[];
  samples: { key: string; title: string }[];
}

export type PrintInk = "black" | "white" | "gray";

/** Lệnh vẽ của máy chủ, gốc TRÊN-TRÁI của khung (pt). `text.y` là đường chân chữ. */
export type PrintDrawOp =
  | { op: "rect"; x: number; y: number; w: number; h: number; fill?: PrintInk; stroke?: number }
  | { op: "text"; x: number; y: number; text: string; size: number; bold: boolean; ink: PrintInk }
  | { op: "line"; x1: number; y1: number; x2: number; y2: number; width: number; ink: PrintInk };

export interface PrintComposed {
  /** `notch`: khung ghi chú khuyết góc trên-trái (ôm một ô của tem, vd mã QR nhỏ trên tem TikTok). */
  frame: { width: number; height: number; notch?: { width: number; height: number } };
  ops: PrintDrawOp[];
  overflow: boolean;
  truncatedNotes: boolean;
  dropped: string[];
}

export interface PrintBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Trả lời của POST /v2/preview — mọi tọa độ pt, gốc TRÊN-TRÁI của trang. */
export interface PrintTemplatePreview {
  /** Tờ vẽ theo mẫu chỉ-in-ghi-chú (tùy chỉnh đang tắt): `label` rỗng, ghi chú của đơn mẫu (nếu có) ở `footer`. */
  notesOnly?: boolean;
  /** Tờ này chỉ được in thêm ở đuôi vận đơn, ô hàng hóa của sàn giữ nguyên — `label` rỗng. */
  tailOnly?: boolean;
  page: { width: number; height: number };
  /** Vùng trên vận đơn mà Hubsell in thêm. */
  zone: PrintBox;
  label: PrintComposed;
  /** Phần in ở ĐUÔI tờ phiếu (ghi chú của đơn, dòng nhắn; ô ghi chú riêng của mẫu khuyết). */
  footer?: { zone: PrintBox; label: PrintComposed } | null;
  /** Tờ kèm cho đơn bảng hàng không vừa (rỗng khi gọn trong một tờ). */
  sheets: PrintComposed[];
  /** Kiểu mẫu máy chủ thực sự vẽ (sàn chưa in được kiểu đã chọn thì là "inside"). */
  layout?: PrintLayout;
  /** Kiểu "Rút gọn" / mẫu khuyết: mảnh tem sàn được giữ (`from`) và chỗ mới của nó (`to`). null = giữ cả tờ. */
  keep?: { from: PrintBox; to: { left: number; top: number }; scale: number }[] | null;
  /** Mẫu khuyết: các ô của tem sàn bị xóa trắng. null / thiếu = không khuyết. */
  cover?: PrintBox[] | null;
  /** Nét kẻ Hubsell vẽ thêm trên trang rút gọn / mẫu khuyết. */
  rules?: { x1: number; y1: number; x2: number; y2: number }[];
  /** Hàng của đơn mẫu như sàn in trên tem. */
  lines?: { name: string; variant: string | null; quantity: number }[];
  trackingCode?: string;
  orderCode?: string;
}

export type BlockKey = "itemCount" | "express" | "printedAt";

/**
 * Thứ tự = thứ tự hiện trên màn (thứ người gói cần nhất đứng trước). Dòng phụ nói LUÔN "khi
 * nào in" — khách không phải đoán vì sao có đơn có dấu, có đơn không. Lời nhắn của người mua + ghi chú của shop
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

/** Hai bản nháp giống nhau không — để bật nút Lưu. Dòng nhắn so sau khi gọt khoảng trắng. */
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

const SCOPE_LABEL: Record<TemplatePlatform, string> = { SHOPEE: "Shopee", TIKTOK: "TikTok", LAZADA: "Lazada" };

/**
 * Kiểu mẫu chỉ in được với MỘT PHẦN đơn của shop (vài sàn / vài hãng vận chuyển) → câu nói rõ phần nào, vd
 * "Shopee giao qua SPX Express". null = mọi đơn in được chú thích đều theo kiểu này (không cần nói thêm).
 */
export function layoutScope(state: PrintTemplateState, layout: PrintLayout, channelIds?: string[]): string | null {
  if (layout === "inside") return null;
  const platforms = previewPlatforms(state, channelIds)
    .map((p) => state.platforms.find((x) => x.platform === p))
    .filter((p): p is PrintTemplatePlatform => Boolean(p && (p.ready || p.legacy)));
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
export function printCarriersFor(state: PrintTemplateState, platform: TemplatePlatform, layout: PrintLayout): string[] | null {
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

/**
 * Câu phạm vi dưới dãy thẻ mẫu: gom các kiểu cùng phạm vi VÀ cùng loại (có bảng sản phẩm hay không) vào MỘT câu, vd
 * "Mẫu Chèn đuôi phiếu hiện áp dụng cho đơn Shopee giao qua SPX Express. Đơn khác in theo mẫu Chuẩn."
 */
export function layoutScopeNotes(state: PrintTemplateState, layouts: PrintLayout[], channelIds?: string[]): string[] {
  const scopes = new Map<string, { only: string; table: boolean; titles: string[] }>();
  for (const o of LAYOUT_OPTIONS) {
    if (!layouts.includes(o.key)) continue;
    const only = layoutScope(state, o.key, channelIds);
    if (!only) continue;
    const table = writesGoodsBox(o.key);
    const key = `${table}|${only}`;
    const group = scopes.get(key) ?? { only, table, titles: [] };
    group.titles.push(o.title);
    scopes.set(key, group);
  }
  return [...scopes.values()].map((g) => layoutScopeSentence(g.titles, g.only, g.table));
}

/** Công tắc "In ghi chú của đơn" đang bật không (bản lưu từ app cũ có thể đã bỏ cả hai loại ghi chú → coi là tắt). */
export function notesSwitchOn(t: PrintTemplate): boolean {
  return t.orderNotes && (t.buyerNote || t.sellerNote);
}

/** Gạt công tắc "In ghi chú của đơn": bật là bật CẢ hai loại ghi chú (màn không có ô riêng từng loại). */
export function setNotesSwitch(t: PrintTemplate, on: boolean): PrintTemplate {
  return on ? { ...t, orderNotes: true, buyerNote: true, sellerNote: true } : { ...t, orderNotes: false };
}

/** Sàn này có mẫu "chỉ in ghi chú" (in ghi chú ở đuôi vận đơn mà không cần bật tùy chỉnh) không. */
export function platformNotes(state: PrintTemplateState, platform: TemplatePlatform): { carriers: string[] | null } | null {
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
export function tailOnlyOn(state: PrintTemplateState, platform: TemplatePlatform, t: PrintTemplate): boolean {
  const p = state.platforms.find((x) => x.platform === platform);
  if (!p?.tailOnlyInside) return false;
  return t.layout === "inside" || (!writesGoodsBox(t.layout) && !(p.layouts ?? []).includes(t.layout));
}

/** Bật mẫu mà không bật ô nào và không có dòng nhắn → tờ in ra y như phiếu sàn. */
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
 * Dãy nút "đơn mẫu" trên khung xem trước: vài ca đủ để thấy mỗi loại đơn ra giấy thế nào. Ca
 * nào máy chủ không còn thì tự rơi khỏi dãy.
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
/** Đơn mẫu mở sẵn khi tờ chỉ in thêm ở đuôi vận đơn: đơn có ghi chú, để thấy ngay ghi chú nằm ở đâu. */
export const NOTES_SAMPLE = "O";

export function featuredSamples(samples: PrintTemplateState["samples"]): { key: string; label: string }[] {
  const known = new Set(samples.map((s) => s.key));
  const picked = FEATURED_SAMPLES.filter((s) => known.has(s.key));
  return picked.length > 0 ? picked : samples.slice(0, 6).map((s) => ({ key: s.key, label: s.title }));
}

const PLATFORM_ORDER: TemplatePlatform[] = ["SHOPEE", "TIKTOK", "LAZADA"];

/**
 * Sàn hiện trên khung xem trước: sàn shop ĐANG có gian (mẫu riêng: sàn của các gian được gán).
 * Chưa có gian nào / mẫu riêng chưa gán gian → mọi sàn máy chủ biết.
 */
export function previewPlatforms(state: PrintTemplateState, channelIds?: string[]): TemplatePlatform[] {
  const pool = channelIds ? state.channels.filter((c) => channelIds.includes(c.id)) : state.channels;
  const used = new Set(pool.map((c) => c.platform));
  const known = PLATFORM_ORDER.filter((p) => state.platforms.some((x) => x.platform === p));
  const picked = known.filter((p) => used.has(p));
  return picked.length > 0 ? picked : known;
}

/**
 * Sàn này in được tới đâu: "full" đủ các ô · "table-only" chỉ bảng sản phẩm + dòng nhắn ·
 * "none" chưa in được chú thích (in nguyên phiếu sàn).
 */
export function platformSupport(
  state: PrintTemplateState,
  platform: TemplatePlatform
): "full" | "table-only" | "none" {
  const p = state.platforms.find((x) => x.platform === platform);
  if (p?.ready) return "full";
  return p?.legacy ? "table-only" : "none";
}

/** Mẫu mà sàn "table-only" in ra thật: chỉ còn bảng sản phẩm + dòng nhắn, các ô khác bỏ. */
export function tableOnlyTemplate(t: PrintTemplate): PrintTemplate {
  return {
    ...t,
    pickTable: { ...t.pickTable, location: false },
    itemCount: false,
    express: false,
    buyerNote: false,
    sellerNote: false,
    printedAt: false,
  };
}

/** Mẫu đang chỉnh: mẫu chung, hoặc một mẫu riêng cho gian (theo id). */
export type TemplateTarget = "default" | string;

export interface TargetOption {
  key: TemplateTarget;
  title: string;
  /** Dòng phụ: mẫu này đang dùng cho gian nào. */
  detail: string;
}

/**
 * Dãy "Mẫu đang chỉnh" — CHỈ có khi shop đã tạo mẫu riêng (trên web). Chưa có thì trả mảng rỗng
 * để màn không hiện gì thêm: đa số shop chỉ cần một mẫu.
 */
export function targetOptions(state: PrintTemplateState, platformLabel: Record<TemplatePlatform, string>): TargetOption[] {
  if (state.overrides.length === 0) return [];
  const rest = state.channels.filter((c) => !c.templateId).length;
  const out: TargetOption[] = [
    { key: "default", title: "Mẫu chung", detail: rest > 0 ? `${rest} gian còn lại` : "Chưa gian nào dùng" },
  ];
  for (const o of state.overrides) {
    const names = state.channels
      .filter((c) => o.channelIds.includes(c.id))
      .map((c) => `${platformLabel[c.platform]} · ${c.shopName}`);
    out.push({ key: o.id, title: o.name, detail: names.length > 0 ? names.join(", ") : "Chưa gán gian nào" });
  }
  return out;
}

/** Mẫu của đích đang chọn; đích không còn (mẫu riêng vừa bị xóa trên web) → mẫu chung. */
export function templateOf(state: PrintTemplateState, target: TemplateTarget): PrintTemplate {
  if (target === "default") return state.template;
  return state.overrides.find((o) => o.id === target)?.template ?? state.template;
}

const n = (x: number) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/**
 * Câu báo sau khi in — CHỈ khi có chuyện. Đơn in gọn một tờ thì không nói gì thêm.
 */
export function annotateNotices(
  summary: { overlay?: { missed: number }; annotate?: { extraSheets: number } } | null
): string[] {
  if (!summary) return [];
  const out: string[] = [];
  const extra = summary.annotate?.extraSheets ?? 0;
  if (extra > 0) {
    out.push(`Có đơn nhiều sản phẩm, bảng hàng không vừa vận đơn — đã in thêm ${n(extra)} tờ kèm ngay sau vận đơn đó.`);
  }
  const missed = summary.overlay?.missed ?? 0;
  if (missed > 0) out.push(`${n(missed)} vận đơn chưa in được chú thích nên in nguyên phiếu sàn.`);
  return out;
}
