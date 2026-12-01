# Chuẩn bị hàng theo mẻ + chạy nền (14/10/2026)

Anh Trung: "chuẩn bị đơn của mình hơi chậm, trên Shopee hay TikTok rất nhanh". Gốc: Hubsell gọi sàn **từng đơn** (Shopee 3 lượt + nghỉ 0,3 s mỗi đơn, tải PDF từng đơn) trong **một request đồng bộ** (mẻ 58 đơn 09/09 kéo 1,5–3 phút, bị cắt giữa chừng). Seller Center dùng API mẻ. Nay Hubsell dùng đúng các API đó.

## 1. Trần một mẻ của sàn (đọc tài liệu chính thức 14/10/2026)

| Sàn | API | Trần | Ràng buộc |
|---|---|---|---|
| Shopee | `get_mass_shipping_parameter` / `mass_ship_order` / `get_mass_tracking_number` | 50 kiện | đi theo `package_number`; cùng `product_location_id` (kho) + cùng `logistics_channel_id` (kênh VC do người mua chọn). New API 24/02/2025 |
| Shopee | `create_shipping_document` / `download_shipping_document` | 50 đơn | download: cùng hãng → MỘT PDF |
| Shopee | `batch_ship_order` | — | **CHỈ Brazil** (channel 90003), không dùng |
| Shopee | `create_shipping_document_job` | 600 | chỉ `THERMAL_UNPACKAGED_LABEL`, không phải vận đơn thường |
| TikTok | `POST /fulfillment/202309/packages/ship` body `packages[]` | không ghi | code 0 vẫn có `data.errors[].detail.package_id`; Hubsell cắt 50/lượt |
| TikTok | `GET /order/202309/orders?ids=` | 50 đơn | có `tracking_number` + `shipping_provider` |
| TikTok | `GET /packages/{id}/shipping_documents` | từng kiện | không có bản mẻ → tải song song 4 |
| Lazada | `/order/fulfill/pack`, `/order/package/rts`, `/order/package/document/get` | không công bố | có mã lỗi 700022 BATCH_SIZE_OUT_OF_LIMIT; giữ đường từng đơn |

## 2. Luồng mới

```
POST /api/orders/bulk/confirm  → kiểm đơn
     15/10: hỏi fulfillment_batches RUNNING của chủ shop còn sống (updatedAt < 3 phút = STALE_MS)
            đơn đang nằm trong orderIds của lượt đó → bỏ qua "Đang được sắp xếp ở lượt trước — đợi lượt đó xong"
            MỌI đơn sẵn sàng đều ở đúng MỘT lượt → 202 {batchId: lượt cũ, total, skipped, reattached: true}, KHÔNG tạo lượt mới
     tạo fulfillment_batches (RUNNING, orderIds = đơn đem đi gọi sàn), trả 202 {batchId,total,skipped}
   batch-runner (tiến trình web, không pg-boss vì việc dài chặn hàng đợi)
     mỗi gian song song:
       Shopee  arrangeShipmentBatch: get_order_detail(package_list) 50 đơn → gom (kho, kênh) ≤50
               → get_mass_shipping_parameter → mass_ship_order → get_mass_tracking_number
               nhóm lỗi CẢ MẺ → ship_order từng đơn cho riêng nhóm đó (không bao giờ tệ hơn trước)
       TikTok  arrangeShipmentBatch: orders?ids= 50 → Batch Ship 50 kiện → orders?ids= lấy mã (3 vòng)
       Lazada  từng đơn như cũ
     sàn OK → Order.PROCESSED + mã vận đơn ngay từng nhóm; tiến độ `done` ghi ≤1 lần/giây
GET  /api/orders/bulk/confirm/:batchId → {status, done, total, confirmed, failed, notes}
     RUNNING quá 3 phút không cập nhật = FAILED (máy chủ khởi động lại)
Giao diện: lib/api bulkConfirmOrders tự poll 1,5 s; nút "Sàn đã sắp xếp x/y…"; xong → MÀN KẾT QUẢ có nút In / Đóng (20/11, mục 6) — bấm In mới đợi mã → in
           reattached → toast "Lượt trước vẫn đang chạy — đang theo dõi tiếp" rồi poll lượt cũ như thường
```

Chặn chồng lượt (15/10): `splitByRunningBatches` (hàm thuần, `confirm-skip.ts`) nhận các lượt RUNNING còn sống + id đơn chọn, trả `free` / `held` / `reattachTo`. Lượt "còn sống" = `updatedAt` trong 3 phút — cùng `STALE_MS` mà `getFulfillmentBatch` dùng để đánh FAILED, hai nơi phải cùng một số. Đơn bị giữ rải ở ≥2 lượt mà không còn đơn tự do → 409 `NO_READY_ORDERS` với câu "N đơn đang được sắp xếp ở lượt chuẩn bị trước — đợi lượt đó xong rồi tải lại danh sách, không bấm lại". Truy vấn đi qua chỉ mục riêng phần `fulfillment_batches_running_owner_idx (ownerId, updatedAt) WHERE status = 'RUNNING'` (gần như rỗng lúc bình thường); so khớp id đơn trong bộ nhớ vì mỗi chủ shop chỉ 0–2 lượt đang chạy, không cần GIN.

In vận đơn: `fetchLabels(..., { combined: true })` khi không in kèm phiếu xuất hàng → Shopee tải MỘT PDF cho cả nhóm cùng loại phiếu; sàn từ chối ("khác hãng") → tải lẻ. Probe mã vận đơn (`/bulk/label-readiness`) cũng đi theo mẻ.

## 3. Hạn chế đã biết

- Shopee `platformPackageId` vẫn null: docs cấm gửi `package_number` cho đơn không tách; đơn nhiều kiện ship đủ kiện nhưng in theo `order_sn` như cũ.
- Khung giờ TikTok hỏi một lần trên kiện đầu, dùng chung cả mẻ (cùng địa chỉ gian).
- Số kiện/lượt TikTok 50 là tự chọn, chưa có nguồn; Lazada chưa đụng.

## 4. Kiểm sau deploy (15/10)

1. ANO/DarkMan mẻ 20–50 đơn: bấm giờ so với trước (ước trước ~75 s/50 đơn sắp xếp + ~25 s tải PDF).
2. Log Render tìm `[fulfillment.shopee] mass ship` — thấy "lùi về từng đơn" nghĩa là mass API chưa mở cho gian/app → hỏi Shopee Open Platform.
3. Đối chiếu Seller Center: số đơn "Chờ lấy hàng" khớp số sàn nhận; vận đơn in đúng mã.
4. TikTok Hi.Bé: mẻ nhỏ 3–5 kiện trước.

Mã: `backend/src/services/fulfillment/{shopee,tiktok,batch-runner,types}.ts`, `integrations/shopee/client.ts` (4 hàm mass), `integrations/tiktok/client.ts` (`batchShipPackages`), `routes/orders.ts`, migration `20261014210000_fulfillment_batch`. Test: `integrations/__tests__/fulfillment-mass-ship.test.ts`.

## 4. Sự cố 15/10/2026 — "Không kết nối được máy chủ" rồi "Không có đơn nào ở trạng thái Chờ xử lý"

Anh Trung test 30 đơn Shopee (ANO 21 + DarkMan 9) ngay sau khi bản 14/10 lên prod (backend `f7b597d8`, web đã có luồng chạy nền — đã kiểm bundle, không lệch bản):

1. Bấm Chuẩn bị lần 1 → web báo **"Không kết nối được máy chủ"**, nhưng sàn **đã nhận đủ đơn** (anh xác nhận trên Seller Center).
2. Bấm lần 2 trên cùng hộp thoại → 409 **"Không có đơn nào ở trạng thái Chờ xử lý để chuẩn bị"**.

**Đọc mã:** câu "Không kết nối được máy chủ" trong hộp thoại chỉ hiện khi mã web ném lỗi **không phải** `ApiError` (lỗi mạng của `apiFetch` có câu dài riêng nhắc chặn quảng cáo). Sau khi lượt chạy nền DONE, đoạn duy nhất còn chạy là **đợi mã vận đơn + in** — và `fetchOrderLabelsPdf` dùng `fetch` thô, lỗi mạng/ngắt request ở đó là `TypeError` → bị dịch thành "Không kết nối được máy chủ", hộp thoại **không đóng, bảng không tải lại** → người dùng bấm lại trên danh sách cũ → 409 đúng kỹ thuật nhưng vô nghĩa với người dùng. Lỗi cụ thể của bước in lần 1 **chưa xác định** (cần log Render `[fulfillment.shopee]` + console trình duyệt lúc đó).

**Sửa (15/10):**
- Hộp thoại: bước in bọc `try/catch` riêng — sàn đã nhận thì luôn đóng hộp thoại + tải lại bảng; lỗi in chỉ là cảnh báo *"N đơn đã được sàn nhận nhưng chưa in được: … — lọc Chưa in phiếu rồi bấm In"*. Lỗi JS khác in nguyên văn (`Lỗi ngoài dự kiến: …`) thay vì đổ cho kết nối.
- `fetchOrderLabelsPdf`: lỗi mạng → `ApiError(0, networkErrorMessage())` như `apiFetch`.
- Backend 409: `services/fulfillment/confirm-skip.ts` — câu báo nói rõ *"30 đơn đã rời trạng thái Chờ xử lý — sàn đã nhận ở lượt chuẩn bị trước…"* + đuôi các nhóm khác, kèm `code: NO_READY_ORDERS`; web nhận mã này thì đóng hộp thoại + tải lại. Ghi `console.warn [fulfillment] bulk/confirm 409` với số đếm theo lý do + 3 mã mẫu.
- `batch-runner`: **nhịp tim 30 s** chạm `updatedAt` khi RUNNING, để lượt gọi sàn im lặng >3 phút không bị `getFulfillmentBatch` đánh FAILED oan.
- Test: `fulfillment-confirm-skip.test.ts` 5 ca.

**Đọc Supabase (15/10, cùng ngày):** lượt 1 (30 đơn) DONE sau 8,5 giây; 6 giây sau trình duyệt báo lỗi nên anh bấm lại → lượt 2 cùng 30 đơn được tạo **khi lượt 1 còn RUNNING** (dòng batch chưa kịp chuyển DONE lúc route kiểm đơn): 10 đơn bị bỏ qua, 20 đơn Shopee đã sắp xếp bị gọi lại và sàn từ chối `Package … not eligible for rescheduling`. Bảng `fulfillment_batches` không lưu danh sách đơn đầu vào nên route không có cách biết đơn nào đang ở lượt khác.

**Sửa lần 2 (15/10) — chặn lượt chồng lên lượt đang chạy:**
- Migration `20261015170000_fulfillment_batch_order_ids`: cột `orderIds JSONB NOT NULL DEFAULT '[]'` (không ghi lại bảng trên PG ≥ 11) + chỉ mục riêng phần `fulfillment_batches_running_owner_idx (ownerId, updatedAt) WHERE status = 'RUNNING'`. `startFulfillmentBatch` ghi id đơn thật sự đem đi gọi sàn.
- `POST /bulk/confirm`: `findLiveRunningBatches(ownerId)` (RUNNING, `updatedAt` trong `STALE_MS` 3 phút) → `splitByRunningBatches`: đơn đang ở lượt sống bị bỏ qua với `IN_RUNNING_BATCH_REASON` ("Đang được sắp xếp ở lượt trước — đợi lượt đó xong"); mọi đơn sẵn sàng đều ở đúng MỘT lượt → `202 { batchId: lượt cũ, total, skipped, reattached: true }`, không tạo lượt mới; rải ≥2 lượt → 409 `NO_READY_ORDERS` câu "đợi lượt đó xong… không bấm lại". Log `[fulfillment] bulk/confirm … đang ở lượt <id>`.
- Web: `bulkConfirmOrders(…, onReattached)` → hộp thoại `toast.info("Lượt trước vẫn đang chạy — đang theo dõi tiếp")` rồi poll lượt cũ như thường; kết quả cuối vẫn là của lượt cũ (confirmed/failed/skipped của lượt đó).
- Test `fulfillment-confirm-skip.test.ts`: +1 ca câu 409 mới, +6 ca `splitByRunningBatches` (không lượt, bấm lại đúng 30 đơn → reattach, thêm đơn mới → giữ cũ + tự do mới, rải 2 lượt → không reattach, lượt khác đơn, một đơn ở hai lượt).

**Chưa làm / theo dõi:** bước in vẫn là một request đồng bộ `/bulk/labels` (30 đơn: dựng vận đơn + poll + tải gộp); nếu log cho thấy request này bị cắt thì chuyển sang chạy nền giống Chuẩn bị hàng. Lượt chết thật (máy chủ khởi động lại) giữ đơn tối đa 3 phút rồi tự nhả — đúng ý, vì sàn có thể đã nhận một phần.

## 5. Sự cố 26/10/2026 — Shopee chuẩn bị xong nhưng "không in được vì sàn chưa cấp mã vận đơn"

**Hiện tượng anh Trung báo:** đơn Shopee chuẩn bị hàng được, bấm in báo sàn chưa cấp mã vận đơn; TikTok in bình thường. Lúc đầu tưởng Seller Center vẫn in được; sau anh soi đơn `261025GA146RB1` trên Seller Center: **Chờ lấy hàng · "Đang xử lý"** (lấy hàng 26/10) → chính Shopee/đơn vị vận chuyển chưa cấp mã, Seller Center cũng chưa in được đơn đó.

**Kết luận:** không phải Hubsell lấy sai. Luồng `ship_order` → `get_mass_tracking_number` / `get_tracking_number` đúng tài liệu; sàn trả `tracking_number` rỗng vì 3PL chưa phân bổ. Tài liệu Shopee (đọc 26/10, `v2.logistics.get_tracking_number` + `get_mass_tracking_number`): *"The api response can return tracking_number empty, since this info is dependent from the 3PL … keep calling the api within 5 minutes interval"*; mã lỗi `logistics.error_param — The order is being allocated, please wait until the allocate is completed`. TikTok cấp mã ngay trong lệnh ship nên không gặp.

**Hubsell đang xử lý ca này thế nào (đúng thiết kế 05/09 + 14/10):**
- Hộp thoại đợi `/bulk/label-readiness` mỗi 2,5 s tới 45 s; `fetchLabels` hỏi thêm 3 vòng × 2 s; hết thì đơn giữ **"Chưa in phiếu"** + toast "Sàn chưa cấp mã vận đơn — đợi ít phút rồi in lại".
- Khi sàn cấp mã muộn: webhook Shopee mã 4 (`tracking_no`) ghi `Order.trackingCode` ngay (`service.ts` processShopeeOrderEvent); lưới đỡ `backfillShopeeTrackingCodes` mỗi lượt auto-sync 30 đơn/gian, mỗi đơn hỏi lại cách nhau 6 giờ. Sau đó lọc "Chưa in" → In là ra.

**Khe hở tìm thấy khi đọc mã + tài liệu (chưa sửa, chờ anh chốt):**
1. `getMassTrackingNumber` bỏ `hint` (sàn ghi lý do không cấp được mã) và `fail_list.fail_reason`; `getTrackingNumber` cũng bỏ `hint` → giao diện/log chỉ thấy "chưa cấp mã", không biết sàn nói gì. Nên trả hint vào `reason` + 1 dòng log `[fulfillment.shopee]` theo đơn.
2. `isNotReadyError` không nhận câu "being allocated" → đường từng đơn coi là lỗi thật, báo đỏ thay vì "đang chờ".
3. Đường từng đơn gọi `get_tracking_number` không kèm `package_number` → đơn tách kiện sàn trả `logistics.package_number_not_exist` (tài liệu). Đường theo mẻ đã đi theo kiện nên chỉ ảnh hưởng khi mass API lỗi.
4. Kênh **hỏa tốc có `preprint=true`** (`get_channel_list.logistics_capability.preprint`, hướng dẫn "Instant Order Fulfillment Guide" 22/09/2026, có VN): sàn cho in nhãn **trước** khi có mã, `create_shipping_document` không cần `tracking_number`. Hubsell hiện luôn đòi mã trước → với kênh này sẽ đợi vô ích. Chưa có ca thật để kiểm; ghi để làm khi gặp.
5. Mã lỗi `logistics.can_not_print_jit_order` / `can_not_print_combine_order` = sàn chỉ cho in trên Seller Center → nếu gặp, phải báo câu đó thay vì "chưa cấp mã".

**Câu chữ nên đổi:** "Shopee đang cấp mã vận đơn (Seller Center hiện 'Đang xử lý') — Hubsell tự điền mã khi sàn cấp; lọc Chưa in rồi bấm In lại."

### 5.1 Lát sửa 26/10 — ĐÃ VIẾT RỒI GỠ (anh chốt "Bỏ đi, hôm nay Shopee lỗi")

Trước khi có số thật (5.2), em đã code một lát: `get_channel_list` → kênh `preprint` dựng nhãn không cần `tracking_number`; `getMassTrackingNumber` trả `hints`; câu báo "Shopee đang cấp mã vận đơn…"; `isNotReadyError` nhận "allocat"; `humanizeLabelError` cho lỗi chỉ-in-Seller-Center. Test 38/38, tsc sạch — nhưng là code theo giả thuyết, chưa có ca thật lặp lại. **Anh chốt BỎ**, mã đã trả về bản cũ, không commit. Nếu sau này sàn lỗi kiểu này tái diễn và cần, mô tả trên đủ để dựng lại trong ~1 giờ.

### 5.2 Số thật 26/10 (Supabase chỉ đọc + webhook_events) — KẾT LUẬN CUỐI: hôm nay Shopee/SPX cấp mã trễ, bình thường in tốt

Đơn hỏa tốc anh in trên Seller Center lúc ~08:23: `261026KJWSH01W` (ANO, **SPX Instant**), Hubsell chuẩn bị 08:20:49, Shopee đẩy mã `VN265186119727M` (webhook mã 4) lúc **08:33:14** → 12 phút sau khi ship; Seller Center vẫn in được trước khi có mã. Đơn trong ảnh `261025GA146RB1` (SPX Express, chuẩn bị 08:45) tới ~09:40 vẫn chưa có mã.

| Hãng (Shopee, đơn đã chuẩn bị) | 7 ngày trước 26/10 | Hôm nay 26/10 (tới ~09:40) |
|---|---|---|
| SPX Express | 607 đơn, 597 có mã, 386 in trên Hubsell, trễ push mã **trung vị 0 phút** | 25 đơn, **1 có mã**, 0 in được |
| SPX Instant (hỏa tốc) | 53 đơn, 53 có mã, **53 in trên Hubsell**, trung vị 0 phút (max 38) | 7 đơn, mã về sau **10–16 phút** (trung vị 9,8) |
| GHN / J&T / VNPost / AhaMove | mã về tức thì | GHN 1 đơn trễ 21 phút |

→ Bình thường sàn cấp mã ngay sau `ship_order` cho cả hai kênh SPX, Hubsell in được 100%. **Hôm nay là sự cố phía Shopee/SPX** (phân bổ mã trễ hoặc không cấp), không phải lỗi luồng Hubsell và cũng không phải ca "kênh in trước" lặp lại hằng ngày. Render Logs web 24 giờ: không có cảnh báo `[fulfillment.shopee]` nào hôm nay (mass API trả mã rỗng là hợp lệ, không phải lỗi).

**Vậy lát 5.1 có cần không?** Không gấp. Phần lộ `hint` + câu báo + `allocat` giữ vì vô hại và lần sau nhìn log là biết ngay sàn lỗi. Phần kênh preprint: chỉ có ích đúng lúc sàn lỗi với đơn hỏa tốc (tài xế đến sớm, chờ 10–16 phút là đau) và chỉ khi Shopee gắn cờ `preprint` cho SPX Instant — **chưa kiểm được**; mã an toàn (không cờ = chạy như cũ). → **Anh chốt BỎ (26/10): mã đã gỡ, không commit; chỉ giữ ghi chép này.**

Lưu ý phụ thấy trong log 25/10: `download_shipping_document` gộp bị sàn từ chối `packages_can_not_download_together` (4 lần, 5–29 đơn) → lùi tải từng đơn, đúng thiết kế nhưng mất lợi thế tải gộp; có thể gom theo (hãng, kênh) trước khi tải gộp — việc riêng, chưa làm.

## 6. 20/11/2026 — Chuẩn bị xong KHÔNG tự in nữa: màn kết quả có nút In / Đóng (web)

**Khách phản hồi (anh Trung chuyển):** chuẩn bị hàng xong web nhảy ngay sang in. Khách muốn: chuẩn bị hàng → có nút In đơn → bấm thì mới in; không bấm thì có nút Đóng và các đơn đó ở trạng thái "Chưa in".

**Gốc:** hộp thoại Chuẩn bị hàng có công tắc "In ngay sau khi sàn xác nhận (khổ A6)", **mặc định bật** (chốt 04/09). Tắt công tắc thì không in, nhưng cũng không có nút In nào ngay sau đó — phải tự lọc "Chưa in phiếu" rồi bấm In ở thanh dưới.

**Sửa (`frontend/src/components/orders/arrange-shipment-dialog.tsx`):**

- **Bỏ công tắc "In ngay"** và hai ô loại phiếu ở màn chọn phương án. Khóa `hubsell.fulfill.printAfter` trong localStorage không còn được đọc.
- Sàn trả lời xong → hộp thoại sang **màn kết quả** (`ResultStep`): tiêu đề "Sàn đã nhận N đơn"; đơn sàn từ chối liệt kê **đủ** mã + lý do (vùng giữa tự cuộn); đơn bị bỏ qua gom theo lý do; hai ô loại phiếu (Vận đơn của sàn / Phiếu xuất hàng, vẫn nhớ lựa chọn cũ); hai nút **Đóng** / **In N đơn**.
- **Bấm In** → lúc này mới đợi sàn cấp mã vận đơn (`/bulk/label-readiness`) → xin PDF → mở hộp in → đánh dấu Đã in → đóng hộp thoại. Lỗi ở bước in hiện ngay trong hộp ("Chưa in được: … — bấm In lại, hoặc Đóng rồi lọc Chưa in phiếu"), hộp thoại **không đóng** để bấm In lại; trình duyệt chặn pop-up cũng giữ hộp thoại (`printLabels` nay trả `boolean`).
- **Bấm Đóng** (hoặc dấu X / Esc) → không gọi in, không gọi sàn thêm lượt nào; đơn ở tab Đã xử lý với nhãn **Chưa in phiếu**.
- Bảng đơn **tải lại ngay khi sàn trả lời** (không đợi đóng hộp thoại) — đóng tab giữa chừng thì danh sách vẫn đúng; lựa chọn trên bảng bị bỏ, màn kết quả giữ id đơn riêng (`confirmedIds`).
- Không sàn nào nhận: tiêu đề "Không chuẩn bị được đơn nào", chỉ còn nút Đóng. Mã 409 `NO_READY_ORDERS` giữ như cũ (toast + đóng + tải lại).
- Cùng khuôn với app mobile (chọn → đang chạy → kết quả có nút In, `MOBILE-CHUAN-BI-HANG-IN-PHIEU.md`). Backend **không đổi dòng nào**; số lượt gọi sàn không tăng (bấm Đóng thì còn ít hơn trước: không hỏi mã, không xin PDF).

**Vì sao bỏ hẳn công tắc thay vì đổi mặc định sang tắt:** một luồng duy nhất, khách không phải hiểu thêm một cài đặt; ai trước đây để "in ngay" nay tốn thêm đúng một lần bấm mỗi mẻ. Nếu có shop đòi lại kiểu tự in thì thêm lại công tắc là việc nhỏ — chưa ai đòi thì chưa làm.

**Đã kiểm (local, `backend-http-fulfill-demo` = sàn giả lập, tài khoản seed, 17 đơn Shopee 4 + Lazada 2 + TikTok 11, một đơn cố ý cho sàn từ chối):**

- Chuẩn bị → màn kết quả "Sàn đã nhận 16 đơn" + 1 đơn từ chối kèm lý do; **không có khung in nào được tạo** trước khi bấm In.
- Bấm Đóng → DB: 16 đơn `PROCESSED`, có mã vận đơn, `labelPrintedAt` rỗng; 1 đơn còn `PENDING`. Tab Đã xử lý tăng 28 → 44, đều "Chưa in phiếu".
- Bấm In → toast "Đã mở 16 trang để in · 16 vận đơn sàn · đánh dấu ĐÃ IN 16 đơn", hộp thoại đóng; DB: 16 đơn có `labelPrintedAt`. (Hộp in của trình duyệt được thay bằng bản giả khi thử để khỏi treo khung xem.)
- Màn kết quả ở 1366×768 nền sáng và 375×812 nền tối: không tràn ngang, hai nút nhìn thấy đủ.
- `tsc --noEmit` + eslint 3 tệp đã sửa: sạch.

**CHƯA kiểm:** chưa chạy với sàn thật / trên prod (chưa push); ca lỗi ở bước in (mất mạng, sàn cấp mã trễ quá 45 giây) và ca trình duyệt chặn pop-up mới đọc mã, chưa dựng lại; ca mẻ rất nhiều đơn bị từ chối (danh sách dài) mới thử 1 dòng; Firefox (mở tab mới thay vì khung in) chưa thử.

## 7. 27/11/2026 — Chuẩn bị + in 300 đơn một lần (web) — ĐÃ PUSH 27/11, chưa thử sàn thật

**Khách phản hồi (anh Trung chuyển):** "bên Bigseller chuẩn bị được 300 đơn 1 lần… để họ xuất bảng kê trong kho cho nhanh"; khách nói thêm: "xử lý vậy để xuất phiếu tổng xuất kho 1 lần luôn". Anh chốt: "Làm trên local", rồi "Dọn dẹp, commit và push".

**Trước đó:** web tích đơn theo trang, cỡ trang lớn nhất 100 → mỗi lần tối đa 100 đơn; máy chủ `BULK_MAX = 200`. Phiếu nhặt hàng (nút Thống kê ở chip Chờ đóng gói) gom theo bộ lọc nên làm 3 lượt 100 đơn vẫn ra MỘT tờ — cái khách thiếu là 3 vòng bấm, không phải tờ tổng.

**Sửa:**

| Chỗ | Trước | Sau |
|---|---|---|
| Cỡ trang bảng Đơn hàng (`PAGE_SIZE_OPTIONS`, `LIST_PAGE_MAX` ở `routes/orders.ts`) | 20 / 50 / 100 | thêm 200 / 300 |
| `BULK_MAX` (shipping-options, confirm, label-readiness, mark-printed) | 200 | 300 |
| `/bulk/labels` một request (`LABELS_MAX`) | 200 | 200 (giữ) |
| `/process-queue` của app mobile (`QUEUE_MAX`) | 200 | 200 (giữ — app gửi cả lượt vào một request in) |
| Cờ "đơn có video" (`ORDER_FLAGS_MAX`, `routes/pack-videos.ts`) | 100 | 300 (bằng cỡ trang lớn nhất, không thì trang 300 dòng mất cờ) |
| Trần đợi lượt chạy nền trên web (`CONFIRM_MAX_MS`) | 15 phút | 25 phút (Lazada vẫn từng đơn) |

- **Chuẩn bị hàng:** không đổi luồng. Đã chạy nền + cắt 50 đơn / lượt gọi sàn, nên 300 đơn một lần = cùng số lượt gọi sàn với 3 lần 100 đơn.
- **In:** `frontend/src/lib/print-labels-chunked.ts` — mẻ > 100 đơn được cắt thành các phần ≤ 100, gọi `/bulk/labels` NỐI TIẾP, rồi ghép lại trên trình duyệt bằng pdf-lib (tải động, mẻ ≤ 100 đơn đi đúng đường cũ) → vẫn MỘT hộp in. Nút / toast hiện "Đang lấy vận đơn 100/298…". Một phần mà không đơn nào có phiếu (409, lớp `LabelsEmptyError`) không làm hỏng cả mẻ; lỗi mạng / 5xx giữa chừng dừng cả mẻ, chưa in, chưa đánh dấu gì.
- **Vì sao không cho máy chủ ghép 300 tờ trong một request (đo 27/11, vận đơn MẪU tự dựng 217 KB / tờ):** ghép 100 tờ 0,8 s +44 MB; 200 tờ 1,9 s +92 MB; 300 tờ 2,6 s +156 MB, tệp ra 57 MB; 300 tờ kèm phiếu xuất hàng 4,4 s +210 MB, 63 MB. Ghép không chậm, nhưng một request phải giữ suốt thời gian gọi sàn (ước từ lượt 30 đơn thật 15/10: ~30 giây nếu Shopee cho tải gộp, gần 2 phút nếu tải lẻ 300 tờ) rồi trả tệp ~60 MB — hồi 09/09 request 1,5–3 phút đã bị cắt.

**Đã kiểm (local 27/11, `backend-http-fulfill-demo` = sàn giả lập, tài khoản seed, 300 đơn `ME300-*`: Shopee 182 gồm 2 đơn cố ý cho sàn từ chối, TikTok 90, Lazada 28):**

- Cỡ trang 300: API 117 ms, bảng 300 dòng dựng xong 0,87 s (bản dev), không tràn ngang ở 1440 và 1280; nền tối đọc được.
- Tích cả trang → "Chuẩn bị hàng (300)" → tiến độ chạy → màn kết quả "Sàn đã nhận 298 đơn" + 2 đơn từ chối kèm lý do.
- Bấm "In 298 đơn": 3 request `/bulk/labels` (5,6 s + 5,8 s + 6,7 s), nhãn nút 0/298 → 100 → 200 → 298, MỘT khung in, tệp ghép 298 trang 5,8 MB, toast "Đã mở 298 trang để in · 298 vận đơn sàn · đánh dấu ĐÃ IN 298 đơn". DB: 298 đơn `PROCESSED` + có mã + `labelPrintedAt`, 2 đơn còn `PENDING`.
- Chip Chờ đóng gói 298 → Thống kê → "Phiếu nhặt hàng · 298 đơn · cần lấy 1.045 sản phẩm" (một tờ).
- Thanh hàng loạt "In phiếu (298) · 298 in lại" kèm phiếu xuất hàng: 3 request ~11 s mỗi cái, tệp ghép 596 trang 11,9 MB, một khung in.
- `tsc --noEmit` backend + frontend sạch; eslint 5 tệp web sạch; 3 tệp test fulfillment 32/32.

**CHƯA kiểm:** sàn thật / prod (đã push 27/11 nhưng chưa có lượt 300 đơn thật nào); hộp in THẬT của Chrome với tệp ghép cỡ thật ~57 MB (khi thử, hộp in được thay bằng bản giả; vận đơn giả lập chỉ ~20 KB / tờ); ca một phần 100 đơn trả 409 lẫn với phần có phiếu (mới đọc mã); Firefox; RAM máy chủ đang còn bao nhiêu; 300 đơn Lazada thật mất bao lâu; app mobile không đổi (vẫn 200).

## 8. 30/11/2026 — Khách kêu chậm ("BigSeller, Salework rất nhanh"): một kiện chưa sẵn làm CẢ MẺ 50 rớt về từng đơn — ĐÃ SỬA BƯỚC CHUẨN BỊ HÀNG (mục 8.1), ĐÃ PUSH `357e51de` 30/11 (anh: "Em cứ push lên đi chiều anh test lại"), backend `/health` = `357e51de` lúc 09:59, worker `hubsell-worker-sg` live 09:58; chưa có lượt sàn thật trên bản mới; bước in chưa đụng

**Ca khách quay video (Kho Tổng Hoàng Long Diễn Châu, 30/11 07:23):** chọn 107 đơn (77 Shopee + 28 TikTok + 2 chưa thanh toán bị loại). Video 1: nút "Sàn đã sắp xếp 55/105 → 66/105" trong 19 giây, nhích TỪNG đơn, ~1,75 giây / đơn. Video 2: "Đang lấy vận đơn 100/104…" đứng ≥ 7 giây rồi mới ra hộp in "Loading preview".

**Số thật prod (Supabase chỉ đọc + log Render `hubsell-backend-sg`, 30/11 ~09:30):**

| Lượt sáng 30/11 | Đơn | Thời gian | Ghi chú |
|---|---|---|---|
| 07:23:33 (khách quay video) | 105 | **99,6 s** | 104 nhận, 1 từ chối (`261130M7MM6NFF`) |
| 07:43:08 (khách khác) | 51 Shopee, 5 hãng | 17,0 s | không rớt |
| 07:47:05 (khách khác) | 88 TikTok | 3,5 s | Batch Ship |

- Log 07:23:38: `[fulfillment.shopee] mass ship gian "Kho Tổng Hoàng Long Diễn Châu" nhóm 50 kiện lỗi, lùi về từng đơn: Shopee get_mass_shipping_parameter lỗi: error_param – Shipping parameters can only be obtained when package is ready to be shipped`.
- Tức là: trong nhóm 50 kiện SPX có MỘT kiện sàn chưa cho sắp xếp → `get_mass_shipping_parameter` trả lỗi cho cả lượt gọi (không trả `fail_list` theo kiện như code giả định) → khối `catch` ở `arrangeShipmentBatch` (`services/fulfillment/shopee.ts`) đưa cả 50 đơn sang `arrangeSequential`: 3 lượt gọi sàn + nghỉ 0,3 s mỗi đơn ≈ 1,75 s / đơn ≈ 87 s. Phần còn lại của lượt (~12 s) là các nhóm đi đúng mẻ.
- Đơn làm hỏng mẻ: tạo 06:50 (33 phút trước lượt), trong DB `PAID` + `PENDING`, CHƯA có tên hãng vận chuyển, chưa có mã. Chưa biết trạng thái phía Shopee lúc đó (`order_status` / `logistics_status` của kiện) — code hiện không ghi lại.
- **Không phải ca lẻ:** log 7 ngày (từ khóa `mass ship`) có hàng chục dòng cùng lỗi này ở ít nhất 4 gian (Giày Dép GB, Zimora Store, một gian kho giấy, Kho Tổng Hoàng Long) — nhóm 2 đến 50 kiện, ngày nào cũng có; Zimora dính cả đêm (nhiều khả năng làn tự chuẩn bị hàng gặp lại cùng một đơn chưa sẵn ở mỗi lượt).
- 14 ngày, lượt bấm tay ≥ 10 đơn: 99 lượt / 10 khách; trung vị 6,9 s, p90 27 s, lâu nhất 99,6 s; trung vị 0,35 s / đơn; **40 lượt (6 khách) chậm hơn 0,5 s / đơn**. Chưa tách được bao nhiêu trong 40 lượt là do rớt mẻ, bao nhiêu do nhiều nhóm hãng nhỏ.
- **Bước in:** sáng 30/11 có 5 dòng `tải gộp N vận đơn lỗi, tải từng đơn: logistics.packages_can_not_download_together` (N = 2, 3, 7, 50) — code gom tải gộp theo LOẠI PHIẾU chứ không theo hãng nên mẻ lẫn hãng bị sàn từ chối, rồi tải lẻ NỐI TIẾP từng tờ. Thời gian bước in của khách CHƯA đo được: máy chủ không ghi mốc thời gian cho `/bulk/labels` và `label-readiness`.

**Salework:** anh Trung 30/11 xác nhận đã tự in bằng Salework — "nó nhanh thật". Chưa biết họ làm cách gì (in tem của sàn hay mẫu riêng, có lấy sẵn vận đơn trước khi bấm In không).

**Chưa kiểm:** BigSeller nhanh cỡ nào (mới là lời khách); cách Salework / BigSeller làm; trạng thái thật phía sàn của kiện làm hỏng mẻ; trần gọi song song của Shopee cho bộ mass API.

**Đề xuất (chờ anh chốt, chưa viết dòng mã nào):**

1. **Sửa gốc — mẻ bị từ chối thì CHIA ĐÔI, không rớt hết về từng đơn.** Nhóm lỗi `error_param` → cắt hai nửa gọi lại; nửa sạch đi mẻ, nửa bẩn cắt tiếp tới khi còn đúng kiện hỏng (kiện đó mới đi đường từng đơn để lấy lý do). Mẻ 50 có 1 kiện hỏng: ~19 lượt gọi thay vì ~150. Kèm một dòng log ghi `order_status` + `logistics_status` của các kiện trong nhóm bị từ chối (dữ liệu `get_order_detail` ĐÃ lấy sẵn, không thêm lượt gọi) để biết dấu hiệu thật, rồi mới làm bước lọc trước (kiện chưa sẵn không cho vào mẻ ngay từ đầu → mẻ 50 còn ~3 lượt gọi).
2. **Các nhóm (kho, hãng) của một gian chạy song song 2–3 nhóm** thay vì vòng `for` nối tiếp. Ước lượt 51 đơn 5 hãng 17 s → ~6–7 s. Trần song song của sàn chưa biết → bắt đầu 2, xem 429.
3. **Đường từng đơn (lưới đỡ) bớt nặng:** bỏ `get_tracking_number` từng đơn (hỏi theo mẻ 50 ở cuối lượt như đường mẻ), 3 lượt gọi còn 2.
4. **Bước in:** gom tải gộp theo (loại phiếu, hãng); tải lẻ chạy song song 4 tờ; hai mẻ 50 chạy song song; thêm log thời gian từng bước (đợi mã / dựng phiếu / tải / ghép) để lần sau có số.
5. **Cảm nhận (cần anh quyết, đụng luật "không gọi thêm sàn"):** bấm Chuẩn bị xong đóng hộp thoại ngay, tiến độ chạy ở góc màn hình (máy chủ vốn đã chạy nền); lấy sẵn vận đơn ngay sau khi sàn nhận để bấm In là ra liền.

Thứ tự em đề nghị: 1 → 4 → 2 → 3; mục 5 xem lại sau khi có số của 1–4.

### 8.1 Đã sửa 30/11 — bước Chuẩn bị hàng Shopee (anh: "khách hàng là đang chậm từ bước ấn chuẩn bị hàng rồi") — ĐÃ PUSH `357e51de`, prod chạy từ 09:59 30/11, chưa có lượt sàn thật trên bản mới

Chỉ đụng `backend/src/services/fulfillment/shopee.ts` + test. Không đổi route, không đổi web / mobile, không migration. Làm các mục 1, 2, 3 ở trên (mục 4 bước in và mục 5 CHƯA làm).

| Việc | Trước | Sau |
|---|---|---|
| Gom nhóm kiện (`groupPackagesForMassShip`) | (kho, hãng) | (kho, hãng, **trạng thái kiện** = `order_status/logistics_status` sàn trả sẵn ở `get_order_detail`) — kiện lạc trạng thái tự tách nhóm nhỏ, không làm bẩn mẻ sạch. Mã KHÔNG dựa vào tên trạng thái nào, chỉ cần khác nhau là tách |
| Nhóm bị sàn từ chối cả mẻ kiểu "kiện chưa sẵn" (`isPackageRejectError`: `ready to be shipped` / `not eligible`) | cả nhóm về từng đơn | **chia đôi** gọi lại; chỉ phần còn ≤ `BISECT_MIN_ORDERS` (3) đơn mới đi từng đơn |
| Nhóm bị từ chối cả mẻ kiểu KHÁC (mass API chưa mở, mạng…) | cả nhóm về từng đơn | y như cũ |
| Các nhóm của một gian | vòng `for` nối tiếp | song song `GROUP_CONCURRENCY` = 2 nhóm (tự chọn, sàn không công bố trần; env `FULFILL_SHOPEE_GROUP_CONCURRENCY=1` để về nối tiếp) |
| Đường từng đơn sau lỗi "kiện chưa sẵn" | 3 lượt gọi / đơn | 2 lượt / đơn — mã vận đơn hỏi chung 1 lượt / 50 kiện ở cuối |
| Log khi nhóm bị từ chối | `nhóm N kiện lỗi, lùi về từng đơn` | thêm `[order_status/logistics_status]` của nhóm + dòng mới `bị sàn từ chối cả mẻ, chia đôi` — để biết kiện "chưa sẵn" mang trạng thái gì |

**Ước tính cho đúng lượt của khách (77 đơn Shopee, 1 kiện hỏng trong nhóm 50; CHƯA chạy thật):** trước ≈ 160 lượt gọi sàn; sau ≈ 16 lượt nếu kiện hỏng khác trạng thái (tách được ngay), ≈ 33 lượt nếu cùng trạng thái (phải chia đôi). Thời gian thật phụ thuộc mỗi lượt gọi sàn mất bao lâu (lượt 51 đơn sáng 30/11 cho ≈ 1,2 s / lượt gọi) — đo lại bằng `fulfillment_batches` sau khi lên prod.

**Đã kiểm:** `tsc --noEmit` backend sạch; `fulfillment-mass-ship.test.ts` + `fulfillment-label-readiness.test.ts` + `fulfillment-confirm-skip.test.ts` 38 / 38 (thêm 6 ca: mẻ 50 có 1 kiện hỏng → 49 nhận, chỉ 2 lượt `ship_order` lẻ thay vì 50, không hỏi mã lẻ; kiện khác trạng thái tách nhóm → mẻ sạch đi một lượt; cả nhóm đều hỏng → đủ lý do, không ship đơn nào; 3 nhóm hãng → tối đa 2 nhóm cùng lúc; nhận dạng câu lỗi; gom nhóm theo trạng thái). Sàn MOCK hoàn toàn.

**CHƯA kiểm:** sàn thật (không tự chạy được — `ship_order` không hoàn tác); Shopee có chịu 2 lượt gọi mass cùng lúc cho một gian không; kiện hỏng có thật sự khác trạng thái không (xem log sau khi lên prod).

**Sau khi lên prod cần xem:** log Render `hubsell-backend-sg` từ khóa `mass ship` — dòng `chia đôi` và phần trong ngoặc vuông; `fulfillment_batches` so giây / đơn trước – sau; có dòng `[Shopee] … bị rate limit` nào ở `get_mass_shipping_parameter` / `mass_ship_order` không (có thì đặt `FULFILL_SHOPEE_GROUP_CONCURRENCY=1`).

**Ràng buộc cho "lấy sẵn vận đơn" (anh hỏi 30/11: "Lấy sẵn như thế thì các đơn hủy có trong mẻ đó không"):**

- Lấy sẵn theo TỪNG đơn, KHÔNG ghép sẵn một tệp cho cả mẻ. Tệp in chỉ được ghép lúc người dùng bấm In, từ các đơn lúc đó còn `PROCESSED` / `SHIPPING` — đúng phép lọc `/bulk/labels` đang có (`routes/orders.ts`, đơn `CANCELLED` rơi vào danh sách "không in được").
- Đơn chuyển `CANCELLED` (webhook / đồng bộ) thì xóa luôn bản vận đơn đã lấy sẵn của đơn đó.
- Cái mất so với hôm nay: hôm nay bấm In mới hỏi sàn, nên đơn đã hủy trên sàn mà Hubsell chưa nhận webhook thì còn cửa bị sàn từ chối dựng phiếu (CHƯA kiểm sàn có từ chối thật không). Lấy sẵn thì chỉ còn dựa vào trạng thái trong DB → hở đúng bằng độ trễ webhook. Chưa đo độ trễ này; đo trên `webhook_events` trước khi quyết có cần một lượt `get_order_detail` 50 đơn / lượt lúc bấm In hay không.
- Đơn khách mới XIN hủy (`cancelRequestedAt`, sàn chưa chốt): `/bulk/labels` hôm nay KHÔNG chặn và không cảnh báo — chuyện riêng, có từ trước, không do lấy sẵn gây ra.

## 9. 01/12/2026 — Ô "Sắp xếp" ở bảng Đơn hàng: mới nhất / cũ nhất / theo SKU (web) — MÃ ĐÃ PUSH 01/12 (anh: "Em cứ commit và push lên nhé"); CHỈ MỤC MỚI CHƯA LÊN PROD (tệp migration giữ lại trên máy, chờ dựng tay lúc vắng); chưa thử sàn thật

**Yêu cầu (anh Trung chuyển lời khách đang dùng ShipXanh, kèm ảnh ô sắp xếp của họ):** "thêm các bộ lọc sắp xếp để khách thuận tiện in đơn và các đơn được sắp xếp theo thứ tự bộ lọc: 1. Sắp xếp theo SKU (các đơn 1 sản phẩm có SKU giống nhau thì xếp liền kề nhau) 2. Sắp xếp theo thời gian cũ nhất, mới nhất… đặc biệt không ảnh hưởng tới quá trình chuẩn bị hàng bị chậm". Anh hỏi thêm: "Đơn nhiều sản phẩm mà giống nhau (về SKU và số lượng) thì có cho liền nhau luôn không" → có. Anh chốt: "Làm trên local".

**Nền có sẵn (đọc mã):** web in theo ĐÚNG thứ tự bảng — `selectedOrders` lấy theo thứ tự dòng, `/bulk/labels` ghép theo thứ tự `orderIds`. Nên chỉ cần xếp bảng là phiếu ra theo. Bước chuẩn bị hàng tự gom theo gian / kho / hãng trước khi gọi sàn → thứ tự bảng không đổi số lần gọi sàn.

**Đã làm:**

- `services/order-list.ts`: `?sort=oldest|sku` (`parseOrderListSort`), chỉ nhận ở tab Chờ xử lý / Đã xử lý (`SORTABLE_STATUSES`); tab khác bỏ qua, về mặc định. Ba đường: mặc định (mới nhất), `restOrderIdsOldest`, `restOrderIdsBySku`.
- **Luật "theo SKU":** mỗi đơn có một chữ ký = mọi dòng hàng (`channelSku` + số lượng) xếp theo SKU rồi nối lại. Thứ tự: đơn 1 dòng (theo SKU, rồi số lượng) → đơn nhiều dòng (theo chữ ký, giống hệt nhau thì liền nhau, không phụ thuộc sàn ghi dòng nào trước) → đơn chưa có dòng hàng; cùng chữ ký thì đơn cũ trước. So chuỗi theo byte (`COLLATE "C"`).
- **Khối ghim đầu bảng** (khách xin hủy + hỏa tốc) vẫn đứng trên cùng ở cả ba kiểu, và đi theo kiểu đang chọn: cũ nhất → hỏa tốc cũ trước; theo SKU → `pinnedOrderIdsBySku` (đơn xin hủy trên cùng theo hạn, rồi hỏa tốc gom theo SKU).
- **Chỉ mục mới** `Order_processed_created_idx` (`channelId`, `createdAt`) WHERE `shippingStatus = 'PROCESSED'` — migration `20261201100000_order_processed_created_idx`. ⚠️ **CHƯA COMMIT, CHƯA LÊN PROD (cố ý):** tệp migration + 3 dòng chú thích ở `schema.prisma` còn nằm trên máy, KHÔNG nằm trong commit mã 01/12. Lý do: push tệp này khi prod chưa có chỉ mục thì Render chạy `CREATE INDEX` thường, giữ khóa chặn GHI trên "Order" suốt lúc đọc hết bảng; còn dựng tay `CONCURRENTLY` thì luật của mình là chỉ làm 03:00–05:00 (bài học 25/11). Thứ tự phải làm: (1) lúc vắng dựng tay ở Supabase SQL Editor (lệnh ghi trong tệp migration), kiểm `indisvalid = true`; (2) rồi mới commit + push tệp migration. ⛔ Đừng `git add` thư mục migration này trước bước (1).
- **Trong lúc chưa có chỉ mục** tab Đã xử lý vẫn chạy đủ ba kiểu, chỉ chưa nhanh: đo local không có chỉ mục = 279 ms (mới nhất, cũ nhất), 419 ms (theo SKU) — ngang kiểu mặc định trước khi sửa (309 ms). Tab Chờ xử lý dùng chỉ mục có sẵn từ 04/11 nên nhanh ngay.
- **Viết thẳng hằng trạng thái vào câu lệnh** (`orderListFilterSql(…, { inlineStatus: true })`) ở hai tab này, kể cả câu MẶC ĐỊNH mới nhất trước: qua tham số `$n::"ShippingStatus"` Postgres không chứng minh được câu khớp vị từ chỉ mục một phần nên không dùng chỉ mục. Đây là thay đổi trên đường đang chạy prod (tab Chờ xử lý / Đã xử lý, kiểu mặc định) — em thêm vì số đo dưới đây, anh xem rồi quyết giữ hay bỏ.
- Web `app/orders/page.tsx`: ô chọn "Mới nhất trước / Cũ nhất trước / Theo SKU" chỉ hiện ở hai tab trên, đi liền chữ "N đơn" thành một cụm (màn hẹp thì cả cụm xuống dòng), nhớ theo trình duyệt (`localStorage hubsell.orders.sort`), có trong Chế độ xem đã lưu; nút "Xoá bộ lọc" không đặt lại nó. Ô tìm `min-w-72 → min-w-56`, ô loại đơn `w-48 → w-auto` để thanh lọc còn một dòng ở màn 1440.
- `arrange-shipment-dialog.tsx`: in ngay sau Chuẩn bị hàng nay giữ thứ tự bảng lúc bấm (trước đó in theo `confirmedIds` máy chủ trả, gom theo gian).

**Số đo local 01/12** (một shop giả 3 gian, gian lớn 300.000 đơn đã giao + 12.000 Chờ xử lý + 12.000 Đã xử lý, 3.000 mã SKU; trang 300 dòng; bộ đệm ấm; script tạm đã xóa):

| Tab | Kiểu | Trang 1 | Trang sâu (bỏ 9.000) | Chỉ mục |
|---|---|---|---|---|
| Chờ xử lý | mới nhất — trước khi sửa | 309 ms · 11.722 trang đệm | 306 ms | `Order_channelId_idx` |
| Chờ xử lý | mới nhất — sau khi viết thẳng hằng | 14,5 ms · 64 trang đệm | 196 ms | `Order_auto_arrange_pending_idx` |
| Chờ xử lý | cũ nhất | 16 ms · 50 trang đệm | 162 ms | `Order_auto_arrange_pending_idx` |
| Chờ xử lý | theo SKU | 428 ms · 96.118 trang đệm | 414 ms | + `OrderItem_orderId_idx` |
| Đã xử lý | mới nhất — sau | 13 ms · 64 trang đệm | 140 ms | `Order_processed_created_idx` |
| Đã xử lý | cũ nhất | 14 ms · 50 trang đệm | 150 ms | `Order_processed_created_idx` |
| Đã xử lý | theo SKU | 310 ms · 53.060 trang đệm | 315 ms | + `OrderItem_orderId_idx` |
| Đã xử lý, KHÔNG có chỉ mục mới | mới nhất / cũ nhất / theo SKU | 279 / 279 / 419 ms | — | `Order_channelId_idx` |

Đọc số: hai kiểu theo thời gian nhẹ hơn hiện trạng; "theo SKU" phải đọc dòng hàng của MỌI đơn trong tab mới xếp được nên tốn theo số đơn đang ở tab (13.000 đơn ≈ 0,3–0,4 giây mỗi lần tải / lật trang; shop vài trăm đơn thì không đáng kể). Chưa có cột chữ ký lưu sẵn trên `Order` — chỉ cân nhắc khi có shop thật chậm.

**Đã kiểm:** `tsc --noEmit` backend + frontend sạch; `order-list-db.test.ts` 8 / 8 trên Postgres local (thêm 5 ca: cũ nhất khớp đường Prisma xếp ngược; theo SKU khớp luật viết lại bằng JavaScript trên 7 bộ lọc × 5 phạm vi gian × 6 vị trí trang; đơn giống nhau thành một dải liền; khối ghim theo SKU; tab không cho sắp xếp thì `?sort=` bị bỏ qua). Nhìn trên web local (tài khoản reviewer + 23 đơn mẫu `SAPXEP-*`): ba kiểu ở tab Chờ xử lý và Đã xử lý, tab Tất cả không hiện ô, tải lại trang vẫn nhớ; thanh lọc một dòng ở 1440 / 1536 / 1700, cụm sắp xếp xuống dòng hai ở 1280 / 1366, không tràn ngang; giao diện tối.

**CHƯA kiểm:**

- Sàn thật. Riêng **Shopee tải gộp** (không in kèm phiếu xuất hàng): sàn trả một tệp cho cả nhóm đơn của một gian, đặt ở vị trí đơn đầu tiên của gian → tích đơn của nhiều gian Shopee thì phiếu ra theo KHỐI từng gian; trong một tệp gộp, sàn có giữ đúng thứ tự `order_list` mình gửi không thì chưa biết — phải in thử đơn thật. TikTok / Lazada tải từng đơn nên đúng thứ tự.
- Bấm In thật ở trình duyệt với bảng đã xếp (bước in gọi sàn, local chỉ có sàn giả lập).
- Planner prod có chọn đúng chỉ mục như local không (thống kê bảng khác) — sau khi lên prod chạy `EXPLAIN` một lượt ở Supabase.
- Cỡ màn điện thoại; app mobile KHÔNG đổi (hàng chờ riêng `/process-queue`: hỏa tốc trước, rồi cũ trước).

**Dọn local:** đơn mẫu còn trong database local để anh xem — xóa bằng `npx tsx scripts/_tmp-seed-sapxep.ts --clean` (trong `backend/`), rồi xóa tệp tạm đó. Không commit tệp `_tmp-*`.
