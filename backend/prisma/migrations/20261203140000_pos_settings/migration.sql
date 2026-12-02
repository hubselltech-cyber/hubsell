-- ============================================================
-- 03/12/2026 — BÁN TẠI QUẦY, lát 1b (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22)
-- Anh Trung 03/12: "Làm lát 1b".
--
-- pos_settings — cài đặt quầy của MỘT chủ shop (mỗi shop một dòng, khóa = ownerId). Lát này chỉ có
-- tài khoản ngân hàng nhận chuyển khoản, để màn bán tự vẽ mã QR chuyển khoản ngay tại máy (chuỗi
-- VietQR dựng ở trình duyệt, không gọi dịch vụ ngoài). Ba cột cùng có hoặc cùng trống.
-- Không khóa ngoài (cùng khuôn pos_sales). Bảng mới, rỗng → tạo không khóa gì. Chạy lại được.
-- ============================================================

CREATE TABLE IF NOT EXISTS "pos_settings" (
  "ownerId"           TEXT NOT NULL,
  "bankBin"           TEXT,
  "bankAccountNumber" TEXT,
  "bankAccountName"   TEXT,
  "updatedById"       TEXT,
  "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pos_settings_pkey" PRIMARY KEY ("ownerId")
);

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "pos_settings" ENABLE ROW LEVEL SECURITY;
