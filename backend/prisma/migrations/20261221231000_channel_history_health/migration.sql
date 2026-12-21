-- Đo sức khỏe việc nạp lịch sử + phát hiện hổng (lát 3.10b giai đoạn 3,
-- docs/DONG-BO-GIAI-DOAN-3.md mục 10.8 — anh Trung chốt 21/12/2026).
--   historyAdvancedAt    — lần gần nhất MỐC nạp lịch sử lùi được (đặt mốc cũng tính). Gian còn
--                          việc nạp mà mốc đứng yên quá ngưỡng → HQ Sức khỏe báo "đứng mốc".
--   settleUnknownOrders  — số mã đơn có trên bản kê / sao kê / escrow của lượt đối soát THƯỜNG
--                          gần nhất mà Hubsell KHÔNG có đơn. Ba lượt đối soát đã đếm sẵn
--                          (ordersNotFound), trước đây chỉ in nhật ký: chiều 21/12 gian khách
--                          là 58.526 mà không ai thấy. Khác 0 ở gian đã nạp xong = thiếu đơn.
--   settleUnknownAt      — lúc đo con số trên.
-- Chạy BÓNG: chỉ ghi số + hiện HQ, CHƯA tự mở lại mốc. Không thêm lượt gọi sàn nào.
-- Ba cột NULL, không mặc định, không chỉ mục. IF NOT EXISTS để chạy lại êm.
-- Đường lui: revert commit — cột thừa vô hại.
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "historyAdvancedAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "settleUnknownOrders" INTEGER;
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "settleUnknownAt" TIMESTAMP(3);
