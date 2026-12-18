-- 18/12/2026 — chụp bù đơn giá vượt cho các kỳ gói thường mua TRƯỚC 11/11/2026 còn chạy.
--
-- Bối cảnh: anh Trung nâng đơn giá vượt Enterprise 65 → 70 ₫ (sửa ở HQ, cột
-- service_plans.pricePerOrder) và sàn vượt của gói thường theo lên 70 (Scale 59,95 → 70,
-- Business 69,9 → 70). Kỳ đã bán phải giữ đơn giá lúc bán: chứng từ từ 11/11 có chụp
-- package_payments.overageUnitPrice, nhưng kỳ mua trước đó để trống nên câu tính phí vượt
-- (services/plan-overage.ts, CTE "pays") đọc bảng giá HIỆN HÀNH — đổi giá là đổi luôn kỳ cũ.
-- Đo prod 18/12: 4 kỳ Business (4 chủ shop, hết hạn muộn nhất 02/11/2027), không có Scale.
--
-- Chụp đúng công thức cũ: giá 1 tháng ÷ trần, sàn 65 (đơn giá vượt Enterprise trước 18/12 —
-- ghi cứng để migration chạy trước hay sau lúc HQ đổi giá đều ra cùng một số).
-- Chỉ gói thường (minOrdersPerMonth NULL); kỳ Enterprise không ghi số đơn vốn không tính phí vượt.
-- Chỉ ô đang trống + kỳ còn chạy → chạy lại vô hại.
UPDATE "package_payments" pp
SET "overageUnitPrice" = GREATEST(ROUND(sp."priceMonthly" / sp."maxOrdersPerMonth", 2), 65),
    "orderCap" = COALESCE(pp."orderCap", sp."maxOrdersPerMonth")
FROM "service_plans" sp
WHERE sp."code" = pp."planCode"
  AND pp."kind" = 'PLAN'
  AND pp."overageUnitPrice" IS NULL
  AND pp."periodEnd" > now()
  AND sp."minOrdersPerMonth" IS NULL
  AND sp."maxOrdersPerMonth" > 0
  AND sp."priceMonthly" > 0;
