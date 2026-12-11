# Lớp đọc sàn ở quy mô lớn — thiết kế lại (bản 2, 18/10/2026 đêm — anh chốt; Pha A ĐÃ ĐO xong 7 giả thuyết, xem 3b; Pha B "Nền" ĐÃ CODE 19/10, xem 5b; Pha C lát 1 "đọc bóng đơn" chạy thật 19/10, xem 5c; lát 2 "ghi Order" ĐÃ CODE 19/10, xem 5d — ĐÃ BẬT gian ANO 28/10 21:42, xem 5c.3)

> Bản 1 (18/10 tối) bị anh Trung bác đúng: nó vẫn là mô hình cũ ("quét cửa sổ thời gian,
> có trần trang, chạm trần thì cắm cờ") được sửa cho đỡ hỏng. Bản 2 đổi mô hình.
> Mốc anh đặt: **một shop 4.000 đơn/ngày là bình thường**, hệ thống 50.000 gian; và
> **không làm điều gì chưa chắc** — mọi quyết định dựa trên điều đã kiểm hoặc có thí nghiệm kèm tiêu chí đạt.

## 0. Bản 1 sai ở đâu

| Bản 1 | Vì sao chưa đủ |
|---|---|
| Giữ "trần trang + cờ `truncated`", thêm con trỏ tiếp | Vẫn chấp nhận một lượt đọc KHÔNG TRỌN rồi đoán phần thiếu. Shop 4.000 đơn/ngày thì lượt nào cũng không trọn. Phải thiết kế để **không bao giờ có lượt không trọn**, chỉ có "đang trễ bao nhiêu". |
| Mốc vét dựa vào thứ tự sàn trả về | Shopee không cho chọn thứ tự, TikTok chưa kiểm. Thiết kế đúng **không được phụ thuộc thứ tự**. |
| Nạp 90 ngày gian mới vẫn là một lượt trong suất worker | 4.000 đơn/ngày × 90 ngày = 360.000 đơn ≈ 3.600 trang danh sách + 7.200 lệnh chi tiết Shopee ≈ 11.000 lệnh. Đây là **một công việc dài có tiến độ**, không phải một lượt quét. |
| Vẫn quét mọi gian mỗi 10 phút | 50.000 gian × 6 lượt/giờ × ≥3 lệnh ≈ 250 lệnh/giây chỉ để hỏi "có gì mới không" cho gian phần lớn đang vắng. Không quota nào chịu nổi, dù mã có sạch tới đâu. |
| Trần theo app nằm trong RAM từng tiến trình | Thêm worker là trần nhân đôi. Phải là một **bộ đếm dùng chung**. |
| Chưa có số đo mục tiêu | Không có "thế nào là chạy tốt" thì không biết khi nào xong, không biết khi nào hỏng. |

## 1. Mốc thiết kế và con số

Mốc: 50.000 gian, 1 triệu đơn/ngày (KIEN-TRUC-QUY-MO-TRIEU-DON), trong đó có gian 4.000+ đơn/ngày.

| Đại lượng (gian 4.000 đơn/ngày) | Ước tính | Hệ quả |
|---|---|---|
| Biến động đơn/ngày (mỗi đơn ~4 lần đổi trạng thái) | ~16.000 | 10 phút ≈ 110 biến động ≈ 2 trang danh sách + 3 lệnh chi tiết Shopee — quét tăng dần là nhẹ |
| Nạp 90 ngày | 360.000 đơn, ~11.000 lệnh Shopee, ~540.000 dòng ghi DB | phải là công việc nền có điểm lưu, tốc độ có kiểm soát (bài học sổ cái đè Nano 30/09) |
| Giao dịch ví Shopee/ngày | 4.000–8.000 | đọc lại 30 ngày mỗi giờ = 120.000–240.000 dòng/giờ cho MỘT gian → bắt buộc đọc tăng dần |
| Webhook/ngày | ~16.000 | hộp thư đến hiện có chịu được (pg-boss, HANG-DOI-BEN) |

**4.000 đơn/ngày là MỘT gian, không phải tổng nhiều gian** (anh Trung nhấn 18/10). Đây là ca
khó hơn hẳn: mọi giới hạn sàn (quota theo gian, cửa sổ ≤15 ngày, trang, token trang) tính **theo
từng gian**, không chia nhỏ ra nhiều gian để chạy song song được. Hệ quả cho thiết kế:
- **Thông lượng một gian bị chặn bởi quota của chính gian đó**, không phải bởi worker. Nạp 90 ngày
  gian lớn mất bao lâu là do sàn quyết; phải báo khách thời gian thật (tiến độ %), không hứa "vài phút".
- Gian lớn phải được **nhặt việc liên tục** (lịch theo độ trễ, N1/N6), còn gian nhỏ thưa — chia đều
  theo *độ trễ*, không chia đều theo *số lượt*.
- Mỗi lượt đọc của gian lớn vẫn bị giới hạn K trang (N6) để không chiếm suất, nhưng gian đó quay lại
  ngay khi có suất; độ trễ của nó là số đo riêng trên HQ.
- Webhook: hộp thư đến khóa theo (sàn, gian, **mã đơn**) — đã kiểm `webhook-inbox.ts:60` — nên
  16.000 sự kiện/ngày của một gian chạy song song, không xếp hàng sau nhau theo gian.
- Nhiều gian cộng lại 4.000 đơn/ngày là bài toán khác (dễ hơn: song song theo gian) — không lấy
  trường hợp đó làm mốc.

Số các sàn (đã có trong mã, kiểm docs trước đó): Shopee danh sách 100 đơn/trang, cửa sổ ≤15 ngày, chi tiết 50 đơn/lệnh; TikTok tìm đơn trả cả đơn, có `sort_field` (create_time | update_time — nhưng mã hiện tại KHÔNG gửi, xem 3b H1); Lazada 100 đơn/trang, sort DESC được. Ví Shopee 40 dòng/trang, cửa sổ sàn chê nếu dài (tự chia đôi đã có).

## 1b. Phương thức (làm đúng một lần) ≠ dung lượng (nâng gói dần)

Anh Trung 18/10: "thứ anh cần là một phương thức, còn dung lượng thì phụ thuộc gói nâng dần."
Tiêu chí của thiết kế này: **khi gian/đơn tăng gấp 10, việc phải làm chỉ là nâng gói và đổi số
trong cấu hình — không sửa mã, không đổi mô hình.**

| Phương thức — mã phải đúng từ bây giờ | Dung lượng — nâng khi tới mốc, không sửa mã |
|---|---|
| Con trỏ + điểm lưu từng trang (N2): không mất dữ liệu dù gian lớn tới đâu, chỉ trễ | Số worker Render, số luồng mỗi làn (`ADS_CONCURRENCY`, …) |
| Cửa sổ tự co (N3): không phụ thuộc thứ tự sàn, tự khớp mọi cỡ gian | Gói Supabase (RAM, IOPS, dung lượng) — mốc M1… trên HQ |
| Bộ đếm tốc độ dùng chung (N4): đúng với 1 hay 20 tiến trình | Quota API sàn — mở ticket ở mốc Đ3 (500 gian), nâng là đổi số trần |
| Lùi theo gian + cầu dao chỉ cho lỗi cứng (N5): một gian lỗi không kéo gian khác | Redis thay GCRA-Postgres nếu H5 đo ra DB đuối — đổi phần cài đặt sau giao diện, không đổi logic |
| Làn + thuê bao nhịp tim + chia đều theo độ trễ (N6): một việc chậm không lan | K trang/lượt, Δ cửa sổ, mục tiêu độ trễ — số trong `config/`, đọc env |
| Webhook chính, quét theo độ trễ (N1): tải quét không tỉ lệ với số gian | Hạn mức webhook của sàn (sàn quyết) |
| Mọi thứ đo được trên HQ (N7): biết đang trễ ở đâu trước khi khách biết | — |

Phép thử cho mọi quyết định sau này: "cái này là phương thức hay dung lượng?" — nếu phải sửa mã
khi khách lớn hơn thì đó là lỗi phương thức, không phải thiếu dung lượng.

## 2. Mô hình đích — 7 nguyên lý

**N1 · Webhook là nguồn chính, quét là đối soát.** Đã là định hướng (DONG-BO-GIAI-DOAN-3), nhưng
quét hiện vẫn chạy như nguồn chính (mỗi 10 phút, mọi gian). Đích: quét theo **độ trễ đo được** —
gian có webhook đều đặn thì quét thưa (giờ/ngày) để bắt phần webhook lỡ; gian không có webhook
(sàn chưa bật, gian mới) thì quét dày. Lát 3.3 "bậc VẮNG" là một phần của N1.

**N2 · Con trỏ + điểm lưu từng trang (checkpoint), không có khái niệm "bị cắt".** Mỗi (gian, luồng
dữ liệu: đơn / hoàn / escrow / ví / sao kê …) có **một con trỏ lưu trong DB**: "đã đọc trọn tới mốc
thời gian T". Mỗi lượt đọc tối đa K trang rồi dừng, ghi con trỏ **cùng giao dịch với dữ liệu trang đó**.
Gian lớn chỉ **trễ hơn**, không bao giờ **mất**. Độ trễ = now − T, đo được cho mọi gian.
(Cùng tư duy offset của hàng đợi sự kiện / CDC: tiến độ là trạng thái bền, không phải biến RAM.)

**N3 · Cửa sổ tự co, không phụ thuộc thứ tự sàn trả.** Khi sàn không cho chọn thứ tự (Shopee) hoặc
chưa kiểm được (TikTok), KHÔNG đoán phần thiếu. Thay vào đó: chọn cửa sổ [T, T+Δ] sao cho **đọc trọn
trong ≤K trang**; nếu trang K vẫn còn tiếp → **chia đôi Δ** và đọc lại (đọc trùng vô hại vì upsert).
Đọc trọn cửa sổ thì thứ tự bên trong không quan trọng. Δ tự học theo gian (gian 4.000 đơn/ngày → Δ ≈
vài giờ; gian vắng → Δ = 15 ngày). Mã ví Shopee đã chia đôi khi sàn chê — nay thành luật chung.

**N4 · Một bộ đếm tốc độ dùng chung (GCRA trong Postgres).** Mỗi khóa (app; app×gian; **app×endpoint** — anh chốt 18/10 đêm sau H4: 100 % 429 Ads rơi vào một endpoint, hai gian cùng giây) một dòng, một
mốc thời gian; xin lượt = một UPDATE có điều kiện. O(1), không mảng cửa sổ, đúng giữa nhiều tiến trình,
không mất khi khởi động lại. Giao diện tách riêng để sau này đổi sang Redis nếu DB bận (chưa cần —
chưa có Redis trên hạ tầng). Ban đầu chỉ bật trần ở nơi có bằng chứng sàn giới hạn (Ads Shopee/Lazada;
TikTok theo app×gian đã ghi docs); nơi khác chỉ **đo**, chưa chặn.

**N5 · Lùi theo gian, thích ứng, có xáo trộn; cầu dao chỉ cho lỗi cứng.** 429 tầng gian → gian đó lùi
theo cấp số nhân có xáo trộn toàn phần (full jitter), tôn trọng `Retry-After` nếu sàn gửi; tỷ lệ 429
tăng → hạ tốc cả khóa (AIMD), khỏe → tăng dần. **Cầu dao dừng hẳn chỉ còn cho lỗi không thể tự hết**:
mã vượt trần theo app thật, ủy quyền bị thu hồi. Trạng thái lùi lưu DB. Hết "vài gian lỗi → tắt cả app".

**N6 · Làn riêng, thuê bao có nhịp tim, chia đều giữa gian.** Worker giữ nguyên; đổi cách nhặt việc:
- Làn **đơn+webhook** / **tài chính** / **Ads** / **nạp gian mới** — mỗi làn số luồng riêng (bulkhead:
  một làn kẹt không lan).
- Nhặt việc bằng `FOR UPDATE SKIP LOCKED` (đã dùng ở sổ cái + hóa đơn), **thuê bao (lease) có nhịp tim**
  thay khóa 15' cứng → lượt dài không bị worker khác chạy trùng.
- **Chia đều giữa gian:** mỗi lượt tối đa K trang / X giây rồi trả suất; gian lớn quay lại nhiều lần,
  gian nhỏ không bị đói. Lấp suất ngay khi rảnh, không chờ nhịp 20 giây.
- Làn nạp gian mới: tối đa N gian nạp cùng lúc, tốc độ ghi DB có kiểm soát; tiến độ (%) hiện cho khách.

**N7 · Đo được, có mục tiêu.** Mỗi (gian, luồng) có độ trễ; mục tiêu đề xuất: **99 % gian có độ trễ đơn
< 15 phút**, nạp gian mới 4.000 đơn/ngày xong trong < 2 giờ, 429 tầng gian không làm gian khác trễ.
HQ vẽ **phân bố** độ trễ (p50/p99), số gian đang lùi, tồn từng làn, tỷ lệ 429 theo khóa — thay cho
"gian trễ nhất".

## 3. Giả thuyết phải kiểm TRƯỚC khi viết mã (Pha A)

Không xây gì trên giả thuyết chưa kiểm. Mỗi giả thuyết có cách kiểm và tiêu chí đạt.

| # | Giả thuyết | Cách kiểm (chỉ đọc) | Đạt khi | Nếu không đạt |
|---|---|---|---|---|
| H1 | TikTok `orders/search` tôn trọng `sort_field=update_time` | gọi thật 1 gian, 3 trang, so thứ tự | đơn điệu giảm | dùng N3 (cửa sổ co), không cần thứ tự |
| H2 | Shopee `get_order_list` trong cửa sổ ≤15 ngày trả **đủ** đơn khi đọc hết trang, bất kể thứ tự | đếm đơn 1 ngày qua API vs Seller Center 2 gian | khớp 100 % | tìm mẫu thiếu, báo ticket Shopee kèm request_id |
| H3 | Webhook phủ ≥99 % biến động đơn (nền tảng của N1) | 7 ngày: biến động thấy lần đầu qua webhook vs qua quét (log + sổ cái) | ≥99 % cho gian có webhook | quét vẫn là nguồn chính, N1 lùi lại |
| H4 | 429 Ads Shopee là tầng gian, do 5–7 lệnh dồn trong vài giây | log `[ApiBudget] 429` 24h; thử giãn 5 giây trên 2 gian | 429 giảm rõ | xem lại nhịp xung 30' |
| H5 | GCRA trong Postgres chịu được tải mục tiêu | đo: 1 UPDATE/lệnh; mục tiêu ~300 lệnh/giây ở 1 triệu đơn/ngày | ≥ 300 lệnh/giây và **chi phí xin lượt < 5 % thời gian một lệnh sàn** (anh chốt 18/10 đêm thay cho "p99 < 5 ms" — 4,4 ms là RTT Render↔pooler, không phải DB) | xin lượt theo lô; đổi sang Redis khi tới mốc, giữ giao diện |
| H6 | Số dư ví Shopee = `current_balance` giao dịch mới nhất trong cửa sổ MỚI nhất (1 trang) | so với cách đọc 30 ngày hiện tại trên ANO | khớp từng đồng | giữ cách cũ, chỉ thêm con trỏ |
| H7 | Mỗi gian 4.000 đơn/ngày sinh ~16.000 biến động | đếm trên sổ cái gian lớn nhất hiện có, ngoại suy | sai số < 2× | chỉnh K, Δ |

Pha A xong → bảng này có kết quả thật, ghi vào mục 3 trước khi sang Pha B.

## 3b. Pha A — kết quả kiểm (18/10/2026 đêm, ĐÃ CÓ SỐ THẬT cả 7)

Công cụ: `backend/scripts/pha-a-san-probe.ts` (chỉ đọc sàn) chạy trên **Render shell worker** (commit `8a0ce112`,
21:30–21:50 ngày 18/10) + SQL chỉ đọc trên Supabase (3b.8) + log Render worker 24 giờ. Thay đổi mã duy nhất:
`fetchOrders` TikTok nhận thêm `sortField`/`sortOrder` **tùy chọn** — không truyền = không gửi, worker không đổi.

| # | Kết quả | Số đo thật | Hệ quả cho thiết kế |
|---|---|---|---|
| H1 TikTok tôn trọng `sort_field=update_time` | ✅ ĐẠT khi GỬI · ❌ worker hiện tại KHÔNG gửi | 24/24 gian: gửi `sort_field=update_time` → update_time giảm đơn điệu **đúng cả 24**, 0 đơn ngoài cửa sổ. Không gửi (như worker): **24/24 sai**, và thứ tự thật là **create_time TĂNG dần** (cũ nhất trước — ngược với docs "mặc định DESC" và ngược giả định "ba sàn đọc mới nhất trước" của lát 3.2). **Siêu Thị 8686 TikTok**: cửa sổ 2 ngày có `total_count` **2.577** > trần 2.500 (50 trang × 50) → mỗi lượt đọc 2.500 đơn *cũ nhất*, mốc vét lấy update_time nhỏ nhất đã đọc rồi vét lại một cửa sổ 18 phút, lượt sau lại 2.500 → **mốc nước kẹt** — chính là thẻ đỏ HQ tối 18/10 (log 21:20:35 `2500 đơn`, 21:31:45 vét `1 đơn`). | N2+N3 đúng hướng: không được phụ thuộc thứ tự; cửa sổ phải tự co tới khi đọc trọn. **Vá đúng chỗ ngay được** (không phải vá ngưỡng): gửi `sort_field=update_time, DESC` ở worker TikTok để giả định của mốc vét thành đúng → 8686 hết kẹt; chờ anh chốt. |
| H2 Shopee `get_order_list` đọc hết trang có đủ đơn | ✅ API = DB (Seller Center anh so thêm) | Ngày VN 17/10, trục create_time, đọc hết trang: ANO **34 = 34** DB, Kids Minh Tuyết **35 = 35** DB, 0 chỉ-API / 0 chỉ-DB. (Trục update_time cùng ngày: 81 và 176 đơn — biến động ≈ 2,4–5× đơn mới.) | Cửa sổ đọc trọn → đủ; không cần thứ tự. Anh so Seller Center → Đơn hàng → Ngày đặt 17/10 cho 2 gian là chốt hẳn. |
| H3 Webhook phủ ≥ 99 % | ✅ ĐẠT | 6 ngày, đơn tạo sau khi nối gian ≥ 1 giờ: **Shopee 2.510/2.515 = 99,80 %** (49/50 gian ≥ 99 %, gian còn lại < 10 đơn); **TikTok 2.057/2.057 = 100 %** (22/22). Độ trễ webhook đầu so với giờ đặt: Shopee p50 **2 s**, p95 8 s, p99 18 s (2 đơn > 15'); TikTok p50 = p95 = p99 = **2 s**. Lazada: không có gian thật đang hoạt động trong cửa sổ → chưa đo. | N1 đứng vững: webhook là nguồn chính, quét là đối soát thưa. Mục tiêu N7 "99 % gian trễ < 15'" khả thi vì webhook đã < 20 s. |
| H4 429 Ads do 5–7 lệnh dồn | ❌ KHÔNG ĐÚNG như giả thuyết — là MỘT endpoint | 24 giờ (17/10 23:01 → 18/10 21:27): **12 lần cầu dao đóng** (bậc 0→3, 5'→40'), `api_throttle_states.tripCount` app Ads 2044679 = **125**, app chính 2040029 = 14. **100 % dòng 429 Shopee rơi vào `get_all_cpc_ads_daily_performance`** (cả xung 30' lẫn lịch sử 6 h), mỗi gian 1 lần/xung, 6 lệnh còn lại của xung không bao giờ 429. Hai gian khác nhau 429 cùng giây (17:58:25) → nghi trần theo **app × endpoint**, không chỉ theo gian. Docs Shopee endpoint này không công bố trần. TikTok: 429 `36009002` trên `returns/search`, `retry-after` trống, tự thử lại 1–2 lần là qua. Mã không đọc `Retry-After` (0 chỗ). | N4 khóa phải là **(app, endpoint)** ngoài (app, gian). Cầu dao "bão ≥ 3 gian/10'" đang đóng 12 lần/ngày vì endpoint này lẻ tẻ 429 là bình thường → N5 đúng: lùi theo khóa + AIMD, cầu dao chỉ cho lỗi cứng. Việc nhỏ ngay: gộp daily_performance của xung và lịch sử thành một lệnh/gian/xung. |
| H5 GCRA-Postgres chịu tải | ✅ thông lượng · ⚠️ p99 không < 5 ms | **Render → Supabase Micro (pooler SG), worker đang chạy**: nhiều khóa **1.755 lệnh/giây**, p50 4,4 ms, p95 7,4 ms, p99 38 ms; một khóa nóng hết sức 811/giây p99 34 ms; một khóa ở nhịp thật 300/giây: p50 4,4 ms, p95 9,9 ms, **p99 31 ms**; lượt bị chặn p99 52 ms; 0 lỗi kết nối với 16 kết nối. (Máy dev: 13.900/giây, p99 1,2 ms — trần row lock ≈ 0,15 ms.) | Sàn 4,4 ms là RTT Render↔pooler, không phải DB chậm → tiêu chí "< 5 ms" đặt sai: nên là **chi phí xin lượt < 5 % thời gian một lệnh sàn** (lệnh sàn 200–1.000 ms → p99 31–38 ms = 3–15 %). Phương thức giữ GCRA-Postgres; dung lượng: xin lượt **theo lô** (một lần cho K trang) để chia nhỏ chi phí, Redis chỉ khi tới mốc. Chờ anh chốt tiêu chí mới. |
| H6 Số dư ví = 1 trang mới nhất | ✅ ĐẠT khớp từng đồng | ANO: (a) 1 lệnh, cửa sổ 168 h, trang 0 = 40 dòng **MỚI → CŨ** → **44.505.039 ₫** = (b) quét 30 ngày 40 lệnh / 1.498 giao dịch → 44.505.039 ₫ (tiết kiệm 39 lệnh/lượt). Kids Minh Tuyết: 1 lệnh vs 5 lệnh, **4.149.400 ₫** khớp. Sàn trả trang MỚI → CŨ (docs không nói). | Luồng ví: số dư = 1 lệnh; lệnh rút (withdrawal) đọc tăng dần theo con trỏ (N2). Gian 4.000 đơn/ngày hết đọc lại 120–240 nghìn dòng/giờ. |
| H7 ~16.000 biến động/gian 4.000 đơn | ✅ sai số < 2× (số thật cao hơn) | Sự kiện sàn gửi ÷ đơn mới trong ngày (6 ngày): LUMI SOLAR 5,4–8,0; Gia Dụng RUXI 6,6–7,7; Kids Minh Tuyết 6,0–12,4; Siêu Thị 8686 TikTok ngày nối 17,0 (nạp lại). Trung bình sự kiện/đơn có webhook: Shopee **6,48**, TikTok **5,46**; tối đa một đơn 16–20. | Lấy **6–8 biến động/đơn** → gian 4.000 đơn/ngày ≈ **24.000–32.000 sự kiện/ngày** (≈ 20/phút): hộp thư đến hiện có vẫn nhẹ; K trang/lượt và Δ tính theo số này, không theo 16.000. |

### 3b.1 Việc còn lại cho anh (không chặn Pha B)

1. **Seller Center Shopee** (chốt H2/H6 tới tận màn khách): Đơn hàng → Ngày đặt **17/10** cho ANO (34) và Kids Minh Tuyết (35);
   Tài chính → Số dư TK Shopee: ANO **44.505.039 ₫** (lúc 20:34 VN 18/10), Kids **4.149.400 ₫** (12:56 VN 18/10).
2. ~~Chốt 3 điểm~~ **Anh chốt 18/10 đêm:** (a) ✅ vá ngay — worker TikTok gửi `sort_field` theo đúng trục quét, DESC
   (`tiktokOrderSearchSort`, test `tiktok-order-search-sort.test.ts`); (b) ✅ tiêu chí H5 = "< 5 % thời gian lệnh sàn" + xin lượt
   theo lô (đã sửa bảng mục 3); (c) ✅ khóa N4 thêm (app, endpoint) (đã sửa N4). → Sang Pha B.

### 3b.1b Đóng Pha A (anh Trung 18/10 22:20)

- Anh chốt: **kiểm xong bản vá → commit; Pha B chỉ làm khi anh gọi.** Phần "bật đo chạm trần ở mọi hàm đọc + thẻ HQ chỉ nhìn"
  (mục 5 dòng Pha A) **đề xuất bỏ**: số đo đã có từ probe + log, chỉ 8686 chạm trần; thẻ đo riêng là thứ Pha B thay.
- Kiểm bản vá `f7820681` trên prod (worker live 21:53): lượt 21:50 còn mã cũ → mốc nước 8686 lùi 01:55 → 01:27 ngày 16/10
  (đúng cơ chế kẹt); lượt vét 21:59 (mã mới) đóng cửa sổ 2 phút. Lượt tiến mốc đầu tiên bằng mã mới: xem dòng cuối 3b.1b
  **✅ 22:22:41 lượt tiến mốc đầu tiên bằng mã mới:** vẫn cắt ở 2.500 nhưng mốc vét = `2026-10-16T18:32:08` (phần cũ hơn
  THẬT, không còn cửa sổ 2 phút); **22:23:03 vét xong 00:57 → 18:32, mốc nước = 16/10 18:32:08** (+17 giờ trong một lượt;
  trước đó 3 lượt lùi dần 02:07 → 01:55 → 01:27). Còn ~2 ngày ≈ 2.600 biến động → 1–2 lượt nữa mốc nước tới hiện tại, thẻ HQ xanh.
  Pha A ĐÓNG; Pha B chờ anh gọi.

- **19/10 chiều — mốc 8686 vẫn kẹt, kiểu HAI:** sau `f7820681` sàn trả đúng DESC nhưng gian có > 2.500 biến động/cửa sổ thì mỗi chu kỳ 2 lượt chỉ tiến 6–13 phút (đọc lại mãi 2.500 đơn mới nhất, phần đã đọc không được ghi nhận). Lỗi thiết kế lát 3.2, sửa ở `docs/DONG-BO-GIAI-DOAN-3.md` mục 2.8 (TikTok đọc CŨ → MỚI, `coveredUpToSec`). Đúng hướng N2 "cửa sổ co" của bản này — Pha C đã làm trong đường mới; đường cũ vá tối thiểu để prod không kẹt trong lúc bóng chạy.

### 3b.2 Điều phải sửa trong bản thiết kế sau Pha A

- Mục 1: biến động/ngày của gian 4.000 đơn = **24.000–32.000** (không phải 16.000); webhook/ngày cùng số.
- N3: TikTok có `sort_field` dùng được, nhưng thiết kế vẫn **không dựa vào thứ tự** (Shopee không có; TikTok filter update_time lỏng theo docs).
- N4: khóa GCRA = (app) · (app, gian) · **(app, endpoint)**; trần chỉ bật nơi có bằng chứng — hiện là `get_all_cpc_ads_daily_performance`.
- N5: cầu dao "bão" hiện tại là **giả dương** (12 lần/ngày vì một endpoint lẻ tẻ) → bỏ khi N5 lên, như đã viết.
- N7: thêm số đo "độ trễ webhook" (p50/p99) vào HQ — đã có số nền 2 s / 18 s để so.

### 3b.8 SQL chỉ đọc (Supabase)

**A — H3: webhook phủ bao nhiêu % đơn, trễ bao lâu (6 ngày qua, gian ACTIVE).** `Order.createdAt` là giờ đặt phía sàn;
`webhook_events.createdAt` là giờ Hubsell nhận.
```sql
WITH o AS (
  SELECT o."orderCode", o."createdAt", c."channelName"::text AS src, c."externalShopId" AS shop_id, c."shopName"
  FROM "Order" o JOIN "Channel" c ON c.id = o."channelId"
  WHERE c."channelName" IN ('SHOPEE','TIKTOK','LAZADA') AND c.status = 'ACTIVE'
    AND o."createdAt" >= now() - interval '6 days' AND o."createdAt" < now() - interval '1 hour'
), w AS (
  SELECT source, "shopId", "entityId", min("createdAt") AS first_at, count(*) AS n
  FROM webhook_events
  WHERE source IN ('SHOPEE','TIKTOK','LAZADA') AND "createdAt" >= now() - interval '7 days'
  GROUP BY 1,2,3
)
SELECT o.src, o."shopName", count(*) AS don, count(w.first_at) AS co_webhook,
       round(100.0 * count(w.first_at) / count(*), 2) AS pct_webhook,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM w.first_at - o."createdAt"))) AS p50_tre_giay,
       round(percentile_cont(0.99) WITHIN GROUP (ORDER BY extract(epoch FROM w.first_at - o."createdAt"))) AS p99_tre_giay,
       round(avg(w.n), 2) AS su_kien_moi_don
FROM o LEFT JOIN w ON w.source = o.src AND w."shopId" = o.shop_id AND w."entityId" = o."orderCode"
GROUP BY 1, 2 ORDER BY 1, 3 DESC;
```
Đạt khi `pct_webhook ≥ 99` cho gian có webhook (gian 0 % = sàn chưa bật push cho gian đó — ghi riêng).

**B — H7: biến động/ngày theo gian (sự kiện sàn gửi) so với đơn mới trong ngày, 6 ngày qua, 40 dòng lớn nhất.**
```sql
WITH ev AS (
  SELECT source, "shopId", (("createdAt" + interval '7 hours')::date) AS d,
         count(*) AS su_kien, count(DISTINCT "entityId") AS don_co_su_kien
  FROM webhook_events
  WHERE source IN ('SHOPEE','TIKTOK','LAZADA') AND "createdAt" >= now() - interval '6 days'
  GROUP BY 1, 2, 3
), od AS (
  SELECT c."channelName"::text AS source, c."externalShopId" AS "shopId", c."shopName",
         ((o."createdAt" + interval '7 hours')::date) AS d, count(*) AS don_moi
  FROM "Order" o JOIN "Channel" c ON c.id = o."channelId"
  WHERE o."createdAt" >= now() - interval '6 days'
  GROUP BY 1, 2, 3, 4
)
SELECT od.source, od."shopName", od.d, od.don_moi, ev.su_kien, ev.don_co_su_kien,
       round(ev.su_kien::numeric / NULLIF(od.don_moi, 0), 2) AS su_kien_moi_don_moi
FROM od LEFT JOIN ev ON ev.source = od.source AND ev."shopId" = od."shopId" AND ev.d = od.d
ORDER BY od.don_moi DESC LIMIT 40;
```
Ước tính docs mục 1 là ~4 biến động/đơn; đạt khi số đo nằm trong 2–8.

**C — H4 (phụ): lịch sử cầu dao.**
```sql
SELECT app, "pausedUntil", level, reason, "tripCount", "updatedAt" FROM api_throttle_states;
```

## 4. Thành phần

```
Webhook (3 sàn) ──► hộp thư đến (có) ──► sự kiện đơn ──► upsert idempotent ──► sổ cái
                                                                            ▲
Bộ lập lịch độ trễ ──► Làn đơn ──► Máy đọc con trỏ (N2+N3) ──► cổng gọi sàn (N4+N5) ──► sàn
  (N1, N6)        ├─► Làn tài chính ──► (cùng máy đọc, luồng escrow/ví/sao kê)
                  ├─► Làn Ads ──────► xung/lịch sử Ads (phương án 4 lát 17/10 nằm ở đây)
                  └─► Làn nạp gian mới ──► công việc dài có điểm lưu + tiến độ
HQ: độ trễ p50/p99 theo luồng, gian đang lùi, tồn làn, 429 theo khóa, tiến độ nạp
```

- **Máy đọc con trỏ** là MỘT đoạn mã dùng chung; mỗi (sàn, luồng) chỉ khai: cách gọi 1 trang, cách
  lấy mốc thời gian của dòng, trần cửa sổ của sàn. Hết chuyện mỗi hàm tự chọn trần và tự xử lý cắt.
- **Cổng gọi sàn** là MỘT đoạn mã: xin lượt (N4) → gọi → phân loại lỗi theo bảng từng sàn → lùi/ghi (N5)
  → log 429 kèm request_id. Mọi lệnh đi qua; trần chỉ bật ở khóa có bằng chứng.
- Dữ liệu ghi: upsert theo khóa sàn (có), **con trỏ ghi cùng giao dịch** với trang → at-least-once +
  idempotent = không mất, không nhân đôi.

## 5. Lộ trình — chuyển dần, không cắt một nhát

| Pha | Việc | Bảo đảm |
|---|---|---|
| **A · Đo & kiểm** (2–3 ngày) | Bảng H1–H7; bật đo "chạm trần" ở mọi hàm đọc hiện có + thẻ HQ (chỉ nhìn, không đổi hành vi); đếm biến động/gian; đọc log 429 | Có số thật trước khi thiết kế chi tiết |
| **B · Nền** | Máy đọc con trỏ + cửa sổ co; cổng gọi sàn + GCRA + lùi theo gian lưu DB; làn + thuê bao nhịp tim; sàn giả trong test (gian 20.000 đơn, tiêm 429, đổi thứ tự, trùng dòng, token trang hết hạn); kiểm tính chất: *mọi thứ tự trả về đều ra cùng tập dữ liệu* | Mã mới chưa nối prod; test đỏ đúng các lỗi hôm nay |
| **C · Chuyển từng luồng, chạy bóng** | Thứ tự: đơn 3 sàn → ví/escrow/sao kê → Ads → sản phẩm/đánh giá. Mỗi luồng: bật theo **cờ từng gian**, chạy **song song** với mã cũ 3–7 ngày, so khớp số (đơn, tiền) từng gian, lệch = dừng, tìm gốc. Đạt thì mở rộng theo gian. | Không có "đổi cho tất cả rồi xem" |
| **D · Dọn** | Gỡ mã cũ, cờ, trần trang rải rác; docs hợp đồng đọc sàn thay DONG-BO-GIAI-DOAN-3 mục 1 | Một đường đọc sàn duy nhất |
| **Nạp lại** | Gian đã bị cắt dữ liệu (danh sách từ Pha A): nạp lại bằng làn nạp mới, so trước–sau | Khách không phải tự bấm |

Mỗi pha có số đo trước–sau trên HQ. Pha nào không đạt tiêu chí thì không sang pha sau.

## 5b. Pha B "Nền" — đã làm (19/10/2026, anh: "Tiếp tục triển khai làm pha B, nền")

Ba lát, **chưa nối worker nào** (Pha C mới chuyển từng luồng theo cờ gian). Hai bảng mới + 2 hàm SQL chạy khi
Render `migrate deploy`; không đụng bảng cũ (khóa ngoại tới `Channel` có khối lấy khóa thử lại).

| Lát | Tệp | Việc |
|---|---|---|
| **B1** máy đọc con trỏ (N2+N3) | `lib/cursor-window.ts` (thuần) · `services/cursor-reader.ts` · bảng `sync_cursors` | Mỗi (gian, luồng) một con trỏ "đã đọc TRỌN tới T" + cửa sổ đã học. Đọc trọn cửa sổ trong ≤ K trang thì tiến con trỏ **cùng giao dịch** với trang cuối; tràn → co (có tổng sàn → co theo tỷ lệ ngay trang đầu, không thì chia đôi); ở đáy vẫn tràn → đọc tiếp, **không bao giờ cắt**. Token trang hết hạn → đọc lại cửa sổ. Ngân sách lượt xét ở **ranh cửa sổ**. Lỗi tạm có hẹn chờ → đọc lại đúng trang đó. Hợp đồng adapter: `fetchPage(win, token)`, `rowKey`, `persist(rows, tx)`. |
| **B2** cổng gọi sàn (N4+N5) | `lib/rate-gate.ts` (thuần) · `services/marketplace-gateway.ts` · bảng `api_rate_keys` + hàm `api_rate_take` / `api_rate_penalize` | GCRA nhiều khóa trong **một** vòng đi-về DB, tất cả hoặc không, xin lượt **theo lô** (anh chốt H5). Khóa `(app)` · `(app, gian)` · `(app, endpoint)` (anh chốt sau H4). Trần chỉ bật nơi có bằng chứng: TikTok App × gian, Shopee `get_all_cpc_ads_daily_performance`; khóa khác chỉ lùi + đo (không ghi DB khi xin lượt). Lùi full jitter + tôn trọng Retry-After; 429 không rõ tầng → lùi gian **và** hạ nhịp endpoint (AIMD ×0,5, hồi tuyến tính); "cầu dao" chỉ còn cho lỗi cứng theo app. Bảng phân loại lỗi 3 sàn lấy từ mã hiện có. |
| **B3** làn + thuê bao (N6) | `services/sync-lanes.ts` · cột `lane/dueAt/leaseOwner/leaseUntil` trên `sync_cursors` | Nhặt `FOR UPDATE SKIP LOCKED`, `dueAt` sớm nhất trước (lượt hết ngân sách đặt dueAt = now → quay lại ngay nhưng xếp sau gian chờ lâu hơn). Thuê bao nhịp tim TTL/3 thay khóa 15'; mất thuê bao → hủy lượt, trả việc là no-op. Lấp suất ngay khi trống. Mỗi làn số luồng riêng. `enrollStream` để Pha C ghi danh gian. |

**Bằng chứng (sàn giả `services/__tests__/fake-marketplace.ts`: thứ tự tăng/giảm/ngẫu nhiên/create_time, phân trang offset trên tập
đang đổi, trùng dòng, token hết hạn, 429 tiêm, trần trang âm thầm):** 37 ca mới xanh — `cursor-window` 4, `cursor-reader` 14,
`rate-gate` 6, `marketplace-gateway` 8, `sync-lanes` 4, `read-pipeline` 1 (ghép cả ba: 2 tiến trình × 2 luồng, gian 20.000 đơn
dính 429 10 % + 4 gian nhỏ → đủ dữ liệu, 4 gian nhỏ đuổi kịp TRƯỚC gian lớn, 0 thuê bao mất) + DB thật 11 ca (`cursor-reader-db` 3,
`rate-gate-db` 5 — **20 kết nối tranh cùng khóa dồn 5 → đúng 5 lượt**, `sync-lanes-db` 3 — hai tiến trình nhặt song song không trùng).
tsc sạch. Toàn bộ backend 1.708 pass / 9 fail — 9 ca đỏ là test DB cũ chạy lại sau khi DB dev được áp cột Apple (trước đó cả
nhóm BỎ QUA): DB dev thiếu `fulfillment_batches`, chỉ mục GIN sổ cái, trigger dọn sổ khi xóa gian — **lệch DB dev**, không ca nào
đụng bảng/mã mới; prod có đủ migration.

**Ba điều sàn giả bắt được và đã sửa GỐC (không chỉnh số):**
1. Mốc cuối tính lại mỗi vòng → lượt đuổi theo đồng hồ mãi, không bao giờ "đuổi kịp". Sửa: chốt `now − settle` một lần đầu lượt.
2. Ngân sách lượt (vd 10 trang) cắt giữa cửa sổ cần K = 20 trang, hoặc 429 giữa cửa sổ → bỏ công cả cửa sổ → gian lớn **có thể
   không bao giờ tiến** (429 10 %/trang ⇒ chỉ 0,9²⁰ ≈ 12 % cửa sổ đọc trọn một mạch). Sửa: ngân sách chỉ xét ở ranh cửa sổ (lượt
   dài tối đa ngân sách + K trang) + lỗi tạm có hẹn chờ thì đọc lại đúng trang. Lãng phí tối đa khi chết giữa chừng = 1 cửa sổ ≤ K trang.
3. Vòng làn toàn microtask (sàn trả từ bộ đệm) bỏ đói bộ hẹn giờ → nhịp tim thuê bao không chạy. Sửa: mỗi vòng nhường một nhịp.

**Giả thuyết MỚI H8 (phải đo ở Pha C):** sàn phân trang kiểu offset trên tập đang đổi → một đơn trong cửa sổ đổi trạng thái giữa
lúc đọc (rời cửa sổ) làm đơn khác trượt qua ranh trang và bị lỡ. Sàn giả, đổi 1 đơn trong cửa sổ mỗi 3 lệnh: **không báo tổng
(kiểu Shopee) → lượt tươi lỡ 8 / 4.000 đơn**; **có tổng (TikTok `total_count`, Lazada `countTotal`) → máy đọc thấy tổng trang
đầu ≠ trang cuối → đọc lại cửa sổ → 0 lỡ** (cái giá ở mức đổi cực gắt này ~12× lệnh, trần `MAX_UNSTABLE_REREADS` = 2).
Shopee bù bằng **lượt đối soát trễ** (con trỏ thứ hai đọc lại sau khi dữ liệu lắng — test chứng minh bù đủ) + webhook 99,8 % (H3).
Đo ở Pha C: Shopee `cursor` có phải offset không; tỷ lệ lệch tổng TikTok/Lazada trên gian lớn.

**Số TỰ CHỌN (đều trong `config/marketplace-read.ts`, đọc env, đo lại ở Pha C):** K = 20 trang/cửa sổ; cửa sổ đáy 1', khởi đầu 1 giờ;
settle 2'; ngân sách lượt 40 trang / 60 s; đọc lại tối đa 2 lần/cửa sổ lệch tổng, 5 lần/trang lỗi tạm; chờ tại chỗ ≤ 2 s; lùi gian
1 s → 15', lùi endpoint 1 s → 60 s, lỗi cứng app 5' → 60' (như cầu dao cũ); AIMD sàn 0,1, hồi 60'; trần TikTok 3/s/gian, Shopee
daily_performance 1/s dồn 2; luồng mỗi làn orders 4 · finance 2 · ads 2 · backfill 1; thuê bao 90 s; đuổi kịp → 10'.

**Chạy hai tiến trình cùng một (gian, luồng) vẫn đúng:** con trỏ chỉ tiến ở ranh cửa sổ đã đọc trọn, bên chậm ghi con trỏ cũ hơn
thì chỉ làm đọc lại (trùng, vô hại) — thuê bao để khỏi phí lệnh, không phải điều kiện đúng.

**Việc của Pha C (chưa làm, chờ anh gọi):** adapter `fetchPage/persist` cho đơn 3 sàn (đầu tiên) dùng đường ghi `order-sync-write`
hiện có; cờ từng gian; worker đăng ký `runLane` theo `LANES`; so khớp số với mã cũ 3–7 ngày; thẻ HQ độ trễ p50/p99 (`now − cursorAt`),
gian đang lùi (`api_rate_keys.blockedUntilMs`), 429 theo khóa (`hits`); đo H8.

## 5c. Pha C lát 1 — "đọc bóng đơn" (19/10/2026, anh: "push luôn và làm tiếp")

Lát đầu của "Chuyển từng luồng, chạy bóng": đường đọc MỚI chạy **song song** đường cũ trên gian được ghi danh, **chỉ đọc
danh sách đơn** (Shopee `get_order_list` trục update_time · TikTok `orders/search` sort update_time DESC · Lazada `orders/get`
update_after/before), ghi **bảng bóng** `sync_shadow_orders` (mã đơn, update_time sàn nếu danh sách có, trạng thái sàn, lần đầu/cuối
thấy, số lần thấy). **Không gọi chi tiết, không ghi `Order`, không đổi hành vi worker cũ.** Mục đích: đo đường mới trên sàn thật
trước khi cho nó ghi — độ trễ con trỏ, số lần co cửa sổ, 429 theo khóa, H8, và so tập mã đơn với đường cũ.

| Tệp | Việc |
|---|---|
| `integrations/order-read-adapters.ts` | 3 adapter `fetchPage` qua **cổng gọi sàn** (khóa app/gian/endpoint); phần thuần cửa sổ→tham số, trang→`PageResult`; `persistShadowRows` một INSERT … ON CONFLICT cho cả trang (gộp mã trùng trong trang) |
| `workers/read-lanes.ts` | làn `orders` (`runLane` + `pgLeaseStore`), handler: gian ACTIVE không ngủ đông → `readByCursor` với kho Postgres; 429 lùi ≤ 30 s thì đọc lại đúng trang, dài hơn trả việc cho làn hẹn lại; đuổi kịp → 10' (`LEASE.CAUGHT_UP_RECHECK_MS`), hết ngân sách → tới hạn ngay. Đăng ký trong `workers/index.ts`; `READ_LANES=0` tắt |
| `scripts/shadow-enroll.ts` | `list` / `on <gian>` / `off <gian>` / `compare <gian> [ngày]` — không gọi sàn |
| migration `20261019130000_sync_shadow_orders` | bảng bóng + RLS, FK Channel có khóa thử lại |

**Cờ gian = dòng `sync_cursors` luồng `orders-shadow`** (không thêm cột Channel): có dòng là đọc, xóa dòng là thôi trong ≤ 1 lượt.
Gian chưa ghi danh → worker chỉ hỏi DB mỗi 5 s (một SELECT `FOR UPDATE SKIP LOCKED` trả rỗng). Con trỏ khởi đầu = lúc ghi danh − 30'.

**Kiểm (19/10):** `order-read-adapters.test` 6 ca (tham số 3 sàn, token trang, tổng, Lazada offset, spec qua client giả, sàn lạ ném);
`shadow-orders-db.test` 3 ca DB thật (gộp mã trùng + seenCount + mốc mới nhất; 3 trang TikTok giả → con trỏ tiến + 150 mã; gian ngủ đông
không gọi sàn); `no-module-state` 27/27; tsc sạch. **Chưa chạy trên sàn thật** — bước kế là ghi danh 1–2 gian.

**Ghi danh (SQL dán Supabase — hoặc `npx tsx scripts/shadow-enroll.ts on "<tên gian>"` trên Render shell):**
```sql
INSERT INTO "sync_cursors" ("channelId","stream","cursorAt","windowMs","lane","dueAt","updatedAt")
SELECT id, 'orders-shadow', (now() AT TIME ZONE 'UTC') - interval '30 minutes', 3600000, 'orders', (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC')
FROM "Channel" WHERE "shopName" = '<tên gian>' AND status = 'ACTIVE' AND "channelName" IN ('SHOPEE','TIKTOK','LAZADA')
ON CONFLICT DO NOTHING;
-- Rút:  DELETE FROM "sync_cursors" WHERE stream = 'orders-shadow' AND "channelId" IN (SELECT id FROM "Channel" WHERE "shopName" = '<tên gian>');
```
Đề xuất gian đầu: **Siêu Thị 8686 (TikTok)** — gian lớn nhất, 2.577 biến động/2 ngày (H1), sẽ thấy co cửa sổ + total_count; **ANO (Shopee)** —
không có tổng → đo H8 bằng so khớp. Lazada chưa có gian thật hoạt động (H3).

**Đọc số (SQL chỉ đọc):**
```sql
-- Độ trễ con trỏ + cửa sổ đã học + lượt gần nhất
SELECT c."channelName", c."shopName", round(extract(epoch FROM ((now() AT TIME ZONE 'UTC') - s."cursorAt"))/60) AS tre_phut,
       s."windowMs"/60000 AS cua_so_phut, s."lastStatus", s."lastPages", s."lastRunAt", s."leaseOwner", s."dueAt"
FROM "sync_cursors" s JOIN "Channel" c ON c.id = s."channelId" WHERE s.stream = 'orders-shadow';
-- So khớp (19/10 chạy thật mới thấy: "Order" KHÔNG có cột updatedAt → mốc "đường cũ thấy biến động" lấy từ webhook_events,
-- sàn gửi 99,8–100 % biến động (H3)). Chỉ xét sự kiện có createdAt < cursorAt − 30': đơn đổi TIẾP sau con trỏ có update_time
-- mới hơn → rơi sang cửa sổ kế (lượt 1 ngày 19/10 "sót" 2 đơn vì thế, lượt 2 thấy ngay); sót THẬT là sót bền qua nhiều lượt.
--   don_co_webhook = đơn có sự kiện sàn từ lúc ghi danh · bong_thay = bóng cũng thấy · chi_cu = đường MỚI SÓT → dừng gian, tìm gốc
--   chi_moi (câu dưới) = bóng thấy mà Order không có = đường CŨ sót (hoặc đơn > 90 ngày)
WITH cur AS (SELECT s."channelId", s."cursorAt", c."channelName"::text AS src, c."externalShopId" AS shop, c."shopName"
             FROM "sync_cursors" s JOIN "Channel" c ON c.id = s."channelId" WHERE s.stream = 'orders-shadow'),
     ev AS (SELECT cur."channelId", w."entityId" AS code, min(w."createdAt") AS first_at
            FROM cur JOIN webhook_events w ON w.source = cur.src AND w."shopId" = cur.shop
            WHERE w."createdAt" >= (now() AT TIME ZONE 'UTC') - interval '3 days' AND w."createdAt" < cur."cursorAt" - interval '30 minutes' GROUP BY 1, 2)
SELECT cur."shopName",
       (SELECT count(*) FROM ev WHERE ev."channelId" = cur."channelId") AS don_co_webhook,
       (SELECT count(*) FROM ev WHERE ev."channelId" = cur."channelId" AND EXISTS (SELECT 1 FROM "sync_shadow_orders" s WHERE s."channelId" = ev."channelId" AND s."orderCode" = ev.code)) AS bong_thay,
       (SELECT string_agg(code || '@' || to_char(first_at, 'DD HH24:MI'), ', ') FROM ev WHERE ev."channelId" = cur."channelId"
          AND NOT EXISTS (SELECT 1 FROM "sync_shadow_orders" s WHERE s."channelId" = ev."channelId" AND s."orderCode" = ev.code)) AS chi_cu,
       (SELECT count(*) FROM "sync_shadow_orders" s WHERE s."channelId" = cur."channelId"
          AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."channelId" = s."channelId" AND o."orderCode" = s."orderCode")) AS chi_moi
FROM cur;
-- 429 / lùi theo khóa
SELECT key, failures, factor, hits, to_timestamp("blockedUntilMs"/1000) AS blocked_until, "lastError", "updatedAt" FROM "api_rate_keys" ORDER BY hits DESC;
```
Log worker: `[read-lanes] <sàn> "<gian>" orders-shadow: …` chỉ in khi có gì khác thường (co, đáy tràn, đọc lại, thử lại trang, hết ngân sách);
`[gateway] 429 …` khi lùi; `[cursor-reader] … vẫn lệch tổng` = H8 trên sàn thật.

**Tiêu chí đạt để sang lát 2 (ghi Order qua đường mới, theo cờ gian):** 3–7 ngày trên ≥ 2 gian: `chi_cu` rỗng (sự kiện sàn gửi mà bóng
không thấy — trừ sự kiện không phải đơn, xem tay), trễ con trỏ p99 < 15', không `floorOverflows`, 429 theo khóa không lan sang gian khác
(api_rate_keys chỉ có khóa gian/endpoint). Lệch = dừng gian đó (xóa dòng), tìm gốc, không chỉnh số.

**Chạy thật 19/10 13:12 VN (ghi danh TikTok `Siêu Thị 8686` + Shopee `ANO Official Store` qua SQL trên Supabase):** làn nhặt trong < 2 s sau
INSERT; ANO 1 trang → 2 mã; 8686 3 trang → 132 mã, dải update_time 05:42:47 → 06:10:04 UTC = đúng cửa sổ [ghi danh − 30', now − 2'];
cả hai `caught_up`, trễ 3', thuê bao đã trả, tới hạn lại sau 10'; khóa GCRA `TIKTOK:<app>|shop:7494607438764411097` f0 h0 (0 lần 429);
134/134 mã bóng có trong Order (chi_moi = 0). **Lượt 2 lúc 06:22:09 UTC** (đúng 10' sau, không cần ai nhắc): cửa sổ [06:10:06, 06:20:09],
8686 1 trang +27 mã (159), ANO 1 trang +0; cả hai `caught_up`, trễ 3'. Lộ 3 điều:
(a) `Order` không có `updatedAt` → SQL so khớp đổi sang webhook_events (ở trên).
(b) Shopee `get_order_list` không trả `order_status` nếu không xin `response_optional_fields` → bóng Shopee status NULL — lát 2 đọc chi tiết nên không sửa ở lát 1.
(c) So 33 đơn có webhook của 8686 trong cửa sổ lượt 1: 31 thấy, 2 đơn MỚI (sự kiện 06:02 và 06:08) "sót" — nhưng lượt 2 thấy ngay với
update_time **06:10:50 / 06:16:37** (> con trỏ 06:10:06): đơn đổi tiếp (chuẩn bị hàng) nên update_time nhảy sang cửa sổ kế. KHÔNG phải sót;
SQL so khớp phải chừa 30' sát con trỏ. **Sót thật = sót bền qua nhiều lượt.**
**Số đáng chú ý cho lát 2 (dung lượng):** 132 mã đổi update_time / 28' ở 8686 nhưng chỉ 22 có webhook (99 IN_TRANSIT — mốc vận chuyển làm
nhảy update_time mà sàn không bắn sự kiện) → đọc theo update_time thấy ≈ **5–6× số biến động có webhook** (H7 đếm webhook, không đếm cái này).
TikTok `orders/search` trả trọn đơn nên không tốn lệnh chi tiết; Shopee danh sách → chi tiết sẽ nhân lệnh theo tỷ lệ này — đo trên ANO khi đủ số
(2 đơn/2 lượt chưa nói được gì). Script `scripts/tiktok-search-probe.ts` (chỉ đọc, Render shell) để hỏi thẳng sàn khi nghi sót thật.

**Lát 2 trở đi (chưa làm):** chi tiết đơn + ghi qua `order-sync-write` theo cờ gian; luồng hoàn / tài chính; thẻ HQ p50/p99; Pha D gỡ đường cũ.

### 5c.1 Kiểm 22/10 (3 ngày) + 23/10 (4 ngày) — ĐẠT tiêu chí, chờ anh chốt bật lát 2

Đo qua Chrome anh (Supabase SQL chỉ đọc + Render Logs worker 7 ngày). **Nhắc 22/10 08:00 không chạy được** (Chrome chưa kết nối) — đo tay
lúc ~09:50 22/10 rồi anh bảo "kiểm tra lại" sáng 23/10 (02:10 UTC). Số 23/10:

| Tiêu chí 5c | Siêu Thị 8686 (TikTok) | ANO Official Store (Shopee) | Kết luận |
|---|---|---|---|
| `chi_cu` rỗng (sự kiện sàn từ mốc ghi danh 19/10 05:42 UTC, chừa 30' sát con trỏ) | 3.054 / 3.054 | 257 / 257 | ✅ cả hai NULL (22/10: 2.560/2.560 và 213/213) |
| `chi_moi` (bóng thấy mà Order không có) | 0 (bóng 3.692 mã) | 0 (bóng 260 mã) | ✅ |
| Trễ con trỏ lúc đo (`tre_phut`) | 4' · caught_up · 1 trang · cửa sổ 60' | 5' · caught_up · 1 trang · cửa sổ 60' | ✅ |
| Trễ phát hiện `firstSeenAt − platformUpdatedAt` (chỉ dòng `seenCount = 1`, từ 19/10 07:00; n = 1.376) | min 2' · p50 7' · p90 11,2' · **p99 11,9'** · max 12,0' | Shopee list không trả update_time → không đo được (chỉ có log "trễ 2'") | ✅ p99 < 15' (nhịp 10' + chừa 2') |
| `floorOverflows` / co cửa sổ / lệch tổng (H8) | log 7 ngày: 5 dòng `[read-lanes]` đều "co 0, đáy tràn 0, đọc lại 1–2, trang thử lại 0"; **0 dòng `[cursor-reader]`** | không có dòng nào (gian nhỏ, không có gì khác thường) | ✅ |
| 429 theo khóa | `TIKTOK:<app>|shop:7494607438764411097`: hits 0, factor 1, failures 0 | `SHOPEE:2044679|shop:239068349`: hits 3, factor 1 — cả 3 do **endpoint Ads** (get_product_level_campaign_setting_info 21/10 22:23 UTC), không phải khóa đơn | ✅ không lan; không có khóa endpoint đơn nào bị 429 |

**Ghi chú đọc số:**
- Câu so khớp 5c với `interval 'N days'` thô cho ra 122 + 23 (22/10) / 140 + 11 (23/10) "chi_cu" — **toàn sự kiện trước 19/10 05:42 UTC** (trước lúc bóng
  bắt đầu, con trỏ khởi đầu = ghi danh − 30'). Không phải sót. Lần sau thay `w."createdAt" >= now() − interval` bằng `>= timestamp '<cursorAt ban đầu>'`.
- Khoảng trống không ghi > 20' ở 8686: 20/10 16:08→16:48 UTC (23:08 VN) và 22/10 00:14→00:44 UTC (07:14 VN) — giờ vắng đơn; max trễ phát hiện vẫn 12'
  nên không phải kẹt. ANO trống tới 4 h là bình thường (ít đơn). Chưa đối chiếu với mốc restart worker (nhiều lần boot 19/10 do deploy; OOM 21/10).
- Trễ phát hiện tính trên `seenCount = 1`: dòng thấy lại nhiều lần có `platformUpdatedAt` mới hơn `firstSeenAt` (âm) nên loại — 8686 có 2.291 đơn thấy lại.
- Khóa GCRA theo gian dùng chung giữa Ads và đọc đơn (ANO: 3 lần 429 Ads đã phạt khóa gian) → khi Ads 429, đọc đơn gian đó chậm theo (đúng N5). Để ý khi bật lát 2.
- Dung lượng cho lát 2: 8686 ≈ 920 mã/ngày qua update_time, 62 % đơn thấy lại; ANO 65 mã/ngày.

**Đề xuất bật lát 2 (chờ anh chốt):** gian nhỏ = **ANO Official Store** (Shopee, `cmshe0487007oiz3pg41t2vb0`) — ít đơn, đã có bóng 4 ngày để so,
và đi qua nhánh chi tiết `get_order_detail` theo lô 50 (TikTok không cần chi tiết nên không kiểm được nhánh này). SQL bật ở 5d; theo dõi log
`[read-lanes] … orders: … ghi: tạo/sửa/không đổi/đụng` 7 ngày + so Order hai đường. Nhắc đo lần 3: 26/10 08:30 (`kiem-bong-doc-san-5c-lan-2`).

### 5c.2 Kiểm 26/10 (7 ngày, nhắc tự động `kiem-bong-doc-san-5c-lan-2` 08:30) — ĐẠT 4/4, lộ 1 giới hạn sàn đã biết

Đo 26/10 01:41 UTC (08:41 VN) qua Chrome anh: Supabase SQL chỉ đọc (dán bằng JS vào Monaco để né bẫy tự đóng `[`) + Render Logs worker 7 ngày.
Cửa sổ `interval '7 days'` lùi tới 19/10 01:41 UTC — trước mốc ghi danh 05:42:47, nên câu so khớp dùng `greatest(now − 7 days, mốc ghi danh)`
(564 + 63 sự kiện trước mốc bị loại đúng như 5c.1 dặn). Luồng `orders` (lát 2) vẫn **0 dòng** — chưa bật gian nào.

| Tiêu chí 5c | Siêu Thị 8686 (TikTok) | ANO Official Store (Shopee) | Kết luận |
|---|---|---|---|
| `chi_cu` theo MÃ ĐƠN (sự kiện từ 19/10 05:42 UTC, chừa 30' sát con trỏ) | **4.707 / 4.707**, NULL | 377 / 376 — 1 mã `261016Q0XW7ADR` (TO_RETURN 24/10 16:59 UTC, xem dưới) | ✅ TikTok; ✅ Shopee sau khi loại trả hàng |
| Soi theo TỪNG SỰ KIỆN (bóng thấy lại đơn sau `update_time` trong payload) | 0 sự kiện hụt (DELIVERED 4.404, UNPAID 2.168 …) | 1.856 sự kiện, hụt 21 → **12 là webhook đến muộn** (Shopee đẩy lại 22–23/10, `update_time` payload sớm hơn lúc nhận 5–33 giờ, bóng đã thấy đơn SAU update_time) + **9 sót thật = 8 TO_RETURN + 1 code 4** (đẩy mã vận đơn, `261022ANPAJCWX`) | ✅ xem ghi chú |
| `chi_moi` | 0 (bóng 5.790 mã) | 0 (bóng 377 mã) | ✅ |
| Trễ con trỏ lúc đo | 3' · caught_up · 1 trang · 60' | 5' · caught_up · 1 trang · 60' | ✅ |
| Trễ phát hiện `firstSeenAt − platformUpdatedAt` 7 ngày (`seenCount = 1`, n = 2.417) | min 2,0' · p50 7,1' · p90 11,2' · **p99 12,0'** · max 29,0' — 8 dòng > 15' đều ở lượt ĐẦU 19/10 06:00 UTC (đọc bù từ ghi danh − 30'); ngoài lượt đầu max ≤ 15' | Shopee list không trả update_time | ✅ |
| Khoảng trống ghi lớn nhất 7 ngày | 80' kết thúc 21/10 00:40 UTC — trùng chuỗi khởi động lại worker (OOM 21/10, log boot 17:03→00:30 UTC) | 521' kết thúc 25/10 02:15 UTC — đêm vắng đơn | ✅ không kẹt |
| `floorOverflows` / co / H8 (log) | `[read-lanes]` 5 dòng khác thường (20/10 02:54, 21/10 09:10 · 21:43 · 22:03, 23/10 02:47 VN) đều "co 0, đáy tràn 0, đọc lại 1–2, trang thử lại 0, cửa sổ học 60', trễ 2'"; `[cursor-reader]` **0 dòng** | không có dòng nào | ✅ |
| 429 theo khóa | `TIKTOK:<app>\|shop:7494607438764411097` hits 0 | `SHOPEE:2044679\|shop:239068349` hits 3 (Ads 21/10, không đổi từ 23/10) | ✅ không có khóa endpoint đơn nào; toàn bộ `[gateway] 429` 7 ngày là Ads (`get_all_cpc_ads_daily_performance`, `get_total_balance`, `get_product_recommended_roi_target`) |

**Giới hạn sàn lộ ra (không phải lỗi đường mới):** yêu cầu Trả hàng/Hoàn tiền Shopee (push code 3 trạng thái `TO_RETURN`) và đẩy mã vận đơn (code 4)
**không làm đơn xuất hiện lại ở `get_order_list` trục `update_time`** — 8/13 TO_RETURN của ANO trong 7 ngày bóng không thấy lại (5 còn lại thấy
vì đơn đổi trạng thái khác cùng lúc), dù payload push ghi `update_time` = giờ sự kiện. Mã nguồn đã biết điều này từ 02/10 (`integrations/shopee/returns-sync.ts`
đầu tệp: "cả webhook order_status_push lẫn get_order_list trục update đều KHÔNG nhìn thấy" → luồng riêng `get_return_list` theo update_time, worker 10'/lần)
và đường cũ quét đơn cũng dùng đúng API này, nên **lát 2 không mất gì so với hôm nay** (webhook + returns-sync vẫn chạy). Hệ quả cho sau:
(1) câu SQL so khớp 5c loại sự kiện `status = 'TO_RETURN'` và code 4 (hoặc đọc từ cột `Order.returnStatus`); (2) mục 5e "luồng hoàn qua máy đọc con trỏ"
phải đi bằng `get_return_list`, không được dựa danh sách đơn; (3) Pha D tắt đường cũ KHÔNG được tắt returns-sync.
Chưa kiểm chứng bằng `get_order_detail` xem `update_time` của đơn có thật sự không nhảy (cần Render shell) — chỉ suy từ 8 ca + ghi chú mã nguồn 02/10.

**Kết luận:** 7 ngày trên 2 gian — ĐẠT cả 4 tiêu chí (chi_cu rỗng bền sau khi loại giới hạn sàn, p99 12' < 15', 0 đáy tràn, 429 không lan).
**Đề xuất bật lát 2 trên ANO Official Store** (`cmshe0487007oiz3pg41t2vb0`, đi nhánh `get_order_detail` lô 50 — nhánh TikTok không kiểm được).
**✅ Anh chốt 26/10 ~09:00: BẬT, theo lịch 20:00 ngày 28/10 → 26/10 tối anh DỜI sang 22:00 ngày 28/10** (nhường 20:00 cho lượt sửa phép tự kiểm hòa vốn quảng cáo; nhắc đo 24 giờ theo đó là 29/10 22:30) — nhắc tự động `hubsell-bat-lat-2-ano-28-10-20h` chạy câu INSERT dưới qua Supabase SQL Editor (Chrome anh),
kiểm `sync_cursors` sau 2–5′ + dòng log `[read-lanes] … orders … ghi:` đầu tiên, rồi tự đặt 2 nhắc đo (29/10 20:30 đọc 24 giờ; 04/11 08:30 đo 7 ngày + SQL so lệch hai đường → tiêu chí sang Pha D).
Chỉ bật MỘT gian ANO; không đụng 8686; Pha D vẫn chờ anh gọi.
```sql
-- Bật lát 2 (ghi Order qua đường mới) cho ANO — dán Supabase SQL Editor, chạy một lần
INSERT INTO "sync_cursors" ("channelId","stream","cursorAt","windowMs","lane","dueAt","updatedAt")
SELECT id, 'orders', (now() AT TIME ZONE 'UTC') - interval '30 minutes', 3600000, 'orders', (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC')
FROM "Channel" WHERE id = 'cmshe0487007oiz3pg41t2vb0' AND status = 'ACTIVE' ON CONFLICT DO NOTHING;
-- Kiểm sau 2': SELECT stream, "lastStatus", "lastPages", "lastRunAt" FROM "sync_cursors" WHERE "channelId" = 'cmshe0487007oiz3pg41t2vb0';
-- Tắt: DELETE FROM "sync_cursors" WHERE stream = 'orders' AND "channelId" = 'cmshe0487007oiz3pg41t2vb0';
```
Theo dõi 7 ngày: log `[read-lanes] SHOPEE "ANO Official Store" orders: … ghi: tạo/sửa/không đổi/đụng` (kỳ vọng tạo ≈ 0), SQL so lệch hai đường (5e lát 0 mục 2).
~~`api_rate_keys` thêm khóa `ep:/api/v2/order/get_order_detail`~~ — SAI kỳ vọng (sửa 28/10): cổng chỉ ghi dòng `api_rate_keys` cho khóa có trần cấu hình
(`gcraTake` bỏ qua `emissionMs 0`) hoặc khi bị phạt 429; `get_order_detail`/`get_order_list` không cấu hình trần → **không có dòng = chưa gặp 429**, đúng thiết kế.

### 5c.3 ĐÃ BẬT lát 2 cho ANO — 28/10 21:42:31 VN (anh: "Làm lát 2 ANO em nhé, đẩy sớm lịch 22h")

Làm tay trong phiên (lịch `hubsell-bat-lat-2-ano-28-10-20h` 23:00 đã TẮT để khỏi chạy trùng). Hai lượt đẩy cùng tối đã lên prod và kiểm xong trước
(6d8ebc4a 20:30 phép hòa vốn TikTok; 4b8d7f1d 21:30 giảm quét đĩa — Render `/health` + /channels đã kiểm 21:50) → tách được nguyên nhân nếu có sự cố.

| Bước | Kết quả đọc được (Supabase SQL Editor + Render Logs, Chrome anh) |
|---|---|
| Kiểm trước (21:41) | `Channel` ANO `ACTIVE`; `orders-shadow` `caught_up`, 1 trang, lượt 14:32:09 UTC; **0 dòng** `sync_cursors` stream `orders` toàn hệ |
| INSERT (14:42:31 UTC) | RETURNING 1 dòng: `cursorAt` 14:12:31 (−30′), `dueAt` 14:42:31, `windowMs` 3.600.000, lane `orders` |
| Lượt đầu (14:42:34 UTC, 3 s sau) | `orders` **`caught_up`**, 1 trang, `cursorAt` → 14:40:34 (trễ 2′), `dueAt` 14:52:34; **không có dòng log** `[read-lanes] … orders` = `wrote 0` + không co/đáy tràn/đọc lại/thử lại (worker chỉ log khi có ghi hoặc bất thường, `read-lanes.ts:50`). Bóng cùng lúc thấy 2 mã trong 35′; `Order` ANO có 1 đơn tạo sau 21:12 → đường cũ/webhook đã ghi trước, đường mới không đổi gì — đúng kỳ vọng "tạo ≈ 0" |
| Lượt 2 (14:52:36 UTC, đúng nhịp 10′) | `caught_up`, 1 trang, `cursorAt` → 14:50:36 (trễ 2′), `dueAt` 15:02:36; vẫn không dòng log (0 ghi) — bóng lượt 14:52:16 cùng kết quả |
| Render Logs 1 giờ | `[read-lanes]` chỉ 2 dòng boot (2 lần deploy 20:30 + 21:30); 0 dòng `cursor-reader`, 0 `persist`, 0 `[gateway] 429` khóa đơn; log ANO còn lại là Ads-pulse/Token-refresh/đối soát TikTok bình thường |
| `api_rate_keys` | 0 khóa `order` (xem ghi chú trên); khóa gian `SHOPEE:2044679\|shop:239068349` hits 3 (Ads 21/10, không đổi) |

Nhắc đo đã tạo (anh duyệt 21:58 sau khi bộ lọc Auto từ chối 4 lần): **29/10 21:45** `hubsell-doc-24h-lat-2-ano-29-10` đọc 24 giờ đầu (sync_cursors caught_up, log `ghi:`, lỗi persist, 429 khóa gian ANO, so số đơn hai đường); **04/11 08:30** `hubsell-do-7-ngay-lat-2-ano-04-11` đo 7 ngày + SQL so lệch hai đường
theo mã (`shippingStatus`/`returnStatus`/`totalAmount`/số dòng hàng) → tiêu chí sang Pha D (5d). Tắt khẩn: câu DELETE ở 5c.2.

**Đọc 24 giờ 29/10 (nhắc tự động `hubsell-doc-24h-lat-2-ano-29-10`, đo 21:46–21:55 VN = 14:46–14:55 UTC, Chrome anh: Supabase SQL chỉ đọc + Render Logs 24 h) — ĐẠT 5/5 tiêu chí, chưa sửa gì, giữ nguyên bóng.**

| Mục | Số đọc được | Kết luận |
|---|---|---|
| 1. `sync_cursors` ANO | `orders` **caught_up**, 1 trang, lượt 14:37:08 UTC, con trỏ 14:35:08, `dueAt` 14:47:08, cửa sổ 60′ (lúc đo 14:46:54 trễ 12′ = sát cuối nhịp 10′; trễ sau mỗi lượt 2′ theo log); `orders-shadow` caught_up, lượt 14:46:48, con trỏ 14:44:48 (trễ 2′). Toàn hệ: `orders` **1 dòng** (chỉ ANO), `orders-shadow` 2 dòng | ✅ bền, không `budget`/`aborted` |
| 2. Render Logs 24 h `[read-lanes] … orders:` | **13 lượt có ghi** (VN: 28/10 22:02 · 22:52; 29/10 00:13 · 08:44 · 09:24 · 09:54 · 12:05 · 15:25 · 18:16 · 18:26 · 20:37 · 21:37 · 21:47), tất cả `caught_up`, 1 trang / 1–4 dòng, co 0, đáy tràn 0, đọc lại 0, thử lại 0, trễ 2′; **tổng ghi: tạo 0, sửa 15, không đổi 13, đụng 0**. `[cursor-reader]` 0, `[lane orders]` 0, `order-write` 0, lỗi persist 0 (50 dòng khớp "persist" đều là chữ "If the issue persists" trong lỗi TikTok 36009003 của Auto-sync, không liên quan). `[gateway] 429` 19 dòng **toàn Ads** (14 `get_all_cpc_ads_daily_performance`, 5 `get_product_level_campaign_setting_info`), **0 dòng shop 239068349, 0 dòng endpoint đơn** | ✅ tạo ≈ 0, 0 lỗi, 429 không lan |
| 2b. Boot worker | 30 dòng `[read-lanes] làn orders × 4 luồng` = 30 lần worker khởi động trong 24 h — trang Events chỉ liệt kê deploy (10 Auto-Deploy gần nhất + 1 Manual, không dòng crash/restart), khớp ~45 commit push 29/10. Con trỏ nằm trong DB nên khởi động lại không mất lượt (13 lượt ghi rải đều, lượt kế sau boot vẫn đúng nhịp) | ✅ không phải sự cố |
| 3. `api_rate_keys` | 5 khóa ANO đều Ads: `shop:239068349` hits 3 (21/10, không đổi); `ep:/api/v2/ads/get_all_cpc_ads_daily_performance` hits 22 factor 0,5 (cập nhật 28/10 06:01 UTC — TRƯỚC lúc bật); 2 khóa Ads khác hits 0–2. **Không có khóa `ep:/api/v2/order/...`** = chưa gặp 429 đơn (đúng thiết kế); tổng 299 dòng | ✅ |
| 4. So hai đường 24 h | webhook ANO **281 sự kiện / 95 đơn** (code 3 = 202, code 4 = 79); bóng `lastSeenAt` 24 h **96 đơn** (firstSeen 39; tổng bóng 504); `Order` ANO `createdAt` 24 h **39** (= 39 mã bóng thấy lần đầu). Đơn có webhook mà bóng không thấy: **rỗng**; đơn bóng thấy mà `Order` không có: **rỗng**. Đối chiếu trạng thái 92 đơn có `status` trong payload webhook mới nhất ↔ `Order`: **0 lệch** — CANCELLED→CANCELLED 4, IN_CANCEL→CANCELLED 2, COMPLETED→DELIVERED 28 (1 ret RECEIVED), SHIPPED→SHIPPING 27, TO_CONFIRM_RECEIVE→SHIPPING 21, READY_TO_SHIP→PENDING 7, UNPAID→PENDING 1, TO_RETURN→AWAITING 2; bóng thấy lại sau sự kiện 90/92 (2 không: `261027PJ3EAV91` TO_RETURN = giới hạn Shopee 5c.2; `261029VMQ1UV2S` UNPAID 14:45 UTC = 2′ trước lúc đo, chưa tới lượt) | ✅ |

Đọc thêm: "tạo 0 / sửa 15" nghĩa là đường mới chỉ cập nhật đơn đã có (mốc vận chuyển làm nhảy `update_time` mà sàn không bắn webhook — đúng ghi nhận 5c "5–6× biến động có webhook"), không tạo đơn nào mà đường cũ chưa có. Ghi chú ngoài phạm vi: 21:02 VN có 1 dòng `[TikTok] QUÁ TẢI /return_refund/202309/returns/search HTTP 429` — thuộc lát B đối soát đơn hoàn (DON-HOAN-VA-SAO-KE mục 8.5 — anh gỡ lát B cùng đêm, mục 8.7), không phải lớp đọc này. **Không làm gì thêm**; nhắc 04/11 08:30 (`hubsell-do-7-ngay-lat-2-ano-04-11`) đo 7 ngày + SQL so lệch theo mã → tiêu chí Pha D. Pha D / lát 0 vẫn chờ anh gọi.

**Đo 7 ngày 04/11 (nhắc tự động `hubsell-do-7-ngay-lat-2-ano-04-11`, đọc 09:06–09:25 VN = 02:06–02:25 UTC, Supabase SQL chỉ đọc qua Chrome anh) — CHƯA đủ điều kiện sang Pha D. Phần SQL sạch, phần log CHƯA ĐO vì Render đã đăng xuất.** Không sửa gì, không bật gian nào.

Kỳ đo tính từ lúc bật 28/10 14:42:31 UTC, mới **6 ngày 11 giờ 24′**; đủ 7 ngày lúc 21:42 VN tối 04/11.

| Tiêu chí 5d | Số đọc được | Kết luận |
|---|---|---|
| Đủ 7 ngày | 6 ngày 11 giờ 24′ | **CHƯA ĐỦ** |
| ≥ 2 gian ghi song song | 1 gian (ANO), nhánh TikTok chưa ghi lượt nào | **KHÔNG ĐẠT** |
| Không lệch Order/OrderItem | 376 đơn: 0 ca lệch chưa giải thích được; 253 đơn mới không đơn nào 0 ₫ hoặc 0 dòng hàng | **ĐẠT trên 1 gian** (giới hạn cách đo ở dưới) |
| Trễ p99 < 15′ | Cách 5c: **p99 11,8′**. Cách ghi trong lịch: p99 16,8′ | **ĐẠT theo cách 5c**, xem mục 4 |
| Không lỗi persist lặp | Không đọc được log Render | **CHƯA ĐO** |

**1. `sync_cursors` (đọc 02:06:03 UTC):**

| Luồng | Trạng thái | Trang | Lượt gần nhất | Con trỏ | Trễ lúc đọc | Cửa sổ |
|---|---|---|---|---|---|---|
| ANO `orders` | caught_up | 1 | 02:01:34 | 01:59:33 | 6′ | 60′ |
| ANO `orders-shadow` | caught_up | 1 | 02:01:08 | 01:59:08 | 7′ | 60′ |
| 8686 `orders-shadow` | caught_up | 2 | 02:03:55 | 02:01:54 | 4′ | 60′ |

**2. Log Render: CHƯA ĐO.** `dashboard.render.com` chuyển về trang đăng nhập (`/login-next`), phiên hết hạn; em không tự đăng nhập. Nên **chưa có**: tổng tạo/sửa/không đổi/đụng 7 ngày, số lượt khác caught_up, co/đáy tràn/đọc lại/thử lại, dòng `cursor-reader`, lỗi persist, `[gateway] 429`. Bộ lọc khi đo lại: `read-lanes`, `cursor-reader`, `persist` (bỏ chữ "If the issue persists" của lỗi TikTok 36009003), `[gateway] 429`.
Phần đọc được từ DB: `api_rate_keys` **0 khóa đơn, 0 hits** trên 333 khóa. Các khóa ANO đều Ads: `get_all_cpc_ads_daily_performance` hits 35 (29/10 là 22), `get_product_level_campaign_setting_info` 4, `get_total_balance` 1, khóa gian `shop:239068349` hits 3 không đổi từ 21/10 (ngoài Ads = 0).

**3. So lệch hai đường** (1.914 sự kiện webhook ANO trong kỳ, code 4 = 554):
- **(a) Trạng thái mới nhất trong payload ↔ `Order.shippingStatus`, loại TO_RETURN và code 4: 376 đơn.** Khớp trực tiếp theo `mapShopeeStatus` 357: COMPLETED→DELIVERED 184, TO_CONFIRM_RECEIVE→SHIPPING 67, SHIPPED→SHIPPING 52, CANCELLED→CANCELLED 32, PROCESSED→PROCESSED 20, READY_TO_SHIP→PENDING 2. Khác nhãn 19, đều đọc được nguyên nhân:
  - IN_CANCEL→CANCELLED **14**: 14/14 có sự kiện CANCELLED lệch `update_time` không quá 60 giây; câu lấy "mới nhất" nhặt phải IN_CANCEL. Không lệch (mẫu `261029UGKYDUUE`, `261029URKAEJDW`).
  - TO_CONFIRM_RECEIVE→DELIVERED **4**: `261028T4P8EXEC`, `261029UFRD6K72`, `261029USGKY457`, `261029VKURBXP2`. Cả 4 có TO_RETURN sau đó (bị câu so loại) và `returnStatus` AWAITING; `mapShopeeStatus` đưa TO_RETURN về DELIVERED. Không lệch.
  - COMPLETED→CANCELLED **1**: `26102183NBVE4N`, `returnStatus` DAMAGED, `returnedAt` 31/10 05:15:41 UTC, sau webhook COMPLETED 30/10 17:48 và sau lượt bóng cuối 19:32. Suy từ mã: `routes/orders.ts:1677–1694` (xử lý hàng hoàn hư hỏng) đặt DAMAGED kèm CANCELLED. Không phải lệch giữa hai đường. Đọc mã thấy `planShopeeOrderUpdate` (`shopee/service.ts:727`) không chặn ghi đè trạng thái này nếu đơn được quét lại; chưa thấy xảy ra, chung cho cả hai đường.
- **TO_RETURN (ngoài câu trên): 10 đơn.** AWAITING/DELIVERED 7; NONE/DELIVERED 2 (`2611016X9MJSP8`, `26110280GPC3HS`, đều có COMPLETED sau TO_RETURN); AWAITING/SHIPPING 1 (`2610313EJMPTBA`: TO_RETURN 01/11 12:54, bóng thấy lần cuối 03:18). Ca cuối `returnStatus` đúng nhưng `shippingStatus` vẫn SHIPPING, **chưa rõ vì sao**, cần xem log hoặc gọi chi tiết đơn.
- **(b) Bóng `lastSeenAt` trong kỳ 379 đơn, không có trong `Order`: 0.**
- **(c) `Order` tạo trong kỳ 253 đơn: `totalAmount` = 0: 0; 0 dòng hàng: 0.**
- **(d) `Order` tạo 253 ↔ bóng thấy lần đầu 254.** `Order` không có trong bóng: 0. Bóng thừa 1 = `261016Q0XW7ADR`: đơn đã có từ trước kỳ, bóng thấy lần đầu 29/10 01:14 (chính là mã sót TO_RETURN ở 5c.2), không phải đơn thiếu.

**Giới hạn cách đo:** hai đường ghi CÙNG bảng qua CÙNG hàm upsert, không có bản sao riêng của từng đường. Nên SQL chỉ phát hiện được `Order` sai so với webhook hoặc bóng, không so được `totalAmount`/số dòng hàng giữa hai đường. So từng cột đúng nghĩa cần ghi lại kết quả đường mới trước khi upsert; hiện không có.

**4. Trễ phát hiện (bóng Shopee không có `update_time`, n = 254):**

| Cách tính | min | p50 | p90 | p99 | max | > 15′ |
|---|---|---|---|---|---|---|
| Lịch giao: `firstSeenAt − webhook.createdAt` của sự kiện ĐẦU TIÊN (bảng không có cột `receivedAt`) | −1,4′ | 8,2′ | 15,6′ | **16,8′** | 21,6′ | 35 |
| Giống 5c: `firstSeenAt − update_time` payload của sự kiện gần nhất trước `firstSeenAt` | 2,0′ | 5,7′ | 11,2′ | **11,8′** | 12,0′ | 0 |

Hai cách lệch nhau vì `get_order_list` đi theo `update_time` MỚI NHẤT: đơn UNPAID sang READY_TO_SHIP sau khoảng 5′ (các đơn đã soi đều thế, chưa đếm riêng) làm đơn nhảy sang cửa sổ sau, và 12′ + 5′ khớp mức 16–17′. Cách 2 cùng định nghĩa với số 8686 ở 5c.2 (12,0′) nên em dùng để xét tiêu chí; cách 1 là số lịch yêu cầu, giữ nguyên để anh thấy. Webhook vẫn ghi đơn sớm hơn trong lúc đường cũ còn chạy, nên đây chỉ là trễ của riêng đường mới, tức mức khách sẽ chịu nếu webhook hỏng sau Pha D.

**Kết luận:** chưa đủ điều kiện sang Pha D (và theo chốt của anh, lát 0 chỉ khi anh gọi). Còn thiếu 3 việc: (1) đọc log Render 7 ngày, cần anh đăng nhập lại; (2) đo lại sau 21:42 tối 04/11 cho đủ 7 ngày; (3) gian thứ hai.
**Đề xuất, không tự làm:** nếu log ANO sạch thì bật thêm một gian TikTok nhỏ để kiểm nhánh TikTok. Ứng viên theo số đơn 7 ngày (ACTIVE, không ngủ đông): `BeuOne` 30 (`cmvtfv0x2025yhc3ra1zumnp0`), `Nere Lab Giai Phap Da Thong Minh` 34, `HOANGVY JEANS KID` 35. Chọn `BeuOne` chỉ vì nhỏ nhất (mặc định tự chọn, chưa kiểm token). Kỳ 7 ngày của tiêu chí sẽ tính lại từ lúc bật gian này. Lỗi persist lặp hoặc tạo đơn bất thường khi đọc log: câu tắt ở 5c.2.

```sql
-- So lệch (a): trạng thái payload mới nhất ↔ Order, mẫu cho từng gian Shopee (5e lát 0 mục 2).
-- Lấy mốc bật làm sàn, loại TO_RETURN và code 4 (giới hạn Shopee 5c.2). IN_CANCEL và CANCELLED sát nhau: đọc thêm sự kiện cùng phút.
WITH ev AS (SELECT DISTINCT ON (w."entityId") w."entityId" code, w.payload::jsonb #>> '{data,status}' st
  FROM webhook_events w
  WHERE w.source='SHOPEE' AND w."shopId"='<externalShopId>' AND w."createdAt" >= timestamp '<mốc bật UTC>' AND w."entityId" IS NOT NULL
    AND w."eventType"<>'4' AND coalesce(w.payload::jsonb #>> '{data,status}','')<>'TO_RETURN'
  ORDER BY w."entityId", (w.payload::jsonb #>> '{data,update_time}')::bigint DESC NULLS LAST, w."createdAt" DESC)
SELECT ev.st, o."shippingStatus"::text, count(*), min(ev.code) mau
FROM ev LEFT JOIN "Order" o ON o."channelId"='<channelId>' AND o."orderCode"=ev.code GROUP BY 1,2 ORDER BY 3 DESC;
```

## 5d. Pha C lát 2 — "ghi Order qua đường mới" (19/10/2026, anh: "code lát 2 … cờ riêng, chưa bật, trong lúc bóng chạy")

Luồng **`orders`** (cờ gian = dòng `sync_cursors` stream `orders` — tách khỏi `orders-shadow`; **CHƯA bật gian nào**). Khác lát 1 ở
hai chỗ: lấy **chi tiết** (Shopee `get_order_detail` ≤ 50 mã/lệnh sau mỗi trang danh sách; Lazada `orders/items/get` ≤ 50 id/lệnh;
TikTok search đã trả trọn đơn) và **ghi Order bằng ĐÚNG hàm upsert của đường cũ** (`upsertShopeeOrderTx` / `upsertTiktokOrderTx`
(mới xuất) / `upsertLazadaOrderTx` + `plan*OrderUpdate` "chỉ ghi khi khác" + bù ảnh dòng hàng) — **một luật ghi đơn, hai đường đọc**.

| Tệp | Việc |
|---|---|
| `integrations/order-write-adapters.ts` | `writeOrderSpec(channel)` → `{ spec, stats }`; `fetchPage` qua cổng (khóa endpoint riêng cho chi tiết: `get_order_detail`, `orders/items/get`); `persist` đọc đơn đã có theo lô → bỏ qua đơn không đổi → upsert; phiếu đẩy tồn Lazada chốt ở `afterCommit` (móc mới của `StreamSpec`) |
| `workers/read-lanes.ts` | luồng `orders` → spec ghi; log `ghi: tạo/sửa/không đổi/đụng` khi có ghi |
| `scripts/shadow-enroll.ts` | `on <gian> --write` bật luồng `orders`; `off` tắt cả hai; `list` hiện cả hai |

**Hai quyết định thiết kế (ghi để Pha D khỏi hỏi lại):**
1. **Ghi từng đơn một giao dịch, con trỏ ghi SAU cả trang** — không gộp cả trang + con trỏ vào một giao dịch như N2 viết. Lý do: webhook
   và worker cũ chạy song song cùng đơn; trong Postgres một lỗi (đụng unique P2002 khi hai bên cùng tạo đơn mới) làm hỏng CẢ giao dịch,
   không thể bỏ qua một đơn rồi ghi tiếp. Bảo đảm N2 giữ nguyên về bản chất: con trỏ chỉ tiến khi mọi đơn của cửa sổ đã commit → chết
   giữa chừng = đọc lại, upsert idempotent = không nhân đôi. Đụng unique → đọc lại dòng rồi ghi lần hai (`stats.raced`), lỗi khác ném ra
   cho làn hẹn lại 5' (không nuốt).
2. **Chưa chuyển các việc phụ của đường cũ**: hỏi lại ước tính escrow Shopee cho đơn đổi trạng thái (`changedOrderCodes`), chuông giao
   thất bại Lazada, mốc nước cũ (`ordersWatermarkAt`), đo "cửa sổ TikTok" — đường cũ vẫn chạy song song trên gian bật cờ nên không mất;
   Pha D chuyển nốt khi tắt đường cũ.

**Kiểm (19/10):** `order-write-adapters.test` 6 ca (client + upsert giả: Shopee 70 mã → 2 lệnh chi tiết 50+20; TikTok không gọi chi tiết, đơn
không đổi không upsert; P2002 → ghi lần hai; Lazada phiếu tồn chốt sau commit, không chốt lại; lỗi khác ném nguyên); `order-write-db.test`
1 ca DB thật (search giả → `upsertTiktokOrderTx` THẬT: 2 đơn + dòng hàng tạo đúng, lượt 2 update_time đổi mà nội dung y hệt → không ghi,
lượt 3 giao xong → DELIVERED; con trỏ tiến); tsc sạch.

**Bật thử (khi tiêu chí 5c đạt + anh chốt) — gian nhỏ trước:**
```sql
INSERT INTO "sync_cursors" ("channelId","stream","cursorAt","windowMs","lane","dueAt","updatedAt")
SELECT id, 'orders', (now() AT TIME ZONE 'UTC') - interval '30 minutes', 3600000, 'orders', (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC')
FROM "Channel" WHERE id = '<channelId>' AND status = 'ACTIVE' ON CONFLICT DO NOTHING;
-- Tắt: DELETE FROM "sync_cursors" WHERE stream = 'orders' AND "channelId" = '<channelId>';
```
Theo dõi: log `[read-lanes] … orders: … ghi: tạo X, sửa Y, không đổi Z, đụng R` (kỳ vọng tạo ≈ 0 và sửa nhỏ vì đường cũ + webhook đã ghi
trước; `đụng` > 0 là bình thường ở đơn mới); `api_rate_keys` có thêm khóa endpoint chi tiết; so số đơn/tiền từng gian như 5c.
**Tiêu chí sang Pha D (tắt đường cũ theo cờ gian):** 7 ngày trên ≥ 2 gian ghi song song: không lệch Order/OrderItem giữa hai đường (SQL so
cột `shippingStatus/returnStatus/totalAmount` theo mã — soạn khi bật), trễ p99 < 15', không lỗi persist lặp.

### 5e. Việc SẼ làm — chờ bóng đạt tiêu chí (anh Trung 19/10: "chưa cần làm ngay thì không làm", nhắc 22/10)

Anh hỏi "Pha D có làm luôn không" → **chưa**: bóng mới chạy ~1 giờ, lát 2 chưa bật gian nào, đường mới còn thiếu 3 việc phụ.
Lịch: **22/10 08:00** nhắc kiểm 3 SQL 5c (bóng đủ 3 ngày) — nhắc trượt (Chrome tắt), đo tay 22/10 + 23/10: **ĐẠT** (5c.1); anh chốt 23/10 **chưa bật lát 2, chờ lượt đo 26/10 08:30 rồi quyết**. **26/10 08:41 đo lần 3 (7 ngày): ĐẠT 4/4** (5c.2) — lộ giới hạn Shopee TO_RETURN không qua get_order_list (returns-sync bù); SQL bật ANO soạn sẵn ở 5c.2 → **anh chốt 26/10: bật lúc 20:00 ngày 28/10** (nhắc `hubsell-bat-lat-2-ano-28-10-20h`).

| Khi nào | Việc | Ghi chú |
|---|---|---|
| ✅ **28/10 21:42** (anh chốt 26/10, đẩy sớm từ 22:00/23:00) | **ĐÃ BẬT lát 2** cho ANO Official Store (SQL 5c.2, kết quả 5c.3) | ghi song song 7 ngày; nhắc đo 29/10 21:45 + 04/11 08:30 đã tạo |
| ⏳ **04/11 đo được một phần** (5c.3 "Đo 7 ngày 04/11") | SQL ANO sạch, p99 11,8′. **Chưa đủ tiêu chí Pha D:** log Render chưa đọc được (đăng xuất), mới 6 ngày 11 giờ, mới 1 gian | anh đăng nhập Render + đo lại sau 21:42 04/11; gian thứ hai chờ anh chốt |
| Trước Pha D (làm được khi đã quyết bật lát 2) | **Pha D lát 0 — chuẩn bị, chưa bật gì:** (1) chuyển 3 việc phụ vào đường mới: hỏi lại ước tính escrow Shopee cho đơn đổi trạng thái (`changedOrderCodes` → `syncShopeePendingEscrowEstimates`), chuông giao thất bại Lazada (`noticeLazadaDeliveryFail`), thẻ HQ độ trễ đọc `sync_cursors` thay mốc nước cũ; (2) SQL so lệch hai đường theo mã đơn từng gian (`shippingStatus`/`returnStatus`/`totalAmount`/số dòng hàng); (3) công tắc tắt quét đơn đường cũ THEO GIAN (worker `order-auto-sync` bỏ qua tầng đơn của gian có cờ, webhook giữ nguyên), mặc định tắt | không đụng prod cho tới khi bật cờ |
| 7 ngày song song không lệch | **Pha D**: bật công tắc từng gian → gỡ mã cũ, trần trang rải rác, cờ; docs hợp đồng đọc sàn thay DONG-BO-GIAI-DOAN-3 mục 1 | mỗi bước có số trước–sau |
| Sau đơn | Luồng hoàn / tài chính (ví, escrow, sao kê) / Ads / sản phẩm qua máy đọc con trỏ | theo thứ tự mục 5 |
| ✅ **07/12 — KÉO LÊN TRƯỚC Pha D** (anh chốt "Làm lát 1") | Việc webhook TikTok đi qua cổng, bị bóp thì xếp lại thay vì ngủ trong slot — **mục 5f** | LÊN PROD `6ec28040` 07/12; BẬT 5 gian 15:03, **`all` từ 20:15:50 07/12** (biến worker `TIKTOK_WEBHOOK_GATEWAY_SHOPS`); ⏳ đo 24 giờ đầu của `all` |

### 5f. Lát 1 của "Sau đơn" kéo lên trước: việc webhook TikTok qua cổng, không ngủ trong slot (07/12/2026)

**Vì sao đảo thứ tự.** Lần nghẽn thứ 5 (07/12, số ở `docs/HQ-SUC-KHOE.md` mục 07/12): 4.771 việc chờ không tự rút, đơn của gian cả ba sàn
trễ trung vị 88′, khách kêu. Chốt 27/10 ("giữ thứ tự, chấp nhận ~8 gian trễ 15–45′ mỗi sáng") dựa trên tiền đề không còn đúng. Em nêu
một lần có số, anh chốt 07/12: **"Làm lát 1"**. Lát 2 (lượt quét hoàn / hủy TikTok qua cổng, gỡ làn RAM) CHƯA làm, chờ anh gọi.

**Lát 1 làm gì (mã):**

| Mảnh | Tệp | Nội dung |
|---|---|---|
| Phạm vi "đi qua cổng" | `integrations/tiktok/gateway-scope.ts` | `runInTiktokGatewayScope({shop, shopCipher}, fn)` (AsyncLocalStorage) + công tắc `tiktokWebhookViaGateway(shopId)` đọc `TIKTOK_WEBHOOK_GATEWAY_SHOPS` |
| Một cửa gọi sàn | `integrations/tiktok/client.ts` `callApi` | Lệnh ĐỌC của đúng gian đang trong phạm vi → `callMarketplace` (khóa `TIKTOK:<app>\|shop:<mã gian>`), gọi MỘT lần, không chờ làn RAM, không nghỉ-thử-lại tại chỗ. Lệnh ghi, lệnh của gian khác, lệnh ngoài phạm vi: đường cũ y nguyên (tách `sendTiktokOnce`, vòng thử lại cũ giữ nguyên hành vi) |
| 429 ở đâu lùi ở đó | `config/marketplace-read.ts` + `classifyTiktok` | Thêm trần gian × endpoint (chỉ đo + lùi, `perSec 0`) cho `cancellations/search`; `classifyTiktok` trả "unknown" với endpoint có dòng ấy → cổng lùi khóa gian × endpoint (luật A2), lệnh chi tiết đơn của gian vẫn đi. Endpoint khác của TikTok vẫn lùi khóa gian như cũ (gốc 1 s, đúng docs sàn) |
| Việc webhook | `integrations/tiktok/webhook-queue.ts` | Gian bật công tắc: `processTiktokOrderEvent` + `syncTiktokCancelRequests` chạy trong phạm vi; `finishStockPush` chạy NGOÀI phạm vi. Cổng hoãn lúc hỏi yêu cầu hủy (type 11) → vẫn chốt phiếu tồn rồi mới ném hoãn |
| Xếp lại việc | `workers/event-queue.ts` | `runOrderEventJob` bắt `GatewayDeferError` → `enqueue` lại cùng khóa gộp, hẹn `orderEventDeferSeconds` giây, kết thúc êm: không đốt lượt thử (hàng đợi chỉ cho 2 lần thử lại rồi báo chủ shop), không ghi lỗi vào `webhook_events` |

**Ba điểm thiết kế phải nhớ:**

1. **Hoãn không phải lượt hỏng.** Việc gốc kết thúc "xong", một việc MỚI cùng khóa nằm chờ với giờ hẹn. Đơn đã có việc chờ (sự kiện đến sau)
   thì không tạo thêm. Dòng sự kiện giữ PENDING, còn việc sống nên vòng quét dòng mồ côi không đụng. HQ "việc chờ" chỉ đếm việc sẵn sàng
   (`ready`), việc hẹn giờ nằm ở `deferred` — gian bị bóp lộ ra ở "hộp thư đến cũ nhất", đúng sự thật.
2. **Không có bão xếp lại.** Giờ hẹn ≥ thời gian cổng báo chờ (làm tròn LÊN giây), sàn dưới 2 s (= `GATEWAY.MAX_INLINE_WAIT_MS`: ngắn hơn
   thì cổng tự ngủ tại chỗ), trần 15′, lệch thêm 0–20 % (tự chọn) → mỗi việc quay lại nhiều nhất một lần mỗi kỳ lùi của khóa.
3. **Phạm vi không lọt sang gian khác.** Phạm vi đi theo chuỗi async nên việc nền khởi động từ bên trong có thể thừa hưởng; `callApi` chỉ
   đi cổng khi `shopCipher` của lệnh trùng cipher của phạm vi, và `finishStockPush` cố ý gọi ngoài phạm vi.

**Số tự chọn, chưa đo:** lùi gian × endpoint `cancellations/search` dùng luật A2 (60 s × 2^n, trần 15′ — đo cho Ads Shopee, chưa đo cho
TikTok); lệch giờ hẹn 0–20 %. Trần gian TikTok 3 lượt/giây là số có từ Pha B. Trong lúc lát 2 chưa làm, một gian có HAI nguồn nhịp đọc
(cổng cho webhook + làn RAM cho quét nền), tổng tối đa 6 lượt/giây — còn trong khoảng 3–10 sàn gợi ý, nhưng phải nhìn 429 ở `/order/202309/orders` sau khi bật.

**Không giải quyết:** sàn vẫn 429 `returns/search` / `cancellations/search` của lượt quét nền (lát 2 + máy đọc con trỏ); chia đều slot giữa
các gian (N6) — một gian dồn sự kiện vẫn chiếm slot, nhưng mỗi việc chỉ giữ slot tối đa vài giây thay vì 20 giây.

**Test (07/12, máy em):** `tiktok-gateway-scope.test.ts` 8 ca (làn RAM ở đáy vẫn gọi ngay; 429 gọi đúng một lần, làn RAM không bị hạ; 429
`cancellations/search` không chặn chi tiết đơn; lệnh gian khác / lệnh ghi về đường cũ), `event-queue-defer.test.ts` 7 ca,
`tiktok-webhook-gateway.test.ts` 6 ca, thêm 1 ca chạy thật pg-boss + database dev trong `tiktok-webhook-inbox.test.ts` (việc hoãn → dòng
PENDING 0 lượt thử → tới giờ chạy lại xong ở lượt 1, không vào `evt.dead`, không cảnh báo). 48 tệp / 551 ca nhóm TikTok + cổng + hàng đợi +
webhook đạt; `tsc` + `npm run build` sạch. **CHƯA chạy với sàn thật, CHƯA lên prod.**

**Cách bật (anh làm trên Render, service `hubsell-worker-sg` → Environment):**

1. Lên mã với biến CHƯA đặt = không đổi hành vi gì. Kiểm `/health` mang SHA mới, worker không lỗi khởi động.
2. Đặt `TIKTOK_WEBHOOK_GATEWAY_SHOPS` = 5 gian nặng nhất ngày 07/12 (mã gian phía sàn, cách nhau dấu phẩy):
   `7494658873292655439` (Phạm Uyên QC), `7494958864767879598` (Sỉ Nghi 85 Store), `7496012534472411202` (OTP - Quà tặng Handmade),
   `7496208219653835248` (JEAN ĐỘC LẠ), `7494979286404598159` (CỐM Boutique1). Lưu biến = Render khởi động lại worker (1–3 phút; sự kiện nằm bền, không mất).
3. Đo sau 1 giờ và 24 giờ (SQL chỉ đọc + log worker):
   - thời gian chạy trung bình mỗi việc của 5 gian đó (`pgboss.job` `evt.order` `completed_on − started_on` theo `data->>'shopId'`): kỳ vọng từ 6–9 s về dưới ~1 s; *(từ lát 4.1 kế hoạch triệu đơn — 11/12/2026, khi đã lên production — việc `evt.order` chạy xong không còn nằm trong `pgboss.job`; đo thay bằng `webhook_events` `processedAt − createdAt` theo `shopId`, số này gồm cả thời gian chờ trong hàng đợi)*
   - log `[Event-queue] HOÃN` (đếm, xem số lần hoãn có tăng mãi ở một đơn không), `qua cổng` (429 ở endpoint nào), `[gateway] 429`;
   - `api_rate_keys` khóa `TIKTOK:%|shop:%` (failures, blockedUntilMs);
   - `evt.dead` và cảnh báo "sự kiện TikTok … xử lý thất bại" của 5 gian không tăng; đơn của 5 gian vẫn về (so `webhook_events` SUCCESS).
4. Đạt thì đổi biến thành `all`. **Lưu ý:** mới bật 5 gian thì gian khác bị bóp sau này vẫn ngủ trong slot — hết hẳn head-of-line phải `all`.
5. **Đường lui:** xóa biến (hoặc `off`) → worker khởi động lại, mọi gian về làn RAM cũ.

**Đã bật 07/12/2026 15:03 (5 gian ở bước 2) — số đo đầu:**

| Mốc (giờ VN) | Việc chờ `evt.order` | Cũ nhất | Chạy trung bình / việc | Hộp thư PENDING |
|---|---|---|---|---|
| 14:48 — trước khi đổi | 4.382 | 65′ | 2,91 s | 8.253 |
| 14:59 — bản `6ec28040` lên, biến chưa đặt | (không đo) | | | |
| 15:03 — đặt biến, worker khởi động lại | | | | |
| 15:06 | 1.157 | 16′ | 0,68 s | |
| 15:09 | 53 | 0,5′ | 0,54 s | 177 |
| 15:13 | 0 | — | 0,31 s (chờ TB 1,4 s, tối đa 23 s; 0 việc ≥ 3 s) | 0 |

- 5 gian bật, 90 phút trước: Phạm Uyên QC 583 việc × 11,47 s; Sỉ Nghi 85 Store 207 × 9,80 s; CỐM Boutique1 129 × 8,22 s; JEAN ĐỘC LẠ 223 × 5,45 s; OTP 125 × 3,07 s (tối đa 15–27 s). Sau khi bật: 0,25–0,85 s, tối đa 2,2 s (một việc 7,2 s của JEAN lúc vừa khởi động lại).
- `api_rate_keys` có đủ 5 khóa `TIKTOK:<app>|shop:<mã gian>` tạo 15:03:09–15:03:17, hits 0, failures 0, không bị chặn. Không có khóa app / endpoint (đúng: `RATE_LIMITS.app` rỗng, chưa 429 nào ở lệnh đơn).
- Log `[Event-queue] HOÃN`: ~40 dòng 15:08–15:09, tất cả `throttled` 3 giây (lần 1–2) ở Phạm Uyên QC và JEAN ĐỘC LẠ — cổng giữ trần 3 lượt / giây của gian khi 4 slot cùng rút hàng tồn của một gian; KHÔNG phải sàn 429. Việc hoãn đều chạy xong (38 việc có `deferrals` > 0 đã `completed`), 0 `retry` / `failed` / `evt.dead`, 0 dòng `webhook_events` FAILED.
- Một việc của JEAN ĐỘC LẠ rơi vào trạng thái `retry` (attempts 0) vì đang chạy dở lúc worker khởi động lại — pg-boss tự chạy lại 15:11, xong.
- 429 `36009002` ở `returns/search` / `cancellations/search` của lượt quét nền sau khi bật vẫn ra đều (làn RAM có gian về 0,20–0,38 lượt / giây lúc 15:04–15:10) — đúng dự kiến, thuộc lát 2.
- **Giới hạn của phép đo này:** hai lần khởi động lại (14:59, 15:03) đặt lại làn RAM của MỌI gian về 3 lượt / giây, nên việc rút 4.382 việc trong ~10 phút có công của khởi động lại; gian TikTok chưa bật cũng đang 0,34 s / việc. Bằng chứng riêng của lát 1 phải đợi: sàn bóp tiếp nhiều giờ mà việc của 5 gian vẫn dưới ~1 giây và hàng đợi không dồn. ⏳ đo lại sau 1 giờ + 24 giờ (bước 3) rồi mới sang bước 4 (`all`).

**Đo lại 20:13 (5 giờ sau khi bật 5 gian) rồi ĐỔI `all` lúc 20:15:50 07/12/2026** (anh: "Đo lại và kiểm tra đi em. nếu ok thì chuyển all"):

| Nhóm, việc tạo từ 15:15 tới 20:13 | Số việc | Chạy TB | Việc ≥ 3 s | Ghi chú |
|---|---|---|---|---|
| 5 gian đã bật | 5.436 | 0,55 s | 60 (1,1 %) | 403 việc có hoãn, nhiều nhất 3 lần / việc |
| 178 gian TikTok chưa bật | 18.750 | 0,91 s | 1.307 (7 %), chiếm 12.622 giây slot | 61 gian có việc ≥ 3 s; nặng nhất Minh Châu Phụ Kiện Decor 388 việc / 4.180 s |
| Shopee + Lazada | 7.801 | 0,35 s | 106 (1,4 %) | |
| Tất cả | 31.987 | 0,71 s | 1.473 | chờ TB 18,7 s, p95 141 s, tối đa 476 s |

- **0** việc `failed` / `retry`, **0** `evt.dead`, **0** dòng `webhook_events` FAILED trong 5 giờ.
- Độ trễ chờ theo giờ (TB / tối đa, giây): 15h 1 / 35 · 16h 2 / 89 · 17h 7 / 128 · 18h 50 / 342 · 19h 43 / 476 · 20h 0 / 3. Giờ 18–19 chờ lâu trùng với lúc gian CHƯA bật có nhiều việc ≥ 3 s nhất (537 việc / 5.307 s và 342 việc / 3.967 s) → vạ lây còn lại đến từ gian chưa bật = lý do đổi `all`.
- Cổng gặp 429 đúng 8 lần trong 5 giờ, tất cả ở `cancellations/search` (4 khóa gian × endpoint, hits 1–3, factor 0,5, không khóa nào đang chặn lúc đo); **0 lần ở lệnh đơn**; không có khóa app hay khóa endpoint nào khác.
- 60 việc ≥ 3 s của 5 gian đã bật: 46 việc loại 1 (TB 9 s, tối đa 19,9 s), 3 việc loại 11 (hai việc 30,4 s cùng lúc 15:35:50 = sàn trả chậm lệnh hỏi yêu cầu hủy rồi cổng hoãn). Soi một việc 19,9 s (19:26:14): dòng log kết quả đơn in ngay lúc việc bắt đầu → thời gian mất nằm SAU lệnh gọi sàn (ghi trạng thái sự kiện / chốt phiếu tồn), không phải ngủ chờ làn. Shopee + Lazada cùng kỳ cũng 1,4 % việc ≥ 3 s → em coi là nền chung (nghi database chậm buổi tối), CHƯA tìm gốc.

**Sau khi đổi `all` (đo 20:19–20:22, 6 phút đầu):** 439 việc, chạy TB 0,20 s, chờ tối đa 1,4 s, 0 việc ≥ 3 s, 0 hoãn, 0 hỏng. 26 gian TikTok có khóa cổng (20 khóa mới sau 20:16), 0 failures, 0 đang chặn. Gian có việc mà không có khóa = 12 gian ngủ đông + 2 mã gian chưa nối Hubsell (việc kết thúc sớm, không gọi sàn) — mọi gian có gọi sàn đều đã đi cổng. Một dòng `webhook_events` PENDING mồ côi của gian `…315040` (tạo 20:11:50, TRƯỚC lúc đổi `all`, gian không thuộc 5 gian đã bật) — thuộc cơ chế cũ, vòng quét dòng mồ côi 10′ nhặt lại.

**Đo 24 giờ đầu của `all` — 08/12** (lịch tự chạy `hubsell-do-24h-webhook-tiktok-qua-cong-all`, đo 20:31–20:40 08/12 giờ VN; SQL chỉ đọc trên Supabase + log worker Render, qua Chrome của anh). Kỳ: việc `evt.order` tạo từ 07/12 20:16:30 tới 08/12 20:16:30 giờ VN. **ĐẠT cả 4 tiêu chí.**

| Nhóm | Số việc | Chạy TB | Chờ TB | Chờ p95 | Chờ tối đa | Việc ≥ 3 s (giây slot) |
|---|---|---|---|---|---|---|
| TikTok | 97.894 | 0,27 s | 2,0 s | 12,9 s | 121 s | 11 (62 s) |
| Shopee + Lazada | 29.733 | 0,24 s | 0,8 s | 2,4 s | 85 s | 18 (132 s) |
| Tất cả | 127.627 (100 % xong) | 0,26 s | 1,8 s | 10,9 s | 121 s | 29 (194 s) |

So 5 giờ ngày 07/12 trước `all`: chạy TB 0,71 s → 0,26 s; việc ≥ 3 s 1.473 / 5 giờ → 29 / 24 giờ; chờ p95 141 s → 10,9 s; chờ tối đa 476 s → 121 s.

- **Hiện trạng lúc đo (20:31):** `evt.order` 0 việc sẵn sàng / hẹn giờ / đang chạy / retry; `webhook_events` PENDING 0. (Lần đếm sau trong kỳ ra 1 active + 1 created + 4 PENDING = việc đang chạy bình thường.)
- **Theo giờ VN (số việc · chờ TB / tối đa giây · việc TikTok ≥ 3 s):** 07/12 20h 4.247 · 0,5/22 · 7 — 21h 4.458 · 0,1/48 · 0 — 22h 3.677 · 0,4/10 · 0 — 23h 2.409 · 0,5/17 · 0; 08/12 00h–07h 1.346–3.262 / giờ, chờ tối đa ≤ 10 s, 1 việc chậm (04h); 08h 6.609 · **10,6/91** · 0; 09h 5.814 · 0,7/26; 10h 8.270 · 1,1/69; 11h 9.854 · 1,2/62; 12h 8.529 · 1,0/29; 13h 7.218 · 2,3/121; 14h 7.406 · 0,5/15; 15h 6.956 · 0,8/62; 16h 7.475 · 0,9/21; 17h 7.718 · 2,7/63; **18h 9.324 · 3,5/34 · 1; 19h 8.270 · 3,4/68 · 2** (07/12: 342 s / 476 s); 20h (tới 20:16) 1.825 · 0,1/4.
- Giờ 08 sáng cao nhất trung bình: dồn 08:38–08:41 ~200–360 việc / phút, chờ tối đa 35–91 s, tự rút trong vài phút. Không gian nào ngủ trong slot (0 việc TikTok ≥ 3 s giờ ấy) — đỉnh vào ồ ạt, không phải vạ lây.
- **Việc hỏng:** 0 `failed`, 0 `evt.dead`, 0 `webhook_events` FAILED (137.121 SUCCESS). 14 việc phải thử lại MỘT lần rồi xong (12 TikTok loại 1, 2 Shopee loại 3; rải 07/12 20:52 → 08/12 19:08) — là lỗi thật được pg-boss thử lại, không phải hoãn; lỗi gốc không còn (cột `output` ghi đè khi xong), CHƯA tìm.
- **Hoãn:** 3.745 việc có `deferrals` (3,8 % việc TikTok): 1 lần 3.320 · 2 lần 403 · 3 lần 20 · **4 lần 2** (cao nhất); mọi việc có hoãn đã xong trừ 1 việc đang chờ lúc đo. Hoãn nhiều nhất giờ 19h 535, 08h 484, 18h 467, 11h 410. Log `lần 4:` đúng 2 dòng: 08:42 Phạm Uyên QC `throttled` 3 giây (cổng giữ trần gian), 08:18 gian `7496106058790898110` `rate_limit` 68 giây ở `cancellations/search`. Mọi dòng HOÃN `rate_limit` thấy trong log đều ở `cancellations/search`.
- **`api_rate_keys` TikTok:** 134 khóa gian, hits 0, failures 0, factor 1, 0 đang chặn; 26 khóa gian × endpoint, TẤT CẢ `/return_refund/202309/cancellations/search` (tổng hits 83, factor thấp nhất 0,16, failures 0, 0 đang chặn); không khóa app, không khóa endpoint nào khác. Log Render 24 giờ: `202309/orders (read) HTTP 429` = **0 dòng** (đối chứng cùng kiểu lọc với `cancellations/search (read) HTTP 429` ra nhiều dòng). Dòng `qua cổng (gian` đều là 429 `36009002` ở `cancellations/search`.
- **Việc chậm theo loại (≥ 3 s, cả kỳ):** Shopee loại 3 11 việc TB 6,8 s / tối đa 15,2 s; Shopee loại 4 7 việc TB 8,1 / 15,2; TikTok loại 1 10 việc TB 5,8 / 10,5; TikTok loại 11 1 việc 4,3 s. Tức ~1 % việc chậm của tối 07/12 nay còn 0,02 % — không cần tìm gốc riêng lúc này; chỉ ghi.
- **Giới hạn phép đo:** log Render lọc "24 giờ gần nhất" tính từ lúc đọc (~20:35 08/12) nên hụt ~20 phút đầu của `all`; SQL đủ cả kỳ. Chưa đếm tổng số dòng HOÃN trong log (Render không cho đọc chữ bằng javascript) — số hoãn lấy từ `deferrals` trong `pgboss.job`.

**Kết luận:** lát 1 đạt. Việc còn lại (chờ anh): đóng lát 1 và gỡ công tắc khỏi mã cùng lát 2; lát 2 (quét hoàn / hủy TikTok qua cổng, gỡ làn RAM) — 429 `cancellations/search` vẫn ra đều, thuộc lát 2.

## 6. Cách bảo đảm "không làm điều chưa chắc"

1. Giả thuyết → thí nghiệm → số → quyết định (mục 3). Không có số thì ghi "tự chọn" và lịch đo.
2. Mã mới chạy **bóng** cạnh mã cũ, so khớp từng gian, bật theo cờ gian, tắt được trong một phút.
3. Mọi sửa dữ liệu prod có bản chạy thử đếm trước–sau + đường hoàn tác (bài học 3.489 lá 18/10).
4. Bộ thử sàn giả chạy trong CI; đụng máy đọc / cổng gọi sàn mà không có test = không merge.
5. Thông số (K trang, Δ, mục tiêu độ trễ, trần GCRA) ở một tệp cấu hình đọc env; mã không rải số.

## 7. Cố ý KHÔNG làm lúc này

- Redis / Kafka / tách dịch vụ: chưa có bằng chứng Postgres không chịu nổi (H5 sẽ đo). Giao diện
  cổng gọi sàn tách sẵn để đổi sau mà không đụng logic.
- Trần theo app cho đơn/tài chính: chưa từng dính 429 tầng app → chỉ đo.
- Viết lại webhook: hộp thư đến + pg-boss đang chạy tốt (HQ xanh).
  - **⚠️ 26/10/2026 — giả định này SAI một nửa (sự cố Bella Look, HQ đỏ 1.755 việc evt.order):** hộp thư đến + pg-boss vẫn đúng, nhưng
    *việc* webhook (`handleTiktokOrderJob` → `callApi`) vẫn đi qua **làn RAM theo gian × read** của `integrations/tiktok/rate-limit.ts`
    — đúng cái "trần trong RAM từng tiến trình" mục 0 đã kết án, chưa thay bằng cổng N4/N5 (cổng mới chỉ có `order-read-adapters` +
    Ads dùng). Quét hoàn/hủy đường cũ (`returns-sync`, `cancel-requests`, cũng `callApi`) dính 429 `returns/search` của gian lớn → hạ cả
    làn read của gian xuống đáy 0,2/s → việc webhook gian đó ngủ 18 s/việc **ngay trong 4 slot pg-boss** → gian khác đói (trái N6/N7).
    Kế hoạch ĐÃ có đủ nguyên lý (N4 bộ đếm chung, khóa app×endpoint; N5 lùi theo gian; N6 chia đều; N7 "429 tầng gian không làm gian
    khác trễ") nhưng xếp luồng hoàn/webhook SAU Pha D đơn (5e "Sau đơn"). Sự cố chứng minh thứ tự đó để hở: hai mảnh đường cũ
    (quét hoàn + việc webhook) chung một làn RAM. Việc kế do anh chốt — xem memory `hubsell-su-co-hang-doi-ben-bella-look-lan-nhip-2026-10-26`.
    **27/10 10:20 tái phát lần 2** (980–1.011 việc chờ, Bella Look 9,6 s/việc sau lượt quét 10:03; tự rút ~50′). **Anh chốt 27/10: KHÔNG lát sửa riêng, giữ thứ tự đại tu đã chốt** — mảnh này làm ở 5e "Sau đơn" (sau Pha D); tới đó chấp nhận đơn TikTok ~8 gian trễ 15–45′ mỗi sáng ~10:00. Không nhắc lại. **02/11 10:20 tái phát lần 3** (2.147 chờ, hộp thư 3.325, cả 4 slot Bella Look 4,9 s/việc; log 09:32–10:20: 44 dòng 429 `returns/search`, nhịp gian 0,29–1,5/s; nhịp ra tụt 66–74/5′ lúc 09:20–09:35 = 4 slot × 18 s rồi hồi) — không sửa, theo chốt 27/10; chỉ ghi nhận.
    **07/12 14:12 lần 5, nặng hơn hẳn** (số đầy đủ ở `docs/HQ-SUC-KHOE.md` mục 07/12): 4.771 việc chờ không tự rút, trễ trung vị 88′ lúc 13h, trễ từ 9 giờ sáng tới chiều; 4 slot kín 100 %, 24 % số việc (TikTok ngủ chờ làn) ăn 88 % giây slot; 5 gian cùng chạm đáy (Phạm Uyên QC, Sỉ Nghi 85 Store, OTP - Quà tặng Handmade, JEAN ĐỘC LẠ, CỐM Boutique1), không còn là một gian; 36 dòng 429 `returns/search` + `cancellations/search` trong 12 phút. Khách kêu đơn về chậm. Tiền đề của chốt 27/10 ("~8 gian trễ 15–45′ mỗi sáng") không còn đúng → em nêu lại MỘT lần đề nghị kéo mảnh này lên trước Pha D; chờ anh chốt.

## 8. Liên hệ tài liệu khác

- ADS-NHIP-CANH-BAO mục 13 (4 lát Ads, anh chốt 17/10) → nằm trọn trong Làn Ads + N4/N5; lịch đo Đ0–Đ4 giữ.
- DONG-BO-GIAI-DOAN-3 lát 3.3 (nhịp theo mức hoạt động) → là N1; lát 3.4 (chia quota) → là N4.
- HANG-DOI-BEN: hộp thư đến webhook giữ nguyên, là nguồn chính theo N1.
