# Vá giá vốn đơn cũ: tốn theo số mã vừa sửa, không theo cỡ shop — THIẾT KẾ

> 25/12/2026. Mục 1–8 là bản thiết kế anh Trung đã duyệt ("Em cứ làm hết đi… code gọn, phù hợp với mô hình lớn, cấu trúc tree sạch sẽ"). **Mục 9 = đã làm + số đo.** Hiện trạng: mã + test xong ở máy, CHƯA commit, CHƯA lên production; lên rồi vẫn chạy cách cũ cho tới khi đặt biến `COST_BACKFILL_MODE`. Nguồn số đo: `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.14 (d) + mục 4 và 9 dưới đây.

## 1. Vấn đề

Mỗi lần khách lưu giá vốn hoặc nối kho, máy chủ chạy ngay "vá giá vốn đơn cũ" (`backend/src/lib/cost-price.ts`). Số đo production (`pg_stat_statements`, từ lần đặt lại gần nhất):

| Câu | Số lượt | Trung bình | Lâu nhất | Dòng đơn sửa được / lượt | Đọc / lượt |
|---|---|---|---|---|---|
| A. `backfillOrderLinesByChannelProducts` (lưu giá vốn theo mã sàn) | 25.219 | 1,35 giây | 56,6 giây | 20,5 | 31.821 trang (249 MB), 16.729 từ đĩa |
| B. `backfillOrderLinesByProducts` (nối kho, sửa giá kho) | 1.387 | 4,6 giây | 32,2 giây | 14,5 | 83.953 trang (656 MB), 67.113 từ đĩa |

Tức là đọc 250–650 MB để sửa trung bình 15–20 dòng đơn. Hậu quả:

- Khách chờ 10–13 giây mỗi lần lưu (shop `…00zhyj` ngày 22/12 lưu 183 lần).
- Ngày 22/12 riêng câu A đọc 309 GB, hơn một phần ba đọc đĩa của database cả ngày → mọi khách khác chậm theo.
- Khách chăm thiết lập (khách mới nối gian, nhập giá vốn từng mã) lại là người gây tải nhiều nhất.

## 2. Vì sao tốn như vậy

Cả hai câu mở đầu bằng:

```sql
WITH lines AS MATERIALIZED (
  SELECT … FROM "Order" o JOIN "OrderItem" oi ON oi."orderId" = o."id"
  WHERE o."channelId" = ANY(<mọi gian của chủ shop>) AND oi."costPriceAtSale" = 0 AND <luật dòng quà>
)
```

= gom MỌI dòng đơn chưa có giá vốn của cả shop, rồi mới khớp với mã vừa sửa. Cả hệ thống có 40,9 % dòng đơn đang `costPriceAtSale = 0` (2,74 triệu dòng); shop mới nối gian thì gần như mọi dòng. Câu B còn dựng thêm `own` = mọi mã sàn có giá riêng của mọi gian, khớp với toàn bộ `lines`.

Cách viết này có lý do lịch sử, không phải cẩu thả: 28/09 và 03/11 Postgres chọn sai kế hoạch khi lọc bằng câu con / `OR` (8 giây → 48,8 giây), nên mã chuyển sang "khoanh đơn theo gian trước". Nó đúng khi khách nhập cả tệp vài nghìn mã một lượt, sai khi khách lưu từng mã.

## 3. Thiết kế đề xuất

### 3.1. Nguyên tắc

- **Không đổi luật nào.** Chỉ đổi cách TÌM dòng ứng viên. Giữ nguyên: chỉ vá dòng đang 0; id trước, mã sau (4 nhánh `linesMatchingSku`); giá gian thắng giá kho; luật dòng quà (`LINE_MAY_TAKE_LEAF_COST`); không đặt lại `productId`.
- **Đi từ mã vừa sửa ra dòng đơn**, bằng hai chỉ mục đã có: `OrderItem_externalId_idx`, `OrderItem_channelSku_idx` (và `OrderItem_productId_idx` cho câu B). Không migration, không chỉ mục mới.
- Vẫn chạy ngay trong lượt lưu: khách lưu xong là số đúng, như hiện nay.

### 3.2. Câu mới (phác)

Từ các mã sàn vừa sửa, mã tự tính trước hai mảng khóa:

- `ids` = `externalId` của các mã sàn;
- `codes` = `channelSku`, `split_part(externalId, '-', 2)`, `'SPE-' || externalId` (bỏ khóa rỗng).

```sql
WITH cand AS MATERIALIZED (
  SELECT … FROM "OrderItem" oi WHERE oi."costPriceAtSale" = 0 AND oi."externalId" = ANY($ids)
  UNION ALL
  SELECT … FROM "OrderItem" oi WHERE oi."costPriceAtSale" = 0 AND oi."externalId" IS NULL AND oi."channelSku" = ANY($codes)
  -- câu B thêm: UNION ALL … WHERE oi."productId" = ANY($productIds)
),
lines AS MATERIALIZED (
  SELECT c.…, o."channelId" FROM cand c JOIN "Order" o ON o."id" = c."orderId"
  WHERE o."channelId" = ANY($channelIds) AND <luật dòng quà>
)
-- phần còn lại GIỮ NGUYÊN: hit = linesMatchingSku(…), UPDATE … WHERE costPriceAtSale = 0
```

`lines` giờ chỉ còn dòng đơn của đúng các mã vừa sửa. Phần `own` của câu B (giá gian thắng) khớp trên `lines` nhỏ này thay vì trên cả shop.

### 3.3. Lưu số lượng lớn: giữ câu cũ

Nhập Excel, "Tìm và áp giá hàng loạt", nối kho cả lô có thể đưa vài nghìn mã một lượt. Với mảng khóa rất lớn Postgres có thể bỏ chỉ mục và quét cả bảng `OrderItem` của mọi shop, tệ hơn hiện nay. Nên:

- Số mã sàn trong một lượt lưu **≤ ngưỡng** → câu mới.
- **> ngưỡng** → câu cũ, không đổi gì (một lượt quét cho cả nghìn mã là hợp lý).

Ngưỡng CHƯA có số. Sẽ lấy từ phép đo ở bước 1 (mục 5): điểm mà kế hoạch chung của Postgres còn chắc chắn đi chỉ mục, và được khóa bằng test kế hoạch chạy. Căn cứ sơ bộ: Postgres ước ~90 dòng mỗi khóa trên bảng 2,74 triệu dòng, nên vài trăm khóa vẫn xa điểm chuyển sang quét cả bảng.

### 3.4. Cố ý KHÔNG làm

- **Không đưa việc vá ra hàng đợi chạy nền.** Số tài chính sẽ trễ sau khi lưu, lại phụ thuộc lát 2 hàng đợi bền (chờ anh gọi), và mỗi lượt chạy vẫn tốn theo cỡ shop.
- **Không thêm cột / chỉ mục trên `OrderItem`** (bảng 1,4 GB, dựng chỉ mục là việc nặng). Nếu sau này nhánh "mã" thành điểm nóng thì mới xét chỉ mục riêng cho dòng chưa có id — hiện chỉ ~46.600 dòng (1,7 %) và giảm dần.
- **Không đụng** lượt vá định kỳ theo gian của worker (`repairZeroCostLinesForChannel`) và nút tính lại cả shop (`backfillOwnerCostPrices`): hai việc đó đúng là phải quét cả gian / cả shop.
- **Không đổi** luật "đơn cũ đóng băng giá vốn", không mở lại hộp áp giá cho đơn cũ.

## 4. Đã kiểm trên production trước khi code (chỉ đọc, chiều 25/12)

- **Kế hoạch chung** (`PREPARE` + `force_generic_plan`, chỉ `EXPLAIN`): câu `cand` đi `Index Scan OrderItem_externalId_idx` + `BitmapAnd(OrderItem_channelSku_idx, externalId IS NULL)`, chi phí ước 5.432.
- **Đo thật** (`EXPLAIN ANALYZE`) với 3 mã sàn TikTok của shop `…00zhyj`: chạm **210 trang (1,6 MB)**, tìm thấy 84 dòng đơn của 3 mã đó (đều đã có giá vốn). So với 31.821 trang / lượt của câu A hiện nay: ít hơn khoảng 150 lần.
- Chưa đo: câu B viết mới; phần `UPDATE`; mã bán chạy nhất hệ thống (một mã chiếm 0,63 % số dòng, ~17.000 dòng — ca xấu nhất của câu mới, vẫn nhỏ hơn quét cả shop); thời gian các bước khác trong cùng lượt lưu (`liftShopCostToEmptyWarehouseIn`, `followWarehouseCostIn`, `checkGiftCost`).

## 5. Các bước làm (mỗi bước dừng lại báo anh)

1. **Đo + dựng test trên DB dev.** Thêm ca "shop 300 nghìn dòng đơn, lưu 1 mã / 50 mã / 2.000 mã" vào `scripts/plan-fence.ts` (đo cả kế hoạch chung), tìm ngưỡng của 3.3. Test tương đương: cùng dữ liệu, câu cũ và câu mới phải vá ĐÚNG cùng tập (dòng, giá) — phủ 4 nhánh khớp, dòng quà, giá gian thắng giá kho, mã trùng giữa hai shop, lá `DELISTED` + `ACTIVE` trùng id. Các tệp test giá vốn hiện có (`cost-per-shop-db`, `cost-gift-rule-db`, `cost-from-warehouse-db`, `cost-import-apply-db`…) phải xanh nguyên.
2. **Chạy bóng trên production.** Cờ `COST_BACKFILL_MODE=shadow`: vẫn vá bằng câu cũ, nhưng trước đó tính tập dòng theo câu mới (chỉ đọc, ~vài trăm trang) và ghi log khớp / lệch. Chạy vài ngày, đủ các loại lưu (một mã, nối kho, sửa giá kho).
3. **Bật** (`COST_BACKFILL_MODE=keyed`) khi 0 lượt lệch. Đường lui: xóa biến, về câu cũ ngay, không cần deploy lại mã.
4. **Nghiệm thu** theo mục 7, rồi gỡ cờ bóng.

Deploy backend ở giờ vắng (tối / đêm), không giữa giờ bán.

## 6. Rủi ro và điều chưa biết

- **Lệch tập dòng** giữa câu cũ và câu mới (sai là sai số lãi lỗ): chặn bằng test tương đương + chạy bóng trước khi bật.
- **Postgres đổi kế hoạch** khi mảng khóa lớn: chặn bằng ngưỡng 3.3 + hàng rào kế hoạch chạy.
- **Mã người bán trùng giữa nhiều shop** (nhánh "mã" của dòng chưa có id): câu mới sẽ chạm cả dòng của shop khác có cùng mã rồi mới lọc theo gian. Hôm nay nhỏ (1,7 % số dòng), ở 50.000 khách phải đo lại.
- **Chưa biết** sau khi sửa câu vá thì một lượt lưu còn bao nhiêu giây (các bước khác trong lượt lưu chưa đo).
- **Không giải quyết:** màn Quảng cáo Shopee của gian 4.833 chiến dịch, quét mã tra đơn 64 giây, câu số đơn theo hãng — việc riêng, mục 10.14.

## 7. Nghiệm thu (đo được)

| Chỉ số | Hôm nay | Đích |
|---|---|---|
| Trang đọc / lượt của câu vá khi lưu ít mã (`pg_stat_statements`) | 31.821 (A) · 83.953 (B) | dưới 2.000 |
| Request `update-cost`, `link-batch` ≥ 5 giây mỗi ngày (log `[Đo request]`) | 45–257 · 32–64 | gần 0 |
| Đọc đĩa mỗi ngày của hai câu vá (`db_statement_samples`) | 50–309 GB · 53–81 GB | dưới 10 GB |
| Số (dòng, giá) vá được so với câu cũ, lúc chạy bóng | — | lệch 0 |

## 8. Chờ anh chốt

1. Đồng ý hướng "đi từ mã ra dòng đơn, giữ nguyên luật, lưu lớn giữ câu cũ"?
2. Đồng ý trình tự 4 bước, trong đó có vài ngày chạy bóng trước khi bật?

## 9. Đã làm (25/12/2026, phiên 16:36 → ~18:00) — LIVE `edd98a8d` 23:07 25/12, CHẠY BÓNG từ 23:17 25/12 (mục 9.7 + 9.8), kế hoạch chạy thật tối 28/12 (mục 9.9)

### 9.1. Mã

Chỉ ba tệp:

| Tệp | Thay đổi |
|---|---|
| `backend/src/lib/cost-price.ts` | Hai câu vá gộp về MỘT khuôn `backfillSql` (`lines` + `priced` → `hit` → ghi); `zeroLinesByScan` (cách cũ) và `zeroLinesByKeys` (cách mới) chỉ khác ở chỗ lấy `lines`; công tắc `COST_BACKFILL_MODE`; chạy bóng |
| `backend/src/integrations/__tests__/cost-backfill-keyed-db.test.ts` | Test mới, 9 ca |
| `backend/scripts/plan-fence.ts` | Thêm shop "đang nhập giá vốn" + 5 mục đo + điều kiện "không quét tuần tự" |

Không migration, không chỉ mục mới, không tệp nguồn mới, không đổi chỗ gọi nào (`routes/finance.ts`, `routes/mappings.ts`, `routes/products.ts`, `product-group-edit.ts`, `cost-import-apply.ts` giữ nguyên).

Công tắc `COST_BACKFILL_MODE` (web; đọc lúc gọi):

| Giá trị | Ghi bằng | Ghi chú |
|---|---|---|
| (trống) | cách quét | mặc định sau deploy |
| `shadow` | cách quét | kèm tính thử theo khóa (chỉ đọc), log `[Vá giá vốn bóng] KHỚP / LỆCH …` |
| `keyed` | theo khóa | lượt lưu quá 200 mã sàn vẫn quét |

### 9.2. Bốn điểm khác bản thiết kế (mục 3), do phép đo buộc phải đổi

1. **Ngưỡng = 200 mã sàn** (`KEYED_MAX_LEAVES`). Căn cứ: `EXPLAIN` trên production với 200 / 600 / 1.500 / 4.000 khóa — Postgres còn đi chỉ mục tới ~4.000 khóa (chi phí ước 35 / 93 / 175 / 212 nghìn; quét cả bảng ~206 nghìn). 200 cách điểm đó 20 lần.
2. **Tra đơn theo khóa chính cho từng dòng** (`JOIN LATERAL … OFFSET 0`). Để Postgres tự chọn thì kế hoạch chung băm mọi đơn của gian: lại thành tốn theo cỡ shop.
3. **Các lá cấp giá dựng sẵn một lần** (CTE `priced`, `owned`) thay cho câu con chép vào từng nhánh khớp. Khi `lines` ít dòng, Postgres chạy lại câu con cho từng dòng đơn: 13.200 / 17.758 trang của lượt lưu 200 mã nằm ở đó. Đổi này áp cho CẢ cách quét.
4. **Khóa rỗng không bỏ** (mục 3.2 ghi "bỏ khóa rỗng"): khóa tính bằng đúng biểu thức SQL của luật khớp, không lọc thêm gì, để hai cách không thể lệch. Production có 0 dòng đơn mã rỗng nên không tốn thêm.

Hệ quả phải nói rõ: **cách quét (mặc định) cũng đổi hình câu lệnh** — `UPDATE … FROM` thành CTE có `RETURNING` + mã băm, nguồn lá thành CTE. Luật không đổi; 63 ca test giá vốn có từ trước đều đạt với câu mới.

### 9.3. Test (DB dev)

- **Test mới, 9 ca:** 4 ca so tập (dòng → giá) của cách quét với cách theo khóa (1 mã sàn; 6 mã ở hai gian; 1 sản phẩm kho; 2 sản phẩm kho), 2 ca nêu luật bằng số (id trước mã sau, khóa `sku_id`, khóa `SPE-`, dòng quà cùng món / khác món, dòng đã có giá, shop khác trùng cả id lẫn mã, giá gian thắng giá kho, dòng mang `productId`), chạy bóng báo KHỚP, lượt 201 mã quay về cách quét, câu tính thử lỗi không làm hỏng giao dịch.
- **Thử làm hỏng:** bỏ nhánh khớp theo mã → 3 ca đỏ; bỏ nhánh `productId` → 3 ca đỏ. Đã trả lại nguyên.
- **Bộ test giá vốn + nối kho sẵn có** (13 tệp, 81 ca) chạy ba lần với `COST_BACKFILL_MODE` trống / `keyed` / `shadow`: cả ba lần đạt 81 / 81.
- **Bộ test đầy đủ của máy chủ** (chế độ mặc định, 17:49–18:00 25/12, 409 tệp): 4.459 đạt, 9 trượt ở 6 tệp, không tệp nào thuộc giá vốn / nối kho. 8 ca ở 5 tệp là nhóm đỏ sẵn trên DB dev đã ghi 23/12 (`order-ledger-db`, `realized-pnl-ledger-db`, `ads-rows-ledger-db`, `channel-delete-db`, `label-template-http-db`), đúng số ca cũ. Ca thứ 9 `pos-shift-db` (tiền mặt trong ca ra 0 thay vì 200.000) chạy riêng 4 lần đều đạt 4 / 4: chập chờn khi máy đang tải nặng, không gọi mã vá giá vốn; em chưa tìm gốc.
- **Hàng rào kế hoạch chạy lại từ đầu** (dựng mới 142 giây, 18:04 25/12): mọi mục có trần đều đạt, kể cả các mục cũ; dữ liệu giả đã tự xóa. `tsc` sạch.
- Không dựng ca hai lá trùng id cùng mức ưu tiên: câu vá (từ trước) chọn một trong hai không theo thứ tự nào, nên hai cách có thể chọn khác nhau.

### 9.4. Số đo hàng rào kế hoạch (`scripts/plan-fence.ts`, shop giả 60.000 đơn / 90.000 dòng còn 0, 2.000 mã sàn)

| Câu | Biết giá trị | Kế hoạch chung | Trần |
|---|---|---|---|
| Theo khóa, lưu 1 mã sàn (90 dòng) | 556 | 556 | 3.000 |
| Theo khóa, nối kho 1 sản phẩm (30 dòng) | 243 | 243 | 1.500 |
| Theo khóa, lưu 200 mã sàn (9.000 dòng) | 36.485 | 36.485 | 75.000 |
| Cách quét, lưu 1 mã sàn | 8.640 | 8.640 | chỉ in |
| Cách quét, nối kho 1 sản phẩm | 8.681 | 8.681 | chỉ in |

- Số là lượt CHẠM trang (một trang chạm nhiều lần đếm nhiều lần). Cách theo khóa ≈ 4 lượt chạm mỗi dòng (tra đơn theo khóa chính), tức tốn đúng theo số dòng của các mã vừa lưu; không mục nào quét tuần tự bảng đơn.
- **Đừng đọc bảng này là "200 mã thì cách mới đắt hơn cách quét".** Dòng giả rất hẹp và nằm liền nhau nên cách quét trông rẻ; trên production một lượt quét đo được 31.821 (lưu giá) và 83.953 trang (nối kho). Điều đúng rút ra: lượt lưu đụng tới phần lớn dòng đơn của shop thì cách theo khóa không còn lợi.
- Hai cách ra cùng kết quả trên dữ liệu lớn: 200 mã → 9.000 dòng; nối kho 1 sản phẩm → 30 dòng (cùng mã băm).
- Thời gian trên máy dev: theo khóa 200 mã 0,45 giây; cách quét 2.000 mã 0,54 giây; cách quét 1 mã 0,22 giây.

### 9.5. Chưa làm / chưa biết

- **Đã lên production 23:07 25/12 (mục 9.7), chạy bóng từ 23:17 (mục 9.8); chưa bật `keyed`.** Chưa có số thật của câu ghi trên production (mới đo câu tìm dòng: 210 trang cho 3 mã).
- **Câu vá theo sản phẩm kho còn đọc mọi mã sàn có giá riêng của shop** (`owned`) mỗi lượt: tốn theo cỡ DANH MỤC có giá riêng, không theo số đơn. Shop danh mục rất lớn sẽ chưa xuống dưới đích 2.000 trang của mục 7.
- **Lượt lưu ≤ 200 mã nhưng mã bán rất chạy** (vài chục nghìn dòng): Postgres có thể ghép vòng lặp `lines × priced`, tốn CPU cỡ số mã × số dòng. Chặn trên bởi 200 mã; chưa đo trên production.
- Chưa đo các bước khác trong cùng lượt lưu (`liftShopCostToEmptyWarehouseIn`, `followWarehouseCostIn`, `checkGiftCost`).
- Bản thiết kế ghi đường lui "không cần deploy lại mã": đúng, nhưng đổi biến trên Render vẫn làm dịch vụ web khởi động lại — làm ở giờ vắng.

### 9.6. Việc tiếp theo (chờ anh)

1. ~~Commit + push (tối / đêm, không giữa giờ bán).~~ Xong 23:07 25/12, mục 9.7.
2. ~~Đặt `COST_BACKFILL_MODE=shadow` trên dịch vụ web~~ (xong 23:17 25/12, mục 9.8); chạy vài ngày, đọc log `Vá giá vốn bóng`.
3. 0 lượt LỆCH → đổi sang `keyed`, đo lại theo mục 7.

### 9.7. Lên production 25/12/2026 đêm (anh: "Làm tiếp đi em, giờ này làm được rồi")

- Commit `edd98a8d`, push 23:05:16. Web trả `edd98a8d` ở `/health` từ 23:07:14 (bản trước `a838276a`); worker "Deploy live for edd98a8".
- Sau đổi bản: `/health` 16 lượt trong 4 phút, 0,19–0,37 giây, đều 200. Log web 23:07 → 23:12: 0 dòng lỗi, 4 request ≥ 5 giây đều ở in vận đơn / dòng tiền (không phải giá vốn). Không có đợt nghẽn như 23/12.
- **Kiểm câu ghi trên production mà không chạy:** sinh SQL từ đúng mã đã commit (`backfillSql` + `zeroLinesByScan` / `zeroLinesByKeys` + `channelCostParts` / `warehouseCostParts`), dựng lại nguyên văn trong ô SQL của Supabase (so độ dài + mã băm với bản sinh ở máy), chạy `EXPLAIN` KHÔNG `ANALYZE` trong giao dịch chỉ đọc. Hai câu: quét theo mã sàn (ghi) và theo khóa theo sản phẩm kho (ghi) — hai câu này phủ mọi mảnh SQL của bốn tổ hợp. Kết quả: cả hai hợp lệ; câu theo khóa đi `OrderItem_externalId_idx` + `OrderItem_channelSku_idx`.
- **Chưa có:** tới 23:13 `pg_stat_statements` chưa có câu nào chứa `hashtextextended` = chưa khách nào lưu giá vốn / nối kho từ lúc đổi bản → câu mặc định (hình mới) CHƯA chạy thật lần nào. Tài khoản web đang mở trong Chrome là tài khoản điều hành, không có sản phẩm, nên em không bấm lưu thử được.
- Lúc này biến `COST_BACKFILL_MODE` chưa đặt; đặt ở mục 9.8.

### 9.8. Bật chạy bóng 23:17 25/12/2026 (anh: "Đặt luôn đi em")

- Thêm `COST_BACKFILL_MODE=shadow` trên dịch vụ web `hubsell-backend-sg` (Render → Environment → Edit → Add variable → mũi tên cạnh nút lưu → "Save and deploy"). Lưu 23:16:57, "Deploy succeeded" 28,4 giây (không dựng lại), bản mới nhận request 23:17:30. Số biến 63 → 64, đọc lại trang thấy biến đã lưu.
- `/health` 22 lượt từ 23:17:01 đến 23:19:57: đều 200, 0,17–0,36 giây — không rớt request nào đo được.
- Log web 23:17 → 23:20: 0 dòng lỗi; 1 request ≥ 5 giây (`cash-flow/refresh` 30,6 giây, việc nền, không thuộc giá vốn). Chưa có dòng `[Vá giá vốn bóng]` vì chưa khách nào lưu giá vốn / nối kho.
- Worker KHÔNG đặt biến: mọi chỗ gọi câu vá nằm ở dịch vụ web.
- Ở chế độ này mỗi lượt lưu chạy THÊM câu tính thử theo khóa (chỉ đọc, bọc `quietly`), rồi vẫn ghi bằng cách quét → tải database mỗi lượt lưu tăng nhẹ chứ chưa giảm.

**Việc tiếp:** (1) 26/12 đọc log web lọc `Vá giá vốn bóng` + `pg_stat_statements` (câu có `hashtextextended`); (2) vài ngày 0 lượt LỆCH → anh cho thì `keyed`, đo theo mục 7. **Đường lui:** xóa biến (web khởi động lại ~30 giây).

### 9.9. Kế hoạch chạy bóng → chạy thật (anh hỏi 26/12: "chạy bóng tới khi nào? Em đặt lịch đi để lên kế hoạch chạy thật")

**Số đầu tiên — đọc 10:03–10:06 26/12 (giờ máy), sau ~11 giờ chạy bóng (chỉ đọc):**

- Log web lọc `Vá giá vốn bóng`, 23:17 25/12 → 09:25 26/12: 90 lượt, **90 KHỚP, 0 LỆCH, 0 LỖI**. 89 lượt "theo mã sàn" (46 lượt có vá dòng, 43 lượt 0 dòng), 1 lượt "theo sản phẩm kho" (0 dòng). Tổng 303 dòng đơn được vá, lượt lớn nhất 68 dòng.
- `pg_stat_statements` lúc ~10:05 (cộng dồn từ khi bản mới chạy), câu theo mã sàn:

| Câu | Lượt | Trung bình | Chậm nhất | Trang / lượt | Trang đọc từ đĩa / lượt |
|---|---|---|---|---|---|
| Quét cả gian (đang ghi thật) | 101 | 4.787 ms | 32.328 ms | 70.888 (~554 MB) | 60.789 |
| Tính thử theo khóa (chỉ đọc) | 98 | 18 ms | 557 ms | 64 (~0,5 MB) | 22 |

- Câu tính thử chạy TRƯỚC câu quét nên không được câu quét làm nóng bộ đệm hộ. Câu tính thử chưa gồm phần ghi (vài trang cho mỗi dòng sửa).
- Chưa thấy câu "theo sản phẩm kho" trong `pg_stat_statements` (mới 1 lượt, có thể đã bị đẩy khỏi bảng 5.000 câu). 101 − 98 = 3 lượt quét không kèm tính thử: chưa tra (lượt lưu quá 200 mã, hoặc chỗ gọi không qua dịch vụ web).
- Hai lần push chỉ tài liệu tối 25/12 KHÔNG làm máy chủ dựng lại (`/health` vẫn `edd98a8d` sáng 26/12).

**Mốc:** chạy bóng từ 23:17 25/12 đến tối thứ Hai 28/12 — ba ngày trọn (thứ Bảy 26, Chủ nhật 27, thứ Hai 28). Đạt 5 tiêu chí dưới → sau 23:00 ngày 28/12 đổi `keyed`. Chưa đạt chỉ vì thiếu mẫu → kéo thêm từng ngày, muộn nhất 31/12 (log Render chỉ giữ 7 ngày). Có LỆCH hoặc LỖI → dừng kế hoạch, tra từng lượt.

**Tiêu chí đổi sang `keyed`** (ngưỡng ở 2–4 là mặc định em tự chọn, không có nguồn ngoài; căn cứ ghi cạnh):

1. 0 dòng LỆCH và 0 dòng LỖI trong cả khoảng chạy bóng. Tiêu chí cứng.
2. Đủ 3 ngày trọn, có ít nhất 1 ngày thường — ngày thường khách lưu khác cuối tuần (thứ Ba 22/12 một shop lưu 183 lượt).
3. "Theo mã sàn": ≥ 500 lượt, trong đó ≥ 100 lượt có vá dòng. Căn cứ: 11 giờ đầu (gồm cả đêm) đã 89 lượt / 46 có dòng, ba ngày là dư.
4. "Theo sản phẩm kho": ≥ 20 lượt, trong đó ≥ 5 lượt có vá dòng. Căn cứ: đường này chỉ ~5 % số lượt (1.387 so với 25.219 ở mục 1) nhưng câu phức tạp hơn (giá riêng của gian thắng giá kho) nên cần mẫu riêng. 11 giờ đầu mới 1 lượt, 0 dòng → tiêu chí dễ thiếu nhất.
5. Câu tính thử: trung bình dưới 2.000 trang / lượt (đích mục 7), lượt chậm nhất dưới 5 giây.

**Lịch soi (lượt tự động của ứng dụng Claude trên máy anh; ứng dụng đóng thì chạy khi mở lại):**

| Lúc | Việc |
|---|---|
| 22:30 thứ Bảy 26/12 | Soi, ghi một dòng vào bảng kết quả |
| 22:30 Chủ nhật 27/12 | Như trên |
| 22:30 thứ Hai 28/12 | Soi, chấm 5 tiêu chí, báo anh ĐẠT / CHƯA ĐẠT. Anh nói rõ "ok" thì sau 23:00 đổi `keyed` |
| 24 giờ sau khi đổi | Đo theo mục 7 (đặt lịch lúc đổi) |

**Cách soi (chỉ đọc, không đổi gì trên production):**

1. Log web Render qua Chrome của anh: `https://dashboard.render.com/web/srv-d9l22tm1egvs738jj2m0/logs?r=<từ>~<đến>&q=Vá giá vốn bóng`. ⚠️ Mốc trong `r=` là giờ UTC (giờ Việt Nam trừ 7), dạng `2026-12-26@15:30:00`; ô ngày trên trang thì hiện giờ Việt Nam — nhìn ô đó để chắc đúng khoảng. Trang chỉ nạp ~50 dòng đầu: cuộn chuột xuống trong vùng log cho tới khi số dòng không tăng nữa. Chia khoảng ≤ 8 giờ. Mỗi dòng có dạng `[Vá giá vốn bóng] KHỚP theo mã sàn: quét N dòng, theo khóa M dòng`; dòng lệch có chữ `LỆCH` kèm hai mã băm; câu tính thử hỏng có chữ `LỖI`. Đếm: tổng, KHỚP, LỆCH, LỖI, "theo mã sàn" / "theo sản phẩm kho", số lượt N > 0 của từng loại.
2. SQL trong Supabase SQL Editor (dự án `jsysrzkznjgcifsixojr`), số cộng dồn:

```sql
begin; set transaction read only; set local statement_timeout='8s';
select case when query like '%own AS MATERIALIZED%' then 'kho' else 'gian' end as cau,
       case when query like '%JOIN LATERAL%' then 'khoa' else 'quet' end as cach,
       case when query like '%UPDATE "OrderItem"%' then 'ghi' else 'thu' end as loai,
       sum(calls) as luot, round((sum(total_exec_time)/sum(calls))::numeric,0) as ms,
       round(max(max_exec_time)::numeric,0) as max_ms,
       (sum(shared_blks_hit+shared_blks_read)/sum(calls))::bigint as trang_luot,
       (sum(shared_blks_read)/sum(calls))::bigint as doc_dia_luot
from extensions.pg_stat_statements
where query like '%hashtextextended%' and query like '%lines AS MATERIALIZED%'
  and query not like 'EXPLAIN%' and query not like '%pg_stat_statements%'
group by 1,2,3 order by 1,2,3;
commit;
```

3. Ghi một dòng vào bảng kết quả dưới, một dòng vào `PROGRESS.md` và ghi nhớ; giờ lấy từ `date`.

**Cách đổi `keyed` (chỉ sau 23:00 và chỉ khi anh nói rõ):** Render → `hubsell-backend-sg` → Environment → Edit → bấm vào ô giá trị của `COST_BACKFILL_MODE` cho hiện chữ, Ctrl+A, gõ `keyed` → mũi tên cạnh nút lưu → "Save and deploy" (không dựng lại, ~30 giây). Đo `/health` mỗi 8 giây trong 3 phút quanh lúc khởi động lại, đọc log 5 phút sau. Từ lúc này không còn dòng KHỚP / LỆCH (cách mới ghi thẳng). Đường lui: đổi lại `shadow` hoặc xóa biến.

**Bảng kết quả (số log là của riêng khoảng; số `pg_stat_statements` là cộng dồn):**

| Lúc đọc | Khoảng log | Lượt | KHỚP | LỆCH | LỖI | Mã sàn (có dòng) | Sản phẩm kho (có dòng) | Câu quét: ms · trang / lượt | Câu thử: ms · trang / lượt |
|---|---|---|---|---|---|---|---|---|---|
| 10:05 26/12 | 23:17 25/12 → 09:25 26/12 | 90 | 90 | 0 | 0 | 89 (46) | 1 (0) | 4.787 · 70.888 (101 lượt) | 18 · 64 (98 lượt) |
