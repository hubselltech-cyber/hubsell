-- ============================================================
-- 28/12/2026 — BA CHỈ MỤC "ĐIỀU KIỆN HIẾM" CHO CHUÔNG CẢNH BÁO trên "Order"
-- (docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md lát L2; câu hỏi ở backend/src/services/ops-alert-order-queries.ts)
--
--   Order_ship_diff_pending_idx    ("channelId", "createdAt")   WHERE "shippingFeeDiff" > 0 AND "shippingDisputeStatus" = 'CHO_KHIEU_NAI'
--   Order_payout_short_pending_idx ("channelId", "createdAt")   WHERE "payoutShortfall" > 0 AND "payoutAuditStatus" = 'CHO_XU_LY'
--   Order_unsettled_delivered_idx  ("channelId", "deliveredAt") WHERE NOT "isSettled" AND "shippingStatus" = 'DELIVERED' AND "returnStatus" = 'NONE'
--
-- Vì sao: ba bộ dò của chuông (chênh phí ship chờ khiếu nại · sàn trả thiếu chờ xử lý · giao xong quá hạn chưa được trả)
-- chạy cho mỗi chủ shop 30 phút một lượt, cả đêm. Mỗi câu đi mọi đơn 30–90 ngày của shop để tìm vài đơn thỏa điều kiện,
-- mà phần lớn shop không có đơn nào. Production 28/12/2026: ~19 GB đọc đĩa trong 08h → 15h, gần một phần tư lượng đọc ban đêm.
-- Chỉ mục một phần chỉ chứa đúng các đơn thỏa điều kiện nên rất nhỏ (theo pg_stats production: 2,4 % đơn có lệch phí ship,
-- gần như không đơn nào bị trả thiếu, khoảng 2–3 % đơn giao xong chưa quyết toán).
-- Đo ở máy 28/12 (shop 30.000 đơn nằm xen trong 450.000): 7.224 → 25 trang · 7.224 → 15 · 23.930 → 866.
--
-- Vị từ PHẢI khớp điều kiện viết thẳng trong ops-alert-order-queries.ts — lệch là bộ lập kế hoạch không dùng chỉ mục.
-- Chỉ thêm chỉ mục: không đổi cột, không đụng trigger sổ cái, không ghi dòng nào.
--
-- ⚠️ Như migration 20261228160000: chỉ dựng khi tệp bảng còn nhỏ (database mới, máy dev, máy test). Trên production worker
-- dựng `CONCURRENTLY` vào giờ vắng, mỗi lượt một cái — backend/src/services/online-index.ts (ONLINE_INDEXES).
-- ============================================================

DO $$
BEGIN
  IF pg_relation_size('"Order"'::regclass) < 64 * 1024 * 1024 THEN
    CREATE INDEX IF NOT EXISTS "Order_ship_diff_pending_idx"
      ON "Order" ("channelId", "createdAt") WHERE "shippingFeeDiff" > 0 AND "shippingDisputeStatus" = 'CHO_KHIEU_NAI';
    CREATE INDEX IF NOT EXISTS "Order_payout_short_pending_idx"
      ON "Order" ("channelId", "createdAt") WHERE "payoutShortfall" > 0 AND "payoutAuditStatus" = 'CHO_XU_LY';
    CREATE INDEX IF NOT EXISTS "Order_unsettled_delivered_idx"
      ON "Order" ("channelId", "deliveredAt") WHERE NOT "isSettled" AND "shippingStatus" = 'DELIVERED' AND "returnStatus" = 'NONE';
  ELSE
    RAISE NOTICE 'ba chỉ mục chuông: bảng "Order" lớn — bỏ qua ở migration, worker dựng CONCURRENTLY vào giờ vắng (services/online-index.ts)';
  END IF;
END $$;
