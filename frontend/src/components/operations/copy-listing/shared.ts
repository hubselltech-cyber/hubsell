// ============================================================
// SAO CHÉP SẢN PHẨM — hằng, nhãn, hàm thuần dùng chung cho các tệp trong thư mục này.
// Nhãn mã "còn thiếu" / cảnh báo là NGUỒN DUY NHẤT (backend chỉ trả mã —
// marketplace/listing/rules.ts); thêm mã mới ở backend thì thêm nhãn ở đây.
// ============================================================

import type { ChannelName, CopyListingJobStatus, CopyListingTarget, CopyListingTargetStatus } from "@/lib/api";
import { stripDiacritics } from "@/lib/text";

export const PLATFORM_ORDER: ChannelName[] = ["SHOPEE", "TIKTOK", "LAZADA", "OFFLINE"];

/** Trần ảnh bài đăng (Shopee/TikTok 9; Lazada lấy 8 đầu) — khớp MAX_SOURCE_IMAGES backend. */
export const MAX_LISTING_IMAGES = 9;

/** Mã SKU hợp lệ: chữ/số/-/_/. , 6–50 ký tự — khớp SKU_PATTERN backend (manual.ts). */
export const SKU_PATTERN = /^[A-Za-z0-9._-]{6,50}$/;
/** Sao chép từ sàn (docs mục 34): giữ mã người bán ngắn < 6 ký tự — chỉ còn mẫu ký tự + trần 50. */
export const SKU_PATTERN_LOOSE = /^[A-Za-z0-9._-]{1,50}$/;
/** Mã máy Hubsell tự sinh khi sàn không có SKU người bán — không coi là mã chuẩn (cùng luật link-manager). */
export function isFallbackSku(sku: string): boolean {
  return /^(SPE|TTK|LZD)-\d/.test(sku);
}

/** Gian đích còn sửa / đăng được. */
export function isOpen(t: CopyListingTarget): boolean {
  return t.status === "PENDING" || t.status === "FAILED";
}

/** Có gian đang xếp hàng / đang đăng. */
export function anyRunning(targets: { status: CopyListingTargetStatus }[]): boolean {
  return targets.some((t) => t.status === "QUEUED" || t.status === "RUNNING");
}

/** Mã SKU (không phân biệt hoa thường) xuất hiện ≥ 2 lần — bỏ chuỗi rỗng. */
export function duplicateSkus(skus: string[]): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const raw of skus) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    if (seen.has(k)) dup.add(k);
    seen.add(k);
  }
  return dup;
}

/** "Đen, M" → "DEN-M" (khớp backend lib/product-group.ts variantSkuSuffix). */
export function variantSkuSuffix(name: string): string {
  return stripDiacritics(name)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Mã gốc viết hoa, khoảng trắng thành gạch nối. */
function skuRootBase(root: string): string {
  return root.trim().toUpperCase().replace(/\s+/g, "-");
}

/** Mã phân loại theo mã gốc: "TC113" + "Đen, M" → "TC113-DEN-M"; không có tên phân loại → chính mã gốc. */
export function skuFromRoot(root: string, name: string): string {
  const base = skuRootBase(root);
  const suffix = variantSkuSuffix(name);
  return suffix ? `${base}-${suffix}` : base;
}

/**
 * Mã theo mã gốc cho CẢ danh sách phân loại của một bài (khung Sửa bài đăng, 05/12/2026), theo đúng vị trí:
 *   · tên phân loại đã mở đầu bằng mã gốc (người bán đặt tên phân loại kiểu "TLNHUY02-VÀNG", mã gốc "TLNHUY")
 *     thì dùng thẳng tên đã chuẩn hóa, không lặp mã gốc ("TLNHUY02-VANG", không phải "TLNHUY-TLNHUY02-VANG");
 *   · hai phân loại ra cùng một mã (tên chỉ khác dấu / ký tự đặc biệt) thì dòng sau thêm "-2", "-3"…
 * Mã gốc trống → mảng chuỗi rỗng.
 */
export function skusFromRoot(root: string, names: (string | null)[]): string[] {
  const base = skuRootBase(root);
  if (!base) return names.map(() => "");
  const used = new Set<string>();
  return names.map((name) => {
    const suffix = variantSkuSuffix(name ?? "");
    const code = !suffix ? base : suffix.startsWith(base) ? suffix : `${base}-${suffix}`;
    let out = code;
    for (let n = 2; used.has(out); n += 1) out = `${code}-${n}`;
    used.add(out);
    return out;
  });
}

/** Phân loại khách GIỮ để đăng (khớp activeVariants backend). */
export function activeVariantsOf<T extends { excluded?: boolean }>(variants: T[]): T[] {
  return variants.filter((v) => !v.excluded);
}

const MISSING_LABELS: Record<string, string> = {
  category: "Chưa chọn danh mục",
  brand: "Thiếu thương hiệu",
  weight: "Thiếu cân nặng",
  dimensions: "Kích thước kiện chưa đủ 3 số (Dài × Rộng × Cao)",
  logistics: "Chưa bật kênh vận chuyển",
  title_short: "Tên quá ngắn",
  title_long: "Tên quá dài",
  description: "Mô tả quá ngắn",
  images: "Chưa có ảnh",
  too_many_images: "Quá số ảnh cho phép",
  too_many_options: "Quá số nhóm phân loại",
  too_many_option_values: "Một nhóm phân loại quá nhiều giá trị",
  too_many_variants: "Quá số phân loại",
  no_variants: "Không còn phân loại nào để đăng",
  sku: "Phân loại thiếu SKU",
  sku_duplicate: "Mã SKU trùng nhau giữa các phân loại",
  sku_exists: "SKU đã có trên gian đích",
  price: "Giá phải lớn hơn 0",
};

/** Cảnh báo không chặn đăng (backend computeWarnings). */
export const WARNING_LABELS: Record<string, { label: string; detail: string }> = {
  sku_missing: {
    label: "Phân loại chưa có mã SKU",
    detail:
      "Sàn này không bắt buộc mã SKU, vẫn đăng được. Bài đăng lên sẽ không có mã và không tự nối với Tổng kho; muốn trừ tồn chung thì đặt mã SKU ở Sửa bài đăng trước khi đăng, hoặc đặt trên sàn rồi nối sau.",
  },
  sku_duplicate: {
    label: "Mã SKU trùng giữa các phân loại",
    detail:
      "Sàn này chấp nhận mã trùng, vẫn đăng được. Trên gian đích Hubsell sẽ hiện từng phân loại kèm đuôi tên (vd JS051 (4-6kg)); muốn đồng bộ tồn riêng từng phân loại thì mã kho phải đặt y hệt đuôi đó, hoặc đặt mỗi phân loại một mã riêng.",
  },
};

/** Số liệu để nhãn nói rõ "bao nhiêu / trần bao nhiêu" — khách biết phải bỏ mấy phân loại (30/10/2026). */
export interface MissingContext {
  variantCount?: number;
  maxVariants?: number;
  optionCount?: number;
  maxOptions?: number;
  maxOptionValues?: number;
  /** Số giá trị của nhóm phân loại đông nhất. */
  widestOption?: number;
  skuMissing?: number;
}

export function missingLabel(code: string, attrName?: (id: string) => string | undefined, ctx?: MissingContext): string {
  if (code.startsWith("attr:")) {
    const id = code.slice(5);
    return `Thiếu ${attrName?.(id) ?? "thuộc tính"}`;
  }
  const label = MISSING_LABELS[code] ?? code;
  if (!ctx) return label;
  if (code === "too_many_variants" && ctx.variantCount != null && ctx.maxVariants != null) {
    return `${label} (${ctx.variantCount} / tối đa ${ctx.maxVariants} — bỏ bớt ${ctx.variantCount - ctx.maxVariants})`;
  }
  if (code === "too_many_options" && ctx.optionCount != null && ctx.maxOptions != null) {
    return `${label} (${ctx.optionCount} / tối đa ${ctx.maxOptions})`;
  }
  if (code === "too_many_option_values" && ctx.widestOption != null && ctx.maxOptionValues != null) {
    return `${label} (${ctx.widestOption} / tối đa ${ctx.maxOptionValues} mỗi nhóm)`;
  }
  if (code === "sku" && ctx.skuMissing != null) {
    return `${ctx.skuMissing} phân loại thiếu mã SKU`;
  }
  return label;
}

/**
 * target.error do backend ghi: dòng 1 = câu tiếng Việt cho người bán, dòng 2 = nguyên văn sàn
 * (marketplace/listing/error-text.ts). Lỗi ghi trước 29/10 chỉ có một dòng tiếng Anh → text.
 */
export function splitListingError(stored: string | null): { text: string; detail: string | null } {
  if (!stored) return { text: "", detail: null };
  const idx = stored.indexOf("\n");
  if (idx < 0) return { text: stored, detail: null };
  return { text: stored.slice(0, idx), detail: stored.slice(idx + 1).trim() || null };
}

/** "No Brand" (Shopee id 0 / Lazada) là giá trị sàn đòi — chỉ đổi chữ hiện cho khách. */
export function brandLabel(name: string): string {
  return /^no ?brand$/i.test(name.trim()) ? "Không có thương hiệu (No Brand)" : name;
}

export const TARGET_STATUS: Record<CopyListingTargetStatus, { label: string; className: string }> = {
  PENDING: { label: "Chờ đăng", className: "bg-slate-50 text-slate-700 border-slate-200" },
  QUEUED: { label: "Đang xếp hàng", className: "bg-sky-50 text-sky-700 border-sky-200" },
  RUNNING: { label: "Đang đăng", className: "bg-sky-50 text-sky-700 border-sky-200" },
  LISTED: { label: "Đã đăng", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PENDING_REVIEW: { label: "Chờ sàn duyệt", className: "bg-amber-50 text-amber-700 border-amber-200" },
  FAILED: { label: "Lỗi", className: "bg-rose-50 text-red-500 border-rose-200" },
};

export const JOB_STATUS: Record<CopyListingJobStatus, { label: string; className: string }> = {
  DRAFT: { label: "Nháp", className: "bg-slate-50 text-slate-700 border-slate-200" },
  SUBMITTED: { label: "Đang đăng", className: "bg-sky-50 text-sky-700 border-sky-200" },
  DONE: { label: "Xong", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PARTIAL: { label: "Xong một phần", className: "bg-amber-50 text-amber-700 border-amber-200" },
  FAILED: { label: "Thất bại", className: "bg-rose-50 text-red-500 border-rose-200" },
};

/**
 * Dòng phụ dưới danh mục của gian đích. Độ tin 1 chỉ có khi gian đích CÙNG SÀN với nguồn và
 * Hubsell dùng thẳng danh mục của sản phẩm nguồn (02/12/2026) — gợi ý theo tên tối đa 0,95.
 */
export function categoryHintText(confidence: number, suggestLabel = "Gợi ý"): string {
  return confidence >= 1 ? "Theo danh mục sản phẩm nguồn" : `${suggestLabel} · độ khớp ${Math.round(confidence * 100)}%`;
}
