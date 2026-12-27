// ============================================================
// ĐỊA CHỈ API THEO SẢN PHẨM (27/12/2026, lát S8 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
//
// Mọi lượt gọi máy chủ đi qua một hàm chung (lib/api.ts → apiFetch). Các đường của một sản phẩm con (Hubsell Packing:
// /api/pack-videos) có thể đi qua một địa chỉ RIÊNG do máy chủ báo trong `user.features.apiBase` (đăng nhập, /me).
// Hôm nay máy chủ không báo gì → mọi thứ gọi chung một địa chỉ như trước. Ngày Packing tách ra máy riêng, máy chủ đổi
// một công tắc là máy khách đang chạy tự gọi sang địa chỉ mới — không phải phát hành lại.
//
// Máy khách gửi kèm mã đăng nhập tới địa chỉ này, nên KHÔNG tin mù giá trị nhận được: chỉ dùng khi là https và thuộc
// tên miền hubsell.vn (hoặc trùng máy chủ đang dùng). Không đạt thì bỏ qua, gọi địa chỉ chung.
//
// Tệp thuần, không đụng mạng / bộ nhớ máy: để test được. Bản app (hubsell-mobile/src/lib/api-base.ts) có cùng luật — sửa một bên thì sửa cả hai.
// ============================================================

/** Tiền tố đường dẫn của từng sản phẩm con. Khớp máy chủ: backend/src/config/products.ts. */
export const PRODUCT_API_PREFIXES = { packing: ["/api/pack-videos"] } as const;
export type ProductWithApi = keyof typeof PRODUCT_API_PREFIXES;

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);

/** Sản phẩm con mà đường dẫn này thuộc về, hoặc null (đường của Hubsell / phần lõi). */
export function productOfApiPath(path: string): ProductWithApi | null {
  for (const key of Object.keys(PRODUCT_API_PREFIXES) as ProductWithApi[]) {
    if (PRODUCT_API_PREFIXES[key].some((p) => under(path, p))) return key;
  }
  return null;
}

/**
 * Địa chỉ đã chuẩn hóa nếu ĐÁNG TIN, không thì null. Đáng tin = https + tên miền hubsell.vn (hoặc tên miền con), không
 * kèm tài khoản / đường dẫn / tham số; hoặc trùng đúng địa chỉ chung đang dùng (máy dev: http://localhost).
 */
export function trustedApiBase(raw: string | null | undefined, defaultBase: string): string | null {
  const v = (raw ?? "").trim().replace(/\/+$/, "");
  if (!v) return null;
  if (v === defaultBase.replace(/\/+$/, "")) return v;
  const m = /^https:\/\/([a-z0-9.-]+)(:\d+)?$/i.exec(v);
  if (!m) return null;
  const host = m[1].toLowerCase();
  return host === "hubsell.vn" || host.endsWith(".hubsell.vn") ? v : null;
}

/**
 * Địa chỉ gốc cho một lượt gọi. `bases` = địa chỉ riêng của từng sản phẩm (đã qua trustedApiBase). Đường không thuộc sản
 * phẩm con nào, hoặc sản phẩm chưa có địa chỉ riêng → địa chỉ chung.
 */
export function apiBaseForPath(path: string, defaultBase: string, bases: Partial<Record<ProductWithApi, string | null>>): string {
  const product = productOfApiPath(path);
  return (product && bases[product]) || defaultBase;
}
