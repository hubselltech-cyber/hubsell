// ============================================================
// HUBSELL PACKING — hằng số cấu hình (26/12/2026). Thiết kế: kho hubsell-packing, docs/LAT-1-THIET-KE.md.
//
// Tài khoản Hubsell Packing = chủ shop bình thường ở gói PACKING (chỉ quay video đóng hàng, không nối gian). Nghiệp vụ
// (tạo gói, gán gói lúc đăng ký, mảnh điều kiện loại khỏi việc tự động) nằm ở services/packing/account.ts.
// ============================================================

/** Mã gói của tài khoản Hubsell Packing — nhận diện tài khoản Packing = gói của chủ shop có mã này. */
export const PACKING_PLAN_CODE = "PACKING";

/**
 * Dòng gói PACKING khi tạo lần đầu (services/packing/account.ts → ensurePackingPlan). Giá bốn kỳ mặc định 0 = không bán theo
 * kỳ; isActive = false: không hiện ở bảng giá, danh sách nâng gói, App Store. Không kỳ hạn là ở THUÊ BAO (currentPeriodEnd
 * trống), không phải ở dòng gói.
 *  · 0 gian sàn: trần gian của gói chặn nối gian ở máy chủ.
 *  · 10 nhân viên: SỐ TỰ CHỌN (em đề nghị ở Q2 của bản thiết kế, anh Trung không đổi 26/12/2026) — nhân viên của tài khoản
 *    Packing là người đóng hàng, chưa có số đo một shop cần bao nhiêu người.
 */
export const PACKING_PLAN_DEFAULTS = {
  name: "Hubsell Packing",
  description: "Chỉ quay video đóng hàng: không nối gian, không phí hằng tháng, trả theo giờ quay.",
  tier: 0,
  maxChannels: 0,
  maxOrdersPerMonth: null,
  maxStaff: 10,
  features: { packingOnly: true },
  isActive: false,
  isDefault: false,
  trialDays: 0,
} as const;

/** Giá trị tham số `product` mà trang đăng ký gửi lên khi khách tới từ trang Hubsell Packing. */
export const PACKING_PRODUCT = "packing";

export function isPackingProduct(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === PACKING_PRODUCT;
}

export function isPackingPlanCode(code: string | null | undefined): boolean {
  return code === PACKING_PLAN_CODE;
}

/**
 * Các trường của gói PACKING mà trang quản trị gói (HQ) KHÔNG được đổi — đổi là hỏng nghĩa của gói:
 *   · maxChannels 0  → tài khoản Packing không nối được gian (đổi thành số khác / để trống = Hubsell miễn phí);
 *   · isActive false → gói không nằm trong bảng gói bán cho khách Hubsell;
 *   · isDefault false → tài khoản Hubsell mới không rơi vào gói này.
 * Tên, mô tả, số nhân viên vẫn sửa được ở HQ. Form HQ gửi đủ mọi trường mỗi lần lưu nên các trường này bị BỎ QUA
 * (không báo lỗi) — sửa tên gói không vì thế mà bị chặn.
 */
export const PACKING_PLAN_LOCKED_FIELDS = ["maxChannels", "isActive", "isDefault"] as const;

/** Bỏ các trường bị khóa khỏi dữ liệu sửa gói gửi từ HQ; gói khác thì trả nguyên. */
export function stripLockedPackingFields(planCode: string, body: Record<string, unknown>): Record<string, unknown> {
  if (!isPackingPlanCode(planCode)) return body;
  const out = { ...body };
  for (const key of PACKING_PLAN_LOCKED_FIELDS) delete out[key];
  return out;
}
