-- ============================================================
-- Tạo flash sale tự động (23/12/2026 — docs/FLASH-SALE-TU-DONG.md) — phần 1 / 3: cột trên "Channel" + sáu bảng mới.
--
-- Chỉ THÊM. Không đổi số nào đang có: cột mới = false nên "Có thể bán" và số đẩy sàn giữ nguyên cho tới
-- khi một gian có chiến dịch Flash Sale.
--
-- ADD COLUMN có mặc định hằng → Postgres chỉ sửa metadata, không viết lại bảng; khóa ngoại của bảng mới
-- trỏ về "Channel" cần khóa trên "Channel". "Channel" là bảng nóng → lấy khóa MỘT lần ở đầu, có
-- lock_timeout + thử lại (bẫy deadlock lúc deploy Render 30/09/2026); lấy đủ khóa từ đầu thì các lệnh sau
-- không phải chờ nữa. Ba bảng nóng ("Channel", "Product", "ChannelProduct") tách BA migration để không
-- giữ khóa bảng này trong lúc chờ khóa bảng kia.
-- ============================================================

DO $$
DECLARE
  attempt INTEGER := 0;
BEGIN
  LOOP
    BEGIN
      SET LOCAL lock_timeout = '5s';
      LOCK TABLE "Channel" IN ACCESS EXCLUSIVE MODE;
      EXIT;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN
        attempt := attempt + 1;
        IF attempt >= 40 THEN
          RAISE;
        END IF;
        RAISE NOTICE 'flash_sale_auto: chưa lấy được khóa Channel (lần %), thử lại sau 3s', attempt;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
  SET LOCAL lock_timeout = 0;
END $$;

ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "reservedStockCounted" BOOLEAN NOT NULL DEFAULT false;

-- [bảng]
CREATE TABLE "flash_sale_channels" (
    "channelId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "feeRate" DECIMAL(5,4),
    "feeRateAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastRunStatus" TEXT,
    "lastRunCreated" INTEGER NOT NULL DEFAULT 0,
    "lastRunSkipped" INTEGER NOT NULL DEFAULT 0,
    "lastRunError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_channels_pkey" PRIMARY KEY ("channelId")
);
CREATE INDEX "flash_sale_channels_nextRunAt_idx" ON "flash_sale_channels"("nextRunAt");
CREATE INDEX "flash_sale_channels_ownerId_idx" ON "flash_sale_channels"("ownerId");
ALTER TABLE "flash_sale_channels" ADD CONSTRAINT "flash_sale_channels_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "flash_sale_campaigns" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slotStartMin" INTEGER NOT NULL,
    "slotEndMin" INTEGER NOT NULL,
    "repeatDaily" BOOLEAN NOT NULL DEFAULT true,
    "runDate" DATE,
    "leadMinutes" INTEGER NOT NULL DEFAULT 10,
    "purchaseLimit" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_campaigns_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "flash_sale_campaigns_channelId_slotStartMin_slotEndMin_key" ON "flash_sale_campaigns"("channelId", "slotStartMin", "slotEndMin");
ALTER TABLE "flash_sale_campaigns" ADD CONSTRAINT "flash_sale_campaigns_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "flash_sale_campaign_products" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "discountMode" TEXT NOT NULL,
    "discountValue" INTEGER NOT NULL,
    "promoStock" INTEGER NOT NULL,
    "allowLoss" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flash_sale_campaign_products_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "flash_sale_campaign_products_campaignId_itemId_key" ON "flash_sale_campaign_products"("campaignId", "itemId");
ALTER TABLE "flash_sale_campaign_products" ADD CONSTRAINT "flash_sale_campaign_products_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "flash_sale_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "flash_sale_campaign_leaves" (
    "id" TEXT NOT NULL,
    "productRowId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "promoPrice" DECIMAL(12,2),
    "promoStock" INTEGER,
    "excluded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "flash_sale_campaign_leaves_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "flash_sale_campaign_leaves_campaignId_externalId_key" ON "flash_sale_campaign_leaves"("campaignId", "externalId");
CREATE INDEX "flash_sale_campaign_leaves_productRowId_idx" ON "flash_sale_campaign_leaves"("productRowId");
ALTER TABLE "flash_sale_campaign_leaves" ADD CONSTRAINT "flash_sale_campaign_leaves_productRowId_fkey" FOREIGN KEY ("productRowId") REFERENCES "flash_sale_campaign_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "flash_sale_sessions" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "campaignId" TEXT,
    "timeslotId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "platformId" TEXT,
    "status" TEXT NOT NULL,
    "productCount" INTEGER NOT NULL DEFAULT 0,
    "leafCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flash_sale_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "flash_sale_sessions_channelId_timeslotId_key" ON "flash_sale_sessions"("channelId", "timeslotId");
CREATE INDEX "flash_sale_sessions_channelId_startAt_idx" ON "flash_sale_sessions"("channelId", "startAt");
CREATE INDEX "flash_sale_sessions_campaignId_startAt_idx" ON "flash_sale_sessions"("campaignId", "startAt");
CREATE INDEX "flash_sale_sessions_status_endAt_idx" ON "flash_sale_sessions"("status", "endAt");
ALTER TABLE "flash_sale_sessions" ADD CONSTRAINT "flash_sale_sessions_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "flash_sale_sessions" ADD CONSTRAINT "flash_sale_sessions_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "flash_sale_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "flash_sale_time_slots" (
    "platform" "ChannelName" NOT NULL,
    "timeslotId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flash_sale_time_slots_pkey" PRIMARY KEY ("platform", "timeslotId")
);
CREATE INDEX "flash_sale_time_slots_platform_startAt_idx" ON "flash_sale_time_slots"("platform", "startAt");

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ đọc ghi.
ALTER TABLE "flash_sale_channels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flash_sale_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flash_sale_campaign_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flash_sale_campaign_leaves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flash_sale_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "flash_sale_time_slots" ENABLE ROW LEVEL SECURITY;
