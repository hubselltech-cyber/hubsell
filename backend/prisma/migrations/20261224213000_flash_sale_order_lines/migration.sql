-- ============================================================
-- Kết quả từng đợt Flash Sale (24/12/2026 — docs/FLASH-SALE-TU-DONG.md mục 7b).
--
-- Chỉ THÊM một bảng mới, không thêm cột / chỉ mục trên "Order", "OrderItem".
-- Bảng THƯA: chỉ dòng đơn mua trong một đợt Flash Sale của Shop mới có dòng ở đây.
--
-- Khóa ngoại trỏ về "Order" cần khóa SHARE ROW EXCLUSIVE trên "Order" (bảng nóng) → lấy khóa ở đầu, có
-- lock_timeout + thử lại (bẫy deadlock lúc deploy Render 30/09/2026). Bảng mới rỗng nên việc kiểm khóa
-- ngoại không quét dòng nào.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order" IN SHARE ROW EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'flash_sale_order_lines: chưa lấy được khóa Order (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

CREATE TABLE "flash_sale_order_lines" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "orderedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_order_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "flash_sale_order_lines_channelId_activityId_idx" ON "flash_sale_order_lines"("channelId", "activityId");
CREATE INDEX "flash_sale_order_lines_orderId_idx" ON "flash_sale_order_lines"("orderId");
ALTER TABLE "flash_sale_order_lines" ADD CONSTRAINT "flash_sale_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "flash_sale_order_lines" ENABLE ROW LEVEL SECURITY;
