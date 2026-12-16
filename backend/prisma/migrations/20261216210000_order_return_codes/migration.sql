-- ============================================================
-- 16/12/2026 — MÃ YÊU CẦU TRẢ HÀNG / HOÀN TIỀN CỦA SÀN (lát 1: chỉ lưu)
-- (docs/TIM-MA-YEU-CAU-HOAN-KHAO-SAT.md — anh Trung 16/12/2026: "Duyệt, làm lát 1")
--
--   order_return_codes: mỗi mã một dòng (Shopee return_sn, TikTok return_id, Lazada reverse_order_id)
--   trỏ về MÃ ĐƠN trong cùng gian. Một đơn có thể có nhiều mã (hủy rồi mở lại).
--
-- CỐ Ý không lưu id đơn và không có khóa ngoại tới "Order" (docs mục 11.2): kiểm khóa ngoại phải khóa
-- dòng đơn nên ghi lại cả trang của bảng đơn; lưu mã đơn thì đơn chưa có trên Hubsell vẫn giữ được mã.
-- Khóa chính ("channelId", "code") vừa chống trùng vừa là chỉ mục để tìm.
--
-- KHÓA: bảng mới, không đụng "Order". Khóa ngoại tới "Channel" xin khóa SHARE ROW EXCLUSIVE trong chớp
-- mắt, mà bảng gian bị worker sửa liên tục → lấy khóa có lock_timeout + thử lại, cùng khuôn
-- 20261123160000_order_return_complaint_due.
-- KHÔNG điền cho đơn cũ: lượt đồng bộ yêu cầu hoàn tự ghi cho yêu cầu còn biến động.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Channel" IN SHARE ROW EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'order_return_codes: chưa lấy được khóa Channel (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

CREATE TABLE "order_return_codes" (
  "channelId" TEXT NOT NULL,
  "code"      TEXT NOT NULL,
  "orderCode" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "order_return_codes_pkey" PRIMARY KEY ("channelId", "code"),
  CONSTRAINT "order_return_codes_channelId_fkey" FOREIGN KEY ("channelId")
    REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "order_return_codes" ENABLE ROW LEVEL SECURITY;
