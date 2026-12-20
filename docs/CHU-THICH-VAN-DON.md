# Chú thích trên vận đơn — hiện trạng

> Tệp này nói **đang chạy cái gì** (cập nhật 20/12/2026). Lịch sử khảo sát, số đo tem thật, từng lượt vẽ thử và
> lời anh chốt nằm ở nhật ký [CHU-THICH-VAN-DON-KHAO-SAT.md](CHU-THICH-VAN-DON-KHAO-SAT.md) (mục 10.x) — đổi hành vi
> thì ghi một mục mới ở nhật ký VÀ sửa tệp này.

## 1. Khách thấy gì

Trang **Thiết lập phiếu in** (`/orders/print-template`). Lối vào: nút trên thanh công cụ của bảng đơn (cạnh "Lưu vận
đơn", chỉ chủ shop) và nút cạnh tiêu đề hộp In. Chỉ chủ shop sửa được; nhân viên chỉ xem.

**App** (10/12 tối, `58e79d3d` + OTA runtime 1.6.1 nhóm `48b82a56` — nhật ký 10.47; chưa thử máy thật): nút **Phiếu in** trên màn Đơn hàng (cạnh Bộ lọc /
Thống kê) + lối vào trong hộp Xử lý đơn và hộp In phiếu mở màn **Thiết lập phiếu in** cùng hai công tắc, năm thẻ mẫu, tờ
xem trước như web. Lệnh in của app dùng chung `POST /api/orders/bulk/labels` với web → tờ in từ app nhận chú thích theo mẫu
đã lưu, kể cả bản app đang phát hành. Mẫu riêng theo gian chỉ tạo trên web.

| Công tắc | Mặc định | Tác dụng |
|---|---|---|
| In ghi chú của đơn lên vận đơn (`orderNotes`) | BẬT cho mọi shop | Lời nhắn người mua + ghi chú của shop in ở đuôi vận đơn, chỉ khi đơn có. Không cần bật công tắc dưới. Hiện chỉ Shopee. |
| In thêm thông tin đóng hàng lên vận đơn (`enabled`) | tắt | Bảng sản phẩm, dấu số món, dấu hỏa tốc, giờ in, dòng nhắn của shop — theo kiểu mẫu đã chọn. |

Kiểu mẫu khách chọn được: **Chuẩn** (`inside`), **Chèn đuôi phiếu** (`tail`), **Rút gọn** (`compact`), **Thêm ô ghi chú**
(`trim1`), **Ô ghi chú lớn** (`trim2`). Một mẫu Mặc định cho cả shop + mẫu riêng gán cho vài gian.

## 2. Đơn nào in được gì

> Bảng dưới theo bản LIVE 10:05 20/12 `9213f984` (máy chủ web `/health` đúng bản 10:05:49; gói JS của app.hubsell.vn có `printCarriers` lúc 10:08:57; worker chưa kiểm) — nhật ký 10.52: thêm khuôn SPX Instant + mẫu có bảng sản phẩm in ở mọi hãng đã có khuôn.

| Sàn · hãng | Chuẩn | Chèn đuôi phiếu | Rút gọn | Thêm ô ghi chú / Ô ghi chú lớn |
|---|---|---|---|---|
| Shopee · SPX Express, SPX Express - Trong Ngày | Ô hàng hóa của sàn GIỮ NGUYÊN; chỉ ghi chú của đơn + dòng nhắn ở chân tem | Mọi chú thích ở đuôi tờ, ô hàng hóa + tiền thu giữ nguyên | Tem sắp lại, phần còn lại cho sản phẩm | Bảng sản phẩm trong ô hàng hóa + ô ghi chú riêng (giữ tiền thu) |
| Shopee · SPX Instant, SPX Instant - Hỏa Tốc - Ưu Tiên (HỎA TỐC, 20/12) | Ô hàng hóa giữ nguyên; ghi chú + dòng nhắn ở chân tem = góc dưới-trái (dưới số tiền thu, cạnh ô chữ ký) | Như Chuẩn | Bảng trong ô hàng hóa, ghi chú + dòng nhắn ở chân tem | Bảng trong ô hàng hóa + ô ghi chú riêng (giữ tiền thu; bỏ khối lượng, ô chữ ký, dòng chỉ dẫn; "Ô ghi chú lớn" bỏ thêm ba dòng lưu ý của sàn) |
| Shopee · Điểm nhận hàng (17/12) | Như SPX: ô hàng hóa giữ nguyên, ghi chú + dòng nhắn ở chân tem | Như Chuẩn | Bảng trong ô hàng hóa, ghi chú + dòng nhắn ở chân tem | Như Rút gọn (chưa có ô ghi chú riêng) |
| Shopee · Giao Hàng Nhanh, GHN - Hàng Cồng Kềnh, Viettel Post | In nguyên phiếu sàn (tem không có chỗ ở đuôi) | Như Chuẩn | Bảng + ghi chú + dòng nhắn trong ô hàng hóa | Như Rút gọn (chưa có ô ghi chú riêng) |
| Shopee · hãng khác (J&T Express, Green SM, VTP - Hàng Cồng Kềnh, VNPost Nhanh, Viettel Smartbox, SPX - Hàng Cồng Kềnh, AhaMove, Nhanh…) | In nguyên phiếu sàn (chưa có khuôn) | Như Chuẩn | Như Chuẩn | Như Chuẩn |
| TikTok · J&T Express | Bảng, dấu, ghi chú, dòng nhắn trong phần phiếu đóng gói | Như Chuẩn | Như Chuẩn | Có, ô ghi chú lấy từ dải đáy tem |
| TikTok · hãng khác | Như trên (khuôn chung) | Như Chuẩn | Như Chuẩn | Như Chuẩn |
| Lazada | In nguyên phiếu sàn (tem là ảnh, chưa có khuôn) | — | — | — |

- **Luật 20/12 (nhật ký 10.52):** shop chọn mẫu CÓ BẢNG SẢN PHẨM (Rút gọn, Thêm ô ghi chú, Ô ghi chú lớn) thì hãng nào đã có
  khuôn cũng in bảng — tem chưa đo chỗ riêng cho mẫu đó thì bảng vào ô hàng hóa `zone` của khuôn, ghi chú + dòng nhắn ở chân
  tem (nếu khuôn có) hoặc cùng ô hàng hóa. Mẫu Chuẩn và Chèn đuôi phiếu vẫn GIỮ NGUYÊN ô hàng hóa của sàn (anh chốt 10/12).
  Một hàm quyết: `writesGoodsBox` ở `molds/resolve.ts`. Màn nói rõ hãng theo mẫu đang chọn (`platforms[].printCarriers`).
- Phủ theo đơn Shopee 5 ngày tới 20/12 (đơn đã có hãng): mẫu có bảng ≈ 98,3 %; mẫu Chuẩn (hãng có chân tem) ≈ 87 %.

- Chân tem SPX cao 24,6 pt: một ghi chú ngắn + dòng nhắn ngắn in chung; không cùng vừa ở cỡ chữ từ 7 pt thì đơn đó bỏ
  dòng nhắn; ghi chú dài cắt "…".
- **Ô tích "SKU sản phẩm" (18/12, nhật ký 10.51 — LIVE 14:00 18/12 `0df6aa65`, app đã OTA 1.6.2 + 1.6.1):** bảng có bốn phần ẩn / hiện được, in theo thứ tự TÊN → SKU SẢN
  PHẨM → PHÂN LOẠI → SKU PHÂN LOẠI. SKU sản phẩm chỉ Shopee có (shop phải điền trên sàn), mặc định tắt; dòng không có thì in SKU phân loại.
- **Bảng sản phẩm (17/12, nhật ký 10.48):** thứ tự cố định TÊN → PHÂN LOẠI → SKU (đậm), số lượng ở cuối dòng SKU.
  Dài thì tự xuống dòng. SKU + phân loại KHÔNG BAO GIỜ bị cắt "…"; thiếu chỗ thì tên nhường trước (rút bớt dòng, dòng có SKU thì
  bỏ được hẳn tên), rồi co chữ 11 → 5,5 pt, chia hai cột.
- Vẫn không vừa khung → in thêm tờ kèm ngay sau vận đơn (nhiều hơn trước một chút ở đơn từ ~10 món có mã dài, vì không cắt mã nữa).
- **Lấy lại ghi chú ngay trước khi in (17/12, nhật ký 10.49):** Shopee + TikTok, 1 lệnh đọc / 50 đơn mỗi gian, chỉ
  hỏi đơn mà có ghi chú thì in được; sàn lỗi hoặc quá 6 giây thì in theo ghi chú đang lưu. In lại từ kho vận đơn thì không hỏi.
- In nhiều đơn Shopee một lượt: đơn sẽ được chèn thì tải tem riêng (1 lệnh / đơn), đơn còn lại đi tệp gộp của sàn.
- Tờ in lại từ kho vận đơn đã in áp mẫu đang bật, giống tờ in lần đầu (không có dấu "IN LẠI").

## 3. Công tắc tắt gấp (sửa `backend/src/config/label-molds.ts` rồi push; riêng dòng cuối là biến môi trường)

| Muốn | Sửa |
|---|---|
| Cả sàn về in nguyên phiếu sàn | `PLATFORM_ANNOTATE.<SÀN> = false` |
| Tắt mẫu chỉ-in-ghi-chú của Shopee | bỏ `SHOPEE` khỏi `NOTES_ONLY_PLATFORMS` |
| Shopee mẫu Chuẩn in lại bảng vào ô hàng hóa | bỏ `SHOPEE` khỏi `TAIL_ONLY_INSIDE` |
| Tắt một khuôn / một kiểu trên khuôn | `trial: true` / thêm kiểu vào `trialLayouts` |
| Thôi xin ghi chú người bán của Shopee | `SHOPEE_ORDER_NOTE_FIELD=0` (web + worker, không cần deploy) |

## 4. Mã nằm ở đâu

```
backend/src/config/label-molds.ts        SỔ KHUÔN TEM: số đo từng sàn · hãng + ba công tắc theo sàn
backend/src/services/label-print/
  index.ts            một cửa cho route in cả lượt + in lại từ kho
  collect.ts          lấy vận đơn từ sàn (tệp gộp / tải riêng)
  refresh-notes.ts    hỏi lại ghi chú trên sàn ngay trước khi in
  item-sku.ts         tra SKU cấp sản phẩm từ danh mục sàn (chỉ khi mẫu bật ô "SKU sản phẩm")
  annotate.ts         chia đường cho từng đơn: bộ khối · bộ chèn cũ · in nguyên
  render.ts           vẽ chú thích của MỘT đơn vào tệp ghép
  preview.ts          tờ xem trước (cùng luật với render)
  samples.ts          bộ đơn mẫu cho xem trước + test
  order-facts.ts      dữ kiện của một đơn cho các khối
  template-store.ts   mọi truy vấn mẫu (bảng LabelPrintTemplate)
  template/           schema · luật nội dung · chọn mẫu của gian · đổi mẫu cũ ↔ mới
  blocks/             mỗi khối một tệp (bảng, dấu, ghi chú, giờ in, dòng nhắn)
  layout/             dàn trang THUẦN (không pdf-lib, không database); `rows.ts` = xếp dòng hàng, dùng chung với bộ chèn cũ
  molds/resolve.ts    chọn khuôn + chỗ in theo kiểu mẫu
  molds/measure.ts    CHỈ script đo + test dùng (pdf.js, tốn bộ nhớ)
  surfaces/           vẽ lên trang PDF: khung trên tem, tờ kèm
  paint-pdf.ts        phông + lệnh vẽ pdf-lib
backend/src/services/label-overlay/      BỘ CHÈN CŨ (19/11) — xem mục 5
backend/src/routes/label-template.ts     API: ba đường cũ của app + `/v2/*` của web
backend/scripts/label-shape-probe.ts     đo + vẽ thử trên tem thật (chỉ đọc, chạy ở Render Shell)
backend/scripts/label-print-samples.ts   dựng tệp soi bằng mắt trên máy (không gọi sàn)
frontend/src/app/orders/print-template/            trang (chỉ gọi component)
frontend/src/components/orders/print-template/     màn chỉnh, khung xem trước, hình tem mô phỏng
frontend/src/lib/print-template.ts                 phần thuần + test
hubsell-mobile/src/screens/LabelTemplateScreen.tsx màn app (theo kịp web 10/12, đã OTA `48b82a56`)
hubsell-mobile/src/components/LabelArt.tsx         hình tem mô phỏng của app (bản react-native-svg của label-art)
hubsell-mobile/src/components/LabelPreview.tsx     tờ xem trước của app
hubsell-mobile/src/lib/label-template.ts           phần thuần của app + test
```

## 5. Còn giữ có chủ đích

- **Bộ chèn cũ `label-overlay`** (chỉ TikTok, bảng gọn + một dòng nhắn): app bản chưa nhận OTA `48b82a56` (và máy còn 1.6.0 trở xuống) vẫn dùng ba đường
  API cũ, và shop chưa lưu mẫu mới lần nào vẫn in theo mẫu cũ. Chỉ gỡ được sau khi màn app mới lên OTA và không còn
  shop nào in bằng mẫu cũ (cần đếm trên production trước).
- **`molds/measure.ts`, `planFooter`, ba khuôn Shopee không chân tem**: xem nhật ký 10.45.

## 6. Thêm khuôn cho một hãng / một kiểu mới — trình tự bắt buộc

1. Đo tem thật bằng `label-shape-probe.ts` (chỉ đọc, không lưu tệp tem, không in tên / địa chỉ người mua). Hãng mà đơn
   rời "Đã xử lý" quá nhanh (hỏa tốc) hoặc muốn khỏi gọi sàn: thêm `PROBE_SAVED=1` — đọc tem ĐÃ IN từ kho lưu vận đơn
   (chỉ gian bật Lưu vận đơn mới có tệp); `PROBE_DUMP=1` in cả nét kẻ dọc + ô có viền.
2. Thêm MỘT dòng ở `LABEL_MOLDS` với `trial: true` (kiểu mới trên khuôn có sẵn: ghi vào `trialLayouts`) → push.
3. Vẽ thử trên tem thật (`PROBE_RENDER=1`): khung đúng tọa độ, không cắt chữ / mã vạch / QR / nét kẻ.
4. Anh đồng ý → gỡ cờ → push. Ghi một mục ở nhật ký và sửa bảng mục 2.

## 7. Chưa làm / chờ anh

- In thử ra giấy các mẫu đang bật (kể cả Chèn đuôi phiếu / Rút gọn bật 10/12 — nhật ký 10.46); tem thật theo luật Shopee
  mẫu Chuẩn chỉ chèn chân tem (10.43) chưa vẽ thử.
- Ghi chú người bán Shopee gõ sau khi đơn về: lúc in đã lấy lại (10.49), nhưng BẢNG ĐƠN vẫn chưa thấy cho tới khi đơn đổi trạng thái / được in.
- SPX Instant (hỏa tốc): ĐÃ CÓ KHUÔN, LIVE 20/12 `9213f984` (nhật ký 10.52). Kết luận 17/12 "đuôi tem không còn chỗ"
  chỉ đúng với một dải ngang trọn bề rộng; góc dưới-trái (135 × 43 pt) trống ở cả 12 tem / 4 gian → làm chân tem.
  Chưa có Chèn đuôi phiếu / Rút gọn riêng cho tem này.
- Shop có đặt dòng nhắn → mọi đơn SPX tải tem riêng khi in gộp; chưa đo tệp gộp Shopee để khỏi tải riêng (10.42).
- App: đã theo kịp web và đã OTA cho máy 1.6.1 (10.47); chưa thử máy thật, chưa soi cỡ chữ lớn 1,2×.
- Hãng Shopee còn lại (≈ 1,7 % đơn: J&T Express 87 đơn / 1 gian, Green SM 28, VTP - Hàng Cồng Kềnh 22, VNPost Nhanh 19, Viettel
  Smartbox 11, Nhanh 8, SPX - Hàng Cồng Kềnh 7, AhaMove 6 trong 5 ngày): chưa có khuôn — 20/12 không hãng nào đủ 3 tem / 2
  gian để đo (đã có số đo lẻ: VNPost 2 tem, Smartbox 2 tem, AhaMove 1 tem, chưa dựng khuôn). Hãng TikTok ngoài J&T (mẫu
  khuyết), Lazada: chưa có khuôn.
- Giao Hàng Nhanh / GHN Cồng Kềnh / Viettel Post / Điểm nhận hàng chưa có Ô GHI CHÚ RIÊNG (ghi chú in cùng ô hàng hóa hoặc ở
  chân tem). Tem Điểm nhận hàng: đơn từ ~15 dòng hàng, dòng thấp nhất của sàn ló ~3 pt dưới khung bảng (chính tem sàn đã
  in dòng đó đè lên dòng lưu ý) — 1 / 9 tem thật, chưa xử lý.
- **Ô tích "SKU sản phẩm" (18/12, nhật ký 10.50–10.51):** LIVE 14:00 18/12 `0df6aa65`; app đã OTA 1.6.2 (`2eae6237`) + 1.6.1 (`88255734`) 18/12, máy 1.6.0 trở về trước chưa có. Chưa vẽ trên tem
  thật, chưa soi màn app. Lên production thì báo khách: gian Shopee thứ hai phải điền ô "SKU sản phẩm" trên sàn, TikTok vẫn in SKU phân loại.
