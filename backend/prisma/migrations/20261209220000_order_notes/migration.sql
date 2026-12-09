-- ============================================================
-- 09/12/2026 — GHI CHÚ CỦA ĐƠN DO SÀN TRẢ: lời nhắn người mua + ghi chú người bán
-- (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 5.7 + 10.12 — anh Trung 09/12/2026: "Commit, làm bước 3")
--
--   Order.buyerNote    lời nhắn người mua để lại lúc đặt (Shopee message_to_seller, TikTok
--                      buyer_message, Lazada buyer_note). Sàn trả rỗng thì GIỮ giá trị đang có.
--   Order.sellerNote   ghi chú người bán gõ ở trang quản lý của sàn (Shopee note, TikTok
--                      seller_note). Người bán xóa trên sàn → lượt đồng bộ sau xóa theo.
--
-- Nguồn: chính các lệnh lấy đơn đang gọi — KHÔNG thêm lệnh gọi sàn nào. Dùng cho khối ghi chú
-- trên vận đơn (services/label-print/blocks) và hiện ở bảng đơn.
--
-- ADD COLUMN nullable, không DEFAULT → Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần
-- khóa ACCESS EXCLUSIVE trên "Order" (bảng nóng) trong chớp mắt → lấy khóa có lock_timeout + thử
-- lại (bẫy deadlock lúc deploy Render 30/09/2026) — cùng mẫu 20261126200000_order_return_carrier_returned_at.
--
-- KHÔNG chỉ mục: không lọc, không sắp xếp theo hai cột này.
-- KHÔNG điền cho đơn cũ: ghi chú tự có khi đơn được đồng bộ lần kế (không ghi hàng loạt lên "Order").
-- Sổ cái đơn không đọc hai cột này → không sửa trigger, không tính lại sổ.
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
        RAISE NOTICE 'order_notes: chưa lấy được khóa Order (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "buyerNote" TEXT,
  ADD COLUMN IF NOT EXISTS "sellerNote" TEXT;
