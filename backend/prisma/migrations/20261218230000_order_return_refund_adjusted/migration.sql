-- ============================================================
-- 18/12/2026 — SHOPEE HOÀN TIỀN MỘT PHẦN: dấu của sàn trên đơn để gắn nhãn
-- (docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 7)
--
--   Order.returnRefundAdjusted   Shopee is_refund_amount_adjusted của yêu cầu hoàn sống mới nhất
--                                (get_return_list / get_return_detail); NULL = sàn chưa trả dấu
--
-- ADD COLUMN nullable không DEFAULT -> Postgres chỉ sửa metadata, không viết lại bảng; cần khóa ACCESS
-- EXCLUSIVE trên bảng nóng trong chớp mắt -> lấy khóa có lock_timeout + thử lại (cùng khuôn
-- 20261218200000_order_pre_order_ship_by).
-- KHÔNG điền cho đơn cũ ở đây: lượt quét yêu cầu hoàn của worker tự ghi khi yêu cầu có biến động; đơn cũ
-- hơn thì quét bù theo cửa sổ ngày (POST /api/warehouse/returns/sync?returnsDaysBack=N) khi được gọi.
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
        RAISE NOTICE 'order_return_refund_adjusted: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "returnRefundAdjusted" BOOLEAN;
