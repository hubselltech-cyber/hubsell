# Giai đoạn 3 — Đồng bộ có cam kết đầy đủ và các worker còn lại

Ngày lập: 14/10/2026. Người lập: Claude (Lead Dev). Thiết kế gốc: `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 6.3–6.5 (anh Trung duyệt hướng 30/09/2026). Kế hoạch 7 lát trình 12/10/2026, anh Trung duyệt làm lần lượt 14/10/2026.

## 0. Tiến độ

| Lát | Nội dung | Đổi DB | Tình trạng |
|---|---|---|---|
| 3.0 | Gỡ đuôi giai đoạn 1 (9 công tắc env đường lui + đường đọc đơn gốc) | Không | ✅ 14/10 `1ce3bd31` — chi tiết `docs/SO-CAI-DON.md` mục 9.8 |
| 3.1 | Hợp đồng "dữ liệu + đầy đủ" cho mọi lượt đọc sàn + sửa Lazada kéo đơn ASC→DESC | Không | ✅ 14/10 — mục 1 dưới |
| 3.2 | Mốc nước từng gian thay cửa sổ cứng 2 ngày | Có: 2 cột NULL trên `Channel` (migration `20261014230000_channel_orders_watermark`) | ✅ 14/10 tối — anh chốt luật + OVERLAP 30 phút + SQL; mã ở mục 2.7; ⚠️ 19/10 sửa lỗi thiết kế gian vượt trần (TikTok đọc cũ → mới, mục 2.8) |
| 3.3 | Nhịp quét theo mức hoạt động (webhook vừa tới thì lùi quét; gian vắng 7 ngày → 6 giờ; có đơn 10 phút → 5 phút) | Không | Chưa — các số là mặc định tự chọn, anh chưa nhận |
| 3.4 | Bộ giới hạn tốc độ dùng chung ở DB, áp mọi API sàn | Có (bảng nhỏ) | Chưa |
| 3.5 | Worker còn vòng for → vé (token-refresh, lazada-renewal, stock-reconcile, weekly-report, ads-daily-summary) | Có (1–2 cột lịch) | Chưa |
| 3.6 | Chỉ số HQ: gian quá hạn quét, tỷ lệ lần đọc bị cắt, trễ mốc nước lớn nhất; test hàng rào | Không | ✅ 15/10 — mục 3 (làm trước 3.3 để có thước đo trước khi đổi nhịp) |
| 3.7 | Nút "Đồng bộ từ sàn" / "Lấy sản phẩm mới từ sàn" / Nối nhanh → web chỉ XIN kéo, worker kéo (web không kéo danh mục trong request nữa) | Có: 1 cột NULL `Channel.productSyncRequestedAt` (migration `20261103150000_channel_product_sync_requested`) | ✅ 03/11 — mục 5 (anh chốt làm trước 3.3 sau sự cố web OOM 7 lần); commit chưa push, chưa kiểm prod |
| 3.8 | Trang Giá vốn chia trang ở DB cho gian vượt 5.000 mã; lưu giá chỉ đọc đúng các mã liên quan | Không | ✅ 03/11 — mục 6; chưa kiểm trên dữ liệu thật của khách lớn |
| 3.9 | Kéo danh mục TĂNG DẦN (chỉ sản phẩm sàn báo đổi từ mốc) + chỉ ghi dòng khác biệt; lượt toàn bộ thưa 7–9 ngày mới được gỡ sản phẩm vắng mặt. **Anh bổ sung 03/11, không có trong kế hoạch 7 lát ban đầu** | Có: 2 cột NULL `Channel.productSyncWatermark`, `productFullSyncAt` (migration `20261105200000_channel_product_sync_watermark`) | ✅ code + test 05/11 — mục 7; mặc định CHẠY BÓNG; commit chưa push, chưa chạy gian thật |
| 3.10 | Mốc nạp lịch sử: nạp đơn cũ của gian mới theo từng phần có giới hạn, đứt thì chạy tiếp, tự phát hiện hổng, nút "Đồng bộ đơn" chuyển sang worker. **Thêm 21/12 sau lỗi mục 9, không có trong kế hoạch 7 lát** | Có: 4 cột NULL trên `Channel` | 21/12 anh chốt 7 điểm + "làm hết luôn các lát". Lát a, b, c, d (riêng TikTok) LIVE 22:19 21/12 `8aa2f490`, sau công tắc; bật cho 2 gian DarkMan + gian TikTok Trọng Nghĩa Bánh Tráng, thử đạt cả gian nhỏ lẫn gian lớn (mục 10.16, 10.17); **BẬT CHUNG 23:56 21/12** bằng biến `HISTORY_BACKFILL_MODE=cursor` (mục 10.18); lát e chưa làm |

Mỗi lát một lần đẩy (hai lần nếu có công tắc), đường lui = revert commit trừ khi ghi khác.

## 1. Lát 3.1 — hợp đồng "dữ liệu + đầy đủ" (14/10/2026)

### 1.1. Vì sao

Mọi hàm đọc sàn theo trang đều có chốt chặn số trang (Shopee 100 trang/lượt đơn, TikTok 50 trang/lát, Lazada 100 trang; yêu cầu hoàn 50 / 40 / 40 trang). Chạm chốt là còn dữ liệu chưa đọc. Trước 29/09 việc này im lặng; 29/09 ba hàm đồng bộ đơn bắt đầu trả `truncated` nhưng chỉ worker đơn ghi log, ba hàm quét yêu cầu hoàn vẫn im. Riêng Lazada kéo đơn `sort_direction=ASC` nên khi bị cắt, phần mất là đơn **mới nhất** — ngược hai sàn kia.

### 1.2. Làm gì

- `backend/src/integrations/sync-contract.ts`: hai kiểu chung. `SyncCompleteness { pages; truncated }` cho kết quả lượt đồng bộ (đọc + ghi); `ReadCompleteness { complete }` cho lượt đọc thuần (adapter danh mục đã có từ 29/09). Hàm `incompleteReadMessage` cho một dòng log thống nhất, từ khóa `CHƯA ĐỦ`.
- Sáu kết quả đồng bộ `extends SyncCompleteness`: ba hàm đơn (đã có cờ, chỉ gắn hợp đồng) + ba hàm quét yêu cầu hoàn (`syncShopeeReturns`, `syncTiktokReturns`, `syncLazadaReturns`) nay đếm `pages` và đặt `truncated` khi hết trần trang mà sàn vẫn báo còn.
- Worker `order-auto-sync.ts`: một hàm `warnIfIncomplete(channel, "đơn" | "yêu cầu hoàn", r, backfill?)` thay `warnIfTruncated`, gọi ở cả sáu chỗ.
- Lazada `client.ts` `getOrders`: `sort_direction=DESC` cho cả trục `updated_at` lẫn `created_at`. Với phân trang offset, DESC còn an toàn hơn khi có biến động giữa chừng: đơn vừa đổi nhảy lên đầu, các trang sau chỉ đọc trùng (upsert vô hại); ASC thì đơn đó nhảy xuống cuối, trang kế hụt một dòng ở biên — mất đơn không ai biết.
- Test `integrations/__tests__/sync-contract.test.ts`: khóa bằng kiểu (`expectTypeOf`) — hàm nào bỏ cờ là `tsc` đỏ, Render build đỏ (Render biên dịch cả test); kèm 3 ca kiểm chuỗi log.

### 1.3. Cố ý KHÔNG làm ở lát này

- **Không ghi "lần đọc chưa đủ" xuống cột / không đếm lên HQ** (kế hoạch 12/10 có ghi "ghi cột + đếm HQ"): không có cột sẵn để ghi mà lát này cam kết không migration; đếm trong RAM thì trang HQ (tiến trình web) không thấy số của worker. Lát 3.2 thêm cột mốc nước trên `Channel` — "mốc nước không tiến" chính là tín hiệu đúng hơn "số lần bị cắt", và lát 3.6 đưa lên HQ.
- **Lượt nạp lịch sử gian mới chưa đủ vẫn hạ cờ `historyBackfillPending`** (giữ hành vi cũ): giữ cờ thì mỗi lượt lại nạp 90 ngày và lại chạm cùng một chốt. Phần thiếu do mốc nước (3.2) bù dần.
- Các hàm đọc khác có trần trang (sao kê TikTok/Lazada, ví Shopee, báo cáo quảng cáo) chưa gắn hợp đồng — chúng không quyết định "đơn có hay không", xếp vào 3.5/3.6 khi đụng tới.

### 1.4. Kiểm sau deploy

1. Render Logs worker lọc `CHƯA ĐỦ`: dòng cũ của đơn vẫn ra (nếu có gian lớn), dòng mới `yêu cầu hoàn CHƯA ĐỦ` xuất hiện khi gian có hơn 2.500 (Shopee) / 2.000 (TikTok/Lazada) yêu cầu hoàn trong cửa sổ — bình thường là không có dòng nào.
2. Gian Lazada: log `[Auto-sync] Lazada "…": +N đơn mới` vẫn chạy sau deploy (sàn nhận `sort_direction=DESC`); đơn Lazada mới nhất vào Hubsell như trước (so với Seller Center một đơn vừa tạo).
3. Không có dòng `[Auto-sync] Lỗi đồng bộ đơn gian` mới cho Lazada trong 30 phút đầu.

Đường lui: revert commit. Không migration, không đổi env.

## 2. Lát 3.2 — mốc nước từng gian (phương án 14/10/2026 — anh Trung CHỐT 14/10 tối, đã làm)

### 2.1. Hiện trạng đã rà (14/10)

- Worker `order-auto-sync.ts` quét đơn theo trục `update_time` với cửa sổ CỨNG `ORDERS_DAYS_BACK = 2` ngày ở cả ba sàn (`runFastTier`). Gian giãn nhịp tới 60 phút vẫn an toàn (60 phút ≪ 2 ngày). Khe hở còn lại: lượt quét bị cắt (chạm trần trang) thì phần cũ hơn trong 2 ngày đó mất hẳn; gian lỗi liên tiếp hoặc worker chết quá 2 ngày thì đơn đổi trạng thái trong khoảng đó không bao giờ được quét lại (chỉ còn webhook).
- Ba hàm đồng bộ đều nhận khoảng thời gian hai đầu: Shopee `get_order_list` `time_from`/`time_to` + `time_range_field=update_time` (tự cắt cửa sổ 15 ngày, đọc mới nhất trước); TikTok `orders/search` `update_time_ge`/`update_time_lt` (chế độ update giữ MỘT lát); Lazada `orders/get` `update_after` (chưa truyền `update_before` — API có, cần thêm vào `client.ts`), từ 14/10 đọc mới nhất trước. Cả ba trả `update_time` / `updated_at` từng đơn trong dữ liệu chi tiết → biết được mốc cũ nhất đã đọc.
- Cờ `historyBackfillPending` (gian mới nối) kéo 90 ngày trục `create_time` rồi hạ — đường này KHÔNG đổi.
- Nút tay "Đồng bộ 2 ngày" (`routes/orders.ts`), đồng bộ kho (`routes/warehouse.ts`), nút "Đồng bộ đơn" 90 ngày (`routes/channels.ts`) gọi thẳng hàm đồng bộ — KHÔNG đụng mốc nước (mốc chỉ do worker tiến).
- Bảng `Channel` đã có một cụm cột lịch quét (`nextFastSyncAt`, `syncBackoffLevel`, `syncLockedAt`…) → hai cột mới đặt cùng cụm.

### 2.2. Luật mốc nước (đề xuất)

Hai cột mới trên `Channel`, đều NULL được, không chỉ mục:

| Cột | Nghĩa |
|---|---|
| `ordersWatermarkAt` TIMESTAMP(3) | Mọi đơn có `update_time` ≤ mốc này ĐÃ được đọc đầy đủ. NULL = chưa có mốc (gian cũ sau deploy, gian mới). |
| `ordersCatchupBeforeAt` TIMESTAMP(3) | Khác NULL = lượt trước bị cắt; lượt sau phải đọc tiếp phần CŨ HƠN mốc này trước khi tiến mốc nước. |

Mỗi lượt quét nhanh của một gian:

1. `now0` = thời điểm BẮT ĐẦU gọi sàn (không phải lúc xong).
2. Cửa sổ đọc `[from, to]`:
   - `from` = `ordersWatermarkAt − OVERLAP`; mốc NULL → `now0 − 2 ngày` (đúng như hôm nay). Sàn `from` không được cũ hơn `now0 − 90 ngày` (HISTORY_BACKFILL_DAYS) — xa hơn thế là việc của nạp lịch sử, không phải quét.
   - `to` = `ordersCatchupBeforeAt` nếu khác NULL (đang vét phần dở), ngược lại `now0`.
3. Gọi hàm đồng bộ với cửa sổ đó (ba hàm thêm tùy chọn `updateTimeFrom/To` thay cho `daysBack`; hàm trả thêm `oldestUpdateTime` = `update_time` nhỏ nhất đã đọc).
4. Kết quả:
   - **Đủ** (`truncated = false`): nếu đang vét dở → `ordersCatchupBeforeAt = NULL`, `ordersWatermarkAt = to` (phần `[to, now0]` lượt sau đọc lại qua OVERLAP — đọc trùng, không mất); nếu lượt thường → `ordersWatermarkAt = now0`.
   - **Chưa đủ** (`truncated = true`): mốc nước GIỮ NGUYÊN; `ordersCatchupBeforeAt = oldestUpdateTime` (đọc mới nhất trước nên phần chưa đọc là phần CŨ HƠN mốc này). Lượt sau vét tiếp `[from, oldestUpdateTime]`; vét bao nhiêu lượt cũng được, mỗi lượt tiến một khúc. Log một dòng `mốc nước gian X: vét tiếp từ … tới …`.
   - **Lỗi** (sàn/token): không đụng hai cột.
5. Trần trang GIỮ nguyên (Shopee 100, TikTok 50, Lazada 100): không còn mất dữ liệu vì mốc không tiến, chỉ còn "trễ" — đo được bằng `now − ordersWatermarkAt` (lát 3.6 đưa lên HQ).
6. Webhook vẫn là đường chính; mốc nước chỉ là lưới an toàn — không đổi gì ở webhook.

**OVERLAP = 30 phút** (em tự chọn, chưa có nguồn): Shopee ghi `update_time` có thể trễ so với thời điểm đổi thật; đồng hồ Hubsell và sàn lệch vài giây; một đơn đổi đúng lúc lượt quét đang chạy có thể lọt. 30 phút = 3 nhịp quét gốc, giá mỗi lượt là đọc lại tối đa 30 phút đơn (vài chục đơn ở gian lớn — rẻ, đơn không đổi thì không ghi).

**Vì sao không lưu con trỏ trang của sàn** (bản 12/10 ghi `ordersWatermarkCursor`): `next_cursor` Shopee / `next_page_token` TikTok gắn với một lượt gọi, hết hạn không rõ; Lazada là offset, lệch khi có đơn mới. Mốc thời gian `oldestUpdateTime` dùng được cho cả ba sàn và luôn đúng.

### 2.3. Thay đổi mã (ước 1 ngày, một lần đẩy)

| Tệp | Việc |
|---|---|
| `prisma/schema.prisma` + migration `20261015xxxxxx_channel_orders_watermark` | 2 cột NULL; `ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS` — chỉ lấy khóa ngắn trên `Channel` (không đụng `Order`), chạy lại êm |
| `integrations/{shopee,tiktok,lazada}/service.ts` | tùy chọn `updateTimeFrom` / `updateTimeTo` (giây) thay `daysBack` khi worker truyền; trả `oldestUpdateTime`; Lazada `client.ts` thêm `update_before` |
| `integrations/sync-contract.ts` | `SyncCompleteness` thêm `oldestUpdateTime?: number` |
| `workers/order-auto-sync.ts` | hàm thuần `planOrderWindow(channel, now0)` → `{from, to, mode}` và `nextWatermark(plan, result)` → `{ordersWatermarkAt, ordersCatchupBeforeAt}`; ghi hai cột trong cùng câu `UPDATE` lịch ở `finally` (không thêm câu lệnh); đường lui env `ORDER_SYNC_WINDOW=fixed` → cửa sổ 2 ngày như cũ, không đọc/ghi cột |
| Test | `order-watermark.test.ts` (thuần): mốc NULL → 2 ngày; đủ → tiến `now0`; cắt → giữ mốc + catch-up; vét xong → mốc = `to`; floor 90 ngày; OVERLAP; lỗi không đụng. Test DB: hai lượt liên tiếp trên fixture, cột ghi đúng |

### 2.4. SQL migration (trình trước)

```sql
-- Mốc nước quét đơn theo gian (lát 3.2 giai đoạn 3, docs/DONG-BO-GIAI-DOAN-3.md mục 2).
-- Hai cột NULL, không mặc định, không chỉ mục: chỉ worker đọc/ghi theo id gian.
-- Chỉ khóa "Channel" trong tích tắc (ALTER ADD COLUMN NULL không ghi lại dòng).
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "ordersWatermarkAt"     TIMESTAMP(3);
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "ordersCatchupBeforeAt" TIMESTAMP(3);
```

Đường lui: env `ORDER_SYNC_WINDOW=fixed` (không cần revert, cột thừa vô hại); muốn bỏ hẳn thì `DROP COLUMN` sau.

### 2.5. Kiểm sau deploy (1 tuần song song với webhook)

1. Sau lượt quét đầu: `SELECT COUNT(*) FROM "Channel" WHERE status='ACTIVE' AND "ordersWatermarkAt" IS NOT NULL` tăng dần tới = số gian đang quét; `MAX(now() - "ordersWatermarkAt")` dưới 1 giờ ở mọi gian.
2. Log `CHƯA ĐỦ` đi kèm dòng `vét tiếp` và cột `ordersCatchupBeforeAt` về NULL sau vài lượt.
3. So 7 ngày: đơn có trong `webhook_events` (đơn mới) ↔ đơn có trong `Order` — không hụt; trang Đối soát đơn hoàn vẫn thấy đơn hoàn muộn.
4. Số lệnh Shopee/giờ trên `[SanHTTP]` không tăng (cửa sổ thường chỉ bằng nhịp quét + 30 phút, nhỏ hơn 2 ngày nhiều → kỳ vọng GIẢM).

### 2.6. Việc cần anh chốt

1. Luật ở 2.2 (đặc biệt: cắt thì vét phần cũ hơn bằng mốc thời gian, không lưu con trỏ sàn).
2. `OVERLAP` 30 phút — nhận, hay đổi.
3. SQL ở 2.4 — gật thì em viết mã, test xanh, trình commit rồi anh push.

### 2.7. Đã làm (14/10/2026 tối, đúng phương án 2.2–2.4)

- `services/order-watermark.ts` (thuần): `planOrderWindow(channel, now0)` → `{mode, fromSec, toSec}`; `nextWatermark(plan, r)` → hai cột cần ghi; `watermarkLogLine`. Hằng `WATERMARK_OVERLAP_SEC = 30 phút` (tự chọn, anh nhận 14/10), `WATERMARK_DEFAULT_DAYS = 2`, sàn dưới `WATERMARK_FLOOR_DAYS = HISTORY_BACKFILL_DAYS = 90`. Mốc vét nằm ngoài cửa sổ (cũ hơn sàn dưới / ở tương lai) thì bỏ, quét thường. Bị cắt mà `oldestUpdateTime` nằm ngoài cửa sổ (sàn trả dòng ngoài bộ lọc — nghi vấn TikTok 16/09 chưa đóng) hoặc không có → không đặt mốc vét, không tiến mốc, lượt sau quét lại: không bao giờ tiến mốc sai.
- Ba hàm đồng bộ đơn nhận `updateTimeFrom` / `updateTimeTo` (giây, hai đầu đóng; TikTok `update_time_lt` là mốc mở nên +1 giây) và trả `oldestUpdateTime` (Shopee từ chi tiết đơn, TikTok từ `update_time`, Lazada từ `updated_at`). Lazada `client.getOrders` thêm `update_before`. Các lời gọi `daysBack` cũ (nút tay, kho, backfill 90 ngày) không đổi.
- Worker: `runFastTier` tính cửa sổ TRƯỚC khi gọi sàn (`now0` = lúc bắt đầu), lượt backfill không dùng mốc nước; hai cột ghi trong cùng câu `UPDATE` lịch ở `finally` của `processChannel` (không thêm câu lệnh); lượt lỗi không ghi. Log chỉ khi bị cắt ("vét tiếp từ … tới …") hoặc vét xong ("mốc nước = …"); lượt thường im lặng. `ORDERS_DAYS_BACK` bỏ; đường lui `ORDER_SYNC_WINDOW=fixed`.
- Test: `services/__tests__/order-watermark.test.ts` 15 ca (fresh / advance / sàn 90 ngày / catch-up / mốc vét ngoài cửa sổ / fixed / cắt / vét xong / vét lại cắt / chuỗi 3 lượt / log). Không có test DB cho đường ghi: hai cột đi cùng câu UPDATE lịch đã chạy từ 12/09 — kiểm trên prod theo 2.5.
- Migration đã áp DB máy em (`apply-migration-local`). Prod: Render áp lúc khởi động; chỉ `ADD COLUMN NULL` trên `Channel`.

### 2.8. Sửa 19/10/2026 — gian vượt trần đọc lại mãi: TikTok đọc CŨ → MỚI, mốc tiến dù bị cắt

**Hiện tượng (HQ 19/10 14:58, anh Trung hỏi):** dải đỏ "Mốc nước quét đơn: trễ nhất 2598' (TIKTOK · Siêu Thị 8686)", KTNstore TikTok 2287'. SQL: hai gian quét OK (lastSyncError trống, syncFailCount 0, lượt 14:53), cờ backfill đã hạ, mốc nước 17/10 19:40 / 18/10 00:55, không mốc vét.

**Cơ chế (log worker Render 14:08–14:53, từ khóa `8686`):**

| Giờ VN | Dòng log | Nghĩa |
|---|---|---|
| 14:08:42 | `CHƯA ĐỦ — dừng ở 50 trang, 2500 đơn` · `+1 đơn mới (2499 không đổi)` · `mốc nước giữ nguyên, vét tiếp từ 17/10 11:38:05Z tới 12:21:43Z` | lượt advance đọc 2.500 đơn MỚI nhất của cửa sổ 43 giờ, bỏ hết (đã có), chỉ ghi mốc vét = đơn cũ nhất đã đọc |
| 14:20:02 | `vét xong 11:38:05 → 12:21:43, mốc nước = 12:21:43Z` | lượt catchup vét 43 phút đơn cũ → mốc tiến tới mốc vét |
| 14:24:22 | `CHƯA ĐỦ 2500` · `vét tiếp 11:51:43 → 12:27:23` | lại đọc đúng 2.500 đơn mới nhất ấy; mốc vét chỉ nhích 6 phút |
| 14:32 / 14:43 / 14:53 | vét xong 12:27:23 → cắt → vét xong 12:40:01 | mỗi chu kỳ 2 lượt (~20 phút) mốc tiến 6–13 phút |

Luật 2.2 "đọc MỚI NHẤT TRƯỚC, cắt thì mốc vét = cũ nhất đã đọc" chỉ đúng khi cửa sổ có ≤ trần đơn. Gian có **nhiều hơn trần (2.500) biến động trong cửa sổ** thì phần đã đọc (2.500 đơn mới nhất) **không bao giờ được ghi nhận** — chu kỳ sau đọc lại y hệt, mốc chỉ tiến bằng phần dôi. Siêu Thị 8686 ~1.300–6.000 biến động/ngày (H1 Pha A: 2.577/2 ngày; bóng 19/10: 132 mã/28'), cửa sổ 43 giờ → không bao giờ đuổi kịp, mỗi lượt 50 trang × 2 ≈ 100 lệnh sàn và 4–12 phút chiếm một luồng worker. Đây là **lỗi thiết kế lát 3.2**, không phải thiếu worker (HQ gợi ý `AUTO_SYNC_CONCURRENCY=6` là hệ quả, không phải nguyên nhân). Khác bản vá 18/10 (`f7820681`, sàn trả sai thứ tự): lần này sàn trả đúng DESC.

**Sửa (một lần đẩy, không migration):**
- `integrations/sync-contract.ts`: `SyncCompleteness.coveredUpToSec?` — lượt đọc **CŨ → MỚI** bị cắt thì mọi dòng ≤ mốc này đã đọc trọn, phần chưa đọc là phần MỚI hơn. `incompleteReadMessage` đổi đuôi câu: "đã đọc trọn tới …, phần mới hơn lượt sau đọc tiếp".
- `services/order-watermark.ts`: `nextWatermark` — cắt mà có `coveredUpToSec` trong cửa sổ → `ordersWatermarkAt = covered`, xóa mốc vét (luật cắt cũ giữ cho sàn đọc mới → cũ); `watermarkLogLine` thêm dòng "lượt bị cắt, đã đọc trọn … → …, mốc nước = …".
- `integrations/tiktok/service.ts`: `tiktokOrderSearchSort(byUpdateTime, oldestFirst)` — đường mốc nước (`updateTimeFrom/To`) xin `sort_field=update_time&sort_order=ASC`; đường tay `daysBack` + `byUpdateTime` và `create_time` giữ DESC. `tiktokAscCoveredUpTo(updateTimes, truncated)` (thuần): cắt + dãy không giảm → mốc = update_time cuối; sai thứ tự → `undefined` + log `[TikTok] … KHÔNG tăng dần dù xin sort ASC` (không bao giờ tiến mốc sai). Khi `byWatermark` bị cắt thì bỏ `oldestUpdateTime` (mốc vét chỉ đúng với đọc mới → cũ).
- Shopee / Lazada **chưa đổi**: Shopee trần 200 trang × 100 = 20.000 đơn/lượt, Lazada 100 × 100 = 10.000 — chưa gian nào tới; cùng bẫy, khi tới thì làm giống (adapter trả `coveredUpToSec`).
- Test: `order-watermark.test.ts` +6 ca (cắt có covered → tiến; covered thắng oldest; covered ngoài cửa sổ; chuỗi 2 lượt đuổi kịp; đang vét dở từ bản cũ; log); `tiktok-order-search-sort.test.ts` viết lại (ASC đường mốc nước, DESC đường tay, 4 ca `tiktokAscCoveredUpTo`). 42 test 4 tệp qua, `tsc --noEmit` sạch.

**✅ Kiểm prod 19/10 15:45 (worker dd77a40 live 15:24):** KTNstore lượt 15:45:47 — `CHƯA ĐỦ — dừng ở 50 trang, 2500 đơn; đã đọc trọn tới 2026-10-19T07:52:52Z` + `lượt bị cắt, đã đọc trọn 17/10 17:34:01Z → 19/10 07:52:52Z, mốc nước = 19/10 07:52:52Z` → mốc nhảy **+38 giờ trong MỘT lượt** (bản cũ: 6–13 phút/chu kỳ 20'), không có dòng `KHÔNG tăng dần dù xin sort ASC` (TikTok tôn trọng ASC). Siêu Thị 8686 lượt kế 16:28 (đang ở bậc giãn 60' vì bản cũ thấy "2.499 không đổi" → coi là gian vắng — tác dụng phụ của lỗi, tự hết khi lượt ASC thấy biến động). Kiểm trước deploy: cách kiểm dưới.

**Kiểm sau deploy:** log worker `8686` / `KTNstore`: lượt đầu `CHƯA ĐỦ … đã đọc trọn tới …` + `lượt bị cắt, đã đọc trọn … mốc nước = …` (mốc nhảy ~40 giờ), lượt sau mốc = now0; HQ "Mốc nước quét đơn" xanh trong ≤ 3 lượt (~30'); không có dòng `KHÔNG tăng dần dù xin sort ASC`. SQL: `SELECT "shopName", now() - "ordersWatermarkAt" FROM "Channel" WHERE "channelName"='TIKTOK' AND "ordersWatermarkAt" < now() - interval '90 minutes';` → 0 dòng (trừ gian ngủ đông / mới nối).

## 3. Lát 3.6 — chỉ số HQ + hàng rào (15/10/2026, anh Trung chốt làm trước 3.3)

### 3.1. Vì sao trước 3.3

Lát 3.2 vừa lên prod tối 14/10 mà chưa ai nhìn thấy số. Lát 3.3 đổi nhịp quét với hai số tự chọn (5 phút / 6 giờ); đổi nhịp khi chưa đo được tuổi mốc nước thì không biết tốt lên hay tệ đi. Làm 3.6 trước là có thước đo, 3.3 chọn số theo số thật.

### 3.2. Làm gì

- `services/platform-health.ts`: `WatermarkHealth` + `collectWatermarkHealth()` — hai câu đếm nhẹ trên `Channel` (gian ACTIVE có token, 3 sàn): gian có mốc / đang quét, gian đang vét dở, gian mốc cũ hơn 60' và 6 giờ, tuổi mốc lớn nhất + gian đó. Gắn vào `WorkerLayer.watermark` (tùy chọn, ảnh chụp cũ không có). Dấu hiệu `worker.watermark` ("Mốc nước quét đơn"): đỏ khi có gian quá 6 giờ, vàng khi có gian quá 60' hoặc đang vét dở, hint chỉ lọc log "vét tiếp" / xem `lastSyncError`. Ngưỡng `watermarkLagWarnMin = 90`, `watermarkLagCritMin = 360` ở `config/capacity-plan.ts` — MẶC ĐỊNH TỰ CHỌN (nhịp quét giãn tối đa 60' + jitter ±15% + thời gian lượt → gian im ắng bình thường tới ~70–75'; prod ngay sau deploy 15/10 thấy 57' nên 60' sẽ báo vàng oan — đổi 90' trước khi anh kịp thấy vàng).
- "Gian quá hạn quét" đã có sẵn (`overdueFast15/60`). "Tỷ lệ lần đọc bị cắt" chưa đo trực tiếp (lát 3.1 cố ý không ghi cột): số gian đang vét dở là thước đo thay — gian bị cắt ở lượt gần nhất.
- Trang `/admin/health`: thẻ KPI "Worker" ghi thêm "mốc nước x/y gian, trễ nhất N', k vét dở"; dấu hiệu mới tự xuất hiện trong bảng dấu hiệu và "Việc nên làm hôm nay" khi vàng/đỏ.
- Hàng rào `workers/__tests__/no-module-state.test.ts`: đọc thẳng mã `src/workers/*.ts` — `let` cấp module phải nằm trong danh sách cho phép kèm lý do (cờ started/running, timer, cấu hình đọc từ env); `new Map/Set`, mảng, object cấp module chỉ được khi là hàng chờ trong tiến trình mà DB vẫn là sự thật, cũng phải nằm trong danh sách kèm lý do (hiện 6 chỗ: `inFlight`/`adsSkipLogged` của order-auto-sync, `running` của invoice-lanes, `waiting`/`running`/`again` của stock-queue; test cũng bắt mục thừa). Ai thêm trạng thái RAM mới là test đỏ và phải nói rõ lý do.
- Test `services/__tests__/platform-health-watermark.test.ts` 6 ca cho dấu hiệu.

### 3.3. Kiểm sau deploy

1. Mở HQ → Sức khỏe: thẻ Worker có "mốc nước x/y gian"; dấu hiệu "Mốc nước quét đơn" xanh, trễ nhất dưới 60'. Nếu vàng vì "vét dở" → lọc log worker theo "vét tiếp": một gian lặp mãi = sàn trả dòng ngoài cửa sổ (nghi vấn TikTok 16/09) hoặc gian quá lớn.
2. x/y chưa đủ ngay sau deploy là bình thường (gian chưa chạy lượt đầu); sau 1 giờ phải bằng nhau.
3. (16/10/2026) Gian ngủ đông (`hibernatedAt`) không còn tính vào x/y lẫn "gian quá 90'" — lượt ngủ
   đông đầu tiên sáng 16/10 làm dấu hiệu vàng oan ("RUXI 233'", 3 gian quá 90'). Muốn đối chiếu:
   `SELECT "channelName","shopName","hibernatedAt","lastSyncError", now()-"ordersWatermarkAt" AS tuoi
   FROM "Channel" WHERE status='ACTIVE' AND "refreshToken" IS NOT NULL AND "ordersWatermarkAt" < now() - interval '90 minutes'
   ORDER BY tuoi DESC;` — gian trễ thật là dòng có `hibernatedAt` NULL.

## 4. Lát 3.3 — nhịp quét theo mức hoạt động (ĐỀ XUẤT 17/10/2026, lượt nhắc tự động — CHỜ anh Trung chốt, chưa viết mã)

### 4.1. Số thật đọc được sáng 17/10

| Việc | Kết quả | Đã kiểm? |
|---|---|---|
| `/health` prod | commit `837d2b27` = bản mới nhất (có 3.2 + 3.6 + sửa ngủ đông 16/10) | ✅ |
| Tuổi mốc nước, gian vét dở | không đọc được (DB prod + Logs Render bị chặn với công cụ) | ❌ → SQL 4.4 |
| Số lệnh gọi sàn `[SanHTTP]` | không đọc được | ❌ → từ khóa log 4.4 |

### 4.2. Phát hiện khi đọc lại mã trước khi đề xuất

1. **Tầng nhanh chạy MỌI lượt gian được nhặt** (`processChannel`: "tầng nhanh chạy mọi lượt, rẻ, idempotent"). Nhịp quét đơn THẬT của một gian = min(`nextFastSyncAt`, `nextHourlySyncAt` 60', `nextAdsPulseAt` 30–120'). Giãn riêng tầng nhanh lên 6 giờ như mô tả 12/10 thì gian vẫn bị quét đơn mỗi ≤ 60' qua tầng giờ → số 6 giờ vô tác dụng nếu không đụng tầng giờ.
2. **`changed` chỉ đếm đơn do CHÍNH lượt quét tạo/sửa.** Gian được webhook phục vụ tốt thì lượt quét luôn thấy "không đổi" và giãn tới 60' dù đang bán mạnh. Bậc giãn hiện tại đo "webhook có sót không", không đo "gian có bán không" — đúng vai lưới an toàn, nên GIỮ, không rút xuống 5'.
3. Webhook handler không đụng lịch quét; handler Shopee tải trọn dòng `Channel` theo `externalShopId` (có `syncBackoffLevel`) → đánh thức gian vắng không cần thêm câu đọc.
4. Tín hiệu "gian có đơn" có sẵn và rẻ: `MAX("createdAt")` của `Order` theo `channelId` — `createdAt` là NGÀY SÀN (ghi chú schema), có chỉ mục `(channelId, createdAt)` → một lần quét ngược chỉ mục mỗi lượt. `webhook_events` không có chỉ mục theo shop → không dùng làm tín hiệu.
5. **Xung đột ngưỡng:** dấu hiệu HQ "Mốc nước quét đơn" đỏ ở 360' (tự chọn 15/10). Gian nhịp 6 giờ sẽ đỏ oan y như gian ngủ đông sáng 16/10 → phải đưa gian vắng ra khỏi phép đếm (cùng cách đã làm với `hibernatedAt`).

### 4.3. Thiết kế đề xuất (không migration, một lần đẩy)

- **Bậc VẮNG** = `syncBackoffLevel = 9` (hằng `IDLE_LEVEL`; bậc thường 0–3 giữ nguyên 10'→20'→40'→60'). Vào bậc cuối lượt khi: không biến động **và** đã ở trần 60' **và** `MAX(Order.createdAt) < now − SYNC_IDLE_DAYS`. Ở bậc vắng: `nextFastSyncAt` = `nextHourlySyncAt` = now + `SYNC_IDLE_MINUTES` (có jitter). Xung ads giữ nguyên (gian không campaign đã là 120', 1 lệnh), nhưng lượt nhặt vì xung KHÔNG chạy tầng nhanh/giờ khi gian ở bậc vắng và chưa đến hạn.
- **Ra bậc vắng:** (a) lượt quét thấy biến động → về bậc 0 như cũ; (b) **webhook đơn tới gian đang bậc 9** → handler `UPDATE` `syncBackoffLevel=0, nextFastSyncAt=now+nhịp gốc, nextHourlySyncAt=now` — chỉ khi level=9, tức MỘT lần ghi cho cả chuỗi webhook sau đó, không ghi mỗi webhook; đơn vẫn do webhook kéo ngay, lượt quét kế chỉ vét sót; (c) gian thức dậy từ ngủ đông đã đặt `nextFastSyncAt=now` (giữ).
- **HQ:** `collectWatermarkHealth` + `overdueFast15/60` đếm riêng "N gian vắng (nhịp 6h)", loại khỏi `lagOver60/6h` giống gian ngủ đông; thẻ Worker thêm số đó.
- **BỎ hai ý của bản 12/10:**
  - "webhook vừa tới thì lùi lượt quét": tốn một `UPDATE Channel` mỗi webhook (mốc thiết kế 1 triệu đơn/ngày = 1 triệu lần ghi lên dòng nóng) để tiết kiệm tối đa một lượt quét mỗi 10' — lỗ.
  - "có đơn trong 10 phút → 5 phút": webhook là đường chính; rút nhịp = gấp đôi lệnh gọi trên gian bận nhất — đúng nơi 429 theo gian đã xảy ra 16/10 (cầu dao Ads); chưa có số nào cho thấy lượt quét bắt được đơn webhook sót. Đo trước (log `đơn mới (` có +N > 0 ở gian có webhook = số đơn webhook sót), rồi mới bàn.
- **Hai số** (đều là MẶC ĐỊNH TỰ CHỌN, env đổi được, anh chỉnh sau khi xem SQL 4.4):
  - `SYNC_IDLE_DAYS = 7`: lý lẽ chu kỳ tuần — gian chỉ bán cuối tuần có hai đơn cách nhau ≤ 6 ngày; không có nguồn API. SQL câu 3 cho biết hôm nay có bao nhiêu gian vượt 7 ngày (= số gian sẽ vào bậc vắng).
  - `SYNC_IDLE_MINUTES = 360`: bằng tầng ads lịch sử 6 giờ và ngưỡng đỏ HQ hiện tại; gian 7 ngày không đơn mà trễ 6 giờ thì không ai thấy. Bằng chứng chi phí chỉ là ước tính: Shopee mỗi lượt gian vắng ≈ 1 lệnh danh sách đơn + 1 lệnh yêu cầu hoàn + 2–3 lệnh tầng giờ (escrow/payout) ≈ 5 lệnh × 24 lượt/ngày ≈ 120 lệnh/gian/ngày → ≈ 20 ở nhịp 6 giờ. CHƯA ĐO — đo bằng `[SanHTTP] SHOPEE n=` trước/sau.
- **Đường lui:** `SYNC_IDLE_DAYS=0` tắt bậc vắng (hành vi hôm nay), không revert, không migration. Hàng rào `no-module-state.test.ts` không đổi (không thêm biến cấp module).
- Test thuần: `nextFastSchedule` nhận thêm `{ idle: boolean }`; ca vào/ra bậc vắng, webhook đánh thức chỉ ghi khi level=9, HQ loại gian vắng.

### 4.4. SQL chỉ đọc cho anh dán vào Supabase + từ khóa log Render (worker `hubsell-worker-sg`)

```sql
-- 1. Mốc nước sau 2 ngày (kỳ vọng: gian đang thức tuổi < 1 giờ, cột vét dở NULL)
SELECT "channelName","shopName","hibernatedAt","ordersWatermarkAt","ordersCatchupBeforeAt", now()-"ordersWatermarkAt" AS tuoi
FROM "Channel" WHERE status='ACTIVE' AND "refreshToken" IS NOT NULL ORDER BY tuoi DESC NULLS FIRST;

-- 2. Phân bố bậc giãn hiện tại (bao nhiêu gian đã nằm ở trần 60')
SELECT "channelName","syncBackoffLevel",COUNT(*) FROM "Channel"
WHERE status='ACTIVE' AND "refreshToken" IS NOT NULL AND "hibernatedAt" IS NULL GROUP BY 1,2 ORDER BY 1,2;

-- 3. Tuổi đơn mới nhất từng gian (số dòng tuổi > 7 ngày = số gian sẽ vào bậc vắng)
SELECT c."channelName", c."shopName", MAX(o."createdAt") AS don_moi_nhat, now()-MAX(o."createdAt") AS tuoi
FROM "Channel" c LEFT JOIN "Order" o ON o."channelId"=c.id
WHERE c.status='ACTIVE' AND c."refreshToken" IS NOT NULL AND c."hibernatedAt" IS NULL
GROUP BY c.id, c."channelName", c."shopName" ORDER BY tuoi DESC NULLS FIRST;
```

Log: `[SanHTTP] SHOPEE n=` (mỗi 15', lấy n → lệnh/giờ); `đơn mới (` (dòng +N với N > 0 = đơn webhook sót); `vét tiếp` (gian lặp mãi = sàn trả dòng ngoài cửa sổ); `[TikTok] Cửa sổ update_time` (update_time thấp nhất < đầu cửa sổ = sàn bỏ qua `update_time_ge`, nghi vấn 16/09 — khi đó lát 3.2 cố ý KHÔNG tiến mốc nên gian TikTok sẽ lộ ra ở SQL 1 bằng tuổi mốc tăng mãi, chứ không phải bằng vét dở).

### 4.5. Kiểm sau deploy

1. Sau ~1 ngày SQL 2 có bậc 9 ≈ số gian tuổi > 7 ngày ở SQL 3; HQ Sức khỏe không đỏ vì gian vắng, thẻ Worker ghi "N gian vắng".
2. `[SanHTTP] SHOPEE n=` mỗi 15' giảm so với 2 ngày trước deploy (ghi số trước/sau vào đây).
3. Một gian vắng nhận đơn thật: webhook đánh thức, SQL 2 thấy level về 0 trong 1 phút, log `[Auto-sync]` quét gian đó trong ≤ nhịp gốc.

## 5. Lát 3.7 — nút kéo danh mục chuyển sang worker (03/11/2026, anh Trung chốt "Làm trước 3.3")

### 5.1. Vì sao

Chiều 03/11 web `hubsell-backend-sg` (Starter 512 MB) "Ran out of memory" 7 lần (09:35; 14:13, 14:14, 14:30, 14:32,
14:34, 14:37) → `/health` 502, khách và HQ cùng thấy "Không kết nối được tới máy chủ Hubsell". Log web: mỗi lần boot
xong 1–2 phút là `[TikTok] Hình dạng sản phẩm (products/search)` → `Bổ sung chi tiết gian ongbocute.vn: 100 ok … còn 211`
→ `[product-sync] 46 dòng trùng mã` → chết. Kích hoạt = khách gian TikTok ongbocute.vn (~621 SP, gian cũ) bấm **Đồng bộ
từ sàn** ở Cấu hình Giá vốn; `POST /api/finance/sync-products` chạy `syncChannelProducts` NGAY TRONG web; web chết →
khách bấm lại → lặp. Heap V8 vẫn 66–80/368 MB, không cảnh báo; RSS nền 327 MB (boot 174 MB) — phần phình ngoài heap
(ghi ở PROGRESS phiên 03/11 10:30, chưa tìm hết gốc). Worker cùng 512 MB sáng đó kéo gọn 38. [ĐÍNH CHÍNH 03/11 ~16:15: worker thật là 1 CPU, 2 GB (Render ghi 1c-2g), KHÔNG phải 512 MB; so sánh này sai, không dùng được để nói web yếu vì RSS nền.]889 SP Shopee của Hy Korea →
web yếu vì nền RSS cao + việc nặng trong request, không phải vì 621 SP.

Đây là dòng "danh mục … chuyển sang hàng đợi" của giai đoạn 3 (`docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md`, bảng giai đoạn) và
nguyên tắc tách vai 12/09 (`HUBSELL_ROLE=web` chỉ xếp việc). Nửa đầu đã làm 28/09 (worker `product-catalog-sync` kéo gian
mới + làm mới đêm); nút bấm là nửa còn sót. Không nâng máy, không chỉnh `NODE_HEAP_MB`.

### 5.2. Thiết kế

- **Trạng thái ở bảng nghiệp vụ, không ở RAM / không pg-boss:** thêm cột NULL `Channel.productSyncRequestedAt`. Việc kéo
  danh mục kéo dài hàng phút → không nhét vào hàng đợi `stately` (xem gotcha pg-boss, đẩy tồn bước 4 cũng chạy ngoài
  pg-boss). Cột lịch `nextProductSyncAt` + worker poll 5' đã có sẵn từ 28/09.
- **Web chỉ xin:** `requestProductSyncNow(ownerId, channelIds?)` (workers/product-catalog-sync.ts) phân loại từng gian
  bằng hàm thuần `classifyProductSyncRequest`: `ineligible` (Offline / không refreshToken / ngủ đông) → báo "Kết nối lại";
  `already` (mốc xin < 2 giờ) → không ghi lại; `recent` (kéo xong < 2 phút) → không gọi sàn lại; `queued` → ghi
  `nextProductSyncAt = productSyncRequestedAt = now`. Một `updateMany` cho cả lô.
- **Worker:** `runProductCatalogSync` không đổi cách nhận gian; `scheduleAfterProductSync` (xong hay lỗi) xóa
  `productSyncRequestedAt`. Log thêm chữ "theo nút bấm" để lọc. Gian đang được worker kéo (đã nhận) mà khách xin: lượt đang
  chạy xong sẽ đặt lịch đêm và xóa mốc xin — danh mục vừa kéo vẫn là mới, chấp nhận.
- **"Đang kéo":** `isCatalogPending(ch, now)` (thuần) = mốc xin < `REQUEST_STALE_MS` (2 giờ; quá là coi như treo, xin lại
  được, trang thôi báo) HOẶC luật gian mới 28/09 (chưa kéo lần đầu, trong 60' kể từ lúc tạo). `listCatalogSyncState(ownerId)`
  một truy vấn trả mọi gian online + `pending`; `findChannelsPendingCatalog` thay `findChannelsPendingFirstCatalog`.
- **Ba route web** không còn gọi `syncChannelProducts`:
  - `POST /api/finance/sync-products` → 202 `{queued: true, created: 0, updated: 0, perChannel: [{…, outcome, message,
    error? (ineligible)}]}` — khuôn cũ giữ nguyên cho giao diện cũ.
  - `GET /api/finance/sku-products/catalog-pending` → `{pending, channels: [{id, shopName, channelName, lastProductSyncAt,
    productSyncError, pending}]}` — nút đọc để biết lượt mình xin xong hay lỗi.
  - `POST /api/mappings/quick-link`: gian 0 SP → xin kéo, 202 `{queued, message}`; khách bấm Nối nhanh lại sau.
  - `POST /api/sao-chep-san-pham/sources/sync` → 202 `{queued}` (recent vẫn `{skipped}`); thêm
    `GET …/sources/sync-status?channelId` → `{pending, lastProductSyncAt, productSyncError}` (quyền copy-listing, nhân viên
    không có quyền tài chính vẫn hỏi được).
- **Giao diện (câu chữ phổ thông, anh chốt):** nút hiện **"Đang kéo trong vài phút…"**, toast "Đang kéo trong vài phút.
  Bảng tự cập nhật khi xong."; hỏi `catalog-pending` mỗi 5 giây, tối đa 30 phút (`lib/poll.ts`), xong → nạp lại bảng +
  "Đã kéo xong danh mục từ sàn." / "Có N gian lỗi: …" (lỗi = gian còn `productSyncError` mà `lastProductSyncAt` không mới
  hơn lúc bấm); quá 30 phút → "Việc kéo đang lâu hơn bình thường…". Trang Giá vốn vẫn dùng dải "Đang kéo danh mục sản phẩm
  của gian … thường xong trong vài phút" sẵn có (nay gồm cả gian vừa xin). Máy chủ bản cũ (`queued` thiếu) → giao diện vẫn
  đi đường cũ. Nối nhanh: toast "đang kéo danh mục trong vài phút — xong rồi bấm Nối nhanh lại". Sao chép SP: nút "Lấy sản
  phẩm mới từ sàn" cũng chờ theo nhịp rồi tự làm mới danh sách.
- **Mobile:** không ảnh hưởng (app không có nút đồng bộ danh mục).
- **Sửa sau khi anh thử (03/11 ~15:30, "xoay 5–6 phút khó chịu hơn cả báo lỗi"):** nút KHÔNG khóa/xoay chờ nữa — xin
  xong là trả về bình thường, trang Giá vốn hiện dải "Đang kéo danh mục…" (nạp lại ngay qua onSynced), việc hỏi nhịp chạy
  nền và chỉ nạp lại + báo xong/lỗi khi kéo xong; nút "Lấy sản phẩm mới từ sàn" cùng kiểu. Worker `POLL_MS` 5' → 1' (truy
  vấn theo chỉ mục, rẻ) nên chờ còn ≤ 1' + thời gian kéo thật.

### 5.3. Mã + kiểm local

`backend/prisma/migrations/20261103150000_channel_product_sync_requested/migration.sql`, `schema.prisma`,
`workers/product-catalog-sync.ts`, `routes/finance.ts`, `routes/mappings.ts`, `routes/listing-copy.ts`,
`workers/__tests__/product-catalog-sync.test.ts` (+14 ca thuần: phân loại xin kéo, pending); frontend `lib/poll.ts` (mới),
`lib/api.ts`, `components/channels/sync-channel-products-button.tsx` (dùng ở Giá vốn, Liên kết SP, hướng dẫn),
`components/products/sync-settings-dialog.tsx`, `components/operations/copy-listing/source-picker.tsx`.
Kiểm local 03/11: vitest workers 48/48, backend + frontend `tsc --noEmit` sạch. **CHƯA chạy thử trên trình duyệt**: lệnh áp
migration lên Postgres dev (localhost:5432) bị bộ lọc công cụ chặn; muốn thử ở máy anh, chạy trước một câu:

```sql
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "productSyncRequestedAt" TIMESTAMP(3);
```

(hoặc `npx prisma migrate deploy` trong `backend/`). Prod: Render tự áp khi deploy (`migrate deploy` lúc start).

### 5.4. Kiểm sau deploy

1. `/health` mang commit mới; log web boot không lỗi migration.
2. Bấm Đồng bộ từ sàn ở một gian thật: phản hồi 202 trong < 1 giây, nút đổi "Đang kéo trong vài phút…"; log worker
   `q=theo nút bấm` có dòng `[Catalog-sync] "…" theo nút bấm:` trong ≤ 5 phút; trang tự nạp lại; SQL chỉ đọc
   `SELECT "shopName","productSyncRequestedAt","lastProductSyncAt","productSyncError" FROM "Channel" WHERE status='ACTIVE'
   ORDER BY "productSyncRequestedAt" DESC NULLS LAST LIMIT 20;` → mốc xin về NULL sau khi kéo xong.
3. Log web KHÔNG còn `[TikTok] Hình dạng sản phẩm (products/search)` / `[product-sync]` từ tiến trình web (chỉ còn ở worker).
4. Render Events web: không OOM mới kèm dòng product-sync trước đó. (OOM còn lại nếu có = kéo ví / oEmbed → lát đo RSS,
   PROGRESS 03/11 10:30.)

### 5.4b. Sau deploy 3.7: GỐC THẬT là trang Giá vốn tải nguyên danh mục (03/11 15:14–15:50)

Instance mới vẫn chết 2 lần (15:14:05, 15:14:45 — 32 giây sau boot) KHÔNG dòng log nào → request không in log. Anh
chạy SQL chỉ đọc trên Supabase: chủ shop lớn nhất **57.877 dòng ChannelProduct / 2 gian**, `lastActiveAt` 14:22 VN (cột
chỉ ghi khi quay lại sau > 6 giờ → đúng lúc bắt đầu phiên chiều, trùng cụm chết 14:30–14:45); #3 14.273 dòng online
01/11 22:47 (trùng cụm OOM 01/11). `GET /api/finance/sku-products` tải nguyên danh mục `include product` không phân
trang → web 512 MB chết. Sync-trong-web (3.7) chỉ là kích hoạt phụ.

Đã làm cùng chiều (3 commit): `c8eb0901` select gọn + `lib/request-ledger.ts` (sổ in-flight, `heavyRouteGuard`
≤ 2 cùng lúc / RSS > 400 MB → 503 SERVER_BUSY) + memory-watch canh RSS so 512 MB in sổ in-flight + log
`[sku-products] N dòng … RSS`; `5573c87f` nút không xoay khóa + worker poll 1'; **lát chắn tạm (anh chốt 15:50,
"khách muốn hiện ra và điền", không Excel):** route ĐẾM TRƯỚC, quá `SKU_PRODUCTS_MAX_ROWS` (5.000 — tự chọn, mức
khách vài nghìn SKU 22/10 chạy êm) thì chỉ trả dòng đầu ưu tiên ĐANG BÁN + CHƯA CÓ GIÁ RIÊNG (`orderBy status asc,
costPrice nulls first, createdAt desc`, `take`), kèm `truncated/totalRows/limit`, `missingCostCount` đếm ở DB; ô tìm
gửi `?q=` tìm ILIKE trong toàn bộ danh mục (channelSku, productName, variantName, itemSku, externalId); trang hiện dải
"Gian của bạn có N mã… đang hiện 5.000 mã đầu… gõ ô tìm để tìm toàn bộ", vẫn điền tại dòng. Gian ≤ 5.000 dòng: không
đổi gì.

**Lát 3.8 (kế, anh chốt làm sau lát chắn): Giá vốn tải theo trang thật** — tìm/lọc gian/trạng thái/thiếu giá vốn/nhóm
phân loại bằng SQL, đếm ở DB, xuất Excel theo luồng máy chủ; xong thì bỏ trần. Số đo để chỉnh trần/nhịp: log
`[sku-products]` (dòng, ms, RSS) + `RSS cao` kèm route.

### 5.4c. Lỗi thiết kế lát 3.7 lộ ra khi deploy liên tiếp (03/11 ~16:00): gian đã nhận bị bỏ lại 60'

Anh bấm Đồng bộ từ sàn ~15:43 (6 gian); worker k6qfd kéo được 4 gian thì Render thay worker (deploy 15:45:18) →
2 gian đang "đã nhận" (`nextProductSyncAt = now + CLAIM_MS`) không instance nào kéo tiếp trong 60', mốc xin còn →
trang treo "Đang kéo danh mục của gian DarkMan Store, and.not.or…" cả tiếng (ảnh anh gửi). Sửa gốc (một commit):
- `stopProductCatalogSync()` gắn vào SIGTERM của vai worker (`index.ts`): dừng sau gian đang dở, trả gian đó về hàng
  chờ (`nextProductSyncAt = now`), tiến trình mới kéo lại sau FIRST_RUN_DELAY 60 giây.
- `recoverStrandedClaims()` lúc worker boot (phủ cả SIGKILL/OOM): gian có mốc xin mà lịch kế nằm trong cửa sổ nhận
  (now < next ≤ now + CLAIM_MS − 90 giây) → đặt lại now. 90 giây = Render SIGTERM→SIGKILL 30 giây có dư, tránh đụng
  instance cũ còn đang chạy lúc chồng lấn deploy. Gian lịch đêm / thử lại 30' không có mốc xin nên không bị đụng.
- Gian có mốc xin được nhận TRƯỚC (`orderBy productSyncRequestedAt asc nulls last, nextProductSyncAt asc`).
- `REQUEST_STALE_MS` 2 giờ → 60' (= CLAIM_MS): một mốc xin không sống lâu hơn một lượt nhận.
- Biến tiến trình mới `currentClaim` (ghi ALLOWED_LET kèm lý do; nguồn sự thật vẫn là cột lịch trên Channel).

### 5.5. Đường lui và việc chưa làm

- Đường lui: revert commit (cột thừa vô hại; migration `IF NOT EXISTS`).
- Chưa làm: đánh thức worker ngay khi khách bấm (tín hiệu pg-boss vài mili-giây như đẩy tồn) — chờ xem khách có kêu chờ
  ≤ 5 phút không; nút "Đồng bộ từ sàn" trên app mobile (không có, giữ nguyên); lát đo RSS ngoài heap của web vẫn chờ.

## 6. Lát 3.8 — Giá vốn cho gian lớn (03/11/2026, anh Trung: "Chắn tạm rồi phân trang", "khách muốn hiện ra và điền", "em chủ động sửa và test")

### 6.1. Gốc

Chủ shop lớn nhất 57.877 dòng ChannelProduct (TikTok 18.988 + Shopee 38.889). Ba đường tải nguyên danh mục vào RAM web:
`GET /sku-products`; `findCostSiblings` chạy **mỗi lần lưu một giá**; tab Mapping (`loadTargets`). Web Render 1 CPU 512 MB;
worker là 1 CPU 2 GB nên chịu được việc kéo danh mục.

### 6.2. Đã làm

- `7a26843e`: lưu giá, "Áp dụng N gian", "Áp dụng ô trống" chỉ đọc đúng các mã liên quan (`loadTargets(owner, gian, codes)`: OR
  insensitive dạng NFC/NFD, so khớp lại bằng `normalizeSkuCode` vì ILIKE coi `_` `%` là ký tự đại diện). Tab Mapping, "Điền tất cả",
  bảng giá tự nhập, Nhập Excel: đếm trước, vượt `SKU_PRODUCTS_MAX_ROWS` (5.000, số tự chọn) trả 413 `CATALOG_TOO_LARGE`, tab Mapping
  hiện hộp hướng dẫn. Theo bảng SQL 03/11 có ít nhất 9 chủ shop trên 5.000 dòng bị khóa các tính năng này tới khi làm tiếp.
- `describeInFlight` bỏ luồng SSE chuông, route nặng trước (bản đầu SSE chiếm hết 8 chỗ nên dòng RSS 15:45 không chỉ ra route).
- Lát 3.8: `lib/sku-catalog-page.ts` một câu SQL (`WITH f AS MATERIALIZED`) lọc, tìm, đếm, chia trang theo MẪU (gian + mã sản phẩm sàn),
  thứ tự ổn định theo mẫu mới nhất. `GET /sku-products?paged=1&q&shop&status&listing&page&pageSize`: gian vượt trần trả `serverPage`,
  gian ≤ 5.000 dòng trả đủ như cũ, giao diện cũ không gửi `paged` vẫn nhận 5.000 dòng đầu. Trang: bộ lọc gửi máy chủ, tìm chờ 400 ms,
  bỏ phản hồi cũ theo số lượt.
- Sửa lỗi của bản chắn `7b7be3c9`: thanh lọc bị tháo khi đang tải và khi rỗng, nên ô tìm mất con trỏ lúc gõ và biến mất khi tìm không ra.

### 6.3. Số đo (DB dev Postgres trên máy, 60.006 dòng, CHƯA phải prod Supabase)

| Thao tác | ms |
|---|---|
| Trang 1 / trang giữa | 170–175 |
| Lọc thiếu giá | 147 |
| Lọc một gian | 316 |
| Tìm theo chữ, 6 cột, gập dấu | 1.230–1.430 |

Tìm chậm vì quét và gập dấu mọi dòng; thử ghép chuỗi không nhanh hơn. Muốn nhanh hơn cần chỉ mục `pg_trgm`, có migration, chưa làm.

### 6.4. Đã kiểm / chưa kiểm

- Đã kiểm: `sku-catalog-page-db.test.ts`, `cost-mapping-scoped-db.test.ts` chạy thật trên DB dev; vitest `src/lib src/workers src/routes` 378 qua;
  tsc 2 bên; ESLint trang Giá vốn. Giao diện soi trên trình duyệt với máy chủ GIẢ 57.877 dòng ở 1280 px: gõ tìm giữ con trỏ, tìm không ra vẫn
  còn ô tìm, sang trang, lọc, đổi tab, điền giá lưu xong dòng không nhảy, hộp tab Mapping ở chế độ tối.
- CHƯA kiểm: nhánh `paged` của route chạy thật (backend dev không chạy được vì DB dev thiếu cột `productSyncRequestedAt`, lệnh áp migration bị chặn);
  dữ liệu thật của khách lớn; thời gian trên Supabase.

### 6.5. Hạn chế còn lại

- Chế độ chia trang: xuất Excel chỉ ra trang đang xem; hàng Kho nội bộ chỉ thấy ở tab Offline; dòng không có mã sàn đứng riêng thay vì gom theo tên.
- Mở từ link "đơn thiếu giá vốn trong kỳ" vẫn đi đường cũ (5.000 dòng đầu), kỳ có mã ngoài 5.000 dòng đó sẽ không khớp.
- Còn các truy vấn không có trần khác chưa rà hết: `inventory.ts:1063`, `services/listing-copy/source.ts`, `services/ops-alerts.ts`.
- Mỗi lần deploy backend, gian lớn đang kéo phải kéo lại từ đầu.
- Trang tràn ngang 26 px ở 1280 px do dải quảng bá app, có từ trước, chưa sửa.

### 6.6. Kéo danh mục Shopee không còn hỏng cả lượt vì một lệnh chậm (03/11 ~16:40)

Log worker 16:33:21: Hy Korea Official (Shopee) lỗi "SHOPEE không trả lời trong 30 giây (get_model_list)" sau khoảng 10 phút, chờ 30 phút rồi kéo lại từ đầu.
`marketplace/transient-retry.ts`: `withTransientRetry` thử lại 3 lần (chờ 2 giây, 4 giây) chỉ với lỗi chậm hoặc đứt mạng; vẫn hỏng thì `SkipBudget` bỏ qua đúng lô hoặc mẫu đó,
`complete = false` nên không đánh dấu gỡ nhầm; 10 lần hỏng liên tiếp thì dừng để lượt sau thử lại. Số 3 và 10 là mặc định tự chọn. Chỉ áp cho Shopee.
Lazada "Vodka Store" vẫn lỗi `ServiceTimeout` mỗi 30 phút cả ngày, chưa sửa. Chưa thấy lượt kéo thật nào của Hy Korea Shopee chạy xong với bản này.

### 6.7. Nhập Excel: bỏ chặn, chỉ đọc mã trong file (03/11 ~17:10)

`7a26843e` chặn Nhập Excel với gian trên 5.000 mã là sai: khách 57.877 mã nhập file 1.229 dòng lúc 17:00 bị báo lỗi (em đã giả định không ai dùng Excel mà không thử). Nay `lib/cost-import-load.ts` chỉ đọc các dòng trùng mã trong file
(so `lower(btrim(normalize()))` hai vế, không dùng LIKE), không còn trần. Log `[cost-import]` ghi số dòng, số ô, thời gian. Test `cost-import-load-db.test.ts` chạy thật trên DB dev. Chưa đo bước ghi trên prod: mỗi mức giá một lượt UPDATE + vá đơn trong MỘT giao dịch, trần 120 giây; file nhiều mức giá trên gian nhiều đơn có thể chạm trần, đọc log `[cost-import]` sau lượt thật đầu tiên.
Bằng chứng chia trang trên dữ liệu thật: log 16:58–17:02 của khách lớn `CẮT từ 57877`, 114 và 730 dòng/trang, 0,5–2,5 giây, RSS ~246 MB.

### 6.8. Rà lại toàn bộ theo khách lớn (03/11 ~18:00, anh yêu cầu, đọc bằng Chrome): thủ phạm web chết nhiều khả năng là cảnh báo cháy hàng, KHÔNG phải trang Giá vốn

Dòng thời gian (giờ VN, Supabase + log Render):
| Mốc | Sự kiện |
|---|---|
| 01/11 19:49 | Nối gian TikTok; 20:34 danh mục 18.988 dòng |
| 01/11 21:00–21:20 | Tạo 18.988 sản phẩm kho và nối hết |
| 01/11 21:28, 21:46, 21:47, 22:45 | Web chết |
| 03/11 09:51 | Nối gian Shopee; 10:13–10:16 ghi 38.889 dòng |
| 03/11 10:15–10:40 | Khách bấm Đồng bộ, web kéo cả 2 gian trong request, KHÔNG chết (RSS 359 MB lúc 10:35) |
| 03/11 12:30–13:45 | Tạo 24.924 sản phẩm kho, nối hết (tổng 43.912 sản phẩm, 57.877 dòng đã nối) |
| 03/11 14:07 → 15:23 | Web chết liên tục, trước đó log gần như trống, số lệnh gọi sàn thấp (SHOPEE n=12 lúc 13:59) |

Cả hai ngày: vừa nối kho xong là web chết, không phải lúc kéo danh mục. Chuỗi trong mã: `GET /api/command-center/state` (mở Tổng quan) → `scanOpsAlerts` → `detectStockouts` tải MỌI dòng đã nối kèm sản phẩm kho vào RAM web. `lastScanAt` nằm trong RAM nên web lên lại là quét lại: giải thích lần chết 32 giây sau khi lên, không log. `pg_stat_statements` có đúng truy vấn sản phẩm kho 32.766 + 11.146 = 43.912 dòng của detector này.

Đo trên DB dev cùng cỡ dữ liệu, cờ heap như prod (mọi SKU hết hàng nên là ca xấu nhất, prod có 9.377 sản phẩm hết hàng): scan trước sửa 1.865 ms, RSS 168 → 374 MB (+206 MB), còn lỗi quá 32.767 tham số; sau sửa 210 ms, +1 MB. Nền prod ~330 MB + 206 MB = vượt 512 MB.
Sửa: `detectStockouts`, `detectLowStock` gom và lọc trong SQL; test `ops-alerts-stock-db.test.ts`; câu SQL chạy thử trên dữ liệu thật khách (0 thẻ, đúng vì không có SKU đang bán nào hết hàng).

Mức chắc chắn: khớp giờ 2 ngày + đo tái hiện + khớp mã, nhưng log prod không ghi route lúc chết nên chưa có bằng chứng trực tiếp. Kiểm: khách mở Tổng quan mà web không chết, log `RSS cao` không xuất hiện.
Việc khác lộ ra, chưa sửa: `POST /sync-channels/:id/preview` gọi `refreshLinkedChannelStock` trong request web (gian 38.889 dòng rất nặng; khách chưa bật đồng bộ tồn gian nào nên chưa nổ); `ownersWithOrdersIn` ở worker dùng `distinct` tải trung bình 248.812 dòng đơn mỗi lần (69 lần từ 12/10, worker 2 GB).

### 6.9. Nhập Excel báo "Lỗi máy chủ nội bộ": câu vá đơn cũ chậm, vượt trần giao dịch 120 giây (03/11 ~19:20)

Log web có 4 lượt nhập bị hủy lúc 18:14, 18:21, 18:33, 18:38, cùng lỗi `Transaction already closed ... 120000 ms` trong `applyCostPriceIn`. Cả file bị hủy nên khách không lưu được giá nào ở 4 lượt đó.

Gốc: `backfillOrderLinesByProducts` dùng `SKU_MATCH` gói 4 điều kiện trong OR, cộng thêm `OWN_COST_EXISTS` cho từng dòng đơn. OR buộc Postgres dò: mỗi dòng đơn đi qua hết dòng sàn của gian. Route gọi câu này một lần cho mỗi mức giá.

`pg_stat_statements` prod, câu vá theo sản phẩm kho, mọi khách: 803 lần gọi, trung bình 4.274 ms, tối đa 54.242 ms. Gian của khách lúc đo:

| Gian | Dòng đơn | Dòng đơn chưa có giá | Dòng sàn | Dòng sàn có giá |
|---|---|---|---|---|
| Shopee | 9.741 | 2.756 | 38.889 | 16.836 |
| TikTok | 2.103 | 19 | 18.988 | 17.324 |

Sửa, ghi nhớ thứ tự đã thử:
1. Gộp một lượt cho cả file chưa đủ: đo trên dev còn chậm hơn gọi theo mức giá, vì gốc nằm ở câu lệnh chứ không ở số lần gọi.
2. `linesMatchingSku` viết 4 điều kiện thành 4 nhánh bằng nhau nối UNION ALL để Postgres băm được. Hai câu vá nhiều mã đổi sang nhánh này. Luật khớp giữ nguyên, id trước. `SKU_MATCH` vẫn giữ cho các câu khác.
3. `cost-import-apply.ts` tách làm hai: ghi giá trọn gói trong giao dịch ngắn, rồi vá đơn cũ ngoài giao dịch. Vá lỗi không làm mất giá vừa nhập; lượt kéo danh mục vá lại qua `repairZeroCostLinesForChannel`.

Đo trên DB dev, cùng cỡ gian Shopee ở bảng trên, file 1.228 dòng, 40 mức giá (`COST_IMPORT_LOAD=do.txt npx vitest run src/lib/__tests__/cost-import-apply-db.test.ts`):

| Cách | Trước | Sau |
|---|---|---|
| Gọi theo từng mức giá | 21.741 ms | 1.439 ms |
| Cả file một lượt | 28.414 ms | 631 ms |
| Một ô giá | 49 ms | 31 ms |

Đo trên prod bằng EXPLAIN ANALYZE chỉ đọc, phần dò dòng đơn của câu mới, ca rộng nhất là toàn bộ sản phẩm của khách thay vì 1.228 dòng: lần đầu 5,5 giây, phần dò giá riêng chạy lại 0,15 giây. Không có dòng đơn nào cần vá ở lúc đo: 2.775 dòng còn 0 đều thuộc mã chưa có giá.

Chưa kiểm được: chưa có lượt nhập thật sau bản `158376cd`, câu UPDATE chưa chạy trên prod, và không biết số mức giá trong file bị lỗi vì log không ghi lượt thất bại.

Còn lại, chưa sửa: `backfillOwnerCostPrices` (nút tính lại cả shop) và các câu khác vẫn dùng `SKU_MATCH`/`OWN_COST_EXISTS` kiểu cũ.

### 6.10. Tab Mapping giá vốn: bỏ chặn 5.000 mã, tính trong DB (03/11 ~19:45)

Anh báo khách 57.877 dòng mở tab chỉ thấy câu "vượt 5.000 mã". Câu đó do `c5bdeef7`/`7a26843e` thêm chiều nay, cùng kiểu lỗi với mục 6.7: chặn tính năng của khách thay vì sửa đường đọc.

Đã làm:
- `lib/cost-mapping-catalog.ts`: một câu SQL gộp theo mã, đếm 4 trạng thái, tìm bỏ dấu, lọc nhóm, chọn trang. Luật trạng thái khớp `groupSkusByCode`; test đối chiếu đường DB với đường RAM trên cùng dữ liệu.
- Danh mục vượt `catalogRowLimit()` đi đường DB, nhỏ hơn giữ đường cũ. Giao diện hỏi lại máy chủ khi gõ tìm (đợi 300 ms) và khi đổi nhóm; "Xem thêm" đọc thêm 200 mã, tối đa 5.000 mã một lượt xem, số 200 và 5.000 là mặc định tự chọn. Mẫu cuối của lượt đọc có thể mới về một nửa nên để lượt sau hiện đủ, "Giá vốn chung" không áp thiếu.
- "Điền tất cả" tính trong DB. Bảng giá theo mã mẫu đọc theo lô 2.000 dòng, không giữ cả danh mục; xem trước đếm đủ, danh sách hiển thị tối đa 5.000 dòng mỗi loại; file Excel mã chưa khớp cũng tối đa 5.000 và nói rõ trên màn hình.
- Ghi giá một câu cho cả loạt qua `saveCostPlan`, dùng chung với Nhập Excel (mục 6.9).
- Bỏ `CatalogTooLargeError`, mã 413 và hộp báo ở giao diện.
- Soi giao diện bằng dữ liệu giả 1.600 mã, 3 gian, tên và mã dài, khổ 1280 và 1700, sáng và tối: sửa dòng trạng thái mẫu và nút "Giữ giá riêng" tràn cột ở 1280.

Đo trên DB dev, 57.877 dòng, 2 gian (`COST_MAPPING_LOAD=do.txt npx vitest run src/lib/__tests__/cost-mapping-catalog-db.test.ts`):

| Việc | Thời gian | RSS tăng |
|---|---|---|
| Mở tab | 998 ms | 1 MB |
| Lọc nhóm | 675 ms | 0 MB |
| Tìm theo tên | 2.211 ms | 0 MB |
| Xem 2.000 mã | 814 ms | 14 MB |
| Độ phủ bảng giá, đọc theo lô | 1.327 ms | 47 MB |
| Xem trước bảng giá, đọc theo lô | 1.313 ms | 39 MB |
| Điền tất cả | 619 ms | 0 MB |

Hạn chế: chia trang theo tên sản phẩm chữ thường, nên mẫu có tên lệch xa nhau có thể tách ở cuối lượt đọc. Chữ hoa trong SQL theo collation của DB, mã có dấu khác collation chỉ ảnh hưởng thứ tự và số đếm chip, nhóm hiển thị vẫn gộp lại bằng `normalizeSkuCode`.

### 6.11. Lượt nhập thật đầu tiên sau sửa: thành công nhưng 54 giây, sửa tiếp (03/11 ~19:50)

Log 19:32:08: khách nhập file 4.313 dòng, khớp 4.313, ghi 4.403 ô, vá 132 dòng đơn, 0 lỗi, 54.169 ms. Không còn lỗi 120 giây nhưng vẫn quá lâu.

`pg_stat_statements`: câu vá theo gian mới có lần 46.819 ms. EXPLAIN ANALYZE chỉ đọc trên prod với 4.403 id của khách: bước lấy dòng đơn đi Merge Join trên 724.223 đơn của mọi khách, mất 48,8 giây, vì lọc gian bằng câu con làm Postgres đoán sai. Thử lọc bằng mảng gian có sẵn: dùng index theo gian, 0,15 giây, cùng 2.620 dòng.

Sửa: cả hai câu vá lấy danh sách gian trước rồi lọc `o."channelId" = ANY(mảng)`. DB dev quá nhỏ nên không tái hiện được kế hoạch sai này; bằng chứng là đo prod, kiểm lại bằng log lượt nhập sau.

Bài học: đo dev 0,63 giây ở mục 6.9 không phát hiện được lỗi này. Câu lọc trên bảng lớn phải EXPLAIN trên prod trước khi đẩy.

Đo prod chỉ đọc sau bản `a7953626`, dữ liệu của khách:

| Việc | Thời gian |
|---|---|
| Câu vá theo gian, 4.403 mã | 2,9 giây, lượt thật trước sửa 46,8 giây |
| Gộp và đếm trạng thái khi mở tab Mapping | 1,55 giây |
| Tìm theo tên ở tab Mapping | khoảng 7 giây |

Số mã của khách lúc đo: 43.869 mã, 33 đề xuất, 0 khác giá, 17.357 chưa có giá, 26.479 đã đủ.

Tìm chậm vì phải gập dấu từng dòng: đo riêng phần lọc 4,4–4,8 giây, bỏ `normalize` chỉ còn 3,7–3,8 giây, nên không đáng đổi. Sửa thật là cột tìm kiếm đã gập dấu kèm index, cần migration, trang Nhập giá vốn dùng cùng phép gập nên cũng được lợi. Chưa làm.

### 6.12. Web chết lại 21:46–21:55: trang Quảng cáo Shopee nạp 5.000 chiến dịch cũ (03/11 ~22:00)

Anh thấy HQ báo "Không kết nối được tới máy chủ". Render ghi 5 lần vượt 512 MB từ 21:51 đến 21:55, log cho thấy web đã khởi động lại từ 21:46, hồi lúc 22:03.

Số prod chỉ đọc, gian Shopee lớn nhất (`cmw03dkk`):

| Mục | Số |
|---|---|
| Mã trên sàn | 38.889 |
| Chiến dịch, tạo 21:21–21:23 tối nay | 5.000, đúng bằng trần `MAX_CAMPAIGNS` |
| Trạng thái | 4.359 ended, 641 closed, 0 đang chạy |
| Dòng số 30 ngày | 131.162, tất cả bằng 0 |
| Kết thúc muộn nhất | 14/01/2026 |
| Chi quảng cáo toàn shop (`AdSpend`) | 51,8 triệu/30 ngày, 8,2 triệu/7 ngày |

`computeChannelAdsInsights` nạp mọi chiến dịch của gian kèm dòng số 30 ngày và toàn bộ mã trên sàn vào RAM. Cả trang Quảng cáo lẫn lượt quét cảnh báo đều gọi hàm này.

Đo DB dev, dựng gian cùng cỡ, một lượt gọi:

| | RSS | Heap | Thời gian |
|---|---|---|---|
| Trước sửa | +532 MB | +225 MB | 3,4 giây |
| Sau sửa | +72 MB | +50 MB | 0,4 giây |

Bằng chứng trên prod: dòng duy nhất bắt được là 21:48:24 `RSS cao 73% — đang chạy: GET /api/quang-cao/shopee 1s`, rồi không còn log nào tới lần khởi động kế. Log không ghi gian nên chưa chứng minh trực tiếp request đó là của gian này; giờ dữ liệu về và cỡ tăng RAM đo được đều khớp.

Heap "chỉ 70–80 MB" ở các mục trước có thể là do lấy mẫu mỗi 5 giây, không kịp thấy đỉnh: lần đo này heap tăng 225 MB trong 3,4 giây. Nên không còn kết luận được "phình ngoài heap" từ các dòng mốc nền.

Sửa: `campaignsWorthLoading` bỏ chiến dịch ended/closed/deleted không có số khác 0 trong khoảng đang xem. Chiến dịch được giữ vẫn nạp đủ dòng như cũ nên số của chúng không đổi. Route trả thêm `hiddenEndedCount`, trang ghi rõ số chiến dịch không hiện để khách không tưởng mất dữ liệu.

Chưa làm:

1. Trần 5.000: đính chính, CHƯA chứng minh trần giấu chiến dịch đang chạy. Sàn có vẻ trả chiến dịch cũ trước (100 dòng ghi đầu có id nhỏ nhất, 100 dòng cuối có id lớn nhất, chiến dịch mới nhất bắt đầu 13/11/2025), nên chiến dịch tạo sau đó nếu có thì chưa về. Nhưng gian đang bật GMV Max cấp shop, loại này không nằm trong danh sách, nên 51,8 triệu/30 ngày có thể chi hoàn toàn cho GMV Max. Chưa so số và chưa hỏi sàn. Anh chốt 03/11 chưa làm.
2. Worker vẫn gọi sàn và ghi lại dòng số 0 cho chiến dịch đã kết thúc: ~100 lệnh mỗi lượt với gian này. Có thể là một phần của băng thông worker, chưa đo.
3. Còn +72 MB mỗi lượt, nghi do nạp 38.889 mã, chưa đo tách. Lọc mã theo chiến dịch sẽ làm Trợ lý và tab Hòa vốn hết dùng chung một bộ đệm.
4. Rà các gian khác: gian TikTok của cùng khách có 256 chiến dịch, đi đường đọc khác, chưa đo.

## 7. Lát 3.9 — kéo danh mục TĂNG DẦN, chỉ ghi dòng khác biệt (05/11/2026, lượt lịch tự động; anh Trung chốt 03/11 "Đặt lịch ngày kia làm")

**Việc này do anh bổ sung ngày 03/11/2026, trước đây KHÔNG có trong kế hoạch 7 lát của giai đoạn 3.** Tình trạng: đã code + test trên máy,
**commit chưa push, chưa deploy, chưa chạy trên gian thật nào.**

### 7.1. Vì sao

Mỗi lần làm mới danh mục (nút "Đồng bộ từ sàn", "Lấy sản phẩm mới từ sàn", lượt đêm) hệ thống kéo lại TOÀN BỘ danh mục và UPDATE mọi dòng dù
không đổi (cột `lastSyncedAt` luôn bị ghi). Số thật 03/11: Hy Korea Official (Shopee) `38889 SP sàn, +0 mới, 38889 cập nhật`, khoảng 19 phút,
không thêm được mã nào. Anh: "Lúc khách liên kết shop thì đã kéo sản phẩm và đơn hàng về rồi. Nếu như mỗi lần kéo lại phải kéo lại hết thì đúng
là quá gãy thật."

### 7.2. Tài liệu chính thức từng sàn (đọc 05/11/2026) — đã kiểm gì, chưa kiểm gì

| Sàn | API | Đọc tăng dần | Nguồn | Chưa biết |
|---|---|---|---|---|
| TikTok | `POST /product/202309/products/search` | **Có.** Body `update_time_ge` / `update_time_le` (giây; bỏ `le` thì sàn lấy tới hiện tại). `status` mặc định `ALL`, danh sách trạng thái có `DELETED` → sản phẩm bị xóa vẫn hiện trong kết quả kèm trạng thái. Kết quả lọc quá 10.000 sản phẩm → lỗi `12052180`. Mỗi sản phẩm trả `update_time`. | Đọc trực tiếp trang partner.tiktokshop.com (Search Products) | Bán hàng làm đổi tồn có làm đổi `update_time` không; sàn có thật sự tôn trọng `update_time_ge` không (với ĐƠN từng nghi sàn bỏ qua, mục 4.4) |
| Lazada | `GET /products/get` | **Có.** `update_after` / `update_before` (ISO 8601, "updated after or on"). `filter` nhận `all, live, inactive, deleted, pending, rejected, sold-out`. `offset` tối đa 10.000 (tài liệu ghi Deprecated, khuyên cuộn theo ngày), `limit` tối đa 50. Response mẫu có `updated_time` (mili-giây). | Đọc trực tiếp trang open.lazada.com (GetProducts) | `filter=all` có gồm sản phẩm đã xóa không; đổi tồn / đổi giá có làm đổi `updated_time` không |
| Shopee | `v2.product.get_item_list` | **Không đọc được tài liệu.** Trang open.shopee.com không mở được trong lượt này (công cụ tải trang bị chặn tên miền, quyền đọc trang trong trình duyệt bị từ chối vì không có người bấm cho phép). Nguồn bên thứ ba nói `update_time_from/to` giới hạn 15 ngày nhưng đó là bản v1 → **không dùng**. | — | Giới hạn cửa sổ của `update_time_from/to`; đổi tồn / đổi giá có làm đổi `update_time` của sản phẩm không |

**Không thử được trên gian của anh:** DB dev trên máy không có token của ANO Official Store / ANO Official (token chỉ ở DB prod). Đã viết sẵn script chỉ đọc
`backend/scripts/catalog-incremental-probe.ts` để chạy trên Render shell worker (mục 7.7).

Vì Shopee chưa đọc được tài liệu, lượt tăng dần của Shopee **không dùng tham số lọc của sàn**: `get_item_list` vẫn đọc đủ danh sách id (100 sản phẩm
một lệnh, mã hiện tại đã khai `update_time` + `item_status` từng sản phẩm trong response), chỉ gọi chi tiết (`get_item_base_info` + `get_model_list`,
phần tốn gần hết thời gian) cho sản phẩm: sàn báo đổi từ mốc; chưa có dòng nào trong DB (trừ sản phẩm đã xóa / bị khóa); trạng thái ở danh sách lệch
trạng thái đang lưu; hoặc sàn không trả `update_time` (không biết thì coi như đổi → khi đó lượt tăng dần tự thành đọc chi tiết toàn bộ, không sai dữ liệu).

### 7.3. Thiết kế

- **Chỉ ghi dòng có khác biệt** (`diffChannelProductRow`, cả lượt toàn bộ lẫn tăng dần): dòng sàn trả giống hệt dòng đang lưu → không có lệnh UPDATE.
  Hệ quả: `ChannelProduct.lastSyncedAt` nay là "lần cuối dòng ĐỔI theo sàn"; "lần cuối kéo" là `Channel.lastProductSyncAt`. Hai chỗ đang xếp theo
  `lastSyncedAt` để ưu tiên dòng còn trên sàn (`services/review-auto-reply.ts` chọn 30 sản phẩm Lazada, `routes/operations.ts` tra sản phẩm cho chat)
  được thêm `status asc` lên trước để dòng đã gỡ không chen lên. `marketplace/stock-refresh.ts` (đối soát tồn) cũng chỉ ghi dòng có số tồn / địa điểm kho khác.
- **Hai kiểu lượt** — luật thuần ở `marketplace/catalog-sync-plan.ts`:
  - Gian mới nối / chưa có mốc → kéo TOÀN BỘ.
  - Có mốc → TĂNG DẦN: adapter chỉ trả sản phẩm sàn báo đổi từ `mốc − 60 phút`. 60 phút chồng lấn là **số tự chọn** (gấp đôi 30 phút của mốc nước đơn, vì
    chưa đo độ trễ chỉ mục tìm sản phẩm của sàn; lệch đồng hồ cũng nằm trong đây).
  - Mốc = giờ BẮT ĐẦU của lượt đọc đủ gần nhất, **chỉ tiến khi lượt đọc đủ** (`nextCatalogMarks`). Lượt bị cắt (chốt chặn phân trang, sàn chậm) hoặc lỗi:
    mốc đứng yên, lượt sau đọc lại từ mốc cũ.
  - Lượt TOÀN BỘ thưa: 7 ngày + rải 0–2 ngày theo id gian (**số tự chọn**, chưa có số đo tần suất khách gỡ sản phẩm; chỉnh bằng `PRODUCT_FULL_SYNC_DAYS`),
    chạy ở lượt ĐÊM. Nút bấm của khách luôn tăng dần cho nhanh, trừ khi đã quá 2 nhịp không có lượt toàn bộ nào.
- **BẤT BIẾN:** lượt tăng dần TUYỆT ĐỐI không đánh DELISTED và không tự "Ngừng bán" SKU kho theo VẮNG MẶT — vắng mặt ở lượt tăng dần chỉ có nghĩa là
  "không đổi". Chỉ lượt toàn bộ đọc đủ mới gỡ. Hai lớp chắn: lượt được XIN tăng dần thì không gỡ kể cả khi adapter quên gắn cờ `incremental`; adapter gắn cờ
  thì không gỡ kể cả khi lượt được xin toàn bộ. (Dòng sàn TRẢ VỀ kèm trạng thái ẩn / xóa vẫn được ghi DELISTED ngay — đó là sàn nói, không phải suy từ vắng mặt.)
- **Khóa SKU ở lượt tăng dần** (mã trùng giữa các sản phẩm chỉ lượt toàn bộ mới thấy đủ): dòng đang mang khóa có đuôi của cùng mã thì giữ khóa
  (`keepsSuffixedKey`); khóa đang thuộc sản phẩm khác không nằm trong lượt thì KHÔNG chiếm dòng đó, tạo dòng mới mang khóa có đuôi id lá; phân loại bị xóa rồi
  tạo lại cùng mã trong chính sản phẩm vừa đọc thì dùng lại dòng cũ (giữ liên kết kho + giá vốn) như lượt toàn bộ. Lượt toàn bộ kế chuẩn hóa lại khóa.
- **Lượt tăng dần chỉ nạp dòng liên quan** (theo `externalId` / khóa của danh sách vừa kéo, lô 2.000), không nạp cả gian; quá 5.000 dòng đổi thì nạp cả gian một lần.
- **Giữ nguyên:** gian mới nối kéo toàn bộ lần đầu; tự điền giá vốn cho SKU mới; bù ảnh + phân loại TikTok (`enrichMissing`, `DETAIL_PER_RUN`);
  thử lại khi sàn bận (`withTransientRetry`, `SkipBudget`); `MAX_PARALLEL = 3`; vá dòng đơn giá vốn 0 sau mỗi lượt.
- **TikTok vượt 10.000 sản phẩm đổi** (`12052180`): adapter lùi về kéo toàn bộ ngay trong lượt (vẫn không gỡ theo vắng mặt vì lượt được xin tăng dần).
- **Đổi DB:** 2 cột NULL trên `Channel` — `productSyncWatermark`, `productFullSyncAt` (migration `20261105200000_channel_product_sync_watermark`,
  `ADD COLUMN IF NOT EXISTS`). Đã áp lên DB dev trên máy; **chưa áp prod** (Render tự áp khi deploy).

### 7.4. Mở dần — mặc định CHẠY BÓNG

Chưa đọc được tài liệu Shopee và chưa thử được gian thật nên mặc định KHÔNG bật tăng dần (khẩu vị 18/10: mã mới chạy bóng theo cờ gian, so khớp rồi mới mở):

| Biến môi trường (worker) | Ý nghĩa |
|---|---|
| `PRODUCT_SYNC_INCREMENTAL` bỏ trống hoặc `shadow` | **Mặc định.** Vẫn kéo toàn bộ như cũ (số lệnh gọi sàn không đổi), nhưng chỉ ghi dòng khác biệt, và ĐO: dòng nào đổi mà lượt tăng dần sẽ không thấy |
| `PRODUCT_SYNC_INCREMENTAL=on` | Chạy tăng dần thật cho mọi gian có mốc; lượt toàn bộ 7–9 ngày vẫn đo đối chiếu |
| `PRODUCT_SYNC_INCREMENTAL=off` | Kéo toàn bộ, không đo |
| `PRODUCT_SYNC_INCREMENTAL_CHANNELS=id1,id2` | Riêng các gian này chạy tăng dần thật (thử trên ANO trước) |
| `PRODUCT_FULL_SYNC_DAYS` | Nhịp kéo toàn bộ, mặc định 7 |

Dòng log để đọc (worker): `[product-sync] ĐỐI CHIẾU TĂNG DẦN gian … lượt toàn bộ thấy N dòng đổi — X trong cửa sổ, Y NGOÀI cửa sổ (mới, tồn, giá, trạng thái, khác)`.
Y = thứ lượt tăng dần sẽ sót tới lượt toàn bộ kế. Dòng kết quả mỗi lượt: `[Catalog-sync] "…" …, tăng dần từ <mốc>` hoặc `toàn bộ (<lý do>)`, kèm
`N không đổi`, `N lệnh gọi sàn`, `N giây`. Shopee tăng dần in thêm `đọc chi tiết N (sàn báo đổi, chưa có trong DB, lệch trạng thái, sàn không trả update_time)`.

**Đề xuất thứ tự:** push → đợi 1–2 đêm đọc dòng ĐỐI CHIẾU của vài gian từng sàn → Y gần 0 thì bật cho gian ANO bằng `…_CHANNELS` → rồi `on` toàn bộ.
Nếu Y lớn ở cột "tồn" (sàn không đổi thời điểm cập nhật khi bán hàng): giữ bóng cho sàn đó hoặc rút nhịp toàn bộ; số tồn sàn (`channelStock`) của SKU
chưa nối sẽ cũ tới 7–9 ngày nếu vẫn bật.

### 7.5. Số đo (DB dev Postgres trên máy, sàn giả — CHƯA phải prod Supabase, CHƯA phải sàn thật)

| Ca (60.000 dòng, 12.000 sản phẩm × 5 phân loại) | Trước | Sau |
|---|---|---|
| Kéo toàn bộ, sàn không đổi gì — lệnh ghi | 60.000 lệnh UPDATE (ước 51 giây, từ 2.000 lệnh đo được 1,7 giây) | **0 lệnh ghi**, 1,0 giây (1 lệnh đọc cả gian), RSS tiến trình test 145 → 317 MB |
| Tăng dần, 0 dòng đổi | không có | 6 ms, 0 lệnh đọc dòng, 0 lệnh ghi |
| Tăng dần, 60 dòng đổi | không có | 77 ms, 60 lệnh ghi |

Số lệnh gọi sàn (tính từ mã, chưa đo thật): Shopee toàn bộ = ⌈sản phẩm/100⌉ + ⌈sản phẩm/50⌉ + số sản phẩm có phân loại; Shopee tăng dần = ⌈sản phẩm/100⌉ +
chi tiết của riêng sản phẩm đổi. TikTok / Lazada tăng dần = ⌈sản phẩm đổi/100⌉ / ⌈sản phẩm đổi/50⌉ (tối thiểu 1 lệnh). Với Hy Korea Official chưa biết số sản
phẩm cha nên chưa quy ra số lệnh cụ thể; thời gian 19 phút → bao lâu phải đo sau khi bật.

### 7.6. Đã kiểm / chưa kiểm

- **Đã kiểm (máy em, 05/11):** `npx tsc --noEmit -p .` sạch; vitest `src/marketplace src/workers src/services src/lib src/routes` + test adapter TikTok: 97 tệp, 837 qua, 5 bỏ qua.
  Test mới: `catalog-sync-plan.test.ts` (kế hoạch, mốc, cờ, nhịp), `adapters-incremental.test.ts` (3 adapter với sàn giả: tham số gửi đi, chọn sản phẩm Shopee,
  TikTok vượt 10.000), `product-sync-incremental-db.test.ts` (DB dev: không đổi → 0 lệnh ghi so bằng `xmin` từng dòng; chỉ dòng khác được ghi; tăng dần không gỡ nhầm
  kể cả khi adapter quên cờ; lượt cắt / lỗi không tiến mốc; sản phẩm đổi giữa lượt và sàn ghi giờ sớm 30 phút vẫn bắt được; 12 vòng đổi ngẫu nhiên tăng dần ra đúng
  dữ liệu của toàn bộ; trùng mã giữa hai sản phẩm; chạy bóng; đo 60.000 dòng bằng `PRODUCT_SYNC_LOAD_ROWS=60000`), `stock-refresh-db.test.ts`.
- **CHƯA kiểm:** bất kỳ lệnh gọi sàn thật nào (kể cả `update_time_ge` TikTok, `update_after` Lazada, `update_time` trong `get_item_list` Shopee); đối chiếu tăng dần ↔
  toàn bộ trên gian ANO (không có token ở máy); thời gian trên Supabase; tải khi 3 gian lớn cùng kéo; RAM worker thật khi nạp 38.889 dòng.

### 7.7. Script đo trên gian thật (chỉ đọc)

```
npx tsx scripts/catalog-incremental-probe.ts "ANO Official Store" 24
```

Chạy trên Render shell worker. Gọi adapter hai lần (toàn bộ, rồi tăng dần từ 24 giờ trước), in số dòng / số lệnh gọi sàn / thời gian từng lượt, sàn có trả thời điểm
cập nhật không, và số dòng lượt toàn bộ thấy khác DB mà lượt tăng dần không trả về (theo tồn / giá / trạng thái). Không ghi bảng nghiệp vụ, không gọi lệnh ghi sàn
(chỉ làm mới token nếu hết hạn như mọi probe khác).

### 7.8. Rủi ro còn lại và việc chưa làm

1. **Phân loại bị xóa khỏi một sản phẩm còn bán** nay chỉ được gỡ ở lượt toàn bộ (trễ tới 7–9 ngày khi bật `on`, thay vì 1 ngày). Trong lúc đó dòng vẫn ACTIVE, lệnh
   đẩy tồn cho phân loại đó sẽ lỗi phía sàn. Có thể gỡ sớm hơn mà vẫn an toàn (sản phẩm cha vừa đọc đủ thì phân loại vắng mặt của CHÍNH nó là đã xóa) nhưng việc đó
   trái câu bất biến anh giao nên chưa làm — cần anh chốt.
2. **Tồn sàn cũ** nếu sàn không đổi thời điểm cập nhật khi bán hàng (xem 7.4). Đối soát tồn của gian đã bật đồng bộ không bị ảnh hưởng (đọc riêng theo SKU đã nối).
3. Chạy bóng không giảm lệnh gọi sàn — Hy Korea vẫn 19 phút mỗi lượt cho tới khi bật `on`.
4. Kéo lần đầu gian lớn vẫn tạo từng dòng một (38.889 lệnh INSERT), chưa gộp lô.
5. `autoFillCostForNewSkus` vẫn nạp cả danh mục của chủ shop mỗi khi có SKU mới.
6. TikTok kéo toàn bộ với gian trên 10.000 sản phẩm: chưa biết sàn có trả `12052180` cả khi không lọc hay không.
7. Đường lui: `PRODUCT_SYNC_INCREMENTAL=off` (hết tăng dần, vẫn chỉ ghi dòng khác); bỏ hẳn = revert commit (2 cột thừa vô hại).

### 7.9. Đọc log prod sau đêm chạy bóng đầu tiên (06/11/2026 sáng, chỉ đọc)

Nguồn: Render `hubsell-worker-sg` trang Logs 24 giờ (từ khóa `Catalog-sync`, `NGOÀI cửa sổ`, `chạy bóng`) + 2 câu SELECT trên Supabase.

- **Chưa đủ số để quyết bật.** Trong 24 giờ chỉ có MỘT dòng `ĐỐI CHIẾU TĂNG DẦN` (GUMAX thời trang Nam Nữ, TikTok, 04:37 06/11). Các gian khác đêm qua mới chạy lượt toàn bộ đầu tiên sau deploy (`gian chưa có mốc`) nên chưa có gì để so; dòng đối chiếu của chúng bắt đầu từ lượt toàn bộ kế. Không có lượt `tăng dần` nào, không lượt nào `CHƯA đủ`.
- **GUMAX:** 5.385 SP sàn, 2.493 dòng đổi, 0 trong cửa sổ, **2.493 NGOÀI cửa sổ** (tồn 47, khác 2.465, mới / giá / trạng thái 0), 102 lệnh gọi sàn, 61 giây. Tức nếu đã bật thật thì lượt tăng dần không thấy dòng nào trong số này.
- **Vì sao "khác" nhiều thế (SELECT trên prod):** 2.493 dòng đó thuộc 69 sản phẩm cha (≤ `DETAIL_PER_RUN` = 100) và 100 % có `imageUrl` mang chuỗi tham số (`dr`, `from`, `idc`, `ps`, `shcp`, `shp`, `t`). Cả gian: 5.535 dòng, 1.285 URL ảnh khác nhau trên 1.198 đường dẫn ảnh → 87 đường dẫn đang lưu ≥ 2 biến thể chỉ khác tham số. Kết luận: sàn trả cùng một ảnh với tham số đổi theo lần gọi, phép so `imageUrl` nguyên chuỗi coi là "khác" và ghi lại mọi SKU của các sản phẩm vừa được đọc chi tiết. CHƯA bắt được hai lần gọi liên tiếp cùng một sản phẩm để so trực tiếp; chưa biết tham số cũ có hết hạn không.
- **Hệ quả:** (1) "chỉ ghi dòng khác biệt" chưa tiết kiệm được với TikTok — mẫu 31 lượt 04:37–05:06: Shopee 12 gian 40.627 dòng chỉ 265 cập nhật (0,65 %), TikTok 18 gian 17.741 dòng tới 5.696 cập nhật (32 %); (2) số `NGOÀI cửa sổ` của TikTok đang lẫn nhiễu ảnh nên không dùng để quyết bật được; 47 dòng lệch tồn mới là phần đáng xem.
- **Đề xuất (chưa làm, chờ anh):** so ảnh theo đường dẫn bỏ phần tham số (sau dấu `?`) trong `diffChannelProductRow`, có test; rồi đọc lại đối chiếu 1–2 đêm. Trước khi sửa cần biết URL cũ có hết hạn không (mở thử một URL lưu từ tháng 10).
- **Lỗi lặp không do lát 3.9:** Lazada "Vodka Store" `ServiceTimeout` mỗi 30 phút, có từ 09:09 05/11 (trước deploy 23:00), 49 lần trong 50 dòng Lazada gần nhất; TikTok "TORANO MENSWEAR" `36009005 Invalid credentials` (khách hủy ủy quyền 05/11 14:16) vẫn bị thử lại mỗi 30 phút.

## 8. Sự cố 25/11/2026 — trang Giá vốn bị rào RSS khóa cho mọi shop + web OOM 2 lần (lớp 1 + 2 đã làm, mục 8.3)

Anh Trung 25/11 trưa: khách mới "kéo sản phẩm về nhập giá vốn nhưng không được" → "anh cần một phương án để không bị lỗi".

### 8.1. Số đo prod (chỉ đọc)

- Web OOM 12:11 + 12:56. Máy `f9vkj` boot 12:56:38 RSS 173 MB → 12:58 391 MB → 13:01:28 **461 MB** lúc chạy 2 lượt
  `GET /api/quang-cao/shopee` cùng lúc (5 s) + `/api/quang-cao/tiktok`; heap đỉnh chỉ 160 MB, ngoài heap 6 MB → ~300 MB nằm ở bộ nhớ
  native (nghi engine Prisma 6 dạng thư viện trong tiến trình — **giả thuyết, chưa đo**). Heap về 78 MB (13:26) nhưng RSS kẹt 468–470 MB.
- Rào `heavyRouteGuard("sku-products")` (mục 6, `lib/request-ledger.ts`) chặn khi RSS > 400 MB → 12:55–13:45 **51/51 lượt bị 503**, kể cả
  gian 31 dòng. Phân trang 3.8 đã chặn được lượt lớn nên rào theo RSS toàn tiến trình nay chỉ còn chặn oan. `MALLOC_ARENA_MAX` đã đặt trên Render.
- Gian Shopee `…yxnvdy` của khách đăng ký 25/11 11:05: 3.946 chiến dịch, 118.380 dòng số/30 ngày, **116.407 dòng (98,3 %) toàn 0**;
  trang nạp 996 chiến dịch (26 ongoing + 2 deleted + 968 ended có số) × ~30 dòng ≈ 30 nghìn dòng mỗi lượt mở, kèm 698 SKU. Gian
  `…wfg4v8` (03/11): 122.444 dòng/30 ngày, 100 % toàn 0, 0 chiến dịch được nạp (lọc 6.12 đang hiệu quả ở gian này).
- Hai lần OOM rơi đúng ngày gian `…yxnvdy` về; **chưa chứng minh** request nào giết máy lúc 12:11 / 12:56 (log máy cũ không còn trong cửa sổ 1 giờ).

### 8.2. Phương án 3 lớp

**Lớp 1 — trang nhẹ không bao giờ chết lây (gỡ lỗi khách đang gặp).** Rào theo CỠ LƯỢT, không theo trạng thái cả tiến trình: sku-products
đếm dòng trước (một `count` đã có sẵn); lượt ≤ `catalogRowLimit()` (gian nhỏ, trang đã phân trang) luôn cho qua; chỉ lượt lớn mới xét
đồng thời + bộ nhớ. Giữ nguyên số 400 cho lượt lớn — không vá ngưỡng. Trang Giá vốn khi bị 503 nói rõ "đang thử lại lần N" thay vì toast lặp.

**Lớp 2 — cắt gốc làm bộ nhớ phình ở trang Quảng cáo.**
- (a) `computeChannelAdsInsights` chỉ nạp dòng số KHÁC 0 (dòng 0 không góp gì vào phép cộng) → gian `…yxnvdy` từ ~30 nghìn dòng còn ~2 nghìn.
  Phải chứng minh kết quả TRÙNG 100 % trước/sau (cửa sổ today/3d/7d/30d, verdict, biểu đồ series, luật "không hiển thị N ngày") trên gian giả
  cùng cỡ ở DB dev + bộ test `ads-insights-*` — đúng luật "đổi tài chính phải mô phỏng quảng cáo".
- (b) Gộp lượt trùng: cùng gian + cùng khoảng ngày đang tính thì lượt sau chờ chung kết quả (single-flight), không tính lại — log 13:01
  có 2 lượt `/api/quang-cao/shopee` cùng lúc.
- (c) Đo trước/sau RSS một lượt mở trang trên gian giả (mốc 6.12: +72 MB sau sửa 03/11).

**Lớp 3 — đo để biết đã hết.** Log `[ads-load] gian · chiến dịch · dòng · ms · RSS trước/sau` khi > 5.000 dòng. Tiêu chí đóng: 7 ngày
không OOM web, 0 dòng `[Rào] … từ chối` cho lượt nhỏ.

**Để sau / không làm:** không ghi dòng số 0 ở worker (98 % bảng là số 0 — đỡ cả Disk IO + băng thông, nhưng đụng luồng kéo, làm riêng);
⛔ không nâng máy; ⛔ không chỉ nâng số 400.

**Gỡ tạm trong lúc chờ code:** Restart web trên Render đưa RSS về ~170 MB, nhưng khả năng cao kẹt lại nếu gian lớn mở trang Quảng cáo.

### 8.3. ĐÃ LÀM lớp 1 + 2 (25/11/2026 chiều, anh Trung: "Làm lớp 1 + 2"; "Commit và push")

**Lớp 1 — rào theo cỡ lượt.** `lib/request-ledger.ts` thêm `admitHeavyRequest(label, req, res)` (cùng luật cũ: ≤ 2 lượt nặng,
RSS ≤ `HEAVY_ROUTE_RSS_MB`, đọc env mỗi lượt); `heavyRouteGuard` gọi lại hàm này (apply-search giữ nguyên). `GET /api/finance/sku-products`
bỏ middleware, chỉ gọi rào sau `count` khi `totalRows > catalogRowLimit()` (gian lớn). Gian ≤ 5.000 dòng không bao giờ bị 503. Trang Giá vốn:
toast bận dùng `id` cố định (không chồng) + "Trang sẽ tự thử lại."

**Lớp 2a — chỉ nạp dòng số khác 0.** `computeChannelAdsInsights` (`integrations/shopee/ads-insights.ts`): `dailyPerf` lọc `NONZERO_PERF`
(9 cột số). Ba chỗ còn phụ thuộc dòng toàn 0 lấy bằng truy vấn gộp ở DB, không nạp từng dòng:
- mốc tự kiểm Lát 4 "ngày đầu có dòng" → `groupBy adsCampaignId _min(date)` trong [mốc nạp ∩ 30 ngày, hôm qua];
- ngày biểu đồ → `groupBy date` → trường mới `perfDays`; `routes/ads.ts` bù điểm 0 cho ngày chỉ có dòng 0;
- `stepProfitCheck` đếm NGÀY → chiến dịch vừa hạ mục tiêu (`needsAllPerfDays`) nạp đủ mọi dòng.
Đường lui: env `ADS_LOAD_ZERO_PERF_ROWS=1` (nạp như cũ). Ghi chú trên `ChannelAdsInsights.items`: đừng đếm ngày từ `row.dailyPerf`.

**Lớp 2b — gộp lượt trùng.** `computeChannelAdsInsights` giữ Map lượt ĐANG chạy theo (gian, mốc nạp, nguồn biên, ngày VN, chế độ nạp);
lượt thứ hai cùng khóa nhận chung Promise, xong là xóa — không thành bộ đệm. Đã rà: không người gọi nào sửa kết quả.

**Đã kiểm:**
- `ads-insights-nonzero-load-db.test.ts` 4/4: đường cũ vs mới trên gian giả (ngày 0 xen kẽ, chiến dịch hạ nấc, đã kết thúc có số, toàn 0,
  không SP, số cũ 60 ngày) → kết quả TRÙNG (cửa sổ, verdict, hòa vốn, tự kiểm, deliveryCheck, perfDays) ở 30 và 60 ngày; gộp lượt trùng.
  Thử làm hỏng `perfDays` / mốc ngày đầu → test đỏ (test bắt được).
- `sku-products-guard-db.test.ts` 3/3 qua app thật: gian nhỏ + RSS vượt trần → 200; gian lớn + RSS vượt → 503; gian lớn còn chỗ → 200.
  Chạy trên mã cũ → đỏ đúng ca gian nhỏ (tái hiện lỗi prod).
- Đo trên DB dev, gian giả cỡ `…yxnvdy` (996 chiến dịch × 30 ngày, 1.992 dòng khác 0, 698 SKU), mỗi chế độ 2 lần, tiến trình riêng:
  cũ 29.880 dòng, **RSS +123 MB**, heap +58 MB, ~2,5 s; mới 1.992 dòng, **RSS +21–23 MB**, heap +16–17 MB, ~2,0–2,2 s.
- tsc backend + frontend sạch; bộ `ads|request-ledger|scorecard|sku-products-guard|finance` 542 đạt, 7 đỏ = test sổ cái đỏ SẴN trên mã gốc
  (đã đối chứng `git stash`: ads-margin-sql 2, ads-rows-ledger 2, finance-views-ledger 3).
- CHƯA soi màn local (tài khoản thử dev hết hạn gói, trang bị khóa gói).

**Sau khi lên prod cần đo:** log web không còn `[Rào] sku-products` cho gian nhỏ; `[Bộ nhớ]` khi gian `…yxnvdy` mở trang Quảng cáo;
OOM web 7 ngày (lớp 3, chưa làm).

### 8.4. Lên prod `9d9706e1` (25/11/2026 14:23–14:24)

- Push 14:21; worker Deploy live 14:23, web `/health` = `9d9706e1` lúc 14:24, máy web mới `rqp9v` boot 14:23:35 RSS 174 MB.
- Log: máy cũ `f9vkj` còn `[Rào] sku-products: từ chối` tới 14:23:30 (RSS 448 MB). Máy mới 14:24:00 + 14:24:01: một shop 2.877 dòng tải
  thành công (757 ms rồi 224 ms, RSS 247 MB) — chính shop đang bị từ chối liên tục trước đó.
- CHƯA đo: RSS lúc gian `…yxnvdy` mở trang Quảng cáo trên prod; chưa kiểm bundle Vercel có câu toast mới; lớp 3 (7 ngày không OOM) chưa làm.
- 14:32 SQL chỉ đọc: khách TikTok đăng ký 13:17 (user `cmwvqetk4024clr3autw0p00o`) từ 0/31 dòng có giá vốn (13:30) lên **24/31** — khách đã nhập được sau bản sửa.

### 8.5. Rà mã `9d9706e1` theo quy mô lớn + đo log prod (25/11/2026 20:30, lượt lịch tự động — chỉ đọc, KHÔNG sửa / commit)

**Kết luận ngắn:** mã của `9d9706e1` không tạo rủi ro mới cho mô hình lớn (không vòng for gọi DB, Map gộp lượt có giới hạn tự nhiên).
NHƯNG lớp 2 **chưa đủ** để web hết đầy RAM: máy mới vẫn lên ~455 MB trong 30 phút, **OOM 1 lần lúc 18:24**, 20:24 RSS lại 474 MB. Nghi
phạm kế tiếp đã có số: `GET /api/quang-cao/shopee/recommendations` (`ads-recommend-data.ts`) vẫn nạp nguyên dòng toàn 0 — ~120 nghìn
dòng/lượt ở 2 gian lớn — và có mặt ở MỌI lần SÁT TRẦN sau deploy.

#### 8.5.1. Rà mã (đã kiểm bằng đọc mã + EXPLAIN prod)

1. **groupBy `adsCampaignId IN (ids)`** (`integrations/shopee/ads-insights.ts:263–281`).
   - Số tham số: ids ≤ số chiến dịch được nạp (trần `MAX_CAMPAIGNS` 5.000) ≪ 32.767 tham số Postgres. Không phải rủi ro mới: chính
     `include: { dailyPerf }` (dòng 226–229) đã gửi cùng danh sách id đó từ trước (Prisma nạp quan hệ bằng `IN`). → **Không cần chia lô.**
   - Kế hoạch (EXPLAIN ANALYZE BUFFERS prod, gian `…yxnvdy`, CA XẤU NHẤT = cả 3.955 chiến dịch, cửa sổ 30 ngày): Index Only Scan trên
     unique `AdsCampaignDailyPerf_adsCampaignId_date_key` → 114.434 dòng, **Heap Fetches 149.087** (bản đồ hiển thị cũ vì worker upsert
     dòng số hằng ngày), ~76 nghìn buffer (hit 70–72 nghìn, đọc đĩa 4,3–6,1 nghìn ≈ 35–48 MB), **0,73–0,89 s**. Lượt thật chỉ đưa ~996 id
     (đã lọc `campaignsWorthLoading`) → ước ~¼ số đó.
   - Tải DB: mỗi lượt mở trang giờ quét cùng một dải chỉ mục **3 lần** (include lọc khác 0 + 2 groupBy) thay vì 1, nhưng KHÔNG gửi
     ~30 nghìn dòng qua mạng nữa. Phần lớn là hit bộ đệm; đọc đĩa thêm cỡ chục MB/lượt ở gian lớn nhất — với Disk IO từng cạn (28/10) thì
     đáng biết, chưa đáng sửa. Nếu sau này cần: gộp 2 groupBy thành 1 câu SQL (`min(date)` + `array_agg(distinct date)`) — CHỈ NÊU.
2. **Map `inFlightInsights`** (`ads-insights.ts:182–203`): xóa trong `.finally()` → chạy cả khi lỗi; tính khóa có ném lỗi thì ném TRƯỚC
   `set` nên không rò. Khóa = (gian, mốc nạp, nguồn biên, ngày VN, chế độ) và chỉ sống khi lượt đang chạy → số mục ≤ số lượt đồng thời,
   không phình. Người gọi (grep đủ 6): `routes/ads.ts:147`, `assistant.ts:787`, `ops-alerts.ts:1142`, `ads-auto-execute.ts:603`,
   `ads-margin-compare.ts:92`, `ads-scorecard-data.ts:23` — đều chỉ đọc `items` / `config` / `shop` (`.filter/.map/.reduce` tạo mảng mới;
   `sort` ở `ads-auto-execute.ts:178` chạy sau `filter`, `ads-scorecard.ts:120` sort mảng riêng) → **không ai sửa kết quả dùng chung.**
   Nhiều tiến trình (web + worker, sau này nhiều máy) thì mỗi tiến trình gộp riêng: đây là tối ưu, không phải khóa đúng-sai, nên không
   vi phạm luật "không mutex RAM".
   - Ghi nhận cũ (KHÔNG thuộc commit này): `ops-alerts.ts:1142` gọi `computeChannelAdsInsights` trong vòng `for` tuần tự qua các gian của
     MỘT chủ shop.
3. **Rào sku-products chỉ cho gian > 5.000 dòng** (`routes/finance.ts:1271–1275`).
   - `totalRows` đếm theo CHỦ SHOP (mọi gian sàn), không theo từng gian.
   - **Số prod sau deploy:** 16:20 một chủ shop **4.871 dòng** tải lúc RSS **451 MB**; 16:51 một chủ shop 3.894 dòng lúc RSS 448 MB — cả
     hai đi qua vì < 5.000 (rào cũ sẽ chặn). Không chết lúc đó, nhưng xác nhận lượt cỡ vừa giờ chạy khi máy đã sát trần.
   - Ước cỡ: 2.877 dòng ứng RSS 247 MB lúc máy mới (nền 174) — số đó lẫn request khác, chỉ ước thô ~+15–25 MB/1.000 dòng → 5.000 dòng
     ~+75–125 MB/lượt (CHƯA đo riêng). 2–3 khách cỡ 4.999 mở cùng lúc khi máy đang ~450 MB là đủ vượt 512.
   - Lỗ cũ (không thuộc commit): `channel=offline` và `channel=all` khi chưa cắt → `product.findMany` sản phẩm kho chưa nối **không
     `take`, không rào** (`finance.ts:1414–1418`) — chủ shop có hàng chục nghìn SP kho nội bộ sẽ nạp hết.
   - **Đề xuất (CHỈ NÊU, anh quyết):** trần ĐỒNG THỜI riêng cho lượt cỡ vừa (ví dụ ≤ 2–3 lượt sku-products > ~1.000 dòng cùng lúc, xếp
     hàng thay vì 503) — không dựa vào RSS (RSS không trả lại sau đỉnh, mục 8.1). Con số 1.000 là mặc định tự chọn, chưa có căn cứ đo.
4. **Chỗ khác đọc `AdsCampaignDailyPerf` vẫn nạp dòng toàn 0 (nghi phạm OOM kế tiếp)** — số dòng đo bằng SQL chỉ đọc 25/11 ~20:40:

   | Chỗ đọc | Phạm vi nạp | Gian lớn nhất (dòng/lượt) | Mức |
   |---|---|---|---|
   | `shopee/ads-recommend-data.ts:89–93` (`/api/quang-cao/shopee/recommendations`, cả `ads-margin-compare`) | MỌI chiến dịch có `itemIds` (KHÔNG lọc `campaignsWorthLoading`) × 30 ngày, 2 cột | `…wfg4v8` **122.444** (0 dòng khác 0); `…yxnvdy` **118.389** (1.988 khác 0); gian kế 12.587 | **CAO** — có mặt ở cả 3 lần SÁT TRẦN sau deploy (14:53, 15:13, 19:01) |
   | `tiktok-ads/breakeven-source.ts:57–70` | mọi chiến dịch TikTok × 60 ngày, 3 cột | 4.643 chiến dịch, 3.229 dòng (TikTok không ghi dòng 0) | thấp |
   | `routes/ads-tiktok.ts:347` | mọi chiến dịch × khoảng xem, đủ cột + autoRule | 4.643 chiến dịch, ≤ 3.243 dòng/90 ngày | thấp–vừa (nạp 4,6 nghìn chiến dịch) |
   | `routes/ads-tiktok.ts:236`, `:674`; `advice-inputs.ts:92`; `auto-run.ts:284` | theo id / chỉ chiến dịch hạ nấc | nhỏ | thấp |
   | `tiktok-ads/advice-alerts.ts:83` | chỉ chiến dịch `ongoing` | nhỏ | thấp |
   | `lazada/ads-spend.ts:100` | mọi dòng của gian × N ngày, 2 cột | Lazada lớn nhất 6 chiến dịch, 0 dòng | thấp |

   Đối chiếu kế hoạch: cùng loại việc với lớp 2a (anh đã chốt 25/11); không thuộc pha nào của đại tu 5e hay KIEN-TRUC. Việc "để sau" ở 8.2
   (không ghi dòng số 0 ở worker) sẽ gỡ tận gốc cho mọi chỗ đọc nhưng đụng luồng kéo.

#### 8.5.2. Số log prod (Claude in Chrome; Render Logs chọn "Last 24 hours" bằng menu — `r=24h` gõ trên URL tự về 1h)

- **Events:** sau deploy 14:23 có **1 lần OOM web: 18:24** (máy `rqp9v`). Trong ngày trước deploy: 12:11, 12:56, **13:45** (lần 13:45 chưa
  ghi ở 8.1).
- **`[Rào]`:** dòng cuối 14:23:30 (máy cũ). **0 dòng từ chối trên máy mới** → lớp 1 đạt.
- **`[Bộ nhớ]` (RSS / heap MB):** máy cũ ổn **228–263 / 87–106** từ 06:15 tới 11:15; nhảy 421→452 lúc 11:38
  (`/api/quang-cao/shopee/assistant-scorecard`, sau khi gian `…yxnvdy` về 11:05). Máy mới: boot 14:23 **174** → 14:53 256 rồi SÁT TRẦN
  **455** (heap 150; đang chạy `/api/orders` 14 s, **`/recommendations`**, finance/analytics, `/api/quang-cao/shopee`) → 15:13 470 (SÁT
  TRẦN, `/recommendations` + `/api/orders` 19 s) → 15:23–18:23 kẹt **390–455, heap 92–107** → **OOM 18:24** (nhịp 18:23 = 455/107; log không
  có request giết máy) → boot 173 → 18:54 248 → 19:01 SÁT TRẦN **459–466** (heap 145–152; `/recommendations`, `/api/orders`,
  `/api/finance/*`, `/api/warehouse/returns`) → 19:24 457 → 19:54 472 → **20:24 474 / heap 87**.
- So mốc trưa (boot 173 → 461 sau 5 phút): nay 174 → 455 sau 30 phút — chậm hơn nhưng **vẫn kẹt ~450–474 và vẫn OOM**; heap về 75–107
  trong khi RSS không xuống → ~350 MB native (giả thuyết engine Prisma, CHƯA đo) vẫn còn.
- **`quang-cao`:** sau deploy không còn cặp 2 lượt `/api/quang-cao/shopee` chạy song song, nhưng log không ghi gian nên **CHƯA chứng minh**
  gian `…yxnvdy` đã mở trang trên máy mới.
- `/api/orders` 14–19 s xuất hiện cùng 2 lần SÁT TRẦN — chưa rà (ngoài phạm vi commit).

#### 8.5.3. Chưa kiểm
- Request nào giết máy 18:24 (không có nhịp log nào giữa 18:23 và lúc chết).
- RSS riêng một lượt `/recommendations` trên gian cỡ `…yxnvdy` (đo dev như 8.3 sẽ biết; theo 8.3 đoán ~+100 MB/lượt — CHƯA đo).
- Lớp 3 (log `[ads-load]`) chưa làm → vẫn không biết gian nào đang mở trang.

#### 8.5.4. Đề xuất để anh chốt (em KHÔNG làm)
1. **Lớp 2c:** áp khuôn 2a cho `ads-recommend-data.ts` — chỉ nạp chiến dịch đáng nạp + chỉ dòng khác 0 (hàm chỉ CỘNG `expense`,
   `broadGmv`, dòng 0 không góp gì), test đối chứng cũ = mới như 8.3. Lợi: ~120 nghìn → ~2 nghìn dòng/lượt ở 2 gian lớn.
2. Lớp 3 log `[ads-load]` (đã có trong phương án 8.2) để lần sau chỉ đúng gian.
3. Trần đồng thời cho lượt sku-products cỡ vừa (8.5.1 mục 3) — xếp hàng, không theo RSS.
⛔ Không nâng máy / gói; không chỉnh số 400 / 5.000.

### 8.6. Anh hỏi "hôm nay web sập mấy lần" (25/11/2026 ~21:50 — chỉ đọc, KHÔNG sửa)

- **Render Events web `hubsell-backend-sg` ngày 25/11:** 4 lần "Ran out of memory (used over 512MB)": **12:11, 12:56, 13:45, 18:24**.
  Mỗi lần máy khởi động lại (khách thấy lỗi / quay vòng vài chục giây). Thêm 2 lần deploy 14:21 và 20:49 (đổi máy, không phải sập).
  Từ 18:24 tới lúc đo chưa OOM thêm. 21:47 `/health` 200 (0,19 s), `app.hubsell.tech` trả 307 về đăng nhập bình thường.
  Ngoài 4 lần chết, khoảng 12:55→14:23 trang Giá vốn bị rào trả 503 liên tục (8.1) — khách cũng thấy như "sập".
- **Máy mới sau deploy 20:51 (`g7qdc`), log `[Bộ nhớ]`:** boot 20:50:59 RSS **174** → 20:59:59 **413** (81 %; đang chạy
  `POST /api/finance/cash-flow/refresh` 16 s + 1 s, `GET /api/orders` 6 s) → 21:09:04 **SÁT TRẦN 476** (93 %, heap 150; `GET /api/orders`
  11 s, `GET /api/quang-cao/shopee`) → 21:20:59 mốc nền **437 / heap 74**. Tức 30 phút sau boot đã kẹt sát trần như các máy trước → nhiều
  khả năng OOM lần 5 trong đêm nếu tải lên.
- **Điểm mới so với 8.5:** trong 1 giờ này **không có `/recommendations`** trong danh sách "đang chạy" (tìm log `recommendations` = 0 dòng)
  mà RSS vẫn lên 413 sau 9 phút. Vậy lớp 2c (8.5.4 mục 1) có thể đúng cho gian lớn nhưng **không đủ giải thích một mình**. Có mặt ở MỌI
  lần SÁT TRẦN đã ghi (14:53, 15:13, 19:01, 21:09): `GET /api/orders` chạy 6–19 s — chưa rà.
- **Ý em (chưa làm, chờ anh):** đo trước rồi mới vá — thêm 1 dòng log cho request có RSS tăng > ~20 MB hoặc chạy > 5 s (route + gian + RSS
  trước/sau). Cùng dụng cụ này trả lời luôn câu còn treo ở sự cố P2028 19/11 (request nào chiếm bể kết nối). Có 1 ngày số thì chọn sửa
  `/api/orders`, lớp 2c, hay cash-flow/refresh theo đúng thủ phạm. ⛔ Không nâng máy / gói; không chỉnh số rào.

### 8.7. Dụng cụ đo `[Đo request]` (25/11/2026 ~22:00 — anh "Ừ, thêm log đo")

- **Mã:** `backend/src/lib/request-ledger.ts` — sổ in-flight giờ nhớ RSS lúc vào + đỉnh RSS (memory-watch gọi `sampleInFlightRss` mỗi
  tick 5 s). Khi request đóng, ghi một dòng nếu RSS tăng ≥ `REQUEST_LOG_RSS_MB` (mặc định 20) **hoặc** chạy ≥ `REQUEST_LOG_SLOW_MS`
  (mặc định 5.000 ms); `0` = tắt điều kiện đó. Bỏ luồng SSE chuông. Không đổi hành vi request (bọc `try`).
- **Mẫu dòng:** `[Đo request] RSS+LÂU GET /api/orders 200 11.2s RSS 200→260→230 MB (+60) chủ shop <ownerId> gian <channelId|-> cùng chạy 3`.
  RSS là của cả tiến trình → một dòng "+60" có thể do request chạy song song; đọc theo cụm, đếm route nào lặp lại ở các bước nhảy.
- **Kiểm:** 6 ca test mới (`request-ledger.test.ts`, tổng `src/lib` 610 đạt), `tsc` sạch; chạy app thật trong tiến trình: ngưỡng tắt → 0 dòng,
  ngưỡng 1 ms → ra dòng cho `/health` và `/api/orders?channelId=abc`.
- **Cách đọc trên Render:** Logs → tìm `Đo request` (hoặc `+` theo từng route), chọn "Last 24 hours" bằng menu. Sau ~1 ngày: gom theo route,
  tổng phần RSS tăng + số lần LÂU → chọn sửa đúng thủ phạm (8.6). Cũng dùng để đối chiếu giờ P2028 (sự cố 19/11).
- **Chưa làm:** chưa commit / push (chờ anh); chưa có số prod.
- **Rà theo quy mô lớn (anh hỏi "đang vá lỗi à? có tuân thủ mô hình lớn không?", 25/11 ~22:00):** đây là dụng cụ đo, không đổi hành vi,
  chưa sửa route nào. Rà lại thấy một chỗ chưa đạt: số dòng log tăng theo tải (lúc hệ thống chậm, request ≥ 5 s tăng vọt) → đã thêm trần
  `REQUEST_LOG_MAX_PER_MIN` (mặc định 60 dòng/phút/tiến trình, tự chọn; `0` = không trần). Phần vượt KHÔNG im lặng: hết phút in dòng
  `[Đo request] bỏ qua N dòng … RSS tăng nhiều nhất trong số bỏ: …`. Đọc RSS đổi sang `process.memoryUsage.rss()` (đo máy: 0,3 µs/lần so
  với 0,5 µs — không đáng kể cả hai). Sổ nằm trong RAM từng tiến trình là đúng vì RSS là của từng tiến trình; nhiều instance thì mỗi máy
  tự ghi (Render gắn mã máy đầu dòng); không phải khóa / tiền nên không vướng luật "mutex ở DB". Test `src/lib` 611 đạt, tsc sạch.
- **✅ LÊN PROD `358bfa5c` 22:06:11 25/11** (`/health`). Đọc Render Logs (tìm `request]` — tìm `Đo request` có chữ Đ thì Render trả rỗng): 33 dòng
  trong vài phút đầu, toàn loại LÂU, RSS 201→210 MB. Điểm đáng chú ý (CHƯA kết luận): 22:06:28 hơn 30 request xong CÙNG MỘT GIÂY sau
  ~9,7 s, kể cả `/api/auth/me` vốn nhẹ, "cùng chạy" 34–42 → cả tiến trình đứng ~10 s ngay sau boot (nghi bể kết nối DB 5 bị chiếm hoặc
  vòng sự kiện bị chặn, khớp kiểu P2028 19/11). Cần thêm số mới nói được.

### 8.8. Anh báo "hiện tại đang rất chậm" (25/11/2026 22:08–22:20 — chỉ đọc, KHÔNG sửa)

- **Không phải RAM lần này — database chờ đĩa.** Supabase hiện bảng "Your project is about to deplete its Disk IO Budget". `pg_stat_activity`
  22:10: 7 câu active, 6 câu chờ `IO/DataFileRead` 10–114 s; 22:13 về 0; 22:19 lại 3 câu (câu danh sách đơn `SELECT Order.id, channelId,
  orderCode, customerName…` = `GET /api/orders` chờ 95 s và 35 s). Không có dựng chỉ mục / autovacuum nào đang chạy lúc đo
  (`pg_stat_progress_*` rỗng). Trang trạng thái Supabase: Postgres + pooler ap-southeast-1 bình thường → không phải sự cố của Supabase.
- **Đo 45 s `pg_stat_statements` (chênh hai lần):** cả DB chỉ đọc được ~170 MB (~3,8 MB/s) → đang bị bóp về mức nền; đọc nhiều nhất:
  `WITH selling AS (… OrderItem JOIN Order …)` 92 MB / 5 lượt / 54 s. Tỷ lệ trúng bộ đệm 87,8 %; bảng Order 1.158 MB (kèm chỉ mục) so với
  `shared_buffers` 512 MB.
- **Phía web (`[Đo request]`, bản 358bfa5c):** 22:08 có 45 dòng, mọi route chạm DB đều 20–60 s kể cả `/api/auth/me`, `/api/subscription/me`
  (tối đa 61,9 s; 65 request cùng chạy); RSS chỉ ~220 MB. Bể kết nối web = 5 → P2028 (webhook Shopee / TikTok "Không ghi được vào hàng đợi
  bền") + P2024 "Timed out fetching a new connection … timeout 30, connection limit 5". 22:17–22:18 vẫn tối đa 25 s, RSS 415–467.
- **Web TỰ THOÁT 2 lần: 22:07:15 và 22:11:30** (Events "Exited with status 1", không phải OOM). Dấu vết: `P2024` ở
  `prisma.channel.count()` trong `requireChannel` (`middleware/auth.ts`) — middleware `async` không có `try/catch`, Express 4 không đỡ →
  unhandled rejection → Node thoát. Lỗi có sẵn, không do 358bfa5c; nhưng lượt deploy 358bfa5c 22:05 (và eade3a6c 21:52) rơi đúng lúc DB
  nghẽn, mỗi lần khởi động lại là thêm một đợt tải nguội.
- **Lỗi thứ hai cùng chỗ:** `requireAuth` bắt MỌI lỗi thành 401 "Phiên đăng nhập không hợp lệ" → DB quá tải thì khách bị coi như hết phiên
  (nghi bị đẩy ra trang đăng nhập — CHƯA kiểm phía frontend).
- **Vì sao cạn Disk IO (chưa chứng minh, chuỗi hợp lý nhất):** tối nay có 3 lượt `CREATE INDEX CONCURRENTLY` trên Order (mỗi lượt quét
  bảng 641 MB hai lần; lượt thứ 3 hỏng, `Order_returnTrackingCode_idx` đang `indisvalid = false`) + EXPLAIN ANALYZE lượt 20:30 + 4 lần
  web khởi động lại từ 20:49 (2 deploy + 2 lần tự thoát) → bộ đệm bị đẩy, hạn mức bùng nổ cạn → mọi câu đọc đĩa xếp hàng. Phiên Video
  đóng hàng ghi độc lập "21:47–22:10 database prod nghẽn" (PROGRESS khuya 8).
- **Đề xuất (chờ anh):** (1) sửa `requireChannel` + `requireAuth`: lỗi DB → 503, không làm sập tiến trình / không đá phiên — sửa gốc một
  lỗi thật, nhỏ, có test; (2) KHÔNG dựng / REINDEX chỉ mục, không deploy thêm ngoài (1) cho tới khi hạn mức IO hồi; lượt REINDEX 03:00
  của phiên Video nên lùi; (3) sau đó EXPLAIN câu `/api/orders` của đúng chủ shop trong dòng `[Đo request]` — nghi phạm chung của cả RSS
  lẫn đĩa. ⛔ Không nâng gói / compute.

### 8.9. Vì sao chậm — gốc là ĐỌC ĐĨA vượt mức nền (25/11/2026 22:20–22:45, chỉ đọc; anh: "sửa xong cũng đâu giải quyết được chậm")

Anh đúng: sửa 2 middleware (8.8) chỉ chặn web tự thoát, không làm nhanh lên. Số đo gốc:

- **Máy DB:** Supabase compute 2,21 GB RAM (`shared_buffers` 512 MB), có dùng swap, "Memory commitment" đang WARNING; mức nền đĩa 22 MB/s,
  trần bùng nổ 3.000 IOPS. Database 7,06 GB: Order 1.159 MB, OrderItem 1.064 MB, webhook_events 702 MB, mỗi mảnh sổ cái ~260–320 MB.
- **Biểu đồ Read IOPS (Supabase Observability → Database):** 18–23/11 chỉ 200–400. Bướu 1: 24/11 ~18:00 → ~24:00 (~1.400). Bướu 2: 25/11
  **13:29** nhảy lên ~1.500 (đỉnh 2.500–3.000), tụt 15:54–16:11, lên lại 16:15 và giữ tới tối. **Từ ~21:42 đường phẳng lì ~950–1.000 =
  hạn mức bùng nổ cạn, bị bóp về mức nền** trong khi nhu cầu ~1.500 → mọi câu xếp hàng (khớp giờ nghẽn 21:47 của phiên Video và 8.8).
  22:34–22:36 web vẫn 6–25 s mọi route. Sẽ tự hồi khi nhu cầu xuống dưới mức nền (đêm 24/11 xuống lúc ~nửa đêm).
- **Không phải một câu "tội đồ".** `pg_stat_statements` cộng dồn từ 12/10 10:00, xếp theo đọc đĩa:
  | Đọc đĩa | Lượt | TB | Câu | Chỗ |
  |---|---|---|---|---|
  | 1.529 GB | 63.505 | 219 ms | pg-boss thống kê hàng đợi (quét bảng job 112 nghìn dòng, ~66 MB/lượt lúc đo, mỗi phút) | pg-boss |
  | 1.327 GB | 12.474 | 1.180 ms | `WITH lines AS MATERIALIZED (… Order ⋈ OrderItem … costPriceAtSale = …)` ≈ 106 MB/lượt | `lib/cost-price.ts` |
  | 747 GB | 62.801 | 948 ms | `WITH selling AS (… OrderItem ⋈ Order ⋈ Channel …)` mỗi phút | `services/ops-alerts.ts` |
  | 730 + 727 GB | 63.517 ×2 | ~70 ms | pg-boss dọn job (2 câu DELETE mỗi phút) | pg-boss |
  | 531 GB | 2.335 | **14.216 ms** | danh sách đơn `SELECT Order.id, channelId, orderCode… WHERE (j0.userId = …)` ≈ 227 MB/lượt | `GET /api/orders` |
  | 514 GB | 2.417 | **10.537 ms** | `SELECT o.id, NOT (c.status …) AS inactive FROM Order o JOIN Channel c WHERE o.stock…` ≈ 213 MB/lượt | quét bù kho (từ 12/11) |
  | 406 GB | 2.470 | 1.110 ms | `COUNT(*) … webhook_events GROUP BY source` | HQ Sức khỏe (nghi) |
- **Diễn giải (CHƯA chứng minh phần "ai bật bướu 13:29"):** dữ liệu nóng đã vượt RAM. 18–23/11 các lượt quét định kỳ còn nằm trong bộ đệm
  nên chỉ 200–400 IOPS; khi có thêm tải đọc lớn (gian mới 118–122 nghìn dòng quảng cáo về 24–25/11, danh sách đơn 227 MB/lượt…) bộ đệm bị
  đẩy, mọi lượt quét định kỳ rơi xuống đĩa cùng lúc → vượt mức nền → cạn hạn mức sau ~8 giờ. 3 lượt dựng chỉ mục + 4 lần web khởi động lại
  tối nay chỉ đẩy nhanh thời điểm cạn, không phải gốc.
- **Nhiễu đã loại:** lượt đo 22:28 thấy `order_ledger_2026_09` bị đọc 284/285 MB trong 40 s = autovacuum 22:29, trùng hợp. Phiên bản công
  thức sổ cái không đổi từ 22/11 (không có lượt tính lại sổ).
- **Mẹo đo:** `pg_statio_*` / `pg_stat_all_tables` bị chụp theo giao dịch → thêm `pg_stat_clear_snapshot()` cạnh `pg_sleep()` mới ra chênh;
  `pg_stat_statements` thì không cần. Câu chạy dở chưa vào `pg_stat_statements` → đọc `pg_stat_activity` song song. Đổi khung giờ biểu đồ
  bằng URL `?its=<ISO>&ite=<ISO>`.
- **Hướng sửa gốc (chờ anh; ⛔ không nâng compute):** giảm số MB mỗi lượt của các câu trên, theo thứ tự lợi / rủi ro: (1) danh sách đơn
  `/api/orders` — EXPLAIN đúng ca 14 s; (2) quét bù kho 213 MB/lượt — chỉ đọc đơn còn giữ hàng (chỉ mục một phần / con trỏ);
  (3) `cost-price` 106 MB/lượt; (4) `ops-alerts` mỗi phút. pg-boss (3 câu, ~3.000 GB) thuộc đại tu hàng đợi 5e — chỉ ghi, không đề xuất sửa
  ở đây. Mỗi câu: EXPLAIN (không ANALYZE lúc đang nghẽn) → sửa → đo lại MB/lượt → mới push; không dựng chỉ mục khi hạn mức IO chưa hồi.

### 8.10. Sửa gốc câu danh sách đơn `GET /api/orders` (25/11/2026 ~23:00 — anh: "Ừ, sửa danh sách đơn"; code LOCAL, chưa commit)

- **Câu nặng (pg_stat_statements từ 12/10):** nhóm "đơn thường" của danh sách — `… FROM "Order" LEFT JOIN "Channel" j0 … WHERE j0."userId" = $1
  AND "cancelRequestedAt" IS NULL AND ("shippingStatus" NOT IN (…) OR …) ORDER BY "createdAt" DESC LIMIT … OFFSET …`: **2.339 lượt, 531 GB,
  232 MB / lượt, TB 14,2 s, lâu nhất 110 s**. Các câu đếm tab cùng route nhẹ hơn nhiều (89.748 lượt, ~1 MB / lượt, TB 113 ms).
- **Gốc (EXPLAIN prod, shop lớn nhất 136.724 đơn):** `Index Scan Backward using "Order_createdAt_idx"` trên CẢ BẢNG (1,15 triệu dòng, mọi
  shop) rồi `Join Filter (j0.id = o.channelId)`. Lọc gian qua quan hệ nên Postgres ước MỌI shop có 3.133 đơn → tưởng đi lùi theo ngày tạo
  toàn bảng sẽ sớm gặp đủ 20 dòng. Shop ít đơn mới / trang sâu phải lội qua đơn của shop khác; shop nhỏ gần như quét hết bảng 652 MB.
- **Sửa (`backend/src/services/order-list.ts`, mới):** lấy id trang bằng MỘT câu — mỗi gian trong phạm vi tự lấy (skip + take) đơn mới nhất
  qua `Order_channelId_createdAt_idx` (`CROSS JOIN LATERAL`), database trộn + cắt trang, web chỉ nhận `take` id rồi nạp chi tiết bằng
  `findMany({ id: { in } })` như cũ. Không cần chỉ mục mới. Thêm luật trùng giây `id DESC` (bản cũ không có → hai trang liền nhau có thể
  lặp / sót đơn trùng giây). Bộ lọc tách thành `parseOrderListFilters` → `orderListWhere` (Prisma, cho các câu đếm + `/stats` + nhóm ghim,
  giữ nguyên) và `orderListFilterSql` (SQL). Đường lui: env `ORDERS_LIST_LEGACY=1`.
- **Đo prod dạng mới (EXPLAIN ANALYZE, shop 4 gian 44.342 đơn, lúc đĩa đang bị bóp):** **62 ms, 129 trang đệm (~1 MB)**.
- **Kiểm:** (1) `order-list-db.test.ts` trên Postgres thật — 23 bộ lọc × 6 phạm vi gian (cả shop, một gian, nhân viên 2 gian, nhân viên
  chưa phân gian, lọc theo sàn, gian shop khác) × 6 vị trí trang = 828 phép so id + thứ tự với đường Prisma cũ, có ca trùng giây; test bắt
  được một lệch thật khi viết: Prisma `contains` KHÔNG thoát `%` `_` → bản SQL giữ y vậy. (2) Chạy app thật trong tiến trình trên DB local,
  2 chủ shop × 9 bộ lọc × 4 trang = 64 trang: tổng / số tab / chuỗi ngày tạo khớp 64/64; id chỉ đổi vị trí ở shop seed có 4.400 đơn cùng
  một giây tạo (luật trùng giây mới). (3) `src/services` + `src/routes` + `src/lib`: 1.119 test đạt; `tsc` sạch.
- **Giới hạn còn lại (chưa làm, có số thì mới làm):** trang sâu vẫn tốn theo `skip` (số gian × (skip + take) dòng chỉ mục, nhưng chỉ trong
  đơn của chính shop); nhóm ghim + các câu đếm tab vẫn quét mọi đơn của shop (bị chặn theo shop, ~1 MB / lượt trung bình) — muốn nhẹ nữa
  cần chỉ mục một phần cho đơn còn mở, KHÔNG dựng khi hạn mức IO chưa hồi. Cùng kiểu bẫy (lọc `channel: { userId }` + `orderBy createdAt` +
  `take`) có thể còn ở route khác — chưa rà; `pg_stat_statements` hiện chỉ ra câu này là lớn nhất.
- **Sau khi lên prod phải đo:** `mb_per_call` + TB của câu cũ không tăng lượt nữa; câu mới (`CROSS JOIN LATERAL … "Order"`) xuất hiện với
  vài MB / lượt; dòng `[Đo request] … GET /api/orders` hết 14–25 s.

### 8.11. Sau khi bản danh sách đơn lên prod + rà các câu còn lại (25/11/2026 22:55–23:12)

- **Lên prod:** commit `ba12a9aa` push 22:55:21. **Render KHÔNG tự deploy** (Auto-Deploy vẫn "On Commit", status.render.com bình thường, 6 phút
  không có sự kiện) → 23:02:04 bấm tay "Manual Deploy → Deploy latest commit" cho web (anh đã bảo push lên prod); `/health` = `ba12a9aa` lúc
  23:03:55. Worker `hubsell-worker-sg` CHƯA kiểm có lên bản này không (bản này chỉ đổi mã web).
- **Đo sau khi lên (23:09:43):** câu mới (3 dạng theo bộ lọc) 15 lượt, **0,00 MB đọc đĩa / lượt, TB 0–4 ms, lâu nhất 38 ms**; câu cũ đứng ở
  2.397 lượt. `pg_stat_activity`: 3 câu đang chạy, **0 câu chờ đĩa**. Dòng `[Đo request]`: 23:03–23:05 còn 19–26 dòng / phút (máy cũ + lúc
  máy mới khởi động); 23:06–23:09 chỉ còn **1 dòng** (17,9 s lúc 23:08). CHƯA kết luận hết chậm: mới vài phút, lại đúng giờ khách thưa dần —
  phải xem lại chiều tối 26/11 (Read IOPS có còn vượt ~1.000 không).
- **⚠️ Đính chính 8.9 — bảng cộng dồn lẫn câu ĐÃ SỬA.** Đo chênh 22:56:42 → 22:59:28 (2 phút 46 giây, cả DB đọc 1.027 MB, trước khi bản mới
  lên) mới là số hiện tại:
  | Đọc đĩa | Lượt | Câu | Nhận định |
  |---|---|---|---|
  | 268 MB | 4 | danh sách đơn (67 MB / lượt, 31 s / lượt) | ĐÃ SỬA ở 8.10 |
  | 197 MB | 3 | pg-boss thống kê hàng đợi (66 MB / lượt) | đại tu hàng đợi 5e — chỉ ghi |
  | 149 MB | 12 | `ops-alerts.ts` `detectStockouts` "WITH selling" (12 MB / lượt, 7 s / lượt) | kế hoạch chạy ĐÚNG (EXPLAIN: Channel → `Order_channelId_createdAt_idx` → `OrderItem_orderId_idx`); nặng vì cứ 10 phút / shop tính lại cả 30 ngày đơn; mốc chống quét lại nằm trong RAM |
  | 70 MB | 7 | `tiktok/price-detail.ts` tìm đơn chưa đọc price_detail (10 MB / lượt) | quét mọi đơn 90 ngày của gian mỗi nhịp; cần cột đánh dấu / chỉ mục một phần |
  | 56 MB | 6 | `ledgerFreshness` đếm dòng bẩn / bản cũ không kèm kỳ (9 MB / lượt) | kế hoạch chạy ĐÚNG (chỉ mục `dirtyAt` từng mảnh); tốn vì trang chỉ mục nguội |
  Không có mặt trong lượt đo: **quét bù kho** (câu 514 GB là bản TRƯỚC 20/11 — bản hiện tại `pickSweepCandidates` đã đi qua chỉ mục một
  phần `Order_stock_held_idx`, KHÔNG cần sửa) và **`cost-price.ts` "WITH lines"** (chỉ chạy khi khách nhập giá vốn; 106 MB / lượt là thật,
  cần chỉ mục một phần cho dòng `costPriceAtSale = 0`).
- **Vì sao em DỪNG ở đây, không sửa tiếp 3 câu kia tối nay:** không câu nào là lỗi kế hoạch chạy sửa được bằng viết lại. (a) cảnh báo hết hàng
  = đổi nhịp / lưu kết quả → đổi độ trễ chuông, anh phải chốt; (b) price_detail TikTok + giá vốn = cần chỉ mục mới, ⛔ không dựng khi hạn mức
  IO chưa hồi; (c) pg-boss = pha 5e. Làm ẩu ba chỗ này trong đêm là vá.
- **Đã code thêm (LOCAL, chưa commit):** `middleware/auth.ts` — `requireAuth` tách "token sai" (401) khỏi "database lỗi" (503 `SERVER_BUSY`,
  `Retry-After: 10`), `requireChannel` bắt lỗi database → 503 thay vì ném (gốc 2 lần web tự thoát 22:07 / 22:11). Web + mobile coi 401 là
  đăng xuất (`hubsell-mobile/src/api/client.ts` `onUnauthorized`) nên bản cũ đẩy khách ra màn đăng nhập mỗi khi DB nghẽn. Test
  `auth-db-busy.test.ts` 6 ca; `tsc` sạch; bộ `routes + middleware + lib + services` 1.124 đạt, 1 ca `pack-video/upload-db` "HẾT GIỜ" đỏ khi
  chạy chung nhưng chạy riêng đạt 15/15 (chập chờn do dùng chung DB local, không thuộc phần sửa này).

### 8.12. Anh: "Kiểm tra lại đi em" — kiểm prod 23:15–23:20 ngày 25/11/2026 (chỉ đọc)

- **Bản đang chạy:** `23c2e108` (sửa auth 8.11) — push ~23:13, lần này Render TỰ deploy cả web lẫn worker, `/health` đúng commit lúc 23:15:52.
  Worker nhảy thẳng `358bfa5c` → `23c2e108` (không có sự kiện deploy `ba12a9aa`, bản đó chỉ đổi mã web).
- **Read IOPS (Supabase, khung 22:50–23:19):** phẳng ~950 (bị bóp) tới **~23:06**, rồi rơi xuống **100–250** giữa các gai. Gai: ~23:09 (~1.100),
  ~23:13 (~1.400, trùng lượt `/recommendations` + trang Quảng cáo lúc 23:12), ~23:17 (**~1.800**, trùng web + worker khởi động lại vì lượt
  deploy 23:15) rồi xuống 704 lúc 23:19. Gai vượt được 1.000 = hạn mức bùng nổ đã có lại; bảng "about to deplete Disk IO Budget" đã hết hiện.
- **Database:** 23:16:44 và 23:17:51 đều `active = 0`, `chờ đĩa = 0`. Câu danh sách đơn mới: 35 lượt, 0,00 MB / lượt, TB 2 ms, max 38 ms;
  câu cũ đứng 2.397 lượt.
- **Gai 23:17 là của HQ, không phải khách** (đo chênh 67 giây: 755 MB): `prisma.order.count()` cả bảng 164 MB · `MAX(COUNT(*)) … Order GROUP BY
  DATE("createdAt")` 151 MB · `COUNT webhook_events` theo nguồn 122 MB · `COUNT Order WHERE createdAt >= …` 113 MB — mỗi câu 1 lượt, 11–17 s,
  chạy ngay sau khi worker lên. Cộng dồn: 3.180 lượt (TB 67 MB) và ~710 lượt (29–74 MB). Thuộc HQ Tổng quan / Sức khỏe (⛔ để nguyên HQ) —
  chỉ ghi: đây là bốn câu đếm toàn bảng, bảng càng lớn càng nặng.
- **Web:** không có lần tự thoát nào sau 22:11; lỗi P2028 / "webhook không ghi được hàng đợi bền" lần cuối 23:05 (17 dòng 23:03, 8 dòng
  23:05 — lúc đổi máy), sau đó 0. Dòng `[Đo request]` từ 23:06: 23:08 ×1, 23:12 ×10 (max 11,9 s), 23:15 ×1, 23:18 ×1.
- **★ Log đo bắt được thủ phạm RAM:** 23:12:09 `GET /api/quang-cao/shopee/recommendations` **RSS 261 → 448 MB (+187 MB) trong 3,1 giây**;
  hai lượt `GET /api/quang-cao/shopee` cùng phút +34 / +35 MB (23:15:57 thêm một lượt +39). Máy `mmxdk` boot 23:03:36 ở 176 MB → 23:12:11 đã
  "SÁT TRẦN RSS 435 MB", tức MỘT lượt gợi ý quảng cáo đủ đưa máy lên sát trần 512 MB. Khớp nghi vấn 8.5 → **lớp 2c
  (`ads-recommend-data.ts` chỉ nạp dòng khác 0) là việc phải làm để hết OOM**; ⏳ anh chốt.
- **Chưa kết luận được:** hết chậm hẳn hay chưa — mới ~15 phút, giờ thưa khách. Mốc kiểm: chiều tối 26/11, Read IOPS ngoài gai có giữ dưới
  ~1.000 không, và có còn dòng `[Đo request]` hàng chục giây không.

### 8.13. Lớp 2c — Gợi ý chạy ads cộng lịch sử trong database (25/11/2026 ~23:35, anh: "Ừ, làm lớp 2c"; code LOCAL, chưa commit)

- **Bằng chứng (8.12):** `[Đo request]` prod 23:12:09 — một lượt `GET /api/quang-cao/shopee/recommendations` RSS 261 → 448 MB (+187 MB).
- **Gốc:** `computeChannelAdsRecommendations` (`integrations/shopee/ads-recommend-data.ts`) nạp TỪNG dòng số theo ngày (`expense`, `broadGmv`)
  của mọi chiến dịch có `itemIds` trong 30 ngày rồi cộng bằng JS chỉ để ra 2 con số / sản phẩm. Gian lớn: 118–122 nghìn dòng / lượt.
- **Sửa:** tách `loadSingleItemAdsHistory(channelId, since)` — MỘT câu SQL cộng theo từng chiến dịch (`LEFT JOIN LATERAL`, đi chỉ mục
  `(adsCampaignId, date)`) rồi gộp theo sản phẩm; web nhận mỗi sản phẩm một dòng. Giữ nguyên luật: chỉ chiến dịch ĐÚNG 1 sản phẩm
  (`btrim(itemIds, ',')` khác rỗng và không còn dấu phẩy = `split(",").filter(Boolean).length === 1`); sản phẩm có chiến dịch mà không có
  dòng số vẫn có mặt với 0 / 0; cột `date` là DATE nên so theo ngày UTC của mốc như Prisma. Đường lui: `ADS_LOAD_ZERO_PERF_ROWS=1` (chung
  công tắc lớp 2a). Chọn cộng ở DB thay vì "chỉ nạp dòng khác 0" (khuôn 2a) vì số dòng trả về khi đó bị chặn theo số sản phẩm, không theo
  số dòng có số — gian 1.000 chiến dịch đang chạy thật vẫn là ~30 nghìn dòng khác 0.
- **Đo trên DB dev** (gian giả 3.946 chiến dịch × 30 ngày = 118.380 dòng, 1.980 dòng khác 0; mỗi chế độ 2 lần, tiến trình riêng):
  | | Bản cũ | Bản mới |
  |---|---|---|
  | riêng phần lịch sử ads | RSS **+123 / +125 MB**, heap 33 → 95 MB, 919–996 ms | RSS **+1 / +2 MB**, heap ~+1 MB, 136–139 ms |
  | cả hàm gợi ý (gian giả không có sản phẩm / đơn) | RSS +136 / +137 MB, ~960 ms | RSS +12 / +14 MB, ~180 ms |
  Prod +187 MB = ~125 MB phần này + phần còn lại (biên lãi, danh mục SKU) CHƯA đo riêng — sau khi lên prod đọc lại dòng `[Đo request]`.
- **Đo prod (EXPLAIN ANALYZE, gian `…yxnvdy`):** dạng nối thẳng + GROUP BY: 1.183 ms, sắp 119.013 dòng, tràn tệp tạm (409 trang), đọc đĩa
  5.037 trang (~39 MB, bộ đệm nguội) → đổi sang LATERAL: **161 ms**, sắp 3.970 dòng, không tệp tạm, 22.870 trang đều trúng bộ đệm (lượt
  này bộ đệm đã ấm nên không so được phần đọc đĩa). Kết quả 115 sản phẩm. Lượng trang database phải chạm KHÔNG giảm so với bản cũ (vẫn
  đọc ~119 nghìn dòng, 98 % toàn 0) — muốn giảm phải thôi ghi dòng 0 ở worker (đã ghi "để sau" ở 8.2).
- **Kiểm:** `ads-recommend-history-db.test.ts` 4/4 — đường cũ = đường mới về tập sản phẩm + tổng (lệch cho phép < 0,005 vì cũ cộng số thực
  JS, mới cộng thập phân chính xác) trên: hai chiến dịch cùng sản phẩm, toàn 0, không dòng, số ngoài cửa sổ, nhiều sản phẩm, dấu phẩy thừa
  đầu / cuối / giữa, chỉ dấu phẩy, rỗng, gian shop khác cùng mã, 9 mốc ranh giới ngày quanh 29–32 ngày, cửa sổ 90 ngày, cửa sổ tương lai;
  có chốt giá trị tay cho từng ca. `ads-margin-fallback-db` (chạy cả hàm gợi ý) + `ads-recommend` + `ads-insights-nonzero-load-db` đạt;
  `tsc` sạch. Bộ `integrations/__tests__`: 21 ca sổ cái đỏ (10 tệp `*-ledger-db`, `channel-delete-db`, `ads-margin-sql-db`…) — đối chứng
  `git stash` riêng tệp sửa: đỏ Y HỆT 21 ca trên mã gốc → có sẵn ở DB dev, không do lớp 2c (8.3 từng ghi 7 ca; nay 21, chưa tìm vì sao).
- **Sau khi lên prod phải đo:** dòng `[Đo request] … /recommendations` không còn `+1xx MB`; `[Bộ nhớ]` không còn "SÁT TRẦN" sau một lượt
  mở tab Gợi ý; 7 ngày không OOM (tiêu chí lớp 3).
- **✅ LÊN PROD `a8e4f945`** — push 23:41, Render tự deploy, `/health` đúng commit 23:43:46; máy web mới `4zj2z` boot 23:43:36 RSS 176 MB.
  23:45:55: câu cộng lịch sử ads mới đã chạy **2 lượt thật** trên prod (TB 1 ms, max 3 ms, 0 MB đọc đĩa, 5 dòng / lượt = gian nhỏ); 0 câu
  chờ đĩa. **CHƯA có lượt nào của hai gian lớn** (`…yxnvdy`, `…wfg4v8`) trên bản mới → chưa đo được RAM thật. Lưu ý cách đọc: lượt gợi ý
  nào nhẹ hơn 20 MB và nhanh hơn 5 s thì KHÔNG ra dòng `[Đo request]` — phải đối chiếu số lượt của câu này trong `pg_stat_statements`
  (`query like '%btrim%itemIds%LATERAL%AdsCampaignDailyPerf%'`, xem `rows / calls` lớn = gian lớn) với việc vắng dòng `+1xx MB`.
- **`[Đo request]` 23:15 → 23:45 (30 phút):** 10 dòng (lúc nghẽn ~25 dòng / phút). Còn chậm: `admin/stats` 18,1 s, `admin/health` 14,2 s,
  `admin/investor-report` 13,9 s (trang HQ — 4 câu đếm toàn bảng ở 8.12), `finance/cash-flow/refresh` 6,5–16,1 s (3 lượt),
  `quang-cao/shopee` +25…+39 MB / lượt (đã qua lớp 2a).

## 9. Lỗi 21/12/2026 — nạp lịch sử gian mới SÓT ĐƠN khi một lát 15 ngày có hơn 2.500 đơn (TikTok LIVE 20:17 21/12 `9d11b7b9`; gian khách ĐÃ nạp lại xong 20:49, 90 ngày không còn ngày hổng; Shopee / Lazada + worker: ĐÃ sửa ở máy 21/12 tối, commit CHƯA push, CHƯA chạy gian thật — xem cuối mục)

**Triệu chứng.** Khách Trọng Nghĩa Bánh Tráng gửi video Báo cáo dòng tiền, lọc TikTok từng ngày 07 → 10/12: Tổng giá trị SP 0đ / 0 đơn (ngày 08/12 có 1 đơn 92.150đ) trong khi chi phí quảng cáo vẫn 2,4–3,8 triệu / ngày.

**Đo production (Shell worker, chỉ đọc, 20:03 21/12):**
- Sổ cái khớp bảng đơn từng ngày (28/11 → 21/12) → báo cáo hiện đúng thứ Hubsell đang có; thiếu ở bảng `Order`.
- Gian TikTok của khách mới NỐI 12:34 21/12 (gian Shopee 14:48 21/12). Đơn từ 22/09 là do lượt nạp lịch sử 90 ngày kéo về, không phải gian dùng từ tháng 9.
- Số đơn TikTok theo ngày tạo: … 22/11 172 · 23/11 186 · 24/11 184 · **25/11 2 · 26/11 0 · 27/11 2 · 28/11 71** · 29/11 746 · 30/11 618 · 01/12 235 · 02/12 227 · 03/12 195 · 04/12 224 · 05/12 157 · **06/12 29 · 07/12 0 · 08/12 0 · 09/12 1 · 10/12 0 · 11/12 2 · 12/12 5 · 13/12 97** · 14/12 326 · 15/12 324 · 16/12 248 · 17/12 393 · 18/12 348 · 19/12 374 · 20/12 281.
- Cộng lùi từ mép lát: 06/12 → 28/11 = 29 + 157 + 224 + 195 + 227 + 235 + 618 + 746 + 71 = **2.502**; lát mới nhất (21/12 → 13/12) cũng xấp xỉ 2.500. Đúng bằng trần 50 trang × 50 đơn.
- Gian Shopee của khách: 5.954 đơn, khoảng 60 đơn / ngày, liền mạch, không hổng.
- CHƯA xác nhận được dòng cảnh báo "CHƯA ĐỦ" trong nhật ký worker (trang tìm nhật ký 24 giờ không tải xong). CHƯA biết vì sao 22 → 24/11 có đơn dù nằm trong đoạn lẽ ra bị cắt của lát 21/11 → 06/12; CHƯA biết tổng số đơn sàn thật để so.

**Gốc.** `syncTiktokOrders` (`backend/src/integrations/tiktok/service.ts`) quét theo `create_time`, cắt lát 15 ngày, đọc MỚI → CŨ, mỗi lát trần `MAX_PAGES` 50 × `PAGE_SIZE` 50 = 2.500 đơn. Chạm trần thì đặt `truncated`, ghi cảnh báo rồi SANG LÁT KẾ: phần cũ của lát mất hẳn. Worker (`order-auto-sync.ts`) hạ cờ `historyBackfillPending` khi `ordersOk && settlementsOk`, không xét `truncated` → không lượt nào đọc lại. Gian trên khoảng 167 đơn / ngày là dính. Nút "Đồng bộ đơn" tay (`routes/channels.ts`) đi cùng hàm nên cũng dính.

**Bản sửa TikTok (LIVE 20:17 21/12 `9d11b7b9`).** Thêm `readTiktokOrderSlice` + `tiktokDescResumeBefore`: trục `create_time` chạm trần thì neo lại ở giây của đơn cũ nhất đã đọc (+1 vì mốc mở, đơn cùng giây đọc lại, upsert không đổi) và đọc tiếp tới khi sàn hết trang. Mỗi chuỗi trang vẫn ≤ 50 trang; KHÔNG thêm trần tổng. Dừng + báo `truncated` khi: sàn không trả đúng thứ tự giảm dần, hoặc mốc không lùi (cả chuỗi trang cùng một giây). Trục `update_time` (mốc nước worker) giữ nguyên. Có dòng nhật ký `neo lại N lần`.
Test 11 ca mới trong `tiktok-order-search-sort.test.ts` (sàn giả, không DB): lát dưới trần; 3.300 đơn một lát → đủ 3.300 (bản cũ 2.500); đơn cùng giây ở chỗ neo; 12.000 đơn; update_time giữ hành vi cũ; sàn trả tăng dần → `truncated`; toàn đơn cùng giây → `truncated` và có dừng. Tệp 20 / 20 qua, `tsc --noEmit` sạch. CHƯA chạy trên gian thật.

**Shopee / Lazada (hiện trạng lúc phát hiện — ĐÃ sửa ở máy, xem "Bản sửa Shopee + Lazada + worker" cuối mục; CHƯA đo gian nào):** Shopee trần 100 trang × 100 đơn cho CẢ lượt 90 ngày (`MAX_PAGES` trong `shopee/service.ts`, cửa sổ đi lùi từ hôm nay) → gian trên khoảng 111 đơn / ngày mất phần cũ nhất. Lazada trần 100 trang × 100 đơn một lượt, gom cả vào RAM rồi mới ghi. Cùng lỗi thiết kế: chạm trần là bỏ, cờ nạp lịch sử vẫn hạ.

**Việc tiếp (chờ anh):**
1. ~~Push bản sửa TikTok~~ — xong, xem "Lên bản + nạp lại" bên dưới.
2. ~~Bật cờ nạp lại~~ — xong 20:49, kết quả bên dưới. Ước tính lúc trước: bật `historyBackfillPending` cho gian TikTok của khách (kéo lại 90 ngày đơn + bản kê; đơn đã có không đổi thì không ghi). Ước khoảng 1.100–1.400 lượt gọi TikTok (đơn ~400–500 trang + bản kê ~700–900 trang theo số dòng đã đo 21/12; em suy ra, không đếm trực tiếp), 30–40 phút. ⛔ em không tự bật.
3. Lập danh sách gian TikTok khác bị hổng (gian có ngày 0 đơn kẹp giữa hai đoạn đông) — chưa làm.
4. ~~Shopee / Lazada: sửa cùng hướng (đọc tiếp thay vì bỏ) + worker không hạ cờ khi `truncated`~~ — mã + test xong ở máy 21/12 tối, CHƯA push, CHƯA đo gian thật; xem cuối mục.

**Lên bản + nạp lại gian khách (anh: "Push và nạp lại", 21/12 tối).**
- Trước khi push: `npm run build` sạch; bộ `src/integrations/__tests__` + `src/workers` (bỏ tệp `-db`) 1.685 qua, 1 đỏ: `no-module-state.test.ts` báo `health-watch.ts:25 let lastAttemptAt` chưa có trong danh sách cho phép — có từ commit `0f481ca9` (đã ở origin từ trước), không thuộc việc này, CHƯA sửa.
- Push 20:16:11 (`f3188dfd..9d11b7b9`, kèm hai commit ghi chép `8c5e474b`, `a89131ad`). Máy chủ web `/health` đúng bản 20:17:55; worker "Deploy live for 9d11b7b" 20:17; Shell worker `git rev-parse` = `9d11b7b`, `dist/.../service.js` có `readTiktokOrderSlice`.
- 20:20, TRƯỚC khi worker nhặt cờ: tổng đơn của gian đã là 21.198 (20:05 là 15.814), 21/11 151 → 214, 06/12 29 → 105, hai đoạn hổng còn nguyên. Khớp một lượt kéo `create_time` 120 ngày bằng bản CŨ với mốc lát khác (nghi nút "Đồng bộ đơn" tay); em không xác nhận được ai bấm.
- Bật `historyBackfillPending` 20:18:46 (Shell worker, `updateMany` điều kiện mã kênh + TIKTOK + cờ đang tắt + không khóa, đúng 1 dòng). Worker nhặt 20:24:40 (`historyBackfillAttempts` = 1).
- 20:27:25 (lượt đang chạy): tổng 23.242; **06/12 161 · 07/12 221 · 08/12 250 · 09/12 360 · 10/12 377** (trước: 29 · 0 · 0 · 1 · 0) → bản sửa đọc tiếp đúng trên gian thật. Đoạn 25 → 27/11 lúc đó chưa đổi (lát kế chưa tới).
- **Kết quả cả lượt (kiểm 20:36 → 20:50 sau khi Chrome nối lại; nhật ký worker + Shell chỉ đọc, Shell không để lại tệp):**
  - Nhật ký `neo lại`: CẢ 6 lát đều vượt 50 trang — 06/12 → 21/12: 1 lần, 95 trang · 21/11 → 06/12: 2 lần, 146 trang · 06/11 → 21/11: 1 lần, 86 trang · 22/10 → 06/11: 1 lần, 53 trang · 07/10 → 22/10: 1 lần, 55 trang · 22/09 → 07/10: 1 lần, 68 trang; lát nào cũng "đã đọc trọn". Tức lượt nạp đầu trưa 21/12 mất đơn ở MỌI lát, không riêng hai đoạn nhìn thấy.
  - Đơn: +8.773 đơn mới, 0 cập nhật, 16.167 không đổi (20:35:37). Tổng đơn gian 21.200 → 29.983.
  - Bản kê: 91 bản kê / 3 cửa sổ, 25.635 dòng; 10.728 đơn ghi số thật, 14.167 giữ nguyên; còn 31 mã đơn trên bản kê chưa có trong Hubsell (20:46:45).
  - "đã kéo trọn 90 ngày đơn + đối soát, hạ cờ backfill" 20:48:49; đọc lại 20:49:40 cờ tắt, khóa nhả. Cả lượt 24 phút; khoảng 503 trang đơn + bản kê ≈ 800 lượt gọi (ước 1.100–1.400 của em là cao).
  - Số đơn theo ngày tạo sau lượt: 22/11 235 · 23/11 274 · 24/11 615 · 25/11 1.356 · 26/11 932 · 27/11 836 · 28/11 476 · … · 06/12 161 · 07/12 221 · 08/12 250 · 09/12 360 · 10/12 377 · 11/12 341 · 12/12 319 · 13/12 222. Từ 16/09 → 21/12 không ngày nào dưới 126 đơn.
  - Sổ cái 07 → 10/12 (đơn / đã quyết toán / Tổng giá trị SP / hoa hồng liên kết): 221 / 220 / 16.179.925 / 813.789 · 250 / 250 / 18.671.891 / 847.810 · 360 / 358 / 22.216.517 / 1.016.882 · 377 / 373 / 30.116.571 / 1.293.388.
  - **Còn hổng, NGOÀI 90 ngày:** 08 → 15/09 không có đơn nào, trước 01/09 cũng không — phần này do lượt kéo 120 ngày bằng bản cũ lúc 20:05 → 20:20 đưa về dở. Bấm "Đồng bộ đơn" tay bây giờ (bản mới) sẽ lấp; em CHƯA bấm.
  - CHƯA mở Báo cáo dòng tiền bằng tài khoản khách để nhìn; số trên đọc từ sổ cái mà báo cáo dùng.

**Bản sửa Shopee + Lazada + worker (21/12 tối, phiên riêng; commit ở máy, CHƯA push, CHƯA chạy trên gian thật nào, KHÔNG đụng production).**

Gốc chung của ba sàn: lấy trần KHỐI LƯỢNG (số trang) làm chốt chặn VÒNG LẶP, chạm là bỏ; và worker coi "không lỗi" là "đủ". Sửa thiết kế, không nâng số trần (hai hằng `MAX_PAGES` = 100 giữ nguyên).

Tài liệu sàn đọc 21/12 (đường JSON công khai, chỉ đọc tài liệu, không gọi API gian nào):
- Shopee `v2.order.get_order_list`: KHÔNG ghi thứ tự trả đơn; phân trang bằng `cursor` / `next_cursor` (ví dụ trong tài liệu là `"20"`), không ghi giới hạn độ sâu; cửa sổ ≤ 15 ngày. Danh sách chỉ có `order_sn`, không có thời điểm tạo.
- Lazada `/orders/get`: có `created_before` ("before or on"), `sort_by` (`created_at` / `updated_at`), `sort_direction`; `offset` không ghi trần (có mã lỗi "E014 Invalid Offset"); phản hồi có `countTotal` (tổng đơn theo bộ lọc) — mới đọc tài liệu, CHƯA soi payload thật.

Thiết kế (mỗi sàn theo đúng thứ sàn cam kết trong tài liệu):

| | Shopee | Lazada |
|---|---|---|
| Hàm thuần mới | `readShopeeOrderRange` (`shopee/service.ts`) | `readLazadaOrderList` + `lazadaDescResumeBefore` (`lazada/service.ts`) |
| Trục ngày tạo (nạp lịch sử, "Đồng bộ đơn" tay) | Đi theo con trỏ tới khi sàn báo hết trang, cửa sổ 15 ngày nào cũng đọc. KHÔNG dựa vào thứ tự sàn trả (chưa đo, tài liệu không ghi) | Chạm 100 trang thì neo `created_before` = giây của đơn cũ nhất đã đọc + 1, đọc tiếp từ offset 0 (như TikTok). Offset không sâu hơn mức bản cũ đã dùng (9.900) |
| Không có trần tổng; dừng + `truncated` khi | Sàn báo còn trang mà không đưa con trỏ · con trỏ lặp · 100 trang LIÊN TIẾP không có mã đơn nào mới. Cửa sổ hỏng thì các cửa sổ cũ hơn VẪN đọc | Sàn trả không giảm dần · mốc không lùi (cả chuỗi 100 trang cùng một giây) · không đọc được ngày tạo |
| Bộ nhớ | Mã đơn đã thấy giữ theo TỪNG cửa sổ 15 ngày (bỏ khi sang cửa sổ kế); mã lặp không lấy chi tiết lần hai; không còn gom `changedOrderCodes` ở trục ngày tạo | Trang nào đọc xong ghi ngay (trước: gom cả lượt vào RAM) |
| Trục biến động (mốc nước worker, `routes/orders.ts`, `routes/warehouse.ts`) | GIỮ NGUYÊN: trần 100 trang cả lượt, chạm là `truncated` | GIỮ NGUYÊN: trần 100 trang, chạm là `truncated`; vẫn đọc hết danh sách rồi mới ghi (đơn đổi giữa lượt rời khỏi cửa sổ `update_before` làm trang sau dồn lên — đọc nhanh thì ít hụt dòng ở biên trang) |

Vì sao Shopee không neo theo thời gian như TikTok / Lazada: neo cần biết sàn trả giảm dần, mà Shopee không cam kết và chưa đo; đi theo con trỏ thì đúng với mọi thứ tự (H2 18/10: "đọc hết trang là đủ, không cần thứ tự"). Con số 100 ở Shopee nay chỉ đếm trang KHÔNG TIẾN — dùng lại hằng có sẵn, không thêm ngưỡng mới.

Worker (`order-auto-sync.ts` + hàm thuần `historyBackfillVerdict` ở `services/sync-schedule.ts`): lượt nạp lịch sử đọc đơn `truncated` thì GIỮ cờ `historyBackfillPending` (áp cho cả ba sàn, gồm TikTok). Chống lặp vô hạn bằng bộ đếm có sẵn `historyBackfillAttempts`: lượt chưa đủ không đưa bộ đếm về 0, nên đếm chung với lượt sập; quá `HISTORY_BACKFILL_MAX_ATTEMPTS` (3, số có từ 21/10) lần liên tiếp thì hạ cờ kèm dòng cảnh báo có mã gian + từ khóa "CHƯA ĐỦ". Lượt lỗi (token, sàn chập chờn) như cũ: giữ cờ, bộ đếm về 0. Đường mốc nước `update_time` không đổi dòng nào. Đây vẫn là cách tạm cho tới lát 3.10 (mục 10.3: chế độ mốc bỏ nhánh "quá 3 lần thì hạ cờ").

Số lượt gọi sàn (tính trước, chưa đo):
- Gian dưới trần cũ (≤ 10.000 đơn / 90 ngày): dãy lượt gọi Y NGUYÊN trước đây, không thêm lượt nào.
- Gian lớn hơn: chỉ thêm đúng phần trước đây bị bỏ. Mỗi 100 đơn = 1 lượt danh sách + 2 lượt chi tiết / dòng hàng (cả hai sàn). Ví dụ 300 đơn / ngày × 90 ngày = 27.000 đơn → khoảng 810 lượt (bản cũ 300 lượt và mất 17.000 đơn). Gian 12.000 đơn / ngày = 1,08 triệu đơn → khoảng 32.400 lượt trong MỘT lượt worker (điểm yếu mục 10.1, lát 3.10 xử lý).
- Lazada mỗi lần neo đọc lại vài đơn cùng giây ở chỗ nối. Lượt nạp lịch sử `truncated` bị nạp lại tối đa 2 lần nữa (chỉ khi sàn trả bất thường).
- Không thêm lượt gọi định kỳ nào.

Test (sàn giả, không DB, không gọi sàn): `shopee-order-read.test.ts` 12 ca — 27.000 đơn / 90 ngày đủ 27.000 (bản cũ 10.000); một cửa sổ 25.005 đơn; sàn trả cũ trước / lộn xộn vẫn đủ; mã lặp chỉ xử lý một lần; ba kiểu vòng lặp đều dừng + `truncated`; cửa sổ hỏng không làm bỏ cửa sổ cũ hơn; trục update_time y như cũ. `lazada-order-read.test.ts` 18 ca — 27.000 và 120.000 đơn đủ; đơn cùng giây ở chỗ neo không sót dù sàn hiểu `created_before` đóng hay mở; onPage không bao giờ nhận quá một trang; sàn trả tăng dần / toàn đơn cùng giây / không có ngày tạo → `truncated`; trục biến động y như cũ; `created_before` có mặt trên yêu cầu. `order-auto-sync-schedule.test.ts` thêm 7 ca cho `historyBackfillVerdict` (chưa đủ thì giữ cờ; sàn trả chưa đủ mãi thì nạp lại đúng 3 lượt rồi dừng). `npx tsc --noEmit` + `npm run build` (backend) sạch.

CHƯA đo / CHƯA kiểm (phải nói rõ trước khi push):
1. Chưa chạy trên gian Shopee / Lazada thật nào; chưa biết gian nào đang hổng (chưa lập danh sách, chưa đo production).
2. Shopee: con trỏ đi sâu hơn 100 trang trong MỘT cửa sổ — tài liệu không cấm, chưa thấy trên gian thật. Sàn từ chối thì lượt báo LỖI (không im lặng), cờ giữ.
3. Shopee: thứ tự `get_order_list` trả về — vẫn chưa đo (bản sửa không cần).
4. Lazada: `created_before` chưa gọi thật lần nào (định dạng thời gian dùng cùng kiểu `update_before` đang chạy ở đường mốc nước); sàn có trả đúng giảm dần theo ngày tạo qua nhiều trang offset không — sai thì bộ đọc báo `truncated`, không coi là đủ.
5. Thời gian một lượt với gian lớn, tải ghi DB, và khóa `syncLockedAt` quá 15 phút (`LOCK_STALE_MS`) khi có hơn một tiến trình worker — chưa kiểm số tiến trình worker đang chạy.
6. Nút "Đồng bộ đơn" tay của Shopee / Lazada nay cũng đọc tới hết trong request web (như TikTok sau bản vá; mục 10.1, 10.7).
7. Lazada: đồng bộ lô có tác động tồn kho cho đơn TẠO MỚI (có từ trước, `applyLazadaStockTx`); lượt nạp lịch sử nay tạo được nhiều đơn cũ hơn ở gian lớn — chưa soi ảnh hưởng với gian đã nối kho.
8. Bộ test rộng có 1 ca đỏ CÓ SẴN (`no-module-state` báo `health-watch.ts`), không thuộc việc này, chưa sửa.

Cho lát 3.10 (mục 10.6, 10.13): Lazada neo giữa lượt được bằng `created_before`; Shopee KHÔNG có mốc thời gian để dừng giữa cửa sổ (danh sách không có ngày tạo, thứ tự chưa biết) → dừng giữa cửa sổ Shopee phải theo luật chia đôi cửa sổ, hoặc phải đo thứ tự trước. Lazada có `countTotal` trong tài liệu (chưa soi payload).

## 10. Lát 3.10 — Mốc nạp lịch sử (anh Trung chốt 7 điểm 21/12 tối: "Chốt. và em làm hết luôn các lát" — lát a → d LIVE 22:19 21/12 `8aa2f490` sau công tắc; đã thử trên 2 gian DarkMan (10.16) + 1 gian TikTok lớn của khách (10.17); BẬT CHUNG 23:56 21/12 (10.18); HIỆN TRẠNG ở 10.15)

### 10.1 Vì sao bản vá mục 9 chưa đủ

Bản vá 21/12 (TikTok LIVE `9d11b7b9`; Shopee / Lazada đang làm ở phiên riêng) đổi "chạm trần thì bỏ" thành "đọc tới hết trong MỘT lượt". Đúng cho gian vừa, sai cho mô hình lớn:

| Điểm yếu | Căn cứ |
|---|---|
| Một lượt không có giới hạn | Gian khách 21/12: 503 trang đơn trong 11 phút (≈ 46 trang / phút, gồm ghi 8.773 đơn mới). Gian 12.000 đơn / ngày × 90 ngày = 1,08 triệu đơn = 21.600 trang TikTok → khoảng 8 giờ nếu giữ được tốc độ ấy, lâu hơn nếu nghẽn ở ghi DB (ước, chưa đo) |
| Đứt là làm lại từ đầu | Tiến độ chỉ nằm trong lượt đang chạy. Deploy / worker khởi động lại → mất. Sập 3 lần liên tiếp (`HISTORY_BACKFILL_MAX_ATTEMPTS`) → worker tự hạ cờ = lại thiếu đơn im lặng |
| Chiếm chỗ gian khác | Worker chạy song song 3 gian (`DEFAULT_CONCURRENCY`). Một lượt nạp 8 giờ giữ 1 / 3 sức quét của cả hệ thống |
| Web kéo đơn trong request | `POST /api/channels/:id/sync-orders` gọi thẳng `sync*Orders(channel)` (120 ngày). Sau bản vá nó cũng đọc tới hết → gian lớn bấm nút là giữ máy chủ web rất lâu. Rủi ro này do bản vá 21/12 mở rộng ra |
| Không ai biết còn thiếu | Cờ `historyBackfillPending` chỉ có xong / chưa. Chiều 21/12 lượt đối soát đếm 58.526 mã đơn có trên bản kê mà Hubsell không có, chỉ in nhật ký |
| Khách đọc số 0 thành lỗi | Báo cáo không nói gian đang nạp dở |

Gốc: nạp lịch sử (trục `create_time`) nằm NGOÀI hợp đồng trụ 3 "mất dữ liệu đổi thành TRỄ, đo được" mà đường quét thường (trục `update_time`, lát 3.2) đã theo.

### 10.2 Sáu điều phải luôn đúng

1. "Chưa đọc hết" không bao giờ được ghi thành "xong".
2. Một lượt worker cho một gian làm lượng việc CÓ GIỚI HẠN, không phụ thuộc cỡ gian.
3. Đứt ở đâu (deploy, sập, sàn lỗi, mất ủy quyền, ngủ đông) thì chạy tiếp từ đó.
4. Tiến độ đo được trên HQ và khách nhìn thấy được.
5. Không tốn thêm lượt gọi sàn so với đọc một lần (trừ phần đọc lại đơn cùng giây ở chỗ nối).
6. Máy chủ web không kéo đơn trong request.

### 10.3 Dữ liệu — 4 cột NULL trên `Channel`

| Cột | Nghĩa |
|---|---|
| `historyTargetAt` | ĐÍCH: mọi đơn tạo từ mốc này về sau phải có trong Hubsell. Gian mới = lúc nối − `HISTORY_BACKFILL_DAYS` (90). Nút tay = lúc bấm − 120 ngày (giữ như hiện tại, điểm chốt 3) |
| `historyCoveredFromAt` | ĐÃ PHỦ: mọi đơn có `create_time` ≥ mốc này đã đọc trọn. NULL = chưa đọc gì. Đọc MỚI → CŨ nên mốc lùi dần; XONG khi `historyCoveredFromAt ≤ historyTargetAt` |
| `historySettledFromAt` | Như trên cho phần phí thật (bản kê TikTok / escrow Shopee / sao kê Lazada), chạy SAU khi đơn chạm đích |
| `nextHistorySyncAt` | Hạn lượt nạp kế của gian — một tầng mới cạnh `nextFastSyncAt` / `nextHourlySyncAt`; NULL = không còn việc |

- Không cần cột "mốc trên": lượt nạp đầu lấy `now0` làm mép trên; đơn tạo sau `now0` do webhook + mốc nước `update_time` lo (đơn mới luôn có `update_time` ≥ `now0`).
- `historyBackfillPending` GIỮ, thành giá trị dẫn xuất (true khi còn `nextHistorySyncAt`) để mã cũ và đường lui đọc tiếp được.
- `historyBackfillAttempts`: ở chế độ mốc KHÔNG còn nhánh "quá 3 lần thì hạ cờ". Sập lặp mà mốc không lùi → giãn hạn lượt kế (lũy thừa, trần đề xuất 6 giờ) + chỉ số HQ; cờ không tự hạ.
- Migration chỉ thêm cột NULL + 1 chỉ mục `(status, nextHistorySyncAt)` trên `Channel` (bảng vài nghìn dòng), không khóa đáng kể.

### 10.4 Luật một lượt — hai hàm thuần, không DB (theo khuôn `order-watermark.ts`)

`planHistoryChunk(trạng thái, now0)` → `{ pha: "đơn" | "phí" | "xong", from, to, ngân sách trang }`
`nextHistoryState(kế hoạch, kết quả đọc)` → các cột cần ghi. Lượt LỖI: nơi gọi không gọi hàm này, mốc đứng yên.

Pha "đơn":
- Cửa sổ = `[max(historyTargetAt, mép trên − 15 ngày), mép trên)`, mép trên = `historyCoveredFromAt` (lần đầu = `now0`). 15 ngày vì Shopee giới hạn cửa sổ `get_order_list`.
- Đọc MỚI → CŨ, tối đa **B trang** mỗi lượt (đề xuất B = 40, điểm chốt 1).
- Đọc HẾT cửa sổ trong ngân sách → mốc = `from` của cửa sổ.
- HẾT NGÂN SÁCH giữa cửa sổ → mốc = giây tạo của đơn cũ nhất đã đọc + 1 (đơn cùng giây đọc lại lượt sau, upsert không đổi). Chỉ làm vậy khi adapter XÁC NHẬN dãy vừa đọc giảm dần (`tiktokDescResumeBefore` đã có). Không xác nhận được → mốc đứng yên, lượt sau đọc cửa sổ HẸP BẰNG NỬA; cửa sổ đã hẹp tới 1 giây mà vẫn không hết → đứng mốc + báo HQ (không lặng lẽ bỏ qua).
- Đơn đọc được ghi ngay trong lượt (như hiện tại), nên lượt bị cắt không mất công.

Pha "phí": cùng luật trên trục thời gian bản kê, mỗi lượt một cửa sổ con với ngân sách trang riêng. Chiều đọc mới → cũ để phí các ngày gần về trước — **chưa chắc an toàn** với luật gộp nhiều mảnh bản kê của một đơn (`planSettlementWrite`), phải kiểm khi viết mã; không an toàn thì giữ cũ → mới như hiện tại.

Lượt nạp là MỘT TẦNG THÊM trong `processChannel`, chạy sau tầng nhanh: gian đang nạp vẫn nhận đơn mới đúng nhịp.

### 10.5 Nhịp và công bằng

- Sau lượt dùng hết ngân sách: `nextHistorySyncAt = now + 30 giây` (còn việc thì quay lại sớm). Sau lượt lỗi: theo bậc giãn như các tầng khác.
- Mỗi nhịp nhặt, tối đa **H gian** đang chạy tầng nạp (đề xuất H = 1 trong 3 chỗ, điểm chốt 2); gian đến hạn lâu nhất đi trước → nhiều gian mới nối cùng ngày chia nhau xoay vòng, 2 chỗ còn lại luôn dành cho quét thường.
- Cách đếm "đang chạy" phải qua được `no-module-state.test.ts` (không giữ trạng thái nghiệp vụ ở biến cấp module); nhiều worker thì khóa bằng `syncLockedAt` như hiện tại.

### 10.6 Ba sàn

| | TikTok | Shopee | Lazada |
|---|---|---|---|
| Trục / trang | `create_time`, 50 đơn | `create_time`, 100 đơn, cửa sổ ≤ 15 ngày | ngày tạo, 100 đơn, phân trang offset |
| Thứ tự sàn trả | Giảm dần khi gửi sort (đo 24 / 24 gian 18/10) | **Chưa đo** | Đã đổi sang mới → cũ ở lát 3.1; **chưa đo lại cho trục ngày tạo** |
| Neo giữa cửa sổ | Có sẵn (`tiktokDescResumeBefore`) | Phiên Shopee + Lazada 21/12 (cuối mục 9): chưa có cách neo theo thời gian, bản vá đi theo con trỏ tới hết cửa sổ → lát này dùng luật chia đôi cửa sổ | Có `lazadaDescResumeBefore` (cuối mục 9, chưa chạy gian thật); đã bỏ gom cả lượt vào RAM ở trục ngày tạo |
| Sàn có trả tổng số đơn | Có trường `total_count` | Không | Chưa xác nhận |

Vòng đọc "tới hết" của bản vá mục 9 (và của phiên Shopee + Lazada) KHÔNG bỏ: nhận thêm tham số ngân sách trang và trả mốc dừng — thành vòng trong của một lượt.

### 10.7 Nút "Đồng bộ đơn" → chỉ XIN, worker làm (cùng khuôn lát 3.7)

- `POST /api/channels/:id/sync-orders` đặt `historyTargetAt`, xóa `historyCoveredFromAt`, đặt `nextHistorySyncAt = now`, trả ngay 202 kèm tiến độ. Gian đang nạp dở thì KHÔNG đặt lại (bấm nhiều lần không làm lại từ đầu).
- Giao diện: nút đổi thành "Đang đồng bộ… đã có từ ngày dd/mm", hỏi lại tiến độ 30 giây một lần như nút kéo danh mục.
- Các chỗ khác đang gọi `sync*Orders` trong request (`routes/orders.ts`, `routes/warehouse.ts`: 2 ngày, trục biến động) có giới hạn sẵn → không đổi.

### 10.8 Tự phát hiện hổng — không thêm lượt gọi sàn (trụ 4)

1. **Đơn có trên bản kê mà Hubsell không có.** Cả ba lượt đối soát đã đếm sẵn (`ordersNotFound`; TikTok in "mã đơn trên bản kê chưa có trong Hubsell"). Thêm: lọc theo thời điểm TẠO đơn ≥ `historyTargetAt` (cần xác nhận dòng bản kê từng sàn có mang thời điểm tạo đơn), lưu con số theo gian sau mỗi lượt. Khác 0 SAU KHI đã nạp xong → mở lại mốc cho đoạn đó (đặt `historyCoveredFromAt` về sau đơn lạ mới nhất) + chỉ số HQ. Căn cứ: gian khách 21/12 trước nạp lại 58.526 mã (gồm cả đơn trước 90 ngày), sau nạp lại 31.
2. **So tổng số sàn báo** (TikTok, có thể Lazada): đọc xong một cửa sổ thì so `total_count` của sàn với số đơn Hubsell có trong cùng cửa sổ; lệch → không tiến mốc qua cửa sổ đó, ghi nhật ký. **Chưa chắc** `total_count` tính đúng theo bộ lọc thời gian → chạy thử chỉ đọc trên DarkMan trước, điểm chốt 6.
3. **HQ Sức khỏe**, khối mốc nước: số gian đang nạp lịch sử; gian nạp lâu nhất (giờ); gian đứng mốc quá ngưỡng (đề xuất 2 giờ không lùi); gian có đơn lạ trên bản kê.

### 10.9 Khách thấy gì

- API gian hàng trả thêm `historyTargetAt`, `historyCoveredFromAt`.
- Tổng quan, Báo cáo dòng tiền, Lãi lỗ: khi kỳ đang xem chạm vùng chưa phủ của một gian trong bộ lọc → MỘT dòng: "Đang tải đơn cũ của gian … — đã có từ ngày dd/mm." Không chặn, không popup; nạp xong thì tự mất.
- Trang Gian hàng: tiến độ cạnh tên gian.
- App mobile: cùng dòng đó, đi bản build sau (không OTA riêng cho việc này).
- Đọc mới → cũ nên 7–15 ngày gần nhất (thứ khách mở đầu tiên, thứ Trợ lý quảng cáo dùng) đủ trong 1–2 lượt đầu.

### 10.10 Tương tác với phần đang có

- Mốc nước `update_time` (lát 3.2), webhook, hàng đợi bền: không đụng.
- Ngủ đông (`hibernatedAt`): worker bỏ qua gian, mốc giữ nguyên, thức dậy chạy tiếp.
- Mất ủy quyền / sàn lỗi: lượt lỗi không ghi mốc, thử lại theo bậc giãn.
- Công thức tài chính, sổ cái: không đổi; chỉ đổi THỜI ĐIỂM dữ liệu cũ về.
- Kết nối DB: worker có 3 kết nối, đang có sự cố `P2028` (webhook tranh kết nối với báo cáo). Lượt nạp ngắn + H = 1 làm tải ghi đều hơn hiện tại (hiện là một lượt dài ghi liên tục); **chưa đo**.

### 10.11 Ước lượng theo cỡ gian (B = 40, H = 1, tốc độ đo 21/12 ≈ 46 trang / phút)

| Gian | Đơn 90 ngày | Trang đơn | Số lượt | Thời gian nếu không phải chờ gian khác |
|---|---|---|---|---|
| Nhỏ, 50 đơn / ngày | 4.500 | 90 (TikTok) | 3 | khoảng 3–5 phút |
| Khách 21/12 | khoảng 25.000 | 503 (đo thật) | 13 + phần phí | khoảng 25–30 phút (hôm nay một lượt liền: 24 phút) |
| 12.000 đơn / ngày | 1,08 triệu | 21.600 | 540 | 9 giờ tới hơn 1 ngày — phụ thuộc tốc độ ghi DB, **chưa đo**; không chặn gian nào, đứt thì chạy tiếp |

Ghi đơn theo lô (thay mỗi đơn một giao dịch) là việc RIÊNG, chỉ cần trước khi gian cỡ dòng cuối nối vào, phải đo trước — không nằm trong lát này.

### 10.12 Bảy điểm — anh Trung CHỐT theo đề xuất 21/12 tối

1. Ngân sách B = 40 trang / lượt (TikTok 2.000 đơn, Shopee / Lazada 4.000 đơn; khoảng 1 phút / lượt theo số đo 21/12).
2. H = 1 gian nạp lịch sử cùng lúc trên 3 chỗ của worker.
3. Nút tay: giữ 120 ngày như hiện tại hay về 90 cho khớp câu báo khách (`HISTORY_BACKFILL_NOTICE`).
4. Câu chữ dòng báo ở báo cáo (10.9).
5. Ngưỡng báo hổng: đề xuất bất kỳ đơn lạ nào trong phạm vi đích sau khi đã nạp xong; gian đứng mốc 2 giờ.
6. Có làm bước so `total_count` (10.8 mục 2) không — cần một lượt thử chỉ đọc trước.
7. Thứ tự: làm trước hay sau lát 3.3.

### 10.13 Chưa chắc — phải đo / đọc trước khi viết mã

- Thứ tự Shopee `get_order_list` trả về theo `create_time` — phiên Shopee + Lazada 21/12: tài liệu không ghi, vẫn CHƯA đo (cuối mục 9).
- Lazada theo ngày tạo có trả mới → cũ ổn định qua các trang offset không.
- `total_count` của TikTok có theo bộ lọc thời gian không.
- Dòng bản kê Shopee / Lazada có thời điểm tạo đơn để lọc "đơn lạ trong phạm vi đích" không.
- Bản kê đọc mới → cũ có an toàn với luật gộp mảnh không.
- Tốc độ ghi DB thật khi nạp gian rất lớn.

### 10.14 Các lát con, tiêu chí xong, đường lui

| Lát | Nội dung | Xong khi | Đường lui |
|---|---|---|---|
| a | Migration 4 cột + hai hàm thuần + test; tầng nạp theo mốc sau công tắc `HISTORY_BACKFILL_MODE=cursor`, chỉ bật cho danh sách mã gian trong env | Trên DarkMan: đặt lại mốc, nạp lại 90 ngày → số đơn theo ngày trước / sau bằng nhau; có số trang / lượt, thời gian / lượt; tắt worker giữa chừng rồi bật lại thì chạy tiếp đúng mốc | Tắt công tắc → đường "đọc tới hết" của mục 9 |
| b | Phát hiện hổng từ `ordersNotFound` + chỉ số HQ (chạy BÓNG: chỉ ghi số, chưa tự mở lại mốc) | Một tuần số liệu thật; không báo oan trên gian đã đủ | Bỏ đọc chỉ số |
| c | Nút "Đồng bộ đơn" → xin kéo; tiến độ ở trang Gian hàng; dòng báo ở 3 báo cáo | Gửi ảnh theo trình tự khách gặp, soi 1280–1700 + dark | Revert commit |
| d | Pha "phí" theo mốc | Gian thử: phí thật khớp lượt nạp một lần | Tắt công tắc |
| e | Bật mặc định cho gian mới; sau 2 tuần gỡ nhánh cũ + bộ đếm `historyBackfillAttempts`; cho phép tự mở lại mốc ở lát b | Không còn gian nào đi nhánh cũ | — |

Mỗi lát một lần đẩy. Trước lát a KHÔNG cần đổi gì trên production.

### 10.15 Hiện trạng thi công (21/12/2026 đêm) — mọi thứ SAU CÔNG TẮC, mặc định TẮT

**Công tắc.** `HISTORY_BACKFILL_MODE=cursor` bật cho mọi gian; chưa đặt thì chỉ các mã gian trong `HISTORY_CURSOR_CHANNELS` (phẩy ngăn cách) đi nhánh mốc. Không đặt gì = hành vi như bản `9dad242a` (đọc tới hết một lượt). Đường lui pha phí: `HISTORY_FEES_ONESHOT=1`.

| Lát | Commit (ở máy) | Đã làm | Kiểm bằng gì |
|---|---|---|---|
| a nền | `664d1eca` | Migration `20261221230000_channel_history_cursor` (6 cột + 1 chỉ mục); `services/history-cursor.ts` (luật thuần); TikTok đọc theo ngân sách trang | test thuần |
| a | `dc384090` | `workers/history-tier.ts` (điều phối một lượt, không tự ghi DB); `order-auto-sync.ts` nhặt gian đến hạn nạp bằng câu riêng theo chỉ mục, tối đa 1 gian nạp cùng lúc, không đổi lịch quét thường; Shopee / Lazada nhận một cửa sổ + ngân sách trang | sàn giả, không DB |
| b | `cd19636f` | Migration `20261221231000_channel_history_health` (3 cột); ghi lúc mốc lùi; tầng giờ ghi số đơn lạ trên bản kê của lượt đối soát thường; tín hiệu HQ "Nạp lịch sử gian mới" | test thuần + chạy câu đếm trên database máy dev |
| c | `a1d3c4b0` | Nút "Đồng bộ đơn" chỉ xin kéo (202); API gian trả `history`; Kênh bán hiện tiến độ + tự hỏi lại 30 giây; `HistoryLoadingNotice` ở Tổng quan, Báo cáo dòng tiền, Lãi lỗ thực hiện | máy dev với gian demo: 1280 / 1440 / 1700 / 390, sáng + tối; ảnh ở `.claude-tmp/lat-3-10c/` |
| d | `23bdaf14` | Pha phí theo cửa sổ bản kê cho TikTok; Shopee / Lazada giữ một lượt 90 ngày kiểu cũ | test thuần + sàn giả |

Bộ test `integrations` + `services` + `workers` (bỏ tệp `-db`): 2.245 ca qua; `tsc --noEmit` + `npm run build` backend sạch; `next build` frontend sạch. Hai migration đã áp lên database MÁY DEV (localhost) để test đọc bảng `Channel` chạy được; production CHƯA áp (áp khi deploy).

**Làm KHÁC thiết kế 10.3 → 10.9 (và vì sao):**
1. 9 cột thay vì 4. Thêm `historyStartedAt` (mép trên cố định: tập đơn của mỗi cửa sổ không đổi giữa các lượt), `historyWindowSec` (bề rộng cửa sổ phải lưu thì luật "hẹp một nửa" mới chạy tiếp được sau khi đứt), `historyAdvancedAt` (đo "đứng mốc 2 giờ" cần biết lúc mốc lùi gần nhất), `settleUnknownOrders` + `settleUnknownAt` (số đơn lạ phải lưu thì HQ mới đọc được).
2. Shopee bắt đầu ở cửa sổ 1 ngày rồi nới gấp đôi khi dư nửa ngân sách (không phải 15 ngày rồi hẹp dần): `get_order_list` chỉ trả mã đơn, không có thời điểm tạo → không xác nhận được điểm dừng giữa cửa sổ, mỗi lần hẹp là phí cả số trang đã đọc.
3. Lazada báo được điểm dừng (neo `created_before`, dãy ngày tạo giảm dần đã kiểm) → như TikTok.
4. Pha phí chỉ TikTok đọc theo cửa sổ, chiều mới → cũ. Shopee / Lazada vẫn một lượt (lý do ở mục "Trần im lặng còn lại").
5. Bộ đọc phí không dừng giữa một bản kê, nên luật thêm: đọc hết mà vượt ngân sách thì cửa sổ kế hẹp một nửa, không dưới 1 ngày.
6. Dòng báo có thêm một câu cho pha phí ("Đơn cũ của gian … đã tải xong, đang cập nhật phí thật của sàn — phí và lợi nhuận các ngày cũ có thể còn thay đổi.") — anh CHƯA duyệt câu này.
7. Ở Báo cáo dòng tiền, dòng báo đặt TRÊN bốn thẻ số (hai dòng báo cũ nằm dưới).
8. Lát b chỉ đếm đơn lạ ở lượt đối soát THƯỜNG (7 ngày), chưa lọc theo thời điểm tạo đơn ≥ đích (chưa biết dòng bản kê từng sàn có trường đó không).

**CHƯA làm:**
- Lát e (bật mặc định, gỡ nhánh cũ + `historyBackfillAttempts`, cho tự mở lại mốc) — cần lát a chạy thật trước, và lát b một tuần số liệu.
- Điểm chốt 6: so `total_count` của TikTok — cần lượt thử chỉ đọc trên DarkMan.
- Pha phí theo cửa sổ cho Shopee / Lazada.
- App mobile (dòng báo + tiến độ) — đi bản build sau.
- Chưa đo điều nào trong 10.13 trên gian thật. Phiên Shopee + Lazada cũng CHƯA đo thứ tự sàn trả (8 điểm chưa kiểm ở cuối mục 9).

**Trần im lặng còn lại (tìm thấy khi làm lát d, CHƯA sửa):**
- TikTok: mỗi bản kê đọc tối đa 50 trang × 100 dòng giao dịch; vượt thì phần còn lại không đọc. Nay có đếm `statementsTruncated` + cảnh báo "CHƯA ĐỦ", cách đọc chưa đổi. Gian trên khoảng 5.000 dòng bản kê / ngày là dính.
- Shopee `syncShopeeSettlements`: `MAX_PAGES` trang `get_escrow_list` cho CẢ lượt, kết quả không mang cờ `truncated`; mỗi đơn còn tốn một lượt `get_escrow_detail`.
- Lazada `syncLazadaSettlements`: `SETTLE_MAX_PAGES = 200` cho cả lượt.

**Cách thử lát a trên DarkMan (cần anh cho push + đặt biến môi trường — em chưa làm):**
1. Push; deploy tự áp hai migration (chỉ thêm cột NULL).
2. Đặt `HISTORY_CURSOR_CHANNELS=<mã gian DarkMan>` trên worker VÀ web (web cần để nút "Đồng bộ đơn" đi nhánh mốc).
3. Chụp số đơn theo ngày của gian (SQL chỉ đọc) → bấm "Đồng bộ đơn" → theo dõi nhật ký `[Nạp lịch sử]`: số trang / lượt, giây / lượt, số lượt.
4. Xong: số đơn theo ngày trước / sau phải bằng nhau (gian đã đủ đơn); phí thật các đơn không đổi; cờ `historyBackfillPending` tự hạ.
5. Thử đứt: restart worker giữa chừng → lượt sau phải đọc tiếp đúng cửa sổ kế, không làm lại từ đầu.

**Thấy trong lúc soi giao diện, KHÔNG thuộc lát này, chưa sửa:**
- Báo cáo dòng tiền ở bề ngang 1440: số lớn ở thẻ Doanh thu / Chi phí chồng lên nhãn tỷ lệ bên phải (ảnh 4, 6 trong `.claude-tmp/lat-3-10c/`).
- 5 chỗ khác dùng lớp `dark:text-…-300` (thang màu đã tự đảo trong `.dark` nên lớp này làm chữ tối đi): `orders/page.tsx`, `tiktok-fx-settings-tab.tsx`, `print-options.tsx`, `mobile-app-launch-notice.tsx`, `plan-quota-guard.tsx` — chưa soi từng chỗ.

### 10.16 Thử trên gian thật — 2 gian DarkMan, 21/12/2026 22:04 → 22:35 (anh: "Em push và thử đi")

**Lên bản.** Push 22:04:17 (`9d11b7b9..2e750189`, gồm cả `9dad242a` của Shopee + Lazada); web `/health` đúng bản 22:06:01; worker "Deploy live" 22:05; 9 / 9 cột mới có trên production. Đặt `HISTORY_CURSOR_CHANNELS=<mã gian Shopee DarkMan>,<mã gian TikTok DarkMan>` trên worker (22:09) và web (22:10) bằng "Save and deploy". `HISTORY_BACKFILL_MODE` KHÔNG đặt → mọi gian khác vẫn đi nhánh cũ.

**Khởi động.** 22:12:18 gọi đúng hàm của nút "Đồng bộ đơn" (`requestManualHistory`, bản đã build trên worker) cho hai gian → đặt mốc lùi 120 ngày (đích 23/08). Chưa bấm nút qua giao diện (không có phiên đăng nhập của anh).

**LỖI TÌM RA NHỜ THỬ THẬT — làn nạp bị bỏ đói (đã sửa, LIVE `8aa2f490` 22:19).** Đặt mốc xong 6 phút không lượt nào chạy: worker kín 6 / 6 chỗ sau hai lượt triển khai lại, còn 8 gian thường chờ; bản đầu chỉ nhặt làn nạp khi còn chỗ THỪA sau khi nhặt quét thường. Sửa: nhặt làn nạp TRƯỚC, giữ riêng tối đa 1 chỗ. Test sàn giả không phủ được ca này. Sau bản sửa: lượt đầu chạy 22:18:27.

**Kết quả.**

| | Shopee DarkMan (2.868 đơn) | TikTok DarkMan (117 đơn) |
|---|---|---|
| Pha đơn | 11 cửa sổ: 1 → 2 → 4 → 8 ngày rồi 15 ngày; 1–2 trang, 8–189 đơn đọc, 0–12 giây mỗi lượt | 8 cửa sổ 15 ngày; 1 trang, 3–15 đơn đọc, ≤ 1 giây mỗi lượt |
| Đơn mới | 0 ở mọi lượt | 0 ở mọi lượt; tổng đọc 77 = đúng 77 đơn Hubsell có trong vùng nạp |
| Pha phí | Một lượt đối soát 90 ngày kiểu cũ | 11 cửa sổ: 1 → 2 → 4 → 8 rồi 15 ngày; 1–10 lượt gọi mỗi cửa sổ, tổng 50 |
| Về đích, cờ tự hạ | 22:29:03 | 22:33:27 ("all-done — HẾT VIỆC, hạ cờ") |

- Hai gian chạy LUÂN PHIÊN (mỗi lúc một gian nạp); khi Shopee chạy lượt đối soát 90 ngày thì TikTok đứng chờ đúng hạn rồi chạy tiếp.
- **Đứt rồi chạy tiếp:** hai lượt đầu của Shopee chạy trên tiến trình worker cũ (`45ldz`), lượt thứ ba do tiến trình mới (`nfqqf`, sau lượt triển khai bản sửa) đọc tiếp đúng cửa sổ kế 14/12 → 18/12.
- **So trước / sau (chụp 22:07 và 22:35, SQL chỉ đọc):** tổng đơn, số đơn theo ngày của 120 ngày (cùng mã băm), và sổ cái các đơn tạo 23/08 → 21/11 (số đơn, số đã quyết toán, Tổng giá trị SP, phí cố định, phí dịch vụ, phí liên kết, thuế sàn, tiền về, lãi) — GIỐNG HỆT ở cả hai gian. Shopee: 905 đơn / 717 đã quyết toán / lãi 27.267.485. TikTok: 70 / 68 / 1.856.739.
- Worker không còn tệp tạm (`git status --short | wc -l` = 0), tab Chrome đã đóng.

**CHƯA được kiểm bởi lần thử này (hai gian đều nhỏ):**
- Đường HẾT NGÂN SÁCH 40 trang rồi lùi mốc giữa cửa sổ (không cửa sổ nào quá 2 trang) — đúng phần quan trọng nhất cho gian lớn, mới có test sàn giả.
- Luật hẹp cửa sổ khi Shopee vượt ngân sách; đứng mốc; sập GIỮA một lượt (chỉ mới qua ca đổi tiến trình giữa hai lượt).
- Lazada (không có gian thử). Nút "Đồng bộ đơn" bấm qua giao diện trên production. Tín hiệu HQ "Nạp lịch sử gian mới" chưa mở xem.
- Pha phí TikTok trên gian có nhiều bản kê / ngày.

**Trạng thái để lại:** biến `HISTORY_CURSOR_CHANNELS` vẫn đặt cho hai gian DarkMan (gian DarkMan từ nay đi nhánh mốc, kể cả khi bấm "Đồng bộ đơn"). Muốn về nhánh cũ: xóa biến ở worker + web.

### 10.17 Thử gian LỚN — TikTok Trọng Nghĩa Bánh Tráng, 21/12/2026 22:38 → 23:41 (anh: "Thử gian lớn")

**Cách làm.** Chụp số 22:38; thêm mã gian vào `HISTORY_CURSOR_CHANNELS` trên worker (22:40) và web (22:41); 22:42:43 gọi `requestManualHistory` (lùi 120 ngày, đích 23/08) từ Shell worker. Trước đó gian đã có 38.361 đơn (sau 20:50 có người bấm "Đồng bộ đơn" bằng bản đọc-tới-hết nên phần 23/08 → 23/09 đã là 13.451 đơn).

**Pha đơn — 22:42:43 → 23:12:01 (29 phút), 20 lượt.**
- 19 lượt ĐÚNG 40 trang / 2.000 đơn rồi dừng, ghi mốc "đã phủ từ …" và lượt sau đọc tiếp từ mốc đó; lượt cuối 6 trang / 269 đơn → `orders-done`. Đây là đường hết ngân sách mà hai gian DarkMan không chạm tới.
- Mỗi lượt 34–55 giây; nhịp giữa hai lượt khoảng 80 giây (30 giây nghỉ + chờ nhặt). Một quãng 3,7 phút lúc 22:58 → 23:02: gian đang được quét thường giữ khóa, làn nạp chờ.
- 0 đơn mới ở cả 20 lượt. Tổng đọc 38.269 = 38.250 đơn Hubsell có trong vùng nạp + 19 đơn đọc lặp ở 19 chỗ nối (đúng thiết kế: đơn cùng giây ở chỗ nối đọc lại).

**Pha phí — 23:12:18 → 23:40:19 (28 phút), 17 cửa sổ, 477 lượt gọi.**
- Bề rộng (ngày) / lượt gọi: 1 / 4 · 2 / 9 · 4 / 19 · 8 / 24 · 8 / **60** · 4 / 15 · 8 / 28 · 8 / 28 · 8 / 19 · 15 / 34 · 15 / 34 · 15 / **64** · 7,5 / 33 · 7,5 / **46** · 3,75 / 25 · 3,75 / 19 · còn lại / 16.
- Ba lần vượt ngân sách 40 (đợt sale 28/11 → 06/12; hai kỳ tháng 9) đều làm cửa sổ kế hẹp một nửa; cửa sổ nhẹ (≤ 20 lượt) thì nới gấp đôi — đúng luật 10.15 điểm 5. Lượt lâu nhất 152 giây.
- "all-done — HẾT VIỆC, hạ cờ" 23:40:19; đọc lại 23:41: cờ tắt, hạn rỗng, mốc phí = đích.

**So trước (22:38) / sau (23:41), SQL chỉ đọc:**

| | Trước | Sau |
|---|---|---|
| Số đơn theo ngày 23/09 → 18/12 (87 ngày) | 23.594, băm `589253bf68` | 23.594, băm `589253bf68` |
| Đơn tạo 23/08 → 23/09 | 13.451 | 13.451 |
| Sổ cái đơn tạo 24/09 → 21/11: số đơn / đã quyết toán | 12.268 / 12.173 | 12.268 / 12.173 |
| … Tổng giá trị SP / phí cố định / phí dịch vụ | 1.052.462.673 / 180.777.756 / 8.700.164 | giống hệt |
| … phí liên kết / thuế sàn / tiền về / lãi | 44.978.727 / 13.543.185 / 620.183.481 / 176.313.181 | giống hệt |
| Tổng đơn | 38.361 | 38.372 (11 đơn mới trong 1 giờ thử) |

Sổ cái của đơn tạo 23/08 → 23/09 KHÔNG chụp trước: các đơn này mới về tối nay (nút tay bản cũ chỉ kéo đơn, không kéo bản kê) nên pha phí lần này mới ghi phí thật cho chúng — số của đoạn đó có đổi, đúng chủ ý.

**Tổng chi phí:** khoảng 766 trang đơn + 477 lượt gọi phí ≈ 1.240 lượt gọi TikTok, 57,5 phút cho 120 ngày / 38.250 đơn. Không lượt nào quá 40 trang đơn; lượt phí dài nhất 64 lượt gọi (bộ đọc phí không dừng giữa một bản kê).

**Còn CHƯA kiểm sau ba gian:** Lazada; Shopee gian lớn (luật hẹp cửa sổ khi `get_order_list` vượt ngân sách); sập GIỮA một lượt; nút "Đồng bộ đơn" bấm qua giao diện production; tín hiệu HQ chưa mở xem; so `total_count`.

**Trạng thái để lại:** `HISTORY_CURSOR_CHANNELS` = 2 gian DarkMan + gian TikTok này, trên worker và web. `HISTORY_BACKFILL_MODE` chưa đặt → gian MỚI nối vẫn đi nhánh cũ (đọc tới hết một lượt).

### 10.18 BẬT CHUNG — 23:56 21/12/2026 (anh: "Bật chung")

**Đã làm.** Thêm biến `HISTORY_BACKFILL_MODE=cursor` trên worker `hubsell-worker-sg` (lưu + triển khai lại, lên 23:55) và web `hubsell-backend-sg` (lên 23:56). Không đổi mã, không push — cả hai vẫn chạy `8aa2f490`. Biến `HISTORY_CURSOR_CHANNELS` (3 gian đã thử) để nguyên, giờ thừa nhưng vô hại.

**Kiểm ngay sau khi lên (23:57, chỉ đọc):** tiến trình worker mới đọc được `HISTORY_BACKFILL_MODE=cursor`; không gian nào bị kéo vào nạp ngoài ý muốn (không gian nào có hạn nạp); 0 / 246 gian đang quét bị trễ quét nhanh quá 10 phút.

**Từ giờ đổi gì.**
- Gian MỚI nối (cả 3 sàn): nạp 90 ngày theo mốc, mỗi lượt tối đa 40 trang, mỗi lúc một gian.
- Nút "Đồng bộ đơn" của MỌI gian: trả lời ngay "đã xếp hàng", worker nạp 120 ngày ở nền (trước đây web tự đọc trong lúc khách chờ).
- Gian đang chạy bình thường: không đổi gì, không gian nào tự mở lại mốc.

**Một gian đang treo cờ:** 1 gian Shopee ở trạng thái mất kết nối còn cờ `historyBackfillPending` (nối 27/09). Worker không nhặt gian mất kết nối; khi khách nối lại, gian này sẽ nạp theo nhánh mốc.

**Đường lui:** xóa biến `HISTORY_BACKFILL_MODE` ở worker + web rồi triển khai lại (khoảng 2 phút). Gian đang nạp dở theo mốc sẽ được nhánh cũ nạp lại từ đầu một lượt (cờ còn bật) — không mất đơn, chỉ tốn lượt gọi. Riêng pha phí: `HISTORY_FEES_ONESHOT=1`.

**Phải soi khi có gian mới nối đầu tiên của từng sàn** (nhật ký worker, tìm theo mã gian): Lazada chưa có gian nào chạy nhánh mốc; Shopee mới chạy trên gian nhỏ (2.868 đơn) — luật hẹp cửa sổ khi vượt 40 trang chưa chạm thật. Dấu hiệu xấu: dòng "stalled", hoặc tín hiệu HQ "Nạp lịch sử gian mới" (mốc đứng quá 2 giờ).
