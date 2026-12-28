-- ============================================================
-- 28/12/2026 — ĐẾM THÔNG BÁO CHƯA ĐỌC TỪ CHỈ MỤC (docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md lát L3)
--
--   notifications_unread_idx ("ownerId", "category") WHERE "readAt" IS NULL
--
-- Vì sao: số trên chuông = `count(*) WHERE "ownerId" = … AND "readAt" IS NULL`, chạy mỗi lần mở app / mở web. Bảng chỉ
-- có chỉ mục ("ownerId", "createdAt") nên câu này đi MỌI thông báo của chủ shop rồi mở từng dòng để xem đã đọc chưa.
-- Production 28/12/2026, 08h → 15h: 4.351 lượt, 21,5 GB đọc đĩa (6 % cả database). Một nửa số thông báo chưa đọc.
--
-- Hai việc, đi cùng nhau mới đủ:
--   1. Chỉ mục một phần chỉ chứa dòng CHƯA ĐỌC → database đếm từ chỉ mục.
--   2. Autovacuum của riêng bảng này chạy dày hơn (5 % thay cho 20 % số dòng). Postgres chỉ đếm được từ chỉ mục với
--      các trang đã có dấu "all-visible", mà dấu đó do vacuum đặt. Production 28/12: mới 32 % số trang có dấu, vì
--      bảng gần như chỉ thêm dòng nên ngưỡng 20 % mấy tuần mới chạm một lần. Bảng nhỏ (124 MB), vacuum rẻ.
--
-- Chỉ thêm chỉ mục + đổi tham số bảng: không đổi cột, không ghi dòng nào. `ALTER TABLE … SET (…)` không ghi lại bảng.
--
-- ⚠️ Như migration 20261228160000: chỉ dựng chỉ mục khi tệp bảng còn nhỏ (database mới, máy dev, máy test). Trên
-- production worker dựng `CONCURRENTLY` vào giờ vắng — backend/src/services/online-index.ts (ONLINE_INDEXES).
-- ============================================================

ALTER TABLE "notifications" SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_vacuum_insert_scale_factor = 0.05);

DO $$
BEGIN
  IF pg_relation_size('"notifications"'::regclass) < 64 * 1024 * 1024 THEN
    CREATE INDEX IF NOT EXISTS "notifications_unread_idx"
      ON "notifications" ("ownerId", "category") WHERE "readAt" IS NULL;
  ELSE
    RAISE NOTICE 'notifications_unread_idx: bảng lớn — bỏ qua ở migration, worker dựng CONCURRENTLY vào giờ vắng (services/online-index.ts)';
  END IF;
END $$;
