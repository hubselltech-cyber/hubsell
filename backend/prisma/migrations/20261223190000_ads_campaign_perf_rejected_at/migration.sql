-- Shopee từ chối cả lô hiệu suất khi lẫn MỘT mã chiến dịch không hợp lệ (23/12/2026, docs/ADS-NHIP-CANH-BAO.md mục 16:
-- "has invalid product ads campaign ids" — chiến dịch đã kết thúc rồi bị xóa, hoặc chiến dịch tự động đời cũ). Trước đó
-- một mã như vậy làm mất số của mọi chiến dịch cùng lô, lặp lại ở mọi lượt. perfRejectedAt = lúc sàn từ chối mã này;
-- mã có dấu bị bỏ khỏi lô, hỏi lại sau ADS_PERF_REJECT_RECHECK_DAYS ngày. NULL = bình thường.
-- ADD COLUMN nullable không ghi lại dòng, IF NOT EXISTS để chạy lại êm; cột thừa vô hại (đường lui = revert mã).
ALTER TABLE "AdsCampaign" ADD COLUMN IF NOT EXISTS "perfRejectedAt" TIMESTAMP(3);
