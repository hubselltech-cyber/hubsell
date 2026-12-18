# Đối soát phí vận chuyển — khảo sát cột "Nguyên nhân" + vì sao không thấy đơn Shopee (31/10/2026)

> Anh Trung 31/10: trang `/warehouse/shipping-alerts` thiếu cột **Nguyên nhân** (ví dụ: Khách hoàn hàng, Chênh lệch phí vận chuyển); không thấy đơn Shopee nào; khách hỏi "đây là cái gì" nhiều → khảo sát để thêm cột, kèm icon copy sau mỗi mã.
> Số trong tài liệu này đọc **thật trên prod** (Supabase SQL chỉ đọc, 31/10/2026, cửa sổ 30 ngày theo `Order.createdAt`). Chỗ nào chưa kiểm được ghi rõ.

## 1. Trang hiện làm gì (mã)

| Lớp | Tệp | Việc |
|---|---|---|
| Trang | `frontend/src/app/warehouse/shipping-alerts/page.tsx` | bảng 8 cột: Mã đơn · Sàn · Ngày quyết toán · Phí dự kiến · Phí thực tế · Chênh lệch · Trạng thái · Thao tác |
| API | `backend/src/routes/finance.ts` → `GET /api/finance/shipping-discrepancies` | `where shippingFeeDiff > 0`, trả `shippingFeeQuoted / shippingFeeActual / discrepancy (âm) / status` — **không có lý do** |
| Excel | `frontend/src/lib/excel.ts` `exportShippingDisputesToExcel` | 6 cột, chỉ đơn `CHO_KHIEU_NAI` |

`shippingFeeDiff` mỗi sàn ghi một kiểu — đây là gốc của việc khách không hiểu:

| Sàn | `shippingFeeQuoted` ("Phí dự kiến") | `shippingFeeActual` | `shippingFeeDiff` | Nguồn |
|---|---|---|---|---|
| Shopee | `estimated_shipping_fee` (cước sàn báo lúc đặt) | `actual_shipping_fee` | `max(cước thật − (khách trả + sàn trợ + 3PL giảm), 0)` | `integrations/shopee/settlements.ts` `mapShopeeEscrowFields` |
| TikTok | **`customer_paid_shipping_fee` (KHÁCH TRẢ, không phải "dự kiến")** | cước thật + ship hoàn + phụ phí | `shipping_cost_amount` ròng (= "Phí vận chuyển của nhà bán hàng" trên bản kê) + điều chỉnh ship | `integrations/tiktok/settlements.ts` `mapTiktokBreakdownToSettlement` |
| Lazada | tổng dòng ship DƯƠNG (khách trả / sàn bù) | tổng dòng ship ÂM | `max(âm − dương, 0)` | `integrations/lazada/service.ts` ~1512 |

Hệ quả nhìn thấy ngay trong ảnh anh gửi: đơn TikTok in **Phí dự kiến 0đ** — vì khách được miễn ship, không phải vì sàn "báo 0 rồi trừ 35.500". Nhãn cột sai nghĩa với TikTok.

Ngoài ra `writeTiktokSettlement` (`integrations/tiktok/service.ts` ~1100) tự đánh mọi đơn TikTok lệch sang **DA_DOI_SOAT** ngay khi có bản kê thật, với ghi chú "phí ship shop chịu trên TikTok là CHÍNH SÁCH, không phải sàn trừ nhầm". Tức là trang tự biết TikTok không khiếu nại được, nhưng không nói điều đó cho khách — khách thấy "Đã đối soát" + nút "→ Chờ khiếu nại" rồi hỏi.

## 2. Số thật prod 30 ngày (31/10/2026)

### 2a. Theo sàn

| Sàn | Đơn đã quyết toán | Đơn lệch (`diff > 0`) | Tỉ lệ | Tổng lệch | Trong đó đơn hủy | Đơn có trục hoàn | Còn CHO_KHIEU_NAI |
|---|---|---|---|---|---|---|---|
| TikTok | 145.106 | **5.049** | 3,5 % | **156,4 tr** | 1.872 | 820 | 119 |
| Shopee | 29.420 | 158 | 0,5 % | 0,95 tr | 0 | 2 | 155 |
| Lazada | 528 | 77 | 14,6 % | 0,42 tr | 0 | 2 | 77 |

→ 99 % tiền lệch toàn hệ thống là TikTok. Shopee **có** đơn lệch nhưng hiếm và nhỏ (trung bình 6.000đ/đơn).

### 2b. Vì sao tài khoản trong ảnh không thấy Shopee

Tài khoản trong ảnh là chủ gian `and.not.or`. Gian của tài khoản đó 30 ngày:

| Gian | Đơn 30 ngày | Đơn lệch |
|---|---|---|
| Shopee / ANO Official Store | 1.233 | **0** |
| Shopee / DarkMan Store | 271 | **0** |
| TikTok / and.not.or | 846 | 25 |
| TikTok / ANO Official | 21 | 0 |
| TikTok / DARKMAN STORE | 25 | 1 |

Kết luận: **không phải lỗi nối Shopee** — 1.504 đơn Shopee của tài khoản đó đều được khách + sàn phủ đủ cước (`shipBorne = 0`). Lý do nghiệp vụ: Shopee thu tiền ship của shop qua **phí dịch vụ Freeship Xtra** (cột `serviceFee`, hiện ở Kiểm toán phí), không trừ thẳng cước; TikTok thì trừ thẳng cước vào từng đơn ở các ca hủy / hoàn / miễn ship. Hai sàn hai triết lý, trang đang gộp làm một.

> Chưa kiểm: 158 đơn Shopee lệch có phải sàn trừ sai thật không. Mẫu 5 đơn đều DELIVERED, không hoàn, `estimated 31.500 → actual 37.500`, `shopee_shipping_rebate = 0` — đúng dạng "cân nặng/kích thước thực tế khác khai báo" mà shop khiếu nại được trên Seller Center.

### 2c. Phân loại nguyên nhân TikTok (5.049 đơn lệch, đọc `tiktok_order_settlements`)

Phân loại **loại trừ dần theo thứ tự** (một đơn một nhãn):

| # | Điều kiện (cột sao kê chi tiết) | Đơn | Tiền | Còn CHO_KHIEU_NAI |
|---|---|---|---|---|
| 0 | chưa có sao kê (`tiktok_order_settlements` null) | 67 | 0,36 tr | 67 |
| 1 | `shippingStatus = CANCELLED` và không có trục hoàn | **1.838** | **60,5 tr** | 3 |
| 2 | `returnStatus ≠ NONE` hoặc `shipReturn < 0` | 835 | 28,4 tr | 3 |
| 3 | `shipOther < 0` (bảo hiểm, ký nhận, vùng xa, cồng kềnh…) | 417 | 16,5 tr | 11 |
| 4 | `shipSellerDiscount < 0` (voucher freeship của shop) | 456 | 4,6 tr | 17 |
| 5 | khách trả 0 **và** sàn trợ 0 (`shipCustomerPaid = shipPlatformDiscount = shipSubsidy = 0`) | **1.189** | **42,3 tr** | 18 |
| 6 | sàn có trợ (`shipPlatformDiscount > 0` hoặc `shipSubsidy > 0`) nhưng không đủ | 233 | 3,5 tr | 0 |
| 7 | khác | 14 | 0,22 tr | 0 |

Mẫu đơn thật từng nhóm (số có dấu như sao kê):

- Nhóm 1 — `586570309098309429` CANCELLED, hoàn khách 61.500, `shipActual −30.200`, khách trả 0, sàn trợ 0 → shop chịu 30.200. Nhóm này là **giao không thành công / hủy khi đang giao**: sàn thu hồi trợ giá ship và tính cước chiều đi cho shop. Một số đơn có `shipReimbursement` dương (vd `586734006843442670`: +14.800) — sàn bù một phần.
- Nhóm 2 — `586684327050839210` DELIVERED → AWAITING, `shipActual −30.200` + `shipReturn −15.100` = 45.300.
- Nhóm 4 — `586443174431851769`: `shipActual −27.000`, sàn trợ +20.000, **shop voucher −7.000** → lệch 7.000.
- Nhóm 5 — `586760074401318566`, `586430535584417395`: DELIVERED, `shipActual −40.000`, khách 0, sàn 0, shop voucher 0 → shop chịu trọn 40.000. ⚠ **Chưa rõ chính sách**: đây là mẫu vận chuyển "người bán trả phí" shop tự cài, hay chương trình sàn? Cần anh mở 1 trong 2 đơn này trên Seller Center → Chi tiết thanh toán để đặt tên nhóm cho đúng. `feeSfp = 0` ở cả 5.049 đơn nên không phải Freeship Xtra kiểu phí dịch vụ.
- Nhóm 6 — `586393620169328061`: cước thật 272.170 (hàng cồng kềnh), khách 13.800 + sàn 255.000, shop chịu 3.370.

### 2d. Shopee / Lazada có gì để phân loại

- Shopee: Order chỉ còn `shippingFeeQuoted / Actual / Diff / shipSubsidyPlatform` — **không lưu** `buyer_paid_shipping_fee`, `reverse_shipping_fee`, `shipping_fee_discount_from_3pl` (có trong `order_income`, xem `shopee/client.ts` ~1567). Nên hôm nay chỉ tách được 2 nhãn: có trục hoàn → "Khách trả hàng", còn lại → "Cước thực tế cao hơn cước báo".
- Lazada: `lazada_order_settlements` có `shipFeeReturn`, `feeShipSeller`, `shipFeeAdjustment`, `shipDiscountSeller` → tách được như TikTok.

## 3. Phản biện trước khi thêm cột

1. **Tên trang hứa sai với 97 % số tiền.** Câu dẫn "sàn trừ phí vận chuyển cao hơn mức đã báo — xuất danh sách để khiếu nại đòi lại tiền" chỉ đúng với Shopee/Lazada (1,4 tr / 157,8 tr). Phần TikTok là **chi phí ship shop chịu theo chính sách**, mã đã tự đánh DA_DOI_SOAT. Thêm cột Nguyên nhân mà giữ nguyên câu dẫn thì khách vẫn hỏi "sao không đòi được".
2. **Cột "Phí dự kiến" sai nghĩa với TikTok** (= khách trả). Nên đổi 3 cột tiền thành **Khách trả · Cước thực tế · Shop chịu** — đúng cho cả 3 sàn (Shopee `estimated` thì để tooltip "cước sàn báo lúc đặt").
3. "Mã vận đơn" anh nhắc: trang này in **mã đơn hàng**, không có cột mã vận đơn. Em hiểu là copy mã đơn; nếu anh muốn thêm cột Mã vận đơn (`trackingCode` có sẵn trên Order) thì thêm được luôn, cũng có nút copy.

## 4. Đề xuất

### 4a. Bộ nhãn khách đọc (chốt chữ trước khi code)

| Mã | Nhãn (chip) | Tooltip một câu | Khiếu nại được? |
|---|---|---|---|
| `CANCELLED_AFTER_SHIP` | Đơn hủy sau khi gửi | Khách hủy / giao không thành công sau khi kiện rời kho → sàn thu cước chiều đi, có thể cả chiều về. | Không (chính sách); nếu lỗi do đơn vị vận chuyển, khiếu nại ở mục Giao hàng của sàn |
| `CUSTOMER_RETURN` | Khách trả hàng | Phí ship chiều hoàn của đơn Trả hàng/Hoàn tiền. | Không |
| `LOGISTICS_SURCHARGE` | Phụ phí vận chuyển | Bảo hiểm, ký nhận, vùng xa, cồng kềnh… sàn tính thêm. | Có nếu không đăng ký dịch vụ đó |
| `SHOP_FREESHIP` | Shop tự trợ giá ship | Voucher freeship do shop phát. | Không |
| `SHOP_BEARS_SHIPPING` | Shop chịu cước | Khách được miễn ship, sàn không trợ giá đơn này. *(tên tạm — chờ anh xem Seller Center)* | Không |
| `OVER_PLATFORM_SUBSIDY` | Cước vượt mức sàn trợ | Sàn trợ ship có trần, phần dư shop chịu. | Không |
| `FEE_MISMATCH` | Cước thực tế cao hơn cước báo | Cân nặng / kích thước thực tế khác khai báo. **Đây là ca đòi lại được.** | **Có** — xuất file khiếu nại |
| `AWAITING_STATEMENT` | Chờ sao kê | Sàn chưa trả bản kê, số đang là ước tính. | — |

### 4b. Cách làm (1 lát, không migration)

- Backend `routes/finance.ts`: hàm thuần `classifyShippingDiff(order, tiktokSettlement?, lazadaSettlement?) → { reason, claimable }`, chạy lúc đọc (include thêm `tiktokSettlement` / `lazadaSettlement` vào `AUDIT_ITEMS_INCLUDE` — cùng một truy vấn, không gọi sàn). Trả thêm `reason`, `claimable`, `trackingCode`, và đổi tên trường theo nghĩa: `customerPaid`/`actualFee`/`shopBears` (giữ tên cũ 1 bản cho mobile nếu mobile có dùng — kiểm `hubsell-mobile` trước). Vitest cho hàm phân loại bằng 8 bộ số mục 2c.
- Thứ tự ưu tiên = thứ tự bảng 2c (hủy → hoàn → phụ phí → voucher shop → shop chịu → vượt trợ giá → lệch cước).
- Lọc `?reason=` + đếm theo nhãn trong `summary` để thẻ "Tổng số tiền cần đòi lại" chỉ cộng `claimable` (hôm nay thẻ cộng cả 156 tr TikTok không đòi được — số đỏ to gây hiểu nhầm nhất trang).
- Frontend: cột **Nguyên nhân** (chip + tooltip) sau cột Sàn; bộ lọc Nguyên nhân; đổi nhãn 3 cột tiền; `CopyIconButton` (có sẵn `components/ui/copy-icon-button.tsx`) cạnh mã đơn (và mã vận đơn nếu thêm cột); câu dẫn trang đổi: "Các đơn shop phải chịu phí vận chuyển. Dòng **Cước thực tế cao hơn cước báo** là ca khiếu nại đòi lại được — xuất file gửi sàn."; Excel thêm cột Nguyên nhân + Mã vận đơn.
- Shopee lát sau (tùy anh): lưu thêm `buyer_paid_shipping_fee` / `reverse_shipping_fee` từ escrow để tách "Khách trả hàng" đúng như TikTok. Không bắt buộc cho lát 1.

### 4d. Ràng buộc anh chốt 31/10 tối: "mục đích chính vẫn là ĐỐI SOÁT phí ship"

Không biến trang thành bảng "chi phí ship shop chịu". Điều chỉnh đề xuất 4b theo đó:

- **Giữ tên trang, giữ nút Xuất file khiếu nại, giữ vòng đời khiếu nại.** Cột Nguyên nhân chỉ để trả lời "dòng này vì sao lệch, có đòi được không" — không đổi trục trang.
- **Mặc định lọc "Cần đối soát"**: ca khiếu nại được (`FEE_MISMATCH`, `LOGISTICS_SURCHARGE`) + `AWAITING_STATEMENT`. Các ca chính sách TikTok (hủy sau gửi, khách hoàn, voucher shop, shop chịu cước, vượt trợ giá) vẫn xem được qua bộ lọc Nguyên nhân = "Theo chính sách sàn", chip in rõ "không khiếu nại" để khách khỏi hỏi — nhưng không chiếm màn hình mặc định.
- **Thẻ 2 "Tổng số tiền cần đòi lại" = chỉ ca khiếu nại được**; dòng phụ "Shop chịu theo chính sách sàn: X đ (xem lọc)". Thẻ 1 giữ tổng đơn lệch.
- **3 cột tiền giữ đúng tinh thần đối soát "đã báo ↔ thực tế → lệch"**, nhưng cột 1 phải nhất quán 3 sàn: hiện với TikTok `quoted = khách trả` nên dòng in `0 · 27.000 · −7.000` không cộng trừ ra nhau. Đề xuất cột 1 = **"Được phủ (khách trả + sàn trợ)"** = `actual − diff` (đúng cho cả 3 sàn, tooltip Shopee thêm "cước sàn báo lúc đặt: 31.500"); cột 2 "Cước thực tế"; cột 3 "Shop chịu / lệch" — khi đó mọi dòng đều `cột1 − cột2 = cột3`.

### 4c. Chờ anh chốt

1. Bộ nhãn 8 dòng ở 4a — chữ nào đổi?
2. Đổi "Phí dự kiến / Phí thực tế / Chênh lệch" → "Khách trả / Cước thực tế / Shop chịu"?
3. Thẻ "Tổng số tiền cần đòi lại" chỉ cộng ca khiếu nại được (Shopee/Lazada lệch cước), còn tổng ship shop chịu đưa sang thẻ riêng?
4. Anh mở đơn `586760074401318566` trên TikTok Seller Center → mục phí vận chuyển ghi gì, để đặt tên nhóm "Shop chịu cước" cho đúng.
5. Có thêm cột Mã vận đơn không, hay copy mã đơn là đủ?

## 6. ĐÃ LÀM 31/10/2026 tối (anh: "Làm luôn", giữ khung 4d)

| Lớp | Tệp | Việc |
|---|---|---|
| Phân loại | `backend/src/lib/shipping-diff-reason.ts` | `classifyShippingDiff()` thuần, 9 mã `ShippingDiffReason`, `isClaimableReason()` (FEE_MISMATCH · LOGISTICS_SURCHARGE · AWAITING_STATEMENT). Thứ tự luật = bảng 2c. Đã quyết toán mà thiếu dòng bản kê (dữ liệu cũ/seed) → xếp theo trạng thái đơn, không báo "chờ sao kê" |
| Test | `backend/src/lib/__tests__/shipping-diff-reason.test.ts` | 12 ca = 8 bộ số prod mục 2c + Shopee/Lazada/offline — 12/12 |
| API | `routes/finance.ts` `GET /shipping-discrepancies` | thêm `?reason=` (`CLAIMABLE` \| `POLICY` \| mã \| rỗng); 2 bước: đọc cột nhẹ mọi đơn khớp bộ lọc DB (`SHIP_REASON_SELECT` gồm 6 cột ship bản kê TikTok + 4 cột sao kê Lazada) → phân loại → lọc/phân trang trong bộ nhớ → đọc đủ cột + dòng hàng cho đúng trang. Trả thêm `reason`, `claimable`, `coveredFee = actual − diff`, `trackingCode`; `summary.totalDiscrepancy` chỉ cộng ca khiếu nại được, thêm `policyDiscrepancy`, `reasonCounts` (hai số này KHÔNG theo bộ lọc nguyên nhân) |
| Trang | `frontend/src/app/warehouse/shipping-alerts/page.tsx` | bộ lọc Nguyên nhân (mặc định **Cần đối soát**; Theo chính sách sàn; Tất cả; từng mã kèm số đơn); cột **Nguyên nhân** chip + tooltip (`HintText`), xanh teal = đòi được, xám = chính sách; 3 cột tiền **Được phủ · Cước thực tế · Shop chịu** (Shopee tooltip cước sàn báo lúc đặt); `CopyIconButton` cạnh mã đơn + dòng "VĐ <mã vận đơn>" có copy; thẻ 2 dòng phụ "Shop chịu theo chính sách sàn: X"; empty-state theo bộ lọc; ngày quyết toán 2 dòng cho gọn |
| Excel | `lib/excel.ts` | thêm Mã vận đơn · Nguyên nhân · Khiếu nại được; "Phí ship sàn báo" → "đã được phủ"; xuất theo bộ lọc nguyên nhân đang chọn |
| Nhãn | `frontend/src/lib/shipping-diff-reason.ts` | `SHIPPING_DIFF_REASON_META` (label + hint + claimable) — một nguồn cho chip, lọc, Excel |

Kiểm local (demo@hubsell.tech, backend-http 4010 + frontend-http 3010): 35 đơn lệch, Shopee → "Cước thực tế cao hơn cước báo", Lazada seed (không có sao kê chi tiết) → cùng nhãn, 10 đơn chưa quyết toán → "Chờ sao kê"; tổng cần đòi 333.500 = tổng cũ vì seed không có ca chính sách; dark OK; bảng 9 cột **vừa 1.622 px** (1.285/1.285), ở **1.280 px sidebar mở vẫn cuộn ngang trong thẻ** (1.152/943 — bản cũ 8 cột cũng đã 1.025/943, không mới). Chưa kiểm số thật trên gian TikTok (ca chính sách) — cần prod.

⏳ Còn lại: (1) tên nhóm "Shop chịu cước" chờ anh xem Seller Center; (2) thẻ "Truy thu phí ship" ở Kiểm toán phí (`/finance/fee-audit`, cùng `shippingFeeDiff`) vẫn cộng cả ca chính sách — 10/11/2026 đã sửa chữ gợi ý cho đúng nghĩa + thêm bảng theo sản phẩm (mục 7), con số thẻ GIỮ là tổng shop chịu thêm; (3) Shopee lưu thêm `reverse_shipping_fee`/`buyer_paid_shipping_fee` để tách "Khách trả hàng" (mục 2d).

## 7. Kiểm toán phí › Truy thu phí ship › THEO SẢN PHẨM + xuất Excel (10/11/2026)

> Khách bán sữa (TikTok, ~4.700 đơn/tháng) thấy thẻ "Truy thu phí ship" 29,6 tr nhưng trang chỉ liệt kê từng đơn — không biết sản phẩm nào gây ra, nhân viên phải chép tay. Em bóc bằng SQL (hubsell-marketing/so-lieu/KET-QUA-2026-11-10-TRUY-THU-SHIP.md) mới ra: phụ phí từ 12/10 dồn vào MỘT sản phẩm (thùng sữa nước, 20 % đơn dính so với 1 % ở sản phẩm khác), hơn nửa đơn trả hàng dồn vào hai mã sữa bột. Anh Trung: đưa bảng đó vào app ("khảo sát và code thật chuẩn"), rồi thêm "xuất file excel… chọn thời gian và xuất được ra file".

### 7.1 Khách thấy gì

- Tab **Truy thu phí ship** có nút chuyển **Theo đơn | Theo sản phẩm** (đường dẫn `?tab=ship&view=product`). Mặc định vẫn là Theo đơn. Trang Đối soát phí ship của kho KHÔNG có góc nhìn này (giữ ràng buộc 4d: trang kho là để đối soát / khiếu nại).
- Bảng theo sản phẩm, 6 cột: **Sản phẩm** (ảnh, tên cắt theo chuẩn, sàn + gian, mã sản phẩm trên sàn + nút chép) · **Shop chịu thêm** · **Đơn lệch** · **TB mỗi đơn** · **Tỷ lệ đơn lệch** (đơn lệch / tổng đơn của sản phẩm trong kỳ) · **Nguyên nhân chính** (viên nhãn; trỏ chuột hoặc bấm ra đủ các nguyên nhân kèm tiền + số đơn và lời giải thích). Sắp xếp tại tiêu đề 3 cột tiền / đơn; 20 / 50 / 100 sản phẩm mỗi trang.
- **Chip lọc nguyên nhân** xếp theo tiền, in tiền rút gọn (số đơn ở tooltip). Số trên chip không đổi theo chip đang chọn.
- Dòng tổng của bảng ("N sản phẩm · M đơn lệch · shop chịu thêm X") **bằng số trên thẻ** khi không lọc nguyên nhân.
- Nút **Xuất Excel** (cả hai góc nhìn): một tệp `hubsell_truy_thu_phi_ship_<từ>_<đến>_<giờ xuất>.xlsx` theo gian + khoảng ngày đang chọn, hai trang tính — "Theo don" (mọi đơn: mã đơn, vận đơn, sàn, gian, ngày đặt, ngày quyết toán, sản phẩm, nguyên nhân, khiếu nại được, được phủ, cước thực tế, shop chịu thêm, trạng thái khiếu nại) và "Theo san pham" (mỗi sản phẩm một dòng + mỗi nguyên nhân có phát sinh một cột tiền). Tệp là bản đầy đủ của kỳ, không theo bộ lọc trạng thái / chip nguyên nhân.
- Sửa chữ gợi ý của thẻ và của cột "Bị trừ thêm": trước ghi "Khiếu nại được", sai với phần lớn số tiền (ca chính sách sàn).

### 7.2 Luật tính (một chỗ: `backend/src/lib/shipping-diff-products.ts`, thuần, 13 test)

| Điểm | Quyết định | Vì sao |
|---|---|---|
| Đơn vị gom | sản phẩm trên sàn của một gian = (gian + `itemId`), `itemId` cắt từ `OrderItem.externalId` bằng `ledgerItemIdOf` | việc cần làm tiếp (xem cân nặng khai báo, lý do trả) nằm ở sản phẩm trên Seller Center; gom theo phân loại sẽ xé vụn shop thời trang 17 màu. Cùng id với cột `itemId` của sổ dòng hàng nên mẫu số tra thẳng chỉ mục |
| Dòng chưa có id sàn | gom theo (gian + mã SKU sàn, giữ nguyên chữ) | đơn cũ trước 18/10, Lazada |
| Đơn nhiều sản phẩm | chia tiền theo tỷ trọng giá trị dòng (số lượng × giá) bằng `allocateByWeight` của sổ cái | một luật phân bổ cho cả app; quà tặng 0 đ không gánh và không thành dòng |
| Số lẻ | mỗi phần là số đồng chẵn; phần lẻ dưới một đồng của chính đơn dồn về dòng giá trị lớn nhất; cộng bằng xu | tiền Việt không có số lẻ; Σ dòng = Σ đơn đúng từng xu |
| Đơn không có dòng hàng | một dòng "Đơn chưa rõ sản phẩm" cho mỗi gian | giữ Σ bảng = thẻ |
| Nguyên nhân | dùng nguyên `classifyShippingDiff` (mục 6), lọc bằng `shippingDiffReasonMatcher` chung với danh sách đơn | không có bản phân loại thứ hai |
| Tỷ lệ đơn lệch | mẫu số = đơn KHÔNG hủy của sản phẩm trong kỳ (đếm ở `order_line_ledger`) + đơn hủy có phát sinh cước; mẫu số < tử số (sổ chưa kịp có dòng) thì in "—" | đơn hủy trước khi gửi không tốn cước; không in tỷ lệ sai |

Hạn chế biết trước: (a) đơn có 2 sản phẩm mà phụ phí do món nặng gây ra thì món nhẹ vẫn gánh phần theo giá trị (Hubsell không lưu cân nặng khai báo); (b) nhãn "Phụ phí vận chuyển" vẫn nằm trong nhóm khiếu nại được — số của khách 10/11 cho thấy có thể là phí theo chính sách (mức cố định 27k / 39k / 65k từ 12/10), ⏳ chờ anh xem tên dòng phí trên Seller Center rồi mới đổi nhóm; (c) cột Tỷ lệ không sắp xếp được (mẫu số chỉ đếm cho sản phẩm của trang đang xem).; (d) đơn cũ chưa có id sản phẩm sàn (ngoài cửa sổ bù id 90 ngày, docs/MO-HINH-CAY-SAN-PHAM-SAN.md mục 7) gom theo mã SKU nên ở "Toàn bộ thời gian" một sản phẩm có thể hiện hai lần — prod 10/11 tài khoản công ty: 23/47 dòng, 3,09 / 7,88 tr. Không tự suy id từ mã (chốt 18/10); ⏳ anh quyết có gộp theo luật "mã ↔ đúng một sản phẩm" không.

### 7.3 Mã

| Lớp | Tệp | Việc |
|---|---|---|
| Phần thuần | `backend/src/lib/shipping-diff-products.ts` + `__tests__/shipping-diff-products.test.ts` | khóa gom, chia tiền, gom dần (`createShipDiffProductFold`), sắp xếp, tỷ lệ |
| Bộ lọc nguyên nhân | `backend/src/lib/shipping-diff-reason.ts` `shippingDiffReasonMatcher` | CLAIMABLE / POLICY / mã / tất cả — danh sách đơn và bảng sản phẩm dùng chung |
| Đọc DB | `backend/src/services/shipping-diff.ts` (mới) | `shipDiffWhere` (thẻ, danh sách đơn, bảng sản phẩm cùng một bộ lọc), `SHIP_REASON_SELECT` + `shipReasonOf` (dời từ `routes/finance.ts`), `loadShipDiffByProduct` |
| Test DB | `backend/src/services/__tests__/shipping-diff-db.test.ts` | Σ dòng sản phẩm = `aggregate(shippingFeeDiff)`; CLAIMABLE + POLICY = tất cả; gian lạ → rỗng |
| API | `routes/finance.ts` `GET /api/finance/shipping-discrepancies/by-product` — `reason`, `sort` (amount, orders, avg), `dir`, `page`, `pageSize` + bộ lọc gian / ngày chung | quyền `warehouse.shipping-alerts` hoặc `finance.fee-audit` (router.use sẵn có) |
| Trang | `frontend/src/app/finance/fee-audit/page.tsx` | nút chuyển góc nhìn, nút Xuất Excel, chữ gợi ý |
| Bảng | `frontend/src/components/finance/ship-diff-by-product.tsx` (mới), `ship-diff-reason-chip.tsx` (mới — trang kho dùng chung) | DataTable chung của trang; không lớp `dark:` |
| Dùng chung | `frontend/src/components/shared/sort-header.tsx` | dời từ `products/suppliers/` vì nay 2 nhóm cùng dùng |
| Excel | `frontend/src/lib/excel.ts` `exportShipDiffAudit` + `downloadSheets` (tệp nhiều trang tính) | gom mọi trang 100 dòng của hai API rồi dựng tệp ở trình duyệt, như các nút xuất khác |

Cách đọc (`loadShipDiffByProduct`): bước 1 MỘT câu đọc đầu đơn lệch của phạm vi (cột phân loại, không dòng hàng — cùng dạng câu với danh sách đơn, đi `Order_channelId_idx`); bước 2 dòng hàng theo lô 1.000 mã đơn (`OrderItem.orderId`), gom dần rồi bỏ → bộ nhớ theo số đơn lệch (cột nhẹ) + số sản phẩm; bước 3 chỉ với sản phẩm của trang đang xem: đếm mẫu số ở sổ dòng hàng + tra ảnh (`loadSkuImages`). Bản đầu em viết đọc theo khóa `id > con trỏ … LIMIT 1000` — đã bỏ: không có chỉ mục (gian, id) cho tập lệch nên mỗi lô quét lại toàn bộ đơn của gian, và `ORDER BY id LIMIT` trên bảng đơn nhiều chủ dễ khiến planner chọn quét khóa chính.

### 7.4 Đo

- **Prod, tài khoản khách trên (chỉ đọc, 10/11):** 14.071 đơn, 1.023 đơn lệch, 17 sản phẩm có tiền. Bước 1: quét chỉ mục gian 23 ms (13.050 dòng bị lọc bỏ), nối bản kê TikTok 0,39 s lúc bộ đệm nguội. Mẫu số 17 sản phẩm trên `order_line_ledger` (toàn bộ thời gian, mọi phân mảnh tháng): 1,28 s nguội → 85 ms nóng. Chọn khoảng ngày thì Postgres cắt phân mảnh, nhanh hơn.
- Chi phí bước 1 tỷ lệ với TỔNG số đơn của gian (không có chỉ mục cho `shippingFeeDiff > 0`) — đúng như thẻ và danh sách đơn đang chạy từ trước. Nếu sau này shop vài trăm nghìn đơn thấy chậm: thêm chỉ mục một phần `Order(channelId, createdAt) WHERE shippingFeeDiff > 0` (một migration, dùng chung cho cả ba nơi). CHƯA làm vì chưa đo thấy cần và migration trên bảng đơn có rủi ro riêng.
- Xuất Excel gọi lần lượt các trang 100 dòng; mỗi lần gọi máy chủ phân loại lại cả tập lệch (như nút "Xuất file khiếu nại sàn" sẵn có). Khách trên: 11 + 1 lượt gọi.
- **Prod sau khi push `41107ed9` (10/11, tài khoản chủ shop của công ty, chỉ xem, màn 1920):** thẻ 7.879.700 đ = dòng tổng bảng (47 sản phẩm, 235 đơn lệch); trang đầu 20/20 dòng có ảnh + tỷ lệ; không tràn ô, không cuộn ngang. Chưa bấm Xuất Excel trên prod, chưa soi bằng tài khoản khách bán sữa.
- **Local** (tài khoản thử tạo riêng cho lượt soi, đã xóa khỏi DB dev sau khi xong; seed ca rộng: 1.965 đơn, 475 đơn lệch 23.211.680 đ, 30 sản phẩm, đủ 9 nguyên nhân, tên 130 ký tự, tiền 8 chữ số, đơn 2 sản phẩm + quà 0 đ, đơn không dòng hàng, đơn Shopee không id sàn): thẻ = dòng tổng bảng = tổng cột Excel; lọc Tháng trước 306 đơn 14.377.466 đ khớp cả ba; tràn ô = 0 và không cuộn ngang ở 1280 / 1366 / 1440 / 1520 / 1700 / 1920; giao diện tối đã soi (chip lọc, viên nguyên nhân, ô mở); trang kho vẫn hiện viên nhãn đúng. Tệp Excel mới đọc nội dung trong trình duyệt (chặn lượt tải), chưa mở bằng Excel thật.

## 8. Đơn hoàn trộn với chênh lệch cước + "đã mua bồi hoàn vẫn mất" (khảo sát 13/11/2026, CHƯA sửa mã)

> Anh Trung 13/11: ở Kiểm toán phí › Truy thu phí ship "đang bị trộn lẫn giữa đơn hoàn và chênh lệch vận chuyển. Có nhiều shop mua phí bồi hoàn rồi nhưng vẫn mất phí ship chênh lệch có thể do cân nặng. Có phương án nào bóc tách hoặc cảnh báo không?"

### 8.1 Gốc của việc trộn

1. Bảng **Theo đơn** ở `/finance/fee-audit` không có cột Nguyên nhân (API `shipping-discrepancies` đã trả `reason` + `claimable`, trang kho và bảng Theo sản phẩm đã dùng).
2. `classifyShippingDiff` gắn **một nhãn cho cả đơn** theo thứ tự loại trừ. Đơn hoàn có cả cước chiều đi, cước chiều về, phụ phí, tiền sàn bồi → toàn bộ số lệch mang nhãn "Khách trả hàng".
3. Lời giải thích nhãn "Khách trả hàng" ghi "Phí ship chiều hoàn" — sai với phần lớn số tiền (xem 8.2).

### 8.2 Số thật prod 13/11 (Supabase, chỉ đọc)

Bản kê TikTok có đủ cột có dấu để tách TIỀN của một đơn, cộng đúng từng đồng (`shipRest` = 0 ở mọi nhóm đã đo):

`Shop chịu = (cước đi − khách trả − sàn trợ) + cước chiều về + phụ phí − sàn bồi`

**(a) Tài khoản chủ shop của công ty, mọi thời gian, 235 đơn đã có bản kê thật:**

| Nhóm | Đơn | Shop chịu | Chiều đi | Chiều về | Phụ phí | Sàn bồi (số đơn được bồi) |
|---|---:|---:|---:|---:|---:|---:|
| Hủy sau khi gửi | 138 | 4.664.600 | 5.286.000 | 0 | 0 | −621.400 (62) |
| Khách trả hàng | 67 | 2.859.000 | 2.389.700 | 546.600 | 0 | −77.300 (16) |
| Đơn giao bình thường | 30 | 351.600 | 351.600 | 0 | 0 | 0 |

→ Trong nhóm "Khách trả hàng", 84 % số tiền là cước CHIỀU ĐI, không phải chiều hoàn. Không đơn nào có phụ phí. Không đơn nào có `feeShipGuarantee` (xem hạn chế 8.4).

**(b) Mọi gian TikTok, đơn đặt 30 ngày, đã quyết toán, CÓ trả phí Bảo đảm phí vận chuyển (`feeShipGuarantee < 0`):**

| Nhóm | Đơn | Được bồi | Vẫn lệch | Tiền lệch | Trong các đơn lệch: chiều đi ròng · chiều về · phụ phí · sàn bồi |
|---|---:|---:|---:|---:|---|
| Hủy sau khi gửi | 990 | 961 (45,9 tr) | 39 | 1,40 tr | 2,08 · 0 · 0 · −0,68 tr (23/39 đơn có bồi) |
| Khách trả hàng | 4.454 | 2.075 (81,1 tr) | 830 | 26,74 tr | 37,67 · 10,99 · 0,46 · −22,38 tr (611/830 đơn có bồi, 219 không được đồng nào) |
| Giao bình thường, có phụ phí | 1.109 | 2 | 1.108 | 39,08 tr | 4,34 · 0 · 34,79 · −0,04 tr |
| Giao bình thường, không phụ phí | 65.373 | 31 | 653 | 6,52 tr | (vượt mức sàn trợ / voucher ship của shop) |

Đọc số:
- Chương trình bồi hoàn làm đúng việc ở đơn **hủy sau khi gửi** (96 % đơn hết lệch).
- Đơn **khách trả hàng**: 830 / 4.454 đơn vẫn lệch. Phụ phí chỉ 0,46 / 26,74 tr (1,7 %) → phần còn mất ở đơn hoàn KHÔNG phải do cân nặng mà do cước hai chiều lớn hơn tiền bồi, và 219 đơn không được bồi.
- Khoản có thể do cân nặng / kích thước nằm ở đơn **giao bình thường có phụ phí**: 1.108 đơn, 34,79 tr — lớn hơn cả phần đơn hoàn, và gần như không dính bồi hoàn (2 đơn). Đây mới là chỗ shop "đã mua bồi hoàn mà vẫn mất".
- CHƯA biết: điều khoản chương trình (vì sao 219 đơn hoàn không được bồi, mức trần bồi); "phụ phí" là khóa nào trong 13 khóa gom ở `shipOther`.

### 8.3 Phương án đề xuất (chờ anh chốt)

**Lát 1 — không migration, không gọi sàn:**
1. Bảng Theo đơn thêm cột **Nguyên nhân** (viên nhãn có sẵn) + hàng chip lọc nguyên nhân như bảng Theo sản phẩm.
2. Hàm thuần `splitShippingDiff()` cạnh `classifyShippingDiff`: tách tiền một đơn thành Chiều đi · Chiều về · Phụ phí · Sàn bồi (TikTok, Lazada; Shopee chưa lưu cột nên giữ một dòng). Bất biến có test: Σ phần = `shippingFeeDiff`. Hiện ở dòng phụ dưới số "Bị trừ thêm" và thành cột trong Excel.
3. Nhãn cảnh báo **"Có Bảo đảm phí vận chuyển, vẫn lệch"** cho đơn hủy / hoàn có `feeShipGuarantee < 0` mà còn lệch, chia hai ca: *chưa được bồi* và *bồi không đủ*. Dòng phụ trên thẻ đếm số đơn + tiền. Chữ là "nên kiểm tra", KHÔNG ghi "đòi được" khi chưa biết điều khoản.
4. Sửa lời giải thích nhãn "Khách trả hàng" (cước hai chiều, không chỉ chiều hoàn).

**Lát 2 — một migration nhỏ, chỉ khi anh muốn gọi đúng tên "quá cân / quá khổ":** tách `non_standard_weight_fee` + `non_standard_dimension_fee` khỏi `shipOther` thành cột riêng (và `shipping_fee_guarantee_reimbursement` khỏi `shipReimbursement`). Chỉ có số cho bản kê ghi từ ngày deploy; bản kê cũ không đọc lại.

### 8.4 Hạn chế biết trước

- `feeShipGuarantee` chỉ có từ bản kê ghi sau 29/10/2026 (trước đó nằm trong "Phí khác") → cảnh báo mục 3 chỉ đúng cho đơn từ khoảng đó.
- Hubsell không lưu cân nặng khai báo lẫn cân nặng hãng tính cước → không tự kết luận "sai cân" được, chỉ chỉ ra đơn / sản phẩm có phụ phí.
- Shopee không tách được (chưa lưu `reverse_shipping_fee` / `buyer_paid_shipping_fee`); Shopee chiếm dưới 1 % tiền lệch.

### 8.5 ĐÃ LÀM lát 1 (13/11/2026 khuya, anh: "Làm lát 1") — không migration, không gọi sàn

Khách thấy gì ở `/finance/fee-audit` › Truy thu phí ship › **Theo đơn**:

- Cột **Nguyên nhân** (viên nhãn cũ, trỏ chuột ra lời giải thích) đứng giữa "Bị trừ thêm" và "Trạng thái".
- Hàng **chip lọc** trên bảng: Tất cả + từng nguyên nhân, in SỐ ĐƠN, nhiều trước; cuối hàng là chip chấm hổ phách **"Có bảo đảm, vẫn lệch"**. Số trên chip theo gian + kỳ + trạng thái, không theo chip đang chọn.
- Dưới số "Bị trừ thêm" của đơn TikTok: mỗi phần một dòng — **Chiều đi · Chiều về · Phụ phí · Sàn bồi (số âm) · Khác**, chỉ in phần có tiền; trỏ chuột ra giải thích từng phần. Các dòng cộng lại đúng bằng số ở trên. Đơn Shopee / Lazada không in gì (xem phạm vi bên dưới).
- Dưới viên nguyên nhân của đơn hủy sau gửi / trả hàng đã trả phí Bảo đảm phí vận chuyển mà còn lệch: dòng hổ phách **"Có bảo đảm · chưa được bồi"** hoặc **"Có bảo đảm · bồi chưa đủ"**; lời giải thích chỉ nói "nên kiểm tra trên sàn".
- Thẻ "Truy thu phí ship" thêm dòng hổ phách "N đơn có bảo đảm vẫn lệch X ₫" (chỉ hiện khi N > 0) — bấm là mở bảng Theo đơn đã lọc đúng các đơn đó.
- Excel trang "Theo don" thêm 5 cột tiền (Cước chiều đi, Cước chiều về, Phụ phí vận chuyển, Sàn bồi lại mang dấu trừ, Khoản khác — cộng lại bằng "Shop chịu thêm"; đơn chưa tách được để trống) + cột "Bảo đảm phí vận chuyển".
- Lời giải thích nhãn "Khách trả hàng" sửa thành cước cả hai chiều trừ phần sàn bồi (trang kho dùng chung).
- Số đơn trên đầu bảng nay theo bộ lọc đang chọn (trước lấy tổng của thẻ).

| Lớp | Tệp | Việc |
|---|---|---|
| Phần thuần | `backend/src/lib/shipping-diff-parts.ts` + test (12 ca) | `splitShippingDiff` (tính bằng xu, phần dư dồn vào `other` nên tổng luôn khớp; null khi không có bản kê TikTok hoặc bản kê không có cột ship nào), `shipGuaranteeGap` |
| Đọc DB | `backend/src/services/shipping-diff.ts` | `SHIP_REASON_SELECT` thêm `shipActual`, `shipReimbursement`, `feeShipGuarantee`; `shipPartsOf`, `shipGuaranteeGapOf`; `shipGuaranteeGapWhere` = cùng luật viết thành bộ lọc DB cho thẻ |
| API | `routes/finance.ts` | `GET /shipping-discrepancies`: thêm `?guarantee=1`, mỗi dòng thêm `parts` + `guaranteeGap`, summary thêm `allOrders` + `guaranteeGap {orders, amount, notReimbursed, partial}`; `GET /fee-audit`: `summary.ship.guaranteeGap {orders, amount}` bằng một câu aggregate |
| Test DB | `services/__tests__/shipping-diff-db.test.ts` | số của bộ lọc DB = đếm bằng luật phân loại từng đơn; đơn nào tách được thì Σ phần = số lệch |
| Web | `app/finance/fee-audit/page.tsx`, `components/finance/ship-diff-parts.tsx` (mới), `ship-diff-filter-chips.tsx` (mới — bảng Theo sản phẩm chuyển sang dùng chung), `lib/shipping-diff-reason.ts`, `lib/excel.ts`, `lib/api.ts` | trường mới đều tùy chọn ở kiểu dữ liệu để web chạy được với backend cũ lúc hai bên deploy lệch giờ |

Phạm vi + hạn chế của lát 1:
- **Chỉ tách tiền đơn TikTok.** Lazada có cột sao kê nhưng em chưa đối chiếu công thức cộng trên số thật nên chưa bật (mục 8.3 ghi "TikTok, Lazada" là dự định ban đầu); Shopee chưa lưu cột.
- "Phụ phí" vẫn là 13 khóa gom chung, chưa gọi tên được "quá cân / quá khổ" (lát 2).
- Cờ bảo đảm chỉ có với bản kê ghi sau 29/10/2026.
- Thẻ đếm bằng bộ lọc DB, danh sách đếm bằng luật từng đơn: hai chỗ cùng một luật, giữ khớp bằng test DB — sửa luật hủy / hoàn của TikTok phải sửa cả `shipGuaranteeGapWhere`.

Kiểm local (tài khoản thử tạo riêng, 74 đơn seed đủ 8 nguyên nhân + đủ ca tách: đi + về + bồi, đủ 4 phần với cước 7 chữ số, có khoản khác, chiều đi âm, Shopee / Lazada không tách, tên gian 47 ký tự, tên sản phẩm 150 ký tự):
- API: thẻ 18 đơn / 1.089.900 đ = danh sách lọc `guarantee=1` (18 đơn: 12 bồi chưa đủ + 6 chưa được bồi); 65/74 đơn có `parts`, 0 đơn lệch tổng.
- Bề rộng bảng 74 dòng, sidebar mở: không cuộn ngang, không tràn ô ở 1280 / 1366 / 1440 / 1520 / 1700 / 1920. Ở 1280 còn dư 6 px với cước một đơn tới 7 chữ số; seed thử cước 12 triệu một đơn (8 chữ số, không có thật) thì 1280 tràn 8 px.
- Giao diện tối đã soi (tương phản đo: dòng tách tiền 6,6 · viên nhãn 8,3 · dòng hổ phách 11,8 · chip 9,0 / 14,5).
- Bảng Theo sản phẩm sau khi đổi sang chip dùng chung: 9 chip, tổng 18.384.120 đ = thẻ.
- tsc + eslint sạch hai phía; vitest 4 tệp 43 ca qua.
- CHƯA làm: bấm Xuất Excel rồi mở tệp thật.

**Prod sau khi push `9c775eef` (13/11 khuya, backend `/health` đúng commit, tài khoản chủ shop của công ty, chỉ xem, màn 1920):** bảng 6 cột có cột Nguyên nhân, không cuộn ngang, không tràn ô; chip: Tất cả 236 · Đơn hủy sau khi gửi 138 · Khách trả hàng 67 · Cước vượt mức sàn trợ 23 · Shop chịu cước 5 · Khác 2 · Chờ sao kê 1; thẻ 7.915.200 đ; 20/20 dòng trang đầu có dòng tách tiền và cộng lại đúng số "Bị trừ thêm" (ví dụ đơn trả hàng: Chiều đi 47.600 + Sàn bồi −7.600 = 40.000); bấm chip Khách trả hàng → 67 đơn, chỉ còn nhãn đó. Tài khoản này không có đơn nào trả phí bảo đảm nên chip và dòng "Có bảo đảm, vẫn lệch" KHÔNG hiện — phần cảnh báo CHƯA được nhìn thấy trên prod, mới kiểm ở local. Chưa soi giao diện tối và màn 1280 trên prod (đã đo ở local).

### 8.6 "Sàn bồi" không phải gói bồi hoàn — đổi chữ thành "Sàn bù" (13/11/2026 khuya)

> Anh Trung xem prod: "Sàn bồi? Ví dụ như anh có mua gói bồi hoàn của sàn đâu".

Kiểm prod (chỉ đọc) trên 3 gian TikTok của tài khoản công ty, mọi đơn có `shipReimbursement > 0` (78 đơn):

| Trạng thái đơn | Đơn | Cước chiều đi | Sàn bù | Shop còn chịu | Có trả phí bảo đảm |
|---|---:|---|---|---:|---:|
| Hủy, chưa từng giao tới, kho chưa nhận lại | 55 | 40.900 – 55.400 | 900 – 15.400 | đúng 40.000 | 0 |
| Hủy, chưa từng giao tới, kho đã nhận lại | 16 | 40.900 – 55.400 | 900 – 15.400 | đúng 40.000 | 0 |
| Hủy, chưa từng giao tới (đơn 16/09) | 7 | 30.000 – 141.600 | 10.000 – 121.600 | đúng 20.000 | 0 |

→ Khoản này là sàn **tự** bù phần cước vượt một mức trần (40.000 đ, lô 16/09 là 20.000 đ) cho đơn giao không thành công, khớp dòng "Trợ cấp giao hàng không thành công" (`failed_delivery_subsidy_amount`) trên Seller Center. Shop không mua gói Bảo đảm phí vận chuyển vẫn có. CHƯA xác nhận được đúng khóa nào vì `shipReimbursement` gộp 9 khóa; mức trần 40.000 / 20.000 là số quan sát được, chưa có văn bản của sàn.

Đã sửa: nhãn "Sàn bồi" → **"Sàn bù"**, lời giải thích nói rõ là sàn tự trả lại (trợ cấp giao không thành công, trợ cấp trả hàng, hoặc tiền bồi của gói nếu có tham gia); dòng cảnh báo → "Có bảo đảm · chưa được bù / bù chưa đủ", lời giải thích thêm "khoản bù có thể là trợ cấp giao không thành công chứ chưa chắc là tiền bồi của gói".

Hệ quả cho số ở 8.2(b): cột "Được bồi" của bảng đó là mọi khoản sàn bù, KHÔNG riêng tiền bồi của gói → câu "chương trình bồi hoàn bù 96 % đơn hủy sau gửi" chưa chắc đúng; phần lớn có thể là trợ cấp sàn tự trả. Muốn tách phải làm lát 2 (cột riêng cho `shipping_fee_guarantee_reimbursement`).

**Lỗi phân loại lộ ra cùng lúc (anh chốt "Sửa cả hai, push" → ĐÃ SỬA, xem cuối mục):** 67 đơn nhãn "Khách trả hàng" của tài khoản này gồm

| Thực tế | Đơn | Tiền |
|---|---:|---:|
| Hủy, chưa từng giao tới (`deliveredAt` rỗng), không có cước chiều về, kho đã quét nhận kiện quay đầu | 35 | 1.141.200 |
| Đã giao rồi khách trả (28 đơn có cước chiều về) | 32 | 1.717.800 |

35 đơn đầu là **giao không thành công**, không phải khách trả hàng. Chúng mang nhãn "Khách trả hàng" vì luật 31/10 xếp mọi đơn có `returnStatus ≠ NONE` vào nhóm trả hàng, mà kho quét nhận kiện quay đầu cũng đặt `returnStatus = RECEIVED`. Đề xuất: đơn Hủy + chưa từng giao tới + không có cước chiều về → nhãn "Đơn hủy sau khi gửi" dù kho đã nhận kiện. Việc này đổi luật anh chốt 31/10 (test đang khẳng định "đơn CANCELLED nhưng có trục hoàn vẫn là khách trả hàng") và đổi số trên chip ở cả trang kho, nên em chưa tự sửa. Lưu ý `deliveredAt` có thể rỗng ở đơn rất cũ.

**Luật mới (13/11 khuya, thay dòng 2 của bảng 2c cho TikTok):** đơn `CANCELLED` + chưa từng giao tới (`deliveredAt` rỗng) + không có cước chiều về (`shipReturn = 0`) → **"Đơn hủy sau khi gửi"**, dù `returnStatus ≠ NONE`. Đơn đã giao rồi khách trả mà bị ghi `CANCELLED` (có `deliveredAt`), hoặc có cước chiều về, vẫn là "Khách trả hàng". Đơn chưa hủy thì giữ luật cũ.
- Mã: `classifyShippingDiff` nhận thêm `everDelivered`; `SHIP_REASON_SELECT` thêm `deliveredAt`. Test: 5 ca mới trong `shipping-diff-reason.test.ts`.
- **Chỉ áp cho TikTok.** Shopee / Lazada giữ luật cũ: em chưa kiểm mốc `deliveredAt` của hai sàn này có đủ tin cậy không, và hai sàn chỉ có vài đơn lệch có trục hoàn.
- Ảnh hưởng: chip / cột Nguyên nhân ở Kiểm toán phí (theo đơn + theo sản phẩm), trang Đối soát phí ship của kho, Excel. Tổng tiền và số đơn KHÔNG đổi, chỉ chuyển đơn giữa hai nhãn. Cờ "có bảo đảm, vẫn lệch" không đổi (cả hai nhãn đều thuộc phạm vi).
- Rủi ro biết trước: đơn rất cũ đã giao rồi khách trả, bị ghi `CANCELLED`, thiếu `deliveredAt`, không có cước chiều về sẽ ra nhãn "Đơn hủy sau khi gửi".

**Cùng lượt (anh: "thêm icon copy cạnh mã đơn hàng nữa"):** ô Mã đơn của cả ba bảng Kiểm toán phí có nút chép mã đơn (`CopyIconButton`). Đo lại local sau khi thêm nút, 80 đơn seed (thêm ca giao không thành công kho đã nhận + ca đã giao rồi trả bị ghi hủy): không cuộn ngang, không tràn ô ở 1280 / 1366 / 1440 / 1920; ở 1280 với cước một đơn 7 chữ số bảng vừa khít (viên nguyên nhân dài nhất gãy 3 dòng), cước thực tế 6 chữ số thì còn dư.

SQL 8.2(b) (đổi điều kiện gian + bỏ `feeShipGuarantee < 0` là ra 8.2(a)):

```sql
with l as (
  select o."shippingStatus"::text ss, o."returnStatus"::text rs, o."shippingFeeDiff" d, t.*
  from "Order" o join "Channel" c on c.id=o."channelId"
  join tiktok_order_settlements t on t."orderId"=o.id
  where c."channelName"='TIKTOK' and o."createdAt" > now() - interval '30 days'
    and t.estimated=false and t."feeShipGuarantee"<0)
select case when ss='CANCELLED' and rs='NONE' then '1_huy_sau_gui'
            when rs<>'NONE' or "shipReturn"<0 then '2_khach_hoan'
            when "shipOther"<0 then '3_phu_phi' else '4_don_thuong' end k,
  count(*) n, count(*) filter (where d>0) nlech, sum(d) diff,
  sum(-"shipActual") filter (where d>0) cuocdi, sum("shipCustomerPaid") filter (where d>0) khach,
  sum("shipPlatformDiscount"+"shipSubsidy") filter (where d>0) santro,
  sum(-"shipReturn") filter (where d>0) ve, sum(-"shipOther") filter (where d>0) pp,
  sum("shipReimbursement") filter (where d>0) boi_lech, sum("shipReimbursement") boi_all,
  count(*) filter (where "shipReimbursement">0) nboi,
  count(*) filter (where d>0 and "shipReimbursement">0) nlech_coboi
from l group by 1 order by 1;
```

## 9. Gọi đúng tên phụ phí + câu giải thích bằng số của chính đơn (02/12/2026 — ĐÃ PUSH `f5a99b79` 21:17 02/12; anh: "làm cho xong luôn… test kỹ rồi commit và push")

> Khách có 3 gian TikTok bán khăn giấy hỏi anh Trung "phụ phí gì" (01/12). 02/12 khách chụp màn Chi tiết quyết toán trên app Seller Center của một đơn: khoản phụ phí tên là **"Phí dịch vụ kho vận"**, và khoản mất chính của đơn là CƯỚC (sàn tính phí theo 11.090 g, cân ước tính 2.500 g: cước 121.800 đ, sàn trợ 47.600 đ). Anh Trung: "Hẹn giờ tối mai làm".

### 9.1 Khảo sát: sàn có trả cân nặng tính phí qua API không (đọc tài liệu Partner Center 02/12, JSON `api/v1/document/api_meta`)

| API | Hubsell đã gọi chưa | Có trường cân nặng không |
|---|---|---|
| Finance — Get Transactions by Statement 202501 | có (đồng bộ bản kê) | **Không.** 183 tham số, không có trường cân nặng / kích thước nào |
| Finance — Get Transactions by Order 202501 | chỉ ở script tra | **Không** (cấp đơn: `order_id`, `order_create_time`, `currency`, 4 tổng; cấp SKU: `sku_id`, `sku_name`, `statement_id`, `product_name`, `quantity` + 3 khối tiền) |
| Finance — Get Unsettled Transactions 202507 | có | **Không** |
| Finance — Get Statements, Get Seller Financial Transactions, Get Payments | có / có / không | Không |
| Order — Get Order Detail (bản mới nhất), Get Order List, Get Order Price Details | có | Không |
| Fulfillment — Search Package | không | Không |
| Fulfillment — **Get Package Detail 202309** | có, nhưng chỉ lúc chuẩn bị hàng (hỏi mã vận đơn) | **Có `weight { value, unit }` + `dimension`**, mô tả "The weight of the scheduled package" = cân của kiện lúc xếp vận chuyển |

Kết luận:
- **"Trọng lượng kiện hàng được tính phí" (số đơn vị vận chuyển đo, 11.090 g trong ảnh khách) KHÔNG có ở API nào đã đọc.** Tài liệu chỉ nói bằng chữ: `actual_shipping_fee_amount` = "calculated based on the weight/dimensions measured by the carrier"; `customer_paid_shipping_fee_amount` = "calculated based on the product weight uploaded by the seller".
- `weight` của Get Package Detail nhiều khả năng ứng với "Trọng lượng kiện hàng ước tính" (2.500 g) — CHƯA kiểm bằng số thật. Hubsell đang gọi API này trong lúc chuẩn bị hàng (`services/fulfillment/tiktok.ts`, vòng hỏi mã vận đơn) nhưng không đọc trường `weight`; đơn không chuẩn bị qua Hubsell thì không có lượt gọi nào.
- Số call nếu muốn có cân ước tính: **0 call thêm** cho đơn chuẩn bị qua Hubsell (đọc thêm một trường ở lượt gọi sẵn có, cần 1 cột mới ở Order); **+1 call / đơn** cho đơn khác → không làm (luật không gọi thêm sàn). Chỉ có cân ước tính thì cũng chưa nói được "cân tính phí cao hơn bao nhiêu".
- Vì vậy lượt này KHÔNG lưu cân nặng. Lời giải thích trên màn chỉ dẫn khách tới dòng cân nặng trên Seller Center.

Tài liệu cũng cho mô tả khóa `logistics_service_fee`: "an amount per order, which is based on the parcel's weight tier and shipping route" — khớp nghĩa chữ "Phí dịch vụ kho vận" và khớp số quan sát (bội của 3.000 đ, kiện nặng). **Đây vẫn là khớp theo tài liệu, CHƯA đối chiếu bản kê thô** (xem 9.2).

### 9.2 Script tra bản kê theo mã đơn (`backend/scripts/tiktok-fee-shape-probe.ts`)

Thêm tham số `orders=ma1,ma2` (đặt ở vị trí nào cũng được). Có tham số này thì bỏ điều kiện "feeOther ≠ 0 hoặc ship cộng không khớp", chỉ tra đúng các đơn đó và in:
- số Hubsell đang lưu (9 cột ship, điều chỉnh, quyết toán, danh sách bản kê đã cộng, giờ ghi);
- bản kê theo đơn: MỌI trường cấp 1 không phải khối con + tên các khối con (lộ trường lạ như cân nặng nếu sàn có trả), từng dòng SKU kèm `statement_id`;
- từng dòng giao dịch của đơn trong TỪNG bản kê (ORDER / REFUND / điều chỉnh) — để giải thích khoản lệch 3.000 đ của đơn mẫu (Hubsell lưu phụ phí −9.000 / ship −83.200 / quyết toán −38.392, ảnh sàn ghi −12.000 / −86.200 / −41.392).

Vẫn CHỈ ĐỌC, in không dấu. Số call: mỗi đơn 1 call bản kê theo đơn + mỗi bản kê của đơn (số dòng bản kê ÷ 100) call, trần 60 trang một bản kê. Chưa chạy được ở máy local (cần token prod); đã qua `tsc`. Lệnh chạy ở Render Shell worker:

```
npx tsx scripts/tiktok-fee-shape-probe.ts - 15 2026-10-29 orders=587008029908371452,587163623822623798,587372025269945969
```

Cần đọc ở kết quả: (a) khóa nào mang số −12.000 / −9.000 / −30.000 / −24.000 → xác nhận khóa của "Phí dịch vụ kho vận"; (b) bản kê thứ hai của đơn đầu có dòng +3.000 không; (c) có trường nào về cân nặng không.

### 9.3 ĐÃ LÀM — câu giải thích bằng số (không migration)

- Backend: `lib/shipping-diff-parts.ts` thêm `shipOutboundDetail()` (cước giao đi · khách trả · sàn trợ · voucher ship của shop; bất biến: cước − khách trả − sàn trợ + voucher = phần chiều đi của `splitShippingDiff`, có test). `GET /api/finance/shipping-discrepancies` mỗi dòng thêm `outbound`.
- Web: phần ghép chữ thuần ở `frontend/src/lib/shipping-diff-explain.ts` (dữ kiện · kết luận · ghi chú; 12 ca test `node:test` ở `frontend/src/lib/__tests__/`); ô Nguyên nhân dùng chung `components/finance/ship-diff-reason-cell.tsx` cho trang Đối soát phí ship (kho) và bảng Theo đơn của Kiểm toán phí.
  - Trỏ chuột vào viên nhãn của đơn TikTok: dữ kiện mỗi ý một dòng (Cước giao đi · Khách trả · Sàn trợ · từng khoản phụ phí · Cước chiều về · Sàn bù lại · Khoản khác · **Shop chịu**), rồi một câu kết luận bằng số của đơn, rồi việc nên kiểm tra. Ví dụ: "Cước 121.800 đ, sàn trợ 47.600 đ, shop chịu 74.200 đ + Phí dịch vụ kho vận 9.000 đ." / "Cước 242.800 đ sàn trợ hết. Shop chỉ chịu Phí dịch vụ kho vận 30.000 đ."
  - Trang kho: dưới viên nhãn của đơn nhãn phụ phí có một dòng rất ngắn — "Cước shop chịu 74.200" / "Cước sàn trợ hết" / "Cước đã được trả đủ". Không thêm cột.
  - Câu kết luận chỉ viết cho đơn giao đi bình thường; đơn có chiều về / sàn bù / khoản khác chỉ có các dòng dữ kiện.
  - Lời khuyên chỉ ghi "nên kiểm tra … ở Chi tiết quyết toán của đơn trên Seller Center", không ghi "đòi được".
- Đơn Shopee / Lazada / backend cũ: hiện đúng như trước.

### 9.4 ĐÃ LÀM — lưu và hiện tên phụ phí (có migration, MỚI áp trên DB dev)

- Cột mới `tiktok_order_settlements."shipOtherDetail" JSONB NULL` (migration `20261202213000_tiktok_settlement_ship_other_detail`, cùng kiểu lấy khóa có thử lại như các migration bảng này). Nội dung: `{ khóa API: { "charged": sàn thu (≤ 0), "returned": sàn trả lại (≥ 0) } }`, số có dấu như sàn ghi, cộng theo CHIỀU qua mọi dòng / mọi bản kê của đơn; số ròng của khóa = charged + returned; khóa có số ròng 0 (thu rồi trả lại hết) không lưu; không có phụ phí → null. Lưu tách hai chiều vì kết quả 9.8: Seller Center chỉ hiện số của bản kê đầu.
- Một chỗ cho danh sách 13 khóa + bảng tên: `backend/src/lib/tiktok-ship-surcharge.ts` (mapper `tiktok/settlements.ts` lấy danh sách khóa từ đây).
  - Tên đã thấy trên Seller Center: `logistics_service_fee` → **"Phí dịch vụ kho vận"** (chữ lấy từ ảnh khách; việc khóa này ứng với dòng chữ đó chờ script 9.2 xác nhận).
  - 12 khóa còn lại là **TÊN TẠM** dịch từ mô tả tài liệu API (`confirmed: false`): Phí xác nhận chữ ký · Phí bảo hiểm vận chuyển · Phí dịch vụ ứng dụng vận chuyển · Phí vận chuyển chặng quốc tế · Phí dịch vụ người bán tự vận chuyển · Phí vận chuyển vùng xa · Phí vận chuyển hàng thay thế · Phí vận chuyển đổi hàng · Phí vi phạm quy định hàng nguy hiểm · Phí xử lý hàng nguy hiểm · Phí kiện quá cân · Phí kiện quá khổ. Lời giải thích trên màn ghi một dòng "Tên … do Hubsell tạm dịch, trên Seller Center có thể ghi khác".
- Luật chọn nhãn (backend, có test): một khoản → tên khoản đó; nhiều khoản → tên khoản lớn nhất + "+N khoản", tiền là tổng; chi tiết không khớp cột tổng từng xu, hoặc bản kê cũ chưa có chi tiết → không gọi tên, giữ "Phụ phí vận chuyển"; khóa lạ → tên chung.
- API: mỗi dòng thêm `surcharges[]` (key, label, provisional, hint, amount = số ròng, charged, returned) + `surchargeChip { label, amount }` — dựng ở `services/shipping-diff.ts` `shipSurchargeViewOf`.
- Đơn có khoản sàn trả lại: lời giải thích thêm một dòng "<tên>: sàn thu 12.000 đ, sau đó trả lại 3.000 đ ở bản kê sau. Chi tiết quyết toán của đơn trên Seller Center có thể chỉ hiện 12.000 đ." Viên nhãn và Excel in số RÒNG.
- Web: viên nhãn in "<tên> · <tiền>" (không kèm ký hiệu ₫, xem 9.6); Excel (tệp khiếu nại + trang "Theo don" của Kiểm toán phí) thêm cột **"Tên phụ phí"** ("Phí dịch vụ kho vận 12.000; Phí kiện quá cân 21.000").
- Bản kê cũ: để null, KHÔNG gọi lại sàn để bù. Sau khi lên prod, lượt đối soát giờ vốn đọc lại bản kê 7 ngày gần nhất nên đơn có phụ phí trong 7 ngày đó tự có tên ở lượt đầu (0 call thêm). ⚠️ Mỗi đơn như vậy bị ghi lại MỘT lần (cột mới khác null) → trigger sổ cái tính lại đơn đó một lần. Ước lượng theo số đo 9.5: khoảng 1.900 đơn / 30 ngày ≈ vài trăm đơn trong cửa sổ 7 ngày + các đơn ước tính có phụ phí — nhỏ, nhưng nên push buổi tối như mọi thay đổi đụng sổ.
- Chỗ dễ sai đã chặn: cột JSON nullable của Prisma cần `Prisma.DbNull` khi ghi; nếu đưa `DbNull` vào bản ghi dùng để SO với dòng đang lưu thì mọi đơn bị coi là khác và ghi lại hết → việc so dùng null trần, chỉ đổi sang `DbNull` ngay lúc upsert (`tiktok/service.ts`).
- KHÔNG đổi: nhóm "khiếu nại được" (`LOGISTICS_SURCHARGE` vẫn nằm trong nhóm đó, viên nhãn vẫn màu teal), luật phân loại, số trên thẻ, bảng Theo sản phẩm, app mobile.

### 9.5 ĐỀ XUẤT (chưa code) — nhãn cho đơn vừa có phụ phí vừa có cước vượt mức sàn trợ

Số prod 02/12 (Supabase, chỉ đọc; đơn TikTok đặt 30 ngày, đã quyết toán bằng bản kê thật, giao bình thường, có phụ phí, còn lệch):

| | Đơn | Tiền |
|---|---:|---:|
| Đơn có phụ phí | 1.876 (21 gian) | phụ phí 63,02 tr |
| Trong đó shop còn chịu cả cước | 85 | cước 3,45 tr |
| Trong đó cước shop chịu LỚN HƠN phụ phí | 67 | cước 3,20 tr |

→ Ca "nhãn phụ phí che mất khoản chính" có thật nhưng hiếm: 67 / 1.876 đơn (3,6 %). 96 % đơn có phụ phí là cước được trả đủ, shop chỉ chịu phụ phí — nhãn hiện tại đúng với số đông.

**✅ Anh Trung chốt tối 02/12/2026: "Giữ luật" → phương án A. Không đổi `classifyShippingDiff`; đừng đề xuất lại phương án B trừ khi số đo đổi nhiều.**

- **Phương án A (ĐÃ CHỐT):** giữ nguyên luật gắn nhãn; phần 9.3 đã cho đơn loại này một dòng "Cước shop chịu …" ngay dưới viên nhãn và câu kết luận khi trỏ chuột. Không đổi số trên chip / thẻ / Excel.
- **Phương án B:** gắn nhãn theo phần tiền lớn nhất — 67 đơn trên chuyển sang "Cước vượt mức sàn trợ" (hoặc "Shop chịu cước"), tức rời nhóm khiếu nại được sang nhóm chính sách sàn; thẻ "Tổng số tiền cần đòi lại" giảm tương ứng. Đổi luật anh chốt 31/10, phải sửa cả test.
- **Phương án C (chưa làm được):** nhãn riêng "Cước tính theo cân nặng cao hơn ước tính" — cần số cân tính phí, API không trả (9.1).

SQL đã chạy:

```sql
select count(*) n_phu_phi,
  count(*) filter (where ob > 0) n_con_chiu_cuoc,
  count(*) filter (where ob > pp) n_cuoc_lon_hon_phu_phi,
  sum(pp) tong_phu_phi, sum(ob) filter (where ob > 0) tong_cuoc_shop_chiu,
  sum(ob) filter (where ob > pp) cuoc_nhom_lon_hon, count(distinct cid) so_gian
from (
  select o."channelId" cid,
    -(t."shipActual"+t."shipCustomerPaid"+t."shipPlatformDiscount"+t."shipSubsidy"+t."shipSellerDiscount") ob,
    -t."shipOther" pp
  from "Order" o join "Channel" c on c.id=o."channelId"
  join tiktok_order_settlements t on t."orderId"=o.id
  where c."channelName"='TIKTOK' and o."createdAt" > now() - interval '30 days'
    and o."shippingFeeDiff" > 0 and o."isSettled" and t.estimated=false
    and o."shippingStatus"<>'CANCELLED' and o."returnStatus"='NONE'
    and t."shipReturn"=0 and t."shipOther"<0
) x;
```

### 9.6 Kiểm local (tài khoản thử tạo riêng, 35 đơn seed qua đúng mapper thật; đã xóa tài khoản + đơn + 53 dòng sổ cái sau khi chụp)

Ca đã seed: một khoản phụ phí · ba khoản · bản kê cũ không tên (cước trợ hết và cước vượt trợ) · phụ phí 7 chữ số với tên dài nhất · khách trả một phần + voucher ship của shop · không ai trả cước · khóa lạ · chi tiết lệch tổng · chờ sao kê · 5 ca chính sách (vượt trợ, shop chịu cước, shop tự trợ giá, trả hàng có chiều về + sàn bù, hủy sau gửi) · 3 đơn Shopee · tên gian 47 ký tự · tên sản phẩm 150 ký tự.

- API: 20 / 20 đơn nhãn phụ phí có `outbound` cộng đúng phần chiều đi; tiền trên chip = phần phụ phí của `parts`.
- Trang kho, 20 dòng, đo bằng JS ở 1280 / 1366 / 1440 / 1700 / 1920: **0 ô tràn**, trang không cuộn ngang. Bảng cuộn ngang TRONG thẻ tới 1700 với bộ seed này (bề rộng tối thiểu 1.474 px) — do cột Mã đơn (mã seed dài hơn mã thật 7 ký tự) và cột Sàn (tên gian 47 ký tự không xuống dòng), có từ trước: mô phỏng lại ô cũ trên cùng dữ liệu ra 1.468 px. Phần của thay đổi này: cột Nguyên nhân 108 → 115 px, chỉ khi phụ phí 7 chữ số (bản đầu in kèm "₫" là 126 px nên đã bỏ ký hiệu). ⚠️ Trang kho đã cuộn ngang ở 1440 từ 31/10 (bảng 9 cột ≥ 1.152 px, khung 1.103 px) — không phải mới, lượt này không sửa.
- Bảng Theo đơn của Kiểm toán phí: 0 ô tràn ở 1280 / 1366 / 1440 / 1700; bề rộng bảng không đổi so với ô cũ (đo mô phỏng ở 1280: 989 px cả hai; 46 px cuộn ngang ở 1280 là do mã đơn + tiền 7 chữ số của bộ seed).
- Giao diện tối: đã soi; tương phản viên nhãn 11,5 · dòng phụ 9,0.
- Hàng cao hơn: viên nhãn có tên dài + dòng phụ làm dòng cao thêm trung bình 25 px ở màn 1440 (cột bị ép hẹp); ở 1920 viên nhãn còn hai dòng.
- tsc sạch (backend, script, frontend), eslint web sạch các tệp đã đụng. vitest 7 tệp liên quan 101 ca qua (ca mới: `tiktok-ship-surcharge` 23, `shipping-diff-parts` +4, `tiktok-settlements` +5, và 3 ca DB trong `tiktok-settlement-merge-db` đi qua ĐÚNG đường ghi bản kê thật: thu rồi trả lại · số không đổi thì không ghi lại · bản kê cũ được điền tên đúng một lần). Web: 12 ca `node:test` ở `frontend/src/lib/__tests__/shipping-diff-explain.test.ts`. Toàn bộ vitest backend: 3.281 ca qua, 7 ca đỏ ở 5 tệp không thuộc phần này (4 tệp đỏ sẵn do dữ liệu DB dev + `reviewer-demo-topup`, tệp này không import mã nào của lượt này).
- Lượt soi thứ hai (tối 02/12, sau khi đổi cột sang `{ charged, returned }`, 31 đơn seed): số đo bề rộng không đổi; tooltip của đơn mẫu có dòng "sàn thu 12.000 đ, sau đó trả lại 3.000 đ ở bản kê sau"; bấm "Xuất file khiếu nại sàn" rồi đọc nội dung BÊN TRONG tệp .xlsx trang dựng (chặn lượt tải): tiêu đề có cột "Tên phụ phí" đứng sau "Nguyên nhân", 21 dòng, giá trị đúng từng đơn.
- CHƯA làm: mở tệp bằng ứng dụng Excel; nhìn màn với dữ liệu thật của khách.

### 9.7 Chờ anh chốt

1. ~~Chạy lệnh ở 9.2 trên Render Shell rồi gửi em kết quả — xác nhận khóa của "Phí dịch vụ kho vận" TRƯỚC khi đưa bản này lên prod, và giải thích khoản lệch 3.000 đ.~~ ✅ Đã chạy 02/12 ~20:56, kết quả ở 9.8: khóa đúng, lệch 3.000 đ là sàn trả lại ở bản kê sau.
2. Cân nặng: có đọc thêm `weight` của Get Package Detail (cân lúc xếp vận chuyển, 0 call thêm, chỉ có ở đơn chuẩn bị qua Hubsell, cần 1 cột Order) không? Cân TÍNH PHÍ thì API không có.
3. ~~Luật gắn nhãn 9.5: A (giữ), B (theo phần tiền lớn nhất) hay để sau.~~ ✅ Anh chốt tối 02/12: giữ luật (A).
4. ~~Có bù tên cho bản kê cũ hơn 7 ngày không (phải gọi lại sàn theo từng bản kê).~~ ✅ Anh chốt tối 02/12: "Không cần" — kể cả bù riêng cho các gian của khách đã hỏi (mục 9.9). Đơn ở bản kê cũ giữ chữ chung "Phụ phí vận chuyển"; đừng đề xuất lại.
5. Có chuyển nhóm phụ phí khỏi diện "khiếu nại được" không: "Phí dịch vụ kho vận" theo tài liệu là phí sàn thu theo nấc cân nặng + tuyến, tức phí chính sách. Lượt này em chỉ đổi lời giải thích của đơn ĐÃ gọi được tên (bỏ câu "Khiếu nại được nếu shop không đăng ký dịch vụ đó", thay bằng mô tả khoản phí + "nên kiểm tra"); viên nhãn, thẻ tiền và tệp khiếu nại giữ nguyên.
6. 12 tên tạm: anh / khách thấy chữ thật trên Seller Center thì báo để sửa bảng tên.

### 9.8 KẾT QUẢ chạy script trên prod (02/12/2026 ~20:56, Render Shell worker, chỉ đọc — 3 / 3 đơn, 7 call sang sàn)

Riêng tệp script đã commit `0430b7e0` + push master (anh: "Em commit và push luôn nhé") để Shell có bản nhận `orders=`; worker live 20:54. Phần còn lại của mục 9 push sau đó ở `f5a99b79` (21:17).

| Đơn | Bản kê | Dòng | `logistics_service_fee` | `actual_shipping_fee_amount` | Sàn trợ | `shipping_cost_amount` | `settlement_amount` |
|---|---|---|---:|---:|---:|---:|---:|
| 587008029908371452 | 7705983845484562228 | ORDER | −12.000 | −121.800 | 47.600 | −86.200 | −41.392 |
| | 7707486648426448648 | ORDER (dòng thứ hai) | **+3.000** | — | — | +3.000 | +3.000 |
| 587163623822623798 | 7709405889413121810 | ORDER | −30.000 | −242.800 | 242.800 | −30.000 | 305.220 |
| 587372025269945969 | 7713052920820107028 | ORDER | −24.000 | −131.500 | 131.500 | −24.000 | 202.152 |

Đọc kết quả:
1. **Khóa của "Phí dịch vụ kho vận" = `logistics_service_fee` — ĐÃ XÁC NHẬN** (−12.000 khớp ảnh khách; hai đơn kia −30.000 / −24.000 khớp `shipOther` đang lưu). Bảng tên ở `lib/tiktok-ship-surcharge.ts` đúng, không phải sửa.
2. **Khoản lệch 3.000 đ đã giải thích:** bản kê thứ hai của đơn đầu có một dòng ORDER nữa trả lại 3.000 đ phí dịch vụ kho vận (quyết toán +3.000). Hubsell cộng cả hai bản kê nên lưu số RÒNG −9.000 / −83.200 / −38.392 — đúng; màn Chi tiết quyết toán trên app Seller Center khách chụp chỉ là bản kê đầu (−12.000 / −86.200 / −41.392). Không phải lỗi đồng bộ. Hệ quả cho giao diện: khách so với Seller Center có thể thấy Hubsell ghi 9.000 trong khi sàn ghi 12.000 — CHƯA xử lý (xem điểm chờ 7).
3. **Bản kê thật không có trường cân nặng nào:** cấp đơn chỉ có `currency`, `fee_and_tax_amount`, `order_create_time`, `order_id`, `revenue_amount`, `settlement_amount`, `shipping_cost_amount`, `total_count`; cấp SKU có `product_name`, `quantity`, `sku_id`, `sku_name`, `statement_id` + các tổng; khối con chỉ gồm `fee_tax_breakdown`, `revenue_breakdown`, `shipping_cost_breakdown`, `supplementary_component`. Khớp kết luận 9.1.
4. Sản phẩm của ba đơn (để anh trả lời khách): đơn đầu 1 × combo 10 gói khăn ướt lau bếp (phân loại "Mua 5 gói…"); đơn hai 5 × combo 5 cuộn giấy công nghiệp 400 g (25 cuộn); đơn ba 4 × combo 10 gói khăn. Đơn đầu bị tính 11.090 g cho một combo khăn ướt — em vẫn CHƯA biết đó là cân thật, cân quy đổi thể tích hay hãng cân sai; API không cho số này.

Điểm chờ thêm sau khi có kết quả:

7. ~~Khi sàn trả lại một phần phụ phí ở bản kê sau, Hubsell hiện số ròng (9.000) khác số khách thấy trên Seller Center (12.000).~~ ✅ ĐÃ LÀM tối 02/12 trước khi push lần đầu: cột lưu `{ charged, returned }` theo khóa, lời giải thích có dòng "sàn thu … sau đó trả lại … ở bản kê sau" (mục 9.4).

### 9.9 Kiểm prod sau khi push `f5a99b79` (02/12/2026 21:20 → 21:53, Supabase chỉ đọc)

- Backend `/health` = `f5a99b79`; migration `20261202213000_tiktok_settlement_ship_other_detail` ghi nhận 21:19; cột `shipOtherDetail` có trên prod.
- Worker điền tên ĐÚNG DẠNG ở lượt đối soát giờ đầu tiên sau deploy: đơn 587372025269945969 (bản kê 29/11) có `{"logistics_service_fee": {"charged": -24000, "returned": 0}}`, ghi lúc 21:34.
- **Hai đơn mẫu còn lại KHÔNG có tên dù gian đã qua lượt đối soát** (587163623822623798; 587008029908371452 là đơn khách chụp màn hình): bản kê của chúng cũ hơn cửa sổ 7 ngày nên không được đọc lại. Hai gian của khách: 6 đơn có phụ phí trong 45 ngày, 1 đơn có tên. → Với khách đã hỏi, phần lớn đơn cũ vẫn hiện chữ chung "Phụ phí vận chuyển" (câu giải thích bằng số vẫn có); tên chỉ hiện cho bản kê từ khoảng 26/11 trở đi và mọi bản kê mới.
- Em đề xuất bù tên riêng cho hai gian này (script đọc lại đúng các bản kê đã lưu, ước khoảng 10 call) — anh: **"Không cần"**. Không làm.
- CHƯA làm: nhìn màn hình prod bằng tài khoản có đơn phụ phí (tài khoản công ty không có đơn loại này); mở tệp bằng ứng dụng Excel.

## 10. Đơn TikTok hủy TRƯỚC khi gửi vẫn hiện cước "Chờ sao kê" (17/12/2026 — PUSH 17/12; anh: "Dọn dẹp, commit và push đi em")

Khách hỏi: đơn 587864252821309068 chưa gửi đi (đặt 18:46, người mua hủy 19:00 ngày 17/12) sao bị trừ 12.600 đ. Anh Trung: "Khảo sát lại và sửa cho chắc em nhé".

**Số đo prod 17/12 (chỉ đọc, đừng đo lại).** "Hủy trước khi gửi" = đã hủy + không có mã vận đơn + `returnStatus = NONE`.

- Sao kê thật: 114.725 / 114.725 đơn loại này ở 256 gian trong 90 ngày đều 0 đ cước, phí, thuế, tiền về; giá hàng hoàn đủ. Không có ngoại lệ.
- Số ước tính (Get Unsettled Transactions) thì sai theo ba dạng:
  - (a) TikTok trả cước chiều đi dù đã hủy: 31 đơn mới (348.000 đ, 14 gian) + 9 đơn cũ (152.100 đ, 6 gian). Đây là ca khách hỏi.
  - (b) Chỉ có dòng hoàn, thiếu dòng bán → tiền về âm gần bằng giá hàng: 3 đơn, lỗ ảo 616.418 đ.
  - (c) Số từ trước lúc hủy nằm nguyên: 337 đơn còn giữ phí (khoảng 16,2 tr); tiền về đã được Lãi/Lỗ chặn về 0, chỉ cột phí hiện sai.
- 9 đơn cũ kẹt vì gian đã ngắt kết nối hoặc ngừng đồng bộ, không còn lượt nào ghi đè.
- Shopee 30 ngày: 0 đơn hủy lệch cước. Đơn hủy Shopee vẫn giữ phí ước tính cũ (dạng c, 955 đơn không vận đơn / 71 tr phí), không vào tổng nào vì đơn hủy đã bị loại — CHƯA sửa, chỉ ghi lại. Lazada không có số ước tính.

**Đã làm** (`backend/src/integrations/tiktok/cancelled-before-ship.ts`, không migration, không gọi thêm sàn, web và app không đổi):

- Lượt lấy số ước tính: đơn khớp luật thì ghi đúng hình của sao kê thật (giá hàng hoàn đủ, còn lại 0).
- Lúc đơn chuyển sang hủy (webhook, quét lô, làn đọc mới đều qua `upsertOrderTx`): đưa số ước tính đang lưu về 0 ngay trong giao dịch ghi đơn.
- Script chạy bù `backend/scripts/tiktok-cancelled-before-ship-sweep.ts` (mặc định chỉ đếm, `--apply` mới ghi; chạy lại vô hại).
- ⛔ Không áp cho đơn đã có mã vận đơn hoặc có trục hoàn: riêng nhóm hủy khi đang giao có 197 đơn / 7,84 tr cước ước tính, có thể là thật. Sao kê thật vẫn ghi đè như cũ.

**Kiểm:** 12 test mới đạt; gỡ bản sửa thì 4 ca đỏ. Toàn bộ backend 4.093 đạt, 7 đỏ đúng bằng 7 ca đỏ trên mã gốc. Quảng cáo: hòa vốn chỉ đọc đơn đã có sao kê thật và loại đơn hủy nên không đổi số. CHƯA chạy trên prod.

**Prod 17/12:** web + worker chạy `8ef77dbf` từ 21:55. Đếm thử 21:57: 395 đơn / 58 gian, cước sai 484.700 đ, lỗ ảo 1.101.118 đ. CHƯA `--apply`: anh "Để sau" → hoãn, chờ anh gọi.

**Khi chạy bù:** chạy script trên Shell worker (đếm trước, rồi `--apply`), kỳ vọng khoảng 395 đơn; soi lại đơn 587864252821309068 phải biến khỏi danh sách Truy thu phí ship.

## 5. SQL đã chạy (chỉ đọc, chạy lại được)

```sql
-- phân loại nguyên nhân TikTok + gian của một chủ shop, 30 ngày
with l as (
  select o."shippingStatus", o."returnStatus", o."shippingFeeDiff" d, o."shippingDisputeStatus" ds, t.*
  from "Order" o join "Channel" c on c.id=o."channelId"
  left join tiktok_order_settlements t on t."orderId"=o.id
  where c."channelName"='TIKTOK' and o."createdAt" > now() - interval '30 days' and o."shippingFeeDiff" > 0
), cls as (
  select d, ds, case
    when "orderId" is null then '0_chua_co_sao_ke'
    when "shippingStatus"='CANCELLED' and "returnStatus"='NONE' then '1_huy_sau_gui'
    when "returnStatus"<>'NONE' or "shipReturn"<0 then '2_khach_hoan'
    when "shipOther"<0 then '3_phu_phi_logistics'
    when "shipSellerDiscount"<0 then '4_shop_tro_gia_ship'
    when "shipCustomerPaid"=0 and "shipPlatformDiscount"=0 and "shipSubsidy"=0 then '5_shop_chiu_toan_bo_cuoc'
    when "shipPlatformDiscount">0 or "shipSubsidy">0 then '6_cuoc_vuot_tro_gia_san'
    else '7_khac' end k
  from l)
select k, count(*), sum(d), count(*) filter (where ds='CHO_KHIEU_NAI') from cls group by k order by 1;
```
