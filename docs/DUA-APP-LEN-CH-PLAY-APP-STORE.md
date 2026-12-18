# Đưa app Hubsell Mobile lên CH Play (Google Play) và App Store

Cập nhật 01/10/2026 (D-U-N-S đã cấp 25/09; nội dung trang kho, tờ khai dữ liệu, ảnh bìa đã soạn ở [store/LISTING.md](store/LISTING.md)). App dựng bằng **Expo SDK 57** (`hubsell-mobile/`), build iOS và Android trên mây bằng **EAS Build**, không cần máy Mac.

---

## Trạng thái 01/10/2026 (đã làm thật, khác vài chỗ so với hướng dẫn ở mục 3 và 4)

| Kho | Đã xong | Còn lại |
|---|---|---|
| Google Play | Tài khoản nhà phát triển loại tổ chức đã tạo, đã trả 25 USD; tên nhà phát triển `Hubsell Technology`; D-U-N-S Google tra ra ngay; website `hubsell.vn` đã xác minh; **08/10 GCN mới có tên tiếng Anh đã về** (`Downloads\Certificate (1).pdf`: tên nước ngoài HUBSELL TECHNOLOGY COMPANY LIMITED, viết tắt HUBSELL TECHNOLOGY CO., LTD.) | ✅ 08/10 tối anh đã nộp GCN + CCCD (Trang chủ → Xác minh danh tính; khung tải tệp là iframe payments.google.com nên anh tự kéo tệp, Claude không chèn được), Play Console báo "Google đang xác minh danh tính", vài ngày. Còn: OTP số điện thoại (mở sau khi Google duyệt, mail về dev@hubsell.vn). Chưa xong thì nút Tạo ứng dụng còn khóa. Rủi ro: Play/D&B ghi `CO., LTD.` = tên viết tắt trên GCN, Google có thể hỏi lại |
| App Store | Đã nộp đơn Apple Developer Program loại Company / Organization trên **web**, Enrollment ID `NC89XMUT6N`, trạng thái đang xét | Chờ Apple xác minh quyền ký (email về `dev@hubsell.vn`, có thể gọi +84 965863292) → đồng ý thỏa thuận + trả 99 USD |

Những điểm làm khác hướng dẫn cũ, **lấy theo bảng này**:

- **Cả hai tài khoản đứng trên `dev@hubsell.vn`, không phải `hubselltech@gmail.com`.** Google cảnh báo Gmail cá nhân bị xác minh nhiều vòng hơn và chủ sở hữu tài khoản nhà phát triển không đổi được sau khi tạo, nên đã lập một Tài khoản Google mới bằng `dev@hubsell.vn` (tạo theo đường "sử dụng email hiện tại", không phải Gmail). Apple đòi email công việc thuộc tên miền tổ chức, nên Apple ID công ty đã đổi email chính từ `hubselltech@gmail.com` sang `dev@hubsell.vn` (mật khẩu và xác thực hai yếu tố giữ nguyên, Gmail bị gỡ khỏi tài khoản).
- **Play Console bắt bật Xác minh 2 bước** cho Tài khoản Google trước khi cho tạo tài khoản nhà phát triển (đã bật bằng số +84 965863292).
- **Xác minh website đi qua Google Search Console**: thêm `hubsell.vn` dạng Miền dưới `dev@hubsell.vn`, thêm giá trị TXT `google-site-verification=…` vào bản ghi TXT `@` ở Mắt Bão (cạnh SPF và mã Zoho, **không xóa** kẻo mất xác minh), bấm Xác minh, rồi trong Play Console → Tài khoản nhà phát triển → Chi tiết tài khoản bấm Gửi yêu cầu xác minh.
- **Giấy tờ tổ chức**: Google so tài liệu với tên trong D&B là tên tiếng Anh. Giấy đăng ký bản 09/09 chỉ có tên tiếng Việt nên chưa nộp, chờ bản có tên nước ngoài.
- **Thanh toán Google báo "Không thể gửi mã"** là do thẻ lưu trong Trung tâm thanh toán bị ghi hạn 09/26 (đã hết hạn), không phải ngân hàng chặn. Xem thẻ ở payments.google.com trước khi nghi nguyên nhân khác.
- **Apple đăng ký được trên web** (developer.apple.com/enroll → "Continue enrollment on the web"), không cần iPhone. Apple tự kéo từ D&B cả tên tiếng Anh lẫn tên tiếng Việt (ô Local Business Name).

---

## ✅ Trạng thái 09/10/2026 sáng: Play Console XONG XÁC MINH, ỨNG DỤNG ĐÃ TẠO

- 09/10 08:14 Google gửi "Danh tính của bạn đã được xác minh" (Zoho dev@). Thư 07:36 "Xác minh tài khoản của bạn ngay" (playpartners-noreply) chỉ là nhắc tự động, mail-digest đã hạ xuống P4.
- Vào Play Console lần đầu sau duyệt bị chặn bởi **Điều khoản dịch vụ Play Console** (hiệu lực 29/04/2020, kèm DDA) → anh đồng ý, em bấm. Chrome của anh: dev@hubsell.vn = `/u/3/`.
- **Xác minh số điện thoại**: Tài khoản nhà phát triển → Chi tiết tài khoản → tab Thông tin liên hệ. Số liên hệ và số nhà phát triển cùng là +84 965863292, SMS một lượt, anh nhập OTP → cả hai dòng hiện "Số điện thoại đã được xác minh", đã Lưu thay đổi.
- **Tạo ứng dụng** (Trang chủ → Tạo ứng dụng): tên `Hubsell - Quản lý bán đa sàn`, tên gói `vn.hubsell.app`, Tiếng Việt, Ứng dụng, Miễn phí, tick 3 khai báo (Chính sách chương trình, Điều khoản ký ứng dụng Play, luật xuất khẩu Hoa Kỳ). **Mã app trong Play Console: `4973694311665052949`**. Dashboard: `https://play.google.com/console/u/3/developers/4691969570523261762/app/4973694311665052949/app-dashboard`.
- Dashboard liệt kê việc còn lại (lấy nội dung từ `docs/store/LISTING.md`):
  1. Thử nghiệm nội bộ (không cần duyệt): Chọn người thử nghiệm → Tạo bản phát hành mới (cần AAB, tức `eas build -p android --profile production`) → Xem trước và xác nhận.
  2. Nội dung ứng dụng (9 mục): Chính sách quyền riêng tư, Thông tin đăng nhập (App access: tài khoản reviewer), Quảng cáo, Mức phân loại nội dung, Đối tượng mục tiêu, An toàn dữ liệu (bảng mục 5 LISTING), Ứng dụng của chính phủ, Tính năng tài chính, Sức khỏe.
  3. Chọn danh mục + thông tin liên hệ; Thiết lập trang thông tin cửa hàng (mô tả, icon 512, ảnh bìa 1024×500, 6 ảnh Android ở docs/store/screenshots/android/).
  4. Phát hành công khai: chọn quốc gia (Việt Nam) → bản phát hành → gửi Google xem xét. Tài khoản tổ chức nên KHÔNG bị rào 12 tester × 14 ngày; dashboard vẫn có hộp "Đăng ký truy cập vào kênh phát hành công khai" (3 bước) ẩn, nếu Google bắt thì mới làm.
  5. Cho `eas submit`: tạo service account Google Cloud + gắn vào Người dùng và quyền của Play Console.

## ✅ 09/10/2026 trưa: HỒ SƠ PLAY CONSOLE ĐIỀN XONG, AAB ĐÃ TẢI, CHỜ ANH BẤM "GỬI ĐỂ XEM XÉT"

Làm qua Chrome (tài khoản dev@hubsell.vn `/u/3/`, app 4973694311665052949), nội dung lấy từ `docs/store/LISTING.md`:

- **Build AAB**: EAS `27121082` profile production, versionCode 2 (1.0.0), cùng mã nguồn build 7 Apple (`2c16351`). Tải về `hubsell-mobile/build-artifacts/hubsell-1.0.0-vc2-production.aab` (92 MB, gitignore). Công cụ Chrome của Claude chỉ tải tệp ≤10 MB → anh kéo tệp vào ô tải của Play Console.
- **Nội dung ứng dụng (tab Đã xử lý đủ)**: Chính sách quyền riêng tư `https://hubsell.vn/privacy`; Quảng cáo = Không; Chính phủ = Không; Tài chính = không có tính năng tài chính; Sức khỏe = không; Thông tin đăng nhập = Có hạn chế, 1 bộ `reviewer@hubsell.vn` (anh gõ mật khẩu) + hướng dẫn tiếng Anh 464 ký tự + tick "đủ quyền mọi tính năng"; Đối tượng = 18+; Mức phân loại IARC gửi 09:36 (loại "Mọi loại ứng dụng khác", email dev@hubsell.vn; Nội dung trực tuyến = **Có** vì app hiển thị dữ liệu máy chủ + câu trả lời Trợ lý; còn lại Không, kể cả "trao đổi nội dung giữa người dùng" = Không vì tab Tin nhắn đã gỡ); Mã nhận dạng quảng cáo = Không dùng; **An toàn dữ liệu**: thu thập Có, mã hóa Có, "app không cho tạo tài khoản" + đăng nhập bằng tài khoản tạo bên ngoài (tài khoản doanh nghiệp), URL xóa dữ liệu `https://hubsell.vn/xoa-tai-khoan`; 4 loại dữ liệu = Tên / Địa chỉ email / Mã nhận dạng người dùng (thu thập, không nhất thời, bắt buộc, mục đích Chức năng app + Quản lý tài khoản) + Nội dung khác do người dùng tạo (thu thập, tùy chọn, Chức năng app + Phân tích). KHÔNG khai Tin nhắn/Ảnh (đã gỡ tab Tin nhắn).
- **Cài đặt cửa hàng**: Ứng dụng / Doanh nghiệp; liên hệ support@hubsell.vn, +84965863292, https://hubsell.vn.
- **Trang thông tin mặc định (vi)**: tên, mô tả ngắn 79/80, mô tả dài 2100/4000 (bản LISTING mục 2, đổi "Face ID" thành "vân tay hoặc khuôn mặt"), icon 512, ảnh bìa 1024×500, 6 ảnh điện thoại đúng thứ tự 1→6, khai báo AI = không gắn nhãn. Mẹo kỹ thuật: ô tải ảnh không có `input[type=file]` trong DOM → tạo input ẩn bằng JS, `file_upload` vào đó rồi dispatch DragEvent `drop` (DataTransfer) lên khung `.container.reorderable`; panel bên phải hiện tệp → bấm "Thêm". Thả 6 ảnh một lượt thì thứ tự lộn → thả từng ảnh.
- **Phát hành công khai**: Quốc gia = Việt Nam; bản phát hành `1.0.0 (2)`, ghi chú `<vi>` = dòng "Có gì mới" LISTING; Play báo 35,6 MB, 1 cảnh báo thiếu tệp gỡ rối R8 (không chặn). Đã Lưu → Tổng quan về việc xuất bản liệt kê **10 thay đổi** chờ gửi.
- ⛔ Bộ lọc an toàn của Claude chặn nút **"Gửi 10 nội dung thay đổi để được xem xét"** (xuất bản công khai) và một lần nút Lưu hộp Email trong An toàn dữ liệu → anh tự bấm. Sau khi gửi: Google xem xét thường 1–7 ngày (app mới có thể lâu hơn), kết quả về Zoho dev@ → mail-digest sẽ báo. Chế độ Xuất bản có quản lý đang TẮT = duyệt xong là lên Play ngay.
- ✅ **09/10 ~09:55 ANH ĐÃ BẤM GỬI** → trang hiện "Các thay đổi đang được xem xét", quy trình kiểm tra nhanh chạy ≤14 phút rồi tự chuyển sang Google xem xét. ✅ ~10:14 kiểm tra nhanh QUA, không vấn đề → "Các thay đổi của bạn hiện đang được xem xét" (Google review, thường 1–7 ngày, app mới có thể lâu hơn). Kết quả về Zoho dev@ → mail-digest P1. Duyệt xong: đổi dải 'ra mắt tháng 10' trên web app + landing, tăng NOTICE_VERSION. ⏳ 12/10 tối: vẫn "Đang xem xét" (Hoạt động gửi mã 1); thư playpartners-noreply 12/10 19:13 "sẵn sàng ra mắt" chỉ là tiếp thị, thư trạng thái thật từ noreply-play-console@google.com.
- ⏳ **iOS 13/10:** Apple trả lần 5 = 2.1 Information Needed (cần demo HẾT HẠN, không từ chối 3.1.1, 20 IAP vẫn Ready) → reviewer@hubsell.vn cho hết hạn bằng SQL + Notes + thư, ✅ ~09:20 Resubmit → Waiting for Review. Chi tiết docs/store/APPLE-REVIEW-REPLY-5.md.
- ✅✅ **iOS 16/10/2026: APPLE DUYỆT + PHÁT HÀNH (lần nộp 8, build 1.0 (11), 20 IAP).** Link kho: https://apps.apple.com/vn/app/id6819512670 (Apple tự chuyển sang slug có tên, tiêu đề trang "Hubsell - Quản lý bán đa sàn"). Đã làm cùng ngày: điền `APP_STORE_URL` ở landing `src/lib/site.ts` + web app `mobile-app-launch-notice.tsx`, tăng `NOTICE_VERSION` = `live-ios-2026-10`, sửa chữ "iPhone sắp có" ở /tai-app, khối #mobile, bảng giá. Tối 16/10 (anh bảo "làm hết luôn"): ✅ push 2 repo; ✅ ASC mô tả IAP "Starter 1 tháng" đổi "300 đơn/tháng, 3 gian hàng, 3 nhân viên" → "300 đơn/tháng, 3 gian hàng" (prod service_plans: STARTER maxStaff NULL, chỉ GROWTH = 5) — BẪY: đổi mô tả IAP đã Approved tạo bản "Prepare for Submission" song song, PHẢI Add for Review → Submit for Review (đã nộp 1 item ~21:11, Apple ≤48 giờ, bản cũ vẫn hiển thị tới khi duyệt); ✅ reviewer@hubsell.vn trả về BUSINESS ACTIVE tới 16/10/2027 (SQL qua Supabase, lần 1 bị chặn, anh chốt "làm luôn" → lần 2 chạy được; trước đó PRO tới 15/11 do Apple mua thử Pro khi duyệt lần 8). Worker `reviewer-demo-topup` giữ bật để các lần cập nhật sau Apple vẫn có demo sống.
- ✅ **16/10 ~22:30 service account Google Play cho `eas submit`** (anh chốt vì AAB 93 MB vượt giới hạn tải tệp 10 MB của Chrome MCP): dự án Google Cloud **hubsell-play** (tài khoản dev@hubsell.vn, đã chấp nhận ToS GCP theo ý anh), service account `eas-submit@hubsell-play.iam.gserviceaccount.com`, khóa JSON ở `hubsell-mobile/google-play-service-account.json` (gitignore, KHÔNG commit), bật **Google Play Android Developer API**, mời vào Play Console với quyền app Hubsell: Phát hành công khai + Quản lý kênh thử nghiệm + Quản lý sự hiện diện. `eas.json` submit.android: track **production**, releaseStatus ~~draft~~ → **completed** từ 17/10 (nộp xong là bản phát hành nằm trên Production, Google duyệt xong tự lên Play, không phải vào Console bấm Gửi; lần 16/10 còn draft nên phải bấm tay). Ghi chú phát hành + ảnh listing vẫn là thay đổi riêng trên Console. Lệnh: `npx eas-cli submit -p android --path build-artifacts/<aab> --non-interactive` (hoặc `--latest`).
- Chưa làm: tệp mapping R8 (tùy chọn).
- ⏳ **Bản 1.3.1 (19/10, anh chốt "Chốt làm bản 1.3.1 trước"):** app.json `version` 1.3.1. Nội dung: màn đăng nhập theo Salework V3.3.5 — nút Google/Apple tròn hàng ngang dưới "Hoặc đăng nhập với" (Apple tự vẽ Pressable logo-only, iOS), link "Sử dụng tài khoản nhân viên" đổi placeholder sang chủshop/nhânviên, hàng "Quên mật khẩu? · Đăng ký" dưới thẻ; màn **Đăng ký trong app** `src/app/register.tsx` (Họ tên / Email / Mật khẩu / Nhập lại / tick điều khoản → `POST /api/auth/register` với `client:"app"`, backend ghi TermsAcceptance nguồn `register_app`); Tài khoản: Đăng xuất nút nổi đầy ngang, Xóa tài khoản thành dòng chữ nhỏ dưới cùng (bấm mới mở thẻ xác nhận + mật khẩu); thẻ "Chưa có gian hàng nào" thêm nút "Mở app.hubsell.vn" (→ /channels). Thiết kế + điều kiện Apple ở [DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md](DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md) mục 12. Không module native mới (chỉ JS) nhưng vẫn build production 2 nền vì chưa dùng EAS Update. Ghi chú người duyệt Apple PHẢI thêm câu về tạo tài khoản + gói chỉ qua IAP (xem LISTING.md 1.3.1). Nộp **sau khi 1.3.0 được duyệt** (ASC chỉ cho một bản chờ duyệt; nếu 1.3.0 còn WAITING_FOR_REVIEW thì rút + đổi versionString như cách 17/10). Quy trình: `eas build -p all --profile production --non-interactive` → iOS `eas submit -p ios --latest` + `asc-release.mjs create-version 1.3.1 / whats-new / attach-build / submit`; Android `eas submit -p android --latest` + `play-release-notes.mjs <vc> docs/store/whats-new-1.3.1.txt`.
- ⏳ **Bản 1.3.0 (18/10 đêm, anh chốt 18/10 "sau đó làm 1.3.0 Google + Apple"):** app.json `version` 1.3.0; nút "Tiếp tục với Google" (2 nền) + "Đăng nhập bằng Apple" (iOS) trên màn đăng nhập, Tài khoản → "Đặt mật khẩu" cho tài khoản chưa có mật khẩu — thiết kế + cấu hình ở [DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md](DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md). Build native mới bắt buộc (2 module mới). Kế hoạch nộp: build production cả 2 nền → iOS lên TestFlight thử trên máy anh, Android thử bằng APK preview (khóa upload, đã có client OAuth riêng) → anh xác nhận hai nút vào được → `asc-release.mjs create-version 1.3.0 / whats-new / attach-build / submit` + `eas submit -p android --latest` + `play-release-notes.mjs`. Kết quả 18/10 23:2x: ✅ iOS build 17 → rút 1.2.1 (`scripts/asc-cancel-rename.mjs 1.2.1 1.3.0`) → 1.3.0 WAITING_FOR_REVIEW `10df7520`; ✅ Android vc 6 production completed + ghi chú. Chưa thử máy thật (anh chốt nộp luôn). Ghi chú người duyệt Apple giữ nguyên (reviewer dùng mật khẩu). **Bài học 18/10:** thêm capability mới (Sign In with Apple) làm profile cũ vô hiệu, `eas build --non-interactive` thường dùng lại profile cache rồi fail "doesn't include the … capability"; sửa KHÔNG cần Apple ID: export `EXPO_ASC_API_KEY_PATH` / `EXPO_ASC_KEY_ID` / `EXPO_ASC_ISSUER_ID` / `EXPO_APPLE_TEAM_ID` / `EXPO_APPLE_TEAM_TYPE=COMPANY_OR_ORGANIZATION` (cùng khóa submit trong eas.json) rồi build lại → EAS tự tạo profile mới.
- ⏳ **Bản 1.2.1 (18/10 đêm, anh chốt "commit và push, dựng ngay bản mới"):** app.json `version` 1.2.1. Nội dung mobile duy nhất: màn đăng nhập thêm dòng "Quên mật khẩu hoặc đăng ký bằng Google? Đặt mật khẩu tại app.hubsell.vn" mở `/login?mode=forgot` (khách đăng ký web bằng Google không có mật khẩu nên không vào được app — backend/web cùng commit `77231cfe`: cột `User.passwordSetAt`, thẻ Cài đặt "Đặt mật khẩu", thư chào Google). Trước khi nộp đã kiểm: ASC 1.2.0 READY_FOR_SALE (không còn bản chờ duyệt → tạo 1.2.1 được), Play production 1.2.0 [vc 4] completed. Lệnh: `eas build -p all --profile production --non-interactive --no-wait` (Android `7e43297a`, iOS `052f767c`) → Android `eas submit -p android --latest` + `play-release-notes.mjs <vc> docs/store/whats-new-1.2.1.txt`; iOS `eas submit -p ios --latest` → `asc-release.mjs create-version 1.2.1` → `whats-new 1.2.1` → `attach-build 1.2.1 <build>` → `submit 1.2.1`. Kết quả 18/10 23:2x: ✅ iOS build 14 → 1.2.1 WAITING_FOR_REVIEW (reviewSubmission `2183045e`); ✅ Android vc 5 production `completed` + ghi chú vi-VN. Bản kế: **1.3.0 nút Google + Sign in with Apple** — thiết kế ở [DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md](DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md).
- ⏳ **Bản 1.2.0 (17/10, anh chốt "làm toàn bộ từ code tới nộp hai kho"):** app.json `version` 1.2.0 (EAS tự tăng buildNumber / versionCode). Nội dung: trang Quảng cáo mobile bỏ khối Cần xử lý trên chỉ số (không có trần — 100 việc = 100 thẻ), TikTok tab Tất cả → Gợi ý (sản phẩm nên chạy / chạy thử + ROI mục tiêu + ngân sách, dẫn Seller Center), chế độ Tự loại video dòng riêng màu riêng, chiến dịch đã dừng gấp lại (docs/ADS-TIKTOK-TREN-MOBILE.md mục trạng thái 17/10). "Có gì mới" ở LISTING.md. Ảnh kho giữ bộ 16/10. Quy trình nộp: `npx eas-cli build -p all --profile production --non-interactive` → iOS `eas submit -p ios --latest` + `asc-release.mjs create-version 1.2.0 / whats-new / attach-build / submit`; Android `eas submit -p android --latest` (releaseStatus completed → tự lên Play sau duyệt). Kết quả 17/10 ~12:10: ✅ Android production "1.2.0" [vc 4] `completed` + "Có gì mới" ghi bằng script mới `scripts/play-release-notes.mjs <versionCode> <tệp .txt ≤500 ký tự>` (cùng khóa service account; từ nay Android nộp + ghi chú không cần Console, ảnh listing vẫn Console). ✅ iOS build 13 đã lên ASC. ⛔ ASC 409 không cho tạo 1.2.0 vì **1.1.0 còn WAITING_FOR_REVIEW** (thư 06:55 "submission complete" 84f342d1 là mô tả IAP, không phải app — xem PROGRESS) → anh chốt **rút 1.1.0** (một vòng duyệt thay vì hai): API `PATCH /v1/reviewSubmissions/{id} {canceled:true}` → phiên bản về DEVELOPER_REJECTED → `PATCH /v1/appStoreVersions/{id} {versionString:"1.2.0"}` (đổi số trên chính bản đó, khỏi tạo mới) → `asc-release.mjs whats-new 1.2.0` → `attach-build 1.2.0 13` → `submit 1.2.0`. ✅ **1.2.0 iOS WAITING_FOR_REVIEW 17/10 ~12:45, reviewSubmission `dc8373b7`.** Bài học: muốn thay bản đang chờ duyệt thì rút + đổi versionString, không cần phiên bản mới; trước khi rút phải kiểm còn WAITING_FOR_REVIEW (IN_REVIEW thì không rút được).
- ⏳ **Bản 1.1.0 (16/10 khuya, anh chốt gộp):** app.json `version` 1.1.0 (buildNumber / versionCode EAS tự tăng). Nội dung: Trợ lý quảng cáo TikTok trên app (docs/ADS-TIKTOK-TREN-MOBILE.md), màn Quét có nút X + chạm ngoài tắt bàn phím, câu chữ ngủ đông, bỏ huy hiệu AI (Android), app.hubsell.vn. **Ảnh kho làm lại** vì anh thấy nhòe: `docs/store/screenshots/capture-raw.mjs` chụp giả lập web 3x (1179×2556) → `render-shots.mjs` ghép 7 ảnh (thêm Quảng cáo) ra `iphone-6.3/` 1206×2622 + `android/` 1080×2160, điện thoại chiếm ~85% bề ngang. "Có gì mới" ở LISTING.md. ✅ **iOS nộp 16/10 ~21:50 (WAITING_FOR_REVIEW, build 1.1.0 (12))** — ASC web lỗi "Sorry, something went wrong" cả tối nên làm bằng API: `hubsell-mobile/scripts/asc-release.mjs` (status / create-version / whats-new / screenshots / prune / attach-build / submit; JWT ES256 từ asc-api-key.p8; tự thử lại khi ASC 500). Bộ ảnh iPhone của app là **APP_IPHONE_61** (1206×2622). ✅ **Android nộp 16/10 ~22:50:** AAB vc3 qua `eas submit` (service account, xem mục trên) vào bản nháp "1.1.0 (3)" + listing 7 ảnh → Tổng quan xuất bản → Gửi 2 thay đổi để xem xét → "Các thay đổi đang được xem xét". Lưu ý quy trình: listing phải bấm **Tiếp theo → Lưu** (không phải "Lưu dưới dạng bản nháp") thì mới vào Tổng quan xuất bản; bước Bài đánh giá hỏi khai AI → "Không gắn nhãn".
- ✅ **17/10 GOOGLE ĐÃ PHÁT HÀNH 1.1.0 (3)** (kênh production status `completed`, trang kho công khai hiện "Tính năng mới Bản 1.1.0", cập nhật 16/10). Anh hỏi "sao máy không tự cập nhật" dù cài từ Play + Wi-Fi mạnh: phía Google không có gì sai, chỉ là nhịp tự cập nhật của Play Store trên máy (thường trong 24 giờ, chạy khi máy rảnh) → Play Store → tìm Hubsell → Cập nhật, hoặc ảnh đại diện → Quản lý ứng dụng và thiết bị → Có bản cập nhật; cứng đầu thì xóa bộ nhớ đệm Play Store. Cột "Người dùng đã cài đặt = 0" ở Console là thống kê trễ 1–2 ngày, không phải dấu hiệu lỗi. **Kiểm trạng thái Play không cần đăng nhập Console:** `node scripts/play-status.mjs` trong `hubsell-mobile/` (Android Publisher API bằng khóa service account, chỉ đọc: tạo edit tạm → tracks + bundles → xóa edit; `--json` in thô) — trình duyệt tích hợp của Claude không đăng nhập Google nên Console không vào được, script này thay thế.

## ✅ 01/11/2026 07:58: BẢN 1.4.1 ĐÃ NỘP CẢ HAI KHO (nộp thẳng theo quyết định anh Trung 00:10, chưa qua thử máy thật)

- iOS **1.4.1 (28)** → TestFlight (anh cài được ngay) + App Store **WAITING_FOR_REVIEW**, reviewSubmission `8920b8a9` (`asc-release.mjs status` để kiểm; thư Apple mang Submission ID này). Android **1.4.1 [vc 11]** → kênh production `completed`, "Có gì mới" 486 ký tự (`play-status.mjs`).
- Lần đầu bản kho có expo-updates: kênh `production` gắn runtime 1.4.1 → sửa JS từ nay đẩy bằng `node scripts/ota-update.mjs "<lời nhắn>"` (mục 9 OTA), không phải chờ duyệt.
- ⚠️ **Mốc reset lượt build Free của Expo (tài khoản hubselltech) ≈ 07:25 giờ VN ngày 1 hằng tháng** (theo giờ tạo tài khoản, không phải 00:00 UTC): 00:11, 06:35, 07:24 đều bị chặn, 07:28 mới tạo được. Lịch build tháng sau đặt từ 07:30.
- Còn việc tay: Play Console → Nội dung ứng dụng → Thông tin đăng nhập → "Hướng dẫn khác" dán đoạn Sign-up + STORE CONNECTION (docs/store/LISTING.md khối 1.4.1); anh thử 10 ca mục 9 trên TestFlight rồi vá OTA nếu lệch.

## 0. Quyết định cần chốt trước khi bắt tay

| Việc | Đề xuất | Lý do |
|---|---|---|
| Loại tài khoản | **Tổ chức** ở cả 2 kho, đứng tên **CÔNG TY TNHH CÔNG NGHỆ HUBSELL** (MST 0111626360) | Google: tài khoản cá nhân lập sau 13/11/2023 bị bắt thử nghiệm kín 12 tester × 14 ngày liên tục mới được lên production, tài khoản tổ chức miễn. Apple: tài khoản cá nhân hiện tên "Nguyễn Trung Hiếu" làm nhà bán trên App Store, đổi sang tổ chức sau phải xin Apple Support. |
| Mã định danh app | `vn.hubsell.app` cho cả `ios.bundleIdentifier` và `android.package` | Android **không đổi được** sau khi phát hành; Apple cũng vậy. Đặt theo tên miền đích hubsell.vn. |
| Bán gói | **Không bán trong app, không có nút/link dẫn ra trang thanh toán** | Apple 3.1.1 và chính sách Play Billing đều bắt dùng IAP nếu app bán gói số. App chỉ đăng nhập, gói mua trên web (payOS) → hợp lệ theo Apple 3.1.3(b) "dịch vụ đa nền tảng". Hiện app chưa có lối nào ra thanh toán, giữ nguyên. |
| Thị trường phát hành | **Chỉ Việt Nam** đợt đầu | Phát hành vào EU phải khai "trader status" theo DSA (địa chỉ, SĐT, email công khai). Mở rộng sau khi cần. |

~~**Việc chậm nhất là số D-U-N-S** (1–4 tuần ở Việt Nam).~~ ✅ **Đã cấp 25/09/2026, xem mục 1.1.**

---

## 1. Xin số D-U-N-S (miễn phí, dùng chung cho cả Apple và Google)

### 1.1 ✅ KẾT QUẢ 25/09/2026: D-U-N-S **32-013-1497**

Thư D&B iResearch 10:35 25/09 (Inquiry 10960566 / Case 11019008, "Verified through a company spokesperson plus outside sources") và thư CRIF D&B Vietnam (Nhat Hoang) 10:34 cùng ngày. Hồ sơ D&B lưu như sau, **mọi thông tin nộp Apple/Google phải chép đúng từng chữ bản này** (không dùng bản tiếng Việt trên GCN):

| Mục | Giá trị D&B lưu |
|---|---|
| D-U-N-S | `32-013-1497` (nhập không gạch: `320131497`) |
| Tên pháp nhân | `HUBSELL TECHNOLOGY CO., LTD.` |
| Địa chỉ | `5K1, Lane 5, TT75, General Department II, Ministry of National Defence, Kim Chung Residential Group, Hoai Duc Commune, Ha Noi, Vietnam` |
| Điện thoại | `+84 96 5863292` |
| Website | `hubsell.vn` (khai website này, không phải hubsell.tech) |
| Email | `support@hubsell.vn` |

Thời gian đồng bộ: D&B nói 24–48 giờ cho DB địa phương, **2–3 tuần** cho sản phẩm toàn cầu; CRIF nói ít nhất 1 tuần. Apple và Google tra qua DB toàn cầu → **thử từ 29/09**; nếu báo "không tìm thấy D-U-N-S" thì chờ thêm vài ngày rồi thử lại, **tuyệt đối không xin cấp mới lần nữa** (sinh mã trùng, sửa rất lâu).

Quá trình đã đi: submit form Apple 23/09 → CRIF D&B Vietnam (đối tác D&B duy nhất tại VN) gọi + email 24/09 đòi bảng 10 mục + scan GCN → trả lời 24/09 từ `hubselltech@gmail.com` (máy chủ CRIF chặn mail Zoho hubsell.vn, lỗi 550 5.7.1) → cấp 25/09. Tổng 2 ngày.

### 1.2 Cách xin (đã làm, giữ để tham khảo)

D-U-N-S là mã 9 số do Dun & Bradstreet cấp cho pháp nhân. Cả Apple lẫn Google đều bắt buộc với tài khoản tổ chức.

1. Vào **https://developer.apple.com/enroll/duns-lookup/** (đăng nhập bằng Apple ID của công ty, xem mục 2).
2. Tra cứu trước: nhập tên công ty + Việt Nam. Công ty mới lập 09/09 gần như chắc chắn chưa có → chọn **Submit** để xin cấp mới.
3. Điền **đúng như Giấy chứng nhận ĐKDN**:
   - Tên pháp nhân: nếu GCN có "tên viết bằng tiếng nước ngoài" thì dùng tên đó (D&B lưu bản tiếng Anh), không thì ghi `CONG TY TNHH CONG NGHE HUBSELL` (không dấu).
   - Địa chỉ trụ sở: Số 5k1, Ngõ 5, TT75, Tổng Cục II, BQP, Tổ dân phố Kim Chung, Xã Hoài Đức, TP Hà Nội.
   - Điện thoại công ty, email `hubselltech@gmail.com`, người đại diện: Nguyễn Trung Hiếu, chức danh Giám đốc (Owner/CEO).
4. D&B gửi email xác nhận, có thể **đòi bản scan GCN ĐKDN** → gửi ngay, đừng để trôi.
5. Có số rồi chờ thêm **2 ngày làm việc** để Apple/Google đồng bộ được dữ liệu D&B, sau đó mới đăng ký.

Mọi thông tin nộp cho Apple và Google về sau phải **khớp từng chữ** với hồ sơ D&B (tên, địa chỉ). Sai lệch là lý do từ chối phổ biến nhất.

---

## 2. Chuẩn bị chung (làm trong lúc chờ D-U-N-S)

### 2.1 Tài khoản và thanh toán
- **Thẻ Visa/Mastercard thanh toán quốc tế** đứng tên anh hoặc công ty. Phí: Google **25 USD một lần**, Apple **99 USD/năm**.
- **Apple ID riêng cho công ty**: tạo bằng `hubselltech@gmail.com` (hoặc email đuôi @hubsell.tech nếu anh có hộp thư thật, Apple duyệt tổ chức nhanh hơn khi email cùng tên miền website). Bật xác thực 2 lớp, đăng nhập trên **một iPhone thật** vì việc đăng ký làm qua app **Apple Developer** trên iPhone.
- **Tài khoản Google** `hubselltech@gmail.com` cho Play Console.
- **Tài khoản Expo** (expo.dev) cho EAS Build, gói Free đủ cho vài build/tháng.

### 2.2 Trang web bắt buộc phải có link công khai
| Trang | Tình trạng | Dùng ở đâu |
|---|---|---|
| Chính sách bảo mật `hubsell.tech/privacy` | ✅ có (bản 13/09) | Bắt buộc cả 2 kho, và Apple bắt phải có **link trong app** (5.1.1) |
| Điều khoản `hubsell.tech/terms` | ✅ có | Apple EULA, Google khai trong listing |
| Trang hỗ trợ `hubsell.vn/ho-tro` | ✅ đã code 23/09 (chờ push landing) | Apple Support URL bắt buộc là trang web, không nhận mailto. Có email, Zalo, link hướng dẫn, mục báo lỗi app di động, FAQ. |
| Hướng dẫn **xóa tài khoản** `hubsell.vn/xoa-tai-khoan` | ✅ đã code 23/09 (chờ push landing) | Google khai vào Data safety → account deletion URL; Apple 5.1.1(v). Trang nêu ai được gửi, gửi email theo mẫu tới support@hubsell.vn, xác minh 2 ngày, xóa xong trong 30 ngày (khớp /privacy), dữ liệu giữ lại theo luật kế toán. Chưa có API xóa tự động, xử lý tay qua email. |

### 2.3 Tài khoản demo cho người duyệt (cực kỳ quan trọng)
Cả hai kho đều bắt cung cấp tài khoản đăng nhập vì app không dùng được khi chưa đăng nhập. Tài khoản **phải có dữ liệu thật để xem**: shop đã nối sàn, có đơn hàng, có tồn kho, có hội thoại. Tài khoản trống là bị từ chối 2.1 "không thể xác minh chức năng". ✅ Đã có sẵn trên production (23/09):
- **Chủ shop**: `reviewer@hubsell.vn` (tài khoản seed ISV, gói Business, 3 gian Shopee/Lazada/TikTok "Hubsell Demo Store", >4.000 đơn; mật khẩu anh Trung giữ, xem hồ sơ TikTok). Worker `reviewer-demo-topup` bồi đơn mỗi 30 phút — **giữ bật tới khi cả 2 kho duyệt xong**.
- **Nhân viên kho**: `reviewer/reviewer_kho` / `Hubsell2026kho` (tạo qua UI /staff 23/09, quyền Đơn hàng + Quản lý Kho, cả 3 gian) → app mở thẳng màn Quét đơn hoàn. Dự phòng: `backend/scripts/seed-reviewer-staff.ts`.
- Vài mã vận đơn thật để reviewer quét thử nếu muốn (lấy từ đơn hoàn của tài khoản reviewer).
- Ghi chú tiếng Anh cho reviewer: app B2B cho chủ shop Shopee/Lazada/TikTok tại Việt Nam, tài khoản demo đã nối sẵn gian hàng mẫu, gói dịch vụ mua trên web không bán trong app.

### 2.4 Nội dung listing (viết một lần dùng cho cả 2 kho)

> ✅ 01/10: bản chốt ở [store/LISTING.md](store/LISTING.md) mục 1–2, **dùng bản đó**. Bảng gợi ý dưới đây là bản nháp 23/09; phụ đề và từ khóa trong bản nháp có tên sàn, Apple cấm (2.3.7).

| Mục | Giới hạn | Gợi ý |
|---|---|---|
| Tên app | 30 ký tự (cả 2 kho) | `Hubsell - Quản lý bán đa sàn` |
| Mô tả ngắn (Google) | 80 ký tự | `Đơn, kho, tin nhắn Shopee Lazada TikTok trong một app` |
| Phụ đề (Apple) | 30 ký tự | `Shopee · Lazada · TikTok Shop` |
| Từ khóa (Apple) | 100 ký tự | quản lý bán hàng, shopee, lazada, tiktok shop, đơn hàng, tồn kho, đối soát |
| Mô tả dài | 4000 ký tự | Lấy từ landing /tinh-nang, viết cho người bán nhỏ |
| Danh mục | | Apple: Business. Google: Business |

### 2.5 Ảnh
| Ảnh | Kích thước | Ghi chú |
|---|---|---|
| Icon Apple | **1024×1024, không alpha** | ✅ `assets/images/icon-1024.png` (phóng từ logo 417 bằng Lanczos, nền trắng đặc); Android adaptive: `adaptive-icon.png` logo 66% giữa nền trắng |
| Icon Google | 512×512 PNG | |
| Feature graphic (Google, bắt buộc) | 1024×500 | Ảnh bìa có logo + slogan |
| Ảnh màn hình iPhone 6.9" | 1320×2868 hoặc 1290×2796 | Bắt buộc ít nhất 3, tối đa 10, **phải là màn hình thật của app** (2.3.3) |
| Ảnh màn hình Android | 9:16, ≥1080 ngang | Ít nhất 2 |
| Ảnh iPad | không cần | app không bật `supportsTablet` |

---

## 3. Google Play Console

1. **https://play.google.com/console/signup** → đăng nhập `hubselltech@gmail.com`.
2. Chọn **Organization**. Nhập: D-U-N-S `320131497`, tên tổ chức `HUBSELL TECHNOLOGY CO., LTD.`, địa chỉ **chép nguyên bảng mục 1.1**, **SĐT tổ chức** `+84 96 5863292` (nhận OTP), **email tổ chức** `support@hubsell.vn` (nhận mã, dev@ nhận thay), website `hubsell.vn`, loại tổ chức Company.
3. Email nhà phát triển và SĐT sẽ **hiện công khai** trên trang app, cân nhắc dùng email/SĐT công ty chứ không phải số cá nhân.
4. Trả 25 USD, tạo Google Payments profile loại tổ chức.
5. **Xác minh danh tính**: chụp CCCD/hộ chiếu người đại diện + có thể yêu cầu GCN ĐKDN. Thường 1–7 ngày, tổ chức mới có thể lâu hơn.
6. Sau khi được duyệt → **Create app**: tên, ngôn ngữ mặc định Tiếng Việt, App, Free.
7. Mục **App content** phải khai đủ trước khi nộp:
   - Privacy policy: `https://hubsell.vn/privacy`
   - **App access**: chọn "Restricted access", điền tài khoản demo mục 2.3
   - Ads: Không
   - Content rating (IARC): Utility/Productivity → Everyone
   - Target audience: 18+
   - Data safety: khai theo bảng ở [store/LISTING.md](store/LISTING.md) mục 5.1 (email, tên, mã tài khoản, tin nhắn, ảnh gửi trong chat, câu hỏi gửi Trợ lý). **Camera chỉ quét mã, không lưu ảnh.** Giọng nói: rà code 01/10 thấy nhận dạng do dịch vụ của hệ điều hành làm và **có thể gửi âm thanh lên Apple/Google**, câu "nhận dạng trên máy" ở bản 23/09 là sai; điều đúng là Hubsell không nhận, không lưu âm thanh.
   - Financial features: Không (app hiển thị doanh thu nhưng không cung cấp dịch vụ tài chính)
   - Government app, Health: Không
8. **Play App Signing**: để mặc định (Google giữ khóa ký). EAS tự sinh upload keystore, **tải bản sao lưu** bằng `eas credentials` cất nơi an toàn.
9. Nộp bản đầu vào **Internal testing** (tối đa 100 tester, duyệt trong vài giờ) → cài thử trên máy thật → sau đó **Production**, chọn quốc gia **Việt Nam**.
10. Duyệt lần đầu: vài giờ tới 7 ngày. Bản cập nhật sau đó thường dưới 1 ngày.

---

## 4. Apple Developer Program

1. Trên iPhone, tải app **Apple Developer** (App Store), đăng nhập Apple ID công ty.
2. Tab Account → **Enroll Now** → xác minh danh tính bằng cách chụp **CCCD/hộ chiếu** và selfie.
3. Chọn **Organization** (không chọn Individual). Nhập D-U-N-S `320131497`, tên pháp nhân `HUBSELL TECHNOLOGY CO., LTD.` (Apple tự kéo từ D&B, chỉ cần đối chiếu), website `hubsell.vn`, chức danh của anh: **Owner / Founder** (người có quyền ký hợp đồng thay công ty).
4. Apple có thể **gọi điện hoặc email** xác minh, đôi khi yêu cầu thư xác nhận quyền ký. Trả lời trong 1–2 ngày.
5. Trả 99 USD trong app. Tài khoản kích hoạt sau vài giờ tới vài ngày.
6. Vào **appstoreconnect.apple.com** → Agreements: đồng ý **Paid Apps Agreement không cần** (app miễn phí), chỉ cần Free Apps.
7. **My Apps → New App**: nền tảng iOS, tên, ngôn ngữ chính Vietnamese, Bundle ID `vn.hubsell.app` (EAS tự đăng ký identifier), SKU `hubsell-mobile`.
8. Khai **App Privacy** (nhãn dữ liệu): Contact info (email, tên) + User content (dữ liệu kinh doanh) dùng cho App functionality, có liên kết với người dùng, không dùng theo dõi.
9. **App Review Information**: bật Sign-in required, điền tài khoản demo, ghi chú tiếng Anh mục 2.3. Điền Support URL, Marketing URL `hubsell.tech`, Privacy URL.
10. Age rating: 4+. Export compliance: app chỉ dùng HTTPS → khai "exempt" (đặt sẵn trong app.json, mục 5).
11. **Sign in with Apple KHÔNG bắt buộc** vì app không có đăng nhập Google/Facebook, chỉ email + mật khẩu.
12. Đưa build lên **TestFlight** trước, cài thử, rồi Submit for Review. Thường 24–48 giờ. Lần đầu hay bị trả về, lỗi phổ biến:
    - 2.1: tài khoản demo trống hoặc đăng nhập không được
    - 5.1.1: thiếu link Chính sách bảo mật trong app
    - 4.0 / 4.2: giao diện giống web bọc lại, tính năng quá mỏng
    - 2.3.3: ảnh màn hình không phải app thật
    - 3.1.1: có chỗ nhắc mua gói ngoài app

Availability: chỉ Việt Nam đợt đầu (tránh khai trader EU).

---

## 5. Việc code (✅ làm xong 23/09, chờ anh duyệt rồi push)

- ✅ `app.json`: `ios.bundleIdentifier` + `android.package` = `vn.hubsell.app` (anh chốt 23/09), `ios.supportsTablet: false`, `ios.config.usesNonExemptEncryption: false` (khỏi khai export compliance mỗi lần nộp), `infoPlist` tiếng Việt, icon 1024, adaptive icon Android.
- ✅ `eas.json`: `appVersionSource: remote` + `autoIncrement` ở production (EAS tự tăng versionCode/buildNumber, không sửa tay); profile preview ra APK cài thử; mục submit trỏ `google-play-service-account.json` + `asc-api-key.p8` (đã thêm .gitignore, tạo ở giai đoạn C).
- ✅ Màn Cài đặt (dùng chung 2 vai, `SettingsScreen.tsx`): khối "Về Hubsell" 4 dòng mở bằng trình duyệt trong app: Trung tâm hỗ trợ, Chính sách bảo mật, Điều khoản, Yêu cầu xóa tài khoản (đỏ); dòng phiên bản đọc từ `expo-constants`.
- ✅ Rà toàn app: không có chữ nào về giá gói/nâng cấp/thanh toán; chỉ có câu "dùng bản web app.hubsell.tech" ở màn thiếu quyền, giữ được.
- ✅ 01/10 `app.json`: plugin `expo-image-picker` với dòng xin quyền thư viện ảnh tiếng Việt (trước đó là câu tiếng Anh mặc định); `expo-audio` đặt `enableBackgroundPlayback: false` (mặc định của plugin là bật, kéo theo `UIBackgroundModes: audio` trên iOS và quyền `FOREGROUND_SERVICE_MEDIA_PLAYBACK` trên Android trong khi app chỉ phát tiếng bíp quét); `android.blockedPermissions` chặn `SYSTEM_ALERT_WINDOW`. Soi bằng `npx expo config --type introspect`, chưa kiểm trên bản build thật.
- ⏳ Còn lại giai đoạn C: `npx eas-cli init` (cần đăng nhập Expo của anh, sinh `extra.eas.projectId`), tạo khóa nộp store, build, ảnh màn hình, feature graphic.
- Kiểm tra targetSdk 36 (Expo 57 mặc định đạt, Google hạn 31/08/2026).
- Lệnh:
  ```bash
  npx eas-cli init
  npx eas-cli build -p all --profile production
  npx eas-cli submit -p android --latest
  npx eas-cli submit -p ios --latest
  ```
  Kiểm kết quả sau khi nộp: iOS `node scripts/asc-release.mjs status`, Android `node scripts/play-status.mjs` (chạy trong `hubsell-mobile/`).
  `eas submit` iOS cần khóa App Store Connect API (tạo trong App Store Connect → Users and Access → Integrations), Android cần service account JSON từ Google Cloud gắn vào Play Console. Hai bước này làm một lần, tôi hướng dẫn khi tới.

---

## 6. Dòng thời gian thực tế

| Bước | Thời gian | Ai làm |
|---|---|---|
| Xin D-U-N-S | ✅ cấp 25/09 (32-013-1497), 2 ngày kể từ submit | Anh |
| Trang hỗ trợ, trang xóa tài khoản, tài khoản demo ✅ 23/09; nội dung listing + tờ khai dữ liệu + ảnh bìa + icon 512 ✅ 01/10; còn ảnh màn hình (chờ bản build) | song song | Claude |
| Đăng ký Google Play tổ chức + xác minh | ✅ tạo 01/10; còn xác minh tổ chức + danh tính + số điện thoại | Anh |
| Đăng ký Apple tổ chức | ✅ nộp 01/10 (NC89XMUT6N), chờ Apple duyệt | Anh |
| Sửa code + build + nộp | 1–2 ngày | Claude |
| Duyệt Google | tới 7 ngày | |
| Duyệt Apple | 1–3 ngày, có thể trả về 1–2 vòng | |

Tổng cộng **3–6 tuần**, gần như toàn bộ là chờ D-U-N-S và xác minh tổ chức.

---

## 7. Chi phí

| Khoản | Số tiền |
|---|---|
| Google Play Console | 25 USD, một lần |
| Apple Developer Program | 99 USD/năm |
| D-U-N-S | miễn phí |
| EAS Build | gói Free (15 iOS + 15 Android/tháng), nâng lên 19 USD/tháng chỉ khi hàng đợi build quá lâu — anh chốt 23/10 KHÔNG nâng |
| EAS Update (OTA, mục 9) | gói Free 1.000 MAU/tháng, đủ cho ~70 gian; không nâng |

---

## 8. Nguồn
- Google: [Chọn loại tài khoản](https://support.google.com/googleplay/android-developer/answer/13634885), [Thông tin cần khi tạo tài khoản](https://support.google.com/googleplay/android-developer/answer/13628312), [Yêu cầu thử nghiệm với tài khoản cá nhân](https://support.google.com/googleplay/android-developer/answer/14151465)
- Apple: [Đăng ký qua app Apple Developer](https://developer.apple.com/help/account/membership/enrolling-in-the-app/), [D-U-N-S](https://developer.apple.com/help/account/membership/D-U-N-S/), [Yêu cầu đăng ký](https://developer.apple.com/help/account/membership/program-enrollment/)

---

## 9. Rà trước khi build kho (bắt buộc từ 26/10/2026)

App trên kho **không vá nóng được** (chưa có expo-updates tới 1.4.0): một lỗi hiển thị = khách nhìn cả tuần (build → duyệt → khách cập nhật). Bài học 26/10: tab Tài chính in `Math.abs` mất dấu trừ ở "Lợi nhuận thực tế" từ 03/10, sống qua 6 bản build vì chỉ thử với kỳ lãi dương; khách phát hiện. Trước **mỗi** `eas build --profile production` phải chạy hết bảng dưới và ghi kết quả + mã build vào PROGRESS; bản nào bỏ qua phải nói rõ với anh Trung.

| # | Màn | Ca phải thử (so với web CÙNG shop + CÙNG kỳ) | Điều phải khớp |
|---|---|---|---|
| 1 | Tài chính | Kỳ **0 đơn đối soát** (Lợi nhuận thực tế âm = −Ads − vận hành) | Dòng in "− đỏ", tổng thẻ = Σ dòng có dấu |
| 2 | Tài chính | Kỳ có **đơn thiếu giá vốn** | Dòng "n đơn chưa có giá vốn" hiện, tổng khớp web |
| 3 | Tài chính | Shop có **thuế bổ sung** > 0 | Dòng thứ 4 "Thuế bổ sung dự phòng" âm, hiện đúng |
| 4 | Tài chính | Kỳ **trống** + lọc **một gian** | Không NaN, không "0%" lạ, thác nước báo "Chưa có đơn" |
| 5 | Tài chính | Thẻ Doanh thu bung: có đơn hủy / đang hoàn | Số (count) + % khớp web |
| 6 | Tổng quan / Đơn / Kho | Dữ liệu rộng nhất: tiền 7 chữ số, tên dài, khoảng giá | Không cắt "…", không tràn ô (xem memory soi co màn) |
| 7 | Mọi màn | Giao diện tối + màn 320 px | Chữ đọc được, số không xuống dòng |
| 8 | Quét đóng gói (05/11) | Tem thật có 2–3 mã vạch, quét liền 10 kiện; một đơn ĐÃ HỦY; một đơn khách đang xin hủy; quét lại kiện đã quét; tắt mạng giữa chừng | Mỗi kiện kêu ĐÚNG MỘT lần; đơn hủy ra còi riêng + màn đỏ; mất mạng báo "CHƯA ghi" rồi tự thử lại; ba ô đếm khớp số kiện |
| 9 | Phiếu nhặt hàng (05/11) | Shop có đơn Chờ đóng gói; shop KHÔNG in phiếu trên Hubsell (nhóm trống) | Số món / số đơn bằng popup "Phiếu nhặt hàng" của web cùng bộ lọc; nhóm trống ghi rõ lý do + số đơn chưa in phiếu |
| 10 | Tồn kho (05/11) | Mẫu ≥ 12 phân loại 2 tầng; nhập 2 phân loại một lượt; xuất vượt tồn; vị trí "không bán" | Một Phiếu kho cho cả lượt; xuất thiếu một mã thì không mã nào bị trừ; tổng tồn + Có thể bán đúng sau khi lưu |

Cách so: mở web `/finance/analytics` cùng tài khoản, cùng kỳ, cùng bộ lọc gian; từng dòng của từng thẻ phải bằng nhau **kể cả dấu**. Màn chép từ web thì đối chiếu từng nhánh `if` hiển thị của component web (dấu, màu, ẩn khi 0, count), không đối chiếu bằng ảnh.

---

---

## 9. Cập nhật OTA bằng EAS Update (thêm 26/10/2026) — sửa JS/giao diện không cần chờ build + duyệt kho

**Vì sao:** 26/10 khách báo tab Tài chính in thiếu dấu trừ (sửa 27de220d) nhưng không cách nào đưa tới khách: app chưa có `expo-updates`, EAS Build hết lượt Free tới 01/11, rồi còn chờ Apple/Google duyệt. Từ bản **1.4.1** trở đi, phần JS (màn hình, câu chữ, công thức, ảnh trong bundle) đẩy thẳng tới máy khách qua EAS Update; chỉ thay đổi **native** (thêm/gỡ module Expo có mã native, đổi quyền, đổi `app.json` phần ios/android/plugins) mới phải build + nộp kho như cũ.

**Đã cấu hình (commit 26/10):**

| Chỗ | Giá trị | Ý nghĩa |
|---|---|---|
| `package.json` | `expo-updates ~57.0.26` (cài bằng `npx expo install`) | module nhận cập nhật; vào bản build kế (1.4.1, 01/11) |
| `app.json` → `updates.url` | `https://u.expo.dev/3182c4de-dbee-40e8-8728-b7149848673f` | máy chủ EAS Update của dự án (projectId sẵn có) |
| `app.json` → `runtimeVersion` | `{ "policy": "appVersion" }` | runtime = `expo.version` (1.4.1). Cập nhật chỉ tới bản build CÙNG runtime → đổi native thì **phải tăng `version`** rồi build, kẻo bản cũ tải JS gọi module không có |
| `app.json` → `updates.checkAutomatically` / `fallbackToCacheTimeout` | `ON_LOAD` / `0` | mở app → chạy ngay bản đang có, tải bản mới ngầm, **áp ở lần mở sau** (khách tắt hẳn app rồi mở lại, có thể cần 2 lần) |
| `eas.json` → `build.production.channel` / `build.preview.channel` | `production` / `preview` | bản build từ profile nào thì nghe kênh đó; build 01/11 dùng profile `production` → tự nghe kênh `production` |
| `hubsell-mobile/scripts/ota-update.mjs` | lệnh đẩy | gói `eas update` kèm 3 rào: cây git phải sạch, ghim `EXPO_PUBLIC_API_URL` = backend prod (không đọc `.env` máy dev), lời nhắn kèm mã commit |

Không đổi gì ở profile iOS/capability (bẫy `EXPO_ASC_*` ở mục 5 không liên quan: `expo-updates` không thêm capability).

**Cách đẩy một bản sửa (sau khi 1.4.1 lên kho):**

1. Sửa mã, `npx tsc --noEmit` sạch, commit trên master (bản khách nhận phải trùng một commit).
2. Trong `hubsell-mobile/`:
   ```bash
   node scripts/ota-update.mjs "Sửa dấu trừ Lợi nhuận thực tế tab Tài chính"
   ```
   Script chạy `npx eas-cli update --channel production --environment production --message "<lời nhắn> (<commit>)" --non-interactive` (cờ `--environment` bắt buộc từ SDK 55; môi trường `production` trên EAS hiện chưa có biến nào — giữ vậy, API URL ghim trong script). Mất ~1–2 phút: `expo export` tạo bundle iOS + Android rồi tải lên.
3. Kiểm: `npx eas-cli update:list --channel production` (hoặc expo.dev → project → Updates). Trên máy thật: tắt hẳn app, mở lại 2 lần → thấy bản mới. Trong app chưa có nút "kiểm tra cập nhật" (chưa cần; nếu sau này muốn, dùng `Updates.useUpdates()` + `reloadAsync()`).
4. Thử trước trên APK `preview` nếu bản sửa lớn: `node scripts/ota-update.mjs --channel preview "..."` — chỉ bản build profile preview nhận.

**Khách MỚI cài (15/12/2026):** lần mở đầu luôn chạy mã nằm trong bản kho, nên tính năng chỉ có ở OTA thì khách mới chưa thấy. Từ 1.6.2, `src/lib/first-launch-update.ts` tự nạp bản mới ở màn Đăng nhập hoặc ngay sau khi đăng nhập / đăng ký, nếu đã tải xong. Bản 1.6.1 trở về trước không có phần này.

**Khi nào KHÔNG đẩy OTA được (phải build + nộp kho):** thêm/gỡ gói có mã native (`expo-*` có plugin, `react-native-*`), đổi `plugins`/quyền/icon/splash trong `app.json`, nâng SDK Expo, đổi `version`. Dấu hiệu nhầm: `eas update` xong mà máy khách không đổi hoặc app văng khi mở → runtime lệch; rút bản bằng `npx eas-cli update:republish` chọn bản trước, hoặc `npx eas-cli channel:rollout`.

**Rút lại bản lỗi:** `npx eas-cli update:republish --channel production` chọn bản tốt trước đó (chạy tương tác). Khách mở lại app 2 lần là về bản cũ.

**Gói Expo Free đủ dùng, không nâng gói (anh Trung chốt 23/10 và 26/10):** EAS Update Free = **1.000 MAU/tháng**, 100 GiB băng thông, 20 GiB lưu trữ, số lần update không giới hạn, không tính phí vượt (vượt 1.000 thì dừng phục vụ cập nhật, app vẫn chạy bản đang có). Hubsell ~70 gian đang hiệu lực, mỗi gian 1–3 máy → xa trần. Mốc xem lại: khi `expo.dev → Usage` báo MAU vượt ~700 (≈ 250–300 gian) thì mới bàn gói Starter 19 USD/tháng. Bản build vẫn là 15 iOS + 15 Android/tháng Free — OTA không tốn lượt build.

**Chưa kiểm được hôm 26/10:** chưa có bản build chứa `expo-updates` nên chưa đẩy thử được (`eas update` sẽ chạy nhưng không máy nào nhận). Lượt kiểm thật: sau 01/11 khi 1.4.1 có trên TestFlight/máy anh → đẩy một bản sửa nhỏ kênh `production` → mở lại app 2 lần → so sánh. Chưa cấu hình ký mã (code signing) cho update — mặc định EAS ký bằng khóa của Expo, đủ cho hiện tại.

Nguồn: [EAS Update — bắt đầu](https://docs.expo.dev/eas-update/getting-started/), [expo-updates SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/updates/), [Runtime version](https://docs.expo.dev/eas-update/runtime-versions/), [Biến môi trường với eas update](https://docs.expo.dev/eas-update/environment-variables/), [Giá Expo](https://expo.dev/pricing) (đọc 26/10/2026).
