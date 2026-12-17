-- ============================================================
-- 17/12/2026 — THUẾ GTGT QUẢNG CÁO THEO TỪNG SÀN (docs/TAI-CHINH-VAT-QUANG-CAO.md mục 10)
--
-- Thay công tắc chung ShopTaxSetting.adsVatAsCost bằng công tắc + mức % riêng cho Shopee,
-- TikTok, Lazada. Mức % NULL = theo mức mặc định của ngày tiêu (backend/src/config/ads-vat.ts).
-- Shop đang bật vẫn bật, đang tắt vẫn tắt ở cả ba sàn → không báo cáo nào đổi số.
--
-- Bảng mỗi chủ shop tối đa một dòng (nhỏ) — thêm cột có DEFAULT là tức thì. Cột cũ giữ lại qua
-- lần deploy này (máy chủ bản cũ còn SELECT), gỡ ở migration sau.
-- ============================================================

ALTER TABLE "ShopTaxSetting"
  ADD COLUMN IF NOT EXISTS "adsVatShopeeOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "adsVatShopeeRate" DECIMAL(5,4),
  ADD COLUMN IF NOT EXISTS "adsVatTiktokOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "adsVatTiktokRate" DECIMAL(5,4),
  ADD COLUMN IF NOT EXISTS "adsVatLazadaOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "adsVatLazadaRate" DECIMAL(5,4);

UPDATE "ShopTaxSetting"
SET "adsVatShopeeOn" = false, "adsVatTiktokOn" = false, "adsVatLazadaOn" = false
WHERE "adsVatAsCost" = false;
