# Sản phẩm trên sàn — thiết kế lại (khảo sát 05/11/2026; cả 4 lát ĐÃ LÀM trên local — mục 12 + 13; ĐÃ PUSH 05/11 09:15, prod OK)

> Anh Trung 05/11: "Phần sản phẩm sàn đang quá rối. Cần phương án chuyên nghiệp hơn, khảo sát trong và ngoài nước. Suy nghĩ kỹ việc
> nối sản phẩm sàn vào kho tổng hay làm ngược lại thì hợp lý. Đặc biệt quan tâm trải nghiệm và thao tác của khách."
> Mục 0–11 là bản khảo sát + thiết kế; **mục 12 là phần đã làm** (anh bảo làm hết trên local, em tự quyết 5 câu mục 10). Đọc mục 0 rồi mục 12. **Mục 13 (anh chốt lại): trang CHỈ NỐI, đã gỡ mọi đường "Đưa vào kho" / "Tạo SKU" — mục 13 thắng các mục trước.**
> Nguyên tắc nền (docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 0): Tổng kho = hàng của mình, SKU chuẩn là tài sản; nối gian là việc của khách.

## 0. Kết luận một phút

1. **Hướng nối: kho là mỏ neo, sàn là hàng đợi.** Mọi nền tảng khảo sát (Sellbrite, Linnworks, Shopify Marketplace Connect, BigSeller,
   Sapo, UpBase) đều làm cùng một kiểu: *danh sách việc* là các listing trên sàn chưa nối, *đích* là sản phẩm kho. Không ai bắt khách
   đứng từ kho đi tìm từng listing. Lý do: thứ "sai" là listing (chưa biết nó là hàng nào), thứ "đúng" là kho. Hubsell đang đúng
   hướng này; cái rối không nằm ở hướng mà ở **cách bày việc**.
2. **Việc thật của khách không phải "nối" mà là ba việc khác nhau**, hiện bị trộn vào một bảng: (a) *đưa hàng sàn vào kho lần đầu*
   (shop anh: 2.036/2.419 chưa nối → đây là việc chính, làm theo LÔ, không thể gõ từng dòng); (b) *nối một sản phẩm lẻ* khi
   mã không khớp (việc hiếm, cần một hộp chọn tốt); (c) *dọn rác* (1.155 listing "sàn đã gỡ" đang nằm lẫn trong hàng đợi và không
   bao giờ cần nối).
3. **Màn hình mới**: bảng **theo sản phẩm sàn, mỗi sản phẩm một dòng, không bung sẵn**; mỗi dòng một chip trạng thái và MỘT nút
   chính theo trạng thái; nối chi tiết làm trong **ngăn kéo** bên phải (phân loại sàn ↔ SKU kho); tạo vào kho theo lô có **bảng rà
   mã** trước khi tạo; listing sàn đã gỡ **ẩn mặc định**; sản phẩm không muốn quản lý có nút **Bỏ qua**. Bỏ ô gõ mã + 2 nút trên
   từng phân loại, bỏ bung sẵn mọi dòng, bỏ 5 chip + 2 select + ô tìm chen một hàng.
4. **Tự khớp vẫn chỉ trùng mã chính xác** (luật anh chốt, memory `feedback-khach-phai-dat-sku-giong-nhau`); học Sapo thêm *chế độ an
   toàn*: mã sàn trùng với nhiều SKU kho hoặc nhiều listing cùng mã → không tự nối, đưa vào nhóm "Cần rà".

## 1. Vì sao trang hiện tại rối (mổ xẻ ảnh anh gửi)

| # | Thấy gì | Vì sao gây rối |
| --- | --- | --- |
| 1 | Hai câu dẫn (dòng đèn + "Sản phẩm thô kéo từ…") trước khi tới việc | Hai lần giải thích, không câu nào nói "anh cần làm gì bây giờ". |
| 2 | Hàng lọc: 5 chip đếm + 2 select + ô tìm, chen một hàng | 5 chip là 2 chiều khác nhau (nối / trạng thái sàn) đặt cạnh nhau như một dãy. |
| 3 | Mọi sản phẩm **bung sẵn** mọi phân loại | 2.419 sản phẩm × ~3 phân loại = bảng dài vô tận; mắt không tìm được "sản phẩm" nữa, chỉ thấy dòng. |
| 4 | Mỗi phân loại một **ô gõ mã** + nút **Nối** + nút **Tìm** | 3 điều khiển × hàng nghìn dòng. Gõ mã là thao tác của người đã thuộc mã kho — khách mới không thuộc. |
| 5 | Dòng đã nối lại có 2 nút khác (**Đổi**, **Gỡ nối**) | Bốn kiểu nút cùng một cột, tùy dòng — không học được quy luật. |
| 6 | Nút "Tạo SKU kho (2)" ở dòng cha, nằm trong cột "Mã SKU Tổng kho" | Hành động quan trọng nhất của khách mới bị giấu trong một ô bảng. |
| 7 | Hai nút lớn "Tự khớp + tạo SKU" (đen) và "Đồng bộ từ sàn" (xanh) ngang hàng | Một cái là việc nguy hiểm (tạo hàng loạt), một cái là việc phụ (kéo lại danh mục) — cùng cỡ, cùng tầm mắt. |
| 8 | "Sàn đã gỡ 1.155" nằm lẫn trong "Chưa liên kết 2.036" | Khoảng một nửa hàng đợi là rác; khách tưởng mình còn 2.036 việc. |
| 9 | Không có "Bỏ qua" | Quà tặng 0 đ, combo, mẫu thử… khách không muốn quản tồn vẫn đếm là "chưa nối" mãi mãi. |
| 10 | Đích của liên kết là *mã* chứ không phải *sản phẩm kho* | Khách phải nghĩ bằng mã; hộp chọn theo tên có nhưng là nút phụ "Tìm". |
| 11 | Không có bước xác nhận cho việc hàng loạt | "Tự khớp + tạo SKU" tạo 2.000 SKU một phát, mã lấy nguyên từ sàn kể cả mã lỏng — ngược với mục 0 QUAN-LY-KHO. |

Kết luận: trang được thiết kế cho **một người thuộc mã, nối tay từng dòng** (khách 22/10 xin "kiểu Salework"). Khách đó có thật nhưng là
thiểu số; đa số (như shop anh) đứng trước 2.000 listing chưa nối và cần đưa hàng vào kho theo lô.

## 2. Số liệu shop anh (ảnh 05/11) nói gì

| Số | Ý nghĩa |
| --- | --- |
| 2.419 sản phẩm sàn, **2.036 chưa nối (84 %)** | Việc chính là nhập kho lần đầu theo lô, không phải nối lẻ. |
| 383 đã nối | Nối tay/khớp mã đã chạy một phần — những cái này là chuẩn để học. |
| **1.155 "sàn đã gỡ" (48 %)** | Gần nửa bảng là listing không còn bán. Mặc định phải ẩn khỏi hàng đợi; chỉ hiện khi khách cố ý lọc. |
| Túi TUI002: 3 phân loại, nối 1/3 | Có ca *nối một phần* — trạng thái cần tách riêng, vì tồn sẽ đẩy lệch giữa các màu. |
| Thắt lưng TLN009-B / TLN013-B: mã sàn chuẩn, 4/4 chưa nối | Mã có, kho chưa có → "Đưa vào Tổng kho" một bấm là đúng việc, không cần gõ gì. |

→ Trước khi code lát 1 nên chạy SQL prod (chỉ đọc) đếm trên toàn bộ khách: tỷ lệ chưa nối, tỷ lệ delisted, tỷ lệ listing có mã sàn
hợp lệ vs mã máy/trống, tỷ lệ nối một phần. Số này quyết định ưu tiên lát 2 (tạo theo lô) có đáng làm trước không.

## 3. Khảo sát: người khác bày việc thế nào

| Nền tảng | Đơn vị việc | Tự khớp | Nối tay từ phía nào | Tạo mới từ listing | Trùng / thiếu mã | Điểm đáng học |
| --- | --- | --- | --- | --- | --- | --- |
| **Sellbrite** (US) | Listing trên sàn; lọc "Unlinked" | Theo SKU khi import | Từ listing: "Find & Link Product" → hộp tìm theo SKU/tên | "Build product" chỉ khi kho chưa có | Mã khác nhau → nối tay; cảnh báo import tạo trùng | Một nút trên listing, hộp tìm theo tên; khuyên sửa mã sàn cho trùng |
| **Linnworks** (UK) | Channel Mapping: listing trái, kho phải, đếm Linked/Unlinked | "Link All by SKU" | Chọn listing → nút Link | "Create All" cho listing không có hàng kho | Đổi SKU phải gỡ nối rồi nối lại | Đếm rõ hai số; tạo-tất-cả cho phần còn lại |
| **Shopify Marketplace Connect** | Listing, chia 3 nhóm **Ready to list / Close match / No match** | SKU, UPC, tên | Dropdown "Shopify SKU" ngay trên dòng → "Confirm match" | Không (phải có SP Shopify) | Close match phải duyệt | **Nhóm theo độ chắc + "Approve all" + "Review matches" trước khi link** — luồng duyệt theo lô tốt nhất |
| **BigSeller** (SEA) | Merchant SKU (kho) ↔ Store SKU (sàn); lọc Unmapped | "Auto Mapping" trùng tên mã, không phân biệt hoa thường, có luật tiền/hậu tố | Màn "By Product" chọn từng cái; import Excel | "Auto Create Merchant SKUs" khi đơn về mang mã lạ | Đổi tên mã sàn = đứt nối | Hai khái niệm mã rất rõ; tạo mã kho từ đơn về |
| **Sapo** (VN) | Sản phẩm sàn | Theo SKU; **chế độ an toàn** chỉ nối SKU duy nhất | Từ sản phẩm sàn; **nối ngay trên màn đơn hàng** chưa mapping | Tạo SP Sapo từ sàn, nối đúng listing nguồn | **Tab "Sản phẩm trùng SKU"** để rà tay; có lịch sử liên kết | Trùng mã không tự nối; nối tại đơn hàng; log |
| **UpBase** (VN) | Sản phẩm sàn | — | Từ sản phẩm sàn | "Tạo sản phẩm kho" từng cái và **hàng loạt** | Lọc đã/chưa liên kết kho | Tạo kho hàng loạt từ sàn là hành động hạng nhất |
| **Salework** (VN, mẫu 22/10) | Phân loại sàn | — | Ô gõ mã kho trên từng phân loại | Tạo SP kho cho cả sản phẩm | — | Nhanh cho người thuộc mã; chính là bản Hubsell đang có |

Ba điều rút ra: (1) **không ai nối từ kho ra sàn làm luồng chính**, nhưng ai cũng cho tạo kho từ sàn hàng loạt; (2) nền tảng tốt nhất
(Shopify) không bắt người dùng gõ gì — *máy đề xuất, người duyệt theo lô, có bước xem lại trước khi áp*; (3) VN (Sapo) coi trùng mã là
ca phải rà tay, không tự quyết.

## 4. Trả lời câu hỏi lớn: nối sàn → kho hay kho → sàn?

**Cả hai chiều phải có, nhưng không ngang hàng:**

| | Sàn → kho (hàng đợi) | Kho → sàn (đường phụ) |
| --- | --- | --- |
| Ai dùng | Khách mới, khách vừa đăng hàng mới trên sàn, khách dọn listing | Khách đã có kho chuẩn, đang đứng ở một SKU và hỏi "nó bán ở gian nào?" |
| Câu hỏi | "Listing này là hàng nào trong kho?" | "SKU này đang nối những listing nào, còn thiếu gian nào?" |
| Vì sao là chính | Listing là thứ *chưa biết danh tính* → phải có người gán. Hàng đợi tự nhiên là tập listing chưa nối. | SKU kho đã biết danh tính; từ kho đi tìm listing là đi tìm kim trong 2.419 cái. |
| Chỗ đặt | Trang **Sản phẩm trên sàn** | Tổng kho › dòng SKU › "Bán trên" / "Nối gian" (đã có, giữ) |

Năm nguyên tắc thiết kế rút từ đó:
1. **Đơn vị việc là SẢN PHẨM sàn, không phải phân loại.** Phân loại chỉ hiện khi mở sản phẩm.
2. **Đích là SẢN PHẨM KHO (tên + mã), không phải mã.** Khách chọn bằng tìm tên/mã; máy ghép phân loại theo mã, khách sửa chỗ lệch.
3. **Mỗi trạng thái một hành động chính.** Chưa nối → "Nối" hoặc "Đưa vào Tổng kho"; nối một phần → "Nối nốt"; đã nối → không nút, chỉ ⋯.
4. **Việc hàng loạt phải có bước xem lại.** Tự khớp và Tạo theo lô đều hiện bảng kết quả dự kiến → khách duyệt → áp.
5. **Rác không nằm trong hàng đợi.** Sàn đã gỡ và Bỏ qua ẩn mặc định, có số đếm riêng để tìm lại.

## 5. Mô hình trạng thái một sản phẩm sàn

```
            ┌────────────┐  tất cả phân loại đã nối   ┌──────────┐
   kéo về → │  CHƯA NỐI  │ ─────────────────────────→ │  ĐÃ NỐI  │
            └────────────┘                            └──────────┘
                 │  nối 1..n-1 phân loại                   ▲
                 ▼                                         │ nối nốt
            ┌──────────────┐ ──────────────────────────────┘
            │ NỐI MỘT PHẦN │   (cảnh báo: tồn các màu còn lại không đẩy)
            └──────────────┘
   Cờ chéo (độc lập với trên): SÀN ĐÃ GỠ (listing không còn trên sàn) · BỎ QUA (khách không quản tồn món này)
```

- Hàng đợi mặc định = CHƯA NỐI + NỐI MỘT PHẦN, **không** gồm Sàn đã gỡ / Bỏ qua.
- "Bỏ qua" là cột mới `ChannelProduct.ignoredAt` (hoặc cờ ở cấp sản phẩm sàn); bỏ qua rồi vẫn nhận đơn, chỉ không đếm là việc.
- Số đếm trên dải tóm tắt: **Cần nối N** (hàng đợi) · Đã nối M · Sàn đã gỡ K · Bỏ qua J.

## 6. Màn hình mới

### 6.1 Khung trang

```
Sản phẩm trên sàn                                                   [Lấy sản phẩm mới từ sàn]
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Cần nối 881 ●   Đã nối 383   Sàn đã gỡ 1.155   Bỏ qua 0        [Mọi sàn ▾] [Mọi gian ▾] [Tìm… ] │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
 Đã chọn 0   [Tự khớp mã trùng]  [Đưa vào Tổng kho…]  [Bỏ qua]                  ← thanh hàng loạt, hiện khi tick
┌────┬──────────────────────────────────────┬──────────┬────────────┬───────────────┬────────────────┐
│ ☐  │ Sản phẩm trên sàn                    │ Phân loại│ Giá · Tồn  │ Trạng thái    │                │
├────┼──────────────────────────────────────┼──────────┼────────────┼───────────────┼────────────────┤
│ ☐  │ ▸ [ảnh] Túi đeo chéo nam… TUI002     │ 3        │ 230.000 · 0│ ● Nối 1/3     │ [Nối nốt]   ⋯  │
│    │   Shopee · DarkMan Store · 2859702393│          │            │               │                │
│ ☐  │ ▸ [ảnh] Thắt lưng da nam… TLN009     │ 4        │ 110.000·39 │ ○ Chưa nối    │ [Đưa vào kho] ⋯│
│ ☐  │ ▸ [ảnh] Áo thun cotton… (mã máy)     │ 2        │ 135.000 · 7│ ○ Chưa nối    │ [Nối]        ⋯ │
└────┴──────────────────────────────────────┴──────────┴────────────┴───────────────┴────────────────┘
```

- **Một dòng = một sản phẩm sàn, thu gọn.** Bấm ▸ mới bung phân loại (chỉ đọc: tên phân loại, mã sàn, tồn sàn, mã kho đã nối).
- **Nút chính đổi theo ngữ cảnh**: mã sàn hợp lệ & kho chưa có → **Đưa vào kho** (tạo + nối, một bấm, không gõ); mã sàn trùng SKU kho
  có sẵn → **Nối** (một bấm, vì chắc); mã máy / trống → **Nối** mở ngăn kéo; nối một phần → **Nối nốt**; đã nối → chỉ ⋯ (Gỡ nối, Đổi).
- Menu ⋯: Mở ngăn kéo, Bỏ qua / Bỏ cờ bỏ qua, Xem trên sàn, Gỡ nối.
- Hai nút lớn hiện tại bỏ: "Đồng bộ từ sàn" thành nút phụ góc phải (đổi tên **Lấy sản phẩm mới từ sàn**, đúng chữ bên Sao chép);
  "Tự khớp + tạo SKU" tách làm hai hành động hàng loạt có bước xem lại (6.3, 6.4).
- Lọc: dải số là bộ lọc (bấm số = lọc), còn lại chỉ 2 select + 1 ô tìm. Chip "Đang bán trên sàn" bỏ (đã là mặc định khi ẩn Sàn đã gỡ).

### 6.2 Ngăn kéo "Nối sản phẩm" (drawer phải, ~560px)

```
┌ Nối: Túi đeo chéo nam chống nước… (Shopee · DarkMan Store) ───────────────────────── ✕ ┐
│ Hàng kho:  [🔍 Tìm theo tên hoặc mã kho…                      ]   hoặc  [+ Tạo mới từ listing] │
│            ● TUI002 — Túi đeo chéo nam chống nước (3 phân loại)   ← gợi ý vì mã trùng          │
│ ───────────────────────────────────────────────────────────────────────────────────────────── │
│ Phân loại sàn        Mã sàn            →   SKU kho                                             │
│ Đen                  TUI002 (Đen)      →   [TUI002-DEN ▾]          ✓ khớp mã                   │
│ Xám                  TUI002 (Xám)      →   [TUI002-XAM ▾]          đã nối                      │
│ Xanh                 TUI002 (Xanh)     →   [— chọn — ▾]  (gợi ý: TUI002-XANH)  [Tạo SKU này]   │
│ ───────────────────────────────────────────────────────────────────────────────────────────── │
│ ☐ Lấy tồn trên sàn làm tồn ban đầu cho SKU tạo mới                                              │
│                                                         [Hủy]   [Nối 2 phân loại]              │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Chọn **sản phẩm kho** (dòng cha) một lần → máy ghép từng phân loại theo mã trùng, rồi theo tên phân loại trùng; chỗ không ghép được
  để trống kèm gợi ý. Khách chỉ sửa chỗ lệch bằng dropdown (chỉ liệt kê phân loại của sản phẩm kho đã chọn, nên ngắn).
- "Tạo SKU này" cho một phân loại thiếu: sinh mã theo mã gốc của sản phẩm kho + đuôi phân loại (luật `variantSkuSuffix` sẵn có), bắt
  đúng mẫu SKU — đúng nguyên tắc mục 0 QUAN-LY-KHO (mọi cửa vào kho ra mã chuẩn).
- Cùng ngăn kéo dùng cho chiều ngược (Tổng kho › Nối gian): mở với sản phẩm kho cố định, ô tìm chuyển sang tìm listing.

### 6.3 Tự khớp mã trùng — có bước xem lại (học Shopify + Sapo)

Bấm → hộp kết quả dự kiến, 3 nhóm: **Khớp chắc** (mã sàn = đúng một SKU kho) · **Cần rà** (mã sàn trùng ≥2 SKU kho, hoặc ≥2 listing
khác gian cùng mã nhưng khác tên/giá nhiều) · **Không khớp**. Khách bỏ tick dòng không muốn → **Áp N liên kết**. Chỉ nhóm Khớp chắc được
áp; Cần rà đi vào ngăn kéo từng cái. Không có gợi ý mờ theo tên/giá (anh chốt 22/10: chỉ trùng mã) — nếu sau này anh đổi ý, nhóm
"Gần khớp" cắm vào đúng chỗ này.

### 6.4 "Đưa vào Tổng kho" theo lô — có bảng rà mã

Tick N sản phẩm (hoặc "mọi sản phẩm chưa nối ở gian này") → bảng rà:

```
Sản phẩm sàn                 Phân loại   Mã sàn                     Mã gốc kho        Kết quả
Thắt lưng da nam TLN009      4           TLN009-B, TLN013-B, …      (giữ mã sàn)      tạo 4 SKU, nối 4
Áo thun cotton (mã máy)      2           SPE-1234-1, SPE-1234-2     [ATC-01   ]  ●    tạo ATC-01-DEN, ATC-01-TRANG
Dầu gội nhuộm (51)           51          DGB-01 … DGB-51            (giữ mã sàn)      tạo 51, nối 51
                                                                                  [Tạo 57 SKU & nối]
```

- Dòng mã sàn hợp lệ: giữ nguyên, không gõ. Dòng mã máy / trống / ngắn sai mẫu: ô **Mã gốc** bắt buộc (đỏ tới khi điền), máy sinh mã
  phân loại. Trùng với kho có sẵn → báo ngay, đổi sang "Nối" thay vì tạo.
- Đây là nơi 2.036 listing của shop anh được xử lý trong vài phút thay vì vài ngày; cũng là nơi áp "SKU chuẩn là việc của mình".
- **Khác với "Sao chép từ sàn" ở Tổng kho**: ở đó là chép thành hàng ĐỘC LẬP (không nối) cho khách muốn quản kho trước; ở đây là
  *nhập kho từ sàn và nối luôn*, vì danh tính đã rõ (cùng mã, cùng nguồn). Cần anh xác nhận hai nghĩa này (mục 10, câu 2).

### 6.5 Chỗ khác liên quan (lát sau)

- **Nối ngay trên đơn hàng** (Sapo, BigSeller): đơn về có dòng chưa nối → nhãn + nút "Nối" mở cùng ngăn kéo. Đây là lúc khách *đau* nhất
  (đơn không trừ kho), nên tỷ lệ hoàn thành cao hơn mọi lời nhắc.
- **Tổng kho › dòng SKU**: cột "Bán trên" giữ; "Nối gian" mở ngăn kéo chiều ngược.
- **Lịch sử liên kết** (Sapo có): ai nối / gỡ gì lúc nào — ghi `InventoryLog`-kiểu riêng hoặc OpsActivity; cần cho shop có nhân viên.

## 7. Đo thao tác trên ba kịch bản

| Kịch bản | Hiện tại | Thiết kế mới |
| --- | --- | --- |
| Khách mới, 2.000 listing, mã sàn chuẩn ~70 % | Tự khớp + tạo SKU một phát (không xem lại, mã lỏng cũng thành SKU) hoặc gõ 2.000 ô | Tick tất cả → bảng rà → điền mã gốc cho ~30 % sản phẩm mã máy → một nút. Ước 10–20 phút, mã sạch 100 %. |
| Khách có kho chuẩn, 300 SKU, mã sàn lệch tiền tố | Gõ mã kho vào từng phân loại (≈ 900 ô) | Tự khớp → nhóm Không khớp 300 → mở ngăn kéo từng sản phẩm, chọn sản phẩm kho một lần, máy ghép phân loại theo tên: ≈ 300 lần chọn thay vì 900 lần gõ. (Lát sau: luật tiền/hậu tố như BigSeller giảm về gần 0.) |
| Một sản phẩm mới đăng hôm nay, 3 màu | Bấm Đồng bộ từ sàn → cuộn tìm → gõ 3 ô | Lấy sản phẩm mới từ sàn → dòng mới lên đầu hàng đợi, nút **Đưa vào kho** một bấm. |

## 8. Bỏ gì so với hiện tại, vì sao

- Bỏ **bung sẵn mọi phân loại** → bảng theo sản phẩm. (Salework-style vẫn còn: mở ngăn kéo là thấy đủ phân loại, gõ được.)
- Bỏ **ô gõ mã trên từng dòng** → chọn sản phẩm kho rồi máy ghép. Người thuộc mã vẫn gõ được trong ô tìm của ngăn kéo (tìm theo mã).
- Bỏ **2 nút lớn ngang hàng** → một nút phụ "Lấy sản phẩm mới từ sàn" + thanh hàng loạt hiện khi tick.
- Bỏ **"Tự khớp + tạo SKU" một phát** → hai việc tách bạch, mỗi việc có bước xem lại.
- Bỏ chip "Đang bán trên sàn / Sàn đã gỡ" khỏi hàng lọc → thành số đếm trên dải, Sàn đã gỡ ẩn mặc định.
- Giữ: `view=grouped` backend, `link-by-sku`, `createProductsFromChannelProducts`, hộp Tự khớp (chỉ thêm bước xem lại), "Nối thêm gian
  cho SKU X" (chuyển thành ngăn kéo chiều ngược), dải đích.

## 9. Lộ trình lát (mỗi lát độc lập, kiểm local 1280/1440 sáng tối)

| Lát | Việc | Backend đụng |
| --- | --- | --- |
| **1. Bảng theo sản phẩm + ngăn kéo + rác ra khỏi hàng đợi** | Dải 4 số, bảng thu gọn, nút chính theo trạng thái, ngăn kéo nối (chọn SP kho → ghép phân loại), cờ Bỏ qua, ẩn Sàn đã gỡ mặc định | Cột `ignoredAt`; `GET /mappings?view=grouped` trả thêm trạng thái gộp (linked/partial/unlinked) + đếm 4 nhóm; `POST /mappings/link-batch {pairs[]}` |
| **2. Đưa vào Tổng kho theo lô với bảng rà mã** | Chọn N sản phẩm → bảng rà → tạo + nối; luật mã chuẩn | Dùng lại `createProductsFromChannelProducts` với `skuById`, thêm kiểm `SKU_PATTERN` + trùng kho |
| **3. Tự khớp có bước xem lại + chế độ an toàn** | Hộp 3 nhóm, Cần rà khi mã trùng nhiều nơi | `autoMatchChannelProducts` tách thành `preview` + `apply` |
| **4. Nối trên đơn hàng + lịch sử liên kết** | Nhãn ở Chờ xử lý, ngăn kéo tại chỗ; log ai nối gì | Bảng/log liên kết |

Lát 1 là lát thay đổi cảm nhận nhiều nhất; lát 2 là lát cứu shop anh (2.036 listing). Em đề xuất làm 1 rồi 2 liền nhau.

## 10. Năm câu cần anh chốt

1. **Hướng**: đồng ý "kho là mỏ neo, sàn là hàng đợi" (mục 4) — Sản phẩm trên sàn là hàng đợi việc, Tổng kho chỉ giữ "Nối gian" làm đường phụ?
2. **Hai nghĩa của "tạo từ sàn"**: ở Sản phẩm trên sàn, "Đưa vào Tổng kho" = tạo **và nối luôn** (danh tính rõ); ở Tổng kho, "Sao chép từ
   sàn" = tạo **độc lập**. Giữ cả hai với tên khác nhau, hay gộp về một nghĩa?
3. **Ẩn "Sàn đã gỡ" mặc định** và thêm cờ **Bỏ qua** (cột mới) — đồng ý?
4. **Tự khớp vẫn chỉ trùng mã**; có cho em làm thêm luật tiền/hậu tố do khách khai (kiểu BigSeller: "mã sàn = DM-" + mã kho) ở lát 3 không?
5. **Người thuộc mã (khách Salework 22/10)**: với thiết kế mới họ gõ mã trong ô tìm của ngăn kéo (1 lần/sản phẩm) thay vì 1 ô/phân loại.
   Anh có cần giữ thêm chế độ "gõ mã từng dòng" như hiện tại không? Em đề xuất **không**, để một cách làm.

## 11. Nguồn khảo sát (đọc 05/11/2026)

- Sellbrite — [Step 4: Link listings to products](https://support.sellbrite.com/en/articles/3367178-step-4-link-listings-to-sellbrite-products), [Why you need SKUs](https://support.sellbrite.com/en/articles/3367160-why-you-need-skus), [Build products with listing imports](https://intercom.help/sellbrite/en/articles/3367210-build-products-with-listing-imports)
- Linnworks — [Inventory linking](https://desktop.linnworks.com/Doc/inventory_linking), [Rakuten UK inventory mapping](https://desktop.linnworks.com/Doc/Rakuten_UK_InventoryMapping.html), [Sears inventory mapping](https://www.linnworks.com/Doc/Sears_Inventory_Mapping.html)
- Shopify — [Link existing marketplace listings to Shopify products](https://help.shopify.com/en/manual/online-sales-channels/marketplace-connect/products/link-existing)
- BigSeller — [SKU Mapping](https://help.bigseller.pro/en_US/detailPage/4/1/3415/content), [Master product management](https://www.bigseller.pro/blog/articleDetails/3029/How-to-Manage-Multiple-E-Commerce-Stores-Easily-with-Master-Product-Management.htm)
- Sapo — [Liên kết sản phẩm sàn](https://www.sapo.vn/cap-nhat-tinh-nang/lien-ket-san-pham-san), [Nâng cấp luồng kết nối sàn 4 bước](https://www.sapo.vn/cap-nhat-tinh-nang/nang-cap-luong-ket-noi-san-tmdt), [Liên kết sản phẩm trên màn hình đơn hàng](https://www.sapo.vn/cap-nhat-tinh-nang/Lien-ket-san-pham-tren-man-hinh-don-hang-kenh-san-TMDT)
- UpBase — [Sản phẩm sàn](https://upbase.gitbook.io/ups/tinh-nang-san-pham/van-hanh/san-pham/san-pham-san)
- Salework — mẫu khách gửi 22/10/2026 (docs/HANG-HOA-CHA-CON-PHAN-LOAI.md mục 2.6)
- Hubsell hiện tại — `frontend/src/components/products/link-manager.tsx`, `backend/src/routes/mappings.ts`, docs/HANG-HOA-CHA-CON-PHAN-LOAI.md mục 2.5–2.7, docs/KHAO-SAT-SAO-CHEP-SAN-PHAM-DANG-HANG-LOAT-29-10.md (đối thủ 29/10)

## 12. ĐÃ LÀM cả 4 lát trên local (05/11/2026, anh: "làm tất cả các lát trên local không cần hỏi lại") — commit local, CHƯA push

**Năm câu mục 10 em tự quyết theo đề xuất:** (1) giữ hướng sàn = hàng đợi, kho = đích; (2) giữ hai nghĩa — ở đây "Đưa vào kho" = tạo + nối,
ở Tổng kho "Sao chép từ sàn" = độc lập; (3) ẩn Sàn đã gỡ mặc định + cờ Bỏ qua; (4) CHƯA làm luật tiền/hậu tố mã; (5) bỏ chế độ gõ mã từng dòng.

**Mã (web):** `components/products/channel-products/` thay `link-manager.tsx` (đã xóa): `channel-products-page.tsx` (dải 4 số, lọc sàn/gian/tìm,
thanh hàng loạt, bảng theo sản phẩm thu gọn, ▸ bung phân loại chỉ đọc, menu ⋯), `link-drawer.tsx` (ngăn kéo nối), `bulk-create-dialog.tsx`
(bảng rà mã), `auto-match-dialog.tsx` (xem lại 2 nhóm + đếm không khớp), `mapping-history-dialog.tsx`, `shared.ts` (gom nhóm, trạng thái,
luật mã chuẩn, gợi ý ghép phân loại). Trang `/products/marketplace` bọc `ChannelProductsPage`. Trang Đơn hàng: `order-products-cell.tsx` có nút
"Nối kho" trên dòng `productId null`, mở cùng ngăn kéo (`source="order"`).

**Mã (backend, `routes/mappings.ts`):** `GET /mappings?view=grouped&bucket=queue|linked|delisted|ignored` (HAVING theo nhóm; trả mọi phân loại
của sản phẩm + `buckets` đếm 4 nhóm theo SẢN PHẨM); `POST /ignore`; `POST /link-batch {pairs}` (≤ 500, cùng hậu xử lý với /link); `GET
/auto-match/preview`; `GET /lookup?channelId&sku`; `GET /logs`; ghi lịch sử ở /link, /link-by-sku, /unlink, /create-products, /ignore,
/link-batch. Schema: `ChannelProduct.ignoredAt`, bảng `mapping_logs` (migration `20261105090000_channel_product_ignore_mapping_logs`, khóa
ChannelProduct có thử lại, RLS). `GET /orders` trả thêm `items.productId`.

**Chỉnh so với bản thiết kế sau khi soi local:**
- **Nút chính của sản phẩm chưa nối luôn là "Đưa vào kho"**: mã sàn chuẩn → một bấm; có mã máy / sàn để trống mã → "Đưa vào kho…" mở bảng rà
  mã cho riêng sản phẩm đó. Nút phụ **"Nối"** (nối với hàng kho có sẵn) đứng cạnh. Lý do: sản phẩm 51 phân loại có 1 mã trống mà mở ngăn kéo
  thì phải bấm 51 lần. Nối một phần → "Nối nốt" (ngăn kéo, phân loại chưa nối xếp lên đầu).
- **"Cần rà" của tự khớp** = cùng một gian có ≥ 2 phân loại mang cùng mã, hoặc SKU kho đang Ngừng bán (mã kho là duy nhất theo shop nên không
  có ca "một mã sàn ↔ hai SKU kho").
- **Nút "Nối kho" trên đơn chỉ hiện khi shop CÓ dùng kho** (trang đơn đang xem có ít nhất một dòng đã nối). Shop không nối gì thì mọi dòng đều
  chưa nối — hiện nút ở đó là nhắc việc khách không làm (mục 0 QUAN-LY-KHO).
- Ngăn kéo là hộp thoại rộng (chưa có primitive Sheet trượt phải) — cùng nội dung như mục 6.2.

**Lỗi tìm ra khi soi (đã sửa):** (a) sàn để TRỐNG mã (TikTok không có seller_sku về chuỗi rỗng) bị `createProductsFromChannelProducts` bỏ qua
lặng lẽ dù khách đã gõ mã gốc → nay dùng MÃ GỐC-ĐUÔI như mã máy; (b) `OR: []` của Prisma không lọc gì → tab trống ("Bỏ qua 0") hiện cả
bảng → trang không có nhóm thì không hỏi dòng; (c) **em đã thêm lớp `dark:` thủ công trái luật màu** (globals.css đã lật thang trong .dark) ở
cả mã mới lẫn 3 chỗ đã push sáng nay (viên số Đồng bộ tồn kho, dải kết quả phiếu kho, hộp vàng form sao chép) → gỡ hết 53 lớp, soi lại tối.

**Kiểm local (demo@hubsell.tech, cổng 4001, 1440 sáng + tối):** dải Cần nối 7 · Đã nối 8 · Sàn đã gỡ 10 · Bỏ qua 0; "Đưa vào kho…" sản phẩm 51
phân loại: thiếu mã gốc thì nút khóa, gõ DGB → tạo & nối, sang "Nối 50/51" (lộ lỗi a) → "Nối nốt": ngăn kéo tự chọn đúng sản phẩm kho, dòng
còn lại bấm Tạo SKU ra `DGB-MAU-SAC-DEN-TUYEN-SO-LUONG-3-GOI` → Đã nối 9; tick 2 → Bỏ qua → tab Bỏ qua 2 → Bỏ cờ; Lịch sử ghi đủ CREATE /
IGNORE / UNIGNORE; Tự khớp (0 khớp, 6 không khớp); tab trống đúng câu; trang Đơn hàng có nút Nối kho, dòng không có trong danh mục báo đúng.
tsc FE/BE + eslint sạch; đã dọn dữ liệu thử (10 SKU demo như cũ). **Chưa thử:** ca tự khớp có cặp thật (demo không có mã trùng), chiều ngược
"Nối vào X" từ Tổng kho bằng tay trên UI (đã soi mã + tsc), gian thật, 1280.

**Chưa làm / nợ:** luật tiền/hậu tố mã (câu 4); `one-click-link-dialog.tsx` + `/quick-link` cũ vẫn còn (Tổng kho dòng trống, hộp Cài đặt đồng
bộ) — nên thay bằng luồng mới ở lát sau; tour Kho `/guide` còn tả UI cũ; mobile chưa có; số liệu prod (tỷ lệ chưa nối / delisted / mã máy)
chưa đo.

## 13. Anh chốt lại 05/11 (sau khi xem local): trang này CHỈ NỐI, không tạo sản phẩm kho — ĐÃ LÀM, ĐÃ PUSH 05/11 09:15 (9c15a9fa)

> Anh: "Không cần nút đưa vào kho, việc kiểm soát sản phẩm kho hoàn toàn sẽ nằm ở bên Kho tổng, nút Nối nay đổi thành Nối kho."

**Thay cho các ý ở mục 6, 9, 12 có chữ "Đưa vào kho" / "Tạo SKU" — đọc mục này là bản đúng. Đừng đề xuất thêm lại đường tạo SKU kho ở trang này.**

- **Gỡ:** nút chính "Đưa vào kho" / "Đưa vào kho…" trên từng dòng; nút "Đưa vào Tổng kho…" ở thanh hàng loạt; hộp bảng rà mã
  (`bulk-create-dialog.tsx` đã xóa); trong ngăn kéo nối gỡ ô "Tạo SKU" từng dòng và nút "Tạo SKU kho mới cho N phân loại chưa ghép".
  Lý do gỡ luôn phần trong ngăn kéo: cùng là tạo sản phẩm kho từ trang sàn, trái câu "hoàn toàn nằm ở bên Kho tổng".
- **Nút chính nay là "Nối kho"** (trước là nút phụ "Nối"); nối dở vẫn "Nối nốt"; chiều ngược vẫn "Nối vào <mã>". Tiêu đề ngăn kéo
  "Nối kho: <tên>". Menu ⋯ chỉ còn mục nối khi dòng không có nút chính mở ngăn kéo (Đã nối → "Xem / đổi liên kết"; tab Bỏ qua → "Nối kho…").
- **Hàng chưa có trong kho:** ngăn kéo báo "tạo sản phẩm này ở Tổng kho trước rồi quay lại nối" (chữ Tổng kho là link mở tab mới);
  phân loại chưa có SKU kho tương ứng thì để "chưa ghép" + một dòng chỉ sang Tổng kho. Tự khớp mã trùng đổi câu "Không khớp" tương ứng.
- **Giữ nguyên:** dải 4 số, Bỏ qua, Lịch sử, Tự khớp mã trùng (chỉ nối), nút "Nối kho" trên dòng đơn. Backend KHÔNG đổi:
  `POST /mappings/create-products` và `/link-by-sku` còn vì hộp "Tự khớp + tạo SKU" cũ (dòng trống Tổng kho, hộp Cài đặt đồng bộ)
  đang gọi — hộp đó nằm bên Tổng kho nên hợp nguyên tắc. `shared.ts` bỏ `unlinkedAllStandard`, `skuFromRoot`, `variantSkuSuffix`.
- **Hệ quả cần biết (em đã nói với anh):** khách mới có nghìn listing mà kho trống thì đường tạo hàng loạt từ sàn chỉ còn hộp "Tự khớp +
  tạo SKU" cũ ở Tổng kho; "Sao chép sản phẩm từ sàn" là từng sản phẩm một. Ngăn kéo chỉ tìm SKU kho ĐANG BÁN (SKU Ngừng bán không ra).
- **Kiểm local (demo, 1440 sáng + tối):** 7 dòng Cần nối đều một nút "Nối kho"; ngăn kéo không còn ô tạo; nối thật Áo thun → TUI-TOTE-01
  (Cần nối 7→6, Đã nối 8→9) rồi gỡ + xóa log thử, demo về 7/8/10/0; tsc + eslint sạch; không lớp `dark:`.
- **Prod 05/11 09:21 (shop công ty):** Render `9c15a9fa`, migration đã chạy, dải Cần nối 402 · Đã nối 125 · Sàn đã gỡ 189 · Bỏ qua 0; hộp nối mở
  đúng trên sản phẩm thật, Lịch sử rỗng. Chưa kiểm prod: bấm nối thật, Tự khớp, nút trên Đơn hàng, giao diện tối, 1280.

## 14. Mã sàn + nút sao chép trên bảng (05/11, anh xem prod: "khá đẹp và hợp lý", hỏi mã là gì, xin icon copy, nhờ khảo sát ngang hay xuống dòng) — ĐÃ LÀM, ĐÃ PUSH 05/11 09:37 (5d31435b), prod OK

- **Dãy số cạnh tên gian là MÃ SẢN PHẨM trên sàn (item id / product id), không phải id SKU.** Id SKU (mã phân loại / model id) là của
  từng phân loại → nay hiện ở dòng phân loại khi bấm ▸, cạnh mã SKU người bán, cũng có nút sao chép. Cùng quy ước với bảng Giá vốn và
  Tổng kho (`CopyIconButton` dùng chung). `shared.ts` thêm `channelModelId` (phần sau dấu "-" đầu của externalId; rỗng / "0" → không hiện).
- **Nút sao chép** cạnh cả hai mã; bấm không làm xổ/thu dòng. Vì nút nằm trong ô tên nên tách vùng bấm xổ/thu thành hai nút
  (mũi tên + ảnh, và tên) — không lồng button trong button.
- **Khảo sát ngang hay xuống dòng (đo local, ca rộng: gian TikTok "ANO Official Store" + mã 19 số):**
  | Cách bày | Cao mỗi dòng | 20 dòng | Tên gian bị cắt? |
  |---|---|---|---|
  | Cùng dòng với gian | 61 px | 1.220 px | Không từ 1280 trở lên (sau khi siết cột) |
  | Mã xuống dòng riêng | 76 px (+25 %) | 1.520 px | Không bao giờ |
  **Chốt: cùng dòng khi đủ chỗ, chật thì khối mã TỰ XUỐNG DÒNG** (`flex-wrap`): màn < 1280 hoặc tên gian rất dài → riêng dòng đó
  cao 76 px, không cắt tên gian, không cắt mã. Lý do giữ ngang: trang là hàng đợi (shop anh 402 sản phẩm) nên dòng thấp đáng giá hơn;
  ba dòng chữ (56 px) cao hơn ảnh 40 px nên muốn xuống dòng đẹp phải nâng ảnh lên 56 px = đổi cả mật độ bảng.
- **Siết cột để ô tên rộng ra:** các cột nhỏ đổi từ % sang px cố định (Phân loại 72 · Giá/Tồn 144 · Trạng thái 96 · Thao tác 160) —
  trước đây chia %, màn rộng thì trống giữa các cột mà tên vẫn bị cắt (ảnh anh gửi). Màn 1700: ô tên 842 px (trước ~690). Bảng thêm
  `min-w-[880px]` + cuộn ngang trong khung (như Tổng kho) cho màn hẹp.
- **Kiểm local:** 1100 (mã tự xuống dòng) / 1280 / 1366 / 1700 không tràn ngang, không ô nào tràn ở cả 4 nhóm; bấm sao chép thật ra
  "Đã sao chép", dòng không xổ; màu chữ mã trong giao diện tối đọc được; tsc + eslint sạch; không lớp `dark:`. Dữ liệu demo đã trả lại.
- **Prod 05/11 09:42 (shop công ty, màn 1920, sáng + tối):** 20/20 dòng có nút sao chép, mã cùng dòng với gian ở mọi dòng, không tên
  gian nào bị cắt, không tràn ngang, ô tên rộng 1.071 px; dòng phân loại hiện mã phân loại + nút sao chép (TUI002 (Đen) · 7235166956).
  Chỉ commit frontend nên Render giữ SHA cũ — bình thường. Chưa bấm sao chép thật trên prod (đã bấm thật trên local).

## 15. Nhóm lọc "Chưa bật đồng bộ" (28/11, anh: "thêm bộ lọc Chưa bật đồng bộ để còn biết thực hiện sau mỗi lần liên kết") — ĐÃ PUSH `88eebb06` 28/11

- **Vì sao:** nối xong thì sản phẩm sang tab Đã nối, công tắc đồng bộ tồn vẫn tắt (gian chưa bật nút tổng). Không có danh sách nào
  gom các món "nối rồi, chưa bật" nên việc thứ hai sau khi nối dễ bị bỏ sót. Viên "817/832" trên nút gian chỉ cho biết CÒN thiếu,
  không cho biết thiếu món nào.
- **Cách bày:** nhóm thứ 5 trên dải số, đứng sau Đã nối: Cần nối · Đã nối · **Chưa bật đồng bộ** · Sàn đã gỡ · Bỏ qua. Là hàng đợi
  việc thứ hai (viên số hổ phách khi > 0); bật công tắc xong sản phẩm tự rời nhóm. Chọn làm nhóm trên dải số thay vì ô chọn ở hàng
  lọc: một bấm là ra, luôn thấy con số còn lại, và hàng lọc ở 1280 cũng không còn chỗ cho một ô 180px.
- **Định nghĩa (backend `groupSql`, bucket `syncOff`):** dòng `ACTIVE`, `ignoredAt IS NULL`; nhóm có
  `COUNT(*) FILTER (WHERE productId IS NOT NULL AND NOT COALESCE(cp.stockSyncEnabled, c.stockSyncEnabled)) > 0`. Chồng lên Cần nối
  (sản phẩm nối dở) và Đã nối. Sàn đã gỡ và món Bỏ qua không tính (không có gì để đẩy / khách đã chọn không quản tồn).
- **Hai con số khác đơn vị:** tab đếm SẢN PHẨM; viên trên nút "Đồng bộ tồn theo gian" đếm PHÂN LOẠI và gồm cả món Bỏ qua
  (`/stock-sync/summary` không lọc `ignoredAt`) — không bằng nhau là đúng.
- **Bề ngang:** dải số 464 → 654px. Thanh bên mở, màn < ~1470px thì cụm 3 nút bên phải rớt xuống dòng hai (+44px); bảng không
  cuộn ngang ở 1280 / 1440 / 1536 / 1700.
- **Kiểm:** xem PROGRESS phiên 28/11 (5). Prod lên `88eebb06`, tài khoản không gian thấy đủ 5 nhóm; chưa kiểm trên shop có dữ liệu thật, chưa nhìn ảnh giao diện tối.

## 16. Khách chê hộp "Nối kho" không gợi ý SKU (10/12/2026) — ĐÃ LÀM (mục 16.1), ĐÃ PUSH `a580463b` 10/12 đêm

**Khách kêu (anh chuyển, hai ảnh 21:21 + 21:29):** "Lần đầu thì gợi ý điền SKU luôn, lần sau cho shop khác thì không", "giống tới 80% mà
còn không gợi ý", "không bằng ShipXanh gợi ý chuẩn".
- Ca 1 (TikTok · Sóc shop NHÀ BÈ): kho `ST-DNEE-350ML…`, sàn `DNEE_KISD_350…`, phân loại sàn "Đỏ gấu(2029)", "Đỏ(date 2029)", "Vàng (date 2…)",
  "Xanh(2029)" → cả 4 dòng trống; khách phải tự gõ "Dnee" mới thấy sản phẩm kho.
- Ca 2 (Shopee · Soc-HÀNG T…): kho `JUMBO-1-SUA · 1_SỮA`, `JUMBO-2-SUA · 2_SỮA`…; sàn "1 bịt VỊ SỮA" mã `JUMBO-1 bịt V…`, "Set 2 sữa" mã
  `JUMBO- 2 sữa…` → chỉ 1 / 5 dòng được điền.

**Gốc (đọc mã `link-drawer.tsx` + `shared.ts › suggestVariantMapping`, KHÔNG phải lỗi chạy):** máy chỉ điền khi (1) mã sàn trùng HỆT mã kho,
hoặc (2) tên phân loại trùng HỆT sau khi bỏ dấu / khoảng trắng. "Lần đầu điền luôn" = sản phẩm kho dựng từ chính gian đầu nên mã giống hệt;
gian sau đặt mã khác → cả hai luật trượt. Sản phẩm kho cũng chỉ tự chọn khi trùng mã; từ khóa mồi là mã sàn đầu tiên, tìm không ra thì
không thử theo tên sản phẩm → khách phải tự gõ.
**Chưa kiểm số thật:** câu SQL chỉ đọc (mã + tên phân loại kho ST-DNEE / hai gian) bị công cụ chặn bấm chạy 10/12 tối; hai ảnh khách đủ
thấy mã khác nhau, nhưng tên phân loại kho của ca 1 chưa thấy.

**Vướng luật cũ:** anh chốt 15/10 + 22/10 "chỉ trùng mã, không khớp mềm" (mục 6.3; memory feedback-khach-phai-dat-sku-giong-nhau).

**Em đề xuất lúc đầu (anh đã chốt hướng, bản đã làm ở mục 16.1):**
- A. CHỈ trong hộp Nối kho (khách nhìn từng dòng rồi mới bấm Nối): thêm bước 3 "gần khớp" — tách mã + tên thành từ (bỏ dấu, tách số khỏi chữ),
  phân loại kho được gợi ý khi MỌI từ của nó có trong dòng sàn, SỐ phải khớp đúng (1 ≠ 2, giữ an toàn size / set), chọn ứng viên nhiều từ
  khớp nhất, hòa thì bỏ trống, mỗi SKU kho chỉ một dòng. Dòng gợi ý kiểu này viền vàng + chữ "gợi ý gần đúng — kiểm lại". Ước trên ảnh (chữ bị cắt,
  chưa chạy mã): JUMBO ra 4/5 (dòng "Set sữa+ soc…" để trống đúng vì kho không có phân loại đó), Dnee phụ thuộc tên phân loại kho.
- B. Từ khóa mồi: mã sàn không ra sản phẩm kho nào thì tìm tiếp theo tên sản phẩm sàn, có đúng một nhóm kho thì tự chọn sẵn.
- GIỮ NGUYÊN "Tự khớp mã trùng" hàng loạt = chỉ trùng mã (không ai xem lại từng dòng ở đó).

**10/12 tối, anh chuyển lời khách: "đăng bán sàn không bao giờ tạo SKU trên sàn".** Khớp với mã: phân loại không có mã thì cột mã sàn là
khóa Hubsell TỰ GHÉP — Shopee `{SKU sản phẩm} ({tên phân loại})` (`shopeeChannelSku`, ghi chú 22/10 "rất phổ biến") hoặc `SPE-…`, TikTok
dãy số id phân loại. Với tệp khách này luật "trùng mã" KHÔNG BAO GIỜ khớp được; tín hiệu duy nhất là TÊN phân loại (+ tên sản phẩm).
→ Em bổ sung A2: mỗi SKU kho lấy thêm làm "tên phụ" các tên phân loại sàn ĐÃ NỐI vào nó ở gian trước (học từ lần nối gian đầu), so gần
khớp với cả tên kho lẫn tên phụ. Cần máy chủ trả kèm tên phân loại đã nối khi tìm sản phẩm kho cho hộp này.

### 16.1 ĐÃ LÀM 10/12 đêm (anh: "Đầu tiên là ưu tiên SKU, gần giống SKU, rồi mới tới tên" / "Đấy là gợi ý của anh. Cần kết hợp với tư duy của em nữa") — ĐÃ PUSH `a580463b` (anh: "Dọn dẹp, commit và push đi")

**Tìm thêm được một LỖI THẬT khi soi màn — đúng câu "lần đầu gợi ý luôn, lần sau thì không":** hộp Nối kho luôn nằm sẵn trên trang
(`channel-products-page.tsx` không gỡ nó khi đóng). Lượt mở thứ hai, đoạn "có đúng một sản phẩm kho trùng mã thì chọn sẵn" đọc biến
`picked` của lượt vẽ cũ — còn là sản phẩm kho của lượt TRƯỚC — nên tưởng khách đã chọn rồi và không tự chọn nữa. Lỗi có từ bản 05/11,
đúng cả với mã trùng hệt: tải trang xong nối sản phẩm đầu thì máy chọn sẵn + điền, từ sản phẩm thứ hai phải tự gõ tìm. Thấy lại trên
local (mở Dnee rồi mở Jumbo: Jumbo hiện "gần giống mã" mà không được chọn), sửa bằng `setPicked((cur) => cur ?? …)`, mở lại đúng trình tự
đó thì Jumbo được chọn sẵn. Chưa chạy lại bản cũ để chụp lỗi; suy từ mã + lượt thấy trên local.

**Luật ghép phân loại** (`shared.ts › suggestVariantMapping`, CHỈ hộp Nối kho — "Tự khớp mã trùng" hàng loạt không đổi):
1. Trùng mã hệt — mã sàn = mã kho. Không trùng mã kho thì xét tiếp: mã sàn = mã của một phân loại sàn ở GIAN KHÁC đang nối vào SKU
   kho X → gợi ý chính SKU kho X. Ví dụ kho `KHO-0001`, phân loại Shopee mã `AOTHUN-DEN-M` đã nối vào `KHO-0001`; phân loại TikTok cũng
   mã `AOTHUN-DEN-M` → gợi ý `KHO-0001`. Dòng đã nối chỉ là MANH MỐI để tìm SKU kho; đích nối LUÔN là SKU kho, không nối sàn ↔ sàn
   (anh hỏi lại 10/12: "Yêu cầu phải là nối vào sản phẩm kho mà").
2. Gần giống mã → dòng mang chữ "Gần đúng: <tên phân loại kho> — kiểm lại". Mã máy (`SPE-…`, dãy số id TikTok) không đem so.
3. Trùng tên phân loại (bỏ dấu) — với tên kho, rồi với tên phân loại sàn gian khác đang nối vào SKU kho đó ("học từ lần nối trước",
   cũng chỉ là manh mối như bước 1).
4. Gần giống tên → cũng mang chữ "Gần đúng".
5. Sản phẩm đơn ↔ nhóm kho một SKU (như cũ).

**Phần của em thêm vào ý anh:**
- So PHẦN RIÊNG chứ không so cả mã: bỏ gốc chung của từng phía (`ST-DNEE-350ML`, `DNEE_KISD_350`, "(2029)" ghi ở mọi dòng). Một từ gốc
  chỉ được bỏ khi bên kia cũng coi là gốc hoặc không hề có nó — kho chỉ có hai SKU "set 2" thì số 2 vẫn phải so (test có ca này).
- Phần riêng của bên này phải nằm TRỌN trong bên kia (`1` + `SUA` ⊂ "JUMBO-1 bịt VỊ SỮA"); viết liền cũng nhận (`DO` + `GAU` = `DOGAU`).
- SỐ phải khớp: số ở phần riêng của mỗi bên phải có ở bên kia → "1 bịt" không rơi vào "set 2", "3-5kg" không rơi vào "5-8kg", "L" ≠ "XL".
- Chỉ nhận cặp chắc nhất HAI CHIỀU, hòa điểm thì bỏ trống ("Sữa" của kho không được đoán giữa "1 bịt sữa" và "Set 2 sữa").
- Học từ gian đã nối: không cần bảng mới — máy chủ đã có sẵn dòng nối, chỉ thêm trường `variantName` vào `channelLinks` của
  `GET /api/products` (một dòng ở `backend/src/routes/products.ts`; trước đó có `select` mà không trả ra).

**Tự tìm sản phẩm kho khi ô tìm còn trống** (`warehouseSeedTerms` + `warehouseAffinity`): thử lần lượt mã sàn chuẩn → tối đa hai từ chữ
của gốc mã (`DNEE`, `JUMBO`) → 4 / 3 / 2 chữ đầu tên sản phẩm (đã bỏ ngoặc quảng cáo ở đầu như "[HSD 8/2027]"); dừng ở từ khóa đầu tiên ra
sản phẩm kho "giống". Tối đa 6 lượt `GET /api/products`, chỉ lúc mở hộp và chỉ khi các từ trước không ra. Chọn sẵn khi có đúng MỘT sản
phẩm: trùng mã → gần giống mã (gốc mã cùng một từ chữ ≥ 3 ký tự, số ở gốc không lệch — 350 ≠ 800, và có phân loại ghép được theo mã) →
mọi phân loại (≥ 2 dòng) ghép được theo tên. Khách tự gõ tìm thì chỉ tự chọn khi trùng mã hệt (như cũ). Danh sách kết quả có thêm nhãn
"gần giống mã".

**Kiểm:** 19 ca test xanh (`channel-products/__tests__/suggest-variant-mapping.test.ts`, dựng theo hai ảnh khách — phần đuôi mã / tên bị
cắt "…" trong ảnh là SUY RA, không phải số đọc từ production); frontend `tsc` + `eslint` sạch; backend `tsc` sạch. Soi local (shop thử
`noi-kho-demo@hubsell.test`, script dựng ở scratchpad, không commit): Dnee 4/4 gần đúng theo mã + tự chọn bản 350ml chứ không phải 800ml;
Jumbo Shopee 4/5 (dòng "sữa + socola" để trống đúng); Jumbo TikTok không đặt mã 4/4 theo tên; kem chống nắng 2 dòng chắc (học từ gian đã
nối) + 1 gần đúng; bấm Nối thật 4 phân loại → bảng ngoài "Nối 4/5". Cỡ màn: 1440 sáng, 1280 tối, 390 sáng + tối — không tràn ngang.

**Production 10/12 đêm:** Render `/health` trả `a580463b`; web app.hubsell.vn đã phục vụ mã mới (tệp JS của trang Sản phẩm trên sàn có chữ
"gần giống mã"). Chưa đăng nhập production để nhìn hộp Nối kho trên shop thật.

**Chưa:** số thật của hai ca khách (SQL chỉ đọc bị công cụ chặn — tên phân loại kho của Dnee chưa thấy, nếu kho đặt mã kiểu `-01 … -14` và
tên khác hẳn tên sàn thì vẫn không gợi ý được); nhìn màn production; app mobile không có hộp này (khách dùng web trên điện thoại).
**Biết mà để nguyên:** chữ "· mã máy" cạnh mã sàn có dấu cách ("JUMBO-1 bịt VỊ SỮA") là luật `isStandardSku` cũ, dễ gây hiểu nhầm; ô chọn
trên điện thoại chỉ đủ chỗ cho phần đầu mã.

## 17. Khách kêu nối kho rối vì phân loại sàn đã xóa vẫn hiện (22/12/2026) — lát 1 LIVE 22/12 `cad0c41a` (push ~10:15; `/health` trả `cad0c41a` lúc 10:17, tệp JS trên app.hubsell.vn đã có mã mới); phần làm tiếp (mục 17.5) LIVE 22/12 `07524570` (push 10:23, `/health` 10:25, tệp JS app.hubsell.vn có mã mới 10:25)

Khách (gian Shopee, mới dùng kho) gửi ảnh: một sản phẩm sửa phân loại 3 lần → trang bày 15 phân loại, hộp Nối kho bắt ghép cả 15, nối xong 3 phân loại đang bán thì chip ghi "Nối 3/15" và khách không tìm lại được sản phẩm ("cái mà vừa nối 3/15 ở đâu"). Anh Trung dặn: giao diện đẹp, nhìn hiểu ngay, không dối, cái thừa thì ẩn hoặc cho vào bộ lọc riêng; đứng ở trải nghiệm thật của khách, không theo logic người viết code.

### 17.1 Gốc

- `GET /api/mappings?bucket=…`: nhóm chọn SẢN PHẨM theo phân loại đang bán, nhưng dòng trả về là MỌI phân loại của sản phẩm (`rowWhere = baseScope`), kể cả `DELISTED` và dòng Bỏ qua. Giao diện đếm số phân loại, chip k/n, tồn sàn trên cả các dòng đó.
- Hộp Nối kho tự tìm bằng mã SKU sàn đầu tiên. `GET /api/products?view=grouped&search=<mã>` chỉ trả phân loại kho KHỚP từ khóa → sản phẩm kho về có đúng một phân loại → các phân loại sàn còn lại không có SKU kho nào để chọn, dù khách đã đặt mã sàn trùng mã kho (đúng điều mình dặn khách làm). Lỗi này thấy khi đi thử trọn luồng trên local, khách chưa tả riêng.

### 17.2 Đã làm

| Chỗ | Trước | Nay |
|---|---|---|
| Cần nối · Đã nối · Chưa bật đồng bộ | bày mọi phân loại | chỉ phân loại ĐANG BÁN, không bị Bỏ qua (`bucketRowWhere` ở `routes/mappings.ts`) — số phân loại, chip, tồn sàn khớp với thứ khách thấy trên sàn |
| Sàn đã gỡ | bày cả phân loại đang bán của sản phẩm có dòng đã gỡ; nút chính "Nối kho"; chip "Chưa nối"; có công tắc đồng bộ; ghi tồn cũ | chỉ phân loại đã gỡ; không mời nối (còn nối thì nút là "Gỡ nối", nối cho đơn cũ nằm trong ⋯); chip "Sàn đã gỡ" + "Còn nối k/n"; không công tắc; không ghi tồn |
| Bỏ qua | bày mọi phân loại | chỉ phân loại khách đã bỏ qua |
| Nối từ dòng đơn (`/mappings/lookup`) | mọi phân loại | phân loại đang bán + chính phân loại của dòng đơn (dù đã gỡ) |
| Hộp Nối kho tìm sản phẩm kho | sản phẩm kho về thiếu phân loại | `wholeGroups=1`: từ khóa chọn mẫu hàng, trả ĐỦ phân loại của mẫu (bảng Tổng kho không đổi) |

Chữ: mẹo của tab Sàn đã gỡ bỏ từ "listing"; trạng thái trống "Không có sản phẩm hay phân loại nào bị gỡ khỏi sàn."

### 17.3 Kiểm

- Test HTTP + database local `backend/src/routes/__tests__/mappings-buckets-http-db.test.ts` (6 ca): dựng 3 đang bán + 4 đã gỡ + 1 bỏ qua.
- Shop thử local `backend/scripts/dev-seed-noi-kho-phan-loai-da-go.ts` (5 đang bán + 10 đã gỡ, tồn sàn ảo, tồn kho thật). Soi 1280 và 1440, sáng + tối: Cần nối ghi 5 phân loại; hộp Nối kho tự ghép đủ 5; nối xong sang Đã nối, chip "Đã nối"; Sàn đã gỡ bày đúng 10 dòng cũ.
- `tsc` + `npm run build` hai phía sạch, eslint các tệp đã sửa sạch. Chưa soi màn rộng hơn 1440, chưa thử nút nối trên trang Đơn hàng bằng tay (mới có test `/lookup`), chưa xem dữ liệu thật của gian khách.

### 17.4 Còn lại

1. **Nối xong kho tự nhận tồn từ sàn** (`seedInitialStockFromChannel`, mặc định SUM). Dựng lại được trên local: SKU kho tồn thật 0 nối với phân loại sàn tồn ảo 100 → kho thành 100, hộp chỉ báo "Đã nối 5 phân loại". Em đề xuất hỏi ngay trong hộp Nối kho, mặc định không lấy. **Anh chốt 22/12: "Giữ như cũ"** — không đổi mặc định, không thêm câu hỏi vào hộp. ĐỪNG đề xuất lại. Khách không muốn thì tự chọn không lấy tồn từ sàn ở Cài đặt đồng bộ (`initialStockMode = NONE`, có sẵn).
2. **Sản phẩm mới tự có tồn an toàn + cảnh báo**: do hai số mặc định cả shop ở Cài đặt đồng bộ (giả thuyết, chưa xem gian khách). Đề xuất sửa chữ hai ô cho rõ "áp cho cả sản phẩm tạo sau".
3. ~~Cột "Bán trên" ở Tổng kho đếm cả liên kết tới phân loại sàn đã gỡ; tìm theo mã chỉ bày phân loại khớp~~ → đã làm, mục 17.5.
4. Chưa đo: sau khi khách xóa phân loại trên sàn, bao lâu thì dòng cũ được đánh dấu đã gỡ (phải chờ lượt kéo danh mục kế, hoặc khách bấm "Lấy sản phẩm mới từ sàn").

### 17.5 Làm tiếp 22/12 (anh: "Push lát 1 đi rồi làm tiếp" → "Commit rồi push") — LIVE `07524570` 10:25 22/12

| Chỗ | Trước | Nay |
|---|---|---|
| Tổng kho › cột "Bán trên" (`GET /api/products`) | chip "Shopee ×3" đếm cả liên kết tới phân loại sàn đã gỡ; liên kết đã gỡ đang bật đồng bộ thì báo "lệch tồn" mãi | `channelLinks` chỉ gồm phân loại sàn ĐANG BÁN; `stockMismatch` / `hasSyncAlert` tính trên đó; số liên kết cũ trả riêng ở `delistedLinkCount` |
| Hộp "Bán trên" | tiêu đề "Đang bán trên N gian" với N = số liên kết | N = số GIAN thật (kèm "· k phân loại sàn" khi nhiều hơn); có liên kết cũ thì thêm một dòng mờ ở chân hộp chỉ sang nhóm Sàn đã gỡ |
| SKU kho chỉ còn liên kết tới phân loại đã gỡ | chip sàn | "Chưa nối", rê chuột nói còn bao nhiêu liên kết cũ và gỡ ở đâu |
| Xóa SKU kho còn liên kết | "đang nối N SKU sàn (gỡ nối trước)" | chỉ rõ nơi gỡ: trang Sản phẩm trên sàn, xem cả nhóm "Sàn đã gỡ" (số N vẫn gồm liên kết cũ) |
| Tìm ở trang Sản phẩm trên sàn | từ khóa lọc từng phân loại: tìm đúng mã một phân loại đã nối thì sản phẩm còn dở lọt sang "Đã nối" với chip "Đã nối", chỉ bày một dòng | từ khóa chọn SẢN PHẨM (có phân loại khớp, `BOOL_OR` ở HAVING); sản phẩm ở đúng nhóm, bày đủ phân loại của nhóm |

Hệ quả đi kèm: app mobile đọc cùng `channelLinks` nên trạng thái nối của SKU trên app cũng chỉ tính phân loại đang bán (không cần bản app mới). Hộp Nối kho dùng `channelLinks` làm manh mối gợi ý nên không còn lấy mã / tên của phân loại đã gỡ.

Kiểm: test `mappings-buckets-http-db.test.ts` 8 ca đạt (thêm ca Bán trên + ca tìm kiếm); `tsc` + `npm run build` hai phía sạch; soi local 1440 sáng + 1280 tối (hộp Bán trên nằm trọn trong màn 1280): Tổng kho SKU có 1 liên kết đang bán + 1 đã gỡ ghi "Shopee ×1", hộp ghi "Đang bán trên 1 gian" + dòng liên kết cũ; SKU chỉ còn liên kết đã gỡ ghi "Chưa nối"; tìm `VAYYEM-1` ở Cần nối ra sản phẩm với 3 phân loại, chip "Nối 1/3". Chưa đo câu SQL tìm kiếm trên gian lớn (từ khóa nay nằm ở HAVING: nặng ngang lượt mở trang không gõ gì, không nặng hơn).

### 17.6 Làm nốt 22/12 (anh: "Còn phần nào chưa sửa thì làm nốt" → "Commit rồi push") — web LIVE `a62fb1ae` 10:38 22/12 (tệp JS app.hubsell.vn đã có chữ mới). Máy chủ vẫn báo `07524570`: lần push này không đổi tệp nào dưới `backend/` nên Render (rootDir `backend`) không dựng lại — đúng, không thiếu gì

**Rà lại từng ý khách kêu:**

| Ý của khách | Hiện trạng |
|---|---|
| SKU đã xóa trên sàn vẫn hiện, "nhìn rối quá thể" | Đã sửa (17.2), LIVE |
| "Đẻ ra một đống SKU, không tự khớp với cái đang bán" | Đã sửa (17.2 hộp Nối kho), LIVE |
| "Cái vừa nối 3/15 ở đâu" | Đã sửa (17.2), LIVE |
| "SKU đã xóa không đẩy về Cần nối nữa, cái bật đồng bộ cũng vậy" | Đã sửa (17.2), LIVE |
| "Nối xong kéo số linh tinh về kho" | Anh chốt GIỮ NHƯ CŨ (17.4 mục 1); khách tự chọn không lấy tồn từ sàn ở hộp Đồng bộ tồn |
| "Sản phẩm mới tự có cảnh báo tồn, Có thể bán = 0, phải chọn lại từng sản phẩm để cài lại" | Mục này |

**Gốc ý cuối (đọc mã + dựng lại trên local, chưa xem cài đặt thật của gian khách):** SKU chưa cài riêng ăn theo hai số mặc định cả shop. Hai số đó CHỈ sửa được trong hộp "Đồng bộ tồn theo gian" ở trang Sản phẩm trên sàn; ở Tổng kho, nút "Cài cảnh báo & tồn an toàn" chỉ cài cho SKU đang tích. Khách đứng ở Tổng kho thấy sản phẩm mới có "≤ ngưỡng 5", "an toàn 10", "Có thể bán 0" mà không có gì chỉ tới nơi sinh ra số đó. Đặt mặc định shop thử = an toàn 10 / cảnh báo 5 thì màn Tổng kho local ra đúng dáng ảnh khách gửi.

**Đã làm (chỉ chữ + đường dẫn, không đổi cách tính):**
- Hộp "Cài cảnh báo & tồn an toàn" (nhiều SKU) và hộp cài một SKU ở Tổng kho: thêm dòng "Mặc định cả shop: cảnh báo khi còn ≤ N, tồn an toàn M. Số này áp cho mọi SKU chưa cài riêng, kể cả sản phẩm tạo sau này. Đổi mặc định" — đường dẫn mở thẳng hộp Đồng bộ tồn (`/products/marketplace?sync=1`). Mặc định đang 0 / 0 thì không hiện. Tệp mới `components/products/shop-stock-default-note.tsx`.
- Tổng kho: chú thích khi rê chuột ở ô Tồn kho, dòng "≤ ngưỡng N" và ô Có thể bán ghi rõ "(mặc định cả shop)" khi SKU chưa cài riêng.
- Hộp Đồng bộ tồn, hai ô mặc định: nói rõ "áp cho mọi SKU chưa cài riêng, kể cả sản phẩm tạo sau này" và cách làm khi chỉ muốn cài cho một số sản phẩm (để 0, rồi tích sản phẩm ở Tổng kho).
- Nút "Lấy sản phẩm mới từ sàn": chú thích "vừa đăng, sửa hoặc xóa sản phẩm / phân loại trên sàn thì bấm để cập nhật ngay; không bấm thì Hubsell tự cập nhật mỗi đêm".

**Độ trễ đánh dấu phân loại đã gỡ (đọc mã, không sửa):** danh mục mỗi gian tự kéo một lần mỗi đêm 03:00–05:00 giờ Việt Nam; khách bấm "Lấy sản phẩm mới từ sàn" thì worker kéo trong khoảng 30 giây. Production đang chạy bóng lát 3.9 nên lượt nào cũng kéo toàn bộ và gỡ được dòng vắng mặt. ⚠️ Khi BẬT kéo tăng dần thật (lát 3.9): lượt tăng dần không gỡ theo vắng mặt, kể cả phân loại vừa bị xóa của chính sản phẩm vừa đọc về → dòng cũ nằm lại tới lượt toàn bộ 7–9 ngày sau. Phải xử lý chỗ này trước khi bật 3.9 (chưa làm).

**Kiểm:** `tsc` + eslint + `npm run build` frontend sạch (máy chủ không đổi ở mục này); soi local: Tổng kho với mặc định 10 / 5 và hộp cài nhiều SKU có dòng nhắc (1440 sáng), bấm "Đổi mặc định" mở đúng hộp Đồng bộ tồn với chữ mới, hộp cài một SKU (1280 tối). Chưa xem cài đặt thật của gian khách.

## 18. Khách đăng một mặt hàng thành nhiều sản phẩm cùng mã SKU: "Tự khớp mã trùng" không khớp dòng nào + phải nối từng sản phẩm (23/12/2026) — ĐÃ LÀM, bấm thử trên local; anh: "dọn dẹp, commit và push nhé" → commit + push 23/12

**Khách báo (anh gửi 2 ảnh):** khách chỉ có vài mặt hàng nhưng đăng mỗi mặt hàng thành nhiều sản phẩm trên sàn (khác tên bài đăng, mã SKU giống nhau). (1) Phải mở hộp Nối kho từng sản phẩm một. (2) Nút "Tự khớp mã trùng" không hoạt động.

### 18.1 Gốc (đã đọc mã + đọc dữ liệu thật của gian khách trên production, chỉ đọc)

- Mã trùng trong CÙNG một gian thì đồng bộ danh mục gắn đuôi cho khóa `channelSku` để giữ duy nhất (`marketplace/sku-key.ts`, có từ 15/10). Gian khách: mã người bán `BM99-5H30`, khóa đang lưu `BM99-5H30 (Bút bé trai, Mưc Xanh) #441497173818`; mỗi gian 4 sản phẩm × 9 phân loại cùng bộ mã.
- Mã trong Tổng kho của khách là mã trơn `BM99-5H30` (đã có tồn 998…). `/auto-match/preview` so NGUYÊN khóa với mã kho → 0 khớp. Nhánh "Cần rà: gian này có N phân loại cùng mã" của bản cũ thực tế không bao giờ chạy, vì khóa đã duy nhất trong gian.
- Hộp Nối kho dính cùng gốc: so nguyên khóa nên không "trùng mã"; bước gần giống mã cũng hỏng vì dãy số id trong đuôi vi phạm luật "số phải khớp"; dòng nào cũng bị gắn chữ "mã máy"; từ khóa mồi tìm Tổng kho là nguyên khóa có đuôi nên không ra gì.
- Lỗi phụ thấy khi viết test: `normName` bỏ sót chữ "Đ" hoa ("Đỏ" → "o", "đỏ" → "do").

### 18.2 Đã sửa

- **Luật khớp** tách ra `backend/src/marketplace/auto-match.ts` (hàm thuần `classifyAutoMatch`): so nguyên khóa trước, không ra mới so MÃ NGƯỜI BÁN (`baseSkuOf`, khóa bỏ đuôi). Vẫn chỉ trùng mã hệt, không đoán theo tên / giá.
  - Khớp chắc = mã trỏ đúng một SKU kho đang bán. Cùng mã ở NHIỀU sản phẩm sàn (kể cả cùng gian) là khớp chắc — đó là một mặt hàng đăng nhiều bài (em tự quyết, đổi so với ý định cũ "cùng gian trùng mã thì đưa vào Cần rà").
  - Cần rà = trong CÙNG MỘT sản phẩm sàn có từ 2 phân loại rơi vào cùng một SKU kho (bấm "áp dụng cho tất cả phân loại": nhiều size chung mã), hoặc SKU kho Ngừng bán.
  - API trả thêm `sellerSku`; danh sách xem trước xếp theo gian → sản phẩm sàn.
- **Hộp "Tự khớp mã trùng":** dòng phụ ghi tên phân loại + mã người bán ở ĐẦU dòng (trước đây tên phân loại nằm cuối dòng tên bài đăng, bị cắt mất nên 9 dòng trông giống hệt nhau); phía kho ghi phân loại trước tên; sửa câu mô tả; sửa chữ dính "95đã quét".
- **Hộp Nối kho** (`shared.ts`): thêm `sellerSkuOf` (cùng luật `baseSkuOf` — sửa một bên phải sửa bên kia). Trùng mã: nguyên khóa rồi mã người bán, cả với mã kho lẫn mã của phân loại gian khác đã nối. Gần giống mã: bỏ đuôi "#id". Từ khóa mồi + nhãn "mã máy" xét theo mã người bán. `normName` nhận "Đ" hoa.
- **NỐI NHIỀU SẢN PHẨM MỘT LẦN (anh Trung nhắn giữa lượt: "khách tích chọn và có một cái nút nối cho các SKU mà khách cho là giống nhau"):** thanh hàng loạt có nút chính **"Nối kho"** (nhóm Cần nối / Đã nối / Chưa bật đồng bộ, khi có sản phẩm đã tích còn phân loại chưa nối). Mở chính hộp Nối kho với `groups`:
  - Vẫn chọn MỘT sản phẩm kho (máy tự chọn sẵn khi trùng mã, như ca một sản phẩm).
  - Bảng ghép gom các phân loại CHƯA nối cùng mã người bán thành một dòng (`mergeLinesForBulkLink`), cột giữa ghi số phân loại của dòng; chọn SKU kho một lần cho cả dòng. 10 sản phẩm × 9 phân loại = 9 dòng.
  - Mã mà một sản phẩm sàn dùng chung cho nhiều phân loại, hoặc sàn không đặt mã → gom theo mã + tên phân loại; hai phân loại của cùng một sản phẩm không bao giờ vào chung một dòng.
  - Phân loại đã nối giữ nguyên, không bày. Gửi `/link-batch` theo lô 500 cặp; hỏng giữa chừng thì báo đã nối được bao nhiêu.
  - Tích đúng một sản phẩm → mở hộp một sản phẩm như cũ.
- Máy chủ KHÔNG thêm đường mới, không migration. Không tạo sản phẩm kho ở đâu cả (giữ chốt 05/11 + 05/12).

### 18.3 Kiểm

- Test: `auto-match.test.ts` 7 ca (khóa dựng bằng chính `resolveChannelSkuKeys`), `mappings-buckets-http-db.test.ts` thêm 1 ca tầng HTTP (9 / 9), `suggest-variant-mapping.test.ts` 27 / 27 (thêm 8 ca). `tsc` hai bên + eslint thư mục sạch.
- Shop thử local `backend/scripts/dev-seed-noi-kho-nhieu-bai-cung-ma.ts` (3 gian, 10 sản phẩm bút × 9 phân loại, 1 sản phẩm 3 size chung mã, 1 sản phẩm chưa có trong kho; email `noi-kho-cung-ma-demo@hubsell.test`, mật khẩu sinh lại mỗi lần chạy).
- Bấm thật trên local: hộp Nối kho một sản phẩm tự chọn kho + ghép đủ 9 dòng trùng mã; "Tự khớp mã trùng" 90 khớp chắc · 3 cần rà · 2 không khớp, bấm Áp nối đủ 90; nút Nối kho hàng loạt 10 sản phẩm → 9 dòng → nối 90 phân loại, đối chiếu database: 90 / 90 đúng SKU kho, tồn kho không đổi, lịch sử 90 dòng. Soi 1440 sáng, 1280 tối, hộp nối nhiều ở 375 (không tràn ngang).
- Commit chỉ gồm phần của mục này: `mappings.ts`, `shared.ts`, `api.ts` tách từng khối (phần Flash Sale đang dở trong ba tệp đó nằm ngoài); bản đã commit kiểm trên cây riêng (`tsc` hai bên, test, `npm run build` máy chủ + web) trước khi push.
- ❌ Chưa làm: soi 320 / 1920, Safari / Firefox, app mobile (không đụng).

### 18.4 Điều anh nên biết

- Gian khách này: 205 SKU kho, 7 SKU tồn 0, chưa đổi cách lấy tồn ban đầu (mặc định CỘNG mọi dòng sàn đã nối). SKU kho tồn 0 mà nối một lúc N sản phẩm sàn cùng mã thì kho nhận tổng N lần số sàn. Các mã bút của khách đã có tồn nên không dính. (Cách gieo tồn anh đã chốt giữ 22/12 — chỉ ghi lại, không đề xuất đổi.)
- Dòng sàn mà khóa có đuôi vẫn hiện nguyên khóa ở bảng ngoài ("Mã SKU người bán đặt trên sàn: BM99-5H30 (…) #…") — chưa đổi cách hiện.
