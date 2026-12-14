# Sổ doanh thu hộ kinh doanh (mẫu S1a-HKD) + bộ lọc sàn / gian ở trang Lịch sử & Báo cáo thuế

> 14/12/2026. Anh Trung: "nâng cấp lịch sử và báo cáo thuế. Thêm bộ lọc các sàn, các shop, bộ lọc thời gian và xuất excel, pdf theo bộ lọc. Mục đích của khách là muốn làm thay sổ Sa01 kế toán viết tay … nghiên cứu thật kỹ để làm cho chuẩn với kế toán và thuế yêu cầu".
>
> **Hiện trạng: commit + push tối 14/12/2026 (anh 14/12: "Trước mắt dọn dẹp, commit và push trước. Các phần khác sẽ nghiên cứu sau"); chưa soi trên production. Các điểm ở mục 5 để sau.** Chưa phải ý kiến của cơ quan thuế hay kế toán hành nghề — phần pháp lý dưới đây là em đọc văn bản rồi suy ra cách làm.

## 1. Kết luận ngắn

- "Sa01" khách nói **gần như chắc là mẫu S1a-HKD** — "Sổ doanh thu bán hàng hóa, dịch vụ", Thông tư 152/2025/TT-BTC (suy từ tên gọi, chưa hỏi lại khách).
- Mẫu S1a chỉ có **3 cột**: Ngày tháng (A) · Diễn giải (B) · Số tiền (1), dòng Tổng cộng, chỗ ký. Thông tư cho ghi "theo từng nghiệp vụ phát sinh hoặc theo định kỳ" → Hubsell ghi **mỗi ngày một dòng cho từng gian hàng**.
- Mẫu S1a dành cho hộ **không chịu thuế GTGT, không phải nộp thuế TNCN** (doanh thu năm từ 1 tỷ trở xuống). Hộ trên 1 tỷ nộp thuế theo tỷ lệ % dùng mẫu **S2a-HKD** (có số hiệu chứng từ, chia theo ngành nghề, có dòng thuế) — **chưa làm**, màn hình nhắc khi shop vượt ngưỡng.
- Sổ được lưu điện tử hoặc bản giấy; được sửa biểu mẫu nhưng phải giữ tên sổ, ngày lập sổ, họ tên + chữ ký người đại diện → tờ in của Hubsell giữ đủ.

## 2. Căn cứ pháp lý

Mức chắc: **chắc** = đã đọc nguyên văn bản ký số / Công báo; **vừa** = đọc qua bài báo, bản tóm tắt; **suy luận** = em tự suy.

| Điểm | Căn cứ | Mức chắc |
|---|---|---|
| Văn bản quy định sổ kế toán hộ kinh doanh | Thông tư 152/2025/TT-BTC ngày 31/12/2025, hiệu lực 01/01/2026, thay Thông tư 88/2021. Công báo số 51 ngày 23/01/2026, tr. 77–88 | chắc (em tự đối chiếu ảnh trang 79, 80 với bản chữ) |
| Thông tư 152 chưa bị sửa / thay | Cổng vanban.chinhphu.vn (tới 11/12/2026) + tìm web không thấy văn bản sửa | vừa (không xem được ô "tình trạng hiệu lực" ở hai trang tra cứu thương mại) |
| Bố cục S1a: đầu sổ (Hộ, cá nhân kinh doanh / Địa chỉ / Mã số thuế / Mẫu số / Địa điểm kinh doanh / Kỳ kê khai / Đơn vị tính), 3 cột, Tổng cộng, chữ ký "NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH (Ký, ghi rõ họ tên, đóng dấu (nếu có))" | Điều 4 khoản 1 | chắc |
| Cột B "có thể ghi theo từng nghiệp vụ phát sinh hoặc theo định kỳ" | Điều 4 khoản 2 điểm b | chắc |
| S1a cho hộ "không chịu thuế giá trị gia tăng, không phải nộp thuế thu nhập cá nhân" | Điều 4 khoản 1 | chắc |
| Được lưu sổ "trên phương tiện điện tử hoặc bằng bản giấy"; lưu tối thiểu 05 năm | Điều 3 khoản 1, 2 | chắc |
| Được "sửa đổi lại biểu mẫu", vẫn phải ghi tên sổ; ngày, tháng, năm lập sổ; họ tên và chữ ký | Điều 3 khoản 3 | chắc |
| Ngưỡng không chịu thuế 01 tỷ đồng / năm từ 01/01/2026 | Luật 09/2026/QH16 + Nghị định 141/2026/NĐ-CP (đổi "500 triệu" thành "01 tỷ" trong Nghị định 68/2026) | chắc |
| Doanh thu tính ngưỡng gồm cả phần sàn đã khấu trừ, nộp thay | Nghị định 68/2026 Điều 8 khoản 1 điểm b | chắc |
| Doanh thu không gồm chiết khấu thương mại, giảm giá hàng bán, hàng bán bị trả lại; không trừ phí sàn | Nghị định 68/2026 Điều 5 khoản 1; phát biểu Cục Thuế trên VOV 23/7/2026 | chắc (nghị định) / vừa (bài báo) |
| Thời điểm xác định doanh thu bán hàng = lúc chuyển giao quyền sở hữu cho người mua | Nghị định 68/2026 Điều 5 khoản 3 điểm a | chắc |
| Sàn khấu trừ, nộp thay; Nghị định 252/2026 thay Nghị định 117/2025 từ 01/7/2026 | Nghị định 252/2026 Điều 43–46, Điều 74 | chắc |
| Thông tư 152 không có chữ nào về sàn, không có cột "thuế sàn đã khấu trừ" | đọc toàn văn | chắc |
| Doanh thu sàn vẫn phải có trong S1a; gộp theo ngày là hợp lệ; bảng kê của sàn là chứng từ | không văn bản nào nói thẳng | **suy luận** |
| Lưu sổ 05 năm (Thông tư 152) lệch 10 năm (Luật Kế toán Điều 41) | chưa thấy văn bản giải thích | chưa kiểm |
| Từ kỳ 2027 mốc chọn cách tính thuế nâng 3 tỷ → 10 tỷ | luật Quốc hội thông qua 20/11/2026, mới đọc qua báo | vừa |
| Giảm 30 % thuế TNCN kỳ 2026–2027 (Nghị định 398/2026) | đọc thông cáo chính thức có trích nguyên văn | vừa |

Chưa tìm thấy công văn nào của Cục Thuế hướng dẫn riêng cách ghi sổ doanh thu sàn (theo đơn hay gộp ngày, ngày nào, hàng hoàn sau khi đã ghi sổ).

## 3. Đã làm gì

Trang `/invoicing/history` nay 3 tab: **Kê khai thuế · Sổ doanh thu · Lịch sử hóa đơn**, bộ lọc sàn / gian nằm trên hàng tab và áp cho cả ba.

**Bộ lọc sàn / gian**
- Kê khai thuế, Sổ doanh thu: lọc qua `channelScope` có sẵn.
- Lịch sử hóa đơn (`/api/tax/report`, `/api/tax/invoices/register`): `InvoiceLog` không có cột gian → tra danh sách gian trong phạm vi trước rồi lọc `order.channelId IN (…)` (`invoiceChannelWhere` ở `routes/tax.ts`).
- ⚠️ Đổi hành vi: **nhân viên bị giới hạn gian nay chỉ thấy hóa đơn của gian mình** (trước thấy cả shop); khi đang lọc, tờ hóa đơn không gắn đơn không hiện.
- Số lũy kế năm so ngưỡng 1 tỷ luôn là của **toàn shop**, không theo bộ lọc.

**Bộ lọc thời gian**
- Sổ doanh thu: ô chọn kỳ Tháng / Quý / Năm / Tùy chỉnh (`AccountingPeriodPicker`), tối đa 366 ngày mỗi lần.
- Kê khai thuế giữ Năm / Quý; Lịch sử hóa đơn giữ ô khoảng ngày.

**Sổ doanh thu**
- Backend `GET /api/tax/revenue-book?from&to[&channelName][&channelId]` → `services/tax-revenue-book.ts` → `ledgerRevenueBookDaily` (`order-ledger.ts`): gom sổ cái đơn theo (ngày, gian). Dùng chung `declarationSourceSql` với bảng kê khai nên **tổng sổ của một quý = số kê khai của quý đó**.
- Số tiền ghi sổ = Σ từng đơn max(0, tiền hàng − giảm giá của người bán − hàng trả lại). Không trừ phí sàn, phí vận chuyển, mã giảm giá sàn tài trợ.
- Ngày ghi sổ = ngày sàn báo giao thành công (prod, `TAX_DECLARATION_BY_DELIVERED=1`); local mặc định theo ngày tạo đơn.
- Màn hình: 3 số chính, bảng Ngày · Sàn · Gian · Đơn · Tiền hàng · Giảm giá NB · Hoàn trả · Doanh thu ghi sổ · Sàn đã khấu trừ, sắp xếp theo ngày / doanh thu, 20 / 50 / 100 dòng mỗi trang, dòng tổng của cả kỳ.
- Shop vượt 1 tỷ: hộp vàng nhắc mẫu S1a không dành cho mình, **vẫn xuất được** (cảnh báo, không khóa).

**Xuất theo bộ lọc**
- Nút **Xuất sổ** → hộp điền đầu sổ (tên hộ, địa chỉ, mã số thuế, địa điểm kinh doanh, họ tên người đại diện). Điền sẵn từ cấu hình hóa đơn cấp shop nếu có; trình duyệt nhớ cho lần sau; ô trống thì sổ để chỗ chấm.
- **Tải Excel** (`lib/revenue-book-export.ts`): trang tính `S1a-HKD` đúng 3 cột của mẫu + trang tính `Chi tiet` (sàn, gian, số đơn, tiền hàng, giảm giá, hoàn, số sàn đã khấu trừ, kỳ và phạm vi lọc).
- **In / Lưu PDF**: tờ A4 theo mẫu, in bằng trình duyệt qua khung ẩn (cùng cách Phiếu nhặt hàng), tiêu đề cột lặp mỗi trang, đánh số trang. Không dựng PDF ở backend (bài học 04/11).
- Bảng kê hóa đơn và số liệu kê khai: tên tệp + ghi chú nay ghi phạm vi sàn / gian đang lọc.

## 4. Đã kiểm

- Backend: `tsc` + `npm run build` sạch. `tax-revenue-book-db.test.ts` 5 ca + `tax-ledger-db.test.ts` 4 ca xanh trên DB dev (Σ ngày × gian = bảng kê khai ở cả hai cơ sở cắt kỳ, 4 quý + cả năm + năm trước; lọc một gian; gian của chủ khác không lọt; lũy kế năm không đổi khi lọc).
- Frontend: `tsc` + eslint sạch; `revenue-book-export.test.ts` 4 ca (chữ của mẫu, tổng, chỗ chấm, ký tự HTML trong tên hộ / tên gian).
- Chạy local chế độ như prod (cấu hình `backend-http-thue-ngay-giao`), 2 shop thử × 5 gian tên dài × ~4.800 đơn: sổ quý 4 = kê khai quý 4 ở cả ba mức lọc (cả shop 2.024.135.000 · Shopee 811.182.000 · một gian 408.171.000); quá một năm → 400; thiếu ngày → 400.
- Lọc nhật ký hóa đơn trên một shop dev có 896 tờ / 2 sàn: 349 + 547 = 896, không tờ nào sai sàn.
- Soi màn 1280 / 1440 / 1700 + nền tối: bảng không tràn ngang, tiêu đề bám, tên gian dài xuống dòng đủ chữ.
- Tệp Excel mở lại bằng openpyxl: ô gộp, số có định dạng nghìn, Σ dòng = Tổng cộng. Tờ in ra PDF bằng Edge không giao diện: đúng bố cục mẫu, chân sổ không rớt trang.
- Kế hoạch câu SQL trên DB dev (132.614 dòng sổ): số viết thẳng ≤ 136 trang, kế hoạch chung ≤ 1.140 trang, ≤ 13 ms. WHERE giống hệt câu kê khai đang chạy prod, chỉ khác GROUP BY.

**Chưa kiểm:** production (số thật, kế hoạch câu lệnh trên sổ thật); hộp thoại in thật của Chrome / Firefox / Safari; mở tệp Excel bằng Excel thật; tài khoản nhân viên bị giới hạn gian trên giao diện; điện thoại; khách có đúng là cần S1a không.

## 5. Chờ anh quyết

1. **Hàng trả lại sau khi sổ đã in.** Tiền hoàn đang trừ vào ngày giao của đơn gốc (thiết kế kê khai anh chốt 30/09) → khách hoàn muộn thì số của kỳ đã in giảm, phải xuất lại. Cách khác: ghi một dòng âm vào ngày hoàn. Em chưa đổi vì kéo theo bảng kê khai.
2. **Nhân viên chỉ thấy hóa đơn của gian mình** — giữ hay trả về như cũ.
3. **Mẫu S2a-HKD** cho hộ trên 1 tỷ: cần số hiệu chứng từ từng dòng (mã đơn hoặc số bảng kê sàn), dòng thuế GTGT 1 % và TNCN 0,5 % trên phần vượt 1 tỷ, và ngành nghề. Làm thì phải gán tỷ lệ thuế — trước nay Hubsell cố ý không gán chỉ tiêu tờ khai.
4. Tệp Excel không có kẻ khung / chữ đậm (thư viện xlsx bản miễn phí không ghi định dạng ô). Cần đẹp như tờ in thì phải đổi thư viện.
5. Nên hỏi một kế toán dịch vụ hoặc cơ quan thuế quản lý của một khách: sổ gộp theo ngày, ngày ghi = ngày giao thành công có được chấp nhận khi kiểm tra không.

## 6. Tệp

- Backend: `routes/tax.ts` · `services/tax-revenue-book.ts` (mới) · `services/order-ledger.ts` (`declarationSourceSql`, `revenueBookDailySql`, `ledgerRevenueBookDaily`) · `integrations/__tests__/tax-revenue-book-db.test.ts` (mới).
- Frontend: `app/invoicing/history/page.tsx` · `components/invoicing/revenue-book-card.tsx` (mới) · `components/invoicing/tax-declaration-card.tsx` · `components/shared/channel-filter.tsx` (`useChannelFilterLabel`) · `lib/revenue-book-export.ts` (mới) · `lib/file-name.ts` (mới) · `lib/excel.ts` · `lib/api.ts` · `lib/__tests__/revenue-book-export.test.ts` (mới).
- `.claude/launch.json`: thêm cấu hình `backend-http-thue-ngay-giao` (backend local có `TAX_DECLARATION_BY_DELIVERED=1`).
- Dữ liệu thử ở DB dev: hai tài khoản `so-doanh-thu-a@hubsell.test`, `so-doanh-thu-b@hubsell.test`.
