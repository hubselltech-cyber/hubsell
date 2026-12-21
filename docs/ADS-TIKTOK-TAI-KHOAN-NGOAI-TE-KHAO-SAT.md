# Tài khoản quảng cáo TikTok không dùng tiền Việt (USD, GBP…) — khảo sát 21/12/2026

> **Trạng thái: LIVE 14:52 21/12/2026, commit `b8ace2be`** — giao diện (mục 9) + máy chủ (mục 10). Kiểm sau khi lên bản ở mục 10.6.
> Anh Trung: "Ok em. vậy làm nốt máy chủ". Còn mở: mục 8 điểm 3 (thuế GTGT) và các giới hạn ở mục 10.5.
> Bắt đầu từ câu khách hỏi "tài khoản quảng cáo Mỹ có liên kết được không, tiêu đô thì Trợ lý có khác không";
> anh Trung: "Phần quy đổi này còn phụ thuộc vào tỉ giá nữa? Cái này phải khảo sát kỹ".

## 1. Kết luận ngắn

- Nối được, và **đã có khách nối**. Hubsell không đọc loại tiền nên ghi 980 USD thành 980đ.
- Không chỉ USD: đã gặp một tài khoản **GBP**. Thiết kế phải theo "loại tiền bất kỳ", không viết riêng cho đô.
- **Một gian có thể mang hai loại tiền cùng ngày** (đổi tài khoản quảng cáo giữa chừng) → loại tiền phải gắn ở chiến dịch / dòng số, không gắn ở gian.
- TikTok trả sẵn loại tiền ngay trong báo cáo đang gọi (thêm metric `currency`, không tốn lượt gọi).
- Múi giờ ba tài khoản ngoại tệ đọc được đều là `Asia/Ho_Chi_Minh` → ngày không lệch. Vẫn phải đọc và cảnh báo nếu gặp tài khoản khác múi giờ.
- **Tỷ giá có ba lớp** (mục 4). Chọn nguồn tỷ giá nào chỉ lệch khoảng 1 %; thứ lệch nhiều hơn là phí khách trả cho bên cho thuê tài khoản (2–4 %), Hubsell không tự biết được.

## 2. Hiện trạng mã: chỗ nào đang coi mọi số là đồng

| Chỗ | Tệp | Hậu quả khi số là ngoại tệ |
|---|---|---|
| Đọc báo cáo (`cost`, `gross_revenue`, ngân sách) | `integrations/tiktok-ads/report.ts` | Số nguyên tệ đi thẳng vào DB |
| Chi phí theo ngày → `AdsCampaignDailyPerf.expense`, `AdSpend.amount` | `tiktok-ads/sync.ts` | Dòng tiền, Lãi/Lỗ, Tổng quan, Trợ lý hỏi đáp thiếu gần hết tiền quảng cáo |
| Cấn trừ tiền quảng cáo đã thu trong đơn | `services/ads-spend.ts` | So `AdSpend` (ngoại tệ) với phí trong đơn (đồng) — hai đơn vị khác nhau |
| Thuế GTGT quảng cáo TikTok 10 % | `config/ads-vat.ts` | Vẫn cộng 10 % lên số ngoại tệ; chưa có căn cứ tài khoản nước ngoài có bị thu khoản này không |
| Lãi/lỗ ước tính chiến dịch | `lib/tiktok-breakeven.ts` `tiktokEstProfit` | Ra số ngoại tệ, màn hình ghi "đ" |
| Ngưỡng tự loại video (50.000 / 200.000) | `tiktok-ads/auto-rules.ts` | Không bao giờ chạm |
| Gợi ý tăng ngân sách (làm tròn 10.000, sàn 100.000) | `tiktok-ads/campaign-advice.ts`, `product-run-advice.ts` | Ngân sách 600 → gợi ý 0 |
| Nhận diện "không giới hạn ngân sách" (≥ 10 tỷ) | `tiktok-ads/per-order-billing.ts` | Chưa biết số TikTok tự điền ở tài khoản ngoại tệ là bao nhiêu |
| ROI thực, ROI mục tiêu, hòa vốn | nhiều tệp | **Vẫn đúng**: là tỷ lệ, chi phí và doanh thu quảng cáo cùng một loại tiền |

Shopee và Lazada không dính: quảng cáo chạy trong gian, không có tài khoản quảng cáo riêng (đọc mã, chưa đo).

## 3. Đo trên production 21/12 (chỉ đọc, qua Shell máy worker)

### 3.1 Bao nhiêu gian dính

- 191 gian đã nối quảng cáo TikTok; 142 gian có tiêu tiền trong 30 ngày.
- Lọc theo dấu hiệu "doanh thu quảng cáo / đơn < 2.000": **7 gian**.

| Gian | Tên tài khoản quảng cáo | Nối ngày | TikTok trả |
|---|---|---|---|
| Trọng Nghĩa Bánh Tráng | DANG BINH LAN 18 VN | 21/12 | USD · giờ VN · nước US |
| Dép Nam HESMAN luxury | …XUAN LONG 26 | 12/12 | USD · giờ VN · nước US |
| GLOTECH | GLOTECH - GB2 | 22/11 | **GBP** · giờ VN · nước VN |
| 4 gian cùng tài khoản "USD4 vn" | USD4 vn | 22/11 | Không đọc được: kết nối đã chết, số dừng ở 04/12 |

- Dấu hiệu số chỉ bắt được tiền "to" (USD, GBP, EUR, THB…). Tiền có mệnh giá gần đồng (ví dụ IDR) sẽ lọt. Muốn biết chắc phải đọc loại tiền của cả 191 kết nối — **chưa làm**.

### 3.2 TikTok trả gì

- `GET /gmv_max/report/get/` nhận thêm metric `currency` → trả `"currency":"USD"` cùng dòng với `cost`, `gross_revenue`.
- `GET /advertiser/info/` với `fields = currency, timezone, display_timezone, country` → trả đủ, quyền app hiện có là đủ (đo cả token nhà lẫn token khách).
- Ngân sách cũng theo nguyên tệ: gian HESMAN có ngân sách 10 / 20 / 50 / 100 / 2.000 / 2.333.

### 3.3 Một gian, hai loại tiền, cùng một ngày

Gian HESMAN ngày 15/12 có 12 dòng chiến dịch: 8 dòng cỡ đô (chi phí 0,06 → 86,64; ngân sách 10 → 2.333) và 4 dòng cỡ đồng (chi phí 6.147 → 128.417; ngân sách 800.000 → 6.000.000). Tổng ngày đó Hubsell đang cộng thẳng thành 156.789.

→ Gian đổi tài khoản quảng cáo giữ quyền GMV Max (mã có nhánh tự chuyển, `verifyTiktokAdsLink`), chiến dịch của tài khoản cũ và mới cùng nằm dưới một gian. **Loại tiền phải lưu theo chiến dịch.**

### 3.4 Có suy ra được tỷ giá TikTok dùng không

TikTok tự đổi doanh thu của shop (đồng) sang tiền của tài khoản để báo `gross_revenue` và ROI. Không tài liệu nào nêu tỷ giá họ dùng.

Thử suy từ số gian Trọng Nghĩa (doanh thu mỗi đơn của shop ÷ doanh thu mỗi đơn quảng cáo):

| Ngày | Đơn QC | Doanh thu QC (USD) | Đơn shop | Doanh thu shop (đ) | đ / USD theo từng đơn |
|---|---|---|---|---|---|
| 14/12 | 197 | 666,93 | 326 | 31.124.490 | 28.202 |
| 15/12 | 209 | 725,38 | 324 | 26.840.862 | 23.869 |
| 16/12 | 174 | 571,22 | 248 | 21.747.946 | 26.712 |
| 17/12 | 326 | 1.087,83 | 393 | 33.096.888 | 25.238 |
| 18/12 | 289 | 960,03 | 348 | 30.647.043 | 26.511 |
| 19/12 | 333 | 1.123,56 | 374 | 32.178.548 | 25.500 |
| 20/12 | 272 | 978,46 | 281 | 24.903.786 | 24.637 |
| 21/12 | 131 | 454,39 | 140 | 12.564.061 | 25.873 |

Dao động 23.900 → 28.200 vì quảng cáo không phủ hết đơn và hai bên định nghĩa doanh thu khác nhau. **Xác nhận được là đô, không rút ra được tỷ giá chính xác của TikTok.** Điều này không cản việc quy đổi: Hubsell đổi cả chi phí lẫn doanh thu quảng cáo bằng cùng một tỷ giá thì ROI giữ nguyên.

### 3.5 Phí quảng cáo trừ trong đơn

Gian Trọng Nghĩa 19–21/12 có `feeGmvMax` −263.060 / −193.671 / −63.616 đ, **toàn bộ là voucher GMV Max** (`feeGmvMaxVoucher` bằng đúng số đó). Tức phần trừ trong đơn tính bằng đồng và không phải tiền quảng cáo; tiền quảng cáo của gian này nằm trọn ở tài khoản đô.

## 4. Tỷ giá: phụ thuộc những gì

### 4.1 Ba lớp cộng dồn

1. **Tỷ giá thị trường theo ngày.** Đổi mỗi ngày, tuần này quanh 26.000.
2. **Chênh mua – bán của ngân hàng.** Người mua đô trả giá bán, cao hơn giá giữa khoảng 0,9 %.
3. **Phí của đường trả tiền.** Tên các tài khoản trên (tên người + số thứ tự, "USD4 vn") cho thấy đây là tài khoản thuê của đại lý. Bảng giá công khai của các đại lý: phí 0–4 % trên tiền tiêu hoặc tiền nạp, có nơi 13–25 % khi kèm hóa đơn GTGT. Khách tự trả bằng thẻ thì chịu phí chuyển đổi ngoại tệ của ngân hàng phát hành. **Hubsell không có cách nào tự đọc được lớp này.**

### 4.2 Nguồn tỷ giá đã gọi thử 21/12

| Nguồn | USD → đ | Có theo ngày cũ | Ghi chú |
|---|---|---|---|
| Vietcombank, XML `pXML.aspx` | mua 25.890 · chuyển khoản 25.920 · **bán 26.300** | Không | GBP bán 33.905,66 |
| Vietcombank, JSON `api/exchangerates?date=` | 15/12: bán 26.240 | **Có** | Trang của ngân hàng, không phải API có cam kết; chưa thử ngày nghỉ |
| open.er-api.com (mã Hóa đơn đầu vào HQ đang dùng) | 26.056,8 | Không (bản miễn phí) | Giá giữa thị trường, cập nhật ngày một lần |

### 4.3 Độ nhạy trên ca thật

Gian Trọng Nghĩa, 15–21/12, tiêu 979,83 USD:

| Cách tính | Thành tiền | So với giá giữa |
|---|---|---|
| Vietcombank mua chuyển khoản 25.920 | 25,40 triệu | −0,5 % |
| Giá giữa 26.057 | 25,53 triệu | — |
| Vietcombank bán 26.300 | 25,77 triệu | +0,9 % |
| Vietcombank bán + phí đại lý 4 % | 26,80 triệu | +5,0 % |

So với hiện tại (Hubsell ghi 980đ), mọi cách trên đều đúng hơn gần 25 triệu. Chọn nguồn nào chỉ xê dịch khoảng 1 %; phí đại lý xê dịch tới 4–5 %.

### 4.4 Thuế

- Hubsell đang cộng thuế GTGT quảng cáo TikTok 10 % theo cấu hình của chủ shop (một mức cho mọi gian TikTok). Hai tài khoản USD ở trên TikTok ghi nước `US`; **chưa có căn cứ** nói tài khoản đăng ký ở nước ngoài có bị cộng 10 % này hay không. Không tự kết luận.
- Quy định thuế về tỷ giá quy đổi chi phí ngoại tệ: mới thấy bản tóm tắt nói theo pháp luật kế toán, **chưa đọc nguyên văn**. Hubsell là báo cáo quản trị; phần này chỉ cần khi làm sổ thuế.

## 5. Phương án

### 5.1 Lưu gì

| | Đổi lúc GHI, chỉ giữ số đồng | Giữ nguyên tệ, đổi lúc ĐỌC | **Giữ cả hai (đề xuất)** |
|---|---|---|---|
| Mã đang đọc số (khoảng 15 chỗ + câu SQL gom) | Không phải sửa | Phải sửa hết, dễ sót | Không phải sửa |
| Đổi tỷ giá / phí về sau | Mất số gốc, phải kéo lại sàn | Tự đúng | Tính lại bằng một câu UPDATE, không gọi sàn |
| Đối chiếu với Ads Manager của khách | Không | Được | Được |

Đề xuất: mỗi dòng số theo ngày giữ thêm số nguyên tệ + loại tiền + tỷ giá đã dùng; các cột hiện có tiếp tục chứa **số đồng**. Chiến dịch lưu loại tiền. Số tầng video (đọc trực tiếp từ sàn, không lưu) đổi ngay trong `report.ts` bằng cùng một hàm tỷ giá.

### 5.2 Tỷ giá nào

- Một bảng tỷ giá theo ngày dùng chung cả hệ thống (ngày · loại tiền · tỷ giá · nguồn). Mỗi ngày lấy một lần cho các loại tiền đang có khách dùng → không phụ thuộc số khách.
- Mặc định đề xuất: **Vietcombank giá bán của ngày tiêu tiền** (người mua đô trả giá bán; có theo ngày cũ để tính lại số cũ). Không lấy được thì dùng tỷ giá gần nhất đã lưu, không bao giờ để về 0.
- Cho khách nhập **phần trăm phí cộng thêm** theo từng tài khoản quảng cáo (mặc định 0). Một ô, không bắt buộc.

### 5.3 Hiển thị

- Trợ lý: số đồng là chính, nguyên tệ ghi kèm ở chiến dịch ngoại tệ.
- Gợi ý ngân sách phải nói bằng **nguyên tệ**, vì khách gõ số đó vào Ads Manager.
- Ngưỡng tự loại video giữ đơn vị đồng (số đã đổi nên luật chạy đúng).

### 5.4 Các lát

- **Lát 0 — chỉ đọc + lưu, chưa đổi số nào:** thêm metric `currency` vào lượt báo cáo đang gọi, lưu loại tiền ở chiến dịch; đọc múi giờ một lần lúc nối. Sau một lượt đồng bộ là biết chính xác gian nào dính.
- **Lát 1 — quy đổi:** bảng tỷ giá, đổi lúc ghi, tính lại số cũ của các gian ngoại tệ. Trước khi đẩy: mô phỏng trước / sau từng chiến dịch và dòng tiền của các gian đó.
- **Lát 2 — khách chỉnh:** ô phí cộng thêm, số nguyên tệ kèm theo, gợi ý ngân sách theo nguyên tệ.
- **Lát 3 — múi giờ khác Việt Nam:** cảnh báo. Chưa gặp ca nào.

## 6. Tin đã soạn cho khách

Ở cuộc trò chuyện 21/12 (ký Hiếu — Hubsell): báo ROI và hòa vốn vẫn đúng, chi phí và lãi lỗ chưa đúng, khoan bật tự loại video. Em không tự gửi.

## 7. Chưa kiểm / chưa biết

- TikTok dùng tỷ giá nào để đổi doanh thu shop sang tiền tài khoản.
- Loại tiền của cả 191 kết nối (mới đọc 3).
- 4 gian "USD4 vn": kết nối chết, chưa rõ khách đã bỏ hay cần nối lại.
- Điều khoản sử dụng trang JSON của Vietcombank. (Ngày nghỉ đã rõ: thứ bảy 19/12 và chủ nhật 20/12 trả tỷ giá thứ sáu 18/12.)
- Tài khoản nước ngoài có chịu thuế GTGT quảng cáo 10 % không.
- Số "không giới hạn ngân sách" ở tài khoản ngoại tệ; tài khoản ngoại tệ có chiến dịch thu phí theo đơn không.
- Ngoài phạm vi, ghi lại: gian HESMAN kết nối ghi ACTIVE nhưng lần đồng bộ cuối là 16/12.

## 8. Việc cần anh chốt

1. Tỷ giá mặc định: Vietcombank giá bán theo ngày tiêu (đề xuất), giá giữa thị trường, hay bắt khách tự nhập.
2. Có làm ô "phí cộng thêm %" cho khách không.
3. Thuế GTGT 10 % với tài khoản ngoại tệ: giữ như đang cộng, hay mặc định tắt cho các tài khoản này.
4. Số cũ của gian ngoại tệ: tính lại toàn bộ, hay chỉ đúng từ ngày sửa. (Bản xem thử đang nói với khách là đổi cài đặt thì ngày cũ cũng tính lại.)
5. Trong lúc chờ: có gắn dòng cảnh báo tạm trên Trợ lý của 3 gian đang dính không.
6. ROI thực có tính phí nạp không. Bản xem thử: không, giữ đúng số TikTok (mục 9).

## 9. Bản xem thử giao diện trên local (21/12, chưa commit)

Anh Trung: "Anh sẽ cần một hình ảnh giao diện local để nhìn xem thế nào" → "Làm thành một tab, cài đặt tỉ giá cho anh".

**Khách thấy gì**

- Trang Trợ lý quảng cáo TikTok có thêm tab **"Cài đặt tỷ giá"**, chỉ hiện khi gian đang chọn có tài khoản quảng cáo ngoại tệ. Mỗi tài khoản một thẻ:
  - Cách lấy tỷ giá: "Theo Vietcombank" (giá bán của từng ngày tiêu tiền, mặc định) hoặc "Tự nhập tỷ giá" (một số cố định).
  - Phí nạp cộng thêm (%), mặc định 0.
  - Dòng "Tỷ giá áp dụng" đổi ngay theo số đang gõ; nút "Lưu cài đặt" chỉ hiện khi có thay đổi hợp lệ.
  - Bảng chi phí từng ngày của kỳ đang xem: nguyên tệ TikTok báo · tỷ giá · phí nạp · quy đổi ra đồng, có dòng tổng.
- Tab Tổng quan: cột Chi phí và Doanh thu hiện số đồng, bên dưới là số nguyên tệ; ngân sách in bằng nguyên tệ ("600 USD/ngày"); một dòng nhắc tỷ giá đang dùng kèm đường dẫn sang tab cài đặt.

**Quy ước đang dùng trong bản xem thử (anh chưa chốt)**

- Phí nạp chỉ cộng vào chi phí. Doanh thu quảng cáo đổi theo tỷ giá trần.
- ROI thực giữ đúng tỷ lệ TikTok báo (nguyên tệ ÷ nguyên tệ), không đổi theo phí nạp — cùng cách với thuế GTGT quảng cáo hiện nay. Lãi/lỗ ước tính và Chi phí / đơn thì có tính phí nạp.

**Thật và giả** (lúc làm bản xem thử; từ mục 10 thì máy chủ đã trả số thật, lớp giả lập đã gỡ)

- Thật: mã giao diện ở `frontend/src/components/ads/tiktok-fx-settings-tab.tsx` (mới), `tiktok-ads-page.tsx`, `tiktok-ads-format.ts`, kiểu dữ liệu + hàm `saveTiktokAdsFxConfig` ở `frontend/src/lib/api.ts`.
- Giả: máy chủ chưa trả các trường `currency`, `*Orig`, `fx` và chưa có đường `PUT /api/quang-cao/tiktok/fx-config`. Bản xem thử dùng một lớp đứng giữa (tệp ở scratchpad của phiên, không nằm trong repo) thay số của gian demo bằng số nguyên tệ thật của gian khách 15–21/12 và tỷ giá Vietcombank thật từng ngày. Hai cấu hình chạy ở `.claude/launch.json`: `ads-fx-preview-proxy`, `frontend-ads-fx-preview` (cùng `backend-http`). Scratchpad bị dọn thì hai cấu hình này không chạy được nữa — gỡ khi không cần.
- Màn chi tiết chiến dịch (bấm vào một dòng) chưa đụng.

**Đã kiểm trên local**

- Gõ phí 4 % → tỷ giá áp dụng 27.352 ₫, lưu xong tổng kỳ 25.733.460 → 26.762.799 ₫, bảng Tổng quan đổi theo; ROI thực không đổi.
- Chuyển sang tự nhập 26.800 hiện đúng; phí 40 % báo chưa hợp lệ, không có nút lưu.
- Đo tràn ở 320 / 360 / 390 / 640 / 768 / 1024 / 1280 / 1366 / 1440 / 1700 / 1920: bảng mới và thẻ mới không tràn; bản tối đã chụp. Kiểm kiểu + lint sạch.
- Chưa kiểm: Safari / Firefox; gian có hai loại tiền; tài khoản GBP.

**Thấy thêm, có sẵn từ trước, chưa xử lý**

- `TableHeader` dùng chung có nền `bg-slate-50/60` không đổi theo bản tối (ra dải xám sáng, chữ mất). Bảng mới đã tránh bằng `bg-muted/50`; các bảng khác dùng `TableHeader` trần có thể đang dính.
- Thẻ số "Doanh thu GMV Max" ở màn 768: số 9 chữ số tràn mép thẻ.

## 10. Máy chủ (21/12, chưa commit)

### 10.1 Luật

- **Biết tài khoản nào ngoại tệ:** lượt đồng bộ xin thêm metric `currency` trong báo cáo GMV Max đang gọi (không tốn lượt gọi). Loại tiền lưu ở **chiến dịch** (`AdsCampaign.currency`) và ở kết nối (`tiktok_ads_store_links.currency`). Sàn không trả loại tiền cho một dòng → giữ loại tiền đã biết của chiến dịch; chưa biết → coi là đồng.
- **Không có nút bật/tắt cho khách** (anh chốt): cứ ngoại tệ là tự đổi. Tắt gấp phía mình: `ADS_TIKTOK_FX_OFF=1` trên **cả web lẫn worker** → ghi số như trước 21/12; bỏ biến đi thì lượt đồng bộ kế tự đổi lại.
- **Dòng số giữ cả hai:** `expenseOrig`, `gmvOrig`, `fxRate` + các cột cũ (`expense`, `broadGmv`, `directGmv`) chứa số đồng = nguyên tệ × tỷ giá. Mã đang đọc cột cũ không phải sửa.
- **Tỷ giá:** bảng `fx_rates` dùng chung (ngày · loại tiền), giá bán Vietcombank; ngày thiếu dùng dòng gần nhất trước đó; chưa có dòng nào thì **bỏ dòng số lượt đó**, không ghi sai đơn vị. Dòng hôm nay lấy lại sau 6 giờ (mặc định tự chọn). Loại tiền Vietcombank không niêm yết → giá tham khảo open.er-api.
- **Khách tự nhập tỷ giá** → một số cho mọi ngày. Đổi cài đặt = tính lại mọi ngày từ số nguyên tệ đã lưu, không gọi TikTok.
- **Phí nạp** không nằm trong cột `expense`. Cộng ở: `AdSpend` (Dòng tiền, Lãi/Lỗ, Tổng quan) và cột Chi phí / Chi phí mỗi đơn / Lãi-lỗ ước tính / biểu đồ của Trợ lý. ROI thực, nhận định, luật tự loại video giữ số TikTok.
- **Dòng ghi trước khi có quy đổi:** chiến dịch ngoại tệ mà dòng chưa có số nguyên tệ = cột `expense` đang chứa số nguyên tệ → lượt đồng bộ nhận lại và đổi một lần, rồi ghi lại `AdSpend` các ngày đó. Lần đầu thấy tài khoản là ngoại tệ thì kéo lại trọn 30 ngày.
- **Tầng sản phẩm / video** (đọc sống, không lưu): nhân một hệ số của khoảng xem = Σ chi phí đồng ÷ Σ chi phí nguyên tệ đã lưu → ngưỡng tự loại video (50.000 / 200.000 đ) chạy đúng.
- **Gợi ý ngân sách** nói bằng nguyên tệ ("600 USD lên 780 USD"), nấc tăng làm tròn theo đơn vị của tiền đó.

### 10.2 Tệp

- Migration `backend/prisma/migrations/20261221150000_tiktok_ads_foreign_currency`: thêm 6 cột (cho phép NULL / có mặc định, không viết lại bảng), bảng `tiktok_ads_fx_configs`, `fx_rates`, bật RLS hai bảng mới. Render tự áp khi deploy.
- Mới: `backend/src/services/fx-rates.ts`, `backend/src/integrations/tiktok-ads/fx.ts`, test `backend/src/integrations/__tests__/tiktok-ads-fx.test.ts`.
- Sửa: `tiktok-ads/report.ts` (xin `currency`, hệ số tầng video), `tiktok-ads/sync.ts` (đổi khi ghi, `tiktokReportRange`), `tiktok-ads/auto-run.ts`, `tiktok-ads/campaign-advice.ts`, `routes/ads-tiktok.ts` (trường ngoại tệ + mảng `fx` + `PUT /api/quang-cao/tiktok/fx-config`).

### 10.3 Đã kiểm

- TikTok thật (tài khoản nhà, chỉ đọc): bộ metric đầy đủ của lượt đồng bộ + `currency` chạy được ở cả PRODUCT lẫn LIVE; tầng video cũng nhận `currency`.
- Chạy thật trên database local với TikTok giả lập trả USD + tỷ giá Vietcombank thật, 20 phép kiểm đều đạt: gắn USD, ngân sách, tỷ giá từng ngày (chủ nhật dùng thứ sáu), nhận lại dòng cũ, `AdSpend`, đồng bộ lần hai không đổi số, phí 4 %, tự nhập 26.800, về mặc định, tắt gấp rồi bật lại, 6 chiến dịch tiền Việt cùng gian không bị đụng.
- Giao diện đọc thẳng máy chủ thật (đã gỡ lớp giả lập): lưu phí 4 % qua đường API thật, bảng đổi theo; đo 390 → 1920 + bản tối; console sạch.
- Test: 122 ca của bốn tệp TikTok Ads đạt; bộ lọc `tiktok ads fx` 869 / 871 — hai ca trượt ở `ads-rows-ledger-db.test.ts` (so sổ đơn với database local), chưa đối chiếu với master. `npm run build` máy chủ sạch; giao diện kiểm kiểu + lint sạch, chưa `next build`.

### 10.4 Trước khi đẩy lên production

- Chưa mô phỏng trước / sau trên số production. Phạm vi đổi số: chỉ chiến dịch của tài khoản ngoại tệ (hiện 3 gian đọc được). Gian tiền Việt: thêm một metric vào lượt gọi sẵn có, số không đổi.
- Sau deploy, lượt đồng bộ đầu của mỗi gian ngoại tệ sẽ gọi Vietcombank cho các ngày còn thiếu (tối đa 45 ngày một lượt).
- Chưa chạy trên tài khoản USD thật.

### 10.5 Giới hạn đã biết

- Thuế GTGT quảng cáo TikTok 10 % vẫn cộng như cũ lên `AdSpend` của các gian này. **Anh chốt 21/12: không sửa mã, khách tự tắt** ở Hóa đơn & Thuế → Thiết lập thuế → thẻ "Thuế GTGT quảng cáo" → công tắc TikTok (khách báo nạp tiền quảng cáo tài khoản đô không mất 10 %). Công tắc áp cho mọi gian TikTok của chủ shop; khách Trọng Nghĩa Bánh Tráng chỉ có một gian TikTok (đã kiểm production), chưa từng lưu thiết lập thuế nên đang ở mặc định bật.
- Chiến dịch đã dừng hơn 30 ngày trước lượt đồng bộ đầu không được gắn loại tiền → số cũ của chúng giữ nguyên.
- 4 gian "USD4 vn" kết nối chết: không tự sửa, phải nối lại.
- Trang chi tiết chiến dịch: số video đã là đồng, nhưng chưa in kèm nguyên tệ và chưa cộng phí nạp.
- Tab Hòa vốn sản phẩm: gợi ý ngân sách khởi điểm vẫn bằng đồng.
- Chiến dịch ngoại tệ thu phí theo đơn: phần "đã thu trong đơn" khi tính lại chưa gồm phí nạp (chưa gặp ca nào).
- Loại tiền Vietcombank không niêm yết: dùng giá tham khảo nhưng chữ trên tab vẫn ghi Vietcombank.
- App mobile chưa xem.
- Múi giờ tài khoản chưa đọc (ba tài khoản đã đo đều giờ Việt Nam).

### 10.6 Sau khi lên production (21/12)

- Push 14:50:32 → máy chủ web đúng bản 14:52:31, worker 14:52, web `app.hubsell.vn` có tab mới 14:53:23. Migration đã áp.
- 5 kết nối TikTok Ads đồng bộ trong 4 phút đầu sau bản mới, 0 lỗi.
- **Gian Trọng Nghĩa Bánh Tráng — lượt đồng bộ 15:21 (lần đầu mã chạy với tài khoản USD thật), đã đọc lại production:**
  - Kết nối ghi `USD`, không lỗi; 3 chiến dịch gắn `USD`, ngân sách 3.135 / 600 / 600 USD → 82.450.500 / 15.780.000 / 15.780.000 ₫.
  - Mọi ngày 06 → 21/12 đã đổi, không còn dòng cũ nào sai đơn vị. Ví dụ 17/12: 247,17 USD × 26.290 = 6.498.099 ₫; 08/12 (dòng ghi trước khi có quy đổi): 71,86 USD × 26.230 = 1.884.888 ₫.
  - `AdSpend` từng ngày bằng đúng tổng chiến dịch ngày đó (phí nạp đang 0).
  - Bảng tỷ giá có 30 ngày USD giá bán Vietcombank (22/11 → 21/12).
  - 7 ngày 15 → 21/12: 979,83 USD (tính tới 14:26) trước đây ghi 980 ₫, nay 26,16 triệu ₫ (ngày 21/12 đã lên 81,91 USD).
- Gian HESMAN: kênh đang DISCONNECTED. Gian GLOTECH: hạn đồng bộ quảng cáo đứng ở 01/12, lần cuối 28/11. Hai gian này không tự đổi cho tới khi đồng bộ chạy lại.

## 11. Nguồn

- Đo trực tiếp: Marketing API TikTok (token nhà + token khách, chỉ đọc), database production, Vietcombank, open.er-api.com — đều ngày 21/12/2026.
- [HYPD — TikTok GMV Max](https://www.hypd.ai/resources/blog/tiktok-gmv-max): số theo tiền của tài khoản quảng cáo (bên thứ ba).
- [TikTok — About GMV Pay](https://ads.tiktok.com/help/article/about-gmv-pay): mỗi nước một loại tiền, Việt Nam chỉ VND.
- [TikTok — báo cáo Product GMV Max](https://ads.tiktok.com/help/article/how-to-see-reporting-for-your-product-gmv-max-campaign?lang=en): định nghĩa chi phí, doanh thu, ROI; không nhắc loại tiền.
- [Hipo Agency](https://hipoads.com/tai-khoan-tiktok-ads-invoice-agency/), [Bado Agency](https://badoagency.com/dv-tiktok/), [LDH Media](https://ldhmedia.com/en/services/tai-khoan-tiktok-ads-vat): bảng phí thuê tài khoản (trang bán hàng, số tự công bố).
