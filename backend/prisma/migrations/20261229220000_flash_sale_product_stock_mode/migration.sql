-- ============================================================
-- Flash Sale tự động (29/12/2026 — docs/FLASH-SALE-TU-DONG.md mục 8c): số lượng theo % tồn
--
-- flash_sale_campaign_products."stockMode": "COUNT" = cột "promoStock" là số cái mỗi phân loại (như trước nay);
-- "PERCENT" = "promoStock" là số % (1–100) của số còn bán được lúc đưa lên sàn, lấy phần nguyên.
-- Bảng NHỎ (mỗi chiến dịch tối đa 10–30 dòng), không phải bảng nóng. Cột có mặc định hằng số → Postgres chỉ sửa
-- metadata, không viết lại bảng; dòng cũ nhận "COUNT" nên hành vi không đổi. Vẫn lấy khóa có lock_timeout + thử
-- lại theo khuôn chung để lượt deploy không bao giờ treo vì một giao dịch lưu chiến dịch đang mở.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "flash_sale_campaign_products" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'flash_sale_product_stock_mode: chưa lấy được khóa flash_sale_campaign_products (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "flash_sale_campaign_products" ADD COLUMN IF NOT EXISTS "stockMode" TEXT NOT NULL DEFAULT 'COUNT';
