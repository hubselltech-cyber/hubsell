# App mobile — Kho: sửa đồng loạt giá / tồn theo phân loại + sửa sản phẩm (KHẢO SÁT)

> 11/12/2026. Khách gửi ba ảnh app ShipXanh và đề xuất hai việc cho Kho trên app Hubsell. Anh Trung: "khảo sát và xem có làm được không? Đã làm là phải làm tốt hơn".
> **Trạng thái (11/12 chiều): lát A1 + B ĐÃ PHÁT HÀNH — commit + push master + OTA kênh production runtime 1.6.1 (mã commit, nhóm OTA, cách rút lại ở mục 9.9). Mới chạy thử trên bản web của app với shop thử, CHƯA thử máy thật. Hiện trạng mã ở mục 9.** Anh: "Thôi em cứ làm trước để xem lên nó sẽ như thế nào. Làm cẩn thận, code sạch, gọn, đảm bảo cấu trúc tree chuyên nghiệp".
> **Anh chốt phạm vi 11/12 (sau khi đọc khảo sát): "phần này chỉ là sản phẩm kho thôi. Nên giá bán cũng là giá bán ở sản phẩm kho, không liên quan tới sàn."** → BỎ lát S1 / S2 (sửa giá, sửa bài đăng trên sàn), không hỏi lại khách "giá bán nào", đừng đề xuất lại. Còn chờ anh: gọi làm A1 + B; có cho gõ đè tồn trên app (A2); đổi ảnh (C).

## 1. Khách xin gì

1. Chọn các phân loại bất kỳ của một sản phẩm rồi sửa một lượt **giá nhập, giá bán, tồn kho** (sản phẩm nhiều SKU, hiện phải gõ từng ô).
2. Sửa được **chi tiết sản phẩm** ngay trên app: tên, mô tả, thêm / bớt phân loại.

## 2. Ảnh ShipXanh cho thấy gì (và chỗ khác Hubsell)

- Danh sách trong ảnh là **bài đăng trên sàn** (tab Đang hoạt động 85 / Sắp hết hàng 32 / Hết hàng). Nút "Giá / Tồn" mở hộp 21 phân loại dạng ô bấm chọn, ba ô số bên dưới (Giá nhập · giá bán · Tồn kho), một nút OK.
- Màn "Chi tiết sản phẩm" sửa tên, mô tả có định dạng, nhãn, ảnh — tức là sửa thẳng **bài đăng trên sàn**.
- Hubsell tách hai thứ: **Tổng kho** (sản phẩm riêng của shop, anh chốt 05/11) và **Sản phẩm trên sàn** (chỉ nối + bật đồng bộ tồn). "Kho" trên app Hubsell là Tổng kho.
- Trong ảnh không thấy bước xem trước "số cũ → số mới" trước khi bấm OK (chỉ kết luận từ ba ảnh, em chưa dùng app ShipXanh).

## 3. Hiện trạng Hubsell (đã đọc mã 11/12)

### 3.1 App (`hubsell-mobile/src`)

| Việc | Có chưa | Ở đâu |
|---|---|---|
| Nhập thêm / xuất bớt tồn | Có, **từng phân loại một ô số**; không có "một số cho nhiều phân loại", không gõ đè tồn | `screens/StockPage.tsx` (hộp `StockSheet`), `/api/inventory/adjust`, `/adjust-bulk` |
| Giá vốn | Có ô "Giá chung cho cả mẫu" + giá chung theo tầng (màu / size); **không chọn được tập phân loại bất kỳ**; là giá riêng theo gian (SKU sàn), nằm ở màn Giá vốn chứ không ở Kho | `screens/CostPricesScreen.tsx`, `/api/finance/update-cost(-bulk)` |
| Giá bán | **Không có chỗ nào sửa** | — |
| Sửa sản phẩm (tên, phân loại, mã SKU, thêm phân loại) | **Chưa có** (ghi "⏳ mobile" từ 18/11) | — |
| Thêm sản phẩm | Có, bản gọn: sản phẩm đơn, không phân loại, không ảnh | `screens/ProductNewScreen.tsx` |

Hai chốt cũ đụng tới việc này: 04/10 anh chốt app **cộng / trừ theo số lượng, không gõ đè tồn**; 05/11 em phản biện **không làm ô "số chung cho cả mẫu" cho tồn** (gõ nhầm là cộng sai cả mẫu) — `docs/MOBILE-DAI-TU-DON-HANG-KHO.md` dòng 83.

### 3.2 Máy chủ — sản phẩm Tổng kho (đủ gần hết)

| Việc | Đường có sẵn | Ghi chú |
|---|---|---|
| Giá bán + giá vốn **khác nhau từng phân loại**, một lượt | `PUT /api/products/:id/group` (`services/product-group-edit.ts`) | Một giao dịch; giá vốn đi qua `applyCostPricesIn` (luật 27/11: SKU sàn đã nối theo, giá riêng lệch thì hỏi `ownCost`); cần quyền `warehouse.products`, giá vốn cần quyền tài chính |
| Sửa tên cả mẫu, tên phân loại, mã SKU, **thêm phân loại** (kèm tồn ban đầu) | cùng đường trên | Tối đa 100 phân loại thêm mỗi lượt lưu; mẫu ≤ 500 dòng |
| Cộng / trừ tồn nhiều mã | `POST /api/inventory/adjust-bulk` (≤ 200 mã) | Một giao dịch + một Phiếu kho |
| **Đặt tồn bằng số tuyệt đối** | `POST /api/inventory/set` (một mã, web đang dùng ở ô tồn); `POST /api/inventory/stocktake` (≤ 500 mã, ghi sổ kiểu kiểm kê) | Có khóa dòng + sổ kho; shop ON_HAND gõ thấp hơn phần đang giữ → 409 `BELOW_HELD`, phải `force` |
| Bớt phân loại | `DELETE /api/products/:id` (chỉ chủ shop; chặn khi có đơn / đang nối gian / còn tồn) hoặc `PATCH {isActive:false}` (Ngừng kinh doanh) | Không có "xóa phân loại" trong đường sửa cả mẫu |
| Đổi ảnh | **Chưa có** (web cũng chưa; `Product.imageUrl` chỉ ghi lúc tạo) | App đã có sẵn gói `expo-image-picker` |
| Mô tả | **Không có trường** trên `Product` | Mô tả chỉ có ở bài đăng sàn |

### 3.3 Máy chủ — bài đăng trên sàn (gần như chưa có gì)

Thứ duy nhất Hubsell ghi ngược lên sàn là **tồn**, và con số luôn tính từ Tổng kho (`stock-push-worker`). Không có hàm, route hay màn nào sửa trên bài đăng đang bán: **giá bán, tên, mô tả, ảnh, thêm / bớt phân loại** — cả Shopee, TikTok, Lazada. `ChannelProduct.price` chỉ đọc về. "Sao chép sản phẩm" chỉ **tạo bài mới**.

## 4. Đánh giá

- **Ý 1 hợp lý, nên làm.** Mẫu 21 phân loại hiện phải gõ 21 ô; phần máy chủ cho giá bán / giá vốn / cộng-trừ tồn đã đủ, gần như chỉ là việc của app, đi OTA được.
- **Chỗ phải hỏi lại khách: "giá bán" nào.** Giá bán ở Tổng kho của Hubsell dùng cho Bán tại quầy và để tham khảo, **không đẩy lên sàn**. Ở ShipXanh, sửa giá là sửa giá bài đăng trên sàn. Nếu khách cần cái sau thì đó là tích hợp mới với ba sàn (mục 5 lát S1), không nằm trong lát app.
- **Ý 2 chia đôi.** Sửa sản phẩm KHO trên app (tên, tên phân loại, mã SKU, thêm phân loại, ngừng / xóa phân loại): làm được ngay, máy chủ có sẵn. Sửa BÀI ĐĂNG trên sàn (tên, mô tả, ảnh, phân loại): chưa có nền nào, phải khảo sát API ba sàn trước; em nghiêng **chưa làm** — việc ít khi làm trên điện thoại, sai là hỏng bài đang bán.
- **Đặt tồn bằng số tuyệt đối trên app** trái chốt 04/10. Lý do cũ (đơn về trong lúc gõ thì đè mất lượt trừ) nay nhẹ hơn vì mọi shop đã chạy cách "hàng trong kho" từ 26/11 và máy chủ có khóa + rào `BELOW_HELD`; web vẫn cho gõ đè. Cần anh quyết.

## 5. Đề xuất lát làm ("tốt hơn" ở đâu)

| Lát | Nội dung | Máy chủ | Đi OTA |
|---|---|---|---|
| **A1** | Trong hộp mẫu ở Kho › Tồn kho thêm chế độ **Chọn nhiều**: chọn tất cả / chọn theo tầng (cả màu "Cam", cả cỡ "3 túi") / chấm từng phân loại → gõ MỘT số áp cho các dòng đã chọn: Nhập thêm, Xuất bớt, Giá bán, Giá vốn. Mỗi dòng hiện "cũ → mới" trước khi lưu; lưu một giao dịch (sai một dòng thì không dòng nào ghi); giá bán thấp hơn giá vốn thì cảnh báo | Không đổi | Được |
| **A2** | Thêm kiểu **"Đặt bằng"** cho tồn (gõ đè) trong cùng hộp | Có thể dùng `/inventory/stocktake`; phải kiểm chữ ghi trong nhật ký kho | Được — **chờ anh lật chốt 04/10** |
| **B** | **Sửa sản phẩm** trên app = bản app của hộp Sửa sản phẩm web: tên, tên phân loại, mã SKU, thêm phân loại, Ngừng kinh doanh / Xóa phân loại | Không đổi | Được |
| **C** | Đổi ảnh sản phẩm kho (web + app) | Cần đường tải ảnh riêng (ảnh hiện gắn vào lượt Sao chép, có cron dọn ảnh mồ côi) | App được, máy chủ lên trước |
| **S1** | Sửa **giá bán trên sàn** theo phân loại | Tích hợp mới ba sàn + luật khi đang chạy khuyến mãi; **chưa tra API** | Lát riêng, khảo sát trước |
| **S2** | Sửa tên / mô tả / ảnh / phân loại của bài đăng trên sàn | Tích hợp mới, lớn nhất | Em nghiêng chưa làm |

Điểm hơn ShipXanh ở A1 (so với những gì thấy trong ảnh): chọn theo tầng thay vì chấm 21 ô; xem trước cũ → mới; cộng / trừ có lý do + phiếu kho + nhật ký người làm; một giao dịch.

Rào quyền cần nhớ khi làm: tab Tồn kho mở cho quyền `warehouse.products` **hoặc** `orders`, nhưng đường sửa cả mẫu chỉ nhận `warehouse.products` / chủ shop; giá vốn cần quyền tài chính; xóa phân loại chỉ chủ shop → app phải ẩn đúng theo `accessOf`.

## 6. Chờ anh chốt

1. ~~Hỏi lại khách "giá bán" nào~~ — **ĐÃ CHỐT 11/12: giá bán = giá ở sản phẩm kho, không liên quan tới sàn.** Lát S1 bỏ.
2. Làm A1 + B trước (không đổi máy chủ)? — chờ anh gọi.
3. Có cho **gõ đè tồn** trên app (A2) không — lật chốt 04/10.
4. ~~S2 (sửa bài đăng trên sàn)~~ — **BỎ theo chốt 11/12** (việc này chỉ là sản phẩm kho). "Mô tả" khách xin sửa cũng rơi theo: sản phẩm kho không có trường mô tả.
5. Đổi ảnh sản phẩm kho (C): làm cùng đợt hay để sau.

## 7. Chưa làm trong lượt khảo sát này

- Chưa tra tài liệu API sửa giá / sửa bài của Shopee, TikTok, Lazada (chỉ xác nhận mã Hubsell chưa gọi).
- Chưa đo production: bao nhiêu mẫu có trên 10 phân loại, bao nhiêu shop dùng app để nhập / xuất.
- Chưa dùng thử app ShipXanh; nhận định về ShipXanh chỉ từ ba ảnh khách gửi.

## 8. Thiết kế trải nghiệm (11/12 — đã code theo bản này, xem mục 9)

Anh Trung 11/12: "tư duy cấu trúc nghiên cứu kỹ, đặc biệt là trải nghiệm dùng thật của khách hàng, phải đơn giản, nhanh, dễ dùng nhưng cũng phải đẹp nữa."

### 8.1 Ba tình huống dùng thật (cái quyết định cấu trúc)

| Tình huống | Khách cần | Giao diện hợp nhất |
|---|---|---|
| T1 — Hàng về theo phiếu, mỗi phân loại một số khác nhau (việc hằng ngày) | Gõ thẳng vào từng dòng | Mỗi dòng một ô số — **đúng như app hôm nay, không được chậm đi** |
| T2 — Nhiều phân loại CÙNG một số (lô mới về đều 50, đổi giá cả nhóm "1 túi", nhập giá vốn lần đầu) — đúng điều khách kêu | Chọn nhiều → gõ MỘT lần | Chế độ **Chọn nhiều** + thanh điền chung |
| T3 — Xem nhanh tồn / giá của cả mẫu trước khi sửa | Thấy số hiện tại cạnh số sắp đổi | Dòng nào cũng hiện "cũ → mới" |

Nhận xét từ ảnh khách gửi: 21 phân loại = 3 quy cách × 7 màu, khách chấm 7 ô (cả nhóm "1 túi" trừ một màu, thêm một ô nhóm "3 túi") → đơn vị "giống nhau" tự nhiên là **một tầng phân loại**, nhưng vẫn phải chấm lẻ được.

### 8.2 Cấu trúc

```
Kho › Tồn kho (danh sách mẫu — không đổi)
 └─ chạm mẫu → HỘP MẪU (hộp trượt sẵn có, mở ra vẫn ở "Tồn kho · Nhập thêm" như hôm nay)
      ├─ Đầu hộp: ảnh · tên · "21 phân loại · tổng tồn" · bút chì (Sửa sản phẩm) · X
      ├─ Thanh "sửa gì": Tồn kho · Giá bán · Giá vốn      (ẩn theo quyền; chấm nhỏ = tab đang có thay đổi chưa lưu)
      ├─ (Tồn kho) Nhập thêm | Xuất bớt                    + nút "Chọn nhiều"
      ├─ Danh sách phân loại, chia mục theo tầng — mỗi dòng MỘT ô số của tab đang mở, dưới ô hiện "cũ → mới"
      │     đầu mỗi mục có "Điền cả nhóm"
      ├─ CHẾ ĐỘ CHỌN NHIỀU: dòng thành ô chạm to (chạm = chọn), mỗi dòng hiện đủ Tồn · Giá bán · Giá vốn;
      │     thanh đáy ba ô "Nhập thêm · Giá bán · Giá vốn" + MỘT nút "Điền cho N phân loại"
      │     (ô nào để trống thì giữ nguyên) → điền xong quay về danh sách thường để soát
      └─ Chân hộp (ghim): một dòng tóm tắt + MỘT nút "Lưu" cho mọi thay đổi của cả ba tab
 └─ bút chì → màn SỬA SẢN PHẨM (toàn màn): tên · tên phân loại + mã SKU từng dòng · Thêm phân loại · ⋯ Ngừng kinh doanh / Xóa
```

### 8.3 Vì sao chọn cấu trúc này (và cái đã cân rồi bỏ)

- **Giữ nguyên đường nhanh nhất hiện có** (T1): chạm mẫu là gõ số nhập ngay. Mọi thứ mới chỉ hiện khi khách bấm "Chọn nhiều" / "Điền cả nhóm" hoặc đổi tab.
- **Ba ô trong thanh điền chung** = đúng thứ khách đã quen ở app kia ("cập nhật một lần cho xong"), nhưng khác ở chỗ: mỗi dòng đang chọn hiện số hiện tại; điền xong chưa ghi gì, quay về danh sách để soát "cũ → mới" rồi mới Lưu; điền được nhiều lượt (nhóm "1 túi" 50, nhóm "3 túi" 20) rồi Lưu một lần.
- **Một ô số mỗi dòng** ở danh sách thường: màn 320 px không đủ chỗ cho ba ô nhập trên một dòng; ô Tồn là số CỘNG / TRỪ nên không thể đặt chung kiểu với ô giá (số đặt thẳng).
- Đã cân rồi bỏ: (a) bảng ba cột sửa trực tiếp từng ô — ô Tồn gõ vào sẽ thành "gõ đè", trái chốt 04/10; (b) ô chọn hiện sẵn ở mọi dòng — chật màn 320 px (ô chọn + nút − ô + chỉ còn ~90 px cho tên); (c) tự điền ngay khi gõ không cần nút — bỏ chọn một dòng xong không rõ số có ở lại không.
- **Một nút Lưu**: gọi tồn trước (`adjust` / `adjust-bulk`, một giao dịch — xuất thiếu một mã thì không ghi gì), rồi giá (`PUT /api/products/:id/group`). Tồn hỏng → dừng, chưa ghi gì. Tồn xong mà giá hỏng → báo rõ "tồn đã lưu, giá chưa lưu" và giữ nguyên số giá đang gõ.
- **Rào = cảnh báo, không khóa**: giá bán thấp hơn giá vốn → dòng báo vàng, vẫn lưu được. Đổi giá vốn mà SKU sàn đã nối có giá riêng lệch → hộp hỏi với đúng hai nút anh đặt 27/11 ("Không thay đổi giá vốn của gian hàng" / "Áp thay đổi giá vốn lên gian hàng").
- **Đẹp** = theo đúng ngôn ngữ app đang có: hộp trượt bo 24, thanh chọn kiểu viên thuốc (`SegmentedTabs`), chip `PickChip`, nút `ActionButton` xanh emerald; số luôn `tabular-nums`; màu chỉ dùng cho nghĩa (xanh = tăng / đã đổi, đỏ = thiếu hàng, vàng = cảnh báo); dòng đang chọn nền xanh nhạt + dấu tích; rung nhẹ khi chọn.

### 8.4 Luật chi tiết phải giữ khi viết mã

- Sản phẩm đơn (một phân loại): không có "Chọn nhiều"; ba tab, mỗi tab một ô số to như hộp hiện nay.
- Phân loại không chia tầng được (một tầng, hoặc dưới 4 dòng): danh sách phẳng, chỉ có "Chọn tất cả" + chấm lẻ.
- Danh sách đang lọc / tìm (hộp chỉ hiện k/N phân loại khớp): giữ như hôm nay, chỉ sửa các dòng đang hiện.
- Quyền: tab Giá bán + bút chì cần `warehouse.products` hoặc chủ shop (nhân viên chỉ có quyền Đơn hàng vẫn nhập / xuất như cũ); tab Giá vốn + ô Giá vốn trong thanh điền chung cần thêm quyền tài chính; Xóa / Ngừng kinh doanh chỉ chủ shop.
- Ô tiền dùng dấu chấm nghìn; ô Tồn chỉ nhận số nguyên dương; lý do + vị trí (đang có) chỉ áp cho phần tồn, chỉ hiện ở tab Tồn kho.
- Soi trước khi giao: 320 / 390 / 430, sáng + tối, cỡ chữ 1,2×, bàn phím mở (thanh điền chung phải nằm trên bàn phím), mẫu 1 / 3 / 21 / 100 phân loại, tên phân loại dài.

### 8.5 Chờ anh duyệt

1. Cấu trúc 8.2 (bấm thử ở bản mẫu trong phiên 11/12).
2. Ba ô trong thanh điền chung, hay chỉ một ô theo tab đang mở.
3. Gõ đè tồn ("Đặt bằng") — vẫn chưa làm, chờ anh lật chốt 04/10; nếu làm thì là lựa chọn thứ ba cạnh Nhập thêm | Xuất bớt.

## 9. Hiện trạng mã (11/12 — đã phát hành, xem 9.9)

Không đổi máy chủ, không thêm thư viện, không gọi native, không đổi `app.json` / `package.json` → đi OTA được (runtime 1.6.1). Không thêm lượt gọi sàn nào.

### 9.1 Khách thấy gì

- **Kho › Tồn kho, chạm một sản phẩm** → hộp mẫu như cũ, thêm thanh **Tồn kho · Giá bán · Giá vốn** (tab nào có thay đổi chưa lưu thì có chấm xanh). Tab Tồn kho vẫn là − ô + từng dòng như trước. Tab giá: mỗi dòng một ô, ô trống in mờ giá đang có, gõ là hiện `cũ → mới`; nhắc "Thấp hơn giá vốn" / "Cao hơn giá bán" / "Áp cho N SKU sàn đã nối" (chỉ nhắc, không chặn).
- **Chọn nhiều** (nút cạnh Nhập thêm | Xuất bớt) hoặc **Điền cả nhóm** (đầu mỗi mục) → danh sách thành ô tích, mỗi dòng ba số Tồn · Bán · Vốn (hoặc kiểu LƯỚI 2–3 cột, mục 9.7); đáy có ba ô "Nhập thêm / Xuất bớt · Giá bán · Giá vốn" + nút **"Điền cho N phân loại"**. Ô để trống = giữ nguyên. Bấm Điền chỉ ghi vào BẢN NHÁP rồi quay về danh sách để soát; chưa lưu gì.
- **Một nút Lưu** cho cả ba loại thay đổi ("Lưu 21 thay đổi" + dòng tóm tắt "Nhập +350 · 7 phân loại · Giá bán 7 · Giá vốn 7"). Chỉ đổi tồn thì nhãn nút giữ kiểu cũ ("Nhập 12 — tồn còn 40").
- **Bút chì** ở đầu hộp → màn **Sửa sản phẩm**: tên sản phẩm, tên phân loại + mã SKU từng dòng, **Thêm phân loại** (điền sẵn giá bán + giá vốn theo dòng cuối, có ô tồn ban đầu), thùng rác xóa phân loại (chỉ chủ shop). Lưu xong về Tồn kho, mẫu được thay tại chỗ + một dòng báo.
- Đóng hộp / rời màn khi còn thay đổi chưa lưu → hỏi "Bỏ các thay đổi chưa lưu?" (Sửa tiếp / Bỏ thay đổi).

### 9.2 Ai thấy gì

| Tài khoản | Hộp mẫu | Màn Sửa sản phẩm |
|---|---|---|
| Chủ shop | ba tab | có; thùng rác xóa phân loại; dòng mới có ô giá vốn |
| Nhân viên có lá `warehouse.products` | Tồn kho · Giá bán (thêm Giá vốn nếu có nhánh `finance`) | có; không thùng rác; ô giá vốn theo nhánh `finance` |
| Nhân viên khác (vd chỉ `orders`) | y như trước: chỉ nhập / xuất tồn, không tab, không bút chì | không vào được (`RequireAccess`) |

App chỉ chép luật để ẩn / hiện (`accessOf().productEdit`, `.productCost`); máy chủ vẫn là bên quyết (`costPriceHidden`, cửa quyền của `PUT group`, `DELETE` chỉ chủ shop).

### 9.3 Thứ tự lưu của hộp mẫu

1. Có đổi giá vốn → hỏi TRƯỚC khi ghi bất cứ gì: (a) giá vốn cao hơn doanh thu đơn có quà 60 ngày (`POST /api/finance/cost-prices/gift-check`, chữ chép web, "Sửa lại" / "Vẫn lưu"; lượt kiểm hỏng thì bỏ qua, không chặn lưu); (b) SKU sàn đang đặt giá vốn riêng lệch cả giá cũ lẫn giá mới → hai nút chữ anh đặt 27/11 "Không thay đổi giá vốn của gian hàng" / "Áp thay đổi giá vốn lên gian hàng".
2. Tồn: `POST /api/inventory/adjust` (1 mã) hoặc `/adjust-bulk` (≥ 2 mã — một phiếu). Hỏng thì dừng, chưa ghi gì.
3. Giá: `PUT /api/products/:id/group`, chỉ gửi dòng / trường có đổi, kèm `productName` đang có.
4. Tồn xong mà giá hỏng: bản nháp tồn được xóa (bấm Lưu lần nữa không cộng tồn hai lần), hộp báo "Tồn kho đã lưu. Giá chưa lưu: …".

### 9.4 Cây tệp

```
hubsell-mobile/src
├─ api/products.ts                    đọc / lưu mẫu, xóa SKU, kiểm giá vốn quà tặng
├─ lib/stock-view.ts                  luật hiển thị tồn + gom mẫu (dời khỏi StockPage) + chia cột lưới ô chọn — test 6 ca
├─ lib/product-quick-edit.ts          bản nháp ba trường, điền chung, tóm tắt, payload giá, xung đột giá vốn riêng — test 11 ca
├─ lib/product-edit.ts                luật màn Sửa sản phẩm + dấu báo cho Tồn kho — test 11 ca
├─ theme/form.ts                      lớp chữ form dùng chung (tách từ ProductNewScreen)
├─ components/ChoiceOverlay.tsx       hộp hỏi lại nằm TRONG cùng Modal / màn (`useChoice`), không lồng Modal
├─ components/stock/
│  ├─ StockSheet.tsx                  khung hộp mẫu: tab, chọn nhiều, lưu
│  ├─ StockVariantRow.tsx             dòng phân loại: StockQtyRow, StockMoneyRow (memo)
│  ├─ StockSingleEditor.tsx           sản phẩm đơn: ô to
│  ├─ StockSelectMode.tsx             Chọn nhiều: dòng tích (danh sách), ô chọn (lưới), nút đổi kiểu xem, thanh điền chung
│  ├─ useSelectView.ts                kiểu xem Chọn nhiều khách chọn lần trước (nhớ theo máy)
│  └─ StockAdjustOptions.tsx          vị trí + lý do + ghi chú (tab Tồn kho)
├─ screens/StockPage.tsx              chỉ còn danh sách (1058 → 515 dòng)
├─ screens/ProductEditScreen.tsx      màn Sửa sản phẩm
└─ app/product-edit.tsx               route, cửa `productEdit`
backend/scripts/dev-seed-kho-sua-nhanh.ts   shop thử ở máy (chỉ chạy database localhost)
```

Sửa tệp có sẵn: `types/api.ts` (khối kiểu "sản phẩm kho theo mẫu"), `lib/permissions.ts` (`productEdit`, `productCost`), `components/SegmentedTabs.tsx` (chấm `dot`), `screens/ProductNewScreen.tsx` (dùng `theme/form` + `productCost`).

### 9.5 Khác web / cố ý không làm

- Dòng mới ở màn Sửa sản phẩm điền sẵn CẢ giá vốn theo dòng cuối (web chỉ điền giá bán) — thêm một màu cho mẫu đồng giá khỏi gõ lại.
- Màn Sửa sản phẩm KHÔNG sửa giá / tồn của dòng đang có (đã có hộp mẫu) — một việc một chỗ.
- KHÔNG có "Ngừng kinh doanh" trên app: `GET /api/products` mặc định chỉ trả SKU đang bán, ngừng xong là không bật lại được trên app. Máy chủ từ chối xóa vì đã có đơn / đang nối gian thì app in nguyên lý do + "(Ngừng kinh doanh làm trên máy tính, trang Tổng kho.)".
- Tên sản phẩm trong đầu hộp mẫu kẹp 2 dòng (trước đây không kẹp) — hộp có thêm hai hàng điều khiển, tên dài 5 dòng ở màn 320 che gần hết danh sách.
- Chưa làm: gõ đè tồn "Đặt bằng" (chờ anh lật chốt 04/10), đổi ảnh sản phẩm kho.

### 9.6 Đã kiểm / chưa kiểm (11/12)

**Đã kiểm:** app `tsc` sạch; backend `tsc` sạch (script seed); 48 ca test lib app xanh (27 ca mới + `permissions`, `product-new`); lint các tệp mới / sửa: không lỗi mới (còn 1 lỗi `set-state-in-effect` ở `StockPage` và 2 nhắc ở `SegmentedTabs`, `permissions` — có từ trước). Chạy bản web của app với máy chủ ở máy + shop thử (`dev-seed-kho-sua-nhanh.ts`): mẫu 21 phân loại chọn cả nhóm "1 túi" → điền +50 / 35.000 / 20.000 → soát ba tab → Lưu → hộp hỏi giá vốn riêng hiện đúng một SKU sàn → "Áp thay đổi…" → đọc lại qua API: tồn 27 → 77, giá bán 35.000, giá vốn 20.000, giá riêng của SKU sàn về trống (theo kho), một phiếu nhập; màn Sửa sản phẩm thêm phân loại "5 túi, Tím" (mã gõ thường được máy chủ viết hoa) → Tồn kho 21 → 22 phân loại tại chỗ; xóa phân loại đang nối gian → máy chủ từ chối, app in lý do; xóa phân loại tồn 0 → mất khỏi màn + Tồn kho báo "Đã xóa 1 phân loại"; hỏi lại khi rời màn còn thay đổi; mẫu 100 phân loại tên dài ở 320 px nền tối (không tràn ngang); sản phẩm đơn; nhân viên kho (không tab Giá vốn, không thùng rác, dòng mới không có ô giá vốn); nhân viên đơn hàng (hộp như cũ).

**Kiểm thêm trước khi phát hành (11/12 chiều, checklist DUA-APP mục 9 dòng 10 vì `StockPage` viết lại):** Xuất bớt 2 phân loại trong đó một dòng gõ 99 trên tồn 19 → dòng đó báo đỏ "Xuất được tối đa 19", nút Xuất khóa, không mã nào bị trừ; sửa về số hợp lệ → một phiếu xuất cho cả lượt, tổng tồn 57 → 48 đúng; sản phẩm đơn nhập 10 → 500 → 510.

**Chưa kiểm:** máy thật iOS / Android (bàn phím ảo che ô, cử chỉ kéo đóng hộp, phím Back Android); cỡ chữ hệ thống 1,2×; màn 430; ca "tồn lưu xong, giá hỏng" trên màn (mới qua test lib); vị trí "không bán" (shop thử không có); câu hỏi giá vốn quà tặng (shop thử không có đơn quà); mẫu vượt 100 phân loại (hộp chỉ tải 100 dòng đầu như trước); độ mượt khi màn Sửa sản phẩm vẽ 100 dòng × 2 ô nhập trên máy yếu.

### 9.7 Chọn nhiều có hai kiểu xem: danh sách + lưới (11/12 chiều)

Anh gửi ảnh màn chọn nhanh của ShipXanh (lưới ô 2 cột): "khách đang phải vuốt rất nhiều để tích, ví dụ sku 2 tầng có tới 50 phân loại thì việc đi tìm cũng khá là lâu" → rồi chốt: **"Không phải bỏ hẳn mà mình thêm tùy chọn dạng lưới"**. ⛔ Đừng bỏ kiểu danh sách.

- Hai nút biểu tượng (danh sách / lưới) ở hàng "Xếp theo" của chế độ Chọn nhiều. Lần đầu là **danh sách**; khách đổi sang lưới thì máy nhớ (`hubsell.stockSelectView`, cùng kho lưu với tùy chọn Sáng / Tối), lần sau mở Chọn nhiều là lưới luôn.
- **Danh sách** (như cũ): một dòng một phân loại, đủ Tồn · Bán · Vốn.
- **Lưới**: mỗi phân loại một ô chạm, số cột tự chia 3 / 2 / 1 theo tên dài nhất (`selectGridColumns`, luật ở dòng "Tên luôn đủ chữ" bên dưới; một số cột chung cho cả hộp để các mục thẳng cột); ô đang chọn nền xanh + dấu tích ở góc; dưới nhãn MỘT dòng số theo tab đang mở lúc bấm Chọn nhiều (Tồn / Bán / Vốn; hết hàng tô đỏ; đã điền chưa lưu tô xanh). Vẫn chia mục theo tầng, chạm đầu mục = chọn cả nhóm, đầu mục ghi "đã chọn 1/7" khi chọn dở (cả hai kiểu).
- **★ Tên phân loại / mã SKU LUÔN hiện đủ chữ** (anh Trung 11/12 chiều: "Đã test trường hợp sku dài chưa? Việc này khá quan trọng, sku phải luôn đủ ký tự để dễ nhìn"). Lúc anh hỏi là CHƯA test tên thật dài và ô lưới đang cắt ở 2 dòng → đã sửa: ⛔ không đặt `numberOfLines` cho tên phân loại / mã SKU ở bất cứ đâu trong hộp mẫu (ô lưới, dòng danh sách Chọn nhiều, dòng nhập tồn / giá `RowTitle`, đầu mục, hộp hỏi giá vốn riêng) — dài thì xuống dòng, các ô cùng hàng cao bằng nhau. Số cột của lưới: **3** khi tên dài nhất vừa một dòng, **2** khi vừa trong ba dòng, **1** khi dài hơn; bề ngang chữ là ước lượng (`estimateLabelWidth`: chữ hoa rộng hơn chữ thường) nên ước lượng lệch chỉ làm tên xuống thêm dòng, không bao giờ cắt. Chỗ VẪN rút gọn có chủ ý: tên SẢN PHẨM ở đầu hộp (2 dòng, tên đủ ở màn Sửa sản phẩm) và nhãn tóm tắt của chip "Xếp theo" ("Be sữa, Đen tuyền…").
- Hơn ảnh ShipXanh ở chỗ: nhãn trong ô chỉ là phần RIÊNG của phân loại (đầu mục đã nói "1 túi") nên ngắn và vừa 3 cột; chọn cả nhóm một chạm; có dòng số.
- Đo trên bản web: mẫu 21 phân loại xếp theo màu, một màn 390 × 844 thấy 15 ô (danh sách thấy 9 dòng); mẫu 100 phân loại ở 320 px lưới 2 cột, chiều dài còn khoảng một nửa.
- Đã kiểm: `tsc` sạch, 49 ca test lib xanh (ca chia cột gồm tên dài, mã viết HOA, cỡ chữ 1,3×), lint không lỗi mới; soi 390 sáng (3 cột và 2 cột), 320 tối 100 phân loại (không tràn ngang), đổi kiểu rồi tải lại trang vẫn nhớ. Ca tên dài (seed thêm "Áo khoác gió" hai tầng tên tới 37 ký tự và "Khăn ướt" đặt tên bằng mã viết HOA liền 39 ký tự): 390 lưới 2 cột tên xuống 2 dòng đủ chữ; 320 lưới về 1 cột; danh sách và dòng nhập tồn ở 320 hiện đủ cả tên lẫn mã SKU 39 ký tự; không phần tử nào tràn ngang hay bị cắt. Chưa kiểm: máy thật (cách iOS / Android ngắt một mã liền không có gạch nối), cỡ chữ 1,2× trên màn.

### 9.7.1 Thẻ sản phẩm ngoài danh sách hiện GIÁ BÁN thay dòng "N phân loại" (11/12 chiều)

Anh Trung (khoanh dòng "9 phân loại · 1 hết hàng" trên thẻ): "Em thay phần phân loại bằng giá bán đi. cho màu nhẹ nhàng dễ nhìn chút rồi đẩy OTA nhé".

- Dòng thứ hai của thẻ mẫu nhiều phân loại nay là **giá bán của sản phẩm kho** (xanh ngọc nhạt, chữ 12): một giá khi mọi phân loại bằng nhau, khoảng "120.000 – 150.000 ₫" khi lệch (`sellingPriceText` ở `lib/stock-view.ts`). Sau giá vẫn giữ "· N hết hàng" (đỏ) / "· N sắp hết" (vàng); đang lọc / tìm thì thêm "· 1/3 phân loại". Số phân loại của mẫu vẫn ở đầu hộp mẫu.
- Sản phẩm đơn: giữ dòng mã SKU, thêm dòng giá bán ngay dưới.
- Chưa đặt giá (0): dòng 0 không kéo khoảng giá về 0; cả mẫu chưa đặt giá thì mẫu nhiều phân loại hiện "N phân loại" như trước, sản phẩm đơn không có dòng giá — không in "0 ₫" (shop chỉ bán sàn thường không đặt giá cho sản phẩm kho).
- Số lấy từ đâu: `GET /api/products` vốn đã trả `sellingPrice` của từng SKU → máy chủ không đổi, không thêm lượt gọi. Lưu giá bán trong hộp mẫu xong thì thẻ đọc lại ngay (`StockSheetResult.priceSaved` → `rereadStock`).
- Màn hẹp: cả khoảng giá và cả cụm "· 3 hết hàng" dùng dấu cách không ngắt nên xuống dòng nguyên cụm, không gãy giữa chừng.
- Đã kiểm: `tsc` sạch, 50 ca test lib (thêm 1 ca giá: bằng nhau / khoảng / có dòng 0 / cả mẫu 0 / thiếu trường); soi 390 sáng + 320 tối (không tràn ngang); đổi giá một phân loại 120.000 → 150.000 trong hộp mẫu, thẻ ra "120.000 – 150.000 ₫" ngay; tìm theo mã ra "150.000 ₫ · 1/3 phân loại". Chưa thấy trên màn: nhánh "cả mẫu chưa đặt giá" (shop thử mẫu nào cũng có giá, mới qua test); máy thật.

### 9.8 Chờ anh

1. Thử trên máy thật sau khi nhận OTA (mở app hai lần).
2. Thanh điền chung: giữ ba ô, hay một ô theo tab đang mở.
3. Gõ đè tồn "Đặt bằng" — vẫn chưa làm.
4. Màn Sửa sản phẩm đang xếp ô tên phân loại và ô mã SKU chồng dọc (bền ở màn 320 / cỡ chữ to nhưng mẫu nhiều phân loại phải cuộn dài) — anh muốn xếp ngang hai ô thì nói.
6. **Để sau — ô lọc nhanh trong Chọn nhiều (11/12 ~15:35).** Anh gửi ảnh máy thật: lưới xếp theo tên A → Z nên "Mặt bạc 013" và "Mặt vàng 013" nằm xa nhau ("Đúng là không có phương án nào vẹn đôi đường"). Gốc: mẫu đặt tên MỘT tầng (không dấu phẩy) nên app không tách được phần số để gom; mẫu hai tầng đã có "Xếp theo". Em đề xuất ô lọc trong Chọn nhiều (gõ "013" → còn hai ô → "Chọn tất cả"; xóa chữ thì về đủ, ô đã chọn vẫn giữ); không nghiêng về tự đoán số cuối tên làm tầng (dễ gom sai kiểu "Áo 2 lớp"). Anh: "Thôi được tạm vậy đã. bổ sung sau" → CHƯA làm, chờ anh gọi.
5. ~~Commit + push + OTA~~ — anh bảo 11/12 chiều: "Dọn dẹp, commit, push và đẩy OTA luôn nhé" → mục 9.9.

### 9.9 Phát hành 11/12/2026 ~15:15 (anh: "Dọn dẹp, commit, push và đẩy OTA luôn nhé")

- **Hai commit, đã push master:** `1c355de9` (hộp mẫu ba tab + Chọn nhiều danh sách / lưới + màn Sửa sản phẩm + script seed) và `e81d1e3a` (thẻ sản phẩm hiện giá bán, mục 9.7.1). Chỉ gồm việc này; việc dở khác trong cây (`apple-iap`, `PlanStoreScreen`, `PlanCard`, `PageGuard`, `crash-guard`, chỉ mục 01/12 ở `schema.prisma`, các tài liệu khác) để nguyên, không commit, không đi theo OTA. `docs/README.md` chỉ commit đúng một dòng của việc này.
- **Biên dịch đúng commit** trong worktree sạch trước mỗi lần push: app `tsc` sạch, 49 rồi 50 ca test lib xanh.
- **Máy chủ không đổi mã chạy** (chỉ thêm `backend/scripts/dev-seed-kho-sua-nhanh.ts`, ngoài phạm vi build) — không migration, không cần chờ máy chủ lên trước.
- **OTA:** `node scripts/ota-update.mjs` từ worktree thưa tại `e81d1e3a` (junction `node_modules`, đã gỡ; worktree đã xóa) → kênh `production`, runtime 1.6.1, nhóm `07c48044-ac9e-420f-bb55-4db777404645`. Máy 1.6.0 trở xuống không nhận. Khách nhận ở lần mở app thứ hai. Lượt OTA đầu (tại `1c355de9`) bị dừng giữa chừng để thêm giá bán lên thẻ — đã đọc `eas update:list`: không lên kênh.
- **Rút lại** = `npx eas-cli update:republish --channel production` chọn nhóm `afff6153` (bản tab Lãi lỗ đơn hàng 11/12).
- **Chưa làm sau phát hành:** thử máy thật iOS / Android (bàn phím ảo, kéo đóng hộp, phím Back, cách ngắt dòng mã liền), cỡ chữ 1,2×, màn 430, nhánh "cả mẫu chưa đặt giá" trên màn.
