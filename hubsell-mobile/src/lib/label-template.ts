// ============================================================
// CHÚ THÍCH TRÊN VẬN ĐƠN — phần thuần của màn "Tùy chỉnh phiếu in" (viết lại 09/12/2026,
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.15). Gọi API nằm ở api/label-template.ts.
//
// Bản 19/11 chép tay luật ghép chữ của máy chủ để tự vẽ khung xem trước → hai nguồn. Bản này
// KHÔNG còn luật vẽ nào: khung xem trước vẽ từ danh sách lệnh vẽ máy chủ trả về, tệp này chỉ
// giữ kiểu dữ liệu, câu chữ của các ô và vài phép so / chọn. Cùng nội dung với
// frontend/src/lib/print-template.ts — sửa câu chữ một bên thì sửa bên kia.
// ============================================================

export type TemplatePlatform = "TIKTOK" | "SHOPEE" | "LAZADA";

export interface PrintTemplate {
  /** Công tắc tổng. Tắt = in nguyên phiếu sàn. */
  enabled: boolean;
  pickTable: { on: boolean; sku: boolean; variant: boolean; name: boolean; location: boolean };
  itemCount: boolean;
  express: boolean;
  reprint: boolean;
  buyerNote: boolean;
  sellerNote: boolean;
  printedAt: boolean;
  /** Dòng nhắn in trên mọi đơn; rỗng = không in. */
  shopMessage: string;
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
  /** `ready`: sàn in được đủ các ô · `legacy`: mới in được bảng sản phẩm + dòng nhắn. */
  platforms: { platform: TemplatePlatform; ready: boolean; legacy: boolean }[];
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
  frame: { width: number; height: number };
  ops: PrintDrawOp[];
  overflow: boolean;
  truncatedNotes: boolean;
  dropped: string[];
}

export interface PrintTemplatePreview {
  page: { width: number; height: number };
  /** Vùng trên vận đơn mà Hubsell in thêm. */
  zone: { left: number; top: number; width: number; height: number };
  label: PrintComposed;
  /** Tờ kèm cho đơn bảng hàng không vừa (rỗng khi gọn trong một tờ). */
  sheets: PrintComposed[];
}

export type BlockKey = "buyerNote" | "sellerNote" | "itemCount" | "express" | "reprint" | "printedAt";

/**
 * Thứ tự = thứ tự hiện trên màn (thứ người gói cần nhất đứng trước). Dòng phụ nói LUÔN "khi
 * nào in" — khách không phải đoán vì sao có đơn có dấu, có đơn không.
 */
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

/** Hai bản nháp giống nhau không — để bật nút Lưu. Dòng nhắn so sau khi gọt khoảng trắng. */
export function sameTemplate(a: PrintTemplate, b: PrintTemplate): boolean {
  return (
    a.enabled === b.enabled &&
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

/** Bật mẫu mà không bật ô nào và không có dòng nhắn → tờ in ra y như phiếu sàn. */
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
 * Dãy nút "đơn mẫu" trên khung xem trước: vài ca đủ để thấy mỗi loại đơn ra giấy thế nào. Ca
 * nào máy chủ không còn thì tự rơi khỏi dãy.
 */
const FEATURED_SAMPLES: { key: string; label: string }[] = [
  { key: "A", label: "1 món" },
  { key: "C", label: "3 món" },
  { key: "E", label: "20 món" },
  { key: "F", label: "45 món" },
  { key: "K", label: "Có ghi chú" },
  { key: "L", label: "Hỏa tốc, in lại" },
  { key: "M", label: "Có vị trí kệ" },
];

export const DEFAULT_SAMPLE = "C";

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
    reprint: false,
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
