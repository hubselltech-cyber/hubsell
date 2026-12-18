# Vượt trần đơn = tính theo đơn giá của chính gói — bản khảo sát TRÌNH ANH (11/11/2026 tối)

> ★ **18/12/2026: Enterprise vượt 70 ₫, sàn vượt gói thường theo lên 70 (Scale / Business) — MỤC 12.**

> ⚠️ **29/11/2026 anh đổi luật đếm: theo CHU KỲ THÁNG CỦA GÓI (từ ngày khách mua), hạn trả = hết chu kỳ + 1 ngày —
> xem MỤC 11.** Mọi chỗ bên dưới ghi "tháng dương lịch / chia theo phần tháng / chốt mùng 2 / hạn mùng 5 / khóa mùng 6"
> là luật CŨ, chỉ còn giá trị lịch sử.
>
> Trạng thái: **ĐÃ CODE, ĐÃ COMMIT + PUSH 11/11/2026 khuya** (mục 9; anh: "Dọn dẹp sạch code thừa… commit rồi push nhé").
> Anh chốt "tính thẳng" (mục 3a). Gói thường bắt đầu bị tính từ tháng 12/2026 — TRƯỚC ngày đó phải sửa chữ landing +
> Điều khoản + Quy chế và báo khách đang trả tiền (mục 9, "CHƯA LÀM").
> Lời anh lúc mở đầu, 11/11 tối: "Khảo sát lại một lần nữa. Anh đang muốn triệt để giải
> quyết câu hỏi của khách hàng là 'Lỡ đang dùng mà vượt thì sao' ⇒ nếu vượt thì sẽ tính theo giá tiền của gói
> tương ứng, ví dụ gói 300 đơn là 99K vậy vượt là tính 99K/300 × số đơn vượt."
> Bản này MỞ RỘNG `docs/ENTERPRISE-TU-PHUC-VU-PHAN-VUOT.md` (phần vượt chỉ cho Enterprise) ra MỌI gói.
> Các điều anh đã chốt cho Enterprise giữ nguyên: thu tháng sau, hạn hết mùng 5, khóa từ mùng 6, trả = "mua
> thêm N đơn hàng", hóa đơn lúc tiền về, đơn giá không giảm theo kỳ, đếm cả đơn hủy.

## 1. Hôm nay khách vượt thì sao (mã thật)

`plan-enforcement.ts`: 80 % chuông → 100 % đỏ + popup → **vượt 120 % hoặc 7 ngày trên trần thì khóa tính năng
nâng cao cho tới khi NÂNG GÓI** (đầu tháng sau tự mở). Nâng gói = trả trọn giá gói trên, kỳ mới tính từ ngày trả,
ngày còn lại của gói cũ mất. Riêng Enterprise (từ chiều 11/11) không khóa. Đúng câu khách sợ: vượt 50 đơn cũng
phải trả gấp đôi hoặc mất tính năng.

Chữ đang hứa với khách theo luật cũ (phải sửa cùng lúc): landing `pricing.tsx:633-647` ("7 ngày ân hạn để nâng
gói"), `faq-cta.tsx:44`, `bang-gia/page.tsx:12`, **Điều khoản `terms/page.tsx:149`**, **Quy chế `quy-che/page.tsx:297`**.

## 2. Công thức anh nêu, áp vào thang giá thật

`đơn giá vượt = giá 1 tháng của gói ÷ trần đơn của gói` (không dùng giá kỳ dài — khớp "65 đ không giảm theo kỳ").

| Gói | Giá tháng | Trần | Đơn giá vượt | Vượt bao nhiêu đơn thì bằng tiền nâng gói trên |
|---|---|---|---|---|
| Starter | 99.000 | 300 | **330 đ** | 303 đơn (tức tại 603 đơn) |
| Growth | 199.000 | 1.000 | **199 đ** | 1.005 đơn (tại 2.005) |
| Pro | 399.000 | 3.000 | **133 đ** | 2.256 đơn (tại 5.256) |
| Business | 699.000 | 10.000 | **69,9 đ** | 7.153 đơn (tại 17.153) |
| Scale | 1.199.000 | 20.000 | **59,95 đ** | không bao giờ (rẻ hơn Enterprise 65 đ) |
| Enterprise | 1.300.000 | 20.000 (khách chọn N) | **65 đ** | — |

Điểm đẹp: Enterprise ra đúng 65 đ từ cùng công thức → **một luật cho mọi gói**, bỏ được nhánh riêng
`pricePerOrder` cho phần vượt. Đơn giá giảm dần theo bậc nên ai vượt nhiều tự thấy nâng gói rẻ hơn.

## 3. Ba chỗ em phản biện (cần anh chốt)

**(a) Hóa đơn sốc ở gói nhỏ.** Khách Starter tháng đó nổ 1.500 đơn: vượt 1.200 × 330 = 396.000 đ, cộng gói =
495.000 đ, trong khi gói Pro (3.000 đơn) chỉ 399.000 đ. Khách ít vào app (ghi nhớ `khach-it-vao-app`) nên không
thấy dải nhắc nâng gói → mùng 2 nhận phiếu đắt hơn cả gói trên → mất lòng đúng chỗ mình định lấy lòng.
**Em đề xuất thêm trần phí vượt: không bao giờ đắt hơn chênh lệch lên gói vừa với số đơn thực tế.**
`phí vượt = min(số đơn vượt × đơn giá gói, giá tháng gói vừa − giá tháng gói đang dùng)`; trên 20.000 đơn thì
"gói vừa" = Enterprise 65 đ × số đơn. Ví dụ trên: min(396k, 399k − 99k = 300k) = 300k → tổng đúng bằng giá Pro.
Câu bán hàng: *"Vượt thì tính đúng đơn giá gói của bạn, và không bao giờ đắt hơn gói vừa với bạn."* Khách mua
12 tháng cũng được lợi: tháng nào vượt trả như gói vừa tháng đó, không phải bỏ kỳ đang chạy để nâng.

**➜ ANH CHỐT 11/11 tối (thay đề xuất trên):** "phải đảm bảo điều kiện là vượt tối đa bao nhiêu đơn cho mỗi gói,
vì tới một nấc cao hơn thì khách phải trả gói cao hơn." → mỗi gói có **NẤC VƯỢT TỐI ĐA**; qua nấc thì tháng đó
tính như gói trên (và leo tiếp theo đơn giá của gói trên). Nấc tự tính từ bảng giá, không nhập tay:
`nấc = phần nguyên((giá tháng gói trên − giá tháng gói này) ÷ đơn giá vượt gói này)`.

| Gói | Vượt tối đa | Tức tới đơn thứ | Phí vượt lớn nhất ở gói này | Qua nấc thì |
|---|---|---|---|---|
| Starter (300) | 303 đơn | 603 | 99.990 đ | tính như Growth: tổng 199k, trần tháng đó 1.000 |
| Growth (1.000) | 1.005 đơn | 2.005 | 199.995 đ | tính như Pro: tổng 399k, trần 3.000 |
| Pro (3.000) | 2.255 đơn | 5.255 | 299.915 đ | tính như Business: tổng 699k, trần 10.000 |
| Business (10.000) | 7.153 đơn | 17.153 | 499.995 đ | tính như Scale: tổng 1.199k, trần 20.000 |
| Scale (20.000) | không có nấc | — | — | cứ theo đơn giá vượt (mục b) |

Ví dụ khách Starter: 450 đơn → vượt 150 × 330 = 49.500 đ. 800 đơn → qua nấc, thu 100.000 đ (bằng chênh lên
Growth), không tính thêm tới 1.000 đơn. 1.500 đơn → 100.000 + 500 × 199 = 199.500 đ (tổng 298.500 đ, vẫn dưới
Pro 399k). Đường tiền đi lên đều, không có chỗ nào vượt thêm một đơn mà tiền nhảy vọt hay tụt xuống.
Phiếu vẫn một dòng "mua thêm N đơn hàng" với N = số đơn vượt thật, thành tiền theo bậc thang.

⏳ **Còn một câu:** qua nấc thì (1) máy TỰ tính như gói trên cho tháng đó, thu đầu tháng sau, thuê bao giữ
nguyên gói cũ, không khóa gì giữa tháng — em đề xuất; hay (2) BẮT khách mua gói trên ngay lúc chạm nấc, chưa
mua thì khóa tính năng nâng cao — đúng nghĩa đen "phải trả gói cao hơn" nhưng mang lại cảnh khóa giữa tháng mà
anh đang muốn gỡ, và khách mua kỳ dài mất ngày còn lại của gói cũ.

**➜ ANH NGHĨ LẠI 11/11 tối (CHƯA CHỐT):** "có cần thiết phải siết trần số đơn vượt không? Vì nếu tính từng đơn
theo gói thấp thì họ phải trả nhiều tiền hơn nếu không nâng gói." Em cân lại và **nghiêng theo anh: BỎ nấc, tính
thẳng**, vì một điều em bỏ sót ở trên: có nấc thì mua Starter 99k rồi để máy tự leo bậc luôn bằng tiền với mua
đúng gói → không ai còn lý do trả trước gói lớn; mọi khách thành trả sau, mình gánh rủi ro quỵt một tháng. Tính
thẳng thì đơn giá cao của gói thấp chính là lực đẩy khách mua đúng gói từ đầu. Nấc chỉ bảo vệ khách không đọc
thông báo (Starter 3.000 đơn: 99k + 891k = 990k so với Pro 399k). Bỏ nấc thì cần hai thứ đi kèm:
(1) báo đúng lúc tiền vượt chạm mức chênh lên gói trên (chuông + thư + báo sale), có một nút Nâng gói;
(2) nâng gói TRONG tháng thì trần gói mới áp cho cả tháng đó (phần vượt tạm tính của tháng tự hết) — ⏳ chờ anh
gật. Ca khách kêu sau khi đã chốt phiếu: HQ bấm Miễn / giảm tay.

**✅ ANH CHỐT 11/11 tối: "Chốt tính thẳng".** KHÔNG có nấc vượt tối đa, không leo bậc: phí vượt = số đơn vượt ×
đơn giá gói đang dùng, bao nhiêu cũng vậy. Nâng gói trong tháng thì trần gói mới áp cho cả tháng đó. Báo khách +
báo sale khi tiền vượt tạm tính chạm mức chênh lên gói trên (Starter đơn thứ 603 · Growth 2.005 · Pro 5.255 ·
Business 17.153 — tính từ bảng giá, không nhập tay). Bảng nấc + đề xuất trần ở trên chỉ còn là tư liệu.
⛔ Đừng đề xuất lại nấc / trần phí vượt.

**(b) Scale vượt 59,95 đ rẻ hơn Enterprise 65 đ.** Scale 30.000 đơn = 1.199k + 600k = 1.799k; Enterprise 30.000
= 1.950k. Khách biết tính sẽ mua Scale rồi cứ để vượt; Enterprise tự phục vụ vừa làm chỉ còn hơn ở "không giới
hạn gian / nhân viên" (Scale 40 gian). Hai lối: (1) chấp nhận — đúng tinh thần anh nói sáng nay "gặp khách biết
tính toán thì phải chịu, mình vẫn lãi là được" (60 đ vẫn trên chi phí 24–60 đ/đơn nhưng mỏng); (2) đặt sàn
đơn giá vượt = 65 đ cho gói có đơn giá thấp hơn (chỉ Scale dính). Em nghiêng (2): giữ thang giá một chiều, chênh
5 đ/đơn khách không cãi.

**(c) Doanh thu nâng gói sẽ giảm ở vùng vượt ít.** Growth 1.200 đơn: luật cũ ép lên Pro (+200k) hoặc khóa; luật
mới thu 200 × 199 = 39.800 đ. Đổi lại: hết lý do từ chối lúc mua, hết cảnh khóa giữa tháng. Em đồng ý đổi, chỉ
nói rõ cái giá. **Chưa đo prod** có bao nhiêu khách đang ở vùng 100–150 % trần (câu SQL ở mục 7).

## 4. Các luật kèm theo (mặc định em chọn, anh gạt được)

| Việc | Đề xuất | Vì sao |
|---|---|---|
| Khóa 120 % / 7 ngày | **BỎ cho mọi kỳ đã trả tiền**; thay bằng khóa `OVERAGE_UNPAID` từ mùng 6 nếu chưa trả | đúng ý "triệt để"; một luật với Enterprise |
| Đang DÙNG THỬ mà vượt | **giữ luật cũ** (khóa mềm, mua gói là mở) | chưa có quan hệ thanh toán, không có gì để thu; trần thử mặc định Scale 20.000 nên hiếm chạm |
| Mua / đổi gói giữa tháng | trần tháng = Σ (trần gói × phần tháng kỳ đó phủ); chỉ đếm đơn phát sinh trong kỳ đã trả; đơn giá = gói đang phủ lúc cuối tháng | nếu đếm cả tháng như hiện nay thì khách thử Scale 5.000 đơn rồi mua Growth ngày 20 sẽ bị tính vượt 4.000 đơn — sai |
| Chụp đơn giá | lưu trần + đơn giá vượt trên TỪNG khoản thanh toán (`package_payments`) lúc mua | HQ sửa bảng giá sau không đổi điều đã bán |
| Khách đang trả tiền (mua theo luật cũ) | áp luật mới **từ tháng 12** cho mọi người, báo một lần (chuông + thư) | có trần ở (a) thì luật mới không bao giờ tốn hơn luật cũ; điểm khác duy nhất: nợ vượt treo tới khi trả hoặc HQ Miễn, luật cũ thì sang tháng tự mở |
| Rủi ro quỵt | mua Starter 99k chạy 20.000 đơn rồi không trả: mất chi phí hạ tầng một tháng (8–28 đ/đơn ≈ 160–560k), khóa từ mùng 6 | không thêm khóa giữa tháng (trái ý "triệt để"); báo HQ khi tạm tính vượt > 500k để anh gọi (ngưỡng em tự chọn) |
| Trần gian / nhân viên | **giữ chặn cứng** — phí vượt chỉ áp cho số đơn | khách hỏi "vượt" là hỏi đơn; gian thì nâng gói |
| iOS | app vẫn không nhắc giá / phí vượt (câu trung tính có sẵn); trả trên web | rủi ro 3.1.1 không đổi so với Enterprise hôm nay; khách mua gói qua IAP rồi vượt sẽ phải lên web trả — chấp nhận |
| "Gói mua thêm 1.000 đơn ~90k" (hoãn 19/09) | **thôi hẳn** — luật này thay thế | |

## 5. Khách thấy gì

- Lúc mua (bảng giá, landing, FAQ): một dòng dưới mỗi gói "Vượt: 330 đ/đơn, tính đầu tháng sau" + ô cam kết đổi
  chữ: "Vượt trần? Vẫn dùng đủ mọi tính năng. Phần vượt tính theo đúng đơn giá gói của bạn, thanh toán trước
  hết mùng 5 tháng sau."
- Trong tháng khi vượt: dải vàng "Đang vượt N đơn ≈ X đ" + MỘT nút; khi nâng gói đã rẻ hơn thì nút là "Nâng lên
  Pro (rẻ hơn)", chưa thì không có nút nào (chỉ thông tin).
- Mùng 2: chuông + thư "Tháng 11 vượt N đơn × 330 đ = X đ — hạn hết 05/12" + một nút Thanh toán (payOS / QR Hubsell).
- Mùng 6 chưa trả: khóa tính năng nâng cao, cùng nút đó; trả hoặc HQ Miễn là mở ngay.

## 6. Ảnh hưởng tới việc tối nay

- Việc 1 (3 bước yêu cầu mua gói dễ thấy): không đổi, làm được ngay.
- Việc 2–3 (thu phần vượt + khóa quá hạn): **may chưa code** — nay dựng chung cho mọi gói ngay từ đầu thay vì chỉ
  gói tính theo đơn. Schema ở ENTERPRISE doc mục 3 dùng lại, thêm 2 cột chụp trên `package_payments`
  (`orderCap`, `overageUnitPrice`); câu SQL chốt mùng 2 gom mọi kỳ đã trả thay vì lọc `minOrdersPerMonth`.
- Việc 5 (chữ nhỏ) phình ra: landing + FAQ + Điều khoản + Quy chế phải đổi cùng ngày bật.
- Phiếu đầu tiên vẫn là 02/12 → còn 3 tuần, không gấp bằng việc 1.

## 7. Chưa kiểm

- Prod: bao nhiêu thuê bao đã trả tiền đang ≥ 100 % trần tháng này (SQL chỉ đọc, gõ một dòng):
  `SELECT p.code, count(*) FILTER (WHERE o.n >= p."maxOrdersPerMonth") AS vuot, count(*) AS tong FROM subscriptions s JOIN service_plans p ON p.id = s."planId" JOIN LATERAL (SELECT count(*) AS n FROM orders o JOIN channels c ON c.id = o."channelId" WHERE c."userId" = s."userId" AND o."createdAt" >= date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh') o ON true WHERE s."isTrial" = false AND s."currentPeriodEnd" > now() GROUP BY p.code;`
  (tên bảng / cột theo schema Prisma, chưa chạy thử.)
- Giá gói trên prod em lấy từ landing `pricing.tsx:65-99` + ghi nhớ 19/09, chưa mở HQ đối chiếu.
- Điều khoản đổi cách tính tiền với khách đã mua kỳ dài: nên hỏi nhanh bên pháp lý / kế toán một câu.

## 9. ĐÃ CODE (11/11 tối — commit + push 11/11 khuya)

Anh: "Chốt tính thẳng" → "Em thiết kế local trước nhé" → "Làm theo đề xuất" (3 câu còn lại lấy theo đề xuất
của em, đều là chỗ đổi được — xem bảng cuối mục).

**Lõi tính tiền — `backend/src/services/plan-overage.ts`**
- `overageUnitPrice(plan, floor)`: giá tháng ÷ trần; gói tính theo đơn = giá công bố. `overageAmount`: tròn tới đồng.
- **MỘT câu SQL** `overageRowsSql` cho cả tạm tính (`monthOverageFor`) lẫn chốt (`closeMonthOverage`: `INSERT … SELECT
  … ON CONFLICT DO NOTHING`, không vòng for). Luật của tháng: chỉ xét kỳ ĐÃ TRẢ TIỀN (`package_payments` kind PLAN)
  có phần nằm trong tháng; gói áp cho tháng = kỳ có **trần cao nhất** (nâng gói giữa tháng → trần mới áp cả tháng);
  trần tháng = trần × phần tháng được phủ (làm tròn lên); chỉ đếm đơn trong phần được phủ, kể cả đơn hủy;
  KHÔNG đếm đơn gian OFFLINE (bán tại quầy).
- Mỗi lần mua gói chụp `orderCap` + `overageUnitPrice` lên chứng từ (HQ sửa giá sau không đổi điều đã bán); khoản cũ
  chưa chụp thì lúc chốt đọc bảng giá hiện hành.
- `upgradeBreakEvenOrder`: mốc BÁO "nâng gói rẻ hơn" (603 / 2.005 / 5.255 / 17.153) — chỉ báo, không đổi cách tính.

**Schema — migration `20261111210000_plan_overage_charges`** (chỉ thêm): bảng `plan_overage_charges` (ENABLE RLS,
unique chủ shop + tháng, trạng thái NONE / OPEN / PAID / WAIVED); `package_payments.kind` (PLAN / OVERAGE) +
`orderCap` + `overageUnitPrice` + `overageChargeId`; `gateway_payment_orders.overageChargeId`.

**Chốt đầu tháng — `workers/plan-overage-close.ts`**: từ 06:00 mùng 2 giờ VN chốt tháng trước, thử mỗi giờ (chủ đã
có phiếu bị bỏ qua trước khi đếm đơn nên lượt thừa gần như không tốn gì; worker ngừng vài ngày bật lại tự chốt bù).
Chủ không vượt nhận dòng NONE. Có phiếu → chuông cho khách + một thư tổng cho HQ. Tắt: `PLAN_OVERAGE_CLOSE_OFF=1`.

**Khóa — `plan-enforcement.ts`**: kỳ đã trả tiền thì KHÔNG còn khóa 120 % / 7 ngày; phiếu OPEN quá `dueAt` (00:00
mùng 6) → `OVERAGE_UNPAID`, ưu tiên EXPIRED > OVERAGE_UNPAID > ORDERS; đơn + tồn vẫn đồng bộ. `/me` thêm khối
`overage` (đơn giá, tạm tính, mốc nâng gói, phiếu chờ trả) và `orders.planCap`; mỗi gói trên bảng giá có
`overageUnitPrice`. Nợ đi theo chủ shop: hạ gói / hết hạn vẫn còn.

**Rào khi lên prod (thêm lúc dọn 11/11 khuya)**: không bao giờ tính lùi trước `OVERAGE_FIRST_MONTH` = 11/2026; gói
tính theo đơn chỉ tính kỳ CÓ ghi số đơn đã chọn (kỳ mua từ khi tự phục vụ lên sóng, khách đã đọc câu báo phần vượt) —
khoản Enterprise HQ ghi tay kiểu cũ thì không; bảng giá ghi "· vượt 330 ₫/đơn (từ 12/2026)" cho tới khi gói thường
thật sự được tính (`/me` trả `overageStartMonth`).

**Trả tiền — `plan-overage-payment.ts` + `gateway-checkout.ts`**: `recordOveragePayment` = chứng từ kind OVERAGE →
sổ quỹ ("Thu phí mua thêm N đơn hàng tháng mm/yyyy") → HĐĐT (`hqItemNameFor` ra đúng **"Gói phần mềm Hubsell - mua
thêm N đơn hàng"**) → hoa hồng 10 %, KHÔNG gia hạn thuê bao. Giành phiếu bằng một câu UPDATE có điều kiện nên webhook
bắn lặp / HQ ghi tay sau cổng không thu đôi. payOS: `POST /api/subscription/overage/:id/checkout`, nội dung CK
`HS VUOTmmyy <mã đơn>`; phần mở đơn + link tách thành `openGatewayOrder` dùng chung với mua gói. Phiếu đã miễn mà
tiền vẫn về → đơn MISMATCH + thư HQ, không ghi chứng từ. `waiveOverageCharge` bắt buộc lý do + nhật ký.

**Giao diện**
- Khách: dải dưới header (phiếu chờ trả → nút Thanh toán; đang vượt → "Đang vượt N đơn ≈ X ₫ (tạm tính)", tới mốc
  thì nút "Nâng lên <gói trên>", chưa tới thì "Xem chi tiết" — hết nút "Nâng gói" vô nghĩa của gói tính theo đơn);
  `/settings/plan` khối `#phi-vuot` (`components/settings/overage-panel.tsx`) một nút Thanh toán; bảng giá ghi
  "300 đơn / tháng · vượt 330 ₫/đơn"; màn khóa riêng cho nợ phí vượt với một nút "Thanh toán phần vượt"; hộp payOS
  đổi chữ "Mua thêm N đơn hàng". Mobile để nguyên (câu trung tính có sẵn).
- Tệp: `components/shell/overage-charge-popup.tsx` (popup), `components/settings/overage-panel.tsx` (khối trả tiền),
  `components/admin/overage-charges-section.tsx` (HQ), `lib/overage.ts` (chữ + mốc dùng chung).
- **Popup phiếu phí vượt** (anh 11/11: "Thêm popup"): một lần cho mỗi phiếu khi chủ shop mở app, một lần nữa khi
  phiếu sang quá hạn; một nút "Thanh toán <số tiền>" mở thẳng mã QR tại trang đang đứng. Gạt đi là thôi (dải nhắc
  vẫn còn); không đè lên hộp khác của trang (đợi hộp kia đóng). Trong tháng đang vượt thì KHÔNG có popup, chỉ dải.
- Nội dung chuyển khoản: `HS VUOT<mm><yy> <8 số cuối mã đơn>` (vd `HS VUOT1026 62868206`); mã đơn payOS 16 chữ số như
  mua gói. Cần `PAYOS_DESCRIPTION_MAX=25` — ✅ prod đang là 25: ảnh anh chụp 11/11 ~22:00 hiện nội dung
  `HS ENTERPRISE 08172704` (22 ký tự, có đuôi mã đơn) nên phí vượt sẽ ra đủ `HS VUOT1126 <8 số>`.
- Dev: cổng payOS giả lập `backend/scripts/dev-payos-mock.mjs` + cấu hình `backend-http-payos` (`.claude/launch.json`);
  `GET http://localhost:4099/mock/pay/<mã đơn>` = giả lập tiền về.
- HQ `/admin/plans`: khối "Phí vượt trần đơn" (`components/admin/overage-charges-section.tsx`, tự ẩn khi chưa có
  phiếu) — Ghi nhận chuyển khoản tay + Miễn; bảng Thanh toán gần đây ghi rõ khoản phí vượt.
- Báo sale (thư HQ, mỗi mốc một lần mỗi tháng): gói tính theo đơn chạm 80 % / vượt; gói thường tới mốc nâng gói rẻ hơn.

**Kiểm**: vitest `plan-overage` 22 ca + `overage-checkout` 4 ca (cổng giả lập) + `per-order-plan`, `plan-enforcement`,
`subscription-payment` → xanh; tsc 2 phía + eslint tệp sửa sạch. Local: tài khoản thử Enterprise 25.000 đơn mua
11/11 → trần tháng 11 = 16.177, seed 16.877 đơn → "đang vượt 700 đơn × 65 ₫ ≈ 45.500 ₫"; phiếu tháng 10 thử
80.210 ₫ → dải vàng + khối trả; cho quá hạn → API tài chính 403 `OVERAGE_UNPAID` + màn khóa; HQ Ghi nhận → phiếu
"Đã trả", khách mở khóa ngay, kỳ hạn gói không đổi.

**Ba mặc định em tự chọn (anh "Làm theo đề xuất") — đổi ở đâu**
| Việc | Đang đặt | Đổi ở |
|---|---|---|
| Scale vượt | sàn = giá công bố của gói tính theo đơn (65 ₫) | `overageFloorPrice()` trả null là bỏ sàn |
| Khách đang trả tiền | ~~gói thường tính từ tháng 12/2026~~ → **11/2026** (anh chốt 21/11, mục 10); gói tính theo đơn tính từ tháng mua | `OVERAGE_START_MONTH` |
| Dùng thử vượt | giữ khóa mềm 120 % / 7 ngày | nhánh `overageEligible` trong `plan-enforcement.ts` |

**CHƯA LÀM / CHƯA KIỂM**
- Chưa chạy nút Thanh toán với payOS thật (local không bật cổng — đường tiền mới kiểm bằng cổng giả lập trong test).
- Thư cho KHÁCH khi có phiếu (hiện chỉ chuông); thư HQ khi phiếu quá hạn; hiện các mốc báo sale ở HQ Khách hàng.
- Chữ landing + FAQ + **Điều khoản** + **Quy chế** (đang ghi luật khóa 120 % / 7 ngày) — phải sửa cùng ngày bật.
- Thẻ Enterprise ở HQ còn ghi "bán bằng tư vấn"; hộp SĐT ở giao diện sáng.
- ~~Đơn của gian OFFLINE (bán tại quầy) có tính vào trần không~~ ✅ Anh chốt 11/11 tối: **"Không tính"**. Đã sửa cả
  ba chỗ đếm cho cùng một định nghĩa "đơn của gian trên sàn": câu SQL phí vượt, thanh mức dùng + luật khóa mềm
  (`plan-enforcement.ts`), cột "Đơn tháng này" ở HQ Gói dịch vụ. Hệ quả: khách có bán tại quầy thấy số đơn tháng
  THẤP hơn trước (không ai bị siết thêm).
- Thông báo trước cho khách đang trả tiền về luật mới từ 12/2026 (chưa soạn).

## 10. Gói thường tính phí vượt từ 11/2026 thay vì 12/2026 (anh chốt 21/11/2026 — ✅ lên prod 21/11 14:17, `ceba88f2`)

**Ca mở đầu.** Khách Growth mua 12 tháng (2.189.000 ₫, payOS, 10:56 13/11/2026 → 13/11/2027) bị khóa "vượt trần đơn quá
ân hạn" ngày 21/11 và xin trả phần vượt hằng tháng. Gốc: tháng 11 gói thường còn luật cũ, mà luật cũ đếm cả tháng dương
lịch kể cả đơn lúc còn dùng thử — 1.211 đơn cả tháng, từ lúc trả tiền chỉ 463. Đúng lỗ hổng mục 4 đã nêu.

**Anh chốt:** "áp dụng luôn cách tính thêm tiền cho tất cả các thuê bao đã trả tiền đi. sao phải đợi sang tháng 12" →
`OVERAGE_START_MONTH` = **"2026-11"** (bản đầu em làm danh sách riêng từng chủ shop — đã gỡ). Dùng thử giữ khóa mềm.
Bảng giá trong app tự bỏ chữ "(từ 12/2026)" (`/me.overageStartMonth` = null).

**Đo prod bằng đúng phép tính sẽ chốt** (SQL chỉ đọc, 21/11 ~14:10; 36 chủ shop có kỳ đã trả nằm trong tháng 11):

| Khách | Gói · kỳ đã trả trong tháng 11 | Trần tháng | Đơn | Vượt tới 21/11 |
|---|---|---|---|---|
| Duy Nguyễn đăng | Growth · 13/11 → 30/11 | 585 | 463 | chưa; ước cuối tháng ≈ 400–430 đơn ≈ 80–86 nghìn ₫ |
| Huân Bùi | Starter · 13/11 → 30/11 | 175 | 175 | chưa (đang khóa oan theo luật cũ: cả tháng 411 / 300) |
| Nguyễn Văn Dương | Growth · 01/11 → 26/11 | 854 | 1.174 | 320 × 199 = 63.680 ₫, còn tăng |
| Nguyễn Văn Hiển | Starter · 01/11 → 06/11, ĐÃ HẾT gói | 54 | 217 | 163 × 330 = 53.790 ₫ |

32 chủ shop còn lại dưới 70 % trần (QUANG VINH HỒ, Business mua 20/11: từ lúc trả tiền 360 đơn — luật cũ thì 9.286 /
10.000 cả tháng và sắp khóa oan). Ba khoản 0 ₫ (nội bộ, demo, một gói tặng) cũng là kỳ đã trả; không ai vượt.

**Vì sao trước đó để 12/2026 — những gì CHƯA làm và còn vướng (⏳ anh quyết):**
- Quy chế (`hubsell-landing/src/app/quy-che/page.tsx:283–297`): "Không thu … phí theo đơn … ngoài giá gói"; đổi biểu giá
  "thông báo qua email tối thiểu 30 ngày trước ngày áp dụng"; "gói đã thanh toán giữ nguyên mức phí đến hết kỳ"; vượt
  120 % / 7 ngày thì khóa. Điều khoản (`terms/page.tsx:149, 152`) ghi cùng nội dung. Landing FAQ (`faq-cta.tsx:45`) + ô
  cam kết bảng giá (`pricing.tsx:633–648`) ghi luật khóa. Chưa sửa chữ nào; chưa gửi thư báo khách nào.
- Dương (mua 26/10) và Hiển (mua 06/10, hết gói 06/11) mua TRƯỚC ngày có luật phí vượt (11/11) — phiếu của họ là tính
  cho đơn đã phát sinh dưới luật cũ. HQ `/admin/plans` có nút Miễn cho từng phiếu (bắt buộc lý do).
- Khoản 0 ₫ (gói tặng) cũng bị coi là kỳ đã trả → nếu vượt sẽ ra phiếu. Chưa có ai dính.

**Kiểm:** tsc backend sạch; vitest 9 tệp / 99 ca (`plan-overage` có ca mới "mua 13/11": trần 10 → 6, 9 đơn sau lúc mua,
7 đơn lúc dùng thử không tính, chốt 02/12 ra phiếu 990 ₫).

**Sau deploy (21/11 14:17):** `/health` web = `ceba88f2`; bảng giá `/settings/plan` (tài khoản quản trị) hết chữ
"(từ 12/2026)" ở cả 5 gói. CHƯA thấy tận mắt màn của khách bị khóa (không có đăng nhập của khách; dòng
`subscriptions` chỉ tính lại khi họ mở app). CHƯA kiểm worker đã lên bản mới. Mô tả gói Starter (dữ liệu HQ) còn câu
"vượt trần cần nâng gói cao hơn" — chưa sửa.

## 11. Đếm theo CHU KỲ THÁNG CỦA GÓI, hạn trả 1 ngày (anh chốt 29/11/2026 — ĐÃ PUSH `53601b5e`, landing `ed99abf`)

**Mở đầu:** khách Business (10.000 đơn) mua 20/11, kỳ 20/11 → 20/12, thấy thanh "3.072 / 3.528 đơn (87 %)" và hỏi vì
sao mua 10.000 mà chỉ có 3.528. Không phải lỗi mã — luật mục 4 chia trần theo phần THÁNG DƯƠNG LỊCH được phủ. Em tính
thêm: tháng 11 được 3.528 + tháng 12 ≈ 6.264 (19,4 / 31 ngày) = ≈ 9.792 đơn cho một tháng tiền, hụt ≈ 200 đơn chỉ vì
tháng 12 có 31 ngày (số tính từ ảnh, CHƯA kiểm prod).

**Lời anh 29/11:** "Khách mua từ ngày nào thì tính từ ngày đó chứ? Mà sao phải 5 ngày nhỉ." … "Khách mua gói 20/10 tới
20/11 cho gói 10K đơn. Vậy cứ đếm số đơn từ [ngày mua] là 0 đơn. Nếu tới 20/11 khách không dùng hết gói 10K thì kệ
khách. Nếu tới 15/11 mà khách đã dùng hết rồi thì kệ để khách dùng hết chu kỳ, sau đó tới hạn 21/11 (sau ngày hết hạn
1 ngày) khóa tính năng và thông báo khách trả tiền vượt rồi mới dùng tiếp (áp dụng cho khách mua 1 tháng hay nhiều
tháng thì cứ vượt đơn là phải trả ngay khi hết chu kỳ tháng)."

**Luật mới (thay mục 4 "mua / đổi gói giữa tháng" + mọi chỗ ghi "chốt mùng 2, hạn mùng 5, khóa mùng 6"):**

| Việc | Luật |
|---|---|
| Chu kỳ | Kỳ 1 tháng = một chu kỳ [ngày mua, ngày hết kỳ). Kỳ 3 / 6 / 12 tháng chia thành các chu kỳ tháng tính từ ngày mua (20/11–20/12, 20/12–20/01…), chu kỳ cuối kết đúng ngày hết kỳ trên chứng từ. |
| Trần | Mỗi chu kỳ được TRỌN trần của gói, đếm lại từ 0. Dùng không hết thì thôi, không cộng dồn. |
| Trong chu kỳ | Vượt vẫn dùng đủ mọi tính năng (giữ "tính thẳng" 11/11). |
| Chốt | Khi chu kỳ kết thúc (worker mỗi giờ → trễ tối đa ~1 giờ). Đơn về sau lúc chốt không tính thêm. |
| Hạn trả | Hết chu kỳ + 24 giờ (`OVERAGE_GRACE_HOURS`). Quá hạn chưa trả → khóa tính năng nâng cao tới khi trả (`OVERAGE_UNPAID`, như cũ). |
| Đơn giá, cách trả, hóa đơn | Không đổi: giá tháng ÷ trần; trả = "mua thêm N đơn hàng"; hóa đơn lúc tiền về. |

**Chỗ em tự chọn (anh chưa phán — gạt được):**
- **Đổi gói giữa chu kỳ** (kỳ mới bắt đầu từ ngày thu tiền, đè lên kỳ cũ): chu kỳ đang chạy kết thúc tại lúc đổi. Gói
  mới trần CAO hơn → đoạn đã chạy tính theo trần + đơn giá gói mới (giữ câu đã nói với khách "nâng gói thì số đơn gói
  mới áp ngay"); hạ gói → đoạn đã chạy vẫn hưởng trần cũ. Gói mới đếm lại từ 0.
- **Phiếu ra trễ** (worker ngừng): hạn lùi tới lúc phiếu ra + 12 giờ (`OVERAGE_LATE_FLOOR_HOURS`) để không ai bị khóa
  cùng lúc nhận phiếu. Worker nhìn lùi 45 ngày (`OVERAGE_CLOSE_LOOKBACK_DAYS`), cũ hơn thì bỏ, không truy thu.
- **Chuyển tiếp:** chỉ chu kỳ BẮT ĐẦU từ 00:00 01/11/2026 mới có thể có phiếu. Chu kỳ bắt đầu trong tháng 10 mà kết
  thúc trong tháng 11 thì bỏ (có lợi cho khách). Hệ quả so với mục 10: KHÔNG còn lượt chốt 02/12 cho tháng 11 dương
  lịch; khách hết gói 06/11 (Nguyễn Văn Hiển, 53.790 ₫ theo luật cũ) sẽ KHÔNG có phiếu; khách còn lại ra phiếu vào ngày
  hết chu kỳ của riêng họ. Đã đo prod 29/11 21:05 — xem "Kiểm prod" bên dưới.
- **Hết hạn gói mà không gia hạn:** ân hạn 7 ngày rồi mới khóa + ngủ đông — GIỮ như cũ (em đã hỏi, anh chưa trả lời câu
  này). → 12/12/2026 anh chốt **2 ngày** cho kỳ kết thúc từ 01/01/2027, không trừ ngày ân hạn vào kỳ mới
  (`GOI-NGU-DONG-GIAN-HET-HAN.md` mục 9). Riêng phần vượt chưa trả thì khóa sau 1 ngày theo luật trên.
- Dùng thử / thuê bao không có kỳ trả tiền nào đang phủ: vẫn đếm theo tháng dương lịch + luật khóa mềm 120 % / 7 ngày.

**Mã (commit `53601b5e`):**
- `backend/src/services/plan-overage.ts` — viết lại câu SQL: `cycleRowsSql` (chứng từ → `LEAD` tìm kỳ đè → tách chu kỳ
  bằng `generate_series` → đếm đơn bằng LATERAL chỉ cho chu kỳ lọt lọc). `monthOverageFor` → `cycleOverageFor`;
  `closeMonthOverage(month)` → `closeCycleOverage(now)` (vẫn MỘT câu INSERT … SELECT, không vòng for). Bỏ
  `OVERAGE_DUE_DAY`, `vnPreviousMonthKey`.
- `backend/src/workers/plan-overage-close.ts` — bỏ mốc "06:00 mùng 2", mỗi giờ chốt chu kỳ vừa hết.
- `backend/src/services/plan-enforcement.ts` — thanh mức dùng = chu kỳ đang chạy (`orders.cycleStart / cycleEnd`); mốc
  chuông 80 / 100 % đặt lại theo chu kỳ (cột `quotaMonth` giữ khóa `c:<đầu chu kỳ>`); câu chữ chuông.
- `plan-overage-payment.ts`, `gateway-checkout.ts`, `routes/subscription.ts` (`overageGraceHours` thay `overageDueDay`),
  `routes/admin-plans.ts`.
- Migration `20261129100000_plan_overage_by_cycle`: `plan_overage_charges` thêm `cycleStart`, `cycleEnd`; khóa duy nhất
  (ownerId, month) → (ownerId, cycleStart); phiếu cũ (nếu có) điền hai đầu tháng dương lịch. Chỉ mục mới
  `package_payments(kind, periodEnd)`.
- Web: `lib/overage.ts`, `lib/api.ts`, `settings/plan/page.tsx`, `overage-panel.tsx`, `overage-charge-popup.tsx`,
  `plan-quota-guard.tsx`, `plan-pricing-matrix.tsx`, `order-volume-picker.tsx`, `admin/overage-charges-section.tsx`,
  `guide-tours.ts`. FE đọc được cả backend bản cũ (trường mới là tùy chọn).
- Landing (repo riêng, commit `ed99abf`): `sections/faq-cta.tsx` câu `cap` + ô "Vượt số đơn của gói?" ở `sections/pricing.tsx`.
- CHƯA sửa: Điều khoản + Quy chế (vẫn luật cũ — việc mở từ mục 10); mô tả gói Starter ở HQ.

**Kiểm prod 29/11 21:05 (sau deploy):**
- `/health` web = `8f8cc6bc` (bản sau, đã gồm `53601b5e`). Câu SELECT trên Supabase đọc được cột `cycleStart` → migration đã áp.
- Màn `/settings/plan` của một shop thật (Business 12 tháng, mua 17/09): "Đơn hàng chu kỳ này (17/11 → 17/12) 839/10.000 đơn (8%)" + câu chữ mới; bảng giá ô Enterprise câu mới. Landing `/bang-gia` đã có câu "chốt khi hết chu kỳ tháng của gói".
- `plan_overage_charges` = 0 dòng: ĐÚNG, vì chưa chu kỳ nào bắt đầu từ 01/11 mà đã kết thúc → rủi ro "ra phiếu ngay sau deploy" KHÔNG xảy ra với ai.
- 35 chu kỳ đang chạy của khách đã trả (SQL chỉ đọc, không lấy tên): chưa ai vượt trừ Growth 12 tháng chu kỳ 13/11 → 13/12 đang 1.250 / 1.000 (theo nhịp ≈ 2.270 → phiếu ≈ 250 nghìn ₫ ngày 13/12). Theo nhịp hiện tại sẽ vượt: Growth 22/11 → 22/12 (789 / 1.000 khi mới 24 % thời gian → ≈ 3.290, phiếu ≈ 455 nghìn ₫, đắt hơn nâng Pro) và Starter 13/11 → 13/12 (285 / 300 → ≈ 518, ≈ 72 nghìn ₫). Sát trần: Business 20/11 → 20/12 (khách trong ảnh, 3.207 → ≈ 10.000) và Business 3 tháng 09/11 → 09/12 (6.568 → ≈ 9.800). Số "theo nhịp" là em nhân đều theo thời gian, không phải dự báo chắc.
- ❌ CHƯA kiểm được worker chốt trên prod: chu kỳ đầu tiên thuộc diện kết thúc 11:10 ngày 02/12 (Business 12 tháng, 02/11 → 02/12) — sau 12:10 hôm đó bảng phải có ít nhất một dòng (NONE nếu không vượt). Chưa có = worker chưa lên bản mới / lỗi.
- **02/12 13:12 (lịch tự động, chỉ đọc): VẪN CHƯA kiểm được** — Chrome không kết nối, trình duyệt trong app chưa đăng nhập Supabase. `/health` web = `2143c4b2` (đã gồm `53601b5e`); bản worker chưa xác nhận. Câu SQL để anh tự chạy (một dòng, không lấy tên khách):
  `select status::text, "planName", to_char("cycleStart"+interval '7 hours','DD/MM HH24:MI') s, to_char("cycleEnd"+interval '7 hours','DD/MM HH24:MI') e, "orderCap" cap, "ordersCounted" dem, "overOrders" vuot, amount, to_char("dueAt"+interval '7 hours','DD/MM HH24:MI') han, to_char("createdAt"+interval '7 hours','DD/MM HH24:MI') tao from plan_overage_charges order by "createdAt" desc limit 50`
  Mong đợi: có dòng chu kỳ 02/11 → 02/12 11:10, cap 10000, tạo 11:10–12:20; nếu OPEN thì han = e + 24 giờ, amount = vuot × 69,9. 0 dòng → xem log `hubsell-worker-sg` từ khóa `plan-overage`.
- **✅ 02/12 21:47 (Supabase SQL Editor qua Chrome, chỉ đọc) — worker chốt ĐÚNG:** câu SQL trên trả 2 dòng, cả hai `NONE`, amount 0:

  | Gói | Chu kỳ | Đếm / trần | Vượt | Hạn | Phiếu tạo |
  |---|---|---|---|---|---|
  | Business | 02/11 11:10 → 02/12 11:10 | 9.069 / 10.000 | 0 | 03/12 11:10 | 02/12 11:57 |
  | Pro | 02/11 16:12 → 02/12 16:12 | 2.815 / 3.000 | 0 | 03/12 16:12 | 02/12 16:14 |

  Khớp mong đợi (dòng Business tạo trong khoảng 11:10–12:20; trễ 47 phút và 2 phút, đúng nhịp worker mỗi giờ). CHƯA có phiếu `OPEN` nào → đường thu tiền, chuông báo và khóa `OVERAGE_UNPAID` sau 24 giờ chưa có ca thật trên prod; ca đầu dự kiến ~13/12 (Growth 13/11 → 13/12 đang vượt trần).
- **13/12 ~20:00 — HAI PHIẾU `OPEN` THẬT ĐẦU TIÊN (SQL chỉ đọc qua Chrome):**

  | Gói khách đang trả | Chu kỳ | Đếm / trần | Vượt | Tiền | Hạn | Phiếu tạo |
  |---|---|---|---|---|---|---|
  | Growth **12 tháng** (2.189.000 ₫, 13/11/26 → 13/11/27) | 13/11 10:56 → 13/12 10:56 | 3.684 / 1.000 | 2.684 | 534.116 | 14/12 10:56 | 13/12 11:17 |
  | Starter 1 tháng (99.000 ₫, hết kỳ 13/12, chưa gia hạn) | 13/11 12:38 → 13/12 12:38 | 586 / 300 | 286 | 94.380 | 14/12 12:38 | 13/12 13:17 |

  Cả hai khách đã đọc hết chuông 80 % / vượt từ giữa tháng 11; chuông mốc 110 "Nâng lên Pro rẻ hơn" (05/12) và chuông phiếu đều CHƯA đọc. Chuông lặp 9–17 bản cùng phút chỉ có TRƯỚC 07/12 (đã sửa bằng giành quyền `casSubscription`).
  **Anh chốt 13/12: "Cứ để họ nhắn hỏi đã"** — không gọi chủ động, không tự miễn; quá hạn thì máy khóa tính năng nâng cao như luật.
  Hai chỗ hở em ghi lại (CHƯA sửa, chưa đề xuất code):
  1. **Khách gói năm không có đường nâng gói hợp lý:** `recordPackagePaymentTx` đổi gói = kỳ mới từ ngày thu tiền, KHÔNG trừ phần còn lại (comment: "kế toán tự quyết ở ô amount"). Khách Growth năm tự nâng Pro trên app mất ≈ 11 tháng Growth (≈ 2,0 triệu) → chuông mốc 110 nói "rẻ hơn" là SAI với khách gói năm. Nếu khách hỏi: Miễn phiếu + ghi nhận Pro 12 tháng, số tiền nhập tay = 3.990.000 − phần Growth còn lại (≈ 2.003.000 tính tới 14/12) ≈ 1.987.000, cộng ≈ 241.000 nếu tính lại chu kỳ vừa rồi theo Pro (chênh tháng ≈ 150.000 + 684 × 133); ngày thu = ngày tiền về thật, ⛔ không lùi về 13/11 (lệch doanh thu / hóa đơn, chưa thử va phiếu đã chốt).
  2. **Hết kỳ không gia hạn → đếm lại theo tháng dương lịch, đè lên chu kỳ vừa chốt phiếu:** khách Starter nhận chuông "Đã dùng 98% trần đơn tháng 12/2026" lúc 19:01, 6 giờ sau phiếu — đơn 01–13/12 bị đếm lần hai cho luật khóa mềm 120 % / 7 ngày.

- **15/12 ~09:50 — khách Starter hỏi "mới dùng ngày đầu sao đã 241 / 300 đơn" (SQL chỉ đọc qua Chrome): MÁY ĐẾM ĐÚNG, CHỮ TRÊN APP SAI.** Chu kỳ 15/11 20:56 → 15/12 20:56 đếm đúng 241; khách gia hạn sớm 09/12 nên kỳ mới nối từ 15/12 20:56, hóa đơn chỉ in ngày "15/12/2026 - 15/01/2027" nên khách tưởng từ sáng 15/12 đã là kỳ mới.
  Hai chữ sai ở `hubsell-mobile/src/plan/plan-ui.ts` (web đã đúng từ 29/11, app chưa đổi theo): (a) "tháng này" trong khi đếm theo chu kỳ gói; (b) "Vượt hạn mức thì tính năng nâng cao tạm khóa sau 7 ngày" là luật của khách dùng thử, khách đã trả tiền không bị khóa trong chu kỳ. Khóa "đã tắt dải" cũng theo tháng dương lịch. 
  ✅ ĐÃ SỬA + OTA bốn runtime cùng ngày (`9cb174e9`, `165f85a1`). **Luật câu chữ (anh 15/12): mọi câu nhắc số đơn phải nêu mốc của kỳ đang đếm**, kể cả khách dùng thử (01/12–31/12). Chỉ hứa "đếm lại từ 0" khi đã có kỳ kế tiếp. App vẫn không nhắc giá / phí vượt (luật store). Web: cùng luật, một nguồn chữ `quotaPeriodText` (`frontend/src/lib/overage.ts`) cho dải nhắc, hộp Nâng gói, trang Gói dịch vụ; khách gia hạn sớm thấy "Kỳ kế tiếp (đã gia hạn)". LIVE `09d1f18c` 15/12 (push 11:23, web lên 11:25).

- **18/12 — khách Pro 3 tháng kêu "mua 26/11 → 26/12 mà đã báo vượt 3.000 đơn" (SQL chỉ đọc qua Chrome): MÁY ĐẾM ĐÚNG, không phải lỗi.** Kỳ Pro QUARTERLY 26/11 13:10 → 26/02/27 (1.129.000 ₫, chụp trần 3.000, đơn giá vượt 133 ₫); chu kỳ đang chạy 26/11 13:10 → 26/12 13:10. Khách nối HAI gian thật (Shopee + TikTok) cùng một chủ: 1.691 + 1.326 = **3.017 đơn**, trong đó ≈ 695 đơn hủy (≈ 23 %) — luật đếm mọi đơn phát sinh trên sàn của mọi gian, kể cả hủy (mục 7 + `ENTERPRISE-TU-PHUC-VU-PHAN-VUOT.md`). Theo ngày đều 100–200 đơn, không ngày dồn bất thường; `createdAt` = giờ đặt trên sàn (Shopee / TikTok `create_time`), không phải giờ kéo về. Gian thứ ba (Shopee nối 22:04 13/11) 0 đơn.
  Theo nhịp ≈ 125 đơn/ngày (nhân đều, không phải dự báo chắc) hết chu kỳ ≈ 4.000 đơn → phiếu ≈ 1.000 × 133 ≈ 133 nghìn ₫, hạn 27/12 13:10. Vẫn rẻ hơn Business; nhưng khách gói 3 tháng tự nâng trên app sẽ mất phần Pro còn lại (chỗ hở 1 ở dòng 13/12) → nếu khách muốn nâng thì HQ ghi tay trừ phần còn lại.

**Quy mô:** câu chốt mỗi giờ chỉ đọc chứng từ có kỳ kết thúc trong 45 ngày gần nhất (chỉ mục mới) và chỉ đếm đơn cho
chu kỳ vừa hết mà chưa có phiếu (≈ số khách ÷ 720 mỗi giờ). Tạm tính cho khách: một chủ shop, cache 60 giây như cũ.

## 12. Enterprise vượt 70 ₫, sàn gói thường theo lên 70 (anh chốt 18/12/2026 — ✅ LIVE 18/12 11:22, app `116e9136`, landing `5ec9bc9`)

**Lỗ hổng anh chỉ ra:** Enterprise mua 65 ₫/đơn (1.300.000 ÷ 20.000) và vượt cũng 65 ₫ → shop 40.000 đơn cứ mua
mức 20.000 rồi để vượt, trả y như mua 40.000. Anh: "nâng lên 70đ cho đơn vượt riêng với gói này".

**Em phản biện, anh chốt "Scale theo lên 70":** chỉ nâng Enterprise thì lỗ chuyển sang Scale (sàn vượt 65):

| Shop 40.000 đơn, kỳ 1 tháng | Vượt 65 (cũ) | Enterprise 70, Scale giữ 65 | Enterprise 70 + sàn 70 (CHỐT) |
|---|---|---|---|
| Mua Enterprise đúng 40.000 | 2.600.000 | 2.600.000 | 2.600.000 |
| Enterprise 20.000 + vượt 20.000 | 2.600.000 | 2.700.000 | 2.700.000 |
| Scale 20.000 + vượt 20.000 | 2.499.000 | **2.499.000 — rẻ nhất** | 2.599.000 (ngang) |

**Cách làm — giá vẫn là DATA, mã không có số 70:**
- `service_plans.pricePerOrder` của ENTERPRISE vốn là đơn giá VƯỢT (giá mua lấy từ 4 ô giá kỳ ÷ số đơn tối thiểu),
  và `overageFloorPrice()` lấy chính số này làm sàn vượt gói thường → đổi ô này 65 → 70 ở HQ là đủ:
  Enterprise 70, Scale 59,95 → 70, Business 69,9 → 70; Starter 330 / Growth 199 / Pro 133 không đổi.
  Mốc báo Business → Scale: đơn 17.153 → 17.142.
- **Kỳ đã bán giữ giá lúc bán:** chứng từ từ 11/11 chụp `overageUnitPrice`. Đo prod 18/12 (Shell worker, chỉ đọc):
  kỳ đang chạy — Enterprise 2 (đã chụp 65 → giữ 65 tới hết kỳ, gia hạn mới ra 70), Business 6 đã chụp 69,9 +
  **4 chưa chụp** (mua trước 11/11, hết hạn muộn nhất 02/11/2027), không có kỳ Scale nào. 4 kỳ chưa chụp sẽ tự nhảy
  69,9 → 70 → migration `20261218120000_overage_snapshot_legacy_payments` chụp bù (giá tháng ÷ trần, sàn 65 ghi cứng
  nên chạy trước / sau lúc đổi HQ đều ra 69,9). Đã thử trên DB dev trong giao dịch rồi hoàn lại: đúng số, bỏ qua kỳ
  Enterprise không ghi số đơn.
- Chữ: HQ ô "Giá công bố" → **"Đơn giá vượt ₫/đơn (gói tính theo đơn)"** + thẻ gói "Vượt 70đ/đơn"; khách thấy
  "Vượt số đơn của gói: tính 70 ₫…" ở dải Enterprise, Business / Scale "vượt 70 ₫/đơn" (đọc /me, tự đổi).
  Landing `pricing.tsx`: Business 69,9 → 70, Scale 65 → 70, Enterprise thêm "vượt 70 ₫/đơn" (giá mua 65 ₫/đơn giữ).
- Kiểm: vitest plan-overage + per-order-plan + overage-checkout 41/41 (thêm ca 18/12: 6 giá + bảng 40.000 đơn);
  tsc backend / frontend / landing sạch; soi local 1440: bảng giá khách + HQ thẻ gói + hộp Sửa gói.
- App mobile: không hiện đơn giá vượt (iOS không bán Enterprise) → không OTA.

**Thứ tự bật trên prod:** push (Render tự áp migration chụp bù) → HQ prod Sửa gói Enterprise ô Đơn giá vượt 65 → 70
→ kiểm /settings/plan prod → push landing. ✅ LIVE 18/12: app `116e9136` (Render 11:22, migration chụp bù chạy 11:22 — 10 kỳ Business còn hạn đều 69,9), HQ prod ô Đơn giá vượt Enterprise 65 → 70 (em lưu qua Chrome anh, chỉ đổi ô đó), /settings/plan prod: 330 · 199 · 133 · Business 70 · Scale 70 · Enterprise 70; landing `5ec9bc9` lên hubsell.vn/bang-gia. Điều khoản / Quy chế không ghi số đơn giá (chỉ trỏ bảng giá) — không sửa.

## 8. Anh chốt giúp 4 câu

1. ~~Có trần "không đắt hơn gói vừa" / nấc vượt tối đa không?~~ ✅ Anh chốt 11/11 tối: **KHÔNG — tính thẳng**;
   nâng gói trong tháng thì trần mới áp cả tháng.
2. ~~Scale vượt 59,95 đ hay nâng sàn 65 đ?~~ ✅ Anh 11/11: "Làm theo đề xuất" → sàn 65 đ.
3. ~~Khách đang trả tiền: áp từ tháng 12 cho tất cả, hay chỉ từ kỳ họ gia hạn?~~ ✅ "Làm theo đề xuất" → tháng 12 cho tất cả.
4. ~~Dùng thử vượt: giữ khóa mềm như cũ?~~ ✅ "Làm theo đề xuất" → giữ.
5. ✅ Đơn bán tại quầy (gian OFFLINE): anh "Không tính". ✅ Popup khi có phiếu: anh "Thêm popup".
