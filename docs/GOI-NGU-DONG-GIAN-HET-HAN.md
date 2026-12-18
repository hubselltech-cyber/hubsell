# Ngủ đông gian hàng khi gói hết hạn quá ân hạn

> 15/10/2026 — anh Trung chốt: *"gian hết gói rồi quá 7 ngày ân hạn thì ngừng luôn
> việc cập nhật đơn hàng, tốn hạ tầng mà chẳng được gì"*. Tài liệu này là nguồn
> sự thật của cơ chế; mã ở `backend/src/services/plan-hibernation.ts` và
> `backend/src/workers/plan-hibernate.ts`.
>
> **12/12/2026 — ân hạn 7 → 2 ngày** cho kỳ hạn kết thúc từ 01/01/2027 (mục 9). Các chỗ ghi
> "7 ngày" bên dưới là luật lúc viết; kỳ kết thúc trước mốc vẫn theo 7 ngày.

## 1. Vì sao đổi luật

Luật 22/08 (đầu `plan-enforcement.ts`): hết gói chỉ **khóa tầng giá trị gia tăng**
(tài chính, thuế, trợ lý, quảng cáo); đơn + tồn kho **không bao giờ ngắt đồng bộ**.

Thực tế: gói mặc định là **dùng thử 14 ngày**, nên phần lớn gian "hết hạn" là người
thử rồi bỏ. Với mỗi gian như vậy hệ thống vẫn trả: tầng nhanh quét đơn (giãn tới
60'), tầng giờ đối soát phí/payout, webhook ghi đơn + đẩy tồn, ghi sổ cái, đối soát
tồn 6h. Ở mốc thiết kế 50.000 khách, gian "ma" có thể nhiều hơn gian trả tiền.

## 2. Luật mới

| Tình huống | Tầng giá trị gia tăng | Đồng bộ đơn / tồn kho |
|---|---|---|
| Vượt trần đơn quá ân hạn (lý do `ORDERS`) | Khóa | **Vẫn đồng bộ** (luật 22/08 giữ) |
| Hết gói quá ân hạn (lý do `EXPIRED`) — 2 ngày từ 01/01/2027, trước đó 7 ngày (mục 9) | Khóa | **Ngủ đông** |

Ngủ đông = cột `Channel.hibernatedAt` khác NULL trên mọi gian sàn (Shopee, Lazada,
TikTok; gian OFFLINE không đụng) của chủ shop đó:

- Worker **quét đơn / đối soát / ads / xung ads** (`order-auto-sync`) bỏ qua gian.
- **Đối soát tồn 6h** (`stock-reconcile`), **đẩy tồn** (`stock-push-worker`: việc
  chờ bị xóa như gian đã ngắt), **đồng bộ hàng hóa** (`product-catalog-sync`) bỏ qua.
- **Webhook sàn**: route vẫn trả 200 (trả lỗi là Shopee tắt push của cả app), ghi
  `webhook_events` + xếp việc như thường; **bộ xử lý việc** gặp gian ngủ đông thì trả
  ghi chú `HIBERNATED_SKIP_NOTE` → việc xong, không ghi đơn, không thử lại. Lazada
  một seller nối nhiều tài khoản: chỉ bỏ gian ngủ, gian của tài khoản còn gói vẫn xử lý.
- **Nút Đồng bộ tay** (`/channels/:id/sync-orders`, `/sync-settlements`) trả 403
  `PLAN_LOCKED` / `EXPIRED` kèm câu mời gia hạn; tự chữa lành khi tra đơn (`orders.ts`)
  và quét đơn hoàn (`warehouse.ts`) bỏ gian ngủ.
- **Nhắc ủy quyền lại Lazada** bỏ gian ngủ (không làm phiền khách đã bỏ).
- **CHỈ worker làm mới token còn chạy**: refresh token Shopee sống 30 ngày, không
  xoay thì khách quay lại phải ủy quyền lại từng gian — mất điểm "gia hạn là xong".
- **HQ Sức khỏe**: gian ngủ đông không tính vào "gian trễ quét" (`platform-health`).
- **Không xóa gì** — cam kết "không xóa dữ liệu" trong hồ sơ Bộ Công Thương
  (`THONG-BAO-BO-CONG-THUONG.md` khoản 16) giữ nguyên.

### Vì sao đẩy `next*SyncAt` về năm 2100

Chỉ mục quét là `(status, nextFastSyncAt)` (và tương tự cho xung ads, hàng hóa).
Nếu chỉ thêm điều kiện `hibernatedAt IS NULL`, hàng nghìn gian ngủ đông có
`nextFastSyncAt` trong quá khứ vẫn nằm **đầu** vùng quét của chỉ mục và bị đọc rồi
lọc bỏ **mỗi tick 20 giây**. Đẩy mọi `next*At` về `HIBERNATE_FAR_FUTURE`
(01/01/2100) thì gian rơi hẳn ra ngoài vùng `<= now`; `hibernatedAt: null` trong
truy vấn chỉ là dây an toàn thứ hai. Không để NULL vì `nextFastSyncAt IS NULL` /
`nextAdsPulseAt IS NULL` nghĩa là "chưa chạy bao giờ → quét ngay".

> 22/10/2026: cùng worker và cùng mốc ân hạn, bước 2 chuyển hồ sơ chăm sóc CRM HQ sang
> "Đã rời bỏ"; thanh toán chuyển "Đang dùng ổn định" cùng giao dịch đánh thức gian —
> xem [HQ-CRM-TU-CHUYEN-TRANG-THAI.md](HQ-CRM-TU-CHUYEN-TRANG-THAI.md).

## 3. Đặt cờ: worker `plan-hibernate`

- Nhịp **6 giờ**, lượt đầu 5 phút sau khi bật — **số tự chọn** (ân hạn tính theo
  ngày, không cần dày). Tắt bằng env `PLAN_HIBERNATE_OFF=1` (đường lui: gian đã
  ngủ vẫn ngủ; muốn thức hết thì chạy SQL mục 6).
- Điều kiện (`hibernationCandidatesWhere`): kỳ hạn quá ân hạn — `pastExpiredGraceWhere`, mục 9
  (lúc viết: `subscriptions.currentPeriodEnd < now − 7 ngày`)
  (chỉ mục sẵn trên `currentPeriodEnd`), chủ không phải tài khoản điều hành nền
  tảng, và còn ít nhất một gian sàn `ACTIVE` chưa có cờ. Không lọc theo `status`
  thuê bao: `CANCELLED`/`EXPIRED` có kỳ hạn cũng ngủ — cùng cách suy `expired` của
  `getOwnerPlanState`. Khách cũ chưa được gán thuê bao không có dòng → không bao giờ
  bị ngủ nhầm.
- Đọc theo trang 200 bằng `id > cursor` trong WHERE (22/10/2026 sửa: trước dùng `cursor +
  skip 1` của Prisma, nhưng thuê bao của trang trước vừa đặt cờ hết "còn gian thức" → dòng
  cursor rơi khỏi lọc → `skip 1` bỏ sót một chủ mỗi trang, lượt sau mới nhặt); mỗi trang
  **một** `UPDATE ... WHERE userId IN (...)`
  đặt cờ + đẩy `next*At`; một chuông `plan_expiry` cho mỗi chủ (title cố định → `notify`
  tự khử trùng 24h). Idempotent: chạy lặp vô hại.
- Độ trễ tối đa giữa lúc khóa tầng giá trị gia tăng và lúc ngủ đông là một nhịp
  worker (≤ 6h) — màn khóa nói "đang tạm ngừng" trong khoảng đó là sớm vài giờ,
  chấp nhận.

## 4. Đánh thức: trong giao dịch thanh toán

`recordPackagePaymentTx` (payOS, Ví Hubsell, Apple IAP, HQ ghi tay — mọi đường ghi
kỳ hạn mới) gọi `wakeHibernatedChannelsTx(tx, ownerId, occurredAt)` **ngay sau
upsert thuê bao, cùng giao dịch**: xóa cờ, mọi `next*At = now`, `syncBackoffLevel = 0`.
Kỳ hạn mới và lệnh quét lại là một sự thật — không có khe "đã trả tiền mà vẫn
chưa đồng bộ". Nhịp 20s của worker nhặt gian trong vòng một tick.

**Mốc nước không đụng** (`ordersWatermarkAt`, lát 3.2 giai đoạn 3): lượt quét đầu
sau khi thức đọc từ mốc cũ − 30' tới now, tự chia cửa sổ 15 ngày (giới hạn Shopee),
trần `WATERMARK_FLOOR_DAYS` = **90 ngày** (`WAKE_CATCHUP_MAX_DAYS`, số tự chọn —
trùng trần nạp lịch sử gian mới). Ngủ lâu hơn 90 ngày thì phần cũ hơn coi như nối
mới; khách cần thì bấm Đồng bộ tay.

Hạn chế đã biết sau khi thức:
- Đối soát **phí thật** (escrow/settlement) chỉ vét `SETTLE_DAYS_BACK` = 7 ngày;
  đơn hoàn 2–7 ngày. Đơn trong lúc ngủ có đủ dòng đơn + phí ước tính, phí thật của
  phần cũ hơn 7 ngày không được đối chiếu lại (TikTok có cờ `settlementRebuildPending`
  dựng lại toàn bộ bản kê, chưa gắn tự động — làm khi có khách thật cần).
- Việc đẩy tồn bị xóa lúc ngủ: lượt đối soát tồn 6h cân lại khi thức.

## 5. Câu chữ với khách (đã đổi 15/10)

Chỉ đổi **nhánh hết hạn**; nhánh vượt trần đơn vẫn nói "đơn vẫn đồng bộ đầy đủ".

| Nơi | Câu mới |
|---|---|
| 403 `requirePlanUnlocked` lý do EXPIRED | gia hạn để … nối lại đồng bộ đơn hàng, tồn kho (đang tạm ngừng); dữ liệu đã có giữ nguyên |
| 403 nút Đồng bộ tay gian ngủ | `HIBERNATED_HTTP_MESSAGE` |
| Chuông hết hạn (trước / sau khóa) | sau ngày X … đồng bộ tạm ngừng / đang tạm ngừng — thanh toán là mở lại, đơn phát sinh được kéo bù |
| Chuông lúc đặt cờ | "Đồng bộ đơn hàng và tồn kho đã tạm ngừng — gói X hết hạn quá 7 ngày" |
| Web `plan-quota-guard` (dải + màn khóa), `/settings/plan` | tương tự, nhánh `expired` |
| Mobile `plan-ui.ts`, `PlanLockedCard` | trung tính theo luật store: "đang tạm ngừng; dữ liệu đã có giữ nguyên", **không** nhắc gia hạn |

Landing `/terms`, `/quy-che` không hứa gì về đồng bộ → không sửa. Mobile đổi chữ chỉ
có hiệu lực ở bản dựng sau (build 1.0 (11) đang chờ Apple duyệt vẫn mang câu cũ).

## 6. Vận hành

Đo trước/sau (Supabase chỉ đọc):

```sql
-- Gian của chủ hết gói quá 7 ngày, đã ngủ / còn thức
select c."channelName",
       count(*) filter (where c."hibernatedAt" is not null) as dang_ngu,
       count(*) filter (where c."hibernatedAt" is null)     as con_thuc
from "Channel" c
join subscriptions s on s."userId" = c."userId"
where c.status = 'ACTIVE' and c."refreshToken" is not null
  and c."channelName" in ('SHOPEE','LAZADA','TIKTOK')
  and s."currentPeriodEnd" < now() - interval '7 days'
group by 1;
```

Log cần thấy sau deploy: `[plan-hibernation] BẬT — mỗi 6h …`, rồi
`[plan-hibernation] Đặt ngủ đông N gian của M chủ shop …` ở lượt đầu (≈5' sau khởi
động); khi khách trả tiền: `[plan-hibernation] Chủ … gia hạn → đánh thức N gian`.

Đánh thức tay toàn bộ (đường lui khẩn, cùng dữ liệu `wakeChannelData`):

```sql
update "Channel" set "hibernatedAt" = null, "nextFastSyncAt" = now(), "nextHourlySyncAt" = now(),
  "nextAdsSyncAt" = now(), "nextAdsPulseAt" = now(), "syncBackoffLevel" = 0
where "hibernatedAt" is not null;
```

## 7. Chưa làm / việc sau

- Thẻ "Gian ngủ đông" trên HQ → Sức khỏe (đếm theo sàn) — hiện chỉ có log + SQL trên.
  ✅ 16/10/2026 một phần: dấu hiệu "Mốc nước quét đơn" in "· N ngủ đông (không tính)" và loại gian
  ngủ đông khỏi phép đếm trễ (sáng 16/10 lượt ngủ đông đầu tiên làm HQ báo vàng oan "RUXI 233'");
  thẻ riêng đếm theo sàn vẫn chưa làm.
- Dọn dữ liệu của khách bỏ hẳn sau N tháng: **không** thuộc lát này (anh đã đóng
  `hubsell-data-retention`, đừng tự mở lại).
- Test tích hợp trên database cho `hibernateExpiredOwners` / `wakeHibernatedChannelsTx`
  (hiện chỉ test hàm thuần, 11 ca `plan-hibernation.test.ts`).

## 8. Số đo 04/12/2026: gian ngủ đông còn tốn gì, và việc xóa dữ liệu khách bỏ

Anh Trung 04/12 bảo xóa dữ liệu một khách dùng thử đã rời bỏ (1 gian TikTok, ngủ đông
từ 08/11) rồi hỏi xóa có đỡ băng thông không. Đo trên prod bằng SQL chỉ đọc, **chưa xóa gì**.

**Khách đó chiếm gì:** 136.724 đơn (khoảng 10,6 % bảng đơn), 159.806 dòng hàng, sổ cái
136.724 + 159.806 dòng, 81.136 bản kê TikTok, 5.659 thông báo, 4.337 chiến dịch, 2.260
sản phẩm sàn; ước 0,65 GB trên 8,46 GB (ước theo tỉ lệ dòng). GMV khoảng 10,8 tỷ, nằm
trong biểu đồ GMV 12 tháng của báo cáo nhà đầu tư HQ. Chưa từng trả tiền, không có phiếu
Sổ quỹ, không nhân viên, không tài khoản nào khác nối cùng gian. Mọi khóa ngoại về
`User` / `Channel` / `Order` trên prod đều CASCADE hoặc SET NULL; `notifications` không
có khóa ngoại nên phải xóa riêng.

**Gian ngủ đông còn tốn gì:** worker không gọi sàn nữa, nên phần băng thông gọi sàn đã
hết từ lúc ngủ. Thứ còn lại là webhook: sàn vẫn đẩy, route vẫn ghi `webhook_events` +
xếp việc (thiết kế mục 2). Riêng gian trên 7.800 – 10.100 webhook / ngày. Toàn hệ thống
24 giờ tới tối 04/12:

| Gian | TikTok | Shopee |
|---|---|---|
| Đang hoạt động | 37.245 (123 gian) | 15.218 (94 gian) |
| Ngủ đông | 35.819 (63 gian) | 5.540 (52 gian) |
| Không có trong DB | 10.519 (12 gian) | 4.842 (6 gian) |
| Đã ngắt | 351 (5 gian) | 1.978 (9 gian) |

Tức khoảng 59.000 / 111.500 webhook một ngày (53 %) là của gian không cho ra kết quả.
Chưa đo phần này chiếm bao nhiêu CPU / IO của database.

**Xóa dữ liệu KHÔNG dừng được webhook:** gian mất khỏi DB thì webhook vẫn tới, vẫn ghi +
xếp việc, việc kết thúc bằng ghi chú "shop chưa kết nối Hubsell" (dòng "Không có trong DB"
ở bảng trên chính là ca này). Muốn sàn thôi đẩy thì ủy quyền phía sàn phải hết.

**Vướng cam kết đã công bố:** Điều khoản dịch vụ ("Dữ liệu của bạn không bị xóa vì hết hạn
gói"), Quy chế Điều 16 khoản 1 (ii), trang Thanh toán và hồ sơ Bộ Công Thương khoản 16 đều
ghi hết hạn gói thì dữ liệu không bị xóa; Chính sách bảo mật mục 8 ghi dữ liệu kinh doanh
lưu suốt thời gian khách duy trì tài khoản. Khách này đúng ca hết hạn dùng thử, không yêu
cầu xóa. Hubsell tự xóa là trái câu chữ đang công bố (em đọc nguyên văn, chưa phải ý kiến
luật sư). ⏳ Chờ anh quyết.

## 9. 12/12/2026 — ân hạn hết gói 7 → 2 ngày (anh Trung chốt)

**Vì sao.** Khách mua từng tháng trả trễ thì kỳ mới tính **từ ngày thu tiền**
(`recordPackagePaymentTx`: chỉ nối tiếp khi kỳ cũ còn hạn), nên mỗi ngày ân hạn là một ngày
miễn phí: 7 × 12 = 84 ngày / năm → khó bán gói năm. Em nêu thêm cách bịt hẳn (trừ ngày ân
hạn vào kỳ mới); anh chốt: **"2 ngày và không trừ ngày ân hạn. 24 ngày vẫn chấp nhận được"**
— ⛔ đừng đề xuất lại việc trừ ngày ân hạn / nối kỳ lùi về ngày hết hạn.

**Mã (commit `8e800f3a`, push 21:43 12/12).** `backend/src/services/plan-enforcement.ts`:

- `EXPIRED_GRACE_DAYS = 2`, `EXPIRED_GRACE_DAYS_LEGACY = 7`,
  `EXPIRED_GRACE_CHANGE_AT = 00:00 01/01/2027 giờ Việt Nam`.
- `expiredGraceDaysFor(periodEnd)`: kỳ hạn **kết thúc từ mốc trở đi** → 2 ngày; kết thúc trước
  mốc → vẫn 7 ngày. `expiredLockDeadline(periodEnd)` = mốc khóa trên màn khách.
- `pastExpiredGraceWhere(now)`: MỘT điều kiện Prisma cho cả worker ngủ đông
  (`hibernationCandidatesWhere`) lẫn CRM rời bỏ (`careChurnCandidatesWhere` + dây an toàn
  trong `churnExpiredOwners`); test quét từng giờ quanh mốc xác nhận nó khớp `expiredLockDeadline`.
  `hibernationCutoff` đã gỡ.
- `/api/subscription/me` trả thêm `expiry.graceDays`; app mobile dùng cho câu nhắc trước hạn
  (`plan-ui.ts`, trước ghi cứng "Sau đó 7 ngày" — **cần OTA**, bản app cũ vẫn in 7).
- Chuông lúc đặt cờ + nhật ký CRM ghi đúng số ngày của kỳ đó. Chữ HQ: "quá 2 ngày ân hạn".
- KHÔNG đổi: ân hạn vượt trần đơn (`ORDER_GRACE_DAYS` = 7, dùng thử / thuê bao chưa trả tiền),
  hạn trả phí vượt 1 ngày, luật tính kỳ mới, nhịp worker 6 giờ.

**Vì sao có mốc hiệu lực.** (1) Điều khoản mục 7, Chính sách thanh toán mục 3, Quy chế mục 13 và hồ
sơ Bộ Công Thương khoản 16 đang ghi "ân hạn 7 ngày"; Điều khoản mục 15 buộc báo trước tối
thiểu 15 ngày. (2) Khách đang ở ngày 3–7 của ân hạn đã nhận chuông ghi rõ ngày khóa. Mốc
01/01/2027 là **mặc định em tự chọn** (12/12 + 15 ngày = sớm nhất 27/12, làm tròn sang đầu
năm) → Điều khoản mới phải đăng **trước 17/12/2026**; không kịp thì lùi hằng số. Lượt khóa
đầu tiên theo mức 2 ngày: 03/01/2027.

**Hệ quả đã nêu với anh.** Ba việc cùng dời về ngày thứ 2 (khóa tính năng nâng cao, ngủ đông,
CRM "Đã rời bỏ"); dùng thử thực tế 14 + 2 = 16 ngày (trước 21); khách chuyển khoản tay tối
thứ Sáu có thể ngủ đông trước khi HQ ghi nhận (thức lại ngay khi ghi nhận, tự kéo bù đơn).
Worker chạy 6 giờ một lượt nên ngủ đông thật rơi vào 2 ngày → 2 ngày 6 giờ sau hạn.

**Câu chữ pháp lý — anh duyệt 12/12 tối ("Duyệt, sửa landing", gồm cả mốc 01/01/2027); ĐÃ SỬA,
commit `4eb1f88` kho `hubsell-landing`, push 21:43 12/12**: ba trang dưới + `updatedAt`
cả ba = 12/12/2026 + `TERMS_VERSION = "2026-12-12"` ở `backend/src/lib/legal.ts`. Đã mở landing
local soi ba trang: đúng câu, đúng ngày cập nhật, không còn "ân hạn 7 ngày rồi", không lỗi
console. Đăng 12/12, trước hạn 17/12 → mốc 01/01/2027 đủ 15 ngày báo trước. Production: web `/health`
= `8e800f3a` lúc 21:45:23, ba trang trên hubsell.vn có câu mới lúc 21:46; chưa kiểm service worker
(nơi chạy ngủ đông + CRM) và web app trên Vercel.

- `/terms` mục 7 (dòng 150): "Hết hạn gói: trong thời gian ân hạn 2 ngày kể từ ngày hết hạn,
  Hubsell vẫn đồng bộ đơn hàng, tồn kho và giữ đủ tính năng. Quá ân hạn mà chưa gia hạn, các
  tính năng nâng cao tạm khóa và việc đồng bộ đơn hàng, tồn kho tạm ngừng cho đến khi gia hạn;
  khi gia hạn, đồng bộ nối lại ngay và đơn phát sinh trong lúc tạm ngừng được kéo bù (tối đa 90
  ngày). Dữ liệu của bạn không bị xóa vì hết hạn gói. Kỳ hạn kết thúc trước ngày 01/01/2027
  vẫn áp dụng thời gian ân hạn 7 ngày."
- `/payment` mục 3 (dòng 82): "Không tự động gia hạn: hết kỳ mà chưa có thanh toán mới, tài khoản
  chuyển sang ân hạn 2 ngày (kỳ hạn kết thúc trước 01/01/2027: 7 ngày) rồi tạm khóa tính năng
  nâng cao và tạm ngừng đồng bộ theo Điều khoản dịch vụ; dữ liệu không bị xóa."
- `/quy-che` mục 13 (dòng 373): "(ii) hết hạn gói mà không gia hạn: ân hạn 2 ngày (kỳ hạn kết
  thúc trước 01/01/2027: 7 ngày) rồi tạm khóa tính năng nâng cao và tạm ngừng đồng bộ đơn, tồn
  kho cho đến khi gia hạn, dữ liệu không bị xóa;"
- Hai câu trên sửa luôn điểm đã lệch từ 15/10: trang đang đăng chưa nói đồng bộ tạm ngừng sau
  ân hạn (Quy chế còn ghi "đồng bộ đơn và tồn kho vẫn chạy").

**Kiểm.** `tsc` backend / frontend / mobile sạch, `npm run build` backend sạch; 81 ca ở 6 tệp
(`plan-hibernation`, `care-auto-status`, `care-auto-status-db`, `plan-enforcement`,
`plan-overage`, `plan-chime-dedupe`) xanh trên DB dev. Ca DB dùng 1 ngày / 8 ngày để đúng ở cả
hai mức; ca mốc hiệu lực dùng ngày cố định nên không hỏng khi qua 01/01/2027.

**Thông báo cho khách — anh chốt 12/12 ~21:50: "Không cần thông báo"** → KHÔNG gửi thư, không
phát chuông, không viết script; chỉ có ngày cập nhật trên ba trang. ⛔ Đừng đề xuất gửi lại. Bản
soạn dưới đây giữ làm lưu, không dùng. Điều khoản mục 15
cho phép báo qua email hoặc trong ứng dụng. Em đề nghị chuông trong ứng dụng (thư đang bị giới
hạn 25 thư / ngày và đợt thư Bán tại quầy chạy tới 31/12); chưa có sẵn lệnh phát chuông cho
mọi chủ shop — cần viết script một lần khi anh gật.

> **Tiêu đề:** Cập nhật Điều khoản dịch vụ: thời gian ân hạn khi hết hạn gói
>
> **Nội dung:** Từ ngày 01/01/2027, thời gian ân hạn sau khi gói hết hạn là 2 ngày (trước đây
> 7 ngày). Quá ân hạn mà chưa gia hạn, các tính năng nâng cao tạm khóa và việc đồng bộ đơn hàng,
> tồn kho tạm ngừng; gia hạn là nối lại ngay và tự kéo bù đơn. Dữ liệu của bạn không bị xóa. Kỳ
> hạn kết thúc trước 01/01/2027 vẫn được ân hạn 7 ngày. Chi tiết tại hubsell.vn/terms, mục 7.
> — Hiếu, Hubsell

**Chưa.** Chưa đo production (bao nhiêu khách đang trong ân hạn, khách thật trả trễ mấy ngày);
chưa đo kế hoạch câu lệnh có `OR` trên `subscriptions` (bảng một dòng mỗi chủ shop, worker 6
giờ một lượt); chưa soi màn web HQ / app; chưa cập nhật hồ sơ Bộ Công
Thương khoản 16 (việc của anh trên cổng); chưa OTA.
**Sau 08/01/2027:** gỡ `EXPIRED_GRACE_DAYS_LEGACY`, `EXPIRED_GRACE_CHANGE_AT`, nhánh `OR`.
