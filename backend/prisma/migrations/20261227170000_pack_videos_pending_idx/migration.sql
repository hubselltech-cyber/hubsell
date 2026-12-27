-- ============================================================
-- 27/12/2026 — chỉ mục cho pha "lượt tải lên dở dang" của lượt dọn video đóng hàng
-- (lát S7 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md)
--
-- Vì sao: pha này (services/pack-video/retention.ts → sweepStalePending) mỗi lượt dọn tìm các dòng PENDING tạo quá
-- 7 ngày. Chưa có chỉ mục nào khớp điều kiện đó: câu lệnh đọc mọi dòng của mọi mảnh tháng. Hôm nay bảng nhỏ nên không
-- ai thấy; khi Hubsell Packing có khách, sổ video lớn nhanh hơn mọi bảng khác và lượt dọn chạy chung database với Hubsell.
--
-- Chỉ mục MỘT PHẦN: chỉ chứa dòng PENDING (lượt tải chưa xong — luôn là phần rất nhỏ của bảng), nên gần như không tốn
-- chỗ và không làm chậm câu ghi video đã lưu.
--
-- Bảng chia mảnh: lệnh trên bảng cha tự tạo cho từng mảnh, mảnh tháng sinh sau tự có. Bảng còn nhỏ (đo 26/12/2026:
-- vài trăm dòng) nên lệnh chạy tức thì, KHÔNG cần dựng tay trước trên production. Không đổi cột, không đụng "Order".
-- Chạy lại được.
-- Lùi: DROP INDEX "pack_videos_pending_created_idx";
-- ============================================================

CREATE INDEX IF NOT EXISTS "pack_videos_pending_created_idx"
  ON "pack_videos" ("createdAt") WHERE "status" = 'PENDING';
