-- ============================================================
-- Tạo flash sale tự động (23/12/2026 — docs/FLASH-SALE-TU-DONG.md) — phần 3 / 3: ChannelProduct.channelReservedStock
--
-- Phần tồn sàn đang giữ cho khuyến mãi của một phân loại (số SÀN trả). Mặc định 0 = không đổi số nào.
-- ADD COLUMN có mặc định hằng → Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần khóa ACCESS
-- EXCLUSIVE trên "ChannelProduct" (bảng nóng) trong chớp mắt → lấy khóa có lock_timeout + thử lại (bẫy deadlock
-- lúc deploy Render 30/09/2026). Tách migration riêng để không giữ khóa bảng nóng khác trong lúc chờ.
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
        RAISE NOTICE 'flash_sale_channel_product_reserved: chưa lấy được khóa ChannelProduct (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "ChannelProduct" ADD COLUMN IF NOT EXISTS "channelReservedStock" INTEGER NOT NULL DEFAULT 0;
