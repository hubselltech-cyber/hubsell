# Đóng gói & Bàn giao — trạng thái nội bộ "Đã đóng gói" + Biên bản bàn giao cho ship (01/11/2026)

**Nguồn yêu cầu:** khách đang dùng Ship Xanh muốn thêm trạng thái **"Đã đóng gói"** sau "Đã in phiếu". Luồng kho của họ: in phiếu → gói → **cầm điện thoại quét lại từng kiện** để biết đã gói xong đơn nào, và **đơn nào đã hủy thì vứt lại** — vì ship thường ôm cả xấp về bưu cục mới bắn mã, lúc đó mới lòi ra đơn hủy đã đi theo.

**Anh Trung chốt 01/11 (lần 2, sau khi em làm bản đầu phức tạp hơn):** *"ở Đã in, khách chỉ cần quét bằng điện thoại thì ngay lập tức đơn nhảy sang tab Đã đóng gói. Ở tab Đã đóng gói khách chỉ việc tích tất cả → Tạo biên bản bàn giao thì sẽ ra các bản PDF tương ứng với các đơn vị vận chuyển để khách tải về in hoặc mở ra in."* Bước nội bộ, không liên quan sàn; mobile nối sau.

## 1. Luồng người dùng (bản chốt)

1. Trang Đơn hàng → tab Đã xử lý → chip **Chờ đóng gói** (tên cũ "Đã in phiếu", đổi 04/11, xem mục 5) → nút "Quét đóng gói" (hoặc mở thẳng `/orders/packing` trên điện thoại).
2. Trang quét: bắn máy quét / camera từng kiện → khung to xanh "ĐÃ ĐÓNG GÓI" + bíp; đơn **đã hủy** → khung đỏ "KHÔNG ĐƯA SHIP · ĐƠN ĐÃ HỦY — bỏ kiện lại" + hai tiếng trầm. Quét nhầm → "Bỏ dấu" ngay dòng vừa quét. Chỉ có vậy, không bảng, không nút in.
3. Về trang Đơn hàng → chip **Đã đóng gói** → tích "Chọn tất cả" → thanh hàng loạt **"Tạo biên bản bàn giao (N)"** → hộp kết quả liệt kê **mỗi hãng vận chuyển một biên bản** với nút **Mở** / **Tải về**, thêm "Mở tất cả (một file)" khi ≥2 hãng. N chỉ đếm đơn đã quét và chưa bàn giao; đơn khác trong lựa chọn bị bỏ qua và hộp nói rõ số bỏ qua.
4. Sau khi tạo, dòng đơn in **"Đã bàn giao"** — bấm vào là mở lại đúng tờ PDF đó (in lại khi kẹt giấy). Đơn gói rồi mà sàn hủy sau đó hiện **"Đã gói — lấy kiện ra"** màu đỏ (tab Hủy / Hoàn) và không bao giờ vào biên bản.

Quét thêm đợt mới rồi tạo biên bản lần nữa → biên bản **mới, số khác**, chỉ gồm đơn mới; đơn đã nằm ở biên bản cũ không in lại vào tờ khác (một biên bản = một lần ký).

## 2. Thiết kế

### 2.1 Dữ liệu (migration `20261101090000_order_packing_handover_sheet`)

| Cột / bảng | Nghĩa |
|---|---|
| `Order.packingDoneAt` | mốc quét "Đã đóng gói". Null = chưa quét (seller không dùng bước này thì luôn null → không đổi gì với họ). KHÔNG đổi `shippingStatus`, KHÔNG gọi sàn. |
| `Order.handoverSheetId` | biên bản đã liệt kê đơn; null = đã gói nhưng chưa bàn giao. Mỗi đơn ở đúng MỘT biên bản. |
| `handover_sheets` (model `HandoverSheet`) | một hãng = một biên bản: `code` BG-yyMMdd-XXXX (4 ký tự cuối id, không đếm tuần tự để hai người lập cùng lúc không đụng số), `carrier`, `carrierLabel` (tên nguyên văn sàn trả), `orderCount`, `orders` JSONB **ảnh chụp** lúc lập để in lại y nguyên, `createdById`. Không khóa ngoại tới Order. RLS bật. |
| Chỉ mục một phần `Order_packing_pending_handover_idx (channelId) WHERE packingDoneAt IS NOT NULL AND handoverSheetId IS NULL` | tập "đã gói chưa bàn giao" nhỏ; route lập biên bản lọc trên tập này. |

Migration đụng bảng `Order` → khối lấy khóa có thử lại như các migration trước (gotcha deadlock Render).

### 2.2 Quyết định lúc quét — `backend/src/lib/packing-scan.ts` (hàm thuần, test 13 ca)

| Trạng thái đơn | Kết quả | Vì sao |
|---|---|---|
| CANCELLED (kể cả đã quét trước đó) | **CHẶN** `CANCELLED` — "ĐƠN ĐÃ HỦY — bỏ kiện lại, không đưa ship" | mục đích chính của bước quét |
| PENDING | CHẶN `NOT_CONFIRMED` | chưa chuẩn bị hàng với sàn, chưa có vận đơn |
| DELIVERED | CHẶN `DELIVERED` | quét nhầm tem cũ |
| đã quét + đã lên biên bản | CHẶN `ON_HANDOVER_SHEET` | kiện đã giao ship |
| đã quét, chưa lên biên bản | **TRÙNG** (không ghi lại, báo giờ quét lần đầu) | hai người cùng gói một chồng |
| PROCESSED / SHIPPING | **GHI** `packingDoneAt` | SHIPPING = shipper quét trước shop — vẫn ghi để lên biên bản |
| + `cancelRequestedAt` | ghi + cảnh báo `CANCEL_REQUESTED` | cảnh báo, không khóa cứng |
| + chưa in phiếu | ghi + cảnh báo `NOT_PRINTED` | gói mà chưa có vận đơn dán ngoài? |

Ghi bằng `updateMany WHERE packingDoneAt IS NULL` → hai máy quét cùng kiện một lúc chỉ một bên ghi.

### 2.3 API — `backend/src/routes/packing.ts`, mount `/api/orders/packing` TRƯỚC `/api/orders` (router đơn có `/:id`), cùng chuỗi gác `requireAuth + requirePermission("orders") + requireChannel`

| Endpoint | Việc |
|---|---|
| `POST /scan {code}` | tra vận đơn / mã đơn (khớp chính xác → khớp lỏng ≥6 ký tự; KHÔNG hỏi sàn khi trượt) → `{result: PACKED\|ALREADY_PACKED\|REJECTED, reason, reasonText, warnings[], warningTexts[], order}`; 404 không thấy, 409 khớp nhiều đơn |
| `POST /unmark {orderId}` | bỏ dấu (quét nhầm) — chỉ khi chưa lên biên bản |
| `POST /handover-sheets {orderIds}` | lập biên bản từ các đơn đã tích: chỉ lấy đơn đã gói, chưa bàn giao, PROCESSED/SHIPPING (đơn hủy bị loại). Mỗi hãng một biên bản. Chống lập trùng: tạo dòng rỗng → `updateMany Order WHERE handoverSheetId IS NULL` → đọc lại đúng đơn mình giành được → ghi ảnh chụp; giành 0 đơn thì xóa dòng. 409 `NO_PACKED_ORDERS` khi không có đơn nào hợp lệ. |
| `GET /handover-sheets/pdf?ids=a,b` | PDF; nhiều biên bản → MỘT file, mỗi tờ trang mới |

Danh sách đơn `GET /api/orders`: `printed=yes` nay là **đã in CHƯA gói**, thêm `printed=packed`; `counts.PROCESSED_PRINTED` theo đó, thêm `counts.PROCESSED_PACKED`. Seller không quét thì số "Đã in" không đổi. Mobile sau này gọi đúng 3 endpoint trên + `printed=packed`, không cần API mới. Từ 02/12/2026 `printed=no` = chưa in **và chưa gói** (mục 6).

### 2.4 PDF — `backend/src/services/fulfillment/handover-sheet-pdf.ts`

A4 dọc, pdf-lib + Roboto (có dấu) + Code 128 dùng chung với phiếu xuất hàng (`drawBarcode`, `loadFonts` export từ `pick-list-pdf.ts`). Đầu tờ: số biên bản, hãng, bên giao (tên tài khoản chủ shop), lập lúc + người lập, số kiện. Bảng: STT · **mã vạch mã vận đơn** (thiếu vận đơn → mã đơn + ghi chú đỏ) · mã đơn + sàn·gian (+ nhãn HỎA TỐC) · người nhận + SĐT che 3 số giữa · ô Ký nhận/Ghi chú. Cuối: tổng kiện + hai ô ký BÊN GIAO / BÊN NHẬN. ~17 dòng/trang, trang cuối chừa chỗ ký.

### 2.5 Web

- `components/shared/scan-code-box.tsx` — ô quét dùng chung tách từ ô quét hàng hoàn (máy quét = bàn phím + camera html5-qrcode nạp động); `keepCameraOpen` cho màn đóng gói (camera không tắt sau mỗi kiện, chặn bắn lặp cùng mã trong 2 s). `scan-return-box.tsx` thành vỏ mỏng, hành vi cũ giữ nguyên.
- `/orders/packing` (`components/orders/packing/packing-page.tsx`): CHỈ ô quét + khung kết quả to + tiếng bíp (`lib/beep.ts`: 1 cao = ghi, 1 giữa = trùng, 2 trầm = chặn) + danh sách lượt quét gần đây có "Bỏ dấu". Bản đầu có bảng chờ bàn giao, 3 thẻ số, tab biên bản, nút in — **anh chốt bỏ** ("đang làm phức tạp vấn đề").
- Trang Đơn hàng: chip **Đã đóng gói** + nút sang trang quét; thanh hàng loạt thêm **Tạo biên bản bàn giao (N)** (`bulk-action-bar.tsx`) → hộp `handover-sheets-dialog.tsx` (Mở / Tải về từng hãng, Mở tất cả); ô Trạng thái: "Đã đóng gói" / "Đã bàn giao" (bấm mở PDF) / "Đã gói — lấy kiện ra" (đơn hủy sau khi gói). Deep-link `/orders?tab=processed`.

## 3. Đã kiểm local 01/11 (demo@hubsell.tech, 3010 ↔ 4010)

Quét: ghi (xanh) → quét lại (vàng "KIỆN NÀY ĐÃ QUÉT RỒI · đã quét lúc …") → đơn hủy (đỏ "KHÔNG ĐƯA SHIP") → đơn Chờ xử lý (chặn) → mã lạ (404 câu rõ) → mã đơn thay vận đơn (khớp). Chip Đã đóng gói → chọn tất cả 8 đơn → nút "Tạo biên bản bàn giao (2)" (6 đơn đã bàn giao trước bị bỏ qua, hộp nói rõ) → biên bản SPX ×2 `BG-261101-3B82`; API tạo 2 hãng → 2 tờ trong một PDF (SPX ×3, Ninja Van ×2) đúng cột, mã vạch, dấu tiếng Việt, ô ký; DB mỗi đơn đúng một biên bản. Dark + 1280 px OK. tsc BE + FE, eslint sạch; test `packing-scan.test.ts` 13/13. Chưa thử máy quét / camera thật; nút Mở PDF (window.open) chưa kiểm được trong Browser pane vì pane chặn tab mới — Tải về là đường chắc.

## 4. Hạn chế / để sau

- Đơn hủy trên sàn chỉ bị chặn khi Hubsell **đã biết** (webhook / lượt quét định kỳ, trễ tới ~30'); màn quét không hỏi sàn từng kiện. Đơn hủy SAU khi gói lộ ra bằng nhãn đỏ "Đã gói — lấy kiện ra" và không vào biên bản.
- App mobile: chưa nối — gọi `/scan` là đủ cho màn quét; tạo biên bản làm trên web.
- Không có nút đánh dấu đóng gói hàng loạt (không quét) — cố ý.
- Biên bản không có cột COD (sàn thu hộ, không phải shipper thu cho shop).
- Nếu khách in biên bản sớm rồi quét thêm: hai tờ cùng hãng, ship ký cả hai; có thể thêm "in gộp nhiều biên bản" nếu có ca thật.

## 5. Chờ đóng gói + Thống kê bốc hàng (04/11/2026)

**Anh yêu cầu:** đổi chip "Đã in phiếu" thành "Chờ đóng gói"; thêm nút Thống kê cạnh "Quét đóng gói", mở popup cộng số lượng theo sản phẩm, SKU để bốc hàng.

**Đổi tên:** chip và nhãn dòng đơn đang ở Đã xử lý. Đơn đã qua Đang giao / Đã giao vẫn ghi "Đã in phiếu", vì việc gói đã qua. Lọc vẫn `printed=yes`, đếm vẫn `PROCESSED_PRINTED`; không đổi API.

**Thống kê:** `GET /api/orders/pick-summary`, dùng chung `ordersWhere` với danh sách nên số luôn khớp bảng đang xem.

| Quyết định | Vì sao |
|---|---|
| Theo bộ lọc đang xem, không cố định trạng thái | Kho bấm Thống kê ở chip nào thì tính cho chip đó; đầu popup ghi rõ tên chip + số đơn |
| Route mới, không sửa `/api/orders/stats` | `/stats` của mobile cố định Chờ xử lý, top 50, trần 20.000 dòng; mobile đang dùng nên giữ nguyên |
| Không cắt danh sách | Thiếu một dòng là kho thiếu hàng mà không biết |
| Gom bằng `groupBy` trên `OrderItem` | Số dòng về RAM = số cặp SKU + tên, không theo số đơn; hai lượt: tổng và phần hỏa tốc |
| Cùng SKU ở nhiều gian cộng làm một dòng | Khách đặt SKU giống nhau cho cùng món hàng thật |
| Dòng không SKU tách theo tên | Tránh dồn nhiều mặt hàng vào một dòng "không có SKU" như `/stats` |
| Hỏa tốc lên đầu | Kho nhặt trước, cùng luật với mobile |
| Ảnh lấy từ dòng đơn, thiếu mới tra danh mục sàn | Đỡ một lượt truy vấn khi dòng đơn đã có ảnh |
| Không có cột số đơn từng dòng | Bốc hàng chỉ cần số lượng; `groupBy` không đếm được đơn phân biệt, thà bỏ còn hơn hiện số gần đúng |

**Anh chốt 04/11:** chip **Đã đóng gói** không hiện nút Thống kê và nút Quét đóng gói, vì hàng đã gói xong; việc còn lại ở chip này là tích đơn → Tạo biên bản bàn giao trên thanh hàng loạt. Ba chip còn lại vẫn có hai nút.

**Anh chốt lại 05/11:** hai nút **chỉ hiện ở chip Chờ đóng gói**; chip Tất cả đã xử lý và Chưa in phiếu cũng bỏ ("không có nhiều ý nghĩa" — bốc hàng và quét kiện là việc của nhóm đơn đã in phiếu, chưa gói). `orders/page.tsx`: `printedFilter === "yes"`. Hệ quả: popup Thống kê nay luôn tính cho nhóm Chờ đóng gói (vẫn theo sàn / hãng / loại đơn / từ khóa đang lọc); trang `/orders/packing` chỉ còn một cửa vào là nút ở chip này (không có mục sidebar).

**Anh đổi tên 05/11:** "Thống kê bốc hàng" → **"Phiếu nhặt hàng"** (web). **Nút ngoài trang Đơn hàng GIỮ chữ "Thống kê"** (anh chốt lại cùng ngày: khách đã quen dùng như vậy; bản em đổi thành "Phiếu nhặt hàng" đã trả lại). Đổi: tiêu đề popup, nút trong popup "Xuất thống kê" → "Xuất phiếu nhặt hàng", tiêu đề tờ in "PHIẾU NHẶT HÀNG". Tên route, tệp, hàm (`pick-summary`) giữ nguyên. Các đoạn bên dưới viết trước ngày đổi vẫn gọi tên cũ. App mobile còn ghi "Thống kê bốc hàng" (màn riêng của mobile, cần OTA) — chưa đổi.

Popup (`components/orders/pick-summary-dialog.tsx`): tab Theo SKU / Theo sản phẩm, sắp xếp ở tiêu đề Mã SKU + Số lượng, nút sao chép mã. Sản phẩm nhiều SKU hiện "N SKU". Điện thoại: mã SKU xuống dưới tên để cột Số lượng luôn thấy. Hộp chỉ gắn lúc mở nên mỗi lần mở đều tính lại và về thứ tự hỏa tốc trước. Web chưa có bảng theo đơn vị vận chuyển như mobile.

**Xuất thống kê để in (anh chốt 04/11):** nút trong popup, luôn theo SKU, 3 cột Mã SKU · Tên sản phẩm · Số lượng, giữ thứ tự seller đang xếp.

| Quyết định | Vì sao |
|---|---|
| In ngay trên trình duyệt từ số liệu popup đã tải (`lib/print-pick-summary.ts`), không dựng PDF ở backend | Bản thử pdf-lib ở backend: 5.000 SKU mất 49 giây + 268 MB RAM máy chủ web; trình duyệt dựng cùng cỡ 3,8 giây. Không tốn thêm lượt gọi API |
| Khung ẩn `iframe srcdoc` + `print()`, `sandbox="allow-same-origin allow-modals"` | In đúng tờ bảng, không in trang app; không script nào trong khung chạy được |
| Tên và mã SKU escape HTML | Dữ liệu do seller đặt trên sàn, đã thử tên chứa `<script>` / `<img onerror>` → hiện thành chữ thường |
| Dòng phạm vi in đầu tờ: chip + gian/sàn + hãng + loại đơn + khách xin hủy + từ khóa | Tờ giấy không có thanh lọc, kho đọc là biết của nhóm đơn nào |
| Tiêu đề cột lặp mỗi trang, dòng không tách qua hai trang, tổng cộng cuối bảng, số trang x/y | Bảng dài nhiều trang vẫn đọc được từng tờ rời |
| Không có nút Tải về riêng | Hộp thoại in của trình duyệt đã có Lưu thành PDF |

Chưa thử Firefox/Safari và máy in thật.

Tệp mục này: `backend/src/lib/pick-summary.ts` (+ test 9 ca), `backend/src/routes/orders.ts`, `frontend/src/components/orders/pick-summary-dialog.tsx`, `frontend/src/lib/print-pick-summary.ts`, `frontend/src/app/orders/page.tsx`, `frontend/src/lib/api.ts`, `frontend/src/lib/query-keys.ts`.

Tệp: `backend/prisma/migrations/20261101090000_order_packing_handover_sheet/`, `backend/src/lib/packing-scan.ts` (+ test), `backend/src/routes/packing.ts`, `backend/src/services/fulfillment/handover-sheet-pdf.ts`, `backend/src/routes/orders.ts` (lọc + đếm), `backend/src/app.ts`; `frontend/src/lib/api.ts`, `lib/beep.ts`, `components/shared/scan-code-box.tsx`, `components/orders/scan-return-box.tsx`, `components/orders/packing/packing-page.tsx`, `components/orders/bulk-action-bar.tsx`, `components/orders/handover-sheets-dialog.tsx`, `app/orders/packing/page.tsx`, `app/orders/page.tsx`, `components/shell/app-shell.tsx`.

## 6. Chip "Chưa in phiếu" không còn chứa đơn đã đóng gói (02/12/2026)

**Khách báo 30/11:** đơn in rồi, đóng gói rồi vẫn nằm ở mục chưa in; lọc chờ đóng gói không ra đơn nào; lọc Đã xử lý + Chưa in phiếu ra cả đơn đã in.

**Vì sao xảy ra (đọc mã, chưa tra đơn thật của khách):** dấu đã in `labelPrintedAt` chỉ được ghi qua `POST /api/orders/bulk/mark-printed`, tức chỉ khi in bằng nút In của Hubsell và có chọn Vận đơn. Không ghi khi:

| Cách in | Vì sao không có dấu |
|---|---|
| In trên Seller Center / app của sàn | Hubsell không biết |
| Web chỉ chọn Phiếu xuất hàng | Cố ý: phiếu xuất hàng không phải vận đơn |
| App bấm "Chia sẻ" sang app máy in, hoặc đóng hộp in | App chỉ tự ghi khi in qua hộp in của máy; còn lại phải bấm "Đánh dấu đã in" |
| Sàn chưa cấp vận đơn lúc in | Đơn nằm trong `failedIds`, giữ "Chưa in" để kho không sót |

Quét đóng gói vẫn ghi `packingDoneAt` cho đơn chưa có dấu in (chỉ cảnh báo `NOT_PRINTED`, mục 2.2), nên một đơn có thể vừa "chưa in" vừa "đã đóng gói".

**Lỗi đã sửa:** `printed=no` trước đó chỉ xét `labelPrintedAt IS NULL` → đơn đã gói vẫn hiện ở chip "Chưa in phiếu", chồng lên chip "Đã đóng gói". Nay:

| Chip | Điều kiện |
|---|---|
| Chưa in phiếu (`printed=no`) | `labelPrintedAt IS NULL` **và** `packingDoneAt IS NULL` |
| Chờ đóng gói (`printed=yes`) | `labelPrintedAt IS NOT NULL` và `packingDoneAt IS NULL` |
| Đã đóng gói (`printed=packed`) | `packingDoneAt IS NOT NULL` |

Ba chip rời nhau, cộng lại đủ cả tab Đã xử lý. Sửa cùng lúc: mảnh where Prisma + mảnh SQL trong `services/order-list.ts`, số đếm `PROCESSED_NOT_PRINTED` và hàng chờ `stage=PRINT` của app trong `routes/orders.ts`, nhãn dòng đơn web (đơn đã gói không còn dòng "Chưa in phiếu"). App mobile không cần bản mới: `orderStatusBadge` / `workStageOf` vốn đã coi đơn đã gói là xong, số đếm lấy từ backend. Không đổi `labelPrintedAt` khi quét — đó là mốc "phiếu ra giấy từ Hubsell lúc nào", kho vận đơn đã in dựa vào nó.

**Kiểm:** test db "ba chip con của tab Đã xử lý rời nhau…" trong `order-list-db.test.ts` (đỏ khi bỏ bản sửa). Chưa nhìn trên màn hình.

**Còn lại:** đơn in ngoài Hubsell mà chưa quét đóng gói vẫn ở "Chưa in phiếu" — không có dấu nào để biết. Chưa có quyết định; chờ biết khách in bằng cách nào.

## 7. App: lọc "Đang đóng gói" vẫn lẫn đơn đã quét + in bằng app không có dấu đã in (04/12/2026)

**Khách báo:** in 100 đơn trên app, đóng 30 đơn rồi quét sang Đã đóng gói; chiều lọc "Đang đóng gói" để xem 70 đơn còn lại thì vẫn lẫn 30 đơn đã đóng. Kèm câu "đơn in rồi app vẫn hiện chưa in".

**Hai gốc, đều ở app mobile — máy chủ lọc đúng (mục 6):**

| Gốc | Vì sao | Sửa |
|---|---|---|
| Danh sách Đơn hàng trên app không tự tải lại | Thanh tab giữ màn mounted; chỉ tải lại khi đổi bộ lọc / vuốt xuống / đi quét bằng nút Đóng gói của chính màn đó. Quét ở tab QR giữa, để app dưới nền, bấm Áp dụng với đúng bộ lọc đang xem → danh sách cũ nằm nguyên | Tải lại nền khi màn được nhìn lại + khi app từ nền quay lên lúc đang ở màn này (giữ chỗ cuộn, một request, trần 100 đơn); Áp dụng bộ lọc không đổi cũng tải lại |
| In bằng "Mở bằng app máy in" không ghi dấu đã in | Phải bấm thêm "Đã in xong N đơn"; khách bấm "Xong". Prod 04/12: 3 / 3 shop đang quét đóng gói có 0 đơn mang dấu in | Lối app máy in ghi dấu ngay khi bảng chia sẻ mở được, như web |

**Tái hiện + kiểm trên local (giả lập web):** bản cũ — lọc Đang đóng gói 10 đơn, quét gói 3 qua API, đổi tab rồi về vẫn 10, lọc lại vẫn 10. Bản sửa — 7 → 5 (đổi tab), 5 → 4 (app từ nền lên, giả lập), 4 → 3 (Áp dụng lại). CHƯA thử máy thật.

**Đã lên (04/12/2026 18:02):** commit `62b04fb9` + OTA kênh production, runtime 1.6.1, nhóm `5bd93617`. Máy còn bản 1.6.0 không nhận. Rút lại = republish nhóm `859d7db4`.

**Còn hở:** đơn in trên Seller Center / app của sàn vẫn ở "Chưa in phiếu" (Hubsell không biết); đơn đã in bằng app trước bản sửa không được bù dấu. Chưa có quyết định.

## 8. Web: khách in 500–600 đơn mà chỉ 300 đơn sang "Đang đóng gói" (13/12/2026) — LIVE 10:17 13/12 (`74da6ae2`); phần tự ghi lại ngầm (8.6) commit + push 13/12

**Triệu chứng (khách báo 08:55 13/12):** in 500–600 đơn trên web mà đơn không sang "Đang đóng gói", không biết đơn nào đã in.

### 8.1 Đã đo (prod chỉ đọc: SQL Supabase + log / Metrics Render)

Năm lượt in trên web của chủ shop này sáng 13/12, đều bằng TÀI KHOẢN CHỦ SHOP (dòng `[Đo request]` không có nhãn "nhân viên"), mỗi lượt 3 request `/bulk/labels`, đều 200:

| Lượt | Lấy phiếu xong | Dấu `labelPrintedAt` ghi được | Lỗi 502 ở proxy trong phút đó |
|---|---|---|---|
| A | 08:38:01 | 300 (231 TikTok + 69 Shopee) | 0 |
| B | 08:40:52 | **0** | **7** (08:41–08:42) |
| C | 08:47:09 | **0** | **6** (08:47–08:48) |
| D | 09:03:07 | 300 (289 TikTok + 11 Shopee) | 5 (09:03–09:04) |
| E | 09:06:45 | 243 | 0 |

- B, C, D có cùng "dấu vân tay" thời lượng ba phần (≈ 38 / 52 / 52 giây) → **in cùng 300 đơn**; 300 đơn đó chỉ có dấu ở lượt D. Khách nói đúng: in rồi mà không sang nhóm, nên in lại.
- Lệnh `POST /bulk/mark-printed` của B và C **không chạy tới mã mình**: không có dấu trong DB, không dòng `[Lỗi API]` / `[Auth]` nào, không có mã nào xóa dấu, không deploy / restart.
- Render Metrics lọc riêng mã 502, 07:00–10:10: cả buổi **19** lỗi, **18** lỗi rơi đúng ba phút trên (dịch khung đo 4 lần, mỗi lần 1 phút, để khoanh tới từng phút). 502 là proxy không nhận được trả lời từ tiến trình web → request không để lại log ứng dụng.
- Đã loại: trần 300 (`BULK_MAX`), tài khoản nhân viên / quyền, thân request quá cỡ, token (hạn 7 ngày, không có 401 theo giờ), chỗ ném lỗi giữa `printPdfBlob` và `markOrdersPrinted`, chỉ in Phiếu xuất hàng, khách in lại đơn đã có dấu.

### 8.2 Kết luận — mức chắc

- **CHẮC (lỗi thiết kế của mình):** web gửi lệnh ghi dấu ĐÚNG MỘT LẦN, không thử lại. Lệnh rớt thì 300 đơn đã ra giấy nằm lại "Chưa in phiếu", toast báo sai nghĩa ("Không lấy được vận đơn — … chặn quảng cáo"), không có nút ghi lại. App mobile có màn ghi lại, web không có.
- **RẤT CÓ KHẢ NĂNG, CHƯA CHỨNG MINH TỪNG REQUEST:** lệnh ghi dấu của B và C nằm trong số 502 đó. Gói Render hiện tại không cho xem 502 theo đường dẫn nên không chỉ đích danh được.
- **Cơ chế đã dựng lại được trên local** (http thuần, Node 24): Node mặc định đóng kết nối keep-alive sau 5 giây rảnh; tiến trình khựng (rảnh 3 giây + khựng 4 giây) thì request gửi vào kết nối đó nhận `ECONNRESET`; đặt 120 giây thì được phục vụ. Backend chưa từng đặt `keepAliveTimeout`.
- **CHƯA BIẾT:** cái gì làm tiến trình khựng đúng lúc đó. Ghép 100 vận đơn GIẢ trên máy dev chỉ kẹt tối đa 0,13 giây một nhịp — chưa đo với vận đơn TikTok thật. Log cho thấy DB nghẽn nhiều đợt sáng đó (`Unable to start a transaction in the given time`; số request cùng chạy lên 31–80 lúc xong từng phần).

### 8.3 Đã sửa (`74da6ae2`, push 10:15 13/12, backend lên 10:17)

1. `frontend/src/lib/mark-printed.ts` (mới, thuần, 11 ca test `node:test`): nhớ danh sách đơn vào localStorage TRƯỚC khi gửi → gửi ≤ 300 đơn / lệnh → lỗi tạm thời (không tới máy chủ, 408 / 429 / 5xx) thì thử lại sau 1 / 3 / 6 giây (TỰ CHỌN) → xong thì xóa khỏi chỗ nhớ. Không ném lỗi.
2. `printLabels` (arrange-shipment-dialog.tsx): hết lượt thử vẫn lỗi → MỘT cảnh báo đỏ giữ nguyên trên màn: *"Phiếu đã mở để in, nhưng chưa ghi được dấu ĐÃ IN cho N đơn … Đừng in lại; bấm Ghi dấu lại"* + nút **Ghi dấu lại**; ghi được thì bảng tự tải lại. Hàm vẫn trả `true` (phiếu đã ra hộp in) nên nơi gọi không còn báo "Không lấy được vận đơn".
3. Trang Đơn hàng: mở trang là ghi bù các đơn còn trong chỗ nhớ (F5 / đóng tab / hôm sau trong 24 giờ — TỰ CHỌN), báo "Đã ghi bù dấu ĐÃ IN cho N đơn của lượt in trước".
4. `backend/src/routes/orders.ts`: mỗi lượt ghi dấu in MỘT dòng `[In phiếu] ghi dấu đã in: gửi N · ghi mới M · chủ shop … nguồn web|app` — lần sau log trả lời được ngay lệnh có tới máy chủ không.
5. `backend/src/index.ts`: `keepAliveTimeout` 120 giây (TỰ CHỌN), `headersTimeout` lớn hơn 5 giây; `HTTP_KEEP_ALIVE_MS=0` → về mặc định Node (đường lui không cần deploy mã).

Giữ nguyên luật README: `/bulk/labels` chỉ đọc, dấu ghi SAU khi hộp in mở.

### 8.4 Đã kiểm ở local (13/12, sàn giả lập `FULFILLMENT_FAKE=1`, tài khoản demo, hộp in thay bằng bộ đếm)

- Lệnh rớt 1 lần → tự thử lại, 2 đơn sang "Đang đóng gói", toast xanh như cũ.
- Rớt cả 4 lần → chỉ hiện cảnh báo đỏ + nút; bấm **Ghi dấu lại** → ghi được, bảng tải lại.
- Rớt cả 4 lần rồi tải lại trang → tự ghi bù, chỗ nhớ sạch.
- tsc backend + frontend sạch, eslint các tệp đụng tới sạch, 11 / 11 ca test xanh.

### 8.5 CHƯA làm / chưa kiểm

- `next build` frontend sạch trước khi push; `/health` đổi sang `74da6ae2` lúc 10:17:26, 23 lần đo trong lúc đổi bản đều 200. Chưa có lượt in thật nào của khách trên bản mới; chưa soi màn tối (bấm nút đổi màu khi cảnh báo đang hiện không ăn, ép lớp `dark` bằng tay thì thẻ cảnh báo vẫn nền sáng — chưa kết luận được) / màn hẹp của cảnh báo mới.
- Chưa chạy với hộp in thật của Chrome (JS bị dừng trong lúc hộp in mở — các lần thử lại sẽ chạy tiếp sau khi đóng hộp in; suy từ cách Chrome chạy, chưa thử).
- Chưa tìm ra thứ làm tiến trình web khựng đúng lúc xong 300 vận đơn; `keepAliveTimeout` chưa có số đo trên prod (sau khi lên: đếm lại 502 ở Render Metrics vào giờ khách in).
- Hộp thoại Chuẩn bị hàng dùng chung `printLabels` nên được sửa theo, chưa bấm thử riêng luồng đó.
- Lượt E (243 đơn) có dấu lúc 09:06 — chưa rõ khách hay bên mình bấm, và 243 đơn đó đã ra giấy thật chưa.
- Khách đã in cùng 300 đơn ba lần (B, C, D) → có thể thừa hai xấp tem; chưa nhắn khách.

### 8.6 Tự ghi lại ngầm (13/12, anh: "Phải ghi dấu thủ công à? Có chuyển tự động được không?" → "Duyệt, đưa lên") — COMMIT + PUSH 13/12

Bản `74da6ae2` tự động ở hai chỗ (thử lại 3 lần ngay sau khi in; ghi bù lúc mở lại trang) nhưng nếu khách cứ để nguyên trang thì phải bấm nút. Thêm:

- Trang Đơn hàng gọi `flushPendingPrintMarks` lúc mở và mỗi `PENDING_MARK_RETRY_MS` = 30 giây (TỰ CHỌN) khi trang còn mở. Không có đơn chờ thì chỉ đọc localStorage, không gọi máy chủ; đang có lệnh ghi dấu chạy dở thì đứng ngoài (khỏi gửi trùng).
- Ghi được → cảnh báo đỏ tự tắt (toast có id cố định `print-unmarked`), báo "Đã tự ghi dấu ĐÃ IN cho N đơn của lượt in trước", bảng tự tải lại.
- Chữ cảnh báo đổi: "… Đừng in lại: Hubsell đang tự ghi lại, xong sẽ báo." Nút đổi tên **Ghi ngay** (chỉ để ai muốn ghi liền).
- Kiểm local: lệnh rớt cả 4 lần của lượt in + 2 lần đầu của nhịp ngầm → lần kế ghi được sau ~6 giây, cảnh báo tự tắt, chip 51 → 49 / 16 → 18, chỗ nhớ sạch, không bấm gì. tsc + eslint sạch, 11 ca test cũ xanh (lib không đổi).
- `next build` frontend sạch trước khi push. Push `d3c7cea5` 10:26; 10:28:56 tệp JS của trang Đơn hàng trên `app.hubsell.vn` đã có chuỗi `print-unmarked` → bản web mới ĐÃ LÊN (app.hubsell.tech chuyển hướng 307 sang app.hubsell.vn nên phải dò ở tên miền .vn). CHƯA: ca máy chủ sập lâu (mỗi máy còn đơn chờ gửi tối đa 4 lệnh / 30 giây — chưa mô phỏng nhiều máy); hai tab cùng mở cùng ghi bù (lệnh ghi dấu chạy lại không hại, chỉ có thể báo hai lần).

## 9. Phiếu nhặt hàng dạng lưới (16/12/2026) — LIVE 22:06 16/12 (`efd40f34`)

**Khách xin (anh gửi ảnh Salework):** popup Thống kê có dạng lưới, mỗi sản phẩm một thẻ, trong thẻ là từng phân loại × số lượng. Anh duyệt 16/12: "ok em làm đi. chú ý tới tỉ lệ màn hình và làm đẹp chút nhé".

| Quyết định | Vì sao |
|---|---|
| Tab Theo sản phẩm = lưới, tab Theo SKU = bảng như cũ; không có nút Bảng / Lưới | Hai tab đã đủ, khách đỡ rối |
| Trình duyệt nhớ tab dùng lần trước | Người quen xem lưới không phải bấm lại mỗi lần mở |
| Máy chủ trả thêm `productGroups`; **KHÔNG sửa `byProduct`** | `byProduct` gom theo `productName` (có sẵn đuôi phân loại) nên vẫn tách từng phân loại. App mở sẵn tab này và kho đọc size ở đó: gộp lại thì bản app đang cài chỉ còn "6 SKU × 7" |
| Chỉ dòng CÓ phân loại gom theo tên sản phẩm (cùng luật `groupOrderLines`) | Dòng không tách được phân loại thì gom theo đúng tên của nó |
| Cùng phân loại khác SKU = hai dòng; trùng cả chữ phân loại lẫn SKU = cộng một dòng | Hai dòng giống hệt nhau thì kho không phân biệt được |
| Gom từ dòng hàng, không dựng từ `bySku` | Shop đặt SKU "M" cho nhiều sản phẩm thì `bySku` đã dồn làm một, dựng từ đó là sai tên hàng |
| Trong thẻ xếp theo size (`comparePosVariantNames`); thẻ hỏa tốc lên đầu | Dò theo kệ; kho nhặt hỏa tốc trước |
| Chân thẻ nhiều phân loại ghi "Tổng" | Anh chốt 16/12 |
| Trên 10 phân loại: thẻ chiếm trọn hàng, chia cột bên trong | Thẻ 24 phân loại không kéo cao cả hàng. Mức 10 là em tự chọn |
| Ảnh riêng từng phân loại chỉ khi các ảnh khác nhau | Chung một ảnh thì lặp lại chỉ thêm rối |

Popup rộng tối đa 80rem: 4 thẻ một hàng từ màn 1280 trở lên, 2 ở 768, 1 ở điện thoại. Tờ in giữ 3 cột theo SKU.

**Đã kiểm trên máy:** 5 test mới; đo tràn bằng script ở 320 / 375 / 768 / 1280 / 1366 / 1440 / 1700 / 1920 + nền tối, không tràn (24 phân loại, SKU hơn 50 ký tự, số 5 chữ số, không ảnh, không SKU); 1.509 thẻ vẽ 0,65 giây ở bản dev; build web đạt. **Chưa kiểm:** đơn thật trên production, Safari / Firefox.

App chưa có dạng lưới; khi làm thì dùng `productGroups`.

Tệp: `backend/src/lib/pick-summary.ts` (+ test), `frontend/src/components/orders/pick-product-grid.tsx`, `pick-summary-dialog.tsx`, `frontend/src/lib/api.ts`.

### 9.1 Chỉnh theo ảnh đơn thật (17/12/2026) — LIVE 10:58 17/12 (`59474951`)

Anh gửi ảnh lưới chạy với đơn thật trên web và xin ba ý:

| Ý của anh | Đã làm |
|---|---|
| Bỏ dòng "N phân loại" để đường kẻ các thẻ thẳng nhau | Bỏ. Tên tối đa 3 dòng, vừa bằng chiều cao ảnh, nên mọi thẻ cùng hàng có đường kẻ cùng mức |
| Có tùy chọn xem bảng / lưới | Nút Bảng / Lưới cạnh nút Xuất, dùng được ở CẢ hai tab, nhớ riêng từng tab (khóa `hubsell-pick-summary-view`). Mặc định như cũ: Theo SKU = bảng, Theo sản phẩm = lưới. Thay quyết định "không có nút Bảng / Lưới" của ngày 16/12 |
| Sản phẩm nhiều phân loại đứng cạnh nhau, xếp nhiều tới ít | `arrangePickGroups`: số phân loại giảm dần, rồi số lượng, rồi tên |

- **Hỏa tốc thành khối riêng ở trên** (tiêu đề "Hỏa tốc" / "Còn lại"; phiếu không có hỏa tốc thì không hiện tiêu đề): trộn chung thì thẻ hỏa tốc một phân loại lại nằm cạnh thẻ bốn phân loại, so le như cũ.
- **Bảng theo sản phẩm (mới):** dòng sản phẩm có tổng, phân loại thụt bên dưới; xếp được theo số lượng.
- ⛔ Đừng gộp cột (`colSpan`) trong bảng này: cột SKU ẩn trên điện thoại, gộp là sinh cột ma làm tràn.
- Kiểm: 5 test web; 4 cách xem × 320 / 375 / 640 / 768 / 1280 / 1366 / 1440 / 1700 / 1920 + nền tối, không tràn, 0 hàng thẻ lệch kẻ; build đạt. Máy chủ không đổi.

Tệp: `frontend/src/lib/pick-groups.ts` (+ test), `components/orders/pick-product-table.tsx`, `pick-product-grid.tsx`, `pick-summary-dialog.tsx`.

## 10. Khách nhập SKU sau khi đơn đã về: phiếu nhặt hàng báo "Không có SKU" (17/12/2026) — LIVE 14:52 17/12 (`a8ce4a14`)

**Gốc (đã xác nhận trên prod, gian Shopee `cmvjbwjvk07ynkl3rt0zy9963`):** dòng đơn chốt `channelSku` một lần lúc tạo đơn. Lượt kéo 03:16 17/12 cả 384 phân loại trống SKU; lượt 14:26 có 8 phân loại mang mã (`1-size0…4`, `3-size1…3`), tồn 99 / 0 / 75 trùng ảnh khách. Dòng đơn vẫn giữ mã máy.

**Đã sửa** (`backend/src/services/order-line-sku-refill.ts`, gọi ở cuối `marketplace/product-sync.ts`): lượt kéo danh mục thấy phân loại đổi từ mã máy sang mã người bán thì điền mã đó vào đơn chưa giao cho hãng.

- Khớp theo `externalId`; chỉ thay mã máy, không đè mã đã có; chỉ ghi cột `channelSku` (giá vốn, nối kho, tiền không đổi). Bỏ qua đơn có hóa đơn điện tử. Lazada không áp dụng (dòng đơn không có id phân loại).
- Phạm vi: Chờ xử lý 45 ngày, Đã xử lý 15 ngày (hai số tự chọn).
- ⛔ Đừng cho đơn mới nhận SKU trước khi danh mục đổi: cùng một món sẽ thành hai dòng (có / không SKU) trên phiếu.
- ⛔ Đừng tìm dòng đơn bằng `externalId = ANY(…)`: đo prod 12,5 giây / 345.000 khối ở gian 2.400 đơn một ngày. Đi từ đơn chưa giao ra: 65.000 khối, ~10 giây khi phải đọc đĩa; gian của khách 10 ms. Chỉ chạy khi có phân loại vừa được nhập SKU.
- Không migration, không gọi thêm sàn, web và app không phải đổi.

**Chạy bù:** danh mục đã có SKU từ trước bản sửa thì lượt kéo không thấy "vừa đổi mã" → `npx tsx scripts/order-line-sku-refill.ts <channelId>` (chỉ đếm), thêm `--apply` để ghi. Gian của khách ĐÃ chạy ~14:55 17/12: ghi 13 / 37 dòng, đếm lại còn 0, mọi dòng khớp danh mục; 24 dòng còn lại thuộc sản phẩm chưa có SKU trên Shopee lúc 14:26.

**Kiểm:** 5 test trên database máy dev (`order-line-sku-refill-db.test.ts`). Toàn bộ test máy chủ còn 7 cái hỏng giống hệt bản chưa sửa.

## 11. Bấm "Tạo biên bản bàn giao" báo "Lỗi máy chủ nội bộ" (19/12/2026) — LIVE 20:43 19/12 (`26f05fca`)

**Anh Trung gửi ảnh 19/12:** web hiện thông báo đỏ "Lỗi máy chủ nội bộ" khi tạo biên bản bàn giao.

### 11.1 Gốc — mức chắc

- **Chắc (đọc mã + đo ở máy dev):** trong giao dịch lập biên bản, câu đọc lại "đơn vừa giành được" lọc trần `WHERE "handoverSheetId" = <mã tờ>`. Cột này KHÔNG có chỉ mục (chỉ có chỉ mục một phần cho tập `handoverSheetId IS NULL`, mục 2.1) nên Postgres quét tuần tự **cả bảng đơn của mọi shop**. `EXPLAIN` ở máy dev: `Seq Scan on "Order"`, bỏ 32.336 / 32.336 dòng. Hàng rào `scripts/plan-fence.ts` trên bảng giả 352.750 đơn: câu cũ chạm 9.440 trang (= cả bảng), câu mới 1.273 trang cho 500 đơn.
- **Chắc:** giao dịch đó dùng hạn mặc định của Prisma (5 giây chạy, 2 giây chờ kết nối); vượt là lỗi `P2028`, trình xử lý lỗi chung trả 500 "Lỗi máy chủ nội bộ". Giao dịch lùi sạch nên không có biên bản dở.
- **CHƯA xác nhận trên production:** chưa đọc được dòng `[Lỗi API]` của lượt khách bấm (công cụ chặn em mở trang Logs của Render tối 19/12). Còn một khả năng khác cho cùng thông báo: hết 2 giây chờ kết nối vì bể 5 kết nối đang bận (`P2028` "Unable to start a transaction", việc đang theo ở docs KIEN-TRUC mục 10.1). Bản sửa xử lý cả hai, nhưng lỗi thật là cái nào thì phải xem log.
- Suy ra, chưa đo: bản 01/11 chạy được lúc bảng đơn còn nhỏ, lượt quét dài dần theo cỡ bảng (database 10,7 GB, đĩa chạm trần đọc — ghi ở ha-tang) tới lúc vượt 5 giây. Chưa biết biên bản cuối cùng lập được trên production là ngày nào.

### 11.2 Đã sửa

- `backend/src/services/fulfillment/handover-sheet-claim.ts` (mới): `claimedOrderIdsSql(sheetId, orderIds)` đọc lại theo **khóa chính** của các đơn trong nhóm (`id = ANY(…) AND handoverSheetId = …`); `HANDOVER_TX_OPTIONS` = 30 giây chạy + 10 giây chờ kết nối.
- `backend/src/routes/packing.ts`: dùng câu trên; dòng ảnh chụp lấy từ danh sách ứng viên đã đọc ngay trước đó (giữ thứ tự quét), không đọc lại cả dòng đơn.
- Vì sao nới hạn giao dịch: một tờ tối đa 500 đơn, mỗi đơn bị ghi hai lần (gắn mã biên bản; mốc rời kho + xóa dấu giữ) và cả hai lần đều đụng cột nằm trong điều kiện của chỉ mục một phần, nên Postgres thêm mục vào mọi chỉ mục của bảng đơn; cộng thời gian chờ khóa đơn mà webhook đang giữ. **30 / 10 giây là số TỰ CHỌN theo tiền lệ `SALE_TX_OPTIONS` của Bán tại quầy, chưa đo trên production.**
- ⛔ Đừng lọc bảng đơn theo `handoverSheetId = …` mà không kèm khóa chính hoặc gian. Cần tra "đơn của tờ X" thì đọc `handover_sheets.orders` (ảnh chụp có `orderId`).
- Không migration, không đổi sổ, không gọi sàn. Web và app không đổi, app không cần OTA.

### 11.3 Đã kiểm (máy dev, 19/12)

- `routes/__tests__/handover-sheets-http-db.test.ts` (mới, 2 ca qua HTTP): mỗi hãng một tờ, ảnh chụp theo thứ tự quét, đơn rời kho nguồn HANDOVER, bộ đếm giữ trừ đúng; đơn chưa gói / đã hủy / của shop khác không lọt; bấm lần hai trả 409 không sinh tờ rỗng; tờ sau không lấy đơn của tờ trước; PDF mở được.
- `scripts/plan-fence.ts` thêm 2 mục: câu mới trần 4.000 trang (đo 1.273 ở cả hai kế hoạch) + ca tự kiểm "bản cũ phải bị bắt" (9.440 trang, quét tuần tự `Order`). Cả hàng rào đạt.
- Lập thử MỘT tờ 500 đơn đang giữ hàng qua HTTP: 201 sau 0,43 giây, 500 / 500 đơn rời kho (bảng đơn máy dev 32 nghìn dòng — không nói lên tốc độ production).
- `tsc`, `npm run build` backend, test `packing-scan` + `stock-committed`: xanh.

### 11.4 CHƯA làm / chưa kiểm

- Bản sửa lên production: push 20:41, máy chủ `/health` trả đúng bản `26f05fca` lúc 20:43:55 19/12 (hỏi mỗi 30 giây; 20:43:24 còn bản cũ). Mới kiểm tới đó — CHƯA có lượt lập biên bản nào trên production sau khi sửa (em không tự bấm: lập biên bản là ghi vào đơn thật của shop).
- Chưa đọc log production của lượt lỗi; chưa bấm thử trên production sau khi sửa.
- Thấy khi đọc mã, CHƯA sửa: số biên bản `BG-yyMMdd-XXXX` lấy 4 ký tự cuối của mã ngẫu nhiên và có ràng buộc duy nhất theo (chủ shop, số). Hai tờ cùng shop cùng ngày trùng 4 ký tự (xác suất 1 / 65.536 mỗi cặp) thì lượt lập cũng ra 500.
- Thấy khi đọc mã, CHƯA sửa: lập nhiều hãng một lượt, tờ đầu ghi xong mà tờ sau lỗi thì khách nhận 500 dù tờ đầu đã có. Tờ đó vẫn mở được từ dòng đơn (nhãn biên bản trên dòng).
