# Tìm đơn bằng mã yêu cầu Trả hàng / Hoàn tiền — KHẢO SÁT

> **Hiện trạng 16/12/2026:** anh duyệt cả 6 điểm mục 9. **Lát 1 (lưu mã) LIVE 21:10 16/12 (`343dd040`), đã xác nhận mã của khách trên prod** (mục 12). **Lát 2 (ô tìm) LIVE 21:39 16/12 (`8be12f74`)** (mục 13). Lát 3 (hiện mã) chưa làm.
> Khảo sát tối 16/12/2026 theo lịch anh hẹn ("Đặt lịch khảo sát tối làm. 20h tối nay").
> **Vòng hai ~20:15–21:00 cùng tối** (anh: "nếu thêm cột có thể ảnh hưởng tới mô hình lớn. Em khảo sát lại một vòng nữa trước khi làm"): số đo + chỗ vòng một sai ở mục 11; các mục 1, 3, 5, 8, 9 đã sửa theo vòng hai.
> Mục 1–11 là phần khảo sát (lúc đó chưa sửa mã). Nhãn: **[kiểm]** = đọc mã / số prod / tài liệu; **[suy]** = suy luận.

## 1. Kết luận

1. Cả ba sàn đều trả mã yêu cầu hoàn trong dữ liệu Hubsell đang đọc. Lưu lại **không thêm lượt gọi sàn nào**. [kiểm]
2. Nên lưu ở **bảng riêng, mỗi mã một dòng**, không thêm cột vào `Order`: một đơn có thể có nhiều mã, và bảng mới rỗng nên dựng chỉ mục không phải đọc bảng đơn (1,7 triệu dòng, ~1 GB). Bảng này lưu **mã đơn**, không lưu id đơn và **không có khóa ngoại tới `Order`** (mục 11.2).
3. Ô tìm **khớp đúng cả mã**, tra bảng mới trước rồi lấy đơn theo id; không thêm điều kiện "có chứa" vào câu tìm hiện tại.
4. Ba ô trên app (tab Đơn hàng, Kho › Đơn hoàn, gõ tay ở màn quét) dùng chung máy chủ → **không cần OTA** để tìm được.
5. Đơn cũ: **không điền bù**. Sau khi lên prod, mọi yêu cầu có biến động trong 7 ngày gần nhất tự có mã.

## 2. Ba sàn có mã gì

| Sàn | Trường | Hubsell đang đọc ở đâu [kiểm] | Dạng mã | Khách thấy gì trên Seller Center |
|---|---|---|---|---|
| Shopee | `return_sn` | `integrations/shopee/returns-sync.ts`: quét `get_return_list`, quét bù và hỏi một đơn (`get_escrow_detail` → `return_order_sn_list` → `get_return_detail`) | 15 ký tự, có số 0 sau ngày. Mẫu trong tài liệu SDK [shopee-sdk](https://github.com/congminh1254/shopee-sdk/blob/main/docs/managers/returns.md): `2206150VT13E3MQ` — cùng dạng `2612140TTDKJX6K` | Chưa tìm được trang chính thức nói rõ. Khách gõ đúng dạng mã này nên gần như chắc có hiện [suy] |
| TikTok | `return_id` | `integrations/tiktok/returns-sync.ts`: `returns/search` | Chưa xem mã thật | [Học viện TikTok VN](https://seller-vn.tiktok.com/university/essay?knowledge_id=3726084311222032&lang=en): trang Trả hàng trên app người bán tìm được theo Return Order ID, Order ID, mã vận đơn hoàn [kiểm]. Return Order ID = `return_id` [suy] |
| Lazada | `reverse_order_id` | `integrations/lazada/returns-sync.ts`: `getreverseordersforseller` | Chưa xem mã thật | Chưa tìm được tài liệu. Chỉ 2 gian Lazada đang chạy nên ít ảnh hưởng |

Không đưa vào việc này: mã yêu cầu **hủy** (TikTok `cancel_id`, Lazada reverse loại `CANCEL`); đó là trục khác, mã đang xử lý đã có ở `Order.cancelRequestRef`.

## 3. Một đơn nhiều yêu cầu — chọn chỗ lưu

Mã hiện tại đã gom theo đơn vì "một đơn có thể có nhiều yêu cầu (hủy rồi mở lại)" [kiểm: chú thích và cách gom trong cả ba tệp]. Lượt quét chỉ thấy yêu cầu có biến động 2 ngày (mỗi giờ một lượt 7 ngày), nên có thể chỉ thấy một phần số mã của đơn.

| Cách | Được | Mất |
|---|---|---|
| Một cột trên `Order` | Ít mã nhất | Mã mới đè mã cũ, khách cầm mã cũ lại không ra. Chỉ mục phải đọc cả bảng đơn |
| Cột mảng + chỉ mục GIN | Đủ mã | Phải gộp mảng khi ghi; vẫn phải dựng chỉ mục trên bảng đơn; ghi nặng hơn |
| **Bảng riêng (đề xuất)** | Đủ mã, chỉ chèn thêm, không ghi vào `Order` | Thêm một bảng, một câu tra |

Hình dạng đề xuất `order_return_codes`: `channelId`, `code` (viết hoa), `orderCode`, `createdAt`.
Khóa chính (`channelId`, `code`) — cũng là chỉ mục duy nhất, dùng để tìm. Khóa ngoại chỉ tới `Channel` (xóa theo gian). Không lưu trạng thái: trạng thái đổi liên tục, đã có `Order.platformReturnStatus`, và không lưu thì mỗi mã chỉ ghi đúng một lần.

**Yêu cầu chỉ hoàn tiền (`returnStatus = NONE`) và yêu cầu đã hủy / bị từ chối: có lưu.** Khách vẫn cầm mã đó đi tìm. Lưu mã không đổi trạng thái hoàn, kho hay Lãi/Lỗ. Đơn chỉ hoàn tiền sẽ ra ở Xử lý đơn hàng; Đối soát đơn hoàn chỉ liệt kê đơn khác `NONE` nên không hiện, giữ nguyên như vậy.

## 4. Các ô tìm / ô quét đơn

| Nơi | Đường máy chủ | Đang so | Nhận mã mới? |
|---|---|---|---|
| Web Xử lý đơn hàng | `GET /api/orders` (`services/order-list.ts`) | mã đơn, tên, SĐT, vận đơn đi / hoàn | **Có** |
| App tab Đơn hàng | như trên | như trên | **Có, không OTA** |
| App màn quét, gõ tay | `GET /api/orders?search=` rồi `/lookup` | như trên | **Có, không OTA** |
| Web Đối soát đơn hoàn, ô tìm | `GET /api/warehouse/returns` (`routes/warehouse.ts:161`) | mã đơn, vận đơn đi, tên | **Có** |
| App Kho › Đơn hoàn | như trên | như trên | **Có, không OTA** |
| Web ô quét nhận hàng hoàn, app quét camera / quét nhiều | `GET /api/orders/lookup` (`services/order-lookup.ts`) | vận đơn đi, mã đơn, vận đơn hoàn, rồi khớp lỏng 60 ngày | **Có**, thử sau ba mã hiện tại, trước khớp lỏng |
| Web + app Quét đóng gói | `routes/packing.ts` | vận đơn, mã đơn | Không: lúc đóng gói chưa có yêu cầu hoàn |
| Web Video đóng hàng (tab đơn hoàn) | `services/pack-video/library.ts:687` | mã đơn, hai mã vận đơn | Để sau, chờ có người cần |
| Lãi/Lỗ thực hiện | `services/order-ledger.ts:1190` | mã đơn | Không |
| Lịch sử hóa đơn, thẻ xuất hóa đơn | lọc trên trình duyệt | mã đơn (lịch sử thêm số hóa đơn) | Không |

**Thấy thêm khi rà [kiểm]:** ô tìm Đối soát đơn hoàn **không so mã vận đơn chiều hoàn** (`returnTrackingCode`), dù bảng có hiện dòng "Hoàn: …" và ô ghi "Tìm mã đơn, mã vận đơn…". Khách chép đúng mã đang thấy trên bảng cũng không ra. Đề xuất sửa cùng lát 2.

## 5. Hiệu năng

Số prod lúc ~20:00 16/12 (chỉ đọc bảng thống kê của Postgres, không quét bảng đơn) [kiểm]:

- `Order` ≈ 1,70 triệu dòng, 1.009 MB. Ngày 25/11 là 1,12 triệu dòng / 641 MB.
- Đơn có giải pháp hoàn ≈ 4,06 % ≈ 69.000 đơn, trong đó chỉ hoàn tiền ≈ 0,23 % ≈ 4.000 đơn. Đây là ước lượng từ mẫu thống kê.
- Câu đếm tab khi có ô tìm: trung bình ~216 ms, chậm nhất 10,7 giây (2.032 lượt, cộng dồn trong bảng thống kê câu lệnh).

Đề xuất:

1. Chuỗi gõ vào bỏ khoảng trắng, viết hoa; chỉ gồm chữ và số, dài ≥ 10 ký tự (mức tự chọn, chỉ để khỏi tra thừa) → tra bảng mã: `channelId` trong các gian được xem **và** `code` = đúng chuỗi. Một lượt đi chỉ mục.
2. **Trúng** → danh sách và mọi câu đếm lọc theo id đơn, **thay cho** cụm "có chứa". Câu này đi khóa chính nên phải nhanh hơn tìm thường [suy].
3. **Không trúng** → chạy y như hôm nay, chỉ thêm một lượt tra chỉ mục.

Không làm "có chứa" cho mã này: khách sao chép nguyên mã, còn "có chứa" thì không dùng được chỉ mục thường. Không nối bảng mới vào cụm `OR` hiện tại: dễ làm Postgres chọn kế hoạch xấu. Việc tra mã làm **trước**, đưa id vào bộ lọc, nên `orderListWhere` và `orderListFilterSql` cùng thêm một nhánh giống nhau.

**Phía ghi.** Mỗi lượt đọc yêu cầu hoàn của một gian chạy MỘT câu `INSERT … SELECT unnest(…) ON CONFLICT DO NOTHING`, **trước** vòng xử lý từng đơn. Mã đã có thì không ghi gì (đo: 0 byte nhật ký ghi). Mỗi tiến trình nhớ trong RAM các mã vừa ghi để lượt sau khỏi gửi lại câu; mất bộ nhớ này là vô hại.
Ở 1 triệu đơn / ngày với tỷ lệ hoàn như nay: ~40.000 mã / ngày, ~15 triệu dòng / năm, ~3 GB / năm kể cả chỉ mục [suy từ số đo 207 byte / dòng ở cỡ 10 triệu dòng].

**Migration.**

- Tạo bảng rỗng + khóa chính: tức thì, **không khóa và không đọc `Order`**.
- Khóa ngoại tới `Channel` xin khóa trên bảng gian trong chớp mắt → dùng khuôn lấy khóa có `lock_timeout` + thử lại của `20261123160000_order_return_complaint_due`. Web có thể báo "Deploy failed" P1002 nếu worker đang giữ khóa migration → Manual Deploy lại.
- Bảng mới phải `ENABLE ROW LEVEL SECURITY`.
- Sổ cái đơn không bị đụng: không `UPDATE` nào trên `Order`.
- `services/channel-delete.ts` xóa mã theo lô trước khi xóa dòng gian (đo: 1.000 mã 17–41 ms), để gian nhiều mã không dồn vào một câu xóa.

## 6. Đơn cũ

Tự có mã, không thêm lượt gọi: lượt giờ đọc yêu cầu biến động trong 7 ngày, nên vài giờ sau khi lên prod đã đủ 7 ngày gần nhất; yêu cầu cũ hơn có mã khi sàn đổi trạng thái. Kho quét đơn mà Hubsell phải hỏi lại sàn thì cũng ghi được mã.

Nếu muốn bù (ước tính từ 122 gian Shopee + 141 gian TikTok + 2 gian Lazada đang chạy, 50 yêu cầu / trang) [suy]:

| Phạm vi | Lượt gọi sàn ước tính |
|---|---|
| Không bù (**đề xuất**) | 0 |
| 60 ngày | ít nhất ~640 (Shopee và Lazada cắt lát 15 ngày × 4, TikTok 1), cộng thêm trang của gian nhiều đơn hoàn |
| Toàn bộ ~69.000 đơn, đọc theo danh sách | ~1.400 trang + phần tối thiểu mỗi gian, khoảng 2.500 |
| Hỏi theo từng mã đơn (Shopee) | ≥ 2 lượt / đơn → không nên |

Nếu bù, phải là script **chỉ ghi mã**, không đi qua đường ghi thường: đường đó còn hỏi thêm chi tiết kiện và có thể đổi trạng thái hoàn của đơn cũ. Gian ngủ đông / hết ủy quyền không bù được.
Riêng `POST /api/warehouse/returns/sync?returnsDaysBack=N` (tối đa 180 ngày) đã có sẵn cho từng shop, dùng khi một khách kêu; nhưng nó đi đường ghi thường.

## 7. Hiện mã ở đâu

- **Danh sách đơn:** không thêm cột. Khi đơn ra nhờ mã yêu cầu hoàn, hiện một dòng nhỏ dưới mã đơn: "Mã yêu cầu hoàn: 2612140TTDKJX6K". Không có dòng này khách dễ tưởng ra nhầm đơn, vì hai mã khác nhau.
- **Đối soát đơn hoàn (web):** cùng dòng nhỏ đó, cũng chỉ khi tìm bằng mã. Không hiện thường trực vì ô đã có mã đơn + hai mã vận đơn.
- **App:** tìm ra đơn ngay sau khi lên prod; dòng nhỏ này cần OTA, gộp vào đợt OTA sau.
- Chữ mờ trong ô tìm giữ nguyên, đã dài.

## 8. Chia lát, cách kiểm, rủi ro

| Lát | Việc | Kiểm |
|---|---|---|
| 1 | Bảng + ghi mã ở ba luồng đồng bộ (cả quét bù và hỏi một đơn) + xóa mã theo gian; chưa đổi ô tìm | Test: hủy rồi tạo lại = 2 dòng; mã vẫn lưu khi đơn TikTok bị để lượt sau, khi đơn chưa có trên Hubsell; yêu cầu hủy của Lazada không lưu; chỉ hoàn tiền và đã hủy vẫn lưu; chạy lại không ghi thêm; lỗi ghi mã **không** làm hỏng lượt đồng bộ; sổ cái không bị đánh dấu tính lại. Trên prod: đếm mã theo sàn, tra `2612140TTDKJX6K` có ra `261213R1B2GVN1` không |
| 2 | Ô tìm: `GET /api/orders`, `/orders/stats`, `/orders/pick-summary`, `/orders/process-queue` (bốn nơi dùng chung bộ lọc, đổi cùng lúc), `/warehouse/returns` (kèm mã vận đơn hoàn), `/lookup` | Test so id hai đường của `order-list-db.test.ts`; nhân viên chỉ thấy gian được phân; mã của shop khác không ra; `EXPLAIN` cả kế hoạch chung; `plan-fence.ts` |
| 3 | Dòng nhỏ "Mã yêu cầu hoàn" trên web; app theo OTA sau | Ảnh web 1280–1700 + giao diện tối, app 375 |

Lát 1 nên chạy trước lát 2 vài giờ để có dữ liệu. Lùi lát 2 chỉ cần bỏ bước tra mã.

Rủi ro:

1. Nếu `2612140TTDKJX6K` không phải `return_sn` thì lát 2 không giải đúng ca của khách. Lát 1 trả lời được mà không gọi thêm sàn. Yêu cầu tạo 14/12 nên lên prod **trước 21/12** chắc chắn còn trong cửa sổ 7 ngày; muộn hơn phải chờ yêu cầu đổi trạng thái.
2. Yêu cầu của đơn chưa có trên Hubsell: mã vẫn lưu (bảng giữ mã đơn), đơn về sau là tìm ra ngay.
3. Tìm khi đang đứng ở một tab trạng thái khác thì đơn vẫn bị tab lọc mất, như khi tìm mã đơn hiện nay.
4. Mã TikTok / Lazada khách nhìn thấy có thể khác `return_id` / `reverse_order_id`; phải so một đơn thật.

## 9. Anh đã chốt (16/12/2026: "Duyệt, làm lát 1" — theo cột Đề xuất)

| # | Điểm | Đề xuất |
|---|---|---|
| 1 | Có làm không, phạm vi sàn | Làm, lưu cả ba sàn một lượt |
| 2 | Chỗ lưu | Bảng riêng, lưu mã đơn, không khóa ngoại tới `Order` (đổi ở vòng hai) |
| 3 | Lưu cả yêu cầu chỉ hoàn tiền và đã hủy | Có |
| 4 | Điền bù đơn cũ | Không |
| 5 | Dòng nhỏ "Mã yêu cầu hoàn" chỉ hiện khi tìm bằng mã đó | Có |
| 6 | Sửa kèm ô tìm Đối soát đơn hoàn nhận mã vận đơn hoàn | Có |

## 10. Chưa kiểm

- ~~Chưa gọi sàn đối chiếu `2612140TTDKJX6K` ↔ `261213R1B2GVN1`.~~ Đã xác nhận trên prod (mục 12).
- Chưa nhìn Seller Center của sàn nào; chưa xem mã thật của TikTok, Lazada. Trang tài liệu `search-returns` của TikTok không đọc được nội dung.
- Chưa đếm tỷ lệ đơn có từ hai yêu cầu: Hubsell chưa lưu mã nên không đếm được.
- Câu tìm mới đã đo kế hoạch ở máy dev với dữ liệu giả (mục 11.3), chưa đo trên prod.

## 11. Vòng hai — tác động ở quy mô lớn

Cách đo: schema riêng trên DB dev (đã xóa), 1,5 triệu đơn / 303 gian, shop lớn 330.000 đơn / 3 gian, đủ 18 chỉ mục của `Order`; bảng mã tới 10 triệu dòng. Mỗi câu đọc đo hai kế hoạch ("biết giá trị" và "kế hoạch chung"). Số mili giây là của máy dev, dùng để so với nhau, không phải số prod.

### 11.1. Thêm cột vào `Order` có hại không

Số prod (đọc bảng thống kê, 16/12): `Order` 1,71 triệu dòng, heap 1.002 MB + chỉ mục 774 MB, 18 chỉ mục; cộng dồn 1,85 triệu lượt chèn và **62 triệu lượt sửa (~34 lượt sửa mỗi đơn)**, 91 % là sửa rẻ (không đụng chỉ mục). Đây là bảng bị sửa nhiều nhất luồng đơn.

| Việc | Cột trên `Order` | Bảng riêng (bản đề xuất) |
|---|---|---|
| Thêm cấu trúc | Cột trống: tức thì. Chỉ mục: đọc cả bảng đơn, phải dựng tay ban đêm; bảng càng lớn càng lâu | Tức thì, không đụng `Order` |
| Ghi mã **cùng lúc** với lượt ghi trạng thái hoàn | ~0 thêm (1,06 so với 1,16 KB / đơn, trong sai số) | +0,23 KB / mã |
| Ghi mã **riêng** (đơn đã ghi trạng thái trước đó: 7 ngày đầu, mã thứ hai, quét bù) | 8,7 KB / đơn, cả 4.000 / 4.000 lượt phải sửa chỉ mục | 0,23–0,4 KB / mã |
| Đơn có hai mã | Mất mã cũ, hoặc phải dùng cột mảng + GIN | Đủ |
| Sổ cái Lãi/Lỗ | Không bị kích (cột không nằm trong danh sách của trigger) | Không bị kích |

**Kết luận:** lo ngại của anh đúng ở phần chỉ mục và phần ghi riêng; còn phần ghi thường ngày thì thêm cột gần như không tốn thêm, không nên nói quá. Bảng riêng vẫn hơn vì đủ mã và không đụng bảng đơn.

### 11.2. Chỗ vòng một sai hoặc thiếu

1. **Khóa ngoại tới `Order` không miễn phí.** Vòng một viết "không ghi vào `Order`". Đo 2.000 mã có khóa ngoại: 15,4 MB nhật ký ghi, so với 0,77 MB khi không có (Postgres khóa từng dòng đơn nên phải ghi lại trang của bảng đơn), và chậm 227 so với 26 ms. Nếu đơn vừa được sửa cùng lượt thì phần này nhỏ hơn nhiều.
2. **Lưu mã đơn thay cho id đơn.** `(channelId, orderCode)` đã là khóa duy nhất của `Order` và mã không nơi nào sửa. Nhờ vậy: ghi không cần đọc `Order`; đơn chưa có trên Hubsell vẫn lưu được mã; bớt một chỉ mục; sau này chia bảng `Order` theo tháng (đang hoãn, mốc tự chọn 5 triệu dòng) không vướng thêm một khóa ngoại.
3. **Không cần đọc trước rồi mới chèn.** Một câu `ON CONFLICT DO NOTHING` với 100 mã đã có: 500 trang đệm, 0 byte ghi; gian thường 5 mã: 25 trang, 0,3 ms.
4. **Phải ghi mã trước vòng xử lý từng đơn.** Luồng TikTok có nhánh để đơn sang lượt sau, và ném lỗi giữa vòng khi sàn quá tải; ghi trong vòng sẽ sót mã.
5. **Bốn đường máy chủ dùng chung bộ lọc đơn, không phải một:** danh sách, `/stats` (phiếu bốc hàng), `/pick-summary`, `/process-queue` (app "làm cả nhóm"). Sửa thiếu một chỗ thì bảng hiện 1 đơn còn nút làm hàng loạt ra số khác.
6. **`/lookup` hôm nay:** gõ mã lạ → hỏi lại sàn mọi gian của shop (nghỉ 90 giây). Có bảng mã thì trúng ngay, nên lát 2 **giảm** lượt gọi sàn.
7. **Lazada:** danh sách lẫn yêu cầu hủy; chỉ lưu loại có `lazadaReturnSolutionOf(ro) !== null`.

### 11.3. Câu tìm

| Câu (shop 330.000 đơn) | Thời gian | Trang đệm |
|---|---|---|
| Hôm nay, đếm "có chứa" (mỗi lượt tìm chạy ~7 câu cỡ này) | ~1.560 ms | ~37.000 |
| Hôm nay, lấy trang đơn, kế hoạch chung | ~1.650 ms | ~332.000 |
| Tra mã trúng, 10 triệu mã | 0,33 ms | 18 |
| Tra mã trượt, 3 gian / 60 gian | 0,3 / 3 ms | 13 / 273 |
| Sau khi trúng: đếm / lấy trang theo id | 0,06 / 0,4 ms | 10 / 18 |
| ⛔ Nối bảng mã vào cụm `OR` | ~1.610 ms | quét cả bảng mã |

Hai kế hoạch giống nhau ở mọi câu mới. Khi trúng mã, lấy thêm đơn có `orderCode` đúng bằng chuỗi gõ (đi khóa duy nhất) để hai loại mã trùng số không che nhau.

### 11.4. Nhịp ghi ở quy mô đích

Nay 265 gian sàn đang chạy; nhịp mặc định 10–60 phút → nhiều nhất ~38.000 câu / ngày. Ở 100.000 gian là 28–167 câu / giây nếu lượt nào cũng gửi lại mã cũ. Vì vậy nhớ mã vừa ghi trong RAM **ngay từ lát 1**; khi đó số câu đi theo số mã mới.

### 11.5. Thấy thêm, không đề xuất làm bây giờ

Cùng cách "khớp đúng trước" áp cho mã đơn và mã vận đơn sẽ đưa lượt tìm của shop lớn từ ~1,5 giây xuống dưới 1 ms. Prod mới có ~31 lượt tìm / ngày (2.032 lượt từ 12/10) nên chưa gấp, và đụng ô tìm mọi khách đang dùng.

### 11.6. Chưa chắc

- Số đo lấy từ dữ liệu giả ở máy dev; sau lát 1 phải đọc lại trên prod cỡ bảng, số câu ghi, kế hoạch của câu tra mã.
- ~~Vẫn chưa xác nhận `2612140TTDKJX6K` là `return_sn`.~~ Đã xác nhận (mục 12).

## 12. Lát 1 — lưu mã (16/12/2026)

Chỉ lưu mã. Khách chưa thấy gì khác, ô tìm chưa đổi, không thêm lượt gọi sàn.

| Phần | Ở đâu |
|---|---|
| Bảng `order_return_codes` (RLS bật, khóa ngoại chỉ tới `Channel`) | migration `20261216210000_order_return_codes`, model `OrderReturnCode` |
| Hàm ghi dùng chung | `backend/src/services/order-return-codes.ts`: `recordReturnCodes`, `normalizeReturnCode` (lát 2 dùng lại hàm này cho chuỗi khách gõ) |
| Gắn vào ba sàn | `integrations/{shopee,tiktok,lazada}/returns-sync.ts`: lượt quét, quét bù, hỏi theo đơn; luôn ghi trước vòng xử lý từng đơn |
| Xóa gian | `services/channel-delete.ts`: xóa mã từng lô trước khi xóa dòng gian |

- Mỗi tiến trình nhớ mã đã ghi trong 24 giờ, tối đa 100.000 mã (hai số tự chọn), nên mã cũ không gửi lại câu ghi. Khởi động lại thì mất phần nhớ, khóa chính vẫn chặn trùng.
- Ghi mã lỗi thì chỉ ghi log `[Return-codes]`, lượt đồng bộ chạy tiếp.
- Một gian vừa bị xóa dở rồi được nối lại có thể thiếu vài mã tới khi hết 24 giờ nhớ. Chấp nhận.

**Đã kiểm** (DB dev): `order-return-codes-db.test.ts` 9 / 9, gồm hủy rồi mở lại = 2 mã, chỉ hoàn tiền, đơn chưa có trên Hubsell, TikTok để đơn sang lượt sau, TikTok quá tải giữa lượt, yêu cầu hủy Lazada không lưu, hai luồng ghi cùng lúc, ghi lỗi, không đụng dòng đơn, xóa gian. `npm run build` sạch. Câu ghi 100 mã cũ 1,5 ms; xóa lô 1.000 mã 12–15 ms trong bảng 400.000 mã; hai kế hoạch đều đi khóa chính. Cả bộ test backend 4.003 đạt / 7 đỏ; cả 7 đỏ y hệt khi chạy với mã gốc (6 ca sổ cái trên DB dev + `no-module-state` ở `health-watch.ts` từ `0f481ca9`).

**Trên prod 21:18 16/12** (8 phút sau khi worker chạy bản mới, chỉ đọc):

- `2612140TTDKJX6K` → đơn `261213R1B2GVN1`: **đúng là `return_sn`**. Hết điểm chưa chắc ở mục 10 và 11.6.
- 5.629 mã: Shopee 484 (23 gian, đều 15 ký tự), TikTok 5.097 (44 gian, đều 19 ký tự) lúc 21:18; Lazada chưa có. Mọi mã đều trỏ tới đơn có trên Hubsell. 150 đơn có từ hai mã (~3 %).
- 76 câu ghi, trung bình 6,5 ms, lâu nhất 172 ms; 1,9 MB nhật ký ghi; bảng 1,3 MB. Log worker không có lỗi `[Return-codes]`.

**Chưa kiểm:** mã thật của Lazada (2 gian, chưa có yêu cầu nào trong lượt quét); trên Seller Center TikTok khách có thấy đúng dãy 19 số này không.

Câu kiểm lại:

```sql
SELECT c."channelName", count(*), min(length(r.code)), max(length(r.code))
FROM order_return_codes r JOIN "Channel" c ON c.id = r."channelId" GROUP BY 1;
SELECT "orderCode" FROM order_return_codes WHERE code = '2612140TTDKJX6K';
```

Lùi lại: quay lại bản mã trước là đủ, bảng để nguyên không ảnh hưởng gì.

## 13. Lát 2 — ô tìm nhận mã yêu cầu hoàn (16/12/2026)

Không migration, không gọi thêm sàn, không đổi giao diện. App dùng chung máy chủ nên không cần OTA.

| Đường | Dùng ở | Cách gắn |
|---|---|---|
| `GET /api/orders`, `/stats`, `/pick-summary`, `/process-queue` | Xử lý đơn hàng (web, app), Xuất Excel, thống kê bốc hàng, làm cả nhóm | `resolveReturnCodeSearch` (`services/order-list.ts`) điền `searchOrderIds` trước khi dựng bộ lọc; hai bản lọc Prisma và SQL cùng lọc theo id |
| `GET /api/warehouse/returns` | Đối soát đơn hoàn (web, app) | `orderIdsByReturnCode`; kèm sửa lỗi ô tìm không nhận mã vận đơn chiều hoàn |
| `GET /api/orders/lookup` | Ô quét, màn quét trên app | `returnCodeLookupIds`: sau ba mã cũ, trước khớp lỏng |

- Chỉ tra khi chuỗi gồm chữ và số, từ 10 ký tự (số tự chọn). Phải khớp đúng cả mã, không phân biệt hoa thường.
- Trượt mã thì chạy y câu tìm cũ. Trúng thì thay hẳn cụm "có chứa", kèm đơn có mã đơn đúng bằng chuỗi gõ.
- Ở Đối soát đơn hoàn, gõ mã yêu cầu hoàn vào **ô quét** rồi Enter là ghi "Đã nhận hàng" luôn, giống gõ mã đơn hiện nay.
- Đơn chỉ hoàn tiền tìm được ở Xử lý đơn hàng, không hiện ở Đối soát đơn hoàn (bảng đó chỉ có đơn chờ hàng về), như khi tìm mã đơn.

**Đã kiểm:** `order-search-return-code-db.test.ts` 9 / 9, gọi thẳng API: sáu đường ra cùng một đơn, gõ chữ thường / dính khoảng trắng, yêu cầu đã hủy, trùng số với mã đơn khác, nhân viên chỉ thấy gian được phân, mã của shop khác không ra. Cả bộ 4.012 đạt / 7 đỏ có sẵn như lát 1. Web local: gõ thử ở ba ô đều ra đúng.

**Rào kế hoạch** (`scripts/plan-fence.ts`, thêm 6 câu; shop 40.000 đơn, 1 triệu mã): tra trúng 13 trang, trượt 8, lấy trang theo id 9 / 43 (biết giá trị / kế hoạch chung), trần đặt 100.

**Trên prod 21:41 16/12** (chỉ đọc): chạy cùng câu tra trong phạm vi shop của khách, `2612140TTDKJX6K` ra một đơn, dưới 7 ms kể cả phần dò shop. Gõ mã đó bằng tài khoản công ty thì không ra đơn nào (không lộ sang shop khác), câu tra 0,05 ms / 5 trang. Bảng đã có 8.581 mã (Shopee 63 gian, TikTok 85 gian).

**Chưa kiểm:** chưa nhìn màn của chính khách; app trên máy thật. Lùi lại: quay lại bản mã trước.
