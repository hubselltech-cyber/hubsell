-- ============================================================
-- 27/12/2026 — SỐ ĐẾM CỦA CỔNG CÔNG BẰNG THEO SHOP
-- (lát 2 của docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md — anh Trung 27/12/2026: "Vậy thì làm luôn lát 2")
--
-- Thêm 11 cột số đếm vào request_hourly_stats (bảng điểm tốc độ, lát 0). Cổng chạy bóng ghi vào đây
-- để chọn trần bằng số thật; khi bật thật thì ghi số lượt phải chờ / bị từ chối.
--   gateHeavy                — lượt nặng tới cổng
--   gateOver1..4             — lúc tới, cùng shop đã có từ 1 / 2 / 3 / 4 lượt nặng đang chạy (cộng dồn)
--   gateBusy4 / 6 / 8        — lúc tới, cả tiến trình đã có từ 4 / 6 / 8 lượt nặng đang chạy
--   gateQueued, gateWaitMs, gateRejected — chế độ bật thật: phải xếp hàng, tổng mili giây chờ, bị từ chối
--
-- Bảng chỉ vài trăm dòng; thêm cột có giá trị mặc định là thao tác tức thì, không ghi lại bảng.
-- Bản web cũ ghi theo danh sách cột tường minh nên không bị ảnh hưởng khi cột mới xuất hiện.
-- Chạy lại được. Lùi: ALTER TABLE "request_hourly_stats" DROP COLUMN "gateHeavy", DROP COLUMN ... (11 cột).
-- ============================================================

ALTER TABLE "request_hourly_stats"
  ADD COLUMN IF NOT EXISTS "gateHeavy"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateOver1"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateOver2"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateOver3"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateOver4"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateBusy4"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateBusy6"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateBusy8"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateQueued"   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateWaitMs"   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "gateRejected" INTEGER NOT NULL DEFAULT 0;
