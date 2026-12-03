# App mobile — Kho › Đơn hoàn: mở Chi tiết đơn hàng + nhập kho / báo hỏng ngay trên app

> 03/12/2026. Trạng thái: **đã commit + push `064ffcda` 14:33 03/12 (mục 11); anh báo còn sửa tiếp → CHƯA build / OTA, chưa chốt số phiên bản, chưa thử máy thật.**
> Anh Trung 03/12: "phần app mobile mình sẽ nâng cấp và nộp cùng với bản sửa phần hiển thị mua gói Apple luôn… 1. Kho › Đơn hoàn ấn vào sẽ hiện lên Chi tiết đơn hàng giống như ở phần đơn hàng mình đã làm · 2. Tab Đã nhận chờ nhập kho: thêm dấu tích ở đầu mỗi đơn hàng (cả tích chọn tất cả) kèm với thao tác ấn Nhập kho để đỡ phải vào máy tính mới nhập kho được · 3. Tab Hàng hỏng chờ khiếu nại: cũng kèm dấu tích để chọn Nhập kho hoặc Báo hỏng mất hàng".

## 1. Ba hạng mục — làm xong gì

| # | Anh yêu cầu | Trên app bây giờ |
|---|---|---|
| 1 | Bấm một đơn hoàn → Chi tiết đơn hàng | Bấm thẻ đơn ở mọi danh sách của Kho › Đơn hoàn mở đúng hộp "Chi tiết đơn hàng" của tab Đơn hàng (`OrderDetailSheet`, cùng một component, không chép). |
| 2 | Thẻ "Đã nhận · chờ nhập kho": ô tích từng đơn + Chọn tất cả + Nhập kho | Ô tích đứng đầu mỗi thẻ, hàng "Chọn tất cả" ở đầu danh sách, thanh nổi đáy màn "Đã chọn N đơn" với nút chính **Nhập kho** và nút phụ **Báo hỏng / mất**. |
| 3 | Thẻ "Hàng hỏng · chờ khiếu nại sàn": ô tích + Nhập kho hoặc Báo hỏng mất hàng | Cùng ô tích + Chọn tất cả; thanh nổi có nút chính **Nhập kho** (nhập kho LẠI) và nút phụ **Chốt hỏng / mất**. |

Mọi thao tác đi qua một hộp xác nhận nói rõ hệ quả lên tồn kho và dòng "Thất thu hàng mất/hỏng", rồi hiện kết quả đúng số máy chủ trả.

## 2. Cách hiểu thẻ Hàng hỏng — ANH ĐÃ CHỐT 03/12 ("Đúng, giữ vậy")

Đơn ở thẻ "Hàng hỏng · chờ khiếu nại sàn" vốn ĐÃ là đơn báo hỏng, nên hai nút anh nêu em hiểu như dưới. Em hỏi đúng một câu: "Thẻ Hàng hỏng: Nhập kho = nhập kho lại, Báo hỏng = chốt không được đền — đúng ý anh chưa?" — anh trả lời **"Đúng, giữ vậy"** → điểm 1 và 2 đã chốt. Điểm 3 → 5 em có nêu trong cùng báo cáo, anh không phản đối nhưng cũng chưa nói riêng từng điểm — giữ nguyên như đang làm, anh bảo thì sửa:

1. **"Nhập kho" ở thẻ Hàng hỏng = nhập kho lại.** Kho báo hỏng nhầm, hoặc hàng kiểm lại vẫn bán được: cộng lại tồn, đơn về "Đã nhập kho", gỡ mốc báo hỏng → giá vốn của đơn RÚT khỏi Thất thu hàng mất/hỏng. Ghi chú đơn nối thêm "Nhập kho lại sau khi báo hỏng".
2. **"Báo hỏng mất hàng" ở thẻ Hàng hỏng = chốt hỏng / mất, sàn / hãng không đền.** Đơn rời danh sách chờ khiếu nại (DAMAGED → WRITTEN_OFF), tiền đền bù = 0, không cộng tồn, giá vốn vẫn nằm ở Thất thu như lúc báo hỏng. Đây đúng là nhánh "Không được đền bù" của nút "Cập nhật khiếu nại" trên web. Nhãn nút em đặt **"Chốt hỏng / mất"** để khỏi trùng chữ với "Báo hỏng / mất" của thẻ bên kia.
3. **Nút phụ "Báo hỏng / mất" ở thẻ "Đã nhận · chờ nhập kho" là em tự thêm** (anh chỉ nêu Nhập kho) cho đủ hai lối như thanh hàng loạt của web. Muốn gỡ: bỏ phần tử thứ hai của `RETURN_BULK_ACTIONS.RECEIVED` trong `hubsell-mobile/src/lib/return-bulk.ts` và sửa thanh thành một nút.
4. **Đơn ĐƯỢC đền bù vẫn nhập số tiền trên web** (cần ô gõ số tiền; app chưa có). Hộp xác nhận của "Chốt hỏng / mất" có ghi câu này.
5. **Nhãn trạng thái sau khi chốt vẫn là nhãn cũ của `RETURN_STATUS.WRITTEN_OFF`** — em không đổi chữ nào của nhãn trạng thái trong lượt này.

## 3. Cây tệp (mỗi tệp một việc)

```
hubsell-mobile/src/
├─ lib/return-bulk.ts                 LUẬT THUẦN: danh sách nào có ô tích, việc của từng danh sách (nhãn, lời hệ quả),
│                                     chọn / chọn tất cả / tỉa lựa chọn, tổng đơn + sản phẩm, câu báo kết quả
├─ lib/__tests__/return-bulk.test.ts  20 ca (node:test, không cần RN)
├─ api/warehouse.ts                   + bulkInboundReturns · bulkDamagedReturns · bulkWriteOffReturns
├─ components/ReturnOrderCard.tsx     thẻ MỘT đơn hoàn (tách khỏi màn), ô tích đầu thẻ khi được phép
├─ components/ReturnsBulkBar.tsx      thanh nổi "Đã chọn N đơn" + hai nút — chỉ mở hộp, không gọi máy chủ
├─ components/ReturnsActionSheet.tsx  hộp xác nhận → đang chạy → kết quả (một hộp, ba chặng)
├─ components/OrderDetailSheet.tsx    + prop basicOnly (người không có quyền Đơn hàng: không gọi tra đơn)
├─ components/OrderDetailPanel.tsx    + prop showTracking
└─ screens/WarehouseHubPage.tsx       màn: giữ bộ lọc + lựa chọn, ráp các khối trên

backend/src/
├─ lib/return-bulk.ts                 + nguồn của lượt nhập kho (PROCESS | DAMAGED), REINBOUND_NOTE
├─ routes/orders.ts                   POST /api/orders/returns/bulk-inbound nhận thêm from: "DAMAGED"
└─ routes/warehouse.ts                POST /api/warehouse/returns/bulk-write-off (MỚI)
```

Màn không tự tính gì về trạng thái: mọi quyết định "đơn này tích được không", "nút nào", "câu nào" nằm ở `lib/return-bulk.ts` và có test.

## 4. Hành vi trên app

- **Ô tích chỉ có** khi đang lọc đúng một trong hai thẻ "Đã nhận · chờ nhập kho" / "Hàng hỏng · chờ khiếu nại sàn" (`returnBulkStatusOf`). Danh sách trộn, tab "Chờ nhận hoàn", các trạng thái đã xong việc: không có ô tích, chỉ bấm xem chi tiết.
- **Chọn tất cả** = tích mọi đơn tích được của danh sách đang lọc, tối đa 100 đơn một lượt (bằng trần `RETURN_BULK_MAX` của máy chủ). Danh sách mới tải 20 dòng mà còn nữa thì app tải nốt tới 100 rồi mới tích — không thao tác trên đơn chưa hiện ra màn. Quá 100 có dòng nhắc "xử lý xong tải tiếp".
- **Lựa chọn gắn với bộ lọc** (thẻ · sàn · ô tìm): đổi bộ lọc là bỏ chọn; danh sách tải lại thì tự tỉa các đơn đã rời màn hoặc đã đổi trạng thái (`pruneSelection`).
- **Hộp xác nhận**: "N đơn · M sản phẩm" + câu hệ quả; riêng "Báo hỏng / mất" có bốn chip lý do như web (Hỏng / vỡ · Thiếu hàng · Bị tráo hàng · Mất, kiện không về), không bắt buộc. Không có ô gõ chữ (bàn phím che nút trong hộp trượt đáy là lỗi đã gặp ở iOS).
- **Kết quả**: số đơn xử lý được, số sản phẩm THỰC cộng vào tồn (máy chủ trả), số đơn bỏ qua vì người khác vừa xử lý, mã các đơn lỗi (tối đa 5 mã). Cộng ít hơn số sản phẩm vừa xác nhận thì có dòng giải thích (hàng đã được cộng lại từ lúc hủy đơn, hoặc sản phẩm chưa nối Tổng kho). Tồn không đổi thì nói "tồn kho không đổi", không in "cộng 0 sản phẩm".
- **Lỗi mạng / máy chủ**: hộp đứng lại ở bước xác nhận kèm dòng đỏ, các đơn đang tích giữ nguyên để bấm lại.
- **Xong một lượt**: bỏ chọn, tải lại danh sách + bốn thẻ số (không nháy khung chờ).

## 5. Máy chủ — hai thay đổi, phải lên prod TRƯỚC khi app mới tới tay khách

| Đường | Thay đổi | Ghi |
|---|---|---|
| `POST /api/orders/returns/bulk-inbound` | Nhận thêm `from: "DAMAGED"` (không gửi = hành vi cũ; giá trị lạ → 400) | DAMAGED → RECEIVED_INTACT: cộng tồn qua `restoreReturnedStockTx` (chốt `stockRestoredAt`, đơn đã cộng lúc hủy không cộng lần hai), `returnDamagedAt = null`, nối ghi chú. Lối thường (web đang dùng) không đụng đơn hỏng. |
| `POST /api/warehouse/returns/bulk-write-off` | MỚI. Body `{ ids, note? }`, tối đa 100 | DAMAGED → WRITTEN_OFF, `compensationAmount = 0`, không đụng tồn, không đổi `returnDamagedAt`. Trả `{ processed, skipped }`. |

Thêm một rào chung cho cả hai lối nhập kho: câu ghi trạng thái có điều kiện theo trạng thái nguồn; nếu giữa chừng đơn đã bị người khác đổi (`count === 0`) thì giao dịch của đơn đó lùi lại (không cộng tồn) và đơn tính vào "bỏ qua".

App cũ gọi máy chủ mới: không ảnh hưởng (không gửi `from`). App mới gọi máy chủ cũ: "Nhập kho" ở thẻ Hàng hỏng sẽ bị máy chủ cũ hiểu là lối thường → bỏ qua hết đơn (báo "Không đơn nào còn ở trạng thái xử lý được"); "Chốt hỏng / mất" báo lỗi 404. Vì vậy **thứ tự: push backend → Render lên bản mới → rồi mới OTA / nộp kho**.

## 6. Quyền

- Nhập kho / Báo hỏng đi dưới `/api/orders` → cần quyền **Đơn hàng**; Chốt hỏng / mất đi dưới `/api/warehouse` → cần **Đối soát đơn hoàn**. App chỉ hiện ô tích khi tài khoản có quyền Đơn hàng (`accessOf(user).orders`) — người vào được màn này luôn đã có quyền Đối soát đơn hoàn.
- Nhân viên chỉ có "Đối soát đơn hoàn": vẫn xem danh sách, bấm đơn ra Chi tiết đơn hàng bản rút gọn (`basicOnly`: không gọi tra đơn, không có Hành trình vận chuyển), chân danh sách ghi rõ việc xử lý cần quyền Đơn hàng.
- Lỗ có sẵn, không sửa trong lượt này: nhân viên chỉ có "Đối soát đơn hoàn" cũng không quét nhận hoàn được (đường `lookup` nằm dưới `/api/orders`) — cả web lẫn app.

## 7. Tài chính — không đổi công thức

- Sổ cái đơn tự tính lại khi `returnStatus` đổi (trigger có sẵn), không tăng phiên bản công thức.
- Nhập kho lại đưa đơn về đúng trạng thái RECEIVED_INTACT đã có; `lib/damaged-loss.ts` chỉ đếm DAMAGED + WRITTEN_OFF nên đơn tự rời dòng Thất thu.
- Chốt hỏng / mất cho ra đúng dữ liệu của nút "Không được đền bù" trên web.
- Không có công thức quảng cáo nào đổi → không chạy mô phỏng quảng cáo.

## 8. Test và chạy thử

- Mobile (node:test): `return-bulk` 20/20 · `return-shipping` 10/10 · `permissions` 9/9. `tsc` sạch. ESLint sạch ở mọi tệp mới / tệp con đã đụng; `WarehouseHubPage.tsx` còn đúng 3 lỗi CÓ SẴN từ trước lượt này (setState trong effect ×2, đọc ref khi render) — không do thay đổi này, để nguyên.
- Backend (vitest, DB thật của máy local, gọi qua route HTTP): `return-bulk` + `stock-returns` 33/33 (thêm 11 ca: nhập kho thường không đụng đơn hỏng · nhập kho lại cộng một lần + gỡ mốc + ghi chú · `from` DAMAGED bỏ qua đơn không hỏng · shop cộng tồn lúc hủy chỉ đổi trạng thái · `from` lạ 400 · chốt hỏng · 400 khi thiếu ids · đơn shop khác không bị đụng) · `damaged-loss` 16/16. `tsc` sạch.
- Chạy thử trên local (tài khoản thử, 24 đơn chờ nhập kho + 6 đơn hỏng đủ ca: mã đơn 14 → 19 ký tự, đơn nhiều dòng hàng, đơn đã cộng tồn lúc hủy, đơn chưa nối sản phẩm), đối chiếu DB sau từng bước:

| Bước | Màn báo | DB |
|---|---|---|
| Nhập kho 3 đơn (5 sản phẩm; 1 đơn đã cộng lúc hủy, 1 đơn chưa nối kho) | "Đã nhập kho 3 đơn · cộng 3 sản phẩm vào tồn kho" | 3 đơn RECEIVED_INTACT; tồn +2 thắt lưng, +1 ví = +3; đơn đã cộng lúc hủy giữ nguyên mốc cũ |
| Báo hỏng / mất 2 đơn, lý do Thiếu hàng | "Đã báo hỏng / mất 2 đơn" | 2 đơn DAMAGED, ghi chú "Thiếu hàng" |
| Nhập kho lại đúng 2 đơn đó | "Đã nhập kho 2 đơn · cộng 5 sản phẩm vào tồn kho" | RECEIVED_INTACT, `returnDamagedAt` null, ghi chú "Thiếu hàng · Nhập kho lại sau khi báo hỏng"; tồn +3 thắt lưng, +2 túi |
| Chốt hỏng / mất 1 đơn | "Đã chốt hỏng / mất 1 đơn" | WRITTEN_OFF, đền bù 0, tồn không đổi |
| Giả lập mất mạng lúc xác nhận | Dòng đỏ "Không kết nối được máy chủ…", hộp đứng lại, đơn vẫn tích | Không đổi |

- Soi màn: 375×812 sáng; 320×640 tối (thanh nổi, hộp xác nhận, hộp kết quả, Chi tiết đơn hàng). Lỗi tìm ra khi soi và đã sửa: nút chính của hộp xác nhận bị cắt chữ ở 320 px ("Báo hỏng / mất 2 đ…") → nút Hủy chỉ rộng vừa chữ, nút chính lấy phần còn lại, dưới 360 px bỏ biểu tượng, chữ tự co nhẹ trên máy thật.

## 9. Rà ca âm / 0 / rỗng (checklist DUA-APP mục 9)

| Nhánh hiển thị | Ca | Kết quả |
|---|---|---|
| Hàng "Chọn tất cả" | Danh sách rỗng / đang tải / lỗi / không đơn nào tích được | Ẩn, về tiêu đề "Danh sách đơn hoàn" như cũ |
| Ô "Chọn tất cả" | 0 đơn tích · tích một phần · tích đủ · id lạ còn sót | Trống · gạch ngang · tích · không tính id lạ (test) |
| "N đơn · M sản phẩm" | Số lượng âm / NaN / chuỗi / đơn không dòng hàng | Bỏ qua phần lạ, không ra số âm (test) |
| Câu kết quả | processed 0 · skipped > 0 · failed > 5 mã · số âm từ máy chủ · thiếu trường | Trung tính / cảnh báo đúng, gom "và n đơn khác", không in số âm (test) |
| "cộng 0 sản phẩm" | Mọi đơn đã cộng lúc hủy | In "tồn kho không đổi (…)" |
| Thanh nổi | Màn 320 px, nhãn dài nhất "Chốt hỏng / mất" | Vừa một hàng, không cắt (đã đo) |
| Giao diện tối | Thẻ đang tích, thanh nổi, hộp xác nhận, chip lý do | Đọc được (đã soi 320 px) |

Thấy khi soi nhưng KHÔNG thuộc lượt này (component dùng chung với tab Đơn hàng, có từ trước): ở màn 320 px dòng "Tiền hàng (chưa gồm ship, voucher)" trong Chi tiết đơn hàng cắt số thành "219.0…".

## 10. Chưa làm / chưa kiểm

- Chưa thử máy thật (iOS / Android), chưa thử cỡ chữ máy lớn, chưa thử với bàn tay đeo găng ở kho.
- Chưa chốt số phiên bản: `app.json` đang 1.6.0 (đã nộp hai kho 01/12). Bản này có JS thuần, đi được OTA; nếu nộp kho cùng bản sửa mua gói Apple thì cần anh chốt số.
- Web chưa có hai thao tác mới cho đơn đang báo hỏng (web vẫn chỉ có "Cập nhật khiếu nại" từng đơn).
- Mục 2: điểm 1–2 anh đã chốt 03/12; điểm 3–5 giữ nguyên, chưa có lời riêng của anh.

## 11. Commit + push 03/12 — và việc tiếp theo

- Anh: "Đúng, giữ vậy" (cách hiểu thẻ Hàng hỏng) → "Commit + push". Commit `064ffcda`, push 14:33 03/12, đúng 18 tệp của phần này; Apple IAP "Phí dịch vụ App Store", migration chỉ mục 01/12, `hubsell-marketing/`, `tools/dung-video/` vẫn để ngoài.
- Trước khi commit: toàn bộ test backend 3.498 đạt, đỏ 6 ca cũ không liên quan (realized-pnl-ledger / ads-rows-ledger / channel-delete / order-ledger trên DB máy local); `tsc` hai gói sạch.
- **Backend prod đã có bản mới (kiểm chỉ đọc, không đăng nhập):** 14:34:00 `/health` còn `76d7fffb`; **14:35:12 `/health` trả `064ffcda`**; hai đường `POST /api/orders/returns/bulk-inbound` và `POST /api/warehouse/returns/bulk-write-off` trả 401 khi chưa đăng nhập (đường mới đã có, không còn 404). CHƯA gọi thật trên prod bằng tài khoản nào, chưa kiểm worker (bản này không có mã worker).
- Ngay sau khi push anh nhắn **"Mình còn sửa tiếp đó em nhé"** → app CHƯA build, chưa OTA, chưa đặt số phiên bản; đợi anh nêu các điểm sửa tiếp. Khách chưa thấy gì mới trên app; máy chủ mới không đổi hành vi của app / web đang chạy (tham số `from` không gửi = như cũ).
