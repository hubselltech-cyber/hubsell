// ============================================================
// THÊM SẢN PHẨM VÀO TỔNG KHO NGAY TRÊN APP (04/12/2026, lát 2 của màn chọn "Bán trên sàn / Bán tại cửa hàng",
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 42). Bản GỌN của form "Thêm sản phẩm" trên web
// (frontend …/copy-listing/manual-product-form.tsx, mode "store"): một sản phẩm, một mã SKU — phân loại, ảnh,
// nhập Excel làm trên web. Cùng đường máy chủ POST /api/sao-chep-san-pham/warehouse-only.
//
// Luật ở đây là bản chép của máy chủ (backend/src/services/listing-copy/manual.ts → parseManualListing) để báo lỗi
// ngay dưới ô; máy chủ vẫn kiểm lại tất cả (kể cả mã SKU đã có trong shop — app không biết được).
// Tệp THUẦN, chạy test bằng node:test.
// ============================================================

export const PRODUCT_TITLE_MAX = 255;
export const PRODUCT_SKU_MIN = 6;
export const PRODUCT_SKU_MAX = 50;
/** Trần ô số: giá tới 9.999.999.999 ₫ (cùng trần tiền của quầy), tồn tới 999.999. */
export const PRODUCT_MONEY_DIGITS = 10;
export const PRODUCT_STOCK_DIGITS = 6;

/** Mã SKU hợp lệ: chữ không dấu, số, gạch ngang, gạch dưới, dấu chấm; 6–50 ký tự (mức chặt nhất của 3 sàn). */
const SKU_PATTERN = /^[A-Za-z0-9._-]{6,50}$/;

/** Chữ khách đang gõ ở các ô — số giữ dạng chuỗi chữ số, màn hình tự chấm nghìn khi vẽ. */
export interface ProductDraft {
  title: string;
  sku: string;
  price: string;
  stock: string;
  cost: string;
}

export const EMPTY_PRODUCT_DRAFT: ProductDraft = { title: "", sku: "", price: "", stock: "", cost: "" };

export type ProductField = "title" | "sku" | "price";
export type ProductErrors = Partial<Record<ProductField, string>>;

/** Chỉ giữ chữ số, cắt theo trần số chữ số, bỏ số 0 đứng đầu ("007" → "7", "0" giữ "0"). */
export function digitsOnly(text: string, maxDigits: number): string {
  const d = text.replace(/\D/g, "").slice(0, maxDigits);
  return d.replace(/^0+(?=\d)/, "");
}

/** Mã SKU khách gõ: bỏ khoảng trắng (bàn phím điện thoại hay chèn), cắt theo trần. Ký tự lạ GIỮ để báo lỗi rõ. */
export function cleanSku(text: string): string {
  return text.replace(/\s+/g, "").slice(0, PRODUCT_SKU_MAX);
}

/** Lỗi từng ô — rỗng = lưu được. Ba ô bắt buộc như web: tên, mã SKU, giá bán > 0. */
export function validateProduct(d: ProductDraft): ProductErrors {
  const errors: ProductErrors = {};
  if (!d.title.trim()) errors.title = "Nhập tên sản phẩm";
  const sku = d.sku.trim();
  if (!sku) errors.sku = "Nhập mã SKU";
  else if (sku.length < PRODUCT_SKU_MIN) errors.sku = `Mã SKU cần ít nhất ${PRODUCT_SKU_MIN} ký tự`;
  else if (!SKU_PATTERN.test(sku)) errors.sku = "Mã SKU chỉ gồm chữ không dấu, số, gạch ngang, gạch dưới, dấu chấm";
  if (!(Number(d.price) > 0)) errors.price = "Giá bán phải lớn hơn 0";
  return errors;
}

/** Thân gửi máy chủ — đúng khuôn `CopyListingManualPayload` của web, một dòng giá / tồn, không phân loại. */
export interface ProductListingPayload {
  title: string;
  description: string;
  images: string[];
  descriptionImages: string[];
  weightGrams: null;
  dimensionsCm: null;
  options: [];
  variants: { sku: string; name: string; price: number; stock: number; imageUrl: null }[];
  costPrice: number | null;
}

/**
 * Dựng thân gửi từ bản nháp ĐÃ qua validateProduct. `allowCost` = người này được thấy tài chính; không thì
 * không gửi giá vốn (máy chủ cũng tự bỏ). Ô trống: tồn = 0, giá vốn = chưa nhập (null, nhập sau ở Giá vốn).
 */
export function buildProductPayload(d: ProductDraft, opts: { allowCost: boolean }): ProductListingPayload {
  return {
    title: d.title.trim().slice(0, PRODUCT_TITLE_MAX),
    description: "",
    images: [],
    descriptionImages: [],
    weightGrams: null,
    dimensionsCm: null,
    options: [],
    variants: [
      {
        sku: d.sku.trim(),
        name: "",
        price: Math.round(Number(d.price) || 0),
        stock: Math.floor(Number(d.stock) || 0),
        imageUrl: null,
      },
    ],
    costPrice: opts.allowCost && d.cost !== "" ? Math.round(Number(d.cost) || 0) : null,
  };
}

// ───────── Báo cho Kho › Tồn kho biết vừa có sản phẩm mới ─────────
// Màn Thêm sản phẩm nằm chồng lên tab Kho (tab vẫn sống bên dưới). Lưu xong, màn ghi tên sản phẩm vào đây rồi
// đóng lại; Tồn kho lấy ra lúc được nhìn lại → tải lại danh sách + báo một dòng. Không có gì chờ thì Tồn kho
// KHÔNG gọi máy chủ khi quay lại (giữ nết cũ của màn).
let addedTitle: string | null = null;

export function markProductAdded(title: string): void {
  addedTitle = title;
}

/** Lấy tên sản phẩm vừa thêm (nếu có) và xóa dấu — mỗi lần thêm chỉ báo một lần. */
export function takeProductAdded(): string | null {
  const t = addedTitle;
  addedTitle = null;
  return t;
}
