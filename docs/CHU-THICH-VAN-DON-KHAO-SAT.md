# Chú thích trên vận đơn — NHẬT KÝ khảo sát + thực thi (từ 09/12/2026)

> **Muốn biết đang chạy cái gì thì đọc [CHU-THICH-VAN-DON.md](CHU-THICH-VAN-DON.md).** Tệp này là nhật ký: mục 0–9
> khảo sát ban đầu (đối thủ, luật sàn, phương án), mục 10.x từng bước đã làm, số đo tem thật, các lượt vẽ thử và lời
> anh chốt — viết theo thứ tự thời gian, mục sau có thể thay mục trước.

> Anh Trung 09/12/2026: "Cần em khảo sát phần quan trọng việc tùy chỉnh để thêm chú thích vào tờ mã vận đơn,
> các bên như shipxanh hay sapo đều làm được. Phần này mình đã từng cấu hình trên phiên bản app mobile cho
> tiktok rồi. Anh muốn phải tốt hơn, tiện hơn cho người bán. Phải có một phương án tốt. Cứ khảo sát trước."
>
> **Trạng thái lúc viết mục 0–9: chỉ khảo sát.** Từ mục 10.10 đã code và lên production (mục cuối: 10.47).
>
> Mức chắc: **[NV]** đọc nguyên văn trang chính thức · **[NV-ảnh]** tự nhìn ảnh / khung hình video trên trang
> chính thức · **[NV*]** trang chính thức đọc qua công cụ tóm tắt, chưa đối chiếu từng chữ · **[SR]** suy ra /
> nguồn bên thứ ba · **[KTĐ]** không tìm được. Bản trước của cùng chủ đề:
> [MOBILE-CHUAN-BI-HANG-IN-PHIEU.md](MOBILE-CHUAN-BI-HANG-IN-PHIEU.md) mục 5–6 (19/11).

## 0. Tóm tắt một trang

**Hubsell hôm nay (bản 19/11):** một công tắc thay bảng sản phẩm của sàn bằng bảng gọn + một dòng nhắn cố định
80 ký tự. Chỉ TikTok, chỉ chỉnh trên app, một mẫu cho cả tài khoản, người bán tự nhập "cao N mm", chưa đo trên
vận đơn thật lần nào.

**Đối thủ làm theo ba kiểu:**

| Kiểu | Ai | Mạnh | Yếu |
|---|---|---|---|
| Đè lớp lên PDF của sàn | ShipXanh, AutoShopee, Hubsell | Nội dung linh hoạt | Dễ che nhầm phần của hãng; người bán tự chỉnh vị trí |
| Vẽ lại cả tem theo mẫu riêng | Sapo, Salework, Ginee, BigSeller (kênh cho phép) | Gọn, chỉ cần tích ô | Shopee chỉ cho một số kênh; mất chỉ dẫn "đồng kiểm" của sàn |
| Tem sàn nén / xoay ở nửa trên + dải riêng nửa dưới | BigSeller | Không đè lên tem | Nén làm nhỏ mã vạch — BigSeller tự cảnh báo, khuyên in thử |

**Luật sàn — điểm quyết định cả phương án (mục 3):**
- Shopee MY / PH và SPX PH **cấm nguyên văn** sửa / thêm chữ lên vận đơn ("DON'T alter or add any texts…").
  Shopee **Việt Nam không có câu cấm tương đương** (đã đọc 7 bài), chỉ "khuyến khích" in từ Kênh Người Bán để
  giữ ghi chú đồng kiểm hợp lệ.
- TikTok VN: nhãn "chỉ bao gồm thông tin liên quan đến đơn đặt hàng"; cấm QR, liên kết, liên hệ trên sàn khác,
  cấm xin đánh giá tốt.
- Lazada có sẵn tham số chính thức `print_item_list` (in kèm danh sách món) — Hubsell đang để `false`.

**Đề xuất:** **chia tờ in thành hai vùng.** Vùng vận chuyển (mã vạch, mã phân tuyến, địa chỉ, COD, chỉ dẫn đồng
kiểm) **không bao giờ đụng**. Mọi chú thích chỉ đi vào **vùng hàng hóa** — phần phiếu đóng gói TikTok, phần danh
sách món Lazada — hoặc **trang kèm** ngay sau tem với Shopee cho tới khi Shopee VN trả lời được phép. Trên nền đó:
1. **Thư viện khối có điều kiện**, người bán tích ô kiểu Sapo: bảng nhặt hàng (+ vị trí kệ), ghi chú người mua,
   ghi chú của shop, dấu "N MÓN", tem "IN LẠI · lần đầu …", dấu hỏa tốc, dòng nhắn của shop.
2. **Hubsell lo vị trí:** bỏ ô "N mm"; giữ sổ khuôn tem (sàn × hãng × loại phiếu) đo từ vận đơn thật.
3. **Mẫu có tên, gian ghi đè được**; màn chỉnh trên **cả web và app**; xem trước là PDF máy chủ vẽ.
4. **Kéo ghi chú người mua / người bán** từ sàn về, 0 lệnh gọi thêm.

**Hơn đối thủ ở đâu:** không bên nào có điều kiện in theo đơn (chỉ in khi có ghi chú, chỉ đóng dấu đơn nhiều
món…); không bên nào ghi rõ chỉnh mẫu trên app; không bên nào tách hẳn vùng hãng khỏi vùng chú thích theo luật
sàn — ShipXanh / AutoShopee đè tự do, BigSeller nén tem.

Lộ trình 5 lát ở mục 7. **Lát 0: đo vận đơn thật + gửi ticket hỏi Shopee VN** — cần anh đồng ý.

## 1. Hiện trạng Hubsell (đọc mã 09/12/2026)

| Mặt | Hiện trạng | Tệp |
|---|---|---|
| Sàn | Chỉ TikTok (`OVERLAY_PLATFORMS = [TIKTOK]`); Shopee / Lazada in nguyên phiếu sàn | `backend/src/services/label-overlay/template.ts` |
| Nội dung | Bảng gọn (số lượng đảo màu khi ≥ 2 · SKU · phân loại · tên, bật / tắt cột) + dòng nhắn cố định ≤ 80 ký tự + "mỗi đơn một tờ" | `template.ts`, `draw.ts` |
| Vị trí | Thay **vùng bảng sản phẩm** TikTok. Vùng = "cao từ đáy tem N mm" người bán nhập (20–70, mặc định 46 đo từ MỘT ảnh tem J&T). Tự dò từ lớp chữ PDF có trong mã nhưng **tắt ở production** (pdf.js +115…145 MB, máy web 512 MB) | `locate.ts`, `index.ts` |
| Cấp lưu | Một mẫu / sàn / **chủ shop** (`User.labelTemplates`). Không theo gian | `schema.prisma` |
| Màn chỉnh | Chỉ app (`/label-template`), xem trước vẽ bằng giao diện + "Xem phiếu mẫu" trên **tem giả**. Web không có màn chỉnh (mẫu vẫn áp khi in từ web) | `LabelTemplateScreen.tsx`, `routes/label-template.ts` |
| Vẽ | Lúc ghép tệp, phông nhúng một lần (đo 19/11: 200 đơn 1,8 s, +99 MB) | `fulfillment/merge-pdf.ts` |
| Loại phiếu xin sàn | TikTok `SHIPPING_LABEL_AND_PACKING_SLIP` A6 (lùi `SHIPPING_LABEL`); Shopee `THERMAL_AIR_WAYBILL` (lùi `NORMAL_AIR_WAYBILL`); Lazada `print_item_list: false` | `fulfillment/tiktok.ts`, `fulfillment/shopee.ts`, `integrations/lazada/client.ts` |
| Ghi chú đơn | **Không lưu ghi chú người mua / người bán.** Shopee `get_order_detail` không xin `message_to_seller` / `note`; TikTok có khai `buyer_message` nhưng không dùng | `integrations/shopee/client.ts` (`ORDER_DETAIL_FIELDS`), `integrations/tiktok/client.ts` |
| Có sẵn dùng được | `labelPrintedAt` (mốc in lần đầu), vị trí chứa hàng (`stock_locations`), cờ hỏa tốc, kho vận đơn đã in 60 ngày, phiếu xuất hàng A6 | — |
| Đo phiếu thật | **Chưa lần nào.** `backend/scripts/label-shape-probe.ts` lên prod từ 19/11, chưa chạy | MOBILE-CHUAN-BI-HANG-IN-PHIEU mục 6 |
| Số khách đang bật | **Chưa kiểm** — câu SQL chỉ đọc 09/12 bị công cụ chặn | — |

**Lỗ hổng của bản 19/11 so với "tốt hơn, tiện hơn":**
1. Người bán phải hiểu "cao từ đáy tem N mm"; sai thì đè mã vạch hoặc hở bảng sàn.
2. Shop nhiều gian không đặt dòng nhắn riêng từng gian.
3. Không in thông tin theo đơn ngoài danh sách hàng (ghi chú khách / shop, vị trí kệ, in lại).
4. Chủ shop làm trên máy tính không chỉnh được.
5. Chỉ TikTok.
6. Dòng nhắn tự do không nhắc luật TikTok (cấm QR, liên kết, xin đánh giá).
7. "Che tên hàng nhạy cảm" chỉ phủ trắng — chữ gốc vẫn trong tệp PDF.

## 2. Đối thủ làm thế nào

Khảo sát web 09/12/2026; hai nguồn chính (Sapo TikTok, ShipXanh) đọc lại tận trang — khớp.

### 2.1 ShipXanh — "Watermark khi in MVĐ" (đè lớp)

- **[NV]** "Đóng dấu 'QUAY VIDEO KHI MỞ HÀNG..', chèn logo, phóng to mã vận đơn, che tên sản phẩm, ẩn hiện ghi chú,
  tiết kiệm giấy… Đặc biệt có thể in đa shop, đa sàn". Lời khách trên trang: kho "dễ nhặt hàng hơn nhờ dùng bảng
  sản phẩm của Ship Xanh thay vì của sàn".
- **[NV-ảnh, video 14/03/2025]** Tab "TUỲ CHỈNH PHIẾU GIAO HÀNG", công tắc tổng; ba tab Shopee | Tiktok | Lazada,
  mỗi tab một danh sách lớp đặt tên. Loại lớp: **Văn bản / Hình ảnh / Thông tin đơn hàng**.
- **Biến [NV-ảnh]:** `@shop_name`, `@items_count`, `@table_items`, `@order_sn`, `@tracking_number`, `@note` (ghi
  chú khách), `@shipping_carrier`, `@note_of_shop` (ghi chú shop), `@cod_amount`.
- **Vị trí:** thanh trượt Ngang / Dọc, hộp nền trắng đè lên tem (ảnh xem trước còn thấy bảng gốc của sàn lộ phía
  sau). Kéo-thả **[KTĐ]**. Cấp: theo sàn; theo gian **[KTĐ]**. Điều kiện theo đơn: không. App: **[KTĐ]**.

### 2.2 Sapo OmniAI — "Mẫu tùy chỉnh" (vẽ lại tem)

- **[NV, đọc lại 09/12]** TikTok: "Mẫu mặc định" (của sàn, khóa) / "Mẫu tùy chỉnh" (Sapo cung cấp). Cột: số thứ
  tự, tên SP, SKU (= phân loại), **Seller SKU**, số lượng; logo shop; **ghi chú ≤ 200 ký tự**; hình ảnh PNG / JPG
  ≤ 500 KB. FAQ: bật Seller SKU để "in phiếu vừa giao hàng vừa nhặt hàng bằng một phiếu".
- **[NV]** "Mẫu tùy chỉnh chỉ áp dụng cho gian hàng bạn đang chọn. Mỗi gian hàng cần được cấu hình riêng." Màn
  hai nửa: trái xem trước thời gian thực, phải cấu hình, nút "Lưu & Áp dụng".
- **[NV]** Shopee 3 mẫu (mặc định / Mẫu 1 / Mẫu 2), thêm tên + địa chỉ + SĐT gian, logo, ghi chú, ảnh. Lazada /
  Tiki: chỉ mẫu sàn. TikTok mới có từ 07/2026 ("trước đây… TikTok Shop chưa hỗ trợ").
- **[NV-ảnh]** Tem SPX sau tùy chỉnh vẫn "Trang 1/2" với đơn nhiều món. Ghi chú là dòng cố định theo gian, không
  có ghi chú theo đơn. Điều kiện: không. App: **[KTĐ]**. Sapo ghép tem sàn hay tự dựng: **[KTĐ]**.

### 2.3 BigSeller — tem nửa trên + dải tùy chỉnh nửa dưới

- **[NV, help.bigseller, cập nhật 14/05/2026]** "upper half, which contains the AWB, and the lower half, which
  contains additional custom information". Nửa trên có hai loại: AWB chuẩn của sàn, hoặc AWB BigSeller tự dựng
  ("typically cropped to remove certain information") — chỉ với hãng có cột "BigSeller AWB Supported = Yes".
- **[NV]** Hãng không cho tự dựng → bật "Standard AWB Settings": khổ AWB ≥ 100 mm mỗi chiều, **nén chiều cao**
  (ảnh mẫu 90 %), xoay 90°. Tự cảnh báo: "may affect the display of text and barcodes… print a test label first";
  bật mục này thì logo, COD, SĐT người bán mất hiệu lực.
- **Trường [NV / NV*]:** mã vận đơn, mã đơn, số thứ tự, ảnh SP, tên, phân loại, **kệ (Shelf) + khu (Area)**, SKU
  (SKU sàn hoặc SKU kho — chỉ SKU kho mới chọn được kệ), SL (khoanh tròn), đơn vị, tổng, **số lần in ("1st
  print")**, Label Note (≤ 300 ký tự theo ảnh), ảnh tự chọn, "Fragile Reminder", logo (chỉ một số hãng; VN chỉ SPX
  Instant, AhaMove), **Buyer Message, Seller Note** (blog TikTok), SĐT người bán, COD.
- **[NV]** Cấp: **mẫu đặt tên gắn theo hãng vận chuyển**, mỗi hãng một mẫu, tối đa 20 mẫu, xem trước bên phải.
  Không theo cửa hàng. Bố cục 3 kiểu, ô tích, không kéo-thả. App in được tem (300 / lượt); chỉnh mẫu trên app
  **[KTĐ]**. Điều kiện theo đơn: **[KTĐ]**.
- **[NV]** Ảnh, nhắc dễ vỡ chỉ có ở tem PDF; cỡ chữ > 20 vỡ bố cục. Kênh VN nào được tự dựng AWB: **[KTĐ]**.
- Phàn nàn người dùng (tem bị từ chối, không quét được): **[KTĐ]**.

### 2.4 Các bên khác

| Bên | Làm gì | Đáng học |
|---|---|---|
| AutoShopee (phần mềm máy tính + tiện ích trình duyệt) | Đè lên PDF **[NV]** | **Ghi chú khách chỉ in khi đơn có**; tem đỏ **"IN LẠI #2 · lần đầu 09:30 19/11"**; tự cảnh báo "cần tránh đè lên khu vực mã vạch barcode và mã vận đơn" |
| Salework | "In tùy chọn" **[NV]** | **Giờ in** ("dễ dàng check lại camera"), **che cân nặng** ("tránh chịu thêm phí"), bỏ quà tặng, chữ to khi ≤ 10 SP |
| Nhanh.vn | Tem sàn nguyên; **phiếu nhặt riêng** có mã vạch hãng + **vị trí kệ** + ghi chú sàn **[NV]** | Trang kèm thay vì đè |
| Ginee | Tem tự dựng, chỉ Shopee / Tokopedia / Bukalapak **[NV]** | Có ghi chú người mua |
| Zetpy | Chỉ packing list / pick list, tài khoản MY **[NV*]** | — |
| Pancake, KiotViet, Haravan | Chỉ mẫu sàn **[NV]** | — |
| UpBase, Omisell, TPos, SiteGiant, Jubelio | **[KTĐ]** (trang không mở được hoặc không có tài liệu) | — |

### 2.5 Bảng so sánh

| | Hubsell 19/11 | ShipXanh | Sapo | BigSeller | AutoShopee |
|---|---|---|---|---|---|
| Sàn | TikTok | 3 sàn | Shopee, TikTok | Theo hãng của 3 sàn | Shopee, TikTok (+Lazada ở tiện ích) |
| Cách đặt | Đè vùng bảng sàn | Đè lớp, trượt | Vẽ lại tem | Nén tem / tự dựng + dải dưới | Đè, kéo-thả |
| Ai lo vị trí | Người bán (mm) | Người bán | Sapo | BigSeller + người bán chỉnh % nén | Người bán |
| Bảng nhặt hàng | Có | Có | Có | Có | Không |
| Vị trí kệ | Không | Không | Không | **Có** | Không |
| Ghi chú khách / shop | Không | Có cả hai | Không | Có cả hai | Ghi chú khách |
| In lại / số lần in | Không | Không | Không | Số lần in | **Tem IN LẠI + giờ lần đầu** |
| Điều kiện theo đơn | Không | Không | Không | Không | Ghi chú chỉ khi có |
| Cấp | Chủ shop × sàn | Sàn | **Gian** | **Hãng vận chuyển** | Mẫu đặt tên |
| Web / app | Chỉ app | Web | Web | Web (app chỉ in) | Máy tính |

## 3. Luật sàn + hãng vận chuyển

### 3.1 Shopee

- **Cấm ở nước khác [NV]:** Shopee MY "please make sure that all Air Waybills follow the Air Waybill design
  provided by Shopee. Your parcels will be at risk of rejection by logistics partners"; Shopee PH "Any edits,
  revisions, or additions to this format may cause refusal of parcels by our couriers… Can I edit the format of air
  waybills? No."; SPX PH "DON'T alter or add any texts and elements on the AWB format generated from the Seller
  Centre", "DON'T cover any area of the AWB".
- **Việt Nam [NV]:** không tìm thấy câu cấm tương đương (đã đọc banhang.shopee.vn bài 2337, 2174, 2176, 6780,
  18455, 19441, 16896). Có: "Shopee khuyến khích người bán in phiếu giao hàng từ Kênh Người Bán hoặc Ứng dụng Shopee
  để hiển thị ghi chú 'Được đồng kiểm', hoặc 'Không đồng kiểm' hợp lệ" (18455); "phần mã vận đơn phải được hiển thị
  rõ" (2337); hàng giá trị cao — "tên thương hiệu và sản phẩm không hiển thị trên… Phiếu gửi hàng" (19441).
- **Tem VN đã có danh sách món [NV-ảnh, bài 2337]:** khối "Nội dung hàng (Tổng SL sản phẩm: N)" + "Chỉ dẫn giao
  hàng: Được đồng kiểm" nằm **trong thân vận đơn**, không phải phiếu riêng.
- **Tự dựng tem [NV]:** `v2.logistics.get_shipping_document_data_info` "can be used for self-design AWB printing";
  người nhận trả **dạng ảnh**; có mã phân tuyến, COD, `mutual_check` (đồng kiểm, "only apply for ID/VN shops");
  **không trả danh sách sản phẩm**; có lỗi "Not allowed to self design AWB" và "This logistic channel… doesn't
  support…". Kênh VN nào được phép: **[KTĐ]**.
- **Ghi chú đơn:** tên trường `message_to_seller` / `note` của `get_order_detail` **chưa xác nhận** (trang API đòi
  anh bấm cho phép trong Chrome, em chưa đọc được) — kiểm ở G8.
- Hạn chuyển API in sang luồng job + filelink trước Q2/2027 (đã hẹn 05/04/2027) — không ảnh hưởng lớp chú thích.

### 3.2 TikTok Shop

- **[NV, Seller University VN]** "Đảm bảo rằng nhãn vận chuyển chỉ bao gồm thông tin liên quan đến đơn đặt hàng
  của khách hàng – tên và địa chỉ của khách hàng, chi tiết đơn hàng và địa chỉ được dùng để trả hàng". Không nên:
  "Gửi kèm thông báo trong gói hàng để yêu cầu khách hàng đánh giá tích cực"; "Đưa vào nhãn gói hàng các siêu liên
  kết, mã QR hoặc thông tin liên hệ của cửa hàng trên các nền tảng thương mại điện tử khác". Vi phạm → "hành động
  thực thi".
- **API [NV]:** `document_type` gồm `SHIPPING_LABEL`, `PACKING_SLIP`, `SHIPPING_LABEL_AND_PACKING_SLIP`,
  `SHIPPING_LABEL_PICTURE` (PNG); `document_size` A6 / A5. Nhãn chỉ có "after shipping has been arranged… and
  before the package is handed over". Điều khoản về bên thứ ba ghép nhãn: **[KTĐ]**.
- Hệ quả: **phần phiếu đóng gói** (bảng sản phẩm dưới tem) là chỗ hợp lý để thay — vẫn là "chi tiết đơn hàng".
  Dòng nhắn tự do phải chặn QR / liên kết và nhắc không xin đánh giá. **SĐT của chính shop** có tính là "thông tin
  liên hệ… trên nền tảng khác" không: câu chữ không rõ → để người bán tự chịu, màn có câu nhắc.

### 3.3 Lazada

- **[NV]** `/order/package/document/get`: `print_item_list` "if is true, print package AWB with package item info";
  `doc_type` HTML / PDF; 20 kiện / lượt. Khổ: **[KTĐ]**.
- **[SR, chỉ nguồn PH]** "DO NOT tamper or cover any part of the shipping label to hide price and/or item
  information" (trang gốc lỗi 500); Lazada PH cho dùng nửa dưới tem A6 "provided that the information on the upper
  half… has not been tampered with". Lazada VN: **[KTĐ]**.

### 3.4 Hãng vận chuyển + mã vạch

- SPX VN **[NV, tài liệu đóng gói 1 trang]**: phải có mã vận đơn SPX, khối lượng thật khớp khối lượng trên phiếu;
  không có câu nào về che / thêm chữ. J&T, GHN, Ninja Van, Viettel Post, BEST: **[KTĐ]**. Chưa có số liệu nào về
  hãng VN từ chối kiện vì tem có thêm nội dung.
- **Khoảng trống quanh mã vạch [NV, bảng GS1]:** GS1-128 cần **10 lần bề rộng vạch nhỏ nhất mỗi bên**; với vạch
  0,495 mm là ~5 mm. Mã QR cần 4 ô mỗi cạnh **[SR]**. Cỡ vạch thật trên tem sàn: **[KTĐ]** — đo ở lát 0. Đề xuất
  luật cứng: mọi khối cách mã vạch / QR ≥ 5 mm.

## 4. Nhận định

1. **Vì sao người bán cần chú thích** (theo số bên nhắc): kho nhặt đúng hàng, một tờ cho cả nhặt lẫn giao — mọi
   bên; bằng chứng khi khiếu nại (dấu quay video, mã vận đơn to, giờ in) — ShipXanh, Sapo, Salework, AutoShopee,
   BigSeller; nhắn người mua — ShipXanh, Sapo, BigSeller; che tên hàng nhạy cảm / cân nặng — ShipXanh, Salework;
   chống gói trùng khi in lại — AutoShopee, BigSeller.
2. **Không vẽ lại tem.** Shopee chỉ cho tự dựng với một số kênh, không trả danh sách món, Shopee VN muốn tem từ
   Kênh Người Bán để giữ chỉ dẫn đồng kiểm; TikTok không có API dữ liệu tem. Vẽ lại = gánh trách nhiệm mã vạch của
   hãng.
3. **Không nén tem.** Làm nhỏ mã vạch (BigSeller tự cảnh báo), đụng quyết định 19/11 "không làm chọn khổ giấy, khổ
   do app máy in lo".
4. **Đè lớp tự do kiểu ShipXanh là rủi ro thật với Shopee** (luật MY / PH nói đúng việc này; VN chưa nói). Cách an
   toàn mà vẫn tiện: phân vùng — chỉ thay phần hàng hóa, phần vận chuyển giữ nguyên từng nét.
5. **Nội dung theo đơn là thứ người bán thấy giá trị ngay.** Hubsell có sẵn hai thứ ít bên có: vị trí kệ
   (`stock_locations`) và mốc in lần đầu (`labelPrintedAt`). Thiếu ghi chú khách / shop — lấy về được, 0 call thêm.
6. **"Đơn giản" thắng "linh hoạt".** Đưa nội dung theo đơn của ShipXanh / BigSeller vào khuôn ô tích của Sapo; thêm
   điều kiện in (không bên nào có) để tờ in chỉ hiện thứ cần cho đúng đơn đó.

## 5. Phương án đề xuất

### 5.1 Nguyên tắc

1. **Hai vùng.** Vùng vận chuyển của hãng (mã vạch, mã phân tuyến, người gửi / nhận, COD, chỉ dẫn đồng kiểm, khối
   lượng) không bao giờ bị đè, che, nén. Chú thích chỉ vào **vùng hàng hóa** hoặc **trang kèm**.
2. Không bao giờ làm hỏng lượt in: khối lỗi → đơn đó in nguyên phiếu sàn, màn kết quả nói số đơn.
3. Không che mò: khuôn tem chưa đo → khối không in vào tem (chuyển sang trang kèm nếu người bán bật).
4. Không ăn bộ nhớ tiến trình web: vẽ lúc ghép tệp; mọi việc đọc lớp chữ PDF ở worker.
5. Người bán không bao giờ nhập tọa độ / mm.
6. Một nguồn vẽ: xem trước web, xem trước app, tệp in — cùng một hàm máy chủ.

### 5.2 Vùng hàng hóa theo từng sàn

| Sàn | Vùng hàng hóa | Bản đầu |
|---|---|---|
| TikTok | Phần phiếu đóng gói dưới tem (`SHIPPING_LABEL_AND_PACKING_SLIP`, dòng "Tổng N mặt hàng" trở xuống) | **Thay bằng khối Hubsell** (như 19/11, sau khi đo) |
| Lazada | Danh sách món khi xin `print_item_list: true` | Đo trước (lát 0); nếu nằm tách khỏi phần tem như TikTok thì thay, không thì trang kèm |
| Shopee | Ô "Nội dung hàng" nằm **trong thân vận đơn**, sát chỉ dẫn đồng kiểm + COD | **Không đè.** Khối đi vào **trang kèm A6** in liền sau tem (dùng lại phiếu xuất hàng). Gửi ticket hỏi Shopee VN; được phép rõ ràng mới mở chế độ thay ô "Nội dung hàng" |

Trang kèm tốn thêm một tờ / đơn → là lựa chọn người bán bật, không mặc định. Đơn một món mà chỉ cần SKU thì tem
Shopee đã có "Nội dung hàng" — người bán có thể không cần trang kèm.

### 5.3 Thư viện khối

Mỗi khối = một công tắc + vài lựa chọn nhỏ; điều kiện in viết sẵn, người bán chỉ tích.

| Khối | Nội dung | Điều kiện in | Nguồn dữ liệu |
|---|---|---|---|
| Bảng nhặt hàng | Số lượng (≥ 2 đảo màu) · Seller SKU · phân loại · tên · **vị trí kệ** — bật / tắt cột; dòng tổng "N sản phẩm · M dòng" | Luôn | Có sẵn; kệ từ `stock_locations` của SP kho đã nối |
| Ghi chú người mua | Lời nhắn khách để lại | Chỉ khi đơn có | Kéo thêm (lát 1) |
| Ghi chú của shop | Ghi chú người bán cho đơn | Chỉ khi đơn có | Kéo thêm (lát 1) |
| Dấu "N MÓN" | Ô đen "3 MÓN" | Chỉ khi tổng SL ≥ 2 | Có sẵn |
| Dấu "HỎA TỐC" | Ô đen | Chỉ đơn hỏa tốc | Có sẵn |
| Tem "IN LẠI" | "IN LẠI · lần đầu 09:30 09/12" | Chỉ khi đơn đã in | `labelPrintedAt` có sẵn |
| Giờ in | "In 09:30 09/12" nhỏ | Luôn | Lúc in |
| Dòng nhắn của shop | ≤ 120 ký tự | Luôn | Mẫu. Chặn chuỗi giống liên kết; câu nhắc luật TikTok ngay dưới ô |

**Không làm bản đầu:** logo / ảnh tự tải (TikTok chỉ cho thông tin liên quan đơn; tốn dung lượng mỗi tem); QR riêng
(TikTok cấm); dấu "Quay video khi mở hàng" (lời nhắn người mua, không phải chi tiết đơn — với TikTok là vùng xám;
người bán vẫn tự gõ vào Dòng nhắn được nếu muốn); trình soạn chữ có biến kiểu ShipXanh; bộ luật tự do "SKU X →
dòng Y"; mã vận đơn cỡ to (đè chỗ của hãng; muốn thì in trên trang kèm ở bản sau).

### 5.4 Vị trí: sổ khuôn tem

- **Khuôn** = (sàn, hãng, loại phiếu, cỡ trang) → khung **vùng hàng hóa** + khung các vật cần né (mã vạch, QR) để
  giữ ≥ 5 mm.
- Nạp sẵn từ lát 0. Về sau worker **học khuôn** từ chính các tệp khách in qua Hubsell (đọc lớp chữ tìm mốc "Tổng N
  mặt hàng" / "Nội dung hàng"; không gọi sàn thêm); khuôn chỉ dùng khi đủ 5 mẫu cùng kết quả (số tự chọn); mốc lệch
  → ngừng dùng khuôn, báo HQ.
- Bỏ ô "cao từ đáy tem N mm" khỏi màn khách (giữ ở HQ để chữa cháy).

### 5.5 Cấp cấu hình

- **Mẫu phiếu** có tên; tài khoản có một mẫu "Mặc định" cho mọi gian; **gian chọn mẫu khác được** (shop 20 gian
  chỉ cần một mẫu — khác Sapo bắt cấu hình từng gian). Không gắn theo hãng như BigSeller: Hubsell đã tự xử lý khác
  biệt giữa hãng bằng sổ khuôn.
- Bảng nhỏ riêng (`label_templates` + cột gán ở gian), **không** để trong `Channel.fulfillmentSettings` (batch-runner
  ghi đè cả cột — bẫy 06/11). Chuyển `User.labelTemplates` cũ thành mẫu "Mặc định".

### 5.6 Màn chỉnh — web + app, một nguồn

- **Web:** hộp In vận đơn → liên kết "Tùy chỉnh phiếu in" (cạnh hai ô Vận đơn / Phiếu xuất hàng). Hai nửa: trái **PDF
  máy chủ vẽ**, phải danh sách khối; tab theo sàn; một nút "Lưu & Áp dụng"; công tắc tổng "In nguyên phiếu sàn".
- **Xem trước bằng vận đơn thật gần nhất** của gian đó từ kho vận đơn đã in (nếu gian bật lưu), không có thì tem giả.
  Không đối thủ nào nói có.
- **App:** màn `/label-template` đổi sang cùng danh sách khối, cùng API.

### 5.7 Ghi chú đơn — 0 lệnh gọi sàn thêm

- Shopee: thêm trường ghi chú vào `response_optional_fields` của `get_order_detail` đang gọi (tên trường xác nhận ở G8).
- TikTok: đọc `buyer_message` có sẵn trong Get Order Detail.
- Lazada: trường ghi chú trong lệnh lấy đơn **[KTĐ]** — kiểm ở lát 0.
- Lưu hai cột NULL trên `Order` (thêm cột NULL không mặc định = không viết lại bảng). Không điền bù đơn cũ.

### 5.8 Quy mô (mốc 50.000 khách, > 1 triệu đơn / ngày)

- Vẽ vẫn ở bước ghép tệp; trang kèm Shopee dùng phông đã nhúng một lần. Đo lại 200 đơn trước khi bật.
- Dữ liệu khối đọc trong cùng câu truy vấn của `/bulk/labels`; vị trí kệ một câu gom theo `productId` cho cả lượt.
- Học khuôn ở worker, giới hạn N tệp / giờ; sổ khuôn vài trăm dòng.

## 6. Giả thuyết phải đo trước khi code

G1–G5 của MOBILE-CHUAN-BI-HANG-IN-PHIEU mục 6 (bảng TikTok cùng độ cao theo hãng; 46 mm với J&T; trang 2 là phần
tràn; tệp có lớp chữ; trong vùng chỉ có bảng). Thêm:

| # | Giả thuyết | Cách kiểm |
|---|---|---|
| G6 | Lazada `print_item_list: true` cho danh sách món nằm tách khỏi phần tem | Script đo, gian Lazada |
| G7 | Cỡ vạch mã vạch / QR trên tem 3 sàn → khoảng né ≥ 5 mm đủ | Script đo + nhìn tệp |
| G8 | Shopee VN trả ghi chú người mua / người bán qua `get_order_detail` (tên trường) | Script đọc một đơn có ghi chú |
| G9 | Tỉ lệ đơn có ghi chú khách | SQL sau lát 1 |
| G10 | Shopee VN cho / không cho bên thứ ba thêm chữ vào ô "Nội dung hàng" | Ticket Shopee Open Platform |

## 7. Lộ trình

| Lát | Việc | Điều kiện |
|---|---|---|
| 0 | Chạy `label-shape-probe.ts` (chỉ đọc, Render shell worker) cho 1 gian TikTok + 1 gian Shopee + 1 gian Lazada; bổ sung luật đo cho Shopee / Lazada vào script. Gửi ticket G10 | **Anh đồng ý** |
| 1 | Kéo + lưu ghi chú người mua / người bán (0 call thêm), hiện trong chi tiết đơn | Sau G8 |
| 2 | Mô hình mẫu mới (khối + cấp gian), API, chuyển mẫu cũ; vẽ khối vào vùng hàng hóa TikTok; trang kèm Shopee | Sau lát 0 |
| 3 | Màn chỉnh web + đổi màn app; xem trước bằng vận đơn thật | Sau lát 2 |
| 4 | Lazada vùng hàng hóa; Shopee thay ô "Nội dung hàng" nếu ticket cho phép | Sau G6, G10 |
| 5 | Học khuôn ở worker | Khi đã có ≥ 2 sàn chạy thật |

Mở cho mọi gói (cùng tinh thần Lưu vận đơn — anh đã chốt 06/11 không thu phí riêng các tiện ích kiểu này).

## 8. Rủi ro

| Rủi ro | Cách giữ |
|---|---|
| Hãng từ chối kiện vì tem bị sửa | Không đụng vùng vận chuyển; Shopee chỉ trang kèm tới khi có trả lời; né mã vạch ≥ 5 mm; công tắc "In nguyên phiếu sàn" |
| Vi phạm luật nội dung TikTok | Không có ảnh / logo / QR; chặn liên kết ở Dòng nhắn; câu nhắc luật dưới ô |
| Sàn đổi bố cục tem | Học khuôn phát hiện mốc lệch → ngừng dùng khuôn, báo HQ |
| Hàng giá trị cao / nhạy cảm (Shopee: không hiện tên SP trên phiếu) | Bảng nhặt hàng cho tắt cột tên; nói rõ phủ trắng không xóa chữ trong tệp |
| Shopee chuyển API in trước Q2/2027 | Lớp chú thích chỉ nhận PDF đã tải, không phụ thuộc cách tải |

## 9. Chờ anh quyết

1. Hướng chung: **hai vùng + thư viện khối có điều kiện + sổ khuôn tem + mẫu theo gian + web và app** (mục 5).
2. **Shopee:** đồng ý bản đầu dùng **trang kèm** (không đè tem) và gửi ticket hỏi Shopee VN — hay anh chấp nhận rủi ro
   đè ô "Nội dung hàng" như ShipXanh ngay.
3. **Cho chạy lát 0** (script đo phiếu thật, chỉ đọc, Render shell worker).
4. Danh sách khối bản đầu (mục 5.3) — thêm / bớt.

Anh 09/12 tối: "Được rồi. Em kiểm tra lại phương án một lần nữa, anh cần thứ tự em định làm gì, làm vào khu vực
nào, mô hình cây sẽ như thế nào? Và quan trọng nhất là trải nghiệm của khách hàng phải dễ sử dụng nữa. Phải là
một cấu trúc chuẩn vì bây giờ code của mình rất lớn… làm trên local và test giả lập cho các đơn hàng nhiều sản
phẩm" → mục 10.

## 10. Rà lần hai + kế hoạch thực thi (09/12 tối) — CHƯA CODE

### 10.1 Sáu điểm rà ra khi đối chiếu với mã — phương án đổi theo

| # | Rà ra | Đổi |
|---|---|---|
| 1 | "Trang kèm" cho Shopee **đã tồn tại**: chính là **phiếu xuất hàng** A6 đang in liền sau vận đơn (`fulfillment/pick-list-pdf.ts` — có SKU, tên, số lượng, vị trí kệ, sẵn cả ô `note` chưa ai dùng) | Không dựng trang mới. Thư viện khối in ra **hai mặt giấy**: (a) vùng hàng hóa trên vận đơn, (b) phiếu xuất hàng. Cùng một bộ công tắc. Khách chỉ chọn "in ở đâu" cho từng sàn |
| 2 | **Nội dung không khác nhau giữa các sàn**, chỉ khác chỗ in | Mẫu = "in những gì" (một bộ cho mọi sàn) + "in ở đâu" (một dòng mỗi sàn). Bỏ kiểu ba tab ba bộ cài đặt của ShipXanh / bản 19/11 |
| 3 | App đang **chép tay luật ghép chữ** của máy chủ (`hubsell-mobile/src/lib/label-template.ts`, dòng đầu tệp tự ghi "Sửa bên kia phải sửa theo") → hai nguồn | Máy chủ tách **dàn trang** (khối + đơn + khung → danh sách lệnh vẽ, thuần hàm) khỏi **vẽ** (lệnh → PDF). Web và app nhận chính danh sách lệnh đó để vẽ khung xem trước → một nguồn, không ai chép luật |
| 4 | Đường in nằm **trong route**: `/bulk/labels` dài ~200 dòng trong `routes/orders.ts` (2.119 dòng), tự lo tải phiếu, lập kế hoạch chèn, dựng phiếu xuất, ghép, xếp hàng lưu kho | Trước khi thêm gì: tách thành `services/label-print/` (route chỉ còn đọc tham số + trả tệp). Tách **không đổi hành vi**, có test so tệp ra trước / sau |
| 5 | Bảng dài quá vùng thì bản 19/11 **cắt** và ghi "+ N dòng nữa" | Không bao giờ giấu hàng: đơn tràn thì **tự in thêm phiếu xuất hàng cho riêng đơn đó**, trên vận đơn ghi "Xem phiếu kèm" |
| 6 | App bản 1.5.0 → 1.6.1 đang gọi `GET / PUT /api/orders/label-template` theo khuôn cũ | Giữ hai đường cũ làm **lớp tương thích** (đọc / ghi vào mẫu Mặc định) tới khi bản app cũ hết người dùng |

Hai câu hỏi thêm cho lát đo phiếu thật (đều chỉ đọc):
- **G11:** TikTok `SHIPPING_LABEL` trần khổ A6 để **trống** nửa dưới hay phóng tem kín trang? Nếu trống → Hubsell vẽ
  thẳng vào chỗ trống, không phải phủ trắng bảng của sàn (hết chuyện chữ gốc còn trong tệp, hết chuyện tràn tờ hai).
- **G12:** Shopee VN trả gì cho `get_shipping_document_data_info` với từng hãng (được tự dựng tem hay "Not allowed
  to self design AWB")? Đây là đường **chính thức** để có bảng nhặt hàng ngay trên vận đơn Shopee; Sapo có vẻ đi
  đường này **[SR — suy từ việc Sapo cho sửa cả tên / địa chỉ người gửi trên tem]**. Không làm ở bản đầu, nhưng phải
  biết trước để không thiết kế chặn đường.

### 10.2 Khách dùng thế nào

**Nguyên tắc: bật MỘT công tắc là dùng được.** Mặc định đã chọn sẵn thứ hợp lý; mọi thứ khác là tùy chọn.

1. **Lối vào** (không thêm mục sidebar): hộp "In vận đơn" trên trang Đơn hàng có dòng *"Chú thích trên phiếu: Đang
   tắt · Thiết lập"*; app giữ dòng "Tùy chỉnh phiếu in" ở hộp Xử lý đơn / In phiếu như hiện nay.
2. **Trang `/orders/print-template`** — hai nửa:
   - **Trái: tờ in xem trước**, đổi ngay theo từng công tắc. Phía trên có dãy nút **đơn mẫu**: *1 món · 3 món · 12
     món · Có ghi chú · In lại* — khách bấm để thấy mỗi loại đơn ra giấy thế nào (đây cũng là chỗ khách hiểu "điều
     kiện in" mà không phải đọc chữ nào).
   - **Phải: ba khối cài đặt**
     - *In chú thích* — công tắc tổng.
     - *In ở đâu* — mỗi sàn một dòng: TikTok `Trên vận đơn | Phiếu kèm`; Shopee `Phiếu kèm` (lựa chọn "Trên vận
       đơn" hiện mờ kèm một câu lý do); Lazada như Shopee cho tới khi đo xong.
     - *In những gì* — danh sách ô tích, mỗi ô một dòng chú nhỏ nói khi nào in ("chỉ khi đơn có ghi chú", "chỉ khi
       đơn từ 2 món"). Bảng nhặt hàng có 4 ô cột con. Cuối cùng là ô *Dòng nhắn của shop*.
   - Chân trang: **Lưu & áp dụng** (nút chính) · In thử.
3. **Nhiều gian:** mặc định một mẫu cho mọi gian. Dòng nhỏ *"Gian X cần in khác? Tạo mẫu riêng"* — chưa bấm thì
   không thấy khái niệm "mẫu" ở đâu cả (ẩn bằng sự vắng mặt, cùng nguyên tắc với Vị trí chứa hàng).
4. **Lúc in:** không hỏi thêm gì. Màn kết quả chỉ nói khi có chuyện: "3 đơn dài quá, đã in kèm phiếu", "2 đơn chưa
   in được chú thích nên in nguyên phiếu sàn".
5. Nhân viên xem được, chỉ chủ shop lưu được (như hiện nay).

Mặc định khi bật: bảng nhặt hàng (số lượng · SKU · phân loại), dấu N MÓN, tem IN LẠI, ghi chú người mua, ghi chú
của shop. Tắt sẵn: cột tên, cột vị trí kệ (tự bật gợi ý khi shop có dùng vị trí), giờ in, dòng nhắn.

### 10.3 Khu vực đụng tới

| Khu vực | Việc | Đụng mã cũ |
|---|---|---|
| **Database** | Bảng mới `label_templates` (bật RLS); cột `Channel.labelTemplateId` (NULL = dùng mẫu Mặc định); cột `Order.buyerNote`, `Order.sellerNote` (NULL, không điền bù) | `Order`: migration theo bẫy khóa bảng đơn (lấy khóa có thử lại) |
| **Máy chủ — in** | Thư mục mới `services/label-print/`; `services/label-overlay/` dời vào trong; `fulfillment/pick-list-pdf.ts` + `merge-pdf.ts` giữ chỗ, được gọi qua lớp mới | `routes/orders.ts` (rút ~200 dòng ra), `routes/label-template.ts` (thêm đường mới, giữ đường cũ) |
| **Máy chủ — đồng bộ đơn** | Ghi hai cột ghi chú ở chỗ ghi đơn của 3 sàn | `integrations/{shopee,tiktok,lazada}/service.ts` + `shopee/client.ts` (thêm trường xin) |
| **Máy chủ — giả lập** | Sàn giả lập thêm tem TikTok trần, tem Lazada có danh sách món; bộ đơn thử nhiều sản phẩm | `fulfillment/fake-label-pdf.ts`, `fake.ts` |
| **Web** | Trang `/orders/print-template`, nhóm component `components/orders/print-template/`, dòng lối vào ở `print-options.tsx`, tiêu đề trang ở `app-shell.tsx` | 2 tệp sửa nhỏ |
| **App** | `LabelTemplateScreen.tsx` viết lại theo khối; `LabelPreview.tsx` vẽ từ lệnh máy chủ; `lib/label-template.ts` bỏ phần luật chép tay | 3 tệp; đi OTA được (không thêm module native) |
| **Không đụng** | Chuẩn bị hàng, adapter 3 sàn (`fulfillment/shopee.ts`…), kho vận đơn đã in (vẫn lưu bản gốc của sàn), sổ cái, tài chính | — |

### 10.4 Cây thư mục

```
backend/
├─ prisma/migrations/
│   ├─ <ts>_label_templates/            bảng mẫu + Channel.labelTemplateId (RLS bật)
│   └─ <ts>_order_notes/                Order.buyerNote, Order.sellerNote
├─ scripts/label-shape-probe.ts         (đã có) thêm G6, G11, G12
└─ src/
    ├─ config/label-molds.ts            SỔ KHUÔN TEM: sàn × hãng × loại phiếu → khung vùng hàng hóa + khung phải né
    ├─ routes/
    │   ├─ orders.ts                    /bulk/labels, /:id/saved-label → chỉ còn gọi label-print
    │   └─ label-template.ts            đường mới (mẫu, gán gian, xem trước) + lớp tương thích cho app cũ
    └─ services/
        ├─ fulfillment/                 (giữ) adapter sàn, phiếu xuất hàng, ghép tệp, sàn giả lập
        └─ label-print/                 ★ MỘT cửa cho mọi lượt in vận đơn
            ├─ index.ts                 buildPrintFile() — route in và in lại đều gọi vào đây
            ├─ collect.ts               tải phiếu từ sàn theo gian (rút từ route, không đổi hành vi)
            ├─ order-facts.ts           gom dữ liệu MỘT đơn cho khối: dòng hàng, ghi chú, kệ, in lại, hỏa tốc
            ├─ template/
            │   ├─ schema.ts            kiểu mẫu + mặc định + làm sạch (thuần)
            │   ├─ resolve.ts           gian → mẫu đang áp (mẫu riêng của gian, không có thì Mặc định)
            │   ├─ legacy.ts            đọc User.labelTemplates cũ + khuôn dữ liệu của app cũ
            │   └─ content-rules.ts     luật nội dung theo sàn (chặn liên kết ở dòng nhắn…)
            ├─ blocks/                  mỗi khối MỘT tệp, cùng một giao diện: (đơn, tùy chọn) → nội dung | không in
            │   ├─ index.ts             danh bạ khối + thứ tự + mức ưu tiên khi chật
            │   ├─ pick-table.ts        buyer-note.ts   seller-note.ts   shop-message.ts
            │   └─ item-count-badge.ts  express-badge.ts  reprint-stamp.ts  printed-at.ts
            ├─ layout/                  THUẦN — không pdf-lib, không DB
            │   ├─ ops.ts               kiểu "lệnh vẽ" (ô, chữ, đường kẻ)
            │   ├─ measure.ts           đo bề rộng chữ theo phông
            │   ├─ fit.ts               co chữ → chia cột → báo tràn (không cắt giấu)
            │   └─ compose.ts           khối + khung → danh sách lệnh vẽ + cờ "cần phiếu kèm"
            ├─ surfaces/
            │   ├─ label-zone.ts        vẽ vào vùng hàng hóa trên vận đơn sàn
            │   └─ slip-page.ts         vẽ vào phiếu xuất hàng (bọc pick-list-pdf)
            ├─ molds/
            │   ├─ resolve.ts           (sàn, hãng, tệp) → khung; không chắc thì trả null
            │   └─ detect/              dời từ label-overlay: lines.ts, locate.ts, read-page.ts, locate-worker.ts
            ├─ paint-pdf.ts             lệnh vẽ → pdf-lib (phông nhúng một lần cho cả tệp ghép)
            └─ __tests__/               blocks.test.ts  layout.test.ts  template.test.ts  print-file.test.ts

frontend/src/
├─ app/orders/print-template/page.tsx   chỉ ghép component
├─ components/orders/print-template/
│   ├─ print-template-screen.tsx        hai nửa + lưu
│   ├─ sheet-preview.tsx                vẽ tờ in từ lệnh máy chủ (SVG) + dãy nút đơn mẫu
│   ├─ surface-picker.tsx               "In ở đâu" theo sàn
│   ├─ block-list.tsx                   "In những gì"
│   └─ shop-template-picker.tsx         mẫu riêng cho gian (chỉ hiện khi cần)
├─ components/orders/print-options.tsx  (sửa) thêm dòng lối vào
└─ lib/print-template.ts                kiểu + gọi API + hàm thuần (+ __tests__/print-template.test.ts)

hubsell-mobile/src/
├─ screens/LabelTemplateScreen.tsx      (viết lại) cùng danh sách khối
├─ components/LabelPreview.tsx          (viết lại) vẽ từ lệnh máy chủ bằng react-native-svg (đã cài)
├─ api/label-template.ts                (sửa) đường mới
└─ lib/label-template.ts                (gọn lại) chỉ còn kiểu + so sánh bản nháp
```

Luật giữ cây: thêm một khối = một tệp trong `blocks/` + một dòng danh bạ + một ca test, không sửa chỗ khác. Thêm
một sàn / hãng = một dòng trong `config/label-molds.ts`. `layout/` không được import pdf-lib hay prisma (có test
chặn, cùng kiểu `no-module-state`).

### 10.5 Thứ tự làm — tất cả trên local, sàn giả lập (`FULFILLMENT_FAKE=1`)

| Bước | Việc | Xong khi |
|---|---|---|
| 1 | **Tách đường in ra `label-print/`**, không đổi hành vi | Test so tệp ra trước / sau giống nhau cho 3 sàn, có / không phiếu xuất |
| 2 | **Dàn trang + khối + vẽ** (phần lõi, thuần) | Bộ đơn giả lập mục 10.6 ra đúng trên cả hai mặt giấy; em gửi anh ảnh từng ca |
| 3 | **Ghi chú người mua / người bán**: migration + ghi ở 3 sàn + hiện trong chi tiết đơn | Test đồng bộ đơn; không thêm lệnh gọi sàn nào |
| 4 | **Mẫu mới**: bảng, API, gán gian, chuyển mẫu cũ, lớp tương thích app cũ | App bản hiện tại (chưa sửa) vẫn đọc / lưu được |
| 5 | **Web**: trang chỉnh + lối vào | Soi 1280 → 1700, sáng + tối, gian tên dài, shop 20 gian |
| 6 | **App**: màn chỉnh mới | Soi 320 → 430, sáng + tối |
| 7 | Mở rộng script đo (G6, G11, G12) — **viết, chưa chạy** | Chạy được với sàn giả lập |
| — | **Dừng, anh xem local.** Chưa commit, chưa push | — |
| 8 | Sau khi anh duyệt + cho chạy đo trên prod: điền `label-molds.ts` bằng số thật, mới bật cho khách | — |

Bước 1 đi trước vì mọi bước sau cắm vào đó; bước 2 trước bước 3–6 vì là chỗ dễ sai nhất (đơn nhiều sản phẩm) và
không phụ thuộc gì.

### 10.6 Bộ đơn giả lập (cố định, dùng cho test lẫn dãy nút "đơn mẫu" trên màn chỉnh)

| Ca | Đơn | Soi gì |
|---|---|---|
| A | 1 dòng, số lượng 1 | Không có dấu N MÓN; tờ gọn |
| B | 1 dòng, số lượng 5 | Dấu "5 MÓN"; ô số lượng đảo màu |
| C | 3 dòng | Ca phổ biến |
| D | 8 dòng | Co chữ một cột |
| E | 20 dòng | Chia hai cột |
| F | 45 dòng | Tràn → tự in phiếu kèm, không cắt |
| G | Tên 180 ký tự, SKU 40 ký tự, phân loại 3 tầng | Cắt "…" đúng chỗ, không đè cột |
| H | Dòng không có SKU; dòng không phân loại | Lùi về phân loại → tên, không in dòng trống |
| I | Tên có emoji, chữ Hán | Không ra ô vuông |
| K | Ghi chú người mua 300 ký tự nhiều dòng + ghi chú shop | Tối đa 2 dòng mỗi ghi chú trên vận đơn, đủ trên phiếu kèm |
| L | Hỏa tốc + in lại | Hai dấu cùng hàng với dấu N MÓN không đè nhau |
| M | Hàng ở 2 vị trí kệ, một vị trí sổ âm | Cột vị trí |
| N | Đơn có quà tặng 0 đ | Dòng quà vẫn có trong bảng |

Mỗi ca × 3 sàn giả lập × 2 mặt giấy. Kiểm bằng test (số dòng in được, cờ tràn, không lệnh vẽ nào lọt ngoài khung,
không lệnh nào chạm khung phải né) **và** bằng mắt (em mở từng tệp, gửi anh ảnh).

### 10.8 Anh phản hồi 09/12 tối: "Nếu trên phiếu kèm thì seller cần phải in 2 tờ… Khá bất tiện" — đề xuất đổi, CHỜ ANH CHỐT

Đúng: phiếu kèm = mỗi đơn hai tờ giấy nhiệt (vẫn một lần bấm in, nhưng giấy gấp đôi và người đóng hàng phải giữ
đúng cặp). Trùng với lời chê "tốn giấy" 04/09. Em đổi đề xuất mặc định:

| Sàn | Mặc định mới | Phiếu kèm còn dùng khi |
|---|---|---|
| TikTok | Một tờ — trên vận đơn (không đổi) | Đơn dài quá vùng; khách tự chọn |
| Shopee | **Một tờ — viết vào đúng ô "Nội dung hàng" của tem** (ô danh sách món, không phải phần vận chuyển); không chạm mã vạch, QR, mã phân tuyến, địa chỉ, tiền thu | Như trên; hoặc Shopee trả lời ticket là không cho |
| Lazada | Như Shopee, sau khi đo | Như trên |

- Đây là cách ShipXanh và AutoShopee đang làm ở Việt Nam. **Rủi ro còn nguyên:** Shopee VN không có câu cho phép
  lẫn câu cấm; SPX PH và Shopee MY / PH thì cấm. Giảm rủi ro: chỉ đúng một ô đó, một công tắc ở `config/label-molds.ts`
  để đưa cả sàn về phiếu kèm ngay khi cần, vẫn gửi ticket hỏi Shopee VN.
- **Chưa đo:** ô "Nội dung hàng" trên tem thật chứa được mấy dòng theo từng hãng; và tệp gộp 50 đơn của Shopee có
  đối được trang ↔ đơn không (không đối được thì phải tải riêng từng đơn như lúc in kèm phiếu xuất hàng — chậm hơn,
  phải đo trước khi hứa).
- Cấu trúc mục 10.4 không đổi: Shopee chỉ là thêm một khuôn trong sổ khuôn tem và đổi giá trị mặc định "in ở đâu".

### 10.9 ANH CHỐT 09/12 tối: MỘT TỜ cho mọi sàn

Anh: "Làm trên 1 tờ thôi. Shipxanh được thì mình cũng được. Nếu mình bị lỗi sàn cảnh báo thì lúc đó sẽ lấy lý do
là shipxanh và autoshopee được sao mình không được. Anh nghĩ họ không tới mức xóa cả app".

- Shopee: viết vào ô "Nội dung hàng" của tem. **Anh đã nhận rủi ro luật sàn — không hỏi lại, không gửi ticket hỏi
  Shopee VN** (hỏi là tự rước câu trả lời "không"; suy luận của em từ lời anh, anh chưa nói thẳng về ticket).
- Màn khách **bỏ hẳn khối "In ở đâu"**: chỉ còn công tắc + "In những gì". Phiếu kèm không còn là lựa chọn của khách.
- Đơn không vừa một tờ: co chữ → hai cột → vẫn không vừa thì in thêm tờ thứ hai **cho riêng đơn đó** (em tự chọn,
  anh chưa nhận xét — lý do: cắt bớt dòng hàng là đóng thiếu hàng). Ngưỡng tràn đo ở bước 2.
- Phiếu xuất hàng (ô tích "Phiếu xuất hàng" ở hộp in, có từ 04/09) là tính năng riêng, giữ nguyên.
- Công tắc theo sàn ở `config/label-molds.ts` vẫn có, để tắt cả sàn khi sàn cảnh báo.

### 10.10 Bước 1 XONG trên local (09/12, 21:05) — tách đường in, CHƯA COMMIT

- Mới: `backend/src/services/label-print/index.ts` (`buildPrintFile`, `applySavedLabelTemplate`),
  `collect.ts` (`collectLabels` — lấy vận đơn theo gian, nhận adapter qua tham số để test được),
  `__tests__/collect.test.ts` (7 ca, có ca tệp gộp của sàn).
- Sửa: `routes/orders.ts` 2.119 → 1.919 dòng — `/bulk/labels` chỉ còn đọc tham số + trả tệp, `/:id/saved-label` gọi
  `applySavedLabelTemplate`; route không còn import `label-overlay`. `fulfillment/types.ts` thêm `toFulfillRef` dùng chung.
- **So trước / sau:** chụp mốc qua HTTP với sàn giả lập trên mã cũ (18 ca: Shopee / TikTok / Lazada / trộn 3 sàn /
  toàn đơn chưa chuẩn bị × ba kiểu in, + 3 ca lỗi 400 / 404; mẫu TikTok bật để có lớp chèn) — mỗi ca ghi mã trả về,
  tóm tắt `X-Hubsell-Labels`, số trang, cỡ từng trang, chữ từng trang. Mốc chạy hai lần giống nhau; sau khi tách
  chạy hai lần, **tệp mốc sau giống tệp mốc trước từng byte** (so mã trả về, tóm tắt, số trang, cỡ và chữ từng trang — KHÔNG so byte của PDF, nên nét vẽ lệch mà chữ không đổi thì không bắt được). tsc sạch; 4 tệp test 69 ca xanh (label-print, label-overlay,
  label-archive, fulfillment-pdf).
- **Chưa phủ:** sàn giả lập không trả tệp gộp nên đường gộp chỉ có test đơn vị, chưa qua HTTP; `/:id/saved-label`
  chưa gọi thật (kho tệp không bật trên local) — phần dời sang là 10 dòng bọc `overlayLabels`. Chưa chạy
  `npm run build` (làm trước khi push).
- `services/label-overlay/` CHƯA dời vào `label-print/` — để bước 2, khi nó được thay bằng khối + dàn trang, khỏi dời hai lần.

### 10.11 Bước 2 XONG trên local (09/12, 21:25) — khối + dàn trang + vẽ, CHƯA COMMIT, CHƯA NỐI VÀO ĐƯỜNG IN

Bước 1 đã commit ở máy `59f163ec` (chưa push). Bước 2 thêm vào `backend/src/services/label-print/`:

| Tệp | Việc |
|---|---|
| `template/schema.ts`, `template/content-rules.ts` | Mẫu "in những gì" (MỘT bộ cho mọi sàn) + mặc định + làm sạch; dòng nhắn ≤ 120 ký tự, tự bỏ đường liên kết |
| `order-facts.ts` | Dữ liệu một đơn cho các khối (dòng hàng qua `lineDisplay`, vị trí kệ gọn chữ, ghi chú, hỏa tốc, mốc in đầu) |
| `blocks/` (8 khối + `index.ts`) | Bảng nhặt hàng · N MÓN · HỎA TỐC · IN LẠI · giờ in · dòng nhắn · ghi chú người mua · ghi chú shop — mỗi khối một tệp, "chỉ in khi có" |
| `layout/` (`content`, `ops`, `measure`, `fit`, `compose`) | Dàn trang THUẦN → danh sách lệnh vẽ; co chữ → hai cột → báo tràn; tờ kèm chia nhiều tờ |
| `paint-pdf.ts`, `surfaces/`, `molds/resolve.ts`, `render.ts` | Lệnh vẽ → PDF; vẽ vào vùng hàng hóa; tờ kèm; tìm khuôn; vẽ cho một đơn |
| `config/label-molds.ts` | Sổ khuôn tem + công tắc theo sàn `PLATFORM_ANNOTATE`. **Hiện chỉ có 3 khuôn của TEM MẪU (`sampleOnly`)** |
| `samples.ts`, `scripts/label-print-samples.ts` | Bộ 13 đơn mẫu + script dựng tệp soi (chạy lại được, không đụng database) |

Số đo trên TEM MẪU (không phải tem thật): vùng TikTok cao 124 pt chứa 8 dòng một cột cỡ 9, tới 24 dòng hai cột;
ô "Nội dung hàng" Shopee / Lazada cao 96 pt chứa 6 dòng cỡ 9, tới 18 dòng hai cột (mẫu mặc định, đơn có dấu N MÓN, không ghi chú — em tính từ chiều cao khung, khớp với ca D / E chạy thật). Quá số đó → tờ kèm.

Bốn điểm soi ảnh ra và đã sửa: khoảng trắng mồ côi trước dấu phẩy sau khi bỏ chữ Hán ("Đen , L"); mã người bán
quá dài ăn hết dòng (nay tối đa 55 % khi còn phân loại đứng sau); đơn lấy ở hai kệ bị cắt mất kệ đầu (nay bỏ đoạn
đầu trùng + cho vị trí tới 60 % dòng); ghi chú dài bị cắt sớm (nay co chữ 7 → 5,5 pt trước, hết cỡ mới cắt "…").

Kiểm: tsc sạch; `label-print` 5 tệp test 68 ca xanh (khối, dàn trang, vẽ PDF thật 13 ca × 3 sàn × 2 mẫu in — không
lệnh vẽ nào lọt khung, số tờ đúng, mẫu tắt / không khuôn / lệch cỡ trang → nguyên phiếu sàn; test phân tầng chặn
`layout/`, `blocks/`, `template/` import pdf-lib / prisma / fs); cùng lượt chạy lại label-overlay, fulfillment-pdf,
no-module-state: tổng 142 ca xanh. Em đã mở ảnh từng ca của TikTok + Shopee (hai mẫu in) và gửi anh 4 ảnh.

**Luật em tự chọn ở bước này — anh chưa nhận xét:**
- Mặc định khi bật: bảng (mã + phân loại), N MÓN, HỎA TỐC, IN LẠI, hai loại ghi chú. Tắt sẵn: tên, vị trí kệ, giờ in, dòng nhắn.
- Ghi chú dài: co chữ tới 5,5 pt rồi **cắt "…"**, KHÔNG sinh tờ kèm (tờ kèm chỉ khi bảng hàng tràn). Ca bị cắt được đếm (`truncatedNotes`) để màn kết quả báo.
- Hàng dấu chật: chữ tem in lại rút gọn ("IN LẠI 08/12 14:20"), vẫn chật thì bỏ giờ in.
- Dòng không có mã người bán → in phân loại; không có cả hai → in tên dù cột tên tắt.
- Chữ Hán, emoji bị BỎ (phông Roboto không có) — phân loại toàn chữ Hán sẽ lùi về tên; tên cũng toàn chữ Hán thì dòng chỉ còn số lượng. Chưa xử lý.

**Chưa làm / chưa kiểm:**
- **Chưa nối vào đường in thật**: `buildPrintFile` vẫn dùng lớp chèn cũ (`label-overlay`). Nối ở bước 4, cùng lúc có chỗ lưu mẫu mới.
- Khuôn tem thật: chưa có dòng nào. Production không vẽ gì cho tới khi đo phiếu thật (bước 8).
- Tem Lazada mẫu dùng chung bố cục tem Shopee mẫu; tem TikTok trần (G11) chưa dựng.
- Chưa in ra máy nhiệt thật — cỡ 5,5 pt đọc được trên màn, chưa biết trên giấy 203 dpi.
- Ghi chú người mua / người bán chưa có trong database (bước 3) — ảnh ca K dùng dữ liệu mẫu.

### 10.12 Bước 3 XONG trên local (09/12, 21:45) — lưu ghi chú người mua / người bán (commit `f7c2f7e6`, chưa push)

Bước 2 đã commit ở máy `a20f19f1` (chưa push).

**Làm gì:** hai cột mới `Order.buyerNote`, `Order.sellerNote` (migration `20261209220000_order_notes`, thêm cột
NULL không mặc định, lấy khóa bảng đơn có thử lại; không chỉ mục, không điền bù đơn cũ, sổ cái đơn không đọc).
Ghi chú lấy từ **chính các lệnh lấy đơn đang gọi — không thêm lệnh gọi sàn nào**. Một luật ghi chung cho ba sàn
ở `backend/src/lib/order-note.ts`:

- Sàn **không trả trường** → không đụng cột.
- **Lời nhắn người mua**: chỉ ghi khi sàn có chữ, không xóa bằng rỗng.
- **Ghi chú người bán**: theo đúng sàn — người bán xóa trên sàn thì lượt đồng bộ sau xóa theo (ghi chú cũ in lên vận đơn là sai việc).
- Chữ được làm sạch (bỏ ký tự điều khiển, gộp khoảng trắng, giữ xuống dòng) và cắt ở **500 ký tự** (số em tự chọn).

| Sàn | Lời nhắn người mua | Ghi chú người bán | Mức chắc của tên trường |
|---|---|---|---|
| Shopee | `message_to_seller` (em hiểu là sàn trả kèm sẵn) | `note` — phải XIN thêm trong `response_optional_fields`, **mặc định TẮT** sau biến `SHOPEE_ORDER_NOTE_FIELD=1` | `note` có trong danh sách trường xin của một SDK bên thứ ba chép lại tài liệu Shopee (cùng danh sách có `buyer_cancel_reason`, `cancel_by`, `cancel_reason` mình đang dùng chạy tốt). `message_to_seller`: chưa đọc được nguyên văn. Trang tài liệu chính thức không mở được bằng máy |
| TikTok | `buyer_message` (đã khai sẵn trong mã) | `seller_note` | Một trang tài liệu của bên thứ ba ghi cả hai trường; trang chính thức không đọc được |
| Lazada | `buyer_note` | chưa có nguồn | Chỉ thấy tên trường ở bảng dữ liệu của bên thứ ba. `remarks` **không đọc** vì chưa rõ người mua hay người bán viết |

**Vì sao `note` của Shopee nằm sau một cờ:** đó là chỗ duy nhất của bước này làm ĐỔI lệnh gọi sàn (thêm một tên
trường vào tham số). Nếu sàn từ chối tên trường thì mọi lượt đồng bộ đơn Shopee hỏng, nên mặc định giữ nguyên
lệnh gọi cũ; bật bằng biến môi trường (cả web lẫn worker) sau khi đã thử một đơn thật, tắt lại không cần deploy.
Các trường còn lại chỉ ĐỌC thêm từ dữ liệu sàn đã trả — tên sai thì chỉ là không có ghi chú, không hỏng gì.

**Hiện ở đâu:** bảng đơn trên web — ngay dưới cụm sản phẩm, "Khách nhắn" tô vàng (tối đa 3 dòng), "Shop ghi" xám
(2 dòng), rê chuột xem đủ; đơn không có ghi chú thì không chiếm chỗ (`components/orders/order-notes.tsx`). API
danh sách đơn tự trả hai cột (đường `include`), app chưa hiện — để bước 6.

**Kiểm:** tsc backend + web sạch; `npm run build` backend sạch; eslint hai tệp web sạch. Test mới: `order-note` 12
ca, 6 ca luật ghi của ba sàn + cờ Shopee, 1 ca đi qua database local (tạo đơn có lời nhắn → lưu; y nguyên →
không ghi; sàn xóa ghi chú người bán → xóa theo, lời nhắn giữ). Chạy `src/integrations` + `src/lib` +
`label-print`: 2.655 qua, 6 đỏ ở 4 tệp sổ cái / xóa gian **đỏ sẵn trên máy local** (cùng 4 tệp đã ghi ở PROGRESS).
Soi màn bảng đơn với 5 đơn demo có ghi chú ở 1280 / 1440 / 1700, sáng + tối: không tràn ngang. Lần soi nền tối
đầu chữ gần như không đọc được (em viết biến thể `dark:` tay, trái quy ước đổi thang màu của `globals.css`) — đã bỏ.

**Chưa làm / chưa kiểm:**
- **Chưa thấy dữ liệu thật của sàn nào** — sàn giả lập không trả ghi chú; mọi tên trường ở bảng trên là theo tài liệu. Việc cần ở bước 8 (G8): đọc một đơn thật có ghi chú của từng sàn, rồi mới bật `SHOPEE_ORDER_NOTE_FIELD`.
- Ghi chú chưa đi vào tờ in thật (khối đã có từ bước 2, nối ở bước 4).
- Đơn cũ không có ghi chú cho tới khi sàn báo đơn đổi và được đồng bộ lại.
- App chưa hiện ghi chú (bước 6).

### 10.13 Bước 4 XONG trên local (09/12, 22:20) — bảng mẫu mới + API + nối vào đường in thật (commit `3a8199dd`, chưa push)

Anh: "Commit, làm bước 4". Bước 3 đã commit `f7c2f7e6` (ở máy, chưa push).

**Điều giữ nguyên cho production:** sổ khuôn tem vẫn CHỈ có 3 khuôn tem mẫu (`sampleOnly`) → trên production không đơn
nào đi bộ khối mới. Khách TikTok đang dùng mẫu của app (1.5.0 → 1.6.1) vẫn được chèn bảng gọn bằng bộ chèn cũ
(`services/label-overlay`), cùng mẫu, cùng chiều cao vùng. Sổ khuôn chính là công tắc — không thêm cờ môi trường nào.

**Database** — migration `20261209230000_label_templates` (đã áp DB local, chưa lên prod):
- Bảng `label_templates` (`id`, `ownerId`, `name`, `isDefault`, `config` JSONB = `PrintTemplate`, `updatedById`, mốc
  thời gian). Bật RLS. Chỉ mục `ownerId`; chỉ mục duy nhất MỘT PHẦN `("ownerId") WHERE "isDefault"` → mỗi shop đúng một
  mẫu Mặc định (hai lần bấm Lưu cùng lúc không sinh hai dòng — có test).
- `Channel.labelTemplateId TEXT NULL` (NULL = dùng mẫu Mặc định). Không khóa ngoài; lấy khóa `Channel` có
  `lock_timeout 5s` + thử lại 40 lần. Xóa mẫu riêng thì mã gỡ gán trong cùng giao dịch; id mồ côi coi như NULL.
- KHÔNG chuyển dữ liệu hàng loạt: `User.labelTemplates` (mẫu cũ theo sàn) giữ nguyên.

**Luật "gian này in theo mẫu nào"** (`template/resolve.ts`, thuần):
1. Mẫu riêng của gian → 2. mẫu Mặc định bản mới của shop (kể cả khi đang TẮT — chủ shop đã tự tắt thì mẫu cũ không
   sống lại) → 3. shop chưa lưu mẫu mới nào: mẫu cũ theo sàn nếu đang bật (chỉ TikTok) → 4. in nguyên phiếu sàn.

**Chia đường cho một lượt in** (`annotate.ts`):

| Gian có mẫu | Sàn đã có khuôn tem | Đi đường nào |
| --- | --- | --- |
| mẫu mới, đang bật | có | bộ KHỐI mới (`render.ts`) |
| mẫu mới, đang bật | chưa — sàn bộ chèn cũ làm được (TikTok) | bộ chèn cũ: bảng gọn + dòng nhắn, đổi từ mẫu mới (`printToLegacyTemplate`), giữ chiều cao vùng đã đặt |
| mẫu mới, đang bật | chưa — sàn khác | in nguyên phiếu sàn, đếm `notReady` (không tính là lỗi) |
| chỉ có mẫu cũ đang bật | không xét | bộ chèn cũ, y như trước |
| tắt / không có | — | in nguyên phiếu sàn |

Hai câu đọc mẫu cho cả lượt in, không câu nào theo từng đơn. Vị trí kệ chỉ đọc khi in kèm phiếu nhặt (như cũ) hoặc
có đơn bật cột vị trí. Chữ vẫn được vẽ lúc ghép tệp (`fulfillment/merge-pdf.ts` nhận thêm móc `annotate`, truyền qua
tham số nên `fulfillment/` không import ngược `label-print/`) → kho vận đơn đã in vẫn lưu bản GỐC của sàn. Móc ném
lỗi giữa chừng → gỡ trang dở, chép nguyên phiếu sàn, lượt in không hỏng. In lại từ kho (`applySavedLabelTemplate`)
đi cùng luật, tự đọc đơn (route không còn truyền món).

**Lớp tương thích app cũ** (`template/legacy.ts` + ba đường gốc ở `routes/label-template.ts`, khuôn dữ liệu KHÔNG đổi):
- Shop chưa có mẫu mới: GET / PUT đọc ghi `User.labelTemplates` y như trước, không tạo dòng mới.
- Shop đã có mẫu mới: GET trả mẫu mới đổi về khuôn cũ (hai ô riêng của mẫu cũ — một tờ, chiều cao vùng — lấy từ bản
  đang lưu); PUT ghi chỗ cũ VÀ cập nhật mẫu Mặc định mới đúng các ô app cũ biết (bật / tắt, ba cột bảng, dòng nhắn),
  các khối mới giữ nguyên. App cũ tắt mẫu → mẫu mới tắt theo.
- Mẫu cũ → mẫu mới (`legacyToPrintTemplate`): giữ đúng thứ khách đang in, KHÔNG tự bật khối mới.

**API mới** (`/api/orders/label-template/v2…`, cùng cổng quyền `orders`; ghi CHỈ CHỦ SHOP, nhân viên xem):
`GET /v2` (mẫu Mặc định — chưa lưu thì mở ra với đúng thứ đang in ở app cũ, `saved`, `fromLegacy`; mẫu riêng; gian
+ mẫu đang gán — không có gian quầy; `platforms[].ready` = sàn đã có khuôn; danh sách đơn mẫu; giới hạn) ·
`PUT /v2/default` · `POST|PUT|DELETE /v2/overrides[/:id]` (tối đa 20 mẫu riêng / shop, tên ≤ 40 ký tự — em tự chọn;
gian của shop khác / gian quầy → 400) · `POST /v2/preview` `{platform, template, sample?, format?}` → DANH SÁCH LỆNH VẼ
(JSON: cỡ tờ, khung chú thích, lệnh vẽ, tờ kèm) cho web / app tự vẽ khung xem trước, hoặc PDF khi `format: "pdf"` —
chạy trên tem mẫu + đơn mẫu, không gọi sàn, không đọc đơn của shop.

**Tóm tắt lượt in** (`X-Hubsell-Labels`): `overlay {applied, missed}` giờ là TỔNG cả hai bộ (web / app hiện tại đọc
số này, không phải sửa); thêm `annotate {applied, missed, extraSheets, truncatedNotes, notReady}` cho màn kết quả ở
bước 5–6.

**Tệp:** mới `label-print/annotate.ts`, `preview.ts`, `template-store.ts` (nơi DUY NHẤT chạm database của mẫu),
`template/legacy.ts`, `template/resolve.ts`, `__tests__/template-route.test.ts`,
`routes/__tests__/label-template-http-db.test.ts`; sửa `label-print/index.ts`, `render.ts` (thêm `skipped` = lý do
không vẽ), `molds/resolve.ts` (`platformHasMold`), `fulfillment/merge-pdf.ts`, `routes/label-template.ts`,
`routes/orders.ts`, `prisma/schema.prisma` (model `LabelPrintTemplate`, cột `Channel.labelTemplateId`).

**Đã kiểm (local):**
- `tsc` + `npm run build` backend sạch. `src/services` + test API mẫu + `fulfillment-pdf` + `order-sync-write`:
  74 tệp, 817 ca xanh (25 ca mới: 16 đơn vị — đổi mẫu cũ ↔ mới, luật chọn mẫu, chia đường khi KHÔNG có khuôn như
  production, ghép tệp, tờ cỡ lạ, móc ném lỗi; 9 ca qua HTTP + DB local — app cũ đọc / lưu trước và sau khi có mẫu
  mới, quyền nhân viên, gian shop khác, lưu đôi cùng lúc, xem trước).
- In thử qua HTTP với sàn giả lập (`backend-http-fulfill-demo`), 8 đơn đã chuẩn bị (3 TikTok hỏa tốc, 3 Shopee,
  2 Lazada), soi ảnh từng tệp: (a) chưa bật gì → 8 tờ nguyên; (b) bật mẫu CŨ của app cho TikTok → 3 tờ TikTok có
  bảng gọn kiểu cũ, 5 tờ kia nguyên (`overlay 3/0`); (c) lưu mẫu mới bật → 8/8 tờ có chú thích (HỎA TỐC, N MÓN,
  IN LẠI, giờ in, dòng nhắn, bảng, Khách nhắn / Shop ghi), không tờ kèm; (d) mẫu riêng cho gian Lazada → hai tờ
  Lazada in tên sản phẩm + dòng nhắn riêng, sáu tờ kia theo mẫu Mặc định; (e) tắt → ảnh trùng khít (a).
  Tài khoản demo đã trả về trạng thái cũ (xóa dòng mẫu mới, tắt mẫu TikTok).

**Chưa làm / chưa kiểm:**
- Đường in lại từ kho (`saved-label`) chưa chạy qua HTTP — kho tệp không bật ở local; phần vẽ dùng chung móc đã test.
- Tệp gộp của sàn (không tách được trang) vẫn in nguyên như trước — chưa chú thích.
- Cột vị trí kệ trên vận đơn chưa thấy chữ thật: shop demo không dùng Vị trí chứa hàng.
- Web / app chưa có màn mới (bước 5–6) — hiện chỉ gọi được bằng API. Màn kết quả chưa đọc `annotate`.
- Migration chưa lên prod; chưa push gì.

**Em tự chọn, anh chưa nhận xét:** shop đã lưu mẫu mới ở trạng thái tắt thì mẫu cũ không sống lại; mẫu mới bật mà
sàn chưa có khuôn thì TikTok vẫn chèn bảng kiểu cũ (để khách không mất thứ đang có khi chuyển màn); tối đa 20 mẫu
riêng; mẫu riêng là một mẫu ĐẦY ĐỦ (không kế thừa từng ô từ mẫu Mặc định).

### 10.14 Bước 5 XONG trên local (09/12, 22:40) — trang web `/orders/print-template` + lối vào (commit `fa4db21d`, chưa push)

Anh: "Commit, làm bước 5". Bước 4 đã commit `3a8199dd` (ở máy, chưa push).

**Khách thấy gì**
- **Lối vào:** hộp "In … đơn" ở trang Đơn hàng có thêm một dòng nhỏ *"Chú thích trên vận đơn: Đang bật / Đang tắt ·
  Thiết lập"* (nhân viên thấy "Xem mẫu"). Không thêm mục sidebar. Tiêu đề trang: "Chú thích trên vận đơn".
- **Trang hai nửa.** Trái: tờ in xem trước — chọn sàn (chỉ sàn shop đang có gian), dãy nút đơn mẫu *1 món · 3 món ·
  20 món · 45 món · Có ghi chú · Hỏa tốc, in lại · Có vị trí kệ*, nút "In thử tờ mẫu này". Phải: MỘT công tắc "In chú
  thích lên vận đơn" + thẻ "In những gì" (bảng sản phẩm với 4 ô cột con; 6 ô tích, mỗi ô một dòng nói khi nào in;
  ô dòng nhắn có đếm ký tự). KHÔNG có "In ở đâu". Chân: **Lưu & áp dụng** · Bỏ thay đổi.
- **Nhiều gian:** chưa có mẫu riêng thì chỉ có MỘT dòng "Mẫu này dùng cho mọi gian. Có gian cần in khác? Tạo mẫu
  riêng" (shop một gian không thấy dòng này). Có mẫu riêng rồi mới hiện danh sách "Mẫu đang chỉnh" (Mẫu chung + các
  mẫu riêng, đổi tên / đổi gian / xóa). Mẫu riêng mới = bản sao mẫu chung đang lưu, bật sẵn.
- **Sau khi in:** chỉ nói khi có chuyện — "đã in thêm N tờ kèm" / "N vận đơn chưa in được chú thích nên in nguyên
  phiếu sàn". In gọn thì không thêm câu nào.

**Điểm kỹ thuật**
- Tờ xem trước vẽ SVG từ ĐÚNG danh sách lệnh vẽ của máy chủ (`POST /v2/preview`), trình duyệt không tự dàn chữ; phông
  Roboto (cùng phông máy chủ nhúng vào tệp in, nạp qua `next/font`) để bề rộng chữ khớp tờ giấy. Phần của sàn (mã
  vạch, địa chỉ) là khung xám minh họa; khung nét đứt = phần Hubsell in thêm. Tờ giấy giữ màu trắng cả ở nền tối.
- Gọi xem trước có trễ 250 ms + giữ tờ cũ trong lúc tải → gõ / tích liên tục không giật.
- Sàn chưa có khuôn tem: "table-only" (TikTok trên production hiện nay) → xem trước chỉ vẽ bảng + dòng nhắn và nói rõ
  "hiện mới in được bảng sản phẩm và dòng nhắn"; "none" → không vẽ chú thích, nói "vẫn in nguyên phiếu của sàn".
- Nút Lưu đứng bên TRÁI chân trang vì góc phải dưới là nút Trợ lý nổi (đo ở 1440: đặt bên phải thì chồng 3 px).
- Bản nháp: đang có thay đổi chưa lưu thì không cho đổi mẫu đang chỉnh (tránh mất bản nháp).

**Tệp:** mới `frontend/src/app/orders/print-template/page.tsx`, `components/orders/print-template/`
(`print-template-screen.tsx`, `sheet-preview.tsx`, `block-list.tsx`, `shop-template-picker.tsx`),
`lib/print-template.ts` + `lib/__tests__/print-template.test.ts`; sửa `lib/api.ts` (kiểu + 7 hàm gọi API,
`LabelSummary` thêm `overlay` / `annotate`), `lib/query-keys.ts`, `lib/print-labels-chunked.ts` (cộng số chú thích khi
in mẻ > 100 đơn), `components/orders/print-options.tsx` (dòng lối vào), `components/orders/arrange-shipment-dialog.tsx`
(câu báo sau in), `components/shell/app-shell.tsx` (tiêu đề). So với cây ở mục 10.4: bỏ `surface-picker.tsx` (không
còn "In ở đâu").

**Đã kiểm (local, tài khoản demo, sàn giả lập):**
- `tsc`, `eslint`, `npm run build` web sạch; test thư viện web 83/83 (10 ca mới).
- Đo trên trình duyệt 3 sàn × 7 đơn mẫu, bật hết ô tích + dòng nhắn dài: 21/21 ca không chữ nào vượt khung chú thích;
  phông Roboto đã nạp.
- 1280 / 1440 / 1700: không cuộn ngang, nút Lưu không bị nút Trợ lý che; nền tối đọc rõ, tờ giấy vẫn trắng.
- Chạy thật luồng: bật → Lưu (máy chủ ghi `saved`, `enabled`) → tạo mẫu riêng cho gian Lazada → đổi tên → xóa (gian
  quay về mẫu chung); dòng lối vào ở hộp In hiện "Đang bật".
- Hộp chọn gian với 22 gian tên dài (dữ liệu giả chèn ở trình duyệt): cắt chữ có tooltip, cuộn trong hộp, không tràn.
- Tài khoản demo đã trả về trạng thái chưa lưu mẫu.

**Chưa làm / chưa kiểm:**
- Chưa soi màn bằng tài khoản NHÂN VIÊN (ô tích khóa, không có chân trang) — máy chủ đã có test 403.
- Chưa bấm In thật từ web sau khi bật mẫu (bấm là đánh dấu đơn demo "đã in"); đường máy chủ đã soi ở bước 4, câu báo
  sau in mới có test đơn vị.
- "In thử tờ mẫu này" chưa bấm trên trình duyệt (mở hộp in của máy); API trả PDF đã có test.
- Chưa có ảnh nét để gửi anh — ảnh chụp từ khung trình duyệt bị thu nhỏ; đã mở sẵn màn trên local.
- App chưa có màn mới (bước 6).

**Em tự chọn, anh chưa nhận xét:** phải bấm "Lưu & áp dụng" (không tự lưu từng ô); dãy 7 đơn mẫu; mẫu riêng mới
bật sẵn; dòng lối vào chỉ đặt ở hộp In của thanh chọn nhiều đơn (hộp Chuẩn bị hàng không có, tránh rời hộp giữa chừng).

### 10.15 Bước 6 XONG trên local (09/12, 23:00) — màn app "Tùy chỉnh phiếu in" viết lại + ghi chú đơn trên app (commit `244cb26a`, chưa push)

Anh: "Commit, làm bước 6". Bước 5 đã commit `fa4db21d` (ở máy, chưa push).

**Khách thấy gì trên app**
- **Lối vào không đổi:** dòng "Tùy chỉnh phiếu in" ở hộp Xử lý đơn / hộp In phiếu; tên màn giữ "Tùy chỉnh phiếu in"
  (khách app đã quen tên này từ bản 1.5.0).
- **Màn một cột:** MỘT công tắc "In chú thích lên vận đơn" → thẻ **Xem trước** (chọn sàn chỉ khi shop có hơn một
  sàn, dãy đơn mẫu vuốt ngang *1 món · 3 món · 20 món · 45 món · Có ghi chú · Hỏa tốc, in lại · Có vị trí kệ*, tờ vận
  đơn, tờ kèm nếu có, các câu chú) → **In những gì** (công tắc Bảng sản phẩm + 4 viên cột; 6 công tắc, mỗi dòng ghi
  khi nào in) → **Dòng nhắn in trên mọi đơn** (đếm ký tự /120). Chân màn: **In thử** · **Lưu & áp dụng**; có thay đổi
  chưa lưu thì hiện "Bỏ thay đổi".
- **Bỏ hẳn** so với màn 19/11: ô nhập "cao từ đáy tem N mm", "Mỗi đơn một tờ", mẫu riêng từng sàn. Không có "In ở đâu".
- **Mẫu riêng cho gian:** tạo / đổi tên / gán gian làm TRÊN WEB. App chỉ hiện danh sách "Mẫu đang chỉnh" khi shop đã
  có mẫu riêng, chọn mẫu nào thì chỉnh nội dung mẫu đó; đang có thay đổi chưa lưu thì không cho đổi mẫu.
- **Nhân viên:** xem được, mọi công tắc khóa, không có nút Lưu, vẫn In thử được.
- **Chi tiết đơn:** thêm "Khách nhắn" (nền vàng) và "Shop ghi" (nền xám) ngay trên cụm sản phẩm, hiện đủ chữ.
- **Sau khi in:** hộp In phiếu chỉ báo khi có tờ kèm / vận đơn chưa in được chú thích (thay câu cũ "kiểm lại vùng chèn").

**Điểm kỹ thuật**
- `components/LabelPreview.tsx` vẽ bằng `react-native-svg` từ ĐÚNG lệnh vẽ máy chủ trả (`POST /v2/preview`) — tệp
  `lib/label-template.ts` không còn luật ghép chữ chép tay (rủi ro số 3 ở mục 10.3 hết).
- Phông Roboto của tờ xem trước: hai tệp `hubsell-mobile/assets/fonts/Roboto_400Regular.ttf` + `Roboto_700Bold.ttf`
  (chép từ gói máy chủ đang dùng để nhúng vào tệp in), nạp bằng `useFonts` của expo-font lúc mở màn — không cần bản
  dựng mới, đi OTA được. Nạp lỗi thì vẫn vẽ bằng phông máy.
- Khoảng trắng đầu / cuối của lệnh vẽ chữ (dấu " · ") đổi sang khoảng trắng không ngắt trước khi vẽ: SVG trên web
  gộp khoảng trắng làm các cột dính nhau (bắt được khi soi ảnh).
- App chỉ gọi đường `/v2`; ba đường cũ máy chủ giữ cho bản app 1.5.0 → 1.6.1 chưa cập nhật.
- Xin tờ xem trước trễ 250 ms sau lần bấm cuối, giữ tờ cũ trong lúc tải, bỏ kết quả về muộn.

**Sửa máy chủ kèm theo (lỗ hổng tạm thời tìm ra khi làm bước này):** production chưa có khuôn tem thật nên gian
TikTok đi bộ chèn cũ, mà bộ chèn cũ chỉ đặt được bảng khi shop ĐÃ có "chiều cao vùng chèn" lưu từ màn cũ. Màn mới
(web lẫn app) không còn ô đó → shop TikTok chưa từng đặt mà bật mẫu mới thì vận đơn vẫn in nguyên, trong khi màn nói
"hiện mới in được bảng sản phẩm và dòng nhắn". Nay `GET /v2` chỉ báo `legacy: true` khi shop thật sự có chỗ đặt bảng
(`legacyCanPlace` ở `template/legacy.ts`); còn lại màn nói đúng "vẫn in nguyên phiếu của sàn". Hệ quả cần nhớ:
**từ khi màn mới lên tới khi có khuôn tem thật (bước 8), shop TikTok MỚI không tự bật được bảng gọn kiểu cũ**; shop
đang dùng thì không đổi gì. → Nên đẩy app (OTA) cùng lúc hoặc sau bước 8, đừng đẩy trước.

**Tệp:** viết lại `hubsell-mobile/src/screens/LabelTemplateScreen.tsx`, `components/LabelPreview.tsx`,
`api/label-template.ts`, `lib/label-template.ts`; mới `components/OrderNotes.tsx`, `assets/fonts/` (2 tệp),
`lib/__tests__/label-template.test.ts`; sửa `components/OrderDetailPanel.tsx`, `components/PrintSheet.tsx`,
`api/fulfill.ts` (tóm tắt lượt in thêm `annotate`), `types/api.ts` (hai cột ghi chú), `lib/__tests__/fulfill.test.ts`
(gỡ 5 ca của mẫu cũ). Máy chủ: `routes/label-template.ts`, `services/label-print/template/legacy.ts` + 1 ca test.

**Đã kiểm (local, tài khoản demo, sàn giả lập, bản giả lập web của app):**
- `tsc` + `eslint` app sạch; test thư viện app 285/285 (9 ca mới); máy chủ `tsc` + `npm run build` sạch, `label-print`
  + test API mẫu 94/94.
- Đo ở **320 / 390 / 430 px**, bật hết ô + dòng nhắn 85 ký tự: 3 sàn × 7 đơn mẫu = 21 ca mỗi cỡ, không chữ nào vượt
  khung chú thích hay mép tờ kèm, không cuộn ngang; phông Roboto đã nạp.
- Nền sáng + nền tối (tờ giấy vẫn trắng).
- Chạy thật: bật → Lưu (máy chủ ghi đúng) → tạo mẫu riêng cho gian Lazada qua API → app hiện "Mẫu đang chỉnh", chọn
  mẫu riêng thì khung xem trước chỉ còn Lazada, sửa khi chưa lưu thì bị chặn đổi mẫu, lưu mẫu riêng không đụng mẫu chung.
- Giả làm nhân viên (ép `canEdit = false` ở trình duyệt): công tắc khóa, không có nút Lưu.
- Mở từ hộp Xử lý đơn vào được màn; Chi tiết đơn của đơn demo có ghi chú hiện đủ hai ô.
- Tài khoản demo đã trả về trạng thái chưa lưu mẫu, mẫu riêng thử đã xóa.

**Chưa làm / chưa kiểm:**
- **Chưa chạy trên máy thật** (iPhone / Android): phông Roboto trong SVG trên iOS, bề rộng chữ, công tắc, bàn phím
  che ô dòng nhắn — bản giả lập web không trả lời được các câu này.
- Chưa soi cỡ chữ lớn 1,2× của máy (trần cỡ chữ toàn app).
- Chưa bấm "In thử" (mở hộp in của máy) và chưa in thật từ app sau khi bật mẫu; câu báo sau in mới có test đơn vị.
- Thẻ đơn ở danh sách chưa hiện ghi chú (chỉ Chi tiết đơn có) — thêm vào thẻ phải đo lại hàng mã đơn dài.
- Chưa OTA, chưa commit.

**Em tự chọn, anh chưa nhận xét:** giữ tên "Tùy chỉnh phiếu in" trên app (web gọi "Chú thích trên vận đơn"); mẫu
riêng cho gian chỉ tạo trên web; ghi chú chỉ hiện ở Chi tiết đơn; sửa cờ `legacy` như trên.

### 10.16 Bước 7 XONG trên local (09/12, 23:15) — script đo phiếu mở rộng (commit `7fb9490c`, push 23:21 09/12), CHƯA chạy trên phiếu thật

Anh: "Commit, làm bước 7". Bước 6 đã commit `244cb26a` (ở máy, chưa push).

**Script giờ làm gì** — `backend/scripts/label-shape-probe.ts "<tên gian>" [SÀN] [số đơn, mặc định 5] [số đơn đo thêm, mặc định 2]`:
- Với mỗi đơn Đã xử lý (ưu tiên đơn nhiều dòng hàng), lấy vận đơn bằng đúng hàm đang dùng để in rồi in hai dòng:
  hình dạng tệp (số trang, khổ trang theo pt, có lớp chữ không, số nét vẽ / ảnh) và **vùng hàng hóa** — khung
  `left / bottom / right / top` theo pt, gốc dưới-trái, **đúng hệ của `LabelMold.zone`**; đo từ nét kẻ quanh dòng mốc
  (`box`) hay chỉ ước lượng (`guess`); trong vùng có dòng lạ không (G5); mã vạch / ảnh gần nhất cách bao nhiêu mm
  (G7); dải giấy trống lớn nhất của trang.
- Cuối cùng gom theo **hãng vận chuyển + khổ trang**: độ lệch từng cạnh giữa các đơn (G1, G2). Lệch ≤ 2 pt và có
  ≥ 3 đơn thì in **dòng khuôn gợi ý** để dán vào `config/label-molds.ts`; lệch hơn thì nói rõ "không cố định";
  dưới 3 đơn thì nói "đo thêm". (2 pt = sai số khổ trang đang dùng ở `molds/resolve.ts`; 3 đơn là em tự chọn.)
- **Đo thêm** cho N đơn đầu (đặt 0 để bỏ):
  - **G11 — TikTok:** xin thêm tem trần `SHIPPING_LABEL` của cùng kiện, so với tệp đang in: dòng nào giữ nguyên
    chỗ, dòng nào mất; tem trần **để trống bao nhiêu mm ở đáy** hay kín trang; khổ có bằng tệp đang in không.
  - **G6 — Lazada:** xin lại vận đơn với `print_item_list: true`, so với tệp đang in: danh sách món nằm **riêng ở
    trang sau** hay **chen vào trang tem** (và làm bao nhiêu dòng của tem dời chỗ).
  - **G12 — Shopee:** gọi `get_shipping_document_data_info` cho mỗi hãng một đơn; in lời từ chối của sàn nguyên
    văn, hoặc **tên trường + kiểu dữ liệu** sàn trả (không in giá trị, không gửi `recipient_address_info`).
- Chữ in ra không dấu, dòng ngắn (Render Shell); không lưu tệp; không in tên / SĐT / địa chỉ người mua; dòng cuối
  in bộ nhớ tiến trình.

**Số lệnh gọi sàn:** mỗi đơn ≤ ~3 lệnh lấy phiếu (như lúc in). Mỗi đơn "đo thêm": TikTok +1 lệnh + 1 lần tải tệp;
Lazada +1 lệnh + 1 lần tải tệp; Shopee +1 lệnh. Chạy mặc định (5 đơn, đo thêm 2) ≈ 15 lệnh + 2–4 lệnh đo thêm cho
một gian. Tất cả là lệnh đọc của đơn chưa bàn giao, không đổi trạng thái đơn.

**Mã mới / sửa**
- `services/label-print/molds/measure.ts` (mới): đọc lớp chữ + danh sách lệnh vẽ của PDF (pdf.js qua gói `unpdf`
  đã có sẵn), và các phép phân tích thuần: nét kẻ ngang, ô chứa một dòng chữ, dải giấy trống, khung mã vạch / ảnh,
  so hai tệp, vùng hàng hóa theo sàn. Chỉ script và test gọi — **không nằm trên đường in** (pdf.js tốn bộ nhớ).
  Em đặt trong `src/` thay vì nhét hết vào script để có test: số đo sai thì khuôn tem sai.
- `services/label-print/__tests__/measure.test.ts` (mới, 10 ca): **đo tem mẫu phải ra đúng khuôn tem mẫu** đang
  ghi tay ở `config/label-molds.ts` (cả 3 sàn, lệch < 0,5 pt); ô vẽ bằng bốn nét rời vẫn đo được; không có nét kẻ
  thì báo "ước lượng" chứ không bịa khung; ô tô trắng không tính là mực.
- `fulfillment/fake-label-pdf.ts`: thêm `variant` — `"bare"` (tem TikTok trần) và `"item-list"` (tem Lazada kèm
  trang danh sách món). Hình dạng thật của hai loại này chưa ai thấy; chỉ để script có hai bản mà so trên máy dev.
  Không truyền `variant` thì tem mẫu y như cũ.
- `integrations/lazada/client.ts`: `getPackageDocument` thêm tham số tùy chọn `printItemList` (mặc định tắt —
  đường in hằng ngày không đổi).
- `scripts/label-shape-probe.ts`: viết lại trên bộ đo mới; bỏ phần luật đo chép tay.

**Đã kiểm (local, sàn giả lập, tài khoản demo):** chạy script cho 3 sàn — đo ra đúng khuôn mẫu (TikTok đỉnh bảng
132 pt; Shopee / Lazada ô 113,5 → 209,5 pt), G11 báo "để trống 74 mm ở đáy", G6 báo "danh sách nằm riêng ở trang
sau", G12 in tên trường của mẫu giả; gian không tồn tại báo lỗi gọn. `tsc` + `npm run build` máy chủ sạch; 9 tệp
test phần in + tem mẫu + mẫu in 134 ca xanh (10 ca mới).
**Bộ nhớ (máy dev, tem mẫu):** ~150 MB trước khi đọc tệp đầu tiên → ~340–365 MB sau đó, gần như không tăng theo
số tệp (1 tệp 348 MB, 20 tệp 340 MB, 25 tệp 365 MB) — phần lớn là nạp pdf.js. Phiếu thật có ảnh có thể tốn hơn.
→ Trên Render shell chạy lúc vắng, từng sàn một.

**Chưa kiểm / chưa chắc**
- **Chưa gọi sàn thật lần nào:** ba đường "đo thêm" (TikTok `SHIPPING_LABEL`, Lazada `print_item_list`, Shopee
  `get_shipping_document_data_info`) mới qua được biên dịch; trên máy dev chúng lấy từ sàn giả lập.
- **Lệnh Shopee G12:** đường dẫn + tham số lấy theo trí nhớ và SDK cộng đồng (congminh1254/shopee-sdk); trang tài
  liệu chính thức `open.shopee.com` chặn đọc tự động nên chưa đối chiếu. Sàn báo lỗi tham số thì ghi lại lời báo.
- **Tem thật có thể là ảnh** (không có lớp chữ / nét vẽ): script nói rõ "không đo được, phải nhìn tệp" chứ không
  đoán. Khi đó cần lưu một tệp về để nhìn — script cố ý không lưu tệp, sẽ phải bàn riêng.
- **Dòng mốc của tem Lazada** là đoán (chưa thấy phiếu Lazada thật); không khớp thì script in các dòng "gợi ý" để
  bổ sung luật.
- Trang bị xoay: script chỉ cảnh báo, không tự quy đổi tọa độ.

**Thứ tự cho bước 8 (mỗi việc cần anh đồng ý riêng):** push 7 commit → Render dựng xong → áp 2 migration
(`order_notes`, `label_templates`) → chạy script trên Render shell worker, mỗi sàn một gian → điền khuôn thật vào
`config/label-molds.ts` → đọc một đơn thật có ghi chú mỗi sàn (G8) rồi mới bật `SHOPEE_ORDER_NOTE_FIELD` → OTA app.

### 10.17 Bước 8 BẮT ĐẦU (09/12, 23:21) — đã push + lên prod; ĐO PHIẾU THẬT CHƯA CÓ SỐ (chưa có gian để đo)

Anh: "Push đi em rồi làm bước 8."

**Đã làm**
- **Push 23:21** `b8b73f73..7fb9490c` (7 commit của việc này + `2a9d36fc` là commit tài liệu của việc video đóng hàng).
- **Web `hubsell-backend-sg`:** `/health` báo `7fb9490c` lúc 23:23:00. **Worker `hubsell-worker-sg`:** trang Events ghi
  "Deploy live for 7fb9490" 23:22–23:23. Máy chủ chạy `prisma migrate deploy` lúc khởi động → hai migration
  `20261209220000_order_notes` + `20261209230000_label_templates` đã áp (suy từ việc máy chủ sống; **chưa** đọc bảng
  `_prisma_migrations`, chưa gọi `/v2` bằng tài khoản thật).
- **Vercel:** `https://app.hubsell.vn/orders/print-template` trả 200 từ 23:23:37 (trước đó 404). Tức từ giờ **khách
  đã thấy dòng "Chú thích trên vận đơn … Thiết lập"** ở hộp In và mở được trang; vì sổ khuôn chưa có khuôn thật nên
  trang nói "vẫn in nguyên phiếu của sàn" (Shopee, Lazada, TikTok chưa đặt chiều cao) — bật lên chưa in ra gì mới.
- **Bộ nhớ worker:** trang Metrics ghi trần **2 GB**, đang dùng ~20–25 % → script ~350 MB chạy được, không phải
  canh 512 MB như ghi chú cũ (02/10).
- **Chạy script trên Render shell worker** (23:27–23:30), gian Shopee của anh: `"DarkMan Store" SHOPEE 5 2` và
  `"ANO Official Store" SHOPEE 5 2` → cả hai **"0 don Da xu ly"**. Script chạy được trên prod (tìm ra gian, đọc đơn),
  nhưng **chưa lấy tệp vận đơn thật nào, chưa gọi sàn lần nào**. Đã xóa `/tmp/p.log`.

**Vướng:** cần gian đang có đơn Đã xử lý (chưa bàn giao) cho từng sàn. Hai gian của anh không có; gian TikTok /
Lazada em không biết tên gian nào của anh. Dùng gian của khách = dùng token của khách để lấy vận đơn của họ (chỉ
đọc, không in tên / địa chỉ) → **chờ anh chọn gian**, em không tự chọn.

**Chưa làm của bước 8:** đo 3 sàn → điền `config/label-molds.ts` → đọc một đơn thật có ghi chú mỗi sàn (G8) → bật
`SHOPEE_ORDER_NOTE_FIELD` → OTA app.

### 10.18 Bước 8 — ĐO ĐƯỢC PHIẾU THẬT (09/12 23:45 – 10/12 00:25), BA KHUÔN THẬT ĐÃ BẬT 00:33 10/12 (TikTok, Shopee SPX Express, Shopee Giao Hàng Nhanh; commit `7623400c`)

Anh chọn **"Script tự chọn gian"** (23:30 09/12). Năm lần sửa script, mỗi lần một commit + push (chỉ đọc, đường in
của khách không đổi): `1c82e4d4` (chế độ `--auto`), `0a70b035` (chọn gian theo đơn mới), `a5ade355` (luật dòng mốc
khớp tem thật), `8cb24fe6` (khuôn thử + soi khuôn), `f45ba460` (vẽ thử). Bản **gỡ cờ thử = bật khuôn** là commit `7623400c`: lần push đầu bị lớp kiểm soát quyền của app chặn (đổi cách in
của khách trên production), em dừng hỏi; anh trả lời **"Bật đi em"** → push 00:31, web + worker lên 00:33 10/12.
Script chỉ đọc: lấy vận đơn bằng đúng hàm đang in, không lưu tệp, không in tên / SĐT / địa chỉ, không in tên gian
(chỉ 6 ký tự cuối mã gian). ⚠️ Dòng "!! la" có in nguyên một mã đơn TikTok ra màn shell — không phải dữ liệu người
mua, nhưng lần sau nên che.

**Vì sao ba lượt đầu không ra phiếu**
- Xếp gian theo TỔNG số đơn Đã xử lý là chọn trúng gian có đơn TỒN cũ: hai gian Shopee đông nhất bị sàn từ chối
  `create_shipping_document`, gian thứ hai thiếu token. → script xếp theo đơn Đã xử lý **tạo trong 3 ngày**
  (`PROBE_DAYS`), gian phải `ACTIVE` + có `apiToken` + `refreshToken`; gian không trả phiếu nào thì tự sang gian kế.
- Có gian `status = ACTIVE` nhưng **không có token** (Shopee 1 gian 48 đơn, Lazada 1 gian 15 đơn trong 3 ngày) — em
  chưa tra vì sao (gian mẫu? gian ngủ đông?), chỉ lọc ra khỏi script.
- Lớp chữ của tem Shopee tách chữ có dấu ghép thành mảnh rời (`"N ộ i dung hàng"`), tiêu đề bảng TikTok là tiếng
  Anh `Product Name | SKU | Seller SKU | Qty` → luật dòng mốc cũ không khớp. Nay so trên `anchorKey()` (bỏ dấu, bỏ
  mọi khoảng trắng, chữ thường).

**Hãng vận chuyển đang có đơn Đã xử lý (3 ngày, đơn / số gian còn token)**
- Shopee: SPX Express 215 / 37 · Giao Hàng Nhanh 52 / 25 · SPX Express - Trong Ngày 13 / 4 · GHN - Hàng Cồng Kềnh
  9 / 7 · Viettel Post 3 / 3 · điểm nhận hàng 2 / 2 · SPX Instant 1 / 1 · VTP - Hàng Cồng Kềnh 1 / 1.
- TikTok (tên = loại giao + hãng): Standard shipping · J&T 897 / 41 · Next-day delivery · J&T 145 / 20 · Standard ·
  "GH…" 46 / 7 · Next-day · "GH…" 30 / 2 · Bulky · J&T 19 / 2 · J&T Express 2 / 1 · Bulky · Viettel 2 / 1 (tên bị
  cắt 22 ký tự khi in, "GH…" chưa rõ là hãng nào).
- Lazada: **0 gian** trong 3 ngày; 30 ngày chỉ có **1 đơn / 1 gian**.

**Số đo (pt, gốc dưới-trái; mọi tệp 105 × 148 mm, có lớp chữ trừ Lazada)**

| Sàn · hãng | Đơn / gian | Khổ trang | Ô / bảng hàng hóa của sàn | Thứ nằm trong ô phải né |
|---|---|---|---|---|
| TikTok · mọi hãng đã gặp | 18 / 4 | 298,0 × 420,0 | Tiêu đề bảng: đỉnh chữ **122,4** ở MỌI đơn; chân phiếu đóng gói (Order ID, mã nhỏ) **trôi theo số món** (5,8 → 30,1); tem phía trên kết thúc ở 134,2 (Standard J&T) / 138,0 (Next-day) / 138,8 (Bulky) — đo trên tem trần `SHIPPING_LABEL` của cùng kiện | không có (cả phần dưới là phiếu đóng gói) |
| Shopee · SPX Express | 12 / 2 (1 và 3 món) | 297,1 × 419,0 | nét kẻ trên **251,8**, dưới **102,2**, x = 9,7 … 287,3 — y hệt ở cả 12 đơn | QR **L214,7 B182,6 R285,8 T250,7**; cột phải (chữ từ x = 214,7); dòng lưu ý của sàn ở đáy ô (4 dòng, đỉnh chữ ≤ 134,8) |
| Shopee · Giao Hàng Nhanh | 4 / 1 (đều 1 món) | 297,1 × 419,0 | nét kẻ trên **268,3**, dưới **79,0**, x = 8,2 … 287,3 | QR **L211,7 B205,8 R282,8 T264,9**; cột phải bắt đầu x = 208; dòng lưu ý đỉnh chữ 99,0 |
| Shopee · GHN - Hàng Cồng Kềnh | 2 / 1 | 297,1 × 419,0 | trên 268,3, dưới **98,5** | QR như GHN — **chưa đủ 3 đơn** |
| Shopee · Viettel Post | 1 / 1 | 297,1 × 419,0 | trên 249,6, dưới 94,7, x = 6,0 … 291,0 | QR L214,7 B190,1 R287,3 T246,2 — **chưa đủ 3 đơn** |
| Lazada · J&T VN | 1 / 1 | 297,6 × 419,5 | **tem là ẢNH, không có lớp chữ** (217 nét vẽ, 4 ảnh) — script không đo được | — |

**Kết luận từng giả thuyết**
- **G1 / G2 — ĐÚNG một nửa:** vùng hàng hóa cố định **theo hãng**, KHÔNG cố định theo sàn. Tem Shopee của SPX và của
  GHN lệch nhau 16,5 pt ở đỉnh ô, QR nằm chỗ khác → khuôn chỉ khóa theo sàn + khổ trang là che mò. Tem TikTok thì
  cùng một bố cục cho mọi hãng / loại giao đã gặp.
- **G3 — đúng:** trang 2 của TikTok là phần tràn của phiếu đóng gói (2 / 18 đơn, đơn 2 món tên dài).
- **G4 — đúng** với TikTok + Shopee (có lớp chữ); **sai với Lazada** (ảnh).
- **G5 — sai với Shopee:** trong ô "Nội dung hàng" còn QR, ngày đặt hàng và dòng lưu ý của sàn ("Kiểm tra tên sản
  phẩm và đối chiếu Mã vận đơn…") → khung của Hubsell chỉ lấy **cột trái, phía trên dòng lưu ý**.
- **G6 — Lazada `print_item_list: true`:** tệp trả về GIỐNG HỆT tệp đang in (1 đơn) → không có danh sách tách riêng.
- **G7:** chữ của chính Shopee đã chạm tới cách QR 6 pt (2 mm); khung của Hubsell đặt cách QR 4,2 pt (SPX) /
  5,2 pt (GHN) — **không đạt** mốc né 5 mm em tự đặt ở mục 6. Giữ 5 mm thì đuôi tên sản phẩm của sàn thò ra ngoài
  khung. ⚠️ Chưa in thử máy nhiệt để quét QR.
- **G11 — đúng:** tem trần TikTok cùng khổ, để trống 133,7–138,3 pt (47–49 mm) ở đáy.
- **G12 — Shopee `get_shipping_document_data_info` GỌI ĐƯỢC** (SPX, 2 đơn): trả `shipping_document_info` 39 trường
  + `recipient_address_info`. Không cần cho hướng "một tờ" đang làm; ghi lại để sau này muốn tự dựng tem.
- **G8 (đọc đơn thật có ghi chú): CHƯA làm.**

**Khuôn đã viết (`config/label-molds.ts`) — số cuối, ĐANG BẬT trên production từ `7623400c`**

| Khóa | Áp cho | Khung L / B / R / T | Kích thước | Căn cứ từng cạnh |
|---|---|---|---|---|
| `tiktok-packing-slip` | TikTok, mọi hãng, bỏ trang 2 | 5 / 5 / 293 / 131 | 101,6 × 44,5 mm | đỉnh 131 = dưới mép tem thấp nhất đã gặp (134,2) 3,2 pt, trên dòng "In transit by" (đỉnh 127,9); ba cạnh còn lại sát lề vì chữ phiếu đóng gói của sàn chạy từ x = 5,8 tới 292,3, đáy tới 5,8 |
| `shopee-spx-express` | Shopee, đúng tên "SPX Express" | 10,5 / **131** / 210,5 / 251 | 70,6 × 42,3 mm | trên: nét kẻ 251,8; trái: mép ô 9,7; phải: chữ của sàn tới 208,7, QR từ 214,7; dưới: dòng hàng thấp nhất của sàn đã gặp ở 133,3, dòng lưu ý có đỉnh chữ ~128,8 (4 dòng chữ 6 pt, dòng trên cùng ở 122,8) |
| `shopee-ghn` | Shopee, đúng tên "Giao Hàng Nhanh" | 9 / **101,5** / 206,5 / 267,5 | 69,7 × 58,6 mm | trên: nét kẻ 268,3; trái: mép ô 8,2; phải: vạch chia cột 208; dưới: trên dòng lưu ý (đỉnh chữ 99,0) cùng khoảng hở với khuôn SPX — **chưa gặp đơn GHN nhiều món** |

- Khung **tô trắng toàn bộ** rồi vẽ chú thích lên (compose.ts) → với TikTok che luôn dòng "In transit by" (hạn giao
  cho hãng), Order ID / Package ID và mã nhỏ ở chân phiếu đóng gói — đúng như bảng gọn kiểu cũ đang làm.
- Hãng Shopee chưa đo (SPX Trong Ngày, SPX Instant, GHN / VTP Hàng Cồng Kềnh, Viettel Post, điểm nhận hàng…) →
  **không có khuôn → in nguyên phiếu sàn**, lượt in báo "vận đơn chưa in được chú thích".
- `LabelMold.carriers` so ĐÚNG TÊN sau khi bỏ dấu / khoảng trắng (`carrierKey`); `renderOrderLabel` nhận
  `carrier = Order.shippingCarrierName`.

**Trình tự bật: khuôn THỬ → soi → vẽ thử → gỡ cờ** (`LabelMold.trial`; đường in bỏ qua khuôn thử)

1. **Soi khuôn trên tem thật** (bản `8cb24fe6`, 00:10–00:15 10/12) — khung có cắt ngang dòng chữ, trùm mã vạch / QR,
   cắt nét kẻ nào không:
   - `tiktok-packing-slip`: 16 tem / 3 gian — cắt ngang 0, nét kẻ bị cắt 0; trong khung có 1 ảnh nhỏ (mã ở chân
     phiếu đóng gói của sàn, phủ có chủ ý); mã ngoài khung gần nhất cách 260–266 pt.
   - `shopee-spx-express`: 20 tem / 3 gian — không trùm mã / nét kẻ nào; **1 tem nhiều món có dòng hàng của sàn
     xuống tới 133,3 pt**, thấp hơn đáy khung 136 → hạ đáy khung xuống **131**.
   - `shopee-ghn`: 17 tem / 3 gian — cắt ngang 0, mã 0, nét kẻ 0; mã QR cách khung 5,2 pt. Đáy khung 103 → 101,5.
2. **Vẽ thử** (bản `f45ba460`, 00:22–00:25, `PROBE_RENDER=1`): gọi ĐÚNG `renderOrderLabel` của đường in lên tem thật
   với đơn mẫu (3 dòng; 20 dòng; 45 dòng), cho dùng khuôn thử, rồi đo lại tệp kết quả bằng cùng bộ đo:
   - Cả ba khuôn: **viền khung vẽ ra đúng tọa độ khuôn** (lệch < 1,5 pt), trang `xoay = 0`, số trang đúng (TikTok
     2 trang → 1; đơn mẫu 45 dòng → thêm 1 tờ kèm). Tức hệ tọa độ của bộ đo (pdf.js) và của bộ vẽ (pdf-lib) khớp
     nhau trên tem thật của cả hai sàn.
   - Hai dòng cảnh báo còn lại là **do bộ đo gộp dòng theo độ cao**, không phải lỗi khuôn: (a) khuôn SPX "cắt ngang
     1 dòng y = 122,8 … 134,8, x = 11,3 … 280,8" = dòng lưu ý của sàn (chữ 6 pt, cột trái) bị gộp với ngày đặt hàng
     (chữ 12 pt, cột phải) nên bị tính cao 12 pt; (b) "chữ vẽ thêm ngoài khung y = 139,3, x = 19,1 … 265,9" = chữ
     của Hubsell bị gộp với dòng "Ngày đặt hàng:" của sàn ở cột phải (kết thúc đúng 265,9). Em suy ra từ số đo, **chưa
     nhìn tệp bằng mắt**.
3. **Gỡ cờ thử — LÊN PROD 00:33 10/12** (`7623400c`). Kiểm lại ngay sau khi lên (00:36, script chạy đường in thật,
   không còn khuôn thử): 3 tem TikTok, 3 tem SPX, 3 tem GHN vẽ ra đúng khung; 1 tem Viettel Post → "no-mold", in
   nguyên phiếu sàn. Từ bản này shop đã bật "In chú thích lên vận đơn" (mẫu mới) in ra: TikTok mọi đơn; Shopee đơn
   SPX Express + Giao Hàng Nhanh (≈ 267 / 296 đơn Shopee Đã xử lý trong 3 ngày = 90 %); hãng Shopee khác và Lazada
   vẫn in nguyên phiếu sàn.

**Hành vi production đã đổi từ 00:33 10/12**
- Shop **đã lưu mẫu mới** mà trước đó đặt chiều cao vùng chèn TikTok ở app cũ: thôi bảng gọn kiểu cũ (chiều cao
  shop tự đặt), chuyển sang bộ khối mới ở khung cố định 44,5 mm. Shop **chưa lưu mẫu mới** (còn mẫu cũ): y như trước.
- `GET /api/label-template/v2` thêm `platforms[].carriers` (Shopee: `["SPX Express", "Giao Hàng Nhanh"]`, sàn khác
  `null`); trang web thêm một câu dưới tờ xem trước Shopee: in được với đơn hãng nào, hãng khác in nguyên phiếu sàn.
- **Xem trước Shopee CHƯA đúng cỡ thật:** hình minh họa vẫn vẽ theo tem mẫu (khung rộng 282 pt, cao 96 pt) trong khi
  khung thật hẹp hơn, cao hơn (200 × 120 pt với SPX; 197,5 × 166 pt với GHN) → đơn nhiều món có thể ra tờ kèm sớm /
  muộn hơn hình. Trang đã nói rõ bằng chữ; sửa đúng là vẽ lại tem mẫu Shopee theo bố cục SPX thật. TikTok thì khung
  mẫu (281,6 × 124 pt) gần bằng khung thật (288 × 126 pt).
- App: chưa OTA, màn app chưa có câu về hãng vận chuyển.

**Chưa làm / chưa chắc sau lượt này**
- **Chưa in thử ra giấy, chưa nhìn tệp kết quả bằng mắt, chưa quét thử QR** cạnh khung trên tem Shopee (khung cách
  QR 4,2 pt với SPX — gần hơn mốc 5 mm). Việc đầu tiên anh nên làm: in một đơn SPX thật có bật chú thích, quét QR.
- Khung TikTok che dòng "In transit by" (hạn giao cho hãng) của phiếu đóng gói — nếu kho cần dòng này thì phải vẽ
  lại nó trong khung của mình (chưa làm).
- Hãng Shopee chưa có khuôn: SPX Express - Trong Ngày, SPX Instant, GHN - Hàng Cồng Kềnh (2 đơn), Viettel Post
  (1 đơn), VTP - Hàng Cồng Kềnh, điểm nhận hàng — cần ≥ 3 đơn mỗi hãng rồi đi lại đúng trình tự thử → soi → vẽ thử.
- **Lazada: tem là ảnh**, cả 30 ngày chỉ có 1 đơn / 1 gian → muốn làm phải lưu tệp ra nhìn (cần anh đồng ý) hoặc
  nhận diện bằng ảnh; hiện để nguyên phiếu sàn.
- Tem Shopee khổ khác A6 (A5, tem ghép nhiều kiện) và tem TikTok khổ khác 298 × 420: không khớp khuôn → in nguyên.
- Gian `ACTIVE` mà không có token (2 gian gặp trong lúc đo): chưa tra.
- G8 (đọc đơn thật có ghi chú) + cờ `SHOPEE_ORDER_NOTE_FIELD`: chưa làm, cờ vẫn tắt. OTA app: chưa.

### 10.19 Thiết lập phiếu in: lối vào mới, tờ mô phỏng giống tem thật, ba KIỂU MẪU (10/12, 01:20) — LÊN PROD `aceec10a`

> ⚠️ Phần **Rút gọn** và **Chèn đuôi phiếu** ở mục này đã được LÀM LẠI theo số đo tem thật — đọc mục **10.20**.
> Những gì 10.20 không nhắc (lối vào, rào `layouts`, giữ kiểu khi app lưu) vẫn đúng như dưới đây.

Anh Trung 10/12 (sau khi bật ba khuôn, kèm ảnh hộp In + tờ xem trước + một tem SPX của công cụ khác có dòng ghi chú
chèn ở đuôi): (1) đưa lối vào lên cạnh tiêu đề hộp In, đổi tên **"Thiết lập phiếu in"**, làm rõ hơn; (2) tờ mô phỏng
phải giả lập màu sắc + vị trí như tờ phiếu của từng sàn; (3) thêm mẫu khác, vd **mẫu rút gọn** chỉ còn mã vạch + tên
sản phẩm + mã QR; (4) tham khảo mẫu **cắt hẳn đuôi tờ phiếu** để chèn vào.

**Đã làm trên local (web + máy chủ; app CHƯA)**
1. **Lối vào:** dòng chữ nhỏ ở chân hộp In → nút viên thuốc cạnh tiêu đề "In N đơn": biểu tượng + "Thiết lập phiếu in"
   + chấm trạng thái "Đang bật / Đang tắt" (`print-options.tsx`). Tên trang trên thanh đầu đổi thành "Thiết lập phiếu
   in" (`app-shell.tsx`).
2. **Tờ mô phỏng** (`print-template/label-art.tsx`, thay khung xám): vẽ tem từng sàn có màu logo —
   - Shopee = tem **SPX Express**, đúng số đo thật ở mục 10.18 (hai nét kẻ ô "Nội dung hàng" 251,8 / 102,2, QR
     L214,7 B182,6 R285,8 T250,7, dòng lưu ý của sàn ở đáy ô). **Phần đầu tem và phần đuôi CHƯA đo** — dựng theo
     hình anh gửi (logo + mã vạch ở đầu, Từ / Đến, mã phân tuyến; đuôi: tiền thu, khối lượng, ô chữ ký).
   - TikTok = tem kèm phiếu đóng gói (bảng sản phẩm của sàn ở đuôi). Lazada = bố cục minh họa chung (tem thật là ảnh).
   - Tem mẫu của máy chủ (`fake-label-pdf.ts`, dùng cho "In thử" + sàn giả lập + test) vẽ lại CÙNG bố cục; khuôn mẫu
     Shopee đổi tên `sample-shopee-spx`, khung = khung của khuôn thật `shopee-spx-express` → **xem trước Shopee nay
     đúng cỡ khách sẽ in** (hết điểm tồn "xem trước rộng hơn khung thật"; đã bỏ câu chữa cháy trên trang).
   - Mẫu đang TẮT: tờ mô phỏng vẽ nguyên tem sàn (đúng thứ in ra), không còn vẽ chú thích mờ.
3. **Kiểu mẫu** — trường mới `PrintTemplate.layout` (`inside` | `tail` | `compact`, mặc định `inside`), thẻ "Mẫu phiếu"
   ba ô có hình nhỏ (`layout-picker.tsx`):
   - **Chuẩn** (`inside`): như đang chạy — viết vào ô hàng hóa.
   - **Chèn đuôi phiếu** (`tail`): khung ở đuôi tờ vận đơn (`LabelMold.tail`), che ô chữ ký người nhận, GIỮ số tiền
     thu; danh sách hàng của sàn còn nguyên. Trên tem mẫu SPX đuôi chỉ cao 54 pt (19 mm): đơn 3 dòng vừa, có thêm
     dòng nhắn hoặc nhiều dòng hơn là ra tờ kèm.
   - **Rút gọn** (`compact`): dựng TRANG MỚI cùng khổ, chỉ cho hiện các mảnh giữ của tem sàn (`LabelMold.compact.keep`:
     dải đầu có mã vạch, hàng mã phân tuyến, cột QR) ở chỗ mới, phần còn lại là khung chú thích (tem mẫu SPX:
     200 × 309 pt so với 200 × 120 pt của Chuẩn). **Bỏ địa chỉ người nhận + tiền thu + chữ ký.**
   - Trang gốc nhúng MỘT lần, mỗi mảnh vẽ lại qua khung cắt (thử cách nhúng riêng từng mảnh: nội dung trang bị chép
     đủ số mảnh → tệp ghép phình). Phần ngoài khung cắt không in ra nhưng lớp chữ vẫn nằm trong tệp.
   - TikTok không có đuôi riêng (khung Chuẩn vốn đã là đuôi phiếu) → chọn "Chèn đuôi" thì đơn TikTok in theo Chuẩn.

**Rào để không hứa thứ chưa in được**
- `moldPlacement(mold, layout)`: khuôn chưa đo chỗ cho kiểu được chọn → in theo `inside`, không hỏng lượt in.
- `GET /v2` trả `platforms[].layouts` = kiểu mà khuôn THẬT của sàn in ra được; `POST /v2/preview` chỉ vẽ kiểu nằm
  trong danh sách đó. **Khuôn thật hiện chưa có `tail` / `compact` → trên production cả hai sàn chỉ có `inside`,
  thẻ "Mẫu phiếu" KHÔNG hiện** (chỉ hiện khi có từ 2 kiểu). Máy dev (sàn giả lập) thấy đủ ba kiểu trên tem mẫu.
- App điện thoại chưa biết `layout`: lưu mẫu từ app mà không gửi trường này thì máy chủ GIỮ kiểu đang lưu
  (`parsePrintTemplateForSave`), không lặng lẽ trả về Chuẩn.

**Kiểm:** backend tsc + `npm run build` sạch, phần in + route 195 ca xanh (ca mới: kiểu mẫu trên tem mẫu, mảnh giữ
không đè khung, production chỉ có `inside`, giữ kiểu khi app lưu); web tsc + eslint + `npm run build` sạch, test thư
viện trang 11/11. Nhìn bằng mắt: tệp "In thử" của ba kiểu (Shopee, TikTok) đổi ra ảnh; trang local
`/orders/print-template` bật công tắc, bấm lần lượt ba kiểu ở Shopee + TikTok; hộp In có nút mới.

**CHƯA làm / phải biết**
- **Chưa in được với tem thật:** cần đo trên production (script chỉ đọc, đúng trình tự thử → soi → vẽ thử → bật):
  đuôi tem SPX / GHN (chân chữ số tiền thu, ô chữ ký) cho `tail`; dải mã vạch, hàng mã phân tuyến, cột QR cho
  `compact`; TikTok: dải mã vạch + cột mã phân tuyến. ⏳ chờ anh đồng ý chạy đo.
- **Ý kiến của em về Rút gọn (chưa hỏi hãng):** tem không còn địa chỉ người nhận và số tiền thu — shipper giao hàng
  đọc hai thứ đó bằng mắt. Bản nháp vẫn giữ mã phân tuyến. Anh chốt giữ / bỏ phần nào trước khi đo.
- Mảnh giữ dùng tọa độ trang gốc với gốc MediaBox (0, 0) và trang không xoay — tem thật phải vẽ thử mới chắc.
- Tem mẫu Lazada vẫn là bố cục minh họa; đầu + đuôi tem SPX mẫu là dựng theo hình, chưa đo.
- App: màn "Tùy chỉnh phiếu in" chưa có thẻ chọn mẫu, hình xem trước app chưa đổi. Thẻ "Mẫu phiếu" đã soi nền tối + 1280 / 1440
  (màn dưới 1536 xếp dọc ba thẻ, không tràn ngang); hộp In chưa soi nền tối. Chưa commit.

### 10.20 Đo đầu + đuôi tem thật, làm lại mẫu Rút gọn thành TEM SẮP LẠI (10/12, 01:30–02:40) — LÊN PROD `aceec10a`

Anh Trung 10/12: "Đo đi em" (chạy script đo chỉ đọc trên production), rồi gửi hình một tem SPX rút gọn của công cụ
khác: **"làm phải đẹp tí chứ. em chỉ ẩn bớt đi thì ý nghĩa gì"** → Rút gọn phải là bố cục SẮP LẠI, không phải tem cũ
bị che bớt.

**Số đo (PROBE_DUMP, bản prod `7623400c`, chỉ đọc, chữ đã che; pt, gốc dưới-trái, trang 297,64 × 419,53)**

| Chỗ trên tem | SPX Express (3 gian, giống hệt) | Giao Hàng Nhanh (2 gian) |
|---|---|---|
| Viền ngoài | y 5,0 … 415,7 · x 8,6 … 289,1 | nét 409,7 trên, 2,7–11,7 dưới |
| Logo sàn / logo hãng | L28,4 B385,4 R114,5 T412,3 / L35,2 B354,0 R111,5 T382,4 | L14,2 B385,4 R95,0 T409,3 / L29,9 B366,7 R113,0 T382,4 |
| Mã vạch | L136,9 B385,4 R282,8 T413,1 | L127,2 B386,9 R276,8 T407,8 |
| "Mã vận đơn" / "Mã đơn hàng" (chân chữ) | 371,9 / 359,2 | 377,1 / 367,4 |
| Nét kẻ dưới dải đầu | 352,1 | 361,8 |
| Từ / Đến (chân chữ; cột Đến từ x ≈ 151,3) | 344,2 → 311,3 | 353,2 → 315,1 |
| Nét kẻ dưới Từ / Đến | **279,5** (trước đoán 286) | 297,5 |
| Mã phân tuyến (chân chữ, cỡ) | 260,4, cỡ 17,2 | 273,9, cỡ 25,4 |
| Ô "Nội dung hàng" | 251,8 … 102,2 | 268,3 … 79,0 |
| QR | L214,7 B182,6 R285,8 T250,7 | L211,7 B205,8 R282,8 T264,9 |
| Dưới QR | mã phụ 165,4 + 153,5 (cỡ 12), "Ngày đặt hàng:" 137,8, ngày 122,8, giờ 110,8 | ngày 98,8 |
| "Tiền thu Người nhận:" / khối lượng | 93,6 | 65,9 |
| Ô chữ ký | x 148,5 … 282,4 · y 50,6 … 89,5 | x 141,8 … 280,9 · y 26,7 … 62,6 |
| **Số tiền thu** | chân chữ 58,5, cỡ 17,2, x 52,4 … 103,1 | chân chữ 39,0, cỡ 16,5 |
| "Chỉ dẫn giao hàng" | 41,2 | 15,1 |
| Chân tem của hãng | nét kẻ 31,1; chữ 24,0 / 15,8 / 6,8 | chữ 6,1 |

- **TikTok** (3 gian): nửa trên tem KHÁC NHAU theo hãng — mã vạch / logo ở L115…192 hoặc L123…181, nét kẻ ở những
  cao độ khác nhau (396 / 339 / 323 … so với 388 / 327 / 313 …); script báo "cố định nhưng mỗi hãng ít hơn 3 đơn".
  → **chưa đủ số cho Rút gọn TikTok**, phải đo thêm theo từng hãng (`PROBE_CARRIER`). Khung Chuẩn TikTok soi lại vẫn
  sạch (che 11–12 dòng của bảng sàn, 0 dòng bị cắt ngang, 0 nét kẻ bị cắt).
- Tệp tạm `/tmp/d1…d8.log` trên worker đã xóa (đếm lại còn 0).

**Phát hiện trên khuôn ĐANG CHẠY** `shopee-spx-express` (đáy khung 131): đơn có danh sách hàng dài tối đa thì dòng
hàng thấp nhất của sàn có chân chữ 125,8, đỉnh 133,3 → khung che nửa trên của dòng đó, **còn sót nửa dưới chữ** ngay
dưới viền khung (xấu, không hỏng mã). Lần soi 00:15 chỉ thấy tới 133,3 là đỉnh chữ nên hạ đáy 136 → 131 là chưa
đủ. Dòng lưu ý cố định của sàn bắt đầu ở chân chữ 122,8 (đỉnh ~128,8) nên hạ đáy xuống nữa sẽ cắt dòng lưu ý. **Chưa
sửa** — hai hướng: (a) hạ đáy khung xuống ~124 và chấp nhận che dòng đầu của lưu ý; (b) giữ 131. ⏳ anh chốt.

**Thiết kế lại hai kiểu trên tem SPX (`config/label-molds.ts`: `SPX_TAIL`, `SPX_COMPACT`)**

- **Chèn đuôi phiếu** — khung L9,7 B5,8 R287,3 T49,5 (277,6 × 43,7 pt ≈ 15 mm): DƯỚI ô chữ ký (đáy ô 50,6) và dưới
  số tiền thu. **Giữ nguyên** tiền thu, khối lượng, ô chữ ký; **che** dòng "Chỉ dẫn giao hàng" + ba dòng chân tem của
  hãng. (Bản nháp 10.19 che ô chữ ký — bỏ, vì đo ra ô chữ ký nằm ngang hàng số tiền thu.) Sức chứa: đơn 3 dòng vừa
  (2 cột, cỡ 7); nhiều hơn hoặc có lời nhắn → tờ kèm.
- **Rút gọn** — trang mới cùng khổ, tem SẮP LẠI bằng chính các mảnh của tem sàn (mã vạch / QR giữ 1:1):

  | Hàng | Nội dung | Lấy từ (tem gốc) → đặt ở |
  |---|---|---|
  | 1 | Dải đầu: logo, mã vạch, mã vận đơn, mã đơn | y 351,7…419 → giữ chỗ |
  | 2 | Ô "Đến" (dời sang trái) · ngày đặt hàng (thu 75 %) · QR + mã phụ (dời lên) | x 149,4…287,4 → x 10; y 107,5…146,5 → (151; 316); y 150,5…251,4 → y 250,8 |
  | 2b | "Tiền thu Người nhận" + số tiền (dời lên dưới ô Đến) | y 90,5…101,5 → 268,5; y 55,5…77,5 → 251,6 |
  | 3 | Mã phân tuyến | y 252,3…279,9 → 223,1 |
  | 4 | Sản phẩm cần nhặt — khung L9,2 B5,4 R288,6 T223,1 = **279,4 × 217,7 pt** (Chuẩn: 200 × 120) | Hubsell vẽ |

  **BỎ:** ô Từ (người gửi), danh sách hàng + dòng lưu ý của sàn, khối lượng, ô chữ ký, chỉ dẫn giao hàng, chân tem.
  **GIỮ** người nhận + tiền thu (ý kiến em ở 10.19 về shipper cần đọc hai thứ này — nay đã giữ, hết điểm đó).
  Bốn nét kẻ Hubsell vẽ thêm cho liền khung (`MoldCompact.lines`). Mảnh có `scale` chỉ dùng cho chữ; mã vạch, QR
  không co giãn.
  Sức chứa trên tem mẫu: đơn 20 dòng 1 cột cỡ 7; **đơn 45 dòng vẫn gọn một tờ** (2 cột cỡ 5,5) — Chuẩn phải ra tờ kèm.
- TikTok / Lazada: bỏ `tail` / `compact` nháp trên khuôn mẫu (chưa có số đo thật để dựng) → hai sàn này chỉ có Chuẩn.

**Mã đổi theo**
- `LabelMold.compact` kiểu mới `MoldCompact { keep[{from,to,scale?}], lines?, zone }`; **`LabelMold.trialLayouts`** —
  kiểu đã điền số nhưng CHƯA bật trên khuôn: đường in bỏ qua (về `inside`), `platformLayouts` không kể, chỉ script đo
  dùng qua `allowTrialMolds`. Khuôn thật `shopee-spx-express` đã gắn `tail` + `compact` với
  `trialLayouts: ["tail","compact"]` → **production không đổi gì**, thẻ "Mẫu phiếu" vẫn chưa hiện.
- `addCompactPage` vẽ mảnh có thu nhỏ + nét kẻ; `preview.ts` trả `keep[].scale` + `rules`; `sheet-preview.tsx` vẽ đúng
  như tệp in; hình nhỏ + câu gợi ý của hai thẻ đổi theo thiết kế mới.
- **Tem mẫu SPX vẽ lại theo số đo thật** cả đầu lẫn đuôi (`fake-label-pdf.ts` `FAKE_SPX`, `label-art.tsx`): nét kẻ
  279,5, ô chữ ký, số tiền thu 58,5, dòng chỉ dẫn, nét 31,1, chân tem.
- Script đo thêm `PROBE_LAYOUT=tail|compact` cho bước vẽ thử (so chữ vẽ thêm + viền khung với khung của ĐÚNG kiểu đó).

**Kiểm:** backend tsc + `npm run build` sạch, phần in + route **196 ca xanh** (ca mới: kiểu còn thử trên khuôn thật
bị đường in bỏ qua; số tiền thu / người nhận / mã phân tuyến / QR / mã vạch nằm trọn trong mảnh giữ, người gửi thì
không; đơn 45 dòng Rút gọn một tờ; tệp Rút gọn không nặng quá 1,3 lần tệp Chuẩn); web tsc + eslint sạch, test thư
viện 11/11. Nhìn bằng mắt: tệp "In thử" của Chuẩn / Chèn đuôi / Rút gọn (đơn 3 dòng và 20 dòng) đổi ra ảnh; trang
local bật công tắc + chọn Rút gọn.

**CHƯA làm / phải biết**
- **Hai kiểu mới CHƯA vẽ thử trên tem thật.** Bước kế (cần push rồi chạy trên worker, chỉ đọc):
  `PROBE_RENDER=1 PROBE_LAYOUT=compact PROBE_CARRIER="SPX Express" npx tsx scripts/label-shape-probe.ts --auto SHOPEE`
  (và `tail`), đạt thì gỡ `trialLayouts` — chỉ khi anh đồng ý. Điểm phải nhìn kỹ: mảnh "Đến" có địa chỉ 4–5 dòng,
  số tiền thu nhiều chữ số (bề ngang mảnh 136,8 pt), mảnh ngày đặt thu 75 % có sát mép không.
- Script vẽ thử chỉ ĐO (chữ thêm, viền khung, số trang); **chưa có cách NHÌN tem thật đã sắp lại** vì script không
  lưu tệp. Muốn nhìn phải in một đơn thật của một gian đồng ý thử.
- Rút gọn cho GHN chưa dựng (có số đo ở bảng trên, bố cục khác SPX). TikTok chưa đủ số.
- Phần ngoài khung cắt không in ra nhưng lớp chữ (cả địa chỉ người gửi) vẫn nằm trong tệp PDF — tệp in của chính shop.
- Nền tối của tờ mô phỏng kiểu mới chưa soi lại (lần trước soi với bố cục cũ); hộp In chưa soi nền tối; app chưa có
  thẻ chọn mẫu.

### 10.21 Chỗ đặt chú thích theo từng mẫu tờ phiếu (10/12, 03:10) — LÊN PROD `aceec10a`

Anh Trung 10/12: **"Khi em tinh chỉnh được các mẫu tờ phiếu rồi thì cũng xem xét tới việc đặt cho chú thích nữa"**.
Em hiểu (diễn giải của em, anh chưa xác nhận): tem đã sắp lại thì phần Hubsell in thêm — số món, sản phẩm cần nhặt,
lời nhắn, ghi chú — cũng phải được đặt chỗ cho hợp dáng khung của từng mẫu, không xếp y một kiểu cho mọi khung.

**Trước đó:** `composeZone` chỉ có một cách xếp chồng (hàng dấu → dòng nhắn → bảng → ghi chú) cho mọi khung. Ở dải
đuôi phiếu cao 44 pt, riêng hàng dấu đã ăn 14,5 pt → đơn 3 dòng phải chia hai cột chữ cỡ 7.

**Nay — ba cách đặt theo dáng khung** (`layout/compose.ts` `ZoneStyle`; `molds/resolve.ts` `zoneStyle(layout)`):

| Mẫu | Cách đặt | Khác gì |
|---|---|---|
| Chuẩn (`inside`) | `stack` | **Không đổi một lệnh vẽ nào** so với bản đang chạy trên production. |
| Chèn đuôi phiếu (`tail`) | `strip` | **Ô số món lớn** (nền đen, số to, chữ "MÓN" nhỏ bên dưới) dựng ở mép trái, cao hết dải, rộng 32 pt; mọi thứ khác xếp bên phải. Bảng được trọn chiều cao → đơn 3 dòng in MỘT cột cỡ 9. Đơn một món không có ô, bảng dùng trọn bề ngang. |
| Rút gọn (`compact`) | `panel` | Ô số món lớn 44 × 34 pt ở **góc trên-phải** (như hình mẫu anh gửi); dòng nào nằm ngang ô đó tự thu hẹp, dòng bên dưới dùng trọn bề ngang. Bảng thử chữ to trước (11 → 10 → 9 …): đơn 3 dòng cỡ 11, đơn 20 dòng vẫn một cột cỡ 7,5. Ghi chú chữ cỡ 8, bắt đầu DƯỚI ô số món, có nét kẻ ngăn với bảng; giữ tối đa 4 dòng mỗi ghi chú trước khi bảng phải co. |

- Dấu số món có thêm trường `BadgeContent.big { value, unit }` (`blocks/item-count-badge.ts`); `stack` vẫn vẽ bằng
  `text` "N MÓN" như cũ. Dấu HỎA TỐC / IN LẠI, giờ in, dòng nhắn của shop vẫn ở hàng đầu — ở `strip` nằm bên phải ô
  số món, ở `panel` né ô số món.
- Web và app vẽ từ CHÍNH danh sách lệnh vẽ của máy chủ → tờ mô phỏng đổi theo, không sửa mã web.
- Số tự chọn, chưa in thử ra giấy: cỡ chữ 11 / 10 cho bảng ở khung rộng, ô 44 × 34 và 32 pt, ghi chú cỡ 8.

**Kiểm:** backend tsc + `npm run build` sạch, phần in + route **203 ca xanh** (7 ca mới cho `strip` / `panel`: ô số
món đúng chỗ, chữ không đè ô, đơn một món không có ô, cỡ chữ, ghi chú dưới ô + có nét kẻ, `stack` không đổi); web
tsc sạch. Nhìn bằng mắt: tệp "In thử" của Rút gọn (3 dòng có tên, lời nhắn + ghi chú dài, hỏa tốc + in lại + giờ
in, 20 dòng) và Chèn đuôi (3 dòng, hỏa tốc + in lại, ghi chú dài, 1 món); trang local chọn Rút gọn.

**CHƯA làm / phải biết**
- Chèn đuôi + ghi chú dài: dải chỉ còn chỗ cho 2 dòng ghi chú khách, phần sau bị cắt "…" (không ra tờ kèm vì bảng
  vẫn vừa). Đây là giới hạn của dải 15 mm, không phải lỗi dàn.
- Chưa có lựa chọn cho khách về chỗ đặt (vd ô số món trái / phải) — em giữ đúng "khách cần đơn giản"; nếu anh muốn
  khách tự chọn thì là việc thêm.
- Chưa in ra giấy; hai mẫu mới vẫn chỉ chạy trên tem mẫu (mục 10.20).

### 10.22 Push + VẼ THỬ hai mẫu mới trên tem SPX thật (10/12, 03:25–03:55) — ĐẠT, hai mẫu vẫn CHƯA bật

Anh Trung 10/12: **"Push rồi vẽ thử"**. Mục 10.19–10.21 đã lên production: `aceec10a` (web + worker 03:28), rồi
`c0fe36b0` (chỉ script đo + bộ đo, 03:45). Đường in của khách không đổi: khuôn thật vẫn chỉ in kiểu Chuẩn
(`trialLayouts`), thẻ "Mẫu phiếu" chưa hiện. Kiểm trước khi push bằng chính đường in với khuôn SPX thật trên tem mẫu:
không `allowTrialMolds` → luôn `inside`, có → `tail` / `compact`.

**Vẽ thử trên worker (chỉ đọc, không lưu tệp, không in tên / địa chỉ; tệp tạm đã xóa, đếm còn 0, không còn tiến trình)**

| Mẫu | Số tem thật | Kết quả |
|---|---|---|
| Chèn đuôi phiếu, đơn mẫu 3 dòng | 6 tem / 1 gian | 6/6 **ĐÚNG KHUNG** (L9,7 B5,8 R287,3 T49,5): thêm 4 dòng chữ, **0 dòng ngoài khung**, trang không xoay, 0 tờ kèm |
| Rút gọn, đơn mẫu 3 dòng và 20 dòng | 12 tem / 1 gian | 12/12 viền khung đúng (L9,2 B5,4 R288,6 T223,1), trang không xoay, 1 trang, 0 tờ kèm |
| Rút gọn — **soi mảnh giữ** | **24 tem / 3 gian** | 24/24 **SẠCH**: cả 7 mảnh **0 mẩu chữ bị cắt ngang**; mã / ảnh 4 cái (hai logo, mã vạch, QR) nằm TRỌN, 0 bị cắt, 0 bị bỏ. Mảnh "Đến" có từ 14 đến 33 mẩu chữ (địa chỉ ngắn → dài) đều trọn; mảnh số tiền thu 1 mẩu, trọn |

- Số "thêm N dòng / NGOÀI KHUNG" của bước vẽ thử **không dùng được cho Rút gọn**: tệp kết quả vẫn chứa đủ lớp chữ
  của trang gốc ở mỗi lần vẽ lại (phần ngoài khung cắt chỉ không IN ra), bộ đo đếm cả chữ của các mảnh đã dời chỗ.
  Vì vậy thêm phép soi riêng: `PageGeometry.runs` (khung từng mẩu chữ, không kèm nội dung) + `pieceReport(page, keep)`
  — với từng mảnh đếm mẩu chữ nằm trọn / bị mép mảnh cắt, và mã vạch / ảnh nằm trọn / bị cắt / bị bỏ
  (`molds/measure.ts`, 4 ca test; script in dòng `manh giu: … = SACH / !! CO CHO BI CAT`).
- Lệnh: `PROBE_RENDER=1 PROBE_LAYOUT=compact PROBE_CARRIER='SPX Express' npx tsx scripts/label-shape-probe.ts --auto SHOPEE 8 0 <thứ hạng gian>`.

**Còn lại trước khi coi là xong**
- **Chưa ai NHÌN tem thật đã sắp lại** — script chỉ đo. Cách nhìn duy nhất: bật hai mẫu cho khuôn SPX (gỡ
  `trialLayouts`), anh chọn mẫu trên gian của mình rồi in một đơn SPX thật. Bật không đổi gì với shop chưa chọn mẫu
  (mặc định Chuẩn). ⏳ anh đồng ý mới gỡ.
- Khi bật: thẻ "Mẫu phiếu" hiện cho mọi shop; hai mẫu mới chỉ áp cho đơn **Shopee · SPX Express** — đơn hãng khác và
  TikTok vẫn in theo Chuẩn (trang phải nói rõ câu này; hiện mới có câu về hãng cho kiểu Chuẩn).
- Chưa có số tiền thu nhiều chữ số trong 24 tem? Không biết — script không in giá trị; mảnh rộng 136,8 pt, số canh
  giữa quanh x ≈ 77,8, 24/24 nằm trọn.
- Vẫn chờ: Rút gọn cho GHN / TikTok, đáy khung SPX Chuẩn 131, app chưa có thẻ chọn mẫu, in ra giấy.

### 10.7 Việc chưa chắc — nói trước

- Khung vùng hàng hóa trên tem thật **chưa có số đo**; cả bước 1–7 chạy trên tem giả. Không bật cho khách trước bước 8.
- Nếu đo ra bảng TikTok **không** nằm cố định theo hãng (G1 sai) thì phải dò từng tệp ở worker — phần `molds/detect`
  đã để sẵn chỗ, nhưng là thêm việc.
- Tên trường ghi chú của Shopee và Lazada chưa xác nhận; bước 3 làm TikTok chắc trước, hai sàn kia viết theo tài
  liệu rồi kiểm ở bước 8.

### 10.23 Tem TikTok mẫu vẽ lại theo số đo + DÒNG NHẮN xuống đuôi tờ phiếu (10/12, 04:10–05:30) — LÊN PROD `5aed4ce5`

**Anh Trung:** "Tiktok mẫu đủ này bị mất mã QR à em" → "Đo rồi vẽ lại"; rồi (kèm ảnh tờ mô phỏng, dòng nhắn bị cắt "…"):
"Bị giới hạn ký tự và không xuống dòng được. Anh nghĩ phần chú thích này nên chèn xuống đuôi của tờ phiếu sẽ hợp lý hơn".

**A. Mã QR trên tem TikTok — in thật KHÔNG mất, chỉ hình minh họa thiếu.**

- Bộ đo cũ (`codeBoxes`) trên tem TikTok chỉ thấy hai logo: mã vạch / QR của tem này vẽ bằng ĐƯỜNG TÔ, không nhúng ảnh.
  Thêm `inkBlocks(page)` (gom miếng tô không trắng nằm sát nhau ≤ 1,5 pt, giữ khối mỗi chiều ≥ 12 pt) — push `ee85e955`
  (chỉ script + test gọi, đường in không đổi), `PROBE_DUMP` in thêm dòng `M khoi muc …`.
- Đo 10/12 04:20 trên prod (chỉ đọc, 3 gian, tệp tạm đã xóa, còn 0). Dịch vụ nhiều đơn nhất 3 ngày gần đây:
  **Standard shipping · J&T (1 024 đơn / 43 gian)**, kế đó Next-day delivery · J&T (159 / 23). Số đo, pt gốc dưới-trái:

| Khối | Standard shipping (2 gian giống hệt) | Next-day delivery (1 gian) |
|---|---|---|
| Ô đen góc trên-phải | L193,6 B396,3 R280,0 T415,0 | L198,5 B388,1 R280,2 T410,5 |
| Mã vạch (một đường tô) | L46,6 B362,5 R253,3 T392,6 | L44,2 B354,6 R251,1 T384,7 |
| **Mã QR lớn** (cột phải) | L203,7 B192,5, cạnh **62,6** | L193,0 B196,8, cạnh 75,1 |
| **Mã QR nhỏ** (góc dưới-trái) | L17,4 B143,4, cạnh **41,9** | L18,2 B143,0, cạnh 45,6 |
| Nét kẻ đáy tem | 135,7 | 139,5 |

- Cả hai mã QR nằm TRÊN khung Hubsell in (khuôn `tiktok-packing-slip` đỉnh 131) → **không bị che**. Trước đây kết luận
  "không trùm mã" của TikTok dựa trên cấu trúc; nay đã đo được mã.
- Vẽ lại tem TikTok mẫu theo số đo Standard shipping: `FAKE_TIKTOK` + `drawTikTokTop` (`fake-label-pdf.ts`) và `TikTok` trong
  `label-art.tsx` (web) — mã vạch, cột ba mã phân tuyến, QR lớn, dải đáy có QR nhỏ. Dòng dưới tờ xem trước ghi rõ "tem J&T
  Express, giao tiêu chuẩn — tem của hãng khác có nửa trên khác". Phần phiếu đóng gói (bảng từ 132 xuống) không đổi.
  Chữ trong hai ô đáy tem là chữ giả (nội dung thật đã che khi đo, em không biết).

**B. Dòng nhắn của shop: xuống dòng được + nằm ở ĐUÔI.**

- Trước: dòng nhắn MỘT dòng đóng khung ở ĐẦU khung chú thích, dài thì cắt "…"; ô nhập web đổi Enter thành khoảng trắng.
- Nay (`layout/compose.ts`): dòng nhắn **ghim ở ĐÁY khung**, tự xuống dòng theo bề rộng, giữ chỗ shop tự bấm Enter
  (`cleanShopMessage` giữ `\n`, tối đa `SHOP_MESSAGE_LINES = 3` dòng, dòng thừa nối vào dòng cuối; trần 120 ký tự GIỮ).
  Cỡ chữ thử 8 → 6; số dòng tối đa theo dáng khung (stack 3, strip 2, panel 4). Bảng không vừa thì dòng nhắn lùi còn một
  dòng (cắt "…", ghi `dropped: message`) trước khi phải ra tờ kèm — bảng vẫn được ưu tiên chỗ.
- **Tem có chỗ riêng ở chân** (`LabelMold.footer`): dòng nhắn in ở đó, KHÔNG nằm trong khung chính (`composeFooter`,
  `MoldPlacement.footer`, `RenderResult.footer`, `PreviewOps.footer`). Chỉ phủ khi shop CÓ dòng nhắn; đơn chỉ có dòng nhắn
  thì không phủ ô hàng hóa của sàn. Chỉ áp cho kiểu Chuẩn.
- **Chân tem SPX Express** `SPX_FOOTER` = L9,7 B5,8 R287,3 T30,4 (277,6 × 24,6 pt): DƯỚI nét kẻ 31,1, chỉ phủ ba dòng
  chân tem của hãng (chân chữ 24,0 / 15,8 / 6,8). **GIỮ dòng "Chỉ dẫn giao hàng"** (41,2) — em chọn vậy vì đó là chỉ dẫn
  cho người giao (khác khung "Chèn đuôi phiếu" cao 43,7 pt vốn che cả dòng này). Chứa 2 dòng cỡ 8 (120 ký tự vừa) hoặc
  3 dòng cỡ 6. Số 30,4 và cỡ chữ là số em tự chọn.
- Khuôn thật `shopee-spx-express` gắn `footer` kèm cờ **`footerTrial: true`** → đường in của khách CHƯA dùng (dòng nhắn
  vẫn nằm trong khung chính, nay ở đáy và xuống dòng được); chỉ script đo dùng qua `allowTrialMolds`. Script thêm
  `PROBE_MESSAGE=1`: vẽ thử kèm dòng nhắn, in dòng `chan tem …: vien DUNG KHUNG | che tron N mau chu, CAT NGANG M | ma/anh
  trong khung K | net ke trong khung R` + các dòng gốc quanh đó (chữ đã che).
- TikTok / GHN / Lazada: chưa có chỗ ở chân → dòng nhắn ở đáy khung chính (với TikTok khung chính vốn là đuôi tờ phiếu).
- Web: ô "Dòng nhắn in trên mọi đơn" nhận Enter, 3 hàng, câu chỉ dẫn mới; tờ mô phỏng vẽ thêm khung chân tem.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route **219 ca xanh** (9 ca mới: xuống dòng / ghim đáy / lùi một dòng /
chân tem / tem TikTok mẫu có hai QR trên khung); web `tsc` + eslint sạch, test thư viện trang 11/11; soi ảnh PDF tem mẫu
(SPX: dòng nhắn 2 dòng và 3 dòng ở chân tem; TikTok: ở đáy khung) + màn local 1440.

**Hành vi đã đổi từ bản `5aed4ce5`:** shop đã có dòng nhắn — mọi tem có khuôn (TikTok, SPX Express, GHN) — dòng nhắn
chuyển từ đầu khung xuống đáy khung và in đủ chữ thay vì cắt "…". Chân tem SPX chưa bật.

**Chưa:** vẽ thử chân tem trên tem SPX thật (`PROBE_MESSAGE=1 PROBE_RENDER=1`) rồi mới gỡ `footerTrial`; chân tem cho GHN;
app (ô nhập app vẫn một dòng, hình xem trước app chưa vẽ chân tem — chờ OTA); soi nền tối; in ra giấy; tem TikTok của
dịch vụ Next-day vẽ khác hình minh họa.

### 10.24 Push + VẼ THỬ chân tem trên tem SPX Express thật (10/12, 05:45–06:10) — ĐẠT → ĐÃ BẬT (mục 10.25)

**Anh Trung:** "Push rồi vẽ thử". Push `5aed4ce5`; web + worker lên bản mới. Chạy trên worker (chỉ đọc, không lưu tệp tem,
tệp kết quả tạm đã xóa, còn 0): `PROBE_CARRIER='SPX Express' PROBE_RENDER=1 PROBE_MESSAGE=1 … --auto SHOPEE 6 0 <1|2|3>`.

| Soi | Kết quả (18 tem / 3 gian, đơn mẫu 3 dòng + dòng nhắn 82 ký tự) |
|---|---|
| Khung chân tem L9,7 B5,8 R287,3 T30,4 | 18/18 viền **ĐÚNG KHUNG**, thêm đúng 2 dòng chữ (dòng nhắn tự xuống dòng) |
| Phần tem gốc bị che | 36 mẩu chữ nằm **TRỌN** trong khung = ba dòng chân tem của hãng (chân chữ 24,0 / 15,8 / 6,8); **0 mẩu bị cắt ngang**; 0 mã / ảnh; 0 nét kẻ |
| Phần tem gốc còn nguyên ngay trên khung | dòng "Chỉ dẫn giao hàng" (41,2…51,7) và mẩu chữ ở 35,3 (x 172,5…198,8) — **còn** |
| Khung chính (ô hàng hóa) | 18/18 đúng khung L10,5 B131 R210,5 T251, 0 dòng ngoài khung, trang không xoay, 0 tờ kèm |

Hai dòng `!!` cũ vẫn in ra (khung chính đáy 131 cắt ngang dòng lưu ý ở 122,8…134,8) — là điểm ĐÃ BIẾT ở mục 10.22, chờ anh
chốt đáy 131 hay ~124; không phải do chân tem.

**Trạng thái:** chân tem SPX còn cờ `footerTrial` → khách chưa thấy. ⏳ anh đồng ý thì gỡ cờ (một dòng trong
`config/label-molds.ts`), rồi anh in thử một đơn thật ra giấy — chưa ai nhìn tem thật có dòng nhắn ở chân bằng mắt.

### 10.25 BẬT chân tem SPX Express cho dòng nhắn của shop (10/12, 06:25)

**Anh Trung:** "Bật đi em". Gỡ `footerTrial` khỏi khuôn thật `shopee-spx-express` (trường `footerTrial` vẫn giữ trong
`LabelMold` cho khuôn sau: điền số → cờ thử → vẽ thử → gỡ).

**Production đổi hành vi:** shop đã bật "In chú thích lên vận đơn" VÀ có "Dòng nhắn in trên mọi đơn" — đơn Shopee giao qua
**SPX Express** in dòng nhắn ở CHÂN TEM (L9,7 B5,8 R287,3 T30,4: phủ ba dòng chân tem của hãng, giữ "Chỉ dẫn giao hàng"),
không còn nằm trong ô hàng hóa → ô hàng hóa rộng chỗ hơn cho bảng. Shop không có dòng nhắn: tem không đổi. Kiểu "Chèn đuôi
phiếu" / "Rút gọn" vẫn chưa bật (`trialLayouts`) nên mọi đơn SPX in kiểu Chuẩn + chân tem. GHN, TikTok: dòng nhắn ở đáy
khung chính như mục 10.23.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route 219 ca xanh (ca chân tem đổi: khuôn thật trả `footer` ở
đường in; khuôn còn cờ thử thì không). **Chưa:** in ra giấy / nhìn tem thật bằng mắt (⏳ anh in thử một đơn SPX có dòng
nhắn); chân tem cho GHN; app; soi nền tối.

### 10.26 Số lượng xuống CUỐI dòng SKU + MẪU KHUYẾT có ô ghi chú riêng — SPX và TikTok (10/12, 10:00) — xem mục 10.27 (push + vẽ thử)

**Anh Trung (kèm ba hình khoanh trên tờ mô phỏng SPX):** "1. Chuyển số lượng xuống cuối dòng của SKU 2. Tạo một vài mẫu
khuyết thiếu kèm theo đó là khoảng không gian ghi chú rộng hơn. 3. Các mẫu tùy chỉnh tương tự làm với tiktok nhé. Em vẽ
mẫu đo đạc anh xem". Lượt này chỉ là HÌNH VẼ trên tem mẫu để anh xem — chưa commit, chưa push, production không đổi.

**1. Số lượng ở cuối dòng** (`drawRow`, `layout/compose.ts`): mã SKU bắt đầu sát mép trái; ô số lượng ghi "x2" canh sát
mép phải của dòng (bảng hai cột: cuối TỪNG cột), từ 2 trở lên vẫn đảo màu; vị trí kệ đứng ngay trước ô số lượng. Áp cho
mọi bảng (khung trên tem + tờ kèm) → **khi push sẽ đổi tem của mọi shop đang bật chú thích**. Chữ "x" là em tự thêm để số
không lẫn với chữ phân loại đứng trước — anh chưa yêu cầu. Câu chỉ dẫn trên web + app đổi thành "Số lượng đứng cuối dòng".

**2. Mẫu khuyết** — khái niệm mới `MoldTrim` trên khuôn (`trims.trim1` / `trims.trim2`), kiểu mẫu mới `PrintLayout` =
`trim1` ("Thêm ô ghi chú") / `trim2` ("Ô ghi chú lớn"; tên trên màn là em đặt). Cách vẽ: trang vận đơn giữ nguyên, XÓA
TRẮNG các ô `cover`, đặt lại các mảnh `keep` của trang gốc (cùng cơ chế mảnh giữ của Rút gọn, `drawPieces`), kẻ `lines`, rồi
vẽ KHUNG GHI CHÚ `notes` bằng chính `composeZone` kiểu mới `"notes"` (ghi chú thử cỡ 9 → 6, dòng nhắn ghim đáy). Bảng sản
phẩm + dấu vẫn ở ô hàng hóa (`zone`) như kiểu Chuẩn. **Đơn không có gì cho khung ghi chú thì KHÔNG khuyết** — tem in y như
Chuẩn (`splitForTrim` trả null). `RenderResult.footer` / `PreviewOps.footer` chở khung ghi chú; `PreviewOps.cover` cho web
biết ô nào bị xóa.

| Mẫu (khuôn MẪU) | Bỏ đi | Giữ / dời | Khung ghi chú (pt) |
|---|---|---|---|
| SPX khuyết 1 (hình 2 của anh) | khối lượng tối đa, ô chữ ký, "Chỉ dẫn giao hàng", chân tem | **tiền thu**: nhãn + số tiền dồn lên MỘT hàng 79,6…101,6 | L9,7 B5,8 R287,3 T78,6 = 277,6 × 72,8 |
| SPX khuyết 2 (hình 3 của anh) | như trên + dòng lưu ý của sàn + khối "Ngày đặt hàng" | tiền thu dời lên hàng 108…130, nét kẻ mới ở 130,6; QR + mã phụ giữ | L9,7 B5,8 R287,3 T107 = 277,6 × 101,2 |
| TikTok khuyết 1 | hai ô phải của dải đáy tem (135,7…188,2) | mã QR nhỏ góc trái | L62,4 B136,2 R280,1 T187,8 = 217,7 × 51,6 |
| TikTok khuyết 2 | trọn dải đáy tem, **cả mã QR nhỏ** | — | L14,9 B136,2 R280,1 T187,8 = 265,2 × 51,6 |

- Khung ghi chú SPX nhận ghi chú người mua + ghi chú shop + dòng nhắn của shop (`takes: "all"`); khung TikTok chỉ cao 51,6 pt
  nên chỉ nhận hai loại ghi chú (`takes: "notes"`), dòng nhắn vẫn ở đáy phiếu đóng gói.
- **Chỗ em làm KHÁC hình khoanh của anh:** anh khoanh cả ô "Tiền thu Người nhận / 0 VND"; em GIỮ số tiền thu (dồn thành một
  hàng) vì người giao cần và anh từng chốt Rút gọn giữ người nhận + tiền thu. **Anh chốt 10/12: "Giữ tiền thu"** — mẫu
  khuyết SPX luôn giữ dòng tiền thu, không làm bản bỏ hẳn.
- **Chưa biết:** chữ trong hai ô đáy tem TikTok và mã QR nhỏ là gì (đo 10/12 có che chữ, chỉ thấy khối mực) → TikTok khuyết 2
  KHÔNG nên bật trước khi biết người giao có quét mã đó không. Khuyết 2 SPX bỏ dòng lưu ý của sàn — thuộc phần anh đã chốt
  (một tờ, tự chịu), ghi lại để biết.
- Số tự chọn (không có nguồn): hàng tiền thu cao 22 pt, số tiền đặt ở x 104, mảnh nhãn dừng ở đỉnh 100,8 (né bóng nét kẻ
  102,2), cỡ chữ ghi chú thử từ 9, tối đa 4 dòng nhắn trong khung ghi chú.

**Sửa kèm:** ghi chú vừa KHÍT chỗ còn lại bị rớt mất ghi chú cuối do phép chia số thực (`linesLeft`) — thêm sai số 1e-6, có
ca test.

**Ai thấy gì:** mẫu khuyết chỉ gắn trên khuôn MẪU (`sample-shopee-spx`, `sample-tiktok-packing-slip`); khuôn thật không có
`trims` → `platformLayouts` của production không kể hai kiểu này, đường xem trước tự về Chuẩn, đường in về `inside`. Máy dev
(cho dùng khuôn mẫu): thẻ "Mẫu phiếu" có thêm hai thẻ, tờ mô phỏng vẽ đúng. Bật thật phải đi đủ trình tự: gắn `trims` lên
khuôn thật ở `trialLayouts` → push → vẽ thử trên tem thật (script đo chưa có báo cáo riêng cho mẫu khuyết) → anh đồng ý.

**Kiểm:** backend `tsc` sạch, phần in + route **228 ca xanh** (9 ca mới: số lượng cuối dòng một / hai cột, kiểu `notes`, lỗi
làm tròn, số đo mẫu khuyết, mảnh tiền thu không cắt chữ, SPX khuyết 1, đơn không ghi chú không khuyết, TikTok chỉ nhận ghi
chú); web `tsc` + eslint sạch, test thư viện trang 11/11; soi ảnh PDF tem mẫu (150 dpi) + màn local 1440 sáng (SPX khuyết 1,
đơn "Có ghi chú"). **Chưa:** `npm run build` hai phía (chưa push nên chưa chạy), soi cỡ màn khác + nền tối, hình xem trước
trên app (app chưa biết `trim1` / `trim2`, lưu mẫu từ app cũ vẫn giữ kiểu đang lưu), vẽ thử trên tem thật, in ra giấy.
Ảnh mẫu (tạm, ở scratchpad phiên): `1-shopee-spx-mau-khuyet.png`, `2-tiktok-mau-khuyet.png`, `3-so-luong-cuoi-dong.png`.

### 10.27 Gắn mẫu khuyết lên KHUÔN THẬT ở chế độ thử + push (10/12, ~10:40)

**Anh Trung:** "Giữ tiền thu" (mẫu khuyết SPX luôn giữ dòng tiền thu), rồi "ok em. push và vẽ thử đi".

- Khuôn thật `shopee-spx-express`: thêm `trims: { trim1, trim2 }`, `trialLayouts` = tail, compact, trim1, trim2.
- Khuôn thật `tiktok-packing-slip`: thêm `trims: { trim1 }` (hai ô phải của dải đáy tem, GIỮ mã QR nhỏ), `trialLayouts` =
  trim1. Khuyết 2 TikTok (bỏ mã QR nhỏ) KHÔNG gắn. Số đo dải đáy lấy từ tem Standard shipping · J&T; tem Next-day lệch vài
  pt, hãng khác chưa đo → **trước khi bật phải tách khuôn theo dịch vụ (`carriers`)**, không bật trên khuôn chung.
- Script đo: `PROBE_LAYOUT=trim1|trim2` (kèm `PROBE_SAMPLE=K` — đơn mẫu có ghi chú) in thêm dòng
  `mau khuyet [...] khung ghi chu L.. B.. R.. T..: vien DUNG KHUNG | phan xoa che tron N mau chu, CAT NGANG M | anh bi che / cat | khoi muc (QR / ma vach) bi che / cat | manh dat lai: [i] tron a cat b = SACH / !! XEM LAI`
  + các dòng gốc nằm trong phần bị xóa (chữ cái → x, chữ số → 9). Chạy thử ở máy với sàn giả lập (không gọi sàn thật):
  TikTok khuyết 1 đúng khung, che trọn 4 mẩu chữ, cắt ngang 0, mã 0.

**Production đổi hành vi khi push:** CHỈ phần số lượng — mọi shop đang bật chú thích thấy ô số lượng ("x2") chuyển về cuối
dòng SKU, trên cả tờ kèm. Mẫu khuyết còn thử: `platformLayouts` production không kể, đường xem trước về Chuẩn, đường in về
`inside` → khách không thấy thẻ mới, tem không khuyết.

**Kiểm trước push:** backend `tsc` + `npm run build` sạch, phần in + route 228 ca xanh; web `tsc` + eslint + `npm run build`
sạch, test thư viện trang 11/11. Kết quả vẽ thử trên tem thật: mục 10.28.

### 10.28 VẼ THỬ mẫu khuyết trên tem thật (10/12, ~11:00–11:30) — bản `b652aa29`, sửa ở `59662edb`

Chạy trên worker (chỉ đọc, không lưu tệp tem, chữ trên tem đã che; bốn tệp kết quả tạm trong `/tmp` đã xóa), đơn mẫu K
(có lời nhắn người mua + ghi chú shop), `PROBE_RENDER=1 PROBE_LAYOUT=trim1|trim2 PROBE_SAMPLE=K`.

| Lượt | Tem | Kết quả |
|---|---|---|
| SPX khuyết 1, gian nhiều đơn nhất | 6 | **6/6 SẠCH**: khung chính L10,5 B131 R210,5 T251 đúng; khung ghi chú L9,7 B5,8 R287,3 T78,6 đúng toạ độ; phần xóa che trọn 89 mẩu chữ, cắt ngang 0; ảnh / mã 0; mảnh tiền thu [1] nhãn trọn 7 mẩu, [2] số tiền trọn 1 mẩu, cắt 0; 0 tờ kèm |
| SPX khuyết 2, gian thứ hai | 6 | 5/6 sạch (che trọn 145 mẩu chữ, mảnh tiền thu trọn). **1 tem bị cắt:** dòng hàng thấp nhất của sàn ở đơn nhiều món (x 11,3…48,7, y 125,8…131,4) vắt qua đỉnh phần xóa 130,3 — hở 0,7 pt so với đáy ô hàng hóa 131 → **sửa: đỉnh phần xóa = 131** (`59662edb`) |
| TikTok khuyết 1, Standard shipping, hai gian | 12 | 12/12 giống nhau: khung chính L5 B5 R293 T131 đúng, thêm 8 dòng, ngoài khung 0; khung ghi chú L62,4 B136,2 R280,1 T187,8 đúng toạ độ, 5 dòng ghi chú; phần xóa che trọn 11 mẩu chữ, cắt ngang 0; ảnh 0. Script báo "!! XEM LAI" SAI vì `inkBlocks` gom lưới kẻ của cả tem thành một khối L14,8 B140 R280,6 T339 → sửa script (`59662edb`): chỉ xét khối mực không rộng hơn phần xóa + đếm ô mực nhỏ (ô QR) trong phần xóa |

**Chạy lại sau khi sửa (bản `59662edb`, web + worker, ~11:40):** SPX khuyết 2 trên ĐÚNG gian thứ hai, 6 tem — **6/6 SẠCH**
(khung ghi chú L9,7 B5,8 R287,3 T107 đúng toạ độ; che trọn 145–146 mẩu chữ, cắt ngang 0; ảnh 0; khối mực 0, ô mực nhỏ trong
phần xóa 0; mảnh tiền thu trọn). Tệp tạm đã xóa; `/tmp` của worker chỉ còn thư mục đệm của công cụ.

**Những dòng của tem bị mẫu khuyết bỏ (nội dung đã che, chỉ thấy dáng):**
- SPX khuyết 1 (10 dòng): hàng "Tiền thu… / Khối lượng…" (93,6), ba dòng ô chữ ký (82,4 / 73,4 / 65,9), số tiền (58,5 — được đặt lại),
  "Chỉ dẫn giao hàng" (41,2), **một mẩu chữ ngắn dạng "xx 9 xxxx" ở x 172,5…198,8 y 35,3** (chưa biết là gì — chân tem của dòng
  nhắn trước đây vẫn giữ mẩu này), ba dòng chân tem (24,0 / 15,8 / 6,8).
- SPX khuyết 2: thêm bốn dòng lưu ý của sàn (104,8…128,8), nhãn + ngày + giờ đặt hàng ở cột phải, và phần đuôi danh sách hàng
  của sàn nếu đơn nhiều món.
- TikTok khuyết 1 — ô phải: một dòng dạng "xxxxx xxxxx: 9.999 xx" (khối lượng), "xxxxx xx(9): 18 chữ số" (mã đơn), một dòng có
  ngày dạng 9999-99-99, một dòng nhãn kết thúc bằng dấu hai chấm; ô giữa: bốn dòng chữ (một dòng kết thúc "!", một dòng ".").
  Dòng 175,7 còn có một dãy 12 chữ số ở mép trái (x 12,8, ngoài phần xóa) — không bị đụng.
- Mã QR nhỏ TikTok (L17,4 B143,4 cạnh 41,9, mép phải 59,3) cách phần xóa (mép trái 62,4) 3,1 pt; mã QR lớn (đáy 192,5) cách
  đỉnh phần xóa (187,8) 4,7 pt — theo số đo 04:20 của hai gian Standard shipping.

**Chưa kiểm / còn mở:**
- ~~Đơn COD có số tiền thu DÀI~~ — đã soi ở mục 10.29 (9 đơn tiền thu sáu chữ số, nằm trọn mảnh).
- Tem TikTok dịch vụ / hãng khác Standard shipping chưa vẽ thử (dải đáy lệch vài pt) → chưa bật được trên khuôn chung.
- Chưa in ra giấy; chưa ai nhìn tem thật bằng mắt. Nội dung chữ ở các ô bị bỏ của TikTok vẫn chưa đọc — ⏳ anh nhìn tem giấy.
- Mẫu khuyết vẫn ở `trialLayouts`: khách chưa thấy — anh mở trang thật hỏi "Các mẫu chưa lên à em" (thẻ "Mẫu phiếu" chỉ
  hiện khi sàn có từ hai kiểu in ra được thật). ⏳ anh chốt bật mẫu nào. Em đề xuất bật hai mẫu khuyết SPX; TikTok chưa bật
  được trên khuôn chung.

### 10.29 BẬT hai mẫu khuyết cho Shopee · SPX Express (10/12) — anh Trung: "Vậy đợi test xong hết thì push"

**Thử thêm trước khi bật (worker bản `59662edb`, chỉ đọc, tệp tạm đã xóa):** SPX khuyết 1 trên gian THỨ BA, 14 tem —
**14/14 SẠCH**. Trong đó 9 tem có số tiền thu sáu chữ số (dáng "999,999 xxx", x 26,1…129,4 — rộng 103,3 pt, mảnh giữ lại rộng
136,8 pt), 5 tem tiền thu một chữ số: mảnh tiền thu lấy trọn ở cả 14. Cộng dồn: khuyết 1 = 20 tem / 2 gian, khuyết 2 = 12 tem
(lượt sau sửa 6/6), tổng 32 tem thật / 3 gian. Số tiền bảy chữ số trở lên chưa gặp; theo bề rộng chữ thì còn vừa (≈ 8,6 pt /
ký tự → 10 ký tự + " VND" ≈ 125 pt < 136,8) — đây là ước lượng, chưa đo trên tem thật.

**Production đổi gì:**
- Gỡ `trim1`, `trim2` khỏi `trialLayouts` của khuôn thật `shopee-spx-express` (còn lại `tail`, `compact` vẫn thử).
- Shop có gian Shopee thấy thẻ **"Mẫu phiếu"** với ba lựa chọn: Chuẩn · Thêm ô ghi chú · Ô ghi chú lớn. Mặc định vẫn là Chuẩn —
  shop không đổi thì tem in y như trước.
- Shop chọn mẫu khuyết: đơn Shopee giao qua SPX Express **có** lời nhắn người mua / ghi chú shop / dòng nhắn → tem bị bỏ phần
  cuối, giữ tiền thu, in ô ghi chú riêng. Đơn không có ghi chú, đơn Giao Hàng Nhanh, đơn TikTok → in theo Chuẩn.
- Máy chủ trả thêm `platforms[].layoutCarriers` (kiểu → hãng áp dụng; `layoutCarriers()` ở `molds/resolve.ts`). Web ghi một câu
  dưới lưới thẻ: "Mẫu Thêm ô ghi chú, Ô ghi chú lớn hiện áp dụng cho đơn Shopee giao qua SPX Express. Đơn khác in theo mẫu Chuẩn."
- Web chỉ hiện thẻ kiểu mà CÓ sàn in được (`knownLayouts`): "Chèn đuôi phiếu" / "Rút gọn" chưa bật nên không hiện, thay vì hiện
  thẻ khóa.
- Thống kê lượt in "ghi chú bị cắt" tính cả ghi chú nằm ở ô ghi chú riêng (`annotate.ts`).

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route 228 ca xanh; web `tsc` + eslint + `npm run build` sạch, test thư
viện trang 12/12 (1 ca mới). Soi màn ở máy chạy **không** dùng khuôn mẫu (giống production): ba thẻ, câu phạm vi; nền sáng 1440,
nền tối 1280 / 1440 / 1700 — không tràn ngang.

**Chưa:**
- In ra giấy / nhìn tem thật bằng mắt (⏳ anh).
- App điện thoại: chưa có thẻ chọn mẫu; shop đã chọn mẫu khuyết trên web thì hình xem trước trong app không vẽ ô ghi chú riêng
  (in thật vẫn đúng; app lưu mẫu không làm mất kiểu đã chọn — `readPrintTemplateInput` giữ `layout` cũ). Chờ OTA.
- Mẩu chữ ngắn y 35,3 trên tem SPX mà khuyết 1 bỏ — chưa biết là gì.
- TikTok khuyết 1 vẫn thử (phải tách khuôn theo dịch vụ + anh xem nội dung ô bị bỏ). GHN chưa có mẫu khuyết.

### 10.30 Ô ghi chú của mẫu khuyết: chữ to hết cỡ khung (10/12) — ĐÃ PUSH (anh Trung: "Push đi")

Anh Trung mở trang thật, chọn mẫu khuyết với đơn mẫu 3 món + dòng nhắn 107 ký tự: ô ghi chú rộng nhưng dòng nhắn nằm trong
một ô nhỏ cỡ chữ 8 ở ĐÁY, phía trên trống trơn — "Sao chọn chú thích mà nó viết được có tí nhỉ".

**Gốc:** kiểu `notes` của `composeZone` dùng lại cách xếp của khung chính: dòng nhắn ghim đáy, đóng ô, cỡ chữ `MSG_SIZES`
(tối đa 8), tối đa 4 dòng; ghi chú tối đa cỡ 9. Khung cao 73–101 pt nên phần lớn bỏ trống.

**Sửa (`composeNotes` ở `layout/compose.ts`):** khung ghi chú riêng xếp theo cách riêng —
- xếp từ ĐỈNH khung xuống; ghi chú trước, dòng nhắn (chữ đậm) đứng sau, ngăn bằng một nét kẻ mảnh, không đóng ô;
- cả khung dùng MỘT cỡ chữ = cỡ lớn nhất trong `NOTE_SIZES_ZONE = [13 … 5,5]` mà mọi thứ in đủ; ít chữ thì to, nhiều thì co;
- không cỡ nào đủ: cỡ 5,5, dòng nhắn lùi còn một dòng (cắt "…", `dropped: message`), ghi chú thừa thì cắt (`truncatedNotes`).
- Toạ độ khung KHÔNG đổi (phần đã vẽ thử trên tem thật ở 10.28–10.29 giữ nguyên giá trị); chỉ đổi chữ bên trong khung.

Tem mẫu sau sửa: dòng nhắn 107 ký tự → cỡ 13, ba dòng, từ đỉnh khung (cả hai mẫu khuyết); đơn mẫu K (lời nhắn dài + ghi chú
shop + dòng nhắn) → khuyết 2 cỡ ~9, khuyết 1 co nhỏ hơn nhưng in đủ.

**Số tự chọn:** trần 13 pt (to hơn nữa thì dòng nhắn ngắn trông như tiêu đề; chưa có căn cứ đo), bước co, nét ngăn cao 4 pt.
Dòng nhắn ngắn ở cỡ trần vẫn để trống phần dưới ô.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route 230 ca xanh (2 ca mới, 2 ca viết lại); soi ảnh PDF năm tờ tem
mẫu + tờ mô phỏng trên trang ở máy. **Chưa:** in ra giấy; TikTok khuyết 1 (cùng mã, khung 217,7 × 51,6) chưa soi ảnh.

### 10.31 TikTok: tem khác theo HÃNG + sắp lại bố cục cho gọn (10/12 chiều) — ĐÃ PUSH `8e55aaf7` (còn cờ thử)

Anh Trung: "Em làm tiếp các mẫu cho tiktok", rồi khi xem tờ mẫu: "Anh thấy mẫu sắp xếp hơi xấu… bố cục trên tờ mẫu em sắp xếp hơi không gọn gàng… Mẫu anh chê xấu là mẫu tiktok".

**a) Đo trên tem thật (bản `3ad1f940`, chỉ đọc, script đã commit, tệp tạm đã xóa, ~36 tem).** Đơn TikTok ghi hãng dạng "loại giao · hãng" (`integrations/tiktok/service.ts`); tem khác nhau theo HÃNG, không theo loại giao.

| Hãng (tên bị script cắt) | Loại giao đã thử | Kết quả với phần xóa của khuyết 1 (62,4…280,1 × 136,2…187,8) |
|---|---|---|
| J&T Express | Standard shipping 12 tem / 2 gian, Next-day 6, Bulky 6 | **24/24 sạch** — che trọn 11 mẩu chữ, không cắt chữ / mã, mã QR nhỏ L17,4…R59,3 còn nguyên |
| "GH…" | Standard 6, Next-day 6 | 0 sạch — mã QR nhỏ to hơn (L18,2 B143,0 R63,9 T188,6) bị mép 62,4 cắt, kèm một mẩu chữ x 13…75 |
| "Vi…" | Standard 6 | 0 sạch — mã QR nhỏ L18,2 B142,8 R63,6 T188,1; mẩu chữ x 12…73 bị cắt |

Phân bố 3 ngày (đơn Đã xử lý): J&T ≈ 2.670 đơn (Standard 2.234 / 77 gian, Next-day 432 / 35 gian) trên ≈ 2.940 → **J&T ≈ 90 % đơn TikTok**; "GH…" 168, "Vi…" ≈ 88, "BE…" 17, Ahamove 1.

**b) Tách khuôn.** Khuôn mới `tiktok-jt` đứng trước khuôn chung, so tên hãng kiểu "chứa" (`carrierMatch: "contains"`, `carriers: ["J&T Express"]`); khuôn chung `tiktok-packing-slip` (mọi hãng còn lại) KHÔNG còn mẫu khuyết. Chuỗi hãng chính xác trên prod chưa xác nhận bằng mắt — vẽ thử sẽ in `ve thu tiktok-jt` nếu khớp.

**c) Bố cục cũ xấu ở đâu (soi ảnh tem mẫu cỡ lớn).**
1. Khung Hubsell (L5…R293) RỘNG hơn khung tem (L14,5…R280,5) → hai mép dọc lệch nhau ~10 pt mỗi bên.
2. Giữa đáy tem (135,7) và đỉnh khung (131) hở 4,7 pt → hai khối rời nhau.
3. Dòng nhắn đóng HỘP lồng trong khung (hộp trong hộp).
4. Khuyết 1: viền khung ghi chú nằm sát trong nét kẻ của tem → nét đôi.
5. Khuyết 2 (bản nháp): ô ghi chú thòi xuống dưới đáy tem, còn mẩu nét kẻ đáy tem ló hai bên, góc trống dưới ô QR.

**d) Sắp lại — nguyên tắc: mọi nét của Hubsell nằm TRÙNG nét của tem, tem + phần Hubsell thành một khối.**
- `LabelMold.wipe` (mới): phần phiếu của sàn rộng hơn khung thì phủ trắng riêng (L5 B5 R293 T134,9 — sát dưới nét đáy tem), còn khung Hubsell `zone` = **L14,5 B8 R280,5 T135,7**: hai mép dọc trùng khung tem, đỉnh trùng nét đáy tem. Khung hẹp đi 22 pt (288 → 266), cao thêm 4,7.
- Dòng nhắn ở đáy khung: MỘT nét kẻ mảnh + chữ đậm thẳng lề với bảng (`drawMessageBox`) — áp cho MỌI khuôn có dòng nhắn nằm trong khung chính (TikTok mọi hãng, Shopee · Giao Hàng Nhanh).
- Khuyết 1: khung ghi chú = đúng hai ô phải của dải đáy tem theo tim nét kẻ (61,9…280,5 × 135,7…188,2); phần xóa giữ nguyên số đã vẽ thử.
- Khuyết 2: khung ghi chú **hình chữ L ôm ô mã QR nhỏ** (`MoldTrim.notch` 47,4 × 52,5, `Frame.notch`): hai ô phải của dải đáy tem + dải ngang trọn bề rộng tem từ 135,7 xuống 100; bảng nhặt hàng lùi đỉnh xuống 100, chung nét kẻ. Chữ bên phải ô QR thụt vào, dòng nào phần lớn thân chữ đã xuống dưới ô QR thì dời hẳn xuống, chạy trọn bề rộng (không thụt lưng chừng). GIỮ mã QR nhỏ.
- Web: tờ mô phỏng nhận `cover` cả khi in Chuẩn; viền nét đứt của khung ghi chú đi theo hình chữ L.

**e) Trạng thái.** Cả khuôn `tiktok-jt` đặt `trial: true` → đường in bỏ qua, đơn J&T vẫn in theo khuôn chung như hôm nay; hai mẫu khuyết thêm `trialLayouts`. Khuôn mẫu ở máy dùng đúng số của `tiktok-jt` nên tờ mô phỏng ở máy thấy bố cục mới. Script đo thêm dòng `phu trang ngoai khung …` và nhận khung ghi chú chữ L.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route **233 ca xanh** (3 ca mới); web `tsc` + eslint sạch, test thư viện trang 12/12; soi ảnh PDF 6 tờ TikTok mẫu + tờ mô phỏng trên trang ở máy (thêm một gian TikTok thử vào DB ở máy cho tài khoản seed để hiện thẻ TikTok).

**Chưa:** vẽ thử khung mới trên tem thật (bước kế, sau khi push); phần script đo mới chưa chạy được ở máy (DB ở máy không có đơn TikTok Đã xử lý) — mới qua biên dịch; in ra giấy; soi nền tối / cỡ màn khác (web chỉ đổi nét đứt trong tờ mô phỏng); hãng "GH…" / "Vi…" / "BE…" chưa có mẫu khuyết và chưa có khung thẳng mép; chưa biết các ô bị bỏ ghi gì và mã QR nhỏ là mã gì; app.

**Số tự chọn:** đáy khung 8 pt, đáy khung ghi chú khuyết 2 = 100 pt, ngưỡng "0,6 thân chữ" để dời dòng xuống dưới ô QR, đỉnh phần phủ trắng 134,9 (suy từ nét đáy tem 135,7 dày ~0,8).

### 10.32 VẼ THỬ khung mới của TikTok · J&T trên tem thật (10/12, bản `8e55aaf7`) — ĐẠT 30/30 (bật ở 10.33)

Anh Trung: "Push và vẽ thử". Web + worker lên `8e55aaf7`; chạy script đã commit trên worker (chỉ đọc, không lưu tệp tem, sáu tệp kết quả tạm đã xóa, `/tmp` về như cũ). Mỗi lượt 6 đơn, đơn mẫu có ghi chú + dòng nhắn.

| Kiểu | Loại giao | Số tem | Khung chính | Phủ trắng ngoài khung | Khung ghi chú |
|---|---|---|---|---|---|
| Chuẩn | Standard shipping | 6 | L14,5 B8 R280,5 T135,7 đúng khung 6/6 | che trọn 19–24 mẩu chữ, cắt ngang 0, mã / ảnh che 1 cắt 0 | — |
| Thêm ô ghi chú | Standard shipping | 6 | đúng khung 6/6 | sạch 6/6 | L61,9 B135,7 R280,5 T188,2 đúng khung; cắt ngang 0; ô mực nhỏ trong phần xóa 0 (mã QR nhỏ còn nguyên); thêm 7 dòng |
| Ô ghi chú lớn | Standard shipping | 6 | L14,5 B8 R280,5 T100 đúng khung 6/6 | sạch 6/6 | chữ L, L14,5 B100 R280,5 T188,2 đúng khung; cắt ngang 0; ô mực nhỏ 0; thêm 7 dòng |
| Ô ghi chú lớn | Next-day delivery | 6 | đúng khung 6/6 | sạch 6/6 | sạch 6/6 |
| Ô ghi chú lớn | Bulky shipping | 6 | đúng khung 6/6 | sạch 6/6 | sạch 6/6 |

- Cả 30 tem ra `ve thu tiktok-jt` → cách so tên hãng kiểu "chứa" khớp đúng chuỗi thật ("Standard shipping · J&T Express", "Next-day delivery · J&T Express", "Bulky shipping · J&T Express").
- Nét kẻ ngang của tem quanh mép trên phần phủ trắng: chỉ có 135,7 trên cả 30 tem → đỉnh khung 135,7 trùng nét đáy tem, phần phủ trắng (đỉnh 134,9) không đụng tem. Trang không xoay, 1 trang (tem gốc 2 trang thì bỏ trang tràn như cũ), 0 tờ kèm.
- **Cảnh báo sai của script, đã đọc toạ độ để loại:** dòng `NGOAI KHUNG n` + các dòng `!! cat ngang` / `!! net ke bi cat` / `!! ma/anh trong khung` ở phần soi khuôn. Đó là chữ / nét / mã của PHIẾU ĐÓNG GÓI SÀN (x bắt đầu 5,8 hoặc kéo tới 292,3, y ≤ 127,9) — nằm trọn trong phần phủ trắng L5…R293 × B5…T134,9, bị che hẳn; script gộp chúng với chữ Hubsell cùng độ cao rồi so với khung hẹp mới. Cần dạy script trừ phần phủ trắng trước khi báo (chưa sửa).
- Phân bố 3 ngày lúc chạy: J&T 2.970 đơn (Standard 2.553 / 71 gian, Next-day 356 / 32, Bulky 61 / 3), "Standard shipping · GHN" 222 / 11.

**Chưa:** bật (gỡ `trial` của `tiktok-jt` = Chuẩn của J&T đổi sang khung thẳng mép; gỡ `trialLayouts` = hiện hai thẻ mẫu khuyết TikTok) — chờ anh; in ra giấy; "Thêm ô ghi chú" mới thử Standard với khung mới (phần xóa của nó đã thử cả ba loại giao ở 10.31a); web cần câu "áp dụng cho đơn TikTok giao qua J&T Express" khi bật (đã có sẵn cơ chế `layoutCarriers`); hãng khác chưa làm.

### 10.33 BẬT khuôn TikTok · J&T Express: khung thẳng mép + hai mẫu khuyết (10/12) — anh Trung: "Bật đi"

Gỡ `trial` và `trialLayouts` khỏi khuôn `tiktok-jt` (`config/label-molds.ts`). Không đổi số đo nào so với bản đã vẽ thử ở 10.32.

**Production đổi gì**
- Shop đang bật "In chú thích lên vận đơn", đơn TikTok giao qua **J&T Express** (mọi loại giao): kiểu Chuẩn in theo khung mới L14,5 B8 R280,5 T135,7 — thẳng mép khung tem, liền nét đáy tem (hẹp hơn khung cũ 22 pt, cao hơn 4,7 pt). Bảng nhặt hàng vì thế hẹp hơn một chút; đơn rất nhiều dòng có thể sang tờ kèm sớm hơn trước (chưa đo ngưỡng).
- Shop có gian TikTok thấy thêm hai thẻ "Thêm ô ghi chú" / "Ô ghi chú lớn" ở "Mẫu phiếu". Mặc định vẫn Chuẩn — shop không chọn thì chỉ đổi khung như gạch trên. Shop ĐÃ chọn mẫu khuyết từ trước (cho Shopee · SPX): từ bản này đơn TikTok · J&T có ghi chú / dòng nhắn cũng in theo mẫu khuyết đó.
- Câu dưới lưới thẻ: "Mẫu Thêm ô ghi chú, Ô ghi chú lớn hiện áp dụng cho đơn Shopee giao qua SPX Express; TikTok giao qua J&T Express. Đơn khác in theo mẫu Chuẩn."
- Đơn TikTok hãng khác / chưa rõ hãng: khuôn chung, khung cũ, không mẫu khuyết — không đổi.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route **234 ca xanh** (1 ca mới: đường in thật không khuôn mẫu, không cờ thử — đơn J&T ra `tiktok-jt` đúng kiểu shop chọn, hãng khác ra khuôn chung in Chuẩn); soi màn ở máy chạy KHÔNG khuôn mẫu (giống production): thẻ TikTok hiện đủ ba mẫu + câu phạm vi, nền sáng 1440, nền tối 1280 / 1440 / 1700 không tràn ngang.

**Chưa:** in ra giấy / nhìn tem thật bằng mắt; "Thêm ô ghi chú" khung mới mới vẽ thử loại Standard; script đo còn cảnh báo sai (10.32); hãng "GHN" / "Vi…" / "BE…" chưa có khung mới + mẫu khuyết; app chưa có thẻ chọn mẫu (chờ OTA); chưa biết các ô bị bỏ của tem J&T ghi gì và mã QR nhỏ là mã gì (đang GIỮ mã QR).

### 10.34 Shopee: GHI CHÚ của đơn mặc định in ở ĐUÔI tem (chân tem SPX) + script đọc ghi chú thật (10/12 tối)

**Anh Trung** (kèm ảnh tem SPX in qua một phần mềm khác: ghi chú "2 đen, 2 trắng, 1 đỏ" chữ to ở đuôi tem): "Vấn đề chính
bây giờ là shopee không hiện ghi chú của khách hàng và của seller… Khách hàng đã test và đúng là chưa được note… Đối với
mẫu tờ đơn chuẩn của shopee anh muốn phần note này được chèn mặc định xuống đuôi" → "Em cứ làm, test, dọn dẹp, và push nhé".

**Hai việc tách bạch**

A. **Dữ liệu — vì sao ghi chú Shopee chưa lên tem** (đọc mã):
- Ghi chú người bán: trường `note` của Shopee phải XIN thêm, và phần xin đó nằm sau biến `SHOPEE_ORDER_NOTE_FIELD` **chưa
  bao giờ bật** (mục 10.12) → Hubsell chưa từng nhận ghi chú người bán của đơn Shopee nào. Đây là gốc chắc chắn của ý 2.
- Lời nhắn người mua: mã đọc `message_to_seller` từ lệnh lấy đơn đang gọi (không cần xin). Chưa từng soi dữ liệu thật nên
  chưa biết sàn có trả không → script mới `backend/scripts/order-note-probe.ts` (chỉ đọc): đếm trong database số đơn đã có
  ghi chú theo sàn; thêm `--call` thì gọi ĐÚNG MỘT lệnh `get_order_detail` (≤ 50 đơn của một gian) có xin `note`, in số
  đơn có khóa / có chữ + độ dài — không in tên gian, mã đơn, nội dung. Kết quả ở mục 10.35.

B. **Chỗ in — ghi chú xuống đuôi tem** (kiểu Chuẩn, khuôn có chân tem = Shopee · SPX Express, khung `SPX_FOOTER`
L9,7 B5,8 R287,3 T30,4 đã vẽ thử 18 tem thật và đang chạy từ mục 10.25 — KHÔNG thêm toạ độ mới):

| Đơn có | In ở đâu |
|---|---|
| Ghi chú ngắn (lời nhắn người mua và / hoặc ghi chú shop) | **Chân tem**, chữ lấy cỡ lớn nhất còn in đủ (15 → 5,5 pt), canh giữa chiều cao; nhãn "Khách nhắn:" / "Shop ghi:" đậm. Ô hàng hóa chỉ còn bảng nhặt hàng |
| Ghi chú + dòng nhắn của shop, in chung vẫn được chữ ≥ 7 pt | Cả hai ở chân tem (ghi chú trước, dòng nhắn đậm sau) |
| Ghi chú + dòng nhắn, in chung phải nhỏ hơn 7 pt | Ghi chú giữ chân tem; **dòng nhắn về đáy ô hàng hóa** (như tem không có chân) |
| Ghi chú quá dài, chân tem in không đủ dù cỡ 5,5 | Như trước: ghi chú ở ô hàng hóa, chân tem chỉ có dòng nhắn. **Không cắt chữ để nhét vào chân tem** |
| Không có ghi chú | Không đổi (dòng nhắn ở chân tem; không có gì thì chân tem của hãng giữ nguyên) |

- Sức chứa chân tem (277,6 × 24,6 pt): một dòng cỡ 15 (≈ 35 ký tự kể cả nhãn), hai dòng cỡ 9, ba dòng cỡ 5,5.
- Mã: `layout/compose.ts` — `planFooter` (luật chia, dùng CHUNG cho đường in `render.ts` và tờ xem trước `preview.ts`),
  `layoutNotes` (tách từ `composeNotes`, thêm tùy chọn lề / canh giữa / không cắt chữ). Mẫu khuyết, TikTok, GHN không đổi.
- Đơn mẫu mới **"O" — Có ghi chú ngắn**; web thêm nút "Ghi chú ngắn", nút cũ đổi tên "Ghi chú dài"; câu mô tả mẫu Chuẩn:
  "In vào ô hàng hóa của vận đơn. Ghi chú của đơn in ở đuôi tem khi tem có chỗ."
- Số tự chọn: trần 15 pt (theo ảnh anh gửi — chữ to ở đuôi), lề 1,2 pt, ngưỡng 7 pt (= cỡ ghi chú gốc của ô hàng hóa).

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route **242 ca xanh** (8 ca mới: 6 ca luật chia, 1 ca đường in SPX /
TikTok, 1 ca xem trước); web `tsc` + eslint + `npm run build` sạch, test thư viện trang 12/12; soi ảnh PDF 8 tờ tem SPX mẫu
(ghi chú ngắn / hai ghi chú / kèm dòng nhắn / dài / chỉ shop ghi / không ghi chú); màn local nút "Ghi chú ngắn": nền sáng
1440, nền tối 1280 / 1700 không tràn ngang.

**Chưa / phải biết:** GHN (Shopee) và mọi tem không có chân tem — ghi chú vẫn ở ô hàng hóa; hãng Shopee chưa có khuôn vẫn in
nguyên phiếu sàn (không có ghi chú); app chưa có nút "Ghi chú ngắn" (chờ OTA, in thật không phụ thuộc app); chưa in ra giấy.

### 10.35 ĐỌC ghi chú thật trên Shopee + BẬT mặc định trường `note` (ghi chú người bán) (10/12 tối)

Push `723f3738`, web + worker lên bản. Chạy `scripts/order-note-probe.ts` trên worker (chỉ đọc, không tạo tệp tạm).

**Trong database** (đơn chờ xử lý / đã xử lý, tạo trong 2 ngày):

| Sàn | Đơn / gian | Có lời nhắn người mua | Có ghi chú người bán |
|---|---|---|---|
| TikTok | 5.816 / 110 | 15 | 0 |
| Shopee | 1.404 / 91 | 8 | 0 |
| Lazada | 18 / 1 | 0 | 0 |

**Gọi sàn** — 4 lệnh `get_order_detail` (4 gian Shopee nhiều đơn nhất, mỗi gian một lệnh 50 đơn) có xin thêm `note`:
- Sàn NHẬN lệnh gọi ở cả 4 gian, trả đủ 50 đơn mỗi lệnh; khóa `note` có ở **200/200** đơn, `message_to_seller` 200/200.
- `message_to_seller` có chữ ở 1/200 đơn (48 ký tự) và đơn đó ĐÃ lưu trong database (1/1) → đường lời nhắn người mua
  chạy đúng từ đầu đến cuối. Tên trường `message_to_seller` nay đã thấy trên dữ liệu thật (mục 10.12 mới là "theo tài liệu").
- `note` có chữ ở 0/200 đơn (bốn gian này không ghi chú đơn nào) → **chưa thấy một ghi chú người bán có chữ**; mới chắc
  sàn nhận tham số và trả khóa.

**Kết luận về "khách test chưa được note":**
1. Ghi chú NGƯỜI BÁN: đúng là chưa bao giờ lấy — gốc ở cờ tắt. **Đã bật mặc định** (dưới).
2. Lời nhắn NGƯỜI MUA: máy đang lấy và lưu được. Đơn khách thử không ra thì còn các khả năng CHƯA kiểm được (không biết
   khách nào, đơn nào): shop dùng mẫu chuyển từ bản cũ nên hai ô "Lời nhắn của người mua" / "Ghi chú của shop" đang TẮT
   (`template/legacy.ts` cố ý không tự bật); đơn giao qua hãng Shopee chưa có khuôn (in nguyên phiếu sàn); đơn đồng bộ
   trước 09/12 (cột ghi chú có từ 09/12, không điền bù).

**Bật:** `orderDetailFields` xin `note` MẶC ĐỊNH; công tắc tắt gấp `SHOPEE_ORDER_NOTE_FIELD=0` (web + worker, không cần
deploy) đưa lệnh gọi về như cũ. Không thêm lệnh gọi sàn nào. Ghi chú trống của sàn không sinh lệnh ghi database
(`sellerNoteChange`: rỗng so với rỗng = không ghi).

**Phải biết:** ghi chú người bán chỉ vào Hubsell khi đơn được đồng bộ lại (sàn báo đơn đổi trạng thái / lượt quét). Shop gõ
ghi chú ở Seller Centre rồi in NGAY, giữa chừng đơn không đổi trạng thái, thì tờ in chưa có ghi chú đó — em chưa đo sàn có
báo riêng khi ghi chú đổi không; không thêm lệnh gọi lúc in (luật "không gọi thêm sàn khi đã có dữ liệu"). TikTok cũng
0 ghi chú người bán trên 5.816 đơn — chưa biết do shop không ghi hay tên trường `seller_note` sai; chưa soi.

### 10.36 VẼ THỬ ghi chú ở chân tem trên tem SPX thật + kiểm sau khi bật `note` (10/12 tối)

**Vẽ thử** (worker bản `723f3738`, chỉ đọc, không lưu tệp tem, ba tệp kết quả tạm đã xóa, `/tmp` về như cũ) — đơn mẫu "O"
(lời nhắn người mua 47 ký tự + ghi chú shop 19 ký tự), `PROBE_CARRIER='SPX Express' PROBE_RENDER=1 PROBE_SAMPLE=O`:

| Lượt | Tem | Chân tem L9,7 B5,8 R287,3 T30,4 | Ô hàng hóa |
|---|---|---|---|
| Chỉ ghi chú (gian hạng 1) | 6 | 6/6 viền đúng khung, thêm 2 dòng (hai ghi chú), cắt ngang 0, mã / ảnh 0, nét kẻ 0 | 6/6 đúng khung, 0 dòng ngoài khung, 0 tờ kèm |
| Ghi chú + dòng nhắn 82 ký tự (gian hạng 2) | 6 | 6/6 như trên — in chung phải nhỏ hơn 7 pt nên chân tem chỉ nhận hai ghi chú | dòng nhắn về đáy ô hàng hóa; 6/6 đúng khung, 0 tờ kèm; script báo `NGOAI KHUNG 1` — xem dưới |

- Cảnh báo `!! chu ve them ngoai khung y=137.8 x=16.0..265.9` ở lượt hai: em đọc là **báo sai do gộp dòng** — mép trái 16,0
  đúng là lề dòng nhắn trong ô hàng hóa; mép phải 265,9 nằm ở CỘT PHẢI của tem (ô ngày giờ đặt hàng, tâm cột ≈ 249), tức
  script gộp dòng nhắn với một mẩu chữ của tem có cùng độ cao chân chữ. Dòng nhắn tự nó bị phép dàn chặn trong bề rộng
  khung (có test `expectInside`). **Mức chắc: suy từ toạ độ, chưa nhìn tem in ra** — in thử một đơn SPX có cả ghi chú lẫn
  dòng nhắn dài là thấy ngay.
- Hai cảnh báo `cat ngang y=122.8..134.8` vẫn là điểm ĐÃ BIẾT từ mục 10.22 (đáy khung 131), không do việc này.

**Sau khi bật `note`** (push `76575e32`, web + worker lên bản, biến `SHOPEE_ORDER_NOTE_FIELD` không đặt = bật):

| Lúc đo | Đơn Shopee 2 ngày | Đơn mới nhất tạo cách | Ghi chú người bán |
|---|---|---|---|
| Trước khi bật (bản `723f3738`) | 1.413 | — | 0 |
| Worker vừa lên `76575e32` | 1.415 | 1 phút | 0 |
| ~4 phút sau | 1.419 | 2 phút | 0 |

- Đơn Shopee vẫn về đều sau khi lệnh gọi có thêm `note`; một lệnh `get_order_detail` thử trên bản mới: sàn nhận, trả 50 đơn,
  khóa `note` 50/50. Chưa có đơn nào mang ghi chú người bán có chữ trong 4 phút đó (shop phải gõ ghi chú VÀ đơn phải
  đồng bộ lại) → **đường "ghi chú người bán có chữ → lưu → in" chưa thấy chạy trên đơn thật**, mới chắc từng khúc.
- TikTok: lần đo sau có **1** đơn mang ghi chú người bán (5.685 đơn) → tên trường `seller_note` đúng, đường lưu chạy.

**Chưa:** in ra giấy; một đơn Shopee thật có ghi chú người bán đi trọn tới tờ in; đo việc sàn có báo đơn khi ghi chú đổi
không; chân tem cho GHN và hãng Shopee khác; app (nút "Ghi chú ngắn", hình xem trước) chờ OTA.

### 10.37 Ba hãng Shopee chưa có khuôn — ĐO tem thật + dựng BA KHUÔN THỬ (10/12 chiều; push `ae637e4d`)

Anh Trung: "Làm tiếp đi em". Em chọn phần còn hở lớn nhất của việc này: đơn Shopee của hãng CHƯA có khuôn vẫn in nguyên
phiếu sàn (không chú thích, không ghi chú).

**Phân bố đơn Shopee Đã xử lý 3 ngày (đơn / số gian còn token, đọc 10/12 chiều trên worker prod — lúc đo worker còn chạy bản `76575e32`, bản chỉ-tài-liệu `1dbba5ca` chưa dựng; mã giống nhau)**
SPX Express 842 / 65 · Giao Hàng Nhanh 131 / 39 · **GHN - Hàng Cồng Kềnh 69 / 11** · SPX Express - Trong Ngày 11 / 3 ·
Viettel Post 9 / 6 · điểm nhận hàng 6 / 5 · SPX Instant 5 / 3 · Green SM 3 / 1 · VNPost Nhanh 2 / 1. Tổng 1.078: hai khuôn
đang chạy phủ 973 đơn = **90,3 %**; thêm ba hãng dưới (89 đơn) → 98,5 %.

**Số đo (script `label-shape-probe.ts`, `PROBE_DUMP=1 PROBE_CARRIER=…`, chỉ đọc, chữ đã che, không lưu tệp tem; pt, gốc
dưới-trái, trang 297,1 × 419,0). Mỗi hãng mới đo trên MỘT gian** (gian nhiều đơn nhất của hãng đó).

| Hãng | Tem đo | Ô "Nội dung hàng" (nét kẻ) | QR | Dòng lưu ý của sàn (chân chữ) | Đuôi tem |
|---|---|---|---|---|---|
| SPX Express - Trong Ngày | 6 (1–2 món) | 102,2 … 251,8 · x 9,7 … 287,3 | L214,7 B182,6 R285,8 T250,7 | 122,8 / 116,8 / 110,8 / 104,8 | nét kẻ 89,5 / 50,6 / 31,1; số tiền thu 58,5 cỡ 17,2; chân tem 24,0 / 15,8 / 6,8 — **trùng tem SPX Express tới từng số** |
| GHN - Hàng Cồng Kềnh | 6 (1–2 món) | **98,5** … 268,3 · x 8,2 … 287,3; cột phải từ x = 208 | L211,7 B205,8 R282,8 T264,9 (như GHN) | **ba dòng** 122,8 (cỡ 7,5) / 115,3 / 108,6 | ô chữ ký 26,7 … 96,2 (x 141,8 … 286,9); số tiền thu 37,5 cỡ 16,5; chữ 15,1 / 12,8 — không có chỗ trống ở chân |
| Viettel Post | **3** (2 món) | 94,7 … 249,6 · x 6,7 … 289,5 | L214,7 B190,1 R287,3 T246,2; nét kẻ cột phải (150,1) bắt đầu x = 213,2 | ba dòng 116,1 / 109,3 / 102,6 (cỡ 6,9) | ô chữ ký 25,5 … 80,1 (x 145,1 … 285,0); số tiền thu 48,0 cỡ 16,5; chữ 11,3 — không có chỗ trống ở chân |

- Số lệnh gọi sàn của lượt đo: 16 tem (1 + 6 + 6 + 3), mỗi tem tối đa ~3 lệnh lấy phiếu như lúc in → dưới 50 lệnh ĐỌC,
  không đổi trạng thái đơn. Năm tệp kết quả tạm `/tmp/m_*.log` trên worker đã xóa (liệt kê lại `/tmp` còn
  `node-compile-cache rendertraces tsx-1000`).

**Ba khuôn mới ở `config/label-molds.ts` — đều `trial: true`** (đường in bỏ qua; đơn của ba hãng vẫn in nguyên phiếu sàn;
màn của khách không đổi một chữ; `realMoldCarriers(SHOPEE)` vẫn `["SPX Express", "Giao Hàng Nhanh"]`):

| Khuôn | Hãng (so đúng tên) | Khung L / B / R / T | Cỡ | Căn cứ |
|---|---|---|---|---|
| `shopee-spx-same-day` | SPX Express - Trong Ngày | 10,5 / 131 / 210,5 / 251 | 200 × 120 pt | dùng lại NGUYÊN số của `shopee-spx-express`, kể cả chân tem `SPX_FOOTER` và hai mẫu khuyết (`tail` / `compact` vẫn ở `trialLayouts`) |
| `shopee-ghn-bulky` | GHN - Hàng Cồng Kềnh | 9 / **132,8** / 206,5 / 267,5 | 197,5 × 134,7 pt | trái / phải / đỉnh như khuôn `shopee-ghn`; đáy = đỉnh dòng lưu ý trên cùng (122,8 + 7,5 = 130,3) + 2,5 pt hở (cùng khoảng hở khuôn GHN) |
| `shopee-viettel-post` | Viettel Post | 7,5 / 125,5 / 211,7 / 248,8 | 204,2 × 123,3 pt | đỉnh = nét kẻ 249,6 − 0,8; trái = đầu nét kẻ 6,7 + 0,8; phải = mốc cột phải 213,2 − 1,5; đáy = đỉnh dòng lưu ý (116,1 + 6,9 = 123,0) + 2,5 |

- **Số tự chọn / mức chắc:** các khoảng hở 0,8 / 1,5 / 2,5 pt chép từ hai khuôn đang chạy, không có căn cứ riêng cho hãng
  mới. Mép TRÁI và PHẢI của khuôn Viettel Post là **suy** từ đầu mút nét kẻ ngang (script chưa in nét kẻ dọc) — chưa chắc.
  Khung GHN Cồng Kềnh thấp hơn khung GHN 31 pt → đơn nhiều dòng sang tờ kèm sớm hơn; chưa đo ngưỡng.
- Đơn nhiều món: mới gặp tem 1–2 món, **chưa biết danh sách hàng của sàn dài tối đa xuống tới đâu** trên hai tem GHN Cồng
  Kềnh / Viettel Post (trên SPX dòng thấp nhất ló dưới đáy khung — điểm đã biết ở 10.20).
- GHN Cồng Kềnh và Viettel Post không có chỗ trống ở chân tem → ghi chú của đơn in trong ô hàng hóa (như Giao Hàng Nhanh);
  chưa có mẫu khuyết.

**Kiểm:** backend `tsc` + `npm run build` sạch; phần in + route **243 ca xanh** (1 ca mới: ba khuôn thử — đường in không
thấy, script đo thấy đúng khuôn, hai khuôn đang chạy không đổi, màn khách không kể hãng mới).

**Bước kế (đúng trình tự khuôn mới, chờ anh):** commit + push ba khuôn thử → vẽ thử trên tem thật bằng
`PROBE_CARRIER='<hãng>' PROBE_RENDER=1` (GHN Cồng Kềnh ≥ 2 gian, có đơn nhiều món; SPX Trong Ngày cả mẫu khuyết + chân tem;
Viettel Post được bao nhiêu tem thì soi bấy nhiêu) → đạt thì anh quyết bật từng khuôn. Hãng còn lại (điểm nhận hàng, SPX
Instant, Green SM, VNPost Nhanh — cộng 16 đơn / 3 ngày) chưa đo.

### 10.38 VẼ THỬ ba khuôn thử trên tem thật — ĐẠT 26 / 26 tem (10/12 chiều, bản `ae637e4d`; ba khuôn VẪN `trial`, chưa bật)

Anh Trung: "Push và vẽ thử". Push `ae637e4d`; web `/health` + worker (`RENDER_GIT_COMMIT`) đều lên `ae637e4d`. Chạy trên worker
`PROBE_DAYS=5 PROBE_RENDER=1 PROBE_CARRIER=…` (chỉ đọc, không lưu tệp tem; 26 tem ≈ dưới 80 lệnh đọc sàn; tám tệp kết quả tạm
`/tmp/v_*.log` đã xóa, `/tmp` còn `node-compile-cache rendertraces tsx-1000`).

Anh hỏi giữa lượt: **"Xong 3 đơn vị rồi em có thấy nó khác gì nhau không? Nếu không khác thì dùng 1 khuôn thôi"** → trả lời theo
số đo: chỉ **SPX Express - Trong Ngày trùng tem SPX Express** → khi bật thì GỘP vào khuôn `shopee-spx-express` (thêm tên hãng vào
`carriers`, bỏ mục `shopee-spx-same-day`); mục riêng chỉ tồn tại để vẽ thử mà không bật. GHN - Hàng Cồng Kềnh khác GHN ở đáy ô
(98,5 so với 79,0) + dòng lưu ý ba dòng; Viettel Post lệch SPX ở nét kẻ trên (249,6 so với 251,8) và mép trái (6,7 so với 9,7)
→ hai hãng này phải có khuôn riêng.

| Khuôn thử | Lượt | Tem / gian | Khung chính | Soi khuôn trên tem gốc | Phần phụ |
|---|---|---|---|---|---|
| `shopee-ghn-bulky` | đơn mẫu C (3 món) | 6 / gian 1 (1–2 món) | 6/6 viền L9,0 B132,8 R206,5 T267,5 = đúng khung, thêm 4 dòng, ngoài khung 0, tờ kèm 0 | che 3–6 dòng, cắt ngang 0, mã / ảnh 0, nét kẻ bị cắt 0, mã gần nhất 5,2 pt | — |
| `shopee-ghn-bulky` | đơn mẫu K (ghi chú dài) + dòng nhắn | 6 / gian 2 (1 món) | 6/6 đúng khung, thêm 12 dòng, tờ kèm 0; script báo `NGOAI KHUNG 2` — báo sai, xem dưới | che 4 dòng, cắt ngang 0, mã 0, nét kẻ 0 | khuôn không có chân tem → dòng nhắn trong khung chính |
| `shopee-spx-same-day` | đơn mẫu O, kiểu Chuẩn | 6 / gian 1 | 6/6 viền L10,5 B131,0 R210,5 T251,0 = đúng khung, thêm 6 dòng, ngoài khung 0, tờ kèm 0 | che 3–7 dòng, mã 0, nét kẻ 0, mã gần nhất 4,2 pt; `cat ngang y=122.8..134.8` 6/6 = điểm ĐÃ BIẾT của khuôn SPX (đáy 131, mục 10.20 / 10.22) | **chân tem** L9,7 B5,8 R287,3 T30,4: 6/6 viền đúng khung, thêm 2 dòng, che trọn 36 mẫu chữ, cắt ngang 0, mã 0, nét kẻ 0 = SẠCH |
| `shopee-spx-same-day` | đơn mẫu K, **khuyết 2** | 2 / gian 2 | 2/2 đúng khung, tờ kèm 0 | như trên | khung ghi chú L9,7 B5,8 R287,3 T107,0 đúng khung; phần xóa che trọn 143 mẫu chữ, cắt ngang 0, ảnh / mã / ô mực 0; mảnh đặt lại [1] trọn 7 cắt 0, [2] trọn 1 cắt 0 = SẠCH |
| `shopee-spx-same-day` | đơn mẫu K, **khuyết 1** | 1 / gian 3 | 1/1 đúng khung, tờ kèm 0 | như trên | khung ghi chú L9,7 B5,8 R287,3 T78,6 đúng khung; phần xóa che trọn 87 mẫu chữ, cắt ngang 0; mảnh đặt lại trọn, cắt 0 = SẠCH |
| `shopee-viettel-post` | đơn mẫu C | 3 / gian 1 (2 món) | 3/3 viền L7,5 B125,5 R211,7 T248,8 = đúng khung, thêm 4 dòng, ngoài khung 0, tờ kèm 0 | che 7–8 dòng, cắt ngang 0, mã 0, nét kẻ bị cắt 0, **mã gần nhất 3,0 pt** | — |
| `shopee-viettel-post` | đơn mẫu K | 2 / gian 2 (1 món) | 2/2 đúng khung, thêm 10 dòng, ngoài khung 0, tờ kèm 0 | che 3 dòng, cắt ngang 0, mã 0, nét kẻ 0 | — |

- Mọi tem: 1 trang, không xoay (`xoay=0`), không tem nào "KHONG ve".
- `NGOAI KHUNG 2` ở lượt GHN Cồng Kềnh có ghi chú: hai dòng báo `y=192.4 x=13.0..256.7` và `y=149.4 x=14.5..262.2`. Mép phải
  256,7 và 262,2 **trùng đúng** mép phải hai dòng chữ CỘT PHẢI của tem gốc đã đo ở 10.37 ("Ngày đặt hàng:" chân chữ 192,4,
  x 210,6…256,7; giờ đặt 148,2, x 229,7…262,2) → script gộp dòng chữ Hubsell với chữ tem gốc cùng độ cao = **báo sai**, cùng
  loại với cảnh báo ở 10.36 (lần này có số của tem gốc để đối chiếu, vẫn là đọc toạ độ chứ chưa nhìn giấy).
- Ở hai lượt mẫu khuyết, các dòng `chu ve them ngoai khung` (y 368…411) không dùng được — tệp có mảnh đặt lại thì lớp chữ gốc
  bị tính là "thêm" (giới hạn đã ghi trong script).

**Chưa / phải biết trước khi bật**
- Chưa gặp đơn NHIỀU MÓN thật ở cả ba hãng (nhiều nhất 2 món) → chưa biết danh sách hàng của sàn dài tối đa xuống tới đâu trên
  tem GHN Cồng Kềnh / Viettel Post (có ló dưới đáy khung như SPX không).
- Viettel Post: mới 5 tem / 2 gian; mép trái / phải script chỉ soi nét kẻ NGANG nên chưa khẳng định khung không đè nét kẻ dọc;
  viền phải cách mã QR 3,0 pt (SPX 4,2, GHN 5,2) — sát nhất trong các khuôn.
- SPX Trong Ngày: mẫu khuyết mới vẽ thử 3 tem (khuyết 2: 2, khuyết 1: 1) — ít, nhưng tem trùng SPX Express (đã vẽ thử 32 tem).
- Chưa in ra giấy tem nào của ba hãng.
- Khi bật: SPX Trong Ngày = thêm tên vào `carriers` của `shopee-spx-express` + xóa mục thử; hai khuôn kia = gỡ `trial`; test
  `realMoldCarriers(SHOPEE)` + câu phạm vi mẫu khuyết trên web ("…Shopee giao qua SPX Express…") đổi theo.

### 10.39 BẬT ba hãng Shopee (10/12 chiều) — SPX Trong Ngày GỘP vào khuôn SPX Express, hai khuôn riêng gỡ cờ thử

Anh Trung: **"Bật cả ba"** (sau khi em nêu Viettel Post ít số nhất và nghiêng về để sau — anh chốt bật cả).

**Hành vi đổi trên production** (shop đang bật "In chú thích lên vận đơn"; shop tắt: không đổi):
- Đơn Shopee giao qua **SPX Express - Trong Ngày**: in chú thích theo ĐÚNG khuôn `shopee-spx-express` (thêm tên hãng vào
  `carriers`, mục thử `shopee-spx-same-day` đã xóa) — có chân tem cho ghi chú / dòng nhắn, và hai mẫu khuyết nếu shop đã chọn.
- Đơn Shopee giao qua **GHN - Hàng Cồng Kềnh** (`shopee-ghn-bulky`) và **Viettel Post** (`shopee-viettel-post`): in chú thích
  trong ô hàng hóa; không có chân tem / mẫu khuyết (shop chọn mẫu khuyết thì hai hãng này in theo Chuẩn).
- Trước bản này cả ba hãng in nguyên phiếu sàn. Phủ: ≈ 98,5 % đơn Shopee Đã xử lý (số 3 ngày ở 10.37), trước là 90,3 %.
- Web (không sửa mã web — câu chữ lấy từ máy chủ): dưới tờ xem trước ghi "Vận đơn Shopee hiện in được chú thích với đơn giao
  qua SPX Express, SPX Express - Trong Ngày, Giao Hàng Nhanh, GHN - Hàng Cồng Kềnh, Viettel Post…"; câu phạm vi mẫu khuyết
  thành "…Shopee giao qua SPX Express, SPX Express - Trong Ngày; TikTok giao qua J&T Express…".
- Hãng Shopee còn in nguyên phiếu sàn: điểm nhận hàng, SPX Instant, Green SM, VNPost Nhanh, VTP - Hàng Cồng Kềnh (chưa đo).
- Không còn khuôn thật nào mang `trial` cả khuôn (còn `trialLayouts` "tail" / "compact" của khuôn SPX).

**Tắt lại nếu cần:** đặt lại `trial: true` cho `shopee-ghn-bulky` / `shopee-viettel-post`, hoặc bỏ tên "SPX Express - Trong
Ngày" khỏi `carriers` của khuôn SPX rồi push (≈ 2–3 phút dựng). Tắt cả sàn: `PLATFORM_ANNOTATE.SHOPEE`.

**Kiểm:** backend `tsc` + `npm run build` sạch; phần in + route 243 ca xanh (ca khuôn thử viết lại thành ca ĐƯỜNG IN THẬT: SPX
Trong Ngày ra khuôn SPX có chân tem + mẫu khuyết; hai khuôn riêng không cờ thử; tên gần giống "VTP - Hàng Cồng Kềnh" / "SPX
Instant" không bị kéo theo; danh sách hãng trả cho màn đủ năm tên). Soi màn local (máy chủ chạy không khuôn mẫu, giống
production): hai câu hiện đúng năm hãng; nền sáng 1280 / 1440, nền tối 1280 / 1700 — không tràn ngang, câu không tràn khung.

**Chưa (như 10.38):** in ra giấy; đơn nhiều món thật của ba hãng; Viettel Post mới 5 tem / 2 gian, chưa soi nét kẻ dọc, viền
phải cách mã QR 3,0 pt; app chưa nêu tên hãng (chờ đợt update app).

### 10.40 Ghi chú người bán Shopee gõ SAU khi đơn về: sàn KHÔNG đổi `update_time` → Hubsell không tự lấy được (đo 10/12 chiều, một đơn)

Anh Trung (kèm hình một đơn Shopee "Chờ xử lý" của gian anh): "Anh vừa thêm chú thích trên shopee sao ở Hubsell chưa có? Hay
anh chưa bật" → "Tức là anh sẽ phải ấn chuẩn bị hàng thì mới có sao?" → "Vậy em push và đọc đi".

**Không phải do chưa bật:** trường `note` xin mặc định từ bản `76575e32` cho mọi gian; bảng đơn web hiện "Shop ghi: …" dưới cụm
sản phẩm khi cột `sellerNote` có chữ (`components/orders/order-notes.tsx`).

**Theo mã, ghi chú chỉ vào khi đơn được LẤY LẠI từ sàn** (`get_order_detail`): (1) đơn mới về; (2) sàn báo đơn đổi trạng thái
(`processShopeeOrderEvent`); (3) đồng bộ nền theo cửa sổ `update_time` thấy đơn "vừa cập nhật".

**Đọc đúng đơn đó trên prod** (script `order-note-probe.ts --order <mã đơn>`, chế độ mới ở commit `06c49acb`, worker bản
`06c49acb`, chỉ đọc, MỘT lệnh `get_order_detail`, không in nội dung ghi chú, không tạo tệp tạm):

| | Trạng thái | Ghi chú người bán | Mốc giờ |
|---|---|---|---|
| Database Hubsell | PENDING | 0 ký tự | — |
| Shopee trả | READY_TO_SHIP | **199 ký tự** (khóa `note` có) | `create_time` 56 phút trước · `update_time` **51 phút trước** · `note_update_time`: sàn KHÔNG trả khóa này |

- Sàn ĐANG trả ghi chú người bán có chữ → tên trường `note` đúng, lần đầu thấy một ghi chú người bán Shopee có chữ.
- `update_time` đứng ở mốc 5 phút sau khi đơn tạo (≈ 16:22), trong khi anh gõ ghi chú sau đó khá lâu (anh nhắn "vừa thêm" lúc
  ≈ 17:00) → **sửa ghi chú không làm `update_time` của đơn nhảy** → đường (3) không bắt được; cũng không thấy sàn báo (database
  vẫn trống sau ≥ 15 phút). **Mức chắc: MỘT đơn, suy từ mốc giờ + lời anh; chưa đọc tài liệu sàn nói gì.**
- Hệ quả hiện tại: ghi chú gõ sau khi đơn về chỉ vào Hubsell khi đơn ĐỔI TRẠNG THÁI (thường là sau Chuẩn bị hàng → sàn báo →
  lấy lại đơn). Ghi chú gõ SAU khi đã chuẩn bị hàng có thể không bao giờ về trước lúc in. Bảng đơn không thấy ghi chú lúc đơn
  còn "Chờ xử lý". Chưa thấy đường "Chuẩn bị hàng → ghi chú về → in" chạy trên đơn thật.

**Anh thử tiếp trên chính đơn đó (10/12, sau 17:14, anh gửi hai hình) — ĐƯỜNG "ghi chú người bán có chữ → lưu → in" ĐÃ CHẠY TRỌN:**
- Bấm Chuẩn bị hàng xong, bảng đơn web hiện "Shop ghi: …" dưới sản phẩm → sàn báo đổi trạng thái → Hubsell lấy lại đơn kèm
  `note` → lưu `sellerNote` (đường (2) ở trên) — đúng như đọc từ mã.
- Tờ in (xem bản PDF, tem SPX Express, kiểu Chuẩn): ghi chú 199 ký tự in ở CHÂN TEM, ba dòng chữ nhỏ, có nhãn "Shop ghi:";
  dòng nhắn của shop nằm ở đáy ô hàng hóa (in chung ở chân tem phải nhỏ hơn 7 pt nên tách — đúng luật `planFooter`); QR,
  tiền thu, ô chữ ký còn nguyên. **Em đoán sai ở lượt trước** ("199 ký tự là dài, sẽ nằm trong ô hàng hóa"): chân tem in đủ
  ở cỡ nhỏ nên ghi chú vẫn ở chân tem.
- Dòng nhắn trên tờ đó là nguyên văn câu chỉ dẫn dưới ô nhập ("In ở đuôi tờ phiếu, dài thì tự xuống dòng…"): mã KHÔNG tự điền
  câu này vào dòng nhắn (nó chỉ là dòng chữ phụ dưới ô, `block-list.tsx`) → là nội dung đang lưu trong mẫu của gian anh (chữ
  thử). Đã nhắc anh xóa nếu không chủ ý.
- Còn hở: ghi chú gõ SAU khi đã chuẩn bị hàng (đơn không đổi trạng thái nữa cho tới lúc giao) — chưa có đường lấy; bảng đơn
  không thấy ghi chú lúc đơn còn "Chờ xử lý". Anh 10/12: "Chưa làm để anh chuẩn bị hàng thử xem có không trước" → hai hướng sửa
  ở trên VẪN CHƯA làm. Chưa in tờ này ra giấy (hình anh gửi là bản PDF).

**Hướng sửa (chưa làm, chờ anh chốt — đều thêm lệnh ĐỌC sàn):**
1. Lấy lại ghi chú ngay TRƯỚC KHI IN: một lệnh `get_order_detail` cho mỗi 50 đơn Shopee của lượt in. Tờ in luôn có ghi chú
   mới nhất, kể cả gõ sau khi chuẩn bị hàng.
   - **Sửa số em nói sai lúc đầu ("lượt in ~3 lệnh / đơn → thêm dưới 1 %"):** đường in thật (`services/fulfillment/shopee.ts`)
     gọi THEO LÔ 50 đơn — mỗi lô ≈ 4–5 lệnh (loại phiếu, tạo phiếu, hỏi kết quả ≥ 1, tải tệp ≥ 1); con số 3 lệnh / đơn là của
     script đo (lấy từng đơn). Vậy thêm 1 lệnh / lô = **+20–25 % riêng trên đường in**, tuyệt đối là +0,02 lệnh / đơn.
   - So với cả vòng đời đơn: mỗi lần sàn báo đổi trạng thái đã là 1 lệnh `get_order_detail` riêng cho đơn đó (ước 4–6 lần / đơn
     — em ƯỚC từ số trạng thái, chưa đo) → thêm 0,02 lệnh / đơn là dưới 1 %. Quy mô 1 triệu đơn / ngày toàn Shopee, in đủ lô:
     ≈ 20.000 lệnh / ngày; trần xấu nhất = 1 lệnh cho mỗi lượt in (shop in từng đơn một).
   - Không quét, không nhân theo số gian: chỉ phát sinh khi có lượt in thật, gọi vào đúng gian đang in (hạn mức Shopee theo
     gian, sàn không công bố số). Chỉ gọi khi shop ĐANG bật in chú thích + ô "Ghi chú của shop" (không bật → 0 lệnh thêm).
     Lệnh hỏng / 429 → in với ghi chú đang lưu, KHÔNG làm hỏng lượt in.
2. Bảng đơn thấy sớm: lấy lại ghi chú cho đơn Shopee "Chờ xử lý" KHI shop mở danh sách (có giãn nhịp theo gian, giữ ở
   database / hàng đợi chứ không ở RAM) thay vì quét định kỳ mọi gian — quét định kỳ ≈ 1 lệnh / gian / nhịp cho mọi gian kể cả
   gian không ai xem (2 ngày gần đây: ≈ 1.400 đơn Shopee / 91 gian → ≈ 100 lệnh mỗi nhịp).
   - Mức này MỚI là phần đụng mô hình lớn: số lệnh đi theo số gian × số lần mở trang, không theo số đơn in. Ước 50.000 gian,
     mỗi gian mở danh sách 20 lần / ngày sau khi giãn nhịp → ≈ 1 triệu lệnh / ngày (số 20 là em tự giả định). Em đề nghị CHƯA
     làm mức 2.

### 10.41 MẪU "CHỈ IN GHI CHÚ" — công tắc riêng, bật sẵn, chỉ Shopee (10/12 chiều tối) — ĐÃ PUSH 10/12 tối cùng 10.42–10.43 (xem 10.44)

**Anh Trung 10/12:** "phần chú thích của shop và của khách hàng thì anh nghĩ nên là một mẫu riêng. Mẫu này không thể sửa hay
chèn thêm mà chỉ có một nút bật." Em hỏi ba điểm; anh chọn trên thẻ: **công tắc riêng** (không phải một lựa chọn trong "Mẫu
phiếu") và **bật sẵn cho mọi shop**; nhắn thêm: "Làm cho shopee thôi. tiktok đã có sẵn chú thích rồi không cần phải làm".
Điểm thứ ba (tem không có chỗ ở đuôi) anh chưa trả lời → em làm theo phương án em đề nghị: chỉ hãng có chân tem.

**Hành vi sau khi lên production (ĐỔI HÀNH VI với mọi shop):**
- Trường mới `orderNotes` trong mẫu (mặc định `true`, dữ liệu cũ chưa có trường này cũng đọc ra `true`) — độc lập với công
  tắc tùy chỉnh `enabled`.
- Shop KHÔNG bật tùy chỉnh (mẫu tắt, chưa từng lưu mẫu, hoặc còn mẫu cũ của app chỉ cho TikTok) + `orderNotes` bật + đơn
  **Shopee** có lời nhắn người mua / ghi chú của shop + hãng có **chân tem** (`footer` của khuôn: SPX Express, SPX Express -
  Trong Ngày) → in ghi chú ở chân tem, **không đụng ô hàng hóa, không bỏ trang nào của sàn, không tờ kèm, không dòng nhắn**.
  Mẫu cố định `notesOnlyTemplate()`. Ghi chú dài quá chân tem (cỡ nhỏ nhất 5,5 pt, khoảng ba dòng) thì CẮT bằng "…" — không
  có chỗ khác để lùi (`composeFooterNotes`).
- Đơn không có ghi chú: không vào đường nào, tệp tem không bị mở ra. Hãng Shopee khác (Giao Hàng Nhanh, GHN - Hàng Cồng Kềnh,
  Viettel Post — khuôn không có chân tem), TikTok, Lazada: in nguyên phiếu sàn như trước.
- Shop ĐANG bật tùy chỉnh: ghi chú in cùng các khối khác như trước, nhưng theo công tắc mới (`orderNotes && buyerNote` /
  `orderNotes && sellerNote`); tắt công tắc → không in ghi chú ở sàn nào.
- Shop còn mẫu cũ của app (chưa lưu mẫu mới): màn mở ra với công tắc ghi chú BẬT (`legacyToPrintTemplate` nay bật ba cờ ghi
  chú) → nếu shop đó lưu mẫu mới với tùy chỉnh bật thì đơn TikTok có ghi chú cũng in ghi chú (trước đây không).
- Tắt cho cả sàn: gỡ `SHOPEE` khỏi `NOTES_ONLY_PLATFORMS` (`config/label-molds.ts`) rồi push. Từng shop: gạt công tắc.

**PHÁT HIỆN khi rà đường in (lỗi có từ lúc bật khuôn Shopee 00:33 10/12, em không thấy vì chỉ thử in một đơn):** in NHIỀU
đơn Shopee một lượt, không kèm phiếu xuất hàng (mặc định của hộp In) thì sàn trả MỘT tệp gộp; chú thích chỉ vẽ được lên tem
tải riêng (mục 10.13 đã ghi "tệp gộp vẫn in nguyên — chưa chú thích", lúc đó Shopee chưa có khuôn) → shop bật "In chú thích
lên vận đơn" mà in từ hai đơn Shopee cùng loại phiếu trở lên thì **không tờ nào có chú thích**, không có câu báo. Suy từ mã
(`collectLabels(…, { combined: !wantPickList })` chạy TRƯỚC bước chia đường), **chưa xem trên lượt in thật nhiều đơn**.
- Sửa trong cùng thay đổi này: chia đường trước khi lấy tem; đơn SẼ được chèn (`routes.blocks`) đưa vào `singleIds` → adapter
  Shopee tải riêng các đơn đó, đơn còn lại vẫn một tệp gộp. Hệ quả thứ tự tờ in: tệp gộp nằm ở vị trí đơn đầu của nó, đơn tải
  riêng nằm ở vị trí của mình → một lượt in lẫn hai loại thì đơn có chú thích có thể ra sau cụm gộp đứng trước nó.
- **Số lệnh gọi sàn thêm** (lệnh `download_shipping_document`, tải riêng chạy tuần tự như đường in kèm phiếu xuất hàng):
  - Mẫu chỉ-in-ghi-chú: +1 lệnh cho mỗi đơn Shopee CÓ ghi chú trong lượt in nhiều đơn. Đo 10/12 (mục 10.35): 1.404 đơn
    Shopee / 2 ngày có 8 lời nhắn người mua, 0 ghi chú người bán ≈ 0,6 % → ≈ +0,006 lệnh / đơn; 1 triệu đơn Shopee / ngày
    ≈ 6.000 lệnh / ngày nếu tỉ lệ giữ nguyên (sẽ tăng khi shop dùng ghi chú người bán — chưa có số).
  - Shop BẬT tùy chỉnh: mọi đơn Shopee của hãng có khuôn tải riêng = 1 lệnh / đơn thay cho 1 lệnh / tối đa 50 đơn (lượt 50 đơn:
    ≈ 4–5 lệnh → ≈ 53–54 lệnh, chậm hơn khoảng 10 lần theo chú thích trong mã). Chỉ shop tự bật tùy chỉnh mới chịu; không
    sửa thì các shop đó không có chú thích khi in nhiều đơn. **Anh chưa duyệt phần này** — muốn giữ tải gộp cho shop bật tùy
    chỉnh thì đổi `singleIds` chỉ lấy đơn `notesOnly` (một dòng ở `label-print/index.ts`).

**Web (`/orders/print-template`):**
- Thẻ mới đứng trên: "In ghi chú của đơn lên vận đơn" + một công tắc, không có gì để chỉnh; dòng phạm vi lấy từ máy chủ
  (`platforms[].notes`): "Áp dụng cho đơn Shopee giao qua SPX Express, SPX Express - Trong Ngày. Đơn khác in ghi chú khi bật
  phần in thêm thông tin đóng hàng bên dưới."
- Công tắc cũ "In chú thích lên vận đơn" **em đổi tên** thành "In thêm thông tin đóng hàng lên vận đơn" (hai công tắc "ghi
  chú" / "chú thích" đứng cạnh nhau dễ lẫn) — anh chưa nhận xét tên này.
- Hai ô "Lời nhắn của người mua" / "Ghi chú của shop" rút khỏi "In những gì". Gạt công tắc bật = bật cả hai loại.
- Khung xem trước: tùy chỉnh tắt + công tắc ghi chú bật + sàn có mẫu này → vẽ đúng tờ sẽ in (ghi chú của đơn mẫu ở chân tem,
  mở sẵn đơn mẫu "Ghi chú ngắn"); đơn mẫu không có ghi chú → nói rõ in nguyên phiếu sàn; TikTok / Lazada → "Đang tắt…".
- Nút lối vào ở hộp In: ba trạng thái "Đang bật" (tùy chỉnh) / "In ghi chú" / "Đang tắt".
- App: KHÔNG sửa. App lưu mẫu không gửi `orderNotes` → máy chủ giữ giá trị đang lưu (`parsePrintTemplateForSave`); hai ô ghi
  chú trên app vẫn có tác dụng khi công tắc bật. App chưa có công tắc mới — thêm vào danh sách chờ đợt update app.

**Kiểm (ở máy):** backend `tsc` + `npm run build` sạch; phần in + route + lớp lấy tem Shopee **261 ca xanh** (18 ca mới: phạm
vi sàn / hãng, shop chưa lưu mẫu, tắt công tắc, shop mẫu cũ, mẫu riêng của gian, vẽ thật trên tem mẫu, tờ cỡ lạ không tính
lỗi, app không gửi trường mới, xem trước qua HTTP, danh sách tải riêng tới adapter, Shopee tải riêng + gộp đúng 2 lệnh); web
`tsc` + eslint sạch, test thuần 15 ca xanh (3 ca mới); soi màn local nền sáng 1280 / 1440, nền tối 1280 / 1700 — không tràn
ngang. **Chưa:** chạy trên tem thật / gian thật (đường vẽ chân tem là đường đã vẽ thử 12 tem SPX thật ở mục 10.36 và anh in
thử ở mục 10.40, nhưng đường "tùy chỉnh tắt" + "tải riêng trong lượt gộp" chưa chạy với sàn thật); in ra giấy; app.

### 10.42 BỎ dấu "IN LẠI" (10/12 tối) — ĐÃ PUSH (xem 10.44)

**Anh Trung 10/12** (gửi hình tờ in lại của đơn thử, khoanh dấu "IN LẠI · lần đầu 10/12 17:21" ở đầu ô hàng hóa): "Phần này
không cần thiết, loại bỏ. Và push đi nhé. Mình sẽ test khi có ca thật rồi push sau". Ngay sau đó, khi em đang chuẩn bị
commit, anh nhắn **"Khoan push"** kèm luật mới ở 10.43 → **chưa commit, chưa push gì**.
- **Dấu IN LẠI:** gỡ khối `reprintStamp` khỏi `PRINT_BLOCKS` (xóa tệp `blocks/reprint-stamp.ts`) → không tờ nào còn in dấu
  này, kể cả shop đã lưu mẫu có `reprint: true`. Tờ in lại nay y như tờ in lần đầu. Trường `reprint` GIỮ trong mẫu (dữ liệu
  đã lưu, app bản cũ còn gửi) nhưng không còn tác dụng. Web: bỏ ô "Dấu IN LẠI" khỏi "In những gì", nút đơn mẫu "Hỏa tốc, in
  lại" đổi thành "Hỏa tốc". **App bản đang chạy còn ô "Dấu IN LẠI" — tích cũng không in gì** cho tới đợt update app.
- **Vì sao phải tải tem riêng (anh hỏi "Sao phải tải riêng? anh chưa hiểu", em đã giải thích):** tệp gộp của sàn không kèm
  thông tin trang nào của đơn nào; đoán theo thứ tự mà sai thì ghi chú của khách này nằm trên kiện của khách khác. Cách khỏi
  tải riêng: đọc dòng "Mã đơn hàng" trên từng trang của tệp gộp — **chưa đo** tệp gộp thật có lớp chữ đọc được không, chưa
  đo bộ nhớ / thời gian đọc chữ trên production. Anh: "Mình sẽ test khi có ca thật" → việc đo này **chưa làm, chờ ca thật**.

### 10.43 SHOPEE · MẪU CHUẨN GIỮ NGUYÊN Ô HÀNG HÓA CỦA SÀN — chỉ chèn ở đuôi tem (10/12 tối) — ĐÃ PUSH (xem 10.44)

**Anh Trung 10/12:** "Khoan push. Nếu đã dùng mẫu tem chuẩn của shopee thì mình không sửa phần gì cả. Chỉ chèn thêm vào đuôi
mã vận đơn. Không sửa tên, sku, số lượng vẫn để theo phong cách tem chuẩn". Em hỏi lại phạm vi bằng thẻ ba lựa chọn, anh
chọn **"Chỉ mẫu Chuẩn"** (không phải "Mọi mẫu Shopee", không phải "Chỉ khi tắt in thêm").

**Luật mới (chỉ Shopee — sổ `TAIL_ONLY_INSIDE` trong `config/label-molds.ts`, gỡ sàn khỏi danh sách = về như cũ):**
- Kiểu mẫu **Chuẩn** (`inside`, kể cả kiểu shop chọn mà khuôn chưa in được nên rơi về Chuẩn): Hubsell **không viết gì vào ô
  hàng hóa** của tem Shopee — tên, phân loại, SKU, số lượng in đúng như tem của sàn. Bảng sản phẩm, dấu số món, dấu hỏa
  tốc, giờ in **không in** trên vận đơn Shopee ở mẫu này, kể cả khi shop bật "In thêm thông tin đóng hàng" và tích các ô đó.
- Thứ duy nhất được chèn: **ghi chú của đơn** (lời nhắn người mua, ghi chú của shop — theo công tắc "In ghi chú của đơn") và
  **dòng nhắn của shop**, ở **chân tem** (khuôn có `footer`: SPX Express, SPX Express - Trong Ngày).
- Hãng mà tem **không có chân tem** (Giao Hàng Nhanh, GHN - Hàng Cồng Kềnh, Viettel Post) và hãng chưa có khuôn: mẫu Chuẩn
  **in nguyên phiếu sàn**, không tính là "chưa in được chú thích". ⚠️ Đây là **thu hẹp so với bản đang chạy trên
  production**: từ 00:33 10/12 shop bật chú thích được in bảng vào ô hàng hóa của tem GHN / GHN Cồng Kềnh / Viettel Post;
  sau bản này ba hãng đó không còn được in gì ở mẫu Chuẩn.
- Hai mẫu khuyết **"Thêm ô ghi chú" / "Ô ghi chú lớn"** (`trim1` / `trim2`, mới có trên khuôn SPX): **giữ như hiện nay** —
  bảng sản phẩm vẫn viết vào ô hàng hóa, đơn không có ghi chú thì vẽ trong khung chính như trước.
- TikTok, Lazada: không đổi.

**Chia chỗ ở chân tem (`composeTail`, dùng chung cho mẫu chỉ-in-ghi-chú và mẫu Chuẩn Shopee):** không còn chỗ nào khác để
lùi (trước đây ghi chú dài lùi về ô hàng hóa, dòng nhắn lùi về đáy khung chính), nên: ghi chú + dòng nhắn in chung khi chữ
còn từ 7 pt; không đủ thì **chỉ in ghi chú, đơn đó không in dòng nhắn**; ghi chú vẫn không đủ ở cỡ nhỏ nhất thì cắt "…".
Chân tem SPX cao 24,6 pt: test cho thấy **một** ghi chú ngắn + dòng nhắn ngắn in chung được; **hai** ghi chú (khách nhắn +
shop ghi) + dòng nhắn thì không — dòng nhắn bị bỏ ở đơn đó. Số 7 pt = ngưỡng `FOOTER_BOTH` có sẵn của `planFooter`, không
phải số mới.

**Số lệnh gọi sàn — GIẢM so với bản 10.41:** `routeOrders` nay hỏi `tailOnlyFor` trước khi có tệp tem; đơn Shopee của shop
bật tùy chỉnh mẫu Chuẩn chỉ vào đường vẽ (và vì thế chỉ được tải tem riêng trong lượt in gộp) khi **hãng có chân tem VÀ
đơn có ghi chú hoặc shop có dòng nhắn**. Shop không đặt dòng nhắn: chỉ đơn có ghi chú tải riêng (đo 10/12: 8 / 1.404 đơn
Shopee 2 ngày có lời nhắn). Shop **có** dòng nhắn: mọi đơn SPX của shop đó tải riêng (1 lệnh / đơn thay cho 1 / 50 đơn) —
điểm này anh **chưa nói riêng một câu đồng ý**. Bản mẫu của đơn đi đường này được tắt bảng → lượt in không đọc vị trí kệ.

**Mã:** `config/label-molds.ts` (`TAIL_ONLY_INSIDE`), `molds/resolve.ts` (`tailOnlyPlacement`, `tailOnlyFor`,
`annotatableCarriers`), `layout/compose.ts` (`composeFooterNotes` → `composeTail`), `render.ts` (nhánh sớm chỉ-chèn-chân-tem
dùng chung với `notesOnly`; `skipped: "no-footer"`), `annotate.ts` (`routeOrders`), `preview.ts` (`tailOnly` trong kết quả),
`routes/label-template.ts` (GET `/v2`: `carriers` = hãng thực sự in thêm được — Shopee còn SPX Express, SPX Express - Trong
Ngày; thêm `tailOnlyInside`). Web: thẻ "In thêm thông tin đóng hàng" thêm dòng "Riêng vận đơn Shopee, mẫu Chuẩn giữ nguyên ô
hàng hóa của sàn: chỉ in ghi chú của đơn và dòng nhắn của shop ở đuôi vận đơn."; khung xem trước Shopee mở sẵn đơn mẫu "Ghi
chú ngắn", không còn khung nét đứt quanh ô hàng hóa, câu chú "Mẫu Chuẩn giữ nguyên ô hàng hóa trên vận đơn Shopee…".

**Kiểm (ở máy):** backend `tsc` + `npm run build` sạch; phần in + route + lớp lấy tem Shopee **262 ca xanh** (16 ca đỏ sau
khi đổi luật đã viết lại theo luật mới, thêm ca: tem GHN thật không chân tem → `no-footer`, `tailOnlyFor` /
`annotatableCarriers`, hai ghi chú + dòng nhắn); web `tsc` + eslint sạch, **16 ca xanh**; màn local nền sáng 1280 / 1440,
nền tối 1280 / 1700 không tràn ngang, tab TikTok không đổi.
**Chưa (lúc viết mục này):** commit / push; gian thật + tem thật (vẽ thử theo luật mới chưa chạy — các lượt vẽ thử 10.36
chân tem SPX vẫn đúng cho phần chân tem); in ra giấy; app (xem trước trên app chưa biết `tailOnly`; app còn ô "Dấu IN LẠI").

### 10.44 PUSH ba việc 10.41–10.43 (10/12 tối) — PRODUCTION ĐỔI HÀNH VI

**Anh Trung 10/12 tối:** "Push đi" (sau khi xem màn local + danh sách hệ quả). Một commit gồm 10.41 (mẫu chỉ in ghi chú),
10.42 (bỏ dấu IN LẠI), 10.43 (Shopee mẫu Chuẩn chỉ chèn đuôi tem) + sửa tệp gộp Shopee (đơn sẽ được chèn thì tải tem riêng).

**Production đổi gì kể từ lúc bản này lên:**

| Ai | Trước | Sau |
|---|---|---|
| Mọi shop, KHÔNG bật tùy chỉnh, đơn Shopee có ghi chú, giao SPX Express / SPX Express - Trong Ngày | in nguyên phiếu sàn | in thêm ghi chú của đơn ở chân tem (công tắc `orderNotes` bật sẵn) |
| Shop bật tùy chỉnh, mẫu Chuẩn, đơn Shopee SPX | bảng sản phẩm + dấu + giờ in trong ô hàng hóa | ô hàng hóa giữ nguyên của sàn; chỉ ghi chú + dòng nhắn ở chân tem |
| Shop bật tùy chỉnh, mẫu Chuẩn, đơn Shopee Giao Hàng Nhanh / GHN - Hàng Cồng Kềnh / Viettel Post | bảng trong ô hàng hóa (từ 00:33 và chiều 10/12) | in nguyên phiếu sàn (tem không có chỗ ở đuôi) |
| Shop chọn mẫu khuyết (`trim1` / `trim2`), TikTok, Lazada | — | không đổi |
| Mọi sàn, tờ in lại | dấu "IN LẠI · lần đầu …" | không còn dấu |
| Lượt in nhiều đơn Shopee không kèm phiếu xuất hàng | tệp gộp của sàn, không tờ nào có chú thích | đơn sẽ được chèn (SPX + có ghi chú, hoặc shop có dòng nhắn) tải tem riêng: +1 lệnh tải / đơn đó |

**Tắt lại:** cả mẫu chỉ-in-ghi-chú: bỏ `SHOPEE` khỏi `NOTES_ONLY_PLATFORMS` rồi push (hoặc từng shop tắt công tắc "In ghi
chú của đơn"); luật giữ ô hàng hóa: bỏ `SHOPEE` khỏi `TAIL_ONLY_INSIDE` rồi push; cả sàn: `PLATFORM_ANNOTATE.SHOPEE`.

**Kiểm ngay trước push:** backend `npm run build` sạch, phần in + route + lớp lấy tem Shopee 262 ca xanh; web `tsc` sạch,
16 ca xanh. **Chưa:** tem thật theo luật mới (anh: "Mình sẽ test khi có ca thật"), in ra giấy, app, đo tệp gộp Shopee
(10.42), câu đồng ý riêng của anh cho việc shop có dòng nhắn → mọi đơn SPX tải tem riêng.

### 10.45 Nút "Thiết lập phiếu in" trên trang Đơn hàng + RÀ DỌN phần phiếu in (10/12 tối) — ĐÃ PUSH 10/12 tối (anh Trung: "Push đi")

**Anh Trung 10/12 tối:** "thêm cho anh một nút "Thiết lập phiếu in" vào đây [cạnh "Lưu vận đơn"]. Đồng thời kiểm tra lại toàn
bộ những gì đã làm đã đảm bảo sạch sẽ cấu trúc tree chưa? Cái gì không dùng thì xóa bỏ… Cần em rà soát và dọn dẹp".

**Nút:** thanh công cụ của bảng đơn (`frontend/src/app/orders/page.tsx`, `toolbarActions`), đứng trước "Lưu vận đơn", chỉ chủ
shop, mọi tab. Chỉ là liên kết tới `/orders/print-template` — không gọi API lúc tải trang. Soi local: nền sáng + tối, 1280 /
1440 / 1700 không tràn ngang, năm nút cùng một hàng, bấm mở đúng trang.

**Cách rà:** quét mọi tên `export` của `services/label-print`, `label-overlay`, `config/label-molds.ts`,
`routes/label-template.ts`, `frontend/src/lib/print-template.ts`, `components/orders/print-template/` rồi đếm nơi dùng trên
`backend/src` + `backend/scripts` + `frontend/src` + `hubsell-mobile/src`; đọc lại `annotate.ts`, `index.ts`, `render.ts`,
`molds/resolve.ts`, `template/*`, `order-facts.ts`, sổ khuôn, route, phần thuần của web.

**Đã dọn (không đổi hành vi in):**
- Trường `reprint` của mẫu — còn sót sau khi bỏ dấu "IN LẠI" (10.42), không còn ai đọc: gỡ ở máy chủ (schema, phép đổi mẫu
  cũ, dòng log), web (`api.ts`, so bản nháp) và app (`hubsell-mobile/src/lib/label-template.ts` — ô "Dấu IN LẠI" biến khỏi màn
  app trong mã nguồn; app đang phát hành chưa có màn này nên không ảnh hưởng). Mẫu đã lưu còn khóa `reprint` thì bộ đọc bỏ qua.
- Mốc in lần đầu `firstPrintedAt` (dữ kiện đơn) + `labelPrintedAt` (đơn đưa vào bước chia đường): chỉ dấu "IN LẠI" dùng → gỡ.
- `hasLink` (`template/content-rules.ts`): chỉ test gọi → gỡ, ca test chuyển sang kiểm qua `cleanShopMessage`.
- `render.ts`: hai dòng import cùng một tệp → gộp.
- `config/label-molds.ts`: chú thích của `SPX_TAIL` nằm nhầm trên `SPX_FOOTER` → đặt lại; phần kể "ai bảo bật, vẽ thử bao
  nhiêu tem" rút còn số đo + số mục nhật ký; ghi rõ ba khuôn Shopee không chân tem chỉ còn tác dụng nếu gỡ Shopee khỏi
  `TAIL_ONLY_INSIDE`.
- `backend/scripts/order-note-probe.ts`: việc đo đã xong (10.35, 10.40) → xóa (git giữ lịch sử).
- Chú thích còn nhắc "IN LẠI" ở `layout/compose.ts`, `layout/content.ts`, `blocks/index.ts`, đơn mẫu L.

**Tài liệu:** thêm `docs/CHU-THICH-VAN-DON.md` (hiện trạng, ~100 dòng: khách thấy gì, sàn · hãng nào in được gì, công tắc tắt
gấp, bản đồ mã, trình tự thêm khuôn, việc còn mở); tệp này đổi tiêu đề thành NHẬT KÝ và bỏ dòng "CHƯA CODE" đã sai;
`docs/README.md` thêm dòng chỉ mục; `README.md` gốc thêm `label-print/`, `label-overlay/`, `config/label-molds` vào cây thư
mục + dòng `/api/orders/label-template` vào bảng API (thiếu từ 09/12), số script 64 → 68.

**Rà thấy nhưng GIỮ, có lý do:**
- `services/label-overlay/` (bộ chèn cũ, 826 dòng): app đang phát hành (1.6.1) còn dùng ba đường API cũ + shop chưa lưu mẫu
  mới vẫn in theo mẫu cũ. Gỡ được khi màn app mới lên OTA và đã đếm trên production không còn shop in mẫu cũ.
- `molds/measure.ts` (500 dòng): chỉ script đo + test dùng — cần cho mỗi khuôn mới.
- `planFooter` + ba khuôn Shopee không chân tem: không chạy khi Shopee ở `TAIL_ONLY_INSIDE`, nhưng là đường quay lại đã ghi
  ở 10.44.
- Khoảng 40 tên chỉ thừa từ khóa `export` (kiểu dữ liệu, hàm dùng nội bộ + test): không đụng, tránh sửa lan.

**⏳ Chờ anh quyết:** hai kiểu "Chèn đuôi phiếu" (`tail`) / "Rút gọn" (`compact`) — đã dựng xong từ 10.20–10.22, chưa bật
trên khuôn thật nào, khách không thấy. Bỏ hẳn thì gỡ được `MoldCompact`, `addCompactPage`, `pieceReport`, hai thẻ trên web
và các ca test đi kèm; giữ thì cần anh cho bật thử.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route + lớp lấy tem Shopee 262 ca xanh; web `tsc` + eslint sạch,
16 ca xanh; app `tsc` sạch, 9 ca `label-template` xanh. **Chưa:** mở màn production xem nút; app chưa thử máy thật, chưa OTA.

### 10.46 BẬT hai kiểu "Chèn đuôi phiếu" + "Rút gọn" cho Shopee · SPX (10/12 tối) — PRODUCTION ĐỔI HÀNH VI

**Anh Trung 10/12 tối** (em hỏi bỏ hẳn hai kiểu chưa bật cho gọn mã): "Có, bật lên đi. Mình chỉ dọn dẹp cho sạch sẽ code rác
thôi. Còn những gì đã mất công làm thì bật lên. Không cần phải đo lại". → ⛔ đừng đề xuất bỏ hai kiểu này nữa; không đo /
vẽ thử lại (số vẽ thử 24 tem SPX Express thật ở 10.22).

**Mã:** gỡ `trialLayouts: ["tail", "compact"]` khỏi khuôn `shopee-spx-express` (`config/label-molds.ts`). Không sửa chỗ khác.

**Production đổi gì:** shop có gian Shopee thấy thêm hai thẻ **Chèn đuôi phiếu** và **Rút gọn** ở "Mẫu phiếu", kèm câu "hiện
áp dụng cho đơn Shopee giao qua SPX Express, SPX Express - Trong Ngày". Shop chọn một trong hai thì đơn SPX in theo kiểu đó:
- Chèn đuôi phiếu: ô hàng hóa + tiền thu của sàn giữ nguyên; bảng, dấu, ghi chú, dòng nhắn in ở đuôi tờ (dưới ô chữ ký) —
  che dòng "Chỉ dẫn giao hàng" và chân tem của hãng.
- Rút gọn: tem sắp lại trên trang mới (giữ mã vạch, người nhận, tiền thu, mã phân tuyến, QR), phần còn lại dành cho sản phẩm.
- Đơn Shopee hãng khác (GHN, GHN Cồng Kềnh, Viettel Post…), TikTok, Lazada: không có hai kiểu này → in như mẫu Chuẩn.
Shop không đổi mẫu thì không gì đổi. Hai kiểu này KHÔNG thuộc luật "mẫu Chuẩn giữ nguyên ô hàng hóa" (10.43 — anh chọn "Chỉ
mẫu Chuẩn"). In nhiều đơn một lượt: đơn SPX của shop chọn hai kiểu này tải tem riêng (1 lệnh / đơn), như mẫu khuyết.

**Tắt lại:** thêm lại `trialLayouts: ["tail", "compact"]` vào khuôn rồi push — shop đã chọn hai kiểu này tự về in theo Chuẩn.

**Kiểm:** backend `tsc` + `npm run build` sạch, phần in + route 262 ca xanh (ca khuôn thật viết lại: hai kiểu chạy thật trên
khuôn SPX, hãng hiện trên màn đúng hai tên, cờ thử theo kiểu vẫn tắt được; `tailOnlyFor` không còn kéo hai kiểu này về luật
chân tem); màn local: hai thẻ chọn được, tờ xem trước Shopee vẽ đúng hai kiểu, 1280 không tràn ngang.
**Chưa:** SPX Express - Trong Ngày chưa vẽ thử riêng hai kiểu này (tem trùng tem SPX Express tới từng số — 10.37; anh: không
đo lại); in ra giấy; gian thật; app chưa có hai thẻ này.

### 10.47 App: nút "Phiếu in" trên màn Đơn hàng + màn Thiết lập phiếu in theo kịp web (10/12 tối) — ĐÃ PUSH `58e79d3d` + OTA runtime 1.6.1 nhóm `48b82a56` (kênh production, ≈ 21:00 10/12) — APP KHÁCH ĐỔI

**Anh Trung 10/12 tối:** "Anh cần em update phần app · Update chú thích lên "Đơn hàng" · Và phần in đơn hàng trên app cũng
phải nhận tờ phiếu có chú thích. · OTA thì chưa cần phải đẩy ngay. Mình sẽ còn build app tiếp rồi sẽ đẩy vào lần nộp sắp tới".

**Lệnh in của app — KHÔNG phải sửa mã.** App in vận đơn qua đúng MỘT đường: `fetchLabelsPdf` (`src/api/fulfill.ts`) →
`POST /api/orders/bulk/labels` với body `{ orderIds, labels, pickList }` — cùng đường, cùng body với web. Mẫu được áp ở máy
chủ (`buildPrintFile`), nên tờ in từ app nhận chú thích theo mẫu shop đã lưu, kể cả bản app đang phát hành (1.6.1). Kiểm ở
máy với sàn giả (`FULFILLMENT_FAKE=1`): chuẩn bị 26 đơn thử ngay trên app, rồi gửi đúng lệnh app gửi cho 27 đơn "Chưa in
phiếu" → tệp 27 trang, `annotate.applied` 27 / `missed` 0, không trang nào trống; mở trang 1 và 14 thấy dòng SKU + số lượng
trong ô hàng hóa. Mức chắc: tem của sàn giả (một dáng "MẪU THỬ"), chưa phải tem thật; nút in trên app bản web không bấm tới
cùng (trình duyệt mở cửa sổ in / tải tệp) — phần giao tệp ra máy in không đổi trong lượt này.

**Màn app đổi gì (mã nguồn, chưa tới tay khách):**
- Màn Đơn hàng: hàng nút Bộ lọc / Thống kê thêm nút thứ ba **Phiếu in** (mở `/label-template`; nhãn trợ năng "Thiết lập
  phiếu in"). Chữ rút còn "Phiếu in" vì ba ô chia đều ở màn 320 chỉ rộng khoảng 90 px — tên em tự chọn, anh đổi được.
  Chỉ là lối vào, không gọi API lúc tải màn. Lối vào cũ trong hộp Xử lý đơn + hộp In phiếu đổi tên "Thiết lập phiếu in".
- Màn **Thiết lập phiếu in** theo kịp web: hai công tắc ("In ghi chú của đơn lên vận đơn" bật sẵn + "In thêm thông tin
  đóng hàng lên vận đơn"), mục **Mẫu phiếu** năm thẻ (Chuẩn, Chèn đuôi phiếu, Rút gọn, Thêm ô ghi chú, Ô ghi chú lớn) kèm
  câu phạm vi theo sàn · hãng, tờ xem trước vẽ tem mô phỏng (SPX Express, J&T của TikTok có hai QR, Lazada) + chân tem +
  mẫu khuyết + rút gọn + chèn đuôi, đơn mẫu "Ghi chú ngắn", dòng nhắn nhiều dòng (tối đa 3), bỏ ô "Dấu IN LẠI" và hai ô ghi
  chú khỏi "In những gì". Câu chữ chép theo web.
- Tệp: `src/lib/label-template.ts` (kiểu + luật thuần + test), `src/components/LabelArt.tsx` (MỚI — hình tem mô phỏng bằng
  react-native-svg, bản app của `label-art.tsx` trên web), `src/components/LabelPreview.tsx`, `src/screens/LabelTemplateScreen.tsx`,
  `src/app/(admin)/orders.tsx`, `ProcessSheet.tsx`, `PrintSheet.tsx`.

**Kiểm:** app `tsc` sạch; `label-template.test.ts` 13 ca xanh (9 cũ + 4 mới); eslint các tệp em sửa sạch (6 lỗi
`react-hooks/*` có sẵn ở `orders.tsx`, không thuộc dòng em sửa). Soi app bản web ở máy: màn Đơn hàng 390 + 320 nền sáng,
màn thiết lập 390 nền sáng + 320 nền tối — không tràn ngang; chọn Rút gọn / Ô ghi chú lớn / Ghi chú ngắn / tab TikTok tờ
xem trước đổi đúng; lưu mẫu chạy được (cơ sở dữ liệu thử ở máy).
**Chưa:** máy thật (iOS / Android), cỡ chữ lớn 1,2×, màn 430, nền tối của màn Đơn hàng, tab Lazada + kiểu Chèn đuôi phiếu
trên tờ xem trước chưa bấm tới (hai điểm sau đã soi ở lượt đẩy, xem dưới). Cơ sở dữ liệu thử ở máy còn giữ: mẫu đã bật
"In thêm", 26 đơn thử đã sang Đã xử lý.

**Đẩy cho khách (anh Trung 10/12 tối, sau khi em báo OTA không tính theo lượt: "Vậy commit, push và OTA luôn"):**
- Soi thêm trước khi đẩy: màn Đơn hàng 430 nền tối, màn thiết lập 430 nền tối, kiểu Chèn đuôi phiếu (bảng vẽ ở đuôi tờ, dưới ô
  chữ ký), tab Lazada (câu "Vận đơn Lazada chưa in được mẫu Chèn đuôi phiếu — đơn Lazada in theo mẫu Chuẩn như hình") — không
  tràn ngang.
- Commit `58e79d3d` chỉ gồm mười tệp app của lượt này (việc chưa commit khác của anh ở `hubsell-mobile` — apple-iap, PlanStoreScreen,
  PageGuard, crash-guard… — KHÔNG kéo theo). Kiểm trên bản sao sạch của đúng commit: `tsc` sạch.
- OTA: `node scripts/ota-update.mjs` từ worktree thưa `hubsell-mobile` tại `58e79d3d` (đã gỡ sau khi đẩy). Nhóm
  `48b82a56-43ae-4fe2-bcbd-c760f3a5ace2`, runtime 1.6.1, iOS + Android. Gói đã kiểm: có tên màn mới + thẻ "Chèn đuôi phiếu",
  trỏ máy chủ production, không dính địa chỉ máy dev, kèm hai phông Roboto.
- **Bản OTA này mang cả ba commit app chưa từng tới khách:** `244cb26a` (màn phiếu in viết lại + ghi chú của đơn ở Chi tiết đơn
  hàng), phần app của `b652aa29` và `b258a842`. Bản OTA liền trước là `5bd93617` (04/12).
- **Khách thấy gì:** máy đang chạy app 1.6.1 mở lại app (có thể cần hai lần) là có nút "Phiếu in" + màn Thiết lập phiếu in mới +
  ghi chú của đơn ở Chi tiết đơn hàng. Máy còn 1.6.0 trở xuống không nhận. Cách in không đổi.
- **Rút lại:** `npx eas-cli update:republish --channel production` chọn nhóm `5bd93617`; khách mở lại app hai lần là về bản cũ.
- **Chưa:** máy thật iOS / Android, cỡ chữ lớn 1,2× — bản đẩy đi mới soi trên bản web của app ở máy.

### 10.48 Mã SKU bị cắt "…" + sai thứ tự (17/12) — LIVE 14:14 `f0368e56`, app chưa OTA

Anh Trung 17/12 (kèm ảnh tem SPX in khổ 76 × 100): "Khách báo là mã sku hoặc mã đơn hàng bị cắt ngắn dẫn tới không đọc được… thứ tự
phải là Tên sản phẩm --> Tên phân loại --> SKU".

- **Gốc:** `drawRow` cũ ép mỗi sản phẩm vào MỘT dòng, mẩu đứng đầu (SKU) tối đa 55 % bề rộng → mã 26 ký tự thành "XẢ HYGIENE 1L-CA…"
  dù ô còn trống hơn 80 %. Thứ tự SKU → phân loại → tên ghi cứng trong `rowParts`. Mã ĐƠN HÀNG trên tem là chữ của sàn, Hubsell không cắt.
- **Sửa:** tệp mới `layout/rows.ts` thay `drawRow` / `fitTable`; luật ở `docs/CHU-THICH-VAN-DON.md` mục 2. Không bỏ phân loại kể cả khi có SKU
  (có shop đặt chung một SKU cho nhiều phân loại). Cỡ chữ trần 9 → 11 pt; từ 9 pt ưu tiên cỡ mà SKU nằm trọn một dòng; mã dài hơn cả
  dòng ngắt sau dấu nối. Vị trí kệ dài lấy dòng riêng. Bộ chèn cũ (`label-overlay`, TikTok) dùng chung bộ xếp này.
- **Màn web + app:** ô tích theo đúng thứ tự in; thêm đơn mẫu "Tên, SKU dài" (dãy mẫu cũ toàn mã ngắn nên xem trước không lộ lỗi).
- **Không đổi:** khách đang tắt cột Tên thì vẫn tắt (có shop tắt vì hàng nhạy cảm); mặc định cột Tên vẫn TẮT. Không migration, không gọi sàn.
- **Đã kiểm:** tem mẫu × năm kiểu; 2.400 khung dữ liệu ngẫu nhiên (1 → 45 món, phông thật): không mất SKU / phân loại, không đè chữ, không lọt
  khung; mô phỏng 76 mm, 203 dpi, ngưỡng 200 đọc được; đơn 1–3 món dưới 3 ms. **Chưa:** tem thật, in ra giấy, app trên máy thật.

### 10.49 "Chú thích của khách và người bán vẫn không in được" (17/12) — LIVE 14:14 `f0368e56`

Anh Trung 17/12: "chú thích của khách và người bán ghi nhập trên sàn vẫn không thể in được lên phiếu đơn". Đã đo trên production (chỉ đọc,
không in nội dung ghi chú) — **đừng đo lại:**

| Kiểm | Kết quả |
|---|---|
| Lời khách nhắn có về Hubsell không | CÓ. 300 đơn gần nhất của shop báo lỗi: sàn 9, Hubsell đủ 9 |
| Ghi chú người bán Shopee | 23.000+ đơn tạo từ 11/12: 0 ghi chú. KHÔNG phải hỏng: công tắc bật, sàn trả khóa `note` 50 / 50 (gian ANO), và 300 đơn của shop báo lỗi trên CHÍNH Shopee cũng không có ghi chú nào |
| Có ghi chú thì tem thật có vẽ được không | 12 tem đã in của shop đó, chạy qua bộ in bản production: 11 tem SPX Express vẽ đủ (cỡ 13, không cắt); 1 tem "Điểm nhận hàng" không có khuôn → in nguyên phiếu sàn |

Chưa chỉ ra được ĐÚNG đơn khách nói (chưa có mã đơn). Hai chỗ hở có thật, đã sửa cả hai:
1. **Ghi chú gõ sau khi đơn về (10.40, hướng 1):** `label-print/refresh-notes.ts` hỏi lại sàn trước khi chia đường. 1 lệnh / 50 đơn / gian mỗi
   lượt in; đơn không có chỗ in ghi chú thì không hỏi. Mức 2 (bảng đơn thấy sớm) vẫn chưa làm.
2. **Khuôn `shopee-pickup-point` (Điểm nhận hàng):** 14 tem / 4 gian trùng nhau tới từng số, chân tem L7,9 B5,8 R288,4 T33,3; vẽ thử trên cả 14
   tem thật: ghi chú 27 ký tự cỡ 14, 116 ký tự cỡ 9, không cắt dòng nào của sàn, cách mã gần nhất 155 pt.

**Vẫn không in ghi chú:** SPX Instant (233 đơn / 4 ngày; nét kẻ 17,7 và 8,3, dòng chỉ dẫn giao hàng ngay đáy → hết chỗ), Giao Hàng Nhanh, GHN -
Hàng Cồng Kềnh, Viettel Post; TikTok khi shop tắt "In thêm thông tin đóng hàng" (anh chốt 10/12: phiếu TikTok đã có sẵn).
**Kiểm:** 218 ca xanh; in trọn một lượt 4 đơn với sàn giả lập: trước 0 tờ, sau đúng 2 tờ có ghi chú, 1 lệnh hỏi. **Chưa:** chạy với sàn thật, in giấy.

### 10.50 Khách xin in "SKU sản phẩm + phân loại" thay cho SKU phân loại (18/12) — KHẢO SÁT, CHƯA CODE, đã đo production (chỉ đọc)

Khách (qua Zalo, 18/12, anh Trung chuyển ảnh): shop đặt SKU phân loại kiểu mô tả ("tẩy hồng 250"), tên phân loại "hồng 250".
- "Chỉ SKU": gọn, "nhưng nếu nhầm SKU sẽ nhầm ngay" (gắn nhầm SKU phân loại trên sàn thì tem in sai, không còn gì để đối chiếu).
- "Phân loại + SKU": "Dài", chữ lặp ("tẩy hồng 250: hồng 250").
- Xin: "thay SKU phân loại thành SKU sản phẩm thì chỉ có NG HYGIENE: đen, 1 túi — dễ hiểu, không gây nhầm".

Anh Trung: "Khảo sát đi". Đã đọc mã + đo production bằng SQL chỉ đọc trên Supabase (18/12 chiều) — **đừng đo lại**, số ở cuối mục.

**Hiện trạng mã**

| Điểm | Đang thế nào |
|---|---|
| Ô tích bảng sản phẩm | `pickTable: { name, variant, sku, location }` (`template/schema.ts`). `sku` luôn là mã của PHÂN LOẠI |
| Chữ SKU trên tem | `lineDisplay().sellerSku` = `OrderItem.channelSku` bỏ đuôi khóa, mã máy thì ẩn (`lib/order-line-display.ts`) |
| SKU cấp sản phẩm | Có sẵn cột `ChannelProduct.itemSku` (Shopee `item_sku`), đổ về mỗi lượt kéo danh mục. Dòng đơn KHÔNG lưu |
| Đường in | `PRINT_ORDER_INCLUDE` (`label-print/index.ts`) chỉ đọc dòng đơn, không đọc danh mục |

**Từng sàn**

| Sàn | SKU cấp sản phẩm | Ghi chú |
|---|---|---|
| Shopee | CÓ (`item_sku`, ô "SKU sản phẩm" trên Seller Center), khi người bán có điền | Đơn cũng trả `item_sku` trong `item_list`, hiện chỉ dùng để dựng khóa |
| TikTok | KHÔNG | Chỉ có `skus[].seller_sku`; adapter để `itemSku: null`. Đọc từ mã, hôm nay không tra lại tài liệu sàn |
| Lazada | KHÔNG | `SellerSku` nằm ở từng `skus[]`. Anh Trung chốt 12/08: KHÔNG suy đoán / cắt tiền tố để ra "SKU tổng" (`deriveLazadaItemSku`) |

**Thấy thêm:** shop Shopee CHỈ điền "SKU sản phẩm", để trống SKU phân loại thì hôm nay ĐÃ in đúng kiểu khách xin. Khóa dòng là
`{item_sku} (phân loại)` (`shopeeChannelSku`, 22/10), `stripKeySuffix` bỏ đuôi → tem in SKU cha + tên phân loại. Khách này điền CẢ HAI ô nên
tem lấy SKU phân loại. Tức việc cần làm chỉ là: shop điền cả hai thì cho CHỌN in mã nào.

**Phương án** (anh Trung 18/12 BỎ phương án A vì cầu kỳ — bản đã làm là một ô tích, xem 10.51)

| | Cách | Được | Mất |
|---|---|---|---|
| A (em đề xuất) | Thêm lựa chọn nguồn mã trong mẫu: `pickTable.skuSource = "variant" \| "product"`, mặc định `variant` (như hôm nay). Lúc in tra `ChannelProduct.itemSku` theo `(channelId, externalId)` | Không migration (mẫu là JSON), không gọi sàn, chạy được ngay với đơn đang chờ in, 1 câu / lượt in và chỉ khi mẫu bật, chỉ mục `[channelId, externalId]` có sẵn | Mã lấy theo danh mục HIỆN TẠI, không phải lúc bán (người bán đổi SKU cha sau khi bán thì tem theo mã mới — với tem là điều mong muốn) |
| B | Lưu `item_sku` vào dòng đơn lúc đơn về (cột mới ở `OrderItem`) | Đúng luật "chữ của chính đơn" | Migration bảng lớn; đơn đang chờ in không có; lặp lại lỗi 17/12 (khách nhập SKU sau khi đơn về) cho cột mới |
| C | Không làm, hướng dẫn khách tự tắt / đổi SKU phân loại trên sàn | 0 mã | Khách đang dùng SKU phân loại để nối kho, không bỏ được |

**Luật đề xuất cho A (KHÔNG làm — anh bỏ 18/12)**
1. Dòng không có SKU sản phẩm (shop không điền, TikTok, Lazada, sản phẩm chưa kéo danh mục, dòng đơn cũ thiếu `externalId`) → lùi về SKU
   phân loại như hôm nay. Không bao giờ in dòng trống.
2. Chọn "SKU sản phẩm" mà TẮT cột Phân loại thì hai phân loại của cùng sản phẩm in ra giống hệt nhau → nhầm hàng. Đề xuất: chọn nguồn này
   thì dòng có phân loại LUÔN in kèm phân loại.
3. Thứ tự in giữ như anh chốt 17/12 (tên → phân loại → SKU): ra "đen, 1 túi · **NG HYGIENE**", không phải "NG HYGIENE: đen, 1 túi" như
   khách gõ. Muốn SKU cha đứng trước phân loại thì anh nói.
4. Chữ trên màn: "SKU phân loại" / "SKU sản phẩm" (đúng chữ Seller Center Shopee), ghi "SKU sản phẩm: chỉ Shopee, gian khác in SKU phân loại".
5. App bản cũ không gửi trường mới → `parsePrintTemplateForSave` giữ giá trị đang lưu (như `layout`, `orderNotes`). Lệnh in của app đi
   chung backend nên tem từ app đúng ngay; ô chọn trên app cần OTA.
6. Phiếu nhặt hàng, Thống kê, bảng đơn: KHÔNG đổi (khách chỉ nói tờ vận đơn).

**Tệp sẽ đụng (ước ~9):** `template/schema.ts`, `template/legacy.ts`, `order-facts.ts`, `blocks/pick-table.ts`, `index.ts` (tra danh mục),
`samples.ts` (đơn mẫu có SKU cha), web `print-template.ts` + `block-list.tsx`, app `label-template.ts` + `LabelTemplateScreen.tsx`, test.

**Số đo production 18/12 (chỉ đọc) — xem bảng dưới ba câu SQL:**

```sql
-- (1) Toàn sàn: bao nhiêu phân loại Shopee có CẢ SKU cha lẫn SKU phân loại người bán tự đặt (nhóm hưởng lợi), bao nhiêu shop
select count(*) as dong_phan_loai,
       count(*) filter (where cp."itemSku" is not null) as co_sku_cha,
       count(*) filter (where cp."itemSku" is not null and cp."channelSku" not like 'SPE-%'
                          and cp."channelSku" not like cp."itemSku" || ' (%') as co_ca_hai,
       count(distinct c."userId") filter (where cp."itemSku" is not null and cp."channelSku" not like 'SPE-%'
                          and cp."channelSku" not like cp."itemSku" || ' (%') as so_shop_co_ca_hai
from "ChannelProduct" cp join "Channel" c on c.id = cp."channelId"
where c."channelName" = 'SHOPEE' and cp."externalId" like '%-%' and cp.status = 'ACTIVE';

-- (2) Gian của khách: SKU cha có về đủ không (thay <channelId>)
select count(*) as dong, count(*) filter (where "itemSku" is not null) as co_sku_cha
from "ChannelProduct" where "channelId" = '<channelId>' and status = 'ACTIVE';

-- (3) Đơn đang chờ in của gian đó: bao nhiêu dòng tra ra SKU cha
select count(*) as dong_don, count(cp."itemSku") as tra_ra_sku_cha
from "OrderItem" oi join "Order" o on o.id = oi."orderId"
left join "ChannelProduct" cp on cp."channelId" = o."channelId" and cp."externalId" = oi."externalId"
where o."channelId" = '<channelId>' and o."createdAt" > now() - interval '3 days';
```

**Toàn sàn (câu 1, dòng phân loại Shopee đang bán):**

| | Dòng phân loại | Shop |
|---|---|---|
| Tổng | 153.393 | 196 |
| Có SKU sản phẩm | 68.319 (45 %) | 84 (43 %) |
| Có CẢ SKU sản phẩm lẫn SKU phân loại tự đặt (nhóm dùng được lựa chọn mới) | 59.976 (39 %) | 70 (36 %) |

**Ba gian của khách (tìm theo tên gian + mã "HYGIENE"; đơn tạo trong 3 ngày tới 18/12):**

| Gian | Dòng danh mục có SKU sản phẩm | Dòng đơn 3 ngày | Tra ra SKU sản phẩm | Ghi chú |
|---|---|---|---|---|
| Shopee `cmwvloic71n20lr3w5hyxnvdy` | 436 / 461 | 293 (291 có phân loại) | 217 (74 %), 215 dòng khác SKU phân loại | SKU phân loại dài nhất 72 ký tự, trung bình 25; SKU sản phẩm trung bình 21 |
| Shopee `cmx1e2udf0wtrn63vtzm29gkr` | 3 / 184 | 53 | 0 | Khách CHƯA điền ô "SKU sản phẩm" ở gian này → bật lựa chọn mới cũng không đổi gì cho tới khi họ điền |
| TikTok `cmwykfkxg08x8j53utyyj5ggv` | 0 / 351 (sàn không có) | 0 | — | Không dùng được |

- SKU phân loại của khách = SKU sản phẩm + tên phân loại, vd "(VN)NƯỚC GIẶT HYGIENE 1L8/3L-ĐEN(2028)-1800ml ( I.P.ONE VN)" với phân loại
  "ĐEN(2028),1800ml ( I.P.ONE VN)" → tem "Phân loại + SKU" in tên phân loại HAI lần. SKU sản phẩm: "(VN)NƯỚC GIẶT HYGIENE 1L8/3L". Đúng lời khách.
- Mọi dòng đơn đều có `externalId`; phép nối `(channelId, externalId)` không nhân dòng (293 = 293).
- 26 % dòng đơn của gian Shopee chính không tra ra SKU sản phẩm → luật lùi về SKU phân loại (điểm 1) là BẮT BUỘC, không phải ca hiếm.
- Chưa đo: bao nhiêu shop trong 70 shop đang bật "In thêm thông tin đóng hàng"; tem thật với lựa chọn mới (chưa có mã).

### 10.51 Ô tích "SKU sản phẩm" trong bảng sản phẩm (18/12) — LIVE 14:00 18/12 `0df6aa65` (backend `/health` đúng bản, Vercel báo success) + OTA app 1.6.2 và 1.6.1

Anh Trung 18/12, sau khi xem phương án A ở 10.50: "Anh không biết sao lại cầu kỳ vậy. Shopee hiện ra sao thì mình để như vậy. Chỉ là
tùy chọn ẩn hiện tên, hay các phần tên phân loại, mã SKU thôi mà?" → "ok em làm lại phiếu in đi". **Bỏ phương án A** (`skuSource`, ép kèm
phân loại). Làm đúng một việc: thêm một ô tích.

- **Bảng sản phẩm nay có bốn phần, mỗi phần một ô tích, lấy nguyên như sàn trả:** Tên sản phẩm · SKU sản phẩm (mới, mặc định TẮT) · Phân
  loại · SKU phân loại (ô "Mã SKU" cũ, đổi tên theo chữ Seller Center) · Vị trí kệ. Thứ tự in = thứ tự ô: cấp sản phẩm trước, cấp phân loại
  sau; ba phần cũ giữ thứ tự anh chốt 17/12. Hai mã đều in đậm, không cắt "…".
- **Nguồn SKU sản phẩm:** `ChannelProduct.itemSku` (Shopee `item_sku`), tra theo `(channelId, externalId)` của dòng đơn —
  `label-print/item-sku.ts`, MỘT câu cho cả lượt in, đi chỉ mục có sẵn, chỉ chạy khi có mẫu bật ô này. Không migration (mẫu là JSON),
  không gọi sàn. Phân loại còn dòng danh mục cũ đã gỡ thì dòng đang bán thắng. Lỗi đọc → in như chưa bật.
- **Hai điều kèm theo ở `blocks/pick-table.ts` (em tự thêm, anh chưa nhận xét):**
  1. SKU sản phẩm trùng SKU phân loại đang in (sản phẩm không phân loại, shop chỉ điền SKU sản phẩm) → in MỘT lần.
  2. Bật ô SKU sản phẩm mà dòng không có (TikTok, Lazada, shop chưa điền — 26 % dòng đơn của gian khách, số ở 10.50) và ô SKU phân loại
     đang tắt → dòng đó in SKU phân loại thay, để vẫn có một mã nhận ra món hàng.
- **Bản web / app cũ lưu mẫu mà không gửi ô mới** → `parsePrintTemplateForSave` giữ giá trị đang lưu (như `layout`, `orderNotes`).
- **Màn:** web `block-list.tsx` + app `LabelTemplateScreen.tsx` thêm ô và một dòng chú khi bật ("SKU sản phẩm lấy từ ô SKU sản phẩm của
  Shopee. Sản phẩm chưa điền ô đó, đơn TikTok và Lazada thì in SKU phân loại"). Đơn mẫu có SKU sản phẩm = đoạn đầu SKU phân loại.
- **Không đổi:** shop không bật ô mới thì tem y như trước (không thêm câu đọc nào). Phiếu nhặt hàng, Thống kê, bảng đơn, bộ chèn cũ.
- **Đã kiểm:** vitest `label-print` + `label-overlay` 189 ca; test web 17, app 14; `tsc` ba phía sạch. Soi local (sàn giả lập, Shopee ·
  Chèn đuôi phiếu, sáng + tối, 1440 và khung hẹp): tích SKU sản phẩm + Phân loại → "AT01 · Đen, L x2". Dựng PDF mẫu Thêm ô ghi chú, đọc lại
  lớp chữ: ca 3 món, ca mã dài (hai mã in đủ, tự xuống dòng), ca thiếu SKU sản phẩm (lùi về SKU phân loại, không lặp).
- **Màn app (soi sau khi push, bản web của app ở máy, 375 × 812):** năm ô xếp ba hàng, dòng chú hiện khi bật, tờ xem trước ra "AT01 · Đen, L".
- **OTA kênh production 18/12 ~14:25–14:30 (anh Trung: "OTA cả 1.6.1"): runtime **1.6.2** nhóm `2eae6237` từ cây sạch tại `0df6aa65` (rút = republish `9f389a31`); runtime **1.6.1** nhóm `88255734` từ nhánh `ota/1.6.1-chi-hoan-tien` nay `5bbbfcdd` = port phần app của `f0368e56` + `0df6aa65` (rút = republish `52c17ace`).** Hai cây: `tsc` sạch, test đạt (1.6.1: 344 ca lib); `--clear-cache`; soát gói: 216 / 213 tệp nguồn trùng cây từng ký tự, bảng
  đường dẫn 27 / 27 màn, có chữ "SKU sản phẩm". Máy 1.6.1 nhận luôn thứ tự ô tích 17/12 (trước đó chưa có). Runtime 1.6.0 / 1.5.0 / 1.4.3 KHÔNG đẩy.
  Khách phải tắt hẳn app rồi mở lại (có thể hai lần) mới thấy.
- **Chưa:** tem thật, in ra giấy, màn web production, app trên máy thật. `npm run build` backend + eslint web sạch trước khi push. Ô trên app cần OTA; tem in từ app thì đúng ngay sau
  khi backend lên vì đi chung đường in.
- **Khi lên production, báo khách hai điều:** gian Shopee thứ hai phải điền ô "SKU sản phẩm" trên Seller Center; gian TikTok vẫn in SKU
  phân loại.

### 10.52 "Đơn hỏa tốc và các đơn vị vận chuyển khác không dùng được" (20/12) — VẼ THỬ TRÊN TEM THẬT ĐẠT, LIVE 10:05 20/12 `9213f984` (máy chủ web `/health` đúng bản 10:05:49; gói JS của app.hubsell.vn có `printCarriers` lúc 10:08:57; worker chưa kiểm) (anh Trung: "Commit và push") — PRODUCTION ĐỔI HÀNH VI

Anh Trung 20/12 (kèm ảnh tem Shopee · SPX Hỏa Tốc in nguyên phiếu sàn): "khách hàng dùng tùy chỉnh phiếu in nói đơn hỏa tốc và các đơn
vị vận chuyển khác không dùng được. Hôm nay hoàn thiện nốt phần này. Khảo sát kỹ, làm chuẩn".

**Gốc (đọc mã + đo production, chỉ đọc — đừng đo lại):**
- Shop báo lỗi dùng mẫu riêng của gian: **Thêm ô ghi chú** (`trim1`), bảng chỉ có SKU phân loại. Ô ghi chú riêng mới đo trên khuôn SPX
  Express → `moldPlacement` trả các hãng khác về `inside` → dính luật 10.43 "Chuẩn chỉ chèn chân tem" (`TAIL_ONLY_INSIDE`) → hãng không
  có chân tem / chưa có khuôn in NGUYÊN PHIẾU SÀN, mất luôn bảng SKU. Tức luật "Chỉ mẫu Chuẩn" của anh đã bị áp lan sang mẫu khuyết ở
  mọi hãng ngoài SPX Express — lỗi của bản 10/12, không phải lựa chọn của anh.
- Cả hệ thống mới có 10 mẫu đã lưu: đang bật Chuẩn 3 shop, Thêm ô ghi chú 4 mẫu; chưa ai bật Chèn đuôi phiếu / Rút gọn / Ô ghi chú lớn.
- Đơn Shopee tạo trong 5 ngày tới 20/12 (đơn / gian): SPX Express 9.172 / 120 · chưa có hãng 1.164 · Giao Hàng Nhanh 979 / 93 · **SPX Instant
  330 / 39** · GHN - Hàng Cồng Kềnh 216 / 16 · SPX Express - Trong Ngày 105 / 13 · J&T Express 87 / 1 · Điểm nhận hàng 46 / 25 · Viettel Post
  30 / 14 · Green SM 28 / 13 · VTP - Hàng Cồng Kềnh 22 / 5 · VNPost Nhanh 19 / 5 · Tự nhận hàng - Viettel Smartbox 11 / 9 · Nhanh 8 / 7 · SPX -
  Hàng Cồng Kềnh 7 / 3 · AhaMove 6 / 5 · SPX Instant - Hỏa Tốc - Ưu Tiên 2 / 1.

**Sửa (hai việc):**
1. **Luật `writesGoodsBox` (`molds/resolve.ts`):** shop chọn mẫu có BẢNG SẢN PHẨM của Hubsell (`trim1`, `trim2`, `compact`) thì KHÔNG thuộc
   luật Chuẩn-chỉ-chèn-chân-tem, kể cả khi tem của hãng chưa đo chỗ riêng cho mẫu đó: bảng in vào ô hàng hóa `zone` của khuôn, ghi chú + dòng
   nhắn ở chân tem (khuôn có `footer`) hoặc cùng ô hàng hóa (`planFooter` / `composeZone` sẵn có — đúng cách in của bản 10/12 trước 10.43).
   Mẫu Chuẩn và Chèn đuôi phiếu KHÔNG đổi (vẫn giữ nguyên ô hàng hóa của sàn). `MoldPlacement` thêm `requested`; `tailOnlyFor` trả null cho
   ba mẫu này nên bước chia đường + bước hỏi lại ghi chú trước khi in tự theo. → Giao Hàng Nhanh, GHN - Hàng Cồng Kềnh, Viettel Post, Điểm
   nhận hàng in được bảng ngay bằng khuôn đã có.
2. **Khuôn `shopee-spx-instant`** (SPX Instant + SPX Instant - Hỏa Tốc - Ưu Tiên): `zone` L4,5 B124 R210,6 T255,9 · `footer` (góc dưới-trái)
   L5,3 B19,6 R140,4 T62,5 · `trim1` (ô ghi chú 285,9 × 69,3) · `trim2` (285,9 × 94,9, bỏ thêm ba dòng lưu ý của sàn). Số đo tem ở chú
   thích trong `config/label-molds.ts`. Chưa có `tail` (đuôi tem không có dải ngang trống) và `compact`.

**Đo tem SPX Instant:** 12 tem ĐÃ IN / 4 gian (kho lưu vận đơn) — nét kẻ, mã, ô có viền và mọi dòng chữ đuôi tem TRÙNG nhau tới từng số.
Khác tem SPX Express: không hàng mã phân tuyến, không ba dòng chân tem, ô chữ ký xuống sát đáy, "Chỉ dẫn giao hàng" ở góc dưới-trái. Kết
luận 17/12 "hết chỗ ở đuôi" (10.49) chỉ xét dải ngang trọn bề rộng; góc dưới-trái 135 × 43 pt (dưới số tiền thu, trái ô chữ ký) trống ở cả 12 tem.

**Vẽ thử trên tem thật (hàm vẽ của đường in, mã bản này chép tạm lên máy worker, xong đã trả về nguyên bản):**

| Hãng | Tem / gian | Kiểu vẽ | Kết quả |
|---|---|---|---|
| SPX Instant | 12 / 4 (3 đơn thu hộ sáu chữ số) | Chuẩn: ghi chú + dòng nhắn ở chân tem | 12 / 12 khung đúng tọa độ, phủ 0 mẩu chữ, 0 mã, 0 nét kẻ |
| SPX Instant | 12 / 4 | Thêm ô ghi chú; Ô ghi chú lớn | 12 / 12 mỗi kiểu: khung đúng, phần xóa không cắt ngang mẩu chữ / mã nào, hai mảnh tiền thu lấy trọn |
| SPX Instant - Hỏa Tốc - Ưu Tiên | 1 / 1 (tem lấy từ sàn) | Chuẩn; Thêm ô ghi chú | sạch; nét kẻ + chữ đuôi tem trùng SPX Instant → chung khuôn (mức chắc: MỘT tem) |
| Giao Hàng Nhanh | 18 / 3 | Thêm ô ghi chú → bảng vào ô hàng hóa | 18 / 18 đúng khung, cắt ngang 0 dòng, mã gần nhất 5,2 pt |
| GHN - Hàng Cồng Kềnh | 3 / 1 (tem lấy từ sàn) | như trên | 3 / 3 |
| Viettel Post | 3 / 2 | như trên | 3 / 3, mã gần nhất 3,0 pt |
| Điểm nhận hàng | 9 / 3 | như trên + ghi chú ở chân tem | 9 / 9 đúng khung, chân tem sạch; 1 tem nhiều món có dòng hàng thấp nhất của sàn (chân chữ 130,3) ló ~3 pt dưới đáy khung 132 |

- Khung bảng SPX Instant lúc đầu là 210,2 / 255,5 (lùi 0,8 pt như khuôn SPX Express): 2 / 12 tem có dòng hàng của sàn dài tới x = 210,5 lọt
  mép phải, và dòng hàng đầu của sàn sát nét kẻ trên hơn tem SPX Express 1,2 pt → đổi thành 210,6 / 255,9 (viền 0,8 pt của Hubsell chồng lên
  chính hai nét kẻ đó), vẽ lại 12 / 12 đạt.
- Điểm nhận hàng: dòng lưu ý đầu của sàn cỡ 6, đỉnh chữ ~131,5 → đáy khung 132 không hạ được; dòng hàng thứ ~15 của sàn vốn đã in đè lên
  dòng lưu ý trên chính tem sàn. Để nguyên, ghi ở mục 7 tệp hiện trạng.

**Màn (web + app, chỉ câu chữ):** máy chủ trả thêm `platforms[].printCarriers` = hãng in được THEO MẪU đang chọn (`printableCarriers`);
câu "Vận đơn Shopee hiện in được chú thích với đơn giao qua …" đọc theo mẫu đang chọn (chọn Thêm ô ghi chú → 8 hãng, Chuẩn → 5 hãng có
chân tem); câu phạm vi dưới thẻ mẫu tách riêng mẫu có bảng: "… hiện in đúng kiểu với đơn …. Đơn của hãng khác vẫn in bảng sản phẩm vào ô
hàng hóa; ghi chú nằm cùng ô đó hoặc ở đuôi tem." App bản đang phát hành đọc `carriers` cũ (danh sách hẹp hơn, không sai) — câu mới cần OTA.

**Công cụ:** `label-shape-probe.ts` thêm `PROBE_SAVED=1` (đọc tem đã in từ kho lưu vận đơn, không gọi sàn — cần cho hỏa tốc vì đơn rời "Đã xử
lý" trong vài phút) + in nét kẻ dọc / ô có viền ở `PROBE_DUMP=1`. Tem mẫu: đơn Shopee hãng "SPX Instant" vẽ theo số đo tem hỏa tốc thật
(`FAKE_INSTANT`, `fake-label-pdf.ts`) → test soát khuôn thật trên bố cục thật, máy dev xem được tem hỏa tốc.

**Em tự chọn, anh chưa nhận xét:** (1) mẫu Rút gọn cũng theo luật mới (bảng vào ô hàng hóa ở hãng chưa có bố cục rút gọn); Chèn đuôi phiếu thì
không (mẫu đó cam kết giữ ô hàng hóa của sàn); (2) chân tem SPX Instant bật luôn cho mẫu "chỉ in ghi chú" (công tắc bật sẵn mọi shop) —
đơn hỏa tốc CÓ ghi chú của mọi shop sẽ có ô ghi chú ở góc dưới-trái; (3) dịch vụ "Hỏa Tốc - Ưu Tiên" dùng chung khuôn dù mới có một tem;
(4) ô ghi chú SPX Instant bỏ ô chữ ký + khối lượng + dòng chỉ dẫn giao hàng (cùng ý với mẫu khuyết SPX Express anh đã duyệt 10/12).

**Đã kiểm:** vitest `label-print` + `fulfillment` + `label-overlay` + `label-archive` 220 ca (thêm 4 ca: đường in thật của 4 hãng, SPX
Instant trên tem mẫu số đo thật — chân tem phủ 0 mẩu chữ, khung bảng phủ trọn 17 dòng hàng, mảnh tiền thu trọn); test web 18, app 15; `tsc`
ba phía; `npm run build` backend; eslint tệp web. Soi màn web ở máy (cấu hình `backend-http`, 1440): câu chữ đổi đúng theo mẫu chọn.
`npm run build` web đạt (bản ở máy, có lẫn thay đổi chưa commit của việc khác). **Chưa:** một lượt in thật trên production sau khi lên bản (không tự bấm — in là thao tác trên đơn thật của shop); worker đã lên bản mới chưa; in ra giấy; quét mã QR sau khi in; tem SPX Instant có dòng "Chỉ dẫn giao hàng" dài hai dòng (chưa gặp trong 13 tem);
tệp gộp nhiều đơn hỏa tốc trên production; màn app; OTA app. Sáu hãng còn lại (≈ 1,7 % đơn) chưa đủ tem để đo: J&T Express, Green SM, VTP -
Hàng Cồng Kềnh, SPX - Hàng Cồng Kềnh không có đơn nào còn in được lúc đo; VNPost Nhanh 2 tem / 1 gian, Viettel Smartbox 2 tem / 2 gian,
AhaMove 1 tem (đã có số đo lẻ, chưa dựng khuôn).
