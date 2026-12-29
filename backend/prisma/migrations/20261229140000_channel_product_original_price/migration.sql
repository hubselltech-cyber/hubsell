-- ============================================================
-- Flash Sale tự động (29/12/2026 — docs/FLASH-SALE-TU-DONG.md mục 8b): ChannelProduct.originalPrice
--
-- Giá GỐC của phân loại trên sàn khi nó cao hơn giá đang bán. Shopee tính mức giảm tối thiểu của Flash Sale
-- trên giá gốc (đo 29/12/2026 trên gian nhà), còn cột "price" là giá ĐANG BÁN (đã gồm khuyến mãi đang chạy).
-- Cột cho phép NULL, không mặc định → Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần khóa ACCESS
-- EXCLUSIVE trên "ChannelProduct" (bảng nóng) trong chớp mắt → lấy khóa có lock_timeout + thử lại (bẫy deadlock
-- lúc deploy Render 30/09/2026). Không điền bù: lượt đồng bộ sản phẩm có sẵn ghi dần.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "ChannelProduct" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'channel_product_original_price: chưa lấy được khóa ChannelProduct (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "ChannelProduct" ADD COLUMN IF NOT EXISTS "originalPrice" DECIMAL(12,2);
