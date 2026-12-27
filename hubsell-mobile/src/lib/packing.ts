import type { AuthUser } from "../types/api";

// ============================================================
// HUBSELL PACKING trong app Hubsell (26/12/2026, hubsell-packing/docs/LAT-1-THIET-KE.md lát 1E).
//
// Tài khoản Hubsell Packing = tài khoản CHỈ dùng phần quay video đóng hàng (gói PACKING ở máy chủ, không nối gian).
// Máy chủ báo bằng `features.packingOnly` trong login / me — cho cả chủ lẫn nhân viên của tài khoản đó. App KHÔNG tự
// suy từ gói hay số gian: phiên cũ / máy chủ bản cũ không có trường này → coi là tài khoản Hubsell thường.
//
// Tệp THUẦN (không React, không mạng): `lib/permissions.ts` đọc để đổi thanh tab, màn Cấu hình đọc để giấu mục thừa.
// ============================================================

export function isPackingOnly(user: Pick<AuthUser, "features"> | null | undefined): boolean {
  return user?.features?.packingOnly === true;
}

/**
 * Hubsell của chủ shop này đang ở trạng thái nào (lát 2, 27/12/2026): "none" = tài khoản chỉ quay video, chưa có Hubsell →
 * nút "Mở Hubsell"; "expired" = gói Hubsell hết hạn quá ân hạn, tài khoản tạm về giao diện gọn → lối gia hạn. Máy chủ bản
 * cũ không trả `products` → "none" nếu là tài khoản Packing, "active" nếu không.
 */
export function hubsellStateOf(user: Pick<AuthUser, "features"> | null | undefined): "active" | "expired" | "none" {
  return user?.features?.products?.hubsell ?? (isPackingOnly(user) ? "none" : "active");
}

/** Tab mở đầu (và duy nhất ngoài Cấu hình) của tài khoản Hubsell Packing. */
export const PACKING_HOME_PATH = "/(admin)/packing";

// ============================================================
// CHỌN SẢN PHẨM LÚC TẠO TÀI KHOẢN TRONG APP (27/12/2026).
//
// Trước đó màn Đăng ký của app chỉ tạo tài khoản Hubsell: khách nghe về Hubsell Packing, tải app rồi đăng ký ngay trong
// app thì nhận giao diện Hubsell đầy đủ và lạc. Nay màn Đăng ký hỏi trước "bạn cần gì", rồi gửi `product: "packing"` lên
// POST /api/auth/register — đúng tham số form web đã gửi từ lát 1C (máy chủ không đổi gì).
//
// ⚠️ Chữ ở đây hiện trên màn Đăng ký của app iOS: KHÔNG dùng "dùng thử", "miễn phí", "tặng", "gói", "giá" (điều kiện giữ
// màn Đăng ký sau lần Apple từ chối 3.1.1, xem chú thích đầu src/app/register.tsx). Có test rào.
// ============================================================

export type SignupProduct = "hubsell" | "packing";

/** Giá trị máy chủ nhận ở trường `product` của POST /api/auth/register (backend/src/config/packing.ts). */
export const PACKING_PRODUCT = "packing" as const;

/**
 * Tham số `product` trên đường dẫn màn Đăng ký (/register?product=packing) → sản phẩm chọn sẵn. Không có / lạ → null,
 * tức phải hỏi khách. Expo Router có thể trả mảng khi tham số lặp: lấy phần tử đầu.
 */
export function signupProductFromParam(value: unknown): SignupProduct | null {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v !== "string") return null;
  const key = v.trim().toLowerCase();
  return key === "packing" || key === "hubsell" ? key : null;
}

/** Phần thêm vào thân POST /api/auth/register theo sản phẩm đã chọn. Hubsell: KHÔNG gửi gì (đúng như trước). */
export function signupProductBody(product: SignupProduct): { product?: typeof PACKING_PRODUCT } {
  return product === "packing" ? { product: PACKING_PRODUCT } : {};
}

export interface SignupProductCopy {
  key: SignupProduct;
  /** Tên trên thẻ chọn. */
  title: string;
  /** Một câu nói sản phẩm làm gì. */
  description: string;
  /** Dòng nhỏ dưới tiêu đề "Tạo tài khoản" sau khi đã chọn. */
  formSubtitle: string;
}

/** Hai lựa chọn, theo thứ tự hiện: Hubsell trước (sản phẩm chính). Chữ mô tả do anh Trung đưa 27/12/2026.
 *  ⚠️ "có thể nối gian hàng sau" là lời hứa của lát 2 (nút Mở Hubsell): ngày viết câu này máy chủ CHƯA cho tài khoản Packing nối
 *  gian. Chỉ OTA câu này cùng lúc hoặc sau khi lát 2 lên. */
export const SIGNUP_PRODUCTS: readonly SignupProductCopy[] = [
  {
    key: "hubsell",
    title: "Quản lý bán hàng đa sàn",
    description: "Quản lý đơn hàng, kho, tài chính, quảng cáo, thuế… trên sàn. Có cả quay video đóng hàng. Cần kết nối gian hàng trên sàn.",
    formSubtitle: "Tài khoản chủ shop trên Hubsell",
  },
  {
    key: "packing",
    title: "Chỉ quay video đóng hàng",
    description: "Không cần kết nối gian hàng và có thể nối gian hàng sau.",
    formSubtitle: "Tài khoản Hubsell Packing: chỉ quay video đóng hàng",
  },
];

export function signupProductCopy(product: SignupProduct): SignupProductCopy {
  return SIGNUP_PRODUCTS.find((p) => p.key === product) ?? SIGNUP_PRODUCTS[0];
}

/**
 * Câu thêm vào ô đồng ý khi tạo tài khoản Hubsell Packing. Máy chủ ghi đồng ý về video NGAY lúc đăng ký Packing
 * (attachPackingSignupTx) nên khách phải đọc được đúng câu này trước khi bấm — nguyên văn như form web
 * (frontend/src/app/login/page.tsx). Đổi chữ ở một bên thì đổi cả bên kia.
 */
export const PACKING_SIGNUP_CONSENT =
  "Tôi hiểu video quay cả tem vận đơn (tên, số điện thoại, địa chỉ người mua), được lưu ở kho Cloudflare R2 đặt ngoài Việt Nam và tự xóa sau 40 ngày kể từ ngày quay.";

