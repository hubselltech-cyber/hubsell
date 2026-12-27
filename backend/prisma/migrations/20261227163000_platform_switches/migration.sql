-- ============================================================
-- 27/12/2026 — CÔNG TẮC ĐỔI ĐƯỢC LÚC ĐANG CHẠY
-- (lát S5 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md)
--
-- Vì sao: mọi công tắc hiện là biến môi trường trên Render. Đổi một biến = Render khởi động lại tiến trình (~30 giây,
-- từng kéo theo nghẽn nhiều phút). Đúng lúc cần bóp hoặc tắt một sản phẩm con là lúc web đang yếu nhất — không nên
-- phải khởi động lại nó. Bảng này giữ GIÁ TRỊ ĐÈ cho một số công tắc trong danh sách cho phép
-- (backend/src/lib/runtime-switches.ts); mỗi tiến trình đọc lại 30 giây một lần, không đọc được thì giữ giá trị cũ.
--
-- platform_switches — mỗi công tắc một dòng. Không có dòng = dùng biến môi trường như trước.
--   Đổi:  INSERT INTO "platform_switches" ("key", "value", "note", "updatedBy") VALUES ('PACKING_GATE_MODE', 'on', 'bật cổng', 'trung')
--         ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "note" = EXCLUDED."note",
--                                          "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = CURRENT_TIMESTAMP;
--   Bỏ đè (về lại biến môi trường): DELETE FROM "platform_switches" WHERE "key" = 'PACKING_GATE_MODE';
--
-- Không chứa dữ liệu khách, không chứa bí mật (khóa ngoài danh sách cho phép bị bỏ qua khi đọc).
-- Bảng mới, rỗng → tạo không khóa gì. Chạy lại được.
-- Lùi: DROP TABLE "platform_switches";
-- ============================================================

CREATE TABLE IF NOT EXISTS "platform_switches" (
  "key"       TEXT NOT NULL,
  "value"     TEXT NOT NULL,
  "note"      TEXT,
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "platform_switches_pkey" PRIMARY KEY ("key")
);

-- Bảng mới phải bật RLS (không chính sách nào = chỉ vai của ứng dụng đọc / ghi được).
ALTER TABLE "platform_switches" ENABLE ROW LEVEL SECURITY;
