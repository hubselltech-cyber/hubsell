// ============================================================
// MỐC "KHÁCH MỚI" của màn chào hai lựa chọn (04/12/2026).
//
// Anh Trung 04/12: "Đối với khách đã dùng rồi thì thôi. Chỉ áp dụng cho khách mới sau thời điểm push."
// → chủ shop đăng ký TỪ mốc này mới thấy màn chọn "Bán trên sàn / Bán tại cửa hàng" và mới theo luật thư nhắc
//   mới (thư nhắc thêm sản phẩm). Chủ shop đăng ký trước mốc giữ nguyên như cũ: màn "Liên kết gian hàng ngay"
//   và thư nhắc nối gian.
//
// Một nguồn cho cả hai nơi dùng: GET /api/auth/me (cờ onboardingChoice cho màn chào) và worker
// onboarding-reminder (chia thư). Mốc là giờ đặt mã trước khi push ngày 04/12, không phải số của bên thứ ba.
// Dời mốc không cần deploy mã: env ONBOARDING_CHOICE_FROM (ISO 8601); giá trị sai thì dùng mốc mặc định.
// ============================================================

const DEFAULT_FROM = new Date("2026-12-04T13:30:00+07:00");

export function onboardingChoiceFrom(): Date {
  const raw = process.env.ONBOARDING_CHOICE_FROM?.trim();
  if (!raw) return DEFAULT_FROM;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? DEFAULT_FROM : d;
}

/** Chủ shop này có thuộc nhóm "khách mới" (thấy màn chọn, theo luật thư mới) không. */
export function seesOnboardingChoice(ownerCreatedAt: Date | null | undefined, from: Date = onboardingChoiceFrom()): boolean {
  return ownerCreatedAt != null && ownerCreatedAt.getTime() >= from.getTime();
}
