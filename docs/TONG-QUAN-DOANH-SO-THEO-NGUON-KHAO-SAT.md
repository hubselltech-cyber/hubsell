# Tổng quan: doanh số theo nguồn (thẻ sản phẩm / live / video / tiếp thị liên kết) — khảo sát API 3 sàn

> 19/12/2026 — anh Trung gửi ảnh thẻ "Nguồn lưu lượng truy cập · Doanh số theo từng nguồn" của TikTok Seller Center
> (Tổng doanh số = Thẻ sản phẩm + Live + Video + Tiếp thị liên kết) và hỏi: đưa dạng thống kê này vào trang Tổng quan
> được không; **điều kiện: phải làm được ở các sàn thì mới làm**; nếu làm thì đẹp, dễ nhìn, mới hơn bản của sàn.
>
> **Trạng thái 20/12: thẻ một ô hai chế độ (mục 9) + sửa thẻ Cơ cấu Chi phí (9.6–9.7) ĐÃ COMMIT + PUSH theo lệnh anh ("Dọn dẹp, commit và push phần này trước").** **LIVE 10:31 20/12 `d415359e`**, kết quả soi production ở mục 9.8. Chưa gọi sàn lần nào; đã đo production (mục 8). Ba chỗ em làm khác bản phác ở mục 9.2 — anh chưa nói lại.

## 1. Kết luận ngắn

| Nguồn | TikTok Shop | Shopee | Lazada |
|---|---|---|---|
| Thẻ sản phẩm (tự nhiên, tìm kiếm, gian hàng) | Có API | **Không có API** | **Không có API** |
| Live của shop | Có API | Chỉ theo từng phiên, loại app riêng, không liệt kê được phiên | **Không có API** |
| Video của shop | Có API | Có, loại app riêng, trễ ≥ 1 ngày | **Không có API** |
| Tiếp thị liên kết | Có API | Có, loại app riêng — hoặc suy từ phí đã lưu | Có báo cáo tổng (chưa rõ quyền) — hoặc suy từ phí đã lưu |

- Thẻ 4 nguồn y như ảnh **chỉ TikTok làm được trọn**. Shopee thiếu hẳn nguồn "thẻ sản phẩm" và live của shop; Lazada gần như không có gì.
  Theo điều kiện anh đặt → **không làm bản 4 nguồn cho cả 3 sàn**.
- Thứ làm được **đồng đều cả 3 sàn, không gọi thêm sàn**: tách **"Qua tiếp thị liên kết" ↔ "Shop tự bán"** từ phí tiếp thị liên kết
  Hubsell đã lưu trên từng đơn (mục 5). Đây là một tính năng khác, nhỏ hơn thẻ của TikTok.

## 2. TikTok Shop — làm được

Nguồn: tài liệu Partner Center, đọc 19/12/2026 (không đăng nhập).

- `GET /analytics/202405/shop/performance` — scope `data.shop_analytics.public.read` ("TikTok Shop Analytics").
  `gmv_breakdowns[].type` = `LIVE` / `VIDEO` / `PRODUCT_CARD`; có `with_comparison` (kỳ trước liền kề), `granularity` = `ALL` / `1D`.
  Bản này KHÔNG tách "của shop" với "của nhà sáng tạo" nên không ra được ô Tiếp thị liên kết.
- `GET /analytics/202609/shop/performance` (bản mới nhất; còn bản 202509 chưa mở) — `intervals[].breakdowns`:
  - `content_breakdown[]`: `channel` = `SELLER` / `CREATOR` × `content_type` = `LIVE` / `VIDEO`, mỗi ô có `gmv` + `indirect_gmv`;
  - `seller_product_card_gmv`, `affiliate_product_card_attributed_gmv`;
  - `shop_tab_and_search`: `shop_tab_attributed`, `search_attributed`, `others`;
  - khối `sales`: `gmv`, `orders_count`, `customers_count`, `live_gmv`, `creator_live_gmv`, `creator_video_gmv`, `product_card_attributed_gmv`, `refunds`…
  - Tham số bản này chỉ thấy `start_date_ge`, `end_date_lt`, `granularity`, `currency`, `shop_cipher` (không thấy `with_comparison`) → muốn ▲▼ phải gọi thêm kỳ trước.
- Ghép về 4 ô của Seller Center (**suy luận của em, chưa đối chiếu số thật**):
  Thẻ sản phẩm = `seller_product_card_gmv`; Live = `SELLER × LIVE`; Video = `SELLER × VIDEO`;
  Tiếp thị liên kết = `CREATOR × LIVE` + `CREATOR × VIDEO` + `affiliate_product_card_attributed_gmv`.
- `GET /analytics/202510/shop/performance/{date}/performance_per_hour` — có hôm nay, 30 ngày gần nhất, nhưng chỉ GMV / khách / số món theo giờ, **không tách nguồn** (bảng trường em đọc được; chưa chắc đã mở hết).

Điểm phải biết trước khi dùng:

1. `latest_available_date` = "ngày mới nhất dữ liệu **offline** đã sẵn sàng" → nhiều khả năng **không có số hôm nay** (Seller Center thì có 00:00–15:00 hôm nay). Chưa đo.
2. GMV của sàn = tiền khách trả, **gồm cả đơn hủy và hoàn**. Hubsell tính "đơn phát sinh" không gồm đơn hủy / hoàn → tổng 4 nguồn sẽ **không bằng** thẻ Doanh thu của Tổng quan. Nếu làm phải ghi rõ "theo số sàn báo" hoặc chỉ hiện tỷ trọng.
3. Scope Analytics bật 16/09, có hiệu lực sau khi app được duyệt 12/10 → gian ủy quyền **trước 12/10** có thể phải Kết nối lại mới gọi được (cùng kiểu Product Modify, lỗi 105005). Chưa đo có bao nhiêu gian.
4. Mỗi gian 1 lệnh gọi / lượt (2 nếu cần kỳ trước). Đặt ở worker theo nhịp, ghi bảng theo ngày — không gọi lúc khách mở trang.

## 3. Shopee — không đủ

Nguồn: open.shopee.com, mục API v2, đọc 19/12/2026. Mỗi API ghi rõ "APP types that can call this API".

| Nhóm API | Trả gì | Loại app được gọi |
|---|---|---|
| `v2.ams.get_shop_performance` (mới 15/10/2025) | Doanh số / đơn / hoa hồng ước tính của **tiếp thị liên kết**, lọc `channel` = `AllChannel` / `SocialMedia` / `ShopeeVideo` / `LiveStreaming`; kỳ Day / Week / Month / Last7d / Last30d; chỉ tới "ngày dữ liệu mới nhất" | Affiliate Marketing Solution Management, Migoo |
| `v2.ams.get_content_performance`, `get_conversion_report` | Theo nội dung / theo từng đơn liên kết | như trên |
| `v2.video.get_overview_performance` | Doanh số từ **video của shop** (`placed_sales`, `confirmed_sales`…), trễ ít nhất 1 ngày | Shopee Video Management |
| `v2.livestream.get_session_metric` | GMV / đơn của **một phiên live** theo `session_id` | Livestream Management |
| `v2.principal.*` (Brand Portal) | Live / video / liên kết cho nhãn hàng | Brand Portal Service |
| BusinessInsights | `get_marketing_hot_listing` | chỉ Brazil |

- App chính Hubsell (2040029) là **ERP System** — không nằm trong danh sách của cả ba nhóm trên. (`v2.order.get_order_detail` thì liệt kê ERP System, nên cách đọc danh sách là đúng.)
  Lưu ý: `SHOPEE-ISV-HO-SO.md` ghi ERP System = "All API except Chat API and Ads API" (bảng quyền cũ, trước khi có nhóm AMS). Hai nguồn lệch nhau → **muốn chắc phải gọi thử 1 lệnh** `v2.ams.get_performance_data_update_time` bằng token app chính.
- Muốn có đủ phải xin thêm tới 3 loại app, khách ủy quyền thêm từng app (như Hubsell Ads) — và vẫn **thiếu**:
  nguồn "thẻ sản phẩm" (không API nào), live của shop theo ngày (mục Livestream không có lệnh liệt kê phiên; chỉ biết phiên tạo qua API).
### 3.1 Ba loại app đó là gì, có xin được không (anh hỏi 19/12, đã soi Console)

| Loại app (App Category) | Mô tả trên Console | Mở khóa | Ghi chú từ tài liệu Shopee |
|---|---|---|---|
| Affiliate Marketing Solution Management | "Your App aims to manage affiliate marketing solution only." | `v2.ams.*` | Số cập nhật mỗi ngày, tới hết hôm trước; shop phải đồng ý điều khoản AMS |
| Shopee Video Management | "Your App aims to manage Shopee Video only." | `v2.video.*` + tải video | API kiểu User: ký bằng `user_id` thay `shop_id`; số trễ ít nhất 1 ngày; shop phải đồng ý điều khoản Shopee Video |
| Livestream Management | "Your App aims to manage livestream only." | `v2.livestream.*` | Có ở Việt Nam; API kiểu User (`user_id`); chỉ có số theo từng phiên |

- **Tạo được.** Console tài khoản Hubsell (đã là ISV) → Add New APP → ô App Category có sẵn cả ba loại, cạnh ERP System / Ads Service / Product Management / Brand Portal Service. Đang dùng 3 / 10 app (Hubsell — ERP System, Hubsell Ads — Ads Service, Hubsell ANO — ERP System đang Developing). Em chỉ mở xem, không tạo.
- Cả ba hướng dẫn tích hợp (AMS 22/10/2025, Video 19/12/2025, Livestream 09/01/2026) đều ghi "create the corresponding app type in the Console" — không nhắc danh sách trắng hay phải qua Account Manager (khác Chat API).
- Đường đi giống Hubsell Ads: tạo app → thử sandbox → nộp Go-Live riêng từng app (Hubsell Ads nộp 15/09, duyệt 17/09). **Chưa biết** Shopee đòi gì khi Go-Live ba loại này.
- Cái giá: mỗi app một cặp `partner_id` / key, token không dùng chéo → **mỗi gian phải ủy quyền thêm từng app** (đủ bộ là 3 lần nữa, ngoài app chính và Hubsell Ads); Video + Livestream ký kiểu `user_id` nên phải viết thêm lớp token.
- **Xin đủ cả ba vẫn không ra thẻ 4 nguồn:** không có nguồn "thẻ sản phẩm", live của shop không liệt kê được phiên theo ngày, số trễ 1 ngày. Riêng app AMS cho được phần liên kết tách theo kênh (mạng xã hội / Shopee Video / Live).

- Đơn Shopee: mã đang dùng không đọc trường nguồn nào ở `get_order_detail` (hôm nay em không đọc lại toàn bộ response của lệnh này).

## 4. Lazada — không có

Nguồn: open.lazada.com/apps/doc/api, đọc 19/12/2026 (danh sách đủ 37 nhóm API).

- **LazLive API**: chỉ có `HighlightProduct`. **LazLike API**: tạo / đăng nội dung cho MCN. **Content API**: công cụ ảnh AI. Không nhóm nào trả doanh số.
- Không có API cho Business Advisor (nguồn lưu lượng chỉ xem trên Seller Center). `/fbi/download/startExportByDataset` không có mô tả, không dùng được.
- **Sponsored Affiliate API**: `SARevenueReportQuery` (`/affiliate/sa/report/revenue/get`, cập nhật 27/11/2026) trả doanh số / đơn / khách của tiếp thị liên kết theo ngày, có kỳ so sánh; kèm `SAOrderReportList`, `SAProductReportList`. Chỉ có **tổng liên kết**, không tách live / video. Chưa rõ hạng mục app của Hubsell có được gọi.

## 5. Dữ liệu Hubsell đã lưu — tách được "liên kết" ở cả 3 sàn

| Sàn | Trường đã lưu | Có khi nào |
|---|---|---|
| Shopee | `Order.affiliateFee` ← escrow `order_ams_commission_fee` | ĐO 19/12: về theo quyết toán, đơn trong ngày 0 % có phí, đủ sau ~9–10 ngày (mục 8.2) |
| TikTok | `tiktok_order_settlements.feeAffiliate` / `feeAffiliateAds` / `feeAffiliatePartner` → `Order.affiliateFee` | ĐO 19/12: bản ước tính chỉ bắt ~20 % đơn, bản kê thật ~75 %, đủ sau ~10–12 ngày |
| Lazada | `Order.affiliateFee` ← dòng phí có tên "tiếp thị liên kết / affiliate / sponsor" | Chỉ khi có giao dịch tài chính; 3 ngày đầu 0 % (mẫu nhỏ) |

→ Đơn có `affiliateFee > 0` = đơn qua tiếp thị liên kết; còn lại = shop tự bán. Không gọi thêm sàn, đi được qua sổ cái (`order_ledger.feeAffiliate`).
Hở đã đo (mục 8.2): phí về chậm 9–12 ngày → đơn mới chưa biết nguồn; cách tính khớp số ở mục 8.4 (chia ba phần, có "Chờ quyết toán").

## 6. Việc chờ anh chốt

1. **Bản 4 nguồn cho cả 3 sàn: không làm** (theo điều kiện anh đặt).
2. **Thẻ "Liên kết ↔ Shop tự bán" cho cả 3 sàn**: làm được. Hơn Seller Center ở chỗ có **hoa hồng đã trả + lãi sau phí** theo từng nguồn và so được 3 sàn trên một thẻ.
   Trước khi code phải đo production (chỉ đọc, theo gian + cửa sổ ngày): tỷ trọng đơn có `affiliateFee > 0` từng sàn 30 ngày; độ trễ từ lúc đặt tới lúc có phí ở TikTok / Lazada. Tỷ trọng quá nhỏ ở phần lớn shop thì thẻ không đáng chỗ trên Tổng quan.
3. **Khi lọc riêng TikTok, hiện thêm 4 nguồn như Seller Center**: làm được nhưng chỉ một sàn — trái điều kiện, để anh quyết. Nếu làm: đo trước mục 2 (số hôm nay, ghép 4 ô có khớp Seller Center, gian nào phải Kết nối lại).

## 8. Số đo production 19/12/2026 ~15:45 (anh: "em đo trước đi")

Cách đo: Supabase SQL Editor, 4 câu `SELECT` chỉ đọc trên `order_ledger` (bảng chia theo tháng; đã `EXPLAIN` trước — chỉ đọc phần tháng 11 + 12, không đụng bảng `Order`), lọc `countsAsRevenue`. Đơn "qua liên kết" = `feeAffiliate <> 0`. 0 lệnh gọi sàn.

### 8.1 Tỷ trọng — đơn tạo 04/11 → 03/12 (30 ngày, đã đủ chín)

| Sàn | Gian | Đơn | Đơn qua liên kết | Doanh số (tr) | Qua liên kết (tr) | Hoa hồng (tr) | Hoa hồng / doanh số liên kết | Biên lãi đơn: liên kết / tự bán |
|---|---|---|---|---|---|---|---|---|
| Shopee | 202 | 72.778 | 26.167 = 36,0 % | 14.556 | 5.424 = 37,3 % | 221,8 | 4,1 % | 27,7 % / 32,4 % |
| TikTok | 251 | 277.546 | 145.775 = 52,5 % | 66.176 | 29.640 = 44,8 % | 1.683,2 | 5,7 % | 15,5 % / 36,5 % |
| Lazada | 6 | 785 | 160 = 20,4 % | 260 | 51 = 19,5 % | 1,5 | 3,0 % | 41,0 % / 43,2 % |

- Theo gian (chỉ gian ≥ 30 đơn trong kỳ), tỷ trọng doanh số qua liên kết: **Shopee** 152 gian — 15 gian 0 %, 4 gian < 5 %, 14 gian 5–20 %, **119 gian ≥ 20 %**; **TikTok** 207 gian — 2 / 4 / 11 / **190 gian ≥ 20 %**; Lazada chỉ 1 gian đủ 30 đơn.
- Biên lãi là `profit` của sổ cái (lãi theo đơn, chưa trừ quảng cáo + vận hành; đơn thiếu giá vốn tính giá vốn 0). Số TikTok "tự bán 36,5 %" bị đội vì đơn chưa quyết toán (chưa có phí) rơi hết vào rổ tự bán.
- Số TikTok 52,5 % là **thấp hơn thật**: theo tuần tạo đơn, tuần nào tỷ lệ đã quyết toán thấp thì tỷ lệ liên kết thấp theo — tuần 02/11: 65,9 % đơn liên kết (71 % đã quyết toán); 09/11: 47,8 % (61 %); 16/11: 50,3 % (71 %); 23/11: 42,8 % (61 %); 30/11: 68,7 % (91 %); 07/12: 76,5 % (92 %). Shopee ổn định 35–37 % đơn mọi tuần (90–97 % đã quyết toán).
- Tách loại hoa hồng TikTok (33.760 đơn tạo 06–08/12, nối `tiktok_order_settlements`): 60,0 % đơn có hoa hồng liên kết thường, 16,7 % có hoa hồng quảng cáo liên kết, 0,7 % đối tác; tiền 252 / 36 / 7 triệu.
- ⚠️ Thấy trong lúc đo, CHƯA tra: đơn TikTok tạo tháng 11 sau 4–6 tuần mới 61–71 % `isSettled` trên sổ cái (Shopee 93–97 %).

### 8.2 Độ trễ — % đơn đã có phí liên kết theo tuổi đơn (đơn tạo 03/12 → 19/12)

| Tuổi đơn (ngày) | 0 | 1 | 2 | 3 | 4 | 5 | 7 | 9 | 10 | 12 | 14 | 16 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Shopee — có phí liên kết | 0 | 1 | 4 | 7 | 15 | 20 | 28 | 36 | 38 | 36 | 37 | 35 |
| Shopee — đã quyết toán | 0 | 2 | 9 | 15 | 34 | 48 | 69 | 85 | 87 | 94 | 95 | 95 |
| TikTok — có phí liên kết | 18 | 19 | 21 | 21 | 21 | 30 | 45 | 69 | 73 | 79 | 77 | 73 |
| TikTok — đã quyết toán | 0 | 0 | 3 | 8 | 25 | 50 | 83 | 84 | 86 | 96 | 96 | 97 |
| Lazada — có phí liên kết (19–47 đơn / ngày, mẫu nhỏ) | 0 | 0 | 0 | 0 | 4 | 14 | 19 | 31 | 8 | 30 | 24 | 24 |

- **Phí liên kết về cùng nhịp quyết toán, đủ sau khoảng 9–12 ngày.** Câu "Shopee có số ước tính sớm" ở mục 5 là SAI với số thật: đơn Shopee trong ngày 0 % có phí. TikTok có bản ước tính nhưng chỉ bắt được ~20 % trong khi thật ~75 %.
- Hệ quả: tách theo **ngày đặt đơn** thì kỳ "Hôm nay" (mặc định của Tổng quan) báo Shopee 0 % liên kết, TikTok ~18 %; kỳ "7 ngày" cũng thiếu hơn nửa. Không dùng được.
- ~~Tách theo đơn quyết toán trong kỳ (cùng nền với Lãi/Lỗ thực hiện)~~ — **EM NÓI SAI, anh bắt 19/12** ("Vẫn từ lãi lỗ thực hiện mà ra mà?"). Đã đọc lại mã: Lãi/Lỗ thực hiện, Dòng tiền và Tổng quan đều đọc cùng sổ cái `order_ledger` và đều lọc kỳ theo **ngày tạo đơn** (`createdDate` — `services/order-ledger.ts`, `lib/realized-pnl-totals.ts` gom `day: r.createdDate`); không trang nào lọc theo ngày quyết toán. Xem 8.4.

### 8.4 Cách tính đúng để khớp các số đang có (sửa 19/12 tối)

- Giữ **cùng nền với cả trang: đơn tạo trong kỳ**, đọc cùng sổ cái. Chia BA phần thay vì hai:
  - **Qua tiếp thị liên kết** = đơn có `feeAffiliate <> 0`;
  - **Shop tự bán** = đơn đã quyết toán, `feeAffiliate = 0`;
  - **Chờ quyết toán** = đơn chưa quyết toán và chưa có phí liên kết — chưa biết nguồn.
- Khi đó: ba phần cộng lại = tổng giá trị đơn của kỳ (số "Tổng giá trị SP" ở thẻ Tỷ trọng kênh bán ngay phía trên); hoa hồng = lát "Phí tiếp thị liên kết" ở Cơ cấu Chi phí bên cạnh = tổng cột phí tiếp thị liên kết ở Lãi/Lỗ thực hiện cùng kỳ. Đây là kỳ vọng theo thiết kế sổ cái — **chưa kiểm bằng số**, khi dựng phải có test so từng đồng.
- Cái còn lại không phải "lệch số" mà là **phần xám to ở kỳ ngắn**: Hôm nay gần như toàn "Chờ quyết toán" (Shopee 100 %, TikTok ~80 %), 7 ngày còn hơn nửa, 30 ngày thì gần đủ. Giống hệt cột phí ở Lãi/Lỗ thực hiện đang trống với đơn mới.
- Hai câu hỏi của khách vẫn còn: số không giống "Tiếp thị liên kết" trên Seller Center (sàn tính theo nội dung, gồm đơn hủy); chủ shop Shopee bất ngờ vì ~37 % đơn có phí liên kết.

### 8.3 Vị trí: anh muốn thay ô "Doanh thu vs Chi phí" (hàng 4, 7 cột, cạnh Cơ cấu Chi phí)

- Được: ở kỳ một ngày biểu đồ này chỉ có 2 cột, lặp lại thẻ Doanh thu / Chi phí phía trên.
- Mất nếu thay hẳn: biểu đồ theo ngày duy nhất của trang ở kỳ 7 / 30 ngày; tài khoản SALES đang thấy ô này là "Doanh thu theo ngày" rộng 12 cột, còn thẻ nguồn có hoa hồng + lãi là số tài chính.
- Đề xuất của em (chờ anh chốt): một ô, hai chế độ "Theo nguồn" / "Theo ngày" trên đầu thẻ; kỳ một ngày mở sẵn Theo nguồn, kỳ nhiều ngày mở sẵn Theo ngày; ~~thẻ nguồn tính trên đơn quyết toán trong kỳ~~ (sai — xem 8.4: tính trên đơn tạo trong kỳ, chia ba phần); SALES giữ biểu đồ theo ngày như cũ. Vì kỳ một ngày thẻ nguồn gần như toàn "Chờ quyết toán", chế độ mở sẵn nên xét lại theo 8.4.

## 9. HIỆN TRẠNG MÃ — dựng 19–20/12/2026, commit + push 20/12

Anh chốt: "Em làm trên local theo phương án một. và anh muốn để ở Tổng quan" → một ô, hai chế độ. Giữa chừng anh khoanh bản phác: "Anh cần cái bảng này" = hai Ô LỚN (số to, % doanh số, hoa hồng đã trả, lãi) chứ không phải danh sách dòng.

### 9.1 Khách thấy gì

- Ô "Doanh thu vs Chi phí" (hàng 4 Tổng quan) có thêm nút **Theo ngày / Theo nguồn** ở góc thẻ. Mở sẵn **Theo ngày** (biểu đồ cũ, không đổi); chế độ khách chọn được nhớ theo trình duyệt (`hubsell:dashboard:revenue-card-mode`).
- **Theo nguồn** — tiêu đề "Doanh số theo nguồn", "Đơn phát sinh trong kỳ, chia theo phí tiếp thị liên kết sàn đã báo":
  - dòng "Tổng giá trị SP" + số đơn (cùng số với thẻ Tỷ trọng kênh bán);
  - hai ô lớn **Shop tự bán** / **Qua tiếp thị liên kết**: số tiền, % doanh số · số đơn, "Hoa hồng đã trả" (kèm % trên doanh số nhóm), "Lãi đơn hàng" (kèm biên %);
  - thanh ba đoạn (xanh dương / cam / xám) + dòng **Chờ quyết toán**: số tiền, %, số đơn, câu giải thích "tự về đúng nhóm khi sàn quyết toán, thường sau khoảng 10 ngày" (10 ngày = số đo mục 8.2);
  - một dòng "Tỷ trọng liên kết theo sàn: Shopee x % · TikTok y % · Lazada z %" (chỉ hiện khi có từ 2 sàn). Bảng "Theo từng sàn" ba dòng của bản đầu ĐÃ BỎ 20/12 — xem 9.6.
- Tài khoản không xem được tài chính (SALES), hoặc máy chủ chưa có số nguồn: không có nút, chỉ thấy biểu đồ theo ngày như cũ.

### 9.2 Ba chỗ em cố ý làm khác bản phác — anh xem có đồng ý

1. **Không có mũi tên ▲▼ so kỳ trước.** Kỳ trước đã quyết toán gần đủ, kỳ này thì chưa (phí về trễ 9–12 ngày) → đem so luôn ra "giảm" giả ở cả hai ô. Chưa tìm được cách so nào công bằng.
2. **"Lãi sau phí" đổi tên thành "Lãi đơn hàng"** = Σ `profitAfterTax` (sau giá vốn + phí sàn, CHƯA trừ quảng cáo và chi phí vận hành) — đúng tên và cách tính của trang Lãi/Lỗ thực hiện; ba nhóm cộng lại = lãi đơn hàng của kỳ. Không gọi "lợi nhuận" để khỏi lẫn với thẻ Lợi nhuận dự kiến (đã trừ quảng cáo + vận hành).
3. **Thêm phần "Chờ quyết toán"** (bản phác chỉ có hai nhóm) — thiếu nó thì hai ô không cộng ra tổng của trang (mục 8.4). Không hiện lãi cho nhóm này vì đơn chưa có phí sàn, lãi đang bị đội.

### 9.3 Bản đồ mã

| Chỗ | Việc |
|---|---|
| `backend/src/lib/finance-definitions.ts` | `salesSourceOf` (AFFILIATE / OWN / PENDING) + hai điều kiện SQL cùng luật — định nghĩa MỘT chỗ |
| `backend/src/services/order-ledger.ts` `ledgerOverviewBreakdown` | câu gom theo gian SẴN CÓ thêm các cột `FILTER` (đơn, doanh thu, phí, lãi của nhóm liên kết + chờ quyết toán). Cùng `WHERE`, cùng lượt đọc — **không thêm câu truy vấn nào** |
| `backend/src/lib/overview-totals.ts` | `OverviewChannelTotals` + đường cộng từ dòng đơn (để test so hai đường) |
| `backend/src/routes/analytics.ts` | mỗi dòng `ordersByChannel` thêm `profit`, `affiliateCount / Revenue / Fee / Profit`, `pendingCount / Revenue / Profit` — chỉ khi xem được tài chính |
| `frontend/src/lib/sales-source.ts` | gom dòng gian theo sàn; shop tự bán = phần còn lại; `splitPercent` chia % luôn đủ 100,0 |
| `frontend/src/components/dashboard/revenue-source-card.tsx` | thẻ hai chế độ; `frontend/src/app/page.tsx` gọi thẻ này thay khối Card cũ |
| `backend/scripts/dev-seed-sales-source.ts` | shop thử local (4 gian, 651 đơn / 31 ngày, nhịp quyết toán theo số đo 8.2); `--wide` = tổng kỳ hàng trăm tỷ; `--wipe` |

### 9.4 Đã kiểm (local)

- Test: `overview-totals.test.ts` 6 ca (thêm ca ba nhóm cộng = tổng gian, Σ phí = tổng phí kỳ, Σ lãi = Σ `profitAfterTax`); `overview-ledger-db.test.ts` (câu gom trên sổ = cộng từ dòng đơn, so thêm 8 trường mới, chạy trên database local); web `sales-source.test.ts` 7 ca; `tsc` backend + web sạch; eslint các tệp web đụng tới sạch.
- Trên màn, shop thử, ba kỳ Hôm nay / 7 ngày / 30 ngày: "Tổng giá trị SP" của thẻ nguồn = của thẻ Tỷ trọng kênh bán (3.815.000.000 / 26.396.300.000 / 108.002.300.000 ở bộ số rộng); "Hoa hồng đã trả" = lát "Phí tiếp thị liên kết" ở Cơ cấu Chi phí (không lát / 202.071.100 / 2.013.216.100).
- Co màn, bộ số RỘNG NHẤT (tổng kỳ 108 tỷ, số 12 chữ số): 320 · 375 · 768 · 1024 · 1280 · 1366 · 1440 · 1700 · 1920 — đo bằng JS: không ô nào tràn thẻ, không con số nào bị cắt hay bị phần tử khác đè, trang không cuộn ngang; từ 1024 trở lên thẻ cao bằng thẻ Cơ cấu Chi phí bên cạnh. Ô hẹp: phần "· x %" tự xuống dòng, tên nhóm xuống dòng (không cắt "…"), nút đổi chế độ xuống hàng riêng. Bản tối 1440: nền ô, chữ, ba đoạn thanh đều đọc được.
- Nút đổi chế độ: đổi qua lại được, biểu đồ theo ngày y như cũ, lựa chọn lưu lại.

### 9.5 Chưa kiểm / còn lại

- Trước push 20/12 đã chạy: `npm run build` backend, `tsc` backend + web, eslint tệp web đụng tới, cả bộ test web (137 ca xanh), cả bộ vitest backend (kết quả ở 9.8).
- Chưa nhìn bằng tài khoản SALES thật (mới đọc mã: máy chủ không trả trường nguồn, web không vẽ nút).
- Chưa thử Safari / Firefox, chưa thử số thật production. Kế hoạch chạy của câu gom: `WHERE` không đổi nên kế hoạch không đổi — đây là suy luận, chưa `EXPLAIN` trên production.
- App mobile chưa có thẻ này (máy chủ đã trả số) → ghi vào việc chờ bản build sau nếu anh muốn.
- Thấy lúc soi, KHÔNG phải của việc này, chưa sửa: thẻ **Cơ cấu Chi phí** với số 11 chữ số thì số ở tâm vòng tròn tràn ra ngoài lỗ, nhãn chú thích bị cắt còn "P…", "G…" ở 1280–1440.
- Kỳ **Hôm nay** thẻ nguồn gần như chỉ có "Chờ quyết toán", hai ô lớn là 0 đ (đúng bản chất, mục 8.2) → vì thế mở sẵn Theo ngày.

### 9.6 Thẻ mới không được cao hơn biểu đồ cũ (anh chỉ ra 20/12: "sẽ làm xấu cái bên cạnh")

- Đo ở 1440, shop thử 7 loại chi phí: bản đầu của thẻ nguồn cao **541 px**, biểu đồ theo ngày cũ **425 px** → hàng 4 cao thêm 116 px, thẻ Cơ cấu Chi phí bị kéo cao theo, khoảng trống quanh vòng tròn từ 58 lên 174 px. Đây là lỗi do thẻ mới.
- Sửa: bỏ bảng "Theo từng sàn" (ba dòng), thay bằng MỘT dòng tỷ trọng liên kết theo sàn. Sau sửa thẻ nguồn cao 430 px ở 1280 và 1440 (biểu đồ cũ 446 / 425), 393 px ở 1700 (cũ 425) → thẻ bên cạnh gần như y nguyên lúc chưa có thẻ mới. **Luật giữ về sau: thêm gì vào thẻ nguồn cũng phải đo lại, không vượt chiều cao biểu đồ theo ngày.**
- KHÔNG do thẻ mới, có sẵn (đo ở cả chế độ "Theo ngày"): tên khoản ở chú thích Cơ cấu Chi phí bị cắt — ở 1440 mỗi tên chỉ còn 42–65 px ("Phí …"), ở **1280 còn 0 px (mất hẳn tên, chỉ còn chấm màu + số)**, ở 1700 cắt một phần. Gốc: bố cục vòng tròn trái — chú thích phải gãy theo bề rộng MÀN (`sm:`) chứ không theo bề rộng thẻ. ĐÃ SỬA 20/12 (anh: "Sửa luôn") — xem 9.7.

### 9.7 Thẻ Cơ cấu Chi phí: bố cục theo bề rộng THẺ, tên khoản hiện đủ (20/12)

- Mã: `CostStructure` trong `frontend/src/app/page.tsx`. Bố cục cũ gãy theo bề rộng màn (`sm:flex-row`) → đổi sang theo bề rộng thẻ (`@container`):
  - **Thẻ hẹp (< 36rem — màn dưới khoảng 1830 px):** vòng tròn thu nhỏ 72 px đứng cạnh dòng "Tổng chi" + số đủ chữ số; chú thích trải hết bề ngang bên dưới.
  - **Thẻ rộng:** như cũ — vòng tròn 176 px bên trái, tổng ở tâm. Tổng từ 1 tỷ trở lên viết gọn ở tâm ("66,28 tỷ", số đủ ở `title`) vì số 11 chữ số tràn khỏi lỗ vòng.
  - Tên khoản KHÔNG cắt "…" nữa: thiếu chỗ thì xuống dòng. Thẻ rất hẹp (< 20rem, điện thoại): tên chiếm dòng đầu, số tiền + % xuống dòng dưới.
- Số đo (shop thử 7 loại chi phí, đo bằng JS ở cả hai chế độ của thẻ bên trái; không ô nào tràn thẻ, không chữ / số nào bị cắt):

| Màn | Trước (tên bị cắt) | Sau — số cỡ thường | Sau — số 11 chữ số |
|---|---|---|---|
| 1280 | 446 px, tên 0 px | 479 px | 519 px |
| 1366 | — | 459 px | — |
| 1440 | 425 px, tên 42–65 px | 439 px | 459 px |
| 1700 | 425 px, cắt một phần | 425 px | — |
| 1920 | 425 px | 425 px (bố cục rộng) | 407 px, tâm "66,28 tỷ" |
| 375 / 320 | — | 559 / 579 px, không cuộn ngang | 559 px |

- Hai thẻ của hàng luôn cao bằng nhau. Ở 1280 thẻ bên trái bị kéo cao thêm 33–49 px (số thường) — đây là cái giá của việc hiện đủ tên. Shop thật có 8–11 khoản thì thẻ này vốn đã cao hơn biểu đồ từ trước.
- Bản tối 1440: tên, số, % đọc rõ.
- Chưa kiểm: shop thật nhiều khoản (10–13 dòng, có khoản âm "sàn bù lại"), Safari / Firefox, tài khoản SALES (không thấy thẻ này).

### 9.8 LIVE 20/12/2026 — commit `d415359e`

- Push 10:29:22; máy chủ web `/health` đúng bản lúc 10:31:10; gói JS của app.hubsell.vn có mã thẻ mới lúc kiểm 10:31:30. Không migration, không đổi sổ cái.
- Cả bộ vitest backend trước push: 4.167 xanh / 10 đỏ ở 7 tệp — 9 ca ở 6 tệp đã ghi là đỏ sẵn từ 19/12; 1 ca `pos-shift-db` đỏ khi chạy cả bộ, chạy riêng tệp 4 / 4 xanh. Không tệp nào import mã vừa sửa.
- **Soi production ~10:35 (Chrome, màn 1920, tài khoản shop có số thật, kỳ 30 ngày):** nút Theo ngày / Theo nguồn có mặt; "Tổng giá trị SP" của thẻ nguồn = của thẻ Tỷ trọng kênh bán; ba nhóm cộng lại = tổng; "Hoa hồng đã trả" = lát "Phí tiếp thị liên kết" ở Cơ cấu Chi phí; tỷ trọng shop tự bán 44,1 % · liên kết 42,4 % · chờ quyết toán 13,5 %; không ô nào bị cắt; không lỗi trên console; `GET /api/analytics` 428 và 764 ms. Chế độ Theo ngày: biểu đồ như cũ. Soi xong đã trả lựa chọn chế độ của trình duyệt về như trước.
- Thấy trên shop thật: Cơ cấu Chi phí có 13 khoản nên ở 1920 thẻ cao 592 px (bố cục rộng, như trước bản này) và kéo thẻ bên trái cao theo — biểu đồ theo ngày cao 288 px trong thẻ 592 px, thẻ nguồn cũng hở đáy tương tự. Hở này CÓ SẴN (do số khoản chi), không do bản này; chưa xử lý.
- Chưa kiểm trên production: màn 1280–1440 (bố cục hẹp của Cơ cấu Chi phí) với shop 13 khoản, tài khoản SALES, Safari / Firefox, `EXPLAIN` câu gom.

### 9.9 Nhóm "Chờ quyết toán" đổi màu xanh ngọc (21/12/2026) — LIVE 09:57 `e37966be`

- Anh Trung: "phần chờ quyết toán này anh cần một màu khác cho seller dễ nhìn thấy và cũng phải hài hòa". Màu cũ `slate-300` chìm vào nền, kỳ Hôm nay cả thanh xám nhìn như thanh trống.
- Sửa ở `revenue-source-card.tsx`: chấm + đoạn thanh `bg-teal-500`; dòng Chờ quyết toán thành khối nền `bg-teal-50` bo góc, cùng dạng hai ô phía trên (bản tối tự lật ở `globals.css`).
- Vì sao xanh ngọc: đo độ tách màu với xanh dương + vàng (ΔE OKLab, cả mắt mù màu): xanh ngọc 21,6 thường / 14,1 mù màu — đạt; tím `violet-500` 12,0 / 1,3 — trượt, lẫn với xanh dương "Shop tự bán". Lưu ý: xanh ngọc cũng là màu lát "Chênh lệch phí vận chuyển" ở Cơ cấu Chi phí (13 khoản đã dùng gần hết bảng màu), hai thứ không liên quan nhau.
- Câu chú thích rút còn "… đơn · chưa rõ nguồn; sàn quyết toán xong (khoảng 10 ngày) tự về đúng nhóm." để khối nền không làm thẻ cao lên (câu cũ hai dòng ở 1440 → thẻ 450 px).
- Chiều cao thẻ nguồn / biểu đồ theo ngày: 1280 = 446 / 446; 1440 = 430 / 425 (như trước khi đổi màu); 1920 = 409 / 425.
- Đo 320 · 375 · 1280 · 1440 · 1920 số thường, 320 · 768 · 1000 · 1280 · 1700 số 11–12 chữ số, bản tối 1440: không tràn, không cắt, không cuộn ngang. Màn 320 số chục tỷ: con số rớt xuống dòng dưới, tên nhóm giữ một dòng.
- Push 09:55:16; gói JS của app.hubsell.vn có bản mới lúc 09:57:23. Soi production (Chrome, màn 1920, kỳ Hôm nay, 11 đơn đều chờ quyết toán): khối và thanh đúng màu xanh ngọc, không ô nào tràn thẻ. Chưa thử Safari / Firefox.

## 7. Chưa kiểm

- Chưa gọi thật API nào (TikTok 202609, Shopee AMS bằng app ERP, Lazada SA).
- Chưa đo production: số đơn có phí liên kết, độ trễ phí, số gian TikTok ủy quyền trước 12/10.
- Cách ghép 4 ô TikTok ở mục 2 là suy luận từ tên trường.
- Bản TikTok 202509 chưa mở; bảng trường của `performance_per_hour` có thể chưa mở hết.
