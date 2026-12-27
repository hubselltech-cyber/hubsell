# Nhiều sản phẩm trên một nền — chặn lây giữa các sản phẩm (bản thiết kế)

> 27/12/2026 ~15:00 viết thiết kế. Anh duyệt thứ tự cùng ngày ("Duyệt, làm S0"). **S0 đã chạy 15:10 27/12 (mục 16): bài kiểm ĐỎ đúng như dự đoán.** Anh 15:30 27/12: "Em tự làm tới thẳng S8 nhé. anh sẽ quay lại kiểm tra sau" → các lát sau làm ở máy, KHÔNG đẩy, không đặt biến Render; nhật ký từng lát từ mục 17. **Công tắc của làn, cổng, van, trần đăng ký, luật hết hạn mặc định TẮT. Hai lưới chống sập (mục 20) mặc định BẬT, có biến tắt.** Anh Trung: "Trước khi làm lát 2 mình cần tối ưu ngay từ đầu để tránh làm sập app
> Hubsell sau này, sau này mình còn ra nhiều sản phẩm khác dạng như này nối vào Hubsell nữa nên cần em phải đưa ra một phương án tổng quát và chi
> tiết, phòng tránh từ xa."
>
> Tệp này là phần NỐI của `CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md` (chặn lây giữa các SHOP). Ở đó trục chặn là shop; ở đây thêm trục SẢN PHẨM. Dùng lại
> đúng các cơ chế đã có (làn kết nối, cổng, bảng điểm, công tắc), không dựng thêm bộ máy thứ hai.
> Sản phẩm con đầu tiên: Hubsell Packing (kho `hubsell-packing`, `docs/THIET-KE.md`). Các lát của Packing (lát 2–4 ở đó) làm SAU các lát S ở mục 11.

## 1. Bài toán

Hubsell Packing chạy chung máy chủ, chung database, chung app với Hubsell ("một ruột, hai mặt tiền", anh chốt 26/12). Cách đó rẻ và khách đổi qua lại
được, nhưng có một cái giá: sản phẩm con dùng chung mọi thứ khan hiếm của Hubsell. Sản phẩm con lại dễ đông người hơn Hubsell, vì tạo tài khoản là
dùng được ngay, không phải nối gian.

Bối cảnh phải nói thẳng: **Hubsell hôm nay chưa đạt đích của chính nó.** Lỗi hết kết nối 800–1.200 lượt một ngày thường, đích là dưới 20
(`KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 10.16). Làn webhook mới bật đêm 27/12, cổng theo shop mới chạy bóng. Thêm một sản phẩm vào đúng cái bể đang
thiếu thì không phải rủi ro xa.

Thiết kế này giữ bốn cam kết:

1. **Sản phẩm con làm gì thì Hubsell vẫn chạy.** Tin đơn từ sàn, đăng nhập, các màn của khách Hubsell không bao giờ xếp hàng sau sản phẩm con.
2. **Mỗi sản phẩm tiêu trong ngân sách của nó.** Vượt thì chính nó chờ hoặc bị từ chối; khách của nó không mất dữ liệu.
3. **Tắt hoặc bóp một sản phẩm không phải khởi động lại Hubsell.**
4. **Tách một sản phẩm ra máy riêng không phải phát hành lại app và không phải chuyển dữ liệu.**

Thiết kế này KHÔNG làm Hubsell nhanh hơn. Việc đó vẫn là bảng điểm và các lát của tệp chặn lây giữa các shop.

## 2. Hiện trạng đã kiểm (27/12/2026, đọc mã ở máy; cây ở máy đi trước production)

Mức chắc: các dòng dưới là đọc mã, chưa đo trên hệ thống thật trừ khi ghi nguồn đo. Biến môi trường trên Render em không đọc lại lượt này.

### 2.1. Thứ mọi sản phẩm đang dùng chung

| Thứ | Hiện trạng | Nguồn |
|---|---|---|
| Tiến trình | Một bản dựng, một tệp vào. `HUBSELL_ROLE` = `web` / `worker` / `all`. Chưa có cách cho một tiến trình chỉ chạy một nhóm đường dẫn | `backend/src/index.ts`, `workers/index.ts:63` |
| Máy web | Render Starter 512 MB, 0,5 CPU; vùng nhớ Node mặc định 320 MB; ~200 nghìn request một ngày (đo 04/12) | `docs/HQ-SUC-KHOE.md` |
| Bể kết nối chính của web | 5 kết nối, chờ tối đa 30 giây. Khách, HQ, đăng nhập, bảng điểm và **toàn bộ Packing** dùng chung | `lib/prisma.ts`, `lib/db-url.ts:23` |
| Làn webhook | Bể riêng 3 kết nối, chỉ đường nhận webhook đơn và ủy quyền dùng; bật 27/12 | `lib/prisma.ts:31`, `services/webhook-inbox.ts` |
| Cổng theo shop | Chạy bóng. Chỉ đếm các tiền tố nặng của Hubsell. **`/api/pack-videos` không nằm trong danh sách** | `config/request-lanes.ts:33` |
| Bảng điểm | Đếm theo giờ và theo máy. **Không có chiều đường dẫn, shop hay sản phẩm** | `lib/request-scoreboard.ts`, bảng `request_hourly_stats` |
| Giới hạn thời gian một câu lệnh | Không có (`statement_timeout` không được đặt) | tìm trong mã: không thấy |
| Lỗi bất đồng bộ không bắt | Express 4: middleware `async` ném lỗi là cả tiến trình web thoát. Đã xảy ra 25/11 (web tự thoát hai lần). Không có bộ bắt ở cấp tiến trình | `middleware/auth.ts:143` |
| Công tắc | Đều là biến môi trường. Nhiều cái đọc theo từng request, nhưng muốn ĐỔI vẫn phải lưu trên Render, tức khởi động lại ~30 giây | `config/pack-video.ts`, `lib/request-gate.ts` |
| Worker | Một tiến trình cho mọi việc nền, kể cả lượt dọn video của Packing (6 giờ một lần) | `workers/index.ts:73-178` |
| Deploy | Web và worker cùng lấy từ thư mục `backend`: sửa một dòng của Packing là cả hai khởi động lại | `render.yaml` |
| Kết nối database | Đang dùng 17 (web 5 + 3 + 1, worker 8). Lúc deploy bản cũ và bản mới cùng giữ nên cần gấp đôi. Trần bộ gộp Supabase 40, trần Postgres 90 | `CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md` mục 4 |

### 2.2. Packing đang chạm vào Hubsell ở đâu

| Chỗ | Hiện trạng | Nguồn |
|---|---|---|
| Video | Máy khách tải THẲNG lên R2 bằng đường dẫn ký sẵn. Byte video không đi qua máy chủ | `services/pack-video/upload.ts:212` |
| Đăng nhập trên đường nóng | Có vé phiên quay 10 phút: quay, tải, khớp tem không đọc database để xác thực | `middleware/pack-session.ts:37` |
| Hạn tốc | 5 lượt / giây, dồn tối đa 50, theo NGƯỜI DÙNG, trong bộ nhớ từng tiến trình; đang chạy bóng | `config/pack-video.ts:262` |
| Một video tốn gì ở database | Khoảng 8–9 lượt đi về: mở (đọc trùng + khớp đơn + ghi), xong (đọc + ghi), khớp tem (khớp đơn + đọc), cộng 3–4 lượt đọc số dư mỗi 15 giây. Bản tải lên 2 gom lượt ghi theo lô nhưng đang tắt | `upload.ts:318,450`, `library.ts:558`, `hours.ts:78` |
| Chạm bảng đơn | Mỗi lần mở video và mỗi lần khớp tem, tài khoản KHÔNG có gian vẫn hỏi bảng Order một câu + bảng Channel một câu rồi mới dừng | `services/pack-video/order-match.ts:50-69` |
| Kiểm gói | Hết đệm 60 giây thì chạy ít nhất 5 câu SONG SONG, có câu đếm đơn. Năm câu song song trên bể 5 kết nối = chiếm cả bể trong một nhịp | `services/plan-enforcement.ts:319-369` |
| Web của tài khoản Packing | Vẫn gọi phần của Hubsell: `/auth/me` mỗi lần chuyển trang, gói 5 phút một lần, chuông thông báo 60 giây một lần **kèm một luồng mở thường trực**, danh sách gian 5 phút một lần, tin hỗ trợ chưa đọc | `components/shell/app-shell.tsx:608,723,1055,1085` |
| App của tài khoản Packing | Còn gọi `/me` và gói mỗi lần mở lại app. Thông báo đã tắt | `hubsell-mobile/src/auth/AuthContext.tsx`, `plan/PlanContext.tsx` |
| Bảng riêng | `pack_videos` (chia mảnh theo tháng), `pack_hour_grants`, `pack_usage_daily`. Không có khóa ngoại nào. Không ghi vào Order hay Channel | `prisma/schema.prisma:5597` |
| Lượt dọn | Sáu pha chạy nối nhau qua mọi chủ shop. Đổi phiên bản luật giữ thì xóa hạn của MỌI video đang lưu trong MỘT giao dịch. Pha quét video dở và pha thống kê dung lượng chưa có chỉ mục khớp | `services/pack-video/retention.ts:415,561`, `storage-health.ts:118` |
| Xóa tài khoản | Chạy ngầm ngay trong tiến trình web đang phục vụ request, lặp tới khi xong | `services/account-deletion.ts:136` |
| Không có | Trần đăng ký theo ngày hay theo máy; trần số phiên quay cùng lúc; trần dung lượng theo tài khoản; giờ quay không được giữ chỗ lúc mở video | tìm trong mã: không thấy |
| Thanh toán | Dùng chung bảng lệnh thanh toán, webhook payOS, sổ nền tảng, hóa đơn với mua gói Hubsell | `services/gateway-checkout.ts:230` |
| Nhận diện | "Tài khoản Packing" = chủ shop ở gói có mã `PACKING`. Không có khái niệm "tài khoản có những sản phẩm nào" | `services/pack-video/subject.ts:65` |

Điều đã làm đúng, giữ nguyên: video đi thẳng R2; vé phiên quay; bảng của Packing không khóa ngoại và chia mảnh sẵn (tháo ra được); mọi đường của
`routes/pack-videos.ts` đã bọc bắt lỗi (`handle`).

## 3. Sản phẩm con làm sập Hubsell bằng đường nào

Xếp theo mức nặng em đánh giá. "Chắn hiện có" là thứ đang có trong mã hôm nay.

| # | Đường lây | Vì sao là thật | Chắn hiện có |
|---|---|---|---|
| R1 | **Bể 5 kết nối của web** | Packing quay một video tốn 8–9 lượt database trên đúng bể mà Hubsell đang thiếu | Không |
| R2 | **Tiến trình web thoát** | Một lỗi bất đồng bộ không bắt ở bất kỳ middleware nào là cả web thoát (đã xảy ra 25/11) | Riêng `requireAuth` đã bọc |
| R3 | **Bộ nhớ và vòng xử lý của web** | Một tiến trình 512 MB phục vụ mọi sản phẩm; mỗi tab Packing đang mở giữ một luồng thông báo thường trực | Rào RSS ở hai đường của tài chính |
| R4 | **Đĩa và CPU của database** | Câu quét của lượt dọn, câu thống kê toàn bảng, giao dịch khổng lồ khi đổi luật giữ. Database 13,4 GB trên RAM 2 GB (26/12) | Không; không có giới hạn thời gian câu lệnh |
| R5 | **Worker** | Lượt dọn của Packing chạy chung tiến trình với đồng bộ đơn; nó chạy lâu thì việc của Hubsell chờ | Tắt được bằng `PACK_VIDEO_JANITOR_OFF=1` (phải khởi động lại) |
| R6 | **Deploy** | Sửa Packing là khởi động lại web của Hubsell; sau deploy từng nghẽn nhiều giờ (23/12) | Không |
| R7 | **Đổi công tắc** | Muốn bóp hay tắt Packing lúc nguy cấp phải khởi động lại web, đúng lúc web đang yếu nhất | Không |
| R8 | **Hạn mức bên ngoài dùng chung** | Thư: Zoho đã chặn gửi hai lần; một đợt đăng ký Packing gửi thư chào dồn dập có thể làm thư đặt lại mật khẩu của Hubsell không đi được. OTA: gói miễn phí có trần người dùng tháng, khách Packing dùng app Hubsell cũng tính vào đó. R2: một thùng, một bộ khóa | Thư nhắc đã có trần 25 / ngày; thư chào thì không |
| R9 | **Lạm dụng** | Tạo tài khoản không cần nối gian, được tặng 2 giờ; không có trần đăng ký, không trần phiên quay, không trần dung lượng | Hạn tốc 5 lượt / giây theo người dùng (đang chạy bóng) |
| R10 | **App chung** | Một bản OTA lỗi của màn Packing tới tay mọi khách Hubsell | Màn Packing là tuyến riêng |
| R11 | **Mô hình tài khoản** | Sản phẩm = mã gói. Thêm sản phẩm thứ ba, hoặc một tài khoản dùng hai sản phẩm với hai cách tính tiền, là phải vá vào chỗ kiểm gói của Hubsell | Không |
| R12 | **Số liệu trộn** | Bảng điểm và số HQ không tách sản phẩm: Packing đông lên làm số của Hubsell đẹp hoặc xấu giả, không ai biết sản phẩm nào gây tải | Không |

## 4. Tám luật cho mọi sản phẩm nối vào Hubsell

Đây là bất biến, thêm vào tám nguyên tắc của `KIEN-TRUC-QUY-MO-TRIEU-DON.md` mục 5.

1. **Lõi trước.** Thứ tự ưu tiên cố định: tin đơn từ sàn → khách Hubsell → việc nền của Hubsell → khách sản phẩm con → việc nền sản phẩm con.
   Khi thiếu, bóp từ dưới lên.
2. **Khai ngân sách trước dòng mã đầu tiên.** Mỗi sản phẩm có một mục trong `config/products.ts`: tiền tố đường dẫn, cỡ làn kết nối, trần request
   cùng lúc, hạn tốc theo tài khoản, khe việc nền, trần đăng ký một ngày, tên công tắc. Không có mục thì không có đường dẫn.
3. **Sản phẩm con không dùng bể chính.** Mọi câu lệnh của nó chạy trên làn của nó. Thứ nó cần ở lõi (đăng nhập, quyền dùng, số dư) lấy qua một
   lối hẹp có đệm.
4. **Bị bóp không mất dữ liệu.** Sản phẩm con phải chịu được câu trả lời "bận, thử lại sau": máy khách giữ việc lại, lùi có ngẫu nhiên, gửi lại
   không ghi trùng. Chỉ khi đó mới được xếp nó dưới Hubsell.
5. **Việc dài không nằm trong request và không nằm trong một giao dịch.** Theo lô, có điểm dừng, có trần thời gian mỗi lượt, có công tắc; chạy
   giờ vắng nếu chạm bảng lớn.
6. **Lõi nhỏ, không phụ thuộc ngược.** Lõi (tài khoản, quyền dùng, thanh toán, thông báo) không nhập mã của sản phẩm. Sản phẩm không nhập ruột của
   sản phẩm khác; chạm nhau qua một hàm có tên hoặc một việc nền.
7. **Dữ liệu của sản phẩm tháo ra được.** Bảng riêng, tên có tiền tố, không khóa ngoại cứng sang bảng lõi, chia mảnh theo ngày nếu lớn nhanh,
   không nối bảng với bảng nóng của Hubsell trên đường nóng.
8. **Đo theo sản phẩm rồi mới mở rộng.** Mọi số trên bảng điểm có chiều sản phẩm. Mở bán theo nấc, mỗi nấc nghiệm thu bằng bảng điểm. Tiền (máy
   riêng, gói cao hơn) chỉ nêu khi mốc ở mục 8 chạm bằng số đo.

## 5. Mô hình: lõi chung và các sản phẩm

```
                 máy khách (web, app)
   Hubsell ──────────────┐      ┌────────────── Hubsell Packing, sản phẩm sau
                         ▼      ▼
              [ cửa vào: nhãn sản phẩm · cổng · hạn tốc ]
                         │      │
        làn chính (5) ◄──┘      └──► làn của sản phẩm (2)
        làn webhook (3)                │
                 │                     │
          LÕI: tài khoản · quyền dùng · thanh toán · thông báo   (lối hẹp, có đệm)
                 │                     │
        bảng của Hubsell        bảng của sản phẩm (pack_*)
                 └──────── một database ────────┘
        worker: khe của Hubsell │ khe của sản phẩm (có trần thời gian)
```

**Lõi** gồm đúng bốn thứ: tài khoản và đăng nhập; quyền dùng sản phẩm; thanh toán và sổ nền tảng; thông báo và thư. Lõi phải rẻ: mọi câu hỏi "người
này là ai, được dùng gì" trả lời từ đệm trong đa số lượt.

**Quyền dùng (entitlement)** thay cho "sản phẩm = mã gói". Một hàm duy nhất `productsOf(chủ shop)` trả về tập sản phẩm tài khoản đang được dùng và
trạng thái từng cái. Mọi chỗ đang hỏi `packingOnly` hoặc so mã gói `PACKING` đổi sang hỏi hàm này.

- Bước đầu KHÔNG thêm bảng: hàm suy ra từ dữ liệu đang có (gói `PACKING` → chỉ Packing; gói Hubsell còn hạn → Hubsell và Packing).
- Thêm bảng `account_products` khi có một trong hai: sản phẩm thứ ba, hoặc một tài khoản cần hai sản phẩm với hai cách tính tiền mà gói không
  diễn đạt được. Hàm giữ nguyên chữ ký, chỉ đổi nguồn đọc.
- Luật phải có ngay cho lát 2 của Packing: **Hubsell hết hạn thì tài khoản trở về chỉ Packing; video và giờ quay đã mua vẫn dùng được.** Sản phẩm
  này hết hạn không được khóa sản phẩm kia.

## 6. Sáu tầng chặn

Từ ngoài vào trong. Tầng 1–4 làm trước khi mở bán, không tốn tiền. Tầng 5–6 chuẩn bị sẵn đường, chỉ đi khi có số.

### Tầng 1 — Máy khách: gọi ít, lùi đúng, địa chỉ riêng

- Tài khoản chỉ dùng một sản phẩm thì máy khách không gọi API của sản phẩm khác. Với Packing: bỏ chuông thông báo và luồng mở thường trực, bỏ
  danh sách gian, bỏ vòng hỏi gói; `/auth/me` chỉ gọi lúc mở và lúc quay lại tab.
- Gặp 503 hoặc 429: đọc `Retry-After`, lùi có ngẫu nhiên, không bắn lại ngay. Việc đang dở (video đã quay) giữ ở máy tới khi gửi được.
- **Địa chỉ API riêng cho từng sản phẩm ngay từ đầu.** Máy khách của Packing gọi một tên miền riêng (ví dụ `packing-api.hubsell.vn`); hôm nay tên đó
  trỏ về đúng máy web hiện tại. Ngày tách máy chỉ đổi nơi tên miền trỏ tới: không phát hành lại app, không OTA. Đây là thứ rẻ nhất hôm nay và đắt
  nhất nếu để sau, vì app đã nằm trong máy khách.

### Tầng 2 — Cửa vào: nhãn, cổng, hạn tốc

- Mọi request mang nhãn sản phẩm, suy từ tiền tố đường dẫn khai trong `config/products.ts`.
- **Cổng sản phẩm**: trần số request của một sản phẩm chạy cùng lúc trong tiến trình. Vượt trần thì chờ ngắn rồi trả 503 kèm `Retry-After`. Dùng
  lại máy của cổng theo shop (`lib/request-gate.ts`), thêm một khóa theo sản phẩm; chế độ `shadow` / `on` như cũ.
- **Hạn tốc theo TÀI KHOẢN** (chủ shop), không chỉ theo người dùng: mười nhân viên của một shop không được thành mười lần hạn mức.
- **Van tổng**: một công tắc đưa cả sản phẩm về "bận" hoặc "chỉ đọc" (xem và tải video cũ được, không mở video mới).

### Tầng 3 — Làn kết nối riêng và giới hạn câu lệnh

- Mỗi sản phẩm một `PrismaClient` riêng, bể nhỏ, chờ ngắn (3 giây thay vì 30) để hết chỗ thì báo bận ngay chứ không dồn hàng. Mã đã có sẵn khuôn
  này cho webhook (`prismaIngest`, trần 10 mỗi làn).
- Mọi câu lệnh trong `services/<sản phẩm>/` dùng làn đó. Có test rào: tệp trong thư mục sản phẩm mà nhập bể chính là đỏ.
- Giới hạn thời gian một câu lệnh đặt trên làn sản phẩm (đề nghị 5 giây). Phải thử: tham số này có đi qua được bộ gộp của Supabase không.
- Lối hẹp sang lõi: quyền dùng và tình trạng gói của tài khoản sản phẩm con lấy từ đệm trong tiến trình; hết đệm thì MỘT câu, không phải năm câu
  song song. Tài khoản không có gian thì không hỏi bảng đơn.
- Vì có một client riêng, đo được **số giây database mỗi sản phẩm tiêu mỗi giờ**. Đây là thước ngân sách thật, vì thứ khan hiếm là đĩa và thời
  gian của database chứ không phải số request.

### Tầng 4 — Việc nền và giao dịch

- Việc nền của sản phẩm có khe riêng: mỗi lượt có trần thời gian, chạy theo lô nhỏ có nghỉ, lưu điểm dừng, lượt sau chạy tiếp.
- Cấm một giao dịch chạm số dòng không có trần. Đổi luật giữ video phải xóa hạn theo lô.
- Câu nào của việc nền cũng phải đi bằng chỉ mục hoặc theo mảnh; có `EXPLAIN` trước khi lên production.
- Việc dài do request khởi động (xóa dữ liệu tài khoản, gắn video cũ vào đơn) ghi một yêu cầu rồi worker nhặt, theo mẫu `requestProductSyncNow`.
- Thư của sản phẩm con có trần riêng theo ngày và nhường thư của lõi (đặt lại mật khẩu, hóa đơn).

### Tầng 5 — Tiến trình riêng (đường đã dọn sẵn, đi khi chạm mốc)

- Thêm biến `APP_SURFACE`: tiến trình chỉ gắn các đường dẫn của một sản phẩm cộng lõi. Cùng mã, cùng database, cùng bản dựng.
- Trên Render là một dịch vụ web thứ hai. Tên miền riêng của tầng 1 trỏ sang nó. Bể chính của Hubsell không còn thấy sản phẩm con.
- Lợi thêm: sản phẩm con sập hay hết bộ nhớ thì Hubsell không biết; deploy sản phẩm con không khởi động lại Hubsell nếu tách cả nhánh deploy.
- Tốn một máy Render Starter (theo bảng mốc trong `HQ-SUC-KHOE.md` là 7 USD một tháng). Chỉ làm khi mốc ở mục 8 chạm.

### Tầng 6 — Database riêng (chỉ nêu để không tự khóa đường)

- Nhờ luật 7, bảng của sản phẩm chuyển sang database khác được mà không sửa nghiệp vụ. Khớp video với đơn khi đó chạy bằng việc nền qua mã vận đơn,
  đúng như hôm nay.
- Không làm, không trình, cho tới khi database là nút thắt đo được và nguyên nhân là sản phẩm con.

## 7. Ngân sách kết nối

| Bể | Hôm nay | Sau tầng 3 | Thêm làn nhẹ (lát 3 của chặn lây theo shop, nếu làm) |
|---|---|---|---|
| Web, bể chính | 5 | 5 | 5 |
| Web, làn webhook | 3 | 3 | 3 |
| Web, làn Packing | — | 2 | 2 |
| Web, làn nhẹ | — | — | 2 |
| Web, hàng đợi | 1 | 1 | 1 |
| Worker | 8 | 8 | 8 |
| **Tổng** | **17** | **19** | **21** |
| Cần lúc deploy (gấp đôi) | 34 | 38 | 42 |

Trần bộ gộp đang 40: tầng 3 vừa. Thêm làn nhẹ, hoặc sản phẩm thứ ba, thì phải nâng ô "Connection pool size" lên 50 trước (cài đặt, không tốn tiền;
Postgres cho 90). Mỗi sản phẩm mới tốn 2 kết nối, tức 4 lúc deploy: với Postgres 90 kết nối và các kết nối khác đang mở (~10), nền hiện tại chứa
được khoảng ba làn sản phẩm nữa trước khi phải nghĩ tới cách gộp kết nối khác. Con số này là phép tính, chưa đo bộ nhớ database khi thêm kết nối.

Vì sao làn 2 kết nối là đủ để bắt đầu (đã đo ở S0, mục 16): một video tốn 7 lượt đi về, cả bể 5 kết nối chạy được khoảng 1.030 lượt mỗi giây ở
độ trễ giả lập 4 ms một lượt, tức mỗi kết nối khoảng 200 lượt, hai kết nối khoảng 58 video mỗi giây. Làn nhỏ không phải để Packing chạy chậm, mà để
khi nó quá tải thì nó chạm trần của chính nó.

## 8. Mốc chuyển tầng

Tiền chỉ nêu khi số đo chạm mốc; chạm mốc là lúc rà, chưa phải lệnh mua (luật anh chốt 31/10).

| Dấu hiệu, ba ngày thường liên tiếp | Việc |
|---|---|
| Cổng sản phẩm từ chối trên 0,1 % request của sản phẩm trong giờ máy khỏe | Rà câu lệnh của sản phẩm trước; rồi mới tăng làn 2 → 3 |
| Sản phẩm con chiếm trên 30 % số request của web, hoặc trên 30 % số giây database của web | Trình tách tiến trình (tầng 5) |
| Máy web từ 70 % bộ nhớ thường xuyên và phần tăng đi cùng lưu lượng sản phẩm con | Trình tách tiến trình (tầng 5) |
| Lượt dọn của sản phẩm chạm trần thời gian ba lượt liền | Rà câu lệnh; rồi mới tách worker |
| Số kết nối cần lúc deploy vượt 80 % trần bộ gộp | Nâng trần bộ gộp (không tốn tiền); vượt 60 % trần Postgres thì trình phương án gộp kết nối |
| Database chạm trần đĩa và câu đứng đầu thuộc sản phẩm con | Sửa câu; không tách database |

Các ngưỡng 0,1 %, 30 %, 70 %, 80 % là mặc định em tự chọn, chưa có nguồn ngoài. Chốt lại sau khi có hai tuần bảng điểm theo sản phẩm.

## 9. Mở bán theo nấc

- **Trần đăng ký mỗi ngày** cho từng sản phẩm, đổi được lúc đang chạy. Vượt trần thì trang đăng ký nhận email và hẹn, không tạo tài khoản.
- Nấc đề nghị cho Packing: 20 tài khoản → 100 → 500 → bỏ trần. Lên nấc khi ba ngày liền bảng điểm của Hubsell không xấu đi và sản phẩm con trong
  ngân sách. Các con số nấc là em tự chọn.
- Trước nấc đầu: thử tải ở máy (S0) phải cho thấy Hubsell không đổi khi Packing bị dội gấp 10 lần ngân sách.
- Chống lạm dụng trước nấc đầu: hạn tốc đăng ký theo địa chỉ mạng; giờ tặng chỉ cấp sau khi xác nhận email (phải kiểm luồng đăng ký hiện có xác
  nhận email chưa); trần phiên quay cùng lúc và trần dung lượng cho tài khoản chưa từng trả tiền.

## 10. Sổ tay "thêm một sản phẩm"

Sản phẩm thứ ba trở đi đi đúng danh sách này, không thiết kế lại:

1. Một mục trong `config/products.ts` (luật 2), kèm tên công tắc và chủ sản phẩm.
2. Thư mục riêng `services/<sản phẩm>/`, `routes/<sản phẩm>.ts`; bảng có tiền tố; không khóa ngoại sang bảng lõi.
3. Làn kết nối riêng; test rào không nhập bể chính.
4. Mọi đường dẫn bọc bắt lỗi bất đồng bộ; có trong cổng sản phẩm; có hạn tốc theo tài khoản.
5. Việc nền khai khe, trần thời gian, điểm dừng; `EXPLAIN` từng câu.
6. Máy khách: tên miền API riêng; không gọi API sản phẩm khác; xử lý 503 / 429; màn của sản phẩm nằm sau một rào lỗi riêng trong app.
7. Bảng điểm có dòng của sản phẩm; HQ đếm tách.
8. Quyền dùng khai trong `productsOf`; nêu rõ hết hạn thì còn gì.
9. Thử tải ở máy: dội gấp 10 lần ngân sách, Hubsell không đổi.
10. Mở bán theo nấc.

## 11. Các lát (S0 → S8), làm TRƯỚC lát 2 của Packing

Luật chung như tệp chặn lây theo shop: mỗi lát một công tắc, mặc định tắt hoặc chạy bóng, đường lui là tắt công tắc; đẩy mã ngoài giờ bán; em không
tự đặt biến trên Render.

**S0 — Thử tải ở máy, lấy số nền.** Viết một bộ dội giả lập máy quay của Packing (mở, khớp tem, xong, hỏi số dư) chạy song song với một bộ gọi các
đường chính của Hubsell trên database ở máy. Đo: số lượt database thật của một video; độ trễ của Hubsell khi Packing dội 1, 10, 50 video mỗi giây.
Đây là bài kiểm sẽ ĐỎ hôm nay và phải XANH sau S2. Không đổi mã sản phẩm.

**S1 — Nhãn sản phẩm và bảng điểm theo sản phẩm.** `config/products.ts` (mục của Hubsell và Packing). Bảng điểm thêm chiều sản phẩm: request, request
từ 5 giây, lỗi hết kết nối, bị cổng từ chối, số giây database. Thẻ HQ Sức khỏe thêm dòng theo sản phẩm. Đổi database: thêm cột hoặc một bảng nhỏ,
bật RLS, trình SQL trước.

**S2 — Làn và cổng của Packing.** `prismaProduct("packing")` (biến `PACKING_DB_POOL`, đề nghị 2, chờ 3 giây); mọi câu trong `services/pack-video/`
chuyển sang làn; cổng sản phẩm chạy bóng trước; hạn tốc thêm khóa theo chủ shop. Test: chiếm hết làn Packing thì `/auth/me` và danh sách đơn của
Hubsell vẫn dưới 1 giây; chiếm hết bể chính thì Packing vẫn quay được.

**S3 — Lối hẹp sang lõi.** Tài khoản không có gian: bỏ câu hỏi bảng đơn và bảng gian khi khớp tem; kiểm gói của tài khoản Packing còn một câu, có
đệm. Máy khách Packing bỏ chuông, luồng thông báo, danh sách gian, vòng hỏi gói. Mục tiêu đo được: một tài khoản Packing mở tab cả ngày mà không
quay thì không sinh request nào ngoài lúc mở.

**S4 — Lưới chống sập tiến trình.** Bọc bắt lỗi cho mọi middleware `async` trên đường của sản phẩm (rà `packVideoGateway`, `requirePackVideo`); bộ
bắt cấp tiến trình ghi log và đếm lên bảng điểm; giới hạn thời gian câu lệnh trên làn sản phẩm. Phải kiểm trước: còn bao nhiêu middleware `async`
chưa bọc ở cả hệ thống; tham số giới hạn thời gian có qua được bộ gộp Supabase không.

**S5 — Công tắc đổi được lúc đang chạy.** Một bảng nhỏ `platform_switches` (khóa, giá trị, lúc đổi, ai đổi); tiến trình đọc có đệm 30 giây, mất
database thì giữ giá trị đọc được gần nhất, chưa từng đọc được thì theo biến môi trường. Chuyển vào đây: van tổng, chế độ cổng, hạn tốc, trần đăng
ký của từng sản phẩm. Cỡ bể kết nối vẫn là biến môi trường vì chỉ đọc lúc khởi động. Ban đầu đổi bằng SQL; nút trên HQ để sau.

**S6 — Quyền dùng.** Hàm `productsOf`, thay mọi chỗ so mã gói `PACKING` và `packingOnly`; luật "Hubsell hết hạn thì về chỉ Packing". Không thêm
bảng. Đây là nền của lát 2.

**S7 — Việc nền của Packing theo luật 5.** Xóa hạn khi đổi luật giữ chạy theo lô; chỉ mục cho pha quét video dở và pha thống kê; trần thời gian mỗi
lượt dọn; xóa dữ liệu tài khoản chuyển sang worker; trần thư chào mỗi ngày. Kèm một luật vòng đời trên R2 để tự hủy lượt tải nhiều phần bỏ dở
(bản tải lên 2 không để lại dòng nào trong database nên lượt dọn không thấy).

**S8 — Tên miền API riêng và công tắc tách tiến trình.** Máy khách Packing (web, app) gọi qua tên miền riêng, hôm nay trỏ về máy web hiện tại.
`APP_SURFACE` viết sẵn và có test, CHƯA tạo dịch vụ thứ hai. Phải làm trước lần OTA đầu tiên của Packing, vì sau đó địa chỉ nằm trong máy khách.

Sau đó mới tới lát 2 của Packing, với ba điều kiện rút từ thiết kế này: "Mở Hubsell" chỉ đổi quyền dùng trong một giao dịch nhỏ; gắn video cũ vào
đơn là việc nền theo lô, có tiến độ, mỗi lúc một tài khoản; nối gian xong mới xếp việc, không chạy trong request nối gian.

**Thứ tự và cái nào chặn mở bán:** S0 → S1 → S2 → S3 → S4 → S5 → S6 → S7 → S8. Chặn mở bán: S0–S6 và S8. S7 chặn nấc 100 tài khoản, chưa chặn nấc 20.

**Ước công (ước của em, chưa có căn cứ đo):** S0 nửa ngày · S1 nửa ngày · S2 một ngày · S3 nửa ngày · S4 nửa ngày · S5 một ngày · S6 một ngày ·
S7 một ngày · S8 nửa ngày.

## 12. Số tự chọn và cách chốt

| Số | Đề nghị | Căn cứ |
|---|---|---|
| Làn Packing | 2 kết nối, chờ 3 giây | mục 7; chốt bằng S0 |
| Trần request Packing cùng lúc | 8 | bốn lần cỡ làn; chốt sau khi chạy bóng |
| Hạn tốc theo chủ shop | 20 lượt / giây, dồn 200 | bốn lần mức theo người dùng hiện có (5 / 50); một bàn đóng nhanh là một video mỗi 5–10 giây |
| Giới hạn một câu lệnh trên làn sản phẩm | 5 giây | đường nóng của Packing toàn câu theo chỉ mục; chốt bằng S0 |
| Đệm công tắc | 30 giây | đổi công tắc có hiệu lực trong nửa phút, đủ nhanh cho lúc nguy cấp |
| Nấc mở bán | 20 → 100 → 500 → bỏ trần | chưa có căn cứ; chỉnh theo bảng điểm |

## 13. Giới hạn, nói trước

- **Không chữa được lúc đĩa database chạm trần.** Làn riêng cho mỗi bên một kết nối, không cho database nhanh hơn. Sản phẩm con có câu nặng thì
  vẫn tranh đĩa; tầng 4 và giới hạn câu lệnh chỉ giữ cho nó không nặng quá lâu.
- **Cùng một tiến trình thì vẫn chung bộ nhớ và CPU** cho tới tầng 5. Cổng sản phẩm bớt rủi ro này, không xóa được.
- **Hạn tốc và cổng nằm trong bộ nhớ từng tiến trình.** Chạy hai máy web thì trần thực tế gấp đôi. Chấp nhận, cùng lý do với cổng theo shop: đây
  là van an toàn, không phải khóa nghiệp vụ.
- **Khách của sản phẩm con sẽ có lúc thấy "bận, thử lại"** khi sản phẩm vượt ngân sách. Đây là chủ ý.
- **Thiết kế này không thay việc đưa Hubsell về đích bảng điểm.** Mở Packing khi Hubsell còn 800–1.200 lỗi hết kết nối mỗi ngày thì dù có làn
  riêng, database chung vẫn là nơi hai bên gặp nhau.

## 14. Cố ý không làm

- Tách mã nguồn, tách database, hay dựng máy chủ riêng cho Packing ngay bây giờ.
- Tăng bể chính, nâng máy database, nâng máy Render.
- Đưa giới hạn tốc độ ra một kho ngoài (Redis). Chưa cần và thêm một thứ có thể hỏng.
- Bảng quyền dùng `account_products` khi mới có hai sản phẩm.
- Sửa các màn chậm của Hubsell (việc của bảng điểm).

## 15. Anh cần chốt

1. Thứ tự S0 → S8 rồi mới tới lát 2 của Packing.
2. Thêm 2 kết nối cho làn Packing (17 → 19; lúc deploy 38 trên trần bộ gộp 40).
3. Thêm một bảng nhỏ `platform_switches` và chiều sản phẩm cho bảng điểm (em trình SQL trước khi chạy).
4. Tên miền API riêng cho Packing, và tên cụ thể (em đề nghị `packing-api.hubsell.vn`); anh là người thêm bản ghi DNS và tên miền trên Render.
5. Luật "Hubsell hết hạn thì tài khoản về chỉ Packing, video và giờ quay vẫn dùng được".
6. Mở bán theo nấc 20 → 100 → 500, có trần đăng ký mỗi ngày.
7. Có chờ Hubsell đạt đích bảng điểm rồi mới mở Packing cho khách ngoài không. Em đề nghị: nấc 20 mở được sau S0–S6 và S8; nấc 100 trở lên chờ
   ba ngày thường của Hubsell dưới 20 lỗi hết kết nối.

## 16. Đã làm: S0 — thử tải ở máy (27/12/2026 ~15:00–15:15; chưa đổi dòng mã sản phẩm nào)

**Công cụ** (repo Hubsell, `backend/scripts/`): `product-load-test.ts` + `product-load-proxy.mjs`. Script tự dựng một máy chủ web riêng (cổng 4020, vai
`web`, không worker) trỏ database ở máy qua một cầu TCP. Cầu làm trễ mỗi chiều 2 ms và đếm số lượt đi về của giao thức Postgres. Script tạo 20 tài
khoản Packing giả qua đúng đường đăng ký, dội "khớp tem + mở video" theo nhịp cố định, đồng thời một khách Hubsell (chủ gian nhiều đơn nhất ở máy,
9.272 đơn) bấm đều 4 request mỗi giây vào `/auth/me`, `/subscription/me`, danh sách gian, danh sách đơn. Xong thì xóa tài khoản giả và tắt mọi thứ.
Script tự dừng nếu `DATABASE_URL` không trỏ máy này.

Chạy lại (từ `backend/`): `npx tsx scripts/product-load-test.ts`. Sau S2 thêm `--env=PACKING_DB_POOL=2 --label=sau-S2`. Mã thoát 1 = đỏ.

**Mức chắc của các số dưới:** đo ở máy, database ở máy gần như trống tải và trả lời tức thì; độ trễ 4 ms một lượt đi về là em GIẢ ĐỊNH cho đường
Render → Supabase, chưa đo trên hệ thống thật (một request tốn đúng 1 lượt database mất 6,8 ms qua cầu). Vì vậy **hình dạng** của kết quả là thứ dùng
được; con số tuyệt đối trên production sẽ thấp hơn, vì ở đó bể 5 kết nối đã có sẵn tải của Hubsell.

**Số lượt đi về database của từng việc** (trung bình 10 lượt sau lượt đầu):

| Việc | Lượt đầu (đệm nguội) | Các lượt sau |
|---|---|---|
| Packing: khớp tem, có vé phiên | 6 | 3 |
| Packing: khớp tem + mở video, có vé phiên | 20 | 7 |
| Packing: khớp tem + mở video, không vé phiên | 9 | 9 |
| Packing: hỏi số giờ còn (`/hours`) | 9 | 8,2 |
| Packing: xin vé phiên | 1 | 1 |
| Packing: `/auth/me` | 5 | 3,2 |
| Packing: `/subscription/me` | 13 | 9,6 |
| Packing: danh sách video | 5 | 3 |
| Hubsell: `/auth/me` | 4 | 4,2 |
| Hubsell: `/subscription/me` | 8 | 8 |
| Hubsell: danh sách gian | 3 | 2 |
| Hubsell: danh sách đơn (20 dòng) | 19 | 13,4 |

Bước "xong video" không dội vì nó hỏi R2 thật; theo mã là thêm 1 lượt đọc + 1 lượt ghi, tức một video trọn vẹn khoảng 9 lượt.

**Hubsell khi Packing bị dội** (mỗi mức 20 giây; Hubsell gộp bốn màn, 64 mẫu mỗi mức):

| Packing, video / giây | Database, lượt / giây | Hubsell giữa | Hubsell p95 | Hubsell tệ nhất | `/health` p95 | Packing mở video p95 | Packing lỗi |
|---|---|---|---|---|---|---|---|
| 0 | 19 | 38 ms | 138 ms | 140 ms | 4 ms | — | — |
| 1 | 34 | 36 ms | 136 ms | 163 ms | 4 ms | 140 ms | 0 / 20 |
| 10 | 98 | 33 ms | 134 ms | 143 ms | 4 ms | 73 ms | 0 / 199 |
| 50 | 376 | 27 ms | 54 ms | 56 ms | 2 ms | 26 ms | 0 / 999 |
| 100 | 727 | 28 ms | 55 ms | 64 ms | 2 ms | 27 ms | 0 / 1.998 |
| 150 | 1.026 | 465 ms | 1.213 ms | 1.307 ms | 1 ms | 1.021 ms | 0 / 2.998 |
| 200 | 1.028 | 3.639 ms | 9.001 ms | 9.167 ms | 3 ms | 7.554 ms | 10 / 3.999 |
| 300 | 1.038 | 10.428 ms | 18.627 ms | 22.428 ms | 19 ms | 13.332 ms | 3.807 / 6.000 |

**Đọc kết quả:**

1. **Bể 5 kết nối có trần cứng khoảng 1.030 lượt mỗi giây** ở độ trễ này. Chạm trần là mọi thứ dùng bể đó chậm cùng nhau: Hubsell từ 55 ms lên
   1,2 giây, rồi 9 giây, rồi 18 giây. Không có đoạn chuyển tiếp êm.
2. **`/health` vẫn 1–19 ms suốt lúc Hubsell chờ 18 giây**: máy chủ không bận, request chỉ đứng chờ kết nối. Đúng hình của các cú chậm đã đo trên
   production (web CPU 10–20 % trong khi `/auth/me` chờ 5–48 giây, 11/12).
3. **Packing vượt trần thì Hubsell chịu trước Packing.** Ở 200 video mỗi giây Packing mới lỗi 10 / 3.999 trong khi khách Hubsell đã chờ 9 giây.
   Không có gì hôm nay bắt Packing phải chờ thay Hubsell.
4. **Dưới trần thì không ai thấy gì** (tới 100 video mỗi giây). Đây là lý do rủi ro này không lộ ra khi thử với vài tài khoản.
5. **Vé phiên đáng giá:** bớt 2 trong 9 lượt mỗi video. Ba lượt của bước khớp tem với tài khoản không có gian (hỏi bảng đơn, bảng gian) là phần S3
   sẽ bỏ.
6. **Hai đường đắt bất ngờ với tài khoản Packing:** `/subscription/me` 9,6 lượt và `/hours` 8,2 lượt mỗi lần gọi, trong khi web gọi `/subscription/me`
   định kỳ. Cả hai vào danh sách của S3.

**Chưa đo:** độ trễ một lượt đi về thật trên production (cần để quy đổi số tuyệt đối); bước "xong video"; chuông thông báo và luồng mở thường trực;
trường hợp nhiều request Hubsell nặng chạy cùng lúc; bộ nhớ máy web khi có vài nghìn request Packing đang chờ.

**Nghiệm thu S2 bằng đúng bài này:** bật làn riêng cho Packing rồi chạy lại. Đạt khi ở mọi mức dội, Hubsell p95 không quá ba lần lúc rảnh và không
có lỗi; Packing vượt ngân sách thì nhận "bận" nhanh thay vì chờ hàng chục giây.

## 17. Đã làm: S1 — nhãn nhóm lưu lượng + bảng điểm theo sản phẩm (27/12/2026 ~15:20–15:32; commit ở máy `e5163c18`, CHƯA đẩy)

- `backend/src/config/products.ts`: danh mục sản phẩm và năm nhóm lưu lượng — `hubsell`, `packing`, `core` (đăng nhập, gói, thông báo, nhân viên,
  hỗ trợ, trang công khai, `/health`), `webhook`, `hq`. Nhãn suy từ đường dẫn, khớp tiền tố dài nhất. `/api/orders/packing` (màn quét đóng gói của
  Hubsell) là `hubsell`, không phải sản phẩm Packing.
- Bộ đếm thứ hai trong `lib/request-scoreboard.ts`, theo (giờ, nhóm): yêu cầu, chậm từ 5 giây, lỗi 5xx, bị báo bận (503 + 429), lỗi hết kết nối,
  tổng thời gian chạy. Bộ đếm tổng và đích nghiệm thu cũ giữ nguyên.
- Bảng mới `request_group_hourly_stats` (migration `20261227153000_request_group_hourly_stats`, bật RLS, bảng rỗng, không đụng bảng nào đang có).
  Web ghi mỗi phút, nối sau lượt ghi của bảng tổng nên vẫn chỉ giữ một kết nối. **Render tự chạy migration khi deploy.**
- `GET /api/admin/health/scoreboard` trả thêm `byGroup`; thẻ "Bảng điểm tốc độ" ở HQ Sức khỏe có thêm bảng "Theo sản phẩm" (Hôm nay / 7 ngày):
  phần yêu cầu, phần thời gian chạy, chậm, bị báo bận, lỗi máy chủ, lỗi hết kết nối.
- Đã kiểm: 87 / 87 test ở bốn tệp liên quan; gọi thật trên máy chủ ở máy, sau một phút bảng có đúng năm nhóm; thẻ soi ở 1366 / 390 / 320 + nền tối,
  không ô nào bị cắt (màn hẹp bảng cuộn trong khung, cột Nhóm ghim).
- **Khác bản thiết kế:** chưa có "số giây database theo sản phẩm". Cột hiện có là thời gian CHẠY của request (gồm cả chờ). Đo thời gian database
  riêng cần bọc mọi câu lệnh, để sau; với Packing, làn riêng ở S2 đã cho một trần cứng thay cho thước này.
- **Chưa:** request của tài khoản Packing vào đường lõi (`/auth/me`…) vẫn đếm là `core`, không tách theo sản phẩm của tài khoản.

## 18. Đã làm: S2 — làn kết nối + cổng của Packing (27/12/2026 ~15:32–15:50; CHƯA đẩy, hai công tắc mặc định TẮT)

**Mã:**

- Ngân sách của Packing khai trong `config/products.ts` (`budget`): làn `PACKING_DB_POOL` chờ 3 giây; cổng `PACKING_GATE_MODE` với 4 lượt cùng lúc
  mỗi chủ shop, 8 lượt cả sản phẩm, chờ tối đa 2 giây, hàng chờ 20; hạn tốc theo chủ shop 20 lượt / giây, dồn 200.
- `lib/prisma.ts`: `prismaPacking`, một `PrismaClient` riêng khi đặt `PACKING_DB_POOL` (1–10); không đặt thì chính là bể chính như trước.
  12 tệp trong `services/pack-video/` và `routes/pack-videos.ts` nhập `prismaPacking`. Hai tệp cố ý ở lại bể chính vì phần lõi gọi vào:
  `subject.ts` (`userFeatures` chạy trong `/api/auth/*`) và `hours-payment.ts` (giao dịch thanh toán). Có test rào
  (`services/pack-video/__tests__/lane-fence.test.ts`): tệp mới của Packing mà nhập bể chính là đỏ.
- `middleware/product-gate.ts`: cổng sản phẩm, dùng lại máy của cổng theo shop, mỗi sản phẩm một cổng riêng. Đứng sau bước xác thực của Packing,
  trước router. Từ chối = 503 `SERVER_BUSY` kèm `Retry-After` 2–5 giây ngẫu nhiên. Chế độ: trống / `shadow` / `on`.
- `routes/pack-videos.ts`: thêm sổ hạn tốc theo CHỦ SHOP cạnh sổ theo người dùng (cùng công tắc `PACK_RATE_LIMIT`, mặc định chạy bóng); làn Packing
  hết chỗ (`P2024` / `P2028`) trả 503 kèm `Retry-After` thay vì 500.
- **Vá chỗ rò tìm ra khi đo:** bước khớp đơn gọi `lookupChannelIds` của Hubsell trên bể chính, và tài khoản không có gian vẫn hỏi bảng Order.
  Nay `ownerChannelIds` đọc trên làn Packing, nhớ 60 giây; không có gian thì trả ngay, không câu nào. Đây là một phần của S3 làm sớm.

**Số lượt database của một video** (đo lại sau khi vá): khớp tem 3 → **1**; khớp tem + mở video có vé phiên 7 → **3,2**; không vé 9 → **5**.

**Bài thử tải, bật `PACKING_DB_POOL=2` + `PACKING_GATE_MODE=on`** (cùng điều kiện với mục 16):

| Packing, video / giây | Database, lượt / giây | Hubsell p95 | Hubsell tệ nhất | Packing mở video p95 | Packing bị báo bận |
|---|---|---|---|---|---|
| 0 | 19 | 137 ms | 146 ms | — | — |
| 50 | 182 | 57 ms | 78 ms | 31 ms | 0 / 999 |
| 100 | 326 | 53 ms | 75 ms | 33 ms | 0 / 1.999 |
| 150 | 430 | 55 ms | 59 ms | 1.382 ms | 0 / 2.999 |
| 200 | 429 | 60 ms | 62 ms | 1.609 ms | 1.013 / 3.999 |
| 300 | 428 | 53 ms | 56 ms | 1.486 ms | 3.168 / 6.000 |

Trước S2, ở 300 video mỗi giây Hubsell p95 là 18,6 giây. **Bài kiểm XANH.** Làn 2 kết nối chạy được khoảng 410 lượt mỗi giây, tức khoảng 130 video
mỗi giây ở độ trễ giả lập này; quá mức đó Packing nhận "bận" sau 1,4–1,6 giây, Hubsell không biết gì.

**Công tắc TẮT hết** (đúng trạng thái sẽ lên production cho tới khi anh đặt biến): 150 video / giây → Hubsell p95 58 ms; 300 → 142 ms, tệ nhất
254 ms, database 927 lượt / giây trên trần ~1.030. Tức riêng việc vá chỗ rò đã đẩy điểm gãy từ ~130 lên ~330 video mỗi giây, nhưng điểm gãy vẫn
còn: phải có làn.

**Đã kiểm:** cổng sản phẩm qua HTTP thật 12 / 12; rào làn 3 / 3; làn trên database ở máy 3 / 3 (Packing kín làn thì câu của Hubsell dưới 0,5 giây
và Packing báo hết kết nối sau ~3 giây; Hubsell kín bể chính thì Packing vẫn chạy); toàn bộ test của Packing 159 / 159; `tsc` sạch.

**Chưa:** chưa chạy trên production; trên Render phải đặt `PACKING_DB_POOL=2` rồi mới tới `PACKING_GATE_MODE=shadow` (em không tự đặt). Ngân sách kết
nối sau khi bật: 19, lúc deploy 38 trên trần bộ gộp 40 (mục 7). Lượt dọn ở worker vẫn dùng bể của worker. Máy quay (web, app) xử lý 503 thế nào em
chưa rà — việc của S3. `returnCodeLookupIds` (chỉ chạy khi quay khui mà ba bước khớp đầu trượt, tài khoản CÓ gian) vẫn ở bể chính.

## 19. Đã làm: S3 — lối hẹp sang lõi (27/12/2026 ~15:50–15:59; CHƯA đẩy, app CHƯA OTA)

**Vì sao đáng làm trước:** một tab Packing của bàn đóng hàng mở cả ngày. Bản trước, không quay gì nó vẫn gọi phần lõi của Hubsell: chuông thông báo
mỗi phút kèm một luồng mở thường trực, gói 5 phút một lần, danh sách gian 5 phút một lần, tin hỗ trợ 5 phút một lần, và `/auth/me` mỗi lần chuyển
trang. Ước từ số lượt database đo ở mục 16: khoảng 260 lượt mỗi giờ cho một tab; mười nghìn tab là khoảng 720 lượt mỗi giây trên bể chính, tức
70 % trần của bể, dù không ai quay video nào. (Con số nhân lên là phép tính, chưa đo.)

**Máy chủ** (đã nằm trong commit S2): tài khoản không có gian không còn hỏi bảng Order và bảng Channel khi khớp tem, mở video.

**Web:**

- Chuông thông báo có bản nhẹ cho tài khoản Packing: không mở luồng thường trực, hỏi 5 phút một lần (`notification-bell.tsx`, tham số `light`).
- Không hỏi gói định kỳ (`useMyPlan` tắt với tài khoản Packing; gói PACKING không có kỳ hạn hay trần đơn nên không có gì để nhắc).
- Không vẽ dải "gian mất kết nối", trang Nhân viên không tải danh sách gian.
- `/auth/me`: khung giao diện dựng lại mỗi khi sang một nhóm trang khác và mỗi lần lại hỏi `/auth/me`. Với tài khoản Packing, trong 5 phút sau một
  lượt hỏi thì dùng bản đã lưu. Tài khoản Hubsell không đổi.

**App:** tài khoản Packing không hỏi gói nữa (`PlanContext.tsx`), kể cả lần đầu và lúc mở lại app. Thông báo đã tắt từ lát 1E.

**Đo ở máy** (trình duyệt thật, tài khoản thử Packing): lúc mở 7 request, mỗi đường một lượt (`/auth/me`, thông báo, tin hỗ trợ, gói, số giờ, danh
sách video, số tóm tắt). Bốn lần chuyển trang Video ↔ Nhân viên: chỉ còn `/api/staff`; trước đó mỗi lần chuyển là một `/auth/me` và một danh sách
gian. Để rỗi 70 giây và 125 giây: **0 request**. Chuông vẫn hiện.

**Máy quay khi bị báo bận** (đã rà mã, không phải sửa): web (`pack-video-recorder/upload-transport.ts`) coi 408 / 429 / 5xx là "thử lại" và chờ ít
nhất `Retry-After`; app (`pack-video-upload.ts`) cũng vậy. Video đã quay nằm ở máy tới khi gửi được, nên 503 của cổng và của làn không làm mất video.

**Không làm, có chủ ý:** `computeOwnerPlanState` (năm câu song song, có câu đếm đơn) giữ nguyên. Với tài khoản không có gian câu đếm đơn trả ngay, và
sửa hàm này là đụng đường kiểm gói của mọi tài khoản Hubsell. `/hours` tốn 8 lượt nhưng chỉ gọi lúc mở màn, không gọi định kỳ.

**Chưa:** chuông bản nhẹ làm thông báo "mua giờ xong" tới chậm tối đa 5 phút (trang mua giờ tự hỏi trạng thái nên khách vẫn thấy ngay ở đó); chưa thử
trên điện thoại thật; request của tài khoản Packing vào đường lõi vẫn đếm là `core` trên bảng điểm.

## 20. Đã làm: S4 — lưới chống sập tiến trình (27/12/2026 ~15:58–16:05; CHƯA đẩy)

- **Lưới của Express** (`lib/express-async-net.ts`, gắn ở đầu `createApp`): vá đúng một chỗ, nơi Express gọi từng lớp xử lý. Handler hay middleware
  `async` nào ném lỗi mà không tự bắt thì lỗi đi về trình xử lý lỗi chung và khách nhận 500, thay vì thành lỗi không ai bắt làm cả web thoát.
  Hai ca được kiểm riêng: handler đã gọi `next()` rồi mới lỗi thì lớp sau không chạy lần hai; handler đã trả lời rồi mới lỗi thì không trả lời lần
  hai. **Bật mặc định**; tắt gấp bằng `ASYNC_ERROR_NET=off` (đọc lúc khởi động).
- **Lưới cấp tiến trình** (`lib/process-net.ts`, gắn ở đầu `index.ts` cho cả web lẫn worker): một lỗi bất đồng bộ lọt qua mọi thứ được ghi log
  ("[Lưới] Lỗi không ai bắt") và ĐẾM, tiến trình không thoát. **Bật mặc định**; về lại cách cũ bằng `UNHANDLED_REJECTION_EXIT=1`. Lỗi ném đồng bộ
  ngoài mọi `try` vẫn làm tiến trình thoát như cũ.
- Bảng điểm thêm cột `unhandledRejections` (migration `20261227160000`, thêm một cột có mặc định vào bảng nhỏ). Thẻ HQ hiện một dòng đỏ khi khác 0.
  Đích là 0: mỗi lượt là một lỗi lập trình phải sửa.
- **Giới hạn thời gian câu lệnh trên làn Packing**: biến `PACKING_STATEMENT_TIMEOUT_MS` (đề nghị 5000), đi qua tham số `options` của chuỗi kết nối.
  Test trên Postgres ở máy đạt: câu 3 giây trên làn bị hủy ở 0,8 giây, câu dài trên bể chính không bị đụng. **⚠️ Chưa kiểm tham số này có qua được
  bộ gộp của Supabase không; phải thử trên production trước khi dựa vào.**
- Rà middleware `async` trên đường của Packing: `requirePackVideo` đã tự bắt lỗi, `packVideoGateway` chuyển lỗi về `next`. Không phải sửa.
- Đã kiểm: lưới Express qua HTTP thật 9 / 9 (không có `unhandledRejection` nào suốt các ca), lưới tiến trình 3 / 3.
- **Chạy toàn bộ test máy chủ sau khi gắn lưới** (16:04–16:15): 4.727 qua, 13 đỏ ở 7 tệp. Năm tệp là nhóm đỏ sẵn trên database ở máy
  (`ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`, `realized-pnl-ledger-db`, `label-template-http-db`). Tệp `account-db` đỏ 4 ca vì
  em đang sửa nó giữa lượt chạy, chạy lại riêng thì đạt. Tệp `plan-overage` đỏ 1 ca mới từ hôm nay: em đọc mã thấy test dùng ngày cố định (kỳ gói
  kết thúc 20/12, cộng 7 ngày ân hạn là đúng 27/12 nên tài khoản thử chuyển sang "hết hạn"), không dính thay đổi của em; em không sửa.

## 21. Đã làm: S5 — công tắc đổi lúc đang chạy, van tổng, mở bán theo nấc (27/12/2026 ~16:05–16:15; CHƯA đẩy)

- **Bảng `platform_switches`** (migration `20261227163000`, bật RLS, bảng rỗng): giá trị ĐÈ cho các công tắc trong danh sách cho phép
  (`lib/runtime-switches.ts`). Mỗi tiến trình nạp lúc khởi động rồi 30 giây một lần (`services/runtime-switch-store.ts`); không đọc được thì giữ bản
  đè gần nhất; chưa từng đọc được thì theo biến môi trường. Mỗi lần giá trị đổi ghi một dòng log "[Công tắc]".
- **Danh sách cho phép** (khóa lạ trong bảng bị bỏ qua): `PACKING_VALVE`, `PACKING_GATE_MODE`, `PACK_RATE_LIMIT`, `PACK_VIDEO_GATE`,
  `PACKING_SIGNUP_PER_DAY`, `HUBSELL_EXPIRED_KEEPS_PACKING`. Cỡ bể kết nối cố ý không nằm trong danh sách (chỉ đọc lúc khởi động).
- **Cách đổi** (SQL Editor, có hiệu lực trong tối đa 30 giây, không khởi động lại gì):

  ```sql
  INSERT INTO "platform_switches" ("key", "value", "note", "updatedBy") VALUES ('PACKING_VALVE', 'readonly', 'lý do', 'tên người đổi')
  ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "note" = EXCLUDED."note",
    "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = CURRENT_TIMESTAMP;
  -- về lại biến môi trường:
  DELETE FROM "platform_switches" WHERE "key" = 'PACKING_VALVE';
  ```

- **Van tổng** `PACKING_VALVE`, kiểm TRƯỚC bước xác thực nên lượt bị chặn không tốn câu database nào: trống = mở · `readonly` = không nhận video
  mới (hai đường mở video), báo "tải xong", xem, tải về vẫn chạy · `busy` = mọi request của Packing nhận 503. Trả `Retry-After` 60–90 giây, mã
  `PRODUCT_PAUSED`. Máy quay giữ video ở máy và tự gửi lại.
- **Trần đăng ký mỗi ngày** `PACKING_SIGNUP_PER_DAY` (trống = không trần, 0 = đóng): kiểm trước khi tạo tài khoản, ở cả form và lối Google. Đủ số
  thì trả 429 kèm câu "đang mở theo đợt, mời quay lại ngày mai". Số trong ngày đếm theo giờ Việt Nam, nhớ 30 giây.
- **Hạn tốc đăng ký theo địa chỉ mạng**: 5 tài khoản Packing mỗi giờ từ một địa chỉ (số tự chọn).
- Đã kiểm: lớp công tắc 7 / 7, van qua HTTP 4 / 4, nạp từ database 3 / 3 (test chỉ ghi khóa ngoài danh sách vào bảng thật), trần đăng ký 4 ca.
- **Khác bản thiết kế:** vượt trần thì từ chối, chưa có ô "để lại email, hẹn ngày" trên trang đăng ký. Chưa có nút đổi công tắc trên HQ. Chưa làm
  "giờ tặng chỉ cấp sau khi xác nhận email", "trần phiên quay cùng lúc", "trần dung lượng cho tài khoản chưa trả tiền".

## 22. Đã làm: S6 — quyền dùng sản phẩm (27/12/2026 ~16:10–16:16; CHƯA đẩy)

- `services/entitlements.ts`: `productsOf(chủ shop)` trả trạng thái từng sản phẩm (`active` · `expired` · `none`) và cờ `packingOnly`, suy từ trạng
  thái gói đang có. Không thêm bảng. Nơi nhận diện tài khoản Packing cho mọi request (`services/pack-video/subject.ts`) đổi sang hỏi hàm này thay
  vì tự so mã gói.
- `/api/auth/*` trả thêm `features.products` (web và app đã có kiểu, chưa màn nào đọc). `packingOnly` giữ nguyên nghĩa.
- **Luật "Hubsell hết hạn thì tài khoản về chỉ Packing" đã viết nhưng CHƯA bật**: công tắc `HUBSELL_EXPIRED_KEEPS_PACKING=1` (đổi được lúc đang
  chạy). Mặc định giữ đúng như trước: gói hết hạn quá ân hạn thì quay video cũng khóa. Bật là đổi điều khách Hubsell hết hạn đang gặp nên em không
  tự bật; đây là điều 5 ở mục 15.
- Giữ nguyên, có chủ ý: các chỗ so mã gói vì TRẦN của gói (`assertChannelSlot`, `assertNotPackingOnly` trong `plan-enforcement.ts`), mảnh điều kiện
  `NOT_PACKING_OWNER` cho thư tự động, và câu đếm ở HQ.
- Đã kiểm: 7 ca thuần; toàn bộ test của Packing, middleware và các lát S2–S6: 223 / 223; `tsc` sạch ở máy chủ, web, app.

## 23. Đã làm: S7 — việc nền của Packing (27/12/2026 ~16:16–16:20; CHƯA đẩy)

- **Đổi bản luật giữ không còn là một giao dịch trên mọi video.** `resetOnRuleChange` gỡ hạn cũ theo lô 2.000 dòng, mỗi lô một câu lệnh đi theo
  chỉ mục, tối đa 100 lô một lượt. Bản luật mới chỉ được ghi nhận khi đã gỡ hết; chưa xong thì lượt dọn đó KHÔNG gán hạn mới và KHÔNG chạy pha xóa
  (video còn mang hạn tính theo luật cũ), lượt sau làm tiếp. Liên quan trực tiếp tới lần đẩy lát 1A: bản luật vừa đổi sang "2026-12-26".
- **Lượt dọn chạy lại sớm khi còn việc.** Mỗi pha vẫn giữ trần 500 × 20 video một lượt để lượt ngắn; pha nào chạm trần thì lượt kế chạy sau 10 phút
  thay vì 6 giờ. Trước đây trần đó cũng là trần thông lượng: 10 nghìn video mỗi 6 giờ, tức 40 nghìn một ngày, sổ sẽ tồn đọng ngay khi Packing có
  khách. Nay khoảng 1,4 triệu video một ngày cho mỗi pha.
- **Chỉ mục cho pha quét lượt tải dở** (migration `20261227170000_pack_videos_pending_idx`): chỉ mục một phần trên `createdAt` của các dòng
  `PENDING`. Trước đó pha này đọc mọi dòng của mọi mảnh tháng. Bảng còn nhỏ nên lệnh tạo chạy tức thì; đã xem kế hoạch truy vấn ở máy, câu lệnh
  dùng chỉ mục mới.
- **Trần thư chào Packing: 200 thư mỗi ngày** cho mỗi tiến trình (`services/customer-mails.ts`, số tự chọn). Quá trần thì tài khoản vẫn tạo, chỉ
  không gửi thư chào. Lý do: hộp gửi thư dùng chung với thư đặt lại mật khẩu và hóa đơn của Hubsell, nhà cung cấp đã chặn gửi hai lần.
- Đã kiểm: test lượt dọn 15 / 15 (thêm ca gỡ hạn theo lô), trần thư chào 2 / 2, `tsc` sạch.

**Không làm ở lát này, kèm lý do:**

- **Chuyển việc xóa dữ liệu tài khoản sang worker.** Worker trên production không có bốn biến `R2_*` (chỉ web có), chuyển sang là việc xóa ngừng
  chạy. Việc này hiện chạy trên làn riêng của Packing, từng video một, nên đã bị làn chặn; muốn chuyển thì anh phải thêm khóa R2 cho worker trước.
- **Thống kê kho** (`measurePackStorage`) vẫn gom mọi video của 100 ngày gần nhất mỗi lượt dọn. Với vài triệu video đây là câu nặng nhất còn lại của
  Packing. Cần đổi sang cộng dồn từ `pack_usage_daily`; chưa thiết kế.
- **Lượt tải nhiều phần bỏ dở của bản tải lên 2** không để lại dòng nào trong database nên lượt dọn không thấy. Cách dứt điểm là một luật vòng đời
  trên thùng R2 (tự hủy lượt tải nhiều phần quá 7 ngày) — cài đặt trên Cloudflare, việc của anh; bản tải lên 2 đang tắt nên chưa phát sinh.

## 24. Đã làm: S8 — địa chỉ API riêng + mặt tiền của tiến trình (27/12/2026 ~16:21–16:26; CHƯA đẩy, app CHƯA OTA)

**Khác bản thiết kế, có lý do:** bản thiết kế định cho máy khách gọi thẳng một tên miền riêng (`packing-api.hubsell.vn`) ngay từ đầu. Tên miền đó
chưa tồn tại, viết cứng vào máy khách là Packing hỏng. Em làm cách chắc hơn: **máy chủ báo cho máy khách địa chỉ của từng sản phẩm.** Hôm nay máy
chủ không báo gì nên mọi thứ gọi chung một địa chỉ như trước. Ngày tách, đổi một công tắc là máy khách ĐANG CHẠY tự gọi sang địa chỉ mới, không
phát hành lại app, và không phụ thuộc việc tạo tên miền trước.

- **Máy chủ:** công tắc `PACKING_PUBLIC_API_URL` (đổi được lúc đang chạy). Có giá trị hợp lệ thì `/api/auth/*` trả `features.apiBase.packing`.
  Hợp lệ = https + tên miền `hubsell.vn` hoặc tên miền con, không kèm đường dẫn, tham số, tài khoản (`cleanPublicApiBase`).
- **Web** (`lib/api-base.ts`, `lib/api.ts`) và **app** (`lib/api-base.ts`, `api/client.ts`, `AuthContext.tsx`): các đường `/api/pack-videos` đi qua
  địa chỉ máy chủ báo; mọi đường khác vẫn ở địa chỉ chung. Máy khách KIỂM LẠI địa chỉ trước khi gửi mã đăng nhập tới đó (cùng luật: https + tên miền
  hubsell.vn, hoặc trùng địa chỉ đang dùng); không đạt thì bỏ qua. Bản dựng cũng nhận `NEXT_PUBLIC_PACKING_API_URL` / `EXPO_PUBLIC_PACKING_API_URL`.
- **Mặt tiền của tiến trình** (`middleware/app-surface.ts`): `APP_SURFACE=packing` thì tiến trình web chỉ phục vụ đường của Packing và phần lõi,
  mọi đường khác trả 404 trước khi chạm xác thực hay database. Mặc định (trống) phục vụ mọi đường như trước. Webhook không thuộc mặt tiền Packing.
  **Chưa có dịch vụ nào chạy chế độ này.**

**Ngày tách Packing ra máy riêng (khi mốc ở mục 8 chạm), không cần sửa mã:**

1. Tạo tên miền con (ví dụ `packing-api.hubsell.vn`) và một dịch vụ web thứ hai trên Render từ cùng kho, đặt `APP_SURFACE=packing`,
   `HUBSELL_ROLE=web`, `PACKING_DB_POOL`, bể chính nhỏ (`DB_CONNECTION_LIMIT=2`), cùng các biến bí mật của web. Tính lại ngân sách kết nối (mục 7).
2. Thêm tên miền đó vào danh sách CORS của máy chủ (`CORS_ORIGINS` là danh sách nguồn của web; tên miền API mới không cần, nhưng web gọi sang nó
   nên dịch vụ mới phải mang cùng `CORS_ORIGINS`).
3. Ghi công tắc `PACKING_PUBLIC_API_URL` vào `platform_switches`. Trong tối đa 30 giây máy chủ bắt đầu báo địa chỉ mới; máy khách nhận ở lượt `/me`
   kế tiếp (web: lần mở trang; app: lần mở lại app). Lùi lại = xóa dòng công tắc.
4. Máy web chính vẫn phục vụ `/api/pack-videos` cho máy khách bản cũ.

**Đã kiểm:** mặt tiền + địa chỉ công khai 6 / 6 (máy chủ); hàm chọn địa chỉ 12 / 12 (cùng một bộ ca chạy cho cả bản web lẫn bản app); `tsc` và
`eslint` sạch ở các tệp đã sửa của máy chủ, web, app.

**Chưa:** chưa dựng thử một dịch vụ `APP_SURFACE=packing` thật (kể cả ở máy); app chưa OTA nên máy khách đang ngoài kia CHƯA biết đọc
`features.apiBase` — phải OTA bản này trước ngày tách thì công tắc mới có tác dụng với app; đường tải tệp nhị phân của app (`binaryFetch`) không đổi
vì không phục vụ Packing.

## 25. Kiểm cuối S1 → S8 và việc chờ anh (16:46 27/12/2026; mọi thứ ở máy, CHƯA đẩy, app CHƯA OTA)

**Commit trên `master` ở máy:** S0 `c8eed0a4` · S1 `e5163c18` · S2 `34084fe7` · S3 `d47751b7` · S4 + S5 + S6 `4ec0780c` · S7 `26ff3b11` · S8 `589eca47`,
và một commit sửa sau lượt kiểm cuối (dưới đây).

**Hai lỗi của chính các lát này, tìm ra ở lượt rà cuối và đã sửa:**

1. **Lây ngược chiều (S2).** Hàm kiểm "chủ shop đã đồng ý quay video chưa" (`consent.ts`) bị em đưa sang làn của Packing, trong khi `/api/auth/me`
   của MỌI tài khoản Hubsell cũng gọi nó. Bật làn mà chưa bật cổng thì Packing quá tải sẽ làm đăng nhập của Hubsell chờ tới 3 giây. Đã đưa về bể
   chính, và thêm một ca vào test rào: mã của Packing mà phần lõi gọi vào (qua `subject.ts`) không được nằm trên làn Packing.
2. **Hạn tốc đăng ký chặn chính bài thử tải (S5).** 5 tài khoản mỗi giờ từ một địa chỉ mạng làm bộ thử tải (tạo 20 tài khoản giả từ máy này) dừng
   im lặng. Hạn mức nay chỉnh được bằng biến `PACKING_SIGNUPS_PER_IP_HOUR` (0 = tắt), bộ thử tải tự đặt 0 cho máy chủ thử.

**Bài thử tải cuối** (cùng điều kiện mục 16; ba lượt, mỗi mức 20 giây):

| Cấu hình | Packing, video / giây | Hubsell p95 | Hubsell tệ nhất | Packing mở video p95 | Packing bị báo bận |
|---|---|---|---|---|---|
| Tắt hết công tắc | 150 | 58 ms | 130 ms | 15 ms | 0 / 2.248 |
| Tắt hết công tắc | 300 | 142 ms | 254 ms | 77 ms | 0 / 4.497 |
| Bật làn 2, CHƯA bật cổng | 150 | 54 ms | 61 ms | 3.967 ms | 75 / 2.998 |
| Bật làn 2, CHƯA bật cổng | 300 | 79 ms | 1.623 ms | 5.385 ms | 5.105 / 5.999 |
| Bật làn 2 + cổng | 100 | 54 ms | 61 ms | 119 ms | 0 / 1.999 |
| Bật làn 2 + cổng | 200 | 57 ms | 63 ms | 1.664 ms | 968 / 3.998 |
| Bật làn 2 + cổng | 300 | 57 ms | 95 ms | 1.777 ms | 3.278 / 5.998 |

Cả ba cấu hình đều XANH (trước các lát này: Hubsell p95 18,6 giây ở 300 video mỗi giây). Đọc: làn giữ cho Hubsell không chờ kết nối; cổng thêm hai
thứ — Packing nhận "bận" sau dưới 2 giây thay vì 4–5 giây, và tiến trình không phải ôm vài nghìn request đang chờ (lượt không cổng có một mẫu Hubsell
1,6 giây). Tắt hết công tắc mà vẫn xanh là nhờ một video nay chỉ tốn 3,2 lượt database; điểm gãy vẫn còn, chỉ xa hơn (ước ~330 video mỗi giây).

**Toàn bộ test:**

- Máy chủ (vitest, 16:26–16:37): 4.757 qua, 13 đỏ ở 8 tệp. Hai tệp đỏ do các lát này và đã sửa, chạy lại đạt: `pack-videos-http-db` (3 ca, so khớp
  tuyệt đối khối `features` nay có thêm `products`) và `no-module-state` (1 ca, tay cầm hẹn giờ mới của lượt dọn). Sáu tệp còn lại không thuộc phần
  các lát này đụng tới: năm tệp đỏ sẵn trên database ở máy (`ads-rows-ledger-db`, `channel-delete-db`, `order-ledger-db`, `realized-pnl-ledger-db`,
  `label-template-http-db`) và `plan-overage` (đỏ từ hôm nay do ngày cố định trong test, mục 20).
- Sau các sửa cuối, chạy lại riêng các nhóm liên quan (Packing, middleware, công tắc, quyền dùng, worker): đạt hết. **Chưa chạy lại toàn bộ lần nữa
  sau hai sửa cuối.**
- App 404 / 404 · bộ quay phía web + hàm chọn địa chỉ 71 / 71 · `npm run build` của web: qua · `tsc` sạch ở máy chủ, web, app.

**Bốn migration mới** (Render tự chạy khi deploy; đều là bảng mới rỗng, một cột có mặc định trên bảng nhỏ, một chỉ mục một phần trên bảng còn nhỏ):
`20261227153000_request_group_hourly_stats` · `20261227160000_request_hourly_unhandled_rejections` · `20261227163000_platform_switches` ·
`20261227170000_pack_videos_pending_idx`.

**Đổi hành vi NGAY khi lên production, không cần bật gì** (anh cần biết trước khi đẩy):

- Hai lưới chống sập bật mặc định: handler `async` ném lỗi thì khách nhận 500 thay vì web thoát; lỗi không ai bắt thì ghi log + đếm thay vì web và
  worker thoát. Tắt: `ASYNC_ERROR_NET=off`, `UNHANDLED_REJECTION_EXIT=1`.
- Tài khoản không có gian không còn hỏi bảng đơn khi khớp tem (nhớ danh sách gian 60 giây: tài khoản vừa nối gian đầu tiên thì tối đa một phút sau
  video mới bắt đầu khớp ngay lúc quay).
- Đăng ký Packing: tối đa 5 tài khoản mỗi giờ từ một địa chỉ mạng; tối đa 200 thư chào Packing mỗi ngày.
- Lượt dọn video: đổi bản luật giữ gỡ hạn theo lô; còn việc thì chạy lại sau 10 phút.
- `/api/auth/*` trả thêm `features.products`; thẻ HQ Sức khỏe có bảng "Theo sản phẩm".
- Web và app của tài khoản Packing bớt gọi định kỳ (app cần OTA mới có).

**Chờ anh, theo thứ tự em đề nghị:**

1. Kiểm rồi gọi đẩy (sau 23:00). `master` ở máy mang cả lát 1 của Packing và các lát S này; trước khi đẩy vẫn phải đếm video khui không khớp đơn đã
   quá 40 ngày (lát 1A).
2. Sau khi lên: xem thẻ "Theo sản phẩm" một ngày để có số nền.
3. Đặt `PACKING_DB_POOL=2` trên web Render (một lần khởi động lại; lúc deploy cần 38 trên trần bộ gộp 40). Em không tự đặt.
4. Bật cổng chạy bóng bằng bảng công tắc, không khởi động lại: `PACKING_GATE_MODE` = `shadow`, đọc dòng "[Cổng packing bóng]" vài ngày rồi mới `on`.
5. Thử `PACKING_STATEMENT_TIMEOUT_MS=5000` trên production xem có qua bộ gộp Supabase không (chưa kiểm).
6. Chốt luật "Hubsell hết hạn thì tài khoản về chỉ Packing" (`HUBSELL_EXPIRED_KEEPS_PACKING`, đang tắt).
7. Chốt nấc mở bán: đặt `PACKING_SIGNUP_PER_DAY` = 20 trước khi bật trang landing.
8. OTA app (lát 1E, logo, S3, S8) — trước ngày tách tiến trình thì app mới biết đọc địa chỉ API do máy chủ báo.
9. Hạ tầng ngoài mã: khóa R2 cho worker (nếu muốn chuyển việc xóa dữ liệu tài khoản sang worker); luật vòng đời trên thùng R2 cho lượt tải nhiều
   phần bỏ dở.
10. Sau đó: lát 2 của Packing.

**Chưa làm so với bản thiết kế** (gom lại): số giây database theo sản phẩm; ô "để lại email" khi hết chỗ đăng ký; nút đổi công tắc trên HQ; giờ tặng
chỉ cấp sau khi xác nhận email, trần phiên quay cùng lúc, trần dung lượng cho tài khoản chưa trả tiền; thống kê kho cộng dồn; dựng thử một dịch vụ
`APP_SURFACE=packing` thật; mọi thứ trên production.

## 26. ĐÃ ĐẨY lên production 16:55 27/12/2026 (ghi 17:04 27/12/2026)

Anh: "không cần phải chờ test đâu vì cũng chưa có người dùng thật ngay… cứ đẩy lên trước". Em hỏi lại giờ đẩy (đẩy là khởi động lại máy chủ Hubsell đang có
khách thật, Chủ nhật 17:00), anh chọn "Đẩy ngay bây giờ".

- **Đẩy:** `git push origin master` lúc 16:55:31, `e6136e5e` → `92e66116`, 41 commit: lát 1 của Hubsell Packing (1A → 1F phần trong repo này), logo, bản sửa
  cổng chạy bóng đếm dư (`322378c7`), và S0 → S8 + lượt rà cuối. Trước khi đẩy: `tsc` máy chủ sạch trên một bản sao sạch của `92e66116` (không lẫn tệp
  dở của việc khác); schema của bản đã commit hợp lệ.
- **Đếm trước khi đẩy (lát 1A, đã hẹn):** production có 1.807 video đang lưu, 75 không gắn đơn (38 đóng hàng, 37 khui hàng). Video không gắn đơn cũ nhất
  quay 03/12 (khui) và 21/12 (đóng): **0 video quá 40 ngày, 0 video chạm 40 ngày trong 14 ngày tới** → luật 40 ngày không xóa thêm video nào lúc lên.
- **Lên bản mới:** `/health` báo `92e66116` lúc 16:57:44 (khoảng 2 phút sau khi đẩy). Từ lúc đẩy tới 17:03: 43 lượt gọi `/health`, tất cả 200, chậm
  nhất 0,33 giây; không thấy quãng mất kết nối nào ở nhịp 20 giây.
- **Bốn migration** đều áp lúc 16:57:20, không cái nào lùi; chỉ mục `pack_videos_pending_created_idx` hợp lệ.
- **Bảng điểm sau deploy (17:04, khoảng 6 phút đầu):** 0 lỗi hết kết nối, 0 webhook trả lại, 0 lỗi 5xx, 0 lỗi không bắt, 0 lượt báo bận. Bảng "Theo sản
  phẩm" đã đếm: webhook 809 request (trung bình 19 ms) · lõi 192 (103 ms) · Hubsell 140 (519 ms, 3 lượt chậm ngay sau khởi động) · Packing 11 (30 ms) ·
  HQ 3. Kết nối qua bộ gộp: 32 (trước đẩy 26; trần 40).
- **Web:** `app.hubsell.vn/logo-hubsell-packing.png` trả 200 → bản web mới đã lên.
- **Số nền trước khi đẩy (để so mấy ngày tới):** giờ 13 → 16 hôm nay mỗi giờ 12–14,5 nghìn request, 59–119 lượt chậm, 0 lỗi hết kết nối.
- **Việc đi kèm:** lịch `hubsell-day-sua-cong-dem-du-27-12-23h05` đã TẮT và nhánh `day/chan-lay-sua-dem-du` đã xóa (bản sửa cổng đã lên cùng lượt này;
  số của cổng tính sạch từ lần khởi động lại 16:57 27/12).

**Chưa làm / chưa kiểm sau khi đẩy:** chưa đăng nhập thử trên production (em không nhập mật khẩu thật); chưa mở thẻ HQ Sức khỏe xem bảng "Theo sản phẩm"
bằng mắt; chưa soi log Render của web và worker (trang đó công cụ hay chặn) nên chưa biết worker khởi động lại có sạch không ngoài việc `/health` của web
ổn; chưa chạy lại toàn bộ test sau hai sửa cuối. App CHƯA OTA. Không biến môi trường nào được đặt: làn Packing, cổng, van, trần đăng ký mỗi ngày, luật
hết hạn vẫn TẮT. Trang `/hub-packing` và `/san-pham` trên landing vẫn giấu (landing chưa đẩy).

**Đường lui nếu có sự cố:** hai lưới chống sập tắt bằng biến `ASYNC_ERROR_NET=off` và `UNHANDLED_REJECTION_EXIT=1`; còn lại thì Render "Rollback" về bản
`e6136e5e` (bốn migration chỉ thêm bảng / cột / chỉ mục, bản cũ chạy được với chúng).

### 26.1. Soi bản thật bằng Chrome sau khi đẩy (17:08 → 17:20 27/12; ghi 17:18 27/12/2026)

Anh đăng nhập sẵn tài khoản chủ shop trên `app.hubsell.vn`, Render và Supabase; em chỉ đọc, không bấm nút nào đổi dữ liệu.

- **Màn của khách (19 màn):** Tổng quan · Đơn hàng · Video đóng hàng · Quay video · Đóng gói & bàn giao · Nhân viên · Phân tích tài chính · Lãi lỗ thực hiện ·
  Quảng cáo Shopee / TikTok · Sản phẩm · Sản phẩm trên sàn · Đơn hoàn · Flash Sale · Kênh bán · Gói dịch vụ. Tất cả tải được, **không API nào trả lỗi**, không
  lỗi trong console. Chậm nhất: `/api/finance/realized-pnl/insights` 2,8 giây (lượt đầu), `/api/quang-cao/shopee` 2,8 giây, `/api/quang-cao/tiktok` 2,6 giây
  (ba đường này vốn nặng, mục 10.15 của bản khách kêu chậm).
- **Thẻ HQ "Theo sản phẩm": CHƯA xem bằng mắt** — tài khoản anh đăng nhập là chủ shop, không vào được `/admin/health`. Số của thẻ em đọc thẳng từ bảng (dưới).
- **Log Render một giờ gần nhất:** web khởi động lại 16:57 (máy `zvbx8` → `m4vdh`), worker 16:57:22 (`86dq6` → `wnsbj`). Tìm `[Lưới]` (hai lưới chống sập),
  `[Công tắc]`, `P2028`: web không có dòng nào. Các dòng "lỗi" còn lại là lỗi phía sàn (Lazada hết giờ, TikTok gian chưa kích hoạt, Shopee hạn tốc quảng cáo),
  có cả trước lẫn sau khi đẩy.
- **Bảng điểm giờ 17 (tới 17:18):** 3.950 request, 20 chậm (0,5 %; nền trước đẩy 0,4–0,9 %), 0 lỗi hết kết nối, 0 webhook trả lại, 0 lỗi 5xx, 0 lỗi không
  bắt. Theo nhóm: webhook 2.995 (25 ms) · lõi 736 (217 ms) · Hubsell 697 (590 ms) · Packing 43 (87 ms) · HQ 13. Kết nối qua bộ gộp: 17.

**⚠️ Điều em bỏ sót trước khi đẩy — lượt dọn video sau deploy đã XÓA THẬT 4 video (17:07).** Log worker: "Bảng luật xóa đổi sang bản 2026-12-26: gỡ xong hạn cũ
(lượt này 1251 video), tính lại" rồi "XÓA THẬT — tới hạn 4: đã xóa 4" (lượt 16:41 trước deploy: tới hạn 0). Em đã tra từng cái:

| Quay | Hạn mới tính | Luật | Đơn | Hạn khiếu nại của người bán |
|---|---|---|---|---|
| 07/12 | 23/12 | L7 | đơn hoàn, đang chờ kiện | 20/12 09:49 |
| 16/12 | 24/12 | L7 | đơn hoàn, kho đã nhận 19/12 | 21/12 17:28 |
| 13/12 | 25/12 | L7 | đơn hoàn, kho đã nhận 26/12 | 22/12 17:16 |
| 14/12 | 27/12 | L7 | đơn hoàn, kho đã nhận 26/12 | 24/12 17:35 |

Cả bốn là video đóng hàng của đơn hoàn đã QUA hạn khiếu nại của người bán 3 ngày (luật L7, có từ trước, lát 1A không đổi), thuộc 2 chủ shop (3 + 1). Vậy
việc xóa ĐÚNG luật đang chạy và không liên quan luật 40 ngày. Lý do nó xảy ra đúng lúc deploy: đổi bản luật thì mọi hạn đã lưu (1.251 video) được gỡ và tính
lại theo tình trạng đơn HÔM NAY; bốn video này mang hạn cũ gán từ lúc đơn chưa hoàn nên muộn hơn, tính lại thì đã quá hạn. Không có bản luật mới thì chúng vẫn
bị xóa, chỉ muộn hơn vài ngày. Video đã xóa trên R2 là mất hẳn. **Sai của em:** trước khi đẩy em chỉ đếm video không gắn đơn quá 40 ngày và báo anh "không xóa
thêm gì lúc lên"; câu đó sai, em không tính tới việc đổi bản luật làm tính lại mọi hạn. Bài học đã ghi nhớ: đổi `RETENTION_RULE_VERSION` thì trước khi đẩy phải
đếm trên production số video sẽ tới hạn ngay sau khi tính lại, và báo anh con số đó.

**⚠️ Một câu SQL nặng em chạy nhầm lúc 17:14 (giờ bán).** Để nối video với đơn em viết `o.id like v."orderId"`; phép `like` với vế phải không cố định không
dùng được khóa chính nên database quét cả bảng `Order`, chạy khoảng 25–30 giây rồi tự dứt (em mở trang Kết nối để hủy thì nó đã hết). Trong lúc đó: 0 câu bị
chặn, bảng điểm không ghi lỗi hết kết nối. Em chạy lại bằng danh sách 4 mã đơn, xem `EXPLAIN` trước (tra khóa chính, chi phí 8).

**Chạy lại toàn bộ test máy chủ sau hai sửa cuối (17:07 → 17:19 27/12, trên `92e66116`; ghi 17:20 27/12/2026):** 4.761 đạt, 9 trượt ở 6 tệp. Sáu tệp đó đúng là sáu tệp
đỏ sẵn không thuộc các lát này (`ads-rows-ledger-db` 2, `channel-delete-db` 3, `order-ledger-db` 1, `realized-pnl-ledger-db` 1, `label-template-http-db` 1,
`plan-overage` 1). Hai tệp đỏ do các lát này (`pack-videos-http-db`, `no-module-state`) nay đã xanh.

### 26.2. OTA app 17:25 27/12/2026 (anh: "OTA app"; ghi 17:26 27/12/2026)

- **Đã đẩy:** kênh production, **runtime 1.6.2**, nhóm `2c200b0f` (Android + iOS), dựng từ `d57bc288` trên một bản sao sạch của phần app (cây chính còn mã dở
  của việc khác: phí App Store, `PlanCard`, `crash-guard` — KHÔNG lẫn vào). **Rút lại = republish nhóm `8f2c5369`** (bản 25/12).
- **Nội dung** = đúng sáu commit đụng tới app kể từ bản OTA 25/12, tất cả của việc này: chế độ gọn cho tài khoản chỉ quay video (lát 1E: tab Quay video làm
  trang chủ, ẩn phần Hubsell) · logo Packing trên màn đó · thẻ đồng ý quay video thêm câu "video không gắn đơn = 40 ngày" (1F) · tài khoản Packing không hỏi gói
  định kỳ (S3) · app đọc địa chỉ API của Packing do máy chủ báo (S8, hiện chưa có gì đổi). Không thêm gói native, `app.json` / `package.json` không đổi.
- **Kiểm trước khi đẩy:** `tsc` sạch và test app 393 / 393 trên bản sao sạch. **Soát gói sau khi đẩy:** 226 tệp `/src/**` trong gói khớp từng chữ với bản sao
  sạch ở cả Android lẫn iOS, không màn lạ, không thiếu màn; gói ghim địa chỉ máy chủ production, không có địa chỉ mạng nội bộ.
- **CHƯA thử trên điện thoại thật.** Em chỉ thử chế độ gọn trên bản web của app ở máy (26–27/12). Máy nhận OTA sau khi tắt hẳn app và mở lại hai lần; ở Cài đặt,
  dòng phiên bản có thêm "· cập nhật 27/12 …" là đã nhận.
- **Runtime cũ KHÔNG đẩy:** 1.6.1 (`bb6295a6`) và 1.6.0 (`4a78b8a3`) vẫn là bản 25/12. Khách còn ở hai bản đó không có chế độ gọn; thẻ đồng ý của họ chưa có câu
  40 ngày. Tài khoản Packing mới sẽ cài bản kho hiện tại (1.6.2) nên nhận được. Lưu ý đã biết: khách MỚI CÀI thì lần mở đầu chạy mã của bản kho (dựng 15/12, chưa
  có chế độ gọn), tới lần mở sau mới có OTA — tài khoản chỉ Packing sẽ thấy giao diện Hubsell đầy đủ ở lần mở đầu. Sửa hẳn điều này cần một bản kho mới.

