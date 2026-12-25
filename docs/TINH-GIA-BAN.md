# Tính giá bán — hiện trạng

> Mục con của **Trợ lý vận hành** (anh Trung chốt 25/12/2026). Khảo sát và lý do: [TINH-GIA-BAN-KHONG-LO-KHAO-SAT.md](TINH-GIA-BAN-KHONG-LO-KHAO-SAT.md).
> **Trạng thái 25/12/2026: lát 1 LIVE.** Màn + menu: web `c653d817` 21:05 25/12/2026. Lá quyền `operations.pricing` cho nhân viên (web + máy chủ): `a838276a`, máy chủ chạy bản này từ khoảng 21:10 25/12/2026.

## 1. Khách thấy gì

Trang `/operations-assistant/pricing`, một màn:

- Trên cùng nhập một lần: giá vốn, đóng gói và chi phí khác, mức lãi muốn đạt (% giá bán), ba công tắc thuế khấu trừ 1,5 % · hoa hồng tiếp thị liên kết · quảng cáo.
- Ba thẻ Shopee · TikTok · Lazada. Mỗi thẻ: loại shop (thường / Mall), ngành hàng (ô tìm, không cần gõ dấu), giá bán → lãi hoặc lỗ mỗi đơn, thanh chia tiền, giá hòa vốn, giá để đạt mức lãi và nút dùng giá đó, công tắc từng gói, dòng **Phí khác** (khách tự nhập % cho khoản sàn thu mà bảng phí chưa có, riêng từng sàn), phần "Các khoản còn lại" mở ra xem từng dòng.
- Những gì khách chọn lưu trên trình duyệt (khóa `hubsell.pricing.v1`), mở lại còn nguyên.

Màn không gọi máy chủ, không gọi sàn: bảng phí nằm trong mã, phép tính chạy trong trình duyệt.

## 2. Bản đồ mã

| Phần | Tệp |
|---|---|
| Bảng phí có ngày hiệu lực, nguồn, ngày soát | `frontend/src/lib/pricing/fee-schedule.ts` |
| Phí theo ngành dạng cây (Shopee 1.520, TikTok 2.039, Lazada 2.824 ngành) | `frontend/src/lib/pricing/data/*.json`, đọc bằng `category-fees.ts` |
| Hàm tính: chia tiền một đơn, giá theo mức lãi, khoản có trần | `frontend/src/lib/pricing/price-calc.ts` |
| Giao diện | `frontend/src/components/operations/pricing/` (`pricing-page`, `platform-card`, `category-picker`, `percent-field`, `shared`) |
| Trang, menu, quyền | `app/operations-assistant/pricing/page.tsx`, `app-shell.tsx`, lá quyền `operations.pricing` ở hai tệp `permission-registry.ts` (web + máy chủ) |
| Test (14 ca) | `frontend/src/lib/__tests__/pricing-calc.test.ts`, `pricing-fees.test.ts` |
| Công cụ bóc bảng phí từ PDF | `tools/bang-phi-san/` |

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

Theo `tools/bang-phi-san/README.md`: tải PDF mới → chạy công cụ → thêm một bản có ngày hiệu lực mới vào `fee-schedule.ts` → sửa ca test mức mẫu. Màn tự đổi mức đúng ngày theo giờ Việt Nam.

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

## 7. Còn mở

1. Voucher Xtra của Shopee Mall và các bậc PLUS của Voucher Extra TikTok (cộng 1,5–4 %) chưa tách riêng. Trong lúc chờ, khách nhập phần chênh vào dòng Phí khác.
2. TikTok chưa thông báo mức 2027. Có thì thêm bản mới.
3. Lát 2 (chọn sản phẩm có sẵn, phí thật của gian) và lát 3 (danh sách đang bán dưới hòa vốn) chờ anh gọi.
4. App điện thoại chưa có nhóm Trợ lý vận hành nên chưa có màn này.
