# Hàng đặt trước — khảo sát API 3 sàn (18/12/2026)

> Anh Trung 18/12: "Hubsell hiện tại chưa phân biệt đâu là hàng đặt trước trên sàn… khảo sát API của 3 sàn
> xem sàn có cung cấp loại API này để phân biệt hay không?"
> Trạng thái: **lát 1–4 LIVE 18/12 15:37 `bf2a9ad2` (máy chủ + web); app chưa OTA; hiện trạng + việc còn lại ở mục 11.** Mục 1–6 = đọc tài liệu (18/12 trưa). **Mục 7 = đo trên
> gian thật 18/12 chiều — SỬA kết luận về TikTok ở mục 1 và 2.2: đơn đặt trước TikTok VN CÓ dấu trên từng dòng
> hàng (`sku_type = PRE_ORDER`).** Mục 8 = mã vận đơn Shopee. Mục 9 = thiết kế đề xuất, chờ anh chốt.

## 1. Kết luận ngắn

| | Sản phẩm có cờ "đặt trước"? | Đơn / dòng đơn có cờ "đặt trước"? | Tín hiệu thay thế trên đơn (Hubsell ĐÃ nhận, đang bỏ đi) |
|---|---|---|---|
| **Shopee** | **Có** — `pre_order.is_pre_order` + `days_to_ship` (cấp sản phẩm; cấp phân loại chỉ gian trong danh sách trắng) | `get_order_detail`: không. **Nhưng CÓ ở lệnh theo KIỆN: `get_package_detail.is_pre_order`** + bộ lọc `search_package_list.is_pre_order` (mục 8, đã gọi thử trên prod) | `days_to_ship` (số ngày chuẩn bị hàng) + `ship_by_date` của đơn — trường mặc định của `get_order_detail`; luật Shopee VN: hàng thường 2 ngày, đặt trước 5–15 ngày |
| **TikTok** | **Có** — `skus[].pre_sale.type = "PRE_ORDER"` (theo TỪNG SKU), SEA 3–30 ngày; chỉ có ở lệnh chi tiết sản phẩm | **CÓ, trên từng DÒNG HÀNG: `line_items[].sku_type = "PRE_ORDER"`** (đo đơn thật 18/12, mục 7 — tài liệu ghi trường này "đã bỏ" nhưng sàn vẫn trả). `order_type` của đơn vẫn `NORMAL` | `rts_sla_time` = giờ đặt + số ngày chuẩn bị + 2 (đo thật, mục 7) |
| **Lazada** | **Có** — thuộc tính sản phẩm `preorder_enable` (ghi) / `preorder` (đọc) = Yes/No + `preorder_days` (cấp sản phẩm) | **Không** (`order_type = "PreSale"` là bán đặt cọc, KHÁC hàng đặt trước) | `sla_time_stamp` của từng dòng (`/orders/items/get`) |

**Tóm lại (đã sửa sau khi đo, mục 7): TikTok VN gắn nhãn đặt trước lên TỪNG DÒNG HÀNG của đơn; Shopee và
Lazada không gắn nhãn lên đơn.** Cả ba sàn đều gắn nhãn ở sản phẩm,
và trên đơn đều có HẠN chuẩn bị hàng — đơn đặt trước có hạn dài hơn hẳn (theo nguồn bên thứ ba khoảng
7–30 ngày, hàng thường 1–3 ngày; Shopee cho số ngày đúng của từng ngành qua API, mục 2.1). Hubsell đã nhận các trường hạn này
trong những lệnh đang gọi, nhưng chưa lưu → **phân biệt được mà không tốn thêm lệnh gọi sàn** (cách A,
mục 4), miễn là giả thuyết ở mục 5 đúng trên đơn thật.

Mức chắc: mọi dòng ghi "tài liệu" = đọc trang chính thức của sàn 18/12/2026. Dòng ghi "bên thứ ba" / "suy
luận" thì chưa phải lời sàn.

## 2. Chi tiết từng sàn

### 2.1 Shopee (open.shopee.com, đọc 18/12)
- `v2.product.get_item_base_info` → `pre_order { is_pre_order: boolean, days_to_ship: int32 }` — cấp sản phẩm. (tài liệu)
- `v2.product.get_model_list` → mỗi phân loại cũng có `pre_order { is_pre_order, days_to_ship }`, ghi "Only whitelisted users can use". (tài liệu)
- `v2.product.update_item` → ghi được `pre_order` (bắt buộc cả hai trường khi gửi). (tài liệu)
- `v2.product.get_item_limit` → `dts_limit.days_to_ship_limit { min_limit, max_limit }` (khoảng đặt trước của ngành) + `dts_limit.non_pre_order_days_to_ship` (số ngày hàng thường của ngành). **Đây là ngưỡng có căn cứ để tách đơn, thay vì em tự chọn số.** (tài liệu)
- `v2.order.get_order_detail` → KHÔNG có trường pre-order nào (soát mọi trường + mọi giá trị `response_optional_fields`, cả `item_list[]`). Có `days_to_ship` (int32, "Shipping preparation time set by the seller when listing item") và `ship_by_date` — cả hai là trường **mặc định**, Hubsell gọi lệnh này cho mọi đơn nên đã nhận sẵn. (tài liệu)
- `get_order_list` / `get_shipment_list`: không có bộ lọc đặt trước. Push: không có loại nào về đặt trước. (tài liệu)
- Đơn trộn hàng thường + hàng đặt trước: đơn chỉ có MỘT `days_to_ship` → nhiều khả năng lấy số lớn nhất (suy luận, Sapo mô tả đúng vậy — bên thứ ba).
- Khoảng ngày ở VN: Shopee PH 7–30 ngày; BigSeller VN: đặt trước từ 7 ngày, quá 15 ngày bị tính vi phạm (bên thứ ba). Nguồn chắc là `get_item_limit` theo ngành.

### 2.2 TikTok Shop (partner.tiktokshop.com, bản 202309 trở lên, đọc 18/12)
- Get Product / Create / Edit (`202309`, Edit mới `202509`) → `skus[].pre_sale { type: "PRE_ORDER", fulfillment_type { handling_duration_days, release_date } }` — **theo SKU**. "UK, EU, SEA, JP, LATAM: chỉ PRE_ORDER, `handling_duration_days` 3–30 ngày lịch". Không có `pre_sale` = hàng thường. (tài liệu)
- Get Order Detail / Search Orders → `order_type`: mọi vùng `NORMAL`, `ZERO_LOTTERY`, `AUCTION`; **chỉ Mỹ** `PRE_ORDER`, `MADE_TO_ORDER`, `BACK_ORDER`. `release_date`, `handling_duration` cũng chỉ cho các loại đó. `line_items[].sku_type` đã bị bỏ (deprecated), thay bằng `order_type`. Không có `is_pre_order`, không có hạn riêng từng dòng. (tài liệu, changelog ~05/2025 "US market: Pre-order…")
- `rts_sla_time` (hạn shop sẵn sàng giao), `shipping_due_time`, `collection_due_time` — cấp đơn, không phải cờ đặt trước, nhưng đơn đặt trước nhiều khả năng có hạn xa hơn (suy luận). Hubsell đã khai các trường này ở kiểu `TikTokOrder` (`integrations/tiktok/client.ts`) nhưng không lưu.
- `is_on_hold_order` / `ON_HOLD`: KHÔNG phải cờ đặt trước (ở Mỹ đơn đặt trước có qua ON_HOLD, VN không có tài liệu). Search Orders không lọc được theo `order_type`. Webhook không có sự kiện đặt trước. (tài liệu)
- **Chưa biết:** đơn đặt trước ở VN có trả `order_type` khác `NORMAL` hay `sku_type` cũ không — phải xem đơn thật.

### 2.3 Lazada (open.lazada.com, đọc 18/12)
- Thuộc tính sản phẩm (hướng dẫn tạo sản phẩm, cập nhật 15/07/2026): `preorder_enable` = Yes/No, `preorder_days` = số ngày xử lý (khoảng do Lazada đặt) — **cấp sản phẩm, không theo SKU**. Khi ĐỌC (`/products/get`, `/product/item/get`) mẫu trả về khóa tên `preorder` (không phải `preorder_enable`) + `preorder_days` — chỉ có trong mẫu, không nằm trong bảng trường chính thức. (tài liệu, có điểm lệch tên)
- `/orders/items/get` (Hubsell đang gọi): `order_type` = Normal / **PreSale** / Coupon / O2O / InStoreO2O — "PreSale" đi kèm `stage_pay_status` (chưa trả cọc / chưa trả phần còn lại) → là **bán đặt cọc**, không phải hàng đặt trước (suy từ chữ tài liệu). `sla_time_stamp` (hạn giao, ISO 8601) — tín hiệu gián tiếp. `fulfillment_sla` (mẫu "NEXT_DAY") — không có danh sách giá trị, có thể chứa giá trị đặt trước, chưa kiểm. `promised_shipping_time` tài liệu cũ ghi "Not used". (tài liệu)
- Push (`message_type 0`) chỉ có trạng thái đơn, không có đặt trước. Không thấy changelog nào 2023–2026. (tài liệu)

## 3. Hiện trạng Hubsell (đọc mã 18/12)
- Không có cột / trường nào về đặt trước ở `Order`, `OrderItem`, `ChannelProduct` (grep `pre_order|preorder|pre_sale|days_to_ship` trong `backend/src`: 0 chỗ).
- Không lưu nguyên gói đơn của sàn → **không có dữ liệu cũ để đếm** bao nhiêu đơn đặt trước, phải đo bằng gọi sàn (mục 5).
- Các lệnh đang gọi đã trả sẵn tín hiệu: Shopee `get_order_detail` (`days_to_ship`, `ship_by_date`), TikTok `GET /order/202309/orders` (`rts_sla_time`, `shipping_due_time`, `order_type`), Lazada `/orders/items/get` (`sla_time_stamp`, `order_type`, `fulfillment_sla`).

## 4. Hai cách phân biệt (đề xuất, chưa chốt)

| | A. Theo HẠN trên đơn | B. Theo CỜ trên sản phẩm |
|---|---|---|
| Nguồn | Shopee `days_to_ship` > `non_pre_order_days_to_ship` của ngành; TikTok `rts_sla_time` − giờ đặt; Lazada `sla_time_stamp` − giờ đặt | Shopee `pre_order.is_pre_order`, TikTok `skus[].pre_sale`, Lazada `preorder` |
| Lệnh gọi sàn thêm | **0** (trường có sẵn trong lệnh đang gọi) | Cần kiểm lượt kéo danh mục hiện có đã trả trường này chưa; nếu chưa thì thêm lệnh theo số sản phẩm |
| Đúng lúc đặt đơn? | Đúng — hạn đóng băng lúc đặt | Sai lệch nếu shop tắt / bật đặt trước sau khi đơn về |
| Đơn trộn | Cả đơn tính đặt trước (một hạn chung) | Chỉ ra được từng dòng |
| Ngưỡng | Shopee có số chuẩn của ngành từ API; TikTok / Lazada phải tự đặt (ví dụ hạn ≥ 5 ngày) → phải nói rõ là mặc định tự chọn | Không cần ngưỡng |

Em nghiêng **A làm nền, B bổ sung nhãn từng dòng nếu cần**: A không tốn lệnh gọi, đúng với lúc đặt, và đúng cách
Seller Center hiển thị (theo hạn chuẩn bị hàng). Đối thủ Sapo (thông báo 06/11/2026, bên thứ ba, em chưa xem
màn thật) làm nhóm "Đặt trước" cho Shopee theo đúng kiểu A, ngưỡng "từ 3 ngày", đơn trộn tính cả đơn — không làm Lazada.
(Sửa 18/12 chiều: với TikTok Sapo soi từng sản phẩm trong đơn, không theo hạn — xem mục 7.1.)

## 5. Giả thuyết phải kiểm trên đơn thật trước khi code
1. Shopee: đơn có sản phẩm đặt trước → `days_to_ship` của đơn = số ngày đặt trước (≥ 7), đơn thường = 1–3.
2. Shopee: đơn trộn → `days_to_ship` = số lớn nhất.
3. TikTok VN: đơn đặt trước → `order_type` vẫn `NORMAL` (hay có giá trị khác?); `rts_sla_time` − `create_time` ≈ `handling_duration_days` của SKU.
4. Lazada VN: đơn đặt trước → `sla_time_stamp` xa hơn hẳn; `fulfillment_sla` có giá trị riêng không.
5. Danh mục: lệnh kéo sản phẩm hiện có của ba sàn đã trả sẵn cờ đặt trước chưa (để biết B tốn bao nhiêu lệnh).

Cách kiểm: script chỉ đọc kiểu `backend/scripts/shopee-booking-probe.ts`, chạy trên Render shell worker, cần
**1–2 mã đơn đặt trước mỗi sàn** của khách (hoặc tên gian có sản phẩm đặt trước). Ước tính ≤ 10 lệnh gọi sàn mỗi
gian, không ghi database.

## 6. Chờ anh
- Mã đơn đặt trước thật (mỗi sàn 1–2 đơn) để chạy mục 5.
- Anh muốn phân biệt để làm gì: lọc / nhóm "Đặt trước" ở Xử lý đơn, không tự chuẩn bị hàng đơn đặt trước, hay
  cảnh báo hạn — mỗi mục đích dùng tín hiệu hơi khác.

## 7. Đo trên gian thật (18/12/2026 chiều) — anh Trung: "Khách này nói ở Sapo có hàng đặt trước. Em kiểm tra lại đi xem tiktok có không"

Cách đo: lệnh chỉ đọc gõ trong Shell worker trên Render, dùng đúng hàm đọc sàn của Hubsell
(`fetchOrders`, `searchProducts`, `getProduct`), trên MỘT khách anh nêu (1 gian TikTok ≈ 49 nghìn đơn,
1 gian Shopee ≈ 4,3 nghìn đơn). Không ghi database, không đổi gì trên sàn. Tổng lệnh gọi TikTok ≈ 250
(184 lần đọc chi tiết sản phẩm — đọc hai lượt 92 sản phẩm —, còn lại là tìm đơn), Shopee 18.

### 7.1 TikTok — CÓ đặt trước ở VN, và đơn CÓ mang dấu
- Gian có 92 sản phẩm đang bán / 874 SKU. **3 sản phẩm, 40 SKU đang bật đặt trước** (`skus[].pre_sale =
  { type: "PRE_ORDER", fulfillment_type: { handling_duration_days: N } }`), N = 3 (2 SKU), 5 (1), 7 (18),
  9 (5), 14 (14). Một sản phẩm bật cả 17 / 17 SKU, một bật 19 / 21, một bật 4 / 16 → **cờ theo từng SKU (lá),
  không theo sản phẩm.**
- Lệnh tìm sản phẩm (`products/search`) KHÔNG trả `pre_sale` (SKU chỉ có `id, inventory, price, seller_sku`);
  phải đọc chi tiết từng sản phẩm (`GET /product/202309/products/{id}`) mới thấy.
- **Đơn mới 3 ngày gần nhất: 193 đơn đặt trước** (trong 500 đơn mới nhất). Trên các đơn này:
  - `order_type = "NORMAL"` (đúng như tài liệu: PRE_ORDER chỉ Mỹ);
  - **`line_items[].sku_type = "PRE_ORDER"` ở 193 / 193 đơn** — tài liệu ghi trường này "deprecated" nhưng sàn
    VN vẫn trả. Đơn thường trả `sku_type = "NORMAL"` (400 đơn cũ nhất trong 10 ngày: 400 / 400);
  - **`rts_sla_time` − giờ đặt = số ngày chuẩn bị + 2**: 14 ngày → +16, 9 → +11 (một đơn +10), 7 → +9,
    3 → +5. Đơn thường: +0 / +1 ngày. `collection_due_time`, `tts_sla_time` đi cùng `rts_sla_time`;
  - `shipping_due_time` KHÔNG có trên đơn đặt trước (đơn thường có, = giờ đặt + 3 ngày);
  - `is_on_hold_order = false`, không có `release_date` / `handling_duration` cấp đơn;
  - mã vận đơn: đơn Chờ giao (`AWAITING_SHIPMENT`) chưa có mã; sang Chờ lấy / Đang giao có mã 12 ký tự —
    giống đơn thường.
- **Cờ ở sản phẩm là trạng thái HIỆN TẠI, không phải lúc đặt:** ba sản phẩm trên được shop sửa 16–18/12. 159
  đơn cũ hơn (đặt trước khi shop bật) của CHÍNH các SKU đó trả `sku_type = NORMAL`, hạn 0–1 ngày. → Nối đơn
  với danh mục để suy ra "đặt trước" sẽ gắn nhầm đơn cũ; phải lấy dấu sàn đóng trên dòng đơn lúc đặt.
- Hubsell đã khai sẵn `sku_type` ở kiểu `TikTokLineItem` và `rts_sla_time` ở `TikTokOrder`
  (`integrations/tiktok/client.ts`), hiện bỏ đi không lưu → **0 lệnh gọi thêm để nhận biết.**
- Khớp với thông báo Sapo 06/11/2026 (đã đọc lại nguyên văn): với TikTok, Sapo "kiểm tra từng sản phẩm trong
  đơn", trước đó "luôn hiện mức cố định 14 ngày" — tức họ cũng nhận ra đơn đặt trước từ dòng hàng, rồi mới
  lấy số ngày ở sản phẩm. Em đã ghi sai ở mục 4 rằng Sapo làm TikTok theo hạn trên đơn.

### 7.2 Shopee — gian của khách này không có đơn đặt trước
- 600 đơn 14 ngày gần nhất: `days_to_ship = 2` ở 600 / 600; `ship_by_date` − giờ đặt = 0–3 ngày.
- Mã vận đơn Hubsell đang lưu của các đơn này (đơn thường): SPX 17 ký tự "SPXVN…" (đa số), SPX 15 ký tự
  "VN26…" (2 đơn), GHN 8 ký tự "GR…", Viettel Post 24 ký tự "SHOPE…". Đơn chưa Chuẩn bị hàng: chưa có mã.
- **Chưa có đơn đặt trước Shopee thật nào để đo.** Em định tìm gian Shopee khác có đơn chờ giao lâu bất
  thường, nhưng bước đó đọc đơn của khách khác bằng token của họ — công cụ chặn (ngoài phạm vi anh giao),
  em không đi vòng. Cần anh chỉ một gian / mã đơn Shopee đặt trước, hoặc cho phép quét.
- Bảng `shopee_webhook_logs` không có dòng báo mã vận đơn (loại 4) nào của gian này trong 12 ngày → không
  rút được "mã có đổi không" từ dữ liệu sẵn có.

## 8. Shopee — mã vận đơn của đơn đặt trước (18/12/2026 chiều) — anh Trung: "khi ra đơn hàng đặt trước có mã vận đơn thế nào? độ dài ký tự có khác không? Và khi gửi đi mã có thay đổi không?"

Nguồn: tài liệu open.shopee.com + trang hỗ trợ người bán banhang.shopee.vn (đọc 18/12) + đo 12 kiện thật của
gian Shopee ở mục 7.2 (đều là đơn thường). Kiện đặt trước thật đo sau đó ở **mục 10** (39 kiện, chưa kiện nào
có mã vận đơn vì shop chưa bấm Chuẩn bị hàng) — các dòng ghi "chưa đo" dưới đây vẫn đúng với phần mã vận đơn.

| Câu hỏi | Trả lời | Mức chắc |
|---|---|---|
| Đơn đặt trước vừa về có mã vận đơn chưa? | **Chưa.** Shopee chỉ cấp mã SAU khi shop bấm Chuẩn bị hàng (`ship_order`), mã do hãng cấp, có thể trễ vài phút. Đơn thường cũng vậy | tài liệu `get_tracking_number` + FAQ + bài 8156; đo: kiện chưa chuẩn bị không có mã |
| Độ dài / dạng mã có khác đơn thường không? | **Không thấy khác.** Dạng mã theo HÃNG, không theo loại đơn: SPX 17 ký tự "SPXVN…" (có đơn 15 ký tự "VN26…"), GHN 8 ký tự "GR…", Viettel Post 24 ký tự "SHOPE…" | đo đơn thường; tài liệu không nêu dạng riêng cho đặt trước; **chưa đo kiện đặt trước** |
| Gửi đi rồi mã có đổi không? | Tài liệu KHÔNG nói mã ở VN bị đổi. Nhưng có ba dấu hiệu mã CÓ THỂ đổi trước khi gửi: (1) thông báo mã vận đơn (push 4) "có thể lặp"; (2) thông báo kiện (push 47, mới 18/12/2025) báo đổi hãng `logistics_channel_id` cũ → mới — đổi hãng thì gần như chắc mã mới (suy luận); (3) **kiện có trường `tracking_number_expiration_date` — mã vận đơn CÓ HẠN** | (1)(2) tài liệu; (3) đo thật |

**Mã vận đơn có hạn — điểm đáng lo nhất cho đơn đặt trước.** Đo 11 kiện vừa Chuẩn bị hàng ~1 giờ trước: hạn gửi
(`ship_by_date`) còn 9 giờ, hạn của mã còn 105 giờ (≈ 4 ngày sau hạn gửi, cũng ≈ 4,4 ngày sau lúc chuẩn bị — hai
cách tính trùng nhau ở đơn thường nên CHƯA phân biệt được). Nếu hạn mã tính từ lúc chuẩn bị, đơn đặt trước 15
ngày mà chuẩn bị ngay ngày đầu thì mã hết hạn trước khi có hàng → phải chuẩn bị lại → mã mới. Phải đo trên kiện
đặt trước thật trước khi kết luận.

**Hubsell hôm nay giữ mã CŨ nếu Shopee cấp mã mới:** `shopee/service.ts:1159` chỉ ghi `trackingCode` khi ô đang
trống (TikTok / Lazada thì ghi đè khi khác). Bảng `shopee_webhook_logs` không có dòng push 4 nào của gian đã
đo trong 12 ngày.

**Phát hiện thêm — Shopee CÓ cờ đặt trước thật, ở lệnh theo kiện** (sửa mục 2.1):
- `v2.order.get_package_detail` trả `is_pre_order`, `days_to_ship`, `ship_by_date`, `tracking_number`,
  `tracking_number_expiration_date`, `is_shipment_arranged`, `fulfillment_status`… Đã gọi thử trên prod bằng app
  Hubsell: chạy, 12 / 12 kiện trả đủ trường (`is_pre_order = false`, `days_to_ship = 2`).
- `v2.order.search_package_list` nhận bộ lọc `is_pre_order` (0 tất cả / 1 đặt trước / 2 thường; thêm 26/12/2025),
  xếp theo hạn gửi; chỉ liệt kê kiện CHƯA gửi. Đã gọi thử: chạy, gian này 0 kiện đặt trước.
- `package_info_push` (mã 47): báo `ship_by_date` đổi, đổi hãng. Hubsell chưa nhận loại này.
- Luật Shopee VN (banhang.shopee.vn bài 2254 / 3590): hàng thường chuẩn bị **2 ngày**, đặt trước **5–15 ngày**,
  quá 15 là vi phạm; tỉ lệ hàng đặt trước < 10 % (Yêu Thích+ < 5 %). Đo: 600 / 600 đơn thường = 2 ngày.
  → Ngưỡng có căn cứ: `days_to_ship ≥ 5` = đặt trước (luật không cho giá trị 3–4).

## 9. Thiết kế đề xuất — dấu "Đặt trước" + hạn gửi + bộ lọc trong Đơn hàng (CHƯA CODE, chờ anh chốt)

### 9.1 Nguyên tắc (theo mô hình cây `MO-HINH-CAY-SAN-PHAM-SAN.md`)
1. **Dấu đặt trước là sự kiện của ĐƠN lúc đặt, sàn đóng sẵn, ghi một lần.** Không suy từ danh mục: cờ ở lá là
   trạng thái hiện tại, shop bật / tắt bất cứ lúc nào (mục 7.1: 159 đơn cũ của chính các SKU đang bật đặt
   trước là đơn thường). Đúng bài học của cây: "hỏi sàn, không đoán"; dòng đơn đã ghi thì không viết lại.
2. **Lưu đúng tầng sàn đóng dấu, không bịa xuống / lên tầng khác.** TikTok đóng ở DÒNG (lá) → lưu ở dòng đơn;
   đơn "đặt trước" = có ít nhất một dòng đặt trước. Shopee đóng ở ĐƠN / kiện (`days_to_ship`) → lưu ở đơn;
   không gán xuống dòng (đơn trộn: cả đơn theo hạn dài nhất, đúng cách sàn tính).
3. **Hạn gửi là trường riêng, có cho MỌI đơn**, sàn đổi được → cập nhật khi khác. Đơn đặt trước chỉ là đơn có
   hạn xa.
4. Thuộc tính "lá đang bật đặt trước N ngày" trên danh mục là việc KHÁC (TikTok tốn 1 lệnh / sản phẩm) — không
   làm ở đợt này, và không bao giờ dùng để gắn dấu cho đơn.

### 9.2 Dữ liệu (1 migration, không lệnh gọi sàn thêm)
| Cột mới | Shopee | TikTok | Lazada |
|---|---|---|---|
| `Order.shipByAt` (hạn gửi) | `ship_by_date` | `rts_sla_time` | `sla_time_stamp` sớm nhất của dòng chưa gửi — lát sau |
| `Order.prepDays` (số ngày chuẩn bị) | `days_to_ship` | để trống (sàn không trả số ngày trên đơn; không suy ngược từ hạn) | để trống |
| `Order.isPreOrder` | `days_to_ship ≥ 5` (luật Shopee VN, mục 8) | có dòng `sku_type = PRE_ORDER` | chưa xác định — lát sau, cần đơn thật |
| `OrderItem.isPreOrder` | không ghi | `sku_type = PRE_ORDER`, chỉ ghi lúc tạo dòng | không ghi |

- Chỉ mục một phần cho bộ lọc + đếm: `(channelId, shipByAt) WHERE isPreOrder AND shippingStatus IN ('PENDING','PROCESSED')` — nhỏ, chỉ đơn đặt trước còn mở.
- Chỗ sửa: ba hàm upsert + `*_EXISTING_SELECT` + hàm lập kế hoạch ghi của từng sàn (`shopee/service.ts:697–808`, `tiktok/service.ts:531–667`); `shipByAt` / `isPreOrder` cấp đơn cập nhật khi khác, dòng đơn không viết lại.
- Đơn cũ: chỉ bù cho đơn CÒN MỞ (Chờ xử lý / Đã xử lý), 50 đơn / lệnh, đếm số lệnh trước khi chạy. Đơn đã gửi không bù.

### 9.3 Hiển thị (web + app, một nguồn luật)
- Nhãn **"Đặt trước"** cạnh mã đơn, cùng kiểu nhãn "Hỏa tốc". Đơn TikTok trộn: dòng hàng đặt trước có nhãn nhỏ riêng.
- **"Hạn gửi 02/01 · còn 12 ngày"** ở đơn chưa gửi; còn ≤ 1 ngày màu vàng, quá hạn màu đỏ. Hàm thuần + bản SQL song sinh như hạn khiếu nại (`lib/return-complaint-due.ts`).
- Bộ lọc **"Loại đơn: Tất cả / Đặt trước / Hàng thường"**: thêm tham số ở `parseOrderListFilters`, CẢ `orderListWhere` lẫn `orderListFilterSql` (`services/order-list.ts:124`, `:195`), phạm vi thao tác hàng loạt (`orders/page.tsx:1553`) và `/process-queue` của app.
- Em đề xuất hiện Hạn gửi cho mọi đơn chưa gửi (cùng cột, cùng nguồn), không riêng đơn đặt trước — anh chốt.

### 9.4 Ba việc phải đi kèm (không làm thì nhãn chỉ để ngắm)
1. **Tự chuẩn bị hàng phải bỏ qua đơn đặt trước.** Hôm nay `lib/auto-arrange.ts:151` không có luật nào cho
   đặt trước → đơn đặt trước bị chuẩn bị ngay như đơn thường: Shopee sinh mã có hạn + hẹn hãng tới lấy khi
   chưa có hàng; TikTok chuyển Chờ lấy hàng. Thêm một lý do bỏ qua.
2. **Chuẩn bị hàng hàng loạt có lẫn đơn đặt trước → hộp cảnh báo + nút Bỏ qua**, không khóa cứng.
3. **Shopee: ghi đè `trackingCode` khi sàn cấp mã khác** (hiện giữ mã cũ) — nếu không, quét đóng gói / đối soát
   hoàn sẽ lệch đúng ở nhóm đơn đặt trước chuẩn bị sớm.

Không làm ở đợt này, chỉ nêu: đơn đặt trước vẫn GIỮ TỒN như đơn thường (hàng chưa về thì "Có thể bán" âm / đẩy 0
sang sàn khác) — thuộc phần kho, chờ anh gọi; Lazada; cờ đặt trước trên danh mục.

### 9.5 Lát
1. Lưu (migration + ba mapper), chạy bóng: ghi cột, chưa hiện gì. Đối chiếu số đơn đặt trước với Seller Center của một gian.
2. Tự chuẩn bị hàng bỏ qua đơn đặt trước + cảnh báo ở chuẩn bị hàng loạt + sửa ghi đè mã vận đơn Shopee.
3. Web: nhãn + hạn gửi + bộ lọc.
4. App: nhãn + hạn gửi + bộ lọc (OTA).
5. Lazada (sau khi có đơn thật).

### 9.6 Đã đo / còn mở (cập nhật sau mục 10)
- ✅ Đơn đặt trước Shopee thật: `days_to_ship` của đơn = 5 / 7 / 10 và khớp `get_package_detail.is_pre_order = true` ở 39 / 39 kiện (mục 10) → luật `days_to_ship ≥ 5` dùng được.
- ⏳ `tracking_number_expiration_date` tính từ lúc chuẩn bị hay từ hạn gửi; chuẩn bị lại thì mã có đổi không — KHÔNG đo được: không kiện đặt trước nào đã được chuẩn bị (mục 10). Thiết kế không phụ thuộc câu trả lời (9.4 việc 1 + 3).
- ⏳ Đơn trộn Shopee (hàng thường + đặt trước): `days_to_ship` = số lớn nhất? Chưa tách được ca này.

## 10. Đo kiện đặt trước Shopee thật (18/12/2026 chiều) — anh Trung: "Cho quét"

Cách đo: đếm đơn Shopee còn mở (Chờ xử lý / Đã xử lý) tuổi 6–20 ngày theo gian, lấy 3 gian nhiều nhất, mỗi gian
gọi `search_package_list` lọc `is_pre_order = 1` rồi `get_package_detail` + `get_order_detail` cho 25 kiện đầu.
Chỉ đọc, 13 lệnh gọi Shopee trên 3 gian, không in tên gian / người mua. (Lượt đếm tốn ≈ 12 giây trên database —
bản đầu viết bằng một câu JOIN còn bị ngắt ở 5 giây; đừng chạy lại kiểu đếm này trong giờ cao điểm.)

| Gian | Kiện đặt trước chưa gửi | Kết quả |
|---|---|---|
| 1 | **232** | 25 kiện đầu (xếp theo hạn gửi gần nhất): `is_pre_order = true` 25 / 25; số ngày chuẩn bị 7 (22 kiện) và 5 (3 kiện); số ngày của đơn (`get_order_detail.days_to_ship`) = số ngày của kiện ở 25 / 25 |
| 2 | 14 | `is_pre_order = true` 14 / 14; số ngày 5 (7 kiện) và 10 (7 kiện); đơn = kiện 14 / 14 |
| 3 | 0 | không có đơn đặt trước (đơn chờ lâu vì lý do khác) |

Điều rút ra:
1. **Luật nhận biết đúng trên đơn thật:** 39 / 39 kiện đặt trước có `days_to_ship` của ĐƠN là 5 / 7 / 10 — nằm
   trong khoảng 5–15 của luật Shopee VN; đơn thường là 2. → Lưu `days_to_ship` + `ship_by_date` từ lệnh đang
   gọi là đủ, không cần gọi thêm lệnh theo kiện.
2. **Hạn gửi phải lấy thẳng `ship_by_date`, không tự cộng:** đơn 5 ngày có hạn = giờ đặt + 6 ngày, đơn 7 ngày
   = giờ đặt + 8 ngày (sàn cộng thêm, không đúng bằng số ngày).
3. **Đơn đặt trước KHÔNG có mã vận đơn cho tới khi shop bấm Chuẩn bị hàng — và shop không bấm sớm:** 0 / 232
   kiện ở gian 1, 0 / 14 ở gian 2 đã được chuẩn bị; tất cả chưa có mã. Có kiện chỉ còn 5–10 giờ tới hạn gửi
   vẫn chưa chuẩn bị. → Câu "mã đơn đặt trước dài bao nhiêu, gửi đi có đổi không" không đo được trên đơn
   đang chờ; khi shop chuẩn bị thì mã ra theo hãng như đơn thường (mục 8).
4. **Vì sao nhãn + hạn gửi đáng làm:** gian 1 có 232 đơn đặt trước nằm chung với đơn thường ở Chờ xử lý, có
   đơn sắp hết hạn trong ngày mà Hubsell không báo gì. Và nếu gian này bật Tự chuẩn bị hàng thì cả 232 đơn bị
   chuẩn bị ngay (9.4 việc 1).
5. Ngoài lề: gian 2 đang ACTIVE nhưng Hubsell không có đơn nào của gian này từ 10/12 (14 đơn đặt trước mới
   2–3 ngày tuổi không có trong database). Em chưa soi lý do (có thể gian ngủ đông vì hết gói) — nêu để anh biết.

## 11. Hiện trạng mã (18/12/2026 chiều) — anh Trung: "Em cứ làm trên local hết các lát đi. Anh sẽ quay lại kiểm tra"

Lát 1–4 **LIVE 18/12: commit `bf2a9ad2`, máy chủ lên bản mới 15:37 (`/health`), web Vercel success 15:40** (anh:
"Dọn dẹp commit và push đi em"). App CHƯA OTA.
Chỉ mục cho bộ lọc CHƯA có trên production, script điền bù CHƯA chạy (mục 11.5). Lát 5 (Lazada) chưa làm vì
chưa có đơn thật.

### 11.1 Khách thấy gì
- **Nhãn tím "Đặt trước"** ở đơn có hàng đặt trước — web: dòng thứ ba ở ô Mã đơn; app: cạnh nhãn trạng thái trên
  thẻ đơn + dòng "Loại đơn" trong Chi tiết đơn hàng.
- **"Hạn gửi 26/12 · còn 8 ngày"** đi kèm nhãn, chỉ ở đơn đặt trước còn Chờ xử lý / Đã xử lý. Còn ≤ 24 giờ: vàng,
  kèm giờ ("Hạn gửi 18/12 20:12 · còn 4 giờ"); quá hạn: đỏ ("quá hạn 3 giờ"). Đơn đã giao cho hãng / đã hủy chỉ
  còn nhãn. Đơn đặt trước chưa có hạn (đơn cũ chưa điền bù) chỉ có nhãn.
- **Đơn trộn** (dòng đặt trước lẫn dòng thường — chỉ TikTok có dấu ở dòng): dòng hàng đặt trước có nhãn nhỏ riêng.
- **Bộ lọc:** web gộp vào ô **"Mọi loại đơn"** (anh Trung 18/12: "cho luôn vào bộ lọc Mọi loại đơn đi, đỡ phải chia
  nhiều ra") — Đơn 1 sản phẩm / Đơn nhiều sản phẩm / **Hàng đặt trước** / **Hàng thường**, mỗi lần chọn một mục.
  App (chưa từng có lọc 1 / nhiều sản phẩm): mục **"Loại đơn"** trong bảng Bộ lọc — Mọi loại đơn / Hàng đặt trước /
  Hàng thường. Số ở các tab, popup Thống kê nhặt hàng, phiếu in theo bộ lọc đều đi theo.
- **Tự chuẩn bị hàng** không đụng đơn đặt trước; hộp bật công tắc ghi rõ điều này.
- **Web, tích nhiều đơn rồi bấm Chuẩn bị hàng** mà có đơn đặt trước: hộp hỏi lại, bấm đồng ý thì vẫn chuẩn bị.
- **App, nút "Xử lý đơn" › Chuẩn bị hàng** (làm cả nhóm một lần): đơn đặt trước để ngoài lượt, có dòng báo số đơn
  để riêng. Muốn chuẩn bị thì lọc Loại đơn "Hàng đặt trước" (khi đó chúng nằm trong lượt) hoặc tích từng đơn.
  Chỉ app bản MỚI (sau OTA) mới thế: app gửi cờ `holdPreOrder=1`; app bản cũ không gửi nên hàng chờ y như trước.

### 11.2 Tệp
| Việc | Tệp |
|---|---|
| Migration thêm cột: `Order.shipByAt` / `prepDays` / `isPreOrder`, `OrderItem.isPreOrder` (chỉ sửa metadata, không viết lại bảng) | `backend/prisma/migrations/20261218200000_order_pre_order_ship_by/` + `schema.prisma` |
| Migration chỉ mục một phần `Order_pre_order_idx (channelId, createdAt) WHERE "isPreOrder"` — **CỐ Ý CHƯA COMMIT** tới khi chỉ mục được dựng tay trên production (cùng cách với `20261201100000_order_processed_created_idx`) | `backend/prisma/migrations/20261218210000_order_pre_order_idx/` |
| Luật thuần (ngưỡng Shopee 5 ngày, dấu TikTok, hạn theo trạng thái TikTok, chỉ ghi cột khác, mức màu + chữ của Hạn gửi) | `backend/src/lib/pre-order.ts` |
| Shopee ghi ba cột lúc tạo + lúc đơn đổi | `integrations/shopee/client.ts` (kiểu `days_to_ship`, `ship_by_date`), `shopee/service.ts` |
| TikTok ghi cờ + hạn ở đơn, cờ ở dòng hàng lúc tạo dòng | `integrations/tiktok/service.ts` (`aggregateLineItems`, planner, tạo đơn) |
| Tự chuẩn bị hàng bỏ qua đơn đặt trước: lọc ở câu đọc database + lý do `pre_order` + không đánh thức làn | `lib/auto-arrange.ts`, `workers/auto-arrange-lane.ts` |
| Bộ lọc `?preOrder=yes|no` (mảnh Prisma + mảnh SQL viết thẳng hằng), dòng hàng trả `isPreOrder`, hàng chờ của app để riêng đơn đặt trước khi app gửi `holdPreOrder=1` và trả `preOrder` | `services/order-list.ts`, `routes/orders.ts` |
| Web | `frontend/src/lib/pre-order.ts`, `components/orders/pre-order-badge.tsx`, `order-products-cell.tsx`, `bulk-action-bar.tsx`, `auto-arrange-dialog.tsx`, `pick-summary-dialog.tsx`, `app/orders/page.tsx`, `lib/api.ts` |
| App | `hubsell-mobile/src/lib/pre-order.ts`, `components/PreOrderBadge.tsx`, `OrderDetailPanel.tsx`, `ArrangeSheet.tsx`, `app/(admin)/orders.tsx`, `api/orders.ts`, `api/fulfill.ts`, `types/api.ts` |
| Script điền bù cho đơn CÒN MỞ (mặc định chỉ đếm, `--apply` mới ghi, có trần lệnh gọi) — chưa chạy ở đâu | `backend/scripts/pre-order-backfill-open.ts` |
| Shop thử trên máy local: 21 đơn đủ ca, in ra mã đăng nhập | `backend/scripts/dev-seed-pre-order.ts` |

Luật màu + chữ của Hạn gửi chép tay ở BA nơi (backend / web / app `lib/pre-order.ts`) — sửa một nơi phải sửa cả ba.

### 11.3 Đã kiểm / chưa kiểm
- ✅ Test: backend 137 ca ở 8 tệp liên quan (luật thuần, lập kế hoạch ghi Shopee / TikTok, tự chuẩn bị hàng, hàng chờ
  của app, so id hai đường lọc trên mọi tổ hợp có thêm 4 tổ hợp đặt trước); web 5 ca; app 4 ca. `tsc` ba phía sạch,
  `npm run build` backend sạch, eslint các tệp đã sửa sạch (màn Đơn hàng của app còn 6 lỗi có từ trước).
- ✅ Soi màn trên local bằng shop thử: web 1440 px sáng + tối (nhãn, ba mức màu hạn, đơn trộn, đơn xin hủy ghim đầu,
  lọc "Hàng đặt trước" ra đúng 14 đơn và số từng tab khớp); bản web của app 375 px (thẻ đơn, bảng Bộ lọc, lọc ra 14 đơn).
- ✅ Kiểm production sau deploy (15:42, câu chỉ đọc trong Shell worker, đơn tạo trong 25 phút gần nhất — gồm cả đơn
  về trước lúc deploy): migration đã áp, worker chạy bản mới; TikTok 199 đơn → 46 đã có hạn gửi, **13 đơn đặt
  trước, 8 dòng hàng mang cờ**; Shopee 48 đơn → 19 có số ngày chuẩn bị, 11 có hạn gửi (đơn chưa thanh toán sàn
  chưa tính hạn), 0 đơn đặt trước; Lazada 2 đơn, không ghi gì (đúng thiết kế).
- ❌ Chưa kiểm trên production: màn web với đơn thật (em không có tài khoản khách), script điền bù, lượt Tự chuẩn
  bị hàng gặp đơn đặt trước, hộp Chuẩn bị hàng của app.
- ❌ Chưa soi: web 1280 / 1700 px, app ở cỡ chữ 1,2×, app giao diện tối, máy thật.
- ❌ Chưa đo kế hoạch chạy của câu lọc trên production (bảng lớn) — bẫy "kế hoạch chung": phải EXPLAIN cả hai kế
  hoạch sau khi dựng chỉ mục, trước khi push.

### 11.4 Điểm em tự chọn — anh xem lại
- **Hạn gửi chỉ hiện ở đơn đặt trước.** Cột `shipByAt` có cho mọi đơn, nhưng đơn thường TikTok có hạn 0–1 ngày nên
  gần như đơn nào cũng "sắp hết hạn" — hiện ra là nhiễu. Muốn hiện cho mọi đơn thì bỏ một điều kiện.
- **Hạn của đơn TikTok đổi theo bước:** chưa chuẩn bị = hạn chuẩn bị (`rts_sla_time`); đã chuẩn bị, chờ lấy = hạn bàn
  giao (`collection_due_time`) — không thì đơn đã chuẩn bị xong vẫn báo quá hạn theo mốc cũ.
- **Tự chuẩn bị hàng lọc đơn đặt trước ngay ở câu đọc database**, không chỉ ở luật chọn: đơn đặt trước là đơn cũ
  nhất của gian, làn đọc "cũ nhất trước, có trần" nên vài trăm đơn đặt trước sẽ chiếm hết cửa sổ, đơn thường không
  tới lượt.
- **Hàng chờ "Xử lý đơn" của app ĐỂ RIÊNG đơn đặt trước** (như đơn chưa thanh toán), không phải hỏi lại như web — vì
  app bấm một nút là chuẩn bị cả nhóm, không tích từng đơn. Vẫn làm được khi lọc đích danh.
- **Phần "Shopee ghi đè mã vận đơn khi sàn cấp mã khác" (mục 9.4 việc 3) em ĐÃ RÚT trước khi push**, không nằm
  trong bản này. Lý do: đơn tách nhiều kiện có nhiều mã, mà push mã vận đơn (loại 4) chỉ được chuyển vào hàm ghi
  kèm mã đơn — ghi đè theo push cuối sẽ làm mã của đơn nhảy qua lại giữa các kiện; trong khi chưa có bằng chứng mã
  Shopee VN thật sự đổi, và gian đã đo không có dòng push loại 4 nào trong 12 ngày (cần anh kiểm Console Shopee đã
  bật loại push này chưa). Muốn làm phải khớp theo mã kiện (`package_number`) và đo trên kiện thật trước.
- **Ngưỡng "sắp hết hạn" = còn ≤ 24 giờ** là mặc định em tự chọn, chưa có số đo làm căn cứ.
- Dòng hàng của đơn TikTok tạo TRƯỚC bản này không có cờ ở dòng (dòng đơn không viết lại khi đồng bộ); script điền
  bù bật cờ cho dòng của đơn còn mở theo đúng id lá sàn đóng dấu.
- Web gộp bộ lọc nên không lọc được "đơn 1 sản phẩm + hàng thường" cùng lúc (máy chủ thì nhận được cả hai tham số).

### 11.5 Việc phải làm khi đưa lên production (CHƯA làm, chờ anh)
1. ✅ Push máy chủ + web 18/12 15:33, LIVE 15:37 `bf2a9ad2`. Migration của lượt push này CHỈ thêm cột.
2. ⏳ **Chỉ mục** — ngoài giờ cao điểm, ở Supabase SQL Editor chạy `CREATE INDEX CONCURRENTLY` cho
   `Order_pre_order_idx` (câu lệnh ở đầu tệp `20261218210000_order_pre_order_idx/migration.sql`), kiểm `indisvalid`,
   EXPLAIN câu lấy trang có lọc đặt trước (cả kế hoạch chung lẫn theo giá trị); xong mới commit + push tệp migration
   đó. Cho tới lúc đó, lọc "Hàng đặt trước" ở tab Tất cả phải đọc hết lịch sử đơn của gian (cùng cỡ với lọc "Đơn
   nhiều sản phẩm" hôm nay).
3. ⏳ **Điền bù đơn còn mở** — `npx tsx scripts/pre-order-backfill-open.ts` (chỉ đếm) xem số lệnh gọi sàn, rồi mới
   `--apply`. Chưa chạy thì đơn đặt trước đang chờ từ TRƯỚC lúc deploy chưa có nhãn (đơn mới về sau deploy có ngay).
4. ⏳ **OTA app** (runtime 1.6.2 từ master; 1.6.1 phải đẩy từ nhánh riêng — xem ghi chép app).
5. ⏳ Đối chiếu số đơn đặt trước của một gian với Seller Center.

### 11.6 Xem trên máy local
`npx tsx scripts/dev-seed-pre-order.ts` (trong `backend/`) dựng shop thử và in mã đăng nhập; chạy `backend-http` +
`frontend-http` (web cổng 3010) và `mobile-web-http` (app cổng 8081) trong `.claude/launch.json`, nạp mã vào
`localStorage` (`hubsell_token` + `hubsell_user` cho web, `hubsell.token` + `hubsell.user` cho app). Hạn gửi tính
từ lúc chạy seed nên chạy lại seed nếu để qua ngày.
