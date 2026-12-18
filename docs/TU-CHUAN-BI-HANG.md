# Tự chuẩn bị hàng theo gian (04/11/2026)

**Nguồn yêu cầu:** khách xin nút Bật/Tắt để Hubsell tự bấm "Chuẩn bị hàng" thay họ. Anh Trung chốt 04/11 tối: công tắc **theo gian**, popup cảnh báo khi bật, **chỉ chuẩn bị hàng** (đơn sang Đã xử lý · Chưa in phiếu), không in. Đơn hủy khách bắt ở bước quét Chờ đóng gói ([DONG-GOI-BAN-GIAO.md](DONG-GOI-BAN-GIAO.md)).

Câu trên popup (anh chốt 04/11): *"Hệ thống sẽ tự chuẩn bị hàng 30 phút 1 lần. Khách hàng cần cân nhắc xử lý đơn hỏa tốc và sản phẩm hết hàng."*

> **HIỆN TRẠNG 12/12/2026 — chạy theo sự kiện, TRÊN PRODUCTION từ 20:58 12/12 (`d24bc527`)** (mục 9). Đơn về là làn được đánh thức, chạy sau khoảng gom 60 giây; lượt quét 30′ còn lại làm lưới. Câu popup ở máy đã đổi thành *"…ngay khi có đơn mới, thường sau 1–2 phút…"* — em soạn, **anh duyệt 12/12 tối** ("Duyệt, commit đi"). Đường lui: `AUTO_ARRANGE_ON_EVENT=0` trên Render.

## 1. Vì sao không viết một vòng lặp riêng

Tổng số lệnh gọi sàn không tăng so với bấm tay (cùng số đơn), nhưng hai chỗ dễ sinh lỗi ở quy mô:

- **Dồn giờ ngày sale:** mọi gian bật tự động tới hạn cùng lúc → hàng trăm gian gọi sàn trong một phút, đúng lúc sàn đang quá tải. Cần làn theo gian + lệch nhịp ngẫu nhiên + thuê bao có nhịp tim.
- **Chồng lượt máy/người:** máy và người cùng chuẩn bị một đơn → Shopee trả "not eligible for rescheduling" (sự cố 15/10). Cần khóa đơn đang trong mẻ RUNNING, chung cho cả hai đường.

Nên tính năng này **đứng trên khối đã có**, không dựng mới:

| Khối | Dùng vào việc gì |
|---|---|
| `services/sync-lanes.ts` (làn, `FOR UPDATE SKIP LOCKED`, thuê bao + nhịp tim) | Hàng việc "gian nào tới hạn chuẩn bị"; làn mới `fulfill`, số luồng riêng |
| `services/fulfillment/batch-runner.ts` (mẻ 50 Shopee/TikTok, Lazada từng đơn, nhịp tim, `fulfillment_batches`) | Gọi sàn và ghi PROCESSED đúng một luật với nút bấm tay |
| `findLiveRunningBatches` + `splitByRunningBatches` | Khóa chồng hai chiều: máy bỏ qua đơn người đang bấm, người bỏ qua đơn máy đang chạy |
| `services/notifications.ts` | Chuông một lần/ngày/gian khi có đơn máy không làm được |

Chạy ở **worker** (`HUBSELL_ROLE=worker`), không ở web.

## 2. Dữ liệu (migration `20261104230000_auto_arrange`)

| Cột / dòng | Nghĩa |
|---|---|
| `Channel.autoArrangeEnabledAt` | null = tắt. Nguồn cho giao diện. |
| `sync_cursors` dòng `stream = "auto-arrange"`, `lane = "fulfill"` | Hàng việc cho worker (cùng khuôn lát 2 đọc đơn). Bật = upsert, tắt = xóa, trong một giao dịch với cột trên. `stream = "auto-arrange-shadow"` = chạy bóng (chỉ log, không gọi sàn) — ghi danh bằng SQL, không có giao diện. |
| `Order.autoArrangeTriedAt` / `autoArrangeAttempts` | Lần máy thử gần nhất + số lần sàn báo "chưa sẵn sàng". Đơn mới thử lại sau ≥ 30′ kể từ lần trước, tối đa 6 lần. |
| `Order.autoArrangeBlockedAt` / `autoArrangeBlockedReason` | Lỗi cứng từng đơn: máy không thử nữa, tab Chờ xử lý hiện nhãn + lý do để người làm tay. |
| `FulfillmentBatch.source` MANUAL / AUTO | Tra soát: lượt nào do máy. |
| Chỉ mục một phần `Order_auto_arrange_pending_idx (channelId, createdAt) WHERE shippingStatus = 'PENDING'` | Tập Chờ xử lý của một gian nhỏ; máy quét tập này mỗi lượt. |

Bật lại công tắc = xóa cờ thử/chặn của mọi đơn Chờ xử lý trong gian (làm mới từ đầu).

## 3. Một lượt của một gian (`workers/auto-arrange-lane.ts`)

1. Gian không ACTIVE / ngủ đông / đã tắt công tắc → không gọi sàn; đã tắt mà còn dòng → tự xóa dòng.
2. Lấy đơn Chờ xử lý của gian (chỉ mục trên), rồi hàm thuần `selectAutoArrangeCandidates` (`lib/auto-arrange.ts`) quyết từng đơn:

| Đơn | Máy làm gì | Vì sao |
|---|---|---|
| Chưa thanh toán | Bỏ qua, không gọi sàn, không đếm | Sàn không cho; webhook báo đã trả là lượt sau tự vào |
| Khách đang xin hủy | Bỏ qua | Người phải trả lời sàn trước |
| **Hỏa tốc** | **Bỏ qua, để người làm** | Hãng tới lấy trong vài giờ, phải chọn khung giờ và có hàng sẵn — đúng câu cảnh báo trên popup. Đổi thành "làm trước" chỉ cần sửa một dòng |
| **Shopee, chưa rõ hãng** (tên trống / "Đang Điều Phối ĐVVC") — từ 09/11 | **Chờ**, không gọi sắp xếp, không đếm lần; lượt nào cũng hỏi lại sàn tên hãng (mục 3.1) | Chưa rõ hãng = chưa chứng minh được không phải hỏa tốc |
| Đã bị chặn (lỗi cứng) | Bỏ qua tới khi bật lại công tắc | Không thử lại vô hạn |
| Đã thử ≥ 6 lần hoặc thử < 30′ trước | Bỏ qua | Giãn nhịp, có trần |
| Đang nằm trong mẻ RUNNING (người đang bấm) | Bỏ qua | Khóa chồng |
| Còn lại, cũ nhất trước, tối đa N đơn/lượt | Đem đi chuẩn bị | N = 150 (3 mẻ Shopee/TikTok), 40 với sàn đi từng đơn (Lazada) |

3. Luồng bóng: log `[auto-arrange] … bóng: sẽ chuẩn bị N đơn` rồi hẹn 30′. Luồng thật: `runFulfillmentBatchNow` (mẻ chạy ngay trong worker, chờ xong, `source = AUTO`, lựa chọn pickup/dropoff = mặc định gian đã lưu khi bấm tay; chưa có → PICKUP như nút bấm tay).
4. Phân loại từng đơn sàn từ chối (`classifyArrangeFailure`):

| Nhóm | Dấu hiệu | Máy làm gì |
|---|---|---|
| **E. Cả gian** | mất kết nối, thiếu quyền, 429, quá hạn, sàn 5xx, chưa cấu hình | Không đánh dấu đơn; mất kết nối → hẹn 60′, còn lại 5′ |
| **B. Chưa sẵn sàng** | "not ready", "chưa sẵn sàng", "pending", "try again" | `autoArrangeAttempts + 1`, `triedAt = now`; chạm 6 lần → đánh chặn với lý do "sàn chưa cho chuẩn bị sau 6 lần" + chuông |
| **D. Lỗi cứng** | mọi lỗi khác (địa chỉ, sàn từ chối, "not eligible") | `autoArrangeBlockedAt/Reason`; chuông |
| **C. Sàn nhận nhưng cấp mã trễ** | không phải lỗi | Đơn đã PROCESSED, "Chưa in phiếu"; luồng in tự hỏi mã. Máy không gọi lại |

Chuông: type `auto-arrange`, mục mới "Tự chuẩn bị hàng" nhóm Đơn hàng (tắt được); tiêu đề cố định theo gian nên một chuông chưa đọc/ngày/gian; link `/orders?tab=pending`.

5. Hẹn lượt kế: còn đơn chưa tới lượt (quá N) → `0` (tới hạn ngay, xếp sau gian chờ lâu hơn); hết → 30′ ± 3′ ngẫu nhiên (lệch nhịp giữa các gian). Lỗi ném ra → 5′.

Không giữ trạng thái ở biến tiến trình: cờ, số lần, thuê bao đều trong DB (worker khởi động lại không mất gì).

### 3.1 Sự cố 09/11/2026: máy chuẩn bị cả đơn hỏa tốc — đơn Shopee chưa rõ hãng thì chờ

**Anh Trung báo 09/11 sáng:** tự chuẩn bị hàng đã chuẩn bị cả đơn hỏa tốc, trong khi chốt 04/11 là hỏa tốc để người làm.

**Số prod (SQL chỉ đọc, 09/11 ~08:30):** trong các mẻ `source = 'AUTO'` 6 ngày gần nhất có 2 đơn Shopee "SPX Instant" của gian ANO Official Store:

| Mã đơn | Đơn về (giờ VN) | Máy chuẩn bị |
|---|---|---|
| `261108PF8GKH0B` | 00:38 08/11 | sau 46 giây |
| `261109S4UPRA7X` | 02:10 09/11 | sau ~3 phút |

**Nguyên nhân (suy luận, chưa chứng minh trực tiếp — DB không lưu tên hãng tại lúc chuẩn bị):** máy nhận diện hỏa tốc bằng `shippingCarrierName`. Đơn Shopee vừa về có lúc chưa kèm `shipping_carrier`; luật cũ coi "không có tên" là "không phải hỏa tốc" (test cũ ghi rõ ý này) nên đem đi luôn, lượt đồng bộ sau mới điền "SPX Instant". Bằng chứng phụ: cùng lúc đó prod có 45/316 đơn Shopee đã thanh toán đang Chờ xử lý không có tên hãng (11 gian), 2 đơn tên "Đang Điều Phối ĐVVC"; 11 đơn SPX Instant đã có tên thì luật chặn đúng.

**Sửa (anh: "Sửa đi"):**

1. **Luật** (`lib/auto-arrange.ts`): lý do bỏ qua mới `carrier_unknown` ("chưa rõ hãng"), xét sau hỏa tốc, trước đã chặn. Chỉ bật cho sàn `carrierNameRequired` = **Shopee**. `isCarrierUnknown` = tên trống hoặc chứa "điều phối".
2. **Hỏi lại tên hãng** (`integrations/shopee/carrier-names.ts`, làn gọi trước khi chọn đơn): đơn đã thanh toán, không xin hủy, chưa rõ hãng → **một** lệnh `get_order_detail` cho tối đa 50 đơn cũ nhất, chỉ xin `shipping_carrier,checkout_shipping_carrier`. Tên dùng = hãng sàn đã gán; chưa có thì kênh khách chọn lúc đặt. Ghi xuống `shippingCarrierName` rồi mới áp luật hỏa tốc. Vẫn chưa rõ / hỏi lỗi → đơn chờ lượt sau. Luồng bóng không hỏi.

| Quyết định | Vì sao |
|---|---|
| Chưa rõ hãng thì **chờ vô hạn**, không chặn, không chuông | Chặn là máy thôi hẳn đơn đó dù lát sau sàn trả tên đơn thường. Đơn vẫn nằm ở Chờ xử lý cho người thấy |
| Số lệnh gọi thêm: 0 khi gian không có đơn chưa rõ hãng; **tối đa 1 lệnh đọc / lượt / gian** (30′) khi có | 50 = trần order_sn một lệnh `get_order_detail` |
| `checkout_shipping_carrier` chỉ xin ở lệnh hỏi lại này, **không** thêm vào `ORDER_DETAIL_FIELDS` của đồng bộ chung | **Chưa soi payload thật** của trường này (không đọc được tài liệu Shopee, DB local không có gian Shopee thật). Sàn từ chối tham số → tự hỏi lại chỉ `shipping_carrier`. Sai giả thuyết thì chỉ lệnh hỏi lại bị ảnh hưởng, đồng bộ đơn của mọi khách không đổi |
| Kênh khách chọn chỉ là **tên tạm**: chỉ ghi khi ô tên còn trống, không suy ra enum `carrier` | "Nhanh" → `carrierFromName` ra KHAC, mà enum chỉ điền một lần; hãng thật về sau vẫn đè tên |
| Chỉ Shopee | TikTok ghi tên phương thức lúc tạo đơn (prod: 3/3.333 đơn không tên). Lazada: prod không có đơn Chờ xử lý để đo — **chưa kiểm**. Hai sàn này chưa có đường hỏi lại tên nên bật luật là đơn không tên kẹt hẳn |

**Soi sau khi lên prod** — log worker, tìm `chưa rõ hãng`:

```
[auto-arrange] SHOPEE "…": N đơn chưa rõ hãng, hỏi sàn N → biết M (hãng a, kênh khách chọn b): hãng "SPX Express", kênh khách chọn "Hỏa Tốc"
```

- `kênh khách chọn b` > 0 kèm tên kiểu "Hỏa Tốc" / "Nhanh" → giả thuyết về `checkout_shipping_carrier` đúng; khi đó có thể đưa trường này vào đồng bộ chung để huy hiệu Hỏa tốc + chuông đơn mới bắt được sớm (việc riêng, chưa làm).
- Dòng `Shopee từ chối checkout_shipping_carrier` → trường không dùng được, bỏ.
- `biết 0` lặp nhiều lượt trên cùng số đơn → Shopee không trả tên cho nhóm đơn đó; xem đơn cụ thể rồi mới quyết (đừng tự thêm ngưỡng "quá X phút thì coi là đơn thường").

Test: 4 ca thuần mới (`auto-arrange.test.ts`), 5 ca làn trên DB (`auto-arrange-lane-db.test.ts`), 7 ca hỏi lại tên (`shopee-carrier-names.test.ts`). Chưa chạy với sàn thật.

## 4. Dung lượng (số tự chọn, đổi bằng env)

| Env | Mặc định | Nghĩa |
|---|---|---|
| `AUTO_ARRANGE_LANE` | 1 | `0` = không chạy làn |
| `LANE_FULFILL_CONCURRENCY` | 2 | số gian chuẩn bị song song mỗi tiến trình worker |
| `AUTO_ARRANGE_INTERVAL_MS` | 1.800.000 | nhịp lượt quét LƯỚI khi gian đã hết đơn (từ 12/12: đơn về thì chạy theo sự kiện, mục 9 — ⛔ đừng hạ số này để "chạy liên tục") |
| `AUTO_ARRANGE_ON_EVENT` | 1 | `0` = tắt đánh thức theo sự kiện, về đúng bản 30′ (đổi env, không cần deploy mã) |
| `AUTO_ARRANGE_GATHER_MS` | 60.000 | khoảng gom: đơn về → lượt chạy sau ngần này; đơn về tiếp trong khoảng đó đi chung lượt. Sàn dưới 5.000. **Tự chọn** |
| `AUTO_ARRANGE_RETRY_MS` | 1.800.000 | đơn "chưa sẵn sàng" cách bao lâu mới thử lại (trước dùng chung `INTERVAL_MS`) |
| `AUTO_ARRANGE_CARRIER_RECHECK_MIN_MS` | 120.000 | sàn dưới của nhịp hỏi lại tên hãng Shopee cho đơn mới. **Tự chọn** |
| `AUTO_ARRANGE_MAX_PER_RUN` | 150 | trần đơn một lượt (sàn có API mẻ) |
| `AUTO_ARRANGE_MAX_PER_RUN_SEQ` | 40 | trần một lượt với sàn đi từng đơn |
| `AUTO_ARRANGE_MAX_ATTEMPTS` | 6 | số lần "chưa sẵn sàng" trước khi chặn |

Ước lượng gian 4.000 đơn/ngày: ~85 đơn mỗi 30′ → một lượt 2 mẻ Shopee (~10 s). Worker prod 1 nhân 2 GB: mẻ giữ RAM theo số đơn một lượt (≤150 dòng), không theo gian.

## 5. API + giao diện

- `POST /api/channels/:id/auto-arrange {enabled}` (chủ shop): từ chối gian OFFLINE, gian chưa nối API hoặc đã ngắt. Giao dịch: cột + dòng làn + xóa cờ đơn.
- ~~Trang Kênh bán: công tắc trên dòng gian~~ — **05/11 anh chuyển về trang Đơn hàng** (mục 5.1). Trang Kênh bán không còn công tắc.
- Trang Đơn hàng, tab Chờ xử lý: đơn bị chặn hiện nhãn "Máy không tự chuẩn bị được", trỏ chuột thấy lý do.

### 5.1 Nút "Tự chuẩn bị hàng" trên trang Đơn hàng (05/11/2026)

**Anh yêu cầu:** chuyển nút bật tự chuẩn bị hàng về Đơn hàng; bấm vào hiện popup các gian hàng để bật hoặc tắt. Vị trí anh khoanh: hàng công cụ của bảng đơn, ngay trước Chế độ xem / Cột.

- `components/orders/auto-arrange-dialog.tsx` (`AutoArrangeButton`); `auto-arrange-switch.tsx` ở Kênh bán đã xóa. `DataTable` thêm prop `toolbarActions` (nút riêng của trang, bên phải, trước Chế độ xem).
- Nút: "Tự chuẩn bị hàng" + viên **bật / tổng gian bật được** (xanh khi có gian đang bật). Chỉ chủ shop thấy (API `requireAdmin`).
- Popup: mỗi gian một dòng — huy hiệu sàn · tên gian · công tắc. Gian chưa nối API / đã ngắt vẫn liệt kê, thay công tắc bằng lý do, để khách không tưởng gian bị mất. Kênh offline không liệt kê.
- Gạt bật → **cùng hộp** đổi sang màn xác nhận (câu anh chốt 04/11 + ba ý), nút Quay lại / Bật; không chồng hộp thứ hai. Gạt tắt → tắt ngay.

| Quyết định | Vì sao |
|---|---|
| Chỉ hiện ở tab Tất cả và Chờ xử lý (em tự chọn, chờ anh xem) | Máy chỉ đụng đơn Chờ xử lý; cùng tinh thần anh chốt cho cụm Thống kê / Quét đóng gói |
| Tab trống vẫn vẽ hàng nút | Chờ xử lý trống là chuyện thường khi máy đã chuẩn bị hết — vẫn phải tắt được |
| Đọc chung bộ đệm `qk.channels()` với bộ lọc sàn | Không thêm lượt gọi API lúc tải trang; đổi xong làm mới bộ đệm |
| Giữ bước xác nhận khi bật | Bật là máy gọi sàn ngay lượt đầu cho mọi đơn chờ của gian — gạt nhầm phải có một nhịp dừng |

Kiểm local demo (2 gian seed tạm thành đã nối API): nút đúng 2 tab, 4 tab kia không có; bật → xác nhận → toast → viên 1/2; tắt → 0/2; tên gian 80 ký tự cắt gọn, đo JS 0 phần tử tràn hộp; 1280 ba nút cùng hàng, trang không tràn ngang; tối bật thật qua nút giao diện; tab trống còn nút; trang Kênh bán 0 công tắc. Chưa thử: tài khoản nhân viên (nút phải ẩn), shop rất nhiều gian (danh sách cuộn trong hộp, cao tối đa 60vh).

## 6. Kế hoạch đưa lên

1. Push backend + web (công tắc mặc định tắt, không gian nào có dòng làn → worker chỉ hỏi DB 5 s/lần).
2. Ghi danh **bóng** một gian thật bằng SQL (mục 7), đọc log `[auto-arrange]` 1–2 ngày: số đơn máy "sẽ" chuẩn bị có khớp số người bấm tay không, có đơn nào bị chọn sai không.
3. Anh bật thật trên gian đó qua giao diện; theo dõi `fulfillment_batches` `source = 'AUTO'` + chuông.
4. Mở cho khách.

## 7. SQL vận hành (Supabase, chỉ dùng khi cần)

```sql
-- Ghi danh chạy BÓNG một gian (không gọi sàn)
INSERT INTO "sync_cursors" ("channelId","stream","cursorAt","windowMs","lane","dueAt","updatedAt")
VALUES ('<channelId>','auto-arrange-shadow', now() AT TIME ZONE 'UTC', 0, 'fulfill', now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
ON CONFLICT ("channelId","stream") DO NOTHING;
-- Rút bóng
DELETE FROM "sync_cursors" WHERE "channelId"='<channelId>' AND "stream"='auto-arrange-shadow';
-- Tắt khẩn MỌI gian (giữ cột để giao diện vẫn hiện bật; bật lại = gạt công tắc)
DELETE FROM "sync_cursors" WHERE "stream"='auto-arrange';
-- Lượt máy đã chạy
SELECT "createdAt","total","done",jsonb_array_length("confirmedIds") AS ok, jsonb_array_length("failed") AS failed, "error"
FROM "fulfillment_batches" WHERE "source"='AUTO' ORDER BY "createdAt" DESC LIMIT 20;
```

## 8. Hạn chế / để sau

- Hỏa tốc bỏ qua (mục 3) — nếu khách muốn máy làm cả hỏa tốc, cần cho chọn khung giờ lấy hàng theo gian trước.
- Nhận diện hỏa tốc vẫn dựa vào TÊN (không sàn nào có cờ). Shopee đã có lưới "chưa rõ hãng thì chờ" (mục 3.1); TikTok / Lazada chưa có.
- "Giao trong ngày" / "Next-day delivery" KHÔNG phải hỏa tốc (anh chốt 08/09) nên máy vẫn chuẩn bị.
- Không kiểm tồn kho trước khi chuẩn bị (chỉ biết tồn khi khách nối SKU; popup đã cảnh báo). Có thể thêm "bỏ qua đơn có SKU tồn khả dụng ≤ 0" khi có ca thật.
- Mẻ chưa đi qua cổng gọi sàn (Pha B) — như nút bấm tay. Khi luồng chuẩn bị hàng nối cổng thì máy hưởng theo.
- Mất thuê bao giữa lượt: mẻ đang chạy vẫn chạy tới xong (batch-runner không nhận tín hiệu hủy); lượt kế của gian bị gian khác nhặt sẽ bỏ qua đơn đang trong mẻ RUNNING nên không gọi trùng.
- Mobile: chưa có công tắc; chỉ web (nút ở trang Đơn hàng).

## 9. Chạy theo sự kiện (12/12/2026) — ĐÃ PUSH `d24bc527`, web production 20:58 12/12

**Anh hỏi 12/12:** trước để 30 phút, giờ để liên tục thì có ảnh hưởng gì, nhất là lượt gọi sàn / hạ tầng? → em trả lời "hạ tầng chịu được nhưng đừng hạ nhịp 30′, nên chạy theo sự kiện" → anh: **"Làm trên local"**.

### 9.1 Số đã đo trước khi làm

- **Production, chỉ đọc, 20:20 12/12:** 2 gian đang để công tắc bật — 1 Lazada (gói ngủ đông), 1 Shopee (đã ngắt kết nối); 0 đơn chờ. `fulfillment_batches` 7 ngày: **0 lượt AUTO**, 608 lượt bấm tay; 24 giờ: 147 lượt tay / 2.716 đơn. Tức hiện chưa khách nào thực dùng → đổi lúc này không đụng ai.
- **Lượt gọi sàn mỗi lượt máy (đếm từ mã):** Shopee k đơn, G nhóm vận chuyển = ⌈k/50⌉ đọc chi tiết + 2G (tham số + gửi mẻ) + ⌈k/50⌉ lấy mã vận đơn → 1 đơn = 4 lượt gọi; 85 đơn / 3 nhóm = 10. TikTok 3–6 / lượt. Lazada 2 / đơn. Lượt KHÔNG có đơn = 0 lượt gọi sàn (chỉ một câu đọc DB), trừ Shopee còn đơn chưa rõ hãng (1 lượt gọi hỏi tên / 50 đơn).
- **Vì sao không chỉ hạ `INTERVAL_MS`:** (a) số đó cũng là nhịp thử lại đơn "chưa sẵn sàng" → 6 lần thử cháy trong vài phút, đơn bị chặn oan; (b) cũng là nhịp hỏi lại tên hãng Shopee → mỗi gian mỗi phút một lượt gọi dù không có gì mới; (c) mỗi gian mỗi phút một câu đọc đơn dù không có đơn — ngược hướng "trả đĩa" của `KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.

### 9.2 Thiết kế

Không có vòng lặp mới, không bảng mới, không migration. Vẫn là dòng làn `sync_cursors` (stream `auto-arrange`), thêm ba ý:

1. **Đánh thức** (`services/auto-arrange-poke.ts`, `pokeAutoArrange`): chỗ ghi đơn của ba sàn (`upsertShopeeOrderTx`, TikTok `upsertOrderTx`, `upsertLazadaOrderTx` — dùng chung cho webhook lẫn quét lô) gọi sau khi ghi một đơn mà **máy làm được** (`orderWantsAutoArrange`: Chờ xử lý, đã thanh toán, không xin hủy, không hỏa tốc) ở gian **đang bật**. Với đơn đã có, chỉ gọi khi bản ghi đụng trạng thái / thanh toán / tên hãng / cờ xin hủy (`touchesAutoArrange`). Một câu `UPDATE` đúng một dòng theo khóa chính:
   - gian đang nghỉ xa → `dueAt = LEAST(dueAt, now + GATHER)`;
   - gian đã hẹn trong khoảng gom / đã tới hạn → **không ghi gì** (100 đơn về trong một phút = 1 lần ghi, 1 lượt chạy);
   - gian đang chạy (còn thuê bao) → chỉ đổi dấu `cursorAt`;
   - gian đang **lùi vì lỗi** (`lastStatus = 'backoff'`) → không kéo, để không dội sàn đang 429 / mất ủy quyền.
   Câu này chạy NGOÀI giao dịch ghi đơn, không chờ, lỗi chỉ ghi log — không bao giờ làm chậm hay hỏng việc ghi đơn.
2. **Trả việc có xét dấu** (`autoArrangeLeaseStore.release`): đầu lượt làn đọc `cursorAt`; cuối lượt nghỉ bình thường, câu trả việc so `cursorAt` ngay trong `UPDATE` — khác tức có đơn về **giữa lúc đang chạy** → hẹn lại sau khoảng gom thay vì ngủ 30′. Nguyên tử trong một câu nên không có khe hở giữa "đọc xong danh sách đơn" và "trả việc". Lượt lùi (lỗi, 429, mất ủy quyền, bỏ qua kiểm lại) trả việc với `lastStatus = 'backoff'` và giữ đúng hẹn lùi.
3. **Tách ba nhịp trước dùng chung một số:** lượt quét lưới (`INTERVAL_MS` 30′ ± 3′) · thử lại đơn chưa sẵn sàng (`RETRY_MS` 30′, không đổi so với trước) · hỏi lại tên hãng Shopee: đơn **mới** (tuổi < 30′) hỏi ở mọi lượt và hẹn hỏi lại theo **tuổi đơn** (2′, 4′, 8′, 16′… — `carrierRecheckDelayMs`), đơn **cũ** hỏi tối đa 30′ một lần (ghi `autoArrangeTriedAt` làm mốc hỏi — `carrierAskDue`). Hỏi lỗi mà không còn đơn nào để làm → lùi 5′.

Lượt quét 30′ GIỮ làm lưới cho các ca không có sự kiện: webhook rơi, và ba chỗ hạ cờ xin hủy **chưa gắn đánh thức** (`tiktok/cancel-requests.ts`, `lazada/returns-sync.ts`, `services/cancel-request-decide.ts`) — đơn khách rút yêu cầu hủy vẫn đi theo lượt 30′. Endpoint đơn giả lập `routes/webhooks.ts` cố ý không gắn.

**Đường lui:** `AUTO_ARRANGE_ON_EVENT=0` trên Render → về đúng hành vi 30′ (không cần deploy mã).

### 9.3 Kiểm (local, 12/12)

- `tsc` backend + frontend sạch, `npm run build` backend sạch, eslint tệp popup sạch.
- **72 ca xanh** ở ba tệp: `lib/__tests__/auto-arrange.test.ts` (luật thuần mới: đơn nào đánh thức, cột nào tính, hỏi tên hãng khi nào, hẹn hỏi lại), `workers/__tests__/auto-arrange-lane-db.test.ts` (đơn mới / cũ chưa rõ hãng, hỏi lỗi → lùi 5′, thử lại theo `RETRY_MS`), `services/__tests__/auto-arrange-poke-db.test.ts` (**mới**, DB dev, 22 ca: 8 câu đánh thức, 2 điểm gắn, 5 qua hàm ghi đơn Shopee thật, 6 trả việc, 1 `runLane` thật).
- 257 ca của 21 tệp cũ đụng hàm ghi đơn ba sàn / kho / webhook / làn: xanh.
- **Chạy cả vòng trên DB local, sàn giả lập** (`FULFILLMENT_FAKE=1`, làn thật + hàm ghi đơn Shopee thật + mẻ thật; kịch bản tạm ở scratchpad, không commit):

| Ca | Kết quả |
|---|---|
| Gian vừa bật, không đơn | về nghỉ, hẹn lượt quét ~32′ |
| 1 đơn về lúc gian nghỉ | lượt kế kéo về 59,5 s; đơn sang Đã xử lý sau **67,5 s** |
| 3 đơn về cách nhau 10 s | **1 mẻ 3 đơn**; chờ 68 / 58 / 48 s |
| Đơn về giữa lúc lượt đang chạy | log "có đơn về trong lúc chạy → chạy lại sau 60 giây"; đơn đó xong sau 67 s (bản cũ: chờ tới 30′) |
| Đơn hỏa tốc về | không kéo lượt, đơn vẫn Chờ xử lý |

  Tổng 4 mẻ cho 7 đơn. Thời gian chờ ≈ 60 s gom + ≤ 5 s làn hỏi DB + thời gian sàn giả lập trả lời.
- Popup soi trên local sáng + tối (2 màn); gian demo bật tạm thành "đã nối API" để mở màn xác nhận rồi đã trả lại; **không bấm Bật**.

### 9.4 Chưa làm / chưa kiểm — nói thẳng

- **Chưa chạy với sàn thật**, chưa chạy bóng trên prod. Số "1–2 phút" là số local với sàn giả lập; trên prod còn cộng độ trễ webhook của sàn và thời gian sàn trả lời mẻ.
- Chỗ gắn ở TikTok và Lazada chỉ có `tsc` + các bộ test ghi đơn cũ chạy qua (không vỡ); **chưa có ca test riêng** khẳng định "đơn TikTok / Lazada về → làn được đánh thức" như đã có cho Shopee.
- `GATHER_MS` 60 s, sàn hỏi lại tên hãng 2′: **em tự chọn**, chưa có số prod để căn.
- Hai câu chữ trên popup là em soạn thay câu anh chốt 04/11 — anh đã duyệt 12/12 tối.
- Chưa mô phỏng tải nhiều gian cùng lúc. Tính tay: mỗi đơn về thêm tối đa 1 câu `UPDATE` một dòng theo khóa chính (đa số là 0 dòng); mỗi gian tối đa 1 lượt / phút khi đơn về liên tục, làn vẫn chạy 2 gian song song mỗi tiến trình. Gian 4.000 đơn / ngày: tối đa ~1.440 lượt / ngày thay vì 48, mỗi lượt vẫn chỉ gọi sàn theo số đơn thật có → tổng lượt gọi sàn tăng chủ yếu ở phần cố định mỗi mẻ (Shopee: 2 lượt / nhóm vận chuyển / mẻ).
- App mobile không đổi (không có công tắc này trên app).

### 9.5 Lên production (12/12 tối)

- Push `d24bc527` 20:56 (anh: "em push luôn nhé"); web `/health` = `d24bc527` lúc 20:58:20.
- Worker (dịch vụ riêng, `/health` không nói được): soi dòng làn bằng SQL chỉ đọc. 20:56 hai dòng `auto-arrange` đều `lastStatus` NULL; **21:31 dòng gian Shopee (đã ngắt) đã chạy lượt 21:29 và ghi `lastStatus = 'backoff'`, hẹn lại 22:29** — đúng nhánh "gian không chạy được → kiểm lại sau 1 giờ" của mã mới → worker đã nhận bản mới. Dòng Lazada (ngủ đông) tới lượt 21:56, chưa soi.
- **Chưa có đơn thật nào đi qua đường đánh thức** — production không có gian sống nào bật công tắc. Lần đầu có gian bật: đọc log `[auto-arrange]` của gian đó + `fulfillment_batches` `source = 'AUTO'` (mục 7), so thời gian từ lúc đơn về tới lúc sang Đã xử lý.
