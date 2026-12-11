// ============================================================
// SỬA SẢN PHẨM KHO TRÊN APP — phần THUẦN của màn /product-edit (11/12/2026,
// docs/MOBILE-KHO-SUA-HANG-LOAT-KHAO-SAT.md mục 8). Màn này lo phần "là gì" của một mẫu: tên sản phẩm, tên phân
// loại + mã SKU từng dòng, thêm phân loại mới. Phần "bao nhiêu" (tồn, giá bán, giá vốn của dòng đang có) sửa ở hộp
// mẫu của Kho › Tồn kho (lib/product-quick-edit.ts) — hai nơi không sửa trùng một trường.
//
// Luật chép theo hộp Sửa sản phẩm của web (frontend …/products/edit/draft.ts) và máy chủ
// (backend/src/services/product-group-edit.ts → planGroupEdit) để báo lỗi ngay tại ô; máy chủ vẫn là bên quyết
// (kể cả mã SKU trùng với sản phẩm khác trong Tổng kho — app không biết được). Tệp THUẦN, chạy test bằng node:test.
// ============================================================

import type { ProductGroupDto, ProductGroupSavePayload, ProductGroupVariantDto } from "../types/api";
import { PRODUCT_TITLE_MAX } from "./product-new";

/** Mã SKU mới: chữ không dấu, số, - _ . — tối đa 50 ký tự (máy chủ tự đổi chữ hoa). */
const NEW_SKU_PATTERN = /^[A-Za-z0-9._-]{1,50}$/;
/** Dưới mức này vẫn lưu được, chỉ nhắc: TikTok không nhận mã người bán ngắn hơn 6 ký tự. */
const SKU_SHORT_HINT = 6;
export const VARIANT_NAME_MAX = 200;
const STOCK_MAX = 1_000_000;

/** Dòng ĐANG CÓ trong kho — màn này sửa tên phân loại và mã SKU. */
export interface ExistingEditRow {
  kind: "existing";
  key: string;
  original: ProductGroupVariantDto;
  variantName: string;
  skuCode: string;
}

/** Phân loại MỚI THÊM — có giá bán, giá vốn (người thấy tài chính) và tồn ban đầu. Số giữ dạng chuỗi chữ số. */
export interface NewEditRow {
  kind: "new";
  key: string;
  variantName: string;
  skuCode: string;
  price: string;
  cost: string;
  stock: string;
}

export type EditRow = ExistingEditRow | NewEditRow;
export type EditRowPatch = Partial<Pick<NewEditRow, "variantName" | "skuCode" | "price" | "cost" | "stock">>;

export interface ProductEditDraft {
  productName: string;
  rows: EditRow[];
}

export interface EditRowIssues {
  variant?: string;
  sku?: string;
  stock?: string;
  /** Nhắc nhẹ (vàng), không chặn lưu. */
  skuNote?: string;
}

const digitsOf = (n: number | null | undefined) => (n && n > 0 ? String(Math.round(n)) : "");

/** Cùng cách làm sạch với máy chủ: "Đen,M" → "Đen, M"; rỗng → "". */
export function cleanVariant(raw: string): string {
  return raw
    .split(",")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(", ");
}

export function initEditDraft(detail: ProductGroupDto): ProductEditDraft {
  return {
    productName: detail.productName,
    rows: detail.variants.map((v) => ({
      kind: "existing",
      key: v.id,
      original: v,
      variantName: v.variantName ?? "",
      skuCode: v.skuCode,
    })),
  };
}

let newRowSeq = 0;

/**
 * Dòng mới: giá bán và giá vốn điền sẵn theo dòng cuối (các phân loại của một mẫu thường cùng giá, gõ lại trên
 * điện thoại là việc khách than) — sửa được. Giá vốn chỉ điền khi dòng cuối có giá (người không thấy tài chính
 * thì máy chủ không trả giá vốn → ô trống, và thân gửi cũng không mang giá vốn).
 */
export function blankEditRow(draft: ProductEditDraft): NewEditRow {
  newRowSeq += 1;
  const last = draft.rows[draft.rows.length - 1];
  const price = !last ? "" : last.kind === "new" ? last.price : digitsOf(last.original.sellingPrice);
  const cost = !last ? "" : last.kind === "new" ? last.cost : digitsOf(last.original.costPrice);
  return { kind: "new", key: `new-${newRowSeq}`, variantName: "", skuCode: "", price, cost, stock: "" };
}

export function patchEditRow(draft: ProductEditDraft, key: string, patch: EditRowPatch): ProductEditDraft {
  return { ...draft, rows: draft.rows.map((r) => (r.key === key ? ({ ...r, ...patch } as EditRow) : r)) };
}

export function dropEditRow(draft: ProductEditDraft, key: string): ProductEditDraft {
  return { ...draft, rows: draft.rows.filter((r) => r.key !== key) };
}

const skuKey = (r: EditRow) => r.skuCode.trim().toUpperCase();
const variantKey = (r: EditRow) => cleanVariant(r.variantName).toLowerCase();

function skuChanged(r: EditRow): boolean {
  return r.kind === "new" || skuKey(r) !== r.original.skuCode.toUpperCase();
}
function variantChanged(r: EditRow): boolean {
  return r.kind === "new" || cleanVariant(r.variantName) !== (r.original.variantName ?? "");
}

/** Lỗi theo từng dòng (khóa = EditRow.key). Dòng không có lỗi thì vắng mặt. */
export function editIssues(draft: ProductEditDraft): Record<string, EditRowIssues> {
  const tally = (key: (r: EditRow) => string) => {
    const m = new Map<string, number>();
    for (const r of draft.rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return m;
  };
  const skuCount = tally(skuKey);
  const variantCount = tally(variantKey);
  const multi = draft.rows.length >= 2;
  const out: Record<string, EditRowIssues> = {};
  for (const r of draft.rows) {
    const issue: EditRowIssues = {};
    const variant = cleanVariant(r.variantName);
    // Mẫu từ 2 dòng: dòng nào cũng phải có tên phân loại (dòng trống rơi khỏi mẫu).
    if (multi && !variant) issue.variant = "Đặt tên phân loại (vd Đen, M)";
    else if (variant.length > VARIANT_NAME_MAX) issue.variant = `Tên phân loại dài quá ${VARIANT_NAME_MAX} ký tự`;
    else if (variant && variantChanged(r) && (variantCount.get(variantKey(r)) ?? 0) > 1) issue.variant = "Trùng phân loại khác";

    // Mã KHÔNG đổi thì không kiểm (mã cũ kéo từ sàn có thể chứa dấu cách / ngoặc).
    if (skuChanged(r)) {
      const sku = r.skuCode.trim();
      if (!sku) issue.sku = "Nhập mã SKU";
      else if (!NEW_SKU_PATTERN.test(sku)) issue.sku = "Chỉ chữ không dấu, số, - _ . (tối đa 50 ký tự)";
      else if ((skuCount.get(skuKey(r)) ?? 0) > 1) issue.sku = "Trùng mã với phân loại khác";
      else if (r.kind === "existing" && r.original.linkedChannels > 0) {
        issue.skuNote = `Đang nối ${r.original.linkedChannels} SKU sàn. Liên kết giữ nguyên, nhưng mã mới sẽ khác mã trên sàn.`;
      } else if (sku.length < SKU_SHORT_HINT) {
        issue.skuNote = `Mã dưới ${SKU_SHORT_HINT} ký tự không đăng được lên TikTok.`;
      }
    }

    if (r.kind === "new" && r.stock !== "" && Number(r.stock) > STOCK_MAX) issue.stock = "Số quá lớn";
    if (Object.keys(issue).length > 0) out[r.key] = issue;
  }
  return out;
}

/** Lỗi đầu tiên chặn lưu (null = lưu được) — in trên nút Lưu. */
export function firstEditBlocker(draft: ProductEditDraft, issues: Record<string, EditRowIssues>): string | null {
  const name = draft.productName.trim();
  if (!name) return "Nhập tên sản phẩm";
  if (name.length > PRODUCT_TITLE_MAX) return `Tên sản phẩm dài quá ${PRODUCT_TITLE_MAX} ký tự`;
  for (const r of draft.rows) {
    const i = issues[r.key];
    const blocking = i?.variant ?? i?.sku ?? i?.stock;
    if (blocking) return `${r.skuCode.trim() || cleanVariant(r.variantName) || "Phân loại mới"}: ${blocking}`;
  }
  return null;
}

/**
 * Thân PUT — chỉ dòng CÓ đổi và trường CÓ đổi. `allowCost` = người này thấy tài chính; không thì không gửi giá vốn
 * của phân loại mới (máy chủ cũng tự bỏ).
 */
export function buildEditPayload(draft: ProductEditDraft, opts: { allowCost: boolean }): ProductGroupSavePayload {
  const payload: ProductGroupSavePayload = { productName: draft.productName.trim(), variants: [], added: [] };
  for (const r of draft.rows) {
    if (r.kind === "new") {
      payload.added.push({
        skuCode: r.skuCode.trim(),
        variantName: cleanVariant(r.variantName),
        sellingPrice: Number(r.price || 0),
        ...(opts.allowCost && r.cost !== "" ? { costPrice: Number(r.cost) } : {}),
        ...(r.stock !== "" ? { stock: Number(r.stock) } : {}),
      });
      continue;
    }
    const patch: ProductGroupSavePayload["variants"][number] = { id: r.original.id };
    if (skuChanged(r)) patch.skuCode = r.skuCode.trim();
    if (variantChanged(r)) patch.variantName = cleanVariant(r.variantName);
    if (Object.keys(patch).length > 1) payload.variants.push(patch);
  }
  return payload;
}

/** Có gì để lưu không (nút Lưu sáng / hỏi lại khi rời màn). */
export function isEditDirty(draft: ProductEditDraft, detail: ProductGroupDto): boolean {
  const p = buildEditPayload(draft, { allowCost: true });
  return p.productName !== detail.productName || p.variants.length > 0 || p.added.length > 0;
}

/** Câu báo sau khi lưu: "Đã lưu “Túi thơm” · thêm 2 phân loại". */
export function editSavedSummary(productName: string, addedCount: number): string {
  return `Đã lưu “${productName}”${addedCount > 0 ? ` · thêm ${addedCount} phân loại` : ""}`;
}

// ───────── Báo cho Kho › Tồn kho biết một mẫu vừa được sửa ─────────
// Cùng cách với lib/product-new.ts: màn Sửa sản phẩm nằm chồng lên tab Kho; lưu / xóa xong thì ghi dấu ở đây,
// Tồn kho lấy ra lúc được nhìn lại → đọc lại ĐÚNG mẫu đó (danh sách đang cuộn không nhảy) + báo một dòng.

export interface ProductEditedMark {
  /** Tên mẫu SAU khi sửa — Tồn kho tìm lại mẫu bằng tên này. */
  name: string;
  /** Mọi SKU của mẫu trước khi sửa (gồm cả dòng vừa xóa) — để thay đúng chỗ trong danh sách. */
  oldIds: string[];
  message: string;
}

let editedMark: ProductEditedMark | null = null;

export function markProductEdited(mark: ProductEditedMark): void {
  editedMark = mark;
}

/** Lấy dấu (nếu có) và xóa — mỗi lần sửa chỉ báo một lần. */
export function takeProductEdited(): ProductEditedMark | null {
  const m = editedMark;
  editedMark = null;
  return m;
}
