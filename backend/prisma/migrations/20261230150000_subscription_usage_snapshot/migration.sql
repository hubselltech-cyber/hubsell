-- SỐ ĐƠN CỦA KỲ ĐẾM GHI TRÊN DÒNG THUÊ BAO (lát B3, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17 — 30/12/2026).
--
-- Trước: mỗi lượt tính trạng thái gói (theo request của khách) tự đếm đơn trên bảng "Order". Giờ worker đếm lại theo
-- vé từng chủ shop rồi ghi kết quả + giờ đếm lên dòng thuê bao; request chỉ đọc dòng này.
-- Đây KHÔNG phải bộ đếm cộng dồn: mỗi lần ghi là kết quả của một lượt ĐẾM LẠI TỪ ĐẦU bằng đúng câu của phiếu phí vượt.
--
-- Bốn cột đều NULL: thêm cột không viết lại bảng (bảng vài trăm dòng). Chỉ mục để worker nhặt dòng tới hạn.
ALTER TABLE "subscriptions"
  ADD COLUMN "usageOrders" INTEGER,
  ADD COLUMN "usageKey" TEXT,
  ADD COLUMN "usageCountedAt" TIMESTAMP(3),
  ADD COLUMN "usageNextCountAt" TIMESTAMP(3);

CREATE INDEX "subscriptions_usageNextCountAt_idx" ON "subscriptions"("usageNextCountAt");
