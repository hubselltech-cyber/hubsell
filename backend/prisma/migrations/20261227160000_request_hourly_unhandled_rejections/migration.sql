-- ============================================================
-- 27/12/2026 — thêm cột đếm "lỗi không ai bắt" vào bảng điểm tốc độ
-- (lát S4 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md)
--
-- Vì sao: một lỗi bất đồng bộ không ai bắt từng làm cả tiến trình web thoát (25/11/2026). Lát S4 đặt lưới cấp tiến
-- trình: lỗi như vậy được ghi log và ĐẾM thay vì làm web thoát. Cột này là con số đó, theo giờ; thẻ HQ Sức khỏe hiện
-- lên khi khác 0 — mỗi lượt là một lỗi lập trình phải sửa, không phải số chấp nhận được.
--
-- Bảng request_hourly_stats nhỏ (24 dòng / ngày / máy). Thêm cột có giá trị mặc định hằng: Postgres chỉ sửa danh
-- mục, không viết lại bảng, khóa trong tích tắc. Chạy lại được.
-- Lùi: ALTER TABLE "request_hourly_stats" DROP COLUMN "unhandledRejections";
-- ============================================================

ALTER TABLE "request_hourly_stats" ADD COLUMN IF NOT EXISTS "unhandledRejections" INTEGER NOT NULL DEFAULT 0;
