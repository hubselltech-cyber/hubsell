# Bóc bảng phí theo ngành của ba sàn

Màn **Tính giá bán** (Trợ lý vận hành) đọc phí theo ngành từ ba tệp cây ở `frontend/src/lib/pricing/data/`. Công cụ này sinh các tệp đó từ tệp PDF chính thức của sàn. Hiện trạng tính năng: [`docs/TINH-GIA-BAN.md`](../../docs/TINH-GIA-BAN.md).

## Khi sàn đổi phí

1. Tải tệp PDF mới của sàn về máy (bảng dưới). Trang Shopee và Lazada phải mở bằng trình duyệt, tải bằng máy sẽ ra trang rỗng.
2. Chạy lệnh của sàn đó với `--tu` là ngày bắt đầu áp dụng. Lệnh in số ngành lá; số này lệch nhiều so với lần trước thì mở tệp PDF soát lại trước khi dùng.
3. Thêm một bản mới vào cuối mảng của sàn trong `frontend/src/lib/pricing/fee-schedule.ts` (ngày hiệu lực, ngày soát, nguồn, các mức phí không theo ngành, `loadCategories` trỏ tệp mới). Không sửa bản cũ.
4. Sửa ca "mức mẫu đã soát bằng mắt" trong `frontend/src/lib/__tests__/pricing-fees.test.ts` theo tệp mới rồi chạy test.

```powershell
python -I -X utf8 tools/bang-phi-san/boc-bang-phi.py shopee --thuong <pdf shop thường> --mall <pdf Mall> --tu 2027-01-01
python -I -X utf8 tools/bang-phi-san/boc-bang-phi.py tiktok --bang <pdf tiếng Việt> --tu 2026-07-03
python -I -X utf8 tools/bang-phi-san/boc-bang-phi.py lazada --thuong <pdf NBH thường> --mall <pdf LazMall> --tu 2027-01-01
```

Cần `pdfplumber` (`pip install pdfplumber`). Tệp Lazada hơn 100 trang, chạy khoảng một phút.

## Nơi lấy tệp (soát 25/12/2026)

| Sàn | Trang có đường tải | Tệp |
|---|---|---|
| Shopee | `banhang.shopee.vn/edu/article/29056` | hai tệp "Phí cố định từ 01/01/2027": shop thường 45 trang, Shopee Mall 36 trang |
| TikTok Shop | `seller-vn.tiktok.com/university/essay?knowledge_id=8858869405370113` | bảng hoa hồng theo ngành cấp 3, 21 trang, lấy bản tiếng Việt |
| Lazada | `sellercenter.lazada.vn/helpcenter/s/faq/knowledge?questionId=1000155629` (NBH thường) và `…questionId=1000149707` (LazMall) | 105 trang và 92 trang, có cột mã ngành |

## Điều cần biết

- Đọc theo ô bảng (`extract_tables`). Đọc theo dòng chữ thì tên ngành dài xuống hàng làm lệch cột.
- Tên tệp PDF không nói đúng nội dung: xem tiêu đề trong tệp (`ShopeeMall…` / `Shopee non-Mall…`) rồi mới gán `--thuong` / `--mall`. Lần 25/12/2026 hai tệp Shopee về theo thứ tự ngược.
- Shopee: hai tệp thường và Mall đặt tên một số ngành khác nhau (nhóm phụ tùng xe), nên có ngành chỉ có mức cho một loại shop. Màn chỉ liệt kê ngành có mức cho loại shop đang chọn.
- Trùng đường dẫn mà khác mức: công cụ giữ mức cao và in cảnh báo.
