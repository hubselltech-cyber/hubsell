-- ============================================================
-- 03/12/2026 — CÔNG NỢ KHÁCH HÀNG, lát 2 + phần đầu phiếu của lát 1c
-- (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18.2, 23, 24). Anh Trung 03/12: "Mất công làm thì làm tới lát 2 luôn".
--
--   · customers                  — danh bạ khách của shop + SỐ DƯ NỢ (cập nhật cùng giao dịch với sổ nợ,
--                                  dưới khóa dòng khách). Số điện thoại duy nhất trong một shop khi có nhập.
--   · customer_debt_entries      — SỔ NỢ, chỉ thêm. amount có dấu (dương = tăng nợ). Chứng từ dương
--                                  (bán nợ, nợ đầu kỳ, điều chỉnh tăng) có cột "remaining" = còn nợ.
--                                  Luật bất biến: customers.debtBalance = Σ amount = Σ remaining.
--   · customer_debt_allocations  — một lần giảm nợ (thu / điều chỉnh giảm) trừ vào những chứng từ nào.
--   · pos_sales.customerName / customerPhone — tên khách chụp lúc bán để in lại y nguyên.
--   · pos_settings.storeName / storeAddress / storePhone — đầu phiếu thanh toán.
--
-- Không khóa ngoài (cùng khuôn pos_sales, suppliers). Bảng mới rỗng → tạo không khóa gì; ADD COLUMN
-- cho phép NULL chỉ ghi siêu dữ liệu. Viết kiểu IF NOT EXISTS để chạy lại được.
-- ============================================================

CREATE TABLE IF NOT EXISTS "customers" (
  "id"             TEXT NOT NULL,
  "ownerId"        TEXT NOT NULL,
  "name"           TEXT NOT NULL,
  "phone"          TEXT,
  "note"           TEXT,
  "debtBalance"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "lastActivityAt" TIMESTAMP(3),
  "createdById"    TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "customers_ownerId_phone_key" ON "customers" ("ownerId", "phone");
CREATE INDEX IF NOT EXISTS "customers_ownerId_createdAt_idx" ON "customers" ("ownerId", "createdAt");
-- Danh sách "đang nợ" xếp nợ lớn trước: chỉ mục một phần, chỉ chứa khách còn nợ (thường là số ít).
CREATE INDEX IF NOT EXISTS "customers_owing_idx" ON "customers" ("ownerId", "debtBalance" DESC) WHERE "debtBalance" > 0;

CREATE TABLE IF NOT EXISTS "customer_debt_entries" (
  "id"            TEXT NOT NULL,
  "ownerId"       TEXT NOT NULL,
  "customerId"    TEXT NOT NULL,
  "kind"          TEXT NOT NULL,
  "amount"        DECIMAL(14,2) NOT NULL,
  "remaining"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "balanceAfter"  DECIMAL(14,2) NOT NULL,
  "saleOrderId"   TEXT,
  "method"        TEXT,
  "note"          TEXT,
  "occurredAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "clientRef"     TEXT,
  "voidedAt"      TIMESTAMP(3),
  "voidedById"    TEXT,
  "createdById"   TEXT,
  "createdByName" TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "customer_debt_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "customer_debt_entries_ownerId_clientRef_key" ON "customer_debt_entries" ("ownerId", "clientRef");
CREATE INDEX IF NOT EXISTS "customer_debt_entries_ownerId_customerId_createdAt_idx" ON "customer_debt_entries" ("ownerId", "customerId", "createdAt");
CREATE INDEX IF NOT EXISTS "customer_debt_entries_saleOrderId_idx" ON "customer_debt_entries" ("saleOrderId");

CREATE TABLE IF NOT EXISTS "customer_debt_allocations" (
  "id"            TEXT NOT NULL,
  "ownerId"       TEXT NOT NULL,
  "customerId"    TEXT NOT NULL,
  "creditEntryId" TEXT NOT NULL,
  "docEntryId"    TEXT NOT NULL,
  "amount"        DECIMAL(14,2) NOT NULL,
  "reversedAt"    TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "customer_debt_allocations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "customer_debt_allocations_creditEntryId_idx" ON "customer_debt_allocations" ("creditEntryId");
CREATE INDEX IF NOT EXISTS "customer_debt_allocations_docEntryId_idx" ON "customer_debt_allocations" ("docEntryId");

ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "customerName" TEXT;
ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "customerPhone" TEXT;
-- Lịch sử mua + nợ theo khách (màn Công nợ mở một khách). Chỉ chứa hóa đơn CÓ khách — đa số hóa đơn là khách lẻ.
CREATE INDEX IF NOT EXISTS "pos_sales_customer_idx" ON "pos_sales" ("ownerId", "customerId", "createdAt") WHERE "customerId" IS NOT NULL;
-- Tiền thu nợ theo khách.
CREATE INDEX IF NOT EXISTS "pos_payments_customer_idx" ON "pos_payments" ("ownerId", "customerId", "receivedAt") WHERE "customerId" IS NOT NULL;

ALTER TABLE "pos_settings" ADD COLUMN IF NOT EXISTS "storeName" TEXT;
ALTER TABLE "pos_settings" ADD COLUMN IF NOT EXISTS "storeAddress" TEXT;
ALTER TABLE "pos_settings" ADD COLUMN IF NOT EXISTS "storePhone" TEXT;

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ (vai trò chủ bảng) đọc ghi, khóa công khai không thấy gì.
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_debt_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_debt_allocations" ENABLE ROW LEVEL SECURITY;

-- Dòng tiền thu nợ / hoàn thu nợ trỏ về dòng sổ nợ sinh ra nó (soát chéo hai sổ).
ALTER TABLE "pos_payments" ADD COLUMN IF NOT EXISTS "debtEntryId" TEXT;

-- Chứng từ CÒN NỢ của một khách, cũ trước — câu phân bổ thu nợ đọc đúng chỉ mục này; Báo cáo dòng tiền dùng
-- tiền tố ownerId để cộng "khách còn nợ". Chỉ chứa dòng còn nợ nên luôn nhỏ.
CREATE INDEX IF NOT EXISTS "customer_debt_entries_open_idx" ON "customer_debt_entries" ("ownerId", "customerId", "occurredAt") WHERE "remaining" > 0;
