# Phân bổ dòng tiền theo gian hàng — Nguyên lý thiết kế

> Chốt với chủ shop 14/08/2026. Đọc lại tài liệu này TRƯỚC KHI làm phần TikTok
> (mục cuối cùng có kế hoạch sẵn). Code chính: `backend/src/routes/finance.ts`
> (GET/POST `/api/finance/cash-flow*`), `backend/src/integrations/shopee/wallet.ts`,
> `frontend/src/components/finance/cash-flow-table.tsx`.

## Nguyên lý cốt lõi

1. **Mỗi cột trả lời "tiền đang ở đâu" — KHÔNG mô phỏng.** Cột nào không lấy
   được số THẬT từ sàn thì hiển thị "—", tuyệt đối không bịa số bằng công thức
   cộng trừ lũy kế (bài học: cột Ví sàn mô phỏng cũ báo ANO 167tr trong khi ví
   thật chỉ ~72tr — "Seller nhìn vào lại tưởng mình có nhiều tiền").
2. **Chỉ tính đơn ĐÃ BÀN GIAO vận chuyển** (`SHIPPING`) vào dòng tiền dự kiến.
   Đơn còn trong kho (PENDING/PROCESSED) tỷ lệ hủy cao → lạc quan ảo.
3. **Đơn đã quyết toán KHÔNG cộng theo từng đơn** — tiền của nó đã nằm trong số
   dư ví thật hoặc đã về bank; cộng thêm là đếm hai lần. Vì lý do này chi phí
   vận hành nguồn PLATFORM_WALLET/BANK_ACCOUNT cũng bỏ khỏi bảng (số dư thật
   tự phản ánh), chúng vẫn ở nguyên các trang P&L.
4. **"Tổng doanh thu dự kiến" = Chưa thanh toán + Ví sàn** (từ 09/10/2026;
   trước đó = Đang giao + Chờ đối soát + Ví sàn) — tiền còn nằm NGOÀI ngân
   hàng, sẽ về tay chủ shop. Tiền đã về bank là quá khứ đã cầm chắc, không
   thuộc "dự kiến" nên không cộng.
5. **Cột "Về Ngân hàng" chỉ tính 30 ngày gần nhất** — lũy kế all-time phình mãi
   vô nghĩa; 30 ngày khớp thói quen đối chiếu sổ bank theo tháng của kế toán.
6. **Real-time:** mở bảng là frontend gọi `POST /cash-flow/refresh` chạy NGẦM
   (hiện số đã sync ngay, sàn trả về xong thì số tự thay); cron giờ trong
   `order-auto-sync.ts` là lưới đỡ. Lỗi từng gian gom vào `errors[]` hiển thị
   cảnh báo vàng — không nuốt im lặng. **Từ 04/12/2026** lượt tự động khi mở bảng
   bỏ qua gian vừa đồng bộ trong 10 phút — xem mục "Làm mới: bỏ qua gian vừa đồng
   bộ" bên dưới; nút "Làm mới" vẫn kéo đủ.
7. **Vòng đời gian đã ngắt kết nối** (`Channel.disconnectedAt`, chốt 14/08):
   ngắt xong vẫn HIỂN THỊ 30 ngày kèm nhãn mờ "Đã ngắt" — cho tiền đang giao /
   chờ đối soát về nốt — rồi backend tự ẩn khỏi bảng; nối lại là hiện lại ngay
   (`disconnectedAt` về null). Gian đã ngắt KHÔNG được gọi API refresh (token
   chết chỉ sinh cảnh báo nhiễu); mọi điểm chuyển status ACTIVE/DISCONNECTED
   đều phải set/clear `disconnectedAt` (webhook có guard đổi trạng thái thật
   mới ghi để không reset đồng hồ 30 ngày).

## Cột "Chưa thanh toán" thay "Đang giao" + "Chờ đối soát" (09/10/2026, anh Trung chốt)

**Vì sao đổi:** hai cột cũ cộng từ ĐƠN trong app. Probe prod 09/10
(`backend/scripts/shopee-income-probe.ts`): ANO Official Store có 1.885 đơn đã
giao hơn 30 ngày vẫn `isSettled=false` → "chờ đối soát" 399,8tr trong khi Seller
Center báo chưa thanh toán 16,07tr; cột "đang giao" 19,15tr (ước tính net của 122
đơn SHIPPING) còn lớn hơn cả tổng chưa thanh toán của sàn — một phần đơn SHIPPING
trong app đã xong trên sàn. Sổ cái KHỚP bảng Order (không phải lỗi sổ); lỗi gốc là
đơn lịch sử không được đánh dấu quyết toán (việc riêng, chưa làm).

**Số sàn tự công bố, một call/gian, lưu `Channel.pendingIncome` + `pendingIncomeSyncedAt`:**

| Sàn | Nguồn | Ghi chú |
|---|---|---|
| Shopee | `GET /api/v2/payment/get_income_overview` → `response.total_income.pending_amount` (API mới 14/10/2025; shop VN = Local chỉ có Pending/Released, gửi `income_status=0` bị error_param). `released_amount` = ô "Đã thanh toán · Tổng cộng". | Prod 09/10: `total_income` nằm TRONG `response` (ví dụ docs đặt ngang hàng `error` — đọc cả hai, `lib/pending-income.ts`). Gian ít đơn: Σ `get_income_detail` (income_status=2, danh sách ở `response.list`, mỗi dòng `estimated_escrow_amount`) = đúng pending_amount. Phân trang detail >50 đơn chưa kiểm. |
| TikTok | `GET /finance/202507/orders/unsettled` → `sum_est_settlement_amount` (chuỗi), chỉ gửi `search_time_ge` = 01/01/2025, page_size 20. | Docs: "estimated amount, subject to change before settlement". Tổng đúng cho CẢ tập: đã kiểm gian thật 27/12/2026 (132 dòng / 2 trang, Σ dòng = tổng sàn báo). |
| Lazada | KHÔNG có API (Finance API chỉ 4 endpoint: GetPayoutStatus, QueryAccountTransactions, QueryLogisticsFeeDetail, QueryTransactionDetails — toàn số đã chốt/đã chi). | Lùi về Σ đang giao + chờ đối soát từ đơn, `pendingIncomeSource = ORDERS`, tooltip nói rõ. |
| Offline | null → "—". | |

**Luồng:** `POST /cash-flow/refresh` (mở bảng / nút Làm mới) gọi cùng lượt với
sync ví; cron giờ `order-auto-sync.ts` gọi sau sync rút ví (Shopee) / payout
(TikTok). Sàn không trả số → giữ số cũ. Shopee/TikTok chưa sync lần nào → null
("—"), KHÔNG lùi về số đơn (đang phồng). Payload GET vẫn trả `inTransit` /
`pendingSettle` để đối chiếu, bảng không hiển thị.

## Số Shopee THIẾU đơn trả tiền khi nhận hàng đang trên đường (27/12/2026, khách báo — đã đo, CHƯA sửa)

**Khách nói đúng.** `pending_amount` của Shopee chỉ gồm đơn mà sàn ĐÃ CẦM TIỀN người mua (`pay_time` có giá trị):
đơn trả trước tính ngay từ lúc trả tiền (kể cả chưa gửi hàng); đơn trả tiền khi nhận hàng (COD) chỉ tính khi đã giao xong.
Câu "gồm mọi đơn đã bàn giao vận chuyển" ghi ở 09/10 là SAI với Shopee.

Đo thật lúc ~10:00 27/12 (chỉ đọc: `get_income_overview` + `get_income_detail` + `get_order_detail`), gian Đồ Thờ Vạn Phúc,
74 đơn chưa quyết toán. Sàn báo 10.948.360, Σ 43 dòng khớp từng đồng:

| Trạng thái Shopee | Trả trước | COD |
|---|---|---|
| Chưa gửi (READY_TO_SHIP, PROCESSED) | 6 đơn · 746.809 — CÓ trong số sàn | 13 đơn · 3.795.037 — không |
| Đang vận chuyển (SHIPPED) | 12 đơn · 2.491.978 — CÓ | **17 đơn · 8.999.928 — KHÔNG** |
| Đã giao, chờ khách xác nhận (TO_CONFIRM_RECEIVE) | 7 đơn · 3.508.274 — CÓ | 16 đơn · 2.641.086 — CÓ |
| Đang hoàn (TO_RETURN) | 1 đơn · 905.230 — CÓ | 1 đơn · 654.983 — CÓ |

Thêm 1 đơn UNPAID 136.970, không có trong số sàn. `Order.expectedPayout` trong app bằng `estimated_escrow_amount` của sàn
ở mọi nhóm có mặt trong danh sách, từng đồng → số ước tính của app dùng được cho phần thiếu.

**TikTok không bị:** gian and.not.or cùng lúc, `/orders/unsettled` có đủ 37 đơn COD đang giao chưa thu tiền (6.545.690).
**Lazada** cộng từ đơn trong app nên không theo luật này (chưa đo riêng).

### Khảo sát lại trước khi làm (27/12 ~10:10, anh: "tránh ảnh hưởng mô hình lớn và gây lag") — CHƯA code, chờ anh chốt

Chỉ đọc mã + danh mục database + `pg_stat_statements`; không quét bảng đơn (giờ bán).

**1. Lượt gọi sàn: không thêm.**
- Dấu "đơn COD" (`cod`, trường mặc định) và "sàn đã thu tiền" (`pay_time`, đã nằm trong `ORDER_DETAIL_FIELDS`) về sẵn trong
  `get_order_detail` mà luồng ghi đơn gọi mỗi khi đơn về / đổi trạng thái. Mã CHƯA LƯU hai trường này: `Order.paymentStatus`
  chỉ chia UNPAID / PAID theo `order_status`, nên đơn COD đang đi luôn mang "PAID".
- Tiền dự kiến từng đơn có sẵn: `Order.expectedPayout` (từ `get_escrow_detail`, đã gọi sẵn) → sổ cái `platformRevenue` = số ở
  bảng Lãi/Lỗ thực hiện. Gian khách: sổ cái nhóm đang giao 17.641.266 = Σ `expectedPayout` bốn nhóm đang giao ở bảng trên.
- Vậy bảng Lãi/Lỗ thực hiện có TIỀN, không có DẤU "sàn chưa thu tiền". Thiếu đúng một dấu.

**2. Tải của đường đang chạy (12/10 → 27/12, 76 ngày):** GET `/cash-flow` ~2.150 lượt / ngày. Mỗi lượt: câu đếm sổ bẩn của cả shop
TB 128 ms, đọc đĩa ~3,6 MB, lâu nhất 62 giây; câu cộng tiền treo TB 41 ms, ~0,7 MB, lâu nhất 24 giây. Kết quả hai câu này chỉ
hiện cho gian Lazada (9 gian đang nối). Chỉ mục tiền treo `order_ledger_open_cash_idx` 19,7 MB / ~350 nghìn dòng; 231 gian Shopee
đang nối; bảng Order 2,06 triệu dòng / 1,18 GB. → ⛔ không thêm câu nào vào GET.

**3. Phương án đề xuất (A):**
- Order thêm 2 cột NULL (`isCod`, `paidAt`): không chỉ mục mới, không đụng trigger sổ cái, không tăng phiên bản sổ.
- Ghi ngay trong chỗ ghi đơn Shopee đang có (so trước khi ghi như các cột khác).
- Tính ở `syncShopeePendingIncome` (nhịp giờ của worker + lượt làm mới, cùng lúc lấy số sàn): một câu cho một gian, đi qua chỉ mục
  tiền treo có sẵn rồi tra Order theo khóa chính; kết quả lưu 2 cột trên Channel. GET chỉ đọc cột đã lưu.
- Không điền bù: đơn đang đi từ trước ngày lên bản chưa có dấu, phần cộng thêm đầy dần theo thời gian đi đường (chưa đo, ước vài
  ngày). Muốn đủ ngay thì điền bù một lần = (số đơn Shopee đang giao) / 50 lượt gọi; gian khách này 2 lượt.
- Hai lát: (1) lưu dấu + tính bóng, chưa hiện, so với `get_income_detail` trên vài gian; (2) hiện số + sửa chú thích (web), app
  nhận số từ máy chủ.

**4. Không chọn:** (B) cờ trên dòng sổ cái — không thêm lượt đọc nào nhưng phải thay trigger trên Order + mã tính sổ; (C) chỉ mục
cục bộ mới trên Order — phải dựng chỉ mục trên bảng 1,18 GB; (D) đọc `get_income_detail` mỗi lượt — 1 lượt gọi / 50 đơn chờ trả;
⛔ quay lại cộng cả cột từ đơn trong app (phồng, lý do ở mục trên).

**5. Chưa đo:** câu của mục 3 trên gian có tập tiền treo lớn nhất (đo đêm, trước khi bật); đơn COD giao thất bại quay đầu rơi vào
trạng thái nào; `pay_time` của đơn COD có luôn về cùng lúc sàn báo đã giao không (mới thấy ở một gian, 33 đơn COD).

### Lát 1 đã làm ở máy (27/12 10:17, anh: "Làm lát 1") — LIVE `e6136e5e` 10:42 27/12 (xem tiểu mục "Đã đẩy"); giao diện chưa đổi

**Làm gì:** lưu dấu COD + giờ sàn thu tiền trên đơn Shopee, tính bóng "tiền đơn COD đang trên đường" lúc đồng bộ, lưu trên gian.
Không thêm lượt gọi sàn, không thêm câu nào vào GET `/cash-flow`, không chỉ mục mới, không đụng trigger / phiên bản sổ cái.

- Migration `20261227110000_order_cod_paid_at`: `Order.isCod`, `Order.paidAt`, `Channel.codInTransit`, `Channel.codInTransitCount`
  (đều NULL, chỉ sửa metadata; khóa `Order` + `Channel` chớp mắt, có `lock_timeout` + thử lại như các lần trước).
- `lib/cod-payment.ts` (thuần): đọc `cod` + `pay_time` của `get_order_detail`, chỉ ghi khi khác; ngưỡng 60 ngày (tự chọn);
  công tắc tắt gấp `SHOPEE_COD_TRANSIT=0` (đặt ở cả web lẫn worker).
- `shopee/service.ts`: hai cột vào `SHOPEE_EXISTING_SELECT`, `planShopeeOrderUpdate`, và lúc tạo đơn.
- `services/order-ledger.ts` `ledgerCodInTransit(ownerId, channelId)`: một câu cho một gian, đi qua `order_ledger_open_cash_idx`
  (chỉ 3 mảnh tháng gần nhất) rồi tra `Order` theo khóa chính; tiền = `expectedPayout`, đơn chưa có ước tính cộng 0.
- `shopee/wallet.ts` `syncShopeePendingIncome`: tính phần COD cùng lúc lấy số sàn, ghi chung MỘT lần ghi gian; câu tính lỗi thì
  số sàn vẫn ghi.
- Script chỉ đọc `backend/scripts/shopee-cod-transit-probe.ts <mã shop | mã gian>`: so dấu của app với danh sách chờ trả của sàn.

**Đã kiểm ở máy:** `tsc` sạch, `npm run build` qua; test mới `lib/__tests__/cod-payment.test.ts` + `integrations/__tests__/cod-in-transit-db.test.ts`
(DB dev, gian tự dựng) + 3 ca thêm trong `order-sync-write.test.ts`; 96 tệp / 1.107 ca liên quan xanh. Kế hoạch câu tính trên DB dev:
chỉ mục tiền treo → vòng lặp → `Order_pkey`, cắt mảnh theo ngày đúng.

**Sẽ xảy ra sau khi lên bản (biết trước):**
- Đơn Shopee nào được đọc lại lần đầu sẽ có MỘT lần ghi thêm (điền dấu). Phần lớn rơi vào đơn vừa đổi trạng thái (vốn đã ghi);
  phần thuần thêm là đơn nằm trong 30 phút chồng lấn của lượt quét. Lượt quét đó được đếm là "có thay đổi" nên nhịp quét của gian
  về mức nhanh một lần rồi tự giãn lại.
- Đơn đang đi từ trước ngày lên bản chưa có dấu → số tính bóng thấp hơn thật trong vài ngày đầu, đầy dần.

**CHƯA kiểm (làm sau khi lên bản, trước lát 2):**
1. Chạy script đối chiếu trên vài gian (gian khách báo + một gian nhiều đơn): hai dòng "phải = 0" phải bằng 0.
2. Đo câu tính trên gian có tập tiền treo lớn nhất, ban đêm.
3. Đơn COD giao thất bại quay đầu rơi vào trạng thái nào; `pay_time` có luôn về cùng lúc sàn báo đã giao.
4. Câu chỉ đọc xem số bóng: `SELECT "shopName","pendingIncome","codInTransit","codInTransitCount","pendingIncomeSyncedAt" FROM "Channel" WHERE "channelName"='SHOPEE' AND status='ACTIVE' ORDER BY "codInTransit" DESC NULLS LAST LIMIT 20;`

**Đẩy:** bản có đổi máy chủ + migration khóa bảng `Order` → đẩy sau 23:00, ⛔ không đẩy giữa giờ bán. Đường lui: `SHOPEE_COD_TRANSIT=0`
(ngừng câu tính); hai cột trên đơn vô hại, không cần gỡ.
**Lát 2:** xem tiểu mục kế.

### Lát 2 đã làm ở máy (27/12 10:33, anh: "Commit và làm lát tiếp theo") — LIVE `e6136e5e` 10:42 27/12 (xem tiểu mục "Đã đẩy"); mặc định CHƯA hiện

**Làm gì:** bảng Phân bổ dòng tiền cộng phần COD đang trên đường vào ô "Tiền đang giao" của gian Shopee, chú thích tách hai
phần. Có công tắc: lên bản xong vẫn chạy bóng, đối chiếu xong mới bật — một lần deploy cho cả hai lát.

- Biến `SHOPEE_COD_TRANSIT` nay có ba mức (`lib/cod-payment.ts` `codInTransitMode`): trống = chạy bóng (mặc định) ·
  `show` = cộng + hiện (chỉ web đọc; lưu biến trên Render thì web khởi động lại, không cần đẩy mã) · `0` = tắt câu tính (web + worker). Giá trị lạ = chạy bóng.
- GET `/cash-flow` (`routes/finance.ts`): đọc thêm 2 cột đã lưu trên gian — không thêm câu truy vấn. Dòng trả thêm
  `pendingIncomePlatform` (số sàn nguyên bản), `codInTransit`, `codInTransitCount`; khi `show`, `pendingIncome` của gian
  Shopee = số sàn + phần COD, `totalExpected` theo đó. Phép ghép là hàm thuần `pendingWithCod` (sàn chưa báo số → "—",
  không lấy phần COD đứng một mình; gian chưa được tính → giữ số sàn).
- Web (`components/finance/cash-flow-table.tsx`, `lib/cash-flow-pending.ts`): ô hiện TỔNG; gian có phần COD > 0 thì con số
  có gạch chấm, trỏ vào hiện hộp ba dòng "Shopee báo Chưa thanh toán: X / + N đơn trả tiền khi nhận hàng đang giao: Y /
  cập nhật …". Chú thích tiêu đề cột thêm một câu về Shopee, chỉ khi bảng có gian được cộng. Chú thích cột Tổng sửa chữ cũ
  "Chưa thanh toán + Ví sàn" → "Tiền đang giao + Ví sàn" (khớp tên cột từ 23/10).
- App: không sửa. App đọc `pendingIncome` nên bật `show` là thấy tổng mới, không cần OTA; app không có hộp tách hai phần.
- Ở máy: `backend/scripts/dev-seed-cod-transit.ts` (shop thử 7 gian, đủ ca) + cấu hình `backend-http-cod-show` trong
  `.claude/launch.json`.

**Đã kiểm ở máy:** `tsc` máy chủ + web sạch, eslint 2 tệp web sạch, build máy chủ qua; 102 tệp / 1.189 ca máy chủ + 6 ca web xanh.
Soi shop thử: 439.948.288 = 310.948.360 + 128.999.928; nền sáng + tối; 375 / 1280 / 1700 — số một dòng, nằm trong ô; hộp chú
thích ở 375 nằm trọn màn (16 → 359 px). Ảnh đã gửi anh.
**CHƯA kiểm:** build web chạy TRƯỚC lần sửa cuối của ô (đổi sang hộp chú thích) — chạy lại `npm run build` trước khi đẩy; app
(chưa mở app với `show`); màn cảm ứng: hộp chú thích mở bằng trỏ chuột, bấm trên điện thoại không mở (như mọi dấu hỏi của bảng).

**Trình tự lên bản:** đẩy cả hai lát sau 23:00 (riêng, không kèm Hubsell Packing) → vài ngày chạy bóng → chạy
`shopee-cod-transit-probe.ts` trên gian khách báo + một gian nhiều đơn, đo câu tính gian lớn nhất ban đêm → anh cho bật thì đặt
`SHOPEE_COD_TRANSIT=show` trên web Render. ⛔ Em không tự bật. Đường lui: xóa biến (về chạy bóng) hoặc `0`.

### Đã đẩy cả hai lát (27/12 10:40, anh: "phần này không lớn, em cứ push cả 2 lên đi") — LIVE, đang CHẠY BÓNG

- Đẩy RIÊNG: hai commit `a869844d` (lát 1) + `e6136e5e` (lát 2) đặt thẳng lên bản đang chạy `eda62657`, không kèm 22 commit
  ở máy (Hubsell Packing chưa được đẩy). Ở máy gộp lại bằng `git merge -s ours` (`cecb2c76`, không đổi tệp nào).
- Mốc (giờ VN): đẩy 10:40:12 · migration `20261227110000_order_cod_paid_at` xong 10:41:49 · web máy chủ `/health` =
  `e6136e5e` lúc 10:42:14 · worker ở `e6136e5` (soi trong Shell 10:48) · web Vercel có mã mới lúc 10:48 (dò `codInTransit`
  trong tệp JS của `app.hubsell.vn/finance/analytics`).
- Database: trước khi đẩy (10:39) 0 câu đang chạy, 0 chờ khóa; sau khi lên bản (10:42, 10:49) 0–1 câu đang chạy, 0 chờ khóa;
  `/health` 0,2 giây. Lần này không nghẽn.
- 10:49: 45 đơn Shopee về trong 20 phút đã có dấu (29 COD, 16 trả trước); 10 gian đã có số bóng.
- Trước khi đẩy: kiểm kiểu + test máy chủ và web trên ĐÚNG cây đẩy (cây tạm từ `origin/master`); build web chạy trên cây ở máy
  vì Turbopack từ chối `node_modules` là liên kết thư mục.
- **Đối chiếu gian khách báo (10:49, `shopee-cod-transit-probe.ts`, chỉ đọc):** sàn báo 12.675.478 / 47 đơn chờ trả. App có 53
  đơn đang giao chưa quyết toán: 2 đơn đã có dấu "sàn đã thu" (661.680) — cả 2 có trong danh sách sàn; 51 đơn chưa có dấu
  (đi từ trước khi lên bản) — 36 có trong danh sách, **15 không có (7.561.508) = đúng phần COD đang đi**. Kết luận: KHỚP luật.
  Số bóng của gian này hiện = 0 và chỉ đầy dần khi đơn mới được gắn dấu.
- **OTA: không đẩy.** Hai commit không đổi tệp nào của `hubsell-mobile`; app đọc `pendingIncome` từ máy chủ nên bật `show` là
  thấy tổng mới. ⛔ Không OTA từ master ở máy cho việc này (đang kèm phần app của Hubsell Packing + thay đổi IAP chưa commit).
- **Còn lại (chờ anh):** (a) số đủ ngay thì phải điền bù dấu cho đơn đang giao — viết script hỏi lại sàn 50 đơn / lượt, chạy
  từng gian (gian khách báo: 2 lượt); không điền bù thì đầy dần trong vài ngày; (b) bật `SHOPEE_COD_TRANSIT=show` trên web
  Render khi anh nói — ⛔ em không tự bật; (c) đo câu tính trên gian nhiều đơn treo nhất, ban đêm; (d) mở app sau khi bật.

### Điền bù dấu cho RIÊNG gian khách báo (27/12 ~10:56, anh: "đẩy cho riêng khách này, khách khác chờ đầy dần")

- Script `backend/scripts/shopee-cod-mark-backfill.ts <mã shop | mã gian> [--apply]`: hỏi lại sàn các đơn đang giao chưa có
  dấu (50 đơn / lượt), chỉ ghi `isCod` + `paidAt` (không chạy luồng ghi đơn: không kho, không chuông, không sổ cái), chỉ ghi
  đơn vẫn chưa có dấu; mặc định diễn tập; ghi xong gọi `syncShopeePendingIncome` để số trên gian tính lại ngay.
- Chạy trên Shell worker KHÔNG deploy: chuyển tệp bằng bản nén base64, so mã băm khớp rồi mới chạy; xong đã xóa tệp + tệp
  `/tmp`, `git status` của máy worker = 0 dòng.
- Diễn tập: 49 đơn chưa có dấu, 1 lượt gọi → 15 đơn COD sàn chưa thu (7.561.508), 18 COD đã thu, 16 trả trước.
- Chạy thật: ghi 49 đơn. Trên gian: số sàn 12.663.539, COD đang đi 15 đơn / 7.561.508.
- Đối chiếu lại ngay sau: 15 đơn "COD sàn chưa thu" — 0 đơn có trong danh sách chờ trả của sàn; 37 đơn "sàn đã thu"
  (10.286.355) — 0 đơn thiếu trong danh sách; 0 đơn chưa có dấu. KHỚP luật.
- Gian khác: KHÔNG điền bù, đầy dần (anh chốt). Ô của gian này vẫn hiện số sàn cho tới khi bật `show`.

### ĐÃ BẬT HIỆN (27/12 11:00, anh: "Bật hiện") — `SHOPEE_COD_TRANSIT=show` trên web Render

- Đặt biến ở dịch vụ web `hubsell-backend-sg` (Environment → thêm dòng → "Save and deploy", không dựng lại). Web khởi động
  lại 35 giây, lên lúc 11:00:42. Worker không đặt gì (để trống = vẫn tính).
- Trước khi bật (10:59): database 3 câu đang chạy, 0 chờ khóa. Sau khi bật (11:02): 1 câu đang chạy, 0 chờ khóa, `/health` 0,2 giây.
- Kiểm trên máy web (Shell, chỉ đọc): biến = `show`, `codInTransitMode()` = show; gian khách báo sẽ hiện
  **20.225.047 = 12.699.729 (Shopee báo) + 7.525.318 (14 đơn COD đang giao)**.
- CHƯA kiểm: chưa nhìn tận mắt màn của khách (không đăng nhập tài khoản khách) và chưa mở app; số trên là kết quả đúng hàm
  ghép + dữ liệu của máy web.
- Lúc bật mới 32 / 231 gian Shopee có số COD (gian còn lại được tính ở lượt đồng bộ giờ kế tiếp; trước đó ô vẫn là số sàn).
  Gian khác ngoài gian khách báo: phần COD đầy dần trong vài ngày (không điền bù).
- **Đường lui:** xóa biến `SHOPEE_COD_TRANSIT` ở web (về chạy bóng, ô về số sàn) — web khởi động lại; `0` = tắt cả câu tính.
- Còn lại: đo câu tính trên gian nhiều đơn treo nhất ban đêm; đơn COD giao thất bại quay đầu rơi vào trạng thái nào.

## Làm mới: bỏ qua gian vừa đồng bộ (04/12/2026, anh Trung: "Vậy sửa trang HQ và mức 1 dòng tiền")

**Vì sao:** `POST /cash-flow/refresh` gọi sàn TUẦN TỰ từng gian ngay trong request mỗi
lần khách mở bảng (web) / mở tab Tài chính, đổi kỳ, đổi gian (app). Log prod 04/12:
5–178 giây mỗi lượt, khoảng 25 lượt ≥ 5 giây trong một giờ, có shop mở lại 4 lần trong
38 phút. Worker `order-auto-sync` đã gọi đúng các hàm đó cho mọi gian mỗi 60 phút.

**Luật (`backend/src/lib/cash-flow-freshness.ts`):**

| Lượt | Client gửi | Backend làm |
|---|---|---|
| Mở bảng (web), mở màn / đổi kỳ / đổi gian (app) | `?auto=1` | Bỏ qua gian Shopee / TikTok có CẢ HAI mốc `walletBalanceSyncedAt` + `pendingIncomeSyncedAt` trong N phút; kéo các gian còn lại |
| Nút "Làm mới" (web), kéo xuống (app) | không cờ | Kéo đủ mọi gian, như trước |
| Bản app / tab web cũ chưa cập nhật | không cờ | Kéo đủ mọi gian, như trước |

- **N = 10 phút, số TỰ CHỌN** (chưa có số đo): đủ gom các lượt mở lại liên tiếp, ngắn hơn
  hẳn nhịp 60 phút của worker. Đổi bằng env `CASH_FLOW_FRESH_MINUTES`; **đặt 0 = tắt luật**
  (đường lui, không cần deploy mã).
- **Cờ là xin bỏ qua, không phải xin kéo đủ** — ai chưa cập nhật thì không đổi cách chạy.
- **Thiếu một mốc = vẫn kéo.** Shopee chỉ ghi mốc ví khi cửa sổ 30 ngày có giao dịch
  (`syncShopeeWithdrawals`), nên gian Shopee 30 ngày không rút / không biến động ví sẽ
  không bao giờ được bỏ qua. Lazada không ghi mốc nào → luôn kéo (một lệnh sàn mỗi gian).
  Muốn bỏ qua cả hai loại này phải thêm cột mốc riêng (migration) — CHƯA làm, đợi số đo.
- **Trả về** `{ synced, skipped, errors }`; mỗi lượt ghi một dòng log
  `[Dòng tiền làm mới] tự động|kéo đủ · kéo X gian · bỏ qua Y gian vừa đồng bộ · lỗi Z · T ms`
  để đo sau khi lên prod.
- **Khách thấy gì:** số trên bảng cũ tối đa 10 phút so với sàn khi chỉ mở bảng; bấm
  "Làm mới" là số mới nhất. Dòng chú thích dưới bảng ("tự cập nhật từ sàn mỗi khi mở
  bảng hoặc bấm Làm mới") GIỮ nguyên.
- **App:** mã đã sửa (`hubsell-mobile/src/api/finance.ts`, `FinancePage.tsx`) nhưng chỉ
  tới máy khách khi có OTA / bản mới; trước đó app vẫn kéo đủ như cũ.
- **Chưa làm (mức 2, để giai đoạn 3 của mô hình lớn):** web chỉ XIN kéo, worker kéo.
- **Test:** `lib/__tests__/cash-flow-freshness.test.ts` (luật) +
  `routes/__tests__/cash-flow-refresh-http-db.test.ts` (route thật, hàm gọi sàn giả lập).

## Nguồn số từng sàn (cột Ví sàn + Về Ngân hàng)

| Sàn | Số dư Ví sàn | Về Ngân hàng |
|---|---|---|
| Shopee | `get_wallet_transaction_list`: KHÔNG có API số dư riêng — lấy `current_balance` của giao dịch MỚI NHẤT (= số dư ngay sau giao dịch đó), lưu `Channel.walletBalance` + `walletBalanceSyncedAt`. Chỉ shop local (VN OK). | Cùng API, lọc `transaction_type` chứa `WITHDRAWAL` → `WalletWithdrawal` (SYNC). |
| Lazada | KHÔNG có ví giữ tiền — sàn chi thẳng về bank theo kỳ sao kê. "Ví sàn" = Σ kỳ sao kê đã chốt nhưng CHƯA chi: `/finance/payout/status/get` bản ghi `paid=0` → `WalletWithdrawal` status PENDING source SYNC. Vẫn là số THẬT từ API. | Bản ghi `paid=1` (status SUCCESS). |
| TikTok | KHÔNG có API số dư. `GET /finance/202309/withdrawals` ("Get Seller Financial Transactions") = sổ cái từng dòng {id, type, amount chuỗi, currency, status, create_time}; lưu thô vào `TiktokWalletTxn`, số dư = Σ theo luật dấu trong `tiktok/wallet.ts` (SETTLE/REWARD/REVERSE +, WITHDRAW/PAYMENT −, TRANSFER giữ dấu, POLICY_VIOLATION_DEDUCTION −, REFUND 0) → `Channel.walletBalance`. Cửa sổ: 90 ngày trước ngày ủy quyền (anh Trung chốt 23/10/2026: không ai để tiền trên sàn quá 90 ngày), nhịp giờ đọc lùi 2 ngày + dòng chưa chốt. | Dòng `WITHDRAW` (shop rút) + `PAYMENT` (sàn tự chuyển) → `WalletWithdrawal` SYNC; PROCESSED/SUCCESS = SUCCESS, FAILED/REVERSED/CLOSED/EXCEPTION = FAILED, còn lại PENDING. |
| Offline | null → "—" (không có ví). | Nhập tay "Xác nhận đã rút ví" (MANUAL). |

## Bẫy API Shopee đã trả giá (đừng dẫm lại)

- `get_wallet_transaction_list` trần `page_size` = **40** (các API khác thường
  100). Truyền quá → lỗi tham số.
- Trần KHOẢNG THỜI GIAN không công bố trong docs: cửa sổ 15 ngày bị chê
  `wallet.time_invalid — time period too large`. Giải pháp trong `wallet.ts`:
  **cửa sổ tự thích ứng** — bắt đầu 7 ngày, bị chê thì chia đôi thử lại cùng
  mốc, tối thiểu 6h mới ném lỗi thật. Đừng thay bằng hằng số đoán mò.
- Cửa sổ quét không có giao dịch → GIỮ số dư cũ (ví chỉ đổi qua giao dịch),
  không ghi đè null.
- Shop "hủy liên kết" trên Hubsell nhưng token sàn còn hạn thì API vẫn trả
  data; `refresh_token_expired` mới là chết thật → chủ shop phải ủy quyền lại.

## TikTok — ĐÃ LÀM 23/10/2026 (sổ cái withdrawals thay nhánh payments 16/09)

- 16/09 em đi đường tắt: `/finance/202309/payments` (docs ghi "currently
  unavailable") + Ví = Σ đợt PROCESSING → ba gian thật hiện 0. 23/10 bỏ hẳn.
- Docs thật (đọc 23/10, workspace API Reference): `types` BẮT BUỘC, gửi
  "WITHDRAW,SETTLE,TRANSFER,REVERSE,PAYMENT,REFUND" (REWARD /
  POLICY_VIOLATION_DEDUCTION / UNKNOWN chỉ xuất hiện ở response); trang sau
  phải gửi lại đúng types + create_time_ge/lt; page_size 1–100; lỗi riêng
  22005007, 36009003.
- Luật dấu CHƯA kiểm với sàn thật: lượt có dòng mới ghi log
  `[TikTok] Ví "<gian>": SETTLE n dòng Σ · PAYMENT … → số dư …` để đối chiếu
  Seller Center; sai thì sửa `tiktokWalletDelta` (dòng thô đã lưu, không đọc
  lại sàn). Điểm ngờ nhất: REFUND (tạm 0) và PAYMENT có phải đợt sàn tự chuyển
  về bank của gian VN không.
- Nhãn cột 1 đổi "Chưa thanh toán" → "Tiền đang giao" + tooltip một câu (anh
  chốt 23/10, khách không hiểu chữ của Shopee); cột Về Ngân hàng GIỮ.
- **Lượt prod đầu 23/10 ~22:00 (11 gian + 3 gian anh):** hình dạng dòng đúng
  docs (keys amount, create_time, currency, id, status, type; amount chuỗi).
  Σ thô ra ÂM ở nhiều gian (Samca −128k, Tarot −109k, TOVO 11 −11,5tr,
  and.not.or −3,03tr, ANO Official −505k): lệnh rút trong cửa sổ rút cả tiền
  cộng TRƯỚC cửa sổ. Hai gian ra đúng 0 từng đồng (TOVO 21: SETTLE = WITHDRAW;
  69Minh Đương: SETTLE − WITHDRAW − PAYMENT = 0) → luật dấu SETTLE +,
  WITHDRAW/PAYMENT − là đúng và shop VN rút cạn ví. → **Số dư = Σ − min(0,
  prefix thấp nhất theo thời gian)**: coi ví cạn tại đáy cửa sổ, không âm
  (cùng thời điểm thì tiền vào tính trước). Log in cả "Σ thô" lẫn "số dư".
- **Đối chiếu số dư (anh chốt 23/10 ~22:20):** cách "ví cạn tại đáy" vẫn lệch
  phần lẻ khi shop rút CHẴN (and.not.or: app 432.290 / Seller Center 445.766,
  lẻ 13.476 còn lại sau lệnh rút 9.000.000). Sổ giao dịch không có số dư nên
  không có cách nào tự biết phần lẻ → nút **Đối chiếu** cạnh số dư gian TikTok
  (dialog: chép "Số tiền rút khả dụng" ở Seller Center → Tài chính → Số tiền
  rút). `POST /cash-flow/reconcile {channelId, platformBalance}` →
  `reconcileTiktokWallet`: `Channel.walletOpeningBalance` = số sàn − Σ thô,
  `walletReconciledAt`; từ đó số dư = Σ thô + số đầu sổ
  (`tiktokWalletBalanceWith`), khớp từng đồng kể cả khi rút sạch sau này (cách
  đoán đáy sẽ sai 13.476 ở ca đó — có test). Chưa đối chiếu: nút màu hổ phách
  + tooltip "có thể lệch phần lẻ"; đã đối chiếu: "Đối chiếu lại" xám + tooltip
  ngày. Migration 20261023223000.
- **TRANSFER = 0 (23/10 ~22:35):** mẫu thật DHK Store
  `{"amount":"12161665","status":"SUCCESS","type":"TRANSFER"}`; DHK 131 dòng
  +1,05 tỷ, Siêu Thị 8686 229 dòng +839tr — LỚN HƠN SETTLE của chính gian, toàn
  dương, không có trường chiều → không thể là tiền vào ví (số dư gần tỷ ở gian
  rút đều) cũng không thể là tiền ra (âm hơn tỷ). Nghi chuyển qua lại tài khoản
  quảng cáo / tiểu khoản. Chưa rõ thì KHÔNG cộng/trừ; tóm tắt log vẫn in để soi;
  gian có TRANSFER mà lệch sàn → chủ shop bấm Đối chiếu.
- **Dòng cảnh báo "Chưa làm mới được số của: …" đã BỎ** (anh chốt 23/10 ~22:30):
  lỗi sàn tạm (36009003) làm khách hoang mang; số trên bảng vẫn là lần đồng bộ
  gần nhất; lỗi vẫn ghi log server. Payload refresh vẫn trả `errors` để HQ dùng.

## Kế hoạch TikTok (bản 14/08/2026 — giữ làm sử)

Khảo sát docs 14/08/2026 (partner.tiktokshop.com, Finance API, scope
`seller.finance.info`, data từ 07/2023):

- **`GET /finance/202309/withdrawals`** = SỔ CÁI VÍ của seller, 4 loại giao dịch:
  `SETTLE` (sàn cộng tiền vào ví) / `WITHDRAW` (rút về bank) / `TRANSFER`
  (trợ cấp/khấu trừ) / `REVERSE` (rút thất bại, hoàn lại ví). Không giới hạn SEA.
- TikTok KHÔNG có API số dư trực tiếp → **Số dư ví = Σ SETTLE − Σ WITHDRAW ±
  TRANSFER/REVERSE** quét từ đầu đời shop (ledger). Cân nhắc lưu mốc đã quét
  để cron chỉ cộng dồn phần mới.
- **Cột Về Ngân hàng = các bản ghi type `WITHDRAW`** → WalletWithdrawal như
  hai sàn kia. LƯU Ý: `GET /finance/202309/payments` **KHÔNG khả dụng SEA/VN**
  — đừng dùng, dùng withdrawals.
- Đối chiếu "chờ đối soát": `GET /finance/202507/unsettled-transactions`
  (phí ước tính chi tiết theo đơn) — bước sau, không bắt buộc.
- `GET /finance/202309/statements`: sao kê ngày, `payment_status`
  PAID/PROCESSING/FAILED — dùng kiểm chứng chéo ledger.
- Việc code khi có shop thật: (1) client Finance API + chữ ký, (2) sync ledger
  → `Channel.walletBalance` + WalletWithdrawal, (3) thêm nhánh TIKTOK vào
  `/cash-flow/refresh` và cron — frontend KHÔNG phải sửa (đã hiển thị theo
  `walletBalance` null/number sẵn).
