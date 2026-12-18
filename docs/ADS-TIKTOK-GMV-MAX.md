# Quảng cáo TikTok — GMV Max (TikTok Marketing API)

> Trạng thái 18/09/2026: **LIVE production** phần chỉ đọc + loại/khôi phục video THỦ CÔNG.
> 18/09: LOẠI TỰ ĐỘNG đã code xong (cấu hình theo từng chiến dịch, Diễn tập / Tự loại thật) — mục 6; nhóm A + B5 của mục 7 XONG, chưa bắn live.
> 18/09 chiều: ROI HÒA VỐN đã có — mục 8. Chưa làm: quảng cáo LIVE GMV Max trong bảng campaign.
> Nhật ký theo phiên nằm ở `PROGRESS.md`; file này là bản đồ kỹ thuật để làm tiếp.

## 1. Vì sao là một hệ riêng

GMV Max thuộc **TikTok Marketing API** (`business-api.tiktok.com/open_api/v1.3`), tách hẳn khỏi TikTok Shop
Partner API mà app ISV dùng cho đơn/sản phẩm/quyết toán:

| | TikTok Shop Partner API (`integrations/tiktok/`) | TikTok Marketing API (`integrations/tiktok-ads/`) |
|---|---|---|
| App | app ISV trên Partner Center | app "Hubsell" trên business-api.tiktok.com, App ID `7686282112950747157` |
| Thứ được ủy quyền | gian hàng | **người dùng TikTok for Business** → thấy N tài khoản quảng cáo × M shop |
| Token | access + refresh, có hạn | **dài hạn**, không hết hạn, không refresh; chết khi bị hủy ủy quyền (lỗi 40105) |
| Env | `TIKTOK_APP_KEY/SECRET/SERVICE_ID` | `TIKTOK_ADS_APP_ID` / `TIKTOK_ADS_SECRET` (+ `TIKTOK_ADS_REDIRECT_URI` nếu khác mặc định) |

Scope đã được duyệt: Ad account information · GMV Max › Store management + **Identity and video** (chứa cả
lệnh loại video) · Reporting › GMV Max reports. **Chưa xin nhóm Campaign** (bật/tắt campaign, sửa ROI mục tiêu,
đọc `product_video_specific_type`).

## 2. Nguyên tắc thiết kế (anh Trung chốt 17/09)

1. **Tài khoản quảng cáo là thực thể RỜI shop.** Khác Shopee (ads chạy trên chính tài khoản shop): ở TikTok một
   tài khoản quảng cáo chạy cho nhiều shop, kể cả shop của nhiều seller (người chạy thuê), và shop có thể đổi
   tài khoản quảng cáo bất cứ lúc nào.
2. **Token chỉ là chìa khóa.** `tiktok_ads_auths` lưu token theo chủ shop (không unique theo advertiser).
   Quyền xem số do `tiktok_ads_store_links` quyết định, và link CHỈ tạo cho gian TikTok mà chính chủ shop đã
   nối app chính (`store_id` = `Channel.externalShopId` — đã kiểm khớp trên prod). Shop của seller khác trong
   cùng token: không lưu, không gọi report. Không dò ra gian nào → không giữ token.
3. **Hubsell tự chọn tài khoản quảng cáo.** Mỗi shop chỉ có một tài khoản độc quyền GMV Max
   (`exclusive_authorized_advertiser_info`) — chỉ tài khoản đó có số. Chủ shop không phải chọn gì.
4. **Kiểm lại quyền theo thời gian.** `verifyTiktokAdsLink` chạy trước mỗi lượt lịch sử 6h và NGAY TRƯỚC mọi
   lệnh ghi: shop đổi tài khoản quảng cáo → tự chuyển link nếu token cũng thấy tài khoản mới, không thì
   `NO_ACCESS` kèm lý do nêu tên tài khoản mới.
5. **Không Ads-only.** Quảng cáo chỉ gắn lên gian đã nối app chính.
6. **CÓ ghi `AdSpend` cho TikTok = Σ cost chiến dịch GMV Max theo ngày** (sửa 26/09/2026 sau khi KIỂM SỐ THẬT:
   692 đơn ANO, `gmv_max_ad_fee_amount` = 0 ở mọi đơn — TikTok KHÔNG trừ GMV Max trong đơn, tiền ads trả bằng số dư
   tài khoản quảng cáo; giả định cũ "sàn trừ trong đơn" là SAI với ANO). Báo cáo dòng tiền cộng dòng Ads TikTok như
   Shopee/Lazada (`services/ads-spend.ts`), khớp bảng Quảng cáo cửa hàng của Seller Center theo ngày. Chốt chặn: gian
   nào trong kỳ có `TiktokOrderSettlement.feeGmvMax` ≠ 0 (sàn thu theo đơn — đã nằm trong Phí nền tảng) thì cột Chi phí
   chỉ cộng PHẦN AdSpend VƯỢT khoản đã thu trong đơn: `max(0, Σ AdSpend − |Σ feeGmvMax|)`, chia theo tỷ lệ lên từng ngày
   (sửa 20/10/2026 — trước đó chỉ cần MỘT đơn có phí là bỏ cả gian, mà `feeGmvMax` gộp cả `gmv_max_coupon_fee` nên khách
   69Minh Đương trả ads bằng hóa đơn tài khoản quảng cáo 9,7tr chỉ thấy 3tr ở dòng tiền). Gian trả trọn ads qua đơn: phần
   vượt ≈ 0 → vẫn không trừ hai lần. Lãi/Lỗ thực hiện giữ nguyên số sàn trả (anh Trung chốt). Mapper
   `gmv_max_ad_fee_amount` → `serviceFee` vẫn giữ cho trường hợp sàn có trừ.
   **Nguồn số AdSpend = Σ `AdsCampaignDailyPerf` của gian trong DB, KHÔNG phải Σ dòng báo cáo của lượt sync** (sửa 20/10/2026,
   `tiktokAdSpendByDay` trong `sync.ts`): chiến dịch khách XÓA biến khỏi MỌI tầng báo cáo của sàn — kể cả tổng tài khoản
   (đã kiểm prod bằng `scripts/tiktok-ads-compare-seller-center.ts`) — nhưng tiền vẫn đã tiêu; DB là nơi duy nhất còn giữ.
   Cách cũ để dòng 0₫ của chiến dịch còn sống đè ngày của chiến dịch đã xóa về 0 (69Minh Đương: dòng tiền 3,75tr vs màn quảng
   cáo 9,75tr). Phần cũ hơn cửa sổ 7 ngày sửa bằng `scripts/tiktok-adspend-rebuild-from-perf.ts` (mặc định chỉ xem, `--apply` ghi).
   Tiền của chiến dịch xóa TRƯỚC khi gian nối Hubsell thì không lấy lại được — Seller Center sẽ cao hơn Hubsell.

## 3. Bản đồ code

```
backend/src/integrations/tiktok-ads/
  config.ts       env, URL ủy quyền (chỉ nhận app_id/state/redirect_uri — KHÔNG ép chọn lại tài khoản được)
  client.ts       gọi API: đổi auth_code, advertiser/get, store/list (GmvMaxStore), report/get, creative/update (GHI)
  oauth.ts        state ký (self 30' / invite 7 ngày, mang GIAN ĐÍCH) · connectTiktokAds · linkTiktokAdsStores (dò gian)
  report.ts       3 tầng báo cáo thành dòng sạch + video×ngày + clampGmvMaxRange (thuần, có test)
  backtest.ts     ĐỐI CHIẾU DIỄN TẬP (thuần, có test): video máy định loại, từ D+1 tới nay chạy ra sao
  breakeven.ts    ROI HÒA VỐN (thuần + đọc DB): cộng ngược phí GMV Max, đơn hủy vẫn trong mẫu số — mục 8
  sync.ts         đồng bộ campaign×ngày vào AdsCampaign/AdsCampaignDailyPerf · verifyTiktokAdsLink · ghi lỗi token chết
  action-log.ts   quy ước ghi/đọc sổ thao tác video trong AdsActionLog.reasons (thuần, có test)
  send-command.ts GHI SỔ TRƯỚC, GỌI SÀN SAU: sendVideoCommand + đối chiếu dòng kẹt SENDING (mọi lệnh ghi phải đi qua đây)
  video-meta.ts   ảnh bìa + @kênh + caption qua oEmbed công khai, nhớ đệm RAM 3h
backend/src/routes/tiktok-ads.ts   /api/tiktok-ads/auth-url · DELETE /link · POST công khai /api/auth/tiktok-ads/connect
backend/src/routes/ads-tiktok.ts   /api/ads/tiktok (tổng quan) · /campaigns/:id/videos · /campaigns/:id/videos/action · /video-meta · /refresh
backend/src/workers/order-auto-sync.ts   runTiktokAdsPulse (60', 2 ngày) · runTiktokAdsTier (6h, 7/30 ngày) — không executor
backend/scripts/tiktok-ads-probe.ts      dụng cụ probe chỉ đọc (auth-url | exchange | run)

frontend/src/app/ads/tiktok/            page.tsx (2 tab) · campaign/page.tsx (?id=&from=&to=) · callback/page.tsx
frontend/src/components/ads/
  tiktok-ads-page.tsx        tab Tổng quan chiến dịch (DateRangePicker chuẩn, ?from=&to=) + tab Kết nối (mỗi gian một dòng → nút Kết nối)
  tiktok-campaign-page.tsx   soi video: lọc nhanh, sắp xếp ở tiêu đề cột, hộp cuộn, tick → Loại/Khôi phục, lịch sử
  tiktok-ads-format.ts       formatRoi / formatPct
```

Bốn file `tiktok-assistant*.ts(x)` + `tiktok-campaign-modal.tsx` là bản mô phỏng tháng 7 (rule engine 2 lớp + UI
cấu hình, dữ liệu giả) — **chưa nối vào đâu**, giữ làm tư liệu cho bước cấu hình tự động.

## 4. Những điều API thật dạy (đã probe — đừng thử lại)

- **Báo cáo** `/gmv_max/report/get/`: gồm cả campaign tạo từ Seller Center. Tiền là chuỗi VND nguyên; tỷ lệ
  (`ad_click_rate`, `ad_conversion_rate`) trả SẴN phần trăm dạng số trần ("1.92" = 1,92%).
- **Metric thuộc tính** (tên campaign/SP/video…) chỉ xin được khi có MỘT chiều ID, sai thì lỗi 40002.
  Tầng video buộc 3 chiều ID → **không bao giờ có tên video** qua report.
- **Khoảng ngày**: có chiều `stat_time_day` ≤ 30 ngày; KHÔNG có chiều thời gian (tầng SP/video) nhận tới 366 ngày.
- **Không có số theo giờ ở tầng video**, và chi phí video **trễ tới 11 giờ**. ROI gộp cả đơn tự nhiên.
- **Đủ bộ trạng thái video** (`creative_delivery_status`, probe 18/09 TC054 12–18/09, 1.780 video): DELIVERING 43 ·
  LEARNING 9 · IN_QUEUE 2 · EXCLUDED 140 ← bốn nhóm Hubsell ĐỌC (194 video, 99,5% tiền); KHÔNG đọc: `NOT_DELIVERYING`
  (sàn viết sai chính tả thật, 55 video — TikTok tự ngưng rải) · NOT_ACTIVE 818 · UNAVAILABLE 408 · AUTHORIZATION_NEEDED
  304 (chờ creator cấp quyền) · REJECTED 1 — cả năm nhóm này chỉ tiêu 9.424đ/7 ngày (0,5%), không có gì để loại.
  Video mới được bồi vào chiến dịch đi IN_QUEUE → LEARNING → DELIVERING nên tự vào bảng (trang đọc SỐNG mỗi lần mở,
  không lưu DB); bảng chỉ liệt kê video ĐÃ tiêu tiền trong khoảng ngày, video 0 đồng chỉ nằm trong con số "/ N video".
  Năm nhóm không đọc được ĐẾM ở dòng "Ngoài bảng" dưới bảng: `GET …/videos/outside` + `tallyVideoStatuses` (FE gọi sau khi bảng lên).
- **Tầng video NHẬN thêm chiều `stat_time_day`** (probe 18/09: 4 chiều campaign_id + item_group_id + item_id +
  stat_time_day, TC054 7 ngày = 225 dòng / 1 trang, khoảng ≤ 30 ngày) → `fetchGmvMaxCampaignVideoDays`. Hệ quả để
  dành: `buildAutoPlan` đang gọi 1 call cho MỖI ngày ra trường — gộp được về 1 call video×ngày khi cần tiết kiệm.
- **Tên/ảnh video**: `/gmv_max/video/get/` bắt buộc `identity_list` và chỉ trả video của tài khoản TikTok nhà,
  KHÔNG trả video creator/affiliate (nhóm chiếm đa số, nơi tiền rơi) → dùng **oEmbed công khai**
  `tiktok.com/oembed?url=…/@/video/{id}` (không cần token). Link mở video: `tiktok.com/@{author}/video/{id}`.
  - ⚠️ **16/10/2026 TikTok siết cổng oEmbed**: trả HTTP 503 "overload-protect triggered" (lớp chống quá tải Akamai) cho
    MỌI video, kể cả video chính chủ @tiktok, thử từ trình duyệt ở VN; `/embed/v2/{id}` cũng bị → bảng video mất ảnh +
    @kênh + caption hàng loạt (KHÔNG phải do video mới; Hubsell chỉ hỏi oEmbed khi khách mở trang, theo lô 20 id, không
    lấy nền). Cổng công khai không cam kết dịch vụ, không có cách thay bằng API chính thức (xem trên). Từ 16/10
    `video-meta.ts` gửi header như trình duyệt và ghi MỘT dòng log mỗi lượt `[TikTok Ads] oEmbed: hỏi N, được M, hỏng K
    (503×a, timeout×b)` — đọc log Render để biết Render có bị chặn không / TikTok mở lại chưa. Nếu còn chặn lâu: tính gọi
    oEmbed từ trình duyệt khách + lưu @kênh/caption vào DB (link ảnh CDN hết hạn ~2 ngày nên lưu link không giữ được ảnh).
- **Loại/khôi phục video** `/campaign/gmv_max/creative/update/` (REMOVE | ADD, ≤400 video/lượt): chạy được với
  scope hiện tại, với campaign tạo từ Seller Center và video affiliate. Campaign phải đang bật. Sàn không trả
  kết quả từng video; lệnh thật đầu tiên 17/09 được áp dụng sau **~5–8 phút** (docs ghi 20 phút).
  UI đánh dấu "đang chờ" 30 phút từ sổ hành động.
  - ★ **Chiến dịch TỰ CHỌN VIDEO thì sàn từ chối** (ca thật 27/11/2026 — khách bấm Loại trên app 6 lần, anh Trung thử gian nhà
    thì được): `40002 Cannot operate on product Gmv Max campaign with custom video selection type.` Lệnh chỉ chạy khi
    `product_video_specific_type = AUTO_SELECTION` (mọi chiến dịch gian nhà đều thế nên trước giờ không gặp). Không phải lỗi kết
    nối / quyền, bấm lại không đổi. Hubsell KHÔNG gọi `/campaign/gmv_max/info/` để đọc cờ trước (thêm 1 call / chiến dịch / lượt,
    token cũ còn thiếu quyền Campaign) mà nhận diện bằng chính câu lỗi: `action-log.ts` → `isCustomVideoSelectionError` +
    `CUSTOM_VIDEO_SELECTION_HELP` = "TikTok không cho loại video khi chiến dịch chọn video thủ công" (câu anh Trung chốt 27/11, MỘT câu — đừng nới thành đoạn hướng dẫn). Sổ giữ nguyên văn lỗi (còn request_id); đổi sang lời tiếng Việt LÚC ĐỌC (`serializeVideoActionLog`)
    nên dòng cũ + app mobile bản đang phát hành cũng thấy lời mới. Route `/videos/action` trả 409 kèm lời đó; payload videos có
    `campaign.videoSelectionCustom` + `videoSelectionHelp` (suy từ lệnh thật gần nhất có kết quả — FAILED vì ca này) → web hiện dải
    vàng, KHÔNG khóa nút (khách đổi chế độ trên TikTok rồi bấm lại thành công là dải tự tắt). Chuông lệnh tự động bị từ chối
    (`refusedNotice`) với ca này nói việc cần làm, bỏ câu "sẽ thử lại". Còn hở: luật Tự loại thật trên chiến dịch kiểu này vẫn gửi
    lệnh mỗi ngày và bị từ chối mỗi ngày (chưa có ca thật); app mobile chưa có dải nhắc (chỉ có lời ở hộp lỗi + tab Lịch sử).
    Muốn bỏ video của chiến dịch tự chọn qua API phải sửa danh sách video bằng `/campaign/gmv_max/update/` — thuộc nhóm lệnh sửa
    chiến dịch anh đã chốt KHÔNG làm (23/09).
- **Trang ủy quyền** tự điền tài khoản TikTok for Business đang đăng nhập trên trình duyệt; lần đầu ủy quyền
  advertiser phải nhập mã xác minh gửi về email tài khoản quảng cáo (hiệu lực 48h cho cùng app).
- ★ **Gian không nối được — "Tài khoản TikTok vừa ủy quyền không quản lý quảng cáo của gian này"** (anh Trung 29/10/2026,
  ca gian "QA giày công sở giá rẻ"): token không thấy `store_id` của gian ở `getGmvMaxStores` của bất kỳ TKQC nào. HAI nguyên
  nhân khách hay gặp, phải đủ cả hai mới nối được: (1) đăng nhập nhầm tài khoản TikTok → Switch account ở màn ủy quyền;
  (2) TKQC đúng nhưng **chưa thêm gian ở Ads Manager → Tài khoản → thẻ Cửa hàng → Thêm cửa hàng** (gian chưa nằm trong tài sản
  của TKQC thì API không trả về). Lý do backend (`oauth.ts`) nêu cả hai; trang `/ads/tiktok/callback` vẽ hướng dẫn 2 bước
  (`WrongAccountHint`, bắt theo cụm "không quản lý quảng cáo"); ca "TKQC X đang chạy nhưng token không có quyền" chỉ vẽ bước Switch account.

- ★ **Báo cáo video THỈNH THOẢNG TRẢ THIẾU DÒNG** (probe 18/09/2026 đêm, TC054, 12 lần gọi cùng tham số — 6 lần cửa sổ 30 ngày,
  6 lần 7 ngày: 3 lần thiếu đúng một video `…738631`, các lần khác đủ 54). Không phải phân trang (1 trang), không báo lỗi. Hệ quả
  với việc CHẤM: vô hại — video vắng mặt hôm đó không bị xét. Nhưng mọi kết luận dựa trên sự VẮNG MẶT ("lệnh loại đã ngấm" B7,
  chốt dòng kẹt SENDING A3) phải đọc HAI lần rồi lấy hợp (`hasCommandsToCheck` → đọc xác nhận trong `runTiktokAdsDaily`). "Loại
  ngay" đã tự chịu được: backend so danh sách với cái khách vừa thấy, lệch thì chấm lại.

### Nhóm quyền CAMPAIGN (TikTok duyệt 19/09/2026 — probe cùng ngày bằng token nhà ủy quyền lại, script `tiktok-ads-campaign-probe.ts`)

- **Token cấp trước khi duyệt KHÔNG tự có quyền mới** → `40001 advertiser does not grant you <path>:GET permission`. Ủy quyền lại
  thì được; token cũ vẫn sống song song. Token mới có thêm scope `20` (token cũ chỉ có `10` + 3 ID dài). Các ID scope dài 19 chữ
  số bị `JSON.parse` làm tròn → đừng so ID dài; nhận diện quyền Campaign bằng gọi thử một endpoint đọc.
- **`GET /gmv_max/campaign/get/`** — CHẠY ĐƯỢC với quyền Read campaigns (cây quyền trong cổng không liệt kê nó). Bắt buộc
  `filtering.gmv_max_promotion_types`: `["PRODUCT_GMV_MAX"]` hoặc `["LIVE_GMV_MAX"]`; lọc thêm `store_ids`. Mỗi dòng CHỈ có:
  `campaign_id · campaign_name · operation_status (ENABLE/DISABLE) · secondary_status · create_time · modify_time ·
  objective_type · roi_protection_compensation_status` — KHÔNG có ROI mục tiêu / ngân sách / sản phẩm → phải gọi info từng chiến
  dịch. `secondary_status` đã gặp: `CAMPAIGN_STATUS_ENABLE` · `CAMPAIGN_STATUS_DISABLE` ·
  `CAMPAIGN_STATUS_PRODUCT_USED_BY_PRODUCT_GMV_MAX` (sản phẩm đã nằm trong chiến dịch Product GMV Max khác — chính là ràng buộc
  "một sản phẩm một chiến dịch" lộ ra ở đây). Gian nhà: 20 chiến dịch Product (4 đang bật: TC040 NEW, TC025 NEW, TC079, TC054) +
  2 chiến dịch LIVE (MR.BAGS, LIVE MAX — đều tắt). Khác báo cáo: liệt kê cả chiến dịch KHÔNG có chi tiêu trong kỳ.
- **`GET /campaign/gmv_max/info/`** (`advertiser_id`, `campaign_id`) — TC054 trả: `roas_bid` 15 · `budget` 1.500.000 ·
  `item_group_ids` [SPU] · `product_specific_type` CUSTOMIZED_PRODUCTS · `product_video_specific_type` AUTO_SELECTION ·
  `custom_anchor_video_list` · `identity_list` (identity_id, identity_type BC_AUTH_TT, identity_authorized_bc_id) ·
  `store_id` · `store_authorized_bc_id` · `shopping_ads_type` PRODUCT · `optimization_goal` VALUE · `deep_bid_type` VO_MIN_ROAS ·
  `roi_protection_enabled` · `affiliate_posts_enabled` · `accelerate_testing_for_new_videos` · `schedule_type / start / end` ·
  `promotion_days` · `age_groups` · `location_ids` · `placements` · `billing_event`. → Đây là nguồn CHÍNH XÁC cho "sản phẩm nào
  thuộc chiến dịch nào" (thay cho suy từ báo cáo) và là khuôn tham số cho lệnh tạo.
- **`GET /gmv_max/bid/recommend/`** (`advertiser_id`, `store_id`, `shopping_ads_type=PRODUCT`, `optimization_goal=VALUE`,
  `item_group_ids`) — trả đúng HAI số: `roas_bid` + `budget`. SPU của TC054: sàn gợi ý ROI **7,2** · ngân sách **6.000.000**; chiến
  dịch đang đặt ROI 15 · ngân sách 1.500.000; hòa vốn Hubsell tính = 5,92. Gọi được cả khi SPU đang nằm trong chiến dịch đang chạy.
  ★ **SỐ GỢI Ý KHÔNG THEO SẢN PHẨM** (probe tiếp 19/09, gian nhà): 3 SPU thật khác nhau (TC054, TC040 NEW, TC025 NEW) gọi riêng đều ra
  ĐÚNG 7,2 · 6.000.000; một SPU KHÔNG TỒN TẠI (`1700000000000000000`) cũng ra 7,2 · 6.000.000; 2 SPU một lượt → ROI 4; không gửi
  `item_group_ids` → ROI 5; ngân sách luôn 6.000.000. → con số có vẻ là mặc định theo gian / theo SỐ LƯỢNG sản phẩm, không mang thông
  tin của từng sản phẩm. ĐỪNG dựng cột "Sàn gợi ý" theo từng sản phẩm (cả bảng sẽ cùng một số, khách tưởng là phân tích riêng). Chỉ
  dùng làm số tham khảo phụ trong hộp tạo / chỉnh chiến dịch, ghi rõ "mức sàn gợi ý chung". Hòa vốn của Hubsell mới là số theo sản phẩm.
- ⛔ **`POST /campaign/gmv_max/update/` BỊ SÀN TỪ CHỐI trên gian nhà (probe 19/09/2026, anh Trung tự chạy script
  một script tạm trong `scripts/out/` (đã xóa sau khi thử; lệnh: đọc info → POST update budget +1.000 → đọc lại → trả về) — Claude Code chặn Claude tự bắn lệnh ghi lên tài khoản quảng cáo thật):** TC076 (đang
  tắt), chỉ đổi `budget` 2.000.000 → 2.001.000 → `40002 Shop must belong to a Business Center account.` 3/3 lần, kể cả khi gửi
  kèm `store_id` + `store_authorized_bc_id` của chính chiến dịch. Không có gì đổi trên sàn. request_id:
  `2026091909433524649A5FA30B9C677F29` · `2026091909434990F655C80F26AF6A412B` · `202609190946523DA1E3DE25002581E223`.
  Docs TikTok (đọc 19/09): lệnh sửa CHỈ cần `advertiser_id` + `campaign_id` + trường muốn đổi (cập nhật từng phần; bật / tắt phải đi
  `/campaign/status/update/`) → tham số của mình đúng, vướng ở PHÍA TÀI KHOẢN. Dữ kiện đã có: `/gmv_max/store/list/` báo and.not.or
  `is_owner_bc: false`, `store_role: AD_PROMOTION`, `store_authorized_bc_id` = `7239164658173722625` (BC "TIKTOK_ADS_1"); nhưng
  `/campaign/gmv_max/info/` của TC054 lẫn TC076 lại mang `store_authorized_bc_id` = `7147263165355589633` (một BC KHÁC). Lệnh loại /
  khôi phục video (`creative/update`) thì vẫn chạy với đúng tài khoản này. ★ Cùng ngày anh Trung SỬA TAY ngân sách TC076 trên SELLER CENTER (tư cách chủ shop) thì ĐƯỢC
  (API đọc lại ra 2.001.000) — nhưng Seller Center ≠ tài khoản quảng cáo, nên không chứng minh TKQC sửa được. ★ Phép thử chốt 19/09: Ads Manager của đúng
  TKQC KHÔNG liệt kê chiến dịch TC nào (chỉ trang chào "Create campaign") ⇒ **chiến dịch GMV Max tạo từ SELLER CENTER: API đọc được,
  loại / khôi phục video được, nhưng KHÔNG sửa được từ phía tài khoản quảng cáo.** Đa số seller nhỏ tạo GMV Max ngay trong Seller
  Center → nút sửa / tạo chiến dịch qua API chỉ phục vụ được nhóm khách chạy qua Ads Manager + shop thuộc BC của họ. Chưa biết điều kiện chính xác — đừng đoán; ticket hỏi
  TikTok soạn sẵn ở `docs/TIKTOK-ADS-XIN-QUYEN-CAMPAIGN.md` mục 7. Trước khi có trả lời: KHÔNG code nút sửa / tạo chiến dịch.
  ★★ **TIKTOK TRẢ LỜI 22/09/2026 (ticket #4455484, nguyên văn ở `docs/TIKTOK-ADS-XIN-QUYEN-CAMPAIGN.md` mục 7b): 40002 là do LỆCH
  BUSINESS CENTER — chiến dịch đứng dưới BC 7147263165355589633, còn shop đang ủy quyền cho TKQC dưới BC 7239164658173722625; KHÔNG
  phải scope / token / vì tạo trong Seller Center** → kết luận in đậm phía trên ("tạo từ Seller Center thì không sửa được") SAI NGUYÊN
  NHÂN, giữ lại làm sử. Cách biết trước (lời TikTok): so `store_authorized_bc_id` của `/campaign/gmv_max/info/` với của `/gmv_max/store/list/`,
  lệch = không sửa được qua API. Probe đọc 23/09: 22/22 chiến dịch gian nhà (cả TC076 mới nhất, cả 2 LIVE) đều mang BC 7147… ⇒ chưa có
  chiến dịch nào sửa được; `/bc/get/` 40001 (chưa có scope BC) nên phải tra tay anh Trung có quyền ở BC 7147… không. Việc kế + đề xuất
  sản phẩm (cờ "sửa được qua API" theo chiến dịch; vẫn chưa code nút sửa cho tới khi chứng minh trên gian nhà) ở mục 7b file kia.
- CHƯA probe: `/campaign/gmv_max/create/`, `/campaign/status/update/`.

### Trạng thái chiến dịch & đối soát hai nguồn (07/10/2026 — `campaign-status.ts`)

- Ba trạng thái trong `AdsCampaign.status` của TikTok: `ongoing` (ENABLE) · `paused` (DISABLE / lạ) · `ended` (TikTok không còn liệt kê,
  hoặc `secondary_status` DELETE / TIME_DONE). Bảng và trang xếp **nhóm trước** (đang chạy → tạm dừng → đã dừng), trong nhóm theo chi tiêu.
- Báo cáo chỉ có chiến dịch TIÊU TIỀN trong kỳ, danh sách `/gmv_max/campaign/get/` có MỌI chiến dịch còn tồn tại → mỗi lượt sync đọc cả hai
  (`reconcileTiktokCampaignsWithList` trong `sync.ts`): có ở danh sách = trạng thái theo danh sách; Hubsell biết mà vắng ở CẢ danh sách lẫn
  báo cáo lượt này = `ended`; danh sách có mà Hubsell chưa biết = tạo dòng (không có ROI mục tiêu / ngân sách). Token chưa có quyền
  Campaign (40001) hay sàn lỗi → bỏ qua đối soát, báo cáo vẫn chạy; danh sách rỗng mà báo cáo có chiến dịch → bỏ qua lượt. Khuôn trả về của
  danh sách (`list` + `page_info`) suy từ probe 19/09, chưa chạy với token thật sau khi code — sai khuôn thì chỉ mất phần "Đã dừng".

## 5. Quy ước sổ hành động (AdsActionLog) cho video

`status` = `PLANNED` (diễn tập) | `SENDING` (đã ghi sổ, chưa xác nhận kết quả — A3) | `SUCCESS` | `FAILED` · `action` = `exclude_video` | `restore_video` · `mode` = `live` · `verdict` = `manual` (chủ shop tự bấm; lệnh tự
động sau này dùng verdict khác) · `reasons`: mỗi dòng `#<videoId> · <số liệu lúc thao tác>`; dòng KHÔNG mở đầu
bằng `#<số>` là **căn cứ** của lệnh tự động. Xem `action-log.ts` + test `tiktok-ads.test.ts`.
Cột `error` trên dòng **SUCCESS** là GHI CHÚ chứ không phải lỗi: cách chốt dòng từng kẹt SENDING (A3) hoặc kết quả soi
"lệnh đã ngấm chưa" của lượt chấm hôm sau (B7 — `error` còn null = chưa soi; có chữ "VẪN đang" thì FE tô vàng).

## 6. LOẠI VIDEO TỰ ĐỘNG (code xong 18/09/2026 — anh Trung chốt thiết kế trong phiên)

**Quyết định của anh Trung 18/09:** cấu hình đặt vào **TỪNG CHIẾN DỊCH** (không có bộ chung theo gian — mỗi chiến
dịch seller đòi cài khác nhau), mở bằng **popup** trên trang soi video, phải dễ dùng không rối; video TikTok còn
**Đang học thì không động tới**; đồng hồ luật tính **từ ngày TikTok học xong** video (không đặt số ngày diễn tập
tối thiểu theo con số tự bịa; sau đó anh chốt lại: mặc định phải DIỄN TẬP 1 NGÀY THẬT rồi mới được bật Tự loại thật).

### Bản đồ code
```
backend/src/integrations/tiktok-ads/
  auto-rules.ts   LUẬT THUẦN (có test tiktok-ads-auto-rules.test.ts, 13 ca): assessVideo → planAutoExclusion → summarizeAutoPlan
  auto-run.ts     LƯỢT HẰNG NGÀY: trackCampaignVideos (theo dõi trạng thái) · buildAutoPlan (gom số theo cửa sổ hiệu lực)
                  · runTiktokAdsDaily (ghi sổ / gọi sàn / chuông) · autoRunDue (sau 12h VN, ngày chưa chạy)
backend/src/workers/order-auto-sync.ts   runTiktokAdsTier gọi runTiktokAdsDaily khi autoRunDue (mốc TiktokAdsStoreLink.lastVideoTrackOn)
backend/src/routes/ads-tiktok.ts         GET/PUT /campaigns/:id/auto-rule · POST …/preview (chạy thử, không ghi) · POST …/copy
prisma: TiktokAdsAutoRule (1 dòng / chiến dịch, không có = Tắt) · TiktokAdsVideoWatch (1 dòng / video / chiến dịch)
frontend/src/components/ads/tiktok-auto-rule-dialog.tsx   popup 3 tầng; chip + nút ở trang chiến dịch; cột "Tự động" ở Tổng quan
```

### Luật (auto-rules.ts) — mọi số tính trên CỬA SỔ NGÀY kết thúc HÔM QUA
Thứ tự chấm một video: `learning` (LEARNING/IN_QUEUE → bỏ qua) → `protected` (khách khôi phục tay ≤30 ngày → chỉ gắn
cờ) → `insufficient` (tiêu < minSpend) → vi phạm cứng [tiêu ≥ spendNoOrder mà 0 đơn · ROI < roiTarget×roiHardPct% ·
CPA > maxCpa (tùy chọn)] → công thần (≥ graceMinOrders đơn/30 ngày) thì `grace` tới khi vi phạm liên tục ≥ graceDays
ngày mới `exclude`; còn lại `exclude` → `flag` (có đơn, ROI dưới mục tiêu nhưng trên mức cứng) → `healthy`.
Chốt cấp chiến dịch: `maxExcludePerDay` (tốn tiền nhất trước, phần dư `heldByCap`) và `minOrderingVideosKeep`
(không loại tới video cuối còn ra đơn, `heldByFloor`). **Không có luật đột biến theo giờ** (tầng video không có số giờ).

### Lượt hằng ngày (auto-run.ts)
- Chạy ở lượt lịch sử 6h ĐẦU TIÊN sau **12h trưa VN** (chi phí video trễ 11h) — mỗi gian một lần/ngày.
- **Theo dõi** MỌI chiến dịch đang bật (không cần cấu hình, 2 call/chiến dịch: SP + video 30 ngày): ghi
  `TiktokAdsVideoWatch` — lần đầu thấy, chuỗi trạng thái, `statusLog`, và **`graduatedOn`** = ngày đầu thấy
  DELIVERING sau khi đã thấy LEARNING ("" = ra trường trước khi Hubsell theo dõi → dùng cửa sổ đủ). Nếu DELIVERING
  quay lại LEARNING thì log `học lại` + đặt lại đồng hồ khi ra trường lần nữa. ★ Đang THEO DÕI xem sàn có làm vậy không.
- **Xét luật** chiến dịch có rule ≠ off: 1 call cửa sổ windowDays + 1 call cho mỗi ngày-ra-trường nằm trong cửa sổ
  (video mới ra trường chỉ tính từ ngày đó, `windowDaysUsed` nhỏ hơn). Kết luận từng video ghi lại vào watch
  (`lastVerdict/lastReason/violationSince`).
  · `dry_run`: AdsActionLog mode dry_run status **PLANNED** + chuông "Diễn tập X: sẽ loại N video" (KHÔNG gọi sàn).
  · `live`: verifyTiktokAdsLink + campaign còn ongoing → `creative/update REMOVE` → SUCCESS/FAILED + chuông.
  · referenceId `ttauto-{rowId}-{YYYY-MM-DD}` unique → mỗi chiến dịch một lệnh/ngày. `lastRunSummary` (Json) giữ tóm tắt.
- Khách khôi phục tay (route action ADD) → upsert watch `restoredByUserAt` → máy không loại lại 30 ngày.

### Popup (3 tầng, anh duyệt phác thảo 18/09)
Tầng 1 luôn thấy: Tắt / Diễn tập / Tự loại thật + ROI mục tiêu (mặc định = roasTarget TikTok) + Soi theo N ngày.
Tầng 2 "Nâng cao" thu gọn: 8 ngưỡng còn lại (mặc định trong `AUTO_RULE_DEFAULTS`). Tầng 3 "Chạy thử với cấu hình
này": POST preview → "Nếu áp hôm nay: …" + danh sách video sẽ loại kèm căn cứ. **Tự loại thật** chỉ bật được khi đã
DIỄN TẬP ≥1 ngày (có `lastRunOn` từ lượt chấm hằng ngày; Chạy thử KHÔNG tính — anh Trung chốt 18/09: "khách mất tiền
lại đổ oan cho mình"; backend PUT trả 409 nếu chưa có) và phải xác nhận lại tóm tắt lượt đó. "Sao chép sang chiến dịch
khác" nhân bản cấu hình (live → đích nhận dry_run).

### Đã kiểm local 18/09 bằng số thật (gian giả nối token nhà, đã xóa)
TC054 7 ngày 11–17/09: sẽ loại 2 video (296.640đ, 4 đơn, ROI 2,76 và 4,17 so mức cứng 7,5), 2 ân hạn (công thần
55 đơn/30 ngày), 1 cần xem, 9 đang học bỏ qua, 38 chưa đủ dữ liệu. Lượt diễn tập chạy tay: 4 chiến dịch theo dõi
(75 video), 1 xét luật, sổ PLANNED + chuông đúng. **Chưa bắn `live` thật lần nào** — bật trên prod sau khi anh
xem diễn tập vài hôm.

### LIVE GMV Max trong bảng campaign (20/10/2026 — khách 69Minh Đương nối gian 19/10, Seller Center 26,9tr vs Hubsell 9,7tr)

- Seller Center tab "Chiến dịch GMV Max" gộp CẢ Product lẫn LIVE GMV Max; Hubsell trước đó chỉ kéo `gmv_max_promotion_types:
  ["PRODUCT"]` → gian chạy LIVE nhiều hụt gần nửa (gian nhà ANO không chạy LIVE nên khớp từng đồng). Từ 20/10 `sync.ts` gọi báo
  cáo HAI lần (PRODUCT rồi LIVE — sàn bắt buộc lọc một loại mỗi call) và danh sách HAI lần (`PRODUCT_GMV_MAX` / `LIVE_GMV_MAX`);
  LIVE hỏng (sàn đổi tham số, thiếu quyền) chỉ log và vẫn ghi Product, KHÔNG đối soát nhóm LIVE lượt đó (kẻo gán "ended" oan).
- `AdsCampaign.adType`: `gmv_max` = Product, `gmv_max_live` = LIVE (hằng ở `campaign-status.ts`). LIVE có đủ chi phí / đơn / doanh
  thu theo ngày → vào tổng trang Trợ lý, chuỗi ngày và AdSpend (dòng tiền). LIVE KHÔNG có tầng sản phẩm/video nên: bảng ghi
  "LIVE GMV Max", bấm dòng không mở trang soi video (toast), `advice` = null, không chuông nhận định (`advice-alerts.ts`), không vào
  lượt theo dõi/loại video (`auto-run.ts`), không vào tab Hòa vốn sản phẩm, các route `/campaigns/:id/videos*` trả 400, route
  luật tự động coi như không có (404). Mobile: trường `live?: boolean` thêm vào kiểu, UI mobile chưa dùng.
- Chưa kiểm với token thật sau khi code (phiên cloud không có DB/token): nếu sàn từ chối `["LIVE"]` ở báo cáo thì log
  `[TikTok Ads] Không đọc được báo cáo LIVE GMV Max…` xuất hiện mỗi lượt và số vẫn như trước — xem log Render sau deploy.

### Còn treo
ROI tầng video gộp đơn tự nhiên (luật nghiêng nhân từ); tách luật video nhà / creator.
✅ Nút **Gỡ kết nối** (18/09 khuya, tab Kết nối — mỗi dòng gian đã nối / nối hỏng có nút, hộp xác nhận nói rõ cái gì dừng cái gì
giữ): `unlinkTiktokAds` xóa dòng nối (+ token nếu không còn gian nào dùng) và, vì tài khoản quảng cáo đổi được theo thời gian,
(a) đưa chiến dịch `ongoing` của gian về `paused` — lượt đồng bộ chỉ cập nhật chiến dịch sàn CÒN trả về, để nguyên thì nối tài
khoản khác xong chiến dịch cũ thành dòng ma "Đang chạy"; nối lại đúng tài khoản cũ thì đồng bộ tự bật lại; (b) luật **Tự loại
thật → Diễn tập** + một dòng nhật ký `config_change` — nối lại là máy KHÔNG lặng lẽ loại video thật tiếp. Số liệu, cấu hình,
lượt diễn tập, sổ lệnh giữ nguyên. Hubsell không gọi gì sang TikTok khi gỡ (không thu hồi ủy quyền phía sàn). Migration `20260918120000_tiktok_ads_auto_rules` tự áp khi Render boot.

## 7. Giai đoạn kế — BẬT TỰ LOẠI THẬT: việc còn thiếu (rà 18/09/2026 tối, chờ anh Trung chốt thứ tự)

Bối cảnh: anh Trung đã bật **Diễn tập cho TC054 trên prod** 18/09. Đường `live` trong `auto-run.ts` đã có đủ khung
(kiểm quyền TKQC + campaign còn bật ngay trước lệnh, referenceId một lệnh/ngày, sổ SUCCESS/FAILED + chuông, khách
khôi phục tay thì máy không loại lại 30 ngày) nhưng **chưa bắn lần nào**. Rà code thấy còn thiếu:

**A. Phải có trước khi bật thật**
1. ✅ **XONG 18/09 tối** (`backtest.ts` thuần + 7 test · `GET /campaigns/:id/auto-rule/backtest` · thẻ
   `tiktok-dry-run-backtest.tsx` — nằm ở TAB RIÊNG "Đối chiếu diễn tập" của trang chiến dịch, chỉ có khi đang Diễn
   tập và chỉ gọi TikTok khi mở tab; anh Trung chê bản đầu chèn thẻ lên trên bảng video là rối → trang nay gồm 3 ô số
   + 3 tab Video · Đối chiếu diễn tập · Lịch sử, và kết luận từng video nằm ở CỘT "Tự động" (trỏ chuột/bấm → lý do)). Mỗi video lấy NGÀY ĐẦU máy định
   loại (D, đọc từ sổ PLANNED — ngày nằm ở đuôi referenceId), cộng số từ **D+1** tới hôm nay (bỏ ngày D vì lượt chấm
   chạy sau trưa và không có số theo giờ → tính dè dặt). Kết luận theo đúng mốc khách cài: tiêu thêm < minSpend = Chưa
   đủ dữ liệu · 0 đơn hoặc ROI < mức loại = Máy đúng · ROI ≥ mục tiêu = Hồi phục · giữa = Lưng chừng. Chân thẻ nói rõ:
   loại thật thì TikTok DỒN tiền sang video khác — tiền đổi chỗ, không phải bớt chi. Chưa có lượt nào định loại →
   trả rỗng, KHÔNG gọi sàn; có thì 2 call. Kiểm local số thật (sổ giả định 13/09, đã xóa): 4 video từ 14/09 tiêu
   674.983đ / 18 đơn / ROI nhóm 6,73 < mức loại 7,5 → 1 Máy đúng (550k, ROI 5,99) · 1 Lưng chừng · 2 Chưa đủ dữ liệu.
   Mô tả gốc: **Bảng đối chiếu diễn tập ("máy nói đúng không?")** — hiện diễn tập chỉ để lại dòng PLANNED + chuông; mỗi ngày lặp
   lại đúng các video cũ (vì chưa loại thật) nên anh không có gì để PHÁN máy đúng hay sai. Cần: với mỗi video máy
   từng định loại, lấy số TỪ NGÀY ĐÓ tới hôm qua (1 call report/ngày-định-loại) → "nếu đã loại từ dd/mm: đỡ X đồng,
   mất Y đơn / Z doanh thu". Đây là căn cứ duy nhất để quyết bật thật, và là thứ cho khách xem sau này.
2. ✅ **XONG 18/09 tối** — `auto-rules.ts videoDataProblem` (thuần) + `auto-run.ts campaignTierTotals / autoPlanDataProblem`;
   `applyAutoPlan` kiểm TRƯỚC mọi thứ: tầng video (`bundle.videoTier` = mọi video đang phân phối + thẻ sản phẩm -1) báo 0 đơn /
   0 đồng mà tầng chiến dịch trong DB có số cùng cửa sổ → bỏ lượt (kể cả mode live), chuông, `lastRunSummary.skipped`, KHÔNG
   đụng `lastRunOn`. Không so lệch % (hai tầng vốn không bằng nhau). Route preview trả `dataProblem`. Mô tả gốc: **Chốt chặn số liệu sàn hỏng** — luật "0 đơn" tin tuyệt đối cột đơn của report video. Nếu một hôm sàn trả thiếu
   (đơn = 0 hàng loạt) thì máy loại oan tới `maxExcludePerDay` video. Căn cứ đối chiếu CÓ SẴN, không phải số tự bịa:
   tổng đơn cửa sổ của chiến dịch trong `AdsCampaignDailyPerf` (đồng bộ riêng) — report video tổng 0 đơn mà tầng
   chiến dịch có đơn → bỏ lượt, chuông báo, không loại.
3. ✅ **XONG 18/09 tối** — `send-command.ts`: `sendVideoCommand` (SENDING → gọi sàn → SUCCESS/FAILED trên chính dòng đó; dùng
   cho cả lệnh tự động lẫn nút thủ công) + `reconcileSendingCommands` trong lượt ngày chốt dòng kẹt SENDING ≥ 30' theo trạng
   thái THẬT của video (không đoán). `pendingVideoActions` tính cả SENDING; FE có nhãn "Đang gửi — chưa xác nhận". Mô tả gốc:
   **Ghi sổ TRƯỚC khi gọi sàn** — hiện gọi `creative/update` xong mới `adsActionLog.create`. DB lỗi đúng lúc đó =
   video đã bị loại mà sổ trống ("khách mất tiền đổ oan cho mình" mà không có bằng chứng). Sửa: tạo dòng trước
   (status SENDING) rồi cập nhật SUCCESS/FAILED. (Render restart giữa chừng thì lượt chạy lại tự vá — đã xét.)
4. ✅ **XONG 18/09 tối** — chỉ FE (`tiktok-campaign-page.tsx` `undoRowsOf / runUndo`): nút "Khôi phục cả lệnh" trên từng dòng lệnh
   loại đã gửi, gom video của lệnh còn đang EXCLUDED từ danh sách "Đã loại" sẵn có → gọi đường khôi phục thủ công (đi qua
   `sendVideoCommand`, gắn `restoredByUserAt`). Mô tả gốc: **Khôi phục MỘT CHẠM cả lệnh tự động** ở Lịch sử — hiện phải lọc chip Đã loại rồi tick tay từng video. Máy loại 10
   video/ngày mà khách thấy sai thì phải hoàn tác được ngay (và `restoredByUserAt` tự bảo vệ 30 ngày).
   **→ 24/10/2026 — KHÔI PHỤC TỪNG VIDEO (anh Trung: khách chỉ muốn lấy lại MỘT video, nút cả lệnh "không ổn"):** mỗi dòng mã
   video của lệnh loại thật đã gửi (live, SUCCESS/SENDING) có nút **Khôi phục** riêng khi video đó HIỆN đang bị loại và không chờ
   sàn; nút "Khôi phục cả N video" chỉ còn khi lệnh còn ≥ 2 video bị loại (1 video thì hai nút làm cùng một việc). Dòng video
   không khôi phục được ghi trạng thái: "đang chờ TikTok khôi phục" (pending ADD) / "không còn bị loại" (đang phân phối lại);
   lệnh có video pending ADD → dòng lệnh "TikTok đang khôi phục video của lệnh này". Hộp xác nhận liệt kê mã (≤ 5). Cùng một
   route `POST /campaigns/:id/videos/action` ADD — backend KHÔNG đổi. Kèm: mã video = link mở thẳng TikTok (helper
   `tiktokVideoUrl` ở tiktok-ads-format.ts — không cần tên kênh, TikTok tự chuyển hướng theo mã; đã thử 24/10) + nút sao chép
   riêng; nút Khôi phục đậm viền + bóng mỏng (`RESTORE_BUTTON`) vì bản outline cũ bị khách tưởng là chữ. Soi local bằng mock
   fetch trong trình duyệt (DB dev không có lịch sử TikTok): 1 video → gửi đúng 1 item; cả lệnh → đúng 2; sáng/tối/390px OK.
   ✅ 24/10 trưa — Mobile `TiktokVideosScreen.tsx` làm cùng kiểu (nút từng video + mã = link + chia trang đọc
   /videos/history), vào bản 1.4.1 (build 01/11); chi tiết docs/ADS-TIKTOK-TREN-MOBILE.md khối 24/10.
   **→ 24/10/2026 (tiếp) — CHIA TRANG LỊCH SỬ (anh: "đã chia trang chưa hay dàn hết một trang?"):** trước đó payload /videos
   chỉ mang `take: 10` lệnh mới nhất và web dàn hết — lệnh thứ 11 trở đi MẤT khỏi tab. Nay: route mới
   `GET /campaigns/:id/videos/history?cursor=&limit=` (chỉ đọc DB, KHÔNG gọi TikTok; 20 mục/trang, trần 50; keyset
   (createdAt, id) DESC — không skip/offset vì máy thêm lệnh mỗi ngày làm trang trôi; con trỏ base64url "ms|id";
   trả `{ items, nextCursor, total }`). Helper thuần ở action-log.ts: `serializeVideoActionLog` (dùng chung với
   `actions` của /videos), `encodeHistoryCursor / decodeHistoryCursor / historyCursorWhere / clampHistoryLimit` — 5 test
   trong tiktok-ads.test.ts. Payload /videos GIỮ `actions` 10 lệnh mới nhất (mobile 1.4.0 đang đọc + web dùng để biết có
   tab). Web: `useInfiniteQuery` key `tiktokAdsVideoHistory`, chỉ gọi khi mở tab, nút đáy "Tải thêm N / còn M lệnh cũ
   hơn", tiêu đề "· T lệnh", badge tab = total; lệnh loại/khôi phục xong invalidate cả hai query. Soi local mock 45 lệnh:
   20 → 40 → 45, nút tự ẩn khi hết, con trỏ gửi đúng.
   **→ 24/10/2026 (tiếp 2) — CĂN CỨ TÁCH Ý (anh: "dàn hàng ngang rất khó đọc, tách từng ý xuống dòng, thụt đầu dòng so với chữ
   Căn cứ"):** chỉ FE, `groundParts()` trong tiktok-campaign-page.tsx cắt câu của auto-run.ts tại "): " đầu tiên (ngoặc trong như
   "(214 đơn đã đối soát)" theo sau là ")" nên không cắt nhầm) → phần đầu (ai chấm + cửa sổ + thông số) đứng sau "Căn cứ:", các ý
   nối bằng " · " thành `<ul list-disc pl-9>` mỗi ý một dòng, viết hoa chữ đầu, bỏ chấm cuối; ngày ISO → dd/mm. Câu không theo
   khuôn (lệnh thủ công, config_change) giữ nguyên một dòng. Backend không đổi chuỗi (chuông + lastRunSummary vẫn dùng dạng " · ").
10. ✅ **25/10/2026 — HỘP CẢNH BÁO LẦN ĐẦU VÀO TRANG CHIẾN DỊCH** (anh Trung: khách cần biết trước "đơn giảm trước, lãi tăng sau"
   kẻo thấy đơn tụt là tắt Trợ lý). Chỉ FE: `tiktok-assistant-first-notice.tsx`, gắn trong `tiktok-campaign-page.tsx` cạnh popup
   cấu hình. Hiện MỘT LẦN khi chủ shop (isAdmin) mở trang chi tiết và chiến dịch đã tải (`c != null`); nhân viên không thấy;
   nhường khi popup cấu hình đang mở (`suspended={autoOpen}`). Nội dung: tiêu đề "Quan trọng: số đơn giảm trước, lợi nhuận tăng
   sau"; đoạn dẫn nêu ROI hòa vốn CỦA CHÍNH chiến dịch (chỉ khi `breakeven` tin được: không `problem`, không `negativeMargin`);
   hai ô "Vài tuần đầu" (đơn giảm · lãi tăng) / "Sau khoảng một tháng" (đơn dần trở lại · lãi tăng tiếp); câu chốt "nhìn vào lợi
   nhuận, không nhìn số đơn" + nhắc Diễn tập chỉ ghi sổ. Một nút "Đã hiểu" + ô tích "Không hiện lại thông báo này": tích = lưu
   `localStorage hubsell_tiktok_assistant_notice_dismissed:<userId> = NOTICE_VERSION` (thôi hẳn trên trình duyệt đó, cùng kiểu
   MissingCostPrompt — app chưa có chỗ lưu tùy chọn giao diện ở server); KHÔNG tích mà Đã hiểu / X / Esc → lần sau mở trang
   chiến dịch (chiến dịch nào cũng vậy) hộp lại hiện. (Bản đầu có thêm `sessionStorage` "lượt này thôi hỏi" → anh Trung 25/10 tối
   bấm X rồi sang chiến dịch khác không thấy nữa, tưởng hỏng → ĐÃ BỎ: chỉ ô tích mới tắt.) Đổi nội dung lớn → tăng `NOTICE_VERSION`. ⚠️ Câu "sau khoảng một tháng số
   đơn dần trở lại" là KỲ VỌNG (chữ "dần"), chưa có số prod chứng minh: ca thực tế ANO 25/10 (hubsell-marketing/so-lieu) sau 4
   tuần tổng đơn gian −6%, lãi sau ads +5%; đo lại 22/11 rồi xem có cần sửa câu. Soi local (mock fetch `/campaigns/mock-cmp/*`):
   1024px, tối, 375px (hộp 343×704, không tràn ngang; thêm `max-h-[calc(100dvh-2rem)] overflow-y-auto` cho máy thấp hơn);
   tích + Đã hiểu → key lưu đúng user id, đổi khoảng ngày không hiện lại.
   **→ 25/10 (tiếp) — LÀM LẠI GIAO DIỆN** (anh: "đẹp hơn, chuẩn đời mới hơn"): DialogContent `p-0 gap-0` tự dàn: dải đầu
   gradient amber-50 → card với ô icon 40px + nhãn nhỏ "Đọc trước khi bật Trợ lý" + tiêu đề 18px; thẻ BIỂU ĐỒ MINH HỌA (SVG
   tĩnh `ExpectationChart`, viewBox 320×100, không phải số thật: đường Số đơn slate-400 võng rồi hồi, chấm đỏ ở đáy; đường Lợi
   nhuận emerald-500 + vùng gradient dưới; vạch đứt "~1 tháng"; legend 2 vạch màu); hai thẻ giai đoạn đánh số 1/2 (pill amber /
   emerald) với dòng mũi tên TrendingDown đỏ / TrendingUp xanh; câu chốt; chân hộp `border-t bg-muted/50` chứa ô tích + nút.
   Theo đúng hệ 04/09: chữ thân 400 slate-900, phụ slate-500, không uppercase tracking, màu chỉ emerald-500/red-500 + tint amber,
   mọi màu SVG qua currentColor → dark tự chạy (đã soi). Rộng `sm:max-w-[min(36rem,calc(100%-2rem))]` để laptop 768px cao
   không phải cuộn (đo 1024×768: hộp 576×722, cuộn 0); 375px: hộp 343 rộng, cuộn trong hộp (984 nội dung), không tràn ngang.
   **→ 25/10 (tiếp 2) — TỈ LỆ MÀN HÌNH** (anh: "chú ý tới tỉ lệ màn hình"): từ `md` (≥768px) biểu đồ và hai thẻ giai đoạn xếp
   CẠNH NHAU (`md:grid-cols-[1.1fr_1fr]`, thẻ giai đoạn xếp dọc cột phải, biểu đồ `md:h-full` căn giữa dọc), hộp rộng
   `md:max-w-[min(46rem,…)]` → hộp chỉ còn 600px cao, vừa laptop 1366×768 mà trình duyệt chỉ còn ~650px dọc. Đo bằng JS
   (getBoundingClientRect + scrollHeight + đếm ô tràn): 1366×650 → 736×600 cuộn 0 · 1280×720 → 736×600 · 1536×864 → 736×600 ·
   1920×1080 → 736×600 · 768×1024 (tablet dọc, 2 cột) → 721×600 · 375×667 → 343×635 cuộn trong hộp (984) · 390×844 → 358×812
   cuộn trong hộp (968); không cỡ nào tràn ngang (scrollWidth = viewport). Điện thoại vẫn xếp dọc một cột, chân hộp cuộn tới.

**B. Nên có, không chặn**
5. ✅ **XONG 18/09** — `maybeRunTiktokAdsDaily`: tầng xung 60'/120' cũng kiểm `autoRunDue`, tầng 6h chỉ còn là lưới đỡ → lượt
   chấm rơi trong 12h–14h. Mô tả gốc: **Giờ chạy thất thường** — lượt ngày bám tầng lịch sử 6h nên rơi bất kỳ lúc nào 12h–18h. Cho tầng xung 60' cũng
   kiểm `autoRunDue` → luôn chạy trong ~1h sau 12h trưa; khách biết giờ mà xem chuông.
6. ✅ **XONG 18/09 khuya — ★ ANH TRUNG CHỐT: CHỈ CẢNH BÁO, KHÔNG CHẶN.** Cột mới `TiktokAdsAutoRule.lastRunConfig` (Json,
   migration `20260918230000_…rehearsed_config`, IF NOT EXISTS): mỗi lượt chấm THẬT chốt lại cấu hình nó dùng (lượt bị bỏ A2
   không ghi). `auto-rules.ts unrehearsedFields` (thuần) so cấu hình sắp lưu với cấu hình đó — số đi kèm một luật ĐANG TẮT
   không tính; gõ lại đúng số cũ thì hết khác. Bản đầu em làm CHẶN cứng (409 + khóa thẻ + lượt chấm tự hạ về diễn tập); anh
   chốt ngược: "đổi số thì không cần diễn tập lại, chỉ hiện thông báo trước khi lưu… họ không muốn diễn tập thì trực tiếp ấn
   nút bỏ qua" → **đừng dựng lại rào chặn**. Hiện tại: bật thật (hoặc đang chạy thật mà sửa số) bằng cấu hình khác lượt chấm
   gần nhất → bấm Lưu hiện hộp vàng "Anh/chị đã đổi thông số so với lượt diễn tập gần nhất" liệt kê TỪNG Ô số cũ → số mới, 3
   nút: Để em xem lại · **Bỏ qua, bật thật luôn** · **Diễn tập lại** (lưu bộ số mới ở Diễn tập). Hộp tự cuộn vào khung nhìn
   (khối Nâng cao mở thì nó nằm dưới đáy). Backend: PUT live lệch cấu hình mà thiếu `skipRehearsal: true` → 409 `code:
   "unrehearsed"` (để client cũ / gọi API tay không lọt qua mà chưa thấy cảnh báo); có cờ → lưu, máy chạy theo số mới.
   **NHẬT KÝ ĐỔI THÔNG SỐ** (anh chốt tiếp: em định ghi sổ "khách đã bỏ qua diễn tập" làm bằng chứng, anh thấy cấn — "khách
   đổi thông số thì mình cứ lưu lại lịch sử thời gian đổi thông số thôi"): MỌI lần Lưu có đổi chế độ / đổi số (bất kể chế độ,
   bất kể có bỏ qua hay không) → một dòng AdsActionLog `action = config_change`, `reasons` = từng dòng "Tên ô: X → Y"
   (`describeConfigChanges` thuần, so THÔ với cấu hình đang lưu; lưu y nguyên thì không ghi). Tab Lịch sử hiện "Đổi thông số
   tự động loại" + các dòng đó, chữ trung tính, không nhãn cảnh báo — **đừng viết câu chữ kiểu lập biên bản khách**. Lượt chấm
   KHÔNG tự hạ chế độ nữa. **Tab Đối chiếu diễn tập ăn theo nhật ký này** (anh duyệt 18/09 khuya): chỉ tính các lượt PLANNED
   ghi SAU lần đổi BỘ SỐ gần nhất (`ruleNumbersChanged` — dòng nhật ký chỉ đổi chế độ thì không dịch mốc); route trả thêm
   `configChangedOn` + `plansBeforeChange`, thẻ ghi rõ "chỉ tính từ khi đổi thông số dd/mm; N lượt trước đó chấm bằng bộ số cũ
   nên không tính". Lần đổi số TRƯỚC khi có nhật ký (mọi thay đổi trên prod tới 18/09) thì không có mốc → tính hết như cũ. Rào "phải có ≥1 lượt chấm thật (`lastRunOn`)" của anh GIỮ NGUYÊN. Dòng cũ
   trên prod (TC054) chưa có `lastRunConfig` → bật thật trước lượt chấm kế tiếp sẽ gặp hộp cảnh báo (không so được từng ô).
   Mô tả gốc: **Đổi cấu hình sau diễn tập** — rào `lastRunOn` chỉ biết "đã từng có lượt", không biết lượt đó chạy bằng cấu hình
   nào. Khách diễn tập bằng số nhẹ, sửa số nặng rồi bật thật luôn được. Hướng: lưu dấu cấu hình của lượt gần nhất,
   khác thì popup báo "cấu hình này chưa diễn tập" (chặn hay chỉ cảnh báo — anh chốt).
7. ✅ **XONG 18/09 khuya** — `send-command.ts soakCheckExclude` (thuần, 3 test) + `soakCheckCommands`: lượt chấm hằng ngày,
   sau khi đọc trạng thái video, soi mỗi lệnh LOẠI `SUCCESS` (tự động LẪN thủ công) đúng MỘT lần, tuổi ≥ 30' (chung mốc
   `RECONCILE_AFTER_MS`): video của lệnh còn trong nhóm đang phân phối và KHÔNG có lệnh khôi phục nào trên Hubsell sau đó
   (đọc từ chính sổ lệnh, nên đúng cả với lệnh 17/09 trước khi có `restoredByUserAt`) = không ngấm → ghi chú nêu mã video lên
   dòng sổ (tab Lịch sử tô vàng) + chuông. Ngấm đủ cũng ghi chú "đã ngừng phân phối đủ N video". Lệnh KHÔI PHỤC không soi (video
   vừa khôi phục có thể bị TikTok tự ngừng phân phối — nhóm Hubsell không đọc → dễ báo nhầm). Khôi phục từ Seller Center thì
   Hubsell không biết → câu chữ nói rõ cả hai khả năng. Mô tả gốc: **Kiểm lệnh đã ngấm** — sàn không trả kết quả từng video. Lượt hôm sau: video trong `executedVideoIds` còn trạng
   thái đang phân phối → hiện sẽ tự bị loại lại (tự vá) nhưng IM LẶNG; nên ghi log/chuông để biết sàn từ chối ngầm.
9. ✅ **XONG 18/09 khuya — DIỄN TẬP QUÁ CŨ** (anh Trung: "ra một thông báo là cũ, yêu cầu diễn tập lại để có kết quả chuẩn xác,
   hoặc chọn thẳng bỏ qua — nhiều sản phẩm họ biết mức nào hợp lý rồi… việc của mình là thông báo thôi"). `staleRehearsalDays`
   (thuần, 4 test): chỉ xét khi BẬT thật từ trạng thái không chạy thật (đang Diễn tập / đang chạy thật thì ngày nào cũng có lượt
   chấm). Mốc "cũ" không phải số tự đặt: lượt gần nhất cách hôm nay LÂU HƠN `windowDays` (cửa sổ "Soi theo" của chính khách) →
   cửa sổ số liệu của lượt đó không còn trùng ngày nào với cửa sổ hiện tại. Dùng chung khuôn B6: hộp vàng lúc Lưu (tiêu đề "Lượt
   diễn tập gần nhất đã cách đây N ngày") + 3 nút Để em xem lại · Bỏ qua, bật thật luôn · Diễn tập lại; backend thiếu
   `skipRehearsal` → 409 `code: "stale_rehearsal"` kèm `staleDays`. Vừa cũ vừa đổi số thì một hộp nói cả hai.
8. ✅ **XONG 18/09 khuya** — `auto-rules.ts runDigestOf / compareRunDigest / runChangeLabel` (thuần, 6 test): so lượt hôm nay
   với `lastRunSummary` lượt trước (nay có `excludeIds`; dòng cũ đọc từ `videos`). Danh sách y hệt → KHÔNG chuông, sổ PLANNED +
   tóm tắt vẫn ghi đủ (`unchanged: true`); đổi → tiêu đề thêm "(thêm 2, bớt 1 so với lượt trước)". Lượt không loại gì chỉ
   chuông khi số ân hạn / cần xem đổi. Lượt trước bị bỏ (A2) / bị sàn từ chối / đổi chế độ → luôn chuông. Lệnh loại THẬT luôn
   chuông. Mô tả gốc: Chuông diễn tập lặp y nguyên mỗi ngày (cùng video) → chỉ chuông khi danh sách ĐỔI so với hôm trước.

**→ Nhóm A + B (5–8) XONG. Kiểm local 18/09 khuya KHÔNG gọi TikTok** (gian giả không kết nối, gọi thẳng `applyAutoPlan` /
`soakCheckCommands`): 3 ngày diễn tập liên tiếp chuông 1 · 0 · 1 (thêm 1 video); dòng live cấu hình chưa diễn tập → chỉ ghi
PLANNED, 0 lệnh live (bản chặn — đã bỏ theo anh chốt); lệnh loại 3 video (1 đã khôi phục trên Hubsell, 1 còn chạy) → báo
đúng 1 video, lần soi sau không báo lại. Bản CẢNH BÁO soi bằng số thật TC054 (chỉ đọc): chọn Tự loại thật + đổi ROI 15 → 20 →
Lưu → hộp vàng nêu "ROI mục tiêu: lượt chấm dùng 15 → nay 20"; bấm Diễn tập lại → lưu ROI 20 ở Diễn tập. Nút Bỏ qua chỉ thử
trên chiến dịch giả KHÔNG nối TikTok, gọi route PUT thật 4 kiểu: lưu y nguyên → không ghi; đổi 2 số ở Diễn tập → 1 dòng "ROI mục
tiêu: 15 → 20 / Số video loại tối đa mỗi ngày: 10 → 30"; bật thật thiếu cờ → 409, không lưu, không ghi; bật thật + bỏ qua → 1 dòng
"Chế độ: Diễn tập → Tự loại thật / Mức loại: 50% → 80%". Dữ liệu thử đã xóa.

**D. LOẠI NGAY khi vừa bật Tự loại thật (18/09/2026 đêm).** Anh Trung bật thật TC054 buổi tối, thấy video "Sẽ loại" vẫn chạy →
hỏi "đặt thời gian vậy có quá dài không?". Nhịp MỘT LƯỢT / NGÀY sau 12h giữ nguyên (chi phí video trễ tới 11h, tầng video không có
số theo giờ → chấm lại trong ngày ra đúng kết quả cũ), nhưng lúc VỪA BẬT thì chờ tới trưa hôm sau là thừa: số để chấm đã có. Anh
chốt: "trước đó đã diễn tập một khoảng thời gian rồi nên thực thi ngay ở lượt đầu khi chuyển sang chế độ loại thật là hợp lý".
- Lưu xong với chế độ vừa CHUYỂN sang live → popup không đóng mà sang **bước Loại ngay**: chấm lại tại chỗ bằng cấu hình đã lưu
  (route preview — không ghi gì) → hiện ĐÚNG danh sách sẽ loại kèm căn cứ → nút đỏ "Loại ngay N video" / "Để lượt chấm kế tiếp".
  Không có video tới mức loại / số liệu sàn hỏng (A2) / trước 12h trưa → chỉ thông báo, không có nút loại.
- `POST /campaigns/:id/auto-rule/run-now` `{ expectedVideoIds }`: backend CHẤM LẠI và chỉ gửi khi danh sách mới TRÙNG KHÍT danh
  sách khách vừa thấy (lệch → 409 `plan_changed`, popup chấm lại cho khách xem danh sách mới). Lệnh đi qua đúng `applyAutoPlan`
  của lượt hằng ngày → giữ mọi chốt (A2, kiểm quyền + chiến dịch còn bật, ghi sổ trước A3, trần video/ngày, giữ N video ra đơn).
  Chỉ chạy khi rule đang live, sau 12h VN, và hôm nay chưa có lệnh loại thật nào.
- ★ 19/09 (anh Trung xem prod, lệnh 22:01 18/09 hiện nhãn "Trợ lý tự động loại"): lệnh Loại ngay do CHỦ SHOP xem danh sách rồi
  tự bấm → sổ ghi `verdict = manual` (nhãn "Loại thủ công"), dòng căn cứ mở đầu "Chủ shop bấm Loại ngay theo danh sách Trợ lý
  chấm (…)", không chuông "Trợ lý đã loại". `applyAutoPlan(…, confirmedByOwner = true)`. Mã `…-live` giữ nguyên.
- `autoCommandReferenceId` (thuần, test): diễn tập `ttauto-{id}-{ngày}`, loại thật `…-live` → lệnh thật không bị dòng DIỄN TẬP
  cùng ngày chặn, nhưng vẫn tối đa MỘT lệnh loại thật / chiến dịch / ngày (Loại ngay xong thì lượt 12h hôm đó tự bỏ qua).
- Trang chiến dịch: đang live mà chưa có lượt live nào → dòng vàng có nút "xem danh sách và loại ngay" mở thẳng bước này
  (cho chiến dịch đã lỡ bật thật trước khi có tính năng — TC054).
- ⚠️ Đường GỬI thật của run-now chưa bắn lần nào ở local (token nhà là thật): đã kiểm phần chấm + hiển thị bằng số thật, và kiểm
  backend từ chối khi danh sách lệch. Lần bắn thật đầu tiên = anh Trung bấm trên prod hoặc lượt chấm trưa 19/09.

**C. Đã rà, không phải lỗi:** lệnh trùng trong ngày (referenceId chặn) · video đã loại không bị xét lại (report chỉ lấy
trạng thái đang phân phối) · chuyển Diễn tập → Thật cùng ngày không bắn ngay (lượt kế là trưa hôm sau) · trần 400
video/lệnh của sàn không chạm tới (`maxExcludePerDay` ≤ 100).

## 8. ROI HÒA VỐN (code xong 18/09/2026 chiều)

`breakeven.ts` (thuần `tiktokBreakevenBase` + `toTiktokBreakeven`, 8 test · `computeTiktokAdsBreakeven` đọc DB).
Hòa vốn = 1 ÷ biên lãi TRƯỚC quảng cáo, qua `computePnlRow` (không tự tính phí).

- ★ **CHỈ ĐƠN ĐÃ CÓ KẾT CỤC CUỐI** (anh Trung chốt 18/09 — TikTok đối soát rất lâu, đơn chưa chốt đưa vào là biên lãi
  ảo): (a) đơn ĐÃ ĐỐI SOÁT THẬT = `Order.isSettled` + bản kê `estimated = false` (giao thành công lẫn hoàn xong);
  (b) đơn HỦY **cùng lứa** = tạo không muộn hơn đơn đã đối soát mới nhất (`settledCohortCutoff`) — hủy chốt trong vài
  giờ, đối soát mất hàng tuần, không cắt lứa thì mấy tuần gần nhất chỉ toàn đơn hủy. Đơn đang giao / đã giao chờ đối
  soát / mới có số ước tính / đang hoàn → để ngoài, đếm `pendingOrders`. Cửa sổ **60 ngày** theo ngày tạo đơn
  (`TIKTOK_MARGIN_WINDOW_DAYS`, mặc định chọn cho đủ mẫu — KHÔNG phải số của sàn), `fetchPnlOrdersAll` phanh 8.000 đơn.

- **Cộng ngược phí GMV Max** KHI sàn trừ quảng cáo trong quyết toán đơn (`TiktokOrderSettlement.feeGmvMax`, có dấu,
  âm = bị trừ; mapper dồn vào `order.serviceFee`) → `lãi trước ads = profit − feeGmvMax`. Gian trả quảng cáo bằng số dư
  tài khoản quảng cáo (and.not.or: kiểm 26/09, feeGmvMax = 0 ở 692/692 đơn) thì khoản này = 0, lợi nhuận đơn vốn đã là
  lãi trước quảng cáo — phép cộng ngược không đổi gì. Đính chính 18/10 (trước đó chú thích viết như thể sàn luôn trừ).
- ~~★ **18/10/2026 — ĐỐI CHIẾU LỆCH QUÁ 25% → HÒA VỐN "CHƯA TIN ĐƯỢC"** (Lát 0)~~ → **⛔ GỠ 28/10/2026** (MO-HINH-CAY mục 12):
  phép so doanh thu Hubsell ↔ TikTok gạt oan 63 chiến dịch đang chạy / 31 gian (khách xoay sản phẩm giữa chiến dịch + LIVE
  thì TikTok chỉ ghi phần đơn của những ngày sản phẩm thuộc chiến dịch). Nay lỗi cây đo trực tiếp: dòng đơn **chưa có id
  lá** (chỉ khớp mã thô — ca TC025 18/10) → `unlinkedRevenue`, không vào biên lãi, kéo `costCoveragePct` xuống qua cùng rào
  90 %. `breakevenCheckProblem` / `check` / `problem` / `placedRevenue` phía TikTok không còn.
- **Mẫu số theo định nghĩa của TikTok**: gross_revenue đếm đơn ĐẶT, không rút đơn hủy/hoàn → đơn HỦY góp doanh thu,
  0 đồng lãi (không lấy "lỗ ảo" bằng giá vốn của dòng P&L). ★ GIẢ ĐỊNH: and.not.or 18/10 lệch +4,0 / +4,7 / +8,8 % (nếu
  TikTok rút đơn hủy với ~15–20 % tỷ lệ hủy thì lệch phải lớn hơn nhiều) → đứng được. 05/11: gian thứ hai Tạp Hoá Dép 668 (hủy 24 %) TikTok 29,83 tr = 94,7 % mọi đơn đặt, 126,9 % nếu bỏ hủy; **anh Trung chốt GIỮ đơn hủy trong mẫu số** (TAI-CHINH-GIA-VON-0 mục 14). Dòng "Đối chiếu doanh thu" trên UI
  đã bỏ 28/10; muốn kiểm lại thì dùng SQL (MO-HINH-CAY mục 12.1). ⚠️ 28/10: hai gian thời trang giảm giá sâu (Bella Look,
  TORANO) Hubsell/TikTok đều đặn 0,65–0,80 → nghi gross_revenue tính TRƯỚC giảm giá shop — chưa chứng minh.
- **Giá vốn**: đơn đã có kết cục cuối mà thiếu giá vốn ở bất kỳ dòng hàng nào → loại khỏi cả tử lẫn mẫu, báo
  `costCoveragePct`.
- **Chiến dịch → SKU**: `AdsCampaign.itemIds` = SPU của chiến dịch (`saveCampaignProductIds`, gọi trong lượt ngày và
  route soi video — không tốn call) ↔ `ChannelProduct.externalId = "productId-skuId"` → `channelSku` ↔ `OrderItem`.
  Chiến dịch < `MIN_ORDERS_FOR_MARGIN` (5) đơn giao thành → mượn biên lãi toàn gian (`source: "shop"`).
- **Nơi hiện**: cột Hòa vốn (Tổng quan) · đầu trang chiến dịch · popup cấu hình NHẮC khi ROI mục tiêu / mức loại dưới
  hòa vốn, KHÔNG tự sửa ngưỡng của khách.
- ★ **CỘT "LÃI/LỖ ƯỚC TÍNH"** (12/10/2026, khách xin giống Shopee, anh Trung "làm luôn"): `tiktokEstProfit` (lib thuần,
  3 test) = **doanh thu GMV Max kỳ xem × biên lãi trước quảng cáo (1 ÷ Hòa vốn) − chi phí kỳ xem**. Cùng rổ số với ROI
  thực nên đổi dấu đúng tại hòa vốn (có test khớp dấu). Không trừ ads hai lần vì biên lãi đã cộng ngược phí GMV Max.
  Dashboard trả `estProfit` từng chiến dịch + `summary.estProfit` (chỉ cộng chiến dịch có biên lãi, cả gian chưa có →
  null → thẻ "—"); route chiến dịch cũng trả `estProfit` (FE chi tiết chưa hiện). UI: cột sau ROI thực, thẻ số thứ 5
  (lưới 2/3/5 cột như Shopee), mượn biên lãi gian (`source = shop`) → tô nhạt + title. Giới hạn ghi trong tooltip: biên lãi
  lứa đã đối soát áp vào doanh thu chưa đối soát; doanh thu GMV Max gồm cả đơn tự nhiên → đây là lãi của SẢN PHẨM sau
  quảng cáo, không phải phần "quảng cáo đẻ thêm". Giả định mẫu số đã kiểm 18/10 (TC054 +4,0 %); dòng "Đối chiếu doanh
  thu" trên UI đã bỏ 28/10. Phương án "lãi thật từ sổ cái" bị
  gác: đơn kỳ xem chưa đối soát, ra lỗ ảo; hợp cho cột "Lãi thực hiện" khi khoảng xem đã lùi đủ xa. Từng video: để sau.
- ★ **MỨC LOẠI THEO HÒA VỐN** (anh Trung duyệt 18/09): `AutoRuleConfig.hardBasis` `pct` (mặc định) | `breakeven`.
  `auto-rules.ts` `resolveHardLevel(cfg, breakeven)` → `{hardRoi, basis, fallbackReason, label}`; `planAutoExclusion`
  nhận thêm `breakeven`, trả `plan.hard`. Hòa vốn chỉ được dùng khi `breakevenUnusableReason` rỗng: biên lãi RIÊNG của
  chiến dịch (`source = campaign`), độ phủ giá vốn ≥ `BREAKEVEN_MIN_COVERAGE_PCT` (90 — mặc định chọn, không phải số
  của sàn), không `negativeMargin` (sản phẩm lỗ sẵn thì loại hết video cũng không cứu — rơi về % và báo). Không đủ tin
  → lượt chấm TỰ RƠI về % mục tiêu, tóm tắt/chuông ghi lý do. Vùng hòa vốn → mục tiêu: chỉ gắn cờ. Mức loại thực
  dùng được chốt vào sổ (`lastRunSummary.hardRoi/hardBasis/hardFallback` + dòng căn cứ của AdsActionLog) vì hòa vốn đổi
  theo ngày. Backtest chấm theo cùng mức loại (`marks.hardBasis`). Lượt ngày chỉ tính hòa vốn khi có chiến dịch chọn
  breakeven, một lần mỗi gian.

## 9. TAB "HÒA VỐN SẢN PHẨM" (code xong 18/09/2026 khuya)

**Anh Trung chốt:** trước mắt chỉ cần MỘT TAB tính ROI hòa vốn của từng sản phẩm, "hoàn toàn dựa vào Lãi/Lỗ thực hiện, chỉ cần
tuân thủ quy tắc lấy đơn giao thành công và hoàn thành công, không lấy đơn chưa đối soát". Phần gợi ý tạo quảng cáo kiểu
Shopee (dải ROI + ngân sách sàn gợi ý, tạo chiến dịch một nút) cần nhóm quyền **Campaign** của TikTok (`/gmv_max/bid/recommend/`,
`/campaign/gmv_max/create/`) — anh chốt "phần nào phải xin thì làm xong rồi xin" → CHƯA làm, chưa xin.

- **Backend** (`breakeven.ts`): `loadBreakevenInputs` (nạp một lần đơn 60 ngày qua `computePnlRow` + chiến dịch + sản phẩm sàn,
  dùng chung với hòa vốn chiến dịch) · `tiktokBreakevenBaseByGroup` (thuần — MỘT lượt quét đơn cho mọi sản phẩm; có test giữ kết
  quả từng nhóm = `tiktokBreakevenBase` trên tập SKU của nhóm → số ở tab mới KHÔNG BAO GIỜ lệch số hòa vốn chiến dịch) ·
  `productBreakevenVerdict` (thuần) · `computeTiktokProductBreakevens`. Sản phẩm = phần trước dấu "-" của
  `ChannelProduct.externalId` (= item_group_id của GMV Max — đúng đơn vị TikTok thêm hàng vào chiến dịch). Đúng mọi luật mục 8:
  chỉ đơn đã đối soát thật + đơn hủy cùng lứa, cộng ngược feeGmvMax, đơn nhiều sản phẩm chia theo tỷ trọng giá trị hàng.
- **Route** `GET /api/ads/tiktok/product-breakeven?channelId=` — CHỈ ĐỌC DB, không gọi TikTok → gian CHƯA nối quảng cáo vẫn xem
  được (tab liệt kê mọi gian TikTok, không chỉ gian đã nối).
- **Nhận định từng dòng** (cột riêng, trỏ chuột / bấm hiện lý do), xét theo thứ tự: `no_cost` (đơn đã đối soát chưa có giá vốn /
  độ phủ < `BREAKEVEN_MIN_COVERAGE_PCT` 90 — đứng TRƯỚC mọi kết luận khác vì con số chưa tin được) → `no_settled` (chưa có đơn
  đối soát, nêu số đơn đang chờ) → `loss` (lỗ trước cả quảng cáo) → `low_sample` (< `MIN_ORDERS_FOR_MARGIN` 5 đơn — vẫn hiện số
  riêng của sản phẩm nhưng tô xám, ghi "tham khảo") → `target_below` (chiến dịch ĐANG CHẠY chứa sản phẩm đặt ROI mục tiêu dưới
  hòa vốn — đọc `AdsCampaign.itemIds` + `roasTarget` trong DB) → `ok` ("đặt ROI mục tiêu từ X trở lên thì không ăn vào vốn").
- **FE** `tiktok-product-breakeven-tab.tsx`, tab thứ 2 của `/ads/tiktok` (Tổng quan · Hòa vốn sản phẩm · Kết nối): 3 ô số (hòa vốn
  toàn gian · số sản phẩm đã có mốc · số thiếu giá vốn + link Nhập giá vốn), chip lọc, ô tìm, bảng hộp cuộn như Lãi/Lỗ + 20/50/100
  dòng, sắp xếp ở tiêu đề cột, cột tiền trước cột %, mã sản phẩm + nút copy. Doanh thu thiếu giá vốn hiện riêng dòng vàng
  "+… thiếu giá vốn" và vẫn tính vào thứ tự "bán nhiều đứng trước" (sản phẩm bán chạy chưa nhập giá vốn không chìm xuống đáy).
  Cột Nhận định đặt ngay sau ROI hòa vốn để màn 1440 thấy kết luận mà không cuộn ngang.
- ✅ **Bổ sung 18/09 khuya (anh Trung: "phần 3 làm được gì thì làm"):**
  · **ROI quảng cáo 30 ngày của TỪNG sản phẩm** — endpoint riêng `GET /product-breakeven/ads` (1 call `fetchGmvMaxCampaignProducts`
    cho mỗi chiến dịch ĐANG CHẠY, tối đa 20, cộng theo item_group_id; tiện lượt lưu luôn `itemIds`). FE gọi SAU khi bảng hòa vốn
    đã lên; lỗi / gian chưa nối thì bảng vẫn dùng được (cột ẩn, chân bảng nói lý do). Doanh thu GMV Max gồm cả đơn tự nhiên → ROI
    riêng của quảng cáo chỉ có thể THẤP hơn — ghi ở tiêu đề cột và trong ô lý do.
  · Nhận định thứ 7 **"Quảng cáo đang lỗ"** (chỉ ở FE, `rowVerdict`): 30 ngày có tiêu tiền và ROI thật < hòa vốn ĐÃ TIN ĐƯỢC (dòng
    đang `ok` / `target_below`); đứng trên "Mục tiêu dưới hòa vốn"; vào chip "Cần xem ngay".
  · **Bán 7 / 30 ngày** (`salesPaceByGroup` thuần + test: mọi đơn đặt trừ hủy — là nhịp bán, không cần chờ đối soát) kèm ▲ đang lên
    / ổn định / ▼ đang chậm lại; **Tồn trên sàn** (cộng `ChannelProduct.channelStock` các phân loại) + "đủ bán ~N ngày", dưới 14
    ngày tô vàng. Ngưỡng 1,2 / 0,8 và 14 ngày lấy ĐÚNG của bộ chấm gợi ý Shopee (`ads-recommend.ts` momentum / `minCoverDays`) —
    cùng khái niệm thì cùng ngưỡng, không đặt số mới. Bỏ cột "% có giá vốn" (đã có trong ô căn cứ + dòng vàng thiếu giá vốn).
- ✅ **19/09/2026 — GỢI Ý ROI MỤC TIÊU + đường tới Seller Center** (chiến dịch tạo từ Seller Center không sửa được qua API — mục 4; ticket
  #4455484): `profitPer100AtRoi` (thuần) = biên lãi trước quảng cáo − 1/ROI trên mỗi 100đ doanh thu. Sản phẩm đang trong chiến dịch CHẠY
  với mục tiêu trên hòa vốn → ô lý do nói đạt đúng mục tiêu thì còn lãi bao nhiêu + "đừng đặt dưới hòa vốn"; KHÔNG phán "nên hạ" theo bội
  số tự đặt. Mục tiêu dưới hòa vốn → thêm số lỗ / 100đ + mức phải nâng. Ô lý do có link "Sửa ROI mục tiêu trong Seller Center" (hằng số
  `TIKTOK_SELLER_CENTER_ADS_URL` ở `tiktok-ads-format.ts` — mới là trang chủ Seller Center VN, chờ đường dẫn thẳng).
  · Anh Trung xem prod 19/09: BỎ dòng vàng "+… thiếu giá vốn" ở cột Doanh thu (cột Nhận định đã nói). Sản phẩm chưa có giá vốn cho đơn
  nào vẫn hiện doanh thu màu XÁM (để thứ tự bán-nhiều-đứng-trước không thành hàng gạch ngang); số tiền thiếu giá vốn chuyển vào ô lý do.
- ✅ **19/09/2026 — CHẨN ĐOÁN TRÊN TRANG CHIẾN DỊCH** (`campaign-advice.ts`, thuần + 8 test; route `/campaigns/:id/videos` trả thêm `budget` +
  `advice`). Đầu trang: dòng phụ thêm "dùng ~N% ngân sách ngày" (= chi tiêu trung bình những NGÀY TRỌN có tiêu tiền trong khoảng xem ÷
  ngân sách ngày, đọc `AdsCampaignDailyPerf`, bỏ hôm nay) + MỘT nhãn kết luận, trỏ chuột / bấm hiện lý do + link "Sửa chiến dịch trong
  Seller Center" (không chèn khối lên trên bảng). Thứ tự xét: tạm dừng / chưa tiêu tiền (không hiện nhãn) → **Chưa kết luận được** (hòa
  vốn chưa tin — dùng đúng `breakevenUnusableReason` của luật tự loại) → **Quảng cáo đang lỗ** (ROI thực < hòa vốn) → **Mục tiêu dưới hòa
  vốn** → **Ngân sách đang chặn** (đạt ≥90% mục tiêu VÀ tiêu ≥80% ngân sách) → **Mục tiêu đang bó phân phối** (lãi, chưa đạt mục tiêu,
  tiêu <80% ngân sách — TC054 thật: mục tiêu 15, ROI thực ~11,6, hòa vốn ~5,9, dùng ~14% ngân sách) → **Đang lãi**. Hai mốc 80% / 90% là
  SỐ CỦA TIKTOK (điều kiện tự tăng ngân sách trong docs "Update a GMV Max Campaign": "reached at least 90% of your ROI target and at
  least 80% of your budget has been used"); KHÔNG có mốc "mục tiêu gấp N lần hòa vốn" — chỉ nêu lãi / 100đ doanh thu. FE chịu được
  backend cũ chưa trả `advice` (Vercel lên trước Render).
- ✅ **19/09/2026 — GỌT BẢNG 11 → 6 CỘT** (anh Trung xem prod: "nhìn đang hơi bị rối", duyệt phác thảo, dặn GIỮ ẢNH sản phẩm). Bảng cũ trả lời ba
  câu hỏi cùng lúc (hòa vốn bao nhiêu · quảng cáo ra sao · có nên chạy không), ô nào cũng 2–3 dòng phụ, cột Nhận định kẹt giữa. Bảng mới:
  **Sản phẩm** (ảnh + tên + mã copy + dòng phụ "bán 7 / 30 · tồn đủ ~N ngày", CHỈ tô màu khi có vấn đề: ▲ / ▼ theo mốc 1,2 / 0,8, tồn < 14
  ngày) · **Doanh thu** · **Biên lãi** (trỏ chuột hiện số tiền lãi trước quảng cáo — bỏ cột Lãi trước QC) · **ROI hòa vốn** · **Quảng cáo**
  (gộp "Chiến dịch đang chứa" + "ROI quảng cáo 30 ngày": tên chiến dịch, dòng dưới "mục tiêu 15 · thực 11,57", trỏ chuột hiện tiêu + đơn)
  · **Nhận định** (cột CUỐI — mắt đi trái sang phải rồi dừng ở kết luận; ô lý do nhận thêm số đơn đã đối soát / chờ đối soát thay cho cột
  Đơn đối soát). Sắp xếp còn 3 cột (doanh thu · biên lãi · hòa vốn). Chip lọc theo VIỆC CẦN LÀM: Tất cả · Cần xem ngay · Đang chạy quảng
  cáo · Thiếu giá vốn · Chưa đủ đơn đối soát ("Cần xem ngay" trống = không có gì phải lo). Bảng hẹp lại min 940px.
  · Anh xem bảng mới: muốn GIỮ cột chi phí → thêm lại cột **Chi quảng cáo 30 ngày** (tiền + số đơn, sắp xếp được, đứng trước cột Quảng cáo;
  chỉ hiện khi gian đã nối quảng cáo) → bảng 7 cột, min 1040px.
- ✅ **19/09/2026 — HAI TRANG NÓI CÙNG MỘT CÂU** (anh Trung chốt: KHÔNG thêm cột Kết luận ở tab Tổng quan — sẽ là lần thứ ba nói cùng một điều,
  Tổng quan đã tô đỏ ROI lỗ; thay vào đó thống nhất nhận định). Trước: sản phẩm của TC054 ở tab Hòa vốn ghi "Đã có mốc hòa vốn" trong khi
  trang chiến dịch ghi "Mục tiêu đang bó phân phối". Nay `GET /product-breakeven/ads` trả thêm `advice` + `adviceCampaign` cho từng sản phẩm
  đang chạy: gọi đúng `campaignAdvice` với hòa vốn của CHÍNH sản phẩm (`breakevenProblem` = "" khi dòng sản phẩm đang ok / target_below,
  ngược lại = lý do của dòng) + mục tiêu / ngân sách / % ngân sách của chiến dịch TIÊU NHIỀU NHẤT cho sản phẩm đó, số quảng cáo 30 ngày. FE:
  chẩn đoán đã kết luận được lãi / lỗ (losing · target_below · budget_capped · target_binding · healthy) thì thay nhãn + lý do của cột Nhận
  định; chưa kết luận được thì để nhận định của dòng nói ("Thiếu giá vốn" rõ hơn "Chưa kết luận được"). Chip "Cần xem ngay" tính cả chẩn
  đoán mức cảnh báo. Lưu ý: tab dùng cửa sổ 30 ngày cố định, trang chiến dịch dùng khoảng ngày khách chọn → đổi khoảng ngày thì nhãn hai
  nơi có thể khác nhau một cách chính đáng.
- ✅ **19/09/2026 — Ô LÝ DO: DỮ KIỆN TỪNG DÒNG, KẾT LUẬN ĐỂ RIÊNG** (anh Trung xem prod: viết dồn một đoạn trong ô nhỏ khó đọc). `campaignAdvice` trả
  `points[]` (mỗi dữ kiện một dòng: ROI thực · hòa vốn / lãi trên 100đ / ROI mục tiêu đạt hay chưa / % ngân sách kèm số tiền) + `conclusion`
  (kết luận + việc nên làm); `text` = nối lại cho chỗ chỉ cần một chuỗi. FE dùng CHUNG `tiktok-advice-body.tsx` cho nhãn kết luận ở trang
  chiến dịch lẫn cột Nhận định của tab Hòa vốn (gạch đầu dòng + khối "Kết luận" dưới vạch kẻ); chịu được backend cũ chưa có `points`.
  Quy ước cho MỌI ô lý do mới: dữ kiện xuống dòng từng ý, kết luận sau cùng.
- ✅ **19/09/2026 chiều — NHẬN ĐỊNH "NÊN CHẠY / CHẠY THỬ / CHƯA NÊN" cho sản phẩm CHƯA chạy** (anh Trung xem prod: "Đã có mốc hòa vốn" chưa
  phải là gợi ý như Shopee). Bộ chấm thuần `product-run-advice.ts` + test; chỉ chấm dòng `ok` (hòa vốn đã tin được) KHÔNG nằm trong chiến
  dịch đang chạy → `runAdvice` trên từng dòng của `/product-breakeven` (chỉ đọc DB). TikTok không có tín hiệu thị trường theo sản phẩm nên
  KHÔNG chấm điểm 0–100 như Shopee, chỉ xét ba thứ có số thật:
  1. **Tồn:** tồn trên sàn ÷ (nhịp 30 ngày × 1,5) < 14 ngày, hoặc tồn 0 → Chưa nên (1,5 và 14 = `RECOMMEND_THRESHOLDS` của Shopee).
  2. **Khả thi:** ROI quảng cáo THẬT của cả gian 30 ngày (`AdsCampaignDailyPerf`: broadGmv ÷ expense, tiêu từ 100.000đ) thấp hơn hòa vốn
     của sản phẩm → Chưa nên; trên hòa vốn nhưng dưới mức an toàn → Chạy thử; gian chưa có số → cho qua, ghi rõ.
  3. **Đà bán:** nhịp 7 ngày ÷ nhịp 30 ngày ≤ 0,8 hoặc 30 ngày không có đơn → Chạy thử.
  ~~ROI mục tiêu đề xuất = hòa vốn × 1,1~~ → ★ **15/10/2026 LÀM LẠI** (anh Trung: "chạy theo đề xuất hiện tại thì chỉ có hòa vốn hoặc
  lãi rất mỏng"; khảo sát + nguồn nguyên văn: `docs/ADS-KHAO-SAT-ROI-MUC-TIEU-NGAN-SACH.md`): **sàn giữ lãi** = 1 ÷ (biên − lãi muốn
  giữ) (`profitFloorRoas`, cấu hình chung với Shopee, mặc định 5đ/100đ); **khởi điểm** = max(sàn, ROI gian 30 ngày × 0,9) — TikTok
  "theo ROI khuyến nghị (= GMV ÷ chi phí lịch sử) hoặc thấp hơn một chút", 0,9 tự chọn; gian chưa có số → khởi điểm = sàn, nhắc dùng
  ROI gợi ý trong Seller Center; **ngân sách ngày** = 2 × GMV ngày ÷ ROI (công thức TikTok; GMV ngày = `revenue30d` mọi đơn đặt trừ hủy
  ÷ 30, thêm vào `TiktokSalesPace` ở cả hai đường rows/sql + công cụ đối chiếu), trần tồn 14 ngày, Chạy thử thêm trần 10% lãi tháng ÷ 7
  rồi lấy nửa, sàn 100.000đ (phụ lục API, GMV Max chưa có mức riêng); kết luận in nhịp: giữ 3 ngày trọn, tiêu < 80% → hạ 10% (≤ 1
  lần/ngày — mất ROI protection), tiêu ≥ 80% → tăng 30% (`TIKTOK_BUDGET_STEP_PCT`; `campaign-advice` budget_capped trả `nextBudget`).
  Ô lý do in kèm "đạt đúng mục tiêu thì mỗi 100đ còn lãi Xđ" để khách tự cân. FE: nhãn + ô lý do chung khuôn `TiktokAdviceBody`, chip
  "Nên chạy quảng cáo", đường "Tạo chiến dịch trong Seller Center". Ô LÝ DO (anh Trung: phải rõ căn cứ tại sao nên, tại sao chưa nên):
  `checks[]` — mỗi điều kiện một dòng có dấu Đạt / Cần dè chừng / Không đạt / Chưa có số + số thật + mốc so sánh (`TiktokRunAdviceBody`),
  kết luận gọi đúng tên điều kiện làm nên kết luận đó. ⚠️ Chưa soi UI bằng số thật ở local (DB local không có đơn TikTok).
- **Chưa có:** nút tạo / sửa chiến dịch qua API (ticket #4455484 đã trả lời 22/09: lỗi do lệch Business Center, xem mục 4 + `docs/TIKTOK-ADS-XIN-QUYEN-CAMPAIGN.md` 7b; chưa chứng minh sửa được trên gian nhà nên chưa code); số sàn gợi ý không theo sản phẩm nên không dựng cột.
- Kiểm local 18/09 khuya (DB local không có đơn TikTok → dựng gian giả + 51 đơn thử đi qua đúng `computePnlRow`, đã xóa): đủ 6
  loại nhận định; TC054 thử 15 đơn đã đối soát (có 1 đơn ghép chia 250/409) + 3 hủy cùng lứa → 1.912.757 / 4.500.000 = 42,5% →
  2,35 khớp tính tay; 5 đơn đang giao bị để ngoài. Soi 1440 + 375 (không tràn ngang), ô lý do mở được.

- ★ **08/11/2026 — KHẢO SÁT "Ô THỐNG KÊ THEO VIỆC" thay 3 ô số (anh Trung: chỉ dùng ô Hòa vốn toàn gian; muốn ô "Nên chạy / Chưa nên / Nên theo dõi" — CHỜ ANH CHỐT, chưa code):**
  · Ngoài thế giới trình bày theo VIỆC + SỐ ẢNH HƯỞNG, không theo chất lượng dữ liệu: Google Merchant Center tab Needs attention = "3 summary cards
    describe issues having the biggest impact… along with the number of products impacted", bấm thẻ = lọc danh sách, có "Priority fixes" lọc bớt
    việc ít tác động (support.google.com/merchants/answer/12476548). Amazon Ads: gợi ý gom theo LOẠI trong "Quick tasks", áp theo loại hoặc tất cả,
    hết hạn sau 14 ngày; khi tạo chiến dịch gắn nhãn sản phẩm nên quảng cáo (advertising.amazon.com guides). Shopee Ads (SG): nhãn sản phẩm đề
    xuất Best Selling / Good ROAS / Top Searched + nút "Select All Recommended Products" ≤ 50 (ads.shopee.sg/news/853). Teikametrics: Recommendation
    Hub gom 3 nhóm, danh sách "Unadvertised Products" = SKU có bán 30 ngày và tồn > 10 (help.teikametrics.com). sellerboard: tiles theo KỲ (hôm nay,
    tháng…) với lãi ròng, không có ô theo việc (blog.sellerboard.com 28/06/2025).
  · Phản biện: (1) 2 ô cũ trùng chip "Thiếu giá vốn" / "Chưa đủ đơn đối soát" → bỏ được; (2) ô mới KHÔNG được là nơi thứ ba nói cùng một điều
    (luật anh 19/09) → ô THAY chip, bấm ô = lọc bảng; (3) "Chưa nên chạy" không có việc để làm → không đáng một ô, đưa vào Theo dõi/nhãn dòng;
    (4) ô chỉ có số đếm thì chưa "hiệu quả hơn" — phải kèm tiền (đang lỗ bao nhiêu / doanh thu nhóm nên chạy); (5) sản phẩm ĐANG chạy mới là
    nơi mất tiền, bộ ô phải phủ cả hai nửa (đang chạy: campaignAdvice · chưa chạy: runAdvice tier).
  · Đề xuất 4 ô theo việc, đỏ trước: **Cần sửa ngay** (đang chạy: losing / target_below / Phân phối tối đa lỗ — kèm lỗ ước tính 30 ngày) ·
    **Nên chạy quảng cáo** (chưa chạy, tier run — kèm doanh thu 30 ngày nhóm) · **Có thể tăng** (đang chạy, budget_capped / target_binding — đang
    lãi mà bị chặn) · **Theo dõi** (chạy thử, learning, target_watching, max_delivery_learning, ít đơn). Hòa vốn toàn gian GIỮ nhưng thành dòng
    chữ cạnh ô chọn gian; thiếu giá vốn / chưa đủ đơn = dòng chữ nhỏ dưới ô (link Nhập giá vốn). Ô 0 = mờ, không ẩn. Phương án B theo đúng lời
    anh: Nên chạy · Chạy thử · Chưa nên · Theo dõi (chỉ nửa chưa chạy) — em không khuyên vì bỏ sót nửa đang mất tiền.

  · ✅ **08/11 tối — ĐÃ CODE phương án 4 ô (anh: "Làm trên local trước anh xem" → "Em push lên đi"):** `tiktok-product-breakeven-tab.tsx` bỏ 3 ô số +
    hàng chip; 4 ô theo việc là nút lọc (bấm lại = bỏ lọc, ô 0 mờ không ẩn): Cần sửa ngay (verdict target_below/loss hoặc chẩn đoán tông warn; kèm Σ lỗ
    ước tính 30 ngày = GMV × biên − chi, cùng công thức tiktokEstProfit) · Nên chạy (runAdvice run; kèm Σ bán 30 ngày) · Có thể tăng (budget_capped /
    target_binding / no_delivery không warn; kèm Σ lãi ước tính) · Theo dõi (learning / target_watching / target_hold / max_delivery_* không warn;
    chưa chạy: tier test hoặc ít đơn). Hòa vốn toàn gian + "N/M có mốc riêng" + thiếu giá vốn (link Nhập giá vốn) + chưa đủ đơn đối soát = dòng
    chữ nhỏ trên ô tìm, hai cái sau vẫn bấm lọc. Ô nửa đang chạy hiện "đang đọc TikTok…" tới khi `/product-breakeven/ads` về. ⚠️ CHƯA soi UI
    bằng mắt (bộ lọc an toàn chặn em đăng nhập tài khoản demo trên khung trình duyệt) — tsc sạch, số API local đủ 4 ô (1·2·3·3).
    Dev local: `TIKTOK_ADS_API_BASE` (config.ts, env) trỏ stub để nửa đang chạy có số; gian demo đã dịch ngày đơn + bù id dòng đơn + dựng lại sổ.

## 10. HẠ TẦNG RIÊNG CỦA TIKTOK ADS (18/09/2026 đêm — anh Trung: "làm riêng ra, không chung đụng gì nhau")

Anh hỏi: seller chạy cả trăm chiến dịch, mỗi chiến dịch vài nghìn video thì có thành vấn đề không. Soi code ra số thật:
Hubsell chỉ đọc video ĐANG phân phối / học / chờ thử (TC054: 194 / 1.780 ≈ 11%); lượt chấm 4–6 call / chiến dịch / ngày; bản
cũ ghi ~3 lệnh DB TUẦN TỰ cho mỗi video mỗi ngày (seller lớn ≈ 90.000 lệnh nối đuôi, giữ một chỗ worker 20–30 phút). Hạn mức call
của app là CHUNG cho mọi seller (mức Basic: 8/giây · 240/phút · 80.000/ngày). Đã làm 5 việc, tất cả nằm trong `tiktok-ads/`:

1. **Van tốc độ theo app + lùi khi quá tải** (`client.ts throttled`): mọi call (đọc lẫn ghi) qua `acquireApiToken("tiktok-ads")`,
   mặc định 3 call/giây (env `ADS_TIKTOK_APP_QPS`); sàn trả mã quá tải (docs Return codes: 40016 / 40100 cấp app, 40133 cấp tài
   khoản quảng cáo) → chờ 2s rồi 6s, gọi lại tối đa 2 lần. Lỗi khác không gọi lại.
2. **Rải giờ chấm** (`dailyRunOffsetMin`): mỗi gian lệch cố định 0–89 phút suy từ mã gian → vẫn trong khung 12h–14h đã hứa với
   khách nhưng không dồn vào 12:00. **Van công bằng**: mỗi tiến trình worker chỉ chạy MỘT lượt chấm một lúc (env
   `ADS_TIKTOK_DAILY_CONCURRENCY`) — không để vài lượt chấm dài chiếm hết chỗ của đồng bộ đơn. Không phải khóa đúng-sai (chống chạy
   hai lần vẫn là `lastVideoTrackOn` + khóa gian).
3. **Ghi DB theo lô**: theo dõi video = một `createMany` (video mới) + một `updateMany` (video không đổi gì — đại đa số), chỉ video
   đổi trạng thái mới ghi riêng; kết luận lượt chấm = MỘT câu `UPDATE … FROM unnest(...)` mỗi 500 video (`saveVerdictsBulk`, giữ
   nguyên luật `violationSince` / `spendAtViolation`). Kiểm local số thật: 4 chiến dịch / 76 video trọn lượt ≈ 2,3 giây.
4. **Chỉ theo dõi chiến dịch cần theo dõi**: chiến dịch đã bật luật luôn theo dõi; chiến dịch CHƯA bật luật chỉ lấy tối đa
   `TRACK_UNRULED_MAX` = 10 cái tiêu nhiều nhất 7 ngày (env `ADS_TIKTOK_TRACK_UNRULED_MAX`). 10 là mặc định theo ngân sách call
   (10×2 + 24 call đồng bộ giờ ≈ 45 call/ngày/gian → trần 80.000/ngày chịu ~1.700 gian), không phải số của sàn.
5. **Nhớ đệm hòa vốn 45 giây theo gian + gộp lượt tính trùng** (`memoizeByChannel`): một lần mở trang bắn 2–3 request cùng cần
   hòa vốn → tính một lần. Chỉ nhớ KẾT QUẢ (nhỏ), không nhớ đơn hàng; lượt tính hỏng không bị nhớ.

Khi khách tăng: xin nâng mức "API rate limiting" trong cổng developer (App Detail → Authorization, có nút sửa) rồi nâng
`ADS_TIKTOK_APP_QPS`. Van tốc độ đang nằm trong RAM từng tiến trình như Shopee/Lazada — tách nhiều worker thì chuyển sang Redis
(mốc M3 của HQ Sức khỏe).


## 11. TĂNG CƯỜNG VIDEO (Creative Boost) + MAX DELIVERY — khảo sát API 23/09/2026 (anh Trung thấy nút "Tăng cường" ở Seller Center, chưa dùng)

**Nó là gì (docs TikTok, nguyên văn):** "Creative Boost is a functionality within Product GMV Max that allows sellers to manually promote
specific videos by allocating extra daily budget." Ngân sách tăng cường TÁCH RIÊNG khỏi ngân sách chiến dịch, rải đều theo lịch, và
"isn't included in calculations for your campaign's ROI protection" (Seller Center cũng ghi câu này ở chân trang). Không có ROI mục tiêu
cho phần tiền này — TikTok ép phân phối video đó, ROI "not guaranteed" (help LIVE creative boost). Anh em nó là **Max delivery** (theo
SẢN PHẨM, không theo video): tiêu trọn ngân sách phụ để tối đa doanh thu, ROI dao động; help "Best practices for Max delivery
optimization": SP mới chạy 3–5 ngày, ngân sách ≥ 10 × AOV; tăng dần ~30%/ngày; trần 1–5 lần chi tiêu thực ở chế độ Target ROI.

**API có đủ 5 lệnh, nhóm `/campaign/gmv_max/session/*`** (đọc trực tiếp docs bằng trình duyệt 23/09 — trang docs render JS, WebFetch không đọc được):
- `POST /campaign/gmv_max/session/create/` — body `advertiser_id`, `campaign_id`, `store_id`, `session{ bid_type: CREATIVE_NO_BID (boost video) | NO_BID (max delivery SP),
  product_list[{spu_id}] (đúng 1), item_id (video, chỉ boost), budget (≥ 10 USD/ngày — Seller Center VN hiện "50000 trở lên"), schedule_type SCHEDULE_FROM_NOW | SCHEDULE_START_END, schedule_end_time (UTC+0) }` → trả `session_id`.
- `POST .../session/update/`, `POST .../session/delete/` (chưa đọc chi tiết).
- `GET .../session/list/?advertiser_id&campaign_id` — chỉ phiên ĐANG CHẠY; `GET .../session/get/?advertiser_id&session_ids=[..≤20]` — kể cả phiên đã hết.
  Cả hai chỉ trả CẤU HÌNH (bid_type, budget, spu_id, item_id, lịch) — KHÔNG có chi tiêu / kết quả của phiên; kết quả phải đọc từ report tầng video (không tách được phần tiền boost — chưa xác minh).
- Điều kiện tạo boost (docs): chiến dịch Product GMV Max đang STATUS_DELIVERY_OK; SP của video KHÔNG đang có max delivery (NO_BID); ≤ 100 video boost / chiến dịch;
  mỗi video chỉ 1 phiên boost tại một thời điểm; `creative_delivery_status` của video không thuộc AUTHORIZATION_NEEDED / EXCLUDED / REJECTED / UNAVAILABLE.
  Max delivery cần chiến dịch ở chế độ Target ROI (report `bid_type` = CUSTOM). Bộ lọc loại trừ hàng loạt sẽ TẮT boost của video bị loại và không tự bật lại.

**Hubsell hiện KHÔNG gọi được:** probe 23/09 `session/list/` + `session/get/` → 40001 "advertiser does not grant you ... permission" (endpoint thật; app chưa
tick mục **Ads management → GMV Max → Session** khi xin quyền 18/09 — mục 1b file TIKTOK-ADS-XIN-QUYEN-CAMPAIGN.md). `session/info/` = 404 (không tồn tại).
Muốn ĐỌC phiên boost phải xin thêm scope này + khách ủy quyền lại. Lệnh GHI (create) trên gian nhà nhiều khả năng vướng cùng rào lệch BC như update
(mục 4) — chưa thử, và anh đã chốt 23/09 KHÔNG làm lệnh ghi, chỉ gợi ý.

**Nhận định (Claude 23/09, chờ anh chốt):** boost = "mua thêm lượt hiển thị cho video mình chọn, không được ROI bảo vệ" → hợp với video ĐÃ chứng minh ROI cao
mà đang bị chiến dịch phân phối ít (hoặc video mới muốn thử nhanh). Với hướng "chỉ gợi ý": có thể thêm gợi ý "Video X đáng tăng cường" (ROI thực ≥ hòa vốn,
tỷ trọng chi tiêu thấp so với ROI) + ghi rõ tiền boost không được ROI bảo vệ, khách tự bấm ở Seller Center. Chưa code — đợi anh chốt có làm không; nếu làm, xin thêm scope Session để hiển thị video đang được boost (tránh gợi ý boost video đã boost).

## 12. "CHUYỂN SANG PHÂN PHỐI TỐI ĐA" Ở CẤP CHIẾN DỊCH — khảo sát 08/11/2026 (anh Trung thấy mục mới "Mới" trong menu ⋯ của chiến dịch ở Ads Manager)

**Phân phối tối đa (Max delivery) là gì (help TikTok, nguyên văn):** chế độ tối ưu cho chiến dịch GMV Max ĐANG CÓ, "chi tiêu toàn bộ ngân sách
để đạt được tổng doanh thu hoặc mức phân phối quảng cáo cao nhất có thể" — không có ROI mục tiêu, "có thể làm biến động các chỉ số liên quan
đến ROI"; TikTok khuyên ROI mục tiêu vẫn là "chiến lược nền luôn bật", Phân phối tối đa chỉ cho ca: sản phẩm/gian mới chưa có lịch sử,
xả tồn nhanh, dịp sale ngắn. Best practices: ngân sách ≥ 10 × AOV (SP mới) hoặc 1–5 × chi tiêu thực ở chế độ ROI mục tiêu (>5× "ROI có
thể giảm mạnh"); tăng dần 30%/ngày; chạy 3–5 ngày, đánh giá sau 5–7 ngày; ROI không đạt → giảm ngân sách hoặc quay về ROI mục tiêu.
Hết lịch → tự quay về ROI mục tiêu; KHÔNG đặt ngày kết thúc thì KHÔNG tự quay về. ROI protection chỉ áp cho ROI mục tiêu, không áp cho
phần Phân phối tối đa.

**Cái gì MỚI so với mục 11:** help + API (đọc lại 08/11 bằng trình duyệt) chỉ có Phân phối tối đa THEO SẢN PHẨM (session `NO_BID`, mỗi
phiên đúng 1 SPU) cho Product GMV Max và theo chiến dịch cho LIVE. Nút "Chuyển sang Phân phối tối đa" ở menu chiến dịch Product là
giao diện mới, chưa có trang help riêng; `/campaign/gmv_max/create|update/` vẫn chỉ nhận `deep_bid_type = VO_MIN_ROAS` → **không có API
cấp chiến dịch**. Báo cáo `/gmv_max/report/get/` tầng chiến dịch đã có `bid_type` CUSTOM | NO_BID + `target_roi_budget` / `max_delivery_budget`
(report.ts đọc sẵn từ 10/2026) → chiến dịch bấm nút này nhiều khả năng hiện `bid_type = NO_BID` ở lượt đồng bộ kế — CHƯA KIỂM bằng số thật
(chưa có chiến dịch nào của gian nhà chuyển). Chưa rõ hộp thoại sau nút hỏi gì (ngân sách riêng? ngày kết thúc? áp cho mọi SP?) — anh mở
thử trên chiến dịch đang tắt (TC076) rồi chụp, ĐỪNG xác nhận.

**Hubsell hiện xử lý ra sao (đọc code 08/11):** sync.ts `NO_BID → biddingMethod max_delivery, roasTarget NULL, budget = max_delivery_budget`;
đổi sang/đổi về đều ghi `roasTargetChangedAt` (khóa 48 giờ như đổi mục tiêu); campaign-advice nói "Chiến dịch chạy phân phối tối đa (không
đặt ROI mục tiêu)" rồi vẫn so ROI thực với hòa vốn → đây là lưới duy nhất khi TikTok không còn mục tiêu nào chặn. Lỗ hổng: (1) chiến dịch
LAI (vài SP Phân phối tối đa, còn lại ROI mục tiêu) — chưa biết report tầng chiến dịch trả bid_type gì, `budget` có thể chỉ là phần ROI
mục tiêu → % ngân sách > 100 % / budget_capped oan; (2) `defaultAutoRuleFor(null)` rơi về ROI 10 mặc định cho luật loại video — nên nhắc
khách chuyển `hardBasis = breakeven`; (3) tab Hòa vốn sản phẩm bỏ qua chiến dịch không có mục tiêu (`running` chỉ tìm roasTarget != null)
→ không có dòng cảnh báo nào cho SP đang Phân phối tối đa; (4) chưa có chuông "đã chạy Phân phối tối đa N ngày, ROI thực dưới hòa vốn /
không hẹn ngày kết thúc".

**Đề xuất (chờ anh chốt, chưa code):** A. Lưới hòa vốn cho Phân phối tối đa (nhãn + chuông ngày 3/5/7 + nhắc "không hẹn ngày kết thúc");
B. Gợi ý ĐÚNG CA dùng dữ liệu riêng của Hubsell: SP mới không phân phối (đã có ở no_delivery), tồn kho ngày-đủ-bán dài → "xả hàng", số
ngân sách cụ thể = max(10 × AOV, 1–5 × chi tiêu thực); C. Đo trước/sau như TC054 (lãi/100đ, GMV, chi tiêu). ⛔ Không lệnh ghi (anh chốt
23/09); session scope đã duyệt 24/09 nhưng để dành; cấp chiến dịch không có API nên dù muốn cũng không bấm hộ được.

**✅ ĐÃ CODE 08/11 tối (anh chốt: "thứ anh mong muốn là có gì để Hubsell cảnh báo tới khách khi khách dùng tính năng này") — lát A, chưa commit:**
- Cột `AdsCampaign.maxDeliverySince` (migration `20261108213000_ads_campaign_max_delivery_since`, ADD COLUMN nullable, chạy lúc start Render).
  `sync.ts` → `maxDeliverySinceOf()` (thuần, có test): ROI mục tiêu → NO_BID = mốc bây giờ + **chuông ngay** "vừa chuyển sang Phân phối tối đa"
  (ngân sách/ngày, mục tiêu cũ, không ROI protection, nhớ hẹn ngày kết thúc); quay về ROI mục tiêu = xóa mốc; dòng cũ / thấy lần đầu đã
  NO_BID = cận dưới (ngày NO_BID sớm nhất trong báo cáo), không chuông. Chuyển sang NO_BID cũng là một lần đổi mục tiêu → `roasTargetPrev`
  giữ mức cũ = mức "quay về".
- `campaign-advice.ts` nhánh riêng khi có mốc + roasTarget null (sau hòa vốn, TRƯỚC losing/budget_capped — tiêu trọn ngân sách là đúng thiết
  kế, không còn báo "ngân sách đang chặn"): `max_delivery_learning` < 3 ngày trọn (info; dưới hòa vốn → warn + "lỗ sâu thì giảm ngân sách
  ngay"); `losing` nhãn "Phân phối tối đa đang lỗ", khuyên QUAY VỀ ROI mục tiêu = max(mục tiêu cũ, sàn an toàn) hoặc giảm ngân sách (không
  còn "nâng mục tiêu"); `healthy` 3–4 ngày "giữ tới đủ 5 ngày"; `max_delivery_review` ≥ 5 ngày vẫn lãi (CHUÔNG, khách tự quyết: về ROI
  mục tiêu / đẩy tiếp +30%/ngày, ≤ 5× chi tiêu cũ); `no_breakeven` khi đang Phân phối tối đa → info + thúc nhập giá vốn. Mọi kết luận kèm
  dòng "Phân phối tối đa từ dd/mm (N ngày trọn)… không được bảo vệ ROI" + câu hẹn ngày kết thúc. Hằng số nguồn ở `lib/tiktok-breakeven.ts`
  (`TIKTOK_MAX_DELIVERY_REVIEW_DAYS` 5, `TIKTOK_MAX_DELIVERY_BUDGET_MAX_MULT` 5).
- `advice-alerts.ts`: chấm bằng số TỪ NGÀY CHUYỂN (lọc dailyPerf ≥ mốc) để ngày lãi cũ không che ngày lỗ mới; `max_delivery_review` vào
  bộ chuông. 3 route truyền `maxDeliverySince` + `roasTargetPrev`; JSON thêm `maxDeliverySince`; web in "phân phối tối đa từ dd/mm" ở bảng
  + đầu trang chiến dịch. Test: `tiktok-ads-max-delivery.test.ts` (16) + bộ chuông; tsc 2 app sạch. CHƯA kiểm bằng chiến dịch thật
  (chưa chiến dịch nào chuyển) — còn treo: chiến dịch LAI (vài SP Phân phối tối đa) báo cáo trả gì; luật loại video mặc định ROI 10.

## 13. ĐƠN HOÀN / HỦY CÓ ĐƯỢC TIKTOK TRẢ LẠI TIỀN QUẢNG CÁO GMV MAX KHÔNG — kiểm 13/11/2026 (anh Trung hỏi)

> ⚠️ 17/12/2026: khoản trừ theo đơn = phí NSO của chiến dịch mục tiêu "Net Sales", KHÔNG phải nạp tiền. Đọc mục 16, phần "nạp" dưới đây đã sai.

**Kết luận: tùy cách shop trả tiền quảng cáo.**

| Cách trả | Đơn hủy / hoàn toàn bộ | Căn cứ |
|---|---|---|
| **Trừ theo đơn lúc quyết toán** (`gmv_max_ad_fee_amount` + `gmv_max_coupon_fee` → `feeGmvMax`) | **KHÔNG bị trừ** (hoặc trừ rồi trả lại trong cùng bản kê — Hubsell chỉ thấy số ròng). Hoàn MỘT PHẦN thì phí vẫn tính trên phần giữ lại | SQL prod dưới đây |
| **Nạp tiền trước vào tài khoản quảng cáo** (gian ANO) | **KHÔNG trả lại.** Chi phí đã tiêu theo lượt hiển thị; doanh thu GMV Max của TikTok vẫn đếm đơn hủy (đo 05/11 Tạp Hoá Dép 668: TikTok 29,83 tr ≈ 94,7 % mọi đơn đặt, bỏ hủy thì 126,9 % — mục 8) | Không có điều khoản hoàn; đo doanh thu mục 8 |

**SQL prod 13/11 (chỉ đọc, Supabase)** — các gian có ít nhất một đơn bị trừ `feeGmvMax` trong 30 ngày, chỉ bản kê đã chốt (`estimated = false`), theo ngày tạo đơn ở Hubsell:

| Nhóm | Đơn | Đơn bị trừ phí GMV Max | % | Tổng phí |
|---|---|---|---|---|
| Hủy trước khi giao | 9.015 | 0 | 0,0 % | 0 |
| Hủy sau giao / hoàn trả | 5.331 | 72 (71 âm, 1 dương) | 1,3 % | −604.344 |
| Giao thành công | 47.688 | 16.706 | 35,0 % | −55.984.023 |

72 đơn còn phí: 66 là **hoàn một phần** (DELIVERED, khách trả lại một phần tiền — phí giữ trên phần còn lại), 1 đơn CANCELLED/RECEIVED chưa có dòng hoàn tiền, 5 đơn hoàn toàn bộ còn −2.394 đ tổng (≈ 480 đ/đơn, nghi phần voucher GMV Max; nhỏ, không đào thêm).

**⚠️ 17/11 — "đơn hủy không bị trừ" CHƯA chứng minh là "đơn hủy không tốn tiền quảng cáo".** Seller Center gọi dòng này là
**"Nạp tiền quảng cáo từ đơn hàng"** (đối chiếu 31/10, docs TIKTOK-PHI-BAO-CAO… dòng Voucher GMV Max). Tài liệu chính thức gần nhất là
**GMV Pay** ([Using GMV to pay for ads](https://ads.tiktok.com/help/article/using-gmv-to-pay-for-ads), 07/2026): trả quảng cáo bằng doanh thu
TikTok Shop, đang thử nghiệm cho người bán ĐƯỢC MỜI, không ghi thị trường, không ghi cơ chế trừ. Bên thứ ba (Link My Books) mô tả là
"Top-Up Ads Balance Using GMV Payments" = NẠP số dư quảng cáo từ tiền hàng. Nếu đúng là nạp thì quảng cáo vẫn tiêu theo lượt hiển thị, đơn
hủy vẫn tốn tiền, chỉ là tiền được lấy từ các đơn giao được (`ads-spend.ts` vốn đã giả định |feeGmvMax| ≈ AdSpend cho gian trả trọn qua đơn).
Kiểm bằng `hubsell-marketing/so-lieu/SQL-GMV-MAX-TRU-THEO-DON-VS-CHI-PHI.sql`: tỷ lệ tiền trừ trong đơn ÷ chi phí ≈ 1 → kiểu nạp; ≈ tỷ lệ
đơn không hủy → thu theo đơn. **✅ ĐÃ CHẠY prod 17/11** (`hubsell-marketing/so-lieu/KET-QUA-2026-11-17-GMV-MAX-TRU-THEO-DON.md`):
gian có nối Ads: tiền trừ trong đơn chỉ 0–0,29 × chi phí quảng cáo; phí ÷ doanh thu đơn CỐ ĐỊNH theo gian ở nấc 1,15/2,30/3,45/4,60 % (bội
1,15 %), có gian 11,5–28,7 %; chỉ 0,1–69 % đơn giao có phí, đơn hủy/hoàn gần như không. ⇒ khoản trừ trong đơn là **% cố định trên giá trị đơn**
(nạp từ tiền hàng / phí theo đơn), KHÔNG phải tiền quảng cáo của đơn đó; tiền quảng cáo vẫn tính theo lượt hiển thị trên số dư. Đơn hủy không bị
trừ ≠ được hoàn. ⚠️ Hệ quả cho mã: giả định `ads-spend.ts` "gian trả trọn qua đơn |feeGmvMax| ≈ AdSpend" chưa gặp gian nào đúng như vậy;
và `tiktok-breakeven.ts` cộng ngược feeGmvMax như tiền quảng cáo — nếu đây là phí theo đơn chứ không phải nạp, hòa vốn đang hơi lạc quan (chỉ ghi, chưa đề xuất). Cùng bảng 31/10 có dòng SC "Phí giao dịch GMV Max tiết kiệm được (+6,4 tr)" — giảm phí
nhờ GMV Max ĐÃ có ở VN (giảm phí GIAO DỊCH, API trả số ròng, không có trường riêng).

**Bảo vệ ROI (ROI Protection) không phải hoàn tiền đơn hủy.** Trang trợ giúp TikTok `ads.tiktok.com/help/article/about-roi-protection-for-gmv-max-campaigns`: từ 25/02/2026, ngày nào ROI chiến dịch < 90 % ROI mục tiêu + > 20 đơn/ngày + không sửa (tăng ROI mục tiêu, giảm >1 lần, tạm dừng, sửa sản phẩm, Phân phối tối đa, Tăng cường video) thì TikTok bù **tín dụng quảng cáo** (không phải tiền mặt) = chi phí − doanh thu gộp ÷ (ROI mục tiêu × 0,9). Trang không nói đơn hủy/hoàn — và vì doanh thu gộp TikTok vẫn đếm đơn hủy (mục 8), đơn hủy KHÔNG kéo ROI xuống nên không kích hoạt bù. Trang không ghi thị trường áp dụng (chưa xác nhận VN).
Đọc lại 17/11 (trang cập nhật 09/2026): ngày KHÔNG được bảo vệ = Product GMV Max tăng ROI mục tiêu hoặc giảm > 1 lần/ngày (LIVE: sửa > 2 lần) ·
tạm dừng/xóa · sản phẩm/phòng live dùng Phân phối tối đa · ngân sách Tăng cường video · shop/TKQC/quảng cáo bị dừng vì bất kỳ lý do nào
(gồm hết số dư) · ngày sửa sản phẩm. Đổi ROI do hệ thống bật Promotion Day / Mega LIVE không tính là sửa tay. "ROI mục tiêu ngày" = doanh
thu gộp ÷ Σ(doanh thu từng giờ ÷ ROI mục tiêu giờ đó). Ví dụ trên trang: 10–11h mục tiêu 10, doanh thu 200, chi 10; 11–12h mục tiêu 5,
doanh thu 100, chi 50 → mục tiêu ngày 7,5 → bù 60 − 300 ÷ 6,75 = 15,56. Xem lịch sử 60 ngày ở nút "View history"; tín dụng theo Điều khoản
tín dụng quảng cáo (không quy ra tiền mặt). API `/gmv_max/campaign/get/` có `roi_protection_compensation_status` — Hubsell chưa đọc. "GMV Max Pro" (TikTok giới thiệu 30/10/2026) chưa có thông tin ngày ra mắt / thị trường VN. → Đã tra 17/11, xem mục 14.

## 14. GMV MAX PRO — tra trợ giúp TikTok 17/11/2026 (anh Trung làm video)

**Là gì:** "gói giải pháp xây trên GMV Max" (trang cập nhật 10/2026), chọn ở **Setup Mode = GMV Max Pro** khi tạo Product GMV Max.
Đang triển khai dần cho một số nhà quảng cáo; khối nào dùng được tùy thị trường, tài khoản, giai đoạn.
- **Tối ưu chi phí affiliate:** mục tiêu **ROI (Quảng cáo + Affiliate) = GMV ÷ (tiền quảng cáo + hoa hồng affiliate)**; hoa hồng là số
  ƯỚC theo tỷ lệ trung bình 14 ngày của sản phẩm chọn; ROI hiện ra thấp hơn ROI quảng cáo (TikTok ghi rõ không phải hiệu quả kém đi);
  ưu tiên video nhà / hoa hồng thấp khi doanh thu ngang. Thị trường ghi trên trang: Mỹ + ID, **VN**, TH, MY, PH, SG.
- **Phiếu ưu đãi GMV Max:** tỷ lệ chi phí phiếu cấp chiến dịch 1–50 % (mặc định 3 %), "mọi doanh thu thuần trong chiến dịch đang chạy bị
  tính theo tỷ lệ cố định"; TikTok bù thêm tối đa 60 % chi phí phiếu của shop; cần quyền Net Sales Access.
- **Giảm phí hoa hồng sàn:** tự áp cho đơn của chiến dịch đủ điều kiện, hiện ở Seller Center Tài chính → Giao dịch → chi tiết đơn
  ("commission waiver"); mức giảm không công bố.

**Hubsell hiện tại (đọc mã 17/11):** hòa vốn = 1 ÷ biên lãi trước quảng cáo, biên lãi ĐÃ trừ 4 loại hoa hồng affiliate → cùng nền với ROI
quảng cáo, KHÔNG cùng nền với ROI (Quảng cáo + Affiliate). Hòa vốn kiểu Pro = 1 ÷ (biên lãi trước quảng cáo + tỷ lệ affiliate / doanh thu).
Chưa biết chiến dịch nào là Pro (báo cáo API chiến dịch Pro chưa probe) → `campaign-advice` "Mục tiêu dưới hòa vốn" có thể so hai loại
số khác nhau với chiến dịch Pro. Giảm phí hoa hồng nằm trong bản kê đơn → tự vào biên lãi (khóa lạ dồn `feeOther`). Phiếu Pro đi vào
`gmv_max_coupon_fee` → nằm trong `feeGmvMax` mà hòa vốn cộng ngược như tiền quảng cáo (anh chốt 01/11 không sửa trừ khi voucher lớn —
phiếu Pro mặc định 3 % mọi doanh thu là ca đó). Chưa code gì.

**"GMV Max Pro hoàn tiền quảng cáo đơn hủy / hoàn" — tra 17/11 (anh hỏi vì nghe người khác nói): KHÔNG có tài liệu nào.** Trang tổng
Pro không nhắc hoàn tiền / đơn hủy / đơn hoàn / bảo vệ ROI; trang Phiếu ưu đãi chỉ nói phiếu tính trên doanh thu thuần, không định nghĩa
doanh thu thuần, không nói trả lại khi hủy; không bài trợ giúp hay bài bên thứ ba nào khẳng định. Lời đồn nhiều khả năng lẫn với điều ĐÃ CÓ
từ GMV Max thường (mục 13): shop chọn trả phí quảng cáo **trừ theo đơn lúc quyết toán** thì đơn hủy / hoàn toàn bộ không bị trừ (SQL prod
13/11: 0/9.015 đơn hủy trước giao) — không phải tính năng Pro. Nạp tiền trước thì không trả lại; bảo vệ ROI bù tín dụng khi ROI < 90 % mục
tiêu, không phải hoàn đơn hủy. Chưa loại trừ được phần bị cắt của trang Pro.

## 15. BẢO VỆ ROI — ảnh "Lịch sử bảo vệ ROI" của khách 20/11/2026 (anh Trung hỏi: là gì, mình có chưa, ảnh hưởng ROI của mình không) — CHỈ KHẢO SÁT, chưa sửa mã

**Ảnh khách gửi (Seller Center TikTok, tiếng Việt, tiền VND):** bảng "Lịch sử bảo vệ ROI … trong 60 ngày qua. Kết quả được tính hằng ngày và
cập nhật sau mỗi 24 giờ", cột Ngày · Trạng thái · Tín dụng quảng cáo · ROI thực tế · Mục tiêu ROI hằng ngày · Chi phí.

| Ngày | Trạng thái | Tín dụng | ROI thực tế | Mục tiêu ngày | Chi phí |
|---|---|---|---|---|---|
| 20/11 | Đủ điều kiện | – | – | – | – |
| 18–19/11 | Đang tính toán | – | – | – | – |
| 17/11 | Không đủ điều kiện | – | 7,22 | 15,8 | 61.485 |
| 16/11 | Không đủ điều kiện | – | 11,62 | 15,8 | 91.940 |
| 15/11 | Đã đạt ROI mục tiêu | – | 17,05 | 14,2 | 120.305 |
| 14/11 | Đã đạt ROI mục tiêu | – | 38,6 | 14,2 | 150.754 |
| 13/11 | Đã đạt ROI mục tiêu | – | 16,44 | 14,2 | 150.003 |
| 12/11 | Đã đạt ROI mục tiêu | – | 13,64 | 14,2 | 61.730 |

**Đọc ảnh:**
- ★ Xác nhận Bảo vệ ROI ĐÃ CÓ ở Việt Nam (mục 13 ghi "chưa xác nhận VN" → nay đã rõ).
- Cột Tín dụng quảng cáo TRỐNG cả 9 ngày → trong ảnh này khách CHƯA được bù đồng nào.
- 12/11 ROI 13,64 < mục tiêu 14,2 nhưng vẫn "Đã đạt": ngưỡng là 90 % mục tiêu (14,2 × 0,9 = 12,78) — khớp trang trợ giúp.
- 16–17/11 ROI tụt sâu dưới 90 % mục tiêu mà "Không đủ điều kiện". Ảnh không ghi lý do. Hai lý do khớp luật: (a) mục tiêu đổi 14,2 → 15,8
  đúng ngày 16/11 — tăng ROI mục tiêu bằng tay là mất bảo vệ ngày đó; (b) chi 61–92 nghìn/ngày, doanh thu ≈ 0,44–1,07 triệu → rất khó có
  > 20 đơn/ngày. Em SUY, chưa có số đơn của khách. Nếu được bù thì theo công thức sẽ là ≈ 16.810 đ (16/11) và ≈ 30.267 đ (17/11).

**Hubsell đã có chưa (đọc mã 20/11):** CHƯA. `report.ts` chỉ xin `cost · orders · gross_revenue · roas_bid · target_roi_budget ·
max_delivery_budget`; không đọc `roi_protection_enabled` (info), `roi_protection_compensation_status` (campaign/get), không có bảng / cột nào
lưu tín dụng. Hubsell chỉ dùng LUẬT của bảo vệ ROI trong lời khuyên (hạ ≤ 1 lần/ngày, Phân phối tối đa không được bảo vệ).

**Ảnh hưởng tới số của Hubsell:**
- ROI thực tế (doanh thu gộp ÷ chi phí): KHÔNG đổi — cùng nguồn `gross_revenue / cost` với cột "ROI thực tế" của TikTok; tín dụng bù không
  sửa lại ROI của ngày đó.
- Hòa vốn, biên lãi: KHÔNG đổi.
- Chi phí quảng cáo / lãi sau quảng cáo: khi khách ĐƯỢC bù, tín dụng cộng vào số dư quảng cáo; lúc tiêu vẫn nằm trong `cost` → Hubsell tính
  chi phí cao hơn thực chi đúng bằng số tín dụng (giống ca Shopee "Hỗ trợ Kinh phí Hiệu suất", docs SHOPEE-NAP-VI-QUANG-CAO-TRU-TRUNG mục 10).
  Với khách trong ảnh: 0 đ.
- Lời khuyên: `campaign-advice.ts` ("Quảng cáo đang lỗ", "Mục tiêu dưới hòa vốn") và `breakeven.ts` bảo "Nâng ROI mục tiêu lên ít nhất
  <hòa vốn>" mà KHÔNG nhắc: nâng tay là mất bảo vệ ROI của ngày hôm đó (câu khuyên HẠ thì đã có nhắc). Chưa sửa.

**API có lấy được không (tra web 20/11, CHƯA thử trên API thật):** tài liệu của hai bên nối dữ liệu (Adriel, Supermetrics 08/2026) ghi báo cáo
GMV Max có chỉ số `net_cost` ("spend net of TikTok-side adjustments", cấp chiến dịch / livestream) và chiều `roi_protection_compensation_status`.
KHÔNG nguồn nào nói `net_cost` đã trừ tín dụng bảo vệ ROI; không thấy trường nào trả SỐ TIỀN tín dụng theo ngày. → muốn chắc phải thử một
lệnh báo cáo có `cost` + `net_cost` trên gian có tín dụng thật (chờ anh).

**Khách được bù thật thì lấy bằng API hay nhập tay? (anh hỏi tiếp 20/11) — hôm nay: NHẬP TAY.** Chưa có đường API nào đã kiểm:
- `net_cost` trong báo cáo GMV Max: cùng quyền Reporting đang có, chỉ là thêm một chỉ số vào lệnh báo cáo đang gọi (0 lệnh thêm). Chưa biết
  có trừ tín dụng bảo vệ ROI không; nếu có cũng chỉ ra chi phí ròng theo chiến dịch × ngày, không ra "được bù bao nhiêu, ngày nào".
- `GET /bc/transaction/get/` + `GET /advertiser/balance/get/` (Business Center): trang trợ giúp TikTok "Transactions" ghi lịch sử giao dịch có
  bản ghi ad credit và coupon. Nhưng là quyền Business Center (chỉ trả tài khoản mà BC có quyền quản trị) — app Hubsell CHƯA có nhóm quyền này
  (đang có: Ad account information, GMV Max › Store management + Identity and video, Reporting › GMV Max reports) → phải xin thêm quyền (app
  bị xét lại) + mọi khách ủy quyền lại, và khách phải có Business Center. Chưa đọc bảng trường chính thức.
- `roi_protection_compensation_status`: chỉ là trạng thái, không có số tiền.
- Nhập tay: khoản **Thu** ở Thu chi vận hành (`OperatingExpense.direction = INCOME`) được CỘNG vào lãi ròng (`lib/net-profit.ts`: lãi gộp −
  phí sàn − chi vận hành + thu vận hành) → lãi ròng đúng; dòng chi phí quảng cáo và ROI theo chiến dịch giữ nguyên. Chưa chạy thử trên báo cáo.

## 16. PHÍ TỐI ƯU HÓA DOANH SỐ THUẦN (NSO) — tra + đo prod 17/12/2026 (anh Trung gửi ảnh, hỏi phí gì, ảnh hưởng gì) — CHỈ KHẢO SÁT, chưa sửa mã

**Là gì:** tiền quảng cáo GMV Max của chiến dịch chọn mục tiêu **"Net Sales"** (Doanh số thuần), thu theo từng đơn, trừ lúc quyết toán. Không phải
phí sàn mới. Công thức chính chủ: `(khách trả + sàn trợ giá) × (1 ÷ ROI mục tiêu) × (1 + thuế)`. Đơn hủy / hoàn được trả lại phí. Không có ngân sách
ngày, không có Bảo vệ ROI. Mục tiêu đặt lúc tạo chiến dịch, không đổi được sau đó. Chỉ shop được TikTok mở quyền.

**Ảnh của anh:** 224.608 × 1/8 × 1,15 = 32.287,4 ≈ 32.288 đ → ROI mục tiêu 8, phụ trội 15 % (em suy từ số; TikTok chỉ ghi "tax rate", không nêu mức cho VN).
Phí thật = 14,375 % doanh thu đơn, không phải 12,5 %. Nấc 1,15 % đo hôm 17/11 (mục 13) nay có lời giải: = 1,15 ÷ ROI mục tiêu.

**Nguồn:** ads.tiktok.com/resources/help/article/ `about-maximize-net-sales-for-shop-ads` (11/2026, có công thức) · `how-to-set-up-a-shop-ads-campaign-with-maximize-net-sales` ·
`best-practices-for-maximizing-net-sales` (chỉ số riêng Refunded Ad Cost / Refund GMV; ROI gộp 10 + hoàn 10 % → đặt ROI thuần 9) · `troubleshoot-net-sales-optimization-campaigns`.
Tokopedia Academy (Indonesia) mô tả cùng cơ chế. Không tìm thấy trang tiếng Việt. Partner Center (đọc JSON api_meta): `gmv_max_ad_fee_amount` = "A percentage
deducted from your net sales per order for GMV Max (net sales performance goal) advertising" → **chính là trường Hubsell đã có cột** (`feeGmvMax`).
`cps_shop_ads_commission_tax_amount` = thuế trên phí này; bản kê ước tính (202507) nay đã có cả hai trường.

**Đính chính mục 13:** khoản trừ trong đơn KHÔNG phải "nạp tiền quảng cáo từ tiền hàng"; là phí theo đơn, đơn hủy thật sự không tốn tiền.
Câu "đơn hủy không bị trừ ≠ được hoàn" chỉ đúng với chiến dịch Doanh thu gộp (Gross Revenue).

**Đo prod 17/12 (SQL chỉ đọc, đơn tạo 30 ngày, không hoàn, doanh thu > 20.000):**
- Đã quyết toán: 686 đơn / 23 gian có phí, 13,37 tr; 564 / 684 đơn khớp 1,15 ÷ ROI (ROI làm tròn 0,1). Ước tính: 346 đơn / 10 gian, 3,09 tr, khớp 316.
- Chiến dịch NSO nhận ra được trong DB: `budget` = 99.999.999.900 (có chiến dịch 0) và chi phí = doanh thu ÷ ROI mục tiêu đúng tới 2 số lẻ.
  56 chiến dịch / 19 gian có ngân sách kiểu này và có chi phí, 29 cái khớp ROI tuyệt đối, 11 đang chạy. ⚠️ Ngân sách chỉ là dấu hiệu gián tiếp, chưa có trường `optimization_goal` từ API.
- `cost` Marketing API của chiến dịch NSO là số CHƯA thuế, tính trên đơn ĐẶT: gian uc8sc 106 đơn trong báo cáo, mới 66 đơn bị trừ phí.

**Hubsell đang đúng:** phí trong từng đơn, lợi nhuận đơn, tiền về ví — đủ và đúng cột; hòa vốn cộng ngược đúng khoản này.

**Hubsell đang lệch:**
1. **Chi phí quảng cáo** (`services/ads-spend.ts`, vào Dòng tiền / Tổng quan / Lãi Lỗ): AdSpend gồm cả `cost` của chiến dịch NSO rồi mới trừ phí đã thu trong đơn.
   Phần của đơn hủy (TikTok trả lại) và đơn chưa có bản kê vẫn bị tính là tiền tự nạp, còn cộng thêm thuế GTGT 10 % → chi phí CAO hơn thật. Ngược chiều: phí trong đơn đã gồm 15 % mà
   `adsChargedInOrderIncludesVat("TIKTOK")` = false → trừ dư ~13 % khoản phí. uc8sc: 2,77 tr − 1,95 tr = thừa ~0,8 tr, +10 % thuế ≈ 0,9 tr / 30 ngày.
2. **Gian biopv, xmabs:** bản kê ước tính ghi lần cuối 03/12 chưa có trường riêng → NSO nằm trong `feeOther` (23,2 % = 1,15 ÷ 6,5 + 5,5 % Voucher Xtra) → không trừ khỏi AdSpend, quảng cáo bị tính HAI lần.
   biopv: 247 đơn, Phí khác 35,8 tr (ước ~27 tr là NSO), AdSpend 68,8 tr. Gian không có đơn mới từ 02/12. Bản kê ghi từ sau đó (uc8sc, h1ugb, kc9xh) vào đúng cột.
3. **Lời khuyên chiến dịch** (`campaign-advice.ts`): chia cho ngân sách 99,9 tỷ → "tiêu khoảng 0 % ngân sách" → kết luận "Mục tiêu đang ghìm phân phối, giảm ROI mục tiêu" / "TikTok không phân phối".
   11 chiến dịch đang chạy: 2 target_binding, 1 target_watching, 2 no_delivery, 2 losing, 2 healthy, 1 learning, 1 trống.
4. **So với hòa vốn:** NSO ROI 8 thì tiền mất như ROI 6,96 (8 ÷ 1,15) → mục tiêu phải ≥ hòa vốn × 1,15 mới không lỗ. Hubsell so thẳng. Hòa vốn của mình lại đang phạt tỷ lệ hủy, mà NSO đơn hủy không tốn tiền.
5. Nhãn: Seller Center nay ghi "Phí tối ưu hóa doanh số thuần (NSO)", Hubsell ghi "Chi phí GMV Max trừ trong đơn".

> ⚠️ Đề xuất dưới đây đã được kiểm lại và thay bằng mục 17 (a và cách nhận diện bằng ngân sách đều sai).

**Đề xuất (cũ):** (a) thử một lệnh đọc API lấy mục tiêu tối ưu của chiến dịch thay cho nhận diện bằng ngân sách; (b) chiến dịch NSO KHÔNG vào AdSpend, chỉ lấy phí trong đơn;
(c) lời khuyên NSO bỏ phần ngân sách, so hòa vốn × 1,15 không phạt đơn hủy; (d) đổi nhãn + tooltip. Mô phỏng trước / sau từng gian, từng chiến dịch rồi mới push. Không đụng công thức của chiến dịch thường.

**Chưa kiểm:** mức 15 % gồm những thuế gì; Hubsell đổi ROI qua API với chiến dịch NSO có chạy không; câu gom phí NSO ↔ AdSpend cho cả 23 gian (hai lần quá giờ, không chạy lại).

## 17. SỬA CHIẾN DỊCH THU PHÍ THEO ĐƠN — thiết kế + đo 17/12/2026 tối (anh: "suy luận kỹ lại… như một senior cấu trúc") — PUSH 17/12/2026

**Ba điều mục 16 đề xuất mà số thật bác bỏ:**
- Nhận diện bằng ngân sách 99.999.999.900: SAI một mình. 83 chiến dịch có ngân sách đó, 20 cái có ngày tiêu tiền mà 0 đơn (gian hhm77 mục tiêu 15, không đồng phí nào trong đơn) = chiến dịch thường. Làm theo là xóa mất chi phí thật.
- Đọc cờ từ API: KHÔNG có. Tài liệu `/campaign/gmv_max/info/` chỉ khai báo `optimization_goal` = VALUE (Gross revenue); báo cáo không có chỉ số nào về mục tiêu. `net_cost` = số tiêu trừ tín dụng / coupon, không liên quan.
- `cost` gồm cả đơn hủy: ĐÚNG, kiểm bằng số: h1ugb 18 đơn trong báo cáo = 12 đơn bị trừ phí + 6 đơn hủy; 5 gian khác không đơn hủy nào bị trừ phí.

**Nhận diện** (`per-order-billing.ts`, thuần): ngân sách không giới hạn + có ROI mục tiêu + không ngày nào tiêu tiền mà 0 đơn + từ 2 ngày và từ nửa số ngày có doanh thu ÷ chi phí lệch ROI mục tiêu (hiện tại hoặc ngay trước) ≤ 0,5 %.
Thử ngược: 6.662 chiến dịch có ngân sách thường chỉ 2 cái khớp hai dấu hiệu về số, đều mới 1 ngày. Kết quả có ba giá trị: đúng / sai / chưa đủ căn cứ (giữ cờ cũ vì mục tiêu này không đổi được sau khi tạo).

**Dữ liệu:** `AdsCampaign.perOrderBilling` + `AdSpend.inOrderAmount` (migration `20261217220000`, hai cột có DEFAULT, tức thì). `AdSpend.amount` giữ nguyên số sàn báo. Lượt đồng bộ tự nhận diện, tự sửa cả ngày cũ khi cờ đổi.

**Công thức** (`summarizeAdsSpend`, dùng chung Dòng tiền / Tổng quan / Lãi Lỗ / Trợ lý): ngoài đơn = (số sàn báo − inOrderAmount) − phần trừ trong đơn VƯỢT inOrderAmount × 1,15. Chưa nhận diện được → inOrderAmount = 0 → đúng phép cũ.

**Vì sao hợp mô hình lớn:** không đụng sổ cái đơn, không tăng `LEDGER_FORMULA_VERSION` (không tính lại dòng nào); không thêm lệnh gọi TikTok; báo cáo vẫn chỉ đọc một bảng theo ngày; câu gom lúc đồng bộ thay câu cũ, không thêm câu; gian không có chiến dịch loại này không chạm thêm DB.

**Quảng cáo:** hòa vốn, biên lãi của mọi chiến dịch KHÔNG đổi (không sửa `tiktok-breakeven.ts` hay sổ). Chỉ chiến dịch thu theo đơn có mức riêng = hòa vốn × 1,15 × tỷ lệ đơn không hủy, chỉ hai kết luận lỗ / lãi, không khuyên hạ ROI hay tăng ngân sách.
Chiến dịch thường để ngân sách không giới hạn: hết báo "tiêu 0 % ngân sách". Chi tiết đơn tách hai dòng "Phí tối ưu hóa doanh số thuần (NSO)" và "Voucher GMV Max".

**Mô phỏng prod 30 ngày** (SQL chỉ đọc, đúng công thức mới, gồm thuế 10 %): 29 chiến dịch / 11 gian được nhận diện, 9 đang chạy. Cột Chi phí: biopv 75,63 tr → 0,10 tr; uc8sc −0,50 tr; b9qpf −0,40 tr; h1ugb −0,19 tr; zh5t8 −0,08 tr; 92ek9 −0,05 tr; kc9xh **+1,14 tr** (trước đây phần thuế 15 % và phí theo đơn bị cấn nhầm vào quảng cáo tự nạp); còn lại ≈ 0. Mọi gian khác không đổi.

**Kiểm:** 15 test luật + 5 test công thức + 4 test chạy trọn đồng bộ trên DB dev (TikTok giả); tsc hai bên sạch; soi màn Dòng tiền + Quảng cáo TikTok trên local, số khớp tính tay. Chưa chạy với TikTok thật.

**Lên prod:** migration tự áp → gian đang đồng bộ tự sửa ở lượt kế. Gian đã ngừng tiêu quảng cáo (biopv từ 03/12) không tự sửa → `npx tsx scripts/tiktok-per-order-billing.ts` (xem trước) rồi `--apply`.

**Còn hở, chấp nhận:** chiến dịch mới khớp 1 ngày, hoặc khách đổi ROI nhiều lần trước khi có bản này → chưa nhận diện, giữ phép cũ. Đơn vừa đặt chưa có bản kê ước tính thì phí chưa hiện, như mọi phí khác của đơn.

### 17.1 ★ Voucher GMV Max đang bị cấn vào tiền quảng cáo — ĐÃ SỬA ở mục 18

Trang "About GMV Max Coupon" (12/2026): "Coupon costs are charged separately from ad spend" → voucher KHÔNG nằm trong chi phí quảng cáo. `ads-spend.ts` vẫn lấy cả voucher đi trừ → chi phí quảng cáo THẤP hơn thật.
Prod 30 ngày: 40 gian có quảng cáo, **≈ 62,7 tr** (uvucz 16,6 tr trên 53,2 tr; kiasr 8,8 / 32,0; lxz20 8,2 / 42,6). Anh chốt 01/11 "lệch nhỏ, không sửa", mở lại khi voucher lớn + có tài liệu; nay đủ cả hai.
Sửa thì cần cột `feeGmvMaxVoucher` trên `order_ledger` (cột con, không đổi công thức cũ → không tăng phiên bản; bù số cũ bằng UPDATE theo lô). Hòa vốn quảng cáo cũng đang cộng ngược voucher như tiền quảng cáo → là lát riêng, phải mô phỏng từng chiến dịch.

## 18. VOUCHER GMV MAX THÔI CẤN VÀO TIỀN QUẢNG CÁO + tách cột ở Lãi/Lỗ — 17/12/2026 đêm (anh: "Sửa luôn voucher") — PUSH 17/12/2026

**Căn cứ:** trang "About GMV Max Coupon" (12/2026): "Coupon costs are charged separately from ad spend". Khớp ca 69Minh Đương 20/10: hóa đơn tài khoản quảng cáo 9,7 tr = chi phí chiến dịch, không gồm voucher.

**Sửa:** `adsChargedInOrder` = feeGmvMax − voucher − nạp ví Shopee; cột con `order_ledger.feeGmvMaxVoucher` (không tăng phiên bản công thức: không cột cũ nào đổi).
Migration `20261217230000` chỉ thêm cột (khóa ngắn, có thử lại). Số cũ (prod 17/12: 53.406 đơn) bù bằng `backend/scripts/ledger-gmv-voucher-backfill.ts --apply` SAU khi deploy, theo lô có nghỉ: để trong migration thì chạy quá 10 giây, dịch vụ deploy sau dính P1002.
Bản kê đồng bộ trước 31/10/2026 và chưa đồng bộ lại không tách voucher → kỳ cũ giữ số cũ.

**Lãi/Lỗ thực hiện, tab TikTok:** trước có cột gộp "Chi phí GMV Max trừ trong đơn" + cột con "Trong đó: Voucher GMV Max". Nay là hai cột độc lập đúng tên Seller Center: "Phí tối ưu hóa doanh số thuần (NSO)" và "Voucher GMV Max" (bảng + Excel). Tổng phí, lợi nhuận đơn không đổi.

**Mô phỏng prod 30 ngày, gộp cả mục 17** (cột Chi phí, gồm thuế 10 %): 144 gian TikTok có quảng cáo, 34 gian đổi. **28 gian tăng, +65,7 tr**; 6 gian giảm, −76,7 tr (biopv −75,5). Tăng nhiều nhất: uvucz 39,8 → 58,1 tr; lxz20 36,1 → 45,1; kiasr 26,6 → 34,8; kc9xh 42,5 → 46,2; 26e0i 24,3 → 27,4; clays 36,3 → 39,3.

**Kiểm:** test worker ghi cột mới, hai câu bóc theo gian; script bù chạy thử trên DB dev; cả bộ backend 7 ca đỏ đều đỏ sẵn trên bản gốc; soi màn Lãi/Lỗ trên local.

### 18.1 ROI hòa vốn vẫn cộng ngược voucher như tiền quảng cáo — ĐÃ SỬA ở mục 19 (số dưới đây đo ở mức gian, trước khi sửa)
Hòa vốn = 1 ÷ biên lãi trước quảng cáo, mà "trước quảng cáo" đang cộng lại cả voucher → hòa vốn THẤP hơn thật, Trợ lý quảng cáo lạc quan. Đo prod 60 ngày ở mức GIAN (câu theo từng chiến dịch quá giờ): 59 gian có voucher, 50 gian đang chạy quảng cáo, **23 gian hòa vốn tăng ≥ 5 %**, không gian nào sang lỗ sẵn.
Ví dụ: 1cel9 6,13 → 7,39; wckjf 11,36 → 13,68; z4ux9 4,99 → 5,73; kiasr 19,23 → 25,57 (5 chiến dịch đang tự loại video THẬT); lxz20 3,98 → 4,34.
15 chiến dịch đang tự loại video thật nằm ở các gian này → sửa là máy loại nhiều video hơn. Phải có lời anh + mô phỏng từng chiến dịch (cần cột voucher trên `order_line_ledger`).

## 19. ROI HÒA VỐN KHÔNG CÒN CỘNG NGƯỢC VOUCHER — 17/12/2026 đêm (anh: "Mô phỏng rồi sửa") — PUSH 17/12/2026

**Vì sao:** ROI của TikTok = doanh thu ÷ chi phí quảng cáo, mà voucher không nằm trong chi phí đó (mục 18) → voucher là chi phí của đơn như mọi phí khác, không được cộng ngược vào "lãi trước quảng cáo".

**Sửa:** câu gom hòa vốn (`ledgerTiktokBreakevenByGroup`) lấy `feeGmvMaxVoucher` ngay ở CTE "settled" vốn đã đọc `order_ledger`, chia về dòng theo `share`. Không thêm cột, không migration, không thêm phép nối. Đường duyệt mảng (lưới đỡ) sửa cùng: `BreakevenPnlRow.tiktok.adFee` = phí GMV Max trừ voucher.

**Mô phỏng prod từng chiến dịch TRƯỚC khi sửa** (đơn 60 ngày đã đối soát, chiến dịch đang chạy, ≥ 5 đơn, bỏ đơn thiếu giá vốn; chưa áp rào quà tặng): 51 gian có voucher, 105 chiến dịch.

| | Số chiến dịch |
|---|---|
| Đang có lãi trước quảng cáo | 101 |
| Hòa vốn tăng ≥ 5 % | 39 |
| Thành "lỗ sẵn" | 0 |
| ROI 7 ngày đang trên hòa vốn cũ, dưới hòa vốn mới | 1 |
| ROI mục tiêu đang trên hòa vốn cũ, dưới hòa vốn mới (sẽ có nhận định "Mục tiêu dưới hòa vốn") | 5 |
| **Đang tự loại video THẬT theo hòa vốn** | **7 — tăng nhiều nhất 3,33 → 3,38, còn lại ≤ 0,02** |

Lệch nhiều nhất: b46c8 18,98 → 32,37; kiasr 19,39 → 26,23; f5d64 17,31 → 23,23; hhm77 15,59 → 18,49; wrg75 5,97 → 7,05; 1cel9 5,56 → 6,64. Các chiến dịch tự loại thật ở những gian này dùng mức % mục tiêu, không dùng hòa vốn → lệnh loại không đổi.
5 chiến dịch mục tiêu rơi xuống dưới hòa vốn mới: 1cel9 (6,5 < 6,64), hhm77 × 2 (17 < 18,49; 16,6 < 18,32), xedfz (5 < 5,5), qaooa (10 < 11,11). Chúng có thể nhận chuông kết luận mới sau khi lên prod.

**Kiểm:** hai đường cộng (SQL / duyệt mảng) cùng kết quả với đơn có cả phí quảng cáo lẫn voucher, đơn nhiều dòng; test riêng khẳng định voucher không vào `adFee`.

## 20. LÊN PROD 17/12/2026 21:40 `80272bf0` (máy chủ + worker + web)
Hai script chạy 21:43–21:45: bù 53.428 dòng sổ; đánh dấu chiến dịch thu theo đơn ở 11 gian, số từng gian khớp đúng bản mô phỏng (kc9xh 46,27 tr sau cả hai phần). Sổ không còn dòng bẩn. Worker bản mới đã chạy lượt đồng bộ quảng cáo TikTok thật.
Anh chốt không cần kiểm tra lại — việc này đóng.
