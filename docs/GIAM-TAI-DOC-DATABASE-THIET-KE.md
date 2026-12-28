# Giảm tải đọc database — thiết kế tổng thể

> 28/12/2026 15:39 viết thiết kế; ~15:45 anh chốt "làm hết từ tầng A tới D, không cần hỏi, làm xong cứ push". **Hiện trạng (16:56 28/12): L0 + L1 + L3 + L2 đã làm ở máy, CHƯA lên production (lịch đẩy 23:05 đêm 28/12). Chỉ mục do worker dựng 03:00–04:29. Công tắc nhóm đơn ghim ĐÃ đặt `shadow` lúc 17:52 28/12 theo lời anh ("Bật luôn đi em"); nó tự có hiệu lực khi bản mới lên và chỉ mục hợp lệ, khách vẫn nhận kết quả của đường cũ. Trình tự các bước còn lại: mục 14. Nhật ký từng lát: mục 13.**
> Bối cảnh và số đo: `KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.17 (cú nghẽn 15:05 ngày 28/12) và 10.18 (gốc quá tải).
> Thiết kế này là phần "đường đọc của khách" mà mô hình lớn (29/09) chưa phủ. Nó đi cùng, không thay, `CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md`.

## 1. Bài toán

Database chạy ở 1/3 đến 1/2 trần đĩa suốt giờ bán và tăng theo tuần. Không có một câu thủ phạm: hầu hết màn và việc nền trả lời câu hỏi của mình bằng cách đi hết lịch sử đơn của shop và lấy từng dòng từ bảng `Order`, mà bảng này không nằm vừa bộ nhớ đệm.

Ba cam kết của thiết kế:

1. **Mở một màn tốn theo việc đang mở và kỳ đang xem, không theo cả lịch sử của shop.**
2. **Việc nền chạy khi có thay đổi, không chạy theo đồng hồ nhân số shop.**
3. **Mỗi câu nóng có ngân sách đọc viết thành test; vượt ngân sách thì build đỏ, không chờ khách kêu.**

Thiết kế này KHÔNG chặn việc một shop làm chậm shop khác (đó là việc của bản Chặn lây), và KHÔNG sửa màn Quảng cáo Shopee của gian ~5.000 chiến dịch (mục 10.14 (b), có hạn riêng: trần 5.000 chạm khoảng 30–31/12).

## 2. Hiện trạng đã đo (28/12, chỉ đọc)

| Điều | Số | Nguồn |
|---|---|---|
| Trần đĩa | ~3.200 lượt đọc / giây | biểu đồ Supabase |
| Đọc đĩa giờ bán | 39–57 GB / giờ, bảy giờ liền; chạm trần ~08:10 và ~15:08 | `db_statement_samples`, biểu đồ |
| Nền ban đêm | 15–25 GB / giờ | như trên |
| So thứ Hai tuần trước, 15 giờ đầu ngày | đọc +23 %, thời gian câu lệnh +55 %, số lượt câu lệnh giảm | như trên |
| Bảng `Order` | 2,1 triệu dòng, dữ liệu 1.204 MB, 19 chỉ mục ~1.000 MB; 93 % trang "all-visible" | `pg_class`, `pg_stat_user_indexes` |
| Bộ nhớ đệm | `shared_buffers` 640 MB, máy 2 GB | `pg_settings` |
| Lúc bình thường, 2 phút | đọc đĩa 1.845 MB, 67 % là dữ liệu bảng `Order` | chênh `pg_statio_user_tables` |
| Đơn theo trạng thái | Đã giao 80 % · Đã hủy 16,5 % · Đang giao 2,7 % · Chờ xử lý 0,4 % · Đã xử lý 0,4 % | `pg_stats` |
| Cách câu đếm của màn Đơn hàng chạy | `Index Scan Order_channelId_idx` rồi lấy từng dòng từ bảng; không giới hạn ngày | `EXPLAIN`, `orderListFilterSql` |
| Shop lớn | hai shop ~135 nghìn đơn; `…o30wnl` ~67 nghìn; `…wtiicf` ~59 nghìn | `pg_stats` |
| Chuông cảnh báo | 13 bộ dò, mỗi chủ shop 30 phút một lượt, cả đêm; mốc "vừa quét" nằm trong RAM của từng tiến trình; còn chạy ngay trong request `GET /api/command-center/state` | đọc mã `services/ops-alerts.ts`, `routes/command-center.ts` |
| Thông báo | 230 nghìn dòng, một nửa chưa đọc; chỉ có chỉ mục `(ownerId, createdAt)` nên đếm chưa đọc phải mở bảng | `pg_stats`, schema |
| Quy mô hôm nay | 373 chủ shop, 609 gian | bảng `Channel` |

**Con số quyết định thiết kế: việc shop đang làm (Chờ xử lý + Đã xử lý + Đang giao) là 3,5 % bảng đơn. Các màn hôm nay trả tiền cho 100 %.**

Phần tải 08h → 15h ngày 28/12 (353 GB; mẫu là cận dưới, 33 % nằm ngoài mẫu):

| Nguồn | Đọc đĩa | Lát xử lý |
|---|---|---|
| Màn Đơn hàng: bốn dạng câu đếm, câu số theo hãng, câu lấy trang | ~22 % | L1 |
| Chuông cảnh báo: bốn câu trên bảng đơn | ~9 % ngày, ~23 % đêm | L2 |
| Đếm thông báo chưa đọc | 6 % | L3 |
| Đếm dòng sổ bẩn (`ledgerFreshness`) | 5,6 % | L4 |
| Vá giá vốn, câu quét cũ (còn chạy vì đang `shadow`) | 4,8 % | đã có việc riêng, chờ anh cho đổi `keyed` |
| Worker đối soát TikTok tìm đơn thiếu chi tiết giá | 4 % | L6 |

## 3. Chẩn đoán: khuôn lỗi thứ bảy

Mô hình lớn có sáu khuôn lỗi (mục 4 của tệp gốc), đều về số sai, trần im lặng, trạng thái trong RAM, vòng for của worker. Sự cố này là khuôn thứ bảy:

**K7. Câu hỏi về "hôm nay" trả lời bằng cách đi hết "từ trước tới nay".** Màn hoặc việc nền chỉ cần biết vài trăm đơn đang mở, hoặc một con số tổng, nhưng câu lệnh đi qua mọi đơn của shop và mở từng dòng trong bảng. Chi phí tăng theo tuổi của shop, không theo việc shop đang làm.

Vì sao chưa ai thấy: từng câu chỉ 1–5 % tải, lần nào đo cũng không ra thủ phạm; shop còn nhỏ thì bảng nằm trong bộ nhớ đệm nên nhanh. Khi bảng lớn hơn bộ nhớ đệm, mọi câu cùng chậm một lúc.

Hai thứ làm nặng thêm, đã có trong mô hình lớn nhưng chưa làm xong: chuông quét theo đồng hồ cho mọi chủ shop (K5) và mốc quét nằm trong RAM (K4).

## 4. Nguyên tắc bổ sung vào mô hình lớn

Thêm vào tám nguyên tắc ở mục 5 của tệp gốc:

9. **Đường đọc của khách có ngân sách.** Một lượt mở màn tốn theo việc đang mở và kỳ đang xem. Câu hỏi về cả lịch sử (đếm, cộng) phải trả lời được từ chỉ mục, không mở bảng.
10. **Không hỏi lại cái không đổi.** Dữ liệu chưa đổi từ lượt trước thì trả "không đổi" trước khi tính; việc nền không quét shop không có thay đổi.
11. **Mỗi câu nóng có ngân sách trang đọc trong test**, đo trên dữ liệu giả cỡ shop 300 nghìn đơn nằm xen với shop khác. Tính năng mới đụng bảng đơn phải thêm mục vào hàng rào này.

## 5. Thiết kế đích: bốn tầng

### Tầng A — Câu hỏi đúng hình (làm trước, khách không thấy đổi gì)

| Loại câu hỏi | Hôm nay | Đích | Vì sao chọn |
|---|---|---|---|
| Về việc đang mở (đơn ghim, hỏa tốc, xin hủy, Chờ xử lý, Đã xử lý) | đi hết lịch sử rồi lọc | đi chỉ mục một phần của đúng tập đang mở (3,5 % bảng); câu có `OR` tách thành các nhánh, mỗi nhánh khớp một chỉ mục | tập nhỏ, luôn nằm trong bộ nhớ đệm |
| Đếm trên cả lịch sử (số trên tab Tất cả, Đã giao, Đã hủy; số theo hãng) | mở từng dòng trong bảng | **chỉ mục phủ**: chỉ mục chứa đủ cột mà câu đếm cần, database trả lời từ chỉ mục, không mở bảng | database tự giữ chỉ mục đúng từng giao dịch, không thể trôi lệch như bảng số đếm; 93 % trang đã "all-visible" nên đọc chỉ mục là đủ |
| Điều kiện hiếm (chênh phí ship chờ khiếu nại, sàn trả thiếu chờ xử lý, thông báo chưa đọc) | lọc trên mọi đơn 30–90 ngày của shop | chỉ mục một phần chỉ chứa dòng thỏa điều kiện | phần lớn shop có 0 dòng: trả lời trong vài trang |
| "Sổ sạch chưa", báo cáo không đổi | đếm lại mỗi lượt mở | trả lời từ chỉ mục một phần của dòng bẩn; trả 304 trước khi tính khi dấu phiên bản không đổi | phần còn lại của lát 4.3 trong mô hình lớn |

Ước lượng cho câu đếm của shop 67 nghìn đơn: hôm nay tới 67 nghìn lượt đọc rải khắp bảng; với chỉ mục phủ khoảng 800 trang nằm liền nhau (ước theo độ rộng cột trong `pg_stats`, **chưa đo**). Phải đo ở máy trước khi tin.

Chi phí phải trả: mỗi chỉ mục thêm làm ghi đơn tốn hơn một chút và chiếm bộ nhớ đệm. Bảng `Order` đã có 19 chỉ mục, nên mỗi chỉ mục thêm phải đi kèm rà chỉ mục thừa (Phụ lục B của tệp gốc ghi sáu cái), và đo tỷ lệ cập nhật tại chỗ (hôm nay 90 %) trước / sau.

### Tầng B — Việc nền theo thay đổi

- Chuông cảnh báo: mốc "đã quét tới đâu" ghi vào database (hết quét lại sau mỗi lần deploy, hết cảnh web và worker mỗi bên quét một lượt).
- Chỉ quét chủ shop có đơn hoặc tồn thay đổi từ lượt trước. Dấu thay đổi đã có sẵn: mốc nước đồng bộ đơn của từng gian.
- Bộ dò phụ thuộc đồng hồ (ví dụ "giao xong quá 7 ngày chưa được trả tiền") chạy theo lưới thưa một lần mỗi ngày vào giờ vắng.
- Request `command-center/state` chỉ đọc kết quả đã có, không tự quét trong lúc khách chờ.

### Tầng C — Chặn lây (bản thiết kế 26/12, là bảo hiểm)

Tầng A và B giảm tải nhưng mất nhiều ngày và không phủ được câu tìm kiếm tự do hay tính năng mới viết ẩu. Làn nhẹ (lát 3) và cổng theo shop (lát 2, đang chạy bóng) bảo đảm khi có cú dồn thì chỉ shop gây ra chậm.

Ghi chú từ số đo 28/12: trần cả máy 6 của lát 2 lớn hơn bể 5 kết nối, và một request nặng giữ nhiều kết nối. Bật lát 2 phải đi cùng lát 3 hoặc hạ trần cả máy.

### Tầng D — Vòng đời dữ liệu (giai đoạn 4 của mô hình lớn, làm khi chạm mốc)

- Chia bảng `Order` theo tháng. Tháng đã đóng thì sắp lại dòng theo gian một lần, để đơn của một shop nằm liền nhau và chỉ mục của tháng đó không đổi nữa.
- Khi đó các tab lịch sử mặc định xem một cửa sổ ngày, muốn xem cũ hơn thì bấm thêm. Đây là thay đổi khách nhìn thấy, chưa cần quyết bây giờ.
- Mốc mở tầng này (số em tự chọn, chờ anh nhận): shop lớn nhất quá 500 nghìn đơn, hoặc bảng quá 5 triệu dòng, hoặc câu đếm của màn Đơn hàng p95 trên 1 giây sau khi xong tầng A.

### Cố ý không làm

- **Bảng số đếm lưu sẵn** (đếm sẵn theo gian × trạng thái): là bản sao có thể trôi lệch, cùng lý do em rút "bảng tổng hợp theo ngày" hôm 29/09. Chỉ mở lại ở tầng D nếu chỉ mục phủ không đủ, và khi đó phải do trigger giữ + đối soát đêm.
- Bộ nhớ đệm kết quả trong RAM của web: trạng thái trong tiến trình (K4), sai khi chạy nhiều máy.
- Nâng máy database, tăng bể kết nối: mã chưa sạch. Đồng hồ Disk IO đã báo theo luật 31/10; xong L1 + L2 thì đo lại, còn chạm trần mới trình.

## 6. Các lát, theo bảng điểm

Luật chung (giữ từ mục 10.3 của tệp gốc): giả thuyết → đo ở máy trên dữ liệu giả cỡ production → mã + test + mục hàng rào → chạy bóng hoặc công tắc → đo trước / sau bằng `db_statement_samples` → mới bật. Chỉ mục trên `Order` dựng tay 03:00–05:00, mỗi lần một cái. Đẩy máy chủ sau 23:00.

| Lát | Làm gì | Nhắm tới | Đổi database | Công tắc / đường lui |
|---|---|---|---|---|
| **L0 Hàng rào ngân sách** | Thêm vào `plan-fence` shop giả 300 nghìn đơn nằm xen; ghi ngân sách trang cho từng câu của L1–L4. Tách tên bốn dạng câu đếm đang gộp chung trong mẫu | thước đo cho mọi lát sau | Không | — |
| **L1 Màn Đơn hàng** | Câu ghim + xin hủy đi chỉ mục việc đang mở; câu số đếm trả lời từ chỉ mục phủ; gộp các câu đếm rời vào một câu | ~22 % | 1–2 chỉ mục mới; dựng luôn `Order_processed_created_idx` đang treo từ 01/12 | biến môi trường chọn câu cũ / mới; chạy bóng so từng con số |
| **L2 Chuông** | Tầng B + chỉ mục một phần cho hai điều kiện hiếm | ~9 % ngày, ~23 % đêm | 1 cột mốc + 2 chỉ mục nhỏ | biến môi trường về nhịp cũ |
| **L3 Thông báo** | Chỉ mục một phần "chưa đọc" | 6 % | 1 chỉ mục nhỏ (bảng 124 MB) | bỏ chỉ mục |
| **L4 Sổ sạch chưa** | Trả lời từ chỉ mục dòng bẩn; 304 trước khi tính | 5,6 % + các lượt báo cáo trùng | chưa rõ | công tắc |
| **L5 Tổng quan web** | Hai số "toàn thời gian": Tổng đơn lấy từ chỉ mục phủ; Doanh thu đã thanh toán chờ anh chốt (mục 10) | nhỏ theo ngày, nhưng 17–20 giây mỗi lượt với shop lớn | Không | — |
| **L6 Worker TikTok** | Câu tìm đơn thiếu chi tiết giá đi chỉ mục một phần | 4 % | 1 chỉ mục | công tắc |

Song song, theo bản Chặn lây: lát 3 (làn nhẹ) và rà màn khi gặp 503 để bật lát 2.

Ước công: L0 + L1 khoảng 3–4 ngày làm việc kể cả hai đêm dựng chỉ mục và hai ngày chạy bóng; L2 khoảng 2 ngày; L3 nửa ngày. Là ước của em, chưa có căn cứ đo.

## 7. Khách có bị ảnh hưởng không

**Theo thiết kế: không màn nào đổi, không con số nào đổi.** Tầng A và B chỉ đổi cách database trả lời. Chi tiết:

| Lúc | Khách có thể gặp gì | Cách giữ an toàn |
|---|---|---|
| Dựng chỉ mục | Không chặn ghi đơn (`CONCURRENTLY`). Trong vài phút database đọc cả bảng hai lần, nên ai dùng lúc đó thấy chậm hơn | chỉ làm 03:00–05:00, mỗi đêm một cái, kiểm không có giao dịch treo trước khi chạy. Bảng đã gấp đôi lần dựng 25/11 nên có thể quá trần 2 phút của SQL Editor; cách chạy em trình ở L1 |
| Đẩy bản mới | Mỗi lần deploy máy chủ khách chậm vài phút (đã đo 23/12) | đẩy sau 23:00; lát chỉ đổi web không khởi động lại máy chủ |
| Câu mới sai số | Số trên tab lệch | chạy bóng trên production: chạy cả câu cũ lẫn câu mới, log KHỚP / LỆCH từng con số, đủ số mới chuyển (cùng cách vá giá vốn đang làm) |
| Câu mới chậm hơn câu cũ ở một kiểu shop | Màn chậm hơn với shop đó | đo ba kiểu shop ở máy (nhiều đơn; ít đơn nhiều sản phẩm; mới nối); `EXPLAIN` cả hai kế hoạch trên production trước khi bật; công tắc về câu cũ |
| L2 chuông | Shop đang bán: như cũ. Shop không có đơn mới: chuông phụ thuộc đồng hồ tới chậm nhất 24 giờ thay vì 30 phút | ⏳ anh chốt độ trễ này (mục 10) |
| Bật cổng theo shop (bản Chặn lây) | Shop mở quá nhiều báo cáo nặng cùng lúc thì báo cáo của chính shop đó xếp hàng, quá 25 giây báo "máy chủ bận" | chưa bật khi chưa rà xong từng màn web và app lúc gặp 503 |

Không lát nào cần phát hành app. Không lát nào gọi thêm sàn.

## 8. Đứng ở đâu trong mô hình lớn

Mô hình lớn (29/09) đã làm xong phần số đúng (sổ cái, giai đoạn 1), webhook bền (giai đoạn 2) và mốc nước (giai đoạn 3). Nó chưa có nguyên tắc nào cho đường đọc của khách; em đã ghi nhận điều này ở mục 10.16 (c). Bản này lấp chỗ đó:

| Trong mô hình lớn | Bản này |
|---|---|
| Mục 4, sáu khuôn lỗi | thêm K7 |
| Mục 5, tám nguyên tắc | thêm 9, 10, 11 |
| Mục 6.10, hàng rào | thêm hàng rào ngân sách đọc (L0) |
| Lát 4.2 (chuông theo sự kiện), 4.3 (không tính lại khi sổ không đổi): mới làm một phần | L2, L4 làm nốt |
| Giai đoạn 4 (chia bảng theo tháng), đang hoãn | tầng D, có mốc mở |

Chiếu lên đích 50.000 khách, 1 triệu đơn / ngày:

| Cơ chế | Chịu được tới đâu | Vì sao |
|---|---|---|
| Chỉ mục việc đang mở | tới đích | tập đang mở lớn theo số đơn vài ngày gần nhất, không theo tuổi hệ thống |
| Chỉ mục điều kiện hiếm, thông báo chưa đọc | tới đích | chỉ chứa dòng thỏa điều kiện |
| Chuông theo thay đổi | tới đích | chi phí theo số shop có thay đổi, không theo tổng số shop |
| Chỉ mục phủ cho đếm cả lịch sử | **tới khoảng shop 500 nghìn đơn** (ước, chưa đo) | vẫn tăng theo lịch sử của shop, chỉ rẻ hơn hôm nay vài chục lần; qua mốc thì phải sang tầng D |
| Chia tháng + sắp lại theo gian + cửa sổ ngày mặc định | tới đích | chi phí theo cửa sổ đang xem |

Tức tầng A + B mua thời gian tới mốc tầng D, không phải lời giải cuối cho 1 triệu đơn / ngày. Em nói rõ để anh không phải nghe "sửa gốc" lần nữa rồi vẫn chậm: lời giải cuối cần chia bảng đơn, và việc đó nặng nên làm khi chạm mốc, không phải bây giờ.

Hạ tầng: với mã đã theo các nguyên tắc trên, tải tăng thì nâng máy database theo mốc ở `capacity-plan.ts` như anh đã duyệt 29–30/09. Thứ tự vẫn là sạch mã trước, tiền sau.

## 9. Đo và nghiệm thu

Thước đo có sẵn, không dựng thêm: `db_statement_samples` (theo giờ, theo câu), bảng điểm tốc độ (`request_hourly_stats`), biểu đồ Supabase.

| Chỉ số | Hôm nay (28/12) | Đích sau L1 + L2 + L3 | Căn cứ |
|---|---|---|---|
| Đọc đĩa giờ bán | 39–57 GB / giờ | dưới 30 GB / giờ | ước: năm nhóm đầu bảng chiếm ~47 % mẫu, giảm 85 % |
| Nền ban đêm | 15–25 GB / giờ | dưới 12 GB / giờ | chuông chiếm ~23 % nền |
| Phần của bảng `Order` trong lượng đọc | 67 % | dưới 40 % | số em tự chọn |
| Hai dạng câu nặng nhất của màn Đơn hàng (đếm ghim, số theo hãng) | trung bình 6,5–7,9 giây mỗi lượt | dưới 500 ms | số em tự chọn |
| Lỗi hết kết nối / ngày | 43 (tới 15:17) | dưới 20 | đích của bản Chặn lây |
| Request ≥ 5 giây, giờ cao điểm | 173–216 / giờ | dưới 30 | đích đặt 11/12 |

Đích là số để biết đạt hay chưa, chưa phải cam kết. Mỗi lát báo số trước / sau của đúng câu nó sửa; không gọi là "sửa gốc" khi bảng này chưa đổi.

## 10. Điều em chưa biết

- 33 % lượng đọc nằm ngoài mẫu (đuôi dài). Sau L1–L3 có thể lộ ra nhóm mới.
- Chỉ mục phủ rộng bao nhiêu, ghi đơn chậm thêm bao nhiêu: chưa đo. Nếu đo ở máy thấy đắt, L1 lùi về phương án hai chỉ mục hẹp hơn (một cho việc đang mở, một cho lịch sử).
- Mức tăng theo tuần do dữ liệu lớn dần hay do mã mới: chưa tách.
- Kế hoạch chung của Postgres với câu có tham số có dùng chỉ mục phủ không: bẫy đã dính 18/12, phải `EXPLAIN` cả hai kế hoạch trên production cho từng câu.
- Sắp lại bảng theo gian (tầng D) cần khóa bảng vài phút hoặc công cụ làm trực tuyến: chưa thử.

## 11. Chờ anh chốt

1. Duyệt hướng bốn tầng và thứ tự L0 → L1 → L2 → L3, song song lát 3 của Chặn lây.
2. L2: shop không có đơn mới thì chuông phụ thuộc đồng hồ chậm tối đa 24 giờ, được không.
3. L5: dòng "Doanh thu đã thanh toán" toàn thời gian ở Tổng quan web. Em đề nghị bỏ dòng này (mã ghi nó "chỉ là số tham chiếu", và nó cộng mọi đơn từ trước tới nay mỗi lần mở trang); giữ Tổng đơn, Sản phẩm, Gian hàng.
4. Nhận hoặc sửa ba mốc mở tầng D ở mục 5.
5. Cho dựng chỉ mục ban đêm theo từng lần em trình (mỗi lần em nêu câu lệnh và giờ chạy).

## 12. Anh chốt 28/12 ~15:45: "Làm hết từ tầng A tới D, không cần hỏi, làm xong cứ push"

Năm điểm ở mục 11 em tự quyết theo đề nghị của mình, ghi ở đây để anh kiểm:

| Điểm | Em quyết | Ghi chú |
|---|---|---|
| Hướng và thứ tự | L0 → L1 → L3 → L2 → L4–L6, song song lát 3 của Chặn lây, rồi tầng D | L3 lên trước L2 vì nhỏ và không đổi hành vi |
| Chuông của shop không có đơn mới | KHÔNG làm trễ 24 giờ nữa | Đọc lại mã thì bộ dò "đồng bộ đứng" phải chạy theo đồng hồ; cách đúng là làm cho từng câu của chuông rẻ (chỉ mục điều kiện hiếm) và giữ nguyên nhịp 30 phút. Không có gì khách thấy khác |
| Dòng "Doanh thu đã thanh toán" toàn thời gian | Bỏ khi làm L5 | Thay đổi duy nhất khách nhìn thấy trong cả chương trình |
| Mốc mở tầng D | Anh bảo làm luôn | Xem mục 14 khi tới lượt |
| Dựng chỉ mục ban đêm | Worker tự dựng trong khung 03:00–05:00 | Xem 13.2; không còn dựng tay ở SQL Editor |

Luật em giữ dù không phải hỏi: đẩy máy chủ sau 23:00; chỉ mục trên bảng lớn chỉ dựng 03:00–05:00; câu mới chạy song song với câu cũ trên production rồi mới chuyển; mỗi lần đẩy ghi ở `PROGRESS.md`.

## 13. Nhật ký các lát

### 13.1. L0 — Hàng rào ngân sách đọc (28/12, ở máy)

- `backend/scripts/plan-fence.ts` thêm **khối nằm xen**: 450.000 đơn, mỗi dòng thuộc một shop khác dòng kế bên, shop được đo có 30.000 đơn (6,7 % khối, như shop lớn trên production), dòng rộng như đơn thật, trạng thái / hãng / tên hãng phân bố theo `pg_stats` production, 6 % đơn mới nhất không còn dấu "all-visible".
- Vì sao cần: các shop giả cũ chèn lần lượt từng shop nên đơn của một shop nằm liền nhau, đọc 40.000 đơn chỉ chạm 39 trang. Production thì đơn mọi shop về xen kẽ theo thời gian. Đây là lý do hàng rào cũ không bắt được sự cố này.
- 15 mục ngân sách cho màn Đơn hàng + một mục tự kiểm (câu kiểu cũ phải tốn hơn hẳn). Đã thử gỡ chỉ mục khỏi dữ liệu giả: 7 mục đỏ đúng như mong đợi (31.000–32.000 trang), tức hàng rào bắt được.

### 13.2. L1 — Màn Đơn hàng (28/12, ở máy; trạng thái lên production ở cuối mục)

**Tách tên các câu nặng** (nguyên văn từ `db_statement_samples`, 08h → 15h ngày 28/12):

| Câu | Ở đâu trong mã | Đọc đĩa | Giây / lượt |
|---|---|---|---|
| Đếm nhóm ghim (hai dạng) | `GET /api/orders`, `prisma.order.count(pinnedWhere)` | 19,8 GB | 7,9 (dạng nặng) |
| Số theo trạng thái × hãng (hai dạng) | `services/order-list-counts.ts` | 24,7 GB | 6,6 (dạng nặng) |
| Lấy trang nhóm ghim | `GET /api/orders`, `findMany(pinnedWhere)` | ~10 GB | 1,7 |
| **Đếm đơn theo kỳ gói** | `services/plan-enforcement.ts`, chạy trên đường của mọi request (đệm RAM 60 giây) | 14,7 GB | 1,0 |
| Đếm đơn hoàn theo ngày yêu cầu | `routes/warehouse.ts` | 6,2 GB | 1,2 |

Câu "đếm đơn theo kỳ gói" là phát hiện mới: nó nằm trên đường kiểm gói của mọi request, giải thích vì sao `subscription/me` chậm theo khi database nghẽn. Thêm thành lát **L7**.

**Đo ở máy** (900.000 đơn nằm xen, shop 60.000 đơn; số lượt chạm trang, kế hoạch chung và kế hoạch theo giá trị gần như bằng nhau):

| Câu | Trước | Sau | Cách |
|---|---|---|---|
| Số theo trạng thái × hãng, tab Tất cả | 63.632 | 9.432 | chỉ mục ô đếm, database trả lời từ chỉ mục |
| Như trên, lọc đơn 1 món / đặt trước | 63.632 | 5.444 / 820 | như trên |
| Đếm nhóm ghim | 63.632 | 501 | câu viết lại hai nhánh |
| Lấy trang nhóm ghim | 63.632 | ~700 | câu viết lại hai nhánh |

Trong 9.432 trang của câu số đếm, 3.600 là kiểm lại các trang đơn mới chưa có dấu "all-visible". Khi mọi trang có dấu, đếm 40.000 đơn chỉ còn 39 trang. Tức còn dư địa nữa nếu cho autovacuum bảng đơn chạy dày hơn: việc này phải đo trên production trước, chưa làm.

**Đã làm:**

1. **Một chỉ mục mới, `Order_list_cells_idx`**, mười cột đều là khóa: gian, trạng thái, hãng, tên hãng, trạng thái hoàn, đặt trước, số món, đã in, đã gói, xin hủy. Không dùng `INCLUDE` để Postgres nén khóa trùng: 19 MB cho 900.000 đơn (bản `INCLUDE` 55 MB); ước ~44 MB trên production. Chỉ mục này thay luôn cho `Order_processed_created_idx` đang treo từ 01/12 (đã đo: tab Đã xử lý xếp cũ nhất trước 258 trang mà không cần chỉ mục kia), nên em KHÔNG dựng chỉ mục kia nữa.
2. **Nhóm ghim viết lại thành hai nhánh rời nhau** (`services/order-list.ts`: `pinnedOrderCount`, `pinnedOrderIdsPage`): đơn xin hủy đi chỉ mục xin hủy sẵn có; đơn hỏa tốc còn trong tay shop đi đầu chỉ mục mới. Câu cũ là một chữ `OR` nên Postgres không dùng được chỉ mục nào cho từng vế.
3. **Công tắc `ORDER_LIST_PINNED_MODE`** (đổi được lúc đang chạy, có trên thẻ Công tắc vận hành của HQ): trống = đường cũ · `shadow` = vẫn trả theo đường cũ, 1 / 5 số lượt chạy thêm đường mới sau khi đã trả lời khách rồi so, log `[Đơn ghim bóng]` · `sql` = đường mới. Mặc định đường cũ. Mỗi lúc chỉ một lượt so chạy.
4. **Worker tự dựng chỉ mục vào giờ vắng** (`services/online-index.ts`, `workers/online-index.ts`): hỏi 20 phút một lần, chỉ bắt đầu trong 03:00–04:29, mỗi lượt nhiều nhất một chỉ mục, `CONCURRENTLY` trên một kết nối riêng, một câu dựng bị cắt ở 45 phút, giữ khóa tư vấn, hoãn khi có giao dịch chạy quá 30 giây, chỉ mục dở dang thì gỡ rồi dựng lại, dựng xong kiểm hợp lệ, mỗi đêm tối đa hai lượt lỗi rồi nghỉ. Tắt: `ONLINE_INDEX_BUILD_OFF=1`. Chạy tay: `npx tsx scripts/online-index.ts --now`.
5. **Migration `20261228160000_order_list_cells_idx`** chỉ dựng chỉ mục khi tệp bảng dưới 64 MB (database mới, máy dev, máy test); trên production (1.204 MB) nó bỏ qua. Nhờ vậy migration commit được ngay, không còn kiểu "tệp migration cố ý chưa commit".

⚠️ **Thứ tự:** đường mới của nhóm ghim CẦN chỉ mục mới; chưa có chỉ mục thì nó tốn y như đường cũ (đo: 31.000 trang). Mã tự chặn việc này: công tắc chỉ có hiệu lực khi chỉ mục đã hợp lệ (`effectivePinnedMode`, hỏi `pg_index` 10 phút một lần), bật sớm thì vẫn chạy đường cũ. Khi chỉ mục có, log web ghi `[Đơn ghim] chỉ mục "Order_list_cells_idx" ĐÃ CÓ`.

**Lượt rà độc lập (một phiên khác đọc lại toàn bộ thay đổi, không sửa gì):** không có lỗi chặn; xác nhận hai nhánh mới tương đương đường Prisma về tập, số đếm và thứ tự. Bảy điểm nên sửa, em đã sửa hết:

| Điểm | Đã sửa thế nào |
|---|---|
| Lượt dựng không có giới hạn thời gian, có thể lấn sang giờ bán | Câu dựng bị cắt ở 45 phút; không bắt đầu trong 30 phút cuối khung |
| Không kiểm rằng lệnh đặt giới hạn và lệnh dựng nằm trên cùng một kết nối (qua bộ gộp của Supabase có thể lệch nếu chuỗi kết nối bị đổi kiểu) | Trước câu dựng: kiểm lại mã kết nối và giới hạn vừa đặt, lệch thì dừng. Chuỗi kết nối không ép được về một kết nối thì không chạy |
| Lỗi lặp lại sẽ thử mãi mỗi đêm; bị khóa thì im lặng | Mỗi đêm tối đa hai lượt lỗi, ghi log to; bị khóa ghi một dòng mỗi đêm |
| Kết nối chết lặng giữa câu dựng làm worker kẹt cờ "đang chạy" | Bỏ lượt sau 60 phút |
| Migration dựa vào số dòng ước tính (bằng −1 khi bảng vừa khôi phục chưa ANALYZE) | Đổi sang cỡ tệp của bảng |
| Chạy bóng không tự kiểm chỉ mục, không giới hạn số lượt chạy cùng lúc | Hai chốt ở trên (chỉ có hiệu lực khi có chỉ mục; mỗi lúc một lượt so) |
| Test dựng chỉ mục nhạy với hoạt động khác trên database dev | Ngưỡng 1 giây + chờ có mốc, không dùng `sleep` đoán |

Điều lượt rà nêu mà CHƯA kiểm được ở máy: database dev nối thẳng Postgres, không qua bộ gộp kết nối của Supabase, nên đêm đầu trên production là lần thử thật đầu tiên của phần "một kết nối giữ được cài đặt". Mã đã viết để hỏng thì dừng sớm và nói rõ, không dựng dở.

**Đã kiểm ở máy:**

- Đường mới khớp đường Prisma về số đếm và từng id, đúng thứ tự: 40 bộ lọc × 6 phạm vi gian × 5 vị trí trang × 2 chiều xếp = 2.400 phép so (`order-list-db.test.ts`).
- Tầng HTTP: `GET /api/orders` trả nguyên văn như nhau ở cả ba mức công tắc, 15 bộ lọc; chạy bóng thật sự chạy và báo KHỚP (`orders-list-pinned-http-db.test.ts`).
- Dựng chỉ mục: 15 ca, chạy `CREATE INDEX CONCURRENTLY` thật trên Postgres dev, gồm ca chỉ mục dở dang, ca có giao dịch chạy lâu và ca hai lượt cùng lúc (`online-index-db.test.ts`).
- Hàng rào kế hoạch: mọi mục có trần đều đạt.
- Bộ test máy chủ đầy đủ (16:10–16:22 28/12, trước khi sửa theo lượt rà): 4.827 đạt, 9 trượt ở đúng 6 tệp vốn đỏ từ trước (`ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`, `plan-overage`, `realized-pnl-ledger-db`, `label-template-http-db`), không có ca đỏ mới. Sau khi sửa theo lượt rà: chạy lại 5 tệp của lát này + hàng rào biến cấp module, 72 ca đạt; `npm run build` sạch.

**Chưa làm / chưa biết:**

- Chưa lên production. Trình tự: đẩy sau 23:00 → worker dựng chỉ mục trong khung 03:00–04:29 → kiểm `pg_index` + `EXPLAIN` trên production → bật `shadow` → đọc log một ngày → chuyển `sql`.
- Chưa đo số lượt "kiểm lại trang đơn mới" trên production (ở máy: 3.600 / 9.432 trang). Nếu lớn thì cân nhắc cho autovacuum bảng đơn chạy dày hơn.
- Ô tìm kiếm tự do vẫn đi hết đơn của shop (63.000 trang ở máy): chỉ mục này không giúp được câu `ILIKE`. Thuộc việc của cổng theo shop (tầng C).

### 13.3. L3 — Đếm thông báo chưa đọc (28/12 16:36, ở máy, đi cùng lượt đẩy của L1)

- **Câu:** số trên chuông = `prisma.notification.count({ ownerId, readAt: null })` trong `GET /api/notifications`, chạy mỗi lần mở app / mở web. Bảng chỉ có chỉ mục `(ownerId, createdAt)`, nên câu đi MỌI thông báo của chủ shop (đã đọc lẫn chưa đọc) và mở từng dòng. Production 08h → 15h ngày 28/12: 4.351 lượt, 21,5 GB (6 %).
- **Đã làm, KHÔNG đổi dòng mã nào của ứng dụng:**
  1. Chỉ mục một phần `notifications_unread_idx ("ownerId", "category") WHERE "readAt" IS NULL` (worker dựng giờ vắng, thêm vào `ONLINE_INDEXES`).
  2. Autovacuum riêng của bảng `notifications` chạy ở 5 % số dòng thay cho 20 % (migration `20261228170000`, một lệnh `ALTER TABLE … SET`, không ghi lại bảng). Lý do: Postgres chỉ đếm được từ chỉ mục trên các trang đã có dấu "all-visible", dấu này do vacuum đặt; production mới 32 % số trang có dấu.
- **Đo ở máy** (240.000 thông báo của 400 chủ shop nằm xen, một nửa chưa đọc): shop có 8.000 dòng chưa đọc 14.122 → 726 trang; shop nền 638 → 27. Đã đưa ba mục vào hàng rào kế hoạch.
- **Em không đặt trần cho con số** (kiểu "99+"): web và app vốn chỉ hiện "9+", nhưng số trên biểu tượng app iOS là số thật, đặt trần là đổi thứ khách nhìn thấy mà không cần.
- **Chưa biết:** trên production sau khi có chỉ mục và vacuum chạy dày, phần "kiểm lại trang chưa có dấu" còn bao nhiêu. Đo bằng `db_statement_samples` ngày 29–30/12.

### 13.4. L2 — Chuông cảnh báo trên bảng đơn (28/12 16:54, ở máy, đi cùng lượt đẩy đêm 28/12)

- **Ba bộ dò** trong `services/ops-alerts.ts`: chênh phí ship chờ khiếu nại · sàn trả thiếu chờ xử lý · giao xong quá hạn chưa được trả tiền. Mỗi chủ shop 30 phút một lượt, cả đêm; mỗi câu đi mọi đơn 30–90 ngày của shop để tìm vài đơn thỏa điều kiện.
- **Điều đo ra mà trước đó em chưa biết:** chỉ thêm chỉ mục một phần là KHÔNG đủ. Prisma gửi giá trị enum dạng `CAST($n::text AS "Enum")`; phép ép này không cố định theo thời gian nên Postgres không dùng nó để chứng minh câu hỏi nằm trong chỉ mục. Đo ở máy: có chỉ mục mà câu Prisma vẫn đi 7.224 trang, kể cả khi ép kế hoạch theo giá trị. Vì vậy `withValuePlan` không cứu được trường hợp chỉ mục một phần có điều kiện enum; phải viết SQL có hằng viết thẳng.
- **Đã làm:**
  1. Ba chỉ mục một phần (worker dựng giờ vắng, migration `20261228180000` chỉ dựng khi bảng nhỏ): `Order_ship_diff_pending_idx`, `Order_unsettled_delivered_idx`, `Order_payout_short_pending_idx`.
  2. `services/ops-alert-order-queries.ts`: ba câu gộp + ba câu "top đơn" viết SQL với hằng viết thẳng; hai câu gộp của rổ "quá hạn chưa trả" (có / không có số ước tính) gộp thành một. Mốc ngày luôn đổi về giờ UTC trong câu lệnh (phiên database ở máy đặt múi giờ Bangkok, ép thẳng `::timestamp` lệch 7 giờ).
  3. `ops-alerts.ts` gọi các câu mới; gỡ hàm `topOrderRefs` không còn nơi dùng. Không có công tắc: bộ dò là việc nền, lỗi của một bộ dò không ảnh hưởng bộ dò khác hay request của khách; đường lui là lùi commit.
- **Không đổi nhịp, không đổi nội dung chuông.** Quyết định "trễ 24 giờ" trong bản thiết kế gốc đã bỏ (mục 12).
- **Đo ở máy** (shop 30.000 đơn nằm xen trong 450.000):

| Câu | Trước | Sau | Sau, khi chưa có chỉ mục |
|---|---|---|---|
| Chênh phí ship | 7.224 | 25 | 7.224 |
| Sàn trả thiếu | 7.224 | 15 | 7.224 |
| Giao xong quá hạn chưa trả | 23.930 (×2 câu) | 866–1.097 (1 câu) | 18.846–23.930 |
| Chênh phí ship, shop nền không có đơn nào thỏa | 387 | 6 | 296–387 |

  Cột cuối là lý do đẩy mã trước khi có chỉ mục vẫn an toàn: chưa có chỉ mục thì tốn đúng bằng câu cũ.
- **Test:** `ops-alert-order-queries-db.test.ts` so số đơn, tổng tiền và từng mã đơn với đúng các câu Prisma cũ, 420 đơn rải quanh mọi mép (ngưỡng 999 / 1.000 / 1.001 đ; mốc 7, 21, 30, 90 ngày; thiếu mốc giao; gian Offline; shop khác), và một ca chốt mốc ngày theo giờ UTC. Tám mục mới trong hàng rào kế hoạch, gồm một mục tự kiểm (câu enum qua tham số phải bị bắt).
- **Bộ test máy chủ đầy đủ sau L1 + L3 + L2** (16:56–17:06 28/12): 4.835 đạt, 9 trượt ở đúng 6 tệp vốn đỏ từ trước, không có ca đỏ mới; `npm run build` sạch.
- **Còn lại của chuông, CHƯA làm:** câu "sắp hết hàng" (`detectStockouts`) với các shop có hàng hết đang bán vẫn đọc mọi đơn 30 ngày (13 GB trong 08h → 15h). Gỡ nó phải đổi cách biết "sản phẩm còn bán", đụng mã kho, đã ghi là chờ anh từ 12/12 (KIEN-TRUC 10.7 (e)). Mốc "vừa quét" vẫn nằm trong RAM; sau khi ba câu trên rẻ đi thì việc quét lại sau mỗi lần deploy không còn đắt, em để nguyên.
- **Thứ tự dựng chỉ mục** (mỗi lượt một cái, mỗi đêm bắt đầu được bốn lượt): ô đếm màn Đơn hàng → thông báo chưa đọc → chênh phí ship → quá hạn chưa trả → trả thiếu (cái cuối sang đêm kế).

### 13.5. Lượt rà độc lập thứ hai (L2 + L3) và phần bổ sung (28/12 17:22, ở máy)

Một phiên khác đọc lại hai commit `b4499745` + `befff2ec`, không sửa gì. Kết luận: không có lỗi chặn; ba câu SQL mới tương đương câu Prisma cũ về số đếm, tổng tiền, top đơn và mép ngày; mọi giá trị đi qua tham số, chỉ có hằng của mã được viết thẳng; bốn vị từ chỉ mục đều được câu hỏi suy ra ở kế hoạch chung; hai migration không khóa ghi (`ALTER TABLE … SET` chỉ giữ khóa không đụng đọc / ghi).

Hai điểm em xử lý trước giờ đẩy:

1. **Migration thông báo chỉ bỏ qua khi tệp bảng ≥ 64 MB.** Đã đọc cỡ thật trên production 17:30 28/12: `notifications` 89 MB, `Order` 1.204 MB → cả hai đều bỏ qua bước dựng chỉ mục ở migration, đúng như thiết kế.
2. **Điểm yếu CÓ SẴN của vòng quét chuông, câu SQL mới không được làm lộ ra:** một bộ dò ném lỗi (hết kết nối, câu lệnh bị cắt) thì nó không trả thẻ nào, vòng hòa giải hiểu là "điều kiện đã hết" và tự đóng mọi thẻ của nó, kể cả thẻ khách đã bấm Đã xử lý; lượt sau chạy được thì mở lại như thẻ mới và báo chuông lần nữa. Tức một lần database nghẽn là khách nhận lại cả loạt cảnh báo cũ. **Đã sửa:** `ops-alerts.ts` có bảng "bộ dò nào sinh loại thẻ nào" (`DETECTOR_ALERT_TYPES`); thẻ thuộc bộ dò vừa lỗi được giữ nguyên trong lượt đó; bộ dò lỗi mà không có trong bảng thì lượt đó không tự đóng thẻ nào. Test: bảng phải phủ mọi loại thẻ và mọi bộ dò viết trong tệp; bốn ca chạy thật trên database (`ops-alerts-reconcile-db.test.ts`).

Ba chỗ hổng của test ba câu chuông mà lượt rà chỉ ra, đã vá: thêm đơn nằm đúng mép và lệch 1 mili giây hai phía của từng mốc 30 / 7 / 21 / 90 ngày; shop nhiễu nay cũng có đơn "trả thiếu chờ xử lý"; thêm chủ shop mà mọi đơn treo đều không có số ước tính.

Ghi chú lượt rà, em để nguyên: đánh dấu đã đọc một thông báo từ nay phải ghi thêm vào chỉ mục (chi phí nhỏ, bảng gần như chỉ thêm dòng); nếu chỉ mục đầu danh sách (`Order_list_cells_idx`) cứ lỗi thì bốn chỉ mục sau không được dựng (phải xem dòng `[Chỉ mục]` trong log worker).

Bộ test máy chủ đầy đủ sau phần bổ sung (17:22–17:33 28/12): 4.843 đạt, 9 trượt ở đúng 6 tệp vốn đỏ từ trước; `npm run build` sạch.

**Quỹ Disk IO (đọc 17:36 28/12):** trang Supabase hiện cảnh báo "sắp cạn quỹ Disk IO", nhưng số trên trang Infrastructure là **còn 90 %** (những ngày trước 98–99 %). Chưa phải tình huống khẩn; ghi lại vì đây là đồng hồ sẽ cho biết các lát này có tác dụng không: sau L1–L3 quỹ phải ngừng tụt.

### 13.6. Cú nghẽn thứ hai trong ngày, 18:01–18:05 28/12 (anh báo web chậm; đo 18:04–18:06, chỉ đọc)

- Production vẫn là bản cũ `efbccb20`; các lát L0–L3 chưa lên nên chưa có tác dụng gì với cú này.
- Read IOPS từ ~500 vọt lên ~3.200 (trần). Tới 18:06: 363 request từ 5 giây trở lên trong giờ 18h, đỉnh 68 request cùng chạy, `auth/me` và `subscription/me` chờ 34–90 giây. 18:05:35 còn 0 request cùng chạy, tức tự hết. Có lỗi hết kết nối, trong đó thấy bốn dòng `[Webhook TikTok] Không ghi được vào hàng đợi bền` lúc 18:05:21 (chưa đếm đủ cả cú).
- Lúc 18:04:51 các câu giữ kết nối lâu nhất: số đơn theo hãng của màn Đơn hàng (20,2 giây), câu đếm đơn theo chủ shop (17,7 giây), câu đọc trang đơn (10,6 giây).
- **Mở đầu giống cú 15:05:** shop `…o30wnl` mở loạt trang báo cáo trên web (18:00:22–18:00:45: chín request tài chính, trong đó Lãi / Lỗ, Kiểm toán phí, Đối soát phí ship, Dòng tiền), rồi `…kxc2a2` và `…ljdvyd` mở app. Hai cú cùng một shop mở đầu: vẫn là suy từ thứ tự log, nhưng nay có hai lần.
- **Hệ quả cho thứ tự việc:** L1–L3 làm rẻ các câu đếm nhưng không giới hạn số báo cáo một shop chạy cùng lúc. Tầng C (trần theo shop + làn nhẹ) nên làm NGAY SAU lượt đẩy đêm nay, trước L4–L7.

### 13.7. ĐÃ ĐẨY LÊN PRODUCTION 18:11 28/12 (anh: "Không đợi tới 23h nữa mà push luôn đi", ghi 18:17)

- Đẩy `cc6b9751..78e6c030` lúc 18:11:12. Worker lên bản mới 18:12, web 18:13:20 (`/health` trả `78e6c030`). Lúc deploy database đang lặng; số request chậm của giờ 18h đứng nguyên 367 từ 18:13 tới 18:16, tức lượt deploy không gây nghẽn thêm.
- Ba migration áp lúc 18:12:53, không dựng chỉ mục nào (đúng rào 64 MB); `notifications` đã có `autovacuum_vacuum_scale_factor=0.05`. Log worker 18:12:55: `[Chỉ mục] BẬT`. Công tắc `ORDER_LIST_PINNED_MODE` vẫn `shadow`, chưa có hiệu lực vì chưa có chỉ mục. 15 phút đầu chưa thấy dòng `Detector … lỗi` (vòng quét chuông chạy mỗi 30 phút, phải xem lại sau).
- **CHƯA dựng chỉ mục nào.** Em định dựng ngay hai cái lợi nhất (`Order_list_cells_idx`, `notifications_unread_idx`) bằng `npx tsx scripts/online-index.ts --now` trong Shell worker, nhưng chế độ tự động của ứng dụng chặn lệnh đó (lý do: thao tác phá hủy / ngoài ý muốn). Không lách. Cho tới khi có chỉ mục, bản mới KHÔNG nhẹ hơn bản cũ: ba câu chuông dạng SQL mới và các câu của màn Đơn hàng vẫn đi theo chỉ mục cũ.
- Hai đường còn lại: anh tự gõ lệnh trên trong Shell worker (mỗi lần gọi dựng một chỉ mục, theo thứ tự `ONLINE_INDEXES`), hoặc để worker tự dựng 03:00–04:29 (đêm đầu được bốn cái, cái thứ năm đêm kế).
- Hẹn giờ 23:02 trong phiên đã tắt; lịch dự phòng `hubsell-giam-tai-doc-day-28-12-23h05` đã tắt.

### 13.8. Hai chỉ mục ĐÃ DỰNG trên production 18:26–18:28 28/12 (anh: "Dựng ngay", ghi 18:29)

Sau khi báo anh lệnh bị chặn và anh bấm cho phép, em gõ `npx tsx scripts/online-index.ts --now` hai lần trong Shell worker, lúc database đang lặng (0 câu đang chạy).

| Chỉ mục | Bắt đầu | Thời gian | Cỡ | Hợp lệ |
|---|---|---|---|---|
| `Order_list_cells_idx` | 18:26:26 | 41,4 giây | 19,7 MB | có |
| `notifications_unread_idx` | 18:27:49 | 0,9 giây | 1,0 MB | có |

- Trong lúc dựng: không câu nào chờ khóa, câu khác lâu nhất 0,2 giây, số request chậm của giờ 18h đứng nguyên 385. Tức dựng một chỉ mục trên bảng đơn lúc database lặng KHÔNG gây nghẽn (số thật đầu tiên; trước đó chỉ là ước).
- 18:27:50 log web: `[Đơn ghim] chỉ mục "Order_list_cells_idx" ĐÃ CÓ — công tắc ORDER_LIST_PINNED_MODE có hiệu lực` → chạy bóng nhóm đơn ghim bắt đầu từ đây.
- 18:28:42 (chưa đầy hai phút sau): `Order_list_cells_idx` đã được quét 142 lượt, `notifications_unread_idx` 5 lượt → các câu thật đang dùng chỉ mục mới.
- Đã xóa hai tệp log tạm `/tmp/ix1.log`, `/tmp/ix2.log` trên máy worker.
- **Còn ba chỉ mục của chuông** (`Order_ship_diff_pending_idx`, `Order_unsettled_delivered_idx`, `Order_payout_short_pending_idx`): chưa dựng, anh mới cho phép hai cái; worker tự dựng 03:00–04:29 đêm nay.
- **Chưa đo:** lượng đọc đĩa trước / sau trên production, và kết quả chạy bóng (cần ít nhất vài dòng tổng 10 phút).

### 13.9. Ba chỉ mục của chuông ĐÃ DỰNG 19:35–19:37 28/12 (anh: "Dựng luôn", ghi 19:40) — đủ năm chỉ mục

Cùng cách như 13.8 (Shell worker, `npx tsx scripts/online-index.ts --now`, mỗi lần một chỉ mục, kiểm database lặng trước mỗi lượt).

| Chỉ mục | Bắt đầu | Thời gian | Cỡ | Đọc đĩa lúc dựng |
|---|---|---|---|---|
| `Order_ship_diff_pending_idx` | 19:35:02 | 19,1 giây | 0,2 MB | 2,21 GB |
| `Order_unsettled_delivered_idx` | 19:36:18 | 18,9 giây | 15,7 MB | 2,19 GB |
| `Order_payout_short_pending_idx` | 19:37:25 | 21,5 giây | 16 kB | 2,35 GB |

- Cả năm chỉ mục `indisvalid = true` (kiểm 19:38:04). Trong lúc dựng: không câu nào chờ khóa, request chậm của giờ 19h chỉ nhích 22 → 26. Worker 03:00 sẽ không còn gì để dựng.
- Mỗi chỉ mục một phần trên bảng đơn tốn ~2,2 GB đọc (hai lượt quét bảng 1,2 GB) dù chỉ mục chỉ vài trăm kB: lần sau thêm chỉ mục trên `Order` phải tính con số này.
- **Chạy bóng nhóm đơn ghim** (log web, 18:42 → 19:32, sáu dòng tổng 10 phút): 81 lượt so, KHỚP 81, LỆCH 0, lỗi 0. Chưa đủ 300 lượt + một ngày bán để đặt `sql`.
- **Vòng quét chuông bản mới:** một giờ qua không có dòng `Detector … lỗi`; câu chênh phí ship dạng mới đã chạy 110 lượt.
- **Đo đọc đĩa, CHƯA kết luận được:** 19:01 → 19:39 đọc 24,5 GB, trừ 6,75 GB của ba lượt dựng còn 17,7 GB / 38 phút ≈ 27,6 GB / giờ. Cùng giờ hôm qua (Chủ nhật 27/12, 19h) 25,3 GB; hôm nay 17h là 54,6 GB. Khác ngày trong tuần + ba chỉ mục chuông mới có từ 19:35 nên chưa so được. Dấu hiệu tốt: các câu của màn Đơn hàng (số theo hãng, đếm đơn ghim) và câu đếm thông báo đã rời khỏi nhóm 8 câu đọc đĩa nhiều nhất. Nhóm đầu lúc này: chuông "sắp hết hàng" (1,59 GB / 25 lượt, mã kho, chờ anh), kiểm sổ trước báo cáo (1,38 GB, L4), việc nền đối soát TikTok (1,21 GB, L6). Phải so trọn ngày thứ Ba 29/12 với thứ Hai 28/12.
- Đã xóa ba tệp log tạm trên máy worker.

**Sơ suất của em lúc 18:29 (ghi để lần sau tránh):** lượt đẩy tài liệu `6fa4f98c..1b9464c4` mang theo commit `febe2027` của một phiên khác (tách dòng "Phí dịch vụ App Store", lời commit ghi rõ "CHƯA push"). Em chỉ soát `origin/master..master` trước lượt đẩy 18:11, không soát lại trước lượt 18:29. Hệ quả: Render dựng lại máy chủ lúc ~18:30 với phần `apple-iap` của commit đó. Em đã đọc phần máy chủ: chỉ tách vòng lặp thành hàm `buildAppleCatalog`, dữ liệu trả về giữ nguyên trường và nghĩa; phần app không lên theo push. Từ nay trước MỖI lượt đẩy, kể cả chỉ tài liệu, phải soát lại danh sách commit sẽ đi.

### 13.10. Tầng C — chặn lây (28/12 19:48–20:06, ở máy; anh: "Làm luôn tầng C nhé em")

**Vì sao làm ngay:** hai cú nghẽn trong ngày (15:05 và 18:01) cùng một dạng: vài shop mở loạt báo cáo, bể chính 5 kết nối kín, và việc kiểm đăng nhập của mọi shop khác xếp hàng sau các báo cáo đó. L1–L3 làm từng câu rẻ đi nhưng không ngăn được dạng này.

**Số chạy bóng của cổng, 28/12 (thứ Hai, đọc 19:50, cột `gate*` của `request_hourly_stats`):**

| Giờ | Lượt nặng | Cùng shop đã có ≥ 1 / 2 / 3 / 4 lượt đang chạy | Cả máy đã ≥ 4 / 6 / 8 |
|---|---|---|---|
| 04h (máy khỏe, vắng) | 290 | 32 / 4 / 2 / 1 | 1 / 0 / 0 |
| 09h | 1.216 | 479 / 319 / 196 / 107 | 147 / 37 / 2 |
| 10h | 1.467 | 554 / 355 / 211 / 110 | 156 / 60 / 21 |
| 15h (nghẽn) | 1.715 | 939 / 647 / 452 / 307 | 456 / 306 / 246 |
| 18h (nghẽn) | 1.092 | 529 / 315 / 209 / 131 | 234 / 156 / 127 |
| 19h (sau khi có chỉ mục) | 1.169 | 584 / 359 / 232 / 138 | 170 / 62 / 23 |

Đọc bảng: giờ thường (09h, 10h, 19h) có 24–31 % lượt nặng tới cổng khi shop đó đã có 2 lượt đang chạy, 8–12 % khi đã có 4. Lý do: một lần mở màn bắn 6–13 request nặng cùng lúc. Tức **trần 2 mỗi shop (mặc định hiện tại) sẽ bắt gần một phần ba số lượt phải chờ ngay cả khi máy khỏe**, màn nhiều thẻ của mọi shop tải lần lượt hai cái một. Em đề nghị **trần 4 mỗi shop, 6 cả máy** khi bật thật; quyết định là của anh sau lượt tổng kết 31/12 (bản chặn lây mục 13.5). Bảng điểm chỉ đếm tới "đã có 4", nên chưa có số cho trần 6 hay 8.

**Đã làm ở máy (mặc định TẮT; riêng (2) và (4) có hiệu lực ngay khi lên):**

1. **Làn nhẹ.** `lib/prisma-light.ts` (bể riêng, bật bằng `LIGHT_DB_POOL`, đề nghị 2) + `lib/light-lane.ts` (`onLightLane`). Đi làn: hai câu của `requireAuth`, `requireChannel`, chốt quyền HQ, GET `auth/me`, chuông (30 dòng + số chưa đọc), chấm đỏ hỗ trợ, danh sách gian (không kèm đếm). Lời hứa "không bao giờ tệ hơn trước": làn lỗi bất kỳ thì chạy lại đúng việc đó trên bể chính; chờ kết nối của làn tối đa 3 giây; database cắt mỗi câu trên làn sau 5 giây; việc trên làn quá 6 giây (đếm ở phía Node, không dựa vào database) cũng rơi về bể chính; trong 30 giây có từ 5 lượt lỗi và lỗi chiếm từ 30 % thì nghỉ làn 60 giây, hết nghỉ cho đúng một lượt dò. Các con số là mặc định em tự chọn. Cũng đi làn: hai câu của cờ tính năng trong `auth/me` (email chủ của nhân viên, "đã đồng ý quay video chưa") và lượt nạp bảng công tắc 30 giây một lần. Lúc khởi động web mở thử một kết nối và ghi log `[DB] Làn nhẹ BẬT … giới hạn mỗi câu đang là 5s`; mỗi 10 phút một dòng `[Làn nhẹ] 10 phút: N lượt · đi làn a · lâu nhất m ms` (kèm số lượt rơi về bể chính nếu có).
   - KHÔNG đưa vào làn: lượt tính trạng thái gói (có câu đếm đơn của kỳ, là câu nặng) và các câu đọc khác của `subscription/me`.
2. **Trạng thái gói trả ngay, tính lại ở nền** (`services/plan-enforcement.ts`, `STALE_OK_MS` = 5 phút, tự chọn). Chỉ `requirePlanUnlocked` và GET `subscription/me` bật `allowStale`: số vừa hết hạn 60 giây thì trả ngay số đó và tính lại ở nền. Sau thanh toán / thêm gian / thêm nhân viên, `invalidatePlanState` xóa hẳn số cũ nên lượt kế vẫn tính mới. Các chốt giữ chỗ và worker không đổi.
3. **Cổng theo shop đổi được ở HQ.** `REQUEST_GATE_MODE`, `REQUEST_GATE_PER_SHOP`, `REQUEST_GATE_GLOBAL` nay là công tắc đổi lúc đang chạy (thẻ "Công tắc vận hành", có hiệu lực sau ~30 giây, không khởi động lại web). Dòng đè trong bảng thắng biến môi trường; dòng đè rỗng ép về tắt.
4. **Web khi máy chủ báo bận** (`frontend/src/lib/query-retry.ts`). Trước: 503 nào cũng thử lại 3 lần cách 1 / 2 / 4 giây, không nhìn `Retry-After`; mỗi lượt lại xếp hàng từ đầu ở cổng nên một lượt hỏng thành bốn request và khách chờ tới ~107 giây (suy từ mã). Nay: 503 `SERVER_BUSY` thử lại đúng một lần sau đúng khoảng máy chủ bảo chờ (1–15 giây) cộng tối đa 1 giây ngẫu nhiên; máy chủ bảo chờ hơn 15 giây thì không tự thử. Lỗi khác giữ luật cũ. Kèm: dòng "Bấm đúp file start-backend.bat" ở Tổng quan chỉ còn hiện trên máy lập trình.

**Đã kiểm ở máy:**

- Dựng lại cảnh nghẽn trên database dev (`light-lane-db.test.ts`): bể chính kín 4 giây, chốt đăng nhập + chốt "đã nối gian" của chủ shop và của nhân viên vẫn xong dưới 1,5 giây. Đối chứng (`light-lane-off-db.test.ts`, làn tắt, cùng kịch bản): chờ hơn 2,5 giây. Câu ngủ 8 giây trên làn bị cắt ở giây thứ 5 rồi việc chạy lại trên bể chính; làn kín chỗ thì chốt đăng nhập rơi về bể chính sau 3 giây và vẫn trả đúng.
- Hàng rào mã nguồn (`light-lane-fence.test.ts`): chỉ `light-lane.ts` được nhập bể của làn; việc truyền vào làn không có lệnh ghi, không gọi thẳng `prisma.`; chốt đăng nhập không còn câu đọc nào chạy thẳng trên bể chính.
- Trạng thái gói (`plan-state-stale-db.test.ts`, 5 ca): trả số cũ dưới 20 ms; sau `invalidatePlanState` tính mới; số cũ quá 5 phút không trả; 12 request cùng trượt bộ đệm chỉ sinh một lượt tính; lượt nền lỗi không thành lỗi lọt ra ngoài.
- Công tắc cổng (5 ca trong `request-gate.test.ts`); luật thử lại của web (6 ca).

**Lượt rà độc lập (một phiên khác đọc toàn bộ thay đổi, không sửa, không chạy test):** không thấy lỗi chặn; với mọi công tắc để mặc định chỉ (2) và (4) đổi hành vi. Các điểm nó chỉ ra và cách em xử lý:

| Điểm | Xử lý |
|---|---|
| `auth/me` vẫn chờ bể chính vì cờ tính năng (`userFeatures`) đọc trạng thái gói không `allowStale`, và câu "đã đồng ý quay video chưa" chạy trên bể chính ở mọi lượt với shop chưa đồng ý | ĐÃ SỬA: `productsOf(ownerId, { allowStale: true })` chỉ ở chỗ hiển thị này (chốt chặn `gateForUser` vẫn đọc số mới); hai câu tra theo khóa chuyển sang làn. Có ca test `GET /api/auth/me … không chờ bể chính` |
| Lệnh lùi công tắc phụ thuộc đúng thứ đang nghẽn: bảng công tắc đọc trên bể chính; `PUT /api/admin/switches` bị cổng xếp vào hàng HQ trần 1 | ĐÃ SỬA: lượt nạp bảng công tắc đi làn nhẹ; `/api/admin/switches` không qua cổng (`HQ_EXCEPT`). Câu GHI công tắc vẫn dùng bể chính (một câu, không đưa lệnh ghi vào làn) |
| Giới hạn "database cắt câu sau 5 giây" gửi qua tham số `options`; bộ gộp Supavisor có thể bỏ tham số này, và chưa loại trừ khả năng nó áp lên kết nối rồi tái dùng cho bể chính | ĐÃ THÊM hạn 6 giây phía Node. CHƯA kiểm được trên production: sau khi bật phải đọc dòng log khởi động (phải ghi `5s`) VÀ chạy `SHOW statement_timeout` qua bể chính sau lần deploy kế (không được là `5s`; nếu là `5s` thì đặt ngay `LIGHT_DB_STATEMENT_TIMEOUT_MS=0`) |
| Cầu dao đếm "lỗi liền nhau" nên làn hỏng một nửa không bao giờ bị ngắt; hết nghỉ thì cả loạt request cùng thử lại | ĐÃ SỬA: đếm theo tỷ lệ trong cửa sổ 30 giây, hết nghỉ chỉ một lượt dò |
| Làn 2 kết nối có thể là nút cổ chai lúc bình thường; chuông và danh sách gian nặng hơn câu kiểm đăng nhập | CHƯA có số production. Theo dõi "lâu nhất" và "hết chỗ" ở dòng 10 phút; nếu cao thì nâng `LIGHT_DB_POOL=3` (khi đó lúc deploy là 40 / 40 kết nối, phải nâng trần bộ gộp trước) hoặc rút chuông khỏi làn |
| Trạng thái gói: nếu chạy hai máy web, hoặc sửa thuê bao bằng SQL / script, khách vừa được mở khóa có thể còn thấy khóa ở loạt request đầu tiên, tới ~6 phút nếu trong lúc đó không gọi gì (trước là 60 giây) | Ghi nhận. Hiện một máy web và mọi đường ghi tiền đều gọi `invalidatePlanState` trong tiến trình web. Sửa thuê bao bằng tay thì khởi động lại web hoặc chờ 6 phút |
| Lùi cổng từ bật thật về chạy bóng: người đang xếp hàng vẫn có thể nhận 503 thêm tối đa 25 giây | Ghi nhận, không sửa |
| Hàng rào mã nguồn bỏ lọt hàm phụ quên truyền `db`, vài cách ghi | ĐÃ SỬA: thêm ca kiểm bốn hàm phụ luôn nhận `db` của làn; thêm `updateManyAndReturn`, câu thô có chữ ghi, `res.`, gán `req.`, `notify(` |

Bộ test máy chủ đầy đủ: trước các sửa này (20:06–20:19) 4.877 đạt; sau các sửa (20:26–20:40) 4.887 đạt; cả hai lượt 9 trượt ở đúng 6 tệp vốn đỏ. Build máy chủ và build web sạch.

**Rà web và app khi nhận 503 (một phiên khác đọc mã, không sửa; chưa chạy thử thật):**

- Không màn nào đăng xuất hay trắng cả trang vì 503.
- **Web, CHƯA sửa, phải sửa trước khi bật cổng thật:** Lãi / Lỗ và Chi phí không đọc lỗi nên hiện câu "không có đơn hàng nào khớp bộ lọc" / "chưa có khoản thu chi nào" SAI khi máy bận (Chi phí có nguy cơ khách nhập trùng); bốn thẻ của Báo cáo dòng tiền mất mà không báo gì; Đơn hàng và Đơn hoàn có toast nhưng bảng ghi "Chưa có đơn…" khi chưa có số của bộ lọc đó; bảng Dòng tiền theo gian không gỡ cờ lỗi khi lượt sau thành công; Quảng cáo Shopee, bảng Dòng tiền theo gian và các trang HQ không tự thử lại. Trang HQ còn tự nghẽn với trần HQ = 1 (một trang gọi 2–4 lượt song song, mỗi lượt 7–21 giây).
- **App, CHƯA sửa (đi bản build / OTA sau, không tự OTA):** không tự thử lại ngay; Tài chính, Quảng cáo, Quảng cáo TikTok kẹt thẻ lỗi dù lượt nền sau đó thành công (thiếu `setError("")`); Tổng quan thành thẻ lỗi cả màn nếu một trong ba lượt chính hỏng.
- Ghi chú đính chính: chú thích ở `middleware/auth.ts` nói mã `SERVER_BUSY` là "mã mà giao diện đã biết"; thật ra trước hôm nay không chỗ nào ở web / app so mã này.

**Chưa làm của tầng C:** sửa các màn web nêu trên (cần ảnh chụp từng màn) · app · việc nặng rời request (lát 4 của bản chặn lây) · đo trên production.

**Giới hạn phải nói trước:** cổng đếm request, không đếm kết nối. Một request nặng bắn nhiều câu song song vẫn giữ được nhiều kết nối của bể chính, nên bật cổng + làn nhẹ thì shop khác đăng nhập và xem chuông bình thường, nhưng báo cáo của họ vẫn có thể chậm theo (ít hơn nhiều so với hôm nay: nhiều nhất 6 lượt nặng cùng lúc thay vì 38–68). Chặn hẳn phải giới hạn số câu chạy song song theo shop ở tầng Prisma; em chưa làm vì đụng giao dịch, cần thiết kế và chạy bóng riêng.

**Ngân sách kết nối:** web 5 + 3 (làn webhook) + 1 (hàng đợi) + 2 (làn nhẹ) = 11, worker 8 → 19; lúc deploy hai bản cùng sống = 38, dưới trần bộ gộp 40. Bật thêm `PACKING_DB_POOL=2` thì thành 42, phải nâng trần bộ gộp trước (trang Database Settings của Supabase, không tốn tiền).

**Trình tự trên production (mỗi bước cần anh nói rõ; em không tự đặt biến Render, không tự bật công tắc):**

1. Đẩy mã. Chưa đặt gì thì chỉ (2) và (4) đổi hành vi.
2. Đặt `LIGHT_DB_POOL=2` trên dịch vụ web (Render, "Save and deploy", ~26 giây). Kiểm log `[DB] Làn nhẹ BẬT … đang là 5s`; nếu log báo KHÔNG MỞ ĐƯỢC kết nối hoặc giới hạn không phải `5s` (bộ gộp Supavisor không nhận tham số `options`) thì đặt thêm `LIGHT_DB_STATEMENT_TIMEOUT_MS=0` hoặc xóa biến. Sau một giờ bán đọc dòng `[Làn nhẹ] 10 phút`: số lượt rơi về bể chính phải gần 0, "lâu nhất" dưới vài trăm mili giây.
3. Sửa các màn web báo sai khi máy bận (mục trên), đẩy web.
4. Sau lượt tổng kết 31/12: anh chốt trần, rồi bật cổng thật ở HQ → Công tắc vận hành (`REQUEST_GATE_PER_SHOP`, `REQUEST_GATE_GLOBAL`, rồi `REQUEST_GATE_MODE` = Bật thật). Đường lui: chọn lại "Chạy bóng", 30 giây.
5. Nghiệm thu: trong một phút có shop chạy việc nặng, shop khác không có `auth/me` hay thông báo nào từ 5 giây; số lượt cổng từ chối dưới 0,1 % request; request từ 5 giây cả ngày giảm so với thứ Hai 28/12.

### 13.11. Tầng C ĐÃ LÊN PRODUCTION 20:43 28/12 (anh: "Đã push ngay được chưa em", ghi 20:45)

- Commit `dd5c1c51` (33 tệp), đẩy 20:41:26 sau khi soát `origin/master..master` chỉ có đúng commit này. `/health` trả `dd5c1c51` lúc 20:43:40, không lượt nào khác 200. Web (Vercel): tệp JS của `app.hubsell.vn` đã có chuỗi `SERVER_BUSY` của luật thử lại mới (dò 20:44).
- Log web 20:43:32: `[DB] Làn webhook BẬT: bể riêng 3 kết nối` · `[DB] Làn nhẹ tắt: câu kiểm đăng nhập dùng chung bể chính (đặt LIGHT_DB_POOL để bật)`. Tức làn nhẹ đúng là chưa bật.
- Bảng điểm 20:45: giờ 19h có 50 request chậm / 13.402, giờ 20h có 24 / 9.479, 0 lỗi hết kết nối, 0 webhook trả lại (giờ 17h trước khi có chỉ mục: 107 / 17.503). Lượt deploy không gây nghẽn.
- **Đang có hiệu lực:** trạng thái gói trả ngay; web thử lại đúng một lần khi máy bận; ba công tắc của cổng đã hiện ở HQ (chưa mở giao diện để nhìn; cổng vẫn chạy bóng theo biến Render, bảng `platform_switches` chưa có dòng đè nào cho cổng).
- **Chưa bật:** làn nhẹ (`LIGHT_DB_POOL` chưa đặt) và cổng thật. Cả hai chờ anh nói.

### 13.12. LÀN NHẸ ĐÃ BẬT 20:51 28/12 (anh: "Bật ngay", ghi 20:54)

- 20:51:21 thêm biến `LIGHT_DB_POOL=2` trên dịch vụ web của Render, "Save and deploy" (không dựng lại). 30 lượt `/health` trong lúc khởi động lại đều 200, chậm nhất 0,22 giây.
- Log web 20:51:51: `[DB] Làn nhẹ BẬT: bể riêng 2 kết nối (LIGHT_DB_POOL), đã mở được kết nối, giới hạn mỗi câu đang là 2min (đặt 5000 ms)`.
- **★ Bộ gộp Supavisor BỎ QUA tham số `options`:** giới hạn thật của câu trên làn là `2min` (mặc định của database), không phải 5 giây. Hệ quả:
  - Lớp "database cắt câu sau 5 giây" KHÔNG có trên production. Lớp bảo vệ đang chạy là hạn 6 giây đếm ở phía Node (thêm sau lượt rà độc lập) + hạn chờ kết nối 3 giây + cầu dao.
  - Một câu treo trên làn vẫn giữ kết nối của làn tới 2 phút dù request đã rơi về bể chính. Làn chỉ có 2 kết nối, nên hai câu treo là làn kín → các lượt sau chờ 3 giây rồi rơi về bể chính → cầu dao nghỉ làn. Trong lúc đó hệ thống chạy y như khi chưa có làn. Chấp nhận; muốn chặt hơn thì phải cắt câu từ phía Node (hủy truy vấn), chưa làm.
  - Nỗi lo "tham số áp lên kết nối rồi lan sang bể chính" không còn: tham số không được áp ở đâu cả. Tham số `statementTimeoutMs` của làn Hubsell Packing (`PACKING_DB_POOL`, chưa bật) cũng sẽ bị bỏ qua y như vậy — phải ghi cho phiên Packing.
- Kết nối 20:54: 27 qua bộ gộp (trần 40), tổng 36 / 90; 9 kết nối mới mở sau 20:51. Bảng điểm giờ 20h tới 20:54: 31 request chậm / 11.729, 0 lỗi hết kết nối, 0 webhook trả lại.
- **Dòng tổng đầu tiên, 21:01:50:** `[Làn nhẹ] 10 phút: 901 lượt · đi làn 901 · lâu nhất 1074 ms`. Không lượt nào rơi về bể chính, không nghỉ làn. "Lâu nhất" 1,07 giây là một lượt lẻ; phải theo dõi con số này ở giờ đông ban ngày (đích em tự đặt: dưới vài trăm mili giây, số lượt rơi về bể chính gần 0).
- 21:02: 20 kết nối qua bộ gộp (bản web cũ đã tắt hẳn), tổng 32 / 90. Giờ 20h cả giờ: 39 request chậm / 12.928, 0 lỗi hết kết nối, 0 webhook trả lại.
- Vẫn còn thấy, không thuộc phần làn nhẹ: 21:00:43 một shop mở app trúng lúc hai trang HQ nặng đang chạy (`admin/stats` 12 giây, `admin/investor-report` 12 giây), sáu request báo cáo của shop đó chờ ~7 giây mỗi cái, kể cả `subscription/me` (lượt tính đầu, chưa có số trong bộ đệm). Đây là bể chính bị trang HQ chiếm — việc của cổng (trần HQ) và của việc đưa câu đếm đơn theo kỳ gói ra khỏi đường request (L7).
- Đường lui: xóa biến `LIGHT_DB_POOL` trên Render ("Save and deploy", ~30 giây).
- **Chưa kiểm được:** làn có đỡ thật trong một cú nghẽn trên production không (chưa có cú nào từ lúc bật); con số "lâu nhất" ở giờ đông.

### 13.13. Web: lượt tải hỏng không còn bị vẽ thành "không có dữ liệu" (28/12 21:05–21:14, anh: "Làm tiếp")

Phần "rà màn 503" của tầng C, điều kiện để bật cổng thật. Gốc: nhiều màn chỉ có hai trạng thái "đang tải" và "không có dữ liệu"; lượt tải hỏng rơi vào nhánh thứ hai. `useApiQuery` vốn đã trả sẵn `error` và `refetch`, các màn này chỉ không đọc.

- **Thành phần dùng chung** `frontend/src/components/shared/load-error.tsx`:
  - `LoadError`: chưa có gì để hiện → đứng thay cho khối "không có…" (biểu tượng, câu của máy chủ, một nút Thử lại).
  - `StaleDataNotice`: lượt mới hỏng nhưng trên màn còn số của lần tải trước → một dải mỏng trên số đó: "Chưa tải được số mới, màn hình đang hiện số của lần tải trước." + câu của máy chủ + Thử lại.
  - Màu họ amber như các chỗ báo lỗi tải có sẵn; nền tối do `globals.css` tự đổi.
- **Sáu chỗ đã gắn:**

| Màn | Trước | Nay |
|---|---|---|
| Lãi / Lỗ thực hiện | "Không có đơn hàng nào khớp bộ lọc" | `LoadError`; còn số cũ thì dải mỏng (cả khi chỉ phần phân tích của tab Tổng quan hỏng) |
| Thu chi vận hành | ba thẻ 0 ₫ + "Chưa có khoản thu/chi nào" (nguy cơ khách nhập lại) | ẩn ba thẻ, `LoadError`; còn số cũ thì dải mỏng |
| Báo cáo dòng tiền | bốn thẻ biến mất, không báo gì | `LoadError` / dải mỏng |
| Bảng Phân bổ dòng tiền theo gian | chữ xám "Không tải được…", che cả số cũ; cờ lỗi kẹt dù lượt đọc ngầm sau đó thành công | còn số cũ thì giữ bảng + dải mỏng; chưa có thì `LoadError`; lượt đọc ngầm thành công gỡ cờ |
| Quản lý đơn hàng | toast + "Chưa có đơn hàng nào ở trạng thái này", "0 đơn" | toast + `LoadError`; số đơn ghi "—" |
| Đối soát đơn hoàn | toast + năm thẻ 0 + "Chưa có đơn hoàn nào" | toast + ẩn hàng thẻ + `LoadError` |

- **Đã soi ở máy** (máy chủ + web chạy local, tài khoản thử 4.798 đơn; giả lập máy chủ trả 503 `SERVER_BUSY` kèm `Retry-After` cho đúng đường dẫn của từng màn): cả sáu chỗ hiện đúng hai trạng thái; bấm Thử lại ở Đơn hàng thì bảng về lại đủ đơn; nền sáng ở 1440, nền tối ở 1280 (Đơn hoàn, Thu chi). Chưa soi ở 1700 và ở cỡ điện thoại. `tsc`, lint, `npm run build` sạch.
- **Chưa sửa của phần rà (không chặn việc bật cổng nhưng nên làm):** Quảng cáo Shopee / Lazada và các trang HQ không tự thử lại (đã có ô báo lỗi + giữ số cũ); trang Nối kho thay cả bảng bằng chữ vàng dù còn số cũ; trang Đơn lỗ của Trợ lý nuốt lỗi; Tổng quan không đi qua React Query nên không hưởng luật thử lại mới (đã có hộp vàng + nút Làm mới). App: chưa đụng.
- Trang HQ tự nghẽn với trần HQ = 1 (một trang gọi 2–4 lượt song song): khi bật cổng thật nên đặt `REQUEST_GATE_HQ` 2–3 qua biến Render (trần này chưa có công tắc ở HQ).

## 14. Trình tự trên production (ai làm cũng theo đúng thứ tự này)

Hai lượt tự động em định đặt cho sáng và tối 29/12 (tự bật chạy bóng, tự chuyển đường mới) bị chế độ tự động của ứng dụng chặn, vì chúng đổi công tắc production lúc không có người. Em không lách; các bước 3–5 dưới đây làm trong phiên có anh, hoặc anh bấm trên thẻ Công tắc vận hành của HQ.

| Bước | Lúc | Làm gì | Kiểm bằng gì | Ai |
|---|---|---|---|---|
| 1. Đẩy | 23:05 28/12 | `git push origin master` (các commit "Giam tai doc database" + "Ghi chep") | `/health` báo bản mới ở web; log worker có `[Chỉ mục] BẬT`; hai migration `xong`; `notifications` có `autovacuum_vacuum_scale_factor=0.05` | lịch tự động `hubsell-giam-tai-doc-day-28-12-23h05` (đã đặt; chạy ở chế độ quyền mặc định nên có thể dừng chờ anh bấm cho phép) |
| 2. Dựng chỉ mục | 03:00–04:29, mỗi 20 phút một cái | không ai làm gì | log worker `[Chỉ mục] ĐÃ DỰNG "…": N giây, M MB`; `pg_index.indisvalid` | worker tự làm |
| 3. Kiểm chỉ mục + kế hoạch câu lệnh | sau bước 2, trước 07:30 nếu muốn `explain analyze` | hai câu SQL dưới | câu A có `Index Only Scan using "Order_list_cells_idx"`, không có `Seq Scan` / `Bitmap Heap Scan` trên `"Order"` | em, trong phiên |
| 4. Bật chạy bóng | **ĐÃ ĐẶT 17:52:25 28/12** (anh: "Bật luôn đi em") | công tắc `ORDER_LIST_PINNED_MODE` = `shadow`. Bản đang chạy lúc đặt (`efbccb20`) chưa biết công tắc này nên bỏ qua; sau khi bản mới lên, mã hỏi `pg_index` mỗi phút và tự bắt đầu chạy bóng khi chỉ mục hợp lệ (khoảng 03:15) | log web: `[Đơn ghim] chỉ mục … ĐÃ CÓ`, rồi `[Đơn ghim bóng] 10 phút: N lượt so · KHỚP a · LỆCH b · lỗi c` | đã làm |
| 5. Chuyển đường mới | sau ít nhất một ngày bán có chạy bóng, giờ vắng | công tắc = `sql` | 10 phút sau: `/health` đều 200; log web không có lỗi mới ở `GET /api/orders` | em, trong phiên |
| 6. Đo trước / sau | ngày kế | `db_statement_samples` hai ngày, theo nhóm câu | bảng ở mục 9 | em |

**Điều kiện chuyển bước 5** (ngưỡng em tự chọn): tổng lượt so ≥ 300; lỗi = 0; LỆCH ≤ 0,5 % số lượt so; không có nhóm dòng LỆCH lặp lại cùng chủ shop + cùng bộ lọc (hai đường chạy cách nhau vài chục mili giây, một đơn vừa đổi trạng thái giữa hai câu có thể làm lệch lẻ một lượt).

**Đường lui của công tắc** (có hiệu lực trong 30 giây, không deploy): đặt giá trị rỗng. Lùi ngay khi có lỗi 500 mới ở `GET /api/orders`, hoặc dòng `LỖI đường mới` lặp từ 3 lần, hoặc LỆCH trên 5 %.

```sql
-- Đổi công tắc (thay 'shadow' bằng 'sql' hoặc '' tùy bước). Đã chạy thử trên production 16:36 28/12 với giá trị rỗng.
INSERT INTO "platform_switches" ("key", "value", "note", "updatedBy") VALUES ('ORDER_LIST_PINNED_MODE', 'shadow', 'ly do', 'ai doi')
ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "note" = EXCLUDED."note", "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = now()
RETURNING "key", '[' || "value" || ']' AS gia_tri, "updatedAt";
```

```sql
-- Bước 3, câu kiểm trạng thái (chỉ đọc).
begin; set transaction read only; set local statement_timeout='8s';
select concat(coalesce((select string_agg(concat(c.relname, ' hople~', i.indisvalid, ' co~', pg_size_pretty(pg_relation_size(c.oid))), ' | ') from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname in ('Order_list_cells_idx', 'notifications_unread_idx', 'Order_ship_diff_pending_idx', 'Order_unsettled_delivered_idx', 'Order_payout_short_pending_idx')), 'CHUA CO CHI MUC NAO'), ' ## switch~[', (select value from platform_switches where key = 'ORDER_LIST_PINNED_MODE'), ']') as ket_qua;
```

```sql
-- Bước 3, câu A: số đếm của màn Đơn hàng với shop lớn, ép kế hoạch chung (đúng kiểu Prisma gửi). Từ 07:30 bỏ chữ "analyze, buffers".
begin; set transaction read only; set local statement_timeout='20s'; set local plan_cache_mode=force_generic_plan;
prepare gt_cells(text) as select g."status", g."carrier", g."printed", sum(g."n")::int from (select o."shippingStatus" as "status", o."carrier", o."shippingCarrierName", case when o."packingDoneAt" is not null then 'packed' when o."labelPrintedAt" is not null then 'yes' else 'no' end as "printed", count(*) as "n" from "Order" o where o."channelId" in (select c."id" from "Channel" c where c."userId" = $1) and true group by 1, 2, 3, 4) g group by 1, 2, 3;
explain (analyze, buffers) execute gt_cells('cmxa56rw50tgun23v0xo30wnl');
```

Ghi lại từ câu A: `Heap Fetches` và dòng `Buffers`. Nếu `Heap Fetches` lớn (ở máy: 3.600 trên 60.000 đơn) thì việc kế là cân nhắc cho autovacuum bảng `Order` chạy dày hơn (lát L7 dưới).

## 15. Việc còn lại sau L0–L3 (theo bảng điểm)

| Lát | Việc | Phần tải (08h → 15h 28/12) | Trạng thái |
|---|---|---|---|
| L7 | Đếm đơn theo kỳ gói (`services/plan-enforcement.ts`), nằm trên đường của mọi request | 14,7 GB, 4,2 % | CHƯA làm. Câu đã đi chỉ mục `(channelId, createdAt)`; cái tốn là kiểm lại các trang đơn mới chưa có dấu "all-visible". Hai hướng: cho autovacuum bảng `Order` chạy dày hơn (phải đo `Heap Fetches` trên production trước), hoặc giãn bộ đệm 60 giây khi shop còn xa trần đơn (đụng luật gói, phải đọc lại các quyết định về phí vượt trước) |
| L4 | Đếm dòng sổ bẩn (`ledgerFreshness`) + trả 304 trước khi tính | 19,7 GB, 5,6 % | CHƯA làm |
| L6 | Worker đối soát TikTok tìm đơn thiếu chi tiết giá | 14 GB, 4 % | CHƯA làm |
| L5 | Tổng quan web: hai số "toàn thời gian" | nhỏ theo ngày; 17–20 giây mỗi lượt với shop lớn | CHƯA làm |
| — | Chuông "sắp hết hàng" với shop có hàng hết đang bán | 13 GB, 3,7 % | chờ anh từ 12/12 (đụng mã kho) |
| — | Vá giá vốn: câu quét cũ còn chạy vì công tắc đang `shadow` | 17 GB, 4,8 % | việc riêng, có lịch soi 22:30 28/12; chờ anh cho đổi `keyed` |
| C | Chặn lây: lát 3 (làn nhẹ) + rà màn 503 để bật lát 2 | — | Mã ĐÃ làm ở máy 28/12 (mục 13.10): làn nhẹ, trạng thái gói trả ngay, công tắc cổng ở HQ, luật thử lại của web. CHƯA: sửa các màn web báo sai khi máy bận, app, bật trên production |
| D | Chia bảng `Order` theo tháng | — | CHƯA làm; xem ghi chú dưới |

**Ghi chú về tầng D, để anh biết trước khi em đụng vào:** đọc mã để chuẩn bị thì thấy chia bảng `Order` theo tháng bằng cơ chế sẵn có của Postgres buộc mọi khóa duy nhất phải chứa cột ngày. Bảng `Order` đang dựa vào hai khóa duy nhất không chứa ngày: `id` (mọi bảng con như dòng hàng, bản kê đối soát trỏ về) và `(gian, mã đơn)` (đường nhận đơn từ sàn dùng nó để không tạo đơn trùng). Chia bảng thẳng tay là mất bảo đảm "một mã đơn một dòng" ở mức database, đúng chỗ không được phép sai. Vì vậy tầng D em sẽ làm thành một bản thiết kế riêng có đo trên bản sao cỡ production trước, không làm vội trong đêm. Sau L1, câu của màn Đơn hàng không còn mở bảng nữa nên mốc phải chia bảng cũng lùi xa hơn.
