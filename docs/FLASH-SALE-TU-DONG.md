# Tạo flash sale tự động — hiện trạng

> Tệp HIỆN TRẠNG ngắn của tính năng. Số đo trên gian thật, API ba sàn, đối thủ, lý do từng quyết định: [FLASH-SALE-TU-DONG-KHAO-SAT.md](FLASH-SALE-TU-DONG-KHAO-SAT.md).
>
> **★ TỪ 29/12/2026: SHOPEE GỬI SÀN THẬT theo mặc định của mã (anh Trung: "Làm trọn vẹn, push lên cho khách dùng thật luôn"), TikTok vẫn chạy thử — mục 4 + 8b. Các câu "production đang chạy thử" bên dưới là hiện trạng trước ngày này.**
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
| Form tạo / sửa (mở ngay trên màn) | **1** Chọn khung giờ — khung lấy từ sàn, chia nhóm Ngày thường / Ngày sale (kèm ngày), khung đã có chiến dịch thì gạch; công tắc Lặp lại mỗi ngày; ô Đưa lên sàn trước giờ chạy. **2** Tên — tự đặt theo khung giờ, sửa được (Shopee không có trường tên cho đợt → tên chỉ nằm trong Hubsell). **3** Chọn sản phẩm — sản phẩm TRÊN SÀN của gian, tối đa 10. **4** Giá và số lượng — thanh áp hàng loạt hai hàng (mức giảm: theo % / theo số tiền · số lượng: theo số lượng / theo % tồn kho) cho các dòng đang tích; mỗi dòng có cột Giảm riêng (% hoặc đ), giá Flash Sale, số lượng (cái hoặc %), lãi mỗi cái; bấm dòng để chỉnh từng phân loại (giá riêng, số lượng riêng, tắt riêng). Chân form: tóm tắt · Sao chép sang khung giờ khác · Hủy · Lưu. |
| Cảnh báo dưới hòa vốn | Phân loại có giá Flash Sale < giá hòa vốn bị LOẠI khỏi đợt; hộp cảnh báo nêu giá cũ → mới, giá hòa vốn, lãi mỗi cái, nút **Vẫn chạy** (cảnh báo, không khóa cứng). |
| Đợt gần đây | Mỗi dòng một lần chiến dịch được đưa lên sàn; bấm xem từng phân loại + lý do sàn từ chối ở đúng phân loại đó. |
| Tổng kho | Cột **Đang giữ** gồm cả phần các gian đang giữ cho Flash Sale (tia chớp + số, rê chuột thấy từng gian). **Có thể bán được ÂM**. Hộp "Bán trên": gian đang giữ ghi "trong đó N giữ cho Flash Sale". |

Màn hình KHÔNG tự tính giá / số lượng / lãi: form chỉ giữ các ô khách đặt, mỗi lần sửa nhờ máy chủ tính lại bằng đúng hàm worker dùng khi gửi sàn (`POST …/preview`).

## 4. Chế độ chạy

| Biến môi trường | Nghĩa |
| --- | --- |
| *(không đặt)* | **Theo từng sàn** (`rules.ts › PLATFORM_TRAITS.liveByDefault`, từ 29/12/2026): **Shopee GỬI SÀN THẬT** (lệnh ghi đã gọi thật trên gian nhà 22, 24, 29/12); **TikTok CHẠY THỬ** (chưa gọi lệnh ghi nào trên gian thật): tới mốc chỉ tính và ghi lại đợt (trạng thái `SHADOW`), gian TikTok thấy hộp vàng "Gian này đang chạy thử". |
| `FLASH_SALE_MODE=shadow` | **ĐƯỜNG LUI:** ép MỌI sàn về chạy thử, không cần deploy lại mã. Đợt đã lên sàn giữ nguyên tới hết khung. |
| `FLASH_SALE_MODE=live` | Ép mọi sàn gửi thật, kể cả TikTok. ⛔ Không đặt khi TikTok chưa đo xong chín điểm ở mục 7c. |
| `FLASH_SALE_OFF=1` | Tắt hẳn worker (không cần deploy lại mã). |
| `FLASH_SALE_CONCURRENCY` | Số gian chạy cùng lúc mỗi tiến trình worker (mặc định 20). |
| `FLASH_SALE_SPREAD_SEC` | Rải mốc đưa lên sàn giữa các gian (mặc định 60 giây). |
| `GATEWAY_SHOPEE_FLASH_SALE_PER_SEC` | Trần lệnh Flash Sale Shopee của cả app (mặc định 10 / giây mỗi lệnh). |
| `GATEWAY_TIKTOK_PROMOTION_PER_SEC` | Trần nhóm lệnh khuyến mãi TikTok của MỖI GIAN (mặc định 2 / giây, dồn 4) — từ 26/12. |

Đường lui: đặt `FLASH_SALE_MODE=shadow` cho worker (và web, để màn hiện đúng hộp chạy thử) — đợt đã lên sàn giữ nguyên cho tới hết khung; muốn gỡ ngay thì tắt chiến dịch TRƯỚC khi đặt biến (gỡ đợt cần quyền gửi lệnh ghi). Gian vừa chuyển từ chạy thử sang gửi thật: dòng chạy thử của khung chưa tới được bỏ để tạo đợt thật nếu còn kịp giờ.

## 5. Cấu trúc (bám `MO-HINH-CAY-SAN-PHAM-SAN.md`, thêm tầng chiến dịch)

Gian → **Chiến dịch (một khung giờ)** → Sản phẩm sàn → Lá. Danh tính là ID sàn; không bước nào khớp bằng chuỗi mã SKU.

| Tầng | Bảng | Giữ gì |
| --- | --- | --- |
| Gian | `flash_sale_channels` (một dòng / gian) | **vé lịch `nextRunAt`**, tỷ lệ phí thật, kết quả lượt gần nhất |
| Chiến dịch | `flash_sale_campaigns`, duy nhất (`channelId`, `slotStartMin`, `slotEndMin`) | tên, khung (phút bắt đầu + kết thúc, giờ Việt Nam), lặp lại / ngày chạy, số phút đưa lên sàn trước, giới hạn mua, bật / tắt |
| Sản phẩm sàn | `flash_sale_campaign_products`, duy nhất (`campaignId`, `itemId`) | giảm theo % hoặc số tiền (`discountMode` + `discountValue`), số lượng mỗi phân loại theo số cái hoặc % tồn kho (`stockMode` + `promoStock`, mục 8c), "Vẫn chạy" |
| Lá | `flash_sale_campaign_leaves`, duy nhất (`campaignId`, `externalId`) | chỉ khi khách ghi đè giá / số lượng / tắt riêng — số ghi đè luôn là số tuyệt đối (giá bằng đồng, số lượng bằng cái) |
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
- **Giá:** mức giảm khách đặt trừ từ giá ĐANG BÁN: theo % → làm tròn XUỐNG 100 đ; theo số tiền → trừ đúng số khách nhập. Giá Flash Sale phải thấp hơn giá đang bán (rào của Hubsell, sàn không chặn). Mức giảm thật phải 5–90 % **so với giá gốc** ở Shopee (luật sàn, đo 29/12 — mục 8b); chưa có giá gốc thì so với giá đang bán. *(Sửa ở local 29/12, chưa lên production.)*
- **Rào không lỗ:** giá hòa vốn = giá vốn ÷ (1 − phí sàn). Phí sàn = Σ sàn khấu trừ ÷ Σ doanh thu của đơn đã quyết toán 30 ngày của chính gian; chưa đủ 1 triệu đồng doanh thu đã quyết toán thì dùng tỷ lệ tạm tính. Chưa có giá vốn → không chặn, ghi "chưa có giá vốn".
- **Số lượng:** số khách đặt cho mỗi phân loại, không vượt số còn bán được lúc đưa lên sàn (lá đã nối kho + bật đồng bộ: theo Có thể bán của Tổng kho; lá chưa nối: tồn sàn trừ phần sàn đang giữ). Đặt theo **% tồn** (mục 8c, ở local từ 29/12): phần nguyên của số còn bán được × %; ra dưới 1 cái thì phân loại không vào đợt.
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

## 8b. Hai ca khách 29/12/2026 — đã tra, CHƯA sửa mã (ghi 13:14 29/12)

Anh Trung 29/12: "kiểm tra lại các vấn đề của khách gặp phải khi dùng tính năng Flash sale… tìm ra nguyên nhân từ đâu, kiểm tra quy trình và pháp lý của sàn từ đó đối chiếu lại với Hubsell rồi đưa ra phương án fix". Tra bằng câu SQL chỉ đọc trên production (chỉ các bảng `flash_sale_*` + lá của hai chiến dịch) và tài liệu Shopee; không gọi lệnh sàn nào.

**Hai triệu chứng**

| Khách | Kêu gì | Số trên production |
| --- | --- | --- |
| Khách `…fd7gm` (1 gian Shopee) | "Bật trên hub khung 0–2h đêm… trong shop không thấy có" | Hai chiến dịch lặp lại (00:00–02:00, 02:00–09:00) tạo 20:30 ngày 28/12. Worker tính đúng mốc (23:49 và 01:49), ghi hai dòng đợt CHẠY THỬ, không có mã đợt của sàn. Mỗi đợt 6 sản phẩm / 19 phân loại đạt, 3–4 sản phẩm bị loại vì "Mức giảm phải từ 5% đến 90%" |
| Khách `…t3n21y` (2 gian Shopee, 1 gian TikTok) | "Giảm thêm 1k so với giá đang bán… nó bắt lỗi không đủ 5%", bên ShipXanh tạo được | Không có chiến dịch nào được lưu |

**Nguyên nhân 1 — production vẫn CHẠY THỬ.** Cả hệ thống có 11 dòng đợt (8 bị bỏ, 3 chạy thử), không dòng nào có mã đợt của sàn: Hubsell chưa từng gửi lệnh tạo Flash Sale nào cho gian khách. Màn có dải "Đang chạy thử… chưa gửi lên sàn" nhưng khách không đọc ra nghĩa "chưa hoạt động". Bốn gian đang có chiến dịch: ba gian khách, một gian nhà.

**Nguyên nhân 2 — mức giảm 5 % tính trên sai giá gốc.**
- Hubsell lưu `ChannelProduct.price` = `current_price` của Shopee (`marketplace/adapters/shopee-adapter.ts`). Tài liệu Shopee `get_item_base_info`: "If product under a onging promotion, current_price will be the promotion price" → với shop đang chạy Chương trình giảm giá hằng ngày, đây là giá ĐÃ giảm.
- `rules.ts › planLeaf` tính mức giảm = (giá này − giá Flash Sale) ÷ giá này, dưới 5 % thì loại.
- Khách `…fd7gm`: giảm 10.000 đ; giá 189.000 / 199.000 thì 5,0–5,3 % (đạt), giá 209.000 / 219.000 thì 4,6–4,8 % (loại). Gian nhà ANO cũng vậy: 10.000 trên 269.000 = 3,7 %, tám đợt liền 25–28/12 đều bị bỏ.
- Luật sàn theo tài liệu: `get_item_criteria` trả `min_discount` / `max_discount` (đo 21/12: 5–90 %) và `need_lowest_price` ("lower than lowest price in last 7 days (exclude Shopee Flash Deals)"); dòng sản phẩm trong đợt (`get_shop_flash_sale_items`) chỉ có `original_price` + `input_promotion_price`. Tài liệu API và trang Seller Education Hub (SG, bài 672, đọc 29/12) KHÔNG nói rõ phần trăm tính trên giá nào → đã đo bằng lệnh ghi trên gian nhà, xem khối ✅ ngay dưới.

**✅ ĐÃ ĐO 13:17–13:24 ngày 29/12 trên gian nhà ANO (anh: "Thử trên ANO") — đừng đo lại.** Sản phẩm `…15439`, hai phân loại, giá gốc 350.000, giá đang bán 269.000 (đang trong Chương trình giảm giá của shop, giảm 23 %). Ba đợt thử ở ba khung xa nhất (11/01/2027 15:00, 17:00, 19:00), tồn khuyến mãi 1 cái, mỗi đợt xóa ngay sau khi đọc:

| Giá Flash Sale gửi lên | So giá gốc 350.000 | So giá đang bán 269.000 | Sàn trả lời |
| --- | --- | --- | --- |
| 268.000 | giảm 23,4 % | thấp hơn 1.000 đ (0,4 %) | NHẬN |
| 269.000 | giảm 23,1 % | bằng | NHẬN |
| 300.000 | giảm 14,3 % | CAO hơn 31.000 đ | NHẬN |
| 332.500 | giảm đúng 5,0 % | cao hơn | NHẬN |
| 333.000 | giảm 4,86 % | cao hơn | TỪ CHỐI: "Not meet the Promotion Price criteria" |
| 340.000 | giảm 2,9 % | cao hơn | TỪ CHỐI, cùng câu |

Kết luận đo được:
- **Mức giảm 5 % tính trên GIÁ GỐC** (`original_price`), ranh giới đúng 5,0 %. Giá đang bán không tham gia điều kiện này. Khách nói đúng; luật trong `planLeaf` sai mốc.
- Dòng sản phẩm trong đợt sàn ghi `original_price` = 350.000, không phải giá đang bán.
- **Sàn KHÔNG chặn giá Flash Sale cao hơn giá đang bán** (300.000 được nhận trong khi đang bán 269.000) → rào "giá Flash Sale phải thấp hơn giá đang bán" Hubsell phải tự dựng, sàn không đỡ.
- Phân loại bị từ chối vẫn nằm lại trong đợt ở trạng thái tắt (`status 0`), sàn tự điền giá = giá gốc, tồn khuyến mãi = cả tồn, nhưng KHÔNG giữ tồn (phần giữ 0).
- Dọn: ba đợt đã xóa (sàn báo xóa được), phần sàn giữ về 0, tồn hai phân loại về 171 và 67 như trước khi thử; máy worker không còn tệp tạm, `git status` = 0 (kiểm 13:24). Script có lệnh ghi chỉ nằm ở scratchpad.
- Chưa đo: điều kiện "thấp hơn giá thấp nhất 7 ngày" (gian này không bị áp); ngành hàng khác có mức tối thiểu khác 5 % không (đọc `get_item_criteria` của từng gian mới biết); sản phẩm KHÔNG có chương trình giảm giá thì giá gốc = giá đang bán nên luật cũ vẫn đúng cho ca đó.

**Rủi ro cùng gốc, lộ ra khi bật gửi sàn thật (chưa xảy ra):** lúc đợt đang chạy, `current_price` chính là giá Flash Sale (đo 24/12: 75.000 → 67.500 lúc 17:01). Chiến dịch nối khung (khách `…fd7gm` có 00–02 rồi 02–09 cùng sản phẩm) tạo đợt sau lúc đợt trước đang chạy; nếu lượt đồng bộ sản phẩm kịp ghi giá Flash Sale vào `price` thì đợt sau giảm chồng lên giá đã giảm. Chưa kiểm lượt đồng bộ giá chạy dày tới đâu.

**Thấy thêm, chưa kiểm:** tỷ lệ phí thật đang lưu của bốn gian là 29–42 % (tỷ lệ tạm tính 11–12 %). Nó nâng giá hòa vốn và hạ "lãi mỗi cái" trên form. Chưa biết số này đúng (sàn khấu trừ gồm cả ship, mã giảm giá, quảng cáo) hay công thức đang gom thừa.

**Phương án sửa (đề xuất, ⏳ anh chốt) — theo cây Gian → Chiến dịch → Sản phẩm sàn → Lá:**

| Tầng | Việc | Rào quy mô |
| --- | --- | --- |
| Lá (dữ liệu) | Thêm cột `ChannelProduct.originalPrice` (cho phép trống), lượt đồng bộ sản phẩm có sẵn ghi `original_price` từ đúng phản hồi đang đọc | Không thêm lệnh gọi sàn, không script điền bù; cột trống thì lùi về `price`. Migration một bảng nóng theo khuôn `lock_timeout` + thử lại |
| Luật (`rules.ts`) | Thêm một dòng ở `PLATFORM_TRAITS`: mức giảm tối thiểu so với giá nào (Shopee: giá gốc). `planLeaf` nhận cả giá gốc lẫn giá đang bán: phần trăm tính trên giá gốc; giá Flash Sale phải THẤP hơn giá đang bán; "giảm theo số tiền" vẫn trừ từ giá đang bán (đúng thói quen "bớt 1k") | Hàm thuần, không rẽ nhánh theo tên sàn; màn xem trước và worker dùng chung nên số trên màn = số gửi sàn |
| Đợt (`run.ts`) | Chốt giá nền của lá lúc tạo đợt không lấy giá đang là giá Flash Sale của đợt Hubsell đang chạy (dùng `listPrice` đã ghi trong dòng đợt đang chạy của chính lá đó) | Đọc thêm tối đa một dòng đợt đang chạy của gian, có trần |
| Gian (vận hành) | Công tắc gửi sàn thật THEO GIAN (danh sách cho phép) thay cho một biến chung cả hệ thống, để mở dần: gian nhà → ba gian khách đang chờ → mọi gian | Sai một gian không lan; đường lui từng gian |
| Màn | Gian còn chạy thử: hộp vàng đầu trang nói thẳng "Chưa tạo Flash Sale trên Shopee" + dòng đợt ghi "Chạy thử — chưa lên sàn"; câu loại vì mức giảm nêu giá gốc, giá đang bán, mức giảm thật | Chỉ chữ, không thêm câu đọc |

**Thứ tự đề xuất:** (0) ~~phép thử có ghi trên gian nhà ANO~~ ĐÃ XONG 29/12, luật đã chốt bằng số đo; (1) cột giá gốc + luật mới + test (các mức giá trong bảng đo làm ca test); (2) rào giảm chồng; (3) công tắc theo gian, bật gian nhà chạy một ngày; (4) bật cho ba gian khách.

### 8b.1 ĐÃ SỬA Ở LOCAL (ghi 13:37 29/12/2026, anh: "Sửa ở local") — chưa commit, chưa lên production

Ba việc đầu của bảng phương án + (13:58 29/12, anh: "Làm trọn vẹn, push lên cho khách dùng thật luôn có sao đâu") chế độ gửi sàn theo TỪNG SÀN: Shopee gửi thật mặc định, TikTok chạy thử (mục 4); hộp báo chạy thử đổi sang màu vàng, nói thẳng "Hubsell CHƯA tạo Flash Sale trên sàn". Công tắc theo từng GIAN không làm: mới bốn gian có chiến dịch, khách tự bật / tắt chiến dịch của mình, đường lui cả hệ thống là một biến.

| Việc | Đã làm | Tệp |
| --- | --- | --- |
| Lưu giá gốc | Cột `ChannelProduct.originalPrice` (cho phép trống). Lượt đồng bộ sản phẩm có sẵn ghi `original_price` của Shopee từ đúng phản hồi đang đọc, CHỈ khi cao hơn giá đang bán; hết chương trình giảm giá thì xóa về trống; adapter không đọc được (TikTok, Lazada) thì giữ nguyên | migration `20261229140000_channel_product_original_price` (khuôn `lock_timeout` + thử lại) · `marketplace/adapters/shopee-adapter.ts › shopeeOriginalPrice` · `marketplace/product-sync.ts` |
| Luật giá | `PLATFORM_TRAITS.discountBase` (Shopee: `original`, TikTok: `list`). `planLeaf`: mức giảm 5–90 % so với `basePriceOf` (giá gốc nếu có, không thì giá đang bán), so bằng số nguyên đồng (trước đây so số đã làm tròn: 4,97 % lọt). Lý do mới `not_below_list`: giá Flash Sale bằng / cao hơn giá đang bán thì loại. Ô % lúc lưu nhận từ 1 (`percentInputMin`) | `services/flash-sale/rules.ts` · `campaigns.ts` · `routes/flash-sale.ts` |
| Rào giảm chồng | Lúc nạp dữ liệu, phân loại nào có giá đang lưu đúng bằng giá Flash Sale của đợt Hubsell gần nhất đã lên sàn (26 giờ, tối đa 14 đợt — số tự chọn) thì lấy lại giá đang bán đã ghi trong đợt đó. Chạy thử không có đợt trên sàn nên không đổi gì | `services/flash-sale/data.ts › recentPromoPrices, unpollutedListPrice` |
| Màn hình | Bảng phân loại: dưới giá đang bán có dòng "giá gốc 350.000" gạch ngang khi hai giá khác nhau; rê vào "−23,4 %" thấy "So với giá gốc…"; một dòng chú thích dưới thanh giảm hàng loạt (chỉ ở sàn tính trên giá gốc) | `frontend/…/flash-sale/campaign-form.tsx` · `lib/api.ts` |
| Shop thử local | Thêm chiến dịch 15:00–17:00 "Bớt thêm 1k so với giá đang bán": sản phẩm đúng số đo (gốc 350.000, đang bán 269.000), một phân loại gõ giá riêng cao hơn giá đang bán, một sản phẩm mới giảm sẵn 3 % | `backend/scripts/dev-seed-flash-sale.ts` |

**Đã kiểm ở máy:** 74 bài test Flash Sale đạt (13 bài mới, gồm chế độ theo sàn và chuyển từ chạy thử sang gửi thật; phần dưới đây ghi lúc 13:37 khi mới có 72 bài: 6 bài luật theo đúng sáu mức giá đã đo, rào giảm chồng trọn lượt + hàm thuần, giá gốc đi trọn lượt từ cột tới lệnh gửi sàn giả); thêm 2 bài `shopeeOriginalPrice` và 1 bài đồng bộ ghi / giữ / xóa giá gốc trên DB local; cùng lượt với đồng bộ sản phẩm, đẩy tồn, lệnh khuyến mãi TikTok, hai bài rào cấu trúc: 26 tệp, 268 bài đạt. Kiểm kiểu backend + web sạch, `npm run build` backend sạch, eslint thư mục màn sạch. Nhìn màn thật ở local (1440 sáng + tối, 375 không tràn ngang): 268.000 hiện "Chạy" kèm −23,4 %; phân loại gõ 300.000 báo "Giá Flash Sale phải thấp hơn giá đang bán"; sản phẩm giảm sẵn 3 % báo "Mức giảm phải từ 5% đến 90% so với giá gốc".

**Chưa kiểm / lưu ý trước khi đẩy:**
- (Đã làm thêm 14:00 29/12: bấm Lưu qua giao diện với ca mới — "Đã lưu chiến dịch"; 1280 có form, 320 và 1700 ở danh sách không cuộn ngang; tab TikTok hiện hộp vàng, tab Shopee không còn dải chạy thử.)
- Chưa chạy lượt đồng bộ sản phẩm với Shopee thật: tên trường `original_price` đã thấy trong phản hồi thật (lượt đọc 29/12) nhưng đường ghi vào cột mới chỉ qua test với adapter giả.
- **Tải lúc lên production:** lượt đồng bộ sản phẩm đầu tiên của mỗi gian Shopee sau deploy sẽ ghi một lần cho mọi phân loại đang trong chương trình giảm giá (một câu cập nhật theo khóa chính mỗi dòng, tuần tự trong lượt của gian). Cỡ tương đương một ngày sale đổi giá đồng loạt; không có script điền bù. Chưa đếm có bao nhiêu dòng. Nên đẩy vào giờ vắng và xem bảng điểm tốc độ sau đó.
- Giá gốc chỉ có sau lượt đồng bộ sản phẩm kế của gian; trước đó luật chạy như cũ (so với giá đang bán). Chưa kiểm nhịp đồng bộ sản phẩm thật của các gian.
- Rào giảm chồng không phân biệt được ca người bán tự đặt giá bán đúng bằng giá Flash Sale hôm trước (ghi ở chú thích mã).
- Chưa có công tắc gửi sàn theo từng gian; TikTok chưa gửi thật.

### 8b.2 LÊN PRODUCTION `90a1a09c` 14:07 29/12/2026 — Shopee gửi sàn thật; đã thử bằng mã tính năng trên gian nhà

Anh Trung 29/12 ~13:55: "Làm trọn vẹn, push lên cho khách dùng thật luôn có sao đâu".

- **Đẩy:** master ở máy còn 20 commit của phiên khác chưa đẩy (app iOS, app Packing, ghi chép) → commit Flash Sale được đặt riêng lên một cây tạm dựng từ origin/master, kiểm kiểu hai bên trên cây đó, rồi push 14:05:46 (`08c4cf1a..90a1a09c`). Sau đó master ở máy gộp lại origin/master (`7069007f`, cây không đổi). Lượt đẩy đầu bị công cụ chặn vì tài liệu có email khách; đã thay bằng mã rút gọn.
- **Trước khi đẩy (14:03):** `/health` 0,16–0,23 giây; bảng điểm tốc độ bốn giờ gần nhất 0 lỗi hết kết nối database.
- **Deploy:** `/health` báo bản mới 14:07:56, trong lúc đó không lần nào chậm quá 0,36 giây. Migration cột giá gốc xong 14:07:25. Worker lên bản mới (kiểm trong Shell 14:09). Web: tệp JS trên app.hubsell.vn có chữ mới (14:18). Giờ 14:00–14:20: 4.359 request, 32 request chậm, 0 lỗi hết kết nối, 0 webhook bị trả lại.
- **Đường ghi giá gốc với Shopee thật:** xin đồng bộ sản phẩm cho gian nhà ANO (cùng đường với nút "Đồng bộ từ sàn"), 72 giây sau 194 / 351 phân loại có giá gốc; sản phẩm thử ghi đúng 269.000 / gốc 350.000.
- **Thử trọn lượt bằng mã tính năng trên gian nhà ANO (14:13–14:15):** tạo chiến dịch một ngày khung 15:00–17:00, giảm 1.000 đ, 1 cái mỗi phân loại (qua `saveCampaign`, script tạm trên máy worker). Mười giây sau worker production tự chạy: lượt `ok`, tạo 1 đợt, có mã đợt của sàn; trên Shopee hai phân loại đều bật ở giá 268.000 (giá gốc 350.000), sàn giữ 1 cái mỗi phân loại, Hubsell ghi đúng phần giữ 1 + 1. Xóa chiến dịch → lượt kế của worker gỡ đợt khỏi sàn, phần giữ về 0 ở cả sàn lẫn Hubsell. Máy worker đã dọn (`git status` = 0, 14:17).
- **Cho hai khách:** đã xin đồng bộ sản phẩm ba gian Shopee của họ để có giá gốc trước đêm nay. Gian khách `…fd7gm`: 80 / 81 phân loại có giá gốc (gần như cả gian đang giảm giá sẵn — đúng lý do họ dính luật cũ). Hai gian khách `…t3n21y`: 3 / 199 và 253 / 409 (gian sau lúc đọc còn đang đồng bộ).
- **Lượt chạy thật đầu tiên của khách:** 23:49 đêm 29/12 (khung 00:00–02:00) và 01:49 (khung 02:00–09:00) của khách `…fd7gm`. **Gian nhà ANO cũng có hai chiến dịch đang bật ở hai khung này → đêm nay ANO chạy Flash Sale thật** (giảm 10.000 đ, 10 cái mỗi phân loại); không muốn thì tắt chiến dịch trước 23:49.
- **CHƯA kiểm:** lượt chạy thật trên gian KHÁCH (chưa tới giờ); đợt chạy hết khung rồi đóng + nhả tồn qua mã tính năng; lưới đỡ khi kho thiếu; đơn thật mang mã đợt vào bảng kết quả; ngày sale 01/01 (bộ khung khác, chiến dịch ngày thường tự nghỉ); nhật ký worker.
- **Lùi:** đặt `FLASH_SALE_MODE=shadow` cho worker và web trên Render (mục 4), hoặc khách tự tắt chiến dịch.

## 8c. Số lượng theo % tồn — khảo sát 21:16 29/12/2026; ĐÃ DỰNG Ở LOCAL 21:32 (mục 8c.1), chưa commit, chưa lên production

Anh Trung 29/12 tối (kèm ảnh thanh "Số lượng mỗi phân loại" ở bước 4): "Đặt số lượng chạy flash sale nhưng mà theo % số lượng hàng tồn. Khi tính % chắc sẽ ra số thập phân nên cần lấy phần chẵn. Em thử khảo sát lại xem".

**Hiện nay:** `rules.ts › promoStockOf` = số khách đặt, kẹp theo số còn bán được (`LeafInput.available`) và trần 1.000 của sàn. Số còn bán được do `data.ts › loadProducts` tính lúc Hubsell đưa đợt lên sàn: lá đã nối kho + bật đồng bộ tồn → Có thể bán của Tổng kho (kẹp 0, không vượt phần bán thường còn trên sàn); lá chưa nối → tồn sàn trừ phần sàn đang giữ.

**Số đo production 21:10 29/12 (chỉ đọc, hai câu gom theo gian, chi phí kế hoạch ~10.000; phần tồn an toàn mặc định của shop chưa trừ):** 308 phân loại đang nằm trong chiến dịch của bốn gian Shopee, 256 phân loại còn hàng, tổng số còn bán được 11.325 cái.

| Số còn bán được của phân loại | 0 | 1–4 | 5–9 | 10–19 | 20–49 | 50–99 | từ 100 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Số phân loại | 52 | 27 | 28 | 42 | 69 | 71 | 19 |

| Cách đặt | Phân loại vào đợt (trên 256) | Tổng số cái đưa vào đợt |
| --- | --- | --- |
| Số cố định như hiện nay (5 hoặc 10 cái) | 256 | 2.108 |
| 5 % lấy phần nguyên | 159 | 466 |
| 10 % | 201 | 1.035 |
| 20 % | 229 | 2.182 |
| 30 % | 233 | 3.302 |
| 50 % | 244 | 5.604 |
| 100 % | 256 | 11.325 |

- Với số cố định, **59 / 256 phân loại (23 %) đang đưa TOÀN BỘ số còn bán được vào Flash Sale** (tồn ít hơn hoặc bằng số khách đặt). Đặt theo % thì phân loại ít hàng tự giữ lại hàng.
- Lấy phần nguyên ở 10 %: 55 phân loại có từ 1 đến 9 cái ra 0 → không vào đợt. Nếu ép "ít nhất 1 cái" thì cả 256 vào, tổng chỉ thêm 55 cái, nhưng phân loại còn 1 cái sẽ thành đưa 100 %.

**Luật sàn liên quan (đã có từ các lượt đo trước, không đo thêm):** Shopee nhận tồn khuyến mãi 1–1.000 mỗi phân loại ở bộ điều kiện rộng (khảo sát mục 7.2), đã tạo thật đợt 1 cái trên gian nhà; sàn giữ riêng số này từ lúc đợt được tạo. TikTok không giữ tồn, số lượng được bỏ trống; trần thật chưa đo.

**Phương án đề xuất (theo cây, chưa làm):**

| Tầng | Đổi gì |
| --- | --- |
| Sản phẩm sàn (`flash_sale_campaign_products`) | Thêm cột `stockMode` = `COUNT` (mặc định, như hiện nay) hoặc `PERCENT`; cột `promoStock` giữ giá trị (số cái, hoặc số % 1–100). Song song với cặp `discountMode` + `discountValue` đang có. |
| Lá (`flash_sale_campaign_leaves`) | Giữ nguyên: ghi đè riêng vẫn là SỐ CÁI (như giá riêng là số tiền). |
| Luật (`rules.ts`) | Một hàm thuần: số muốn đưa = phần nguyên của (số còn bán được × % ÷ 100), rồi đi tiếp qua `promoStockOf` (kẹp số còn bán được + trần sàn). Ra dưới 1 → phân loại không vào đợt, lý do mới đọc được ("10 % của 7 cái chưa đủ 1 cái"). |
| Màn hình | Thanh hàng loạt: nút chọn "Theo số cái · Theo % tồn" cạnh ô số lượng; cột Số lượng từng sản phẩm có ô đơn vị (cái / %) và hiện số cái tính ra; dòng phân loại hiện số cái thật. |
| Đợt gần đây, kết quả, kho | Không đổi: vẫn ghi và hiện số cái thật đã đưa lên sàn. |

- **% tính trên gì:** số còn bán được lúc Hubsell đưa đợt lên sàn (đúng con số đang làm trần). Chiến dịch lặp lại mỗi ngày thì mỗi lần chạy tính lại theo tồn hôm đó.
- **Quy mô:** không thêm lệnh gọi sàn, không thêm câu đọc database (số còn bán được đã nạp sẵn), một cột trên bảng nhỏ không nóng, phép tính là hàm thuần.
- **Điểm cần biết:** hai khung nối nhau, đợt sau được tạo khi đợt trước còn giữ hàng → % của đợt sau tính trên phần còn lại. Tồn 100, đặt 50 %: 50 → 25 → 37 → 31… (mức thấp như 10 % thì gần như không đổi: 10 → 9 → 9). Em đề xuất giữ cách tính đơn giản này vì không bao giờ đưa quá số hàng có.
- **Chưa kiểm:** tồn an toàn mặc định của từng shop (số đo trên chưa trừ); Shopee có sản phẩm nào thuộc bộ điều kiện đòi tồn khuyến mãi từ 5 cái không; trần số lượng TikTok.

**Anh chốt 29/12 ~21:18: "Bỏ khỏi đợt"** — ra dưới 1 cái thì phân loại không vào đợt, không ép lên 1 cái.

### 8c.1 ĐÃ DỰNG Ở LOCAL (ghi 21:32 29/12/2026) — chưa commit, chưa lên production

| Tầng | Đã làm |
| --- | --- |
| Database | Cột `flash_sale_campaign_products.stockMode` (`COUNT` mặc định · `PERCENT`), migration `20261229220000_flash_sale_product_stock_mode` (bảng nhỏ, thêm cột có mặc định hằng số, vẫn lấy khóa có `lock_timeout` + thử lại). Đã áp DB local. Cột `promoStock` giữ giá trị: số cái, hoặc số % 1–100. |
| Luật (`rules.ts`) | `StockMode`, `percentStockOf` (phần nguyên của số còn bán được × % ÷ 100, phép chia số nguyên), `validStock`; `planLeaf` tính số muốn đưa theo cách đặt rồi mới kẹp số còn bán được + trần sàn; lý do mới `stock_percent_low` ("Mức % tồn kho đang đặt chưa đủ 1 cái"), hết hàng thật vẫn là "Hết hàng có thể bán". Đặt theo % thì không bao giờ thành "không giới hạn" (TikTok). |
| Lá | Không đổi: số riêng gõ ở phân loại luôn là SỐ CÁI, đè lên mức % của sản phẩm. |
| Lưu / sao chép / API | `campaigns.ts` kiểm 1–100 khi theo %, ghi và sao chép `stockMode`; `routes/flash-sale.ts` trả `stockMode` + `limits.stockPercentMin / Max`; `data.ts › stockModeOf` (chuỗi lạ hoặc thiếu = số cái → bản web cũ gửi lên vẫn chạy như trước). |
| Màn hình (`campaign-form.tsx`) | Thanh hàng loạt: nút "Theo số lượng · Theo % tồn kho" cạnh ô số lượng (anh Trung 29/12: chữ "Theo số cái" khách không hiểu, dễ đọc thành "sổ cái" → ⛔ dùng lại). Mỗi sản phẩm: ô số + ô đơn vị (cái / %), dưới ô hiện số cái tính ra ("= 6 – 34 cái"). Mỗi phân loại: số cái thật + dòng "20% của 67". Một dòng chú thích dưới thanh khi có sản phẩm đặt theo %. Đổi đơn vị thì đặt lại số (20 % hoặc 10 cái) để "20 cái" không bị hiểu thành "20 %". Sửa chiến dịch đang đặt theo % thì thanh hàng loạt mở sẵn ở % với mức đã lưu (bấm "Áp dụng" không lặng lẽ đưa về số cái). |
| Không đổi | Worker, lớp gọi sàn, dòng đợt, kết quả đợt, kho: vẫn nhận và ghi số cái thật. Không thêm lệnh gọi sàn, không thêm câu đọc database. |

- **Mức điền sẵn 20 %** (`STOCK_PERCENT_DEFAULT`) là số tự chọn có căn cứ: theo số đo ở trên, 20 % đưa vào đợt gần bằng tổng các shop đang đặt tay (2.182 so với 2.108), còn 10 % làm 55 phân loại ít hàng ra 0.
- **Anh xem bản local ~21:40, góp ba điểm, đã sửa (21:50):** (1) chữ "Theo số cái" khách không hiểu → nút nay là "Theo số lượng · Theo % tồn kho", các câu liên quan ghi "% tồn kho"; (2) thanh áp hàng loạt lộn xộn → xếp HAI HÀNG THẲNG CỘT (hàng mức giảm, hàng số lượng; nhãn · nút chọn · ô nhập cùng cột, hai nút chọn rộng bằng nhau, ô nhập cùng bề ngang, nút Áp dụng đứng riêng bên phải cho cả hai; dưới 640 mỗi hàng tự xuống dòng); (3) dòng "= 9 – 51 cái" bị ô chọn đơn vị đè và dính sát ô → thẻ select bên trong `NativeSelect` mặc định cao 36 trong khung 32 nên tràn xuống 4 điểm ảnh; đã ép về 32 (cả ô đơn vị giảm giá cùng dòng) và thêm khoảng cách 4 điểm ảnh trên dòng số. Đo lại: ô số = ô chọn = 32, dòng số cách ô 4, không tràn ngang ở 320 / 375 / 1024 / 1280 / 1440.
- **Sửa kèm:** bảng sản phẩm của form trước đây xếp thành bảng từ 1024; ở 1024 cột tên sản phẩm chỉ còn vài chục điểm ảnh (thêm ô đơn vị thì về 0). Nay xếp bảng từ 1280, hẹp hơn thì mỗi sản phẩm xếp dọc như trên điện thoại. Ở đúng 1280 cột tên còn 197 điểm ảnh (trước khi thêm ô đơn vị là 225): đã thu cột Số lượng và cột Lãi cho đỡ mất chỗ.
- **Đã kiểm ở local:** bộ test Flash Sale 82 bài đạt (8 bài mới: phần nguyên, kẹp trần, dưới 1 cái thì loại, số riêng ở lá, TikTok, kiểm lúc lưu, trọn lượt với sàn giả 30 % / 10 % / tồn đổi / sao chép); cùng đồng bộ sản phẩm, đẩy tồn, khuyến mãi TikTok: 14 tệp 182 bài đạt, 1 bỏ qua. Kiểm kiểu backend + web, build backend, `next build` web (EXIT 0), eslint thư mục màn: sạch. Màn local (shop thử, chiến dịch "Theo % tồn" khung 17:00–19:00): 20 % của 67 / 30 / 171 ra 13 / 6 / 34; 10 % của 3 và 7 cái bị loại đúng lý do; áp hàng loạt 30 %, đổi đơn vị từng dòng, Lưu → "Đã lưu chiến dịch"; không tràn ngang ở 320, 375, 1024, 1279, 1280, 1440, 1700; chế độ tối đọc rõ; tab TikTok: bỏ trống vẫn là không giới hạn, đổi sang % ra "= 15 cái".
- **CHƯA kiểm:** chạy với Shopee thật (phần gửi sàn không đổi, vẫn là số cái); bản web cũ + máy chủ mới trong lúc deploy lệch nhau (đã viết để chạy được, chưa thử thật).
- **Lên production:** migration chỉ thêm một cột trên bảng nhỏ; máy chủ nên lên trước hoặc cùng lúc với web (web mới + máy chủ cũ thì lựa chọn % bị bỏ qua, lưu thành số cái).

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
