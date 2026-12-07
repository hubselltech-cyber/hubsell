# Chuông thông báo + tin đẩy trên app mobile (bản 1.4.0, 23/10/2026)

> Anh Trung 23/10: "Thêm chuông thông báo vào app (phần nặng nhất) — khảo sát trước khi làm;
> phải có mục cài đặt bật/tắt từng hạng mục vì mỗi khách quan tâm một loại; chú ý tỉ lệ màn hình,
> kích thước và độ dài chữ trên màn thông báo." Tệp này = khảo sát + thiết kế đã làm + việc còn lại.
> Cùng bản 1.4.0: bộ lọc gian hàng dạng hộp trượt (Tài chính + Quảng cáo) và đổi nhãn cột đầu thác nước.

## 1. Khảo sát: đã có gì, thiếu gì

| Mảnh | Trước 23/10 | Kết luận |
|---|---|---|
| Bảng `Notification` + `notify()` (`backend/src/services/notifications.ts`) | Có từ Tầng 3 UI; ~20 loại sự kiện đã gọi `notify()`: `return` (3 sàn), `cancel_request`, `delivery-fail`, `ops-alert` (cảnh báo điều hành: cháy hàng, sắp hết, gian mất kết nối, đơn lỗ, sai phí, ads-*), `tiktok-ads-advice`, `tiktok-ads-auto`, `ads-daily-summary`, hóa đơn, gói, IAP | **Dùng lại nguyên**, app và web chung một bảng — khách đọc trên web rồi thì app cũng hết chấm mới. |
| Chuông web (`frontend/.../notification-bell.tsx`) | REST + SSE, mở chuông = đọc hết | App chép quy ước "mở màn = đã liếc". App không có SSE (React Native không có EventSource) → REST 60 s + push. |
| **Đơn mới** | KHÔNG có thông báo nào khi đơn về | Phải thêm; ở quy mô 1 triệu đơn/ngày không được báo từng đơn → gom đợt (mục 3). |
| **Hỏa tốc** | Chỉ có cờ `isExpressShipping` để xếp đầu danh sách | Báo ngay từng đơn (cửa sổ hành động vài giờ). |
| **Khách xin hủy** | `cancel_request` đã có từ đêm 23/10 (web) | Dùng lại; app lọc `?cancelRequested=1` ở màn Đơn hàng khi bấm thông báo. Nút Chấp nhận/Từ chối trên app: lát sau. |
| **Hoàn / trả hàng hoàn tiền** | `return` đã có; API trả lời yêu cầu hoàn: **chưa có** trên backend | Xem mục 6. |
| Tin đẩy (push) | Không có: app chưa cài `expo-notifications`, backend không lưu token | Làm mới toàn bộ (mục 4). |
| Cài đặt bật/tắt theo nhóm | Không có (web cũng không) | Làm mới; áp cho cả web lẫn app (mục 2). |

## 2. Nhóm thông báo khách bật/tắt — CHA → CON (anh chốt 23/10 chiều)

Một nguồn: `backend/src/services/notification-categories.ts` — `categoryOf(type)` xếp mọi `type` kỹ thuật vào
MỤC CON, `groupOfCategory()` lên NHÓM CHA. Màn Cài đặt app: mỗi nhóm một thẻ, hàng đầu công tắc TỔNG, dưới là
từng mục con. Danh sách tắt (`notification_preferences.mutedCategories`) chứa khóa nhóm và/hoặc khóa mục;
`isCategoryMuted()` = mục bị tắt HOẶC nhóm của nó bị tắt. Mục `locked` không tắt được.

| Nhóm | Mục con | Gồm type |
|---|---|---|
| **Đơn hàng** `orders` | Đơn hàng mới · Đơn hỏa tốc · Khách xin hủy đơn · Hoàn hàng, trả hàng hoàn tiền · Giao không thành công | `order_new`, `order_express`, `cancel_request`, `return`, `delivery-fail` |
| **Tài chính** `finance` | Báo cáo tuần · Đơn lỗ, sai phí sàn · Hóa đơn điện tử · Hạn kê khai thuế | `weekly-report`; `ops-alert:loss-orders / fee-audit-* / shipping-fee-diff`; `INVOICE_*`; `tax-deadline` |
| **Quảng cáo** `ads` | Nhận định chiến dịch · Trợ lý tự xử lý · Ví quảng cáo sắp cạn · Tổng kết quảng cáo ngày · Kết nối Hubsell Ads | `tiktok-ads-advice`, `ops-alert:ads-roas-risk / ads-zero-order-drain / ads-spend-spike / ads-spike`; `tiktok-ads-auto`, `ops-alert:ads-auto-*`; `ops-alert:ads-low-balance`; `ads-daily-summary`; `ops-alert:ads-app-*` |
| **Kho** `stock` | Hết hàng · Sắp hết hàng | `ops-alert:stockout`; `ops-alert:low-stock` |
| **Gian hàng** `channels` | Mất kết nối, hết hạn ủy quyền · Đồng bộ dừng · Mẫu KOC quá hạn | `ops-alert:channel-disconnected`, `lazada-renewal`; `ops-alert:channel-sync-stalled` (+ cảnh báo điều hành loại mới chưa xếp); `ops-alert:koc-*` |
| **Tài khoản và hệ thống** `system` | Gói dịch vụ, thanh toán (khóa) · Thông báo hệ thống (khóa) | `plan_*`, `PLAN_CHANGED`, `subscription`; mọi type lạ |

- Anh nhắc "bổ sung hàng" trong nhóm Kho: backend chưa có sự kiện nào kiểu đó (chỉ hết hàng / sắp hết) → chưa có mục.
- Tắt = `notify()` **không ghi gì** (chuông web, chuông app, push cùng im). Cache 60 s mỗi tiến trình.
- Cảnh báo điều hành đổi type `ops-alert` → `ops-alert:<loại>` (`ops-alerts.ts`) để xếp mục được; web chỉ đọc `title`.
- Web chưa có màn cài đặt — thêm sau nếu khách hỏi (route `GET/PUT /api/notifications/preferences` đã sẵn, trả `{groups, muted}`).

## 3. Đơn mới: gom đợt, hỏa tốc báo ngay (`backend/src/services/new-order-notify.ts`)

Móc tại chỗ **tạo** Order của 3 sàn (`shopee/service.ts`, `tiktok/service.ts`, `lazada/service.ts` — ngay sau
`tx.order.create` + dòng hàng). Luật, có test `new-order-notify.test.ts` (7 ca):

1. Chỉ đơn khách **đặt trong 2 giờ** gần đây — lượt nạp lịch sử khi vừa nối gian (hàng nghìn đơn cũ) không nổ.
2. Hỏa tốc (`isExpressShipping(shippingCarrierName)`) → thông báo riêng **ngay**: "⚡ Đơn hỏa tốc {mã}" +
   gian, tiền, hãng; link `/orders?search={mã}`.
3. Đơn thường → **gom 45 giây** (đợi lô sync xong) → "N đơn mới" + "Shopee ANO 2 · TikTok Hi.Bé 1 · tổng 2,1 tr".
4. Trong **15 phút** kế tiếp, đợt sau **cộng dồn** vào cùng bản ghi chuông (không đẻ 20 dòng "1 đơn mới"),
   nhưng điện thoại vẫn rung mỗi đợt với "+N đơn mới". Bản ghi đã đọc → mở bản ghi mới.
5. Bộ đệm trong RAM worker: O(số chủ shop có đơn trong 45 s); restart mất tối đa một đợt (tiện ích, không
   phải dữ liệu). `notify()` thêm `dedupe:false` cho hai type này (khử trùng 24 h theo title sẽ nuốt mất).

Chưa móc: đơn tạo từ `routes/webhooks.ts` (webhook tổng quát) và đơn seed reviewer — cố ý.

## 4. Tin đẩy (push)

- **Backend `services/push.ts`**: Expo Push Service (`exp.host/--/api/v2/push/send`, ≤ 100 tin/request).
  `notify()` ghi DB xong gọi `sendPushToOwner()` (không chờ, không ném lỗi). Thiết bị ở bảng `push_devices`
  (`token` unique, `userId`, `ownerId`, `platform`, `enabled`); chỉ máy của **chính chủ shop** nhận
  (`userId = ownerId`, chuông GĐ1 chỉ chủ shop). Sàn trả `DeviceNotRegistered` → `enabled=false`.
  Tiêu đề cắt 70 ký tự, nội dung 180 (hệ điều hành cắt sớm hơn thế). Tùy chọn env `EXPO_PUSH_ACCESS_TOKEN`
  nếu bật Enhanced push security trên expo.dev. Biên nhận (receipts) chưa đọc — đợt sau nếu thấy token chết
  không tự tắt.
- **Route**: `POST /api/notifications/devices {token, platform, appVersion, deviceName}` (upsert theo token —
  đăng nhập tài khoản khác trên cùng máy thì bản ghi đổi chủ), `DELETE /api/notifications/devices {token}`.
  `GET /api/notifications?before=<ISO>` cuộn tiếp, mỗi dòng kèm `category`.
- **App `src/notifications/NotificationsContext.tsx`** (mount ở Stack gốc, tự im khi không phải chủ shop):
  xin quyền một lần sau đăng nhập → `getExpoPushTokenAsync({projectId})` → POST devices; token lưu SecureStore;
  đăng xuất gỡ token **trước** khi xóa phiên (`addBeforeSignOut` trong AuthContext, tối đa 3 s). Khách tắt công
  tắc "trên máy này" → nhớ `hubsell.pushOptOut`, không xin lại. Android tạo kênh `default` trước khi xin quyền
  (Android 13+ bắt buộc). Bấm tin (app đóng/mở) → `lib/notification-links.ts` đổi link web → màn app:
  `/orders*` → Đơn hàng (giữ `cancelRequested`, `search`), `/warehouse/returns` → Kho › Đơn hoàn, `/products` →
  Kho › Tồn kho, `/ads/tiktok/campaign?id=` → màn chiến dịch, `/ads*` → Trang chủ trang Quảng cáo (`?page=2`),
  tài chính → trang Tài chính; link không có màn (hóa đơn, gói) → mở màn Thông báo.
- **Khi app đang mở** vẫn hiện banner + tiếng (`setNotificationHandler`), badge iOS = số chưa đọc.

### 4.1 ⏳ VIỆC ANH PHẢI LÀM để push chạy thật (em không có quyền)

| Nền | Việc | Ghi chú |
|---|---|---|
| **Android** | ✅ 23/10 ~21:30 ĐÃ LÀM qua Chrome anh (dev@hubsell.vn): gắn Firebase vào dự án GCP sẵn có **hubsell-play** (tắt Google Analytics), đăng ký app Android `vn.hubsell.app`, tải `google-services.json` → `hubsell-mobile/google-services.json` (gitignore; `.easignore` mới cho EAS vẫn tải tệp này lên build) + `expo.android.googleServicesFile` trong app.json; tạo khóa Firebase Admin SDK (`firebase-adminsdk-fbsvc@hubsell-play`, tệp `DownloadsTRUNGHIEUMMOhubsell-play-firebase-adminsdk-fbsvc-d49ed8680d.json`, bản sao gitignore trong app) → đưa lên EAS bằng GraphQL `createGoogleServiceAccountKey` + `setGoogleServiceAccountKeyForFcmV1` (key d7f74ca6). Push Android chạy từ bản build kế (1.4.1, 01/11). | Bản (22) hiện tại chưa có google-services.json nên Android chưa nhận push tới khi cài 1.4.1. |
| **iOS** | ✅ 23/10 em đã bật capability Push Notifications trên App ID bằng `node scripts/asc-bundle-capability.mjs enable PUSH_NOTIFICATIONS` (ASC API, không cần Apple ID) và EAS đã tạo profile mới Q342UZKZCG (build 1.4.0 lần 2). ✅ 23/10 ~16:10 **khóa APNs đã có**: tạo trên developer.apple.com (Keys → "Hubsell Push", APNs Sandbox & Production, Key ID `5927695MVV`, tệp gốc `DownloadsTRUNGHIEUMMOAuthKey_5927695MVV.p8`, bản sao `hubsell-mobile/apns-key-5927695MVV.p8` — gitignore `*.p8`), ⚠️ lần 1 (83ZC87GD8A) lưu nhầm môi trường Sandbox → APNs 403 BadEnvironmentKeyInToken, đã thu hồi; lần 2 đặt dropdown bằng form_input + đọc lại trang trước khi Save; gắn vào EAS bằng GraphQL `applePushKey.createApplePushKey` + `iosAppCredentials.setPushKey` (không cần `eas credentials` tương tác). Apple còn cho thêm 1 khóa APNs nữa (trần 2/đội). Không cần build lại. | Expo Go không nhận push từ SDK 53 — phải thử bằng build. |
| Cả hai | Tùy chọn: expo.dev › Project › Credentials › Push › "Enhanced push security" → đặt `EXPO_PUSH_ACCESS_TOKEN` trên Render (web + worker). | Không bắt buộc. |

## 5. Giao diện app (chữ, co giãn)

- **Chuông** trên thanh mục Trang chủ (phải), badge đỏ `9+`; dãy chấm chỉ báo trang chỉ hiện ≥ 420 px (chuông
  chiếm chỗ). Bấm → `/notifications` (trang riêng, không popover — anh chốt 04/10 mục con vào hẳn trang).
- **Màn Thông báo**: dòng = icon nhóm (ICON_TINT) + tiêu đề **≤ 2 dòng** 14 px + nội dung **≤ 3 dòng** 13 px + thời
  gian ("12 phút trước", "Hôm qua 14:05", "21/10 09:30") + "Mở ›" khi có màn đích. Mở màn = đọc hết (badge 0),
  chấm xanh giữ theo dữ liệu lúc mở; kéo xuống làm mới; cuộn hết tải trang 30 tiếp.
- **Cài đặt thông báo** (`/notification-settings`, vào từ Cấu hình › Thông báo hoặc nút ⚙ ở màn Thông báo):
  khối "Nhận thông báo đẩy trên máy này" (công tắc; bị HĐH chặn → nút Mở Cài đặt) + 9 công tắc nhóm (nhãn ≤ 32
  ký tự, chú thích ≤ 90 ký tự, 2 dòng), lưu ngay khi gạt, lỗi mạng gạt về như cũ.
- Chữ đẩy: tiêu đề backend đã có sẵn ngắn ("Khách xin hủy đơn 2510…", "3 SKU đang cháy hàng…"); push cắt
  70/180 ký tự. Nội dung đơn mới cố ý một dòng.
- Soi 320 / 360 / 390 / 430 + nền tối trên giả lập web local (ảnh ở PROGRESS phiên 23/10 chiều).

## 6. Hoàn / trả hàng hoàn tiền: trả lời sàn từ app (CHƯA LÀM — khảo sát)

Anh hỏi "API có tác động xác nhận / từ chối được không". Backend hiện chỉ **đọc** yêu cầu hoàn
(`returns-sync.ts` 3 sàn). Theo tài liệu sàn (cần đọc lại nguyên văn khi code, như đã làm với yêu cầu hủy):

| Sàn | Khả năng | Ghi chú |
|---|---|---|
| Shopee | Nhóm `v2.returns.*`: `confirm` (đồng ý hoàn tiền), `dispute` (khiếu nại), `offer` / `accept_offer` (đề nghị giải pháp), `get_return_detail` đã dùng | Đồng ý = `confirm`; từ chối = `dispute` kèm lý do + ảnh — sàn phân xử ~3 ngày. |
| TikTok | Return & Refund API 202309: `returns/{return_id}/approve`, `returns/{return_id}/reject` (cần `reason` từ `reject_reasons`), quá hạn sàn tự duyệt | Cùng họ với `cancellations/approve|reject` đã làm 23/10 → chép mẫu được. |
| Lazada | Reverse order: `getreverseordersforseller` (đã dùng), quyết định qua `/order/reverse/.../seller/decide` (cùng endpoint yêu cầu hủy `agree_cancel`), hoàn tiền cần bước xác nhận nhận hàng | Chưa thử thật. |

Đề xuất lát sau: `services/return-request-decide.ts` + `POST /api/orders/:id/return-request/decide` theo đúng
khuôn `cancel-request-decide.ts`; app thêm nút trong hộp chi tiết đơn hoàn. Chưa code vì chưa đọc nguyên văn
docs 3 sàn (nguyên tắc 23/10 với yêu cầu hủy).

## 6b. Sửa sau khi anh dùng thật (23/10 tối)

Anh thử bản (22) nửa ngày, nêu 3 lỗi — gốc + cách sửa (backend, không cần build app):

| Lỗi | Gốc tìm được | Sửa |
|---|---|---|
| Thông báo đơn mới chỉ ghi gian + tiền, không nói là đơn mới cần xử lý | Tiêu đề cũ "N đơn mới" | Tiêu đề **"Có N đơn hàng mới cần xử lý"**; thân mỗi gian một dòng `Sàn · Shop: N đơn · tiền`, nhiều gian thêm `Tổng`, >3 gian "+N gian khác"; đợt cộng dồn đẩy "Thêm N đơn hàng mới cần xử lý". Hỏa tốc: "⚡ Đơn hỏa tốc {mã} cần xử lý ngay". |
| Tắt "Đơn hàng mới" vẫn nhận tin | Prod: `mutedCategories = ["order_new"]` ghi 12:04 UTC, đúng là đã tắt. Hai đường lọt: (1) đợt cộng dồn 15 phút đi qua `amendNotification` không hỏi mục tắt; (2) cache ưu tiên 60 s ở worker. | `flushOwner` hỏi `isNotificationTypeMuted` trước khi làm gì; `amendNotification` cũng hỏi; cache còn 20 s. Test "khách tắt → cả đợt lẫn cộng dồn im". |
| Khách hủy đơn đã chuẩn bị mà không có thông báo | Prod CHƯA TỪNG có đơn nào `cancelRequestedAt` ≠ null dù hôm nay 13 đơn hủy (Shopee ANO/DarkMan, TikTok and.not.or). TikTok: `planTiktokCancelFlag` chỉ bật cờ khi đơn còn Chờ xử lý (theo docs "sang AWAITING_COLLECTION khách hết quyền") → đơn đã chuẩn bị bị bỏ. Shopee: pha IN_CANCEL có thể trôi qua giữa hai lượt đọc / sàn hủy thẳng. | (a) TikTok bật cờ khi sàn còn trả yêu cầu chờ, trừ đơn đã hủy / đã giao; service không hạ cờ chỉ vì đơn rời Chờ xử lý. (b) **Lưới đỡ 3 sàn**: đơn đang Đã xử lý / Đang giao chuyển sang Đã hủy → `notifyOrderCancelledAfterPrepare` (type `order_cancelled`, mục "Khách xin hủy, đơn bị hủy"), kèm ai hủy (Shopee `cancel_by`, TikTok `cancellation_initiator`) + lý do; shop tự hủy (seller) thì không báo. |

**Ca thật 261023CTJDFRH4 (DarkMan, Shopee) soi 23/10 tối:** đóng gói 16:02, in vận đơn SPX 16:03 (PROCESSED), khách hủy 17:39:53 — Shopee đẩy webhook IN_CANCEL và CANCELLED cách nhau 0,4 giây (sàn chấp nhận ngay, shop không có bước trả lời); Hubsell đọc chi tiết thì đã CANCELLED → bản cũ im. Lưới đỡ `order_cancelled` deploy 17:40 (1 phút sau) bắt đúng ca này.

**Chuẩn chữ anh chốt 23/10 tối (áp cả 3 sàn):**
- Còn chờ shop trả lời: tiêu đề **"Khách yêu cầu hủy đơn đã chuẩn bị hàng {mã}"** (đơn chưa chuẩn bị: "Khách yêu cầu hủy đơn {mã}"); thân `{Sàn} · {Shop}. Vui lòng xử lý: Chấp nhận hoặc Từ chối trong Đơn hàng trước {hạn}; không trả lời thì sàn tự hủy. Lý do khách: …`.
- Sàn chốt ngay (không có bước hỏi): tiêu đề **"Khách đã hủy đơn đã chuẩn bị hàng {mã}"**; thân `{Sàn} · {Shop}. Sàn đã chấp nhận hủy ngay khi đơn đã chuẩn bị hàng, không có bước hỏi shop. Lý do: … Vui lòng xử lý: rút kiện khỏi lô giao; hàng về kho thì nhập lại.`
- Muốn shop được quyền từ chối đơn đã đóng gói: xem cài đặt tự chấp nhận hủy trong Seller Center của gian (Shopee giữ IN_CANCEL thì app báo kèm hạn + web có nút Chấp nhận/Từ chối).

Chưa kiểm được trên prod vì cần một đơn hủy thật sau deploy — anh để ý đơn hủy kế tiếp; nếu vẫn im, đọc log Render `[cancel` / `notify`.

## 7. Việc còn lại / rủi ro

- ⏳ Anh: Firebase + FCM V1 (mục 4.1) — push Android chỉ chạy sau bước này; iOS cần build EAS mới.
- ⏳ Thử máy thật: xin quyền lần đầu, bấm tin khi app đóng, đăng xuất rồi đăng nhập tài khoản khác không nhận
  tin cũ, công tắc tắt trên máy.
- ⏳ Nhân viên chưa có chuông (GĐ1) — mở theo cây quyền là nợ cũ. **23/11/2026: lát 1 (máy chủ) đã code** — luật mục ↔ quyền,
  phạm vi gian, tin đẩy cho máy nhân viên: xem [MOBILE-PHAN-QUYEN-NHAN-VIEN.md](MOBILE-PHAN-QUYEN-NHAN-VIEN.md) mục 8–9. App + web
  (lát 2, 3) chưa làm nên nhân viên CHƯA thấy chuông.
- ⏳ Đọc biên nhận Expo (receipts) để tắt token chết muộn.
- ⏳ Web: màn cài đặt nhóm (route đã có).
- ⏳ Nút Chấp nhận/Từ chối yêu cầu hủy + trả lời yêu cầu hoàn trên app (mục 6); nhạc cảnh báo khi quét đơn
  đang bị khách xin hủy (anh chốt 23/10 làm sau).

## 8. Điểm đích từng loại thông báo + lối ra (25/10/2026, vào bản 1.4.1)

> Anh Trung 25/10: (1) ngoài đơn hàng, bấm thông báo không tới đúng chỗ — "đã loại 1 video" không tới video nào /
> màn video loại để xem lý do; (2) bấm thông báo đơn hủy thì ô tìm kiếm điền sẵn mã đơn nhưng không có nút X để trở ra.

**Cấu trúc (hai bước, một chỗ sửa):**

| Bước | Tệp | Làm gì |
|---|---|---|
| 1. Link web → **đích có kiểu** | `hubsell-mobile/src/lib/notification-target.ts` | TypeScript thuần, không import gì. `resolveNotificationTarget({type, link})` → `NotificationTarget` (orders / warehouse / finance / ads / tiktok_campaign / assistant / plan / external) hoặc `null`. Cùng link nhưng **type** khác → đích khác: `tiktok-ads-auto` → tab Lịch sử (mã video + lý do loại), `tiktok-ads-advice` → tab Video. |
| 2. Đích → **màn app** | `hubsell-mobile/src/lib/notification-links.ts` | `hrefForTarget()` biết tên route + tên tham số từng màn; thêm `n` = id thông báo để hai tin cùng đích vẫn đổi params (màn đang mở áp lại bộ lọc). `destinationFor(n)` dùng chung cho dòng chuông (`NotificationsContext.open`), tin đẩy (data `{notificationId, type, link}`) và chữ "Mở" trên màn Thông báo. |
| Bảng rà | `hubsell-mobile/src/lib/__tests__/notification-target.test.ts` | 33 ca = mọi `link:` / `href:` backend đang ghi (grep 25/10). Chạy từ `backend/`: `npx tsx --test ../hubsell-mobile/src/lib/__tests__/notification-target.test.ts`. Thêm `notify()` mới → thêm một dòng. |

**Bảng đích (tóm tắt, chi tiết ở test):**

| Thông báo | Link backend | Đích trên app |
|---|---|---|
| Đơn mới / hỏa tốc / đơn bị hủy | `/orders`, `/orders?search=<mã>` | Tab Đơn hàng, ô tìm điền mã, **nút X** về danh sách đầy đủ |
| Khách xin hủy | `/orders?cancelRequested=1` | Tab Đơn hàng + chip "Khách xin hủy" (có X sẵn) |
| Giao không thành công | `/operations-assistant/reviews?tab=delivery-fail` (trước 29/10/2026: `/operations-assistant/ai-rules?tab=…`, route cũ chuyển hướng) | Tab Đơn hàng lọc Đang giao |
| Hoàn hàng | `/warehouse/returns` | Kho › Đơn hoàn |
| Hết / sắp hết hàng | `/products` | Kho › Tồn kho |
| Đơn lỗ, sai phí, chênh phí ship | `/operations-assistant/loss-orders`, `/finance/fee-audit`, `/warehouse/shipping-alerts` | Trang Tài chính |
| Báo cáo tuần | `/?assistant=Báo cáo tuần trước` | Trợ lý Hubsell, câu hỏi gửi sẵn (`/assistant?prompt=`) |
| Trợ lý TikTok đã loại / sẽ loại / bỏ lượt / sàn từ chối | `/ads/tiktok/campaign?id=` (type `tiktok-ads-auto`) | `/tiktok-campaign?id=&tab=history` — kỳ xem mặc định 7 ngày, tên lấy từ dữ liệu |
| Nhận định chiến dịch TikTok | cùng link, type `tiktok-ads-advice` | `/tiktok-campaign?id=&tab=videos` |
| Trợ lý Shopee/Lazada tạm dừng / bật lại / ROAS rủi ro một chiến dịch | `/ads/shopee?channelId=&campaign_id=` | Trang Quảng cáo: đúng sàn + gian, **mở hộp chi tiết chiến dịch** khi danh sách về |
| Gom nhiều chiến dịch | `…&needs_action=1` | Trang Quảng cáo, tab Cần xử lý |
| Ví sắp cạn / kết nối Hubsell Ads / tổng kết ngày | `/ads/shopee`, `/ads/lazada?channelId=` | Trang Quảng cáo đúng sàn + gian |
| Chi Ads tăng đột biến | `https://banhang.shopee.vn` | Mở trình duyệt (Linking) |
| Gói / thanh toán | `/settings/plan` | `/plan` (iOS); Android chưa có màn |
| Hóa đơn, hạn thuế, gian hàng, KOC | `/invoicing/*`, `/channels`, `/koc-marketing/*` | **Chưa có màn** → dòng ghi "Xem trên máy tính" (không im lặng như trước) |

**Màn đích nhận tham số:** `AdsPage` đọc `?platform=&channelId=&campaignId=&needsAction=&n=` (ép tải lại rồi mở
chiến dịch chờ sẵn trong `.then` của lượt tải đúng sàn — không mở nhầm từ dữ liệu sàn cũ); `TiktokVideosScreen`
chấp nhận thiếu from/to/name + `?tab=`; `assistant.tsx` đọc `?prompt=` hỏi một lần theo `n`; `orders.tsx` effect
deep-link có `n` trong deps + `clearSearch()` (nút X trong ô tìm, về danh sách ngay không chờ 450 ms).

**Chưa làm / cần kiểm:** chưa thử trên máy thật (em không đăng nhập được backend prod từ giả lập web) — anh thử
bản 1.4.1: bấm tin "Trợ lý đã loại", tin Shopee "đã tạm dừng chiến dịch", tin đơn hủy rồi bấm X. Lint react-compiler
vẫn báo setState-trong-effect ở các effect deep-link — cùng kiểu đã có ở `home.tsx` / `KhoScreen.tsx`, không thêm loại
lỗi mới.

## 9. Chuông gói phát trùng cả chùm — gốc và cách chặn (07/12/2026)

**Anh Trung 07/12:** "có mấy khách phàn nàn nhận một lúc nhiều thông báo ra hạn gói" (ảnh app: 8 chuông "Gói Scale (dùng thử)
hết hạn ngày 10/12" cùng phút) → "Làm chuyên nghiệp để không ảnh hưởng cả hệ thống".

**Gốc.** Chuông `plan_expiry` / `plan_quota` KHÔNG do worker phát theo lịch mà phát trong lúc tính trạng thái gói
(`computeOwnerPlanState`, `backend/src/services/plan-enforcement.ts`) — hàm chạy theo REQUEST của khách (middleware
`requirePlanUnlocked` gắn 13 chỗ + `/api/subscription/me`). Hai lỗ chồng nhau:

1. `getOwnerPlanState` chỉ có cache 60 giây, không gộp các lệnh đang tính dở → khách mở app, 8–23 request song song cùng
   trượt cache, mỗi cái tự tính và tự phát.
2. Chống trùng của `notify()` là tìm-rồi-ghi ("có bản CHƯA ĐỌC y hệt trong 24 giờ thì thôi") — không nguyên tử: các lệnh
   song song đều thấy "chưa có" nên đều ghi và đều bắn push. Phụ: khách đọc xong thì ≤ 60 giây sau phát lại.

**Đo prod (Supabase, chỉ đọc, 20:30 07/12).** 14 ngày: `plan_expiry` 286 cụm cùng phút / 56 khách / 1.964 dòng / cụm lớn
nhất 23; `plan_quota` 21 cụm / 13 khách / 160 dòng / lớn nhất 17. Mọi loại chuông khác = 0 cụm (worker phát tuần tự).
07/12: 274 dòng `plan_expiry` cho 26 khách, lẽ ra 27. Lỗi có suốt 30 ngày đo được, không phải mới.

**Cách chặn (đã code, test đỏ trên mã cũ → xanh trên mã mới):**

- **Giành quyền phát trên dòng thuê bao, ở database.** Hàm `casSubscription` = một câu `UPDATE … WHERE` các cột vẫn y như
  lúc lượt tính này đọc. Nhiều request / tiến trình cùng muốn phát thì đúng một bên đổi được, bên đó mới phát.
  - Chuông kỳ hạn: cột mới `subscriptions.expiryNotifiedKey` = `soon|grace|locked : kỳ hạn : ngày VN` → mỗi khách tối đa
    MỘT chuông kỳ hạn mỗi ngày, kể cả đã đọc (migration `20261207210000_subscription_expiry_notified_key`).
  - Chuông trần đơn: dùng lại `quotaMonth` + `quotaNotifiedLevel` có sẵn, nhưng ghi mốc TRƯỚC rồi mới phát (trước đây phát
    xong mới ghi). Thư báo sale cho HQ nằm cùng nhánh nên cũng hết gửi trùng.
  - Lần ghi lười các cột theo dõi trần cũng thành so-rồi-đổi, để một lượt đọc từ trước không kéo tụt mốc lượt khác vừa nâng.
- **Gộp lệnh đang tính dở** (`inflight` trong `getOwnerPlanState`): chỉ để bớt tải (mỗi cụm trước đây chạy lại câu đếm đơn
  N lần), KHÔNG phải rào chống trùng. `invalidatePlanState` gỡ luôn lượt đang chạy, và lượt bị gỡ không được ghi kết quả
  cũ vào cache.
- **Cố ý KHÔNG đụng `notify()`** — hàm dùng chung của mọi loại chuông; số đo cho thấy các loại khác không dính. Cửa sổ
  24 giờ của nó vẫn còn, làm lớp lưới thứ hai cho chuông gói.

**Luật rút ra:** chuông nào phát từ đường REQUEST (không phải worker tuần tự) thì phải giành quyền bằng so-rồi-đổi ở
database trước khi gọi `notify()`. Đừng dựa vào cửa sổ chống trùng của `notify()`, cũng đừng dùng khóa trong RAM.

**Test:** `backend/src/integrations/__tests__/plan-chime-dedupe.test.ts` (9 ca; giả lập nhiều tiến trình bằng cách xóa cache
trước mỗi lệnh gọi). Trên mã cũ: 20 lượt song song → 20 chuông. Trên mã mới: 1.

**Lên prod 07/12 20:50** (commit `ed772592`): migration xong 20:49:39, worker + web đều lên bản mới. 10 phút sau: 1 dòng thuê bao đã ghi
`expiryNotifiedKey`, 0 chuông gói mới (nền 90 phút trước deploy: 43 dòng). Mẫu còn mỏng — ⏳ đo lại tối 08/12: cụm cùng phút phải = 0.

**Đã dọn bản trùng cũ ~21:37 07/12** (anh: "Dọn đi"): 753 bản chưa đọc (703 `plan_expiry` + 50 `plan_quota`), giữ bản mới nhất của mỗi
(khách, loại, tiêu đề) = 247 bản; kiểm lại sau xóa còn trùng 0. Không đụng bản đã đọc và loại chuông khác.

**Còn lại:** ⏳ đo lại tối 08/12 (cụm cùng phút phải = 0).
