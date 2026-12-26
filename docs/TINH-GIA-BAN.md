# Tính giá bán — hiện trạng

> Mục con của **Trợ lý vận hành** (anh Trung chốt 25/12/2026). Khảo sát và lý do: [TINH-GIA-BAN-KHONG-LO-KHAO-SAT.md](TINH-GIA-BAN-KHONG-LO-KHAO-SAT.md).
> **26/12/2026: ô chọn ngành xếp lại theo cây ngành của sàn (mục 6c) — WEB LIVE `ab2ccda5` 20:18 26/12/2026.**
> **Trạng thái 25/12/2026: lát 1 LIVE.** Màn + menu: web `c653d817` 21:05 25/12/2026. Lá quyền `operations.pricing` cho nhân viên (web + máy chủ): `a838276a`, máy chủ chạy bản này từ khoảng 21:10 25/12/2026.

## 1. Khách thấy gì

Trang `/operations-assistant/pricing`, một màn:

- Trên cùng nhập một lần: giá vốn, đóng gói và chi phí khác, mức lãi muốn đạt (% giá bán), ba công tắc thuế khấu trừ 1,5 % · hoa hồng tiếp thị liên kết · quảng cáo.
- Ba thẻ Shopee · TikTok · Lazada. Mỗi thẻ: loại shop (thường / Mall), ngành hàng (bấm theo từng cấp như trên sàn, hoặc gõ tìm không cần dấu — mục 6c), giá bán → lãi hoặc lỗ mỗi đơn, thanh chia tiền, giá hòa vốn, giá để đạt mức lãi và nút dùng giá đó, công tắc từng gói, dòng **Phí khác** (khách tự nhập % cho khoản sàn thu mà bảng phí chưa có, riêng từng sàn), phần "Các khoản còn lại" mở ra xem từng dòng.
- Những gì khách chọn lưu trên trình duyệt (khóa `hubsell.pricing.v1`), mở lại còn nguyên.

Màn không gọi máy chủ, không gọi sàn: bảng phí nằm trong mã, phép tính chạy trong trình duyệt.

## 2. Bản đồ mã

| Phần | Tệp |
|---|---|
| Bảng phí có ngày hiệu lực, nguồn, ngày soát | `frontend/src/lib/pricing/fee-schedule.ts` |
| Phí theo ngành dạng cây (Shopee 1.520, TikTok 2.039, Lazada 2.824 ngành) | `frontend/src/lib/pricing/data/*.json`, đọc bằng `category-fees.ts` |
| Xếp tệp phí theo cây ngành khách thấy trên sàn (Shopee, TikTok) | `tools/bang-phi-san/xep-theo-cay-san.mjs` + `shopee-ten-tren-seller-center.json` |
| Hàm tính: chia tiền một đơn, giá theo mức lãi, khoản có trần | `frontend/src/lib/pricing/price-calc.ts` |
| Giao diện | `frontend/src/components/operations/pricing/` (`pricing-page`, `platform-card`, `category-picker`, `percent-field`, `shared`) |
| Trang, menu, quyền | `app/operations-assistant/pricing/page.tsx`, `app-shell.tsx`, lá quyền `operations.pricing` ở hai tệp `permission-registry.ts` (web + máy chủ) |
| Test (17 ca) | `frontend/src/lib/__tests__/pricing-calc.test.ts`, `pricing-fees.test.ts` |
| Công cụ bóc bảng phí từ PDF (bước 1) | `tools/bang-phi-san/boc-bang-phi.py` |

Cấu trúc theo mô hình cây (`MO-HINH-CAY-SAN-PHAM-SAN.md`), ghi ở `shared.ts`: loại shop + gói thuộc tầng **gian**; ngành + giá bán thuộc tầng **sản phẩm sàn**; giá vốn thuộc tầng **lá**. Lát sau điền từng tầng từ dữ liệu thật mà không đổi hình dạng. Tệp Lazada có mã ngành của sàn để khớp theo mã.

## 3. Công thức

- Giá = (vốn + đóng gói + phí cố định mỗi đơn) ÷ (1 − tổng % phí − % lãi). Hòa vốn là mức lãi 0.
- Khoản có trần (Voucher Xtra 5,6 %, tối đa 50.000 đ): qua ngưỡng trần ÷ % thì tính thành số tiền cố định; hàm xét từng khúc.
- Giá gợi ý làm tròn lên nghìn rồi soát lại bằng đúng phép chia tiền trên màn, nên không bao giờ dưới mức khách đặt.
- Từng khoản làm tròn tới đồng rồi mới cộng: các dòng cộng lại đúng bằng tổng.
- Tính cho đơn một sản phẩm. Chưa tính phần phí giao dịch trên tiền ship khách trả (màn có ghi).

## 4. Mức phí đang dùng

| Sàn | Bản | Bắt buộc | Gói bật tắt |
|---|---|---|---|
| Shopee | từ 01/01/2027 | phí cố định theo ngành · xử lý giao dịch 6,11 % · hạ tầng 3.056 đ/đơn | Voucher Xtra 5,6 % tối đa 50.000 đ · PiShip 2.750 đ/đơn |
| TikTok | đang áp dụng (từ 03/07/2026) | hoa hồng theo ngành · giao dịch 6 % · xử lý đơn 3.000 đ/đơn | Voucher Extra 5 % tối đa 50.000 đ · Freeship Xtra (khách nhập %) · Hoàn phí vận chuyển 1.620 đ/đơn · Bonus Cashback 1,5 % |
| Lazada | từ 01/01/2027 | phí cố định theo ngành · xử lý đơn 6,11 % · hạ tầng 3.056 đ/đơn | Voucher Max 3,93 % tối đa 100.000 đ · Freeship Max (khách nhập %) |

- Trước 01/01/2027 Shopee và Lazada đã tính theo mức mới, màn ghi rõ. Lý do: giá đặt hôm nay bán sang kỳ mới, và mức mới cao hơn nên không tính hụt.
- Mức không lấy từ trang chính thức thì khách sửa được: Hoàn phí vận chuyển và Bonus Cashback của TikTok là số đo trên đơn đã quyết toán ở Hubsell; Voucher Max là mức Lazada công bố khi thuế 8 %, chưa có mức 2027; Freeship Xtra và Freeship Max chưa có nguồn nên để trống.
- Phí theo ngành lấy nguyên từ tệp PDF chính thức của ba sàn, tải ngày 25/12/2026.

## 5. Sàn đổi phí thì làm gì

Theo `tools/bang-phi-san/README.md`: tải PDF mới → chạy công cụ bóc → chạy công cụ xếp theo cây của sàn (Shopee, TikTok) → thêm một bản có ngày hiệu lực mới vào `fee-schedule.ts` → sửa ca test mức mẫu. Màn tự đổi mức đúng ngày theo giờ Việt Nam.

## 6. Đã kiểm, chưa kiểm

- Đã kiểm ở máy 25/12/2026: 14 ca test qua; `tsc` web + máy chủ sạch; eslint sạch; chạy trên local (tài khoản chủ shop) ở bề ngang 320 · 375 · 1024 · 1280 · 1366 · 1440 · 1700, sáng và tối, không tràn ngang, không lỗi console; chọn ngành bằng bàn phím; ca rỗng, ca gõ sai %, ca không có giá nào đạt.
- Chưa kiểm: Safari / Firefox / điện thoại thật; tài khoản nhân viên chỉ có lá `operations.pricing`; chưa mở production bằng tài khoản thật để nhìn màn.

## 6b. Bản chỉnh giao diện — WEB LIVE `76187969` 21:44 25/12/2026 (dựng 21:33 25/12/2026)

Anh Trung xem bản production: "Nhìn giao diện này có hơi phẳng không em?" → "Dựng thử ở local". Thẻ gốc của app chủ ý một lớp, không bóng, nên bản chỉnh tạo thứ bậc bằng bố cục + nền theo trạng thái, không thêm bóng đổ / gradient. Chỉ sửa `platform-card.tsx` và `pricing-page.tsx`; phép tính, bảng phí, dữ liệu lưu trên trình duyệt không đổi.

- **Khối kết quả là trọng tâm:** viền + nền đổi theo trạng thái (xanh nhạt đạt mức · vàng nhạt dưới mức · hồng nhạt đang lỗ). "Giá hòa vốn" và "Giá để lãi" đứng riêng trên nền trắng, cỡ chữ to hơn chú thích. Nút "Dùng giá này" nằm ngay dưới con số giá gợi ý (bản đầu là ba nút to ngang thẻ, nhìn nặng nên đổi). Giá đang bán đã đạt mức muốn thì nút này là nút phụ (viền), không phải nút chính: nhìn bản production thấy nút chính ở đó như giục khách hạ giá. Ô hòa vốn có dòng "Dưới giá này là lỗ".
- Còn lãi nhưng dưới mức muốn: con số lãi dùng màu chữ thường (xanh trên nền vàng nhìn như hai tín hiệu cãi nhau).
- **Băng đầu vào chung:** phần nhập trên cùng thành băng nền xám nhạt có nhãn "Dùng chung cho cả ba sàn", ô nhập nền trắng — tách khỏi ba thẻ sàn.
- **Vạch màu của sàn** ở mép trên mỗi thẻ (màu ở `lib/chart-colors`), bỏ chấm nhỏ cạnh tên.
- **Thanh chia tiền** dày hơn (10 px).
- **Thẻ chưa chọn ngành** thu gọn: chỉ còn ô chọn ngành + một dòng nhắc; ô giá bán, khối kết quả và danh sách gói hiện sau khi chọn ngành.

Đã kiểm ở máy: 14 ca test qua; `tsc` + eslint thư mục màn sạch; nhìn trên local ở 1660 · 1440 · 1280 · 375, sáng và tối, không tràn ngang, không lỗi console; đủ ba trạng thái đạt / dưới mức / lỗ và thẻ chưa chọn ngành. `next build` đạt; đã nhìn thêm ca chưa nhập giá vốn, ca chưa nhập giá bán và ca "không giá nào đạt". Trên production: bản đầu `5f8d9cd8` lên 21:38, bản chỉnh nút phụ `76187969` lên 21:44 25/12/2026; đã mở app.hubsell.vn nhìn cả hai lần, máy chủ không dựng lại. Chưa kiểm: Safari / Firefox / điện thoại thật; bấm bằng bàn phím sau khi đổi bố cục; bản `76187969` không chạy lại `next build` (chỉ đổi một thuộc tính của nút, `tsc` + eslint sạch).

## 6c. Ô chọn ngành xếp theo cây ngành của sàn — WEB LIVE `ab2ccda5` 20:18 26/12/2026

Anh Trung 26/12/2026: một số khách kêu không tìm thấy ngành hàng của mình trên Shopee và TikTok, cần xếp lại theo đúng cách sàn xếp.

**Đã đo trước khi sửa** (ô cũ: một danh sách phẳng theo thứ tự tệp PDF, chỉ tìm bằng cách gõ):

- Thử 120 chữ người bán hay gõ: 24 chữ ra 0 kết quả trên Shopee, 20 chữ trên TikTok. Gõ "áo thun" trên Shopee ra 0.
- Tệp PDF phí của Shopee xếp theo bảng chữ cái tiếng Anh (nhìn tiếng Việt thì lộn xộn, "Khác" nằm giữa), chỉ tới cấp 3, và đặt tên khác Seller Center ở 60 nút: "Áo thun" ghi "Áo Thể Thao", "Bộ" ghi "Sets", "Phụ kiện tóc" ghi "Phụ kiện lông", "Tắm & chăm sóc cơ thể" ghi "Đồ dùng phòng tắm & Chăm sóc cơ thể bé".
- Cây ngành thật của Shopee (trang công khai `banhang.shopee.vn/edu/category-guide`, đọc 26/12/2026): 28 ngành cấp 1, 1.341 ngành lá, sâu tới 5 cấp. 381 ngành lá nằm ở cấp 4–5, tệp phí không có tên.
- Tệp PDF của TikTok chia theo 6 nhóm phí ("Thời trang", "Tạp hoá"…), một ngành cấp 1 nằm rải ở nhiều nhóm ("Đã qua sử dụng" ở 4 nhóm).

**Đã làm:**

- **Dữ liệu** (`xep-theo-cay-san.mjs`, bước 2 sau khi bóc PDF). Shopee: thứ tự + tên theo Seller Center, mỗi nút có mã ngành của sàn, tên trong tệp phí và tên ngành con cấp 4–5 thành chữ để tìm (trường `a`), "Khác" đứng cuối, ngành chỉ có trong tệp phí (Voucher & Dịch vụ, Muslim Fashion, Phụ tùng & Phụ kiện xe cơ giới) đứng sau cùng. Cả 1.341 ngành trên sàn đều có dòng phí. TikTok: bỏ cấp nhóm phí, còn 30 ngành cấp 1 theo thứ tự tệp của sàn. **Không mức phí nào đổi**: công cụ tự so mức trước / sau, lệch thì không ghi tệp.
- **Ô chọn** (`category-picker.tsx`). Chưa gõ gì: bấm từng cấp (cấp 1 → 2 → 3), ngành cha ghi khoảng mức phí, có dòng quay lại, mở lại thì đứng ở đúng ngành đang chọn. Gõ chữ: tìm như cũ, thêm khớp theo tên khác; khớp nhờ ngành con thì ghi "gồm …". Hộp cao cố định khi bấm từng cấp để không nhảy vị trí. Dùng chung cho cả ba sàn; dữ liệu Lazada chưa xếp lại.
- **Chữ người bán hay gõ** (`SELLER_WORDS` trong `category-fees.ts`): 20 cặp như bỉm → tã, laptop → máy tính xách tay, ốp lưng → ốp điện thoại. Chỉ dùng khi chữ gõ nguyên bản không ra ngành nào. Danh sách em tự chọn từ phép thử 120 chữ, không phải của sàn.
- Khóa ngành TikTok đã lưu trên trình duyệt (còn tên nhóm phí ở đầu) vẫn nhận. Khóa Shopee của các ngành vừa đổi tên thì không: khách chọn lại ngành một lần.

**Sau khi sửa:** cùng 120 chữ, còn 2 chữ không ra trên Shopee ("đồ dùng học tập", "robot hút bụi"), 3 chữ trên TikTok ("gạo", "mẹ bầu", "que thử thai"); các ngành đó vẫn bấm theo cấp tới được.

**Đã kiểm ở máy 26/12/2026:** 17 ca test qua; `tsc` + eslint sạch; `next build` đạt; chạy local bằng tài khoản demo ở 1440 × 900, 1366 × 768 và 375 × 812 (giao diện tối): bấm từng cấp bằng chuột và bàn phím, quay lại, chọn rồi mở lại, gõ tìm, không tràn ngang. **Chưa kiểm:** Safari / Firefox / điện thoại thật; shop Mall; thẻ Lazada sau khi đổi ô chọn (chỉ nhìn thẻ chưa chọn ngành).

**Lên production:** anh Trung xem ảnh local: "Đẩy lên luôn". Đẩy 20:15 26/12/2026, tệp JS của app.hubsell.vn có mã mới lúc 20:18. Máy chủ không dựng lại (`/health` vẫn `78e3b22d` trước và sau). Đẩy RIÊNG commit này lên `origin/master` vì trên máy còn commit máy chủ `0169aeb9` chờ lịch 23:05; master trên máy gộp lại bằng một commit ghi chép không đổi tệp nào. Đã mở app.hubsell.vn (tài khoản anh): ngành đã lưu từ trước vẫn còn ở cả Shopee và TikTok (khóa TikTok cũ có tên nhóm phí vẫn nhận), mở ô chọn đứng đúng ngành đang chọn, ngành cấp 1 Shopee theo thứ tự Seller Center, số lãi / hòa vốn trên thẻ không đổi, console không lỗi. Chưa bấm chọn ngành mới trên production (không đổi dữ liệu anh đang lưu).

**Chỗ chưa chắc:** bảng ghép tên Shopee là em ghép bằng mắt. 46 / 60 dòng nằm trong nhóm mà mọi ngành cùng mức phí (ghép nhầm cũng không sai số); 14 dòng còn lại nằm trong nhóm có nhiều mức, tên hai bên cùng nghĩa ("Quần jeans" ← "Quần jean", "Bộ" ← "Sets", "Ví" ← "Bóp/ Ví", "Mũ tắm" ← "Nón tắm", "Dụng cụ đo lường" ← "Measuring Glasses & Spoons"). TikTok chưa có nguồn cây ngành công khai nên chưa đối chiếu tên với Seller Center, mới bỏ cấp nhóm phí.

## 7. Còn mở

1. Voucher Xtra của Shopee Mall và các bậc PLUS của Voucher Extra TikTok (cộng 1,5–4 %) chưa tách riêng. Trong lúc chờ, khách nhập phần chênh vào dòng Phí khác.
2. TikTok chưa thông báo mức 2027. Có thì thêm bản mới.
3. Lát 2 (chọn sản phẩm có sẵn, phí thật của gian) và lát 3 (danh sách đang bán dưới hòa vốn) chờ anh gọi.
4. App điện thoại chưa có nhóm Trợ lý vận hành nên chưa có màn này.
5. Cây ngành TikTok và Lazada chưa đối chiếu với Seller Center (mục 6c). Shopee đổi cây ngành thì chạy lại `xep-theo-cay-san.mjs shopee --soi` và bổ sung bảng ghép tên.
