# Sổ cái đơn — thiết kế giai đoạn 1 của kiến trúc quy mô triệu đơn

Ngày lập: 30/09/2026. Người lập: Claude (Lead Dev). Tệp gốc: `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` (mục 6.1, anh Trung duyệt hướng 30/09/2026).

Trạng thái: **bước 1 đã viết xong, đã chạy thử trên DB local (30/09/2026 tối): migration áp sạch, 12 test tích hợp qua, 7.570 đơn tính trong 8 giây (~960 đơn/giây), đối soát 1.000 dòng lệch 0, so khớp SUM trong DB với tính lại trong RAM khớp từng đồng cho cả 3 chủ shop.** Chưa push, chưa đụng prod. Mục 8 là việc còn lại để đưa lên prod.

---

## 1. Sổ cái giải quyết việc gì

Hôm nay mọi báo cáo tài chính (Báo cáo dòng tiền, Lãi/Lỗ, Tổng quan, Thuế, Lãi/Lỗ theo SKU, KOC, biên lãi quảng cáo) đều làm cùng một việc: kéo từng đơn kèm dòng hàng, sổ kho và bản kê đối soát lên server, chạy `computePnlRow` cho từng đơn, rồi cộng trong RAM. Đó là khuôn lỗi K1 (cộng trong bộ nhớ server): buộc phải có trần, và trần đã làm sai số tháng 8 (13,19 triệu thay vì 34,29 triệu). Với shop 300.000 đơn/tháng, cách này không chạy nổi dù có bỏ trần.

Sổ cái đổi lại thứ tự: **tiền của mỗi đơn được tính đúng một lần, ghi xuống database; báo cáo chỉ còn là một câu SUM.** Công thức vẫn là `computePnlRow` (không viết lại bằng SQL), nên số không thể lệch với những gì trang Lãi/Lỗ đang hiển thị.

Ba tính chất phải giữ, và cách giữ:

| Tính chất | Cách giữ |
|---|---|
| Sổ luôn đúng, không phụ thuộc lập trình viên nhớ gọi hàm | Trigger ở database đánh dấu "cần tính lại" khi đơn, dòng hàng, bản kê, sổ kho hay giá vốn sản phẩm đổi. Bao trùm cả các script vá giá vốn hàng loạt ghi thẳng bằng SQL |
| Số trong sổ tươi trong vài giây | Worker nhặt dòng bị đánh dấu theo lô, tính lại, ghi. Báo cáo còn tự tính nốt dòng bẩn trong kỳ của mình trước khi cộng |
| Hệ thống tự phát hiện sai lệch trước khách | Mỗi đêm lấy mẫu đơn, tính lại từ dữ liệu gốc, so với sổ; lệch là ghi bảng đối soát và tự đánh dấu tính lại. Số dòng bẩn tồn, dòng lạc mảnh, kết quả đối soát hiện trên HQ |

---

## 2. Cấu trúc

### 2.1. Bảng `order_ledger` (mỗi đơn một dòng)

Phân mảnh theo THÁNG trên `createdDate` (ngày tạo đơn theo giờ Việt Nam). Khóa chính `(createdDate, orderId)` vì Postgres buộc khóa của bảng phân mảnh phải chứa khóa phân mảnh; ngoài ra có chỉ mục riêng trên `orderId` để tra một đơn không phải quét mọi mảnh.

| Nhóm cột | Nội dung |
|---|---|
| Định danh | `orderId`, `createdDate`, `channelId`, **`ownerId`** (chủ shop, cột trực tiếp, hết vòng qua bảng gian), `channelName`, `orderCode` |
| Ba trục ngày | `createdAt` + `createdDate`, `deliveredAt` + `deliveredDate`, `settledAt` + `settledDate`. Khóa ngày theo giờ VN để nhóm theo ngày và lọc theo kỳ không phải đổi múi giờ lúc đọc |
| Trục lọc | `shippingStatus`, `returnStatus`, `isSettled`, `returnType`, và ba cờ tính sẵn theo `lib/finance-definitions.ts`: `countsAsRevenue`, `isReturning`, `isLoss`; `missingCostPrice` (từ sổ **v4** 04/11/2026: chỉ bật khi có dòng giá bán > 0 mà giá vốn ≤ 0 — quà tặng 0 đ không tính; báo cáo tài chính chỉ ĐẾM cờ này để nhắc nhập giá vốn, lợi nhuận cộng mọi đơn như giá vốn 0; quảng cáo vẫn gạt đơn có cờ); đếm `itemCount`, `totalQuantity`, `returnedQuantity` |
| Tiền (29 cột, DECIMAL 14,2) | Đúng tên trường của `computePnlRow`: `revenueGross`, `sellerVoucher`, `actualRevenue`, `platformSubsidy`, 5 cột vận chuyển, 6 cột phí, `platformTax`, `refundedAmount` (+ `refundEstimated`, `refundSource`), `returnedCostAtSale`, `recoveredCost`, `costSnapshot`, `netRevenue`, `actualPayout`, `platformRevenue`, `platformDeduction` (= giá trị đơn − doanh thu sàn), `profit`, `profitAfterTax`, và 3 khoản thất thu đơn hoàn (`computeReturnLoss`) |
| Sổ sách của sổ | `formulaVersion` (0 = dòng nháp chưa tính), `computedAt`, `dirtyAt` (≠ NULL = cần tính lại), `dirtyReason`, `claimedAt` (worker đang cầm) |

Không lưu: thuế bổ sung (tính trên tổng kỳ), tên gian, mã SKU kho, tên khách, hãng vận chuyển. Ba thứ đầu theo thiết kế gốc; hai thứ sau là trường hiển thị, trang danh sách đọc từ bảng đơn khi cần 20–100 dòng của trang hiện tại.

### 2.2. Bảng `order_line_ledger` (mỗi dòng hàng một dòng)

Cùng cách phân mảnh, khóa `(createdDate, orderItemId)`. Ngoài số riêng của dòng (`quantity`, `price`, `costPriceAtSale`, `lineGross`, `lineCost`, `costSnapshot` đã thu hồi, `recoveredCost`, `recoveredQuantity`), tiền của đơn được **phân bổ xuống dòng theo tỷ trọng giá trị dòng** và lưu sẵn: `revenueGross`, `actualRevenue`, `platformRevenue`, `platformDeduction`, `refundedAmount`, `feeGmvMax`, `profit`, `profitAfterTax`, kèm `share`. Đây đúng là cách `/sku-pnl`, biên lãi quảng cáo Shopee và hòa vốn TikTok đang phân bổ, nên ba nơi đó chuyển sang cộng từ bảng này không đổi con số.

Làm tròn: từng khoản làm tròn 2 số lẻ, phần dư dồn về dòng lớn nhất, nên Σ dòng của một đơn = đơn từng xu (có test). Đơn toàn dòng giá 0 (quà tặng) chia đều thay vì bỏ rơi tiền.

### 2.3. Bảng `order_ledger_audit`

Mỗi lượt đối soát đêm một dòng: số mẫu, số lệch, số dòng bẩn tồn, số dòng bẩn quá 10 phút chưa ai tính, số dòng rơi vào mảnh DEFAULT, chi tiết lệch (tối đa 50 đơn). Trang HQ đọc bảng này ở giai đoạn 4; hiện đã có endpoint.

### 2.4. Phân mảnh

- Mảnh `order_ledger_YYYY_MM` từ tháng của đơn cũ nhất tới 3 tháng sau hôm nay; worker tạo thêm mỗi đêm. Mảnh mới tự bật RLS (Supabase yêu cầu từ 30/09).
- Mảnh `order_ledger_default` hứng mọi ngày ngoài dải để **không bao giờ mất dòng** vì một đơn có ngày lạ. Bảng đối soát đếm mảnh này, phải luôn bằng 0.
- Khi cần tạo mảnh cho tháng mà DEFAULT đang giữ dòng (Postgres từ chối tạo thẳng), hàm `order_ledger_create_month_partition` tạo bảng rời, dời dòng sang, rồi ATTACH. Không kẹt bảo trì vì một dòng lạc.
- Đơn đổi `createdAt` sang tháng khác: trigger dời dòng sang mảnh đúng (Postgres cho phép UPDATE khóa phân mảnh); worker còn một bước "kéo về" phòng khi ghi đè trúng lúc dời. Có test.

### 2.5. Chỉ mục

`(ownerId, createdDate)`, `(channelId, createdDate)`, `(channelId, deliveredDate)`, `(channelId, settledDate)`, `(orderId)`, và chỉ mục một phần `(dirtyAt) WHERE dirtyAt IS NOT NULL` làm hàng đợi việc của worker (nhỏ dù sổ lớn). Bảng dòng hàng thêm `(productId)`, `(channelId, channelSku)`.

**06/11/2026 — đã ĐO, KHÔNG bỏ chỉ mục GIN trigram tìm mã đơn; hoãn tới giai đoạn 4.** Khi rà dung lượng database (PROGRESS phiên 06/11 chiều (11) + (12)) em từng viết migration bỏ `order_ledger_orderCode_trgm_idx`, rồi rút lại cùng ngày theo lời anh Trung ("chúng ta đang đi vá lẻ"): gỡ chỉ mục là việc của giai đoạn 4 "Vòng đời dữ liệu" (`docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 6.8 + phụ lục B), và chỉ mục này là quyết định "mô hình shop lớn" 30/09 (mục 9.3). Số đo prod 06/11 giữ lại để giai đoạn 4 quyết một lần cùng các chỉ mục khác:

- Chỉ mục nặng 137 MB, lớn nhất trong 12 chỉ mục của sổ đơn (611 MB chỉ mục trên 434 MB dữ liệu); bộ đếm cộng dồn 466 lượt quét. 137 MB bằng khoảng 16 giờ tăng trưởng của database lúc đo (~200 MB / ngày).
- Chủ shop lớn nhất (125.650 đơn / 90 ngày, `EXPLAIN ANALYZE` chỉ đọc; "không chỉ mục" mô phỏng bằng `("orderCode"||'') ILIKE`):

| Câu | Có chỉ mục | Không chỉ mục |
|---|---|---|
| Danh sách có tìm (50 dòng) | 28 ms | 758 ms |
| Tổng kết có tìm | 256 ms | 373 ms |
| Tổng kết KHÔNG tìm (chạy mỗi lần mở trang) | — | 373 ms nóng, 3.369 ms nguội |

- Ngoại suy tuyến tính (ƯỚC, chưa đo) cho shop 360.000 đơn / 90 ngày: danh sách có tìm ~2,2 giây khi không có chỉ mục — vượt tiêu chí "dưới 2 giây" của giai đoạn 1. Đây là lý do giữ chỉ mục.

**Chỉ mục rỗng (ước, chưa dựng lại):** ba chỉ mục `pkey`, `(orderId)`, `(ownerId, createdAt, orderId)` của sổ đơn đang ~100–170 byte / dòng, gấp đôi cỡ sạch ước tính (~45–85 byte) → ước ~150 MB; `pkey` + `(orderId)` của sổ dòng ước ~100 MB. Các chỉ mục hai cột theo ngày (~40 byte / dòng) không rỗng. Không dựng lại lúc này: chừng nào bản kê còn bị ghi lại mỗi giờ (đại tu lớp gọi sàn, mục 5e "Sau đơn") thì chỉ mục sẽ rỗng lại. Prod không có `pgstattuple` nên đây là ước theo byte / dòng.

---

## 3. Giữ sổ luôn đúng: trigger

Hàm `order_ledger_mark(orderId, reason, checkDate)`: chưa có dòng thì tạo dòng nháp (đủ cột định danh, `formulaVersion = 0`, `dirtyAt = now`), có rồi thì chỉ đặt `dirtyAt`. Các trigger gọi hàm này:

| Bảng | Khi nào | Ghi chú |
|---|---|---|
| `Order` | INSERT; UPDATE khi một trong 32 cột công thức đọc **đổi giá trị** | So ROW(OLD…) với ROW(NEW…) nên đồng bộ ghi lại đơn không đổi (288 lần/2 ngày) không sinh việc thừa. Đổi `createdAt` → dời mảnh |
| `OrderItem` | INSERT, DELETE; UPDATE khi số lượng/giá/giá vốn/trả hàng/sản phẩm đổi | Bắt cả script vá giá vốn hàng loạt |
| `lazada_order_settlements`, `tiktok_order_settlements` | mọi INSERT/UPDATE/DELETE | |
| `InventoryLog` | mọi thay đổi có `orderId` | Giá vốn đơn cũ không có dòng hàng đọc từ sổ kho |
| `Product` | `costPrice` đổi | Chỉ đánh dấu các đơn cũ **không có dòng hàng** từng trừ kho sản phẩm đó (đơn có dòng hàng dùng giá vốn snapshot) |

Không có trigger cho `Channel.userId` / `channelName` (không đổi trong nghiệp vụ). Xóa gian, xóa đơn: FK `ON DELETE CASCADE` xóa dòng sổ.

Chi phí: mỗi lần ghi đơn thêm một lệnh UPSERT nhỏ trên chỉ mục `(createdDate, orderId)`. Phải đo trên prod sau khi bật (mục 8 bước 6).

---

## 4. Worker tính lại (`workers/order-ledger.ts`)

- Mỗi 2 giây (`LEDGER_POLL_MS`) nhặt tới 500 dòng bẩn (`LEDGER_BATCH`), cũ nhất trước. Nhặt bằng `UPDATE … FROM (SELECT … FOR UPDATE SKIP LOCKED)` ghim `claimedAt` → **chạy được nhiều bản song song**, không xử lý đôi. Dòng bị cầm quá 10 phút thì bản khác nhặt lại (tiến trình chết giữa lô không kẹt việc). Mỗi lượt chạy tối đa 20 giây rồi nhả cho vòng sau.
- Đọc đơn kèm quan hệ (`LEDGER_INCLUDE` = tập `PNL_INCLUDE` + chủ shop), gọi `buildLedgerRows`, ghi theo lô 100 đơn/câu trong một transaction: kéo dòng về mảnh đúng nếu lạc, `INSERT … ON CONFLICT DO UPDATE` dòng đơn, xóa và ghi lại dòng hàng.
- **Không mất cập nhật**: khi ghi, `dirtyAt` chỉ được xóa nếu vẫn bằng mốc lúc nhặt (`IS NOT DISTINCT FROM`). Có thay đổi chen vào giữa lúc nhặt và lúc ghi thì mốc đã khác, dòng vẫn bẩn, lượt sau tính lại. Cột dùng `TIMESTAMPTZ(3)` (mili giây) để mốc đi qua JavaScript không mất số lẻ. Có test tích hợp.
- Lúc khởi động và mỗi đêm 03:00 giờ VN: tạo mảnh 3 tháng tới; đánh bẩn dần các dòng còn mang `formulaVersion` cũ (đổi công thức = tăng `LEDGER_FORMULA_VERSION` trong `lib/order-ledger.ts`, không sửa số bằng tay); đối soát mẫu 200 đơn (`LEDGER_AUDIT_SAMPLE`). Lịch sử phiên bản ghi ngay trên hằng số: v1 30/09, v2 + v3 29/10 (TikTok giá trị đơn + voucher shop), **v4 04/11/2026** (cờ thiếu giá vốn bỏ quà 0 đ — chỉ đổi cờ, tiền không đổi; tính lại nền ~40' giờ thấp điểm, theo dõi Disk IO Supabase).
- Tắt bằng `LEDGER_WORKER_OFF=1`. Khi tắt, sổ vẫn được đánh dấu; báo cáo dùng sổ tự tính nốt phần bẩn của kỳ mình cần.

Sức tải: một lô 500 đơn ≈ 5 truy vấn đọc (mỗi 100 đơn kèm quan hệ) + 5 transaction ghi. Ước 100–250 đơn/giây một worker, tức 1 triệu đơn/ngày ≈ 12 đơn/giây trung bình là 5–10% công suất một worker. Đỉnh sale gấp 10 lần vẫn dưới một worker; cần thêm thì chạy thêm bản (không sửa code).

---

## 5. Đọc từ sổ (`services/order-ledger.ts`)

- `ledgerSummary(scope, range, {axis})`: một câu SELECT với `SUM(cột) FILTER (WHERE nhóm)` cho 7 nhóm × 29 cột tiền + các số đếm. Nhóm định nghĩa MỘT lần ở `LEDGER_GROUPS` (`lib/order-ledger.ts`), vừa có điều kiện SQL vừa có hàm TS cùng nghĩa, có test bảo đảm hai vế cùng kết quả. Trục kỳ chọn được: ngày tạo (mặc định), ngày giao (thuế), ngày quyết toán. Lọc trên cả cột thời gian (đúng biên giờ VN) lẫn cột ngày (để Postgres cắt mảnh).
- `ensureLedgerFresh(scope, range)`: báo cáo gọi trước khi cộng, tính nốt tối đa 2.000 dòng bẩn trong kỳ; trả số còn lại để giao diện nói "X đơn đang chờ cập nhật" thay vì cộng thiếu trong im lặng (nguyên tắc 3).
- Chỉ cộng dòng có `formulaVersion` hiện tại: đổi công thức thì báo cáo tạm thiếu dòng chưa tính lại và báo số thiếu, không trộn hai công thức trong một kỳ.

Nhóm (cùng trục với tab Lãi/Lỗ và thẻ Báo cáo dòng tiền): tất cả; tính doanh thu (không hủy, không đang hoàn); hủy; đang hoàn; đã quyết toán; chờ quyết toán; đã giao. Ba nhóm đầu loại trừ nhau và cộng lại bằng tất cả.

---

## 6. Tự đối soát và quan sát

- `auditLedger(n)`: lấy mẫu n dòng đã tính ≥ 1 giờ (bảng nhỏ: `ORDER BY random()`; bảng > 200.000 dòng: `TABLESAMPLE`), tính lại từ đơn gốc, so 29 cột tiền (lệch ≥ 0,5 đồng) và 4 cờ. Lệch → ghi chi tiết, đánh bẩn để tự sửa, và là **dấu hiệu trigger hoặc worker có lỗ hổng, phải điều tra** chứ không chỉ sửa số.
- `ledgerStatus()`: tổng dòng, dòng đã tính, dòng bẩn, tuổi dòng bẩn cũ nhất, dòng đang bị cầm, dòng phiên bản cũ, dòng ở mảnh DEFAULT, số dòng hàng, danh sách mảnh, kết quả đối soát gần nhất.
- Endpoint HQ (quyền `hq.health`): `GET /api/admin/ledger/status`; `GET /api/admin/ledger/compare?ownerId&from&to&channelId&channelName&fresh=1` trả hai bản tổng (SUM trong DB và tính lại trong RAM từ đơn gốc) kèm chênh lệch từng nhóm × cột, thời gian mỗi bên; `POST /api/admin/ledger/audit`, `POST /api/admin/ledger/maintenance`, `POST /api/admin/ledger/recompute` (chỉ chủ nền tảng, có nhật ký).
- Script `scripts/ledger-backfill.ts`: `status`, `drain`, `mark`, `audit`, `compare`, `partitions` — chạy trên Render Shell của worker.

Giai đoạn 4 sẽ đưa các số này lên trang HQ Sức khỏe (độ trễ hàng đợi sổ, tỷ lệ lệch).

---

## 7. Những chỗ em đã cân nhắc và chọn khác

| Lựa chọn | Đã chọn | Vì sao không chọn cách kia |
|---|---|---|
| Công thức bằng SQL hay giữ TS | Giữ `computePnlRow` TS, worker gọi | Viết lại bằng SQL là có hai công thức (khuôn K6); mọi quyết định nghiệp vụ 3 tháng qua nằm trong hàm TS đã có test |
| Bảng hàng đợi riêng hay cờ trên dòng sổ | Cờ `dirtyAt` trên dòng + chỉ mục một phần | Một bảng ít hơn, "đơn có trong sổ chưa" và "cần tính lại chưa" là cùng một dòng; báo cáo lọc dòng bẩn trong kỳ bằng chính chỉ mục kỳ |
| Phân mảnh ngay hay để giai đoạn 4 | Ngay | Đổi bảng thường thành phân mảnh sau này phải chép lại toàn bộ dữ liệu và dừng ghi; giờ bảng còn trống nên miễn phí. Cái giá: khóa chính ghép và vài chỗ phải "kéo dòng về mảnh đúng" |
| Có mảnh DEFAULT không | Có | Không có thì một đơn ngày lạ làm lệnh ghi đơn thất bại (trigger lỗi). Cái giá: tạo mảnh mới phải quét DEFAULT (rỗng thì tức thì) và cần đường vòng dời dòng khi DEFAULT có dữ liệu — đã viết |
| Khóa ngày do trigger sinh (generated column) hay worker ghi | Worker ghi | Prisma không khai báo được cột sinh; cột thường thì `groupBy`/`findMany` dùng được. Cách tính ngày VN chỉ ở một chỗ (`toBusinessDateKey`), trigger chỉ tính cho dòng nháp bằng cùng phép +7 giờ |
| Dựng sổ đơn cũ trong migration hay script | Migration chỉ tạo **dòng nháp** (~120 byte/đơn); worker tính dần theo nhịp | Phần đọc nặng (đơn kèm quan hệ) không dồn vào lúc deploy; tốc độ điều chỉnh bằng env, không cần thao tác tay. Script `mark` vẫn có cho trường hợp cần tính lại một phạm vi |
| Thay đọc báo cáo ngay | Chưa. Bước này chỉ dựng sổ + công cụ so khớp | Nguyên tắc chuyển đổi: chạy song song, khớp trên prod rồi mới chuyển từng trang |

Điểm em chưa hài lòng và sẽ theo dõi: trigger `InventoryLog` đánh dấu mọi đơn có trừ kho (kể cả đơn có dòng hàng, vốn không cần) → mỗi đơn mới bị tính lại thêm một lần. Vô hại về số, tốn ~1 lần đọc/đơn; nếu đo thấy đáng kể thì thêm điều kiện "đơn không có dòng hàng" vào trigger.

---

## 8. Đưa lên prod: việc anh Trung làm theo thứ tự

Render tự chạy `prisma migrate deploy` lúc khởi động (render.yaml), nên **push là migration áp lên Supabase**. Vì vậy phải chạy thử local trước khi push.

**Đã làm trên DB local 30/09/2026 (Claude chạy, anh Trung cho phép):**

1. ✅ Áp migration bằng psql trong một transaction (`-v ON_ERROR_STOP=1 --single-transaction`): sạch, 7.570/7.570 dòng nháp bẩn, 84 mảnh tháng (đơn cũ nhất 07/2023 → 12/2026), 8 trigger, mảnh DEFAULT trống. Nhân tiện áp hai migration DB local còn thiếu (`20260928230000_channel_product_catalog_sync`, `20260930090000_order_delivered_at_index`) — đây là lý do 12 file test tích hợp cũ từng đỏ.
2. ✅ `vitest run src/integrations/__tests__/order-ledger-db.test.ts src/lib/__tests__/order-ledger.test.ts`: 12 + 14 test qua.
3. ✅ `npx tsx scripts/ledger-backfill.ts drain`: 7.570 đơn trong 8 giây (~960 đơn/giây, gồm 9.936 dòng hàng). `status`: dirty 0, staleVersion 0, defaultRows 0. `audit --sample 1000 --min-age 0`: lệch 0. `compare --all`: 3 chủ shop KHỚP từng đồng, cộng từ sổ 16–60 ms so với tính lại 183–1.061 ms (1.011 → 5.319 đơn).

**Sự cố khi lên prod 30/09/2026 (10:08–10:35, đã ghi memory `hubsell-su-co-so-cai-nano-2026-09-30`):**

- Lần deploy đầu: migration **deadlock 40P01** với instance cũ đang ghi đơn (`DROP TRIGGER` cần khóa độc quyền trên `Order`) → Prisma ghi FAILED, mọi lần khởi động sau P3009. Sửa: khối lấy khóa 6 bảng theo thứ tự cố định có thử lại + `CREATE OR REPLACE TRIGGER` (`34b48a4`); anh Trung chạy `update _prisma_migrations set rolled_back_at = now() …`; worker áp lại thành công 10:08:05 UTC.
- Ngay sau đó worker dựng sổ 42.251 đơn với lô 500/2 giây không nghỉ, mỗi lô có DELETE/UPDATE theo `orderId` quét chỉ mục của cả 84 mảnh → **Supabase compute NANO (t3a.nano) quá tải**: pool 5 kết nối của worker cạn (webhook TikTok, đẩy tồn, auto-sync timeout), rồi `P1001 Can't reach database server`, project Unhealthy ~12 phút. Em bấm Restart project trên Supabase lúc 10:30.
- Sửa (`0baaa2b`, đã deploy worker): mọi câu ghi kèm `createdDate` để cắt mảnh; bỏ bước "kéo dòng về mảnh" khỏi đường nóng (đối soát đêm đếm và tự sửa `duplicateOrders`); lô 100 (`LEDGER_BATCH`) + nghỉ 500 ms giữa lô (`LEDGER_CHUNK_PAUSE_MS`); tắt hẳn bằng `LEDGER_WORKER_OFF=1`.
- **Kết luận thiết kế:** (1) compute Nano không đủ cho bất kỳ việc nền nào quét hàng chục nghìn dòng — đề nghị nâng compute (gói Pro có tín dụng cho Micro); (2) với bảng phân mảnh, câu lệnh thiếu khóa phân mảnh trong WHERE đắt gấp số mảnh; (3) công tắc khẩn (env) phải đặt sẵn trước khi bật tính năng nặng, vì sửa env qua giao diện lúc sự cố không kịp.

**Trạng thái sau sự cố (30/09 ~11:00):** migration đã áp trên prod (bảng, 8 trigger, 42.251 dòng); worker sổ cái **TẮT** (bản `1d41137`, chỉ chạy khi `LEDGER_WORKER_ON=1`); 27.300 dòng đã tính, ~15.000 dòng bẩn chờ; trigger vẫn đánh dấu đơn mới nên sổ không lỗi thời về phạm vi, chỉ chưa tính. Chưa báo cáo nào đọc từ sổ nên khách không bị ảnh hưởng gì về số liệu.

**Điều kiện để tiếp tục giai đoạn 1 (anh Trung quyết):**
1. ✅ 30/09 11:15 anh chốt nâng compute Supabase Nano → **Micro** (1 GB; 9,68 USD/tháng nằm trong tín dụng gói Pro, +0 USD).
2. ✅ 30/09 12:03–12:23 (anh nhắn "chạy đi" lúc nghỉ trưa): `LEDGER_CHUNK_PAUSE_MS=9000 npx tsx scripts/ledger-backfill.ts drain --batch 500` trên Render Shell worker → **15.725 đơn trong 1.188 giây (13 đơn/giây), 0 lỗi**. Suốt lúc chạy: CPU Supabase 7–8 %, RAM 933 MB/1 GB không đổi, log worker không có P2024/P1001, webhook TikTok + auto-sync + đẩy tồn chạy bình thường. `status` sau đó: 42.343 dòng, 42.305 đã tính, 38 bẩn (đơn mới phát sinh trong lúc chạy, chờ worker), claimed 0, staleVersion 0, defaultRows 0, 57.187 dòng hàng.
3. ✅ `compare --all --fresh`: **20/20 chủ shop KHỚP từng đồng** (7 nhóm × 29 cột). Chủ shop lớn nhất 15.395 đơn: cộng từ sổ 204 ms so với tính lại 10.382 ms (nhanh ~50 lần); các chủ shop 4.000–5.500 đơn: 61–76 ms so với 2.400–5.700 ms. `compare --all --from 2026-08-01 --to 2026-08-31 --fresh`: 20/20 KHỚP. `audit --sample 1000 --min-age 0`: sampled 1.000, mismatched 0, duplicateOrders 0, 1,75 giây.
4. ✅ **Đối chiếu số tham chiếu tháng 8** (chủ shop demo `cms4dqhw…`): nhóm `active` = 2.052 đơn, `platformRevenue` = 332.474.760 (đúng số "Doanh thu" Báo cáo dòng tiền), `profitAfterTax` = 90.143.760. Báo cáo dòng tiền ghi lợi nhuận 32.978.902 vì trừ tiếp hai khoản NGOÀI sổ: chi phí vận hành cố định nhập tay 56.547.000 + quảng cáo Shopee (bảng AdSpend) 617.858 → 90.143.760 − 56.547.000 − 617.858 = **32.978.902, đúng từng đồng**. Kết luận: sổ cái chỉ ghi số theo đơn; chi phí nhập tay, AdSpend, thu khác, thuế bổ sung vẫn cộng ở tầng báo cáo như cũ (khi chuyển báo cáo sang sổ, giữ nguyên các phép trừ này).
5. ⏳ **Việc còn lại trước khi chuyển báo cáo:** đặt `LEDGER_WORKER_ON=1` trên dịch vụ worker Render (Environment → Add → Save; worker tự redeploy) để worker giữ sổ tươi (lô 100, nghỉ 500 ms). Claude không được sửa env Render (lớp kiểm quyền chặn), anh Trung làm tay. Chưa bật thì dòng bẩn dồn dần (38 dòng lúc 12:25); báo cáo đọc sổ vẫn tự tính nốt phần bẩn trong phạm vi (`ensureLedgerFresh`) nên không sai số, chỉ chậm hơn.

**Các bước cũ (đã làm hoặc thay bằng phần trên):**

4. **Push.** Render deploy web + worker; migration tạo bảng, trigger, dòng nháp cho toàn bộ đơn prod trong một transaction (vài giây với vài chục nghìn đơn). Worker bắt đầu tính ngay, 500 đơn/2 giây (local đo ~960 đơn/giây, prod qua pooler Supabase sẽ chậm hơn).
5. **Theo dõi trên prod**: `GET /api/admin/ledger/status` (đăng nhập dev@hubsell.tech) tới khi `dirty = 0`; hoặc Render Shell worker: `npx tsx scripts/ledger-backfill.ts status`.
6. **Đo chi phí trigger**: so thời gian một lượt đồng bộ đơn trước/sau trên log worker (`[AutoSync]`). Kỳ vọng thêm dưới 1 ms/đơn.
7. ✅ **So khớp trên dữ liệu thật** (30/09 12:25, xem mục 3–4 ở trên): `compare --all` 20/20 KHỚP; tháng 8 demo khớp 2.052 đơn / 332.474.760 / (90.143.760 − chi phí nhập tay − AdSpend = 32.978.902). Lưu ý khi so với Báo cáo dòng tiền: số "lợi nhuận" của trang đó = Σ `profitAfterTax` đơn đã quyết toán có giá vốn − chi phí nhập tay − AdSpend, hai khoản sau không nằm trong sổ. Chưa thử lọc theo sàn/gian trên prod (script `compare --channel <id>` có sẵn).
8. ✅ Khớp → sang bước 2 của giai đoạn 1 (mục 9), bắt đầu từ Báo cáo dòng tiền.

Đường lui: chưa báo cáo nào đọc từ sổ nên tắt worker (`LEDGER_WORKER_OFF=1`) là hệ thống như cũ; gỡ hẳn thì `DROP TRIGGER` 7 trigger và `DROP TABLE` 3 bảng (em soạn SQL khi cần). Migration đã áp không cần hoàn tác để deploy tiếp.

---

## 8a. Database hết bộ nhớ 30/09 13:04 và cách ghi một tham số JSON (01/10/2026)

**Sự việc (giờ VN, đọc từ nhật ký Postgres + Observability → Database của Supabase):** 11:05 đổi compute Nano → Micro (tắt sạch; vùng đệm 224 MB → 256 MB). 12:05–12:20 swap leo tới đầy 1 GB, bộ nhớ cam kết 1,25 → 2,2 GB, giữ nguyên tới 13:04:53 thì Postgres khởi động lại không có dòng tắt máy ("was not properly shut down; automatic recovery"), gián đoạn khoảng một phút. Không phải lần đổi gói.

**Nguyên nhân (tái hiện trên DB dev 01/10, `scripts/ledger-memory-probe.ts`):** câu ghi sổ mỗi lô 100 đơn là `INSERT … VALUES` ghép từng giá trị thành tham số riêng: 4.000–5.000 tham số một câu, chữ câu lệnh đổi gần như mỗi lô (số dòng hàng khác nhau, giá trị NULL viết thành `NULL::date` thay cho tham số). Prisma giữ lại tới 100 câu đã chuẩn bị cho TỪNG kết nối, Postgres giữ bộ nhớ của từng câu tới khi kết nối đóng.

| Đo trên DB dev (1 kết nối, 7.500 đơn, lô 100) | Bộ nhớ kết nối | Câu đang giữ | Chữ câu lệnh | Thời gian |
|---|---|---|---|---|
| Cách cũ `values` | 5 MB → 350 MB (đứng yên khi chạm 100 câu, sau 40 lô) | 101 | 7.045 KB | 11 giây |
| Cách mới `json` | 5 MB → 18 MB | 22 | 21 KB | 7 giây |
| Cách cũ + `DB_STATEMENT_CACHE_SIZE=10` | 5 MB → 25 MB | 11 | 172 KB | 10 giây |
| Cách cũ + `DB_STATEMENT_CACHE_SIZE=0` | 5 MB → 17 MB | 2 | 0 | 10 giây |

Đường ghi này chạy ở ba nơi: worker nền (3 kết nối), báo cáo tự tính nốt đơn bẩn qua `ensureLedgerFresh` (kết nối của web), script `ledger-backfill drain`. Trên prod chỉ đo được gián tiếp (không có quyền `pg_log_backend_memory_contexts`): một câu `PREPARE` 4.500 tham số tốn ~2,4 MB; chạm cả hai bảng sổ chỉ tốn ~2,4 MB nên số mảnh không phải thủ phạm.

**Sửa (`services/order-ledger.ts`, `LedgerWriteStyle`):**

- Cả lô đi trong MỘT tham số JSON; database tách dòng bằng `jsonb_to_recordset`, kiểu từng cột khai một lần (`ORDER_JSON_TYPES`, `LINE_JSON_TYPES`). Thêm cột vào `ORDER_COLUMNS` / `LINE_COLUMNS` mà quên khai kiểu thì hỏng ngay lúc nạp tệp.
- Câu xóa dòng hàng / nhả `claimedAt` nối với gói khóa `(createdDate, orderId)` và kèm biên ngày nhỏ nhất – lớn nhất của lô ở dạng hằng (`dateConst`) để vẫn cắt mảnh tháng.
- `SET LOCAL plan_cache_mode = force_custom_plan` đầu giao dịch ghi: chữ câu lệnh nay cố định nên Postgres có thể chuyển sang kế hoạch chung; kế hoạch ấy quét cả khoảng ngày của lô rồi mới nối với khóa (vẫn cắt mảnh lúc chạy: "Subplans Removed: 42", nhưng lô trải nhiều tháng của shop lớn sẽ đọc thừa). Ép lập kế hoạch theo giá trị thật, như cách cũ vẫn chạy.
- Đường lui: env `LEDGER_WRITE_STYLE=values` — ✅ ĐÃ GỠ 14/10 cùng `orderValues` / `lineValues` (mục 9.8).
- Công tắc khẩn cho mọi câu lệnh của app: env `DB_STATEMENT_CACHE_SIZE` (`lib/db-url.ts`). Không đặt → Prisma dùng mặc định 100. Chưa có số đo để chọn ngưỡng nên KHÔNG đổi mặc định; khi bộ nhớ database phình lại thì đặt 10–20 (hoặc 0) rồi khởi động lại dịch vụ.

**Kiểm chứng trên DB dev 01/10:** ghi lại toàn bộ 7.570 đơn bằng cách cũ rồi cách mới, băm mọi cột (trừ `computedAt`) của `order_ledger` và 9.936 dòng `order_line_ledger`: hai mã băm trùng nhau. Test `order-ledger-write-style-db.test.ts` so từng cột trên nhóm đơn có đơn hủy, đang hoàn, đã giao + đã quyết toán, dòng hàng chưa nối SKU kho với tên chứa nháy / gạch chéo / emoji / tiền lẻ, và lô trải hai mảnh tháng. Toàn bộ 924 test qua.

**Chưa kiểm:** kế hoạch chạy trên mảnh tháng lớn (DB dev mảnh lớn nhất ~3.000 dòng; mảnh nhỏ Postgres chọn quét tuần tự cho câu nhả `claimedAt`, mảnh lớn dự kiến đi chỉ mục khóa chính — xem lại bằng `scripts/bench-large-shop.ts` trước khi có shop trăm nghìn đơn/tháng). Các chỗ `createMany` khác (11 chỗ, lô nhỏ theo bản chất nghiệp vụ) chưa đo từng chỗ.

## 9. Việc kế tiếp của giai đoạn 1 (sau khi so khớp prod đạt)

Chuyển từng nơi đọc sang sổ, mỗi nơi một commit, giữ đường cũ sau công tắc env trong 1 tuần:

1. ✅ **30/09 13:20** `/api/finance/analytics` (Báo cáo dòng tiền) — nơi xuất phát sự cố. Cách làm:
   - `lib/cash-flow-totals.ts`: bộ tổng `CashFlowTotals` (đếm + Σ cột theo 6 nhóm + ba bảng bóc giá vốn theo sàn / GMV Max theo gian / doanh thu-giá vốn theo ngày) với HAI nguồn: `cashFlowTotalsFromRows(pnlRows)` (đường cũ, logic nguyên văn) và `cashFlowTotalsFromLedger(ledgerSummary, ledgerCashFlowBreakdown)` (SUM trong database). `computeGrossDeductions` dời sang đây, thêm `computeGrossDeductionsFromTotals` (thác nước từ Σ, không cần dòng); finance.ts re-export.
   - `services/order-ledger.ts`: `ledgerCashFlowBreakdown` = 3 câu GROUP BY (channelName / channelId với feeGmvMax ≠ 0 / createdDate từ mốc 14 ngày) trên nhóm active, cùng `formulaVersion` với `ledgerSummary`.
   - Route: `loadCashFlowTotals(source, scope, range)` — `ledger`: `ensureLedgerFresh(maxInline 500)` → `ledgerSummary` + breakdown; `orders`: `fetchPnlRows` như cũ. Phần còn lại của handler (chi phí nhập tay, AdSpend, thuế, thác nước, series 14 ngày, JSON) chỉ đọc từ bộ tổng — không đổi công thức nào.
   - **Công tắc:** mặc định `ledger`; env `CASH_FLOW_SOURCE=orders` lui về đường cũ (giữ 1 tuần, tới ~07/10); `?source=orders|ledger` trên request thắng env — dùng để so hai đường trên prod. Trả thêm `source` và `ledgerPending` (đơn trong kỳ còn bẩn sau khi tính nốt 500); FE hiện dải xanh "N đơn vừa thay đổi đang được cập nhật" (`LedgerPendingNotice`), `truncated` chỉ còn ý nghĩa ở đường cũ.
   - Test: `lib/__tests__/cash-flow-totals.test.ts` (9 đơn phủ đủ nhóm: hai đường bằng nhau từng cột, thác nước đóng, chọn nguồn) + `integrations/__tests__/cash-flow-ledger-db.test.ts` (DB dev: mọi chủ shop, cả kỳ + 60 ngày, sổ = đơn, tự bỏ qua khi chưa có bảng). Cả hai qua 30/09 13:18.
   - **Đã so trên PROD 30/09 13:30** (commit `ebeb553`, tài khoản Chủ Shop Hubsell 12.239 đơn, gọi `?source=ledger` và `?source=orders` rồi so MỌI trường JSON trừ source/ledgerPending/truncated/hint): tháng 8 (2.052 đơn), tháng 9 (1.902), toàn kỳ (12.239), lọc 3 sàn, lọc 5 gian — **0 lệch ở mọi trường**, ledgerPending 0. Thời gian: sổ 230–555 ms so với đường cũ 1,2–2 s (một tháng) và **9,8 s** (toàn kỳ 12k đơn) → đúng chỗ sự cố 29/09 nay còn 0,5 s.
2. ✅ **30/09 14:00** `/api/analytics` (Tổng quan). Cùng cách với mục 1:
   - `lib/overview-totals.ts`: bộ tổng `OverviewTotals` của nhóm ĐƠN TÍNH DOANH THU (đếm, số món, Σ 12 cột, sàn khấu trừ, thiếu giá vốn) + bóc theo GIAN (số đơn, doanh thu, Σ feeGmvMax) + theo NGÀY (số đơn, doanh thu, giá vốn, sàn khấu trừ); hai nguồn `overviewTotalsFromRows` / `overviewTotalsFromLedger`. `lib/report-source.ts`: `resolveReportSource(query, env)` dùng chung.
   - `services/order-ledger.ts`: `ledgerOverviewBreakdown` = 2 câu GROUP BY (channelId; createdDate từ mốc đầu trục biểu đồ).
   - Route: `loadOverviewTotals(source, scope, range, { byDaySince, summaryOnly, fresh })` gọi 3 lần như cũ — kỳ hiện tại (làm tươi một lần cho cả khoảng kỳ trước + trend + hiện tại), cửa sổ trend 14 ngày (chỉ khi kỳ < 14 ngày), kỳ trước (`summaryOnly`). Số đơn theo ngày lấy luôn từ bộ tổng (cùng định nghĩa `countsAsRevenue` với câu đếm cũ) nên bỏ `countOrdersByDay`. Phễu trạng thái, chi phí nhập tay, AdSpend giữ nguyên.
   - **Công tắc:** env `OVERVIEW_SOURCE=orders` lui đường cũ (giữ tới ~07/10); `?source=orders|ledger`; trả `source` + `ledgerPending`, FE dải xanh như Báo cáo dòng tiền.
   - Test: `lib/__tests__/overview-totals.test.ts` (dùng chung `ledger-order-fixture.ts`) + `integrations/__tests__/overview-ledger-db.test.ts` (DB dev: mọi chủ shop × cả kỳ / 60 ngày / 7 ngày). Cả bộ 830 test qua 30/09 13:53.
   - **Đã so trên PROD 30/09 14:00** (commit `af7ffd5`, tài khoản Chủ Shop Hubsell, so MỌI trường JSON của `?source=ledger` với `?source=orders`, gồm chuỗi ngày, trend, theo gian, kỳ trước): hôm nay, hôm qua, 7 ngày, tháng 9, tháng 8, quý 3 (6.229 đơn), toàn kỳ (12.242 đơn), lọc sàn Shopee/TikTok, lọc 4 gian — **13/13 trường hợp 0 lệch**, ledgerPending 0. Thời gian: sổ 0,3–0,56 s so với đường cũ 1,3–3,7 s (ngày/tháng), 8,9 s (quý), 9,3 s (toàn kỳ). Lợi nhuận tháng 8 trên Tổng quan = 32.978.902 = Báo cáo dòng tiền.
3. ✅ **30/09 14:25** `/api/finance/realized-pnl` (Lãi/Lỗ thực hiện). Trước đó MỖI trang của bảng (và mỗi trang 100 dòng của xuất Excel) đọc lại cả kỳ lên RAM rồi mới cắt 20 dòng.
   - **Danh sách:** `ledgerPnlList` lọc + sắp xếp (`createdAt DESC, orderId DESC` — cùng thứ tự đường cũ) + cắt trang TRÊN SỔ, chỉ trả mã của ≤ 100 đơn; route đọc đúng các đơn đó (`PNL_INCLUDE`) và dựng dòng chi tiết bằng `computePnlRow` → hình dạng JSON giữ nguyên, FE không sửa bảng. Dòng trên trang tính trực tiếp từ đơn, tổng lấy từ sổ (anh Trung đồng ý 30/09).
   - **Tổng kết:** `ledgerPnlSummary` = 3 câu cộng trong database (tổng / theo sàn / theo ngày từ đầu trục biểu đồ) với ĐÚNG điều kiện lọc của bảng (`LedgerPnlFilter`: trạng thái giao, Hoàn/Trả = `returnType IS NOT NULL`, Lợi nhuận âm = `isLoss`, Đã đối soát = `isSettled` (thêm 29/12/2026, tham số `settledOnly=1`, trục độc lập nên chồng được với mọi lọc khác), tìm mã đơn = `orderCode ILIKE '%…%'` đã thoát `% _ \`). Bộ tổng `PnlSummaryTotals` ở `lib/realized-pnl-totals.ts`, hai nguồn như các mục trên; `summarizePnlRows` cũ giữ nguyên làm mốc test.
   - **Theo mô hình SHOP LỚN ngay (anh Trung chốt 30/09: "làm theo mô hình shop lớn luôn sau đỡ phải sửa")** — migration `20260930240000_order_ledger_list_indexes`: (a) extension `pg_trgm` (Supabase: schema `extensions`; đã kiểm prod có sẵn 1.6, PG 17.6) + chỉ mục GIN trigram `order_ledger_orderCode_trgm_idx` cho tìm mã đơn kiểu chứa chuỗi (mẫu ≥ 3 ký tự); (b) chỉ mục `order_ledger_ownerId_createdAt_idx (ownerId, createdAt DESC, orderId DESC)` → trang đầu là Merge Append các lượt đọc chỉ mục có LIMIT, không sắp xếp cả kỳ; (c) đọc theo CON TRỎ `?cursor=<createdAt>|<orderId>` + `rowsOnly=1` cho xuất Excel (`fetchRealizedPnlRows` trong FE) — lượt nào cũng rẻ như lượt đầu, không tính lại tổng kết. Lật trang trên giao diện vẫn dùng OFFSET (người dùng thấy số trang). EXPLAIN trên DB dev xác nhận cả ba dạng câu lệnh dùng đúng chỉ mục (Bitmap Index Scan trigram; Index Scan + Merge Append; `ROW(createdAt, orderId) <` nằm trong Index Cond). Migration chỉ khóa SHARE bảng sổ (không đụng `Order`), có thử lại, idempotent.
   - `ensureLedgerFresh` ĐẾM TRƯỚC: sổ sạch thì trả về sau một câu đếm, không chạy câu nhặt việc ở mỗi lượt xem báo cáo (áp cho cả Dòng tiền, Tổng quan).
   - **Công tắc:** env `REALIZED_PNL_SOURCE=orders` lui đường cũ (giữ tới ~07/10); `?source=orders|ledger`; trả `source`, `ledgerPending`, `nextCursor`.
   - Test: `lib/__tests__/realized-pnl-totals.test.ts` (bộ tổng = `summarizePnlRows` cũ — từ 04/11/2026 hàm này nằm ở `integrations/__tests__/pnl-rows-oracle.ts`, không còn trong `routes/finance.ts`; 9 bộ lọc: dòng sổ và dòng computePnlRow chọn cùng tập, cộng cùng số; con trỏ; thoát LIKE) + `integrations/__tests__/realized-pnl-ledger-db.test.ts` (DB dev: mọi chủ shop × 8 bộ lọc × 2 trang: cùng danh sách đúng thứ tự, cùng tổng kết; đi hết con trỏ = đủ, không trùng, đúng thứ tự; hai chỉ mục tồn tại). Cả bộ 845 test qua 30/09 14:17.
   - **Đã lên PROD + so hai đường 30/09 14:30** (commit `2d9d4be`): migration áp xong (`_prisma_migrations` finished, không rollback), `pg_trgm` nằm ở schema `extensions`, chỉ mục trigram và chỉ mục danh sách có trên đủ 12/12 (bảng cha + các mảnh). So MỌI trường JSON (kể cả từng dòng chi tiết của trang) giữa `?source=ledger` và `?source=orders`, tài khoản Chủ Shop Hubsell 15.410 đơn: hôm nay; tháng 9 trang 1 / trang 5×100; tháng 8 trang cuối; lọc Đã giao / Đang giao / Đã hủy / Hoàn-Trả / Lợi nhuận âm; quý 3 lỗ + đã giao trang 2; quý 3; toàn kỳ trang 1 / trang 100; lọc sàn TikTok; tìm đoạn giữa mã đơn; tìm cả mã; tìm không có — **17/17 trường hợp 0 lệch**. Thời gian khi máy đã ấm: một trang 0,15–0,3 s (trang 100 dòng ~0,9 s) so với đường cũ 1–5,6 s (tháng), 9,4 s (quý), 14–18 s (toàn kỳ); tìm mã đơn 0,21–0,28 s so với 5–9 s. Xuất Excel theo con trỏ tháng 9: 2.442 dòng = 25 lượt, 7,5 s tổng, lượt đầu 285 ms, lượt cuối 260 ms, đủ và không trùng. Lưu ý: hai lượt gọi ĐẦU TIÊN ngay sau deploy mất 3,8–4,6 s (máy chủ vừa khởi động, kết nối và bộ đệm còn nguội) rồi về mức trên.
4. ✅ **30/09 14:45** Thuế — hai nơi cộng từ đơn của module Hóa đơn & Thuế:
   - **`/api/tax/report`** (đối soát thuế kỳ, theo ngày TẠO đơn): `ledgerTaxReportTotals` = MỘT câu SELECT trên các đơn KHÔNG HỦY (số đơn, đã quyết toán, doanh thu gốc, lợi nhuận — từ 04/11/2026 là Σ MỌI đơn, đơn thiếu giá vốn tính như giá vốn 0; trước đó chỉ đơn có giá vốn —, thuế sàn đã trích, doanh thu thực tế của đơn chưa quyết toán, số đơn thiếu giá vốn để cảnh báo). Lưu ý nhóm của thuế là "không hủy" (đơn đang hoàn VẪN vào) — khác nhóm "tính doanh thu" của Tổng quan/Dòng tiền, nên không dùng `ledgerSummary`. Phần hóa đơn điện tử (InvoiceLog, đối chiếu sót) giữ nguyên.
   - **`/api/tax/declaration`** (số liệu kê khai theo sàn + lũy kế năm): `ledgerDeclarationByChannel` = MỘT câu GROUP BY theo sàn, áp đúng cơ sở cắt kỳ `declarationBasis()`: theo NGÀY SÀN BÁO GIAO (prod, `TAX_DECLARATION_BY_DELIVERED=1`) = đơn Đã giao có `deliveredAt` trong kỳ UNION ALL đơn Đã giao chưa có mốc giao mà ngày tạo trong kỳ (đếm `missingDeliveredAt`); theo ngày tạo = mọi đơn không hủy. Doanh thu tính thuế = `Σ GREATEST(0, revenueGross − sellerVoucher − refundedAmount)` TỪNG ĐƠN — đúng phép kẹp của `aggregateDeclaration`. `declarationRowsFromLedger` dùng chung thứ tự sàn + cách làm tròn. Lũy kế năm gọi cùng hàm cho toàn shop. Trigger sổ có theo dõi `deliveredAt`/`shippingStatus`/`isSettled` nên trục ngày giao trên sổ luôn theo đơn.
   - **Theo mô hình SHOP LỚN** — migration `20260930250000_order_ledger_tax_indexes`: (a) `order_ledger_ownerId_deliveredDate_idx (ownerId, deliveredDate)` — sổ phân mảnh theo ngày TẠO nên truy vấn theo ngày giao toàn shop phải có lối vào riêng ở mỗi mảnh (EXPLAIN DB dev: Index Cond đủ `ownerId` + khoảng `deliveredDate`); (b) `order_ledger_formulaVersion_idx` + viết lại `ledgerFreshness` thành HAI câu đếm (dòng bẩn qua chỉ mục cục bộ; dòng công thức cũ qua `formulaVersion < v OR > v`) → kiểm "sổ sạch chưa" ở mỗi lượt xem báo cáo không còn quét cả phạm vi. **12/12/2026:** câu đếm dòng công thức cũ lội qua mục chỉ mục chết của mọi chủ shop (đo production 13.340 trang / lượt dù cả sổ chỉ 2 dòng cần tính lại). ⚠️ Đã thử thêm rào `EXISTS` cả sổ (`dfd83e1f`, production 00:53) và **phải rút ngay**: ở dạng câu chuẩn bị sẵn nó quét tuần tự cả sổ (một lượt 12,1 giây, 1,4 GB từ đĩa). Câu đang chạy = câu hai phép đếm như trên; ⛔ đừng thêm lại `EXISTS` không kèm chủ shop — `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.8(f). Tờ khai làm tươi TOÀN SHOP trước khi cộng (đơn của kỳ có thể tạo từ kỳ trước), còn dư → `ledgerPending`, thẻ Số liệu kê khai hiện dòng nhắc "tải lại trước khi dùng số này để kê khai".
   - **Công tắc:** env `TAX_SOURCE=orders` lui đường cũ cho cả hai nơi (giữ tới ~07/10); `?source=orders|ledger`.
   - Test: `lib/__tests__/tax-totals.test.ts` (đối soát kỳ: sổ = dòng = vòng cộng cũ; bảng kê khai: Σ thô kiểu SQL → cùng bảng với `aggregateDeclaration`, kẹp ≥ 0 từng đơn) + `integrations/__tests__/tax-ledger-db.test.ts` (DB dev: mọi chủ shop; đối soát 3 kỳ; kê khai CẢ HAI cơ sở × 4 quý + năm nay + năm trước, so từng sàn, tổng, tách GTGT/TNCN, lũy kế năm, bậc ngưỡng). Cả bộ 855 test qua 30/09 14:37.
   - **Đã lên PROD + so hai đường 30/09 14:45** (commit `65301d4`, tài khoản Chủ Shop Hubsell, prod đang cắt kỳ theo ngày giao — `basis: "delivered"`; so MỌI trường JSON trừ source/ledgerPending/truncated/daysLeft và danh sách nhật ký hóa đơn): kê khai quý 1–4/2026, cả năm 2026, cả năm 2025, quý 3 lọc sàn Shopee; đối soát tháng 9, tháng 8, quý 3, toàn kỳ, tháng 9 lọc TikTok — **12/12 trường hợp 0 lệch**, ledgerPending 0, missingDeliveredAt 0. Thời gian: kê khai 0,23–0,42 s so với đường cũ 7,8–12,1 s; đối soát 0,29–0,44 s so với 0,9–9,5 s. Số quý 3/2026 lúc 14:45: 6.411 đơn đã giao, doanh thu tính thuế 1.469.855.907, sàn đã khấu trừ 21.825.307; lũy kế năm 2.711.973.602 (hai đường giống nhau; số tăng dần tới hết kỳ vì đơn tiếp tục được sàn báo giao).
5. ✅ **30/09 15:15** Bốn nơi còn lại của nhóm TÀI CHÍNH (`lib/finance-views.ts`, công tắc chung env `LEDGER_REPORTS_SOURCE=orders`, `?source=`):
   - **Trang Đơn lỗ `/api/finance/orders-analysis`** + **thẻ cảnh báo đơn lỗ** của Trung tâm điều hành (`services/ops-alerts.ts`): `ledgerLossOrders(scope, range, limit, basis)` — một câu SELECT cho số đếm CẢ KỲ (đã soát / lỗ / thiếu giá vốn / tổng lỗ) + một câu lấy danh sách lỗ nặng nhất trước (nối bảng đơn lấy tên khách, bảng gian lấy tên gian). Danh sách có trần `LOSS_ORDER_LIST_LIMIT = 1000` (mặc định tự chọn) và trả `listTotal` — giao diện nói rõ "hiện N đơn lỗ nặng nhất trên tổng M" thay vì cắt im lặng; đường cũ trước đây kéo tối đa 20.000 đơn và LỜ cờ `truncated`. Thẻ cảnh báo gọi `limit 0` (chỉ số đếm) — không còn kéo đơn 7 ngày của mọi chủ shop lên RAM ở mỗi lượt quét.
   - **Bảng phân bổ dòng tiền theo gian `/api/finance/cash-flow`**: `ledgerOpenCashByChannel` — GROUP BY gian × trạng thái trên các đơn CHƯA quyết toán đang giao / đã giao, không lọc kỳ. Theo mô hình shop lớn: migration `20260930260000_order_ledger_open_cash_index` thêm chỉ mục CỤC BỘ `order_ledger_open_cash_idx (ownerId, channelId) WHERE NOT isSettled AND shippingStatus IN ('SHIPPING','DELIVERED')` → chỉ chạm đơn còn treo, không quét lịch sử (đường cũ đọc không giới hạn kỳ, chạm phanh 20.000 ở shop lớn mà không báo).
   - **Lãi/Lỗ theo SKU `/api/finance/sku-pnl`**: `ledgerSkuAgg` — GROUP BY trên sổ DÒNG HÀNG (`order_line_ledger` nối `Product` lấy mã kho/ảnh): doanh thu = Σ `lineGross`, giá vốn = Σ `lineCost`, phí phân bổ = Σ `platformDeduction` của dòng có `lineGross > 0` (đơn mà mọi dòng giá 0 không gánh phí — đúng luật cũ). Sổ làm tròn 2 số lẻ từng dòng nên phí phân bổ mỗi mã có thể lệch đường cũ tới 1–2 đồng (đường cũ cộng số thực rồi mới làm tròn ở cấp mã).
   - Test: `lib/__tests__/finance-views.test.ts` + `integrations/__tests__/finance-views-ledger-db.test.ts` (DB dev, mọi chủ shop × 3 kỳ).
6. ✅ **30/09 15:15** **Trợ lý hỏi đáp** (`routes/assistant.ts`, gồm báo cáo tuần qua chuông): năm câu trả lời cộng từ đơn dùng lại các bộ nạp hai nguồn — báo cáo kỳ / lãi-lỗ / doanh thu → `loadOverviewTotals` (thêm `cancelledCount`); "tiền đang ở đâu" → `loadOpenCashTotals` (`ledgerOpenCashTotals`, chỉ đơn tính doanh thu, có số đơn); "đơn lỗ" → `loadLossOrders(..., 3, "active")` (tập soát = đơn tính doanh thu). `body.source` của `/ask` để so hai đường. Test `integrations/__tests__/assistant-ledger-db.test.ts`: `buildPeriodReport` hai nguồn cho câu trả lời GIỐNG HỆT (7/30/90 ngày, mọi chủ shop).
7. ✅ **30/09 15:15** **Quảng cáo** — biên lãi Shopee/Lazada (`loadMarginRows`, nay ở `integrations/shopee/ads-margin-source.ts`) và hòa vốn TikTok (`integrations/tiktok-ads/breakeven.ts` `loadBreakevenRows`): ĐỔI NGUỒN của dòng gọn từng đơn sang sổ — `ledgerCompactOrders` = hai câu SELECT (đơn + dòng hàng; TikTok nối `tiktok_order_settlements` chỉ để lấy cờ "bản kê ước tính") thay cho đọc bảng đơn kèm dòng hàng / kho / bản kê rồi tính lại `computePnlRow` ở mỗi lượt pulse/mở trang. **Logic quyết định KHÔNG đổi một dòng nào** (`marginOverRows`, `tiktokBreakevenBase`, `…ByGroup`, `placedRevenue`, `salesPaceByGroup` giữ nguyên, vẫn nhận mảng dòng gọn) — vì Trợ lý quảng cáo đang giữ diễn tập, mọi thay đổi phép tính phải trình anh Trung trước. Hệ quả: dòng gọn của cửa sổ 30/60 ngày MỘT gian vẫn nằm trong RAM, phanh giữ nguyên mức cũ (Shopee/Lazada 20.000 đơn mới nhất, TikTok 8.000). **Việc còn lại cho shop rất lớn (chưa làm, phải trình):** đưa hẳn phép gom theo nhóm SKU xuống SQL trên sổ dòng hàng để bỏ phanh — phương án đã trình 30/09 chiều ở `docs/QUANG-CAO-GOM-TRONG-DATABASE.md`. **Cập nhật 30/09 tối:** anh Trung duyệt, tách hai đợt; đợt 1 (Shopee + Lazada, `ledgerMarginByGroup`, công tắc env `ADS_MARGIN_SOURCE=rows|sql`) XONG: prod 20/20 gian khớp, mặc định `sql` từ 30/09 tối, đường lui `rows` giữ tới ~07/10 — xem mục 11 của tài liệu đó; đợt 2 (TikTok) chưa làm. Kiểm: `integrations/__tests__/ads-rows-ledger-db.test.ts` (DB dev chỉ có Shopee/Lazada) + lệnh `scripts/ledger-backfill.ts ads-compare` chạy trên prod cho cả TikTok.
   **Kết quả trên PROD 30/09 15:20 cho mục 5–7** (commit `c824e16`; migration chỉ mục áp xong — dịch vụ khởi động bình thường):
   - So `?source=ledger` với `?source=orders` qua API, tài khoản Chủ Shop Hubsell: Đơn lỗ (tháng 9 / quý 3 / toàn kỳ 12.240 đơn đã giao / lọc Shopee) — số đếm, `listTotal`, từng dòng danh sách 0 lệch; sổ 0,22–0,28 s so với 0,9–7,8 s. Dòng tiền theo gian (5 gian) 0 lệch; 0,19 s so với 1,2 s. Lãi/Lỗ theo SKU (tháng 9: 173 mã, quý 3: 239 mã, toàn kỳ: 294 mã, lọc TikTok: 68 mã) — mọi trường từng mã trong dung sai 2,5 đồng, tổng lợi nhuận SKU bằng nhau từng đồng, tên sản phẩm 0 khác; 0,22–0,51 s so với 0,6–7,2 s.
   - Trợ lý hỏi đáp (`/api/assistant/ask` với `source`): báo cáo tuần, báo cáo tháng, lãi tháng, doanh thu tuần, "tiền đang ở đâu", đơn lỗ (intent `loss_orders`), lãi-lỗ (intent `profit`) — câu trả lời + bảng số GIỐNG HỆT giữa hai nguồn; 0,12–0,35 s so với 0,5–3,6 s.
   - Quảng cáo: `npx tsx scripts/ledger-backfill.ts ads-compare` trên Render Shell worker — **30/30 gian KHỚP** (16 Shopee, 4 Lazada, 10 TikTok): 0 dòng gọn lệch; biên lãi Shopee/Lazada (số đơn, thiếu giá vốn, độ phủ, doanh thu, lợi nhuận) và nguyên liệu hòa vốn TikTok theo gian + theo từng SKU (đơn đã đối soát THẬT / hủy cùng lứa / chờ, doanh thu, lãi trước quảng cáo, phí GMV Max) bằng nhau. Thời gian nạp dòng: gian TikTok 3.162 đơn 0,55 s so với 5,0 s; 1.977 đơn 0,2 s so với 1,8 s; Shopee 1.275 đơn 0,12 s so với 0,97 s.
   - Ghi chú khi so trên prod: lượt gọi rơi đúng lúc Render đang đổi bản có thể trúng bản cũ (thiếu trường mới) — chạy lại là hết, không phải lệch số.
   **Cập nhật 30/09 tối — áp cho MỌI câu đọc sổ ở mục 1–7:** mốc kỳ viết dạng hằng trên tham số số nguyên thay cho chuỗi ép `::timestamp` / `::date` (Postgres đổi kiểu chuỗi lại ở từng dòng quét và không cắt được mảnh tháng lúc lập kế hoạch). Env `LEDGER_SCOPE_PARAMS=text` lui về cách cũ tới ~07/10; lệnh `scripts/ledger-backfill.ts params-compare` so hai cách. Khóa ngoại `order_line_ledger.orderItemId` đã bỏ (migration `20260930270000`). Chi tiết + số đo: `docs/QUANG-CAO-GOM-TRONG-DATABASE.md` mục 11.8.
8. ✅ **14/10/2026 — ĐÃ GỠ đường lui (lát 3.0 của giai đoạn 3, `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md`; hẹn ~07/10, trôi vì dồn vào hóa đơn / Apple / giá vốn theo gian):**
   - Xóa 9 công tắc env: `CASH_FLOW_SOURCE`, `OVERVIEW_SOURCE`, `REALIZED_PNL_SOURCE`, `TAX_SOURCE`, `LEDGER_REPORTS_SOURCE` (mục 9.1–9.6), `ADS_MARGIN_SOURCE`, `TIKTOK_BREAKEVEN_SOURCE` (mục 9.7, `docs/QUANG-CAO-GOM-TRONG-DATABASE.md`), `LEDGER_SCOPE_PARAMS` (mốc kỳ nay luôn dạng hằng), `LEDGER_WRITE_STYLE` (ghi lô nay luôn dạng JSON; `orderValues` / `lineValues` xóa). Tệp `lib/report-source.ts` và `services/order-ledger-params-compare.ts` xóa; lệnh `params-compare` và hai test `order-ledger-params-db` / `order-ledger-write-style-db` xóa.
   - Xóa `fetchPnlRows` / `forEachPnlOrderPage` / `addOrderToSkuAgg` khỏi `routes/finance.ts`, nhánh `orders` của mọi bộ nạp (`loadCashFlowTotals`, `loadOverviewTotals`, `loadRealizedPnl`, `loadLossOrders`, `loadOpenCash`, `loadOpenCashTotals`, `loadSkuAgg`, `loadTaxReportTotals`, `loadDeclarationRows`, `buildTaxDeclaration`, `buildPeriodReport`, `loadMarginRows`, `loadBreakevenRows`) — các hàm này bỏ tham số `source`. Tham số `?source=` của request và trường `source` trong JSON trả về BỎ (giao diện chỉ đọc `ledgerPending`; `truncated` giữ trường, luôn `false`).
   - GIỮ: `buildLedgerRowsInMemory` cho `compare` / `audit`; các hàm thuần `*FromRows` ở `lib/` làm MỐC TEST; lưới đỡ quảng cáo (anh chốt 30/09) nay lùi về dòng gọn đọc từ sổ cái.
   - Đường đọc đơn gốc dời nguyên văn sang `integrations/__tests__/pnl-rows-oracle.ts` (không phải test, chỉ test import): các test `*-ledger-db.test.ts` vẫn so "sổ = đơn gốc" trên DB dev — 86/87 ca qua 14/10 (ca lỗi là DB máy em thiếu chỉ mục trigram, có sẵn trước đó). Bỏ ca so nguyên câu trả lời hai nguồn của Trợ lý (`buildPeriodReport`) vì không còn nguồn thứ hai; bộ nạp nó dùng đã so ở test Tổng quan.
   - Đường lui của lát này: revert commit (không migration). Kiểm prod sau deploy: các báo cáo ra số như cũ, `?source=orders` bị bỏ qua, log web/worker không lỗi mới.

Tiêu chí nghiệm thu (giữ nguyên từ tệp gốc): với mọi bộ lọc, số từ sổ khớp từng đồng với số tính từ đơn gốc trên toàn bộ dữ liệu prod; báo cáo tháng của shop 300.000 đơn (dữ liệu sinh thử) dưới 2 giây.

---

## 10. Việc cần anh Trung chốt

1. Push bước 1 (mục 8 bước 1–3 đã đạt trên local).
2. Thứ tự chuyển báo cáo ở mục 9 — em đề nghị Báo cáo dòng tiền trước vì đó là nơi khách thấy sai.
3. Ngưỡng đối soát đêm: mẫu 200 đơn/đêm là mặc định em chọn (đủ để bắt lỗi hệ thống, không đủ để bắt lỗi lẻ tẻ); shop lớn có thể nâng qua `LEDGER_AUDIT_SAMPLE`.

## Phụ lục. Tệp liên quan

| Tệp | Vai trò |
|---|---|
| `backend/prisma/migrations/20260930230000_order_ledger/migration.sql` | Bảng, chỉ mục, RLS, hàm phân mảnh, hàm đánh dấu, 7 trigger, dựng dòng nháp cho đơn cũ |
| `backend/prisma/schema.prisma` | Model `OrderLedger`, `OrderLineLedger`, `OrderLedgerAudit`, enum `LedgerReturnType` (chỉ để đọc có kiểu) |
| `backend/src/lib/pnl-formula.ts` | `computePnlRow` và họ hàng, tách nguyên văn khỏi `routes/finance.ts` (route re-export, nơi import cũ không đổi) |
| `backend/src/lib/order-ledger.ts` | Dựng dòng sổ (thuần), phân bổ dòng hàng, `LEDGER_GROUPS`, đối soát dòng, phiên bản công thức |
| `backend/src/services/order-ledger.ts` | Nhặt việc, ghi sổ, cộng trong DB, tươi hóa, bảo trì, đối soát đêm, trạng thái HQ |
| `backend/src/workers/order-ledger.ts` | Worker nền (poll + bảo trì đêm) |
| `backend/src/routes/admin-ledger.ts` | Endpoint HQ (status, compare, audit, maintenance, recompute) |
| `backend/scripts/ledger-backfill.ts` | Công cụ dòng lệnh |
| `backend/src/lib/__tests__/order-ledger.test.ts` | Test thuần (phân bổ, cờ, nhóm, đối soát) |
| `backend/src/integrations/__tests__/order-ledger-db.test.ts` | Test tích hợp trên DB dev (tự bỏ qua khi chưa áp migration) |
