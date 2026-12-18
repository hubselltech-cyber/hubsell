# Bán tại quầy + Công nợ khách hàng / nhà cung cấp — khảo sát và đề xuất (02/12/2026)

> Anh Trung 02/12/2026: "Bán tại quầy vào Quản lý kho — có danh sách hàng để chọn, avatar sản phẩm, một bên là nhảy số lượng,
> thành tiền, in hóa đơn. Công nợ khách hàng. Công nợ nhà cung cấp (mình có rồi) nhưng cần rõ ràng dễ thấy hơn. Khảo sát đối thủ,
> đặc biệt Sapo, KiotViet. Giao diện khoa học, dễ dùng, dễ thao tác. Để ý mô hình lớn, tránh sập app."
>
> Trạng thái (03/12/2026 10:13): **LÁT 1a → 3 ĐÃ LÊN PROD** (ba commit `1179c33d`, `43e9ae32`, `76d7fffb` — mục 29). Lát 4 (hóa đơn điện tử cho đơn quầy) + lát 5: làm tiếp từ 04/12 hoặc khi anh gọi (mục 28, 29). Tiêu đề các mục 21–27 ghi trạng thái LÚC VIẾT ("chưa commit", "chưa push") — trạng thái hiện tại xem dòng này và bảng mục 20. Mockup màn bán: artifact "Màn Bán tại quầy" (link trong PROGRESS 02/12).
>
> Liên quan: [QUAN-LY-KHO-TAI-CAU-TRUC.md](QUAN-LY-KHO-TAI-CAU-TRUC.md) mục 0.3 (bán offline đi qua kho), mục 8 (khảo sát công nợ 08/11 —
> KHÔNG làm lại ở đây), mục 8.1 (công nợ NCC bản hẹp đang chạy).

## 1. Điều quan trọng nhất: chuyện này ĐẢO một quyết định cũ

08/11/2026 anh chốt "làm bản hẹp NCC": **⛔ không menu Công nợ, ⛔ không công nợ khách**. Lý do khi đó (em viết ở mục 8): "nếu khách
nói nợ khách sỉ thì đó là bán hàng/CRM, không phải kho". Hôm nay anh mở chính phần bán hàng (bán tại quầy) → nợ khách sỉ lấy hàng
tại quầy giờ có chỗ đứng tự nhiên. **Em đồng ý đảo**, với điều kiện: công nợ khách sinh ra từ **hóa đơn bán tại quầy** (trả thiếu = nợ),
không phải sổ nợ tự do; và vẫn không định khoản / không tuổi nợ kiểu kế toán. Việc đặt menu "Công nợ" riêng → anh chốt ở mục 8.

## 2. Hubsell đã có gì (đọc mã 02/12)

| Mảnh | Có chưa | Ở đâu |
|---|---|---|
| Kênh `OFFLINE` ("bán tại quầy") | Có trong schema, **chủ shop không tạo được** — `POST /api/channels` khóa (routes/channels.ts:177, comment: "khi làm bán tại quầy thì mở lại kèm tên rõ nghĩa") | schema `ChannelName` |
| Đơn OFFLINE không tính trần gói / phí vượt | Có | plan-enforcement.ts:239, plan-overage.ts:327 |
| Đơn OFFLINE vào Lãi/Lỗ, sổ cái đơn, tờ khai thuế | Có (phí = 0; đổi "Đã giao" tự quyết toán tiền về = tiền hàng) | order-ledger, net-profit, routes/orders.ts:729, tax-declaration.ts:280 |
| Tạo đơn tay | **Không có route nào** | — |
| Trừ kho theo đơn đúng một lần + đẩy "Có thể bán" lên sàn | Có (`deductStockTx` khóa đơn + sắp theo productId; `stageStockPush` trong giao dịch, `finishStockPush` sau commit) | integrations/order-stock.ts, inventory-push.ts |
| Phiếu xuất "Bán ngoài sàn" (đường tạm hiện nay) | Có — trừ kho nhưng **không có doanh thu** | lib/stock-reason.ts `OFFLINE_SALE` |
| Sản phẩm kho: ảnh, giá bán `sellingPrice`, mã vạch 13 số, cha–con | Có (một ảnh / sản phẩm) | schema Product |
| Tìm sản phẩm | ILIKE trên sku/mã vạch/tên — **không chỉ mục trigram trên Product**, **không có endpoint tra đúng một mã vạch** | routes/products.ts:248 |
| Ô quét liên tục có hàng chờ (không khóa ô) | Có, dùng chung | components/shared/scan-code-box.tsx |
| Công nợ NCC theo phiếu nhập + Ghi trả tiền | Có, nhưng nằm sâu: Tổng kho › tab Phiếu kho / Nhà cung cấp | mục 8.1 |
| Khách hàng (bảng Customer) | **Không có** — Order chỉ có `customerName/customerPhone` | — |
| Sổ quỹ của shop | **Không có** (Sổ quỹ hiện là của HQ); gần nhất là Thu chi vận hành `OperatingExpense` | /finance/expenses |
| In hóa đơn K80 / K58 | **Không có** (chỉ A4 phiếu kho, tem mã vạch, biên bản PDF) | — |

→ **Kết luận kiến trúc:** mỗi lần bán tại quầy = **một Order trên gian OFFLINE "Cửa hàng"**, KHÔNG phải phiếu xuất. Đi đường này thì
doanh thu, lãi/lỗ, tờ khai, trừ kho, đẩy tồn lên sàn đều chạy bằng máy móc có sẵn; chỉ phải viết route tạo đơn + màn bán + bảng khách.

## 3. Đối thủ làm thế nào (nguồn chính thức, đọc 02/12)

Ký hiệu: ✅ đã đọc trang chính thức · ~ chỉ thấy qua tóm tắt tìm kiếm · ? chưa kiểm được.

### 3.1 Màn bán

| | KiotViet | Sapo | Nhanh.vn | Khác |
|---|---|---|---|---|
| Lưới ảnh sản phẩm | ✅ chế độ "Bán thường" lưới ảnh + lọc nhóm hàng / màu / size; "Bán nhanh" chỉ gõ + quét | ✅ "Chọn nhanh sản phẩm" lưới ảnh theo danh mục cho màn cảm ứng (03/2025) | ✅ gõ ≥ 3 ký tự ra gợi ý, không lưới | Shopify "Smart grid" cấu hình ô; Odoo lưới ảnh, chỉ nạp giới hạn số SP khi mở ca |
| Số lượng | ✅ F6 đổi "Nhập nhanh" (quét/Enter +1) ↔ "Nhập thường" | ✅ phím ↑/↓ tăng giảm, Home về ô SL | ✅ quét lặp, sửa cột SL, hoặc ô SL cạnh ô tìm | |
| Giảm giá | ✅ từng dòng (tiền/%) + cả đơn | ✅ F6 chiết khấu đơn, 4 chính sách "Sửa giá khi bán" | ✅ một hóa đơn chỉ một kiểu: theo dòng HOẶC tổng | |
| Khách | ✅ F4 tìm tên/mã/SĐT, nút + tạo nhanh | ✅ F4 | ✅ F4 | |
| Thanh toán | ✅ F8 ô "Khách thanh toán", tự tính "Tiền thừa trả khách", gợi ý mệnh giá, F9 Thanh toán, nhiều phương thức | ✅ thanh toán 1 bước / 2 bước, gợi ý 100K/200K/500K, "Nhiều phương thức", tích "In hóa đơn tự động" | ✅ tiền mặt + CK + thẻ kết hợp; **trả thiếu → tự ghi nợ + hẹn ngày trả** | Shopify "Partially paid" thu nốt sau; Odoo "Customer Account" = phương thức mua chịu |
| QR chuyển khoản | ✅ QR động có tiền, tự xác nhận khi ngân hàng báo, đọc số tiền ra loa | ✅ "Mã QR thanh toán" trên hóa đơn | ✅ tự khớp TPBank/VPBank/MoMo; tab "Chờ xác nhận" khi khách sửa nội dung CK | Pancake khớp Techcombank/MB |
| Nhiều đơn cùng lúc | ? | ✅ "Lưu đơn tạm", Alt+2 chuyển đơn | ✅ F1 thêm tab, **tab lưu IndexedDB** | Square/Loyverse "open tickets" |
| Phím tắt | ✅ F4/F6/F7/F8/F9 (đủ bộ: ?) | ✅ 22 phím chính thức (tài liệu tự mâu thuẫn F9) | ✅ F1 F3 F4 F6 F8 F9 F10 | |

### 3.2 In

- KiotViet ✅ A4 + K80, tối đa 5 mẫu / loại, soạn mẫu gõ "/" chèn từ khóa; in không hỏi bằng cờ trình duyệt `--kiosk-printing`.
- Sapo ✅ K57/58, K80, A4, A5; từ khóa "Mã QR thanh toán", "tiền thừa trả khách", "khách còn phải trả" trên mẫu.
- Nhanh ✅ in qua driver hệ điều hành. BigSeller ~ máy in nhiệt Bluetooth 58 mm.
- Ba đường kỹ thuật: (a) in trình duyệt + CSS `@page { size: 80mm auto }` — đơn giản, có hộp in trừ khi bật kiosk;
  (b) ESC/POS thô qua QZ Tray (app nền); (c) WebUSB/WebSerial — chỉ Chrome/Edge, phải xin quyền thiết bị.

### 3.3 Chạy khi mất mạng

- Sapo ✅ mô tả kỹ nhất: tự chuyển offline, đơn vào "danh sách chờ đồng bộ"; chạy được tiền mặt / in / giảm tay / tạo khách; KHÔNG chạy:
  QR, ca, hóa đơn điện tử, khuyến mãi tự động, xem công nợ; đồng bộ tự động + nền 30' + bấm tay; đơn lỗi hiện đỏ có lý do.
  **Cảnh báo của chính Sapo: xóa bộ nhớ trình duyệt / dùng ẩn danh trước khi đồng bộ là mất vĩnh viễn đơn.** Không có luật xử lý lệch tồn.
- KiotViet ✅ bán offline, bấm "Đồng bộ tất cả" hoặc tự động; không nói xử lý lệch tồn.
- Loyverse / Square ✅: nhãn "Chưa đồng bộ", **không cho đăng xuất khi còn đơn chưa đẩy**, Square đặt hạn 72 giờ. Hoàn tiền phải có mạng.

### 3.4 Công nợ khách

- KiotViet ✅ hồ sơ khách tab "Nợ cần thu từ khách"; "Thanh toán" tự phân bổ vào hóa đơn cũ trước (hoặc chọn từng hóa đơn) → "Tạo phiếu thu";
  "Tạo QR" thu nợ; **hạn mức nợ theo số tiền + số ngày**, tùy chọn chặn hay cho nợ thêm, "Không ghi nhận công nợ cho khách lẻ", khách quá hạn chữ đỏ,
  Tổng quan có ô đếm khách vượt hạn mức; khách đồng thời là NCC → gộp nợ ròng.
- Sapo ✅ để trống "Tiền khách đưa" rồi Thanh toán = nợ cả đơn; thu nợ trên đơn hoặc Sổ quỹ, phân bổ cũ trước; báo cáo nợ đầu kỳ + phát sinh = cuối kỳ;
  app "Quản lý công nợ" (03/2025) gom nợ khách + NCC một chỗ, lịch sử mọi thay đổi. Không thấy hạn mức nợ.
- Nhanh ✅ hóa đơn không hạn trả → mặc định 7 ngày; thu theo số dư hoặc từng hóa đơn; **không xóa nợ trực tiếp**, phải xóa chứng từ gốc / lập phiếu bù.
- Pancake ✅ công nợ là app cài thêm; "Điều chỉnh" thay hẳn số nợ; hạn mặc định 30 ngày.

### 3.5 Công nợ NCC — "dễ thấy" ở đâu

- KiotViet ✅ Nhà cung cấp → tab "Công nợ"; "Thanh toán" tự phân bổ vào các phiếu nhập; "Tạo phiếu chi & In"; chiết khấu thanh toán.
- Sapo ✅ Nhà cung cấp → Công nợ; trả lúc nhập tự sinh phiếu chi vào Sổ quỹ (phiếu tự sinh không xóa được); báo cáo đầu kỳ/tăng/giảm/cuối kỳ;
  2025 gom vào app "Quản lý công nợ" cùng nợ khách → **xu hướng gom hai chiều nợ vào MỘT chỗ**.
- Hubsell hiện: trả nợ **từng phiếu một** (không trả một cục cho nhà rồi tự phân bổ), tổng nợ chỉ thấy khi vào tab Nhà cung cấp.

### 3.6 Ca làm việc

KiotViet ✅ / Sapo ✅: mở ca nhập tiền đầu ca → đóng ca đếm tiền mặt thực tế → chênh lệch; phiếu bàn giao khóa sau khi tạo; báo cáo ca theo phương thức.

### 3.7 Quy mô / hiệu năng

- Không bên VN nào công bố giới hạn SKU hay cách đệm. Review thiên vị chê Sapo "nhiều màn".
- Odoo ~ mặc định nạp 20.000 SP vào trình duyệt khi mở ca → danh mục lớn mở ca chậm (nguồn forum); có module đệm IndexedDB chỉ kéo phần đổi.
- Nhanh ✅ đẩy tồn lên sàn trễ 5–10 phút, khuyên **chỉ một app ghi tồn lên Shopee** (nhiều app ghi đè nhau).

### 3.8 Giá (tham khảo)

KiotViet 270k / 330k / 490k / tháng (một thông báo khác ghi 250k / 310k — mâu thuẫn); gói thấp nhất đã có nhắc nợ + công nợ NCC.
Sapo 170k → 999k / tháng, mọi gói bán lẻ có bán tại quầy + bán khi mất mạng. Salework: không thấy POS (theo mô tả App Store, chưa kiểm trong app).

**Nguồn:** kiotviet.vn/huong-dan-su-dung-kiotviet/{man-hinh-ban-hang, retail-thanh-toan, retail-thiet-lap/quan-ly-mau-in, retail-tra-hang,
retail-khach-hang, retail-nha-cung-cap, retail-ket-ca, huong-dan-hoa-don/tao-hoa-don-o-che-do-offline}; help.sapo.vn/{huong-dan-su-dung-phim-tat-shortcut,
cau-hinh-va-thao-tac-tren-man-hinh-ban-tai-quay, thanh-toan-don-hang-ban-tai-quay-pos, ghi-nhan-cong-no-khach-hang-…, thanh-toan-cong-no-khach-hang,
huong-dan-chuyen-che-do-ban-tu-online-sang-offline-…, quan-ly-ca-ban-hang, thiet-lap-mau-in-hoa-don-kem-qr-thanh-toan}; sapo.vn/cap-nhat-tinh-nang/*;
pos.manual.nhanh.vn/pos/{kenh-ban/cua-hang/ban-le, ke-toan/cong-no}; docs.pos.pages.fm/pos/*; help.shopify.com sell-in-person; squareup.com/help 5097, 7777;
help.loyverse.com offline-work-of-pos; odoo.com/documentation point_of_sale.
**Chưa kiểm được:** giỏ hàng trái hay phải ở KiotViet/Sapo bản máy tính; bộ phím đủ của KiotViet; offline của Nhanh/Pancake/Haravan; phàn nàn lag danh mục lớn.

## 4. Học gì, tránh gì

**Học:** (1) trả thiếu = nợ, không cần nút riêng (Sapo, Nhanh) · (2) thu nợ một cục, máy phân bổ hóa đơn cũ trước (KiotViet, Sapo) — dùng CHUNG cho khách và NCC ·
(3) gợi ý mệnh giá + tiền thừa tự tính · (4) QR động có sẵn tiền + nội dung = số hóa đơn · (5) nhiều đơn chờ dạng tab, lưu trong máy · (6) bảng phím tắt duy nhất
hiện ngay trong màn · (7) hạn mức nợ (nhưng theo luật Hubsell: **cảnh báo, không khóa cứng**) · (8) gom nợ khách + NCC một chỗ (Sapo 2025).

**Tránh:** (1) offline lưu trình duyệt rồi mất đơn khi xóa bộ nhớ (cả Sapo lẫn KiotViet) · (2) không có luật lệch tồn sau offline · (3) màn nhiều chữ, nhiều màn ·
(4) người bán / bảng giá đổi theo máy rồi mất khi tải lại · (5) nạp cả danh mục vào trình duyệt khi mở (Odoo) · (6) xóa nợ tay không dấu vết.

## 5. Đề xuất giao diện (mockup: artifact "Màn Bán tại quầy")

**Một màn toàn trang `/pos`** (ẩn sidebar, mở từ Quản lý kho › Bán tại quầy), chia hai cột như anh tả:

- **Trái ~60 % — chọn hàng.** Ô tìm (F3) kiêm ô quét: máy quét bắn mã vạch 13 số / SKU → +1 thẳng vào giỏ, không cần chọn. Hàng chip nhóm
  (Hay bán · theo nhóm cha). Lưới thẻ ảnh: ảnh vuông, tên 2 dòng, phân loại, **giá bán**, tồn (đỏ khi ≤ 0). Sản phẩm có phân loại: bấm thẻ cha
  bật hộp nhỏ chọn phân loại. Nút đổi lưới ↔ danh sách cho màn nhỏ / hàng không ảnh.
- **Phải ~40 % — hóa đơn.** Hàng tab đơn chờ (Đơn 1, Đơn 2, +). Ô khách (F4, tìm SĐT/tên, + tạo nhanh) có **chip nợ cũ** nếu khách đang nợ.
  Danh sách dòng: ảnh nhỏ · tên · **− SL +** · đơn giá (bấm sửa) · thành tiền · xóa. Chân cố định: Tổng tiền hàng · Giảm giá (F6) · **Khách cần trả**
  (chữ to) · phương thức (Tiền mặt · Chuyển khoản · Kết hợp) · Khách đưa (F2) + chip gợi ý mệnh giá · **Tiền thừa** hoặc **Còn thiếu → ghi nợ**
  · nút **Thanh toán (F9)** to nhất màn + tích "In hóa đơn".
- Chuyển khoản: hộp QR động tự sinh tại máy (chuẩn VietQR/EMVCo + CRC16, **không gọi dịch vụ ngoài** — đúng cam kết không bên thứ ba,
  chạy cả khi mạng yếu), nội dung = số hóa đơn; lát đầu thu ngân bấm "Đã nhận tiền" (khớp tự động qua ngân hàng để lát sau).
- In: K80 / K58 / A5 bằng trình duyệt (`@page size`), đúng chốt 04/11 "không PDF backend"; hướng dẫn bật in không hỏi bằng cờ kiosk trong trang Hướng dẫn.
  Mẫu: tên shop, số HD, giờ, người bán, dòng hàng, tổng, khách đưa / tiền thừa / **còn nợ + tổng nợ hiện tại**, QR CK.
- Phím: F2 khách đưa · F3 tìm · F4 khách · F6 giảm giá · F9 thanh toán · Ctrl+↑/↓ chọn dòng, +/− SL · Alt+N đơn mới · Esc đóng hộp. Bảng phím ở nút "?" góc màn.

**Công nợ — "dễ thấy":** một mục sidebar **Công nợ** (anh chốt, mục 8) hai tab: **Khách nợ mình** · **Mình nợ NCC**. Mỗi tab: dải tổng
(Tổng còn nợ · số người nợ · quá hạn), bảng mỗi người MỘT dòng (Tên · SĐT · Còn nợ · Hóa đơn/phiếu còn nợ · Lần cuối phát sinh · Quá hạn),
nút **Thu nợ / Trả nợ** mở hộp: nhập một số tiền → máy phân bổ hóa đơn/phiếu cũ trước (cho sửa tay từng dòng) → lưu thành phiếu thu/chi có số,
in được. Bấm dòng → sổ chi tiết người đó (phát sinh tăng/giảm theo thời gian, số dư chạy). Phần NCC dùng lại dữ liệu mục 8.1, chỉ thêm
"trả một cục, tự phân bổ". Tổng kho giữ nguyên các tab cũ (không gỡ đường cũ).

## 6. Mô hình chịu tải — tránh sập app (theo giả thuyết 50.000 shop, shop lớn vài chục nghìn SKU)

1. **Không nạp danh mục vào trình duyệt.** Lưới mặc định = "Hay bán tại quầy" (≤ 48 thẻ, tính từ đơn OFFLINE 30 ngày, đệm theo shop) + phân trang
   con trỏ theo nhóm. Ảnh lấy bản thu nhỏ, `loading=lazy`. Lỗi Odoo (nạp 20.000 SP lúc mở ca) là thứ phải tránh.
2. **Quét mã = một câu tra đúng chỉ mục.** Thêm `GET /api/pos/lookup?code=` tra `(userId, barcode)` unique sẵn có, rồi `(userId, skuCode)`.
   Tìm theo tên: thêm **chỉ mục GIN pg_trgm trên Product (productName, skuCode)** — hiện chưa có, ILIKE đang quét theo userId. Gõ: trễ 250 ms,
   ≥ 2 ký tự, tối đa 30 dòng, hủy câu cũ khi gõ tiếp. Theo luật 30/09 "làm theo shop lớn ngay": dựng chỉ mục cùng lát, EXPLAIN trên DB thật
   trước khi push (DB vừa cạn Disk IO 25/11 — tạo chỉ mục `CONCURRENTLY`, ngoài giờ cao điểm).
3. **Một lần thanh toán = một giao dịch DB ngắn**: khóa Product `ORDER BY id FOR UPDATE` → `applyStockDelta` từng dòng (dùng `deductStockTx`
   sẵn có) → tạo Order + items + dòng thanh toán + dòng nợ (nếu có) → `stageStockPush` → commit → `finishStockPush`. **Không gọi API sàn
   trong lúc thanh toán**; đẩy tồn đi hàng đợi bền có gom theo SKU (StockPushJob) — quầy bán 50 món liền cũng chỉ ra vài lượt đẩy.
4. **Chống bấm đúp / mạng chập chờn:** mỗi giỏ sinh `clientSaleId` (UUID) lúc mở; UNIQUE `(ownerId, clientSaleId)`; gửi lại trả đúng hóa đơn cũ.
5. **Số hóa đơn không dùng bộ đếm chung:** `HD-yyMMdd-XXXX` như phiếu kho (4 ký tự cuối id) — không có dòng "bộ đếm" bị khóa nóng khi nhiều quầy bán cùng lúc.
6. **Hết tồn khi bán: cảnh báo, không chặn** (luật "cảnh báo, không khóa cứng"): hàng đã nằm trên quầy thì sổ mới là cái sai; hộp vàng "Sổ còn 0 — vẫn
   bán?" + ghi nhật ký để đối soát. Đẩy lên sàn vẫn kẹp ≥ 0.
7. **Giỏ / đơn chờ lưu IndexedDB** (tải lại trang không mất giỏ). Lát đầu **không** làm chế độ mất mạng đầy đủ — xem mục 7.
8. **Nợ là số dư có sổ:** bảng `customer_debt_entries` (bán nợ / thu / trả hàng / điều chỉnh, mỗi phát sinh một dòng, không sửa không xóa —
   ghi nhầm thì lập dòng bù, như Nhanh) + cột số dư trên Customer cập nhật trong CÙNG giao dịch, khóa dòng khách `FOR UPDATE`. Danh sách công nợ
   đọc cột số dư có chỉ mục `(ownerId, debt) WHERE debt > 0`, phân trang con trỏ — không cộng sổ lúc mở trang.
9. **Báo cáo không cộng trong RAM.** Tổng nợ, doanh thu quầy đọc bằng SQL gom; Excel xuất theo con trỏ (khuôn sổ cái đơn).
10. Mỗi lần bán ≈ 1 dòng Order + N dòng item + N dòng InventoryLog + 1–2 dòng thanh toán/nợ. Không worker mới, không lịch mới, 0 lượt gọi sàn thêm
    ngoài đẩy tồn đã có.

## 7. Em phản biện / chưa chắc (phải kiểm trước khi code)

1. **Chế độ mất mạng: em đề xuất KHÔNG làm ở lát đầu.** Sapo/KiotViet có, nhưng cả hai đều mất đơn khi xóa bộ nhớ trình duyệt và không giải được
   lệch tồn; với Hubsell, tồn còn đẩy lên 3 sàn → bán offline 2 tiếng rồi mới đồng bộ = sàn bán vượt suốt 2 tiếng. Khách Hubsell là seller sàn có
   thêm cửa hàng, không phải cửa hàng thuần. Làm sau, khi có khách thật xin + số liệu.
2. **Tài chính (luật "đổi tài chính phải đo trước/sau"):** đơn OFFLINE hiện chỉ quyết toán khi đổi tay sang Đã giao. Đơn bán tại quầy phải sinh ra ở
   trạng thái Đã giao + đã quyết toán. **Đơn bán nợ:** Lãi/Lỗ ghi doanh thu lúc bán (đúng), còn Dòng tiền phải ghi tiền **khi thu** — hiện Dòng tiền
   cộng `actualPayout` của đơn `isSettled` là tiền về (đã đọc `lib/cash-flow-totals.ts:271`) → bán nợ 5 triệu sẽ hiện "đã về 5 triệu" là SAI. Cần thiết kế cột tiền đã thu riêng; phải đọc
   CASH-FLOW-DESIGN + mô phỏng trên dữ liệu thật trước khi code.
3. **Dữ liệu khách (Nghị định 13):** worker log-cleanup đang xóa / che thông tin người mua đơn sàn. Khách tại quầy là khách của shop do shop tự nhập
   → bảng Customer riêng, KHÔNG để worker xóa, nhưng phải cập nhật Chính sách bảo mật (Hubsell là bên xử lý dữ liệu thay shop). Cần anh đọc câu chữ.
4. Đổi trả hàng tại quầy + ca làm việc: lát sau (mục 9). Đổi trả đụng cả tồn + nợ + Dòng tiền.
5. Giá bán: `Product.sellingPrice` có sẵn nhưng nhiều shop có thể đang để 0 (chưa đo prod) — màn bán phải cho sửa giá dòng + nhắc điền giá bán.
6. Mobile: lát đầu chỉ web (máy tính quầy). App mobile làm quầy cầm tay để sau.

## 7b. Anh hỏi 02/12 khuya (sau khi đọc bản đầu)

**"Bán xong vẫn phải trừ Tổng kho chứ?"** — Có, trừ ngay lúc bấm Thanh toán, trong CÙNG giao dịch lưu hóa đơn. Đã đọc
`integrations/order-stock.ts`: (1) `deductStockTx` trừ sổ Tổng kho (Có thể bán −n, Đang giữ +n — đúng như đơn sàn); (2) gọi ngay
`shipStockTx` vì hàng đã trao tay khách tại quầy → Đang giữ −n, **Tồn kho −n**, mốc rời kho ghi luôn. Kết quả: không có đơn quầy nào nằm
ở cột "Chờ giao". (3) `stageStockPush` → sau commit `finishStockPush` → mọi gian đã nối + bật đồng bộ nhận số Có thể bán mới qua hàng đợi.
Nhật ký kho có dòng "Bán tại quầy · HD-…" bấm ra hóa đơn. Cần thêm nguồn rời kho `COUNTER` (hiện `ShipSource` có HANDOVER / PLATFORM /
CHANNEL_INACTIVE / MANUAL) để nhật ký ghi đúng tên. Trừ ở vị trí nào: lát đầu theo luật phân bổ vị trí sẵn có của `applyStockDelta`
(shop không bật vị trí thì không cần chọn); "một quầy = một kho / vị trí" để khi làm đa kho.

**"Mục con sidebar hay tab trong Tổng kho?"** — Em đề xuất **mục con sidebar "Bán tại quầy"**, đứng ngay dưới Tổng kho:
1. Đây là **việc làm cả ngày**, không phải tra cứu kho — đúng nguyên tắc mục 3 của QUAN-LY-KHO ("mỗi mục sidebar = một việc gọi tên được";
   tab Tổng kho = Tồn kho · Nhật ký · Phiếu kho · Nhà cung cấp là chỗ tra cứu).
2. Màn bán cần **toàn bề ngang** (lưới ảnh 60 % + hóa đơn 40 %, nút Thanh toán to, phím F). Nằm trong tab thì bị đầu trang Tổng kho + thanh
   tab chiếm chỗ, màn 1280 không còn đủ cao cho danh sách dòng + khối thanh toán.
3. **Phân quyền:** thu ngân chỉ cần quyền bán, không nên thấy Tổng kho (giá vốn, sửa tồn, Excel). Mục riêng = lá quyền riêng
   (`warehouse.pos`), nhân viên quầy chỉ thấy đúng một mục. Tab trong Tổng kho buộc cấp quyền Tổng kho.
4. Phím tắt F2–F9 / Alt+N chỉ sống ở màn bán; ở trong trang Tổng kho dễ đụng phím của bảng / ô tìm khác.
5. Đường dẫn riêng `/pos` để quầy đánh dấu trang, mở thẳng sáng sớm.
Tổng kho chỉ thêm một lối tắt: nút "Bán tại quầy" trên thanh công cụ (mở `/pos`) — không thêm tab.

**✅ Anh chốt 02/12 khuya: "Mục con sidebar".** Sidebar Quản lý Kho: Tổng kho · **Bán tại quầy** (`/pos`, lá quyền `warehouse.pos`) ·
Sản phẩm trên sàn · Đối soát đơn hoàn · Đối soát phí ship. Đổi thứ tự phải sửa cùng `menusForPath` + hai bảng quyền FE/BE (app-shell.tsx:155).

## 8. Anh chốt (4 điểm) — ✅ 02/12 khuya anh: "Chốt theo đề xuất" (cả 4 theo đề xuất của em dưới đây)

1. **Menu Công nợ riêng** trong sidebar (hai tab Khách / NCC) — ngược ⛔ 08/11. Em đề xuất CÓ (anh yêu cầu "dễ thấy"; Sapo 2025 cũng gom một chỗ).
2. **Tiền thu nợ khách vào Dòng tiền** (tiền vào thật), không cộng lại vào Lãi/Lỗ. Em đề xuất CÓ. Trả nợ NCC giữ như 08/11: KHÔNG vào Dòng tiền.
3. **Lát đầu không có chế độ mất mạng** (mục 7.1). Em đề xuất KHÔNG.
4. **Gói nào có Bán tại quầy** — em đề xuất mọi gói (đơn quầy đã không tính trần; là lý do giữ chân DN có cửa hàng).

## 9. Lát làm (sau khi anh chốt)

| Lát | Nội dung | Đụng tài chính |
|---|---|---|
| 0 | Đo prod: số shop có `sellingPrice` > 0, cỡ danh mục lớn nhất, EXPLAIN tìm tên; đọc Dòng tiền với đơn OFFLINE | — (chỉ đọc) |
| 1 | Màn `/pos` + gian "Cửa hàng" tự tạo + `POST /api/pos/sales` (idempotent) + quét/tìm + chỉ mục trigram + tiền mặt / CK (QR tự sinh) + in K80/K58 + đơn chờ IndexedDB + phím tắt | Có (đơn mới vào Lãi/Lỗ) |
| 2 | Bảng Customer + sổ nợ khách; trả thiếu = nợ; menu Công nợ 2 tab; thu nợ / trả nợ NCC một cục tự phân bổ; phiếu thu/chi in được; hạn mức cảnh báo | Có (Dòng tiền) |
| 3 | Đổi / trả hàng tại quầy; ca làm việc + đếm két; báo cáo cuối ngày | Có |
| 4 | (khi có khách xin) khớp CK tự động qua ngân hàng; chế độ mất mạng; quầy trên app mobile | — |


---

# PHẦN II — KHẢO SÁT LẦN 2 (02/12/2026 khuya → 03/12)

> Anh Trung, ngay sau khi chốt 4 điểm: "Vì em đã khảo sát rồi nhưng anh vẫn muốn em khảo sát lại cho chuẩn để chặn lỗi về sau. Chú ý sự
> chuyên nghiệp và đặc biệt là trải nghiệm khách hàng." · "Khi em thêm vào sidebar thì cũng phải chú ý tới mô hình tree trong code."
>
> Lần 1 trả lời "đối thủ có gì". Lần 2 trả lời "chỗ nào sẽ vỡ": số thật trên prod, màn thật của đối thủ (em tự nhìn), phàn nàn thật của
> người dùng, ca nghiệp vụ biên, pháp lý, và rà từng chỗ trong mã Hubsell sẽ sai khi có đơn quầy. Kết quả gom thành sổ rủi ro (mục 17) và
> bản thiết kế sửa (mục 18). **Chỗ nào Phần II khác Phần I thì Phần II đúng.**

## 10. Số thật trên prod (Supabase SQL Editor, 8 câu CHỈ ĐỌC, đêm 02/12; mỗi câu 0,8–1,8 giây)

| Đo gì | Số | Ý nghĩa |
|---|---|---|
| Chủ shop đang nối gian sàn (ACTIVE) | 249 | mẫu số |
| Chủ shop có sản phẩm ở Tổng kho | **58** | ~23 % shop dùng kho — bán tại quầy bắt buộc có Tổng kho |
| Sản phẩm kho | 77.009 dòng (68 MB) | |
| Cỡ danh mục mỗi shop | giữa 136 · p90 1.576 · p99 ≈ 22.132 · **lớn nhất 43.912** (5 shop đầu: 43.912 / 5.702 / 5.590 / 4.202 / 2.499) | thiết kế cho 44 nghìn SKU ngay từ lát 1 |
| Có giá bán > 0 | 76.534 = **99,4 %**; 47 / 58 shop đủ giá mọi sản phẩm, 1 shop không có giá nào | lưới bán dùng `sellingPrice` được; vẫn phải có đường nhập giá khi giá = 0 |
| Có ảnh | 76.352 = 99,1 % | lưới ảnh khả thi |
| Có mã vạch 13 số | 77.009 = 100 % | quét mã chạy ngay |
| Thuộc nhóm cha–con | 71.718 = 93 % | **bấm thẻ cha → chọn phân loại là luồng CHÍNH**, không phải ca phụ |
| Phiếu kho (từ 05/11) | 38 phiếu của **3 shop** (23 nhập, 15 xuất) | phiếu kho gần như chưa ai dùng |
| Nhà cung cấp | 6 nhà của 3 shop; 1 phiếu có NCC; 4 lần ghi trả; **0 phiếu đang nợ** | công nợ NCC ≈ chưa ai dùng → "cần dễ thấy hơn" là đúng bệnh |
| Xuất kho tay 30 ngày | 99 dòng / 5 shop; dòng có chữ "ngoài sàn / cửa hàng / bán lẻ…" chỉ **9 dòng / 1 shop / 90 chiếc** | dữ liệu CHƯA chứng minh nhu cầu lớn |
| Gian OFFLINE đang có | 2 gian / 2 shop (một gian tên kiểu tạp hóa), **0 đơn** | có shop thật đã tự tạo gian chờ bán |
| Tìm tên trên shop 43.912 SKU (ca xấu nhất: không khớp) | **≈ 420 ms**, đọc 13.133 trang (~100 MB) mỗi lần gõ | không chấp nhận được cho ô tìm ở quầy → bắt buộc chỉ mục trigram |
| Tra đúng mã vạch | ≈ 12 ms, đi chỉ mục `Product_userId_barcode_key` | quét mã không cần thêm gì |
| pg_trgm | đã cài; Product có 5 chỉ mục (pkey, userId, userId+skuCode, userId+groupKey, userId+barcode) | GIN trigram là chỉ mục thứ 6 |

**Em phản biện chính mình bằng số này:** nhu cầu chưa được dữ liệu chứng minh (3 shop dùng phiếu kho, 1 shop ghi "bán ngoài sàn"). Lý do làm vẫn
đứng được — anh cần giữ chân doanh nghiệp có cửa hàng, và đường hiện tại (phiếu xuất) không ra doanh thu nên không ai dùng — nhưng hệ quả:
**lát đầu phải nhỏ, dùng được ngay, và có đo** (số shop mở `/pos`, số hóa đơn / ngày) trước khi làm tiếp đổi trả, ca, công nợ nâng cao.

## 11. Em tự nhìn màn thật của đối thủ (Chrome, đêm 02/12)

**KiotViet** — trang hướng dẫn "Bán hàng" có ảnh màn thật:
- Thanh trên cùng: ô tìm hàng (F3) → **tab "Hóa đơn 1 ×" + nút ⊕** ngay cạnh → bên phải là nút nhỏ + tên người bán.
- **Giỏ hàng BÊN TRÁI, ~70 % màn**: mỗi món MỘT dòng ngang — STT · thùng rác · mã · tên · SL · đơn giá · thành tiền · nút + · ⋮.
- **Cột phải ~28 %**: người bán + giờ → ô khách (F4) + nút "+" → Tổng tiền hàng → Giảm giá (hộp nhỏ, đổi VND / %) → **Khách cần trả** (xanh đậm)
  → Khách thanh toán → Tiền mặt · Chuyển khoản · Thẻ · Ví → **hàng chip gợi ý tiền** (410.000 · 420.000 · 450.000 · 500.000 · 600.000)
  → nút **THANH TOÁN** xanh to ở đáy.
- Thanh dưới: 3 chế độ **Bán nhanh · Bán thường · Bán giao hàng**. "Bán thường" đổi cột phải thành **lưới ảnh** (ảnh + tên + giá, 3 cột, có phân trang).
- Gõ không thấy hàng → dòng "+ Thêm mới hàng hóa" ngay trong ô gợi ý.
- **Sửa hóa đơn = hủy hóa đơn cũ + tạo hóa đơn mới**, phiếu thanh toán tự gắn sang hóa đơn mới; hủy thì hỏi "hủy luôn phiếu thanh toán hay giữ".
  Không đổi được khách khi hóa đơn đã có phiếu thanh toán.
- Thu nợ bằng QR ngay trên chi tiết hóa đơn: số tiền gợi ý = còn phải trả.

**Sapo** — ảnh máy bán hàng (bài cập nhật 03/2025) + trang hướng dẫn: **nhóm hàng dọc bên trái → lưới ảnh giữa → giỏ BÊN PHẢI**; chọn một dòng
trong giỏ hiện hàng nút − · + · Sửa · Giảm giá · Xóa; đáy có Thoát (ESC) · Lưu đơn · Lưu & tạm tính · **Thanh toán (F1)**. Ô tìm trả **tối đa 20
sản phẩm**. Quét mã: "nhấn chuột vào vị trí BẤT KỲ rồi quét". "Đơn bán tại quầy ghi nhận xuất kho, giao hàng ngay khi tạo; **không sửa được trạng
thái**" — trùng hướng em chọn ở mục 7b.

**Trang "Các vấn đề thường gặp khi bán tại quầy" của Sapo** — lỗi thật khách gọi tổng đài:
1. Máy quét **không gửi kèm Enter** → quét không ra hàng.
2. **Bộ gõ tiếng Việt làm hỏng mã**: "AA" thành "Â" (Telex), "A1" thành "Á" (VNI).
3. Mã có **khoảng trắng đầu** / ký tự đặc biệt.
4. Con trỏ đang ở chỗ khác ô tìm → báo không thấy.
5. Sản phẩm tắt "Cho phép bán" → báo không thấy mà không nói lý do.
6. Thanh toán xong không hiện hộp in vì chưa bật thiết lập in.
7. Ổ đĩa đầy / trình duyệt cũ → màn quầy tự rơi về offline.

→ **Kết luận bố cục:** hai trường phái đều có thật. Anh tả "danh sách hàng để chọn, avatar sản phẩm, một bên nhảy số lượng, thành tiền" = kiểu
Sapo (lưới một bên, giỏ một bên) — mockup lần 1 đúng hướng đó, GIỮ. Học KiotViet ba thứ: (a) tab hóa đơn luôn nằm hàng trên cùng, thấy ngay (mockup đặt ở đầu cột hóa đơn);
(b) chế độ **"Bán nhanh"** ẩn lưới ảnh, giỏ giãn hết ngang, mỗi món một dòng — cho khách bán sỉ quét liên tục 30–50 dòng; (c) chip gợi ý tiền
ngay dưới ô Khách thanh toán.

## 12. Phàn nàn thật của người dùng (đánh giá App Store tải qua feed công khai, đọc trực tiếp)

Mẫu: KiotViet 500 đánh giá mới nhất (262 một sao) · Sapo 500 (178) · MISA eShop 159 (78) · Shopify POS 364 (219) · Square 500 · Nhanh 85 ·
Pancake POS 93 · Loyverse 89. Tỷ lệ % là đếm theo từ khóa trên đánh giá 1–3 sao — **ước lượng**, không phải thống kê.
**Không kiểm được:** Google Play (không trả nội dung), Tinhte (chặn 403), Voz / Reddit (không có kết quả), nhóm Facebook. **Thiên vị:** đánh giá
5 sao dồn cụm theo ngày ở cả ba hãng Việt → lời khen đáng tin kém lời chê.

**Kết luận chính: người dùng không chê thiếu tính năng, họ chê QUẦY BỊ ĐỨNG và SỬA SAI QUÁ KHÓ.**

| Nhóm | Tần suất | Nói gì | Hubsell phải làm gì |
|---|---|---|---|
| Chậm / đơ / văng lúc tính tiền | KV ~31 %, Sapo ~34 %, MISA ~22 % đánh giá xấu | chờ vài phút rồi báo lỗi; **đang bấm bill bị văng, mất hết**; lỗi đúng giờ cao điểm; tổng đài đổ cho mạng | thêm món / đổi số lượng KHÔNG gọi máy chủ; giỏ tự lưu mỗi thay đổi; mở lại trình duyệt giỏ còn nguyên |
| Bị đăng xuất giữa ca | KV ~8 % | khách bỏ về vì nhân viên không đăng nhập lại kịp | hết phiên khi đang bán: KHÔNG mất giỏ, đăng nhập lại là về đúng hóa đơn đang dở |
| Bấm không ăn → bấm lại → đơn đúp | Sapo 14/10/2026 | | khóa chống trùng `clientSaleId` (đã có ở mục 6) + nút Thanh toán khóa ngay cú bấm đầu |
| Cập nhật đổi thao tác quen tay | KV, Sapo 21–23 % | gộp app, đổi bố cục → phải dạy lại nhân viên | chốt bố cục + phím tắt một lần; đổi sau này phải có lý do rất nặng |
| Tìm hàng kém | nhiều nguồn | đảo thứ tự từ là không ra; phân biệt hoa thường; từ khóa phải liền nhau | tìm theo TỪNG TỪ, không cần đúng thứ tự, không phân biệt hoa thường / dấu |
| Chọn hàng xong bị đá về màn chính | KV 2025–2026 | không nhập nhanh nhiều dòng được | chọn xong con trỏ về ô tìm, lưới giữ nguyên chỗ |
| In | ~4 % nhưng chặn quầy | **quên in là không in lại được**; mỗi lần in lại hỏi khổ giấy; bản cập nhật thêm 2 màn hỏi in | in lại được mọi lúc từ lịch sử; nhớ khổ giấy theo máy; không thêm hộp hỏi |
| Lệch tồn | 5–8 % | **màn bán không hiện tồn, bán quá tồn không cảnh báo**; bán quầy xong sàn vẫn còn hàng → nhảy đơn khi hết; báo "đồng bộ thành công" khi vẫn lệch | hiện tồn trên thẻ hàng; hết tồn = cảnh báo có nút Vẫn bán; đẩy tồn lên sàn qua hàng đợi bền (đã có) |
| Sửa sai | nhiều nguồn | sửa hóa đơn chỉ làm được trên máy tính; nhập sai phải nhập thêm chứng từ bù; "sửa loằng ngoằng nên sổ phần mềm lệch sổ phụ" | hủy hóa đơn một nút ngay từ lịch sử, hoàn kho + đảo tiền cùng lúc; "Sao chép thành hóa đơn mới" để sửa |
| Mất giỏ khi bấm sang màn khác | MISA, Loyverse, KV | người dùng xin nút "Ở lại" | giỏ sống theo máy, không theo trang; rời trang không mất |
| Sửa giá lúc bán ghi đè giá gốc | MISA 31/12/2025 | | giá sửa ở dòng chỉ thuộc hóa đơn đó, KHÔNG ghi về `Product.sellingPrice` |
| Giá đã sửa bị đặt lại / số lượng nhảy về 1 | Sapo, KV | khi thêm dòng khác | dòng đã sửa tay phải được đánh dấu, mọi lần tính lại bỏ qua |
| Công nợ | 1–2 % (ít) | **khách trả một cục, chủ phải tự trừ từng đơn, đơn nào cũng còn lẻ**; không biết hóa đơn nào còn nợ; không nhập được nợ đầu kỳ; nhân viên chỉnh nợ chủ không được báo; làm tròn làm sai nợ | thu vào TỔNG NỢ, tự phân bổ cũ → mới (đã có ở mục 5); nợ đầu kỳ; không làm tròn tự động; mọi điều chỉnh nợ có tên người + lý do |
| Chủ – nhân viên | nhiều nguồn | nhân viên tạo / xóa hóa đơn tùy ý; **doanh thu lộ trên màn nhân viên** | lá quyền `warehouse.pos` KHÔNG kèm xem tài chính; hủy hóa đơn là quyền riêng; màn bán không hiện doanh thu ngày cho thu ngân |
| Giá / phí | 11–19 % | tăng giá, bán thêm gói, quảng cáo vay vốn trong app, công nợ là app cài thêm | anh đã chốt "mọi gói đều có" — đúng chỗ đối thủ bị ghét |

Tài liệu của chính nhà cung cấp lộ ba bẫy công nợ: (1) KiotViet — điều chỉnh tổng nợ **không đổi** nợ chi tiết từng hóa đơn → hai con số lệch nhau;
(2) Sapo — xóa đơn để lại phiếu thu mồ côi làm lệch sổ quỹ (họ phải ra bản vá "tự xóa phiếu thu khi xóa đơn"); (3) Sapo — không khởi tạo được nợ
đầu kỳ cho đối tượng chưa có giao dịch.

Quốc tế: Shopify POS **bán được hàng tồn 0, không tắt được** và nhiều năm không có bán ghi sổ → shop ghi giấy; Square mất giao dịch offline
(một đánh giá mất hơn 500 USD) — củng cố điểm anh đã chốt: lát đầu KHÔNG làm chế độ mất mạng.

## 13. Rà mã Hubsell — TIỀN, SỔ CÁI, THUẾ (đọc mã đêm 02/12)

| # | Mức | Chỗ | Sẽ sai thế nào | Hướng xử lý |
|---|---|---|---|---|
| T1 | cao | `lib/pnl-formula.ts:423-435` | Doanh thu Lãi/Lỗ = `actualPayout` (≠ 0), bằng 0 thì rơi về tiền hàng. Ghi "tiền khách đã trả" vào `actualPayout` → đơn trả một phần chỉ ra doanh thu phần đã trả, đơn nợ hết lại ra đủ: một luật hai nghĩa | `actualPayout` LUÔN = giá trị đơn sau giảm giá; tiền đã trả nằm bảng riêng |
| T2 | cao | `routes/tax.ts:463-468`, `cash-flow-totals.ts:277-285`, `finance.ts:2981` | Đơn `isSettled=false` bị cộng "thuế sàn ước tính 1,5 %" + rơi vào rổ "chờ quyết toán" → để đơn nợ ở trạng thái chưa quyết toán là bịa ra thuế sàn | Đơn quầy `isSettled=true` ngay lúc bán, bất kể khách trả chưa. "Quyết toán" ở Hubsell = "không còn sàn nào đối soát", KHÔNG phải "khách đã trả" |
| T3 | cao | `routes/orders.ts:734-753` + `mockMarketplace.ts:123` | Đường "đổi tay sang Đã giao" của OFFLINE không ghi `deliveredAt` → tờ khai xếp vào "thiếu ngày giao", danh sách đơn lỗ theo ngày giao bỏ sót; giảm giá cả đơn rơi vào "Lệch quyết toán khác" | Route bán tại quầy TỰ ghi đủ: `deliveredAt = settledAt = createdAt` = giờ bán; `sellerVoucher` = giảm giá tại quầy; `actualPayout` = Σ hàng − giảm; KHÔNG dùng lại `mockSettlement` |
| T4 | vừa | trigger sổ cái | Tin tốt: INSERT Order / OrderItem tự đánh dấu sổ, worker tính lại ~2 giây — route mới không phải móc gì. Cột tiền mới KHÔNG được vào danh sách cột của trigger / `computePnlRow` (nếu vào: nâng `LEDGER_FORMULA_VERSION`, tính lại sổ mọi shop) | Tiền đã thu / còn nợ đứng NGOÀI sổ cái |
| T5 | vừa | `finance.ts:2855`, `/cash-flow` 924-973 | "Đã về ví" = `actualPayout` đơn đã quyết toán → nợ chưa thu hiện thành tiền đã về. Dòng OFFLINE ở Phân bổ dòng tiền toàn "—" | Dòng OFFLINE đọc bảng tiền thu mới: thu trong kỳ (tiền mặt · chuyển khoản) + "Khách còn nợ" |
| T6 | vừa | Thu chi vận hành (INCOME → lợi nhuận ròng, `finance.ts:2988`) | Shop ghi "thu nợ khách" vào Thu chi → lãi bị đếm hai lần (lúc bán + lúc ghi Thu) | Dòng nhắc tại ô nhập Thu khi shop có bán tại quầy; thu nợ chỉ đi một đường |
| T7 | vừa | `workers/invoice-auto-issue.ts:118-127` | KHÔNG lọc gian: shop bật tự xuất hóa đơn MISA thì MỖI đơn quầy tự xuất một hóa đơn điện tử, tốn hạn mức; đơn quầy bị hủy / trả không có hóa đơn điều chỉnh | Lát 1: loại gian OFFLINE khỏi tự xuất (một điều kiện); hóa đơn cho đơn quầy là lát riêng sau khi chốt pháp lý (mục 16) |
| T8 | vừa | `orders.ts:718`, `2035` | Đổi Đã giao → Hủy: Lãi/Lỗ đúng nhưng tiền đã thu / nợ không đảo. `POST /:id/return` luôn hủy CẢ đơn | Hủy / trả đơn quầy đi route riêng, ghi dòng tiền âm / giảm nợ trong CÙNG giao dịch |
| T9 | thấp | `Order.paymentStatus` mặc định "UNPAID" (làn vận hành đọc) | Dùng lại cho nợ khách sẽ kéo đơn quầy vào làn xử lý đơn | Đơn quầy ghi "PAID" tường minh; nợ khách không dùng cột này |
| T10 | thấp | Lãi/Lỗ không có tab Offline; mobile `ShopFilter` không có OFFLINE | Số tổng đúng nhưng không lọc riêng được | Thêm bộ lọc "Cửa hàng" ở lát 1 |

**Đã kiểm, an toàn:** trần gói / phí vượt loại OFFLINE nhất quán (có test); quảng cáo / ROAS / hòa vốn tính theo gian có quảng cáo; giá vốn chụp theo
dòng `costPriceAtSale`; "đơn lỗ" = lãi < 0 không dính nợ; tờ khai có dòng OFFLINE, thuế sàn = 0; công nợ NCC không nơi nào trong tài chính đọc.
**Chưa kiểm:** `lib/net-profit.ts` chi tiết, thẻ KPI `dashboard.ts` / `analytics.ts`, top sản phẩm, báo cáo tuần của Trợ lý, câu chữ trang thuế cho
dòng Offline, dữ liệu người mua "khách lẻ" trên hóa đơn MISA, chi tiết thanh toán đơn trên mobile.

## 14. Rà mã Hubsell — ĐƠN HÀNG, KHO, GIAN HÀNG, QUYỀN, MOBILE (đọc mã đêm 02/12; ★ = em tự mở tệp kiểm lại)

| # | Mức | Chỗ | Sẽ sai thế nào | Hướng xử lý |
|---|---|---|---|---|
| V1 ★ | **cao** | `routes/channels.ts:1035-1112`, `services/channel-delete.ts`, schema `Order.channel onDelete: Cascade`; FE `channels/page.tsx:1346-1362` | Trang Gian hàng có nút "Ngắt kết nối" cho gian OFFLINE; ngắt rồi chủ shop **không nối lại được**, chỉ còn nút "Xóa gian" → một cú bấm xóa TOÀN BỘ hóa đơn quầy + sổ cái + công nợ gắn theo | Gian "Cửa hàng" của bán tại quầy: không hiện Ngắt / Xóa; BE trả 409 cho cả hai |
| V2 ★ | **cao** | `integrations/order-stock.ts:327-374` | Hủy đơn đã rời kho khi shop đặt "cộng tồn khi kho nhận kiện hoàn" (`ON_RECEIVE`): KHÔNG cộng lại tồn, đơn chuyển "Chờ hàng về" — kiện này không bao giờ về → treo mãi ở Đối soát đơn hoàn + bộ đếm hoàn + hạn khiếu nại | Hủy / trả tại quầy gọi thẳng `restoreDeductionsTx` kiểu RETURN, luôn cộng tồn ngay, không qua `restoreStockTx` |
| V3 | cao | `routes/orders.ts:692-818`; FE `orders/page.tsx:175-183` | Nút "Cập nhật trạng thái" mở cho mọi đơn chưa hủy: đơn quầy Đã giao đổi được về Chờ xử lý → rơi vào hàng chờ đóng gói, phiếu bốc, mobile, trong khi tiền và kho đã xong | Khóa PATCH trạng thái với đơn quầy (FE ẩn + BE 409) |
| V4 ★ | vừa | `routes/webhooks.ts:86-125` `/mock-order` (công khai) | Gian có `apiToken` và chưa nối sàn nhận được đơn giả, trừ kho thật | Tạo gian quầy với `apiToken = null` + chặn OFFLINE do quầy tạo ở route này |
| V5 | vừa | `middleware/auth.ts:123-128` (`StaffChannel`) | Nhân viên chỉ thấy gian được gán; gian "Cửa hàng" tạo SAU → thu ngân cũ bị 403 | Lúc tạo gian tự gán cho nhân viên có `warehouse.pos`; cấp quyền `warehouse.pos` sau này cũng gán theo |
| V6 | vừa | `routes/auth.ts:449,465`, `middleware/auth.ts:166`, `workers/onboarding-reminder.ts:8` | Có gian OFFLINE là màn "kết nối gian hàng" biến mất + thôi thư nhắc nối sàn → shop mới chưa nối sàn mở `/pos` một lần là mất đường dẫn nối sàn | Em đề xuất: `hasChannels` chỉ đếm gian sàn; `/pos` không đòi có gian sàn. ⏳ anh quyết (mục 18.8) |
| V7 | vừa | `routes/orders.ts:210-265`, `services/order-list.ts:108-135` | Mỗi lần mở trang Đơn hàng đếm trên TOÀN BỘ lịch sử đơn; vài trăm đơn quầy / ngày làm phình câu đếm + đẩy đơn sàn khỏi trang 1 của tab "Đã giao" / "Tất cả" | Trang Đơn hàng mặc định KHÔNG gồm đơn quầy; lịch sử hóa đơn quầy là màn riêng trong `/pos` |
| V8 | vừa | `order-stock.ts:445`, `services/stock-committed.ts:110-120` | Nhật ký kho ghi "Xuất kho — đổi trạng thái tay" hoặc "sàn báo đã giao" cho lượt bán quầy — sai chữ, khách đọc không hiểu | `ShipSource "COUNTER"` + câu "Bán tại quầy — hóa đơn HD-…"; lưu ý khi `STOCK_COMMITTED_OFF=1` hàm xuất không ghi gì (không hỏng) |
| V9 | vừa | `order-stock.ts:152-215`, `lib/stock-allocation.ts:31` | `deductStockTx` không nhận vị trí: shop nhiều vị trí bị trừ theo thứ tự ưu tiên, không phải kệ cửa hàng | Lát 1 chấp nhận (trừ theo thứ tự hiện có, ghi rõ trong hướng dẫn); chọn vị trí bán là lát sau nếu khách xin |
| V10 | vừa | unique `(channelId, orderCode)`; unique `(userId, channelName, shopName)` | Mã hóa đơn trùng khi hai quầy bán cùng giây; hai lượt bán đầu tiên cùng tạo gian "Cửa hàng" va nhau | Mã `HD-yyMMdd-XXXX` thử lại khi trùng (như phiếu kho); tạo gian = tìm trước, tạo sau, bắt lỗi trùng rồi đọc lại |
| V11 | vừa | `lib/cost-price.ts:127` (`costAtSaleForLine` cần ChannelProduct) | Đường chụp giá vốn của đơn sàn KHÔNG chạy cho dòng quầy → lãi sai nếu quên | Dòng quầy chụp thẳng `Product.costPrice` lúc bán (mẫu `webhooks.ts:259`) + `productId` |
| V12 | vừa | trường bắt buộc | `itemCount` mặc định 0 (bộ lọc 1 món / nhiều món bỏ sót), `customerName` bắt buộc, `channelSku` bắt buộc | Route bán ghi `itemCount`, `customerName = "Khách lẻ"` khi trống, `channelSku = Product.skuCode` |
| V13 | vừa | `app.ts:236` | `/api/products` chỉ nhận quyền `warehouse.products` hoặc `orders` → thu ngân chỉ có `warehouse.pos` không tìm được hàng | Route tìm hàng RIÊNG cho quầy (nhẹ: không kèm `channelProducts`), gác bằng `warehouse.pos` |
| V14 | thấp | `routes/dashboard.ts:28`, `routes/assistant.ts:635`, mobile `OrderTrackingSection.tsx:36`, `OverviewPage.tsx:300` | "5 đơn gần nhất" toàn đơn quầy; Trợ lý hiện chữ thô "(OFFLINE)"; mobile hiện "Đơn chưa giao cho đơn vị vận chuyển" cho đơn quầy; gian quầy bị đếm vào "N gian đang nối" | Lọc / đổi nhãn "Cửa hàng"; nhánh riêng cho đơn quầy trên mobile |
| V15 | thấp | `lib/stock-reason.ts:30` | Lý do xuất tay "Bán ngoài sàn" vẫn còn → shop vừa xuất tay vừa bán quầy = trừ kho hai lần | Khi shop đã có `/pos`: dòng nhắc tại lý do này "Bán cho khách? Dùng Bán tại quầy để có doanh thu" |

**Đã kiểm, an toàn (không phải sửa):** thông báo "đơn mới" chỉ gọi từ 3 sàn; hàng chờ xử lý, phiếu bốc, biên bản bàn giao chỉ lấy đơn chưa giao;
tự chuẩn bị hàng, lưu vận đơn, hành trình vận chuyển đều đã chặn OFFLINE; mọi worker gọi sàn (đồng bộ đơn, làn quảng cáo, làm mới token, đối soát tồn,
kéo danh mục, ngủ đông, trả lời đánh giá…) đã lọc theo sàn; chuông "sắp hết hàng" đã chống lặp theo SKU; mobile không có chỗ tra từ điển nào thiếu
khóa OFFLINE (không lặp lại kiểu lỗi văng app 02/12).
**Chưa kiểm:** kế hoạch truy vấn thật của câu đếm danh sách đơn khi một gian có ~100 nghìn đơn; nội dung báo cáo tuần; tất cả là ĐỌC MÃ, chưa chạy thử.

## 15. Ca nghiệp vụ biên — đối thủ xử lý thế nào, Hubsell chọn gì

Nguồn: trang hướng dẫn chính thức của KiotViet (20 trang), Sapo (20), Nhanh.vn (9), MISA eShop (2), Odoo (2), Shopify (1) — danh sách đường dẫn
ở cuối mục. Đọc qua công cụ tóm tắt nên câu trích có thể lệch vài chữ so với nguyên văn.

| Ca | Đối thủ | Hubsell chọn | Lát |
|---|---|---|---|
| **Hủy hóa đơn đã thanh toán** | Sapo: không xóa, chuyển "Đã hủy", **bắt buộc lý do**, không khôi phục; tồn cộng lại, phiếu thu tự hủy, nợ cập nhật — một thao tác. KiotViet: hỏi thu ngân "hủy hay GIỮ phiếu thanh toán" | Theo Sapo: một nút Hủy → cộng tồn + ghi dòng tiền âm / giảm nợ trong CÙNG giao dịch; bắt buộc lý do; hóa đơn giữ nguyên ở trạng thái Đã hủy. KHÔNG có lựa chọn "giữ phiếu thanh toán" (nguồn lệch quỹ) | 1 |
| **Sửa hóa đơn đã xong** | KiotViet: hủy cũ + tạo mới, đổi số lượng "không kiểm tra lại tồn". Sapo: chỉ sửa ngày, ghi chú, tham chiếu | Sau khi thanh toán chỉ sửa **ghi chú**. Sai hàng / sai giá: Hủy rồi bấm **"Sao chép thành hóa đơn mới"** (giỏ nạp lại sẵn, sửa rồi thanh toán). Hai bước nhưng sổ luôn đúng | 1 |
| **Ai được hủy, trong bao lâu** | MISA: thu ngân chỉ hủy hóa đơn trong ca chưa đóng. KiotViet: "Khóa sổ" theo ngày. Sapo: quyền "Hủy đơn hàng" riêng | Em đề xuất: người bán được hủy hóa đơn **trong ngày**; khác ngày chỉ chủ shop. ⏳ anh quyết (mục 20) | 1 |
| **Bán khi sổ hết tồn** | MISA: 3 mức cho phép / cảnh báo / chặn. Sapo, KiotViet, Nhanh: công tắc cho bán âm. Shopify: bán được mà không tắt được (bị chê) | Mặc định **cảnh báo có nút "Vẫn bán"** (luật "cảnh báo, không khóa cứng"), ghi vào nhật ký. Công tắc "chặn hẳn" để sau nếu khách xin | 1 |
| **Sửa giá / giảm giá tại quầy** | Sapo: 7 mức quyền sửa giá; Nhanh: tách quyền sửa giá và quyền chiết khấu, khuyên chỉ cấp chiết khấu; Shopify: giảm giá cần PIN quản lý | Lát 1: giảm giá cả hóa đơn + sửa giá dòng đều được, **mỗi lần sửa ghi tên người + giá gốc** vào hóa đơn (chủ xem được). Tách quyền để lát sau — chưa có shop nào dùng, chưa đáng thêm lá quyền | 1 |
| **Làm tròn** | KiotViet chỉ làm tròn trong bảng giá; có đánh giá chê làm tròn tự động làm sai nợ. Odoo: dòng làm tròn riêng | KHÔNG làm tròn tự động. Tiền lẻ khách bớt = thu ngân nhập Giảm giá | 1 |
| **Khách lẻ** | KiotViet: bỏ trống = "Khách lẻ", có lựa chọn "không ghi nợ cho khách lẻ". Odoo: bán nợ bắt buộc chọn khách | Bỏ trống = "Khách lẻ". **Ghi nợ bắt buộc chọn khách**; chưa chọn mà trả thiếu → ô khách tự mở, không cho lưu | 2 |
| **Trùng khách** | KiotViet: số điện thoại không trùng. Sapo: không bắt trùng (không có gộp khách) | Số điện thoại duy nhất trong một shop (khi có nhập); gõ trùng → hiện khách cũ để chọn, không tạo mới | 2 |
| **Thu nợ** | KiotViet: tự phân bổ hóa đơn cũ trước, sửa tay được. Sapo: phiếu thu phải ≤ dư nợ, tiền dư không tự trừ đơn sau | Thu vào TỔNG NỢ, phân bổ cũ → mới, sửa tay được. Lát 2 chưa nhận tiền trả trước (thu > nợ → báo số tối đa) | 2 |
| **Nợ đầu kỳ** | KiotViet: nhập bằng phiếu "Điều chỉnh". Sapo: ô "công nợ ban đầu" chỉ có lúc tạo khách; app công nợ phải cài TRƯỚC khi phát sinh nợ | Nợ đầu kỳ = một **dòng sổ có ngày + lý do**, nhập được bất cứ lúc nào, cho cả khách và NCC; được phân bổ thu như một hóa đơn | 2 |
| **Điều chỉnh nợ** | KiotViet: điều chỉnh tổng nợ nhưng nợ từng hóa đơn "không đổi theo" → hai số lệch. Sapo: sửa thẳng số dư | Điều chỉnh = một **chứng từ** trong sổ (có người + lý do), tổng nợ LUÔN = tổng các chứng từ còn nợ — không tồn tại hai nguồn số | 2 |
| **Phiếu thu tự sinh từ hóa đơn** | Sapo: không hủy riêng được, phải đảo qua chứng từ gốc; cảnh báo ca "lập phiếu thu tay rồi lại xác nhận thanh toán trên đơn → ghi hai lần, nợ âm" | Dòng tiền của hóa đơn KHÔNG sửa / hủy riêng — chỉ đảo khi hủy / trả hóa đơn. Thu nợ chỉ có MỘT đường (hộp Thu nợ) | 2 |
| **Trả hàng khi hóa đơn còn nợ** | KiotViet: "tiền trả khách = 0", giá trị trả trừ vào nợ hóa đơn gốc. Sapo: trừ nợ trước; hết nợ thì thành "cửa hàng nợ khách" tới khi bấm Hoàn tiền | Trả hàng bắt buộc theo hóa đơn gốc; trừ nợ của chính hóa đơn đó trước, phần dư mới là tiền trả khách | 3 |
| **Trả hàng khác: hạn trả, trả nhanh không hóa đơn, đổi hàng** | KiotViet / Nhanh / MISA có "số ngày được trả"; KiotViet có "trả nhanh" | Lát 3 chỉ trả theo hóa đơn gốc; đổi hàng = trả + bán mới trên cùng màn. Không có "trả nhanh" | 3 |
| **Đơn vị quy đổi (thùng / lốc / chai)** | Cả ba hãng Việt có; Sapo cảnh báo sửa hệ số sau khi có giao dịch làm lệch tồn | KHÔNG làm. Shop tạo mỗi quy cách một mã như hiện tại (đúng luật "sản phẩm kho là sản phẩm riêng") | — |
| **Combo / serial / lô – hạn dùng** | Cả ba hãng có | KHÔNG làm ở mảng này | — |
| **Bảng giá sỉ / theo nhóm khách** | Cả ba hãng có | Lát 1–2 KHÔNG; thay bằng sửa giá dòng. Làm khi có khách sỉ thật xin (đo số lần sửa giá dòng trước) | sau |
| **Sổ quỹ tiền mặt / ngân hàng** | KiotViet 3 quỹ, Sapo phiếu tự sinh theo phương thức | KHÔNG dựng sổ quỹ cho shop (giữ ⛔ 08/11 "không định khoản"). Tiền quầy hiện ở Báo cáo dòng tiền theo phương thức | — |
| **Cuối ngày / kết ca** | Cả hai: báo cáo cuối ngày KHÔNG phụ thuộc ca; kết ca là công tắc riêng, phiếu bàn giao không sửa được | Lát 1 có **"Tổng kết hôm nay"** ngay trong `/pos` (số hóa đơn · tiền mặt · chuyển khoản · ghi nợ · đã hủy), in được. Kết ca + đếm két: lát 3 | 1 / 3 |
| **NCC: trả hàng nhập, bù trừ khách–NCC** | KiotViet có cả hai; tài liệu Sapo tự mâu thuẫn chiều tăng / giảm nợ | Không làm ở mảng này (Tổng kho đã có phiếu xuất "Trả NCC"); bù trừ: không | — |

**Chưa xác minh được ở đối thủ:** tên từng quyền của KiotViet (nằm trong ảnh), mặc định của công tắc bán âm, gộp khách trùng, nhắc nợ qua Zalo
(chỉ thấy ở trang quảng cáo), cách Sapo trả hàng ngay trên màn quầy.

Nguồn chính: kiotviet.vn/huong-dan-su-dung-kiotviet/ (các trang hoa-don, tra-hang, khach-hang, so-quy, ket-ca, thiet-lap-cua-hang, thiet-lap-gia) ·
kiotviet.vn/phan-bo-cong-no-khach-hang-retail/ · help.sapo.vn (huy-don-hang-tu-man-chi-tiet-don, xem-chi-tiet-don-hang-va-chinh-sua-don-hang,
ghi-nhan-cong-no-khach-hang…, cac-hoat-dong-tao-du-no-am…, cau-hinh-kenh-ban-tai-quay-pos, phan-quyen-vai-tro-tai-khoan-nhan-vien, quan-ly-ca-ban-hang) ·
pos.manual.nhanh.vn/pos/ke-toan/cong-no.md · helpeshop.misa.vn/v1/kb/170108… · odoo.com/documentation/19.0/…/customer_credit.html ·
help.shopify.com/…/pos-permissions.

## 16. Pháp lý — hóa đơn, bán nợ, dữ liệu khách, QR (khảo sát văn bản 02/12/2026)

> **Đây là đọc văn bản, CHƯA phải ý kiến của cơ quan thuế hay luật sư.** Mức chắc ghi ở từng dòng. "Đọc gốc" = toàn văn trên luatvietnam.vn
> (thuvienphapluat chặn 403). ★ = em tự tìm lại đúng câu chữ trong bản toàn văn đã tải.

**Văn bản đang có hiệu lực (các số em nêu ở Phần I mục 7.3 đã cũ):**

| Chủ đề | Văn bản hiện hành | Thay cho |
|---|---|---|
| Hóa đơn điện tử | **NĐ 254/2026/NĐ-CP** + **TT 91/2026/TT-BTC** (từ 01/07/2026) | NĐ 123/2020, NĐ 70/2025, TT 32/2025 |
| Thuế hộ kinh doanh | **NĐ 68/2026**, sửa bởi **NĐ 141/2026** (áp từ kỳ 2026) | thuế khoán; ngưỡng 500 triệu |
| Dữ liệu cá nhân | **Luật 91/2025/QH15** + **NĐ 356/2025** (từ 01/01/2026) | NĐ 13/2023 |

`backend/src/config/tax-config.ts:34-43` đã dẫn đúng NĐ 68 / 141 / 254. Đầu tệp `integrations/invoice/misa-pos.ts` còn dẫn NĐ 123 Đ.11 + TT 78/2021
(đã hết hiệu lực) — sửa chú thích khi đụng tệp.

| # | Câu hỏi | Kết luận | Căn cứ | Mức chắc |
|---|---|---|---|---|
| L1 | Bán nợ thì doanh thu / hóa đơn tính lúc nào? | **Lúc giao hàng**, "không phân biệt đã thu được tiền hay chưa thu được tiền". Thiết kế "doanh thu lúc bán, tiền lúc thu" khớp luật. Phiếu thu nợ KHÔNG được sinh hóa đơn lần hai | ★ NĐ 254 Đ.9 k.1; NĐ 68 Đ.5 | Chắc |
| L2 | Shop nào bắt buộc hóa đơn điện tử cho từng lần bán? | Hộ / cá nhân doanh thu năm **trên 1 tỷ** phải dùng hóa đơn có mã hoặc hóa đơn từ máy tính tiền. Từ 1 tỷ trở xuống: không bắt buộc. Doanh nghiệp: luôn phải | ★ NĐ 254 Đ.6 k.1 đ.d; ★ NĐ 141 | Chắc |
| L3 | Bán lẻ tại quầy có BUỘC là hóa đơn máy tính tiền không? | Đ.6 k.1 đ.c nói bán trực tiếp cho người tiêu dùng "sử dụng hóa đơn điện tử từ máy tính tiền", nhưng đã đăng ký hóa đơn có mã / không mã thì "không bắt buộc đăng ký" máy tính tiền. Em hiểu: bắt buộc là CÓ hóa đơn điện tử; máy tính tiền là một lựa chọn | ★ NĐ 254 Đ.6 k.1 đ.c | Vừa (ghép điều khoản là suy luận) |
| L4 | Có được gộp hóa đơn cuối ngày cho khách lẻ không? | **Không** thấy quy định gộp cho bán lẻ hàng hóa (gộp chỉ có cho khám chữa bệnh, thẻ viễn thông, vài dịch vụ). Shop thuộc diện bắt buộc phải lập từng lần bán, khách không cho thông tin thì ghi "Bán cho người tiêu dùng" | NĐ 254 Đ.9 k.4, Phụ lục | Chắc về chữ |
| L5 | Phiếu K80 Hubsell in có phải hóa đơn không? | Không. NĐ 254 không có chữ "phiếu tính tiền", cũng không cấm in. Em đề xuất (không phải luật): đặt tên **"Phiếu thanh toán"**, có dòng nhỏ "Không phải hóa đơn", KHÔNG in ký hiệu / mã cơ quan thuế | — | Suy luận |
| L6 | Hóa đơn có bắt buộc thông tin người mua không? | Chỉ khi người mua yêu cầu → ô khách ở màn bán là TÙY CHỌN, bán cho "Khách lẻ" hợp lệ | NĐ 254 Đ.10 k.4 | Chắc |
| L7 | Hubsell tự phát hành hóa đơn được không? | Không. Nhà cung cấp giải pháp hóa đơn có điều kiện riêng (nhân sự, kiểm thử, Cục Thuế công bố). Đường hợp lệ: shop có tài khoản MISA riêng, Hubsell gọi API thay shop — như module Hóa đơn hiện tại | NĐ 254 Đ.20, TT 91 Đ.12 | Chắc về chữ; mô hình "gọi API thay shop" là suy luận |
| L8 | Mức phạt không lập hóa đơn | 1–2 triệu cho 1 hóa đơn, tới 60–80 triệu cho từ 50 hóa đơn (hộ / cá nhân có thể chịu nửa mức tổ chức — chưa đọc lại) | NĐ 125/2020 sửa bởi NĐ 310/2025 — đọc qua bài tổng hợp của cổng Chính phủ, không phải bản gốc | Vừa |
| L9 | Ghi tên, số điện thoại, công nợ khách có cần "đồng ý" không? | Luật miễn đồng ý khi xử lý để "thực hiện thỏa thuận của chủ thể dữ liệu" — ghi nợ cho chính giao dịch mua chịu CÓ THỂ dựa vào đây. Dùng số điện thoại để nhắn quảng cáo thì cần đồng ý riêng → Hubsell KHÔNG làm nút nhắn tin hàng loạt từ danh sách khách | Luật 91 Đ.19 k.1 đ.d | Suy luận |
| L10 | Vai trò của Hubsell với dữ liệu khách của shop | Shop là bên kiểm soát, Hubsell là bên xử lý: phải có thỏa thuận xử lý dữ liệu với shop, mã hóa khi lưu và truyền, phân quyền, xóa / xuất theo yêu cầu | Luật 91 Đ.37 k.2; NĐ 356 Đ.12, Đ.19 | Chắc về nghĩa vụ |
| L11 | **Rủi ro lớn hơn cả tính năng này** | NĐ 356 Đ.21 k.1 xếp "dịch vụ cung cấp và vận hành hệ thống, phần mềm tự động để thay mặt bên kiểm soát… xử lý dữ liệu cá nhân" vào **dịch vụ xử lý dữ liệu cá nhân** — ngành có điều kiện, cần giấy chứng nhận của Bộ Công an. Một phần mềm như Hubsell CÓ THỂ rơi vào đây — kể cả với dữ liệu người mua trên sàn đang có, không riêng gì bán tại quầy | ★ NĐ 356 Đ.21 k.1 (câu chữ đúng); áp vào Hubsell hay không | **Suy luận — phải hỏi luật sư.** NĐ 392/2026 có sửa NĐ 356, em chưa đọc được nội dung |
| L12 | Tự sinh QR chuyển khoản từ số tài khoản shop | Không thấy quy định cấm. Hộ kinh doanh phải báo cơ quan thuế mọi tài khoản dùng để kinh doanh; từ 01/03/2026 tài khoản phải đứng tên hộ kinh doanh (TT 25/2025/TT-NHNN — đọc qua báo, chưa đọc gốc) → ô nhập tài khoản có dòng nhắc | NĐ 68 Đ.13 k.4 | Chắc về nghĩa vụ báo thuế; QR: suy luận |

**Rút ra cho thiết kế:**
1. Lát 1 KHÔNG xuất hóa đơn điện tử cho đơn quầy — và phải **chặn worker tự xuất** bắt nhầm đơn quầy (T7). In "Phiếu thanh toán" có dòng "Không phải hóa đơn".
2. Hóa đơn điện tử cho đơn quầy là **lát riêng**: shop bật thì phát hành TỪNG đơn lúc bán qua MISA (đã có khung `misa-pos.ts`), sandbox trước, đúng luật
   "hóa đơn: chuẩn hơn nhanh". Chưa làm thì shop thuộc diện bắt buộc tự xuất bên MISA — phải nói rõ trong hướng dẫn, không để khách tưởng phiếu K80 là đủ.
3. Doanh thu quầy (kể cả bán nợ) cộng vào ngưỡng 1 tỷ ngay lúc bán — thẻ ngưỡng doanh thu sẵn có ở trang Thuế sẽ tự gồm vì đơn quầy đã vào sổ cái.
   Chưa chắc: ngưỡng có cộng cả doanh thu sàn đã bị sàn khấu trừ thuế không (câu hỏi 2 dưới).
4. Ô khách hàng tùy chọn; chỉ BẮT BUỘC chọn khách khi ghi nợ.
5. Trước khi lên prod lát công nợ: cập nhật Chính sách bảo mật + Điều khoản (Hubsell xử lý dữ liệu khách thay shop) — anh đọc câu chữ.

**Câu hỏi nên hỏi cơ quan thuế / luật sư (em không tự trả lời được):**
1. Hộ bán lẻ trên 1 tỷ đã dùng hóa đơn có mã thường (MISA meInvoice) có phải chuyển sang hóa đơn máy tính tiền không?
2. Ngưỡng 1 tỷ có cộng doanh thu trên sàn (đã bị sàn khấu trừ thuế) với doanh thu quầy không?
3. Hộ từ 1 tỷ trở xuống chỉ in phiếu thanh toán: có rủi ro gì khi kiểm tra không, phiếu có cần câu chữ nào không?
4. Shop bắt buộc hóa đơn mà khách lẻ không lấy: có cách gộp hợp lệ nào không?
5. **Hubsell có thuộc "kinh doanh dịch vụ xử lý dữ liệu cá nhân" (NĐ 356 Đ.21 k.1) và phải xin giấy chứng nhận không? NĐ 392/2026 đã đổi gì?**
6. Shop ghi tên, số điện thoại, công nợ khách mua chịu: dựa vào "thực hiện thỏa thuận" có đủ không, hay phải lưu bằng chứng đồng ý?

## 17. Sổ rủi ro — 24 chỗ sẽ vỡ nếu code theo bản lần 1, xếp theo mức nặng

Cột "Kiểm bằng" là bài test / phép đo phải có TRƯỚC khi push lát tương ứng. Mã T / V / L trỏ về mục 13 / 14 / 16.

| # | Rủi ro | Mức | Chặn bằng | Kiểm bằng | Lát |
|---|---|---|---|---|---|
| R1 | Một cú bấm "Xóa gian" xóa toàn bộ hóa đơn quầy + nợ (V1) | cao | Gian quầy không có nút Ngắt / Xóa; BE 409 | test route: ngắt / xóa gian quầy → 409 | 1 |
| R2 | Hủy hóa đơn không cộng lại tồn + treo ở Đối soát đơn hoàn khi shop đặt `ON_RECEIVE` (V2) | cao | Hủy tại quầy cộng tồn ngay bằng đường riêng | test DB: shop `ON_RECEIVE`, bán 3 → hủy → Tồn về như cũ, `returnStatus` vẫn NONE | 1 |
| R3 | Doanh thu Lãi/Lỗ sai với đơn trả thiếu (T1) | cao | `actualPayout` = giá trị đơn; tiền đã trả ở bảng riêng | test: đơn 500k trả 200k → sổ cái doanh thu 500k | 1 (luật), 2 (nợ) |
| R4 | Bịa "thuế sàn 1,5 %" + "chờ quyết toán" cho đơn quầy (T2) | cao | `isSettled = true` lúc bán | test: tờ khai + thẻ chờ quyết toán không đổi sau khi bán quầy | 1 |
| R5 | Thiếu `deliveredAt` → tờ khai xếp "thiếu ngày giao"; giảm giá rơi vào "Lệch quyết toán khác" (T3) | cao | Route bán tự ghi đủ trường, không dùng `mockSettlement` | test: dòng sổ cái của đơn quầy có giảm giá 20k → `sellerVoucher` 20k, lệch khác = 0 | 1 |
| R6 | Đơn quầy bị đổi về "Chờ xử lý" / hủy bằng nút đổi trạng thái (V3, T8) | cao | Khóa PATCH trạng thái cho đơn quầy | test route → 409; FE không hiện nút | 1 |
| R7 | Đơn đúp khi mạng chập chờn / bấm hai lần | cao | `clientSaleId` UNIQUE + nút khóa ngay cú bấm đầu + gửi lại trả đúng hóa đơn cũ | test DB: gửi 2 lần song song → 1 hóa đơn, tồn trừ 1 lần | 1 |
| R8 | Mất giỏ khi văng / tải lại / hết phiên / bấm sang trang khác | cao (trải nghiệm) | Giỏ + hóa đơn chờ lưu IndexedDB mỗi thay đổi; đăng nhập lại về đúng `/pos` | thử tay: đang 5 dòng → F5, đóng tab, xóa token → giỏ còn nguyên | 1 |
| R9 | Ô tìm 420 ms / lần gõ trên shop 44 nghìn SKU; quầy "đứng" | cao (trải nghiệm) | Cột tìm kiếm chuẩn hóa + chỉ mục GIN trigram; quét mã đi chỉ mục unique; không gõ-là-gọi dưới 2 ký tự | EXPLAIN trên prod (chỉ đọc) trước / sau: mục tiêu < 50 ms ca xấu nhất | 1 |
| R10 | Mỗi đơn quầy tự xuất một hóa đơn điện tử MISA (T7) | vừa → cao với shop bật tự xuất | Loại gian quầy khỏi `autoIssueCandidateWhere` | test: đơn quầy đủ điều kiện → không vào danh sách tự xuất | 1 |
| R11 | Cổng `/mock-order` công khai tạo đơn giả trên gian quầy (V4) | vừa | `apiToken = null` + chặn ở route | test route → 409 / 401 | 1 |
| R12 | Thu ngân cũ bị 403 vì gian quầy tạo sau (V5); thu ngân không tìm được hàng vì `/api/products` đòi quyền kho (V13) | vừa | Tự gán gian quầy cho người có `warehouse.pos`; route tìm hàng riêng của quầy | test: nhân viên CHỈ có `warehouse.pos` bán trọn một đơn | 1 |
| R13 | Mã máy quét hỏng vì bộ gõ tiếng Việt / thiếu Enter / con trỏ ở chỗ khác (mục 11) | vừa (trải nghiệm) | Bắt phím toàn màn theo nhịp gõ của máy quét; cắt khoảng trắng; báo lỗi nói RÕ lý do (mục 18.4) | thử với máy quét thật ở cả ba kiểu gõ: tắt, Telex, VNI | 1 |
| R14 | "Không tìm thấy" khi sản phẩm đang tắt bán / giá = 0 | vừa (trải nghiệm) | Báo đúng lý do: "Sản phẩm đang tắt" · "Chưa có giá bán — nhập giá" | checklist ca rỗng / 0 | 1 |
| R15 | Trang Đơn hàng phình + đơn sàn bị đẩy khỏi trang 1 (V7) | vừa | Trang Đơn hàng mặc định không gồm đơn quầy; lịch sử ở `/pos` | EXPLAIN câu đếm với 100 nghìn đơn quầy trên bản sao | 1 |
| R16 | "Đã về ví" hiện cả nợ chưa thu (T5) | vừa | Báo cáo dòng tiền đọc bảng tiền thu cho gian quầy | mô phỏng trước / sau trên shop mẫu: bán 5 tr nợ 2 tr → tiền về 3 tr, khách còn nợ 2 tr | 2 |
| R17 | Thu nợ bị ghi hai lần (Thu chi vận hành + hộp Thu nợ) (T6) | vừa | Một đường thu nợ; dòng nhắc ở ô nhập Thu | đọc lại Lãi/Lỗ sau khi thu nợ: không đổi | 2 |
| R18 | Tổng nợ lệch chi tiết từng hóa đơn (bẫy KiotViet) | vừa | Tổng nợ = Σ chứng từ còn nợ, một nguồn; điều chỉnh là chứng từ | test DB: sau 50 phát sinh ngẫu nhiên, cột số dư = Σ sổ | 2 |
| R19 | Sửa giá dòng ghi đè giá gốc; giá sửa tay bị đặt lại; giá đổi giữa lúc giỏ đang chờ | vừa | Giá dòng thuộc hóa đơn; dòng sửa tay có dấu; máy chủ thấy giá kho đã đổi → hộp "giá cũ → mới" có nút Giữ giá cũ | test thuần `pos-cart` | 1 |
| R20 | Khách tưởng phiếu K80 là hóa đơn hợp lệ (L4, L5) | vừa (pháp lý) | Tiêu đề "Phiếu thanh toán" + dòng "Không phải hóa đơn"; hướng dẫn nói rõ shop trên 1 tỷ phải xuất hóa đơn điện tử | anh đọc câu chữ | 1 |
| R21 | Nhật ký kho ghi sai chữ (V8); bán quầy + xuất tay "Bán ngoài sàn" trừ hai lần (V15) | thấp | Nguồn `COUNTER`; dòng nhắc ở lý do xuất tay | nhìn nhật ký trên local | 1 |
| R22 | Màn "kết nối gian hàng" + thư nhắc biến mất khi có gian quầy (V6) | thấp–vừa | `hasChannels` chỉ đếm gian sàn | test auth | 1 |
| R23 | Doanh thu / giá vốn lộ trên màn thu ngân | vừa (niềm tin) | `/pos` không trả giá vốn; "Tổng kết hôm nay" của thu ngân chỉ gồm hóa đơn của chính họ | test: phản hồi API quầy không có `costPrice` | 1 |
| R24 | Hubsell có thể thuộc ngành "dịch vụ xử lý dữ liệu cá nhân" có điều kiện (L11) | chưa rõ | Hỏi luật sư; không phụ thuộc tính năng này | — | ngoài mảng |

## 18. Thiết kế sửa lại sau lần 2

### 18.1 Một lần bán ghi những gì (thay mục 6.3)

Trong MỘT giao dịch DB ngắn, không gọi sàn:
1. Tìm gian "Cửa hàng" của shop (tạo nếu chưa có — tìm trước, tạo sau, trùng thì đọc lại; `apiToken = null`; tự gán cho nhân viên có `warehouse.pos`).
2. Máy chủ **tự tính lại** tiền từ các dòng (không tin tổng của trình duyệt); lệch → 409. Giá dòng khác giá kho hiện tại mà dòng không có dấu "sửa tay"
   → 409 kèm "giá cũ → giá mới" để thu ngân chọn.
3. `Order` (gian OFFLINE): `orderCode = HD-yyMMdd-XXXX` (trùng thì thử lại), `shippingStatus = DELIVERED`, `createdAt = deliveredAt = settledAt` = giờ bán,
   `isSettled = true`, `paymentStatus = "PAID"`, `actualPayout` = Σ hàng − giảm giá, `sellerVoucher` = giảm giá, `itemCount`, `customerName` ("Khách lẻ" khi trống).
4. `OrderItem`: `productId`, `channelSku = Product.skuCode`, `productName`, `quantity`, `price`, **`costPriceAtSale = Product.costPrice` lúc bán**.
5. ~~`deductStockTx` rồi `shipStockTx(…, "COUNTER")`~~ → **03/12 đổi (mục 21.2):** `deductStockTx(…, { reserve: false, kind: "OFFLINE_SALE" })` trừ THẲNG Tồn kho,
   KHÔNG gọi `shipStockTx`; mốc rời kho (`stockShippedAt`, `stockShipSource = "COUNTER"`) ghi luôn lúc tạo đơn. MỘT lượt cho cả giỏ; `stageStockPush` với cả mảng `productId`.
6. Dòng đầu hóa đơn quầy `pos_sales` (1–1 với Order) + dòng tiền `pos_payments` (mục 18.2).
7. Sau commit: `finishStockPush`. Trigger sổ cái tự đánh dấu, worker tính Lãi/Lỗ sau ~2 giây — không móc tay.

### 18.2 Bảng mới — đứng NGOÀI `Order` và ngoài sổ cái

Lý do không thêm cột vào `Order`: bảng nóng nhất hệ thống, trigger sổ cái theo dõi cột của nó (T4), và mọi cột tiền thêm vào đó sớm muộn sẽ bị một màn
tài chính nào đó đọc nhầm (T1, T9).

| Bảng | Lát | Giữ gì | Chỉ mục / ràng buộc |
|---|---|---|---|
| `pos_sales` | 1 | `orderId` (duy nhất), `ownerId`, `clientSaleId`, người bán, `customerId` (lát 2), tạm tính / giảm / tổng, khách đưa / tiền thừa, `paidAmount`, `debtAmount`, ghi chú, các lần sửa giá (ai, giá gốc), `cancelledAt / By / Reason` | UNIQUE `(ownerId, clientSaleId)`; `(ownerId, createdAt DESC)` cho lịch sử |
| `pos_payments` | 1 | mỗi lần tiền vào / ra MỘT dòng: loại (bán · thu nợ · hoàn), phương thức (tiền mặt · chuyển khoản), số tiền CÓ DẤU, giờ nhận, người ghi, hóa đơn / khách liên quan. Chỉ thêm, không sửa, không xóa — sai thì ghi dòng đảo | `(ownerId, receivedAt)` |
| `customers` | 2 | tên, số điện thoại, ghi chú, **số dư nợ** (cập nhật cùng giao dịch, khóa dòng `FOR UPDATE`) | UNIQUE `(ownerId, phone)` khi có số; `(ownerId, debtBalance)` WHERE > 0 |
| `customer_debt_entries` | 2 | sổ nợ: bán nợ · nợ đầu kỳ · điều chỉnh · thu · trả hàng · hủy; mỗi chứng từ dương có cột "còn nợ"; bảng phân bổ thu → chứng từ | `(ownerId, customerId, createdAt)` |

Bảng nào cũng `ENABLE ROW LEVEL SECURITY` trong cùng migration. Lát 1 đã tạo `pos_payments` để lát 2 không phải dời dữ liệu.

### 18.3 Hủy và trả

- **Hủy** (lát 1): route riêng, bắt buộc lý do. Cùng giao dịch: cộng tồn bằng `restoreDeductionsTx` kiểu RETURN (không qua `restoreStockTx` — R2) →
  `Order` thành CANCELLED → dòng `pos_payments` âm đúng số đã thu (lát 2: giảm nợ) → `pos_sales.cancelled*`. Hóa đơn vẫn nằm trong lịch sử, gạch ngang.
- **Sửa** = Hủy + "Sao chép thành hóa đơn mới". Hóa đơn đã xong chỉ sửa được ghi chú.
- **Trả một phần / đổi hàng** (lát 3): theo hóa đơn gốc; ghi `OrderItem.returnedQuantity`; trừ nợ của chính hóa đơn trước, phần dư mới trả tiền.
- Đường đổi trạng thái tay và `POST /orders/:id/return` chặn với đơn quầy (R6).

### 18.4 Trải nghiệm tại quầy — tiêu chí nghiệm thu (từ mục 11, 12)

**Tốc độ**
1. Thêm món, đổi số lượng, xóa dòng, đổi tab hóa đơn: 0 lượt gọi máy chủ. Chỉ gọi khi tìm / quét mã lạ và khi Thanh toán.
2. Quét mã → dòng hiện trong giỏ < 150 ms cảm nhận (mã đã từng quét trong phiên: lấy từ bộ nhớ đệm của trang).
3. Thanh toán: nút khóa + chữ "Đang lưu…" ngay cú bấm; xong thì giỏ trống, con trỏ về ô tìm, sẵn sàng khách kế tiếp — không hộp thoại chặn.
4. Mạng rớt lúc Thanh toán: báo rõ "Chưa lưu được — bấm Thử lại" (gửi lại an toàn nhờ `clientSaleId`); giỏ không mất. Không giả vờ đã lưu.

**Quét mã** (lỗi thật ở tổng đài Sapo)
5. Bắt phím **toàn màn**: chuỗi ký tự đến dồn dập (kiểu máy quét) rồi Enter / Tab, hoặc ngừng 60 ms, đều tính là một mã — không cần con trỏ ở ô tìm,
   không cần máy quét gửi Enter. Hàng chờ quét dùng lại khuôn `scan-code-box` (không khóa ô khi đang xử lý).
6. Cắt khoảng trắng đầu / cuối, bỏ ký tự điều khiển.
7. Mã vạch Hubsell sinh là 13 CHỮ SỐ → bộ gõ Telex / VNI không làm hỏng. SKU có chữ thì có thể bị gõ thành chữ có dấu: không khớp mà chuỗi có dấu
   tiếng Việt → báo "Mã có dấu tiếng Việt — tắt bộ gõ hoặc quét mã vạch 13 số". ⚠️ Trình duyệt không tự tắt được bộ gõ của Windows — em không hứa sửa hẳn.
8. Không khớp thì nói ĐÚNG lý do: không có mã này · sản phẩm đang tắt · chưa có giá bán (mở ô nhập giá ngay).

**Tìm hàng**
9. Tìm theo từng từ, không cần đúng thứ tự, không phân biệt hoa thường và dấu ("ao thun den" ra "Áo thun đen"). Cần cột tìm kiếm chuẩn hóa +
   chỉ mục trigram. ⚠️ Chưa kiểm: cách dựng cột (trigger DB hay ứng dụng ghi) và EXPLAIN trên dữ liệu thật — làm ở lát 1a trước khi viết màn.
10. Tối đa 30 kết quả; nhóm cha–con (93 % sản phẩm) hiện MỘT thẻ, bấm ra hộp chọn phân loại có tồn + giá từng phân loại; chọn xong hộp tự đóng, con trỏ về ô tìm.
11. Thẻ hàng luôn hiện giá + tồn; tồn ≤ 0 chữ đỏ. Bán khi sổ hết: hộp vàng "Sổ còn 0 — Vẫn bán" (một lần cho mỗi dòng).

**Giỏ và tiền**
12. Hai chế độ, nhớ theo máy: **Lưới ảnh** (mặc định — đúng lời anh tả) và **Bán nhanh** (ẩn lưới, giỏ giãn hết ngang, mỗi món một dòng — bán sỉ quét liên tục).
13. Dòng mới nhất nổi lên trên cùng và nháy nhẹ; quét trùng mã → +1 vào dòng cũ (không sinh dòng mới).
14. Số lượng: − / + và gõ thẳng; về 0 thì hỏi xóa dòng. Giá dòng sửa tay có dấu chấm nhỏ, mọi lần tính lại không đụng.
15. Ô tiền dùng `CurrencyInput` (chấm nghìn); chip gợi ý tiền ngay dưới ô Khách đưa; **Tiền thừa** chữ to, màu riêng.
16. Lát 1 (chưa có công nợ): khách đưa thiếu → nút Thanh toán mờ + dòng "Còn thiếu 50.000". Lát 2: thành "Ghi nợ 50.000" và bắt chọn khách.
17. Không làm tròn tự động.

**In**
18. In ngay trong trang (khung in ẩn, `@media print`), không mở trang mới, không gọi máy chủ. Khổ giấy K80 / K58 / A5 nhớ theo máy.
19. Tích "In sau khi thanh toán" nhớ theo máy; in lại được mọi lúc từ lịch sử; hướng dẫn bật in thẳng không hộp thoại nằm ở trang Hướng dẫn.
20. Phiếu: tên shop, số phiếu, giờ, người bán, dòng hàng, tổng, khách đưa / tiền thừa, QR chuyển khoản; tiêu đề "Phiếu thanh toán", cuối phiếu "Không phải hóa đơn".

**Sửa sai và niềm tin**
21. Lịch sử hóa đơn ngay trong `/pos` (hôm nay trước): In lại · Hủy · Sao chép thành hóa đơn mới.
22. "Tổng kết hôm nay": số hóa đơn · tiền mặt · chuyển khoản · đã hủy (kèm lý do). Thu ngân chỉ thấy hóa đơn của mình; chủ thấy tất cả.
23. Màn quầy không hiện giá vốn, lãi, doanh thu tháng.
24. Bố cục + phím tắt chốt một lần (F2 khách đưa · F3 tìm · F4 khách · F6 giảm giá · F9 thanh toán · Alt+N hóa đơn mới). Bảng phím ở nút "?".

**Cỡ màn**: máy quầy phổ biến là 1366 × 768 → nút Thanh toán + Khách cần trả phải thấy KHÔNG cuộn ở 768 px cao; soi thêm 1280–1700 + nền tối
+ giỏ 60 dòng + tên sản phẩm dài nhất (theo `PRODUCT_NAME_CLAMP`).

### 18.5 Chịu tải — bổ sung mục 6

- Shop 44 nghìn SKU là ca thiết kế, không phải ca hiếm: lưới mặc định ≤ 48 thẻ "hay bán" (đệm theo shop, shop chưa bán gì → sản phẩm còn tồn mới nhất).
- Route tìm hàng của quầy trả gọn (id, tên, phân loại, ảnh, giá, có thể bán, mã) — không kèm `channelProducts`, không giá vốn.
- Lịch sử hóa đơn đọc `pos_sales` theo con trỏ; trang Đơn hàng không gánh đơn quầy (R15).
- Chỉ mục trigram trên Product: tạo `CONCURRENTLY` bằng tay ở Supabase ngoài giờ cao điểm TRƯỚC khi push, đúng khuôn migration chỉ mục 01/12.
- Một lần bán: 1 lượt khóa sản phẩm theo đúng thứ tự `deductStockTx` đang dùng (tránh khóa chéo với đơn sàn về cùng lúc), 1 lượt `stageStockPush` cho cả giỏ.
- Không worker mới, không lịch mới, không bộ đếm chung, không trạng thái trong RAM.

### 18.6 Mockup

Artifact đã cập nhật ba chỗ: nút đổi Lưới ảnh ↔ Bán nhanh, phiếu đổi tên "Phiếu thanh toán" + dòng "Không phải hóa đơn", ô tìm ghi "Quét mã ở
bất kỳ đâu trên màn". CHƯA vẽ: hộp chọn phân loại, lịch sử hóa đơn, Tổng kết hôm nay, hộp "giá cũ → mới" — vẽ ở lát 1b trên màn thật.

## 19. Cây thư mục và dây sidebar (theo "Luật đặt tệp" trong README)

> Anh dặn 02/12: "Khi em thêm vào sidebar thì cũng phải chú ý tới mô hình tree trong code." Dưới đây là chỗ đặt từng tệp; tên tệp có thể chỉnh lúc
> code nhưng THƯ MỤC thì theo đúng bảng này.

**Backend**

| Việc | Tệp | Ghi chú |
|---|---|---|
| Endpoint quầy | `backend/src/routes/pos.ts` → mount `/api/pos` trong `app.ts` với `requireAuth` + `requirePermission("warehouse.pos")` | KHÔNG gắn `requireChannel` kiểu đang đếm mọi gian (xem R22); route chỉ kiểm đầu vào rồi gọi service |
| Nghiệp vụ bán / hủy | `backend/src/services/pos-sale.ts` | một hàm tạo hóa đơn, một hàm hủy — web gọi hôm nay, app mobile gọi sau này |
| Gian "Cửa hàng" | `backend/src/services/pos-channel.ts` | tìm / tạo / gán nhân viên |
| Công thức thuần | `backend/src/lib/pos-totals.ts`, mã hóa đơn dùng chung khuôn mã phiếu kho | không đụng DB |
| Nguồn rời kho `COUNTER` | sửa trong `backend/src/integrations/order-stock.ts` + `services/stock-committed.ts` | kho vẫn một cửa ghi |
| Lá quyền | `backend/src/config/permission-registry.ts` (cây + preset) | thêm preset "Thu ngân" = chỉ `warehouse.pos` |
| Chặn / lọc | `routes/channels.ts`, `routes/orders.ts`, `routes/webhooks.ts`, `workers/invoice-auto-issue.ts`, `routes/auth.ts` | mỗi chỗ một điều kiện, có test |
| Lát 2: công nợ | `backend/src/routes/debts.ts` (`/api/debts`), `backend/src/services/customer-debt.ts` | phần NCC gọi lại `routes/inventory-suppliers.ts` sẵn có, không chép |
| Test | `backend/src/lib/__tests__/pos-totals.test.ts`, `backend/src/services/__tests__/pos-sale-db.test.ts`, test route cạnh route | DB test đặt tên `*-db.test.ts` |
| Schema | `backend/prisma/migrations/<giờ>_pos_sales/migration.sql` (+ RLS), `<giờ>_product_search_trgm/migration.sql` | chỉ mục: ghi chú chạy tay `CONCURRENTLY` như migration 01/12 |
| Tài liệu | README bảng "API hiện có" thêm dòng `/api/pos`; `docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md` (tệp này) | |

**Frontend**

| Việc | Tệp | Ghi chú |
|---|---|---|
| Trang bán | `frontend/src/app/pos/page.tsx` | trang chỉ giữ state + ghép khối |
| Lịch sử + tổng kết | `frontend/src/app/pos/sales/page.tsx` | |
| Khối giao diện | `frontend/src/components/pos/` — NHÓM MỚI (lưới hàng, hộp chọn phân loại, giỏ, khối thanh toán, phiếu in, bộ bắt mã quét, hộp phím tắt) | thêm `pos/` vào dòng liệt kê nhóm component trong README; KHÔNG đặt cạnh `page.tsx` |
| Hàm thuần | `frontend/src/lib/pos-cart.ts` (tính giỏ), `lib/vietqr.ts` (chuỗi QR + CRC16), `lib/pos-held-store.ts` (IndexedDB) | `lib/` không import từ `app/` hay `components/`; test ở `frontend/src/lib/__tests__/` |
| Dùng lại | `components/shared/scan-code-box.tsx` (hàng chờ quét), `CurrencyInput`, `PRODUCT_NAME_CLAMP`, `dashboard-card.tsx` cho dải số | không viết lại |
| Lát 2: Công nợ | `frontend/src/app/finance/debts/page.tsx` + `frontend/src/components/finance/debts/` | dùng `PageTabs` + `PageHeaderBand`; bảng theo chuẩn 13 điểm |

**Dây sidebar — sửa CÙNG LÚC, đúng lời dặn ở `app-shell.tsx:155`**

1. `NAV_ITEMS` nhóm "Quản lý Kho": thêm `{ href: "/pos", label: "Bán tại quầy", perm: "warehouse.pos" }` ngay sau "Tổng kho".
2. `menusForPath`: thêm `pathname.startsWith("/pos")` vào điều kiện của "Quản lý Kho" (hiện chỉ có `/products`, `/warehouse`) — thiếu là nhóm không tự xòe.
3. `PAGE_TITLES`: `/pos/sales` → "Lịch sử bán tại quầy" đứng TRƯỚC `/pos` → "Bán tại quầy" (so tiền tố).
4. `frontend/src/lib/permission-registry.ts`: cây (sau `warehouse.products`), preset, bảng đường dẫn trang chủ theo quyền (dòng ~212).
5. `backend/src/config/permission-registry.ts`: cây + preset — hai bảng phải giống nhau từng chữ.
6. ~~`hubsell-mobile/src/lib/permissions.ts`: thêm khóa~~ → 03/12 đọc lại: KHÔNG cần sửa. App không có danh sách khóa hợp lệ, `accessOf` chỉ hỏi từng khóa nó biết
   nên khóa `warehouse.pos` bị bỏ qua. Hệ quả: thu ngân chỉ có quyền quầy mở app sẽ không có mục nào (chưa nhìn màn thật) — xử lý khi làm quầy trên app (lát 5).
7. Trang Hướng dẫn + tour: một mục "Bán tại quầy".
8. Lát 2: "Công nợ" là mục con của **Quản lý Tài chính** (`/finance/debts`, lá `finance.debts`) — `menusForPath` đã bắt `/finance` nên không phải sửa.
   Thu nợ ngay tại quầy vẫn làm được bằng quyền `warehouse.pos` (hộp Thu nợ trên chip khách), không cần quyền Tài chính.

**Toàn màn:** Phần I ghi "ẩn sidebar". Đọc mã thì `AppShell` chưa có chế độ thu gọn, và trang không bọc `AppShell` sẽ mất cổng quyền + xử lý hết phiên.
→ `/pos` VẪN bọc `AppShell`; thêm cho shell một chế độ "thu gọn sidebar" (dùng chung về sau) + nút Toàn màn hình của trình duyệt. Không dựng khung riêng.

## 20. Lát làm (thay mục 9) và việc chờ anh

| Lát | Nội dung | Khách thấy gì | Đụng tài chính |
|---|---|---|---|
| 0 | ✅ Đo prod (mục 10) + đọc mã (mục 13, 14) | — | — |
| 1a ✅ LÊN PROD 03/12 (`1179c33d`, mục 21) | Móng máy chủ: bảng `pos_sales` / `pos_payments`, service bán + hủy, gian "Cửa hàng", nguồn `COUNTER`, lá quyền, toàn bộ chốt chặn R1–R7, R10–R12, R22, cột tìm kiếm + chỉ mục trigram, test DB | chưa thấy gì | Có — đo Lãi/Lỗ, Dòng tiền, tờ khai trước / sau trên shop mẫu |
| 1b ✅ LÊN PROD 03/12 (`1179c33d`, mục 22) | Màn `/pos`: tìm / quét, lưới + Bán nhanh, giỏ, tiền mặt / chuyển khoản (QR tự sinh), hóa đơn chờ, phím tắt; mục sidebar | bán được, trả đủ | — |
| 1c ✅ LÊN PROD 03/12 (`43e9ae32`, mục 23) | In phiếu, lịch sử, hủy, sao chép, "Tổng kết hôm nay", tab "Cửa hàng" ở Lãi/Lỗ, các nhãn V14. **Trang hướng dẫn: CHƯA — anh 03/12: "Trang hướng dẫn thì để sau anh quay video"** | đủ dùng hằng ngày | — |
| — | **Dừng đo 2–3 tuần**: số shop mở `/pos`, hóa đơn / ngày, số lần sửa giá dòng, số lần bán khi sổ hết | | |
| 2 ✅ LÊN PROD 03/12 (`43e9ae32`, mục 24 + 25) — làm liền sau 1c, KHÔNG dừng đo, theo lời anh "Mất công làm thì làm tới lát 2 luôn" | Khách hàng + ghi nợ + thu nợ; mục "Công nợ" (Khách · NCC); nợ đầu kỳ; Báo cáo dòng tiền đọc tiền thu | công nợ | Có (R16–R18) — đã mô phỏng trước / sau, mục 24.4 |
| 3 ✅ LÊN PROD 03/12 (`76d7fffb`, mục 26 + 27) | Trả một phần / đổi hàng; kết ca + đếm két | trả hàng, đổi hàng, tab "Ca bán hàng" | Có — đã mô phỏng trước / sau, mục 26.4 |
| 4 ⏸ đã đánh giá 03/12 (mục 28); 04/12 (mục 38): đọc đường xuất tay, SỬA lỗi giảm giá của hóa đơn quầy trên hóa đơn điện tử (máy local, chưa commit) + 10 test với nhà cung cấp giả + thiết kế 4a; còn chờ anh chốt 5 điểm (38.4) + cần chỗ thử không ra hóa đơn thật | Hóa đơn điện tử cho đơn quầy qua MISA (sandbox trước). Đã thêm riêng: lời nhắc ở quầy khi hóa đơn đã xuất hóa đơn điện tử (mục 28.2) | | Thuế |
| 5 — chưa khởi động (mục 28.4); anh 03/12 bảo làm tiếp sau lát 4 — 04/12 đã trình bảng thứ tự (mục 39), chờ anh chốt mục nào làm trước | Khi có khách xin: bảng giá sỉ, chọn vị trí bán, khớp chuyển khoản tự động, quầy trên app, chế độ mất mạng | | |

**✅ 03/12 anh chốt cả 3 điểm theo đề xuất ("Chốt đề xuất. Em làm cẩn thận nhé. Vì code mình nhiều rồi tránh làm lỗi sang các phần khác. Hãy làm như một siêu senior") — đừng hỏi lại:**
1. **Ai được hủy hóa đơn:** em đề xuất người bán hủy được hóa đơn trong ngày, khác ngày chỉ chủ shop.
2. **Shop chưa nối sàn nào có được dùng Bán tại quầy không:** em đề xuất CÓ, và vẫn giữ màn / thư nhắc nối sàn (R22).
3. **"Công nợ" nằm trong nhóm Quản lý Tài chính** (mục con riêng, đúng "menu riêng" anh chốt) hay là mục cấp một của sidebar: em đề xuất trong Tài chính.

**Việc của anh, không chặn code:** hỏi luật sư câu 5 mục 16 (giấy chứng nhận dịch vụ xử lý dữ liệu cá nhân) — liên quan cả dữ liệu người mua trên sàn đang có.

## 21. Lát 1a — đã làm gì (03/12/2026, máy local, CHƯA commit, chưa lên prod)

Anh 03/12: "Chốt đề xuất. Em làm cẩn thận nhé. Vì code mình nhiều rồi tránh làm lỗi sang các phần khác. Hãy làm như một siêu senior".
Lát này chỉ có phần máy chủ + chốt chặn + test. **Màn `/pos` chưa có** (lát 1b) — khách chưa thấy gì.

### 21.1 Tệp

| Việc | Tệp |
|---|---|
| Bảng `pos_sales`, `pos_payments`, cột `Channel.isPos` + chỉ mục duy nhất "mỗi chủ shop một gian quầy", bật RLS | `backend/prisma/migrations/20261203090000_pos_sales/`, `schema.prisma` |
| Tính tiền + đọc đầu vào (hàm thuần) | `backend/src/lib/pos-totals.ts` (+ 21 test) |
| Gian "Cửa hàng": tìm / tạo, hai câu báo khóa dùng chung | `backend/src/services/pos-channel.ts` |
| Bán, hủy, xem một hóa đơn, lịch sử, tổng kết ngày | `backend/src/services/pos-sale.ts` (+ 19 test DB) |
| 8 route `/api/pos` | `backend/src/routes/pos.ts` (+ 12 test HTTP), gắn ở `app.ts` |
| Lá quyền `warehouse.pos` + mẫu "Thu ngân" | `backend/src/config/permission-registry.ts`, `frontend/src/lib/permission-registry.ts` (hai bảng giống nhau) |
| Trừ kho không qua bước giữ + hoàn kho đơn quầy | `backend/src/integrations/order-stock.ts` (`deductStockTx` thêm `reserve`, `kind`; `restoreCounterSaleTx`) |
| Chốt chặn ở module cũ | `routes/channels.ts` (R3), `routes/orders.ts` + `routes/warehouse.ts` (R6), `routes/webhooks.ts` (R4), `workers/invoice-auto-issue.ts` (R5), `workers/onboarding-reminder.ts` (R22) |
| Shop thử cho máy local (từ chối database không phải localhost) | `backend/scripts/dev-seed-pos.ts` |

### 21.2 Chỗ làm KHÁC thiết kế mục 18 — và vì sao

1. **Trừ thẳng Tồn kho, không "giữ rồi cho rời kho".** Bản mục 18.1 gọi `deductStockTx` rồi `shipStockTx`. Test 8 hóa đơn bán cùng lúc trên cùng sản phẩm
   làm Postgres báo **deadlock 40P01**. Đo bằng `pg_stat_activity` + `pg_blocking_pids`: giao dịch A đứng ở `SELECT … FROM "Product" … FOR UPDATE`
   (`adjustCommittedForOrdersTx` trong `shipStockTx`), giao dịch B đứng ở `UPDATE "Product" SET "quantityInStock"…`. Gốc: thêm một `OrderItem` làm Postgres
   giữ khóa `KEY SHARE` trên dòng `Product` (kiểm khóa ngoại); `FOR UPDATE` đụng `KEY SHARE`, còn `UPDATE` cột thường thì không.
   → Đơn quầy trừ thẳng (`reserve: false`), đúng thứ tự khóa của đường trừ kho đơn sàn (vị trí → sản phẩm, `productId` tăng dần), không bao giờ xin `FOR UPDATE`
   trên `Product`. Nhật ký kho: MỘT dòng mỗi sản phẩm, loại `OFFLINE_SALE` (nhãn sẵn có "Bán ngoài sàn"), `heldChange 0`; cột Đang giữ không đổi; `stockCommittedAt` để trống.
   Đường đơn sàn gọi `deductStockTx` không truyền tùy chọn → chạy y như cũ.
2. **Thử lại cả giao dịch** tối đa 4 lần khi trùng mã hóa đơn hoặc database báo tranh chấp (P2034, 40P01, 40001), chờ ngẫu nhiên tăng dần; hết lượt → 503 `BUSY`.
   Nhờ `clientSaleId` nên bấm lại không sinh hóa đơn thứ hai.
3. **Gian "Cửa hàng" chỉ sinh ra ở hóa đơn ĐẦU TIÊN** (không phải lúc mở màn) — shop mở xem thử rồi thôi không bị thêm một gian.
   `Channel.isPos = true`, `apiToken = null`; gian OFFLINE cũ của shop (nếu có) KHÔNG được dùng lại làm gian quầy.
4. **Hai bảng mới không có khóa ngoại** (đúng luật quy mô: xóa gian theo lô không bị khóa dây chuyền); toàn vẹn giữ bằng khóa duy nhất `(ownerId, clientSaleId)` và `orderId`.
5. **Hủy hóa đơn** đưa `Order` về đúng hình một đơn sàn đã hủy (`CANCELLED`, `paymentStatus REFUNDED`, `isSettled false`, `actualPayout 0`, `returnStatus NONE`)
   → Lãi/Lỗ: doanh thu 0, vốn thu hồi. Kho cộng lại NGAY kể cả shop đặt "nhập lại khi nhận hàng hoàn" (`restoreCounterSaleTx`, khóa dòng đơn trước khi kiểm `stockRestoredAt`).
   Tiền: thêm dòng `REFUND` âm cho từng cách trả — không sửa dòng cũ.
6. **Tìm hàng dùng đúng câu của bảng Tổng kho** (4 cột, chứa chuỗi, không phân biệt hoa thường). Cột tìm không dấu + chỉ mục trigram + `EXPLAIN` CHƯA làm —
   dời sang 1b vì phải đo trên prod trước (mục 10: ca xấu nhất ≈ 420 ms).
7. **Trang chủ theo quyền (`HOME_PRIORITY` ở frontend) chưa thêm `/pos`** — thêm bây giờ thì thu ngân đăng nhập sẽ rơi vào trang chưa tồn tại. Làm ở 1b.

### 21.3 Đã kiểm

- `pos-totals` 21 / 21, `pos-sale-db` 19 / 19 (chạy 3 lượt liền), `pos-http-db` 12 / 12. Các ca nặng: bấm hai lần (tuần tự + song song) ra một hóa đơn; hai quầy tranh món cuối
  → đúng một bên bán được; 8 hóa đơn + hủy đồng thời trên shop có vị trí chứa hàng; hủy song song chỉ cộng kho một lần; nhân viên chỉ thấy hóa đơn của mình; không route nào trả giá vốn.
- **Toàn bộ test backend (03/12, 383 giây):** 3.353 đạt, 6 đỏ ở 4 tệp (`realized-pnl-ledger-db`, `ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`).
  Chạy lại đúng 4 tệp đó trên mã commit `93c8f817` (bản sao tạm, không có thay đổi nào của lát này) → **đỏ y hệt 6 test**. Với 5 test, gốc là database LOCAL lệch migration:
  sổ `order_ledger` / `order_line_ledger` không có khóa ngoại nào, thiếu chỉ mục trigram mã đơn, đang có 83.927 dòng sổ mồ côi. Test thứ 6 (`ads-rows-ledger-db`, hòa vốn TikTok theo nhóm)
  chưa tìm gốc — chỉ biết nó đỏ sẵn trên mã cũ. Không phải prod, không do lát này. Chưa sửa database local.
- Kiểu frontend (`tsc --noEmit`) sạch sau khi thêm lá quyền.
- **Mô phỏng tài chính trên shop thử local** (5 hóa đơn + 1 đã hủy, tự tính tay trước rồi mở màn): Lãi/Lỗ thực hiện = doanh thu 1.296.000 ₫, lãi 549.000 ₫, biên 42,4 %, "6 đơn · 5 đã đối soát";
  Báo cáo dòng tiền = Tổng giá trị SP 1.304.500 ₫, Voucher của shop −8.500 ₫, Doanh thu 1.296.000 ₫, Giá vốn 747.000 ₫, Lợi nhuận ròng 549.000 ₫, Đã hủy 195.000 ₫ · 1 đơn. Khớp số tính tay từng đồng.

### 21.4 CHƯA kiểm

- Chưa có gì trên prod; chưa đo `EXPLAIN` câu tìm hàng; chưa thử máy quét mã vạch thật.
- Tờ khai thuế, thẻ số ở Tổng quan, `lib/net-profit.ts` (web ↔ mobile), báo cáo tuần: chưa mở với đơn quầy.
- App mobile với tài khoản chỉ có quyền quầy.

### 21.5 Thấy khi mở các màn sẵn có với shop thử — việc của lát 1b / 1c (chưa sửa)

| # | Màn | Thấy gì | Lát |
|---|---|---|---|
| a | Nhân viên › Phân quyền | Thu ngân chỉ có quyền quầy bị hộp cam "Có quyền tính năng nhưng CHƯA được gán gian nào — sẽ không thấy dữ liệu" — sai với quầy | 1b |
| b | Đơn hàng | Hóa đơn quầy vẫn có nút "Cập nhật" (bấm thì máy chủ trả 409 kèm câu giải thích) → ẩn nút | 1c |
| c | Nhật ký kho | Dòng cộng lại khi hủy mang nhãn "Nhận hàng hoàn" (loại RETURN); lý do ghi rõ nhưng nhãn lệch | 1c |
| d | Kênh bán | Gian "Cửa hàng" có nút "Ngắt kết nối" (máy chủ trả 409) và câu gợi ý "Gian hàng cũ chưa có API Token…" → ẩn / đổi chữ cho gian quầy | 1c |
| e | Shop chưa có gian nào | `/api/products` còn gác "có gian", mà gian quầy chỉ sinh ở hóa đơn đầu → shop như vậy chưa tạo được sản phẩm đầu tiên. 1b phải chọn đường | 1b |
| f | Bảng quyền frontend | Đã có lá "Bán tại quầy" trong khi màn chưa có → **không đẩy 1a lên prod một mình**, đi cùng 1b | — |
| g | Lãi/Lỗ › Top sản phẩm | Cột "Đã bán" / "Doanh thu" / "vốn" cộng cả dòng của đơn ĐÃ HỦY (lãi thì đúng 0). Câu `ledgerPnlTopProducts` không lọc trạng thái — đơn sàn đã hủy cũng vậy từ trước; tại quầy hủy nhiều hơn nên dễ thấy hơn | báo anh |
| h | Báo cáo dòng tiền › Phân bổ theo gian | Gian "Cửa hàng" hiện một dòng toàn "—" và 0 ₫ (bảng này nói về ví sàn) | 1c |
| i | Lãi/Lỗ, Dòng tiền | Sàn hiện chữ "Offline"; chưa có lọc riêng "Cửa hàng" (đã nằm trong 1c) | 1c |

### 21.6 Rủi ro có sẵn trong mã dùng chung — CHƯA sửa, chờ anh

`adjustCommittedForOrdersTx` (`services/stock-committed.ts`) khóa dòng `Product` bằng `FOR UPDATE`. Theo luật khóa của Postgres, một lượt cho rời kho chạy cùng lúc với
một đơn mới đang được ghi cho cùng sản phẩm có thể khóa chéo nhau (đúng kiểu deadlock em đo được ở mục 21.2). `FOR NO KEY UPDATE` là đủ cho việc nó làm và không đụng `KEY SHARE`.
**Mức chắc:** suy từ mã + tái hiện được qua đường đơn quầy trên máy local; CHƯA đo trên prod (chưa tìm 40P01 trong log Render / Supabase), chưa biết nó có đang xảy ra với đơn sàn không.
Em không tự sửa vì đó là mã kho đang chạy thật — đề xuất: tra log prod trước, có thì sửa một dòng + test tranh chấp.

---

## 22. Lát 1b — màn `/pos` (03/12/2026, máy local, đã commit cục bộ cùng lát 1a, CHƯA push, chưa lên prod)

Anh: "Làm lát 1b". Giữa lượt anh nhắn "Để giới hạn nhanh thôi em đừng để nhiều quá"; em hỏi lại, anh trả lời **"Bớt số thẻ hàng"** → mục 22.5.

### 22.1 Đã làm

| Phần | Tệp | Việc |
|---|---|---|
| Máy chủ | `services/pos-catalog.ts`, `lib/pos-settings.ts`, `routes/pos.ts`, migration `20261203140000_pos_settings` | Lưới theo MẪU (20 thẻ / lượt, tối đa 100 — mục 22.5), phân loại tải khi bấm, tra mã (đúng mã vạch / SKU), tài khoản nhận tiền của quầy (`pos_settings`), `POST /api/pos/enable` (chủ shop bật gian "Cửa hàng" khi chưa có gian nào — xử lý điểm e mục 21.5), `GET /context` trả `hasAnyChannel`. Phân loại xếp theo cỡ trên kệ S < M < L < XL < 2XL (`comparePosVariantNames`, có test) |
| Hàm thuần web | `lib/pos-cart.ts`, `pos-held-store.ts`, `pos-scan.ts`, `vietqr.ts` (+ 4 tệp test, 37 test) | Giỏ + tiền, hóa đơn chờ (localStorage), nhận ra máy quét giữa các phím gõ, chuỗi VietQR dựng tại máy |
| Màn | `app/pos/page.tsx`, `components/pos/` (14 tệp) | Lưới ảnh / Bán nhanh (nhớ theo máy), ô tìm + quét, hộp chọn phân loại, giỏ, khối thanh toán (tiền mặt · chuyển khoản có QR · kết hợp), hóa đơn chờ dạng tab (tối đa 10 — mức tự chọn), bảng phím tắt, các hộp hỏi lại (sổ không đủ hàng · giá vừa đổi · bỏ hóa đơn · hóa đơn đã lập từ lần bấm trước), màn trống cho shop mới |
| Vỏ app | `shell/app-shell.tsx`, `shell/pos-only-shop-band.tsx`, `tour/onboarding-overlay.tsx`, `lib/permission-registry.ts`, `app/staff/page.tsx` | Mục con "Bán tại quầy" dưới Tổng kho; riêng `/pos` chạy bố cục tập trung (không sidebar cố định — mở bằng ☰, thanh đầu 48 px, ẩn các dải nhắc + trợ lý); thu ngân chỉ có lá `warehouse.pos` thì hộp phân quyền không cảnh báo "chưa gán gian" |

### 22.2 Khác thiết kế — cần anh biết

1. **Shop chỉ bán tại quầy KHÔNG còn bị màn nhắc nối gian che toàn màn** — thay bằng một dải xanh nhạt có link "Kết nối gian hàng", bấm × là thôi hẳn. Anh đã chốt "vẫn giữ màn nhắc"; em đổi vì màn che kín thì shop đó không vào được Tổng kho để tạo sản phẩm. Shop CHƯA bật quầy vẫn thấy màn nhắc như cũ, thêm một dòng "Chỉ bán tại cửa hàng? Mở Bán tại quầy". **Chờ anh xác nhận.**
2. **Tìm tên chưa bỏ dấu được** ("ao thun" không ra "áo thun" trừ khi trùng mã SKU). Đã đo trên máy local, shop 44.000 SKU: bỏ dấu bằng `translate()` ngay trong câu lệnh = 1.570 ms so với 204 ms hiện tại (3 từ: 1.495 so với 276 ms) → không dùng. Muốn có phải thêm cột tên-không-dấu + chỉ mục trigram trên `Product` (đổi schema prod, dựng chỉ mục CONCURRENTLY bằng tay). **Chờ anh quyết.**
3. Hóa đơn chờ lưu `localStorage` (không phải IndexedDB như bản thiết kế): đủ cho 10 hóa đơn, ghi đồng bộ nên tải lại trang không mất dòng vừa thêm.
4. "Tổng tiền hàng" không còn dòng riêng (chưa giảm giá thì bằng "Khách cần trả"; có giảm thì hiện dòng nhỏ dưới số cần trả) và thẻ mẫu nhiều giá in "Từ 289.000 ₫" — để dành chiều cao / bề ngang, xem 22.3.
5. Lưới mặc định xếp theo tên, chưa có "hay bán"; F4 (khách) để dành lát 2; in phiếu, lịch sử, hủy là lát 1c.

### 22.3 Đã kiểm trên máy local (Edge ẩn lái bằng script, shop thử `scripts/dev-seed-pos.ts` có dữ liệu rộng: tên 160 ký tự, giá 8 chữ số, mẫu 36 phân loại, tồn âm / 6 chữ số)

- **Co màn:** 2 chế độ × 1280 / 1366×768 / 1440 / 1700 × sáng / tối = 16 tổ hợp: không cuộn ngang, không phần tử lòi khung, không chữ bị cắt mà thiếu `title`, nút Thanh toán + Khách cần trả luôn trong khung, console không lỗi. Cột hóa đơn ở 1366×768 lộ 306 px danh sách ≈ 3,4 dòng hàng (trước khi nén: 235 px ≈ 2,5 dòng); ở 1366×650 (trình duyệt không toàn màn) còn 188 px ≈ 2 dòng — đông hàng thì chuyển Bán nhanh.
- **Luồng:** bán tiền mặt có tiền thừa + giảm giá · "Sổ không đủ hàng → Vẫn bán" · chuyển khoản (QR đúng số tiền, nội dung "HD" + 8 ký tự) · kết hợp (QR chỉ phần chuyển khoản) · hóa đơn chờ (Alt+N, tải lại trang vẫn còn, × hỏi lại) · F2 / F6 / F9 / Ctrl+↑↓ / + − / ? · Bán nhanh: ô tìm ↑↓ Enter · thu ngân: menu chỉ có "Bán tại quầy", không có nút tài khoản nhận tiền · shop chưa nối sàn: màn nhắc → "Mở Bán tại quầy" → "Bật" → Tổng kho mở được, có dải nhắc.
- **Giả lập máy quét** (chuỗi phím cách nhau 5–8 ms + Enter): con trỏ ở nền trang → món vào giỏ; con trỏ đang ở ô "Khách đưa" → ô tiền giữ nguyên 20.000.000, mã vẫn được tra.
- **Lỗi tìm ra và đã sửa trong lượt soi:** dải thông báo hiện / tắt làm lưới thẻ nhảy 37 px (dễ bấm nhầm món) → dải nổi lên trên, lưới đứng yên · khoảng giá trên thẻ bị cắt "389.00…" · phân loại xếp "2XL, 3XL, L, M, S, XL".
- Test: backend 4 tệp POS xanh (pos-http-db, pos-sale-db, pos-totals, pos-settings), `tsc` hai phía sạch, ESLint sạch, 37 test hàm thuần web xanh.

### 22.5 Lưới ít thẻ (anh chốt 03/12: "Bớt số thẻ hàng")

Anh xem màn trên máy local và nhắn "Để giới hạn nhanh thôi em đừng để nhiều quá". Lưới giờ chỉ là lối tắt cho vài chục món đầu; tìm món là việc của ô tìm / máy quét:

- Mỗi lượt **20 thẻ** (trước 30) — `POS_GROUP_PAGE`.
- **Không tự tải thêm khi cuộn** (đã gỡ `IntersectionObserver`): thu ngân bấm "Xem thêm" mới có lượt kế; dưới nút có dòng "Đang hiện N mẫu — tìm món khác thì gõ tên / mã hoặc quét mã vạch".
- Tối đa **100 thẻ** (trước 600) — `POS_GROUP_MAX_OFFSET = 80`; quá thì hiện câu "gõ tên hoặc mã vào ô tìm".
- 20 và 100 là **mức em tự chọn** (20 thẻ ≈ bốn hàng thẻ ở màn 1366 px), anh chưa nêu con số — muốn ít / nhiều hơn chỉ sửa hai hằng trong `services/pos-catalog.ts`.
- Đã kiểm local: mở màn 20 thẻ · cuộn tới đáy vẫn 20 · bấm "Xem thêm" → 40 → 54 (hết) · test `pos-http-db` sửa theo và xanh. Ô tìm của Bán nhanh (12 kết quả) không đổi.

### 22.4 CHƯA kiểm — đừng coi là đã chạy

- **Máy quét thật** (3 ngưỡng 6 ký tự / 35 ms / 80 ms là mức tự chọn) và **app ngân hàng thật quét mã QR** (chuỗi VietQR có test CRC nhưng chưa ai quét; hộp cài tài khoản có mã "quét thử 10.000 ₫" để chủ shop tự kiểm).
- Cỡ điện thoại / máy tính bảng (có bố cục 2 tab "Chọn hàng | Hóa đơn" nhưng chưa soi).
- Ca lỗi máy chủ thật: giá đổi giữa chừng (hộp "Giá vừa đổi"), mất mạng lúc bấm Thanh toán rồi bấm lại (chống lập trùng có test ở máy chủ, chưa bấm thử trên màn).
- Prod: chưa có gì lên prod. Rủi ro `FOR UPDATE` ở mục 21.6 vẫn chưa tra log prod.

## 23. Lát 1c — in phiếu, lịch sử, hủy, sao chép, tổng kết (03/12/2026, máy local, commit cục bộ cùng lát 2, CHƯA push, chưa lên prod)

Anh 03/12: **"Mất công làm thì làm tới lát 2 luôn"** → làm liền 1c + 2 trong một lượt (lát 2 ở mục 24). Giữa lượt anh nhắn **"Trang hướng dẫn thì để sau anh quay video"** → KHÔNG thêm mục hướng dẫn cho Bán tại quầy / Công nợ ở lượt này; ⏳ chờ anh quay video rồi gắn (`GuideVideoLink`).

### 23.1 Đã làm

| Phần | Tệp | Việc |
|---|---|---|
| Máy chủ | `services/pos-sale.ts`, `routes/pos.ts`, `lib/pos-settings.ts` | `GET /sales` (con trỏ, mới nhất trước, lọc hôm nay / tìm mã mọi ngày), `GET /sales/summary`, `GET /sales/:id` trả kèm `cancelDenied` (lý do KHÔNG được hủy — màn không phải đoán luật), `GET /sales/:id/copy` (giá + tồn hiện tại của từng món), `POST /sales/:id/cancel` trả `refunded {cash, transfer, debtCleared}`, `PUT /settings/store` (tên / địa chỉ / điện thoại in trên phiếu) |
| In | `components/pos/pos-receipt.tsx`, `pos-print-dialog.tsx`, `lib/pos-print.ts` | In NGAY TRONG TRANG: phiếu dựng vào một cổng dưới `<body>`, CSS `@media print` ẩn mọi thứ khác — không gọi máy chủ, không mở tab mới. Khổ K80 (72 mm) / K58 (48 mm) / A5 nhớ THEO MÁY (`localStorage hubsell-pos-print`); tự in sau khi bán mặc định TẮT. Phiếu ghi "Phiếu thanh toán — không phải hóa đơn." (mục 16). Mã VietQR CHỈ in khi hóa đơn còn nợ (số tiền = phần còn nợ, nội dung `TRA NO <mã>`) |
| Lịch sử | `app/pos/sales/page.tsx`, `components/pos/sales/pos-sales-screen.tsx`, `pos-sale-dialog.tsx` | Khối "Tổng kết hôm nay" (hóa đơn · doanh thu · thu tiền mặt · thu chuyển khoản · khách ghi nợ · đã hủy) + "In tổng kết"; bảng Hôm nay / Tất cả, tìm mã; bấm dòng → chi tiết, In phiếu, Sao chép thành hóa đơn mới, Hủy. Hộp hủy LIỆT KÊ đúng hậu quả trước khi bấm ("2 món quay lại tồn kho · Hoàn cho khách … · Xóa … khỏi sổ nợ của …") + lý do (4 gợi ý, bắt buộc ≥ 2 ký tự) |
| Màn bán | `components/pos/pos-screen.tsx` | Nút "Lịch sử", nút cài đặt in, dải báo sau khi bán có nút "In phiếu"; sao chép → mở hóa đơn mới ở màn bán kèm dải "Đã sao chép từ HD-… — giữ đúng giá đã bán" |
| Lãi/Lỗ | `app/finance/realized-pnl/page.tsx`, `components/finance/realized-pnl/CounterProfitTable.tsx` | Tab **"Cửa hàng"** — chỉ hiện khi shop có gian ngoài sàn. Bảng 6 cột đúng phép tính của quầy (Tiền hàng − giảm giá = Doanh thu; − Giá vốn = Lợi nhuận), không có cột phí sàn / ship / thuế sàn; lọc trạng thái chỉ còn Tất cả · Đã hủy |
| Nhãn màn cũ (V14) | `lib/channel-meta.ts`, `lib/excel.ts`, `routes/finance.ts`, `routes/orders.ts`, `app/orders/page.tsx`, `app/channels/page.tsx`, `components/products/inventory-log-table.tsx`, `integrations/order-stock.ts` | Sàn OFFLINE hiển thị **"Cửa hàng"** thay "Offline" (web + Excel + 2 bảng nhãn máy chủ) · đơn quầy ở trang Đơn hàng: bỏ nút "Cập nhật", thay bằng link "Xem ở quầy" · gian quầy ở Kênh bán: bỏ nút "Ngắt kết nối" + dòng nhắc API Token, thêm dòng "Gian của màn Bán tại quầy" · Nhật ký kho: dòng cộng lại khi hủy hóa đơn mang loại riêng `COUNTER_CANCEL` → nhãn "Hủy hóa đơn quầy" (trước là "Nhận hàng hoàn") · bảng "Phân bổ dòng tiền theo gian hàng" không còn dòng gian quầy (bảng đó nói tiền đang nằm ở SÀN nào) |

### 23.2 Em tự quyết — anh cần biết

1. **Bảng lịch sử KHÔNG sắp xếp theo cột** (lệch điểm 9 của "bảng số liệu chuẩn"): bảng đọc theo con trỏ, mới nhất trước; sắp theo cột ở trình duyệt chỉ xếp được phần đã tải nên dễ hiểu sai.
2. **Hủy hóa đơn đã thu tiền = ghi dòng trả lại đúng số đã thu theo từng cách trả** (không có "hủy nhưng giữ tiền"). Chuyển khoản thì shop tự chuyển lại — màn nói rõ câu này.
3. Sao chép dùng **giá ĐÃ BÁN** của hóa đơn cũ (đánh dấu "giá sửa tay" nếu khác giá hiện tại); món đã xóa khỏi kho thì bỏ qua và báo.
4. `COUNTER_CANCEL`: dòng nhật ký ghi TRƯỚC lượt này vẫn mang nhãn "Nhận hàng hoàn" (không bù lại). Loại mới KHÔNG nằm trong vị từ của `restockedNotBackYet` (`stock-awaiting-ship.ts` chỉ đếm `RETURN` / null) — đúng ý, vì hóa đơn hủy tại quầy không phải "kiện đang trên đường về"; trước đó cũng không bị đếm vì đơn quầy không có `returnStatus = AWAITING`.
5. **App mobile CHƯA đổi nhãn** "Offline" → "Cửa hàng" (`hubsell-mobile/src/lib/labels.ts`) — không đụng mobile ở lượt này.
6. Xuất Excel ở tab "Cửa hàng" dùng chung mẫu cột Shopee (nhiều cột phí để trống) — chưa làm mẫu riêng.

### 23.3 Đã kiểm trên máy local (Edge ẩn, shop thử)

- Luồng theo thứ tự khách gặp: F4 chọn khách → bán → **In phiếu** (đếm 1 lần gọi in; ở chế độ in chỉ còn phiếu, bề ngang 72 mm không tràn) → Lịch sử → mở chi tiết → Hủy (hậu quả đúng số) → tổng kết đổi đúng (10 → 9 hóa đơn, Đã hủy 1 → 2) → Sao chép → về màn bán đúng món, đúng khách. Console không lỗi, không request lỗi.
- Co màn 1280 / 1366 / 1440 / 1700 × sáng / tối: Lịch sử, hộp cài đặt in sạch. **Lỗi tìm ra và đã sửa:** nhãn "Chuyển khoản nhận được" bị cắt ở 1280 → "Thu chuyển khoản" · mã hóa đơn bị cắt khi có nhãn "Đã hủy" → nhãn sang cột giờ · bảng "Cửa hàng" bản đầu 10 cột rộng 1.370 px, cột Lợi nhuận trượt khỏi khung → gộp còn 6 cột, vừa khung từ 1366 px (1280 px còn dư 64 px, có ghim cột trái).
- Test máy chủ: `pos-sale-db`, `pos-http-db`, `pos-totals`, `pos-settings` xanh; thêm ca "dòng cộng lại mang loại COUNTER_CANCEL".

### 23.4 CHƯA kiểm

- **Máy in nhiệt thật** (K80 / K58): mới soi bản xem trước của trình duyệt — lề, cắt giấy, phông trên máy in thật chưa biết.
- Quét mã VietQR trên phiếu bằng app ngân hàng thật.
- Cỡ điện thoại; prod.

## 24. Lát 2 — khách hàng, bán nợ, thu nợ, màn Công nợ (03/12/2026, máy local, commit cục bộ cùng lát 1c, CHƯA push, chưa lên prod)

### 24.1 Sổ nợ khách — mô hình

- Ba bảng mới (migration `20261203180000_customer_debts`, đủ RLS): `customers` (tên, số điện thoại duy nhất trong một shop, `debtBalance`), `customer_debt_entries` (sổ CHỈ GHI THÊM), `customer_debt_allocations` (lần thu nào gạt chứng từ nào). `pos_sales` thêm tên / số khách tại thời điểm bán; `pos_payments` thêm `debtEntryId`; `pos_settings` thêm tên / địa chỉ / điện thoại cửa hàng.
- **Luật:** `customers.debtBalance = Σ entries.amount` (có hàm soát `auditCustomerDebt` + test). Loại dòng: `SALE` (bán nợ) · `OPENING` (nợ đầu kỳ) · `ADJUST` (điều chỉnh ±, bắt buộc ghi chú) · `PAYMENT` (thu nợ) · `SALE_CANCEL` · `PAYMENT_VOID`. Chứng từ dương mang `remaining`; tiền thu **tự gạt chứng từ CŨ NHẤT trước** (theo ngày phát sinh). Sai thì ghi dòng đảo, không sửa / xóa dòng cũ.
- **Chống ghi hai lần (R17):** mỗi lần mở hộp thu / ghi nợ sinh một `clientRef`, khóa duy nhất `(ownerId, clientRef)` → bấm đúp / gửi lại trả đúng kết quả lần đầu (`replayed`). Hai quầy thu cùng lúc: khóa dòng khách, lượt sau đọc số mới.
- **Không có "khách trả trước":** thu quá số nợ → 409 `OVER_BALANCE {maxAmount}`; hộp thu mặc định điền đủ số nợ, gõ quá thì nút mờ.
- **Bán nợ:** phải CHỌN KHÁCH (khách lẻ trả thiếu → nút Thanh toán mờ + link "Chọn khách để ghi nợ (F4)"). Máy chủ tự tính phần nợ và so với số màn gửi (`expectedDebt`) — lệch → 409 `DEBT_MISMATCH`, không lập hóa đơn.
- **Doanh thu (R3):** hóa đơn bán nợ vẫn tính ĐỦ doanh thu lúc giao hàng; tiền thật nằm ở `pos_payments`, phần chưa thu nằm ở sổ nợ.

### 24.2 Tệp

| Phần | Tệp |
|---|---|
| Máy chủ | `services/customer-debt.ts`, `lib/customer-debt-input.ts`, `lib/tx-retry.ts`, `routes/debts.ts` (8 route `/api/debts`, lá `finance.debts`), `routes/pos.ts` (+4 route `/api/pos/customers*` cho thu ngân), `lib/supplier-debt-gate.ts` (lá `finance.debts` được gọi ĐÚNG 6 route nợ NCC của `/api/inventory`, không mở cả Tổng kho), `services/pos-cashflow.ts`, `config/permission-registry.ts` |
| Hàm thuần web | `lib/pos-cart.ts` (khách của giỏ, `debt`, `cartFromSale`), `lib/pos-held-store.ts` |
| Màn bán | `components/pos/pos-customer-bar.tsx`, `pos-customer-dialog.tsx`, `pos-confirm-dialogs.tsx` (`PosDebtConfirmDialog`), `pos-payment-panel.tsx`, `pos-screen.tsx` |
| Màn Công nợ | `app/finance/debts/page.tsx`, `components/finance/debts/` (6 tệp: trang, tab Khách, sổ nợ một khách, tab NCC, hộp thu nợ dùng chung với quầy, 3 hộp thêm / sửa khách · ghi nợ đầu kỳ · điều chỉnh · hủy lần thu) |
| Vỏ app | `shell/app-shell.tsx` (mục con "Công nợ" trong Quản lý Tài chính, sau Thu chi vận hành), `lib/permission-registry.ts`, `lib/query-keys.ts`, `lib/api.ts` |

### 24.3 Màn — khách gặp gì

1. **Màn bán:** dòng khách 36 px ngay dưới tab hóa đơn ("Khách lẻ · F4" / tên + "Đang nợ … · Thu nợ"). F4 mở hộp tìm theo tên / số điện thoại (↑↓ Enter), thêm khách ngay trong hộp; trùng số → mời dùng khách đã có.
2. Có khách + đưa thiếu → dòng đỏ "Ghi nợ cho <tên>", nút đổi chữ **"Thanh toán · ghi nợ X"**, phím nhanh "Nợ lại" (tiền mặt = 0). Bấm → MỘT hộp hỏi lại (cần trả · trả lần này · ghi nợ hóa đơn này · nợ cũ · tổng nợ sau hóa đơn).
3. **Thu nợ ngay tại quầy** (nút trên dòng khách): mặc định đủ số nợ, tiền mặt / chuyển khoản (có QR khi shop đã cài tài khoản).
4. **Quản lý Tài chính › Công nợ** (`/finance/debts`): tab **Khách hàng nợ** — Tổng phải thu, số khách đang nợ, lọc Đang nợ / Tất cả, tìm, "Thu nợ" trên từng dòng; bấm dòng → **sổ nợ của khách** (Ngày · Loại · Chứng từ · Tăng nợ · Giảm nợ · Số dư nợ, hủy lần thu ghi nhầm, Ghi nợ đầu kỳ, Điều chỉnh). Tab **Nợ nhà cung cấp** — KHÔNG có sổ mới: đọc lại "Còn nợ" trên phiếu nhập của Tổng kho, mỗi NCC một dòng, mở ra các phiếu còn nợ, "Trả tiền" bằng chính hộp của Tổng kho. Tab và khách đang mở nằm trên địa chỉ (`?tab=suppliers`, `?customer=<id>`).

### 24.4 Báo cáo dòng tiền (R16) — đã mô phỏng trước / sau

**Vấn đề:** đơn quầy sinh ra đã "quyết toán" với tiền về = giá trị đơn → bán nợ mà thẻ Doanh thu vẫn ghi "Hoàn thành" đủ số dù tiền chưa về.

**Cách làm (`services/pos-cashflow.ts` + `GET /api/finance/analytics`):** KHÔNG đụng sổ cái đơn. Tách dòng "Hoàn thành" của thẻ Doanh thu thành **"Hoàn thành"** + **"Khách còn nợ"** (= phần còn nợ hiện tại của các hóa đơn quầy LẬP TRONG KỲ; chỉ hiện khi > 0). Khách trả tới đâu, tiền chuyển sang "Hoàn thành" tới đó. Dưới 4 thẻ thêm dải một dòng **"Bán tại quầy"**: thực thu trong kỳ theo NGÀY NHẬN TIỀN (tiền mặt · chuyển khoản · trong đó thu nợ) + khách đang nợ lúc này + link Công nợ. Shop không bán quầy, hoặc đang lọc sàn / gian khác → không thêm câu hỏi nào ngoài một lượt tìm gian quầy, mọi số y như cũ.

**Mô phỏng trên shop thử (4 bộ lọc: tất cả · hôm nay · sàn Cửa hàng · sàn Shopee):**

| Số | Trước | Sau |
|---|---|---|
| Doanh thu (tổng thẻ) | 94.526.000 | 94.526.000 |
| "Hoàn thành" | 94.526.000 (9 đơn) | 51.896.000 (9 đơn) |
| "Khách còn nợ" | — | 42.630.000 (4 hóa đơn) |
| Hoàn thành + Khách còn nợ | 94.526.000 | 94.526.000 |
| Chi phí · Lợi nhuận ròng tạm tính | 56.655.000 · 37.871.000 | 56.655.000 · 37.871.000 |
| Tiền mặt + chuyển khoản thực thu | — | 1.280.000 + 50.616.000 = 51.896.000 (khớp "Hoàn thành") |
| Lọc sàn Shopee | toàn 0 | toàn 0, không có dải quầy |

**Nợ đầu kỳ / điều chỉnh KHÔNG phải doanh thu của kỳ nào** — chỉ xuất hiện ở "Khách đang nợ" và ở "thực thu" khi thu được. **Trả tiền NCC vẫn KHÔNG vào Báo cáo dòng tiền** (anh chốt 08/11: đã nằm trong giá vốn).

**Bẫy bắt được nhờ test:** câu SQL thô so `pos_sales.createdAt` (cột `timestamp` không múi giờ) với tham số Date bị lệch 7 giờ → dùng `timestampConst` của `order-ledger.ts` (cùng bẫy đã ghi ở hạn khiếu nại đơn hoàn).

### 24.5 Giới hạn / khác thiết kế — cần anh biết

1. **Gạt nợ CHỈ tự động (cũ nhất trước)** — không chọn tay "lần thu này trả cho hóa đơn nào".
2. **Không xóa / gộp khách** (chỉ sửa tên, số, ghi chú).
3. **Thu ngân không hủy được lần thu nợ** — chỉ người có lá `finance.debts` hủy ở màn Công nợ.
4. Hộp thu nợ ở màn Công nợ **không có mã QR** (tài khoản nhận tiền nằm sau lá `warehouse.pos`); thu tại quầy thì có.
5. **Chưa in phiếu thu nợ** (chỉ in phiếu bán + tổng kết).
6. Bảng khách nợ / sổ nợ đọc theo con trỏ, không sắp xếp theo cột (Đang nợ: nợ nhiều nhất trước).
7. Tab "Cửa hàng" ở Lãi/Lỗ tính đủ doanh thu của hóa đơn bán nợ (đúng R3) — cột tiền đã thu / còn nợ không có ở đó, xem Công nợ.
8. **Nhân viên đang có quyền tùy chỉnh KHÔNG tự có lá `finance.debts`** — chủ shop phải tích thêm; mẫu "Kế toán" có sẵn.
9. Dòng khách trên màn bán: khách ĐANG NỢ thì ẩn số điện thoại (dòng 36 px không đủ chỗ, tên bị cắt) — số vẫn ở tooltip và hộp chọn khách.

### 24.6 Đã kiểm / chưa kiểm

- **Test máy chủ (DB dev):** 7 tệp quầy + công nợ **113 ca xanh** (`customer-debt-db`, `debts-http-db`, `customer-debt-input`, `pos-cashflow-db` 15 ca, `pos-sale-db`, `pos-http-db`, `pos-totals`) + `pos-settings`, `cash-flow-ledger-db`, `cash-flow-totals`, `finance-views-ledger-db` xanh. Web: 44 test hàm thuần xanh. `tsc` hai phía sạch, ESLint sạch trên tệp mới / đổi. CHƯA chạy lại toàn bộ bộ test backend (lượt 1a: 6 ca đỏ có sẵn do database local lệch migration).
- **Soi màn (Edge ẩn, 1280 / 1366 / 1440 / 1700 × sáng / tối, đo tràn bằng JS):** màn bán có khách, Công nợ (tab Khách, sổ nợ khách tên dài 115 ký tự, tab NCC mở phiếu), hộp thu nợ, Dòng tiền — sạch. Luồng bán nợ 23.000 ₫ → nợ 330.000 → 353.000 → thu 100.000 → 253.000 → hủy hóa đơn → 230.000: đúng từng bước. Tài khoản chỉ có lá `finance.debts`: sidebar chỉ có "Công nợ", vào `/pos` bị chặn, tab NCC + hộp trả tiền mở được.
- **CHƯA kiểm:** prod (chưa có gì) · `EXPLAIN` trên dữ liệu lớn cho câu tìm khách và câu "khách còn nợ" · mobile (đã grep: app không đọc `revenue.items` / `settledPayout` nên không vỡ, nhưng chưa mở app) · thẻ Tổng quan, báo cáo tuần, tờ khai thuế với hóa đơn bán nợ · cỡ điện thoại.
- **Thấy khi soi, có từ trước, CHƯA sửa:** thẻ "Chi phí" ở Báo cáo dòng tiền 1366 px — dòng "trên doanh thu" đè lên số tổng khi số 8 chữ số; thông báo nổi góc phải che nút "Lịch sử" vài giây trên màn bán.

### 24.7 Trước khi lên prod

1. **Chính sách bảo mật / Điều khoản** phải nói tới dữ liệu khách mua tại quầy (tên, số điện thoại, công nợ) — mục 16 điểm 5; chưa sửa.
2. Push = Render chạy thêm migration `20261203180000_customer_debts` (3 bảng + 6 cột + chỉ mục, toàn `IF NOT EXISTS`, bảng mới nên không khóa bảng đang dùng).
3. Trang hướng dẫn: ⏳ chờ anh quay video.

## 25. Phân trang màn Công nợ + bố cục màn bán theo tỉ lệ màn (03/12/2026, anh Trung xem local: "Phần công nợ em để phân trang chưa? Và tổng thể phải xem tỉ lệ màn hình nữa. Đối với các màn hình nhỏ thì cắt bớt cột sản phẩm ở Bán tại quầy để có không gian bên phần thanh toán")

### 25.1 Phân trang (thay nút "Xem thêm" của mục 24)

- **Trước:** tab Khách và sổ nợ một khách tải 50 dòng mỗi lượt, bấm "Xem thêm"; tab Nhà cung cấp hiện cả danh sách. Không có tổng số dòng, không biết đang ở đâu.
- **Nay:** cả ba bảng theo chuẩn bảng số liệu của app — chọn **20 / 50 / 100 dòng mỗi trang** (nhớ theo trình duyệt), "N khách · trang x/y", "Trang trước / Trang sau". Bảng không quá 20 dòng thì không bày chân bảng.
- **Máy chủ** (`GET /api/debts/customers`, `GET /api/debts/customers/:id/entries`): nhận `?page=&pageSize=`, trả `total`, `totalCapped`, `page`, `pageSize`, `pageCount`. Đếm trước rồi mới lấy trang; trang xin vượt quá trang cuối (vừa thu hết nợ của khách ở trang cuối) được kéo về trang cuối thay vì trả bảng rỗng. Hai số đầu màn đi kèm mọi trang.
- **Trần lật trang 10.000 dòng** mỗi bộ lọc (mức tự chọn, cùng số với nhật ký kho): câu đếm và `OFFSET` luôn có chặn trên; quá trần màn hiện "10.000+" và nhắc dùng ô tìm.
- **Tab Nhà cung cấp** vẫn đọc đường sẵn có của Tổng kho (trả cả danh sách một lần) → cắt trang ngay trên trình duyệt, không đổi máy chủ.
- **Sửa kèm:** nhãn "hóa đơn đã hủy" ở sổ nợ trước đây dò dòng hủy trong các dòng ĐÃ TẢI — phân trang thì dòng hủy có thể nằm ở trang khác → máy chủ gắn cờ `saleCancelled` cho từng dòng.
- **Tệp:** `backend/src/lib/customer-debt-input.ts` (`parseDebtPaging`, `debtPageWindow` — thuần, có test) · `services/customer-debt.ts` (`listCustomers`, `listDebtEntries`) · `routes/debts.ts` · web `lib/paging.ts` (thuần, có test) · `components/shared/table-pager.tsx` (chân bảng dùng chung + nhớ số dòng) · ba bảng trong `components/finance/debts/`.
- **Chưa đổi:** Lịch sử hóa đơn ở quầy (`/pos/sales`) vẫn "Xem thêm" theo con trỏ — cố ý từ lát 1c (không đếm tổng trên bảng có thể tới hàng triệu hóa đơn); bảng tab "Cửa hàng" ở Lãi/Lỗ đã có phân trang sẵn của trang đó.

### 25.2 Bố cục màn bán theo tỉ lệ

- **Trước:** cột Hóa đơn cố định 27rem (màn ≥ 1024) / 30rem (màn ≥ 1280) — màn 1366 lưới hàng 5 cột còn hóa đơn + thanh toán chỉ 480 px.
- **Nay:** cột Hóa đơn = **45 % bề ngang**, chặn dưới 27rem, chặn trên 38rem; lưới hàng tự bớt cột theo chỗ còn lại. Chế độ Bán nhanh: cột Thanh toán = 38 %, chặn 24rem – 32rem. Hai hằng `BILL_COLUMN_WIDTH` / `PAY_COLUMN_WIDTH` đầu `components/pos/pos-screen.tsx` — muốn đổi tỉ lệ chỉ sửa một dòng. 45 % / 38 % và các mốc chặn là mức tự chọn sau khi đo.

| Màn | Trước: cột hàng · hóa đơn | Nay: cột hàng · hóa đơn |
|---|---|---|
| 1024 × 768 | 3 · 432 px | 3 · 461 px |
| 1152 × 720 | 3 · 432 px | 3 · 518 px |
| 1280 × 720 | 4 · 480 px | 4 · 576 px |
| 1366 × 768 | 5 · 480 px | 4 · 608 px |
| 1440 × 900 | 5 · 480 px | 4 · 608 px |
| 1536 × 864 | 6 · 480 px | 5 · 608 px |
| 1700 × 950 | 7 · 480 px | 6 · 608 px |
| 1920 × 1080 | 8 · 480 px | 8 · 608 px |

(Cột "Trước" tính từ bề rộng cũ với thẻ tối thiểu 9,25rem; cột "Nay" đo thật bằng Edge ẩn.) Nút Thanh toán thấy không cần cuộn ở cả 8 cỡ, sáng + tối, không tràn ngang, không chữ bị cắt thiếu `title`.

- **Em cân nhắc mà KHÔNG làm:** ép 1280 xuống 3 cột hàng (phải nâng bề rộng thẻ tối thiểu → màn 720 px cao chỉ còn thấy ~6 món, thu ngân cuộn nhiều hơn). Nếu anh muốn hẹp nữa thì tăng 45 % lên 50 %.

### 25.3 Đã kiểm / chưa kiểm

- Đã: test máy chủ 132 ca ở 8 tệp quầy + công nợ (thêm 7 ca phân trang thuần + 3 ca phân trang trên database: danh sách khách 23 dòng lật 2 trang không trùng, sổ nợ 22 dòng số dư nối liền qua trang, cờ hóa đơn đã hủy) · test web 49 ca (thêm 5 ca `paging`) · kiểm kiểu + eslint sạch · màn local: 44 khách nợ → 20 / 20 / 4, đổi 50 dòng về trang 1 và nhớ, tìm kiếm đếm lại, sổ nợ + tab NCC ở 1280 / 1366 / 1440 / 1700 sáng + tối.
- Chưa: dữ liệu thật trên prod; shop có hơn 10.000 khách (chưa dựng dữ liệu để nhìn "10.000+"); cỡ điện thoại.

## 26. Lát 3a — trả hàng một phần / đổi hàng (03/12/2026, máy local, CHƯA commit, chưa lên prod — anh Trung: "tiếp tục làm các lát còn lại cho xong luôn phần này. Chú ý giúp anh làm gọn gàng, mô hình tree và test đầy đủ nhé")

### 26.1 Khách gặp gì

- Lịch sử `/pos/sales` → bấm một hóa đơn → nút **Trả hàng** (cạnh Sao chép / In phiếu). Chọn số lượng trả từng món (− / ô số / +, hoặc "Trả hết phần còn lại"), chọn lý do (4 lý do bấm sẵn hoặc gõ), bấm **Ghi phiếu trả**.
- Trước khi bấm, hộp nói RÕ TỪNG SỐ: giá trị hàng trả (đã chia giảm giá của hóa đơn) · bao nhiêu trừ vào nợ của chính hóa đơn này · bao nhiêu **trả lại khách** và bằng tiền mặt hay chuyển khoản. Nút mang luôn số tiền: "Ghi phiếu trả — trả khách 184.518 ₫".
- Ghi xong: dải xanh "Đã ghi phiếu trả TH-… — trả khách …" kèm **In phiếu trả** và **Bán hàng đổi**. Hóa đơn hiện "đã trả n" ở từng dòng, dòng "Khách đã trả hàng (n món) − X", "Giá trị hóa đơn sau trả hàng", và danh sách các phiếu trả (mã, giờ, người lập, lý do, tiền đi đâu, in lại được).
- Trả nhiều lần trên một hóa đơn được, tới khi hết hàng. Bảng lịch sử có nhãn **Trả một phần / Đã trả hết**; dải Tổng kết hôm nay có dòng "Khách trả hàng: −X"; phiếu tổng kết in thêm dòng đó.
- **Đổi hàng** = phiếu trả + một hóa đơn mới: "Bán hàng đổi" mở màn bán với một hóa đơn trống gắn sẵn khách cũ, ghi chú "Đổi hàng từ HD-… (phiếu trả TH-…)", dải nhắc số tiền vừa ghi trả. Thu ngân tự bù trừ tiền trên tay; sổ sách là hai chứng từ rời (tiền ra rồi tiền vào) nên két, tổng kết, dòng tiền đều đúng mà không cần khái niệm mới.

### 26.2 Sổ sách — một lần trả ghi những gì (một giao dịch database, thử lại khi kẹt khóa)

Thứ tự khóa giữ như mọi đường của quầy: dòng đơn → sản phẩm (mã tăng dần) → dòng khách.

| Ghi vào | Nội dung |
|---|---|
| Tồn kho | cộng lại đúng số trả, về đúng vị trí đã trừ lúc bán; nhật ký kho loại `COUNTER_RETURN` ("Khách trả hàng tại quầy"); đẩy tồn lên sàn như mọi biến động |
| `OrderItem` | `returnedQuantity` lũy kế, `returnRestocked` (chỉ khi sản phẩm còn trong Tổng kho) |
| `Order` | `refundedAmount` = lũy kế giá trị trả, `actualPayout` = tổng − đã trả. `returnStatus` GIỮ `NONE` → hóa đơn quầy không lọt vào Đối soát đơn hoàn / vòng hỏi sàn |
| Sổ nợ khách | dòng `SALE_RETURN` ("Khách trả hàng") trừ nợ CÒN LẠI của chính chứng từ bán đó |
| `pos_payments` | một dòng `REFUND` (âm) theo hình thức trả lại — cùng sổ tiền với bán / hủy / thu nợ nên Tổng kết, Ca, Dòng tiền tự đúng |
| `pos_returns` (bảng mới, có RLS) | phiếu trả: mã `TH-yyMMdd-XXXXX`, dòng trả, giá trị, trừ nợ, trả tiền mặt / chuyển khoản, lý do, người lập, khóa chống bấm đúp |
| `pos_sales` | `returnedAmount`, `returnedQuantity` (để bảng lịch sử gắn nhãn không phải đọc thêm) |

**Lãi/Lỗ thực hiện tự hiểu** (không sửa công thức): hóa đơn thành "trả một phần" — doanh thu = tổng − đã trả, giá vốn thu hồi cho đúng số trả; trả hết thì doanh thu / giá vốn / lãi về 0.

### 26.3 Luật em tự chọn — anh cần biết (đổi được, mỗi luật một chỗ)

1. **Ai được nhận trả hàng = đúng luật hủy hóa đơn** — ✅ **anh chốt 03/12: "Giữ như luật hủy"**, đừng hỏi lại: chủ shop bất kỳ lúc nào; người bán chỉ hóa đơn CỦA MÌNH trong ngày. Hệ quả: khách mang hàng tới trả hôm sau thì phải chủ shop bấm. Đây là mức chặt nhất; nới (vd người bán nào cũng nhận trả trong 7 ngày) chỉ sửa `returnDeniedReason` ở `services/pos-return.ts` — chỉ làm khi anh bảo.
2. **Giá trị một món trả** = đơn giá sau khi chia giảm giá của hóa đơn theo tỉ lệ giá trị từng dòng; làm tròn LŨY KẾ nên trả từng cái cộng lại đúng bằng trả cả dòng, tổng các phiếu trả không bao giờ vượt "Khách cần trả".
3. **Nợ trước, tiền sau:** trừ nợ còn lại của chính hóa đơn trước, phần dư mới trả lại tiền. **Không bao giờ trả lại quá số khách thật sự đã trả** cho hóa đơn (tiền lúc bán + thu nợ − đã trả lại): nếu nợ của hóa đơn từng được "điều chỉnh giảm" thì phần đó không có tiền để hoàn — hộp và phiếu nói rõ.
4. **Hàng trả luôn cộng lại tồn.** Hàng hỏng không bán lại được → lập phiếu xuất ở Tổng kho (hộp có dòng nhắc). Không làm ô "không nhập lại kho" để màn trả hàng chỉ có một đường.
5. **Đã có phiếu trả thì không hủy hóa đơn** (`HAS_RETURNS`) — hủy và trả cùng trả tiền, cùng cộng tồn, chỉ được đi một lối; muốn bỏ hẳn thì trả nốt phần còn lại.
6. **Không có hạn số ngày được trả** — shop tự quyết với khách; phần mềm không chặn.
7. **Máy chủ không tin số trên màn hình:** màn gửi kèm "giá trị hàng trả" và "tiền trả lại" nó đang hiện; máy chủ tính lại dưới khóa, lệch (máy khác vừa thu nợ / trả hàng / hủy) thì từ chối và hộp tự đọc lại hóa đơn — thu ngân không bao giờ đưa tiền theo số đã cũ.

### 26.4 Mô phỏng tài chính trước / sau (shop thử, hóa đơn 4 túi 180.000: chuyển khoản 100.000, nợ 80.000 → trả 2 túi = 90.000)

| Số | Trước | Sau | Lệch | Đúng vì |
|---|---|---|---|---|
| Phiếu trả | — | trừ nợ 80.000 + trả tiền mặt 10.000 | | nợ trước, tiền sau |
| Dòng tiền — doanh thu đã về | 93.980.518 | 93.890.518 | −90.000 | = giá trị hàng trả |
| ↳ thực thu | 51.600.518 | 51.590.518 | −10.000 | tiền trả lại khách |
| ↳ khách còn nợ | 42.380.000 | 42.300.000 | −80.000 | nợ được trừ |
| Dòng tiền — chi phí (giá vốn) | 56.336.000 | 56.296.000 | −40.000 | 2 túi × 20.000 về kho |
| Dòng tiền — lợi nhuận | 37.644.518 | 37.594.518 | −50.000 | 90.000 − 40.000 |
| Lãi/Lỗ — dòng hóa đơn | DT 180.000 · vốn 80.000 · lãi 100.000 | DT 90.000 · vốn 40.000 · lãi 50.000 · loại "trả một phần" | | |
| Lãi/Lỗ — tổng lãi | 37.644.518 | 37.594.518 | −50.000 | khớp Dòng tiền |
| Tổng kết hôm nay — tiền mặt | 1.034.518 | 1.024.518 | −10.000 | |
| Phải thu khách (màn Công nợ) | 104.330.000 | 104.250.000 | −80.000 | khách đó hết nợ: số khách đang nợ 44 → 43 |

Hệ quả phụ nhìn thấy: **"Tỉ lệ hoàn" ở Lãi/Lỗ có tính cả hóa đơn quầy đã trả hàng** (số đơn hoàn 3 → 4).

### 26.5 Tệp (theo cây mục 19)

- Máy chủ: `prisma/migrations/20261203210000_pos_returns_shifts/` · `lib/pos-return.ts` (thuần: chia giảm giá, giá trị trả, nợ / tiền) · `integrations/order-stock.ts` (`restoreCounterReturnTx`, `allocateCounterReturn`, `lockOrderTx`) · `services/customer-debt.ts` (`returnSaleDebtTx`) · `services/pos-return.ts` · `routes/pos.ts` (`POST /sales/:id/returns`; `GET /sales/:id` trả thêm `returns`, `returnDenied`; `GET /sales/summary` trả thêm `returns`) · `routes/pos-helpers.ts` (phần dùng chung của hai tệp route quầy).
- Web: `lib/pos-return.ts` (bản thuần phía trình duyệt, cùng bộ số test với máy chủ) · `lib/pos-cart.ts` (`cartForExchange`) · `components/pos/sales/pos-return-form.tsx` · `pos-sale-returns.tsx` · `pos-sale-dialog.tsx` · `pos-day-summary.tsx` (tách khỏi màn) · `components/pos/pos-receipt.tsx` (`PosReturnBody` — phiếu trả hàng, hai chữ ký).

### 26.6 Lỗi có sẵn từ lát 1c, thấy khi soi lát 3 — đã sửa

- **Tên món lặp phân loại** ở hộp chi tiết hóa đơn VÀ trên phiếu in: "Áo thun cotton cổ tròn - Đen · M - Đen · M". Dòng hàng của hóa đơn lưu tên theo khuôn đơn sàn (đã gồm phân loại), màn lại nối phân loại lần nữa. Lát 1c em soi ảnh mà bỏ sót. Đã sửa 3 chỗ (hộp chi tiết, hộp trả hàng, phiếu in) + ghi chú ở kiểu `PosSaleLine`.
- Hộp chi tiết có thể tràn ngang khi lý do trả / tên món rất dài (khối lưới thiếu chặn bề rộng cột) — đã chặn ở cả 4 khối lưới trong các hộp của quầy.
- **Giao diện tối:** dải "Hủy lúc… — lý do…" của hộp chi tiết (lát 1c) và dải báo lỗi của màn bán (lát 1b) dùng `text-red-900`; bảng màu tối của app (`globals.css`) chỉ đổi các bậc đỏ 50–300 và 700–800 nên chữ đỏ sẫm nằm trên nền đỏ sẫm, gần như không đọc được. Đổi sang `text-red-800` (hai chỗ duy nhất trong `components/` dùng bậc 900); đo lại ở giao diện tối: chữ `rgb(254, 202, 202)` trên nền `rgb(69, 10, 10)`.

### 26.7 Đã kiểm / chưa kiểm

- Đã: test thuần `lib/pos-return` (20 ca máy chủ: chia giảm giá, trả từng cái, trần tiền trả; bản web cùng bộ số) + 16 ca trên database (`services/__tests__/pos-return-db.test.ts`: tồn về đúng vị trí, Lãi/Lỗ trả một phần / trả hết, gửi lại cùng khóa lần lượt và CÙNG LÚC chỉ ra một phiếu, hai máy cùng trả món cuối, số màn hình lệch → không ghi gì, hủy ↔ trả chặn nhau, quyền, nợ trước tiền sau, thu nợ chen giữa, sản phẩm đã xóa, tổng kết) + 5 ca của `integrations/__tests__/order-stock-counter-return.test.ts` + các ca HTTP trong `routes/__tests__/pos-http-db.test.ts` (cả tệp 18 ca) · mô phỏng tài chính mục 26.4 · màn local bằng Edge ẩn: trả một phần → trả hết → bán hàng đổi → trả hàng hóa đơn bán nợ, 48 lượt đo ở 1280 / 1366 / 1440 / 1700 sáng + tối: không tràn ngang, không chữ bị cắt thiếu `title`, hộp nằm trọn trong màn · phiếu trả hàng soi ở chế độ in. **Toàn bộ bộ test backend chạy lại sau lát 3 (03/12 ~09:58, 341 tệp, 393 giây): 3.487 đạt, 8 bỏ qua, 6 đỏ ở 4 tệp — đúng 6 ca đỏ sẵn từ trước lát 1a** (`realized-pnl-ledger-db`, `ads-rows-ledger-db`, `channel-delete-db` × 3, `order-ledger-db`; do database local lệch migration, không liên quan quầy).
- Chưa: máy in nhiệt thật · cỡ điện thoại · app mobile (nhật ký kho trên app chưa có nhãn cho `COUNTER_RETURN` — sẽ hiện mã thô; em không đụng `hubsell-mobile`) · `EXPLAIN` trên dữ liệu lớn · Tổng quan, báo cáo tuần, tờ khai thuế với hóa đơn quầy đã trả hàng (chưa mở từng màn; số của chúng đi qua cùng sổ cái với Lãi/Lỗ) · prod.

## 27. Lát 3b — ca bán hàng: mở ca, kết ca + đếm két (03/12/2026, máy local, CHƯA commit, chưa lên prod)

### 27.1 Khách gặp gì

- `/pos/sales` giờ có hai tab: **Hóa đơn** | **Ca bán hàng** (`?tab=shifts`).
- **Ca của bạn:** chưa mở → một ô "Tiền đầu ca" + nút **Bắt đầu ca**. Đang mở → 6 số sống (đầu ca, thu tiền mặt, trả lại khách, **tiền mặt theo sổ**, chuyển khoản, số hóa đơn) + nút **Kết ca**. Ca mở từ hôm trước chưa kết có dải nhắc.
- **Hộp Kết ca:** khai "tiền đã lấy ra khỏi két trong ca" (nếu có) và "tiền mặt đếm được"; "tiền mặt theo sổ" và chênh lệch (**Khớp sổ / Thiếu X / Thừa X**) hiện ngay khi gõ; ghi chú tùy ý. Lệch két vẫn kết được — "cảnh báo, không khóa cứng". Kết xong: dải xanh + **In phiếu kết ca**.
- **Bảng các ca** (mới nhất trước, 20 / 50 / 100 dòng mỗi trang): ca · thu tiền mặt · chuyển khoản · theo sổ · đếm được · chênh lệch · in lại. Người bán chỉ thấy ca của mình; chủ shop thấy mọi ca và **kết hộ** được ca còn mở.
- **Ca KHÔNG chặn việc bán:** không mở ca vẫn lập hóa đơn như cũ. Shop một người bán không cần biết tới tab này.

### 27.2 Mô hình

- Bảng `pos_shifts` (mới, có RLS). Mỗi người bán tối đa MỘT ca đang mở — chỉ mục duy nhất một phần ở database chặn hai lượt "Bắt đầu ca" cùng lúc.
- **Tiền của ca không có sổ riêng**: đọc thẳng `pos_payments` do chính người bán ghi trong khoảng [mở ca, kết ca) → một nguồn số với Tổng kết ngày và Dòng tiền, không thể lệch nhau.
  `Tiền mặt theo sổ = tiền đầu ca + thu tiền mặt (bán + thu nợ) − trả lại khách bằng tiền mặt (hủy, trả hàng) − tiền lấy ra` · `Chênh lệch = đếm được − theo sổ`. Chuyển khoản không nằm trong két, chỉ báo để đối chiếu sao kê.
- Ca đang mở: số đọc sống. Kết ca: chụp số MỘT lần dưới khóa dòng ca, sau đó không sửa — phiếu kết ca in lại luôn y nguyên. Bấm Kết ca hai lần: lần hai trả ca đã chốt, không ghi đè.
- Hộp gửi "tiền mặt theo sổ" nó đang hiện; máy chủ tính lại lúc chốt, lệch (vừa có hóa đơn / thu nợ / trả hàng chen vào) → từ chối `EXPECTED_CHANGED`, hộp đọc lại ca, người bán đếm theo số mới.
- **Kết ca không tạo dòng tiền nào** — "tiền lấy ra" chỉ là số khai để đối chiếu két, không phải khoản chi trong Thu chi vận hành. Dòng tiền, Lãi/Lỗ không đổi một đồng vì ca.

### 27.3 Em tự chọn / giới hạn đã biết

1. Ca theo NGƯỜI, không theo quầy / máy (Hubsell chưa có khái niệm quầy). Hai người chung một két thì mỗi người một ca, tự chia tiền đầu ca.
2. Trần một ô tiền 99.999.999.999 đ (chặn gõ thừa số 0) — mức tự chọn.
3. **Khe đã biết:** chủ shop kết HỘ đúng lúc người bán đang bấm Thanh toán thì hóa đơn đó có thể rơi vào khe giữa hai ca (ghi sau khi chụp số, mốc giờ trước giờ kết ca). Người tự kết ca của mình không gặp. Chưa xử lý — hiếm, và tiền vẫn nằm đủ trong Tổng kết ngày.
4. Chưa có: sổ quỹ thu / chi trong ca (nộp tiền, chi lặt vặt từng lần), báo cáo chênh lệch theo người, ép phải mở ca mới được bán. Chỉ làm khi có khách xin.
5. Bảng ca không sắp theo cột: chỉ có một thứ tự có nghĩa (giờ mở ca).

### 27.4 Tệp

- Máy chủ: `lib/pos-shift.ts` (thuần) · `services/pos-shift.ts` · `routes/pos-shifts.ts` (gắn vào `/api/pos/shifts`: `GET /current`, `POST /open`, `POST /:id/close`, `GET /`).
- Web: `lib/pos-shift.ts` (bản thuần, cùng bộ số test) · `components/pos/sales/pos-shifts-tab.tsx` · `pos-shift-close-dialog.tsx` · `pos-receipt.tsx` (`PosShiftBody`) · `pos-sales-screen.tsx` (hai tab theo `PageHeaderBand` + `PageTabs`).
- Shop thử `backend/scripts/dev-seed-pos.ts`: thêm 4 phiếu trả đủ ca + 26 ca đã kết (khớp / thiếu / thừa, ghi chú dài, số 8 chữ số) + ca của Hùng đang mở.

### 27.5 Đã kiểm / chưa kiểm

- Đã: test thuần (7 ca máy chủ + bản web) + 4 ca trên database (`pos-shift-db.test.ts`: 4 lượt mở ca cùng lúc chỉ ra một ca; tiền của người khác / của trước giờ mở ca không lọt vào; hủy và trả hàng trừ đúng phương thức; số màn hình cũ → từ chối; kết hai lần không ghi đè; quyền; phân trang) + HTTP · màn local: mở ca → kết ca (thừa 90.000 sau khi khai lấy ra 100.000) → dải đã kết → chủ shop mở hộp kết hộ → lật trang 2; 4 cỡ màn sáng + tối không tràn, bảng 7 cột không cuộn ngang từ 1280 · phiếu kết ca soi ở chế độ in.
- Chưa: máy in nhiệt thật · hai trình duyệt thật cùng thao tác (mới thử bằng test chạy song song) · cỡ điện thoại · prod.

## 28. Lát 4 (hóa đơn điện tử cho đơn quầy) và lát 5 — vì sao CHƯA làm, và một cảnh báo đã thêm (03/12/2026)

> Phần thuế: đọc mã + văn bản ở mục 16, **chưa phải ý kiến cơ quan thuế**. Mức chắc ghi ở từng dòng.

### 28.1 Hiện trạng trong mã (em tự mở tệp 03/12)

| # | Thấy gì | Ở đâu | Mức chắc |
|---|---|---|---|
| H1 | Worker tự xuất hóa đơn đã LOẠI đơn quầy (lát 1a) | `workers/invoice-auto-issue.ts:122` | Chắc (có test) |
| H2 | **Đường xuất TAY vẫn nhận đơn quầy**: hàng "Chờ xuất hóa đơn" của shop thử liệt kê cả 9 hóa đơn quầy (gian `OFFLINE`); `POST /api/tax/invoices` chỉ kiểm phạm vi gian, không loại gian quầy. Tức shop đã nối MISA có thể bấm xuất hóa đơn điện tử (loại kê khai thường) cho từng hóa đơn quầy ngay hôm nay | `routes/tax.ts` (`/invoice-queue`, `POST /invoices`) — gọi thử trên máy local | Chắc về danh sách; CHƯA bấm xuất thử (sẽ sinh hóa đơn thật) |
| H3 | Hóa đơn quầy đã xuất hóa đơn điện tử rồi bị hủy / trả hàng: **không có gì tự điều chỉnh**. Tự điều chỉnh chỉ chạy theo trạng thái hoàn do SÀN báo; nhãn "Cần điều chỉnh" ở Lịch sử hóa đơn cũng đọc trạng thái sàn | `integrations/invoice/adjust-order.ts:506` (`PLATFORM_RETURN_DONE_STATUSES`, ghi chú dòng 599), `routes/tax.ts:390`, `:503-523` | Chắc (đọc mã) |
| H4 | Luồng **hóa đơn máy tính tiền** của MISA mới có khung, CHƯA nối: chọn loại này thì nhà cung cấp trả lỗi "chưa được nối API" | `integrations/invoice/misa-provider.ts:180`, `misa-pos.ts` | Chắc |
| H5 | Mọi lệnh phát hành đi qua chốt `MISA_ALLOW_PUBLISH`; ghi chú trong mã (07/08/2026) nói app Hubsell chưa có môi trường sandbox riêng của MISA — gọi phát hành là ra hóa đơn THẬT có mã cơ quan thuế, không xóa được | `integrations/invoice/misa-safety.ts` | Ghi chú cũ 4 tháng — chưa kiểm lại trên cổng MISA |

### 28.2 Đã làm ngay (nhỏ, không đụng luồng phát hành)

**Lời nhắc ở quầy khi hóa đơn đã xuất hóa đơn điện tử** (vì H2 + H3 mà lát 3 vừa thêm trả hàng): bản chi tiết hóa đơn quầy mang thêm `eInvoice` (ký hiệu, số, ngày — chỉ hóa đơn gốc đã phát hành, không tính lượt lỗi / hóa đơn điều chỉnh). Hộp chi tiết, hộp Hủy và hộp Trả hàng hiện dải vàng: "Hóa đơn này đã xuất hóa đơn điện tử (… số …). Trả hàng ở đây KHÔNG tự điều chỉnh hóa đơn điện tử — chủ shop lập hóa đơn điều chỉnh ở Hóa đơn & Thuế → Lịch sử." Hóa đơn quầy ĐÃ HỦY vẫn hiện dải nhắc ("Hủy ở quầy KHÔNG tự hủy hay điều chỉnh hóa đơn điện tử — nếu chưa làm thì chủ shop lập hóa đơn điều chỉnh…") — hóa đơn điện tử không mất theo, đó là lúc cần nhắc nhất. Chỉ nhắc, không chặn; dải KHÔNG biết chủ shop đã lập hóa đơn điều chỉnh hay chưa (việc của lát 4b). Có test (`pos-return-db.test.ts`). Tệp: `services/pos-sale.ts` (`withLines`), `components/pos/sales/pos-einvoice-note.tsx`. Shop thử (`dev-seed-pos.ts`) có sẵn một hóa đơn như vậy: hóa đơn 91.980.000 ₫ của khách công ty, ghi thẳng một dòng lịch sử hóa đơn — không gọi nhà cung cấp nào.

### 28.3 Vì sao lát 4 dừng ở đây

1. **Không thử được mà không ra hóa đơn thật** (H5). Luật của anh: "hóa đơn: chuẩn hơn nhanh — lát nhỏ, sandbox trước".
2. **Còn 4 điểm phải anh chốt** (mỗi điểm đổi cả thiết kế):
   - (a) Loại hóa đơn: kê khai thường (đang chạy được qua đường xuất tay — H2) hay máy tính tiền (H4, phải nối mới). Mục 16 dòng L3: em hiểu máy tính tiền là LỰA CHỌN chứ không bắt buộc khi shop đã đăng ký hóa đơn có mã — mức chắc "vừa", cần kế toán / cơ quan thuế xác nhận.
   - (b) Lúc nào xuất: nút "Xuất hóa đơn" trên từng hóa đơn quầy (khách lấy mới xuất) hay tự xuất mọi hóa đơn lúc bán. Mục 16 dòng L2 + L4: shop thuộc diện bắt buộc phải lập TỪNG lần bán, không thấy quy định gộp cuối ngày cho bán lẻ hàng hóa — nên "khách lấy mới xuất" chỉ hợp với shop không thuộc diện bắt buộc.
   - (c) Thông tin người mua lấy hóa đơn công ty (tên, mã số thuế, địa chỉ, email) nhập ở đâu — màn bán hiện chỉ có tên + số điện thoại khách.
   - (d) Hủy / trả hàng sau khi đã xuất: tự lập hóa đơn điều chỉnh (dùng lại `adjust-order.ts`, đã có nhánh "theo dòng trả") hay chỉ nhắc như 28.2.
3. Đề xuất của em khi anh muốn làm: lát 4a = nút "Xuất hóa đơn điện tử" ngay trong hộp chi tiết hóa đơn quầy, đi đúng đường xuất tay đang chạy (H2), thêm ô người mua; lát 4b = tự điều chỉnh khi hủy / trả; máy tính tiền để sau khi MISA mở sandbox. Tất cả thử trên tài khoản MISA thử của anh trước.

### 28.4 Lát 5 — không khởi động

(03/12 chiều thêm vào danh sách lát 5: tách hóa đơn theo cửa hàng cho shop nhiều cửa hàng + tab Báo cáo — mục 30.5; "chọn vị trí bán" = cửa hàng là một vị trí Tổng kho — mục 30.4.)

Bảng giá sỉ, chọn vị trí bán, khớp chuyển khoản tự động, quầy trên app, chế độ mất mạng: mục 20 đã ghi "khi có khách xin". Chưa có shop thật nào dùng quầy (chưa lên prod) nên chưa có ai xin; mỗi mục là một mảng riêng (mất mạng anh đã chốt KHÔNG làm). Không viết dòng mã nào.

## 29. Lên prod 03/12/2026 — lát 1a → 3 (anh Trung: "Dọn dẹp, commit và push lát 3. Lát 4-5 đặt lịch mai làm tiếp hoặc làm tiếp khi anh gọi" · "Push hết các phần đã làm cho phần Bán tại quầy này bao gồm cả công nợ nhé")

- **Commit:** lát 3 = `76d7fffb` (46 tệp). Push `93c8f817..76d7fffb` lên `master` lúc ~10:11, gồm cả `1179c33d` (lát 1a + 1b) và `43e9ae32` (lát 1c + 2 + mục 25).
- **Trước khi push:** toàn bộ test backend (3.487 đạt, 6 ca đỏ sẵn không liên quan), 61 test web, `tsc` + ESLint hai phía, **`next build` chạy qua trên máy** (70 trang, có `/pos`, `/pos/sales`, `/finance/debts`), đọc lại 4 migration sẽ chạy trên prod: chỉ tạo bảng mới + thêm cột có mặc định hằng; chỗ duy nhất đụng bảng có sẵn là `Channel.isPos` + một chỉ mục duy nhất một phần trên `Channel` (bảng nhỏ).
- **Đã kiểm prod (chỉ đọc, không đăng nhập):** 10:13:24 `https://hubsell-backend-sg.onrender.com/health` trả `version = 76d7fffb…` — máy chủ chỉ khởi động sau khi `prisma migrate deploy` chạy xong (lệnh khởi động của Render), tức 4 migration `pos_sales`, `pos_settings`, `customer_debts`, `pos_returns_shifts` đã vào; `/api/pos/shifts/current`, `/api/pos/sales/summary`, `/api/debts/customers` trả 401 (có route, đòi đăng nhập) · 10:13:34 web `app.hubsell.vn` các trang `/pos`, `/pos/sales`, `/finance/debts` trả 200 (trước deploy là 404).
- **CHƯA kiểm trên prod:** chưa đăng nhập xem màn thật, chưa lập hóa đơn / trả hàng / kết ca nào trên prod, chưa nhìn log Render sau deploy, chưa kiểm dịch vụ worker `hubsell-worker-sg` đã lên bản mới, chưa `EXPLAIN` câu tìm hàng trên dữ liệu thật.
- **⚠️ Việc treo khi đã lên prod:** Chính sách bảo mật + Điều khoản CHƯA nói tới dữ liệu khách mua tại quầy (tên, số điện thoại, số nợ) — mục 24 ghi là việc phải làm trước khi lên prod; anh bảo push nên em push và nêu lại ở đây. Cần anh cho soạn bản sửa. Ngoài ra: máy in nhiệt thật, app ngân hàng quét VietQR, máy quét thật, cỡ điện thoại vẫn chưa thử; trang hướng dẫn chờ anh quay video.
- **Lùi nếu cần:** không có công tắc tắt riêng cho quầy. Muốn ẩn gấp thì bỏ lá quyền / mục sidebar bằng một commit; các bảng mới để nguyên không ảnh hưởng phần khác (không khóa ngoài tới bảng có sẵn).
- **Lát 4–5:** đã đặt lịch một lần **08:30 ngày 04/12/2026** (tác vụ `hubsell-ban-tai-quay-lat-4-5-04-12`): kiểm prod, hỏi anh 4 điểm của lát 4 kèm đề xuất (mục 28.3), làm phần không phụ thuộc quyết định (thiết kế + test với nhà cung cấp giả — ⛔ không phát hành hóa đơn thật), rồi trình thứ tự lát 5. Anh gọi sớm hơn thì làm ngay.
- **Dọn máy sau khi push:** tắt hai máy chủ thử (cổng 4010, 3010), xóa `frontend/.next/dev` (2,8 GB, tự dựng lại) và nháp của phiên — ổ D từ 2,5 GB lên 5,2 GB trống.

## 30. Nút Lịch sử dời sang cạnh hai chế độ bán + câu hỏi "shop nhiều cửa hàng" (03/12/2026 chiều, anh Trung xem prod: "chuyển phần lịch sử sang bên vị trí anh khoanh để nhìn cho dễ. Tất nhiên là tách bạch với hai khối bán nhanh và lưới" · "Với shop nào có nhiều cửa hàng thì sao? Làm sao để phân biệt đơn ra từ cửa hàng nào? Và có lẽ tương lai cũng phải xây một tab báo cáo riêng cho cửa hàng")

### 30.1 Nút Lịch sử — commit `52f5d62e`, push 03/12 (cùng việc gỡ dòng "Người bán" ở 30.4)

- `components/pos/pos-screen.tsx`: nút "Lịch sử" rời cụm nút bên phải, đứng ngay sau khối "Lưới ảnh | Bán nhanh", cách một vạch dọc (không nằm chung khối bo — hai nút kia đổi cách bày màn này, Lịch sử rời sang màn khác). Chữ "Lịch sử" nay LUÔN hiện (trước chỉ hiện từ màn 1280 trở lên). Không đổi đường dẫn, không đổi quyền.
- Đã soi local (shop thử `dev-seed-pos`): 1024 / 1280 / 1366 / 1440 / 1700 / 1920 thanh công cụ vẫn một hàng 57 px, không tràn ngang; giao diện tối + chế độ Bán nhanh ổn; bấm nút sang đúng `/pos/sales`. Cỡ 375: 4 hàng như trước. **Đổi duy nhất:** bề ngang 768 → ~795 px (máy tính bảng dựng dọc) cụm nút biểu tượng bên phải rớt xuống hàng hai (cao thêm 48 px) — chấp nhận, quầy dùng máy tính / máy tính bảng nằm ngang.
- Trước khi commit: `tsc` + ESLint thư mục `components/pos` sạch, 73 test thuần của web đạt, `next build` chạy qua trên máy.

### 30.2 Shop nhiều cửa hàng — HIỆN TRẠNG (đã đọc mã, chưa làm gì)

- Mỗi chủ shop chỉ có MỘT gian quầy: chỉ mục duy nhất một phần `Channel_userId_pos_key (userId) WHERE isPos` (migration `20261203090000_pos_sales`), `services/pos-channel.ts`.
- `pos_settings` mỗi shop một dòng → một tên / địa chỉ / số điện thoại in đầu phiếu, một tài khoản nhận chuyển khoản.
- Hóa đơn (`pos_sales`) không có cột cửa hàng; chỉ có người bán (`cashierId`, `cashierName`). Ca bán hàng theo NGƯỜI, không theo quầy. Màn Lịch sử: chủ shop thấy "Cả quầy", có cột Người bán.
- Tồn: một Tổng kho; quầy trừ theo luật ưu tiên vị trí chung (`applyStockDelta`), không chọn "cửa hàng này lấy hàng ở vị trí nào".
- ⇒ Hôm nay shop 2 cửa hàng chỉ phân biệt được bằng NGƯỜI BÁN (mỗi cửa hàng một tài khoản nhân viên), không có số theo cửa hàng, và tồn hai nơi cộng chung một số.

### 30.3 Hướng em đề xuất — CHỜ ANH CHỐT, chưa viết dòng mã nào

1. **Mỗi cửa hàng = một gian quầy riêng** (thêm gian `isPos` thứ hai, thứ ba…), KHÔNG thêm một bảng "chi nhánh" mới. Lý do: `pos_sales` / `pos_payments` / `pos_returns` đã mang sẵn `channelId`; Lãi/Lỗ, Báo cáo dòng tiền, bộ lọc gian ở Đơn hàng, phạm vi gian của nhân viên đều đã chia theo gian → hóa đơn tự phân biệt cửa hàng ở mọi màn sẵn có, không phải sửa công thức tài chính.
2. Việc phải làm khi đó: bỏ ràng buộc một-gian-quầy · màn bán có chỗ chọn cửa hàng, máy nhớ lựa chọn (thu ngân chỉ thấy cửa hàng được phân) · `pos_settings` theo từng cửa hàng (đầu phiếu + tài khoản nhận tiền riêng) · ca bán hàng gắn cửa hàng · cột + bộ lọc "Cửa hàng" ở Lịch sử / Tổng kết ngày · gian quầy vẫn không ngắt / xóa được.
3. **Phần khó thật là TỒN, không phải hóa đơn:** hai cửa hàng là hai chỗ để hàng. Cần anh chốt: (a) mỗi cửa hàng gắn một vị trí trong Tổng kho, bán ở đâu trừ ở đó, thẻ hàng hiện "Còn" của riêng cửa hàng — hay (b) vẫn chung một số tồn. Và hàng nằm ở cửa hàng có được đem bán trên sàn không (số đẩy lên sàn). Đây chính là mục "chọn vị trí bán" của lát 5.
4. **Tab Báo cáo** (đề xuất: tab thứ ba ở `/pos/sales`, cạnh Hóa đơn · Ca bán hàng): doanh thu + lãi gộp theo ngày, theo cửa hàng, theo người bán; sản phẩm bán chạy; tỉ lệ trả hàng; phần còn nợ. Đọc bằng SQL gom (mục 6 điểm 9), không cộng trong RAM. Phần "sản phẩm bán chạy / doanh thu theo ngày / theo người bán" làm được NGAY với một cửa hàng — không phải đợi nhiều cửa hàng.
5. Thứ tự em đề xuất: tab Báo cáo (một cửa hàng) trước → nhiều cửa hàng sau, khi có shop thật xin; xếp vào bảng thứ tự lát 5.

### 30.4 Anh trả lời cùng buổi 03/12 — gỡ dòng "Người bán" + "kho của cửa hàng = vị trí"

- **Dòng "Người bán: …" trên thanh công cụ `/pos` — ĐÃ GỠ (commit `52f5d62e`).** Anh hỏi: "Cái này là gì? Có cần thiết không?". Nó là tên tài khoản đang đăng nhập (`/api/pos/context` trả `cashierName = fullName`) — trùng đúng tên ở góc phải đầu trang, lại bị cắt "…". Tên người bán vẫn ghi vào hóa đơn, Lịch sử và phiếu in như cũ. Soi local 1440: thanh công cụ một hàng, không tràn.
- **Tồn của cửa hàng:** anh: "Anh nghĩ là phần kho của cửa hàng nó khác gì là vị trí đâu?" → chốt hướng (a) của mục 30.3: **cửa hàng = một vị trí trong Tổng kho**, không dựng kho riêng. Em đã đọc `services/stock-ledger.ts` + `routes/stock-locations.ts`, sổ kho có sẵn đủ móng:
  - tồn theo từng vị trí (`product_stock_levels`), bút toán nhận `locationId` chỉ định → trừ đúng vị trí đó;
  - không chỉ định thì trừ theo thứ tự ưu tiên (`sortOrder`), hoàn về đúng vị trí đã trừ;
  - chuyển hàng giữa hai vị trí (`POST /api/stock-locations/transfer`).
- **Còn thiếu ở phía quầy (chưa làm):** `deductStockTx` chưa có tham số vị trí (đơn quầy đang trừ theo thứ tự ưu tiên chung) · cài đặt "quầy này bán ở vị trí nào" · thẻ hàng hiện "Còn" của riêng vị trí đó (hiện là tồn bán chung).
- **Câu "hàng ở cửa hàng có bán trên sàn không" em RÚT, không cần anh chốt:** theo luật sẵn có, vị trí bán được thì cộng vào số đẩy lên sàn, đơn sàn lấy theo thứ tự ưu tiên → xếp vị trí cửa hàng cuối danh sách là kho chính đi trước. Khe còn lại: kho chính hết thì đơn sàn sẽ trừ vào hàng của cửa hàng; hôm nay chưa có cách "vị trí này chỉ bán tại quầy" (ô "không bán" thì quầy cũng không bán được). Chỉ làm khi có shop xin.

### 30.5 Anh chốt 03/12 chiều: tách hóa đơn theo cửa hàng → LÁT 5, và lúc đó phải rà lại có thật sự cần tách không

Anh Trung: "Em xếp phần tách hóa đơn cửa hàng vào lát 5. lúc đó sẽ phải rà soát nghiên cứu lại xem có thực sự cần thiết tách không."

- Đề xuất "mỗi cửa hàng = một gian quầy riêng" ở 30.3 CHƯA được duyệt — chỉ là một phương án đưa vào lát 5. Không viết mã, không đổi chỉ mục `Channel_userId_pos_key` trước lúc đó.
- Việc đầu tiên của mục này trong lát 5 là NGHIÊN CỨU LẠI nhu cầu, không phải thiết kế: bao nhiêu shop thật đang bán ở hơn một cửa hàng (đo prod), họ đang phân biệt bằng gì (người bán / vị trí kho), và cột Người bán + vị trí Tổng kho (30.4) đã đủ trả lời "cửa hàng nào bán tốt" chưa. Đủ thì KHÔNG tách.
- Tab Báo cáo (30.3 điểm 4) đi cùng mục này trong bảng thứ tự lát 5; anh chưa nói gì riêng về nó.

## 31. Đưa Bán tại quầy lên app mobile — PHƯƠNG ÁN, chưa viết dòng mã nào (03/12/2026 chiều)

> Anh Trung: "cần em nghiên cứu phương án đưa phần Bán tại quầy lên app mobile. 1. Theo em thì nên để vào phần nào? Anh nghĩ đặt ngay bên dưới mục Giá vốn ở tab Tổng quan · 2. Cần phải làm trang như thế nào cho hợp lý vì sau này còn phải phân quyền cho nhân viên".
> Đây là mục "quầy trên app" của lát 5 (mục 20, 28.4). Mọi điều dưới đây là ĐỌC MÃ + đề xuất của em; chưa có gì được anh chốt.

### 31.1 Hiện trạng (em tự mở tệp 03/12)

- **Máy chủ đã đủ cho app:** `routes/pos.ts` (context, tìm hàng, phân loại, tra mã quét, lập hóa đơn có khóa chống trùng `clientSaleId`, lịch sử, tổng kết, hủy, trả hàng, khách + thu nợ) và `routes/pos-shifts.ts` — cổng `/api/pos` chỉ cần lá `warehouse.pos`. Service viết sẵn để "web gọi hôm nay, app gọi sau" (mục 19).
- **Luật chủ shop / nhân viên đang nằm ở máy chủ, suy từ VAI:** nhân viên chỉ thấy hóa đơn + ca của mình, chỉ hủy hóa đơn của mình trong ngày; bật quầy, tài khoản nhận tiền, đầu phiếu là việc của chủ shop. `GET /context` trả `isOwner`.
- **App:** `accessOf` (`hubsell-mobile/src/lib/permissions.ts`) không biết khóa `warehouse.pos` → tài khoản preset "Thu ngân" mở app ra màn "chưa có quyền". Tab Kho có hai tab con Tồn kho · Đơn hoàn. Tổng quan có khối "Thiết lập" ở CUỐI trang, lưới hai cột: Gian hàng | Giá vốn / Chi phí vận hành | (ô trống giữ chỗ) — ô trống này nằm đúng "ngay bên dưới Giá vốn".
- **Thư viện sẵn có, không phải thêm gói native:** quét mã bằng camera (đang dùng cho đóng gói), `expo-print` + `expo-sharing` (đang dùng in phiếu vận đơn qua hộp in của máy), `expo-file-system` / `expo-secure-store` để giữ giỏ. → bản đầu đi được bằng OTA.
- **Nhãn chưa dọn trên app:** gian quầy còn hiện "Offline" (`labels.ts`), nhật ký kho chưa có nhãn cho nguồn quầy.
- **Quyền tiền tố:** máy chủ coi `warehouse.pos` là LÁ (so đúng chữ). Muốn tách lá con sau này phải đổi cây quyền hai phía + chuyển quyền của nhân viên đang giữ lá cũ.

### 31.2 Câu 1 — đặt ở đâu

**Em đề xuất: cửa chính ở tab Kho (tab con thứ ba "Bán tại quầy"), ô ở Tổng quan dưới Giá vốn là LỐI TẮT cùng đích.**

Ô ở Tổng quan hợp lý cho chủ shop (lấp đúng ô đang trống, đúng lời anh 12/11 "về sau còn thêm các mục khác bên cạnh"), nhưng không nên là cửa duy nhất:

1. Thu ngân không có Tổng quan (cần quyền `dashboard`, và Tổng quan hiện doanh thu — "doanh thu lộ trên màn nhân viên" là phàn nàn nặng ở đối thủ, mục 12). Chỉ có cửa ở Tổng quan thì đúng người cần bán nhất lại không vào được.
2. Khối đó tên "Thiết lập" và nằm cuối trang; bán hàng là việc làm hàng chục lần một ngày.
3. Web đặt "Bán tại quầy" trong nhóm Quản lý Kho, lá quyền nằm dưới `warehouse` — app cùng cây thì hộp tick quyền trên web và thứ nhân viên thấy trên app khớp nhau.

Hệ quả: `accessOf` thêm `pos`, `warehouse = stock || returns || pos`; thu ngân mở app vào thẳng Kho › Bán tại quầy. Không thêm tab thứ sáu ở thanh dưới (màn 320 px đã chật với 5 tab).

### 31.3 Câu 2 — cấu trúc trang để phân quyền về sau

**a) Tab con là "sảnh", màn bán là màn riêng toàn màn hình** — cùng nết với nút "Mở camera quét đơn hoàn" → `/scan-returns`. Màn bán cần hết chiều cao (giỏ + thanh thanh toán) và không được có thanh tab để bấm nhầm là mất mạch (mục 12: "mất giỏ khi bấm sang màn khác").

| Màn | Đường | Nội dung | Cổng |
|---|---|---|---|
| Sảnh | Kho › Bán tại quầy | nút lớn "Bán hàng" · hóa đơn đang chờ · hôm nay (số hóa đơn, tiền) · lối vào Lịch sử, Ca bán hàng · Cài đặt quầy | `warehouse.pos`; từng khối theo "việc được làm" |
| Bán | `/pos` | Chọn hàng (tìm / quét camera / lưới) ↔ Hóa đơn → hộp Thanh toán (tiền mặt · chuyển khoản QR · ghi nợ) → Xong (gửi / in phiếu, hóa đơn mới) | bán |
| Lịch sử | `/pos-sales` | danh sách, chi tiết, gửi lại phiếu, hủy, trả hàng | xem của mình / của mọi người; hủy; trả |
| Ca | `/pos-shift` | mở ca, kết ca + đếm két | ca |
| Cài đặt quầy | trong sảnh | tài khoản nhận tiền, đầu phiếu | chủ shop |

**b) Quyền: app vẽ theo danh sách "việc được làm" do MÁY CHỦ trả, không tự suy từ vai.** Mở rộng `GET /api/pos/context` trả thêm một khối, ví dụ `can: { sell, editPrice, cancelOwnToday, cancelAny, refund, viewAllSales, viewSummary, shift, collectDebt, settings }`. Hôm nay máy chủ tính khối này từ đúng luật đang chạy (chủ shop / nhân viên). Sau này anh tách lá quyền con thì chỉ đổi cách máy chủ tính + hộp tick quyền trên web; **app không phải build lại hay chờ duyệt kho**. Mỗi khối trên sảnh và mỗi nút trong màn gắn đúng một việc, ẩn một việc không làm xô lệch phần còn lại. Máy chủ vẫn là nơi chặn thật (app chỉ là phần nhìn thấy).

**c) Cây tệp** (theo luật đặt tệp): `hubsell-mobile/src/lib/pos-*.ts` luật thuần + test (tính giỏ, chép từ `frontend/src/lib/pos-cart.ts` theo quy ước chép tay giữa các gói), `api/pos.ts`, `components/pos/` nhóm mới, `screens/Pos*.tsx`, route mỏng ở `app/`.

**d) Lá quyền con — nên chốt danh sách SỚM** (trước khi nhiều shop cấp lá `warehouse.pos`, vì tách sau phải chuyển quyền của nhân viên đang giữ lá cũ). Gợi ý: bán · sửa giá dòng · hủy hóa đơn · trả hàng · xem hóa đơn của người khác · xem tổng kết ngày · ca · thu nợ. Chưa làm, chưa có lời anh.

### 31.4 Giới hạn anh cần biết trước khi quyết làm

- **In phiếu:** app chỉ in qua hộp in của máy (AirPrint / dịch vụ in Android) hoặc gửi ảnh phiếu (Zalo…). Không in thẳng máy in nhiệt Bluetooth (anh đã chốt không làm, 19/11). Quầy cần phiếu giấy liên tục vẫn hợp máy tính hơn; điện thoại hợp bán lưu động, hội chợ, chủ shop bán khi rời bàn.
- **Mất mạng:** đã chốt không làm. Điện thoại hay rớt 4G hơn máy quầy → giỏ lưu trên máy sau mỗi thay đổi; bấm thanh toán lại không ra hóa đơn đúp (khóa `clientSaleId` có sẵn).
- **Thời điểm (em phản biện):** quầy web mới lên prod sáng 03/12, chưa có shop thật nào dùng; mục 20 xếp "quầy trên app" vào nhóm "khi có khách xin" và có bước "dừng đo 2–3 tuần". Nếu làm ngay thì bản đầu nên hẹp: bán + thanh toán + gửi phiếu + lịch sử / hủy hóa đơn của mình; trả hàng, ca, thu nợ, cài đặt quầy để lát sau.
- **Việc dọn đi kèm lát đầu:** nhãn "Offline" → "Cửa hàng" trên app; tài khoản chỉ có quyền quầy hết bị màn "chưa có quyền".

### 31.5 Chờ anh chốt

1. Cửa chính ở tab Kho + ô lối tắt ở Tổng quan (đề xuất của em), hay chỉ ô ở Tổng quan như anh nêu.
2. Phạm vi bản đầu (hẹp như 31.4) và làm trước hay sau lát 4.
3. Danh sách lá quyền con ở 31.3 d.

### 31.6 Anh hỏi tiếp 03/12 — in phiếu, quét mã vạch, có cần khảo sát không

> Anh: "phần in phiếu này hơi lấn cấn… mình không có phương thức kết nối máy in wifi thì trên app có ý nghĩa gì? Vẫn mất 1 máy tính để in đơn thì dùng web còn hơn" · "khách cầm sản phẩm ra thì mình lấy điện thoại quét luôn mã vạch để trên app tính tiền luôn thì làm thế nào?" · "Có cần khảo sát các bên làm phần này thế nào không?"

**In phiếu — anh nói đúng, đây là điểm quyết định có nên làm quầy trên app hay không.**

- Chỉ có hộp in của máy (`expo-print`: AirPrint / dịch vụ in Android) thì quầy cố định in phiếu cho từng khách vẫn phải dùng máy tính → dùng web hơn. App khi đó chỉ có nghĩa với shop KHÔNG in phiếu giấy (gửi ảnh phiếu, bán lưu động).
- Muốn app thành quầy thật (điện thoại + máy in, không cần máy tính) thì phải in thẳng ra máy in phiếu nhiệt K80 / K58. Đã có kết luận kỹ thuật từ đợt in vận đơn 19/11 (`docs/MOBILE-CHUAN-BI-HANG-IN-PHIEU.md` mục 1.2), vẫn đúng ở đây:
  - **Wi-Fi / LAN cổng 9100:** chạy như nhau trên iPhone và Android, không dính MFi; cần thêm module native (→ phải build kho, không đi OTA được) + quyền Local Network trên iPhone + màn khai máy in.
  - **Bluetooth:** iPhone chỉ cho Bluetooth Classic với máy có chứng nhận MFi; máy rẻ ở VN là loại nào thì nguồn mâu thuẫn — phải thử máy thật.
- **Khác vận đơn ở một điểm có lợi:** phiếu thanh toán là nội dung của MÌNH (không phải tệp PDF của sàn), nên máy chủ dựng thẳng ảnh phiếu đúng khổ, không phải chuyển PDF → ảnh. Chữ có dấu in bằng ảnh, không lệ thuộc bảng mã của máy in. [Suy luận của em, chưa thử máy thật.]
- **Điều kiện trước khi viết mã:** phải có một máy in phiếu Wi-Fi / LAN thật để thử (hiện chưa có) — đúng kết luận 19/11 "phải mượn máy thật thử trước khi code".
- **Em đề xuất:** chỉ làm quầy trên app nếu in thẳng qua Wi-Fi / LAN nằm trong kế hoạch; thử in trên máy thật TRƯỚC, in được rồi mới dựng màn bán. Không có in thẳng thì hoãn cả mảng này.

**Quét mã vạch — làm được ngay bằng những thứ đã có (đã đọc mã):**

- Mỗi sản phẩm Tổng kho có một mã vạch 13 số tự sinh, sửa tay được thành mã nhà sản xuất in sẵn trên bao bì; không trùng trong một shop. Web có trang in tem mã vạch (`/print/product-labels`) cho hàng chưa có mã.
- Máy chủ có `GET /api/pos/products/lookup?code=` khớp đúng mã vạch hoặc mã SKU (~1 ms / lần trên shop 44 nghìn SKU).
- App đã quét được EAN-13 bằng camera (đang dùng ở màn quét đóng gói).
- Luồng đề xuất: màn bán có dải camera luôn bật ở phần trên, giỏ ở dưới → đưa mã vào khung → kêu bíp + rung, dòng hàng vào giỏ (quét lại cùng mã = +1) → Thanh toán. Ca phải xử lý: mã không có trong kho (báo đỏ + mời tìm tay) · món đang tắt bán · một mã khớp nhiều món (hỏi chọn) · hết tồn (cảnh báo + "Vẫn bán") · chống bắn lặp một mã trong ~1 giây (dùng lại luật của màn quét đóng gói).
- Điều kiện ở phía shop: hàng phải CÓ mã vạch — nhập mã nhà sản xuất vào sản phẩm, hoặc in tem Hubsell dán lên hàng. Shop chưa làm bước này thì quét không ra gì; lỗi này sẽ bị đổ cho app.

**Khảo sát — có, nhưng HẸP (không khảo sát lại quầy):** hai lần khảo sát trước nhìn quầy trên WEB; đợt 19/11 nhìn app in VẬN ĐƠN (ShipXanh / BigSeller thực tế in qua app của hãng máy in). Chưa ai nhìn ba câu này: (1) app KiotViet / Sapo / MISA eShop / Loyverse nối máy in phiếu bằng gì — Wi-Fi/LAN, Bluetooth, khác nhau thế nào giữa iPhone và Android, dòng máy nào; (2) quét bằng camera điện thoại để bán — quét liên tục hay từng lần, khung quét nằm đâu; (3) người dùng chê gì về in trong app (dùng lại bộ đánh giá App Store ở mục 12). Kết quả quyết định: có làm in thẳng không, và nối kiểu nào trước. ✅ Anh gật 03/12 ("Khảo sát đi") — kết quả ở mục 31.7.

### 31.7 Kết quả khảo sát hẹp — in phiếu từ app + quét camera (03/12/2026 chiều)

> Anh: "Khảo sát đi". Chỉ đọc tài liệu công khai, KHÔNG cài app đối thủ, không viết mã.
> Mức chắc: **[NV]** em (qua công cụ đọc trang) đọc nguyên văn trang chính thức · **[TT]** chỉ có bản tóm tắt do công cụ rút từ trang, chưa thấy nguyên văn · **[B3]** nguồn bên thứ ba · **[KTĐ]** không tìm được · **[SL]** suy luận của em.

**a) Nối máy in phiếu từ app điện thoại**

| Bên | Wi-Fi / LAN theo IP | Bluetooth | Dòng máy nêu tên | Điều kiện / giới hạn họ tự ghi |
|---|---|---|---|---|
| KiotViet (bán lẻ) | Có [NV]: Nhiều hơn → Ứng dụng & thiết bị → Cài đặt máy in hóa đơn → Thêm mới → chọn dòng máy → **"Quét IP"** tự dò | Trang bán lẻ không nêu. Trang app FnB [TT]: phần Android có "Scan ip" + "Dò tìm bluetooth", phần iOS chỉ có nhập IP + tên máy | KV804 (chọn BP-T3), ZY307, khổ K80 [NV] | Máy in phải đặt **IP cố định**, cùng dải mạng với điện thoại [NV] |
| Sapo (app Sapo 6870) | Có [NV]: Cài đặt → In hóa đơn → Máy in → Kết nối; nhập khổ giấy, tên, **IP gõ tay** (lấy IP bằng cách giữ nút FEED lúc bật nguồn để máy in trang tự kiểm) | Có trang hướng dẫn [NV]: In Bluetooth → Dò tìm thiết bị; mỗi lần chỉ nối một máy; hỏi quyền "thiết bị ở gần". Trang KHÔNG nói iPhone hay Android (quyền này là tên quyền của Android [SL]) | "Sapo Printer, Xprinter" [NV]; máy khác: "kiểm tra với nhà cung cấp trước khi sử dụng" | Cùng một mạng Wi-Fi/LAN là **bắt buộc**; đổi modem thì IP máy in đổi, phải khai lại [NV] |
| Sapo Phục vụ (FnB) | Có [NV]: có nút **"Tìm IP máy in"**; cổng "nhập 9100 hoặc bỏ trống"; khổ K80 / K58 | — | — | iPhone phải bật quyền "Mạng cục bộ"; khác dải mạng là không in [NV] |
| Loyverse | Có [NV]: gõ IP, chọn dòng máy hoặc "Other model" + khổ giấy, nút In thử; cổng 9100 | iPhone: Bluetooth / USB **chỉ với các máy trong danh sách khuyến nghị** (Star, Epson TM-P20…) [NV]; máy khác trên iPhone chỉ đi Ethernet [NV] | Android: Star, Epson, Xprinter XP-Q200 / Q800, Gprinter…; iOS: gần như chỉ Star + Epson [NV] | "not every printer may work"; điện thoại và máy in phải cùng 3 nhóm số đầu của IP [NV] |
| MISA eShop | [KTĐ] hướng dẫn chính thức cho app | [KTĐ] | — | Bài 28/05/2026 trên trang MISA eShop (bài kiến thức chung, không phải hướng dẫn app) ghi: iPhone không in thẳng ra máy in nhiệt qua AirPrint; ghép đôi Bluetooth xong chưa chắc app đã thấy máy in [NV] |

- Bằng chứng phụ [B3]: trên App Store có app tiện ích "GPTV - Bluetooth IP App" — nhận lệnh in mạng rồi chuyển sang máy in Bluetooth; mô tả ghi một số app iOS "chỉ in được trên máy in mạng", kể tên Giao hàng tiết kiệm, Sapo, Loyverse. Tức trên iPhone, đường in mà các app bán hàng làm chắc tay là **mạng**, tới mức có người viết app cầu nối cho máy Bluetooth.
- **Rút ra:** cả bốn bên ĐỀU cho in thẳng từ app — đây là mức sàn của ngành, không phải tính năng thêm. Mẫu số chung và là đường duy nhất chạy như nhau trên iPhone + Android: **Wi-Fi / LAN theo IP, cổng 9100, khổ K80**. Bluetooth: Android rộng, iPhone chỉ máy đắt tiền trong danh sách — khớp kết luận kỹ thuật 19/11, không có gì bác lại.
- Không trang nào nói họ in bằng ảnh hay bằng chữ, cũng không nói gì về chữ có dấu → vẫn là điểm phải thử máy thật.

**b) Quét mã vạch bằng camera để bán**

- **Loyverse [NV]:** bật một lần ở Cài đặt; ở màn bán bấm biểu tượng camera; **màn quét GIỮ MỞ** — quét tiếp món sau, vẫn sửa món / thêm khách / lưu phiếu ngay trong lúc quét; món quét xong hiện trong phiếu. Đọc được UPC-A, UPC-E, EAN-13, EAN-8, Code 39 / 93 / 128, QR. Máy quét rời (Bluetooth / cáp) chạy ở chế độ bàn phím; quét lại cùng mã thì số lượng +1. Không ghi gì về ca mã không có trong danh mục.
- **Sapo:** trang giới thiệu app có nêu quét mã vạch bằng camera để tạo đơn [TT]; quét liên tục hay từng lần: [KTĐ]. Trang cập nhật 29/04/2025 [NV] cho thấy thứ họ đang đầu tư cho quầy trên app: **tự in hóa đơn sau khi tạo đơn** (iOS), **mã QR thanh toán in trên hóa đơn + tự cập nhật đã trả** (iOS), lưới chọn hàng có ảnh + mã vạch. Trang 01/07/2025 [NV]: phát hành hóa đơn điện tử ngay khi tạo đơn quầy, in công nợ khách từ điện thoại.
- **KiotViet:** có quét camera [B3]; hướng dẫn chính thức từng bước: [KTĐ]. Mô tả App Store của họ nhấn "quản lý bán hàng ở bất kì đâu", không nêu quét hay in [NV].
- **Rút ra:** luồng đề xuất ở 31.6 (khung quét giữ mở, quét liên tục, quét lại = +1) trùng cách Loyverse làm — giữ nguyên. Hai thứ nên có ngay từ bản đầu vì chính người dùng đối thủ chê thiếu (mục c): **tiếng bíp khi quét trúng** và **nút quét đủ to**.

**c) Người dùng chê gì — MẪU RẤT MỎNG, không đủ để nói tần suất**

- Nguồn đánh giá công khai dạng RSS của App Store nay trả về rỗng cho mọi app (em thử cả app nước ngoài) → chỉ đọc được **10 đánh giá đang hiện trên trang** của mỗi app, không lọc theo từ khóa được. Google Play không đọc được. Bộ đánh giá ở mục 12 không còn lưu trong repo.
- KiotViet (2 / 10 đánh giá nhắc tới): in bill lâu; **quét mã vạch không có tiếng, nút mã vạch quá nhỏ** (05/05/2025); cài đặt kết nối máy in và mẫu in không đồng bộ.
- Sapo (1 / 10): máy in "lúc có in, lúc không"; không in lại được tem.
- Sapo 6870, MISA eShop: 0 / 10 nhắc tới in hay quét. Loyverse (Mỹ): không có lời chê nào về nối máy in trong 10 đánh giá hiện ra.
- Khớp với trang xử lý lỗi của chính Sapo và Loyverse: nguyên nhân họ tự liệt kê đều là **mạng** — chưa khai máy in, sai IP, điện thoại và máy in khác mạng / khác dải, sai cổng, máy không tương thích.

**d) Khuyến nghị của em (anh chưa chốt)**

1. **Có làm in thẳng** nếu làm quầy trên app — không có thì app quầy đứng dưới mức sàn của cả bốn bên, đúng điều anh lấn cấn.
2. **Nối kiểu nào trước: Wi-Fi / LAN theo IP, cổng 9100, khổ K80** — một đường cho cả iPhone lẫn Android. Bluetooth KHÔNG làm ở bản đầu; nếu sau này làm thì chỉ Android. Bluetooth cho iPhone: không làm.
3. **Màn khai máy in bản đầu:** tên · IP gõ tay · khổ giấy · nút "In thử"; lỗi phải nói đúng nguyên nhân (khác mạng Wi-Fi / sai IP / chưa cấp quyền Mạng cục bộ trên iPhone). Tự dò IP là lớp sau — KiotViet và Sapo Phục vụ đều đã có, tức gõ IP tay là chỗ người dùng hay vấp [SL].
4. **Phải có máy thật trước khi viết mã:** một máy in nhiệt K80 có cổng LAN. Xprinter là dòng được cả Sapo lẫn Loyverse nêu tên; em chưa tra giá, chưa chọn model. Việc đầu tiên là bản thử chỉ có một nút "In thử" để trả lời ba câu: iPhone + Android có in được không · chữ có dấu ra đúng không (in bằng ảnh) · tốc độ. In được mới dựng màn bán.
5. **Hệ quả lịch:** in thẳng cần gói native → phải đi BẢN BUILD KHO, không OTA. Bản kho kế tiếp (đơn hoàn + hiển thị mua gói Apple) chưa build; in thẳng không có máy thử thì KHÔNG nên nhét vào bản đó.
6. **Quét:** giữ luồng 31.6 + tiếng bíp + nút quét to. Máy quét rời kiểu bàn phím: để sau.

**Chưa kiểm / chưa làm:** chưa tự tay dùng app đối thủ (mọi thứ ở trên là đọc tài liệu) · MISA eShop gần như trắng · phần KiotViet FnB + máy POS Android chỉ có bản tóm tắt · chưa rà gói native nào hợp Expo 57 để mở cổng 9100 (phải đọc tài liệu đúng phiên bản trước khi viết mã) · chưa biết khách Hubsell đang dùng máy in phiếu loại gì (quầy web mới lên prod sáng 03/12, chưa có shop thật dùng).

### 31.8 Chưa có máy in K80 — chia lát thế nào (lời khuyên của em 03/12; anh DUYỆT LÁT A → mục 32; lát B: anh nói lên đơn trên web "chưa ok lắm" → em đổi lời khuyên ở mục 32.6)

> Anh: "Hiện tại thì anh chưa có máy in K80 nào để thử. Nhưng nếu chia ra để làm thì anh cần một lời khuyên từ em."

Nguyên tắc chia: tách phần KHÔNG phụ thuộc máy in (đi OTA, có giá trị riêng) khỏi phần phụ thuộc máy in (gói native, build kho). Không viết dòng mã in thẳng nào khi chưa có máy thử.

| Lát | Nội dung | Cần máy in | Đường phát hành | Giá trị nếu các lát sau không bao giờ làm |
|---|---|---|---|---|
| **A — Móng + xem quầy** | `accessOf` biết quyền quầy · khối "việc được làm" từ máy chủ (`GET /api/pos/context`) · tab con "Bán tại quầy" ở Kho: Tổng kết hôm nay, danh sách + chi tiết hóa đơn, gửi ảnh phiếu | Không | OTA | Chủ shop xem quầy bán được gì khi không đứng ở cửa hàng; tài khoản "Thu ngân" hết bị đẩy ra màn "chưa có quyền" |
| **B — Bán bằng quét camera, chưa in thẳng** | Màn bán toàn màn hình: quét liên tục + bíp, giỏ, thanh toán tiền mặt / chuyển khoản / nợ, gửi ảnh phiếu | Không | OTA | Shop không in giấy, bán lưu động, hội chợ. Màn này dùng lại nguyên khi có in thẳng (in chỉ là một nút ở cuối) |
| **C — Thử in** | Bản thử một nút "In thử" trên iPhone + Android | **Có** | Bản dev, không phát hành | Trả lời dứt khoát có làm D hay không |
| **D — In thẳng** | Màn khai máy in + in phiếu sau thanh toán | Có | **Build kho** | — |
| E — Phần còn lại | Ca, trả hàng, thu nợ, lá quyền con | Không | OTA | Xếp sau, theo nhu cầu thật |

**Em khuyên:**

1. **Làm lát A trước, sau lát 4 (hóa đơn điện tử).** Nhỏ, không rủi ro, không lệ thuộc máy in, có ích ngay cả khi mọi lát sau bị hoãn. KiotViet cũng định vị app điện thoại là "quản lý bán hàng ở bất kì đâu" chứ không phải máy tính tiền (mục 31.7 b).
2. **Lát B chưa làm ngay — chờ hai tín hiệu:** (a) có shop thật dùng quầy web (quầy mới lên prod sáng 03/12, chưa có ai dùng; lát A cho mình nhìn thấy điều này), (b) kết quả lát C. B là phần tốn công nhất; làm khi chưa biết có ai cần thì dễ thành mã chết.
3. **Mua một máy in K80 cổng LAN, không gắn với quyết định làm app.** Quầy WEB đang chạy prod mà phiếu K80 chưa từng in trên máy thật (mục 20, 26, 27, 29 đều ghi "chưa: máy in nhiệt thật" — lề, cắt giấy, phông chưa biết); máy quét thật và VietQR cũng chưa thử. Máy đó trả nợ kiểm thử cho web trước, rồi mới tới lát C. Giá em CHƯA tra.
4. **Không làm:** viết sẵn mã in thẳng "để đó" khi chưa có máy; in thẳng qua Bluetooth; nhét lát D vào bản build kho kế tiếp.

Cách chia này giữ mọi cửa mở: nếu lát C hỏng hoặc không shop nào dùng quầy, mình dừng ở A mà không mất gì.

**Nguồn đã đọc:** kiotviet.vn/huong-dan-su-dung-kiotviet/retail-thiet-bi-phan-cung/may-in-hoa-don/ · kiotviet.vn/cai-dat-may-in-fnb-man-mobile/ · kiotviet.vn/…/may-pos-android/ + may-pos-android-new/ · help.sapo.vn/ket-noi-may-in-wifi-lan-tren-ung-dung-sapo-6870 · help.sapo.vn/ket-noi-may-in-bluetooth-tren-ung-dung-sapo-6870 · help.sapo.vn/tong-quan-ve-cach-cai-dat-may-in-hoa-don · help.sapo.vn/xu-ly-loi-khong-in-duoc-qua-app-sapo · help.sapo.vn/giai-phap-tim-kiem-ip-tu-dong-trai-nghiem-ket-noi-may-in · sapo.vn/cap-nhat-tinh-nang/ban-hang-tai-quay-muot-ma-voi-4-tinh-nang-moi-tren-app-sapo · sapo.vn/cap-nhat-tinh-nang/toi-uu-trai-nghiem-ban-tai-quay-voi-bo-tinh-nang-nang-cap · help.loyverse.com/help/supported-printers · /how-set-other-printers-iOS · /how-ethernet-printer · /bluetooth-receipt-printer · /troubleshooting-when-setting · /barcodes-scanning-built-device · /how-sell-items-using-barcode · misaeshop.vn/?p=42013 · apps.apple.com (trang app + trang đánh giá KiotViet id1146695068, Sapo id979090133, Sapo 6870 id6747013574, MISA eShop id6740070373, Loyverse id1070865387, GPTV id1564783774). Không đọc được: sapogo.com (lỗi chứng chỉ), Google Play (trang rỗng).


---

## 32. Lát A — quầy trên app: móng quyền + xem hóa đơn + gửi / in phiếu (03/12/2026 chiều, anh Trung: "Duyệt lát A") — ĐÃ COMMIT `2b02466c` 03/12 (anh: "Commit lát A xong thì nghỉ ngơi, đợi anh yêu cầu thì làm lát B1"), ĐÃ PUSH 03/12 tối cùng B1 + B2 (mục 34.6), chưa OTA

Phạm vi đúng dòng A của bảng mục 31.8: **chỉ XEM**. Lên đơn, hủy, trả hàng, ca, thu nợ vẫn trên web (xem 32.7 — anh đã nói chỗ này "chưa ok lắm").

### 32.1 Đã làm gì

| Phía | Tệp | Việc |
|---|---|---|
| Máy chủ | `backend/src/lib/pos-access.ts` (mới) + test 4 ca | `posCanOf({ isOwner })` → 11 ô "việc được làm": `sell`, `editPrice`, `cancelOwnToday`, `cancelAny`, `refundOwnToday`, `refundAny`, `viewAllSales`, `viewSummary`, `shift`, `collectDebt`, `settings`. Người bán: `cancelAny` / `refundAny` / `viewAllSales` / `settings` = false. Test ghim khối này khớp ba luật đang chạy (`cashierScope`, `cancelDeniedReason`, `returnDeniedReason`) |
| Máy chủ | `backend/src/routes/pos.ts` | `GET /api/pos/context` trả thêm `can`. Không route mới, không migration, không đổi luật nào — `can` chỉ là cách NÓI RA luật đã có. Test `pos-http-db.test.ts` ca `/context` cập nhật theo |
| App — quyền | `lib/permissions.ts` + test | `AppAccess.pos` (lá `warehouse.pos`); có quầy là có tab Kho. Tài khoản mẫu "Thu ngân" (chỉ lá này) hết bị đẩy ra màn "chưa có quyền": thanh dưới còn Kho · Cấu hình, mở app vào thẳng quầy |
| App — luật thuần | `lib/pos-sales.ts`, `lib/pos-receipt.ts` + 21 test | Nhãn tình trạng, sáu số tổng kết, các dòng tiền (chép đúng phiếu web), câu chữ ca rỗng, ghép trang; HTML phiếu thanh toán (mọi chữ người dùng gõ đi qua `esc`), khổ trang PDF, tên tệp |
| App — in / gửi | `lib/print-native.ts` (tách từ `print-labels.ts`, hành vi cũ giữ nguyên), `lib/print-html.ts` | `printHtml` (hộp in của máy), `shareHtmlAsPdf` (dựng PDF → bảng chia sẻ). Không thêm gói native → đi OTA được. Tệp phiếu nằm ở bộ nhớ đệm của app, dọn sau 1 giờ |
| App — màn | `screens/PosLobbyPage.tsx`, `components/pos/{PosSummaryCard,PosSaleRow,PosSaleSheet}.tsx`, `api/pos.ts`, `types/pos.ts` | Tab con thứ ba của Kho: thẻ Tổng kết hôm nay · bộ lọc Hôm nay / Tất cả · ô tìm mã (đang tìm thì tìm mọi ngày) · danh sách 30 dòng mỗi lượt + "Xem thêm" · bấm hóa đơn ra hộp chi tiết (dòng hàng, dòng tiền, ghi chú, phiếu trả hàng, nút In phiếu / Gửi phiếu) |
| App — lối vào | `screens/KhoScreen.tsx`, `screens/OverviewPage.tsx` | Tab con "Bán tại quầy"; ô "Bán tại quầy" ở khối Thiết lập của Tổng quan, nằm ngay dưới ô Giá vốn như anh nghĩ, bấm là sang Kho › Bán tại quầy |
| App — nhãn | `lib/labels.ts` | Kênh `OFFLINE` hiện "Cửa hàng" (trước là chữ "Offline") — đơn quầy giờ lọt vào thẻ doanh thu theo kênh ở Tổng quan |

### 32.2 Quyết định thiết kế (kèm chỗ lệch so với mô tả ở 31.8)

- **"Gửi phiếu" là tệp PDF, không phải ảnh** (31.8 ghi "gửi ảnh phiếu"). Dựng ảnh cần thêm gói native → phải build kho; PDF dùng `expo-print` + `expo-sharing` app đã có. Zalo / Messenger nhận tệp PDF bình thường.
- **Phiếu gửi từ app chưa có mã QR trả nợ** (phiếu web có). App chưa có bộ vẽ QR; phiếu vẫn in số còn nợ bằng chữ.
- **Ô ở Tổng quan không gọi máy chủ** (chỉ là lối tắt, chữ "Xem hóa đơn"): không thêm một lượt gọi mỗi lần mở Tổng quan cho hàng nghìn shop không dùng quầy.
- **App vẽ theo `can`, không theo vai.** `posCanFrom(ctx)`: máy chủ cũ chưa trả `can` thì suy từ `isOwner` — OTA tới trước backend cũng không vỡ. Lát sau thêm nút (bán, hủy, trả hàng…) chỉ việc gắn vào đúng ô; tách lá quyền con sau này chỉ sửa `posCanOf`, không build lại app.
- **Web chưa đổi sang `can`** (vẫn dùng `isOwner`) — không đụng mã web đang chạy prod trong lát này.
- **Tài khoản chỉ có quầy:** không có thanh chọn tab con nên tiêu đề màn ghi "Bán tại quầy" thay cho "Kho".
- Danh sách không đếm tổng (con trỏ + "Xem thêm"); tự làm mới khi quay lại màn / mỗi phút và CHỈ khi màn đang được nhìn; lượt làm mới nền ghép trang đầu lên trước, không làm co danh sách đang đọc.
- Người bán chỉ nhận hóa đơn + tổng kết của mình — MÁY CHỦ lọc, app không lọc lại.

### 32.3 Đã kiểm (03/12 chiều, máy local)

- Test: app `pos-sales` 21, `permissions` 9, `return-bulk` 20, `return-shipping` 10 — đạt hết; máy chủ `pos-access` 4 + cả nhóm test quầy 137 — đạt. Toàn bộ bộ test máy chủ: 3.502 đạt, 6 đỏ ở 4 tệp — đúng số 6 ca đỏ có từ trước trên DB máy này (lần chạy trưa 03/12: realized-pnl-ledger / ads-rows-ledger / channel-delete / order-ledger); lần này đầu ra bị cắt nên em chỉ đọc được tên một ca (realized-pnl-ledger, thiếu chỉ mục trigram trên DB local), không ca nào thuộc quầy. `tsc` hai gói sạch. ESLint các tệp MỚI sạch; còn 2 lỗi `react-hooks/set-state-in-effect` ở `KhoScreen.tsx` và `OverviewPage.tsx` là mẫu tải dữ liệu có từ trước lát này (đã so với bản chưa sửa), em không đụng.
- Soi màn trên giả lập web, dữ liệu seed qua API thật của quầy (47 hóa đơn: 11 hôm nay — thường, giảm giá + tiền thừa, chuyển khoản, bán nợ một phần, hóa đơn 9,9 tỷ tên hàng / tên khách / ghi chú dài, 2 hủy, trả một phần, trả hết — và 36 hóa đơn các ngày trước):
  - 375 px sáng + 320 px tối: thẻ tổng kết, danh sách, hộp chi tiết, hộp "Đã hủy" kèm lý do — không tràn, không cắt số.
  - Số tổng kết khớp tính tay: doanh thu 9.903.487.000 · tiền mặt 2.244.000 · chuyển khoản 2.000.855.000 · ghi nợ 7.899.980.000 · khách trả hàng −408.000.
  - "Tất cả" → 30 dòng → "Xem thêm" → đủ 47, không trùng, nút tự ẩn. Tìm mã không phân biệt hoa thường.
  - Ca rỗng (shop chưa có hóa đơn, chưa bật quầy): số 0 + câu "Hôm nay chưa có hóa đơn nào".
  - Mất mạng (giả lập) lúc đổi bộ lọc: hộp lỗi + "Tải lại", không hiện dòng của bộ lọc cũ; có mạng lại thì tự hồi.
  - Tài khoản thu ngân chỉ lá `warehouse.pos`: vào thẳng quầy, thanh dưới còn Kho · Cấu hình, tổng kết ghi "Hóa đơn của <tên>", chỉ thấy hóa đơn của mình (3 hôm nay, 12 mọi ngày), không lộ tên người bán khác.
  - Ô ở Tổng quan nằm dưới Giá vốn, bấm sang đúng tab.
- **Hai lỗi bắt được khi soi, đã sửa:** (1) phiếu in — tên khách 80 ký tự làm nhãn "Khách hàng" dựng dọc từng chữ và tên tràn khỏi khổ giấy → dòng thông tin cho giá trị xuống dòng, khổ trang PDF tính thêm dòng cho tên khách / tên cửa hàng / địa chỉ dài (có test); (2) màn 320 px — tiêu đề "Tổng kết hôm nay" rớt hai dòng khi tên người bán dài → tiêu đề giữ một dòng, tên bị cắt "…".

### 32.4 CHƯA kiểm / giới hạn

- **Chưa chạy trên máy thật** (iPhone / Android): "Gửi phiếu" (dựng PDF + bảng chia sẻ) chỉ chạy trên máy thật — giả lập web không có; "In phiếu" trên giả lập em chặn hộp in và chỉ soi nội dung phiếu ở bề ngang 300. Chiều cao trang PDF là ước lượng: ước thiếu thì phiếu sang trang hai, ước dư thì thừa khoảng trắng cuối — phải nhìn tệp thật mới biết.
- Chưa thử cỡ chữ hệ thống lớn, chưa thử máy chủ cũ (không có `can`) bằng tay — đường này chỉ có test thuần.
- Trần tiền một hóa đơn của quầy là 9.999.999.999 ₫ (`POS_MAX_AMOUNT`) — số lớn nhất em soi là 9,9 tỷ.
- Nhãn sổ kho `COUNTER_RETURN` (trả hàng tại quầy) trên app chưa thêm.
- Dữ liệu thử local: `seed-pos.ts` trong thư mục nháp của phiên, tài khoản thử `thu-don-hoan@hubsell.local` + nhân viên `thungan01`. Không đụng prod.

### 32.5 Thứ tự phát hành (khi anh bảo)

1. Commit + push → backend prod có `can` (thêm trường, web cũ không đọc nên không ảnh hưởng).
2. App: OTA (lát A không có gói native mới). Em khuyên **chưa OTA riêng lát A** nếu làm tiếp lát B — xem 32.6.

### 32.6 Anh xem màn local: "Lên đơn vẫn trên web thì chưa ok lắm em nhỉ" (03/12 ~15:35)

Em đồng ý, và đổi lời khuyên ở 31.8 điểm 2 ("lát B chờ hai tín hiệu"):

- Lý do em từng khuyên chờ là sợ mã chết khi chưa shop nào dùng quầy. Nhưng nhìn màn thật thì thấy rõ: một tài khoản "Thu ngân" mở app ra chỉ xem được hóa đơn của chính mình rồi phải quay về máy tính để bán — nửa tính năng. Ra mắt như vậy còn tệ hơn chưa có.
- Lát B **không lệ thuộc máy in**: bán xong thì Gửi phiếu / In phiếu qua đúng hai nút lát A vừa làm. In thẳng máy in nhiệt (C / D) vẫn chờ có máy — không đổi.
- **Em đề xuất chia B làm hai:** **B1** — tìm / quét mã bằng camera → giỏ → thu tiền mặt / chuyển khoản → xong → gửi / in phiếu (đường bán ngắn nhất, không thêm gói native nếu bộ quét sẵn có của app dùng lại được — phải mở mã kiểm trước khi hứa OTA); **B2** — chọn khách + bán nợ, sửa giá, giảm giá, hủy hóa đơn trong ngày.
- Việc phải quyết trong B1: mã VietQR cho khách chuyển khoản (web đang vẽ; app chưa có bộ vẽ QR).
- Nếu làm B1: gộp A + B1 ra một lượt, bỏ dòng nhắc "Hóa đơn lập ở màn Bán tại quầy trên bản web".
- **Anh chốt 03/12 ~16:00:** "Commit lát A xong thì nghỉ ngơi, đợi anh yêu cầu thì làm lát B1" → lát A đã commit `2b02466c` (chưa push, chưa OTA); **lát B1 KHÔNG tự làm, chờ anh gọi.** Lát 4 (hóa đơn điện tử) vẫn theo lịch 08:30 04/12.

## 33. Lát B1 — LÊN ĐƠN trên app: tìm / quét → giỏ → tiền mặt / chuyển khoản → gửi / in phiếu (03/12/2026 tối, anh Trung: "Tiếp tục làm lát B1 em nhé. mục tiêu là phải tạo được đơn hàng trên app") — ĐÃ COMMIT + PUSH `e50d9019` 03/12 tối cùng lát B2 (mục 34), chưa OTA

Phạm vi đúng B1 ở mục 32.6. **Không có trong B1** (để B2 trở đi): chọn khách + bán nợ, sửa giá, giảm giá, ghi chú hóa đơn, hủy / trả hàng, ca bán hàng, in thẳng máy in nhiệt. Hóa đơn B1 luôn là khách lẻ, trả đủ.

### 33.1 Đã làm gì

**Máy chủ không đổi dòng nào** — app gọi đúng các đường web đang dùng (`GET /api/pos/products`, `/products/variants`, `/products/lookup`, `POST /api/pos/sales`). Không migration, không route mới.

| Phía | Tệp | Việc |
|---|---|---|
| App — luật thuần | `lib/pos-cart.ts` | Giỏ (thêm / gộp dòng trùng, số lượng, bỏ dòng, trần 200 dòng), tiền (khách đưa, tiền thừa, còn thiếu, gợi ý mệnh giá), `toSaleInput` (thân gửi máy chủ), dòng bán quá sổ, áp giá mới / giữ giá cũ, bỏ món hết bán. Chép luật của `frontend/src/lib/pos-cart.ts`, bản hẹp B1 |
| App — luật thuần | `lib/pos-sell.ts` | Đọc lỗi `POST /sales` thành việc màn phải làm (`PRICE_CHANGED` · `INSUFFICIENT_STOCK` · `PRODUCT_UNAVAILABLE` · mất kết nối · bận · hết phiên), câu báo của một lượt quét, nhãn giá / tồn |
| App — luật thuần | `lib/vietqr.ts`, `lib/qr-matrix.ts` | Chuỗi VietQR (chép từ web, cùng CRC) + ma trận QR → đường vẽ SVG (gói thuần JS `toqr@0.1.1`, thêm viền trắng 4 ô) |
| App — giỏ | `lib/pos-cart-store.ts` | Giỏ nằm ở bộ nhớ của app (không ở màn): lỡ rời màn bán rồi quay lại vẫn còn giỏ + còn khóa chống trùng. Đổi tài khoản là giỏ mới. Tắt hẳn app thì mất giỏ |
| App — màn | `screens/PosSellScreen.tsx`, `app/pos-sell.tsx` | Màn bán (route riêng, gác lá `warehouse.pos`): hai bước Chọn hàng ↔ Giỏ + màn "Đã lập hóa đơn" + lớp quét |
| App — mảnh | `components/pos/PosProductPicker.tsx` | Ô tìm (tên / SKU / mã vạch, gõ xong 0,3 giây tự tìm; Enter = tra đúng mã, thêm thẳng), nút Quét, danh sách mẫu 40 dòng mỗi lượt + tự tải tiếp |
| | `components/pos/PosPickSheets.tsx` | Hộp chọn phân loại (bấm = +1, hộp ở lại để bấm tiếp), hộp "Mã khớp nhiều sản phẩm" |
| | `components/pos/PosCartView.tsx` | Dòng giỏ (− / gõ số / +, thùng rác, cảnh báo quá sổ), "Khách cần trả", Tiền mặt / Chuyển khoản, ô Khách đưa + gợi ý mệnh giá, tiền thừa / còn thiếu |
| | `components/pos/PosScanPane.tsx` | Quét LIÊN TỤC bằng camera (dùng lại cổng quét `PackScanGate` + âm + rung + màn báo của Quét đóng gói), đèn pin, ô gõ tay khi mã mờ, giữ màn sáng |
| | `components/pos/PosPaySheets.tsx`, `QrCode.tsx` | Hộp "Sổ không đủ hàng → Vẫn bán", "Giá bán vừa đổi → Giữ giá cũ / Lấy giá mới", "Khách chuyển khoản" (mã VietQR + số tiền + ngân hàng / số TK / chủ TK / nội dung), "Bỏ giỏ này?" |
| | `components/pos/PosDoneView.tsx`, `PosReceiptActions.tsx` | Màn xong: mã hóa đơn, ô "Tiền thừa trả khách" to nhất, dòng tiền đúng phiếu, **In phiếu / Gửi phiếu** (tách hai nút lát A ra mảnh dùng chung), "Hóa đơn mới" |
| App — lối vào | `screens/PosLobbyPage.tsx` | Nút **Bán hàng** ở sảnh quầy (chỉ hiện khi `can.sell`), thay dòng nhắc "Hóa đơn lập ở … bản web" |
| App — dùng chung | `components/ScanChrome.tsx` | `CameraPermissionPrompt` nhận thêm tiêu đề / lý do riêng (mặc định giữ câu cũ) |
| Gói | `package.json` | `toqr@0.1.1` — thuần JS, không native → vẫn đi OTA được |

### 33.2 Quyết định thiết kế

- **Chống lập trùng:** mỗi giỏ có một khóa (`clientSaleId`) sinh lúc mở giỏ, giữ nguyên tới khi hóa đơn lập xong. Mạng rớt giữa chừng → câu "chưa rõ đã lưu hay chưa, bấm Thanh toán lại" → bấm lại máy chủ trả đúng hóa đơn cũ, màn ghi "đã lưu từ lượt bấm trước".
- **Rào "sửa giỏ sau lượt bấm bị rớt mạng":** máy chủ nhận ra khóa giỏ là trả hóa đơn ĐÃ LƯU, kể cả khi giỏ gửi lại đã khác. App so tổng tiền + số món của hóa đơn trả về với giỏ đang gửi; lệch thì màn xong hiện hộp đỏ "Hóa đơn này đã được lưu từ lượt bấm TRƯỚC khi bạn sửa giỏ… thiếu món nào thì lập hóa đơn mới". **Web có cùng hành vi máy chủ nhưng CHƯA có rào này** — em chưa đụng web.
- **Chuyển khoản LUÔN qua hộp xác nhận** "Đã nhận đủ tiền" — kể cả quầy chưa cài tài khoản nhận tiền (lúc đó hộp không có mã QR, chỉ nhắc cài ở web). Web thì quầy chưa cài tài khoản là lập luôn. Em chọn luôn hỏi vì trên điện thoại bấm nhầm dễ hơn và hóa đơn lập rồi phải hủy trên web.
- **Mã QR vẽ tại máy** (không gọi dịch vụ ngoài — chuỗi chứa số tài khoản của shop); nền trắng ô đen cả ở giao diện tối.
- **Quét:** mỗi lượt đưa mã vào khung = +1; muốn +1 nữa cùng mã phải nhấc ra khỏi khung ~2 giây (luật có sẵn của `PackScanGate`). Mã khớp nhiều món → hộp chọn. Mã không có / món đang tắt bán → màn báo đỏ + tiếng lỗi, không thêm gì.
- **Bán quá sổ hỏi hai tầng như web:** app tự biết (số "sổ còn" lúc thêm) → hỏi "Vẫn bán" trước khi gọi; máy chủ báo `INSUFFICIENT_STOCK` (sổ vừa đổi) → cập nhật số mới vào giỏ rồi hỏi lại. Sửa giỏ sau khi đã đồng ý thì phải đồng ý lại.
- **Món bị tắt bán / xóa giữa chừng** → tự bỏ khỏi giỏ + câu báo nêu tên, hóa đơn chưa lập, người bán kiểm lại tổng rồi bấm lại.
- Hai dòng cùng mẫu khác phân loại: phân loại đứng DÒNG RIÊNG dưới tên mẫu (tên dài bị cắt vẫn phân biệt được); câu báo lúc quét đưa phân loại lên trước tên.
- Vẽ nút theo `can.sell` của máy chủ (móng lát A), không theo vai.

### 33.3 Đã kiểm (03/12 tối, máy local, giả lập web)

- Test thuần: `pos-cart` **28** (giỏ, tiền, thân gửi, đọc lỗi, câu báo, VietQR, ma trận QR so từng ô) + `pos-sales` 21, `permissions` 9, `return-bulk` 20, `return-shipping` 10 — đạt hết. `tsc` sạch, ESLint các tệp mới / sửa 0 lỗi.
- Mã QR: ma trận app dựng đọc ngược bằng ZXing ra đúng chuỗi VietQR (3 mẫu).
- **Lên đơn thật qua màn app, đối chiếu DB từng lượt** (tài khoản chủ shop thử, 375 px sáng):
  - Tiền mặt: 5 món · 585.000, khách đưa 600.000 → thừa 15.000, có dòng quá sổ → "Vẫn bán" → `HD-261203-3S6JK`; tồn trừ đúng (kể cả xuống âm).
  - Chuyển khoản: hộp QR đúng số tiền / nội dung → "Đã nhận đủ tiền" → hóa đơn ghi chuyển khoản.
  - Giá vừa đổi (sửa giá trong DB lúc món đã ở giỏ) → hộp "Giá bán vừa đổi" → "Giữ giá cũ" → lập đúng giá cũ.
  - Món bị tắt bán giữa chừng → tự bỏ khỏi giỏ + câu báo; sổ vừa về 0 → hộp "Sổ không đủ hàng" với số mới → "Vẫn bán".
  - Mất kết nối (làm rơi câu trả lời): bấm lại → "đã lưu từ lượt bấm trước", DB chỉ MỘT hóa đơn, tồn trừ một lần. Sửa giỏ rồi mới bấm lại → hộp đỏ ở màn xong, DB vẫn một hóa đơn của lượt đầu.
  - Màn quét (ô gõ tay): thêm, ×2, đang tắt bán, không thấy mã, mã khớp hai món.
  - Ô tìm: gõ tên, không có kết quả, Enter đúng mã SKU → thêm thẳng; cuộn tải tiếp đủ 58 mẫu (63 sản phẩm); gõ số lượng; "Bỏ giỏ".
- **Tài khoản thu ngân** (chỉ lá `warehouse.pos`): vào màn bán, lên đơn chuyển khoản 12.373.000 (có món giá 0 và món tên dài) → `HD-261203-DDW7C`, DB ghi đúng người bán là nhân viên.
- **320 px + giao diện tối:** chọn hàng, hộp phân loại, giỏ, hộp "Sổ không đủ hàng", hộp QR, màn xong, màn quét, hộp "Bỏ giỏ" — không tràn, không cắt số.
- Về sảnh: tổng kết + danh sách tự tải lại, số khớp tính tay (doanh thu 9.916.838.000 · tiền mặt 3.164.000 · chuyển khoản 2.013.286.000).
- **Lỗi bắt được khi soi, đã sửa:** đóng màn quét ném lỗi "wake lock" trên web; ô "Tiền thừa trả khách" không lên nền xanh; hai dòng giỏ cùng mẫu trông như nhau; dòng "vừa quét" của ca lỗi không nêu mã; câu nhắc cài tài khoản chỉ sai chỗ; tên chủ tài khoản dài bị cắt ở hộp QR (cho xuống hai dòng).

### 33.4 CHƯA kiểm / giới hạn

- **Chưa chạy trên máy thật** — và đây là phần lớn nhất của B1: camera quét mã thật (giả lập web chỉ có ô gõ tay), hộp xin quyền camera, đèn pin, tiếng + rung; khách quét mã QR bằng app ngân hàng thật (mới đọc ngược bằng thư viện); Gửi phiếu; bàn phím che ô Khách đưa; phím Back của Android; hộp trượt nối tiếp trên iPhone (em chừa 0,38 giây giữa hai hộp — phải nhìn máy thật).
- Chưa thử cỡ chữ hệ thống lớn.
- Chọn món trong hộp "Mã khớp nhiều sản phẩm" ở màn quét: món vào giỏ đúng nhưng dòng "vừa quét" không cập nhật (nút "Xong · n món · tổng" thì có).
- Giỏ không lưu xuống máy: tắt hẳn app là mất giỏ đang dở (hóa đơn đã lập thì không sao).
- Tìm không dấu ("tui" ra "Túi") theo đúng máy chủ đang có — em không thử riêng.
- Web chưa có rào "sửa giỏ sau lượt bấm rớt mạng" (33.2).
- Dữ liệu thử local bị đổi trong lúc thử: quầy thử có tài khoản nhận tiền GIẢ, `SP-THU-01` giá 12.000, thêm 7 hóa đơn thử (tổng 54). Không đụng prod.

### 33.5 Thứ tự phát hành (khi anh bảo)

1. Commit B1 (chỉ `hubsell-mobile`) → push cùng lát A `2b02466c` → backend prod có `can` (B1 không cần gì thêm ở máy chủ).
2. App: lát A + B1 đều không có gói native mới → đi **OTA** được. Em khuyên thử máy thật bằng bản dev TRƯỚC khi OTA cho khách, vì phần camera chưa chạy lần nào trên máy thật.

## 34. Lát B2 — khách + BÁN NỢ, sửa giá, giảm giá, ghi chú, HỦY hóa đơn trên app (03/12/2026 tối, anh Trung: "Làm nốt lát B2, sau đó dọn dẹp, commit và push lên. Và em cũng build luôn app mobile và đẩy Testfligh cho anh nữa nhé.") — ĐÃ COMMIT + PUSH `e50d9019` (chung commit với B1), chưa OTA

Phạm vi đúng B2 ở mục 32.6. **Vẫn chỉ có trên web:** trả hàng, sao chép hóa đơn, ca bán hàng, thu nợ, cài tài khoản nhận tiền, cách trả "Kết hợp" (tiền mặt + chuyển khoản trong một hóa đơn).

### 34.1 Đã làm gì

**Máy chủ không đổi dòng nào** — app gọi thêm ba đường web đang dùng: `GET /api/pos/customers?q=`, `POST /api/pos/customers`, `POST /api/pos/sales/:id/cancel`; `POST /api/pos/sales` nay gửi thật `discount`, `note`, `customerId`, `expectedDebt`, `priceEdited`.

| Phía | Tệp | Việc |
|---|---|---|
| App — luật thuần | `lib/pos-cart.ts` | Giỏ thêm `customer`, `discount`, `transferPaid`, `note`; `setLinePrice` (khác niêm yết = đánh dấu sửa tay, gõ lại đúng niêm yết = bỏ dấu), `setDiscount` (kẹp theo tiền hàng, tự co khi bỏ dòng / giảm số lượng / hạ giá), `setCustomer`, `setTransferPaid`, `setNote` (trần 500 ký tự như máy chủ); `cartPayment` trả thêm `debt` — cùng luật `settlePosPayment` của máy chủ |
| App — luật thuần | `lib/pos-sell.ts` | Chữ nút Thanh toán (`payLabelOf`), nhãn nợ của khách, đọc lỗi thêm khách (`PHONE_EXISTS` kèm khách đã có), khách vừa bị xóa (`CUSTOMER_NOT_FOUND` → gỡ khách khỏi giỏ + câu báo), hệ quả của việc hủy (`cancelEffects`), câu báo sau hủy, lời nhắc hóa đơn điện tử, lý do hủy gợi sẵn |
| App — màn | `components/pos/PosCustomerView.tsx` (mới) | Chỗ đứng "Chọn khách" của màn bán: ô tìm tên / số điện thoại (0,3 giây tự tìm; để trống = khách gần đây, máy chủ trả tối đa 12), dòng khách có số đang nợ (đỏ), "Thêm khách mới" (tên bắt buộc, số điện thoại tùy chọn, điền sẵn từ chữ đang tìm), trùng số → thẻ "Chọn khách đã có số này", "Khách lẻ" để gỡ |
| | `components/pos/PosCartView.tsx` | Thanh KHÁCH đầu giỏ (bấm để chọn / đổi, nút X để gỡ); ô đơn giá gõ được ở từng dòng + "Niêm yết X · bấm để về"; dòng Tiền hàng, ô Giảm giá; Tiền mặt: chip "Nợ hết" + dòng đỏ "Ghi nợ cho <khách>"; Chuyển khoản: ô "Khách chuyển" khi có khách; khách lẻ trả thiếu → lối tắt "Khách muốn nợ phần này? Chọn khách để ghi nợ"; ô Ghi chú |
| | `screens/PosSellScreen.tsx` | Thêm chỗ đứng `customer`; nút Thanh toán đổi chữ theo số ghi nợ; rào "hóa đơn đã lưu khác giỏ" so thêm số nợ + khách |
| | `components/pos/PosPaySheets.tsx` | Hộp chuyển khoản thêm dòng đỏ "Còn X ₫ ghi nợ cho <khách>" khi khách chuyển một phần |
| | `components/pos/PosDoneView.tsx` | Màn xong thêm dòng "Khách: …", dòng "Ghi nợ hóa đơn này" đỏ đậm |
| | `components/pos/PosSaleSheet.tsx`, `screens/PosLobbyPage.tsx` | **Hủy hóa đơn** ngay trong hộp chi tiết ở sảnh (mục 34.2); hủy xong sảnh tải lại tổng kết + danh sách |

### 34.2 Quyết định thiết kế

- **Bán nợ không có hộp xác nhận riêng** — cùng cách web: hóa đơn CÓ KHÁCH mà tiền trả < số cần trả thì phần thiếu thành nợ; nút đổi thành "Thanh toán · ghi nợ X ₫" và có dòng đỏ "Ghi nợ cho <tên>" ngay trên nút. Khách LẺ trả thiếu vẫn bị chặn ("Còn thiếu X ₫") — máy chủ cũng từ chối.
- **Không có cách trả "Kết hợp" trên app.** Thay vào đó cả Tiền mặt lẫn Chuyển khoản đều trả thiếu được khi có khách (ô "Khách chuyển" chỉ hiện khi có khách). Khách vừa đưa tiền mặt vừa chuyển khoản trong MỘT hóa đơn → lập trên web. Em chọn vậy để màn điện thoại còn một ô tiền; anh cần thì thêm sau.
- Gỡ khách khi đang trả thiếu → giỏ về "Còn thiếu", không lặng lẽ bán nợ cho khách lẻ. Đổi cách trả → số tiền đã gõ của cách cũ bị xóa.
- **Chọn khách là chỗ đứng toàn màn, không phải hộp trượt** — hộp trượt của app là Modal tràn viền, bàn phím không tự đẩy nội dung, ô tìm + danh sách sẽ bị che.
- **Sửa giá theo `can.editPrice` của máy chủ** (móng lát A): tài khoản không có quyền thì đơn giá chỉ là chữ. Máy chủ vẫn là nơi quyết cuối.
- **Hủy làm ngay trong hộp chi tiết** (phần đáy đổi thành ô lý do), không mở hộp thứ hai — iOS không mở được hộp trượt khi hộp trước đang trượt xuống. Nói TRƯỚC hệ quả bằng số (cùng các dòng với hộp hủy của web): bao nhiêu món về kho, trả lại khách bao nhiêu tiền mặt / chuyển khoản, xóa bao nhiêu nợ; hóa đơn đã xuất hóa đơn điện tử thì nhắc "hủy ở đây KHÔNG tự điều chỉnh hóa đơn điện tử".
- **Ai được hủy do máy chủ quyết** (`cancelDenied` ở `GET /sales/:id`): chủ shop mọi hóa đơn; người bán chỉ hóa đơn của mình trong ngày. Không được hủy → app hiện đúng câu của máy chủ thay cho nút. Hóa đơn đã có phiếu trả → "đã có phiếu trả hàng nên không hủy được". Máy chủ cũ chưa trả `cancelDenied` → app không vẽ gì về hủy.
- Máy chủ từ chối giữa chừng (403 / 409 — vừa hết quyền, vừa có phiếu trả) → hộp về chế độ xem, câu từ chối hiện ở đầu hộp, tải lại chi tiết. Mất mạng → ở lại ô lý do, bấm lại được (hóa đơn chỉ hủy một lần).
- Lý do hủy gợi sẵn "Khách đổi ý · Lập nhầm món · Nhập sai tiền" là **em tự chọn** (web có danh sách riêng của web); tối thiểu 2 ký tự, tối đa 200 — theo máy chủ.

### 34.3 Đã kiểm (03/12 tối, máy local, giả lập web)

- Test thuần `pos-cart` **38** (thêm 10 cho B2: nợ tiền mặt / chuyển khoản, giảm giá + tự co, sửa giá, ghi chú, thân gửi có khách + nợ, chữ nút, lỗi thêm khách, khách bị xóa, hủy) + `pos-sales` 21, `permissions` 9, `return-bulk` 20, `return-shipping` 10 — đạt hết. `tsc` sạch, ESLint các tệp quầy 0 lỗi.
- **Qua màn app, đối chiếu DB từng bước** (tài khoản chủ shop thử, 375 px sáng):
  - Thêm khách trùng số điện thoại → thẻ "Chọn khách đã có số này"; đổi số → lưu, khách gắn vào giỏ.
  - Sửa giá 45.000 → 40.000 (dòng "Niêm yết 45.000 · bấm để về"), giảm giá 9.000, khách đưa 100.000 / cần trả 125.000 → nút "Thanh toán · ghi nợ 25.000 ₫" → `HD-261203-CKJ2X`: DB ghi tiền hàng 134.000, giảm 9.000, đã trả 100.000, nợ 25.000, ghi chú, dòng sửa giá tay; nợ của khách 0 → 25.000.
  - **Hủy** hóa đơn đó ở sảnh: hệ quả "3 món quay lại tồn kho · Trả lại khách 100.000 ₫ tiền mặt · Xóa 25.000 ₫ khỏi sổ nợ" → chọn "Lập nhầm món" → DB đã hủy kèm lý do, nợ khách về 0, tồn cộng lại; sảnh tự đổi: doanh thu, "Khách ghi nợ", "Đã hủy 3 hóa đơn", dòng danh sách có nhãn Đã hủy.
  - Khách lẻ đưa thiếu → "Còn thiếu 44.000 ₫" + lối tắt → chọn khách → thành ghi nợ 44.000.
  - Chuyển khoản một phần: khách chuyển 50.000 / 94.000 → hộp QR 50.000 + "Còn 44.000 ₫ ghi nợ cho …" → `HD-261203-4KJKM`: chuyển khoản 50.000, nợ 44.000, "Tổng nợ sau hóa đơn 1.344.000".
  - Hóa đơn 0 đồng: gõ giảm giá 999.999 → kẹp về 228.000, nút "Thanh toán · 0 ₫", có dòng quá sổ → "Vẫn bán" → `HD-261203-V3FME`.
- **Tài khoản thu ngân:** hóa đơn của mình trong ngày có nút Hủy; lùi ngày lập hóa đơn trong DB khi hộp đang mở rồi bấm hủy → máy chủ trả 403, app về chế độ xem với câu "Hóa đơn của ngày trước chỉ chủ shop hủy được.", DB không đổi.
- **320 px + giao diện tối:** màn chọn khách, giỏ có khách tên dài + chip Nợ hết + dòng ghi nợ, hộp "Sổ không đủ hàng" — không tràn, không cắt số.

### 34.4 CHƯA kiểm / giới hạn

- **Chưa chạy trên máy thật.** Riêng B2 phải nhìn máy thật: bàn phím có che ô lý do hủy trong hộp trượt không (em đệm đáy theo chiều cao bàn phím bằng `useKeyboardLift`, giả lập web không có bàn phím nên chưa thấy nó chạy), bàn phím số ở ô đơn giá / giảm giá, cuộn giỏ dài khi bàn phím mở.
- Chưa thử cỡ chữ hệ thống lớn. Hộp hủy ở 320 px + tối chưa soi riêng (mới soi ở 375 px sáng).
- Hủy hóa đơn đã xuất hóa đơn điện tử: lời nhắc mới qua test thuần, chưa có hóa đơn thử nào để nhìn màn.
- Giả lập web: khi nội dung hộp chi tiết dài hơn hộp, thanh cuộn của trình duyệt đè mép phải cột số — thanh cuộn của điện thoại nằm nổi nên không có, nhưng chưa nhìn máy thật.
- Giới hạn cũ của B1 còn nguyên (mục 33.4): dòng "vừa quét" sau hộp "Mã khớp nhiều sản phẩm", giỏ không lưu xuống máy, web chưa có rào "sửa giỏ sau lượt bấm rớt mạng".
- Dữ liệu thử local bị đổi: thêm khách thử "Anh Ba tạp hóa (thử B2)", 3 hóa đơn thử (tổng 57), nợ của "Chị Hoa" 1.300.000 → 1.344.000. Không đụng prod.

### 34.5 Còn lại của kế hoạch quầy trên app (mục 31.8) — chờ anh gọi

Lát C / D (in thẳng máy in nhiệt K80 — phải có máy in thật), lát E (ca bán hàng, trả hàng, thu nợ trên app). Chưa làm, không tự làm.


### 34.6 Phát hành

- **03/12 ~19:15 — push `4a0caf69..e50d9019`** (lát A `2b02466c` + docs `5449f95b` + vá bộ ngắt vòng lặp văng `947f54cd` + B1 / B2 `e50d9019`). Phần Apple IAP "Phí dịch vụ App Store", migration chỉ mục 01/12, `hubsell-marketing/` vẫn để NGOÀI.
- Backend: lát A cần `can` ở `GET /api/pos/context` (app gặp máy chủ cũ thì tự suy từ `isOwner`); B1 / B2 không cần gì thêm.
- **App Store Connect 03/12 ~19:20:** iOS **1.6.0 = READY_FOR_SALE** (Apple đã duyệt). Chuỗi 1.6.0 đã đóng → bản TestFlight mới phải mang số lớn hơn 1.6.0. Em hỏi, **anh chọn: "1.6.1, chưa có phí Apple"**.
- **Bản TestFlight iOS 1.6.1 (47):** `app.json` lên 1.6.1 (commit `286a3779`, đã push). Dựng từ một bản sao SẠCH của đúng commit đó (worktree tạm `D:hubsell-build-161`, chỉ thư mục `hubsell-mobile`) để phần "Phí dịch vụ App Store" chưa commit KHÔNG lọt vào bản dựng. EAS build `b6bfa1a9-2052-44a2-b264-90fa6fa7b43a` (gửi 20:07, dựng xong 20:15), profile `production`, kênh OTA `production`, runtime 1.6.1. `eas submit` xong ~20:35 (lượt nộp `349cae86-210f-43df-a792-1e5c57397133`): tệp đã lên App Store Connect; **20:41 Apple xử lý xong — build 47 trạng thái VALID** (đọc API, id `3955baf6`). Em CHƯA mở TestFlight trên máy thật để xác nhận bản đã hiện cho nhóm thử nội bộ. Worktree tạm đã gỡ. Chỉ đẩy TestFlight — KHÔNG gắn vào phiên bản nộp duyệt, KHÔNG tạo phiên bản 1.6.1 trên App Store Connect. Android chưa build.
- Hệ quả của số mới: `runtimeVersion` theo `appVersion` → OTA từ master từ nay đi runtime 1.6.1 (tức chỉ tới bản TestFlight này); muốn vá cho khách đang ở 1.6.0 phải đặt tạm `version` 1.6.0 khi chạy `ota-update.mjs`. Phần phí Apple có rào `FEE_SPLIT_MIN_RUNTIME = "1.6.1"`: khi commit phần đó mà đẩy OTA cho runtime 1.6.1 thì bản TestFlight này SẼ hiện dòng phí.
- App tới tay khách: chưa OTA. Lát A + B1 + B2 không có gói native mới nên đi OTA được cho khách đang ở 1.6.0 (đặt tạm `version` 1.6.0 khi chạy `ota-update.mjs` nếu app.json đã lên số mới) — em khuyên thử máy thật trước.

## 35. Anh thử máy thật bản TestFlight 1.6.1 (47): "Anh vừa thử quét mã sản phẩm mà k được" (03/12/2026 ~20:45) — sửa chỗ bàn phím che dải đáy: ĐÃ PUSH `69bd26dc` + OTA runtime 1.6.1 lúc ~21:00 (anh: "Đẩy OTA + push")

Ảnh anh gửi: iPhone, màn "Quét mã sản phẩm", camera chĩa vào hộp **In mã vạch** của web trên màn hình máy tính (mã `2000000768809`), **bàn phím đang mở** (phím Return hình kính lúp), không thấy dải đáy của màn quét.

### 35.1 Đã loại trừ (đọc mã, không đoán)

- **App có đọc EAN-13.** `SCANNABLE` (`components/ScanChrome.tsx`) = qr, code128, code39, code93, itf14, **ean13**, datamatrix. Mã `2000000768809` đúng số kiểm tra EAN-13 → web vẽ tem bằng EAN-13 (`frontend/src/lib/barcode.ts`).
- **Phần đọc mã native không đổi so với bản đang chạy cho khách.** `expo-camera` 57.0.3 ở cả `c6076499` (1.6.0) lẫn HEAD; `package.json` từ 1.6.0 tới nay chỉ thêm `toqr` (thuần JS). Ba màn quét tem vận đơn dùng đúng `CameraView` + `SCANNABLE` này.
- **Máy chủ tra đúng mã vạch 13 số** (`lookupPosCode`: khớp nguyên văn `barcode` / `skuCode` theo chỉ mục). Nếu camera đọc được mà không thấy món thì app phải chớp màn báo đỏ — trong ảnh khung ngắm vẫn hiện, tức camera CHƯA bắn lượt đọc nào.

### 35.2 Gốc 1 — CHẮC CHẮN, đã sửa: bàn phím của ô tìm còn mở, che kín dải đáy

- Màn quét (`PosScanPane`) phủ LÊN danh sách chọn hàng chứ không thay nó. Anh bấm vào ô tìm rồi bấm **Quét** → ô tìm vẫn giữ con trỏ, bàn phím ở lại (phím Return kiểu "search" trong ảnh là của ô tìm; ô gõ tay của màn quét là kiểu "done").
- `useKeyboardLift` chỉ nghe sự kiện bàn phím HIỆN LÊN sau khi màn quét đã mở → `kbLift = 0` → dòng kết quả, nút "Xong", ô gõ tay nằm dưới bàn phím. Lớp "bấm ra ngoài để đóng bàn phím" cũng không hiện vì `kbOpen = false`.
- **Sửa:** `Keyboard.dismiss()` ở nút Quét (`PosSellScreen` → `onOpenScan`) và một lần nữa khi `PosScanPane` vừa mở (phòng mọi đường mở khác). Hai tệp, +9 dòng, thuần JS → đi OTA được.

### 35.3 Gốc 2 — NHIỀU KHẢ NĂNG, chưa chứng minh trên máy: mã vạch trên màn hình quá nhỏ so với khung hình

- Đo trên ảnh anh gửi: phần vạch rộng ~130 / 924 px bề ngang màn (~14 %). Khung hình camera 1080 px bề ngang, phần lọt màn ~890 px → 95 vạch đơn vị của EAN-13 nằm trong ~125 px = **~1,3 px mỗi vạch đơn vị**; bộ đọc cần cỡ 2 px trở lên. Trong ảnh các vạch mảnh đã dính vào nhau, cộng vân sọc (moiré) của màn hình máy tính.
- Tem vận đơn không gặp chuyện này vì mã Code 128 trên tem rộng 6–8 cm.
- **Cách kiểm (anh làm, 10 giây):** quét cùng mã đó ở cỡ LỚN (em đã vẽ sẵn trong khung chat, hoặc phóng trình duyệt lên 300 % ở hộp In mã vạch). Đọc được → gốc 2 đúng. Vẫn không đọc → em đào tiếp phía camera.

### 35.4 Chưa làm — chờ kết quả anh thử

- **Nút phóng to cho mã nhỏ** (tem 35 × 22 mm: mã rộng ~28 mm; ở khoảng cách lấy nét 20 cm của iPhone đời Pro chỉ còn ~1,8 px mỗi vạch đơn vị — sát ngưỡng). `CameraView` có prop `zoom` 0–1 nhưng công thức mỗi nền một khác và phụ thuộc mức phóng tối đa của từng máy (iOS: `maxZoom ^ zoom`; Android: `zoom × maxZoom`, sàn 1×) → không đặt được "2×" cố định từ JS, phải thử máy thật. Chưa code, không đoán.
- Giả lập web KHÔNG kiểm được sửa 35.2: trên web bấm nút là con trỏ tự rời ô nhập. Em chỉ xác nhận màn quét vẫn mở bình thường, không lỗi console; `tsc` + ESLint sạch.
- (Đã làm ở 35.5.)

### 35.5 Phát hành bản sửa 35.2 (03/12 ~21:00, anh Trung: "Đẩy OTA + push")

- Anh xác nhận thêm: **"Bàn phím là do trước đó anh có nhập thủ công 1 sản phẩm"** — đúng ca 35.2 (gõ ở ô tìm rồi bấm Quét).
- **Push** `f4a4a00f..37288caa` lên master (`69bd26dc` mã + `37288caa` PROGRESS / docs).
- **OTA** kênh `production`, **runtime 1.6.1**, cả iOS + Android, nhóm cập nhật `dda5d1ad-973a-4382-b054-261dd7b20d17`, commit `37288caa`. Chỉ bản TestFlight iOS 1.6.1 (47) nhận; khách đang ở 1.6.0 / 1.5.0 KHÔNG nhận (khác runtime).
- Dựng từ **cây sạch** vì cây làm việc còn phần phí Apple + tệp chống văng chưa commit: worktree tạm `D:/hubsell-ota-161` (sparse chỉ `hubsell-mobile`), nối `node_modules` bằng junction, chạy `node scripts/ota-update.mjs "<lời nhắn>"` ngay trong đó — Metro đóng gói qua junction bình thường. Xong gỡ junction (`cmd /c rmdir`) TRƯỚC rồi `git worktree remove`.
- Đã kiểm: gói iOS có địa chỉ máy chủ prod, không có địa chỉ nội bộ; `eas update:list` thấy bản mới đứng đầu nhánh production với runtime 1.6.1.
- **Chưa kiểm:** anh chưa mở lại app (đóng hẳn rồi mở 2 lần để nhận OTA) xác nhận bàn phím tự đóng; chưa có kết quả quét mã cỡ lớn (35.3).

## 36. Bản 1.6.1 — bản ĐẦU TIÊN có Bán tại quầy trên app — nộp hai kho (03/12/2026 đêm, anh Trung: "nộp luôn bản mới lên app store và google play đi nhé")

- Cùng commit `0fc26d97` cho cả hai nền; JS nhúng đã có bản sửa bàn phím (mục 35.2) và tên "Đang đóng gói". OTA runtime 1.6.1 nhóm `f6760ece` phát trước đó cho bản TestFlight 47.
- iOS **1.6.1 (48)**, EAS `5aa0c354`: Apple nhận 22:40, gửi duyệt ~22:41 — reviewSubmission `05610d02`, **WAITING_FOR_REVIEW**.
- Android **1.6.1**: **CHƯA nộp.** Lần dựng 1 (vc 17, `9f71f79d`) lỗi thiếu `google-services.json` (tệp bị git bỏ qua, cây sạch tạm không có); lần 2 vc 18, EAS `9028cba8-5413-49dd-9a17-7dcb1610de41`, tới 22:45 vẫn xếp hàng trên Expo. Anh Trung: "Thôi kệ cho adroid mai kiểm tra" → 04/12 kiểm bản dựng rồi `eas submit -p android --id 9028cba8…` + `play-release-notes.mjs 18 ../docs/store/whats-new-1.6.1.txt`.
- Ghi chú người duyệt Apple (`docs/store/review-notes-1.6.1.txt`, 3967 / 4000 ký tự) có khối IN-STORE SALES: người bán ghi đơn bán hàng hóa vật lý của chính mình; mã VietQR là tài khoản ngân hàng của người bán, khách trả thẳng cho người bán; Hubsell không xử lý / không giữ tiền, không thu phí (Guideline 3.1.5(a)). Dòng xin quyền Camera thêm "quét mã vạch sản phẩm khi bán tại quầy".
- ❌ Chưa kiểm trước khi nộp: lượt thử trọn Bán tại quầy trên máy thật (mục 35.3 / 35.4 còn chờ anh); tài khoản reviewer đi thử màn quầy; Chính sách bảo mật cho dữ liệu khách của quầy.

## 37. Lượt lịch 04/12/2026 sáng — kiểm prod + đo ba điểm chạm mô hình lớn (CHỈ ĐỌC; anh Trung 03/12: "Thêm vào mai")

> Số mục: lịch ghi "mục mới 29" nhưng 29–36 đã dùng trong ngày 03/12 → lượt này ghi vào mục 37–40.

### 37.1 Bước 0 — prod sau các lần push 03/12

- 09:07 `https://hubsell-backend-sg.onrender.com/health` trả `version = d5b4457e…` = đúng commit mới nhất của `master` (`git log -1`), `master` trùng `origin/master`.
- Web `app.hubsell.vn`: `/pos`, `/pos/sales`, `/finance/debts` trả 200. Máy chủ: `/api/pos/context`, `/api/pos/shifts/current`, `/api/pos/sales/summary`, `/api/debts/customers` trả 401 (có route, đòi đăng nhập).
- Dữ liệu quầy trên prod lúc 09:15 (đếm, không đọc nội dung): **1 shop** đã dùng, 4 hóa đơn (1 có giảm giá), 8 dòng tiền, 1 khách, 4 dòng sổ nợ, 0 phiếu trả, 0 ca, 1 gian quầy. Shop đó chưa cấu hình hóa đơn điện tử; **0 hóa đơn điện tử** nào gắn với đơn quầy.
- Vẫn CHƯA làm (cố ý): đăng nhập xem màn prod, lập hóa đơn thử trên prod.

### 37.2 Điểm 1 — câu tìm hàng ở màn bán (`services/pos-catalog.ts` → `listPosGroups`)

`EXPLAIN (ANALYZE, BUFFERS)` trên shop nhiều SKU nhất (43.912 mã đang bán), 09:10–09:12, mỗi câu chạy một lần:

| Ca | Thời gian | Đọc | Ghi chú |
|---|---|---|---|
| Mở màn, KHÔNG gõ gì (lưới mặc định) | **270 ms** | 5.428 trang (~42 MB) | gom cả 43.912 dòng thành 3.351 mẫu rồi mới lấy 21; **phép sắp tràn ra đĩa 15 MB** (`external merge`, ghi 1.938 trang tạm) |
| Từ ngắn `ao` | **420 ms** | 4.055 trang (~32 MB, 89 trang đọc từ đĩa) | đi `Product_userId_idx` rồi lọc `ILIKE` 4 cột; khớp 1.301 dòng |
| Ba từ `quần jean xanh` | **428 ms** | 4.055 trang | 0 dòng khớp |
| Từ không có `zzqqxw` | **418 ms** | 4.055 trang | ca xấu nhất của tìm kiếm |

- Chỉ mục của `Product` hiện có: khóa chính, `(userId)`, `(userId, skuCode)` duy nhất, `(userId, groupKey)`, `(userId, barcode)` duy nhất một phần. **Chưa có chỉ mục trigram nào**; `pg_trgm` 1.6 đã cài. Bảng `Product` 69 MB, ~76.000 dòng.
- Phân bố shop theo số mã: 1 shop trên 10.000 · 2 shop 5.000–10.000 · 5 shop 1.000–5.000 · 50 shop từ 1.000 trở xuống. Thời gian câu này tỉ lệ với số mã của shop → shop thứ hai (5.692 mã) ước ~55 ms (ước theo tỉ lệ, CHƯA đo).
- Tra mã quét (`lookupPosCode`) đi thẳng chỉ mục duy nhất — không nằm trong nhóm chậm.

**Trình anh (chưa sửa gì):**
1. **Chưa nên thêm chỉ mục trigram lúc này.** Chỉ một shop chạm mức 420 ms và shop đó chưa mở quầy; trigram không cứu được từ dưới 3 ký tự (`ao`) — đúng ca hay gõ nhất; tìm không dấu vẫn cần một cột riêng. Mốc em đề xuất để làm: khi có shop trên 10.000 mã thật sự bán tại quầy, hoặc khi anh chốt làm tìm không dấu (làm chung một lần: một cột chữ thường không dấu + chỉ mục trigram trên cột đó).
2. Nếu làm: dự kiến từ ≥ 3 ký tự còn vài chục mili-giây (con số local 02/12 chỉ có cho `ILIKE` thường 204 ms; số sau khi có chỉ mục CHƯA đo — phải đo local trước khi trình lại). Cách tạo không khóa bảng: `CREATE INDEX CONCURRENTLY … USING gin (… gin_trgm_ops)` chạy tay ban đêm qua SQL Editor, một chỉ mục một lần, kiểm `indisvalid` (bẫy đã ghi ở memory `gotcha-dung-chi-muc-order-qua-sql-editor`), migration chỉ ghi chú.
3. **Điểm mới thấy, đáng sửa hơn trigram:** lưới mặc định (mở màn, chưa gõ) với shop 44 nghìn mã tốn 270 ms + 15 MB tệp tạm MỖI LẦN mở `/pos` hoặc bấm "Xem thêm". Hướng sửa rẻ (chưa viết mã, chờ anh): lấy trang đầu theo chỉ mục `(userId, groupKey)` thay vì gom cả danh mục, hoặc nhớ tạm trang đầu của từng shop vài chục giây.

### 37.3 Điểm 2 — khóa dòng sản phẩm, deadlock `40P01`

- `pg_stat_database.deadlocks` = **299** lũy kế từ khi tạo database (chưa từng đặt lại), đọc 09:13 và 09:18 đều 299. Mốc để lần sau so.
- Log Render 7 ngày, tìm `40P01`:
  - **Dịch vụ web `hubsell-backend-sg` (nơi quầy chạy): 0 dòng.**
  - **Worker `hubsell-worker-sg`: CÓ, vài lần mỗi ngày.** Màn kết quả hiện từ 02/12: ngày 02/12 khoảng 9 lần, ngày 03/12 7 lần (các ngày trước đó em không cuộn tới được — chưa đếm). Em mở ngữ cảnh hai lần:
    - 03/12 15:15:26 — `prisma.$executeRaw()` deadlock, dòng kế là `[Ledger] Lỗi lượt tính lại (lần 1)`: lượt tính lại **sổ cái** đụng một giao dịch ghi đơn TikTok vừa trừ kho. Đa số dòng trong danh sách mang cùng dấu này ("Raw query failed").
    - 03/12 20:05:04 — `prisma.inventoryLog.create()` deadlock, dòng kế là `[Queue] evt.order việc … hỏng (lượt 1)`: **ghi nhật ký kho của một đơn sàn** bị chọn làm nạn nhân. Dạng này thấy 2 lần (02/12 12:11 và 03/12 20:05).
  - Cả hai dạng đều được cơ chế sẵn có thử lại (sổ cái "lần 1", hàng đợi "lượt 1"); em KHÔNG kiểm từng việc đã thử lại thành công hay chưa.
  - **Không dạng nào do quầy gây ra:** có từ 02/12 (quầy lên prod 10:13 ngày 03/12), nằm ở worker, quầy trên prod mới có 4 hóa đơn.
- Mức trùng sản phẩm giữa các đơn sàn (nhật ký trừ kho có mã đơn): 24 giờ qua 1.018 dòng / 402 sản phẩm / 860 đơn; 7 ngày 8.089 dòng / 1.234 sản phẩm. Theo từng (sản phẩm, ngày): trung vị 1 đơn, p99 24 đơn, cao nhất 118 đơn. **Hai lượt trừ cùng một sản phẩm cách nhau ≤ 1 giây: 17 lần / 7 ngày; ≤ 5 giây: 50 lần.**
- Đọc số: ~2 lần "trùng trong 1 giây" mỗi ngày đi cùng ~1 deadlock ghi nhật ký kho mỗi ngày — cùng cỡ, khớp với giả thuyết 03/12 (`FOR UPDATE` trên `Product` của bước rời kho / cộng trừ bộ đếm giữ đụng khóa khóa-ngoại của lượt đang chèn `InventoryLog`). **Mới là khớp về cỡ số, CHƯA chứng minh**: log Render không in câu lệnh của hai phía ("See server log"); muốn chắc phải đọc log Postgres trên Supabase đúng các mốc giờ trên.
- **Trình anh, KHÔNG tự sửa** (mã kho dùng chung): (a) rủi ro 03/12 em nêu là có thật trên prod nhưng đang tự lành nhờ thử lại, chưa thấy mất việc; số lần tăng theo bình phương mật độ đơn nên với mốc triệu đơn / ngày phải sửa gốc; (b) đề xuất giữ nguyên: đổi các `FOR UPDATE` trên `Product` ở `services/stock-committed.ts:78`, `services/stock-ledger.ts:339 / :363` sang `FOR NO KEY UPDATE` (không đụng khóa khóa-ngoại) — làm thành một lát riêng có test chạy song song + đọc log Postgres trước / sau, xếp vào đại tu; (c) dạng deadlock của sổ cái là chuyện khác (lượt tính lại đụng lượt ghi đơn) — cần đọc log Postgres mới nói được gốc.

### 37.4 Điểm 3 — đẩy tồn lên sàn sau mỗi hóa đơn quầy (đọc mã, không gọi sàn)

- Mỗi hóa đơn / phiếu trả / hủy ở quầy gọi `stageStockPush` ngay trong giao dịch: mỗi (gian đang bật đồng bộ × mã sàn đã nối của sản phẩm) MỘT dòng `stock_push_jobs`, khóa duy nhất `(channelId, channelSku)` → **nhiều lần đổi liên tiếp của cùng một mã gộp còn một dòng chờ**; tín hiệu đánh thức worker cũng gộp theo gian. Gian tắt đồng bộ không sinh dòng nào.
- Worker đẩy theo gian, mỗi lô 30 dòng, các lệnh gọi trong một gian cách nhau 400 ms → **trần tự nhiên ≈ 150 lệnh / phút / gian**, số đẩy luôn đọc lại tồn mới nhất. Shopee: mỗi lần đẩy thành công hẹn thêm một lượt đọc lại để đối soát.
- Ước số lệnh gọi (giả định mỗi hóa đơn 2 mã KHÁC nhau, mỗi mã nối 3 gian, không trùng mã giữa các hóa đơn — tức ca xấu nhất, không gộp được gì):

| Hóa đơn / giờ | Dòng đẩy / giờ | Mỗi gian | So với trần 150 / phút / gian của worker |
|---|---|---|---|
| 100 | ≤ 600 | ≤ 200 / giờ ≈ 3,3 / phút | 2 % |
| 500 | ≤ 3.000 | ≤ 1.000 / giờ ≈ 17 / phút | 11 % |

- So với hạn mức đã biết: TikTok gợi ý mức khởi điểm 1–3 lượt ghi / giây cho mỗi (app × gian) — 17 / phút nằm dưới xa. Shopee không công bố số cho API sản phẩm (con số "1 lượt / phút / shop" trong memory là cho API quảng cáo, không áp ở đây). Lazada: ghi chú ~10.000 lượt / ngày / app chưa xác minh — 500 hóa đơn / giờ × 10 giờ của MỘT shop nối Lazada đã là ~10.000 dòng; nếu con số đó đúng thì đây là điểm chạm trần đầu tiên. Thực tế bán lẻ hay bán lặp một số mã nên số thật thấp hơn bảng trên.
- Hiện trạng prod: `stock_push_jobs` đang 0 dòng chờ; shop duy nhất dùng quầy chưa tạo áp lực nào. **Không có gì phải sửa lúc này.** Điểm nên có trước khi có shop lớn dùng quầy: đèn đếm dòng đẩy theo nguồn "bán tại quầy" ở HQ (chưa có).

### 37.5 Các câu danh sách của `/pos/sales`, tổng kết, ca, Công nợ

- Bảng quầy trên prod gần như trống (4 hóa đơn) nên `EXPLAIN` ở prod không nói được gì — KHÔNG chạy. Thay bằng so chỉ mục với câu lệnh (đọc mã):
  - Hóa đơn: lọc `ownerId` + khoảng ngày, sắp `createdAt desc` → có `(ownerId, createdAt)` và `(ownerId, cashierId, createdAt)`. Ca: `(ownerId, openedAt)`, `(ownerId, cashierId, openedAt)`. Dòng tiền: `(ownerId, receivedAt)`. Sổ nợ một khách: `(ownerId, customerId, createdAt)`. Đều khớp.
  - Chưa có chỉ mục riêng: danh sách khách sắp theo `debtBalance desc` (tab đang nợ) và theo `lastActivityAt` (ô chọn khách) — sắp trong phạm vi khách của MỘT shop (đi `(ownerId, createdAt)`), ổn tới vài chục nghìn khách / shop; dải "hóa đơn đã hủy hôm nay" sắp theo `cancelledAt` trong phạm vi một ngày.
- Chưa kiểm bằng số thật: cần shop có vài nghìn hóa đơn. Mốc đo lại: khi một shop qua 5.000 hóa đơn quầy.

## 38. Lát 4 — hóa đơn điện tử cho hóa đơn quầy: đọc đường xuất tay, một lỗi thật, test với nhà cung cấp giả, thiết kế 4a (04/12/2026)

> Phần thuế là em đọc mã + văn bản ở mục 16, **chưa phải ý kiến cơ quan thuế**. ⛔ Không lệnh phát hành nào được gọi tới MISA trong lượt này; mọi ca thử dùng nhà cung cấp giả trong test.

### 38.1 Một hóa đơn quầy đi qua đường xuất tay hôm nay thì ra gì (đọc `integrations/invoice/issue-order.ts` → `loadIssue`)

| Câu hỏi | Trả lời | Ở đâu |
|---|---|---|
| Vào hàng "Chờ xuất hóa đơn" không? | Có — mọi hóa đơn quầy chưa hủy (đơn `DELIVERED`). Vào cả nút xuất hàng loạt, và bị đếm vào dải đỏ "quá 48 giờ chưa có hóa đơn" | `routes/tax.ts` (`/invoice-queue`, `/invoices/batches`) |
| Dòng hàng | mọi dòng của hóa đơn, số lượng GỐC, đơn giá = giá đã bán tại quầy (kể cả giá sửa tay) | `loadIssue` |
| Tên hàng, đơn vị tính | "tên khai thuế" của sản phẩm kho nếu có, không thì tên dòng (đã gồm phân loại); đơn vị của sản phẩm, không thì mặc định của shop | như trên |
| Thuế suất | thuế suất khai ở sản phẩm kho nếu > 0, không thì mức mặc định của shop; ký hiệu đầu 2 (hộ kinh doanh) thì không thuế | `buildInvoiceLines` |
| Giảm giá của hóa đơn | **LỖI — xem 38.2** | |
| Người mua | luôn "Bán cho người tiêu dùng", không mã số thuế — kể cả khi hóa đơn quầy có khách; chưa có chỗ nào nhập thông tin công ty | `resolveInvoiceBuyer` |
| Bán nợ | ghi ĐỦ giá trị hàng (đúng mục 16 dòng L1) | |
| Hóa đơn quầy đã hủy | từ chối "Đơn đã hủy", không gọi nhà cung cấp | `loadIssue` |
| Hóa đơn đã trả hàng một phần | **vẫn ghi đủ số lượng gốc** (hóa đơn 3 cái, đã trả 1 → hóa đơn điện tử 3 cái). Đã trả HẾT cũng vẫn xuất được (hóa đơn quầy trả hết không chuyển thành "đã hủy") | như trên — chờ anh chốt, 38.4 |
| Trả hàng / hủy sau khi đã xuất | không tự điều chỉnh, chỉ có dải nhắc (mục 28.2) | |

### 38.2 Lỗi thật: hóa đơn quầy có GIẢM GIÁ → hóa đơn điện tử ghi tổng TRƯỚC giảm

- Quầy lưu khoản "Giảm giá" của hóa đơn ở `Order.sellerVoucher`; đường phát hành chỉ trừ `Order.sellerDiscountVoucher` (trường của voucher người bán Shopee, hóa đơn quầy luôn 0). Hệ quả: hóa đơn 250.000 giảm 25.000 (khách trả 225.000) → hóa đơn điện tử ghi **250.000**. Hàm đối soát thuế với webhook của MISA dùng chung cách tính nên cũng lệch theo.
- Lỗi nằm trên prod từ 03/12 (khi quầy lên) vì đường xuất tay nhận đơn quầy (mục 28.1 dòng H2). **Chưa ai dính:** prod có 0 hóa đơn điện tử gắn với đơn quầy; shop duy nhất dùng quầy chưa nối MISA (đo 09:18 ngày 04/12).
- **Đã sửa trên máy, CHƯA commit:** hàm thuần `invoiceOrderDiscount` (`issue-order.ts`) — đơn sàn lấy `sellerDiscountVoucher` như cũ, hóa đơn quầy (`Channel.isPos`) lấy `sellerVoucher`; dùng ở `loadIssue` và `misa-webhook-service.reconcileTax`. Đơn sàn không đổi một dòng nào về hành vi.
- **Trước / sau (test `integrations/__tests__/invoice-pos-sale-db.test.ts`, nhà cung cấp giả, chạy cả trên mã cũ):** cùng hóa đơn 2 × 100.000 + 1 × 50.000, giảm 25.000, thuế mặc định 8 %: mã cũ gửi tổng 250.000 (ca test đỏ: `expected 250000 to be 225000`); mã mới gửi 225.000, hai dòng 180.000 + 45.000, cộng lại không lệch đồng nào.

### 38.3 Test đã viết (10 ca, đều đạt; cùng 7 tệp test hóa đơn / trả hàng liên quan: 103 / 103 đạt; `tsc` sạch)

`backend/src/integrations/__tests__/invoice-pos-sale-db.test.ts`: 3 ca hàm thuần + 7 ca trên database với nhà cung cấp giả — giảm giá; giá sửa tay; thuế suất / tên / đơn vị từ sản phẩm kho so với mặc định; người mua mặc định; bán nợ ghi đủ giá trị; hóa đơn đã hủy bị từ chối không ghi sổ; và một ca ghi lại HIỆN TRẠNG "trả một phần vẫn ghi đủ số lượng gốc" (đổi cùng lúc với quyết định ở 38.4). Chưa chạy lại toàn bộ bộ test backend.

### 38.4 Bốn điểm chờ anh chốt (kèm đề xuất) + một điểm mới

1. **Loại hóa đơn** — đề xuất: kê khai thường trước (đường đang chạy), máy tính tiền để sau khi có môi trường thử của MISA.
2. **Lúc xuất** — đề xuất: nút "Xuất hóa đơn điện tử" trên từng hóa đơn quầy trước. Nói rõ: theo mục 16 (L2, L4) shop thuộc diện bắt buộc phải lập TỪNG lần bán, nên nút chỉ đủ cho shop không thuộc diện bắt buộc; tự xuất mọi hóa đơn lúc bán là bước kế. (Đọc văn bản, chưa phải ý kiến cơ quan thuế.)
3. **Thông tin người mua công ty** — đề xuất: nhập ngay trong hộp xuất hóa đơn (tên, mã số thuế, địa chỉ, email), lưu theo khách nếu hóa đơn có khách.
4. **Hủy / trả hàng sau khi đã xuất** — đề xuất: lát 4b tự lập hóa đơn điều chỉnh, sau khi 4a chạy ổn.
5. **(Mới) Xuất hóa đơn điện tử cho hóa đơn quầy ĐÃ trả hàng một phần thì ghi gì?** Ba cách: (a) ghi phần CÒN LẠI (= "Giá trị hóa đơn sau trả hàng"), trả hết thì từ chối; (b) chặn, bắt chủ shop tự xử lý bên MISA; (c) ghi đủ rồi lập kèm hóa đơn điều chỉnh. Em đề xuất (a): một tờ, đúng số tiền hàng thật bán; (c) đốt hai số hóa đơn cho một việc. Mức chắc về thuế: vừa.

### 38.5 Thiết kế lát 4a (CHƯA viết mã phần này — phụ thuộc điểm 1–3, 5)

- **Không đường phát hành mới:** nút gọi đúng `POST /api/tax/invoices` (làn của shop, chống trùng ở database, chốt `MISA_ALLOW_PUBLISH`, tờ nháp chờ ký) — quầy không tự gọi nhà cung cấp.
- **Máy chủ:** `GET /api/pos/sales/:id` trả thêm `eInvoice.canIssue` + lý do không xuất được (chưa nối nhà cung cấp, đã hủy, đã trả hết, đang chờ ký, đã có số). Quyền: người có quyền `invoicing` (quyền mà `/api/tax` đang đòi) mới thấy nút; thu ngân chỉ có `warehouse.pos` thì thấy trạng thái, không thấy nút (đề xuất — anh chưa chốt).
- **Người mua:** ghi `Order.invoiceRequestType` + `Order.buyerInvoiceInfo` (đúng hai cột đơn sàn đang dùng → `resolveInvoiceBuyer` không phải sửa; công việc dọn dữ liệu 30 / 90 ngày sẵn có tự áp); kiểm mã số thuế bằng `normalizeBuyerTaxCode` ngay ở hộp nhập. Lưu theo khách: thêm 4 cột vào `customers` (một migration nhỏ, bảng đã có RLS).
- **Web:** hộp "Xuất hóa đơn điện tử" trong `components/pos/sales/` (xem trước dòng hàng + tổng + người mua, đúng số sẽ gửi); dải vàng `pos-einvoice-note.tsx` đổi thành dòng trạng thái có số hóa đơn + tải PDF.
- **Hàng "Chờ xuất hóa đơn":** đề xuất tách hóa đơn quầy ra khỏi phép đếm "quá 48 giờ" khi shop chọn kiểu "khách lấy mới xuất" — nếu không dải đỏ sẽ đỏ mãi.
- **Thử:** test với nhà cung cấp giả (đã có khuôn ở 38.3) → môi trường thử của MISA nếu anh xác nhận đã có → một tờ thật trên tài khoản MISA của anh do CHÍNH ANH bấm.
- **4b:** `decideScopeFromPlatformReturn` hiện đọc `returnedQuantity` lũy kế của đơn — với quầy phải tính riêng phần trả SAU thời điểm xuất (theo `pos_returns.createdAt` so với `InvoiceLog.issuedAt`), nếu chọn 5(a).

## 39. Lát 5 — bảng thứ tự trình anh (04/12/2026; chưa viết dòng mã nào)

Số nền để quyết: prod sáng 04/12 có **1 shop dùng quầy, 4 hóa đơn**; thư giới thiệu Bán tại quầy mới bắt đầu gửi 25 thư / ngày từ đêm 03/12.

| # | Mục | Làm gì | Đụng phần nào | Rủi ro | Em đề xuất |
|---|---|---|---|---|---|
| 1 | Quầy trên app — lát E | thu nợ, trả hàng, ca trên app (hiện chỉ có trên web) | chỉ app; máy chủ đã đủ; đi OTA | thấp | **Làm đầu tiên** sau lát 4a — app 1.6.1 đã nộp kho, người bán trên app sẽ vấp chỗ thiếu này trước |
| 2 | Chọn vị trí bán (cửa hàng = một vị trí Tổng kho, anh chốt 03/12) | quầy trừ tồn ở vị trí đã cài; số "Còn" theo vị trí | `deductStockTx` thêm tham số vị trí (mã kho dùng chung), `pos_settings`, màn bán | vừa – cao | Làm khi có shop có từ 2 vị trí kho dùng quầy; kèm test song song vì đụng đường khóa ở mục 37.3 |
| 3 | Tách hóa đơn theo cửa hàng + tab Báo cáo | theo mục 30.5: đo nhu cầu trước | chỉ mục `Channel_userId_pos_key`, báo cáo | cao nếu tách gian | **Chưa tách.** Số đo: 1 shop / 4 hóa đơn → chưa có nhu cầu. Tab Báo cáo cho MỘT cửa hàng làm được riêng, rủi ro thấp |
| 4 | Bảng giá sỉ | giá theo nhóm khách / theo số lượng | bảng mới, màn bán, giỏ, phiếu in | vừa (giá sai = tiền sai) | Chờ có khách xin — chưa ai xin |
| 5 | Khớp chuyển khoản tự động | tự báo "đã nhận tiền" khi tiền về | cần một dịch vụ báo biến động số dư (bên thứ ba mới) → phí, thêm bên xử lý phụ vào Chính sách bảo mật | cao | Để cuối; trước đó phải thử mã VietQR bằng app ngân hàng thật |
| 6 | In thẳng máy in nhiệt từ app (lát C / D) | Wi-Fi / LAN cổng 9100 | gói native → build kho | cao khi chưa có máy thử | Chờ có máy K80 cổng LAN (mục 31.7) |
| — | Chế độ mất mạng | — | — | — | **KHÔNG làm** (anh chốt 02/12) |

Phản biện của em: với 1 shop / 4 hóa đơn, mọi mục ở lát 5 đều là làm trước nhu cầu. Thứ đáng làm ngay là lát 4a (đang có lỗi tiền ở 38.2) và mục 1; các mục còn lại nên đợi 1–2 tuần số dùng thật sau đợt thư.

## 40. Bản sửa Chính sách bảo mật + Điều khoản cho dữ liệu của Bán tại quầy / Công nợ — BẢN SOẠN để anh duyệt (04/12/2026; anh 03/12: "Để mai")

> **Em đọc văn bản luật (Luật 91/2025/QH15, NĐ 356/2025 — mục 16 dòng L9–L11), đây CHƯA phải ý kiến luật sư.** ⛔ Chưa sửa trang đang đăng, chưa commit, chưa push. Bản đang đăng: Chính sách bảo mật cập nhật 26/11/2026 (`hubsell-landing/src/app/privacy/page.tsx`), Điều khoản cập nhật 19/09/2026 (`…/terms/page.tsx`). Khi anh duyệt: sửa hai trang + đổi `updatedAt` + `PRIVACY_VERSION` / `TERMS_VERSION` ở `backend/src/lib/legal.ts`.

### 40.1 Chính sách bảo mật — 8 chỗ sửa

| # | Mục | Đoạn hiện tại | Đoạn đề xuất |
|---|---|---|---|
| P1 | 2 — vai trò Bên Xử lý | "…đối với dữ liệu người mua, dữ liệu KOC/đối tác, thông tin người mua yêu cầu xuất hóa đơn, nội dung chăm sóc khách hàng và video đóng hàng mà bạn đồng bộ, quay hoặc nhập vào hệ thống." | "…đối với dữ liệu người mua, **dữ liệu khách mua tại cửa hàng và sổ công nợ của họ**, dữ liệu KOC/đối tác, thông tin người mua yêu cầu xuất hóa đơn, nội dung chăm sóc khách hàng và video đóng hàng mà bạn đồng bộ, quay hoặc nhập vào hệ thống." |
| P2 | 3 — thêm một gạch đầu dòng sau "Dữ liệu bạn nhập vào" | (chưa có) | "**Khách mua tại cửa hàng và công nợ** (chỉ khi bạn dùng tính năng Bán tại quầy hoặc Công nợ): tên, số điện thoại và ghi chú về khách do bạn hoặc nhân viên của bạn tự nhập; các hóa đơn bán tại quầy của khách đó, phiếu trả hàng, số tiền còn nợ, các lần thu nợ, nợ đầu kỳ và điều chỉnh nợ do bạn ghi. Hubsell không tự thu thập dữ liệu này từ người mua và không liên hệ với họ. Dữ liệu này thuộc vai trò Bên Xử lý nêu tại mục 2." |
| P3 | 3 — "Dữ liệu bạn nhập vào" | "thông tin nhân viên, hồ sơ KOC/đối tác, giá vốn, chi phí vận hành, cấu hình thuế và thông tin đăng nhập dịch vụ hóa đơn điện tử của bạn (được mã hóa khi lưu)." | thêm vào cuối: "…; **tên, địa chỉ, số điện thoại cửa hàng in trên phiếu thanh toán và tài khoản ngân hàng nhận chuyển khoản của cửa hàng (ngân hàng, số tài khoản, tên chủ tài khoản) để tạo mã chuyển khoản cho khách quét. Hubsell không kết nối với ngân hàng của bạn và không giữ tiền của bạn.**" |
| P4 | 3 — quyền Camera của ứng dụng | "đọc mã vận đơn trên kiện hàng, và quay video đóng hàng khi bạn dùng tính năng Quay video đóng hàng." | "đọc mã vận đơn trên kiện hàng, **đọc mã vạch sản phẩm khi bán tại quầy**, và quay video đóng hàng khi bạn dùng tính năng Quay video đóng hàng." (câu "Hình ảnh dùng để đọc mã được xử lý ngay trên máy…" giữ nguyên — vẫn đúng) |
| P5 | 4 — mục đích | "…vận hành các tính năng bạn chủ động dùng (xử lý đơn, quảng cáo, hóa đơn, chăm sóc khách hàng, KOC/Affiliate, chương trình giới thiệu)." | "…(xử lý đơn, **bán tại quầy và ghi sổ công nợ**, quảng cáo, hóa đơn, chăm sóc khách hàng, KOC/Affiliate, chương trình giới thiệu)." Và thêm một câu vào đoạn cuối mục 4: "**Hubsell không dùng tên, số điện thoại khách mua tại cửa hàng của bạn để tiếp thị, và không cung cấp công cụ gửi tin nhắn hàng loạt tới danh sách khách đó.**" |
| P6 | 8 — thời hạn lưu, thêm một dòng | (chưa có) | "**Khách mua tại cửa hàng, hóa đơn bán tại quầy và sổ công nợ: lưu trong suốt thời gian bạn duy trì tài khoản (đây là sổ sách bán hàng và công nợ của bạn); bạn sửa được thông tin khách bất cứ lúc nào; xóa cùng tài khoản khi tài khoản bị xóa, trừ phần pháp luật về kế toán, thuế buộc giữ.**" |
| P7 | 9 — đoạn cuối | "Với dữ liệu người mua mà Hubsell chỉ là Bên Xử lý, yêu cầu của người mua được chuyển tới nhà bán hàng liên quan và Hubsell hỗ trợ nhà bán hàng thực hiện." | "Với dữ liệu người mua **và khách mua tại cửa hàng** mà Hubsell chỉ là Bên Xử lý, yêu cầu của **họ** được chuyển tới nhà bán hàng liên quan và Hubsell hỗ trợ nhà bán hàng thực hiện; **người mua tại cửa hàng muốn xem, sửa hoặc xóa thông tin của mình thì liên hệ chính cửa hàng đã ghi thông tin đó.**" |
| P8 | 12 + 15a | 12: "Dịch vụ dành cho cá nhân, hộ kinh doanh và doanh nghiệp đang bán hàng trên các sàn thương mại điện tử." · 15a: "…dữ liệu gian hàng do sàn cấp qua API sau ủy quyền, video đóng hàng khi shop dùng tính năng quay video…" | 12: "…đang bán hàng trên các sàn thương mại điện tử **hoặc tại cửa hàng**." · 15a: "…video đóng hàng khi shop dùng tính năng quay video, **thông tin khách mua tại cửa hàng và sổ công nợ do shop tự nhập**…" |

Cả phần mô tả `metadata.description` và ghi chú đầu tệp cũng thêm một dòng lịch sử phiên bản.

### 40.2 Điều khoản dịch vụ — 3 chỗ sửa

| # | Mục | Đoạn hiện tại | Đoạn đề xuất |
|---|---|---|---|
| T1 | 3 — mô tả dịch vụ, đoạn 1 | "…xử lý đơn và in vận đơn; đối soát dòng tiền và báo cáo lợi nhuận;…" | "…xử lý đơn và in vận đơn; **bán hàng tại cửa hàng và sổ công nợ khách hàng, nhà cung cấp;** đối soát dòng tiền và báo cáo lợi nhuận;…" |
| T2 | 3 — đoạn 2 | "Hubsell là công cụ hỗ trợ quản trị. Chúng tôi không phải sàn thương mại điện tử, không tham gia vào giao dịch mua bán giữa bạn và người mua, không phải đơn vị vận chuyển, tổ chức cung cấp dịch vụ hóa đơn điện tử hay đại lý thuế." | giữ nguyên, thêm: "**Hubsell không phải tổ chức trung gian thanh toán: tiền bán hàng tại cửa hàng đi thẳng từ người mua tới bạn; mã chuyển khoản hiển thị ở màn bán được tạo từ tài khoản ngân hàng do bạn khai. Phiếu thanh toán in từ Bán tại quầy không phải hóa đơn; việc lập hóa đơn theo quy định là nghĩa vụ của bạn.**" |
| T3 | 9 — dữ liệu bên thứ ba | "…(thông tin nhân viên, hồ sơ KOC/đối tác, thông tin người mua yêu cầu xuất hóa đơn, nội dung chăm sóc khách hàng), bạn bảo đảm đã có cơ sở pháp lý…" · và điều cấm "…dùng dữ liệu người mua ngoài mục đích thực hiện đơn hàng." | "…(thông tin nhân viên, hồ sơ KOC/đối tác, **tên, số điện thoại và công nợ của khách mua tại cửa hàng,** thông tin người mua yêu cầu xuất hóa đơn, nội dung chăm sóc khách hàng)…" · "…dùng dữ liệu người mua ngoài mục đích thực hiện đơn hàng**, giao dịch tại cửa hàng và theo dõi công nợ của chính giao dịch đó.**" |

### 40.3 Điểm anh cần biết trước khi duyệt

1. **Lời hứa phải khớp phần mềm:** P6 / P7 nói khách "sửa được", và người mua lẻ có quyền yêu cầu xóa qua shop — nhưng hiện **chưa có nút xóa / gộp khách** (giới hạn đã ghi ở mục 24.5; khách còn nợ hay đã có hóa đơn thì cũng không xóa trắng được vì là sổ sách). Vì vậy bản soạn KHÔNG viết "bạn xóa được từng khách". Nếu anh muốn hứa câu đó thì phải làm nút "ẩn danh khách" (xóa tên + số điện thoại, giữ số tiền) trước.
2. **Quy trình phiên bản:** mục 13 của chính sách hứa báo trước 15 ngày và "yêu cầu đồng ý lại" khi mở rộng mục đích xử lý. Thêm loại dữ liệu khách mua tại quầy có phải "mở rộng mục đích" không là chỗ cần luật sư; lần thêm video đóng hàng 22/11 đã làm thế nào thì nên làm y như vậy cho nhất quán (em chưa truy lại lần đó có hộp đồng ý lại hay không, ngoài hộp đồng ý riêng của tính năng video).
3. **Câu hỏi luật sư còn treo từ mục 16:** L11 (Hubsell có thuộc ngành "dịch vụ xử lý dữ liệu cá nhân" có điều kiện không) và câu 6 (ghi nợ dựa vào "thực hiện thỏa thuận" có đủ không) — bản sửa này không trả lời được hai câu đó.
4. Chân trang landing và mục pháp nhân: không đụng.

---

## 41. Màn chào khách mới: CHỌN "Bán trên sàn" hay "Bán tại cửa hàng" — lát 1 web (04/12/2026 chiều, anh Trung: "bây giờ đầu vào sẽ có 2 lựa chọn… Khách chọn cửa hàng thì sẽ đưa khách tới màn tổng kho để thêm sản phẩm… Khách chọn online thì tới màn liên kết shop như hiện tại" → "Chốt theo đề xuất" → "Em mở local lên. Nếu được thì làm hết để push luôn" → "Đối với khách đã dùng rồi thì thôi. chỉ áp dụng cho khách mới sau thời điểm push") — commit + push 04/12 chiều cùng mốc khách mới (41.6) và form gọn (41.7)

### 41.1 Vì sao làm và móng đã có gì

Trước lượt này, shop chưa có gian nào thì `AppShell` phủ màn "kết nối gian hàng" lên mọi trang; lối cho chủ cửa hàng chỉ là một dòng chữ nhỏ → `/pos` → "Bật Bán tại quầy" → "Thêm sản phẩm" (ba cú bấm, khó thấy). Móng của 03/12 (mục 22) đã đủ: `POST /api/pos/enable` tạo gian "Cửa hàng" (`isPos`, mỗi chủ shop một gian, không tính trần gói, gọi lại nhiều lần được) và gian đó mở cổng `requireChannel` cho Tổng kho. Nên lát này **không migration, không đổi đường máy chủ nào**.

### 41.2 Bốn điểm anh chốt (theo đề xuất của em)

| # | Điểm | Chốt |
|---|---|---|
| 1 | Thứ tự hai thẻ | "Bán trên sàn" đứng trước, hai thẻ to bằng nhau, cùng kiểu nút |
| 2 | Đích của "Bán tại cửa hàng" | Danh sách Tổng kho (`/products`), không vào thẳng form — để khách thấy cả nút Nhập Excel |
| 3 | Thư nhắc 24 giờ | Khách đã chọn cửa hàng nhận thư nhắc THÊM SẢN PHẨM, chỉ khi kho còn trống. **Thay lời chốt 03/12** ("shop chỉ bán quầy vẫn nhận thư nhắc nối sàn"). Thư chào viết lại cho cả hai nhóm |
| 4 | App mobile | Làm SAU (lát 2), chờ anh gọi |

### 41.3 Đã làm

- **Màn chọn** — `frontend/src/components/tour/onboarding-overlay.tsx` viết lại: câu hỏi "Bạn đang bán hàng ở đâu?", hai thẻ, mỗi thẻ MỘT nút ("Liên kết gian hàng" / "Thêm sản phẩm"), dòng "Bán cả hai nơi? Chọn một nơi để bắt đầu…". Nhân viên vẫn thấy thẻ cũ (nhờ chủ shop), có nút "Mở Bán tại quầy" nếu được quyền. Bật gian hỏng thì màn giữ nguyên, hiện câu báo, bấm lại được.
- **Nối dây** — `shell/app-shell.tsx`: "cửa hàng" = `enablePos()` → `router.replace("/products")` → đọc lại `/me`; "sàn" = `/channels` như cũ.
- **Lựa chọn KHÔNG lưu cột riêng:** "đã chọn cửa hàng" = shop có gian `isPos`. Chọn sàn rồi bỏ dở thì quay lại vẫn thấy màn chọn. Muốn đo thì đếm gian quầy / gian sàn.
- **Tổng kho trống** — `app/products/page.tsx`: shop chưa có gian sàn không còn thấy câu sai "Vào Sản phẩm trên sàn bấm Đồng bộ từ sàn"; thay bằng "Tổng kho chưa có sản phẩm nào" + nút "Tạo sản phẩm" + "Nhập Excel" + lối sang Bán tại quầy và Kênh bán. Shop có gian sàn: khối cũ giữ nguyên.
- **Câu chữ đúng với form:** form lưu vào Tổng kho đòi tên + mã SKU + giá bán, nên mọi chỗ ghi "(tên, mã SKU, giá bán, số lượng)" — sửa cả `pos/pos-empty-state.tsx`.
- **Dải mời nối sàn** `shell/pos-only-shop-band.tsx`: chữ `sky-900` không được lật màu ở nền tối nên gần như không đọc được (lỗi có từ 03/12, lộ ra khi soi lượt này) → đổi sang `sky-800`.
- **Thư** — `services/customer-mails.ts`: thư chào nêu hai lối, nút mở trang chủ app (không còn `/channels`); thêm mẫu `storeReminderEmailHtml` + `sendStoreReminderMail` (tiêu đề "Còn một bước nữa là lên được hóa đơn đầu tiên", nút "Thêm sản phẩm" → `/products`).
- **Worker** — `workers/onboarding-reminder.ts`: `reminderFor` + `splitByMail` chia mỗi trang khách bằng hai câu hỏi theo lô (không vòng lặp từng khách): chưa có gian quầy → thư nhắc nối gian (như cũ); có gian quầy + kho trống → thư nhắc thêm sản phẩm; có gian quầy + đã có sản phẩm (kể cả đã ngừng bán) → không gửi, không giành vé. Hai loại thư dùng CHUNG một vé của mốc nên một khách không nhận cả hai.

### 41.4 Đã kiểm / chưa kiểm

- **Đã chạy đúng luồng khách trên máy local** bằng ba tài khoản thử đăng ký qua form thật: màn chọn hiện ngay sau đăng ký → "Bán trên sàn" sang `/channels`, rời đi thì màn chọn hiện lại → "Bán tại cửa hàng" gọi `/api/pos/enable` 200, vào Tổng kho với khối trống mới → tạo một sản phẩm ("Chỉ lưu vào Tổng kho") → sản phẩm hiện ở Tổng kho và ở lưới `/pos`.
- **Soi màn:** màn chọn ở 1440, 375, 320 (không cắt đầu, không cuộn ngang) + nền tối thật; Tổng kho trống ở 1280 / 1440 / 1700 / 375 + nền tối.
- **Test:** `customer-mails.test.ts` + `onboarding-reminder-db.test.ts` 35 / 35 đạt (3 ca chạy trên DB local); `tsc` sạch cả backend lẫn frontend; eslint các tệp frontend đã sửa sạch.
- **CHƯA (lúc viết mục này):** chưa thư nào gửi thật (push backend = worker tự gửi theo luật mới từ lượt chạy kế); app mobile chưa đụng. Kết quả kiểm sau push ghi ở `PROGRESS.md` phiên 04/12 chiều.

### 41.5 Điểm em thấy, chưa làm (chờ anh)

1. ~~Form tạo sản phẩm quá nặng với chủ cửa hàng~~ — ĐÃ LÀM cùng ngày, xem 41.7.
2. **App mobile (lát 2):** khách chỉ bán cửa hàng mở app vẫn gặp thẻ "Chưa có gian hàng nào → Liên kết gian hàng ngay"; app chưa gọi `/pos/enable`, chưa tạo được sản phẩm kho.
3. Shop mà mọi sản phẩm đều đã ngừng bán sẽ thấy khối "Tổng kho chưa có sản phẩm nào" ở bộ lọc Đang bán — giống hành vi trước đây, chưa đổi.
4. Hai chỗ khác cũng dùng chữ `sky-900` trên nền `sky-50` không có màu tối riêng: `ads/shopee-assistant-panel.tsx` ~dòng 417 và `ads/shopee-gms-panel.tsx` ~dòng 190 — chưa soi, chưa sửa (ngoài luồng này).

### 41.6 Mốc "khách mới" — chỉ áp cho tài khoản đăng ký sau lúc push (04/12/2026 ~13:25, anh Trung: "Đối với khách đã dùng rồi thì thôi. chỉ áp dụng cho khách mới sau thời điểm push")

- **Một nguồn:** `backend/src/lib/onboarding-choice.ts` — `onboardingChoiceFrom()` (mặc định **13:30 ngày 04/12/2026 giờ Việt Nam**, là giờ đặt mã ngay trước khi push, không phải số của bên thứ ba; dời bằng env `ONBOARDING_CHOICE_FROM`, không cần deploy mã) và `seesOnboardingChoice(ngày đăng ký của CHỦ SHOP)`.
- **Màn chào:** `GET /api/auth/me` trả thêm `onboardingChoice`. Nhân viên đăng nhập thì tính theo ngày đăng ký của chủ shop. `AppShell` truyền `choice` cho `OnboardingOverlay`: `true` → màn hai lựa chọn; `false` (chủ shop cũ, hoặc máy chủ bản cũ chưa trả trường này) → thẻ "Liên kết gian hàng ngay" y như trước, kèm dòng nhỏ "Chỉ bán tại cửa hàng? Mở Bán tại quầy".
- **Thư nhắc 24 giờ:** `splitByMail(page, choiceFrom)` chỉ coi là "đã chọn cửa hàng" khi chủ shop đăng ký từ mốc. Chủ shop đăng ký trước mốc mà còn trong cửa sổ nhắc → luật cũ: thư nhắc nối gian, kể cả khi đã có gian "Cửa hàng". Sau hai ngày kể từ mốc thì mọi khách trong cửa sổ đều là khách mới.
- **Thư chào:** chỉ gửi lúc đăng ký nên tự nó đã là "khách mới sau khi push".
- **KHÔNG theo mốc (áp cho mọi shop chưa có gian sàn):** khối trống mới của Tổng kho (sửa câu sai "Đồng bộ từ sàn"), form gọn ở 41.7, màu chữ dải mời nối sàn ở nền tối. Đây là sửa lỗi / làm gọn, không đổi lối đi của khách cũ.
- **Ý em đã nêu với anh:** tài khoản cũ chưa nối gian chính là nhóm rụng ở màn "phải liên kết shop"; cho họ thấy màn chọn có thể kéo lại một phần. Anh chốt chỉ khách mới → làm đúng vậy. Muốn mở cho cả khách cũ: đặt env `ONBOARDING_CHOICE_FROM` về một ngày trong quá khứ.
- **Test:** `lib/__tests__/onboarding-choice.test.ts` (5 ca), thêm 1 ca vào `onboarding-reminder-db.test.ts` (khách trước mốc có gian Cửa hàng → nhóm nối gian), thêm 3 dòng kiểm cờ `/me` vào `routes/__tests__/pos-http-db.test.ts` (chủ shop mới, chủ shop cũ, nhân viên của chủ shop cũ).
- **Soi local:** tài khoản thử C (đăng ký 13:05, trước mốc) thấy màn cũ; tài khoản thử D (13:37, sau mốc) thấy màn chọn.

### 41.7 Form gọn "Thêm sản phẩm" cho shop chưa có gian sàn (04/12/2026, anh Trung: "Nếu được thì làm hết để push luôn")

- **Khi nào hiện:** trang `/products/new` của shop KHÔNG có gian sàn nào đang hoạt động (danh sách `GET /api/sao-chep-san-pham/channels` rỗng — máy chủ đã bỏ gian "Cửa hàng"). Shop có gian sàn: form đủ chuẩn ba sàn + bước chọn gian đích y như cũ (đã soi lại bằng một gian sàn giả tạm trên local rồi gỡ).
- **Hỏi gì:** tên, mã SKU, số lượng tồn, giá bán, giá vốn (người thấy tài chính), phân loại (không bắt buộc), ảnh (không bắt buộc). MỘT nút "Lưu sản phẩm". Ẩn: mô tả, ảnh mô tả, vận chuyển, thẻ "Đạt chuẩn sàn", mục lục, bước chọn gian đích, mọi chữ về sàn. Không gọi kiểm chuẩn sàn.
- **Cách làm:** không viết form thứ hai. `ManualProductForm` thêm `mode="store"` — cùng state, cùng payload, cùng đường `POST /warehouse-only`, **cùng luật mã SKU 6–50 ký tự** (giữ lời anh "chuẩn SKU từ đầu thì sau này nối thuận tiện": sau này nối sàn không phải đặt lại mã). Khối soạn nhóm phân loại tách thành một biến dùng chung cho hai bố cục. `ManualVariantTable` thêm `includeLabel` ("Tạo" thay "Đăng"). `ManualCreatePage` chờ biết shop thuộc loại nào rồi mới vẽ tiêu đề + form (không nháy form nặng rồi đổi).
- **Không đổi máy chủ.**
- **Soi local (tài khoản thử D):** mã ngắn `AO01` → dưới ô báo "Mã cần ít nhất 6 ký tự"; mã đã có → "Đã có ở Tổng kho"; thêm nhóm Màu (Đen, Trắng) → bảng tự sinh `AOTHUN01-DEN` / `AOTHUN01-TRANG`; lưu → `POST /warehouse-only` 201, về Tổng kho thấy 1 sản phẩm 2 phân loại, tồn 24. Soi 1280 / 1440 / 375 + nền tối: không cuộn ngang.
- **Chưa làm:** nút "Lưu và thêm tiếp" (giữ luật một nút); ô số chưa có dấu chấm nghìn (form gốc cũng vậy).

## 42. Màn chọn "Bán trên sàn" / "Bán tại cửa hàng" trên APP + thêm sản phẩm ngay trên app — lát 2 (04/12/2026 chiều, anh Trung: "Làm lát 2 app") — ĐÃ PUSH `556d9fce` + ĐÃ OTA runtime 1.6.1 (14:16 04/12, anh: "Push + OTA"); CHƯA thử máy thật

> **Lên khách 04/12/2026:** commit `556d9fce` 14:06, push master ~14:10, OTA kênh production runtime 1.6.1 lúc 14:16 — nhóm `859d7db4-1399-4f0a-81e9-4a727f8c9ab0` (iOS + Android), đẩy từ cây sạch tạm (worktree thưa + junction `node_modules`) vì `hubsell-mobile` trong cây chính còn thay đổi Apple IAP / chống văng chưa commit. Trước khi đẩy đã kiểm prod: `POST /api/pos/enable`, `POST /api/sao-chep-san-pham/warehouse-only`, `GET /api/auth/me` đều có (trả 401 khi không đăng nhập; đường giả trả 404). Máy chủ không đổi nên `/health` vẫn ghi `d1594260` lúc đẩy — không ảnh hưởng. Rút lại: `npx eas-cli update:republish --channel production` chọn nhóm `f6760ece`. **Chưa thử trên máy thật / máy ảo** — mục 42.3 còn nguyên phần CHƯA kiểm.

### 42.1 Vì sao

Sau lát 1 (mục 41) web đã có màn chọn, nhưng khách mới mở APP vẫn gặp thẻ "Chưa có gian hàng nào → Liên kết gian hàng ngay". Khách chỉ bán cửa hàng không có lối đi trên app: app chưa gọi `POST /api/pos/enable`, và Kho › Tồn kho trống chỉ bảo "mở Hubsell trên máy tính để tạo sản phẩm".

### 42.2 Đã làm (chỉ app, MÁY CHỦ KHÔNG ĐỔI — dùng cờ và đường đã có từ lát 1)

- **Màn chọn ở Tổng quan** (`components/OnboardingChoice.tsx`, gắn ở nhánh "chưa có gian" của `screens/OverviewPage.tsx`): câu hỏi "Bạn đang bán hàng ở đâu?" + hai thẻ ngang hàng, "Bán trên sàn" đứng trước, mỗi thẻ một nút (cùng chữ với web). Điện thoại hẹp nên hai thẻ xếp DỌC.
  - "Liên kết gian hàng" → màn nối gian `/channels` có sẵn.
  - "Thêm sản phẩm" → `POST /api/pos/enable` (bật gian "Cửa hàng") → sang Kho › Tồn kho; Tổng quan tự tải lại phía sau nên quay về đã là trang số liệu. Bật hỏng → báo ngay dưới hai thẻ, bấm lại được.
- **Ai thấy màn chọn:** đúng luật của web (41.6) — chủ shop đăng ký từ mốc 13:30 04/12/2026. App đọc cờ `onboardingChoice` của `/api/auth/me`, chỉ hỏi khi shop đang ở trạng thái chưa có gian và hỏi một lần. Chủ shop cũ, nhân viên, máy chủ cũ chưa có cờ, hỏi `/me` hỏng → giữ nguyên thẻ cũ "Chưa có gian hàng nào".
- **Màn "Thêm sản phẩm" trên app** (`screens/ProductNewScreen.tsx`, đường `/product-new`): bản gọn của form web (41.7) — tên, mã SKU, giá bán, số lượng tồn, giá vốn (người thấy tài chính); MỘT nút "Lưu sản phẩm". Cùng đường `POST /api/sao-chep-san-pham/warehouse-only`, cùng luật: ba ô bắt buộc là tên / mã SKU / giá bán > 0, mã SKU 6–50 ký tự, không trùng mã đã có. Lỗi hiện ngay dưới ô (lỗi trùng mã của máy chủ cũng nằm dưới ô mã). Lưu xong đóng màn, Tồn kho tự tải lại + báo "Đã thêm … vào kho". Luật ô nhập + thân gửi ở tệp thuần `lib/product-new.ts`.
  - **KHÔNG có trên app:** phân loại (màu, cỡ), ảnh sản phẩm, nhập Excel, sao chép từ sàn — cuối form và ô trống của kho nói rõ làm trên máy tính (chỉ là chữ, không mở link web — Apple 3.1.1).
- **Kho › Tồn kho** (`screens/StockPage.tsx`): kho trống + người có quyền → ô trống mới có nút to "Thêm sản phẩm" (trước đó: chỉ bảo mở máy tính); kho đã có hàng → nút nhỏ "＋ Thêm" cạnh dòng đếm. Người không có quyền tạo sản phẩm giữ nguyên ô thông báo cũ.
- **Cửa quyền:** `accessOf(...).productCreate` = chủ shop hoặc lá `operations.copy-listing` (đúng cửa của đường máy chủ, như nút "Tạo sản phẩm" của web); màn bọc `RequireAccess`. Nút hiện cho MỌI shop có quyền (cả shop đã nối sàn) — form chỉ ghi vào Tổng kho, không đăng lên gian nào.
- **Sửa một ca bắt được lúc chạy thử:** chủ shop mới ghé tab Kho lúc chưa có gian (máy chủ báo "cần kết nối gian hàng"), về Tổng quan chọn cửa hàng rồi được đưa lại Kho — câu lỗi cũ nằm lì vì màn không tải lại. Nay Tồn kho tải lại khi quay về màn mà đang đứng ở câu lỗi (và khi vừa thêm sản phẩm); còn lại quay về màn không gọi máy chủ như cũ.

### 42.3 Đã kiểm / chưa kiểm

- **Đã kiểm:** `tsc` app sạch; 280 test thuần của app đạt (thêm `product-new.test.ts` 12 ca: luật ô, thân gửi, dấu "vừa thêm", cửa quyền); eslint các tệp đụng tới không phát sinh lỗi mới (3 lỗi nền có sẵn).
- **Chạy thử trên máy local, bản GIẢ LẬP WEB của app** (cổng 8081 → máy chủ local 4010), bốn tài khoản thử `thu-app-chon-1204f…i@hubsell.test`:
  - F (mới): màn chọn → "Thêm sản phẩm" → `/pos/enable` 200 → Kho trống có nút → form: bấm lưu khi trống (báo đúng ô), mã có dấu cách (tự bỏ), lưu 201 → danh sách có món; món thứ hai trùng mã → lỗi dưới ô mã; đổi mã → lưu, có dòng báo; Kho › Bán tại quầy › Bán hàng thấy cả hai món; Tổng quan thành trang số liệu.
  - G (mới): "Liên kết gian hàng" → màn Gian hàng; ghé Kho trước (câu lỗi) rồi chọn cửa hàng → Kho tự tải lại ra ô trống.
  - H (lùi ngày đăng ký về 01/10): giữ thẻ cũ "Chưa có gian hàng nào".
  - Soi 390 px + 320 px, nền sáng + nền tối.
- **CHƯA kiểm:** máy thật / máy ảo (bàn phím che ô nhập ở form, cỡ chữ máy lớn 1,2×, rung phản hồi); ca bật gian hỏng do mất mạng (chỉ đọc mã); nhân viên chưa có gian; checklist DUA-APP mục 9 chưa chạy (chưa có lệnh build / OTA).

### 42.4 Điểm em thấy, chưa làm (chờ anh)

1. Món hàng của shop chỉ bán cửa hàng vẫn mang dòng vàng "Chưa liên kết gian hàng" ở Tồn kho (chữ có sẵn, viết cho shop bán sàn) — với khách chọn cửa hàng là nhiễu. Ẩn được nhưng màn phải biết shop có gian sàn hay không (thêm một lượt gọi).
2. Chủ shop mới chưa chọn gì mà bấm thẳng tab Kho / Đơn hàng thấy câu máy chủ "Bạn cần kết nối ít nhất một gian hàng…" — câu này dùng chung web + app, viết từ lúc chưa có lối cửa hàng.
3. Form app chưa có ảnh và phân loại (làm trên web).
4. OTA: chỉ đổi mã JS, không gói native mới → đi OTA runtime 1.6.1 được; máy chủ đã có cờ từ `d1594260`. Chờ anh bảo.

## 43. Nợ đầu kỳ NHÀ CUNG CẤP — phương án + ĐÃ LÊN PROD 06/12 23:18 (`916d5fa3`), chưa nhìn màn prod (06/12/2026, anh Trung: "khách muốn thêm công nợ nhà cung cấp sẵn thì làm thế nào? Có trước khi dùng phần mềm" → "Lên phương án thiết kế đi em" → "Duyệt, làm đi")

### 43.1 Hiện trạng (đã đọc mã 06/12, đừng đọc lại)

- Nợ khách: có **Ghi nợ đầu kỳ** (`customer_debt_entries.kind = OPENING`, mục 24). Nợ nhà cung cấp: **không có** — nợ chỉ là đuôi của phiếu nhập (`stock_vouchers.paidAmount / debtAmount`, kho mục 8). Dòng "Nợ đầu kỳ … cho cả khách và NCC" ở bảng mục 18 mới làm nửa khách.
- Mọi con số "còn nợ nhà cung cấp" trên web đều đọc MỘT chỗ: `stock_vouchers` có `type = IMPORT`, `supplierId` khác rỗng, `debtAmount > 0` — `GET /api/inventory/suppliers` (cột Còn nợ + `totalDebt`), `GET /api/inventory/vouchers` (`debt=1`, `debtSummary`), tab Nợ nhà cung cấp của màn Công nợ, tab Nhà cung cấp + Phiếu kho của Tổng kho. Trả tiền = `POST /vouchers/:id/payments` (khóa dòng phiếu, không cho trả quá số còn nợ).
- App mobile không đọc phiếu kho / nợ nhà cung cấp (không tệp nào trong `hubsell-mobile/src` gọi).
- Cách tạm đang chỉ cho khách: lập phiếu nhập tồn đầu của nhà đó, chọn "Trả một phần" sao cho còn nợ = nợ cũ. Hỏng khi đã nhập tồn rồi (cộng tồn hai lần) hoặc nợ lớn hơn giá trị hàng đang tồn.

### 43.2 Ba hướng đã cân

| Hướng | Cách | Được | Mất |
|---|---|---|---|
| **A (chọn)** | Khoản nợ đầu kỳ là MỘT CHỨNG TỪ trong `stock_vouchers`, không có dòng hàng, mang cột phân loại mới | Không bảng mới; mọi tổng nợ, tab, hộp Trả tiền, xóa lần trả chạy sẵn, không thể lệch số giữa hai màn; sau này làm "trả một cục, tự gạt phiếu cũ trước" chỉ duyệt một danh sách | Bảng "phiếu kho" chứa một loại chứng từ không phải kho → phải chặn 3 chỗ (43.3) |
| B | Sổ nợ nhà cung cấp riêng kiểu sổ nợ khách (dòng sổ + bảng phân bổ), trả vào tổng nợ | Đúng mô hình đối thủ (KiotViet, Sapo), có điều chỉnh, có số dư từng dòng | Phải chuyển nợ đang nằm trên phiếu nhập sang sổ mới hoặc chạy hai nguồn song song; đổi cả hộp Trả tiền; gấp ~5 lần công, không cần cho yêu cầu này |
| C | Bảng nhỏ `supplier_opening_debts` + đường trả riêng | Tên bảng sạch | Mọi chỗ cộng nợ phải cộng HAI nguồn (4 chỗ máy chủ) + hộp trả thứ hai → đúng kiểu "hai màn hai con số" đã tránh từ 08/11 |

Em chọn A. Hướng B để dành cho lúc khách thật sự cần trả một cục cho nhà cung cấp (đã ghi là điểm yếu ở mục 5); khi đó A không cản đường vì mọi chứng từ phải trả đã nằm chung một bảng.

### 43.3 Dữ liệu + máy chủ

- **Migration (một cột, không bảng mới, không cần RLS mới):** `stock_vouchers.kind TEXT NOT NULL DEFAULT 'STOCK'` — giá trị thứ hai `'OPENING_DEBT'`. Thêm cột có mặc định hằng = chỉ sửa siêu dữ liệu, không viết lại bảng.
- **Một khoản nợ đầu kỳ =** một dòng `stock_vouchers`: `kind = OPENING_DEBT`, `type = IMPORT`, `lineCount = 0`, `totalQuantity = 0`, `lines = []`, `totalCost = số nợ`, `paidAmount = 0`, `debtAmount = số nợ`, `supplierId` + `supplierName`, `reason` = ghi chú (rỗng thì "Nợ đầu kỳ"), `createdAt` = ngày phát sinh khách chọn (không được ở tương lai), số chứng từ `DK-yyMMdd-XXXX`. KHÔNG ghi `purchase_lines`, KHÔNG ghi sổ kho, KHÔNG đẩy tồn → tồn kho, giá vốn, báo cáo nhập hàng, Báo cáo dòng tiền không đổi một số nào.
- **Một nhà cung cấp ghi được nhiều khoản** (mỗi hóa đơn giấy cũ một khoản, ghi chú số hóa đơn) — giống bên khách.
- **Đường mới** (`routes/inventory-suppliers.ts`, chỉ `canSeeFinancials`; thêm vào `lib/supplier-debt-gate.ts` để người chỉ có lá `finance.debts` gọi được):
  - `POST /api/inventory/suppliers/opening-debt { supplierId | supplierName, amount, date?, note?, clientRef }` — nhà cung cấp chưa có thì tạo tại chỗ bằng `resolveSupplier` sẵn có (không phải mở thêm `POST /suppliers` cho lá tài chính). Số tiền dùng `parsePaymentAmount` (số nguyên > 0, trần 10 tỷ như một lần trả), ngày dùng `parseDocDate` của sổ nợ khách.
  - **Chống ghi hai lần:** id chứng từ suy ra từ `ownerId + clientRef` (băm) → bấm đúp / gửi lại đụng khóa chính, máy chủ trả lại đúng chứng từ lần đầu (`replayed`), không cần cột hay chỉ mục mới.
  - `DELETE /api/inventory/vouchers/:id/opening-debt` — xóa khoản ghi nhầm, CHỈ khi chưa có lần trả nào (có rồi → 400 "xóa các lần trả trước", cùng luật với bỏ nhà cung cấp khỏi phiếu). Ghi sai số tiền = xóa rồi ghi lại; không có nút sửa.
- **Ba chỗ phải chặn** (vì chứng từ không có dòng hàng):
  1. `PATCH /vouchers/:id` (sửa nhà cung cấp / giá nhập) tính lại giá trị từ các dòng → sẽ ra 0 và xóa sạch nợ. Chứng từ `OPENING_DEBT` → 400.
  2. `GET /vouchers`: trả thêm `kind`; người không thấy tài chính không thấy chứng từ `OPENING_DEBT`; lọc `type=IMPORT` (chip "Phiếu nhập") chỉ lấy `kind = STOCK`.
  3. Bản in `/print/stock-voucher/[id]`: chứng từ `OPENING_DEBT` không in (bảng hàng rỗng) — hiện một câu thay cho trang in.
- Trả tiền, xóa lần trả, tổng nợ theo nhà, `debtSummary`: **không sửa dòng nào** — chứng từ mới đã thỏa đúng điều kiện đang lọc.

### 43.4 Màn — khách gặp gì

1. **Quản lý Tài chính › Công nợ › tab "Nợ nhà cung cấp":** nút **Ghi nợ đầu kỳ** trên đầu tab, cạnh ô tìm (bảng chỉ hiện nhà đang nợ nên nút không thể nằm trên dòng). Màn rỗng thêm câu "Đã nợ nhà cung cấp từ trước khi dùng Hubsell? Bấm Ghi nợ đầu kỳ."
2. **Hộp "Ghi nợ đầu kỳ nhà cung cấp"** (khuôn `DebtDocDialog` bên khách): Nhà cung cấp (`SupplierPicker` của phiếu nhập — tìm trong danh sách hoặc gõ tên mới, không dùng `<select>` vì tới 500 nhà) · Số tiền (`CurrencyInput`) · Ngày phát sinh (≤ hôm nay) · Ghi chú. Dưới ô tiền: "Sau khi ghi, shop nợ <tên> X." Một dòng nhỏ: "Không cộng tồn kho, không đổi giá vốn."
3. **Sau khi ghi:** nhà cung cấp hiện trong bảng; mở ra thấy khoản `DK-…` mang nhãn **Nợ đầu kỳ** cạnh các phiếu nhập còn nợ, dòng chữ "Nợ đầu kỳ X · đã trả Y · Còn nợ Z", nút **Trả tiền** mở đúng hộp trả tiền đang có. Tiêu đề cột "Phiếu còn nợ" → "Khoản còn nợ".
4. **Hộp trả tiền** với chứng từ nợ đầu kỳ: tiêu đề "Trả nợ đầu kỳ `DK-…`", ô "Giá trị phiếu" → "Nợ đầu kỳ", thêm nút **Xóa khoản nợ này** (chỉ khi chưa có lần trả, hỏi lại một bước).
5. **Tổng kho:** tab Nhà cung cấp tự cộng khoản đầu kỳ vào cột Còn nợ (không sửa gì). Tab Phiếu kho: chứng từ hiện với nhãn loại **Nợ đầu kỳ**, cột Số mã / Số lượng để "—", không nút sửa, không nút in, bấm dòng mở hộp trả tiền — để chip "Còn nợ NCC · n" đếm bao nhiêu thì bảng hiện bấy nhiêu. KHÔNG thêm nút ghi nợ đầu kỳ bên Tổng kho.

### 43.5 Ngoài phạm vi lát này

Điều chỉnh tăng / giảm nợ nhà cung cấp · trả một cục tự phân bổ · bản in · app mobile · nhập nợ đầu kỳ hàng loạt bằng Excel. Trả tiền nhà cung cấp vẫn KHÔNG vào Báo cáo dòng tiền (anh chốt 08/11) — lát này không đụng số tài chính nào nên không cần mô phỏng trước / sau.

### 43.6 Kiểm khi làm

- Test trên database: ghi → tổng nợ nhà tăng đúng; gửi lại cùng `clientRef` không ghi thêm; trả một phần / trả đủ / trả quá (400); xóa khi đã có lần trả (400) và khi chưa có (mất khỏi tổng); `PATCH /vouchers/:id` bị chặn; người chỉ có lá `finance.debts` ghi được, người có lá kho mà không thấy tài chính bị 403 và không thấy chứng từ trong Phiếu kho; tồn kho + `purchase_lines` + sổ kho không đổi.
- Web: `tsc`, eslint, `npm run build`; soi local tab Nợ nhà cung cấp + Phiếu kho + hộp ở 1280 → 1700, sáng + tối, tên nhà cung cấp 60 ký tự, số 10 chữ số; gửi ảnh theo trình tự khách gặp.

### 43.7 Ba điểm đã chốt (anh Trung 06/12: "Duyệt, làm đi" — nhận cả ba đề xuất)

1. Khoản nợ đầu kỳ **có hiện trong Tổng kho › Phiếu kho**, nhãn riêng "Nợ đầu kỳ".
2. Ghi sai số tiền: **xóa rồi ghi lại**, không có nút sửa.
3. Đầu số chứng từ **`DK-`** (đầu kỳ).

### 43.8 ĐÍNH CHÍNH — điểm "Tổng phải trả lệch nhà đã ngừng dùng" em nêu lúc trình phương án là SAI

Lúc đọc em chỉ nhìn máy chủ (danh sách mặc định bỏ nhà ngừng dùng) mà chưa nhìn hàm gọi phía web. `fetchSuppliers` trong `frontend/src/lib/api.ts` LUÔN gửi `includeInactive=1` → tab Nợ nhà cung cấp vẫn hiện nhà đã ngừng dùng nếu còn nợ, tổng và các dòng khớp nhau. Không có gì phải sửa.

### 43.9 ĐÃ LÀM (06/12/2026 tối — commit `916d5fa3`, push 23:16, lên prod 23:18)

> **Lên prod (anh: "Push luôn"):** 23:18:47 backend Render `/health` trả `916d5fa3` (máy chủ chỉ lên sau `prisma migrate deploy` → cột `kind` đã vào prod, suy ra, chưa nhìn thẳng database); hai đường mới trả 401 khi chưa đăng nhập; 23:19 gói mã `/finance/debts` trên `app.hubsell.vn` có `suppliers/opening-debt`. CHƯA đăng nhập nhìn màn prod, chưa ghi thử khoản nào trên prod.

**Máy chủ**
- Migration `20261206120000_stock_voucher_kind`: `stock_vouchers.kind TEXT NOT NULL DEFAULT 'STOCK'` (đã áp vào database local bằng `prisma db execute`; prod sẽ nhận khi deploy).
- `lib/stock-voucher.ts`: hằng `VOUCHER_KIND_STOCK` / `VOUCHER_KIND_OPENING_DEBT`, `openingDebtCode` (`DK-yyMMdd-XXXX`), `openingDebtVoucherIds` (3 id suy ra từ chủ shop + khóa chống bấm đúp — id thứ hai, thứ ba chỉ dùng khi 4 ký tự cuối đụng số chứng từ khác cùng ngày), `parseOpeningDebtInput`.
- `routes/inventory-suppliers.ts`: `POST /suppliers/opening-debt` (201; gửi lại cùng khóa → 200 `replayed`, không tạo thêm nhà cung cấp), `DELETE /vouchers/:id/opening-debt` (400 khi đã có lần trả hoặc khi là phiếu nhập kho thật), `PATCH /vouchers/:id` từ chối chứng từ nợ đầu kỳ.
- `routes/inventory.ts`: `GET /vouchers` + `GET /vouchers/:id` trả thêm `kind`; có lọc loại (`type=`) hoặc người không thấy tài chính → chỉ `kind = STOCK`; người không thấy tài chính mở thẳng chứng từ nợ đầu kỳ → 404.
- `lib/supplier-debt-gate.ts`: thêm hai đường mới cho lá `finance.debts`.
- Trả tiền / xóa lần trả / tổng nợ theo nhà / `debtSummary`: không sửa dòng nào.

**Web**
- `components/finance/debts/supplier-opening-debt-dialog.tsx` (mới) + nút **Ghi nợ đầu kỳ** ở `supplier-debts-tab.tsx`; ghi xong tự mở dòng nhà cung cấp vừa ghi. Cột "Phiếu còn nợ" → "Khoản còn nợ".
- `suppliers/supplier-payment-dialog.tsx`: chứng từ nợ đầu kỳ đổi tiêu đề / nhãn, hiện ghi chú, thêm **Xóa khoản nợ này** (hai bước, chỉ khi chưa có lần trả).
- `products/stock-voucher-table.tsx`: nhãn loại "Nợ đầu kỳ", Số mã / Số lượng "—", không nút sửa / in, bấm dòng mở hộp trả tiền.
- `app/print/stock-voucher/[id]/page.tsx`: chứng từ nợ đầu kỳ hiện một câu chỉ đường, không mở hộp in.
- `suppliers/supplier-picker.tsx`: thêm tham số `newHint` (câu dưới ô khi gõ tên mới).

**Đã kiểm**
- Test: `routes/__tests__/supplier-opening-debt-http-db.test.ts` (6 ca trên database: quyền; ghi + gửi lại cùng khóa + kho / `purchase_lines` không đổi; danh sách + chi tiết; chặn sửa phiếu; trả một phần / trả quá / xóa khi có lần trả / xóa được sau khi gỡ lần trả; phiếu nhập thật không xóa được) + 5 ca hàm thuần trong `lib/__tests__/stock-voucher.test.ts`. Chạy nhóm kho / phiếu / nhà cung cấp / công nợ: 9 tệp, 91 ca đạt. CHƯA chạy toàn bộ bộ test backend.
- `tsc` hai phía sạch; eslint web sạch trên tệp đụng tới (backend không có cấu hình eslint); `npm run build` backend + `next build` web chạy qua.
- Soi local (tài khoản reviewer "Hubsell Demo Store", backend :4010, web :3010): màn rỗng → hộp ghi (tên nhà cung cấp 59 ký tự gõ mới, số 9.876.543.210) → dòng `DK-…` hiện ngay dưới nhà cung cấp cùng một phiếu nhập còn nợ và một khoản đã trả một phần; hộp trả tiền của khoản đã trả một phần (không có nút xóa) và khoản chưa trả (có nút xóa); xóa hai bước trên Phiếu kho → chip "Còn nợ NCC" 4 → 3; trang in ra câu chỉ đường; chọn nhà có sẵn trong hộp → câu "sau khi ghi" cộng đúng nợ cũ. Đo ô tràn ở 1280 / 1440 / 1700: không có; chế độ tối (nút thật) ở 1700: bảng + hộp đọc được.
- **Chưa kiểm:** tài khoản kế toán chỉ có lá `finance.debts` và nhân viên kho trên GIAO DIỆN (máy chủ đã có test); cỡ điện thoại; prod.

**Dữ liệu mẫu trên database local:** ĐÃ DỌN 06/12 ~23:35 (anh: "Dọn đi"): xóa 3 chứng từ, 1 lần trả, 2 nhà cung cấp mẫu ở shop "Hubsell Demo Store" trên database local; tắt hai máy chủ local :4010 / :3010.
