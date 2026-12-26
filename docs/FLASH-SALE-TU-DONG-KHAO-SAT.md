# Tạo Flash Sale tự động — khảo sát API ba sàn + hướng làm

> 21/12/2026 — anh Trung: "cần em khảo sát ngay để bổ sung cho một tính năng mới 'Tạo flash sale tự động'. Phần này bên shipxanh họ có cho tất cả các sàn… kiểm tra một cách nghiêm túc, kỹ xem có các API hỗ trợ không? Và Hubsell có thể làm gì để hiệu quả hơn không?"
>
> **23/12/2026: ĐÃ DỰNG tính năng ở máy local** (anh: "Em làm local và hoàn thiện tính năng mới này nhé") — hiện trạng, luật đang chạy, đã kiểm / chưa kiểm ở [FLASH-SALE-TU-DONG.md](FLASH-SALE-TU-DONG.md). Tệp này giữ phần khảo sát: API ba sàn, số đo trên gian thật, đối thủ, lý do từng quyết định. Các câu "chưa code / chờ anh chốt" bên dưới là của thời điểm viết.
>
> **Tên + vị trí (anh chốt 21/12):** "Phần này anh đặt tên là 'Tạo flash sale tự động' là một phần con của 'Trợ lý vận hành'. Khi làm em nhớ mô hình tree để cấu trúc chuẩn nhé" → mục con thứ ba của nhóm **Trợ lý vận hành** trên sidebar (cạnh Phản hồi đánh giá, Sao chép sản phẩm); cấu trúc dữ liệu theo mô hình cây — mục 6.1.

## 1. Kết luận ngắn

| Sàn | Có API tạo Flash Sale của shop? | App Hubsell gọi được? | Mức chắc |
| --- | --- | --- | --- |
| **Shopee** | CÓ — mô-đun `ShopFlashSale`, 11 lệnh (ra 19/09/2024) | Tài liệu ghi loại app được gọi gồm **ERP System** (loại của app Hubsell 2040029) | Đã đọc tài liệu từng lệnh. **21/12 đã gọi thật 3 lệnh ĐỌC trên DarkMan + ANO: chạy được** (mục 7.2). Lệnh ghi chưa thử. |
| **TikTok Shop** | CÓ — `Create Promotion Activity` với `activity_type = FLASHSALE`, kèm lệnh **Republish** (07/2026) để chạy lại đợt đã hết | Cần scope **Promotion Modify**. Theo ghi chú 16/09 app mới bật **Promotion Information** (chỉ đọc) → phải bật thêm, gian muốn dùng phải Kết nối lại | Đã đọc tài liệu chính thức. CHƯA xem lại Console, CHƯA gọi thử. |
| **Lazada** | CÓ — nhóm `Store Flash Sale API`, 6 lệnh, có máy chủ Việt Nam (tài liệu sửa lần cuối 18/05/2026) | CHƯA RÕ — tài liệu không ghi loại app / gói quyền, không có bảng mã lỗi, không ghi giới hạn | Mỏng nhất trong ba sàn. Phải gọi thử mới biết. |

- **ShipXanh không làm "tất cả các sàn".** Trang chủ của họ ghi nguyên văn "Tự động tạo Flash Sale trên Shopee & Tiktok" — không có Lazada. BigSeller cũng chỉ Shopee + TikTok. Nếu lệnh Lazada chạy được với app mình thì Hubsell là bên đủ ba sàn.
- **Ý kiến của em: nên làm, theo thứ tự Shopee → TikTok → Lazada**, và bắt đầu bằng một lượt gọi thử CHỈ ĐỌC trên gian nhà (mục 7) trước khi viết mã. Lý do thứ tự: Shopee không cần xin quyền mới, tài liệu đủ nhất, và là nơi khách dùng Flash Sale của Shop nhiều nhất; TikTok kẹt bước bật scope + khách Kết nối lại; Lazada còn chưa chắc gọi được.
- **Chỗ Hubsell làm hơn được** (mục 6): mình có giá vốn + phí sàn thật của từng gian + tồn Tổng kho, ShipXanh / BigSeller không có. Nên điểm khác biệt là **Flash Sale không lỗ** (giá sàn tính từ số thật) và **không ôm tồn** (tạo cuốn chiếu, không tạo sẵn cả tháng), chứ không phải "tạo được nhiều khung giờ hơn".
- **Rủi ro lớn nhất:** đây là lần đầu Hubsell GHI GIÁ BÁN lên gian thật (tới nay chỉ ghi tồn). Sai một số 0 là khách mất tiền thật ngay trong khung giờ đó → phải có rào giá ngay từ lát đầu, không để sau.

## 2. Shopee — mô-đun `ShopFlashSale` (đọc open.shopee.com 21/12/2026)

Nguồn: tài liệu từng lệnh ở `open.shopee.com/documents/v2/v2.shop_flash_sale.<tên lệnh>?module=123&type=1`.

**11 lệnh, đường dẫn `/api/v2/shop_flash_sale/…` — 5 lệnh đọc (`get_*`) là GET, 6 lệnh ghi là POST** *(bản đầu của tệp này ghi nhầm "đều POST"; đã đối chiếu lại trường `method` của tài liệu với lệnh `get_order_detail` khi viết script):*

| Lệnh | Việc | Ghi chú đáng nhớ |
| --- | --- | --- |
| `get_time_slot_id` | Lấy khung giờ sàn cho phép trong khoảng `start_time`–`end_time` | Khung giờ do SÀN định, mình không tự đặt giờ |
| `create_shop_flash_sale` | Tạo đợt ở một `timeslot_id` | Chỉ dùng khung có giờ bắt đầu > hiện tại; lỗi `shop_flash_sale_already_exist` nếu khung đó đã có đợt |
| `get_item_criteria` | Điều kiện sản phẩm theo ngành hàng | Trả: sao tối thiểu, lượt thích, số đơn 30 ngày, không hàng đặt trước, số ngày chuẩn bị, **N ngày không lặp lại cùng sản phẩm** (`min_repetition_day`), tồn khuyến mãi min / max, % giảm min / max, **phải thấp hơn giá thấp nhất 7 ngày** (`need_lowest_price`), ngành bị cấm |
| `add_shop_flash_sale_items` | Thêm sản phẩm + giá + tồn khuyến mãi + giới hạn mua | Trả `failed_items` kèm lý do từng phân loại; lỗi "cannot enabled more than 50 items" |
| `get_shop_flash_sale_list` / `get_shop_flash_sale` / `get_shop_flash_sale_items` | Đọc danh sách / chi tiết / sản phẩm | Danh sách có `click_count`, `remindme_count`; sản phẩm có trạng thái bị hệ thống / người duyệt từ chối + lý do |
| `update_shop_flash_sale` | Bật / tắt cả đợt | Tắt đợt = tắt mọi sản phẩm trong đợt |
| `update_shop_flash_sale_items` | Sửa sản phẩm | Sản phẩm đang BẬT thì không sửa được giá / tồn — phải tắt, sửa, bật lại |
| `delete_shop_flash_sale` / `delete_shop_flash_sale_items` | Xóa | Không xóa được đợt đang chạy / đã hết |

**Quyền:** trường `api_permission` của tài liệu = `ERP System, Seller In House System, Marketing, Migoo` (riêng `delete_shop_flash_sale` không có Migoo). App Hubsell 2040029 là ERP System từ khi lên ISV 15/09 → theo tài liệu là gọi được, không phải tạo app riêng như Ads.

**Tồn khuyến mãi:** tài liệu ghi "Campaign stock can only be reserved from either Shopee stock or Seller stock" → mỗi đợt GIỮ RIÊNG một phần tồn. Bài hướng dẫn của chính ShipXanh cảnh báo: cùng một sản phẩm nằm ở nhiều đợt tạo sẵn thì tồn bị tạm ứng nhân lên theo số đợt.

**Đo được kết quả:** dòng hàng trong `get_order_detail` có `promotion_type` (giá trị có `flash_sale`) + `promotion_id`. Hubsell hiện KHÔNG lưu hai trường này.

**Điều tài liệu KHÔNG nói (phải đo):** số khung giờ / ngày ở VN, lấy được khung xa tới bao nhiêu ngày, trần sản phẩm mỗi đợt (bài ShipXanh 2024 ghi 10, mã lỗi API ghi 50), hạn mức gọi (trường `rate_limit` để trống), `promotion_id` trên đơn có trùng `flash_sale_id` không, `flash_sale` trên đơn có tách được Flash Sale của Shop với Flash Sale của sàn không.

## 3. TikTok Shop — Promotion API (đọc partner.tiktokshop.com 21/12/2026)

| Lệnh | Đường dẫn | Việc |
| --- | --- | --- |
| Create Promotion Activity | `POST /promotion/202309/activities` | Tạo đợt, `activity_type = FLASHSALE`, `product_level = PRODUCT` hoặc `VARIATION` |
| Update Promotion Activity Products | `PUT /promotion/202309/activities/{id}/products` | Thêm sản phẩm / SKU + giá + giới hạn; tối đa 300 sản phẩm và 300 SKU mỗi lệnh, 10.000 mỗi đợt |
| Remove Promotion Activity Products | — | Gỡ sản phẩm |
| Update Promotion Activity | `PUT /promotion/202309/activities/{id}` | Sửa tên + giờ |
| Deactivate Activity | `POST …/deactivate` | Dừng đợt sắp / đang chạy |
| **Republish Activity** | `POST /promotion/202607/activities/{id}/republish` | Chạy lại đợt đã hết / đã dừng **trong 7 ngày gần nhất** với giờ mới, giữ nguyên sản phẩm. TikTok khuyên dùng lệnh này thay vì tạo lại |
| Search / Get Activity | — | Đọc |
| Webhook 39 | — | Báo đợt bắt đầu / hết / bị dừng; tài liệu ghi `FLASHSALE` có ở VN; chỉ cần scope Promotion Information |

**Luật trong tài liệu:**
- Thời lượng: tối thiểu 10 phút, Flash Sale **tối đa 3 ngày**; giờ bắt đầu phải > hiện tại.
- Giá Flash Sale phải **≤ giá khách đã trả thấp nhất trong 30 ngày**.
- Một sản phẩm / SKU **không được nằm trong hai đợt "sắp chạy" hoặc "đang chạy" cùng lúc** (lỗi 17029022) → KHÔNG tạo sẵn được chuỗi đợt nối nhau cho cùng một sản phẩm; phải chờ đợt trước hết rồi mới Republish / tạo đợt kế. Đây là lý do việc này bắt buộc chạy ở máy chủ theo lịch (ShipXanh cũng bỏ tiện ích Chrome sang "AI agent"). *(Em suy ra từ mã lỗi; chưa thử xem luật áp trong cùng loại hay cả giữa Flash Sale và Chiết khấu sản phẩm.)*
- Đợt đang chạy: thêm được sản phẩm, KHÔNG sửa được giá / giới hạn của sản phẩm đã có.
- Sản phẩm vừa ở Flash Sale vừa ở Chiết khấu sản phẩm → giá Flash Sale thắng; trùng chiến dịch của sàn → giá chiến dịch thắng.
- Hạn mức gọi: TikTok không công bố số cố định; gợi ý lệnh ghi 1–3 lệnh/giây mỗi cặp App × gian.

**Quyền:** trang Access scope tách **Promotion Information** (đọc) và **Promotion Modify** ("create and manage seller's discounts and promotions"). Ghi chú 16/09/2026: app mới bật Promotion Information. Kinh nghiệm bật Product Modify 12/10: hiệu lực ngay, không qua xét duyệt lại, nhưng gian ủy quyền trước mốc phải Kết nối lại mới có quyền mới (đã có sẵn cơ chế `Channel.authorizedAt` + hộp nhắc ở `tiktok/scopes.ts` để dùng lại).

**Đọc lại từng lệnh 26/12/2026 (trước khi viết mã, mã ở `backend/src/integrations/tiktok/promotion-api.ts`):**
- Create (`POST /promotion/202309/activities`): `title` (không trùng mọi đợt khác của gian, ≤ 50 ký tự với FLASHSALE), `activity_type`, `product_level` (PRODUCT / VARIATION), `begin_time` + `end_time` theo giây, đợt dài ≥ 600 giây. Trả `activity_id` + `status` (DRAFT → NOT_START → ONGOING → EXPIRED / DEACTIVATED / NOT_EFFECTIVE).
- Update Activity Product (`PUT …/{id}/products`): `products[{ id, quantity_limit, quantity_per_user, skus[{ id, activity_price_amount, quantity_limit, quantity_per_user }] }]`. Cấp VARIATION: hai giới hạn ở cấp sản phẩm phải -1 (mã 17029015), giá đặt ở SKU; ≤ 300 SKU một lệnh; `quantity_per_user` 1–99 hoặc -1. Câu trả lời KHÔNG có danh sách dòng lỗi — sai một sản phẩm là cả lệnh lỗi. Mã lỗi đáng chú ý: 17029018 / 19 số lượng > tồn; 17029020 / 21 mức giảm vượt mức; 17029062 / 63 mức giảm dưới mức; 17029022 sản phẩm đang ở đợt khác sắp / đang chạy; 17029047 / 48 không sửa được sản phẩm của đợt đang chạy; 17029050 câu ghi cả `quantity_limit` lẫn `quantity_per_user` phải -1 hoặc 1–99 (mô tả trường thì chỉ ghi "số nguyên dương hoặc -1" — CHƯA rõ, phải đo).
- Remove Activity Product (`DELETE …/{id}/products`): `product_ids` (gỡ mọi SKU của sản phẩm) và / hoặc `sku_ids`; gỡ được SKU khỏi đợt Flash Sale đang chạy.
- Deactivate (`POST …/{id}/deactivate`): dừng đợt sắp hoặc đang chạy; không có lệnh xóa.
- Get Activity trả thêm `used_quantity` theo SKU / sản phẩm ("số cái đã tính vào giới hạn tổng") — chỉ có khi đợt đặt giới hạn số lượng → một nguồn số bán theo đợt cho TikTok, chưa dùng.
- Republish (`POST /promotion/202607/activities/{id}/republish`): giữ NGUYÊN `activity_id`, không tạo đợt mới.
- Webhook 39: báo đợt bắt đầu / hết / bị dừng, FLASHSALE có ở VN, cần scope Promotion Information — chưa dùng.

**Phí:** sổ quyết toán TikTok của Hubsell đã có cột `feeFlashSale` (`flash_sales_service_fee_amount`). Bài BigSeller 18/02/2025 ghi phí dịch vụ Flash Sale 1 %, tối đa 30.000 đ / đơn thành công, áp cho chương trình Deal Chớp Nhoáng đăng ký qua cổng của sàn. **Chưa rõ** Flash Sale shop tự tạo qua API có bị tính phí này không — đo được bằng số thật ở mục 7.

## 4. Lazada — Store Flash Sale API (đọc open.lazada.com 21/12/2026)

| Lệnh | Đường dẫn |
| --- | --- |
| CreateStoreFlashSale | `POST /promotion/storeflashsale/create` — `period_start_time`, `period_end_time`, `sku_model_list[{item_id, sku_id, price, sku_quantity}]` → trả mã đợt |
| UpdateStoreFlashSale | `POST /promotion/storeflashsale/update` — sửa danh sách SKU theo `id` |
| Activate / Deactivate | `POST …/activate`, `…/deactivate` |
| getStoreFlashSale / ListStoreFlashSale | `GET …/get`, `…/list` — trạng thái `NOT_START / ONGOING / SUSPEND / FINISH` |

- Danh sách máy chủ của lệnh có **Vietnam** (`api.lazada.vn/rest`).
- Tài liệu rất mỏng: không bảng mã lỗi, không ghi thời lượng tối thiểu / tối đa, không ghi có khung giờ cố định hay tự đặt, không ghi mức giảm tối thiểu, không ghi loại app được gọi. Ví dụ trả về trong tài liệu có đợt dài 1 giờ và đợt dài 24 giờ.
- Hubsell có hai app Lazada (140639 và ISV 142085) — chưa biết app nào có gói quyền của nhóm lệnh này.
- Không thấy đối thủ VN nào quảng cáo tự tạo Flash Sale Lazada.

## 5. Đối thủ đang làm gì

**ShipXanh** (trang chủ + bài "Cách tạo hàng loạt Flash Sale trên Shopee", đọc 21/12):
- Bản cũ: tiện ích Chrome chạy trong Kênh người bán Shopee — chọn khung giờ, chọn "tệp sản phẩm", đặt % giảm + số lượng / khung, bấm tạo hàng loạt (ảnh của họ: 152 khung một lượt), xoay vòng 10 sản phẩm mỗi đợt, có trộn ngẫu nhiên, có biểu đồ xem mức giảm. Bài ghi rõ cách này **không còn được hỗ trợ**.
- Bản mới: "AI agent tự động chạy Flash Sale theo lịch" cho **Shopee & TikTok**, menu Marketing → Flashsale tự động; quảng cáo: "BigSale tự giảm giá sâu hơn ngày thường, ghim sản phẩm chim mồi, chống dự trữ tồn Shopee", "lên tới 10 năm".
- CHƯA dùng thử tài khoản thật của họ; chưa biết giá của riêng tính năng này. Mọi điều trên là lời quảng cáo của họ.

**BigSeller** (bài 20/05/2026): "Tự động gia hạn" cho Shopee (Chương trình khuyến mãi của shop, Combo) và TikTok (Chiết khấu sản phẩm, Flash sale): đợt cũ hết thì chép nguyên sản phẩm + mức giảm + thời lượng sang đợt mới; đặt được ngày dừng; bảng lịch sử 200 dòng gần nhất với trạng thái thành công / thất bại; **chỉ cho tài khoản VIP**.

**Cả hai đều thiếu:** không biết giá vốn / phí sàn thật nên không biết đợt nào lỗ; không báo đợt Flash Sale mang về bao nhiêu lãi; không có Lazada.

## 6. Hubsell làm gì để hiệu quả hơn

Hiện trạng mã (đọc 21/12): chưa có dòng nào gọi lệnh khuyến mãi của ba sàn; `ChannelProduct` đã có giá niêm yết, giá vốn theo gian, id sàn, tồn; Tổng kho có tồn khả dụng; sổ cái đơn có lãi từng đơn; hàng đợi bền + worker theo làn đã chạy trên production.

Sáu điểm, xếp theo giá trị với khách:

1. **Rào "không lỗ" tính từ số thật.** Với mỗi phân loại, tính giá sàn = giá vốn + phí sàn thật của gian đó (tỷ lệ lấy từ sổ quyết toán gần nhất) + mức lãi tối thiểu khách đặt. Giá Flash Sale thấp hơn giá sàn → hộp cảnh báo nêu số cũ → mới + lãi còn lại + nút Bỏ qua (đúng nguyên tắc cảnh báo, không khóa cứng). Sản phẩm chưa có giá vốn → nói rõ "chưa tính được lãi", không đoán.
2. **Tạo cuốn chiếu, không tạo sẵn cả tháng.** Worker chỉ giữ sẵn 1–2 khung kế tiếp cho mỗi gian. Lợi: Shopee không ôm tồn khuyến mãi của hàng trăm đợt; giá / tồn / danh sách sản phẩm khách vừa đổi có hiệu lực ngay ở khung sau; hợp luật TikTok (một sản phẩm không nằm ở hai đợt cùng lúc).
3. **Tồn khuyến mãi lấy từ Tổng kho.** Số lượng mỗi khung = phần trăm tồn khả dụng (có trần), hết hàng thì tự bỏ sản phẩm đó khỏi khung sau thay vì để sàn từ chối cả lệnh.
4. **Báo kết quả từng đợt bằng tiền.** Lưu `promotion_type` + `promotion_id` của dòng đơn Shopee (và trường tương ứng TikTok nếu có) → mỗi đợt biết số đơn, doanh thu, lãi sau phí. Từ đó gợi ý khung giờ nào đáng chạy. ShipXanh / BigSeller chỉ báo "tạo thành công".
5. **Một lần cài cho nhiều gian, nhiều sàn.** Khách chọn sản phẩm Tổng kho + mức giảm một lần, Hubsell tự dịch sang từng gian đã nối kho. Điều kiện từng sàn (ví dụ TikTok ≤ giá thấp nhất 30 ngày, Shopee thấp hơn giá thấp nhất 7 ngày) kiểm trước khi gửi và nói rõ sản phẩm nào bị loại, vì sao.
6. **Nhật ký + chuông khi sàn từ chối.** `failed_items` của Shopee và mã lỗi TikTok có lý do từng phân loại → ghi vào nhật ký đợt, đợt hỏng liên tiếp thì báo chuông, không lặng lẽ ngừng.

Luồng khách (một nút): bật "Flash Sale tự động" cho gian → chọn sản phẩm → chọn mức giảm → xong. Khung giờ, tồn mỗi khung, giới hạn mua lấy mặc định, chỉnh sau ở phần nâng cao.

**Điều em KHÔNG đề xuất làm:** gọi là "AI agent" (thực chất là lịch + luật), ghim sản phẩm (là việc khác, chưa khảo sát), tự đổi giá niêm yết của bài đăng.

### 6.1 Vị trí + cấu trúc theo mô hình cây (anh chốt 21/12)

**Vị trí:** nhóm **Trợ lý vận hành** → mục "Tạo flash sale tự động". Các mục cùng nhóm đang ở `/operations-assistant/<tên>` (`copy-listing`, `reviews`) → trang mới đề xuất `/operations-assistant/flash-sale`. Nhóm này gắn mô-đun gói `operations`; giá / gói cụ thể anh chưa chốt (mục 8, điểm 4). App mobile hiện chưa có nhóm Trợ lý vận hành → làm web trước.

**Cấu trúc — bám `MO-HINH-CAY-SAN-PHAM-SAN.md` (Gian → Sản phẩm sàn → Lá → Dòng đơn):**

| Tầng của cây | Flash Sale đặt gì ở tầng này | Danh tính |
| --- | --- | --- |
| Gian (`Channel`) | Công tắc bật / tắt, giờ chạy kế, mức giảm mặc định, kết quả lượt gần nhất | `channelId` |
| Sản phẩm sàn (SPU) | Khách CHỌN sản phẩm ở tầng này (một dòng một sản phẩm, như sàn hiển thị); giới hạn mua của Shopee cũng ở tầng này (`purchase_limit` theo item) | Shopee `item_id` · TikTok `product_id` · Lazada `item_id` |
| Lá (phân loại) | GIÁ khuyến mãi + TỒN khuyến mãi — sàn nhận theo từng lá (`models[]` Shopee, `skus[]` TikTok, `sku_model_list[]` Lazada); rào giá không lỗ tính ở lá vì giá vốn đi theo lá (bất biến B7) | `ChannelProduct.externalId` = `"item-lá"`, sản phẩm đơn Shopee = `"item"` (B1) |
| Dòng đơn | Kết quả của đợt: dòng đơn nối vào lá bằng `OrderItem.externalId`; gom theo sản phẩm bằng `order_line_ledger.itemId` (B3, B4) | id lá |

Luật kéo theo:
- **Không khớp bằng chuỗi mã SKU ở bất kỳ bước nào.** Gửi sàn, nhận lỗi từng phân loại, báo kết quả đều đi bằng id lá. Mã người bán chỉ để hiển thị.
- **Nối kho là quan hệ riêng (B5).** "Cài một lần cho nhiều gian" đi theo đường: sản phẩm Tổng kho → các lá đã nối (`ChannelProduct.productId`) ở từng gian → lệnh của từng sàn. Lá chưa nối kho vẫn chạy Flash Sale được nếu gian có giá vốn riêng; chỉ không lấy được tồn từ Tổng kho.
- **Giá vốn một nơi:** dùng `effectiveSkuCost` (giá của gian thắng giá kho), không tự tính lại.
- **Độ phủ (B6):** dòng đơn chỉ khớp được bằng mã thô (Lazada hiện tại, lá mồ côi) là phần "chưa tính được" của báo cáo đợt; độ phủ thấp thì không dùng số đó để gợi ý khung giờ.
- **Sản phẩm đăng lại** (item_id mới) = sản phẩm khác trong cấu hình; không tự chuyển cấu hình sang tin mới.
- Một lá chỉ một dòng cấu hình trong gian (B2) → khóa duy nhất `(channelId, externalId)`.

### 6.2 Sản phẩm đã nối kho: sàn giữ tồn cho Flash Sale thì Tổng kho làm gì (22/12, anh hỏi — ĐỀ XUẤT, anh chưa chốt)

Anh: "khi tạo flash sale thì sàn sẽ giữ tồn số lượng chạy flash sale. Như vậy thì sản phẩm đã liên kết với sản phẩm kho cần làm gì hay để nhận biết hay cần giữ số lượng trong tổng kho hay không".

**Đã biết chắc (Shopee):**
- Phần sàn giữ nằm TRONG số tồn Hubsell đẩy lên, không lấy thêm từ kho (đo 22/12, mục 7.4). Đơn Flash Sale về vẫn là một đơn thường, trừ Tổng kho như mọi đơn.
- Tài liệu `v2.product.update_stock` (đọc 22/12), nguyên văn: "Whenever there is a promotion ongoing or upcoming, the total stock must be larger than or equal to real-time 'reserved_stock' promotion stock"; mã lỗi "Can not update item with stock less than reserved stock". → **Hubsell đẩy tồn THẤP HƠN phần sàn đang giữ thì sàn TỪ CHỐI**, tồn trên Shopee đứng ở số cũ (cao hơn thật) đúng lúc hàng sắp hết → nguy cơ bán vượt.
- Mã Hubsell đã nhận diện được lỗi này (`sync-alert-text.ts`, loại `promotion`: "đang trong chương trình khuyến mãi giữ chỗ, sàn không cho hạ tồn") nhưng mới dừng ở cảnh báo, bảo khách tự sửa trên Seller Centre.
- Production 30 ngày tới 22/12: **0 cảnh báo loại này** trên 106 cảnh báo đẩy tồn (7 cái còn mở) → hiện chưa khách nào dính, khớp với việc các gian chạy Flash Sale dày đều chưa nối kho. Sẽ dính khi tính năng của mình chạy trên sản phẩm đã nối kho, nhất là sản phẩm bán nhiều kênh (kênh khác bán gần hết trong khi Shopee còn giữ).

> ⚠️ **Anh phản biện 22/12 (chưa ngã ngũ):** "giữ 10 cái trên sàn cho flash sale, khi đẩy 5 cái lên thì anh nghĩ vẫn là đẩy 5 cái lên sàn bình thường và sàn vẫn giữ 10 cái trước đó". Tức số Hubsell đẩy có thể là phần BÁN THƯỜNG, sàn cộng thêm phần giữ ở ngoài — khác câu "sàn từ chối" em rút từ tài liệu. Hai cách hiểu cho hai hệ quả ngược nhau:
> - **Cách tài liệu (số đẩy = TỔNG, gồm phần giữ):** đẩy 5 khi sàn giữ 10 → sàn từ chối; Hubsell không phải trừ gì, chỉ lo ca tồn thấp hơn phần giữ.
> - **Cách anh nghĩ (số đẩy = phần bán thường, cộng thêm phần giữ):** đẩy 5 → sàn có 5 + 10 = 15 trong khi kho chỉ 5 → LÚC NÀO cũng thừa đúng bằng phần giữ → Hubsell phải đẩy `tồn − phần sàn giữ`.
>
> **Chứng cứ có tới 22/12 (nghiêng về cách tài liệu, CHƯA quyết định được):**
> - Chắc: lúc tạo đợt, phần giữ được CẮT RA từ số đã đẩy chứ không cộng thêm (DarkMan lá …787: Hubsell đẩy 70 lúc 04:32, sau khi anh tạo đợt đọc lại vẫn 70 = 60 bán thường + 10 giữ).
> - Nghiêng: 09:44 Hubsell đẩy 69 cho lá đó khi sàn đang giữ 10, 13:49 đẩy 54 cho lá …907 giữa lúc đợt đang chạy — cả hai THÀNH CÔNG, và bước đối soát sau 3 phút (so số đẩy với `seller_stock`) không báo lệch, 3 ngày không có cảnh báo nào ở gian này. Nếu sàn cộng thêm phần giữ thì đối soát phải thấy lệch đúng bằng phần giữ. Tối 22/12 lá …907 đọc lại = 54 = Tổng kho.
> - Điểm yếu: em không chắc các lá đó còn nằm trong đợt lúc đẩy (anh đang cài lại), và CHƯA có lần nào đẩy số THẤP HƠN phần giữ — đúng ca anh nêu.
>
> **Cách thử dứt điểm (2 phút, trên gian nhà, không cần em gọi lệnh ghi riêng):** anh tạo một đợt SẮP chạy cho một phân loại đã nối kho, tồn khuyến mãi 5; rồi ở Tổng kho Hubsell sửa tồn sản phẩm đó xuống 3 (Hubsell tự đẩy 3 lên). Em đọc nhật ký đẩy tồn + tồn trên sàn: bị từ chối = cách tài liệu; nhận và sàn thành 3 + 5 = cách anh nghĩ. Xong sửa tồn về như cũ. **Phương án dưới đây chỉ đúng nếu kết quả là cách tài liệu; nếu là cách anh nghĩ thì phải viết lại.**

> ✅ **ĐÃ THỬ THẬT 22/12 ~22:40 trên DarkMan (anh: "Em tự thử") — kết quả: ĐÚNG THEO TÀI LIỆU, số đẩy là TỔNG.** Một phân loại đã nối kho (…787, tồn 68 = Tổng kho). Chỉ đụng đúng phân loại này; đợt đặt ở khung xa nhất (21:00 ngày 05/01/2027, còn 13,9 ngày) nên không thể kịp chạy; xong đã xóa đợt, tồn trả về 68, đọc lại DarkMan còn 0 đợt sắp chạy.
>
> | Bước | Lệnh | Sàn trả | Đọc lại: tồn người bán / đang giữ / còn bán thường |
> | --- | --- | --- | --- |
> | Trước khi thử | — | — | 68 / 0 / 68 |
> | Tạo đợt, thêm phân loại với tồn khuyến mãi 5 | `create_shop_flash_sale` + `add_shop_flash_sale_items` | được | 68 / 5 / 63 |
> | **A: đẩy 3 (thấp hơn phần giữ)** | `update_stock` | **TỪ CHỐI** — `product.error_busi_update_stock_failed: Update stock failed, please check failure_list for detailed reason` | 68 / 5 / 63 (không đổi) |
> | **B: đẩy 67 (lớn hơn phần giữ)** | `update_stock` | nhận | **67 / 5 / 62** → số đẩy là tổng, phần giữ nằm trong |
> | Xóa đợt | `delete_shop_flash_sale` | được | 67 / 0 / 67 (sàn nhả tồn trong vòng 3 giây) |
> | Trả tồn | `update_stock` 68 | nhận | 68 / 0 / 68 |
>
> Thấy thêm khi thử:
> - **Lệnh GHI của mô-đun Flash Sale chạy được với app 2040029** (tạo đợt, thêm sản phẩm, xóa đợt) — lần đầu gọi thật.
> - **Vừa tạo đợt xong phải chờ vài giây:** lượt đầu em gọi thêm sản phẩm ngay sau khi tạo → sàn báo `shop_flash_sale_not_exist`, lệnh xóa cũng vậy; ~40 giây sau đợt có trong danh sách và xóa được. Lượt hai chờ 10 giây thì trơn. → mã thật phải chờ + thử lại sau bước tạo, và luôn có bước dọn đợt rỗng.
> - Giá khuyến mãi 68.000 (giá đang bán 75.000, giảm ~9 %) được nhận.
> - **Hubsell đang làm rơi lý do chi tiết của lỗi đẩy tồn:** sàn trả lỗi cấp trên cùng "please check failure_list", hàm gọi sàn ném lỗi ngay nên không đọc `failure_list` → câu lỗi không có chữ "reserved" → bộ phân loại ở `sync-alert-text.ts` KHÔNG nhận ra là "khuyến mãi giữ chỗ". Vì vậy con số "0 cảnh báo loại giữ chỗ / 30 ngày" ở trên KHÔNG chứng minh là chưa có ca nào: cùng kỳ có 5 cảnh báo mang đúng câu chung chung này ở 2 gian (đã đóng hết, gần nhất 12/12) — không biết lý do thật của chúng. CHƯA sửa (thuộc mã đẩy tồn, chờ anh).
>
> Phép thử dùng một script có lệnh ghi, chạy một lần trên Shell worker rồi xóa; không đưa vào repo.

**Đề xuất (phép thử 22/12 đã xác nhận nền của nó): KHÔNG giữ riêng số lượng trong Tổng kho; phải NHẬN BIẾT số sàn đang giữ và tự NHẢ khi tồn thấp.**

| Việc | Làm thế nào | Ghi chú |
| --- | --- | --- |
| Nhận biết | Lưu `total_reserved_stock` theo lá (cột mới trên dòng sản phẩm sàn), lấy từ chính câu trả lời đọc tồn Hubsell đang gọi sẵn → không thêm lệnh gọi sàn | Hiện ở Sản phẩm trên sàn / Tổng kho: "Shopee đang giữ N cho Flash Sale" |
| Chặn từ đầu | Khi Hubsell tạo đợt: tồn khuyến mãi mỗi lá chỉ là một phần tồn khả dụng của Tổng kho, lá tồn thấp thì bỏ khỏi đợt; tạo cuốn chiếu nên tổng sàn giữ chỉ bằng 1–2 đợt | Tỷ lệ cụ thể là số tự chọn, chờ anh |
| Tự nhả | Tồn khả dụng Tổng kho xuống gần phần sàn giữ → Hubsell gỡ lá đó khỏi các đợt SẮP chạy trước, rồi mới đẩy tồn thấp xuống (nhả trước, hạ sau) | Phải đo: gỡ lá khỏi đợt thì sàn nhả tồn ngay không. Đợt ĐANG chạy không sửa được → chỉ cảnh báo |
| Đợt khách tạo ngoài Hubsell | Không tự gỡ hộ; cảnh báo nêu rõ số sàn đang giữ và số Hubsell muốn đẩy | Giữ nguyên tắc cảnh báo, không tự ý sửa việc khách làm ở chỗ khác |

**Ví dụ của anh (22/12 đêm) làm em ĐỔI khuyến nghị — "đang có 50 trong tổng kho và đẩy lên 3 gian mỗi gian 50, tạo flash sale ở shopee giữ 20, vậy tiktok bán 40 thì sao?"**

Tổng kho 50 → Shopee 50 (20 giữ + 30 bán thường), TikTok 50, Lazada 50. TikTok bán 40 → Tổng kho còn 10.

| | Shopee sau cùng | Bán vượt được tối đa | Mất gì |
| --- | --- | --- | --- |
| **Hiện nay (không làm gì)** | Các lượt đẩy từ 49 xuống 20 được nhận; từ 19 trở xuống bị TỪ CHỐI → Shopee đứng ở 20, toàn bộ là hàng Flash Sale, kho chỉ còn 10. Nếu các lượt đẩy bị dồn (đẩy thẳng 10 khi sàn còn 35) thì Shopee đứng ở 35 | 10 cái, hoặc tới 25 nếu bị dồn | Khách chỉ thấy cảnh báo "đẩy tồn lỗi" không rõ lý do |
| **A — nhả trước, hạ sau** | Khi tồn xuống gần 20, Hubsell gỡ sản phẩm khỏi đợt SẮP chạy → Shopee về 10 như các gian khác | 0 nếu đợt chưa chạy; đợt ĐANG chạy thì chưa chắc gỡ được (chưa đo) | Sản phẩm mất suất Flash Sale đã lên lịch |
| **B — giữ riêng trong Tổng kho** | Hubsell đẩy TikTok / Lazada = 50 − 20 = 30 ngay từ lúc sàn giữ. TikTok chỉ bán được 30 → kho còn 20 = đúng phần Shopee giữ, không lượt đẩy nào bị từ chối | 0 | TikTok lỡ 10 đơn nếu Flash Sale Shopee không bán hết |

Phần "đẩy bị dồn" là suy từ cách hàng đợi đẩy tồn gộp việc, chưa đo trên ca thật.

**Khuyến nghị sau ví dụ này (thay cho câu "không giữ riêng" ở trên): làm B cho đợt do HUBSELL tạo, giữ A làm lưới đỡ.** Lý do: bán vượt trên Shopee là hủy đơn + điểm phạt, nặng hơn nhiều so với lỡ vài đơn ở kênh khác; và vì Hubsell tạo cuốn chiếu nên phần giữ nhỏ (5–20 cái), cái giá của B nhỏ. Với đợt khách tạo NGOÀI Hubsell mà giữ rất nhiều (đo được tới 510 cái / phân loại): không tự áp B (kênh khác sẽ hết hàng ảo) — chỉ hiện số đang bị giữ và để khách bật công tắc. A vẫn cần cho ca tồn bị sửa tay xuống thấp hơn phần giữ.

**Hiện ở đâu + đẩy thế nào (anh hỏi 22/12 đêm kèm ảnh Tổng kho: "nó sẽ ở cột 'Đang giữ' khi cài flash sale à? … Sau đó sẽ có một lượt đẩy tồn số lượng có thể bán lên các shop. Còn trường hợp cùng một sku nhưng tạo flash sale trên nhiều shop, nhiều sàn nữa") — ĐỀ XUẤT, anh chưa chốt:**

Nghĩa hiện tại trong mã (`frontend/src/app/products/page.tsx`, `integrations/inventory-push.ts`), shop cách kho chuẩn (ON_HAND): Tồn kho = hàng trong kho; Đang giữ = hàng đã có đơn còn nằm trong kho; **Có thể bán = Tồn kho − Đang giữ − tồn an toàn = số Hubsell đẩy lên MỌI gian đã nối**.

- **Cột:** phần sàn giữ cho Flash Sale cộng vào **Đang giữ** là đúng chỗ (vẫn đọc từ trái sang là một phép trừ). Ví dụ tồn 50, một đơn Shopee chưa giao, Shopee giữ 20 → Đang giữ 21, Có thể bán 29. Rê vào số thì tách: "Đơn chờ giao 1 · Flash Sale 20 (tên gian)".
- **Đẩy — một chỗ PHẢI khác hiện nay:** gian KHÔNG có Flash Sale nhận đúng Có thể bán (29). **Gian đang giữ phải nhận Có thể bán + phần chính nó giữ (29 + 20 = 49)**, vì Shopee tính phần giữ nằm TRONG con số mình đẩy (thử thật 22/12). Đẩy 29 cho chính Shopee thì nó chỉ còn 9 cái bán thường — phần giữ bị trừ hai lần.
- **Nhiều gian / nhiều sàn cùng một SKU:** Đang giữ = đơn + TỔNG phần giữ của mọi gian. Tồn 50, đơn 1, Shopee A giữ 20, Shopee B giữ 10 → Đang giữ 31, Có thể bán 19. Đẩy: A = 19 + 20 = 39, B = 19 + 10 = 29, TikTok / Lazada = 19. Phần 19 là bể chung như hiện nay; phần giữ là riêng của từng gian.
- **Trần khi tạo đợt:** tồn khuyến mãi của đợt mới ≤ Có thể bán lúc đó (đã trừ phần các gian khác đang giữ). Không đủ thì bỏ sản phẩm khỏi đợt và nói rõ lý do — không để tổng phần giữ vượt hàng thật.
- **Khi có đơn Flash Sale:** sàn tự giảm phần giữ 1, đơn tăng 1 → Đang giữ và Có thể bán KHÔNG đổi → không phải đẩy lại cho các gian khác. Nếu Hubsell chưa kịp biết phần giữ đã giảm thì Có thể bán thấp hơn thật 1 cái cho tới lượt đọc sau — lệch về phía an toàn.
- **Khi khung kết thúc:** hàng Flash Sale không bán hết về lại bể chung → phải đọc lại phần giữ đúng giờ kết thúc khung rồi đẩy lại mọi gian.
- **Nguồn số:** phần giữ lấy từ số SÀN trả (`total_reserved_stock`), không lấy từ số Hubsell đã gửi.

Chưa xong: shop chưa chuyển cách kho chuẩn không có cột Đang giữ (chỉ có "Chờ giao") → chưa có chỗ hiện; đợt khách tạo ngoài Hubsell có tính vào Đang giữ mặc định không (tính thì đúng thực tế trên sàn nhưng kênh khác tụt tồn đột ngột); TikTok / Lazada có giữ tồn kiểu này không. Đây là đổi luật đẩy tồn — thuộc mã kho, chỉ làm khi anh gọi.

> **▶ ĐIỂM DỪNG 22/12 đêm — anh: "Vậy thì mai phải khảo sát lại việc tiktok có giữ tồn hay không. Và chắc phải để cho kho bán vượt âm nữa thì mới ổn. Hôm nay cứ ghi lại tài liệu mai tính".** Chưa chốt gì ở mục 6.2. Việc ngày mai, theo thứ tự:
> 1. **Đo TikTok có giữ tồn cho Flash Sale không** (và Lazada nếu kịp). Cần: gian TikTok nhà and.not.or có một đợt Flash Sale sắp chạy trên một SKU đã nối kho → đọc tồn trước / sau khi tạo đợt, rồi thử đẩy tồn thấp hơn số lượng của đợt như đã làm với Shopee. Phần `tiktok` của script đo mới chỉ đọc danh sách đợt + phí, CHƯA có bước đọc tồn theo SKU → phải viết thêm. Tạo đợt TikTok qua API cần scope Promotion Modify (chưa bật) → hoặc anh tạo tay trên Seller Center, hoặc bật scope trước.
> 2. **Ý của anh "để cho kho bán vượt âm":** em hiểu (CÁCH HIỂU CỦA EM, mai hỏi lại anh) là cho Có thể bán / tồn của Tổng kho được xuống số âm khi tổng phần các gian đang giữ + đơn vượt hàng thật, thay vì kẹp ở 0 như hiện nay (`availableToPush` đang lấy `max(0, …)`), để con số phơi ra phần đang thiếu. Phải rà cùng luật đẩy theo gian ở trên và nguyên tắc cũ "đơn đã phát sinh thì không chặn, tồn âm phơi bày bán vượt, số đẩy lên sàn kẹp 0".
> 3. Sau hai việc trên mới chốt mục 6.2 (giữ riêng theo gian, cột Đang giữ, luật đẩy) rồi tới mục 8.
>
> **→ 23/12 ĐÃ LÀM việc 1 và 2 (mục 7.5, 7.6). Tóm tắt để chốt:** (a) TikTok KHÔNG giữ tồn cho Flash Sale shop tự tạo → phần "giữ riêng theo gian" chỉ cần cho SHOPEE (và cho chương trình của sàn / nhà sáng tạo trên TikTok nếu muốn làm trọn); (b) em đồng ý phải cho số âm đi qua phép tính và hiện ra ở Có thể bán, chỉ kẹp ở bước gửi sàn — theo cách em hiểu ý anh, cần anh xác nhận; (c) BigSeller + Anchanto làm đúng hướng này. Lazada chưa đo. Còn chờ anh chốt, chưa viết mã.

**Vì sao trước đó em nghiêng về không giữ riêng (phương án B, nay chỉ còn đúng cho đợt tạo sẵn hàng trăm khung):** giữ riêng nghĩa là các kênh khác chỉ được bán `tồn − phần Shopee giữ`. Với gian tạo sẵn hàng trăm đợt (510 cái / lá) thì các kênh khác hết hàng ảo; với cách cuốn chiếu (5–10 cái) thì lợi ích quá nhỏ so với việc đụng vào mô hình tồn một bể đang chạy. Chỉ nên làm thành công tắc riêng nếu sau này có khách cần "bảo đảm đủ hàng cho Flash Sale".

**Chưa biết:** TikTok và Lazada giữ tồn thế nào (tài liệu TikTok cho thấy Flash Sale thường chỉ đặt TRẦN số lượng, không nói giữ tồn — chưa đo); gỡ lá khỏi đợt Shopee thì tồn nhả lúc nào.

## 7. Giả thuyết phải đo trên gian thật TRƯỚC khi viết mã

Tất cả là lệnh CHỈ ĐỌC trừ mục G6. Làm bằng một script `backend/scripts/flash-sale-probe.ts` chạy trên gian nhà.

| # | Giả thuyết | Đo bằng |
| --- | --- | --- |
| G1 | App 2040029 gọi được mô-đun ShopFlashSale ở VN | `get_time_slot_id` 7 ngày tới + `get_item_criteria` trên một gian nhà |
| G2 | Số khung / ngày, lấy xa được bao nhiêu ngày, trần sản phẩm mỗi đợt | Cùng lượt G1 + `get_shop_flash_sale_list` của gian đã từng tạo tay |
| G3 | Tồn khuyến mãi của đợt Flash Sale có làm lệch số `seller_stock` mà bước đối soát đẩy tồn (`verifyStockPush`) đang so không | Đọc `stock_info_v2` của một sản phẩm đang nằm trong đợt sắp chạy. **Nếu lệch thì khách đang dùng ShipXanh tạo Flash Sale + Hubsell đẩy tồn đã dính từ trước** — cần biết dù có làm tính năng hay không |
| G4 | `promotion_id` trên dòng đơn = `flash_sale_id`; tách được Flash Sale của Shop với của sàn | Đọc một đơn thật đã bán trong khung Flash Sale |
| G5 | TikTok: `Search Promotion Activities` chạy với token hiện có; gian nhà có đợt `FLASHSALE` nào; `feeFlashSale` có khác 0 ở đơn thuộc đợt shop tự tạo không | Lệnh đọc + một câu SELECT trên sổ quyết toán |
| G6 | Lazada: app nào gọi được `ListStoreFlashSale`; thời lượng / khung giờ thật | Lệnh đọc; nếu được thì tạo MỘT đợt thử trên gian nhà với một sản phẩm, giá giảm nhẹ, rồi tắt ngay (cần anh đồng ý vì là ghi lên gian thật) |
| G7 | Shopee: `timeslot_id` của cùng một khung giờ có GIỐNG nhau giữa các gian không (nếu giống thì hỏi khung một lần mỗi ngày cho cả hệ thống, không hỏi từng gian — xem mục 9) | `get_time_slot_id` trên hai gian nhà, so mã |

### 7.1 Script đo — `backend/scripts/flash-sale-probe.ts` (viết 21/12, CHƯA chạy trên gian thật)

CHỈ gọi lệnh đọc của sàn + SELECT database; không tạo / sửa / xóa đợt nào, không ghi database, không làm mới token (token còn dưới 5 phút thì bỏ qua gian). Không in tên gian, tên sản phẩm, tên đợt, thông tin người mua. Chạy trên Render Shell worker (token chỉ có ở production), sau khi tệp đã lên máy đó.

| Lệnh | Đo gì | Số lệnh gọi sàn (nhiều nhất) |
| --- | --- | --- |
| `npx tsx scripts/flash-sale-probe.ts shopee <gian> [<gian thứ hai>] [order=<mã đơn>]` | G1, G2, G3, G4; có gian thứ hai thì thêm G7 | 11 (+1 cho gian thứ hai) |
| `npx tsx scripts/flash-sale-probe.ts tiktok <gian>` | G5 | 3 |
| `npx tsx scripts/flash-sale-probe.ts lazada <gian>` | G6 phần đọc | 2 |

`<gian>` = mã gian trên sàn hoặc một đoạn tên gian. Phần G6 "tạo một đợt thử" KHÔNG có trong script (là lệnh ghi lên gian thật, chờ anh đồng ý riêng).

Điều kiện để đo được trọn: G3 cần gian Shopee đang có một đợt Flash Sale sắp / đang chạy; G4 cần một đợt đã hết có đơn (hoặc đưa `order=<mã đơn>`); G5 cần gian TikTok đã cấp scope Promotion Information. Thiếu thì script nói rõ bước nào chưa đo được.

Đã kiểm ở máy: kiểm kiểu TypeScript sạch; chạy không tham số in hướng dẫn; chạy với gian không tồn tại báo "không thấy gian". Chưa kiểm: mọi lệnh gọi sàn (hình dạng dữ liệu trả về viết theo tài liệu — tên trường có thể lệch, lượt chạy đầu sẽ lộ).

### 7.2 Kết quả lượt đo đầu — Shopee, hai gian nhà DarkMan + ANO (21/12/2026 ~10:35, anh: "DarkMan + ANO")

Chạy trên Render Shell worker (bản `d415359`), bản rút gọn chỉ có phần Shopee của script, chuyển tay lên máy rồi xóa sau khi chạy (cây mã trên máy worker sạch lại). Không push. 23 lệnh đọc, không lệnh nào lỗi.

| Giả thuyết | Kết quả | Mức chắc |
| --- | --- | --- |
| **G1** app 2040029 gọi được mô-đun ShopFlashSale ở VN | **ĐẠT.** `get_time_slot_id`, `get_item_criteria`, `get_shop_flash_sale_list` đều trả kết quả ở cả hai gian | Đo thật (lệnh đọc). Lệnh GHI chưa thử |
| **G2** số khung / ngày | **8 khung / ngày thường, phủ kín 24 giờ:** 00–02, 02–09, 09–12, 12–15, 15–17, 17–19, 19–21, 21–24. Ngày 25/12 có **12 khung** (⚠️ 23/12 đo lại: 12 khung này là bộ khung KHÁC HẲN, không phải 8 khung cũ thêm 4 — mục 7.7) | Đo thật, 7 ngày tới |
| **G2** lấy xa được bao nhiêu | Xin 30 hay 90 ngày đều chỉ trả **133 khung, xa nhất 05/01/2027 = 15,4 ngày tới** → qua API KHÔNG tạo sẵn "cả tháng" được, tối đa ~15 ngày | Đo thật |
| **G7** mã khung có chung giữa các gian | **CÓ.** 60 / 60 `timeslot_id` của 7 ngày giống hệt nhau giữa hai gian → hỏi khung một lần cho cả hệ thống | Đo thật trên 2 gian cùng chủ; chưa thử gian khác ngành hàng |
| **G2** trần sản phẩm mỗi đợt | CHƯA ĐO — hai gian không có đợt nào | — |
| **G3** tồn khuyến mãi so với `seller_stock` | CHƯA ĐO — `get_shop_flash_sale_list` ±30 ngày trả tổng 0 ở cả hai gian | — |
| **G4** mã khuyến mãi trên dòng đơn | CHƯA ĐO — cùng lý do (ĐÃ ĐO 24/12, xem mục 7.9: `promotion_id` = `flash_sale_id`, có loại riêng `in_shop_flash_sale`) | — |

Điều kiện sản phẩm (`get_item_criteria`, hai gian giống nhau, 2 bộ):

| | Bộ 39 | Bộ 4 |
| --- | --- | --- |
| Sao tối thiểu | 4 | không giới hạn |
| Không hàng đặt trước | có | có |
| Số ngày chuẩn bị tối đa | 2 | không giới hạn |
| Tồn khuyến mãi | 5 – 10.000 | 1 – 1.000 |
| Mức giảm | 5 % – 90 % | 5 % – 90 % |
| Số ngày không lặp lại, lượt thích, đơn 30 ngày, giá trần / sàn | không giới hạn | không giới hạn |

Trường `need_lowest_price` (thấp hơn giá thấp nhất 7 ngày) không thấy trong dòng in ra. Chưa biết bộ nào áp cho ngành nào (script chỉ in số cặp ngành, không in bảng ghép).

**Hệ quả cho thiết kế:**
- Giả định "6 khung / ngày" ở mục 9 thấp hơn thật: thật là 8 (ngày sale 12) → số tải ở mục 9 nhân 1,33 (mốc thiết kế ≈ 1,6 triệu lệnh / ngày; 1 triệu gian ≈ 16 triệu / ngày ≈ 185 / giây). Kết luận mục 9 không đổi.
- "Không lặp lại cùng sản phẩm trong N ngày" đang không giới hạn → một sản phẩm chạy được liên tục mọi khung; không cần xoay vòng sản phẩm như ShipXanh làm (họ xoay vì trần 10 sản phẩm / đợt — trần này mình chưa đo).
- Ngày sale có thêm khung (25/12: 12 khung) → lịch khung phải đọc từ sàn mỗi ngày, không viết cứng 8 khung.

**Còn phải đo trước lát 1:** G3 (quan trọng nhất, quyết định cách tính tồn khuyến mãi và có đụng bước đối soát đẩy tồn không) + trần sản phẩm mỗi đợt → cần MỘT gian Shopee đang có đợt Flash Sale của Shop sắp chạy. Cách gọn nhất: anh tạo tay một đợt trên Kênh người bán của DarkMan (một sản phẩm, một khung sắp tới), em chạy lại script. G4 cần thêm một đơn bán trong khung đó.

### 7.3 Lượt đo thứ hai — tồn khuyến mãi (G3) trên DarkMan (22/12/2026 ~09:40, anh: "Em kiểm tra đi anh cài flashsale shop darkman rồi")

Anh tạo tay trên Kênh người bán một đợt Flash Sale của Shop: khung **12:00–15:00 ngày 22/12**, 6 sản phẩm / 17 phân loại, lúc đo đợt đang ở trạng thái SẮP chạy. Chạy bản script đủ đã có trên production (`8aa2f490`) + một đoạn chỉ đọc lấy tồn của các phân loại đang bật. Chỉ lệnh đọc; tệp tạm trên máy worker đã xóa.

> ⚠️ **Lượt đo này chụp lúc anh CÀI DỞ** (anh, 22/12 ~09:50: "Đang cài lại em ạ. Lúc nãy chưa cài số lượng"). Các số tồn khuyến mãi dưới đây là số lúc chưa nhập số lượng, và mục "phân loại tắt không nhất quán" nhiều khả năng chỉ là trạng thái cài dở, CHƯA phải luật của sàn. Quan hệ `seller_stock` = available + reserved đúng trên cả 4 dòng đo được, nhưng phải ĐO LẠI sau khi anh cài xong rồi mới coi là kết luận.

**Số đo — phân loại ĐANG BẬT trong đợt (`status = 1`):**

| Phân loại | Tồn khuyến mãi của đợt | `total_reserved_stock` | `total_available_stock` | `seller_stock` | Hubsell đang giữ (`channelStock`) |
| --- | --- | --- | --- | --- | --- |
| 4343473218 – …787 | 10 | 10 | 60 | **70** | 70 |
| 4343473218 – …789 | 3 | 3 | 3 | **6** | 6 |
| 6586683139 – …907 | 5 | 5 | 50 | **55** | — |
| 6586683139 – …908 | — | 5 | 12 | **17** | — |

**Kết luận G3: `seller_stock` = tồn bán thường + tồn sàn đang giữ cho đợt.** Sàn KHÔNG trừ tồn khuyến mãi ra khỏi `seller_stock`; nó chỉ chuyển phần đó từ "available" sang "reserved". Bước đối soát đẩy tồn của Hubsell (`verifyStockPush`, so với tổng `seller_stock`) vì vậy **không bị lệch** khi gian có Flash Sale — số Hubsell đang giữ khớp `seller_stock` ở cả hai dòng có đối chiếu. Mối lo ở bảng G3 (khách dùng ShipXanh tạo Flash Sale + Hubsell đẩy tồn bị báo lệch) không xảy ra ở lệnh đọc.

Ghi thêm:
- Trường `stock` trong `get_shop_flash_sale_items` = `total_available_stock` (tồn bán giá thường còn lại), không phải tổng tồn.
- Tồn bị giữ ngay từ lúc đợt còn SẮP chạy (đo trước giờ chạy hơn 2 giờ) → đúng như bài ShipXanh: tạo sẵn nhiều đợt thì tồn bị giữ nhân lên. Tạo cuốn chiếu là đúng hướng.
- **Phân loại TẮT trong đợt (`status = 0`) không nhất quán:** …452 có tồn khuyến mãi 7 nhưng sàn giữ 0; …455 có tồn khuyến mãi 4 và sàn vẫn giữ 4. Chưa hiểu luật → khi làm tính năng, muốn biết sàn đang giữ bao nhiêu thì đọc `total_reserved_stock`, không suy từ `status` hay từ số mình đã gửi.
- Đợt này: giảm 13 %, 27 %, 47 %; giới hạn mua 0 (không giới hạn); `remindme_count` và `click_count` = 0 lúc đo.
- Bản script trên production lấy mẫu trúng phân loại đang tắt nên in kết luận sai cho dòng đó ("đã trừ, lệch 7"); đã sửa ở máy (ưu tiên phân loại đang bật, kết luận theo `total_reserved_stock`), chưa commit.

**Vẫn chưa đo:**
- **Lệnh GHI tồn khi đang có tồn bị giữ:** Hubsell đẩy `update_stock` một số NHỎ HƠN phần sàn đang giữ thì sàn từ chối, hay tự hạ tồn khuyến mãi? Không thử bằng lệnh ghi; các sản phẩm này đang bật đồng bộ tồn + đã nối kho nên xem được tự nhiên: sau 15:00 đọc nhật ký đẩy tồn / cảnh báo của các mã này.
- **G4** (mã khuyến mãi trên dòng đơn): cần đơn đặt trong khung 12:00–15:00 hôm nay → chạy lại script sau 15:00.
- **Trần sản phẩm mỗi đợt:** đợt này 6 sản phẩm là số anh chọn, không phải trần.

### 7.4 Lượt đo thứ ba — quét mọi gian Shopee đang nối (22/12/2026 ~10:05, anh: "Em thử tìm shop nào đó rồi đo thử xem")

Bối cảnh: đợt anh tạo tay trên DarkMan chưa cài xong số lượng — anh báo sản phẩm sàn đã nối sản phẩm kho thì không cài được số lượng Flash Sale trên Kênh người bán ("trên sàn phải để riêng số lượng cài flash sale"). Em CHƯA thấy màn / câu báo lỗi đó nên chưa biết gốc (mục "Chưa hiểu" bên dưới).

Cách đo: thêm chế độ `shopee --find [n]` vào script (bản vá chuyển tay lên Shell worker, chạy xong trả tệp về bản gốc, cây mã máy worker sạch). 217 lệnh đọc khi quét (1 lệnh / gian) + khoảng 15 lệnh đo trên 4 gian. Không lệnh nào lỗi. Chỉ ghi 6 số cuối mã gian.

**A. Bao nhiêu khách đang dùng Flash Sale của Shop (8 ngày tới):**

| | Số gian |
| --- | --- |
| Gian Shopee đang nối, quét được | 217 |
| Đang có đợt Flash Sale của Shop sắp / đang chạy | **41 (19 %)** |
| Trong đó chạy dày: 22–69 đợt / 8 ngày, tới 12 đợt / ngày (kín mọi khung) | khoảng 12 |
| Trong đó chỉ vài đợt (1–9) | khoảng 29 |

→ Nhu cầu có thật và đo được ngay trên tệp khách của mình. Nhóm ~12 gian chạy kín khung gần như chắc đang dùng công cụ ngoài (suy luận từ mật độ, không có bằng chứng trực tiếp).

**B. Trần sản phẩm mỗi đợt = 10.** Trong toàn bộ đợt của 41 gian, số sản phẩm nhiều nhất một đợt là 10 (rất nhiều gian chạm đúng 10); số phân loại thì không bị chặn (một đợt 10 sản phẩm có 148 phân loại). Khớp bài ShipXanh. Mã lỗi "more than 50 items" trong tài liệu không phải trần này.

**C. Tồn khuyến mãi (G3) — 4 gian, 36 lá đang bật trong đợt:**

| Gian | Đợt đo | Tồn km / đợt | Sàn đang giữ (`reserved`) mỗi lá | Ví dụ một lá: `seller_stock` / `reserved` / còn bán |
| --- | --- | --- | --- | --- |
| ..556081 | 30/12 09–12, 10 SP, 42 lá | 5 | **510** | 972 / 510 / 462 |
| ..335648 | 29/12 21–24, 10 SP, 50 lá | 10 | **320** | 1.990 / 320 / 1.670 |
| ..762283 | 28/12 21–24, 9 SP, 6 lá | 5 | **290** | 860 / 290 / 570 |
| ..297961 | 27/12 21–24, 10 SP, 148 lá | 5 | **250** | 6.847 / 250 / 6.597 |

- **Luật đúng ở mọi lá em đọc được từng dòng (34 / 36; 2 dòng còn lại bị khuất màn, script báo khớp tổng):** trường `stock` của `get_shop_flash_sale_items` = `seller_stock` − `total_reserved_stock`. Tồn sàn giữ cho Flash Sale nằm TRONG `seller_stock`, không bị trừ ra → khẳng định lại kết luận tạm ở 7.3 trên gian thật đã cài xong.
- **`reserved` cộng dồn mọi đợt đã tạo sẵn**, không phải của riêng một đợt: gian ..556081 mỗi đợt chỉ 5 cái nhưng sàn đang giữ 510 cái mỗi lá (≈ 102 đợt đã tạo sẵn × 5) — hơn một nửa tồn của lá bị khóa cho Flash Sale. Đây đúng là thứ ShipXanh gọi "dự trữ tồn Shopee". Tạo cuốn chiếu 1–2 khung thì chỉ giữ 5–10 cái.
- **`channelStock` Hubsell đang lưu = `seller_stock`** ở các lá đọc được (2 lá lệch đúng 1 cái, em đoán do có đơn giữa hai lần đọc) → việc đọc tồn của Hubsell không bị Flash Sale làm sai.
- **`total_available_stock` KHÔNG tin được để suy tồn:** 7 / 36 lá có số này nhỏ bất thường (4, 5, 9, 10) trong khi `seller_stock` − `reserved` là vài trăm. Giả thuyết (chưa kiểm): các lá đó đang nằm trong đợt ĐANG chạy (lúc quét là giữa khung 09–12, đa số gian có 1 đợt đang chạy) và sàn chỉ báo phần tồn của đợt đang chạy. Khi làm tính năng: dùng `seller_stock` và `total_reserved_stock`, không dùng `total_available_stock`.
- Cả 36 lá đều CHƯA nối kho Hubsell (`productId` trống) → lượt này không có mẫu "lá đã nối kho + bật đồng bộ tồn + đang trong Flash Sale". Mẫu duy nhất thuộc loại đó là DarkMan sáng nay (mục 7.3, 2 lá đã nối kho, sàn vẫn giữ tồn 10 và 3) nhưng lúc đó anh đang cài dở.

**Chưa hiểu / chưa đo:**
- Vì sao anh không cài được số lượng Flash Sale cho sản phẩm đã nối kho trên Kênh người bán. Cần ảnh màn hoặc câu báo lỗi của Shopee. Hai khả năng em nghĩ tới nhưng CHƯA kiểm: tồn khuyến mãi phải ≤ phần còn bán (`seller_stock` − `reserved`), sản phẩm tồn thấp không đủ; hoặc Hubsell đẩy tồn đè lên giữa lúc anh nhập.
- Hubsell đẩy `update_stock` nhỏ hơn phần sàn đang giữ thì sàn làm gì (không thử bằng lệnh ghi).
- G4 (mã khuyến mãi trên dòng đơn) — giờ đo được trên gian khách có đợt đã chạy xong, chưa làm.

**Hệ quả cho thiết kế (bổ sung mục 6):**
- Mỗi đợt tối đa 10 sản phẩm → khách chọn hơn 10 sản phẩm thì phải chia đợt / xoay vòng; đây là luật của sàn, hiện rõ cho khách.
- Khi tính tồn khuyến mãi gửi sàn: lấy `seller_stock` − `total_reserved_stock` làm trần, đọc ngay trước khi tạo đợt.
- Điểm bán hàng rõ nhất so với công cụ tạo sẵn cả tháng: **không khóa tồn** (510 cái bị giữ so với 5–10 cái).

### 7.5 TikTok có giữ tồn cho Flash Sale không (23/12/2026 — anh: "Em kiểm tra 2 việc trên đi nhé. Cần thiết thì khảo sát thêm các bên đối thủ nữa")

**Tài liệu (partner.tiktokshop.com, đọc 23/12):**
- TikTok CÓ khái niệm khóa tồn, nhưng cho hai thứ khác: **chiến dịch của SÀN** (`campaign_lock`: "A seller joins a platform marketing campaign, and inventory is locked for the campaign") và **phân riêng cho nhà sáng tạo** (`creator_lock`). Nguồn: webhook 71 "Inventory Changed By Shop".
- Lệnh tra tồn `POST /product/202309/inventory/search` trả cho từng SKU: `total_available_quantity` (đã GỒM phần khóa), `total_committed_quantity` (đơn chưa giao), và bảng chia `campaign_inventory[]` · `creator_inventory[]` · `in_shop_inventory` (= available − khóa chiến dịch − khóa nhà sáng tạo).
- Lệnh đẩy tồn `inventory/update`: `quantity` = tổng tồn có sẵn của kho; mã lỗi 12052165 "would leave insufficient inventory to cover campaign reservations", 12052393 "Product locked for Promotion and stock can't be updated below current stock" → cùng luật với Shopee: số đẩy là TỔNG, không được thấp hơn phần khóa. (Theo tài liệu, CHƯA thử bằng lệnh ghi.)
- Flash Sale shop tự tạo (Promotion API, `FLASHSALE`): chỉ có `quantity_limit` = giới hạn số lượng bán, tài liệu không nói khóa tồn.

**Đo gian thật 23/12 (chỉ đọc; script tạm trên Shell worker, xong đã xóa, cây mã máy worker sạch; chỉ ghi 6 số cuối mã gian):**

| | Số |
| --- | --- |
| Gian TikTok đang nối, quét được | 252 (1 gian lỗi token) |
| Đang có Flash Sale shop TỰ TẠO sắp / đang chạy | **70 (28 %)** |
| Dòng SKU đọc được trong các đợt đó | 625 |
| SKU KHÔNG đặt giới hạn số lượng (`quantity_limit = −1`) | 622 |
| SKU có đặt giới hạn (đều = 1 cái, 1 gian) | 3 → tồn khóa cho chiến dịch = 0, `in_shop` = `available` (904 = 904) |
| SKU có tồn bị khóa cho chiến dịch | 11 (1 gian): khóa 5 cái / SKU, tên chiến dịch "[VN] Flash Sale--Mega Mall PayDay 12…" = chương trình Flash Sale CỦA SÀN; `in_shop` = `available` − 5 (95 → 90) |
| SKU có tồn khóa cho nhà sáng tạo | 6 (1 gian): khóa 300 cái / SKU |

**Kết luận:**
- **Flash Sale shop tự tạo trên TikTok KHÔNG giữ tồn** — kể cả khi có đặt giới hạn số lượng (mẫu có giới hạn chỉ 3 SKU, đều giới hạn 1 cái; đủ để thấy không có khóa, chưa đủ để nói cho mọi mức giới hạn). Đây đúng là loại đợt tính năng của mình sẽ tạo → **với TikTok, Tổng kho không phải giữ riêng gì cho đợt Hubsell tạo**; hàng Flash Sale bán từ bể chung.
- **TikTok chỉ giữ tồn khi shop đăng ký chương trình CỦA SÀN hoặc phân hàng cho nhà sáng tạo** — hai thứ này Hubsell không tạo, nhưng nếu khách có thì luật đẩy tồn y như Shopee (số Hubsell đang lưu = `available`, đã gồm phần khóa: 95 = 95). Muốn xử lý trọn thì cùng một cơ chế "phần sàn giữ theo gian" dùng được cho cả hai sàn; nguồn số của TikTok là `campaign_inventory` + `creator_inventory`.
- 28 % gian TikTok đang tự chạy Flash Sale (Shopee 19 %) → nhu cầu ở TikTok còn lớn hơn.
- Lazada: CHƯA đo.

### 7.6 Cho kho "bán vượt âm" — hiện trạng mã + đối thủ (23/12)

**Mã đang làm gì (đọc 23/12):**

| Chỗ | Hiện nay |
| --- | --- |
| Sổ tồn khi có đơn | CHO ÂM — `order-stock.ts`: "CHO PHÉP tồn về âm để phơi bày tình trạng bán vượt kho thay vì âm thầm chặn — đơn đã phát sinh thật trên sàn rồi" |
| Số đẩy lên sàn | KẸP 0 — `availableToPush` = `max(0, tồn − đang giữ − an toàn)` |
| Cột "Có thể bán" trên Tổng kho | KẸP 0, số 0 tô đỏ — không cho thấy đang thiếu BAO NHIÊU |
| Tài liệu kho chuẩn (mục 1.3) | "Đang giữ > Tồn kho là dấu hiệu nợ hàng"; ngành không có đồng thuận (Shopify cho Available âm khi bật bán tiếp, NetSuite không bao giờ âm, Odoo cho On Hand âm) |

**Vì sao khi có "phần sàn giữ" thì phải cho số âm đi qua phép tính (em đồng ý với anh):** ví dụ tồn 50, Shopee A giữ 20, Shopee B giữ 10, một đơn chờ giao; TikTok bán nhanh 25 cái → Đang giữ = 1 + 25 + 30 = 56 → Có thể bán thật = **−6**.
- Nếu kẹp 0 TRƯỚC khi cộng phần riêng của gian: A nhận 0 + 20 = 20, B nhận 0 + 10 = 10, kênh khác 0 — màn hình ghi "Có thể bán 0", không ai biết hai gian Shopee đang hứa 30 cái trong khi chỉ còn 24 cái chưa có chủ.
- Nếu giữ số âm: màn hình ghi **"Có thể bán −6"** = đúng số cái sẽ bán vượt nếu Flash Sale bán hết → khách biết phải nhập thêm 6 hoặc rút bớt khỏi đợt; và phép tính cho gian đang giữ ra 14 và 4 (dưới phần sàn giữ) → đó chính là tín hiệu để chạy bước "nhả trước, hạ sau". Số GỬI lên sàn vẫn phải kẹp: gian thường `max(0, …)`, gian đang giữ `max(phần nó giữ, …)` vì sàn từ chối số thấp hơn.
- Tức: **cho âm ở sổ và ở con số hiển thị / tính toán; chỉ kẹp ở bước cuối khi gửi sàn.** Đây là đổi hiển thị cột Có thể bán cho MỌI khách (kể cả không dùng Flash Sale: 151 sản phẩm âm sổ ở 14 shop, số đo 03/12) → phải anh chốt riêng.

✅ **Anh xác nhận 23/12: "Hiện số âm"** — ý "để cho kho bán vượt âm" = cho Có thể bán HIỆN số âm (và số âm đi qua phép tính), KHÔNG phải đẩy lên sàn nhiều hơn hàng thật kiểu "kho ảo" của Sapo. Số gửi sàn vẫn kẹp ở bước cuối. ✅ **Anh chốt tiếp 23/12: "Mọi sản phẩm"** — số âm hiện cho MỌI sản phẩm của Tổng kho (kể cả 151 sản phẩm / 14 shop đang âm sổ không liên quan Flash Sale, số đo 03/12), không chỉ sản phẩm có phần sàn giữ. Hệ quả khi làm: (a) API + web + app bỏ kẹp 0 ở con số Có thể bán HIỂN THỊ (`availableToSell`), số âm tô đỏ; (b) `availableToPush` (số gửi sàn) GIỮ kẹp 0 — không đổi hành vi đẩy tồn; (c) rà mọi chỗ đang đọc Có thể bán để lọc / đếm / cảnh báo "hết hàng" (so `=== 0` phải thành `<= 0`); (d) app mobile đi bản build sau. ✅ **Anh chốt thời điểm 23/12: "Làm chung Flash Sale"** — KHÔNG tách thành lát làm ngay; đổi hiển thị số âm đi cùng lát kho của tính năng Flash Sale (lúc cột Đang giữ có thêm phần sàn giữ để khách thấy luôn lý do). Chưa viết mã.

**Đối thủ (đọc trang công khai 23/12):**

| Bên | Cách làm | Nguồn |
| --- | --- | --- |
| **BigSeller** | Có mục "Promotion Reserved Inventory": On Hand = Allocated + Available + Promotion Reserved; **số đẩy lên gian có khuyến mãi = Promotion Reserved + Available**. Shopee tự đồng bộ đợt + phần giữ; **Lazada / TikTok / Tokopedia phải tạo tay**. Đợt đang chạy không sửa được phần giữ; tự tay nhả phần giữ "may lead to overselling"; có tùy chọn giữ thêm 24 giờ sau đợt | help.bigseller.pro mục 2722, 2724 |
| **Anchanto** | Từ 10/2022 tự đồng bộ phần Shopee giữ thành "Flash Sale – Stock Reservation" trong kho trung tâm; "remaining stock (total stock minus reserved stock)" dùng cho kênh khác; các sàn khác phải giữ tay | support.anchanto.com |
| **OneCart** | Có quy trình "Stock Reservation → During the Flash Sale → Post-Sale Stock Restoration" và một mục tên **"Don't Worry About Negative Quantities"** — chỉ đọc được TIÊU ĐỀ, nội dung trang không tải ra | getonecart.com/help |
| **Sapo** | Công thức công khai: Có thể bán = Tồn thực − Đã giữ (− dự phòng); số đồng bộ lên sàn = Có thể bán × % + **"kho ảo"** (cho hiện trên sàn NHIỀU hơn hàng thật); gợi ý phân bổ cố định theo sàn. Không thấy nói về phần Shopee giữ cho Flash Sale | sapo.vn (blog + cập nhật tính năng) |
| KiotViet, Nhanh, ShipXanh | Không tìm được trang nào nói về hai điểm này | — |

→ Hai bên quốc tế làm kho đa sàn nghiêm túc (BigSeller, Anchanto) đều làm đúng hướng mục 6.2: **giữ riêng phần khuyến mãi trong kho trung tâm, gian đang giữ nhận Available + phần giữ, kênh khác nhận phần còn lại; tự động chỉ cho Shopee** — khớp với số đo: TikTok không giữ tồn cho Flash Sale shop tự tạo. Chưa bên nào trong số đọc được kết hợp việc này với TẠO Flash Sale tự động + rào giá.

### 7.7 Khung giờ ngày thường KHÁC ngày sale (đo 23/12/2026 tối — anh: "Em cần kiểm tra lại khung giờ. khung giờ ngày thường và ngày sale trên sàn có thể khác nhau đó")

Một lệnh đọc `get_time_slot_id` cho 16 ngày tới trên gian nhà DarkMan (script tạm trên Shell worker, xong đã xóa, cây mã máy worker sạch). Sàn trả 120 khung của 14 ngày (24/12 → 06/01/2027).

| Loại ngày | Ngày trong cửa sổ đo | Khung (giờ Việt Nam) |
| --- | --- | --- |
| Ngày thường — 8 khung | 12 ngày còn lại | 00:00–02:00 · 02:00–09:00 · 09:00–12:00 · 12:00–15:00 · 15:00–17:00 · 17:00–19:00 · 19:00–21:00 · 21:00–24:00 |
| Ngày sale — 12 khung | **25/12** và **01/01** | 00:00–00:30 · 00:30–01:00 · 01:00–09:00 · 09:00–10:00 · 10:00–12:00 · 12:00–12:30 · 12:30–13:00 · 13:00–15:00 · 15:00–18:00 · 18:00–21:00 · 21:00–22:00 · 22:00–24:00 |

**Anh đúng: ngày sale KHÔNG phải "ngày thường thêm vài khung" mà là một bộ khung KHÁC HẲN.** Chỉ 0 / 8 khung ngày thường còn nguyên trong ngày sale (không khung nào trùng cả giờ bắt đầu lẫn giờ kết thúc); có khung chỉ dài 30 phút; hai ngày sale đo được dùng cùng một bộ 12 khung. Câu "ngày sale có thêm khung" ở mục 7.2 là SAI (lúc đó chỉ đếm số khung, không in từng khung).

**Hệ quả:**
- Một khung phải được nhận diện bằng **giờ bắt đầu + giờ kết thúc**, không bằng giờ bắt đầu. Bản dựng 23/12 sáng (`rules.ts › slotWindow`, `config.ts › cleanSlotHours`) khớp theo GIỜ BẮT ĐẦU → ngày sale sẽ ghép "12 giờ" vào khung 12:00–12:30 (30 phút), "15 giờ" vào 15:00–18:00, "21 giờ" vào 21:00–22:00, còn 17 và 19 giờ thì không có khung. **Đây là lỗi của bản dựng, chưa sửa** — sửa cùng lúc dựng lại theo mô hình chiến dịch.
- Với mô hình anh chốt (một chiến dịch = một khung giờ): chiến dịch "12:00–15:00 lặp lại mỗi ngày" KHÔNG chạy vào ngày sale vì hôm đó không có khung ấy. Muốn chạy ngày sale phải có chiến dịch cho khung của ngày sale → nút "Sao chép sang khung giờ khác" phải liệt kê cả khung ngày sale.
- Đề xuất của em (⏳ anh chưa chốt): bước chọn khung chia hai nhóm lấy từ số SÀN trả, "Ngày thường" và "Ngày sale (25/12, 01/01…)"; lặp lại = chạy vào MỌI ngày sàn mở đúng khung đó; khi sắp tới ngày sale mà gian chưa có chiến dịch cho khung ngày sale thì Hubsell nhắc trước, kèm nút sao chép. Không tự ghép chiến dịch ngày thường sang khung ngày sale (khung khác độ dài, và ngày sale shop thường đặt giá khác).
- Ngày nào là ngày sale chỉ biết được trong khoảng 15 ngày sàn trả khung → không viết cứng danh sách ngày, đọc từ sàn mỗi ngày.
- Chưa đo: ngày sale lớn (ngày đôi 1/1 đã có; 15, 25 hằng tháng thì mới thấy 25/12) có luôn dùng đúng bộ 12 khung này không; TikTok không có khung của sàn.

### 7.8 Phép thử sát giờ: tạo đợt trước giờ chạy 10 phút và 5 phút (đo 24/12/2026 16:44–17:01 — anh: "Em cứ thử đo trên darkman đi", "Đo lại đi em")

**Vì sao đo:** sàn giữ tồn từ lúc đợt được tạo, anh muốn đưa lên sát giờ ("lên trước 5 phút hoặc 10 phút") → phải biết sàn có nhận đợt tạo sát giờ không và các lệnh mất bao lâu.

**Cách đo:** script có lệnh GHI (để ở scratchpad, không vào repo) chạy trên máy worker, gian nhà …600269, một phân loại (item …3218, lá …787), tồn khuyến mãi 1, giới hạn mua 1, giá 75.000 → 67.500 đ, khung 17:00–19:00 (timeslot 535847548571791). Hai lần hẹn trước (đêm 23/12, 15:00 ngày 24/12) mất vì máy worker deploy lại.

| Giờ | Việc | Kết quả |
| --- | --- | --- |
| 16:44:01 | Đọc trước khi thử | tồn 65, sàn giữ 0, giá 75.000; khung chưa có đợt nào |
| 16:50:00 | MỐC 10 PHÚT: `create_shop_flash_sale` | được, 268 ms |
| 16:50:00 | `add_shop_flash_sale_items` gọi ngay | được ngay, tổng 0,9 giây kể từ lúc bắt đầu tạo, không thử lại |
| 16:50:05 | Đọc | tồn 65, sàn giữ 1; lá …787 status 1 (bật), tồn khuyến mãi 1; đợt ở danh sách "sắp chạy", status 1, 1 / 1 sản phẩm bật |
| 16:50:05 | `delete_shop_flash_sale` (đợt chưa chạy) | được |
| 16:50:10 | Đọc | tồn **66**, sàn giữ **1** — 5 giây sau khi xóa sàn chưa nhả xong (số đang chuyển tiếp) |
| 16:55:00 | MỐC 5 PHÚT: tạo lại + thêm | được, tạo 276 ms, tổng 0,9 giây |
| 16:55:05 | Đọc | tồn 65, sàn giữ 1; lá …787 status 1 |
| 17:01:00 | Đợt có chạy không | danh sách "đang chạy" có đợt, status 1, 1 / 1 bật; lá status 1; tồn 65, giữ 1, giá đang bán 67.500 |
| 17:01:01 | `update_shop_flash_sale` status 2 (tắt đợt đang chạy) | được |
| 17:01:06 | Đọc | tồn 65, sàn giữ 0, giá về 75.000 |
| 17:01:06 | `delete_shop_flash_sale` (đợt đang chạy đã tắt) | LỖI `shop_flash_sale_param_error` |

Lớp gọi sàn trong lượt: 16 lệnh, trung vị 110 ms, p95 513 ms, 0 lỗi, 0 lần vượt hạn mức.

**Kết luận (chắc — đo một gian, một phân loại, một khung):**
1. Sàn nhận đợt tạo trước giờ chạy 10 phút và 5 phút; đợt tạo ở mốc 5 phút vẫn chạy đúng giờ.
2. Tạo + thêm một phân loại mất ~1 giây. Lần này gọi thêm ngay sau khi tạo là được (22/12 phải chờ 10 giây) → hai lần đo hai kết quả, giữ thang thử lại.
3. Phân loại bật ngay sau khi thêm, không qua bước chờ duyệt, lúc đợt chạy vẫn bật.
4. Đợt đang chạy: TẮT được, nhả tồn + trả giá cũ trong 5 giây; KHÔNG xóa được. Đợt tắt nằm lại trong danh sách tới hết khung (dấu vết phép thử đêm 23/12 cũng vậy: đợt khung 00:00 ngày 24/12, đã kết thúc, status 2, 0 / 1 bật).
5. Xóa đợt chưa chạy: được, nhưng sàn nhả tồn KHÔNG đều — 22/12 trong 3 giây, 24/12 giây thứ 5 vẫn chưa. Mã không được đọc phần giữ một lần ngay sau khi gỡ rồi tin (đã sửa `run.ts › refreshReserved` 24/12).

**Chưa đo:** tạo dưới 5 phút trước giờ chạy; bật lại đợt đã tắt (status 1 sau status 2); thời gian nhả chậm nhất sau khi xóa; gỡ một sản phẩm khỏi đợt chưa chạy (`delete_shop_flash_sale_items`) thì nhả lúc nào; đợt nhiều sản phẩm / có phân loại bị từ chối; ngày sale.

### 7.9 Hiệu quả từng đợt: số đơn, đơn hủy, lợi nhuận (24/12/2026 ~21:15 — anh: "Có cách nào để lấy được hiệu quả của chiến dịch không? Kiểu xem chi tiết từng phiên chạy xem ra bao nhiêu đơn, hủy bao nhiêu, lợi nhuận bao nhiêu")

**Đã kiểm trong mã:** đồng bộ đơn Shopee đang xin `item_list` trong `get_order_detail` (`shopee/client.ts › orderDetailFields`) → `promotion_type` / `promotion_id` của từng dòng hàng về SẴN trong câu trả lời, lưu thêm không tốn lệnh gọi sàn nào. Hubsell hiện không lưu hai trường này. Dòng đơn (`OrderItem`) đã có: id lá sàn (`externalId`), giá bán lúc phát sinh đơn, giá niêm yết, số lượng. Dòng đợt (`flash_sale_sessions.payload`) đã có từng lá: giá khuyến mãi, tồn khuyến mãi, lãi ước tính mỗi cái.

**Rà API của sàn (anh 24/12 ~21:20: "Anh nghĩ em nên kiểm tra thêm từ API của sàn") — đọc tài liệu Shopee Open Platform bản đang đăng:**

| Chỗ | Có gì | Dùng được cho báo kết quả đợt |
| --- | --- | --- |
| `get_shop_flash_sale` / `_list` / `_items` | Trạng thái đợt, số sản phẩm, `remindme_count` (lượt nhắc), `click_count` (lượt bấm), mỗi phân loại `campaign_stock` + `stock` | KHÔNG có số đơn, số bán, doanh thu. Chỉ lấy được lượt nhắc + lượt bấm |
| Cả danh mục 519 lệnh | Báo cáo hiệu quả chỉ có cho quảng cáo, tiếp thị liên kết, video, livestream; `business_insights` chỉ mở cho Brazil | Sàn KHÔNG có lệnh báo kết quả theo đợt Flash Sale → phải tự gom từ đơn |
| `get_order_detail` › `item_list[]` | `promotion_type` + `promotion_id` (kiểu cũ, chỉ một khuyến mãi theo thứ tự ưu tiên, `flash_sale` ưu tiên THẤP nhất); `promotion_list[]` (mới hơn: mỗi dòng một khuyến mãi cấp sản phẩm + một cấp gói, có loại RIÊNG `in_shop_flash_sale` = Flash Sale của Shop, khác `flash_sale` / `brand_flash_sale` của sàn); `cancelled_qty`, `cancel_requested_qty`, `returned_qty`, `return_requested_qty`, `active_qty` theo từng dòng | CÓ — đây là đường chính. Hubsell đang gọi lệnh này với `item_list` nên các trường về sẵn |
| `get_escrow_detail` › `order_income.items[]` | Cũng có `promotion_list[]` cùng bộ loại; `activity_type` / `activity_id` chỉ cho combo và mua kèm | Có, nhưng không cần: đã có ở chi tiết đơn |
| `product.get_item_promotion` | Khuyến mãi đang / sắp chạy của sản phẩm + tồn đang giữ | Không có số bán |

**G4 ĐÃ ĐO (24/12 21:35, gian nhà …600269, script chỉ đọc để ở scratchpad, 1 lệnh danh sách + 3 lệnh sản phẩm đợt + 1 lệnh chi tiết đơn):** ba đợt đã chạy xong ngày 22/12; chỉ đợt 15:00–17:00 (mã …312539) có đơn mua đúng giá khuyến mãi: 1 đơn lúc 16:13, giá 249.000 (niêm yết 300.000), đang giao. Dòng đơn đó trả `promotion_type = flash_sale`, `promotion_id` = ĐÚNG mã đợt (`flash_sale_id`), và `promotion_list = in_shop_flash_sale:<mã đợt>`; không trùng `timeslot_id`. `cancelled_qty` = 0, `returned_qty` = 0 có trả về. → Ghép đơn vào đợt bằng MÃ CỦA SÀN được, và tách được Flash Sale của Shop với của sàn. Mức chắc: MỘT đơn, một gian.

Hai điều thấy thêm trong lượt đo:
- Đợt hết khung thì `enabled_item_count` về 0 và `campaign_stock` không cho biết đã bán bao nhiêu (đợt có 1 đơn vẫn hiện các phân loại 2/7, 50/54…) → không suy số bán từ lệnh đợt được.
- Đơn 17:34 hôm nay nằm trong khung đợt thử, đúng phân loại, nhưng `promotion_type` rỗng, `promotion_id` = 0: đợt đã bị TẮT lúc 17:01 nên là đơn giá thường. Tức mã trên đơn phản ánh đúng thực tế; còn "đơn trong khung + đúng phân loại" thì KHÔNG đủ để coi là đơn Flash Sale.

Chưa đo: đơn có nhiều khuyến mãi cùng lúc (mã giảm giá của shop + Flash Sale) thì trường kiểu cũ ghi gì; đơn bị hủy / hoàn một phần thì các ô số lượng theo dòng đổi thế nào; TikTok.

**TikTok (anh 24/12 ~21:45: "Với tiktok thì sao?") — rà tài liệu Partner Center 24/12; trường mã khuyến mãi trên đơn ĐÃ ĐO từ 29/10/2026 (xem dưới bảng):**

| Chỗ | Có gì | Dùng được không |
| --- | --- | --- |
| `Get Activity` / `Search Activities` | Cấu hình đợt (giá, giới hạn mua, trạng thái) | Không có số đơn, số bán, doanh thu |
| `Get Order Detail` › `line_items[]` | `sale_price`, `original_price`, `seller_discount`, `platform_discount`, lý do hủy theo dòng | KHÔNG có mã khuyến mãi / mã đợt trên dòng hàng |
| `Get Order Price Details` (`/order/202407/orders/{id}/price_detail`, 1 lệnh / đơn) | Mới thêm `line_items[].seller_funded_product_promotions[]`: `activity_id`, `discount_amount`, `discount_type` (COUPON / ACTIVITY) | Đúng thứ cần, nhưng thông báo của TikTok ghi "For the US Market". Hubsell ĐANG gọi lệnh này cho đơn đã có bản kê (`tiktok/price-detail.ts`, lấy mã giảm giá của shop) → nếu đơn VN cũng trả thì không tốn lệnh thêm. Phải đo trên đơn VN |
| Analytics (`Get Shop / Product / SKU Performance`) | Số theo ngày, giờ, sản phẩm, SKU, video, LIVE | Không có chiều "theo đợt khuyến mãi" |

**Đã đo rồi, em sót khi trả lời lần đầu (anh 24/12 ~22:00: "Tiktok em cần thử không?"):** ngày 29/10/2026, lúc làm tách mã giảm giá TikTok, đã gọi `price_detail` trên khoảng 20 đơn thật của nhiều gian, có đơn mang giảm giá của shop — payload Việt Nam KHÔNG có `seller_funded_product_promotions` (`DONG-TIEN-TONG-GIA-TRI-SAN-PHAM-KHAO-SAT-29-10.md` dòng "Payload VN không có…"; script `backend/scripts/tiktok-price-detail-probe.ts`). Thông báo của TikTok về trường này (đăng sau đó, đầu tháng 11) cũng ghi chỉ cho thị trường Mỹ. → KHÔNG cần thử lại lúc này.

Kết luận TikTok: hiện không có mã đợt trên đơn VN. Khi làm Flash Sale TikTok: (1) chạy lại script trên một lần (chỉ đọc, ~20 lệnh một gian) để xem TikTok đã mở trường đó cho VN chưa; (2) chưa mở thì ước theo khung giờ của đợt + SKU + giá bán = giá của đợt, và ghi rõ trên màn là số ước. Việc này xếp sau khi TikTok được bật scope Promotion Modify.

**ĐÃ DỰNG Ở LOCAL 24/12 ~21:50 (anh: "Rà soát xong cứ dựng local em nhé") — phần Shopee, theo đề xuất dưới đây với một chỗ đổi:** tính lúc đọc bằng một câu gom thay cho "worker tính rồi ghi vào dòng đợt" (đơn hủy / hoàn tới sau, số lưu sẵn sẽ cũ). Hiện trạng + định nghĩa từng con số: `FLASH-SALE-TU-DONG.md` mục 7b.

**Đề xuất (anh chưa chốt):**
1. (SỬA sau khi đo G4) Ghép đơn vào đợt bằng MÃ CỦA SÀN: lưu trên dòng đơn Shopee mã đợt lấy từ `promotion_list` loại `in_shop_flash_sale` (không có thì lấy `promotion_type = flash_sale` + `promotion_id`), lúc đồng bộ đơn, 0 lệnh gọi thêm. Đơn của đợt = dòng đơn có mã đợt trùng `platformId` của dòng đợt.
2. Đơn ĐÃ về trước khi có cột mới (và đợt khách tự tạo tay) thì không có mã → không điền bù bằng cách gọi lại sàn; chỉ báo kết quả cho đợt chạy sau khi lên bản này. Cách ghép bằng khung giờ + lá + giá chỉ giữ làm phép kiểm chéo trong test.
3. Số hiện cho mỗi đợt: số đơn, số cái bán / số cái đặt cho đợt, doanh thu, đơn hủy + hoàn, lãi (ước tính lúc đầu theo đúng công thức rào không lỗ, đổi sang số thật khi đơn quyết toán — `lib/net-profit.ts`); thêm lượt nhắc + lượt bấm của sàn (`remindme_count`, `click_count`, 1 lệnh đọc / gian sau khi đợt hết).
4. Quy mô: KHÔNG tính lúc khách mở màn. Worker tính một lần khi đợt hết rồi tính lại vài mốc (đơn hủy và quyết toán tới sau), ghi số vào dòng đợt; câu truy vấn bó theo gian + khoảng giờ của khung.

## 8. Lộ trình đề xuất + việc chờ anh

| Lát | Nội dung | Điều kiện mở |
| --- | --- | --- |
| 0 | Script đo G1–G7 (ĐÃ VIẾT, mục 7.1) → chạy trên gian nhà, ghi kết quả vào tệp này | Anh cho commit + push script rồi cho chạy |
| 1 | Shopee: bảng cấu hình theo gian + worker cuốn chiếu + rào giá + nhật ký; **chạy bóng** (tính và ghi sẽ tạo gì, chưa gửi lệnh ghi) | G1–G3 đạt |
| 2 | Shopee bật thật trên gian nhà → mở cho khách | Anh soi bản chạy bóng |
| 3 | TikTok: bật scope Promotion Modify + hộp nhắc Kết nối lại + Republish | Scope đã bật 25/12; LIVE `78e3b22d` 12:15 26/12/2026 ở chế độ chạy thử (hiện trạng `FLASH-SALE-TU-DONG.md` mục 7c), chưa đo trên gian thật; Republish chưa dùng |
| 4 | Lazada | G6 đạt |
| 5 | Báo kết quả từng đợt (lưu mã khuyến mãi trên dòng đơn) | Sau lát 2 |

**Chờ anh chốt:**
1. Có làm không, và có đồng ý thứ tự Shopee → TikTok → Lazada.
2. Cho chạy lát 0 trên gian nào (DarkMan / ANO / and.not.or).
3. ~~TikTok: bật scope Promotion Modify bây giờ hay đợi tới lát 3~~ — ĐÃ BẬT 16:34 25/12/2026 (Sửa đổi khuyến mãi, `seller.promotion.write`, Scope ID 435012); chi tiết `FLASH-SALE-TU-DONG.md` mục 9.
4. Tính năng nằm ở gói nào / có thu thêm không (BigSeller khóa ở VIP).
5. Nếu anh có ảnh / video màn "Flashsale tự động" của ShipXanh từ khách thì gửi em — phần đối thủ hiện chỉ dựa vào trang công khai.

## 9. Quy mô — anh Trung 21/12: "Nếu giả sử có 1 triệu gian dùng cùng lúc có ảnh hưởng tới mô hình lớn không"

**Trả lời ngắn:** có thêm tải, nhưng KHÔNG làm đổi bốn trụ của `KIEN-TRUC-QUY-MO-TRIEU-DON.md`. Nó là thêm một làn việc cùng cỡ với làn đẩy tồn. Điều kiện: dựng đúng khuôn có sẵn ngay từ lát 1 (bảng dưới), không dựng kiểu "mỗi khung một việc trong hàng đợi".

**Con số (ước — giả định 6 khung Shopee / ngày, 2 lệnh ghi mỗi khung mỗi gian). ⚠️ Đo 21/12 (mục 7.2): thật là 8 khung / ngày, ngày sale 12 → các số Flash Sale dưới đây nhân 1,33; kết luận không đổi:**

| | Mốc thiết kế (100.000 gian) | 1 triệu gian (gấp 10 mốc thiết kế) |
| --- | --- | --- |
| Lệnh ghi Flash Sale lên Shopee | 1,2 triệu / ngày ≈ 14 / giây | 12 triệu / ngày ≈ 139 / giây |
| So với lệnh đẩy tồn (số thiết kế) | 3 triệu / ngày | 30 triệu / ngày |
| So với sự kiện sàn đổ về (số thiết kế) | 5 triệu / ngày | 50 triệu / ngày |
| TikTok (Republish ≤ 3 ngày một lần) | dưới 1 / giây | ≈ 4 / giây |

1 triệu gian là gấp 10 mốc thiết kế của cả hệ thống — ở mức đó đơn, webhook, đẩy tồn đều phải thêm máy theo nguyên tắc 8, và Flash Sale chỉ chiếm chừng 40 % của riêng làn đẩy tồn. Nó không phải thứ gãy trước.

**Ba chỗ Flash Sale khác các làn hiện có, phải thiết kế từ đầu:**

1. **Cả triệu gian cùng chung giờ.** Khung giờ Shopee do sàn định, mọi gian như nhau → nếu ai cũng tạo "ngay trước khung" thì lệnh dồn vào cùng vài phút. Cách chịu: mỗi gian một độ lệch ngẫu nhiên cố định, rải việc tạo ra suốt khoảng dẫn trước. Khoảng dẫn trước là MỘT con số cấu hình: ít gian thì 1–2 khung (đúng đề xuất mục 6.2), nhiều gian thì nới tới ~24 giờ; không bao giờ tạo sẵn cả tháng.
2. **Trần gọi của Shopee là theo APP, dùng chung với đơn và tồn.** Shopee không công bố số. Nếu làn Flash Sale ăn hết trần thì đồng bộ đơn + đẩy tồn của MỌI khách chậm theo, và 429 kéo dài thì Shopee dọa khóa cả app. Nên: Flash Sale đi qua lớp gọi sàn có sẵn (`marketplace-gateway` + `api_rate_keys`) ở làn ưu tiên THẤP NHẤT, có cầu dao riêng; dính 429 hoặc trễ hạn thì **bỏ khung đó** (mất một khung không hại gì), không thử lại dồn dập; số khung bị bỏ hiện cho khách + đếm lên HQ (nguyên tắc 3, không trần im lặng). Đường lui khi thật sự chạm trần: tách app loại Marketing riêng (loại này có trong danh sách quyền của mô-đun) như đã tách Hubsell Ads — đổi lại khách phải ủy quyền thêm một lần; CHƯA cần, chỉ ghi để biết có đường.
3. **Flash Sale sinh đơn dồn vào đầu khung.** Đây là tải gián tiếp rơi đúng vào điểm đang mở của chặng 1 (webhook tranh kết nối với báo cáo, `P2028`). Việc đó đã có trong kế hoạch lớn, không thuộc tính năng này; chỉ ghi để lúc đo biết đỉnh webhook sẽ bám theo giờ khung.

**Khuôn phải dùng (đều đã có trong mã):**

| Việc | Khuôn | Không làm |
| --- | --- | --- |
| Lịch chạy | "Vé theo gian": một dòng cấu hình / gian có cột giờ chạy kế, worker nhặt dòng tới hạn bằng `SKIP LOCKED` (như `sync-lanes.ts`) | Đẩy mỗi khung mỗi gian một việc vào pg-boss (6 triệu việc / ngày ở 1 triệu gian; bài học lát 4.1) |
| Nhật ký | Dòng cấu hình giữ kết quả lượt gần nhất; bảng nhật ký chỉ ghi lượt HỎNG / bị bỏ + có hạn giữ | Mỗi khung một dòng giữ mãi (ở mốc thiết kế đã là 600 nghìn dòng / ngày, bằng 60 % số đơn) |
| Rào giá | Tỷ lệ phí của gian tính một lần / ngày từ sổ cái rồi lưu vào dòng cấu hình | Worker quét bảng đơn mỗi lượt (bài học 15/11) |
| Hỏi khung giờ | Nếu G7 đúng: hỏi một lần / ngày cho cả hệ thống | Mỗi gian tự hỏi (thêm 1 triệu lệnh / ngày) |
| Khóa, bộ đếm | Ở database | Biến trong RAM (`no-module-state.test.ts` sẽ đỏ) |

**TikTok nhẹ hơn hẳn:** hạn mức tính theo từng cặp App × gian nên tự lớn theo số gian, giờ chạy do mình đặt nên rải được, và Republish chỉ một lệnh cho mỗi đợt ≤ 3 ngày.

**Chưa biết, không đoán:** trần theo app của Shopee cho mô-đun này (không công bố; ticket trần 429 đã đóng, không hỏi lại), số khung / ngày thật, thời gian một lệnh `add_shop_flash_sale_items` với đợt nhiều sản phẩm.

## 10. Đã kiểm / chưa kiểm

- **Đã đọc tận nguồn 21/12/2026:** tài liệu 11 lệnh Shopee (tham số, mã lỗi, loại app, ngày ra); tài liệu Create / Update Products / Republish / Deactivate / Search + trang Promotion overview, Access scope, Rate limits, webhook 39 của TikTok; tài liệu 6 lệnh Lazada; trang chủ + bài Flash Sale của ShipXanh; bài BigSeller 20/05/2026 và 18/02/2025.
- **Đã đo trên gian thật 21/12 (mục 7.2):** Shopee G1, G2 (số khung, tầm xa), G7 trên DarkMan + ANO.
- **Đã đo 22/12 (mục 7.3, tạm — đợt cài dở):** G3 trên DarkMan.
- **Đã đo 22/12 (mục 7.4):** quét 217 gian Shopee đang nối — 41 gian đang dùng Flash Sale của Shop; trần 10 sản phẩm / đợt; G3 trên 4 gian khách: tồn khuyến mãi nằm TRONG `seller_stock`, sàn giữ cộng dồn mọi đợt tạo sẵn.
- **Chưa làm:** đo G4, lệnh ghi tồn khi sàn đang giữ tồn, tìm gốc việc anh không cài được số lượng cho sản phẩm đã nối kho; gọi thử lệnh GHI của bất kỳ sàn nào; chạy phần TikTok (G5) và Lazada (G6) của script; xem lại Console TikTok / Lazada để xác nhận scope đang bật (Chrome không phản hồi hộp xin quyền trong phiên này); dùng thử ShipXanh; đọc trang hướng dẫn Flash Sale trong Kênh người bán của ba sàn; đo số khách Hubsell đang chạy Flash Sale.
