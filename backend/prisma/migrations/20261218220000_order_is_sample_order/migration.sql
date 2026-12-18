-- ============================================================
-- 18/12/2026 — ĐƠN "MẪU MIỄN PHÍ" của TikTok: cờ trên đơn để gắn nhãn
-- (docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 6)
--
--   Order.isSampleOrder   TikTok is_sample_order / order_type mẫu (lib/sample-order.ts)
--
-- ADD COLUMN DEFAULT hằng số -> Postgres chỉ sửa metadata, không viết lại bảng; cần khóa ACCESS
-- EXCLUSIVE trên bảng nóng trong chớp mắt -> lấy khóa có lock_timeout + thử lại (cùng khuôn
-- 20261218200000_order_pre_order_ship_by).
-- KHÔNG điền cho đơn cũ ở đây (đơn cũ giữ false; điền bù bằng script hỏi lại sàn, chạy khi được gọi).
-- KHÔNG chỉ mục: cột chỉ để hiện nhãn, không có bộ lọc nào đọc.
-- Sổ cái đơn không đọc cột này (trigger order_ledger_on_order_update có danh sách cột riêng)
-- -> ghi cột này không tính lại sổ, không đổi một con số tài chính nào.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_is_sample_order: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "isSampleOrder" BOOLEAN NOT NULL DEFAULT false;
