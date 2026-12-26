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

/** Tab mở đầu (và duy nhất ngoài Cấu hình) của tài khoản Hubsell Packing. */
export const PACKING_HOME_PATH = "/(admin)/packing";
