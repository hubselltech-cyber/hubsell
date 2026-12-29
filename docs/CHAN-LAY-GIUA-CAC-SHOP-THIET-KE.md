# Chặn lây giữa các shop — bản thiết kế

> 26/12/2026 ~14:10 viết thiết kế; anh duyệt cùng ngày ("Duyệt, làm đi"). **Lát 0 + lát 1 LIVE `ce2a429e` 23:50 26/12 (mục 11.6). Làn webhook BẬT từ 00:12 27/12 (`INGEST_DB_POOL=3`, mục 11.7), trần bộ gộp Supabase đã nâng 30 → 40. Còn phải theo dõi bằng bảng điểm ba ngày thường.** **Lát 2 (cổng công bằng theo shop) LIVE `eda62657` 01:03 27/12 và đang CHẠY BÓNG từ 01:06 27/12 (`REQUEST_GATE_MODE=shadow`: chỉ đếm, không giữ ai; mục 12.6). Chưa bật thật.** Lát 3–4 chưa làm.
> Bối cảnh và bảng điểm: `KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.15 (đo cú chậm 26/12) và 10.16 (vì sao sửa hoài vẫn chậm).

## 1. Bài toán

Hôm nay một shop làm việc nặng thì mọi shop chậm, và tin đơn từ sàn bị trả lỗi. Thiết kế này nhằm đúng ba cam kết:

1. **Tin đơn từ sàn không bao giờ xếp hàng sau báo cáo của khách.**
2. **Việc nặng của shop nào chỉ làm chậm shop đó.**
3. **Việc chạy hàng chục giây không nằm trong lúc khách chờ và không chiếm kết nối của web.**

Thiết kế này KHÔNG làm từng màn nhanh hơn. Màn tự nó chậm (danh sách Đơn hàng, báo cáo tài chính, Quảng cáo Shopee…) vẫn chậm với chính shop đó cho tới khi sửa theo bảng điểm (việc 2 ở mục 10.16).

## 2. Hiện trạng đã kiểm (26/12, 13:25–14:10)

| Điều | Số | Nguồn |
|---|---|---|
| Web có một bể kết nối dùng chung cho khách, webhook, báo cáo | 5 kết nối, chờ tối đa 30 giây; giao dịch chờ tối đa 2 giây | đọc mã `lib/prisma.ts`, `lib/db-url.ts` |
| Rào request nặng | chỉ gắn một đường dẫn (`finance.ts`, `apply-search`); không có trần theo shop | đọc mã `lib/request-ledger.ts` |
| Webhook ba sàn ghi `webhook_events` + xếp việc trong một giao dịch trên bể chung | `services/webhook-inbox.ts` (`recordOrderEvent`, `recordAuthEvent`) | đọc mã |
| Câu ghi `webhook_events` | 7,66 triệu lượt, trung bình 2,2 ms, chậm nhất 2,1 giây | `pg_stat_statements` |
| Nhịp webhook 11:00–14:10 thứ Bảy | 37.738 sự kiện (3,5 / giây); giây đông nhất 126; 413 giây có từ 10 sự kiện; 161 giây có từ 20 | đếm `webhook_events` theo giây |
| Kết nối qua bộ gộp Supabase (Session pooler, mỗi kết nối của máy khách giữ một kết nối Postgres) | đang dùng 14 (2 đang chạy lúc đo) | `pg_stat_activity` |
| Chia 14 kết nối | web 6 (Prisma 5 + hàng đợi 1), worker 8 (Prisma 5 + hàng đợi 2 + 1 kết nối nghe) | suy từ mã + số đếm; chưa đọc biến trên Render |
| Trần của bộ gộp | ô "Connection pool size" đang là 30 (mặc định của máy Small là 15); tối đa 400 máy khách | trang Database Settings của Supabase, đọc một lần |
| Trần của Postgres | `max_connections` 90, tổng đang mở ~24; `shared_buffers` 512 MB, `work_mem` 5 MB | SQL |
| Lượt chậm hôm nay "tự nó chậm" (chạy khi có tối đa một request khác) | 266 / 691 lượt ở 14 đường dẫn chậm nhất (38 %) | log web tới 13:28 |
| Lỗi hết kết nối (`P2028`) | 800–1.200 / ngày thường; ~90 % là webhook (đo 18/12) | mục 10.16, 10.12 |

Phần còn lại của lượt chậm (62 %) là chậm khi chạy chung với request khác. Đó là phần thiết kế này nhắm tới; em chưa tách được bao nhiêu trong đó sẽ hết.

## 3. Cách làm

Ba lớp, mỗi lớp giữ một cam kết:

| Cam kết | Lớp | Cơ chế |
|---|---|---|
| 1 | **Làn webhook** | Một bể kết nối riêng, nhỏ, chỉ đường nhận webhook dùng. Báo cáo có chiếm hết bể chính thì webhook vẫn có chỗ. |
| 2 | **Cổng công bằng theo shop** | Ngay sau bước đăng nhập: mỗi shop chỉ được chạy cùng lúc một số request nặng; cả tiến trình cũng có trần. Vượt trần thì request của CHÍNH shop đó xếp hàng, shop khác đi tiếp. |
| 2 (lưới cuối) | **Làn nhẹ** | Bể riêng cho các câu kiểm đăng nhập / gói / đếm thông báo. Chỉ làm nếu sau hai lớp trên bảng điểm còn cho thấy cần. |
| 3 | **Việc nặng rời request** | Nút "Áp giá vốn cho đơn cũ" và lượt đồng bộ trong quét mã tra đơn chuyển sang chạy nền, có tiến độ. |

Vì sao trần và hàng chờ đặt trong bộ nhớ của tiến trình web mà không trái nguyên tắc 5 của mô hình lớn (không giữ trạng thái trong RAM): thứ cần bảo vệ là bể kết nối, và bể kết nối là của từng tiến trình. Chạy nhiều máy web thì mỗi máy có bể riêng và cổng riêng, không cần đồng bộ với nhau. Đây là van an toàn, không phải khóa nghiệp vụ; mất khi khởi động lại là vô hại.

## 4. Ngân sách kết nối

| Bể | Hiện tại | Sau thiết kế |
|---|---|---|
| Web, bể chính | 5 | 5 (không đổi) |
| Web, làn webhook | — | 3 |
| Web, làn nhẹ (nếu làm lát 3) | — | 2 |
| Web, hàng đợi | 1 | 1 |
| Worker (Prisma + hàng đợi + nghe) | 8 | 8 (không đổi) |
| **Tổng** | **14** | **17, hoặc 19 nếu có làn nhẹ** |

Trần bộ gộp đang 30, trần Postgres 90: còn chỗ, không phải đổi cài đặt Supabase, không nâng máy. Rủi ro phải đo: mỗi kết nối thêm là một tiến trình Postgres giữ bộ nhớ, trong khi máy database 2 GB đã dùng một ít swap. Hai làn mới chỉ chạy vài dạng câu nên phần bộ nhớ giữ cho câu lệnh nhỏ; vẫn phải nhìn biểu đồ bộ nhớ Supabase trước / sau khi bật, và mỗi làn có công tắc tắt.

Không tăng bể chính: lúc nghẽn nặng nhất (13:19) đĩa database đã chạm trần, thêm câu chạy song song chỉ làm tệ hơn.

**Bổ sung 26/12 ~23:55, đo ngay sau lần deploy của chính hai lát này:** phía database có 26 kết nối qua bộ gộp (13 mở sau 23:49 của bản mới, 13 mở từ trước), bốn phút sau vẫn 26. Tức quanh lúc deploy, bản cũ và bản mới cùng giữ kết nối: 14 × 2 = 28, sát trần 30. Bật làn webhook 3 kết nối thì lúc deploy có thể cần tới (14 + 3) × 2 = 34, vượt trần; ở chế độ Session, kết nối vượt trần bị từ chối (em chưa thử thật trường hợp này, và chưa tách được 13 kết nối cũ là máy cũ chưa tắt hay bộ gộp còn giữ). **Vì vậy câu "không phải đổi cài đặt Supabase" ở trên là SAI cho lúc deploy: trước khi đặt `INGEST_DB_POOL` phải nâng ô "Connection pool size" từ 30 lên 40.** Đây là cài đặt, không tốn tiền; Postgres cho 90 kết nối. **Đã nâng lên 40 lúc ~00:08 27/12 (mục 11.7).**

## 5. Các lát

Luật chung: mỗi lát một công tắc bằng biến môi trường, mặc định TẮT, đường lui là xóa biến. Đẩy mã ngoài giờ bán. Em không tự đặt biến trên Render; từng lần đều hỏi anh.

### Lát 0 — Bảng điểm tự động

Lát đầu vì mọi lát sau nghiệm thu bằng nó. Hiện em đếm tay từ log và log chỉ giữ 7 ngày.

- **Làm gì:** web đếm theo giờ: tổng request, request từ 5 giây, lỗi hết kết nối (`P2028` + `P2024`), webhook bị trả 500, và các số của cổng (lát 2). Mỗi phút cộng dồn vào một bảng nhỏ `request_hourly_stats` (khóa: giờ + mã máy). Trang HQ Sức khỏe thêm một thẻ 14 ngày, có vạch đích.
- **Đổi database:** một bảng mới, bật RLS. Em trình câu SQL trước khi chạy.
- **Chấp nhận:** tiến trình chết thì mất tối đa một phút số đếm.
- **Nghiệm thu:** số một ngày trên thẻ khớp số em đếm tay từ log cùng ngày, lệch dưới 2 %.

### Lát 1 — Làn webhook

- **Làm gì:** `lib/prisma.ts` thêm `prismaIngest`, một `PrismaClient` riêng với `connection_limit = INGEST_DB_POOL`. `recordOrderEvent` và `recordAuthEvent` mở giao dịch trên nó; việc xếp vào hàng đợi đã đi chung giao dịch (`enqueue(…, { tx })`) nên không phải sửa gì thêm. Chỉ tiến trình web mở bể này.
- **Công tắc:** `INGEST_DB_POOL` trống hoặc 0 = dùng bể chính như hôm nay; đề xuất bật với 3.
- **Vì sao 3:** giây đông nhất 126 sự kiện. Một giao dịch gồm bốn lượt đi về tới database, em ước 10–15 ms (chưa đo), tức một kết nối chạy được 70–100 giao dịch / giây. Ba kết nối xử lý hết đợt 126 trong khoảng nửa giây, dưới hạn chờ 2 giây. Hai kết nối cũng vừa nhưng sát.
- **Phải kiểm trước khi code:** đo thời gian thật của một giao dịch webhook trên dev; đọc ba đường còn lại trong `routes/webhooks.ts` (payOS, Apple, MISA) xem có nên đi cùng làn.
- **Test:** chiếm hết 5 kết nối bể chính bằng câu ngủ 3 giây, `recordOrderEvent` vẫn phải xong dưới 1 giây. Cùng test đó với công tắc tắt phải đỏ, để chắc test bắt được lỗi.
- **Nghiệm thu:** dòng "Không ghi được vào hàng đợi bền" từ 800–1.200 / ngày xuống dưới 20 / ngày, ba ngày thường liên tiếp. Bộ nhớ database không tăng thấy rõ.
- **Không hứa:** lúc đĩa database chạm trần, chính câu ghi có thể chậm (từng thấy 2,1 giây). Làn riêng cho webhook một kết nối, không cho database nhanh hơn.

### Lát 2 — Cổng công bằng theo shop

- **Làm gì:** một cổng nằm ngay sau bước xác thực trong `requireAuth` (một chỗ, mọi đường dẫn có đăng nhập đều đi qua). Mỗi đường dẫn thuộc một lớp, khai trong một tệp `config/request-lanes.ts`:
  - **nhẹ** (không qua cổng): `auth/me`, `subscription/me`, đếm thông báo, danh sách gian, các luồng mở lâu.
  - **nặng** (qua cổng): danh sách và tra cứu đơn, in phiếu hàng loạt, `finance/*`, `analytics`, `dashboard`, `quang-cao/*`, đơn hoàn, thuế, nối kho, giá vốn, và `admin/*` của HQ.
  - còn lại là **thường**, không qua cổng.
- **Luật của cổng:** một shop chạy cùng lúc tối đa `S` request nặng; cả tiến trình tối đa `G`; HQ tối đa 1. Vượt trần thì xếp hàng theo shop; khi có chỗ, shop đang chạy ít nhất được vào trước. Chờ quá `W` giây, hoặc hàng của shop dài quá `Q`, thì trả 503 `SERVER_BUSY` kèm `Retry-After` (mã và cách trả đã có sẵn). Khách ngắt kết nối thì trả chỗ ngay.
- **Công tắc:** `REQUEST_GATE_MODE` trống = tắt · `shadow` = chỉ đếm "lượt này lẽ ra phải chờ", không giữ ai lại · `on`.
- **Chạy bóng trước:** ít nhất ba ngày, có ngày thường. Mỗi 10 phút một dòng log và ghi vào bảng điểm: đỉnh request nặng cùng lúc của một shop và của cả tiến trình, số lượt vượt trần, số shop dính. Bóng không giữ ai lại nên không đo được thời gian chờ thật; nó chỉ cho biết trần nào chạm bao nhiêu lần.
- **Test:** shop A bắn 20 request nặng, shop B bắn 1 thì B chạy ngay và A không bao giờ quá `S` cùng lúc; hết hạn chờ ra 503; ngắt kết nối trả chỗ; mọi tiền tố trong tệp lớp phải khớp một đường dẫn thật (không để mục chết).
- **Nghiệm thu sau khi bật:** trong một phút có shop chạy việc nặng, shop khác không có `auth/me` hay `subscription/me` từ 5 giây; số 503 của cổng dưới 0,1 % request; request từ 5 giây cả ngày giảm so với tuần trước (em không đặt trước con số, xem mục 7).

### Lát 3 — Làn nhẹ (có điều kiện)

- **Điều kiện làm:** sau khi lát 1 + 2 bật đủ ba ngày, bảng điểm còn từ 20 lượt `auth/me` + `subscription/me` từ 5 giây mỗi ngày. Không còn thì bỏ lát này.
- **Làm gì:** `prismaLight` (bể 2) cho đúng các câu của `requireAuth`, `requireChannel`, kiểm gói, đếm thông báo. Công tắc `LIGHT_DB_POOL`.
- **Vì sao để có điều kiện:** cổng đếm request chứ không đếm kết nối, một request nặng bắn nhiều câu song song vẫn có thể giữ nhiều kết nối. Làn nhẹ là lưới chắc chắn cho trường hợp đó, nhưng tốn thêm 2 kết nối và phải sửa năm chỗ gọi; chưa có số thì chưa làm.

### Lát 4 — Việc nặng rời request

**4a. Nút "Áp giá vốn cho đơn cũ"** (hôm nay 72,8 giây, quét mọi dòng đơn của shop, đi kèm cú nghẽn nặng nhất ngày).

- Bấm nút chỉ ghi một yêu cầu rồi trả lời ngay. Worker nhặt yêu cầu, chạy theo lô (từng gian, từng khoảng đơn), có nghỉ giữa các lô, mỗi lúc chỉ một shop. Trang Giá vốn hiện "đang áp, đã xong N dòng" và kết quả cuối như hiện nay.
- Dùng mẫu "ghi mốc xin, worker nhặt" đang chạy ở kéo danh mục (`requestProductSyncNow`), không nhét việc dài vào pg-boss (bẫy đã ghi).
- Chỉ đổi web và máy chủ, app không có nút này nên không cần OTA.
- Phải kiểm trước khi code: cỡ lô và nhịp nghỉ đo trên dev với shop giả 300.000 đơn; kết quả phải khớp từng dòng với cách chạy một lượt hiện nay.
- Đổi database: một bảng trạng thái nhỏ, trình SQL trước.

**4b. Quét mã tra đơn bị trượt** (hôm nay 60–114 giây vì đồng bộ lần lượt mọi gian ngay trong request). **→ ĐÃ CÓ SỐ + ĐÃ LÀM 29/12/2026: xem mục 13.7 (số), 13.8 (thiết kế), 13.9 (nhật ký). Hai gạch đầu dòng dưới là suy nghĩ lúc chưa có số, giữ để đối chiếu.**

- Chưa thiết kế được, vì chưa có số: bao nhiêu lượt "cứu quét" thật sự tìm ra đơn. Nếu phần lớn tìm ra thì rút ngắn chờ sẽ làm nhân viên kho quét hụt nhiều hơn; nếu phần lớn không ra (mã phân tuyến, tem hãng khác) thì khách đang chờ một phút vô ích.
- Bước đầu chỉ thêm một dòng đo (trượt → đồng bộ → có ra đơn không, mất bao lâu), đọc số ba ngày rồi trình hai hướng: giới hạn thời gian chờ, hoặc xin worker kéo rồi hỏi lại database theo nhịp.

Làm mới Dòng tiền và `sync-products` cũng gọi sàn ngay trong request; hai việc này vào lớp nặng của cổng, còn đưa ra nền là việc của bảng điểm (việc 2).

## 6. Số tự chọn và cách chốt

Các số dưới đây là mặc định em tự chọn, không có nguồn ngoài. Số của cổng chỉ chốt sau khi có dữ liệu chạy bóng.

| Số | Đề xuất | Căn cứ |
|---|---|---|
| Làn webhook | 3 kết nối | mục lát 1 |
| `S`, request nặng cùng lúc mỗi shop | 2 | app mở lạnh bắn 13 request (đo 18/12), khoảng một nửa là nặng; khi máy khỏe mỗi lượt dưới 1 giây nên hàng 6–8 lượt hết trong ~4 giây |
| `G`, request nặng cùng lúc cả tiến trình | 6 | bể chính 5; phần lớn request nặng chạy từng câu một |
| HQ | 1 | trang HQ 7–21 giây mỗi lượt, hai lần mở trùng hai cú nghẽn 26/12 |
| `W`, chờ tối đa | 25 giây | bằng hạn chờ đã dùng cho phát hành hóa đơn đơn lẻ (dưới mức trình duyệt cắt); hôm nay request đang chờ tới 54 giây |
| `Q`, hàng chờ tối đa mỗi shop | 30 | hai thiết bị cùng mở app lạnh là 26 request |

Cách chốt `S` và `G`: chọn mức mà trong giờ máy khỏe dưới 1 % request nặng chạm trần.

## 7. Giới hạn, nói trước

- **Không chữa được lúc đĩa database chạm trần.** Việc của worker và câu nặng của chính shop vẫn tranh đĩa với mọi người. Giảm đọc đĩa là việc 2 và bản vá giá vốn theo mã (đổi `keyed` 28/12).
- **Request tự nó chậm vẫn chậm với chủ của nó**: 38 % lượt chậm hôm nay thuộc loại này.
- **Shop bị xếp hàng sẽ thấy app của mình tải lần lượt** khi chính họ bắn nhiều request nặng. Đây là chủ ý: người gây tải chờ, không phải người khác.
- **Kỳ vọng:** lỗi hết kết nối về gần đích sau lát 1 (dựa trên số 18/12: ~90 % là webhook). Request từ 5 giây giảm một phần sau lát 2; em không đưa con số vì chưa tách được. Cả hai chỉ coi là đạt khi bảng điểm cho thấy.

## 8. Cố ý không làm

- Tăng bể chính, nâng máy database, nâng máy Render.
- Gộp lượt gọi trùng ở máy chủ (chưa có số, đã ghi là chưa làm).
- Đổi sang Transaction pooler (đụng cách Prisma giữ câu lệnh, rủi ro lớn hơn lợi).
- Sửa từng màn chậm: làm sau, theo thứ tự bảng điểm.

## 9. Anh cần chốt

1. Thứ tự lát 0 → 1 → 2 → (3) → 4a, 4b đo song song.
2. Lát 0: thêm một bảng nhỏ và một thẻ trên HQ Sức khỏe.
3. Lát 1: thêm 3 kết nối cho làn webhook (tổng 14 → 17 trên trần 30).
4. Lát 2: HQ chỉ chạy một request nặng mỗi lúc, tức trang HQ mở lần lượt từng phần khi bận.
5. Lát 4a: nút "Áp giá vốn cho đơn cũ" đổi thành chạy nền có tiến độ.

## 10. Ước lượng công

Ước của em, chưa có căn cứ đo: lát 0 một buổi; lát 1 một buổi rồi ba ngày đo; lát 2 hai ngày code rồi ít nhất ba ngày chạy bóng; lát 4a hai ngày; dòng đo của 4b một giờ.

## 11. Đã làm: lát 0 + lát 1 (26/12/2026 ~14:12–14:41 code + test; commit 15:21; LIVE `ce2a429e` 23:50 26/12 — anh: "Duyệt, làm đi", "Đẩy sau 23:00", "Làm nốt đi em")

### 11.1. Mã

| Tệp | Thay đổi |
|---|---|
| `backend/prisma/migrations/20261226150000_request_hourly_stats/` + model `RequestHourlyStat` | Bảng `request_hourly_stats`, khóa (giờ, mã máy), bật RLS. Bảng mới rỗng, tạo không khóa gì |
| `backend/src/lib/request-scoreboard.ts` (mới) | Bộ đếm theo giờ trong tiến trình web, không chạm database |
| `backend/src/services/request-scoreboard-store.ts` (mới) | Mỗi phút cộng dồn xuống bảng (một câu); đọc theo ngày giờ Việt Nam; tự xóa dòng quá 90 ngày |
| `request-ledger.ts`, `routes/webhooks.ts`, `app.ts`, `middleware/auth.ts`, `index.ts` | Các điểm móc: request xong · webhook ba sàn bị trả 500 · lỗi lọt tới bộ xử lý lỗi chung · chốt đăng nhập gặp database bận · bật nhịp ghi ở tiến trình web |
| `routes/admin-health.ts` | `GET /api/admin/health/scoreboard?days=14` (quyền `hq.health`) |
| `frontend/src/components/admin/request-scoreboard-card.tsx` (mới) + trang HQ Sức khỏe | Thẻ "Bảng điểm tốc độ", nằm trên thẻ "Câu lệnh đọc đĩa nhiều nhất" |
| `backend/src/lib/db-url.ts`, `lib/prisma.ts` | `ingestPoolSize`, `laneDatabaseUrl`, `prismaIngest`, `ingestLaneEnabled` |
| `backend/src/services/webhook-inbox.ts` | Hai giao dịch nhận sự kiện (`recordOrderEvent`, `recordAuthEvent`) mở trên `prismaIngest` |

Công tắc lát 1: `INGEST_DB_POOL` trên dịch vụ web. Không đặt = webhook dùng bể chính như hôm nay; lúc khởi động web in một dòng `[DB] Làn webhook BẬT / tắt`. Lát 0 không có công tắc (chỉ đếm và ghi một câu mỗi phút).

### 11.2. Khác bản thiết kế

1. **Lỗi hết kết nối đếm ở chỗ bắt lỗi**, không ở gốc Prisma: ba đường webhook của sàn, bộ xử lý lỗi chung, chốt đăng nhập. Lỗi bị một route tự nuốt rồi ghi log riêng sẽ không vào số đếm. Bước nghiệm thu "lệch dưới 2 % so với đếm tay" sẽ cho biết có sót không.
2. **Bảng chưa có cột của cổng** (lát 2); thêm khi làm lát 2.
3. **Thẻ chỉ đọc tới "bây giờ"**, ngày hôm nay còn trong đích thì ghi "Đang đo" chứ không ghi "Đạt".
4. **payOS, Apple, MISA để nguyên bể chính.** payOS và Apple xử lý nghiệp vụ ngay trong request (không phải ghi rồi xếp việc), không chuyển làn bằng một dòng được. MISA ghi một dòng rồi xếp việc nhưng lượng rất nhỏ.
5. **Chưa đo thời gian một giao dịch webhook** như mục lát 1 đã hẹn: database ở máy không đại diện cho độ trễ production. Cỡ làn 3 vẫn là ước; số thật đọc từ bảng điểm sau khi bật.

### 11.3. Đã kiểm

- **Ca chính của lát 1** (`webhook-ingest-lane-db.test.ts`, trên database dev): chiếm hết bể chính bằng câu ngủ 4 giây; một giao dịch trên bể chính thất bại `P2028` sau 2 giây, cùng lúc `recordOrderEvent` vẫn ghi `webhook_events` + xếp việc dưới 1,5 giây. Trả `webhook-inbox.ts` về bể chính thì chính test này đỏ với đúng câu lỗi của production ("Unable to start a transaction in the given time"); đã trả mã lại như cũ.
- **Bộ đếm và bảng:** 5 ca thuần + 3 ca trên database (hai lượt ghi cộng dồn, hai máy cộng lại, tách ngày theo giờ Việt Nam, database lỗi lúc ghi thì giữ số cho lượt sau, không cộng số của tương lai); `db-url` thêm 4 ca (đè `connection_limit` đặt tay trong chuỗi).
- **Nhóm liên quan trực tiếp** (bảng điểm, làn, webhook ba sàn qua app thật, đăng nhập, sổ request, hai rào cấu trúc): 11 tệp, 107 ca đạt.
- **Bộ test đầy đủ:** 4.539 đạt, 8 trượt. Tám ca trượt là tám ca đỏ sẵn ở 5 tệp đã ghi ngày 23/12 (`ads-rows-ledger-db` 2, `channel-delete-db` 3, `order-ledger-db` 1, `realized-pnl-ledger-db` 1, `label-template-http-db` 1); đã chạy lại riêng 5 tệp để đối chiếu.
- `tsc` máy chủ + web sạch, `npm run build` máy chủ đạt, `next build` web đạt (chạy lại sau lần chỉnh ghim cột), eslint sạch.
- **Chạy thật ở máy:** đường dẫn trả đúng số, thiếu token trả 401; sau một phút bộ đếm thật ghi một dòng xuống bảng.
- **Nhìn thẻ ở máy** với 14 ngày dữ liệu gieo (có ngày đạt, chưa đạt, hôm nay, ngày đo 9 giờ, số bảy chữ số): 1280 / 1440 / 1700 bản sáng, 1280 bản tối, 375 bản tối. Màn hẹp bảng cuộn ngang trong thẻ, cột Ngày đứng im, trang không tràn.

### 11.4. Chưa

- ĐÃ lên production 23:50 26/12 (mục 11.6). Làn webhook BẬT từ 00:12 27/12 (mục 11.7).
- Chưa xem thẻ trên production; chưa đối chiếu số của thẻ với số đếm tay từ log.
- Dữ liệu gieo để soi màn (mã máy `seed-local`) đã xóa khỏi database dev; hai máy chủ local đã tắt.

### 11.5. Trình tự lên production (chờ anh)

1. ✅ Đã đẩy 23:48 26/12, production lên bản 23:50 (mục 11.6). Trước bước 3 phải nâng trần bộ gộp Supabase 30 → 40 (mục 4, phần bổ sung).
2. Sau deploy: `/health` báo bản mới, log có dòng `[DB] Làn webhook tắt`, thẻ HQ có số sau một phút.
3. Anh nói rõ thì đặt `INGEST_DB_POOL=3` trên dịch vụ web (web khởi động lại khoảng nửa phút). Nhìn biểu đồ bộ nhớ database trước và sau.
4. Ba ngày thường liên tiếp: đọc thẻ, đối chiếu một ngày với đếm tay.

### 11.6. Lên production — LIVE `ce2a429e` 23:50 26/12/2026

**Lượt 23:05 (lịch tự động): KHÔNG đẩy.** Danh sách chờ đẩy lúc đó ngoài `0169aeb9` còn ba commit mã của Hubsell Packing (`d0f3209f`, `44e37dd3`, `34db6521`) và commit gộp `ce2a429e`; chốt chặn "những gì sẽ lên" không qua nên lịch tự dừng, đúng như anh đã chốt tối 26/12 ("chỉ push riêng phần này lên thôi").

**Lượt 23:47 (anh: "Làm nốt đi em"): đẩy riêng phần hai lát.**

- Kiểm trước khi đẩy: `origin/master` = `189c3ba0`; `ce2a429e` nối tiếp nó (đẩy thẳng, không ép); `git diff --name-only origin/master ce2a429e` đúng 25 tệp của `0169aeb9`; phần `backend/` ở `ce2a429e` y hệt `0169aeb9` (bản đã kiểm kiểu trên cây tạm); 11 tệp của phần Tính giá bán không trùng tệp nào của hai lát. `/health` trước khi đẩy: bản `78e3b22d`, 5 lượt 0,18–0,22 giây.
- 23:48:53 `git push origin ce2a429e:master`. Mười sáu commit còn lại trên máy (Hubsell Packing + ghi chép) KHÔNG đi theo.
- Migration `20261226150000_request_hourly_stats` xong 23:50:34 (bảng `_prisma_migrations`). 23:50:56 `/health` báo `ce2a429e`; trong lúc chờ 10 lượt đều 200, chậm nhất 0,39 giây.
- Sau khi lên: 20 lượt `/health` tới 23:52:55 đều 200, chậm nhất 0,36 giây.
- Bảng trên production: có RLS. Dòng đầu tiên của máy web mới, giờ 23h: 181 request lúc 23:52:38 → 251 lúc 23:53:38 → 370 lúc 23:54:38 (ghi đều mỗi phút); request chậm 0, lỗi hết kết nối 0, webhook bị trả lại 0.
- Web: tệp JS của `app.hubsell.vn/admin/health` đã có chữ "Bảng điểm tốc độ" lúc ~23:52. Mở trang HQ Sức khỏe thật ~23:55: thẻ hiện dòng "26/12 hôm nay · Đang đo", 478 request, 1 request chậm.
- Số kết nối lúc deploy: xem mục 4, phần bổ sung.

**Chưa kiểm:** dòng log `[DB] Làn webhook tắt` (chưa mở log Render); số của thẻ so với đếm tay từ log (phải có trọn một ngày, sớm nhất là ngày 27/12); làn webhook (còn TẮT).

**Việc chờ anh ở lượt này (nâng trần + đặt biến): anh đã cho làm đêm 26 → 27/12, xem mục 11.7.**

### 11.7. Bật làn webhook — 00:12 27/12/2026 (anh: "Làm đêm nay"; "Em làm cẩn thận nhé, phần này quan trọng")

Làm từng bước, đo sau mỗi bước. Mọi mốc giờ theo đồng hồ máy / đồng hồ database.

| Lúc | Việc | Số đo |
|---|---|---|
| 00:07–00:08 | Đo trước | `/health` bản `ce2a429e`, 0,18–0,24 giây; 14 kết nối qua bộ gộp, tổng 20 / 90; 472 sự kiện sàn trong 5 phút |
| ~00:08 | Supabase › Database Settings: "Connection pool size" 30 → 40, Save | Trang báo "Successfully updated pooler configuration" |
| 00:08–00:10 | Đo sau khi đổi trần | 14 lượt `/health` đều 200, chậm nhất 0,31 giây; vẫn 14 kết nối; sự kiện sàn vẫn vào (mới nhất 00:10:11); 0 lỗi hết kết nối |
| 00:11:42 | Render › dịch vụ web › Environment: thêm `INGEST_DB_POOL` = `3`, chọn "Save and deploy" (không dựng lại) | Deploy 25,7 giây, "Deploy succeeded" |
| 00:12:07 | Web mới khởi động | Log: `[DB] Làn webhook BẬT: bể riêng 3 kết nối (INGEST_DB_POOL)`; 00:12:12 "Your service is live" |
| 00:11:45–00:14:00 | Theo dõi lúc khởi động lại | 40 lượt `/health` (3 giây một lượt) đều 200, chậm nhất 0,33 giây |
| 00:14:32 | Đo lần 1 sau khi bật | 200 sự kiện sàn đã ghi từ 00:12:15 (82 trong 60 giây gần nhất; TikTok + Shopee đều có); máy web mới `…c5qd5`: 317 request, 0 lỗi hết kết nối, 0 webhook bị trả lại; 21 kết nối qua bộ gộp, trong đó 7 mở từ 00:11:40 |
| 00:14:56–00:18:13 | Theo dõi thêm | 45 lượt `/health` đều 200, chậm nhất 0,33 giây |
| 00:18:22 | Đo lần 2 | 521 sự kiện sàn từ 00:12:15 (88 trong 60 giây gần nhất, mới nhất 00:18:21); máy web mới: 923 request, 3 request chậm, 0 lỗi hết kết nối, 0 webhook bị trả lại; tổng kết nối database 29 / 90 |

- **Log Render** lọc "Unable to start" trong một giờ gần nhất: chỉ một dòng lúc 23:57:03 26/12 (trước khi bật, ở máy cũ `…dpfxw`). Bảng điểm giờ 23h của máy đó cũng ghi đúng 1 lỗi hết kết nối + 1 webhook bị trả lại: lần đối chiếu đầu tiên giữa thẻ và log, khớp (mới một dòng, chưa phải đối chiếu cả ngày).
- **Bộ nhớ database** (Supabase Observability, 60 phút tới 00:18): phần đang dùng ~620 MB, bộ đệm ~1,2 GB, không thấy bậc tăng sau 00:12. Đỉnh kết nối trong giờ là 34, rơi vào lúc deploy 23:50.
- **Không đụng gì khác:** chỉ thêm một biến trên dịch vụ web; worker không đổi; không sửa biến nào có sẵn.

**Điều chưa chứng minh:** tất cả số trên là giờ đêm, bể chính không bị chiếm. Làn riêng chỉ thật sự được thử khi ban ngày có báo cáo nặng chiếm bể chính. Nghiệm thu lát 1 vẫn như bản thiết kế: lỗi hết kết nối dưới 20 mỗi ngày trong ba ngày thường liên tiếp, đọc trên thẻ "Bảng điểm tốc độ" (ngày trọn đầu tiên là 27/12, Chủ nhật; ngày thường đầu tiên là 28/12).

**Đường lui:** xóa biến `INGEST_DB_POOL` trên dịch vụ web rồi "Save and deploy" (khoảng nửa phút), webhook quay về bể chính như trước. Trần bộ gộp 40 để nguyên, không cần lùi.

Ghi lúc 00:19 27/12.

## 12. Đã làm: lát 2 — cổng công bằng theo shop (27/12/2026 ~00:30–00:52 code + test; LIVE `eda62657` 01:03; chạy bóng từ 01:06 — anh: "Vậy thì làm luôn lát 2. Phần này cũng làm cẩn thận em nhé", "Đẩy và chạy thử")

Em đã đề nghị chờ số ba ngày của lát 1 rồi mới làm; anh chốt làm luôn. Mã mặc định TẮT nên có đẩy lên cũng chưa đổi gì; bật chạy bóng thì chỉ đếm.

### 12.1. Mã

| Tệp | Thay đổi |
|---|---|
| `backend/src/lib/request-gate.ts` (mới) | Lõi cổng, thuần: trần mỗi khóa + trần cả tiến trình, hàng chờ theo khóa, chọn người vào kế, hết hạn, hàng đầy, bỏ chờ; đọc `REQUEST_GATE_MODE` và năm trần từ biến môi trường |
| `backend/src/config/request-lanes.ts` (mới) | Bảng lớp của request: `heavy`, `hq`, còn lại không qua cổng |
| `backend/src/middleware/request-gate.ts` (mới) | Nối cổng vào Express: đếm lúc tới, chạy bóng / xếp hàng thật, trả 503, trả chỗ khi phản hồi đóng, một dòng log mỗi 10 phút |
| `backend/src/middleware/auth.ts` | Bước cuối của `requireAuth` gọi `admitAfterAuth` thay cho `next()` |
| `lib/request-scoreboard.ts`, `services/request-scoreboard-store.ts` | Thêm 11 số đếm của cổng; câu ghi dựng từ một danh sách cột `SCORE_FIELDS` |
| `prisma/migrations/20261227010000_request_gate_counters/` + model | 11 cột số nguyên mặc định 0 trên `request_hourly_stats` (bảng vài trăm dòng, thêm tức thì) |

Biến môi trường (dịch vụ web; đọc từng lượt, đường lui = xóa biến):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `REQUEST_GATE_MODE` | (trống) = tắt | `shadow` = chỉ đếm, không giữ ai lại · `on` = xếp hàng thật |
| `REQUEST_GATE_PER_SHOP` | 2 | Lượt nặng chạy cùng lúc của một shop (chủ shop và nhân viên chung một hàng) |
| `REQUEST_GATE_GLOBAL` | 6 | Lượt nặng chạy cùng lúc của cả tiến trình |
| `REQUEST_GATE_HQ` | 1 | Lượt chạy cùng lúc của trang HQ (mọi tài khoản HQ chung một hàng) |
| `REQUEST_GATE_WAIT_MS` | 25000 | Chờ tối đa rồi trả 503 |
| `REQUEST_GATE_QUEUE` | 30 | Hàng chờ tối đa của một shop; đầy thì trả 503 ngay |

### 12.2. Khác bản thiết kế (mục 5, lát 2)

1. **Bốn việc "chờ sàn" KHÔNG qua cổng:** làm mới Dòng tiền, `sync-products`, tra mã đơn, in phiếu hàng loạt. Bản thiết kế xếp tra cứu đơn và in phiếu vào lớp nặng. Lý do đổi: các việc này chạy 10–60 giây mà phần lớn là chờ sàn, không giữ kết nối database. Tính chúng vào 2 chỗ của shop thì mỗi lần mở app (app tự gọi làm mới Dòng tiền ~14 giây) các báo cáo khác của chính shop đó phải nối đuôi qua một chỗ còn lại, tức làm chậm khách bình thường mà database không nhẹ đi. Chúng thuộc lát 4.
2. **Chỉ hai lớp bị đếm** (`heavy`, `hq`). "Nhẹ" và "thường" không cần tách vì cả hai đều không qua cổng.
3. **Trang HQ** có hàng riêng (không dùng chỗ của shop nào) nhưng vẫn tính vào trần cả tiến trình.
4. **Số đếm chạy bóng là các bậc cộng dồn**, ghi theo giờ vào bảng điểm: lúc tới, cùng shop đã có ≥ 1 / 2 / 3 / 4 lượt đang chạy; cả tiến trình đã có ≥ 4 / 6 / 8. Nhờ vậy đọc một lần là so được nhiều mức trần, không phải chạy bóng lại. Kèm một dòng log mỗi 10 phút (`[Cổng bóng] …`) có đỉnh một shop và đỉnh cả máy.
5. **503** kèm `Retry-After: 5`, cùng mã `SERVER_BUSY` mà bước đăng nhập đã dùng từ 25/11.

### 12.3. Đã kiểm

- **Luật của cổng** (`request-gate.test.ts`, 14 ca): shop A chỉ 2 lượt một lúc trong khi shop B vào ngay; trong một shop ai tới trước vào trước; cả máy đủ lượt thì shop chưa chạy gì cũng chờ; có chỗ trống thì shop đang chạy ít nhất vào trước kể cả khi shop kia chờ lâu hơn; hết hạn chờ; hàng đầy từ chối ngay và không ảnh hưởng shop khác; khách bỏ khi đang chờ; bỏ sau khi đã vào; trả chỗ hai lần; HQ dùng trần riêng; chạy bóng không giữ ai.
- **Bảng lớp** (`request-lanes.test.ts`, 34 ca): từng đường dẫn chậm nhất 20–26/12 ra đúng lớp; việc nhẹ và việc của kho không bao giờ qua cổng; ranh giới tên (`/api/adsense`, `/api/administrator`); và mọi mục trong bảng phải ứng với một đường dẫn thật trong `app.ts` + `routes/` (đổi tên route mà quên bảng là test đỏ).
- **Qua HTTP thật** (`request-gate-http.test.ts`, 6 ca): shop A bắn 8 báo cáo thì đúng 2 chạy cùng lúc, shop B xong trong thời gian của một lượt, việc nhẹ của chính A không chờ; quá hạn ra 503 `SERVER_BUSY` + `Retry-After`; khách ngắt kết nối khi đang chờ không chiếm chỗ; HQ mỗi lúc một lượt; chạy bóng không giữ ai nhưng đếm đúng các bậc; tắt thì không đếm gì.
- **Chỗ nối với đăng nhập thật** (`request-gate-auth-wiring.test.ts`, 4 ca): token thật qua `requireAuth` thật tới đúng cổng của tiến trình; chủ shop và nhân viên của shop đó chung một hàng; đường dẫn có tham số vẫn nhận đúng lớp; token sai 401 và không tới cổng. Gỡ lời gọi cổng khỏi `requireAuth` thì 2 ca đỏ; đã trả mã lại.
- **Bảng điểm:** số đếm của cổng cộng dồn đúng theo giờ trên database dev.
- **Bộ test đầy đủ:** 4.620 đạt, 8 trượt = đúng 8 ca đỏ sẵn ở 5 tệp cũ. `tsc` + `npm run build` máy chủ đạt. Web không đổi.

### 12.4. Chưa

- ĐÃ lên production và đang chạy bóng (mục 12.6). Chưa bật `on`.
- Các trần 2 / 6 / 1 / 25 giây / 30 vẫn là mặc định tự chọn; chỉ chốt sau khi có số chạy bóng.
- Chưa rà từng màn web / app khi nhận 503 `SERVER_BUSY` ở đường dẫn báo cáo (chỉ gặp khi bật `on`). Phải rà trước khi bật thật.
- Chạy bóng không đo được thời gian chờ thật (không ai bị giữ lại); nó cho biết mỗi mức trần bị chạm bao nhiêu lượt.

### 12.5. Trình tự đề xuất (chờ anh)

1. Đẩy lát 2 trong khung 23:00–05:59 (migration thêm 11 cột, tức thì). Chưa đặt biến thì hệ thống y như cũ.
2. Anh nói rõ thì đặt `REQUEST_GATE_MODE=shadow` trên dịch vụ web (khởi động lại khoảng nửa phút). Chạy bóng ít nhất ba ngày, có ngày thường.
3. Đọc số (chỉ đọc):

```sql
select to_char(("bucketStart" + interval '7 hours')::date, 'DD/MM') as ngay,
       sum("gateHeavy") as nang,
       sum("gateOver1") as cung_shop_1, sum("gateOver2") as cung_shop_2,
       sum("gateOver3") as cung_shop_3, sum("gateOver4") as cung_shop_4,
       sum("gateBusy4") as ca_may_4, sum("gateBusy6") as ca_may_6, sum("gateBusy8") as ca_may_8
from request_hourly_stats group by 1 order by 1 desc;
```

   Với trần 2 lượt mỗi shop, số lượt lẽ ra phải chờ ≈ `cung_shop_2`; với trần 6 cả máy ≈ `ca_may_6`. Chọn mức mà trong giờ máy khỏe dưới 1 % lượt nặng chạm trần.
4. Rà màn web / app khi gặp 503, chốt trần, rồi xin anh bật `on`.

### 12.6. Lên production + bật chạy bóng — 01:01–01:10 27/12/2026 (anh: "Đẩy và chạy thử")

Master trên máy còn các commit Hubsell Packing chưa được phép lên, nên em đẩy bằng một nhánh tạm chỉ chứa phần chặn lây: `origin/master` (`ce2a429e`) + ba commit ghi chép chặn lây + lát 2, cherry-pick sạch, `tsc` trên cây đó đạt, các tệp chặn lây giống hệt master ở máy.

| Lúc | Việc | Số đo |
|---|---|---|
| 01:01:23 | Kiểm trước | Nhánh tạm `eda62657` nối tiếp `origin/master`; đúng 16 tệp của phần chặn lây; `/health` 0,17–0,22 giây |
| 01:01:38 | `git push origin day/chan-lay-lat-2:master` | `ce2a429e..eda62657` |
| 01:03:13 | Migration `20261227010000_request_gate_counters` xong | 11 cột `gate*` có trên production |
| 01:03:48 | `/health` báo `eda62657` | 16 lượt chờ đều 200 |
| 01:04:47 | Đo sau khi lên bản (cổng còn TẮT) | Máy web mới ghi bảng điểm bằng câu ghi mới, các cột của cổng bằng 0; sự kiện sàn 77 / phút; **32 kết nối qua bộ gộp lúc deploy** (trần cũ 30 đã bị vượt nếu chưa nâng lên 40) |
| 01:06:06 | Render › web › Environment: thêm `REQUEST_GATE_MODE` = `shadow`, "Save and deploy" | Deploy 25,8 giây; 01:06:37 "Your service is live"; log vẫn có `[DB] Làn webhook BẬT: bể riêng 3 kết nối` |
| 01:06:09–01:08:24 | Theo dõi lúc khởi động lại | 40 lượt `/health` đều 200, chậm nhất 0,33 giây |
| 01:08:49 | Đo cổng (máy web mới `…ctm74`, ~2 phút đầu) | 261 request; **35 lượt nặng qua cổng**; lúc tới, cùng shop đã có ≥ 1 / 2 / 3 / 4 lượt đang chạy: 16 / 8 / 1 / 0; cả máy đã có ≥ 4 / 6 / 8: 0 / 0 / 0; phải chờ 0; từ chối 0 (đúng là chạy bóng: không giữ ai); sự kiện sàn 82 / phút |
| 01:09:35–01:10:42 | Theo dõi thêm | 20 lượt `/health` đều 200, chậm nhất 0,31 giây |

- **Master ở máy** đã gộp bản vừa đẩy bằng commit hai cha `944737e3` (cây không đổi); nhánh tạm đã xóa. Các commit Packing vẫn chỉ nằm ở máy.
- **Nhận xét sớm, CHƯA phải kết luận:** trong 35 lượt nặng đầu tiên có 8 lượt (23 %) tới khi cùng shop đã có từ 2 lượt đang chạy, tức với trần 2 thì chúng phải chờ. Mẫu quá nhỏ (hai phút, giờ đêm) nhưng cùng hướng với nỗi lo ở mục 12.2 (mở app là bắn nhiều báo cáo một lúc): trần 2 mỗi shop có thể quá chặt. Chốt bằng số ban ngày.
- **Chưa kiểm:** dòng log `[Cổng bóng]` (mười phút mới in một dòng); số ban ngày; chưa rà màn web / app khi gặp 503 (chỉ cần trước khi bật `on`).
- **Đường lui:** xóa biến `REQUEST_GATE_MODE` trên dịch vụ web rồi "Save and deploy". Chạy bóng không giữ request nào nên không có gì phải lùi gấp.

Ghi lúc 01:11 27/12.

## 13. Theo dõi sau khi bật (27 → 31/12/2026) — lịch tự động, CHỈ ĐỌC

Anh Trung 27/12 ~01:15: "Phần này cần theo dõi thế nào thì đặt lịch." Hai thứ đang chạy trên production cần theo dõi: làn webhook (lát 1, bật thật từ 00:12 27/12) và cổng công bằng (lát 2, chạy bóng từ 01:06 27/12).

### 13.1. Lịch

| Lúc | Lượt | Việc |
|---|---|---|
| 13:30 Chủ nhật 27/12 | `hubsell-chan-lay-soi-27-12` | Soi an toàn sau buổi sáng đầu tiên có tải; ghi một dòng |
| 13:30 thứ Hai 28/12 | `hubsell-chan-lay-soi-28-12` | Như trên; ngày thường đầu tiên |
| 13:30 thứ Ba 29/12 | `hubsell-chan-lay-soi-29-12` | Như trên |
| 13:30 thứ Tư 30/12 | `hubsell-chan-lay-soi-30-12` | Như trên |
| 08:30 thứ Năm 31/12 | `hubsell-chan-lay-tong-ket-31-12` | Tổng kết: chấm lát 1, đối chiếu đếm tay một ngày, đề xuất trần cho lát 2 |

Chọn 13:30 vì vừa qua hai giờ cao điểm 08–10h và 13h (các cú nghẽn 26/12 rơi vào 08:43, 10:21, 10:29, 13:19), và không đụng lịch soi giá vốn 22:30. Lịch chạy trong ứng dụng Claude trên máy anh; ứng dụng đóng thì chạy khi mở lại.

### 13.2. Cách soi (mọi lượt)

1. `date` lấy giờ. Gọi `https://hubsell-backend-sg.onrender.com/health` 10 lượt, ghi mã trả về và lượt chậm nhất.
2. Supabase SQL Editor (dự án `jsysrzkznjgcifsixojr`, qua Chrome của anh), chạy lần lượt ba câu dưới. Cả ba chỉ đọc một bảng vài trăm dòng và `pg_stat_activity`.

**Câu A — theo ngày (giờ Việt Nam), 7 ngày gần nhất:**

```sql
begin; set transaction read only; set local statement_timeout='5s';
with h as (
  select "bucketStart" as b, sum("requests") r, sum("slowRequests") s, sum("poolTimeouts") p, sum("webhookRejected") w,
         sum("gateHeavy") g, sum("gateOver1") o1, sum("gateOver2") o2, sum("gateOver3") o3, sum("gateOver4") o4,
         sum("gateBusy4") b4, sum("gateBusy6") b6, sum("gateBusy8") b8, sum("gateQueued") q, sum("gateRejected") rj
  from request_hourly_stats
  where "bucketStart" > (now() at time zone 'utc') - interval '7 days'
  group by 1)
select string_agg(line, ' ## ' order by d desc) as ket_qua from (
  select (b + interval '7 hours')::date as d,
         to_char((b + interval '7 hours')::date, 'DD/MM') || ' gio~' || count(*) || ' req~' || sum(r) || ' cham~' || sum(s)
         || ' gio_cham_nhat~' || max(s) || ' loi_ket_noi~' || sum(p) || ' webhook_tra_lai~' || sum(w)
         || ' | cong: nang~' || sum(g) || ' cung_shop_1/2/3/4~' || sum(o1) || '/' || sum(o2) || '/' || sum(o3) || '/' || sum(o4)
         || ' ca_may_4/6/8~' || sum(b4) || '/' || sum(b6) || '/' || sum(b8) || ' cho~' || sum(q) || ' tu_choi~' || sum(rj) as line
  from h group by 1) t;
```

**Câu B — theo giờ, 36 giờ gần nhất (tìm giờ có lỗi):**

```sql
begin; set transaction read only; set local statement_timeout='5s';
select string_agg(line, ' ## ' order by b) as ket_qua from (
  select "bucketStart" as b,
         to_char("bucketStart" + interval '7 hours', 'DD HH24') || 'h req~' || sum("requests") || ' cham~' || sum("slowRequests")
         || ' loi~' || sum("poolTimeouts") || ' wh~' || sum("webhookRejected") || ' nang~' || sum("gateHeavy")
         || ' shop2~' || sum("gateOver2") || ' may6~' || sum("gateBusy6") as line
  from request_hourly_stats
  where "bucketStart" > (now() at time zone 'utc') - interval '36 hours'
  group by 1) t;
```

**Câu C — số kết nối lúc soi:**

```sql
begin; set transaction read only; set local statement_timeout='5s';
select 'bo_gop~' || count(*) filter (where application_name = 'Supavisor') || ' tong~' || count(*) || ' / ' || current_setting('max_connections') as ket_qua
from pg_stat_activity where backend_type = 'client backend';
```

Mẹo thao tác đã dùng được đêm 26 → 27/12: đặt câu vào ô bằng `window.monaco.editor.getModels()[0].setValue(…)`, bấm vào ô rồi Ctrl+Enter, đọc kết quả ở `[role="gridcell"]`; tab đang ở nền thì ô kết quả trả về rỗng, chụp màn hình tab đó một lần rồi đọc lại. Kết quả có dấu `=` có thể bị công cụ che, nên các câu trên dùng dấu `~`. Nếu hiện hộp "Potential issue detected" thì bấm Cancel, KHÔNG bấm "Run and enable RLS". Tab SQL có câu chưa lưu thì không tự đóng được: để nguyên và báo anh.

Cách đọc: `loi_ket_noi` = lỗi không lấy được kết nối database (đích dưới 20 mỗi ngày); `webhook_tra_lai` = tin của sàn bị trả 500; `gio_cham_nhat` = số request từ 5 giây của giờ đông nhất (đích dưới 30); `cung_shop_2` = số lượt nặng tới khi cùng shop đã có từ 2 lượt đang chạy, tức số lượt lẽ ra phải chờ nếu bật thật với trần 2 (tương tự cho 3, 4); `ca_may_6` = số lượt lẽ ra phải chờ với trần 6 cả tiến trình. `cho` và `tu_choi` phải bằng 0 chừng nào còn chạy bóng.

### 13.3. Ngưỡng báo động (mặc định em tự chọn) và việc phải làm

| Dấu hiệu | Ngưỡng | Ý nghĩa |
|---|---|---|
| `/health` | có lượt khác 200, hoặc lượt chậm nhất trên 2 giây | máy chủ có vấn đề |
| `loi_ket_noi` của hôm nay tới lúc soi | trên 100 | làn webhook không đỡ được (trước khi có làn: 800–1.200 cả ngày) |
| `webhook_tra_lai` của hôm nay | trên 20 | webhook vẫn bị trả lại dù đã có làn riêng |
| `cho` hoặc `tu_choi` | khác 0 | cổng không còn ở chế độ bóng |
| Kết nối qua bộ gộp (câu C) | từ 36 trở lên (trần 40), khi không có deploy trong 10 phút trước | sắp chạm trần |
| Bảng điểm | không có dòng nào của giờ hiện tại hoặc giờ trước | bộ đếm ngừng ghi |

Có dấu hiệu nào vượt ngưỡng: ghi đúng con số, báo anh NGAY ở đầu tin, kèm đường lui (xóa biến `INGEST_DB_POOL` hoặc `REQUEST_GATE_MODE` trên dịch vụ web Render rồi "Save and deploy", khoảng nửa phút). KHÔNG tự đổi biến, không tự sửa mã, không deploy.

### 13.4. Bảng kết quả

| Lượt soi | Ngày số liệu | Request | Chậm (giờ chậm nhất) | Lỗi kết nối | Webhook trả lại | Lượt nặng | Cùng shop ≥ 2 / 3 / 4 | Cả máy ≥ 4 / 6 / 8 | Kết nối bộ gộp | Ghi chú |
|---|---|---|---|---|---|---|---|---|---|---|
| 01:11 27/12 (em, lúc bật) | 27/12, 5 phút đầu chạy bóng, một máy | 625 | 1 | 0 | 0 | 94 | 12 / 4 / 2 | 2 / 0 / 0 | 24 | giờ đêm; 13 % lượt nặng chạm trần 2 |
| 13:35 27/12 (lịch tự động) | 27/12, 00h → 13:35 (cổng đếm từ 01:06) | 121.376 | 566 (11h: 140) | 0 | 0 | 10.149 | 2.387 / 1.542 / 890 | 1.772 / 1.144 / 951 | 17 | Chủ nhật, tải thấp hơn ngày thường. `/health` 10 lượt đều 200, chậm nhất 0,33 giây; tổng 23 / 90 kết nối; chờ 0, từ chối 0; không dấu hiệu nào vượt ngưỡng 13.3. ⚠️ Các cột của cổng bị ĐẾM DƯ, xem ghi chú dưới bảng |
| 15:15 28/12 (lịch tự động) | 27/12, cả ngày (24 giờ) | 247.247 | 1.463 (168) | **254** | **253** | 23.195 | 6.124 / 4.043 / 2.409 | 6.893 / 5.426 / 4.931 | – | ⚠️ Lỗi dồn sau 19h, xem ghi chú 28/12. Số cổng của ngày này BẨN từ 12:53 đến 16:57, không dùng cả ngày để chọn trần |
| 15:15 28/12 (lịch tự động) | 28/12, 00h → 15:15 | 172.925 | 1.669 (499) | 41 | 0 | 14.109 | 3.452 / 2.214 / 1.287 | 1.831 / 786 / 363 | 17 | Ngày thường đầu tiên. `/health` 10 lượt đều 200, chậm nhất 0,32 giây; tổng 23 / 90 kết nối; chờ 0, từ chối 0; không vượt ngưỡng 13.3 |
| 15:17 28/12 (em, lúc khách kêu chậm) | 28/12, 00h → ~15:17 | 173.303 | 1.784 (15h: 614) | **43** | 0 | 14.198 | 3.522 (≥ 2; chưa lấy 3 / 4) | 850 (≥ 6; chưa lấy 4 / 8) | chưa đo | ⚠️ Nghẽn 15:05–15:16, chi tiết `KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.17. Vượt đích 20 lỗi / ngày. 27/12 cả ngày: 254 lỗi, 253 webhook trả lại, đều ở giờ 22h (trùng giờ deploy, chưa tra) |
| 13:31 29/12 (lịch tự động) | 28/12, cả ngày (24 giờ) | 289.373 | 2.929 (15h: 685) | **51** | 5 | 26.084 | 7.051 / 4.531 / 2.594 | 3.633 / 1.473 / 756 | – | Lỗi ở ba giờ: 14h 2, 15h 41, 18h 8; cả 5 webhook trả lại ở 18h. Chờ 311, từ chối 0 (cổng bật thật từ 21:24). Quá đích dưới 20 lỗi / ngày |
| 13:31 29/12 (lịch tự động) | 29/12, 00h → 13:31 | 127.979 | 519 (10h: 204) | 0 | 0 | 9.141 | 2.538 / 1.545 / 815 | 1.079 / 122 / 0 | 19 | Ngày đầu cổng BẬT THẬT (4 / shop, 6 cả máy) + làn nhẹ. `/health` 10 lượt đều 200, chậm nhất 0,35 giây; tổng 25 / 90 kết nối; chờ 930, từ chối 3; không vượt ngưỡng (xem ghi chú 29/12) |

**⚠️ Ghi chú lượt 13:35 27/12 — số chạy bóng bị đếm dư, CHƯA dùng để chọn trần được:**

- Dấu hiệu: cả máy ≥ 6 là 78 / 1.469 lượt nặng ở giờ 11h, 184 / 1.403 ở 12h, rồi **761 / 761** ở 13h (các giờ 01–10h: 0,3–3,5 %), trong khi `/health` vẫn 0,2 giây. Tức số "đang chạy" không về 0 nữa.
- Nguyên nhân đã thử ra ở máy: `middleware/request-gate.ts`, chế độ `shadow` trả chỗ bằng `res.once("close", gate.observe(key))`. Khách ngắt kết nối lúc `requireAuth` còn chờ database thì `close` đã xảy ra TRƯỚC khi gắn, nên chỗ đó kẹt tới khi web khởi động lại. Thử 5 lượt ngắt sớm: `shadow` kẹt 5, `on` kẹt 0 (nhánh `on` có kiểm `res.destroyed`). Production: xem dòng "Rà lại" bên dưới.
- Ảnh hưởng: không giữ request nào của khách, không ảnh hưởng làn webhook. Nhưng các cột cùng shop và cả máy đều cao hơn thật, càng lâu không khởi động lại càng lệch. Chưa biết lệch bao nhiêu ở từng giờ.
- **Rà lại 13:40–13:45 27/12 (anh: "Rà kỹ lại trước khi sửa"), log web production, chỉ đọc:** không phải rò dần mà là MỘT cú lúc 12:53. Dòng `[Cổng bóng]` mỗi 10 phút: đỉnh cả máy 7–13 suốt 09:48–12:51, rồi từ 13:01 cả máy ≥ 8 ở 185 / 216 lượt và một shop (`…t3n21y`) luôn "đang chạy" 11–15 lượt. Lúc 12:53:04 máy nghẽn (27 request cùng chạy), log `[Đo request]` có 6 request cùng một lượt mở app của shop đó (`finance/analytics` ×2, `analytics`, `warehouse/returns`, `expenses`, `channels`) đóng ở đúng giây 5,2–5,3 với "chủ shop -", tức đóng khi `requireAuth` chưa xong. Khớp nguyên nhân thử ở máy. Trước 12:53 (máy `…ctm74` 01:06–10:42 và `…zvbx8` 11:00–12:52) không thấy dấu kẹt trong bốn giờ log đã xem (09:48 trở đi), nên số của các giờ trước 12h hôm nay dùng được; từ 13h trở đi thì hỏng.
- **Đã sửa ở máy 13:44 27/12, CHƯA đẩy:** `middleware/request-gate.ts`: tới cổng mà phản hồi đã đóng thì không qua cổng, không đếm; chạy bóng vẫn gọi `next()` như khi tắt, bật thật thì dừng. Rà thêm ra một lỗi cùng gốc ở chế độ `on` (chưa bật nên chưa xảy ra): lượt đã đóng vẫn bị xếp hàng rồi đếm thành "từ chối". Hai ca test mới trong `request-gate-http.test.ts` đỏ trước khi sửa (bóng kẹt 5 / 5; `on` đếm sai), xanh sau khi sửa; 26 ca của cổng + 34 ca bảng lớp đạt, `tsc` đạt. Chưa chạy bộ test đầy đủ.
- **Anh ~13:50 27/12: "Đẩy sau 23:00" → đã đặt lịch `hubsell-day-sua-cong-dem-du-27-12-23h05` (23:05 27/12).** Nhánh đẩy riêng dựng sẵn: `day/chan-lay-sua-dem-du` = `b8f6608c` = `origin/master` (`e6136e5e`) + một commit chỉ gồm hai tệp `middleware/request-gate.ts` và `request-gate-http.test.ts`; `tsc` trên cây đó đạt. Lịch có ba chốt chặn (khung 23:00–05:59; nhánh đúng `b8f6608c`, đúng hai tệp, nối tiếp `origin/master`; `/health` khỏe), đẩy xong thì chờ `/health` lên bản mới, gộp vào master ở máy bằng commit hai cha, ghi tiếp vào đây. Web khởi động lại là số kẹt về 0; số của cổng tính sạch từ lúc đó.
- **Bộ test đầy đủ (chạy hai lượt, 13:47 và 13:59):** 4.645 đạt, 10 trượt ở 7 tệp. 8 ca là 8 ca đỏ sẵn ở 5 tệp cũ (`ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`, `plan-overage`, `realized-pnl-ledger-db`). Hai ca đỏ thêm KHÔNG do bản sửa này (trả tệp cổng về bản cũ vẫn đỏ y như vậy): `label-template-http-db` (ô `itemSku` thừa trong mẫu vận đơn) và `pos-shift-db` (danh sách ca Bán tại quầy); lượt đầu còn một ca `reviewer-demo-topup` trượt, lượt sau đạt. Chưa tra hai ca đó, thuộc việc khác.
- **ĐÃ LÊN production 16:57 27/12 (ghi 17:04 27/12/2026):** anh cho đẩy cả `master` lúc 16:55 (không chờ 23:00), bản sửa này (`322378c7`) lên cùng lượt, `/health` báo `92e66116` lúc 16:57:44. Lịch 23:05 đã tắt, nhánh `day/chan-lay-sua-dem-du` đã xóa. **Số của cổng chạy bóng tính sạch từ lần khởi động lại 16:57 27/12.** Chi tiết lượt đẩy: `docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md` mục 26.
- Lịch soi 13:30 các ngày 28–30/12: ngày nào dòng `[Cổng bóng]` có "đỉnh cả máy" không tụt về dưới 10 thì bỏ số cổng của ngày đó. Lượt 31/12 chỉ đề xuất trần từ các ngày sạch.

**Ghi chú lượt 15:15 28/12 (lịch 13:30 chạy trễ, 15:14 mới bắt đầu):**

- **27/12 có 254 lỗi hết kết nối, 253 webhook bị trả lại, đều SAU 19h.** Lượt 13:35 còn 0 cả hai, câu B cho 0 ở mọi giờ tới hết 18h. Chưa biết giờ nào trong khoảng 19–23h và chưa biết nguyên nhân: công cụ cắt kết quả câu B ở 1.000 ký tự (mất từ 19h 27/12 trở đi), luật của lịch không cho chạy lại. Trong khoảng đó production có lượt đẩy Hubsell Packing lát 2 (LIVE 21:50) và một lượt lên máy chủ nữa quanh 22:08; mới chỉ là trùng khoảng giờ, chưa đối chiếu log.
- Hai số này cao hơn mức 100 / 20 của mục 13.3 nếu áp cho cả ngày 27/12 (ngưỡng đặt cho "hôm nay tới lúc soi"). Tới 15:15 28/12 không còn webhook nào bị trả lại.
- **28/12 đã có 41 lỗi hết kết nối, không lỗi nào là webhook bị trả lại**, tức đã quá đích dưới 20 của ngày. Chưa biết rơi vào giờ và đường nào. Giờ chậm nhất có 499 request chậm; cũng chưa biết là giờ nào vì câu B bị cắt.
- Tỷ lệ trên lượt nặng 28/12: cùng shop ≥ 2 / 3 / 4 = 24,5 % / 15,7 % / 9,1 %; cả máy ≥ 4 / 6 / 8 = 13,0 % / 5,6 % / 2,6 %. Chưa kiểm dòng `[Cổng bóng]` trong log để xác nhận ngày sạch.
- Lượt sau: đọc câu B từng đoạn dưới 1.000 ký tự (`.slice(0, 900)`, `.slice(900, 1800)`…) TRƯỚC khi đặt câu C vào ô, vì câu C thay mất kết quả cũ.

**★ 28/12/2026 tối — hiện trạng đã đổi, lượt soi các ngày 29–31/12 phải đọc theo đây** (chi tiết: `GIAM-TAI-DOC-DATABASE-THIET-KE.md` mục 13.10–13.14):

- Lát 3 (làn nhẹ) ĐÃ BẬT 20:51 28/12 (`LIGHT_DB_POOL=2`).
- Lát 2 (cổng theo shop) ĐÃ BẬT THẬT 21:24 28/12 theo lời anh ("Bật tối nay"): trần 4 mỗi shop, 6 cả máy, HQ 3. Chế độ và hai trần nay nằm ở bảng `platform_switches` (HQ → Sức khỏe → Công tắc vận hành), đè biến `REQUEST_GATE_MODE=shadow` còn trên Render. Vì vậy **ngưỡng báo động "`cho` / `tu_choi` khác 0 khi còn chạy bóng" của mục 13.3 KHÔNG còn áp dụng**: từ 21:24 28/12 cột `gateQueued` khác 0 là bình thường. Ngưỡng mới em tự đặt: `gateRejected` trên 0,1 % request trong ngày, hoặc thời gian chờ trung bình (`gateWaitMs` / `gateQueued`) trên 3 giây ở một giờ máy khỏe → báo anh kèm đường lui (chọn lại Chạy bóng ở HQ), lượt tự động KHÔNG tự đổi công tắc.

**Ghi chú lượt 13:31 29/12 (thứ Ba; soi theo hiện trạng mới: cổng bật thật, làn nhẹ bật):**

- **28/12 cả ngày: 51 lỗi hết kết nối, 5 webhook bị trả lại.** Theo giờ (câu B): 14h 2 lỗi, 15h 41 lỗi (cú nghẽn 15:05–15:16, 685 request chậm), 18h 8 lỗi + cả 5 webhook trả lại (403 request chậm). Giờ 18h trùng lượt đẩy `78e6c030` 18:13 và hai đợt dựng chỉ mục 18:26–18:28; mới là trùng giờ, chưa đối chiếu log. Mọi giờ khác 0. Ngày này KHÔNG đạt đích dưới 20.
- **29/12 tới 13:31: 0 lỗi hết kết nối, 0 webhook trả lại** ở cả 14 giờ. Request chậm 519, giờ đông nhất 10h (204), các giờ còn lại từ 69 trở xuống. Bảng điểm có dòng của giờ 13h.
- Tỷ lệ trên lượt nặng. 28/12: cùng shop ≥ 2 / 3 / 4 = 27,0 % / 17,4 % / 9,9 %; cả máy ≥ 4 / 6 / 8 = 13,9 % / 5,6 % / 2,9 %. 29/12: cùng shop 27,8 % / 16,9 % / 8,9 %; cả máy 11,8 % / 1,3 % / 0 %. Từ 21:24 28/12 cổng giữ thật nên cột "cả máy ≥ 8" về 0 là do trần 6, không so thẳng với các ngày chạy bóng được.
- Cổng bật thật, 29/12: 930 lượt phải chờ (10,2 % lượt nặng), 3 lượt bị từ chối = 0,002 % request, dưới ngưỡng 0,1 %. Thời gian chờ trung bình CHƯA đo: ba câu A / B / C không lấy cột `gateWaitMs`, luật của lịch không cho chạy câu khác. Chưa biết 3 lượt từ chối rơi vào giờ nào.
- Kết nối: bộ gộp 19 (hai lượt trước 17; thêm 2 của làn nhẹ), tổng 25 / 90. Chưa kiểm dòng `[Cổng bóng]` trong log.

### 13.5. Lượt tổng kết 31/12

1. **Lát 1 (làn webhook):** lấy `loi_ket_noi` và `webhook_tra_lai` của ba ngày thường 28, 29, 30/12 (câu A). Cả ba ngày dưới 20 lỗi là ĐẠT. Chưa đạt thì dùng câu B xem dồn vào giờ nào, và so `webhook_tra_lai` với `loi_ket_noi`: nếu lỗi còn lại không phải của webhook thì gốc nằm ở đường khác, ghi rõ, không đề xuất tăng cỡ làn.
2. **Đối chiếu thẻ với đếm tay** cho ngày 30/12: log web Render, khoảng `r=2026-12-29@17:00:00~2026-12-30@17:00:00` (mốc trong `r=` là giờ UTC), lọc `Unable to start a transaction`; cuộn nạp hết dòng rồi đếm theo `data-log-id` (cách làm ở tệp ghi nhớ `hubsell-khach-keu-app-cham-2026-12-23.md`). So với `loi_ket_noi` của 30/12. Lệch dưới 2 % (hoặc không quá 3 lượt khi số nhỏ) là khớp. Lệch nhiều thì ghi rõ, nguyên nhân có thể là lỗi bị một route tự nuốt (mục 11.2 điểm 1).
3. **Lát 2 (trần của cổng):** (⚠️ đọc ghi chú 13:35 27/12 ở mục 13.4 trước: chỉ dùng số của các ngày / giờ sạch.) cộng ba ngày thường. Tính tỷ lệ `cung_shop_2`, `_3`, `_4` trên `nang` và `ca_may_4`, `_6`, `_8` trên `nang`. Đề xuất trần mỗi shop = mức nhỏ nhất mà dưới 1 % lượt nặng chạm; nếu cả mức 4 vẫn trên 1 % thì nói rõ và đề xuất đo thêm bậc cao hơn thay vì đoán. Tương tự cho trần cả máy. Đây là đề xuất để anh chốt, KHÔNG tự đặt biến, KHÔNG bật `on`.
4. Nhắc việc còn phải làm trước khi bật `on`: rà từng màn web và app khi nhận 503 `SERVER_BUSY`.

### 13.7. Tra ba chỗ lỗi chưa rõ nguyên nhân (29/12/2026 14:34 → 14:38, anh: "Tra log đi"; chỉ đọc, chưa sửa gì)

Nguồn: log web Render, `request_hourly_stats` theo từng máy, `webhook_events`, `db_statement_samples`, đọc mã.

**(1) 22h ngày 27/12: 254 lỗi hết kết nối, 253 webhook trả lại. KHÔNG do deploy.**

- 253 lỗi nằm trọn trong hai giây 22:40:10–22:40:11, đều là webhook TikTok, trên máy `…pg2ql` đã chạy hơn nửa giờ. Phút đó chỉ có hai request chậm, bể chính không bị báo cáo chiếm. Lỗi thứ 254 chưa tìm ra dòng log.
- Một gian TikTok (`…42535`) bắn 332 sự kiện của 331 đơn trong khoảng bốn giây. Làn 3 kết nối ghi được 79, còn 253 cái chờ quá 2 giây (hạn mặc định của Prisma khi mở giao dịch) nên bị trả 500.
- **Không mất tin nào:** TikTok gửi lại sau hai phút; phút 22:42 có đúng 253 sự kiện của gian này, cả 332 dòng đều `SUCCESS`.
- Ở lượt gửi lại, chính làn đó ghi khoảng 150 sự kiện / giây, không lỗi. Lúc 22:40 chỉ được 14–32 / giây. **Chưa biết vì sao lúc 22:40 chậm hơn.** Ước "70–100 giao dịch / giây mỗi kết nối" ở mục 5 là quá lạc quan.
- Kết luận: làn riêng chặn được chuyện webhook chờ sau báo cáo, nhưng không chịu nổi một đợt dồn vài trăm sự kiện khi database trả lời chậm.

**(2) 18h ngày 28/12: 8 lỗi, 5 webhook trả lại. KHÔNG do deploy hay dựng chỉ mục.**

- Cả 5 webhook lỗi lúc 18:05:21, giữa cú nghẽn 18:01–18:05 (request chậm tới 105 giây), trước lượt đẩy 18:11 và trước đợt dựng chỉ mục 18:26. Hai máy web dựng sau đó không có lỗi nào. Ba lỗi còn lại cùng máy, chưa tìm ra dòng log.
- Lúc đó đĩa database chạm trần (mục 13.6 của `GIAM-TAI-DOC-DATABASE-THIET-KE.md`): đúng giới hạn đã nói trước ở mục 7.

**(3) 10:00–10:16 ngày 29/12: cổng có lượt chờ 24,5 giây, 3 lượt bị từ chối.**

- Hai đợt dồn: 10:06:21–10:07:13 (có lúc 42 request cùng chạy, khoảng tám shop mở app cùng lúc) và 10:14:04–10:14:39. Ba lượt từ chối là `finance/analytics` của hai shop, chờ đủ 25 giây.
- Suốt 15 phút đó shop `…o30wnl` quét mã không ra đơn; mỗi lượt trượt kéo theo một lượt đồng bộ mọi gian NGAY TRONG request, dài 88–140 giây, gần như nối đuôi nhau. Cả hai đợt dồn đều rơi vào lúc có một lượt đồng bộ như vậy đang chạy. **Đây là trùng giờ, chưa chứng minh là nguyên nhân:** cũng có lượt đồng bộ chạy mà không ai chậm.
- Database cả giờ 10h đọc 39,2 GB, ít hơn cùng giờ hôm trước (56,5 GB).

**★ Số của lát 4b nay đã có (quét mã tra đơn bị trượt), log 25/12 00:00 → 29/12 14:35:**

| Lượt `GET /api/orders/lookup` từ 40 giây trở lên | Số lượt | Tỷ lệ |
|---|---|---|
| Không ra đơn (404) | 136 | 91 % |
| Ra đơn (200 / 304) | 9 | 6 % |
| Lỗi máy chủ (500 / 503) | 4 | 3 % |
| **Tổng** | **149** | |

- Tức nhân viên kho đứng chờ một tới hai phút, và hơn 9 trên 10 lần vẫn không ra đơn. Hai shop chiếm gần hết: `…wtiicf` 76 lượt, `…o30wnl` 56 lượt.
- Giới hạn của số này: log chỉ ghi request từ 5 giây; mốc 40 giây là em tự chọn để tách lượt có đồng bộ, nên lượt cứu quét xong dưới 40 giây chưa được đếm.
- **Hai lỗi trong mã** (`routes/orders.ts`, đường `/lookup`): (a) thời gian nghỉ 90 giây tính từ lúc BẮT ĐẦU đồng bộ, mà đồng bộ dài hơn 90 giây, nên nghỉ bằng không; (b) giữa lúc đọc mốc nghỉ và lúc ghi mốc có một câu chờ database, nên hai lượt quét sát nhau cùng lọt qua và chạy hai lượt đồng bộ song song (khớp log: hai lượt cùng bắt đầu 10:10:42 và 10:10:47).
- Riêng phần đọc database của một lượt trượt cũng nặng: câu khớp lỏng trung bình 3,9 giây (26 lượt giờ 13h 29/12).

**Đề xuất, chờ anh:**

1. **Lát 4b (nên làm trước):** quét trượt thì trả lời ngay "chưa thấy đơn" và xin worker kéo gian ở nền, app hỏi lại sau ít giây; mỗi shop chỉ một lượt kéo một lúc. Bớt chờ vô ích cho kho và bớt một việc dài khỏi máy web.
2. **Webhook ghi theo mẻ:** gom các sự kiện tới cùng lúc vào một giao dịch (đã có sẵn khuôn `lib/group-commit.ts` ở phần video), thay vì mỗi sự kiện một giao dịch. Không gấp vì TikTok đã gửi lại đủ. Không đề xuất tăng cỡ làn hay kéo dài hạn chờ: đó là vá ngưỡng.

### 13.8. Lát 4b: quét mã trượt thì trả lời ngay, worker hỏi sàn ở nền (thiết kế chốt 29/12/2026 14:46; anh: "Làm lát 4b đi", "tuân thủ mô hình lớn, không làm kiểu vá")

**Vì sao cách cũ sai theo mô hình lớn (`KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 4, 5):**

- Khuôn K4 (trạng thái trong RAM): mốc nghỉ 90 giây nằm trong một `Map` của tiến trình web. Thêm máy web thứ hai là mỗi máy một mốc riêng.
- Khuôn K5 (vòng tuần tự): một request đi lần lượt mọi gian của shop, gọi sàn từng gian, giữ một chỗ của máy web 88–140 giây.
- Nguyên tắc 4 (việc nền là bản ghi bền, có người nhận): việc hỏi sàn sống trong request, khách ngắt mạng là mất.

Vì thế không sửa con số 90 giây. Bỏ hẳn việc gọi sàn trong request.

**Cách mới:**

1. **Xin quét sớm = một bản ghi trên gian.** Hai cột mới ở `Channel`: `fastSyncRequestedAt` (đang có người chờ, worker xong thì xóa) và `fastSyncServedAt` (lần gần nhất worker đáp một lượt xin). Một định nghĩa duy nhất ở `services/fast-sync-request.ts`.
2. **Worker đồng bộ đơn sẵn có làm việc này**, không thêm đường gọi sàn nào. Mỗi nhịp nó nhặt gian đang có người xin trước gian thường, chạy đúng lượt quét nhanh như mọi khi, đọc xong đơn và yêu cầu hoàn thì xóa mốc xin. Khóa `syncLockedAt` có sẵn bảo đảm mỗi gian chỉ một lượt một lúc, kể cả khi có nhiều worker.
3. **Số lượt gọi sàn giảm, không tăng.** Lượt quét sớm thay cho lượt quét thường kế tiếp (hạn kế được tính lại từ lúc xong). Cách cũ là gọi thêm ngoài lịch.
4. **Máy chủ web trả lời ngay.** Quét trượt → ghi mốc xin → trả 404 kèm `pending: true` và `retryAfterMs`. Màn quét hỏi lại bằng `recheck=1`: còn chờ thì chỉ tốn một câu đọc `Channel`; hết chờ thì tra lại đúng một lần và KHÔNG xin nữa.
5. **App cũ không biết hỏi lại** vẫn dùng được: câu lỗi nói rõ "khoảng một phút nữa quét lại mã này".

**Giới hạn, có hiện cho người dùng (nguyên tắc 3):**

| Số | Giá trị | Căn cứ |
|---|---|---|
| Khoảng cách tối thiểu giữa hai lượt quét sớm của một gian | 5 phút | Tự chọn: nửa nhịp quét gốc 10 phút, tức một gian bị quét trượt liên tục cũng chỉ bị hỏi sàn tối đa khoảng gấp đôi bình thường. Tính từ lần đồng bộ đơn thành công gần nhất hoặc lần đáp gần nhất, nên gian đang lỗi kết nối cũng bị chặn. Gặp giới hạn thì câu trả lời nói "vừa hỏi sàn cách đây N phút". |
| Màn quét chờ tối đa | 120 giây | Tự chọn: worker nhặt việc mỗi 20 giây, cộng một lượt quét. Lượt đồng bộ cũ dài nhất đo được là 140 giây nhưng đi lần lượt từng gian; nay các gian chạy song song. Quá hạn thì báo "sàn trả lời chậm, quét lại sau ít phút". |
| Mốc xin coi là treo, xin lại được | 15 phút | Bằng hạn khóa mồ côi của worker (`LOCK_STALE_MS`). |
| Nhịp màn quét hỏi lại | 5 giây | Tự chọn: nhỏ hơn nhịp nhặt 20 giây của worker thì không nhanh thêm. |

**Đường lui:** công tắc `SCAN_RESCUE` ở HQ → Sức khỏe → Công tắc vận hành. Chọn "Tắt" thì quét trượt chỉ trả lời từ dữ liệu đang có, không xin worker.

**Đo (nguyên tắc 7):** dòng log `[Cứu quét]` ở web (trượt → xin mấy gian; tra lại ra đơn hay không, chờ bao lâu) và `[Quét sớm]` ở worker (chờ nhặt bao lâu, đọc xong sau bao lâu). Trên bảng điểm: số lượt `/api/orders/lookup` từ 40 giây phải về gần 0.

**Cố ý không đổi:**

- Đơn đã thấy nhưng chưa có tin hoàn: máy chủ vẫn hỏi sàn đúng một đơn đó ngay trong request (hai lượt gọi, nghỉ 5 phút mỗi đơn). Đây là việc khác, nhỏ và có trần; chưa có số nói nó gây chậm.
- Câu khớp lỏng (trung bình 3,9 giây ở shop lớn): giữ nguyên, mỗi lượt trượt vẫn chạy hai lần như cũ (lúc quét và lúc tra lại).
- Chế độ Quét nhiều của app (`fast=1`): vẫn không hỏi sàn.

**Đổi database (trình trước, áp khi đẩy):** hai cột `TIMESTAMP` cho phép trống trên `Channel` và một chỉ mục một phần chỉ chứa gian đang có người xin. Không ghi lại dòng nào; bảng `Channel` nhỏ nên dựng chỉ mục trong tích tắc.

### 13.9. Nhật ký lát 4b ở máy (29/12/2026 14:40 → 15:19; chưa lên production tại thời điểm ghi mục này)

**Tệp:**

| Tệp | Việc |
|---|---|
| `backend/prisma/migrations/20261229150000_channel_fast_sync_request/` | Hai cột `Channel.fastSyncRequestedAt`, `fastSyncServedAt` + chỉ mục một phần `Channel_fastSyncRequestedAt_idx` |
| `backend/src/services/fast-sync-request.ts` (mới) | Một định nghĩa: gian đứng ở đâu, xin, trạng thái, worker đáp, câu trả lời khi không ra đơn, công tắc |
| `backend/src/routes/orders.ts` | Đường `/lookup`: bỏ hẳn gọi sàn + mốc nghỉ trong RAM; thêm `recheck=1`, thân 404 có `pending` / `retryAfterMs` |
| `backend/src/workers/order-auto-sync.ts` | Nhặt gian có người xin trước gian thường; đáp ngay sau khi đọc xong đơn + yêu cầu hoàn (ba nhánh sàn) + lưới đỡ cuối lượt |
| `backend/src/lib/runtime-switches.ts`, `runtime-switch-spec.ts` | Công tắc `SCAN_RESCUE` (trống = bật · `off` = tắt), hiện ở HQ → Sức khỏe → Công tắc vận hành |
| `frontend/src/lib/scan-rescue.ts`, `hubsell-mobile/src/lib/scan-rescue.ts` (mới, hai bản giống hệt) | Luật chờ rồi hỏi lại phía máy khách, thuần |
| `frontend/src/components/orders/scan-return-box.tsx` | Ô quét không đứng chờ: mã lạ có thông báo riêng ở góc màn, có kết quả thì tự đổi và tự nhận hàng |
| `hubsell-mobile/src/screens/ScanScreen.tsx` | Trạng thái "Chưa thấy đơn, đang hỏi lại sàn" + nút "Quét mã khác" |

**Kết quả kiểm (đã chạy thật, 29/12):**

- Test mới: luật thuần + hàng rào 18 ca; đường tra mã trên database dev 14 ca; worker đáp lượt xin (chạy `processChannel` thật, hàm gọi sàn Lazada thay bằng hàm giả) 6 ca; máy khách 7 ca ở web + 7 ca ở app. Thử gỡ từng mắt xích trong worker (lưới đỡ cuối lượt, điểm đáp sau khi đọc xong) thì test đỏ đúng chỗ.
- Bộ đầy đủ máy chủ: 4.938 đạt / 9 trượt. Tám ca trượt là tám ca đỏ sẵn (mục 11.4). Ca thứ chín ở `plan-overage.test.ts` ("HQ miễn…") KHÔNG do lát này: test dùng gói thử hết kỳ 20/12/2026 và đồng hồ thật, nên từ khi quá hạn ân hạn nó báo `EXPIRED`. Chưa sửa (thuộc phần phí vượt).
- `tsc` máy chủ + web + app đạt; `npm run build` máy chủ đạt; `next build` đạt; thư viện web 197 ca, app 419 ca đạt.
- Chạy thật ở máy (máy chủ vai `web`, không worker, không gọi sàn; worker đóng vai bằng `serveFastSyncRequest`): tra trượt trả lời sau 39 mili giây (production cũ: 88–140 giây). Web: quét hai mã lạ liên tiếp, ô quét rảnh ngay; đơn về thì thông báo đổi thành "Đã thấy đơn…" và đơn được nhận; mã không có thì ra câu dứt khoát. App (bản web của app, 375 px, mã dài 36 ký tự): panel chờ → tự đổi sang đơn; bấm "Quét mã khác" thì lượt chờ cũ dừng, không gọi máy chủ thêm.

**Chưa kiểm / giới hạn:**

- Chưa chạy với worker thật gọi sàn thật ở máy (database dev mang gian thật, không cho worker local gọi sàn). Phần worker dựa vào test có hàm giả; lượt thật đầu tiên là trên production, soi bằng dòng `[Quét sớm]`.
- App chưa thử trên điện thoại thật; chưa soi nền tối trên app (bản web của app không theo chế độ tối giả lập).
- Đồng hồ máy web và máy worker lệch nhau vài giây thì một lượt xin sát lúc lượt quét bắt đầu có thể được đáp bởi lượt kế thay vì lượt này: thừa một lượt quét, không sai dữ liệu.

**App đã OTA 15:26 29/12/2026 (anh: "Em cứ tự OTA và đặt các biến môi trường nhé. chỉ cần ghi nhớ lại là được"):**

- Kênh production, chỉ runtime 1.6.2 (bản khách đang dùng), nhóm `03c5412d`. Rút lại = republish nhóm trước `1c7f3818`.
- Dựng từ nhánh ở máy `ota/1.6.2-quet-ma-hoi-lai-san` (`2025ce09` = `6fa4f98c` + đúng một commit màn quét), cây sạch tạm, `--clear-cache`. Soát gói: 228 tệp nguồn của cả hai hệ máy trùng từng chữ với cây, đủ 28 màn.
- App mới gặp máy chủ cũ thì chạy như trước (máy chủ cũ không trả `pending`), nên OTA trước khi đẩy máy chủ là an toàn.
- Runtime 1.6.3 (chờ Apple duyệt), 1.6.1, 1.6.0 chưa có bản này: máy chủ trả câu "khoảng một phút nữa quét lại mã này" cho app cũ.

**Hẹn đẩy máy chủ + web: 23:05 29/12/2026** (ngoài giờ bán; migration có `ALTER TABLE "Channel"`, cần khóa bảng trong tích tắc nên không đẩy lúc đang có báo cáo dài chạy). Nhánh đẩy riêng `day/lat-4b` = `3dfb734c` + `05b6eb50` trên `origin/master` `90a1a09c`, đã `tsc` trên chính cây đó. Phiên chính tự đẩy bằng đồng hồ nền; lịch dự phòng `hubsell-day-chan-lay-lat-4b-29-12-23h05` chạy 23:45. Kết quả đẩy ghi ở mục 13.10.

### 13.11. Tin đơn bị trả lại khi một gian dồn sự kiện: ĐO trước, CHƯA đổi cách ghi (29/12/2026 15:28 → 15:35)

**Vì sao chọn việc này làm kế:** theo bảng điểm, 253 trên 254 lỗi hết kết nối của ngày 27/12 và 5 trên 8 của ngày 28/12 là tin đơn bị trả lại (mục 13.7). Đây là nguồn lỗi lớn nhất còn lại.

**Vì sao KHÔNG đổi cách ghi ngay:** đường nhận tin đơn là chỗ sai một lần là mất hoặc nhân đôi đơn. Hỏng hiện nay là hỏng lành (sàn gửi lại, 27/12 không mất tin nào). Ngày 01/01 là ngày sale, anh vắng tới 03/01. Đổi đường ghi tin đơn không người trông ngay trước ngày cao điểm là rủi ro lớn hơn lợi ích. Lượt này chỉ thêm thước đo và dựng lại sự cố ở máy để lần sửa có số.

**Đo ở máy (database dev, làn 3 kết nối, một gian dồn 332 sự kiện cùng lúc):**

| Mỗi giao dịch mất | Ghi được | Bị từ chối (P2028) | Thời gian |
|---|---|---|---|
| ~2 mili giây (database ở máy, nhanh) | 332 | 0 | 0,2 giây |
| ~30 mili giây (giả lập chậm 20 mili giây mỗi dòng) | 312 | 20 | 2,0 giây |
| ~77 mili giây (giả lập chậm 60 mili giây mỗi dòng) | 130 | 202 | 2,1 giây |

- Dựng lại đúng dạng production tối 27/12 (ghi 79, từ chối 253). Luật rút ra: **sức chứa một đợt dồn = số kết nối của làn × 2 giây ÷ thời gian một giao dịch.** Hai giây là hạn mở giao dịch mặc định của Prisma, không phải số ai chọn. Từ 79 lượt ghi được suy ngược: lúc đó mỗi giao dịch mất khoảng 75–100 mili giây.
- Mọi lượt bị từ chối đều chờ đúng 2 giây rồi lỗi; không lượt nào lỗi trong lúc đang ghi.

**Số phía database production (bảng mẫu câu lệnh theo giờ, chỉ đọc):**

- Câu ghi `webhook_events` không nằm trong nhóm câu tốn thời gian nhất của giờ nào: bản thân nó rẻ.
- Câu "ghi đè việc đang chờ cùng khóa" của hàng đợi (`upsertQueued` → `boss.upsert`) thì đắt: 27/12 22h 3.016 lượt, trung bình 52,9 mili giây, đọc 252 MB; 29/12 10h 1.348 lượt, trung bình 76,4 mili giây, đọc 615 MB. Hai nơi gọi: ghi tin đơn Shopee có mã vận đơn khi đơn đó đã có việc đang chờ (`services/webhook-inbox.ts`, chạy NGAY TRONG giao dịch của làn), và đối soát tồn sau khi đẩy (`integrations/shopee/inventory-sync.ts`). Chưa tách được mỗi nơi bao nhiêu lượt.
- Hệ quả: một đợt dồn tin đơn Shopee rơi vào nhánh này thì mỗi giao dịch mất hơn 50 mili giây, tức làn chỉ chứa được khoảng 100 sự kiện trong 2 giây. Đợt dồn 27/12 là TikTok (không có nhánh này), nên vì sao lúc đó giao dịch mất 75–100 mili giây vẫn CHƯA biết.

**Đã làm (chỉ đo, không đổi hành vi):** `backend/src/lib/ingest-meter.ts` + gắn vào `recordOrderEvent` / `recordAuthEvent`. Mỗi 10 phút tiến trình web in một dòng:

`[Làn webhook] 10 phút: N sự kiện · lỗi X · chờ kết nối tb / đỉnh · giao dịch tb / đỉnh · cùng lúc nhiều nhất M · giây dồn nhất HH:MM:SS có K sự kiện (gian …xxxxx: k)`

Đợt dồn kế tiếp sẽ cho biết nghẽn ở chờ kết nối hay ở bản thân giao dịch, và gian nào dồn. Test: 4 ca thuần; 50 ca webhook + hàng đợi sự kiện sẵn có vẫn đạt.

**Hướng sửa đề xuất, chờ anh duyệt sau ngày 03/01 (chưa code):**

1. **Tách câu ghi đè đắt ra khỏi giao dịch của làn** hoặc làm nó rẻ đi. Muốn rẻ đi cần xem kế hoạch chạy của câu `boss.upsert` trên bảng hàng đợi (đọc 250–600 MB mỗi giờ là dấu hiệu quét rộng). Lưu ý đã có lệnh cấm tự thêm chỉ mục bảng hàng đợi, nên việc này phải trình riêng.
2. **Ghi theo mẻ có trần và công bằng theo gian:** các sự kiện tới cùng lúc vào chung một giao dịch (khuôn `lib/group-commit.ts`), số mẻ chạy cùng lúc không quá số kết nối của làn, và mỗi gian một hàng riêng để một gian dồn không bắt gian khác chờ. Sự kiện chờ trong hàng của ứng dụng với hạn rõ ràng, thay vì chờ 2 giây mặc định của Prisma.
3. Không đề xuất tăng cỡ làn hay kéo dài hạn 2 giây: đó là chỉnh số, không đổi được luật sức chứa ở trên.

Thứ tự em đề nghị: đọc dòng `[Làn webhook]` qua ngày 01/01 → làm (1) nếu số xác nhận → rồi mới (2).
