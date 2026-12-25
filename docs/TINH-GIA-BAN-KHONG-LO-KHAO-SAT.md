# Tính giá bán không lỗ — khảo sát và phương án (25/12/2026)

> Trạng thái: **anh chốt làm lát 1 tối 25/12/2026, đặt trong Trợ lý vận hành. Lát 1 đã code ở máy: hiện trạng ở [TINH-GIA-BAN.md](TINH-GIA-BAN.md).** Tệp này giữ phần khảo sát; mức phí đang dùng xem ở tệp hiện trạng (bảng mục 3 dưới đây viết trước khi lấy được tệp phí theo ngành chính thức của cả ba sàn).
> Yêu cầu của anh: một màn hình, nhập giá vốn → phần mềm chẩn đoán giá bán theo phí sàn, có nút bật tắt từng gói shop tham gia, có lãi ước tính; tiện và đẹp hơn tệp Excel.

## 1. Kết luận

- Nên làm. Công cụ kiểu này có nhiều, nhưng trong số đã xem chưa thấy ai gộp đủ: ba sàn cạnh nhau, bật tắt gói, phí theo ngành có ngày hiệu lực, phí thật của chính gian đó.
- Lợi thế của Hubsell: đã có giá vốn thật và phí thật của từng đơn đã quyết toán.
- Thời điểm: Shopee và Lazada đổi mức phí từ 01/01/2027 (thuế GTGT trên phí từ 8 % lên 10 %), khách sẽ phải tính lại giá.

## 2. Công cụ tương tự

| Công cụ | Làm được | Thiếu |
|---|---|---|
| [SidCorp](https://digitals.sidcorp.co/pages/tinh-phi-san-shopee) (Việt Nam) | Từng sàn + bảng so ba sàn, giá hòa vốn | Phí tự sửa tay, không nút bật gói, không ra giá theo mức lãi |
| [Adtek](https://adtek.agency/cong-cu/tinh-phi-san) (Việt Nam) | Chọn ngành tự điền phí, bật gói, giá hòa vốn + giá theo mức lãi, ROAS | Phí Lazada cũ, chưa nói mức 01/01/2027, không lưu, không có số thật của shop |
| BigSeller | Tính ba chiều (giá từ lãi, lãi từ giá, giá vốn tối đa), áp hàng loạt | Chỉ Shopee, phí gõ tay |
| OneCart, Smart Calculator (Singapore) | Giá theo mức lãi; Smart Calculator so ba shop cạnh nhau | Smart Calculator gõ phí tay; không theo phí Việt Nam |
| Locad | So nhiều sàn, giá hòa vốn, giá mục tiêu | Không có sẵn phí Shopee / TikTok / Lazada |
| Tradelle | TikTok 20 thị trường, giá hòa vốn, ROAS hòa vốn, % tiếp thị liên kết tối đa | Chỉ TikTok |
| Amazon Revenue Calculator | Đặt các phương án cạnh nhau cho một sản phẩm | Chỉ Amazon |

Helium 10 chặn trang (403), EchoTik chỉ đọc được một phần: không dùng làm căn cứ.

## 3. Biểu phí

Mức chắc: **A** = trang chính thức của sàn, mở ngày 25/12/2026. **B** = bên thứ ba / báo. **C** = số đo trong dữ liệu Hubsell. **?** = chưa có nguồn.

| Sàn | Khoản | Đến 31/12/2026 | Từ 01/01/2027 | Bật tắt | Mức chắc |
|---|---|---|---|---|---|
| Shopee | Phí xử lý giao dịch | 6 % | 6,11 % | bắt buộc | A |
| Shopee | Phí cố định theo ngành | theo ngành | theo ngành (PDF 45 trang, 3 cấp) | bắt buộc | A, chưa bóc hết |
| Shopee | Phí hạ tầng | 3.000 đ/đơn | 3.056 đ/đơn | bắt buộc | A |
| Shopee | Voucher Xtra | 5,5 %, tối đa 50.000 đ/SP | 5,6 %, tối đa 50.000 đ/SP | có | A |
| Shopee | PiShip | 2.700 đ/đơn | 2.750 đ/đơn | có | A |
| TikTok | Hoa hồng theo ngành cấp 3 | phổ biến 8,5–15,5 %, điện tử từ 2 % | chưa thấy thông báo | bắt buộc | A |
| TikTok | Phí giao dịch | 6 % | chưa thấy thông báo | bắt buộc | A |
| TikTok | Phí xử lý đơn hàng | 3.000 đ/đơn | chưa thấy thông báo | bắt buộc | A |
| TikTok | Voucher Extra | 5 %, tối đa 50.000 đ/SP (gói PLUS cộng thêm 1,5–4 %) | chưa thấy thông báo | có | A |
| TikTok | Hoàn phí vận chuyển | 1.620 đ/đơn | ? | có | C |
| TikTok | Bonus Cashback | khoảng 1,5 % | ? | có | C |
| TikTok | Freeship Xtra (SFP) | 4,5–5,5 % | ? | có | B |
| Lazada | Phí xử lý đơn hàng | 6 % (B) | 6,11 % | bắt buộc | A |
| Lazada | Phí hạ tầng | 3.000 đ/đơn | 3.056 đ/đơn | bắt buộc | A |
| Lazada | Phí cố định theo ngành | thời trang 13,5 % | ? | bắt buộc | B, bảng chính thức không mở được |
| Lazada | Voucher Max | 3,93 %, tối đa 100.000 đ/SP | ? (nhân 1,10/1,08 ≈ 4 %) | có | A |
| Lazada | Freeship Max | 5–9 % | ? | có | B |
| Cả ba | Thuế khấu trừ hộ, cá nhân | 1,5 % | 1,5 % | có | mã `backend/src/config/tax-config.ts` |

- Nền tính: phí ngành trên (giá − giảm giá của shop); phí giao dịch / xử lý cộng thêm tiền ship khách trả. Hình mẫu chưa tính phần tiền ship này.
- Shopee: đơn tạo trước 01/01/2027 nhưng hoàn tất sau mốc vẫn tính theo thuế 10 %.
- Hoa hồng tiếp thị liên kết do shop tự đặt %, quảng cáo do khách nhập.
- Đường mở: Shopee `banhang.shopee.vn/edu/article/` 29056, 251, 2150, 25223, 18182, 21087, 2579; Lazada `sellercenter.lazada.vn` questionId 1000149699, 1000155629. Hai nơi này trả trang rỗng khi tải máy, phải mở bằng trình duyệt. TikTok: học viện `seller-vn.tiktok.com`, tệp PDF bị lệch cột tên ngành nên phải soát tay khi bóc.
- PDF phí ngành Shopee 01/01/2027 (shop thường): `https://mms.file.susercontent.com/api/v4/11195002/mms/vn-11195002-bmlg7-mx24nyozkqw046`

## 4. Màn hình đề xuất

Hình mẫu bấm thử: https://claude.ai/artifact/ERhAo4yWKPJ8sS4bA1HjLZ (riêng tư của anh, số là ví dụ).

- Trên: giá vốn, đóng gói, mức lãi muốn, ngành hàng; ba nút thuế / tiếp thị liên kết / quảng cáo.
- Dưới: ba cột Shopee · TikTok Shop · Lazada. Mỗi cột có giá bán (gõ được), lãi hoặc lỗ mỗi đơn, thanh chia tiền, giá hòa vốn, giá nên bán + nút Dùng, nút bật từng gói, phí bắt buộc gom một dòng mở ra được.
- Đổi ô nào số đổi ngay, tính trong trình duyệt, không gọi sàn, không gọi máy chủ.

Công thức: giá = (vốn + đóng gói + phí cố định mỗi đơn) ÷ (1 − tổng % phí − % thuế − % tiếp thị − % lãi). Gói có mức trần thì qua ngưỡng tính thành số tiền cố định (Voucher Xtra 5,5 % chạm trần từ 909.091 đ). Tổng % từ 100 % trở lên thì báo "Không có", không ra số âm.

Đã kiểm: tính lại độc lập ba cột khớp; ca mẫu SidCorp (bán 200.000, vốn + khác 105.000) ra phí và thuế 51.000, lãi 44.000 khớp; giá hòa vốn em ra 142.105, họ ghi 143.000. Đã thử tắt gói, vượt trần, ô rỗng, mức lãi 90 %, sáng + tối, bề ngang 340 / 375 / 720 / 1366 / 1700.

## 5. Các lát

1. **Máy tính một màn** như hình mẫu. Bảng phí nằm trong một tệp cấu hình có ngày hiệu lực + nguồn, tự đổi mức đúng ngày 01/01/2027. Phải bóc hết phí ngành Shopee + TikTok và lấy được bảng Lazada trước khi phát hành.
2. **Chọn sản phẩm có sẵn**: tự điền giá vốn, giá đang bán; dùng phí thật của gian. Có sẵn `feeRateOf` ở `backend/src/services/flash-sale/data.ts` (30 ngày đơn đã quyết toán); gói đang tham gia dò được từ bảng quyết toán TikTok / Lazada, Shopee gộp Voucher Xtra + hạ tầng trong `serviceFee`.
3. **Danh sách đang bán dưới giá hòa vốn**: soi cả gian, chỉ cảnh báo, không tự đổi giá trên sàn. Phải thiết kế theo quy mô lớn, không quét cả bảng đơn.

Rủi ro chính: bảng phí cũ đi thì khách tính sai. Cần một người soát mỗi khi sàn đổi phí, và trên màn ghi rõ "Phí cập nhật ngày …".

## 6. Chờ anh chốt (25/12/2026 anh đã chốt điểm 1 và 2; điểm 3 còn mở)

1. Làm lát 1 theo hình mẫu này không?
2. Chỗ đặt: đề xuất mục con "Tính giá bán" trong Trợ lý vận hành (cạnh "Tạo flash sale tự động").
3. Có mở thêm bản công khai trên trang giới thiệu để kéo khách mới không? Đề xuất để sau khi lát 1 chạy ổn trong app.
