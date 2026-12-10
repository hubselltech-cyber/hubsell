-- ============================================================
-- 11/12/2026 — TÊN CÁC KHOẢN SHOPEE TRỪ TRONG TIỀN ĐƠN mà trước đây không có cột
-- (docs/MOBILE-LAI-LO-DON-HANG.md mục 8 — anh Trung: "Làm lát Shopee")
--
--   Order.campaignFee            Phí chương trình khuyến mãi   (order_income.campaign_fee)
--   Order.deliveryProtectionFee  Phí bảo hiểm giao hàng        (delivery_seller_protection_fee_premium_amount)
--   Order.payPerSaleFee          Phí quảng cáo tính theo đơn   (pay_per_sale, trị tuyệt đối)
--   Order.taxVatWithheld         Thuế GTGT sàn khấu trừ        (withholding_vat_tax)
--   Order.taxPitWithheld         Thuế TNCN sàn khấu trừ        (withholding_pit_tax)
--
-- CHỈ ĐỂ HIỂN THỊ ở bảng Lãi lỗ của một đơn: tiền của các khoản này đã nằm trong actualPayout,
-- công thức lãi / lỗ và thác nước Dòng tiền KHÔNG đọc năm cột này.
--
-- ADD COLUMN có DEFAULT hằng số → Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần khóa
-- ACCESS EXCLUSIVE trên "Order" (bảng nóng) trong chớp mắt → lấy khóa có lock_timeout + thử lại
-- (cùng khuôn 20261123160000_order_return_complaint_due). KHÔNG điền cho đơn cũ: lượt đối soát
-- Shopee của worker (cửa sổ 7 ngày giải ngân) và lượt ước tính tự ghi ở lần hỏi sàn kế tiếp.
-- Sổ cái đơn không đọc năm cột này (trigger order_ledger_on_order_update có danh sách cột riêng)
-- → không tính lại sổ.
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
        RAISE NOTICE 'order_shopee_fee_names: chưa lấy được khóa Order (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "campaignFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "deliveryProtectionFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "payPerSaleFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "taxVatWithheld" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "taxPitWithheld" DECIMAL(12,2) NOT NULL DEFAULT 0;
