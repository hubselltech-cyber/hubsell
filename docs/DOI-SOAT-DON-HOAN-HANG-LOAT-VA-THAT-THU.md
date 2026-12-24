# Đối soát đơn hoàn — ô tích thao tác hàng loạt + dòng "Thất thu hàng mất/hỏng"

> 13/11/2026. Anh Trung: "thêm nút tích ở đầu để thực hiện các tác vụ như Nhập kho, Báo hỏng, Nhận hàng… hàng loạt nhanh hơn" + "khảo sát kỹ để thiết kế chuẩn chuyên nghiệp, các đơn hỏng phải được tính vào chi phí".
>
> **Trạng thái: ĐÃ LÀM cả hai lát (mục 9 + 10).** Luật cuối anh chốt ở mục 5.7; các mục 5.1–5.6 là quá trình đi tới luật đó, giữ để biết vì sao KHÔNG làm đền bù tự động, G4, trừ lại tồn.
>
> Việc để lại: (a) thêm bậc / lát "Thất thu" vào hai biểu đồ của app mobile — **nhắc anh khi nâng cấp app bản sau**; (b) ba route xử lý lẻ của kho vẫn tự ghi "Đã hủy" (G4, mục 3); (c) tiền đền bù chưa tự vào báo cáo.

## 1. Tóm tắt

1. Ô tích: làm được ngay bằng khung có sẵn (`DataTable` có cột ô tích, `BulkBar` thanh nổi đáy màn — trang Đơn hàng đang dùng). Anh chốt: **tích theo từng trang, tích bao nhiêu tác động bấy nhiêu đơn** (tối đa 100 đơn/trang), không có "chọn tất cả đơn khớp bộ lọc".
2. Hàng hỏng **hiện chưa vào Lợi nhuận ròng một cách chắc chắn**. Có 4 lỗ hổng (mục 3), đều đã kiểm bằng số prod. Lỗ lớn nhất không nằm ở đơn hỏng mà ở chỗ kho bấm Nhận hàng / Nhập kho là đơn bị đổi sang "Đã hủy".
3. Đề xuất: một dòng chi phí riêng **"Thất thu hàng mất/hỏng"** (hỏng / mất / tráo), tính ngay lúc kho báo hỏng; tiền đền bù tự vào **Thu khác**; thôi đổi đơn sang "Đã hủy" khi kho xử lý hoàn.

## 2. Hiện trạng trong mã

### 2.1 Vòng đời đơn hoàn (`Order.returnStatus`)

| Trạng thái | Nghĩa | Ai đổi | Tồn kho |
|---|---|---|---|
| AWAITING | Chờ hàng về | sàn báo hoàn / sàn hủy sau khi đã giao cho ship | không đổi |
| RECEIVED | Đã nhận · chờ nhập kho | kho quét hoặc bấm Nhận hàng — `POST /api/warehouse/returns/:id/receive` | không đổi |
| RECEIVED_INTACT | Đã nhập kho | `POST /api/orders/:id/return` (INTACT) hoặc `POST /api/orders/returns/bulk-inbound` | cộng lại, chặn trùng bằng `stockRestoredAt` |
| DAMAGED | Hàng hỏng · chờ khiếu nại | `POST /api/orders/:id/return` (DAMAGED) | không cộng |
| CLAIM_SETTLED | Đã được đền bù (nhập số tiền) | `POST /api/warehouse/returns/:id/claim` | không đổi |
| WRITTEN_OFF | Hao hụt / xóa sổ | cùng route trên, nhánh "không được đền" | không đổi |

Thao tác hàng loạt duy nhất đang có: nút "Nhập kho tất cả đơn đã nhận" (không chọn được đơn nào, gom mọi đơn RECEIVED).

### 2.2 Đơn hỏng đi vào báo cáo thế nào

- `lib/pnl-formula.ts` `returnGoodsRecovered`: DAMAGED / WRITTEN_OFF → **không thu hồi giá vốn** (đúng). CLAIM_SETTLED → coi như **thu hồi đủ giá vốn**, không nhìn số tiền đền.
- `Order.compensationAmount` chỉ được đọc ở trang Đối soát đơn hoàn. Không báo cáo tài chính nào dùng. Muốn có trong Thu khác khách phải tự nhập tay.
- `lib/finance-definitions.ts`: "đơn đang hoàn" = AWAITING / RECEIVED / **DAMAGED**; "đơn tính doanh thu" = không hủy và không đang hoàn. Tổng quan + Báo cáo dòng tiền chỉ cộng đơn tính doanh thu (cả doanh thu lẫn giá vốn).
- Ba route xử lý hoàn của kho (`receive`, `return`, `bulk-inbound`) đều ghi `shippingStatus = CANCELLED` ("đơn hoàn về coi như kết thúc vòng đời giao hàng"). Lượt đồng bộ sau của sàn thấy khác thì ghi lại DELIVERED (`planShopeeOrderUpdate`…). Tức một đơn hoàn sau khi kho xử lý là "Đã hủy" hay "Đã giao" tùy sàn có đụng lại đơn đó hay không.

## 3. Bốn lỗ hổng — số prod 13/11/2026 (SQL chỉ đọc, Supabase)

| # | Lỗ hổng | Số prod |
|---|---|---|
| G1 | Đơn **hỏng đang chờ khiếu nại** bị loại khỏi Tổng quan / Dòng tiền (nằm trong nhóm "đang hoàn"). Shop không bấm chốt khiếu nại thì giá vốn hàng hỏng treo mãi. | 45 đơn, giá vốn 6,13 triệu (42 đơn tài khoản nội bộ, **3 đơn / 3 shop khách, 323.000 đ**) |
| G2 | Đơn **sàn hủy do giao thất bại**, kiện về bị hỏng: đơn hủy không bao giờ là đơn tính doanh thu → giá vốn hàng hỏng không bao giờ vào Lợi nhuận ròng, kể cả sau khi chốt khiếu nại. | 1 đơn hỏng + 1 đơn đã đền |
| G3 | Đơn **thắng khiếu nại**: coi như thu hồi đủ vốn, tiền đền không vào báo cáo. | 14 đơn (13 nội bộ). Ca khách: vốn 115.000 đ, được đền 278.600 đ → báo cáo ghi lỗ 1.620 đ, thật ra lãi |
| G4 | Kho xử lý hoàn → đơn thành **"Đã hủy"** → rơi khỏi doanh thu; số dương sàn trả bị kẹp về 0. | 129 đơn khách đã nhận hàng rồi mới trả, đang nằm "Đã hủy" vì kho xử lý (60 Đã nhận, 68 Đã nhập kho, 1 Hàng hỏng). Trong đó 20 đơn sàn vẫn trả tiền về, tổng 2.504.874 đ, nhưng sổ kẹp doanh thu về 0 |

Ghi thêm:
- Chưa có ca "tồn đã cộng lúc sàn hủy, sau đó kho báo hỏng" (0 đơn). Nhưng có 2.490 đơn Chờ hàng về + 228 đơn Đã nhận thuộc loại này — khi có ô tích Báo hỏng thì ca này sẽ xuất hiện (mục 5.4).
- Đơn hỏng đã chốt "không được đền" mà sàn vẫn ghi Đã giao thì giá vốn **đã** vào Dòng tiền, nhưng nằm lẫn trong dòng Giá vốn — shop không thấy mình mất bao nhiêu vì hàng hỏng.

### Quy mô cho thao tác hàng loạt

- Chờ hàng về: **15.358 đơn / 129 shop**. 54 shop trên 20 đơn, 22 shop trên 100, 7 shop trên 500, nhiều nhất 3.206.
- Theo tuổi đơn: ≤ 14 ngày 4.285 · 15–30 ngày 6.806 · 31–60 ngày 3.962 · > 60 ngày 305.
- Đã nhận chờ nhập kho: 563 đơn / 20 shop, nhiều nhất 162.
- Hỏng / đền / xóa sổ ở shop khách: 4 đơn. Luồng báo hỏng gần như chưa ai dùng — sửa cách tính lúc này không làm số của khách nhảy đáng kể.

## 4. Thiết kế ô tích

### 4.1 Cách chọn (anh chốt 13/11)

- Cột ô tích ở đầu mỗi dòng + ô tích ở tiêu đề = chọn cả trang đang xem.
- **Tích bao nhiêu tác động bấy nhiêu.** Trang 100 dòng thì tối đa 100 đơn một lượt; khách 200 đơn làm hai lượt. Không có "chọn tất cả N đơn khớp bộ lọc".
- Đổi trang, đổi tab, đổi bộ lọc, đổi từ khóa → bỏ chọn (cùng luật trang Đơn hàng: chỉ đơn đang thấy trên màn mới bị tác động).

### 4.2 Thanh thao tác (nổi ở đáy màn khi có đơn được tích)

"Đã chọn N đơn" + các nút, mỗi nút ghi sẵn **số đơn nó xử lý được** và tự khóa khi bằng 0:

| Nút | Áp cho đơn đang | Kết quả | Hỏi lại? |
|---|---|---|---|
| Nhận hàng (n) | Chờ hàng về | Đã nhận · chờ nhập kho | không |
| Nhập kho (n) | Đã nhận, Chờ hàng về | Đã nhập kho, cộng tồn | không (cùng mức với nút "Nhập kho tất cả" đang có) |
| Báo hỏng / mất (n) | Chờ hàng về, Đã nhận | Hàng hỏng · chờ khiếu nại | **có** — hộp chọn lý do, ghi rõ số đơn, số sản phẩm, tổng giá vốn sẽ ghi vào Thất thu |
| Không được đền (n) | Hàng hỏng | Hao hụt / xóa sổ | có |

- "Đã được đền bù" giữ theo từng đơn (mỗi đơn một số tiền).
- Đơn được tích mà không hợp nút đang bấm thì bỏ qua; xong việc báo "đã xử lý X · bỏ qua Y · lỗi Z (kèm mã đơn)".
- Nút "Nhập kho tất cả đơn đã nhận" hiện có: giữ.

### 4.3 Lý do báo hỏng (danh sách, kèm ô ghi chú tự do)

Hỏng / vỡ · Thiếu hàng · Bị tráo hàng · Đã qua sử dụng, không bán lại được · Mất, kiện không về.
Lưu thành cột riêng trên đơn (hiện chỉ có ô ghi chú tự do nên không thống kê được). Sapo dùng 4 lý do gần giống: Thiếu hàng, thất lạc · Hư hỏng · Tráo hàng · Không xác định. Chưa hỏi khách.

### 4.4 Mặt sau

- Đổi trạng thái thuần (Nhận hàng, Không được đền): một câu cập nhật theo danh sách id có điều kiện trạng thái hiện tại — không vòng lặp từng đơn.
- Nhập kho, Báo hỏng (có đụng tồn): mỗi đơn một giao dịch như `bulk-inbound` hiện nay, tối đa 100 đơn một lần gọi. Cộng tồn vẫn chỉ đi qua `/api/orders/*` (nơi duy nhất có chốt `stockRestoredAt`).
- Bảng chuyển sang `DataTable` dùng chung (có sẵn cột ô tích ghim trái, menu Cột) — cùng khung trang Đơn hàng.
- Mobile: chưa đụng ở đợt này.

## 5. Thiết kế tài chính — hàng hỏng vào chi phí

### 5.1 Luật đề xuất

1. **Tính ngay lúc kho báo hỏng**, không đợi kết quả khiếu nại: hàng đã mất là mất; tiền đền là khoản thu riêng, có thì ghi sau. → "Hàng hỏng · chờ khiếu nại" ra khỏi nhóm "đang hoàn".
2. Một dòng chi phí riêng **"Thất thu hàng mất/hỏng"** ở Báo cáo dòng tiền, Tổng quan, cầu nối của Lãi/Lỗ, mobile = Σ giá vốn chưa thu hồi của đơn Hàng hỏng / Hao hụt / Đã được đền bù. Tách khỏi dòng Giá vốn để không cộng hai lần. Cộng cả đơn sàn đã hủy (G2).
3. **Tiền đền bù** tự vào Thu khác (dòng "Đền bù hàng hoàn"); đơn đã được đền vẫn ghi mất giá vốn. Kết quả ròng của đơn = tiền đền − giá vốn. Thông tư 200 / 133 cho phép cả hai cách: trừ thẳng tiền đền vào khoản mất, hoặc ghi thu nhập khác (mục 8.2); em chọn tách dòng vì có ca tiền đền lớn hơn giá vốn.
4. Kỳ ghi nhận: em đề xuất **theo ngày tạo đơn**, cùng cách Hubsell đang ghi tiền hoàn và mọi số khác của sổ cái (cầu nối Lãi/Lỗ ↔ Dòng tiền vẫn khớp từng đồng). Chuẩn kế toán thì ghi vào **kỳ phát hiện hỏng** (mục 8.2) — đây là chỗ đề xuất của em lệch chuẩn, anh chốt ở mục 7 câu 5. Hệ quả của cách theo ngày tạo đơn: báo hỏng muộn làm số tháng trước đổi, giống đơn hoàn hiện nay.

### 5.2 Thôi đổi đơn sang "Đã hủy" khi kho xử lý hoàn (G4)

Ba route của kho không ghi `shippingStatus` nữa; trạng thái giao hàng chỉ do sàn quyết định. Đơn sàn đã hủy vẫn là Đã hủy; đơn khách nhận rồi trả vẫn là Đã giao + cờ hoàn. Cần sửa lại 129 đơn cũ đang bị đổi oan (đọc lại trạng thái từ sàn hoặc suy từ mốc đã giao).

### 5.3 Ảnh hưởng tới sổ cái

- Không tăng phiên bản công thức (tăng là tính lại cả ~740.000 dòng, hơn 1 giờ, Supabase đang sát hạn mức). Chỉ đánh dấu tính lại đúng nhóm đơn bị đổi luật: khoảng 60 đơn hỏng / đền / xóa sổ + 129 đơn ở mục 5.2.
- Thêm một cột tiền đền bù vào sổ.
- Trước khi đẩy: đo trước / sau từng chiến dịch quảng cáo (hòa vốn đọc sổ) theo luật đổi tài chính.

### 5.4 Tồn kho khi báo hỏng đơn đã cộng tồn lúc sàn hủy

Đơn giao thất bại: tồn đã được cộng lại ngay lúc sàn hủy. Kiện về mà hỏng thì hiện không rút lại → sổ có hàng mà kho không có. Việc này đã nằm trong lát 2 của Quản lý kho bản chuẩn quốc tế (docs `QUAN-LY-KHO-CHUAN-QUOC-TE.md`, chưa làm). Với ô tích Báo hỏng, ca này sẽ có thật, nên đợt này cần ít nhất: báo hỏng đơn đã cộng tồn → trừ lại đúng số đã cộng, ghi Nhật ký kho lý do "Hàng hoàn hỏng / mất".

### 5.5 Anh chốt 13/11 (lượt 2)

**Tên dòng: "Thất thu", không dùng "Hao hụt".** Trang Lãi/Lỗ thực hiện đã có thẻ **"Thất thu do đơn hoàn"** (3 khoản: giá vốn chưa thu hồi · tiền sàn giữ lại · hoàn tiền khách giữ hàng — `computeReturnLoss`). Để không có hai con số khác nhau cùng mang một tên, em đặt dòng mới là **"Thất thu hàng mất/hỏng"** và cho nó thành một phần nhìn thấy được của "Thất thu do đơn hoàn" (tách khoản "giá vốn chưa thu hồi" thành: khách giữ hàng · hàng hỏng / mất). Cùng một số, cùng một tên ở Lãi/Lỗ, Dòng tiền, Tổng quan. Nhãn trạng thái "Hao hụt / xóa sổ" và tab "Hao hụt/Khiếu nại" của trang Đối soát: chưa đổi, chờ anh nói.

**Nguyên tắc về đơn hủy (anh nêu):** hủy hay không là theo API đơn của sàn; việc của Hubsell chỉ là đối soát xem đã nhận lại kiện chưa. Hủy luôn (chưa giao cho ship) thì không vào đối soát; đang giao mà hủy thì là đơn hoàn, phải vào đối soát.
- Mã hiện tại đã đúng hai ý này từ 29/10 (`integrations/cancelled-after-ship.ts`): chỉ đơn Đang giao / Đã giao bị sàn hủy mới vào "Chờ hàng về". Prod 13/11: 2.490 đơn Chờ hàng về + 228 Đã nhận + 45 Đã nhập kho thuộc loại này.
- Chỗ **trái** nguyên tắc là G4: ba route của kho tự ghi "Đã hủy" lên đơn mà sàn KHÔNG hủy (khách nhận rồi mới trả, sàn vẫn ghi Đã giao). Mục 5.2 chính là đưa mã về đúng nguyên tắc này.
- Câu còn mở: đơn đang giao mà hủy hiện nằm trục "Đã hủy" của tài chính nên tiền sàn trừ trên đơn (cước chiều đi / chiều về) không vào "Thất thu do đơn hoàn" và không vào Lợi nhuận ròng. Riêng nhóm đang mở trên prod: 2.490 đơn Chờ hàng về −40,8 triệu; 228 đơn Đã nhận −7,1 triệu; 45 đơn Đã nhập kho −1,1 triệu (toàn hệ thống, mọi shop). Nếu "tính là đơn hoàn" cả về tiền thì khoản này vào Thất thu; nếu chỉ để đối soát kiện thì giữ như hiện nay (anh chốt 30/09: đơn hủy doanh thu 0).

### 5.6 Anh chốt 13/11 (lượt 3) — bản rút gọn

Anh: "Hàng hoàn về mà nguyên vẹn thì trừ theo API trong Lãi/Lỗ thực hiện. Hàng về rồi mình báo hỏng thì thêm một cột **Thất thu hàng mất/hỏng** vào chi phí. Anh có thấy lỗ hổng nào đâu."

Em rà lại theo luật này:
- G1 và G2 không phải việc riêng: chúng chỉ mô tả vì sao hôm nay đơn hỏng chưa vào chi phí. Dòng mới lấp cả hai, miễn là nó (a) cộng **mọi đơn kho đã báo hỏng**, kể cả đơn sàn đã hủy và đơn chưa chốt khiếu nại, không lọc theo "đơn tính doanh thu"; (b) **tách khỏi dòng Giá vốn** với đơn hỏng mà giá vốn đang nằm sẵn trong đó, để không cộng hai lần.
- Đã chốt theo câu của anh: tính **lúc báo hỏng**; là **một dòng trong Chi phí**; tên **"Thất thu hàng mất/hỏng"**.
- Tiền sàn trừ trên đơn đang giao mà hủy: giữ như hiện nay (đã có ở Lãi/Lỗ thực hiện theo API, không đưa thêm vào Dòng tiền) — em hiểu vậy từ câu của anh, mục 7 câu 6 đóng.
- Còn lại ngoài dòng mới: tiền đền bù (G3) và lỗi kho tự ghi "Đã hủy" (G4). G4 làm sai đúng vế "nguyên vẹn thì trừ theo API": đơn khách trả một phần, sàn vẫn trả tiền cho phần khách giữ; kho quét nhận xong đơn thành "Đã hủy" → Lãi/Lỗ ghi doanh thu 0 (20 đơn, 2.504.874 đ).

### 5.7 Anh chốt 13/11 (lượt 4) — luật cuối

Anh: "Chỉ cần kho quét hàng hoàn và báo là hỏng thì tính là thất thu và trừ đi giá vốn của hàng đó là được."

- Một luật duy nhất: đơn kho đã **báo hỏng** → giá vốn phần hàng đó = **Thất thu hàng mất/hỏng**, trừ vào lợi nhuận.
- Không đổi công thức sổ: đơn đã được đền bù giữ cách hiện nay (coi như không mất vốn); tiền đền bù không tự vào báo cáo; lỗi kho tự ghi "Đã hủy" (G4) **không làm trong đợt này** — chỉ ghi lại ở mục 3.
- Trừ lại tồn khi báo hỏng đơn đã cộng tồn lúc sàn hủy: để lát 2 của kho chuẩn quốc tế.
- Cách tính trên sổ (không cần tính lại sổ): Σ trên đơn có trạng thái Hàng hỏng hoặc Hao hụt / xóa sổ của `returnLossCost`, riêng đơn sàn đã hủy (không có loại hoàn) lấy `costSnapshot`. Phần đã nằm sẵn trong dòng Giá vốn thì tách ra để không cộng hai lần.

## 6. Các lát

| Lát | Nội dung | Đụng tài chính |
|---|---|---|
| 1 | Ô tích + thanh thao tác + 4 nút + lý do báo hỏng + trừ lại tồn (5.4) | không |
| 2 | Dòng "Thất thu hàng mất/hỏng" + đền bù vào Thu khác + đơn hỏng ra khỏi "đang hoàn" (5.1) | có |
| 3 | Thôi đổi sang "Đã hủy" + sửa 129 đơn cũ (5.2) | có |

Lát 1 làm độc lập được. Lát 2 và 3 nên đi cùng nhau vì cùng đụng nhóm đơn hoàn trong sổ.

## 7. Chờ anh chốt

1. Hàng hỏng tính vào chi phí **ngay lúc báo hỏng** (em đề xuất) hay đợi chốt khiếu nại?
2. Dòng riêng "Thất thu hàng mất/hỏng" + tiền đền bù tự vào Thu khác (em đề xuất) hay gộp trong Giá vốn?
3. Thôi đổi đơn sang "Đã hủy" khi kho xử lý hoàn — đổi số doanh thu của 129 đơn cũ.
4. Báo hỏng thì trừ lại tồn đã cộng lúc sàn hủy — làm ngay ở lát 1 hay đợi lát 2 của kho chuẩn quốc tế?
5. Kỳ ghi nhận thất thu: theo ngày tạo đơn (em đề xuất, nhất quán với sổ) hay theo ngày báo hỏng (đúng chuẩn kế toán, nhưng là trục thời gian thứ hai trong báo cáo)?
6. Tiền sàn trừ trên đơn đang giao mà hủy (mục 5.5): tính vào Thất thu và Lợi nhuận ròng, hay chỉ đối soát kiện như hiện nay?

## 8. Chuẩn ngành (khảo sát tài liệu 13/11/2026)

Nhãn: **[đọc]** = đã mở đúng trang tài liệu; **[tìm kiếm]** = chỉ thấy ở kết quả tìm kiếm; **[suy ra]**.

### 8.1 Thao tác hàng loạt

- **Sapo OmniAI** có đúng luồng anh muốn: ở trang Hàng hoàn "tích chọn các đơn cần xử lý" → Nhận hàng trả → chọn "Nhập kho" hoặc "Không nhập kho nếu sản phẩm lỗi, hỏng"; kèm quét nhiều mã vận đơn một lúc. Mỗi đơn có hai trạng thái độc lập: trạng thái sàn và trạng thái thực nhận của shop **[đọc]** help.sapo.vn/xem-va-xu-ly-hang-hoan-kenh-san-tmdt
- **Nhanh.vn**: nhập hoàn theo từng đơn bằng quét mã; hàng thất lạc tạo "đơn đền bù", sau nhập số tiền đền hoặc 0 đ **[đọc]** pos.manual.nhanh.vn (Trả hàng hoàn tiền đơn sàn). **KiotViet**: tích nhiều đơn chỉ để tạo phiếu thu chi **[đọc]**.
- **Shopee, TikTok Shop, Shopify**: không có thao tác hàng loạt cho hàng hoàn / khiếu nại trong tài liệu đã đọc **[đọc]**. Lazada, Haravan, Salework, ShipXanh: không tìm được tài liệu.
- Chuẩn giao diện (Shopify, IBM Carbon, SAP Fiori, PatternFly, HashiCorp Helios, eBay) **[đọc]**:
  - thanh thao tác chỉ hiện khi có dòng được chọn, luôn kèm số đếm;
  - phải nói rõ "tất cả" là trang đang xem hay mọi kết quả; không giữ được lựa chọn qua trang thì **bỏ chọn mỗi lần bảng đổi** (Helios) — khớp chốt của anh;
  - nút bật nếu áp được cho ít nhất một dòng đã chọn; dòng không hợp lệ bị bỏ qua và báo "X trên Y" (SAP Fiori);
  - thao tác không hoàn tác được phải hỏi lại, ghi con số thật trong lời hỏi (Shopify, Helios);
  - xong thì bỏ chọn + làm tươi bảng; lỗi thì giữ lựa chọn để thử lại (Shopify).

### 8.2 Hàng hoàn hỏng trong sổ sách

- **Hàng không nhập lại thì giá vốn ở lại làm chi phí; nhập lại thì đảo giá vốn**: sellerboard ("If the unit is returned in damaged condition, its COGS becomes your loss"), Lifetimely, A2X, TrueProfit **[đọc]**.
- **Có dòng / tài khoản riêng cho hàng mất, hỏng**: Odoo (vị trí ảo Inventory Loss + tài khoản lỗ riêng, hiện ở nhóm chi phí), Zoho, NetSuite, sellerboard (dòng "Value of returned items") **[đọc]**.
- **Hàng hỏng tách khỏi tồn bán được**: Shopify (ngăn Unavailable → Damaged), Odoo, Nhanh.vn ("Tồn có thể bán = Tồn trong kho − Tạm giữ − Lỗi") **[đọc]**.
- **Kỳ ghi nhận = kỳ phát hiện**, không lùi về ngày bán: NetSuite nói rõ; A2X, Lifetimely, Profit Calc ghi theo ngày hoàn; TrueProfit và Lifetimely cho chọn lại "theo ngày đơn" **[đọc]**.
- **Kế toán Việt Nam** — Thông tư 200/2014 Điều 89 điểm đ và Thông tư 133/2016 Điều 62: "phần giá trị hàng tồn kho hao hụt, mất mát, kế toán phải tính ngay vào giá vốn hàng bán (sau khi trừ đi các khoản bồi thường, nếu có)" **[đọc toàn văn]**. Tiền bồi thường của bên thứ ba cũng có thể ghi thu nhập khác (TK 711 — Điều 93 TT200, Điều 65 TT133) **[đọc]**; chọn cách nào cho tiền đền của sàn / hãng vận chuyển là diễn giải, văn bản không có ví dụ riêng **[suy ra]**. Thông tư 99/2025 (thay TT200 từ 01/01/2026) giữ nguyên quy tắc này theo nguồn thứ cấp, chưa đọc văn bản gốc **[tìm kiếm]**.
- Không phần mềm Việt Nam nào (Sapo, KiotViet, Nhanh.vn) có tài liệu nói hàng hoàn hỏng vào báo cáo lợi nhuận ở dòng nào.

### 8.3 Thời hạn khiếu nại của sàn (ngắn — lý do nên báo hỏng nhanh)

| Sàn | Luồng | Hạn | Nguồn |
|---|---|---|---|
| Shopee | Khách trả hàng, hàng về có vấn đề | 2 ngày từ khi kiện trả giao tới người bán (tính cả thứ 7, CN) | **[đọc]** banhang.shopee.vn/edu/article/3647, 10626 |
| Shopee | Giao không thành công, hàng hoàn hỏng / thiếu / rỗng | 7 ngày từ khi chuyển hoàn thành công; cần video mở hàng 6 mặt | **[đọc]** article/10499 |
| TikTok | Khiếu nại yêu cầu trả hàng | 7 ngày lịch; đã bấm "Xác nhận kiện hàng" thì hết khiếu nại | **[đọc]** seller-vn.tiktok.com (cập nhật 08/01/2026) |
| TikTok | Kiện thất lạc / hỏng do vận chuyển | tối đa 40 ngày | **[đọc]** (cập nhật 26/05/2025) |
| Lazada | — | không đọc được trang chính thức; blog bên ngoài ghi 90 ngày | **[tìm kiếm]** |

Không sàn nào công bố công thức mức đền bù.

Ý cho sau này, chưa nằm trong ba lát: hiện "còn N ngày để khiếu nại" trên dòng Hàng hỏng.

## 9. Lát 1 đã code trên local (13/11/2026) — chưa commit, chưa lên prod

**Mặt sau**
- `backend/src/lib/return-bulk.ts` — đọc danh sách id (1–100, bỏ trùng), tập trạng thái được thao tác, nối ghi chú. Test `lib/__tests__/return-bulk.test.ts` 7 ca.
- `POST /api/warehouse/returns/bulk-receive` `{ ids }` — Chờ hàng về → Đã nhận; hai câu cập nhật theo tập id trong một giao dịch.
- `POST /api/orders/returns/bulk-inbound` nhận thêm `{ ids }` — nhập kho đúng các đơn đang tích (Chờ hàng về + Đã nhận); không gửi `ids` thì vẫn là nút "Nhập kho tất cả đơn đã nhận" như cũ. Trả thêm `skipped`.
- `POST /api/orders/returns/bulk-damaged` `{ ids, reason?, note? }` — Chờ hàng về / Đã nhận → Hàng hỏng; lý do + ghi chú nối vào `returnNote` (không thêm cột).
- Ba đường hàng loạt **không ghi `shippingStatus`** (hủy theo API sàn). Ba route xử lý lẻ cũ vẫn ghi CANCELLED — chưa đổi, chờ anh.

**Giao diện**
- `frontend/src/components/warehouse/returns-bulk-bar.tsx` — thanh nổi đáy màn 3 nút, mỗi nút kèm số đơn xử lý được, tự khóa khi 0; hộp Báo hỏng có 4 lý do (Hỏng / vỡ · Thiếu hàng · Bị tráo hàng · Mất, kiện không về) + ghi chú. Nhập kho mà có đơn chưa quét nhận thì hỏi lại một câu.
- `frontend/src/app/warehouse/returns/page.tsx` — cột ô tích đầu dòng + ô chọn cả trang (có trạng thái "một phần"); chỉ đơn Chờ hàng về / Đã nhận tích được; lựa chọn gắn với đúng tab + bộ lọc + trang đang xem.
- Bỏ so với bản thiết kế mục 4.2: nút "Không được đền" hàng loạt (giữ theo từng đơn cho gọn).

**Đã kiểm trên local** (tài khoản demo, DB local, 1440 px, sáng + tối): chọn cả trang 20 đơn → thanh hiện đúng số; Nhận hàng 3 đơn, Báo hỏng 2 đơn, Nhập kho 2 đơn → số trên các tab đổi đúng, đối chiếu DB đúng trạng thái + ghi chú, `shippingStatus` giữ nguyên Đã giao. `tsc` hai nơi + eslint sạch.

**Chưa kiểm:** cộng tồn thật khi nhập kho hàng loạt (đơn demo không có nhật ký trừ kho nên cộng 0 — đường cộng tồn là hàm cũ `restoreReturnStockTx`, không sửa); cả bộ test backend chưa chạy.

**Ghi nhận khi soi:** ở màn 1440 px bảng này vốn đã phải cuộn ngang trong hộp (rộng hơn hộp 233 px trước khi thêm cột; cột ô tích thêm 32 px). Màn 1720 px của anh vẫn vừa. Chưa xử lý.

## 10. Lát 2 đã code trên local (13/11/2026) — dòng "Thất thu hàng mất/hỏng" — chưa commit, chưa lên prod

**Luật** (mục 5.7): đơn kho đã báo hỏng (Hàng hỏng, hoặc Hao hụt / xóa sổ sau khi chốt không được đền) → giá vốn phần hàng đó là Thất thu, trừ vào lợi nhuận. Đơn đã được đền bù và hàng nguyên vẹn: không đổi.

**Cách tính** — `backend/src/lib/damaged-loss.ts`, đọc cột sổ đã có, KHÔNG tăng `LEDGER_FORMULA_VERSION`, không tính lại sổ:
- Đơn có loại hoàn: `returnLossCost` (đơn trả một phần chỉ tính phần bị trả). Đơn sàn đã hủy (không có loại hoàn): `costSnapshot`.
- `ledgerDamagedLoss` (services/order-ledger.ts) trả ba số: `total` (cả dòng), `inActive` (phần đã nằm trong giá vốn của đơn tính doanh thu), `outside` (phần của đơn hủy + đơn hỏng chờ khiếu nại).
- Dòng Giá vốn = giá vốn cũ − `inActive`; Lợi nhuận ròng trừ thêm đúng `outside` → không cộng hai lần, đẳng thức Doanh thu − Chi phí + Thu khác − Thuế = LN ròng vẫn đóng.

**Nơi đã nối**
- Báo cáo dòng tiền `/api/finance/analytics`: dòng mới ở **cuối cột Chi phí** (anh: "chuyển thất thu xuống dưới cùng"), chỉ hiện khi > 0; `cashFlowNetProfit` nhận thêm `damagedLossOutside`. Web tự hiện (đọc danh sách dòng từ backend).
- Tổng quan `/api/analytics`: trường mới `damagedLoss`, `damagedLossInCost`; phần `outside` cộng vào `totalOperatingExpense` để thác nước của app bản cũ vẫn đóng. Web `app/page.tsx`: bậc "Thất thu" sau bậc Vận hành + lát cuối trên vòng Cơ cấu chi phí.
- Cầu nối Lãi/Lỗ → Lợi nhuận ròng (`/realized-pnl/insights`): dùng chung phép tính, phần chênh "đơn hủy + đang hoàn" bớt đi đúng `outside`.
- Trợ lý hỏi đáp (`routes/assistant.ts`): câu "lãi bao nhiêu" + báo cáo kỳ trừ cùng số, thêm dòng Thất thu.

**Đã kiểm trên local** (tài khoản demo, kỳ 01/07 → 13/11): Dòng tiền Σ các dòng = tổng cột (906.357.000); Doanh thu − Chi phí + Thu khác − Thuế = 504.520.297 = Lợi nhuận ròng Dòng tiền = Lợi nhuận ròng Tổng quan = đáy cầu nối Lãi/Lỗ. Thất thu 1.705.000 (469.000 đã nằm trong giá vốn, 1.236.000 ngoài). Đối chiếu độc lập từ đơn gốc: 14/16 đơn khớp từng đồng; 2 đơn lệch 397.000 là 2 đơn demo em tự đưa từ "Đã nhập kho" về "Chờ hàng về" rồi báo hỏng — dòng hàng còn cờ "đã nhập lại kho" nên sổ coi là đã thu hồi vốn. Test `lib/__tests__/damaged-loss.test.ts` 9 ca; cả `src/lib` 423 ca qua; `tsc` + eslint sạch.

**Chưa làm / chưa kiểm**
- Mobile chưa sửa giao diện: Lợi nhuận ròng trên app vẫn đúng bằng web; khoản thất thu tạm nằm trong bậc Giá vốn / Vận hành cho tới khi OTA.
- Test tích hợp có DB (`integrations/__tests__/*-db`) chưa chạy; màn Tổng quan mới kiểm số qua API, chưa soi hình.
- Ca hiếm: dòng hàng sàn đã đánh "đã nhập lại kho" mà kho vẫn báo hỏng thì thất thu ra 0 (giữ luật thu hồi vốn hiện có của sổ).
- Quảng cáo: hòa vốn / biên lãi đọc thẳng sổ cái, sổ không đổi → không ảnh hưởng (suy từ mã, chưa đo trên prod).

## 11. Thu gọn đầu trang + lọc thời gian + ô quét bắn liên tục (13/11/2026, sau khi lát 1 + 2 lên prod) — đã commit + push 13/11

Anh Trung gửi ảnh prod: khối ô quét "chiếm nhiều diện tích… thu nhỏ trên web và chuyển xuống dưới", "cần thêm bộ lọc thời gian để seller dễ kiểm soát"; xem bản đầu trên local: "lộn xộn, và rải màu cam cho nhỏ lại"; "test lại phần quét bằng máy mã vạch xem chuột có bị nhảy lung tung không… khách đã bắn là bắn liên tục".

### 11.1 Bố cục — bản anh chốt (lượt 4)

Anh gửi lại ảnh prod, khoanh hai chỗ: "Bỏ cái nút màu xanh đi và thay cái nút quét đơn vào đúng vị trí đó. Bộ lọc thời gian thì để khu vực anh khoanh đỏ là xong." Từ trên xuống:

1. **Đầu trang, một dòng:** ô quét gọn ở bên trái (chỗ nút "Nhập kho tất cả" cũ) · bên phải là bộ lọc thời gian + nút đồng bộ chỉ còn biểu tượng.
2. Bốn thẻ số.
3. Dải nhắc quá hạn: một dòng chữ nhỏ.
4. Tab trạng thái (trái) + lọc gian + ô tìm 256 px (phải) — như bố cục gốc.
5. Bảng.

Đoạn chữ giới thiệu và thẻ ô quét to ở đầu trang đã bỏ; chú thích ô quét nằm trong tooltip.

Ở màn 1672 px (màn của anh) cả hai dòng đều nằm gọn một dòng. Ở 1440 và 1280 px ô tìm xuống dòng dưới tab — giống bản đang chạy trên prod (5 tab đã rộng 803 px), em không đổi vì anh không yêu cầu.

Ba bản em tự xếp trước đó anh đều gạt — đừng làm lại:
- Dồn ô quét + bộ lọc xuống sát bảng, ô nằm rải hai đầu ("lộn xộn").
- Ô tìm kéo giãn hết dòng ("quá dài nên rất rối").
- Một thanh dồn trái gom cả ô quét, gian, ngày, ô tìm ("xấu").

**Nút "Nhập kho tất cả (N)" đã gỡ** ("không cần thiết vì đã có thể tích chọn và có thanh nhập kho bên dưới; vì nút này mà bố cục bị rối"), kèm mã chỉ phục vụ nó: chế độ không có `ids` của `POST /api/orders/returns/bulk-inbound` (giờ bắt buộc `ids`, gọi thiếu trả 400). Muốn nhập cả loạt: tab Đã nhận → tích cả trang → Nhập kho (tối đa 100 đơn một lượt).

### 11.2 Lọc thời gian

- `GET /api/warehouse/returns?from=&to=` — lọc theo **ngày sàn báo hoàn** (`returnRequestedAt`); danh sách, số trên tab và bốn thẻ cùng theo kỳ. Mặc định "Toàn bộ thời gian" (đơn chờ về có thể rất cũ); đơn chưa rõ mốc chỉ hiện khi không lọc.
- Web dùng `DateRangePicker` chuẩn (`allowAll`).

### 11.3 Ô quét: lỗi mất mã khi bắn liên tục — có thật, đã sửa

**Thử trước khi sửa** (local, gõ như máy quét: mã + Enter, 4 mã liên tiếp): chỉ mã đầu được ghi nhận; 3 mã sau mất, không báo gì. `document.activeElement` vẫn là ô quét nên nhìn như con trỏ còn đó.

**Gốc** (`components/shared/scan-code-box.tsx`): ô bị `disabled` trong lúc tra mã trước. Trình duyệt ngừng đưa phím vào ô đã khóa và không tự trả lại sau khi mở khóa; lệnh `focus()` gọi lúc ô còn khóa không có tác dụng. Lỗi có từ trước, không phải do đợt sửa bố cục; màn Đóng gói (`/orders/packing`) dùng chung ô này nên cũng dính.

**Sửa** — một chỗ, cả hai màn:
- Ô không bao giờ bị khóa khi đang xử lý. Mã vừa bắn vào **hàng chờ** (trần 50, mức tự chọn), ô trống ngay cho mã kế; hàng chờ chạy lần lượt.
- Mã lỗi hiện ở dòng đỏ "Mã vừa lỗi: …" dưới ô, không nằm lại trong ô (nằm lại thì dính liền vào mã kế).
- `grabTyping` (bật ở Đối soát đơn hoàn): gõ phím khi con trỏ đang ở nút / ô tích / nền trang thì con trỏ tự về ô quét — tránh Enter của máy quét bấm lại nút vừa bấm. Không đụng ô nhập khác, không chạy khi có hộp thoại mở.
- Trang không còn khóa ô quét theo đơn đang nhận; `onFound` trả Promise để hàng chờ đợi đơn trước ghi xong.

**Thử sau khi sửa** (local):
- 4 mã liên tiếp (có 1 mã quét trùng): 3 đơn Đã nhận + 1 câu báo trùng, con trỏ ở ô quét suốt.
- Tích ô chọn cả trang rồi bắn mã: con trỏ tự về ô quét, đơn được nhận, ô tích không bị đổi.
- Bắn dồn 4 mã trong 0,27 giây: đủ 4 đơn Đã nhận, đúng thứ tự.

**Chưa thử:** máy quét thật; ca mã lỗi / mã chưa có trong hệ thống (trên local sẽ gọi sàn bằng tài khoản demo nên em không bắn); màn Đóng gói mới mở lên xem (ô có, con trỏ đúng chỗ), chưa quét thật; camera.

### 11.4 Dọn theo sau khi gỡ nút "Nhập kho tất cả" + việc để lại

Đã sửa chữ ở mọi nơi còn nhắc nút cũ: bài hướng dẫn "Giữ tiền" (`frontend/src/lib/guide-tours.ts` hai bước đầu), lời đọc tương ứng (`frontend/scripts/generate-guide-voice.js`), mốc chờ + ô quét trong script chụp ảnh (`frontend/scripts/capture-live-tour-assets.js`), câu trả lời của Trợ lý hỏi đáp, dòng chú thích ở màn Kho của app mobile, ghi chú trong worker demo.

Để lại, chưa làm:
- **Ảnh + giọng đọc của bài hướng dẫn "Giữ tiền" bước 1–2** (`gt-returns.png`, `voice/giutien/step-1.mp3`, `step-2.mp3`) vẫn là bản cũ: ảnh còn nút xanh và khối ô quét to, giọng còn đọc "bấm Nhập kho tất cả". Phải chụp lại trên bản đang chạy và sinh lại giọng (tốn credit) — chữ trên màn đã đúng.
- Dòng chú thích mới trên app mobile chỉ tới tay khách ở bản app / OTA sau.

## 12. Cột "Trạng thái vận chuyển" thay cột Khách hàng (13/11/2026 tối) — đã commit + push 13/11 tối

Anh Trung: "bỏ cột khách hàng đi và thay bằng cột Trạng thái vận chuyển, mục đích để biết ship đã báo hoàn thành công hay chưa để dễ dàng đối soát"; khi em báo kiện giao thất bại chưa có tin hãng: "API mình có trong đơn hàng rồi chỉ cần gọi ra thôi".

**Cột hiện gì** (chấm màu + chữ, đúng chỗ cột Khách hàng cũ):

| Nhãn | Khi nào | Dòng phụ |
|---|---|---|
| Hoàn thành công | sàn / hãng báo kiện đã về shop, hoặc kho đã nhận | "Sàn báo …" / "Hãng báo …" / "Kho nhận …"; đơn còn Chờ hàng về thì thêm dòng đỏ **"Kho chưa quét nhận"** (ca cần đối soát nhất) |
| Đang hoàn về | khách đã gửi kiện (có mã vận đơn chiều hoàn), hoặc hành trình hãng có mốc hoàn | mốc mới nhất của hãng, nguyên văn (tối đa 2 dòng, rê chuột xem đủ) |
| Chờ khách gửi hàng | có yêu cầu trả hàng, chưa có mã vận đơn chiều hoàn | — |
| Chưa có tin từ hãng | kiện giao thất bại mà hành trình chưa có mốc hoàn; Lazada giao thất bại; đơn không có trạng thái sàn | "Giao thất bại, kiện quay đầu" hoặc mốc mới nhất của hãng |

**Hai nguồn dữ liệu:**

1. Cột đã có trong `Order` — hàm thuần `backend/src/lib/return-shipping.ts` `returnShippingOf` (test 9 ca), route `GET /api/warehouse/returns` trả thêm `returnShipping` cho từng dòng. Không tốn call sàn. Đọc `returnDeliveredAt` (Shopee `reverse_logistics_status = LOGISTICS_DELIVERY_DONE`, TikTok yêu cầu trả hàng sang SUCCESS / COMPLETE), `platformReturnStatus` (Lazada `RTM_RECEIVE_ITEM` = sàn ghi nhận kiện đã về, không có giờ), `returnTrackingCode`, `returnStatus`, `returnedAt`. Lưu ý: Shopee ghi `returnDeliveredAt` = giờ đồng bộ khi kho quét trước → mốc sàn chỉ được dùng khi đứng trước mốc kho nhận, còn lại ghi "Kho nhận".
2. Kiện GIAO THẤT BẠI quay đầu đang Chờ hàng về (`platformReturnStatus = CANCELLED_AFTER_SHIP`): API hoàn của ba sàn không nói gì về chặng về → hỏi hành trình hãng bằng đúng đường của `GET /api/orders/:id/tracking` (`services/order-tracking.ts`): route mới `POST /api/warehouse/returns/carrier-status` `{ ids }`, tối đa 10 đơn / lần, 5 lệnh gọi sàn cùng lúc, đệm RAM 10 phút sẵn có. Web (`components/warehouse/return-shipping-cell.tsx`, hook `useReturnCarrierStatus`) cắt các đơn cần hỏi của TRANG ĐANG XEM thành lô 10, hỏi tuần tự, dòng hiện dần ("Đang hỏi hãng…"); lượt tự làm mới 30 giây không hỏi lại; đổi trang giữa chừng thì bỏ các lô chưa hỏi.

**Số call sàn:** mỗi đơn giao thất bại đang chờ về trên trang đang xem = 1 call, nhớ 10 phút. Trang 20 dòng tối đa 20 call, trang 100 dòng tối đa 100 call cho mỗi lần mở / đổi trang. Đơn khách trả hàng, đơn kho đã nhận, đơn Lazada: 0 call. Không quét nền, không ghi DB.

**Nhận mốc "hãng đã trả kiện":**

- Shopee: `logistics_status = RETURNED` (enum thật đã đối chiếu đơn ANO + DarkMan ở `delivery-fail.ts`: RETURN_INITIATED → RETURN_STARTED → RETURNED).
- TikTok: không có enum → theo mẫu chữ (`TIKTOK_RETURNED`): có chữ hoàn / trả đứng trước "thành công" (không tính "không thành công"), hoặc "returned to seller". **CHƯA đối chiếu với hành trình thật của một kiện TikTok đã hoàn xong** — viết chặt để thà sót còn hơn báo oan; ô luôn hiện nguyên văn mốc mới nhất nên sót vẫn đọc được. Lên prod phải mở một đơn TikTok giao thất bại đã về để xem câu chữ thật rồi chỉnh mẫu.
- Lazada: chưa có API hành trình trong mã → "Chưa có tin từ hãng".
- `TrackingEvent` thêm trường `returned?: true`, KHÔNG thêm giá trị vào `kind` (app mobile tra màu theo `kind`).

**Giới hạn đã biết:**

- Kết quả hỏi hãng không lưu DB → chưa lọc / đếm được "hãng báo đã trả mà kho chưa nhận", chưa đếm hạn khiếu nại 7 ngày của Shopee từ mốc này. Muốn có phải lưu mốc (cột mới hoặc `returnDeliveredAt` — cột này Lãi/Lỗ đang đọc, phải đo trước khi dùng).
- Đơn khách trả hàng Shopee: mốc sàn báo về chỉ được hỏi tối đa 40 yêu cầu mỗi lượt quét và chỉ với yêu cầu có biến động trong cửa sổ quét → có thể còn "Đang hoàn về" dù kiện đã tới. Hành trình theo mã đơn là chặng ĐI nên không giúp được ca này.
- Ô tìm vẫn tìm theo tên khách dù cột đã bỏ.

**Bề rộng bảng** (đo JS, sidebar mở): cột mới 192 px; bảng tối thiểu 1.427 px → 1440: cuộn ngang trong hộp 324 px (bảng này vốn đã cuộn ở 1440), 1700: 64 px, 1920: vừa. Giao diện tối: đã soi; "Đang hoàn về" dùng thang blue vì thang indigo chưa được lật ở giao diện tối (nhãn "Đã nhận · chờ nhập kho" và dòng "Hoàn: mã" có sẵn của trang vẫn dùng indigo — chưa sửa).

**Đã kiểm trên local** (`backend-http-tracking-demo` bật `ORDER_TRACKING_FAKE=1`, tài khoản reviewer@): đủ bốn nhãn + dòng đỏ "Kho chưa quét nhận"; 1 yêu cầu `carrier-status` cho cả trang, sau nhiều lượt tự làm mới không gọi thêm. tsc backend + frontend, eslint 3 tệp web sạch; vitest `return-shipping` 9 ca, `order-tracking` 10 ca qua. **Chưa kiểm:** gọi sàn thật (local dùng hành trình giả), câu chữ TikTok thật, cả bộ test backend. Dữ liệu thử: 13 đơn Chờ hàng về của reviewer@ trên DB local đã bị đổi `platformReturnStatus` / mã vận đơn để dựng ca.

## 13. Mũi tên sắp xếp mới / cũ ở tiêu đề cột Thời gian chờ (13/11/2026 tối) — đã commit + push 13/11 tối

Anh Trung (gửi ảnh hàng tiêu đề bảng): "Thêm mũi tên lên xuống bên cạnh để sắp xếp mới, cũ". Ảnh không khoanh cột nào → em đặt ở cột **Thời gian chờ** (cột duy nhất mang nghĩa thời gian); anh muốn cột khác thì đổi một dòng.

- Bấm tiêu đề để đổi chiều: ↓ đơn cũ nhất (chờ lâu nhất) trước — mặc định như cũ; ↑ sàn báo hoàn mới nhất trước. Dùng `components/shared/sort-header.tsx` như các bảng khác; đổi chiều thì về trang 1 và bỏ các ô đang tích.
- Xếp theo NGÀY SÀN BÁO HOÀN (`returnRequestedAt`), không theo con số ngày hiển thị: với đơn kho đã nhận, số ngày là thời gian kiện đi đường nên ở tab Tất cả cột số có thể không tăng / giảm đều. Đơn chưa rõ mốc luôn xếp cuối ở cả hai chiều.
- Backend: `GET /api/warehouse/returns?sort=newest`; không gửi = như cũ. Web: `fetchWarehouseReturns({ newestFirst })`.
- Đã kiểm local: bấm đổi được hai chiều, danh sách đổi đúng thứ tự ngày, yêu cầu có `sort=newest`; tsc backend + frontend, eslint sạch. Chưa có test tự động cho thứ tự.

## 14. Thẻ to thành bộ lọc tình trạng + chip lọc Trạng thái vận chuyển + mũi tên nền tròn (13/11/2026 tối) — đã commit + push 13/11 tối

Anh Trung (ảnh prod khoanh hàng chip tình trạng + mũi tên chỉ lên các thẻ, khoanh mũi tên sắp xếp): "Anh thấy 2 bộ lọc anh khoanh là một, em chuyển hết về bộ lọc ở trong các khối to. Thay thế bộ lọc nhỏ bằng bộ lọc cho Trạng thái vận chuyển. Mũi tên điều chỉnh lên xuống anh cần một background tròn bao quanh mũi tên, đỏ sẽ sắp xếp cho ngày cũ tới mới, xanh thì sắp xếp từ mới trước."

**1. Thẻ to = bộ lọc TÌNH TRẠNG KHO.** Bấm thẻ để lọc (viền đậm quanh thẻ đang chọn), bấm lại để bỏ lọc. Năm thẻ: Chờ hàng về · Đã nhận · chờ nhập kho · Quá 14 ngày chưa về · Hàng hỏng · khiếu nại sàn · Đã nhập kho.

- Bốn thẻ cũ giữ nguyên vị trí. Thẻ **Đã nhập kho** là thẻ MỚI ở cuối (em thêm, vì chip "Đã nhập kho" bị gỡ mà chưa có thẻ nào thay).
- Thẻ thứ tư đổi tên từ "Hàng hỏng · chờ khiếu nại sàn" thành "Hàng hỏng · khiếu nại sàn" và đổi số: trước là riêng đơn hỏng chờ khiếu nại, nay là cả nhóm của chip "Hao hụt/Khiếu nại" cũ (hỏng + đã đền bù + xóa sổ) để số trên thẻ khớp số dòng khi bấm; dòng phụ ghi "N chờ khiếu nại · M đã chốt".
- Thẻ "Quá 14 ngày chưa về" trước chỉ là con số, nay lọc được: backend `status=OVERDUE` (Chờ hàng về + sàn báo hoàn đã đủ 14 ngày, cùng ngưỡng `agingOf`).
- Lưới thẻ: 5 cột từ 1400 px, hẹp hơn 3 cột, rồi 2 cột. Viết `min-[87.5rem]` chứ không `min-[1400px]` — Tailwind xếp luật theo đơn vị, viết px thì luật `lg:` đứng sau và thắng (đã dính, đo JS mới thấy).

**2. Hàng chip = bộ lọc TRẠNG THÁI VẬN CHUYỂN:** Tất cả · Hoàn thành công · Đang hoàn về · Chờ khách gửi hàng · Giao thất bại · Chưa có tin từ hãng. Chip 0 đơn ẩn đi (trừ chip đang chọn). Số trên chip đếm trong thẻ đang chọn; đổi thẻ thì chip về "Tất cả". Số trên thẻ không đổi theo chip.

- Lọc theo đúng thứ ĐÃ LƯU trong `Order`: `returnShippingWhere` (điều kiện Prisma) là bản SQL của `returnShippingFilterOf` (hàm thuần cột đang dùng) ở `backend/src/lib/return-shipping.ts`; test `lib/__tests__/return-shipping-filter-db.test.ts` tạo 17 ca trên Postgres thật (null, chuỗi rỗng, có / không mã vận đơn hoàn) và so hai bên — không sót, không trùng.
- **Giới hạn phải biết:** kiện giao thất bại quay đầu đang chờ về là MỘT chip riêng ("Giao thất bại"). Trong chip đó từng dòng mới hỏi hãng nên vẫn hiện "Hoàn thành công" / "Đang hoàn về" / "Chưa có tin từ hãng" lẫn nhau; và chip "Hoàn thành công" KHÔNG gồm kiện giao thất bại mà hãng báo đã trả (kết quả hỏi hãng không lưu DB — mục 12). Muốn lọc được đúng ca "hãng báo đã trả, kho chưa nhận" phải lưu mốc hãng trả kiện + quét nền; chưa làm, chờ anh quyết vì tốn lượt gọi sàn.
- Backend: `GET /api/warehouse/returns?ship=`; trả thêm `shippingCounts`. Không thêm truy vấn khi không gõ ô tìm (đọc chung lượt lấy đơn Chờ hàng về vốn có để đếm quá hạn, thêm 3 cột nhỏ); có ô tìm thì thêm 1 truy vấn. Đơn kho đã nhận lấy thẳng từ số đếm theo trạng thái.

**3. Mũi tên sắp xếp** ở tiêu đề cột Thời gian chờ nằm trong nền tròn: ĐỎ + ↓ = ngày cũ → mới (mặc định, chờ lâu nhất trước); XANH + ↑ = mới nhất trước. Không dùng `SortHeader` chung vì cần nền màu theo chiều.

**Bề rộng:** ở 1440 (sidebar mở) hàng chip đủ cả 5 chip thì ô lọc gian + ô tìm rớt xuống dòng thứ hai; shop thường chỉ có 2–3 chip khác 0 nên thường vừa một dòng (chưa đo trên dữ liệu thật).

**Đã kiểm trên local** (tài khoản reviewer@): bấm từng thẻ / chip, số trên chip = số dòng (17 = 2 + 2 + 2 + 7 + 4); thẻ Quá 14 ngày ra đúng 2 đơn 14 / 15 ngày; mũi tên đổi đỏ ↔ xanh và đổi thứ tự; giao diện tối. tsc backend + frontend, eslint sạch; vitest các tệp return / warehouse / order-tracking 153 ca qua. Cả bộ test backend trước khi đẩy: 2.502 / 2.517 qua, 7 ca trượt là các ca test DB máy dev đã trượt từ trước (`ads-rows-ledger-db`, `channel-delete-db` 3 ca, `order-ledger-db`, `realized-pnl-ledger-db`, `reviewer-demo-topup`). **Chưa kiểm:** màn hẹp dưới 1280, app mobile (API cũ của app không đổi: `status` cũ vẫn chạy như trước).

## 15. Dọn mã + đặt tệp đúng cây (13/11/2026 tối, anh Trung: "Dọn dẹp code, đảm bảo mô hình tree và commit")

Không đổi hành vi; chỉ xếp lại sau ba đợt sửa liền nhau (mục 12–14).

- **Tách khỏi trang:** thẻ lọc, chip lọc, mũi tên sắp xếp dời sang `frontend/src/components/warehouse/returns-filters.tsx` (`ReturnStatusCards`, `ReturnShippingChips`, `ReturnSortToggle`); `app/warehouse/returns/page.tsx` chỉ còn giữ state + bảng (từ khoảng 1.000 dòng còn 850). Biến `tab` đổi tên `statusFilter` (không còn tab nào), kiểu `ReturnStatusFilter`.
- **Gỡ mã tương thích bản cũ:** dòng "· giao thất bại, kiện quay đầu" dự phòng dưới mã đơn và nhánh "—" khi backend chưa trả `returnShipping` — backend đã lên prod cùng bản; `returnShipping` / `shippingCounts` thành trường bắt buộc trong kiểu.
- **Test đặt cạnh mã được test:** `return-shipping-filter-db.test.ts` dời từ `integrations/__tests__/` về `lib/__tests__/` (mã được test là `lib/return-shipping.ts`).
- **Chú thích:** đầu route `GET /api/warehouse/returns` viết lại thành danh sách tham số, bỏ câu kể lịch sử; các chỗ còn gọi "tab" trong trang đã sửa.
- **README:** đoạn "Lọc & phân trang" của mục Hàng hoàn về kho viết lại theo giao diện mới; gỡ cảnh báo "Badge tab Tất cả" (tab đã gỡ).
- Rà export thêm trong ba đợt bằng grep (không chạy được knip trong phiên này): hàm nào cũng có nơi dùng ngoài test; ba kiểu `ReturnShippingState`, `ReturnShipping`, `ReturnLegSummary` chỉ dùng trong chính tệp nhưng là kiểu trả về của hàm export nên giữ `export`.
- Kiểm sau dọn: tsc backend + frontend, eslint 4 tệp web sạch; vitest các tệp return / warehouse / order-tracking 153 ca qua; soi lại local đủ thẻ, chip, mũi tên.

## 16. Anh hỏi 20/11/2026: "Hôm nay anh báo hỏng 3 đơn hoàn này sao trong báo cáo dòng tiền không có?" — CHỈ KIỂM, chưa sửa mã

**Kết luận:** cả 3 đơn ĐÃ vào dòng "Thất thu hàng mất/hỏng", nhưng dòng này ghi theo **ngày tạo đơn** (trục `createdDate` của sổ cái, `ledgerDamagedLoss` → `ledgerScopeSql`), không theo ngày báo hỏng. Xem kỳ "Hôm nay" / "7 ngày qua" thì dòng không hiện (dòng chỉ hiện khi > 0).

**Số prod đã kiểm** (tài khoản Chủ Shop Hubsell, gọi `/api/finance/realized-pnl?search=` + `/api/finance/analytics` theo từng kỳ, 20/11 tối):

| Đơn | Ngày tạo (giờ VN) | Giá vốn | Sổ đang ghi |
|---|---|---|---|
| 26102183NBVE4N (TC049) | 21/10 | 130.000 | DAMAGED, đơn hủy, không cờ nhập lại kho |
| 261110022TCXBQ (TC058-DEN) | 10/11 | 126.000 | DAMAGED, đơn hủy, không cờ nhập lại kho |
| 261108QR5X6A1J (TC025) | 08/11 | 131.000 | DAMAGED, trả toàn bộ, không cờ nhập lại kho |

| Kỳ xem | Dòng Thất thu | Gồm |
|---|---|---|
| Hôm nay 20/11 | không hiện | — |
| 7 ngày qua (14 → 20/11) | không hiện | — |
| Tháng này (01 → 20/11) | 257.000 | 126.000 + 131.000 |
| 30 ngày qua (22/10 → 20/11) | 257.000 | đơn tạo 21/10 nằm ngoài kỳ đúng 1 ngày |
| 21/10 → 20/11 | 387.000 | đủ 3 đơn |
| Tháng 10 | 153.000 | 130.000 + 23.000 (đơn thắt lưng 02/10) |
| 01/08 → 20/11 | 456.000 | 3 đơn trên + 3 đơn thắt lưng 23.000 |

Trigger sổ cái + worker chạy đúng: báo hỏng hôm nay, sổ đã có ngay trong ngày.

**Gốc:** đây là câu 5 ở mục 7 (kỳ ghi nhận theo ngày tạo đơn hay ngày báo hỏng) — 13/11 em làm theo ngày tạo đơn cho khớp sổ, anh chưa chốt riêng câu này.

**✅ Anh chốt 20/11 tối: "Đổi sang ngày báo hỏng" (hướng B) → mục 17.** Hai hướng em đã trình:
- (A, em đề xuất) Giữ theo ngày tạo đơn — mọi dòng khác của Báo cáo dòng tiền đều theo trục này, Lợi nhuận ròng của kỳ = kết quả các đơn tạo trong kỳ; chỉ sửa cho DỄ THẤY: chú thích của dòng ghi rõ "tính vào kỳ theo ngày tạo đơn", và lúc báo hỏng thông báo luôn "đã ghi X đ vào Thất thu, kỳ tháng …". Không đụng công thức.
- (B) Đổi dòng này sang ngày báo hỏng — đúng chuẩn kế toán hơn, nhưng thành dòng duy nhất chạy trục thời gian khác; phải thêm mốc "ngày báo hỏng" (hiện không lưu riêng — `returnedAt` là mốc quét nhận), sửa 4 nơi đọc (Dòng tiền, Tổng quan, cầu nối Lãi/Lỗ, Trợ lý) + app, và đo quảng cáo trước / sau.

## 17. Dòng Thất thu ghi theo NGÀY KHO BÁO HỎNG (20/11/2026 tối, anh Trung: "Đổi sang ngày báo hỏng") — ✅ LÊN PROD 20/11 đêm (commit `6296b3bd`), đã soi prod ở mục 17.5

**Luật mới:** kho báo hỏng ngày nào thì giá vốn hàng đó vào dòng "Thất thu hàng mất/hỏng" của ngày đó, bất kể đơn tạo khi nào. Đây là dòng DUY NHẤT của Báo cáo dòng tiền / Tổng quan chạy trục thời gian khác trục ngày tạo đơn. Chốt khiếu nại sau đó (Không được đền → xóa sổ) KHÔNG dời ngày; Đã được đền bù thì đơn ra khỏi dòng như cũ.

### 17.1 Mã

- **Mốc mới `Order.returnDamagedAt`** (migration `20261120230000_order_return_damaged_at`, cột nullable — chỉ sửa metadata). Ghi ở cả hai đường báo hỏng: nút hàng loạt `POST /api/orders/returns/bulk-damaged` và đường từng đơn `POST /api/orders/:id/return` (web + app mobile dùng chung); bộ bồi đơn demo cũng ghi. Sổ cái KHÔNG đọc cột này → không sửa trigger, không tăng `LEDGER_FORMULA_VERSION`, không tính lại sổ.
- **Đơn báo hỏng trước ngày lên bản không có mốc** → câu đọc lùi về lúc kho nhận kiện (`returnedAt`), rồi ngày tạo đơn. Không ghi hàng loạt lên bảng đơn trong migration.
- **Câu đọc** (`ledgerDamagedLoss`, services/order-ledger.ts) thành hai phép trên hai trục:
  1. Trục ngày báo hỏng: đi từ tập nhỏ "đơn kho đã báo hỏng / xóa sổ" của các gian trong phạm vi (chỉ mục một phần mới `Order_return_damaged_idx (channelId) WHERE returnStatus IN ('DAMAGED','WRITTEN_OFF')`), lọc mốc theo kỳ, nối sang sổ cái bằng khóa chính để lấy số tiền → `total`.
  2. Trục ngày tạo đơn (như cũ): giá vốn hàng hỏng đang nằm sẵn trong giá vốn của đơn tính doanh thu tạo trong kỳ → `inActive`, tách khỏi dòng Giá vốn.
  - `outside = total − inActive` là phần Lợi nhuận ròng trừ thêm; **âm được** (kỳ có đơn xóa sổ tạo trong kỳ nhưng báo hỏng ở kỳ khác: dòng Giá vốn kỳ đó bớt lại, kỳ báo hỏng gánh). Cả đời đơn giá vốn hàng hỏng bị trừ đúng một lần.
  - Bốn nơi đọc (Dòng tiền, Tổng quan, cầu nối Lãi/Lỗ, Trợ lý) không đổi phép tính — vẫn dùng `total` / `inActive` / `outside`; chỉ sửa chú thích.
- **Tính nốt sổ ngay trong lượt đọc:** đơn vừa báo hỏng thường TẠO ngoài kỳ đang xem nên `ensureLedgerFresh` của báo cáo (quét theo ngày tạo) không tính nốt giúp. Câu đọc tự đếm dòng sổ còn bẩn trong tập đơn hỏng của kỳ; có thì tính lại ngay (trần 200 dòng — mặc định tự chọn, bằng một lô của `ensureLedgerFresh`) rồi đọc lại. Thường ngày không có dòng bẩn → vẫn hai câu SELECT như trước.
- **Câu chữ:** chú thích dòng thêm "tính vào ngày kho báo hỏng"; bước "Bỏ đơn hủy & đang hoàn" của cầu nối Lãi/Lỗ thêm một câu về phần lệch kỳ của hàng hỏng (lãi đơn vẫn theo ngày tạo đơn).

### 17.2 Đã kiểm trên local

- `tsc` backend sạch. Test: `lib/__tests__/damaged-loss.test.ts` 6 ca (có ca "tạo tháng 10, báo hỏng tháng 11: chỉ trừ một lần, ở tháng 11") + `integrations/__tests__/damaged-loss-db.test.ts` 10 ca chạy trên Postgres thật (đơn tự tạo: biên 00:30 và 23:59 giờ VN, đơn cũ lùi về ngày nhận kiện / ngày tạo, lọc gian, đã đền bù không tính, vừa báo hỏng sổ chưa tính lại vẫn ra đủ).
- Kế hoạch chạy trên DB local (12.385 đơn): phía bảng đơn dùng `Order_return_damaged_idx`, phía sổ chỉ chạm mảnh tháng của từng đơn; 7,6 ms chạy, ~29 ms lập kế hoạch.
- **Ba API thật, tài khoản reviewer@, 7 kỳ, trước và sau khi báo hỏng 3 đơn (tạo 23/10, 29/10, 04/11; giá vốn 205 + 205 + 118 = 528.000) qua đúng đường nút "Báo hỏng / mất":**

| Kỳ | Thất thu trước | Thất thu sau | Lợi nhuận ròng đổi |
|---|---|---|---|
| Hôm nay 20/11 | 0 | 528.000 | −528.000 |
| 7 ngày qua | 0 | 528.000 | −528.000 |
| Tháng 11 | 112.000 | 640.000 | −528.000 |
| Tháng 10 (tháng tạo 2 trong 3 đơn) | 651.000 | 651.000 | 0 |
| Tháng 9 / Tháng 8 | 760.000 / 182.000 | không đổi | 0 |
| 01/08 → 30/11 | 1.705.000 | 2.233.000 | −528.000 |

  - Ở mọi kỳ, trước lẫn sau: dòng Thất thu = phép tính độc lập từ đơn gốc; Σ các dòng = tổng cột Chi phí; Lợi nhuận ròng Dòng tiền = Tổng quan = đáy cầu nối Lãi/Lỗ từng đồng.
  - Tổng cả kỳ dài trước khi báo hỏng vẫn 1.705.000 (469.000 trong giá vốn) — đúng con số 13/11 ở mục 10: đổi trục chỉ dời tiền giữa các kỳ, không đổi tổng.
  - Sổ cái local TẮT worker mà số vẫn ra ngay → bước tính nốt hoạt động.
  - Đường từng đơn: báo hỏng thêm 1 đơn 96.000 → 624.000, có ghi mốc; nhập kho nguyên vẹn không ghi mốc, không đổi dòng.

### 17.3 Chưa kiểm / chưa làm

- **Chưa soi bằng mắt trên web local:** backend local chạy HTTPS chứng chỉ tự ký, trình duyệt trong app lẫn Chrome đều chặn → không chụp được ảnh. Phần giao diện chỉ đổi hai câu chú thích.
- Bộ test rộng `src/lib` + `integrations/__tests__`: xem PROGRESS phiên 20/11 tối (3).
- **Quảng cáo:** hòa vốn / biên lãi đọc thẳng sổ cái; lần này không đổi cột, cờ hay công thức nào của sổ, các module quảng cáo không gọi `ledgerDamagedLoss` (đã grep). Chưa chạy mô phỏng từng chiến dịch trên prod vì không có gì của sổ thay đổi để đo.
- App mobile: không cần sửa (đọc số từ backend). Câu nhắc 13/11 về bậc "Thất thu" trên thác nước app vẫn giữ nguyên.

### 17.4 Việc phải làm TRƯỚC và SAU khi push (prod)

1. **Trước khi push** phải dựng chỉ mục bằng tay ở Supabase SQL Editor (không thì migration tự dựng trong lúc giữ khóa bảng đơn → đứng ghi / đọc đơn suốt lúc quét bảng):
   `CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_return_damaged_idx" ON "Order" ("channelId") WHERE "returnStatus" IN ('DAMAGED', 'WRITTEN_OFF');`
   **✅ ĐÃ CHẠY 20/11 tối, trước khi push** (anh: "Em chạy lệnh luôn đi" — em chạy qua Chrome của anh). Trước khi chạy: chưa có chỉ mục, bảng đơn 548 MB / ~1.003.000 dòng, không lượt dựng chỉ mục nào đang chạy, `statement_timeout` 2 phút. Lệnh xong trong < 10 giây. Sau khi chạy: `indisvalid = true`, `indisready = true`, cỡ 16 kB, cả hệ thống có 77 đơn Hàng hỏng / xóa sổ. EXPLAIN ANALYZE câu đọc mới (bản chưa có cột mốc, chủ shop nhiều đơn hỏng nhất, 42 đơn): phía bảng đơn đi `Order_return_damaged_idx`, phía sổ chỉ chạm 5 mảnh tháng; lần đầu (bộ đệm nguội) lập kế hoạch 162 ms + chạy 87 ms, lần hai phần nối ~2 ms, 308 khối đều từ bộ đệm.
2. Push → Render chạy migration (thêm cột, lấy khóa có thử lại).
3. **Sau deploy, kiểm:** kỳ Hôm nay của tài khoản Chủ Shop Hubsell; EXPLAIN câu đọc trên prod; Lợi nhuận ròng Dòng tiền = Tổng quan ở 2–3 kỳ.
4. **Ba đơn anh báo hỏng 20/11 trên prod** (đã đọc mốc nhận kiện 20/11 tối): `261110022TCXBQ` + `261108QR5X6A1J` kho nhận 20/11 → tự rơi đúng 20/11 (257.000). `26102183NBVE4N` kho nhận 31/10, báo hỏng 20/11 nhưng lúc đó chưa lưu mốc → sẽ nằm ở **31/10** (130.000). Muốn về đúng 20/11 phải ghi tay mốc `returnDamagedAt` cho riêng đơn này — anh chốt để nguyên (mục 17.5).
5. Ba đơn thắt lưng cũ (23.000 mỗi đơn) rơi về ngày kho nhận: 01/10, 04/10, 04/10.

### 17.5 Đã lên prod + đã soi (20/11/2026 đêm)

Anh: "Commit…" rồi "em push đi" → commit `6296b3bd` (mã + tài liệu này) + `220a448a` (PROGRESS), push `5db5b35b..220a448a`. `/health` backend prod báo bản `220a448a` lúc ≤ 22:41 (đồng hồ máy anh). Migration thêm cột chạy êm (câu đọc mới đọc cột `returnDamagedAt` không lỗi).

Soi bằng tài khoản Chủ Shop Hubsell, ba API thật, 6 kỳ:

| Kỳ | Thất thu | Gồm |
|---|---|---|
| Hôm nay 20/11 | 257.000 | 126.000 + 131.000 (kho nhận 20/11) |
| 7 ngày qua | 257.000 | như trên |
| Ngày 31/10 | 130.000 | đơn `26102183NBVE4N` (kho nhận 31/10, báo hỏng 20/11 lúc chưa có mốc) |
| Tháng 11 | 257.000 | |
| Tháng 10 | 199.000 | 130.000 + 3 đơn thắt lưng 23.000 (kho nhận 01/10, 04/10, 04/10) |
| 01/08 → 20/11 | 456.000 | bằng đúng tổng trước khi đổi trục |

- Ở cả 6 kỳ: Σ các dòng = tổng cột Chi phí; Lợi nhuận ròng Dòng tiền = Tổng quan = đáy cầu nối Lãi/Lỗ từng đồng; phần "đã nằm trong giá vốn" = 0 (tài khoản này chưa có đơn xóa sổ).
- Màn Báo cáo dòng tiền kỳ "Hôm nay" hiện dòng Thất thu 257.000 đ ở cuối cột Chi phí; kỳ "30 ngày qua" 387.000 đ (đủ 3 đơn anh hỏi). Chú thích dòng đã là câu mới.
- **CHƯA kiểm trên prod:** báo hỏng một đơn MỚI sau bản này (mốc `returnDamagedAt` thật + bước tính nốt sổ) — mới kiểm ở local; trang Tổng quan + cầu nối mới so số qua API, chưa soi hình; câu mới ở bước cầu nối Lãi/Lỗ (web Vercel) chưa mở xem.
- **✅ Anh chốt 20/11 đêm: "Như vậy được rồi. Từ nay chuẩn là được rồi" → đơn `26102183NBVE4N` ĐỂ NGUYÊN ở 31/10, không ghi tay mốc cho đơn báo hỏng trước bản này.**

## 18. Anh báo 23/11/2026: đơn TikTok `587267766969206097` — sàn báo kiện trả đã về, Hubsell vẫn "đang hoàn về" — gốc đã tìm ra bằng payload thật (18.7), đã sửa (18.8), ✅ LÊN PROD 23/11 ~10:50 (commit `64563bc2`), đã soi prod ở 18.9

Anh: "Đơn của khách có trạng thái trên tiktok là hoàn thành công, ship trả hàng thành công nhưng trên hubsell vẫn ở trạng thái đang chờ nhận hàng. Vừa nãy khách đã quét đơn thật và nhập kho rồi. Tuy nhiên trạng thái đang bị lệch."

### 18.1 Số thật của đơn (SQL chỉ đọc trên prod, 23/11 10:19 giờ VN)

| Cột | Giá trị |
|---|---|
| Tạo đơn / giao thành công | 19/11 13:43 / 20/11 13:30 |
| Khách mở yêu cầu trả hàng | 21/11 10:27, `returnSolution = RETURN_REFUND`, mã vận đơn chiều hoàn có |
| `platformReturnStatus` | **`BUYER_SHIPPED_ITEM`** — vẫn vậy 48 phút sau khi kho quét |
| `returnDeliveredAt` (mốc sàn báo kiện về) | trống |
| Kho | `RECEIVED` lúc 23/11 09:31 = "Đã nhận · chờ nhập kho"; `stockRestoredAt` trống → **chưa nhập kho, chưa cộng tồn** |
| `shippingStatus` | `CANCELLED` (route quét nhận lẻ ghi — điểm G4 mục 3, chưa sửa) |

### 18.2 Gốc

- **Không phải đồng bộ chết.** Cùng gian, mốc sàn mới nhất ghi lúc 23/11 09:40; lượt quét tầng nhanh vẫn đọc `returns/search` đều.
- **TikTok không có trạng thái "kiện trả đã về tới shop".** Tài liệu Search Returns 202309 (đọc lại 23/11): `BUYER_SHIPPED_ITEM` = "Buyer has shipped the approved items to seller", bước kế là `REJECT_RECEIVE_PACKAGE` / `RETURN_OR_REFUND_REQUEST_SUCCESS` ("will be refunded") / `_COMPLETE` ("has been refunded"). Tức yêu cầu đứng ở `BUYER_SHIPPED_ITEM` suốt từ lúc khách gửi tới lúc hoàn tiền xong, kể cả khi hãng đã giao kiện về shop.
- `returnShippingOf` (`backend/src/lib/return-shipping.ts`) chỉ coi "Hoàn thành công" khi sàn sang `_SUCCESS` / `_COMPLETE` hoặc kho đã quét → trong khoảng giữa, cột Trạng thái vận chuyển ghi **"Đang hoàn về · Sàn chưa báo kiện về tới"** dù kiện đã nằm ở shop. Câu chú thích trong mã "đơn khách trả hàng đã có mốc từ API hoàn" đúng với Shopee, **sai với TikTok**.

### 18.3 Cỡ của lỗ hổng (gian này, đơn tạo trong 45 ngày, đo 23/11)

| Nhóm | Số đơn |
|---|---|
| Sàn `_COMPLETE`, kho đã quét — sàn báo TRƯỚC kho | 370 |
| Sàn `_COMPLETE`, kho đã quét — kho quét TRƯỚC sàn | 84–85 |
| Sàn còn `BUYER_SHIPPED_ITEM`, kho đã quét (ca của đơn này) | 33 |
| Sàn còn `BUYER_SHIPPED_ITEM`, kho chưa quét | 105 |
| Sàn `_COMPLETE`, kho chưa quét (dòng đỏ "Kho chưa quét nhận") | 65 |

- 117 / 487 lượt kho quét (24%) diễn ra lúc Hubsell còn ghi "Đang hoàn về".
- Ở 85 đơn kho quét trước, TikTok đóng yêu cầu sau đó **trung vị 41,5 giờ**, p90 45,6 giờ, lâu nhất 70,4 giờ. Suy ra (chưa có payload chứng minh): sàn chờ hết hạn người bán kiểm hàng ~2 ngày rồi tự hoàn tiền. Đơn này nhiều khả năng tự sang `_COMPLETE` quanh 25/11.
- Trong 105 đơn "khách đã gửi, kho chưa quét" không biết bao nhiêu kiện đã về tới shop — đây là nhóm cột hiện đang nói sai.

### 18.4 Toàn hệ thống (đơn Chờ hàng về, sàn chưa ghi mốc kiện về — đo 23/11 10:30 qua chỉ mục `Order_return_awaiting_idx`)

| Sàn / trạng thái sàn | Đơn | Gian | Cột Trạng thái vận chuyển đang ghi |
|---|---|---|---|
| TikTok `BUYER_SHIPPED_ITEM` | **1.310** | 71 | "Đang hoàn về · Sàn chưa báo kiện về tới" — **điểm mù của mục này** |
| TikTok `AWAITING_BUYER_SHIP` | 521 | 62 | "Chờ khách gửi hàng" (đúng) |
| TikTok `CANCELLED_AFTER_SHIP` | 2.898 | 113 | hỏi hành trình hãng lúc xem trang (mẫu chữ "đã trả kiện" vẫn chưa đối chiếu payload thật — mục 12) |
| Shopee `PROCESSING` / `ACCEPTED` / `REQUESTED` | 328 / 96 / 12 | 58 / 31 / 10 | theo `reverse_logistics_status` của Shopee (có bước kiện về) |
| Shopee `CANCELLED_AFTER_SHIP` | 383 | 56 | hỏi hành trình hãng lúc xem trang |
| Lazada | 3 | 1 | — |

Tra lại đơn `587267766969206097` lúc 10:30: không đổi (kho `RECEIVED`, sàn `BUYER_SHIPPED_ITEM`, không có dòng nhật ký tồn nào gắn đơn).

### 18.5 Nguồn có thể cho mốc "kiện trả đã về shop" — cần payload thật mới chốt

Đọc đủ bảng tham số trả về của Search Returns 202309 (23/11): ngoài `return_status` còn **`seller_next_action_response[]` = `{ action, deadline }`**, `action` ∈ `SELLER_RESPOND_REFUND` / `SELLER_RESPOND_RETURN` / **`SELLER_RESPOND_RECEIVE_PACKAGE`** / `SELLER_RESPOND_REPLACEMENT`. Trường này nằm sẵn trong `returns/search` mà lượt quét tầng nhanh nào cũng đọc → nếu dùng được thì **0 call thêm**, lưu được vào DB, lọc / đếm được. Mã hiện KHÔNG đọc trường này (`TikTokReturnOrder` chưa khai).

Tài liệu không nói `SELLER_RESPOND_RECEIVE_PACKAGE` xuất hiện từ lúc khách gửi hay chỉ khi hãng đã giao kiện về shop. Số đo ở 18.3 (sàn đóng yêu cầu sau khi kho quét trung vị 41,5 giờ, p90 45,6) khớp giả thuyết "hạn kiểm hàng 48 giờ tính từ lúc kiện về" nhưng chưa phải bằng chứng.

Ba nguồn cần nhìn payload thật: (a) `seller_next_action_response` + `deadline`; (b) `GET /return_refund/202309/returns/{return_id}/records` — tài liệu nói có "shipment events", không liệt kê tên; (c) hành trình `fulfillment/202309/orders/{id}/tracking` (đang dùng cho kiện giao thất bại).

Script chỉ đọc `backend/scripts/tiktok-return-leg-probe.ts` in cả ba nguồn, tối đa 5 đơn (mỗi đơn 2 + số yêu cầu hoàn call). Cờ `--mau` lấy thêm 2 đơn `BUYER_SHIPPED_ITEM` chờ về lâu nhất + 2 đơn mới nhất của gian để so "mới gửi" với "gửi đã lâu". Chạy trên Render Shell worker sau khi push:

```
npx tsx scripts/tiktok-return-leg-probe.ts cmwodpg4o0jzeo93t9niui52i 587267766969206097 --mau
```

Không lấy được payload bằng đường khác: Chrome của anh đang đăng nhập tài khoản điều hành (không có gian), HQ không có chức năng xem thay khách.

### 18.6 Hướng sửa (chờ payload)

- (a) dùng được: `planTiktokReturnUpdate` ghi mốc kiện về từ `seller_next_action_response` → cột, bộ lọc "Hoàn thành công", dòng đỏ "Kho chưa quét nhận" tự đúng cho cả 1.310 đơn, không thêm call. ⚠️ `returnDeliveredAt` là cột Lãi/Lỗ thực hiện đang đọc để thu hồi giá vốn (`returnGoodsRecovered`) → ghi sớm hơn ~2 ngày sẽ làm vốn thu hồi sớm hơn ~2 ngày: phải đo trước / sau rồi mới đẩy, hoặc ghi vào cột riêng.
- Chỉ (b) / (c) dùng được: cột hỏi thêm lúc xem trang cho đơn TikTok `BUYER_SHIPPED_ITEM` + Chờ hàng về, đúng khuôn kiện giao thất bại (lô 10 đơn, đệm 10 phút, không lưu DB, không quét nền); 1–2 call / đơn / lượt xem.
- Không nguồn nào dùng được: chỉ sửa câu chữ dòng phụ cho đơn TikTok.

### 18.7 Payload thật (23/11/2026 ~10:40, script chạy trên Render Shell worker sau khi push `3c223147`)

Hai lượt, 10 yêu cầu trả hàng của gian này, đều đang `BUYER_SHIPPED_ITEM`:

| Đơn | Kho | Khách gửi (records `BUYER_SHIPPED`) | `update_time` | Hạn `SELLER_RESPOND_RECEIVE_PACKAGE` | Hạn − `update_time` |
|---|---|---|---|---|---|
| `587267766969206097` (đơn anh báo) | quét 23/11 09:31 | 21/11 16:11:14 | **22/11 09:07:27** | 24/11 09:07:27 | **48 giờ 0 giây** |
| 5 đơn kho quét 22/11 15:16–15:17 | đã quét | 20/11 16:23 → 17:41 | **22/11 14:33:39** (cả 5 cùng giây) | 24/11 14:33:39 | **48 giờ 0 giây** |
| `587272194788983964` | chờ về | 23/11 09:41:17 | 23/11 09:41:23 | 07/12 09:41:17 | ≈ 14 ngày |
| `587228132114859026` | chờ về | 23/11 10:24:41 | 23/11 10:24:45 | 07/12 10:24:41 | ≈ 14 ngày |
| `587089589909947754` | chờ về | 22/11 18:58:10 | 22/11 18:58:10 | 06/12 18:58:10 | 14 ngày |
| `587051148167710016` (khách tự gửi) | chờ về | 20/11 14:40:58 | 20/11 14:41:09 | 04/12 14:40:59 | ≈ 14 ngày |

Kết luận từng nguồn:

- **(a) `seller_next_action_response` — DÙNG ĐƯỢC.** Việc `SELLER_RESPOND_RECEIVE_PACKAGE` có từ lúc khách gửi (hạn = lúc gửi + 14 ngày). Khi hãng giao kiện về shop, sàn cập nhật yêu cầu (không kèm dòng nhật ký nào) và đặt lại hạn = `update_time` + đúng 48 giờ → `update_time` lúc đó là giờ kiện về. 6 / 6 đơn kho đã cầm kiện khớp, 4 / 4 đơn còn chờ không khớp. 5 đơn cùng một giây 14:33:39 rồi kho quét 15:16 = hãng giao một lô, 43 phút sau kho quét.
- **(b) `returns/{id}/records` — KHÔNG có mốc kiện về.** Chỉ có `ORDER_RETURN`, `SELLER_AGGREE_RETURN` (hoặc `SELLER_REJECT_APPLICATION_TIMEOUT_RETURN`), `BUYER_SHIPPED`, `REFUND_SUCCESS`.
- **(c) hành trình đơn `orders/{id}/tracking` — KHÔNG có chặng trả hàng.** Dừng ở "Your package has been delivered. Recipient: Customer" (chiều đi). Chữ trả về là tiếng Anh + `action_code` (50101 giao thành công, 40501 đang giao…), không phải tiếng Việt.
- **Vì sao TikTok ghi "hoàn thành công":** phần lớn yêu cầu có `REFUND_SUCCESS` (role SYSTEM, "Hoàn tất hoàn tiền") chỉ 4–6 giây sau `BUYER_SHIPPED` — sàn hoàn tiền cho khách ngay khi khách gửi kiện (`is_quick_refund`), trong khi `return_status` vẫn `BUYER_SHIPPED_ITEM`.

### 18.8 Đã sửa (23/11/2026) — commit `64563bc2`, ĐÃ LÊN PROD 23/11 ~10:50 (soi ở 18.9)

- `backend/src/integrations/tiktok/returns-sync.ts`: hàm thuần `tiktokReturnParcelArrivedAt` (yêu cầu `BUYER_SHIPPED_ITEM` + hạn `SELLER_RESPOND_RECEIVE_PACKAGE` = `update_time` + 48 giờ ± 1 giờ → mốc = `update_time`); `planTiktokReturnUpdate` ghi `returnDeliveredAt` từ mốc này (một lần, như cũ). Dung sai 1 giờ là số tự chọn — cả 6 mẫu lệch 0 giây; sàn đổi số giờ kiểm hàng thì hàm trả null (giữ hành vi cũ), không báo sai.
- `tiktok/client.ts`: khai `seller_next_action_response`. `lib/return-shipping.ts`: sửa chú thích.
- Không đổi schema, không thêm call sàn, không đổi giao diện: cột Trạng thái vận chuyển, chip lọc "Hoàn thành công", dòng đỏ "Kho chưa quét nhận" đọc `returnDeliveredAt` sẵn.
- **Sau khi lên prod:** lượt quét tầng nhanh (cửa sổ 2 ngày theo `update_time`, 7 ngày khi trùng nhịp giờ) tự ghi mốc cho các kiện về trong 7 ngày gần nhất — không cần chạy bù. Đơn anh báo sẽ ra "Hoàn thành công · Sàn báo 22/11 09:07".
- **Kiểm:** tsc sạch; vitest 6 tệp liên quan 50 / 50 (8 ca mới dùng đúng số payload thật; gồm các tệp chạy trên Postgres local).
- **Ảnh hưởng Lãi/Lỗ thực hiện (đã đọc mã, CHƯA mô phỏng từng chiến dịch quảng cáo):** `returnGoodsRecovered` thu hồi giá vốn khi có `returnDeliveredAt` → với kiện đã về mà kho chưa quét, vốn được ghi thu hồi sớm hơn tối đa ~48 giờ (trước: chờ `_COMPLETE`); số cuối cùng không đổi; cùng nghĩa với Shopee (`LOGISTICS_DELIVERY_DONE`). Kiện kho quét ngay thì không đổi gì. Trần trên nếu MỌI đơn `BUYER_SHIPPED_ITEM` đang chờ đều đã về (thực tế chỉ phần về trong 48 giờ gần nhất): 1.268 đơn / 72 gian, giá vốn phần trả ≈ 71,0 triệu, gian nhiều nhất 277 đơn. Không đổi công thức, không tăng phiên bản sổ.
- **Chưa làm / chưa kiểm:** chưa thấy chạy trên prod; chưa có thông báo "kiện đã về, kho chưa quét"; `REJECT_RECEIVE_PACKAGE` (người bán nhận kiện rồi từ chối) vẫn bị coi là yêu cầu chết như cũ; mẫu chữ "hãng đã trả kiện" của kiện GIAO THẤT BẠI TikTok (mục 12) vẫn chưa đối chiếu — hành trình thật là tiếng Anh + `action_code`, cần một đơn giao thất bại đã về để lấy mã.

### 18.9 Đã lên prod + đã soi (23/11/2026 ~11:00)

Anh: "Commit…" rồi "Push đi" → commit `64563bc2`, push `3c223147..64563bc2`; `/health` backend prod báo bản mới sau ~2 phút. Soi bằng SQL chỉ đọc:

| Lúc | Đơn anh báo — mốc sàn | Gian này: chờ về + đã có mốc / chưa có | Toàn hệ thống: chờ về + đã có mốc |
|---|---|---|---|
| 10:50 (vừa deploy) | trống | 0 / 106 | 1 đơn / 1 gian |
| 10:56 | trống (gian chưa tới lượt) | 0 / 106 | 33 đơn / 9 gian |
| 11:00 | **22/11 09:07:27** | **56 / 54** | 144 đơn / 16 gian (còn tăng theo lượt quét) |

- Mốc của đơn anh báo đúng bằng `update_time` trong payload (18.7).
- 56 mốc của gian: 27 cái ngày 22/11, 29 cái ngày 23/11, cũ nhất 22/11 09:07, **không cái nào quá 49 giờ** — khớp mô hình (quá 48 giờ thì sàn đã đóng yêu cầu). Tức gian này đang có 56 kiện hãng đã giao về mà kho chưa quét nhận; trước bản này cả 56 hiện "Đang hoàn về".
- **CHƯA kiểm:** chưa mở màn Đối soát đơn hoàn của khách để nhìn cột (tài khoản điều hành không có gian) — mới kiểm qua database + test `returnShippingOf`; chưa theo một đơn từ lúc có mốc tới lúc sàn sang `_COMPLETE` để chắc mốc không bị ghi lại; chưa mô phỏng quảng cáo.

## 19. Lưu mốc HÃNG trả kiện giao thất bại (26/11/2026, anh Trung: "Làm lát lưu mốc") — CODE LOCAL, chưa commit / chưa push

**Vì sao.** Mục 12 + 14 để lại giới hạn: kiện giao thất bại mà hãng đã trả chỉ biết lúc hỏi hành trình khi xem trang và KHÔNG lưu, nên chip "Hoàn thành công" (web) / "Ship báo đã hoàn" (app, `docs/MOBILE-NANG-CAP-DOT-3.md` mục 1) không lọc, không đếm được các kiện đó — dòng thì ghi "đã hoàn", bộ lọc lại không ra.

### 19.1 Thiết kế

- **Cột mới `Order.returnCarrierReturnedAt`** (migration `20261126200000_order_return_carrier_returned_at`: thêm cột nullable, lấy khóa có thử lại như mục 17; không chỉ mục, không điền đơn cũ).
- **CỘT RIÊNG, không ghi vào `returnDeliveredAt`:** `returnDeliveredAt` là cột Lãi/Lỗ thực hiện + trigger sổ cái đang đọc (ghi vào đó = đổi lúc thu hồi giá vốn, phải mô phỏng quảng cáo). Cột mới không nằm trong danh sách cột của trigger `order_ledger_on_order_update` → ghi mốc không đánh bẩn sổ; Sổ cái, Lãi/Lỗ, quảng cáo, hạn khiếu nại KHÔNG đọc.
- **Ai ghi:** `getReturnLegForOrders` (services/order-tracking.ts) — đường hỏi hãng có sẵn của `POST /api/warehouse/returns/carrier-status`. Hành trình có mốc "hãng đã trả" → ghi MỘT LẦN (chỉ khi cột trống và đơn còn là kiện giao thất bại đang chờ về). Mốc = giờ hãng ghi; hãng không ghi giờ / giờ hỏng / giờ ở tương lai → lúc Hubsell thấy (`carrierReturnedAtToStore`). Ghi hỏng thì nuốt lỗi, người xem vẫn nhận câu trả lời.
- **Ai đọc:** `returnShippingOf` trả `RETURNED` nguồn mới `"carrier"` khi đơn là kiện giao thất bại có mốc; `returnShippingWhere`: nhóm RETURNED thêm nhánh "giao thất bại + có mốc", nhóm FAILED_DELIVERY thêm điều kiện "chưa có mốc". Mốc sàn (`returnDeliveredAt`) và kho đã nhận vẫn thắng mốc hãng. Mốc còn sót trên đơn đã thành yêu cầu trả hàng của khách thì bị bỏ qua (test có ca này).
- **Hạn khiếu nại KHÔNG đổi:** `complaintDueOf` không truyền mốc hãng (tham số để tùy chọn) → kiện giao thất bại hãng đã trả vẫn "chưa bắt đầu" như trước. Có lấy mốc hãng làm mốc bắt đầu 7 ngày (Shopee) / 40 ngày (TikTok) hay không là việc của `docs/HAN-KHIEU-NAI-DON-HOAN.md`, chưa làm.

### 19.2 Số lệnh gọi sàn — GIẢM, không tăng

- Không có đường gọi mới: vẫn chỉ hỏi khi người dùng xem danh sách (web lô 10 / trang, app ≤ 20 / lượt mở).
- Đơn đã có mốc → trả thẳng từ cột, **thôi hỏi sàn vĩnh viễn**. Trước đây kiện hãng đã trả mà kho chưa quét cứ hết đệm 10 phút là bị hỏi lại mỗi lượt xem.

### 19.3 Giới hạn còn lại

- **Kiện chưa ai mở xem thì chưa có mốc** → vẫn nằm ở nhóm "Giao thất bại". Bộ lọc đủ dần theo các dòng đã hiện (web 100 đơn / trang, app 20 đơn / lượt + "Xem thêm"). Shop vài chục kiện chờ về: xem một lượt là đủ. Shop hàng nghìn kiện (prod 13/11: 7 shop > 500 đơn chờ về): số ở chip "Ship báo đã hoàn" là SỐ ĐÃ BIẾT, không phải số đủ.
- Muốn đủ mà không cần ai xem = phải **quét nền hỏi hành trình** (lát 2, CHƯA làm): mỗi kiện giao thất bại chờ về tốn 1 lệnh gọi / lượt quét. Prod 13/11 có ~2.490 đơn sàn hủy sau bàn giao đang chờ về (con số ở lượt 2 mục 7, chưa đo lại) → quét 4 lượt / ngày ≈ 10.000 lệnh gọi / ngày vào API hành trình, trong lúc Shopee đang trả 429 không báo trần. **⏳ Anh quyết; trước khi làm phải đo lại số đơn + chạy bóng theo cờ.**
- "Đang hoàn về" của kiện giao thất bại không lưu (đổi liên tục, không ai lọc theo).
- Lazada giao thất bại vẫn chưa có API hành trình.

### 19.4 Tệp + kiểm

- Backend: `prisma/schema.prisma`, migration trên, `src/lib/return-shipping.ts`, `src/services/order-tracking.ts`, `src/routes/warehouse.ts` (đọc thêm cột khi đếm chip).
- Web: `frontend/src/lib/api.ts` (nguồn `"carrier"`), `return-shipping-cell.tsx` ("Hãng báo …" từ mốc đã lưu), `returns-filters.tsx` (chú thích chip).
- App: `hubsell-mobile/src/lib/return-shipping.ts`, `useReturnCarrierStatus.ts` (hãng vừa báo đã trả → tải lại số đếm nhóm lọc), `types/api.ts`.
- Test: `return-shipping.test.ts` (+4 ca), `return-shipping-filter-db.test.ts` (+4 ca trên Postgres), `order-tracking.test.ts` (+3 ca chọn mốc), **mới** `services/__tests__/order-tracking-return-leg-db.test.ts` (4 ca: ghi một lần, không ghi đè, đơn có mốc không hỏi lại, ngoài diện không hỏi không ghi) — 32 / 32. Kiểm kiểu backend + web + app sạch. App: 10 / 10.
- Bộ rộng backend: 21 ca đỏ ở 10 tệp → dọn 32 dòng sổ cái mồ côi của các lượt seed 19/11 (`DEMOPL-*`) và 23/11 (`HKN-*`) trên DB LOCAL (bẫy đã ghi) → còn 7 ca ở 5 tệp, đều thuộc nhóm đỏ nền của DB local (`channel-delete-db`, `realized-pnl-ledger-db`, `order-ledger-db`, `ads-rows-ledger-db`) + `reviewer-demo-topup` (chạy riêng thì đạt — ca ngẫu nhiên). Không ca nào thuộc lát này.
- Local (app bản web, hành trình giả): mở tab Đơn hoàn → 3 kiện hãng báo đã trả được ghi mốc → chip "Ship báo đã hoàn" 3 → **6**, "Giao thất bại" 6 → **3**, lọc ra đủ 6 dòng, ba dòng ghi "Hãng báo …" đọc từ cột.
- **CHƯA:** nhìn màn web · dữ liệu sàn thật (mẫu chữ "đã trả kiện" của TikTok vẫn chưa đối chiếu — mục 12) · commit / push. DB local thêm cột bằng `prisma db execute` (lịch sử migration local kẹt P3009 từ 17/09).

### 19.5 Khi lên prod

Migration chỉ thêm một cột nullable (khóa ACCESS EXCLUSIVE chớp mắt trên `Order`, có thử lại 40 lần × 3 giây). Thứ tự an toàn: web bản mới lên trước hay sau backend đều được — web cũ gặp nguồn `"carrier"` chỉ ghi nhầm chữ "Kho nhận" trong vài phút lệch bản; app bản cũ không đọc trường này.

## 20. Anh hỏi 12/12/2026: đơn TikTok `587293641962128754` hiện "Ship báo đã hoàn" — dựa vào đâu? — kiểm 12/12; sửa ở mục 21 (code local 13/12)

**Trả lời.** Không dựa vào hành trình hãng. Nhãn đến từ `Order.returnDeliveredAt`, mà mốc đó được ghi vì yêu cầu trả hàng trên TikTok sang `RETURN_OR_REFUND_REQUEST_COMPLETE` (`tiktok/returns-sync.ts` `isTiktokReturnDelivered`). Với đơn này căn cứ đó SAI: TikTok tự đóng yêu cầu vì hết hạn, không có mốc nào nói kiện đã về shop.

### 20.1 Số thật (SQL chỉ đọc trên prod + `scripts/tiktok-return-leg-probe.ts` chạy trên Shell worker 23:40 12/12, 3 lệnh gọi sàn)

- Hubsell lưu: `returnStatus = AWAITING`, `returnSolution = RETURN_REFUND`, `platformReturnStatus = RETURN_OR_REFUND_REQUEST_COMPLETE`, `returnDeliveredAt = 13:32:14 10/12` (giờ VN), `returnCarrierReturnedAt` trống, `returnComplaintDueAt` trống.
- `returns/search`: một yêu cầu `RETURN_AND_REFUND`, `shipment_type = BUYER_ARRANGE`, `return_method = BUYER_SHIPPED`, hãng J&T Express, `seller_next_action_response` rỗng, `update_time = 13:32:14 10/12`. **`return_tracking_number = 862768044278` trùng mã vận đơn chiều đi của đơn.**
- Nhật ký `records` (5 sự kiện, giờ VN):
  - 25/11 11:36:32 `ORDER_RETURN` (BUYER) — khách gửi yêu cầu trả hàng, ghi chú "Thay đổi màu sắc";
  - 26/11 11:36:34 `SELLER_REJECT_APPLICATION_TIMEOUT_RETURN` (SYSTEM) — sàn tự duyệt vì người bán không xem xét trong hạn;
  - 26/11 13:32:03 `BUYER_SHIPPED` (BUYER) — khách khai đã gửi kiện;
  - 10/12 13:32:04 `SELLER_REJECT_RECEIVE_TIMEOUT` (SYSTEM) — đúng 14 ngày sau, sàn tự duyệt hoàn tiền vì người bán không phản hồi;
  - 10/12 13:32:07 `REFUND_SUCCESS` (SYSTEM).
- Hành trình đơn (`orders/{id}/tracking`): 12 mốc, mốc cuối 24/11 15:24 "Your package has been delivered"; không có mốc chiều hoàn nào.

### 20.2 Kết luận

- Giả định trong mã "yêu cầu TRẢ HÀNG chỉ sang SUCCESS / COMPLETE sau khi kiện đã về seller" (đối chiếu một ca 16/09) **không đúng cho ca sàn tự đóng khi hết hạn "khách gửi + 14 ngày"**. Dấu phân biệt trong nhật ký: sự kiện `SELLER_REJECT_RECEIVE_TIMEOUT` ngay trước `REFUND_SUCCESS`. Trên `returns/search` (lượt quét thường đọc) không có trường nào nói khác đi — chỉ suy được gián tiếp: đơn chưa từng có mốc 48 giờ kiểm hàng (mục 18) trước khi sang COMPLETE.
- Hệ quả ngoài nhãn: `returnGoodsRecovered` (`lib/pnl-formula.ts`) coi `RETURN_REFUND` + `returnDeliveredAt` là hàng đã về → **Lãi/Lỗ đang thu hồi giá vốn cho đơn này** dù kho chưa cầm kiện. Đúng ra là "đang chờ hàng về: shop vẫn gánh".
- CHƯA biết: kiện có thật sự được gửi không (mã hoàn trùng mã chiều đi — chưa rõ là bình thường với `BUYER_ARRANGE` hay khách khai mã cũ); bao nhiêu đơn khác cùng ca trên prod (chưa đếm — câu đếm phải đi qua chỉ mục, không quét cả `Order`); Shopee / Lazada có ca tương tự không.

### 20.3 Hướng sửa — đã code local 13/12, xem mục 21

- Khi yêu cầu sang COMPLETE mà đơn CHƯA có mốc kiện về: hỏi `returns/{id}/records` một lần (1 lệnh gọi cho mỗi đơn rơi vào ca này), thấy `SELLER_REJECT_RECEIVE_TIMEOUT` thì không ghi `returnDeliveredAt`; dòng hiện "Sàn đã hoàn tiền cho khách · chưa có mốc kiện về".
- Đụng `returnDeliveredAt` = đụng Lãi/Lỗ + sổ cái → phải đếm số đơn dính và mô phỏng quảng cáo trước / sau trước khi push.

### 20.4 Đếm đơn dính (đêm 12/12/2026 ~23:50 → 00:00 13/12, anh Trung: "Đếm đơn dính trước") — SQL chỉ đọc + 15 đơn mẫu qua `tiktok-return-leg-probe.ts` (~39 lệnh gọi sàn, 6 gian)

**Tập gốc** (đi qua `Order_return_complaint_due_idx` + `Order_return_awaiting_idx`, đã EXPLAIN trước): đơn TikTok `returnStatus = AWAITING`, `returnSolution = RETURN_REFUND`, có `returnDeliveredAt`.

| Nhóm | Số đơn |
|---|---|
| Tổng (198 gian, mốc cũ nhất 18/09) | 18.565 |
| Yêu cầu còn mở `BUYER_SHIPPED_ITEM`, mốc theo hạn 48 giờ (mục 18) | 875 |
| Yêu cầu đã đóng (`_COMPLETE` 17.686 + `_SUCCESS` 4) | 17.690 |
| · đã đóng, từng có hạn 48 giờ | 3.936 |
| · đã đóng, CHƯA từng có hạn 48 giờ (mốc ghi lúc sàn đóng) | 13.754 (từ 26/11: 2.064) |
| · · trong đó không có mã vận đơn hoàn | 74 |
| · · trong đó mã vận đơn hoàn trùng mã chiều đi | 4 (4 gian) |
| · · trong đó mốc cách lúc khách yêu cầu ≥ 14 ngày | 359 (từ 26/11: 105) |

**Đối chiếu nhật ký `records` của 15 đơn mẫu → ba ca khác nhau, không phải một:**

- **Ca A — sàn tự đóng vì hết hạn, không có mốc kiện về** (`SELLER_REJECT_RECEIVE_TIMEOUT`): chỉ đơn anh hỏi. Trong 4 đơn "mã hoàn trùng mã đi" (đều `BUYER_ARRANGE`): 1 ca A, 2 đơn người bán bấm đã nhận (`SELLER_CONFIRM_RECEIVE` — kiện về thật, gian không quét), 1 đơn người bán từ chối nhận rồi sàn xử cho khách (`ARBITRATION_SUPPORT_BUYER_CONFIRM_RECEIVE`). **Không đếm được ca A từ database:** phép lọc "≥ 14 ngày, chưa từng có hạn 48 giờ" em thử thì 6 / 6 đơn mẫu (2 gian) đều KHÔNG phải ca A mà là ca C.
- **Ca B — người bán hoàn tiền thẳng, không có kiện nào về** (`DIRECT_REFUND` role SELLER → `REFUND_SUCCESS`, yêu cầu vẫn là `RETURN_AND_REFUND`, không có mã vận đơn hoàn): 4 / 4 đơn mẫu của nhóm 74 đơn (mới soi MỘT gian). Hubsell đang ghi mốc kiện về, hiện "Ship báo đã hoàn", cắm Chờ hàng về vĩnh viễn và **thu hồi giá vốn** — trong khi khách giữ hàng (đúng luật 02/10 phải mất nguyên giá vốn như `REFUND_ONLY`). Đây là ca sai rõ nhất và đếm được: **74 đơn** đang Chờ hàng về (chưa tính đơn quét bù lịch sử có mốc mà `returnStatus = NONE` — không có chỉ mục để đếm).
- **Ca C — sàn tự gom kiện (`shipment_type = PLATFORM`, PICKUP / DROP_OFF), hoàn tiền ngay lúc khách giao kiện:** `BUYER_SHIPPED` → `REFUND_SUCCESS` (cách vài giây) → 3–5 ngày sau `SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT` → yêu cầu sang `_COMPLETE` đúng **12 ngày sau lúc hoàn tiền** (7 / 7 đơn mẫu khớp tới giây). Trong 12 ngày đó trạng thái sàn vẫn là `BUYER_SHIPPED_ITEM` và dấu hạn 48 giờ của mục 18 KHÔNG bật → Hubsell hiện "Đang hoàn về" tới ngày 12 rồi mới ghi mốc, mốc = lúc sàn đóng chứ không phải lúc kiện về. Em hiểu tên sự kiện `…_DELIVERED_TIMEOUT` là "kiện đã giao về, hết hạn người bán từ chối" — CHƯA đối chiếu với hành trình hãng. Nếu đúng: nhãn của ca này đúng về nội dung nhưng trễ khoảng 7–9 ngày, mốc giờ sai. Hiện có 2.340 đơn `BUYER_SHIPPED_ITEM` chưa có mốc — không biết bao nhiêu trong đó kiện đã về.

**Chưa làm / chưa biết:** đếm chính xác ca A (cần hỏi `records` từng đơn: 359 đơn ≥ 14 ngày ≈ 370 lệnh gọi, hoặc cả 13.754 đơn); ca B ở các gian khác; tiền giá vốn đang thu hồi oan của 74 đơn; đơn quét bù lịch sử; Shopee / Lazada. Log tạm trên worker đã xóa.

## 21. Sửa ba ca "yêu cầu trả hàng đóng ≠ kiện đã về" (13/12/2026 ~00:00–00:30, anh Trung: "Sửa hết các ca chưa đúng") — PUSH Ở CHẾ ĐỘ CHẠY BÓNG (anh: "Push chạy bóng và đặt lịch soi lại"), CHƯA BẬT, chưa sửa dữ liệu cũ

### 21.1 Dữ liệu thật lấy thêm trước khi sửa (SQL chỉ đọc + probe trên Shell worker, ~12 lệnh gọi sàn, log tạm đã xóa)

- **Đính chính ca C của mục 20.4.** Em viết "dấu hạn 48 giờ không bật → mốc trễ 7–9 ngày" như một lỗi của lượt quét đang chạy — SAI. Từ 26/11 có 5.456 yêu cầu đã đóng trên đơn Chờ hàng về: **3.391 đơn đã có mốc 48 giờ đúng lúc kiện về** (cách dò của mục 18 chạy tốt); 2.065 đơn mốc ghi lúc sàn đóng, trong đó **1.828 đơn thuộc gian nối Hubsell SAU ngày khách mở yêu cầu** (Hubsell thấy yêu cầu lần đầu khi nó đã đóng), 11 đơn yêu cầu mở trước 21/11, còn 226 đơn (25 không có mã vận đơn hoàn, 192 đóng trong < 3 ngày, 8 đóng sau ≥ 12 ngày). Tức ca C chủ yếu là "lần đầu thấy đã đóng" ở gian mới nối, không phải lỗi dò.
- **Mốc kiện về suy được từ nhật ký — đã đối chiếu với mốc 48 giờ đã lưu** (gian `cmw5zjwem0xj5kx3r493hhm77`, 3 đơn): `587545567833588832` mốc đã lưu 07/12 15:08:19, sự kiện `SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT` 09/12 15:08:19 — **đúng +48 giờ tới giây**; `587497373472622188` mốc 07/12 15:08:19, `SELLER_CONFIRM_RECEIVE` 07/12 18:09:53; `587541539433711080` mốc 07/12 17:57:19, `SELLER_CONFIRM_RECEIVE` 07/12 18:09:12 (người bán bấm nhận sau lúc kiện về 3 giờ / 12 phút).
- **Ca B không nhận ra được từ `returns/search`:** 2 đơn `DIRECT_REFUND` cùng gian — `587412482890892513` không có hãng / mã / `shipment_type`; `587457791331959899` lại có `return_method = PLATFORM_SHIPPED`, hãng Viettel Post, `DROP_OFF`, chỉ thiếu mã vận đơn. Chỉ nhật ký `records` phân biệt chắc.
- Trạng thái đơn TikTok Chờ hàng về + trả hàng trên prod: `CANCELLED_AFTER_SHIP` 5.505; `BUYER_SHIPPED_ITEM` 2.340 chưa mốc + 875 có mốc; `AWAITING_BUYER_SHIP` 861; `PENDING` 18; **0 đơn đã đóng mà chưa có mốc** (cần cho luật "đã đóng + không mốc = đã quyết" ở 21.2 không đụng đơn cũ).

### 21.2 Thiết kế

- **Hỏi `GET returns/{return_id}/records` MỘT lần, đúng lúc yêu cầu trả hàng vừa đóng** (`tiktokReturnClosureToAsk`): yêu cầu mới nhất còn sống là trả hàng, trạng thái sàn `_COMPLETE` / `_SUCCESS`, trạng thái ĐÃ LƯU chưa phải "đã đóng", đơn chưa có `returnDeliveredAt`, kho chưa cầm kiện. Đơn đã có mốc 48 giờ không hỏi. Áp cho cả ba đường ghi (quét cửa sổ, webhook theo mã đơn, quét bù lịch sử) vì cùng đi qua `applyTiktokReturnGroups`.
- **Phân loại** (`classifyTiktokReturnClosure`, hàm thuần, theo thứ tự):
  1. có `SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT` hoặc `SELLER_CONFIRM_RECEIVE` → **kiện về thật**, mốc = (giờ sự kiện hết hạn − 48 giờ) hoặc giờ người bán bấm nhận, lấy mốc sớm hơn;
  2. có `DIRECT_REFUND` mà KHÔNG có `BUYER_SHIPPED` → **khách giữ hàng**: ghi `returnSolution = REFUND_ONLY` → đi đúng đường "chỉ hoàn tiền" sẵn có (hạ cờ Chờ hàng về, không mốc, số lượng trả về 0, Lãi/Lỗ mất nguyên giá vốn);
  3. `DIRECT_REFUND` sau khi khách đã gửi, hoặc `SELLER_REJECT_RECEIVE_TIMEOUT` → **không có căn cứ kiện về**: KHÔNG ghi mốc, đơn giữ Chờ hàng về tới khi kho quét;
  4. còn lại (trọng tài, sự kiện lạ, nhật ký rỗng) → ghi `update_time` như trước — thà giữ cách cũ còn hơn đoán.
- **Không thêm cột, không migration.** Quyết định lúc đóng nằm ngay trong `returnSolution` / `returnDeliveredAt`; lượt sau thấy trạng thái đã lưu là "đã đóng" thì không hỏi lại và không ghi đè (đã đóng + không mốc + kho chưa cầm = không ghi bù bằng `update_time`; đã đóng + `REFUND_ONLY` = không lật về "hàng về"). Kho quét nhận thì luật cũ chạy như trước.
- **Lỗi / trần:** đọc nhật ký lỗi mà yêu cầu vừa đổi trong 24 giờ → bỏ qua cả đơn lượt này, lượt sau hỏi lại (quét bù không đóng mốc `returnLookupAt` cho đơn đó); cũ hơn 24 giờ → ghi như cũ. Sàn báo quá tải / cổng hoãn → ném ra cho tầng gọi như các lệnh khác. Trần **60 lần hỏi mỗi lượt mỗi gian** (`TIKTOK_RETURN_CLOSURE_MAX_PER_SWEEP`, số TỰ CHỌN), đơn thừa để lượt sau; quét bù hết trần thì dừng lượt.
- **Công tắc `TIKTOK_RETURN_CLOSURE_CHECK`:** không đặt = **CHẠY BÓNG (mặc định)** — có hỏi, ghi log quyết định, dữ liệu ghi y như trước 13/12 · `on` / `1` = bật thật · `0` / `off` = tắt hẳn, không hỏi. Bật / tắt chỉ cần đặt env, không deploy mã.
- **Chạy bóng không đổi gì ở việc ghi:** hết trần / sàn lỗi / sàn quá tải → thôi hỏi, đơn vẫn ghi ngay như cũ (không hoãn đơn, không ném lỗi ra tầng gọi). Mỗi quyết định in một dòng `[TikTok][closure-shadow] don <mã> yeu cau <id>: <loại>`; loại `ARRIVED` in kèm mốc theo nhật ký + mốc cách cũ; loại `UNKNOWN` in kèm chuỗi tên sự kiện.

### 21.3 Số lệnh gọi sàn thêm

- 1 lệnh `records` cho mỗi yêu cầu trả hàng vừa đóng mà đơn chưa có mốc. Theo số prod 26/11 → 12/12 (17 ngày, chỉ tính đơn Chờ hàng về): 2.065 yêu cầu ≈ **120 lệnh / ngày toàn hệ thống**, trong đó gian đã nối từ trước chỉ ≈ 13 lệnh / ngày (226 đơn); phần còn lại dồn vào tuần đầu của gian mới nối, đã có trần 60 / lượt / gian.
- CHƯA đếm: đơn quét bù lịch sử (`returnStatus = NONE`) — mỗi đơn có yêu cầu trả hàng đã đóng thêm 1 lệnh, một lần.

### 21.4 Tệp + kiểm

- `backend/src/integrations/tiktok/client.ts` — `getReturnRecords`, `TikTokReturnRecord`.
- `backend/src/integrations/tiktok/returns-sync.ts` — `classifyTiktokReturnClosure`, `tiktokReturnClosureToAsk`, `tiktokReturnClosureMode`, `planTiktokReturnUpdate` nhận `closures` / `recheckClosed`, `applyTiktokReturnGroups` hỏi records + trần + chạy bóng, `recheckTiktokClosedReturns` (xét lại đơn cũ).
- `backend/src/workers/order-auto-sync.ts` — thêm số đọc nhật ký vào hai dòng log.
- `backend/scripts/tiktok-return-closure-recheck.ts` — xét lại đơn CŨ: `--dem` (đếm theo gian, 0 lệnh gọi sàn) · `<channelId> [--nhom khong-ma|tu-14-ngay|tat-ca] [--limit N]` · `<channelId> --don <mã,…>`; **mặc định chỉ xem**, in từng đơn sẽ đổi gì + giá vốn thôi được thu hồi; `--apply` mới ghi. Mỗi lô 20 đơn = 1 lệnh `returns/search` + tối đa 20 lệnh `records`.
- Test: `tiktok-returns-sync.test.ts` thêm 16 ca thuần (nhật ký dùng đúng số payload thật của 4 đơn); `tiktok-returns-closure-db.test.ts` (mới, 9 ca trên DB dev: hỏi đúng một lần, lượt sau không hỏi lại / không lật quyết định, sàn lỗi, trần, quét bù, công tắc tắt, **chạy bóng ghi y như cũ kể cả khi sàn lỗi / hết trần**, xét lại đơn cũ chỉ xem / có ghi); hai tệp test DB cũ giả `getReturnRecords` rỗng (= ghi như cũ) nên kỳ vọng cũ giữ nguyên.
- Đã chạy local: `tsc` + `npm run build` backend sạch; `vitest run return tiktok` — 51 tệp, 653 ca xanh. Script chạy thử trên DB dev (`--dem`, ba nhóm trên một gian TikTok dev — 0 ứng viên nên CHƯA đi hết đường in từng đơn; phần xét lại đã qua test DB).

### 21.5 Chưa làm / giới hạn — ⏳ chờ anh

- **Chưa bật thật** — đang chạy bóng, xem 21.6.
- **Chưa mô phỏng quảng cáo trước / sau** — bắt buộc trước khi push vì đơn "không có căn cứ kiện về" / "khách giữ hàng" thôi được thu hồi giá vốn → lãi các đơn đó giảm (đúng), điểm hòa vốn chiến dịch có thể nhích.
- **Dữ liệu cũ chưa sửa:** 74 đơn không mã vận đơn hoàn + 359 đơn ≥ 14 ngày (≈ 433 lệnh `records` + ~25 lệnh `returns/search`), hoặc cả 13.754 đơn. Script phải lên prod mới chạy được; chạy chỉ xem trước, `--apply` chờ anh duyệt.
- **Nhãn trên app cho đơn "sàn tự đóng, không rõ kiện":** sau khi sửa đơn hiện lại **"Đang hoàn về"** (có mã vận đơn hoàn, sàn chưa báo về) — không còn báo oan "Ship báo đã hoàn", nhưng cũng chưa nói được "sàn đã hoàn tiền cho khách, không có mốc kiện về". Thêm nhãn riêng là đụng web + app + bộ lọc — em chưa làm, chờ anh chốt.
- Luật 3 nhánh "`DIRECT_REFUND` sau khi khách đã gửi" chưa có đơn mẫu thật (em chọn hướng an toàn: không ghi mốc, không hạ cờ). `…_DELIVERED_TIMEOUT − 48 giờ` mới khớp tới giây trên 1 đơn có mốc đã lưu.
- Ca hiếm chưa xử lý: đơn có HAI yêu cầu trả hàng, yêu cầu đầu đã đóng không mốc, yêu cầu thứ hai mở rồi đóng trọn giữa hai lượt quét → không hỏi nhật ký yêu cầu thứ hai, không ghi mốc.
- Gian mới nối vẫn bị cắm Chờ hàng về cho kiện đã nhận từ trước khi dùng Hubsell (1.828 đơn từ 26/11) — giờ mốc sẽ đúng giờ kiện về, còn việc có nên cắm cờ hay không em chưa đụng.
- Shopee / Lazada chưa kiểm ca tương tự.

### 21.6 Chạy bóng trên prod (anh Trung 13/12 ~00:25: "Push chạy bóng và đặt lịch soi lại")

- **Bao lâu:** đo theo số quyết định, không theo đồng hồ — dừng khi log có khoảng 100 dòng `[closure-shadow]` và không có lỗi gọi sàn, tối đa 3 ngày (mốc 100 và 3 ngày là số em TỰ CHỌN; căn cứ: ≈ 120 yêu cầu cần hỏi / ngày, nhưng chỉ ≈ 13 / ngày đến từ gian đã nối từ trước). Không kéo dài vì mỗi ngày chạy bóng là ≈ 120 đơn nữa bị ghi mốc theo cách cũ, sau phải xét lại bằng script.
- **Soi gì:** (1) lệnh `records` có chạy ổn không (dòng `LOI doc nhat ky`); (2) số lệnh / ngày có đúng cỡ 120 không; (3) tỷ lệ từng loại, nhất là `UNKNOWN` — đọc chuỗi sự kiện xem có mẫu nào đáng thêm luật; (4) với `ARRIVED`: mốc theo nhật ký lệch mốc cách cũ bao nhiêu.
- **Chạy bóng KHÔNG bắt được ca "sàn tự đóng vì hết hạn"** (quá hiếm) — ca đó + ca hoàn tiền thẳng kiểm bằng `scripts/tiktok-return-closure-recheck.ts` chỉ xem trên 74 + 359 đơn cũ.
- **Trước khi bật** (`TIKTOK_RETURN_CLOSURE_CHECK=on` trên CẢ web lẫn worker — webhook đơn hoàn chạy ở web): soi log đạt + chạy script chỉ xem lấy danh sách đơn cũ sẽ đổi + **mô phỏng quảng cáo trước / sau** + anh duyệt.
- **Đã lên prod:** commit `8404c123`, push 00:29:33 13/12; web `/health` = `8404c123` lúc 00:31:28; worker `hubsell-worker-sg` "Deploy live for 8404c12" 00:31 (trang Events). Không đặt env nào → cả hai đang chạy bóng. Tìm `closure-shadow` trong log worker lúc 00:37: **chưa có dòng nào** (mới 6 phút, ước tính ≈ 5 dòng / giờ) — tức CHƯA thấy tận mắt lệnh `records` chạy trên prod.
- **Lịch soi lại:** tác vụ hẹn giờ `hubsell-soi-chay-bong-don-hoan-tiktok` chạy MỘT lần 09:00 14/12/2026 (chỉ đọc log Render, đếm theo loại, ghi kết quả vào đây + PROGRESS + memory, không commit). Chỉ chạy khi app Claude đang mở; nếu chưa đủ 100 quyết định thì phải hẹn lại.

### 21.7 Chạy CHỈ XEM nhóm 74 đơn không có mã vận đơn hoàn (13/12/2026 ~00:38–00:41, anh Trung: "Chạy 74 đơn") — không ghi gì; log tạm trên worker đã xóa

- Cách chạy: Shell worker bản `8404c12`; `tiktok-return-closure-recheck.ts --dem` (0 lệnh gọi sàn) rồi lặp `<channelId> --nhom khong-ma --limit 20` cho từng gian có đơn.
- `--dem` khớp số 12/12: 13.755 đơn đã đóng chưa từng có hạn 48 giờ ở 189 gian; **74 đơn không mã vận đơn hoàn nằm ở 29 gian**; 359 đơn đóng sau ≥ 14 ngày.
- **Kết quả 68 / 74 đơn (25 gian):**

| Loại | Số đơn | Bản bật sẽ làm gì |
|---|---|---|
| Người bán hoàn tiền thẳng (`DIRECT_REFUND`, khách chưa gửi) | 64 | Hạ cờ Chờ hàng về, gỡ mốc kiện về, thôi thu hồi giá vốn |
| Hoàn tiền MỘT PHẦN, khách giữ hàng (bản đang chạy xếp vào "không phân loại được") | 4 | Bản `8404c123`: giữ nguyên như cũ. Sau luật mới (dưới): như dòng trên |
| Kiện về thật / sàn tự đóng hết hạn | 0 | — |

- **6 đơn ở 4 gian không hỏi được:** phiên ủy quyền TikTok của gian đã hết hạn (`refresh_token`) — phải chờ chủ gian nối lại.
- **Giá vốn đang được thu hồi oan của 64 đơn: 1.482.310 đ** (cộng `costPriceAtSale` × số lượng; đơn chưa khai giá vốn tính 0). Chưa tính 4 đơn hoàn một phần + 6 đơn chưa hỏi được.
- Lệnh gọi sàn: 50 `returns/search` + 68 `records`, cộng 12 lệnh của `tiktok-return-leg-probe.ts` để đọc nhật ký 4 đơn lạ ≈ **130 lệnh**. 0 dòng ghi (`CO GHI` = 0).
- **Ca thứ tư — hoàn tiền một phần** (4 / 4 đơn lạ, 4 gian): `ORDER_RETURN` → (`SELLER_AGGREE_RETURN`) → người bán đề nghị hoàn một phần → khách chấp nhận → `REFUND_SUCCESS`; không có `BUYER_SHIPPED`. Hai bước đề nghị / chấp nhận **không có tên sự kiện** trong nhật ký (`event` trống) nên không nhận bằng nhật ký được; `returns/search` lại có dấu rõ: `seller_proposed_return_type = "PARTIAL_REFUND"`, `partial_refund = { amount, currency }`, `buyer_rejected_partial_refund = false`. Số tiền hoàn một phần: 52.620 đ / 72.680 đ / 240.000 đ / 2.902.500 đ.
- **Luật mới — code 00:42, anh Trung ~00:50: "Đưa lên chạy bóng" → commit + push riêng (vẫn chạy bóng, chưa bật):** `isTiktokPartialRefundAccepted` + `classifyTiktokReturnClosure(records, request)`: yêu cầu mang ba dấu trên VÀ nhật ký không có `BUYER_SHIPPED` → khách giữ hàng (`REFUND_ONLY`). Khách đã gửi kiện rồi mới thỏa thuận → vẫn "không phân loại được" (không đoán). Test: thêm 1 ca thuần (payload thật đơn `587297146462897221`) + 1 ca DB; `tsc` + `npm run build` sạch, `vitest run return tiktok` 51 tệp / 655 ca xanh. Bản chạy bóng `8404c123` (00:31 → lúc bản mới lên) chưa có luật này → log trong khoảng đó in các đơn hoàn một phần là `UNKNOWN` kèm chuỗi sự kiện có dấu `?`.
- **Chưa làm:** nhóm 359 đơn ≥ 14 ngày (≈ 359 lệnh `records` + ~200 lệnh `returns/search`); `--apply` cho 64 đơn; mô phỏng quảng cáo trước / sau cho các gian có 64 đơn này.
- **Đã lên prod (vẫn chạy bóng):** commit `84fc312d`, push 00:45:13 13/12; web `/health` = `84fc312d` lúc 00:47:21; worker hiện `84fc312` Live lúc 00:50. Tìm `closure-shadow` trong log worker 1 giờ gần nhất lúc 00:50: **vẫn chưa có dòng nào** (19 phút từ bản đầu) — chưa thấy tận mắt lệnh `records` chạy trên prod, và chưa loại trừ được khả năng ô tìm của Render không khớp từ có dấu gạch. Tác vụ soi 09:00 14/12 đã được dặn thử thêm `closure` / `shadow` và kiểm lượt quét có chạy không.

### 21.8 Soi log chạy bóng (tác vụ hẹn giờ, 14/12/2026 ~09:50) — CHỈ ĐỌC log Render qua Chrome, 0 lệnh gọi sàn, không đổi env, không commit

**Cách đếm:** trang Logs của Render, khoảng "Last 2 days" (phủ từ ~09:48 12/12, tức trọn từ lúc bản `8404c123` lên 00:31 13/12), ô tìm `closure-shadow`. Danh sách nạp hết (cuộn lên tới dòng đầu), đếm từng dòng trên cây trợ năng của trang (giờ + loại) và đọc mốc theo nhật ký / mốc cách cũ / `carrier`–`seller` trên ảnh chụp từng màn. Dòng lỗi cũng mang chữ `closure-shadow` (`…: LOI doc nhat ky — …`, xem `returns-sync.ts`) nên lần tìm này gom cả lỗi; tìm riêng `LOI doc nhat ky` → không có dòng nào. Lệch mốc tính bằng script tạm trong scratchpad trên 106 cặp số chép từ ảnh.

**Lần soi 00:37 / 00:50 13/12 không thấy dòng nào là vì CHƯA có — không phải ô tìm hỏng:** dòng đầu tiên lúc **03:09:37 13/12**, từ 00:31 tới đó không có quyết định nào.

| | Worker | Web (`hubsell-backend-sg`) |
|---|---|---|
| Tổng quyết định | **127** | **0** (tìm `closure-shadow` và `closure` trong Application logs 2 ngày; ô tìm web chạy bình thường — tìm `Webhook TikTok` ra dòng) |
| `ARRIVED (carrier)` — mốc = sự kiện `…_DELIVERED_TIMEOUT` − 48 giờ | 106 | — |
| `ARRIVED (seller)` — người bán bấm nhận | 18 | — |
| `KEPT_BY_BUYER` | 1 (12:47 13/12, sau bản `84fc312d`; dòng log không nói hoàn tiền thẳng hay hoàn một phần) | — |
| `NO_ARRIVAL` | 0 | — |
| `UNKNOWN` | 2 | — |
| `LOI doc nhat ky` | **0** (không có lỗi quá tải / 429) | — |

- **Theo ngày:** 13/12 (00:31 → 24:00) **124** quyết định — khớp cỡ ước tính 120 / ngày; nhưng dồn vào ban ngày: 00:31–09:00 chỉ 1, 09:00–23:00 có 123. 14/12 00:00 → 09:48: **3** (cùng giây 07:25:48). Worker đổi phiên bản chạy từ `[s79kt]` (4 dòng đầu, tới 10:14) sang `[k58rv]` (từ 10:22) — em không tra vì sao (khởi động lại / dời máy), không ảnh hưởng đếm.
- **`UNKNOWN` — 1 chuỗi, 2 lần (05:43 và 20:35 13/12):** `ORDER_RETURN > SELLER_AGGREE_RETURN > BUYER_SHIPPED > SELLER_REJECT_RECEIVE > BUYER_SUBMIT_ARBITRATION_AFTER_SELLER_REJECT_RECEIVE > ARBITRATION_SUPPORT_BUYER_CONFIRM_RECEIVE > REFUND_SUCCESS` — người bán từ chối nhận kiện (thường là kiện ĐÃ về nhưng sai / thiếu hàng), khách khiếu nại, trọng tài xử khách thắng → hoàn tiền. Đúng nhánh 4 của 21.2 ("trọng tài → ghi như cũ"). Em **chưa đề xuất thêm luật**: chuỗi này nhiều khả năng kiện đã về shop nhưng nhật ký không có giờ kiện về, chỉ 2 / 127, và quyết định "thu hồi giá vốn hay không" cho hàng bị tranh chấp là chuyện nghiệp vụ — chờ anh. Không có chuỗi nào chứa bước `?` (không còn đơn hoàn một phần bị xếp `UNKNOWN` — bản `8404c123` chạy 00:31–00:47 không có quyết định nào).
- **`ARRIVED (carrier)` — mốc theo nhật ký lệch mốc cách cũ (cách cũ − nhật ký), 106 đơn:** nhỏ nhất **2,00 ngày** (1 đơn, cách cũ đúng bằng giờ sự kiện hết hạn = kiện về + 48 giờ), lớn nhất **12,2 ngày**, trung vị **10,3 ngày**; theo số ngày nguyên: 8 ngày 2 · 9 ngày 31 · 10 ngày 43 · 11 ngày 27 · 12 ngày 2. Tức **mọi** mốc cách cũ của nhóm này đều ghi trễ, 101 / 106 trễ 9–11 ngày (mốc cách cũ đều rơi vào 13/12, mốc theo nhật ký rơi vào 01–05/12).
- **Điểm lạ cần biết trước khi bật — mốc `carrier` dồn vào vài giây cố định:** 98 / 106 mốc rơi đúng 6 giờ-giây: `03/12 01:33:20Z` 35 đơn, `04/12 02:01:16Z` 28, `02/12 02:35:27Z` 9, `02/12 02:08:14–15Z` 16, `02/12 12:13:35Z` 3, `01/12 07:58:56Z` 2. Nhiều gian khác nhau mà trùng tới giây → gần như chắc sự kiện `SELLER_REJECT_RECEIVE_DELIVERED_TIMEOUT` do TikTok chạy theo MẺ, nên "giờ sự kiện − 48 giờ" là giờ mẻ − 48 giờ, KHÔNG phải giờ kiện về chính xác (sai số có thể tới vài chục giờ). Mục 21.1 mới đối chiếu khớp tới giây trên 1 đơn. Vẫn gần sự thật hơn cách cũ (trễ 9–11 ngày) rất nhiều, nhưng không nên nói với khách là "giờ kiện về".
- **`ARRIVED (seller)`, 18 đơn:** 14 đơn lệch 0 (≤ 1 giây — cách cũ cũng lấy đúng lúc người bán bấm nhận); 4 đơn lệch 8,2 / 10,0 / 11,9 / 12,0 ngày (2 đơn cuối lúc 07:25:48 14/12, mốc theo nhật ký 24/10 và 12/11 — đơn cũ đi qua lượt quét bù lịch sử).

**Kết luận theo điều kiện dừng (21.6): ĐỦ** — 127 quyết định (≥ ~100) và 0 lỗi gọi sàn, trong 1,4 ngày (trước hạn 16/12). Lệnh `records` chạy ổn trên prod, đúng cỡ số lệnh ước tính. Hai điều chạy bóng KHÔNG trả lời được: (a) không gặp ca `NO_ARRIVAL` nào (sàn tự đóng hết hạn) — vẫn phải kiểm bằng script chỉ xem trên nhóm 359 đơn; (b) web chưa ra quyết định nào (webhook chưa gặp yêu cầu vừa đóng) — chưa thấy đường web chạy thật.

**Việc tiếp theo trước khi bật (không đổi — chờ anh):** chạy chỉ xem nhóm 359 đơn ≥ 14 ngày; mô phỏng quảng cáo trước / sau; anh duyệt; đặt `TIKTOK_RETURN_CLOSURE_CHECK=on` trên CẢ web lẫn worker. Nên chốt thêm: có ghi mốc `carrier` theo "giờ mẻ − 48 giờ" như hiện thiết kế không (điểm lạ ở trên).

**Ngoài phạm vi, chỉ ghi lại (21.8):** lúc tìm `Webhook TikTok` trên web thấy loạt dòng đỏ `[Webhook TikTok] Không ghi được vào hàng đợi bền: PrismaClientKnownRequestError: Transaction API error: Unable to start a transaction in the given time.` lúc ~09:03 và ~09:20–09:31 14/12. Em chưa đếm, chưa tra — việc chỉ đọc log đơn hoàn không bao gồm.

### 21.9 Chạy CHỈ XEM nhóm "sàn đóng sau ≥ 14 ngày" (sáng 14/12/2026, anh Trung: "Em chạy đi") — không ghi gì; log tạm trên worker đã xóa

- **Cách chạy:** Shell worker (`[k58rv]`, bản `84fc312`); `tiktok-return-closure-recheck.ts --dem` (0 lệnh gọi sàn) → **362 đơn ở 61 gian** (số 13/12 là 359; tất cả 13.881, không mã 75). Rồi một vòng lặp `<channelId> --nhom tu-14-ngay --limit 100` cho từng gian (gian nhiều nhất 71 đơn nên một lượt đủ), chạy nền, ra tệp `/tmp`, đếm bằng `grep` / `node -e`. KHÔNG `--apply`.
- **Lệnh gọi sàn:** 124 `returns/search` + 319 `records` = **443 lệnh**; 0 đơn "chưa hỏi được", 0 lô đọc dở. 0 dòng ghi.
- **Kết quả 319 / 362 đơn (54 gian):**

| Loại | Số đơn | Bản bật sẽ làm gì |
|---|---|---|
| Kiện về thật — theo hãng (`…_DELIVERED_TIMEOUT` − 48 giờ) | 186 | Dời mốc kiện về sớm lên |
| Kiện về thật — người bán bấm nhận | 56 | Dời mốc kiện về |
| **Sàn tự đóng hết hạn, không có căn cứ kiện về (`NO_ARRIVAL`)** | **72** (29 gian) | Gỡ mốc, giữ Chờ hàng về, thôi thu hồi giá vốn |
| Khách giữ hàng | 0 | — |
| Không phân loại được | 5 | Giữ nguyên (script không in chuỗi sự kiện) |

- **Giá vốn đang được thu hồi oan của 72 đơn `NO_ARRIVAL`: 3.001.979 đ** (cùng cách tính 21.7; đơn chưa khai giá vốn tính 0). Đây là lần ĐẦU thấy ca A có số đếm được — chạy bóng 21.8 không gặp ca nào.
- **43 đơn ở 7 gian không hỏi được:** 6 gian phiên ủy quyền TikTok hết hạn (`refresh_token`), 1 gian TikTok báo `36004006 authorization is cancelled` (chủ gian đã hủy ủy quyền).
- **Mốc dời bao nhiêu (mốc cũ − mốc theo nhật ký, 242 đơn kiện về):** theo ngày nguyên — 2 ngày: 13 · 5: 1 · 7: 4 · 8: 33 · 9: 58 · 10: 64 · 11: 45 · 12: 6 · 13: 4 · 14–15: 2; tức **200 / 242 trễ 8–11 ngày**. 10 đơn dời 32–246 ngày (mốc theo nhật ký từ 04–10/2026, mốc cũ 11–12/2026 — đơn cũ của gian nối sau). **1 đơn mốc mới MUỘN hơn mốc cũ ~4 ngày** (cũ 27/10, theo nhật ký 31/10) — chưa tra vì sao.
- **Mốc "carrier" ở đây KHÔNG dồn cục như 21.8:** 186 đơn có 144 giờ-giây khác nhau, nhiều nhất 4 đơn trùng một giây. Tức hiện tượng "98 / 106 trùng 6 giây" của 21.8 là riêng mấy mẻ 01–04/12, không phải lúc nào TikTok cũng chạy mẻ như vậy — vẫn nên coi mốc carrier là gần đúng.
- **Một sơ suất của em khi dọn:** lệnh xóa log tạm có kèm `rm -f nohup.out` trong `~/project/src/backend` (tệp mình KHÔNG tạo vì đã chuyển hướng ra `/tmp`). Nếu ở đó có sẵn `nohup.out` của ai thì đã bị xóa — em không kiểm trước. Thư mục đó dựng lại theo mỗi lần deploy nên khả năng có tệp quan trọng thấp, nhưng phải nói rõ.
- **Chưa làm (chờ anh):** `--apply` cho 72 + 242 đơn (và 64 + 4 đơn của 21.7); mô phỏng quảng cáo trước / sau cho các gian có đơn đổi; bật thật `TIKTOK_RETURN_CLOSURE_CHECK=on`; 43 + 6 đơn ở gian hết / hủy ủy quyền.

### 21.10 Mô phỏng quảng cáo trước / sau (sáng 14/12/2026, trước 10:15, anh Trung: "Làm mô phỏng") — SQL CHỈ ĐỌC qua Shell worker (`$queryRawUnsafe`, 55 giây), 0 lệnh gọi sàn, tệp SQL tạm đã xóa

- **Sổ đổi gì:** chỉ đơn bị gỡ mốc (`NO_ARRIVAL`) hoặc chuyển `REFUND_ONLY` (khách giữ hàng) mất phần thu hồi giá vốn (`returnGoodsRecovered` → false, `lib/pnl-formula.ts`) → lãi đơn giảm đúng `recoveredCost`. Đơn "kiện về thật" chỉ dời mốc: vẫn thu hồi, lãi KHÔNG đổi; biên lãi quảng cáo chọn đơn theo ngày tạo nên dời mốc không làm đơn ra / vào cửa sổ.
- **Cách tính (giống `backend/scripts/sql/ads-margin-impact.sql`, thêm "lai mới" thay cho luật chọn đơn):** 681 chiến dịch đang chạy; dòng sổ 60 ngày, cùng luật đơn vào mẫu số / tử số và cờ thiếu giá vốn như hòa vốn; lãi dòng mới = lãi cũ − `share` × tổng `recoveredCost` của đơn.
- **Cố ý tính TRẦN (nặng hơn thật):** coi TOÀN BỘ 437 đơn ứng viên của hai nhóm (không mã 75 + đóng sau ≥ 14 ngày 362) đều mất thu hồi, trong khi chỉ xem thật ra ≈ 140 đơn (64 + 4 + 72). Lý do: log danh sách đơn từng loại đã xóa sau 21.9; nếu cận trên đã nhỏ thì số thật chỉ nhỏ hơn.
- **Kết quả:** 147 / 437 đơn nằm trong sổ 60 ngày có thu hồi > 0, tổng 12.161.097 đ. **59 / 681 chiến dịch dính; 0 chiến dịch lệch ≥ 2 điểm biên; 0 chiến dịch từ dương sang âm.**

| Gian | Chiến dịch | Đơn dính | Biên cũ → mới | Hòa vốn cũ → mới |
|---|---|---|---|---|
| Gia Dụng H.D.L | moc | 1 | 40,01 → 39,36 % | 2,50 → 2,54 |
| YND JEANS | theu no | 1 | 8,31 → 7,93 % | 12,04 → 12,62 |
| and.not.or | TC025 NEW | 1 | 15,14 → 14,86 % | 6,61 → 6,73 |
| Value Shop | TCC_07/12 | 1 | 46,35 → 46,07 % | 2,16 → 2,17 |
| GLOTECH | Product GMV Max | 1 | 22,68 → 22,43 % | 4,41 → 4,46 |
| JEAN ĐỘC LẠ | Product GMV Max | 5 | 0,45 → 0,31 % | 220,8 → 317,9 |
| QA giày công sở | Product GMV Max | 7 | 13,54 → 13,40 % | 7,39 → 7,46 |

- Lệch lớn nhất 0,65 điểm biên (hòa vốn +0,04). JEAN ĐỘC LẠ hòa vốn nhảy 221 → 318 vì biên đã sát 0 (0,45 %) — trước và sau đều là mức không đạt được, chỉ lệch 0,14 điểm biên.
- **Bật thật về sau:** theo chạy bóng 21.8 chỉ 1 / 127 quyết định / ngày là khách giữ hàng, 0 ca sàn tự đóng → ảnh hưởng mỗi ngày còn nhỏ hơn đợt sửa đơn cũ.
- **Giới hạn:** chỉ TikTok (Shopee / Lazada không đổi); giả định lãi đơn giảm đúng `recoveredCost` (theo `orderCost`, chưa chạy lại công thức đầy đủ từng đơn); 6 + 43 đơn ở gian hết / hủy ủy quyền không xét được nhưng đã nằm trong cận trên.
- **Kết luận: đạt điều kiện "mô phỏng quảng cáo" để bật / apply.** Còn lại: anh duyệt `--apply` (21.7 + 21.9) và bật `TIKTOK_RETURN_CLOSURE_CHECK=on` trên CẢ web lẫn worker. `--apply` gọi lại sàn (≈ 140 đơn cần đổi + 242 đơn dời mốc, mỗi lô 20 đơn = 1 search + tối đa 20 records).

### 21.11 ĐÃ `--apply` đơn cũ + BẬT THẬT (14/12/2026 ~10:15–10:26, anh Trung: "Apply và bật")

- **`--apply`** (Shell worker, chạy nền, log tạm trong `/tmp` đã xóa): `--dem` → lặp `--nhom khong-ma --limit 100 --apply` cho 29 gian rồi `--nhom tu-14-ngay --limit 100 --apply` cho 61 gian. Script xét lại ép chế độ bật (`closureMode = "on"` khi `recheckClosed`), không phụ thuộc env. 90 lượt, 79 lượt ghi, 11 lượt lỗi ủy quyền (4 gian nhóm không mã = 6 đơn; 7 gian nhóm ≥ 14 ngày = 43 đơn) — không ghi gì cho các đơn đó.

| Nhóm | Ghi | Loại | Giá vốn thôi thu hồi | Lệnh gọi sàn |
|---|---|---|---|---|
| Không mã vận đơn hoàn | 69 đơn | 69 khách giữ hàng (`REFUND_ONLY`, gỡ mốc, hạ cờ Chờ hàng về) | 4.727.198 đ | 50 search + 69 records |
| Đóng sau ≥ 14 ngày | 314 đơn đổi + 5 giữ nguyên | 72 gỡ mốc (sàn tự đóng, giữ Chờ hàng về) · 242 dời mốc kiện về (186 hãng, 56 người bán) · 5 không phân loại | 3.001.979 đ | 124 search + 319 records |

- Kết quả trùng khớp lần chỉ xem (21.7 / 21.9). Nhóm không mã: 69 = 64 hoàn tiền thẳng + 4 hoàn một phần + 1 đơn mới vào nhóm sau 13/12. Số giá vốn 4.727.198 đ cao hơn con số 1.482.310 đ ở 21.7 vì lần này tính cả 4 đơn hoàn một phần (có một đơn hoàn 2.902.500 đ) và đơn mới — em chưa tách từng đơn.
- **Đếm lại sau khi ghi (`--dem`):** tất cả 13.881 → **13.741** (−140 = 69 + 72 − 1 đơn mới); không mã 75 → 7 (6 đơn ở gian hết ủy quyền + 1); ≥ 14 ngày 362 → 57 (43 đơn gian hết / hủy ủy quyền + 5 không phân loại + đơn đã dời mốc mà vẫn ≥ 14 ngày sau ngày mở yêu cầu).
- Sổ cái: đổi `returnDeliveredAt` / `returnSolution` / `returnStatus` đi qua trigger `order_ledger_on_order_update` như mọi lần ghi đơn. Em CHƯA kiểm số dòng sổ đã tính lại.
- **Bật thật:** thêm env `TIKTOK_RETURN_CLOSURE_CHECK=on` (Render → Environment → "Save and deploy", không build lại):
  - web `hubsell-backend-sg`: deploy lúc 10:18:48, Live ~10:19 (bản `74da6ae`);
  - worker `hubsell-worker-sg`: deploy sau khi apply xong, Live 10:25:38 (instance mới `wxd9k`).
  - Kiểm trong Shell của cả hai: `echo $TIKTOK_RETURN_CLOSURE_CHECK` → `on`.
- **Từ giờ:** yêu cầu trả hàng TikTok vừa đóng mà đơn chưa có mốc → hỏi `records` rồi ghi theo nhật ký (21.2). Log không còn dòng `[closure-shadow]`; dòng lỗi đọc nhật ký mang chữ `không đọc được nhật ký yêu cầu hoàn`.
- **Đường lui:** đặt `TIKTOK_RETURN_CLOSURE_CHECK=off` (hoặc xóa biến → về chạy bóng) trên cả hai dịch vụ. Dữ liệu đã `--apply` KHÔNG tự quay lại.
- **Chưa làm:** soi log sau bật (lỗi đọc nhật ký, số đơn được ghi theo từng loại); nhìn màn khách cho một đơn vừa gỡ mốc; 49 đơn ở 11 gian hết / hủy ủy quyền (chờ chủ gian nối lại); 5 đơn không phân loại; nhãn riêng trên app cho đơn "sàn đã hoàn tiền, không rõ kiện" (21.5); Shopee / Lazada.

### 21.12 Nhãn "Chỉ hoàn tiền" trên app + web (15/12/2026, anh Trung: "Không cần dài dòng. Chỉ cần ghi rõ là 'Chỉ hoàn tiền' là seller tự hiểu") — LIVE `24a29b8f` 15/12 22:35 + OTA năm runtime

- **Luật:** `returnStatus = NONE` + `returnSolution = REFUND_ONLY` → nhãn "Chỉ hoàn tiền" (hoàn toàn bộ lẫn một phần). Kho đã cầm kiện / đang chờ kiện → giữ nhãn tình trạng kho.
- **Chỗ hiện:** app — danh sách Đơn hàng, chi tiết đơn, màn quét đơn hoàn (thay "Không hoàn"), một hàm `returnBadge` (`hubsell-mobile/src/lib/labels.ts`, test `return-badge.test.ts`); web — cột Trạng thái trang Xử lý đơn hàng. Đơn loại này không nằm ở Đối soát đơn hoàn vì không có kiện về.
- Không đổi backend, không migration, không gọi sàn. Không thêm câu phụ, không đổi chữ "Ship báo đã hoàn" (anh chốt chỉ một nhãn).
- **Chưa làm:** nhóm "sàn tự đóng, không rõ kiện" vẫn hiện "Đang hoàn về".

### 21.13 Shopee / Lazada: đơn chỉ hoàn tiền bị đồng bộ đơn cắm lại "Chờ hàng về" (15/12/2026, anh Trung: "Sửa luôn") — LIVE `24a29b8f` 15/12 22:35 (web + worker). Worker `24a29b8f` live 22:35 15/12 (đã nhìn trang Events). Đếm chỉ đọc trên prod ~22:48 15/12: đơn `AWAITING` + `REFUND_ONLY` = 0 ở cả ba sàn, KHÔNG có gì phải gỡ; `AWAITING` còn lại đều là RETURN_REFUND (TikTok 29.396, Shopee 4.663, Lazada 4), riêng 2 đơn Lazada từ 08/12 chưa rõ loại

- **Gốc (đọc mã, CHƯA đối chiếu đơn thật):** `shopeeReturnStatus` coi `TO_RETURN` = Chờ hàng về, nhưng trạng thái này gồm cả yêu cầu chỉ hoàn tiền; `lazadaReturnStatus` bắt mọi trạng thái chứa "return". Lượt quét đơn hoàn hạ cờ (`REFUND_ONLY` → `NONE`), lượt đồng bộ đơn sau thấy `NONE` lại cắm → đơn hiện chập chờn trong Đơn hoàn.
- **Sửa:** hai planner đọc thêm `returnSolution`; đang `NONE` mà `REFUND_ONLY` thì không cắm. Khách mở yêu cầu trả hàng mới → `returns-sync` tự cắm như cũ. Kiện hủy lúc đang giao (`CANCELLED_AFTER_SHIP`) không đổi.
- **Còn lại:** đơn mới thấy lần đầu đã ở `TO_RETURN` vẫn bị cắm cho tới lượt quét đơn hoàn đầu tiên (lúc đó chưa biết loại yêu cầu). Chưa đếm đơn kẹt `AWAITING` + `REFUND_ONLY` trên prod, chưa gỡ.
- Test: `order-sync-write.test.ts` thêm 2 ca Shopee + 1 phép kiểm Lazada.

## 22. Bộ lọc ĐƠN VỊ VẬN CHUYỂN (23/12/2026, anh Trung khoanh vùng ô "Tất cả sàn" + ô tìm: "khảo sát và thêm bộ lọc các đơn vị vận chuyển cho khách dễ tìm") — ✅ LIVE `73bc2dfd` 14:44 23/12 (máy chủ + web), đã soi production ở 22.5

### 22.1 Khảo sát

- **Lọc theo cột nào:** `Order.carrier` (enum 8 mã: SPX, GHTK, GHN, J&T, Viettel Post, Ninja Van, BEST, Hãng khác) — đúng cái cột "Vận chuyển" của bảng đang hiện, cả ba sàn đều ghi qua `carrierFromName` (`services/shipping.ts`) lúc đồng bộ đơn. Không cần gọi sàn, không cần cột mới.
- **Hãng của chiều HOÀN không được lưu.** Hubsell chỉ lưu hãng chiều giao + mã vận đơn chiều hoàn (`returnTrackingCode`). Kiện giao thất bại quay đầu thì cùng hãng; kiện khách trả hàng thường cũng cùng hãng (Shopee: SPX, mã `SPXVN…`) nhưng không có gì bảo đảm. Bộ lọc này = hãng của đơn (chiều giao), khớp chữ trong cột.
- **Đơn chưa rõ hãng (`carrier` NULL)** có thật ở database máy (8 / 234 đơn hoàn, phần lớn đơn Lazada / TikTok sàn chưa gán hãng). ❌ CHƯA đếm trên production — không chạy câu gom cả bảng `Order` trong giờ bán (luật 23/12).
- **Màn Đơn hàng đã có ô lọc hãng kiểu viên số** (19/12, `docs/DON-HANG-SO-DEM-THEO-HANG.md`) → dùng lại nguyên ô đó cho khách quen tay, không dựng kiểu thứ hai.

### 22.2 Thiết kế

- **Chọn hãng = thu hẹp CẢ TRANG, như ô lọc gian đứng cạnh nó:** số trên năm thẻ, số trên chip Trạng thái vận chuyển và danh sách cùng theo hãng. Lý do: việc của khách là đối soát với TỪNG hãng (thẻ "Quá 14 ngày chưa về · căn cứ khiếu nại bưu cục" phải ra đúng số của hãng đang đòi).
- **Số cạnh từng hãng** (`carrierCounts`) = số dòng bảng hiện khi bấm hãng đó: giữ thẻ + chip + ô tìm + kỳ đang bật, bỏ chính lọc hãng. Khóa `ALL` = dòng "Tất cả đơn vị vận chuyển".
- **Dòng "Chưa rõ hãng"** (`carrier=NONE`) chỉ hiện khi shop có đơn như vậy (hoặc đang chọn nó) — đi từng hãng mà cộng lại vẫn đủ tổng, shop không có thì không thấy thêm dòng nào.
- **Không có nhóm "⚡ Hỏa tốc"** như màn Đơn hàng: đối soát theo hãng, không theo kiểu giao. Em tự chọn; cần thì thêm được (cùng ô lọc, thêm chiều tên hãng nguyên văn).
- **Dải "sắp hết hạn khiếu nại" KHÔNG co theo hãng** (cũng như không co theo kỳ / ô tìm — việc gấp của cả shop); bấm vào dải khi đang chọn hãng thì danh sách chỉ còn đơn của hãng đó.
- **Không thêm câu truy vấn nào** (web chỉ có 5 kết nối): câu gom theo tình trạng kho thêm chiều `carrier` (≤ 6 × 9 ô), lượt đọc đơn Chờ hàng về thêm cột `carrier`; route cộng ô ra cả số của hãng đang chọn lẫn số cạnh từng hãng. Chỉ câu danh sách mang điều kiện hãng xuống database.
- **Bố cục:** ô lọc hãng đứng ngay trước ô "Tất cả sàn" (chỗ anh khoanh). Ba ô bên phải (hãng · sàn · ô tìm 256 px) đi thành MỘT khối: thiếu chỗ thì cả khối xuống dòng và dồn phải — trước đây ô tìm có thể rơi một mình sang trái.

### 22.3 Tệp

- Máy chủ: `backend/src/lib/return-carrier.ts` (đọc tham số, điều kiện Prisma, cộng ô); `routes/warehouse.ts` — `GET /api/warehouse/returns?carrier=` + trả `carrierCounts`.
- Web: `components/shared/carrier-filter.tsx` (chuyển từ `components/orders/`, thêm prop `options`); `ReturnCarrierFilter` trong `components/warehouse/returns-filters.tsx`; `lib/carrier-meta.ts` (`CARRIER_ONLY_OPTIONS`, `CARRIER_NONE_OPTION`); trang giữ state `carrier`.
- App mobile: CHƯA đụng. Máy chủ nhận / trả thêm trường, app cũ không gửi `carrier` nên chạy như trước.

### 22.4 Đã kiểm / chưa kiểm

- `routes/__tests__/warehouse-returns-carrier-db.test.ts` (Postgres thật, qua HTTP): 7 thẻ × 6 chip × 5 dòng hãng — số cạnh hãng = tổng số dòng khi bấm hãng đó; các hãng cộng lại = không lọc hãng; thêm ca có ô tìm. `lib/__tests__/return-carrier.test.ts` phần thuần. Cùng hai tệp test lọc vận chuyển cũ: 26 / 26 đạt. `tsc` máy chủ + web sạch, eslint web sạch.
- Soi local (database máy, tài khoản 126 đơn hoàn / 6 hãng + tài khoản có 7 đơn chưa rõ hãng): bấm J&T → bảng, thẻ, chip về đúng 33 đơn; bấm thẻ "Đã nhận" rồi mở ô lọc → số từng hãng đổi theo thẻ (42 = 16 + 7 + 12 + 1 + 6). Đo 320 · 414 · 768 · 1024 · 1280 · 1366 · 1440 · 1536 · 1700 · 1920 px, sáng + tối: không tràn ngang, viên số không khuất (kể cả tên dài nhất "Hãng khác / shop tự giao"), danh sách xổ nằm trọn trong màn 320.
- ❌ Chưa kiểm: số đơn hoàn chưa rõ hãng trên toàn hệ thống; `EXPLAIN` câu gom có thêm chiều hãng trên production (câu vẫn đi chỉ mục `(channelId, returnStatus)` như cũ và vốn đã đọc dòng để cộng tiền đền bù, nhưng chưa đo); Safari / Firefox / máy cảm ứng.

### 22.5 Lên production (23/12/2026, anh Trung: "Em push phần bộ lọc lên nhé")

- **Trước khi push:** chỉ commit `73bc2dfd` đi kèm (ba tệp có lẫn việc khác — `PROGRESS.md`, `docs/README.md`, `frontend/src/lib/api.ts` — chỉ commit riêng đoạn của bộ lọc). Bản đã commit dựng ra cây riêng, `tsc` máy chủ + web sạch; `npm run build` web qua trên cây làm việc. Database 14:41 còn ấm (Read IOPS 900–2.000 / trần ~3.200, IOwait 25–40 %; lần deploy 13:47 cùng ngày nghẽn ~9 phút) → em nêu cái giá, anh chốt "Push ngay".
- **Push 14:42:40 → `/health` = `73bc2dfd` lúc 14:44:35; web có bản mới 14:45** (dò tệp JS của `app.hubsell.vn/warehouse/returns` bằng chuỗi `value:"NONE",label:"Chưa rõ hãng"`).
- **Sau deploy, soi tới 14:48: không nghẽn.** Read IOPS đỉnh ~2.000 rồi về ~1.600, IOwait 25–40 %; các API của trang 0,2–0,75 giây (`auth/me` 741 ms, `warehouse/returns` 662 ms). Chưa đọc log Render để đếm `P2028`.
- **Số thật, tài khoản Chủ Shop Hubsell (570 đơn hoàn):** SPX 366 · J&T 166 · Giao Hàng Nhanh 18 · Hãng khác 16 · Viettel Post 2 · BEST 2 · GHTK 0 · Ninja Van 0 = 570; không có dòng "Chưa rõ hãng". Bấm J&T: bảng 166 đơn (toàn J&T), thẻ 8 / 1 / 3 / 2 / 155, chip Hoàn thành công 163 · Đang hoàn về 3. `GET /api/warehouse/returns` 890 ms lượt đầu, 262 ms lượt sau. Ở màn 1568 px với 4 chip, cả hàng lọc nằm một dòng.

## 23. Tách "Hãng khác" thành hãng cụ thể + ô lọc HÃNG CHIỀU HOÀN (24/12/2026, anh Trung khoanh ô lọc hãng + ô "Khác" của cột Vận chuyển: "Đơn đi một hãng vận chuyển, đơn hoàn lại mang theo một mã hoàn khác và đơn vị vận chuyển có thể khác") — ĐI HAI LƯỢT: ✅ lượt 1 LIVE `223b99e0` 14:36 24/12/2026 (mọi thứ, trừ việc nhận 4 tên hãng mới; anh: "Dọn dẹp, commit và push phần này lên"), đã soi production ở 23.6; ✅ điền bù hãng chiều hoàn cho đơn cũ ĐÃ CHẠY 14:45–14:52 24/12/2026 trên mọi gian (23.7); ✅ lượt 2 (bật nhận 4 tên hãng mới) LIVE `5ca0b2b3` 15:00 24/12/2026 + đơn hoàn "Khác" cũ đã đổi sang hãng mới 15:02–15:08 (23.8); ⏳ còn đơn KHÔNG hoàn đang "Khác" từ trước (phạm vi `tat-ca`, ngoài giờ bán)

Hai việc anh giao: (1) rà "Khác" là hãng gì để thêm vào danh sách; (2) thêm bộ lọc hãng chiều hoàn (bộ lọc 23/12 chỉ lọc hãng chiều đi).

### 23.1 Số thật (production, chỉ đọc, 13:35–13:45 24/12/2026)

Đọc bằng `TABLESAMPLE SYSTEM` trên bảng `Order` (147.567 trang, ~2 triệu dòng): mẫu 1 % ≈ 1.500 trang cho tên hãng + mã chiều đi, mẫu 3 % cho mã chiều hoàn. KHÔNG chạy câu gom cả bảng (luật giờ bán 23/12). Số dưới đây là số của MẪU, không phải tổng.

**"Hãng khác" (`carrier = KHAC`) là hãng gì — 135 đơn trong mẫu ~20.000 đơn (≈ 0,7 %):**

| Tên sàn trả | Đơn | Thành hãng |
|---|---|---|
| beDelivery (Shopee "beDelivery - Hỏa Tốc - Ưu Tiên", TikTok "Instant · BeDelivery") | 50 | `BE` |
| Ahamove (Shopee "AhaMove", "Ahamove - Trong Ngày", TikTok "Instant · Ahamove") | 35 | `AHAMOVE` |
| Xanh SM (Shopee "Green SM", "Green SM - Hỏa Tốc - Ưu Tiên") | 18 | `XANH_SM` |
| Bưu điện Việt Nam (Shopee "VNPost Nhanh", TikTok "Standard shipping · Vietnam Post") | 14 | `VNPOST` |
| Shopee "Điểm nhận hàng" | 9 | giữ Hãng khác |
| Shopee "Người bán tự vận chuyển (nội tỉnh)" | 4 | giữ Hãng khác |
| "SPX Express" / "SPX Instant" mà hãng vẫn là Hãng khác | 3 | SPX (lỗi, xem dưới) |
| "Đang Điều Phối ĐVVC" | 1 | chữ giữ chỗ |

→ bốn hãng mới chiếm 117 / 135 ≈ 87 % số đơn "Hãng khác". Gian của anh (570 đơn hoàn): 16 đơn "Khác" = 7 VNPost Nhanh + 7 Ahamove + 1 "Điểm nhận hàng" + 1 đơn "SPX Express" kẹt. Đơn anh khoanh (`EA349255004VN`) là **VNPost Nhanh**.

- Không thấy GrabExpress, Lazada LEX trong mẫu → CHƯA thêm (không có căn cứ số).
- **Lỗi tìm ra khi rà:** hãng chỉ được ghi MỘT lần. Đơn Shopee về lúc tên còn là "Đang Điều Phối ĐVVC" bị gán Hãng khác, sau đó sàn báo "SPX Express" nhưng hãng không được sửa.
- **Đơn chưa rõ hãng (`carrier` NULL)** trong mẫu: 460 đơn (≈ 2,3 %) — Shopee chưa có tên hãng 328, TikTok mới có tên phương thức ("Standard shipping" 98, "Next-day delivery" 28, "Bulky shipping" 5). Việc "đếm đơn chưa rõ hãng" còn treo ở 22.4 coi như đã có số ước lượng.

**Hãng chiều hoàn khác hãng chiều đi — ~1.860 đơn có mã vận đơn hoàn trong mẫu 3 %:**

| Sàn | Chiều đi | Mã hoàn | Đơn |
|---|---|---|---|
| TikTok | J&T / GHN / BEST / Viettel Post | 85 + 10 số (J&T) | 1.293 |
| TikTok | J&T / GHN / BEST | `VTPVN…` (Viettel Post) | 215 |
| TikTok | J&T / GHN | `VNGH…` (GHN) | 16 |
| Shopee | SPX | `SPXVN…` | 297 |
| Shopee | GHN / Viettel Post / Hãng khác | `SPXVN…` | 19 |
| Shopee | SPX / GHN | mã GHN 8 ký tự | ~10 |

→ khoảng 14 % kiện khách trả của TikTok đi Viettel Post trong khi chiều giao là J&T; Shopee giao GHN / Ahamove thì kiện trả về bằng SPX. Đúng điều anh nêu.

**Căn cứ nhận hãng theo dạng mã** (mã chiều ĐI của đơn mà sàn đã ghi rõ tên hãng, mẫu 1 %): `SPXVN…` 1.371 đơn SPX · `VTPVN…` 185 Viettel Post · `VNGH…` 723 GHN · `TTVN…` 353 BEST · 12 chữ số 12.930 J&T · G + 7 chữ / số ~150 GHN (Shopee) · `E?` + 9 số + `VN` 15 đơn VNPost. `LEXVN…` (Lazada) đi kèm ba tên hãng khác nhau → không có luật.

### 23.2 Thiết kế

- **Bốn hãng mới trong enum `Carrier`:** `VNPOST`, `AHAMOVE`, `BE`, `XANH_SM`, đứng trước `KHAC`. Chữ giữ chỗ "Đang Điều Phối ĐVVC" giờ trả null (chưa rõ), không còn là Hãng khác. **Lượt 1 chỉ đưa enum + nhãn lên; `carrierFromName` (`services/shipping.ts`) CHƯA trả bốn hãng này** — đoạn nhận theo tên là lượt 2 (VNPost phải đứng trước luật "tiết kiệm" của GHTK: Shopee có kênh "VNPost Tiết Kiệm").
- **Sửa lỗi hãng kẹt:** `carrierToWrite` — đang trống thì điền; đang là Hãng khác mà sàn nay trả tên nhận ra được thì sửa; đang là một hãng cụ thể thì không đè. Dùng ở ba lượt đồng bộ đơn + lượt hỏi lại tên hãng Shopee.
- **Cột mới `Order.returnCarrier`** = hãng chở kiện khách trả. Ba tệp `returns-sync` ghi cùng lúc với mã vận đơn hoàn (`returnLegCarrierOf`): tên hãng sàn trả trước (TikTok `return_provider_name`, có sẵn trong `returns/search`, 0 call thêm), không có / tên lạ thì theo dạng mã; có mã mà không nhận ra → Hãng khác. Đơn cũ đã có mã mà cột còn trống: lượt quét sau gặp lại thì điền nốt.
- **Hãng chiều hoàn dùng để lọc + hiện (`effectiveReturnCarrier`):** `returnCarrier` nếu có; kiện GIAO THẤT BẠI quay đầu (không có mã hoàn riêng) = hãng chiều đi; còn lại (khách chưa gửi kiện) = chưa rõ.
- **Ô lọc thứ hai `?returnCarrier=`** cùng bộ giá trị với `?carrier=`, cũng thu hẹp cả trang. Hai ô chồng lên nhau được; số cạnh mỗi hãng của ô này đếm TRONG lựa chọn của ô kia (`carrierCounts`, `returnCarrierCounts`). Vẫn KHÔNG thêm câu truy vấn: câu gom thêm hai chiều (`returnCarrier`, `platformReturnStatus`), lượt đọc đơn Chờ hàng về thêm một cột.
- **Web:** hai ô đứng cạnh nhau, chữ mờ đầu ô nói chiều ("Chiều đi:" / "Chiều hoàn:"). Danh sách chỉ hiện hãng shop ĐANG CÓ đơn hoàn trong cảnh đang xem (12 hãng mà một shop thường dính 3–5) — em tự chọn, áp cho cả ô chiều đi; màn Đơn hàng không đổi cách hiện (chỉ dài thêm 4 dòng). Cột Vận chuyển: dòng mã hoàn nêu tên hãng khi KHÁC hãng chiều đi ("Hoàn VTPost: VTPVN…"); đổi màu dòng này từ indigo sang blue vì indigo chìm vào nền ở giao diện tối.
- **App mobile:** chỉ thêm nhãn 4 hãng (`lib/labels.ts`), đi bản build sau. App bản cũ gặp mã hãng mới thì hiện nguyên mã ("VNPOST") ở chip — không sập (`CARRIER_SHORT[x] ?? x`).

### 23.3 Tệp

- Máy chủ: `prisma/migrations/20261224140000_carrier_more_and_return_carrier` (4 giá trị enum + cột, không chỉ mục, không ghi đơn cũ) · `services/shipping.ts` (`carrierFromName`, `carrierToWrite`, `isCarrierUnknown` chuyển về đây) · `lib/return-carrier.ts` (`carrierFromTrackingCode`, `returnLegCarrierOf`, `effectiveReturnCarrier`, `returnLegCarrierWhere`) · `integrations/{shopee,tiktok,lazada}/returns-sync.ts` + `service.ts` · `integrations/shopee/carrier-names.ts` · `routes/warehouse.ts`.
- Điền bù đơn cũ: `backend/scripts/carrier-backfill.ts` — mặc định chỉ xem, `--apply` mới ghi; `--pham-vi hoan` (mặc định, đi chỉ mục `(channelId, returnStatus)`) hoặc `tat-ca` (đọc hết đơn của gian, chỉ chạy ngoài giờ bán); từng gian một, có nghỉ giữa hai gian. 0 lệnh gọi sàn. Sổ cái không đọc hai cột này (trigger không theo dõi) → không tính lại sổ.
- Web: `lib/carrier-meta.ts`, `lib/api.ts`, `components/shared/carrier-filter.tsx` (prop `prefix`, `allLabel`, `ariaLabel`), `components/warehouse/returns-filters.tsx` (`direction`, `returnCarrierOptions`), `app/warehouse/returns/page.tsx`.

### 23.4 Đã kiểm / chưa kiểm

- Test: `lib/__tests__/return-carrier.test.ts` (dạng mã, tên thắng mã, điều kiện database ↔ hàm thuần) · `services/__tests__/shipping-carrier.test.ts` (tên thật từng sàn, luật sửa hãng) · `routes/__tests__/warehouse-returns-carrier-db.test.ts` (Postgres thật, qua HTTP: 7 thẻ × 6 chip × 5 hãng chiều hoàn, một mình và chồng lên ô chiều đi) · thêm ca vào test lượt quét đơn hoàn TikTok + Shopee. 34 tệp test có nhắc tới hãng: 563 / 563 đạt (lượt chạy đầu có 1 ca của test tài khoản demo đỏ, chạy riêng và chạy lại cả bộ đều đạt — chập chờn khi chạy chung, không liên quan). `tsc` máy chủ + web + app sạch, eslint web sạch, `npm run build` web qua.
- Soi local (tài khoản thử 34 đơn hoàn, đủ 12 hãng, giao J&T hoàn Viettel Post…): hai ô lọc ra đúng số, bấm "Chiều hoàn: Viettel Post" → 4 đơn (J&T ×3, BEST ×1). Đo 320 · 414 · 768 · 1024 · 1280 · 1366 · 1440 · 1536 · 1700 · 1920 px: không tràn ngang, tên trong ô không bị cắt; sáng + tối.
- ❌ Chưa kiểm: TikTok `return_provider_name` trả chữ gì trên gian thật (chưa có payload — tên lạ thì tự lùi về dạng mã); Shopee có trả tên hãng chiều hoàn trong `get_return_detail` không (chưa đọc — đang nhận theo mã); `EXPLAIN` câu gom có thêm hai chiều trên production; Safari / Firefox / máy cảm ứng.

### 23.5 Vì sao đi hai lượt + việc còn lại

**Giá trị enum mới không được ghi xuống `Order.carrier` khi còn bản cũ đang chạy** — hai chỗ vỡ nếu push một lượt:

- **Máy chủ bản cũ:** web và worker là hai dịch vụ Render deploy lệch nhau vài phút. Worker bản mới ghi `carrier = AHAMOVE` trong lúc web còn bản cũ → Prisma bản cũ đọc phải giá trị enum nó không biết là ném lỗi, cả trang Đơn hàng của shop đó trả 500.
- **Tab web bản cũ:** bản web cũ tra nhãn hãng không có đường lui (`CARRIER_META[x].short`) → khách đang để mở trang từ trước lúc deploy gặp đơn mang hãng mới là sập trang tới khi tải lại. Bản mới đã có đường lui (hiện nguyên mã).

→ **Lượt 1 (đã push):** enum + cột `returnCarrier` + nhãn + đường lui ở web + ô lọc chiều hoàn + sửa lỗi hãng kẹt (Hãng khác → SPX, dùng giá trị enum cũ). `carrierFromName` chưa trả 4 hãng mới nên không dòng `carrier` nào mang giá trị mới. Cột `returnCarrier` có thể mang `VNPOST` (nhận theo mã `E?…VN`) nhưng bản cũ không đọc cột này.

→ **Lượt 2 (✅ đã push 14:58 24/12/2026, `5ca0b2b3` — xem 23.8):** thêm lại đoạn nhận 4 tên trong `carrierFromName` + ca test. Em đề xuất chờ ít nhất một ngày sau lượt 1; anh chốt "Push ngay".

**Việc còn lại sau lượt 1:**

1. **Điền bù hãng chiều hoàn cho đơn cũ (việc B của `carrier-backfill.ts`) — ✅ ĐÃ CHẠY 24/12/2026, xem 23.7.** Trước khi chạy thì ô "Chiều hoàn" chỉ có kiện giao thất bại + đơn hoàn sàn cập nhật từ lúc deploy; đơn hoàn cũ nằm ở "Chưa rõ hãng". Chạy ngoài giờ bán (đọc mọi đơn hoàn của từng gian): xem trước, rồi `--apply`. Việc A ở lượt 1 chỉ sửa đơn kẹt Hãng khác mà tên là SPX…; 4 hãng mới phải chờ lượt 2.
2. **Migration lấy khóa `ACCESS EXCLUSIVE` trên `Order` trong chớp mắt** (thêm cột) — cùng kiểu các lần thêm cột trước, có `lock_timeout` + thử lại.

### 23.6 Lượt 1 lên production (24/12/2026, anh Trung: "Dọn dẹp, commit và push phần này lên nhé")

- **Trước khi push:** chỉ commit `223b99e0` đi kèm. Bốn tệp có lẫn việc khác (`schema.prisma`, `PROGRESS.md`, `docs/README.md`, `frontend/src/lib/api.ts`) chỉ commit riêng đoạn của việc này. Bản đã commit dựng ra cây riêng: `tsc` máy chủ + web sạch; 34 tệp test có nhắc tới hãng 563 / 563 đạt trên cây làm việc ở trạng thái lượt 1. Database 14:32: CPU trung bình 46 %, Read IOPS quanh 1.300 / trần 3.000 (ấm như hôm 23/12).
- **Bẫy lúc tách commit:** lần đầu lọc đoạn bằng `git diff -U0` + `git apply --cached --unidiff-zero` — bỏ bớt đoạn phía trước thì các đoạn sau bị đặt LỆCH DÒNG (git đặt theo số dòng mới), `api.ts` thành sai cú pháp; cây riêng + `tsc` bắt được trước khi push. Cách đúng: dựng nội dung = bản gốc + các đoạn chọn theo số dòng CŨ rồi ghi thẳng blob vào chỉ mục (`git hash-object -w` + `git update-index --cacheinfo`).
- **Push 14:33:11 → web có bản mới 14:35:52** (dò tệp JS của `app.hubsell.vn/warehouse/returns` bằng chuỗi `Chiều hoàn:`) **→ `/health` = `223b99e0` lúc 14:36.**
- **Sau deploy (14:37–14:40):** enum `Carrier` trên production đủ 12 giá trị đúng thứ tự, cột `Order.returnCarrier` có; 0 phiên chờ khóa; Read IOPS 700–2.300, CPU ~50 % — không nghẽn. `GET /api/warehouse/returns` trả 200 trong ~240 ms, trang hiện hai ô "Chiều đi:" / "Chiều hoàn:".
- **Gian của anh lúc 14:38:** 563 đơn hoàn, 413 đơn có mã vận đơn hoàn mà `returnCarrier` còn trống → đúng như dự tính, đơn cũ chờ điền bù (23.5).
- **14:40 — worker bản mới đã tự ghi với dữ liệu sàn thật:** cũng gian đó, sau một lượt quét đơn hoàn TikTok có 7 đơn được ghi hãng chiều hoàn (6 đơn J&T, 1 đơn giao J&T mà kiện trả đi Viettel Post). Chưa biết 7 đơn này nhận theo tên hãng sàn trả hay theo dạng mã.
- ❌ **Chưa nhìn số thật trên giao diện của một gian có đơn hoàn:** Chrome lúc soi đang đăng nhập tài khoản điều hành (0 đơn hoàn), em không đổi tài khoản. Chưa đọc log Render (`P2028`, dòng lượt quét đơn hoàn ghi hãng). Chưa thấy `return_provider_name` thật.

### 23.7 Điền bù đơn cũ trên production (24/12/2026, anh Trung: "Chạy hết đi em")

Em đã nêu việc chạy mọi gian thì đọc + ghi nhiều, nên để giờ vắng; anh chốt chạy hết ngay. Chạy `backend/scripts/carrier-backfill.ts` trong Render Shell của worker (bản `223b99e0`), phạm vi mặc định `hoan`.

- **Trước khi chạy:** trigger `order_ledger_on_order_update` trên production không theo dõi `carrier` / `returnCarrier` (đọc `pg_get_triggerdef`) → không đơn nào bị đánh dấu tính lại sổ; bảng `Order` không có cột `updatedAt`. Xem trước (không `--apply`) ở ba gian của anh: TikTok 99 đơn (87 J&T, 10 Viettel Post, 1 GHN, 1 Hãng khác), Shopee 279 + 28 đơn (SPX, 1 GHN), 1 đơn chiều đi kẹt Hãng khác → SPX.
- **Ghi thật:** `--moi-gian --nghi-ms 500 --apply`, chạy nền, 14:45:26 → trước 14:52:02 (≈ 6,5 phút), thoát mã 0, không lỗi.
- **Kết quả: hãng chiều hoàn 34.762 đơn ở 423 / 572 gian** — J&T 25.488 · SPX 4.932 · Viettel Post 3.593 · GHN 435 · Hãng khác (có mã, không nhận ra dạng) 294 · VNPost 20. **Hãng chiều đi 21 đơn** kẹt Hãng khác được sửa: "SPX Express" 17, "Giao Hàng Nhanh" 3, "SPX Instant" 1.
- **Đơn hoàn còn ở Hãng khác (chiều đi), chờ lượt 2:** Ahamove 63 · beDelivery 26 · Green SM 28 · VNPost Nhanh 23 · "VTP - Hàng Cồng Kềnh" 7 · "VNP - Hàng Cồng Kềnh" 1 (hai tên viết tắt mới thấy — đã thêm vào mã lượt 2: VTP → Viettel Post, VNP → VNPost). Giữ hẳn ở Hãng khác: "Điểm nhận hàng" 74, "Người bán tự vận chuyển (nội tỉnh)" 1.
- **Tải database trong lúc chạy:** Read IOPS chạm ~3.000 / trần 3.100 trong khoảng một phút lúc bắt đầu (14:44–14:45), sau đó 800–2.300; Write IOPS lên tới ~400; CPU không quá ~55 %; 0 phiên chờ khóa lúc 14:52. Sau khi xong: IOPS ~590, CPU 30 %. Không thấy nghẽn; chưa đọc log Render để đếm `P2028` trong 7 phút đó.
- **Kiểm sau khi chạy (14:52):** ba gian của anh không còn đơn hoàn nào có mã vận đơn hoàn mà thiếu hãng — SPX 306 · J&T 93 · Viettel Post 11 · GHN 2 · Hãng khác 1; còn 150 đơn chưa có mã hoàn (kiện giao thất bại tính theo hãng chiều đi, hoặc khách chưa gửi kiện). Đã xóa tệp log tạm trên máy worker, `git status` ở đó sạch.
- **Chưa làm:** phạm vi `tat-ca` (đơn KHÔNG hoàn đang kẹt Hãng khác) — chờ sau lượt 2, ngoài giờ bán. ❌ vẫn chưa nhìn giao diện production của một gian có đơn hoàn.

### 23.8 Lượt 2 lên production + đổi đơn hoàn "Khác" cũ (24/12/2026, anh Trung: "Push ngay")

Em đề xuất push lượt 2 sáng hôm sau, giờ vắng; anh chốt push ngay.

- **Còn rủi ro nào lúc push:** máy chủ thì hết — web và worker đều đã chạy lượt 1 (`223b99e0`) nên Prisma hai nơi đều biết enum mới. Còn lại là **tab web mở từ trước 14:35 24/12** (bản chưa có đường lui khi tra nhãn hãng): gặp đơn mang hãng mới sẽ báo lỗi tới khi tải lại.
- **Commit `5ca0b2b3`** chỉ gồm `services/shipping.ts` + test: `carrierFromName` trả `VNPOST` / `AHAMOVE` / `BE` / `XANH_SM`, thêm hai tên viết tắt thấy lúc điền bù ("VNP - Hàng Cồng Kềnh" → VNPost, "VTP - Hàng Cồng Kềnh" → Viettel Post). 34 tệp test có nhắc tới hãng 563 / 563 đạt. Không migration.
- **Push 14:58:15 → worker "Deploy live" 14:59, web `/health` = `5ca0b2b3` trước 15:00.**
- **Đổi đơn hoàn "Khác" cũ (việc A, phạm vi `hoan`):** Render Shell worker bản mới, xem trước ở hai gian của anh (7 VNPost Nhanh → VNPost, 3 + 4 Ahamove) rồi `--moi-gian --nghi-ms 500 --apply`, 15:02:03 → trước 15:08:36, thoát mã 0. **148 đơn ở 40 / 572 gian:** Ahamove 63 · Xanh SM 28 · beDelivery 26 · VNPost 24 · Viettel Post 7. Giữ ở Hãng khác: "Điểm nhận hàng" 74, "Người bán tự vận chuyển (nội tỉnh)" 1. Database lúc chạy: CPU ~45 %, IOPS ~1.400, 0 phiên chờ khóa lúc 15:09.
- **Kiểm sau khi chạy (15:09):** đơn anh khoanh lúc đầu (`EA349255004VN`) giờ là VNPost. Đơn hoàn ba gian của anh theo hãng chiều đi: SPX 367 · J&T 161 · GHN 18 · Ahamove 7 · VNPost 7 · Viettel Post 2 · Hãng khác 1 (đơn "Điểm nhận hàng").
- **Chưa làm:** đơn KHÔNG hoàn đang "Khác" từ trước (màn Đơn hàng) — đơn mới và đơn sàn còn cập nhật thì lượt đồng bộ tự sửa; đơn cũ đã xong cần `carrier-backfill.ts --pham-vi tat-ca` (đọc hết đơn của từng gian → ngoài giờ bán). ❌ chưa nhìn giao diện production của một gian có đơn hoàn; chưa đọc log Render; chưa thấy báo lỗi nào từ tab web cũ (không có cách đo).
