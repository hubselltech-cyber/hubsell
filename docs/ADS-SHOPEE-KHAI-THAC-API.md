# Trợ lý quảng cáo Shopee — khảo sát đủ 26 endpoint Ads API và lộ trình khai thác

Viết 17/09/2026, ngay sau khi app **Hubsell Ads** (Ads Service, partner riêng)
được Shopee duyệt Go-Live. Nguồn: đọc TRỰC TIẾP từng trang docs
`open.shopee.com/documents/v2/v2.ads.*` (không đoán endpoint), đối chiếu với
code đang chạy production. Góc nhìn: thiết kế như senior + tính toán như người
chạy ads chuyên nghiệp — chỉ đề xuất việc đổi ra tiền cho seller, có số call
cụ thể.

Trạng thái (chốt cuối phiên 17/09/2026): **ĐỢT A + ĐỢT D ĐÃ LÊN PRODUCTION**; đợt B, C và các
việc treo của D **GÁC LẠI** theo chốt của anh Trung ("khách yêu cầu thì làm thêm sau") — danh sách đầy
đủ ở **mục 7**. Bản gốc tham mưu giữ nguyên bên dưới làm căn cứ.

---

## 1. Bản đồ 26 endpoint nhóm Ads — dùng / chưa dùng

| # | Endpoint | Loại | Hubsell | Ghi chú nghiệp vụ |
|---|---|---|---|---|
| 1 | `get_total_balance` | đọc | ✅ xung 30' → ví ads DB | |
| 2 | `get_shop_toggle_info` | đọc | ❌ | trả `auto_top_up` (ví tự nạp) + `campaign_surge` (bật/tắt) — 1 call/gian |
| 3 | `get_recommended_keyword_list` | đọc | ❌ | theo `item_id`: từ khóa Shopee gợi ý kèm `search_volume` 30 ngày, `quality_score`, `suggested_bid` |
| 4 | `get_recommended_item_list` | đọc | ❌ | SKU Shopee gắn tag best selling / best ROI / top search + `ongoing_ad_type_list` (đang chạy search/discovery/boost) |
| 5 | `get_all_cpc_ads_hourly_performance` | đọc | ❌ | cấp shop, 1 ngày, theo giờ |
| 6 | `get_all_cpc_ads_daily_performance` | đọc | ✅ AdSpend | tối đa 1 tháng/call, lùi 6 tháng |
| 7 | `create_auto_product_ads` | ghi | ❌ | **sắp offline** — bỏ qua |
| 8 | `edit_auto_product_ads` | ghi | ❌ | **sắp offline** — bỏ qua |
| 9 | `get_product_campaign_daily_performance` | đọc | ✅ | ≤100 campaign/call |
| 10 | `get_product_campaign_hourly_performance` | đọc | ❌ (client đã bọc) | ≤100 campaign, 1 ngày, đủ expense/order/gmv từng giờ |
| 11 | `get_product_level_campaign_id_list` | đọc | ✅ | |
| 12 | `get_product_level_campaign_setting_info` | đọc | ✅ info_type 1,3 | **chưa lấy info_type 2** = `manual_bidding_info`: từ khóa đã chọn (keyword, match_type, bid, status), enhanced_cpc, vị trí discovery + bid; info_type 4 = SP trong auto ads kèm trạng thái learning/ongoing |
| 13 | `create_manual_product_ads` | ghi | ❌ | tạo campaign 1 SP: budget, ngày, auto/manual bidding, roas_target, từ khóa + bid, vị trí discovery |
| 14 | `edit_manual_product_ad_keywords` | ghi | ❌ | add / delete / restore / change_bid_price / change_match_type từng từ khóa |
| 15 | `edit_manual_product_ads` | ghi | ✅ pause/resume | enum đầy đủ: start, pause, resume, stop, delete, **change_budget**, change_duration, change_smart_creative, change_location, change_enhanced_cpc, **change_roas_target** |
| 16 | `get_create_product_ad_budget_suggestion` | đọc | ❌ | ngân sách gợi ý min/recommended/max cho cấu hình định tạo |
| 17 | `get_product_recommended_roi_target` | đọc | ❌ | ROAS mục tiêu Shopee gợi ý theo SP: lower (percentile 80) / exact (50) / upper (20) |
| 18 | `get_ads_fácil_shop_rate` | đọc | ❌ | chỉ Brazil |
| 19 | `check_create_gms_product_campaign_eligibility` | đọc | ❌ | shop có được tạo **GMS = GMV Max cấp shop** không (whitelist, đủ SKU, 1 GMS active/shop) |
| 20 | `create_gms_product_campaign` | ghi | ❌ | daily_budget + roas_target (0 = Auto Bidding, >0 = Custom ROAS) |
| 21 | `edit_gms_product_campaign` | ghi | ❌ | change_budget / change_duration / pause / resume / start / change_roas_target |
| 22 | `list_gms_user_deleted_item` | đọc | ❌ | SP seller đã loại khỏi GMS |
| 23 | `edit_gms_item_product_campaign` | ghi | ❌ | thêm/loại SP khỏi GMS |
| 24 | `get_gms_campaign_performance` | đọc | ❌ | hiệu suất GMS theo khoảng ngày (không theo ngày lẻ) |
| 25 | `get_gms_item_performance` | đọc | ❌ | hiệu suất **từng SP** trong GMS, phân trang 100 |
| 26 | (AMS/affiliate là module riêng, không thuộc Ads) | | | |

**Không tồn tại** (đừng tìm nữa): hiệu suất theo TỪ KHÓA (Lazada có, Shopee
không), lịch chạy theo giờ (dayparting), API đọc lịch sử thao tác.

Kết luận đọc docs: mọi endpoint ads đều ghi "APP types: Seller In House,
Marketing, Ads Service…" — app Hubsell Ads gọi được hết, không cần xin thêm.

---

## 2. Nhìn từ người chạy ads: 4 câu hỏi seller trả tiền để được trả lời

| Câu hỏi | Hubsell hôm nay | Thiếu gì |
|---|---|---|
| Tôi đang lỗ hay lãi ở campaign nào? | ✅ ROAS hòa vốn từng campaign/SP từ P&L thật | — |
| Cái nào đang cắn tiền, ai tắt giúp tôi? | ✅ 4 quy tắc + tự dừng/bật lại + sổ | chỉ có **tắt hẳn**, chưa có nấc **hạ ngân sách** (người chạy ads chuyên nghiệp tránh tắt vì mất học máy + thứ hạng) |
| Tôi đặt ROAS mục tiêu / ngân sách bao nhiêu là đúng? | ✅ bảng hòa vốn SP → seller tự mang sang Seller Center | campaign auto-bidding đang đặt **roas_target THẤP HƠN hòa vốn** thì Shopee sẽ tối ưu đúng về mức lỗ — Hubsell đã có cả 2 số trong DB mà chưa so |
| Nên chạy ads SP nào tiếp? | ✅ bảng hòa vốn phủ cả SP chưa chạy | chưa có góc nhìn của Shopee (tag best ROI / top search, SP chưa chạy ads) |

---

## 3. Lộ trình đề xuất — 4 đợt, xếp theo tiền/công

### Đợt A (1 buổi, KHÔNG call mới, không SQL) — "Mục tiêu ROAS đang lỗ"

> **17/09 trưa — ĐÃ CODE trên local, anh Trung xem trước khi push.** Hàm thuần
> `assessRoasTarget` (ads-assistant-rules.ts: below / tight / ok, safeTarget = hòa
> vốn × dangerFactor làm tròn LÊN 0,1) gắn vào `CampaignInsight.roasTargetCheck` và
> `ProductBreakevenRow.roasTargetCheck` (mục tiêu THẤP NHẤT trên campaign chạy có SP).
> UI: cột **Mục tiêu** (đỏ/vàng) cạnh Hòa vốn, dải vàng "N chiến dịch đặt mục tiêu
> dưới hòa vốn", khối đỏ trong modal + nút **Nâng lên X**, cột **Đang đặt** ở tab hòa
> vốn SP. Lệnh: `POST /api/ads/shopee/campaigns/:id/roas-target` →
> `setRoasTargetByOwner` (edit_manual_product_ads `change_roas_target`, sổ mode
> manual, chỉ campaign biddingMethod auto). ⚠️ `change_roas_target` CHƯA probe sống —
> lần bấm đầu trên campaign thật là lần xác minh; lỗi sàn ghi nguyên văn vào sổ.
> Tự thực thi (executor) cho việc này chưa làm — chờ probe OK + anh chốt.

- **Luật Q5 — ROAS mục tiêu dưới hòa vốn**: campaign `biddingMethod = auto` có
  `roasTarget` > 0 và `roasTarget < breakeven × dangerFactor` → badge vàng riêng
  "Mục tiêu đang lỗ" + căn cứ: "Shopee được lệnh tối ưu về ROAS 4x, hòa vốn của
  SP là 6,6x → mỗi đồng ads sẽ về đúng mức lỗ". Đây KHÔNG phải ngưỡng tay (bài
  học 10/08) mà là so **số seller đã đặt trên sàn** với **hòa vốn thật**.
- Hành động đề xuất: "Nâng mục tiêu lên X" với X = max(hòa vốn × dangerFactor,
  làm tròn 0,1). Tự thực thi (khi bật live): `edit_manual_product_ads`
  edit_action `change_roas_target` — enum có trong docs, cần **probe 1 lần**
  trên campaign test như đã làm với pause/resume.
- Cột "Mục tiêu (sàn)" cạnh "Hòa vốn" trong bảng campaign; bảng hòa vốn SP
  thêm cột "Đang đặt" cho SP có campaign auto.
- Chi phí: 0 call thêm (roasTarget đã sync mỗi 30').

### Đợt B (1–2 buổi) — "Hạ ngân sách trước, tắt sau" + ví tự nạp

- **Nấc hành động mới `cut_budget`** trong executor: verdict `review` (vùng
  vàng) hoặc `pause_now` cửa sổ 3d lần đầu → giảm `budget` về max(50% hiện
  tại, chi tiêu TB ngày × 0,7, sàn tối thiểu Shopee); lần sau vẫn lỗ → pause.
  Người chạy ads gọi đây là "bleed control": giữ campaign sống để không mất
  learning, nhưng khóa trần tiền mất. Campaign `budget = 0` (không giới hạn)
  mà ROAS dưới hòa vốn → **luôn** đặt trần trước khi làm gì khác.
  Gọi `change_budget` (docs có, cần probe). Cờ Hubsell mở rộng: ghi ngân sách
  gốc để "bật lại" trả đúng số cũ.
- **`get_shop_toggle_info` trong xung** (1 call/gian/30'): `auto_top_up = false`
  + ví < 24h → thẻ ví cạn nâng lên **high** kèm câu "ví KHÔNG tự nạp — quảng
  cáo sẽ ngừng hiển thị"; `auto_top_up = true` → hạ xuống medium (Shopee tự
  nạp, chỉ cần biết). Cắt được cảnh báo giả cho shop đã bật tự nạp.
- Chi phí: +1 call/xung → Shopee 5 → 6 call/xung, 240 call/gian/ngày (vẫn xa
  trần ước tính, xem ADS-NHIP-CANH-BAO.md mục 4).

### Đợt C (2 buổi) — Từ khóa: đọc được gì thì hiện, gợi ý có số

- `setting_info` thêm **info_type 2**: modal campaign manual hiện bảng từ khóa
  đã chọn (từ khóa, khớp chính xác/rộng, bid, trạng thái) — như Lazada, nhưng
  **không có hiệu suất từng từ khóa** (Shopee không cung cấp) → ghi rõ trên UI,
  đừng để seller tưởng có.
- Nút "Từ khóa Shopee gợi ý" trong modal (`get_recommended_keyword_list` theo
  item, gọi khi bấm, cache 24h): bảng search_volume / quality_score /
  suggested_bid, đánh dấu từ khóa **chưa có trong campaign** + từ khóa đang
  đặt bid **cao hơn suggested_bid > 30%** (đang trả giá hớ).
- Ghi (`edit_manual_product_ad_keywords`) để đợt sau — chỉ khi có seller thật
  dùng bảng đọc; tránh xây nút không ai bấm.
- Chi phí: info_type 2 = 0 call thêm; gợi ý từ khóa = 1 call/campaign khi mở.

### Đợt D (3+ buổi, sau thương mại) — Tạo campaign từ Hubsell + GMS

- **Tạo campaign 1 SP từ bảng hòa vốn**: SP có biên tốt + chưa chạy ads →
  nút "Chạy ads SP này": `get_product_recommended_roi_target` +
  `get_create_product_ad_budget_suggestion` → form 3 ô đã điền sẵn (ngân
  sách gợi ý, ROAS mục tiêu = max(hòa vốn × 1,2; Shopee lower_bound)) →
  `create_manual_product_ads` bidding auto. Một nút, số đã tính — đúng triết
  lý "khách cần đơn giản".
- `get_recommended_item_list` (1 call/gian/ngày) → cột "Shopee gợi ý" (best
  ROI / top search) + "Đang chạy?" trên bảng hòa vốn SP → danh sách "nên chạy
  ngay" = tag tốt ∧ biên cao ∧ chưa chạy.
- **GMS (GMV Max cấp shop)**: probe `check_create_gms_product_campaign_eligibility`
  trên 3 shop nhà trước — nếu shop có GMS thì chi tiêu GMS hiện đang **không
  vào bảng campaign** (chỉ có trong số cấp shop `AdSpend`) → seller thấy tổng
  chi lớn hơn tổng campaign mà không biết vì sao. Cần đọc
  `get_gms_campaign_performance` + `get_gms_item_performance` thành một dòng
  campaign đặc biệt "GMV Max shop" + bảng SP bên trong; hành động
  pause/change_budget/change_roas_target qua `edit_gms_product_campaign`.

### Không làm (có lý do)

- Hourly performance cho luật spike: luật spike hiện so tổng ngày và mới đo
  được 1 sự cố (14/09) là do cửa sổ today, không phải do thiếu số giờ. Chỉ
  bật khi đo lag thấy số ngày trễ hơn số giờ (ADS-NHIP-CANH-BAO.md mục 6).
- Auto product ads create/edit: Shopee ghi "coming offline soon".
- Tự động sửa từ khóa: không có hiệu suất từng từ khóa thì máy không có căn
  cứ để bỏ/giảm bid — chỉ người nhìn Seller Center mới quyết được.

---

## 4. Ngân sách call sau đủ 4 đợt (gian ≤100 campaign)

| Nhịp | Hôm nay | Sau đợt A–D | Ghi chú |
|---|---|---|---|
| Xung 30' | 5 | 6 (+toggle_info) | 288 call/gian/ngày |
| Lịch sử 6h | 2 | 2 | |
| Theo ngày | 0 | 1 (recommended_item_list) | |
| Khi mở modal | 0 | ≤1 (recommended_keyword_list, cache 24h) | không tính vào nền |
| Ghi | theo số chiến dịch vi phạm | theo số chiến dịch vi phạm, mỗi chiến dịch ≤4 lệnh/ngày | trần `maxActionsPerDay` (5/gian/ngày) đã gỡ 01/10/2026 — xem ADS-NHIP-CANH-BAO.md mục 12.3 |

Tổng nền ≈ 300 call/gian/ngày → 1.000 gian chạy ads ≈ 3,5 call/s, đúng trần
token bucket `ADS_APP_QPS = 3` hiện tại → khi qua 800 gian chạy ads phải có số
trần thật — nhưng Shopee trả lời 10/10/2026 (ticket 2098790879624904785) là KHÔNG công khai ngưỡng → chỉ còn cách đo mã `exceed_partner_api` thật trên worker rồi chỉnh.

---

## 5. Việc vận hành ngay hôm nay (app đã Live) — checklist

1. Console → App List → Hubsell Ads → lấy **Live Partner ID / Partner Key**.
2. Render (service backend) → Environment: đặt `HUBSELL_ADS_PARTNER_ID`,
   `HUBSELL_ADS_PARTNER_KEY`; **xóa** `HUBSELL_ADS_ENV` (theo `SHOPEE_ENV=production`);
   `HUBSELL_ADS_REDIRECT_URI` để trống (mặc định
   `https://hubsell-backend-sg.onrender.com/api/auth/hubsell-ads/callback`, đúng
   domain đã khai Go-Live). Save → Render deploy lại.
3. Từ lúc env có: worker **bỏ qua** xung ads của mọi gian Shopee chưa nối (log
   một dòng/gian); trang Trợ lý hiện thẻ "Kết nối Hubsell Ads"; Trung tâm điều
   hành + chuông có thẻ cho gian **đang chạy ads** (17/09, `ads-app-not-linked`).
4. 3 shop nhà: mở /ads/shopee, chọn gian, bấm **Kết nối Hubsell Ads**, đăng
   nhập đúng tài khoản gian đó → Đồng ý → về trang, toast "Đã kết nối". Worker
   nhặt trong ≤20s → xung ngay, lịch sử 30 ngày lượt kế.
5. Kiểm: log Render `[Ads-pulse]` gian đó, thẻ Trung tâm điều hành tự đóng,
   ví ads hiện số. Xong 3 shop thì tắt sandbox local (`backend/.env`
   HUBSELL_ADS_* sandbox giữ cho dev, không ảnh hưởng prod).

---

## 6. Đợt D — mô hình gợi ý "SP nào nên chạy ads, đặt thế nào" (bản tham mưu 17/09, anh Trung chọn làm D trước)

Nguyên lý người chạy ads: **ROAS = giá trị đơn × tỉ lệ chuyển đổi ÷ giá mỗi click**, còn
**lãi = ROAS × biên lãi − 1**. CTR KHÔNG nằm trong công thức lãi — nó chỉ quyết định lượng hiển thị
và điểm chất lượng, là chỉ số CHẨN ĐOÁN sau khi chạy (ảnh bìa/tiêu đề), không phải tiêu chí chọn SP
(SP chưa chạy thì chưa có CTR; CTR tự nhiên API không cấp).

**Nguồn số đã xác minh docs:** biên lãi/hòa vốn (P&L Hubsell) · tồn kho + tốc độ bán (Hubsell) ·
`product.get_item_extra_info` (app chính, 50 SP/call: sale, views, likes, rating_star, comment_count)
· `ads.get_recommended_item_list` (tag best selling/best ROI/top search, trạng thái đủ điều kiện,
loại ads đang chạy) · `ads.get_product_recommended_roi_target` (lower p80 / exact p50 / upper p20 —
dải ROAS của quảng cáo tương tự trên sàn) · `ads.get_create_product_ad_budget_suggestion` ·
`ads.get_recommended_keyword_list` (search_volume 30 ngày, quality_score, suggested_bid) · lịch sử
campaign 1-SP của chính item trong AdsCampaignDailyPerf.

### Tầng 1 — CỔNG LOẠI (trượt một cổng = không gợi ý, nói rõ vì sao + việc cần làm trước)
1. **Hòa vốn khả thi so với thị trường:** hòa vốn × hệ số an toàn > `upper_bound` của Shopee → mức
   ROAS cần có cao hơn cả nhóm 20% khắt khe nhất trên sàn → "chưa chạy được có lãi, xem lại giá/giá vốn".
2. **Biên lãi tin được:** có giá vốn, ≥ 5 đơn P&L 30 ngày (không thì dùng biên shop + gắn cờ).
3. **Tồn kho:** đủ ≥ 14 ngày bán ở tốc độ hiện tại × 1,5 (ads đẩy lượng; hết hàng giữa chừng mất thứ hạng).
4. **Sàn cho phép:** item không bị khóa/hết hàng, chưa chạy loại ads tương ứng.
5. **Bằng chứng xã hội:** ≥ 10 đánh giá và ≥ 4,5 sao; SP mới → "gom đánh giá trước" (click đắt mà không ai dám mua).

### Tầng 2 — ĐIỂM XẾP HẠNG (SP qua cổng; hiện thành 3 mức Nên chạy ngay / Thử nhỏ / Chưa nên, kèm lý do)
| Yếu tố | Cách đo | Vai trò |
|---|---|---|
| **Dư địa lãi** | ROAS thị trường (`exact`) ÷ hòa vốn của SP | trọng số lớn nhất — trả lời thẳng "chạy có lãi không" bằng số của sàn, không bằng hằng số tự chế |
| **Sức chuyển đổi tự nhiên** | sale ÷ views, SO VỚI TRUNG VỊ CỦA CHÍNH SHOP | SP tự nó bán được thì click ads mới ra đơn; chỉ dùng tương đối (views trọn đời nhiễu với SP lâu năm) |
| **Cầu** | tổng search_volume top từ khóa gợi ý + tag top search | trần lưu lượng — cầu thấp thì ROAS đẹp cũng không ra tiền |
| **Giá click chịu được** | suggested_bid trung bình so với giá bán × biên lãi × CVR tương đối | click đắt hơn mức SP gánh nổi → hạ hạng |
| **Đà bán** | tốc độ 7 ngày so với 30 ngày | đang lên thì ads khuếch đại, đang rơi thì ads không cứu |
| **Lịch sử ads của chính SP** | ROAS 30 ngày của campaign 1-SP cũ vs hòa vốn | bằng chứng mạnh nhất — ĐÈ mọi ước tính ở trên |

### Tầng 3 — CẤU HÌNH ĐỀ XUẤT (form một nút)
- Đấu thầu **tự động theo ROAS mục tiêu** (seller nhỏ không quản từ khóa; lợi thế của Hubsell là biết đúng mục tiêu).
- 3 mức mục tiêu: **Đẩy số** = hòa vốn × hệ số an toàn · **Cân bằng** = giữa mức an toàn và `exact` (mặc định) ·
  **Giữ lãi** = `exact`. Không bao giờ dưới mức an toàn.
- Ngân sách ngày = gợi ý của Shopee, CHẶN TRẦN bởi (a) tiền thử tối đa 7 ngày ≤ 10% lãi 30 ngày của SP,
  (b) lượng hàng còn trong kho; không thấp hơn `min_budget` của sàn.
- Tạo xong: Trợ lý gác bằng luật hiện có (ngưỡng tiền, dưới hòa vốn, tự dừng/bật lại).

### Code chờ cho B/C
- C: phần ĐỌC `get_recommended_keyword_list` được kéo vào D làm đầu vào (cầu + giá click); phần hiện/sửa từ khóa vẫn gác.
- B: đứng độc lập, không cần code giữ chỗ. Chỗ chờ DUY NHẤT nên làm ngay trong D: campaign tạo từ Hubsell ghi
  nguồn tạo + ảnh chụp đề xuất lúc tạo (mục tiêu, ngân sách, điểm) → B biết ngân sách gốc, và có dữ liệu chấm
  "gợi ý đúng/sai" như bảng điểm diễn tập.

### Chi phí call
Nền: `recommended_item_list` 1 call/gian/ngày + `item_extra_info` 1 call/50 SP/ngày (app chính). Khi seller mở
thẻ một SP: ROI target + budget suggestion + keyword list = 3 call, cache 24h. Tạo campaign: 1 call ghi.

### Bước 0 trước khi code
Probe ĐỌC trên gian ANO (đã nối Hubsell Ads 17/09): `recommended_item_list`, và với 3 SP bán chạy:
ROI target + budget suggestion + keyword list → xem dải số thật (đặc biệt dải ROAS so với hòa vốn thật của ANO)
rồi mới chốt ngưỡng cổng và trọng số.

### Trạng thái code đợt D (17/09 chiều — local, chờ anh Trung chốt push)
- **Khung + bộ chấm:** `ads-recommend.ts` (thuần, 13 test) · `ads-recommend-data.ts` (gom DB + lệnh tạo) · tab
  `ads-recommend-tab.tsx` (4 ô lọc, bảng stickyHeader, hộp thoại Điều kiện / Chấm điểm / 3 mức mục tiêu + ngân sách +
  MỘT nút). Bảng mới `ads_item_signals` + 2 cột `AdsCampaign.createdByHubsellAt/hubsellProposal`
  (migration `20260917140000_ads_item_signals`, Render tự `migrate deploy`).
- **Pha 2 — số thật của sàn:** `ads-item-signals.ts`: lượt NỀN 1 lần/ngày/gian ăn theo lượt lịch sử ads của worker
  (`adsItemSignalsDue`), gồm extra_info (app chính, 50 SP/call) + recommended_item_list + 3 call/SP cho TOP 30 ứng
  viên (biên lãi dương, chưa chạy ads, doanh thu lớn nhất). Nút **"Lấy / Cập nhật số của sàn"** trên tab
  (`POST recommendations/sync`, chạy nền, FE hỏi lại 10s/lần, chống bấm dồn 10'). Mở hộp thoại một SP chưa có dải
  ROAS → tự lấy riêng SP đó (`POST recommendations/refresh-item`, 3 call) rồi chấm lại.
- **Bước 0 — probe đọc thuần** (sau khi lên prod, đăng nhập app rồi mở URL này trên trình duyệt):
  `GET /api/ads/shopee/recommendations/probe?channelId=<gian ANO>&itemId=<item_id SP bán chạy>` → in nguyên văn 5
  endpoint. Việc cần soi: shape thật của `recommended_item_list` (mảng hay bọc `item_list`), giá trị thật của
  `item_status_list`, dải ROI so với hòa vốn thật của ANO, đơn vị `suggested_bid`/`budget` (₫). Chốt xong mới tin
  ngưỡng cổng "khả thi" và trọng số "dư địa".
- **CHƯA xác minh sống:** `create_manual_product_ads` (lần bấm Tạo chiến dịch đầu tiên trên gian thật), 5 endpoint
  đọc ở trên (probe), enum `item_status_list`.

### Kết quả probe thật trên ANO (17/09 ~12h20, prod) — đã chỉnh code theo
- `get_item_extra_info`: OK. **`views` KHÔNG phải trọn đời** (SP 870 lượt bán trọn đời mà views 2.464) → tỉ lệ chuyển
  đổi tự nhiên = số bán 30 ngày của Hubsell ÷ views; trên ANO ra 1,9–5,6% (hợp lý).
- `get_product_recommended_roi_target`: OK, vd lower 6,8 / exact 9,8 / upper 11,8; 30 ứng viên ANO đều quanh 6–11x.
- `get_create_product_ad_budget_suggestion`: đơn vị ₫; **min_budget = 100.000₫/ngày**, recommended ~249k,
  `max_budget = 9999999999` = không giới hạn (bỏ). Mức tối thiểu 100k thường cao hơn "mức thử an toàn" của SP nhỏ →
  ghi chú ngân sách nói thẳng điều đó.
- `get_recommended_item_list`: mảng phẳng, ANO 27 SP; `item_status_list` thấy "normal";
  `ongoing_ad_type_list` thật là `"product_ads"` | `"no_ongoing_promotion"` (gạch dưới — bản đầu lọc sai, đã sửa);
  `sku_tag_list` rỗng ở mẫu.
- `get_recommended_keyword_list`: **trả 0 từ khóa** cho mọi SP ANO đã thử (không kèm `input_keyword`) → yếu tố Cầu và
  Giá click đang ở mức trung tính. Việc treo: thử gọi kèm `input_keyword` = vài chữ đầu tên SP.
- **Thực tế ANO:** 65/67 SP đang bán thiếu giá vốn → cả bảng "Chưa nên" với lý do "Nhập giá vốn" (đúng: hòa vốn 1,6–1,8x
  là ảo). Thêm dải vàng "N sản phẩm đang bán chưa có giá vốn" + nút sang /finance/cost-prices. Thiếu giá vốn xét theo
  chính dòng hàng của SP (>20% lượng bán), không theo cờ cấp đơn.

---

## 7. VIỆC GÁC LẠI — làm khi khách yêu cầu (chốt 17/09/2026)

Mỗi việc ghi đủ: làm gì · đã có gì sẵn · bước đầu tiên khi mở lại.

### Từ đợt D (Gợi ý chạy ads) — đã live, còn treo
1. ✅ ĐÃ BẮN SỐNG 24/09 21:58 (anh Trung bấm Tạo chiến dịch từ Gợi ý: Túi đeo ngực ANO, 100.000₫/ngày, ROAS 6,7x → campaign 201358573 chạy thật, sổ SUCCESS) — ~~Lệnh tạo chiến dịch chưa bắn sống.~~ `createCampaignFromRecommendation` →
   `create_manual_product_ads` viết theo docs. Bước đầu: nhập giá vốn cho 1 SP ANO bán chạy để qua cổng →
   bấm "Tạo chiến dịch" với ngân sách tối thiểu 100k → soi Sổ hành động + Seller Center → dừng campaign test.
2. **Từ khóa gợi ý trả rỗng** cho mọi SP ANO (gọi không kèm `input_keyword`) → yếu tố Cầu + Giá click đang
   chấm trung tính. Bước đầu: probe lại với `input_keyword` = 2–3 chữ đầu tên SP; có số thì nối vào
   `syncAdsItemProposal`.
3. **Rút gọn giao diện cho seller nhỏ** (đã trình, anh chốt "như hiện tại ok"): bảng 4 cột, ẩn mặc định 5 cột
   số, "Chưa nên" gom sau ô đếm, hộp thoại gấp Điều kiện/Chấm điểm sau "Xem căn cứ". Làm khi khách kêu rối.
4. **Chấm lại gợi ý đúng/sai:** `AdsCampaign.createdByHubsellAt + hubsellProposal` đã ghi sẵn lúc tạo —
   chưa có màn hình so "đề xuất lúc tạo" với "kết quả 14 ngày sau".
5. **DarkMan chưa nối Hubsell Ads** (việc của anh, 1 phút trên trang Trợ lý quảng cáo).

### Từ đợt A (Mục tiêu ROAS đang lỗ) — đã live, còn treo
6. ✅ ĐÃ BẮN SỐNG 24/09 22:20 (route roas-target trên Túi Đeo Chéo Nam 12,2 → 12,3 → 12,2, sàn nhận cả hai, sổ 2 dòng manual) — ~~`change_roas_target` chưa bắn sống.~~ Nút "Nâng lên X" gọi lệnh thật; lần bấm đầu trên campaign đấu
   thầu tự động của ANO/DarkMan là lần xác minh (lỗi sàn ghi nguyên văn vào Sổ hành động).
7. **Máy tự nâng mục tiêu** (executor) chưa làm — chỉ làm sau khi việc 6 xác minh OK và anh chốt luật.

### Đợt B — chưa code
8. ✅ ĐÃ CODE 24/09 (mục 10) + ✅ change_budget ĐÃ BẮN SỐNG 22:25 qua write-probe trên campaign ĐANG CHẠY 201358573 (100.000 → 101.000 → 100.000, sàn nhận; trên campaign ĐÃ TẠM DỪNG cũ 55242573 sàn trả error_server → chỉ đổi ngân sách campaign đang chạy, executor vốn chỉ hạ campaign ongoing) — **Hạ ngân sách trước, tắt sau** (`change_budget`, nấc `cut_budget` trong executor; campaign không giới hạn
   ngân sách mà lỗ thì đặt trần trước). Cần probe `change_budget` + mở rộng cờ Hubsell ghi ngân sách gốc
   (campaign tạo từ Hubsell đã có số gốc trong `hubsellProposal`).
9. ✅ ĐÃ CODE 24/09 (mục 10) — **Cờ ví tự nạp** (`get_shop_toggle_info`, +1 call/xung): ví cạn mà không tự nạp → báo đỏ; đã bật tự nạp →
   hạ mức. Cắt cảnh báo ví cạn giả.

### Đợt C — chưa code
10. ✅ ĐÃ CODE 24/09 (mục 11) — **Bảng từ khóa đã chọn trong modal campaign thủ công** (`setting_info` info_type 2, 0 call thêm) — chỉ
    đọc, ghi rõ Shopee không cấp hiệu suất từng từ khóa.
11. **Sửa từ khóa/giá thầu** (`edit_manual_product_ad_keywords`) — chỉ làm khi có seller thật dùng bảng đọc.

### Khác
12. ✅ ĐÃ CODE 24/09 (mục 12, chỉ đọc; ANO eligible chưa chạy) — **GMS = GMV Max cấp shop:** chi tiêu GMS hiện KHÔNG vào bảng chiến dịch (chỉ nằm trong tổng chi cấp shop).
    Bước đầu: probe `check_create_gms_product_campaign_eligibility` trên 3 shop nhà. Đây cũng là nơi duy nhất
    tính được hòa vốn theo đúng rổ ads (có `get_gms_item_performance` từng SP).
13. **Trần gọi API theo app:** ticket Shopee 2098790879624904785 ĐÓNG 10/10/2026 — Shopee không công khai số
    (chỉ nói cấp shop ~1 call/phút OK); khi qua ~800 gian chạy ads phải đo `exceed_partner_api` thật trên worker
    rồi mới chỉnh `ADS_APP_QPS` (hiện 3 call/s, mặc định tự chọn).
14. **Thẻ nhắc trong tour kết nối Shopee** ("có chạy quảng cáo thì sang Trợ lý bấm Kết nối Hubsell Ads") — anh
    chốt không cần ("có hiện là được rồi").

Công cụ sẵn có khi mở lại: route đọc thử `GET /api/ads/shopee/recommendations/probe?channelId=&itemId=`,
`POST /api/ads/shopee/write-probe`, seed demo `npx tsx scripts/seed-ads-demo.ts [--many] [--clean]` (6 kịch bản
gợi ý + ca mục tiêu dưới hòa vốn), cách soi UI local ghi trong memory `hubsell-local-test-chrome`.


## 8. Bộ lọc khoảng ngày chuẩn cho trang Trợ lý quảng cáo Shopee/Lazada (24/09/2026)

Anh Trung 24/09: "bộ lọc sẵn cơ bản quá" — 4 nút cứng Hôm nay / 7 / 14 / 30 ngày thay bằng
`DateRangePicker` dùng chung của app (Hôm nay · Hôm qua · 7 ngày qua · 30 ngày qua · Tháng này ·
Tháng trước + lịch kép chọn tay), cùng khuôn trang Quảng cáo TikTok và các trang báo cáo.

**Backend (`routes/ads.ts`, lõi `ads-insights.ts`):**
- `resolveAdsDateRange(query)` — nguồn duy nhất đọc `?from=&to=` (ngày sàn, giờ VN) hoặc `?days=`
  (đường cũ, mobile/khách cũ vẫn chạy): chọn ngược tự đảo, ngày cuối tương lai cắt về hôm nay,
  dài quá trần thì kéo ngày đầu lên + cờ `clamped`. Test `lib/__tests__/ads-dates.test.ts` (13 ca).
- Trần `ADS_RANGE_MAX_DAYS = 90`: MẶC ĐỊNH TỰ ĐẶT theo ngân sách RAM sau sự cố OOM 09/2026 (gian
  150 campaign × 90 ngày ≈ 13.500 dòng Decimal một lượt mở trang), KHÔNG phải giới hạn của sàn.
  Số hiệu suất trong DB không bị dọn (xung ads chỉ ghi đè) nên "Tháng trước" có số thật kể từ ngày
  gian bắt đầu kéo; sync lần đầu chỉ lùi 30 ngày nên trước mốc đó không có gì.
- `computeChannelAdsInsights(channel, { perfFromKey })` nạp `dailyPerf` rộng hơn 30 ngày khi bộ lọc
  xem xa hơn; các cửa sổ rule engine (today/3d/7d/30d) so theo mốc ngày nên verdict không đổi;
  executor / ops-alerts gọi không truyền → y như cũ.
- Dashboard cắt campaign + chart + AdSpend theo `from→to` (so bằng mốc ngày UTC = cách cột
  `@db.Date` lưu); payload thêm `from, to, days (số ngày trong khoảng), rangeClamped, rangeMaxDays,
  perfSince (ngày sớm nhất gian có số)`.
- Bảng điểm Trợ lý (`assistant-scorecard`) và soi sống Lazada (`live-detail`) nhận cùng `from/to`;
  soi sống Lazada: sàn chấp nhận khoảng dài bao nhiêu CHƯA xác minh (lỗi nếu có trả nguyên văn về modal).

**Frontend:** `shopee-ads-page.tsx` state `range: DateRange` (mặc định 7 ngày qua), `formatRangePhrase`
/ `capitalizePhrase` / `rangeDayCount` thêm vào `lib/date-range.ts` cho câu chữ ("7 ngày qua",
"tháng này", "từ 10/07/2026 đến 20/07/2026"); dòng vàng dưới thanh công cụ khi khoảng bị cắt theo trần
hoặc chọn trước ngày gian bắt đầu kéo số ("Hubsell chỉ có số quảng cáo của gian này từ dd/mm/yyyy").
Lazada dùng chung component nên được luôn.

**Kiểm local (DB dev, seed demo + bồi 60 ngày hiệu suất, đã dọn):** request đúng `from/to`; Tháng trước
→ 01/08–31/08 có số; chọn tay 10/07–20/07 (trước mốc kéo 26/07) → 0đ + dòng vàng nói rõ; API:
01/06→hôm nay bị cắt 90 ngày (`rangeClamped: true`), tương lai co về hôm nay, `days=14` cũ vẫn chạy.


## 9. Đợt E — Rổ thứ tư "ĐANG LÃI NHƯNG BỊ CHẶN PHÂN PHỐI" (24/09/2026, anh Trung: "làm đi em")

### 9.1 Vì sao
Anh hỏi "Shopee dựa vào đâu đánh giá hiệu quả, tối ưu kiểu gì". Câu trả lời đã trình (24/09 đêm):
- Shopee chỉ có MỘT thước: ROAS = GMV quy cho ads (7 ngày sau click, trực tiếp + gián tiếp) / tiền ads.
  Shopee không biết giá vốn — với sàn ROAS 3x là "hiệu quả", với SP biên 20% là lỗ. Đấu thầu tự động chỉ
  tiêu hết ngân sách trong phạm vi ROAS mục tiêu seller đặt.
- Nút vặn Shopee cho: ngân sách ngày, ROAS mục tiêu (auto bidding), từ khóa + giá thầu (manual), vị trí
  Khám phá, chọn SP, bật/tắt. KHÔNG có lịch giờ, KHÔNG có hiệu suất từng từ khóa qua API.
- Định vị Hubsell: "Shopee tối ưu để tiêu hết tiền, Hubsell tối ưu để còn lãi" — không làm bot giá thầu.
- Vòng tối ưu chuẩn 4 rổ: lỗ nặng → tắt (Q1/Q3 đã có); lỗ nhẹ → hạ ngân sách / nâng mục tiêu (đợt A có
  nút, đợt B chưa); lãi mỏng → giữ (Q2/Q4 đã có); **lãi tốt nhưng bị chặn → nới (ĐỢT E, mới)**.

### 9.2 Số thật trước khi code (đọc prod qua Chrome anh, 7 ngày trọn 17–23/09)
- DarkMan: 142 campaign, 0 đang chạy, chưa nối Hubsell Ads.
- ANO: 71 campaign, **1 đang chạy** "Túi Đeo Chéo Nam" — manual ad, đấu thầu TỰ ĐỘNG, ngân sách KHÔNG giới
  hạn, chi 1.716.678đ/7 ngày (≈245k/ngày), 63 đơn broad, ROAS 9,44x, hòa vốn 6,9x, mục tiêu đang đặt 12,2x.
  → rơi đúng ca "mục tiêu bó": lãi, nhưng sàn đấu tới 12,2x không tới nên phân phối dè dặt.
- Kết luận: mẫu shop nhà quá mỏng để rút ngưỡng từ số; mọi mốc phải lấy từ tài liệu sàn hoặc ghi rõ là
  mặc định tự đặt.

### 9.3 Luật (`assessDelivery` trong `ads-assistant-rules.ts`, thuần, 12 test `ads-delivery.test.ts`)
Chỉ xét khi: campaign `ongoing` ∧ verdict Trợ lý = `healthy` ∧ có hòa vốn ∧ **≥ 3 ngày trọn có tiêu tiền
trong 7 ngày trước hôm nay** (bài học 14/09: bỏ hôm nay, không phán trên mẫu mỏng) ∧ ROAS 7 ngày ≥ hòa vốn ×
dangerFactor (cùng mốc vùng an toàn đợt A) ∧ mục tiêu (nếu có) đã ở vùng `ok`.
- `budget_capped`: ngân sách > 0 ∧ chi tiêu TB của ngày CÓ tiêu ≥ **90%** ngân sách ngày. 90% là MẶC ĐỊNH
  TỰ ĐẶT (Shopee không công bố; TikTok dùng 80% cho tự tăng ngân sách GMV Max, Shopee lấy chặt hơn).
- `target_binding`: đấu thầu tự động ∧ ROAS 7 ngày < mục tiêu đang đặt (chưa đạt) — cơ chế Shopee mô tả ở
  `get_product_recommended_roi_target` (lower bound = nhiều hiển thị hơn). Ngân sách chặn được ưu tiên nếu
  cả hai cùng xảy ra.
- Không thì `null` — không có gì để nới, nhãn "Ổn" như cũ.
- CHỈ GỢI Ý: Hubsell không tự tăng ngân sách / hạ mục tiêu (cùng chốt "chỉ gợi ý" của TikTok 23/09).

### 9.4 Hiển thị
- Cột Trợ lý: nhãn xanh dương "Ngân sách đang chặn" / "Mục tiêu đang bó" thay "Ổn" (chỉ khi healthy).
- Dải xanh trên trang: "N chiến dịch đang lãi nhưng bị chặn phân phối — có thể thêm đơn" (`assistant.deliveryCount`).
- Modal: khối xanh — dữ kiện từng dòng (ROAS 7 ngày trọn · hòa vốn; % ngân sách hoặc mục tiêu đang đặt) rồi
  kết luận + mốc KHÔNG nên hạ dưới (`safeTarget` = hòa vốn × 1,1 làm tròn lên 0,1) + "sửa trên Seller Center".
- Payload: `campaigns[].delivery` (DeliveryCheck | null), `assistant.deliveryCount`. Lazada dùng chung.

### 9.5 Còn treo sau đợt E (không tự làm)
1. `get_product_recommended_roi_target` (+1 call/campaign khi mở modal): ROAS mục tiêu Shopee gợi ý lower/exact/upper
   cho SP — đặt cạnh `safeTarget` của Hubsell để seller có hai mốc.
2. Đợt B (hạ ngân sách trước khi tắt) — nấc người chạy ads chuyên nghiệp đòi đầu tiên.
3. Xác minh sống `change_roas_target` + `create_manual_product_ads` trên ANO (mục 7 việc 1, 6).
4. Đợt C từ khóa chỉ đọc; GMS (mục 7 việc 12).


## 10. ĐỢT B ĐÃ CODE (24/09/2026 đêm, anh Trung: "Em làm đợt B đi") — hạ ngân sách trước, tắt sau + cờ ví tự nạp

### 10.1 Căn cứ docs Shopee (đọc lại bằng Chrome anh 24/09)
- `edit_manual_product_ads` với `edit_action = "change_budget"`: tham số **`budget`** (float) = ngân sách NGÀY. Sàn tự
  chặn mức không hợp lệ bằng `ads.campaign.error_daily_budget_range` → Hubsell KHÔNG đoán mức tối thiểu, lỗi ghi
  nguyên văn vào Sổ hành động. Enum đầy đủ: start, pause, resume, stop, delete, change_budget, change_duration,
  change_smart_creative, change_location, change_enhanced_cpc, change_roas_target.
- `get_shop_toggle_info` (GET, không tham số): `auto_top_up` (bool), `campaign_surge` (bool), `data_timestamp`.
  App types: Seller In House, Marketing, Ads Service… → app Hubsell Ads gọi được.

### 10.2 Nấc `cut_budget` trong executor (`ads-auto-execute.ts`)
- `planAutoAction` (thuần, test `ads-budget-cut.test.ts` 13 ca): spike → pause; pause_now + cờ
  `autoExecute.cutBudgetFirst` (mặc định BẬT) + sàn có lệnh đổi ngân sách (Shopee) → chưa hạ trong ván → `cut_budget`;
  đã hạ HÔM NAY → không làm gì (một nấc/ngày, đợi đơn về); đã hạ hôm trước → pause. Lazada: tắt như cũ.
- Mức hạ `planBudgetCut`: max(50% ngân sách, 70% chi tiêu TB ngày 7 ngày trước), làm tròn 1.000; KHÔNG giới hạn →
  trần = 70% chi tiêu TB (không có chi tiêu → không hạ, tắt như cũ). Hai tỷ lệ = MẶC ĐỊNH TỰ ĐẶT (docs mục 3 đợt B).
- Trạng thái nấc: live đọc cờ campaign (`hubsellBudgetCutAt/On`), diễn tập đọc SỔ (dòng cut_budget PLANNED cùng ván
  `-c{cycle}`) → diễn tập cũng đi đúng trình tự hạ → ngày sau tắt.
- Cờ trên `AdsCampaign` (migration `20260924230000_ads_budget_cut_auto_topup`): `hubsellBudgetCutAt`,
  `hubsellBudgetBefore` (số gốc, 0 = không giới hạn), `hubsellBudgetCut`, `hubsellBudgetCutLogId`, `hubsellBudgetCutOn`.
- **01/10/2026:** chiến dịch bị hạ mà không bị dừng, sau đó luật chấm Ổn → máy tự trả số gốc ở lượt kế (không đợi lệnh
  bật lại); lệnh trả bị sàn báo quá nhịp thì xung kế gửi lại. Chi tiết: ADS-NHIP-CANH-BAO.md mục 12.5.
- Trả ngân sách gốc (`restore_budget`): máy tự bật lại (ROAS đạt) → trả ngay sau resume; chủ shop bấm Bật lại trong
  Hubsell → trả; chủ shop bấm **Trả lại ngân sách** (route `POST /campaigns/:id/restore-budget`, campaign vẫn chạy).
  Sàn từ chối → giữ cờ, sổ có dòng FAILED.
- Người tự đổi ngân sách trên Seller Center: sync thấy `budget ≠ hubsellBudgetCut` → `reconcileHubsellBudgetFlags`
  xóa cờ, dòng hạ thành OVERRIDDEN, nhật ký "↩️ … Trợ lý thôi giữ số gốc". Người luôn thắng máy.
- Live ghi nhật ký vận hành "✂️ Trợ lý hạ ngân sách…". (Trước 01/10/2026 mọi lệnh còn tính vào trần `maxActionsPerDay` — đã gỡ.)

### 10.3 Ví tự nạp
- Xung Shopee bước 6 (+1 call/gian/xung): `get_shop_toggle_info.auto_top_up` → `Channel.adsAutoTopUp`.
- Thẻ "ví sắp cạn" (ops-alerts): auto_top_up true → severity **medium** + câu "sàn sẽ tự bù, chỉ cần chắc nguồn tiền
  nạp"; false → high + "KHÔNG bật tự nạp — hết ví là quảng cáo ngừng hiển thị"; null → như trước. Dải vàng trên trang
  Trợ lý cùng câu chữ (`wallet.autoTopUp`).

### 10.4 UI
- Cấu hình Trợ lý: công tắc "Hạ ngân sách trước, tắt sau" (chỉ Shopee) trong khối Tự thực thi.
- Bảng: nhãn tím "Hubsell đã hạ ngân sách" dưới trạng thái; modal: khối tím số gốc → mức đã đặt + nút "Trả lại ngân
  sách"; Sổ hành động: "Máy đã hạ ngân sách" / "Diễn tập hạ ngân sách" / "Seller đã đổi ngân sách" / "Máy đã trả ngân sách".

### 10.5 Kiểm chứng
- Diễn tập trên DB dev (gian demo, mode dry_run): lượt 1 → DEMO-5 pause (spike) + DEMO-3 `cut_budget` PLANNED
  "200.000₫ → 109.000₫ = 70% chi tiêu TB (155.000₫)"; lượt 2 cùng ngày → không thêm dòng (skippedDone 1). UI: nhãn +
  khối modal + nút Trả lại (bấm → lỗi thật "Gian chưa ủy quyền Hubsell Ads", đúng vì demo không có token).
- 626 test backend pass (+13 mới), tsc + eslint sạch.
- **CHƯA BẮN SỐNG** `change_budget` trên shop thật: lần đầu ở mode live trên ANO/DarkMan là lần xác minh (lỗi sàn
  ghi nguyên văn). ANO/DarkMan hiện dry_run → sổ sẽ hiện "Diễn tập hạ ngân sách" trước khi anh chuyển live.


## 11. ĐỢT C ĐÃ CODE (24/09/2026 đêm, anh Trung: "Làm tiếp đợt C đi em") — từ khóa: đọc được gì thì hiện, gợi ý có số

### 11.1 Căn cứ docs Shopee (đọc lại bằng Chrome anh 24/09)
- `get_product_level_campaign_setting_info` info_type **2** = `manual_bidding_info`: `enhanced_cpc`, `selected_keywords[]`
  (keyword, status ∈ deleted|normal|reserved|blacklist, match_type ∈ exact|broad, bid_price_per_click),
  `discovery_ads_locations[]` (location ∈ daily_discover|you_may_also_like, status active/inactive, bid_price).
  Cùng call với info_type 1,3 → hỏi "1,2,3" trong xung = **0 call thêm**.
- `get_recommended_keyword_list`: item_id (bắt buộc) + `input_keyword` (tùy chọn, "keyword seller typed in the manually
  add keyword window"); trả `suggested_keywords[]` (keyword, quality_score, search_volume 30 ngày, suggested_bid);
  docs ghi "only return the highly recommended keywords" → không kèm input_keyword có thể rỗng (probe ANO 17/09).
- **Không tồn tại** hiệu suất từng từ khóa qua API (Lazada có) → máy không có căn cứ tự sửa từ khóa; đợt C CHỈ ĐỌC + đối chiếu.

### 11.2 Code
- Xung: `upsertShopeeCampaignSettings` hỏi info_type "1,2,3", lưu nguyên văn `AdsCampaign.manualBidding` (JSON, null khi
  auto/trống). Migration `20260925000000_ads_keywords` (+ `ads_item_signals.kwSuggestions/kwSuggestionsAt`).
- `ads-keywords.ts` (thuần + service, test `ads-keywords.test.ts` 8 ca):
  `parseManualBidding` → khối gọn; `mergeKeywordSignals(selected, suggestions)` → gợi ý ∩ đang chọn = `inCampaign`,
  bid đang đặt > suggested_bid × **KEYWORD_OVERPAY_FACTOR 1,3** = `overpaid` (MẶC ĐỊNH TỰ ĐẶT, docs mục 3 "> 30%"),
  xếp hớ trước → gợi ý chưa có theo lượt tìm → đang có; từ khóa đã xóa/blacklist không tính; từ khóa đang chạy mà
  Shopee không gợi ý liệt kê riêng (không có số để so). `getCampaignKeywordSuggestions`: cache 24h
  (`SIGNAL_FRESH_HOURS`), hết hạn → gọi sàn không kèm input_keyword, rỗng → gọi lại kèm 2–3 chữ đầu tên SP
  (`inputKeywordFromName`), giữ tối đa 60 từ; tối đa 2 call/lượt bấm.
- Route `GET /api/ads/shopee/campaigns/:id/keyword-suggestions` (chỉ Shopee). Payload dashboard thêm `campaigns[].keywords`.
- Modal: khối "Từ khóa trong chiến dịch" (campaign thủ công): bảng từ khóa đang chọn (khớp, giá thầu, trạng thái) + dòng
  vị trí Khám phá + câu nói thật "Shopee KHÔNG cấp hiệu suất từng từ khóa qua API"; nút **Từ khóa Shopee gợi ý** → thêm cột
  "Shopee gợi ý" (hớ N%) vào bảng đang chọn + bảng gợi ý (lượt tìm, điểm CL, bid gợi ý, Có/Chưa có). Vàng = hớ, xanh = chưa có.

### 11.3 Kiểm chứng
- Soi local (DB dev, gian demo, manualBidding + cache gợi ý đặt tay): bảng 3 từ khóa đang chạy (deleted ẩn), hớ 43%
  (2.000₫ vs 1.400₫), gợi ý "ví da"/"balo nam" chưa có, "túi riêng" không có số để so; route fromCache=true.
- 633 test backend pass (+8), tsc + eslint sạch (backend + frontend).
- **CHƯA bắn sống** get_recommended_keyword_list kèm input_keyword trên shop thật — lần bấm đầu trên ANO là lần xác minh
  (rỗng cả hai lần thì UI nói rõ). manual_bidding_info sẽ về ở xung kế tiếp sau deploy (30').

### 11.4 Còn treo
- Ghi từ khóa (`edit_manual_product_ad_keywords`: add/delete/change_bid) — chỉ làm khi có seller thật dùng bảng đọc.


## 12. GMS = GMV MAX CẤP SHOP — ĐÃ CODE (24/09/2026 đêm, anh Trung: "Làm nốt GMS đi em")

### 12.1 Docs Shopee (đọc lại bằng Chrome anh 24/09) — điều làm thay đổi thiết kế
- `check_create_gms_product_campaign_eligibility` (GET, không tham số): `is_eligible` + `reason` ∈ active_campaign
  (shop ĐANG chạy GMS — cách DUY NHẤT biết qua API) | not_whitelisted | not_have_enough_sku | exclusive_with_other_campaign.
- `get_gms_campaign_performance` / `get_gms_item_performance` (POST): theo KHOẢNG ngày `DD-MM-YYYY`, **start ≠ end**
  (`error_same_start_end_dates` — KHÔNG có số theo ngày lẻ), ≤ 1 tháng, lùi ≤ 6 tháng; `campaign_id` bỏ trống = GMS
  hiện có; báo cáo đủ expense/impression/clicks/broad_gmv/broad_order/direct_*/roi/cir/cpc/cr. Item perf phân trang ≤100.
- `edit_gms_product_campaign` (POST): change_budget (`daily_budget`), change_duration, pause, resume, start,
  change_roas_target (`roas_target` 0 = Auto Bidding, >0 = Custom ROAS, 1 số lẻ), `reference_id`. **Không có endpoint đọc
  cấu hình** (ngân sách/mục tiêu/trạng thái) của GMS.
- Probe prod ANO (route `gms/probe`): is_eligible **true**, reason null → đủ điều kiện nhưng **chưa chạy GMS**
  (campaign_not_found); DarkMan chưa nối Hubsell Ads; đối chiếu 7 ngày trọn: tổng chi cấp shop = tổng chi campaign =
  1.716.678đ (gap 0, đúng vì không có GMS). **Cú call GMS thứ 4 liên tiếp dính `ads_rate_limit_shop_api`** → sync giãn
  1,5 s giữa các call GMS.

### 12.2 Cách lưu (chốt từ docs, không ép vào bảng campaign)
- Không có số theo ngày → KHÔNG đưa GMS vào `AdsCampaign/DailyPerf` (rule engine cửa sổ today/3d không áp được).
  Bảng riêng `ads_gms_reports` (cửa sổ 7d / 30d ngày TRỌN, bỏ hôm nay) + `ads_gms_item_reports` (7d, từng SP có số),
  `Channel.adsGmsStatus/adsGmsCheckedAt`. Migration `20260925010000_ads_gms`.
- Sync ở lượt LỊCH SỬ ads (6h) `syncShopeeGms`: eligibility (1) → active: campaign 7d (1) + 30d (1) + items 7d (1–3
  trang) ≈ 4 call/6h, giãn 1,5 s; không còn active → dọn báo cáo cũ. Test thuần `ads-gms.test.ts` (7 ca).
- Dashboard `gms` (đọc DB): status, 2 cửa sổ, hòa vốn CẤP SHOP để tô màu (GMS phủ mọi SP). Route
  `GET /api/ads/shopee/gms/items` ghép từng SP với **hòa vốn của chính SP** (bảng hòa vốn SP) — nơi duy nhất tính được
  hòa vốn đúng rổ ads của GMV Max.
- CHỈ ĐỌC: không hành động tự động, không nút ghi (edit_gms_product_campaign chưa bắn sống, chưa nối executor).

### 12.3 UI (sửa 22:30 sau khi anh hỏi "đặt ở đâu, tính kỹ không rối" — điểm 10 khẩu vị: không chèn khối phụ lên trên bảng chính)
- TAB RIÊNG "GMV Max cấp shop" chỉ hiện khi status = active (không chen vào Tổng quan; từng SP gọi API khi mở tab): 2 ô cửa sổ (chi, GMV, đơn, ROAS · hòa vốn
  shop), câu nói thật "Shopee không xếp khoản này vào chiến dịch sản phẩm, chỉ có trong tổng chi cấp shop, không có số
  từng ngày"; dòng đỏ khi ROAS < hòa vốn; nút **Xem từng sản phẩm** → dialog bảng SP (chi, đơn, GMV, ROAS, hòa vốn SP,
  đỏ khi lỗ) + câu "SP lỗ thì loại khỏi GMV Max trên Seller Center — Hubsell chưa có lệnh ghi cho GMS".
- 22:36 anh "chưa thấy GMS ở đâu / chưa thấy gợi ý từ khóa": tab GMV Max cấp shop LUÔN có với gian đã nối Ads
  (prod chưa có status vì lượt 6h chưa chạy) — xung 30' hỏi eligibility ngay khi adsGmsStatus null; khối từ khóa mở
  cho MỌI campaign Shopee có SP (2 campaign ANO đang chạy đều auto bidding nên điều kiện cũ "thủ công" giấu mất).
- 22:42 anh "giải thích ngắn gọn, thêm chấm than đỏ": khi CHƯA chạy GMS, tab hiện MỘT hộp màu có biểu tượng, một câu:
  chưa có trạng thái (vàng, đang hỏi Shopee) · chưa bật (xanh, Shopee cho phép nhưng chưa bật) · chưa whitelist (xám) ·
  thiếu SP (vàng) · chương trình khác (vàng) · lỗi sàn (đỏ). Mô tả khối: "Shopee tự chạy quảng cáo cho cả gian. Tiền
  tiêu ở đây không nằm trong bảng chiến dịch ở tab Tổng quan, chỉ có trong tổng chi cấp shop."

### 12.4 Kiểm chứng
- Soi local (gian demo, đặt tay status active + 2 báo cáo + 3 SP): khối hiện đúng, 7d ROAS 2,88x < hòa vốn shop 3,52x
  → dòng đỏ; dialog 3 SP: 4,67x xanh, 1,56x và 0,5x đỏ so hòa vốn SP. tsc + eslint sạch; test backend +7.
- **CHƯA có shop nhà nào chạy GMS** → đường "active" chưa soi bằng số thật; ANO bật GMV Max cấp shop trên Seller
  Center thì lượt lịch sử kế tiếp (≤ 6h) sẽ có số, hoặc gọi `gms/probe` để xem ngay.

### 12.5 Còn treo (không tự làm)
- ~~Ghi lên GMS~~ → ĐÃ CODE 25/09 theo task Shopee Open Platform, xem mục 13 (chủ shop bấm, không executor).

## 13. GMS LỆNH GHI — task Shopee Open Platform "Integrate Shop GMV Max Ads API" (25/09/2026, anh Trung: "kiểm tra và làm luôn")

### 13.1 Task Shopee giao (đọc Task Center qua Chrome anh 25/09 13:00)
- Task #3, scene API Integration & Migration, **Recommended** (không Mandatory, cột Penalty trống), Complete Method
  **Auto Check**: app phải gọi thành công **≥ 1 lần `v2.ads.create_gms_product_campaign`**; "required for developers who
  already support Basic Ads API". Period 25/09/2026 → 06/03/2026 (ngày kết thúc SỚM HƠN ngày bắt đầu — lỗi dữ liệu phía
  Shopee, coi như không có hạn cứng). Docs dẫn: Shopee On-Platform Ads API Guide.
- Docs 4 endpoint (đọc 25/09):
  - `create_gms_product_campaign` POST: `start_date` (DD-MM-YYYY, **không hẹn ngày tắt thì PHẢI là hôm nay** —
    `ads.campaign.invalid_start_date`), `end_date?`, `daily_budget` float, `roas_target?` (bỏ/0 = GMV Max Auto Bidding,
    >0 = Custom ROAS, **sàn CẮT còn 1 số lẻ**: 10,199999 → 10,1), `reference_id?`. Trả `campaign_id`. Lỗi: 
    `ads.campaign.error_daily_budget_range`, `ads_error_not_whitelisted_for_product_gms`, `ads_invalid_roas_target`,
    `ads.shop.in_holiday_mode`, rate limit 4 loại. Quyền: Seller In House / Ads Service / Ads Service App (Hubsell Ads = Ads Service ✓).
  - `edit_gms_product_campaign` POST: `campaign_id?` ("provide if available"), `edit_action` ∈ change_budget (`daily_budget`)
    | change_duration (`start_date`/`end_date`) | pause | resume | start | change_roas_target (`roas_target`, 0 = về Auto),
    `reference_id?` (trùng → fail).
  - `edit_gms_item_product_campaign` POST: `campaign_id?`, `edit_action` ∈ add | remove, `item_id_list` 1–30 id.
    Lỗi thêm: `ads_error_product_gms_campaign_not_found`.
  - `list_gms_user_deleted_item` POST: `offset`, `limit` ≤100 → `campaign_id`, `item_id_list`, `total`, `has_next_page`.

### 13.2 Thiết kế (kế thừa mục 12: GMS không có số theo ngày, không có API đọc cấu hình)
- **Chủ shop bấm, không executor** — rule engine cửa sổ today/3d không áp cho GMS; Trợ lý chỉ tô đỏ SP dưới hòa vốn SP
  để seller bấm Loại.
- **Bảng `ads_gms_campaigns`** (migration `20260925120000_ads_gms_write`, 1 dòng/gian): campaignId, state
  ongoing|paused (theo lệnh cuối Hubsell gửi), dailyBudget, roasTarget (0/null = Auto), createdByHubsellAt (null = bật
  trên Seller Center), lastAction/At/Error, `history` JSON ≤50 dòng {at, action, payload, status, error, referenceId}.
  Lý do bảng riêng: `AdsActionLog` bắt buộc FK `AdsCampaign` mà GMS không nằm trong bảng campaign. UI luôn nói "số
  Hubsell nhớ từ lệnh gửi gần nhất" vì Shopee không có API đọc lại.
- `ads-gms.ts` (thuần, 11 test mới): `normalizeGmsRoasTarget` (cắt 1 số lẻ, ≤0 → 0), `normalizeGmsBudget`,
  `buildGmsCreatePayload` (start_date = hôm nay VN; roas 0 thì KHÔNG gửi trường), `buildGmsEditPlan` (chỉ mở 4 lệnh
  pause/resume/change_budget/change_roas_target — không mở delete/stop/change_duration), `appendGmsHistory`.
  Service: `createShopeeGmsCampaign` (từ chối nếu status đang active; thành công → nhớ + Channel.adsGmsStatus=active +
  opsActivity + requestAdsRefresh), `editShopeeGmsCampaign` (gửi campaign_id nếu nhớ, không thì bỏ trống),
  `editShopeeGmsItems` (lô ≤30, giãn 1,5 s), `listShopeeGmsExcludedItems` (đọc sống ≤3 trang, ghép tên SP).
- `client.ts`: `postShopRaw` dùng chung + `createGmsProductCampaignRaw` / `editGmsProductCampaignRaw` /
  `editGmsItemProductCampaignRaw` (trả nguyên envelope kể cả lỗi, như manual ads) + `listGmsUserDeletedItems`.
- Route (chỉ shopee, gian ACTIVE): `POST gms/create {channelId, dailyBudget, roasTarget?}`, `POST gms/edit {channelId,
  action, dailyBudget?, roasTarget?}`, `POST gms/items/edit {channelId, action add|remove, itemIds[]}`,
  `GET gms/excluded?channelId=`. Dashboard `gms.campaign` = số nhớ.
- UI: tab GMV Max cấp shop tách ra `shopee-gms-panel.tsx` (trang Ads bớt ~220 dòng; `formatRoas`/`roasToneClass`
  export từ đây). Đủ điều kiện → khối "Bật GMV Max cấp shop từ Hubsell": ngân sách/ngày + Cách đấu thầu (Theo mục tiêu
  ROAS / Shopee tự đấu thầu) + ô ROAS điền sẵn hòa vốn shop × 1,1, dòng đỏ CẢNH BÁO (không khóa) khi mục tiêu < hòa vốn,
  MỘT nút Bật. Đang chạy → dòng số nhớ + nút Tạm dừng/Bật lại + Đổi ngân sách + Đổi mục tiêu; bảng SP thêm cột Hành động
  (Loại — đỏ khi SP lỗ / Đưa lại), nút Xem SP đã loại (đọc sống), `<details>` sổ lệnh đã gửi.

### 13.3 Kiểm chứng
- tsc + eslint FE sạch; backend `npm run build` sạch; vitest 737/737 (69 file).
- Soi local (gian demo, status đặt tay eligible → active, token Hubsell Ads GIẢ): khối Bật hiện đúng với hòa vốn shop
  2,61x → gợi ý 2,8x; trạng thái active hiện số nhớ 150.000₫/ngày · 7,5x, 2 cửa sổ, 3 SP (2 đỏ dưới hòa vốn SP, nút Loại
  đỏ). Bấm Tạm dừng với token giả → Shopee trả `error_not_found` → route 409 → dòng "Tạm dừng lỗi: error_not_found"
  (đường lỗi chạy trọn; câu lỗi đã bỏ dấu hai chấm thừa khi sàn không kèm message).
- **CHƯA BẮN SỐNG create trên shop nhà** — tạo GMS là tiêu tiền thật cả gian, để anh Trung bấm trên ANO (eligible, chưa
  chạy GMS) với ngân sách anh chọn; đó cũng là cú call để Shopee Auto Check tick task. Muốn tốn ít nhất: bật với ngân sách
  nhỏ rồi bấm Tạm dừng ngay (pause đã có nút). DarkMan chưa nối Hubsell Ads.

### 13.4 Còn treo
- Xác minh sống edit (pause/resume/change_budget/change_roas_target) + loại SP trên GMS thật sau khi ANO bật.
- Chưa biết GMS đã pause có còn trả `active_campaign` ở eligibility không (ảnh hưởng: sync 6h có thể dọn báo cáo khi
  paused) — soi khi có shop thật; bản ghi `ads_gms_campaigns` KHÔNG bị xóa khi status ≠ active nên số nhớ còn.

## 14. NÚT TẠM DỪNG CHIẾN DỊCH NGAY TRONG HUBSELL (25/09/2026, anh Trung: "bất tiện khi phải mở Seller Center mới dừng được")

- API: `edit_manual_product_ads` edit_action **pause** (Shopee, đã bắn sống 14/09 qua executor) và
  `updateAdsCampaignSwitch` 0 (Lazada) — đi qua `makeActor` sẵn có, không thêm endpoint sàn nào.
- Backend `pauseCampaignByOwner` (ads-auto-execute.ts): chỉ campaign `ongoing`; ghi sổ AdsActionLog action pause,
  mode **manual**; thành công → status paused + opsActivity. **KHÔNG cắm cờ hubsellPausedAt** — theo máy trạng thái
  14/09, người dừng thì máy không bao giờ tự bật lại. Route `POST /campaigns/:id/pause` (cả 2 sàn).
- `resumeCampaignByOwner` nới: bật lại được cả campaign `status = paused` không cờ (người dừng ở Hubsell hoặc Seller
  Center); bật lại = ván mới (cycle+1) như trước.
- UI (modal chiến dịch): nút **Tạm dừng** (viền vàng) khi đang chạy → hộp xác nhận trong modal nêu tên + chi phí, đơn,
  ROAS, hòa vốn của kỳ đang xem + câu "Trợ lý sẽ không tự bật lại chiến dịch do anh/chị dừng" → **Tạm dừng chiến
  dịch** (đỏ) / **Bỏ qua**. Nút **Bật lại ngay** giờ hiện với mọi campaign paused. Lỗi sàn → dòng "Tạm dừng lỗi: …",
  modal giữ nguyên.
- Kiểm chứng local (campaign demo seed tạm, token giả): hộp xác nhận đúng số; bấm xác nhận → POST pause → sàn trả
  `error_param shop_id is invalid` → 409 → dòng lỗi hiện; tsc + eslint sạch, 737 test.
- ✅ **Bắn sống 25/09 chiều: anh Trung tự test nút Tạm dừng trên shop nhà — lệnh lên sàn OK, Seller Center đổi trạng thái.**

## 15. "CHIẾN DỊCH ĐANG CHẠY MÀ HUBSELL KHÔNG KÉO VỀ" = CHIẾN DỊCH NHÓM NHIỀU SẢN PHẨM (19/10/2026)

> Phiên 19/10 chiều tối đã chẩn đoán xong + ghi docs/PROGRESS ở commit `de7008c5` nhưng phiên hết
> quota trước khi push → commit mất. Mục này viết lại từ đầu (19/10 tối), giữ đúng kết luận cũ và
> thêm việc đã code để chốt bằng số thật.

### 15.1 Hiện tượng + Hubsell đang đọc gì
- Seller Center hiện một chiến dịch **đang chạy** (loại "Chiến dịch Nhóm" gom nhiều sản phẩm —
  Shopee mở từ 05/2025: GMV Max chọn tới **30 SP/PC, 10 SP/app** chung một ngân sách + một mục tiêu
  ROAS; Shopee MY gọi là "Ad Group"), nhưng tab Tổng quan Hubsell không có dòng nào cho nó.
- Hubsell kéo chiến dịch Shopee qua đúng 3 endpoint nhóm **product_level** (ads-campaigns.ts):
  `get_product_level_campaign_id_list` (ad_type all) → `get_product_level_campaign_setting_info`
  (info_type 1,2,3) → `get_product_campaign_daily_performance`. Ba endpoint này là "cấp sản phẩm":
  mỗi campaign gắn `item_id_list` của **một** SP (đợt D tạo campaign cũng bằng
  `create_manual_product_ads` 1 SP). Tổng chi **cấp shop** thì đọc riêng bằng
  `get_all_cpc_ads_daily_performance` (bảng AdSpend) — số này gồm MỌI loại ads.
- Nhóm GMS (`get_gms_campaign_performance`, `get_gms_item_performance`, mục 12) chỉ đọc **GMV Max cấp
  shop** (1 GMS/shop, Shopee tự chọn SP). Chiến dịch Nhóm là seller tự chọn ≤30 SP → KHÔNG phải GMS.

### 15.2 Chẩn đoán (đóng 19/10 chiều, giữ nguyên)
- Chiến dịch Nhóm nhiều SP **không được trả trong `get_product_level_campaign_id_list`** → bước 1
  không có id → bước 2/3 không bao giờ hỏi tới → Hubsell không có dòng campaign, không có số theo ngày.
- Tiền tiêu của nó **vẫn nằm trong tổng chi cấp shop** (AdSpend) → trang Trợ lý thấy "Tổng chi ads toàn
  shop" lớn hơn tổng cột Chi phí của bảng chiến dịch. Phần chênh đó = Chiến dịch Nhóm (+ GMS nếu có).
- Cách chốt lại bằng số thật (không cần đọc docs qua Chrome): mở Seller Center lấy `campaign_id` của
  chiến dịch Nhóm trong URL, gọi route probe mới ở 15.3 — nếu `id_list_all.found=false`,
  `setting_info` trả rỗng/lỗi và `gms_campaign_perf_7d` trả lỗi (`campaign_not_found`) thì **không
  nhóm endpoint nào của Shopee Open Platform đọc được loại này**; nếu nhóm nào trả số thì mục 15.4
  đổi hướng theo đó.
- Đã rà lại docs công khai 19/10 tối (Shopee SG/MY/VN ads help + Open Platform developer guide): không
  trang nào nói có endpoint riêng cho chiến dịch nhiều SP; developer guide chỉ nêu hai đường
  "Item GMV Max = `create_manual_product_ads` (nhiều campaign, mỗi campaign SP do dev chọn)" và
  "Shop GMV Max = `create_gms_product_campaign` (1/shop)". open.shopee.com chặn fetch từ máy chủ nên
  trang endpoint cụ thể phải đọc qua Chrome anh nếu cần dẫn nguyên văn.

### 15.3 ĐÃ CODE 19/10 tối (đọc thuần, không ghi sàn, không ghi DB)
- **Route `GET /api/quang-cao/shopee/campaigns/probe?channelId=&campaignId=`** →
  `probeShopeeCampaignById` (ads-gms.ts): hỏi từng nhóm endpoint với đúng id:
  `id_list_all/auto/manual` (quét ≤20 trang, giãn 1,5 s — có trong danh sách không + sàn gắn
  ad_type gì), `setting_info` (info_type 1,2,3), `daily_perf_7d`, `gms_campaign_perf_7d`,
  `gms_item_perf_7d` (campaign_id = id), `db` (AdsCampaign có dòng chưa + `shopSpend7d`,
  `campaignSpend7d`, `gap7d` 7 ngày trọn). Mỗi khối có `error` nguyên văn mã lỗi sàn. Validate
  campaignId chỉ số; gian phải của chủ shop đang đăng nhập.
- **Trang Trợ lý Shopee, ghi chú nguồn số dưới bảng:** thêm câu vàng "Trong đó X₫ chi NGOÀI bảng
  chiến dịch ở trên (Chiến dịch Nhóm nhiều sản phẩm / GMV Max cấp shop — Shopee không trả các loại
  này qua API chiến dịch sản phẩm, Hubsell chỉ thấy tổng chi cấp shop)". X = `adSpendTotal − spend`
  cùng khoảng ngày; chỉ hiện khi ≥ 1 % tổng chi VÀ ≥ 10.000₫ (tránh lệch do hai lượt đồng bộ chưa
  cùng mốc). Không đổi bảng, không thêm khối — người dùng biết ngay tiền "mất" đi đâu.

### 15.4 Phương án để anh chốt (xếp theo công/giá trị)
| | Phương án | Công | Được gì | Mất gì |
|---|---|---|---|---|
| A | **Nói thật + dòng chênh** (15.3, đã code) | 0 thêm | Seller thấy X₫ ngoài bảng, không tưởng Hubsell mất số | Không có ROAS/đơn của chiến dịch Nhóm; Trợ lý không tự dừng/hạ ngân sách nó |
| B | **Soi bằng probe trên gian có chiến dịch Nhóm** (ANO hoặc gian khách) rồi mới quyết | 1 cú gọi route | Chốt bằng số thật thay vì docs; nếu nhóm GMS hoặc id_list có trả thì chỉ cần sửa sync (1–2 giờ) | Cần anh mở Seller Center lấy campaign_id |
| C | **Ticket Shopee Open Platform** "endpoint đọc multi-product GMV Max campaign" | 15' viết, chờ sàn | Đường chính thống; TikTok đã có cấp campaign nhiều SP qua API | Thường vài tuần, có thể "chưa hỗ trợ" |
| D | Khuyên seller tách Chiến dịch Nhóm thành campaign 1 SP (Hubsell tạo được, đợt D) | 0 | Trợ lý đọc + tự hành động được từng SP | Mất học máy chiến dịch đang chạy; seller phải làm tay |

**Đề xuất:** làm **A (xong) → B ngay khi anh lấy được campaign_id → C song song**. D chỉ nêu cho
seller nào hỏi, không ép.

### 15.5 Còn treo
- Chưa chạy probe trên gian thật (phiên cloud không có phiên đăng nhập Hubsell + Chrome). API dùng
  Bearer token nên KHÔNG dán URL thẳng vào trình duyệt được → đã thêm ô **"Seller Center có chiến
  dịch đang chạy mà bảng trên không thấy? Soi theo id"** (thu gọn, dưới ghi chú nguồn số, trang Trợ
  lý Shopee, chỉ hiện khi gian đã nối Hubsell Ads): dán `campaign_id` → bấm Soi → JSON hiện tại chỗ.
  Anh mở Seller Center → Quảng cáo → bấm vào chiến dịch Nhóm → số `campaign_id` nằm trong URL.
- Đọc kết quả: `id_list_all.found` true = sàn CÓ trả (chẩn đoán 15.2 sai, chỉ cần sửa sync —
  xem `entry.ad_type`); `setting_info.campaign_list` có dòng = product_level đọc được cấu hình;
  `gms_campaign_perf_7d.response` có số (không `error`) = nhóm GMS đọc được; tất cả rỗng/lỗi =
  đúng 15.2, chuyển sang ticket 15.6.
- Lazada không có loại này (campaign Sponsored Solutions đã nhiều SP sẵn, đọc được) — không đụng.

### 15.6 Ticket Shopee Open Platform (phương án C) — BẢN CUỐI 19/10 tối, điền số thật từ 15.7, anh dán gửi
Nơi gửi: open.shopee.com → đăng nhập tài khoản chủ app → Console → **Support / Contact Us → Submit Ticket**,
chọn app **Hubsell Ads** (Live Partner 2044679), category Ads API. Phiên cloud không có Chrome/đăng nhập nên em
không gửi được; ticket cũ 2098790879624904785 (10/10) cũng gửi qua Chrome anh. Gửi xong chép số ticket vào đây.

**Title:** Multi-product GMV Max campaign (manual-mpd) is readable by daily_performance but not listed by get_product_level_campaign_id_list

**Body (gửi nguyên văn):**
```
Hello Shopee Open Platform team,

Our Ads Service app "Hubsell Ads" (partner_id 2044679) reads sellers' Product Ads with
v2.ads.get_product_level_campaign_id_list -> get_product_level_campaign_setting_info ->
get_product_campaign_daily_performance, plus shop-level spend from get_all_cpc_ads_daily_performance.

Sellers can now create one GMV Max campaign promoting several items (Seller Center shows it under
/portal/marketing/pas/product/manual-mpd/<campaign_id>). On shop_id 239068349 (VN) such a campaign,
campaign_id 202942166, created 19-10-2026, is ongoing. Observed on 19-10-2026 with the Live app:

  1. get_product_level_campaign_id_list with ad_type=all / manual / auto returns 73 / 73 / 0 campaigns and
     never includes 202942166.
  2. get_product_level_campaign_setting_info with campaign_id_list=202942166 returns
     error_param "has invalid campaignIDs([202942166]), please pass campaign ids of auto & manual product ad
     types only".
  3. get_product_campaign_daily_performance with campaign_id_list=202942166 DOES return data
     (ad_type "manual", campaign_placement "all", ad_name "... [Chien Dich Nhom 19/10/2026 - 2]",
     19-10-2026: impression 178, clicks 10, expense 2551).
  4. get_gms_campaign_performance with this campaign_id returns ads_error_product_gms_campaign_not_found
     (expected, it is not Shop GMV Max).

So the campaign exists for the performance endpoint but there is no endpoint that lists it or reads its
settings (budget, roas_target, status, item_id_list). Our app can only show it when the seller types the id
by hand, and shop-level spend no longer reconciles with the sum of listable campaigns.

Questions:
  a) Which endpoint should an Ads Service app use to LIST multi-product GMV Max campaigns (manual-mpd) and
     to READ their settings and item list? Is there an ad_type value or a new endpoint for this type?
  b) If none exists today, is support planned, and can partner 2044679 be whitelisted for a beta?
  c) Is it intended that a single invalid id in campaign_id_list fails the whole
     get_product_campaign_daily_performance call (error_param "has invalid product ads campaign ids")?

Thank you.
```

### 15.7 KẾT QUẢ SOI THẬT TRÊN ANO (19/10/2026 tối, anh Trung bấm "Soi theo id", campaign 202942166 "Chiến Dịch Nhóm 19/10/2026 - 2", GMV Max Tùy chỉnh ROAS 11,8, 3 SP, tạo 19/10)
| Nhóm endpoint | Kết quả | Nghĩa là |
|---|---|---|
| `get_product_level_campaign_id_list` all / manual / auto | 73 / 73 / 0 campaign, **không có id này** | Danh sách KHÔNG liệt kê chiến dịch Nhóm → sync hiện tại không bao giờ biết id |
| `get_product_level_campaign_setting_info` | `error_param … has invalid campaignIDs([202942166]), please pass campaign ids of auto & manual product ad types only` | Shopee coi chiến dịch Nhóm là **loại ad khác** auto/manual → KHÔNG đọc được cấu hình (ngân sách, ROAS mục tiêu, trạng thái, item list) |
| `get_product_campaign_daily_performance` với đúng id | **TRẢ ĐƯỢC**: `ad_type "manual"`, `campaign_placement "all"`, `ad_name "Túi đeo chéo ANO … TC047 [Chiến Dịch Nhóm 19/10/2026 - 2]"`, 7 ngày trọn toàn 0 (chiến dịch mới tạo hôm nay) | Có id là đọc được số theo ngày → đủ cho bảng Tổng quan + ROAS hòa vốn |
| `get_gms_campaign_performance` / item | `ads_error_product_gms_campaign_not_found` | Không phải GMS, như đã đoán |
| DB | `row null`, chi shop 7d = chi campaign 7d = 1.956.537₫, gap 0 | Chưa tiêu đồng nào nên dòng "chi ngoài bảng" chưa có gì để hiện |

**Kết luận sửa lại 15.2:** không phải "Shopee không trả loại này qua API", mà là **"API đọc được số theo ngày nếu
biết id, nhưng không có cách liệt kê id và không đọc được cấu hình"**. Nút thắt là KHÁM PHÁ id.
Chưa biết: (a) id_list có liệt kê muộn hơn (lag ngày) không → soi lại sáng 20/10; (b) mỗi SP trong nhóm có id con
riêng không — ad_name trả về là tên SP ĐẦU + tên nhóm, gợi ý Shopee ánh xạ nhóm → bản ghi theo SP; probe đã thêm
`daily_perf_today` + `daily_perf_neighbors` (hỏi id ±15 trong một call, sàn chỉ trả id của shop) để trả lời.

**Hướng làm (chờ lượt soi thứ hai rồi chốt):**
- **Lát 1 — nhập id tay:** ô "Thêm chiến dịch Nhóm theo id" → lưu `AdsCampaign` với `adType = "group"`, tên từ
  `ad_name`, không ngân sách/ROAS mục tiêu/trạng thái (sàn không cho đọc), xung 30' + lịch sử kéo số theo ngày
  như campaign thường (chỉ bước 3, bỏ bước 2). Bảng Tổng quan hiện dòng với nhãn "Nhóm", ROAS so hòa vốn SHOP
  (nhiều SP, chưa biết SP nào bán). Trợ lý CHỈ cảnh báo, KHÔNG tự dừng/hạ ngân sách (edit_manual_product_ads
  gần như chắc chắn trả error_param như setting_info — kiểm bằng probe nếu anh muốn, nhưng pause thật thì mất
  học máy). Nút Tạm dừng ẩn với loại này.
- **Lát 2 — khám phá tự động** nếu lượt soi 2 cho thấy id_list liệt kê muộn (chỉ cần chờ) hoặc id con liền kề
  (quét ±N quanh id đã biết mỗi lịch sử 6h).
- **Ticket 15.6 sửa câu hỏi:** không hỏi "endpoint nào đọc", mà hỏi "endpoint nào LIỆT KÊ multi-product campaign id
  và đọc setting của nó, vì daily_performance đã trả được theo id".
- Shopee phía seller: ROAS 11,8x quá cao → 0 lượt xem cả ngày; khuyên hạ về hòa vốn SP × 1,1.

### 15.8 LÁT 1 ĐÃ CODE (19/10/2026 tối, anh Trung: "làm luôn cho xong") — chủ shop nhập id, Hubsell kéo số theo ngày
- **Lượt soi 2 (cùng id 202942166):** `daily_perf_today` 19/10 = 124 lượt xem · 8 click · 1.475₫ (chiến dịch ĐANG
  chạy thật; Seller Center hiện 0 là chậm số). `daily_perf_neighbors` id ±15: sàn từ chối CẢ LÔ `error_param … has
  invalid product ads campaign ids` → (a) không có id con liền kề theo SP, (b) **một id lạ làm hỏng cả lô 100** →
  id nhóm phải đi lô riêng. Seller Center gọi loại này là `manual-mpd` (URL `/pas/product/manual-mpd/<id>`).
- **Backend (`ads-campaigns.ts`):** `ADS_AD_TYPE_GROUP = "group"`; `splitPerfBatches` (id thường gom ≤100, mỗi id
  nhóm một lô); `upsertShopeeCampaignPerf(…, { groupIds })` — lô nhóm bị sàn từ chối id (xóa trên Seller Center) →
  dòng `status = "closed"`, không chặn lô khác, lỗi 429/ngân sách vẫn ném lên; `syncShopeeAdsPerfWindow` (lịch sử)
  và `pulseShopeeAds` bước 3b (xung) tự gom dòng nhóm còn sống (`liveShopeeGroupCampaigns`), không chạm
  setting_info; `addShopeeGroupCampaign` (1 call hôm nay xác nhận id thuộc gian + lấy ad_name → upsert dòng
  `adType group`, status "ongoing" vì sàn không cho đọc, placement từ sàn, không budget/roas/itemIds → 1 call kéo 30
  ngày); `removeShopeeGroupCampaign` (xóa dòng, cascade perf). Routes `POST shopee/campaigns/group {channelId,
  campaignId}` (409 kèm câu sàn), `DELETE shopee/campaigns/group/:id?channelId=`.
- **Trợ lý:** `selectAutoActionCandidates` loại `adType group` (chỉ cảnh báo); `pauseCampaignByOwner` /
  `resumeCampaignByOwner` / `setRoasTargetByOwner` trả lỗi "Shopee chưa cho gửi lệnh qua API" cho dòng nhóm
  (chưa bắn thử edit_manual_product_ads với id nhóm — setting_info đã từ chối cùng kiểu, không đáng tốn một lần
  pause thật làm mất học máy). Hòa vốn: itemIds rỗng → rơi về biên lãi SHOP (đường có sẵn của ads-insights).
- **FE:** nhãn loại "Nhóm nhiều SP"; ô thu gọn dưới ghi chú nguồn số đổi thành "…Chiến dịch Nhóm nhiều sản phẩm mà
  bảng trên không thấy? Thêm theo id" — nút **Thêm vào bảng** (chính) + **Soi** (phụ, JSON); thêm xong nạp lại
  dashboard + dòng syncNote. Modal: hộp xanh giải thích giới hạn, ẩn Tạm dừng / Bật lại, thêm **Bỏ theo dõi**
  (confirm, chỉ xóa trong Hubsell). Dòng "chi ngoài bảng" sửa chữ: "chưa thêm theo id".
- **Kiểm:** tsc BE+FE sạch, eslint FE sạch, test mới `ads-group-campaign.test.ts` (3 ca splitPerfBatches + 1 ca
  Trợ lý bỏ qua nhóm) + ads-auto-execute + ads-shopee-vn-day + ads-gms = 50/50. **Chưa chạy thật** — anh Trung thêm
  202942166 trên ANO sau deploy: dòng phải hiện "Nhóm nhiều SP · Đang chạy" với số hôm nay (124 lượt xem / 1.475₫),
  xung 30' kế tiếp cập nhật.
- ✅ **CHẠY THẬT 19/10 ~19:30 VN:** anh Trung bấm "Thêm vào bảng" 202942166 trên ANO → dòng "Túi đeo chéo ANO da
  symply bóng… · Nhóm nhiều SP · Tất cả vị trí · Đang chạy", chi 3.167₫ hôm nay, 0 đơn, ROAS 0x so hòa vốn shop
  6,22x, lãi ước −3.167₫, nhãn Trợ lý "Thiếu dữ liệu". Sửa ngay sau: cột Ngân sách dòng nhóm hiện "—" (trước hiện
  "Không giới hạn" vì budget = 0, sai nghĩa — sàn không cho đọc).
- **Còn treo:** (a) soi lại sáng 20/10 xem id_list có liệt kê muộn không (nếu có → lát 2 tự khám phá không cần nhập
  tay); (b) ticket 15.6 đổi câu hỏi thành "endpoint LIỆT KÊ + đọc setting multi-product campaign"; (c) trạng thái dòng
  nhóm là số nhớ (ongoing cho tới khi sàn từ chối id) — seller tạm dừng trên Seller Center thì Hubsell vẫn ghi
  "Đang chạy" nhưng số ngày sẽ về 0, chấp nhận ở lát 1.

### 15.9 SHOPEE XÁC NHẬN (19/10/2026 tối, anh Trung hỏi AI hỗ trợ của Shopee Open Platform, chép nguyên ý)
- `get_product_campaign_daily_performance` trả được một số chiến dịch gom nhóm: chỉ tổng cấp chiến dịch (chi, chỉ số),
  KHÔNG có danh sách SP hay cấu hình chính thức.
- `get_product_level_campaign_id_list` chỉ hỗ trợ loại `auto` và `manual`; chiến dịch GMV Max nhiều SP
  (`manual-mpd`) BỊ BỎ KHỎI danh sách; truyền `gms`, `product_gms`, `gmv_max` bị từ chối.
- `get_product_level_campaign_setting_info` chỉ cho loại được hỗ trợ, từ chối id nhóm → không đọc được danh sách
  SP, ngân sách, ROAS mục tiêu, trạng thái vòng đời.
- **"There is currently no official API endpoint that lists multi-product GMV Max campaigns or retrieves their
  complete configuration… Campaign discovery and complete grouped-campaign details are not supported through the
  current Open Platform API. Any future support should be announced through Open Platform announcements."**

**Hệ quả chốt:**
- Lát 1 (15.8: chủ shop nhập id, Hubsell kéo số theo ngày, Trợ lý chỉ cảnh báo) là **cách duy nhất** hiện có →
  giữ nguyên, không có lát 2 "tự nhận" cho tới khi Shopee ra API mới. Bỏ việc "soi id_list sáng 20/10".
- Ticket 15.6 vẫn nên gửi (để Shopee ghi nhận nhu cầu + whitelist beta nếu có), nhưng không còn chặn gì.
- Việc theo dõi: mỗi tháng liếc Open Platform announcements / docs `v2.ads.*` xem có endpoint mới cho
  `manual-mpd`; có thì làm lát 2 (liệt kê tự động + cấu hình + item list → bỏ nhập tay, mở lại nút ghi).
- Hướng dẫn seller (viết vào trang Trợ lý đã có): Chiến dịch Nhóm phải thêm theo id; muốn Trợ lý tự dừng/hạ ngân
  sách thì chạy chiến dịch 1 SP (Hubsell tạo được, đợt D).
- **Bản trả lời thứ hai của AI Shopee (cùng tối):** lặp lại kết luận "không có endpoint liệt kê `manual-mpd`
  kèm id/cấu hình"; nêu "cải tiến kỳ vọng" = thêm GMV Max vào `get_product_level_campaign_id_list` HOẶC endpoint
  liệt kê riêng (id, tên, trạng thái, ngân sách, ROAS mục tiêu, SP) + hiệu suất ngày theo từng campaign — đúng 3 câu
  hỏi ticket 15.6. **Lưu ý sai của bản này:** gợi ý dùng `get_gms_campaign_performance` / `get_gms_item_performance`
  cho GMV Max — ĐÃ SOI THẬT 2 lần với id 202942166: `ads_error_product_gms_campaign_not_found`. Nhóm GMS chỉ dành
  cho GMV Max CẤP SHOP (1 campaign/shop, Shopee tự chọn SP), KHÔNG đọc được chiến dịch Nhóm. Đừng thử lại.

### 15.10 UI CHỐT (19/10 tối, anh Trung xem bảng ANO: "Thêm phần 'Thêm chiến dịch nhiều sản phẩm vào bảng' ấn vào thì hiện popup nhập id, có hướng dẫn cách lấy id")
- Nút **"+ Thêm chiến dịch nhiều sản phẩm vào bảng"** đặt ngay cạnh "N chiến dịch khớp bộ lọc" trên thanh bảng
  (toolbar DataTable, chỉ Shopee + gian đã nối Hubsell Ads). Link cùng tên ở dòng vàng "chi ngoài bảng" cũng mở popup.
- Popup `shopee-group-campaign-dialog.tsx`: câu thật "Shopee chưa cho phần mềm nào tự thấy Chiến dịch Nhóm"; hộp
  **Cách lấy id** 3 bước (Seller Center → bấm tên chiến dịch → chép dãy số sau `manual-mpd/`, ví dụ URL có số đỏ,
  nhắc `from=`/`to=` không phải id); ô nhập (Enter = thêm) + **Thêm vào bảng**; câu lỗi sàn đỏ; ghi chú có gì /
  không có gì sau khi thêm; `<details>` "Soi kỹ thuật" in JSON. Thêm xong đóng popup, nạp lại bảng, dòng syncNote.
- Bỏ ô `<details>` thu gọn dưới ghi chú nguồn số (lát trước) — một lối vào duy nhất qua popup.

### 15.11 "ĐƠN" HUBSELL LÀ ĐƠN HAY SẢN PHẨM? (19/10 đêm, anh Trung so Seller Center 01–18/10: Shopee 210 đơn / 218 SP / 5.520.959₫, Hubsell 217 đơn / 5.520.960₫)
- Cột **Đơn** = trường `broad_order` của Shopee = **số ĐƠN** (đơn của bất kỳ SP nào trong shop, 7 ngày sau click).
  Số **sản phẩm đã bán** là trường `broad_order_amount`, Hubsell KHÔNG lưu/hiện. Khớp 218 chỉ là trùng hợp.
- Chi phí khớp từng đồng (5.520.960 vs 5.520.959 — làm tròn) → cùng khoảng ngày, cùng nguồn. Lệch 217 vs 210 là
  vì **Shopee trừ lại đơn hủy** trong cửa sổ quy đổi 7 ngày sau click, số đơn của một ngày còn giảm nhiều ngày sau;
  tầng lịch sử Hubsell chỉ kéo lại **7 ngày** gần nhất (`WINDOW_DAYS` 7) nên ngày 01–11/10 giữ số từ lần cuối còn trong
  cửa sổ. Chi phí không bao giờ đổi lùi, đơn/GMV thì có → đúng kiểu lệch "đơn cao hơn, tiền bằng nhau".
- **ĐÃ SỬA:** `ADS_CADENCE.WINDOW_DAYS_SHOPEE = 30` dùng riêng cho Shopee ở `ads-tiers.ts` (perf campaign + chi cấp
  shop đều nhận khoảng ≤ 1 tháng trong MỘT call → 30 ngày tốn đúng bằng 7 ngày, không thêm lệnh sàn). Lazada giữ 7
  (report 1 call/ngày). Lượt lịch sử 6h kế tiếp sẽ kéo lại 01–18/10 → 217 phải về 210 (hoặc số mới nhất của Shopee).
- ✅ **Anh: "Làm khớp Shopee luôn cho khách đỡ thắc mắc"** → cột **SP đã bán** (migration `20261019230000_ads_perf_items_sold`:
  `AdsCampaignDailyPerf.broadOrderAmount` + `directOrderAmount`, khóa có thử lại); bước 3 đọc `broad_order_amount` /
  `direct_order_amount` cùng call (0 lệnh thêm); route cộng theo khoảng ngày (`campaigns[].broadOrderAmount`,
  `summary.broadOrderAmount`); FE cột "SP đã bán" ngay sau "Đơn" (chỉ Shopee — `PLATFORM_META.itemsSoldColumn`;
  Lazada không có số này). Bảng Hubsell giờ có đúng cặp Đơn hàng / Sản phẩm đã bán như Seller Center.
  Dòng cũ hơn 30 ngày còn 0 tới khi được kéo lại (tooltip cột ghi rõ); ngay sau deploy, lượt lịch sử 6h đầu tiên
  điền 30 ngày. Mobile chưa hiện cột này (kiểu API thêm trường là tương thích, app cũ không hỏng).

### 15.12 "DỮ LIỆU CÀO LÂU LẮM" — nút Làm mới Shopee kéo luôn 30 ngày (19/10 đêm)
- Anh thấy cột SP đã bán mới chỉ có số hôm nay (69 đơn / 3 SP) vì xung 30' chỉ kéo hôm nay, 30 ngày còn lại chờ
  tầng lịch sử 6h. **Khách mới KHÔNG bị chậm thế**: gian vừa nối Hubsell Ads được `markAdsBackfill` → lượt lịch sử
  đến hạn ngay, kéo 30 ngày đủ mọi cột (kể cả cột mới) trong vài phút đầu. Chậm chỉ xảy ra với gian ĐANG chạy khi
  Hubsell thêm cột mới / mở rộng cửa sổ — dòng cũ phải chờ lượt 6h.
- **ĐÃ SỬA:** `requestAdsRefresh` (nút Làm mới) với gian Shopee đặt cả `nextAdsSyncAt = now` → làn Ads chạy xung +
  lịch sử 30 ngày trong cùng lượt (thêm 1 call perf/100 campaign + 1 call chi cấp shop; van 2 phút giữ nguyên).
  Lazada giữ chỉ xung (lịch sử 1 call/ngày × 7). Câu báo: "Đang kéo số mới từ sàn (hôm nay + 30 ngày gần nhất)…".

### 15.13 DỌN DẸP CUỐI NGÀY (19/10 đêm, anh Trung: "dọn code thừa, đảm bảo cấu trúc tree")
- **Module mới `integrations/shopee/ads-group-campaigns.ts`** gom trọn nghiệp vụ Chiến dịch Nhóm: `liveShopeeGroupCampaigns`,
  `addShopeeGroupCampaign`, `removeShopeeGroupCampaign`, `probeShopeeCampaignById`. Trước đó ba hàm đầu nằm lẫn trong
  `ads-campaigns.ts` (file đồng bộ 3 bước), probe nằm trong `ads-gms.ts` (file GMV Max cấp shop) — sai chỗ.
  Phần dùng chung với campaign thường giữ ở `ads-campaigns.ts`: `ADS_AD_TYPE_GROUP`, `splitPerfBatches`,
  `upsertShopeeCampaignPerf`, `unwrapPerfCampaignList` (nay export). Import một chiều: group → campaigns, group → gms
  (`gmsWindowKeys`); không vòng. `ads-pulse.ts` + `routes/ads.ts` trỏ sang module mới; `ads-gms.ts` bỏ 3 import chỉ
  probe dùng.
- **Bỏ khối `daily_perf_neighbors`** trong probe: giả thuyết "id con liền kề theo SP" đã bị soi thật bác bỏ (sàn từ chối
  cả lô) và Shopee xác nhận không có — để lại chỉ tốn một lệnh luôn lỗi mỗi lần soi. Giữ `daily_perf_today`.
- **FE:** hằng `SHOPEE_AD_TYPE_GROUP` trong `lib/api.ts` thay 4 chuỗi `"group"` rải ở trang + modal (nhãn loại, cột
  Ngân sách, Bỏ theo dõi, `isGroup`), khớp `ADS_AD_TYPE_GROUP` backend.
- Cây module Ads Shopee sau dọn: `client.ts` (gọi sàn) → `ads-campaigns.ts` (3 bước đồng bộ + lô perf) →
  `ads-group-campaigns.ts` (loại Nhóm) / `ads-gms.ts` (GMV Max cấp shop) / `ads-pulse.ts` (xung) → `workers/ads-tiers.ts`
  → `routes/ads.ts`; FE `shopee-ads-page.tsx` (trang) + `shopee-assistant-panel.tsx` (modal) +
  `shopee-group-campaign-dialog.tsx` (popup Nhóm) + `shopee-gms-panel.tsx` (tab GMS).
- Kiểm: tsc BE+FE sạch, eslint FE sạch, test ads (group/gms/vn-day/auto-execute/workers) xanh. Tên file trong 15.3 /
  15.7 / 15.8 ở trên là vị trí LÚC ĐÓ; vị trí hiện hành theo mục này.

## 16. ĐỔI MỤC TIÊU ROAS TRÊN CHIẾN DỊCH TẠM DỪNG → `error_server` + CÂU LỖI TIẾNG VIỆT (08/12/2026, anh Trung gửi ảnh Sổ hành động của một khách: "Sàn từ chối — Lỗi sàn: error_server: Something wrong. Please try later.")

### 16.1 Hiện tượng + số đo prod (SQL chỉ đọc trên Supabase, 08/12 tối)

- Khách bấm **Nâng lên 4,6x** trong hộp chi tiết của một chiến dịch đấu thầu tự động. Sổ ghi `change_roas_target` /
  `manual` / `FAILED`, lỗi `error_server: Something wrong. Please try later.` Chiến dịch đó không chi đồng nào từ 07/11 và
  đang `paused` — tức khách bấm lúc chiến dịch đã tạm dừng.
- Toàn hệ thống từ 30/09: 28 lệnh `change_roas_target` = 24 SUCCESS + 4 FAILED. **Cả 4 lệnh hỏng đều là chiến dịch không
  chạy** (không có chi phí quanh ngày bấm; 2 cái nay đã `deleted`, 1 cái `paused`), cùng mã `error_server`.
- Thí nghiệm tự nhiên trên một gian khác (23/11): bấm lúc chiến dịch tạm dừng → FAILED; chủ shop bấm **Bật lại** trong
  Hubsell (sổ `resume` / `manual` / SUCCESS) rồi bấm lại sau 11 phút → SUCCESS. Cùng chiến dịch, cùng mục tiêu.
- Khớp ghi nhận 24/09 (mục 7 việc 8): `change_budget` trên chiến dịch đã tạm dừng cũng trả `error_server`.
- **Kết luận:** Shopee chỉ nhận lệnh sửa (`change_roas_target`, `change_budget`) khi chiến dịch đang chạy, và báo bằng mã
  chung `error_server` chứ không phải `ads.edit.invalid_action`. Không phải lỗi quyền, không phải lỗi tài khoản khách.
- **Chưa kiểm:** chiến dịch `scheduled` (chưa tới ngày chạy) có nhận lệnh không; đổi mục tiêu trên Seller Center lúc
  chiến dịch tạm dừng có được không. Hai điều này KHÔNG có căn cứ, đừng ghi vào câu chữ cho khách.

### 16.2 Lỗi phía Hubsell

- Nút **Nâng lên X** hiện cho mọi chiến dịch có `roasTargetCheck` khác `ok`, kể cả chiến dịch tạm dừng / đã kết thúc.
- `setRoasTargetByOwner` không xét trạng thái (khác `pauseCampaignByOwner` / `resumeCampaignByOwner` vốn đã xét).
- Sổ hành động + thẻ Trung tâm điều hành hiện nguyên văn mã + câu tiếng Anh của sàn.

### 16.3 Đã sửa (commit `4301b6ce`, push 08/12; máy chủ lên prod 22:04 08/12 theo `/health`; bản web + worker chưa kiểm)

- **Tệp mới `backend/src/integrations/shopee/ads-error-text.ts`** (thuần, không DB, không gọi sàn):
  - `roasTargetWriteBlock(status)` — trả câu lý do khi `paused` / `ended` / `closed` / `deleted`, còn lại `null`.
    `scheduled` và trạng thái lạ KHÔNG chặn (chưa có căn cứ → cứ gửi, sàn từ chối thì có câu tiếng Việt).
  - `adsWriteErrorText(error)` — đổi `"mã: lời sàn"` thành câu tiếng Việt + `(mã sàn: …)`. Mã đã có căn cứ:
    `error_server`, `ads.edit.invalid_action`, `ads.campaign.error_daily_budget_range`, `ads_invalid_roas_target`,
    `ads.shop.in_holiday_mode`, `error_auth`, `error_permission`, `error_param`, mọi mã `rate_limit`. Mã lạ → "Sàn từ
    chối lệnh, lời của sàn: …" (giữ nguyên lời sàn, không đoán nghĩa). Chuỗi không mang mã sàn (câu của Hubsell, "Cổng
    gọi sàn: …", lỗi mạng, lỗi Lazada) → trả nguyên.
- **`setRoasTargetByOwner`**: gọi `roasTargetWriteBlock(row.status)` TRƯỚC khi ghi sổ và gọi sàn → chiến dịch không chạy
  thì trả câu tiếng Việt, không tốn lượt gọi sàn, không để lại dòng "Sàn từ chối" trong sổ.
- **`routes/ads.ts`**: (a) 4 đường chủ shop bấm (`resume`, `pause`, `restore-budget`, `roas-target`) trả lỗi 409 qua
  `adsWriteErrorText`; (b) `action-log` trả thêm `errorText`, trường `error` GIỮ nguyên văn; (c) mỗi chiến dịch trong
  `GET /api/quang-cao/shopee` có thêm `roasTargetWriteBlock` (chỉ Shopee, `null` = gửi được).
- **`services/ops-alerts.ts`**: thẻ "Trợ lý không … được chiến dịch — sàn từ chối" hiện câu tiếng Việt. Thẻ đang MỞ chỉ
  được cập nhật nội dung, không phát chuông lại (đã đọc `applyDetectedAlert`).
- **FE `shopee-assistant-panel.tsx`**: nút **Nâng lên** mờ khi có `roasTargetWriteBlock`, câu lý do hiện ngay trong hộp
  đỏ / vàng (chữ 14 px) và ở tooltip nút; Sổ hành động hiện `errorText ?? error`. `lib/api.ts` thêm hai trường tùy chọn.

### 16.4 Nguyên tắc giữ an toàn — đừng phá khi sửa tiếp

1. **Sổ `AdsActionLog.error` luôn là nguyên văn mã sàn.** `isAdsWriteRateLimited` (phân loại quá nhịp → DEFERRED),
   executor và việc tra khiếu nại đều đọc chuỗi gốc. Câu tiếng Việt chỉ sinh ở mép hiển thị, không bao giờ ghi ngược vào sổ.
2. **Hai chiều lệch phiên bản đều an toàn:** web mới + máy chủ cũ → thiếu `roasTargetWriteBlock` / `errorText` → chạy
   y như trước. Web cũ + máy chủ mới → nút vẫn sáng, bấm thì máy chủ chặn và trả câu tiếng Việt.
3. **Không thêm lượt gọi sàn nào**; chỉ bớt (lệnh chắc chắn hỏng không còn được gửi). Không đụng executor, luật chấm,
   lịch xung, bảng dữ liệu. Không migration.
4. Chặn theo trạng thái ĐANG LƯU, cùng kiểu với nút Tạm dừng / Bật lại. Khách vừa bật lại trên Seller Center thì phải
   bấm Làm mới trước (câu lý do có nói).

### 16.5 Kiểm chứng

- Test mới: `ads-error-text.test.ts` (10 ca thuần) + `ads-roas-target-owner-db.test.ts` (8 ca trên DB dev, tầng gọi sàn
  được mock: 4 trạng thái bị chặn không gọi sàn + không ghi sổ; `ongoing` / `scheduled` đi đường cũ; sàn từ chối thì sổ
  giữ nguyên văn) + 1 ca thêm trong `ops-alerts-shopee-ads.test.ts`.
- Chạy: 26 tệp test quảng cáo, 268 / 269 xanh. Ca đỏ là `ads-rows-ledger-db.test.ts` (so sổ cái TikTok với đơn trên DB
  dev) — đỏ sẵn từ trước, nằm trong mức nền đã ghi 19/11 (dòng sổ cái mồ côi trên DB dev), không import tệp nào em sửa.
- `npm run build` backend sạch; `tsc --noEmit` + eslint frontend sạch.
- Soi màn local (`backend-http` + `frontend-http`, gian `seed-ads-demo` + 3 chiến dịch thử, đã xóa sau khi soi,
  kèm quét dòng sổ cái mồ côi mã đơn `DEMO-ADS-*`): chiến
  dịch tạm dừng → nút mờ + câu lý do; chiến dịch đang chạy → nút bấm được như cũ; Sổ hành động 5 dòng "Sàn từ chối" với
  5 dạng lỗi, bảng không tràn ngang ở 1280 px; nền tối đọc được.
- **Chưa làm:** chạy trên gian thật; soi thẻ Trung tâm điều hành trên màn (chỉ có test thuần).

### 16.6 Còn treo

- `seed-ads-demo.ts` đã cũ so với phép tự kiểm doanh thu (Lát 4, 18/10): cả 7 chiến dịch demo có SP đều bị xóa hòa vốn
  ("Hubsell chỉ thấy 8% doanh thu sàn…") nên hộp mục tiêu không hiện. Lần này em dựng tạm chiến dịch thử riêng; chưa sửa seed.
- Tab GMV Max cấp shop (`shopee-gms-panel.tsx`, lịch sử lưu ở JSON riêng) vẫn hiện lỗi nguyên văn của sàn — chưa đụng.
- Trả lại ngân sách (`restore-budget`) trên chiến dịch tạm dừng cũng sẽ nhận `error_server`; nay khách thấy câu tiếng
  Việt nhưng chưa chặn trước như đổi mục tiêu.
