# Tạo Flash Sale tự động — khảo sát API ba sàn + hướng làm

> 21/12/2026 — anh Trung: "cần em khảo sát ngay để bổ sung cho một tính năng mới 'Tạo flash sale tự động'. Phần này bên shipxanh họ có cho tất cả các sàn… kiểm tra một cách nghiêm túc, kỹ xem có các API hỗ trợ không? Và Hubsell có thể làm gì để hiệu quả hơn không?"
>
> **CHƯA CODE tính năng.** Tệp này là khảo sát + đề xuất, chờ anh chốt mục 8. Đã có script đo chỉ đọc (mục 7.1), chưa chạy.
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
| **G2** số khung / ngày | **8 khung / ngày thường, phủ kín 24 giờ:** 00–02, 02–09, 09–12, 12–15, 15–17, 17–19, 19–21, 21–24. Ngày 25/12 có **12 khung** | Đo thật, 7 ngày tới |
| **G2** lấy xa được bao nhiêu | Xin 30 hay 90 ngày đều chỉ trả **133 khung, xa nhất 05/01/2027 = 15,4 ngày tới** → qua API KHÔNG tạo sẵn "cả tháng" được, tối đa ~15 ngày | Đo thật |
| **G7** mã khung có chung giữa các gian | **CÓ.** 60 / 60 `timeslot_id` của 7 ngày giống hệt nhau giữa hai gian → hỏi khung một lần cho cả hệ thống | Đo thật trên 2 gian cùng chủ; chưa thử gian khác ngành hàng |
| **G2** trần sản phẩm mỗi đợt | CHƯA ĐO — hai gian không có đợt nào | — |
| **G3** tồn khuyến mãi so với `seller_stock` | CHƯA ĐO — `get_shop_flash_sale_list` ±30 ngày trả tổng 0 ở cả hai gian | — |
| **G4** mã khuyến mãi trên dòng đơn | CHƯA ĐO — cùng lý do | — |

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

## 8. Lộ trình đề xuất + việc chờ anh

| Lát | Nội dung | Điều kiện mở |
| --- | --- | --- |
| 0 | Script đo G1–G7 (ĐÃ VIẾT, mục 7.1) → chạy trên gian nhà, ghi kết quả vào tệp này | Anh cho commit + push script rồi cho chạy |
| 1 | Shopee: bảng cấu hình theo gian + worker cuốn chiếu + rào giá + nhật ký; **chạy bóng** (tính và ghi sẽ tạo gì, chưa gửi lệnh ghi) | G1–G3 đạt |
| 2 | Shopee bật thật trên gian nhà → mở cho khách | Anh soi bản chạy bóng |
| 3 | TikTok: bật scope Promotion Modify + hộp nhắc Kết nối lại + Republish | Anh quyết bật scope |
| 4 | Lazada | G6 đạt |
| 5 | Báo kết quả từng đợt (lưu mã khuyến mãi trên dòng đơn) | Sau lát 2 |

**Chờ anh chốt:**
1. Có làm không, và có đồng ý thứ tự Shopee → TikTok → Lazada.
2. Cho chạy lát 0 trên gian nào (DarkMan / ANO / and.not.or).
3. TikTok: bật scope Promotion Modify bây giờ (để gian mới ủy quyền có sẵn quyền) hay đợi tới lát 3.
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
