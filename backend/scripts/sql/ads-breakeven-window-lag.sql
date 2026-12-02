-- ĐO ĐỘ TRỄ CỦA HÒA VỐN 30 NGÀY (Trợ lý quảng cáo Shopee) — chỉ đọc, chạy ở Supabase SQL Editor (~6,5 giây, 28/11/2026).
-- Câu hỏi: khách đổi giá / hết đợt voucher thì hòa vốn 30 ngày còn mang đơn cũ bao lâu, bao nhiêu chiến dịch dính?
-- Cách đo: với mỗi chiến dịch Shopee đang chạy (ongoing) đang dùng biên lãi RIÊNG (≥ 5 đơn có giá vốn, độ phủ ≥ 90 %),
-- so biên lãi 30 ngày với 7 và 14 ngày gần nhất. "Lật kết luận" = mục tiêu ROAS nằm giữa hai mốc hòa vốn.
-- Giản lược so với mã (ledgerMarginByGroup): không loại đơn quà bất thường, không tự kiểm direct_gmv, 7 / 14 ngày lùi theo giờ.
-- Mốc 20 % (lệch hòa vốn) và 5 % (đổi giá đơn vị) là MẶC ĐỊNH TỰ CHỌN để phân nhóm, không phải số của sàn.
-- ⚠️ Gom dòng hàng TRƯỚC (ln) rồi mới nối chiến dịch: nối thẳng AdsCampaign × order_line_ledger chạy quá 60 giây.
-- Kết quả 28/11/2026: PROGRESS "Phiên 28/11 (2)".

WITH k AS MATERIALIZED (
  SELECT DISTINCT c.id, c."channelId", c."roasTarget" tg, i."itemId"
  FROM "AdsCampaign" c CROSS JOIN LATERAL unnest(string_to_array(c."itemIds", ',')) AS i("itemId")
  WHERE c."status" = 'ongoing' AND c."itemIds" <> '' AND i."itemId" <> ''
), ln AS MATERIALIZED (
  SELECT l."channelId", l."itemId", l."orderId", bool_or(l."missingCostPrice") miss, min(l."createdAt") ca,
         sum(l."actualRevenue") r, sum(l."profit") p, sum(l."quantity") u
  FROM "order_line_ledger" l
  WHERE l."channelName" = 'SHOPEE' AND l."createdDate" >= current_date - 30 AND l."shippingStatus" <> 'CANCELLED'
    AND l."lineGross" > 0 AND l."formulaVersion" = 4 AND l."itemId" IS NOT NULL
  GROUP BY 1, 2, 3
), agg AS MATERIALIZED (
  SELECT k.id, max(k.tg) tg, max(k."channelId") ch,
         count(DISTINCT ln."orderId") FILTER (WHERE NOT miss) o30,
         coalesce(sum(r) FILTER (WHERE NOT miss), 0) r30, coalesce(sum(p) FILTER (WHERE NOT miss), 0) p30,
         coalesce(sum(u) FILTER (WHERE NOT miss), 0) u30, coalesce(sum(r) FILTER (WHERE miss), 0) miss30,
         count(DISTINCT ln."orderId") FILTER (WHERE NOT miss AND ca >= now() - interval '7 days') o7,
         coalesce(sum(r) FILTER (WHERE NOT miss AND ca >= now() - interval '7 days'), 0) r7,
         coalesce(sum(p) FILTER (WHERE NOT miss AND ca >= now() - interval '7 days'), 0) p7,
         coalesce(sum(u) FILTER (WHERE NOT miss AND ca >= now() - interval '7 days'), 0) u7,
         count(DISTINCT ln."orderId") FILTER (WHERE NOT miss AND ca >= now() - interval '14 days') o14,
         coalesce(sum(r) FILTER (WHERE NOT miss AND ca >= now() - interval '14 days'), 0) r14,
         coalesce(sum(p) FILTER (WHERE NOT miss AND ca >= now() - interval '14 days'), 0) p14
  FROM k JOIN ln ON ln."channelId" = k."channelId" AND ln."itemId" = k."itemId"
  GROUP BY k.id
), b AS (
  SELECT *, p30 / nullif(r30, 0) m30, p7 / nullif(r7, 0) m7, p14 / nullif(r14, 0) m14
  FROM agg WHERE o30 >= 5 AND r30 > 0 AND r30 / (r30 + miss30) >= 0.9
)
SELECT (SELECT count(*) FROM agg) AS "chienDichCoDon",
       count(*) AS "dungBienRieng",
       count(DISTINCT ch) AS "gian",
       count(*) FILTER (WHERE o7 >= 5) AS "soDuoc7Ngay",
       count(*) FILTER (WHERE o7 >= 5 AND m30 > 0 AND m7 > 0 AND m30 / m7 BETWEEN 0.9 AND 1.1) AS "lechDuoi10",
       count(*) FILTER (WHERE o7 >= 5 AND m30 > 0 AND m7 > 0 AND m30 / m7 < 0.8) AS "hoaVon7ThapHon20",
       count(*) FILTER (WHERE o7 >= 5 AND m30 > 0 AND m7 > 0 AND m30 / m7 > 1.25) AS "hoaVon7CaoHon25",
       count(*) FILTER (WHERE o7 >= 5 AND m30 > 0 AND m7 > 0 AND (m30 / m7 < 0.8 OR m30 / m7 > 1.25)
                          AND abs((r7 / nullif(u7, 0)) / (r30 / nullif(u30, 0)) - 1) >= 0.05) AS "lechVaGiaDonViDoi5",
       count(*) FILTER (WHERE o7 >= 5 AND tg > 0) AS "coMucTieu",
       count(*) FILTER (WHERE o7 >= 5 AND tg > 0 AND (tg * m30 > 1) <> (tg * m7 > 1)) AS "latKetLuan7",
       count(*) FILTER (WHERE o14 >= 5) AS "soDuoc14Ngay",
       count(*) FILTER (WHERE o14 >= 5 AND m30 > 0 AND m14 > 0 AND m30 / m14 BETWEEN 0.9 AND 1.1) AS "lechDuoi10_14",
       count(*) FILTER (WHERE o14 >= 5 AND tg > 0 AND (tg * m30 > 1) <> (tg * m14 > 1)) AS "latKetLuan14",
       count(*) FILTER (WHERE o7 < 5) AS "khongSoDuoc",
       count(*) FILTER (WHERE o7 = 0) AS "khongDon7Ngay"
FROM b;
