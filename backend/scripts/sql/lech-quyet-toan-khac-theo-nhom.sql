-- "Lệch quyết toán khác" của MỘT tài khoản bóc theo sàn × đã/chưa quyết toán × có/không tiền về ví.
-- Chỉ đọc. Dán vào Supabase SQL editor, đổi email + khoảng ngày cho khớp màn khách.
-- other = (giá trị SP − doanh thu) − (phí nền tảng + affiliate + thuế + voucher + combo + ship + nạp ví QC + hoàn − trợ giá)
-- Âm = Hubsell đang trừ nhiều hơn số sàn thực trừ ("sàn trả thêm"); dương = sàn giữ thêm.
-- Công thức giống lib/cash-flow-totals.ts computeGrossDeductionsFromTotals (02/12/2026, sổ v5 — có cột comboDiscount).
WITH owner AS (
  SELECT id FROM "User" WHERE lower(email) = lower('<email khach>')
)
SELECT
  l."channelName",
  l."isSettled",
  (l."actualPayout" = 0) AS khong_co_tien_ve_vi,
  count(*)                                   AS so_don,
  round(sum(l."revenueGross"))               AS gia_tri_sp,
  round(sum(l."platformRevenue"))            AS doanh_thu,
  round(sum(l."feeFixedPayment" + l."feeService" + l."feeSellerProtection")) AS phi_nen_tang,
  round(sum(l."feeGmvMax"))                  AS phi_gmv_max_ngoai_thac_nuoc,
  round(sum(l."shippingFeeDiff"))            AS ship,
  round(sum(l."comboDiscount"))              AS combo,
  round(sum(l."platformSubsidy"))            AS tro_gia,
  round(sum(l."refundedAmount"))             AS hoan,
  round(
    sum(l."revenueGross" - l."platformRevenue")
    - sum(l."feeFixedPayment" + l."feeService" + l."feeSellerProtection" + l."feeAffiliate"
          + l."platformTax" + l."sellerVoucher" + l."comboDiscount" + l."shippingFeeDiff" + l."adWalletTopup"
          + l."refundedAmount" - l."platformSubsidy")
  ) AS lech_quyet_toan_khac
FROM order_ledger l
WHERE l."ownerId" IN (SELECT id FROM owner)
  AND l."countsAsRevenue"
  AND l."createdDate" >= current_date - 30   -- đổi cho khớp kỳ khách đang xem
GROUP BY 1, 2, 3
ORDER BY lech_quyet_toan_khac;
