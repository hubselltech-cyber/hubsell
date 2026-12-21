-- Mốc nạp lịch sử theo từng gian (lát 3.10 giai đoạn 3, docs/DONG-BO-GIAI-DOAN-3.md mục 10 —
-- anh Trung chốt 21/12/2026 sau lỗi mục 9: gian mới nối thiếu đơn vì lượt nạp 90 ngày bỏ phần cũ
-- của mỗi lát vượt trần trang mà cờ historyBackfillPending vẫn hạ).
-- Cờ đúng / sai đổi thành MỐC: mỗi lượt worker đọc một phần có giới hạn, ghi mốc, lượt sau đọc tiếp.
--   historyTargetAt       — ĐÍCH: mọi đơn tạo từ mốc này về sau phải có trong Hubsell.
--   historyStartedAt      — lúc bắt đầu nạp = MÉP TRÊN cố định của vùng nạp (đơn tạo sau mốc này
--                           do webhook + mốc nước update_time lo).
--   historyCoveredFromAt  — ĐÃ PHỦ: mọi đơn có create_time trong [mốc này, historyStartedAt) đã đọc
--                           trọn. Đọc mới → cũ nên mốc lùi dần; xong phần đơn khi ≤ historyTargetAt.
--   historySettledFromAt  — như trên cho phần phí thật (bản kê / escrow / sao kê), chạy sau phần đơn.
--   historyWindowSec      — bề rộng cửa sổ đọc hiện tại (giây). NULL = mặc định 15 ngày. Hẹp lại một
--                           nửa khi một lượt hết ngân sách trang mà không xác nhận được điểm dừng.
--   nextHistorySyncAt     — hạn lượt nạp kế; NULL = không còn việc nạp lịch sử.
-- Sáu cột NULL, không mặc định: ADD COLUMN NULL không ghi lại dòng. Một chỉ mục để worker nhặt
-- gian đến hạn (bảng Channel cỡ vài nghìn dòng). IF NOT EXISTS để chạy lại êm.
-- Gian đang có KHÔNG đổi hành vi: cả sáu cột NULL = không có việc nạp theo mốc.
-- Đường lui: tắt HISTORY_BACKFILL_MODE (mã đi nhánh cũ) hoặc revert commit — cột thừa vô hại.
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historyTargetAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historyStartedAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historyCoveredFromAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historySettledFromAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historyWindowSec" INTEGER;
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "nextHistorySyncAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "Channel_status_nextHistorySyncAt_idx" ON "Channel"("status", "nextHistorySyncAt");
