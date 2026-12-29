-- ============================================================
-- 29/12/2026 — XIN QUÉT ĐƠN SỚM theo gian (lát 4b, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md mục 13.8)
--
-- Vì sao: màn quét mã tra trượt thì máy chủ web từng đồng bộ lần lượt mọi gian của shop NGAY TRONG request
-- (88–140 giây, 91 % vẫn không ra đơn; mốc nghỉ nằm trong RAM của tiến trình web). Nay máy chủ web chỉ ghi
-- một mốc xin lên gian rồi trả lời ngay; worker order-auto-sync nhặt gian có mốc trước gian thường.
--
--   fastSyncRequestedAt — đang có người chờ; worker đọc xong đơn + yêu cầu hoàn thì đặt lại NULL.
--   fastSyncServedAt    — lần gần nhất worker đáp một lượt xin (căn cứ khoảng cách tối thiểu giữa hai lượt).
--
-- Hai cột NULL, không mặc định: ADD COLUMN không ghi lại dòng, chỉ khóa "Channel" trong tích tắc.
-- Chỉ mục một phần chỉ chứa gian ĐANG có người xin (bình thường là 0 dòng) — worker hỏi mỗi nhịp 20 giây.
-- "Channel" là bảng nhỏ (mỗi gian một dòng) nên dựng thẳng trong migration; không qua ONLINE_INDEXES.
-- Vị từ phải khớp câu nhặt ở workers/order-auto-sync.ts ("fastSyncRequestedAt" IS NOT NULL).
-- IF NOT EXISTS để chạy lại êm. Đường lui: công tắc SCAN_RESCUE=off (cột thừa vô hại).
-- ============================================================
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "fastSyncRequestedAt" TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "fastSyncServedAt"    TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Channel_fastSyncRequestedAt_idx"
  ON "Channel" ("fastSyncRequestedAt") WHERE "fastSyncRequestedAt" IS NOT NULL;
