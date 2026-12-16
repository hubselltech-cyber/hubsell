# App mobile — tab "Lãi lỗ đơn hàng" trong chi tiết đơn (10/12/2026)

Anh Trung 10/12: "Khi quét hoặc ấn vào đơn hàng để xem, anh muốn thêm một tab nữa ngay cạnh phần chi tiết đơn hàng có tên là
'Lãi lỗ đơn hàng' — lôi chi tiết từng loại phí của đơn hàng từ 'Lãi lỗ thực hiện' ra … dễ xem theo từng nhóm lớn, nhỏ … phải đẹp …
ai không có quyền tài chính thì không có tab này."

**Trạng thái (11/12/2026 00:33):** ĐÃ PUSH `06e5c65d` — máy chủ production lên bản này 00:31 (kèm migration năm cột của lát Shopee,
mục 8) — và ĐÃ OTA runtime 1.6.1 kênh production, nhóm `afff6153` (mục 9). Chưa thử máy thật, chưa nhìn số của khách thật.

## 1. Khách thấy gì

- Mở một đơn (bấm thẻ đơn ở tab Đơn hàng, bấm đơn ở Kho › Đơn hoàn, hoặc quét mã ở nút QR chế độ "Xem đơn"): dòng tiêu đề
  "Chi tiết đơn hàng" được thay bằng **hai tab to** — `Chi tiết đơn hàng` · `Lãi lỗ đơn hàng`. Nút Đóng lên hàng vạch kéo để hai tab
  chiếm trọn bề ngang (mỗi tab cao 44 px, có biểu tượng, tab đang chọn nổi trắng + biểu tượng xanh).
- Mở đơn nào cũng bắt đầu ở tab Chi tiết. Đóng hộp / quét đơn khác là quay về tab Chi tiết.
- Tab Lãi lỗ đọc từ trên xuống như một phép tính:

```
┌ Thẻ đầu: Lợi nhuận đơn hàng ─ [Hoàn 1 phần] [Đã đối soát] ┐
│  45.591 ₫            (xanh = lãi, đỏ = lỗ, xám = hòa / hủy) │
│  Lãi 18,3 % giá trị đơn hàng                               │
│  ▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇  thanh "tiền của đơn đi đâu"            │
│  ● Giá vốn 48,2 %  ● Phí sàn 32 %  ● Thuế 1,5 %  ● Lợi nhuận │
└────────────────────────────────────────────────────────────┘
[ Hộp vàng: có sản phẩm chưa nhập giá vốn → nút "Nhập giá vốn" ]
┌ Bảng tính ──────────────────────────────────────────────────┐
│ Giá trị đơn hàng                                  249.000 ₫ │
│ [▣] Giảm giá của shop       2,4 % giá trị đơn      −9.000 ₫ │  ← NHÓM LỚN (chạm để gấp / mở)
│   │ Voucher & xu của shop                          −9.000 ₫ │  ← dòng nhỏ
│ [▣] Sàn trợ giá / ghi có                           +4.000 ₫ │
│ [▣] Phí sàn                 32 % giá trị đơn      −79.674 ₫ │
│   │ Phí cố định / Phí dịch vụ / Phí xử lý giao dịch …       │
│ [▣] Phí vận chuyển shop chịu                                │
│ [▣] Thuế sàn khấu trừ                                       │
│ [▣] Hoàn tiền cho khách                                     │
│ [▣] Lệch quyết toán khác                                    │
│ ─────────────────────────────────────────────────────────── │
│ Tiền sàn trả về             66,5 % giá trị đơn    165.591 ₫ │
│ [▣] Giá vốn hàng bán        48,2 % giá trị đơn   −120.000 ₫ │
│   │ Tên sản phẩm                                 −120.000 ₫ │
│   │ Đen, L · 1 × 120.000 ₫                                  │
│ ═══════════════════════════════════════════════════════════ │
│ Lợi nhuận   (Tiền sàn trả về − giá vốn)            45.591 ₫ │
└─────────────────────────────────────────────────────────────┘
Câu chú: "Sàn chưa báo phí…" (tạm tính) / "…số ước tính của sàn" (ước tính)
```

- Nhóm nào không phát sinh thì không hiện. Khoản trừ viết dấu `−`, khoản cộng (sàn trợ giá, thu hồi giá vốn) viết `+` màu xanh.
- Mỗi nhóm mang một màu, cùng họ màu với vòng Cơ cấu chi phí ở màn Tài chính (phí sàn cam, thuế đỏ, giảm giá hồng, vận chuyển
  xanh ngọc, giá vốn xanh dương).
- Đơn nhiều hơn 6 dòng hàng: nhóm Giá vốn gấp sẵn, ghi "8 dòng hàng"; chạm để mở.

## 2. Số lấy từ đâu

Một nguồn: `computePnlRow` (`backend/src/lib/pnl-formula.ts`) — đúng công thức của trang Lãi/Lỗ thực hiện trên web — và các bậc khấu
trừ của Báo cáo dòng tiền (`computeGrossDeductions`, `lib/cash-flow-totals.ts`). Vì vậy:

- Lợi nhuận, Tiền sàn trả về, Giá vốn của tab = đúng dòng của đơn đó ở Lãi/Lỗ thực hiện.
- Bảng luôn khép: `Giá trị đơn hàng + Σ nhóm = Tiền sàn trả về` và `Tiền sàn trả về + Giá vốn = Lợi nhuận` (số có dấu). Phần sàn
  trừ mà không bóc được tên nằm ở nhóm "Lệch quyết toán khác"; trong một nhóm, phần chưa có tên là dòng "… khác".
- Dòng nhỏ theo từng sàn: Shopee = các cột phí của đơn (từ 11/12 thêm ba tên phí + hai vế thuế — mục 8); TikTok = bản kê `TiktokOrderSettlement` (tên phí như bản kê, nhóm theo
  đúng luật dồn của `integrations/tiktok/settlements.ts`); Lazada = sao kê `LazadaOrderSettlement` khi đã đối soát.
- Đơn hủy: một nhóm "Đơn đã hủy, không tính doanh thu" (và "Phí sàn vẫn trừ dù đơn hủy" nếu sàn vẫn thu).
- Độ chắc của số: `settled` Đã đối soát · `estimated` Sàn ước tính · `provisional` Tạm tính (sàn chưa báo phí).

Khối "Phụ phí / Thuế / Doanh thu đơn hàng" ở tab Chi tiết giữ nguyên như cũ (nguồn `lib/order-payment-detail.ts`, ai có quyền Đơn
hàng cũng xem được) — tab mới KHÔNG thay nó.

## 3. Quyền

| Lớp | Luật |
|---|---|
| Máy chủ | `GET /api/finance/realized-pnl/order/:orderId` nằm dưới cửa `/realized-pnl` có sẵn → cần quyền lá **Lãi/Lỗ thực hiện** (`finance.realized-pnl`), gói còn mở, và đơn thuộc gian nhân viên được phân công (`channelScope`). Thiếu quyền 403, đơn ngoài phạm vi 404. |
| App | `accessOf(user).orderPnl` (`lib/permissions.ts`) = đúng khóa trên. `false` → không vẽ thanh tab, hộp chi tiết y như trước, không gọi API. |
| Nút "Nhập giá vốn" | chỉ hiện khi có thêm quyền Cấu hình Giá vốn (`accessOf().costPrices`). |

Chủ shop luôn có. Nhân viên chỉ tick nhóm cha "Tài chính" trên web thì máy chủ lưu thành các quyền lá — có lá `finance.realized-pnl`
mới thấy tab. Gói bị khóa (403 `PLAN_LOCKED`): tab vẫn hiện, thân tab là thẻ "Tính năng này đang tạm khóa" (câu trung tính như các
màn tài chính khác).

## 4. Cây tệp

```
backend/src/
├─ lib/order-pnl-statement.ts                  dựng bảng lãi lỗ của MỘT đơn (thuần, không chạm database)
├─ lib/__tests__/order-pnl-statement.test.ts   25 ca: 3 sàn + quầy, hủy, hoàn, combo, thiếu giá vốn, tên phí Shopee 11/12; ca nào cũng soát "bảng khép"
├─ routes/finance.ts                           + GET /realized-pnl/order/:orderId
├─ integrations/shopee/settlements.ts          (11/12) lượt đối soát + ước tính ghi thêm năm cột tên phí
└─ ../prisma/migrations/20261211090000_order_shopee_fee_names   (11/12) năm cột trên Order

hubsell-mobile/src/
├─ types/api.ts                                + OrderPnlDto
├─ api/finance.ts                              + fetchOrderPnl
├─ lib/permissions.ts                          + accessOf().orderPnl
├─ lib/order-pnl.ts                            chữ, màu, phần trăm, thanh tỉ trọng, dòng phụ giá vốn (thuần)
├─ lib/__tests__/order-pnl.test.ts             11 ca (đơn lỗ / hòa / hủy / giá trị đơn 0 / cửa quyền)
├─ components/SegmentedTabs.tsx                + size="lg" + biểu tượng (cỡ thường không đổi)
├─ components/OrderDetailTabs.tsx              MỚI — hook chọn tab + thanh tab + thân hai tab, dùng chung hai nơi
├─ components/OrderPnlPanel.tsx                MỚI — nội dung tab Lãi lỗ
├─ components/OrderDetailSheet.tsx             gắn hai tab (hộp trượt ở Đơn hàng, Kho › Đơn hoàn)
└─ screens/ScanScreen.tsx                      gắn hai tab (quét "Xem đơn")
```

Không thêm thư viện, không gọi native, không đổi `app.json` → đi OTA được (runtime 1.6.1).

## 5. Quyết định thiết kế

- **Tải khi mở tab, không tải trước**: kho quét liên tục không tốn thêm lượt gọi; người không bấm tab không phát sinh gì.
- **Ẩn chứ không gỡ tab đang không xem**: tab Chi tiết giữ Hành trình vận chuyển đã tải (gỡ ra dựng lại = thêm một lượt gọi sàn).
- **Máy chủ dựng sẵn nhóm + dòng**, app chỉ vẽ: thêm tên phí mới không phải ra bản app.
- **Một chỗ dùng chung** (`OrderDetailTabs.tsx`) cho hộp trượt và màn quét để hai nơi không lệch nhau.
- Thanh tỉ trọng chỉ gồm khoản TRỪ + lợi nhuận dương; đơn lỗ không có đoạn lợi nhuận, tổng phần trăm vượt 100 % (đúng nghĩa chi
  nhiều hơn thu). Mọi phần trăm tính trên Giá trị đơn hàng.
- Chú thích màu dưới thanh tỉ trọng xếp theo CỘT ĐỀU để chấm tròn các hàng thẳng nhau (anh Trung 11/12): ba cột; thẻ hẹp dưới
  300 px (máy 320) thì hai cột. Đã soi 320 / 390 / 430 sáng, không nhãn nào bị cắt.

## 6. Đã kiểm

- Backend: `tsc`, `npm run build` sạch; 20 ca mới + 16 ca lãi lỗ / phí đơn liền kề xanh.
- App: `tsc` sạch; eslint các tệp sửa không lỗi mới; 300 ca thư viện app xanh (11 ca mới).
- Chạy thật trên local (`backend-http` + `mobile-web-http`, tài khoản thử 10 đơn): gọi route với 3 tài khoản — chủ shop 200 và 10/10
  đơn khép; nhân viên không có quyền tài chính 403; nhân viên có `finance.realized-pnl` 200; id lạ 404.
- Soi màn (bản web của app): đơn lãi (đúng đơn trong ảnh của anh: 249.000 → 45.591), ca rộng nhất (đủ 5 nhóm + 2 dòng hàng tên dài),
  đơn lỗ, thiếu giá vốn, đơn hủy, tạm tính, hoàn một phần, hoàn cả đơn có thu hồi vốn, 8 dòng hàng, TikTok có bản kê + khoản điều
  chỉnh; bề ngang 320 / 390 / 430, sáng + tối (tối soi ở 320); màn quét; nhân viên kho không thấy tab; gói khóa ra thẻ khóa; mở lại
  đơn cũ về đúng tab Chi tiết (lỗi này bắt được lúc soi, đã sửa).

**Chưa kiểm:** máy thật iOS / Android; cỡ chữ hệ thống 1,2× (bản web không giả lập được); đơn Lazada và hóa đơn quầy mới qua test,
chưa soi màn; số của khách thật trên production.

## 7. Còn mở

- Tab Chi tiết vẫn cho mọi người có quyền Đơn hàng thấy "Doanh thu đơn hàng" (tiền sàn trả về) — có từ trước, lát này không đổi.
- Trang Lãi/Lỗ thực hiện trên web chưa có bảng tách nhóm kiểu này; route mới dùng lại được nếu anh muốn.

## 8. Lát Shopee 11/12 — lưu thêm tên phí còn thiếu (anh: "Làm lát Shopee")

**Vì sao.** Anh hỏi 10/12 "lấy đủ chưa". Soát từng cột tiền: TikTok và Lazada in đủ tên; Shopee thì lượt đối soát nhận đủ từ sàn
nhưng chỉ lưu 6 loại phí + một số thuế gộp. Ba khoản sàn trừ không có cột → tiền vẫn được tính (nằm trong tiền sàn trả về) nhưng tab
chỉ gọi được là "Lệch quyết toán khác".

**Lưu gì.** Năm cột mới trên `Order` (migration `20261211090000_order_shopee_fee_names`, lưu dương, mặc định 0):

| Cột | Trường của Shopee (`order_income`) | Tên trên tab |
|---|---|---|
| `campaignFee` | `campaign_fee` | Phí chương trình khuyến mãi |
| `deliveryProtectionFee` | `delivery_seller_protection_fee_premium_amount` | Phí bảo hiểm giao hàng |
| `payPerSaleFee` | `pay_per_sale` (trị tuyệt đối) | Phí quảng cáo theo đơn (Pay Per Sale) |
| `taxVatWithheld` | `withholding_vat_tax` | Thuế GTGT |
| `taxPitWithheld` | `withholding_pit_tax` | Thuế TNCN |

`mapShopeeEscrowFields` ghi năm cột này từ ĐÚNG gói `get_escrow_detail` đang kéo cho đối soát và ước tính → **không thêm lượt gọi
sàn**. Đã thêm vào `ESCROW_ESTIMATE_SELECT` để lượt ước tính không ghi lại đơn không đổi.

**Không đổi gì.**
- Công thức lãi / lỗ, `taxWithheld` (vẫn là tổng), thác nước Báo cáo dòng tiền, trang Lãi/Lỗ thực hiện trên web: không đọc năm cột.
- Sổ cái đơn: trigger `order_ledger_on_order_update` có danh sách cột riêng, không có năm cột này → không tính lại sổ.
- Không worker, hàng đợi, chỉ mục mới. Migration chỉ thêm cột có mặc định hằng số (sửa metadata), lấy khóa `Order` theo khuôn có
  thử lại như `20261123160000_order_return_complaint_due`.

**Tab vẽ thế nào** (`lib/order-pnl-statement.ts`):
- Hai vế thuế là dòng nhỏ của nhóm "Thuế sàn khấu trừ"; thiếu một vế thì có dòng chốt "Thuế khác".
- Ba khoản phí được **dời từ "Lệch quyết toán khác" sang "Phí sàn"** — tổng hai nhóm không đổi nên bảng vẫn khép, lợi nhuận không
  đổi. **Rào:** chỉ dời khi phần lệch của đơn đủ chứa (lệch ≥ tổng ba khoản). Không đủ thì để nguyên như cũ. Lý do: chưa đối chiếu
  được trên đơn thật rằng Shopee luôn trừ ba khoản này vào tiền về (và dấu của `pay_per_sale`), nên không để tab tự sinh một dòng
  phí kèm một dòng lệch dương cho cân.
- Hệ quả biết trước: với đơn có ba khoản này, nhóm "Phí sàn" trên app lớn hơn tổng "Phí nền tảng + tiếp thị liên kết + nạp ví" của
  thác nước Dòng tiền trên web đúng bằng ba khoản; "Lệch quyết toán khác" nhỏ đi đúng bằng đó. Tiền sàn trả về và lợi nhuận trùng.

**Đơn nào có tên.**
- Đơn được hỏi sàn SAU khi máy chủ lên bản này: đơn mới, đơn đổi trạng thái, lượt đỡ mỗi ngày cho đơn đã giao chưa đối soát.
- Đơn đã giải ngân trong 7 ngày gần nhất: lượt đối soát của worker vốn hỏi lại cả cửa sổ 7 ngày (`SETTLE_DAYS_BACK`) nên tự có tên
  ở nhịp kế tiếp, không thêm lượt gọi.
- Đơn giải ngân cũ hơn: năm cột = 0 → hiển thị y như trước (thuế chỉ có tổng, ba khoản nằm ở "Lệch quyết toán khác"). KHÔNG bù:
  bù số thật là phải gọi lại sàn. Có đường bù không gọi sàn từ `Order.expectedIncome` (bản chụp số ƯỚC TÍNH, tiền lệ
  `scripts/shopee-ad-wallet-topup-backfill.ts`) — chưa làm, chờ anh gọi.

**Đã kiểm 11/12 (ở máy):** backend `npm run build` sạch; 25 ca bảng lãi lỗ (5 ca mới: đủ tên, lệch lớn hơn, lệch không đủ chứa /
sàn trả dư, tách thuế, kênh khác không đọc) + 1 ca mới cho bộ dồn phí Shopee + lượt ước tính xanh; app `tsc` sạch; áp migration vào
database local; gọi route thật: đơn thử `261210RONGNHAT1` (đặt tay ba khoản + hai vế thuế) ra đủ 8 dòng phí + 2 dòng thuế, bảng
khép; ba đơn cũ không đổi số; soi bản web của app ở 390 và 320 (sáng) — dòng dài nhất "Phí quảng cáo theo đơn (Pay Per Sale)" xuống
dòng, không tràn. Lượt chạy rộng `src/lib` + `src/integrations`: 2.614 xanh / 7 đỏ ở 5 tệp test chạm database local (sổ cái, xóa
gian, chỉ mục trigram, dữ liệu demo) — không tệp nào đọc cột mới; CHƯA chạy đối chứng trước khi sửa để khẳng định 7 ca đó đỏ sẵn.

**Chưa kiểm:** đơn Shopee thật (local không có) — nên chưa biết tần suất ba khoản, dấu thật của `pay_per_sale`, và ba khoản có luôn
nằm trong tiền về không; tra tài liệu công khai của Shopee không ra công thức `escrow_amount`. Chưa soi tối cho lát này (dòng mới
dùng lại đúng kiểu dòng cũ). (Lúc viết mục này migration chưa chạy trên production — đã chạy 11/12 00:31, xem mục 9.)

**Sau khi lên production nên đo** (chỉ đọc): số đơn Shopee có một trong ba cột > 0, và trong đó bao nhiêu đơn bị rào giữ lại ở "Lệch
quyết toán khác". Nếu rào gần như không chặn đơn nào → giả định đúng; nếu chặn nhiều → xem lại cách đọc trường.

**Còn mở của lát này:**
- Web (thác nước Dòng tiền, Lãi/Lỗ thực hiện) vẫn gộp ba khoản vào "Lệch quyết toán khác". Đưa lên web = sửa sổ cái đơn (thêm cột,
  nâng phiên bản, tính lại) — lát riêng, chưa làm.
- `reverse_shipping_fee` (cước chiều hoàn) cũng là trường sàn trả mà chưa có cột; chưa đụng vì chưa có đơn thật để đối chiếu nó
  nằm ở đâu trong tiền về.
- Phí Pay Per Sale là tiền quảng cáo trừ trong đơn: chưa kiểm nó có bị cộng thêm lần nữa ở "Chi phí quảng cáo sàn" như ca nạp ví
  10/11 hay không (gian đã đo 10/11 có trường này = 0).

## 9. Phát hành 11/12/2026 (anh: "Dọn dẹp, commit, push và đẩy OTA luôn")

- **Commit `06e5c65d`** chỉ gồm tab Lãi lỗ + lát Shopee. Việc dở khác trong cây (`apple-iap`, `PlanStoreScreen`, `PlanCard`,
  `PageGuard`, `crash-guard`, chỉ mục 01/12 ở `schema.prisma`, các tài liệu khác) để nguyên, không commit, không đi theo OTA.
- **Đối chứng 7 ca test đỏ** của lượt chạy rộng: chạy 5 tệp đó trong worktree tại `f5f171ad` (chưa có sửa này) → đỏ đúng 7 ca đó
  → đỏ sẵn do database ở máy (thiếu chỉ mục / khóa ngoại, dữ liệu demo), không do lát này.
- **Biên dịch đúng commit** trong worktree sạch trước khi push (vì tách tệp bằng tay): backend `tsc` + app `tsc` sạch.
- **Máy chủ:** push 00:29, `/health` trả `06e5c65d` lúc 00:31. Web khởi động được = `prisma migrate deploy` đã áp
  `20261211090000_order_shopee_fee_names`. CHƯA nhìn log Render của worker, chưa đọc cột mới trên production.
- **OTA:** `node scripts/ota-update.mjs` từ worktree thưa tại `06e5c65d` (junction `node_modules`, đã gỡ) → kênh `production`,
  runtime 1.6.1, nhóm `afff6153-296d-4607-8cf6-698ae4833d00`. Máy 1.6.0 trở xuống không nhận. Khách nhận ở lần mở app thứ hai.
  **Rút lại** = `eas update:republish --channel production` chọn nhóm `48b82a56` (bản phiếu in 10/12).
- **Chưa làm sau phát hành:** thử máy thật iOS / Android, cỡ chữ 1,2×; đo production số đơn Shopee có ba cột tên phí > 0 và số đơn
  bị rào giữ ở "Lệch quyết toán khác" (mục 8).

## 10. Khách hỏi "Lệch quyết toán khác" +97.000 đ trên đơn Shopee chưa giao (12/12/2026) — ĐÃ KIỂM PROD, CHƯA SỬA

**Màn khách:** đơn Shopee giá trị 1.000.000, phí sàn 278.820, thuế 15.000, "Lệch quyết toán khác" **+97.000**, tiền sàn trả về
(ước tính) 803.180, lợi nhuận 353.180.

**Số thật (SQL chỉ đọc 12/12, `Order.expectedIncome` = bản chụp `get_escrow_detail` ước tính).** Đơn ở `PENDING` (chưa giao
ĐVVC): `buyer_paid_shipping_fee` 97.000; `actual_shipping_fee` và `shopee_shipping_rebate` CHƯA CÓ (0); `estimated_shipping_fee`
176.600; `escrow_amount` 803.180 = 1.000.000 − 278.820 − 15.000 **+ 97.000**. Phí xử lý giao dịch 65.820 = 6 % × (1.000.000 +
97.000) — tức sàn tính phí trên cả tiền ship khách trả. Đơn y hệt cùng gian đã sang `PROCESSED`: `actual_shipping_fee` 176.600,
`shopee_shipping_rebate` 79.600 → 97.000 − 176.600 + 79.600 = 0, `escrow_amount` **706.180**.

**Kết luận:** +97.000 = tiền ship NGƯỜI MUA trả mà Shopee tạm cộng vào số ước tính vì chưa có phí ship thực tế. Khi đơn được
bàn giao, sàn trừ phí ship thực tế và cộng trợ giá ship → khoản này về 0; với đơn này tiền về còn 706.180, lợi nhuận 256.180
(ước tính đang cao hơn đúng 97.000). Hubsell không sai phép cộng — chỉ đọc nguyên số Shopee ước tính — nhưng nhãn "Lệch quyết
toán khác" không nói được điều đó, và lợi nhuận ước tính của đơn Shopee chưa giao bị đội lên bằng tiền ship khách trả.

### 10.1 Đặt tên cho khoản này (12/12, anh: "Đặt tên rõ" → "Push lên prod") — commit + push 12/12 sáng, chỉ backend

**Chỉ đổi tên hiển thị.** Tiền sàn trả về, lợi nhuận, thác nước Dòng tiền, sổ cái đơn: không đổi. Chỉ sửa
`backend/src/lib/order-pnl-statement.ts` → **không phải ra bản app / OTA** (app vẽ nhãn, dòng nhỏ, ghi chú máy chủ trả về; khóa nhóm
vẫn là `other` nên app cũ có sẵn biểu tượng + màu).

**Luật** (`shopeeBuyerShippingCredit` + `buildSections`): đơn Shopee CHƯA đối soát, bản chụp ước tính (`Order.expectedIncome`) có
`buyer_paid_shipping_fee > 0` và `actual_shipping_fee = 0`, cột `shippingFeeActual = 0`. Khi đó:

| Phần lệch của đơn | Tab hiện |
|---|---|
| Đúng bằng tiền ship người mua trả | Nhóm đổi tên thành **"Phí vận chuyển người mua trả"** + ghi chú |
| Sàn trả dư NHIỀU hơn | Nhóm "Lệch quyết toán khác" có dòng nhỏ "Phí vận chuyển người mua trả" + dòng chốt "Khoản khác" + ghi chú |
| Tiền ship − ba khoản phí có tên (mục 8) khép đúng từng đồng | Ba khoản về "Phí sàn", nhóm còn lại mang tên tiền ship |
| Sàn trả dư ÍT hơn tiền ship mà không khép được | Giữ nguyên "Lệch quyết toán khác" (không tự sinh dòng âm cho cân) |

Ghi chú dưới nhóm: "Shopee tạm cộng phí vận chuyển người mua trả vì đơn chưa có phí vận chuyển thực tế. Khi đơn giao đi, sàn trừ
phí vận chuyển thực tế nên tiền sàn trả về và lợi nhuận sẽ giảm."

**Đã kiểm ở máy:** backend `tsc` + `npm run build` sạch; `order-pnl-statement.test.ts` 30 ca xanh (5 ca mới: đúng đơn của khách,
trả dư nhiều hơn, kèm phí có tên, sáu ca KHÔNG gọi tên, không lệch thì không sinh nhóm). Chạy thật local (`backend-http` +
`mobile-web-http`, tài khoản `thu-lai-lo@hubsell.local`, ba đơn thử `261212SHIPKHACH1/2/3` — để lại trong database local): soi
bản web của app ở 390 (ca 1, 2) và 320 (ca 3) nền sáng — nhãn dài xuống hai dòng, không tràn, số trùng màn của khách (803.180 /
353.180).

**Chưa kiểm:** nền tối (giả lập màu của khung xem không ăn với app; dòng mới dùng lại đúng kiểu chữ ghi chú có sẵn của nhóm Hoàn
tiền); máy thật; đơn thật trên production sau khi lên.

**Còn mở (chờ anh):**
- Lợi nhuận ước tính của đơn Shopee chưa giao vẫn cao hơn đúng bằng tiền ship người mua trả — đổi số = đổi công thức tài chính,
  chưa làm.
- Tab **Chi tiết đơn hàng** của cùng đơn cũng không khép: Tiền hàng 1.000.000 − Phụ phí 278.820 − Thuế 15.000 ≠ "Doanh thu đơn
  hàng ước tính" 803.180 (thiếu dòng +97.000). Nguồn `lib/order-payment-detail.ts`, chưa đụng.
- Web (thác nước Dòng tiền, Lãi/Lỗ thực hiện) vẫn gộp khoản này trong "Lệch quyết toán khác".
- Chưa đếm có bao nhiêu đơn Shopee chưa giao đang ở ca này.

## 11. Thư báo khách (16/12/2026) — ĐÃ PUSH `acefafb7`, BẬT GỬI 16/12 (anh: "Chuyển gửi ngay")

Anh Trung 16/12: "Em soạn thư đi kèm hình ảnh trên app mobile để khách nhìn cái hiểu ngay".

- Mẫu `featureOrderPnlEmailHtml` (`backend/src/services/customer-mails.ts` mục 1h), khóa gửi `order-pnl` (vé `feature-order-pnl`). Máy gửi nhỏ giọt trỏ `order-pnl` từ 16/12, hạn 10/01/2027 (số tự chọn), 25 thư / ngày đếm chung mọi thư tính năng.
- Hai ảnh `frontend/public/guide-assets/mobile-lai-lo-don-lo.png` và `mobile-lai-lo-don-lai.png`: chụp bản web của app, khổ 390, hai đơn mẫu (159.000 → lỗ 6.975; 249.000 → lãi 60.525). Số ①–④ vẽ thêm, khớp danh sách dưới ảnh. Đổi ảnh phải đổi cả số trong thư.
- Hai ảnh đã trả 200 trên app.hubsell.vn lúc 14:13 16/12, trước khi bật gửi.
