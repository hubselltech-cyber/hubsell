-- ============================================================
-- 02/12/2026 — Sổ cái v5: Shopee đơn có dòng hàng giá 0 (combo / deal mua kèm) lấy "Giá trị đơn hàng"
-- từ sao kê (docs/DONG-TIEN-TONG-GIA-TRI-SAN-PHAM-KHAO-SAT-29-10.md mục 18–19):
--   order_ledger.comboDiscount : tiền combo / mua kèm shop chịu — dòng khấu trừ riêng của thác nước.
--   Trigger đánh bẩn sổ: thêm 3 cột sao kê Shopee (shopeeOriginalPrice / shopeeSellerDiscount /
--     shopeeBundleDiscount) — trước 02/12 chỉ để hiển thị, nay VÀO công thức.
-- "order_ledger" (phân mảnh theo tháng) bị worker ghi liên tục, "Order" bị ghi liên tục → khóa có thử lại
-- như migration 29/10. ADD COLUMN có DEFAULT hằng trên PG 17 chỉ đổi danh mục, không viết lại bảng.
-- ============================================================
DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order" IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE "order_ledger" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_ledger_combo_discount: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "order_ledger" ADD COLUMN IF NOT EXISTS "comboDiscount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Trigger đánh bẩn sổ cái: bản 29/10 + 3 cột sao kê Shopee.
CREATE OR REPLACE TRIGGER "order_ledger_on_order_update"
  AFTER UPDATE ON "Order"
  FOR EACH ROW
  WHEN (
    ROW(OLD."channelId", OLD."orderCode", OLD."createdAt", OLD."totalAmount", OLD."sellerVoucher",
        OLD."fixedFee", OLD."paymentFee", OLD."serviceFee", OLD."sellerProtectionFee", OLD."affiliateFee",
        OLD."shippingFeeQuoted", OLD."shippingFeeActual", OLD."shippingFeeDiff", OLD."platformSubsidy",
        OLD."actualPayout", OLD."taxWithheld", OLD."adWalletTopup", OLD."shipSubsidyPlatform", OLD."shipSubsidyShop",
        OLD."refundedAmount", OLD."platformRefundAmount", OLD."platformReturnStatus", OLD."returnSolution",
        OLD."returnDeliveredAt", OLD."returnStatus", OLD."shippingStatus", OLD."isSettled", OLD."settledAt",
        OLD."deliveredAt", OLD."stockRestoredAt", OLD."packedAt", OLD."itemCount", OLD."tiktokVoucherSeller",
        OLD."shopeeOriginalPrice", OLD."shopeeSellerDiscount", OLD."shopeeBundleDiscount")
    IS DISTINCT FROM
    ROW(NEW."channelId", NEW."orderCode", NEW."createdAt", NEW."totalAmount", NEW."sellerVoucher",
        NEW."fixedFee", NEW."paymentFee", NEW."serviceFee", NEW."sellerProtectionFee", NEW."affiliateFee",
        NEW."shippingFeeQuoted", NEW."shippingFeeActual", NEW."shippingFeeDiff", NEW."platformSubsidy",
        NEW."actualPayout", NEW."taxWithheld", NEW."adWalletTopup", NEW."shipSubsidyPlatform", NEW."shipSubsidyShop",
        NEW."refundedAmount", NEW."platformRefundAmount", NEW."platformReturnStatus", NEW."returnSolution",
        NEW."returnDeliveredAt", NEW."returnStatus", NEW."shippingStatus", NEW."isSettled", NEW."settledAt",
        NEW."deliveredAt", NEW."stockRestoredAt", NEW."packedAt", NEW."itemCount", NEW."tiktokVoucherSeller",
        NEW."shopeeOriginalPrice", NEW."shopeeSellerDiscount", NEW."shopeeBundleDiscount")
  )
  EXECUTE FUNCTION "order_ledger_trg_order"();
