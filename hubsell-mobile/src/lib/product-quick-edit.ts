// ============================================================
// SỬA NHANH TỒN · GIÁ BÁN · GIÁ VỐN THEO PHÂN LOẠI — phần THUẦN của hộp mẫu ở Kho › Tồn kho (11/12/2026,
// docs/MOBILE-KHO-SUA-HANG-LOAT-KHAO-SAT.md mục 8). Khách: "sản phẩm nhiều SKU, phải nhập từng số cho từng SKU".
//
// Một BẢN NHÁP giữ số khách gõ ở cả ba trường cho tới khi bấm Lưu:
//   · stock = số lượng CỘNG / TRỪ (nhập thêm / xuất bớt) — không phải số tồn mới (chốt 04/10: app không gõ đè tồn);
//   · price / cost = giá MỚI đặt thẳng; gõ lại đúng giá đang có = không đổi.
// "Điền chung" (chế độ Chọn nhiều) chỉ ghi vào bản nháp của các dòng đang chọn — chưa lưu gì, khách soát "cũ → mới"
// ở danh sách rồi mới Lưu.
//
// Giá đi PUT /api/products/:id/group — cùng luật với hộp Sửa sản phẩm trên web (frontend …/products/edit/draft.ts):
// chỉ gửi dòng CÓ đổi; đổi giá vốn thì hỏi lại hai ca (mã đang là quà tặng, SKU sàn đã nối có giá riêng lệch).
// Tệp THUẦN, chạy test bằng node:test.
// ============================================================

import type { ProductGroupDto, ProductGroupSavePayload, ProductGroupVariantDto } from "../types/api";
import { groupVN } from "./format";
import { PRODUCT_MONEY_DIGITS, digitsOnly } from "./product-new";

export type QuickField = "stock" | "price" | "cost";
export type MoneyField = Exclude<QuickField, "stock">;

export const QUICK_FIELD_LABEL: Record<QuickField, string> = {
  stock: "Tồn kho",
  price: "Giá bán",
  cost: "Giá vốn",
};

/** Trần ô số lượng nhập / xuất: 7 chữ số (như hộp nhập / xuất trước 11/12). */
const STOCK_QTY_DIGITS = 7;

/** Số khách gõ, theo trường rồi theo id SKU. Chuỗi chữ số; vắng / rỗng = không đổi. */
export type QuickDraft = Record<QuickField, Record<string, string>>;

export const emptyQuickDraft = (): QuickDraft => ({ stock: {}, price: {}, cost: {} });

/** Chữ khách gõ vào một ô → chuỗi chữ số trong trần của trường đó. */
export function cleanQuickInput(field: QuickField, text: string): string {
  return digitsOnly(text, field === "stock" ? STOCK_QTY_DIGITS : PRODUCT_MONEY_DIGITS);
}

export function withQuickValue(draft: QuickDraft, field: QuickField, id: string, text: string): QuickDraft {
  return { ...draft, [field]: { ...draft[field], [id]: cleanQuickInput(field, text) } };
}

/** Số lượng nhập / xuất của một dòng — 0 khi ô trống. */
export function stockQty(draft: QuickDraft, id: string): number {
  const n = Number(draft.stock[id] ?? "");
  return Number.isInteger(n) && n > 0 ? n : 0;
}

const currentMoney = (field: MoneyField, v: ProductGroupVariantDto) =>
  field === "price" ? v.sellingPrice : (v.costPrice ?? 0);

/** Giá mới của ô nếu KHÁC giá đang có; null = không đổi (ô trống hoặc gõ lại đúng giá cũ). */
export function moneyChange(draft: QuickDraft, field: MoneyField, v: ProductGroupVariantDto): number | null {
  const text = draft[field][v.id];
  if (text === undefined || text === "") return null;
  const next = Number(text);
  return next === currentMoney(field, v) ? null : next;
}

/** Giá sẽ có sau khi lưu (giá mới nếu có đổi, không thì giá đang có). */
export function moneyAfter(draft: QuickDraft, field: MoneyField, v: ProductGroupVariantDto): number {
  return moneyChange(draft, field, v) ?? currentMoney(field, v);
}

export interface MoneyNotes {
  /** Vàng — nhắc, vẫn lưu được (luật "cảnh báo, không khóa cứng"). */
  warn?: string;
  /** Xám — giá này đi tới đâu. */
  info?: string;
}

/** Chú thích dưới ô giá của một dòng VỪA ĐỔI. */
export function moneyNotes(draft: QuickDraft, field: MoneyField, v: ProductGroupVariantDto): MoneyNotes {
  const next = moneyChange(draft, field, v);
  if (next === null) return {};
  const notes: MoneyNotes = {};
  const price = moneyAfter(draft, "price", v);
  const cost = moneyAfter(draft, "cost", v);
  if (cost > 0 && price < cost) notes.warn = field === "price" ? "Thấp hơn giá vốn" : "Cao hơn giá bán";
  // Đổi giá vốn ở kho = đổi cho mọi SKU sàn đã nối (27/11/2026) — nói ngay tại ô.
  if (field === "cost" && next > 0 && v.linkedChannels > 0) notes.info = `Áp cho ${v.linkedChannels} SKU sàn đã nối`;
  return notes;
}

// ───────── Điền chung cho các dòng đang chọn ─────────

/** Ba ô của thanh điền chung — ô trống = giữ nguyên trường đó. */
export type QuickFill = Record<QuickField, string>;

export const EMPTY_QUICK_FILL: QuickFill = { stock: "", price: "", cost: "" };

/** Các trường thanh điền chung sẽ ghi: số lượng phải lớn hơn 0; giá gõ 0 vẫn tính (đặt giá về 0). */
export function fillFields(fill: QuickFill): QuickField[] {
  const out: QuickField[] = [];
  if (Number(fill.stock) > 0) out.push("stock");
  if (fill.price !== "") out.push("price");
  if (fill.cost !== "") out.push("cost");
  return out;
}

/** Ghi các ô đã gõ của thanh điền chung vào bản nháp của `ids`; số đã gõ ở dòng ngoài `ids` giữ nguyên. */
export function applyQuickFill(draft: QuickDraft, ids: readonly string[], fill: QuickFill): QuickDraft {
  const next: QuickDraft = { stock: { ...draft.stock }, price: { ...draft.price }, cost: { ...draft.cost } };
  for (const field of fillFields(fill)) {
    const value = cleanQuickInput(field, fill[field]);
    for (const id of ids) next[field][id] = value;
  }
  return next;
}

// ───────── Đếm thay đổi + câu tóm tắt ─────────

export interface QuickChanges {
  /** Các dòng có số lượng nhập / xuất. */
  stockIds: string[];
  stockQty: number;
  priceIds: string[];
  costIds: string[];
  /** Tổng số ô có đổi của cả ba trường. */
  total: number;
}

/**
 * Bản nháp đang đổi những gì ở các dòng `rowIds`. `variants` = giá đang có theo id (null khi chưa tải được mẫu —
 * khi đó chưa có ô giá nào để gõ nên không có thay đổi giá).
 */
export function quickChanges(
  draft: QuickDraft,
  rowIds: readonly string[],
  variants: ReadonlyMap<string, ProductGroupVariantDto> | null
): QuickChanges {
  const stockIds = rowIds.filter((id) => stockQty(draft, id) > 0);
  const changed = (field: MoneyField) =>
    rowIds.filter((id) => {
      const v = variants?.get(id);
      return v ? moneyChange(draft, field, v) !== null : false;
    });
  const priceIds = changed("price");
  const costIds = changed("cost");
  return {
    stockIds,
    stockQty: stockIds.reduce((a, id) => a + stockQty(draft, id), 0),
    priceIds,
    costIds,
    total: stockIds.length + priceIds.length + costIds.length,
  };
}

/** Dòng tóm tắt trên nút Lưu: "Nhập +350 · 7 phân loại  ·  Giá bán 7  ·  Giá vốn 7". */
export function pendingSummary(c: QuickChanges, direction: "IMPORT" | "EXPORT"): string {
  const parts: string[] = [];
  if (c.stockIds.length > 0) {
    const head = direction === "IMPORT" ? "Nhập +" : "Xuất −";
    parts.push(`${head}${groupVN(c.stockQty)}${c.stockIds.length > 1 ? ` · ${c.stockIds.length} phân loại` : ""}`);
  }
  if (c.priceIds.length > 0) parts.push(`Giá bán ${c.priceIds.length}`);
  if (c.costIds.length > 0) parts.push(`Giá vốn ${c.costIds.length}`);
  return parts.join("  ·  ");
}

/**
 * Câu báo sau khi lưu xong. `stockSummary` = câu của phần tồn (máy chủ trả số phiếu) hoặc rỗng khi không đổi tồn;
 * `single` = sản phẩm một phân loại (không nói "N phân loại").
 */
export function savedSummary(input: { stockSummary: string; priceCount: number; costCount: number; single: boolean }): string {
  const count = (n: number) => (input.single ? "" : ` ${n} phân loại`);
  const money: string[] = [];
  if (input.priceCount > 0) money.push(`giá bán${count(input.priceCount)}`);
  if (input.costCount > 0) money.push(`giá vốn${count(input.costCount)}`);
  if (money.length === 0) return input.stockSummary;
  return input.stockSummary ? `${input.stockSummary} · đổi ${money.join(", ")}` : `Đã lưu ${money.join(", ")}`;
}

// ───────── Thân gửi máy chủ + hai ca phải hỏi lại khi đổi giá vốn ─────────

export function variantsById(detail: ProductGroupDto | null): Map<string, ProductGroupVariantDto> | null {
  return detail ? new Map(detail.variants.map((v) => [v.id, v])) : null;
}

/**
 * Thân PUT /api/products/:id/group cho phần GIÁ của bản nháp — tên mẫu gửi lại đúng tên đang có (hộp sửa nhanh
 * không đổi tên), chỉ gồm dòng có đổi và trường có đổi. null = không có ô giá nào đổi.
 */
export function buildPricePayload(
  detail: ProductGroupDto,
  draft: QuickDraft,
  rowIds: readonly string[]
): ProductGroupSavePayload | null {
  const byId = variantsById(detail)!;
  const variants: ProductGroupSavePayload["variants"] = [];
  for (const id of rowIds) {
    const v = byId.get(id);
    if (!v) continue;
    const price = moneyChange(draft, "price", v);
    const cost = detail.costPriceHidden ? null : moneyChange(draft, "cost", v);
    if (price === null && cost === null) continue;
    variants.push({ id, ...(price !== null ? { sellingPrice: price } : {}), ...(cost !== null ? { costPrice: cost } : {}) });
  }
  return variants.length > 0 ? { productName: detail.productName, variants, added: [] } : null;
}

/** Các SKU vừa đổi giá vốn, gom theo giá mới — để hỏi lại "mã này đang là quà tặng" trước khi lưu. */
export function costChangesByPrice(payload: ProductGroupSavePayload): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const v of payload.variants) {
    if (v.costPrice === undefined) continue;
    const ids = out.get(v.costPrice);
    if (ids) ids.push(v.id);
    else out.set(v.costPrice, [v.id]);
  }
  return out;
}

/**
 * Một SKU sàn đã nối đang có giá vốn riêng LỆCH cả giá kho cũ lẫn giá kho mới — trước khi lưu phải hỏi: theo giá
 * mới hay giữ giá riêng. Giá riêng trùng giá kho cũ hoặc mới thì không hỏi, máy chủ tự cho theo kho.
 */
export interface OwnCostConflict {
  key: string;
  skuCode: string;
  shopName: string;
  channelName: string;
  label: string;
  ownCost: number;
  newCost: number;
}

export function ownCostConflicts(detail: ProductGroupDto, payload: ProductGroupSavePayload): OwnCostConflict[] {
  const byId = variantsById(detail)!;
  const out: OwnCostConflict[] = [];
  for (const patch of payload.variants) {
    const v = byId.get(patch.id);
    const newCost = patch.costPrice;
    // Xóa giá kho về 0 không kéo giá các gian về 0 — máy chủ không đụng giá riêng, không có gì để hỏi.
    if (!v || newCost === undefined || !(newCost > 0)) continue;
    const oldCost = v.costPrice ?? 0;
    (v.ownCosts ?? []).forEach((own, i) => {
      if (own.costPrice === oldCost || own.costPrice === newCost) return;
      out.push({
        key: `${v.id}-${i}`,
        skuCode: v.skuCode,
        shopName: own.shopName,
        channelName: own.channelName,
        label: own.label,
        ownCost: own.costPrice,
        newCost,
      });
    });
  }
  return out;
}
