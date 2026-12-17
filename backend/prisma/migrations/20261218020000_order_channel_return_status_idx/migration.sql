-- ============================================================
-- 18/12/2026 — CHỈ MỤC "ĐƠN HOÀN CỦA GIAN" trên "Order" (docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.12 (i))
--
--   Order_channelId_returnStatus_idx ("channelId", "returnStatus")
--
-- Vì sao: GET /api/warehouse/returns (Tổng quan trên app gọi lúc mở + mỗi 60 giây; trang Đối soát đơn hoàn trên web)
-- bắn nhiều câu cùng lúc, mỗi câu đọc MỌI đơn của shop qua Order_channelId_idx rồi mới lọc đơn hoàn. Đo production
-- 18/12: 3,35 giây, 9.209 trang, ra 546 dòng; chiếm hết 5 kết nối của web nên webhook của sàn rớt P2028.
-- Phải đi cùng HAI thay đổi mã ở routes/warehouse.ts, thiếu một là chỉ mục nằm không: điều kiện `<> NONE` đổi thành
-- danh sách trạng thái, và lib/value-plan.ts ép kế hoạch theo giá trị thật (kế hoạch chung bỏ chỉ mục này — đo prod
-- cùng câu: 3.478 ms so với 20 ms).
--
-- Chỉ mục ĐẦY ĐỦ, không một phần: Prisma gửi trạng thái bằng tham số nên vị từ của chỉ mục một phần không khớp được ở
-- kế hoạch chung. returnStatus và channelId vốn đã nằm trong chỉ mục khác nên không làm mất ghi HOT thêm chỗ nào.
--
-- Chỉ thêm chỉ mục: không đổi cột, không đụng trigger sổ cái, không ghi dòng nào.
--
-- ⚠️ PROD: CREATE INDEX thường (không CONCURRENTLY) giữ khóa chặn GHI trên "Order" suốt lúc đọc hết bảng.
-- TRƯỚC KHI PUSH phải chạy tay ở Supabase SQL Editor, ngoài giờ cao điểm:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_channelId_returnStatus_idx"
--     ON "Order" ("channelId", "returnStatus");
-- rồi kiểm indisvalid = true. Khi đó lệnh IF NOT EXISTS dưới đây bỏ qua trên prod.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Order" IN SHARE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_channel_return_status_idx: chưa lấy được khóa (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

CREATE INDEX IF NOT EXISTS "Order_channelId_returnStatus_idx"
  ON "Order" ("channelId", "returnStatus");
