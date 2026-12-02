-- ============================================================
-- 02/12/2026 — BẢN KÊ TIKTOK: gọi đúng TÊN phụ phí vận chuyển
-- (docs/DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md mục 9).
--   shipOtherDetail JSONB NULL = từng khóa có số ròng KHÁC 0 của nhóm shipOther,
--     { khóa API: { "charged": sàn thu (≤ 0), "returned": sàn trả lại (≥ 0) } } — số có dấu như sàn ghi.
--   Cột shipOther (tổng) giữ nguyên; bảng tên tiếng Việt ở backend/src/lib/tiktok-ship-surcharge.ts.
-- Bản kê cũ để NULL (không có dòng thô để tách, KHÔNG gọi lại sàn để bù); bản kê đồng bộ sau deploy có chi tiết.
-- Thêm cột nullable không có mặc định = chỉ sửa danh mục, không viết lại bảng, không kích trigger sổ cái.
-- Bảng bị worker ghi liên tục → lấy khóa có thử lại như migration 22/10 + 27/10 + 29/10 + 31/10.
-- ============================================================
DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "tiktok_order_settlements" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'tiktok_settlement_ship_other_detail: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "tiktok_order_settlements" ADD COLUMN IF NOT EXISTS "shipOtherDetail" JSONB;
