-- ============================================================
-- 03/12/2026 — BÁN TẠI QUẦY lát 3: TRẢ HÀNG theo hóa đơn gốc + KẾT CA đếm két
-- (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26, 27). Anh Trung 03/12: "tiếp tục làm các lát còn lại cho xong
-- luôn phần này. Chú ý giúp anh làm gọn gàng, mô hình tree và test đầy đủ nhé".
--
--   · pos_returns   — PHIẾU TRẢ HÀNG, chỉ thêm. Một phiếu = một lần khách mang hàng của MỘT hóa đơn quay lại.
--                     goodsValue = debtReduced (trừ nợ còn lại của chính hóa đơn) + refundCash + refundTransfer.
--                     lines = ảnh chụp các dòng trả để in lại y nguyên.
--   · pos_sales.returnedAmount / returnedQuantity — lũy kế đã trả của hóa đơn (lịch sử hiện nhãn, chặn hủy).
--   · pos_shifts    — CA BÁN HÀNG của một người bán: tiền đầu ca, số chốt lúc kết ca, tiền đếm được, chênh lệch.
--                     Mỗi người bán tối đa MỘT ca đang mở (chỉ mục duy nhất một phần).
--
-- Không khóa ngoài (cùng khuôn pos_sales). Bảng mới rỗng → tạo không khóa gì; ADD COLUMN có DEFAULT hằng chỉ ghi
-- siêu dữ liệu (Postgres 11+). Viết kiểu IF NOT EXISTS để chạy lại được.
-- ============================================================

CREATE TABLE IF NOT EXISTS "pos_returns" (
  "id"             TEXT NOT NULL,
  "ownerId"        TEXT NOT NULL,
  "channelId"      TEXT NOT NULL,
  "saleOrderId"    TEXT NOT NULL,
  "code"           TEXT NOT NULL,
  "clientRef"      TEXT NOT NULL,
  "customerId"     TEXT,
  "goodsValue"     DECIMAL(14,2) NOT NULL,
  "debtReduced"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "refundCash"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "refundTransfer" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "totalQuantity"  INTEGER NOT NULL,
  "reason"         TEXT NOT NULL,
  "lines"          JSONB NOT NULL DEFAULT '[]',
  "createdById"    TEXT,
  "createdByName"  TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pos_returns_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "pos_returns_ownerId_clientRef_key" ON "pos_returns" ("ownerId", "clientRef");
CREATE UNIQUE INDEX IF NOT EXISTS "pos_returns_ownerId_code_key" ON "pos_returns" ("ownerId", "code");
CREATE INDEX IF NOT EXISTS "pos_returns_ownerId_createdAt_idx" ON "pos_returns" ("ownerId", "createdAt");
CREATE INDEX IF NOT EXISTS "pos_returns_saleOrderId_idx" ON "pos_returns" ("saleOrderId");

ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "returnedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "returnedQuantity" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "pos_shifts" (
  "id"            TEXT NOT NULL,
  "ownerId"       TEXT NOT NULL,
  "cashierId"     TEXT NOT NULL,
  "cashierName"   TEXT,
  "openedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "openingCash"   DECIMAL(14,2) NOT NULL DEFAULT 0,
  "closedAt"      TIMESTAMP(3),
  "closedById"    TEXT,
  "closedByName"  TEXT,
  "cashIn"        DECIMAL(14,2),
  "cashRefund"    DECIMAL(14,2),
  "transferNet"   DECIMAL(14,2),
  "saleCount"     INTEGER,
  "cashOut"       DECIMAL(14,2),
  "expectedCash"  DECIMAL(14,2),
  "countedCash"   DECIMAL(14,2),
  "difference"    DECIMAL(14,2),
  "note"          TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "pos_shifts_ownerId_openedAt_idx" ON "pos_shifts" ("ownerId", "openedAt");
CREATE INDEX IF NOT EXISTS "pos_shifts_ownerId_cashierId_openedAt_idx" ON "pos_shifts" ("ownerId", "cashierId", "openedAt");
-- Mỗi người bán tối đa MỘT ca đang mở: hai lượt "Bắt đầu ca" cùng lúc thì một lượt bị từ chối ở database.
CREATE UNIQUE INDEX IF NOT EXISTS "pos_shifts_one_open_idx" ON "pos_shifts" ("ownerId", "cashierId") WHERE "closedAt" IS NULL;

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "pos_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_shifts" ENABLE ROW LEVEL SECURITY;
