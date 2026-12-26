# Hubsell HQ — mục "Sức khỏe" (radar sức chứa + timeline nâng cấp) — 12/09/2026

> **Trạng thái: ĐÃ CODE 12/09 khuya** (mục 7 ghi những gì khác thiết kế). Mở tại HQ → Sức khỏe (`/admin/health`, lá quyền `hq.health`, preset Kỹ thuật + Quản lý).

Anh Trung chốt 12/09 khuya: *"Làm hẳn một mục Sức khỏe: theo dõi user, gian
hàng, từ đó gợi ý phải làm gì, nâng cấp cái gì. Tất cả những gì em biết và phải
nhìn thấy trong tương lai để cảnh báo kịp thời. Nó là timeline luôn. Bao gồm cả
nâng cấp gói CPU."* Lý do: *"làm sao tự nhiên anh nhớ được việc shop lên hơn
1.000 gian mà nâng cấp"* — việc nhớ phải là của hệ thống.

---

## 1. Mục tiêu

| # | Mục tiêu | Cụ thể |
|---|---|---|
| S1 | Nhìn MỘT trang biết Hubsell đang ở đâu trên đường tăng trưởng | KPI hôm nay + mốc kế tiếp + ngày dự báo chạm |
| S2 | Hệ thống báo TRƯỚC khi nghẽn, không đợi seller kêu | chuông HQ + email khi chạm mốc, dự báo chạm trong 14 ngày, hoặc dấu hiệu quá tải |
| S3 | Mỗi mốc kèm việc phải làm + gói phải nâng + chi phí ước | checklist tick được, trạng thái lưu DB |
| S4 | Một nguồn cấu hình mốc/ngưỡng | `backend/src/config/capacity-plan.ts` (như `ads-cadence.ts`) |
| S5 | Không tốn tài nguyên | snapshot mỗi giờ, dấu hiệu mỗi 10', truy vấn đếm có index, không quét bảng lớn |

## 2. Ba lớp số liệu (collector `services/platform-health.ts`)

### 2.1 Tăng trưởng (GROWTH)
- Chủ shop: tổng, hoạt động 30 ngày (có đơn), mới 7 ngày.
- Gian ACTIVE theo sàn (Shopee/Lazada/TikTok/Offline); gian **đang chạy ads** (có
  campaign `ongoing`); gian DISCONNECTED (tổng) + gian MỚI rớt 24h **tách theo lý do**
  (`channelsDisconnected24hDetail`, 07/11/2026: sàn từ chối / hết hạn ủy quyền / chưa ghi lý do /
  khách ngắt tay / khách xóa tài khoản — cột `Channel.disconnectReason` ghi tại nguồn ở mọi
  đường hạ gian, `integrations/channel-disconnect.ts`; dòng cũ suy từ User.deletedAt /
  authLostReason / hạn ủy quyền ≤ lúc ngắt).
- **Gian Shopee nối app Hubsell Ads** (`channelsHubsellAds`, 19/10/2026): ChannelAppAuth
  HUBSELL_ADS ACTIVE của gian Shopee ACTIVE không ngủ đông — MẪU SỐ QUOTA Ads API (quota
  tính theo app). Lưu cột `adsShops` trên snapshot để dự báo; là đại lượng `shopeeAdsShops`
  của chuỗi mốc **quota Ads Đ2/Đ3/Đ4** (`ADS_QUOTA_MILESTONES`, docs/ADS-NHIP-CANH-BAO.md
  13.5) — thẻ riêng "Quota Ads Shopee" dưới timeline, cùng khuôn tick "đã làm".
- Đơn: tổng, đơn/ngày trung bình 7 ngày, đỉnh ngày trong 30 ngày.
- Webhook/ngày (Shopee log 7 ngày ÷ 7).

### 2.2 Vận hành worker (WORKER)
- Gian **trễ hạn quét nhanh** > 15' và > 60' (nextFastSyncAt quá hạn, không bị khóa).
- Gian trễ xung ads > 2× nhịp.
- Hàng đợi webhook Shopee/MISA: số PENDING, tuổi job cũ nhất; StockPushJob pending;
  DeliveryTrackingTask quá hạn — **chỉ đếm khi `DELIVERY_FAIL_FEATURE` bật** (16/10/2026: tính năng
  Cứu đơn ẩn từ 12/10, worker không nhặt vé nên 2.410 vé cũ nằm "quá hạn" mãi → HQ báo vàng oan;
  nay dòng ghi "cứu đơn đang ẩn", số cũ trong ảnh chụp không làm vàng).
- Cầu dao app (ApiThrottleState đang paused), số lần trip 24h.
- Gian `syncFailCount ≥ 3` (sàn trễ đồng bộ), ủy quyền Hubsell Ads DISCONNECTED.
- **Mốc nước quét đơn** (15/10/2026, lát 3.6 giai đoạn 3): số gian có mốc / đang quét, gian đang vét dở
  (`ordersCatchupBeforeAt` khác NULL = lượt trước chạm trần trang), gian có mốc cũ hơn 90' / 6 giờ
  (`watermarkLagWarnMin` / `watermarkLagCritMin`, tự chọn), gian trễ nhất. Dấu hiệu `worker.watermark`
  vàng khi có gian vét dở hoặc quá 90', đỏ khi quá 6 giờ. Thẻ "Worker" ở KPI đầu trang cũng ghi tóm tắt.
  **Gian ngủ đông** (`hibernatedAt` khác NULL, `GOI-NGU-DONG-GIAN-HET-HAN.md`) bị worker bỏ qua nên mốc
  đứng yên: từ 16/10/2026 KHÔNG tính vào x/y lẫn gian trễ, chỉ in "· N ngủ đông (không tính)" (hôm 16/10
  4 gian dùng thử ngủ đông đúng luật làm HQ báo vàng "RUXI 233'").

### 2.3 Hạ tầng (INFRA)
- DB: `pg_database_size` (MB), 5 bảng lớn nhất, số kết nối đang mở / `max_connections`.
- Tiến trình: RSS/heap (MB), uptime, `HUBSELL_ROLE`, phiên bản deploy (git sha nếu có).
- **Gói đang dùng** khai trong `capacity-plan.ts` (anh sửa khi nâng): Render web
  Free 512MB / Supabase Free 500MB DB, 60 kết nối… → tính **% gói** cho DB, RAM,
  kết nối. Không đoán gói qua API (Render không lộ), khai tay là nguồn sự thật.
- **Kho video đóng hàng (R2)** (26/11/2026): dấu hiệu `infra.r2` + thẻ chi tiết. Số do worker dọn video ghi mỗi 6 giờ vào
  `maintenance_jobs` (khóa `pack-storage-health`); HQ chỉ đọc một dòng. Đỏ khi worker dọn ngừng / chạy bóng lúc cổng mở / có video
  quá hạn chưa xóa. R2 không có trần dung lượng — thẻ hiện tiền ước, không đọc được thẻ thanh toán Cloudflare. Luật xếp mức + giới
  hạn: `docs/VIDEO-DONG-HANG-THIET-KE.md` mục 36; mã `services/pack-video/storage-health.ts`.

Lưu `platform_health_snapshots` mỗi giờ (JSON metrics + vài cột số để vẽ nhanh),
giữ 90 ngày (log-cleanup dọn).

## 3. Timeline mốc (config `capacity-plan.ts`)

Mỗi mốc: `key`, tên, **điều kiện chạm** (bất kỳ một trong các ngưỡng), **việc phải
làm** (checklist), **nâng gói** (tên gói + chi phí ước/tháng), ghi chú kỹ thuật.
Trạng thái mốc lưu `platform_capacity_milestones` {reachedAt, doneAt, doneBy}.

| Mốc | Chạm khi (một trong) | Nâng gói | Việc phải làm |
|---|---|---|---|
| **M0 Khởi động** (nay) | — | Render Free web, Supabase Free | ISV duyệt; 2 ticket quota; gỡ liên kết trùng ở nick test (giữ admin@hubsell.vn) |
| **M1 20 gian / 500 đơn-ngày** | gian ≥ 20 **hoặc đơn/ngày ≥ 500** hoặc chủ shop ≥ 50 hoặc DB ≥ 60% gói | Render Starter web ($7) + **Background Worker** Starter ($7) + Supabase Pro ($25) | HUBSELL_ROLE=worker/web; `connection_limit` trong DATABASE_URL; bật backup hàng ngày Supabase; đặt ADS_APP_QPS theo số Shopee trả lời |
| **M2 100 gian / 2.000 đơn/ngày** | gian ≥ 100 hoặc đơn/ngày ≥ 2.000 hoặc RAM ≥ 80% | Worker Standard 2GB ($25) | AUTO_SYNC_CONCURRENCY 6; upsert perf ads theo lô; webhook Lazada vào hàng đợi; cảnh báo vận hành ra email/Telegram; rà index Order/OrderItem |
| **M3 500 gian / 10.000 đơn/ngày** | gian ≥ 500 hoặc đơn/ngày ≥ 10.000 hoặc kết nối ≥ 80% hoặc DB ≥ 70% | Supabase compute Small→Medium (+$60…), web Standard | 2 worker instance (bucket/breaker qua DB đã sẵn); retention đơn 1 năm + rollup tháng; log cleanup 7 ngày; Redis (Render Key Value) cho token bucket toàn cục |
| **M4 1.000 gian / 30.000 đơn/ngày** | gian ≥ 1.000 hoặc đơn/ngày ≥ 30.000 | Supabase Team + read replica; worker Pro | Báo cáo/P&L đọc từ replica; queue riêng (pg-boss) thay setInterval; SLA + người trực; Lazada ads có điều kiện nếu quota không nâng |
| **M5 5.000 gian / 100.000 đơn-ngày** | gian ≥ 5.000 hoặc đơn/ngày ≥ 100.000 | Multi-instance web + worker theo sàn | Tách worker theo sàn/tenant; giám sát APM; rate limit theo tenant |
| **M6 10.000 gian / 300.000 đơn-ngày** | gian ≥ 10.000 hoặc đơn/ngày ≥ 300.000 | DB đọc/ghi tách, Postgres partition theo tháng | Kiến trúc lại đơn/kho theo shard; SRE trực 24/7 |

Con số chi phí là giá niêm yết Render/Supabase 09/2026, ghi trong config để sửa.

**Nguyên tắc (anh Trung 12/09): mọi mốc chạm khi GIAN hoặc ĐƠN/NGÀY tới ngưỡng — một
khách vài nghìn đơn/ngày với ít gian vẫn kéo hệ thống lên đúng mốc. Chạm mốc cao
thì các mốc thấp coi như đã chạm.**

**Dự báo ngày chạm:** hồi quy tuyến tính 30 snapshot ngày gần nhất (gian, chủ
shop, đơn/ngày, DB MB) → ETA cho từng điều kiện của mốc kế tiếp; lấy ETA sớm
nhất. Ít hơn 7 điểm dữ liệu → "chưa đủ dữ liệu".

## 4. Cảnh báo (worker `workers/health-watch.ts`)

| Loại | Nhịp | Điều kiện | Kênh |
|---|---|---|---|
| Chạm mốc | mỗi giờ | mốc kế tiếp thỏa điều kiện, chưa có reachedAt | chuông HQ (mọi platform admin) + email |
| Sắp chạm | mỗi ngày 08:00 | ETA ≤ 14 ngày | chuông + email (1 lần/mốc/tuần) |
| Quá tải worker | mỗi 10' | trễ >15' ≥ 5% gian hoặc ≥ 20 gian; webhook pending ≥ 200 hoặc job cũ nhất > 30'; cầu dao đang đóng | chuông + email (dedupe 6h) |
| Hạ tầng | mỗi giờ | DB ≥ 80% gói, RAM ≥ 85%, kết nối ≥ 80% | chuông + email (dedupe 24h) |
| Token/ủy quyền | mỗi giờ | gian DISCONNECTED tăng ≥ 3 trong 24h | chuông |

**Chỉnh ngưỡng 28/09/2026 (anh Trung: "sao nhanh vượt ngưỡng vậy", kiểm log prod):**
- Dấu hiệu *Gian rớt kết nối* trước đếm TỔNG gian DISCONNECTED (4 gian rớt lâu
  ngày khách chưa nối lại) → vàng mãi. Nay đếm gian MỚI rớt trong 24h
  (`disconnectedAt`) theo đúng `disconnectedDelta24h = 3`; gian ACTIVE lỗi ≥3
  nhịp vẫn vàng (việc thật, VD KYC Shopee).
  - **07/11/2026 (kiểm prod theo ảnh anh gửi):** số "mới rớt 24h" gộp cả gian bị hạ vì
    **khách tự xóa tài khoản** (`services/account-deletion.ts` hạ mọi gian của chủ shop
    trong một `updateMany` → nhiều gian cùng một mốc `disconnectedAt`) và gian khách
    ngắt tay. Ca 07/11: 2 gian TikTok rớt cùng mili-giây 18:28:36 UTC = một khách đăng
    ký, nối gian, kéo 183 đơn rồi xóa tài khoản sau 35 phút; cộng TORANO (ca 06/11)
    = 3 → vàng, dù 0 gian hỏng token. "N Hubsell Ads rớt" là lũy kế không cửa sổ thời
    gian (7 gian từ 03/10–27/10), không kéo màu thẻ.
  - **ĐÃ LÀM 07/11 chiều (anh chốt: "tách lý do đi để anh phân loại, đỡ phải hỏi lại"):**
    cột `Channel.disconnectReason` ghi TẠI NGUỒN ở 8 đường hạ gian (ACCOUNT_DELETED /
    MANUAL / AUTH_EXPIRED / AUTH_REVOKED, `integrations/channel-disconnect.ts`), nối lại → null;
    thẻ in "N mới rớt 24h: 1 hết hạn ủy quyền (TORANO · TIKTOK) · 2 khách xóa tài khoản (…)"
    và chỉ nhóm PHÍA SÀN (sàn từ chối / hết hạn / dòng cũ chưa ghi) so với
    `disconnectedDelta24h`; Hubsell Ads in "x rớt 24h (tổng y)" thay vì một số lũy kế. Ảnh
    chụp cũ không có detail → đếm tất như trước. Docs THOI-HAN-UY-QUYEN-SAN mục 8.
- Dấu hiệu *Cầu dao*: đỏ khi đang đóng (giữ); vàng khi đóng liên tiếp ≥
  `breakerTripsWarn24h = 3` (trước: >0 — một lần 429 lẻ của sàn cũng vàng).
- Gốc của dải đỏ 28/09 không phải ngưỡng mà là cầu dao Ads coi HTTP 429 lẻ trên
  1 gian là trần app → sửa ở docs/ADS-NHIP-CANH-BAO.md Tầng C mục 2.

**Chỉnh dấu hiệu RAM 29/09/2026 (anh Trung: "RAM có vẻ hơi tốn, mới có vài người dùng"):**
- Đo prod 14:56–15:00: RSS 375 → 320 MB trong 2 phút, heap đang dùng chỉ 64/368 MB.
  RSS là mức đỉnh hệ điều hành còn giữ sau request nặng, không tăng theo số khách.
- Dấu hiệu *RAM tiến trình* nay vàng/đỏ theo **% heap** (`heapPctWarn = 70`,
  `heapPctCrit = 85`, mặc định tự chọn, cùng số với lib/memory-watch.ts); RSS chỉ
  kéo lên **đỏ** khi ≥ `ramPctCrit = 85` % gói (sát trần thì Render khởi động lại).
  Bỏ mức vàng theo RSS (`ramPctWarn`). Hàm `ramLevel()` có test.
- Thẻ KPI hiện heap đang dùng làm số chính, RSS + % gói ở dòng phụ.
- Điều kiện mốc M2 "RAM ≥ 80%" GIỮ theo RSS (chưa đổi).

## 19/10/2026 — M2 chạm theo số đếm, đánh giá có cần nâng gói không (anh Trung CHỐT 19/10 ~15:30: GIỮ Worker Starter, KHÔNG đặt AUTO_SYNC_CONCURRENCY=6, nâng khi đủ điều kiện dưới)

**Chạm:** 106 gian ≥ 100 **và** 3.019 đơn/ngày (7 ngày) ≥ 2.000 — cả hai điều kiện đếm. Nâng gói M2 = Worker Standard 2 GB (25 USD, thay Starter 7 USD).

**Tải thật (đọc prod 19/10 15:00, SQL `platform_health_snapshots` — ảnh chụp do worker chụp nên RAM là RAM worker):**

| Chỉ số | Số | Ngưỡng nâng |
|---|---|---|
| RSS worker | 197–254 MB bình thường, 335 MB (65 %) ngay sau deploy 14:52 | ≥ 80 % = 410 MB ở ảnh chụp bình thường |
| Heap worker | 65–104 / 368 MB | 85 % |
| DB | 1.333 MB / 8 GB = 16 % | 60–70 % |
| Mốc nước quét đơn | 91/94 gian tươi; 2 gian trễ vì lỗi mã (DONG-BO-GIAI-DOAN-3 mục 2.8), 1 gian mới | — |
| Worker | "Đúng nhịp", overdueFast 0 | — |

**Kết luận đề xuất:** mốc đếm chạm là lúc **rà**, không phải lúc **mua**. Mọi thước đo sức chứa còn dưới một nửa → **chưa nâng Worker Standard**, **chưa đặt `AUTO_SYNC_CONCURRENCY=6`** (2 gian TikTok chiếm luồng là do lỗi đọc lại 2.500 đơn mỗi lượt, sửa xong thì nhẹ hơn; tăng luồng trên 512 MB chỉ tăng RAM + lệnh sàn). Nâng khi: RSS worker ≥ 80 % ở ảnh chụp bình thường (không phải lúc khởi động), hoặc ≥ 5 gian mốc nước quá 90' mà không gian nào lỗi token/sàn, hoặc overdueFast tăng. Ba việc checklist M2 còn lại (upsert ads theo lô, webhook Lazada vào hàng đợi bền, rà index Order/OrderItem) vẫn đáng làm khi rảnh — không tốn tiền. Ghi chú DB: tăng ~400 MB trong 13 giờ 19/10 (921 → 1.333 MB) là do 3 gian lớn mới nối nạp 90 ngày (Siêu Thị 8686 18/10, KTNstore + TOVO 21 19/10), không phải rò.

- Kèm: anh đặt env `MALLOC_ARENA_MAX=2` trên Render web để giảm phân mảnh; so RSS
  sau ~1 ngày chạy với mức 320–375 MB.

Chuông dùng `notify()` sẵn có (type `platform-health`, dedupe 24h theo title);
email qua `lib/mailer.ts` tới email của mọi user `isPlatformAdmin` (+ env
`HQ_ALERT_EMAILS` nếu muốn thêm).

## 21/10/2026 — Anh đã nâng Worker Standard 2 GB; rà 4 việc checklist M2

Anh tự nâng gói trên Render trưa 21/10 (sau 2 lần OOM worker, PROGRESS.md phiên 21/10 trưa). Checklist M2 (`capacity-plan.ts`) rà lại:

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `AUTO_SYNC_CONCURRENCY=6` trên worker | **Anh đặt tay** trên Render (env) | Code đọc env, mặc định 3 (`workers/order-auto-sync.ts`). Đặt cùng lúc với `NODE_HEAP_MB=1536` — cờ heap trong `npm start` KHÔNG tự theo gói, thiếu là worker 2 GB vẫn chết ở heap 320 MB (docs/DEPLOY-RENDER-SUPABASE.md 2c). |
| Upsert hiệu suất ads theo lô | **Xong 21/10** | `integrations/ads-perf-batch.ts`: gom dòng (chiến dịch, ngày) rồi ghi MỘT câu `INSERT … SELECT FROM unnest(mảng) … ON CONFLICT DO UPDATE` mỗi lô ≤ 1.000 dòng; nối vào Shopee (`shopee/ads-campaigns.ts`, mỗi lô 100 chiến dịch sàn trả), TikTok (`tiktok-ads/sync.ts`, cả cửa sổ), Lazada (`lazada/ads-campaigns.ts`, mỗi trang report). Chỉ đè cột sàn có số (TikTok không có impression/clicks → giữ nguyên), cùng khóa lặp trong lô thì dòng sau thắng — y nghĩa upsert từng dòng cũ. Gian 100 chiến dịch × 30 ngày: 3.000 lượt đi-về Supabase → 3 câu. |
| Webhook Lazada vào hàng đợi bền | **Xong 01/10** | `routes/webhooks.ts` ghi `webhook_events` + xếp việc trong một giao dịch rồi ack (docs/HANG-DOI-BEN.md); test `lazada-webhook-queue.test.ts`. |
| Rà index Order(channelId, createdAt), OrderItem(orderId) | **Đã có** | `schema.prisma`: Order có `@@index([channelId, createdAt])` (kèm `[channelId, isSettled]`, `[channelId, deliveredAt]`), OrderItem có `@@index([orderId])`. Không cần migration. |

## 31/10/2026 — M3 sắp chạm theo số đơn (HQ "≈4 ngày"): anh Trung CHỐT ĐỂ NGUYÊN, đợi chạm rồi đo lại — chạm mốc đơn/ngày KHÔNG phải lệnh mua

- Số HQ 31/10 21:11: M2, 182 gian, 234 chủ shop, 8.748 đơn/ngày (đỉnh 30 ngày 13.066, webhook 68.879/ngày), worker 155/155 đúng nhịp (trễ nhất 61'), webhook chờ 0, DB 4.104 MB (50 % Pro 8 GB, compute Small 2 GB), web heap 84 MB (23 % trần) / RSS 275 MB (54 % gói). Không dấu hiệu nào vàng.
- Anh hỏi "cứ ~15 nghìn đơn lại nâng?" → không: mốc là cấp số nhân 500 / 2.000 / 10.000 / 30.000 / 100.000 / 300.000, mỗi bậc ×3–5; tổng tiền 44 → 69 → ~164 → ~933 → ~1.333 → ~2.833 USD/tháng. M4 (Supabase Team + replica 599 USD) là bậc duy nhất chi phí trên mỗi đơn tăng — rà lại khi gần 20.000 đơn/ngày (có cần đúng gói Team hay chỉ replica).
- Anh hỏi "lên 10.000 có cần nâng không, hạ tầng chưa hết nhiều?" → không. Ngưỡng 10.000 là số tự chọn 12/09 để lên kế hoạch, không phải số đo. Ba món tiền M3 soi với số thật: compute Medium (60 USD) — kết nối chưa vàng, Disk IO thiếu hôm 28/10 là do mã; web Standard (25 USD) — RSS 54 %; Redis (10 USD) — chỉ cần khi 2 worker instance, mà worker đang đúng nhịp. Bằng chứng mốc dè dặt hơn thực tế ~1 bậc: M2 ghi Worker Standard, anh giữ Starter, vẫn chạy tới 8.748 đơn/ngày.
- Đồng hồ THẬT sẽ đuối trước RAM/CPU: (1) % dung lượng DB — tích lũy theo đơn, vàng 60 % = 4,9 GB, M3 70 % = 5,7 GB; retention đơn 1 năm + dọn log 7 ngày (việc mã M3) kéo giãn; (2) Disk IO budget compute Small (bùng rồi cạn → 502 như 28/10) — HQ CHƯA hiện, còn nợ mục "IO balance"; (3) % kết nối.
- Dự báo "≈4 ngày" là hồi quy tuyến tính 7 ngày trên đà 11/11; điều kiện mốc tính TB 7 ngày nên ngày sale đơn lẻ không chạm, sau 11/11 TB có thể tụt lại.
- **Anh chốt:** *"đợi khi nào nó chạm rồi đo lại sau. Tại vì bây giờ người trả phí không nhiều, mình đang phải nuôi hạ tầng là chính."* → KHÔNG sửa HQ (em có đề xuất tách "việc mã / việc tiền" trong M3 — anh để nguyên). Khi M3 chạm: làm phần mã trong checklist (2 worker claim vé, retention, log cleanup) + đo 3 đồng hồ trên rồi mới bàn tiền. Cùng luật với mục 19/10.

## 08/11/2026 — Rà HQ theo ảnh anh gửi (15:50 VN): M3 ĐÃ CHẠM từ 04/11 21:05 theo đơn/ngày; vàng Hàng đợi bền là nhịp TikTok 429 quen, vàng DB 68 %; đo 3 đồng hồ thật

Số HQ 15:50: 221 gian (TikTok 116 · Shopee 102 · Lazada 3), 272 chủ shop (+33 tuần này), **10.484 đơn/ngày** (đỉnh 30 ngày 15.016, webhook 79.684/ngày, hôm nay tới 15:55 đã 5.598 đơn), worker đúng nhịp 168/168 gian (trễ nhất 57', 48 ngủ đông), webhook Shopee chờ 0, cầu dao mở, hóa đơn 0 việc, kết nối 23/90 (26 %). Hai thẻ vàng + một dòng mốc:

**1. Hàng đợi bền vàng (153 chờ → lúc đo 150–170, 4 chạy, hộp thư đến 343 → 198, cũ nhất 4' → 1').** SQL prod 15:52–15:56 (chỉ đọc): việc cũ nhất chỉ ~1 phút, nhịp ra 186–556 việc / 5' suốt 1 giờ (không tắc), 0 retry / 0 lỗi; cả 4 slot đều Bella Look nhưng 2,2 s/việc (276 việc / 10'), gian chậm nhất là **Sỉ Nghi 85 Store 10,0 s/việc** (119 việc / 10'), GUMAX 4,4 s, Shop Nghi 85 5,6 s, Nghi Clothings85 5,7 s; gian còn lại 0,7–1,3 s. Render log worker 15:00–15:41: 23 dòng 429 `36009002`, 17 ở `returns/search`, 4 `cancellations/search`, 2 `statement_transactions`, nhịp gian xuống đáy 0,2/s. Vàng vì `waiting > 50` (crit mới cần ≥ 200 chờ hoặc cũ nhất ≥ 30'). **= cơ chế Bella Look 26/10 lặp lần 4, mức nhẹ, buổi chiều**: làn nhịp RAM theo gian hạ theo 429 của quét hoàn/hủy, việc webhook ngủ trong slot. Thuộc 5e đại tu lớp gọi sàn — CHỈ GHI NHẬN, không sửa, không restart (anh chốt 27/10). Không mất dữ liệu.

**2. Dung lượng DB 68 % (5.536 MB / 8.192).** Snapshot: 04/11 21:05 5.093 → 08/11 01:43 5.536 MB = **~138 MB / ngày** (chậm hơn 194–200 MB/ngày tuần trước). Mốc M3 70 % = 5.734 MB → còn ~200 MB ≈ **chạm 09–10/11**; đỏ 80 % = 6.554 MB ≈ 15/11 nếu giữ đà. Ổ Supabase 6,62 / 12 GB (DB 5,3 + WAL 1 + hệ 0,2), Spend Cap vẫn BẬT (ổ muốn tự nở lên 18 GB ở mốc 90 % phải tắt) — ⏳ anh quyết từ 06/11, chưa đổi.

**3. Mốc M3 "Đang ở"**: `platform_capacity_milestones` ghi `reachedAt` **04/11 21:05 VN** (đơn/ngày TB 7 ngày vượt 10.000; snapshot 04/11 21:05 opd=10.003), HQ hiện 4 ô checklist chưa tick. Theo anh chốt 31/10: chạm thì ĐO 3 đồng hồ thật trước khi bàn tiền:
- % dung lượng DB: 68 % (vàng; xem mục 2).
- **Disk IO balance (Supabase Settings → Infrastructure, đọc tooltip ảnh): 99 %** — suốt 01–07/11 đường đỏ sát 100 %. Kết luận cho dứt mâu thuẫn 04/11 vs 06/11 trong memory: **IO không cạn**, dòng "0 % cả tuần" 04/11 là đọc nhầm. Memory 62 %, ổ 55 %.
- % kết nối: 21–23 / 90 (23–26 %).
- Thêm một đồng hồ chưa có trong kế hoạch: **CPU compute DB** biểu đồ tuần theo ngày 55 % (01/11) → 75 → 80 → 75 → **~100 % (05/11)** → 75 → 67 % (07/11); thẻ hiện 95 %; bong bóng live 23 %, Observability 60 phút 10,4 % (chiều Chủ nhật). Chưa rõ biểu đồ tuần là trung bình hay đỉnh ngày — ghi lại để so các ngày sau, chưa kết luận.
- Bốn việc mã trong checklist M3 soi với luật 06/11 (không kéo việc giai đoạn 4 lên): "2 worker instance" = thêm instance Standard thứ hai (+25 USD, là tiền chứ không phải mã); "retention đơn 1 năm + rollup" và "log cleanup 7 ngày" = giai đoạn 4 Vòng đời dữ liệu của kiến trúc triệu đơn; "Redis" = tiền. → không còn "việc mã thuần" nào trong M3; **✅ ANH CHỐT 08/11 ~16:15: "Giữ nguyên, chờ DB 70%"** — không làm ô nào của checklist M3, không bàn tiền; mốc xem lại = khi % dung lượng DB chạm 70 % (≈ 09–10/11) thì đo lại 3 đồng hồ + RAM worker rồi báo anh. Tới lúc đó ĐỪNG nhắc M3 lại.

**Việc khác đã kiểm:** thẻ Gian rớt "1 mới rớt 24h: sàn từ chối / thu hồi" = **KhogiaydepHoaiAnh (TikTok)** `disconnectReason=AUTH_REVOKED` 11:49 VN 08/11, TikTok code 36004006 "authorization is cancelled" = chủ shop tự hủy ủy quyền trên TikTok; gian Shopee cùng chủ vẫn ACTIVE, mốc nước 15:54 — cột lý do ghi tại nguồn (3441334d) chạy đúng ca đầu tiên. **RAM worker** (snapshot vai worker): RSS 240 MB (07/11 00:36) → 616 (13:42) → **1.008 MB** (08/11 01:43, uptime 24 h), heap 339 / 1.584 MB (21 %) — 49 % gói 2 GB, dưới điều kiện nâng 80 % (19/10) nhưng đà leo trong 1 ngày đáng theo dõi; `CURRENT_INFRA` còn ghi worker Starter 512 MB nên snapshot tính `ramPct=197` sai → **đã sửa 08/11**: workerPlan Standard 2 GB, `workerRamMb: 2048`, `monthlyUsd: 62`.

## 20/11/2026 tối — HQ đỏ "Dung lượng DB 80 %": anh hỏi có cần lên M3 không + đã trả tiền Supabase / Render ngày nào (CHỈ ĐO, chưa sửa gì, chưa đổi cài đặt nào)

**1. Số đo (Supabase Settings → Infrastructure + SQL chỉ đọc, 20/11 tối).**
- Database **6.584 MB** → HQ chia cho `CURRENT_INFRA.dbSizeMb = 8.192` (8 GB kèm gói Pro) = **80 %**, đúng ngưỡng đỏ `dbPctCrit`. Ổ THẬT đã cấp **12 GB**, đang dùng **7,65 GB = 64 %** (database 6,3 + WAL 1,0 + hệ thống 0,2).
- Đà tăng theo `platform_health_snapshots`: 08/11 5.645 → 19/11 6.517 MB = **~79 MB / ngày**; riêng 14/11 → 19/11 **~55 MB / ngày** (06/11 là ~200, 08/11 là ~138). Cùng kỳ đơn / ngày (TB 7 ngày) 10.524 (07/11) → **5.686** (19/11), gian 218 → 275. Chưa tìm vì sao đơn / ngày giảm gần một nửa.
- Ba đồng hồ 31/10: **Disk IO balance 98 %** (đường sát 100 % cả tuần 13–19/11) · **kết nối 22 / 90 (24 %)** · Memory 62 %. CPU compute: live 20 %; biểu đồ tuần theo ngày ~55 → 62 → 55 → **~97 % (một ngày, khoảng 16/11)** → 55 → 72 → 63 %; thẻ ghi 92 % — vẫn chưa rõ là trung bình hay đỉnh ngày.
- Bảng lớn nhất (MB, cả chỉ mục): OrderItem 1.004 · Order 963 · `webhook_events` 734 · sổ dòng T10 480 · sổ đơn T10 421 · `tiktok_order_settlements` 319 · sổ dòng T9 303 · ChannelProduct 279 · sổ đơn T9 255 · sổ dòng T11 239 · sổ đơn T8 221 · sổ dòng T8 213 · `tiktok_ads_video_watches` 204 (mới so với 06/11) · sổ đơn T11 186 · AdsCampaignDailyPerf 161. Cộng mọi tháng sổ cái ≈ 2.556 MB ≈ 39 % database (06/11 là 41 %).

**2. Có cần lên M3 không — KHÔNG, vì M3 không chữa đúng cái đang đỏ.** Món tiền chính của M3 là compute Small → Medium (≈ 60 USD / tháng, hơn Small ≈ 45 USD): thêm RAM + CPU, KHÔNG thêm một GB ổ nào. Ba đồng hồ mà compute chữa được (IO 98 %, kết nối 24 %, RAM 62 %) đều chưa vàng. Cái đỏ là SỨC CHỨA Ổ, và nút chặn thật là **Spend Cap đang BẬT**: ổ đặt tự nở 12 → 18 GB khi dùng tới 90 % (10,8 GB) nhưng Spend Cap không cho nở quá 8 GB; trang Billing của Supabase ghi rõ vượt hạn mức thì dự án có thể đứng hoặc chuyển chỉ đọc. Ổ thêm 0,125 USD / GB / tháng → 4 GB đang vượt ≈ **0,5 USD / tháng**.
- ƯỚC ngày ổ chạm 90 %: còn ~3,15 GB, đà 55–79 MB / ngày → khoảng **cuối tháng 12/2026 đến giữa tháng 01/2027** (06/11 ước 29/11–03/12 theo đà 200 MB / ngày — nay đã chậm lại). Ca xấu: một lần ghi lại hàng loạt (kiểu tính lại sổ v4 hôm 04/11) đẩy WAL lên trần 4 GB → 6,3 + 4 + 0,2 = 10,5 GB, sát mốc 90 % ngay.
- **Hạn mức thứ hai sắp chạm, gần hơn ổ: Egress 203,05 / 250 GB (81 %) khi kỳ còn 6 ngày** (27/10 → 27/11). Đà 8,5 GB / ngày → ƯỚC 254–262 GB lúc chốt kỳ, tức vượt. Vượt tính 0,09 USD / GB (≈ 1 USD) nếu tắt Spend Cap; còn bật thì rơi vào cùng điều khoản "có thể bị hạn chế". CHƯA kiểm Supabase áp hạn chế nhanh tới đâu; thực tế ổ đã vượt hạn mức từ ~05/11 (1.536 GB-giờ) mà chưa bị gì.
- Đề xuất của em: **không mua M3; việc tiền duy nhất đáng làm là tắt Spend Cap (≈ 1–2 USD / tháng ở mức dùng hiện tại)** — quyết định + thao tác của anh, em không đổi cài đặt thanh toán. Phần mã làm nhỏ database (lưu giữ `webhook_events`, sổ cái, đơn cũ) vẫn là giai đoạn 4 "Vòng đời dữ liệu", không kéo lên làm lẻ (luật 06/11). HQ để nguyên mẫu số 8.192 (anh chốt 31/10) — đỏ ở đây đọc là "đã dùng hết phần ổ kèm gói", không phải "sắp sập".

**3. Ngày trả tiền (đọc trang Billing của hai bên, không thấy thư biên nhận nào trong hộp hubselltech).**
- **Supabase** chốt kỳ ngày **27** hằng tháng: 27/10/2026 **25,00 USD** (CKOEAN-00004, PAID); trước đó 27/09 25,00 và 28/08 0,00. Tháng 11 CHƯA trừ — kỳ 27/10 → 27/11 sẽ trừ **27/11**, tạm tính 26,97, dự kiến **30,14 USD** (Pro 25 + compute Small 564 giờ 11,62 + Micro 26 giờ 0,35 − tín dụng 10).
- **Render** tính sau theo tháng dương lịch: hóa đơn **tháng 10 = 44,00 USD, Paid** (dịch vụ 20,30 + băng thông 23,70), thẻ Visa đuôi 9998, gói Hobby; trang không ghi ngày trừ cụ thể (hóa đơn đề kỳ 01/10) → ngày chính xác xem sao kê thẻ đầu tháng 11. Tháng 9: 9,25; tháng 8: 7,00. **Tháng 11 tới 20/11: 49,54 USD** (dịch vụ 20,89 + **băng thông 28,65**), dự kiến cả tháng **60,65 USD**, trừ đầu tháng 12. Băng thông 195,66 GB / 5 GB kèm gói, trong đó 191,66 GB "Service-Initiated" — tiền băng thông đã nhiều hơn tiền máy; đây là món "băng thông worker CHƯA sửa" ghi từ 03/11.

**4. ✅ Spend Cap ĐÃ TẮT 20/11 tối (anh: "Nếu tắt spend không vấn đề gì thì em cứ tắt đi" → em dừng ở Confirm vì hộp thoại ghi sẽ ra hóa đơn ngay, không báo số tiền → anh: "Bấm xác nhận đi").** Đường vào: Billing → Cost Control → Change spend cap → "Spend cap disabled" → Confirm. Sau khi bấm, đã kiểm: Billing ghi "Spend cap is disabled"; hết nhãn "EXCEEDING USAGE LIMITS"; trang Infrastructure hết dòng "Spend cap limits disk size to 8 GB", ổ vẫn đặt tự nở 12 → 18 GB khi dùng tới 90 %. Tác dụng phụ: Supabase chốt kỳ dùng tại 20/11 — kỳ hiện tại thành 20/11 → 27/11, Egress đếm lại 0 / 250 GB (mối lo vượt Egress trước 27/11 ở mục 2 không còn). Hóa đơn sắp tới hiện Pro 25,00, dự kiến 25,10 USD. CHƯA thấy hóa đơn mới trong Past Invoices sau ~1 phút → chưa biết số tiền tính cho phần 27/10 → 20/11 (compute vượt tín dụng 1,97 USD + ổ vượt ước 0,26). Từ nay vượt hạn mức là bị tính tiền, không còn trần: ổ 0,125 USD / GB / tháng, Egress 0,09 USD / GB. `CURRENT_INFRA.dbSizeMb` vẫn 8.192 (HQ để nguyên) → thẻ Dung lượng DB sẽ tiếp tục đỏ dù ổ còn chỗ.

## 26/11/2026 chiều — HQ đỏ "Dung lượng DB 90 %": anh hỏi "sao lại 90 % rồi" (CHỈ ĐO bằng SQL chỉ đọc + trang Infrastructure, chưa sửa gì)

**1. Số đo (~17 giờ 26/11).**
- Database **7.412 MB** / 8.192 (mẫu số HQ = 8 GB kèm gói) = **90 %**. Ổ THẬT 12 GB: thẻ Supabase ghi **Disk 72 %** (database 7 GB + WAL 1 GB + hệ thống 0,2 GB); Spend Cap đã tắt từ 20/11 nên ổ tự nở 12 → 18 GB khi tới 90 % (10,8 GB).
- Đà tăng theo `platform_health_snapshots` (số cuối ngày): 20/11 6.585 → 21/11 6.617 → 22/11 6.708 → 23/11 6.884 → 24/11 6.967 → 25/11 7.227 → 26/11 7.353 (snapshot) / 7.412 (lúc đo) = **+827 MB / 6 ngày ≈ 138 MB / ngày** (20/11 đo là 55–79).
- Cùng kỳ: gian hoạt động 279 → 340 (snapshot) / 352 (HQ lúc đo); đơn / ngày TB 7 ngày 5.688 → 7.062.

**2. Gốc: gian mới nối nạp đơn lịch sử — KHÔNG phải rò, không phải bảng rác.**
- ĐÃ ĐO: **93 gian tạo từ 20/11** (theo ngày VN: 9 · 5 · 10 · **25** (23/11) · 6 · 11 · **27** (26/11)) mang về **176.466 đơn**; 8 gian lớn nhất 6.732 → 18.509 đơn / gian. ƯỚC ≈ 80 % số đơn chèn thêm trong 6 ngày (bảng Order + chỉ mục 966 → 1.189 MB, +23 %; ~7.000 đơn / ngày × 6 của gian cũ ≈ 42.000). Cùng cơ chế đã đo 06/11 (65 % đơn chèn là lịch sử gian mới), chỉ khác là tốc độ nối gian gấp đôi: 88 gian / 15 ngày → 93 gian / 7 ngày.
- Bảng lớn nhất (MB, cả chỉ mục): Order 1.189 · OrderItem 1.090 · `webhook_events` 706 (đứng yên 700–735 từ 15/11 → lưu giữ 7 ngày chạy đúng) · sổ dòng T10 502 · sổ đơn T10 458 · `tiktok_order_settlements` 354 · sổ dòng T11 334 · sổ dòng T9 317 · ChannelProduct 312 · sổ đơn T9 287 · sổ đơn T11 268 · AdsCampaignDailyPerf 249 · sổ đơn T8 221 · `tiktok_ads_video_watches` 219 · sổ dòng T8 213 · InventoryLog 114 · hàng đợi `evt.order` 84. Sổ cái mọi tháng ≈ 2.843 MB ≈ 38 %; Order + OrderItem 2.279 MB ≈ 31 %.
- Không có bảng `_bak_*` nào trên 8 MB. Dòng chết: Order 91.811 / 1.168.805 (8 %), OrderItem 106.366 / 1.703.671 (6 %) — không có bảng nào phình bất thường.
- Phần một lần: chỉ mục `Order_trackingCode_idx` dựng 25/11 = 29 MB. Ngày 25/11 bảng Order (cả chỉ mục) +103 MB trong khi OrderItem +33 — trừ 29 MB chỉ mục và ~25 MB đơn mới còn ~45 MB CHƯA giải thích (chưa đào).
- Ghi nhận thêm: `Order_returnTrackingCode_idx` vẫn `indisvalid = false` (REINDEX hẹn 03:30 27/11, đúng kế hoạch). Trang Infrastructure: CPU live 23 %, điểm ngày cuối trên biểu đồ tuần 93 %; Disk IO balance 98 %; kết nối 28 / 90.

**3. Đọc số này thế nào.** Thẻ đỏ = "đã dùng 90 % phần ổ KÈM GÓI", không phải "ổ sắp đầy". ƯỚC theo đà 138 MB / ngày: thẻ HQ chạm 100 % khoảng **01–02/12**; ổ thật chạm 90 % (còn ~2,2 GB) khoảng **giữa tháng 12** rồi tự nở lên 18 GB — tiền ổ 0,125 USD / GB / tháng cho phần trên 8 GB (12 GB ≈ 0,5 USD; 18 GB ≈ 1,25 USD / tháng). Không cần nâng compute vì chuyện này (compute không thêm ổ). Việc còn mở từ 06/11, nay là gốc chính: số ngày nạp lịch sử cho gian mới (90 ngày) — quyết định sản phẩm của anh.

**4. ✅ Anh chốt 26/11 ~17:20 "Đổi sang ổ thật" — ĐÃ CODE + commit (chưa lên prod lúc ghi, chờ anh push).**
- `CURRENT_INFRA.dbSizeMb` 8.192 → **12.288** (ổ đã cấp); `dbPlan` ghi "ổ 12GB". **SỬA TAY sau mỗi lần ổ tự nở** (12 → 18 GB…): đọc ở Supabase → Settings → Infrastructure → Disk. SQL không đọc được cỡ ổ.
- Tử số = **database + WAL** (`pg_ls_waldir()`, hàm thuần `dbDiskPct` trong `config/capacity-plan.ts`) cho khớp thẻ Disk của Supabase; phần "System" ~0,2 GB không đọc được bằng SQL nên HQ thấp hơn thẻ Supabase ~2–3 điểm. Đã thử trên prod (chỉ đọc): WAL 1.024 MB, vai `postgres` (vai app đang nối, 15 kết nối) có quyền gọi → (7.412 + 1.024) / 12.288 = **69 %**, trùng biểu đồ Disk của Supabase. Vai không có quyền (DB local) → tự lùi về chỉ tính database, không lỗi.
- Ngưỡng GIỮ 60 / 80 (không vá số). Nghĩa mới: vàng = ổ quá nửa; đỏ 80 % = ổ sắp tự nở ở 90 % → chuẩn bị sửa `CURRENT_INFRA`. Lời gợi ý của thẻ đổi từ "Nâng gói Supabase…" sang nói rõ ổ tự nở + nâng compute không thêm ổ.
- **Hệ quả nhìn thấy sau khi lên prod:** thẻ từ đỏ 90 % về **vàng ~69 %**; điều kiện "% dung lượng DB" của M3 thành 69 / 70 → M3 có thể tụt về "Kế tiếp" khoảng một ngày rồi chạm lại (ước 70 % ≈ 27–28/11; `reachedAt` 04/11 giữ nguyên). Đà % / ngày trong dự báo cũng chia theo 12.288.
- Kiểm: `capacity-plan.test.ts` 25 ca xanh (5 ca mới cho `dbDiskPct`), 4 tệp test sức khỏe khác 30 ca xanh, kiểm kiểu backend + web sạch; màn HQ local đã nhìn: "2247 MB / ổ 12288 MB (18%)", thẻ KPI "18% ổ đã cấp · Supabase Pro (ổ 12GB…)". CHƯA nhìn nhánh có WAL trên màn (DB local không cho đọc WAL) — lần mở HQ prod đầu tiên sau khi lên là lần kiểm thật.

## 04/12/2026 ~14:50 — Anh: "kiểm tra hạ tầng có vấn đề gì không? anh thấy chậm. Và xem có cần nâng gói supabase không" (CHỈ ĐO: `/health`, Supabase Infrastructure + Observability + SQL chỉ đọc, Render Metrics + Logs; chưa sửa gì)

**1. Số đo.**
- Backend `/health` 0,17–0,28 giây × 5 lượt; prod chạy `d1594260` (bản `556d9fce` chỉ có mã app nên Render không deploy).
- Supabase compute Small: CPU live 21 %, TB 3 ngày ~25 %; Memory 62–74 % (swap dùng ~0,3–0,5 GB, thẻ "Memory commitment" gắn nhãn WARNING); Disk IO balance **98 %**; kết nối 19–37 / 90; ổ **9,47 / 12 GB = 80 %** (database 8,26–8,3 GB + WAL 1 GB + hệ thống 0,22 GB), tự nở lên 18 GB khi chạm 10,8 GB. Lúc đo 14:51: 0 câu đang chạy, 21 kết nối rảnh; đo chênh `pg_stat_statements` 45 giây: câu nặng nhất tổng 677 ms.
- Biểu đồ tuần "CPU 97 % (02/12), 91 % (03/12)" là ĐỈNH trong ngày, không phải trung bình: 02/12 có một khối 14:05 → ~16:00 (Read IOPS 2–3 nghìn, ghi ~900, mạng ra gấp ~10 lần) trùng giờ bản sổ cái v5 `f4e22f5b` lên prod 14:06 (tính lại sổ — việc một lần, suy từ trùng giờ, chưa tra log worker).
- Render web (Starter 512 MB / 0,5 CPU): RAM 40–60 %, CPU < 20 %, 7 ngày không OOM, ~200 nghìn request / ngày. Biểu đồ Response Times cần gói Pro của Render nên không có.

**2. Chậm là thật, nhưng theo từng cú, không phải thiếu sức đều.** Log `[Đo request]` (request ≥ 5 giây) 24 giờ:
- **Trang HQ chậm ở MỌI lần mở:** `GET /api/admin/stats` 10,9–48,6 giây (15 lần), `/api/admin/health` 13,9–61,1 giây (5 lần), `/api/admin/investor-report` 11,2–28,1 giây (5 lần), `/api/dashboard/summary` của tài khoản HQ 87,8 giây (13:40 04/12). Gốc trong mã: `computePlatformStats` (`routes/admin.ts`) chạy 11 câu đếm cùng lúc bằng `Promise.all`, có `order.count()` cả bảng (Order 1,33 GB) + ba câu gom nhóm `webhook_events` (787 MB); database 8,3 GB lớn hơn RAM 2 GB nên phải đọc đĩa. Dòng ghi chú "~2 giây mỗi lần" trong mã đã cũ. `pg_stat_statements` (cộng dồn từ 12/10): `COUNT(*) FROM Order` 3.470 lượt, TB 6,7 giây, max 115 giây; đỉnh đơn / ngày TB 6,8 giây; đếm `webhook_events` TB 7,0 giây, max 108 giây.
- **Cú khựng cả web ~10 giây** (hàng chục request của khách cùng treo rồi cùng trả): 13:51:06 (30 request, 10–12 giây — 6 phút sau khi `d1594260` lên 13:45; Read IOPS chạm trần 3.100 lúc 13:49, IOwait ~70 %) và 14:45:45 (21 request, 5–14 giây — `/admin/stats` 48,6 giây bắt đầu 14:45:27, Read IOPS ~1.800 lúc 14:46). 03/12 18:01 và 18:16 cũng có `/admin/stats` / `/admin/overview` trùng lúc 16 và 35 request cùng chạy. Cơ chế NGHI: bể kết nối web chỉ 5 (`lib/db-url.ts`), 11 câu đếm chiếm gần hết + đĩa đang bị đọc nặng → request khách xếp hàng. Mới là trùng giờ, CHƯA chứng minh nhân quả (không tự mở lại HQ trên prod để thử).
- **`POST /api/finance/cash-flow/refresh`** là dòng chậm nhiều nhất: ~25 lượt ≥ 5 giây trong 13:46 → 14:45, có lượt 105,9 · 175,4 · 178,3 giây. Web mở bảng Dòng tiền là gọi (`cash-flow-table.tsx` `useEffect`), route gọi sàn TUẦN TỰ từng gian ngay trong request (ví / đợt chi tiền 30 ngày + chưa thanh toán). Chạy ngầm nên khách không thấy vòng xoay, nhưng chiếm web + gọi sàn lặp. CHƯA đo nó có gây khựng cho request khác không.
- 14 lượt deploy web trong giờ làm việc 03–04/12; mỗi lượt khởi động lại web + worker (đã ghi 25/11: gai ~1.800 Read IOPS mỗi lần khởi động lại).

**3. Có cần nâng gói Supabase không: CHƯA.** Ba đồng hồ 31/10: ổ 80 % (tự nở, ~0,75 USD / tháng thêm khi lên 18 GB — nhớ sửa tay `CURRENT_INFRA.dbSizeMb`), kết nối ≤ 41 %, Disk IO balance 98 %; CPU TB ~25 %. Compute Medium (4 GB RAM, ƯỚC +45 USD / tháng — giá chưa mở trang Supabase kiểm lại) vẫn nhỏ hơn database 8,3 GB, nên câu đếm cả bảng vẫn đọc đĩa và 11 câu vẫn chiếm bể 5. Đồng hồ sát nhất là RAM (62–74 %, có swap) — theo dõi, chưa tới mức mua.

**4. Anh chốt 04/12 ~15:30: "Vậy sửa trang HQ và mức 1 dòng tiền" → LÊN PROD 15:56 04/12 (`21dbf429` + sửa build `86070853`).**

- **HQ — câu đếm chạy LẦN LƯỢT** (`backend/src/lib/in-sequence.ts`): `/admin/stats` (11 câu), `/admin/overview` (7 câu), `/admin/investor-report` (10 câu), `/admin/health` (`collectGrowth` + `collectWorker` + `collectInfra`, cả ba câu đếm webhook) trước chạy `Promise.all` — một lượt mở HQ chiếm hết bể 5 kết nối của web. Nay mỗi lượt chỉ giữ MỘT kết nối, khách vẫn còn 4.
- **Tổng đơn toàn hệ thống lấy số ƯỚC** (`backend/src/lib/approx-row-count.ts`): đọc `pg_class.reltuples` của bảng `Order` thay cho `COUNT(*)` quét cả bảng 1,33 GB. Dưới 100.000 dòng (mốc tự chọn) hoặc Postgres chưa có thống kê thì vẫn đếm thật. Thẻ "Đơn hàng toàn hệ thống" hiện `≈ 1.284.310` + chữ "tổng là số ước"; số 24 giờ vẫn đếm thật. Local: ước 22.047 so với đếm thật 22.043.
- **KHÔNG đổi:** bộ đệm 5 phút của `/admin/stats`, 60 phút của báo cáo nhà đầu tư; `/admin/health` vẫn "tươi, không cache".
- **Còn chậm, nói thẳng:** tổng thời gian một lượt HQ KHÔNG ngắn đi nhiều — các câu gom nhóm webhook và báo cáo nhà đầu tư vẫn quét cả bảng, chỉ là xếp hàng thay vì chen nhau. Thứ được sửa là HQ không còn làm khựng khách. Muốn HQ mở nhanh thật phải để worker chụp sẵn số (chưa làm).
- **Dòng tiền mức 1:** xem docs/CASH-FLOW-DESIGN.md mục "Làm mới: bỏ qua gian vừa đồng bộ".
- **Đo lại sau khi lên prod (chưa làm được trước đó):** log `LÂU GET /api/admin` còn kéo theo cú khựng đồng loạt không (đây mới là phép thử giả thuyết "bể 5 kết nối" — hiện mới trùng giờ); dòng `[Dòng tiền làm mới]` đếm lượt tự động bỏ qua được mấy gian.

## 07/12/2026 14:12 — HQ đỏ "Hàng đợi bền" 4.813 việc chờ, cũ nhất 72′; anh: "khách cũng kêu là đơn bị về chậm" (CHỈ ĐO: SQL chỉ đọc Supabase + log Render worker; chưa sửa gì, chưa đổi cài đặt nào)

Lần thứ 5 của cùng một lỗ thiết kế (làn nhịp TikTok trong RAM, xem `docs/CUNG-HOA-LOP-GOI-SAN.md` mục 7 ghi chú 26/10), nhưng **nặng hơn hẳn 4 lần trước**: trễ cả ngày chứ không chỉ buổi sáng, nhiều gian cùng chạm đáy chứ không chỉ một gian.

**Số đo (14:13–14:17 VN):**

- `pgboss.job` `evt.order`: 4.690 → 4.771 việc chờ trong 3 phút (KHÔNG tự rút), cũ nhất 13:04–13:06, 4 đang chạy, 0 thử lại, 0 lỗi. Không mất dữ liệu — sự kiện nằm bền, chỉ trễ.
- Trễ chờ theo giờ hôm nay (trung vị / tối đa, phút): 08h 0 / 19 · 09h 26 / 43 · 10h 18 / 25 · 11h 27 / 39 · 12h 59 / 77 · 13h 88 / 92 · 14h 74 / 80. Hôm qua 06/12 giờ xấu nhất chỉ tối đa 6–7′.
- 60 phút gần nhất: 5.720 việc xong, tổng thời gian chạy 14.399 giây = đúng 4 slot × 3.600 giây → **4 slot kín 100 %**. 3.940 việc (69 %) xong dưới 1 giây, chỉ dùng 900 giây (6 %). 1.374 việc từ 3 giây trở lên (24 %) dùng 12.743 giây (**88 %**).
- Theo gian (60 phút, xếp theo giây slot): Phạm Uyên QC 461 việc × 9,1 s = 4.202 s (29 %) · Sỉ Nghi 85 Store 200 × 9,4 s · OTP - Quà tặng Handmade 170 × 7,0 s · JEAN ĐỘC LẠ 200 × 5,9 s · CỐM Boutique1 89 × 5,8 s. Bốn gian đầu = 59 % slot. Toàn TikTok. Bella Look hôm nay 536 việc × 0,5 s (bình thường).
- Thời gian việc dài nhất lặp ở 20,0–20,1 giây = 4 slot × 5 giây (đáy làn 0,2 lượt/giây) → việc NGỦ chờ làn trong slot, không phải sàn hay database chậm. Database: 1 kết nối đang chạy, 18 rảnh, 0 khóa chờ.
- Log Render worker 14:03–14:15: 36 dòng `[TikTok] QUA TAI … HTTP 429 code 36009002` trong 12 phút (≈ 26 `returns/search`, 10 `cancellations/search`), "nhịp gian còn 0,20–1,50/s". Các lần trước 18–50 dòng **mỗi giờ**.
- Ngày thường cũng đã sát: 06/12 mỗi giờ 5.000–5.700 việc × 1,5–1,7 s ≈ 60 % của 4 slot.

**Chưa đo:** gian nào dính 429 (dòng log không in tên gian); vì sao hôm nay 429 dày hơn hôm qua (chưa đếm 429 ngày 06/12).

**Thuộc pha nào:** `docs/CUNG-HOA-LOP-GOI-SAN.md` mục 5e dòng "Sau đơn" (việc webhook + quét hoàn / hủy TikTok qua cổng N4 / N5, không ngủ trong slot). Anh chốt 27/10 giữ thứ tự này; tiền đề lúc đó là ~8 gian TikTok trễ 15–45′ một buổi sáng. Hôm nay tiền đề đã khác (trễ 88′ giữa trưa cho gian của cả ba sàn, khách kêu) → em nêu lại MỘT lần đề nghị kéo mảnh này lên trước Pha D. Chờ anh chốt.

## 09/12/2026 13:40 — HQ đỏ "Hàng đợi bền" 621 việc chờ (đông nhất `stock.verify`: 557) + đỏ "Dung lượng DB 83 %"; anh: "lại chậm rồi" (ĐO bằng SQL chỉ đọc Supabase; sửa mã `234c7495`, LÊN PROD 13:57, hàng đợi về 0 lúc 14:02)

**Không phải lỗi của 5 lần trước** (làn nhịp TikTok — đã đóng bằng lát 1 ngày 07/12): `evt.order` 0 việc chờ, hộp thư đến 0 → đơn hàng không trễ. Lần này là hàng đợi đọc lại tồn Shopee.

- 12:42–12:51 một khách sửa tồn hàng loạt trên 2 gian Shopee → 659 việc `stock.verify`; hàng đợi rút đúng 20 việc / 10 phút dù mỗi việc chỉ chạy 0,16 giây; 13:53 còn 540 việc, 0 hỏng, tự rút hết khoảng 18:25.
- Gốc + cách sửa + số đo: `docs/HANG-DOI-BEN.md` mục 3.5.2 (hàng đợi lô 1 chỉ lấy 1 việc mỗi nhịp lưới đỡ 30 giây từ khi bật NOTIFY 08/10).
- Sau khi lên prod: 106–113 việc / phút, 534 việc rút hết trong ~5 phút, 0 hỏng (bảng số ở HANG-DOI-BEN 3.5.2).
- Lúc đổi bản worker: 2 việc `evt.order` bị bản cũ giữ dở → "job timed out" sau 300 giây, thử lại rồi xong, 2 đơn Shopee trễ ~7 phút. Mỗi lần deploy giữa ngày có thể gặp; chỉ ghi nhận.
- Thẻ đỏ vì `durableQueueSignal` cộng việc chờ của MỌI hàng đợi rồi so ngưỡng 200 của hàng đợi webhook — việc đối soát tồn trễ không cùng mức nghiêm trọng với đơn trễ.
- **Tách ngưỡng (anh chốt 09/12 "Tách ngưỡng"; commit `5685b3e7`; ĐÃ LÊN PROD 20:16 09/12 — push chung với bản sửa luật xóa video `b8b73f73` sau khi `EXPLAIN` đạt; CHƯA nhìn thẻ HQ thật):**
  - `stock.verify` không cộng vào "việc chờ" nữa; thẻ in riêng "đối soát tồn N chờ, trễ nhất M′".
  - Xét theo TUỔI việc tới hạn trễ nhất, không theo số việc: vàng từ 10 phút (một chu kỳ đối soát đủ 3 lượt là 9 phút), đỏ từ 360 phút (bằng nhịp lưới đối soát 6 giờ). Hai số ở `HEALTH_THRESHOLDS` (`stockVerifyOldestWarnMin` / `CritMin`).
  - Chỉ đối soát tồn kéo màu thì câu gợi ý ghi rõ "ĐƠN HÀNG KHÔNG TRỄ".
  - Việc đơn, hộp thư đến, hàng đợi lỗi và mọi hàng đợi khác giữ nguyên ngưỡng cũ (50 / 200 / 30′). Hàng đợi thêm sau này mặc định nằm ở nhóm ngưỡng chặt.
  - Tuổi đọc bằng một câu `MIN(start_after)` trên `pgboss.job` của riêng `stock.verify`; không đọc được hoặc ảnh chụp cũ → cộng chung như trước.
  - Đối chiếu với hôm nay: 13:46 (557 việc, trễ 60′) sẽ là VÀNG kèm câu "đơn không trễ" thay vì đỏ; sau bản sửa gốc, 659 việc rút trong ~6 phút là XANH.
  - ✅ `EXPLAIN (ANALYZE, BUFFERS)` trên prod 20:12 09/12 (trước khi push): Index Only Scan `job_common_i11`, 1 trang bộ đệm, chạy 0,13 ms (lúc đó 0 việc `stock.verify` tới hạn). Ghi chú cũ: chưa kiểm `EXPLAIN` (Chrome mất kết nối lúc làm; trên máy bảng rỗng nên kế hoạch không nói được gì). Bảng chỉ giữ việc `stock.verify` ~2 ngày (vài nghìn dòng) nên trường hợp xấu nhất là đọc vài nghìn dòng theo `name`.
- "Dung lượng DB 83 %": 9.182 MB + WAL 1.024 MB trên ổ 12.288 MB — cùng dấu hiệu đã đo 20/11 và 26/11 (ổ tự nở khi Supabase báo 90 %), hôm nay không đo lại.

## 11/12/2026 ~13:20 — HQ đỏ "Dung lượng DB 86 %" (9.603 MB + WAL 1.024 MB / ổ 12.288 MB); anh: "kiểm tra dung lượng database xem đã cần nâng cấp chưa" (ĐO bằng SQL chỉ đọc + trang Infrastructure Supabase; sửa một số trong `CURRENT_INFRA`, CHƯA commit / push lúc ghi)

**1. Ổ ĐÃ TỰ NỞ 12 → 18 GB khoảng 12:40 hôm nay** (trang Infrastructure lúc ~13:25: "10.61 GB used of 18 GB", đang trong 4 giờ chờ sau lần nở, còn 3 giờ 14 phút). Supabase ghi Disk 60 % (database 9,4 GB + WAL 1 GB + System 0,23 GB). Lần nở kế: +9 GB lên 27 GB khi dùng tới 90 % của 18 GB (16,2 GB). Thẻ HQ đỏ chỉ vì mẫu số còn 12.288 → đã sửa `CURRENT_INFRA.dbSizeMb` = 18.432 (+ `dbPlan` "ổ 18GB"); sau khi lên prod thẻ sẽ về **~58 % (xanh)**. Test `capacity-plan.test.ts` thêm ca số prod 11/12.

**2. Đồng hồ compute (lúc đo):** CPU live 30 %, biểu đồ 7 ngày đỉnh 78 %; Memory 65 %; Disk IO balance 97 %; kết nối 24 / 90. Không cái nào vàng → **KHÔNG cần nâng compute** (compute không thêm ổ, cùng kết luận 20/11, 26/11, 04/12).

**3. Đà tăng (snapshot cao nhất mỗi ngày, MB):** 21/11 6.628 · 26/11 7.487 · 01/12 7.902 · 03/12 8.422 · 05/12 8.625 · 07/12 8.852 · 08/12 9.165 · 09/12 9.282 · 10/12 9.586 → **01→10/12 ≈ 187 MB / ngày, 06→10/12 ≈ 219 MB / ngày** (26/11 đo 138). Cùng kỳ gian 380 → 425, đơn / ngày 7.319 → 14.942 (gấp đôi).

**4. Gốc: tăng trưởng thật, không rò.** Gian tạo từ 01/12: **86 gian, 233.419 đơn** (đơn lịch sử + đơn mới; lớn nhất 08/12: 5 gian 57.399 đơn, 05/12: 3 gian 43.630 đơn). So với 26/11 (MB, cả chỉ mục): Order 1.189 → 1.597 · OrderItem 1.090 → 1.368 · `webhook_events` 706 → 915 (lưu giữ 7 ngày vẫn chạy, bảng lớn theo lượng đơn / ngày gấp đôi) · sổ dòng T10 502 → 575, sổ đơn T10 458 → 546, sổ dòng T11 334 → 459, sổ đơn T11 268 → 424 (đơn lịch sử của gian mới rơi vào tháng cũ) · sổ T12 mới 159 + 138 · `tiktok_order_settlements` 354 → 453 · ChannelProduct 312 → 385.

**5. Tiền:** ổ trên 8 GB kèm gói tính 0,125 USD / GB / tháng → 18 GB ≈ **1,25 USD / tháng** (12 GB là 0,5). ƯỚC chạm 90 % của 18 GB (còn ~5,6 GB) theo đà 190–220 MB / ngày: **khoảng 05–10/01/2027**, nở lên 27 GB ≈ 2,4 USD / tháng. Không phải quyết gì; nhớ sửa tay `CURRENT_INFRA.dbSizeMb` lần nữa khi nở. Việc mã kéo giãn ổ vẫn là giai đoạn 4 (retention + rollup) — chưa gọi.

## 11/12/2026 ~22:05–22:20 — Anh: "khách kêu tải trang chậm cả app mobile và web" (CHỈ ĐO: `/health`, log Render web `[Đo request]` + `P2028` 24 giờ, Render Metrics, Supabase Observability 1 giờ + 7 ngày, SQL chỉ đọc `pg_stat_activity` / `pg_stat_statements` / `pgboss.queue`; chưa sửa gì, chưa đổi cài đặt nào)

**1. Khách thấy chậm thật, cả ngày, nặng nhất 21:40–22:10.** Dòng `[Đo request]` (request ≥ 5 giây, trần 60 dòng / phút nên số thật còn cao hơn) trong 24 giờ: 13h 341 · 14h 285 · 15h 326 · 16h 208 · 17h 140 · 18h 130 · 19h 123 · 20h 97 · 21h 331 · 22h (tới 22:07) 176. Trung vị 6,5–8 giây, 22h 16,8 giây; dài nhất 133–137 giây (13h, 22h). 53 chủ shop dính. Cả route NHẸ cũng chờ: `/api/auth/me` 55 lượt (trung vị 7,9 s, max 48 s), `/api/subscription/me` 95 lượt (7 s, max 66 s) → nghẽn chung, không phải một trang. Request cùng chạy trên web lên tới 119–159 (13h, 21h). Lúc 22:05:51–22:06:11 cả 35 request cùng treo ~18 giây rồi xong cùng một giây.

**2. Web KHÔNG đuối:** Render web CPU ~10–20 % / 0,5 CPU, RAM 40–70 % / 512 MB, `/health` (không chạm database) 0,16–0,26 s lúc 22:06. → Request chờ ở phía database.

**3. Bể kết nối web hết chỗ: 533 dòng `P2028` trong 24 giờ** (19/11 là 5–15 / ngày). Theo 10 phút: 21:50 = 69, 22:00 = 42, 13:40 = 38, 12:20 = 22, 13:30 = 21, 15:10 = 20. 0 dòng `P2024`. CHƯA đọc giá trị `DB_CONNECTION_LIMIT` trên Render (mã mặc định 5).

**4. Database chờ đĩa:** Observability 1 giờ: CPU user thấp, **IOwait 50–75 % ở các đỉnh**, Read IOPS chạm trần ~3,1K (~21:55–22:05), đọc tới ~100 MB/s; RAM 1,83 / 2 GB, cache + buffers ~1,2 GB, có swap. 7 ngày: Read IOPS và IOwait **tăng đều từ ~08–09/12** (04–07/12 ~300–500 IOPS, nay nền ~750–1.500 với đỉnh chạm trần). Dữ liệu 10,7 GB so với ~1,2 GB cache → phần đọc thường xuyên không còn nằm gọn trong RAM (khớp đà đơn / ngày gấp đôi, 86 gian mới từ 01/12 — mục 11/12 ~13:20). Kết nối 19 / 90, Supavisor 13–14.

**5. Câu đọc đĩa nhiều nhất — đo chênh `pg_stat_statements` 206 giây (22:15–22:18, ngoài đỉnh):** tổng đọc 1.982 MB (9,6 MB/s), thời gian database 174 s.
- pg-boss `supervise` (`WITH lock AS MATERIALIZED (SELECT pg_try_advisory_xact_lock …`): 4 lượt **322 MB** (~80 MB / lượt; cộng dồn từ 12/10 trung bình 27 MB / lượt, 86 nghìn lượt ≈ mỗi phút một lượt). Quét phân vùng `evt.order` (bảng `pgboss.jf7f…`, 130 MB): **169.821 việc `completed`** giữ 1 ngày (`deletion_seconds` 86.400, `retention_seconds` 1.209.600).
- pg-boss câu `WITH o AS (…), target AS (SELECT job.id FROM pgboss.jf7f… WHERE job.name = …`: 10 lượt **234 MB**.
- `detectStockouts` (`services/ops-alerts.ts`, `WITH selling AS …`): 14 lượt **228 MB**, 16,4 s (cộng dồn 131 nghìn lượt, 13 MB / lượt, TB 1 s).
- `AdsCampaign` chọn theo gian: 18 lượt 169 MB.
→ Hai câu pg-boss ≈ 28 %, ops-alerts ≈ 11 % lượng đọc đĩa trong khung đo. Khung ngắn và ngoài đỉnh — CHƯA đo chênh trong giờ 13–16h / 21:40–22:10.
- Cộng dồn từ 12/10 (lẫn câu đã sửa): `backfillOrderLinesByChannelProducts` / `…ByProducts` (`lib/cost-price.ts`, `WITH lines AS MATERIALIZED`) 94 MB / lượt, TB 985 ms, 20 nghìn lượt — chạy khi khách sửa giá vốn (`PATCH /api/finance/update-cost` 35 lượt chậm hôm nay, trung vị 9,2 s); đếm `webhook_events` theo nguồn 200 MB / lượt (2.842 lượt).

**6. Phía khách gọi trùng:** cùng một chủ shop bắn 10–15 `GET /api/finance/analytics` trong cùng một giây (22:06:09–10, hai shop), mỗi lượt tính đủ từ sổ (304 vẫn tính xong mới so ETag). Route chậm nhiều nhất trong ngày: `finance/analytics` 491, `analytics` 327, `quang-cao/shopee` 243, `cash-flow/refresh` 172, `cash-flow` 143. CHƯA biết nguồn trùng (nhiều tab / nhiều nhân viên / app mobile).

**7. Chuỗi (diễn giải của em, số ở trên):** dữ liệu lớn hơn RAM database → câu nào cũng phải đọc đĩa → mỗi câu giữ kết nối lâu hơn → bể web nhỏ nghẽn (533 `P2028`) → mọi trang, kể cả `/api/auth/me`, xếp hàng 5–60 giây. Việc nền đọc đĩa đều đặn (pg-boss quét 170 nghìn việc đã xong mỗi phút, ops-alerts mỗi phút) ăn phần đĩa của khách.

**8. Thuộc kế hoạch nào (`docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md`):** lưu giữ việc đã xong của hàng đợi + chia bảng / lưu giữ nhật ký = **giai đoạn 4** (chưa bắt đầu); ops-alerts mỗi phút cho mọi chủ shop = **3.3 nhịp theo hoạt động / 3.5** (chưa làm); báo cáo tính lại mỗi request = tiêu chí **giai đoạn 1** "báo cáo dưới 2 giây" (chưa đo). Chưa sửa gì. Mã chưa sạch nên KHÔNG trình nâng compute (luật anh chốt 01/10 + 31/10: hạ tầng đuối thì tìm gốc trong mã trước).

## 11/12/2026 ~22:35–23:05 — Thẻ "Câu lệnh đọc đĩa nhiều nhất" (lát 4.0 của kế hoạch quy mô; commit `d7707d0d`, LÊN PRODUCTION 22:56)

Ba lần chậm (25/11, 04/12, 11/12) đều phải mở SQL Editor đo tay "chụp → chờ → chụp" mới biết câu nào ăn đĩa. Nay worker tự chụp chênh `pg_stat_statements` mỗi giờ, thẻ mới ở cuối trang `/admin/health` đọc lại.

- **Xem gì**: bốn khoảng (Giờ gần nhất · Giờ nặng nhất trong 24 giờ · 24 giờ · 7 ngày); mỗi dòng = một dạng câu lệnh: Đọc đĩa · Số lượt · Đọc mỗi lượt · Thời gian chạy · Chạy mỗi lượt · % trên tổng; dòng tổng cả database phía trên bảng. Bấm tiêu đề "Đọc đĩa" / "Thời gian chạy" để đổi cách xếp, bấm dòng để xem câu đầy đủ.
- **Không có mức đỏ / vàng**, không ghi vào thẻ "Dấu hiệu vận hành" — chỉ là thước đo, chưa có căn cứ đặt ngưỡng.
- **Đọc số cho đúng**: "đọc đĩa" là mức trần (khối Postgres xin ngoài bộ đệm của nó); khoảng nhiều giờ chỉ cộng những giờ câu ấy lọt nhóm đầu; giờ đầu sau mỗi lần máy đo nghỉ quá 90 phút không có mẫu.
- **Tắt**: `DB_STATEMENT_WATCH_OFF=1` trên worker. **Lùi**: gỡ thẻ + `DROP TABLE "db_statement_samples"; DROP TABLE "db_statement_baseline";`.
- **Trên prod 23:00**: máy đo đặt mốc 22:58 (4.784 mục), thẻ hiện trạng thái chờ; mẫu đầu tiên ≈ 00:03 ngày 12/12. Chưa nhìn bảng số thật.
- **Trang này tự nó đang chậm**: lúc 23:00 `GET /api/admin/health` mất 135 giây — hai câu đếm có sẵn (`webhook_events` theo nguồn, đơn/ngày cao nhất trên `Order`) chờ đĩa 29–34 giây mỗi câu. Chưa sửa, đã ghi vào kế hoạch (mục 10.5).
- Thiết kế, số đo, phần đã / chưa kiểm: `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.5.

## 14/12/2026 ~20:50–21:40 — Anh: "app dùng rất chậm và lag, nhiều khách kêu; mô hình lớn làm tới bước nào" (CHỈ ĐO: `/health`, Render Events + Metrics 24 giờ / 7 ngày + Logs `[Đo request]` và `P2028` 24 giờ, Supabase Observability 1 giờ / 7 ngày + SQL chỉ đọc `db_statement_samples` / `pg_stat_activity`, đọc mã app; chưa sửa gì, chưa đổi cài đặt nào)

**1. Database KHÔNG phải nút thắt hôm nay.** Thẻ máy đo (lát 4.0) — đọc đĩa trung bình mỗi giờ: 11/12 60,5 GB (giờ đầu) · 12/12 42,8 · 13/12 25,1 · **14/12 26,0 GB** (giờ nặng nhất 51 GB lúc 10h); thời gian database ~1.850 giây / giờ. Read IOPS 7 ngày hạ từ 12/12. Câu đứng đầu hôm nay (đếm `notifications`, các câu đếm `Order` của trang đơn hoàn / truy thu ship, `detectStockouts`) đều ĐÃ có từ 12/12 với cùng cỡ — không có câu mới. IOwait vẫn có cú 50–75 % trong giờ tối. Lúc 21:05–21:10 lấy mẫu 60 lần × 0,5 giây: 14 kết nối Supavisor, 0 câu đang chạy. Supavisor pool size 15 (mặc định gói Small).

**2. Web Render không đuối, lượng request không đột biến:** 1 máy 0,5 CPU / 512 MB; CPU 10–20 % (gai 40–50 %), RAM 40–60 %, không OOM; deploy hôm nay 10:18 (đổi env) và 20:46 (`e8abb9b7`). Request / ngày: 8/12 ~260k · 11/12 ~320k · 12/12 ~345k · 13/12 ~280k · 14/12 ~300k (tới 21h).

**3. Nhưng khách chờ thật, nặng hơn 11/12:** `[Đo request]` LÂU 24 giờ = **2.654 dòng + 106 dòng bị trần bỏ** (17h: 322 + 58; 18h: 294 + 47), trung bình 8–10 giây, đồng thời trên web tới **98 request**. **`P2028` ≈ 2.135 dòng / 24 giờ** (11/12: 533) — đỉnh **08:59 (484 dòng trong một phút)**, 08:46 (66), 09:54 (92), rồi 16h 179 · 17h 244 · 18h 223. Dòng lỗi đi kèm: `[Webhook TikTok] / [Webhook Shopee] Không ghi được vào hàng đợi bền … Unable to start a transaction in the given time` (giao dịch chờ kết nối quá 2 giây). Nguyên nhân cú 08:59: CHƯA tra.

**4. 86 % request chậm đến từ app điện thoại:** 2.281 / 2.654 dòng `nguồn app` (web 373), 80 chủ shop. Dấu vân tay: 20–28 request của **một** chủ shop qua app xong trong **cùng một giây** — 13:01:49 (24 lượt, một chủ shop), 13:09:38 (22), 17:35:38 (25), 18:07:11 (28: `quang-cao/tiktok`, `expenses`, `finance/analytics` ×3, `auth/me`, `warehouse/returns`…), 18:58:34 (23)… Route chậm nhiều nhất: `finance/analytics` 328, `analytics` 199, `quang-cao/shopee` 156, `cash-flow` 89, `warehouse/returns` 86, `subscription/me` 81, `cash-flow/refresh` 76 (max 31 s), `auth/me` 53. Chủ shop nhiều dòng nhất: 395 · 350 · 262 lượt (đều `app`).

**5. Mã app giải thích dấu vân tay** (`hubsell-mobile/src/lib/useAutoRefresh.ts`, có từ 03/10): 7 màn (Tổng quan, Tài chính, Quảng cáo, khối TikTok Ads, Kênh, Quầy…) tự tải lại khi app quay lại màn hình VÀ mỗi 60 giây. Tab giữ màn đã mở; hẹn giờ chỉ xét "app đang mở", không xét "màn đang được xem" → mỗi lần khách mở lại app, MỌI màn đã từng mở cùng bắn (Tổng quan 7 lượt + Tài chính 6 + …) và lặp mỗi phút khi app để mở. Web chỉ có 5 kết nối database → một cụm 25 request chiếm hết bể, mọi khách khác (kể cả web, `auth/me`, webhook) xếp hàng. Phần "chờ bể" hay "vòng sự kiện Node bị chặn" CHƯA tách được — web không đo độ trễ vòng sự kiện; cụm 13:17:41 (30 lượt của 4 chủ shop xong cùng giây) cho thấy cả tiến trình cùng chờ một thứ.

**6. Thuộc kế hoạch nào:** chặng 1 (`docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10) đã trả đĩa (đọc đĩa / giờ giảm ~một nửa) nhưng CHƯA đạt nghiệm thu phía request (đích: `P2028` < 20 / ngày, `[Đo request]` < 30 / giờ). Phần "nhịp 60 giây của app" nằm trong lát 4.3 (anh ĐÓNG 12/12 vì đo lúc đó không thấy lượt gọi trùng — mục 10.10 ghi còn lại). Số hôm nay đổi tiền đề đó. Không trình nâng gói / tăng bể kết nối. Trang HQ Sức khỏe lúc 20:4x vẫn mất 97,7 giây (đã biết, mục 10.5).

**7. Khảo sát lần hai + sửa (14/12 ~21:05–21:45; anh: "Khảo sát lại một lần nữa … rồi làm tiếp phần này").** Lượt quét log thứ hai (24 giờ tới 21:11): 2.670 dòng `[Đo request]`, app 2.293 (86 %). Gom thành cụm theo tài khoản (các dòng cách nhau ≤ 2 giây): 105 cụm ≥ 5 request; **99 cụm có request trùng y hệt (cùng đường dẫn + cùng mã băm tham số), 778 / 1.657 request trong cụm là bản trùng (47 %)**. Thành phần cụm khớp từng dòng với ba trang của Trang chủ trên app (Tổng quan 6 + Tài chính 4 + Quảng cáo 1 request). `P2028` 17h–21h: 600 / 600 dòng là webhook TikTok (459) / Shopee (141) không ghi được vào hàng đợi bền — tức người chịu trận đầu tiên của cụm request từ app là webhook của sàn. Gốc trong mã: `hubsell-mobile/src/lib/useAutoRefresh.ts` tải lại mọi màn đã dựng ở mỗi tín hiệu, không chống trùng. Đã sửa ở máy (app chỉ tải lại màn đang xem + chống trùng; máy chủ thêm dòng đo `[Đo trùng]` mỗi 10 phút, không đổi hành vi) — chi tiết, bảng đo trước / sau và phần CHƯA làm ở `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.11. Chưa commit / push / OTA. Chưa chốt: phút 08:59 (484 `P2028`, một tiến trình ôm 501 request cùng lúc).

**8. Rà lại + phát hành (14/12 ~21:50–22:35; anh: "Rà lại đi, nếu ok thì đẩy OTA cho cả 3 phiên bản cũ").** Thử trên máy ảo Android đạt (chỉ trang đang hiện tải theo nhịp, vuốt sang trang tải một lần, app quay lại không bắn trùng). Commit `e123ffb0`, push 22:39:20, web `/health` = `884bc863` lúc 22:41:01 (dòng `[Đo trùng]` đầu tiên chưa đọc). OTA kênh production: 1.6.1 nhóm `39e8981b`, 1.6.0 `90a1a72f`, 1.5.0 `3f0b4250`, 1.4.3 `52ed0835` (cách rút từng bản ở `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.11(f)). Đo lại `P2028` / ngày và `[Đo request]` giờ đỉnh sau ~24 giờ — CHƯA có số sau sửa.

**Cách đọc dòng `[Đo trùng]` (sau khi backend có bản này):** lọc log Render web theo `Đo trùng`. Mỗi dòng = 10 phút của MỘT tiến trình: `web N (trùng n), app mới N (trùng n), app cũ N (trùng n), khác N`. "App mới" = app đã nhận bản sửa (gửi tiêu đề `X-Hubsell-App`); "trùng" = lượt GET cùng người + cùng đường dẫn + cùng tham số tới khi lượt trước chưa trả lời xong. Nghiệm thu bản sửa app: "app mới" trùng gần 0; "app cũ" giảm dần theo số máy nhận OTA.

## 15/12/2026 ~13:00–13:35 — Anh gửi ảnh thẻ HQ (3 mục "Chú ý"): "RAM, database vẫn đủ sao thỉnh thoảng lại lỗi trong khi cũng không có nhiều người dùng" (CHỈ ĐO: log Render web + worker, SQL chỉ đọc Supabase, một lệnh liệt kê R2 bằng khóa ở máy dev; chưa sửa mã, chưa đổi cài đặt nào)

**1. ★ Kho video R2 "LỖI 11" = SỰ CỐ THẬT: khóa R2 bị từ chối.** Mọi lệnh R2 trả `403 AccessDenied`. Worker: 04:40 và 10:40 xóa 11 / 11 video lỗi (lượt cuối xóa được: 04:17 14/12, 30 video). Web: 108 lần "R2 mở lượt tải theo mảnh thất bại (403)" từ 09:30 tới 12:38 15/12. Video cuối cùng lên được: 16:03 14/12. Gốc: production vẫn dùng khóa THỬ `hubsell-video-thu`, ghi sẵn từ 14/11 là tự hết hạn ≈ 14/12/2026 (`docs/VIDEO-DONG-HANG-THIET-KE.md` dòng S4). Đã xác nhận trên Cloudflare: hết hạn 23:28 14/12; Billing bình thường. ✅ ĐÃ CHỮA 13:38 15/12 bằng khóa mới (lượt xóa 13:47: 11 / 11, lỗi 0). Chi tiết + cách chữa: mục 44 tài liệu đó. Gợi ý trên thẻ ("lượt sau tự thử lại") SAI với ca này: khóa hỏng thì thử lại không bao giờ được, và thẻ chỉ vàng trong khi khách không tải lên được.

**2. Ba gian TikTok rớt = hết hạn ủy quyền 30 ngày, không phải hỏng hàng loạt.** Cả ba (và JEAN TEA fashion 14/12) chuyển `DISCONNECTED` 12–22 giây SAU `refreshTokenExpireAt`; nối giữa tháng 11; ba chủ shop khác nhau. Khách phải tự ủy quyền lại. Thẻ ghi "sàn từ chối / thu hồi" vì webhook thu hồi của TikTok tới trước lượt quét hết hạn → nhãn lệch, đáng ra là "hết hạn ủy quyền".

**3. Dung lượng DB 62 %:** không phải lỗi (ổ 18 GB tự nở ở 90 %).

**4. Vì sao đủ RAM mà vẫn lỗi:** web chỉ có 5 kết nối database; vài câu dài giữ chỗ là request khác chờ → `P2028`. Đếm từ 00:00 tới 13:16 15/12: ≈ 620 `P2028` (08h 154 · 09h 131 · 10h 119 · 11h 89 · 12h 42), phút đỉnh 10:59 (76), 08:16 (56) — CHƯA rõ nguyên nhân hai phút này. Chưa đủ 24 giờ sau bản sửa app nên CHƯA kết luận mức giảm. `[Đo trùng]`: app mới trùng ít, app cũ vẫn trùng nhiều (13:01–13:11: 257 / 633).

**5. ★ Gốc mới tìm ra — `GET /api/dashboard/summary` (`backend/src/routes/dashboard.ts`):** câu "5 đơn mới nhất" `findMany({ where: { channel: scope }, orderBy: createdAt desc, take: 5 })`. EXPLAIN production: đi ngược `Order_createdAt_idx` trên cả bảng ≈ 1,67 triệu đơn. Shop ít / không có đơn thì phải lật hết bảng → 120 giây, `57014 statement timeout`, trả 500. Bằng chứng: tài khoản HQ (1 gian, 0 đơn) 500 sau 120,0 s lúc 09:21 và 13:10 15/12; một shop mới 0 đơn 120,0 s lúc 21:51 14/12; một shop 5.821 đơn 63–76 s ba lần sáng 15/12. Mỗi lượt giữ một trong 5 kết nối. **Danh sách `recentOrders` KHÔNG nơi nào dùng** (web chỉ khai kiểu ở `lib/api.ts`, app không gọi) → bỏ hẳn câu này là hết. **✅ ĐÃ BỎ trong mã ~14:00 15/12 (anh: "Ừ, bỏ đi"), LIVE `132ca0eb` 13:58 15/12:** gỡ câu `findMany` + trường `recentOrders` ở `routes/dashboard.ts`, gỡ kiểu `RecentOrder` ở `frontend/src/lib/api.ts`; bốn số còn lại giữ nguyên. Kiểm local: build backend + web sạch; shop 9.272 đơn 93 ms, shop 0 đơn 21 ms, tổng tiền khớp đối chiếu. Sau push tới 14:09: log chưa có dòng chậm / lỗi nào của `/api/dashboard/summary` (mới ~11 phút, chưa đủ để kết luận). Log ghi vài lượt đường này "nguồn app" = request KHÔNG có tiêu đề Origin; mã app (mọi nhánh, cả lịch sử) không gọi đường này, chưa rõ máy khách nào.

**6. ★ Nghẽn 13:58–14:07 15/12 ngay sau deploy (không do `132ca0eb`, bản này chỉ bớt một câu):** nhiều đợt 30–70 request cùng chạy, `/api/analytics` 40–55 s, `P2028` dồn dập tới 14:07, lẻ tẻ 14:08; 14:10 database hết câu kẹt. Bắt tại trận bằng `pg_stat_activity` 14:03: đếm `webhook_events` 114 s và câu "đỉnh đơn / ngày" 81 s + 37 s CHẠY CHỒNG, đều chờ đọc đĩa = HAI lượt `collectHealth` cùng lúc: (a) worker `health-watch.ts` chụp số 90 giây sau MỖI lần khởi động (`platform_health_snapshots` 15/12: 10:41, 13:40, 14:04 — thiết kế là 2 lần / ngày); (b) trang HQ Sức khỏe `/api/admin/health` 314,9 s, tính lại từ đầu mỗi lần mở. Đợt đầu 13:58 có trước cả hai lượt này nên khởi động lại máy cũng góp phần; chưa tách được tỷ lệ. **✅ ĐÃ SỬA trong mã 15/12 (anh: "Ừ, sửa đi"), LIVE `0f481ca9` 14:29 15/12:** (a) `health-watch.ts` hỏi mỗi 30 phút, chỉ chụp khi bản gần nhất trong DB VÀ lần thử gần nhất đều đã đủ 12 giờ → deploy không kéo theo lượt chụp, lượt lỗi không chụp lại dồn dập; (b) `/api/admin/health` gọi `collectHealthForPage`: bốn số nặng (đơn / ngày, đỉnh đơn 30 ngày, webhook / ngày, chủ shop có đơn 30 ngày) lấy từ bản chụp ≤ 36 giờ, số nào bản mới nhất ghi 0 vì bị cắt giờ thì lùi về bản trước; mọi dấu hiệu vận hành (gian rớt, hàng đợi, RAM, kho video…) VẪN đọc tươi, cố ý không đệm cả trang; chưa có bản chụp thì tự tính qua `StaleCache`. Trang ghi thêm "đơn, webhook chụp lúc …". Kiểm: 33 test xanh, build backend sạch, nhìn trang ở local đúng số bản chụp. Sau deploy, đo tới 14:34: KHÔNG có bản chụp mới (bản cuối vẫn 14:04), worker không chạy câu nặng, log chậm chỉ lẻ tẻ 5–34 s (tối đa 11 request cùng chạy, so với 30–70 lần trước), `P2028` 25 lần trong 14:29–14:30 rồi dứt (trùng lúc in tem hàng loạt 30–34 s, chưa rõ gốc). Bản chụp 14:04 đúng là hỏng hai số (log worker: không đọc được webhookLog.count, order.peakDay) nên trang đang lùi về bản 13:40 cho hai số đó. `/api/dashboard/summary` của một shop thật 2,7 s lúc 14:35, không lượt nào vượt 5 s từ 13:58. ✅ `/api/admin/health` đo 14:36 bằng tài khoản HQ: 0,86 s (trước: 49–315 s); thẻ kho video hết báo lỗi. Nhãn "chụp lúc" là giờ bản mới nhất, số phải lùi bản (webhook, đỉnh đơn) có thể cũ hơn. Báo cáo nhà đầu tư `/api/admin/investor-report` 45–61 s khi phải tính lại (đã có đệm 1 giờ / 24 giờ trong RAM, deploy là mất đệm): **✅ LIVE `e858d5dc` 14:47 15/12 (anh: "Ừ, sửa luôn")** — `services/investor-activity.ts` thay hai câu ghép cả bảng đơn (phễu "đã có đơn", cohort 6 tháng) bằng `LATERAL … LIMIT 1` theo từng gian; `EXPLAIN ANALYZE` production: 0,36 s và 1,4 s (bản cũ TB 2,8 / 5,3 s, max 120 / 115 s). Báo cáo cũ và mới giống hệt trên DB dev. Câu GMV 12 tháng GIỮ NGUYÊN, vẫn quét bảng đơn (TB 2,7 s, max 27 s). **Đo thật 14:52, lượt đầu sau deploy: 21,1 s** (trước 45–61 s; mỗi bên chỉ 1–2 lượt), hai câu mới 2,6 s + 5,6 s — CHẬM hơn số EXPLAIN ở trên, đừng lấy 0,36 / 1,4 s làm chuẩn; phần còn lại chủ yếu là GMV (suy ra, không đo riêng). Lượt hai có đệm: 0,17 s. Deploy này không có request ≥ 5 s hay `P2028` nào từ 14:47 tới 14:52. Cùng nhóm, lượt đầu sau deploy: `/api/admin/stats` 9,9 s, `/api/admin/users` 14,5 s; hai lượt chụp / ngày của worker vẫn nặng như cũ, rơi quanh 2 giờ sáng / chiều. 08:16 và 10:59 sáng 15/12 vẫn chưa rõ gốc. Lúc 13:08–13:10 hai request HQ (`/api/admin/health` 132 s + `dashboard/summary` 120 s) giữ 2 / 5 kết nối, cùng lúc ~29 request app chờ 5,8 giây.

**6. Quét tem không ra đơn chờ tới 106 giây:** `/api/orders/lookup` 404 sau 65–106 giây (11 lượt, 09:30–11:14, ba chủ shop, đều từ app). Do nhánh "tự chữa lành" đồng bộ LẦN LƯỢT mọi gian 2 ngày ngay trong request khi tra trượt; thời gian chủ yếu chờ sàn. Cố ý từ trước, chưa đề xuất đổi.

**7. Supabase báo bảo trì 21:15–22:15 tối 15/12 (giờ VN):** chỉ lớp quản trị (bảng điều khiển, tạo / đổi project); trang trạng thái ghi project đang chạy vẫn tiếp tục. Đừng đổi cài đặt Supabase trong khung này.

## 18/12/2026 ~00:25–00:55 — Đo lại sau bản sửa app (anh: "Đo lại đi"; CHỈ ĐO)

`P2028` ≈ 2.250 / 24 giờ (14/12: 2.135) → chưa giảm. Request ≥ 5 giây 2.593 (14/12: 2.760), phần từ app giảm 28 %. Khoảng 90 % `P2028` là webhook TikTok / Shopee không giành được kết nối database. Gốc mới: mỗi lần deploy worker quét lại 150 ngày bảng đơn (~3 GB, 4–6 phút). Máy web không đuối. Số đầy đủ và đề xuất: `docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.12.

## 5. Giao diện `/admin/health` (lá quyền mới `hq.health`, sidebar "Sức khỏe")

1. **Hàng KPI** (StatCard sẵn): Gian hoạt động (chip theo sàn) · Chủ shop hoạt động ·
   Đơn/ngày (7d) · Worker (OK / N gian trễ) · DB (MB, % gói) · RAM (% gói).
2. **Timeline dọc** các mốc: đã qua ✓ (ngày), **đang ở** (nổi bật), sắp tới (ETA
   "≈ 23 ngày nữa"), xa. Mỗi mốc mở ra: điều kiện + giá trị hiện tại, gói nâng +
   chi phí, checklist với ô "Đã làm" (ghi doneAt/doneBy + audit log).
3. **Gợi ý hôm nay**: tối đa 3 việc, sinh từ dấu hiệu đỏ/vàng + mốc kế tiếp.
4. **Dấu hiệu vận hành**: bảng ngưỡng ↔ giá trị, màu xanh/vàng/đỏ.
5. **Xu hướng 30 ngày**: sparkline gian / đơn-ngày / DB MB từ snapshot.

Chỉ đọc + tick checklist; không có nút nào gọi sàn hay đổi cấu hình.

## 6. Kế hoạch code (mỗi bước một commit)

1. Schema + migration: `platform_health_snapshots`, `platform_capacity_milestones`.
2. `config/capacity-plan.ts` (mốc, ngưỡng, gói đang dùng, giá) + test hàm thuần
   (điều kiện chạm, ETA hồi quy, sinh gợi ý).
3. `services/platform-health.ts`: collector 3 lớp + snapshot + đánh giá dấu hiệu.
4. `workers/health-watch.ts`: 10' dấu hiệu, 60' snapshot + mốc, 08:00 dự báo;
   gắn vào `workers/index.ts`; log-cleanup dọn snapshot > 90 ngày.
5. `routes/admin-health.ts`: GET /api/admin/health (tổng hợp), GET /history,
   POST /milestones/:key/done|undone (audit log). Lá `hq.health` ở 2 registry.
6. FE `/admin/health` + mục sidebar + preset quyền Kỹ thuật/Quản lý.
7. Docs (file này cập nhật "đã làm"), memory, chạy thử local, push.

Ước lượng: 1 buổi rưỡi. Rủi ro: truy vấn `pg_database_size`/`pg_stat_activity`
cần quyền trên Supabase (role thường được phép); nếu bị chặn thì hiện "không đọc
được", không vỡ trang.

## 7. Đã code (12/09 khuya) — khác biệt so với thiết kế

- **KHÔNG email, KHÔNG chuông** (anh Trung chốt 12/09 khuya: "làm trong HQ để anh theo
  dõi, chạm ngưỡng thì báo đỏ lên là được"). Mục 4 ở trên chỉ là thiết kế ban đầu,
  đã bỏ. Worker chỉ chụp snapshot **2 lần/ngày** (anh chốt "cho nhẹ") + ghi reachedAt mốc vừa chạm; trang có dải
  trạng thái đầu trang đỏ/vàng/xanh theo dấu hiệu. Tắt worker: `HEALTH_WATCH_OFF=1`.
- Files: `config/capacity-plan.ts` (gói đang dùng CURRENT_INFRA + ngưỡng + 7 mốc M0–M6
  + hàm thuần, test 9 ca), `services/platform-health.ts` (collector 3 lớp, mọi truy
  vấn bọc `safe()` — bảng thiếu/quyền pg_* bị chặn không vỡ trang), `workers/
  health-watch.ts` (10'/60'/08h VN), `routes/admin-health.ts` (GET /api/admin/health,
  POST /health/milestones/:key/done|undone → audit `health.milestone.*`), FE
  `frontend/src/app/admin/health/page.tsx` (dải trạng thái đỏ/vàng/xanh, KPI 6 ô, gợi ý, timeline dọc tick được,
  dấu hiệu, sparkline 30 ngày, bảng lớn nhất).
- Bảng mới: `platform_health_snapshots` (dọn >90 ngày ở log-cleanup),
  `platform_capacity_milestones`; thêm index `Order(createdAt)` cho thống kê toàn
  nền tảng (trước đây quét cả bảng).
- **Khi nâng gói thật: sửa `CURRENT_INFRA` trong capacity-plan.ts** (Render/Supabase
  không lộ gói qua API) rồi tick "Đã làm xong mốc này" trên trang.
- Chưa làm: dự báo cần ≥7 snapshot ngày (có sau 1 tuần chạy); RAM đo tiến trình
  đang trả lời request (web) — khi tách worker, số RAM worker chưa hiện (bổ sung sau).

**Thêm dấu hiệu "Bộ đếm kho (hàng đang giữ)" 26/11/2026** (`worker.stockCounter`; `services/stock-committed.ts` → `collectStockCounterHealth`, `stockCounterSignal`; lý do ở `docs/QUAN-LY-KHO-CHUAN-QUOC-TE.md` mục 20.2 + 21.1):

- Từ 26/11 mọi shop cộng thẳng bộ đếm "đang giữ" vào cột Tồn kho, nên bộ đếm lệch là khách thấy Tồn kho sai. Dấu hiệu đọc hai dòng `maintenance_jobs` (`stock-committed-check`, `stock-committed-sweep`) theo khóa chính, không đụng bảng đơn.
- ĐỎ: lần đối chiếu gần nhất có lệch cứng; đối chiếu quá 26 giờ chưa chạy (nhịp 24 giờ + 2 giờ dư) hoặc chưa từng chạy; `STOCK_COMMITTED_OFF=1` đang bật. VÀNG: quét bù lỗi 3 nhịp liền (cùng quy ước "lỗi ≥ 3 lượt" của các dấu hiệu khác). Ảnh chụp trước 26/11 không có trường này nên không vẽ dấu hiệu.
- Khi đỏ: không tự sửa số; đọc log worker `[stock-committed]`; cần gấp thì đặt `STOCK_MODEL_FORCE=LEGACY` trên web để mọi shop về cách hiển thị cũ.

## 26/12/2026 — Thẻ "Bảng điểm tốc độ" (lát 0 chặn lây; commit 15:21 26/12, lên production theo lịch đẩy 23:05 26/12)

Thẻ mới, nằm trên thẻ "Câu lệnh đọc đĩa nhiều nhất": mỗi ngày (giờ Việt Nam, 14 ngày) một dòng gồm lỗi hết kết nối database (`P2028` + `P2024`), webhook bị trả 500, request từ 5 giây, số request chậm của giờ đông nhất, tổng request, tỷ lệ chậm, và nhãn Đạt / Chưa đạt / Đang đo theo đích đặt 11/12 (dưới 20 lỗi hết kết nối mỗi ngày, giờ đông nhất dưới 30 request chậm). Máy chủ web tự đếm và ghi mỗi phút vào `request_hourly_stats`; thẻ chỉ đọc. Thay cho việc đếm tay từ log Render. Chi tiết, đã kiểm / chưa kiểm: `docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md` mục 11.
