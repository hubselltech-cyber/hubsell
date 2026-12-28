-- ============================================================
-- 28/12/2026 — CHỈ MỤC "Ô ĐẾM CỦA MÀN ĐƠN HÀNG" trên "Order" (docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md lát L1)
--
--   Order_list_cells_idx ("channelId", "shippingStatus", "carrier", "shippingCarrierName", "returnStatus",
--                         "isPreOrder", "itemCount", "labelPrintedAt", "packingDoneAt", "cancelRequestedAt")
--
-- Vì sao: câu số đếm của màn Đơn hàng (services/order-list-counts.ts) và nhóm đơn ghim (services/order-list.ts)
-- đi hết đơn của shop và mở TỪNG DÒNG trong bảng. Đơn của mọi shop nằm xen nhau nên shop 60 nghìn đơn chạm 81 %
-- số trang của cả bảng (đo ở máy 28/12/2026: 63.632 trang mỗi câu). Có đủ mười cột này trong chỉ mục thì database
-- trả lời từ chỉ mục: 9.432 trang, trong đó 3.600 là kiểm lại các trang đơn mới còn đang đổi.
-- Mười cột đều là khóa (không INCLUDE) để Postgres nén khóa trùng: ~19 MB cho 900 nghìn đơn.
--
-- Chỉ thêm chỉ mục: không đổi cột, không đụng trigger sổ cái, không ghi dòng nào.
--
-- ⚠️ `CREATE INDEX` thường chặn GHI suốt lúc đọc hết bảng. Vì vậy migration này CHỈ dựng khi bảng còn nhỏ
-- (database mới, máy dev, máy test). Trên production (bảng lớn) nó bỏ qua: worker dựng `CONCURRENTLY` vào khung
-- giờ vắng — backend/src/services/online-index.ts, định nghĩa ở ONLINE_INDEXES (test so hai nơi cho khỏi lệch).
-- "Nhỏ" xét theo CỠ TỆP của bảng (dưới 64 MB), không theo số dòng ước tính: số dòng ước tính là -1 khi bảng vừa
-- được khôi phục mà chưa ANALYZE, còn cỡ tệp thì lúc nào cũng đúng. Production 28/12/2026: 1.204 MB.
-- ============================================================

DO $$
BEGIN
  IF pg_relation_size('"Order"'::regclass) < 64 * 1024 * 1024 THEN
    CREATE INDEX IF NOT EXISTS "Order_list_cells_idx"
      ON "Order" ("channelId", "shippingStatus", "carrier", "shippingCarrierName", "returnStatus", "isPreOrder", "itemCount", "labelPrintedAt", "packingDoneAt", "cancelRequestedAt");
  ELSE
    RAISE NOTICE 'Order_list_cells_idx: bảng "Order" lớn — bỏ qua ở migration, worker dựng CONCURRENTLY vào giờ vắng (services/online-index.ts)';
  END IF;
END $$;
