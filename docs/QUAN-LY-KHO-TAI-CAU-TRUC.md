# Quản lý Kho — tái cấu trúc để dễ dùng (bắt đầu 05/11/2026)

> Anh Trung 05/11/2026: "Đa số khách đang cảm thấy giao diện khó dùng… phần kho sẽ là phần giữ chân doanh nghiệp lớn."
> Tệp này là sổ của đợt nâng cấp: mỗi lát làm gì, cái gì tạm ẩn chờ quyết, và kiến trúc thông tin em đề xuất cho các lát sau.
> Mô hình kho (1 SKU kho ↔ N gian, Có thể bán, đẩy tồn) KHÔNG đổi — xem memory `hubsell-inventory-sync` và [VI-TRI-CHUA-HANG.md](VI-TRI-CHUA-HANG.md).

## 0. Nguyên tắc anh Trung chốt 05/11/2026 (đọc trước mọi lát sau)

> Anh: "Việc nối kho là việc của khách, khách không làm thì khách chịu. Việc của mình là **chuẩn hóa sản phẩm**: khách không quen quản lý SKU
> nên đăng lên sàn thường không có SKU, nên hai đường Tạo sản phẩm và Sao chép từ sàn đều **bắt buộc bổ sung SKU chuẩn**. Đặc biệt là để khách
> bán offline tại cửa hàng, xuất kho ra ngoài vẫn được **trừ tồn lên sàn**."

Hệ quả cho thiết kế:
1. **Tổng kho = hàng của mình, mã SKU chuẩn là tài sản.** Mọi cửa đưa hàng vào kho (Tạo mới, Sao chép từ sàn, Excel, Nối SKU nhanh) phải
   ra SKU đúng mẫu, không trùng; không có đường tắt "để trống mã rồi tính sau".
2. **Nối gian là việc của khách, Hubsell không gánh.** Không dựng khối hướng dẫn / nhắc nhở nặng để ép nối; chỉ cần đường nối rõ ràng ở
   Sản phẩm trên sàn và Tự khớp trùng mã chạy đúng. Em từng đề xuất chip "N SKU chưa nối" + chuông — anh không chọn; đừng đề xuất lại
   trừ khi có số liệu khách kêu.
3. **Bán offline đi qua kho:** phiếu xuất / sửa tồn / bán tại quầy trừ Tổng kho → với SKU đã nối và gian đã bật đồng bộ, số "Có thể bán"
   tự đẩy lên mọi gian (đường `enqueueStockPush` sẵn có). Vì vậy giá trị của SKU chuẩn là ở đây: khách nối một lần, bán ở đâu cũng khớp.
4. **Sản phẩm kho chỉ tạo / sửa ở Tổng kho** (anh 05/11, sau khi xem trang Sản phẩm trên sàn mới: "việc kiểm soát sản phẩm kho hoàn
   toàn sẽ nằm ở bên Kho tổng"). Trang Sản phẩm trên sàn CHỈ NỐI (nút "Nối kho"), không có nút "Đưa vào kho", không ô "Tạo SKU" —
   docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 13. Đừng thêm lại đường tạo SKU kho ở ngoài Tổng kho.
5. Lát kế tiếp phải phục vụ (1) và (3) trước: Nhập – Xuất – Kiểm kê thành mục riêng (bán offline hằng ngày), phiếu nhập NCC + giá vốn
   bình quân; kiểm tra lại các cửa còn cho SKU lỏng (Excel, Nối SKU nhanh với mã máy SPE-/TTK-/LZD-).

## 1. Lát 1 (05/11/2026, ĐÃ LÀM) — tách hub "Hàng hóa" thành hai mục sidebar

Anh chốt: (a) đưa tab "Tổng kho" ra sidebar, đứng ngay trên "Hàng hóa"; (b) đổi tên "Hàng hóa" thành "Sản phẩm trên sàn".

**Cách em làm (và vì sao):**

| Trước (hub 15/08) | Sau 05/11 |
| --- | --- |
| Sidebar: `Quản lý Kho → Hàng hóa` (`/products`), một trang 3 tab: Tổng kho · Sản phẩm trên sàn (đếm chưa nối) · Nhật ký kho | Sidebar: `Quản lý Kho → Tổng kho` (`/products`, tab Tồn kho · Nhật ký kho) rồi `Sản phẩm trên sàn` (`/products/marketplace`, chỉ chủ shop) |
| Khối "Kho trung tâm Hubsell" (dải Shop A/B/C + 3 bước) đầu trang | **Tạm ẩn** (mục 2) |
| Nút "Cài đặt đồng bộ tồn kho" nằm trong đầu khối 3 bước | Nút **"Đồng bộ tồn kho" + viên `bật/tổng gian`** trên thanh công cụ Tổng kho (bắt buộc thêm, nếu không chủ shop mất cửa bật gian) |

- `/products` giữ là Tổng kho vì mọi deep-link cũ (`?search=SKU` từ chuông sắp hết hàng, `?sync=1`) và các trang con `/products/new`, `/receive`, `/stocktake`, `/putaway` đều là việc của kho. Trang mới nhận phần tách ra.
- Chuyển hướng giữ bookmark: `/mappings` và `/products?tab=links` → `/products/marketplace`; `/warehouse/sync` → `/products?sync=1` như cũ.
- "Nối thêm gian cho SKU này" (menu dòng Tổng kho) nay điều hướng sang trang kia kèm `?search=&target=&targetSku=`; trang kia tìm lại SKU qua danh sách theo mã (chưa có `GET /api/products/:id`), không thấy thì vẫn mở với từ khoá.
- Sau khi nối/gỡ ở Sản phẩm trên sàn, trang gọi `invalidateQueries(["products"])` để bảng Tổng kho (đệm 30 s) không hiện chip "Bán trên" cũ.
- Sidebar: mục con sáng đèn theo **href khớp dài nhất** trong nhóm (trước so tiền tố đơn thuần → đứng ở `/products/marketplace` cả hai mục cùng sáng).
- Nhãn đi theo: lá quyền `warehouse.products` "Kho vật lý" → "Tổng kho & Sản phẩm trên sàn" (FE + BE registry); link chuông "Mở Hàng hóa" → "Mở Tổng kho" (`routes/assistant.ts`); breadcrumb các trang con; câu nhắc trong Tạo sản phẩm mới / Sao chép sản phẩm.
- Kiểm local 05/11 (demo@hubsell.tech, 1440 sáng + tối): sidebar đúng hai mục, tiêu đề đúng, hai tab Tồn kho / Nhật ký kho, nút Đồng bộ tồn kho 0/3 mở đúng hộp, trang Sản phẩm trên sàn tự lọc theo từ khoá + dải đích "Đang nối thêm gian cho SKU kho AO-LEN-M", hai redirect về đúng trang. `tsc` FE/BE + eslint sạch.

**Cùng sáng 05/11 — menu "Tạo sản phẩm kho"** (anh: "đổi tên nút, thả xuống có 2 nút"): nút đen cuối thanh công cụ Tổng kho thành Popover hai mục — **Tạo sản phẩm mới** (`/products/new`, soạn từ đầu / chỉ lưu kho) và **Sao chép sản phẩm từ sàn**. Mục sau lúc đầu em trỏ sang trang Sao chép sản phẩm (đăng sang gian khác); **anh sửa: ở Tổng kho là chép thành SKU kho ĐỘC LẬP, chưa nối, nối sau; sàn thiếu SKU đúng thì bắt đặt** → làm thành hộp chọn một sản phẩm trên gian → form Tạo sản phẩm mới đổ sẵn → "Lưu vào Tổng kho" (chi tiết [SAO-CHEP-SAN-PHAM.md mục 34](SAO-CHEP-SAN-PHAM.md)). Chỉ hiện khi có lá quyền `operations.copy-listing`. Nguyên tắc rút ra cho cả đợt: **Tổng kho = hàng của mình, độc lập; Sản phẩm trên sàn = nơi nối.**

**Cùng sáng 05/11 — thanh công cụ Tổng kho 9 món → 4 nút** (anh: "xếp một hàng khó nhìn, màn nhỏ khó thao tác; có cần chuyển bớt xuống dòng dưới không?"). Em phản biện: xuống dòng chỉ chuyển chỗ chật sang hàng bộ lọc; gom theo tần suất thì hơn. Anh chốt. Hàng 1 còn: Tìm kiếm · **Đồng bộ tồn kho** (giữ ngoài vì có viên số) · menu **Nhập – Xuất – Kiểm kê ▾** (Phiếu nhiều mã, Kiểm kê, Cất lên kệ khi bật vị trí, kẻ ngang, Vị trí chứa hàng cho chủ shop) · menu **Excel ▾** (Nhập Excel mở hộp cũ qua prop `open`/`trigger={false}`, Xuất Excel) · **Tạo sản phẩm kho ▾**. Hàng 2 bộ lọc giữ nguyên. Dưới `sm` nhãn menu kho rút thành "Kho". Tên menu trùng mục sidebar dự kiến ở mục 3 — khi tách trang riêng chỉ việc dời đi. Kiểm local 1280 + 1440 sáng/tối: một hàng không gãy ở 1280.

**Chưa đụng (ghi để khỏi quên):**
- ~~Tour "Quản lý kho" ở `/guide` (`lib/guide-tours.ts`, 14 bước, ảnh 25/09) vẫn tả "Hàng hóa" + khối 3 bước đã ẩn~~ → ĐÃ XÓA 06/12 (mục 16.6); mục kho ở `/guide` chỉ còn video.
- Mobile (`StockPage.tsx`) còn 3 câu "trang Hàng hóa trên web" → sửa chữ khi có đợt OTA kế.
- HQ Gói dịch vụ: nhãn module `products: "Hàng hóa"` (admin/plans) giữ — là tên module, phủ cả hai trang.

## 2. ⏳ Khối "Kho trung tâm Hubsell" (3 bước) — TẠM ẨN, nhắc anh quyết ~19/11/2026

- Anh 05/11: "Tạm thời ẩn hẳn khối hướng dẫn kết nối bên tổng kho, sẽ xóa sau vì không biết có dùng nữa hay không."
- Cờ `SHOW_SETUP_GUIDE = false` đầu `frontend/src/app/products/page.tsx`. Mã khối (`components/products/setup-guide.tsx`, `hub-story-strip.tsx`, hộp `OneClickLinkDialog` trong trang) còn nguyên.
- Ba việc của khối vẫn có cửa: kéo SP về + Tự khớp + tạo SKU = trang Sản phẩm trên sàn; bật đồng bộ = nút Đồng bộ tồn kho trên thanh công cụ. Nguyên tắc "cùng mã SKU" chuyển thành một dòng đèn ở đầu trang Sản phẩm trên sàn.
- Mất đi khi ẩn: bảng số "382 SKU kho · 2.036 SP sàn chưa nối · đồng bộ 0/5 gian" ở đầu trang và tiến độ 3 bước cho seller mới. Dòng trống bảng vẫn chỉ việc kế tiếp theo ngữ cảnh.
- **Ba hướng để anh chốt:** (A) xóa hẳn (bỏ cờ + 2 tệp + state `counts/channels/syncState` chỉ còn nuôi dòng trống; làm lại tour Kho); (B) gói thành "Checklist thiết lập kho" chỉ hiện ở màn chào mừng / `/guide`, trang làm việc sạch; (C) mở lại như cũ. Em nghiêng (B): seller mới vẫn cần 3 bước, seller cũ không cần nhìn mỗi ngày.
- Lịch nhắc: memory `hubsell-quan-ly-kho-nang-cap-2026-11-05` + TODO.md mục Next.

## 4. Phiếu nhập / xuất kho in được (05/11/2026, anh: "doanh nghiệp cần nút in phiếu") — ĐÃ LÀM lát 1, kiểm local

**Hiện trạng trước đó:** Hubsell không lưu "phiếu" — Phiếu nhiều mã khi Ghi chỉ tạo N dòng `InventoryLog` cùng lý do, không số phiếu,
không gom lại được → không in lúc lập, không in lại, kế toán không tra "phiếu số mấy ai lập". Anh gật 2 điểm: số phiếu theo ngày + 4 ký tự
(không đếm 1, 2, 3 liên tục) và nhập/xuất lẻ từng SKU không sinh phiếu.

**Làm theo đúng khuôn Biên bản bàn giao (01/11):**
- **Bảng `stock_vouchers`** (model `StockVoucher`, migration `20261105070000_stock_vouchers`): `code` PN-/PX-yyMMdd-XXXX (4 ký tự cuối id, giờ
  VN — `lib/stock-voucher.ts`), `type` IMPORT|EXPORT (enum sổ kho), `reason`, `locationId/locationName`, `lineCount`, `totalQuantity`,
  `totalCost` (Σ SL × giá vốn mặc định lúc lập), `lines` JSONB **ảnh chụp** `{productId, skuCode, productName, variantName, quantity,
  unitCost, balanceAfter}` để in lại y nguyên, `createdById`. RLS bật. Cột `InventoryLog.voucherId` (NULL = bút toán lẻ) — không chỉ mục,
  không khóa ngoại; migration lấy khóa InventoryLog có thử lại (bảng bị webhook INSERT liên tục).
- **Ghi phiếu cùng giao dịch với sổ** trong `POST /api/inventory/adjust-bulk`: khóa FOR UPDATE đọc thêm tên / phân loại / giá vốn, mỗi
  `applyStockDelta` mang `voucherId`, rồi `stockVoucher.create` trong cùng `$transaction` → sổ ghi được thì phiếu có. Trả thêm
  `voucher {id, code}`. Log `[stock-voucher] PN-… : N mã, M chiếc`.
- **API đọc** `GET /api/inventory/vouchers?type&q&from&to&page&pageSize` (danh sách + tên người lập) và `GET /vouchers/:id` (đủ dòng +
  tên / SĐT / email chủ shop để in). Ai có quyền kho đều xem; `unitCost` / `totalCost` trả `null` cho tài khoản không thấy tài chính.
- **Web:** (1) Phiếu nhiều mã: sau khi Ghi, thay toast bằng **dải kết quả** "Đã ghi phiếu PN-… — N chiếc của M mã" + nút **In phiếu**
  (mở tab mới) + Ẩn; (2) tab **Phiếu kho** ở Tổng kho (`stock-voucher-table.tsx`): chip Tất cả / Phiếu nhập / Phiếu xuất, tìm số phiếu
  hoặc lý do, khoảng ngày, cột Số phiếu · Thời gian · Loại · Lý do · (Vị trí) · Số mã · Số lượng · (Giá trị) · Người lập · In; bấm dòng =
  in; (3) bản in `/print/stock-voucher/[id]` — A4 in trong trình duyệt (không PDF backend, đúng chốt 04/11), tự mở hộp in khi tải xong
  (`?preview=1` = chỉ xem), màu hex cố định nên trắng – đen kể cả khi app ở giao diện tối. Mẫu theo 01-VT / 02-VT (TT200) lược bớt: đơn
  vị + số phiếu + ngày giờ, lý do, người lập, bảng STT · Mã · Tên · Phân loại · ĐVT · SL · Đơn giá · Thành tiền, dòng Cộng, 4 ô ký (Người
  lập · Người giao/nhận · Thủ kho · Kế toán). Nhân viên không thấy tài chính: ẩn 2 cột tiền.
- **Kiểm local 05/11 (demo@hubsell.tech, cổng 4001):** phiếu nhập 2 mã AO-LEN-M + GIAY-SNK-38 → `PN-261105-0799`, 2 chiếc, giá trị
  293.000 (88.000 + 205.000) đúng; dải kết quả + nút In; bản in đúng mẫu (đã nới cột Tên hàng); tab Phiếu kho liệt kê đúng. Đã xóa dữ liệu
  thử. tsc FE/BE, eslint, vitest lib + stock-ledger 346/346 sạch. Migration áp local bằng `prisma db execute` + `migrate resolve`.
- **Chưa làm (lát 2, chờ anh):** "Biên bản kiểm kê" in được (mẫu khác: tồn sổ · tồn đếm · chênh lệch); số tiền bằng chữ trên phiếu;
  cột Số phiếu trong tab Nhật ký kho (dữ liệu `voucherId` đã có, chỉ thiếu hiển thị); phiếu cho nhập/xuất nhanh một SKU (anh chốt
  KHÔNG — bút toán lẻ).
- **Hạ tầng (anh hỏi):** mỗi lần ghi phiếu thêm 1 dòng `stock_vouchers` + cột trên dòng sổ sẵn có; đọc theo (ownerId, createdAt) có chỉ
  mục; không worker, không gọi sàn. Không đáng kể. Các thay đổi kho hôm nay toàn bộ là giao diện + 1 endpoint đọc do người bấm — không
  đổi số lượt gọi nền, không ảnh hưởng HQ Sức khỏe.

## 3. Em đề xuất kiến trúc thông tin Quản lý kho cho doanh nghiệp lớn (CHƯA LÀM — trình anh chốt từng lát)

Nguyên tắc: mỗi mục sidebar = một **việc** seller gọi tên được; trang làm việc chỉ còn bảng + lọc + thao tác; "thiết lập một lần" tách khỏi "làm hằng ngày".

1. **Sidebar `Quản lý Kho`** đề xuất: Tổng kho · Sản phẩm trên sàn · **Nhập – Xuất – Kiểm kê** (hiện là 3 nút nhỏ chìm trong thanh công cụ: Phiếu nhiều mã / Kiểm kê / Cất lên kệ — DN lớn làm việc này mỗi ngày, cần một mục riêng có lịch sử phiếu) · Đối soát đơn hoàn · Đối soát phí ship. Nhật ký kho giữ là tab của Tổng kho (tra cứu, không phải việc).
2. **Phiếu nhập có nhà cung cấp + giá nhập** → giá vốn **bình quân gia quyền** tự cập nhật; đây là gốc của chuỗi sự cố giá vốn 0 / nhập sai giá quà (04–05/11). Lát này đụng tài chính → đo trước/sau như luật `feedback-doi-tai-chinh-phai-mo-phong-quang-cao`.
3. **Đa kho vật lý theo khu vực** (DN có kho Bắc + Nam): cây vị trí hiện gom thành một số Có thể bán toàn shop; Shopee đã có `channelStockLocationId`, TikTok bắt buộc warehouse_id → đẩy tồn **theo kho ↔ kho sàn** là bước tự nhiên kế tiếp. Lớn, cần thiết kế riêng.
4. **Kiểm kê theo phiên** (người đếm ≠ người duyệt, lệch phải có lý do) và **phân quyền kho theo nhân viên/kho** — DN lớn hỏi ngay.
5. **Tồn an toàn động** khi tồn thấp + số shop nhiều (ý tưởng 05/09 chưa làm) — chặn bán vượt lúc sale.
6. **Nhập hàng loạt lớn**: Excel vài chục nghìn dòng chạy nền có tiến độ (cùng khuôn hàng đợi bền), không treo trình duyệt.

Thứ tự em đề xuất: (1) IA sidebar + mục Nhập – Xuất – Kiểm kê → (2) phiếu nhập NCC + giá vốn bình quân → (4) kiểm kê theo phiên + quyền → (3) đa kho. Trước khi làm (1) nên soi log 30 ngày xem khách bấm gì nhiều nhất ở Tổng kho (ít tốn, tránh gom theo cảm tính).

## 5. Nhà cung cấp + giá nhập theo sản phẩm (05/11/2026 — ĐÃ LÀM, mục 5.7 là bản đúng; ĐÃ PUSH 11:02, prod OK)

**Diễn biến:** anh hỏi "đúng chuẩn thì Tổng kho có cần nhà cung cấp không" → em: cần, gắn vào PHIẾU NHẬP chứ không gắn cứng vào sản phẩm
(một mã nhập nhiều nguồn, mỗi lần một giá); chia lát A (danh bạ + NCC trên phiếu, không đụng tài chính) và lát B (giá nhập → giá vốn bình
quân TỰ cập nhật). Anh: "chỉ làm lát A", rồi nêu ý: *"gõ một sản phẩm trong nhà cung cấp thì hiện cột sản phẩm, cột NCC 1, NCC 2 … NCC N và
cột Giá trung bình; giá trung bình phục vụ họ nhập giá vốn trong tài chính NẾU HỌ MUỐN. Đây là ý tưởng, vẫn dựa vào em thiết kế hợp lý, giao
diện dễ nhìn, chuyên nghiệp."*

**Hệ quả của ý anh:** phiếu nhập phải ghi **giá nhập từng dòng** (tùy chọn). KHÔNG tự đổi giá vốn — giá trung bình chỉ để tham khảo, khách tự
nhập ở Giá vốn. Vậy phạm vi = lát A + giá nhập trên phiếu + bảng so giá; **không đụng sổ tài chính, không cần mô phỏng quảng cáo.**

### 5.1 Tab "Nhà cung cấp" trong Tổng kho (cạnh Tồn kho · Nhật ký kho · Phiếu kho), hai chế độ
1. **Nhà cung cấp** (danh bạ): tên · SĐT · MST · số phiếu · tổng số lượng · ngày nhập gần nhất; thêm / sửa / ngừng dùng. Bấm một dòng →
   tab Phiếu kho lọc sẵn theo nhà đó (đối chiếu cuối tháng: lọc NCC + khoảng ngày, có dòng cộng, in từng phiếu).
2. **Giá nhập theo sản phẩm** (ý anh): ô tìm tên / mã SKU + chọn khoảng thời gian. Mỗi SKU kho MỘT dòng, 4 cột:
   Sản phẩm · **Giá gần nhất theo nhà cung cấp** (các viên "tên NCC + giá", viên rẻ nhất tô xanh, quá 2–3 viên thì "+N") ·
   **Giá nhập TB** (kèm tổng số lượng · số phiếu, có nút sao chép) · **Giá vốn đang dùng** (kèm "khớp" / "thấp hơn 1.822" / "chưa nhập giá vốn").
   Bấm ▸ xổ ra mỗi nhà cung cấp một dòng: giá gần nhất · ngày nhập · đã nhập (số lượng · số phiếu) · giá TB của riêng nhà đó.

**Vì sao KHÔNG làm đúng "cột NCC 1 … NCC N":** N cột chạy ngang theo số nhà cung cấp (10 nhà = 10 cột, tràn màn 1280), mà mỗi mã thường chỉ
nhập của 1–3 nhà → đa số ô trống. Gom giá các nhà vào MỘT cột viên + xổ chi tiết giữ nguyên thông tin anh cần (so giá cạnh nhau, giá trung
bình) mà bảng luôn 4 cột. Nếu anh vẫn muốn cột riêng từng nhà: chỉ khả thi khi giới hạn ≤ 4 nhà nhập nhiều nhất + cột "Khác".

### 5.2 "Giá nhập TB" tính thế nào
- **Bình quân theo số lượng**: Σ(số lượng × giá nhập) / Σ số lượng, trên các dòng phiếu CÓ giá nhập trong khoảng thời gian đang chọn.
  Không lấy trung bình cộng giá các nhà (nhà nhập 10 cái sẽ kéo lệch nhà nhập 1.000 cái).
- Mặc định khoảng thời gian **90 ngày** — số em TỰ CHỌN (giá nhập trôi theo thời gian, lấy cả đời thì lệch giá hiện tại), chưa có số liệu
  khách; có lựa chọn "Tất cả".
- Gọi là **"Giá nhập trung bình"**, KHÔNG gọi "giá vốn bình quân": đây là trung bình các lần MUA, không tính tồn đầu kỳ như kế toán.
- v1 chỉ hiện + nút sao chép + so với giá vốn đang dùng. Nút "Dùng làm giá vốn" (một bấm, hộp cảnh báo số cũ → mới) để anh quyết sau.

### 5.3 Phiếu nhập
- Thêm ô **Nhà cung cấp** (chọn / gõ tên mới tạo tại chỗ) + **Số chứng từ**, đều không bắt buộc. Phiếu xuất không có.
- Mỗi dòng thêm ô **Giá nhập** (không bắt buộc; điền sẵn giá gần nhất của đúng nhà đó cho mã đó). Dòng không có giá không vào trung bình.
- **Quyền:** giá nhập là số tài chính → chỉ người thấy tài chính mới thấy / nhập (cùng luật cắt `unitCost` của phiếu kho). Thủ kho lập phiếu
  chỉ ghi số lượng; chủ shop **bổ sung / sửa giá nhập, nhà cung cấp, số chứng từ sau** trên phiếu (KHÔNG sửa số lượng), có ghi vết —
  không có đường sửa thì một lần gõ nhầm giá làm sai trung bình mãi.
- Bản in phiếu nhập hiện tên nhà cung cấp + số chứng từ; Nhật ký kho dòng nhập hiện số phiếu + nhà cung cấp.

### 5.4 Dữ liệu + hạ tầng
- Bảng `suppliers` (ownerId, name, phone, taxCode, address, note, isActive) — RLS.
- `stock_vouchers` thêm `supplierId`, `supplierName` (ảnh chụp), `documentNo` (nullable).
- Bảng HẸP `stock_voucher_lines` (ownerId, voucherId, supplierId, productId, quantity, purchasePrice, createdAt; chỉ mục (ownerId, productId)
  và (ownerId, supplierId)) — chỉ ghi cho phiếu NHẬP. Lý do không gom từ `lines` JSONB hay InventoryLog: bảng so giá phải GROUP BY sản phẩm ×
  nhà cung cấp cho cả trang; JSONB không chỉ mục được, InventoryLog là bảng nóng lẫn hàng nghìn dòng trừ đơn mỗi mã.
- Không đụng Order / sổ tài chính / hàng đợi; migration chỉ khóa `stock_vouchers` (bảng nhỏ).

### 5.5 Lát
1. Danh bạ NCC + NCC / số chứng từ trên phiếu nhập + cột & lọc ở Phiếu kho + bản in.
2. Giá nhập trên dòng phiếu + sửa giá sau + bảng "Giá nhập theo sản phẩm".
3. (chờ anh) Nút "Dùng làm giá vốn"; NCC ở Nhật ký kho.

### 5.6 Khảo sát "chỗ khác làm thế nào" (05/11, anh: "thực ra đây là phần thống kê thôi, còn phiếu nhập thì cũng đơn giản") → RÚT GỌN thiết kế

| Nền tảng | Nhà cung cấp trên phiếu | Thống kê |
|---|---|---|
| Sapo | Đơn nhập có NCC + giá nhập | "Báo cáo nhập hàng" 6 góc nhìn: Thời gian · Nhà cung cấp · Sản phẩm · Đơn nhập · Chi nhánh · Nhân viên; lọc ngày, thêm cột, xuất file; góc NCC = số lượng + giá trị nhập |
| MISA | Chứng từ mua hàng có NCC + đơn giá | "Tổng hợp mua hàng theo mặt hàng và nhà cung cấp" — hai chiều nhưng xếp thành DÒNG (Mã hàng · Tên hàng · Mã NCC · Tên NCC · ĐVT · SL mua · Giá trị mua); không có cột đơn giá bình quân, đơn giá chỉ ở sổ chi tiết từng chứng từ |
| Zoho Inventory | Bill / PO có vendor + đơn giá | "Purchases by Item": tên hàng · số lượng mua · thành tiền · **giá trung bình** trong kỳ; "Purchases by Vendor" riêng |
| Odoo | PO có vendor; sản phẩm có danh sách giá theo vendor (mỗi vendor một DÒNG ở tab Purchase) | "Vendor costs report" = pivot nhóm Vendor rồi Product, đo Average Cost, so kỳ trước; bảng vendor đứng cạnh nhau thành cột chỉ có ở module trả tiền bên thứ ba |
| Linnworks / Sage 200 / Pickware | — | Mỗi mã hàng có tab Suppliers: mỗi nhà một DÒNG (giá mua, nhà mặc định) |
| BigSeller | PO có supplier + đơn giá, sửa có ghi vết | Quan hệ "nguồn cung" SKU ↔ supplier, supplier mặc định điền sẵn khi lập PO |
| KiotViet | CHƯA kiểm được (không tìm ra trang hướng dẫn chính thức) | — |

**Kết luận:** (1) anh nói đúng — ở đâu đây cũng là BÁO CÁO đọc từ phiếu nhập, không phải dữ liệu nhập tay riêng; (2) không nền tảng nào
mặc định bày "NCC 1 … NCC N" thành cột — nhà cung cấp luôn là dòng / nhóm dòng (cột chỉ có ở pivot tự kéo hoặc module ngoài); (3) "giá trung
bình" có tiền lệ (Zoho, Odoo), tính trong kỳ đang chọn; (4) phiếu chỉ cần NCC + đơn giá từng dòng.

**Thiết kế rút gọn (thay 5.1–5.5 chỗ nào khác):**
- **Phiếu nhập:** thêm đúng hai thứ — ô Nhà cung cấp (chọn / gõ tên mới) và ô Giá nhập từng dòng, đều không bắt buộc. Bỏ ô Số chứng từ.
  Em vẫn đề nghị giữ MỘT đường "sửa nhà cung cấp / giá nhập" trên phiếu đã lập (không sửa số lượng) vì mình chưa có hủy phiếu — anh quyết.
- **Tab "Nhà cung cấp" = báo cáo nhập hàng**, hai góc nhìn như Sapo: **Theo nhà cung cấp** (tên · SĐT · số phiếu · số lượng · giá trị nhập ·
  lần nhập gần nhất; bấm → Phiếu kho lọc theo nhà đó; thêm / sửa nhà cung cấp ngay tại đây) và **Theo sản phẩm** (ý anh: mỗi SKU một dòng,
  giá các nhà gom viên, Giá nhập TB, Giá vốn đang dùng; xổ ra từng nhà). Chung: lọc khoảng ngày, xuất Excel.
- Dữ liệu giữ nguyên 5.4 (`suppliers`, `stock_voucher_lines`, 2 cột trên phiếu — bỏ `documentNo`). Hai lát: (1) phiếu + danh sách NCC;
  (2) báo cáo hai góc nhìn.

Nguồn (đọc 05/11/2026): sapo.vn/cap-nhat-tinh-nang/bao-cap-nhap-hang · helpact.misa.vn/?p=76333 ·
zoho.com/inventory/help/reports/purchase-reports.html · odoo.com/documentation/17.0 (vendor_costs_report) · help.linnworks.com 7000064721 ·
help.bigseller.pro (Role - Purchasing, 1688 Purchase Order).

### 5.7 ĐÃ LÀM (05/11 ~11:00, anh: "Làm đi") — ĐÃ PUSH 11:02 (6f069f94), prod OK 11:05

**Schema** (migration `20261105110000_suppliers_purchase_lines`, không khóa bảng nóng, RLS bật): bảng `suppliers`; `stock_vouchers` thêm
`supplierId` + `supplierName` + chỉ mục (ownerId, supplierId, createdAt); bảng hẹp **`purchase_lines`** (model `PurchaseLine` — tên khác bản
thiết kế `stock_voucher_lines` để khỏi trùng kiểu `StockVoucherLine` của ảnh chụp JSON): ownerId, voucherId, supplierId, productId, quantity,
purchasePrice, createdAt; ghi cho MỌI phiếu NHẬP (kể cả chưa ghi nhà cung cấp / giá — bổ sung sau được).

**Backend** — `routes/inventory-suppliers.ts` (gắn vào `/api/inventory`, cùng quyền kho):
- `GET /suppliers` (`brief=1` cho ô chọn; mặc định kèm số phiếu · số lượng · giá trị nhập · lần nhập gần nhất trong khoảng ngày + `unassigned`),
  `POST /suppliers`, `PATCH /suppliers/:id` (trùng tên không phân hoa thường → 409; `isActive=false` = ngừng dùng; trần 500 nhà / shop).
- `GET /purchase-stats/products` (CHỈ người thấy tài chính, còn lại 403): trang theo SKU, sắp `recent | quantity | avg`, kèm từng nhà cung cấp
  (giá gần nhất + ngày, số lượng, số phiếu, giá TB). Cột ngày không múi giờ → so bằng chuỗi UTC `::timestamp` (`utcTimestampLiteral`).
- `PATCH /vouchers/:id` — sửa nhà cung cấp / giá nhập trên phiếu NHẬP (không sửa số lượng), chỉ người thấy tài chính; cập nhật ảnh chụp JSON +
  `purchase_lines` + `totalCost`. Phiếu lập trước khi có bảng thì dựng dòng từ ảnh chụp lúc sửa.
- `POST /adjust-bulk`: nhận `supplierId | supplierName` (tên mới tạo tại chỗ) và `items[].purchasePrice` (người không thấy tài chính gửi lên cũng bỏ).
- **Giá trị phiếu** (`sumVoucherCost`): đơn giá = giá nhập của dòng nếu có, không thì giá vốn mặc định lúc lập — MỘT luật cho cột Giá trị ở
  Phiếu kho và bản in (lúc soi thấy hai màn ra hai số: 14.350.000 và 18.440.000).
- Test `lib/__tests__/stock-voucher.test.ts` (9 ca: đọc giá, bình quân theo số lượng 51.822, giá trị phiếu, mốc ngày UTC).

**Web:**
- Phiếu nhiều mã (Nhập hàng): ô **Nhà cung cấp** (`suppliers/supplier-picker.tsx` — gõ là lọc, tên chưa có tự lưu khi ghi phiếu) + cột **Giá
  nhập** (chỉ người thấy tài chính) + tổng "giá trị nhập"; dải kết quả ghi "từ <nhà cung cấp>".
- Tổng kho thêm tab **Nhà cung cấp** (`suppliers/suppliers-tab.tsx`, `?tab=suppliers`), hai góc nhìn:
  **Theo nhà cung cấp** (tên · SĐT/MST/ghi chú · Số phiếu · Số lượng · Giá trị nhập · Lần nhập gần nhất; sắp tại tiêu đề cột; bấm dòng → tab
  Phiếu kho lọc sẵn; thêm / sửa / ngừng dùng) và **Theo sản phẩm** (`purchase-by-product.tsx`). Chung: tìm, `DateRangePicker` chuẩn, Xuất Excel.
- Phiếu kho: cột Nhà cung cấp, viên lọc "Nhà cung cấp: X ✕", tìm cả tên nhà cung cấp, nút bút chì sửa nhà cung cấp / giá nhập
  (`voucher-edit-dialog.tsx`). Bản in: dòng Nhà cung cấp (tên · ĐT · MST · địa chỉ), đơn giá = giá nhập.

**Chỉnh so với thiết kế sau khi anh xem local:**
- Anh khoanh hàng viên giá trên dòng SKU: "khu vực này có cần thiết không, mình đã tô xanh bên dưới rồi … nhường không gian để ghi rõ các phần
  như số lượng". → **Bỏ hàng viên.** Bảng Theo sản phẩm là bảng hai tầng dùng CHUNG một bộ cột có tên cho dòng SKU và dòng từng nhà:
  `Sản phẩm · Nhà cung cấp | Số phiếu | Số lượng | Giá gần nhất (kèm ngày nhập) | Giá nhập TB | Giá vốn đang dùng`. Nhà rẻ nhất: giá xanh +
  nhãn "rẻ nhất" ở dòng con; dòng SKU chỉ ghi "N nhà cung cấp" cạnh mã. Đừng thêm lại hàng viên.
- Mặc định khoảng ngày = **Toàn bộ thời gian** (không phải 90 ngày như 5.2): bộ chọn ngày chuẩn không có nút 90 ngày, tự chế thì trái luật bảng.
- CHƯA điền sẵn giá gần nhất của nhà đó vào phiếu nhập (để phiếu đơn giản); chưa có nút "Dùng làm giá vốn"; Nhật ký kho chưa hiện nhà cung cấp.

**Kiểm local (demo, cổng 4001):** 8 phiếu thử, 6 nhà cung cấp (tên dài 60 ký tự), một SKU 7 nguồn; giá TB 51.822 khớp tính tay; lập phiếu thật
trên UI (gõ mã → giá → chọn nhà → Nhập kho), sửa giá trong hộp sửa (giá trị phiếu 18.440.000 → 18.540.000, báo cáo đổi theo), bản in, hộp thêm
nhà cung cấp, trùng tên 409, ngừng dùng thì biến khỏi ô chọn; 1280 + 1440 sáng + tối không tràn; tsc FE/BE + eslint + 586 test sạch; không lớp
`dark:`. **Chưa kiểm:** tệp Excel tải về (khung trình duyệt thử không tải được tệp), tài khoản nhân viên không thấy tài chính trên UI (đã chặn ở
API), dữ liệu nghìn SKU. Dữ liệu thử trên demo ĐÃ DỌN trước khi push (trả tồn 5 SKU, xóa 8 phiếu / 13 dòng / 7 nhà cung cấp thử), env local đã trả https.

**Prod 05/11 11:05 (shop công ty, chỉ xem, KHÔNG ghi gì):** Render `/health` = `6f069f94`, migration `20261105110000_suppliers_purchase_lines` đã
chạy (tab Nhà cung cấp đọc được `suppliers` + `purchase_lines`, đang trống đúng câu); Vercel lên; Phiếu kho có cột Nhà cung cấp; trang Phiếu
nhiều mã có ô Nhà cung cấp; không tràn ngang ở 1920. **Chưa kiểm trên prod:** lập phiếu nhập thật có nhà cung cấp + giá (anh / khách lập lần
đầu thì soi log `[stock-voucher]`), hộp sửa phiếu, tệp Excel tải về, tài khoản nhân viên không thấy tài chính.

## 6. Tổng kho — bỏ dòng bung "sơ đồ kho ↔ gian", chip "Bán trên" mở hộp nhỏ (05/11/2026 chiều → tối; ĐÃ COMMIT + PUSH 05/11 đêm, anh: "dọn dẹp trước cho sạch sẽ đi rồi commit và push cả 2")

> Mục 6–6.4 ghi theo từng bước trong ngày; bản cuối cùng lên prod là: cột "Bán trên" chỉ xem (6 + 6.3A), không mã sàn trong bảng (6.1), mã vạch quản lý 13 số (6.3B), in tem (6.4). Các câu "CHƯA commit" bên dưới là trạng thái lúc ghi.

**Anh Trung:** "mình có cần giữ phần liên kết gian hàng không khi mà thao tác này vốn phải được thực hiện từ phía sản phẩm của gian hàng đó?" → em soi mã: mọi thứ trong dòng bung đã có chỗ khác, anh bấm "Dựng thử local".

| Thứ trong dòng bung cũ | Nay ở đâu |
|---|---|
| Tồn từng gian + khớp / lệch / chưa bật | Hộp nhỏ khi bấm chip "Bán trên" (dữ liệu `channelLinks` có sẵn trên dòng, không gọi thêm API) |
| Cảnh báo lệch tồn | `SyncAlertBanner` trên bảng (không đổi) |
| "Bật gian này" | Nút "Đồng bộ tồn kho" trên thanh công cụ (cùng một hộp) |
| "gỡ nối", "Nối thêm gian cho SKU này" | Trang Sản phẩm trên sàn; hộp nhỏ có một dòng "Nối thêm / gỡ nối gian" (chỉ chủ shop) dẫn sang kèm `?search=&target=&targetSku=` |
| Thẻ "Tổng kho N có thể bán" | Bỏ (lặp số của dòng); hộp nhỏ ghi một câu "Kho có thể bán N" |
| Câu "Gian nào bán 1 chiếc…" | `title` của tiêu đề cột "Bán trên" |

**Mã:** `components/products/channel-links-popover.tsx` (mới — chip + hộp nhỏ); `app/products/page.tsx` gỡ `expandedId`, `linkDetails`, `toggleExpand`, effect tải chi tiết, `handleUnlinkOne`, `renderHubDiagram`, `renderExpanded` (−300 dòng). `fetchProductChannelLinks` + kiểu `ProductChannelLink` trong `lib/api.ts` và route backend `GET /products/:id/channel-links` ĐÃ GỠ lúc dọn trước khi push (web và mobile đều không còn gọi).

**Sửa kèm (lộ ra khi đo ca rộng):** cột "Bán trên" ở 1280 chỉ 110px, đệm mặc định 16px còn 78px chữ trong khi chip có biểu tượng trạng thái cần 87–97px (trước đây chip lấn vào phần đệm). Nay ô + tiêu đề cột dùng `px-2` (`CHANNELS_CELL_PAD`), chip `px-1.5`, tên sàn tự cắt khi vẫn thiếu chỗ (chỉ gặp từ ×10 gian cùng sàn ở 1280/1366).

**Kiểm local (demo@hubsell.tech, 3010 ↔ 4010; seed 13 gian thử `cmvt_wide_*` nối vào AO-LEN-M → 15 liên kết: Shopee ×12, Lazada ×2, TikTok ×1; đủ khớp / lệch / chưa bật / sàn chưa trả số / khác mã kho; tên gian 54 ký tự; tồn sàn 1.234.567):** đo JS ở 1280 / 1366 / 1440 / 1700 — 0 ô bảng tràn, hộp nhỏ nằm trọn trong màn, 0 số bị cắt, danh sách cuộn dọc (15 dòng, cao tối đa 256px), chữ 14/12px; giao diện tối ở 1280 đọc rõ (chip, chữ trạng thái, dòng liên kết); bấm dòng cuối sang đúng trang Sản phẩm trên sàn với dải "Đang nối thêm gian cho SKU kho AO-LEN-M". `tsc` FE + eslint 2 tệp sạch, không lớp `dark:`.

**CHƯA kiểm:** tài khoản nhân viên (không có dòng "Nối thêm / gỡ nối gian"); trạng thái "đang đẩy" và "đẩy thất bại" (cần job / cảnh báo thật); cột "Đang ở" bật (bề rộng cột Bán trên là % cố định của bảng nên không đổi, nhưng chưa đo); mobile web.

**Thấy khi làm, CHƯA sửa (chờ anh):**
- Dòng CHA của mẫu nhiều phân loại xếp chip `flex-nowrap` — nối cả 3 sàn thì 3 chip (~210px) rộng hơn ô 110px. Chỉ đọc mã, chưa có dữ liệu local để đo.
- Cột Mã SKU liệt kê MỌI mã phân loại sàn: SKU nối 15 gian thành 15 dòng mã, dòng cao ~330px. Em đề xuất dời mã sàn vào hộp nhỏ (cạnh tên gian) — anh từng yêu cầu mã sàn + nút copy ở đây nên chỉ dời khi anh gật.
- Thứ tự chip đang là Lazada → TikTok → Shopee (công thức sắp xếp cũ, giữ nguyên).
- Dòng "Nối thêm / gỡ nối gian" mở trang kia ở ngăn "Cần nối"; muốn gỡ phải tự sang ngăn "Đã nối".

**Bàn cùng lượt, chưa làm:** gộp cột "Có thể bán" vào "Tồn kho" (chỉ hiện dòng nhỏ khi hai số khác nhau); in tem mã vạch bằng chính mã SKU (đã có `code128.ts`), trường mã vạch riêng để sau — khách dùng Salework gửi ảnh có cột mã vạch tự sinh 2200000001 + nút "In mã vạch"; anh không thích kiểu Salework tách nhập / xuất / vị trí thành tab riêng.

**Dữ liệu thử local:** ĐÃ XÓA trước khi push (gian `cmvt_wide_*`, sản phẩm `TESTMOI-*` / `TESTCHEP-*`, vị trí thử).

### 6.1 Nguyên tắc anh Trung chốt thêm 05/11 chiều — sản phẩm Tổng kho là sản phẩm RIÊNG, mã quản lý = mã SKU kho

**Lời anh:** "Sản phẩm trong tổng kho là sản phẩm riêng, nó dùng để điều khiển các sản phẩm trên các sàn với điều kiện các sàn liên kết vào → nên tất nhiên nó cần có mã quản lý để kho quét hàng. Việc em lấy mã của sàn để áp cho sản phẩm riêng đó có vẻ là chưa hợp lý ở Tổng kho."

**Mô hình (đọc trước khi đụng Tổng kho):**
- Sản phẩm kho đứng độc lập; danh tính của nó là **mã SKU kho** (`Product.skuCode`, không trùng trong một shop) — đây là mã quản lý: kho quét, in tem, tìm kiếm đều theo mã này.
- Sản phẩm sàn (`ChannelProduct`) có mã riêng của sàn (mã sản phẩm / mã phân loại = `externalId`). Nó chỉ dính vào sản phẩm kho qua LIÊN KẾT; sản phẩm kho điều khiển tồn của sản phẩm sàn đã nối.
- Hệ quả giao diện: ở Tổng kho KHÔNG bày mã sàn như thuộc tính của sản phẩm kho. Mã sàn chỉ hiện trong ngữ cảnh "gian nào" (hộp nhỏ Bán trên, trang Sản phẩm trên sàn).

**Rà mã 05/11 (chỗ nào mã sàn dính vào sản phẩm kho):**
| Chỗ | Hiện trạng |
|---|---|
| Bảng Tổng kho — dưới tên sản phẩm (mã sản phẩm sàn), dưới mã SKU (mã phân loại sàn), dòng cha | **Vi phạm → ĐÃ GỠ trên local** (bản 28/09 anh từng yêu cầu; nay anh đổi ý cho riêng Tổng kho) |
| Tìm kiếm Tổng kho (`GET /products?search=`) | Chỉ mã SKU + tên + phân loại — đúng |
| Quét ở Phiếu nhiều mã / Kiểm kê / Cất lên kệ | So trùng mã SKU — đúng |
| Khóa gom cha–con (`groupKey`) | Tính từ tên + phân loại, không dùng mã sàn — đúng |
| Kho trên mobile | Không hiện mã sàn — đúng |
| Bảng Cấu hình Giá vốn | VẪN hiện mã sàn (bảng đó theo từng gian) — không đụng |

**Đã làm trên local (CHƯA commit):** xóa `components/products/marketplace-codes.tsx` (hết nơi dùng) + 3 chỗ gọi; mã sản phẩm / mã phân loại sàn kèm nút sao chép chuyển vào hộp nhỏ, dưới tên từng gian (`channel-links-popover.tsx`). Cột Mã SKU: mã quản lý phải đọc đủ → đệm `px-2` + mã tự xuống dòng thay vì cắt (trước đó ở 1280–1440 cả 5/5 mã demo bị cắt "GIAY-SN…"). `CHANNELS_CELL_PAD` đổi thành bảng `CELL_PAD` theo cột.

**Kiểm local lại (cùng bộ seed 15 liên kết, TikTok mã 19 chữ số):** 1280 / 1366 / 1440 / 1700 — 0 ô tràn, 0 nút sao chép còn trong bảng, mã SKU đủ trong ≤ 2 dòng (1 dòng ở 1700), dòng AO-LEN-M từ ~330px còn 111px; hộp nhỏ 29 mã + 29 nút sao chép, 0 mã bị cắt, mã TikTok tự xuống 2 dòng; tối 1280 đọc rõ. tsc + eslint sạch. Chưa bấm thử nút sao chép trong hộp nhỏ (cùng `CopyIconButton` đang dùng nơi khác).

**Còn mở (chờ anh):**
- Khách không còn tra được sản phẩm kho bằng mã sàn ngay trên bảng Tổng kho — muốn tra theo mã sàn thì sang Sản phẩm trên sàn. (Ô tìm Tổng kho vốn không tìm theo mã sàn.)
- Mã quản lý để QUÉT: hiện quét = gõ / quét đúng mã SKU. Chưa có in tem mã vạch và chưa có trường mã vạch riêng (hàng có sẵn mã nhà sản xuất) — đề xuất: in tem bằng chính mã SKU trước.
- Backend cho ĐỔI mã SKU (`PATCH /products/:id`, giữ id nên liên kết + lịch sử đi theo); tem đã in theo mã cũ sẽ quét không ra — cần quyết khi làm in tem.
- Cột Mã SKU 9% vẫn hẹp; nếu gộp "Có thể bán" vào "Tồn kho" thì dư 7,5% cho cột này.

### 6.2 Mã vạch quản lý cho sản phẩm kho (05/11 chiều — anh yêu cầu, CHƯA LÀM, em mới đề xuất, chờ anh chốt)

**Lời anh** (kèm ảnh sản phẩm vừa tạo trên prod, SKU `TESTMOI-DEN-L`…): "Làm gì có mã quản lý đâu em, nên khách cần sinh ra cái mã vạch quản lý đó." → mã SKU KHÔNG được coi là mã quản lý; em rút lại ý "mã SKU là đủ" ở mục 6.1.

**Vì sao mã vạch riêng là đúng (em đồng ý):** mã số ngắn in vừa tem nhỏ và quét nhanh hơn mã SKU chữ dài; mã SKU đổi được nên tem đã in sẽ hỏng, mã vạch thì cố định; hàng có sẵn mã nhà sản xuất nhập thẳng vào cùng trường.

**Đề xuất của em (chưa được duyệt):**
- Trường `barcode` trên `Product` (mỗi phân loại một mã), không trùng trong một shop. Máy TỰ SINH ở mọi cửa tạo sản phẩm kho (tạo mới, sao chép từ sàn, Excel, tự khớp + tạo SKU); khách sửa tay được khi hàng đã có mã nhà sản xuất. Sản phẩm cũ: điền một lượt theo lô.
- Định dạng: số thuần, sinh từ một dãy số tăng dần của Postgres (không tranh chấp khi nhiều người tạo cùng lúc). Em nghiêng về 13 chữ số bắt đầu bằng 2 kèm số kiểm tra (theo trí nhớ, GS1 dành đầu số 2 cho mã nội bộ — PHẢI kiểm lại nguồn trước khi code); phương án kia là dãy 10 chữ số như Salework.
- Quét: Phiếu nhiều mã, Kiểm kê, Cất lên kệ, kho trên mobile nhận mã vạch HOẶC mã SKU.
- Hiển thị: dòng nhỏ dưới mã SKU ở Tổng kho, kèm nút sao chép.
- In tem: nút "In mã vạch" theo dòng và hàng loạt, số tem theo số lượng.
- Lát: (1) trường + tự sinh + điền sản phẩm cũ + hiển thị + ô quét web; (2) in tem; (3) mobile.
- ⚠️ Lát 1 có migration trên `Product` + sửa `schema.prisma` — lúc ghi mục này cây làm việc đang có thay đổi `schema.prisma` chưa commit của việc khác (lát 3.9 mốc nước danh mục); phải đợi việc đó commit rồi mới thêm.

### 6.3 ĐÃ LÀM TRÊN LOCAL 05/11 tối — nối MỘT CHIỀU + mã vạch quản lý 13 số (CHƯA commit, anh đang xem local)

**Anh chốt:** "Vậy dùng 13 số. Và anh cũng quyết định bỏ luôn phần nối gian này nữa. Việc nối sẽ dành cho sản phẩm trên sàn nối vào Tổng Kho, anh chỉ cần 1 chiều thôi cho khách dễ hình dung và quản lý. Em làm local trước nhé."

**A. Nối một chiều (sàn → Tổng kho) — ⛔ đừng thêm lại chiều ngược**
- Tổng kho: bỏ chip "Nối gian" ở SKU chưa nối (nay chỉ ghi "Chưa nối"), bỏ dòng "Nối thêm / gỡ nối gian" trong hộp nhỏ, bỏ `jumpToLinks` / `linkSeedFor`. Cột "Bán trên" chỉ để XEM — **anh chốt 05/11 tối: "Giữ để xem"** (khách cần biết số tồn đang được đẩy lên gian nào); đừng bỏ cột, đừng thêm lại nút nối vào cột.
- Trang Sản phẩm trên sàn: gỡ luồng ngược — `?target=` / `?targetSku=`, dải "Đang nối thêm gian cho SKU kho X", nút "Nối vào X", và `target` trong ngăn kéo nối (`link-drawer.tsx`). Còn `?search=`.
- Chưa đụng: hộp cũ "Tự khớp + tạo SKU" (`one-click-link-dialog.tsx`, chỉ còn mở từ khối 3 bước đang ẩn); tour Kho `/guide` còn tả nút nối ở Tổng kho.

**B. Mã vạch quản lý — lát 1**
- **DB** (migration `20261105220000_product_barcode`): dãy `product_barcode_seq` + hàm `product_new_barcode()` = "2" + 11 số thứ tự + số kiểm tra EAN-13; cột `"Product"."barcode"` có DEFAULT gọi hàm → MỌI cửa tạo sản phẩm kho tự có mã, không sửa từng nơi; chỉ mục duy nhất MỘT PHẦN `(userId, barcode) WHERE barcode IS NOT NULL` (dựng tức thời); REVOKE hàm khỏi PUBLIC / anon / authenticated; lấy khóa `Product` có thử lại. ADD COLUMN không kèm DEFAULT nên không viết lại bảng — sản phẩm cũ NULL.
- **Điền sản phẩm cũ:** `backend/scripts/backfill-product-barcode.ts` (`status` / `run --batch --pause --max`), duyệt `id > con trỏ`, mỗi lô một UPDATE, chạy lại an toàn; không chạm `costPrice` nên trigger sổ cái không chạy.
- **Backend:** `lib/product-barcode.ts` (số kiểm tra, chuẩn hóa mã gõ tay 4–32 ký tự chữ/số/._-) + test 12 ca; `GET /products` (cả `view=grouped`) và Nhật ký kho tìm thêm theo mã vạch; `PATCH /products/:id` nhận `barcode` — rỗng = sinh mã mới, chặn trùng mã vạch SKU khác và trùng MÃ SKU của SKU khác (409); phiếu kiểm kê trả kèm `barcode`.
- **Web:** cột "Mã SKU / Mã vạch" ở Tổng kho (12% + px-2; có cột Đang ở thì bảng tối thiểu 1.040px để hai cột tiền không hẹp hơn trước); mã SKU dài xuống dòng sau dấu gạch, không cắt; ô "Mã vạch quản lý" trong ⋯ › "Mã vạch, cảnh báo & tồn an toàn"; ô tìm Tổng kho nhận mã vạch; ba ô quét (Phiếu nhiều mã, Kiểm kê, Cất lên kệ) so khớp qua `lib/product-code.ts` — mã vạch HOẶC mã SKU.
- **Quyết định em tự chọn (chưa hỏi anh):** dãy số chung toàn hệ thống (đơn giản, không tranh chấp; đổi lại khách suy được tổng số sản phẩm đã tạo trên Hubsell từ mã của mình — muốn kín thì đổi sang bộ đếm theo shop TRƯỚC khi lên prod); không ép số kiểm tra với mã khách gõ tay; nhân viên cũng sửa được mã vạch (cùng quyền PATCH hiện có).

**Kiểm local (demo, 3010 ↔ 4010):**
- DB: điền 1.517 sản phẩm cũ → 0 sai định dạng, 0 trùng trong shop; tạo sản phẩm không truyền `barcode` → tự có mã hợp lệ; gán trùng → P2002.
- API (gọi thật): đặt mã nhà sản xuất 200; trùng mã vạch 409; trùng mã SKU khác 409; quá ngắn / có dấu 400; tìm theo mã vạch ra đúng SKU (phẳng + theo nhóm); xóa trắng → sinh mã mới; phiếu kiểm kê có `barcode`.
- Giao diện: 1280 / 1366 / 1440 / 1700, CẢ hai ca có và không có cột Đang ở — 0 ô tràn, mã vạch 1 dòng, mã SKU ≤ 2 dòng; tối 1280 đọc rõ; hộp Cài đặt SKU hiện đúng mã; quét mã vạch ở Phiếu nhiều mã → thêm đúng dòng AO-LEN-M (phiếu nháp, không lưu). tsc BE + FE, eslint sạch.
- **CHƯA kiểm:** ô quét Kiểm kê + Cất lên kệ trên giao diện (cùng hàm so khớp, chưa bấm thử); bấm Lưu trong hộp Cài đặt SKU (mới thử qua API); máy quét thật; tài khoản nhân viên; dữ liệu giá 7 chữ số / khoảng giá ở bề rộng cột mới (bề rộng hai cột tiền không đổi so với trước); mobile.

**⏳ TRƯỚC KHI LÊN PROD (chờ anh):**
1. Chốt dãy số chung hay theo shop.
2. Cách điền sản phẩm cũ trên prod: script chạy ở Render Shell của worker (hay bị chặn) hoặc việc chạy một lần lúc khởi động — em chưa chọn.
3. `SELECT product_new_barcode()` chạy bằng vai trò backend trên Supabase sau REVOKE — chưa thử trên Supabase thật.
4. Lát 2: in tem mã vạch (EAN-13 cần bộ vẽ riêng — `code128.ts` hiện có chỉ vẽ Code 128; mã 13 số in bằng Code 128 vẫn quét ra đúng số). Lát 3: kho trên mobile quét mã vạch; cột mã vạch trong Excel nhập / xuất.

**Dữ liệu thử còn trong DB local:** 6 gian `cmvt_wide_*` nối vào AO-LEN-M; sản phẩm `TESTMOI-*` (9 phân loại, chưa nối); GIAY-SNK-38 đã bị đổi mã vạch khi thử (2000000015194). Vị trí thử đã xóa.

### 6.4 In tem mã vạch — ĐÃ LÀM TRÊN LOCAL 05/11 tối (lát 2 của mã vạch; CHƯA commit, CHƯA in / quét thật)

**Anh chốt cùng lượt:**
- Dãy số dùng chung toàn hệ thống: "Mã này nội bộ thì dùng chung chắc cũng chẳng sao" → giữ dãy chung, KHÔNG làm bộ đếm theo shop.
- "Khi sao chép sản phẩm từ sàn vào tổng kho cũng coi như là sinh ra một sản phẩm mới" → phải có mã vạch. Đã chạy thật `POST /api/sao-chep-san-pham/warehouse-only` kèm `origin` (đúng cửa "Sao chép sản phẩm từ sàn"): 2 phân loại `TESTCHEP-M` / `TESTCHEP-L` chép về đều có mã 13 số. Ba cửa tạo trong mã (`listing-copy/manual.ts`, `routes/mappings.ts` create-products, `routes/products.ts` nhập Excel) đều `product.create` không truyền `barcode` → DEFAULT của cột lo. Mới chạy thật cửa thứ nhất; hai cửa kia đọc mã.
- "Phần in mã vạch… làm ngay bên cạnh mã vạch" → nút máy in nằm ngay sau mã vạch trong cột "Mã SKU / Mã vạch".

**Đã làm:**
- `lib/barcode.ts`: vẽ EAN-13 (mã 13 số hợp lệ) và Code 128 bộ B (mã khách tự nhập khác); bảng Code 128 chép nguyên từ `backend/…/fulfillment/code128.ts` bằng script — sửa bảng thì sửa cả hai nơi. `components/products/barcode-svg.tsx` vẽ SVG kèm vùng trắng hai bên.
- `lib/label-print.ts`: 3 khổ tem (em TỰ CHỌN, chưa in thử): cuộn 50×30 mm; cuộn 35×22 mm ×3 tem/hàng (giấy 110 mm); A4 65 tem 38,1×21,2 mm (lề 4,75 / 10,7, khe 2,5). Trần 2.000 tem/lượt (tự chọn). Ngưỡng cảnh báo vạch mảnh 0,25 mm = 2 chấm máy in nhiệt 203 dpi.
- `components/products/print-labels-dialog.tsx`: chọn khổ (nhớ lần trước), số tem từng mã, nút "Mỗi mã 1 tem" / "Theo tồn kho", cảnh báo (không chặn) khi mã quá dài so với khổ tem.
- `app/print/product-labels/page.tsx`: in bằng trình duyệt như phiếu kho — hộp ghi lệnh in vào localStorage, trang in đọc lại, dựng tem theo mm, tự gọi hộp in; `?preview=1` chỉ xem.
- Tổng kho: nút in cạnh mã vạch từng dòng + "In mã vạch (N)" trên thanh hàng loạt. Cột mã 13%, mã vạch cỡ 11px; có cột Đang ở thì bảng tối thiểu 1.040px.

**Kiểm local:**
- Bộ vẽ: EAN-13 giải mã ngược bằng bảng độ rộng gõ độc lập đúng 5/5 mã; Code 128 trùng từng mô-đun với bộ vẽ backend 8/8 chuỗi. Frontend KHÔNG có bộ chạy test → đây là kiểm một lần bằng script tạm, không có test lưu lại.
- Trang in (xem trước, 70 tem gồm tên 90 ký tự, mã tự nhập 24 ký tự, mã nhà sản xuất): 50×30 → 70 trang, tem đúng 50×30 mm; 35×22×3 → 24 trang, trang 109×22 mm; A4 → 2 trang 65 + 5, lề đo được 4,7 / 10,7 mm; 0 tem tràn. Bề rộng mô-đun mã 13 số: 0,416 / 0,283 / 0,311 mm (đều ≥ 0,25).
- Hộp in: mở từ nút cạnh mã vạch và từ thanh hàng loạt; "Theo tồn kho" điền đúng 100; lệnh in ghi đúng; sáng + tối đọc rõ (ô xem trước dùng màu cố định).
- Bảng Tổng kho có nút in: 1280 / 1366 / 1440 / 1700, có + không cột Đang ở — 0 ô tràn, mã vạch 1 dòng. Có cột Đang ở: hai cột tiền 94px (trước 95px), bảng 1.040px nên ở 1366 xuất hiện cuộn ngang 11px (trước không cuộn). tsc + eslint sạch.
- **CHƯA kiểm:** in ra giấy thật trên máy in tem / A4 và QUÉT thử tem in ra (lệch lề, vạch nhòe chỉ lộ khi in thật); hộp in của trình duyệt (trong khung xem thử em chỉ dùng `?preview=1`); tài khoản nhân viên; tem cho mã tự nhập dài (chỉ có cảnh báo).

**⏳ Trước khi lên prod:** anh in thử 3 khổ trên máy thật rồi quét; chọn cách điền mã cho sản phẩm cũ trên prod; thử hàm `product_new_barcode()` trên Supabase sau REVOKE. Còn lại: mobile quét mã vạch, cột mã vạch trong Excel.

**Dữ liệu thử thêm trong DB local:** `TESTCHEP-M` / `TESTCHEP-L` (chép qua cửa Sao chép từ sàn).

### 6.5 Push + kiểm prod (05/11 đêm)

- Commit `7aff59f6` (Tổng kho sản phẩm riêng, nối một chiều, mã vạch, in tem), push cùng commit lát 3.9 `ebbf64b2` theo lời anh ("dọn dẹp trước cho sạch sẽ đi rồi commit và push cả 2"). Render `/health` = `7aff59f6` → migration `20261105220000_product_barcode` đã áp.
- Prod shop công ty (màn 1920, chỉ xem): cột "Mã SKU / Mã vạch" có, không còn nút "Nối gian" / mã sàn trong bảng, chip "Bán trên" mở hộp nhỏ chỉ xem, trang `/print/product-labels` có. Sản phẩm cũ chưa có mã vạch (đúng thiết kế, chờ điền).
- Sửa kèm sau khi đo prod: chip ở dòng CHA tự xuống dòng + đệm px-1.5 (trước tràn 3px ở ô 168px). Mục "Thấy khi làm, CHƯA sửa" ở mục 6 về dòng cha coi như đã xong.
- ⏳ **Chờ anh:** (1) cách điền mã vạch cho sản phẩm cũ trên prod — `npx tsx scripts/backfill-product-barcode.ts run` trên Render Shell của worker, hoặc em thêm việc chạy một lần lúc khởi động với nhịp chậm; (2) in thử 3 khổ tem trên máy thật rồi quét; (3) mobile quét mã vạch + cột mã vạch trong Excel.

### 6.6 Máy tự điền mã vạch cho sản phẩm cũ — nhịp chậm (05/11 đêm, anh chọn "Máy tự điền chậm")

- **Vì sao không điền trong migration / không chạy script tay:** điền là ghi lại mọi dòng `Product` (và các chỉ mục của nó) trong lúc Supabase hụt Disk IO; Render Shell thì hay bị chặn. → worker điền dần, lô nhỏ, có nghỉ.
- **Mã:** `services/product-barcode-backfill.ts` (MỘT bước: duyệt lô theo `id > con trỏ`, một câu UPDATE cho dòng còn NULL, ghi con trỏ) · `workers/product-barcode-backfill.ts` (vòng lặp: bắt đầu sau khi worker lên 3 phút, lô 100 dòng, nghỉ 15 giây ≈ 400 dòng / phút — anh Trung giãn thêm cùng đêm: "phần này cứ làm chậm giãn cách ra cũng được, chỉ cần tức thì cho sản phẩm mới tạo"; bản đầu là 200 dòng / 3 giây; lỗi một bước nghỉ 5 phút rồi thử lại; không qua pg-boss) · bảng mới `maintenance_jobs` (migration `20261105233000_maintenance_jobs`, model `MaintenanceJob`, RLS bật): một dòng / một việc, `cursor` + `processed` + `doneAt`.
- **Hai con số 100 dòng / 15 giây là em TỰ CHỌN** (chưa đo trên prod; 100.000 sản phẩm mất khoảng 4 giờ). Sản phẩm MỚI không chờ worker: có mã ngay lúc tạo nhờ DEFAULT của cột. Chỉnh không cần deploy mã: `PRODUCT_BARCODE_BACKFILL_BATCH`, `PRODUCT_BARCODE_BACKFILL_PAUSE_MS`; tắt hẳn `PRODUCT_BARCODE_BACKFILL_OFF=1` (env của worker).
- **Tính chất:** đi MỘT lượt theo khóa chính là đủ (sản phẩm tạo sau migration luôn có mã nhờ DEFAULT); worker khởi động lại thì đi tiếp từ con trỏ; xong hẳn (`doneAt`) thì các lần khởi động sau chỉ đọc một dòng `maintenance_jobs`, không đụng `Product`. Chạy trùng hai tiến trình vẫn an toàn (UPDATE chỉ đụng dòng `barcode IS NULL`, có khóa dòng). Không chạm `costPrice` → trigger sổ cái không chạy.
- **Theo dõi:** log worker `[barcode-backfill]` (bắt đầu / mỗi 50 bước / XONG); hoặc SQL `SELECT * FROM maintenance_jobs WHERE key = 'product-barcode-backfill'`.
- **Kiểm local:** test `product-barcode-backfill-db.test.ts` (lô 2: 2 + 2 + 1 dòng, dừng giữa chừng đi tiếp, mã khách tự nhập không bị đụng, xong thì gọi lại không ghi); chạy trọn vòng với khóa thật trên DB dev: đặt NULL 1.514 sản phẩm → 8 bước, 136 ms, 0 sai / 0 trùng, 3 mã có sẵn giữ nguyên, `doneAt` có; tsc sạch; vitest `src/lib src/routes src/marketplace src/services src/workers` 98 tệp / 843 qua.
- **CHƯA kiểm:** chạy worker như một tiến trình trên máy (chỉ gọi hàm bước); tốc độ và tải Disk IO thật trên Supabase; hàm `product_new_barcode()` dưới vai trò backend trên Supabase sau REVOKE (nếu bị từ chối quyền thì worker ghi lỗi mỗi 5 phút — và khi đó TẠO SẢN PHẨM MỚI trên prod cũng lỗi, phải kiểm ngay sau deploy).
- `scripts/backfill-product-barcode.ts` ĐÃ XÓA 06/11 lúc dọn (worker là đường duy nhất điền sản phẩm cũ; hai đường cùng làm một việc là thừa).
- **Kết quả prod (05/11 ~23:45, chỉ xem):** push `3fb49c63` (worker, nhịp 200 / 3 giây) rồi `e01e99df` (giãn 100 / 15 giây); Render `/health` = `e01e99df`. Shop công ty: 405 / 418 sản phẩm ĐÃ có mã vạch (điền trong mấy phút bản đầu chạy nhịp nhanh), sản phẩm cũ nhất mang `2000000000015` = số thứ tự 1 → hàm `product_new_barcode()` chạy được dưới vai trò backend trên Supabase sau REVOKE, tức DEFAULT lúc tạo sản phẩm mới cũng chạy. 13 sản phẩm còn lại là các mã tạo gần nhất (id lớn nhất) — tới lượt khi con trỏ đi tới cuối. Bảng Tổng kho prod 1920: 57 nút in cạnh mã vạch trên trang, mã vạch một dòng, 0 ô tràn. CHƯA làm trên prod: tạo sản phẩm mới, bấm in; chưa đọc log worker / biểu đồ Disk IO.

## 7. Đồng bộ tồn theo từng sản phẩm và từng phân loại (06/11/2026 — bố cục anh duyệt, đã nối vào phần đẩy tồn ở mục 7.1; ĐÃ COMMIT + PUSH 06/11, anh: "Dọn dẹp code thừa, đảm bảo mô hình tree chuyên nghiệp, commit và push")

**Anh Trung:** "Nút đồng bộ kho hiện tại là nút tổng → anh coi đây là nút bật tổng cho các sản phẩm đã liên kết. Vậy cần nút bật cho từng sản phẩm và từng phân loại. Và phần này thì anh đang không biết sắp xếp sao cho hợp lý." → em đề xuất, anh bấm "Dựng thử local".

**Hiện trạng trước lượt này (đã đọc mã):** chỉ nối thì kho CHƯA điều khiển tồn sàn; việc đẩy tồn gác theo cờ của GIAN (`Channel.stockSyncEnabled`, mặc định tắt) ở `inventory-push.ts` (lúc xếp việc), `stock-push-worker.ts` (lúc đẩy), `stock-reconcile.ts` (đối soát 6 giờ), `routes/products.ts` (màu chip). Bật gian = ghi đè tồn mọi SKU đã nối.

**Bố cục (ở trang Sản phẩm trên sàn — Tổng kho vẫn chỉ xem):**
| Cấp | Chỗ | Ý nghĩa |
|---|---|---|
| Phân loại | công tắc trên dòng phân loại (xổ dòng sản phẩm), ở cột "Đồng bộ tồn" — ngay SAU cột "Trạng thái" (SKU kho đã nối + có thể bán) | công tắc THẬT: phân loại này có nhận tồn từ kho không |
| Sản phẩm | cột mới "Đồng bộ tồn" trên dòng sản phẩm; bật một phần hiện viên "3/6" | bật / tắt mọi phân loại ĐÃ NỐI của sản phẩm |
| Gian | nút "Đồng bộ tồn theo gian a/b" cạnh ô tìm (a/b = đang bật / đã nối của gian đang lọc) → mở hộp cài đặt + màn so sánh sẵn có | bật / tắt hàng loạt cả gian |
- **Thứ tự cột — anh Trung chốt 06/11: "Kết nối trước - đồng bộ sau thì em phải hoán đổi vị trí 2 cột đó cho nhau"** → Sản phẩm trên sàn · Phân loại · Giá · Tồn sàn · **Trạng thái (kết nối)** · **Đồng bộ tồn** · thao tác. Bản đầu em đặt công tắc trước cột Trạng thái (giữa "tồn sàn" và "SKU kho") — sai trình tự khách làm, đã đổi. Cột Trạng thái rộng 144px; ở dòng phân loại nó ghi mã SKU kho đã nối (đọc đủ, mã dài xuống dòng sau dấu gạch, không biểu tượng) + "có thể bán N" ở dòng dưới. Đo lại 1280 / 1366 / 1440 / 1700 + tối: 0 ô tràn, không cuộn ngang, mã SKU 17 ký tự vừa một dòng.
- Thanh hàng loạt (tick nhiều sản phẩm): thêm "Bật đồng bộ tồn" / "Tắt đồng bộ tồn".
- Bật mà số sàn sẽ đổi → hộp xác nhận liệt kê "sàn 20 → 13" (tối đa 8 dòng), cảnh báo riêng khi có dòng về 0; số sàn đã bằng số kho thì bật thẳng. Tắt thì làm ngay.

**Lưu trữ:** cột mới `ChannelProduct.stockSyncEnabled` cho phép NULL (migration `20261106001000_channel_product_stock_sync_override`): NULL = theo công tắc của gian, true / false = khách đặt riêng; trạng thái thật = `stockSyncEnabled ?? channel.stockSyncEnabled`. Nhờ NULL = theo gian nên KHÔNG phải điền dữ liệu cũ, hành vi hôm nay giữ nguyên. Bật / tắt cả gian (`PUT /inventory/sync-channels/:id`) xóa mọi ghi đè của gian; gỡ nối cũng về NULL. Liên kết mới để NULL → tự theo gian.

**Mã (local):** backend `routes/mappings.ts` (`POST /mappings/stock-sync`, `GET /mappings/stock-sync/summary`, danh sách kèm công tắc gian + "có thể bán" của SKU kho), `routes/inventory.ts`; web `channel-products-page.tsx`, `shared.ts` (`isStockSyncOn`, `stockSyncChanges`), `stock-sync-confirm-dialog.tsx`, `lib/api.ts`.

**(Bản dựng thử đầu chỉ lưu + hiện trạng thái — đã nối thật ở mục 7.1 bên dưới.)**

**Kiểm local (demo, seed 24 dòng sàn `7770…` + SKU kho `WSYNC-*`: áo thun 6 phân loại ở Shopee + Lazada, quần jean tên 130 ký tự 12 phân loại TikTok mã 19 số, tồn 1.234.567):** bật cả sản phẩm → hộp "1 phân loại sẽ đổi số: sàn 30 → 25" → xác nhận → 6/6; tắt một phân loại → 5/6, không hỏi; sản phẩm Lazada → hộp 3 dòng + cảnh báo về 0 → Hủy giữ nguyên; viên số theo gian 5/28 → 7/28. Đo 1280 / 1366 / 1440 / 1700: 0 ô tràn, không cuộn ngang (bảng min-w 880 → 940, vừa khung 943px ở 1280), mọi công tắc thẳng một cột; tối 1440 đọc rõ. tsc BE + FE, eslint sạch. **Chưa kiểm:** nút tổng mở hộp cài đặt theo gian (mới gắn, chưa bấm thử), thanh hàng loạt, backend chưa có test cho hai route mới, sản phẩm từ 50 phân loại.
- Bẫy gặp: đoạn chữ JSX có `&ldquo;` bị cắt khoảng trắng đầu ("3phân loại") → viết `{" "}` + ký tự ngoặc thật.

**Lát tiếp (khi anh chốt bố cục):** (1) nối bốn chỗ gác sang trạng thái theo phân loại + test, bật riêng thì xếp việc đẩy ngay; (2) chip / hộp nhỏ "Bán trên" ở Tổng kho theo phân loại; (3) dời nút "Đồng bộ tồn kho" khỏi thanh công cụ Tổng kho; (4) lịch sử ai bật / tắt.

**Dọn local:** trong `backend/` chạy bản seed ở scratchpad phiên với `--clean` (xóa SKU kho `WSYNC-*` và dòng sàn externalId `7770…`).

### 7.1 NỐI công tắc phân loại vào phần đẩy tồn (06/11/2026, anh: "Ổn, nối tiếp")

**Một nguồn điều kiện** (`integrations/inventory-push.ts`): `stockSyncOn(dòng, gian)` = `dòng.stockSyncEnabled ?? gian.stockSyncEnabled`, và `STOCK_SYNC_ON_WHERE` (điều kiện Prisma tương đương). Mọi chỗ gác dùng chung, đừng viết lại.

| Chỗ gác | Trước | Nay |
|---|---|---|
| Cửa xếp việc `writePushRows` (mọi biến động kho, đối soát, sync tay không force) | lọc gian đang bật | lọc DÒNG đang bật (`STOCK_SYNC_ON_WHERE`); `force` (bật cả gian) vẫn bỏ qua công tắc |
| Worker đẩy `stock-push-worker.ts` | job tự động hủy khi gian tắt | hủy khi dòng đang tắt; dòng bị TẮT RIÊNG thì hủy cả job forced |
| Đối soát 6 giờ `stock-reconcile.ts` | chỉ gian đang bật | VẪN chỉ gian đang bật (xem 7.2); trong gian đó dòng lệch đang TẮT RIÊNG chỉ đếm, không đẩy; câu trên dòng thời gian có ca "đẩy một phần" (`describeReconcile`) |
| Chip Tổng kho `routes/products.ts` | "off" theo gian | "off" theo dòng; `stockMismatch` cũng theo dòng |

**Bật / tắt riêng** (`POST /mappings/stock-sync`): BẬT → xếp việc đẩy ngay cho các SKU kho đó trên đúng các gian đó (không force); TẮT → `dropPendingStockPushJobs` rút MỌI việc đang chờ của các dòng đó, kể cả việc forced của lượt bật cả gian trước đó (tắt riêng là ý chí cụ thể nhất, đến sau thì thắng — worker cũng gác như vậy). Trả `queued` / `dropped`; web báo "đang đẩy tồn kho lên sàn" hoặc "chưa có gì để đẩy".
**Bật / tắt cả gian** giữ nguyên hành vi cũ + xóa mọi ghi đè của gian. **Chưa đặt riêng dòng nào = y như trước** (có test).

**Test:** `stock-push.test.ts` thêm 7 ca (stockSyncOn; gian tắt + bật riêng; gian bật + tắt riêng; không ghi đè = như cũ; force bỏ qua công tắc; rút job đúng dòng, không giật job worker đang cầm; ba câu đối soát). vitest `src/lib src/routes src/marketplace src/services src/workers` + ba tệp test đẩy tồn: 101 tệp / 877 qua; tsc BE + FE, eslint sạch.
**11 tệp test khác của `src/integrations` (sổ cái, quảng cáo, dòng tiền, xóa gian, escrow) đang ĐỎ trên DB dev** — đã chạy lại 4 tệp trên mã đã commit (stash) vẫn đỏ y hệt → có từ trước, phụ thuộc dữ liệu DB dev, không do lượt này; CHƯA tìm nguyên nhân.

**Thử trọn đường trên local** (gắn tạm token giả cho gian Shopee demo; máy chủ local vai web không chạy worker nên không gọi sàn): gian tắt, bật riêng một phân loại → đúng 1 việc đẩy "bật đồng bộ tồn theo phân loại", chip Tổng kho của SKU đó sang "đang đẩy", gian Lazada cùng SKU vẫn "chưa bật"; tắt riêng → việc bị rút, chip về "chưa bật". Bật cả gian → 6 việc forced, 0 ghi đè, 6/6; tắt riêng một dòng → rút 1, còn 5. Đã trả lại token rỗng, xóa việc đẩy + nhật ký thử.
- Bẫy gặp: chạy `vitest stock-queue.test.ts` trên DB dev sẽ NHẶT cả việc đẩy thật đang chờ của DB dev (6 việc thử bị nó xử lý, ghi 6 dòng nhật ký lỗi token) → đừng để việc đẩy thật nằm chờ khi chạy test đẩy tồn.

**CHƯA kiểm:** worker đẩy thật lên sàn với công tắc theo dòng (cửa gác của worker mới đọc mã + qua tsc, không có test tự động vì cần giả lập sàn); đối soát 6 giờ chạy thật; nút tổng theo gian và thanh hàng loạt trên giao diện (chưa bấm); gian thật có token.

**Lên prod cần biết:** migration `20261106001000_channel_product_stock_sync_override` chỉ thêm một cột NULL trên `ChannelProduct` (lấy khóa có thử lại), không điền dữ liệu; không ghi đè nào tồn tại nên ngày đầu hành vi y như cũ. Lát còn lại: lịch sử ai bật / tắt; dời nút "Đồng bộ tồn kho" khỏi thanh công cụ Tổng kho; liên kết MỚI ở gian đang tắt mặc định tắt (theo gian) — đúng ý "nối trước, đồng bộ sau".

### 7.2 Dọn trước khi push + việc còn mở (06/11/2026)

**Dọn:** bỏ trường `overrides` của `GET /mappings/stock-sync/summary` (không nơi nào dùng); xóa `backend/scripts/backfill-product-barcode.ts` (README còn 51 script); docs/README thêm mục 7; DB dev xóa dữ liệu thử `WSYNC-*` / `7770…`.

**Quyết định lúc rà rủi ro — đối soát 6 giờ KHÔNG mở rộng sang gian đang tắt.** Bản nối đầu cho vòng đối soát lấy cả "gian tắt nhưng có phân loại bật riêng". Em rút lại trước khi push vì hai lý do, đều chưa đo được trên prod:
1. Tìm các gian đó = lọc `ChannelProduct.stockSyncEnabled = true` trên cả bảng mỗi 6 giờ, chưa có chỉ mục → quét bảng lớn trong lúc Supabase hụt Disk IO. Dựng chỉ mục một phần thì phải quét bảng một lượt dưới khóa chặn ghi (dự án không dùng CONCURRENTLY vì Prisma bọc migration trong giao dịch).
2. Đối soát một gian là hỏi sàn tồn của MỌI SKU đã nối của gian đó (`refreshLinkedChannelStock`), không riêng dòng đang bật → gian 5.000 SKU chỉ bật 2 dòng vẫn tốn 5.000 SKU hạn mức gọi sàn mỗi 6 giờ.
→ Phân loại bật riêng ở gian đang tắt: được đẩy NGAY lúc bật và mỗi lần kho biến động, nhưng CHƯA có lưới đối soát định kỳ vớt lệch. Ghi rõ trong chú thích `stock-reconcile.ts`.

**⏳ Việc còn mở (theo thứ tự em đề xuất):**
1. Lưới đối soát cho phân loại bật riêng ở gian tắt: đếm dòng `ChannelProduct` trên prod → chỉ mục một phần `("channelId") WHERE "stockSyncEnabled"` + cho `refreshLinkedChannelStock` chỉ hỏi sàn các dòng đang bật.
2. Test cho cửa gác của worker đẩy (cần giả lập sàn) và cho hai route `/mappings/stock-sync*`.
3. Lịch sử ai bật / tắt (ghi vào `mapping_logs`).
4. Dời nút "Đồng bộ tồn kho" khỏi thanh công cụ Tổng kho sang hẳn trang Sản phẩm trên sàn (anh chưa chốt).
5. 11 tệp test `src/integrations` đỏ sẵn trên DB dev (sổ cái, quảng cáo, dòng tiền, xóa gian, escrow) — tìm nguyên nhân.

- **Push + kiểm prod (06/11):** commit `cad2c404`, Render `/health` = `cad2c404` → migration `20261106001000_…` đã áp. Prod shop công ty (màn 1920, CHỈ XEM, không bấm công tắc nào): trang Sản phẩm trên sàn có cột Trạng thái rồi Đồng bộ tồn, nút "Đồng bộ tồn theo gian 0/357", 0 ô tràn, không cuộn ngang; `/mappings/stock-sync/summary` 200 (2 gian, 357 phân loại đã nối, 0 đang bật); danh sách trả `stockSyncEnabled: null` + "có thể bán"; Tổng kho tải được, chip đều "chưa bật" (shop chưa bật gian nào). Chưa làm trên prod: bật / tắt thật, worker đẩy thật.
- **Chuẩn cắt tên sản phẩm (anh xem prod 06/11: "Tên sản phẩm dài quá, rút ngắn ký tự đi em. Mình đã có chuẩn rồi"):** trên màn 1920 cột tên rộng 919px nên tên dài 886px hiện trọn. Chuẩn đã có ở bảng Giá vốn (22/10: "cắt theo bề rộng + tooltip đủ tên", `max-w-[26rem] truncate`) nhưng viết rải rác bằng chữ → gom thành hằng `PRODUCT_NAME_CLAMP` trong `lib/typography.ts`, áp cho tên sản phẩm + tên phân loại ở trang Sản phẩm trên sàn, và thay 4 chỗ viết tay (bảng Giá vốn ×3, Phiếu nhiều mã ×1). Bảng mới có cột tên sản phẩm: dùng hằng này + `title` tên đủ.

## 8. Khách xin "công nợ" trong Tổng kho — khảo sát đối thủ 08/11/2026 (anh: "như vậy không khác gì phần mềm kế toán"; CHƯA LÀM, chờ anh chốt)

**Câu hỏi:** phần mềm quản lý bán hàng / kho khác có làm công nợ không, đặt ở đâu? (Đọc help chính thức bằng WebFetch; ba trang help.nhanh.vn / help.haravan.com / support.kiotviet.vn không tải được nên Haravan CHƯA xác nhận, Nhanh đọc qua bảng giá.)

| Phần mềm | Công nợ NCC (phải trả) | Đặt ở đâu | Công nợ khách (phải thu) |
|---|---|---|---|
| KiotViet | Có | Đối tác/Mua hàng → **Nhà cung cấp → tab "Nợ cần trả NCC"**: từng phiếu nhập, ô "Trả cho NCC" → tạo phiếu chi (Sổ quỹ), nút "Điều chỉnh", chiết khấu NCC | Có, ở hồ sơ Khách hàng |
| Sapo | Có | Help xếp trong **"Sản phẩm và kho hàng" → "Đơn nhập hàng và hoàn trả"**: "Khởi tạo & ghi nhận công nợ NCC", "Thanh toán công nợ đơn nhập hàng"; tổng hợp ở Báo cáo công nợ NCC; 2025 thêm app "Quản lý công nợ" riêng (KH + NCC + ĐVVC) | Có |
| MISA eShop | Có | **Nhập hàng** (ghi nợ / trả ngay, "đã trả bao nhiêu, còn nợ bao nhiêu") + hồ sơ **Nhà cung cấp**; trả hàng mua = giảm trừ công nợ | Có |
| Pancake POS | Có | Menu **Tài chính → Công nợ** (không nằm trong Sản phẩm/Kho); phải trả TỰ SINH khi phiếu nhập kho có NCC chuyển "Đã nhập hàng", phải thu tự sinh khi đơn "Đã gửi hàng" | Có |
| Nhanh.vn | Có | **Gói Kế toán** bán thêm 100k/cửa hàng/tháng: thu chi + công nợ NCC / KH / nhân viên / đối tác trả góp — module riêng | Có |
| Salework | **Không** | Kho vận → NCC chỉ có thông tin + số đơn đặt + hàng nhập; "Công nợ" nằm ở Salework Tài chính và CHỈ là phải thu từ sàn Shopee/Lazada/TikTok/Tiki | Chỉ sàn |
| UPOS | Có | Mục Nhà cung cấp ("lô hàng đã nhập → công nợ cần đối soát"), không trong kho | Có |
| Odoo | Không trong Inventory | Purchase tạo Vendor bill → **Accounting** (Aged Payable); Inventory không có số nợ | Accounting |
| Zoho Inventory | Có | Ngay trong app Inventory: Bills, Payments Made, Vendor Balance report (mục Purchases) | Có (Invoices) |
| Cin7 Core | Có | Suppliers → Supplier Deposits / Bulk Supplier Payments; có module kế toán cơ bản | Có |

**Kết luận rút ra**
1. Không ai gọi đây là "kế toán". Mọi phần mềm bán hàng VN đều có công nợ NCC, nhưng ở dạng **ĐUÔI CỦA PHIẾU NHẬP**: phiếu nhập ghi "đã trả X, còn nợ Y", hồ sơ NCC cộng dồn "còn nợ". Không có định khoản, TK 331, đối trừ chứng từ, tuổi nợ — những thứ đó mới là phần mềm kế toán (MISA SME, Odoo Accounting).
2. Hai trường phái vị trí: gắn vào **Nhập hàng / Nhà cung cấp** (KiotViet, Sapo, MISA eShop, UPOS, Zoho) hoặc tách menu **Tài chính** (Pancake, Nhanh, Salework). Đa số đặt cạnh phiếu nhập.
3. Phần mềm thuần đa sàn (Salework) KHÔNG làm công nợ NCC — nhưng Salework cũng chưa có phiếu nhập có giá nhập theo NCC như Hubsell đã làm 05/11 (mục 5.7).
4. Hubsell đã có 80 % nền: `stock_vouchers.supplierId`, `purchase_lines` giá nhập, tab Nhà cung cấp 2 góc nhìn. Thiếu đúng 2 số trên phiếu nhập (đã trả / còn nợ) + cột "Còn nợ" ở tab Nhà cung cấp + nút "Ghi trả tiền". Phải thu từ sàn đã có sẵn (Dòng tiền, ví sàn, escrow).

**Em đề xuất ranh giới nếu anh gật (chưa làm):** chỉ công nợ **phải trả NCC theo phiếu nhập**, đặt trong tab Nhà cung cấp sẵn có + phiếu nhập; KHÔNG menu "Công nợ" riêng, KHÔNG công nợ khách lẻ / nhân viên / đối tác, KHÔNG định khoản hay tuổi nợ, KHÔNG đụng Dòng tiền (tiền trả NCC đã là chi phí nhập hàng qua giá vốn — cộng thêm là đếm hai lần). Câu cần hỏi khách trước: "công nợ" khách nói là nợ NCC hay nợ khách sỉ lấy hàng? Nếu là khách sỉ offline thì đó là bán hàng/CRM, không phải kho.

### 8.1 ĐÃ LÀM (08/11/2026 đêm, anh: "Làm bản hẹp NCC") — ĐÃ PUSH 08/11, prod OK

**Nguyên tắc giữ đúng ranh giới ở trên:** công nợ = đuôi của TỪNG PHIẾU NHẬP có nhà cung cấp; không menu Công nợ, không công nợ
khách / nhân viên / đối tác, không định khoản, không tuổi nợ, KHÔNG ghi vào Dòng tiền (tiền trả NCC đã nằm trong giá vốn — cộng
thêm là đếm hai lần). Giá trị phiếu dùng CÙNG luật `sumVoucherCost` (giá nhập dòng, không có thì giá vốn lúc lập) — một con số
cho cột Giá trị, bản in và công nợ.

**Dữ liệu** (migration `20261108230000_supplier_payments`, RLS bật, không đụng bảng nóng):
- `stock_vouchers.paidAmount` (Σ đã trả) + `debtAmount` (= totalCost − paidAmount, ≥ 0, ghi sẵn để lọc / cộng). **NULL = không
  theo dõi**: phiếu xuất, phiếu không ghi NCC, phiếu lập trước 08/11, phiếu do người không thấy tài chính lập. Không gán "đã trả
  đủ" oan cho phiếu cũ — chủ shop tự ghi khi cần.
- Bảng `supplier_payments`: mỗi lần trả tiền cho MỘT phiếu một dòng (kể cả trả ngay lúc lập — ghi chú "Trả đủ / Trả một phần khi
  nhập hàng"), có người ghi. Bất biến: `paidAmount` = Σ amount của phiếu.

**Backend** (`lib/stock-voucher.ts` + 12 test mới, `routes/inventory.ts`, `routes/inventory-suppliers.ts`; chỉ `canSeeFinancials`):
- `POST /adjust-bulk` nhận `payment: {mode: full | none | partial, amount?}` — chỉ phiếu NHẬP có NCC; không gửi → không theo dõi.
  `partial` phải 0 < amount < giá trị phiếu.
- `GET /vouchers` thêm `paidAmount`, `debt`, lọc `debt=1`, `debtSummary` (số phiếu + tổng nợ theo NCC đang lọc).
  `GET /vouchers/:id` thêm `payments[]` (mới nhất trước).
- `POST /vouchers/:id/payable` = bắt đầu theo dõi "chưa trả" (ghi nợ toàn bộ) cho phiếu chưa theo dõi.
- `POST /vouchers/:id/payments {amount, paidAt?, note?}` = ghi một lần trả, khóa dòng `FOR UPDATE`, **không cho trả quá số còn
  nợ** (400 nêu số còn nợ). `DELETE /vouchers/:id/payments/:pid` = xóa lần ghi nhầm, đã trả tính lại = Σ còn lại.
- `PATCH /vouchers/:id` (sửa giá nhập) tính lại `debtAmount` theo giá trị mới (còn nợ kẹp về 0, không âm); bỏ NCC khi phiếu đã có
  lần trả → 400 "xóa các lần trả trước".
- `GET /suppliers` thêm `debt` + `debtVoucherCount` từng nhà (groupBy `debtAmount > 0`, **không theo khoảng ngày** — nợ là số dư)
  và `totalDebt`.

**Web:**
- Phiếu nhiều mã: khối **"Thanh toán nhà cung cấp"** (Segmented Đã trả đủ · Chưa trả · Trả một phần + ô tiền) chỉ hiện khi đã
  chọn NCC và có giá nhập (giá trị > 0); mặc định **Đã trả đủ** (như KiotViet / Sapo — ghi nợ là việc chủ động). Dải kết quả
  ghi "Còn nợ nhà cung cấp X đ — ghi trả tiền sau ở Tổng kho › Phiếu kho".
- Phiếu kho: cột **Thanh toán** (chip "Đã trả đủ" xanh / "Còn nợ X" vàng / "Chưa ghi" / "—"), chip lọc **"Còn nợ NCC · n"** có số
  đếm, nút **Ghi trả tiền** (icon bàn tay tiền, vàng khi còn nợ) mở `suppliers/supplier-payment-dialog.tsx`: ba ô Giá trị · Đã trả ·
  Còn nợ, ô tiền (điền sẵn số còn nợ) + ngày + ghi chú, lịch sử các lần trả (xóa 2 bước), nút "Ghi nợ toàn bộ" cho phiếu chưa theo dõi.
- Tab Nhà cung cấp: cột **Còn nợ** (vàng, tooltip số phiếu), sắp xếp được; chip **"Còn nợ · n"** + dòng "Tổng còn nợ nhà cung
  cấp"; Excel thêm cột Còn nợ. Bấm dòng NCC vẫn sang Phiếu kho lọc theo nhà đó → ghi trả tiền ở đó.
- Bản in phiếu nhập: dòng "Đã thanh toán: X · Còn nợ nhà cung cấp: Y" hoặc "Đã thanh toán đủ" (chỉ phiếu đang theo dõi).

**Kiểm local (DB dev, tài khoản reviewer@hubsell.vn "Hubsell Demo Store", backend-http :4010, web :3000 tạm trỏ http):**
- Seed qua API thật: 6 NCC (một tên 60 ký tự), 7 phiếu nhập (trả đủ 8 chữ số, chưa trả 26.650.000, trả một phần 10/24,8tr, không
  gửi payment → "Chưa ghi", không NCC → "—"); 2 lần trả + xóa 1 lần trên API; lỗi mong đợi đúng: partial ≥ tổng (400), trả quá
  số nợ (400 "chỉ còn nợ 18.650.000"), phiếu không NCC (400). Tổng nợ 45.050.000 = 21,65 + 7,92 + 14,8 + 0,68 khớp tính tay.
- UI: ghi trả 1.650.000 qua hộp → toast + ba ô đổi (6.650.000 / 20.000.000) + lịch sử 2 dòng; xóa lần trả → về 21.650.000; chip
  lọc Còn nợ 4/6 nhà; bản in có dòng Đã thanh toán / Còn nợ. Đo JS ô tràn: tab Nhà cung cấp **0** ở 1280 / 1440 / 1700; Phiếu kho
  cuộn ngang trong hộp (bảng 1.598 px, đã rộng sẵn từ trước — cột mới +144), ô tiền không tràn; dark soi bảng + hộp OK (không lớp `dark:`).
- tsc backend + frontend sạch, eslint 7 tệp sạch, vitest `stock-voucher` 18/18.
- **Chưa kiểm:** tệp Excel tải về; tài khoản nhân viên không thấy tài chính trên UI (API đã chặn 403); mobile (không đụng).
- Lập phiếu thật trên UI Phiếu nhiều mã với "Trả một phần" 1.000.000 / 2.300.000 → PN-261108-81CE, dải kết quả "Còn nợ nhà cung cấp 1.300.000 đ", DB đúng (paid 1tr, debt 1,3tr, 1 dòng supplier_payments "Trả một phần khi nhập hàng").
- **Đã dọn (anh: "Dọn seed, commit, push"):** xóa 8 phiếu / 11 dòng nhập / 5 lần trả / 6 NCC / 11 dòng nhật ký, trả tồn 10 SKU về đúng số gốc (kiểm lại từng mã); `frontend/.env.local` đã trả về https:4000.

**Anh chốt 08/11 khuya (sau khi lập phiếu thật PN-261108-2EC8 trên prod, trả 100.000 / 180.000):**
- Bản in phiếu GIỮ cột Mã SKU, KHÔNG in mã vạch 13 số, không in cả hai (mã vạch là mã nội bộ cho tem / máy quét; NCC và kế toán chỉ biết SKU; A4 không dư chỗ). Đừng đề xuất lại.
- KHÔNG chặn hộp Ghi trả tiền với phiếu chưa ghi giá nhập ("chắc không cần"): công nợ phiếu không có giá nhập tính trên giá vốn mặc định theo đúng luật một con số; khách muốn chuẩn thì gõ giá nhập.

**06/12/2026 — `stock_vouchers` có thêm cột `kind`** (`STOCK` | `OPENING_DEBT`): khoản NỢ ĐẦU KỲ nhà cung cấp là một chứng từ không có dòng hàng nằm chung bảng này (số `DK-…`, `lineCount` 0, `totalCost` = số nợ) để mọi tổng "còn nợ" và hộp trả tiền ở trên chạy sẵn. Mã mới đọc `stock_vouchers` như PHIẾU KHO (đếm phiếu, cộng giá trị nhập, in, sửa dòng) phải lọc `kind = 'STOCK'`. Chi tiết: [BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md](BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md) mục 43.


## 9. Kiểm kê bằng máy quét — quét liên tục, con trỏ ở lại ô quét (09/11/2026; ĐÃ PUSH `8315c2f3` + `dbb672c9`, prod OK — xem 10.4)

Khách nguyenvanmanh1120@gmail.com thử Kiểm kê bằng máy quét thật (ca đầu tiên có máy quét thật — mục 6.3 ghi "CHƯA kiểm: máy quét thật") và báo: quét xong ô đếm nhảy số lạ, quét lần 2 không cộng mà ra số cam nghìn tỷ, quét mã khác thì số rơi vào dòng dưới; mỗi lần quét phải chỏ chuột lại ô quét. Khách muốn: đặt con trỏ MỘT lần, quét mã nào số mã đó nhảy.

**Gốc lỗi** (`frontend/src/app/products/stocktake/page.tsx`): sau mỗi lần quét trúng, mã cũ chuyển con trỏ sang ô "Thực đếm" của dòng đó. Máy quét là bàn phím — lần quét kế gõ nguyên 13 số mã vạch vào ô đếm (số tồn nghìn tỷ, cột Lệch màu cam), rồi phím Enter của máy quét đẩy con trỏ xuống ô đếm dòng dưới; lần quét thứ ba gõ tiếp vào dòng dưới. Hai trang quét kia (Phiếu nhiều mã, Cất lên kệ) vốn giữ con trỏ ở ô quét nên không dính.

**Đã sửa — ba lớp chặn:**
1. Quét xong con trỏ Ở LẠI ô quét; ô quét xóa ngay (trước khi tra máy chủ) để lần quét kế không nối vào mã cũ. Dòng vừa quét được cuộn vào giữa khung bảng (chỉ cuộn khung bảng, không cuộn trang) + tô nền `bg-sky-100`; dưới ô quét có dòng "Vừa quét: MÃ · đã đếm N". Mở trang là con trỏ vào sẵn ô quét (chỉ máy có chuột).
2. Con trỏ không nằm trong ô nhập nào (vừa bấm chip lọc, nút Chốt, chỗ trống) mà có phím gõ → tự về ô quét trước khi ký tự được nhập. Thiếu lớp này, Enter của máy quét sẽ "bấm" cái nút đang giữ con trỏ (kể cả nút Chốt kiểm kê).
3. Con trỏ đang ở một ô "Thực đếm" mà Enter một dãy ≥ 8 chữ số → coi là mã quét: trả ô đó về số trước khi con trỏ vào, cộng 1 cho đúng mã, con trỏ về ô quét.

**Ngưỡng 8 chữ số / trần 9.999.999** (mặc định em chọn, có căn cứ): mã vạch bán lẻ ngắn nhất là EAN-8 = 8 chữ số, mã vạch quản lý Hubsell 13 số; một mã kho không tồn ≥ 10 triệu cái. Số đếm > 9.999.999 tính là "ô sai số" (viền đỏ, khóa nút Chốt) — để bản nháp rác khách đang có không chốt nhầm; quét lại mã đó thì ô rác đếm lại từ 1. Backend `POST /inventory/stocktake` từ chối `counted > 9.999.999` (trước đây không có trần; số 13 chữ số sẽ tràn cột int và trả 500).

**Sửa kèm (lỗi có sẵn, lộ ra khi thử):** bản nháp "số đang đếm dở" bị mất mỗi lần tải lại trang — hiệu ứng lưu nháp chạy ngay lúc mở trang với bảng đếm rỗng, ghi đè bản nháp trước khi kịp đọc. Nay chỉ lưu sau khi phiếu của đúng vị trí đã nạp xong nháp cũ (`hydratedKey`). Kèm: cộng dồn dùng cập nhật hàm (quét dồn dập không mất lượt), quét hai lần liền một mã chưa có trong phiếu chỉ thêm một dòng.

**Đã thử trên local** (giả lập máy quét = gõ phím thật + Enter trong khung trình duyệt, 6 mã có mã vạch 13 số): quét cùng mã 2 lần → 2; mã khác → đúng dòng, con trỏ vẫn ở ô quét; bắn vào ô đếm trống và ô đếm đang có số → ô giữ số cũ, đúng mã +1; bấm chip "Chỉ hiện lệch" rồi quét → chip không bị bật/tắt, đúng mã +1; tải lại trang → nháp còn; nháp rác 14 chữ số → "1 ô sai số", nút Chốt khóa, quét lại → về 1; sáng + tối. `tsc` frontend + backend sạch.

**CHƯA kiểm:** máy quét thật (máy quét cấu hình hậu tố Tab thay cho Enter sẽ không chạy — chưa gặp); tem in MÃ SKU có chữ (vd `AT-DT-CT-NAU-L`) bắn nhầm vào ô đếm — ô số không nhận chữ nên lớp 3 không bắt được, chỉ lớp 1 + 2 che; mã chưa có trong phiếu (nhánh tra máy chủ, mã không đổi logic); bấm Chốt sau khi quét; trần backend (chưa gọi thử); mobile.

### 9.1 Anh xem local 09/11: bỏ dòng chú thích + thử mã không có trong Tổng kho

- **Anh: "Phần chú thích nhỏ này cũng không cần đâu"** → bỏ dòng "Cứ quét liên tục — …" dưới ô quét. Dòng "Vừa quét: MÃ · đã đếm N" GIỮ (chỉ hiện sau lần quét đầu) — đây là phản hồi của lần quét, không phải chú thích; anh chưa nói bỏ.
- **Thử trên local (gõ phím thật + Enter):**
  - Mã vạch không có trong Tổng kho (`8934567890123`) → thông báo đỏ `Không có SKU nào khớp "8934567890123"`, không thêm dòng, không đổi số nào, ô quét xóa trắng, con trỏ vẫn ở ô quét — quét tiếp được ngay.
  - Mã có trong Tổng kho nhưng không nằm trong phiếu (vị trí này sổ 0) → thêm một dòng cuối bảng, Sổ 0, đếm 1; quét lần 2 → 2 (vẫn một dòng).
  - Gõ tay mã SKU chữ thường (`vay01-den-l`) → nhận, thêm dòng, đếm 1.
- **Kẽ hở tìm ra và đã vá:** mã vạch đọc THIẾU một số (12 số) mà máy chủ tìm ra đúng một sản phẩm "gần giống" thì bản cũ cộng luôn vào sản phẩm đó (nhánh "chỉ ra một kết quả thì nhận", vốn để gõ tay một phần mã SKU). Nay dãy ≥ 8 chữ số phải trùng khít mã vạch / mã SKU mới được cộng; gõ tay mã có chữ vẫn giữ sự tiện tay cũ. Đã thử: 12 số → báo "Không có SKU nào khớp", không cộng.
- **Dòng thêm bằng quét mất khi tải lại trang — ĐÃ SỬA (anh: "Sửa luôn"):** bản nháp trước chỉ nhớ số của mã có trong phiếu. Nay các dòng thêm bằng quét còn số đếm được lưu riêng (`hubsell_stocktake_extra_<vị trí>`), tải lại trang nạp lại sau các dòng của phiếu. Luật: xóa trắng ô đếm của dòng đó = lần tải sau bỏ dòng; mã nay đã vào phiếu (vừa có hàng ở vị trí) thì dùng dòng của phiếu, giữ số đếm; Chốt xong xóa cả hai khóa nháp; Chốt báo 404 (có mã bị xóa khỏi kho giữa chừng): bản đầu thôi nhớ dòng thêm bằng quét; từ 9.4 phiếu tự tải lại và mã đã xóa tự rời phiếu. Đã thử local: quét 2 mã ngoài phiếu → tải lại còn đủ dòng + số, quét tiếp cộng đúng; xóa trắng một ô → tải lại dòng đó biến mất, dòng kia còn. CHƯA thử: bấm Chốt có dòng thêm bằng quét và nhánh 404 — em không bấm Chốt trên local vì chốt sẽ đổi tồn và xếp việc đẩy tồn lên sàn trong DB local.

### 9.2 Phân trang bảng Kiểm kê (09/11, anh: "Phần này em đã phân trang ra chưa")

Trước đó CHƯA phân trang: phiếu (tối đa 2.000 mã) vẽ hết trong một khung cuộn, mỗi phím gõ / lần quét vẽ lại cả bảng. Nay theo chuẩn bảng số liệu (20 / 50 / 100 dòng/trang, nhớ theo trình duyệt `hubsell_stocktake_page_size`):

- **Phân trang CHỈ Ở PHẦN VẼ.** Dữ liệu cả phiếu vẫn nằm trên máy: số đã đếm, số lệch, dò mã quét, "Chỉ hiện lệch", nút Chốt đều tính trên TOÀN phiếu — không gọi thêm máy chủ khi lật trang.
- **Quét mã nằm ở trang khác → tự lật tới trang đó**, cuộn dòng vào giữa khung, tô xanh; con trỏ vẫn ở ô quét. Dòng thêm bằng quét nằm cuối phiếu → lật tới trang cuối.
- Enter ở ô đếm cuối trang → sang ô đầu trang sau. Đổi chip lọc / vị trí / số dòng mỗi trang → về trang 1. Đổi số dòng xong con trỏ về ô quét (để ở ô chọn thì số máy quét bắn ra sẽ đổi lựa chọn).
- "· N ô sai số" ở chân trang thành nút: bấm là tới đúng ô sai đầu tiên (có thể đang ở trang khác) — không thì khách không biết vì sao nút Chốt khóa.
- Thanh phân trang chỉ hiện khi phiếu > 20 mã. Mặc định 50 dòng/trang (em tự chọn: kiểm kê đọc liền theo kệ, 20 thì lật quá dày; Tổng kho mặc định 20).
- **Đã thử local** (25 mã, 20 mã/trang): đang trang 1 quét mã trang 2 → sang trang 2, đúng dòng +1; đang trang 2 quét mã trang 1 → về trang 1; mã lạ → báo đỏ, không lật trang; Enter ô cuối trang 1 → con trỏ vào ô đầu trang 2; ô rác ở trang 2, đứng trang 1 bấm "1 ô sai số" → tới đúng ô; tải lại trang → nhớ 20 mã/trang. `tsc` + `eslint` sạch.
- **CHƯA:** đo độ mượt với phiếu 2.000 mã thật (local chỉ dựng được 25 dòng); trần 2.000 mã của phiếu giữ nguyên (mã thứ 2.001 trở đi vẫn quét vào được như mã ngoài phiếu, nay với số Sổ thật — mục 9.3).

### 9.3 Số Sổ thật cho mã quét ngoài phiếu (09/11, anh: "Sửa luôn")

- **Lỗi cũ:** dòng thêm bằng quét luôn ghi cứng Sổ = 0. Đúng với shop dùng vị trí (mã ngoài phiếu = vị trí đó không có), SAI với shop không dùng vị trí: mã ngừng bán / mã ngoài 2.000 dòng đầu vẫn có tồn. Hệ quả không chỉ là hiển thị: trang chỉ gửi lên mã có "đếm ≠ Sổ", nên đếm ra đúng 0 (hết hàng thật) mà Sổ hiện 0 thì mã đó KHÔNG được gửi → sót điều chỉnh.
- **Sửa:** lúc quét, Sổ lấy từ kết quả tra sản phẩm — không dùng vị trí = `quantityInStock`; dùng vị trí = tồn của mã ở đúng vị trí đang kiểm (không có thì 0). Lúc tải lại trang, các dòng thêm bằng quét hỏi lại máy chủ số Sổ hiện tại qua `POST /api/inventory/stocktake/rows` `{ locationId?, productIds[≤500] }` (chỉ đọc; POST vì danh sách id dài). Mã đã bị xóa khỏi kho thì máy chủ không trả về → trang tự bỏ dòng. Hỏi không được (mất mạng, backend chưa lên bản mới) → tạm dùng Sổ đã nhớ trong máy.
- **Đã thử local:** tài khoản demo@hubsell.tech (không dùng vị trí, 5 mã đang bán): quét mã ngừng bán VAY-HOA-S (tồn thật 140) → dòng mới Sổ 140, đếm 1, Lệch −139; tải lại trang → gọi `/stocktake/rows` 200, dòng còn với Sổ 140. Tài khoản admin (có vị trí): tải lại vẫn đủ 24 dòng, dòng thêm bằng quét Sổ 0. `tsc` hai phía + `eslint` sạch.
- **Thứ tự deploy:** frontend lên trước backend vẫn chạy (gọi `/rows` lỗi thì lùi về Sổ đã nhớ).
- **CHƯA:** bấm Chốt trên local; mã đã bị xóa giữa chừng (nhánh máy chủ không trả về); máy quét thật.

### 9.4 Đợt hai (09/11, anh: "commit phần này rồi tiếp tục sửa") — đợt một đã commit `8315c2f3`

- **Tem in MÃ SKU có chữ bắn nhầm vào ô đếm (lớp chặn 3b).** Ô số nuốt mất chữ nên lớp 3 (≥ 8 chữ số) không bắt được. Nay ở ô đếm, một phím in được KHÁC chữ số (chữ cái, gạch, chấm…) = mã quét: chuyển sang ô quét kèm phần chữ số vừa gõ vào ô đó (đầu mã), ô đếm về lại số cũ. Ca hay gặp: gõ tay một số đếm + Enter → con trỏ sang ô đếm kế → cầm máy quét bắn tiếp. Đánh đổi (không dùng ngưỡng thời gian): gõ tay số đếm mà CHƯA Enter rồi bắn tem có chữ thì số vừa gõ bị coi là đầu mã → báo đỏ "Không có SKU nào khớp", ô về số cũ.
- **Chốt phiếu > 500 mã lệch.** Máy chủ nhận tối đa 500 mã mỗi lần (`STOCKTAKE_MAX`); trước đây trang gửi hết một lần → lần kiểm kê đầu của shop vài nghìn mã (sổ 0, đếm ra hết) bị từ chối "Phiếu kiểm kê cần 1–500 mã" sau khi đã đếm xong. Nay trang gửi nối tiếp từng lượt 500 (`STOCKTAKE_SUBMIT_CHUNK` trong `frontend/src/lib/stocktake.ts`, phải khớp `STOCKTAKE_MAX`), mỗi lượt một giao dịch. Hỏng giữa chừng: báo "Đã chốt X/Y mã lệch thì gặp lỗi… bấm Chốt lần nữa cho phần còn lại", phiếu tự tải lại — mã đã ghi thành "khớp", số đếm còn lại vẫn giữ.
- **Phiếu tự tải lại tại chỗ** (`reloadTick`) sau khi chốt, chốt dở, hoặc Chốt báo 404 (có mã bị xóa khỏi kho giữa lúc đếm — tải lại là mã đó tự rời phiếu, kể cả dòng thêm bằng quét vì `/stocktake/rows` không trả về). Bỏ cờ `forgetExtras` của mục 9.1.
- **Ô quét không còn giữ chữ đang gõ trong state** (đọc / xóa thẳng trên ô nhập): trước đó mỗi phím máy quét bắn ra vẽ lại cả bảng.
- **Đo trên local, phiếu GIẢ 2.000 mã, 100 mã/trang, bản DEV** (máy chủ giả ngay trong trình duyệt — không ghi DB): bảng chỉ vẽ 100 dòng; phím gõ ở ô quét ~7 ms xử lý (không vẽ lại bảng); Enter của một lần quét ~90–100 ms, kể cả khi phải lật từ trang 1 sang trang 20; gõ một chữ số ở ô đếm ~70–130 ms. Bản dev chậm hơn bản build nhiều lần; CHƯA đo bản build / prod. Nếu prod còn ì khi gõ ô đếm: tách dòng thành component có `memo` để mỗi lần chỉ vẽ lại một dòng (chưa làm).
- **Đã thử nút Chốt với máy chủ giả:** 1.033 mã lệch → 3 lượt 500 / 500 / 33, báo "điều chỉnh 1.033 mã", phiếu tải lại với sổ mới, nháp xóa sạch, con trỏ về ô quét. Lỗi giả ở lượt 2 của 700 mã lệch → "Đã chốt 500/700…", 500 mã thành "khớp", còn 200 lệch, số đếm giữ nguyên.
- **Đã thử thật trên backend local:** `POST /inventory/stocktake` với số đếm 10.000.000 → 400, tồn không đổi.
- **CHƯA:** bấm Chốt THẬT vào DB local (sẽ đổi tồn + xếp việc đẩy tồn lên sàn; tài khoản demo có 18 sản phẩm sàn đang nối nên em không bấm); máy quét thật; đo bản build; trần 2.000 mã của phiếu giữ nguyên.

## 10. Tổng kho: cài nhanh cảnh báo / tồn an toàn cho nhiều SKU + cột Giá trị tồn + đổi tên cột "Đang ở" → "Vị trí" (09/11/2026; ĐÃ PUSH `b1a71642`, prod OK — xem 10.4)

Khách nguyenvanmanh1120@gmail.com xin (anh Trung chuyển, kèm ảnh khoanh hai chỗ): (1) "một nút cài đặt nhanh — tích vào nhiều sản phẩm và cài đặt cảnh báo, số lượng an toàn" thay vì mở ⋯ từng dòng; (2) "thêm cột tổng giá trị tồn = số lượng × giá vốn". Trong lúc làm anh nhắn thêm: **"Đang ở" đổi tên thành "Vị trí"** và **"phần này em chú ý tới tỉ lệ màn hình"**.

### 10.1 Nút "Cài cảnh báo & tồn an toàn"

- **Vị trí:** góc phải hàng chip lọc (chỗ anh khoanh), chỉ chủ shop. Luôn hiện để khách biết có tính năng; chưa tích dòng nào mà bấm → nhắc "Tích ô đầu dòng của các sản phẩm cần cài, rồi bấm lại nút này". Đã tích → nhãn kèm số "(N)". Không thêm nút thứ năm vào thanh xử lý hàng loạt ở đáy màn (thanh đó đã 4 nút).
- **Hộp** (`components/products/bulk-stock-settings-dialog.tsx`): hai ô giống hộp cài đặt một SKU — Ngưỡng cảnh báo sắp hết hàng, Tồn an toàn. **Ô nào để trống thì GIỮ NGUYÊN số đang có của từng SKU** (khác hộp một SKU, nơi để trống = về mặc định toàn shop). Hai ô cùng trống thì nút Áp bị khóa. Có nhập Tồn an toàn và có SKU đang nối sàn → dòng cảnh báo vàng "N SKU đang nối sàn sẽ được đẩy lại số Có thể bán". Áp xong bỏ tích hết, tải lại bảng.
- **Backend** `POST /api/products/bulk` thêm `action: "stockSettings"` kèm `lowStockThreshold` / `safetyStock` (số nguyên 0 … 1.000.000; `null` = về mặc định shop; không gửi = giữ nguyên), ≤ 500 SKU mỗi lần (frontend tự chia lượt 500), chỉ chủ shop. **Số lượt gọi sàn:** chỉ SKU có tồn an toàn THẬT SỰ đổi mới được xếp việc đẩy tồn (đọc trước khi ghi; trả về `pushed`); đổi riêng ngưỡng cảnh báo KHÔNG đẩy sàn (số Có thể bán không đổi), chỉ kiểm lại thẻ "sắp hết hàng". Khác đường sửa một SKU (`PATCH /products/:id`) vốn đẩy sàn cả khi chỉ đổi ngưỡng — chưa đụng đường đó.

### 10.2 Cột "Giá trị tồn" — co theo bề rộng KHUNG BẢNG

- Giá trị tồn = tồn kho × giá vốn; tồn âm tính 0; chưa có giá vốn → "—". Dòng cha của mẫu nhiều phân loại = tổng các phân loại đã có giá vốn (chú thích ghi mấy phân loại chưa tính). Chỉ người thấy giá vốn mới có.
- **Bản đầu em thêm hẳn một cột → laptop 1366–1440 phải cuộn ngang, cột Nhập · Xuất bị cắt; số 8–9 chữ số đè sang cột Bán trên.** Sau lời nhắc về tỉ lệ màn hình, đổi thành:
  - khung bảng ĐỦ rộng → cột riêng "Giá trị tồn" giữa Bán trên và Nhập · Xuất (chỗ anh khoanh), bề rộng cố định 7rem (112px) để không ăn vào % các cột đã đo; từ 1 tỷ trở lên hạ cỡ chữ;
  - khung hẹp hơn → ẩn cột, giá trị thành DÒNG NHỎ rút gọn dưới số Tồn kho ("≈ 298,4tr ₫", số đủ trong chú thích khi rê chuột) — cùng kiểu dòng "an toàn N" ở cột Có thể bán.
  - Ngưỡng theo container query trên khung bảng (`@container` ở CardContent; `STOCK_VALUE_SHOW` trong `components/products/stock-value.tsx`): 1.088px khi không có cột Vị trí, 1.152px khi có. Bề rộng tối thiểu của bảng GIỮ như cũ (1.000 / 1.040px).
- **Đo trên local** (JS đo chữ tràn khỏi ô; số bơm thử 298.400.000 và 998.888.888; dòng nhỏ "≈ 998,9tr ₫", "≈ 12,35 tỷ ₫"):

  | Màn | Có cột Vị trí (admin) | Không có cột Vị trí (demo) |
  |---|---|---|
  | 1280 | dòng nhỏ · cuộn ngang 97px (như trước khi sửa) | chưa đo |
  | 1366 | dòng nhỏ · cuộn 11px (như trước) | dòng nhỏ · không cuộn |
  | 1440 | dòng nhỏ · không cuộn | CỘT · không cuộn |
  | 1536 / 1700 / 1920 | CỘT · không cuộn | chưa đo (rộng hơn 1440 nên chắc chắn là cột) |

  Không ô nào của cột mới / dòng mới tràn sang ô bên. Cột Giá bán tràn 1,4px ở 1280–1366 có cột Vị trí — có từ trước, không do đợt này. Chế độ tối: bảng + hộp cài nhanh đọc được.

### 10.3 Đã thử / chưa thử

- **Đã thử local:** chưa tích mà bấm → nhắc; tích 2 SKU → nhãn "(2)", hộp mở, ô ngưỡng nhận con trỏ sẵn; nhập ngưỡng 7, để trống tồn an toàn → "Đã cài ngưỡng cảnh báo 7 cho 2 SKU", API đọc lại ngưỡng 7 và tồn an toàn KHÔNG đổi, bỏ tích hết (đã trả 2 SKU về như cũ). Gọi API thẳng trên 3 SKU CHƯA nối sàn: đặt tồn an toàn 2 + ngưỡng 4 → `pushed: 3`, Có thể bán 7 → 8; gửi lại y hệt → `pushed: 0`; trả về mặc định → như cũ. Thiếu cả hai trường → 400; số âm → 400. `tsc` hai phía + `eslint` sạch.
- **CHƯA thử:** bấm Áp có đổi tồn an toàn trên SKU ĐANG nối sàn (sẽ xếp việc đẩy tồn trong DB local — không bấm); > 500 SKU; tài khoản nhân viên (không thấy giá vốn → không có cột; không phải chủ shop → không có nút — theo mã, chưa mở thử); màn 1280 không có cột Vị trí; mobile (app mobile chưa có hai thứ này).
- **Chưa làm (không ai xin):** tổng giá trị tồn của CẢ kho (một con số ở đầu / cuối bảng); cột Giá trị tồn trong file Excel xuất ra; sắp xếp theo giá trị tồn.

### 10.4 Push + kiểm prod + dọn mã (09/11/2026 chiều)

**Push (anh: "Em push hết lên nhé"):** `8315c2f3` + `dbb672c9` (Kiểm kê) + `b1a71642` (Tổng kho), không có migration. **Kiểm prod:** backend `/health` = `b1a71642`; mở app prod bằng tài khoản chủ shop (chỉ xem, không lưu gì), màn 1920: Tổng kho có cột "Vị trí", cột "Giá trị tồn" (100 dòng, số dài nhất 298.400.000 ₫, không ô nào tràn, không cuộn ngang) và nút "Cài cảnh báo & tồn an toàn"; Kiểm kê 187 mã vẽ 50 dòng/trang, con trỏ nằm sẵn ô quét, hết dòng chú thích. CHƯA làm trên prod: quét thật, bấm Chốt, bấm Áp cài hàng loạt.

**Dọn mã (anh: "Dọn dẹp code thừa … đảm bảo mô hình tree chuyên nghiệp") — không đổi hành vi, đã commit + push cùng ngày:**
- Trang Kiểm kê chỉ còn điều phối giao diện: luật (mã quét ≥ 8 chữ số, trần số đếm, lượt chốt 500, cỡ trang) + đọc / ghi bản nháp trình duyệt → `frontend/src/lib/stocktake.ts`. Trang không còn gọi `localStorage` trực tiếp.
- Giá trị tồn: `stockValueOf`, `groupStockValue`, ngưỡng hiện / ẩn `STOCK_VALUE_SHOW`, ô `StockValueAmount` (dùng chung cho dòng lá và dòng cha, trước lặp hai lần), dòng nhỏ `StockValueSubline` → `frontend/src/components/products/stock-value.tsx` (luật: helper của trang ở `components/<nhóm>/`).
- Backend: một hàm `parseStockSettings` (`routes/products.ts`) đọc tồn an toàn + ngưỡng cảnh báo cho cả `PATCH /products/:id` và `POST /products/bulk` (trước mỗi nơi tự kiểm một kiểu) — hệ quả duy nhất: sửa một SKU nay cũng có trần 1.000.000 như cài hàng loạt; cài hàng loạt gọi lại `checkLowStockLater` có sẵn của `integrations/inventory-push.ts` thay vì chép đoạn nạp `ops-alerts`; `POST /inventory/stocktake/rows` bỏ ép kiểu.
- Xóa mã chết (knip + grep): `frontend/src/components/mappings/link-one-dialog.tsx` (hộp nối một SKU, không ai gọi từ 05/11 khi chuyển sang nối một chiều; thư mục `components/mappings/` hết tệp) và hai hàm `linkChannelProducts` / `linkChannelProductBySku` trong `lib/api.ts`. Route backend `/api/mappings/link*` GIỮ nguyên (chưa rà app mobile).
- Kiểm sau dọn: `tsc` hai phía + `eslint` tệp sửa sạch; chạy lại local: sửa một SKU (số âm / số lẻ → 400, đặt rồi trả về mặc định), cài hàng loạt, `/stocktake/rows` có / không vị trí, cột ↔ dòng nhỏ ở 1536 / 1366, quét + tải lại trang Kiểm kê giữ số.
- knip còn báo nhưng KHÔNG đụng (ngoài phạm vi phiên, phần lớn chỉ thừa từ khóa `export`): `startBulkConfirm` / `fetchBulkConfirmProgress` trong `lib/api.ts`, 4 hàm `exportXxxToExcel`, vài hàm ở `channel-products/shared.ts`.

## 11. Khách xin cột "Giữ lại" (đơn đang ra 10 con thì hiện 10 con bị giữ) — khảo sát 11/11/2026 (CHƯA LÀM, chờ anh chốt)

**Khách nói:** cột "Có thể bán" ở Tổng kho nên là "giữ lại" — đơn đang ra 10 con thì hiện 10 con bị giữ.

**Vì sao khách thấy cột vô dụng (đọc mã, chưa đo prod):**
- Đơn sàn bị trừ THẲNG vào `quantityInStock` ngay khi sang Chờ lấy hàng: Shopee `READY_TO_SHIP/PROCESSED/RETRY_SHIP…` (`shopee/service.ts` `shouldDeductShopeeStock`), TikTok `AWAITING_SHIPMENT/AWAITING_COLLECTION…` (`tiktok/service.ts` `shouldDeductStock`), Lazada tương tự.
- `holdQuantity` chỉ cộng cho đơn CHƯA THANH TOÁN (`UNPAID/INVOICE_PENDING`, `order-stock.ts`). Đơn COD bỏ qua bước này → giữ ≈ 0 → "Có thể bán" (= tồn − giữ − an toàn) ≈ "Tồn kho". Ảnh khách: 34/34, 2.984/2.984.
- Hệ quả: "Tồn kho" của Hubsell KHÔNG phải số trên kệ — hàng đã đóng gói chưa bàn giao vẫn nằm trên kệ nhưng đã bị trừ. Khách nghĩ kiểu: trên kệ 44, giữ 10, bán được 34; Hubsell hiện 34 / 34, 10 con kia không thấy ở đâu.
- Bán vượt: `deductStockTx` CHO PHÉP `quantityInStock` âm (cố ý, để lộ bán vượt); số đẩy lên sàn = `max(0, …)` nên sàn nhận 0, không nhận số âm.
- **Rủi ro thấy kèm (đọc mã, chưa thử):** Kiểm kê (`POST /api/inventory/stocktake`) ghi đè số sổ bằng số đếm, không trừ hàng chờ giao. Đếm kệ lúc còn N con đã đóng gói chưa bàn giao → cộng lại N con → đẩy lên sàn → bán vượt.

**Khảo sát đối thủ (11/11):**

| Bên | Cách làm | Nguồn |
|---|---|---|
| **Sapo** | Ba / bốn số: **Tồn kho = Có thể bán + Đang giao dịch + Đang đóng gói**. Tạo đơn: Có thể bán giảm, Đang giao dịch tăng; đóng gói: sang Đang đóng gói; **chỉ trừ Tồn kho khi xuất kho vật lý** (đổi từ "trừ khi tạo yêu cầu vận chuyển"). Cột Đang đóng gói bấm mở danh sách đơn. | Tài liệu chính thức: sapo.vn/cap-nhat-tinh-nang/thay-doi-thoi-diem-tru-ton-kho-cua-don-hang |
| **KiotViet** | Danh sách hàng hóa có cột **"Khách đặt"** cạnh "Tồn kho" (đơn đặt chưa thành hóa đơn chưa trừ tồn) + cột "Dự kiến hết hàng" theo tốc độ bán. | "Dự kiến hết hàng" có tài liệu chính thức; "Khách đặt" chỉ thấy ở nguồn phụ + trí nhớ, CHƯA có trang chính thức |
| **Salework** | Tài liệu công khai chỉ nói "bán 10 sản phẩm thì kho trừ ngay", đồng bộ "tồn kho" lên sàn; không thấy khái niệm tạm giữ / khả dụng. | docs.salework.net (quy-tac-kho, dong-bo-ton-kho) — CHƯA xác minh màn thật |

> **11/11 tối — đã rà lại và ĐỔI kết luận dưới đây:** không đổi nghĩa Tồn kho, chỉ thêm cột "Chờ giao". Bản đang có hiệu lực ở [TONG-KHO-DANG-GIU-CHO-DON.md](TONG-KHO-DANG-GIU-CHO-DON.md).

**Kết luận em (bản đầu, đã thay):** khách đúng về nhu cầu, Sapo (đối thủ lớn nhất cùng phân khúc) làm đúng kiểu khách nghĩ. KHÔNG đổi tên "Có thể bán" (số đẩy lên sàn, hướng dẫn + hộp đồng bộ dựa vào nó). Đề xuất theo công thức Sapo, giữ nguyên lúc trừ kho:
- Thêm bộ đếm "Đang giữ cho đơn" = hàng của đơn đã chốt CHƯA bàn giao (theo trạng thái sàn có sẵn qua webhook — không gọi thêm sàn) + đơn chưa thanh toán. Bộ đếm duy trì ở đúng các điểm trừ / bàn giao / hủy như `holdQuantity` (không quét đơn mỗi lần mở trang — quy mô triệu đơn).
- Bảng hiện: **Tồn kho (trên kệ) = Có thể bán + Đang giữ**; cột Đang giữ bấm mở danh sách đơn. Ví dụ khách: 44 = 34 + 10.
- Sửa tay ô Tồn kho và Kiểm kê nhập số TRÊN KỆ → máy trừ phần đang giữ trước khi ghi sổ (vá luôn rủi ro Kiểm kê ở trên).
- Không làm kiểu Sapo đổi lúc trừ kho sang xuất kho vật lý — đụng toàn bộ mô hình trừ / hoàn / đối soát, rủi ro lớn.
- Cần thiết kế + test riêng trước khi code (đụng mô hình kho): điểm tăng / giảm bộ đếm cho cả 3 sàn + đơn tại quầy, đơn hủy sau chuẩn bị hàng, đơn giao thất bại quay về.

## 12. Sửa sản phẩm kho theo mẫu + thêm phân loại (18/11/2026 — ĐÃ LÀM, kiểm local; ĐÃ COMMIT + PUSH 18/11, anh: "Commit và push lên em"; chưa kiểm prod)

**Anh Trung:** "Trong Tổng kho đã tạo được sản phẩm kho tuy nhiên lại không thể sửa. Khách thêm SKU vào sản phẩm thì không thêm được. Bổ sung ngay phần sửa." + ảnh khoanh ô cuối dòng cha: "thêm icon cái bút chỉnh sửa vào là hợp lý".

### 12.1 Khảo sát trước khi làm (đọc mã, 18/11)

- Backend ĐÃ có `PATCH /api/products/:id` nhận tên / phân loại / mã SKU / giá, nhưng web chỉ gọi nó cho mã vạch, cảnh báo — tồn an toàn và ngừng bán; mobile không gọi. Không có màn sửa nào, không có đường thêm phân loại vào mẫu đang có.
- Sản phẩm kho = một MẪU (tên) + các phân loại, mỗi phân loại một dòng `Product`, gom bằng `groupKey` (`lib/product-group.ts`). Sửa tên LẺ một dòng (như PATCH cũ cho phép) làm dòng đó rơi khỏi mẫu → sửa phải đi theo mẫu, trọn gói một lần ghi.
- Đổi mã SKU đụng gì: liên kết sàn, dòng đơn, nhật ký, phiếu đều trỏ theo `productId` → giữ nguyên. Đồng bộ sản phẩm từ sàn không ghi đè tên / phân loại / mã của sản phẩm kho. Phiếu kho cũ in mã lúc lập (ảnh chụp) — đúng ý. Thứ duy nhất lệch: mã kho khác mã trên gian thì Tự khớp về sau dựa theo mã mới → chỉ cảnh báo tại ô, không chặn.
- Giá bán kho (`Product.sellingPrice`) không đẩy lên sàn — chỉ hiện ở Tổng kho và làm giá gợi ý khi Sao chép sản phẩm từ kho → sửa tự do.
- `ListingCopyJob.sourceGroupKey` chỉ đọc lúc tạo lượt (chụp ngay thành `source`) → đổi tên mẫu không ảnh hưởng lượt chép đang chạy.
- Ảnh: ảnh tải lên đang gắn vào lượt Sao chép sản phẩm (`ListingImageUpload.jobId`), cron dọn ảnh không gắn lượt sau 2 ngày, quyền tải lên là `operations.copy-listing` → đổi ảnh ở hộp sửa cần thiết kế gắn ảnh riêng, KHÔNG làm trong lát này.

### 12.2 Thiết kế

- **API** (`routes/products.ts`, logic ở `services/product-group-edit.ts`):
  - `GET /api/products/:id/group` — mọi phân loại của mẫu chứa SKU đó (sản phẩm đơn = chính nó), xếp theo phân loại như bảng; giá vốn cắt với người không thấy tài chính.
  - `PUT /api/products/:id/group` — body `{ productName, variants: [{ id, skuCode?, variantName?, sellingPrice? }], added: [{ skuCode, variantName, sellingPrice, costPrice?, stock? }] }`. Trường vắng = giữ nguyên; dòng không gửi = giữ nguyên. Một giao dịch: (1) tên + khóa gom cho cả mẫu, (2) dòng có đổi, (3) phân loại mới + tồn ban đầu qua sổ kho (`applyStockDelta`, lý do "Tồn ban đầu khi thêm phân loại"). Ghi cần chủ shop hoặc quyền `warehouse.products` (điểm mount còn mở cho quyền `orders` để màn đơn đọc sản phẩm).
  - `PATCH /:id` giữ nguyên cho việc từng dòng (mã vạch, cảnh báo, ngừng bán…). Không client nào gửi tên / mã qua PATCH; đừng thêm.
- **Luật** (thuần ở `planGroupEdit`, có test):
  - Mẫu từ 2 dòng: dòng nào cũng phải có tên phân loại. Sản phẩm đơn muốn thêm phân loại thì phải đặt tên phân loại cho dòng gốc trước (hộp báo ngay tại ô).
  - Trùng tên phân loại / trùng mã trong mẫu chỉ bắt ở dòng VỪA ĐỔI hoặc MỚI THÊM — dữ liệu cũ kéo từ sàn trùng sẵn không chặn việc sửa dòng khác.
  - Mã SKU mới: chữ không dấu, số, `- _ .`, tối đa 50 ký tự, lưu chữ hoa. Sàn độ dài hạ về 1 (như Sao chép từ sàn — mã phải đặt giống mã trên gian thì mới Tự khớp); dưới 6 ký tự chỉ nhắc "không đăng được lên TikTok". Mã KHÔNG đổi thì không kiểm (mã cũ có thể chứa dấu cách / ngoặc).
  - Mã mới không trùng mã SKU sản phẩm khác trong Tổng kho và không trùng MÃ VẠCH của sản phẩm khác (ô quét nhận cả hai loại mã). Mã trên gian KHÔNG chặn.
  - Đổi tên trùng tên một MẪU KHÁC → **chặn hẳn (409)**, không chỉ cảnh báo: hai mẫu sẽ gộp làm một và hộp này không tách lại được (đổi tên là đổi cả khối đã gộp).
  - Đổi chéo / nối đuôi mã giữa các phân loại trong một lần lưu: dòng đang giữ mã bị dòng khác lấy nhả ra mã tạm trước (ràng buộc duy nhất kiểm từng câu lệnh).
  - Phân loại mới: mã vạch DB tự sinh, ảnh lấy theo mẫu, giá vốn chỉ người thấy tài chính nhập được (người khác gửi cũng về 0), tồn ban đầu 0 … 1.000.000. Tối đa 100 phân loại mỗi lần lưu (bằng trần form Tạo sản phẩm mới); mẫu trên 500 phân loại không mở ở hộp.
- **Không sửa ở hộp này** (ghi rõ cuối hộp, có cửa riêng): tồn kho (Nhập · Xuất), ~~giá vốn của SKU ĐANG CÓ~~ (19/11 anh yêu cầu sửa được — xem mục 13.2), mã vạch (⋯ › Mã vạch, cảnh báo & tồn an toàn), xóa / ngừng bán (⋯).
- **Web** (`components/products/edit/`: `product-edit-dialog.tsx`, `variant-rows.tsx`, `draft.ts`):
  - Cửa vào: **bút chì ở ô cuối dòng cha** (thẳng cột với nút ⋯ của dòng con) và mục **"Sửa sản phẩm"** đầu menu ⋯ của dòng con / sản phẩm đơn (thêm nút thứ tư vào hàng Nhập · Xuất · ⋯ làm bảng tràn ở 1366). Chỉ hiện với người có quyền Tổng kho.
  - Là HỘP THOẠI, không phải trang riêng: lưu xong khách vẫn đứng đúng trang, đúng ô tìm của bảng. Hộp tự tải đủ mẫu (bảng có thể đang lọc chỉ thấy vài phân loại), tải một lần mỗi lần mở, không qua bộ đệm truy vấn để lượt làm tươi nền không đổ đè chữ đang gõ.
  - Lỗi hiện tại ô khi gõ (dòng mới chưa gõ gì thì chưa tô đỏ); chân hộp dính đáy luôn có nút Lưu + lỗi đầu tiên; chỉ gửi dòng / trường thật sự đổi. Đang có chữ chưa lưu thì bấm ra ngoài hộp không đóng (Hủy, X, Esc vẫn đóng). Ô mã SKU hiện chữ hoa khi gõ.
  - Đổi mã của dòng đang nối gian: dòng vàng "Đang nối N SKU sàn — liên kết giữ nguyên, nhưng mã mới sẽ khác mã trên sàn".

### 12.3 Đã kiểm (local, DB dev, tài khoản admin@hubsell.vn, dữ liệu thử `SUATHU-*`)

- `npx tsc --noEmit` hai phía sạch, eslint tệp sửa sạch; test mới `services/__tests__/product-group-edit.test.ts` (luật, không DB) + `product-group-edit-db.test.ts` (ghi thật: đổi tên cả mẫu, đổi chéo mã, chặn gộp mẫu, trùng mã / mã vạch, thêm phân loại qua sổ kho, không ghi dở khi lỗi) — 34 test qua.
- Trên trình duyệt: bút chì dòng cha + mục ⋯ mở đúng hộp; đổi mã dòng đang nối gian (liên kết Offline giữ nguyên) + thêm phân loại có giá vốn, tồn 15 → bảng hiện ngay dòng mới, có mã vạch, tồn vào vị trí mặc định; sản phẩm đơn → 2 phân loại; đổi tên trùng mẫu khác → báo lý do, hộp giữ nguyên.
- Co màn: đo 1280 / 1440 / 1700 ở giao diện tối, mẫu 25 phân loại tên dài, mã 44 ký tự: hộp không tràn ngang, ô giá đủ chỗ, chữ ô nhập 14px, nút Lưu luôn trong tầm mắt. Mã quá ~36 ký tự bị che đuôi trong ô (rê chuột hiện đủ). Khung hẹp (~650px) bảng cuộn ngang trong khung. Giao diện sáng mới soi bằng ảnh chụp ở 1440.

### 12.4 Chưa làm / để sau

- Đổi ảnh sản phẩm / ảnh phân loại (cần thiết kế gắn ảnh tải lên vào sản phẩm kho, xem 12.1).
- Chuyển một phân loại sang mẫu khác; gộp hai mẫu có chủ ý.
- Mobile (màn Kho) chưa có sửa.
- Chưa kiểm trên prod; chưa thử bằng tài khoản nhân viên trên giao diện (luật quyền đã có ở route, chưa có test riêng cho nhánh 403).

## 13. Năm góp ý của anh Trung khi dùng prod (19/11/2026 — ĐÃ LÀM, kiểm local; ĐÃ COMMIT + PUSH 19/11 tối, anh: "Dọn dẹp code thừa, đảm bảo mô hình tree chuyên nghiệp, commit và push")

**Anh Trung (kèm ảnh prod):** (1) "Nhập số lượng tồn kho sau đó enter thì bị load lại cả trang → tìm phương án để không phải load lại cả trang"; (2) "Sửa sản phẩm mà không sửa được giá vốn → thêm nút sửa giá vốn"; (3) "Thêm đồng bộ ở sản phẩm cha → hiện tại đang phải bật cho từng phân loại"; (4) "Khi ấn Nối kho bên sản phẩm sàn thì popup hiện lên bên trong có ghi chữ mờ 'Tìm sản phẩm kho muốn nối'"; (5) "Khi gõ ra sản phẩm gợi ý thì thêm ký hiệu thông báo gì đó để seller biết là mình đang chọn một sản phẩm trong Tổng kho".

### 13.1 Sửa tồn không còn "load lại cả trang" (Tổng kho)

- **Gốc (đọc mã):** `app/products/page.tsx` đặt `loading = productsQ.refreshing` (= đang gọi máy chủ, kể cả lượt làm tươi sau khi ghi) và hễ `loading` là GỠ cả bảng, thay bằng dòng "Đang tải dữ liệu…". Trang cao vài nghìn px co lại còn một dòng → trình duyệt kéo về đầu, khách mất chỗ đang đứng. Không phải tải lại trang thật; là bảng bị gỡ ra dựng lại. Mọi thao tác ghi khác của trang (Nhập · Xuất, vị trí, sửa sản phẩm, hàng loạt) cũng dính.
- **Sửa (3 phần, cùng tệp + `inline-stock-editor.tsx`):**
  1. Bảng chỉ bị thay bằng dòng "Đang tải" ở lần tải ĐẦU (`productsQ.loading`). Đổi trang / tìm / bấm chip → bảng cũ MỜ đi (`<Refreshing active={productsQ.placeholder}>`, cùng cách với trang Sản phẩm trên sàn). Lượt làm tươi sau khi ghi chạy NGẦM, bảng đứng yên.
  2. Ô sửa tồn chờ số mới về rồi mới đóng (`onSaved` trả Promise, `load` trả Promise của lượt làm tươi). Đóng ngay thì viên số hiện lại số CŨ một nhịp — trước đây bị dòng "Đang tải" che. Không tự tính số phía web: cả dòng (Có thể bán, Giá trị tồn, màu cảnh báo, chip Hết hàng) đổi cùng lúc theo máy chủ.
  3. Ô Tồn kho vẽ bằng component cố định `StockCell` (ngoài `useMemo` của `columns`), thứ nó cần từ trang đi qua `table.options.meta`. Lý do: ô viết dạng hàm mũi tên trong `columns` được tạo lại mỗi lần bảng nhận dữ liệu mới (`childIds`, `toggleAllOnPage` đổi theo dữ liệu), TanStack `flexRender` vẽ hàm đó như một component → React dựng lại ô từ đầu. Khách Enter dòng trên rồi gõ tiếp dòng dưới sẽ mất chữ đang gõ khi lượt làm tươi về. Các ô khác vẫn dựng lại như cũ (không giữ trạng thái gõ nên không sao).
- **Đã kiểm (local, tài khoản demo, dữ liệu thử `KHOTHU-*`, đo bằng JS trong trang):** sửa dòng A 7 → 8 rồi mở ngay dòng B gõ "77": bảng vẫn là ĐÚNG nút DOM cũ, dòng "Đang tải dữ liệu…" không xuất hiện lần nào, ô dòng B vẫn là đúng ô cũ và còn nguyên "77", dòng A hiện 8 sau ~0,5 giây, thông báo "7 → 8 (nhập 1)".
- **Chưa kiểm:** trên prod (lượt đọc danh sách trên prod chậm hơn local — vòng xoay trong ô sẽ quay lâu hơn 0,5 giây); cột Vị trí (`StockLevelsCell`) có ô sửa riêng vẫn dựng lại khi bảng làm tươi (không ai kêu, chưa đụng).

### 13.2 Sửa giá vốn ngay trong hộp "Sửa sản phẩm"

- Mục 12.2 ("không sửa giá vốn của SKU đang có ở hộp này") là quyết định của em hôm 18/11 — anh yêu cầu ngược lại, nay BỎ. Cột Giá vốn của dòng đang có thành ô nhập (chỉ người thấy tài chính có cột, như cũ).
- **Giá sửa ở đây = giá MẶC ĐỊNH ở kho (`Product.costPrice`)**, ghi qua đúng đường của trang Cấu hình Giá vốn — KHÔNG có công thức tài chính mới:
  - `lib/cost-price.ts` thêm `applyCostPricesIn` (mỗi sản phẩm một giá; ghi gộp theo từng mức giá, vá đơn cũ còn 0 bằng MỘT câu cho cả lô). `applyCostPriceIn` cũ nay gọi lại hàm này → một cài đặt duy nhất, hành vi không đổi (đã chạy lại test `cost-import-apply-db`, `cost-per-shop-db`).
  - `services/product-group-edit.ts`: `planGroupEdit` nhận `variants[].costPrice` → `plan.costs`; `saveProductGroup` gọi `applyCostPricesIn` trong cùng giao dịch, trần giao dịch theo `COST_TX_OPTIONS` (60 giây) khi có đổi giá, xong thì `invalidateOwnerCostCaches`. Trả thêm `backfilledOrderLines`.
  - Hệ quả giữ nguyên luật cũ: đơn MỚI dùng giá mới; đơn cũ đang giá vốn 0 được tính; đơn cũ ĐÃ có giá giữ nguyên (đóng băng — anh chốt 26/10, không có hộp áp đơn cũ); xóa về 0 không vá gì.
- **Gian đặt giá vốn riêng thắng giá kho** (`effectiveSkuCost`, 11/10): sửa giá ở kho KHÔNG đổi lãi lỗ của gian đang có giá riêng cho SKU đó. Để khách không tưởng "sửa mà không ăn": máy chủ trả `ownCostChannels` (số SKU sàn nối vào dòng đang có giá riêng), ô vừa đổi giá hiện dòng vàng "N SKU sàn có giá vốn riêng, không đổi theo"; câu cuối hộp chỉ sang Cấu hình Giá vốn. ⏳ Anh chưa duyệt cách này — phương án khác (sửa ở kho thì ghi đè luôn giá riêng của gian) là đổi luật giá vốn theo gian, em không tự làm.
- **Quyền:** người không thấy tài chính gửi `costPrice` → 403 cả lượt lưu (không lặng lẽ bỏ qua), không ghi gì.
- **Rào quà tặng:** trước khi lưu, mỗi mức giá mới hỏi `checkGiftCost` (cùng `useGiftCostGuard` với trang Cấu hình Giá vốn) — mã đang là quà mà giá cao hơn doanh thu đơn thì hỏi lại "Vẫn lưu / Sửa lại".
- **Test:** thêm 5 ca luật (`product-group-edit.test.ts`) + 3 ca ghi thật (`product-group-edit-db.test.ts`: ghi giá, vá dòng 0, dòng đã có giá đứng yên, sửa lần hai không vá lại; đếm giá riêng của gian; 403 không ghi gì). vitest `src/lib src/routes src/marketplace src/services src/workers`: 131 tệp qua, 1 tệp đỏ là `pack-video/retention-db` (đỏ sẵn trên DB dev, không liên quan).
- **Đã kiểm trên trình duyệt:** đổi giá 2 phân loại (188.000 → 195.000, 0 → 150.000), dòng vàng hiện đúng ở phân loại có SKU sàn giá riêng, lưu xong bảng Tổng kho đổi số tại chỗ. **Chưa kiểm:** hộp hỏi lại quà tặng trên giao diện (hộp lồng trong hộp — cần đơn quà trong sổ cái mới bật), tài khoản nhân viên, prod.
- PATCH `/api/products/:id` vẫn nhận `costPrice` và ghi thẳng KHÔNG vá đơn cũ — có từ trước, không client nào gọi; chưa đụng.

### 13.3 "Đồng bộ ở sản phẩm cha" — công tắc ĐÃ CÓ từ 06/11, chỉ bị che

- Kiểm prod 19/11 (chỉ xem, shop công ty, tab Đã nối): 20/20 dòng sản phẩm có công tắc ở cột Đồng bộ tồn (17 đang bật). Công tắc cấp sản phẩm bật / tắt mọi phân loại đã nối (mục 7).
- Ảnh anh khoanh là sản phẩm CHƯA NỐI ở tab Cần nối: chỗ đó in dấu "—" nên trông như sản phẩm cha không có công tắc. Sửa: vẽ công tắc ở trạng thái khóa, rê chuột hiện "Nối kho trước. Nối xong, bật công tắc này là bật đồng bộ tồn cho mọi phân loại của sản phẩm."
- KHÔNG làm "bật trước khi nối": công tắc bật mà chưa nối thì lúc nối sẽ ghi đè tồn sàn ngay, bỏ qua hộp xác nhận số cũ → mới. ⏳ Nếu ý anh là thế thì cần thiết kế riêng.

### 13.4 Hộp "Nối kho": ô tìm trống + nhãn "Tổng kho"

- **Ô tìm:** trước đây điền sẵn từ khóa mồi (mã sàn đầu tiên / 4 chữ đầu tên) nên chữ mờ không bao giờ hiện, và mồi không khớp thì hộp mở ra đã báo "Không có sản phẩm kho nào khớp" (ảnh anh: "TLN009-B"). Nay ô mở ra TRỐNG, chữ mờ "Tìm sản phẩm kho muốn nối". Từ khóa mồi vẫn chạy NGẦM khi ô còn trống (`term = debounced || seed`) → vẫn có gợi ý sẵn và vẫn tự chọn khi trùng mã; mồi không ra gì thì ghi "Gõ tên hoặc mã SKU của sản phẩm trong Tổng kho để tìm."
- **Nhãn:** mỗi dòng gợi ý và ô sản phẩm đã chọn có viên "Tổng kho" (biểu tượng nhà kho) trước mã SKU — đối xứng với viên sàn (Shopee / TikTok) cạnh tên sản phẩm ở bảng ngoài.
- Đã soi local sáng + tối ở 1440: không tràn ngang; ca mồi rỗng, ca gõ ra 2 gợi ý, ca mồi trùng mã tự chọn.
- Thấy mà chưa đụng (có từ trước): mồi theo MỘT mã phân loại nên sản phẩm kho tự chọn chỉ mang các phân loại khớp từ khóa — dòng khác bấm "Đổi" sẽ không thấy đủ phân loại của mẫu.

## 14. Đợt hai cùng tối 19/11: gỡ nối nhìn thấy ngay · Tổng kho bỏ nút Đồng bộ · nút "Thống kê" · dải cảnh báo một dòng (ĐÃ LÀM, kiểm local; ĐÃ COMMIT + PUSH 19/11 tối cùng mục 13)

**Anh Trung (kèm ảnh khoanh nút "Đồng bộ tồn kho 0/5" ở Tổng kho):** (1) "Hiện tại đang gặp vấn đề là nối vào rồi nhưng không biết gỡ ra kiểu gì?"; (2) "Bỏ đồng bộ trong Tổng kho vì không cần thiết → khách sẽ tự kiểm kê"; (3) "Thêm và thay 'Thống kê' vào khu vực đồng bộ vừa loại bỏ → hiện popup thống kê sản phẩm, SKU, tồn và có thêm phần báo cáo tổng tồn / tổng giá trị".

### 14.1 Gỡ nối (trang Sản phẩm trên sàn)

- **Hiện trạng trước lượt này (đọc mã):** gỡ nối CÓ nhưng chìm — chỉ trong menu ⋯ ("Gỡ nối N phân loại", bấm là gỡ luôn, không hỏi) và trong hộp ⋯ › "Xem / đổi liên kết" (nút "Gỡ" từng dòng). Sản phẩm đã nối đủ không có nút nào ngoài ⋯.
- **Sửa** (`channel-products-page.tsx`, `unlink-confirm-dialog.tsx` mới):
  - Sản phẩm ĐÃ NỐI ĐỦ: chỗ của nút chính là nút **"Gỡ nối"** (cả sản phẩm).
  - Xổ dòng: mỗi phân loại đã nối có nút **"Gỡ nối"** riêng, thẳng cột với nút của dòng sản phẩm.
  - Sản phẩm nối dở: nút chính vẫn là "Nối nốt" (cột 160px không đủ hai nút) — gỡ từng phân loại ở dòng xổ, gỡ cả sản phẩm trong ⋯.
  - MỌI cửa gỡ nối (kể cả mục ⋯ cũ) hỏi lại một lần: đơn mới không còn trừ Tổng kho · tồn trên sàn giữ nguyên, không còn theo kho · sản phẩm kho, tồn, giá vốn, đơn cũ không đổi (đúng với `POST /mappings/unlink`: chỉ đặt `productId` + `stockSyncEnabled` về NULL, giữ giá vốn bằng `keepCostOnDetach`). Nút "Gỡ" trong hộp Nối kho giữ như cũ (đã ở trong một hộp có chủ ý).
- Tổng kho vẫn KHÔNG có nút nối / gỡ nối (nối một chiều, anh chốt 05/11) — không đụng.
- **Đã kiểm local:** gỡ một phân loại của sản phẩm nối 3/3 → hộp hỏi lại → gỡ → sản phẩm sang tab Cần nối với "Nối 2/3"; ⋯ › "Gỡ nối 2 phân loại" → hộp hỏi lại → Hủy thì không đổi gì; hai nút "Gỡ nối" thẳng cột (đo JS cùng mép phải 1357px); màn 1440 không ô nào tràn, không cuộn ngang.

### 14.2 Tổng kho bỏ nút "Đồng bộ tồn kho"

- Gỡ nút + hộp cài đặt đồng bộ khỏi `app/products/page.tsx` (kèm state `syncOpen` / `syncState`, `loadSyncState` — Tổng kho bớt một lượt gọi `GET /inventory/sync-settings` mỗi lần mở). Đây là việc "dời nút Đồng bộ tồn kho" để ngỏ từ mục 7.2.
- **Cửa bật / tắt đồng bộ còn lại:** trang Sản phẩm trên sàn — nút "Đồng bộ tồn theo gian" (cả gian) + công tắc từng sản phẩm / phân loại. Không gỡ gì ở đó.
- Link cũ: `/warehouse/sync` và `/products?sync=1` → `/products/marketplace?sync=1`, trang đó mở sẵn hộp theo gian (`initialSyncOpen`). Đã thử: gõ `/products?sync=1` ra đúng hộp.
- GIỮ (anh chỉ khoanh nút): dải cảnh báo "N SKU chưa đẩy được tồn lên sàn" (`SyncAlertBanner`) và chip màu ở cột "Bán trên" — đó là báo lỗi vận hành, không phải cửa cài đặt. Dải cảnh báo đã thu thành một dòng — xem 14.4.
- Khối 3 bước đang tạm ẩn (`SHOW_SETUP_GUIDE`) nhận `syncState={null}`, nút bước 3 dẫn sang trang Sản phẩm trên sàn — nếu mở lại khối thì phải cấp lại số đồng bộ cho nó.
- Mobile: câu chỉ đường ở `StockPage.tsx` đổi thành "trang Sản phẩm trên sàn, nút Đồng bộ tồn theo gian" — chỉ tới tay khách ở bản mobile kế.

### 14.3 Nút + hộp "Thống kê"

- **Chỗ:** đúng vị trí nút cũ trên thanh công cụ Tổng kho. Ai vào được Tổng kho cũng thấy (nút cũ chỉ chủ shop); tiền chỉ người thấy tài chính có.
- **API:** `GET /api/products/stats` → `services/inventory-stats.ts` — MỘT câu gom trên `Product` của chủ shop, chỉ chạy khi mở hộp. Khóa truy vấn web `["products","stats"]` nằm dưới `"products"` nên mọi thao tác ghi ở Tổng kho làm tươi luôn hộp.
- **Định nghĩa = đúng định nghĩa của bảng** (để số ở hộp khớp số trên bảng):
  | Số | Cách tính | Khớp với |
  |---|---|---|
  | Sản phẩm | số mẫu hàng đang bán (phân loại chung `groupKey` là một) | nhãn "N sản phẩm" cuối bảng |
  | SKU | SKU đang bán; ngừng bán ghi kèm | chip "Đang bán N" / "Ngừng bán N" |
  | Hết hàng | đang bán, tồn ≤ 0 | chip "Hết hàng N" |
  | Tổng tồn kho | Σ tồn, tồn âm tính 0, gồm cả hàng ngừng bán còn trong kho | — |
  | Tổng giá trị tồn | Σ tồn × giá vốn mặc định ở kho, tồn âm tính 0 | cột "Giá trị tồn" (mục 10.2) |
- **Bố cục hộp:** 3 ô số (Sản phẩm · SKU · Tổng tồn kho) + 1 ô rộng Tổng giá trị tồn → bảng "Báo cáo tồn kho" (Đang bán còn hàng · Đang bán hết hàng · Ngừng bán — chỉ hiện khi có · Tổng cộng; cột SKU · Tồn kho · Giá trị tồn) → phần CHƯA nằm trong số, mỗi ý một dòng: "N SKU còn hàng chưa nhập giá vốn (tồn q) — chưa tính vào giá trị tồn" và "N SKU đang âm tồn — tính là 0".
- **Em tự chọn, anh chưa duyệt:** giá trị tính theo GIÁ VỐN (không theo giá bán — giá bán ở kho chỉ là giá gợi ý); tổng tồn gồm cả hàng ngừng bán; báo cáo chia theo trạng thái. Chưa làm: chia theo vị trí chứa hàng, top sản phẩm theo giá trị, xuất Excel của báo cáo, tổng "chờ giao".
- **Test:** `inventory-stats-db.test.ts` 3 ca (đếm theo mẫu / SKU, tồn âm tính 0, giá trị, không lẫn shop khác; người không thấy tài chính không nhận trường tiền nào; kho trống).
- **Đã kiểm local (tài khoản demo 1.500 SKU + dữ liệu thử `KHOTHU-*` có ca 300 tỷ, âm tồn, chưa giá vốn, ngừng bán):** hộp ghi 1.479 sản phẩm · 1.500 SKU · hết hàng 1.097 · ngừng bán 1 — trùng nhãn cuối bảng và ba chip của trang; "300.154.594.000 ₫" vừa ô, không ô nào bị cắt; sáng 1440 + 1280, tối 1280; thanh công cụ vẫn một hàng ở 1280, không cuộn ngang.
- **Chưa kiểm:** prod (thời gian câu gom trên shop lớn — chưa đo), tài khoản nhân viên trên giao diện, màn điện thoại.

### 14.4 Dải cảnh báo đẩy tồn thu thành MỘT dòng (19/11, anh Trung xem prod 6 cảnh báo chiếm nửa màn: "Để một dòng nhỏ mở rộng được thôi. Để cả đống ra")

- `sync-alert-banner.tsx`: mặc định THU GỌN thành một dòng 34px — "N SKU chưa đẩy được tồn lên sàn — <lý do>" + chữ "Xem ▾"; bấm cả dòng mới xổ danh sách từng SKU với nút Đẩy lại / Đã xử lý và nút "Đã xử lý tất cả". Lý do dài thì cắt ở dòng thu gọn, đọc đủ khi xổ.
- Không nhớ trạng thái: mỗi lần mở trang lại thu gọn (việc thỉnh thoảng mới xử lý, không được đẩy bảng tồn xuống). Không đổi API, không đổi cách đếm.
- Đã kiểm local (6 cảnh báo thử trên gian demo, đã dọn): thu gọn cao 34px, xổ ra đủ 6 dòng + các nút, thu lại được; màn 1440 không tràn ngang; giao diện tối đọc rõ. Chưa kiểm prod.

### 14.5 Dọn trước khi push (19/11 tối, anh: "Dọn dẹp code thừa, đảm bảo mô hình tree chuyên nghiệp, commit và push")

- **Mã thừa do chính lượt này sinh ra:** hộp `SyncSettingsDialog` còn mang prop `onStateChange` + hàm `notify` (7 chỗ gọi) chỉ để nuôi viên số "0/5" trên nút đã bỏ ở Tổng kho → gỡ hết; vòng hỏi tiến độ trong hộp bớt phụ thuộc `channels`. Kiểu `SyncHeaderState` chỉ còn khối 3 bước (đang tạm ẩn) dùng → dời về `setup-guide.tsx`, cạnh nơi dùng.
- **Cây tệp:** tệp mới đặt đúng nhóm — `backend/src/services/inventory-stats.ts` + test ở `services/__tests__/`; `frontend/src/components/products/inventory-stats-dialog.tsx`; `components/products/channel-products/unlink-confirm-dialog.tsx` (cạnh hộp xác nhận bật đồng bộ cùng trang). Không thêm điểm mount API (route mới nằm trong `/api/products`), không migration, không script để lại (script seed thử `_tmp_kho_19_11.ts` đã xóa, dữ liệu `KHOTHU-*` đã dọn).
- **Rà bằng tay** (lệnh `npx knip` bị lớp phân quyền của phiên chặn, không vòng qua): grep từng export mới — đều có nơi dùng; `fetchSyncSettings`, `applyCostPriceIn` vẫn có nơi gọi.
- **Không commit trong lượt này** (của phiên khác, để nguyên trên máy): hai mục PROGRESS của lịch tự chạy 19/11, `docs/ADS-TIKTOK-GMV-MAX.md`, `docs/DONG-TIEN-TONG-GIA-TRI-SAN-PHAM-KHAO-SAT-29-10.md`, `docs/QUAN-LY-KHO-CHUAN-QUOC-TE.md`, `hubsell-mobile/src/lib/scan-sounds.ts`, thư mục `hubsell-marketing/`.
- **Kiểm lại sau dọn:** tsc BE + FE, eslint các tệp sửa sạch; vitest các tệp của lượt (product-group-edit ×2, inventory-stats, cost-import-apply, cost-per-shop) qua.

### 14.6 Push + kiểm prod (19/11 tối)

- Commit `7ba02958`, push lên `master` (kéo theo hai commit docs video đóng hàng đã nằm sẵn trên máy: `1b5dc9f7`, `a86faaf1`). Render `/health` = `7ba02958`; Vercel lên sau đó vài phút. Không migration.
- **Kiểm prod (shop công ty, màn 1568, CHỈ XEM — không sửa tồn, không lưu giá vốn, không gỡ nối, không nối):**
  - Tổng kho: nút "Đồng bộ tồn kho" đã mất, có nút "Thống kê". Hộp mở sau 0,4 giây: 60 sản phẩm · 151 SKU · tổng tồn 1.704 · 66 SKU hết hàng · giá trị tồn 193.870.000 ₫ — trùng nhãn cuối bảng ("60 sản phẩm · 151 SKU") và chip "Đang bán 151" / "Hết hàng 66".
  - Dải cảnh báo: 6 cảnh báo thật của shop thu thành một dòng cao 34px.
  - Hộp Sửa sản phẩm: cột Giá vốn là ô nhập (mở rồi Hủy, không lưu).
  - `/products?sync=1` → `/products/marketplace?sync=1`, hộp "Đồng bộ tồn kho lên sàn" mở sẵn.
  - Sản phẩm trên sàn: tab Cần nối 20/20 dòng là công tắc khóa, không còn dấu "—"; tab Đã nối 20/20 dòng có nút "Gỡ nối", xổ dòng đầu có nút "Gỡ nối" ở từng phân loại; không cuộn ngang.
  - Hộp Nối kho: ô tìm trống, chữ mờ "Tìm sản phẩm kho muốn nối"; gõ "BL00" ra 4 gợi ý, cả 4 có viên "Tổng kho" (đóng hộp, không nối).
- **CHƯA làm trên prod:** sửa tồn thật rồi Enter (ý 1 — mới đo trên local), lưu giá vốn thật, gỡ nối thật, hộp hỏi lại quà tặng, tài khoản nhân viên, màn điện thoại.

## 15. Giá vốn Tổng kho ↔ trang Cập nhật giá vốn — đọc mã + đo prod 27/11/2026 (CHƯA LÀM, chờ anh chốt)

Anh Trung 27/11: "có phương án nào đẩy giá vốn từ Tổng kho sang phần Cập nhật giá vốn trong tài chính không?" kèm ba ý: (1) trang Cập nhật giá vốn nên có đường lấy giá từ Sản phẩm Tổng kho; (2) "Sản phẩm trong tổng kho đang tự lấy giá vốn ở phần Cập nhật giá vốn nên nếu áp dụng thì cũng phải nghiên cứu kỹ"; (3) "Khi đăng sản phẩm mới trong tổng kho hiện tại chỉ có giá bán chưa có giá vốn". Sau khi nghe hiện trạng anh chốt: "Đo prod trước".

### 15.1 Hiện trạng trong mã (đọc 27/11)

- Hai nơi lưu: `Product.costPrice` (giá kho, mặc định) và `ChannelProduct.costPrice` (giá riêng của gian). Luật 11/10 ở `backend/src/lib/cost-price.ts` `effectiveSkuCost`: giá gian > 0 thì thắng, không thì giá kho của sản phẩm đã nối.
- Tổng kho → Tài chính: đã có, nhưng chỉ khi gian chưa có giá riêng (trang Cập nhật giá vốn hiện giá kho, `costSource = "default"`, chỉ giải thích ở tooltip). Tab Nhập giá vốn, tab Mapping và Excel đều ghi giá riêng của gian → khách đã gõ giá ở Tài chính thì sửa giá ở Tổng kho hết tác dụng với gian đó (hộp Sửa sản phẩm chỉ báo vàng "N SKU sàn có giá vốn riêng, không đổi theo").
- Tài chính → Tổng kho: KHÔNG liên tục. Chỉ chép một lần lúc nối kho / tạo sản phẩm kho từ SKU sàn, và chỉ khi giá kho đang 0 (`inheritChannelCostPrice`, `backend/src/routes/mappings.ts`). Giá nhập ở Tài chính SAU khi nối không lên kho.
- Form tạo sản phẩm kho đã có ô "Giá vốn mặc định" nhưng ở mục 5 cuối form, một số chung cho mọi phân loại (`manual-product-form.tsx`); bảng phân loại chỉ có cột Giá bán.

### 15.2 Số đo prod 27/11 (Supabase SQL Editor, 6 câu CHỈ ĐỌC; SKU sàn đang bán, không tính gian Offline)

| Nhóm | Số SKU sàn | Chủ shop |
|---|---|---|
| Đang bán | 220.234 | 254 |
| Chưa nối kho | 150.705 (57.629 đã có giá riêng) | — |
| Đã nối kho | 69.529 | 46 |
| · theo giá kho (gian trống, kho có giá) | 7.405 | 17 |
| · gian có giá, kho = 0 | 25.190 | 19 |
| · gian = kho | 30.132 | — |
| · gian ≠ kho | 690 (275 lệch < 5 %; 52 lệch từ 2 lần) | 17 (7 có lá lệch từ 2 lần) |
| · cả hai = 0 | 6.112 | — |

- **Phía sản phẩm kho:** 75.201 sản phẩm / 54 chủ shop; 50.829 (68 %) giá vốn 0. Trong đó 23.131 sản phẩm ĐÃ NỐI mà gian có giá (23.127 sản phẩm các gian chung MỘT mức giá) — Tổng kho hiện trống giá, Giá trị tồn tính 0. 5.818 sản phẩm đã nối, hai bên đều 0. Sản phẩm chưa nối gian: 23.539, giá 0 là 21.880.
- **Sản phẩm kho tạo từ 05/11:** 10.824, giá 0 là 9.040; riêng nhóm chưa nối gian 4.530, giá 0 là 4.092 (90 %). Số này gồm cả Excel và Sao chép từ sàn, không tách được riêng form tạo mới.
- **Tiền 30 ngày của 690 lá lệch** (sổ `order_line_ledger` bản 4, bỏ đơn hủy): 3.886 dòng / 3.864 đơn / 14 chủ shop; giá vốn theo giá gian 626,0 tr, theo giá kho 521,3 tr → kéo giá kho sang thì giảm 107,8 tr và tăng 3,0 tr. Nhóm lệch từ 2 lần: 173 dòng, 4 chủ shop, chiếm −102,0 tr.
- **Nhóm lệch từ 2 lần (52 lá):** 44 lá giá gian cao hơn; một chủ shop giữ 38 lá. 29 lá lệch từ 20 lần đều là giá gian cao hơn; 28 / 29 lá có giá kho dưới 5 % giá bán (thấp nhất 1 đ), giá gian trung vị 36,4 % giá bán → ở nhóm này giá KHO mới là số đáng ngờ. Chưa mở từng lá, chưa hỏi khách.
- **Độ tập trung:** một chủ shop giữ 19.589 / 25.190 SKU "gian có giá, kho = 0"; một chủ shop giữ 27.062 / 30.132 SKU "gian = kho"; một chủ shop giữ 6.121 / 7.405 SKU "theo giá kho". 11 chủ shop vừa có SKU theo kho vừa có SKU giá riêng.
- Giới hạn: tiền 30 ngày là đơn đã chốt giá (ảnh chụp không đổi) — chỉ là thước đo mức dịch chuyển giá vốn mỗi tháng VỀ SAU nếu kéo giá kho sang, không phải số báo cáo cũ sẽ đổi.

### 15.3 Kết luận + đề xuất (em, chờ anh chốt)

- Kéo MÙ giá kho đè giá gian là nguy hiểm: phần tiền dịch chuyển nằm gần hết ở nhóm lệch lớn, nơi giá kho mới là số sai → giá vốn tụt, lãi ảo, hòa vốn quảng cáo sai.
- Lỗ hổng lớn hơn nằm ở chiều NGƯỢC: 23.131 sản phẩm kho trống giá dù gian đã có giá.
- **Lát A (em xếp trước):** điền giá kho đang 0 từ giá gian khi các gian đã nối chung một mức giá (23.127 sản phẩm); từ nay lưu giá ở Tài chính cho SKU đã nối mà kho đang 0 thì điền luôn kho. Chỉ điền ô trống, không đè. Phải đo trước: SKU cùng sản phẩm ở gian khác đang trống giá sẽ nhận giá này (đơn mới + dòng đơn cũ đang 0).
- **Lát B:** nút "Lấy giá vốn từ Tổng kho" ở trang Cập nhật giá vốn = xóa giá riêng của gian để theo kho; hộp số cũ → mới từng dòng + Bỏ qua; dòng lệch từ 2 lần KHÔNG tích sẵn; nhóm gian = kho (30.132) chuyển sang theo kho thì không đổi số nào.
- **Lát C:** hộp Sửa sản phẩm — dòng báo vàng thành ô tích "Áp luôn cho N SKU sàn đang đặt giá riêng", mặc định tắt.
- **Lát D:** form tạo sản phẩm kho — cột Giá vốn cạnh Giá bán trong bảng phân loại.
- Không đề xuất đảo luật thành "giá kho luôn thắng" (phá giá vốn theo gian 11/10).
- Trước khi push lát A / B / C: mô phỏng hòa vốn quảng cáo trước / sau từng chiến dịch trên gian thật.

### 15.4 Anh Trung nêu thêm luật (27/11, sau khi xem số đo) — CHƯA CODE

Nguyên văn: "nếu đã liên kết sản phẩm rồi thì khi khách hàng thay đổi giá vốn trong Tổng kho thì giá vốn trong Cập nhật giá vốn cũng đổi theo luôn và lên hết các sản phẩm đã liên kết luôn".

- Luật này thay lát C (ô tích mặc định tắt) bằng mặc định ÁP: sửa giá vốn ở Tổng kho = mọi SKU sàn đã nối của sản phẩm đó theo giá mới.
- Cách làm em đề xuất (chưa duyệt): khi giá kho đổi, XÓA giá riêng của các SKU sàn đã nối (`ChannelProduct.costPrice` → NULL) để chúng theo giá kho — không chép số xuống từng gian (chép thì lại thành hai bản). Trang Cập nhật giá vốn đọc giá hiệu lực nên hiện giá mới ngay. Đặt trong lõi `applyCostPricesIn` (`lib/cost-price.ts`) để mọi cửa dùng chung.
- Các cửa sửa giá kho (rà mã 27/11): hộp Sửa sản phẩm và trang Tài chính (dòng Offline, popup SKU P&L theo mã) đã qua lõi; `PATCH /api/products/:id` và nhập Excel Tổng kho (`routes/products.ts`) đang ghi thẳng `Product.costPrice`, KHÔNG qua lõi và không vá dòng đơn đang 0 → phải dẫn về lõi, nếu không cùng một việc sửa giá cho hai kết quả.
- Điểm em phản biện, chờ anh chốt: SKU sàn đang mang giá riêng KHÁC giá kho cũ (khách cố ý đặt riêng, hoặc nối nhầm quy cách thùng ↔ set như ca Hoàng Long) — áp im lặng sẽ xóa số khách đã đặt. Em đề xuất chỉ riêng ca này mới hiện hộp số cũ → mới với nút "Giữ giá riêng của gian"; mọi ca còn lại áp thẳng, không hỏi. Theo số đo 15.2: 690 SKU / 17 chủ shop rơi vào ca này, 30.132 SKU "gian = kho" đi thẳng.
- Chiều ngược GIỮ: nhập giá ở trang Cập nhật giá vốn cho một gian vẫn là giá riêng của gian đó (luật 11/10). Tức "sửa ở đâu sau cùng thì chỗ đó thắng": sửa ở Tổng kho = cho mọi gian đã nối; sửa ở Tài chính = riêng gian đó.
- Không đổi: đơn cũ đã có giá vẫn đóng băng; chỉ đơn mới và dòng đang 0 nhận giá mới.
- Lát A vẫn cần đi trước / cùng lượt: 23.131 sản phẩm kho đang trống giá, khách mở Tổng kho thấy ô trống thì không có gì để "sửa".

### 15.5 ĐÃ LÀM (27/11 chiều, anh chốt "Hỏi lại ca này") — ĐÃ COMMIT 27/11 chiều, CHƯA push

**Luật (một chỗ: `backend/src/lib/cost-price.ts`):**

- `followWarehouseCostIn` — giá kho đổi và giá mới > 0 thì XÓA giá riêng (`ChannelProduct.costPrice` → NULL, kèm `costPriceInheritedAt`) của SKU sàn đã nối, bằng MỘT câu UPDATE cho cả lô:
  - giá riêng = giá kho cũ hoặc = giá kho mới → luôn theo kho, không hỏi;
  - giá riêng lệch cả hai → theo lựa chọn: `"follow"` (theo giá mới) hoặc `"keep"` (giữ). Cửa không có hộp hỏi mặc định `"keep"`.
  - giá kho về 0 → KHÔNG đụng giá riêng nào (không kéo giá vốn các gian về 0).
- `settleWarehouseCostIn` — phần sau khi đã ghi giá kho: theo giá trước, vá đơn cũ còn 0 sau (đảo thứ tự thì dòng đơn còn 0 của SKU vừa bỏ giá riêng không được vá). `applyCostPricesIn` gọi hàm này; kết quả trả thêm `followedSkus`, `keptOwnSkus`.
- Luật "giá gian thắng giá kho" (11/10) không đổi: nhập ở trang Cấu hình Giá vốn cho một gian vẫn là giá riêng của gian đó.

**Các cửa sửa giá kho — nay cùng một đường:**

| Cửa | Trước | Nay |
|---|---|---|
| Hộp Sửa sản phẩm (`PUT /api/products/:id/group`) | qua lõi, không đụng giá gian | qua lõi + theo giá; nhận `ownCost: "follow" \| "keep"` từ hộp hỏi |
| Trang Tài chính (dòng Offline, popup SKU P&L theo mã) | qua lõi | qua lõi + theo giá, mặc định giữ giá riêng lệch |
| `PATCH /api/products/:id` có `costPrice` | ghi thẳng, không vá đơn còn 0 | qua `applyCostPrice`, mặc định giữ |
| Nhập Excel Tổng kho (`POST /api/products/import`) | ghi thẳng, không vá đơn còn 0 | ghi trong vòng cập nhật rồi `settleWarehouseCostIn`, mặc định giữ |

**Lỗi cũ lộ ra khi dẫn Excel về lõi, đã sửa cùng lượt:** tệp Excel KHÔNG có cột Giá vốn, ô Giá vốn để trống, hoặc tệp do người không thấy tài chính nhập → trước đây ĐÈ giá vốn kho của mọi mã có trong tệp về 0 (`parseMoney(... ?? 0)`). Nay các ca đó = không đổi giá vốn (cùng luật với cột Tồn kho sửa 20/11); muốn xóa giá vốn thì gõ số 0. Chưa đo trên prod lỗi này đã làm mất giá vốn của bao nhiêu sản phẩm (68 % sản phẩm kho đang giá 0 — mục 15.2 — có thể một phần từ đây, CHƯA kiểm).

**Giao diện (hộp Sửa sản phẩm ở Tổng kho):**

- Dưới ô Giá vốn vừa đổi: dòng xám "Áp cho N SKU sàn đã nối" (thay dòng vàng "N SKU sàn có giá vốn riêng, không đổi theo").
- Bấm Lưu mà có SKU sàn giá riêng lệch → hộp "N SKU sàn đang đặt giá vốn riêng": bảng Gian hàng · SKU sàn · Giá riêng (gạch) · Giá mới; hai nút "Giữ giá riêng của gian" / "Áp giá mới cho tất cả"; đóng hộp = quay lại sửa, chưa lưu gì. Tệp mới `frontend/src/components/products/edit/own-cost-choice.tsx`; danh sách phải hỏi tính ở `draft.ts` `ownCostConflicts` từ `ownCosts` mà `GET /:id/group` trả kèm (người không thấy tài chính nhận mảng rỗng).
- Thông báo sau lưu: "· N SKU sàn theo giá vốn mới · N SKU sàn giữ giá riêng".
- Dòng chú thích cuối hộp đổi thành: "Đổi giá vốn ở đây là đổi cho mọi SKU sàn đã nối… Muốn một gian tính giá vốn riêng thì nhập ở Cấu hình Giá vốn."

**Anh Trung xem local 27/11 chiều, hai góp ý — ĐÃ SỬA:**

1. "Phần này giao diện đang hòa vào giao diện phía sau khi ấn lưu thay đổi". Gốc: Base UI mặc định KHÔNG vẽ nền mờ cho hộp mở từ trong một hộp khác, nên hộp hỏi nằm thẳng trên hộp Sửa sản phẩm, cùng màu nền. Sửa ở gốc `frontend/src/components/ui/dialog.tsx`: `<DialogOverlay forceRender />` → hộp con nào cũng có nền mờ, hộp cha lùi ra sau. Áp cho MỌI hộp lồng nhau của app (vd hộp "Mã này đang là quà tặng"), không riêng hộp này; hộp cấp một không đổi. Các hộp lồng khác chưa soi lại từng cái.
2. "Câu chữ đang khó hiểu" → hai nút đổi theo chữ anh đặt: "Không thay đổi giá vốn của gian hàng" / "Áp thay đổi giá vốn lên gian hàng" (bản đầu của em: "Giữ giá riêng của gian" / "Áp giá mới cho tất cả"). Câu mô tả trong hộp sửa theo cùng từ: "… gian hàng đang tính theo giá vốn riêng, khác giá ở Tổng kho. Áp thay đổi thì từ nay gian hàng tính theo giá vốn ở Tổng kho."

Soi lại sau sửa: 1440 sáng + tối hộp cha mờ hẳn sau hộp hỏi; 375 px hai nút xếp dọc, mỗi nút 311 px, không tràn (bảng trong hộp cuộn ngang trong khung). tsc + eslint frontend sạch.

**Đã kiểm (local, DB dev, tài khoản thử `giavon-thu@hubsell.test`, mẫu 3 phân loại × 2 gian):**

- vitest 5 tệp giá vốn / sửa sản phẩm: 67 qua (thêm ca mới trong `product-group-edit-db.test.ts`: khớp giá cũ thì theo, lệch mặc định giữ, chọn follow thì theo, trùng giá mới thì theo, về 0 không đụng, dòng đơn còn 0 nhận giá kho mới). tsc backend + frontend sạch, eslint frontend sạch.
- Trên màn 1440, sáng + tối: đổi 3 phân loại → hộp hỏi hiện ĐÚNG 2 SKU lệch (TikTok 92.000, Shopee 880.000), không hỏi 2 SKU đang khớp; bảng trong hộp không tràn ngang (638 / 638 px).
  - "Giữ giá riêng của gian" → thông báo "2 SKU sàn theo giá vốn mới · 2 SKU sàn giữ giá riêng"; trang Cấu hình Giá vốn: 4 dòng 90.000 (theo kho), 2 dòng giữ 92.000 / 880.000.
  - "Áp giá mới cho tất cả" → cả 6 dòng 91.000, đều "theo giá mặc định ở kho".
- `PATCH /api/products/:id`: SKU sàn giá riêng bằng giá kho cũ → theo 95.000.
- Nhập Excel (gọi thẳng API bằng tệp CSV): không có cột Giá vốn → giá kho giữ 95.000; ô trống → giữ; có 97.000 → kho 97.000, Shopee (đang khớp) theo, TikTok (lệch 99.000) giữ.

**CHƯA làm / CHƯA kiểm:**

- Mô phỏng hòa vốn quảng cáo: lượt deploy này TỰ NÓ không đổi giá vốn nào trên prod — giá chỉ đổi khi khách sửa giá ở Tổng kho (hoặc nhập Excel có cột Giá vốn) sau đó, và chỉ ở đơn mới + dòng đơn còn 0. Vì vậy không có số trước / sau để mô phỏng lúc deploy; anh quyết có cần đo gì thêm trước khi push không.
- Popup SKU P&L và nhập Excel trên GIAO DIỆN (mới gọi API); hộp nhập Excel chưa hiện số "SKU sàn theo giá mới / giữ giá riêng" máy chủ đã trả.
- Tài khoản nhân viên; màn 1280 và điện thoại; mẫu vài trăm phân loại (hộp hỏi cuộn trong khung 50vh, chưa thử dữ liệu dài).
- App mobile: không có cửa sửa giá kho (chỉ màn Giá vốn theo gian) nên không đổi.
- Lát A, B, D: đã làm tiếp cùng ngày — xem 15.6, 15.7, 15.8.
- Dữ liệu thử `GVTHU-*` + tài khoản thử đã dọn khỏi DB dev trước khi commit.
- Push 27/11 chiều (anh: "Push và làm tiếp đi em"): commit `365ad2b2` lên master; backend prod `/health` trả đúng `365ad2b2`. Chưa nhìn màn trên prod.

### 15.6 Lát A — giá gian điền vào giá kho đang trống (27/11 chiều, anh: "Push và làm tiếp đi em") — ĐÃ CODE + test, COMMIT + PUSH 27/11 tối

**Đo prod trước khi làm (1 câu chỉ đọc, 27/11):** điền giá kho cho mọi sản phẩm đủ điều kiện (kho giá 0, các SKU sàn đã nối có giá riêng chung một mức, tính cả SKU đã gỡ) = 24.583 sản phẩm / 21 chủ shop; 4 sản phẩm bị bỏ qua vì các gian lệch giá nhau. Hệ quả tài chính: chỉ 88 SKU sàn cùng sản phẩm đang trống giá (3 chủ shop) sẽ theo giá kho mới, KHÔNG cái nào đang bán, 0 dòng đơn trong 30 ngày → gần như chỉ đổi phần hiển thị ở Tổng kho (cột Giá vốn, Giá trị tồn).

**Phần chạy từ nay (đã code):** `lib/cost-price.ts` `liftShopCostToEmptyWarehouseIn` — sau mỗi lượt ghi giá riêng của gian, sản phẩm kho đã nối đang giá 0 nhận giá đó nếu các SKU sàn đã nối có giá riêng chung MỘT mức; lệch nhau thì không điền; kho đã có giá thì không bao giờ đè. Giá riêng của gian giữ nguyên. Sản phẩm vừa được điền → vá luôn dòng đơn còn 0 của SKU sàn khác cùng sản phẩm. Gắn vào hai đường ghi giá gian: `applyChannelCostPriceIn` (ô nhập + áp nhiều dòng ở trang Cấu hình Giá vốn; trả thêm `liftedProducts`) và `writeCostImportPlan` (nhập Excel giá vốn, Mapping, áp theo từ khóa tìm).

**Cùng lượt, dẫn nốt một cửa sửa giá kho còn sót về luật 15.5:** `writeCostImportPlan` (nhánh ghi `Product.costPrice` — hàng Offline / mã trùng mã kho trong tệp Excel giá vốn) nay gọi `followWarehouseCostIn` (mặc định giữ giá riêng lệch).

**Dữ liệu CŨ trên prod — CHƯA chạy, chờ anh:** `backend/scripts/lift-warehouse-cost.ts` (`npx tsx scripts/lift-warehouse-cost.ts` chỉ đếm; thêm `run` mới ghi, lô 500 sản phẩm, nghỉ 3 giây — `LIFT_BATCH`, `LIFT_PAUSE_MS`). Đi theo lô vì mỗi sản phẩm đổi giá kích trigger `order_ledger_on_product_cost` (đánh dấu tính lại sổ cho đơn kiểu cũ không có dòng hàng). CHƯA đo có bao nhiêu đơn kiểu cũ dính vào 24.583 sản phẩm này — đo trước khi chạy `run`.

**Không đổi:** `inheritChannelCostPrice` lúc nối kho (`routes/mappings.ts`) vẫn chép giá của một SKU sàn bất kỳ kể cả khi các gian lệch nhau, và lặp từng sản phẩm — chưa gom về hàm mới.

### 15.7 Lát B — nút "Lấy giá vốn từ Tổng kho" ở trang Cấu hình Giá vốn (27/11 chiều) — ĐÃ CODE + test, COMMIT + PUSH 27/11 tối

Anh Trung (ý 1 lúc mở việc): "Trong phần cập nhật giá vốn này có đường nào để lấy giá vốn từ Sản phẩm Tổng kho thì sẽ tốt".

- **Máy chủ:** `backend/src/lib/cost-from-warehouse.ts` + hai đường trong `routes/finance.ts`: `POST /api/finance/cost-prices/from-warehouse/preview` và `POST /api/finance/cost-prices/from-warehouse`, body `{ channel, shop[, applyIds] }` = đúng tab sàn + gian đang lọc. Chỉ xét SKU sàn đã nối, gian có giá riêng, kho có giá.
  - Giá riêng = giá kho → luôn bỏ giá riêng (không đổi số nào).
  - Giá riêng ≠ giá kho → chỉ bỏ ở dòng khách tích. Máy chủ kiểm lại phạm vi + điều kiện, id lạ / của shop khác / sản phẩm kho chưa có giá bị bỏ qua.
  - Tối đa 500 dòng lệch mỗi lần (`FROM_WAREHOUSE_ROW_LIMIT`), xếp lệch nhiều lên đầu; còn nữa thì khách bấm lại.
  - Dòng lệch từ 2 lần (`BIG_GAP_RATIO`) mang cờ `bigGap` → hộp KHÔNG tích sẵn. Mốc 2 lần do em tự chọn, căn cứ số đo 15.2 (52 / 690 SKU; phần tiền dịch chuyển nằm gần hết ở nhóm này và ở đó giá kho thường là số sai).
- **Giao diện:** `frontend/src/components/finance/cost-from-warehouse.tsx` — nút ở mép phải hàng tab của trang (xem "Vị trí nút" bên dưới). Bấm → nếu không có gì để đổi thì chỉ báo một câu; có thì mở hộp: dải báo "N SKU sàn đang có giá vốn bằng đúng giá ở Tổng kho — … không đổi số nào" + bảng dòng lệch (ô tích · Gian hàng · SKU sàn · Giá của gian hàng · Giá ở Tổng kho; chữ đậm = giá gian hàng sẽ dùng sau khi áp) + dòng "Sẽ áp cho N SKU sàn". Hai nút theo cách anh đặt chữ ở 15.5: "Không thay đổi giá vốn của gian hàng" / "Áp giá vốn Tổng kho lên gian hàng".
- Đơn cũ đã có giá vốn không đổi; không vá gì thêm (SKU có giá riêng thì dòng đơn của nó đã có giá).
- **Vị trí nút — anh Trung xem local 27/11 chỉ chỗ ("Em chuyển nút lên khu vực này", ảnh khoanh nút + mũi tên lên mép phải hàng tab Nhập giá vốn · Mapping giá vốn):** nút nằm ở mép phải HÀNG TAB cấp trang (`PageTabs` `trailing`), KHÔNG nằm chung hàng nút Xuất / Nhập Excel · Áp giá vốn cho đơn cũ · Đồng bộ từ sàn. Bản đầu em đặt cạnh "Nhập file Excel". Chỉ hiện ở tab Nhập giá vốn (phạm vi của nút là bộ lọc sàn + gian của tab đó); tab sàn Offline thì khóa. Đừng dời lại xuống hàng nút. Em hiểu "nút" = riêng nút mới này (số ít, nét khoanh đi qua nó); bốn nút cũ giữ chỗ.

- **Ca lớn — anh Trung trước khi push ("ví dụ Sản phẩm sàn có khoảng 1000 sản phẩm chưa nhập giá vốn thì thanh popup hiển thị ra sao", rồi "Chú ý popup cho nhiều kích thước màn hình"):** seed local 1.000 SKU sàn chưa nối kho + 200 SKU đã nối mà kho chưa có giá + 600 SKU giá riêng lệch giá kho.
  - Trang chính: dải báo "Còn 1.202 SKU đang bán chưa nhập giá vốn" một dòng, bảng chia 10 trang — không đổi gì.
  - Hộp mở sau ~0,3 giây với 500 dòng (trần), bảng cuộn trong khung, hai nút luôn trong tầm mắt.
  - **Chỗ thiếu lộ ra, đã sửa:** hộp không nói gì về 1.202 SKU chưa có giá vốn mà nút không lấy giá hộ được; shop chỉ có SKU kiểu này thì nhận câu "các gian hàng đã tính theo giá vốn ở Tổng kho" — sai. Nay máy chủ trả thêm `unlinkedNoCost` (đang bán, chưa nối kho, chưa có giá) và `linkedNoWarehouseCost` (đang bán, đã nối, kho + gian đều chưa có giá); hộp có khối vàng "Còn SKU sàn đang bán chưa lấy được giá vốn từ Tổng kho" kèm đường dẫn sang Sản phẩm trên sàn / Tổng kho. Không có gì để áp mà còn SKU kiểu này → vẫn mở hộp (một nút Đóng), không báo "đã xong".
  - **Nhiều cỡ màn (đo bằng khung con đúng kích thước, 13 cỡ: 1920×1080, 1536×864, 1440×900, 1366×768, 1280×720, 1280×600, 1024×768, 820×1180, 768×1024, 700×900, 414×896, 390×844, 360×640):** hộp nằm trọn trong màn, không tràn ngang, hai nút luôn thấy. Hai lỗi đo ra, đã sửa ở cả hộp này lẫn hộp hỏi lại 15.5: (1) `sm:max-w-3xl` / `sm:max-w-2xl` làm hộp chạm sát hai mép ở màn 640–800 px → `sm:max-w-[min(…rem,calc(100%-2rem))]`; (2) điện thoại: bảng nhiều cột trôi hai cột giá ra ngoài khung → dưới `sm` ẩn cột Gian hàng + hai cột giá, in gian và "giá cũ → giá mới" ngay dưới tên SKU. Hộp cao hơn màn thì tự cuộn (`max-h-[92vh]`), chân hộp dính đáy. Hộp hỏi lại 15.5 đo 11 cỡ: đạt.

### 15.8 Lát D — cột Giá vốn ở form tạo sản phẩm kho (27/11 chiều) — ĐÃ CODE + test, COMMIT + PUSH 27/11 tối

Anh Trung (ý 3): "Khi đăng sản phẩm mới trong tổng kho hiện tại chỉ có giá bán chưa có giá vốn". Thực tế form đã có MỘT ô "Giá vốn mặc định" ở mục 5 cuối form, áp chung mọi phân loại — khuất và không đặt được từng phân loại.

- Form (`manual-product-form.tsx`, `manual-variant-table.tsx`): ô dời lên mục 3 thành "Giá vốn chung (đ)" cạnh "Giá bán chung"; bảng phân loại thêm cột "Giá vốn" cạnh "Giá bán" (cột cũ "Giá" đổi nhãn thành "Giá bán"). Dòng chưa sửa riêng theo giá vốn chung — cùng cách với giá bán. Chỉ người thấy tài chính có ô + cột. Mục 5 chỉ còn lời giải thích.
- Bố cục đo ở 1280 (khung form 641 px): bốn ô chung xếp 2 × 2 (Mã gốc · Tồn / Giá bán · Giá vốn) — bốn ô một hàng chỉ còn 152 px / ô, chú thích gãy ba dòng; cột Mã SKU GIỮ 30 % vì hẹp hơn là mã 17 ký tự bị cắt.
- Dữ liệu: mỗi phân loại gửi `costPrice` đúng số ô đang hiện (ô xóa trắng = 0, để thứ lưu trùng thứ khách thấy). Máy chủ (`services/listing-copy/manual.ts`): `ManualMeta.variantCosts` (khóa = mã SKU chữ hoa), `ensureWarehouseProducts` dùng giá riêng phân loại, không có thì giá chung, không có nữa thì 0. Giá vốn KHÔNG nằm trong bài đăng lên sàn. Người không thấy tài chính: máy chủ bỏ cả giá chung lẫn giá từng phân loại (`routes/listing-copy.ts`). Bài tạo trước 27/11 không có `variantCosts` → chạy như cũ.

### 15.8b Nhiều giá nhập từ các nhà cung cấp — anh hỏi 27/11, chốt "Chưa cần"

Anh Trung: "Nếu như người bán sử dụng nhiều giá vốn khác nhau của các nhà cung cấp khi hàng về thì có thay đổi ra sao?" Hiện trạng (đã kiểm mã): phiếu nhập ghi nhà cung cấp + giá nhập từng dòng nhưng KHÔNG đổi `Product.costPrice`; mỗi sản phẩm kho một giá vốn, người bán tự sửa (sửa thì các gian đã nối theo — 15.5). Em nêu hướng "hỏi lại ngay sau khi lập phiếu nhập có giá khác giá vốn" (bày giá đang dùng · giá lô mới · giá bình quân theo tồn, người bán bấm chọn) → anh: "Chưa cần". Không làm; đừng tự đề xuất lại, chỉ mở khi anh hoặc khách nêu. Tự động bình quân mỗi lần nhập vẫn là KHÔNG (chốt 05/11, mục 5).

### 15.9 Kiểm ba lát (27/11 chiều)

- **Push 27/11 tối — anh: "Em push phần này lên trước anh kiểm tra":** ba lát A / B / D + phần sửa sau khi soi ca lớn và nhiều cỡ màn đã commit + push lên master (mã commit ghi ở PROGRESS). Dữ liệu thử `GVTHU-*` / `GVBIG-*` + tài khoản thử đã dọn khỏi DB dev, hai máy chủ local đã tắt. Script điền dữ liệu cũ của lát A vẫn CHƯA chạy trên prod.
- **Test tự động:** 17 tệp / 117 ca qua sau lượt sửa cuối (lúc đầu 116) (thêm: `cost-from-warehouse-db.test.ts` 3 ca; ca lát A trong `cost-per-shop-db.test.ts`; `manual.test.ts` + `manual-warehouse-db.test.ts` cho giá vốn từng phân loại). tsc backend + frontend sạch, eslint frontend sạch.
- **Chạy thật trên local** (tài khoản thử `giavon-thu@hubsell.test`, 2 gian, mẫu áo 3 phân loại + quần chưa có giá):
  - Lát A: nhập 72.000 cho SKU quần ở gian Shopee → gian TikTok cùng sản phẩm hiện 72.000 "theo giá kho"; DB: kho 72.000.
  - Lát B (1100 sáng + tối, 375 px): hộp báo 3 SKU bằng giá kho, 2 SKU lệch, dòng 880.000 ↔ 88.000 không tích sẵn; tích / bỏ tích đổi đúng "Sẽ áp cho 5 / 4 SKU sàn"; áp → thông báo "4 SKU sàn nay tính theo giá vốn ở Tổng kho — 1 SKU đổi giá vốn"; DB: dòng 880.000 giữ, còn lại theo kho. Bảng trong hộp không tràn (734 / 734 px); ở 375 px bảng cuộn ngang trong khung, hai nút xếp dọc 337 px.
  - Lát D (1280, 1440 sáng + tối): giá vốn chung 40.000, phân loại thứ hai sửa 45.500, phân loại thứ ba xóa trắng → "Chỉ lưu vào Tổng kho" → DB: 40.000 / 45.500 / 0; Tổng kho hiện khoảng giá 40.000 ~ 45.500.
- **CHƯA kiểm:** tài khoản nhân viên trên giao diện (mới có test máy chủ); luồng Đăng lên gian thật của form Tạo mới (cùng hàm ghi kho, chưa bấm thật); nhập Excel giá vốn + Mapping trên giao diện với lát A; hộp lát B với vài trăm dòng lệch; hộp lát B trên điện thoại phải cuộn ngang mới thấy hai cột giá; prod.
- Ca "chỉ có SKU chưa lấy được giá, không có gì để áp" mới dựng bằng dữ liệu giả lập ở trình duyệt (chặn câu trả lời xem trước), chưa có shop thử đúng ca đó.

## 16. Nút "Tự khớp + tạo SKU" sinh sản phẩm kho trùng khi khách nối nhiều gian — đọc mã + đo prod 05/12/2026 → anh chốt BỎ, ĐÃ GỠ (mục 16.5; COMMIT + PUSH 05/12 đêm)

Anh Trung 05/12: "khi mà khách lần đầu vào kho. Có cần thiết phải để tự động tạo sản phẩm và nối SKU không? Anh đang thấy khách liên kết 3-4 shop trong đó có các sản phẩm giống nhau. Mà tạo như thế có khi sẽ ra nhiều sản phẩm trùng nhau đấy" → "Đo prod trước".

### 16.1 Máy đang làm gì (đã đọc mã)

- Không tự chạy. Khách bấm nút chính "Tự khớp + tạo SKU" ở bước 2 của khối Tổng kho (`setup-guide.tsx`) hoặc ở dòng trống của bảng (`products/page.tsx`) → hộp `one-click-link-dialog.tsx` → `/api/mappings/auto-match` rồi `/create-products` (`routes/mappings.ts`, `createProductsFromChannelProducts`).
- Mã SKU kho = `channelSku` của dòng sàn (viết hoa, cắt khoảng trắng). Các gian chỉ quy về MỘT sản phẩm kho khi trùng đúng chuỗi này.
- Mỗi sản phẩm kho mới nhận tồn ban đầu theo số trên sàn (`seedInitialStockFromChannel`).

### 16.2 Số đo prod 05/12 ~22:50 (Supabase SQL chỉ đọc, chỉ số đếm)

Phạm vi: chủ shop có từ 2 gian sàn đang hoạt động (không tính gian quầy), sản phẩm kho đang kinh doanh.

| Chỉ số | Số |
|---|---|
| Chủ shop có ≥ 2 gian sàn | 81 |
| … trong đó đã nối ít nhất một sản phẩm kho | 29 |
| Sản phẩm kho đã nối của 29 shop này | 65.777 |
| … nối tới ≥ 2 gian (đúng ý Tổng kho) | 15.869 (24 %) |
| … chỉ nối một gian | 49.908 |
| **Nhóm trùng** (cùng tên + cùng phân loại, khác sản phẩm kho, nằm ở các gian khác nhau) | **2.240 nhóm / 5.728 sản phẩm kho / 10 shop** |
| … nhóm có từ 2 sản phẩm đang có tồn > 0 (tồn bị đếm lặp) | 1.296 |

Đây là mức SÀN: chỉ bắt được cặp trùng nguyên văn tên + phân loại; cùng hàng mà hai gian đặt tên khác nhau thì không đếm được.

Nguồn gốc 2.240 nhóm trùng:

| Nguồn | Nhóm | Sản phẩm kho | Shop |
|---|---|---|---|
| Mã là dãy số id của TikTok (sàn không có mã người bán) | 938 | 2.030 | 5 |
| Cùng một mã, nhưng một bên bị máy gắn đuôi `(phân loại)` / `#id` | 893 | 2.379 | 3 |
| Mã máy `SPE-` / `TTK-` / `LZD-` (sàn không có mã) | 383 | 1.267 | 4 |
| Khách thật sự đặt mã khác nhau | 26 | 52 | 2 |

Theo shop (không ghi tên): 3.201 · 1.912 · 218 · 180 · 88 · 64 · 50 · 9 · 4 · 2 sản phẩm trùng. Trong các sản phẩm trùng tạo từ 05/11 (ngày có bảng `mapping_logs`), 2.424 / 2.426 có dòng `CREATE` của nút tạo hàng loạt; ca mới nhất tạo 05/12 (218 sản phẩm).

Toàn hệ thống: 11.023 sản phẩm kho / 23 shop mang mã có đuôi máy gắn; 12.151 sản phẩm kho / 28 shop mang mã là dãy số id TikTok.

### 16.3 Hai lỗ ở phía mình (đã xác nhận bằng mã)

1. **Đuôi chống trùng trong gian đi thẳng vào mã kho.** `marketplace/sku-key.ts` gắn `(phân loại)` / `#id` vào `channelSku` khi một gian có nhiều dòng cùng mã (sự cố Hi.Bé 15/10). `createProductsFromChannelProducts` lấy nguyên chuỗi đó làm mã kho, không qua `baseSkuOf`. Khách ĐÃ đặt cùng mã ở hai gian vẫn ra hai sản phẩm kho, và mã kho mang cả đuôi `#187212607671`.
2. **TikTok không có mã người bán thì khóa là `sku_id` trần** (`tiktokChannelSku`), còn `isFallbackChannelSku` chỉ nhận `SPE-` / `TTK-` / `LZD-`. Bước hỏi "mã gốc" của hộp thoại và `/fallback-items` bỏ sót toàn bộ nhóm này → mã kho là dãy 19 số, khách không được hỏi.

### 16.4 Đề xuất của em (anh KHÔNG chọn — xem 16.5)

- Giữ nút tạo từ sàn: khách vài trăm → vài nghìn SKU không tạo tay được; 24 % sản phẩm kho của nhóm nhiều gian đang gộp đúng.
- A. Coi dãy số id TikTok là mã máy (sửa `isFallbackChannelSku` + `/fallback-items`) để hộp thoại hỏi mã gốc.
- B. Khi tạo, dòng mang đuôi máy gắn mà cùng mã gốc + cùng phân loại với sản phẩm kho / dòng sàn khác thì quy về một sản phẩm kho; cùng mã gốc mà khác phân loại (ca Hi.Bé) giữ tách như nay. Vẫn là trùng mã, không phải khớp mềm.
- C. Tài khoản có ≥ 2 gian: bước "tạo phần còn lại" không tạo cho dòng sàn không có mã; giữ ở "Cần nối" kèm hộp báo số lượng + nút Bỏ qua cảnh báo.
- D. Dọn 5.728 sản phẩm đã trùng: CHƯA đề xuất cách — gộp sản phẩm kho đụng tồn, giá vốn, nhật ký kho; cần khảo sát riêng.

### 16.5 Anh chốt 05/12 đêm: BỎ tự tạo + tự khớp — ĐÃ LÀM, COMMIT + PUSH 05/12 đêm (anh: "Dọn dẹp code thừa, làm cẩn thận để không ảnh hưởng tới khách hàng, chuẩn mô hình tree, commit và push")

Anh Trung: "Anh nghĩ nên bỏ. Chỉ thay thế bằng nút tạo sản phẩm kho, khi kích vào thì ra tạo mới hoặc sao chép. Thế thôi. Tự động tạo toàn sai." → "Mà thôi k cần dọn mã trùng. cứ loại bỏ phần tự động tạo và khớp đi". Đề xuất A / B / C ở 16.4 hủy; D (dọn 5.728 sản phẩm đã trùng) anh bảo KHÔNG cần.

**Đã gỡ:**
- Web: hộp "Tự khớp + tạo SKU" (`one-click-link-dialog.tsx`, xóa tệp) ở dòng trống Tổng kho và bước 2 của khối 3 bước (khối vẫn đang ẩn); nút "Nối SKU nhanh" + hộp hỏi + nút trong màn so sánh của hộp Đồng bộ tồn theo gian (`sync-settings-dialog.tsx`); các hàm `autoMatchMappings`, `createProductsFromMappings`, `quickLinkChannel`, `fetchFallbackSkuItems` trong `lib/api.ts`.
- Backend `routes/mappings.ts`: `POST /auto-match` (tự khớp không xem lại), `POST /create-products`, `POST /quick-link`, `GET /fallback-items`, `POST /link-by-sku` (gõ mã tại dòng, chưa có thì tạo — web đã thôi gọi từ 05/11) cùng lõi `createProductsFromChannelProducts`, `autoMatchChannelProducts`, `isFallbackChannelSku`, và tham số lọc `inStock=yes` của `GET /api/mappings` (chỉ hộp cũ dùng). App mobile chưa từng gọi các đường này (đã soát lịch sử git).
- **Lót cho tab cũ của khách:** năm đường trên KHÔNG trả 404 trơ mà trả **410** kèm câu "Hubsell đã ngừng tự tạo và tự nối sản phẩm kho từ sàn… tải lại trang, bấm Tạo sản phẩm kho ở Tổng kho rồi nối ở trang Sản phẩm trên sàn" (`RETIRED_AUTO_CREATE_PATHS` trong `routes/mappings.ts`) — tab web mở từ trước lượt deploy còn nút cũ, hộp cũ hiện nguyên câu này trong thông báo. So khớp đúng đường dẫn nên `GET /auto-match/preview` không bị đụng (đã thử local: 5 đường cũ 410, xem trước 200). Gỡ khối này được sau ~01/2027.
- **Không đụng dữ liệu:** không migration, không sửa / xóa sản phẩm kho hay liên kết nào đang có; nối tay, nối theo lô, gieo tồn ban đầu khi nối giữ nguyên.

**Thay bằng:** dòng trống của Tổng kho (kho trống, đang có sản phẩm sàn chưa nối) hiện câu "Tạo sản phẩm kho trước, rồi vào Sản phẩm trên sàn nối N sản phẩm đang bán về kho" + nút **Tạo sản phẩm kho** (menu Tạo sản phẩm mới / Sao chép sản phẩm từ sàn — cùng nút với thanh công cụ, tách thành `create-product-menu.tsx`) + nút **Xem video hướng dẫn** (anh: "Thêm cho anh nút xem video hướng dẫn khu vực màn hình chính đó cho khách lần đầu. còn vị trí đang để hiện tại vẫn cứ để đó" — `GuideVideoLink asButton`, video kho `WAREHOUSE_VIDEO_ID`; cũng đặt ở dòng trống "có gian nhưng chưa kéo danh mục"). Link "Video hướng dẫn" trên hàng chip lọc giữ nguyên.

**Giữ lại (em tự quyết, anh chưa nói tới):** nút "Tự khớp mã trùng" ở trang Sản phẩm trên sàn (`/auto-match/preview` → khách xem lại → `/link-batch`). Nó chỉ NỐI vào sản phẩm kho khách đã tự tạo, không tạo gì; bỏ nốt thì khách vài nghìn SKU phải nối tay từng dòng.

**Hệ quả đã báo anh:** "Sao chép sản phẩm từ sàn" mỗi lần MỘT sản phẩm; đường đưa nhiều hàng vào kho một lượt chỉ còn Excel.

**Kiểm:** tsc + eslint web sạch, `npm run build` backend sạch. Local (shop thử kho trống, 3 gian, 18 sản phẩm sàn chưa nối): Tổng kho trống sáng + tối ở 1440, 1280 không cuộn ngang; menu mở đủ hai mục; nút video mở đúng video; hộp Đồng bộ tồn không còn "Nối SKU nhanh"; trang Sản phẩm trên sàn mở bình thường. Màn so sánh của gian chưa nối SKU nào (gắn token giả cho gian thử): hiện câu "Đóng hộp này, nối sản phẩm của gian về Tổng kho ở bảng Sản phẩm trên sàn, xong quay lại đây bật" + nút Đóng. `next build` web sạch. **CHƯA kiểm:** tài khoản nhân viên trên giao diện (nhánh dòng trống của nhân viên không đổi mã); app mobile (không đổi mã).

**Còn lệch:** khối 3 bước `setup-guide.tsx` + `hub-story-strip.tsx` vẫn ẨN chờ anh quyết xóa hay làm lại (cờ `SHOW_SETUP_GUIDE`), lượt này chỉ gỡ nút tự tạo trong đó. Tour kho: xem 16.6.

### 16.6. Mục kho ở `/guide` sau khi gỡ (06/12 ~00:20, anh: "Có, sửa tour")

Em báo anh "tour kho ở `/guide` còn hai bước nhắc nút đã gỡ" — **câu đó SAI**, kiểm lại mới thấy:

- **Khách KHÔNG thấy tour 14 bước** từ 29/11: mục kho ở `/guide` có `youtubeId` nên phát video YouTube thay tour động. `WAREHOUSE_TOUR` chỉ còn sân khấu quay `/guide/render?tour=kho` đọc.
- **Video (cái khách thấy, cũng là cái nút "Xem video hướng dẫn" mở) KHỚP luồng mới.** Đọc lời trong `tools/dung-video/vi-du/tong-kho-2026-11-29.edit.json`: lấy sản phẩm từ sàn → tạo sản phẩm trong Tổng kho bằng Sao chép từ sàn → nối ở Sản phẩm trên sàn → bật đồng bộ; không câu nào nhắc "Tự khớp + tạo SKU".
- **Thứ khách thấy mà sai** là hai chỗ khác: (1) câu mô tả mục ("kéo sản phẩm từ sàn về, nối SKU vào một kho duy nhất…"); (2) nút "Bản slide chi tiết" mở `/huong-dan-quan-ly-kho.html` (19/09): 7 slide tả menu "Hàng hóa", tab "Chờ liên kết", nút "Tự khớp + tạo SKU toàn bộ", "Cài đặt → Sync ngay toàn bộ" — không cái nào còn trên giao diện.

**Đã sửa:** câu mô tả mục kho đổi theo đúng 3 bước của video; gỡ `deckSrc` của mục kho (nút "Bản slide chi tiết" biến mất).

**Anh chốt "Xóa hẳn" (06/12 ~00:40) — đã xóa, commit 06/12 (anh bảo commit; chưa push):**

- Dữ liệu `WAREHOUSE_TOUR` (14 bước) trong `lib/guide-tours.ts`; mục `kho` ở `/guide/render`; `GuideSection.tour` thành tùy chọn (mục chỉ có video không cần tour).
- 12 ảnh `public/guide-assets/tour/kho-*.png`, 14 tệp lời `public/guide-assets/voice/kho/`.
- Bộ slide `public/huong-dan-quan-ly-kho.html` + 4 ảnh chỉ nó dùng (`products-bulk-bar`, `products-inventory`, `products-link-tab`, `sync-settings-dialog`) + `scripts/capture-warehouse-assets.js` (script chụp ảnh cho slide). `deck.css` / `deck.js` GIỮ (ba bộ slide khác còn dùng).
- Phần kho trong `scripts/capture-guide-tour-assets.js` (khối chụp + dữ liệu mẫu nhiều trạng thái; API kho giữ MỘT trạng thái cố định đúng như tour đơn hàng / hóa đơn nhận trước giờ), `generate-guide-voice.js`, `render-tour-video.js`, `render-tour-thumbnails.js`.
- 4 mốc `data-tour` trong `hub-story-strip.tsx` / `setup-guide.tsx` (chỉ script chụp tour kho đọc; hai khối này vẫn ẩn chờ anh quyết).
- Đã rà trước khi xóa: web, backend, app mobile, repo landing không nơi nào khác trỏ tới các tệp trên. Đường `/huong-dan-quan-ly-kho.html` từ nay trả 404 (ai còn giữ link cũ ngoài hệ thống sẽ gặp 404 — em không biết có ai không).

Sau này muốn có lại tour kho thì làm mới từ đầu theo 3 bước của video: tạo sản phẩm kho → nối ở Sản phẩm trên sàn → bật đồng bộ.

**Kiểm:** tsc + eslint sạch, `next build` sạch, `node --check` 4 script sạch (KHÔNG chạy thật script chụp vì sẽ ghi đè ảnh tour đơn hàng / hóa đơn). Local: `/guide?muc=warehouse` hiện câu mới + khung video, không còn nút slide; 10 mục còn lại đủ nhãn (số bước / Video); tour Đơn hàng vẫn tải đủ ảnh + còn nút slide của nó; tệp slide kho, ảnh và lời tour kho trả 404; `/guide/render?tour=kho` ra trang trắng, không lỗi.

**Prod (06/12 ~01:25, sau khi anh bảo "Push luôn", commit `e21b6205`):** `app.hubsell.vn` — tệp slide kho, ảnh và lời tour kho trả 404; slide + ảnh tour Đơn hàng, `deck.css` vẫn 200; `/guide` mục kho hiện câu mới + khung video, không còn nút slide, 11 mục đủ nhãn.
