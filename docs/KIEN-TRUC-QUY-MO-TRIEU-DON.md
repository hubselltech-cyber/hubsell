# Kiến trúc Hubsell cho quy mô 50.000 khách, 1 triệu đơn/ngày

Ngày lập: 29/09/2026. Người lập: Claude (Lead Dev). Trạng thái: **anh Trung đã duyệt hướng 30/09/2026**; giai đoạn 0 đã xong và đang chạy trên prod, giai đoạn 1 bắt đầu 30/09/2026 (thiết kế chi tiết: `docs/SO-CAI-DON.md`).

## 0. Tiến độ (cập nhật 14/10/2026)

> **11/12/2026:** bảng dưới là hiện trạng tới 14/10. Hiện trạng tới 11/12 + thứ tự làm tiếp ở **mục 10** cuối tệp (anh Trung duyệt thứ tự 11/12: "Duyệt, làm 4.0"; nhật ký lát 4.0 ở mục 10.5).

| Giai đoạn | Tình trạng |
|---|---|
| 0. Cầm máu | Xong phần đã chốt, đã lên prod (bản `ce65553`) |
| 1. Sổ cái đơn | **Lên prod 30/09/2026, mọi báo cáo đọc sổ** (Báo cáo dòng tiền, Tổng quan, Lãi/Lỗ, Thuế, Đơn lỗ, SKU, Trợ lý, biên lãi quảng cáo 3 sàn); so prod 0 lệch ở mọi lượt so; worker sổ bật (`LEDGER_WORKER_ON=1`). **Đuôi:** (a) ✅ 14/10 gỡ đường lui (lát 3.0 của giai đoạn 3): 9 công tắc `CASH_FLOW_SOURCE`, `OVERVIEW_SOURCE`, `REALIZED_PNL_SOURCE`, `TAX_SOURCE`, `LEDGER_REPORTS_SOURCE`, `ADS_MARGIN_SOURCE`, `TIKTOK_BREAKEVEN_SOURCE`, `LEDGER_SCOPE_PARAMS`, `LEDGER_WRITE_STYLE` + `fetchPnlRows` / `forEachPnlOrderPage` + `?source=` xóa khỏi mã chạy thật; đường đọc đơn gốc chỉ còn ở `integrations/__tests__/pnl-rows-oracle.ts` cho test DB (sổ = đơn gốc); giữ lưới đỡ quảng cáo (anh chốt 30/09) lùi về dòng gọn đọc từ sổ; (b) chưa đo tiêu chí "báo cáo tháng shop 300.000 đơn dưới 2 giây" bằng dữ liệu sinh thử. Chi tiết `docs/SO-CAI-DON.md` mục 9.8 |
| 2. Hàng đợi và webhook | **Gần xong.** Bước 0–4 (nền, webhook Lazada / TikTok / Shopee, đẩy tồn) lên prod 01–02/10; bước 5 hóa đơn lát 1–12 + 14 lên prod 02–03/10, lát 13 (webhook nhà cung cấp hóa đơn) hoãn tới khi có nhà cung cấp có webhook thật. Bước 6 dọn: 6a thời hạn chờ 30 giây (05/10, kiểm 08/10 giữ nguyên); 6b lần một gỡ mã đường cũ (05/10, kiểm 09/10); 6c-1→4 gỡ đường cũ hóa đơn + gom 20 tờ một lệnh (10/10, `1534d61`). **Còn:** 6b lần hai xóa `shopee_webhook_logs` / `tiktok_webhook_logs` sau 31/10 (lượt nhắc 02/11); 6c-5 webhook MISA cũ đi cùng lát 13. Chi tiết `docs/HANG-DOI-BEN.md` mục 4.7 |
| 3. Đồng bộ và các worker còn lại | **Đang làm — nhật ký từng lát ở `docs/DONG-BO-GIAI-DOAN-3.md`.** ✅ 3.0 gỡ đuôi giai đoạn 1 (14/10); ✅ 3.1 hợp đồng "dữ liệu + đầy đủ" cho 6 hàm đồng bộ đơn / yêu cầu hoàn + adapter danh mục, khóa bằng kiểu, Lazada kéo đơn DESC (14/10); ✅ 3.2 mốc nước từng gian — hai cột `ordersWatermarkAt` / `ordersCatchupBeforeAt` trên `Channel`, đọc từ mốc − 30 phút, bị cắt thì vét dần, mốc chỉ tiến khi đọc đủ (14/10 tối); ✅ 3.6 chỉ số HQ mốc nước (dấu hiệu `worker.watermark`, thẻ Worker) + hàng rào test biến cấp module trong `workers/` (15/10, làm trước 3.3 để có thước đo). Còn 3.3 nhịp theo hoạt động, 3.4 bộ giới hạn tốc độ dùng chung ở DB, 3.5 worker còn vòng for → vé, 3.6 chỉ số HQ — kế hoạch 7 lát trình 12/10, anh duyệt làm lần lượt 14/10 |
| 4. Vòng đời dữ liệu và quan sát | Chưa bắt đầu (riêng chỉ mục `Order(channelId, deliveredAt)` đã tạo). Đề nghị (chưa chốt): làm trước phần rẻ — lưu giữ, chỉ mục, chỉ số HQ, test hàng rào; hoãn chia bảng `Order` theo tháng tới khi có mốc dung lượng cụ thể |

Đã làm ở giai đoạn 0: bỏ trần 2.000 đơn của báo cáo; chặn đánh dấu "đã gỡ" nhầm khi danh mục chưa kéo đủ; gỡ lệnh đẩy tồn bị kẹt; bỏ quyết toán giả lập với gian sàn; đồng bộ đơn báo khi bị cắt; số cảnh báo tồn hiện tổng thật; dải nhắc kỳ vượt 20.000 đơn; các định nghĩa tài chính ở mục 9a; tờ khai theo ngày giao; Tổng quan trừ quảng cáo sàn.

Nhóm quảng cáo ở mục 3.2 (A7, A8, A9) đã sửa 01/10/2026 — chi tiết ở `docs/ADS-NHIP-CANH-BAO.md` mục 12; A7 còn phải kiểm số thật trên prod trong khung 0h–7h sau khi lên. Trợ lý quảng cáo vẫn ở chế độ diễn tập.

Xuất phát: sự cố 29/09 (Báo cáo dòng tiền tháng 8 ra lãi 13,19 triệu thay vì 34,29 triệu do trần 2.000 đơn). Anh Trung yêu cầu: không vá từng lỗi, thiết kế theo giả thuyết 50.000 khách, shop có hàng trăm nghìn đơn, hệ thống xử lý trên 1 triệu đơn/ngày.

---

## 1. Tóm tắt

1. Rà soát toàn bộ mã nguồn (5 mũi) ra **142 điểm**: 25 nghiêm trọng, 43 cao, 47 trung bình, 27 thấp. Khoảng 10 điểm trùng nhau giữa các mũi (cùng một worker được nhìn từ hai phía). Các điểm nặng nhất em đã tự mở mã kiểm lại.
2. 142 điểm này quy về **6 khuôn lỗi**. Sửa 6 khuôn thì hết cả loạt; sửa từng điểm thì tháng sau lại có điểm mới.
3. Phải tách hai loại việc, vì cách xử lý khác hẳn nhau:
   - **Tính đúng** (số sai, mất đơn, bán vượt tồn): không phụ thuộc quy mô, một số đang sai NGAY BÂY GIỜ với khách hiện tại. Phải sửa trước, không chờ mốc nào.
   - **Sức tải** (chậm, trễ): phụ thuộc quy mô. Kiến trúc phải làm xong từ sớm để sau này tăng tải chỉ là thêm máy, không phải viết lại. Tiền hạ tầng thì trả theo mốc tăng trưởng như `capacity-plan.ts` đang làm.
4. Thiết kế đích gồm 4 trụ: **sổ cái đơn**, **hàng đợi việc bền**, **đồng bộ có cam kết đầy đủ**, **tự đối soát**.
5. Lộ trình 5 giai đoạn, khoảng 10 đến 12 tuần. Giai đoạn 0 (cầm máu các lỗi tính đúng) mất khoảng 1 tuần và không đổi cấu trúc database.

---

## 2. Giả thuyết thiết kế và con số tải

| Đại lượng | Giá trị thiết kế | Ghi chú |
|---|---|---|
| Khách (chủ shop) | 50.000 | |
| Gian đã nối | khoảng 100.000 | ước 2 gian/khách |
| Đơn mới | 1.000.000/ngày | trung bình 12 đơn/giây, đỉnh sale gấp 5 đến 10 lần |
| Sự kiện sàn | khoảng 5 triệu/ngày | ước 5 sự kiện/đơn, trung bình 60/giây |
| Lệnh đẩy tồn | khoảng 3 triệu/ngày | ước 1,5 SKU/đơn × 2 gian nối |
| Dung lượng đơn | 3 đến 4 GB/ngày | ước 3 đến 4 KB/đơn gồm dòng hàng, sổ kho, chỉ mục |
| Shop lớn nhất | 300.000 đơn/tháng | |

Các số "ước" là giả định của em, chưa đo. Số đo thật hiện có: tài khoản demo 2.661 đơn/tháng, mỗi báo cáo chạy 1,5 đến 4 giây.

Hạ tầng hiện tại: web 512 MB, worker 512 MB, Supabase Pro 8 GB, 39 USD/tháng. Đây là mốc M1 trong `capacity-plan.ts`.

---

## 3. Kết quả rà soát

### 3.1. Tổng số

| Mũi rà | Nghiêm trọng | Cao | Trung bình | Thấp |
|---|---|---|---|---|
| Quảng cáo | 3 | 8 | 9 | 10 |
| Thuế, hóa đơn, KOC, trợ lý, HQ | 6 | 13 | 10 | 7 |
| Đơn hàng, tồn kho, sản phẩm | 9 | 9 | 12 | 5 |
| Worker, webhook, hạ tầng database | 7 | 13 | 16 | 5 |
| **Cộng** | **25** | **43** | **47** | **27** |

Mũi thứ năm không đếm lỗi mà lập bản đồ công thức Lãi/Lỗ: 40 điểm ghi, 13 nơi đọc.

### 3.2. Đang sai ngay bây giờ, không cần tới quy mô lớn

Cột "Đã kiểm" = em tự mở mã xác nhận, không chỉ dựa vào báo cáo của mũi rà.

| # | Vấn đề | Hậu quả | Đã kiểm |
|---|---|---|---|
| A1 | Đổi tay đơn sang "Đã giao" ở trang Đơn hàng thì hệ thống ghi phí và tiền về **giả lập** rồi đánh dấu đã quyết toán (`orders.ts:432`) | Số bịa lẫn vào Lãi/Lỗ thật | Có |
| A2 | Đơn hủy mà sàn chưa báo tiền hoàn bị tính nguyên giá bán là lãi | Tab "Tất cả" của Lãi/Lỗ tháng 8 thừa 26.049.562 ₫ | Có, số prod |
| A3 | Job đẩy tồn bị kẹt ở trạng thái "đang chạy" sau mỗi lần deploy, không có mã nào gỡ; đối soát tồn bỏ qua SKU đang có job | Tồn trên sàn sai cho tới khi SKU đó đổi tồn lần nữa | Có |
| A4 | Webhook Lazada xử lý trong RAM, không lưu hàng đợi; deploy là mất | Mất sự kiện đổi trạng thái và trừ kho | Có (theo mũi rà, em đọc lại đoạn mã) |
| A5 | Một khái niệm có nhiều định nghĩa: "đơn lỗ" 3 cách, "đơn tính doanh thu" 2 cách, lợi nhuận quảng cáo dùng cột khác Lãi/Lỗ | Hai trang ra hai số | Có |
| A6 | Ngày giao của Shopee và Lazada ghi bằng giờ đồng bộ, không phải giờ sàn báo | Mọi thứ tính theo ngày giao (hạn xuất hóa đơn) bị lệch | Chưa |
| A7 | Shopee từ 00:00 đến 07:00 lấy số quảng cáo "hôm nay" thành hôm qua do dùng giờ máy chủ | Luật chặn tăng vọt mù 7 tiếng mỗi đêm | Có — đã sửa 01/10 |
| A8 | Bảng điểm Trợ lý quảng cáo 90 ngày nhưng chỉ nạp 30 ngày chi tiêu | Chấm đúng/sai của máy bị sai với kế hoạch cũ hơn 30 ngày | Có — đã sửa 01/10 |
| A9 | Tự dừng chiến dịch giới hạn 5 lệnh/ngày, lệnh bật lại được xử lý trước lệnh dừng | Chiến dịch lỗ thứ 6 trở đi vẫn chạy | Có — đã sửa 01/10 (bỏ trần) |
| A10 | Route tạo đơn giả `/mock-order` đang mở trên prod | Rủi ro bảo mật và dữ liệu | Chưa |

### 3.3. Sẽ sai khi khách lớn lên, và sai trong im lặng

| # | Vấn đề | Ngưỡng bắt đầu sai |
|---|---|---|
| B1 | Đồng bộ danh mục có trần trang; SKU ngoài danh sách vừa kéo bị chuyển "đã gỡ" và ngừng đẩy tồn (`product-sync.ts:83`) | Shopee, TikTok 20.000 sản phẩm; Lazada 10.000 |
| B2 | Đồng bộ đơn có trần trang, lần nạp lịch sử 90 ngày bỏ các cửa sổ MỚI nhất, và cờ "cần nạp" vẫn bị hạ | 10.000 đơn (Shopee, Lazada), 2.500 đơn (TikTok) |
| B3 | Biên lãi quảng cáo tính trên tập đơn bị cắt, cờ cắt bị bỏ qua | 20.000 đơn/30 ngày (Shopee, Lazada), 8.000 đơn/60 ngày (TikTok) |
| B4 | Tờ khai thuế quý/năm và ngưỡng doanh thu 1 tỷ tính qua phanh 20.000 đơn; kỳ nhỏ nhất chọn được là một quý | 20.000 đơn/quý |
| B5 | Tự xuất hóa đơn 20 tờ/shop/lượt, 15 phút/lượt, chạy tuần tự mọi shop | 1.920 đơn giao/ngày |
| B6 | Kiểm trạng thái hóa đơn với cơ quan thuế 400 tờ/shop/ngày, chỉ nhìn 30 ngày | 400 hóa đơn/ngày |
| B7 | KOC tính lãi trên 5.000 đơn lấy không theo thứ tự | 5.000 đơn gán KOC/kỳ |
| B8 | Số cảnh báo đồng bộ tồn hiển thị tối đa 100 | 100 cảnh báo |
| B9 | Đối soát hoàn, mã vận đơn, giao thất bại có trần gọi mỗi lượt và luôn ưu tiên cùng một nhóm đơn | 30 đến 60 đơn cần xử lý mỗi lượt |
| B10 | Báo cáo tài chính còn phanh 20.000 đơn (đã báo ra giao diện ở trang Dòng tiền, các trang khác chưa) | 20.000 đơn/kỳ |

### 3.4. Sức tải: không theo kịp

| # | Thành phần | Sức xử lý hiện tại | Nhu cầu ở quy mô thiết kế |
|---|---|---|---|
| C1 | Worker đồng bộ gian | 540 gian/giờ (3 gian mỗi 20 giây) | 100.000 đến 600.000 lượt/giờ |
| C2 | Hàng đợi webhook Shopee | 1 luồng, khoảng 1 việc/giây | khoảng 30 việc/giây |
| C3 | Hàng đợi đẩy tồn | 1 luồng, khoảng 1 việc/giây | khoảng 35 việc/giây |
| C4 | Đồng bộ danh mục | 1.440 gian/ngày | 100.000 gian/đêm |
| C5 | Làm mới token | khoảng 800 gian/giờ | khoảng 12.500 gian/giờ |
| C6 | Đối soát tồn | 1 vòng khoảng 104 giờ | 1 vòng mỗi 6 giờ |
| C7 | Kết nối database của worker | 3 kết nối cho khoảng 14 luồng việc | |
| C8 | Dung lượng database | 8 GB | đầy sau 2 đến 3 ngày |
| C9 | Hạn mức API sàn | TikTok Ads 80.000 lệnh/ngày cho cả app, đủ khoảng 1.700 shop | 50.000 shop |

Sức xử lý ở C2, C3 là suy từ chuỗi lệnh gọi, chưa đo.

Hệ quả nguy hiểm nhất của C1: cửa sổ quét (2 ngày với đơn, 7 ngày với đối soát) ngắn hơn thời gian đi hết một vòng gian (ít nhất 7,7 ngày). Khi đó dữ liệu rơi vào khe hở **mất vĩnh viễn** chứ không chỉ đến trễ.

---

## 4. Chẩn đoán: 6 khuôn lỗi

| Khuôn | Mô tả | Ví dụ |
|---|---|---|
| K1. Cộng trong bộ nhớ server | Kéo từng dòng lên rồi cộng bằng code, nên buộc phải có trần | Mọi báo cáo tài chính, biên lãi quảng cáo, KOC, HQ |
| K2. Trần im lặng | Cắt dữ liệu mà không báo cho nơi gọi và người dùng | B1 đến B10 |
| K3. Coi "chưa đọc hết" là "không có" | Lấy danh sách chưa đầy đủ làm căn cứ để xóa, hạ cờ, đánh dấu đã gỡ | B1, B2 |
| K4. Trạng thái nằm trong RAM | Cờ đang chạy, hàng đợi, bộ đếm, cache nằm trong tiến trình | A4, toàn bộ worker, bộ giới hạn tốc độ gọi sàn |
| K5. Vòng tuần tự qua mọi shop | Một vòng for đi hết khách, thời gian tăng theo số khách | C1, C4, C5, C6, báo cáo tuần, tự xuất hóa đơn |
| K6. Nhiều công thức cho một khái niệm | Mỗi trang tự tính | A5, KOC, Tổng quan cũ, HQ |

---

## 5. Nguyên tắc kiến trúc

Đây là các bất biến, mọi tính năng mới phải tuân theo.

1. **Tiền ghi sổ một lần cho từng đơn, tổng do database cộng.** Không cộng tiền trong bộ nhớ server.
2. **Mọi lần đọc từ sàn phải trả kèm "đầy đủ" hay "bị cắt".** Kết quả bị cắt không được dùng để xóa, hạ cờ hay đánh dấu đã gỡ.
3. **Không có trần im lặng.** Có giới hạn thì phải hiện cho người dùng và đếm lên HQ.
4. **Việc nền là bản ghi bền trong database**, có người nhận, có hạn, có nhịp tim, có thử lại. Không có việc nào chỉ sống trong RAM.
5. **Mọi tiến trình chạy được nhiều bản song song.** Khóa, bộ đếm, giới hạn tốc độ nằm ở nơi dùng chung.
6. **Mỗi khái niệm một định nghĩa**, đặt tên, viết ở một chỗ, có test.
7. **Hệ thống tự phát hiện sai lệch** trước khách: đối soát sổ với đơn gốc hằng đêm, đo độ trễ từng hàng đợi.
8. **Sức tải tăng bằng cách thêm máy**, không bằng cách sửa code.

---

## 6. Thiết kế đích

### 6.1. Sổ cái đơn

**Cấu trúc**

- `OrderLedger`: mỗi đơn một dòng. Chứa toàn bộ kết quả của công thức Lãi/Lỗ (giá trị sản phẩm, voucher, từng nhóm phí, thuế sàn, tiền hoàn, giá vốn, giá vốn thu hồi, doanh thu, lợi nhuận) cùng các cột để lọc và nhóm: chủ shop, gian, sàn, trạng thái giao, trạng thái hoàn, đã quyết toán hay chưa, loại hoàn.
- `OrderLineLedger`: mỗi dòng hàng một dòng. Dùng cho Lãi/Lỗ theo SKU và biên lãi quảng cáo. Phí của đơn được phân bổ xuống dòng theo tỷ trọng, lưu sẵn.
- Ba cột ngày, mỗi cột kèm khóa ngày theo giờ Việt Nam: ngày tạo đơn (cơ sở hiện tại), ngày giao, ngày quyết toán.
- Cột **chủ shop trực tiếp** trên sổ. Hiện bảng đơn không có cột này, 49 truy vấn phải lọc vòng qua bảng gian.
- Chia bảng theo tháng (partition) ngay từ đầu. Làm lúc bảng còn nhỏ thì rẻ, làm sau thì phải dừng hệ thống.

**Giữ sổ luôn đúng**

| Cơ chế | Mục đích |
|---|---|
| Trigger ở database đánh dấu "cần tính lại" khi đơn, dòng hàng hoặc bản kê đối soát đổi | Không phụ thuộc việc lập trình viên nhớ gọi hàm. 40 điểm ghi hiện có, gồm cả các lệnh SQL sửa giá vốn hàng loạt không trả về danh sách đơn, đều được bắt |
| Worker tính lại các đơn bị đánh dấu | Sổ mới trong vài giây |
| Báo cáo tính lại các đơn còn bị đánh dấu trong kỳ trước khi cộng | Số luôn đúng tại thời điểm xem |
| Số phiên bản công thức trên từng dòng | Đổi công thức thì tính lại nền, không trộn hai công thức trong một báo cáo |
| Job đêm tính lại một mẫu đơn từ dữ liệu gốc, so với sổ | Lệch một đồng là báo đỏ lên HQ |

**Không lưu vào sổ**: thuế bổ sung (tính trên tổng kỳ, kẹp về 0 khi lỗ), tên gian, mã SKU kho. Ba thứ này lấy lúc đọc.

**Báo cáo** chuyển thành truy vấn cộng trong database. Trang danh sách từng đơn phân trang ở database. Không còn phanh 20.000.

### 6.2. Hàng đợi việc bền

- Dùng hàng đợi trên chính Postgres. Em nghiêng về thư viện pg-boss (đã có trong danh mục việc của mốc M4). Lý do chọn Postgres thay vì Redis: ghi đơn và xếp việc nằm **chung một giao dịch**, nên không thể có chuyện đơn đã ghi mà việc đẩy tồn bị mất. Ở 60 sự kiện/giây Postgres đủ sức.
- Mỗi việc có: khóa chống trùng, người nhận, hạn giữ, nhịp tim, số lần thử, giãn cách thử lại, hàng đợi lỗi để người xem.
- Việc bị kẹt được gỡ theo hạn giữ, không theo lúc khởi động tiến trình.
- Bốn nhóm hàng đợi tách nhau để nhóm này nghẽn không kéo nhóm kia: sự kiện sàn, đẩy tồn, đồng bộ định kỳ, việc nặng (nạp lịch sử, xuất tệp, nhập Excel).
- Cả ba sàn đi qua cùng một đường nhận webhook: kiểm chữ ký, ghi hàng đợi, trả 200.
- Mọi lệnh gọi sàn có thời hạn chờ. Hiện không lệnh nào có.
- Các việc chạy trong request (so sánh tồn, đồng bộ tay, nối nhanh, nhập Excel, xác nhận hàng loạt) chuyển thành việc nền có thanh tiến độ.

**Đã kiểm 01/10/2026**: pg-boss chạy được qua bộ gộp kết nối của Supabase (kết quả và phần chưa kiểm ở `docs/HANG-DOI-BEN.md` mục 1).

### 6.3. Đồng bộ có cam kết đầy đủ

- **Webhook là đường chính**, quét định kỳ là lưới an toàn.
- Quét theo **mốc nước** của từng gian: lưu thời điểm đã đọc tới, lần sau đọc tiếp từ đó. Không còn cửa sổ cố định 2 ngày, nên không còn khe hở mất dữ liệu.
- Đơn không đổi thì không ghi lại. Hiện mỗi đơn bị ghi lại tới 288 lần trong 2 ngày.
- Mọi hàm đọc từ sàn trả về kiểu `{ dữ liệu, đầy đủ }`. Trình biên dịch buộc nơi gọi xử lý trường hợp chưa đầy đủ.
- Đánh dấu "đã gỡ", hạ cờ nạp lịch sử chỉ được chạy khi lần đọc đầy đủ.
- Nhịp quét theo mức hoạt động: gian vừa có đơn quét dày, gian im ắng quét thưa.

### 6.4. Hạn mức API sàn

Đây là giới hạn **bên ngoài**, kiến trúc nào cũng không vượt được.

- Bộ giới hạn tốc độ và cầu dao dùng chung giữa các tiến trình.
- Ngân sách lệnh gọi theo app và theo shop, ưu tiên việc ảnh hưởng tiền và tồn kho.
- Lập hồ sơ xin nâng hạn mức với từng sàn theo mốc tăng trưởng. TikTok Ads 80.000 lệnh/ngày chỉ đủ khoảng 1.700 shop.

### 6.5. Tồn kho

- Trừ kho và xếp lệnh đẩy tồn trong cùng một giao dịch.
- Gộp lệnh đẩy theo SKU, đẩy theo lô khi sàn cho phép.
- Đối soát tồn chia theo gian, nhận việc qua hàng đợi, chạy song song.
- Giao dịch ghi đơn có thời hạn rõ ràng, khóa theo thứ tự cố định để tránh khóa chéo khi SKU bán chạy.

### 6.6. Thuế và hóa đơn

- Xuất hóa đơn qua hàng đợi theo shop, sức xử lý tăng theo số worker.
- Ràng buộc duy nhất ở database: một đơn một hóa đơn gốc.
- Tờ khai và ngưỡng 1 tỷ tính từ sổ cái.
- Kiểm trạng thái với cơ quan thuế tới khi có kết luận, không bỏ sau 30 ngày.

### 6.7. Quảng cáo

- Biên lãi, hòa vốn, nhịp bán tính từ sổ dòng hàng bằng truy vấn cộng.
- Dùng cùng cột lợi nhuận với trang Lãi/Lỗ.
- Hàng đợi riêng cho nhịp quảng cáo.

### 6.8. Vòng đời dữ liệu

- Chia bảng theo tháng: đơn, dòng hàng, sổ kho, nhật ký webhook, hiệu suất quảng cáo theo ngày.
- Chính sách lưu giữ cho mọi bảng nhật ký.
- Bổ sung chỉ mục còn thiếu (danh sách cụ thể ở phụ lục B).

### 6.9. Quan sát

Trang HQ Sức khỏe thêm: độ trễ và độ dài từng hàng đợi, tỷ lệ lần đọc bị cắt, số đơn lệch sổ, số gian quá hạn quét, thời gian một vòng đối soát.

### 6.10. Hàng rào chống tái phạm

- Test tự động chặn truy vấn cộng tiền có giới hạn số dòng.
- Test chặn biến trạng thái cấp tiến trình trong thư mục worker.
- Danh mục định nghĩa (đơn lỗ, đơn tính doanh thu, lợi nhuận) ở một tệp, các trang chỉ được gọi.

---

## 7. Lộ trình

Nguyên tắc chuyển đổi: chạy song song cũ và mới, so khớp trên dữ liệu prod, khớp thì mới chuyển. Mỗi bước có đường lui.

| Giai đoạn | Nội dung | Thời gian | Đổi database |
|---|---|---|---|
| **0. Cầm máu** | A1 đến A10, B1, B2, A3; hiện cờ "bị cắt" ở mọi trang còn thiếu | 1 tuần | Không |
| **1. Sổ cái đơn** | Bảng sổ, trigger, worker tính lại, dựng sổ cho đơn cũ theo lô; chuyển lần lượt Dòng tiền, Lãi/Lỗ, Tổng quan, Thuế, SKU, KOC, quảng cáo | 3 tuần | Có |
| **2. Hàng đợi và webhook** | Hàng đợi bền; webhook 3 sàn; đẩy tồn; thời hạn chờ cho lệnh gọi sàn | 2 đến 3 tuần | Có |
| **3. Đồng bộ và các worker còn lại** | Mốc nước, cam kết đầy đủ; danh mục, token, đối soát tồn, hóa đơn, báo cáo tuần chuyển sang hàng đợi | 2 đến 3 tuần | Có |
| **4. Vòng đời dữ liệu và quan sát** | Chia bảng theo tháng, lưu giữ, chỉ mục, chỉ số HQ, hàng rào | 2 tuần | Có |

Hạ tầng (số worker, cỡ database) nâng theo mốc trong `capacity-plan.ts`. Sau giai đoạn 3, nâng tải là đổi cấu hình và thêm máy.

**Tiêu chí nghiệm thu giai đoạn 1**: với mọi bộ lọc, số từ sổ khớp từng đồng với số tính từ đơn gốc trên toàn bộ dữ liệu prod; báo cáo tháng của shop 300.000 đơn (dữ liệu sinh thử) trả về dưới 2 giây.

---

## 8. Điều em không cam kết và rủi ro

- **Số của sàn đến trễ hoặc sàn điều chỉnh sau đối soát.** Báo cáo đúng theo dữ liệu đã có và đổi khi sàn gửi số mới.
- **Hạn mức API sàn.** Nếu sàn không nâng, một số tính năng quảng cáo phải giới hạn theo gói.
- **Chi phí hạ tầng ở 1 triệu đơn/ngày** là hàng nghìn USD/tháng. Em chưa lập dự toán chi tiết.
- **Dựng sổ cho đơn cũ** là thao tác đọc nặng nhất của cả lộ trình. Phải chạy theo lô, ngoài giờ cao điểm, có giám sát lưu lượng Supabase.
- **Trigger làm mỗi lần ghi đơn chậm thêm một chút.** Phải đo trước khi bật trên prod.
- Các con số sức xử lý ở mục 3.4 phần lớn là suy luận từ mã, chưa đo tải thật.

---

## 9a. Anh Trung đã chốt (30/09/2026)

| # | Quyết định | Tình trạng |
|---|---|---|
| 1 | Duyệt hướng 4 trụ. Hạ tầng nâng dần theo mốc trong HQ; code làm chuẩn cho quy mô lớn ngay | Đang làm |
| 2 | Đơn lỗ là đơn có lãi < 0 (anh xác nhận lại 30/09) | Đã code: `isLossOrder`, áp cho trang Đơn lỗ, lọc Lợi nhuận âm, chuông cảnh báo, Trợ lý |
| 6 | Đơn hủy coi như doanh thu bằng 0 | Đã code trong công thức gốc; tiền về âm (phí sàn vẫn trừ) giữ nguyên |
| 7 | ~~Đơn chưa có giá vốn loại khỏi lợi nhuận, vẫn tính doanh thu~~ → **ĐỔI 02/11/2026 (anh chốt), áp mã 04/11/2026:** đơn chưa có giá vốn tính như **giá vốn 0 đ**, vẫn đếm và ghi rõ "X đơn chưa có giá vốn — đang tính với giá vốn 0 đ. Nhập giá vốn" | Đã code 04/11 (commit Lát B): Báo cáo dòng tiền, Lãi/Lỗ, Tổng quan, Thuế, Trợ lý; ROI/ROAS hòa vốn quảng cáo KHÔNG đổi (vẫn gạt đơn thiếu giá vốn). Khảo sát + lý do: `docs/TAI-CHINH-GIA-VON-0-ROI-ROAS-KHAO-SAT-02-11.md` |
| 3 | Đơn ĐANG hoàn không tính vào doanh thu | Đã code: `lib/finance-definitions.ts`, áp cho Tổng quan, Báo cáo dòng tiền, Trợ lý |
| 4 | Quyết toán giả lập bỏ hẳn với gian sàn | Đã code: chỉ còn gian Offline |
| 5 | Tờ khai thuế tính theo ngày sàn báo giao thành công, giống báo cáo thuế của các sàn | Đã code, nằm sau công tắc `TAX_DECLARATION_BY_DELIVERED=1`; bật sau khi sửa mốc giao đơn cũ (xem dưới) |
| 8 | ~~Báo cáo thuế: đơn chưa có giá vốn loại khỏi thuế bổ sung~~ → **ĐỔI 04/11/2026 (đi theo #7, mặc định em đề xuất, anh không chốt khác trước 20:00 04/11):** thuế bổ sung tính trên cùng lợi nhuận kỳ (đơn thiếu giá vốn = giá vốn 0 — trích DƯ, dè dặt); cảnh báo "X đơn chưa có giá vốn đang tính với giá vốn 0 đ trong thuế bổ sung" | Đã code 04/11. Chỉ có nghĩa khi thuế bổ sung tính trên lợi nhuận; tính trên doanh thu thì giá vốn không ảnh hưởng |

**Về quyết định 2.** Đơn thiếu giá vốn mà lãi vẫn âm thì vẫn là đơn lỗ: bổ sung giá vốn chỉ làm số âm thêm. Lãi bằng 0 không phải lỗ.

**Về quyết định 7 (bản 04/11/2026).** Đẳng thức mọi trang: **Doanh thu − Chi phí = Lợi nhuận** (không còn vế "phần lợi nhuận của đơn chưa có giá vốn"; API vẫn trả `missingCost.excludedProfit` nhưng luôn 0 để mobile cũ tự đóng thác nước). Cờ `missingCostPrice` giữ để đếm + nhắc nhập giá vốn, và từ sổ v4 (04/11) chỉ bật khi có dòng giá bán > 0 mà giá vốn ≤ 0 (quà tặng 0 đ không còn làm đơn "thiếu giá vốn"). Quảng cáo (biên lãi, hòa vốn, luật tự động) vẫn gạt đơn có cờ khỏi tử lẫn mẫu, độ phủ < 90 % → không kết luận — không đi qua phép cộng của báo cáo tài chính nên không đổi. Bản 30/09 → 04/11: Doanh thu − Chi phí − phần lợi nhuận của đơn chưa có giá vốn = Lợi nhuận.

**Về quyết định 3.** "Đang hoàn" là đơn có hàng hoàn chưa xử lý xong: đang chờ về kho, đã quét nhận chưa nhập kho, hoặc hỏng/mất đang chờ khiếu nại. Hoàn đã xong (nhập kho, khiếu nại thắng hoặc thua) thì đơn quay lại báo cáo, tiền hoàn nằm ở dòng "Tiền hoàn trả khách". Thẻ Doanh thu có thêm dòng tham khảo "Đang hoàn/trả".

**Về quyết định 5.** Mốc là lúc sàn báo đơn giao thành công (Shopee: Hoàn thành). Trình tự bật:

1. Deploy bản có `lib/delivered-at.ts`: đơn mới lấy thời điểm sàn cập nhật đơn; đơn cũ tự sửa mỗi khi được đồng bộ lại.
2. Chạy SQL tạo chỉ mục `Order(channelId, deliveredAt)` trên Supabase (`prisma/migrations/20260930090000_order_delivered_at_index`).
3. Chạy một lần `npx tsx scripts/fix-delivered-at.ts` trên Render Shell của worker để sửa mốc giao đơn cũ Shopee và Lazada (mặc định 200 ngày). TikTok không cần, đã dùng mốc của sàn từ đầu.
4. Đặt `TAX_DECLARATION_BY_DELIVERED=1` trên Render (web). Trước bước này tờ khai vẫn cắt theo ngày tạo đơn như cũ.

Lý do phải có công tắc: trước 30/09 mốc giao ghi bằng giờ đồng bộ, đơn nạp lịch sử lúc nối gian mang ngày nạp. Bật tờ khai mới khi chưa sửa thì đơn của quý trước bị xếp nhầm sang quý nối gian.

Giới hạn còn lại: mốc lấy từ "thời điểm sàn cập nhật đơn lần cuối" là xấp xỉ. Đơn đã giao rồi mới phát sinh thay đổi (ví dụ hoàn hàng) mà Hubsell chỉ thấy lần đầu sau thay đổi đó thì mốc sẽ muộn hơn thực tế.

## 9. Việc cần anh Trung chốt (danh sách gốc 29/09)

1. Duyệt hướng 4 trụ và thứ tự 5 giai đoạn.
2. Cho làm giai đoạn 0 ngay.
3. Chốt định nghĩa:
   - Đơn lỗ: lãi nhỏ hơn 0, hay nhỏ hơn hoặc bằng 0? Có tính đơn thiếu giá vốn không?
   - Đơn đang hoàn có tính vào doanh thu không? Hiện Tổng quan loại, Báo cáo dòng tiền tính.
   - Đơn hủy chưa có số hoàn từ sàn: coi doanh thu bằng 0?
4. A1: bỏ hẳn việc ghi quyết toán giả lập khi đổi tay sang "Đã giao", hay chỉ giữ cho gian Offline?
5. Tờ khai thuế tính theo ngày tạo đơn, ngày giao hay ngày quyết toán? Việc này cần ý kiến kế toán.

---

## 10. Kế hoạch làm tiếp (lập 11/12/2026 — anh Trung DUYỆT thứ tự cùng ngày: "Duyệt, làm 4.0"; lát 4.0 đã lên production `d7707d0d` 22:56 11/12, xem 10.5; lát 4.1 đã lên production `1f2fff21` 23:30 11/12, bảng đã thu gọn 23:46, xem 10.6; lát 4.2 phần một (cổng của cảnh báo cháy hàng) lên production `d0e292a8` 00:21 12/12, xem 10.7; lát 4.3 lên `dfd83e1f` 00:53 12/12 rồi PHẢI RÚT NGAY, xem 10.8(f); lát 4.4 = kịch bản `plan-fence.ts`, xem 10.9)

Anh Trung 11/12 ~22:30, sau lượt đo "khách kêu tải trang chậm" (`docs/HQ-SUC-KHOE.md` mục 11/12 ~22:05): *"Kế hoạch quy mô triệu đơn, em cho anh kế hoạch tiếp tục để chúng ta tiếp tục làm."*

### 10.1. Hiện trạng thật tới 11/12/2026 (đọc lại docs + mã, không đo thêm)

| Phần | Tình trạng | Còn lại |
|---|---|---|
| GĐ 0 cầm máu | ✅ | — |
| GĐ 1 sổ cái đơn | ✅ prod từ 30/09, đường lui gỡ 14/10 | Tiêu chí "báo cáo tháng shop 300.000 đơn < 2 giây" CHƯA đo. 11/12: `GET /api/finance/analytics` là route chậm nhiều nhất (491 lượt ≥ 5 s / 10 giờ) |
| GĐ 2 hàng đợi + webhook | Gần xong | 6b lần hai (hai bảng `shopee_webhook_logs` / `tiktok_webhook_logs` vẫn còn trong schema — hạn "sau 31/10" đã qua); 6c-5 đi cùng lát 13 đang hoãn |
| GĐ 3 đồng bộ | ✅ 3.0, 3.1, 3.2, 3.6, 3.7, 3.8 | **3.9** kéo danh mục tăng dần: chạy bóng từ 05/11, chưa bật. **3.3** nhịp theo hoạt động: thiết kế trình 17/10, anh chưa nhận 2 số. **3.5** worker còn vòng for → vé: chưa. **3.4** bộ giới hạn tốc độ ở DB: nền ĐÃ CÓ ở lớp gọi sàn Pha B (`api_rate_keys`, GCRA) → không làm lại ở đây, phần còn lại là chuyển các luồng qua cổng (Pha C / D) |
| Lớp gọi sàn (`docs/CUNG-HOA-LOP-GOI-SAN.md`) | Pha A, B ✅; Pha C: bóng 2 gian từ 19/10, lát 2 ghi Order bật MỘT gian ANO từ 28/10; 5f lát 1 (webhook TikTok qua cổng) `all` từ 07/12, đo 24 giờ ĐẠT | Đo 7 ngày ANO mới một phần (04/11, thiếu log Render) — nay đã chạy song song 6 tuần; gian thứ hai; Pha D lát 0 → Pha D; 5f lát 2; đóng 5f lát 1 |
| GĐ 4 vòng đời dữ liệu + quan sát | Chưa bắt đầu (trừ chỉ mục `Order(channelId, deliveredAt)`) | Toàn bộ. Đề xuất 15/11 "đèn câu lệnh chậm + hàng rào kế hoạch câu lệnh" anh chưa duyệt |

Lát cuối của kế hoạch này là 3.9 ngày 05/11; lớp gọi sàn có thêm 5f lát 1 ngày 07/12. Tải cùng kỳ: đơn / ngày 7,3 nghìn → 14,9 nghìn (01 → 10/12), database 7,06 GB (25/11) → 10,7 GB, RAM database vẫn 2 GB.

### 10.2. Vì sao em đề nghị đổi thứ tự (nêu một lần, có số)

Thứ tự gốc là 3 → 4. Số đo 25/11 và 11/12 cho thấy thứ đang làm khách chậm là **đọc đĩa của việc nền định kỳ + báo cáo tính lại mỗi lượt mở**, tức phần "vòng đời dữ liệu + quan sát" (GĐ 4) và "việc hiếm phải đi theo sự kiện" (3.3 / 3.5), không phải đường đọc sàn. Hai dấu hiệu là lỗi quay lại lần hai, nên theo luật "lần hai = sửa thiết kế, không chỉnh số":

- **Hàng đợi:** 28/10 anh chốt hạ lưu giữ việc đã xong của `evt.order` 7 ngày → 1 ngày vì ba câu giám sát của pg-boss quét cả bảng (372 nghìn việc, 141 MB). 11/12: lưu 1 ngày đã là 170 nghìn việc, 130 MB, ~80 MB đọc đĩa mỗi phút. Ở 1 triệu đơn / ngày × 6–8 sự kiện / đơn là 6–8 triệu việc / ngày — không con số lưu giữ nào cứu được; phải để việc đã xong rời khỏi bảng nóng.
- **Cảnh báo hết hàng:** 03/11 là thủ phạm web chết, 25/11 đứng thứ ba về đọc đĩa, 11/12 đứng thứ hai (~11 %). Mỗi 10 phút mỗi chủ shop tính lại 30 ngày đơn; mốc chống quét lại nằm trong RAM (khuôn lỗi số 4 ở mục 4).

Anh giữ thứ tự gốc thì em làm theo thứ tự gốc, không nhắc lại.

### 10.3. Thứ tự đề xuất

Luật chung cho mọi lát: giả thuyết → đo trên database dev có dữ liệu sinh thử cỡ prod → mã + test → chạy bóng hoặc công tắc theo gian → đo trước / sau bằng **MB đọc đĩa mỗi lượt + số dòng `[Đo request]` + số `P2028`** → mới bật. Không nâng compute. Không dựng chỉ mục lớn trong giờ khách. Đổi database trình SQL trước.

**Chặng 1 — Trả đĩa lại cho khách (GĐ 4 phần rẻ + 3.3 / 3.5 + đuôi GĐ 1).** Ước 6–9 ngày làm việc; con số là ước của em, chưa có căn cứ đo.

| Lát | Làm gì | Thuộc | Đổi DB | Điều phải kiểm trước khi viết mã | Anh cần chốt |
|---|---|---|---|---|---|
| **4.0 Thước đo** | (a) Đo chênh `pg_stat_statements` trong đúng giờ đỉnh (13–15h, 21–22h) để xếp hạng thật; đọc `DB_CONNECTION_LIMIT` trên Render; tìm nguồn 10–15 lượt `finance/analytics` trùng một giây. (b) Worker chụp chênh `pg_stat_statements` mỗi giờ → thẻ HQ "câu đọc đĩa nhiều nhất" (đề xuất 15/11) — để các lát sau có số trước / sau mà không phải đo tay | 6.9 | (b) có: 1 bảng nhỏ | Quyền đọc `extensions.pg_stat_statements` từ vai trò ứng dụng | Duyệt (b) — đề xuất 15/11 còn treo |
| **4.1 Hàng đợi: việc đã xong rời bảng nóng** | Việc `evt.order` xong thì không nằm lại trong bảng mà pg-boss quét mỗi phút | 6.8 lưu giữ | Có (cấu hình hàng đợi / chỉ mục) | Ba giả thuyết, chọn bằng số trên dev 170 nghìn + 2 triệu dòng: xóa ngay khi xong (nguồn tra soát vốn là `webhook_events`); câu thống kê đi được chỉ mục một phần; giãn nhịp giám sát. Tra chỗ gọi câu `updateJob` theo `singletonKey` (23 MB / lượt). Rà mọi chỗ đọc việc `completed` | Việc đã xong không còn xem lại được trong bảng hàng đợi (hiện giữ 1 ngày) |
| **4.2 Cảnh báo vận hành theo sự kiện** | `detectStockouts` chỉ chạy cho chủ shop có biến động tồn về ≤ 0 / có đơn mới chạm SKU hết hàng; lượt quét toàn bộ thành lưới thưa; mốc chống quét lại vào database. Rà 12 bộ dò còn lại cùng khuôn | 3.3 / 3.5 | Có thể: 1 cột mốc | Đếm trên prod: mỗi ngày bao nhiêu chủ shop thật sự có SKU về 0 | Độ trễ chuông hết hàng của lưới thưa (hiện ≤ 10 phút) |
| **4.3 Báo cáo không tính lại khi sổ không đổi** | Đo tiêu chí GĐ 1 bằng dữ liệu sinh thử shop 300.000 đơn; trả 304 TRƯỚC khi tính (dấu phiên bản sổ theo chủ shop + kỳ); gộp các lượt trùng đang chạy; sửa nguồn gọi trùng ở web / app nếu là lỗi | Đuôi GĐ 1 | Chưa rõ | `loadCashFlowTotals` hiện đọc bao nhiêu MB / lượt với shop lớn nhất; sổ đã có dấu "đổi lần cuối" dùng được chưa | Không (không đổi số, không đổi độ tươi) — trừ khi phải thêm cột |
| **4.4 Hàng rào** | Test kế hoạch câu lệnh cho câu worker định kỳ trên bảng lớn, dữ liệu giả phân bố xấu | 6.10 | Không | — | Không |

Nghiệm thu chặng 1 (số hôm nay → đích): `P2028` 533 / ngày → dưới 20; dòng `[Đo request]` giờ cao điểm 300+ / giờ → dưới 30; Read IOPS nền 750–1.500 → dưới 500; `/api/auth/me` không còn dòng ≥ 5 giây. Đích là số em đặt để biết đạt hay không, chưa phải cam kết.

**Chặng 2 — Đóng phần dở của đường đọc sàn** (đang chạy song song hai đường = tốn gấp đôi, càng để lâu càng khó so).

| Lát | Làm gì | Chờ gì |
|---|---|---|
| 2a | Đo lại ANO đủ 6 tuần (SQL + log Render) theo tiêu chí Pha D ở CUNG-HOA 5c.3 | Chỉ đọc, làm được ngay |
| 2b | Bật gian thứ hai (đề xuất 04/11: BeuOne) | Anh chốt gian |
| 2c | Pha D lát 0 (3 việc phụ + SQL so lệch + công tắc tắt quét cũ theo gian) → Pha D | Anh gọi |
| 2d | 3.9 kéo danh mục tăng dần: đọc số 5 tuần chạy bóng → bật | Số bóng đạt + anh chốt |
| 2e | 5f: đóng lát 1, làm lát 2 (quét hoàn / hủy TikTok qua cổng, gỡ làn RAM) | Anh gọi |

**Chặng 3 — Phần còn lại của GĐ 3.** 3.3 nhịp quét gian vắng (anh nhận hoặc sửa hai số 7 ngày / 6 giờ, `docs/DONG-BO-GIAI-DOAN-3.md` mục 4); 3.5 năm worker vòng for → vé (token-refresh, lazada-renewal, stock-reconcile, weekly-report, ads-daily-summary); 6b lần hai xóa hai bảng webhook cũ.

**Chặng 4 — GĐ 4 phần nặng.** Lưu giữ `webhook_events` (915 MB) và các bảng nhật ký; chỉ mục thiếu / thừa ở Phụ lục B; chia bảng `Order` theo tháng vẫn hoãn tới mốc (số em tự chọn 14/10: 5 triệu dòng hoặc p95 > 1 giây — anh chưa nhận).

### 10.4. Cố ý không đưa vào

- Nâng compute Supabase / Render: mã chưa sạch, chưa trình.
- Tăng bể kết nối web: chưa có số chứng minh nó giúp khi gốc là đĩa (nhiều câu chạy song song hơn trên đĩa đang nghẽn có thể tệ hơn) → đo ở 4.0 rồi mới bàn.
- Bảng tổng hợp theo ngày: đã rút từ 29/09, không mở lại.

### 10.5. Nhật ký lát 4.0 — Thước đo (11/12/2026 ~22:35–23:05; commit `d7707d0d`, LÊN PRODUCTION 22:56)

Anh Trung: "Duyệt, làm 4.0".

**(a) Đo — đã có câu trả lời (SQL chỉ đọc trên prod + đọc mã)**

| Câu hỏi | Kết quả | Đã kiểm bằng |
|---|---|---|
| Vai trò database của ứng dụng đọc được `extensions.pg_stat_statements` không? | Được. Ứng dụng nối qua Supavisor bằng vai trò `postgres`; `has_table_privilege` + `has_function_privilege` đều đúng | SQL chỉ đọc 22:30 |
| Bể kết nối web là bao nhiêu? | Không mở trang Environment của Render (trang chứa bí mật). Đếm phía database: Supavisor giữ **14** kết nối `postgres` cho CẢ web + worker, 0 đang chạy lúc đo → web không thể vượt mặc định 5 nhiều. Giá trị `DB_CONNECTION_LIMIT` chính xác: CHƯA đọc | `pg_stat_activity` theo `usename` / `application_name` |
| `pg_stat_statements` chứa bao nhiêu mục, chụp có nặng không? | 4.878 mục (trần 5.000, đã đẩy ra 1.020 mục từ 12/10), gộp theo dạng câu còn **2.134**; đọc + gộp mất **0,5 giây**; mốc dạng JSON ≈ 540 KB. Postgres 17.6, khối 8.192 byte | Chạy đúng phần đọc của câu lệnh worker trong SQL Editor |
| Nguồn 10–15 lượt `GET /api/finance/analytics` cùng một giây của một chủ shop? | **Chưa tìm ra — dòng log không đủ thông tin.** Điều đọc được từ mã: Trang chủ web và trang Báo cáo dòng tiền mỗi lần mở gọi **2 lượt** (kỳ này + kỳ trước); rê chuột qua mục menu cũng nạp trước 2 lượt; app gọi ở Tổng quan + Tài chính. `apiFetch` (web lẫn app) **không có timeout** nên chậm không sinh gọi lại; chỉ lỗi mạng / 5xx mới thử lại tối đa 3 lần (1 → 2 → 4 giây) — tức mỗi lượt dính `P2028` kéo thêm tới 3 lượt nữa. Một tab không thể tự ra 10–15 lượt/giây → còn lại là nhiều tab / nhiều nhân viên / app, phải có số mới biết | Đọc `frontend/src/app/page.tsx`, `app/finance/analytics/page.tsx`, `lib/prefetch.ts`, `lib/use-api-query.ts`, `components/shell/query-provider.tsx`, `hubsell-mobile/src/api/client.ts` |
| Đo chênh trong đúng giờ đỉnh (13–15h, 21–22h) | **Chưa** — lúc làm đã qua đỉnh tối. Sau khi (b) lên prod thì thẻ HQ tự có số từng giờ, không đo tay nữa | — |

Để trả lời câu thứ tư, dòng `[Đo request]` (`lib/request-ledger.ts`) được nối thêm ba mẩu ở CUỐI dòng (phần đầu giữ nguyên định dạng): `nhân viên <id>` (chỉ khi người gọi khác chủ shop), `nguồn web|app` (web = có tiêu đề `Origin`), `tham số <8 ký tự băm>` (hai dòng cùng mã = cùng tham số; không in tham số thật). Chỉ là dụng cụ đo.

**(b) Máy đo "câu lệnh đọc đĩa nhiều nhất" — đã viết, chạy ở máy**

- **Bảng mới** (migration `20261211230000_db_statement_watch`, `IF NOT EXISTS`, bật RLS, không khóa ngoài): `db_statement_baseline` — đúng một dòng, bộ đếm cộng dồn của lần chụp gần nhất (JSONB ≈ 540 KB, ghi đè mỗi giờ); `db_statement_samples` — phần chênh của từng giờ, chỉ nhóm đầu (20 dạng câu đọc đĩa nhiều nhất + 10 dạng chạy lâu nhất, trùng thì một dòng) kèm tổng cả giờ; khóa duy nhất (giờ, dạng câu). Giữ **14 ngày** (số tự chọn: đủ so cùng thứ hai tuần liền) ≈ 10.000 dòng. Không chứa dữ liệu khách — Postgres đã thay hằng số bằng `$n`.
- **`services/db-statement-watch.ts`**: MỘT câu lệnh làm cả ba việc trong database (chụp → trừ mốc → gộp dạng câu → ghi nhóm đầu → ghi mốc mới), worker không kéo 5.000 dòng về RAM. Gộp dạng câu = thay mọi danh sách `$1, $2, …` bằng `$n` rồi md5 (Prisma sinh `IN (…)` mỗi độ dài một mã câu riêng). Mục có số lượt nhỏ hơn mốc trước = bị đẩy khỏi `pg_stat_statements` rồi vào lại → chênh = số hiện tại. Khóa tư vấn theo giao dịch + khóa duy nhất → nhiều worker cùng chạy vẫn một mẫu mỗi giờ.
- **`workers/db-statement-watch.ts`**: không tự đếm giờ, cứ 5 phút HỎI database "giờ này chụp chưa" (đọc một dòng mốc) → khởi động lại bao nhiêu lần cũng không lệch, không chụp đôi; không giữ trạng thái nghiệp vụ trong RAM (hàng rào `no-module-state` xanh). Khoảng đo ngoài 30–90 phút (lần đầu, hoặc worker nghỉ quá lâu) thì chỉ đặt lại mốc, không ghi mẫu — mọi dòng trong bảng đều là "một giờ" so được với nhau. Tắt: `DB_STATEMENT_WATCH_OFF=1`. Chi phí: 288 lượt đọc một dòng + 24 lượt chụp ~0,5 giây mỗi ngày.
- **HQ → Sức khỏe**: thẻ "Câu lệnh đọc đĩa nhiều nhất" nằm trọn bề ngang cuối trang (`GET /api/admin/health/db-statements?range=last|peak|24h|7d&sort=read|time`, lá quyền `hq.health`; chỉ đọc bảng mẫu). Bốn khoảng: Giờ gần nhất · Giờ nặng nhất trong 24 giờ · 24 giờ · 7 ngày; bấm tiêu đề cột "Đọc đĩa" / "Thời gian chạy" để đổi cách xếp; bấm dòng xem câu đầy đủ + nơi gọi + nút sao chép. Tên việc (vd "Cảnh báo vận hành · sắp hết hàng") đoán từ chữ của câu lệnh (`frontend/src/lib/db-statement-label.ts`). **Không có mức đỏ / vàng** — chưa có căn cứ để đặt ngưỡng; xem số vài tuần rồi bàn.
- **Giới hạn phải biết khi đọc số**: "đọc đĩa" = khối Postgres xin ngoài bộ đệm của nó — một phần có thể hệ điều hành giữ sẵn trong RAM, nên là mức TRẦN; ở khoảng 24 giờ / 7 ngày, số của một câu chỉ cộng những giờ nó lọt nhóm đầu (dòng tổng thì đủ).
- **Kiểm**: backend `tsc` + `npm run build` sạch; 15 ca test mới (8 ca quyết định + 7 ca chạy đúng câu lệnh thật trên DB dev với bảng nguồn giả: chênh, gộp `IN`, mục vào lại, xếp hạng, tổng, bỏ database khác, nghỉ 3 giờ, dọn 14 ngày, bốn khoảng đọc) + 13 ca `request-ledger` + `no-module-state` xanh; frontend `tsc` + eslint sạch, 5 ca test nhãn. Soi màn ở máy (số seed): 1440 sáng + tối, đo bề ngang 1280 / 1440 / 1700 không tràn; 1024 và 390 bảng cuộn ngang TRONG hộp (trang không tràn). Soi bằng câu dài không dấu cách bắt được một lỗi tràn hộp (1.479 / 1.063 px) → đã sửa cách ngắt chữ.
- **Chưa kiểm lúc viết mã** (đã kiểm sau khi lên prod — xem "Phát hành" bên dưới): câu ghi trên `pg_stat_statements` thật, trạng thái rỗng của thẻ. **Còn chưa kiểm**: mẫu giờ đầu trên prod (≈ 00:03 12/12) và bảng số thật trên thẻ.
- **Tệp**: mới — `backend/prisma/migrations/20261211230000_db_statement_watch/`, `backend/src/services/db-statement-watch.ts` (+ 2 tệp test), `backend/src/workers/db-statement-watch.ts`, `frontend/src/components/admin/db-statement-card.tsx`, `frontend/src/lib/db-statement-label.ts` (+ test); sửa — `backend/prisma/schema.prisma` (2 model), `backend/src/workers/index.ts`, `backend/src/routes/admin-health.ts`, `backend/src/lib/request-ledger.ts` (+ test), `frontend/src/lib/api.ts`, `frontend/src/app/admin/health/page.tsx`.

**Phát hành 11/12 (anh Trung: "Commit và push")**

- Commit `d7707d0d` chỉ gồm việc này: `schema.prisma` tách theo hunk (hai model mới đi, chỉ mục 01/12 của `Order` ở lại cây); việc dở khác (apple-iap, PlanStoreScreen, PageGuard, crash-guard…) không đi theo. Biên dịch + chạy 68 ca test trên ĐÚNG commit trong worktree sạch trước khi push; push 22:54.
- `/health` trả `d7707d0d` lúc **22:56**; migration `20261211230000_db_statement_watch` áp xong 22:56:00, hai bảng đều bật RLS (đọc `_prisma_migrations` + `pg_class`).
- **Câu ghi đã chạy trên `pg_stat_statements` thật**: worker đặt mốc lúc **22:58:02** — 4.784 mục, mốc nén còn 202 KB. Mẫu giờ đầu: mốc 22:58 cách đầu giờ 2 phút nên lượt ~23:03 chỉ đặt lại mốc (khoảng đo < 30 phút), **mẫu đầu tiên có khoảng 00:03 ngày 12/12** (giờ 23:00–24:00). Chưa nhìn mẫu đó.
- Thẻ trên prod (`/admin/health`): hiện đúng trạng thái chờ "Chưa có mẫu trong khoảng này. Máy đo đã đặt mốc lúc 22:58 ngày 11/12…"; `GET /api/admin/health/db-statements` trả trong 0,2 giây.
- **Thấy thêm khi mở trang HQ prod lúc 23:00**: `GET /api/admin/health` (có sẵn, không đổi trong commit này) mất **135 giây**. `pg_stat_activity` lúc đó: câu đếm `webhook_events` theo nguồn đã chạy 34 giây, câu "đơn/ngày cao nhất" trên `Order` 29 giây, cả hai chờ `IO:DataFileRead` — tức chính trang Sức khỏe cũng là một câu đọc đĩa nặng mỗi lần mở (khớp số cộng dồn 200 MB / lượt đo 22:15). Chưa sửa; ghi để xếp vào lát 4.3 (báo cáo không tính lại) hoặc 4.4.

**Việc còn lại của 4.0:** đọc thẻ ở giờ đỉnh 13–15h và 21–22h (xếp hạng thật thay cho số 22:15 ngoài đỉnh); lọc log `[Đo request]` của `finance/analytics` theo `nguồn` / `nhân viên` / `tham số` để chốt nguồn gọi trùng. Hai số này là đầu vào của lát 4.1 – 4.3.

### 10.6. Nhật ký lát 4.1 — Hàng đợi: việc đã xong rời bảng nóng (11/12/2026 ~23:05–23:50; commit `1f2fff21`, LÊN PRODUCTION 23:30, BẢNG ĐÃ THU GỌN 23:46)

Anh Trung: "Làm tiếp". Máy đo của lát 4.0 lúc đó chưa có mẫu giờ nào (mốc đặt lại 23:01 vì worker khởi động lại theo commit tài liệu; mẫu đầu ≈ 00:03 12/12), nên số dưới đây lấy bằng cách trừ thống kê hiện tại cho mốc 23:01 — cùng phép trừ của máy đo, hai lần đọc ở phút thứ 7.

**(a) Đo trên production (SQL chỉ đọc, 23:05–23:10 11/12)**

| Câu hỏi | Kết quả |
|---|---|
| Bảng riêng của `evt.order` | 130 MB (heap 108 MB = 13.804 trang, khóa chính 21 MB), 173.921 dòng, **tất cả `completed`** (cũ nhất 21:12 10/12), 0 việc chờ / đang chạy / hỏng. Dòng trung bình 333 byte (lấy mẫu 2 %): dữ liệu 104 ký tự, khóa 42 ký tự, không có `output`. Việc chạy trung bình 0,27 giây, chờ 3,5 giây |
| Lượt dọn của pg-boss | `maintain_on` = 21:12 mỗi ngày: thư viện dọn **một lần / 24 giờ** (`maintenanceIntervalSeconds` mặc định). Hạn giữ 1 ngày + nhịp dọn 1 ngày → bảng dao động 1–2 ngày việc (≈ 160 → 320 nghìn dòng); tệp bảng nằm ở mức đỉnh |
| Câu đếm mỗi phút (`cacheQueueStats`, "WITH lock AS MATERIALIZED…") trên bảng `evt.order` | 8 lượt / 7 phút 44 giây, **861 MB đọc đĩa = 107,6 MB mỗi lượt** (đúng bằng cả heap), 796 ms mỗi lượt. Lần đọc trước đó 31 giây (khung 7 phút 13 giây): cả database đọc 7.822 MB, câu đếm của pg-boss trên hai bảng 778 MB = **10 %**. Quy ra ngày: ~155 GB. `pg_statio`: bảng này đã đọc đĩa 600,8 triệu trang (4,6 TB) kể từ lần đặt lại thống kê bảng gần nhất (chưa tra ngày) |
| Cùng câu đó trên bảng chung `job_common` (7 hàng đợi còn lại, 5 MB) | 3,1 MB mỗi lượt — không đáng làm |
| Hai câu hết hạn việc đang chạy (`failJobsByTimeout` / `ByHeartbeat`) | 16 lượt, **0 MB** — chỉ mục `_hs` dựng 28/10 đang làm đúng việc |
| Câu "23 MB / lượt" theo `singleton_key` là ai gọi | `upsertQueued` ở `services/webhook-inbox.ts` (sự kiện đến sau mang mã vận đơn → ghi đè việc đang chờ cùng khóa), **chạy TRONG giao dịch nhận webhook**. Từ 12/10: 38.377 lượt, 12,85 MB đọc đĩa / lượt, trung bình 247 ms, chậm nhất **95 giây**. Không chỉ mục nào của pg-boss khớp điều kiện của nó → quét cả bảng |
| Câu tìm việc theo khóa (`findJobs` ← `hasLiveJob` ở worker hàng đợi lỗi) | 29.063 lượt, 13,4 MB / lượt, cũng quét cả bảng |
| Ai đọc việc `completed` | Không mã nào: `queueStats` đọc cột đếm sẵn (chờ / hẹn giờ / đang chạy / hỏng), `hasLiveJob` chỉ nhìn việc còn sống, HQ không hiện số việc đã xong. Một chỗ trong tài liệu dùng nó để đo tay (`docs/CUNG-HOA-LOP-GOI-SAN.md`, bước đo sau khi bật cổng webhook TikTok) — đã ghi chú đường đo thay |

**(b) Ba giả thuyết, so bằng số ở máy** (Postgres 17.10; bảng thử là bản sao cấu trúc bảng thật gồm đủ chỉ mục; dựng "2 ngày việc rồi dọn 1 ngày" để tệp có chỗ trống như prod; câu lệnh lấy thẳng từ `pg-boss/dist/plans.js` 12.35.1; "MB chạm" = trang đọc + trang trúng bộ đệm của `EXPLAIN (ANALYZE, BUFFERS)`, lúc bộ đệm bị đẩy liên tục như prod thì chạm ≈ đọc đĩa). Bảng thử 174 nghìn dòng ra heap 104,6 MB và câu đếm chạm 104,6 MB — khớp 107,6 MB đo trên prod.

| Phương án | Câu đếm mỗi phút | Ghi đè theo khóa | Tìm theo khóa | Lượt dọn | Chỉ mục | Ở 2 triệu việc |
|---|---|---|---|---|---|---|
| Hiện trạng (giữ 1–2 ngày) | 104,6 MB | 104,6 MB | 104,6 MB | 104,6 MB | 20,6 MB | câu đếm **1.202 MB** mỗi phút, 1,3 giây |
| 2 — thêm chỉ mục (một chỉ mục phủ cho câu đếm + một chỉ mục theo khóa) | 17,2 MB (18,2 MB khi có 1.100 việc mới chưa kịp VACUUM) | 0,03 MB | 0,03 MB | 104,6 MB | **51,4 MB** (+31 MB, ghi thêm ở mỗi việc) | bộ lập kế hoạch **bỏ chỉ mục, quét cả bảng 1.202 MB**; chỉ mục 795 MB (+547 MB) |
| 3 — giãn nhịp giám sát 1 → 10 phút | 104,6 MB mỗi 10 phút | 104,6 MB | 104,6 MB | 104,6 MB | như cũ | lớn theo số dòng; việc treo hết hạn chậm thêm tới 10 phút (cùng một nhịp), số đếm HQ cũ 10 phút |
| **1 — việc xong rời bảng** (tệp đã gọn) | **0,02 MB** | 0,03 MB | 0,02 MB | 0,02 MB | 0,1 MB | **không đổi** — bảng theo số việc tồn, không theo lưu lượng |

Chọn **1**. Phương án 2 không tới gốc (câu đếm của thư viện là đếm cả bảng theo thiết kế) và hỏng ở đúng cỡ mà kế hoạch nhắm tới; phương án 3 chỉ pha loãng. Hạ tiếp hạn giữ (1 ngày → vài phút + dọn dày hơn) là chỉnh số lần ba, bảng vẫn lớn theo lưu lượng — không làm.

**(c) Đã viết**

- `backend/src/lib/queue-config.ts`: `DROP_DONE_QUEUES` (chỉ `evt.order`), `dropsDoneJobs()` (tắt gấp bằng `QUEUE_KEEP_DONE=1` ở worker), `settleBatch()` — chạy lô việc như cũ, rồi **một lệnh xóa cho mọi việc vừa xong của lô**, trước khi trả kết quả cho pg-boss.
- `backend/src/lib/queue.ts` `registerWorker`: lệnh xóa là `boss.deleteJob(name, [{id, retryCount}])` của thư viện — xóa có rào theo lượt chạy (`state = 'active'` và đúng `retry_count` đã nhận), nên việc đã hết hạn và được lượt khác nhận lại không bị đụng. Sau đó pg-boss vẫn chạy câu đánh dấu xong của nó, không còn dòng nào khớp (một câu theo khóa chính, không lỗi).
- Lệnh xóa hỏng (mất kết nối…) → chỉ ghi log; việc được đánh dấu xong như trước và lượt dọn hằng ngày xóa sau. Không có đường nào biến việc đã chạy xong thành việc hỏng.
- Việc **hỏng** (hết lượt thử) vẫn nằm lại đủ hạn giữ để soi; hạn giữ trong `pgboss.queue` KHÔNG đổi (vẫn 86.400 giây — nay chỉ còn áp cho việc hỏng và cho đường lui).
- Không đổi database, không migration, không đổi hành vi nào với khách, không thêm lượt gọi sàn. Hàng đợi khác (bảng chung 5 MB) giữ 7 ngày như cũ.
- `backend/scripts/queue-selfcheck.ts` đang hỏng từ khi thêm hai hàng đợi 03/10 và 29/10 (chỉ áp migration nền) → sửa: áp đủ các migration đụng schema `pgboss`, rút nhịp hỏi lưới đỡ xuống 5 giây cho mục 4, thêm mục kiểm "việc `evt.order` chạy xong rời bảng ngay".
- `backend/.env.example`: thêm `QUEUE_KEEP_DONE`.

**(d) Đã kiểm**

- `tsc --noEmit` + `npm run build` sạch. 6 ca test mới ở `queue-config.test.ts` (chỉ `evt.order`; công tắc tắt; một lệnh xóa cho cả lô, chỉ gồm việc xong, kèm đúng lượt chạy; xóa sau khi cả lô chạy xong; lệnh xóa hỏng thì việc vẫn báo xong; lô hỏng hết thì không gọi xóa) — 86 ca của 5 tệp liên quan xanh, gồm hàng rào `no-module-state`.
- **pg-boss thật trên database tạm** (`npx tsx scripts/queue-selfcheck.ts`, 16 mục ĐẠT): việc `evt.order` chạy xong → bảng không còn dòng nào của nó; việc `evt.auth` xong vẫn nằm lại `completed`; việc `evt.order` hỏng đủ 3 lượt vẫn sang hàng đợi lỗi, dòng `failed` còn trong bảng, dòng sự kiện thành FAILED; gộp theo khóa + ghi đè mã vận đơn vẫn đúng.
- Mô phỏng ~17 giờ chạy ở máy (120–300 việc / phút, VACUUM mỗi phút lúc bảng còn việc sống; 11 giờ cuối là sau khi thu gọn): tệp đã gọn thì đứng ở **0,2 MB**; worker nghỉ 30 phút dồn 6.000 việc → 1,9 MB, rút hết thì về lại 0,2 MB.

**(e) Chưa kiểm / cần biết trước khi bật**

- **Tệp bảng 108 MB không tự nhỏ lại ngay.** Lên bản mới thì việc mới không nằm lại nữa; việc đã xong cũ rời theo hai lượt dọn 21:12 kế tiếp (chậm nhất ~48 giờ). Trong mô phỏng, chừng nào còn một dòng sống lâu ở cuối tệp (việc hỏng, giữ 1 ngày) thì VACUUM thường không cắt được (đứng 104,6 MB suốt 4 giờ); khi dòng đó hết hạn thì tệp tự về 1,1 MB. Trên prod có nhiều kết nối cùng ghi nên em **không cam kết** nó tự co — câu đếm mỗi phút vẫn có thể chạm ~108 MB cho tới khi tệp co. Cách chắc: xóa việc `completed` cũ rồi **một lần** `VACUUM (FULL)` bảng này lúc vắng (bảng lúc đó còn vài chục dòng; khóa bảng trong lúc đọc lại tệp cũ, cùng cỡ việc câu đếm đang làm mỗi phút trong ~0,8 giây; nhận webhook chờ trong lúc đó). Đây là lệnh ghi trên production → **trình anh, chưa chạy**:

  ```sql
  -- Chạy SAU khi bản mới đã lên và worker in dòng "việc xong rời bảng ngay". Từng câu một lượt chạy riêng.
  DELETE FROM pgboss.jf7f793055395996304890f5fa2ce60820a708198258bb4b03c608404 WHERE state = 'completed';
  VACUUM (FULL, ANALYZE) pgboss.jf7f793055395996304890f5fa2ce60820a708198258bb4b03c608404;
  ```

- Chỉ mục khóa chính 21 MB chỉ nhỏ lại qua `VACUUM (FULL)` (mô phỏng: 22 MB đứng nguyên khi không thu gọn). Không câu nóng nào quét cả chỉ mục này nên không gấp.
- Chưa chạy trên production; chưa có số trước / sau thật. Đo bằng thẻ HQ "Câu lệnh đọc đĩa nhiều nhất": dòng "pg-boss giám sát" phải rời nhóm đầu; kèm `pg_relation_size` của bảng.
- Mô phỏng chạy một kết nối, không có giao dịch dài giữ mốc dọn. Lượt mô phỏng đầu vô tình chạy chồng với một lượt đo dài và cho thấy đúng điều đó: bảng lớn dần tới ~9 MB vì VACUUM không dọn được. Trên prod có câu 30–135 giây, nên mức ổn định thật có thể là vài MB chứ không phải 0,2 MB.
- Nhịp hỏi lưới đỡ 30 giây khi có NOTIFY cũng áp cho việc CHỜ THỬ LẠI (tới hạn không phát NOTIFY) — thấy khi sửa bài tự kiểm; có sẵn, không đổi ở lát này.

**(f) Phát hành (11/12 ~23:27–23:35) — anh Trung: "Chốt, commit và push"** (anh chốt: việc `evt.order` đã xong không còn xem lại được trong bảng hàng đợi)

- Commit `1f2fff21` chỉ gồm 9 tệp của việc này; việc dở khác trong cây (apple-iap, PlanStoreScreen, PageGuard, crash-guard, chỉ mục 01/12, `launch.json`) không đi theo. Biên dịch + 86 ca test trên ĐÚNG commit trong worktree sạch trước khi push (23:28).
- `/health` trả `1f2fff21` lúc **23:30:10**.
- **Đã thấy trên production (SQL chỉ đọc, ba lần đọc 23:30:25 / 23:32:10 / 23:34:27):** việc `completed` mới nhất trong bảng dừng ở **23:31:43**, số dòng đứng nguyên 175.716 qua hai lần đọc cuối, trong khi `webhook_events` vẫn sang SUCCESS đều (23:32 46, 23:33 51 sự kiện / phút). Hai phút 23:30–23:31 còn 17 việc / phút nằm lại = worker bản cũ chạy song song lúc chuyển bản. Không có việc `failed` nào.
- **Chưa:** tệp bảng chưa nhỏ lại (175.716 dòng cũ còn đó tới hai lượt dọn 21:12 kế tiếp) nên câu đếm mỗi phút lúc này vẫn đọc ~108 MB — số trước / sau thật chỉ có sau khi tệp co. Chưa đọc log worker trên Render (dòng "việc xong rời bảng ngay"); kết luận ở trên là từ dữ liệu trong bảng.

**(g) Thu gọn bảng trên production (11/12 23:46–23:50) — anh Trung: "Làm luôn"**

Chạy đúng hai câu ở (e) qua SQL Editor, từng câu một lượt. Trước khi chạy đã đọc: không có khóa nào trên bảng, không có giao dịch nào mở quá 20 giây; lần đọc 23:43 số dòng vẫn đứng 175.716 (việc `completed` mới nhất 23:31:43).

| | Trước (23:46:00) | Sau (23:50:02) |
|---|---|---|
| Cỡ bảng (cả chỉ mục) | 130 MB (heap 108 MB, chỉ mục 22 MB) | **152 kB** (heap 24 kB); ngay sau `VACUUM (FULL)` là 128 kB |
| Số dòng | 175.716, đều `completed` | 0–1 (lúc đọc có 1 việc đang chạy) |
| Câu đếm mỗi phút trên bảng này | 107,6 MB đọc đĩa / lượt, 796 ms / lượt (đo 23:08) | **4 lượt kế tiếp: 0 trang đọc đĩa, tổng 2 ms** (`pg_stat_statements`: lượt 86.419 → 86.423, trang đọc đĩa đứng nguyên 303.244.375) |

- `DELETE … WHERE state = 'completed'` xong trong chưa tới 10 giây; `VACUUM (FULL, ANALYZE)` xong lúc **23:46:54**, trả kết quả trong chưa tới 2 giây (không đo được chính xác thời gian giữ khóa). Đủ 8 chỉ mục sau khi dựng lại.
- Sự kiện đơn không khựng: `webhook_events` SUCCESS 23:45 42, **23:46 51**, 23:47 42, 23:48 44, 23:49 59 sự kiện / phút; không dòng nào kẹt PENDING, không FAILED; `evt.dead` 30 phút gần nhất 0 việc; số đếm `evt.order` trong `pgboss.queue` chờ 0 / đang chạy 0 / hỏng 0.
- **Chưa:** số của cả database (tổng đọc đĩa, IOwait, `P2028`, dòng `[Đo request]`) trước / sau — đọc ở thẻ HQ "Câu lệnh đọc đĩa nhiều nhất" và trang Supabase vào giờ đỉnh 12/12; mức ổn định của bảng sau một ngày chạy thật (mô phỏng 0,2 MB, prod có thể vài MB); hai câu theo khóa (`upsertQueued`, `hasLiveJob`) chưa có lượt nào sau khi thu gọn để đọc số.

### 10.7. Nhật ký lát 4.2 (phần một) — Cảnh báo cháy hàng hỏi "câu cổng" trước khi đọc bảng đơn (11/12 ~23:54 – 12/12 ~00:31; commit `d0e292a8`, LÊN PRODUCTION 00:21 12/12)

Anh Trung: "làm tiếp". Không đổi hành vi nào với khách, không gọi sàn, không migration, không đổi nhịp quét.

**(a) Đo trên production (chỉ đọc, 23:54 11/12 – 00:11 12/12)**

- Sau lát 4.1, câu của `detectStockouts` là câu đọc đĩa nhiều nhất còn lại: khung 23:01–00:00 cả database đọc 53.499 MB, câu này **214 lượt, 3.916 MB (7,3 %)**, 18,3 MB đọc đĩa / lượt, 1.834 ms / lượt. Từ lần đặt lại thống kê: 131.390 lượt, mỗi lượt 13,0 MB đọc đĩa + 60,5 MB đọc từ bộ đệm, chậm nhất 70,7 giây, **trung bình 0,24 dòng trả về mỗi lượt** — gần như lần nào cũng ra rỗng.
- Vì sao rỗng mà đắt: câu phải gom "sản phẩm có đơn trong 30 ngày" = đọc mọi đơn 30 ngày của chủ shop kèm dòng hàng, **dù chủ shop không dùng kho**. 282 chủ shop có gian đang hoạt động; 235 có đơn trong 30 ngày (353.230 đơn); chỉ 62 có sản phẩm kho, 51 có sản phẩm kho hết tồn, **37 có hàng hết đang nối gian hoạt động — họ chiếm 49.563 đơn = 14 %**. Năm chủ shop nhiều đơn nhất (41.466 / 21.692 / 14.883 / 14.633 / 12.703 đơn) đều không có sản phẩm kho nào.
- Cỡ bảng: `Order` 1.546.774 dòng (heap 893 MB), `OrderItem` 2.178.429 dòng (heap 1.090 MB), `ChannelProduct` 421.972 dòng trong đó **330.076 dòng chưa nối kho (78 %)**, `Product` 83.203 dòng.
- Thẻ cháy hàng đang mở: 35 thẻ của 19 chủ shop; 7 ngày qua chỉ 3 thẻ mới / tái phát.

**(b) So ba cách trên production bằng `EXPLAIN (ANALYZE, BUFFERS)` (số trang 8 kB chạm tới)**

| Chủ shop | Câu hiện tại | Viết lại "đi từ sản phẩm kho trước" | Cổng hai bước (chọn) |
|---|---|---|---|
| 41.466 đơn / 30 ngày, không có sản phẩm kho | 204.485 trang (1,6 GB; 175 MB từ đĩa), 11,4 giây, 0 dòng | 3 trang, 1,3 ms | **3 trang, 1,4 ms** — xong, không chạy câu chính |
| 12.267 đơn, 2.711 sản phẩm hết (2.608 đang nối) | 66.524 trang, 11,3 giây, 4 dòng | 69.798 trang, 12,9 giây (như cũ) | 103 trang, 20 ms rồi chạy câu chính như cũ |
| 755 đơn, 43.912 sản phẩm kho (9.378 hết), 18.988 dòng nối | 5.997 trang, 1,1 giây, 0 dòng | **16.039 trang, 2,0 giây — tệ hơn 2,7 lần** | 45 trang, 5,7 ms rồi chạy câu chính như cũ |

- Viết lại cả câu theo hướng "sản phẩm kho trước" cho kết quả giống hệt (so md5 hai chủ shop) nhưng ép shop danh mục lớn, ít đơn đọc cả danh mục → loại. Mỗi hướng có ca xấu riêng, nên **giữ nguyên câu chính** để bộ lập kế hoạch tự chọn như hiện nay, chỉ thêm cổng phía trước.
- Cổng một bước (`EXISTS` sản phẩm hết có dòng nối): bộ lập kế hoạch đi từ gian → lội hết dòng sàn kể cả dòng chưa nối. Cả 282 chủ shop một vòng: 145.545 trang, 7,9 giây.
- **Cổng hai bước, `CASE` ép thứ tự**: (1) có sản phẩm kho nào hết tồn không — chỉ mục `Product(userId)`, dừng ở dòng đầu; (2) nếu có, có cái nào đang nối gian hoạt động không. Cả 282 chủ shop một vòng: **10.682 trang, 1,7 giây**; bước 2 chỉ chạy cho 40 chủ shop.
- Câu hiện tại một vòng ước ~2,6 triệu trang (282 × 73,5 MB / lượt). Sau khi thêm cổng: 10,7 nghìn trang + câu chính của 37 chủ shop. **Ước còn khoảng 14–15 % — là ước theo tỉ lệ đơn, chưa đo.**

**(c) Đã viết (ở máy)**

- `backend/src/services/ops-alerts.ts`: tách `stockoutGateSql()` (câu cổng) và `stockoutSql()` (câu chính, nguyên văn câu 03/11); `detectStockouts` hỏi cổng trước, cổng đóng thì trả rỗng luôn. Hai điều kiện "hết tồn" và "gian được tính" khai MỘT chỗ dùng chung cho cả hai câu. Tắt gấp: `OPS_STOCKOUT_GATE_OFF=1` ở web + worker (`.env.example` đã thêm).
- Điều kiện thêm so với câu cũ: bước 1 đòi sản phẩm kho thuộc chính chủ shop. Mã nối kho chỉ nối trong cùng chủ shop; đếm production 12/12: **0 dòng nối chéo chủ** → không đổi kết quả.
- Không đụng mã kho, không đụng nhịp quét 30 phút, không đụng 12 bộ dò còn lại.

**(d) Đã kiểm**

- `backend tsc --noEmit` + `npm run build` sạch.
- `ops-alerts-stock-db.test.ts` (chạy trên database dev) thêm 4 ca, cả tệp 8 ca xanh: cổng mở / đóng đúng ba loại chủ shop (có hàng hết đang nối; không có sản phẩm kho; có hàng hết nhưng chỉ nối gian đã ngắt / gian quầy); kế hoạch của câu cổng **không có nút nào đọc `Order` / `OrderItem`**, và chủ shop không có hàng hết thì bước 2 không chạy (đọc `Actual Loops` trong `EXPLAIN FORMAT JSON`); cổng đóng → đúng một câu lệnh; bật / tắt cổng cho cùng kết quả.
- 108 ca của 5 tệp có đụng `ops-alerts` + hàng rào `no-module-state` xanh.
- Tệp test này trước đó **đang hỏng khi chạy riêng** (thiếu dòng nạp `.env`, cả 4 ca cũ bị bỏ qua) — đã thêm dòng nạp.

**(e) Chưa**

- Chưa commit, chưa lên production → **chưa có số trước / sau thật**. Sau khi lên: đọc ở thẻ HQ "Câu lệnh đọc đĩa nhiều nhất" (dòng `WITH selling AS`).
- Chưa đo trên prod với kế hoạch dùng chung của câu lệnh chuẩn bị sẵn (Prisma); đã đo dạng lồng theo từng chủ shop (tương đương) và dạng chữ cho ba chủ shop.
- 37 chủ shop có hàng hết đang nối vẫn đọc toàn bộ đơn 30 ngày của họ mỗi lượt (shop 12.267 đơn: 66 nghìn trang, 11 giây). Gỡ phần này cần đổi cách biết "sản phẩm còn bán" (cột mốc lần bán cuối trên sản phẩm kho, ghi ở đường nhận đơn) — đụng mã kho + đổi database → chưa làm, chờ anh.
- Phần còn lại của dòng 4.2 trong bảng 10.3 **chưa làm**: quét theo sự kiện, lưới thưa, mốc chống quét lại `lastScanAt` còn nằm trong RAM (web và worker mỗi bên một bản; khởi động lại là quét lại).
- Rà 12 bộ dò còn lại: mới nhìn số đọc đĩa của ba câu gộp trên `Order` (chênh phí ship, soát phí, đếm đơn): 2–6 MB / lượt — nhỏ hơn câu cháy hàng nhiều. **Chưa lần** `detectLossOrders` và các bộ dò quảng cáo.
- Thấy thêm, chưa sửa (thuộc lát 4.3): câu đếm dòng sổ bẩn `ledgerFreshness` (`services/order-ledger.ts`) 187 lượt / giờ, 11,1 MB đọc đĩa / lượt = 2.078 MB / giờ (hạng 5 khung 23:01–00:00).

**(f) Phát hành + số trên production (12/12 00:18–00:31) — anh Trung: "Commit và push"**

- Commit `d0e292a8` chỉ gồm 5 tệp của việc này; biên dịch + 111 ca test đúng commit trong cây sạch trước khi push; push 00:18; `/health` = `d0e292a8` lúc 00:21.
- Đọc `pg_stat_statements` hai mốc 00:22:43 → 00:30:50 (8 phút, **43 lượt quét — khung ngắn**): câu cổng 43 lượt, mỗi lượt 18 trang, 5,3 ms; câu chính chỉ còn **7 lượt** (16 % số lượt quét), mỗi lượt 22,7 MB đọc đĩa, 1,66 giây — đúng là các chủ shop có hàng hết đang nối. Tính trên mỗi lượt quét: **18,3 MB → 3,75 MB đọc đĩa (−80 %)**, tổng trang chạm 73,5 MB → 13 MB (−82 %).
- **Chưa:** số giờ đỉnh; số của cả database.

### 10.8. Nhật ký lát 4.3 — Câu "sổ sạch chưa" của mọi báo cáo thôi lội qua mục chỉ mục chết (12/12 ~00:25–01:00; ⚠️ ĐÃ LÊN `dfd83e1f` 00:53 RỒI RÚT NGAY — xem (f); câu đang chạy = câu cũ; anh chốt ĐÓNG lát — xem (g))

Anh Trung: "tiếp tục làm tới xong lát 4". **Đổi nội dung lát so với bảng 10.3, có số:** bảng ghi "trả 304 trước khi tính + gộp lượt trùng + sửa nguồn gọi trùng". Rà mã web + app (một tác tử phụ đọc, em chưa tự soi lại từng dòng): không có đường nào gửi trùng cùng tham số — web mở Trang chủ / Báo cáo dòng tiền gửi 2 lượt cho **hai kỳ khác nhau** (kỳ đang xem + kỳ trước để vẽ mũi tên), cố ý; dòng `[Đo request]` chỉ in lúc request **kết thúc** và chỉ khi ≥ 5 giây, nên "10–15 dòng cùng một giây" nhiều khả năng là các request chậm cùng xong sau khi xếp hàng chờ database, không phải cùng gửi. Gộp lượt trùng vì thế không có gì để gộp → **không làm**. Thay vào đó xếp hạng `pg_stat_statements` cộng dồn từ 12/10 (21.758 GB đọc đĩa) và sửa câu của báo cáo đứng cao nhất mà không đụng mã kho.

**(a) Đo production (chỉ đọc)** — `ledgerFreshness` (`services/order-ledger.ts`) chạy trước MỌI báo cáo tài chính, thuế, biên lãi quảng cáo: 130.156 lượt từ 12/10, 290 GB đọc đĩa; khung 23:01–00:00 11/12: 187 lượt, 11,1 MB / lượt. `EXPLAIN (ANALYZE, BUFFERS)` cho shop nhiều đơn nhất: **13.340 trang, 2,2 giây lúc bộ đệm nguội (44 MB từ đĩa)** — trong khi cả sổ chỉ có **2 dòng** chưa ở phiên bản công thức hiện tại. Phần đếm dòng bẩn chỉ 144 trang; toàn bộ phần còn lại là phần đếm "dòng công thức cũ": đi chỉ mục `formulaVersion` (không kèm chủ shop) bằng bitmap, nhặt 16.166 mục ở mảnh tháng 8, 967 mục ở tháng 6… đều là **mục chỉ mục chết** (mỗi đơn mới vào sổ với phiên bản 0 rồi được tính lên phiên bản 5 → để lại một mục chết mang số 0). Bitmap không đánh dấu được mục chết; autovacuum chỉ dọn khi dòng chết vượt 20 % mảnh (tháng 10: 82.927 dòng chết / 475.404 dòng sống) → mục chết của mọi chủ shop dồn lại, lượt xem báo cáo nào cũng lội qua hết.

**(b) Sửa** — `ledgerFreshnessSql()`: chỉ đếm dòng công thức cũ của phạm vi khi **cả sổ** còn ít nhất một dòng như vậy (hai câu `EXISTS` đặt trong `CASE`). `EXISTS` đi chỉ mục thường: dừng ở dòng sống đầu tiên và đánh dấu được mục chết nên lượt sau bỏ qua. Kết quả không đổi: phạm vi có dòng công thức cũ thì cả sổ cũng có. Đo cùng chủ shop trên production: lượt đầu 14.042 trang (dọn), **lượt hai 459 trang, 10 ms**.

**(c) Đã kiểm** — `ledger-freshness-db.test.ts` (mới, DB dev) 6 ca: so từng ca với câu cũ viết lại nguyên văn — dòng nháp bẩn, sạch, phiên bản cũ hơn / mới hơn, không lẫn giữa hai chủ shop, lọc theo kỳ + theo gian, dòng công thức cũ đang bẩn. tsc + `npm run build` sạch. 10 tệp test sổ cái / thuế / dòng tiền / biên lãi quảng cáo khác: xanh, trừ hai ca **đỏ từ trước** (đỏ cả khi bỏ thay đổi này): `order-ledger-db.test.ts` "xóa chủ shop (cascade)" và `ads-rows-ledger-db.test.ts` "TikTok: từng dòng…" — chưa tìm nguyên nhân, chưa sửa.

**(d) Phải nói rõ** — lượt `EXPLAIN` câu mới của em lúc ~00:36 đã đánh dấu các mục chết đó trên production (việc mọi câu đọc bằng chỉ mục thường đều làm), nên **câu cũ trên production lúc này cũng đang rẻ** cho tới khi mục chết mới dồn lại ở mảnh tháng 11–12. Sau khi lên sẽ không có cặp số trước / sau sạch; số "trước" là 13.340 trang đo lúc 00:33.

**(e) Chưa** — commit / push; chưa chạy mô phỏng quảng cáo trước / sau (thay đổi không làm đổi con số nào — đã so với câu cũ ở 6 ca — nên em không chạy; anh muốn thì em chạy trước khi push). App mobile gửi 4 lượt `finance/analytics` mỗi lần vào Trang chủ, mỗi lần app quay lại màn hình và **mỗi 60 giây** (`useAutoRefresh`), không hủy lượt cũ — sửa cần OTA, chưa làm. Thấy thêm, chưa sửa: mảnh sổ tháng 10 có **81,1 triệu lượt UPDATE trên 475 nghìn dòng** (sổ bị đánh bẩn rồi tính lại lặp đi lặp lại — chưa tìm nguồn); câu vá giá vốn đơn cũ `backfillOrderLinesByChannelProducts` (`lib/cost-price.ts`) hạng 2 cộng dồn: 20.567 lượt, 94 MB / lượt, 1.894 GB — là mã giá vốn, em không tự sửa.

**(f) ⚠️ LÊN PRODUCTION 00:53 12/12 RỒI PHẢI RÚT NGAY** — commit `dfd83e1f` push 00:51, `/health` = `dfd83e1f` lúc 00:53:05. Đọc `pg_stat_statements` lúc 00:56:25: biến thể nhiều lượt nhất của câu mới 21 lượt, **đọc đĩa 180.275 trang (~1,4 GB), trong đó MỘT lượt 12,1 giây**; hai biến thể còn lại (17 + 4 lượt) rẻ. Câu cũ cả hai tháng trung bình 54 trang đọc đĩa / lượt. Tức có một lượt quét gần hết sổ từ đĩa.

- **Tổng thiệt hại (đọc 01:04 và 01:05, hai lần giống nhau — câu mới đã ngừng chạy):** bản xấu chạy trên production **00:53:05 → 01:02:33 (9 phút rưỡi)**; 141 lượt, **1.568.354 trang đọc đĩa (~12 GB)**, tổng 208 giây chạy, lượt chậm nhất 14,5 giây. Ai mở báo cáo tài chính / thuế / biên lãi quảng cáo trong khoảng đó có thể phải chờ thêm tới ~14 giây mỗi lượt. Không sai số nào (câu vẫn trả kết quả đúng). Chưa đọc log web / worker trên Render, chưa đếm số request bị chậm.
- **Vì sao (ĐÃ XÁC NHẬN 01:01 bằng `EXPLAIN` không chạy, `plan_cache_mode = force_generic_plan` trên production):** kế hoạch chung của câu rào là `Append` gồm **`Seq Scan` trên từng mảnh** của sổ (ước 525.781 dòng khớp, chi phí cả `Append` 118.452 nhưng chi phí câu chỉ 0,24 vì tưởng dừng ở dòng đầu). Hai `EXISTS` không kèm chủ shop tìm một dòng **không tồn tại**. Em đo tay bằng `EXPLAIN` với số viết thẳng → bộ lập kế hoạch biết "gần như không có dòng nào" và đi chỉ mục. Mã thật chạy dạng **câu chuẩn bị sẵn có tham số**: sau vài lượt trên cùng kết nối Postgres có thể đổi sang kế hoạch chung, không biết giá trị, ước "1/3 số dòng khớp" nên chọn quét tuần tự vì tưởng gặp ngay dòng đầu; không có dòng nào khớp → quét hết mọi mảnh. Kết nối nào đã đổi kế hoạch thì lượt nào cũng như vậy → rút ngay, không chờ thêm số.
- **Đã làm:** `ledgerFreshnessSql()` giữ tên nhưng trả về đúng câu đếm trước `dfd83e1f`; chú thích ghi rõ đã thử, vì sao rút, ⛔ đừng thêm lại `EXISTS` không kèm chủ shop. Test đổi ca cuối thành "không có `EXISTS`, hai nhánh đều lọc chủ shop". `plan-fence.ts` bỏ trần của mục sổ cái.
- **Bản rút:** commit `be3bb9b0`, push 01:00:30, `/health` = `be3bb9b0` lúc 01:02:33. Biên dịch + `npm run build` sạch, 10 ca test xanh trước khi push (không dựng cây sạch — ưu tiên rút nhanh; commit chỉ gồm 6 tệp của việc này).
- **Bài học:** câu lệnh có tham số phải đo **cả kế hoạch chung** (`plan_cache_mode = force_generic_plan`), không chỉ `EXPLAIN` với số viết thẳng. Hàng rào 4.4 đo một lượt `EXPLAIN` nên **không bắt được ca này** — phải bổ sung trước khi tin trần của nó cho câu có `EXISTS` / `LIMIT`.
- **Còn lại:** câu cũ vẫn lội qua mục chỉ mục chết (13.340 trang / lượt lúc 00:33). Chưa có cách sửa an toàn; hai hướng phải đo trước: chỉ mục kèm chủ shop (cần migration) hoặc `VACUUM` thường các mảnh sổ (cần anh đồng ý).

**(g) ĐÍNH CHÍNH con số của (a) — 01:15 12/12** — "13.340 trang mỗi lượt" là MỘT lượt đo tay, số viết thẳng, cho shop nhiều đơn nhất; nó **không phải mức trung bình của production**. Hàng rào 4.4 sau khi đo thêm kế hoạch chung cho thấy cùng câu này: biết giá trị 18.649 trang, kế hoạch chung 301 trang. Kế hoạch chung trên production (xem bằng `EXPLAIN` không chạy, 01:14) là hỗn hợp theo từng mảnh: mảnh thì lọc theo chủ shop rồi mới lọc phiên bản, mảnh thì giao hai chỉ mục. Số thật của cả họ câu này trong `pg_stat_statements` (12 biến thể, đọc 00:51 trước khi bản 4.3 lên):

| | Lượt từ 12/10 | Trang chạm / lượt | Trong đó đọc đĩa / lượt | ms / lượt |
|---|---|---|---|---|
| Cả 12 biến thể | 1.172.275 | 1.706 | 54 (0,4 MB) | 15 |
| Biến thể nhiều lượt nhất | 830.126 | 905 | 9 | 4,7 |
| Biến thể em nêu ở (a) | 130.263 | 5.939 | 292 (2,3 MB) | 79 |

Cả họ đọc đĩa 481 GB trong hai tháng = **2,2 %** tổng đọc đĩa của database (21.758 GB) — con số "290 GB" ở (a) chỉ là một biến thể. Tức vấn đề có thật nhưng **nhỏ hơn em đã trình bày**, và không đáng đổi lấy rủi ro như đêm nay. **Anh Trung chốt 12/12 ~01:25: "Đóng 4.3".** Lát 4.3 ĐÓNG, không đổi mã: câu kiểm sổ giữ nguyên câu hai phép đếm; ⛔ không theo tiếp hai hướng "chỉ mục kèm chủ shop / VACUUM mảnh sổ" cho câu này, chỉ mở lại khi xếp hạng `pg_stat_statements` cho thấy nó lên lại.

### 10.9. Nhật ký lát 4.4 — Hàng rào kế hoạch câu lệnh (12/12 ~00:40–00:50; commit `dfd83e1f`; ⚠️ chưa đo kế hoạch chung — xem 10.8(f))

- `backend/scripts/plan-fence.ts` (chạy tay: `npx tsx scripts/plan-fence.ts`, chỉ localhost): dựng schema riêng `planfence` gồm bản sao cấu trúc + chỉ mục của `Channel`, `ChannelProduct`, `Product`, `Order`, `OrderItem`, `order_ledger`; đổ ~1,5 triệu dòng giả **phân bố xấu** (shop 40.000 đơn không dùng kho; shop 44.000 sản phẩm kho ít đơn; 251.000 dòng sàn chưa nối; sổ 300.000 dòng đầy mục chỉ mục chết); chạy **đúng câu lệnh của mã thật** (import hàm dựng SQL từ `src/`) với `search_path` trỏ vào schema đó; mỗi câu có trần số trang, vượt → thoát mã 1. Dựng ~100 giây, xong tự xóa schema (`--keep` để giữ).
- Lượt chạy đầu tái hiện đúng hai ca thật: câu chính cháy hàng của shop không dùng kho **177.165 trang** (production 204.485) so với cổng **2 trang**; câu sổ cũ **18.649 trang** so với câu mới từ lượt hai **476 trang** (production 13.340 → 459). 5 mục có trần đều đạt.
- Không nằm trong bộ test thường (quá chậm, cần ~1 GB tạm trên DB dev). Câu định kỳ mới muốn vào hàng rào: tách phần dựng SQL thành hàm trả `Prisma.Sql`, thêm một mục vào `CHECKS`.
- **★ Bổ sung 01:05–01:20 12/12 (anh: "Làm ngay"; Ở MÁY, CHƯA commit) — đo HAI kế hoạch cho mỗi câu, trần áp cho số xấu hơn:** "biết giá trị" (tham số đã gắn, như đo tay) và "kế hoạch chung" (`PREPARE` + `EXPLAIN EXECUTE` dưới `plan_cache_mode = force_generic_plan`). Thêm ca **tự kiểm**: bản đã rút của câu kiểm sổ chép nguyên văn vào kịch bản, hàng rào phải bắt được nó — kết quả **476 trang khi biết giá trị, 35.560 trang ở kế hoạch chung** (quét tuần tự `order_ledger`) → bắt được. Dòng in ra ghi rõ bảng nào bị quét tuần tự ở kế hoạch chung. Thêm `--reuse` (dùng lại schema đã `--keep`).
- **Cổng cháy hàng 4.2 dưới kế hoạch chung:** lượt chạy đầu hàng rào báo ĐỎ — cổng quét tuần tự bảng sản phẩm kho (754 trang so với trần 30). Soi production ngay (01:11): kế hoạch chung thật đi chỉ mục `Product_userId_idx`; 201 lượt cổng thật từ lúc lên trung bình 67 trang, 18 ms / lượt → **production không bị**. Nguyên nhân đỏ là dữ liệu giả: chỉ 2 chủ shop giữ cả bảng sản phẩm kho nên Postgres ước "nửa bảng thuộc một chủ shop". Đã thêm 60 chủ shop nền có kho (production có 62) → 6 mục có trần đều đạt ở cả hai kế hoạch (2 / 2 / 8 / 35 / 15 trang ở kế hoạch chung). Tức hàng rào **nhạy với phân bố dữ liệu giả**: đỏ thì phải soi production trước khi kết luận, xanh cũng chưa phải bảo chứng.
- **Số 4.2 trên production, khung dài hơn (00:30:50 → 01:10:54, 40 phút, 142 lượt quét — có trùng 9 phút sự cố 4.3):** cổng 70 trang / lượt; câu chính chạy 28 lượt (20 %); mỗi lượt quét đọc đĩa **6,3 MB so với 18,3 MB trước (−65 %)** — thấp hơn con số −80 % của 8 phút đầu.
- **Chưa:** mới có hai họ câu (cháy hàng, sổ sạch chưa). Các câu định kỳ khác trên bảng lớn (đối soát, kéo đơn, `stock-reconcile`…) chưa đưa vào; chưa gắn vào quy trình trước khi push; `auto` thật của Postgres chọn giữa hai kế hoạch theo chi phí ước — hàng rào lấy số xấu hơn, không mô phỏng lựa chọn đó.

### 10.10. Chặng 1 sau đêm 11–12/12 — còn lại gì

| Lát | Tình trạng | Còn lại |
|---|---|---|
| 4.0 | ✅ production | Đọc số giờ đỉnh |
| 4.1 | ✅ production, bảng đã thu gọn | Số cả database |
| 4.2 | Phần một ✅ production `d0e292a8` | Quét theo sự kiện + cột "lần bán cuối" (đụng mã kho + đổi DB — chờ anh); mốc `lastScanAt` vào database (đo: 214 lượt quét / giờ so với trần 564, hiện không trùng lặp đáng kể → em đề nghị hoãn tới khi chạy nhiều worker); bộ dò quảng cáo chưa lần từng câu |
| 4.3 | ĐÓNG, không đổi mã (anh chốt 12/12) — bản thử đã rút (10.8(f)), câu cũ đang chạy, chỉ 2,2 % đọc đĩa (10.8(g)) | 304 trước khi tính: không làm (không có lượt trùng để tiết kiệm); nhịp 60 giây của app; 81 triệu UPDATE trên sổ. **14/12 đo lại (`docs/HQ-SUC-KHOE.md` mục 14/12):** đọc đĩa đã giảm ~một nửa nhưng nghiệm thu phía request CHƯA đạt — `P2028` ≈ 2.135 / ngày, `[Đo request]` 2.654 / ngày; 86 % từ app: `useAutoRefresh` bắn 20–28 request cùng giây mỗi lần mở lại app + mỗi 60 giây cho mọi màn đã mở. **Anh 14/12: "Khảo sát lại … rồi làm tiếp phần này" → MỞ LẠI phần app, xem 10.11** (commit `e123ffb0` + OTA cả bốn runtime 1.6.1 / 1.6.0 / 1.5.0 / 1.4.3 tối 14/12; master push 22:39 14/12; nghiệm thu phía request đo lại sau ~24 giờ) |
| 4.4 | Kịch bản đã commit `dfd83e1f`; phần đo kế hoạch chung + tự kiểm ở máy, chưa commit | Thêm câu vào hàng rào dần |

### 10.11. Mở lại phần còn lại của 4.3 — app chỉ tải lại màn ĐANG XEM, không bắn trùng (14/12/2026 ~21:05–21:45; rà lại + commit `e123ffb0` + OTA cả bốn runtime tối 14/12 — xem (f); master push 22:39 14/12, web `/health` = `884bc863` lúc 22:41)

Anh Trung 14/12: "Khảo sát lại một lần nữa xem nguyên nhân app lỗi từ đâu mà bị chậm, kế hoạch mô hình lớn là gì rồi làm tiếp phần này nhé".

**(a) Khảo sát lần hai — số (log Render web 24 giờ tới 21:11 14/12, chỉ đọc):**

- 2.670 dòng `[Đo request]` (request ≥ 5 giây): **app 2.293 (86 %)**, web 377; 61 chủ shop.
- Gom theo tài khoản, các dòng cách nhau ≤ 2 giây thành "cụm": 105 cụm có ≥ 5 request, chứa 1.657 request. **99 / 105 cụm có request TRÙNG Y HỆT** (cùng đường dẫn + cùng mã băm tham số): **778 request là bản trùng = 47 %** số request trong cụm. Cùng một request lặp 2 lần ở 43 cụm, 3–5 lần ở 41 cụm, 8–12 lần ở 4 cụm.
- Thành phần cụm khớp từng dòng với mã app: Tổng quan 6 request (`/api/analytics`, `/api/finance/analytics` hôm nay + hôm qua, `/api/warehouse/returns`, `/api/channels`, `/api/expenses`) + Tài chính 4 + Quảng cáo 1 + `auth/me` + `subscription/me` + `notifications` + `/api/orders`. Ví dụ 20:52:21 một chủ shop: `analytics` ×4, `finance/analytics` hai bộ tham số mỗi bộ ×4 — tức lượt tải Tổng quan nổ 4 lần trong một giây.
- 41 cụm có `auth/me` (= app từ nền quay lại), 53 cụm không có (= nhịp 60 giây / đổi tab).
- `P2028` 17h–21h (lượt quét lọc "Unable to start a transaction", mới lùi tới 17h): **600 / 600 dòng là webhook TikTok (459) + Shopee (141) không ghi được vào hàng đợi bền** → trả 500, sàn gửi lại. Phút nhiều nhất 17:35 (61 lỗi) trùng đúng cụm app 17:35:35–38 (một chủ shop, "cùng chạy 96–98").
- CHƯA chốt: phút 08:59 (484 `P2028`). Dòng `[Đo request]` 08:59:48 ghi "cùng chạy 501" — tiến trình đang ôm 501 request; em chưa lần ra 501 request đó là gì (nghi webhook dồn, chưa có số).

**(b) Gốc trong mã app (`hubsell-mobile`, có từ 03/10 `aa35586d`):** `useAutoRefresh` tải lại nền ở MỖI tín hiệu, không chống trùng, không hỏi màn có đang được nhìn không. Ba trang vuốt ngang của Trang chủ dựng cùng lúc và thanh tab giữ màn đã mở → app quay lại màn hình là cả ba trang cùng tải (11 request), nhân với số tín hiệu nổ cùng giây: `AppState "active"` + nhịp hẹn giờ bị dồn lúc nằm nền + "active" lần hai (em NGHI do hộp khóa sinh trắc, chưa chứng minh trên máy thật). Mỗi 60 giây lặp lại 11 request dù khách đang ở tab Đơn hàng. Web không làm vậy: `refetchOnWindowFocus: false`, `staleTime: 30_000`, không hẹn giờ ở trang báo cáo. Máy chủ web chỉ có 5 kết nối database → một cụm như vậy chiếm hết, webhook và khách khác chờ.

Đính chính 10.8: kết luận đêm 12/12 "web + app không gửi trùng cùng tham số" (tác tử phụ đọc mã, em chưa tự soi) là SAI với app — có trùng, số ở (a).

**(c) Đã sửa (commit `e123ffb0`):**

| Tệp | Đổi gì |
|---|---|
| `hubsell-mobile/src/lib/auto-refresh.ts` (mới) | Luật thuần `shouldAutoReload`: màn đang ẩn / app nằm nền → không tải; khách quay lại màn (đổi tab rồi về, đóng màn phủ) → luôn tải như cũ; app quay lại · nhịp hẹn giờ · vuốt sang trang → chỉ tải khi lượt tải gần nhất đã cách ≥ 30 giây |
| `lib/useAutoRefresh.ts` | Mọi tín hiệu qua một cửa; thêm context `PagerPageInView` |
| `app/(admin)/home.tsx` | Bọc từng trang vuốt bằng `PagerPageInView` = trang đang hiện |
| `plan/PlanContext.tsx`, `notifications/NotificationsContext.tsx` | Lượt tải nền ("active" / hẹn giờ) còn đang chạy thì không bắn thêm (`createInFlightGate` trong `lib/auto-refresh.ts`; cờ "đang chạy" chỉ tin 30 giây để một request treo không khóa mãi). KHÔNG chặn theo thời gian — khách vừa trả tiền gói ở trình duyệt quay lại phải thấy gói mới ngay; mua trong app, `403 PLAN_LOCKED`, tin đẩy tới vẫn tải thẳng |
| `app/(admin)/orders.tsx` | Lượt tải do app quay lại còn đang chạy thì không bắn thêm, cùng `createInFlightGate` (bắt được khi chạy thử: 2 lượt `/api/orders` mỗi lần quay lại) |
| `api/client.ts` | App native gửi tiêu đề `X-Hubsell-App: <phiên bản>` — chỉ là nhãn đo |
| `backend/src/lib/duplicate-watch.ts` (mới) + `request-ledger.ts` | Dụng cụ đo, KHÔNG đổi hành vi: mỗi 10 phút in một dòng `[Đo trùng]` — tổng request theo nguồn (web · app mới · app cũ · khác) + số lượt GET trùng lúc lượt trước chưa xong + ba đường dẫn trùng nhiều nhất. Tắt: `DUPLICATE_WATCH=0` |

Số 30 giây = cùng số với web (`staleTime: 30_000`) và mốc đọc lại quyền sẵn có của `AuthContext`; nhịp 60 giây giữ nguyên. Cửa sổ 10 phút của `[Đo trùng]` là số TỰ CHỌN (144 dòng / ngày).

**(d) Kiểm:** `auto-refresh.test.ts` 13 ca (node:test; 3 ca thêm khi rà lại cho `createInFlightGate`) + `duplicate-watch.test.ts` 8 ca + `request-ledger.test.ts` (vitest) xanh; `tsc` app + backend sạch; `npm run build` backend sạch; eslint các tệp đụng tới không thêm lỗi mới (lỗi sẵn có ở `home.tsx:74`, `orders.tsx` là nền cũ). Chạy thử giả lập web với DB local, đếm request thật:

| Tình huống | Bản cũ (đọc mã) | Bản mới (đo) |
|---|---|---|
| App quay lại khi số vừa tải < 30 giây | 6 + 2 mỗi lần "active" | **0** |
| App quay lại sau > 30 giây, "active" phát 3 lần liền | 3 × (6 + 2) + 1 = 25 | **9** (Tổng quan 6 + chuông 1 + gói 1 + quyền 1) |
| Như trên nhưng số Trang chủ vừa tải < 30 giây | 25 | **2** (chuông 1 + gói 1) |
| Đứng ở tab Đơn hàng 70 giây | 6 request Tổng quan mỗi phút | **0** của Trang chủ (chỉ 1 chuông) |
| App quay lại khi đang ở tab Đơn hàng, "active" 3 lần | `/api/orders` ×3 + Trang chủ 18 | `/api/orders` **×1**, Trang chủ 0 |
| Từ tab Đơn hàng về Trang chủ | 6 | 6 (giữ nguyên, có chủ ý) |

Trên điện thoại thật cột "bản cũ" còn nhân thêm vì ba trang dựng cùng lúc (11 thay cho 6).

Bộ đếm máy chủ chạy thật ở backend local: bắn 5 lượt GET y hệt cùng lúc không tiêu đề app + 2 lượt có `X-Hubsell-App` + 1 lượt có `Origin` → dòng in ra `[Đo trùng] 10 phút: 90 request — web 1 (trùng 1), app mới 2 (trùng 1), app cũ 87 (trùng 4), khác 0; trùng nhiều nhất: /api/finance/analytics 6` — khớp số bắn. (Ở máy local, request của app giả lập web đi qua proxy dev nên mất `Origin` và rơi vào "app cũ"; production không có proxy này.)

**(e) CHƯA làm / chưa kiểm:**

- Chưa chạy trên điện thoại thật. Nhánh "vuốt sang trang" và chuỗi "active" của Android đã chạy trên máy ảo ở (f); iOS chưa có máy nào chạy.
- Master đã push 22:39:20 14/12 (anh: "Em push luôn nhé"), web `/health` = `884bc863` lúc 22:41:01. Dòng `[Đo trùng]` đầu tiên trên production CHƯA đọc (in mỗi 10 phút).
- Runtime 1.4.1 (và cũ hơn) không nhận bản sửa — anh nói "3 phiên bản cũ", em hiểu là 1.6.0 / 1.5.0 / 1.4.3.
- Lần MỞ app vẫn tải cả ba trang Trang chủ một lượt (ba trang dựng sẵn từ trước, mỗi trang tự tải lần đầu) — không đổi ở bản này.
- Gộp lượt trùng ở máy chủ: CHƯA làm, có chủ ý. Dòng `[Đo trùng]` sẽ cho biết sau khi phát hành còn bao nhiêu lượt trùng đến từ app cũ; có số rồi mới quyết.
- Nghiệm thu chặng 1 phía request (bảng 10.3: `P2028` < 20 / ngày, `[Đo request]` giờ đỉnh < 30) phải đo lại SAU khi OTA tới máy khách — chưa có số.
- Phút 08:59 (484 `P2028`) chưa có nguyên nhân.

**(f) Rà lại + thử máy ảo Android + phát hành (14/12 ~21:50–22:35; anh Trung: "Rà lại đi, nếu ok thì đẩy OTA cho cả 3 phiên bản cũ phòng trường hợp có khách chưa nâng phiên bản mới"):**

- **Rà mã — vá một điểm:** cờ "lượt nền đang chạy" bản đầu là một biến đúng / sai; `fetch` của app không có hạn chờ nên một request treo sẽ khóa lượt tải nền của gói / chuông / Đơn hàng mãi. Đổi sang `createInFlightGate`: cờ chỉ tin 30 giây, lượt cũ về muộn không gỡ cờ của lượt mới. Thêm 3 ca test.
- **Máy ảo Android** (AVD `hubsell`, bản debug, tài khoản thử seed ở DB local — đã xóa sau khi thử; backend local in mọi request):

| Thao tác | Request máy chủ nhận |
|---|---|
| Đứng ở Tổng quan qua một nhịp 60 giây | 6 request Tổng quan + 1 chuông; Tài chính / Quảng cáo 0 |
| Vuốt sang Tài chính (đã > 30 giây) | 4 request Tài chính, một lần |
| Vuốt tiếp sang Quảng cáo | 1 |
| Vuốt về Tài chính khi số còn mới | 0 |
| Lùi app ra nền 40 giây rồi mở lại (đang ở Tài chính) | 4 request Tài chính + gói 1 + quyền 1 + chuông 2 (lượt hai sau khi lượt đầu xong) — không có bản trùng cùng lúc |
| Lùi ra nền rồi mở lại ngay | gói 1 + chuông 1 |
| Sang tab Đơn hàng | kênh 1 + `/api/orders` 1 |
| Lùi ra nền rồi mở lại khi ở tab Đơn hàng | `/api/orders` ×1 + gói 1 + quyền 1 + chuông 1; Trang chủ 0 |
| Về tab Trang chủ | 4 request của trang đang hiện (Tài chính) |

- **Phát hành** — kênh `production`, đẩy bằng cây sạch tạm (worktree thưa + junction `node_modules`), nhánh `ota/*` chỉ nằm ở máy, không push:

| Runtime | Dựng từ | Nhóm OTA | Rút lại = republish |
|---|---|---|---|
| 1.6.1 | master `e123ffb0` (kèm `8e800f3a` ân hạn 2 ngày, đã push từ trước nhưng chưa OTA) | `39e8981b` | `07c48044` |
| 1.6.0 | nhánh mới `ota/1.6.0-chi-tai-man-dang-xem` = `d1a4a43e` + `b3517cc5` | `90a1a72f` | `68b7fbbc` |
| 1.5.0 | `ota/1.5.0-chong-vang` → `341fea99` | `3f0b4250` | `0d72826e` |
| 1.4.3 | `ota/1.4.3-ten-khong-cat` → `570a3b6a` (port tay: bản này chưa có `PageGuard`) | `52ed0835` | `dfa3e10d` |

  Ba bản cũ không có phần `orders.tsx` (chưa có lượt tải khi app quay lại ở Đơn hàng). Mỗi nhánh: `tsc` sạch, 13 ca test xanh. Phụ thuộc: `node_modules` của master là tập CHA của cả ba nhánh (chỉ thêm gói); riêng 1.4.3 lệch `expo-file-system` 57.0.2 → 57.0.7 nhưng gói đó không nằm trong gói 1.4.3 (đã soát danh sách nguồn) nên không cần `npm ci`.
- **★ Bẫy đóng gói bắt được:** nhiều cây sạch dùng chung một `node_modules` qua junction → bộ đệm của trình đóng gói có thể kéo thư mục màn hình (`src/app`) của cây KHÁC. Lượt dựng thử 1.4.3 kéo nhầm `src/app` của cây 1.5.0 (vỡ ngay vì thiếu `LabelTemplateScreen`, không có gì được đẩy). Ba gói đã phát hành trước đó được soát lại bằng cách so TỪNG tệp nguồn kèm trong gói (`sourcesContent`) với cây của nó: 214 / 161 / 148 tệp khớp hết, số màn khớp → sạch. 1.4.3 đẩy bằng `eas update --clear-cache` rồi soát lại: 128 tệp, 22 màn, khớp. Luật từ nay: OTA từ cây tạm phải `--clear-cache` và soát gói trước khi coi là xong.
- **Việc nối tiếp:** sau ~24 giờ (từ ~22:41 15/12) đọc dòng `[Đo trùng]` (tỷ lệ app mới / app cũ, số trùng) và đo lại `P2028` / ngày + `[Đo request]` giờ đỉnh theo bảng 10.3.

### 10.12. Nghiệm thu chặng 1 phía request — CHƯA ĐẠT (đo 00:25–00:55 18/12/2026, anh: "Đo lại đi"; chỉ đọc, chưa sửa gì)

Khung đo: 24 giờ tới 00:25 18/12 (trọn ngày 17/12). Log Render web đếm theo mã dòng, `db_statement_samples`, Metrics Render.

| Chỉ số | 14/12 (trước sửa app) | 17/12 | Đích |
|---|---|---|---|
| `P2028` / ngày | ≈ 2.135 | **≈ 2.250** | < 20 |
| `[Đo request]` ≥ 5 giây (kể cả dòng bị trần bỏ) | 2.760 | **2.593** (2.245 + 348) | — |
| · từ app / từ web | 2.281 / 373 | 1.645 / 600 | — |
| · giờ nhiều nhất (dòng in ra) | 322 (17h) | 278 (15h) | < 30 |
| Bản trùng trong cụm request chậm | 47 % | 30 % (289 / 968) | — |
| Đọc đĩa / giờ | 26 GB (cả ngày 28,0) | 30,0 GB | giữ |

**(a) Bản sửa app có tác dụng nhưng không chạm gốc của `P2028`.** Request chậm từ app giảm 28 %; web lại tăng. `[Đo trùng]` cả ngày: web 25.161 (trùng 212), app mới 35.799 (**trùng 3.039 = 8,5 %**), app cũ 7.626 (trùng 287), khác = webhook 189.504. App mới chiếm 82 % lượt gọi của app, nên phần còn lại KHÔNG phải do khách chưa nhận OTA.

**(b) App mới còn trùng vì lúc MỞ app ba trang Trang chủ cùng tải** (đã ghi ở 10.11(e)): Tổng quan và Tài chính cùng mặc định "hôm nay" nên gọi trùng bốn request — `finance/analytics` hôm nay + hôm qua, `analytics`, `channels` (`OverviewPage.tsx`, `FinancePage.tsx`). Khớp đường dẫn trùng nhiều nhất: `finance/analytics` 1.222, `analytics` 671, `channels` 241.

**(c) Người chịu `P2028` là webhook của sàn:** đếm được 2.012 dòng `Không ghi được vào hàng đợi bền` (TikTok 1.507, Shopee 505; đếm tới 08:09 thì dừng) ≈ 90 %. Tức ~1,1 % webhook bị trả 500, sàn gửi lại. Webhook là 73 % số request mà dùng chung 5 kết nối với request của khách; giao dịch chỉ chờ 2 giây, nên vài báo cáo 10–60 giây chạy cùng lúc là webhook rớt hàng loạt. Dồn theo cú: 19 phút chứa một nửa số lỗi (14:20 170 · 11:15 106 · 11:37 106 · 14:55 80).

**(d) ★ Gốc mới: mỗi lần deploy worker quét lại 150 ngày bảng đơn.** `runStartupMaintenance` (`backend/src/workers/order-ledger.ts`) gọi `backfillShopeeEscrowColumns`: 150 câu `UPDATE "Order"`, 230–380 giây database và ~3 GB đọc đĩa MỖI lần khởi động, có ở mọi giờ deploy từ 11/12. Việc điền bù này của 29/10 đã xong: log worker 7 ngày không có dòng nào báo điền thêm. 616 / 2.250 `P2028` (27 %) rơi trong 10 phút quanh năm lần deploy 17/12 — trùng giờ, CHƯA tách được phần nào do câu này, phần nào do máy mới khởi động.

**(e) Hai câu nặng khác thấy trong lượt đo:** vá giá vốn đơn cũ (`WITH lines AS MATERIALIZED`) 96 lượt 43 GB, đứng đầu đọc đĩa ngày 17/12, chạy khi khách sửa giá vốn (mã giá vốn, không tự sửa); `orders/lookup` trượt mã chờ tới 128 giây (đồng bộ mọi gian trong request, cố ý từ trước).

**(f) Không phải thiếu máy:** CPU web dưới 25 % gần như cả ngày (một cú 50 % lúc ~13:45), RAM 40–60 %.

**(g) Chưa biết:** gốc các cú 11:15, 11:37, 15:21, 16:12–16:19 (không gần deploy nào; 11:37 trùng một khách lưu giá vốn nhiều dòng, mỗi lượt 40 giây).

**Đề xuất:** (1) bỏ lượt quét 150 ngày lúc khởi động; (2) app mở lên thì Tổng quan và Tài chính dùng chung một lượt tải (cần OTA); (3) lát thiết kế: webhook có làn kết nối riêng, không tranh với báo cáo của khách — phải kiểm trước tổng kết nối web + worker so với pooler Supabase (15). (1) và (2) chắc chắn giảm tải nhưng KHÔNG hứa đưa `P2028` về dưới 20; (3) mới là chỗ nhắm vào gốc. **Anh 18/12: "Sửa hai chỗ đó" → (1) + (2) xong, xem (h); (3) chờ anh gọi.**

**(h) Đã sửa, LIVE `f6b32d11` 01:07 18/12 + OTA runtime 1.6.2 nhóm `9f389a31` (rút = republish `c21dc440`); anh: "Push + OTA 1.6.2". Sau deploy 01:07–01:11 câu quét không chạy lượt nào (trước: 150 lượt mỗi lần). ⏳ Đo lại `P2028` + `[Đo trùng]` trọn ngày 18/12:**

- **Worker:** gỡ `backfillShopeeEscrowColumns` khỏi `runStartupMaintenance` và xóa luôn tệp `services/shopee-escrow-columns-backfill.ts`. An toàn vì `Order.expectedIncome` chỉ có một nơi ghi (`escrowEstimateData`) và nơi đó ghi kèm đủ ba cột; log 7 ngày không điền thêm đơn nào. Không migration.
- **App:** `hubsell-mobile/src/lib/shared-get.ts` (mới) + `apiShared` trong `api/client.ts`; dùng cho `fetchOverview`, `fetchAnalytics`, `fetchChannels`. Hai màn xin cùng đường dẫn + tham số + phiên trong 2 giây (số TỰ CHỌN, tính từ lúc bắt đầu) thì dùng chung một câu trả lời. App vừa ghi gì thì quên hết; lượt lỗi quên ngay. Không native, đi OTA được.
- **Bản đầu chỉ ghép "lượt đang chạy" KHÔNG đủ:** máy ảo có độ trễ 100 ms vẫn trùng 1 / 2 lần vì trang Tài chính dựng trễ hơn câu trả lời → đổi sang cửa sổ 2 giây.
- **Đo trên máy ảo Android, mở lạnh:** bản cũ 17 request (4 bản trùng) → bản mới **13, không trùng, 4 / 4 lần** (2 lần mạng thường, 2 lần thêm độ trễ 100 ms); đổi kỳ 30 ngày số trên màn khớp máy chủ.
- Kiểm: 8 ca `shared-get.test.ts`, `tsc` app + `npm run build` backend sạch, 157 / 158 ca test worker. Ca đỏ `no-module-state` (`health-watch.ts` `lastAttemptAt`) có từ `0f481ca9` 15/12, không do lát này, chưa sửa.
- Chưa: iPhone; điện thoại thật. Bốn bản cũ 1.6.1 / 1.6.0 / 1.5.0 / 1.4.3 cần nhánh `ota/*` riêng nếu anh muốn đẩy cả.

**(i) ★ Một mình anh mở app lúc vắng mà vẫn chậm 8,6 giây — gốc là câu đếm ĐƠN HOÀN (18/12 ~01:13–01:18; anh: "anh thấy lúc đầu vào load hơi chậm"):**

- 01:12:54–01:13:03: shop của anh (21.635 đơn, 6 gian) mở app; `warehouse/returns`, `analytics`, `quang-cao/shopee` cùng xong ở 8,5–8,6 giây, `finance/analytics` 5,2 giây; kèm 3 webhook TikTok rớt `P2028` lúc 01:12:58. Không shop nào khác có request chậm lúc đó.
- Tổng quan trên app gọi `fetchReturnsSummary` = `GET /api/warehouse/returns?page=1&pageSize=1` chỉ để lấy `summary`, nhưng route này bắn cùng lúc khoảng sáu câu trên `Order` (`Promise.all`, `backend/src/routes/warehouse.ts`), tức chiếm hết 5 kết nối của web. Mở app, và mỗi 60 giây khi đứng ở Tổng quan.
- Mỗi câu đọc MỌI đơn của shop rồi mới lọc đơn hoàn: `EXPLAIN ANALYZE` trên shop của anh 3.350 ms, 9.209 trang, để ra 546 dòng. Từ 01:00 tới ~01:25 cả hệ thống: bốn câu cùng họ, mỗi câu 12 lượt, trung bình 763–819 ms, lượt chậm nhất từng ghi 34–55 giây. Bảng `Order` không có chỉ mục (gian, trạng thái hoàn).
- Đây là lời giải đầu tiên có số cho "cái gì giữ hết kết nối" ở (c); CHƯA chứng minh nó là gốc của các cú 11:15, 11:37, 16:12.
- Anh lúc đó còn chạy bản app CŨ (hai lượt `analytics` trùng): OTA tải ngầm ở lần mở đầu, áp từ lần mở sau.
- **Đã sửa (18/12 ~01:18–01:45; anh: "Sửa luôn bây giờ" → "Làm luôn"):** (1) chỉ mục `Order_channelId_returnStatus_idx`, đã tạo tay trên prod 01:28 (`CONCURRENTLY`, < 1 phút, 12 MB, hợp lệ), migration `20261218020000_order_channel_return_status_idx` chỉ để môi trường khác có theo; (2) `routes/warehouse.ts` đổi `not: NONE` thành `in: RETURN_FLOW_STATUSES`; (3) `lib/value-plan.ts` (mới) ép kế hoạch theo giá trị thật; (4) các câu theo trạng thái hoàn chạy lần lượt trên MỘT kết nối thay vì năm, bỏ câu `count` khi cộng được từ số đếm theo trạng thái. Web và app không đổi.
- **★ Bẫy bắt được trước khi push:** (1) + (2) đạt trên 1,7 triệu đơn giả ở máy nhưng trên PROD kế hoạch chung vẫn bỏ chỉ mục: 3.478 ms, 9.211 trang. Vì 97,4 % đơn là `NONE`, kế hoạch chung không nhìn giá trị nên đoán sáu trạng thái hoàn = mọi đơn; dữ liệu giả rải đều nên không lộ. Ép theo giá trị thật: **20 ms, 480 trang** trên chính shop của anh. Luật: cột lệch hẳn về một giá trị thì phải `EXPLAIN` cả hai kế hoạch TRÊN PROD, không chỉ ở máy.
- **So trả lời cũ / mới của route:** 4.680 lượt, 0 lệch (chạy lại sau khi thêm (3) + (4)).
- **LIVE `b63df041` 01:40 18/12. Số thật trên prod tới 01:55 (`pg_stat_statements`, câu cộng theo trạng thái):** mới 24 lượt, trung bình 1,3 ms, chậm nhất 6,8 ms, 358 trang; cũ (từ 12/10) 133.433 lượt, trung bình 231,7 ms, chậm nhất 49 giây, 3.133 trang. Mới là giờ vắng; ⏳ đo `P2028` trọn ngày 18/12.
- **Thấy thêm, chưa đụng:** prod có một chỉ mục HỎNG `Order_returnTrackingCode_idx` (`indisvalid = false`, 2,5 MB): Postgres vẫn ghi vào nhưng không dùng để đọc → quét mã vận đơn chiều hoàn không được chỉ mục đỡ. Sửa = xóa rồi dựng lại `CONCURRENTLY`, chờ anh.

---

### 10.13. Khách kêu app chậm — đo lại 23/12/2026 13:13–13:25 (chỉ đọc, chưa sửa gì)

Khung đo: 24 giờ tới 13:16 23/12 (log Render web), `db_statement_samples`, Metrics Render, `EXPLAIN ANALYZE` một câu trên gian khách.

| Chỉ số | 17/12 (10.12) | 24 giờ tới 13:16 23/12 | Đích |
|---|---|---|---|
| `P2028` | ≈ 2.250 | **≈ 2.140** (riêng 09h 23/12: 734) | < 20 |
| `[Đo request]` ≥ 5 giây | 2.593 | **1.366** (app 903, web 463) | — |
| · giờ nhiều nhất | 278 (15h) | 237 (09h 23/12) | < 30 |

- **Nền không chậm:** `/health` ~0,18 giây (25 lượt, chậm nhất 0,53), trang web 0,13–0,5 giây. CPU web đỉnh dưới 40 %, RAM ~60 %. Thời gian database 07–12h 23/12 ngang hôm trước → không phải sự cố mới, là chậm kéo dài, dồn 08–11h.
- **Shop khách kêu (`…t3n21y`, ~6.100 đơn, 2 gian Shopee + 1 TikTok):** 88 request ≥ 5 giây từ 00:00 tới 13:16, 85 từ app, 31 cái ≥ 10 giây; đứng thứ ba trong 51 shop có request chậm. 39 / 88 lượt có nhiều nhất một request khác chạy cùng → không chỉ do nghẽn chung (04:57 sáng vẫn 8,3 giây).
- **★ Chỗ khách kêu (ảnh chụp 21:23 22/12, app đứng ở vòng xoay "Sửa sản phẩm"): `GET /api/products/:id/group`.** 21:23:49 bốn lượt của đúng khách này cùng xong sau 16,7 · 17,7 · 44,7 · 46,2 giây; chạy một mình vẫn 7–12 giây. 24 giờ: 17 dòng chậm (16 GET, 1 PUT), 5 shop. **Gốc đã chứng minh:** `DETAIL_SELECT` trong `backend/src/services/product-group-edit.ts` có `_count: { channelProducts }`, Prisma dịch thành `LEFT JOIN (SELECT productId, COUNT(*) FROM ChannelProduct WHERE 1=1 GROUP BY productId)` = gom CẢ bảng của mọi shop (~466 nghìn dòng, 242 MB) để đếm cho 13 SKU. `pg_stat_statements`: 1.192 lượt, trung bình 1.285 ms, chậm nhất 46,2 giây, ~29.400 trang mỗi lượt. Đếm riêng theo mã SKU của mẫu (`EXPLAIN ANALYZE` gian khách): ~10 ms.
- **Không phải do lần deploy 21:17 22/12:** cùng ngày khách này đã có lượt 7,3 giây lúc 13:34, 12,1 giây lúc 16:09, 6,3 giây lúc 17:46; mẫu câu có trong tệp từ tháng 11.
- Cùng kiểu `_count`, chưa đo: `DELETE_GUARD_SELECT` ở `backend/src/routes/products.ts` (xóa SKU; đếm cả `orderItems`), và câu `_aggr_count_staff` (2.340 lượt, trung bình 824 ms, chưa tìm nơi gọi).
- **Màn chậm nhiều lượt nhất của khách: `GET /api/quang-cao/shopee`** — 31 dòng đo (30 dòng ≥ 5 giây), trung vị 8,6 giây, chậm nhất 25,6. Gian Shopee chính có **4.768 chiến dịch, 144.925 dòng `AdsCampaignDailyPerf` trong 30 ngày**; một lượt đọc hết mất **3,76 giây, 140.347 trang (16.336 ngoài bộ đệm)**. `computeChannelAdsInsightsNow` (`backend/src/integrations/shopee/ads-insights.ts`) chạm bảng này nhiều lượt trong một request: lọc chiến dịch đáng nạp, nạp dòng khác 0, gộp ngày đầu, gộp theo ngày. SUY LUẬN từ mã + một câu `EXPLAIN`, CHƯA đo từng câu thật của route.
- `POST /api/finance/cash-flow/refresh` (16 lượt, trung vị 15,7 giây) gọi sàn tuần tự nhưng app chạy NGẦM, khách không phải chờ.
- **Đề xuất:** (1) đếm liên kết theo đúng mã SKU của mẫu ở màn Sửa sản phẩm — ĐÃ LÀM, xem (b); (2) chờ anh gọi: giảm số lần quét `AdsCampaignDailyPerf` cho gian nhiều chiến dịch cũ (đo từng câu + mô phỏng số trước / sau rồi mới sửa).

#### 10.13 (b). Đã sửa 23/12 ~13:25–13:50 (anh: "rà soát kỹ và sửa, chú ý tới mô hình lớn") — đã commit ở máy, CHƯA push

**Luật mới:** không dùng `_count` QUAN HỆ của Prisma (`_count: { select: { <quan hệ> } }` trong select / include, `orderBy: { <quan hệ>: { _count } }`). Prisma dịch thành `LEFT JOIN (SELECT khóa ngoại, COUNT(*) FROM bảng con WHERE 1=1 GROUP BY khóa ngoại)` = gom cả bảng con của mọi shop. Lần đầu dính 28/10 (`services/channel-counts.ts`), lần này là lần hai → sửa hết + rào bằng test, không vá từng chỗ. Đếm dòng con đi qua `backend/src/lib/relation-count.ts` (đếm theo danh sách id cha, đi chỉ mục khóa ngoại).

Rà toàn bộ `backend/src` + `backend/scripts`: 11 chỗ, sửa 10, giữ 1.

| Chỗ | Ai gọi | Số trên prod trước sửa (`pg_stat_statements`) | Sau sửa |
|---|---|---|---|
| `services/product-group-edit.ts` màn Sửa sản phẩm (GET + PUT `/api/products/:id/group`) | khách, web + app | 1.192 lượt, trung bình 1.285 ms, chậm nhất 46,2 s, 29.373 trang | đo prod, kế hoạch chung, 13 SKU của khách: **3,3 ms, 20 trang** |
| `routes/listing-copy.ts` `/channels` + `routes/inventory.ts` Đồng bộ tồn theo gian | khách | 1.155 lượt, trung bình 1.320 ms, chậm nhất 13,2 s, 42.708 trang | đo prod, 4 gian của khách (1.758 dòng): 0,14 s ấm / 0,5 s nguội, ~1.200 trang; có lọc: 0,14 / 0,36 s |
| `routes/admin.ts` bảng khách HQ (nhân viên + gian + sản phẩm) | HQ | 2.340 lượt, trung bình 824 ms, chậm nhất 14,8 s | đếm theo trang; chưa đo prod |
| `routes/products.ts` rào xóa SKU (xóa lẻ + hàng loạt): đếm cả `OrderItem` | khách | chưa có mẫu trong thống kê (ít gọi) — bom hẹn giờ: gom cả bảng dòng đơn | đo prod dòng đơn của 3 SKU: 3,7 ms, đi chỉ mục một phần `OrderItem_productId_idx` |
| `workers/product-catalog-sync.ts` xếp gian khách bấm nút | worker | có lượt 5,8–7,3 s | chỉ đếm khi ≥ 2 gian cùng chờ, tối đa 20 gian chờ lâu nhất (`REQUESTED_WINDOW`, số tự chọn) |
| `routes/admin.ts` yêu cầu hỗ trợ, `routes/stock-locations.ts` xóa vị trí, 2 script tay | HQ / khách / tay | nhẹ (1–2 ms) hoặc chưa gọi | đếm theo id |
| `routes/admin-plans.ts` số thuê bao mỗi gói | HQ | 1 ms | GIỮ, ghi trong danh sách cho phép của test: bảng một dòng mỗi chủ shop, câu hỏi đúng là đếm cả bảng |

- **Rào:** `backend/src/lib/__tests__/no-relation-count.test.ts` đọc mã bằng trình phân tích TypeScript, bắt ba dạng cấm, bỏ qua `_count` của aggregate / groupBy. Viết lại kiểu cũ là test đỏ.
- **Test hồi quy:** `backend/src/routes/__tests__/relation-count-http-db.test.ts` (7 ca, app Express thật + DB dev): con số khách thấy giữ nguyên ở 5 đường dẫn, có shop lạ để chắc không lẫn; `product-catalog-parallel.test.ts` thêm ca "gian ít dòng trước".
- **★ Giới hạn còn lại, đã đo:** đếm `ChannelProduct` THEO GIAN vẫn tốn theo cỡ shop. Shop lớn nhất prod (65.801 dòng, 2 gian): 3,4 s, 23.332 trang — gần bằng câu cũ. Lý do: bảng bị sửa liên tục (7,66 triệu lượt UPDATE), chỉ 2.482 / 30.982 trang còn đánh dấu "mọi dòng đều thấy được" nên quét chỉ mục vẫn phải mở từng dòng (71.585 lượt mở). Cùng tính chất với `countByChannel` của trang Kênh bán. Muốn rẻ ở shop lớn phải lưu sẵn số đếm trên `Channel` (cần migration + giữ đúng ở mọi nơi ghi) — CHƯA làm, chờ anh.
- Hai tệp `routes/products.ts` và `routes/inventory.ts` còn phần Flash Sale đang dở: commit của lát này chỉ lấy đúng các đoạn đổi cách đếm, phần Flash Sale vẫn chưa commit.

### 10.14. Cùng khách kêu app điện thoại chậm lần nữa — đo 25/12/2026 16:36–17:00 (chỉ đọc, chưa sửa gì)

Anh gửi `hoaphamsoc2510@…` (không có tài khoản); đúng là shop `…t3n21y` của 10.13. Máy khách: iPhone 16 Pro Max, app 1.6.2, mở gần nhất 15:42 25/12.

Khung đo: log web Render 24 giờ tới ~16:45 25/12, lọc theo shop. Log chỉ ghi request ≥ 5 giây hoặc làm RSS tăng ≥ 20 MB, nên số giữa dưới đây là của các lượt ĐÃ bị ghi, không phải của mọi lượt.

| Request của shop này | Lượt được ghi | ≥ 5 giây | Giữa | Chậm nhất | ≥ 5 giây khi có tối đa 1 request khác |
|---|---|---|---|---|---|
| `GET /api/quang-cao/shopee` | 78 | 77 | 8,8 s | 64,9 s | 54 |
| `POST /api/finance/cash-flow/refresh` (app chạy ngầm) | 43 | 43 | 16,2 s | 46,1 s | 40 |
| `GET /api/orders` | 14 | 12 | 6,0 s | 16,9 s | 1 |

- **Tổng 186 request ≥ 5 giây**, nhiều nhất 11h (42) và 13h (23).
- **Màn Quảng cáo chậm riêng ở shop này:** đếm lại ở (b): 77 / 123 lượt `/api/quang-cao/shopee` ≥ 5 giây trong 24 giờ là của shop này, 19 shop còn lại mỗi shop 1–6 lượt.
- **Giả thuyết (CHƯA đo từng bước, xem (b)):** gian `Socshop-NHABE` có 4.833 chiến dịch, chỉ 25 `ongoing`, 4.705 `ended`. `campaignsWorthLoading` dò từng chiến dịch cũ xem 30 ngày qua có số khác 0 không (`EXPLAIN`: quét `AdsCampaign` theo gian + SubPlan từng chiến dịch trên `AdsCampaignDailyPerf_adsCampaignId_date_key`), rồi hai câu gộp đọc lại cả dòng toàn 0. Khớp số 23/12: một lượt đọc hết 3,76 giây. CHƯA đo từng câu trong một request thật.
- **App nhân lên:** `hubsell-mobile/src/app/(admin)/home.tsx` dựng cả ba trang Tổng quan / Tài chính / Quảng cáo khi mở app; lượt tải ĐẦU của `AdsPage`, `FinancePage` không qua cửa "trang đang xem" (14/12 chỉ chặn lượt tải LẠI). Log khớp: phần lớn lượt quảng cáo đi cặp với `cash-flow/refresh` trong cùng phút (06:19, 06:33, 06:44, 08:23…). Suy từ mã + log, chưa chạy lại trên máy.
- **Các đợt cả app đứng:** 11:37–11:38 (29 request ngoài quảng cáo / dòng tiền ≥ 5 giây, chậm nhất 39 s), 13:48 (9 cái, 19,9 s), 18:42–18:43 24/12 (14 cái, 45,4 s). Hai đợt 25/12 trùng `P2028` toàn hệ thống (11:37 = 28, 11:38 = 12, 13:48 = 11) và không trùng lần deploy nào. CHƯA tìm ra câu nào gây hai đợt này.
- **Đề xuất, chờ anh:** (1) máy chủ: `/api/quang-cao/shopee` không dò lại chiến dịch đã kết thúc không còn số (cách làm chưa chốt; phải so số trước / sau từng chiến dịch, đẩy giờ vắng); (2) app: trang Tài chính / Quảng cáo chỉ tải khi khách vuốt tới, làm SAU (1), không thì khách vuốt sang vẫn chờ ~9 giây.

#### 10.14 (b). Anh hỏi lại: quy mô lớn thế nào, vì sao khách này, khách khác có bị không, đang sửa hay vá — đo chiều 25/12, sau 16:50 (chỉ đọc)

**Toàn hệ thống (log web 24 giờ, mọi shop):** 1.569 request ≥ 5 giây, 52 shop, 1.067 từ app (23/12: 1.366; 17/12: 2.593). Shop này đứng thứ ba (186); hai shop nặng hơn: `…o30wnl` 285, `…wtiicf` 233.

| Đường dẫn | ≥ 5 giây | Số shop | Giữa |
|---|---|---|---|
| `GET /api/orders` | 253 | 24 | 9,8 s |
| `POST /api/finance/cash-flow/refresh` (ngầm) | 239 | 35 | 13,2 s |
| `GET /api/quang-cao/shopee` | 123 (77 của shop này) | 20 | 7,9 s |
| `GET /api/finance/analytics` | 118 | 22 | 8,4 s |
| `GET /api/subscription/me` | 93 | 23 | 7,3 s |
| `GET /api/orders/lookup` (quét mã tra đơn) | 81 | 9 | **64 s**, lâu nhất 120 s |

- **★ MỚI, chưa tra:** `GET /api/orders/lookup` giữa 64 giây; `…wtiicf` 40 lượt (giữa 69 s), `…o30wnl` 28 lượt. 54 / 81 lượt xảy ra khi có tối đa một request khác.
- **Chiến dịch theo gian (`AdsCampaign` 46.722 dòng, 380 gian):** giữa 25, p90 150, 18 gian ≥ 300, 6 gian ≥ 1.000. Gian Shopee: `…fvutvd` 5.000 (đã ngắt kết nối), **`…t3n21y` 4.833**, kế tiếp 985 · 691 · 676 · 574. Một gian này giữ 10 % số chiến dịch và ~13 % số dòng `AdsCampaignDailyPerf` (1,09 triệu dòng, 359 MB, 41,5 triệu lượt UPDATE) của cả hệ thống.
- **Vì sao gian này:** khách tạo 10–46 chiến dịch MỚI mỗi ngày, thủ công, một sản phẩm, chạy ~1 ngày (đếm theo ngày ghi 26/11 → 25/12). Lúc nối 25/11: 3.970; một tháng sau 4.833. Chi quảng cáo 7 ngày gần nhất: 7.633.849 đ. Không phải "tự nhiên": màn này nặng từ ngày nối (25/11 web hết bộ nhớ vì chính gian này, `DONG-BO-GIAI-DOAN-3.md` mục 8) và nặng thêm mỗi ngày.
- **Gian Shopee lớn khác không có dòng chậm ở màn Quảng cáo vì chủ shop không mở màn đó** trong 24 giờ (`…mr7rqw`, `…t53052`, `…yli0p4`: 0 dòng log) — không kết luận được là họ nhanh.
- **★ Trần 5.000 chiến dịch cắt mất chiến dịch MỚI NHẤT, im lặng** (`MAX_CAMPAIGNS` ở `integrations/shopee/ads-campaigns.ts`, vòng lặp chỉ `break`). Bằng chứng: gian `…fvutvd` đúng 5.000 dòng, chiến dịch mới nhất Hubsell biết bắt đầu 13/11/2025, kết thúc muộn nhất 14/01/2026, nhưng `AdSpend` của gian còn tiền chi tới 22/11/2026. Một mẫu; chưa gọi sàn để xác nhận thứ tự danh sách. Gian `…t3n21y` còn 167 chỗ, ~30 chiến dịch / ngày → chạm trần khoảng 30–31/12/2026; sau đó chiến dịch mới (thứ duy nhất đang chạy) có thể không hiện.
- **Chưa đo:** thời gian từng bước trong một lượt `/api/quang-cao/shopee` của gian này (dò chiến dịch · nạp dòng số · hai câu gộp · biên lãi ~900 nhóm · phần tính ở Node, máy web 0,5 CPU). Không đo trong giờ bán (luật 10.13 (c)); phải đo đêm. Xung quảng cáo có phải lật hết ~49 trang danh sách mã mỗi lượt cho gian này không: chưa kiểm.

**Đây là lần thứ tư cùng một thiết kế gây sự cố** — ba lần trước đều thu hẹp phần ĐỌC, không đổi thiết kế:

| Lần | Triệu chứng | Đã làm |
|---|---|---|
| 03/11 | web hết bộ nhớ, gian 5.000 chiến dịch | không nạp chiến dịch đã kết thúc không có số |
| 25/11 | web hết bộ nhớ, chính gian `…t3n21y` | chỉ nạp dòng khác 0 + gộp lượt trùng; Gợi ý cộng trong database |
| 23/12 | khách kêu chậm | đo, chưa sửa |
| 25/12 | khách kêu chậm lần nữa | đề xuất (1) ở trên = thu hẹp lần nữa → là VÁ, rút lại |

Giả định sai: "một gian có vài chục chiến dịch sống lâu". Chi phí mỗi lượt mở màn, mỗi lượt đồng bộ và trần 5.000 đều tính theo TỔNG số chiến dịch từng có, không theo số đang chạy.

**Quy trình đề xuất (chờ anh):** (1) đo đêm từng bước của một lượt tải ở gian này; (2) trình thiết kế sửa gốc — chi phí theo số chiến dịch đang chạy / có số, trần 5.000 không cắt chiến dịch mới và không im lặng; (3) so số trước / sau từng chiến dịch; (4) test với gian giả ≥ 5.000 chiến dịch kiểu "30 chiến dịch một ngày"; (5) lên giờ vắng; (6) nghiệm thu bằng log: màn này của gian `…t3n21y` hết lượt ≥ 5 giây. Trần 5.000 phải xử lý trước ~30/12.

#### 10.14 (c). Anh hỏi: "có phải do mấy hôm nay mình update không?" — đo chiều 25/12, khoảng 17:00–17:10 (chỉ đọc)

**Trả lời: gốc thì không, phần nặng thêm 4 ngày gần đây thì có liên quan.**

Màn Quảng cáo Shopee của shop `…t3n21y` theo ngày (log Render chỉ giữ 7 ngày; "một mình" = có tối đa một request khác cùng chạy):

| Ngày | Request ≥ 5 giây của shop | Trong đó màn Quảng cáo | Giữa, lúc một mình |
|---|---|---|---|
| 25/11 (ngày nối gian) | — | — | ~5 s (một lượt, `DONG-BO-GIAI-DOAN-3.md` 8.1) |
| 19/12 | 88 | 40 | 6,0 s |
| 20/12 | 98 | 58 | 5,8 s |
| 21/12 | 115 | 50 | ~6,7 s |
| 22/12 | 139 | 60 | 8,8 s |
| 23/12 | 211 | 53 | 8,9 s |
| 24/12 | 142 | 59 | 7,5 s |
| 25/12 | 186 | 77 | 8,8 s (06h vắng vẫn 5,8–6,7 s) |

- **Mã không đổi:** phần đọc màn này (`ads-insights.ts`, `ads-margin-source.ts`, `routes/ads.ts`) lần sửa cuối có ảnh hưởng là `9d9706e1` 25/11 (`4301b6ce` 08/12 chỉ thêm một trường hiển thị). App: `home.tsx` / `AdsPage.tsx` / `useAutoRefresh` lần cuối `e123ffb0` 14/12 và `f6b32d11` 18/12, đều theo hướng GIẢM số lượt gọi. Migration 21/12 và 23/12 chỉ thêm cột rỗng, không ghi lại bảng.
- **Database đọc đĩa nhiều hơn từ 21–22/12** (`db_statement_samples`, tổng mỗi giờ; số lượt câu lệnh gần như không đổi, 13–14,7 triệu / ngày): 13–20/12 là 470–670 GB / ngày (riêng 12/12: 956), 21/12: 711, 22/12: 869, 23/12: 887. Biểu đồ Supabase 7 ngày khớp: Read IOPS và IOwait cao hơn từ ~22–23/12.
- **Câu tăng đọc đĩa nhiều nhất** (trung bình GB / ngày, 18–20/12 → 22–24/12; bảng chỉ giữ nhóm câu đứng đầu mỗi giờ nên đây là cận dưới):

| Câu | Trước | Sau | Lượt / ngày |
|---|---|---|---|
| Vá giá vốn đơn cũ (`WITH lines AS MATERIALIZED …`) | 90,6 | 159,3 | 178 → 264 |
| Cùng câu, dạng có `productId` | 2,8 | 46,0 | 2 → 36 |
| `ledgerFreshness` (đếm dòng sổ bẩn) | 5,6 | 29,4 | 882 → 1.437 |
| Số đơn theo hãng vận chuyển (hai dạng; có từ `4d70697a` 19/12, `73bc2dfd` 23/12) | 10,4 | 32,0 | 1.516 → 3.020 |
| Đếm đơn của danh sách Đơn hàng (hai dạng) | 19,0 | 41,5 | — |
| Đọc dòng `AdsCampaign` | 0 | 9,2 | 0 → 2.444 |
| Đếm thông báo | 17,3 | 25,3 | — |

- **Mức chắc:** CHẮC — màn này của gian đã ≥ 5 giây từ trước mọi bản tuần này; database đọc đĩa tăng ~40 % từ 21–22/12. SUY TỪ DẠNG CÂU, chưa chứng minh — câu nào tăng do mã mới, câu nào do khách dùng nhiều hơn (câu số đơn theo hãng chắc chắn là mã mới; dạng `productId` của câu vá giá vốn nghi từ các bản nối kho 22–23/12; lát 3.10 nạp lịch sử bật 21/12 chưa thấy trong nhóm đứng đầu).
- Chưa lấy được số tổng 24–25/12 (lưới kết quả cắt); toàn hệ thống 25/12 có 1.569 request ≥ 5 giây, thấp hơn 17/12 (2.593).

#### 10.14 (d). Anh: "Tra tiếp đi" — câu nào làm database đọc đĩa tăng, có phải mã mới không (chiều 25/12, khoảng 17:10–17:20, chỉ đọc)

**Kết luận: phần lớn KHÔNG do mã mới. Do khách nhập giá vốn / nối kho từng món, trên một thiết kế cũ: mỗi lần lưu quét lại mọi dòng đơn chưa có giá vốn của cả shop.** Mã mới (số đơn theo hãng, 19/12) góp khoảng 10–13 %.

Đọc đĩa theo ngày của từng câu (`db_statement_samples`, GB; trong ngoặc = số lượt; bảng chỉ giữ nhóm câu đứng đầu mỗi giờ nên là cận dưới; 19–20/12 là thứ Bảy, Chủ nhật; 25/12 chưa hết ngày):

| Ngày | A. Vá giá vốn theo SKU sàn | B. Vá giá vốn theo SP kho | C. `ledgerFreshness` | D. Số đơn theo hãng | E. Đếm đơn | Câu khác trong mẫu (đếm thông báo + phần chưa phân loại) |
|---|---|---|---|---|---|---|
| 15/12 | 19 (169) | 5 (4) | 20 | — | 60 | 247 |
| 16/12 | 13 (36) | 6 (5) | 25 | — | 73 | 223 |
| 17/12 | 40 (96) | 12 (10) | 27 | — | 71 | 267 |
| 18/12 | 79 (144) | 6 (5) | 18 | — | 79 | 220 |
| 19/12 | 176 (327) | 1 | 6 | 10 | 86 | 196 |
| 20/12 | 17 (62) | 1 | 2 | 22 | 64 | 206 |
| 21/12 | 88 (317) | 0 | 33 | 28 | 86 | 246 |
| 22/12 | **309 (392)** | 4 (3) | 33 | 31 | 85 | 219 |
| 23/12 | 118 (278) | **53 (42)** | 64 | 41 | 107 | 243 |
| 24/12 | 50 (123) | **81 (64)** | 20 | 24 | 96 | 255 |
| 25/12 | 11 (19) | 62 (45) | 23 | 20 | 58 | 174 |

- **A = `backfillOrderLinesByChannelProducts`, B = `backfillOrderLinesByProducts`** (`backend/src/lib/cost-price.ts`, lần sửa cuối 27/11 → không phải mã mới). Cả hai mở đầu bằng `WITH lines AS MATERIALIZED (… Order JOIN OrderItem … costPriceAtSale = 0)` = gom MỌI dòng đơn chưa có giá vốn của mọi gian của chủ shop, rồi mới khớp với mã vừa sửa. ~0,8–1,3 GB đọc đĩa và 10–13 giây cho MỖI lần lưu.
- **A đi đúng theo số lần khách lưu giá vốn** (`PATCH /api/finance/update-cost`, `update-cost-bulk`; log request ≥ 5 giây): 18/12: 56 · 19/12: 156 · 20/12: 13 · 21/12: 75 · **22/12: 257** · 23/12: 109 · 24/12: 45 · 25/12: 11. Ngày 22/12 riêng shop `…00zhyj` lưu 183 lần, mỗi lần 9,9 giây → câu A đọc 309 GB, hơn một phần ba đọc đĩa cả ngày. Shop khác cùng kiểu: `…yc0gs6` (18–23/12), `…ywgsop` (23–24/12), `…fd3emw`.
- **B tăng từ 23/12 vì khách nối kho** (`POST /api/mappings/link-batch`): `…in8j01` 35 · 32 · 44 lượt / ngày (23 → 25/12, mỗi lượt ~13 giây), `…o30wnl` 20 lượt ngày 24/12 (~21 giây). Trước 23/12 gần như không có. Đường mã `link-batch` + câu vá không đổi; khách bắt đầu nối kho sau các bản nối kho 22–23/12 hay vì lý do khác: chưa biết.
- **C tăng theo A / B** (sửa giá vốn làm bẩn dòng sổ → câu đếm dòng bẩn nặng hơn): suy luận, chưa chứng minh.
- **D là mã mới** (`services/order-list-counts.ts`, `4d70697a` 19/12): 20–41 GB và 16–80 phút thời gian database mỗi ngày, 2.200–3.600 lượt. E không giảm tương ứng (số lượt 17–19 nghìn → 13–14 nghìn, GB không giảm). Câu này chưa từng được `EXPLAIN` trên production.
- **Đính chính (c):** câu đọc `AdsCampaign` KHÔNG tăng (12–16 GB / ngày suốt 15–25/12; "0 → 9,2" là do đổi dạng câu). Hai ngày "trước" em lấy làm mốc có thứ Bảy, Chủ nhật; so cùng thứ trong tuần: 15–16/12 là 577 · 569 GB, 22–23/12 là 869 · 887 GB.
- **Phần tăng so cùng thứ (GB / ngày):** 22/12: +292, trong đó A +290. 23/12: +318, trong đó A +105 · B +47 · D +41 · C +39 · E +34.
- **Giả thuyết chưa kiểm:** thư "Lãi lỗ đơn hàng" gửi dần từ 16/12 kéo khách quay lại nhập giá vốn.

**Vì sao đây là lỗi thiết kế:** chi phí một lần lưu giá vốn / nối kho = cỡ cả shop, không theo số mã vừa sửa; chạy ngay trong request của khách; khách nhập 183 mã là 183 lần quét. Càng nhiều khách chịu khó thiết lập thì database càng nghẽn, và chính khách đó cũng chờ 10–13 giây mỗi lần lưu. Đã thấy từ 17/12 (10.12 (e): 96 lượt, 43 GB) nhưng chưa xử lý (mã giá vốn: không tự sửa). ⏳ chờ anh.

**Bản thiết kế sửa (25/12 ~17:30, anh: "Trình thiết kế"):** `docs/GIA-VON-VA-DON-CU-THEO-MA-THIET-KE.md`. Đo thêm: câu A 25.219 lượt, 20,5 dòng sửa / lượt, 31.821 trang / lượt; câu B 1.387 lượt, 14,5 dòng / lượt, 83.953 trang / lượt. Câu viết theo hướng mới với 3 mã thật: 210 trang. Một câu lấy mã mẫu của em bị cắt ở hạn 10 giây (viết vụng, đã viết lại). **25/12 ~17:35–18:00 anh: "Em cứ làm hết đi" → ĐÃ CODE + test + đo ở máy, chưa commit / chưa lên production:** mục 9 của tệp thiết kế. Ghi chú: các mốc giờ của mục 10.14 (b)–(d) ban đầu em ghi theo ước lượng và lệch muộn hơn thật 1–1,5 giờ; đã sửa lại theo giờ máy.

---

## Phụ lục A. Danh sách điểm ghi làm đổi số của đơn

Sáu nhóm, khoảng 40 điểm: đồng bộ đơn 3 sàn và webhook; đối soát thật và ước tính; đồng bộ hoàn trả; nhận hàng hoàn, khiếu nại, hủy tay; sửa giá vốn và vá giá vốn đơn cũ; xóa gian. Chi tiết tệp và dòng nằm trong báo cáo mũi rà số 5.

## Phụ lục B. Chỉ mục còn thiếu

| Dạng truy vấn | Chỉ mục đề xuất |
|---|---|
| Gian + đã quyết toán + ngày tạo | (gian, đã quyết toán, ngày tạo) |
| Gian + trạng thái giao + ngày tạo | (gian, trạng thái giao, ngày tạo) |
| Theo ngày giao, ngày quyết toán | chỉ mục chứa từng cột ngày |
| Quét mã vận đơn ở kho | (gian, mã vận đơn), (gian, mã vận đơn hoàn) |
### 10.15. Anh thấy cả app và web chậm — đo 26/12/2026 13:25–13:30 (chỉ đọc, chưa sửa gì)

Khung đo: log web Render 00:00–13:28 26/12, `db_statement_samples` theo giờ, `pg_stat_statements` chênh từ 13:04, biểu đồ Render + Supabase.

**Kết luận: máy chủ không sập, không phải do bản Flash Sale 12:14. Chậm theo từng cú đứng cả app 1–2 phút.** `/health` lúc đo 0,17–0,35 giây; CPU web dưới ~20 %, RAM ~55 %. Hôm nay tới 13:28: 821 request ≥ 5 giây (41 cái bị trần log gộp), 39 shop; 540 dòng `P2028`.

| Giờ | `P2028` | Request ≥ 5 giây | Đọc đĩa 26/12 (25/12) | Phút database 26/12 (25/12) |
|---|---|---|---|---|
| 08h | 129 | 202 | 50,9 GB (29,6) | 56 (36) |
| 09h | 74 | 107 | 53,7 GB (27,3) | 57 (37) |
| 10h | 92 | 131 | 39,5 GB (34,0) | 53 (46) |
| 11h | 30 | 43 | 30,2 GB (35,4) | 41 (51) |
| 12h (deploy 12:14) | 25 | 43 | 33,7 GB (33,0) | 42 (45) |
| 13h (tới 13:28) | 180 | 197 | chưa có mẫu | — |

Tổng 00–12h: 371 GB (25/12: 297; 24/12: 361) → nặng hơn hôm qua, ngang hôm kia.

- **Cú 13:19–13:20 (nặng nhất, 141 `P2028` hai phút):** shop `…v30str` lưu giá vốn ~12 lượt từ 13:15 (mỗi lượt quét cả gian), rồi 13:18:31 bấm "Áp giá vốn cho đơn cũ" (`POST /api/finance/cost-prices/backfill-orders`, 72,8 giây) + `sync-products` 14,8 giây. Read IOPS chạm trần ~3.200, IOwait ~70 %. Từ 13:19:06 request của mọi shop bắt đầu xếp hàng, kể cả `auth/me` 49 giây; việc này xong 13:19:44 thì các request kia xong dồn 13:19:49–13:20:07. Trùng giờ rất khớp nhưng chưa có số đọc đĩa riêng của câu này (không còn trong `pg_stat_statements`).
- **Cú 08:43–08:44 (106 `P2028`):** app của shop `…pbgsst` gọi lại cùng bộ request bốn đợt trong ~10 giây (08:43:37 · 38 · 41 · 46), cùng lúc trang HQ (`admin/stats`, `admin/users`) và màn Quảng cáo TikTok của `…in8j01`. Chưa chứng minh cái nào mở đầu; chưa rõ vì sao app gọi bốn đợt.
- **Cú 10:21 và 10:28–10:29:** một shop mở app (~10 request cùng giây) là đủ làm hàng xếp dài. Không thấy câu giá vốn.
- **Giá vốn = 28,4 GB đọc đĩa riêng 08–09h** (34 lượt; `…fd3emw` lưu từng món) trên phần tăng 47,7 GB so với cùng hai giờ hôm qua.
- **Trang HQ của mình cũng nặng:** `admin/users` 7–21 giây, `admin/investor-report` 16–21 giây, `admin/stats` 9–11 giây; có mở lúc 08:42–08:44 và 13:14–13:15, trùng hai cú. Mới là trùng giờ.
- `GET /api/orders/lookup` vẫn 60–114 giây khi trượt mã (`…wtiicf`, `…o30wnl`), như 10.14 (b), chưa tra.
- Máy web chết một lần 17:56 25/12 (Render ghi "Instance failed"), tự lên lại; chưa tra gốc.

**Vì sao một shop làm chậm mọi shop:** web chỉ có 5 kết nối database dùng chung cho khách, webhook và báo cáo (mặc định trong mã; biến trên Render chưa đọc). Vài câu dài là hết chỗ. Tăng số kết nối không chữa được lúc 13:19 vì đĩa đã chạm trần.

**Chạy bóng giá vốn:** các dòng nhìn được từ 09:25 tới 13:18 đều KHỚP (32 lượt mới; 90 lượt trước đó cũng KHỚP). ⚠️ Khi đổi `keyed`, nút "Áp giá vốn cho đơn cũ" (`backfillOwnerCostPrices`) VẪN quét cả shop — cố ý ngoài phạm vi ở bản thiết kế 9, nay có bằng chứng nó đi kèm cú nghẽn nặng nhất ngày.

**Đề xuất, chờ anh:** (1) trình thiết kế tách làn kết nối: webhook + request nhẹ không xếp chung hàng với báo cáo / việc nặng (là (3) của 10.12), kèm đưa nút "Áp giá vốn cho đơn cũ" ra khỏi hàng của khách; (2) giữ mốc 28/12 cho `keyed` vì đường sản phẩm kho mới 3 lượt, chưa lượt nào có dòng vá.

---

### 10.16. Anh hỏi: "sao lúc nào cũng nói sửa gốc mà kết quả vẫn chậm, đã có mô hình lớn mà vẫn không triệt để" — rà lại 26/12/2026 ~13:35–13:53 (chỉ đọc, chưa sửa gì)

Khung đo: log web Render từng ngày 20–25/12 (mỗi ngày một khoảng 00:00–24:00 giờ Việt Nam, đếm theo mã dòng), đọc lại mục 4–7 + 10 của tệp này, kiểm mã.

**Bảng điểm (đích đặt 11/12: `P2028` < 20 / ngày, request ≥ 5 giây < 30 / giờ cao điểm):**

| Ngày | `P2028` | Request ≥ 5 giây (kể cả dòng bị trần gộp) | Shop có request chậm |
|---|---|---|---|
| 19/11 | 5–15 | — | — |
| 11/12 | 533 | — | — |
| 14/12 | ≈ 2.135 | 2.760 | — |
| 17/12 | ≈ 2.250 | 2.593 | — |
| 20/12 (Chủ nhật) | 144 | 711 | 43 |
| 21/12 | 781 | 1.606 | 60 |
| 22/12 | 1.223 | 1.510 | 55 |
| 23/12 | ≥ 4.273 (mới đếm từ 09:24) | ≥ 3.599 | 72 |
| 24/12 | 1.031 | 1.760 | 52 |
| 25/12 | 961 | 1.522 | 52 |
| 26/12 (thứ Bảy, tới 13:28) | 540 | 862 | 39 |

Ngày thường hiện ~800–1.200 `P2028` và ~1.500–1.750 request chậm: giảm khoảng một nửa so với 14–17/12, nhưng vẫn gấp 40–60 lần đích. Chưa lần nào đạt đích.

**(a) Mỗi lần "sửa gốc" là sửa gốc của MỘT câu lệnh, không phải gốc của việc chậm.** Từng lần đều đúng ở chỗ nó sửa (màn Sửa sản phẩm 1.285 ms → 3 ms; đếm đơn hoàn 232 ms → 1,3 ms; HQ Sức khỏe 315 s → 0,86 s; bảng hàng đợi). Nhưng em chọn việc theo chỗ khách vừa kêu, không theo bảng điểm. Nhóm đường dẫn chậm nhiều lượt nhất giống nhau suốt 20–26/12 và chưa cái nào được sửa thiết kế: danh sách Đơn hàng (143–426 lượt / ngày), làm mới Dòng tiền (217–294; phần lớn từ app, chạy ngầm), báo cáo tài chính (80–298), Quảng cáo Shopee (67–116), quét mã tra đơn (48–217, giữa 64 giây). Từng cái đang nằm trong ghi chép với chữ "chờ anh gọi" / "chưa tra" / "đo đêm".

**(b) Thứ làm một shop nặng thành mọi shop chậm chưa bao giờ được sửa.** Web có một bể 5 kết nối dùng chung (một `PrismaClient`, `lib/prisma.ts`); rào request nặng `heavyRouteGuard` chỉ gắn đúng một đường dẫn (`finance.ts`, `apply-search`); không có trần theo shop. Em đã ghi chẩn đoán "bể 5 kết nối" ở 19/11, 04/12, 11/12, 15/12, 18/12 và 26/12 nhưng chỉ đưa nó thành đề xuất thứ ba ngày 18/12 rồi để "chờ anh gọi", chưa từng trình bản thiết kế. Đây là thiếu sót của em.

**(c) Mô hình lớn (29/09) không nhắm vào chuyện này.** Sáu khuôn lỗi ở mục 4 là về số sai, trần im lặng, trạng thái trong RAM, vòng for của worker; tám nguyên tắc ở mục 5 không có nguyên tắc nào cho đường request của khách. GĐ 0–3 đã làm xong phần đó và có kết quả (báo cáo khớp sổ, webhook bền, mốc nước). Phần của mô hình có liên quan tới tốc độ thì chưa xong: tiêu chí GĐ 1 "báo cáo tháng shop 300.000 đơn dưới 2 giây" chưa từng đo; ý cuối mục 6.2 "việc chạy trong request chuyển thành việc nền" mới làm một phần (còn: Áp giá vốn cho đơn cũ, đồng bộ trong quét mã tra đơn, làm mới Dòng tiền, `sync-products`); GĐ 4 mới có 4.0, 4.1, nửa 4.2, 4.4.

**(d) Trong lúc bảng điểm chưa đạt, việc chính vẫn là tính năng mới.** Từ 11/12 có 92 commit mã; đếm theo tiêu đề khoảng 13 cái là chống chậm. Có tính năng thêm tải vào màn nóng: câu đếm số đơn theo hãng vận chuyển (19/12) sáng nay chiếm ~10 % thời gian database giờ 8h (335 / 3.360 giây). Dữ liệu cũng lớn dần: 7,06 GB (25/11) → 10,7 GB (11/12) → 13,4 GB (26/12) trên RAM database 2 GB, nên mỗi câu quét chưa sửa nặng thêm mỗi ngày dù mã không đổi.

**(e) Đính chính báo cáo cũ:** mục 10.13 (c) em ghi đợt nghẽn sau deploy 23/12 dài ~9 phút (em ngừng nhìn lúc 13:58). Log cả ngày cho thấy chiều 23/12 lỗi kéo tới 17h: `P2028` theo giờ 13h 1.670 · 14h 792 · 15h 518 · 16h 600. Chưa tra gốc của ba giờ sau.

**Đề xuất để triệt để, chờ anh:**

1. **Chặn lây trước** (trình thiết kế rồi mới code): webhook có làn kết nối riêng; trần số request nặng cùng lúc cho mỗi shop và cho cả hệ thống; đưa nút "Áp giá vốn cho đơn cũ" và lượt đồng bộ trong quét mã ra hàng đợi nền. Phải tính ngân sách kết nối web + worker so với bộ gộp Supabase trước. Dấu hiệu đạt: `P2028` < 20 / ngày. Kỳ vọng dựa trên số 18/12 (~90 % `P2028` là webhook không giành được kết nối); chưa chứng minh cho tới khi đo.
2. **Sửa theo bảng điểm, không theo chỗ vừa kêu:** danh sách Đơn hàng → báo cáo tài chính → Quảng cáo Shopee → quét mã tra đơn → làm mới Dòng tiền, từng cái có số trước / sau trên production; cùng với `keyed` ngày 28/12.
3. **Bảng điểm tự động:** worker ghi `P2028` + request ≥ 5 giây mỗi ngày vào database, hiện trên HQ. Hiện em đếm tay và log chỉ giữ 7 ngày.

**Anh 26/12: "Viết thiết kế đi" → bản thiết kế của việc 1 (kèm bảng điểm tự động làm lát đầu): `docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md`, viết xong 14:08 26/12, chưa code, chờ anh duyệt.**

Luật em tự đặt: không gọi là "sửa gốc" khi bảng điểm chưa đổi; tính năng đụng màn nóng phải kèm số trước / sau. Không đề xuất nâng máy: xong 1 + 2 rồi đo ba đồng hồ theo luật anh chốt 31/10.

---

### 10.17. Khách `…t3n21y` + anh kêu app quay vòng — đo 28/12/2026 15:15–15:21 (chỉ đọc, chưa sửa gì)

**Kết luận: nghẽn thật, 15:05 → ~15:16, mọi shop cùng bị; không do deploy (bản đang chạy `efbccb20` lên 22:10 27/12).** 15:18–15:19 còn chậm nhẹ (request 5–25 giây), `/health` 0,2 giây suốt (đường này không chạm database nên KHÔNG dùng để kết luận khỏe).

| Giờ 28/12 | Request | ≥ 5 giây | Lỗi hết kết nối | Webhook trả lại |
|---|---|---|---|---|
| 11h | 21.520 | 173 | 0 | 0 |
| 13h | 15.304 | 189 | 0 | 0 |
| 14h | 17.172 | 216 | 2 | 0 |
| 15h (tới ~15:17) | 4.428 | **614** | **41** | 0 |

- **Database chạm trần đĩa:** Read IOPS ~3.200 (trần) khoảng 15:06–15:13, IOwait tới ~70 %. 15:04:53 → 15:18:41 đọc 26,8 GB; bình thường 51–55 GB mỗi GIỜ, tức gấp khoảng 2 lần.
- **Request nặng dồn chỗ** (dòng `[Cổng bóng]` 15:14:32, 10 phút): 251 lượt nặng, 166 lượt tới khi cả máy đã có ≥ 6, đỉnh một shop 21 lượt cùng lúc (`…aj4x32`), đỉnh cả máy 38 — trên bể 5 kết nối. Vì vậy `auth/me`, `subscription/me` (đáng ra vài mili giây) chờ tới 120 giây: từ 15:04 log ghi 73 lượt hai đường này ≥ 5 giây (cận dưới, log trần 60 dòng / phút).
- **Khách báo:** 15:05–15:09 có bốn lượt `GET /api/quang-cao/shopee` 193 · 178 · 141 · 24 giây, `/api/orders` 26–112 giây (hai lượt 503). Lúc vắng hơn (15:00, 15:16) màn Quảng cáo vẫn 8,7 và 13,1 giây = bệnh riêng đã ghi ở 10.14, chưa sửa.
- **Cái mở đầu (SUY RA từ thứ tự log, chưa chứng minh):** shop `…o30wnl` mở Tổng quan bản web 15:04:49 rồi tải lại 15:05:07, 15:05:27, 15:06:19, mỗi lần 4 báo cáo nặng chạy lại từ đầu; cùng lúc shop `…wtiicf` (Đơn hàng + quét mã), `…t3n21y`, `…aj4x32` mở app. Không một câu nào chiếm quá 14 % lượng đọc.

**Câu nặng nhất trong 14 phút đó** (chênh `pg_stat_statements` với mốc `db_statement_baseline`; thời gian đã phồng vì nghẽn):

| Câu | Lượt | Giây / lượt | GB |
|---|---|---|---|
| Top sản phẩm theo lãi (`ledgerPnlTopProducts`, `realized-pnl/insights`) | 2 | 26 | **3,66** |
| Doanh thu đã thanh toán TOÀN THỜI GIAN (`GET /api/dashboard/summary`, dòng chữ nhỏ ở Tổng quan web) | 16 | 18,7 | 1,85 |
| Đếm đơn xin hủy của danh sách Đơn hàng | 15 | 20,3 | 1,79 |
| Số đơn theo hãng (`order-list-counts.ts`) | 16 | 19,8 | 1,77 |
| Chuông chênh phí ship (`detectShippingFeeDiff`) | 48 | 5,0 | 1,03 |
| Chuông sắp hết hàng (`detectStockouts`) | 11 | 16,3 | 0,95 |

**Bảng điểm câu lệnh theo ngày** (`db_statement_samples`, cận dưới; 27/12): đếm đơn 106 phút / 76 GB · chuông hết hàng 55 / 44 · chuông phí ship 48 / 35 (3.752 lượt) · đếm thông báo 30 / 27 · số đơn theo hãng 25 / 16 · doanh thu toàn thời gian 1 / 1. Tức câu doanh thu toàn thời gian chỉ nặng khi shop lớn tải lại liên tục, không phải việc đầu bảng; HAI CHUÔNG cộng lại 103 phút / 79 GB mỗi ngày, ngang nhóm đếm đơn.

**Đối với chương trình chặn lây:**
- Lát 1 (làn webhook) đỡ đúng việc: 0 webhook bị trả lại trong lúc nghẽn. Nhưng 28/12 đã 43 lỗi hết kết nối tới 15:17, vượt đích 20 / ngày.
- ⚠️ 22h ngày 27/12: 254 lỗi, 253 webhook bị trả lại dù làn đã bật. Trùng giờ hai lần deploy 21:48 và 22:08; CHƯA tra.
- Điều kiện của lát 3 (≥ 20 lượt `auth/me` + `subscription/me` ≥ 5 giây mỗi ngày) đã gặp ngay trong một cú; bản thiết kế yêu cầu bật lát 2 trước, lát 2 còn chạy bóng.
- Trần cả máy 6 của lát 2 LỚN HƠN bể 5 kết nối và mỗi request nặng giữ nhiều kết nối, nên riêng lát 2 với trần 6 chưa chắc chừa chỗ cho request nhẹ → cần lát 3 đi cùng, hoặc trần cả máy thấp hơn.

**Đề xuất, chờ anh:** (1) lát 3 (làn nhẹ) + rà màn khi gặp 503 để bật được lát 2, làm ở máy, đẩy sau 23:00; (2) giảm tải theo bảng điểm: hai chuông, câu đếm đơn; (3) màn Quảng cáo Shopee của gian ~5.000 chiến dịch theo quy trình 10.14 (b). Chưa sửa, chưa đổi biến nào.

---

### 10.18. Anh: "Khảo sát lại xem vấn đề là gì mà quá tải" — đo 28/12/2026 15:24–15:31 (chỉ đọc, chưa sửa gì)

**Kết luận: không có một câu thủ phạm. Database chạy sát trần đĩa suốt giờ bán vì bảng Đơn hàng không nằm vừa bộ nhớ đệm, mà hầu hết màn và việc nền lại đếm / cộng trên TOÀN BỘ lịch sử đơn của shop, lấy từng dòng từ bảng. Cú 15:05 chỉ là lúc vài shop lớn trùng nhau.**

**(a) Sức chứa — CHẮC (đo):**
- Trần đĩa ~3.200 lượt đọc / giây. Hôm nay 08h → 14h, bảy giờ liền, database đọc 39–57 GB mỗi giờ (`db_statement_samples`), Read IOPS dao động 400–2.300 từng phút, chạm trần lúc ~08:10 và ~15:08 (biểu đồ Supabase). Tức trung bình cả giờ đã ở khoảng 1/3–1/2 trần: chỉ cần tải gấp đôi trong vài phút là kịch.
- Nền ban đêm (01–05h, gần như không ai dùng) vẫn 15–25 GB / giờ.
- Tăng theo tuần, so cùng thứ Hai 21/12, 15 giờ đầu ngày: đọc đĩa 418 → 513 GB (+23 %), tổng thời gian chạy câu lệnh 439 → 681 phút (+55 %), trong khi số lượt câu lệnh GIẢM (8,2 → 5,0 triệu). Chủ nhật 20/12 → 27/12: 504 → 831 GB (+65 %). Tức mỗi lượt đắt hơn, không phải nhiều lượt hơn.

**(b) Vì sao đọc đĩa nhiều — CHẮC (đo):**
- Bảng `Order`: 2,1 triệu dòng, phần dữ liệu 1.204 MB, chỉ mục ~1.000 MB. Bộ nhớ đệm của Postgres (`shared_buffers`) 640 MB trên máy 2 GB (đang dùng ~600 MB swap). Cả database 13,7 GB.
- Chênh `pg_statio_user_tables` 15:25:02 → 15:27:05 (lúc đã hết nghẽn): đọc từ đĩa 1.845 MB trong 2 phút, **67 % là phần dữ liệu của bảng `Order` (1.207 MB — bằng cả bảng trong hai phút)**; kế tiếp `order_ledger_2026_12` 8 %, `notifications` 7 %, `job_common` (pg-boss) 6 %.
- `EXPLAIN` (không chạy) câu đếm của màn Đơn hàng: `Index Scan Order_channelId_idx` rồi lấy TỪNG DÒNG từ bảng. Đơn của mọi shop nằm xen nhau nên mỗi dòng gần như một lượt đọc đĩa riêng.
- Shop lớn (thống kê có sẵn `pg_stats`): hai shop đứng đầu mỗi shop ~6,5 % bảng (~135 nghìn đơn); `…o30wnl` 3,2 % (~67 nghìn), `…wtiicf` 2,8 % (~59 nghìn). 67 nghìn dòng ÷ 3.200 lượt đọc / giây ≈ 21 giây TOÀN BỘ sức đĩa cho MỘT lượt đếm lạnh — khớp 17–20 giây đã đo ở 10.17.
- `GET /api/orders` không có giới hạn ngày (`orderListFilterSql`): mỗi lần mở màn Đơn hàng là 5–6 câu đi hết lịch sử đơn của shop.

**(c) Cái gì ăn tải 08h → 15h hôm nay (353 GB, 493 phút database; mẫu chỉ giữ nhóm đầu mỗi giờ nên là cận dưới, 33 % nằm ngoài mẫu):**

| Nguồn | Đọc đĩa | Thời gian database |
|---|---|---|
| Màn Đơn hàng (đếm ghim, đếm xin hủy, số theo hãng, lấy trang) | ~76 GB, 22 % | ~109 phút, 22 % |
| Chuông cảnh báo (sắp hết hàng, chênh phí ship, hai câu kiểm toán phí) | ~32 GB, 9 % | ~47 phút, 9,5 % |
| Đếm thông báo chưa đọc | 21,5 GB, 6 % | 27 phút, 5,5 % |
| Đếm dòng sổ bẩn (`ledgerFreshness`) | 19,7 GB, 5,6 % | 11 phút |
| Vá giá vốn, câu quét cũ (đang chạy bóng nên vẫn chạy) | 17 GB, 4,8 % | 3 phút |
| Worker đối soát TikTok (tìm đơn thiếu chi tiết giá) | 14 GB, 4 % | 19 phút |
| pg-boss | 10 GB, 2,9 % | 12 phút |

Không câu đơn lẻ nào quá 5 %. Chuông chạy đều cả đêm cho mọi chủ shop: 01–06h chiếm ~22 GB / 96 GB (23 %).

**(d) SUY RA, chưa chứng minh:** mức tăng theo tuần do dữ liệu lớn dần (database 10,6 GB ngày 11/12 → 13,7 GB) và nạp lịch sử gian mới (bật 21/12) làm mỗi shop có nhiều đơn hơn; chưa tách được phần nào do mã mới.

**(e) Hướng xử lý, chờ anh (chưa làm gì):**
1. Giảm đọc bảng `Order` ở các câu nóng theo đúng bảng trên: màn Đơn hàng trước, rồi chuông, rồi đếm thông báo. Cách làm (chỉ mục phủ đủ cột để không phải mở bảng, chỉ mục một phần cho điều kiện hiếm, số đếm lưu sẵn, chuông chỉ chạy cho shop đang hoạt động) phải trình thiết kế + đo trước / sau từng câu; dựng chỉ mục trên bảng `Order` chỉ làm giờ vắng.
2. Chặn lây (lát 3 + bật lát 2) vẫn cần, vì việc 1 mất nhiều ngày.
3. Dữ kiện để anh biết, em KHÔNG đề xuất mua lúc này: bộ nhớ đệm 0,64 GB nhỏ hơn riêng bảng `Order`; theo luật anh chốt 31/10 thì đồng hồ Disk IO đã báo (chạm trần hai lần trong ngày), nhưng mã chưa sạch nên làm việc 1 trước rồi đo lại.

Mẹo đo (nhẹ, dùng được giờ bán): bảng nào đang đọc đĩa = chụp `pg_statio_user_tables` hai lần cách 2 phút rồi trừ; shop nào lớn = `pg_stats.most_common_vals` của `Order.channelId` (không đụng bảng); tổng theo giờ / ngày = `db_statement_samples` gom `max("totalReadBytes")` mỗi giờ.

---

## Phụ lục A. Danh sách điểm ghi làm đổi số của đơn

Sáu nhóm, khoảng 40 điểm: đồng bộ đơn 3 sàn và webhook; đối soát thật và ước tính; đồng bộ hoàn trả; nhận hàng hoàn, khiếu nại, hủy tay; sửa giá vốn và vá giá vốn đơn cũ; xóa gian. Chi tiết tệp và dòng nằm trong báo cáo mũi rà số 5.

## Phụ lục B. Chỉ mục còn thiếu

| Dạng truy vấn | Chỉ mục đề xuất |
|---|---|
| Gian + đã quyết toán + ngày tạo | (gian, đã quyết toán, ngày tạo) |
| Gian + trạng thái giao + ngày tạo | (gian, trạng thái giao, ngày tạo) |
| Theo ngày giao, ngày quyết toán | chỉ mục chứa từng cột ngày |
| Quét mã vận đơn ở kho | (gian, mã vận đơn), (gian, mã vận đơn hoàn) |
| Dòng hàng theo sản phẩm | (sản phẩm) |
| Tìm gian theo mã shop của sàn khi nhận webhook | (sàn, mã shop sàn) |
| Lấy việc webhook theo thứ tự | chỉ mục riêng phần cho việc đang chờ, theo ngày tạo |

Sáu chỉ mục đang thừa (đã được chỉ mục khác bao phủ) nên gỡ để giảm chi phí ghi.
