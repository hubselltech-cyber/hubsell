# Shopee — đơn "Gói sẵn giao nhanh" không về Hubsell (khảo sát 12/12/2026)

> Trạng thái: **đã tìm ra nguyên nhân, CHƯA code phần sửa**. Chỉ có script đo chỉ đọc `backend/scripts/shopee-booking-probe.ts`
> (ở máy, chưa commit, chưa chạy trên gian thật). Chờ anh Trung chốt phạm vi.

## 1. Anh báo gì

12/12/2026 tối, anh gửi hai ảnh Seller Center: mục "2 Kiện hàng", cột **"Mã đơn hàng / Mã đặt hàng"**, người mua
`vncache.buyer`, hãng SPX Express; trang chi tiết ghi **"HÀNH TRÌNH ĐƠN GÓI SẴN GIAO NHANH"**, trạng thái Chờ lấy hàng, địa chỉ
nhận là kho Shopee (KCN Phú Tân, Bình Dương), tạo 19:02 11/12/2026. Hai mã: `261211AASD4QWVYNUR4`, `261211AASGCFMJP3M2Q`.
Hai đơn này không có trên Hubsell nên khách không xử lý được.

## 2. Nguyên nhân

Đây không phải đơn của người mua. Chương trình Gói sẵn giao nhanh (tên trong API: **booking** / Advance Fulfilment): người bán
gói sẵn kiện và gửi trước tới kho Shopee; khi có người mua thật đặt đúng món đó, Shopee ghép kiện đã nằm ở kho với đơn của họ.

Shopee để loại này ở **bộ lệnh riêng**, không nằm trong `get_order_list` / `get_order_detail`:

| Việc | Đơn thường (Hubsell đang gọi) | Đơn gói sẵn (Hubsell CHƯA gọi) |
|---|---|---|
| Danh sách | `v2.order.get_order_list` | `v2.order.get_booking_list` |
| Chi tiết | `v2.order.get_order_detail` | `v2.order.get_booking_detail` (≤ 50 mã / lệnh) |
| Thông số chuẩn bị hàng | `get_shipping_parameter` | `v2.logistics.get_booking_shipping_parameter` |
| Chuẩn bị hàng | `ship_order` | `v2.logistics.ship_booking` |
| Mã vận đơn | `get_tracking_number` | `get_booking_tracking_number` |
| Vận đơn | `create_shipping_document` … | `create_booking_shipping_document`, `get_booking_shipping_document_result`, `download_booking_shipping_document` |
| Sự kiện đẩy về | `order_status_push` (3), `order_trackingno_push` (4) | `booking_status_push`, `booking_trackingno_push`, `booking_shipping_document_status_push` |

Tìm cả `backend/src` không có chữ `booking` nào thuộc Shopee (chỉ có của KOC). Webhook chỉ nhận mã 1 / 2 / 3 / 4
(`integrations/shopee/webhook.ts`), mã khác trả 200 rồi bỏ.

## 3. Đã kiểm gì, chưa kiểm gì

**Đã kiểm**

- Database production (SQL chỉ đọc trên Supabase, 12/12 tối): 229 gian Shopee, **0 dòng** bảng `Order` mang một trong hai mã trên.
- Tài liệu Shopee đọc trực tiếp trên open.shopee.com 12/12: `get_booking_list`, `get_booking_detail`,
  `get_booking_shipping_parameter`, danh sách sự kiện đẩy. Cả hai lệnh đọc ghi loại app được gọi gồm **Seller In House System**
  và ERP System → app Hubsell 2040029 gọi được trên giấy.

**Chưa kiểm**

- Chưa gọi thật `get_booking_list` trên gian nào → chưa chắc 100 % hai mã trong ảnh là `booking_sn`, chưa biết sàn có chặn quyền không.
- Chưa biết bao nhiêu khách đang có đơn loại này.
- Chưa đọc tài liệu `ship_booking` và bộ lệnh vận đơn của booking (mới thấy tên lệnh trong mục lục).
- Chưa đối chiếu mã số của ba sự kiện đẩy trên Console Live.
- Chưa biết khi booking được ghép (MATCHED) thì đơn thật về Hubsell qua đường quét thường ở trạng thái nào, có mang `booking_sn` không.

## 4. Hình dạng dữ liệu booking (theo tài liệu)

- `get_booking_list`: `time_range_field` (create_time / update_time), khung ≤ 15 ngày, `page_size` ≤ 100, `cursor`,
  lọc `booking_status`. Trả `booking_sn`, `booking_status`, `order_sn` (chỉ khi đã MATCHED).
- Trạng thái: `READY_TO_SHIP` → `PROCESSED` → `SHIPPED` → `MATCHED`, hoặc `CANCELLED`. `match_status`:
  MATCH_PENDING / MATCH_SUCCESSFUL / MATCH_FAILED.
- `get_booking_detail`: `booking_sn`, `order_sn`, `booking_status`, `match_status`, `shipping_carrier`, `create_time`,
  `update_time`, `ship_by_date`, `recipient_address`, `item_list` (item_id, model_id, item_sku, model_sku, tên,
  `model_quantity_purchased`, `weight`, `image_info`), `cancel_by`, `cancel_reason`, `fulfillment_flag`, `pickup_done_time`.
- **Không có trường tiền nào** (không tổng tiền, không giá từng dòng) và không có người mua thật.

## 5. Điều phải cân nhắc trước khi code

1. **Booking không phải doanh thu.** Đưa vào bảng `Order` như đơn thường thì báo cáo, lãi lỗ, sổ cái có thêm dòng 0 đồng, và
   **bộ đếm đơn của gói** (phí vượt tính theo đơn) đếm một kiện hai lần: một lần booking, một lần đơn thật sau khi ghép.
2. **Kho.** Hàng rời kho lúc gửi booking, không phải lúc có đơn thật. Hiện đơn thật (sau ghép) về qua đường quét thường và
   trừ kho lúc đó. Thêm booking mà không nối với đơn thật thì trừ kho hai lần.
3. **Lượt gọi sàn.** Quét thêm `get_booking_list` = +1 lệnh mỗi gian mỗi lượt quét dù gian không tham gia chương trình.
   Nên đi bằng sự kiện đẩy `booking_status_push` + lượt quét lưới thưa, không quét cùng nhịp đơn thường.
4. **Xử lý trên sàn.** Chuẩn bị hàng + in vận đơn phải đi bộ lệnh booking; mã hiện tại chỉ biết `order_sn`.

## 6. Đề xuất trình tự (chờ anh chốt)

- **Lát 0 — đo (chỉ đọc):** commit + push `scripts/shopee-booking-probe.ts`, chạy trên Shell worker:
  `npx tsx scripts/shopee-booking-probe.ts <gian> 7` (≤ 11 lệnh gọi sàn) rồi `--all 7` (1 lệnh / gian, ~230 lệnh, một lần).
  Trả lời: sàn có cho gọi không, hai mã có đúng là booking không, lệnh đơn thường có biết mã đó không, bao nhiêu gian dính.
- **Lát 1 — thấy được:** kéo booking về, hiện trong danh sách đơn Chờ xử lý với nhãn "Gói sẵn giao nhanh"; không vào
  doanh thu, không vào bộ đếm đơn của gói.
- **Lát 2 — xử lý được:** Chuẩn bị hàng + in vận đơn cho booking (bộ lệnh booking), đóng gói / bàn giao như đơn thường.
- **Lát 3 — nối với đơn thật:** khi booking MATCHED, gắn với `order_sn` để kho chỉ trừ một lần và tiền tính ở đơn thật.

Trong lúc chưa có: khách xử lý loại đơn này trên Seller Center (tab Chờ lấy hàng, lọc loại đơn "Đơn Gói Sẵn Giao Nhanh").
