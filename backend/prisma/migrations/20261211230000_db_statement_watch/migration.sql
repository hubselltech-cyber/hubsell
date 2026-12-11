-- ============================================================
-- 11/12/2026 — THƯỚC ĐO "CÂU LỆNH ĐỌC ĐĨA NHIỀU NHẤT" cho HQ Sức khỏe
-- (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.3 lát 4.0 — anh Trung 11/12/2026: "Duyệt, làm 4.0")
--
-- Vì sao: thống kê câu lệnh của Postgres (extensions.pg_stat_statements) là số CỘNG DỒN từ 12/10,
-- lẫn cả câu đã sửa. Muốn biết "giờ vừa rồi câu nào đọc đĩa nhiều nhất" phải lấy chênh hai lần
-- chụp — tới nay mỗi sự cố đều đo tay. Worker chụp chênh mỗi giờ (services/db-statement-watch.ts).
--
-- db_statement_baseline — ĐÚNG MỘT DÒNG (id = 1): bộ đếm cộng dồn của lần chụp gần nhất, gói trong
--   một cột JSONB (≈ 5.000 mục × vài số). Ghi đè mỗi giờ. Mốc "lần chụp gần nhất" nằm ở đây chứ
--   không ở RAM worker — worker khởi động lại nhiều lần mỗi ngày theo từng lần deploy.
-- db_statement_samples — phần chênh của MỘT GIỜ, chỉ giữ nhóm đầu (đọc đĩa nhiều nhất + chạy lâu
--   nhất, ≤ 30 dòng / giờ) kèm tổng cả giờ để tính tỷ lệ. Giữ 14 ngày (worker tự xóa) ≈ 10.000 dòng.
--   "shape" = md5 của câu lệnh sau khi gộp danh sách tham số ($1,$2,… → $n): Prisma sinh
--   `IN ($1,…,$k)` mỗi độ dài một mã câu riêng, không gộp thì một câu bị xé thành hàng trăm dòng.
--
-- Không chứa dữ liệu khách: Postgres đã thay mọi hằng số trong câu lệnh bằng $n.
-- Bảng mới, rỗng → tạo không khóa gì. Chạy lại được.
-- Lùi: DROP TABLE "db_statement_samples"; DROP TABLE "db_statement_baseline"; (không bảng nào khác trỏ tới).
-- ============================================================

CREATE TABLE IF NOT EXISTS "db_statement_baseline" (
  "id"       INTEGER NOT NULL,
  "takenAt"  TIMESTAMP(3) NOT NULL,
  "counters" JSONB NOT NULL,

  CONSTRAINT "db_statement_baseline_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "db_statement_baseline_one_row" CHECK ("id" = 1)
);

CREATE TABLE IF NOT EXISTS "db_statement_samples" (
  "id"             TEXT NOT NULL,
  "bucketStart"    TIMESTAMP(3) NOT NULL,
  "windowSec"      INTEGER NOT NULL,
  "shape"          TEXT NOT NULL,
  "sample"         TEXT NOT NULL,
  "calls"          BIGINT NOT NULL,
  "execMs"         DOUBLE PRECISION NOT NULL,
  "readBytes"      BIGINT NOT NULL,
  "rankRead"       INTEGER NOT NULL,
  "rankTime"       INTEGER NOT NULL,
  "totalCalls"     BIGINT NOT NULL,
  "totalExecMs"    DOUBLE PRECISION NOT NULL,
  "totalReadBytes" BIGINT NOT NULL,

  CONSTRAINT "db_statement_samples_pkey" PRIMARY KEY ("id")
);

-- Một giờ mỗi dạng câu một dòng: hai worker cùng chụp không sinh dòng đôi. Cũng là chỉ mục đọc theo giờ + xóa dòng cũ.
CREATE UNIQUE INDEX IF NOT EXISTS "db_statement_samples_bucket_shape_key"
  ON "db_statement_samples" ("bucketStart", "shape");

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "db_statement_baseline" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "db_statement_samples" ENABLE ROW LEVEL SECURITY;
