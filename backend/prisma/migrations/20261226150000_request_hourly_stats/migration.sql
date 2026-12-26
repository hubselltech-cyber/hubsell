-- ============================================================
-- 26/12/2026 — BẢNG ĐIỂM TỐC ĐỘ cho HQ Sức khỏe
-- (lát 0 của docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md — anh Trung 26/12/2026: "Duyệt, làm đi")
--
-- Vì sao: hai con số quyết định "hệ thống có chậm không" (lỗi hết kết nối database, request từ 5 giây)
-- tới nay phải đếm tay từ log Render, và log chỉ giữ 7 ngày. Tiến trình web tự đếm theo giờ rồi mỗi
-- phút cộng dồn vào bảng này (services/request-scoreboard-store.ts); thẻ HQ đọc theo ngày.
--
-- request_hourly_stats — một dòng cho mỗi (giờ, máy web). Mỗi lần deploy là một mã máy mới nên một giờ
--   có thể có vài dòng; thẻ HQ cộng lại. ≈ 24 dòng / ngày / máy, giữ 90 ngày (web tự xóa) ≈ vài nghìn dòng.
--
-- Không chứa dữ liệu khách: chỉ có số đếm.
-- Bảng mới, rỗng → tạo không khóa gì. Chạy lại được.
-- Lùi: DROP TABLE "request_hourly_stats"; (không bảng nào khác trỏ tới).
-- ============================================================

CREATE TABLE IF NOT EXISTS "request_hourly_stats" (
  "bucketStart"     TIMESTAMP(3) NOT NULL,
  "instance"        TEXT NOT NULL,
  "requests"        INTEGER NOT NULL DEFAULT 0,
  "slowRequests"    INTEGER NOT NULL DEFAULT 0,
  "poolTimeouts"    INTEGER NOT NULL DEFAULT 0,
  "webhookRejected" INTEGER NOT NULL DEFAULT 0,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "request_hourly_stats_pkey" PRIMARY KEY ("bucketStart", "instance")
);

-- Bảng mới phải bật RLS (không chính sách nào = chỉ vai của ứng dụng đọc / ghi được).
ALTER TABLE "request_hourly_stats" ENABLE ROW LEVEL SECURITY;
