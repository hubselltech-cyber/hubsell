-- ============================================================
-- 27/12/2026 — BẢNG ĐIỂM THEO NHÓM LƯU LƯỢNG (sản phẩm · lõi · webhook · HQ) cho HQ Sức khỏe
-- (lát S1 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md — anh Trung 27/12/2026: "Làm S1")
--
-- Vì sao: Hubsell Packing chạy chung máy chủ và chung database với Hubsell. Bảng điểm hiện có
-- (request_hourly_stats) chỉ có tổng của cả tiến trình: không trả lời được "sản phẩm nào đang tiêu bao nhiêu".
-- Tiến trình web gắn nhãn nhóm cho từng request theo đường dẫn (config/products.ts), đếm theo giờ rồi mỗi phút
-- cộng dồn vào bảng này (services/request-scoreboard-store.ts); thẻ HQ đọc theo ngày.
--
-- request_group_hourly_stats — một dòng cho mỗi (giờ, máy web, nhóm). Năm nhóm: hubsell, packing, core, webhook, hq.
--   ≈ 120 dòng / ngày / máy, giữ 90 ngày (web tự xóa cùng nhịp với bảng tổng) ≈ dưới 15 nghìn dòng.
--   durationMs là BIGINT: tổng thời gian chạy của mọi request trong một giờ có thể vượt 2,1 tỷ mili giây lúc nghẽn.
--
-- Không chứa dữ liệu khách: chỉ có số đếm.
-- Bảng mới, rỗng → tạo không khóa gì, không đụng bảng nào đang có. Chạy lại được.
-- Lùi: DROP TABLE "request_group_hourly_stats"; (không bảng nào khác trỏ tới).
-- ============================================================

CREATE TABLE IF NOT EXISTS "request_group_hourly_stats" (
  "bucketStart"  TIMESTAMP(3) NOT NULL,
  "instance"     TEXT NOT NULL,
  "trafficGroup" TEXT NOT NULL,
  "requests"     INTEGER NOT NULL DEFAULT 0,
  "slowRequests" INTEGER NOT NULL DEFAULT 0,
  "errors"       INTEGER NOT NULL DEFAULT 0,
  "busy"         INTEGER NOT NULL DEFAULT 0,
  "poolTimeouts" INTEGER NOT NULL DEFAULT 0,
  "durationMs"   BIGINT NOT NULL DEFAULT 0,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "request_group_hourly_stats_pkey" PRIMARY KEY ("bucketStart", "instance", "trafficGroup")
);

-- Bảng mới phải bật RLS (không chính sách nào = chỉ vai của ứng dụng đọc / ghi được).
ALTER TABLE "request_group_hourly_stats" ENABLE ROW LEVEL SECURITY;
