-- ============================================================
-- 07/12/2026 — CHUÔNG GÓI PHÁT TRÙNG (anh Trung: "có mấy khách phàn nàn nhận một lúc nhiều thông báo ra hạn gói")
--
-- subscriptions."expiryNotifiedKey" — khóa của chuông kỳ hạn đã phát gần nhất. services/plan-enforcement.ts
-- đổi cột này CÓ ĐIỀU KIỆN để giành quyền phát: nhiều request / tiến trình cùng tính trạng thái gói một lúc
-- thì chỉ một bên đổi được → một chuông (trước đó mỗi request tự phát, prod 14 ngày: 1.964 dòng trùng / 56 khách).
--
-- Thêm cột cho phép NULL, không mặc định = chỉ sửa siêu dữ liệu, không viết lại bảng. Dòng cũ = NULL = "chưa phát".
-- Không bảng mới → không cần bật RLS thêm. Chạy lại được (IF NOT EXISTS).
--
-- ALTER TABLE cần khóa ACCESS EXCLUSIVE trên "subscriptions" trong tích tắc. Bảng này được đọc ở gần như mọi
-- request, nên KHÔNG để lệnh đứng chờ vô hạn (lệnh đang chờ khóa sẽ chặn luôn mọi lệnh đọc xếp sau nó):
-- chờ tối đa 3 giây, không lấy được thì nhả ra, nghỉ 1 giây rồi thử lại, tối đa 6 lần. Chỉ đụng MỘT bảng
-- nên không thể tự gây deadlock.
-- ============================================================
DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '3s';
      ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "expiryNotifiedKey" TEXT;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 6 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'expiryNotifiedKey: chưa lấy được khóa (lần %), thử lại sau 1s', attempt;
        PERFORM pg_sleep(1);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;
