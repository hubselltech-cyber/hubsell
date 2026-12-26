# Hubsell — Trợ lý quảng cáo đa sàn

**Định vị từ 15/10/2026 (anh Trung chốt):** Hubsell là **trợ lý quảng cáo đa sàn** cho
nhà bán trên Shopee, Lazada, TikTok Shop — không còn là "phần mềm quản lý bán hàng đa
kênh" cạnh tranh với Sapo, Nhanh, Haravan, Salework. Đơn hàng, kho, đối soát, lãi lỗ
từng đơn, hóa đơn vẫn có đủ và vẫn là **nền dữ liệu** để trợ lý tính ROAS hòa vốn,
nhưng không còn là câu định vị. Phương án đầy đủ và các quyết định:
[docs/marketing/DINH-VI-LAI-HUBSELL-QUANG-CAO.md](docs/marketing/DINH-VI-LAI-HUBSELL-QUANG-CAO.md).
Phần dưới đây là lịch sử kỹ thuật của hệ thống, giữ nguyên để tra cứu.

> ## 🏆 Phiên bản **v1.0 — MVP hoàn chỉnh** (18/07/2026)
>
> Dự án đã **hoàn thành xuất sắc trọn vẹn 4 giai đoạn cốt lõi**, tạo nên một sản phẩm MVP (Minimum Viable Product) chạy được end-to-end: từ đăng nhập bảo mật, quản lý kho, kết nối sàn, đồng bộ đơn tự động, đến báo cáo tài chính có biểu đồ và phân quyền nhân viên — khoác trên giao diện SaaS hiện đại (Sidebar dọc).
>
> Toàn bộ mã nguồn đã được kiểm thử end-to-end trên trình duyệt và đóng gói tại commit `hubsell-v1.0-mvp-completed`.

> 📋 **Xem [TODO.md](TODO.md)** để biết nhật ký tiến độ chi tiết, việc đang làm dở và kế hoạch tiếp theo.

## Tiến độ các giai đoạn — ✅ HOÀN THÀNH 4/4

| Giai đoạn | Nội dung | Trạng thái |
|---|---|---|
| 1 | Nền móng: Monorepo, Next.js + Express + Prisma + PostgreSQL, Dashboard | ✅ Xong |
| 2 | Đăng nhập/Đăng ký (JWT + bcrypt), Quản lý Sản phẩm & Kho hàng thủ công | ✅ Xong |
| 3 | Đồng bộ đơn hàng đa kênh & Mapping sản phẩm (webhook giả lập tự trừ kho) | ✅ Xong |
| 4 | Quản lý đơn hàng tập trung, Báo cáo tài chính (Recharts), Phân quyền Admin/Staff | ✅ Xong |
| ✨ | Tái cấu trúc giao diện chuẩn SaaS (Sidebar dọc + Header mỏng + Card đổ bóng) | ✅ Xong |
| ✨ | Nhập/Xuất Excel: import sản phẩm (upsert) + export Sản phẩm & Đơn hàng (SheetJS/xlsx) | ✅ Xong |
| ✨ | Chi phí hoạt động (OperatingExpense) + Lợi nhuận thuần (Net Profit) trên Dashboard | ✅ Xong |
| ✨ | Onboarding Guard (bắt buộc kết nối gian hàng) + Phân quyền nhân viên theo Gian hàng (Multi-store) | ✅ Xong |
| ✨ | **Hubsell Finance** — Module tài chính chuyên sâu: Báo cáo dòng tiền, Chi phí vận hành (FIXED/VARIABLE), Cảnh báo đơn lỗ | ✅ Xong |

## Công nghệ

- **Frontend:** Next.js 16 (App Router, Turbopack) · TypeScript · Tailwind CSS v4 · shadcn/ui (style base-nova / Base UI) · TanStack React Table · react-hook-form + zod · sonner (toast) · Recharts (biểu đồ) · xlsx / SheetJS (Excel)
- **Backend:** Node.js · Express 4 · TypeScript (tsx watch) · Prisma ORM 6 · JWT (jsonwebtoken) · bcryptjs · multer + xlsx (đọc Excel upload)

> ℹ️ Thư viện `xlsx` được cài từ **CDN chính thức của SheetJS** (`cdn.sheetjs.com/xlsx-0.20.3`) — bản đã vá lỗ hổng bảo mật, vì bản trên npm đã ngừng cập nhật.
- **Database:** PostgreSQL 17 (cài native trên Windows, service `postgresql-x64-17`)

## Cấu trúc dự án (Monorepo) — cây rà lại 29/11/2026

**Luật đặt tệp (giữ cây gọn để sửa về sau):**

| Thứ cần thêm | Đặt ở | Không đặt ở |
|---|---|---|
| Endpoint `/api/*` mới | `backend/src/routes/<nhóm>.ts` (một tệp = một nhóm), mount trong `app.ts` | trong `index.ts` |
| Nghiệp vụ gọi từ nhiều route / worker | `backend/src/services/` | trong route |
| Tiện ích thuần, công thức, không gọi DB | `backend/src/lib/` | trong services |
| Tiến trình chạy theo nhịp | `backend/src/workers/<tên>.ts` + đăng ký trong `workers/index.ts`; KHÔNG giữ trạng thái nghiệp vụ ở biến cấp module (test `no-module-state` chặn) | setInterval rải trong route/service |
| Gọi API sàn / nhà cung cấp | `backend/src/integrations/<sàn>/` | trong services |
| Hằng số cấu hình tĩnh, registry | `backend/src/config/` | rải trong mã |
| Test | `__tests__/` cạnh thư mục của mã được test (`*.test.ts`; test DB đặt tên `*-db.test.ts`). Backend chạy vitest; mobile (`hubsell-mobile/src/lib/__tests__/`), bộ quay web (`frontend/src/lib/pack-video-recorder/__tests__/`) và phần thuần của web (`frontend/src/lib/__tests__/`) chạy `node:test` từ `backend/`: `npx tsx --test <đường dẫn>` | cạnh tệp nguồn |
| Script chạy một lần (backfill, probe, bench) | `backend/scripts/` | `backend/prisma/` (chỉ schema + migrations + seed) |
| Đổi schema | `backend/prisma/migrations/<YYYYMMDDHHMMSS>_<tên>/migration.sql` + `schema.prisma`; SQL áp tay cũ giữ ở `prisma/manual-migrations/` | ALTER tay không có migration |
| Trang web mới | `frontend/src/app/<nhóm>/<trang>/page.tsx` | tệp lẻ ngoài `app/`; component/helper của trang đặt ở `components/<nhóm>/`, KHÔNG cạnh `page.tsx` (21/10/2026 đã dời 12 tệp HQ) |
| Component | theo TÍNH NĂNG `frontend/src/components/<nhóm>/`; dùng chung → `shared/`; mount một lần → `shell/` | trong `app/` |
| Hàm thuần phía web | `frontend/src/lib/` | trong component; `lib/` KHÔNG import ngược từ `app/` hay `components/` |
| Tài liệu thiết kế / quyết định | `docs/<CHU-DE>.md` (chữ in hoa, không dấu), chỉ mục ở `docs/README.md`; marketing → `docs/marketing/`, store → `docs/store/` | gốc repo (chỉ README, PROGRESS, TODO) |
| Công cụ ngoài app (chạy trên máy anh) | `tools/<tên>/` | `docs/` |
| Việc marketing mới (chiến lược, số liệu khách, nội dung kênh, skill marketing) | `hubsell-marketing/` theo bảng trong `hubsell-marketing/CLAUDE.md` | backend/, frontend/, docs/ |

```
hubsell/
├── README.md · PROGRESS.md · TODO.md   # Kiến trúc · nhật ký phiên · checklist
├── render.yaml · docker-compose.yml     # Render (web + worker SG) · Postgres local tùy chọn
├── start-backend.bat · start-frontend.bat · start-https.bat   # Bấm đúp chạy local
├── .easignore                           # EAS Build đóng gói từ GỐC kho git: chỉ cho hubsell-mobile/ lên máy build Expo
├── scripts/                             # gen-certs.sh, dev-https.sh (HTTPS local)
├── tools/                               # Công cụ ngoài app: mail-digest/ (tóm tắt thư 07:30), phap-ly/ (sinh hồ sơ PDF), do-hoa/ (ảnh store + bìa Facebook), dung-video/ (dựng video hướng dẫn từ bản quay màn hình), bang-phi-san/ (bóc bảng phí theo ngành của ba sàn từ PDF cho màn Tính giá bán)
├── docs/                                # 110+ tài liệu — chỉ mục theo chủ đề: docs/README.md
│   ├── marketing/ · store/ · archive/   # Định vị, video, bài FB · hồ sơ App Store / Google Play, thư trả Apple · nhật ký phiên cũ
│   ├── landing-persona/ · bang-thong-worker-do-2026-10-12/   # Tư liệu đo đạc
│   └── *.md                             # KIEN-TRUC-QUY-MO-TRIEU-DON, HANG-DOI-BEN, SO-CAI-DON, DONG-BO-GIAI-DOAN-3,
│                                        #   GOI-NGU-DONG-GIAN-HET-HAN, HQ-SUC-KHOE, DEPLOY-RENDER-SUPABASE, ...
│
├── frontend/                            # Next.js — app.hubsell.vn (Vercel)
│   └── src/
│       ├── app/                         # Route theo nhóm nghiệp vụ
│       │   ├── page.tsx · login/ · reset-password/ · guide/
│       │   ├── orders/ · products/{new,putaway,receive,stocktake} · channels/ · mappings/ · staff/   # products/new = Tạo sản phẩm mới (soạn + đăng lên gian, docs/SAO-CHEP-SAN-PHAM.md mục 30)
│       │   ├── warehouse/{returns,shipping-alerts,sync}
│       │   ├── pos/                                 # Bán tại quầy (03/12/2026 lát 1b, mục con của Quản lý Kho, lá quyền warehouse.pos) — màn bán chạy bố cục tập trung trong app-shell (POS_FOCUS_PATH)
│       │   ├── finance/{analytics,expenses,cost-prices,fee-audit,loss-orders,realized-pnl,shipping-alerts}
│       │   ├── ads/{shopee,lazada,tiktok}          # Trợ lý quảng cáo đa sàn
│       │   ├── operations-assistant/{chat,reviews,ai-rules,loss-orders,copy-listing}   # reviews có tab Cấu hình tự động (29/10/2026 gộp từ ai-rules — route cũ chỉ chuyển hướng); copy-listing = Sao chép sản phẩm lên nhiều gian (components/operations/copy-listing/ 16 tệp phẳng: new-copy-step, source/target-picker, batch-view, source/target-editor, image-grid, primitives, shared…)
│       │   ├── invoicing/{connect,history,tax-settings}
│       │   ├── settings/{general,plan,tax,other} · affiliate/ · koc-marketing/ (ẩn)
│       │   └── admin/{customers,finance,health,marketing,plans,system}   # HQ điều hành nền tảng
│       ├── components/                  # Theo TÍNH NĂNG: admin/ (HQ) ads/ assistant/ auth/ channels/ dashboard/ finance/
│       │   │                            #   invoicing/ koc/ mappings/ operations/ orders/ products/
│       │   │                            #   pos/ (màn Bán tại quầy: pos-screen điều phối, lưới, giỏ, thanh toán, các hộp hỏi lại)
│       │   │                            #   settings/ support/ warehouse/
│       │   ├── shell/                   # Mount MỘT lần: app-shell, query-provider, command-palette,
│       │   │                            #   notification-bell, plan-quota-guard (cưỡng chế gói),
│       │   │                            #   overage-charge-popup (popup phiếu phí vượt trần đơn)
│       │   ├── shared/ · tour/ · data-table/ · ui/ (shadcn)
│       └── lib/                         # api.ts (gọi API + token), format.ts, excel.ts, permissions.ts,
│                                        #   guide-tours.ts, query-keys.ts, use-api-query.ts, pnl-mappers.ts, hq-expense-categories.ts,
│                                        #   overage.ts (chữ + mốc phí vượt dùng chung), phone.ts (soi SĐT khách gõ, chỉ cảnh báo),
│                                        #   date-input.ts (ô ngày gõ tay: năm 2 chữ số → 20yy, dùng trong <Input type="date">), ...
│
├── backend/                             # Express + Prisma — Render SG: web (API) + worker (nền)
│   ├── prisma/
│   │   ├── schema.prisma · seed.ts
│   │   ├── migrations/                  # Tự áp khi deploy (migrate deploy)
│   │   └── manual-migrations/           # SQL áp tay (supabase-schema.sql, ads 08/2026, bật RLS 09/2026, dọn pg-boss evt.order 10/2026) — tư liệu
│   ├── scripts/                         # 77 script chạy tay: sample-order-backfill.ts (điền bù cờ "Mẫu miễn phí" cho đơn TikTok cũ — mặc định chỉ đếm, --apply mới hỏi sàn), dev-seed-sample-order.ts (shop thử nhãn Mẫu miễn phí + hoàn 1 phần cho máy local, --wipe để xóa), dev-payos-mock.mjs (cổng payOS GIẢ LẬP cho dev local — chạy qua cấu hình backend-http-payos trong .claude/launch.json), dev-seed-pos.ts (shop thử Bán tại quầy cho máy local, từ chối database không phải localhost), seed-*, probe-* (probe-listing-adapter = dò adapter đăng SP trên 1 gian; label-delivered-probe = sàn còn trả vận đơn cho đơn đã giao không), bench-*, ledger-backfill, shadow-enroll (rà 21/10/2026: script một lần đã chạy xong thì xóa, git giữ lịch sử)
│   └── src/
│       ├── index.ts                     # Khởi động theo HUBSELL_ROLE=all|web|worker
│       ├── app.ts                       # Express app: mount 42 tệp route + middleware gác quyền/gói
│       ├── middleware/auth.ts           # JWT, requireAuth, requirePermission, requirePlatformPermission
│       ├── config/                      # permission-registry, platform-permission-registry, tax-config,
│       │                                #   ads-cadence, capacity-plan, marketplace-read (lớp đọc sàn Pha B),
│       │                                #   label-molds (sổ khuôn tem vận đơn: số đo từng sàn · hãng + công tắc theo sàn),
│       │                                #   packing (gói PACKING của Hubsell Packing: mã gói, trần, trường HQ không được sửa)
│       ├── lib/                         # Thuần + hạ tầng: prisma, queue (pg-boss), mailer, secret-box,
│       │                                #   date-range, finance-definitions, pnl-formula, cost-price, image-fetch (tải ảnh về buffer),
│       │                                #   image-normalize (sharp theo luật sàn), ttl-cache (đệm TTL có trần), stale-cache (trả đệm, làm mới nền), paginate, tree,
│       │                                #   giá vốn gian lớn (03/11): sku-catalog-page (chia trang + tìm ở DB), cost-import-load/-apply
│       │                                #   (Excel đọc theo mã, ghi một câu), cost-mapping-catalog (tab Mapping gộp ở DB),
│       │                                #   cost-search-apply (áp giá cho mã vừa tìm); request-ledger + memory-watch (rào route nặng, canh RSS), ...
│       ├── services/                    # Nghiệp vụ dùng chung: subscription-service, plan-enforcement,
│       │                                #   plan-overage (phí vượt trần đơn "tính thẳng": một câu SQL cho tạm tính + chốt tháng) +
│       │                                #   plan-overage-payment (thu / miễn phiếu) — docs/GOI-VUOT-TRAN-TINH-THEO-DON-GIA-GOI.md,
│       │                                #   plan-hibernation, order-ledger, order-watermark, order-list + order-list-counts + order-lookup (danh sách đơn / mọi số đếm của màn Đơn hàng bằng một câu gom / tra mã quét theo từng gian), sync-schedule,
│       │                                #   ads-spend (gộp chi phí quảng cáo sàn + thuế GTGT quảng cáo theo config/ads-vat.ts — docs/TAI-CHINH-VAT-QUANG-CAO.md),
│       │                                #   recurring-expense (chi phí định kỳ: một câu SQL ghi các khoản tới hạn) + expense-input (kiểm nguồn tiền
│       │                                #   dùng chung cho thu chi nhập tay và luật định kỳ) — docs/THU-CHI-VAN-HANH-CHI-PHI-DINH-KY.md,
│       │                                #   label-print/ (đường in vận đơn + chú thích trên vận đơn: blocks · layout · molds · surfaces ·
│       │                                #   template — docs/CHU-THICH-VAN-DON.md), label-overlay/ (bộ chèn cũ của app 1.6.1, giữ tới khi app mới lên),
│       │                                #   notifications, platform-health, fulfillment/, listing-copy/ (sao chép SP: source · job-edit ·
│       │                                #   job-view · job-submit · job-worker · batch · manual · images · review-check — docs/SAO-CHEP-SAN-PHAM.md mục 29),
│       │                                #   cursor-reader + marketplace-gateway + sync-lanes (lớp đọc sàn Pha B,
│       │                                #   chưa nối worker — docs/CUNG-HOA-LOP-GOI-SAN.md mục 5b), ...
│       ├── routes/                      # 42 nhóm endpoint /api/*: auth, orders, products, finance, tax,
│       │                                #   subscription, ads, tiktok-ads, webhooks, admin*, support, ...
│       ├── workers/                     # 36 tệp tiến trình nền, đăng ký trong workers/index.ts:
│       │                                #   order-auto-sync (lịch từng gian), event-queue (webhook pg-boss),
│       │                                #   stock-queue, stock-reconcile, order-ledger, token-refresh,
│       │                                #   plan-hibernate, plan-overage-close (chốt phí vượt từ 06:00 mùng 2), subscription-reminder, invoice-*, review-auto-reply,
│       │                                #   recurring-expense (mỗi giờ ghi khoản chi định kỳ tới hạn; tắt RECURRING_EXPENSE_OFF=1),
│       │                                #   read-lanes (làn đọc sàn mới — đọc bóng đơn theo gian ghi danh), ...
│       ├── integrations/                # Mỗi đối tác một thư mục: shopee/ lazada/ tiktok/ tiktok-ads/
│       │                                #   hubsell-ads/ invoice/ (MISA) payos/ apple-iap/ ai/
│       │                                #   (shopee|tiktok|lazada)/listing-api.ts = API ĐĂNG sản phẩm (danh mục, thuộc tính, ảnh, tạo SP)
│       │                                #   + lõi dùng chung: order-sync-write, sync-contract, stock-push-worker,
│       │                                #   order-read-adapters / order-write-adapters (3 adapter đọc bóng / ghi đơn cho máy đọc con trỏ)
│       └── marketplace/                 # Lớp trừu tượng sàn + adapter (chiều ĐỌC) + mockMarketplace (giả lập)
│           └── listing/                 # Chiều GHI — đăng SP lên sàn: types (ListingAdapter), rules, variant-map,
│                                        #   registry (gian có token → adapter thật), {shopee,tiktok,lazada,mock}-listing-adapter, __tests__/
│                                        #   error-text (dịch lỗi sàn → câu tiếng Việt cho người bán), attribute-names-vi (từ điển tên thuộc tính)
│
├── hubsell-mobile/                      # Expo — một bản dựng iOS/Android (Google Play đã phát hành)
│   └── src/{app,screens,components,api,auth,notifications,plan,theme,lib,types}   # test thuần ở lib/__tests__/
│
└── hubsell-marketing/                   # Làm marketing, KHÔNG có mã app (luật riêng: hubsell-marketing/CLAUDE.md)
    ├── .agents/product-marketing.md     # Bối cảnh sản phẩm mọi skill đọc
    ├── .claude/skills/                  # 50 skill marketing (coreyhaines31/marketingskills, MIT)
    └── so-lieu/ · chien-luoc/ · kenh/ · khach-hang/
```

Không nằm trong repo: `hubsell-landing/` (repo riêng, ignore), `hubsell-packing/` (repo riêng, ignore — Hubsell Packing: tài liệu + app quay video đóng hàng dùng riêng; máy chủ và web quay video vẫn ở repo này), `certs/` (cert local), `.claude/worktrees/` (phiên phụ của app).

## API hiện có — theo điểm mount trong `backend/src/app.ts` (rà 21/10/2026)

Bảng cũ (07/2026, liệt kê từng endpoint thời còn "giả lập") đã bỏ vì lệch mã thật. Bảng này
chỉ ghi **nhóm đường dẫn + lớp gác** đúng như `app.ts`; endpoint lẻ bên trong đọc router
tương ứng ở `backend/src/routes/<tên>.ts` (mỗi router tự siết đúng lá quyền của route mình).

Ký hiệu cột **Gác** (middleware trong `backend/src/middleware/auth.ts`):
`JWT` = `requireAuth` · `quyền X` = `requirePermission("X")` (chủ shop toàn quyền, nhân viên cần lá X trong cây `config/permission-registry.ts`; nhiều lá = có MỘT là qua) · `chủ shop` = `adminOnly` · `gói mở` = `requirePlanUnlocked` (khóa tầng giá trị gia tăng khi vượt trần đơn / hết gói quá ân hạn) · `có gian` = `requireChannel` (shop chưa nối gian → 409 `NO_CHANNEL`) · `HQ` = `requirePlatformPermission("hq")` (cây quyền nền tảng `config/platform-permission-registry.ts`).

| Nhóm đường dẫn | Router | Gác | Ghi chú |
|---|---|---|---|
| `/api/auth/hubsell-ads` | `hubsell-ads` (callback) | công khai | Shopee redirect về sau khi ủy quyền app Hubsell Ads; mount trước `/api/auth` |
| `/api/auth/tiktok-ads` | `tiktok-ads` (public) | công khai | FE `/ads/tiktok/callback` gọi vào; danh tính nằm trong `state` đã ký |
| `/api/auth` | `auth` | công khai | đăng ký, đăng nhập, Google / Apple, đặt lại mật khẩu, `/me`, xóa tài khoản |
| `/api/webhooks` · `/api/webhook` · `/v1/webhooks` | `webhooks` | chữ ký trên body | TikTok, Shopee (Push), Lazada, MISA meInvoice, payOS → ghi hàng đợi bền rồi ack |
| `/api/public` | `public` | rate-limit + honeypot | lead "Đăng ký tư vấn" + đếm sự kiện từ landing |
| `/api/dashboard` · `/api/analytics` | `dashboard`, `analytics` | JWT · quyền `dashboard` · có gian | Tổng quan + biểu đồ |
| `/api/expenses` | `expenses` (+ `recurring-expenses` gắn ở `/api/expenses/recurring`) | JWT · quyền `finance.expenses` · gói mở · có gian | thu chi vận hành + luật chi phí định kỳ |
| `/api/finance` | `finance` | JWT · quyền `finance` \| `warehouse.shipping-alerts` \| `operations.loss-orders` · gói mở · có gian | dòng tiền, lãi/lỗ, giá vốn, đối soát phí ship, đơn lỗ (đọc sổ cái đơn); `GET /realized-pnl/order/:orderId` = bảng lãi lỗ của một đơn cho tab "Lãi lỗ đơn hàng" của app (quyền lá `finance.realized-pnl`, docs `MOBILE-LAI-LO-DON-HANG.md`) |
| `/api/products` · `/api/inventory` · `/api/stock-locations` | `products`, `inventory`, `stock-locations` | JWT · quyền `warehouse.products` \| `orders` · có gian | hàng hóa, nhập/xuất kho, vị trí chứa hàng |
| `/api/orders/label-template` | `label-template` (mount TRƯỚC `/api/orders`) | JWT · quyền `orders` · ghi: chỉ chủ shop | mẫu phiếu in — ba đường cũ của app + `/v2/*` của trang Thiết lập phiếu in (docs/CHU-THICH-VAN-DON.md) |
| `/api/orders` | `orders` | JWT · quyền `orders` · có gian | đơn hàng, chuẩn bị hàng theo mẻ, in vận đơn |
| `/api/warehouse` | `warehouse` | JWT · quyền `warehouse.returns` · có gian | hàng hoàn, cảnh báo vận chuyển, đồng bộ kho |
| `/api/pos` | `pos` | JWT · quyền `warehouse.pos` · KHÔNG gác có gian (shop chưa nối sàn vẫn bán), không lọc phạm vi gian của nhân viên | Bán tại quầy (03/12/2026, lát 1a + 1b — màn `/pos`): bật gian "Cửa hàng" (`POST /enable`), lưới hàng theo mẫu không giá vốn + phân loại, tra mã vạch, tài khoản nhận chuyển khoản của quầy (`pos_settings`), lập / hủy hóa đơn, lịch sử (nhân viên chỉ thấy hóa đơn của mình), tổng kết hôm nay. Lát 1c + 2 (03/12): sao chép hóa đơn, thông tin cửa hàng in trên phiếu (`PUT /settings/store`), khách hàng của quầy `/customers*` (tìm / thêm / thu nợ tại quầy), bán nợ. Nghiệp vụ ở `services/pos-sale.ts` + `services/pos-catalog.ts` + `services/customer-debt.ts`; hàm thuần web `lib/pos-cart.ts`, `pos-held-store.ts`, `pos-scan.ts`, `pos-print.ts`, `vietqr.ts`; màn `components/pos/` (màn bán, phiếu in) + `components/pos/sales/` (lịch sử, tổng kết, chi tiết / hủy / sao chép). Lát 3 (03/12; cả lát 1a → 3 lên prod 03/12): trả hàng một phần / đổi hàng (`POST /sales/:id/returns` — `services/pos-return.ts`, `lib/pos-return.ts`, bảng `pos_returns`) và ca bán hàng `/api/pos/shifts` (`routes/pos-shifts.ts`: `GET /current`, `POST /open`, `POST /:id/close`, `GET /` — `services/pos-shift.ts`, `lib/pos-shift.ts`, bảng `pos_shifts`); phần dùng chung của hai tệp route ở `routes/pos-helpers.ts`; web `components/pos/sales/pos-return-form.tsx`, `pos-sale-returns.tsx`, `pos-shifts-tab.tsx`, `pos-shift-close-dialog.tsx`, `pos-einvoice-note.tsx` — [docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md](docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md) mục 21–28 |
| `/api/debts` | `debts` | JWT · quyền `finance.debts` · không gác có gian | Công nợ khách hàng (03/12/2026, lát 2 — màn `/finance/debts`): danh sách khách + tổng phải thu, thêm / sửa khách, sổ nợ từng khách, ghi nợ đầu kỳ / điều chỉnh, thu nợ, hủy lần thu. Danh sách khách + sổ nợ phân trang 20 / 50 / 100 dòng (`?page=&pageSize=`, trần lật 10.000 dòng; web: `lib/paging.ts` + chân bảng dùng chung `components/shared/table-pager.tsx` — docs mục 25). Sổ chỉ ghi thêm, gạt chứng từ cũ nhất trước, chống ghi hai lần bằng `clientRef` (`services/customer-debt.ts`). Lá `finance.debts` còn được gọi đúng 6 route nợ nhà cung cấp của `/api/inventory` (`lib/supplier-debt-gate.ts`). Báo cáo dòng tiền đọc phần khách còn nợ + tiền thực thu của quầy qua `services/pos-cashflow.ts`. Màn ở `components/finance/debts/` — docs mục 24 |
| `/api/mappings` | `mappings` | JWT · chủ shop · có gian | liên kết SKU sàn ↔ kho |
| `/api/channels` | `channels` | JWT | xem gian: mọi tài khoản (không gác có gian để onboarding nối được); kết nối / ngắt / danh mục sàn: chủ shop (gác trong router) |
| `/api/staff` | `staff` | JWT · chủ shop | nhân viên + phân quyền + gian được giao |
| `/api/subscription` | `subscription` | JWT | gói của tôi, thanh toán payOS / Ví / Apple IAP — nhân viên cũng đọc được trạng thái gói |
| `/api/referral` | `referral` | JWT · chủ shop | affiliate của nền tảng + Ví Hubsell; không gác có gian / gói (đường tự cứu bằng Ví) |
| `/api/support-requests` | `support` | JWT | mọi tài khoản, không cần gian hay gói |
| `/api/notifications` | `services/notifications` | JWT · chủ shop | chuông thông báo; stream SSE đứng trước router, token đi qua query |
| `/api/assistant` | `assistant` | JWT · chủ shop · gói mở | Trợ lý Hubsell hỏi số liệu (tầng luật + AI) |
| `/api/command-center` | `command-center` | JWT · chủ shop | Trung tâm điều hành trên Tổng quan |
| `/api/invoice-config` · `/api/tax` | `invoice-config`, `tax` | JWT · quyền `invoicing` · gói mở | Hóa đơn & Thuế (MISA meInvoice): cấu hình, tờ nháp, phát hành, tờ khai; thuế bổ sung + thuế GTGT quảng cáo theo từng sàn (`PUT /api/tax/settings/ads-vat`); không gác có gian |
| `/api/sao-chep-san-pham` | `listing-copy` | JWT · quyền `operations.copy-listing` · gói mở · có gian | Sao chép sản phẩm lên nhiều gian 3 sàn: nguồn (gian đã nối / kho), đợt N SP × M gian, cây danh mục gian đích, đăng qua hàng đợi `listing.copy` (tránh chữ ads — adblock) |
| `/api/test/misa-sandbox` | `test-misa-sandbox` | JWT · chủ shop · env `MISA_SANDBOX_TEST_ENABLED=1` trên production | cụm thử sandbox MISA, mặc định 503 trên production |
| `/api/operations` | `operations` | JWT · quyền `operations.*` · gói mở · có gian | Trợ lý vận hành: đánh giá (chat đang ẩn) |
| `/api/koc` | `koc` | JWT · quyền `koc` · gói mở · có gian | KOC & Affiliate — đang ẩn (25/09) |
| `/api/quang-cao/tiktok` (alias `/api/ads/tiktok`) | `ads-tiktok` | JWT · quyền `ads.tiktok` · gói mở · có gian | Trợ lý quảng cáo TikTok (GMV Max) |
| `/api/quang-cao` (alias `/api/ads`) | `ads` | JWT · quyền `ads` · gói mở · có gian | Trợ lý quảng cáo Shopee / Lazada; tên đường dẫn tránh luật adblock `onrender.com/api/ads/` |
| `/api/hubsell-ads` · `/api/tiktok-ads` | `hubsell-ads`, `tiktok-ads` | JWT · chủ shop | ủy quyền app Ads Service (Shopee) / tài khoản TikTok Marketing API cho gian đã nối |
| `/api/admin` | `admin`, `admin-health`, `admin-plans`, `admin-ledger`, `admin-input-invoices` | JWT · HQ | Quản trị nền tảng: khách, gói & thuê bao, sức khỏe, sổ cái, hóa đơn đầu vào, marketing; không gác có gian |

### 🚚 Đối soát & Khiếu nại chênh lệch phí vận chuyển (`/warehouse/shipping-alerts`)

Gom các đơn bị sàn trừ phí ship **cao hơn mức đã báo** để chủ shop đòi lại tiền.

- Lưu `shippingFeeQuoted` (Shopee: sàn báo lúc đặt; TikTok: khách trả) · `shippingFeeActual` (thực tế bị trừ) · `shippingFeeDiff` (shop chịu). Giao diện in 3 cột **Được phủ** (= thực tế − shop chịu, nhất quán 3 sàn) · **Cước thực tế** · **Shop chịu**
- **Cột Nguyên nhân** (31/10/2026, `lib/shipping-diff-reason.ts` BE + FE, docs `DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md`): phân loại lúc đọc từ bản kê TikTok / sao kê Lazada / cột Order Shopee — 3 mã **khiếu nại được** (Cước thực tế cao hơn cước báo · Phụ phí vận chuyển · Chờ sao kê) và 6 mã **chính sách sàn** (Đơn hủy sau khi gửi · Khách trả hàng · Shop tự trợ giá ship · Shop chịu cước · Cước vượt mức sàn trợ · Khác). Bộ lọc mặc định **Cần đối soát**; `?reason=CLAIMABLE|POLICY|<mã>` **Theo sản phẩm + Excel** (10/11/2026, docs mục 7): Kiểm toán phí › Truy thu phí ship có góc nhìn gom theo sản phẩm trên sàn (`GET /api/finance/shipping-discrepancies/by-product`, `services/shipping-diff.ts`, `lib/shipping-diff-products.ts`) và nút Xuất Excel hai trang tính (theo đơn + theo sản phẩm) theo gian + khoảng ngày.
- Vòng đời khiếu nại `shippingDisputeStatus`: **CHO_KHIEU_NAI → DANG_KHIEU_NAI → DA_DOI_SOAT** (nút "Đổi trạng thái nhanh" chuyển sang bước kế tiếp). TikTok có bản kê thật tự về DA_DOI_SOAT (chính sách)
- 2 thẻ chỉ số: *Tổng số đơn lệch* (theo bộ lọc) · *Tổng số tiền cần đòi lại* (chỉ ca khiếu nại được; dòng phụ "Shop chịu theo chính sách sàn")
- Nút copy cạnh mã đơn và mã vận đơn (`CopyIconButton`)
- Nút **"Xuất file khiếu nại sàn"**: gom các đơn `CHO_KHIEU_NAI` theo bộ lọc gian + nguyên nhân, xuất Excel 9 cột — [Mã đơn hàng] [Mã vận đơn] [Sàn] [Gian hàng] [Nguyên nhân] [Khiếu nại được] [Phí ship đã được phủ] [Phí ship thực tế bị trừ] [Số tiền chênh lệch]

> ⚠️ **Quy ước dấu:** database lưu `shippingFeeDiff` **dương** (số tiền bị trừ thêm — đồng bộ với các trường phí khác), còn API/giao diện trả **số âm màu đỏ** theo góc nhìn "shop bị mất tiền".

## 🔌 Tích hợp TikTok Shop API (OAuth thật)

Kết nối gian hàng **TikTok Shop thật** qua App "Dịch vụ tùy chỉnh" trên Partner Center (bản API `202309`). Các sàn còn lại (Shopee/Lazada/Offline) vẫn ở chế độ giả lập.

**Cấu hình (`backend/.env`)** — điền 3 khóa lấy từ Partner Center:

```bash
TIKTOK_APP_KEY=""          # App Key
TIKTOK_APP_SECRET=""       # App Secret
TIKTOK_SERVICE_ID=""       # Service ID của app (dựng URL uỷ quyền)
TIKTOK_REDIRECT_URI="https://localhost:3000/channels/tiktok/callback"
```

**Luồng OAuth** (nút *Kết nối gian hàng* → chọn TikTok → *Tiếp tục với TikTok*):

1. FE gọi `GET /api/channels/tiktok/auth-url` → BE dựng URL trang uỷ quyền + `state` ngẫu nhiên (lưu `sessionStorage` chống CSRF).
2. Chuyển hướng sang TikTok, người bán đăng nhập & cho phép Hubsell.
3. TikTok redirect về `/channels/tiktok/callback?code=…&state=…`.
4. Trang callback đối chiếu `state` → `POST /api/channels/tiktok/callback` với `auth_code`.
5. BE đổi `auth_code` → **access/refresh token**, gọi `/authorization/202309/shops` lấy **`shop_cipher`** (bắt buộc cho mọi API sau), rồi lưu vào `Channel`.

**Cấu trúc code** (mọi thứ "khó" gom trong một module để tái dùng):

| File | Vai trò |
|---|---|
| `backend/src/integrations/tiktok/config.ts` | Đọc env, dựng URL uỷ quyền, `expireToDate`, endpoint cố định |
| `backend/src/integrations/tiktok/client.ts` | **Ký HMAC-SHA256**, đổi/refresh token, lấy shop + shop_cipher, `fetchOrders()` / `fetchSettlements()` / `fetchStatementTransactions()` (typed) |
| `backend/src/integrations/tiktok/service.ts` | Tầng nghiệp vụ có DB: `getValidAccessToken()` (tự refresh), `syncTiktokOrders()`, `syncTiktokSettlements()`, `processTiktokOrderEvent()` (webhook) |
| `backend/src/routes/channels.ts` | 4 route: `auth-url` + `callback` + `sync-orders` + `sync-settlements` (chỉ Admin) |
| `backend/src/routes/webhooks.ts` | `POST /api/webhooks/tiktok` — webhook real-time (verify chữ ký + trừ/hoàn kho) |
| `frontend/src/app/channels/tiktok/callback/page.tsx` | Trang nhận callback, đối chiếu state, gọi BE |

**Đồng bộ dữ liệu thật** (nút trên trang Kênh bán, chỉ hiện với gian TikTok đã uỷ quyền):

- **Tự refresh token** — `getValidAccessToken()` được gọi TRƯỚC mọi call API: nếu `access_token` còn <5 phút là hết hạn thì tự `refreshAccessToken()` rồi lưu token mới xuống DB; `refresh_token` hết hạn thì báo lỗi buộc uỷ quyền lại.
- **Đồng bộ đơn** — kéo đơn (mặc định 90 ngày gần nhất), phân trang qua `next_page_token`, **upsert idempotent** theo `(channelId, orderCode)` (migration thêm unique index). Map trạng thái TikTok → vòng đời Hubsell; snapshot giá vốn qua mapping SKU. *Không* trừ tồn kho khi đồng bộ lô (tránh sai kho/không idempotent).
- **Đồng bộ đối soát** — kéo `statements` (202309, quét theo cửa sổ 30 ngày `statement_time_ge/lt`, mốc cuối nới +2 ngày vì sàn bỏ bản kê mới nhất khi `lt = now`) → `statement_transactions` bản **202501** có breakdown đặt tên (revenue / shipping_cost / fee_tax) → gom theo `order_id` (+ `adjustment_order_id` cho dòng điều chỉnh) rồi GHI ĐÈ: bảng `tiktok_order_settlements` (số có dấu, mỗi cột = một trường API, tên theo Seller Center "Phân tích quyết toán") + cột gộp GĐ2 của `Order`. Đơn chưa quyết toán lấy **số ước tính của chính sàn** từ `Get Unsettled Transactions` 202507 (chỉ gửi `search_time_ge`, gửi thêm `lt` sàn báo 36009003). Nút Đồng bộ đối soát: mặc định 60 ngày, `?full=1` toàn bộ lịch sử, `?mode=estimates|settlements`.

**Webhook real-time** (`POST /api/webhooks/tiktok`, cấu hình URL trong Partner Center):

1. **Verify chữ ký** — `verifyWebhookSignature()` tính `HMAC-SHA256(app_key + rawBody, app_secret)` so khớp header `Authorization` (hằng-thời-gian). Body thô lấy từ `req.rawBody` (giữ lại ở `express.json({ verify })`) vì serialize lại là sai chữ ký. Thiếu/sai chữ ký → **401**.
2. **Nhận** sự kiện đơn hàng type 1 (đổi trạng thái) / 2 (hoàn lại bản cũ) / 3 (đổi địa chỉ) / 4 (kiện hàng) / 11 (hủy) / 12 (hoàn trả) và type 6/7 (thu hồi / hết hạn ủy quyền) — số type đối chiếu bảng Quản lý webhook trên Console 16/09; loại khác ack **200** để TikTok khỏi gửi lại.
3. **Hàng đợi bền** (16/09/2026, `integrations/tiktok/webhook-queue.ts`, bảng `tiktok_webhook_logs`): route chỉ INSERT một dòng rồi ack 200; worker nền (khởi động ở `workers/index.ts`) chạy 3 làn song song (env `TIKTOK_WEBHOOK_LANES`), cùng một đơn không chạy 2 làn, claim job bằng UPDATE có điều kiện, retry 3 lần giãn cách 30s→60s, hết lượt → FAILED + cảnh báo `InventorySyncAlert`; job PROCESSING mồ côi trả về PENDING lúc boot; unique `bodyHash` chặn bản gửi lại y nguyên. Mỗi job gọi `getOrderDetail()` lấy trạng thái **mới nhất** (không tin trạng thái trong payload) → `processTiktokOrderEvent()` **upsert đơn + tác động tồn kho** trong một transaction → `enqueueStockPush` đẩy tồn mới sang gian khác. Type 5 → `processTiktokAuthorizationEvent()` gọi lại sàn kiểm token, mất → gian DISCONNECTED.
4. **Tồn kho idempotent**: đơn đã chốt/chờ giao → trừ kho một lần (mốc `stockDeductedAt`, `decrement` nguyên tử, cho phép âm để phơi bày bán vượt kho); đơn `CANCELLED` → hoàn kho một lần (mốc `stockRestoredAt`, mirror luồng hủy đơn thủ công). Webhook đẩy lại nhiều lần cũng không trừ/hoàn double.

**Ngang hàng Shopee/Lazada (rà soát toàn cây code 16/09/2026, shop nhà and.not.or đã ủy quyền):**

- **Vòng quét tự động** (`workers/order-auto-sync.ts`): tầng nhanh quét đơn theo `update_time` 2 ngày + đơn hoàn (`tiktok/returns-sync.ts`, Return & Refund API: giải pháp hoàn, tiền hoàn, SKU trả, tracking chiều hoàn — không bịa giá) + cứu đơn giao thất bại (`tiktok/delivery-fail.ts`, tracking API, cùng hàng đợi vé `DeliveryTrackingTask` với Shopee; auto-chat ghi SKIPPED vì chưa nối chat); tầng giờ đối soát bản kê 7 ngày + sổ cái ví (`tiktok/wallet.ts`: `GET /finance/202309/withdrawals` → `TiktokWalletTxn`, số dư = cộng dồn SETTLE − WITHDRAW − PAYMENT, chủ shop Đối chiếu một lần với Seller Center; dòng rút/sàn chuyển → `WalletWithdrawal`). Không có tầng ads.
- **Sản phẩm & tồn kho**: `marketplace/adapters/tiktok-adapter.ts` (products/search, mỗi SKU một dòng, `externalId` = `productId-skuId`, tồn Σ kho, kho giữ tồn → `channelStockLocationId`); `PUSHABLE_CHANNELS` có TikTok → worker đẩy tồn gọi `inventory/update` theo kho (thiếu kho thì tra `logistics/warehouses` một lần), đối soát 6h, so khớp ở Hàng hóa.
- **Chuẩn bị hàng & in vận đơn**: `services/fulfillment/tiktok.ts` (handover_time_slots → ship package PICKUP/DROP_OFF → tracking → shipping_documents A6 PDF, xin bản gộp `SHIPPING_LABEL_AND_PACKING_SLIP` có danh sách sản phẩm như Seller Center, sàn từ chối mới lùi về tem trần), dùng chung hộp thoại/route với hai sàn kia.
- **Hạ tầng**: cron refresh token (`workers/token-refresh.ts`), dọn `tiktok_webhook_logs`, sức khỏe HQ + nhật ký webhook HQ có nguồn `tiktok`, kiểm toán phí rổ #3, tra mã vạch tự chữa lành, quét đơn hoàn kho. Log `[TikTok] Hình dạng …` in tên trường payload thật lần đầu mỗi lượt (tắt `TIKTOK_SHAPE_LOG=0`).
- **Chưa làm** (cần scope/API khác): chat & đánh giá TikTok (CSKH), Ads TikTok, affiliate theo creator (scope Affiliate), hóa đơn theo yêu cầu người mua.

**Bảo mật:** `Channel` thêm `refreshToken`, `shopCipher`, `accessTokenExpireAt`, `refreshTokenExpireAt`, `externalShopName` — **không bao giờ trả `refreshToken`/`shopCipher` ra API** (`GET /api/channels` đã lọc; chỉ phơi cờ `apiConnected`).

> ⚠️ **Chạy local:** Redirect của TikTok là **https** nên cả frontend lẫn backend phải chạy HTTPS bằng cert tự ký dùng chung — xem [🔒 Chạy HTTPS ở local](#-chạy-https-ở-local-test-oauth--webhook-tiktok). App ở trạng thái **Draft** chỉ uỷ quyền được bằng tài khoản shop test/của chính bạn.
>
> ✅ **Đã đối chiếu payload thật (16/09/2026, shop and.not.or):** bản kê 202501 khớp từng đồng với màn "Phân tích quyết toán" Seller Center (đơn 585964373854029014: hoa hồng, phí giao dịch, phí xử lý đơn 3.000đ, Voucher Xtra, GTGT 1%, TNCN 0,5%, tổng quyết toán). GTGT về dưới `vat_amount` (không phải `local_vat_amount` như docs). Tra bản kê thô theo đơn: `GET /api/admin/tiktok/settlement-raw?orderCode=` (platform admin).
>
> 🔜 **Chưa làm:** lịch tự động đồng bộ (cron) thay vì bấm tay; bóc tách chi tiết từng loại phí đối soát (hiện dồn vào `serviceFee`).

## 🛒 Tích hợp Shopee Open Platform (OAuth v2)

Kết nối gian hàng **Shopee thật** qua app "Seller In House System". Cấu trúc mirror TikTok, gói trong `backend/src/integrations/shopee/`.

**Cấu hình (`backend/.env`):**

```bash
SHOPEE_PARTNER_ID=""        # Partner ID
SHOPEE_PARTNER_KEY=""       # Partner Key (bí mật ký HMAC)
SHOPEE_ENV="sandbox"        # sandbox | production → chọn host API
SHOPEE_REDIRECT_URI="http://localhost:4000/api/auth/shopee/callback"
APP_FRONTEND_URL="https://localhost:3000"
```

**Ký chữ ký (2 kiểu, HMAC-SHA256 với `partner_key`):**
- Public API (auth/token): `base = partner_id + api_path + timestamp`
- Shop API (get_shop_info…): `base = partner_id + api_path + timestamp + access_token + shop_id`

**Luồng OAuth:**
1. FE bấm Kết nối Shopee → `GET /api/channels/shopee/auth-url` → BE ký + dựng URL `.../api/v2/shop/auth_partner`, nhét **ownerId vào `state` (JWT 10 phút)** rồi kèm vào `redirect`.
2. Người bán duyệt trên Shopee → Shopee redirect về **`GET /api/auth/shopee/callback?code=&shop_id=&state=`** (route backend công khai).
3. BE verify `state` → khôi phục ownerId → đổi `code`+`shop_id` lấy `access_token`/`refresh_token` (`/api/v2/auth/token/get`) → lấy tên gian (`get_shop_info`) → **upsert Channel** (idempotent theo `userId`+`SHOPEE`+`shop_id`) → redirect trình duyệt về `/channels?shopee=connected`.
4. `getValidShopeeAccessToken()` tự refresh access_token (<5 phút hết hạn) qua `/api/v2/auth/access_token/get`; refresh_token sống 30 ngày.

**Cấu trúc file:** `shopee/config.ts` (env + host + paths), `shopee/client.ts` (ký + token + get_shop_info), `shopee/service.ts` (state JWT + refresh + `handleShopeeCallback`).

> ⚠️ **Redirect & domain:** Shopee chỉ chấp nhận redirect thuộc **domain đã đăng ký Console** (`http://hubsell.tech`, tức cổng 80 http). Test local: map `hubsell.tech → 127.0.0.1` bằng file hosts, và đặt `SHOPEE_CALLBACK_HTTP_PORT="80"` để backend mở thêm listener HTTP cổng 80 nhận callback (server chính vẫn HTTPS :4000 phục vụ frontend — không mixed-content). Sandbox host mặc định `partner.test-stable.shopeemobile.com` (đặt `SHOPEE_API_BASE` để ghi đè nếu Console cấp host khác).
>
> 🔜 **Chưa làm:** đồng bộ đơn/đối soát Shopee (mới có OAuth + lưu token); chưa test end-to-end (cần domain hubsell.tech reachable).

## 💰 Hubsell Finance — Module tài chính chuyên sâu

**Giá vốn chuẩn kế toán:** bảng `OrderItem` lưu `costPriceAtSale` — **snapshot giá vốn tại đúng thời điểm phát sinh đơn**. Sau này chủ shop đổi giá vốn sản phẩm, báo cáo lãi/lỗ của đơn cũ vẫn chính xác tuyệt đối. (Đơn phát sinh trước khi có bảng này sẽ fallback qua `InventoryLog` × giá vốn hiện tại.)

### Phí sàn 2 giai đoạn (Tạm tính → Quyết toán)

Giải quyết bài toán "chi phí ẩn": sàn liên tục đổi biểu phí nên số tạm tính luôn lệch số thực nhận.

| Giai đoạn | Khi nào | Số liệu dùng |
|---|---|---|
| **1. Tạm tính** | Đơn Chờ xử lý / Đang giao | `platformFee` = Doanh thu × `Channel.feeRate` (mặc định Shopee 12% · TikTok 11% · Lazada 10% · Offline 0%) |
| **2. Quyết toán** | Đơn chuyển sang **Đã giao** | Bóc tách số **thực tế** sàn trả về: `fixedFee` (phí cố định) + `serviceFee` (phí dịch vụ) + `paymentFee` (phí thanh toán) − `platformSubsidy` (trợ giá) → ghi `actualPayout` (tiền thực nhận) |

Báo cáo dòng tiền **luôn ưu tiên số quyết toán**; đơn chưa quyết toán mới dùng số tạm tính. Hàm `mockSettlement()` trong `mockMarketplace.ts` mô phỏng dữ liệu đối soát — khi tích hợp API thật chỉ cần thay hàm này.

**Công thức:**
- Lợi nhuận gộp = Tổng doanh thu (đơn Đã giao) − Tổng giá vốn
- **Lợi nhuận thuần = Lợi nhuận gộp − Phí sàn − Tổng chi phí vận hành**
- Đơn lỗ = đơn Đã giao có (Doanh thu đơn − **Phí sàn** − Giá vốn đơn) ≤ 0
- Đơn chứa SKU chưa nhập giá vốn → gắn `warning: "Chưa nhập giá vốn"` (số liệu chưa đáng tin)

### Bóc tách dòng tiền 4 cột (trang Báo cáo dòng tiền)

Khu vực chỉ số đầu trang được cấu trúc thành 4 thẻ lớn, mỗi thẻ có danh sách chi tiết kèm % và **tooltip giải thích công thức** (hover vào icon ❓):

| Cột | Số lớn | Chi tiết bên dưới |
|---|---|---|
| **1. Tổng giá trị sản phẩm** | Doanh số gốc (chưa trừ gì) | Phí nền tảng · Phí tiếp thị liên kết · Voucher trợ giá của shop · Chênh lệch phí vận chuyển · Trợ giá từ sàn (khoản cộng lại) |
| **2. Doanh thu** | Sau khi trừ khoản sàn giữ lại | Hoàn thành (đã giải ngân) · Chờ xử lý (tạm tính) · Đã hủy (kèm % tỷ lệ hủy đơn) |
| **3. Chi phí** | Giá vốn + chi phí ngoài sàn | Giá vốn sản phẩm · Chi phí quảng cáo · Chi phí vận hành khác |
| **4. Lợi nhuận** | Đã trừ toàn bộ chi phí | Lợi nhuận thực tế (đơn đã quyết toán) · Lợi nhuận dự kiến (đơn đang chờ) — % là **biên lợi nhuận** |

Phạm vi tính: đơn Đã giao + Đang giao (không tính đơn đã hủy). Đơn đã quyết toán dùng phí **thực tế**, đơn đang đi đường dùng phí **tạm tính**.
Kiểm chứng: Cột 1 − Tổng khấu trừ = Cột 2 (số liệu khớp tuyệt đối).

**Bóc tách lý do đơn lỗ** (trang Cảnh báo đơn lỗ): mỗi đơn âm tiền có nhãn rõ nguyên nhân
- 🔴 **Lỗ do Giá vốn** — bán dưới giá vốn (sai từ khâu nhập hàng/định giá)
- 🟠 **Lỗ do Chi phí sàn** — bán trên giá vốn nhưng phí sàn/voucher ăn hết lãi

**Cấu hình Giá vốn** (`/finance/cost-prices`): lọc SKU theo sàn (Tất cả / Shopee / TikTok / Lazada / Offline), nhập giá vốn vào ô input — **tự động lưu khi rời ô (onBlur)** kèm toast xác nhận. SKU sàn lấy từ bảng liên kết `ProductMapping`; sản phẩm chưa liên kết sàn nào được xếp vào nhóm Offline.

**Bộ lọc nâng cao** (dành cho shop hàng nghìn SKU): ô tìm kiếm real-time theo tên sản phẩm / mã SKU / tên phân loại — **bỏ dấu tiếng Việt** (gõ "ao thun" ra "Áo thun") kèm nút ✕ xoá nhanh; dropdown lọc trạng thái giá vốn (Tất cả / Chưa nhập / Đã nhập); bộ đếm "Hiển thị X/Y SKU". Lọc chạy client-side nên kết quả hiện ngay khi đang gõ. Khi lọc "Chưa nhập giá vốn" mà không còn SKU nào thiếu → hiện màn hình chúc mừng thay cho bảng.

**Đồng bộ sản phẩm từ sàn:** nút **"Đồng bộ từ sàn"** (góc phải thanh lọc) gọi `POST /api/finance/sync-products` để quét danh mục sản phẩm (SKU, tên biến thể, giá bán, ảnh) từ mọi gian hàng đang ACTIVE rồi **upsert**:
- SKU sàn chưa có → tạo Product mới (giá vốn = 0 để chờ nhập) + tạo liên kết
- SKU sàn đã có → cập nhật tên hiển thị / ảnh
- **Không bao giờ ghi đè `costPrice`** (dữ liệu chủ shop tự nhập). Chạy lại nhiều lần không tạo bản ghi trùng.

Nhờ vậy chủ shop vừa đăng sản phẩm mới lên sàn là bấm quét về nhập giá vốn ngay, không cần chờ phát sinh đơn hàng.

**Chi phí vận hành** phân loại 2 chiều: `type` (FIXED cố định / VARIABLE biến đổi) và `category` (Mặt bằng, Nhân viên, Đóng gói, Quảng cáo, Khác). Chi phí **VARIABLE** còn có thể gắn vào 1 mã SKU cụ thể qua `appliedSku` (tiền Ads, book KOC…) — khi thêm chi phí chọn "Biến đổi" thì giao diện hiện thêm ô chọn SKU.

### 📦 Báo cáo Lời/Lỗ theo sản phẩm (SKU P&L)

Bảng nằm dưới lưới 4 cột ở `/finance/analytics`, cho biết mã nào là "gà đẻ trứng vàng", mã nào đang gánh lỗ.

Cột: Ảnh + Tên SKU · Đã bán · Doanh thu thuần · Giá vốn · **Phí sàn & ship** · **Chi phí marketing** · Lợi nhuận · Biên LN %. Sắp xếp **lợi nhuận giảm dần**, mã lãi cao nhất gắn 👑.

**Nguyên tắc phân bổ chi phí:**
| Loại chi phí | Cách xử lý |
|---|---|
| Giá vốn | Lấy trực tiếp từ `OrderItem.costPriceAtSale` (snapshot lúc bán) |
| Phí sàn & ship của đơn | **Phân bổ** cho từng SKU theo tỷ trọng doanh thu dòng hàng trong đơn |
| Chi phí **VARIABLE** có `appliedSku` | Cộng thẳng vào đúng SKU đó |
| Chi phí **FIXED** | **Không** phân bổ vào SKU — trừ vào lợi nhuận cuối cùng toàn shop |

Cuối bảng có phần đối chiếu: *Tổng LN các SKU − Chi phí cố định = Lợi nhuận cuối cùng của shop*. SKU đã bán mà chưa nhập giá vốn được gắn nhãn vàng cảnh báo (số liệu chưa đáng tin).

**Onboarding Guard:** mọi API dữ liệu (products, orders, dashboard, analytics, expenses, inventory, mappings) đi qua middleware `requireChannel` — nếu shop **chưa kết nối gian hàng nào** → trả `409 { code: "NO_CHANNEL" }`. Frontend bắt mã này để hiện màn hình Onboarding chặn toàn bộ cho đến khi kết nối ít nhất 1 kênh. `GET /api/auth/me` trả kèm `hasChannels`.
| POST | `/api/auth/staff` | Chủ shop tạo tài khoản Nhân viên (dùng chung dữ liệu shop) | 🔒 Chỉ Admin |

## 🔠 Quy chuẩn giao diện — Responsive Typography

Toàn bộ cỡ chữ của Hubsell được khai báo tập trung tại **`frontend/src/lib/typography.ts`**. Sửa 1 file này = đổi cỡ chữ toàn hệ thống.

| Hằng số | Dùng cho | Laptop | PC lớn (≥1536px) |
|---|---|---|---|
| `TEXT_BODY` | Số liệu / nội dung trong bảng | 14px | 16px |
| `TEXT_SUB` | Dòng phụ xếp chồng dưới số liệu | 11px | 13px |
| `TEXT_TABLE_HEAD` | Tiêu đề cột (semibold, giãn chữ) | 12px | 14px |
| `TEXT_CARD_TITLE` | Tiêu đề thẻ chỉ số (IN HOA) | 12px | 14px |
| `TEXT_BIG_NUMBER` | Số lớn trên dashboard (bold) | 20px | 24px |
| `CELL_PADDING` | Khoảng đệm ô bảng | `py-3` | `py-4` |

**Cách áp dụng — ở tầng component gốc, không rải class khắp nơi.** `ui/table.tsx` đã gắn sẵn `TEXT_TABLE_HEAD`/`TEXT_BODY`/`CELL_PADDING` vào `TableHead` và `TableCell`, nên **mọi bảng trong app tự động ăn theo**: Đơn hàng, Sản phẩm, Kênh bán, Nhân viên, Mapping, Chi phí vận hành, Cấu hình giá vốn, Đơn lỗ, Chênh lệch ship, SKU P&L. Tương tự với `ui/input.tsx`, `ui/native-select.tsx` (form + ô tìm SKU), `dashboard/stat-card.tsx`, `finance/breakdown-card.tsx`, `finance/hint-icon.tsx`, `finance/sku-combobox.tsx`.

⚠️ **Khi viết bảng mới: đừng đặt `text-sm`/`text-base` vào `TableCell`/`TableHead`** — class đặt tại chỗ sẽ lấn át quy chuẩn và làm bảng đó lệch cỡ so với phần còn lại.

Breakpoint dùng là **`2xl` (≥1536px)** chứ không phải `md` (≥768px): laptop phổ biến 1366–1440px đã vượt `md` từ lâu, nếu dùng `md` thì laptop sẽ nhảy lên 16px và mất đi độ gọn gàng mong muốn.

## 🏭 Phân hệ Quản lý Kho

Menu nhóm gồm **Sản phẩm** (`/products`) và **Đối soát đơn hoàn** (`/warehouse/returns`). Đường dẫn `/products` giữ nguyên — nhóm chỉ là gom ở tầng menu.

**Luồng nạp hàng từ sàn về kho:**
```
Kênh bán        → kết nối gian hàng, lấy token
Sản phẩm        → "Đồng bộ từ sàn": quét danh mục sàn, TỰ TẠO sản phẩm gốc + mapping
Liên kết SP     → nối tay SKU sàn ↔ sản phẩm gốc khi đồng bộ chưa khớp
Cấu hình Giá vốn→ nhập giá vốn (cũng có nút Đồng bộ để dùng tại chỗ)
```

Nút "Đồng bộ từ sàn" dùng chung `components/products/sync-products-button.tsx`, xuất hiện ở **cả hai** trang Sản phẩm và Cấu hình Giá vốn. Sửa hành vi thì sửa một chỗ.

## 📦 Trung tâm Xử lý Đơn hàng (`/orders`)

Gom đơn từ mọi sàn về một màn hình để lọc, duyệt và in phiếu hàng loạt.

**6 tab theo vòng đời đơn** — Tất cả · Chờ xử lý · **Đã xử lý** · Đang giao · Đã giao thành công · Đơn hủy/Hoàn trả, mỗi tab kèm badge số lượng.

**Quy trình kho tách làm 2 bước** (enum `ShippingStatus`):
```
PENDING --[Xác nhận & chuẩn bị]--> PROCESSED --[Bàn giao]--> SHIPPING --> DELIVERED
                                       ↑ in phiếu ở bước này
```
Tách đôi vì thực tế shop gói hàng buổi sáng nhưng shipper chiều mới tới lấy — gộp một bước thì hàng còn trong kho đã bị hiển thị là đang trên đường giao.

**Lọc theo loại đơn** — *Đơn 1 sản phẩm* / *Đơn nhiều sản phẩm*, để kho gói đơn dễ trước, đơn khó sau. Dựa trên cột `Order.itemCount` lưu sẵn (Prisma không lọc được theo số lượng bản ghi con). Đơn cũ chưa ghi chi tiết dòng hàng có `itemCount = 0` nên **cố ý không rơi vào nhóm nào**.

⚠️ **In phiếu phải đánh dấu SAU khi cửa sổ in mở thành công.** `/bulk/labels` chỉ đọc, `/bulk/mark-printed` mới ghi. Gộp hai việc vào một endpoint là lúc trình duyệt chặn pop-up, đơn bị ghi "đã in" mà chẳng có tờ phiếu nào ra giấy — đơn rơi khỏi nhóm "Chưa in" nên kho bỏ sót, không có dấu hiệu nào để phát hiện ngoài việc thiếu hàng lúc giao.

**Chống in trùng & đóng gói lặp:** trong tab "Đã xử lý" có 4 bộ lọc con kèm số đếm — *Tất cả / Chưa in phiếu / Đang đóng gói / Đã đóng gói*. In phiếu xong đơn tự rơi sang nhóm "Đang đóng gói" và bảng gắn nhãn, trỏ chuột thấy giờ in, nên người sau không in lại đơn người trước đang gói. In lại vẫn được nhưng **giữ nguyên mốc lần đầu** — cái shop cần biết là phiếu đã ra giấy từ lúc nào, không phải lần in gần nhất.

**Lưu vận đơn đã in 60 ngày (06/11/2026):** nút "Lưu vận đơn" trên trang Đơn hàng mở hộp gạt bật / tắt từng gian (`Channel.labelArchiveEnabledAt`); gian bật thì mỗi lượt in vận đơn được xếp hàng chép vào Supabase Storage (bucket riêng tư `order-labels`, hàng chờ nhỏ giọt trong tiến trình web, không ghi bảng nào), giữ 60 ngày rồi cron `log-cleanup` xóa theo thư mục ngày. Đơn hãng đã lấy kiện (sàn không trả phiếu nữa) có nút "In lại phiếu" → `GET /api/orders/:id/saved-label`. Miễn phí cho mọi chủ shop, từng gian mặc định tắt; chỗ chặn duy nhất: `labelArchiveAllowed` (env `LABEL_ARCHIVE_OWNERS`). Chi tiết: [docs/LUU-VAN-DON-DA-IN.md](docs/LUU-VAN-DON-DA-IN.md).

**Tự chuẩn bị hàng theo gian (04/11/2026):** nút "Tự chuẩn bị hàng" trên trang Đơn hàng (tab Tất cả / Chờ xử lý) mở hộp bật / tắt từng gian; bật là worker tự chạy mẻ Chuẩn bị hàng cho đơn Chờ xử lý đã thanh toán của gian mỗi 30 phút (bỏ qua hỏa tốc, khách xin hủy, đơn người đang bấm), đơn sang Đã xử lý · Chưa in phiếu, việc in vẫn do shop. Đơn sàn từ chối được gắn nhãn + chuông để làm tay. Thiết kế ở [docs/TU-CHUAN-BI-HANG.md](docs/TU-CHUAN-BI-HANG.md).

⚠️ **Thêm trạng thái mới phải rà lại `finance.ts`** — "Tiền chờ về" lọc theo `shippingStatus in [PENDING, PROCESSED, SHIPPING]`. Bỏ sót một trạng thái là cả nhóm đơn đó biến mất khỏi báo cáo dòng tiền mà không có dấu hiệu gì.

**Tìm kiếm & lọc** — ô tìm đa năng (mã đơn, tên khách, SĐT, mã vận đơn; SĐT tự bỏ dấu cách nên `0901 234 567` khớp `0901234567`) + lọc theo **Sàn** và **Đơn vị vận chuyển**.

**Xử lý hàng loạt** — tích chọn đơn → thanh nổi ở đáy màn hình:
- *Xác nhận chuẩn bị hàng loạt*: Chờ xử lý → Đang giao, ghi `packedAt`. Bỏ qua có chọn lọc kèm lý do từng đơn, không fail cả mẻ.
- *In phiếu giao hàng*: dựng phiếu A5, mỗi đơn một trang, bấm một lần in cả xấp (hoặc lưu PDF).

⚠️ **Hai giới hạn do chưa có tích hợp sàn thật:**
- Phiếu giao hàng là **do Hubsell tự dựng**, không phải vận đơn chính thức của Shopee/TikTok. Muốn phiếu chính chủ phải có API thật kèm quyền in vận đơn.
- "Xác nhận chuẩn bị" mới chỉ đổi trạng thái trong Hubsell, **chưa gọi ngược lên sàn**. Chỗ nối API thật đã đánh dấu sẵn trong `POST /api/orders/bulk/confirm`.

**Bảng đơn — 4 lớp nền phân biệt:** trắng → sọc `muted/40` → rê chuột `primary/10` → đang chọn `primary/15` + vạch màu 3px bên trái.

⚠️ **Đừng dùng `bg-accent` làm màu hover** trong dự án này: token `accent` trùng đúng giá trị với `muted` (cùng `oklch 0.97`), nên hover sẽ gần như vô hình trên dòng sọc.

**Phân trang:** dropdown 20 / 50 / 100 đơn/trang ở chân bảng (trần backend 100). Khối phân trang luôn hiện kể cả khi chỉ có một trang, nếu không thì không có chỗ nào đổi cỡ trang.

**Cụm sản phẩm:** đơn nhiều SKU chỉ hiện dòng đầu kèm thumbnail, phần còn lại gấp sau nút "+N sản phẩm khác" để chiều cao các dòng gần bằng nhau.

### 🔄 Hàng hoàn về kho (RTS)

**Phân vai giữa hai trang — đừng làm lẫn:**
| Trang | Vai trò |
|---|---|
| `/warehouse/returns` (Quản lý Kho) | **Mọi hành động vật lý**: quét mã, xác nhận nhận hàng, cộng kho, đối soát quá hạn |
| `/orders` → tab Hủy/Hoàn | **Chỉ theo dõi**: badge trạng thái + bộ lọc, không thao tác |

**Đối soát quá hạn:** đếm ngày từ `Order.returnRequestedAt` (mốc sàn báo hoàn). Dưới 7 ngày = bình thường · 7–13 ngày = cảnh báo · **từ 14 ngày = "Chưa về tay"**, dòng nhuộm nền hồng, làm căn cứ khiếu nại bưu cục.

⚠️ **Đơn không có `returnRequestedAt` hiển thị "Chưa rõ", không bị tính quá hạn.** Cố ý không lấy `createdAt` lấp chỗ trống — số ngày chờ là căn cứ đòi tiền bưu cục, bịa mốc ra là đi khiếu nại bằng số liệu sai.

⚠️ **`routes/warehouse.ts` KHÔNG có endpoint cộng kho** và không được thêm. Nhận hàng vẫn gọi `POST /api/orders/:id/return`.

**Vòng đời một đơn hoàn:**
```
AWAITING ──quét, hàng nguyên vẹn──▶ RECEIVED_INTACT   (cộng lại tồn kho)
    └────quét, hàng hỏng/mất──────▶ DAMAGED
                                      ├─khiếu nại thắng─▶ CLAIM_SETTLED (Đã đền bù)
                                      └─khiếu nại thua──▶ WRITTEN_OFF   (Hao hụt)
```
**Nhập kho lại đơn đang báo hỏng (03/12/2026, `064ffcda`):** `DAMAGED ──▶ RECEIVED_INTACT` khi kho báo hỏng nhầm / hàng kiểm lại vẫn bán được — `POST /api/orders/returns/bulk-inbound` với `from: "DAMAGED"` (cộng tồn một lần qua chốt `stockRestoredAt`, gỡ `returnDamagedAt`, nối ghi chú); chốt hỏng hàng loạt không đền bù: `POST /api/warehouse/returns/bulk-write-off`. Hai lối này hiện chỉ app mobile gọi (Kho › Đơn hoàn có ô tích + thanh thao tác) — chi tiết [docs/MOBILE-KHO-DON-HOAN-XU-LY-TREN-APP.md](docs/MOBILE-KHO-DON-HOAN-XU-LY-TREN-APP.md).

⚠️ **CLAIM_SETTLED và WRITTEN_OFF đều KHÔNG cộng tồn kho.** Hàng hỏng/mất được đền bằng **tiền**, không quay lại kệ — cộng kho ở đây là tạo hàng ma.

**Tiền đền bù:** `Order.compensationAmount` — chỉ > 0 khi `CLAIM_SETTLED`, `WRITTEN_OFF` luôn 0. Backend **chặn** chốt "đã được đền bù" mà không nhập số tiền: một đơn thắng kiện mang 0 đồng nhìn như đòi được nhưng tiền về bằng không, module Tài chính đọc vào sẽ hiểu sai. `GET /returns` trả kèm `totalCompensated` để Tài chính hạch toán sau.

**Lọc & phân trang (13/11/2026):** hai bộ lọc độc lập + ô lọc đơn vị vận chuyển (23/12/2026) + dropdown lọc theo sàn + lọc ngày sàn báo hoàn + phân trang 20/50/100.
- **Các thẻ số to = bộ lọc tình trạng kho** (bấm để lọc, bấm lại để bỏ): Chờ hàng về · Đã nhận · chờ nhập kho · Quá 14 ngày chưa về (`status=OVERDUE`) · Hàng hỏng · khiếu nại sàn (`status=ISSUES`) · Đã nhập kho. Không còn hàng tab tình trạng — đừng dựng lại.
- **Hàng chip = bộ lọc Trạng thái vận chuyển** (`ship=`): Hoàn thành công · Đang hoàn về · Chờ khách gửi hàng · Giao thất bại · Chưa có tin từ hãng; số trên chip (`shippingCounts`) đếm trong thẻ đang chọn.
- **Cột Trạng thái vận chuyển:** `lib/return-shipping.ts` tính từ cột `Order` có sẵn; riêng kiện giao thất bại đang chờ về hỏi hành trình hãng theo lô 10 đơn của trang đang xem (`POST /api/warehouse/returns/carrier-status` → `services/order-tracking.ts`, 1 call sàn / đơn, đệm 10 phút). Hãng báo đã trả kiện thì ghi một lần vào `Order.returnCarrierReturnedAt` (26/11/2026): đơn sang nhóm "Hoàn thành công" của bộ lọc và không bị hỏi sàn nữa; kiện chưa ai mở xem thì chưa có mốc (không quét nền). App mobile (Kho › Đơn hoàn) dùng cùng luật, gọi nhóm này là "Ship báo đã hoàn".
- **Ô lọc hãng CHIỀU HOÀN (24/12/2026, `returnCarrier=`):** kiện khách trả hay đi hãng khác hãng chiều giao (TikTok giao J&T, kiện trả đi Viettel Post) → ô lọc thứ hai, cùng bộ giá trị và cùng luật số đếm (`returnCarrierCounts`) với ô chiều đi; hai ô chồng lên nhau được. Hãng chiều hoàn = `Order.returnCarrier` (lượt quét đơn hoàn ghi cùng mã vận đơn hoàn: tên hãng sàn trả, không có thì theo dạng mã), kiện giao thất bại quay đầu = hãng chiều đi (`effectiveReturnCarrier` trong `lib/return-carrier.ts`). Đơn cũ điền bù bằng `backend/scripts/carrier-backfill.ts`. Chi tiết + số thật: `docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md` mục 23.
- **Ô lọc đơn vị vận chuyển (23/12/2026, `carrier=`):** một mã `Carrier` hoặc `NONE` (đơn chưa rõ hãng). Chọn hãng là thu hẹp CẢ TRANG như lọc gian — thẻ, chip, danh sách cùng theo hãng; số cạnh từng hãng (`carrierCounts`) = số dòng bảng hiện khi bấm hãng đó. Không thêm câu truy vấn: thêm chiều hãng vào câu gom theo tình trạng + lượt đọc đơn Chờ hàng về rồi cộng ô (`lib/return-carrier.ts`, test `routes/__tests__/warehouse-returns-carrier-db.test.ts`). Ô lọc dùng chung với màn Đơn hàng: `components/shared/carrier-filter.tsx`.
- **Sắp xếp:** mũi tên nền tròn ở tiêu đề cột Thời gian chờ — đỏ = ngày cũ → mới (mặc định), xanh = mới trước (`sort=newest`).
- Web: `components/warehouse/returns-filters.tsx` (thẻ, chip, mũi tên, ô lọc hãng) + `return-shipping-cell.tsx` (ô + hook hỏi hãng); trang chỉ giữ state. Chi tiết: `docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md` mục 12–15, 22.

⚠️ **Điều kiện lọc `returnShippingWhere` là bản SQL của hàm thuần `returnShippingFilterOf`** (cột trên web dùng hàm thuần). Sửa một bên phải sửa bên kia; `lib/__tests__/return-shipping-filter-db.test.ts` so hai bên trên Postgres thật.

**Đồng bộ từ sàn:** `POST /api/warehouse/returns/sync` — user có gian THẬT thì gọi API sàn thật: đồng bộ đơn theo trục **biến động** (`update_time` Shopee / `update_after` Lazada) 2 ngày gần nhất, upsert tự gắn cờ AWAITING + `returnRequestedAt` cho đơn sàn báo hoàn; nút chỉ là "quét ngay khỏi đợi nhịp" vì **worker nền 10'/lần cũng quét đúng trục update này** (từ 09/08 — trục `create_time` cũ bỏ sót đơn cũ vừa báo hoàn, phải đồng bộ tay). Tài khoản demo (không gian thật) giữ bản giả lập: bốc vài đơn đang giao rải mốc 2/9/17 ngày.

#### Chi tiết thao tác

**Quét mã nhận hoàn:** ô nhập tự lấy tiêu điểm, bắn máy quét barcode/2D vào là tra ngay. Máy quét hoạt động như bàn phím (gõ chuỗi + Enter) nên **một ô input xử lý được cả mã sọc lẫn mã QR**, không cần thư viện. Nút *Bật camera quét mã* dùng `html5-qrcode` (import động, chỉ tải khi bấm) cho webcam/điện thoại — cần **HTTPS hoặc localhost**, mở qua IP nội bộ bằng http:// sẽ bị trình duyệt chặn.

**Hai nhánh xử lý:**
| Chọn | Tồn kho | Trạng thái |
|---|---|---|
| Hàng nguyên vẹn | **Cộng ngược** từng SKU + ghi InventoryLog | `RECEIVED_INTACT` |
| Hư hỏng / Mất / Tráo | **Không cộng** | `DAMAGED` → badge "Chờ khiếu nại sàn" |

⚠️⚠️ **`Order.stockRestoredAt` là chốt chặn cộng kho trùng — đừng bỏ qua khi viết luồng mới đụng tới tồn kho.** Huỷ đơn đã cộng kho sẵn; nếu luồng nhận hoàn cộng thêm lần nữa thì kho phình ảo, shop bán ra hàng không có thật. Mọi đường cộng kho phải kiểm tra mốc này trước.

⚠️ **`lookup` không đoán bừa:** mã khớp nhiều đơn thì trả `409` kèm danh sách, không tự lấy đơn đầu tiên — quét nhầm là cộng kho nhầm sản phẩm.

⚠️ **Chưa có lọc theo Kho hàng** — Hubsell chưa có khái niệm kho (mỗi sản phẩm một con số tồn duy nhất). Sẽ làm thành module đa kho riêng để không chồng chéo logic tồn kho.

## 💵 Nhập giá vốn hàng loạt (`/finance/cost-prices`)

| Tính năng | Cách dùng |
|---|---|
| **Tự định dạng số** | Gõ `52000` hiện ngay `52.000`. Dùng `<CurrencyInput>` — **đừng dùng `<input type="number">` cho tiền**: không hiện được dấu phân tách, lại dính lỗi lăn chuột làm đổi giá trị rồi tự lưu. |
| **Xuất Excel** | Xuất đúng những dòng **đang lọc**. Mẹo: lọc "Chưa nhập giá vốn" rồi xuất → file chỉ chứa mã còn thiếu. |
| **Nhập Excel** | Đọc `Mã SKU` + `Giá vốn`, tùy chọn `Gian hàng` (+ `Kênh bán` khi 2 gian trùng tên). Có gian → chỉ gian đó; trống → mọi gian có mã + giá mặc định ở kho (luật ở `lib/cost-import.ts`). Ô đã đúng giá thì bỏ qua. Tự bỏ dấu chấm người dùng gõ (`1.234.000` → `1234000`). Dòng lỗi báo rõ số dòng, không chặn dòng hợp lệ. |
| **Tìm mã** | Gõ mã hoặc tên. Gian lớn tìm ở DB (`lib/sku-catalog-page.ts`): trùng đúng mã → bắt đầu bằng → chứa → tên; tìm cả mã kho; dòng mẫu hiện mã khớp, ít mã thì tự mở. Ra 0 mà bộ lọc đang che thì nói rõ kèm nút xem. |
| **Áp giá cho tất cả mã vừa tìm** | Dải dưới ô tìm (`components/finance/cost-search-apply.tsx`): máy chủ tự tính theo từ khóa + bộ lọc, mặc định chỉ điền ô trống, ghi đè phải tick, chỉ dòng khớp mã, hộp xác nhận ghi giá cũ → mới. Số lệch với lúc xác nhận thì không ghi (409). |
| **Bảng phân cấp** | Mỗi mẫu hàng gộp thành 1 dòng cha có mũi tên xổ ra các phân loại con (size M/L/XL). Dòng cha có ô "Nhập cho tất cả" — gõ một lần, áp cho toàn bộ phân loại. |

⚠️ **Giá vốn theo GIAN (từ 11/10/2026).** Giá hiệu lực của một SKU sàn = giá riêng của gian (`ChannelProduct.costPrice` > 0), không có thì giá MẶC ĐỊNH của sản phẩm kho đã nối (`Product.costPrice`). Kho chỉ quản số lượng. Một nguồn quy tắc: `effectiveSkuCost` trong `backend/src/lib/cost-price.ts`. Mọi ô ở trang này ghi giá riêng của đúng gian đó; xoá trống ô của SKU đã nối kho = về theo giá kho. Trang có ô lọc "Gian hàng"; tab Mapping có ô chọn gian — gộp, đề xuất, áp giá chỉ trong các gian đã chọn.

**Phân cấp chỉ ở tầng hiển thị.** Giá vốn vẫn lưu riêng cho từng SKU con, nên SKU P&L và Cảnh báo đơn lỗ vẫn lấy đúng số của từng phân loại — không gộp, không tính trung bình. Mẫu chỉ có một mã thì hiển thị phẳng như cũ, không bọc thêm tầng.

⚠️ **Trang này gọi `load()` sau mỗi lần lưu.** Đừng tháo bảng ra khi `loading` — component mất trạng thái thì mọi nhóm đang xổ sẽ tự thu lại, gõ giá xong là nhóm sập xuống. Dùng `<Refreshing>` để giữ bảng và chỉ làm mờ.

⚠️ **Không có trường "mẫu gốc" trong CSDL.** Size M/L/XL là các sản phẩm riêng biệt, phân loại nằm trong *tên*. `lib/variant-group.ts` suy ra mẫu gốc bằng cách cắt đuôi tên (`"Áo thun nam size M"` → `"Áo thun nam"`). Đây là **suy đoán**, nên nó chỉ dùng để gợi ý và luôn bắt xác nhận trước khi ghi — đoán sai thì cùng lắm nút không hiện, không bao giờ âm thầm sửa nhầm.

## 📅 Bộ lọc khoảng thời gian `<DateRangePicker>`

Mọi trang báo cáo đều có bộ chọn ngày ở góc phải trên, cạnh nút Làm mới. Dùng chung một component và một quy ước query param, nên module đối soát mới sau này chỉ cần cắm vào là chạy.

**Quy ước API:** mọi endpoint báo cáo nhận `?from=yyyy-mm-dd&to=yyyy-mm-dd`. Backend dùng `parseDateRange(req.query)` (`backend/src/lib/date-range.ts`) — trả `undefined` khi không lọc, truyền thẳng vào Prisma `where: { createdAt: range }`. Đơn hàng lọc theo `createdAt`, chi phí theo `expenseDate`.

**Ba cái bẫy đã xử lý sẵn** (đừng tự viết lại logic ngày):
- `to` phải lấy đến **23:59:59.999**, cắt ở 00:00 là mất trọn ngày cuối.
- Frontend dùng `toDateKey()` theo lịch địa phương, **không dùng `toISOString()`** — ở múi giờ Việt Nam (UTC+7) sẽ lùi mất một ngày.
- Ngày không tồn tại (`2026-02-31`) bị chặn, vì JS tự nhảy sang tháng sau thay vì báo lỗi.

**Thêm bộ lọc cho trang mới:**
```tsx
const [range, setRange] = useState<DateRange>(defaultRange);   // mặc định 30 ngày qua
<DateRangePicker value={range} onChange={setRange} disabled={loading} />
<Refreshing active={loading}>…khối số liệu…</Refreshing>
```
Nhớ thêm `range` vào mảng phụ thuộc của `useCallback` để đổi ngày là tự tải lại.

`<Refreshing>` làm mờ vùng số liệu trong lúc tính lại, nhưng **chỉ khi tải quá 150ms** — máy chủ nội bộ trả lời ~100ms, mờ ngay lập tức sẽ thành cái nháy khó chịu. Giữ số cũ mờ đi thay vì dựng khung xương (skeleton) để mắt không mất điểm bám.

⚠️ Khối **"Hiện trạng shop"** trên trang Tổng quan cố ý **không** theo bộ lọc — "Sản phẩm: 17" hay "Kênh bán: 4" là trạng thái hiện tại, cắt theo khoảng thời gian sẽ vô nghĩa. Giao diện có ghi rõ điều này để không gây hiểu nhầm.

## 🎴 Quy chuẩn giao diện — Thẻ chỉ số `<DashboardCard>`

Mọi khối số liệu trên mọi trang đều dùng chung **`frontend/src/components/dashboard/dashboard-card.tsx`**. Không viết thẻ số liệu bằng tay nữa.

### ⚠️ Triết lý: sạch sẽ trước, trang trí sau

Đây là màn hình tài chính, không phải trang marketing. Chủ shop nhìn vào để ra quyết định, nên **ưu tiên khoảng trống và con số rõ ràng**.

> **KHÔNG dùng thanh ngang (progress bar) ở các dòng chỉ số.** Đã thử và loại bỏ: một rừng vạch màu dưới mỗi dòng làm mắt bị nhiễu và hạ thấp tính chuyên nghiệp của ERP. Tỷ lệ % hiển thị bằng **text thuần** là đủ. Component không còn prop nào để chèn thanh ngang vào thẻ.

**Phân cấp chỉ bằng 3 công cụ:**

1. **Màu chữ của số** — nghiêm ngặt 3 trạng thái, không tô màu trang trí:
   | Loại số liệu | Màu |
   |---|---|
   | Tiền vào / lãi | xanh lá `emerald-600` |
   | Tiền ra / chi phí / lỗ | đỏ sắc nét `rose-600` (không dùng 700 sẫm xỉn) |
   | Trung tính (số lượng, tham chiếu) | đen/xám mặc định |
2. **Khối nền của icon** — được phép nhiều màu (44px→48px, bo góc, nền đặc) để nhận diện loại chỉ số bằng liếc mắt.
3. **Nền + viền của cả thẻ** (`featured`) — **chỉ** cho khối Lợi nhuận và thẻ cảnh báo tiền bạc cốt lõi. Lãi → `bg-emerald-50/40`; lỗ → `bg-rose-50/40` + viền đỏ nhạt. Dùng tràn lan sẽ mất tác dụng cảnh báo, nên component chặn sẵn: chỉ tone `positive`/`negative` mới phủ được nền.

| Trang | Thẻ được phủ nền |
|---|---|
| Tổng quan | Lợi nhuận thuần |
| Báo cáo dòng tiền | Lợi nhuận |
| Cảnh báo đơn lỗ | Tổng tiền lỗ |
| Đối soát phí ship | Tổng tiền cần đòi lại |
| Chi phí vận hành | *(không có — không phải khối lợi nhuận)* |

**Sắc thái (`tone`) thay cho màu tự do** — `neutral` · `info` · `positive` · `negative` · `warning` · `accent`. Dùng `toneBySign(value)` cho chỉ số có thể lãi hoặc lỗ.

Số tổng dùng `TEXT_HERO_NUMBER` (24px→30px, extrabold). Các lớp bọc tiện dụng: `<StatCard>` cho thẻ chỉ có tiêu đề + số; `<BreakdownCard>` cho thẻ có bóc tách chi tiết từ API.

## Phân quyền (RBAC)

| Vai trò | Được phép | Bị chặn |
|---|---|---|
| **ADMIN** (Chủ shop) | Toàn quyền tất cả tính năng | — |
| **STAFF** (Nhân viên) | Đơn hàng, Sản phẩm & Kho, xem danh sách kênh (không thấy token) | Tổng quan/Báo cáo tài chính, Cấu hình kênh, Mapping, Nhân viên — hiện "Bạn không có quyền truy cập" (chặn cả UI lẫn API 403) |

**Phân quyền theo Gian hàng (Multi-store):** Admin có thể giới hạn mỗi STAFF chỉ được xem & xử lý đơn của một số kênh nhất định (bảng `StaffChannel`). Không gán kênh nào = xem tất cả (mặc định). Nhân viên bị giới hạn: danh sách kênh + đơn hàng chỉ hiện kênh được gán; sửa đơn của kênh ngoài phạm vi → `403`.

Đăng ký tài khoản mới = ADMIN của shop riêng. Admin tạo nhân viên qua `POST /api/auth/staff`.

Mọi API dữ liệu đều lọc theo user đang đăng nhập (mỗi tài khoản chỉ thấy dữ liệu của mình).

## Chạy dự án

**Cách dễ nhất:** bấm đúp `start-backend.bat`, rồi `start-frontend.bat`, sau đó mở trình duyệt vào `http://localhost:3000`.

Tài khoản dùng thử:
- Chủ shop (Admin): `admin@hubsell.vn` / `hubsell123`
- Nhân viên (Staff): `staff@hubsell.vn` / `staff123`

**Bằng dòng lệnh:**

```bash
# Backend
cd backend
npm install
npx prisma migrate dev   # tạo/cập nhật bảng trong DB
npm run db:seed          # (tuỳ chọn) nạp dữ liệu mẫu — XOÁ dữ liệu cũ!
npm run dev              # http://localhost:4000

# Frontend
cd frontend
npm install
npm run dev              # http://localhost:3000
```

### 🔒 Chạy HTTPS ở local (test OAuth / webhook TikTok)

Redirect URL của TikTok là **https**; hơn nữa trang callback https gọi API — nếu API còn http sẽ bị chặn **mixed-content**. Nên chạy **cả frontend và backend qua HTTPS** dùng chung một cert tự ký.

**Cách nhanh nhất — MỘT lệnh** (tự tắt tiến trình cũ ở cổng 4000/3000, tạo cert nếu thiếu, boot cả hai HTTPS, phơi tunnel nếu có, in link):

```bash
bash scripts/dev-https.sh          # hoặc double-click start-https.bat (cần Git Bash)
```

Kết thúc bằng `Ctrl+C` để tắt tất cả. Bỏ tunnel: `NO_TUNNEL=1 bash scripts/dev-https.sh`.

**Cách thủ công (từng phần):**

```bash
# 1) Tạo cert tự ký cho localhost (chỉ cần chạy MỘT LẦN — cần OpenSSL/Git Bash)
bash scripts/gen-certs.sh          # sinh certs/localhost-key.pem + certs/localhost.pem

# 2) Backend — HTTPS bật sẵn (SSL_KEY_FILE/SSL_CERT_FILE trong backend/.env)
cd backend && npm run dev          # → https://localhost:4000

# 3) Frontend — HTTPS dùng chung cert (NEXT_PUBLIC_API_URL đã trỏ https)
cd frontend && npm run dev:https    # → https://localhost:3000
```

- **Tin cert tự ký (bắt buộc):** mở `https://localhost:4000/health` và `https://localhost:3000` mỗi cái một lần, bấm "vẫn tiếp tục" để trình duyệt chấp nhận cert cho từng cổng — nếu không, fetch cross-origin sẽ bị chặn.
- **Quay lại HTTP thuần:** bỏ 2 dòng `SSL_*` trong `backend/.env` và đổi `NEXT_PUBLIC_API_URL=http://localhost:4000`, chạy `npm run dev` như thường. Backend tự nhận biết: có cert → HTTPS, không có → HTTP.
- **Webhook thật cần tunnel:** TikTok gọi `/api/webhooks/tiktok` từ máy chủ của họ nên **không tới được `localhost`**. `dev-https.sh` tự phơi cổng nếu tìm thấy `cloudflared`/`ngrok`/`lt` và in luôn URL webhook để dán vào Partner Center. Hiện máy **chưa cài** tool nào — khuyến nghị cloudflared (không có trang chặn, hợp webhook): tải `cloudflared.exe`, thêm vào PATH rồi chạy lại `dev-https.sh`. Chạy tay: `cloudflared tunnel --url https://localhost:4000 --no-tls-verify`. (Logic webhook đã test cục bộ bằng request ký sẵn.)
- App ở trạng thái **Draft** chỉ uỷ quyền được bằng tài khoản shop test/của chính bạn.

## 🚀 Hướng nâng cấp tiếp theo (sau v1.0)

Các tính năng có thể bổ sung ở những giai đoạn tới:

- **Tích hợp API sàn thật** (Shopee / TikTok Shop / Lazada) thay cho lớp giả lập trong `backend/src/marketplace/mockMarketplace.ts`.
- **Sửa / Xoá sản phẩm** trực tiếp trên giao diện; **trang Lịch sử kho** xem toàn bộ `InventoryLog`.
- **UI Quản lý nhân viên** (chủ shop thêm/khoá tài khoản Staff qua giao diện thay vì API).
- **Xuất báo cáo** (Excel/PDF), lọc theo khoảng thời gian.
- **Triển khai production**: đổi `JWT_SECRET` và mật khẩu database, đưa lên máy chủ/cloud cho nhiều người dùng.

