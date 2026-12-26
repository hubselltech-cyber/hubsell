# Tạo flash sale tự động — hiện trạng

> Tệp HIỆN TRẠNG ngắn của tính năng. Số đo trên gian thật, API ba sàn, đối thủ, lý do từng quyết định: [FLASH-SALE-TU-DONG-KHAO-SAT.md](FLASH-SALE-TU-DONG-KHAO-SAT.md).
>
> **Dựng 23–24/12/2026 theo mô hình CHIẾN DỊCH MỘT KHUNG GIỜ; LIVE `df5c5c09` 22:27 24/12/2026 (anh: "Dọn dẹp, commit và push lên nhé"). Trên production đang CHẠY THỬ: tính và ghi lại từng đợt, KHÔNG gửi lệnh ghi lên sàn cho tới khi đặt `FLASH_SALE_MODE=live` cho worker (⛔ em không tự bật). Phép thử sát giờ trên gian nhà đã xong (mục 0), tham số chốt theo số đo (mục 2), kết quả từng đợt ở mục 7b.**
> **TikTok: LIVE `78e3b22d` 12:15 26/12/2026 (mục 7c; anh: "Dọn dẹp commit và push lên đi nhé") — production vẫn CHẠY THỬ, CHƯA gọi lệnh ghi nào của TikTok trên gian thật.** Anh Trung 26/12: "Làm trên local trước em nhé. Shop nào muốn tính năng thì ủy quyền lại thì để họ tự ủy quyền lại" · "Anh yêu cầu tiêu chuẩn làm cũng phải chất lượng cực cao giống như em đã làm với shopee".
> Anh Trung 23/12 tối: "Chia thiết kế, phần nào làm được trước thì làm còn các phần phải đợi kết quả đo thì làm sau. Làm trên local, code gọn gàng sạch sẽ, bao quát chuẩn, tuân thủ mô hình tree, đặc biệt chú trọng tới vấn đề mô hình lớn để tránh vì một vấn đề mà sập cả app".

## 0. Phép thử sát giờ trên gian nhà — ĐÃ XONG 24/12/2026, không còn việc treo trên production

Anh 23/12 tối: "Em cứ thử đo trên darkman đi"; 24/12: "Đo lại đi em". Chạy được ở lần hẹn thứ ba, khung 17:00–19:00 ngày 24/12 (hai lần trước mất vì máy worker deploy lại, tệp `/tmp` và tiến trình hẹn giờ không sống qua deploy). Một phân loại, tồn khuyến mãi 1 cái, giá 75.000 → 67.500 đ. Số đo đầy đủ ở khảo sát mục 7.8.

| Hỏi | Sàn trả lời (đo 24/12) |
| --- | --- |
| Tạo đợt trước giờ chạy 10 phút | Nhận. Tạo 0,27 giây, tạo + thêm sản phẩm 0,9 giây, không phải thử lại |
| Tạo đợt trước giờ chạy 5 phút | Nhận, cũng 0,9 giây. Đợt chạy đúng 17:00 |
| Phân loại có bị từ chối / chờ duyệt | Không. Bật ngay sau khi thêm, lúc đợt chạy vẫn bật |
| Sàn giữ tồn lúc nào | 5 giây sau khi thêm đã thấy giữ 1 |
| Xóa đợt CHƯA chạy | Được. Nhưng 5 giây sau sàn VẪN báo giữ 1 (22/12 đo thì nhả trong 3 giây) → nhả không đều |
| Tắt đợt ĐANG chạy (`update_shop_flash_sale` status 2) | Được. 5 giây sau phần giữ về 0, giá về 75.000 |
| Xóa đợt đang chạy / đã tắt | KHÔNG (`shop_flash_sale_param_error`). Đợt nằm lại ở trạng thái tắt tới hết khung |
| Sàn có chặn nhịp gọi | 16 lệnh, trung vị 110 ms, không lỗi, không vượt hạn mức |

**Dọn xong:** gian nhà không còn đợt sắp / đang chạy (đợt thử đã tắt lúc 17:01, phần giữ 0); máy worker đã xóa ba tệp tạm, không còn tệp `_tmp` trong `scripts`, `git status` = 0, không còn tiến trình hẹn giờ (kiểm 20:51 ngày 24/12). Còn lại trên gian nhà: hai dòng đợt đã kết thúc ở trạng thái tắt (khung 00:00 và 17:00 ngày 24/12) trong danh sách đợt cũ của Kênh người bán, sàn không cho xóa.

**Chưa đo:** tạo đợt dưới 5 phút trước giờ chạy; bật lại đợt đã tắt; sàn nhả tồn sau khi xóa đợt chậm nhất bao lâu; gỡ MỘT sản phẩm khỏi đợt chưa chạy thì nhả lúc nào; đợt có sản phẩm bị sàn từ chối trông thế nào.

## 1. Anh đã chốt gì (23/12/2026)

| Điểm | Nguyên văn / quyết định |
| --- | --- |
| Tên + vị trí | "Tạo flash sale tự động", mục con của Trợ lý vận hành; cấu trúc theo mô hình cây |
| Hai tab sàn | "chắc phải chia 2 tab Shopee và Tiktok" |
| Quy trình một màn | "Chọn khung giờ --> Đặt tên chiến dịch (để mặc định là định dạng ngày giờ) và cho khách chỉnh sửa --> Chọn sản phẩm --> Cài đặt số lượng --> Lưu. Cái này phải thực hiện trên một màn hình luôn" |
| Giá | "có thể giảm theo % hoặc giá tiền đấy là cho nhiều sản phẩm cùng lúc. Tuy nhiên vẫn phải thêm một cột để tùy chỉnh % hoặc số tiền cho từng sản phẩm của khung giờ đó nữa" |
| Sao chép | "Thêm một nút sao chép chiến dịch sang khung giờ khác" |
| Một chiến dịch một khung | "Một khung" — muốn chạy khung khác thì sao chép, mỗi bản sao sửa giá riêng |
| Khung ngày sale | "khung giờ ngày thường và ngày sale trên sàn có thể khác nhau" — đo 23/12: khác HẲN (khảo sát mục 7.7) |
| Đưa lên sàn sát giờ | "Có đặt được thời gian lên flash sale để tránh việc lên quá sớm dẫn tới giữ tồn kho dài không" · "Ví dụ lên trước 5 phút hoặc 10 phút" |
| Tắt chiến dịch lúc đợt đang chạy (24/12) | "Dừng luôn đợt" — tắt hoặc xóa chiến dịch thì Hubsell dừng đợt đang chạy trên sàn; chỉ SỬA chiến dịch thì đợt đang chạy giữ nguyên |
| Câu ở tab sàn chưa mở (24/12, anh xem bản production) | "Cảnh báo màu vàng kia cứ nói là Sắp ra mắt là được rồi" — không nêu lý do kỹ thuật cho khách; lý do thật ghi ở chú thích `data.ts › PLATFORM_NOTE` |
| Kho | "Hiện số âm" · "Mọi sản phẩm" · "Làm chung Flash Sale" — Có thể bán hiện số âm cho mọi sản phẩm, số gửi sàn vẫn kẹp 0 |

Đề xuất của em đã dựng vào bản local, **anh chưa nói có / không**: công tắc "Lặp lại mỗi ngày" (mặc định bật — giữ tính tự động, cách các bên khác gọi là "tự động gia hạn"); chiến dịch ngày thường tự nghỉ vào ngày sale, khách tạo / sao chép chiến dịch riêng cho khung ngày sale (Hubsell không tự ghép sang khung khác).

## 2. Chia thiết kế: làm ngay · chờ đo

**Đã làm ở local (không phụ thuộc kết quả đo):** bảng dữ liệu theo cây; luật khung giờ / giá / rào không lỗ / số lượng; lượt chạy theo chiến dịch (đưa lên sàn đúng mốc, gỡ khi sửa / tắt, nhả khi kho thiếu, đọc lại phần sàn giữ); API; màn một trang; phần kho (Đang giữ, Có thể bán âm, số gửi riêng từng gian); các rào quy mô (mục 6).

**Tham số từng chờ đo — đã chốt theo số đo 24/12 (mục 0):**

| Tham số | Giá trị | Căn cứ |
| --- | --- | --- |
| Các mức "đưa lên sàn trước giờ chạy" + mặc định (`rules.ts › LEAD_MINUTES_OPTIONS`, `LEAD_MINUTES_DEFAULT`) | 5 / 10 / 30 / 60 phút, mặc định 10 — GIỮ | Mốc 5 và 10 phút sàn đều nhận. Mặc định 10 là số tự chọn: còn chỗ cho vài lần thử lại 45 giây |
| Sát giờ tới đâu thì thôi không tạo (`rules.ts › MIN_CREATE_MARGIN_MS`) | 90 giây — GIỮ | Tạo + thêm chỉ ~1 giây. Dưới 5 phút CHƯA đo: sàn từ chối thì đợt ghi lỗi, mất khung đó |
| Nhịp thử lại khi thêm sản phẩm (`flash-sale-api.ts › ADD_ITEMS_RETRY_WAITS_MS`) | gọi ngay, rồi 4, 6, 10, 15 giây — GIỮ | 24/12 gọi ngay là được (hai lần); 22/12 phải chờ 10 giây → giữ thang thử lại |
| Đọc lại phần sàn giữ sau khi tạo / gỡ đợt (`run.ts › RESERVED_WAITS_MS`) | **ĐỔI 24/12:** đọc tới khi số đổi đúng chiều, nhiều nhất 3 lần (giây thứ 4, 10, 20) | Trước đây: tạo thì chờ 3 giây đọc một lần, gỡ thì đọc NGAY. Đo 24/12: 5 giây sau khi xóa sàn vẫn báo số cũ → "Đang giữ" kẹt số cũ, gian đang giữ nhận số đẩy thừa đúng phần lẽ ra đã nhả. Hết 3 lần chưa đổi thì ghi số đọc được, đối soát tồn 6 giờ đọc lại |
| Khách TẮT / XÓA chiến dịch khi đợt đang chạy | **ĐỔI 24/12 (anh: "Dừng luôn đợt"):** lượt chạy kế của worker gửi `update_shop_flash_sale` status 2, dòng đợt thành `STOPPED` ("Đã dừng"), đọc lại phần sàn giữ; khung đó không tạo lại dù bật lại chiến dịch. Chỉ SỬA thì đợt đang chạy giữ nguyên | Sàn CHO tắt đợt đang chạy và nhả tồn trong 5 giây; không cho xóa. Chưa đo bật lại nên không làm bật lại |
| Sản phẩm bị sàn duyệt / từ chối SAU khi thêm | không đọc lại — GIỮ | Phân loại bật ngay sau khi thêm và vẫn bật khi đợt chạy; chưa gặp ca bị từ chối sau |

**TikTok:** LIVE `78e3b22d` 12:15 26/12/2026, xem mục 7c (scope Promotion Modify bật 16:34 25/12/2026; gian ủy quyền trước mốc phải kết nối lại).

**Chưa làm, không thuộc lượt này:** Lazada (chưa gọi thử lệnh nào); báo kết quả từng đợt bằng tiền; nhắc trước ngày sale; bật `FLASH_SALE_MODE=live`.

## 3. Khách thấy gì

Trợ lý vận hành → **Tạo flash sale tự động** (`/operations-assistant/flash-sale`, lá quyền `operations.flash-sale`). MỘT màn:

| Khối | Nội dung |
| --- | --- |
| Đầu trang | Hai tab **Shopee · TikTok** + ô chọn gian (khi có từ hai gian). Tab TikTok (từ 26/12): gian đã có quyền khuyến mãi thì đủ màn như Shopee, gian còn token cũ hiện MỘT hộp với MỘT nút Kết nối lại (mục 7c). |
| Chiến dịch của gian | Mỗi dòng một chiến dịch = một khung giờ: khung (nhãn "ngày sale" nếu là khung ngày sale), tên, lặp lại / chỉ ngày nào, số sản phẩm, lần chạy kế + giờ Hubsell đưa lên sàn, công tắc, Sửa · Sao chép · Xóa. |
| Form tạo / sửa (mở ngay trên màn) | **1** Chọn khung giờ — khung lấy từ sàn, chia nhóm Ngày thường / Ngày sale (kèm ngày), khung đã có chiến dịch thì gạch; công tắc Lặp lại mỗi ngày; ô Đưa lên sàn trước giờ chạy. **2** Tên — tự đặt theo khung giờ, sửa được (Shopee không có trường tên cho đợt → tên chỉ nằm trong Hubsell). **3** Chọn sản phẩm — sản phẩm TRÊN SÀN của gian, tối đa 10. **4** Giá và số lượng — thanh giảm hàng loạt (theo % / theo số tiền + số lượng) cho các dòng đang tích; mỗi dòng có cột Giảm riêng (% hoặc đ), giá Flash Sale, số lượng, lãi mỗi cái; bấm dòng để chỉnh từng phân loại (giá riêng, số lượng riêng, tắt riêng). Chân form: tóm tắt · Sao chép sang khung giờ khác · Hủy · Lưu. |
| Cảnh báo dưới hòa vốn | Phân loại có giá Flash Sale < giá hòa vốn bị LOẠI khỏi đợt; hộp cảnh báo nêu giá cũ → mới, giá hòa vốn, lãi mỗi cái, nút **Vẫn chạy** (cảnh báo, không khóa cứng). |
| Đợt gần đây | Mỗi dòng một lần chiến dịch được đưa lên sàn; bấm xem từng phân loại + lý do sàn từ chối ở đúng phân loại đó. |
| Tổng kho | Cột **Đang giữ** gồm cả phần các gian đang giữ cho Flash Sale (tia chớp + số, rê chuột thấy từng gian). **Có thể bán được ÂM**. Hộp "Bán trên": gian đang giữ ghi "trong đó N giữ cho Flash Sale". |

Màn hình KHÔNG tự tính giá / số lượng / lãi: form chỉ giữ các ô khách đặt, mỗi lần sửa nhờ máy chủ tính lại bằng đúng hàm worker dùng khi gửi sàn (`POST …/preview`).

## 4. Chế độ chạy

| Biến môi trường | Nghĩa |
| --- | --- |
| *(không đặt)* | **CHẠY THỬ** (mặc định): tới mốc, worker tính và ghi lại đợt sẽ tạo (trạng thái `SHADOW`), KHÔNG gửi lệnh ghi nào lên sàn. Màn hình có dải báo "Đang chạy thử". |
| `FLASH_SALE_MODE=live` | Gửi lệnh tạo / gỡ đợt thật lên sàn. ⛔ Em không tự bật. |
| `FLASH_SALE_OFF=1` | Tắt hẳn worker (không cần deploy lại mã). |
| `FLASH_SALE_CONCURRENCY` | Số gian chạy cùng lúc mỗi tiến trình worker (mặc định 20). |
| `FLASH_SALE_SPREAD_SEC` | Rải mốc đưa lên sàn giữa các gian (mặc định 60 giây). |
| `GATEWAY_SHOPEE_FLASH_SALE_PER_SEC` | Trần lệnh Flash Sale Shopee của cả app (mặc định 10 / giây mỗi lệnh). |
| `GATEWAY_TIKTOK_PROMOTION_PER_SEC` | Trần nhóm lệnh khuyến mãi TikTok của MỖI GIAN (mặc định 2 / giây, dồn 4) — từ 26/12. |

Đường lui khi đã bật `live`: xóa biến (về chạy thử) — đợt đã lên sàn giữ nguyên cho tới hết khung; muốn gỡ ngay thì tắt chiến dịch TRƯỚC khi xóa biến (gỡ đợt cần quyền gửi lệnh ghi).

## 5. Cấu trúc (bám `MO-HINH-CAY-SAN-PHAM-SAN.md`, thêm tầng chiến dịch)

Gian → **Chiến dịch (một khung giờ)** → Sản phẩm sàn → Lá. Danh tính là ID sàn; không bước nào khớp bằng chuỗi mã SKU.

| Tầng | Bảng | Giữ gì |
| --- | --- | --- |
| Gian | `flash_sale_channels` (một dòng / gian) | **vé lịch `nextRunAt`**, tỷ lệ phí thật, kết quả lượt gần nhất |
| Chiến dịch | `flash_sale_campaigns`, duy nhất (`channelId`, `slotStartMin`, `slotEndMin`) | tên, khung (phút bắt đầu + kết thúc, giờ Việt Nam), lặp lại / ngày chạy, số phút đưa lên sàn trước, giới hạn mua, bật / tắt |
| Sản phẩm sàn | `flash_sale_campaign_products`, duy nhất (`campaignId`, `itemId`) | giảm theo % hoặc số tiền, số lượng mỗi phân loại, "Vẫn chạy" |
| Lá | `flash_sale_campaign_leaves`, duy nhất (`campaignId`, `externalId`) | chỉ khi khách ghi đè giá / số lượng / tắt riêng |
| Đợt | `flash_sale_sessions`, duy nhất (`channelId`, `timeslotId`) | một lần chiến dịch được đưa lên sàn + từng phân loại; giữ 30 ngày |
| Khung giờ | `flash_sale_time_slots` | khung của sàn, dùng CHUNG cả hệ thống (mã khung giống nhau giữa các gian) |

Ba cột mới ngoài cụm bảng: `ChannelProduct.channelReservedStock` (phần sàn đang giữ của lá — số SÀN trả), `Product.promoHoldQuantity` (Σ phần giữ của các lá đã nối — số dẫn xuất), `Channel.reservedStockCounted` (gian có tính phần giữ vào Đang giữ không).

| Việc | Tệp |
| --- | --- |
| Luật: khung giờ, mốc đưa lên sàn, giá, rào không lỗ, số lượng — hàm thuần | `backend/src/services/flash-sale/rules.ts` |
| Chiến dịch: lưu trọn form, sao chép, bật / tắt, xóa | `services/flash-sale/campaigns.ts` |
| Một lượt chạy của một gian | `services/flash-sale/run.ts` |
| Nạp dữ liệu cho phép tính, tỷ lệ phí thật | `services/flash-sale/data.ts` |
| Phần sàn giữ → Đang giữ (MỘT cửa ghi) | `services/flash-sale/reserved.ts` |
| Kết quả từng đợt: câu gom số đơn / hủy / bán / doanh thu / lãi ước tính | `services/flash-sale/results.ts` |
| Đọc mã đợt của sàn trên dòng đơn Shopee (hàm thuần) + ghi lúc đơn về | `integrations/shopee/order-promo.ts` · `integrations/shopee/service.ts` (trong giao dịch tạo đơn) |
| Bảng thưa dòng đơn mua trong đợt | `flash_sale_order_lines` (migration `20261224213000_flash_sale_order_lines`) |
| Migration (bốn tệp, mỗi tệp chỉ đụng MỘT bảng nóng, lấy khóa có `lock_timeout` + thử lại) | `20261223100000_flash_sale_auto` (cột trên Channel + sáu bảng) · `…100100_flash_sale_product_promo_hold` · `…100200_flash_sale_channel_product_reserved` · `20261224213000_flash_sale_order_lines` |
| Bộ đệm khung giờ | `services/flash-sale/slots.ts` |
| Lớp nói chuyện với sàn | `services/flash-sale/driver.ts` (giao diện) · `shopee-driver.ts` + `integrations/shopee/flash-sale-api.ts` · `tiktok-driver.ts` + `integrations/tiktok/promotion-api.ts` (từ 26/12) |
| Chỗ hai sàn khác nhau (một bảng, mọi nơi đọc chung) | `services/flash-sale/rules.ts › PLATFORM_TRAITS` |
| Worker lên lịch | `workers/flash-sale.ts` |
| API | `routes/flash-sale.ts` → `/api/flash-sale` |
| Kho: Có thể bán âm, số gửi riêng từng gian | `integrations/inventory-push.ts › availableNet, channelPushValue` |
| Web | `frontend/src/components/operations/flash-sale/` |
| Shop thử local | `backend/scripts/dev-seed-flash-sale.ts` |

## 6. Rào quy mô — để một trục trặc của Flash Sale không lan ra cả app

| Mối nguy | Rào đã dựng |
| --- | --- |
| Mọi gian chung giờ khung của sàn, lại đưa lên sát giờ → lệnh dồn vào vài phút trước mỗi khung | Mốc của từng gian lệch cố định 0 … `FLASH_SALE_SPREAD_SEC` giây (chỉ sớm hơn, không muộn hơn). Nhiều gian thì nới con số này — một biến môi trường, không sửa mã. |
| Trần gọi Shopee tính theo APP, dùng chung với đồng bộ đơn và đẩy tồn | Mọi lệnh Flash Sale đi qua cổng gọi sàn với trần RIÊNG (`config/marketplace-read.ts`, mỗi lệnh một xô cho cả app). Dính 429 thì chỉ nhóm lệnh này bị hạ nhịp / lùi; đơn và tồn không bị kéo theo. |
| Quá nhiều gian tới hạn cùng lúc | Làn riêng, số gian chạy cùng lúc có trần (`FLASH_SALE_CONCURRENCY`). Gian sau TRỄ; đợt trễ quá giờ thì bị bỏ (mất một khung không hại gì) — không xếp hàng vô hạn, không dồn. |
| Lịch | Một dòng vé / gian, worker nhặt dòng tới hạn theo chỉ mục `nextRunAt`, giành lượt bằng UPDATE có điều kiện. Không đẩy mỗi khung một việc vào hàng đợi, không dùng pg-boss, không giữ trạng thái trong RAM. |
| Câu đọc database phình theo cả hệ thống | Chiến dịch ≤ 10 sản phẩm, gian ≤ 40 chiến dịch → mọi câu đọc có trần. Không dùng `_count` quan hệ của Prisma (đếm qua `lib/relation-count.ts`). Tỷ lệ phí tính lại nhiều nhất một lần / ngày / gian. Nhật ký đợt giữ 30 ngày. |
| Request của khách chờ sàn | Không đường API nào gọi sàn: chỉ ghi database rồi hẹn worker. Đường ĐỌC không ghi gì. |
| Hai request cùng lúc | Tạo dòng vé bằng một câu `INSERT … ON CONFLICT DO NOTHING` (lỗi upsert song song gặp thật ở local 23/12 khi soi màn, đã có test). Một gian không có hai chiến dịch cùng khung nhờ khóa duy nhất ở database. |
| Lỗi của một gian | Nằm lại ở dòng vé của gian đó (`lastRunError`), lượt kế tự thử lại; không ném ra vòng worker. |
| Sàn lỗi tạm đúng lúc đưa lên | Không ghi dòng đợt, 45 giây sau thử lại nếu còn kịp; quá giờ thì khung tự qua. |
| Ghi nhầm giá lên gian thật | Mặc định chạy thử; khung dự kiến (`du-kien-…`) không bao giờ được gửi sàn; tắt hẳn bằng `FLASH_SALE_OFF=1`. |
| Kho của khách không dùng tính năng | `reservedStockCounted = false` → số đẩy tồn y như trước ngày có tính năng. |
| Test làm bẩn dữ liệu dùng chung | Test đưa khung giờ thẳng vào lượt chạy, không đọc / ghi bảng `flash_sale_time_slots`. |

**Sức chạy — SỐ ƯỚC, chưa đo:** một lượt đưa lên sàn mất khoảng 15–30 giây (tạo đợt → chờ → thêm sản phẩm → đọc lại phần sàn giữ) → mỗi tiến trình worker với 20 gian song song đưa được khoảng 40–80 đợt / phút. Mức đưa lên trước 10 phút, rải 60 giây thì một tiến trình kham được cỡ vài trăm gian cùng một khung. Hơn thế phải nới `FLASH_SALE_SPREAD_SEC` (đổi lại sàn giữ tồn thêm ngần ấy), tăng `FLASH_SALE_CONCURRENCY`, hoặc thêm tiến trình worker. Trần thật của Shopee cho nhóm lệnh này chưa biết (sàn không công bố). Mốc "đưa lên trước 5 phút" là mức chật nhất về tải — càng sát giờ càng ít chỗ rải.

## 7. Luật đang chạy

- **Khung giờ:** nhận diện bằng giờ bắt đầu + giờ kết thúc. Lặp lại = chạy mọi ngày sàn mở đúng khung đó; ngày sale (bộ khung khác) thì chiến dịch ngày thường tự nghỉ.
- **Đưa lên sàn:** giờ chạy − số phút khách đặt − độ lệch của gian. Còn dưới 90 giây tới giờ chạy thì thôi không tạo.
- **Giá:** theo % → làm tròn XUỐNG 100 đ; theo số tiền → trừ đúng số khách nhập. Mức giảm thật phải 5–90 % (luật sàn).
- **Rào không lỗ:** giá hòa vốn = giá vốn ÷ (1 − phí sàn). Phí sàn = Σ sàn khấu trừ ÷ Σ doanh thu của đơn đã quyết toán 30 ngày của chính gian; chưa đủ 1 triệu đồng doanh thu đã quyết toán thì dùng tỷ lệ tạm tính. Chưa có giá vốn → không chặn, ghi "chưa có giá vốn".
- **Số lượng:** số khách đặt cho mỗi phân loại, không vượt số còn bán được lúc đưa lên sàn (lá đã nối kho + bật đồng bộ: theo Có thể bán của Tổng kho; lá chưa nối: tồn sàn trừ phần sàn đang giữ).
- **Tổng kho:** phần sàn giữ cộng vào Đang giữ; gian thường nhận Có thể bán (kẹp 0); gian đang giữ nhận Có thể bán + phần chính nó giữ.
- **Lưới đỡ:** Có thể bán của SKU kho xuống âm → gỡ sản phẩm khỏi các đợt CHƯA chạy để sàn nhả tồn.
- **Sửa chiến dịch:** đợt chưa chạy đã lên sàn được gỡ rồi tạo lại theo cài đặt mới nếu còn kịp giờ. Đợt ĐANG chạy giữ nguyên, bản sửa có hiệu lực từ khung kế.
- **Tắt / xóa chiến dịch (24/12):** đợt chưa chạy được gỡ khỏi sàn; đợt ĐANG chạy bị dừng trên sàn (giá về giá thường, sàn nhả tồn), dòng đợt ghi "Đã dừng", khung đó không tạo lại.
- **Khung khách đã tự tạo đợt trên Kênh người bán:** Hubsell bỏ khung đó, không đụng vào.

Các số 100 đ, 1 triệu đồng, 90 giây, 45 giây, 60 giây rải, 10 lệnh / giây, 20 gian song song, 40 chiến dịch / gian là SỐ TỰ CHỌN.

## 7b. Kết quả từng đợt — số đơn, đơn hủy, lãi (24/12/2026, làm ở local)

Anh Trung 24/12: "Có cách nào để lấy được hiệu quả của chiến dịch không? Kiểu xem chi tiết từng phiên chạy xem ra bao nhiêu đơn, hủy bao nhiêu, lợi nhuận bao nhiêu" · "Anh nghĩ em nên kiểm tra thêm từ API của sàn" · "Rà soát xong cứ dựng local em nhé". Số đo + rà API: khảo sát mục 7.9.

- **Nguồn:** sàn KHÔNG có lệnh báo kết quả theo đợt → gom từ đơn. Dòng đơn Shopee ghi sẵn mã đợt (`promotion_list` loại `in_shop_flash_sale`, đo trên đơn thật). Lúc đơn về, dòng nào mua trong đợt của shop được ghi thêm vào bảng thưa `flash_sale_order_lines` (mã đợt, id lá, số lượng, đơn giá) — KHÔNG gọi thêm lệnh sàn, KHÔNG thêm cột / chỉ mục vào bảng đơn.
- **Không ghép bằng khung giờ:** đơn đặt trong khung + đúng phân loại chưa chắc là đơn Flash Sale (đợt bị dừng giữa khung, hết tồn khuyến mãi thì sàn bán giá thường). Mua vượt giới hạn mua của đợt thì sàn chia hai dòng, chỉ dòng giá khuyến mãi được tính.
- **Khách thấy:** bảng "Đợt gần đây" có thêm Đơn (kèm số hủy / hoàn), Đã bán, Doanh thu, Lãi ước tính (chỉ người được xem số tài chính); bấm vào dòng đợt thấy từng phân loại "bán x / y". Đợt chưa từng lên sàn (chạy thử, bỏ khung, lỗi) hiện gạch.
- **Định nghĩa:** Đơn = mọi đơn có dòng mua trong đợt, kể cả đơn về sau bị hủy / hoàn. Đã bán, Doanh thu, Lãi chỉ tính đơn không ở trạng thái hủy / hoàn (Hubsell gộp hai thứ vào một trạng thái). Doanh thu = số cái × giá trong giỏ.
- **Lãi ước tính** = Doanh thu × (1 − phí sàn của gian) − giá vốn lúc bán — CÙNG công thức với rào không lỗ trên form. Dòng chưa có giá vốn tính như 0 đ, màn ghi "n cái chưa có giá vốn". CHƯA trừ mã giảm giá, phí vận chuyển, quảng cáo; chưa đổi sang số quyết toán thật của từng đơn.
- **Quy mô:** tính lúc đọc bằng MỘT câu gom cho cả trang (tối đa 60 đợt của một gian), đi chỉ mục `(channelId, activityId)` của bảng thưa rồi tra đơn bằng khóa chính; chi tiết một đợt thêm một câu gom theo phân loại. Không lưu sẵn kết quả vì đơn hủy / hoàn tới sau khi đợt hết — khác đề xuất ban đầu "worker tính rồi ghi vào dòng đợt" (số lưu sẵn sẽ cũ).
- **Giới hạn:** chỉ đơn về SAU khi lên bản này mới có mã đợt (không điền bù đơn cũ bằng cách gọi lại sàn). Đợt khách tự tạo trên Kênh người bán cũng được ghi dòng nhưng chưa có màn nào hiện. Chưa lấy lượt nhắc / lượt bấm của sàn. Mức chắc của việc sàn ghi mã đợt: đo MỘT đơn, một gian.
- **TikTok (rà tài liệu 24/12, chưa làm; trường mã khuyến mãi đã đo 29/10: đơn VN KHÔNG có — khảo sát mục 7.9):** chi tiết đơn không có mã khuyến mãi trên dòng hàng; lệnh chi tiết giá đơn (`/order/202407/orders/{id}/price_detail`, Hubsell ĐANG gọi 1 lần / đơn để lấy mã giảm giá của shop) vừa thêm `seller_funded_product_promotions[].activity_id` nhưng thông báo ghi "cho thị trường Mỹ"; báo cáo Analytics chỉ theo ngày / giờ / sản phẩm / SKU, không theo đợt. → Khi làm Flash Sale TikTok: chạy lại `scripts/tiktok-price-detail-probe.ts` một lần xem TikTok đã mở trường đó cho VN chưa; chưa mở thì ước theo khung giờ + SKU + giá và ghi rõ là số ước.

## 7c. TikTok — dựng 26/12/2026, LIVE `78e3b22d` 12:15 26/12/2026 (production đang chạy thử)

**Lên production 26/12:** anh xem ảnh bản local rồi "Dọn dẹp commit và push lên đi nhé". Commit `78e3b22d` (30 tệp, chỉ phần TikTok; `npm run build` web đạt trước khi push), push 12:13, máy chủ báo bản mới ở `/health` lúc 12:15. Đo `/health` 20 lần từ 12:15 tới 12:18: đều 200, chậm nhất 0,28 giây (`/health` không chạm database nên chưa phải bằng chứng database không nghẽn; em không đo database). Web: tệp JS của trang trên app.hubsell.vn có chữ "Đặt giờ chạy"; mở trang thật bằng tài khoản điều hành Hubsell (không có gian nào) thấy tab TikTok bản mới, trang tải được. CHƯA nhìn trên production: gian TikTok thật (hộp Kết nối lại, danh sách chiến dịch), nhật ký worker.

Anh Trung 26/12: "Làm trên local trước em nhé. Shop nào muốn tính năng thì ủy quyền lại thì để họ tự ủy quyền lại" · "tiêu chuẩn làm cũng phải chất lượng cực cao giống như em đã làm với shopee". Quyền Promotion Modify kiểm lại trên Partner Center 10:40 26/12: vẫn bật, 13 quyền hoạt động, 0 chờ xét.

**TikTok khác Shopee ở đâu** — gom một bảng `rules.ts › PLATFORM_TRAITS`; luật tính, bộ chạy, API và màn hình đọc bảng này, không rẽ nhánh theo tên sàn:

| Điểm | Shopee | TikTok | Căn cứ TikTok |
| --- | --- | --- | --- |
| Khung giờ | Sàn định, shop chọn | Shop TỰ ĐẶT giờ bắt đầu / kết thúc trong một ngày (bốn ô chọn giờ phút, bước 5 phút, nút Cả ngày) | Tài liệu Create Promotion Activity: nhận giờ bất kỳ, đợt dài ≥ 10 phút, Flash Sale ≤ 3 ngày |
| Sàn giữ tồn cho đợt | Có, từ lúc tạo | KHÔNG → bỏ hẳn các bước đọc phần sàn giữ, lưới đỡ, tính vào Đang giữ | Đo 23/12 trên 252 gian (khảo sát 7.5) |
| Số lượng mỗi phân loại | Bắt buộc (tồn khuyến mãi) | Được BỎ TRỐNG = không giới hạn; mặc định bỏ trống | 622 / 625 SKU đang chạy không đặt giới hạn (đo 23/12) |
| Số sản phẩm một chiến dịch | 10 (luật sàn) | 30 — SỐ TỰ CHỌN | Sàn cho 10.000 / đợt, 300 SKU / lệnh |
| Mức giảm | 5–90 % (luật sàn) | 1–99 % — chỉ chặn số vô nghĩa | Tài liệu: mức cho phép "varies based on products and regions", sàn tự từ chối từng sản phẩm |
| Giới hạn mua mỗi khách | 0–999, theo sản phẩm | 0–99, theo phân loại | Tài liệu Update Activity Product |
| Sàn từ chối | Theo phân loại | Theo SẢN PHẨM (mọi phân loại của nó ghi cùng lý do) | Lệnh thêm sản phẩm hỏng cả lô, không nói dòng nào → lô lỗi thì gửi lại từng sản phẩm |
| Gỡ đợt chưa chạy / dừng đợt đang chạy | Hai lệnh khác nhau | Cùng một lệnh Deactivate | Tài liệu Deactivate Activity |
| Tên đợt trên sàn | Không có | Tên chiến dịch + ngày chạy, ≤ 50 ký tự, không trùng đợt khác của gian; trùng thì thử lại một lần kèm giờ phút giây | Tài liệu Create (mã 17029004) |
| Kết quả từng đợt (đơn, lãi) | Có | CHƯA có — ẩn bốn cột, ghi một dòng nói rõ | Đơn Việt Nam không mang mã đợt (đo 29/10) |
| Hai chiến dịch một gian | Mỗi khung một chiến dịch | Được chồng giờ, nhưng KHÔNG chung sản phẩm: chặn lúc lưu, nêu tên chiến dịch đang trùng | Mã 17029022 |

**Khách thấy gì thêm:**
- Gian ủy quyền trước 16:35 ngày 25/12/2026 (hoặc chưa ghi mốc): tab TikTok chỉ hiện một hộp "Kết nối lại gian … để dùng Flash Sale tự động" + một nút, bấm là sang thẳng trang ủy quyền của đúng gian đó. Không nhắc ở trang nào khác. Mọi đường GHI của API trả 400 kèm câu nhắc; TẮT chiến dịch thì luôn cho.
- Form: bước 1 "Đặt giờ chạy" (điền sẵn một khoảng giờ chưa có chiến dịch); chiến dịch một ngày chọn ngày bằng ô lịch; ô số lượng trống có chữ "không giới hạn"; hộp Sao chép đặt MỘT khoảng giờ mới, điền sẵn ngay sau chiến dịch gốc.
- Lý do sàn từ chối viết bằng tiếng Việt cho 24 mã lỗi hay gặp (`promotion-api.ts › REASON_BY_CODE`); mã chưa có câu riêng thì giữ câu của sàn kèm mã. Thiếu quyền (mã 105005) → "Gian chưa cấp quyền khuyến mãi cho Hubsell. Vào Kênh bán, bấm Kết nối lại gian."

**Rào quy mô:** TikTok giới hạn theo App × gian nên không có trần chung cả app như Shopee. Mọi lệnh khuyến mãi đi qua cổng gọi sàn với khóa GIAN × nhóm lệnh `/promotion/` (2 lệnh / giây, dồn 4 — số tự chọn trong khoảng TikTok gợi ý 1–3): sàn báo quá tải thì chỉ nhóm lệnh khuyến mãi của gian đó lùi, đơn và tồn của gian không bị kéo theo. Khóa cổng KHÔNG kèm mã đợt (không phình bảng trạng thái). Một đợt = 1 lệnh tạo + 1 lệnh thêm sản phẩm; tệ nhất thêm 30 lệnh từng sản phẩm. Mặc định vẫn CHẠY THỬ như Shopee; khung giờ dựng từ chính chiến dịch nên không có lệnh hỏi khung, không đụng bảng `flash_sale_time_slots`. Không thêm bảng / cột / migration nào.

**Đã kiểm ở máy (26/12 ~11:20):**
- 87 bài test Flash Sale + TikTok đạt (6 tệp), trong đó 42 bài mới: 8 bài luật theo sàn + khung tự đặt, 16 bài lớp gọi lệnh khuyến mãi với sàn giả (dựng lệnh, chia lô 300 SKU, gửi lại từng sản phẩm khi lô lỗi, phân loại lỗi, tên trùng), 3 bài mốc quyền, 15 bài trọn lượt chạy gian TikTok trên DB local (chưa tới mốc, tới mốc, không giới hạn, hôm sau, chiến dịch một ngày, chạy thử, sàn từ chối một / mọi sản phẩm, lỗi tạm, tắt / xóa lúc chưa chạy và đang chạy, các rào lúc lưu, sao chép). 45 bài có từ trước (41 của Shopee + 4 mốc quyền sửa tồn) vẫn đạt sau khi tách driver và đổi chữ ký hàm.
- Chạy cùng cổng gọi sàn, làn nhịp TikTok, đẩy tồn, `no-module-state`, `no-relation-count`: 13 tệp, 195 bài đạt (chạy lại sau lần sửa cuối).
- Kiểm kiểu backend + web sạch, `npm run build` backend sạch, `npm run build` web đạt (~11:35 26/12, sau khi tắt máy chủ dev), eslint thư mục màn + hai tệp web đụng tới sạch.
- Nhìn màn thật ở local (shop thử, `scripts/dev-seed-flash-sale.ts` đã thêm hai gian TikTok): hộp Kết nối lại; danh sách ba chiến dịch; form sửa 5 sản phẩm (không giới hạn, tên / phân loại / mã SKU rất dài, dưới hòa vốn, chưa có giá vốn, hết hàng); đặt giờ sai → báo đỏ; trùng giờ chiến dịch khác → báo đỏ; nhật ký đợt + chi tiết đợt có sản phẩm bị sàn từ chối. 1440 và 1280 không cuộn ngang, 375 và 320 không tràn; giao diện tối ổn.
- Bấm thật qua giao diện: Thêm sản phẩm → Lưu bị chặn vì chung sản phẩm với chiến dịch chồng giờ (câu báo nêu đúng tên chiến dịch) → đổi giờ → Lưu được; Sao chép (giờ chồng với gốc thì nút tắt + báo, giờ khác thì tạo được). Tab Shopee + form Shopee mở lại vẫn như cũ.

**CHƯA đo / chưa kiểm — phải đo trên gian thật TRƯỚC khi cho gửi lệnh ghi (cùng cách đã làm với Shopee ở mục 0):**
1. Chưa gọi lệnh ghi nào của TikTok. Tên trường, mã lỗi, luồng tạo → thêm → dừng đều theo tài liệu.
2. Trần `quantity_limit`: tài liệu ghi "số nguyên dương hoặc -1", nhưng câu của mã lỗi 17029050 ghi 1–99. Hubsell đang cho tới 1.000.
3. Lệnh thêm sản phẩm lỗi thì cả lô có bị bỏ không (mã đang coi là có, và gửi lại từng sản phẩm).
4. Trạng thái đợt sau khi thêm sản phẩm (tài liệu: DRAFT → NOT_START); đợt rỗng có Deactivate được không.
5. **Mã 17029022** (một sản phẩm không nằm trong hai đợt sắp / đang chạy): áp theo KHOẢNG GIỜ hay theo TRẠNG THÁI. Nếu theo trạng thái thì hai chiến dịch nối giờ nhau chung sản phẩm (09–11 và 11–13), và chiến dịch Cả ngày lặp lại mỗi ngày, sẽ bị từ chối ở đợt sau vì đợt trước chưa hết lúc Hubsell tạo đợt kế. Hiện xử lý: sản phẩm đó ghi "bị sàn từ chối" kèm lý do, đợt vẫn lên với sản phẩm còn lại.
6. Sàn nhận đợt tạo trước giờ chạy sát tới đâu; ký tự tên đợt (đang đổi gạch dài thành gạch thường).
7. Nút Kết nối lại chưa bấm tới trang TikTok thật (local không có app key); hộp Xóa / công tắc bật tắt của tab TikTok chưa bấm qua giao diện (đã có test máy chủ). Safari / Firefox / cảm ứng chưa thử.
8. Kết quả từng đợt cho TikTok chưa làm. Hai nguồn có thể dùng: `used_quantity` trong Get Activity (chỉ khi có đặt giới hạn số lượng), hoặc ước theo khung giờ + SKU + giá (ghi rõ là số ước).
9. Lệnh Republish (TikTok khuyên dùng thay vì tạo lại) chưa dùng: nó giữ nguyên mã đợt nên nhật ký theo ngày sẽ dồn vào một đợt.

## 8. Đã kiểm / chưa kiểm (23/12/2026 tối, bổ sung 24/12)

**Bổ sung 24/12 tối:** sau khi sửa cách đọc lại phần sàn giữ: 32 bài test Flash Sale đạt (thêm bài "sàn nhả tồn chậm sau khi gỡ đợt"), cùng test đẩy tồn + `no-module-state` + `no-relation-count` là 5 tệp, 93 bài; kiểm kiểu + `npm run build` backend sạch. Phép thử với Shopee thật (mục 0) chạy bằng script riêng, CHƯA phải mã tính năng.

**Bổ sung 24/12 ~21:05 — dừng đợt đang chạy:** 34 bài test Flash Sale đạt (thêm 2 bài: tắt chiến dịch lúc đợt đang chạy → dừng trên sàn, phần giữ về 0, bật lại không tạo lại khung đó; sửa thì giữ nguyên, xóa thì dừng), cùng lượt 5 tệp 95 bài; kiểm kiểu backend + web, `npm run build` backend, eslint thư mục màn Flash Sale đều sạch. Nhìn màn thật ở local (dựng tay một đợt đang chạy cho shop thử, xong đã xóa): bấm tắt công tắc → hộp hỏi lại nêu đúng khung + tên chiến dịch → báo "Đã tắt. Hubsell đang dừng đợt…" → nhật ký đợt hiện "Đang dừng"; đợt `STOPPED` hiện "Đã dừng" kèm ghi chú; 1440 px không tràn ngang. CHƯA kiểm: lệnh dừng qua mã tính năng với Shopee thật (lệnh sàn thì đã đo ở mục 0); hộp hỏi lại của nút Xóa lúc đợt đang chạy chưa bấm qua giao diện; hộp hỏi lại đang là hộp của trình duyệt (như nút Xóa có sẵn).

**Bổ sung 24/12 ~21:50 — kết quả từng đợt:** 41 bài test Flash Sale đạt (thêm 7: 4 bài đọc mã đợt trên dòng đơn — đúng khuôn đo thật, Flash Sale của sàn không lấy, mua vượt giới hạn, cộng dồn; 3 bài câu gom trên DB local — đơn hủy, thiếu giá vốn, không lẫn đợt khác / gian khác, số bán từng phân loại); cùng lượt 6 tệp 102 bài; kiểm kiểu backend + web, `npm run build` backend, eslint thư mục màn đều sạch. Nhìn màn thật ở local (script seed thêm 7 đơn mẫu cho đợt hôm qua): 7 đơn, 1 hủy / hoàn, bán 10, 1.431.000 đ, lãi ước tính 701.280 đ, "1 cái chưa có giá vốn" — khớp tính tay; bấm dòng thấy "bán 10 / 10"; 1440 và 1280 không cuộn ngang, 375 cuộn trong khung, giao diện tối ổn. CHƯA kiểm: đơn Shopee thật đi qua đường ghi mới (chỉ test hàm đọc + câu gom; đường ghi nằm trong giao dịch tạo đơn, chưa có test riêng); câu gom chưa đo kế hoạch truy vấn trên production; bộ test tích hợp có chữ "Shopee" còn 2 bài đỏ không thuộc phần này (`ads-rows-ledger-db` đỏ theo dữ liệu DB local; `hubsell-ads` chỉ đỏ khi chạy chung, chạy riêng đạt).

**Đã kiểm ở máy:**
- 31 bài test mới đạt: 17 bài luật (khung giờ kể cả ca ngày sale, mốc đưa lên sàn, giá theo % / số tiền, rào không lỗ, số lượng), 14 bài trọn lượt chạy với sàn giả trên DB local (chưa tới mốc thì không tạo, tới mốc tạo đúng một đợt, phần giữ vào Đang giữ, số gửi riêng từng gian, chạy thử, khung đã có đợt, sát giờ thì thôi, sàn lỗi tạm rồi thử lại, sửa chiến dịch, lưới đỡ, hết khung, tắt, sao chép, tạo dòng vé song song, các rào lúc lưu).
- Test đẩy tồn có sẵn + `no-module-state` + `no-relation-count` đạt (cùng lượt: 5 tệp, 92 bài). Kiểm kiểu backend + frontend sạch, `npm run build` backend sạch, eslint các tệp web đụng tới sạch.
- Nhìn màn thật ở local (shop thử): danh sách chiến dịch + nhật ký đợt, form sửa chiến dịch 6 sản phẩm (dưới hòa vốn, chưa có giá vốn, hết hàng, bung phân loại, hộp cảnh báo), form tạo mới (tên tự đặt theo khung), nhóm khung ngày sale; giao diện tối; 1440 / 1280 / 375 px không tràn ngang.
- Bấm thật qua giao diện ở local: mở hộp Thêm sản phẩm → tích một sản phẩm → Thêm → **Lưu chiến dịch** (báo "Đã lưu", danh sách lên 7 sản phẩm); **Sao chép sang khung giờ khác** (chọn 17:00–19:00 → "Đã tạo 1 chiến dịch mới", dòng mới hiện trong danh sách, khung đã dùng bị gạch trong hộp chọn).

**Chưa kiểm:**
- Chưa chạy mã tính năng với Shopee thật (phép thử mục 0 dùng script riêng, cùng các lệnh sàn).
- Chưa bấm qua giao diện: Xóa chiến dịch, công tắc bật / tắt ở danh sách, nút "Vẫn chạy", sửa giá riêng một phân loại (các đường đó mới qua test máy chủ + kiểm kiểu).
- `next build` của web chưa chạy (đang mở máy chủ dev). Safari / Firefox / cảm ứng chưa thử.
- Bộ test kho cả thư mục có 7 bài đỏ ở 4 tệp sổ cái / xóa gian trên DB local (`ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`, `realized-pnl-ledger-db`) — không đụng tới mã vừa sửa, nhưng CHƯA chạy trên bản gốc để chứng minh đỏ từ trước.
- Tồn khuyến mãi tối thiểu theo ngành hàng chưa kiểm trước khi gửi — sàn từ chối thì lý do hiện ở phân loại đó.

Bản dựng đầu (23/12 sáng: bật công tắc theo gian, chạy mãi, ba tab) đã được thay hẳn; không còn mã của nó trong cây.

## 9. Việc cần anh quyết / làm

1. Xem bản local mới; nói có / không với công tắc "Lặp lại mỗi ngày" và cách xử lý ngày sale (chiến dịch ngày thường tự nghỉ, tạo riêng cho khung ngày sale).
2. Lazada: tab "chưa mở" hay ẩn hẳn như hiện giờ.
3. ~~TikTok: bật scope Promotion Modify~~ — ĐÃ BẬT 16:34 25/12/2026 (Sửa đổi khuyến mãi, `seller.promotion.write`, Scope ID 435012), anh Trung: "Đã đăng nhập, bật đi". Trang Quản lý phạm vi: hoạt động 12 → 13, đang xem xét 0, tải lại trang vẫn giữ; không hiện hộp đòi xét duyệt. KHÔNG bấm "Công bố thay đổi" (lần Product Modify 12/10 hộp này báo danh sách trống). Kiểm lại 26/12 10:40: vẫn bật, hoạt động 13, đang xem xét 0. Chưa thử bằng token thật. Khi làm phần TikTok: thêm mốc `2026-12-25T09:35:00Z` vào `integrations/tiktok/scopes.ts` (khuôn `TIKTOK_PRODUCT_WRITE_SCOPE_AT`) để nhắc gian ủy quyền trước mốc Kết nối lại.
4. ~~Lên production~~ — LIVE `df5c5c09` 22:27 24/12/2026: worker áp cả BỐN migration trong một giây (22:26:43), web lên 22:27; worker ghi "[Flash-sale] BẬT — chế độ chạy thử"; trang mở được trên app.hubsell.vn (tài khoản Chủ Shop Hubsell: 2 gian Shopee, 3 gian TikTok, chưa có chiến dịch); 5 phút sau deploy không có lỗi `P2028` mới, `/health` 0,2 giây. Còn lại: mặc định chạy thử → soi → đặt `FLASH_SALE_MODE=live` cho worker.
5. App mobile đang chạy sẽ hiện "bán được −6" dạng chữ thường ngay khi máy chủ lên bản này; tô đỏ + phần Flash Sale trên app đi bản build sau.
6. Chưa làm: báo kết quả từng đợt bằng tiền; gói nào được dùng (hiện mọi gói).
7. ~~Khách tắt chiến dịch lúc đợt đang chạy~~ — anh chốt 24/12 "Dừng luôn đợt", đã làm ở local (mục 2). Em áp luôn cho XÓA chiến dịch (đợt mất chủ mà vẫn chạy thì khó hiểu) — anh không ưng thì nói, sửa một dòng điều kiện ở `run.ts`.
8. Kết quả từng đợt (mục 7b): anh xem bản local; nói nếu muốn lãi theo số quyết toán thật của đơn thay cho ước tính, hoặc muốn thêm lượt nhắc / lượt bấm của sàn.
9. **TikTok (mục 7c, LIVE `78e3b22d` 12:15 26/12/2026):** (a) ~~anh xem bản local~~ đã xem; (b) ~~cho commit + push~~ đã lên: khách thấy tab TikTok, gian token cũ thấy hộp Kết nối lại, worker vẫn chạy thử; (c) Kết nối lại gian and.not.or để em đo 9 điểm "chưa đo" bằng một đợt thử nhỏ trên gian nhà trước khi nghĩ tới `FLASH_SALE_MODE=live`; (d) có đồng ý ba số tự chọn: 30 sản phẩm / chiến dịch, số lượng mặc định bỏ trống (không giới hạn), bước chọn giờ 5 phút.
