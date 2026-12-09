-- ============================================================
-- 09/12/2026 — MẪU CHÚ THÍCH TRÊN VẬN ĐƠN, bản mới theo KHỐI
-- (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13 — anh Trung 09/12/2026: "Commit, làm bước 4")
--
-- label_templates — mẫu "in những gì" của một chủ shop. Mỗi shop tối đa MỘT dòng isDefault (mẫu
--   Mặc định, áp cho mọi gian) + vài mẫu riêng gán cho từng gian. "config" = PrintTemplate
--   (services/label-print/template/schema.ts) đã làm sạch. Không khóa ngoài (cùng khuôn pos_settings).
-- Channel."labelTemplateId" — gian dùng mẫu riêng nào; NULL = dùng mẫu Mặc định của shop. Không khóa
--   ngoài: id trỏ tới mẫu đã xóa thì mã coi như NULL (template/resolve.ts); xóa mẫu thì mã gỡ gán
--   trong cùng giao dịch.
--
-- Mẫu CŨ theo sàn (User."labelTemplates", app 1.5.0 → 1.6.1) GIỮ NGUYÊN và vẫn có hiệu lực cho tới
-- khi chủ shop lưu mẫu Mặc định mới — không chuyển dữ liệu hàng loạt, không tự bật cho gian nào.
--
-- Bảng mới, rỗng → tạo không khóa gì. "Channel": thêm cột NULL không DEFAULT = chỉ sửa metadata,
-- lấy khóa có lock_timeout + thử lại như các migration đụng bảng nóng. Chạy lại được.
-- ============================================================

CREATE TABLE IF NOT EXISTS "label_templates" (
  "id"          TEXT NOT NULL,
  "ownerId"     TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "isDefault"   BOOLEAN NOT NULL DEFAULT false,
  "config"      JSONB NOT NULL,
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "label_templates_pkey" PRIMARY KEY ("id")
);

-- Mọi câu đọc đều theo chủ shop.
CREATE INDEX IF NOT EXISTS "label_templates_ownerId_idx" ON "label_templates" ("ownerId");
-- Mỗi shop đúng MỘT mẫu Mặc định — hai lần bấm Lưu cùng lúc không sinh hai dòng.
CREATE UNIQUE INDEX IF NOT EXISTS "label_templates_owner_default_key"
  ON "label_templates" ("ownerId") WHERE "isDefault";

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "label_templates" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Channel" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'label_templates: chưa lấy được khóa Channel (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "labelTemplateId" TEXT;
