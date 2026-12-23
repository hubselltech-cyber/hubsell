# Màn Đơn hàng — số đơn cạnh từng hãng vận chuyển + một câu gom cho mọi số đếm

> 19/12/2026. Anh Trung: "update thêm số lượng đơn hàng ngay sau các đơn vị vận chuyển — Shopee express (100),
> JT (80)… khảo sát phương án để làm chuẩn, code sạch sẽ, chú ý mô hình lớn, đảm bảo mô hình tree".
> Trạng thái: **LIVE 14:33 19/12/2026 `4d70697a`** (anh: "Làm xong rồi thì dọn dẹp, commit và push luôn nhé") — máy chủ `/health` đúng bản
> 14:33:00, gói JS trang Đơn hàng của web có mã mới 14:33:39. CHƯA `EXPLAIN` trên production, chưa thấy số trên shop có đơn (mục 6).

## 1. Hiện trạng trước khi sửa

- Ô lọc hãng ở `frontend/src/app/orders/page.tsx` là danh sách cố định (Hỏa tốc + 8 mã `Carrier`), không có số.
- Mỗi lượt mở bảng, `GET /api/orders` chạy **5 câu đếm riêng** qua Prisma: tổng, `groupBy` trạng thái (số trên
  tab), ba chip con của tab Đã xử lý. Cả 5 đều là phép đếm trên cùng tập đơn của shop.
- Đo ở máy (mục 4): cả 5 câu đều đi hết đơn của shop qua `Order_channelId_idx` — Prisma gửi trạng thái bằng
  tham số nên các chỉ mục một phần theo trạng thái không được dùng.

## 2. Ba phương án đã cân

| | Cách làm | Kết luận |
|---|---|---|
| A | Thêm câu thứ 6: `GROUP BY carrier` | Bỏ. Thêm một lượt đi hết đơn của shop + thêm một kết nối mỗi lượt mở bảng, trong khi bể kết nối web là chỗ đang nghẽn (`P2028`, KIEN-TRUC mục 10.12). |
| B | Chỉ đếm theo hãng ở hai tab còn trong tay shop (chỉ mục một phần) | Bỏ. Tab khác không có số → ô lọc lúc có lúc không; vẫn thêm một câu. |
| **C** | **Một câu gom theo ba chiều** trạng thái × hãng × in / gói, rồi cộng ô ra mọi con số | **Chọn.** Số theo hãng có được mà không thêm lượt đọc nào; 5 câu còn 1. |

Không làm bảng đếm sẵn (bản sao dễ trôi lệch — đã rút ở KIEN-TRUC mục "4 trụ").

## 3. Thiết kế đã dựng

- `backend/src/services/order-list-counts.ts`
  - `orderCountCellsSql(scope, filters)`: bước trong gom theo trạng thái, mã hãng, **tên hãng nguyên văn**, nhóm
    in / gói; bước ngoài mới xét hỏa tốc trên các tên đã gom (cùng biểu thức `ILIKE` với `?carrier=EXPRESS`,
    nhưng chạy trên vài trăm dòng thay vì từng đơn). Bộ lọc dùng lại nguyên `orderListFilterSql` — không có
    bản luật lọc thứ ba.
  - `foldOrderListCounts(cells, filters)`: hàm thuần, cộng ô.
- Luật của từng con số:

  | Số | Bỏ lọc nào | Giữ lọc nào |
  |---|---|---|
  | `total` | — | mọi bộ lọc |
  | `counts[tab]` | trạng thái, in / gói | hãng + phần còn lại (như trước) |
  | `counts.PROCESSED_*` (3 chip) | in / gói | hãng + phần còn lại (như trước) |
  | `carrierCounts[hãng]` (mới) | hãng | trạng thái, in / gói + phần còn lại |

  → số cạnh một hãng = đúng số đơn bảng hiện ra khi bấm vào hãng đó. Đơn hỏa tốc nằm ở cả nhóm "Hỏa tốc" lẫn
  hãng của nó (đúng như hai bộ lọc đang chạy). Đơn chưa gán hãng (`carrier` NULL) không thuộc dòng nào — bộ lọc
  cũ cũng không lọc ra được, chưa đổi.
- `GET /api/orders` trả thêm `carrierCounts` (khóa `EXPRESS` + mọi mã `Carrier`, hãng không có đơn = 0); `total`
  và `counts` giữ nguyên khóa cũ. Số "khách xin hủy" vẫn là câu riêng (chỉ mục một phần sẵn có).
- Web: `frontend/src/components/shared/carrier-filter.tsx` (ô lọc tách khỏi trang; 23/12/2026 chuyển từ `components/orders/` sang `components/shared/` vì Đối soát đơn hoàn dùng chung). Chưa có số (đang tải, máy
  chủ cũ) thì chỉ hiện tên. Bản LIVE 14:33 19/12 là thẻ `<select>` gốc, số nằm trong chữ "SPX Express (100)";
  bản viên số ở mục 9 thay nó.
- App mobile: chưa đụng. Máy chủ đã trả `carrierCounts`, app gắn số vào chip hãng ở bản build sau nếu anh muốn.

## 4. Số đo ở máy (Postgres 17.10, dữ liệu giả 1,24 triệu đơn: 300 shop nền × 2.000 đơn + shop 600.000 đơn trên 3 gian + shop 40.000 đơn)

Trang đệm 8 kB được chạm / thời gian chạy; "cũ" = cộng 5 câu Prisma (chữ câu lệnh bắt từ log Prisma), "mới" = một câu gom.
Kế hoạch "biết giá trị" và "kế hoạch chung" cho cùng số ở mọi ca.

| Ca | Cũ | Mới |
|---|---|---|
| Shop 600 nghìn đơn, tab Chờ xử lý | 189.930 trang / 1,7 giây | 37.986 trang / 0,59 giây |
| Shop 600 nghìn, lọc Hỏa tốc | 189.930 trang / 8,7 giây (riêng `groupBy` 7,1 giây: 13 phép `ILIKE` trên từng đơn) | 37.986 trang / 0,58 giây |
| Shop 600 nghìn, gõ ô tìm | 189.930 trang / 5,0 giây | 37.986 trang / 2,0 giây |
| Shop 40 nghìn, tab Chờ xử lý | 12.690 trang / 77 ms | 2.538 trang / 33 ms |
| Shop nền 2.000 đơn | 665 trang / 10 ms | 133 trang / 5 ms |

Riêng câu gom nặng CPU hơn câu `groupBy` cũ đứng một mình (0,59 so với 0,33 giây trên 600 nghìn đơn) vì gom
thêm ba cột; bù lại bỏ được 4 câu còn lại.

Hàng rào `backend/scripts/plan-fence.ts` thêm 3 mục: shop nền 41 / 41 trang (trần 400).

## 5. Lỗi có sẵn test bắt được

`orderListWhere`: mảnh lọc Hỏa tốc và mảnh ô tìm đều là `{ OR: [...] }`, trải vào cùng một object nên khóa `OR`
của ô tìm đè mất lọc Hỏa tốc. Hệ quả trước khi sửa: chọn Hỏa tốc rồi gõ ô tìm thì tổng, số trên tab, nhóm ghim,
thống kê bốc hàng và "làm theo bộ lọc" tính cả đơn không hỏa tốc, còn phần đơn thường của bảng thì lọc đúng.
Đã bọc mảnh Hỏa tốc trong `AND`; thêm ca "hỏa tốc · tìm tên" vào test so hai đường.

## 6. Đã soi sau khi lên + chưa kiểm

- Đã soi 14:35 19/12 trên production bằng tài khoản công ty (không có đơn): ô lọc đủ 10 dòng, mỗi hãng kèm "(0)",
  máy chủ có trả `carrierCounts`, lượt `GET /api/orders` 257 ms, ô rộng 212 px. Tài khoản này không có đơn nên
  CHƯA thấy số thật.

- **Production**: chưa `EXPLAIN` hai kế hoạch (`force_generic_plan` / `force_custom_plan`) của câu gom trên
  database thật — luật trước khi push câu mới trên bảng `Order` (bẫy 18/12). Chưa biết 5 câu cũ trên production
  có dùng chỉ mục một phần không; nếu có thì mức giảm thật nhỏ hơn bảng trên, nhưng câu gom vẫn không đọc nhiều
  hơn câu `groupBy` cũ (cùng tập dòng).
- Danh sách mở ra của thẻ `<select>` trên Safari / Firefox (chỉ soi Chromium). Ảnh chụp không bắt được danh sách
  gốc của trình duyệt — đã đọc chữ từng dòng bằng JS.
- Số theo hãng trên dữ liệu thật của khách.

## 7. Giới hạn còn lại (chỉ ghi, không đề xuất sửa)

Câu gom vẫn đi hết đơn của shop mỗi lượt mở bảng — y như câu `groupBy` trước đó. Chi phí lớn theo số đơn của
MỘT shop, không theo cỡ bảng. Thuộc chặng 4 của kế hoạch quy mô (lưu giữ / chia bảng `Order`).

## 8. Kiểm đã chạy

- `order-list-db.test.ts`: câu gom so với đường Prisma trên 33 bộ lọc × 6 phạm vi gian (tổng, tab, chip, từng
  hãng) + ca "đơn chưa gán hãng"; `order-list-counts.test.ts` 5 ca cộng ô; `carrier-meta.test.ts` 3 ca.
- `tsc` backend + web, `npm run build` backend, eslint các tệp web đã sửa; cả bộ web 130 ca xanh.
- Cả bộ vitest backend: 4.161 xanh / 9 đỏ ở 6 tệp (sổ cái, xóa gian, mẫu vận đơn, biến cấp module) — không tệp nào import mã vừa sửa; chưa chạy lại trên bản sạch để khẳng định cả 9 đều đỏ từ trước.
- Màn local (shop thử 5.992 đơn, 6 hãng): tab Tất cả / Chờ xử lý / Đã xử lý, chọn J&T (21) → bảng 20 / 21 dòng
  đều J&T; bề ngang 1280 / 1366 / 1440 / 1700, bản tối. Ở 1440 chưa chọn hãng: hàng bộ lọc vẫn một dòng như trước.

## 9. Ô lọc kiểu viên số (19/12/2026 chiều — LIVE `72ad9cd5`: máy chủ 15:00:47, web có bản mới lúc kiểm 15:01:29)

Anh Trung: "Có phương án nào để màu các con số dễ nhìn hơn nhưng vẫn hài hòa không?" → em trình ba phương án, anh
chọn hướng viên số và dặn: "Em đo thêm kích thước các màn hình. Cái này không được bị che khuất."

- Thẻ `<select>` gốc chỉ cho một màu cho cả dòng nên không tách được con số → ô lọc dựng lại trên `Select` của
  Base UI (thư viện giao diện trang đang dùng; chưa thêm thư viện nào). Bàn phím do Base UI lo: Enter / ↓ mở,
  ↑ ↓ Home End, gõ chữ nhảy tới hãng, Enter chọn, Esc đóng.
- Số là viên riêng ở mép phải, cùng khuôn với viên đếm trên tab: dòng đang chọn viên màu chính (theo màu giao
  diện khách chọn), hãng có đơn viên xám chữ đậm, hãng 0 đơn mờ cả dòng, không viên.
- Dòng "Tất cả đơn vị vận chuyển" cũng có số: máy chủ trả thêm khóa `ALL` trong `carrierCounts` (số đơn khi bỏ
  lọc hãng, gồm cả đơn chưa gán hãng). Máy chủ cũ không trả thì dòng đó không có viên.
- Ô đóng chưa chọn hãng chỉ hiện chữ (rộng 212 px, bằng ô `<select>` cũ → hàng bộ lọc ở 1440 vẫn một dòng);
  chọn hãng thì kèm viên số. `NativeSelect sizeToText` của bản trước đã gỡ, tệp về đúng bản gốc;
  `carrierOptionLabel` cũng gỡ.
- Luật "con số không được khuất": ô đóng và danh sách không rộng quá chỗ chứa (`max-w-full`,
  `max-w-(--available-width)`); thiếu chỗ thì TÊN HÃNG co bằng "…", viên số và mũi tên giữ nguyên. Danh sách sát
  đáy màn thì tự lật lên trên; cao quá chỗ trống thì cuộn bên trong (`max-h-(--available-height)`).

### Đo (bản local, Chromium; mỗi ca: ô và danh sách nằm trọn trong màn, từng tên + từng viên số bấm trúng chính nó — không bị phần tử nào đè, không tràn, không cắt)

| Cỡ màn | Tab đã đo | Danh sách | Kết quả |
|---|---|---|---|
| 1920×1080, 1700×900, 1536×864, 1440×900 | Tất cả, Chờ xử lý, Đã xử lý | mở xuống | đạt; hàng bộ lọc một dòng |
| 1366×768, 1280×720, 1024×768 | cả ba | mở xuống | đạt; hàng bộ lọc hai dòng (như trước khi có số) |
| 1366×600, 1280×620, 1280×520 | cả ba | xuống hoặc lật lên, cuộn bên trong | đạt |
| 820×1180, 768×1024 | cả ba | mở xuống | đạt |
| 390×844, 375×667, 360×640, 320×568 | cả ba | xuống hoặc lật lên | đạt |
| 7 cỡ từ 320 tới 1920, số giả 7 chữ số, hãng tên dài nhất đang chọn | Đã xử lý | theo cỡ màn | đạt; ở 320 và 360 tên hãng trên ô co "…", số đủ |
| 1280×720, đang tích đơn (thanh thao tác hàng loạt nổi ở đáy) | Đã xử lý | mở xuống, nằm TRÊN thanh | đạt |
| 1440×900 bản tối | Đã xử lý | mở xuống | đạt |

Hai lỗi đo ra và đã sửa trước khi báo: (1) ô đóng tràn khỏi thẻ ở 320–360 px khi hãng tên dài + số 7 chữ số,
viên số bị cắt; (2) chế độ khóa cuộn mặc định của Base UI làm trang giật ngang 8–12 px lúc mở trên màn điện
thoại → `modal={false}`.

Soi production 15:02 19/12 (Chrome, màn 1905×889, tài khoản shop 21.722 đơn — số thật): ô lọc là bản viên số, rộng
212 px, danh sách mở trọn trong màn, trang không giật; tab Chờ xử lý 21 đơn = SPX 4 + J&T 15 + BEST 1 + 1 đơn chưa
gán hãng; chọn J&T (viên 15) → bảng báo "15 đơn", bỏ lọc về "21 đơn". Lượt `GET /api/orders` 321–355 ms ở bốn tab
(lượt đầu ngay sau khi máy chủ khởi động lại 4,15 giây). Phần "số thật trên shop có đơn" của mục 6 coi như đã thấy.

Chưa kiểm: Safari / Firefox, máy cảm ứng thật, `EXPLAIN` câu gom trên production. Ảnh chụp toàn màn của khung trình duyệt không bắt
được danh sách ngay sau khi mở — phải chụp vùng (zoom).
