-- ============================================================
-- 17/12/2026 — Sổ cái: tách voucher GMV Max khỏi phí quảng cáo thu trong đơn (docs/ADS-TIKTOK-GMV-MAX.md mục 18)
--   order_ledger.feeGmvMaxVoucher = cột CON của feeGmvMax. Không cột cũ nào đổi → KHÔNG tăng phiên bản công thức.
-- "order_ledger" bị worker ghi liên tục → khóa có thử lại như migration 02/12. ADD COLUMN có DEFAULT hằng trên
-- PG 17 chỉ đổi danh mục. Bù số cũ KHÔNG nằm ở đây: scripts/ledger-gmv-voucher-backfill.ts chạy sau khi deploy.
-- ============================================================
DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "order_ledger" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_ledger_gmv_voucher: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "order_ledger" ADD COLUMN IF NOT EXISTS "feeGmvMaxVoucher" DECIMAL(14,2) NOT NULL DEFAULT 0;
