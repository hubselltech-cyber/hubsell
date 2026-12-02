-- ============================================================
-- ĐO ẢNH HƯỞNG SỔ v5 (đơn Shopee combo / mua kèm lấy giá trị từ sao kê, 02/12/2026) TỚI BIÊN LÃI QUẢNG CÁO SHOPEE
-- Chạy TRƯỚC khi push (luật ở scripts/sql/ads-margin-impact.sql). Chỉ SELECT, dán vào Supabase SQL Editor khi sổ còn v4.
--
-- v5 đổi gì ở cấp dòng hàng (lib/order-ledger.ts chia theo SL × giá dòng):
--   · đơn combo MỌI dòng giá 0: lineGross vẫn 0 → vẫn đứng ngoài biên lãi (không đổi);
--   · đơn có dòng giá 0 LẪN dòng có giá: actualRevenue của dòng có giá tăng (nhận cả giá trị món combo);
--     doanh thu đơn tăng → rào "giá vốn quà > doanh thu đơn" (suspect) có thể nhả đơn ra.
-- Lãi dòng (profit) không đổi. Mô phỏng: dt dòng mới = dt đơn mới × tỷ trọng lineGross.
-- Kết quả: mỗi chiến dịch Shopee đang chạy một dòng biên cũ / mới; doi2d = số chiến dịch lệch ≥ 2 điểm; sang_am = dương thành âm.
-- ============================================================
WITH
"l" AS (
  SELECT "orderId", "channelId", "itemId", "createdAt", "shippingStatus",
         "lineGross", "costPriceAtSale", "quantity", "actualRevenue", "profit", "feeGmvMax"
  FROM "order_line_ledger"
  WHERE "channelName" = 'SHOPEE'
    AND "createdDate" >= current_date - 31
    AND "createdAt" >= now() - interval '30 days'
    AND "shippingStatus" <> 'CANCELLED'
),
"don" AS (
  SELECT "orderId",
         bool_or("costPriceAtSale" <= 0 AND "lineGross" > 0) AS "thieu",
         COALESCE(sum("costPriceAtSale" * "quantity") FILTER (WHERE "lineGross" = 0), 0) AS "gia_von_qua",
         bool_or("lineGross" = 0) AS "co_dong_0",
         sum("lineGross") AS "tong_line",
         sum("actualRevenue") AS "dt"
  FROM "l"
  GROUP BY "orderId"
),
"moi" AS (
  -- doanh thu đơn theo v5: chỉ đơn có dòng giá 0, không hoàn, có cột sao kê, và giá sao kê > Σ dòng
  SELECT d."orderId", d."thieu", d."gia_von_qua", d."tong_line", d."dt",
         CASE
           WHEN d."co_dong_0" AND o."shopeeOriginalPrice" IS NOT NULL
                AND o."refundedAmount" <= 0 AND o."platformRefundAmount" <= 0
                AND (o."shopeeOriginalPrice" - COALESCE(o."shopeeSellerDiscount", 0)
                     + GREATEST(COALESCE(o."shopeeBundleDiscount", 0), 0)) > g."revenueGross" + 0.5
           THEN d."dt" + (o."shopeeOriginalPrice" - COALESCE(o."shopeeSellerDiscount", 0)) - g."revenueGross"
           ELSE d."dt"
         END AS "dt_moi"
  FROM "don" d
  JOIN "order_ledger" g ON g."orderId" = d."orderId" AND g."createdDate" >= current_date - 31
  JOIN "Order" o ON o."id" = d."orderId"
),
"luat" AS (
  SELECT "orderId", "tong_line", "dt", "dt_moi",
         ("thieu" OR ("gia_von_qua" > "dt" AND "dt" > 0)) AS "loai_cu",
         ("thieu" OR ("gia_von_qua" > "dt_moi" AND "dt_moi" > 0)) AS "loai_moi"
  FROM "moi"
),
"camp" AS (
  SELECT a."id", a."channelId", a."name", unnest(string_to_array(a."itemIds", ',')) AS "item"
  FROM "AdsCampaign" a
  WHERE a."status" = 'ongoing' AND a."itemIds" <> ''
),
"x" AS (
  SELECT m."id", m."name", m."channelId" AS "ch",
         l."actualRevenue" AS "dt_cu",
         CASE WHEN r."tong_line" > 0 THEN r."dt_moi" * l."lineGross" / r."tong_line" ELSE l."actualRevenue" END AS "dt_moi",
         l."profit" - l."feeGmvMax" AS "lai", r."loai_cu", r."loai_moi", (r."dt_moi" <> r."dt") AS "doi"
  FROM "camp" m
  JOIN "l" ON l."itemId" = m."item" AND l."channelId" = m."channelId"
  JOIN "luat" r ON r."orderId" = l."orderId"
  WHERE l."lineGross" > 0
),
"a" AS (
  SELECT "id", min("name") AS "name", min("ch") AS "ch",
         sum("dt_cu") AS "dt_tat_ca",
         sum("dt_cu") FILTER (WHERE NOT "loai_cu") AS "dt_cu",
         sum("lai") FILTER (WHERE NOT "loai_cu") AS "lai_cu",
         sum("dt_moi") FILTER (WHERE NOT "loai_moi") AS "dt_moi",
         sum("lai") FILTER (WHERE NOT "loai_moi") AS "lai_moi",
         count(*) FILTER (WHERE "doi") AS "dong_doi"
  FROM "x"
  GROUP BY "id"
),
"b" AS (
  SELECT *, 100 * "lai_cu" / NULLIF("dt_cu", 0) AS "bien_cu", 100 * "lai_moi" / NULLIF("dt_moi", 0) AS "bien_moi"
  FROM "a"
  WHERE COALESCE("dt_cu", 0) > 0 OR COALESCE("dt_moi", 0) > 0
)
SELECT concat_ws(' | ', 'gian: ' || right(b."ch", 4), 'cd: ' || right(b."id", 5),
       'dt_tr: ' || round(b."dt_tat_ca" / 1e6, 1),
       'bien_cu: ' || COALESCE(round(b."bien_cu", 1)::text, '-'), 'bien_moi: ' || COALESCE(round(b."bien_moi", 1)::text, '-'),
       'dong_doi: ' || b."dong_doi",
       'tong_cd: ' || count(*) OVER (),
       'cd_co_doi: ' || count(*) FILTER (WHERE b."dong_doi" > 0) OVER (),
       'doi2d: ' || count(*) FILTER (WHERE abs(COALESCE(b."bien_moi", 0) - COALESCE(b."bien_cu", 0)) >= 2) OVER (),
       'doi05d: ' || count(*) FILTER (WHERE abs(COALESCE(b."bien_moi", 0) - COALESCE(b."bien_cu", 0)) >= 0.5) OVER (),
       'sang_am: ' || count(*) FILTER (WHERE b."bien_cu" > 0 AND b."bien_moi" <= 0) OVER (),
       'sang_duong: ' || count(*) FILTER (WHERE b."bien_cu" <= 0 AND b."bien_moi" > 0) OVER ()) AS r
FROM "b"
ORDER BY abs(COALESCE(b."bien_moi", 0) - COALESCE(b."bien_cu", 0)) DESC
LIMIT 12;
