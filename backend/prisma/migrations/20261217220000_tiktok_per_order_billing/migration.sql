-- ============================================================
-- 17/12/2026 — CHIẾN DỊCH GMV MAX THU PHÍ THEO ĐƠN (mục tiêu "Doanh số thuần", docs/ADS-TIKTOK-GMV-MAX.md mục 17)
--
-- AdsCampaign.perOrderBilling: TikTok trừ phí quảng cáo ngay trong đơn lúc quyết toán, không trừ số dư quảng cáo.
-- AdSpend.inOrderAmount: phần của `amount` thuộc các chiến dịch đó. `amount` GIỮ NGUYÊN số sàn báo.
--
-- Chỉ thêm cột có DEFAULT hằng số (tức thì, không viết lại bảng). Mặc định = chưa nhận diện → mọi báo cáo
-- giữ số cũ cho tới khi lượt đồng bộ quảng cáo nhận ra chiến dịch.
-- ============================================================

ALTER TABLE "AdsCampaign" ADD COLUMN IF NOT EXISTS "perOrderBilling" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AdSpend" ADD COLUMN IF NOT EXISTS "inOrderAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
