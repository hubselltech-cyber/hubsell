-- ============================================================
-- 27/12/2026 — ĐƠN COD + GIỜ SÀN THU TIỀN (docs/CASH-FLOW-DESIGN.md mục "Số Shopee THIẾU đơn trả tiền
-- khi nhận hàng đang trên đường", lát 1: lưu dấu + tính bóng, CHƯA hiện ra giao diện)
--
--   Order.isCod                đơn trả tiền khi nhận hàng (Shopee get_order_detail.cod); NULL = chưa đọc lại từ sàn
--   Order.paidAt               giờ sàn thu được tiền người mua (Shopee pay_time); đơn COD chỉ có sau khi giao xong
--   Channel.codInTransit       Σ tiền dự kiến của đơn COD đang trên đường mà sàn chưa thu — tính lúc đồng bộ
--   Channel.codInTransitCount  số đơn của tổng trên
--
-- ADD COLUMN nullable -> Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần khóa ACCESS EXCLUSIVE
-- trên bảng nóng trong chớp mắt -> lấy khóa có lock_timeout + thử lại (cùng khuôn
-- 20261218200000_order_pre_order_ship_by). Lấy khóa HAI bảng một lệnh, thứ tự cố định.
-- KHÔNG điền cho đơn cũ: đơn đang đi nhận dấu khi sàn báo đổi trạng thái (lúc đó đã thu tiền nên không
-- còn thuộc tổng), đơn mới nhận dấu ngay lúc về.
-- KHÔNG có chỉ mục mới: câu tính đi qua chỉ mục cục bộ "order_ledger_open_cash_idx" rồi tra "Order" theo
-- khóa chính.
-- Sổ cái đơn không đọc hai cột này (trigger order_ledger_on_order_update có danh sách cột riêng)
-- -> ghi các cột này không tính lại sổ.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order", "Channel" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_cod_paid_at: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "isCod" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);

ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "codInTransit" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "codInTransitCount" INTEGER;
