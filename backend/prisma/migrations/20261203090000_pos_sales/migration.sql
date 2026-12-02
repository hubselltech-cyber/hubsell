-- ============================================================
-- 03/12/2026 — BÁN TẠI QUẦY, lát 1a (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18)
-- Anh Trung 02/12: "Bán tại quầy vào Quản lý kho"; 03/12: "Chốt đề xuất. Em làm cẩn thận nhé."
--
-- Một lần bán tại quầy = MỘT dòng "Order" trên gian OFFLINE riêng của shop (gian "Cửa hàng",
-- cờ "Channel"."isPos"). Đơn đó đi qua Lãi/Lỗ, tờ khai, sổ kho như mọi đơn. Ba thứ mới ở đây:
--
--   · "Channel"."isPos"  — đánh dấu gian quầy. Mỗi chủ shop tối đa MỘT gian (chỉ mục duy nhất một
--                          phần): hai lượt bán đầu tiên chạy cùng lúc không thể tạo hai gian.
--   · pos_sales          — phần đầu hóa đơn quầy, 1–1 với "Order" (orderId): khóa chống bấm đúp
--                          (ownerId + clientSaleId), người bán, tiền khách đưa / thừa, lý do hủy.
--   · pos_payments       — mỗi lần tiền vào / ra một dòng, số CÓ DẤU, chỉ thêm (hủy hóa đơn =
--                          dòng âm). Lát công nợ đọc tiền thu ở đây, KHÔNG đọc "Order".
--
-- Cố ý KHÔNG thêm cột tiền nào vào "Order": đó là bảng nóng nhất, trigger sổ cái theo dõi cột của
-- nó, và mọi màn tài chính đang hiểu actualPayout / isSettled / paymentStatus theo nghĩa của sàn.
--
-- Không khóa ngoài tới "Order" / "Channel" (cùng khuôn stock_vouchers, suppliers): tạo khóa ngoài
-- phải giữ khóa trên bảng đơn lúc deploy (bẫy 30/09/2026). Gian quầy không ngắt / xóa được
-- (routes/channels.ts) nên không có đường nào để lại hóa đơn mồ côi.
-- "Channel" là bảng nhỏ; ADD COLUMN có giá trị mặc định hằng chỉ ghi siêu dữ liệu, không viết lại bảng.
-- Viết kiểu IF NOT EXISTS để chạy lại được.
-- ============================================================

ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "isPos" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS "Channel_userId_pos_key" ON "Channel" ("userId") WHERE "isPos";

CREATE TABLE IF NOT EXISTS "pos_sales" (
  "orderId"       TEXT NOT NULL,
  "ownerId"       TEXT NOT NULL,
  "channelId"     TEXT NOT NULL,
  "clientSaleId"  TEXT NOT NULL,
  "code"          TEXT NOT NULL,
  "cashierId"     TEXT,
  "cashierName"   TEXT,
  "customerId"    TEXT,
  "subtotal"      DECIMAL(14,2) NOT NULL,
  "discount"      DECIMAL(14,2) NOT NULL DEFAULT 0,
  "total"         DECIMAL(14,2) NOT NULL,
  "paidAmount"    DECIMAL(14,2) NOT NULL,
  "debtAmount"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cashTendered"  DECIMAL(14,2) NOT NULL DEFAULT 0,
  "changeDue"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "lineCount"     INTEGER NOT NULL,
  "totalQuantity" INTEGER NOT NULL,
  "note"          TEXT,
  "priceEdits"    JSONB NOT NULL DEFAULT '[]',
  "oversold"      JSONB NOT NULL DEFAULT '[]',
  "cancelledAt"   TIMESTAMP(3),
  "cancelledById" TEXT,
  "cancelReason"  TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pos_sales_pkey" PRIMARY KEY ("orderId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "pos_sales_ownerId_clientSaleId_key" ON "pos_sales" ("ownerId", "clientSaleId");
CREATE INDEX IF NOT EXISTS "pos_sales_ownerId_createdAt_idx" ON "pos_sales" ("ownerId", "createdAt");
CREATE INDEX IF NOT EXISTS "pos_sales_ownerId_cashierId_createdAt_idx" ON "pos_sales" ("ownerId", "cashierId", "createdAt");

CREATE TABLE IF NOT EXISTS "pos_payments" (
  "id"          TEXT NOT NULL,
  "ownerId"     TEXT NOT NULL,
  "channelId"   TEXT NOT NULL,
  "saleOrderId" TEXT,
  "customerId"  TEXT,
  "kind"        TEXT NOT NULL,
  "method"      TEXT NOT NULL,
  "amount"      DECIMAL(14,2) NOT NULL,
  "receivedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "note"        TEXT,
  "createdById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pos_payments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "pos_payments_ownerId_receivedAt_idx" ON "pos_payments" ("ownerId", "receivedAt");
CREATE INDEX IF NOT EXISTS "pos_payments_saleOrderId_idx" ON "pos_payments" ("saleOrderId");

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "pos_sales" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_payments" ENABLE ROW LEVEL SECURITY;
