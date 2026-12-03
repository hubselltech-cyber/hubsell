// ============================================================
// BÁN TẠI QUẦY — phần thuần của CÀI ĐẶT QUẦY và Ô TÌM HÀNG (03/12/2026, lát 1b,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22). Không đụng database.
// ============================================================

import type { Parsed } from "./pos-totals";

/** Tài khoản ngân hàng nhận chuyển khoản của quầy — đủ để dựng chuỗi VietQR ở trình duyệt. */
export interface PosBank {
  /** Mã BIN 6 số của ngân hàng trong mạng NAPAS (vd 970436). */
  bankBin: string;
  bankAccountNumber: string;
  /** Tên chủ tài khoản — chỉ để hiện dưới mã QR cho khách đối chiếu, không nằm trong chuỗi QR. */
  bankAccountName: string;
}

/**
 * Số tài khoản dài nhất nhận vào. Trường "số tài khoản / số thẻ" trong chuỗi VietQR chuyển khoản dài tối đa
 * 19 ký tự (em nhớ theo đặc tả NAPAS, CHƯA mở lại văn bản gốc) — nhận rộng hơn thì chuỗi QR sai định dạng.
 */
export const POS_BANK_ACCOUNT_MAX = 19;
export const POS_BANK_NAME_MAX = 80;

/**
 * Đọc body của PUT /api/pos/settings/bank. `null` = chủ shop gỡ tài khoản (quầy thôi hiện mã QR).
 * Chỉ kiểm hình dạng: máy chủ không có cách nào biết số tài khoản có thật hay không — tên chủ tài khoản hiện
 * dưới mã QR và trong app ngân hàng của khách mới là chỗ đối chiếu.
 */
export function parsePosBank(body: unknown): Parsed<PosBank | null> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.clear === true) return { ok: true, value: null };
  const bankBin = typeof b.bankBin === "string" ? b.bankBin.trim() : "";
  if (!/^\d{6}$/.test(bankBin)) return { ok: false, error: "Chọn ngân hàng nhận tiền." };
  const bankAccountNumber = typeof b.bankAccountNumber === "string" ? b.bankAccountNumber.replace(/\s+/g, "") : "";
  if (!new RegExp(`^[A-Za-z0-9]{4,${POS_BANK_ACCOUNT_MAX}}$`).test(bankAccountNumber)) {
    return { ok: false, error: `Số tài khoản chỉ gồm chữ và số, dài 4–${POS_BANK_ACCOUNT_MAX} ký tự.` };
  }
  const bankAccountName = typeof b.bankAccountName === "string" ? b.bankAccountName.replace(/\s+/g, " ").trim() : "";
  if (!bankAccountName) return { ok: false, error: "Nhập tên chủ tài khoản để khách đối chiếu khi quét mã." };
  if (bankAccountName.length > POS_BANK_NAME_MAX) {
    return { ok: false, error: `Tên chủ tài khoản tối đa ${POS_BANK_NAME_MAX} ký tự.` };
  }
  return { ok: true, value: { bankBin, bankAccountNumber, bankAccountName } };
}

/** Đầu phiếu thanh toán: tên cửa hàng, địa chỉ, số điện thoại — đều tùy chọn (trống thì phiếu không in dòng đó). */
export interface PosStore {
  name: string | null;
  address: string | null;
  phone: string | null;
}

export const POS_STORE_NAME_MAX = 80;
export const POS_STORE_ADDRESS_MAX = 160;
export const POS_STORE_PHONE_MAX = 30;

/** Đọc body của PUT /api/pos/settings/store. Chữ in lên phiếu giấy hẹp nên có trần độ dài. */
export function parsePosStore(body: unknown): Parsed<PosStore> {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number, label: string): Parsed<string | null> => {
    if (v === undefined || v === null) return { ok: true, value: null };
    if (typeof v !== "string") return { ok: false, error: `${label} phải là chữ.` };
    const s = v.replace(/\s+/g, " ").trim();
    if (s.length > max) return { ok: false, error: `${label} tối đa ${max} ký tự.` };
    return { ok: true, value: s || null };
  };
  const name = text(b.name, POS_STORE_NAME_MAX, "Tên cửa hàng");
  if (!name.ok) return name;
  const address = text(b.address, POS_STORE_ADDRESS_MAX, "Địa chỉ");
  if (!address.ok) return address;
  const phone = text(b.phone, POS_STORE_PHONE_MAX, "Số điện thoại");
  if (!phone.ok) return phone;
  return { ok: true, value: { name: name.value, address: address.value, phone: phone.value } };
}

/** Số từ tối đa của một lượt tìm — mỗi từ thêm một điều kiện ILIKE trên 4 cột; mức tự chọn. */
export const POS_SEARCH_MAX_TOKENS = 5;
export const POS_SEARCH_MAX_LENGTH = 80;

/**
 * Tách ô tìm thành các TỪ: món khớp khi MỌI từ đều nằm trong (mã SKU | mã vạch | tên | phân loại), không cần
 * đúng thứ tự, không phân biệt hoa thường — "thun đen m" ra "Áo thun cotton · Đen, M".
 *
 * CHƯA bỏ dấu tiếng Việt ("ao thun" KHÔNG ra "Áo thun"). Đã thử bỏ dấu ngay trong câu truy vấn bằng
 * translate(lower(cột), …) — đo máy local 03/12/2026, shop thử 44.000 SKU: 1 từ 1.570 ms so với 204 ms của ILIKE,
 * 3 từ 1.495 ms so với 276 ms. Chậm 6–8 lần nên không dùng cho ô tìm gõ từng phím. Muốn bỏ dấu phải có cột tìm
 * kiếm đã chuẩn hóa sẵn + chỉ mục trigram trên bảng Product — đổi schema prod, chờ anh Trung quyết (docs mục 22).
 */
export function posSearchTokens(q: unknown): string[] {
  if (typeof q !== "string") return [];
  return q
    .trim()
    .slice(0, POS_SEARCH_MAX_LENGTH)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, POS_SEARCH_MAX_TOKENS);
}

/** Một từ → mẫu ILIKE "chứa chuỗi", các ký tự đại diện của LIKE được vô hiệu để gõ "50%" tìm đúng chữ "50%". */
export function likeContains(token: string): string {
  return `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Thứ tự phân loại trong hộp chọn
// ─────────────────────────────────────────────────────────────────────────────

/** Cỡ chữ của hàng may mặc, theo đúng thứ tự người bán đọc trên kệ. "2XL" và "XXL" là một cỡ. */
const SIZE_RANK: Record<string, number> = {
  XXS: 1,
  XS: 2,
  S: 3,
  M: 4,
  L: 5,
  XL: 6,
  XXL: 7,
  "2XL": 7,
  XXXL: 8,
  "3XL": 8,
  "4XL": 9,
  "5XL": 10,
  "6XL": 11,
};

const VARIANT_COLLATOR = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });

/** Một phần của tên phân loại ("Đen", "2XL", "Size 29") → khóa so sánh: cỡ chữ đổi ra số thứ tự, còn lại giữ nguyên. */
function variantPartKey(part: string): string {
  const bare = part.replace(/^(size|cỡ|sz)\s*/i, "").toUpperCase();
  const rank = SIZE_RANK[bare];
  // Tiền tố "\u0001" đẩy cỡ chữ lên trước mọi chữ thường và không bao giờ trùng tên thật.
  return rank === undefined ? part : `\u0001${String(rank).padStart(2, "0")}`;
}

/**
 * So sánh hai tên phân loại để xếp hộp chọn ở quầy: từng phần (tách theo " · ", "/", ",", " - ") so kiểu số tự nhiên,
 * riêng cỡ chữ theo thứ tự S < M < L < XL < 2XL… — xếp theo bảng chữ cái thì "2XL, 3XL, L, M, S, XL" và thu ngân
 * phải dò lâu hơn. Chỉ là thứ tự HIỂN THỊ, không đụng dữ liệu.
 */
export function comparePosVariantNames(a: string, b: string): number {
  const split = (s: string) => s.split(/\s*[·/,|]\s*|\s+-\s+/).map((p) => variantPartKey(p.trim()));
  const pa = split(a);
  const pb = split(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = VARIANT_COLLATOR.compare(pa[i] ?? "", pb[i] ?? "");
    if (d !== 0) return d;
  }
  return 0;
}
