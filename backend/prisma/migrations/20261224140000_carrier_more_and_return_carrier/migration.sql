-- ============================================================
-- 24/12/2026 — THÊM 4 HÃNG VẬN CHUYỂN + HÃNG CHIỀU HOÀN
-- (docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 23 — anh Trung 24/12/2026)
--
--   enum "Carrier"          thêm VNPOST, AHAMOVE, BE, XANH_SM — tách khỏi KHAC ("Hãng khác")
--   Order."returnCarrier"   hãng chở kiện khách trả về (thường khác hãng chiều giao)
--
-- ALTER TYPE ... ADD VALUE chỉ thêm dòng vào pg_enum, không đụng bảng nào. Giá trị mới KHÔNG được dùng
-- ngay trong chính migration này (Postgres cấm dùng trong cùng giao dịch) — ở đây chỉ khai kiểu cho cột.
--
-- ADD COLUMN nullable → Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần khóa ACCESS EXCLUSIVE
-- trên "Order" (bảng nóng) trong chớp mắt → lấy khóa có lock_timeout + thử lại (bẫy deadlock lúc deploy
-- Render 30/09/2026).
--
-- KHÔNG điền đơn cũ trong migration (không ghi hàng loạt lên "Order" lúc deploy): chạy tay
-- backend/scripts/carrier-backfill.ts, từng gian một, ngoài giờ bán.
-- Sổ cái đơn không đọc `carrier` / `returnCarrier` → không sửa trigger, không tính lại sổ.
-- Không thêm chỉ mục: bộ lọc đi sau chỉ mục có sẵn Order(channelId, returnStatus).
-- ============================================================

ALTER TYPE "Carrier" ADD VALUE IF NOT EXISTS 'VNPOST' BEFORE 'KHAC';
ALTER TYPE "Carrier" ADD VALUE IF NOT EXISTS 'AHAMOVE' BEFORE 'KHAC';
ALTER TYPE "Carrier" ADD VALUE IF NOT EXISTS 'BE' BEFORE 'KHAC';
ALTER TYPE "Carrier" ADD VALUE IF NOT EXISTS 'XANH_SM' BEFORE 'KHAC';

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
        RAISE NOTICE 'carrier_more_and_return_carrier: chưa lấy được khóa Order (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "returnCarrier" "Carrier";
