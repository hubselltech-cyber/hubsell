-- Tài khoản quảng cáo TikTok ngoại tệ (USD, GBP…) — 21/12/2026, docs/ADS-TIKTOK-TAI-KHOAN-NGOAI-TE-KHAO-SAT.md.
-- Chỉ THÊM cột có mặc định / cho phép NULL (không viết lại bảng) + hai bảng nhỏ. Không đổi số nào đang có.

ALTER TABLE "AdsCampaign" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND';
ALTER TABLE "AdsCampaign" ADD COLUMN "budgetOrig" DECIMAL(14,2);

ALTER TABLE "AdsCampaignDailyPerf" ADD COLUMN "expenseOrig" DECIMAL(14,2);
ALTER TABLE "AdsCampaignDailyPerf" ADD COLUMN "gmvOrig" DECIMAL(14,2);
ALTER TABLE "AdsCampaignDailyPerf" ADD COLUMN "fxRate" DECIMAL(14,4);

ALTER TABLE "tiktok_ads_store_links" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND';

CREATE TABLE "tiktok_ads_fx_configs" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'auto',
    "fixedRate" DECIMAL(14,4),
    "feePct" DECIMAL(4,1) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tiktok_ads_fx_configs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tiktok_ads_fx_configs_channelId_currency_key" ON "tiktok_ads_fx_configs"("channelId", "currency");
ALTER TABLE "tiktok_ads_fx_configs" ADD CONSTRAINT "tiktok_ads_fx_configs_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "fx_rates" (
    "date" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(14,4) NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("date", "currency")
);

-- Bảng mới phải bật RLS (Supabase): chỉ máy chủ đọc ghi.
ALTER TABLE "tiktok_ads_fx_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fx_rates" ENABLE ROW LEVEL SECURITY;
