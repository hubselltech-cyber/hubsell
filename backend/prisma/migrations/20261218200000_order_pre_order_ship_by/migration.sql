-- ============================================================
-- 18/12/2026 — HÀNG ĐẶT TRƯỚC + HẠN GỬI trên đơn (docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9, lát 1)
--
--   Order.shipByAt        hạn sàn bắt shop gửi kiện (Shopee ship_by_date, TikTok rts_sla_time)
--   Order.prepDays        số ngày chuẩn bị hàng sàn ghi trên đơn (Shopee days_to_ship)
--   Order.isPreOrder      đơn có hàng đặt trước (Shopee days_to_ship >= 5; TikTok có dòng PRE_ORDER)
--   OrderItem.isPreOrder  dòng hàng đặt trước (TikTok line_items[].sku_type = PRE_ORDER)
--
-- ADD COLUMN nullable / DEFAULT hằng số -> Postgres chỉ sửa metadata, không viết lại bảng; nhưng cần
-- khóa ACCESS EXCLUSIVE trên bảng nóng trong chớp mắt -> lấy khóa có lock_timeout + thử lại (cùng
-- khuôn 20261123160000_order_return_complaint_due). Lấy khóa HAI bảng một lệnh, thứ tự cố định.
-- KHÔNG điền cho đơn cũ ở đây: đơn còn mở điền bằng scripts/pre-order-backfill-open.ts (hỏi lại sàn),
-- đơn đã gửi không cần.
-- Sổ cái đơn không đọc các cột này (trigger order_ledger_on_order_update có danh sách cột riêng)
-- -> ghi các cột này không tính lại sổ.
--
-- CHƯA có chỉ mục ở đây: chỉ mục cho bộ lọc "Hàng đặt trước" nằm ở migration riêng
-- 20261218210000_order_pre_order_idx, CHƯA commit cho tới khi chỉ mục được dựng tay CONCURRENTLY trên
-- production ngoài giờ cao điểm (CREATE INDEX thường đọc hết "Order" và chặn GHI suốt lúc đọc).
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order", "OrderItem" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_pre_order_ship_by: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Order"
  ADD COLUMN IF NOT EXISTS "shipByAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "prepDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "isPreOrder" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "OrderItem"
  ADD COLUMN IF NOT EXISTS "isPreOrder" BOOLEAN NOT NULL DEFAULT false;
