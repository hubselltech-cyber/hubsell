-- ============================================================
-- 06/12/2026 — NỢ ĐẦU KỲ NHÀ CUNG CẤP (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 43)
-- Anh Trung 06/12: "khách muốn thêm công nợ nhà cung cấp sẵn… có trước khi dùng phần mềm" → "Duyệt, làm đi".
--
-- stock_vouchers.kind — loại chứng từ: 'STOCK' (phiếu nhập / xuất kho như cũ) | 'OPENING_DEBT' (khoản nợ đầu kỳ
-- nhà cung cấp, không có dòng hàng). Mọi phiếu đang có nhận 'STOCK'.
-- Thêm cột có mặc định HẰNG = chỉ sửa siêu dữ liệu (PostgreSQL 11+), không viết lại bảng, không khóa lâu.
-- Không bảng mới → không cần bật RLS thêm. Chạy lại được.
-- ============================================================

ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'STOCK';
