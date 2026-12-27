import type { AuthUser } from "./api";

/**
 * HUBSELL PACKING phía web (26/12/2026 — thiết kế: kho hubsell-packing, docs/LAT-1-THIET-KE.md lát con 1C).
 *
 * Tài khoản Hubsell Packing là chủ shop ở gói chỉ quay video đóng hàng: không nối gian, không dùng các trang Hubsell.
 * Máy chủ quyết (cờ `features.packingOnly` trong /api/auth/*, theo gói của chủ shop) và máy chủ cũng là lớp chặn thật
 * (từ chối nối gian, mở gian quầy). Web chỉ HIỂN THỊ theo cờ: menu gọn, không màn mời nối gian, trang khác thì đưa về
 * trang video.
 */
export function isPackingOnly(user: Pick<AuthUser, "features"> | null | undefined): boolean {
  return user?.features?.packingOnly === true;
}

/** Tham số trên đường dẫn trang đăng nhập khi khách tới từ trang Hubsell Packing: /login?product=packing. */
export const PACKING_PRODUCT_PARAM = "product";
export const PACKING_PRODUCT = "packing" as const;

/**
 * Logo vuông của sản phẩm (27/12/2026): tệp gốc + cách xuất ở kho hubsell-packing, thư mục logo/. Bản ở public/ là
 * `xuat/icon-512.png` chép sang; đổi logo thì xuất lại ở đó rồi chép đè, đừng sửa tệp ở public/.
 */
export const HUBSELL_LOGO = { src: "/logo-hubsell.png", size: 417, alt: "Hubsell" } as const;
export const PACKING_LOGO = { src: "/logo-hubsell-packing.png", size: 512, alt: "Hubsell Packing" } as const;

/** Trang đầu tiên của tài khoản Hubsell Packing sau khi đăng nhập. */
export const PACKING_HOME_PATH = "/orders/videos";

/**
 * Những đường dẫn tài khoản Hubsell Packing được ở lại; còn lại khung giao diện đưa về PACKING_HOME_PATH.
 * (Gõ tay đường dẫn trang Hubsell thì máy chủ vẫn trả "chưa có gian hàng" — đây chỉ là để khách không lạc.)
 */
const PACKING_ALLOWED_PREFIXES = ["/orders/videos", "/staff", "/settings/general", "/guide"];

export function isPackingAllowedPath(pathname: string): boolean {
  return PACKING_ALLOWED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Câu đồng ý về video khi một tài khoản trở thành tài khoản chỉ quay video — form Tạo tài khoản Hubsell Packing và hộp
 * "Tôi chỉ cần quay video" dùng CHUNG câu này; máy chủ ghi đồng ý theo nó. App có bản sao (hubsell-mobile/src/lib/
 * packing.ts) và một test so khớp hai bên: đổi chữ ở đây thì đổi cả bên đó.
 */
export const PACKING_VIDEO_CONSENT =
  "Tôi hiểu video quay cả tem vận đơn (tên, số điện thoại, địa chỉ người mua), được lưu ở kho Cloudflare R2 đặt ngoài Việt Nam và tự xóa sau 40 ngày kể từ ngày quay.";
