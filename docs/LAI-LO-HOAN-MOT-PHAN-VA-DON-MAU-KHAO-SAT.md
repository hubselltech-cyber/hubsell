# Lãi/Lỗ thực hiện: đơn Shopee hoàn tiền một phần + đơn TikTok "Mẫu miễn phí" — khảo sát API

> 18/12/2026. Anh Trung: "Lãi lỗ thực hiện ở Shopee hình như chưa phân biệt được đơn hoàn tiền một phần? Ở TikTok chưa phân
> biệt được đơn Mẫu miễn phí. Khảo sát API xem có API nào phục vụ hai trạng thái này không."
> Khảo sát: chỉ đọc mã, đọc tài liệu sàn, đếm prod bằng SQL chỉ đọc (Supabase SQL Editor, 18/12 tối). Không gọi thêm sàn.
> **Hiện trạng mã: mục 6** (nhãn "Mẫu miễn phí" TikTok) + **mục 7** (nhãn hoàn tiền một phần Shopee) —
> **LIVE 22:43 18/12 `b8f6e7a3` máy chủ + web (mục 8); app CHƯA OTA; chưa điền bù đơn cũ; chưa thấy dấu thật của sàn.**

## 1. Tóm tắt

| | Shopee hoàn tiền một phần | TikTok Mẫu miễn phí |
|---|---|---|
| Hubsell hiện có phân biệt? | **CÓ một phần**: nhãn "Hoàn 1 phần" (`PARTIAL_REFUND`) khi sàn chốt *chỉ hoàn tiền* (`return_solution = 1`) và số hoàn < doanh thu. 90 ngày: 147 đơn mang nhãn này. | **KHÔNG.** Cờ `is_sample_order` có khai trong `client.ts` nhưng không lưu, không đọc. |
| API có dấu? | **CÓ, ngay trong lệnh đang gọi**: `get_return_list` trả `is_refund_amount_adjusted` (hoàn ít hơn mức tối đa) + `is_partial_quantity_return`; escrow có `drc_adjustable_refund`. 0 lệnh gọi thêm (mục 3). | **CÓ, ngay trong dữ liệu đơn đang kéo**: `is_sample_order` (search + detail), `order_type` = `SELLER_FUND_FREE_SAMPLE` / `PLATFORM_SUBSIDY_SAMPLE` (chỉ detail). 0 lệnh gọi thêm. |
| Tác động prod 90 ngày | Nhóm đáng ngờ nhỏ (mục 2.3). | **8.815 đơn / 116 gian** khách trả 0 đ, 8.386 đơn bị đếm là ĐƠN LỖ, kéo lợi nhuận −723,9 triệu (mục 4.3). |

## 2. Shopee — hiện trạng mã + số prod

### 2.1 Mã đang làm gì
- `integrations/shopee/returns-sync.ts` `returnSolutionOf`: `return_solution` 0 → `RETURN_REFUND` (hàng về), 1 → `REFUND_ONLY` (khách giữ
  hàng); lưu `Order.returnSolution`, `platformRefundAmount` (= `refund_amount` của yêu cầu sống mới nhất), `platformReturnStatus`.
- `lib/pnl-formula.ts` (~dòng 360–395) phân loại `returnType`:
  - `REFUND_ONLY` + số hoàn < doanh thu → **`PARTIAL_REFUND`** ("Hoàn 1 phần", khách giữ hàng, không mất giá vốn — `computeReturnLoss` đếm
    phần hoàn vào `refundLoss`).
  - `RETURN_REFUND` → `FULL_RETURN` hoặc `PARTIAL_RETURN` (theo số lượng trả `item[].amount`) — **không xét số tiền**. Nếu một yêu cầu
    "trả hàng" mà hai bên thương lượng thành hoàn một phần + khách giữ hàng nhưng sàn vẫn để `return_solution = 0`, đơn sẽ mang nhãn
    "Hoàn toàn bộ", nằm Chờ hàng về và mất giá vốn tới khi kho quét. Đây là chỗ hở duy nhất em thấy trong mã.
- Web: nhãn ở `frontend/src/components/finance/realized-pnl/cells.tsx` (`RETURN_TYPE_META`), dùng chung ba bảng sàn.

### 2.2 Số prod (sổ cái đơn, Shopee, 90 ngày, đơn có tiền hoàn > 0)
| Nhãn sổ | Giải pháp sàn | Đơn | Hoàn < 30 % | 30–70 % | 70–95 % | ≥ 95 % |
|---|---|---|---|---|---|---|
| FULL_RETURN | RETURN_REFUND | 7.128 | 2 | 263 | 1.186 | 5.543 |
| REFUND_ONLY | REFUND_ONLY | 2.314 | 2 | 0 | 0 | 2.297 |
| PARTIAL_RETURN | RETURN_REFUND | 283 | 61 | 182 | 11 | 17 |
| REFUND_ONLY | (trống — chỉ có số sao kê) | 209 | 18 | 0 | 0 | 163 |
| PARTIAL_REFUND | REFUND_ONLY | 141 | 45 | 82 | 13 | 1 |
| PARTIAL_REFUND | (trống) | 6 | 0 | 6 | 0 | 0 |

(Tỷ lệ = số hoàn ÷ doanh thu đơn của sổ. 15 đơn REFUND_ONLY doanh thu 0 không chia được.)

### 2.3 Nhóm đáng ngờ: "Hoàn toàn bộ" mà tiền hoàn < 70 % (265 đơn)
- Mọi đơn đều lấy số hoàn từ yêu cầu (`refundSource = platform`), tỷ lệ trung bình 0,60–0,64, rất đều nhau → giống chênh lệch
  voucher / trợ giá sàn giữa "doanh thu shop" và "tiền khách trả", **không giống thương lượng**.
- Phần lớn **kiện đã về** (`returnDeliveredAt` có): 83 + 37 + 18 + 11 + 7 + 5 = 161 đơn → đúng là trả hàng thật, nhãn đúng.
- Còn lại ~95 đơn kiện chưa về, phần lớn yêu cầu **đang xử lý** (`PROCESSING`: 66 + 29); chỉ **3 đơn** `ACCEPTED` mà kiện chưa về —
  đây mới là ứng viên "đã thương lượng hoàn một phần, khách giữ hàng nhưng `return_solution` vẫn 0". Giá vốn đang tính mất của nhóm
  chưa về: ≈ 5,7 triệu (phần lớn là đơn còn đang xử lý, sẽ tự hết khi kiện về).
- Mẫu: một đơn 89.000 đ hoàn đúng 44.500 đ (50 %), kiện đã về → nhiều khả năng là thương lượng "trả hàng + hoàn một nửa"? — chưa
  xác minh, cần đọc `get_return_detail` của đúng đơn.

**Kết luận phía dữ liệu:** với ca phổ biến (sàn chốt chỉ hoàn tiền), Hubsell ĐÃ tách được "Hoàn 1 phần". Chưa thấy bằng chứng số
lượng lớn đơn hoàn một phần bị gắn nhầm. Nếu anh thấy một đơn cụ thể bị sai, em cần mã đơn để đọc đúng payload.

## 3. Shopee — API

Đọc trang chính thức open.shopee.com qua trình duyệt, 18/12 (WebFetch bị chặn).

### 3.1 Dấu hoàn một phần — CÓ SẴN trong lệnh Hubsell đang gọi
`v2.returns.get_return_list` (Hubsell đã quét theo biến động, `returns-sync.ts`) và `get_return_detail` đều trả:
- **`is_refund_amount_adjusted`** (bool): "số tiền hoàn thực tế nhỏ hơn mức hoàn tối đa" → **dấu trực tiếp của hoàn một phần**,
  không phải đoán bằng tỷ lệ tiền.
- **`is_partial_quantity_return`** (bool): yêu cầu trả một phần số lượng.
- `refund_amount`, `amount_before_discount`; `item[].refund_amount` và `activity[].refund_amount` chỉ ở detail và chỉ cho shop được
  Shopee bật "Partial Qty RR".
- Khối `negotiation` (chỉ detail): `negotiation_status` PENDING_RESPOND / PENDING_BUYER_RESPOND / TERMINATED, `latest_solution`
  RETURN_REFUND / REFUND, `latest_offer_amount`, `latest_offer_creator`, `counter_limit`, `offer_due_date`. List có
  `negotiation_status` cấp trên và lọc được theo nó.
- `return_solution`: "giải pháp MỚI NHẤT của yêu cầu (không phải giải pháp trong lúc thương lượng)". Tài liệu KHÔNG nói rõ sau
  `accept_offer` nó có đổi 0 → 1 không — phải soi yêu cầu thật có `is_refund_amount_adjusted = true`.
- `get_available_solutions`: hai lựa chọn `offer_return_refund` / `offer_refund`, mỗi cái có `refund_amount_adjustable`,
  `max_refund_amount` / `min_refund_amount`. **Không có giải pháp "hoàn một phần" riêng**: hoàn một phần = trả hàng & hoàn tiền HOẶC
  chỉ hoàn tiền, với số tiền hạ xuống. Nghĩa là hai ca:
  - (a) chỉ hoàn tiền + hạ số → khách giữ hàng → Hubsell đã gắn "Hoàn 1 phần" (bằng tỷ lệ tiền).
  - (b) trả hàng + hoàn tiền + hạ số → hàng VẪN về → Hubsell gắn "Hoàn toàn bộ"; tiền đúng (lấy từ sao kê / số sàn báo) nhưng nhãn
    sai.

### 3.2 Escrow + ví
- `get_escrow_detail`: `seller_return_refund` (đã đọc, `settlements.ts`); **`drc_adjustable_refund`** — "số hoàn điều chỉnh của Trung
  tâm giải quyết tranh chấp", ghi chú công thức: "nếu hoàn điều chỉnh được thì tiền hoàn = `drc_adjustable_refund`"; các trường
  `prorated_*_offset_return_items` chỉ khác 0 khi có hoàn điều chỉnh → dấu thứ hai ở tầng sao kê. `order_adjustment[]` có lý do
  "Return Refund deduction or compensation".
- Ví: 411 `ADJUSTMENT_FOR_RR_AFTER_ESCROW_VERIFIED` (trừ hoàn sau khi đã giải ngân), 415 `SELLER_COMPENSATE_ADD`, 458
  `FAST_ESCROW_DEDUCT`.
- Hubsell hiện **không đọc** `is_refund_amount_adjusted`, `is_partial_quantity_return`, `drc_adjustable_refund`.

### 3.3 Webhook
`return_updates_push` (mã 29): bắn khi đổi `return_status`, `return_solution`, `seller_proof_status`, `logistics_status`. **Đổi số
tiền hoàn không bắn** → dấu hoàn một phần vẫn phải đến từ lượt quét `get_return_list` (đã có).

## 4. TikTok — Mẫu miễn phí

### 4.1 API (đọc tài liệu Partner Center chính thức, 18/12)
- **Đơn** `POST /order/202309/orders/search` + `GET /order/202309/orders`:
  - `is_sample_order` (bool, cả search lẫn detail): "đơn có phải đơn mẫu".
  - `order_type` (chỉ **detail**): `SELLER_FUND_FREE_SAMPLE` (người bán chịu) / `PLATFORM_SUBSIDY_SAMPLE` (TikTok chịu); bản search
    không liệt kê hai giá trị này.
  - `is_refundable_sample` (bool): mẫu nhà sáng tạo tự mua, được hoàn khi đạt doanh số — **độc lập** với `is_sample_order` (có thể
    `false`). Là ca riêng.
  - Dòng hàng: `is_gift`, `gift_retail_price` ("giá bán lẻ của món miễn phí trong đơn quà live, mẫu miễn phí, quà kèm").
  - Ô lọc của search KHÔNG có điều kiện "đơn mẫu" → nhận diện trong kết quả trả về.
- **Tài chính** (`/finance/202501/...`): dòng giao dịch theo đơn không có trường riêng cho mẫu; bảng `type` của bản kê có
  **`SAMPLE_SHIPPING_FEE`** ("phí gửi mẫu bằng hãng của TikTok"), là dòng điều chỉnh, `adjustment_order_id` không chắc có.
  Hubsell hiện bỏ qua dòng điều chỉnh không gắn đơn (`settlements.ts` `groupTiktokLinesByOrder` → `unlinked`).
- **Affiliate Seller** `POST /affiliate_seller/202508/sample_applications/search`: mỗi đơn xin mẫu có `order_id`, nhà sáng tạo,
  sản phẩm, trạng thái → biết mẫu gửi cho ai. Webhook 56 (đổi trạng thái đơn xin mẫu) không mang `order_id`. Cần quyền "Read Seller
  Affiliate Collaboration"; tài liệu không nói rõ có mở cho VN.
- Webhook 1 (đổi trạng thái đơn) không có cờ mẫu.

### 4.2 Hiện trạng mã
- `integrations/tiktok/client.ts:452` khai `is_sample_order?: boolean` — không nơi nào đọc; không cột nào trong `Order` / sổ cái.
- Đơn mẫu đi như đơn thường: doanh thu 0, giá vốn đủ, phí ship người bán chịu → **luôn là đơn lỗ**.

### 4.3 Số prod (proxy: đơn TikTok khách trả `totalAmount = 0`, 90 ngày)
Chưa lưu cờ nên không đếm đúng "đơn mẫu" được; dùng đơn tổng tiền 0 đ làm ước lượng (gồm cả quà live / đơn 0 đ khác nếu có).

| Trạng thái | Có bản kê | Đơn | Gian | Tiền về ví | Giá vốn | Lãi sổ |
|---|---|---|---|---|---|---|
| Đã giao | có | 7.953 | 116 | −326,2 tr | 360,4 tr | −686,6 tr |
| Đã giao | chưa | 629 | 32 | 0 | 25,6 tr | −25,6 tr |
| Đang giao | chưa | 187 | 36 | 0 | 10,7 tr | −10,7 tr |
| Đã xử lý | chưa | 34 | 7 | 0 | 1,0 tr | −1,0 tr |
| Đã hủy | chưa | 194 | 29 | 0 | 0 | 0 |

- So toàn TikTok 90 ngày (đơn tính doanh thu): 889.924 đơn, **40.483 đơn lỗ (−14,1 tỷ)**; đơn 0 đ = **8.386 đơn lỗ ≈ 21 % số đơn lỗ**,
  −723,9 tr ≈ 5 % số tiền lỗ, ≈ 1 % lãi toàn sàn (72,9 tỷ).
- Đơn 0 đ đã có bản kê mang tiền về ví ÂM ≈ −41.000 đ/đơn → TikTok VN có trừ phí ship mẫu **ngay trên bản kê của đơn** (không chỉ
  dòng điều chỉnh rời). Cần xác nhận bằng payload một đơn.
- Tập trung: 5 gian nhiều nhất 803 / 728 / 606 / 550 / 478 đơn.

## 5. Việc em đề xuất (chờ anh chốt — CHƯA LÀM)

### 5.1 Shopee — lát S (0 lệnh gọi thêm)

> **Anh Trung 18/12 đêm: "Làm nốt Shopee"** (sau khi em nêu: lưu dấu của Shopee từ lệnh đang gọi sẵn + gắn nhãn, số tiền giữ
> nguyên) → làm theo kiểu đơn mẫu, **chỉ nhãn**: KHÔNG đổi `returnType`, KHÔNG tăng `LEDGER_FORMULA_VERSION`, không tính lại sổ,
> không cần mô phỏng quảng cáo (không con số nào đổi). Bước S0 chạy bóng bỏ; hiện trạng ở mục 7.
1. **S0 — soi trước khi code (chạy bóng):** lượt quét `get_return_list` đang chạy ghi log yêu cầu có `is_refund_amount_adjusted = true`
   (return_solution, refund_amount, amount_before_discount, trạng thái) trong 2–3 ngày. Trả lời: ca (b) trả hàng + hoàn một phần có
   thật không, bao nhiêu; `return_solution` có đổi sau thỏa thuận không. Chưa có số thì không đổi nhãn.
2. **S1:** cột `Order.returnRefundAdjusted` (bool, null = chưa biết) ghi từ `get_return_list`; `pnl-formula` dùng cờ này thay cho
   ngưỡng tỷ lệ tiền khi có (đơn cũ chưa có cờ giữ luật tỷ lệ hiện tại). Ca (b) cần một nhãn mới, ví dụ "Trả hàng · hoàn 1 phần" —
   anh chốt chữ. Đổi `returnType` = tăng `LEDGER_FORMULA_VERSION`, sổ tính lại nền ~1 giờ, phải mô phỏng quảng cáo trước / sau
   (luật [[feedback-doi-tai-chinh-phai-mo-phong-quang-cao]]) — dù số tiền không đổi, chỉ nhãn / giá vốn thu hồi.
3. Điền bù đơn cũ: quét lại `get_return_list` 90 ngày cho các gian (cửa sổ biến động đã có `?returnsDaysBack=`) — tốn lệnh gọi, làm
   sau S0 nếu anh muốn.

### 5.2 TikTok — lát T (0 lệnh gọi thêm cho đơn mới)

> **Anh Trung chốt 18/12 tối:** "Đơn mẫu miễn phí vẫn tính theo API sàn bình thường, sàn tính phí thế nào thì như vậy chứ không
> bịa. Việc mình làm là phân biệt để ghi chú vào đơn để khách hàng phân biệt thôi." → **chỉ làm bước 1 (lưu cờ + nhãn)**. Hai
> phương án (A) / (B) ở bước 2 **BỎ** — không đổi định nghĩa "đơn lỗ", không chuyển sang chi phí marketing, không thêm dòng
> "Chi phí gửi mẫu". ⛔ Đừng đề xuất lại. Bước 5 (quảng cáo) không còn cần: không con số nào đổi.
1. **T1:** lưu `is_sample_order` từ `orders/search` (đơn mới + đơn cập nhật) vào cột `Order.isSampleOrder`; muốn biết ai chịu tiền
   mẫu thì đọc `order_type` ở lệnh detail (Hubsell có gọi `getOrderDetail` — cần kiểm luồng nào đi qua). Nhãn "Mẫu miễn phí" trên
   Lãi/Lỗ web + app.
2. **Anh cần chốt cách tính** (chính là câu hỏi nghiệp vụ, không phải kỹ thuật):
   - (A) Giữ trong Lãi/Lỗ đơn hàng nhưng **không đếm là "đơn lỗ"** (trang Đơn lỗ, lọc "Lợi nhuận âm", chuông, Trợ lý) — tiền vẫn trừ
     vào lãi.
   - (B) Tách hẳn khỏi lãi đơn hàng, đưa vào **chi phí marketing (mẫu gửi KOC)** — giống quảng cáo: lãi đơn hàng đẹp hơn, Lợi nhuận
     ròng ở Dòng tiền không đổi.
   - Em nghiêng **(A) + một dòng riêng "Chi phí gửi mẫu"** ở thẻ thất thu / cầu nối: không đổi phép cộng tiền, chỉ đổi định nghĩa
     "đơn lỗ" (định nghĩa này anh chốt 30/09 — đổi phải anh duyệt). (B) đụng cầu nối Lãi đơn hàng → Lợi nhuận ròng.
3. **Điền bù:** chỉ đơn TikTok `totalAmount = 0` (≈ 9.000 đơn / 90 ngày) → `getOrderDetail` 50 mã / lệnh ≈ 180 lệnh toàn hệ thống,
   một lần. Hoặc không điền bù, chỉ đơn mới.
4. Trước khi code: soi payload một đơn mẫu thật (giá `sub_total`, `seller_discount`, `gift_retail_price`, dòng bản kê ship âm) để
   chốt cột nào ghi giá trị mẫu. Gian có đơn 0 đ nhiều nhất: 803 đơn / 90 ngày.
5. Ảnh hưởng quảng cáo: đơn mẫu doanh thu 0 có thể đang nằm trong mẫu số hòa vốn GMV Max — phải đo khi làm.

### 5.3 Chưa kiểm
- Chưa đọc payload thật của bất kỳ đơn mẫu TikTok hay yêu cầu Shopee có `is_refund_amount_adjusted` (không gọi sàn trong lượt này).
- Đơn TikTok 0 đ dùng làm proxy, chưa tách được quà live / đơn 0 đ khác khỏi đơn mẫu.
- Chưa có mã đơn cụ thể anh thấy sai ở Shopee.

## 6. HIỆN TRẠNG MÃ — nhãn "Mẫu miễn phí" TikTok (LIVE 18/12 `b8f6e7a3`, mục 8; app chưa OTA)

**Nguyên tắc (anh chốt):** đơn mẫu tính tiền y như mọi đơn theo số sàn trả; cờ CHỈ để hiện nhãn.

### 6.1 Máy chủ
- Cột `Order.isSampleOrder` (bool, mặc định false) — migration `20261218220000_order_is_sample_order`: chỉ ADD COLUMN (sửa
  metadata, không viết lại bảng), không chỉ mục, không điền đơn cũ. Trigger sổ cái `order_ledger_on_order_update` có danh sách cột
  riêng, không gồm cột này → ghi cờ **không tính lại sổ**, không đổi con số nào.
- Luật thuần `backend/src/lib/sample-order.ts` `tiktokSampleOrderFlag`: `order_type` ∈ {SELLER_FUND_FREE_SAMPLE,
  PLATFORM_SUBSIDY_SAMPLE} → true; không thì theo `is_sample_order`; sàn không trả dấu nào → không đụng cột. Không tính
  `is_refundable_sample` (khách có trả tiền, tài liệu ghi là ca riêng).
- `integrations/tiktok/service.ts`: ghi cờ lúc tạo đơn + khi lượt đồng bộ đọc lại đơn thấy khác (0 lệnh gọi thêm).
- Trả ra: danh sách / chi tiết đơn (cột của `Order`, tự có), dòng Lãi/Lỗ thực hiện (`computePnlRow` thêm `isSampleOrder` — trường
  hiển thị, `toLedgerRow` không chép), bảng lãi lỗ một đơn cho app (`order-pnl-statement.ts`).
- Script điền bù đơn cũ `backend/scripts/sample-order-backfill.ts` — mặc định CHỈ ĐẾM; `--apply` mới hỏi sàn (50 đơn / lệnh
  `GET /order/202309/orders`, trần 300 lệnh / lượt) và chỉ ghi đúng một cột. Ứng viên = đơn TikTok `totalAmount = 0` trong
  `--days` (mặc định 90). **CHƯA chạy trên prod** (ước ≈ 180 lệnh toàn hệ thống cho 90 ngày).
- Shop thử local: `backend/scripts/dev-seed-sample-order.ts` (10 đơn đủ ca; chỉ chạy DB localhost).

### 6.2 Web
- `frontend/src/components/orders/sample-order-badge.tsx`: nhãn xanh trời "Mẫu miễn phí" (tím = Đặt trước, đỏ = Hỏa tốc).
- Bảng Đơn hàng: dòng nhãn dưới ô Mã đơn. Lãi/Lỗ thực hiện tab TikTok Shop: nhãn nhỏ ở cột Trạng thái (trên nhãn hoàn / trả).
- Excel Lãi/Lỗ TikTok: thêm cột CUỐI "Loại đơn" (= "Mẫu miễn phí" hoặc trống) — đặt cuối để không xô cột tệp khách đang dùng.

### 6.3 App
- `hubsell-mobile/src/components/SampleOrderBadge.tsx`; hiện ở thẻ đơn (cạnh Hỏa tốc / Đặt trước), dòng "Loại đơn" của Chi tiết
  đơn hàng, và một dòng riêng dưới tiêu đề thẻ "Lợi nhuận đơn hàng" của tab Lãi lỗ đơn hàng. Cần OTA; **máy chủ phải lên trước**.

### 6.4 Đã kiểm / chưa kiểm
- Đã: backend `tsc` + `npm run build`; vitest 51 tệp — 647 xanh, 2 đỏ là hai ca đỏ sẵn của DB dev (thiếu chỉ mục trigram, đếm
  cascade — có từ 04/11, không liên quan); test mới `lib/__tests__/sample-order.test.ts` (9 ca) + 4 ca trong
  `order-sync-write.test.ts` (có ca "bản ghi chỉ gồm đúng cờ, không cột tiền nào"). Web + app `tsc` sạch, eslint tệp đã sửa sạch.
- Đã soi local bằng shop thử: web 1440 (Đơn hàng, Lãi/Lỗ TikTok — dòng nhiều nhãn nhất "đã đối soát + Mẫu miễn phí + Hoàn toàn
  bộ" không vỡ cột); app bản web 375 (thẻ đơn 4 nhãn một hàng không cắt, Chi tiết đơn, tab Lãi lỗ).
- **Chưa:** bản tối của web chưa nhìn tận mắt (thang màu xanh trời đã có ánh xạ trong `globals.css`, cùng cơ chế nhãn tím);
  payload đơn mẫu THẬT của sàn (cờ đọc theo tài liệu chính thức, chưa thấy đơn thật mang `is_sample_order = true`); app máy thật;
  tệp Excel chưa mở ra xem.

### 6.5 Còn lại (chờ anh gọi)
1. ~~Commit + push~~ — xong 18/12 (mục 8).
2. Sau deploy: xem một đơn mẫu mới về có nhãn không (kiểm đúng giả thuyết sàn trả `is_sample_order` cho gian VN).
3. Chạy `sample-order-backfill.ts` cho đơn cũ (đếm trước, rồi `--apply`) — có gọi sàn, chờ anh cho chạy.
4. OTA app.

## 7. HIỆN TRẠNG MÃ — nhãn hoàn tiền một phần Shopee (LIVE 18/12 `b8f6e7a3`, mục 8; app chưa OTA)

**Nguyên tắc:** như đơn mẫu — sàn tính thế nào ghi thế đó; dấu của sàn CHỈ để đổi / thêm nhãn.

### 7.1 Máy chủ
- Cột `Order.returnRefundAdjusted` (bool, NULL = sàn chưa trả dấu) — migration `20261218230000_order_return_refund_adjusted`: chỉ
  ADD COLUMN nullable, không chỉ mục; trigger sổ cái không gồm cột này → không tính lại sổ.
- `integrations/shopee/returns-sync.ts`: `refundAdjustedOf` đọc `is_refund_amount_adjusted` của yêu cầu SỐNG mới nhất trong
  `get_return_list` (lệnh đang gọi, 0 lệnh thêm); `planReturnUpdate` ghi khi khác giá trị đang lưu, sàn không trả trường thì không
  đụng, mọi yêu cầu chết thì xóa về NULL (cùng lúc xóa giải pháp + tiền hoàn sàn báo).
- `computePnlRow` trả thêm `returnRefundAdjusted` (trường hiển thị). **`returnType`, số hoàn, giá vốn thu hồi, `computeReturnLoss`,
  sổ cái đơn KHÔNG đọc cờ này.** Bảng lãi lỗ một đơn cho app (`order-pnl-statement.ts`) cũng trả cờ.

### 7.2 Luật nhãn (web `frontend/src/lib/return-label.ts`, app `hubsell-mobile/src/lib/order-pnl.ts` — chép tay, sửa phải sửa cả hai)
| Công thức Lãi/Lỗ (`returnType`) | Sàn báo hạ số (`true`) | Sàn báo không / chưa có dấu |
|---|---|---|
| REFUND_ONLY "Hoàn tiền 100%" | **"Hoàn 1 phần"** (màu vàng) | như cũ |
| FULL_RETURN "Hoàn toàn bộ" | **"Trả hàng · hoàn 1 phần"** | như cũ |
| PARTIAL_REFUND "Hoàn 1 phần" | như cũ | như cũ |
| PARTIAL_RETURN "Trả 1 phần SP" | như cũ | như cũ |

- **Anh Trung chốt 18/12 đêm: "Giữ như em làm"** — dấu `false` KHÔNG dùng để gỡ nhãn "Hoàn 1 phần" mà công thức đã gắn theo số tiền — chưa soi
  payload thật nên chưa tin chiều ngược (mục 2.3: nhóm tỷ lệ 0,6 có thể là chênh voucher sàn, khi đó sàn sẽ báo `false`).
- Chữ "Trả hàng · hoàn 1 phần" là em đặt; anh đã xem ảnh và giữ.

### 7.3 Chỗ hiện
- Web Lãi/Lỗ thực hiện (cả ba bảng sàn dùng chung `ReturnBadge`): đổi chữ theo bảng trên.
- Web bảng Đơn hàng: nhãn THÊM "Hoàn 1 phần" ở cột Trạng thái, trên DÒNG RIÊNG dưới các nhãn sẵn có ("Chỉ hoàn tiền", "Chờ hàng
  về"…) — đặt cùng hàng thì cột nở thêm ~90 px (đo 1440: 282 → 191 px sau khi xuống dòng, bề ngang bảng về 1.430 như trước).
- Excel Lãi/Lỗ Shopee: cột CUỐI mới "Hoàn / trả" (cùng chữ với nhãn).
- App: nhãn thêm "Hoàn 1 phần" cạnh nhãn hoàn / trả ở thẻ đơn + Chi tiết đơn (`refundAdjustedBadge`, `lib/labels.ts`); tab Lãi lỗ
  đơn hàng đổi chữ, nhãn dài "Trả hàng · hoàn 1 phần" xuống dòng thứ hai (để cùng hàng thì tiêu đề "Lợi nhuận đơn hàng" bị cắt
  chữ ở 375 — đã thấy và sửa).

### 7.4 Đã kiểm / chưa kiểm
- Đã: backend `tsc` + `npm run build`; vitest 62 tệp — 786 xanh, 1 đỏ sẵn của DB dev (thiếu chỉ mục trigram); 7 ca mới trong
  `shopee-returns-sync.test.ts` (có ca "có dấu hay không, mọi cột khác của bản ghi y như nhau"). Web: `tsc`, eslint tệp đã sửa
  sạch, `return-label.test.ts` 4 ca. App: `tsc`, 18 ca (`return-badge`, `order-pnl`); eslint `orders.tsx` có 6 lỗi
  `set-state-in-effect` CÓ SẴN (chạy lại trên bản chưa sửa vẫn đủ 6).
- Đã soi local bằng shop thử (gian Shopee 8 đơn đủ ca): web 1440 Lãi/Lỗ tab Shopee đúng cả 8 dòng + bảng Đơn hàng; app bản web
  375 thẻ đơn, Chi tiết đơn, tab Lãi lỗ.
- **Chưa:** payload THẬT có `is_refund_amount_adjusted` (đọc theo tài liệu chính thức — sau deploy phải xem log / một đơn hoàn mới
  có dấu không, và `return_solution` có đổi sau thỏa thuận không); bản tối của web; app máy thật; tệp Excel.

### 7.5 Còn lại (chờ anh gọi)
1. ~~Commit + push cùng phần đơn mẫu~~ — xong 18/12 (mục 8).
2. Sau deploy: đếm trên prod `returnRefundAdjusted` true / false / null theo `returnSolution` + `returnType` sau 1–2 ngày quét →
   biết dấu có về thật không và luật "false không gỡ nhãn" có nên đổi.
3. Đơn cũ: lượt quét thường chỉ chạm yêu cầu có biến động gần đây. Muốn đơn cũ có dấu thì quét bù theo cửa sổ ngày
   (`POST /api/warehouse/returns/sync?returnsDaysBack=N`) — có gọi sàn, chờ anh.
4. OTA app (máy chủ lên trước).

## 8. Phát hành 18/12 — anh Trung: "Dọn dẹp, commit và push nhé"

- Dọn: xóa shop thử khỏi DB local (`dev-seed-sample-order.ts --wipe`, đã đếm lại 0 tài khoản / 0 đơn / 0 dòng sổ), tắt ba bản
  chạy thử, xóa tệp đăng nhập tạm. Trước push: `npm run build` backend + `npm run build` web đạt, app `tsc` sạch.
- Commit `b8f6e7a3` (36 tệp, chỉ phần nhãn; `schema.prisma` chỉ đưa đúng khối hai cột mới). KHÔNG gom: mã phí dịch vụ App Store,
  crash-guard, hai migration chỉ mục cố ý chưa commit, `launch.json`.
- Push 22:41:26. **Máy chủ `/health` = `b8f6e7a3` lúc 22:43:31; Vercel "Deployment has completed" 22:43:47.**
- Kiểm prod 22:49 (SQL chỉ đọc, bảng `_prisma_migrations` + `information_schema`): hai migration `20261218220000` +
  `20261218230000` ghi xong 22:42:48; hai cột `isSampleOrder`, `returnRefundAdjusted` đã có.
- **Chưa kiểm:** worker đã lên bản mới chưa (việc ghi cờ nằm ở worker đồng bộ — chưa nhìn trang Events của Render); chưa mở màn
  web production; chưa có đơn nào mang cờ để nhìn nhãn thật.
- **Việc kế (chờ anh gọi):** (a) sau 1–2 ngày đếm trên prod đơn `isSampleOrder` và `returnRefundAdjusted` true / false / null —
  câu đếm phải đi theo từng gian + cửa sổ ngày (hai cột không có chỉ mục, đừng quét cả bảng `Order`); (b) chạy
  `sample-order-backfill.ts` cho đơn TikTok cũ; (c) quét bù yêu cầu hoàn Shopee cũ; (d) OTA app.

