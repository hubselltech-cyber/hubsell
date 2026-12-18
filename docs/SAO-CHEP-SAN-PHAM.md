# Sao chép sản phẩm — chép 1 sản phẩm lên nhiều gian 3 sàn (thiết kế lát 1, 29/10/2026)

> Anh chốt 29/10/2026: làm cả 2 nguồn (bài trên gian đã nối + sản phẩm trong kho Hubsell), demo local trước, đặt
> làm mục con của "Trợ lý vận hành". Khảo sát đối thủ + API ở
> [KHAO-SAT-SAO-CHEP-SAN-PHAM-DANG-HANG-LOAT-29-10.md](KHAO-SAT-SAO-CHEP-SAN-PHAM-DANG-HANG-LOAT-29-10.md).

## 1. Phạm vi lát 1 (demo local)

- **Nguồn**: (a) một sản phẩm sàn trên gian đã nối (nhóm theo id sản phẩm sàn, gồm mọi phân loại), hoặc (b) một
  sản phẩm kho Hubsell (nhóm cha–con theo `groupKey`). KHÔNG cào shop người khác.
- **Đích**: nhiều gian cùng lúc, cả 3 sàn, trừ gian nguồn và gian OFFLINE.
- **Luồng một trang** (`/operations-assistant/copy-listing`): Bước 1 chọn nguồn → Bước 2 tick gian đích → "Xem trước"
  → bảng xem trước mỗi gian một dòng: danh mục gợi ý (đổi được), trường bắt buộc còn thiếu tô vàng (thuộc tính, cân
  nặng, kích thước, thương hiệu, vận chuyển), giá/tồn sửa được → "Đăng lên N gian" → kết quả từng gian: Đã đăng /
  Chờ sàn duyệt / Lỗi (câu tiếng Việt) → sản phẩm mới tự nối SKU kho.
- **Local chỉ có gian demo** (không token thật) → toàn bộ luồng chạy qua **adapter giả lập** có cây danh mục + luật bắt
  buộc mô phỏng đúng khác biệt 3 sàn (Shopee đòi kênh vận chuyển, TikTok đòi cân nặng + chờ duyệt, Lazada đòi thương
  hiệu + 3 kích thước). Adapter thật 3 sàn là **lát 1b**, kiểm trên gian thật (ANO/HPGear) sau khi anh duyệt UX.
- Bỏ ở lát 1: video, bảng size, chứng chỉ, mô tả có ảnh — kết quả ghi chú "bổ sung trên sàn".

## 2. Hợp đồng dữ liệu (`backend/src/marketplace/listing/types.ts`)

- `NormalizedListing`: `title, description, images[], categoryId?, categoryPath?, brandName?, weightGrams?,
  dimensionsCm?{length,width,height}, options[]{name, values[]}, variants[]{sku, name, price, stock, imageUrl?},
  attributes[]{name, value}` — chuẩn trung lập, cả 2 nguồn đều quy về đây.
- `ListingAdapter` (mỗi sàn một bản + mock): `fetchListing(channel, itemId)`, `recommendCategory(channel, listing)`,
  `searchCategories(channel, q)`, `getCategoryRequirements(channel, categoryId)` → thuộc tính bắt buộc + cờ cần cân
  nặng/kích thước/thương hiệu/vận chuyển + giới hạn tên/ảnh/phân loại, `getLogistics(channel)`,
  `searchBrands(channel, categoryId, q)`, `createListing(channel, draft)` → `{remoteItemId, status, variants[]}`.
- Registry `getListingAdapter(channel)`: có `refreshToken` → adapter thật của sàn (lát 1b), còn lại → mock.

## 3. Bảng

- `listing_copy_jobs`: `id, userId (chủ shop), createdById, sourceType CHANNEL|PRODUCT, sourceChannelId?, sourceItemId?,
  sourceProductGroupKey?, sourceTitle, sourceImageUrl?, source Json (NormalizedListing chụp lúc tạo), status
  DRAFT|SUBMITTED|DONE|PARTIAL|FAILED, createdAt, submittedAt?, finishedAt?`.
- `listing_copy_targets`: `id, jobId, channelId, categoryId?, categoryName?, categoryConfidence?, attributes Json,
  brandId?, brandName?, logisticIds Json, weightGrams?, dimensionsCm Json?, priceAdjustPercent (mặc định 0), stock?,
  missing Json (mã trường còn thiếu), status PENDING|QUEUED|RUNNING|LISTED|PENDING_REVIEW|FAILED, error?,
  remoteItemId?, remoteUrl?, listedAt?, attempts`.
- Cả 2 bảng ENABLE ROW LEVEL SECURITY (luật bảng mới).

## 4. Hàng đợi

- `listing.copy` policy **standard** (không stately): mỗi gian đích một việc `{targetId}`, retry 2, hết hạn 600 s. Việc
  ngắn (vài giây: tải ảnh + tạo SP) nên chạy trong handler được, không cần bộ chạy riêng như đẩy tồn.
- Hàng đợi chưa sẵn sàng (local chưa áp migration) → chạy tại chỗ bằng `setImmediate` để demo không kẹt.
- Thành công → tạo `ChannelProduct` cho gian đích (channelSku = SKU nguồn, `productId` = kho nguồn nếu có) → tồn kho
  đồng bộ ngay theo luật mã trùng.

## 5. API `/api/sao-chep-san-pham` (tránh chữ ads — adblock)

Danh sách route HIỆN TẠI (rà lại 30/10/2026 tối, mục 29 — route cũ `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/submit`,
`/categories`, `/requirements`, `/logistics` đã bỏ vì FE không gọi):
- `GET /channels` gian nguồn + đích (ACTIVE, không Offline, trong phạm vi nhân viên; `apiConnected` = có token).
- `GET /sources?type=channel&channelId=&search=&page=` → sản phẩm sàn nhóm theo id; `type=product` → nhóm kho.
  `POST /sources/sync {channelId}` kéo danh mục gian về ngay (mục 21).
- Đợt (mục 9): `GET /batches?page=` lịch sử · `POST /batches {sourceType CHANNEL|PRODUCT, sourceChannelId?, sourceKeys[],
  targetChannelIds[]}` · `GET /batches/:id` · `POST /batches/:id/submit` · `POST /batches/:id/targets/:tid/apply`.
- Lượt: `POST /jobs` (FE chỉ dùng cho nguồn MANUAL, mục 24; đợt = chính lượt) · `PATCH /jobs/:id` sửa bài đăng (tên /
  mô tả / ảnh / giá-tồn-SKU từng phân loại) · `PATCH /jobs/:id/targets/:tid` sửa gian đích → tính lại `missing` ·
  `GET /jobs/:id/targets/:tid/category-tree?parentId=|selectedId=` · `GET .../brands?q=&categoryId=`.
- Tạo mới (mục 24): `POST /check` · `POST /sku-check` · `POST /images` · `GET /manual-limits`.
- Quyền: lá `operations.copy-listing` (chủ shop mặc định có; nhân viên phải được gán). Lỗi nghiệp vụ = `ListingCopyError`
  (`services/listing-copy/errors.ts`) → `{error}` + mã HTTP qua `sendError` chung của route.

## 6. Giao diện

- Mục con "Sao chép sản phẩm" dưới Trợ lý vận hành; trang tab `Sao chép` | `Lịch sử` (PageHeaderBand + PageTabs).
- Theo khẩu vị bảng chuẩn: mỗi gian một dòng, tên gian đứng trước nút; chip lọc; mã SKU hiện + nút sao chép; lý do
  lỗi mỗi ý một dòng.

## 7. Lát sau

- 1b: adapter thật Shopee (add_item + upload_image + category_recommend + attribute_tree + logistics), TikTok
  (Create Product + upload image + recommend + rules), Lazada (create + image/migrate + brands) — kiểm trên gian thật.
- 2: tick N sản phẩm → cùng hộp chọn gian, áp danh mục cho sản phẩm cùng loại, Shopee batch_add_item.
- 3: nhập Excel; chép từ kho có trình soạn đầy đủ (mô tả, nhiều ảnh, thuộc tính theo sàn).

## 8. Đã làm — lát 1 demo local (29/10/2026, chưa push)

- **Backend:** `prisma` 2 bảng `listing_copy_jobs` / `listing_copy_targets` + 3 enum (migration
  `20261029180000_listing_copy`, DB dev áp bằng `prisma db execute` vì kẹt bản ghi lỗi cũ `fee_audit`); hàng đợi
  `listing.copy` (policy standard, retry 2, hết hạn 600 s) + worker `workers/listing-copy-queue.ts`; hợp đồng
  `marketplace/listing/types.ts`, luật thuần `rules.ts` (+ test 7 ca), adapter giả lập `mock-listing-adapter.ts`
  (12 lá danh mục 3 tầng, thuộc tính theo lá, Shopee đòi vận chuyển, Lazada đòi thương hiệu + kích thước, TikTok
  trả "Chờ sàn duyệt", tên chứa "LỖI" → sàn từ chối), registry `registry.ts` (lát 1b trỏ gian có token sang adapter
  thật); nghiệp vụ `services/listing-copy/source.ts` (2 nguồn → NormalizedListing, nhóm theo id sản phẩm sàn /
  groupKey kho) + `service.ts` (createJob / updateTarget / updateJobSource / submitJob / processTarget / nối SKU);
  route `routes/listing-copy.ts` mount `/api/sao-chep-san-pham` với lá quyền `operations.copy-listing`.
- **Frontend:** mục con "Sao chép sản phẩm" dưới Trợ lý vận hành; trang
  `components/operations/copy-listing/copy-listing-page.tsx` (tab Sao chép | Lịch sử; bước 1 nguồn, bước 2 gian
  đích, bảng xem trước mỗi gian một dòng, ô sửa mở rộng theo dòng, poll 2 s khi đang đăng); API client trong
  `lib/api.ts` (khối `COPY_LISTING_BASE`), query key `qk.copyListing*`.
- **Đã kiểm local** (tài khoản demo@hubsell.tech, gian giả lập Shopee → Lazada): gợi ý danh mục 95 %, thiếu đúng
  5 ô Lazada; điền xong → QUEUED → worker pg-boss → LISTED, `ChannelProduct` mới trên gian đích giá +10 % và
  `productId` nối kho; đăng lại cùng SP → `sku_exists`; tên "LỖI" → FAILED kèm câu lý do, sửa tên → đăng lại OK
  (lượt 2); nguồn kho Hubsell → báo thiếu mô tả/ảnh (kho chưa có 2 trường này — lát 3).
- **Chạy thử trong app:** cert tự ký HTTPS :4000 bị Browser pane từ chối → thêm cấu hình `backend-http` (:4010,
  HTTP, vai web) + `frontend-http` (:3011, `NEXT_PUBLIC_API_URL` trỏ :4010) trong `.claude/launch.json`; backend
  HTTPS :4000 (vai all) vẫn chạy để nhận việc hàng đợi.
- **Chưa làm:** adapter thật 3 sàn (lát 1b), hộp tìm danh mục theo từ khóa (hiện NativeSelect vì cây mock nhỏ),
  tải ảnh thật, trình soạn kho (mô tả + nhiều ảnh), đăng hàng loạt (lát 2).

## 9. Lát 2 — đợt nhiều sản phẩm × nhiều gian (29/10/2026 tối, demo local, chưa push)

Anh chốt: *"Lát 2 là chọn nhiều sản phẩm và nhiều gian hàng, chọn được cả gian hàng TikTok nữa."*

- **Đợt** = N job cùng `listing_copy_jobs.batchId` (migration `20261029210000_listing_copy_batch`; job lẻ cũ có
  batchId = id). Hàng đợi vẫn từng cặp sản phẩm × gian → đợt 50 sản phẩm × 3 gian = 150 việc chạy lần lượt, sản phẩm
  thiếu thông tin đứng lại không chặn sản phẩm khác. Mỗi đợt tối đa 50 sản phẩm; tạo job theo lô 3 (mỗi job gọi gợi ý
  danh mục cho từng gian).
- **API** (`services/listing-copy/batch.ts`): `POST /batches {sourceType, sourceChannelId?, sourceKeys[],
  targetChannelIds[]}` · `GET /batches` (nhóm theo batchId, mỗi gian một chip trạng thái "xấu nhất") · `GET /batches/:id`
  · `POST /batches/:id/submit` · `POST /batches/:id/targets/:tid/apply` = **"Áp cho sản phẩm còn lại"**: chép danh
  mục / thuộc tính / thương hiệu / vận chuyển / cân nặng / kích thước / % giá / tồn của một gian sang mọi gian cùng
  gian hàng trong đợt còn chờ hoặc lỗi, rồi tính lại thiếu (mẹo UpBase).
- **UI**: bước 1 tick nhiều (ô chọn tất cả trang, đếm "Đã chọn N", giữ qua trang/tìm); bước 2 tick nhiều gian (có
  TikTok); dòng tổng "N sản phẩm × M gian = N×M lượt đăng"; bảng đợt: mỗi sản phẩm một dòng tiêu đề (sửa tên/mô tả
  mở rộng), dưới là mỗi gian một dòng; ô sửa gian có nút "Áp cho k sản phẩm còn lại"; nút "Đăng k lượt đủ điều kiện";
  chip đếm Đã đăng / Chờ sàn duyệt / Lỗi; lịch sử theo đợt.
- **Local thêm gian TikTok giả lập** cho demo@hubsell.tech (`Channel` id `cmvt_demo_tiktok_sunny01`, không token) để
  thấy đủ 3 sàn.
- **Đã kiểm qua API**: đợt 3 sản phẩm Shopee → TikTok + Lazada: 6 lượt, gợi ý danh mục đúng cả 6; sửa 1 gian TikTok +
  1 gian Lazada rồi "áp" → 2 + 2 sản phẩm còn lại nhận cấu hình; đăng lần 1: Lazada 3/3 Đã đăng, TikTok 3 đứng lại vì
  tên < 25 ký tự (đúng luật); sửa tên 3 sản phẩm → đăng lần 2: TikTok 3/3 Chờ sàn duyệt; lịch sử gom thành 1 đợt
  "3 SP × 2 gian".
- **Anh góp ý ngay trên demo (tối 29/10):** dưới bảng nguồn phải có **ô chọn số sản phẩm/trang** (10/20/50/100, mặc
  định 20) bên trái và **thanh phân trang luôn hiện** (Trang x/y · Trước · Sau) bên phải — `PagerFooter` dùng chung
  cho bảng nguồn và lịch sử.


## 10. Lát 1b — adapter thật 3 sàn (29/10/2026 tối, ĐÃ CODE, CHƯA KIỂM TRÊN GIAN THẬT, chưa push)

Anh chốt "Làm adapter thật". Local không có gian thật (chỉ gian seed không token) nên mã viết theo tài liệu API đã
đọc 29/10 (khảo sát mục 4), biên dịch sạch, hàm thuần có test; **mọi lời gọi sàn thật còn phải kiểm trên prod**.

- **Registry** (`marketplace/listing/registry.ts`): gian có `refreshToken` (TikTok thêm `shopCipher`) → adapter thật
  của sàn; gian không token → giả lập. Gian thật KHÔNG BAO GIỜ rơi vào giả lập.
- **Cờ bật**: ~~LISTING_COPY_ENABLED / NEXT_PUBLIC_LISTING_COPY~~ — anh chốt 29/10 chiều *"cứ đẩy thật lên, trên
  sidebar mở ngoặc demo"* → bỏ cờ, mục sidebar ghi **"Sao chép sản phẩm (demo)"**, prod mở ngay cho mọi chủ shop
  có lá quyền; bỏ chữ "(demo)" khi 3 sàn kiểm xong.
- **Shopee** (`integrations/shopee/listing-api.ts` + `shopee-listing-adapter.ts`): get_category (đệm 6 h) ·
  category_recommend · get_attribute_tree (mandatory → thuộc tính bắt buộc; chọn → value_id, gõ tay → value_id 0 +
  tên) · get_brand_list (is_mandatory; No Brand id 0) · logistics/get_channel_list · media_space/upload_image
  (multipart "image", scene normal) · add_item (NORMAL, giá/tồn phân loại đầu, weight kg, dimension, logistic_info)
  → chờ 5,5 s → init_tier_variation (≤2 nhóm, tier_index từ tên phân loại). Mô tả: HTML → text.
- **TikTok** (`integrations/tiktok/listing-api.ts` + `tiktok-listing-adapter.ts`): categories v2 locale vi-VN (đệm)
  · categories/recommend (title + mô tả HTML) · attributes (bỏ SALES_PROPERTY; `is_requried` docs viết sai chính tả,
  nhận cả 2) · rules (package_dimension.is_required) · brands · images/upload multipart (ký KHÔNG gồm body, field
  `data`, use_case MAIN_IMAGE) · warehouses → kho bán mặc định · products (save_mode LISTING, sales_attributes theo
  name/value_name, package_weight kg, giá chuỗi VND) → "Chờ sàn duyệt". Gian ủy quyền trước 12/10 → báo nối lại.
- **Lazada** (`integrations/lazada/listing-api.ts` + `lazada-listing-adapter.ts`): category/tree/get (đệm, duỗi lá)
  · product/category/suggestion/get · category/attributes/get (is_mandatory, is_sale_prop = khóa nhóm phân loại) ·
  category/brands/query · image/migrate từng ảnh (≤8) · product/create payload JSON (Attributes name/description
  HTML/short_description/brand = TÊN, Skus SellerSku/price/quantity/kiện/kg/saleProp) · product/item/get.
- **Hàm thuần dùng chung** `variant-map.ts` (+ test 5 ca): tách tên phân loại, tier_index, cặp nhóm–giá trị, gram→kg,
  text↔HTML. Ảnh: `lib/image-fetch.ts` tải về buffer (≤12 MB, data URI OK), chưa đổi cỡ/nén.
- **Dò thử chỉ đọc trên một gian** — 30/10 tối (mục 29) chuyển từ route `GET /api/sao-chep-san-pham-probe` thành script
  `backend/scripts/probe-listing-adapter.ts <channelId> [thương hiệu]` (chạy trên Render shell hoặc local nối DB prod):
  fetchListing / recommendCategory / getCategoryTree / getCategoryRequirements / searchBrands / getLogistics, in từng
  bước ok/lỗi + mẫu dữ liệu, KHÔNG tạo/sửa gì trên sàn.

### Việc còn lại trước khi mở cho khách
1. Push → prod (cờ tắt, khách không thấy). Chạy probe trên 1 gian Shopee (ANO/HPGear), 1 gian TikTok, 1 gian Lazada;
   sửa tên trường theo phản hồi thật (chắc chắn có lệch — docs với thực tế hay khác).
2. Shopee: xác nhận app 2040029 (ERP System) gọi được add_item; thử tạo 1 sản phẩm UNLIST trên gian test rồi xóa.
   Lazada: kiểm app có nhóm Product API. TikTok: trần 100 SP/ngày gian mới + chờ duyệt.
3. Ảnh: thêm đổi cỡ/nén (Lazada ≤1 MB) khi gặp lỗi thật.
4. ~~Bật cờ~~ đã mở thật; ~~nhãn demo~~ BỎ tối 29/10 (Shopee DarkMan + TikTok ANO đăng thật thành công, anh chốt "anh sẽ test dần"); theo dõi log `[listing-copy]` + báo 4 khách đã hỏi.

## 11. Góp ý của anh sau khi thử prod lần 1 (29/10/2026 chiều) — ĐÃ SỬA

Anh gửi 2 ảnh + 4 ý: (1) lọc chọn sàn → chọn shop vì người nhiều shop rất cực; (2) giao diện nuốt chữ (ô "20 / trang"
cụt); (3) danh mục dồn vào một ô không rõ, mỗi sàn xếp danh mục khác nhau → muốn xổ dạng cha → con; (4) kênh vận
chuyển "hình như sàn phân chứ không tới lượt shop chọn".

- **(1) Lọc sàn → gian.** Bước 1: hai ô `Sàn` → `Gian` (ô gian chỉ liệt kê gian của sàn đã chọn; "Mọi sàn" thì ghi kèm
  tên sàn). Bước 2: chip `Tất cả (n) · Shopee (n) · TikTok (n) · Lazada (n)` + ô tìm tên gian (hiện khi >5 gian) +
  dòng "Chọn tất cả k gian đang hiện" + "Đã chọn N gian · Bỏ chọn".
- **(2) Nuốt chữ.** `PagerFooter` ô số/trang `w-24` → `w-32` (chữ "100 / trang" + mũi tên không còn cụt).
- **(3) Danh mục xổ cha → con theo cây của CHÍNH sàn đích.** Adapter thêm `getCategoryTree(channel)` trả TOÀN BỘ cây
  phẳng `{id, name, parentId, leaf}` (Shopee get_category parent_category_id/has_children; TikTok parent_id/is_leaf;
  Lazada duỗi `category/tree/get`; giả lập dựng từ đường dẫn mẫu). Route
  `GET /jobs/:id/targets/:tid/category-tree?parentId=` → con của một nút; `?selectedId=` → `path` + `levels` từng cấp
  để điền sẵn. FE `CategoryCascade`: mỗi cấp một ô, nút chưa phải lá có dấu `›`, dòng đường dẫn dưới ô, chọn dở →
  "còn thiếu"; đổi danh mục → thuộc tính nạp lại khi lưu. Gợi ý của Hubsell vẫn điền sẵn (ghi "Hubsell gợi ý · độ khớp
  x%"). Sửa luôn 2 lỗi: `updateTarget` kiểm danh mục qua `searchCategories` cắt 300 lá → giờ kiểm trên cả cây + bắt
  buộc lá; ô cấp bị kẹt mờ sau khi lưu (effect huỷ giữa chừng không trả `loading`) → cleanup trả về false, và chỉ xoá
  nháp SAU khi nạp lại đợt.
- **(4) Kênh vận chuyển.** Căn cứ API: Shopee `add_item` BẮT BUỘC `logistic_info` theo từng sản phẩm (Seller Centre cũng
  có mục bật/tắt kênh cho từng SP, mặc định theo cài đặt gian); TikTok và Lazada không có tham số kênh khi tạo SP —
  sàn tự phân. Nên: Shopee mặc định tick TẤT CẢ kênh gian đã bật, hiện một dòng "theo cài đặt gian — n kênh đang bật
  trên sàn · Tuỳ chỉnh" (xổ danh sách chỉ khi khách bấm hoặc đang thiếu); kênh chưa bật trên sàn không hiện nữa;
  TikTok/Lazada không có mục này. Khớp [[feedback-khach-can-don-gian]].
- **Phát hiện thêm từ ảnh 2 (thuộc tính Shopee tên tiếng Anh, toàn ô gõ tay):** `get_attribute_tree` trả giá trị dưới
  `attribute_value_list[].display_name/name` (bản cũ `display_value_name/original_value_name`) và gói
  `input_validation_type` trong `attribute_info` → trước đọc trượt nên mọi thuộc tính thành ô text. Đã nhận cả 2 dạng
  (`attrValueName`). Tên thuộc tính tiếng Anh dù đã gửi `language=vi` — Shopee tự quyết, chưa xử lý.
- Kiểm local (gian giả lập): cascade điền sẵn 3 cấp, đổi Túi ví › Túi xách › Túi tote → lưu → dòng hiện đường dẫn mới;
  Shopee hiện "3 kênh đang bật · Tuỳ chỉnh"; Lazada/TikTok không có mục vận chuyển; tsc + eslint + vitest (12 ca) sạch.

## 12. Góp ý lần 2 của anh trên prod (29/10/2026 chiều muộn, gian thật ANO → DarkMan + and.not.or) — ĐÃ SỬA

4 ý: (1) giao diện phẳng, vùng đang làm đồng màu với các gian không làm, nút sổ xuống mờ; (2) ghi hẳn "Sửa bài
đăng"; (3) mở rộng thông tin bài đăng mà vẫn đẹp, nhìn tổng quát để sửa; (4) ảnh kèm bài + ảnh chèn trong mô tả có
lấy được không.

- **(1) Phân tầng bảng đợt.** Dòng sản phẩm = dải `slate-100` + viền trên 2px + tên semibold (tách từng sản phẩm);
  dòng gian trắng; dòng ĐANG mở (gian hoặc bài đăng) nhận `ROW_ACTIVE` = vạch trái 3px `border-l-primary` (theo 3
  theme accent) + nền slate-100; khung sửa là THẺ TRẮNG nổi (`PANEL`: bo 12px, viền, bóng nhẹ) đặt trong ô nền xám
  → vùng làm việc tách hẳn các dòng còn lại. Dòng lỗi đỏ cũng nhận vạch khi đang mở.
- **(2) Nút chữ thay mũi tên.** Dòng sản phẩm: `Sửa bài đăng` (hết sửa được → `Xem bài đăng`), mở → `Thu gọn`.
  Dòng gian: còn thiếu → nút ĐẶC `Bổ sung` (bắt mắt, đúng việc cần làm); đủ → `Sửa`; đã đăng → `Xem`. Cột nút nới
  5% → 12% (bảng `table-fixed` từng tràn ngang khi đổi sang nút chữ).
- **(3) Khung "Sửa bài đăng" mở rộng.** 2 cột: trái lưới ảnh 3×3 (ảnh đầu gắn nhãn "Bìa", báo "sàn nhận n ảnh đầu"
  khi vượt trần thấp nhất của các gian đích); phải tên (đếm ký tự + khoảng cho phép = max(titleMin)–min(titleMax) của
  các sàn đích, lệch thì tô vàng) + mô tả cao 6–14 dòng kéo được (đếm ký tự + trần). Dưới: bảng phân loại (tên · mã
  SKU + copy · giá nguồn · tồn nguồn, trần 12 dòng, thiếu SKU tô vàng) + chip thuộc tính nguồn. Nút `Lưu bài đăng`.
- **(4) Ảnh — trả lời theo API:** ảnh KÈM BÀI (ảnh bìa + ảnh phụ, Shopee ≤9/TikTok ≤9/Lazada ≤8) ĐÃ chép: đọc
  `image_url_list`/`main_images`/`images` của nguồn, tải về, upload lại lên gian đích. Ảnh CHÈN TRONG MÔ TẢ chưa:
  Shopee để ở `description_info.extended_description.field_list` (type image, image_id/image_url), TikTok/Lazada là
  thẻ `<img>` trong HTML mô tả; chiều đọc lấy được, chiều ghi phải upload lại ảnh lên gian đích rồi ghép vào mô tả
  (Shopee `description_type: extended` + `field_list`, TikTok upload `use_case DESCRIPTION_IMAGE` rồi `<img src>`,
  Lazada `image/migrate` rồi `<img src>`). Video không chép (3 sàn đều phải upload riêng). → Lát tiếp theo nếu anh
  chốt; khung Sửa bài đăng đã ghi chú "Ảnh chèn trong mô tả và video chưa chép theo".
- Kiểm local gian giả lập: đợt Váy hoa nhí → mở Sửa bài đăng (ảnh, tên 20 ký tự · sàn nhận 25–255 tô vàng, mô tả,
  bảng phân loại), mở Bổ sung gian Lazada (vạch trái + thẻ trắng), không tràn ngang (bảng 1284/1285 px); tsc + eslint
  sạch.

## 13. Lát "ảnh chèn trong mô tả" (29/10/2026 tối, anh "Làm luôn") — ĐÃ CODE, CHƯA KIỂM GIAN THẬT

- **Hợp đồng:** `NormalizedListing.descriptionImages: string[]` — ảnh chèn trong mô tả của NGUỒN theo thứ tự; `description`
  vẫn là chữ thuần. Khi đăng: upload lại từng ảnh lên gian đích rồi ghép vào CUỐI mô tả (chữ trước, ảnh sau — không giữ
  vị trí xen kẽ chữ–ảnh như bài gốc; đổi lại khách sửa chữ trong một ô text mà không vỡ ảnh). Trần `MAX_DESCRIPTION_IMAGES`
  = 12 (Shopee docs extended_description ≤12; TikTok/Lazada không nêu → tự chọn cùng mức). Job cũ không có trường → `asListing`
  đặt `[]`.
- **Chiều đọc:** Shopee `description_info.extended_description.field_list` (field_type image → image_info.image_url; text gom
  phần còn lại); TikTok/Lazada mô tả HTML → `extractHtmlImages()` (variant-map.ts) tách `<img src>` (bỏ data URI + trùng) rồi
  `htmlToText`. Nguồn kho Hubsell + nguồn bảng ChannelProduct: `[]`. Giả lập: 2 ảnh mẫu để soi màn hình.
- **Chiều ghi:** Shopee `upload_image` scene `desc` → `add_item` `description_type: "extended"` + `description_info.
  extended_description.field_list = [text, image…]` (vẫn gửi `description` chữ thuần); TikTok `images/upload` use_case
  `DESCRIPTION_IMAGE` → lấy `url` trả về ghép `<p><img src></p>` cuối mô tả (không có url thì bỏ ảnh + log); Lazada
  `image/migrate` từng ảnh → `<img src>` cuối mô tả HTML. Hàm `appendHtmlImages()`.
- **Màn hình:** khung Sửa bài đăng có lưới "Ảnh trong mô tả (n) · chép theo, xếp cuối mô tả trên gian đích"; ghi chú chỉ
  còn "Video không chép theo". Probe trả thêm `descriptionImages` (số ảnh) ở bước fetchListing.
- Test `variant-map.test.ts` +1 ca (tách/ghép ảnh); tsc + vitest 13 ca + eslint sạch; local gian giả lập hiện 2 ảnh mẫu.
- ⏳ Kiểm gian thật: chạy probe xem `descriptionImages` > 0 trên 1 SP Shopee có mô tả mở rộng; thử đăng 1 SP có ảnh mô tả
  lên gian test từng sàn (Shopee extended có thể đòi text ≥ 25 ký tự mỗi ô và ảnh desc đúng cỡ — sửa theo lỗi thật).

## 14. Lỗi thật đầu tiên trên prod + Việt hóa cho người bán (29/10/2026 tối muộn) — ĐÃ SỬA, kiểm local

**Anh báo (ảnh):** khách chép TikTok → Shopee, dòng gian đích đỏ toàn tiếng Anh
`Shopee add_item lỗi: product.error_param — invalid AddItemRequest.Dimension … invalid Dimension.PackageLength: value must
be greater than 0`; khung Bổ sung thuộc tính toàn tiếng Anh (pack type, Region of Origin, Material…), khách không biết ô
nào bắt buộc.

**Gốc lỗi (đọc mã, không đoán):** TikTok `package_dimensions` trả CHUỖI `"0"` khi gian không khai kích thước; adapter
kiểm `d?.length ?` — chuỗi `"0"` là truthy → lưu `dimensionsCm {0,0,0}`; `asDims` ở service và route PATCH cũng ép
`Number(x) || 0` → `{0,0,0}`; adapter Shopee gửi `dimension` hễ object khác null → sàn từ chối cả gói. Màn hình lại
hiện ô trống (`dims[k] || ""`) nên khách không thấy gì để sửa. Shopee không bắt buộc kích thước (`dimensionsRequired
false`) nên `computeMissing` cũng im.

**Sửa 3 lớp (`rules.ts`):**
- `normalizeDims(v)` — chuẩn hóa từ MỌI nguồn (API sàn, JSON bảng, body FE): cả 3 số ≤ 0 / không phải số → `null`; có ít
  nhất một số > 0 → giữ. Dùng ở `fetchListing` 3 adapter, `asDims` (service — dòng cũ `{0,0,0}` trong bảng tự về null),
  route PATCH.
- `dimsComplete(d)` — đủ 3 số > 0 mới gửi `dimension` (Shopee) / `package_dimensions` (TikTok). Lazada vẫn bắt buộc →
  `computeMissing` chặn trước.
- `computeMissing`: điền DỞ (1–2 số) → mã `dimensions` dù sàn không bắt buộc; nhãn đổi "Kích thước kiện chưa đủ 3 số
  (Dài × Rộng × Cao)". FE: xóa hết 3 ô → gửi `null`.
- Test `rules.test.ts` +2 ca (điền dở / chuỗi "0" / bảng 0,0,0).

**Dịch lỗi sàn — `marketplace/listing/error-text.ts` (thuần, test `error-text.test.ts`):** `humanizeListingError(sàn, raw)`
khớp TỪ KHÓA trong thông điệp (không theo mã — 3 sàn 3 kiểu mã): ủy quyền → quá tải/mạng → kích thước → cân nặng → ảnh →
tên → mô tả → thương hiệu → danh mục → vận chuyển → SKU trùng → giá → tồn → thuộc tính bắt buộc → phân loại → tham số
chung. Ghi `target.error` = dòng 1 câu tiếng Việt "Shopee từ chối: … — sửa ở đâu" + `\n` + nguyên văn sàn. Câu Hubsell tự
viết (có dấu tiếng Việt sau khi bỏ tiền tố "Shopee add_item lỗi:") giữ nguyên. Không khớp → câu chung + nguyên văn.
FE `splitListingError` → dòng đỏ tiếng Việt + `<details>` "Chi tiết kỹ thuật sàn trả về" (chữ nhỏ mono, để gửi hỗ trợ).
Log worker `[listing-copy]` vẫn in nguyên văn.

**Tên thuộc tính tiếng Việt — `attribute-names-vi.ts`:** từ điển ~300 tên Anh → Việt (Region of Origin → Xuất xứ,
pack type → Kiểu đóng gói, Sleeve Length → Độ dài tay áo, Manufacturer/trader name → Tên nhà sản xuất / đơn vị kinh
doanh…); áp ở `attrDef` của 3 adapter — chỉ đổi NHÃN, id + giá trị chọn gửi sàn giữ nguyên; tên đã có dấu → giữ; lạ →
giữ tên sàn. Shopee đã gửi `language=vi` ở get_attribute_tree/get_brand_list/get_category nhưng thuộc tính vẫn về tiếng
Anh (ảnh anh gửi) → từ điển là lưới đỡ. Giá trị chọn (Cotton, Polyester…) KHÔNG dịch vì phải khớp `value_id` khi đăng.

**Khung Bổ sung (FE `copy-listing-page.tsx`):** viên đỏ nhạt "Bắt buộc" cạnh nhãn Danh mục / Cân nặng / Thương hiệu (khi
sàn đòi) / Kích thước (Lazada, TikTok theo rule) / Kênh vận chuyển (Shopee) / thuộc tính `required`; thuộc tính bắt buộc
xếp TRƯỚC; dòng dẫn "Thông tin {sàn} hỏi thêm cho danh mục này — N ô có nhãn Bắt buộc phải điền mới đăng được; ô còn lại để
trống vẫn đăng được, có thì khách dễ tìm thấy hàng hơn"; ghi chú ngắn dưới ô (cân nặng ví dụ 250, kích thước "không bắt
buộc, nhập thì đủ 3 số", % giá, tồn); placeholder "Nhập số / Nhập chữ"; "No Brand" hiện "Không có thương hiệu (No Brand)"
(`brandLabel`, giá trị gửi sàn giữ "No Brand"). Bẫy: ô nằm trong `TableCell` (whitespace-nowrap) → ghi chú + dòng lỗi phải
`whitespace-normal`, không thì tràn sang cột bên / sinh cuộn ngang (đã gặp, đã sửa).

**Kiểm:** vitest 21 ca (3 tệp), tsc BE + FE, eslint FE sạch; local (backend-http 4010 + frontend-http 3010, demo@) nhập Dài
20 bỏ Rộng/Cao → chip "Kích thước kiện chưa đủ 3 số"; gán lỗi Shopee thật vào 1 target → dòng đỏ tiếng Việt + chi tiết
mono xuống dòng, không cuộn ngang. ⏳ Prod: khách thử lại cặp TikTok → Shopee đó (kích thước nay về null → Shopee không
nhận `dimension`); nếu sàn còn từ chối vì kênh vận chuyển `fee_type SIZE_INPUT` đòi kích thước thì thêm luật
`dimensionsRequired` theo kênh đã chọn (chưa làm — chưa có bằng chứng).

## 15. Lỗi thật lần 2 trên prod (29/10/2026 ~19:51, anh thử ANO → DarkMan Shopee + ANO Official TikTok) — ĐÃ SỬA

Nguyên văn đọc từ log worker Render (`[listing-copy]`, Chrome của anh):
- **TikTok** `code 36009004: Unexpected identifier. The 'shop_cipher' query parameter is not required for this request` —
  `images/upload` là API cấp app, Hubsell gửi thừa `shop_cipher` → sàn từ chối ngay bước upload ảnh (chưa tới create
  product). Sửa: `tiktok/listing-api.ts uploadProductImage` bỏ `shop_cipher` khỏi query (chữ ký tính lại theo query mới).
  Bộ dịch lỗi trước đó dịch nhầm thành "thuộc tính bắt buộc" vì khớp chữ `required` trong "not required" → regex
  `(?<!not )required` + luật mới "Lỗi ở phía Hubsell khi gọi sàn (tham số API)… báo Hubsell" đứng đầu bảng.
- **Shopee** `product.error_busi — The merchant/shop has multi warehouse, please input location id` — gian DarkMan bật
  nhiều kho; add_item / init_tier_variation bắt buộc `seller_stock[].location_id`. Sửa: `shopee/listing-api.ts`
  `getWarehouses()` (shop/get_warehouse_detail, đệm 1 giờ) + `pickStockLocationId()` = kho LẤY HÀNG (type 1) đầu danh
  sách (docs không có cờ kho mặc định; nhiều kho lấy hàng → log cảnh báo tên+id để dò). Adapter gửi
  `{location_id, stock}` ở cả add_item lẫn model của init_tier_variation; gian một kho (không location_id) gửi stock trần
  như cũ. Luật dịch riêng "Gian Shopee bật nhiều kho nên sàn đòi mã kho…".
- Test error-text +1 ca (22 ca). ⏳ anh bấm Đăng lại 2 gian đó trên prod sau deploy; TikTok có thể lộ lỗi kế tiếp ở bước
  create product (thuộc tính 3 ô bắt buộc đã điền, kho bán chọn `is_default`); Shopee kiểm tồn vào đúng kho DarkMan muốn.

## 16. Sửa giá + tồn từng phân loại trong khung Sửa bài đăng (29/10/2026 tối muộn, anh yêu cầu) — ĐÃ CODE, kiểm local

- **Kết quả prod sau mục 15:** Shopee DarkMan ĐĂNG ĐƯỢC; TikTok ANO Official sang "Chờ sàn duyệt" (PENDING_REVIEW). Anh
  khoanh cột Giá nguồn / Tồn nguồn: "cần bổ sung phần này để cho khách quyền được sửa".
- **Thiết kế:** giá / tồn từng phân loại là thuộc tính của NGUỒN đã chụp (như tên, mô tả) → sửa ở khung Sửa bài đăng,
  áp cho MỌI gian đích của sản phẩm; "% điều chỉnh giá" và "Tồn đăng" ở dòng gian vẫn áp CHỒNG lên số nguồn đã sửa (gian
  nào muốn khác thì chỉnh ở đó). SKU KHÔNG sửa (luật khớp mã kho).
- **Backend:** `updateJobSource` nhận `variants: [{index, price?, stock?}]` theo VỊ TRÍ trong `source.variants` (SKU có thể
  trống/trùng), làm tròn ≥ 0; route PATCH `/jobs/:id` parse mảng; tính lại missing các gian chờ/lỗi như cũ (giá 0 → mã
  `price`).
- **FE:** bảng Phân loại khi còn sửa được: ô Giá (bước 1.000, viền vàng nếu ≤ 0) + ô Tồn gõ thẳng, hiện HẾT phân loại
  (không cắt 12); nháp theo vị trí, chỉ gửi dòng có đổi; nút Lưu bài đăng gộp tên + mô tả + giá/tồn; dòng chú thích nói rõ
  áp cho mọi gian và cách chỉnh riêng từng gian. Đã đăng xong → bảng chỉ đọc như cũ.
- **Kiểm local:** đổi 189.000 → 199.000, tồn 0 → 12, lưu → cả 2 dòng gian đích (TikTok, Lazada) hiện 199.000 ₫ · Tồn 12.
  tsc BE+FE, eslint sạch. ⏳ anh thử trên prod.

## 17. Bài TikTok "Chờ sàn duyệt" tự cập nhật khi sàn duyệt xong (29/10/2026 tối muộn, anh báo) — ĐÃ CODE, kiểm local

- **Anh:** "TikTok duyệt bài một lúc rồi nhưng Hubsell vẫn Chờ sàn duyệt". Gốc: trạng thái PENDING_REVIEW ghi một lần lúc
  create product, không có gì hỏi lại.
- **Hợp đồng:** `ListingAdapter.checkReviewStatus?(channel, remoteItemId) → {status: LISTED|PENDING_REVIEW|FAILED, reason?}`
  (tùy chọn — Shopee/Lazada bán ngay nên không có). TikTok: Get Product 202309 `status` → ACTIVATE / SELLER_DEACTIVATED =
  LISTED; PENDING / DRAFT = còn chờ; FAILED = FAILED kèm `audit_failed_reasons[].reasons + suggestions` (đọc phòng thủ, chưa
  thấy mẫu thật); PLATFORM_DEACTIVATED / FREEZE / DELETED = FAILED câu riêng. Hàm thuần `mapTikTokReview` có test. Giả lập:
  duyệt ở lần hỏi đầu.
- **Hai đường cập nhật (`services/listing-copy/review-check.ts`):** (1) worker `workers/listing-copy-review.ts` quét mỗi
  `LISTING_COPY_REVIEW_CHECK_SECONDS` (mặc định 600, "0" = tắt) các target PENDING_REVIEW có remoteItemId trong 14 ngày;
  (2) `getBatch` (khách mở đợt) hỏi ngay tối đa 5 target đến hạn — màn hình không cũ. Mỗi target hỏi thưa nhất 2 phút
  (`MIN_RECHECK_MS`, mốc = `updatedAt`, mọi lần hỏi đều chạm dòng; sàn lỗi cũng chạm để không dội). Kết quả: LISTED → xóa
  error, `listedAt`; FAILED → `error` = lý do sàn; rồi `rollupJob` tính lại trạng thái đợt. Log `[listing-copy] … duyệt → …`.
- **Kiểm local:** 3 gian TikTok giả lập chờ duyệt từ 14:52 → mở đợt là cả 3 sang "Đã đăng". tsc + vitest 24 ca sạch.
  ⏳ prod: bài ANO Official đang chờ duyệt sẽ tự lên khi anh mở lại đợt (hoặc ≤ 10 phút); lý do từ chối thật chưa có mẫu.

## 18. Ảnh theo phân loại (ảnh màu) chép sang gian đích (29/10/2026 tối muộn, anh báo) — ĐÃ CODE 3 SÀN, chưa kiểm gian thật

- **Anh (ảnh Seller Center Shopee):** bài TikTok → Shopee lên nhưng cột ảnh từng màu (ĐEN / XÁM / Gold) trống. Gốc: chiều
  đọc TikTok đã lấy `sku_img` vào `variants[].imageUrl`, nhưng chiều ghi Shopee dựng `tier_variation.option_list` không có
  `image`; TikTok ghi cũng không gửi `sku_img`; Lazada gửi nhầm ảnh bìa thay ảnh phân loại; Shopee chiều đọc không ghép ảnh
  tier → `imageUrl: null`.
- **Hàm thuần (`variant-map.ts`, test +3):** `optionImages(variants, options)` = ảnh theo từng GIÁ TRỊ của mỗi nhóm (lấy
  ảnh của phân loại đầu tiên mang giá trị đó) + `imageOptionIndex` = nhóm có nhiều ảnh KHÁC NHAU nhất (Size M/L cùng ảnh
  đen không tính; Màu Đen/Trắng 2 ảnh → đúng); `reorderOptionsForImages` đưa nhóm đó lên ĐẦU vì sàn chỉ nhận ảnh ở một
  nhóm (Shopee tier 1, TikTok một sales attribute).
- **Chiều ghi:** Shopee `init_tier_variation` tier 1 `option_list[].image.image_id` (upload_image scene normal từng ảnh
  màu, lỗi ảnh nào bỏ ảnh đó); TikTok `skus[].sales_attributes[0].sku_img.uri` (upload use_case ATTRIBUTE_IMAGE); Lazada
  `Skus[].Images.Image` = ảnh phân loại (image/migrate) đứng đầu + ảnh bìa, ≤ 8. Thứ tự nhóm sau khi đảo dùng chung cho
  `tierIndexes` / `variantPairs` nên model vẫn khớp.
- **Chiều đọc Shopee:** `ShopeeModel.tier_index` + `tier_variation[0].option_list[].image.image_url` → `variants[].imageUrl`
  (chép Shopee → TikTok/Lazada cũng mang ảnh màu).
- **FE:** bảng Phân loại trong Sửa bài đăng hiện ảnh nhỏ 32px cạnh tên phân loại khi có.
- tsc BE+FE, vitest 27 ca, eslint sạch. ⏳ anh chép lại SP đó TikTok → Shopee xem Seller Center có ảnh từng màu; chiều
  Shopee → TikTok chưa kiểm.

## 19. Bỏ nhãn "(demo)" (29/10/2026 tối muộn, anh chốt) — sidebar `Sao chép sản phẩm`

Anh: "Em dọn dẹp, commit và push. Anh sẽ test dần và chúng ta sửa sau. Bỏ chữ demo trên sidebar." Mục sidebar
`app-shell.tsx` và chú thích `app.ts` đổi theo. Trạng thái tính năng: mở cho mọi chủ shop có lá quyền; 3 sàn đã đăng
thật ít nhất một lần (Shopee, TikTok); Lazada + ảnh màu (mục 18) + lý do TikTok từ chối (mục 17) còn chờ ca thật.


## 20. Thư thông báo tính năng tới mọi chủ shop (29/10/2026 tối, anh yêu cầu) — ĐÃ GỬI, NHÁP ĐÃ GỠ

Anh: *"gửi email thông báo cập nhật tính năng tới tất cả các tài khoản — Sao chép sản phẩm — tạo hình ảnh hướng
dẫn bước 1 → bước 2"*, rồi *"Gửi mail xong thì xóa chứ giữ lại làm gì"*.

- **Đã gửi ~20:50 từ Render Shell worker:** 227 chủ shop có email (2 nội bộ bỏ) → **200 đã gửi, 26 chưa** vì Zoho
  SMTP chặn tạm `550 5.4.6 Unusual sending activity detected` (~200 thư/vài phút, 5 luồng); thử lại sau 10 phút vẫn
  chặn. Vé chống trùng `onboarding_reminders` kind `feature-copy-listing` còn trong DB (26 người chưa có vé).
- **Nháp đã gỡ khỏi repo** (mẫu thư `featureCopyListingEmailHtml`, test, `scripts/feature-announce-once.ts`): xem
  commit `850d1fc5` nếu cần gửi nốt 26 người (khôi phục script → `--apply`, vé tự bỏ 200 người đã nhận).
- **Giữ lại:** 2 ảnh `frontend/public/guide-assets/copy-listing-buoc-{1,2}.png` — thư chỉ chứa link, khách mở
  muộn vẫn cần ảnh.
- **Bài học:** đợt >150 thư qua Zoho phải chia lô (`--limit=100`, cách ≥1 giờ) hoặc 1 luồng.

## 21. Khách test prod báo 6 ý (30/10/2026, anh chuyển lại kèm ảnh Safari/macOS + KiotViet) — ĐÃ SỬA, kiểm local

Anh: *"(1) ô thương hiệu không tìm kiếm được, không có thanh cuộn (Windows có); (2) thiếu SKU nhưng khách không thêm/sửa
được SKU, sản phẩm 17 SKU Hubsell không lấy được; (3) KiotViet dễ dùng hơn hẳn; (4) lỗi giao diện tối; (5) sản phẩm vừa
đăng trên sàn có về ngay không; (6) em làm càng ngày càng ẩu — tỉ lệ kích thước, test giao diện đều không làm."*

- **(1) Thương hiệu → ô tìm kiếm** `copy-listing/brand-combobox.tsx` thay `<select>` gốc: gõ → hỏi `/brands?q=` (TikTok/
  Lazada tìm phía sàn, Shopee lọc trong 200 đầu — SAI, thật ra chỉ 1 trang 100 dòng → khách vẫn không tìm được, sửa ở mục 22), danh sách `max-h-64` cuộn với lớp `.scrollbar-always` (globals.css —
  macOS ẩn thanh cuộn overlay nên khách tưởng chỉ có vài dòng), ↑↓ Enter Esc, nút ✕ bỏ chọn; lưu cả `brandName`.
- **(2a) Mã SKU sửa được** trong Sửa bài đăng: cột Mã SKU thành ô nhập khi còn sửa được (`updateJobSource.variants[].sku`),
  ô trống tô vàng, dòng "n phân loại chưa có mã SKU" + nút **Tự đặt mã cho phân loại thiếu** (chữ cái đầu tên, ≤6 ký tự +
  số thứ tự, vd `TKBTDG-02`; tránh trùng mã đã có). Mã trùng nhau → `sku_duplicate` chặn đăng. Nguồn sàn không mang
  seller_sku (TikTok) là lý do "Thiếu SKU"; mã khách nhập đi lên gian đích + nối kho, nguồn trên sàn không đổi.
- **(2b) "17 SKU" = 17 màu × 3 số lượng = 51 phân loại**, Hubsell lấy đủ 51 (ảnh 5 cho thấy `+48` id); cái chặn là **trần
  Shopee 50 tổ hợp** (`PLATFORM_LISTING_RULES.SHOPEE.maxVariants`; trợ giúp Shopee: 1 nhóm ≤20, 2 nhóm ≤20/nhóm và ≤50
  tổ hợp — thêm `maxOptionValues: 20` Shopee/Lazada, mã `too_many_option_values`). Sửa để khách tự xử lý: cột **Đăng** (bỏ
  tick = `variants[].excluded`), nhãn chip nói rõ số **"Quá số phân loại (51 / tối đa 50 — bỏ bớt 1)"**; backend
  `activeVariants` + `effectiveOptions` (rút giá trị nhóm không còn ai dùng) áp ở computeMissing, existingSkus, draft gửi
  sàn; bỏ hết → `no_variants`. Test rules 13/13 (thêm 3 ca).
- **(3) KiotViet** (ảnh 3–4): một biểu mẫu dài cho MỘT sản phẩm, mục lục neo bên phải, thương hiệu có ô tìm, phần sàn
  xếp theo khối Shopee → TikTok → Lazada. Khác bản chất với bảng đợt N sản phẩm × M gian của Hubsell. Chưa đổi cấu trúc;
  đề xuất lát riêng (mục 7): khi đợt chỉ 1 sản phẩm thì mở khung sửa toàn trang có mục lục neo thay vì dòng xổ trong bảng.
- **(4) Giao diện tối:** trang dùng `bg-white` (5) + chip chọn `bg-slate-900 text-white` (2) + ô tick `bg-slate-900` —
  `.dark` map slate-900 → gần trắng nên chip chọn thành ô trắng mất chữ (ảnh 5 cạnh "1. Chọn sản phẩm nguồn"). Đổi
  `bg-card`, `bg-primary text-primary-foreground`, `accent-primary`, nhãn Bìa `bg-black/70`. Soi lại dark ở bước 1 + bảng
  đợt + khung Bổ sung + danh sách thương hiệu.
- **(5) Sản phẩm vừa đăng trên sàn:** KHÔNG về ngay — worker `product-catalog-sync` chỉ làm mới mỗi đêm 03:00–05:00 giờ
  VN (gian mới nối thì kéo ngay). Thêm nút **Lấy sản phẩm mới từ sàn** cạnh ô chọn gian nguồn → `POST
  /api/sao-chep-san-pham/sources/sync {channelId}` (quyền operations.copy-listing; gian kéo <2 phút trước thì trả luôn
  không gọi sàn; ghi lịch qua `scheduleAfterProductSync`), xong nạp lại danh sách + số SP. **03/11/2026 (lát 3.7 GĐ3,
  `docs/DONG-BO-GIAI-DOAN-3.md` mục 5):** route KHÔNG kéo trong web nữa — chỉ xin worker kéo, trả 202 `{queued}`; nút hiện
  "Đang kéo trong vài phút…", hỏi `GET /sources/sync-status?channelId` mỗi 5 giây tới khi xong rồi tự làm mới danh sách.
- **(6) Tự soi trước khi giao — phát hiện thêm 2 lỗi tràn ngang thật ở 1280:** (a) dòng sản phẩm liệt kê 17 màu nowrap
  + chip "còn thiếu" nowrap vẽ tràn sang phải → bảng đợt cuộn ngang 555 px (bấm Sửa bài đăng là cả bảng trôi sang trái);
  sửa `whitespace-normal` cho ô sản phẩm / chip / PANEL, nhóm >4 giá trị chỉ ghi "17 giá trị"; (b) nút "Sửa bài đăng"
  ~130 px trong cột 12 % (113 px ở 1280) tràn 19 px → cột 15 %, Còn thiếu 22 %. Đo bằng JS (`scrollWidth` của khung
  `overflow-x-auto` + `td.scrollWidth > clientWidth`) ở **1280 / 1440 / 1700**, sáng + tối, với seed 51 phân loại tên dài:
  0 tràn. Seed dùng: `prisma.channelProduct` 51 dòng `externalId BIGTEST-n` trên TikTok giả lập demo (1 dòng SKU rỗng vì
  khóa unique channelId+channelSku không cho nhiều dòng rỗng).
- Chưa kiểm trên gian thật (Shopee/TikTok thật khi khách bỏ phân loại + nhập mã): ⏳ khách Bunchar thử lại; nếu Shopee vẫn
  từ chối 50 tổ hợp thì đọc `get_item_limit` của danh mục đó rồi hạ trần theo sàn.

## 22. Khách Bunchar vẫn không tìm được thương hiệu trên macOS: gõ "B" chỉ ra hãng dòng A (30/10/2026 sáng, anh chuyển ảnh) — ĐÃ SỬA, kiểm local

Anh: *"Khách dùng MacOS khi sử dụng phần tìm kiếm thương hiệu vẫn không được."* Ảnh: ô thương hiệu gõ `B` → danh sách
"Không có thương hiệu, AMBY LONDON, ANASTASIA BEVERLY HILL, ANNABELLE, ANUBIS, AOBERST, AQUALABEL". Khách: *"Gõ B cũng chỉ
có các hãng dòng A."*

- **Gốc — KHÔNG phải macOS/Safari, là backend:** Shopee `get_brand_list` **không có tham số tìm theo tên**, chỉ lật trang
  (`offset`/`page_size` ≤100, xếp A→Z). `listing-api.getBrands` chỉ đọc **1 trang đầu** (`offset 0, page_size 100`), adapter
  lọc "chứa từ khóa" trong 100 dòng đó → với danh mục "Sản phẩm dưỡng tóc" hàng nghìn hãng, 100 dòng đầu toàn chữ A/số;
  gõ `b` còn đúng các hãng dòng A **chứa chữ b** (AM**B**Y, ANASTASIA **B**EVERLY, ANNA**B**ELLE, ANU**B**IS, AO**B**ERST,
  AQUALA**B**EL) = y ảnh khách. Mục 21 (1) ghi "Shopee lọc trong 200 đầu" là sai: chỉ 100, và cả 200 cũng vô nghĩa.
  Cùng gốc: tự khớp thương hiệu nguồn lúc tạo đợt (`service.ts` `searchBrands(listing.brandName)[0]`) và tra tên theo id
  khi PATCH không kèm `brandName` đều chỉ thấy trang đầu.
- **Sửa backend (3 việc):**
  1. `integrations/shopee/listing-api.ts` `getBrands`: lật **hết trang** theo `has_next_page`/`next_offset` (hàm thuần
     `collectBrandPages` ở `marketplace/listing/brand-search.ts`, trần `MAX_BRAND_PAGES = 100` trang = 10.000 hãng, quá
     trần → `console.warn [listing-copy]` + trả phần đã có; dừng khi offset không tiến/trang rỗng). Đệm **6 giờ theo
     danh mục** (`TtlCache` sẵn có, khóa `shopee:brands:<categoryId>` — `status 1` là hãng chung toàn sàn, không theo shop,
     nên mọi gian Shopee của mọi khách dùng chung một bản; gọi trùng khi đang lật dùng chung promise). `is_mandatory` lấy ở
     trang đầu. **Số call sàn:** danh mục N hãng = ⌈N/100⌉ call `get_brand_list` một lần / 6 giờ / tiến trình backend
     (danh mục 3.000 hãng = 30 call, ~5–8 giây lần đầu, mở ô lần sau tức thì); gõ từng phím không gọi sàn thêm.
     `getCategoryRequirements` (chọn danh mục) gọi cùng hàm → làm ấm đệm trước khi khách mở ô thương hiệu.
  2. `brand-search.ts` `rankBrands(list, q, limit)`: lọc không dấu/không hoa thường rồi xếp hãng **BẮT ĐẦU bằng** từ khóa
     trước, hãng chỉ **chứa** sau (gõ `b` → BUNCHAR, Bioderma… rồi mới AMBY); Shopee + Lazada dùng chung (`No Brand` luôn
     đầu + 199 dòng). TikTok giữ tìm phía sàn.
  3. `ListingAdapter.getBrandName?(channel, categoryId, id)` (tùy chọn) — Shopee tra trong đủ danh sách đệm; `service.ts`
     PATCH `brandId` không kèm tên dùng hàm này thay vì `searchBrands("")` bị cắt 200.
- **Test:** `__tests__/brand-search.test.ts` 8 ca (lật 3 trang theo next_offset, thiếu next_offset tự cộng, chạm trần
  → truncated, offset kẹt/trang rỗng không lặp, xếp B-trước-A theo ca khách, không dấu `dong a` ↔ `Đông Á`, limit, không
  khớp) + rules 13 → 21/21; `tsc --noEmit` backend sạch. Frontend `brand-combobox.tsx` không đổi.
- **Chưa kiểm gian thật** (cần token Shopee thật để lật trang): ⏳ sau deploy, anh hoặc khách Bunchar mở Sửa bài đăng gian
  Shopee → ô Thương hiệu gõ `bun` phải ra BUNCHAR (nếu Shopee có hãng này) hoặc gõ `b` phải ra hãng dòng B; log Render
  không có dòng `[listing-copy] Shopee get_brand_list … quá … trang`.

## 23. Khách Hi.Bé: 5 phân loại cùng mã SKU JS051, Hubsell chặn "Mã SKU trùng nhau" (30/10/2026 trưa, anh chuyển ảnh) — ĐÃ HẠ THÀNH CẢNH BÁO Shopee/TikTok, kiểm local

Anh: *"Không hiểu khách đăng kiểu gì mà mã SKU giống nhau hết chỉ khác tên phân loại? Khách không muốn sửa SKU, lý do sàn
chấp nhận như vậy và không muốn trùng 2 lần khi in đơn."* Ảnh: sản phẩm Hi.Bé 5 size 4-6kg … 10-12kg, cột Mã SKU đều `JS051`,
chip vàng "Mã SKU trùng nhau giữa các phân loại", Chờ đăng.

- **Khách làm được vì Shopee cho phép:** Seller Centre bảng phân loại có nút **"Áp dụng cho tất cả phân loại"** — gõ giá/tồn/mã
  một lần rồi bấm, Shopee đổ cùng mã xuống mọi dòng; Shopee không kiểm `model_sku` trùng, TikTok cũng không (`seller_sku`
  tự do). Hi.Bé chính là khách dính sự cố 15/10 (`LT075-HONG` cho 5 size màu Hồng, docs DONG-BO-SAN-PHAM-TRUNG-MA-PHAN-LOAI.md).
- **Cái chặn là luật `sku_duplicate` Hubsell tự thêm ở mục 21 (2a)**, không phải sàn. Lý do khi thêm (nối kho khớp theo mã)
  không còn đứng: từ 15/10 danh tính dòng sàn = `externalId`, mã trùng tự thêm đuôi tên phân loại `JS051 (4-6kg)` (sku-key.ts)
  → Hubsell sống được với mã trùng. Khóa cứng việc sàn chấp nhận là trái luật "cảnh báo, không khóa cứng".
- **Sửa (anh chốt "Làm đi"):** `rules.ts` — `computeMissing` chỉ còn đẩy `sku_duplicate` cho **LAZADA** (SellerSku phải duy
  nhất trong gian theo tài liệu API — **CHƯA kiểm gian thật**, Lazada mà nhận thì hạ nốt); thêm `WarningCode` +
  `WARNING_LABELS` + `computeWarnings(platform, listing)` → Shopee/TikTok mã trùng = **cảnh báo không chặn**. Cảnh báo thuần
  theo sàn + nguồn, không cần API nên **không lưu DB, không migration**: `getJob` tính lại mỗi lần, `TargetView.warnings[]`
  (FE `CopyListingTarget.warnings`). FE: cột Còn thiếu vẽ chip xám nét đứt "Mã SKU trùng giữa các phân loại" cạnh "Đủ điều
  kiện", tooltip (`title`) ghi hệ quả: *sàn này chấp nhận, vẫn đăng được; gian đích Hubsell hiện từng phân loại kèm đuôi tên;
  muốn đồng bộ tồn riêng từng phân loại thì mã kho phải đặt y hệt đuôi đó hoặc đặt mỗi phân loại một mã riêng*. Dòng ghi chú
  trong khung Sửa bài đăng đổi "mỗi phân loại một mã riêng" → "Shopee/TikTok vẫn đăng được, Lazada từ chối; nối kho từng
  phân loại cần mã riêng". Nút "Tự đặt mã cho phân loại thiếu" giữ, chỉ cho ô trống. Nút Đăng không khóa; `submitJob` tính
  lại missing → Shopee/TikTok qua.
- **Test:** rules.test.ts thêm 8 khẳng định (Shopee/TikTok [] + Lazada [sku_duplicate]; computeWarnings 3 sàn; bỏ 1 phân
  loại trùng → hết cảnh báo) → listing 38/38; tsc backend + frontend sạch. **Chưa soi chip trên trình duyệt** (cần đợt có
  mã trùng trên gian demo local); chip nằm trong ô flex-wrap `whitespace-normal` sẵn có, dùng token `bg-muted`/
  `text-muted-foreground` nên dark theo hệ. ⏳ sau deploy: Hi.Bé bấm Đăng lại, Shopee phải nhận 5 model cùng `JS051`.
- **Nói với khách Hi.Bé:** đăng được như cũ; Lazada có thể từ chối mã trùng; trong Hàng hóa Hubsell gian mới sẽ thấy
  `JS051 (4-6kg)`… — muốn đồng bộ tồn từng size thì mã kho đặt theo đuôi đó.

## 24. KHẢO SÁT: nút "Thêm sản phẩm mới" — soạn như sàn → đẩy thẳng lên sàn + ghi Tổng kho, KHÔNG tự nối (30/10/2026 chiều, anh yêu cầu khảo sát, CHƯA CODE)

Anh: *"Làm thêm một nút thêm sản phẩm luôn. Vào thêm sản phẩm thì nhập các yêu cầu cần thiết giống như sàn, thêm xong đẩy
trực tiếp lên sàn và đồng thời đẩy vào Tổng kho, tuy nhiên không tự ý liên kết sản phẩm này giữa tổng kho với các sàn. Anh
không biết tác động thế nào và Hubsell có chịu thiệt hại về dung lượng database không."* Ảnh: thanh nguồn "Từ gian hàng
đã nối / Từ kho Hubsell" (chỗ anh khoanh = nút thứ 3), tab Tổng kho (382 SKU kho · 2.036 SP sàn chưa nối).

### 24.1 Hiện trạng liên quan (đọc mã 30/10)

- **Nguồn đăng hiện có 2:** `ListingCopySourceType` = `CHANNEL` (chụp bài sàn qua adapter `fetchListing`) và `PRODUCT` (kho).
  Nguồn kho **thiếu gần hết dữ liệu sàn đòi**: `buildListingFromProducts` trả `description: ""`, ảnh chỉ 1 `Product.imageUrl`
  mỗi phân loại, `weightGrams/dimensionsCm: null` → khách phải gõ mô tả, cân nặng… ngay trong khung Sửa bài đăng. Mục 7 lát 3
  đã ghi "chép từ kho có trình soạn đầy đủ (mô tả, nhiều ảnh, thuộc tính theo sàn)" = chính cái form anh đang nói.
- **Bảng Product (kho):** 1 dòng = 1 SKU (phân loại tách dòng, gom cha–con bằng `groupKey`), cột: skuCode, productName,
  variantName, costPrice, sellingPrice, quantityInStock, imageUrl (1 ảnh), isActive… **Không có** mô tả, nhiều ảnh, cân nặng,
  kích thước, thương hiệu, danh mục. Tạo SKU kho = `POST /api/products` (hộp "Thêm sản phẩm mới" cũ ở Hàng hóa — 30/10 tối
  ĐÃ BỎ cả route lẫn hộp, mục 30; Excel dùng `/import`).
- **Nối kho ↔ sàn hôm nay KHÔNG BAO GIỜ tự chạy:** `product-sync` không gán `productId`; nối chỉ khi khách bấm
  `/mappings/link` (tay), `/link-by-sku` + `/auto-match` (khớp **trùng mã chính xác**), `/quick-link`, `/create-products`.
  → Yêu cầu "không tự ý liên kết" đã đúng với luật hiện hành; nhưng khi khách bấm "Tự khớp" sau này thì SP mới **sẽ nối**
  vì mã kho = mã sàn (đúng luật mã trùng, không phải khớp mềm).
- **Ảnh:** chưa có chỗ chứa ảnh sản phẩm do khách tải lên. Đã có `lib/supabase-storage.ts` (bucket private + signed URL,
  gọi REST, không thêm dependency): `support-attachments` (600 KB, xóa sau 7 ngày) và `hq-documents` (15 MB, giữ vĩnh viễn).
  Gói Supabase Pro đang trả có **100 GB kho tệp + 250 GB egress/tháng**, kho tệp gần như chưa dùng. Backend **chưa có
  sharp/jimp** (nén ảnh phải làm phía trình duyệt bằng canvas như ảnh hỗ trợ, hoặc thêm sharp ~30 MB vào build Render).
  Adapter sàn nhận ảnh dạng buffer tải từ URL (`fetchImageBuffer`) → signed URL Supabase dùng được cho cả 3 sàn (Lazada
  `image/migrate` cần URL công khai → signed URL hạn 1 giờ là đủ).
- **Trần sàn (docs KHAO-SAT mục 4):** TikTok 100 SP/ngày gian mới, 1.000/ngày sau, bài PENDING chờ duyệt; Shopee
  `get_item_limit` theo danh mục; đã xử lý trong luồng sao chép.

### 24.2 Dung lượng — DB KHÔNG thiệt nếu KHÔNG nhét ảnh vào Postgres

Số đo prod 28/10 (PROGRESS): đĩa Supabase 4,4 / 8 GB, DB 3,5 GB (Order 578 k dòng, `ChannelProduct` 145.158 dòng = 129 MB
≈ **0,9 KB/dòng kể cả index**). Ước lượng cho MỘT sản phẩm mới, 5 phân loại, đăng 3 gian:

| Thứ ghi vào DB | Dòng | Ước KB | Ghi chú |
|---|---|---|---|
| `Product` kho | 5 | ~5 | 1 dòng/phân loại, cùng cỡ ChannelProduct |
| `ListingCopyJob.source` Json | 1 | 5–30 | mô tả ≤ 3.000 ký tự Shopee / ≤ 25.000 Lazada + URL ảnh; chính là chỗ "nặng" nhất |
| `ListingCopyTarget` | 3 | ~3 | danh mục, thuộc tính, missing |
| `ChannelProduct` (worker kéo về sau khi đăng) | 15 | ~14 | **phát sinh với MỌI bài đăng trên sàn dù đăng bằng gì** — không phải chi phí riêng của nút này |
| **Cộng** | | **~30–50 KB/SP** | |

→ **1.000 SP mới ≈ 30–50 MB**, bằng ~1 % DB hiện tại; 10.000 SP ≈ 0,5 GB (khi đó đĩa 8 GB mới đáng bàn, và lúc đó Order đã
lớn hơn nhiều lần). Kết luận: **DB chịu được, không phải chỗ lo.** Điều kiện duy nhất: ảnh KHÔNG vào Postgres (bài học
ảnh hỗ trợ 27/09: phình WAL/backup + egress DB).

**Ảnh mới là chi phí thật, nhưng rẻ:** nén phía trình duyệt về ≤ 1.600 px / ≤ 400 KB (mặc định tự chọn, Shopee khuyên
1024×1024, TikTok ≤ 5 MB) → 9 ảnh bìa + ≤ 12 ảnh mô tả ≈ **2–4 MB/SP** (xấu nhất 8 MB). 1.000 SP ≈ 2–4 GB; gói Pro có 100 GB
→ **~25.000–50.000 SP** mới chạm; vượt thì Supabase tính 0,021 USD/GB/tháng (bảng giá Supabase, anh xác nhận ở Billing) =
thêm 100 GB ≈ 2 USD/tháng. Egress: mỗi gian đăng kéo ảnh 1 lần (3 gian × 3 MB) — 250 GB/tháng đủ cho ~25.000 lượt đăng.
Chính sách đề xuất (mặc định tự chọn, chưa có căn cứ khách): giữ ảnh gốc **vĩnh viễn** để sau này "đăng lại gian mới"
không phải tải lại (đúng mục đích mở gian nhanh), **trần theo gói** (vd Free 50 SP có ảnh, gói trả 5.000) để một khách
không nuốt kho tệp; cron xóa ảnh của job DRAFT bỏ dở > 30 ngày.

### 24.3 Tác động nghiệp vụ — chỗ em phản biện

1. **Lưu kho và nối là HAI việc khác nhau (anh chỉnh lại 30/10 chiều, em ghi nhận):** *lưu kho* = tạo dòng `Product`
   (mã, tên, phân loại, số lượng, ảnh bìa, giá vốn mặc định); *nối* = `ChannelProduct.productId`, chỉ là cầu để **tồn kho**
   chảy hai chiều (đơn sàn về trừ tồn kho; bật đồng bộ gian thì đẩy tồn kho lên sàn) và để giá vốn mặc định kho làm dự
   phòng. **Tài chính KHÔNG cần nối:** giá vốn hiệu lực của SKU sàn = `ChannelProduct.costPrice` khách nhập theo từng
   gian ở Tài chính → Mapping giá vốn (luật 11/10), kho chỉ quản số lượng. Em đã nói sai ở bản đầu rằng "không nối thì giá
   vốn/Lãi-Lỗ trống" — sai, Lãi/Lỗ chạy bằng giá vốn của gian. Không nối chỉ còn hai hệ quả: (a) tồn kho và tồn sàn của SP
   mới sống độc lập cho tới khi khách bấm Tự khớp (trùng mã chắc chắn vì cùng một mã) hoặc nối tay; (b) số "SP sàn chưa
   nối" tăng thêm đúng số SP vừa tạo. **Chốt theo anh: KHÔNG nối**; khách muốn nối thì bấm Tự khớp như mọi SP khác.
2. **Giá vốn:** khách nhập theo từng gian ở Tài chính → Mapping giá vốn sau khi SP đã lên sàn (như mọi SP sàn khác); ô
   "Giá vốn mặc định" trong form chỉ ghi vào SKU kho, tùy chọn.
3. **Phân loại:** form phải cho nhóm × giá trị (Màu × Size) → tự sinh tổ hợp, mỗi tổ hợp 1 SKU/giá/tồn/ảnh; trần theo sàn
   đã có trong `rules.ts` (Shopee 2 nhóm/50 tổ hợp, TikTok 3/100, Lazada 2/100). Mã SKU trùng → cảnh báo (mục 23).
4. **Tổng kho ghi khi nào:** đề xuất ghi **ngay khi bấm Đăng** (trước khi sàn trả lời) để khách thấy SP trong Hàng hóa
   kể cả khi sàn PENDING/lỗi; sàn từ chối thì SP kho vẫn còn, khách sửa rồi đăng lại — khỏi tạo trùng (`skuCode` unique
   theo chủ shop đã chặn).
5. **Không đụng** Vị trí kho (chốt 24/09), không đổi luật nối theo mã cho SP sàn có sẵn.

### 24.4 Cách làm nếu anh chốt — 3 lát, ước ~3 ngày công

- **Lát A — Form "Tạo mới" (~2 ngày):** nút thứ 3 trên thanh nguồn → form một trang: tên, mô tả (textarea + ảnh mô tả),
  ảnh bìa ≤ 9 (tải lên → nén canvas → `POST /api/sao-chep-san-pham/images` → bucket mới `product-images`, private, signed
  URL), nhóm phân loại × giá trị → bảng tổ hợp (SKU/giá/tồn/ảnh), cân nặng, kích thước, giá vốn tùy chọn. Bấm "Tiếp" →
  `createJob` với `sourceType: MANUAL` (enum thêm 1 giá trị = migration nhỏ, bảng listing_copy_jobs không ai khóa) và
  `source` Json như hai nguồn kia → **toàn bộ bước 2 (gian, danh mục gợi ý, thuộc tính, thương hiệu, vận chuyển, Đăng,
  hàng đợi, Chờ sàn duyệt) dùng lại 100 %**.
- **Lát B — Ghi Tổng kho (~0,5 ngày):** lúc Đăng, tạo `Product` mỗi phân loại qua lõi của `POST /products` (groupKey,
  variantName, imageUrl = bìa, giá bán, tồn, giá vốn nếu có); KHÔNG nối (anh chốt 24.3-1).
- **Lát C — Dọn + trần (~0,5 ngày):** cron xóa ảnh job DRAFT > 30 ngày, trần ảnh theo gói, HQ hiện dung lượng bucket.
- Gộp luôn mục 7 lát 3 ("chép từ kho có trình soạn đầy đủ"): nguồn kho mở cùng form này với dữ liệu điền sẵn.

**Chờ anh chốt:** (1) ~~nối hay không~~ → KHÔNG nối, đã chốt; (2) giữ ảnh vĩnh viễn + trần theo gói, hay xóa
sau khi đăng xong; (3) làm lát A ngay hay để sau khi khách Bunchar/Hi.Bé test xong đợt sao chép.

### 24.5 Giao diện + quy chuẩn sàn cho form "Tạo mới" (30/10/2026 chiều, anh hỏi; anh: "chuẩn SKU từ đầu thì sau này khách muốn liên kết rất thuận tiện")

**Nguyên tắc:** form soạn MỘT lần theo **chuẩn chung chặt nhất của 3 sàn**, không bắt khách biết sàn nào đòi gì; phần
khác nhau theo sàn (danh mục, thuộc tính, thương hiệu, vận chuyển) để nguyên ở **bước 2 hiện có** theo từng gian. Một nút
"Tiếp: chọn gian" → bước 2 → "Đăng". Khách thấy sàn nào đạt/chưa đạt qua thẻ "Đạt chuẩn sàn" sống bên phải, không phải
đọc bảng số.

**Bố cục (theo KiotViet mà khách khen ở mục 21-3, dùng PageHeaderBand + PageTabs, chữ 14 px, dark theo token):** trang
nút nguồn "Tạo sản phẩm mới" ngay trong Bước 1 của `/operations-assistant/copy-listing` (không có route `/new` riêng) — biểu mẫu dài một cột 720 px, **mục lục neo bên phải** (5 khối, cuộn tới khối
nào sáng mục đó) + thẻ "Đạt chuẩn sàn" dính dưới mục lục:

| Khối | Ô | Kiểm tra sống (chuẩn chung 3 sàn, số từ `rules.ts` + KHAO-SAT mục 4) |
|---|---|---|
| 1. Thông tin | Tên · Mô tả (chữ thuần, giữ xuống dòng) · Ảnh mô tả ≤ 12 | Tên **25–120 ký tự** (Shopee ≤120, TikTok ≥25; bộ đếm "87/120 · Shopee ✓ TikTok ✓ Lazada ✓"); mô tả ≥ 20, ≤ **3.000** nếu muốn Shopee (TikTok 10.000, Lazada 25.000 — quá 3.000 chỉ cảnh báo "Shopee sẽ cắt") |
| 2. Ảnh | Kéo thả ≤ **8** (Lazada ≤8, Shopee/TikTok ≤9), ảnh 1 = bìa, sắp xếp | Nén canvas ≤ 1.600 px / ≤ 400 KB (mặc định tự chọn); dưới 500×500 → cảnh báo mờ (Shopee khuyên ≥500, TikTok ≥300 — số trợ giúp sàn, chưa kiểm API) |
| 3. Phân loại | Nhóm × giá trị (≤ **2 nhóm**, ≤ **20 giá trị/nhóm**, ≤ **50 tổ hợp** cho đủ 3 sàn; nhóm 3 / >50 = "chỉ TikTok") → bảng tổ hợp: Đăng · Phân loại · **Mã SKU** · Giá · Tồn · Ảnh phân loại | Không phân loại = 1 dòng; giá > 0 làm tròn 100 đ; tồn ≥ 0 |
| 4. Vận chuyển | Cân nặng (g) · Dài × Rộng × Cao (cm) | Cân nặng bắt buộc cả 3; kích thước bắt buộc Lazada, Shopee/TikTok "điền thì đủ 3 số" (luật `dimensions` sẵn) |
| 5. Kho | Giá vốn mặc định (tùy chọn) · ghi chú "SP sẽ có trong Tổng kho, chưa nối gian" | Không nối (24.3-1) |

**Mã SKU — chỗ anh nhấn mạnh, làm chặt ngay từ form:**
- **Mã gốc** 1 ô (vd `TC113`) + tự sinh mã phân loại theo quy tắc Nối SKU nhanh đã có (`MÃ GỐC-ĐUÔI`, đuôi = chữ cái đầu
  giá trị không dấu, vd `TC113-DEN-M`), khách sửa tay từng ô được. Mã = `trim`, hoa/thường không phân biệt khi so.
- **Bắt buộc mỗi phân loại một mã riêng** (ở đây không phải sửa bài sàn có sẵn nên không áp cảnh báo mục 23 — chặn hẳn).
- **Kiểm trùng sống với kho** (`Product.skuCode` unique theo chủ shop) **và với mọi gian đã nối** (`ChannelProduct.channelSku`):
  trùng → ô đỏ "Mã đã có ở Tổng kho / gian X" + gợi ý `-2`. Nhờ vậy khi khách bấm Tự khớp sau này, SP khớp trùng mã chính
  xác, không rơi vào ca mã trùng → đuôi tên (sku-key.ts).
- Ký tự cho phép: chữ/số/`-`/`_`/`.`; dài **6–50 ký tự** (TikTok seller_sku 6–50 theo KHAO-SAT mục 4; Shopee/Lazada rộng
  hơn — lấy mức chặt). Mã < 6 ký tự (vd `JS051` = 5) → cảnh báo "TikTok đòi ≥ 6", tự gợi ý thêm đuôi phân loại.

**Thẻ "Đạt chuẩn sàn"** (bên phải, cập nhật mỗi lần gõ): 3 dòng Shopee / TikTok / Lazada, mỗi dòng ✓ xanh hoặc danh sách
ngắn "Tên < 25 ký tự · Thiếu kích thước"; tính bằng đúng `computeMissing` phần không cần danh mục (tái dùng hàm thuần, FE
gọi API `POST /sao-chep-san-pham/check` debounce 300 ms, hoặc port nhỏ sang FE). Khách chưa đạt sàn nào vẫn bấm Tiếp được
— bước 2 chặn như hiện nay (cảnh báo, không khóa cứng).

**Sau khi bấm Đăng ở bước 2:** tạo `Product` kho từng phân loại (groupKey, variantName, imageUrl = bìa, giá bán, tồn, giá
vốn mặc định) **trước** khi vào hàng đợi; job `sourceType MANUAL`; kết quả từng gian + "Chờ sàn duyệt" như cũ. Khách muốn
đăng lại gian mới sau này: mở Lịch sử → "Đăng thêm gian" (nguồn Json + ảnh Storage còn nguyên).

**Kiểm trước khi giao (luật 30/10):** seed rộng nhất = tên 120 ký tự, 2 nhóm × 20 giá trị = 50 tổ hợp, 8 ảnh, mô tả 3.000;
đo JS 1280 / 1440 / 1700 sáng + tối, không `<select>` gốc, mục lục neo không che bảng ở 1280.

**Ước công (cập nhật):** form + kiểm sống + tải ảnh ~2 ngày; ghi kho + MANUAL + hàng đợi ~0,5; dọn ảnh + trần gói ~0,5;
"Đăng thêm gian" từ Lịch sử ~0,5 → **~3,5 ngày**.

### 24.6 ĐÃ LÀM — lát A (form Tạo mới) + lát B (ghi Tổng kho) trên LOCAL (30/10/2026 chiều, anh: "Thiết kế trên local trước") — CHƯA PUSH

**Backend**
- `prisma` enum `ListingCopySourceType` thêm `MANUAL` (migration `20261030160000_listing_copy_manual_source`, `ADD VALUE IF NOT EXISTS`;
  DB dev áp bằng `prisma db execute --schema`). Job MANUAL: `sourceChannelId/sourceItemId/sourceGroupKey` null, `source = { ...NormalizedListing,
  manual: { costPrice } }` (`ManualSource`, adapter chỉ đọc phần listing).
- `services/listing-copy/manual.ts`: `parseManualListing(body)` (trần `MANUAL_LIMITS`: ảnh 9, ảnh mô tả 12, 3 nhóm, 100 tổ hợp; SKU
  `SKU_PATTERN` 6–50 ký tự chữ/số/-/_/.; mỗi phân loại một mã — chặn hẳn; số tổ hợp phải khớp nhóm × giá trị; URL ảnh phải http(s)),
  `checkManualDraft(listing)` (computeMissing 3 sàn, requirements null, bỏ mã bước 2 category/brand/logistics/sku_exists),
  `findTakenSkus(ownerId, skus)` (Product.skuCode + ChannelProduct.channelSku mọi gian của chủ shop, không phân biệt hoa thường),
  `ensureWarehouseProducts(ownerId, actorId, source, {allowCost})` (mỗi phân loại ĐANG ĐĂNG = 1 `Product`: skuCode hoa, productName,
  variantName, groupKey qua `productGroupKey`, costPrice (nhân viên → 0), sellingPrice, imageUrl = ảnh phân loại ?? bìa; tồn ban đầu qua
  `applyStockDelta` IMPORT "Tạo từ Sao chép sản phẩm (Tạo mới)"; mã đã có → bỏ qua, bấm Đăng lại không tạo trùng).
- `service.ts`: `CreateJobInput.sourceType` + `manual`; `SubmitOptions {actorId, allowCost}` cho `submitJob`/`submitBatch` (route truyền
  `req.userId` + `canSeeFinancials`); `submitJob` job MANUAL → ghi Tổng kho **trước** khi vào hàng đợi (log `[listing-copy] Tạo mới <job>: ghi
  Tổng kho N SKU`); **`linkNewListing` nguồn MANUAL → `productBySku` rỗng = KHÔNG nối** (24.3-1) — dòng ChannelProduct tạo ra `productId` null.
- `routes/listing-copy.ts`: `POST /jobs` nhận `sourceType MANUAL` + `listing` (kiểm trùng mã với kho/gian ngay, 400 "Mã SKU đã có: … (Tổng kho)");
  `POST /check` → `{byPlatform}` (form chưa đủ cấu trúc → `{byPlatform: null, reason}`); `POST /sku-check` → `{taken: [{sku, where}]}`;
  `POST /images` (express.raw image/jpeg|png|webp, trần 1 MB) → Supabase Storage bucket **công khai** `product-images` (`lib/supabase-storage.ts`
  thêm cờ `public` + `productImages.upload` trả URL bền `…/object/public/product-images/<owner>/<yyyymm>/<uuid>.jpg`); local chưa có
  `SUPABASE_URL` → ghi `backend/.local-uploads/` (gitignore) và `app.ts` phục vụ `/local-uploads` (chỉ ngoài production); `GET /manual-limits`.
- Test `__tests__/manual.test.ts` 8 ca (parse đủ trường/bỏ trùng, 3 lỗi cấu trúc, 4 ca SKU, URL/cân nặng/kích thước, chuẩn sàn 3 ca) +
  listing 45/45; tsc sạch.

**Frontend**
- `lib/compress-image.ts` tách từ hộp hỗ trợ (`compressImage` ≤ 1.600 px / ≤ 400 KB + `imageDimensions`); support-request-dialog import lại.
- `lib/api.ts`: `CopyListingManualPayload`, `createCopyListingManualJob`, `checkCopyListingDraft`, `checkCopyListingSkus`, `uploadCopyListingImage`;
  `sourceType` thêm `"MANUAL"`.
- `copy-listing/manual-product-form.tsx` (mới): grid `lg:[1fr_240px]`, 5 khối `<section id>` + mục lục neo (IntersectionObserver) + thẻ
  "Đạt chuẩn sàn" (POST /check debounce 400 ms, nhãn qua `missingLabel` với ctx trần từng sàn) + dòng blocker. Ảnh: input ẩn → nén →
  upload → lưới 80 px, "Bìa", "Đặt làm bìa", "Nhỏ" (< 500 px), bỏ; ảnh mô tả riêng; ảnh từng phân loại trong bảng. Phân loại: nhóm × chip giá
  trị (Enter/`,`/blur thêm), tổ hợp sinh tự động; mã gốc → `skuFromRoot` (chép quy tắc backend), sửa tay từng dòng, "Áp lại mã theo mã gốc";
  lỗi SKU từng dòng (trống / < 6 / > 50 / ký tự / trùng trong bài / "Đã có ở Tổng kho|gian X" qua POST /sku-check debounce 500 ms); giá
  chung + tồn chung áp dòng chưa sửa; cột Đăng bỏ phân loại. Vận chuyển: cân nặng (nhãn "Bắt buộc 3 sàn"), kích thước ("Lazada bắt
  buộc"). Tổng kho: giá vốn mặc định (ẩn với nhân viên) + ghi chú "chưa nối với gian — bấm Tự khớp".
- `copy-listing-page.tsx`: nút nguồn thứ 3 **"Tạo mới"**; `NewCopy` giữ `manual {payload, summary}`; bước 2 chọn gian dùng chung; chân
  "1 sản phẩm (N phân loại) × M gian đích" / "Sản phẩm mới: <lý do chưa gửi>"; nút "Tiếp: xem trước theo gian" → `createCopyListingManualJob`
  → BatchView như cũ (nhãn nguồn "Tạo mới trong Hubsell"; Lịch sử "Tạo mới").

**Kiểm local (30/10 14:00–14:15, backend-http 4010 + frontend-http 3010, tài khoản seed, gian "Demo Shopee" adapter giả lập):**
- Điền form bằng JS (tên 77 ký tự, mô tả, Màu × Size = 6 tổ hợp, mã gốc TC113 → `TC113-DEN-M`…, 3 ảnh bìa + 1 ảnh mô tả nạp qua
  DataTransfer → 4 tệp vào `/local-uploads`, ảnh 300 px gắn "Nhỏ"), thẻ Đạt chuẩn sàn 3 ✓, chân "1 sản phẩm (6 phân loại) × 1 gian".
- Tiếp → đợt tạo, nguồn "Tạo mới trong Hubsell · 6 phân loại · 3 ảnh", danh mục gợi ý 95 %, thiếu Chất liệu/Xuất xứ → Bổ sung + Lưu gian →
  Đăng → `[listing-copy] Tạo mới …: ghi Tổng kho 6 SKU`; DB: 6 `Product` (variantName, cùng groupKey, cost 120.000, giá 199.000, tồn 10,
  ảnh bìa), target LISTED `SP44258475`, 6 `ChannelProduct` Demo Shopee `externalId SP44258475-n`, **`productId` null** (không nối, đúng chốt).
- Kiểm trùng sống: quay lại form gõ `TC113-DEN-M` → "Đã có ở Tổng kho"; gõ `TC113` → "Ngắn hơn 6 ký tự (TikTok đòi ≥ 6)"; nút Tiếp khóa
  "Sửa mã SKU còn lỗi".
- Đo JS 1280 / 1440 / 1700 + tối (class `.dark`): 0 ô tràn sau khi sửa bảng phân loại `table-fixed` + cột 6/20/30/18/13/13 % + ô `px-2`
  (trước đó ô Giá 69 px cắt "19900|" ở 1280). Khung chính rộng hơn 32 px là `PageHeaderBand` lề âm sẵn có, không phải lỗi mới. Dưới 1024 px
  mục lục rơi xuống dưới form (grid 1 cột) — chấp nhận, trang này không dùng trên điện thoại.
- Bẫy khi test: backend `https://localhost:4000` cert tự ký bị trình duyệt pane chặn → dùng cặp `backend-http`/`frontend-http`; `backend-http`
  vai `web` KHÔNG chạy worker → bật thêm `backend` (vai all) để hàng đợi `listing.copy` xử lý.

**Chưa làm / chờ anh:** lát C (cron xóa ảnh job DRAFT > 30 ngày, trần ảnh theo gói, HQ hiện dung lượng bucket); "Đăng thêm gian" từ Lịch sử;
chưa kiểm trên gian thật (Shopee/TikTok/Lazada thật với ảnh từ Supabase Storage — bucket `product-images` tự tạo lần đầu gọi, cần
`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` trên Render, đã có cho ảnh hỗ trợ); form chưa soi trên Safari/macOS thật.

### 24.7 ĐÃ LÀM — lát C: ghi nhận ảnh + trần theo gói + cron dọn + HQ (30/10/2026 chiều, anh "Làm luôn lát C") — kiểm local, CHƯA PUSH

- **Bảng `listing_image_uploads`** (migration `20261030170000_listing_image_uploads`, RLS bật): `userId, storage ("supabase"|"local"),
  path, url (unique), bytes, jobId? (→ listing_copy_jobs ON DELETE SET NULL), createdAt`. `POST /images` ghi một dòng mỗi ảnh;
  `POST /jobs` MANUAL gắn `jobId` cho mọi URL trong listing (ảnh bìa + mô tả + ảnh phân loại) của chính chủ shop chưa gắn job khác.
- **Trần ảnh theo gói** (`services/listing-copy/images.ts` `PRODUCT_IMAGE_QUOTA`, **mặc định tự chọn, chưa có căn cứ khách**): bậc 1
  200 · 2 1.000 · 3 3.000 · 4 10.000 · 5 30.000 · 6 không giới hạn; chưa có thuê bao = không giới hạn (cùng luật plan-enforcement). Đếm
  = số dòng đang lưu của chủ shop (ảnh của lượt đã đăng giữ vĩnh viễn nên cũng tính). Chặn CỨNG tại `POST /images` → 403 "Gói hiện tại
  cho tối đa N ảnh sản phẩm, đang dùng M…". `GET /manual-limits` trả thêm `imageQuota {used, max}` → form khối Ảnh hiện "Gói của bạn:
  đã lưu 0/200 ảnh sản phẩm" (vàng khi chạm trần).
- **Cron dọn** (`cleanupListingImages`, gọi trong `workers/log-cleanup.ts` mỗi 24 giờ, log `[Log-cleanup] Ảnh sản phẩm Tạo mới: …`):
  ảnh mồ côi không gắn job quá **2 ngày** → xóa tệp (Supabase `productImages.delete` / đĩa local) + dòng; job MANUAL còn **DRAFT quá 30
  ngày** → xóa ảnh rồi xóa job (targets cascade). Mỗi lượt ≤ 200 ảnh mồ côi + 50 job nháp. Ảnh của job đã Đăng (mọi trạng thái khác DRAFT)
  **không bao giờ xóa** (anh chốt 30/10: đăng lại gian mới không tải lại).
- **HQ Sức khỏe** (`platform-health.collectInfra().productImages`): thẻ "Kho ảnh sản phẩm (Tạo mới)" — ảnh đang lưu · MB, chủ shop có
  ảnh, ảnh chưa gắn lượt tạo; backend cũ/bảng chưa migrate → null, thẻ ẩn.
- **Kiểm local:** test `images.test.ts` 3 ca (trần theo bậc, bậc lạ rơi về bậc 1, quotaExceeded) → listing-copy + listing 48/48; tsc BE+FE
  + eslint sạch. Chạy thật `cleanupListingImages` với dữ liệu giả (1 ảnh mồ côi 40 ngày + 1 ảnh mồ côi mới + 1 job DRAFT 40 ngày có 1 ảnh)
  → xóa đúng 1 ảnh mồ côi cũ + 1 job + 1 ảnh, giữ ảnh mới. Tải ảnh qua form → dòng `listing_image_uploads` storage local 4.507 byte; bấm
  Tiếp → `jobId` gắn đúng job "Áo thun nam ANO… AT207". Form hiện "0/200" (tài khoản seed gói bậc 1).
- Chưa làm: "Đăng thêm gian" từ Lịch sử; chưa kiểm gian thật + bucket Supabase thật (tự tạo public lần gọi đầu).

## 25. Khách Bunchar lần 3: gõ "BUNCHAR" ở danh mục Thuốc nhuộm tóc ra 0 hãng, Enter làm mất chữ (30/10/2026 chiều, anh chuyển ảnh Safari tối) — ĐÃ SỬA UX + LOG, GỐC CHƯA CHẮC

Ảnh: ô Thương hiệu gõ `BUNCHAR`, hộp xổ chỉ còn "Không có thương hiệu (No Brand)" (đã tìm xong, không phải đang tải), danh mục
Sắc Đẹp > Chăm sóc tóc > Thuốc nhuộm tóc, gian Shopee. Khách: *"KiotViet thì có; gõ đủ ký tự rồi Enter thì mất, không đăng được."*

- **Đọc lại mã sau bản 24 (b4a69445):** danh sách đã lật hết trang + đệm 6 giờ; lỗi mạng/sàn thì FE hiện "Không thấy thương hiệu nào",
  còn ảnh hiện No Brand = backend trả 200 với **0 hãng khớp** → Shopee `get_brand_list(category_id = Thuốc nhuộm tóc, status = 1)`
  thật sự không có "BUNCHAR". Ba giả thuyết, CHƯA kiểm: (a) thương hiệu khách đăng ký với Shopee đang **chờ duyệt** (status 2, mình
  chỉ lấy 1); (b) thương hiệu chỉ gắn với danh mục khác (Shopee gắn brand theo danh mục), KiotViet hiện vì ô thương hiệu của họ là
  danh mục riêng, không phải danh sách Shopee theo lá; (c) danh mục này quá 10.000 hãng bị cắt (ít khả năng, chữ B ở đầu).
- **Đã sửa chắc chắn:** `brand-combobox.tsx` — không khớp hãng nào thì **Enter không chọn gì** (trước đó chọn No Brand rồi xóa chữ),
  chữ đã gõ **giữ nguyên** khi đóng hộp (chọn xong mới xóa), dưới danh sách ghi *"Sàn không có thương hiệu “BUNCHAR” trong danh mục
  này. Shopee chỉ nhận thương hiệu đã đăng ký với sàn cho đúng danh mục — chọn Không có thương hiệu, hoặc đăng ký thương hiệu trên
  Seller Centre rồi quay lại."*
- **Log chẩn đoán (Render):** `[listing-copy] Shopee get_brand_list danh mục <id>: N thương hiệu / P trang (đệm 6 giờ)` khi lật xong, và
  `[listing-copy] Shopee brand "BUNCHAR" không khớp trong danh mục <id> (gian …): danh sách N thương hiệu` khi 0 khớp → lần khách thử
  tiếp sẽ biết danh sách có đủ không.
- **Chờ anh:** (1) anh hoặc khách mở Shopee Seller Centre → Thêm sản phẩm → danh mục Thuốc nhuộm tóc → ô Thương hiệu gõ BUNCHAR:
  Seller Centre có cho chọn không? Có → lỗi phía mình (có thể status 2), em sẽ lấy thêm status 2; Không → Shopee chưa gắn brand cho
  danh mục này, khách phải đăng ký thương hiệu (Seller Centre → Thương hiệu) hoặc dùng No Brand — KiotViet "có" chỉ là ô nhập của họ.
  (2) Hoặc anh đăng nhập admin prod để em chạy probe `searchBrands` gian khách đọc thẳng danh sách.
- tsc BE+FE + eslint sạch; commit chờ anh push.
- **Anh bổ sung (chiều muộn):** *"Khách bảo tìm trên Shopee có thương hiệu này — đây là thương hiệu khách đã nộp cho Shopee và được
  chấp nhận rồi."* → loại giả thuyết "không có"; còn lại: hãng đã duyệt nhưng Shopee gắn hãng theo **danh mục khách đăng ký** nên
  danh sách của lá "Thuốc nhuộm tóc" không có, hoặc danh sách mình lật thiếu. **Làm 2 việc (commit chờ push):**
  1. **Hãng đang dùng trên gian** — `getShopUsedBrands` (listing-api): lấy ≤ 50 item id từ `ChannelProduct.externalId` 200 dòng mới nhất
     của gian → `get_item_base_info` 1 call → gom `brand {brand_id, original_brand_name}` (bỏ id 0), đệm 6 giờ theo shop;
     `mergeUsedBrands` (brand-search.ts, test) ghép vào danh sách danh mục: trùng id giữ bản danh mục, hãng chỉ có trên gian thêm cuối
     kèm `note` "đang dùng trên gian này — sàn có thể từ chối nếu hãng chưa gắn với danh mục"; FE hộp xổ hiện ghi chú mờ cạnh tên.
     Khách Bunchar đã đăng sản phẩm Shopee mang brand BUNCHAR → gõ "bun" sẽ thấy, chọn được, `brand_id` thật gửi add_item.
  2. **Log chẩn đoán sâu hơn** (`logBrandMiss`, chỉ chạy khi gõ ≥ 3 ký tự mà 0 khớp, không chặn trả lời): số hãng thường của danh
     mục, số hãng bắt đầu bằng chữ cái đầu từ khóa + 6 tên mẫu (chứng minh lật đủ), và hỏi thêm nhóm **chờ duyệt** (`status 2`, đệm
     riêng) xem có khớp không. `getBrands(…, status)` nhận 1|2, khóa đệm theo status.
  - Chưa kiểm gian thật (cần token Shopee). Sau deploy: khách gõ `bun` ở Thuốc nhuộm tóc; log Render có dòng `get_brand_list danh
    mục … status 1: N thương hiệu / P trang` và `brand "BUNCHAR" không khớp …` (nếu vẫn không có trong danh mục) → đọc để chốt
    gốc. Nếu Shopee từ chối add_item vì hãng không gắn danh mục → lỗi sàn hiện ở dòng gian (error-text), khách chọn No Brand hoặc
    gắn thêm danh mục cho thương hiệu trên Seller Centre.

## 26. Khách Bunchar chép TikTok → Shopee: "Shopee từ chối: Sàn không nhận ảnh sản phẩm" (30/10/2026 15:06, anh chuyển ảnh) — CHUẨN HÓA ẢNH TRƯỚC KHI ĐẨY, chi tiết sàn CHƯA đọc

- **Ảnh anh gửi:** dòng gian Shopee "Bunchar Hai…" trạng thái Lỗi, chữ đỏ = bản dịch `error-text.ts` cho lỗi có chữ image
  ("Sàn không nhận ảnh sản phẩm — ảnh phải tải được, đúng cỡ sàn yêu cầu (Shopee ≤ 2 MB, tối thiểu 500×500)…"), chi tiết sàn gấp
  dưới "Chi tiết kỹ thuật sàn trả về" — **chưa đọc được nguyên văn**, ⏳ anh bấm mở gửi em. Nguồn: bài TikTok "Kem Ủ Tóc… BUNCHAR"
  8 ảnh + ảnh mô tả.
- **Việc chắc chắn cần dù nguyên văn là gì:** `lib/image-fetch.ts` trước nay tải ảnh nguyên trạng, không đổi cỡ/nén (ghi rõ "chưa
  có thư viện ảnh"); ảnh gốc TikTok thường 3.000–4.000 px, 3–6 MB hoặc WebP, trong khi Shopee `upload_image` chỉ nhận JPG/PNG
  ≤ 2 MB. → cài **sharp 0.34.3** (prebuilt linux-x64 trên Render), thêm `lib/image-normalize.ts` `normalizeImage(img, rule)`:
  xoay EXIF, bỏ alpha trên nền trắng, xuất JPEG; cạnh dài > maxSide thu về, cạnh ngắn < minSide phóng lên; nặng hơn maxBytes thì hạ
  chất lượng 85→60 rồi thu cạnh ×0,8; ảnh JPEG đã đúng chuẩn trả nguyên. Luật: `SHOPEE_IMAGE` ≤ 2 MB, ≤ 2.000 px, ≥ 500;
  `TIKTOK_IMAGE` ≤ 5 MB, ≤ 4.000, ≥ 300. Áp ở Shopee adapter (ảnh bìa + ảnh mô tả + ảnh phân loại) và TikTok adapter (3 chỗ);
  Lazada dùng `image/migrate` theo URL nên chưa áp (Lazada tự kéo).
- Test `lib/__tests__/image-normalize.test.ts` 4 ca (3.200 px > 2 MB → ≤ 2 MB ≤ 2.000 px; WebP 200 px → JPEG 500; JPEG chuẩn trả
  nguyên; PNG trong suốt → nền trắng + TikTok giữ 3.000) + listing → 43/43; tsc sạch. Chưa kiểm gian thật.
- **Nếu nguyên văn sàn nói chuyện khác** (vd ảnh mô tả quá nhỏ, quá số ảnh, URL TikTok 403) thì xử lý tiếp theo đúng chữ đó — không
  đoán thêm.

## 27. Sửa bài đăng: khách XÓA ảnh cũ / TẢI ảnh mới (30/10/2026 chiều muộn, anh chốt "chỉ cần xóa ảnh cũ, up ảnh mới, 9 ảnh") — ĐÃ CODE, kiểm local

- **Vì sao:** ảnh chép TikTok → Shopee thường mang khung sàn, chữ khuyến mãi cũ, tỉ lệ dọc; sàn đích giới hạn 9 (Lazada 8) mà Hubsell
  tự cắt từ ảnh thứ 10; lỗi ảnh rơi vào một tấm thì khách bỏ tấm đó rồi Đăng lại, không chờ sửa mã. KHÔNG làm công cụ chỉnh ảnh
  (cắt/ghép chữ). Luật giữ: sửa ở bài nguồn áp cho MỌI gian đích của lượt (như tên/mô tả/giá).
- **Backend:** `SourcePatch.images?: string[]` thay toàn bộ danh sách (thứ tự = thứ tự đăng, ảnh đầu = bìa), chỉ http(s), bỏ trùng,
  ≥ 1 và ≤ `MAX_SOURCE_IMAGES = 9` ("Tối đa 9 ảnh (Shopee/TikTok nhận 9, Lazada 8)"); ảnh phân loại trỏ tới ảnh vừa bỏ → `imageUrl`
  null (sàn dùng bìa); `sourceImageUrl` cập nhật theo ảnh đầu; tính lại missing các gian chờ/lỗi như mọi sửa khác. Route PATCH
  `/jobs/:id` nhận `images`, gắn ảnh vừa tải (`attachUploadsToJob`) vào lượt trước khi lưu (cron lát C không coi là mồ côi).
- **FE `SourceEditor`:** lưới 3 cột ảnh có nút ✕ (hiện khi rê chuột), "Đặt làm bìa" cho ảnh không phải đầu, ô "Thêm ảnh" (nén canvas
  ≤ 400 KB → `POST /images` → chuẩn hóa sharp khi đăng), nhãn "Ảnh (n/9)", chú thích "Bỏ ảnh có chữ khuyến mãi cũ…; Lazada chỉ lấy 8 ảnh
  đầu"; `dirty` tính cả ảnh; nút Lưu khóa khi đang tải ảnh; chỉ khi `editable` (gian còn chờ/lỗi).
- **Kiểm local:** lượt nháp AT207 (1 ảnh) → Thêm ảnh 900 px → "Ảnh (2/9)" → Lưu → toast "Đã cập nhật bài đăng…", dòng "2 ảnh"; bỏ ảnh
  cũ → "Ảnh (1/9)" → Lưu → dòng "1 ảnh", thumbnail đổi sang ảnh mới; DB `source.images` 1 URL mới, `sourceImageUrl` = ảnh mới, dòng
  `listing_image_uploads` gắn `jobId`. tsc BE+FE + eslint sạch. Chưa kiểm gian thật.

## 28. Bunchar vẫn lỗi ảnh sau khi thêm ảnh mới (30/10/2026 ~17:45, anh chuyển ảnh + tin nhắn khách) — GỐC THẬT: gian KHÔNG ĐƯỢC SHOPEE WHITELIST ẢNH MÔ TẢ, không phải cỡ ảnh — ĐÃ SỬA

- **Khách nói:** "THÊM ảnh đk rồi nhưng lại báo lỗi ảnh… bên KiotViet xóa hết ảnh, thêm ảnh trên máy vào vẫn đk". Đợt 15:43 (sau khi sharp
  mục 26 đã lên prod 15:21) vẫn "Sàn không nhận ảnh sản phẩm". Anh nghĩ phải co dung lượng ảnh — việc đó mục 26 đã làm, nên không phải gốc.
- **Nguyên văn Shopee (log Render worker, đọc qua Chrome của anh, 2 lượt cùng lỗi):**
  `Shopee add_item lỗi: product.error_param — Parameter is not match the constraints, . : You are not in the whitelist to add images in
  description, can only upload plain text`. Tức: bài TikTok nguồn có ảnh chèn trong mô tả → Hubsell gửi `description_type: extended`
  (mục 13) → Shopee từ chối vì **gian Bunchar chưa được Shopee bật mô tả mở rộng** (tính năng theo whitelist seller, không có API hỏi
  trước). Khách sửa ảnh bài (mục 27) không đụng ảnh mô tả nên sửa mấy lần vẫn lỗi; KiotViet đăng được vì chỉ gửi mô tả chữ. Bản dịch
  `error-text.ts` khớp chữ "images" → gán nhầm thành lỗi cỡ ảnh, làm cả em lẫn khách đi sai hướng một buổi.
- **Sửa (backend):**
  - `shopee-listing-adapter.ts`: `addItemWithPlainTextFallback` — add_item hỏng đúng lỗi whitelist (helper
    `isShopeeDescImageWhitelistError`) → log `[listing-copy] <gian>: Shopee không cho gian này chèn ảnh mô tả … đăng lại mô tả chữ` rồi
    gọi lại add_item KHÔNG kèm `description_type/description_info` (thêm đúng 1 lượt). Nhớ gian 7 ngày trong tiến trình
    (`descImageBlockedUntil`) → lượt sau bỏ qua tải ảnh desc + không thử extended nữa. Ảnh mô tả bị bỏ, bài vẫn lên (giống KiotViet).
  - `error-text.ts`: luật riêng cho whitelist (đứng trước luật ảnh) + **khớp từ khóa trên chuỗi đã bỏ URL** — "Tải ảnh thất bại (HTTP 403):
    https://…/product-images/…" hay URL TikTok `…origin-image.image` từng có thể bị gán nhầm "Sàn không nhận ảnh".
  - `listing-api.ts uploadProductImage`: đọc thêm `response.image_info_list[0]` (Shopee thêm 2022-10: lỗi TỪNG ảnh nằm đây, `error` ngoài
    rỗng) → ném `Shopee upload_image lỗi: <error> — <message> (<tệp>)` thay vì "không trả image_id". Docs upload_image đọc lại 30/10:
    JPG/JPEG/PNG, **≤ 10 MB/ảnh** (không phải 2 MB như mục 26 ghi — trần 2 MB của `SHOPEE_IMAGE` vẫn giữ, an toàn hơn), scene normal tự
    xử lý thành vuông, `ratio` 3:4 chỉ seller whitelist.
- Test error-text +3 ca (whitelist, URL chứa image, lỗi từng ảnh) → listing + image-normalize 46/46; tsc sạch. Local không có gian Shopee
  thật nên fallback chưa chạy thật — ⏳ Bunchar bấm **Đăng lại** dòng Shopee: kỳ vọng log 1 dòng "đăng lại mô tả chữ" rồi LISTED; mô tả
  trên Shopee chỉ có chữ (ảnh mô tả khách tự thêm ở Seller Centre nếu sau này Shopee mở). Nếu Shopee lại báo lỗi khác → đọc nguyên văn
  trước, đừng đoán.
- **Chưa làm (chờ anh):** báo cho khách ngay trong bảng đợt rằng "ảnh mô tả đã bỏ vì gian chưa được Shopee cho phép" (hiện chỉ log);
  nhớ whitelist bền trong DB thay vì RAM tiến trình (worker restart là thử extended lại 1 lần — chỉ tốn 1 add_item).

## 29. Dọn mã sau 25 commit / 10 ngày (30/10/2026 tối, anh yêu cầu "rà soát cẩn thận, dọn code thừa, cây chuyên nghiệp") — ĐÃ LÀM, kiểm local

Hai subagent rà chỉ đọc backend + frontend (mã chết, trùng, nhập ngược tầng, RAM, test, đặt tên) rồi dọn theo danh sách. Không đổi
hành vi với khách trừ các điểm ghi rõ ở cuối.

### Backend — cây mới
```
lib/            ttl-cache.ts (đệm TTL có TRẦN số khóa 500 + dọn hết hạn — tách khỏi image-fetch), paginate.ts (collectPages — tách
                khỏi brand-search), tree.ts (pathToRoot — thay 4 bản "đi ngược cha" ở route + 2 listing-api + job-edit)
marketplace/listing/
  types.ts        bỏ searchCategories (+ CategoryNode) khỏi ListingAdapter — chỉ probe cũ gọi
  registry.ts     giữ nguyên luật; header ghi rõ gian demo người duyệt (seed-isv-reviewer, KHÔNG token) cố ý đi mock trên prod
  upload-images.ts  prepareImage + uploadImages — thay 6 vòng tải→chuẩn hóa→đẩy ảnh ở adapter Shopee/TikTok
  infer-options.ts  inferOptions tách từ services/source.ts (mock adapter từng nhập ngược services → marketplace)
  rules.ts        bỏ MISSING_LABELS / WARNING_LABELS (FE là nguồn nhãn duy nhất — shared.ts); bỏ export kiểu nội bộ
  error-text.ts   bỏ splitListingError (FE có bản riêng); regex whitelist không export
  mock-listing-adapter.ts  tự dựng listing từ ChannelProduct (buildListingFromChannelRows chuyển vào), normalizeText dùng chung
  *-listing-adapter.ts     header "lát 1b chưa kiểm" → đã đăng thật (Lazada vẫn ghi chưa kiểm); TikTok nhập tĩnh getProduct
services/listing-copy/   service.ts 748 dòng TÁCH thành:
  errors.ts       ListingCopyError (phá vòng nhập manual ↔ service)
  parse.ts        str / num / urlList (route + manual + job-edit dùng chung — bỏ 2 bản urlList)
  json-fields.ts  json / asListing / asRecord / asStringArray / targetState (thay 3 bản dựng state gian đích)
  job-view.ts     JobView + getJob
  job-edit.ts     createJob / updateJobSource / updateTarget / reevaluate / evaluateTarget
  job-submit.ts   submitJob + enqueueTarget
  job-worker.ts   processTarget / linkNewListing / rollupJob + rollupStatus THUẦN (batch.ts dùng chung, có test)
  images.ts       thêm LOCAL_UPLOAD_DIR / LOCAL_UPLOAD_ENABLED (app.ts + cron dọn từng nhập từ ROUTE — ngược tầng)
  source.ts       chỉ còn danh sách nguồn + listing từ kho; gom 2 vòng nhóm/tóm tắt thành summarize + groupBy
integrations/*/listing-api.ts
  TtlCache từ lib/ttl-cache; Shopee getBrands đổi thứ tự (…, status, cfg); bỏ tham số coverImageId / imageUris không ai truyền;
  ĐỆM THÊM get_attribute_tree (6h/gian+danh mục), get_channel_list (15 phút/gian), TikTok attributes + rules (6h), Lazada
  attributes (6h) → mở đợt 50 SP × M gian không còn gọi sàn hàng trăm lượt (getJob hỏi mỗi gian đích mỗi lần mở)
routes/listing-copy.ts   sendError cho mọi route (bỏ 7 khối if instanceof lặp); bỏ GET /jobs/:id + POST /jobs/:id/submit (FE không gọi);
  ownChannel() dùng chung; pathToRoot cho category-tree
routes/listing-copy-probe.ts  XÓA → scripts/probe-listing-adapter.ts (mục 10); app.ts bỏ mount + requirePlatformAdmin không dùng
```
Test: đổi tên `review-check.test.ts` → `tiktok-listing-adapter.test.ts` (test hàm của adapter); tách `attribute-names-vi.test.ts`,
`infer-options.test.ts`; test mới `registry` (4), `job-worker.rollupStatus` (3), `lib/ttl-cache` (3), `lib/paginate` (4),
`lib/tree` (2), `integrations/shopee-listing-api` (pickStockLocationId + categoryPath). Tổng 16 tệp / 69 ca xanh, tsc sạch.

### Frontend — `components/operations/copy-listing/` (phẳng theo quy ước repo), `copy-listing-page.tsx` 1.964 dòng → 15 tệp
```
copy-listing-page.tsx   vỏ: PageTabs + chuyển NewCopyStep / BatchView / BatchHistory (58 dòng)
new-copy-step.tsx       state dùng chéo 2 bước (gian nguồn, SP đã tick, gian đích) + "Xem trước"; làm tươi Lịch sử sau khi tạo đợt
source-picker.tsx       bước 1 nguồn gian / kho: chọn sàn→gian, tìm, bảng tick, pager, nút Lấy SP mới (remount theo sourceType)
target-picker.tsx       bước 2: Segmented lọc sàn + tìm gian + chọn tất cả
batch-view.tsx          đợt: BatchView (poll 2 s bằng refetchInterval thay setInterval) + BatchJobRows + BatchTargetRows + TargetErrorRow
source-editor.tsx       Sửa bài đăng (ảnh qua image-grid, tên/mô tả, bảng phân loại, tự đặt mã)
target-editor.tsx       Bổ sung gian (EditorField cấp module thay closure field())
category-cascade.tsx    xổ cha → con (giữ nạp tay có chủ đích — loadedFor chặn nạp lại)
batch-history.tsx       tab Lịch sử
image-grid.tsx          ImageGrid + useImageUploads + uploadImageFile — DÙNG CHUNG Sửa bài đăng & form Tạo mới (trước 2 bản;
                        Sửa bài đăng nay cũng revoke objectURL + nhãn "Nhỏ")
primitives.tsx          StepTitle, ChannelChip, StatusChip, Thumb, PagerFooter, RequiredPill, FieldLabel + hằng class
                        (ROW_ACTIVE, PANEL, EDIT_BTN_RED, WARN_INPUT, BAD_INPUT…)
shared.ts               (thay labels.ts) nhãn missing/warning/status, splitListingError, brandLabel, isOpen, anyRunning,
                        duplicateSkus, SKU_PATTERN, PLATFORM_ORDER, MAX_LISTING_IMAGES
manual-product-form.tsx  515 dòng (từ 731): trần form đọc từ GET /manual-limits (bỏ HARD chép tay; đợi tải rồi mới dựng)
manual-variant-table.tsx · manual-platform-check.tsx  tách từ form
brand-combobox.tsx      giữ
```
Dùng chung mới: `components/ui/segmented.tsx` (Segmented control, từng nằm trong trang), `components/ui/textarea.tsx` (shadcn —
2 bản chuỗi class textarea trùng nguyên văn), `lib/text.ts` thêm `stripDiacritics` (3 bản NFD bỏ dấu), `lib/api.ts` thêm
`apiErrorMessage(err)` (thay errorText cục bộ; nơi khác dọn dần), `query-keys` thêm `copyListingSourcesAll / BatchesAll /
ManualLimits`. Bỏ `submitCopyListingJob` (0 chỗ gọi), `createCopyListingBatch.sourceType` chỉ còn CHANNEL|PRODUCT, 2 hằng
compress-image không export. tsc + eslint sạch.

### Điểm ĐỔI HÀNH VI (nhỏ, đã kiểm local)
- Tạo đợt / Tạo mới xong làm tươi tab Lịch sử ngay (trước: cache 30 s nên mở Lịch sử chưa thấy đợt vừa tạo).
- Đợt: job cùng mili-giây xếp thêm theo id → thứ tự ổn định giữa các lần nạp (trước có lúc đảo sau khi Lưu bài đăng).
- enqueueTarget: hàng đợi chưa sẵn sàng thì chỉ chạy tại chỗ ngoài production; production trả 503 "Hàng đợi đăng chưa sẵn sàng".
- Cache sàn: thêm đệm attribute tree / logistics (xem trên) — khách bật/tắt kênh vận chuyển trên Seller Centre thấy sau ≤ 15 phút.

### GIỮ nguyên có lý do (agent đề xuất, em không làm)
- Mock trên prod: gian không token = tài khoản demo người duyệt app (seed-isv-reviewer), gian thật không bao giờ bị xóa token.
- `processTarget` vẫn nhận RUNNING (thử lại sau crash; không nhận thì target kẹt RUNNING vĩnh viễn) — có thể tạo trùng nếu crash SAU khi
  sàn đã tạo, hiếm, chấp nhận.
- `descImageBlockedUntil` 7 ngày trong RAM (mục 28): sai lệch tối đa 1 add_item thừa / tiến trình / 7 ngày.
- Prisma trong `shopee-listing-adapter` (hãng đang dùng): marketplace/ đã có adapter khác dùng Prisma, không đáng thêm cổng.
- `CategoryCascade` + `BrandCombobox` nạp tay thay vì useApiQuery: logic loadedFor / debounce có chủ đích, đang chạy đúng.
- `COMMON` / `PLATFORM_CTX` trong form Tạo mới chép từ rules.ts: nhãn nói số ngay khi gõ, không chờ mạng.
- Tên 3 kiểu: backend `listing-copy`, FE/quyền `copy-listing`, URL `sao-chep-san-pham` — ghi ở đầu route + khối api.ts, không đổi.

### Kiểm local (demo@hubsell.tech, 3 gian giả lập, 1280 + dark)
Tạo đợt 2 SP × 2 gian → Sửa bài đăng (đổi tên, Lưu) → Bổ sung gian TikTok (danh mục xổ sẵn, cân nặng, Chất liệu, Lưu → "Đủ điều
kiện") → Đăng 1 lượt → "Đang xếp hàng" + poll 2 s → chạy processTarget tay (local không có worker) → PENDING_REVIEW, job PARTIAL →
mở lại đợt: review-check giả lập duyệt → "Đã đăng" → Lịch sử "Xong một phần" ngay → form Tạo mới (trần 9/12 từ server, SKU 5 ký tự
báo lỗi, blocker). Chưa kiểm gian thật.

## 30. "Tạo sản phẩm mới" chuyển về Hàng hóa, bỏ hộp "Thêm sản phẩm mới" cũ (30/10/2026 tối, anh chốt) — ĐÃ LÀM, kiểm local

Anh: hộp "Thêm sản phẩm mới" ở Hàng hóa (SKU + giá + tồn + thuế giữ chỗ) không dùng nữa; luồng "Tạo sản phẩm mới" của Sao chép sản
phẩm hợp ở khu Hàng hóa hơn.

- **Bỏ:** `components/products/product-form-dialog.tsx` (react-hook-form + zod), `lib/api.createProduct`, backend `POST /api/products`
  (chỉ hộp này gọi; Excel dùng `/import`, mobile chỉ GET). `components/ui/form.tsx`, `lib/invoice-units.ts` còn nơi khác dùng → giữ.
- **Thêm:** trang `/products/new` (`app/products/new/page.tsx` → `components/operations/copy-listing/manual-create-page.tsx`): đầu trang
  link quay về Hàng hóa, bước 1 = `ManualProductForm`, bước 2 = `TargetPicker` (gian đích), nút "Tiếp: xem trước theo gian" →
  `POST /jobs` MANUAL → `router.push('/operations-assistant/copy-listing?batch=<id>')`. Nút ở Hàng hóa đổi thành
  "Tạo sản phẩm mới" (Link). Quyền: API vẫn đòi `operations.copy-listing` → nhân viên thiếu quyền thấy câu nhắc, không vỡ trang.
- **Sao chép sản phẩm:** Segmented nguồn còn 2 mục (gian đã nối / kho Hubsell) + nút ghost "Tạo sản phẩm mới ở Hàng hóa" dẫn sang
  `/products/new` (khách quen chỗ cũ); trang đọc `?batch=<id>` (window.location, không bọc Suspense) để mở thẳng đợt, "Quay lại" /
  đổi tab xóa param bằng `history.replaceState`.
- Kiểm local: Hàng hóa → Tạo sản phẩm mới → nhập tên + mã gốc + giá + 3 gian → Tiếp → sang đợt 1 SP × 3 gian với gợi ý danh mục → Quay
  lại về tab Sao chép (URL sạch, 2 nguồn + link). tsc + eslint sạch, backend tsc sạch.
- ~~⏳ Chưa làm: tạo SKU kho KHÔNG đăng lên gian nào~~ → **ĐÃ LÀM 05/11/2026 (mục 33)**: nút "Chỉ lưu vào Tổng kho" ở bước 2.

## 31. Khách QA giày (TikTok → Shopee): "Danh mục chưa hợp lệ" dù đã chọn tới lá Giày Dép Nữ › Giày đế xuồng (02/11/2026 tối, anh chuyển ảnh) — GỐC: SHOPEE ĐÒI BẢNG SIZE, Hubsell dịch nhầm — ĐÃ SỬA 2 LÁT, kiểm local

- **Nguyên văn Shopee (dòng kỹ thuật trong ảnh):** `product.error_busi — Size Chart is required for selected category. Please fill in it or
  change the category.` Shopee bắt buộc Bảng size cho nhiều danh mục thời trang/giày (bên thứ ba ghi nhận áp từ 23/06/2025). Câu có chữ
  "category" nên `error-text.ts` bắt vào luật Danh mục (đứng trước luật "required") → khách tưởng chọn sai danh mục.
- **Docs đọc 02/11 (trình duyệt tích hợp, trang open.shopee.com):**
  - `add_item`: `size_chart_info { size_chart: string (image_id ảnh bảng size, gian local lẫn CB), size_chart_id: int64 (mẫu bảng size,
    chỉ gian local) }` — gửi cả hai thì Shopee giữ mẫu. Lỗi riêng: `product.error_busi "Upload failed, please upload a more standard
    size chart image"`.
  - `get_size_chart_list` (GET, 2023-05, chỉ gian local): `category_id`, `page_size ≤ 50`, `cursor` → `size_chart_list[].size_chart_id`.
    KHÔNG có `support_size_chart` cho gian thường (chỉ GlobalProduct) → không hỏi trước được danh mục có bắt bảng size hay không.
  - `get_item_base_info`: trả `size_chart` (URL ảnh) + `size_chart_id`.
  - TikTok Get Product 202309 (đọc qua API JSON của trang docs vì trang chặn innerText): `size_chart { image {uri, urls[], thumb_urls[],
    width, height}, template {id} }`.
- **Lát 1 — dịch lỗi (`error-text.ts`, +2 luật đứng trước luật Ảnh/Danh mục/Thuộc tính):** "required/mandatory … size chart" → "Danh mục này
  Shopee bắt buộc có Bảng size… vào Kênh Người Bán Shopee › Quản lý bảng size tạo mẫu rồi Đăng lại; hoặc chọn danh mục khác"; chữ
  "size chart" còn lại (ảnh không chuẩn) → câu riêng. Helper `isShopeeSizeChartRequiredError` cho adapter. Test +2 ca.
- **Lát 2 — gửi bảng size sang Shopee:**
  - `types.ts NormalizedListing.sizeChartImageUrl?` (tùy chọn — job cũ/nguồn kho/Lazada không có). Nguồn TikTok đọc
    `size_chart.image.urls[0]`; nguồn Shopee đọc `item.size_chart` (thêm trường vào `ShopeeItemBaseInfo`).
  - `shopee-listing-adapter.createListing`: có ảnh bảng size nguồn → `prepareImage` (chuẩn SHOPEE_IMAGE) + `upload_image` scene normal →
    `size_chart_info.size_chart`; ảnh hỏng thì log và đăng không kèm (không chặn bài).
  - `addItemWithPlainTextFallback` → `addItemWithFallbacks`: vòng thử lại, mỗi lối tối đa 1 lượt: (1) whitelist ảnh mô tả như mục 28;
    (2) add_item báo "Size Chart is required" mà bài chưa có `size_chart_id` → `getSizeChartList(category)` (đệm 1 giờ gian × danh mục)
    → có mẫu thì gửi lại kèm `size_chart_id = mẫu đầu` (chưa có căn cứ chọn mẫu khác, log số mẫu để dò); không có mẫu → ném nguyên lỗi
    → Lát 1 dịch thành hướng dẫn tạo mẫu. **Số call:** bài không dính lỗi = 0 call thêm; dính = +1 get_size_chart_list +1 add_item.
- Kiểm local: `vitest src/marketplace/listing` 42/42, backend tsc sạch. Local không có gian Shopee thật → lối mẫu bảng size và
  `size_chart_info` CHƯA chạy thật. ⏳ Sau deploy: khách bấm **Đăng lại** dòng Shopee; kỳ vọng (a) nguồn TikTok có ảnh bảng size → LISTED
  ngay, (b) không có → log `[listing-copy] … gửi lại kèm mẫu bảng size …` rồi LISTED, (c) gian chưa có mẫu → câu đỏ mới hướng dẫn tạo mẫu.
- **Chưa làm:** hiện ảnh bảng size trong khung Sửa bài đăng / cho khách tải ảnh bảng size lên tay (hôm nay chỉ lấy từ nguồn hoặc mẫu gian);
  TikTok đích (category rules `size_chart.is_required` đã đọc được nhưng chưa gửi `size_chart` khi tạo SP TikTok) — làm khi gặp ca thật.

## 32. Tạp Hoá Dép 668 lại "Size Chart is required" ở Giày Dép Nam › Xăng-đan & Dép (05/11/2026, anh hỏi "sửa chưa hết ngành hàng?") — KHÔNG sót ngành hàng, nhưng có 2 lỗ: đệm rỗng 1 giờ + câu đỏ không nêu danh mục — ĐÃ SỬA, kiểm local

- **Hiện tượng:** gian đã đăng được giày nữ sau mục 31, nay chép sản phẩm dép nam (lá Giày Dép Nam › Xăng-đan & Dép, Hubsell gợi ý
  độ khớp 90 %) lại ra câu đỏ bảng size, dòng kỹ thuật vẫn `product.error_busi — Size Chart is required for selected category`.
- **Đọc lại mã:** lối mẫu bảng size (mục 31) không phân biệt ngành hàng — `addItemWithFallbacks` gọi `get_size_chart_list(category_id)`
  theo ĐÚNG lá đang đăng. Mẫu bảng size Shopee gắn với danh mục lúc tạo trong Kênh Người Bán, nên mẫu giày nữ không trả về cho lá
  giày nam → gian "chưa có mẫu" với lá này → câu đỏ đúng. Luật cho khách: **mỗi lá danh mục mới bán lần đầu tạo một mẫu một lần**,
  thời trang (áo, quần, váy…) cũng vậy; sau đó Hubsell tự lấy. Nguồn TikTok có ảnh bảng size thì Hubsell gửi luôn ảnh, không cần mẫu.
- **Lỗ 1 — đệm rỗng (sửa):** `sizeChartCache` đệm 1 giờ theo gian × danh mục, kể cả danh sách RỖNG → khách làm đúng hướng dẫn (tạo
  mẫu rồi bấm Đăng lại trong vòng 1 giờ) worker vẫn dùng danh sách rỗng cũ, báo lỗi cũ, khách tưởng Hubsell không nhận mẫu.
  Sửa: `TtlCache.delete(key)` mới; `getSizeChartList` trả rỗng thì bỏ khóa ngay (có mẫu vẫn đệm 1 giờ như cũ). Số call không đổi ở
  bài không dính lỗi; bài dính lỗi mà gian chưa có mẫu: mỗi lần Đăng lại +1 `get_size_chart_list` (khách bấm tay, không tự lặp).
- **Lỗ 2 — câu đỏ "danh mục này" (sửa):** adapter khi hết mẫu đọc `getCategories` (đệm 6 giờ, đã nạp từ bước gợi ý danh mục) →
  `categoryPath` gắn vào lỗi (`attachListingErrorContext`), worker chuyển cho `humanizeListingError(platform, raw, ctx)`; luật Bảng
  size thành hàm: «Danh mục «Giày Dép Nam > Xăng-đan & Dép» Shopee bắt buộc có Bảng size … (mẫu bảng size Shopee gắn theo danh mục —
  mẫu của danh mục khác, ví dụ giày nữ, không dùng được cho giày nam) — … tạo một mẫu cho đúng danh mục «Xăng-đan & Dép» rồi bấm
  Đăng lại là Hubsell tự lấy mẫu của gian ngay». Lỗi không gắn ngữ cảnh (job cũ, sàn khác) → câu chung như trước. Log worker in kèm
  đường dẫn danh mục.
- Kiểm local: `vitest src/marketplace/listing + ttl-cache` 47/47 (+2 ca), backend tsc sạch. Local không có gian Shopee thật → chưa
  chạy thật. ⏳ Sau deploy: khách Tạp Hoá Dép 668 tạo mẫu cho lá Xăng-đan & Dép rồi Đăng lại ngay, kỳ vọng LISTED không phải đợi 1 giờ;
  log `[listing-copy] … gửi lại kèm mẫu bảng size …`. Chưa đọc log Render ca 05/11 (phiên Render trên Chrome hết hạn).
- **Chưa làm (giữ như mục 31):** khách tự tải ảnh bảng size trong Sửa bài đăng; TikTok đích gửi size_chart; chọn mẫu khác ngoài mẫu đầu.

## 33. Nút "Chỉ lưu vào Tổng kho" ở Tạo sản phẩm mới (05/11/2026 sáng, anh mở lại việc đã gác ở mục 30) — ĐÃ LÀM, kiểm local

Anh: "hôm trước anh bảo bỏ qua nút Chỉ đăng vào Tổng Kho thì hôm nay em bổ sung". Khách soạn xong nhưng chưa muốn đăng gian nào
(bán ngoài sàn, hoặc đăng sau) → ghi SKU kho ngay, không bắt chọn gian.

- **Backend:** `manual.saveWarehouseOnly({ ownerId, userId, listing, meta, allowCost })` → tạo MỘT dòng `ListingCopyJob` MANUAL
  **status DONE, batchId null, 0 target**, submittedAt = finishedAt = now, rồi gọi đúng lõi `ensureWarehouseProducts` (mỗi phân loại
  một Product, tồn qua sổ kho, KHÔNG nối gian — y hệt khi Đăng, mục 24.3-1). Vì sao vẫn tạo job: (a) ảnh khách tải lên gắn vào job
  (`attachUploadsToJob`) → cron dọn ảnh mồ côi 2 ngày / job nháp 30 ngày KHÔNG xóa mất ảnh mà `Product.imageUrl` đang trỏ tới
  (lát C mục 24.6 chỉ giữ ảnh có job); (b) có vết ai tạo lúc nào. **batchId null → không hiện ở Nhật ký đợt** (`listBatches` lọc
  `batchId IS NOT NULL`) — nhật ký chỉ nói chuyện đăng gian. Log `[listing-copy] Chỉ lưu Tổng kho <job>: ghi N SKU (bỏ qua M đã có)`.
- **Route** `POST /api/listing-copy/warehouse-only { listing }` (cùng router, cùng quyền `operations.copy-listing`): `parseManualListing`
  + `findTakenSkus` chặn mã trùng kho/gian như POST /jobs; nhân viên không thấy tài chính → giá vốn 0; trả `{ jobId, created, skipped }`.
- **Web** `manual-create-page.tsx`: bước 2 ghi "được nhiều gian, nhiều sàn — hoặc để trống và chỉ lưu vào Tổng kho"; dòng tóm tắt khi
  chưa chọn gian "1 sản phẩm (N phân loại) · chưa chọn gian — chỉ lưu vào Tổng kho"; nút outline **Chỉ lưu vào Tổng kho** (bật khi form
  hợp lệ, không cần gian) cạnh nút chính "Tiếp: xem trước theo gian" (vẫn cần ≥ 1 gian). Thành công → toast "Đã lưu N SKU vào Tổng kho —
  chưa đăng gian nào, muốn đăng thì dùng Sao chép sản phẩm › Từ kho Hubsell" → về /products (invalidate `products`). Gian chưa nối cũng
  dùng được (câu "Chưa có gian nào để đăng — … hoặc chỉ lưu vào Tổng kho bên dưới"). `lib/api.saveCopyListingWarehouseOnly`.
- **Kiểm local 05/11 (demo@hubsell.tech, backend-http 4010 + frontend-http 3010):** điền tên + mô tả + mã gốc KHOTEST-0511 + giá
  150.000 + tồn 12 + cân nặng 300 + giá vốn 90.000, bỏ chọn gian → nút Chỉ lưu bật, nút Tiếp khóa → bấm → toast + về Hàng hóa, dòng
  KHOTEST-0511 giá vốn 90.000 / giá bán 150.000 / tồn 12 / "Nối gian"; DB: job DONE batchId null 0 target, Product đủ số; log đúng.
  Đã xóa dữ liệu thử. Backend tsc + vitest listing-copy sạch; frontend tsc + eslint sạch. **Chưa thử:** ảnh tải lên rồi Chỉ lưu (lối
  gắn ảnh dùng lại hàm cũ), mã trùng (dùng lại `findTakenSkus` đã chạy prod).
- Ghi chú a11y thấy khi thử: các ô Mã gốc / Giá / Tồn / Cân nặng của form không có label nối (`aria-label`/`htmlFor`) → trình đọc
  màn hình và công cụ tự động không thấy; chưa sửa, không thuộc việc này.

## 34. "Sao chép sản phẩm từ sàn" ở Tổng kho → SKU kho ĐỘC LẬP (05/11/2026 sáng, anh chốt trong đợt nâng cấp Quản lý kho) — ĐÃ LÀM, kiểm local

Bối cảnh: menu "Tạo sản phẩm kho" ở Tổng kho (docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 1) có mục "Sao chép sản phẩm từ sàn". Lúc đầu em
trỏ sang trang Sao chép sản phẩm (đăng sang gian khác). Anh sửa: **"ở bước này chỉ đơn giản là sao chép thành một sản phẩm mới hoàn toàn
và được mình quản lý trong Tổng kho, không phải sản phẩm đã nối. Ở Tổng kho sản phẩm độc lập trước, nối sau. Sản phẩm từ sàn chưa có
SKU đúng thì phải yêu cầu đặt SKU."** Khác với Nối SKU nhanh / Tạo SKU kho ở Sản phẩm trên sàn (tạo + NỐI ngay): đây là **chép dữ liệu
sàn thành hàng kho độc lập**, không tạo liên kết, sản phẩm trên sàn giữ nguyên.

- **Luồng:** Tổng kho › Tạo sản phẩm kho › Sao chép sản phẩm từ sàn → hộp `components/products/copy-from-channel-dialog.tsx` (dùng lại
  bảng chọn nguồn bước 1 của Sao chép sản phẩm, `SourcePicker single` — bấm dòng là chọn, không ô chọn cả trang; có nút Lấy sản phẩm
  mới từ sàn) → `/products/new?fromChannel=<channelId>&item=<key>` → `manual-create-page.tsx` CHẾ ĐỘ SAO CHÉP: hỏi
  `GET /sources/draft` → đổ vào `ManualProductForm initial mode="copy"` → khách sửa / đặt mã → **"Lưu vào Tổng kho"** (chỉ một nút; bước 2
  gian đích ẩn) → `POST /warehouse-only { listing, origin }` → về Tổng kho. Mục menu + hộp theo lá quyền `operations.copy-listing`.
- **Backend:** `GET /api/sao-chep-san-pham/sources/draft?channelId&key` = `ownChannel` + `getListingAdapter(channel).fetchListing` (một
  lượt gọi sàn mỗi lần mở; mock adapter dựng từ ChannelProduct ở local) trả `{ channel, listing }`. `POST /warehouse-only` nhận thêm
  `origin {channelId, itemId}`: kiểm gian thuộc shop; `parseManualListing(body, { skuMin: 1 })` (mã người bán trên sàn có thể < 6 ký tự —
  giữ nguyên để Tự khớp trùng mã; mẫu ký tự + trần 50 vẫn giữ); `findTakenSkus` nay trả `kind: warehouse | channel` → **chỉ chặn mã đã
  có ở Tổng kho**, mã trùng với gian là đương nhiên (nguồn chính là gian). `saveWarehouseOnly({ origin })` ghi job sourceType CHANNEL +
  sourceChannelId/sourceItemId (vẫn DONE, batchId null, không hiện Nhật ký đợt), lý do nhập kho "Sao chép từ sàn — gian <shop>".
- **Form (`manual-product-form.tsx`):** `buildSeed` — nhóm phân loại của sàn chỉ dùng khi tổ hợp sinh ra KHỚP ĐÚNG tên các phân loại
  (form sinh dòng từ tổ hợp); không khớp (vd 51 phân loại "Màu sắc: X, Số lượng: Y" không đủ lưới) thì gom một nhóm "Phân loại" mỗi dòng
  một giá trị (tên trùng thì thêm "(2)") để không rơi dòng nào. Mã sàn hợp lệ giữ nguyên; mã máy `SPE-/TTK-/LZD-` hoặc sai mẫu / trống →
  dòng để trống + lỗi "Sàn không có mã chuẩn — đặt mã" → nút Lưu khóa cho tới khi đủ mã. Mã gốc KHÔNG bắt buộc ở chế độ này (chỉ áp
  cho dòng chưa có mã); hộp vàng "k/N phân loại chưa có mã SKU chuẩn… gõ mã gốc hoặc từng dòng", xanh khi đủ. Mã trùng gian không báo
  (lọc `kind === "channel"`), mã có ở Tổng kho vẫn báo "Đã có ở Tổng kho". Giá, tồn, ảnh từng phân loại, ảnh bìa/mô tả, cân nặng, kích
  thước lấy từ sàn; giá vốn để khách nhập. Mục 5 nói rõ "SKU độc lập, chưa nối gian".
- **Kiểm local 05/11 (demo@hubsell.tech, cổng 4001, 1440 + khung hẹp):** (1) Shopee "Áo thun trắng cotton nam size M" 1 phân loại mã
  SH-AO-THUN-TRANG-M (mã này ĐANG có trên gian) → form đổ đủ, hộp xanh, Lưu → về Tổng kho, dòng mới "Nối gian" (chưa nối), gian không
  đổi; (2) TikTok BIGTEST 51 phân loại, 1 dòng sàn không có mã → hộp vàng "1/51", nút Lưu khóa, "Chưa lưu được: Sửa mã SKU còn lỗi";
  gõ mã gốc DAUGOI-BOT → dòng trống nhận mã, nút mở, Lưu → 51 Product có variantName, sổ kho lý do "Sao chép từ sàn — gian Sunny
  Closet", job CHANNEL batchId null, 55 dòng ChannelProduct TikTok vẫn chưa nối. Đã xóa dữ liệu thử. tsc FE/BE, eslint, vitest
  listing-copy 13/13 sạch. **Chưa thử:** gian thật (adapter Shopee/TikTok/Lazada `fetchListing` đã chạy prod ở luồng Sao chép từ 29/10 —
  cùng hàm), ảnh sàn là URL ngoài (Product.imageUrl trỏ CDN sàn như Nối SKU nhanh vẫn làm).
- **Chưa làm / để anh chốt sau:** sao chép NHIỀU sản phẩm một lượt (hộp hiện chọn một — mỗi sản phẩm phải soi mã trước khi lưu);
  nút ngược "Nối với gian nguồn ngay" sau khi lưu (anh chốt nối là việc sau, làm ở Sản phẩm trên sàn).

## 35. Nguồn Shopee có phân loại: TikTok từ chối "sales_attributes", Shopee lên bài MẤT phân loại (22/11/2026, anh chuyển ảnh đợt BL007) — GỐC: đọc nhóm phân loại nhầm API — ĐÃ SỬA, LÊN PROD 22/11 đêm (`aa8f291f`), CHƯA có lượt thật trên gian

Anh: *"lúc điền thì đủ thông tin và đạt yêu cầu nhưng lúc đăng cứ báo lỗi này dù không biết lỗi gì. Và khi sao chép sản phẩm
tiktok nếu không đặt SKU thì sao chép được còn nếu sản phẩm nguồn có đặt SKU thì không sao chép được."* Ảnh: Shopee ANO Official
Store → TikTok and.not.or, "Đủ điều kiện" nhưng Lỗi: `TikTok API lỗi (code 12052241) … skus[].sales_attributes[] … must include
either name … or id`, dòng tiếng Việt lại bảo "Còn thuộc tính bắt buộc của danh mục chưa điền".

### 35.1 Số thật trên prod (Supabase SQL chỉ đọc, 22/11 tối)

- Bản chụp job BL007: `options: []` dù có 2 phân loại "Xám", "Đen" (ảnh phân loại cũng `null`).
- Gom mọi lượt đã chạy theo nguồn → đích (nguồn gian, trạng thái LISTED / PENDING_REVIEW / FAILED):

| Nguồn → đích | Loại | Kết quả |
|---|---|---|
| Shopee → TikTok | có phân loại | **20 / 20 lỗi 12052241** (4 shop), 0 lượt lên |
| Shopee → TikTok | sản phẩm đơn | 3 lên, 1 lỗi khác |
| Shopee → Shopee | có phân loại | **7 lên nhưng KHÔNG có phân loại** (bản chụp `options` rỗng), 1 lỗi tải ảnh |
| TikTok → TikTok | có phân loại | 5 lên; 4 lỗi `size_chart_image is required` (1 shop), nguồn CÓ ảnh bảng size |
| TikTok → Shopee | có phân loại | 13 lên; lỗi còn lại là Shopee đòi bảng size (mục 31, 32) |

- 28 / 28 bản chụp nguồn Shopee có phân loại đều `options` rỗng; nguồn TikTok thì luôn có nhóm.
- **7 bài Shopee đã lên thiếu phân loại (phải sửa tay trên Kênh Người Bán, Hubsell không tự sửa được bài đã đăng):** shop
  thangpv202 — Giày Dép GB → GB Shoes: item 46221712771 (24 phân loại), 56821632746 (36), 52421670595 (20); shop trucxanhq122 —
  Khô Đậu Nành… → phối trộn thức ăn chăn nuôi: 49121712759 (3), 48221725716 (3); admin — ANO Official Store → DarkMan Store:
  40886861252 (2) + bài BL007 ngày 19/11 (2).

### 35.2 Gốc

1. **`shopee-listing-adapter.fetchListing` đọc `tier_variation` từ `get_item_base_info` — API này KHÔNG trả trường đó.** Nhóm
   phân loại nằm ở `get_model_list` (`response.tier_variation`), mà `getModelList` chỉ lấy `response.model`, bỏ phần còn lại.
   Mã viết 29/10 theo giả định, mục 18 ghi "chiều Shopee → TikTok chưa kiểm" — từ đó chưa lượt nào chạy đúng.
2. Hệ quả theo sàn đích: TikTok nhận nhiều SKU không có `sales_attributes` → 12052241; Shopee rơi vào nhánh "sản phẩm đơn"
   (`options.length > 0` sai) → add_item giá / tồn phân loại đầu, **không gọi init_tier_variation, không báo gì**.
3. `error-text.ts` khớp chữ "attribute" → dịch thành "thuộc tính bắt buộc của danh mục" → khách điền đủ vẫn lỗi, không biết sửa gì.
4. **TikTok đích không gửi bảng size:** nguồn có `sizeChartImageUrl` nhưng `createListing` TikTok không gửi `size_chart` →
   12052673; câu tiếng Việt lại lấy nguyên câu của Shopee ("Kênh Người Bán Shopee › Quản lý bảng size") cho gian TikTok.

**Về "nguồn có SKU thì không chép được":** số liệu không ủng hộ. Mã SKU không quyết định; cái quyết định là sản phẩm **có phân
loại hay không** (Shopee: sản phẩm đơn thường không đặt mã, sản phẩm có phân loại thường có mã → trông như do SKU). Nguồn TikTok
có mã vẫn lên (VDT002-…, TC047, 3ong…); nguồn TikTok lỗi là do bảng size (ý 4).

### 35.3 Đã sửa

- `shopee/client.ts`: `getModelListWithTiers` trả `{ models, tierVariation }`; `getModelList` giữ chữ ký cũ (5 nơi gọi khác).
- `shopee/listing-api.ts` `getItemDetail`: trả thêm `tierVariation`; item `has_model` mà get_model_list lỗi → **ném** (trước đây
  nuốt lỗi → coi là sản phẩm đơn).
- `shopee-listing-adapter.ts`: hàm thuần `shopeeTierListing(tiers, models)` → `options` + từng model `{ values, imageUrl }`;
  tên nhóm trống → "Phân loại N"; sàn không trả nhóm mà có nhiều phân loại → `inferOptions` (suy từ tên).
- **`ListingVariant.optionValues`** (`{ "Màu": "Đen/Trắng", "Size": "38/39" }`, theo TÊN nhóm) do adapter nguồn Shopee + TikTok
  ghi; `variant-map.variantValues` ưu tiên trường này, thiếu thì tách chuỗi tên như cũ. Lý do: `splitVariantValues` tách theo
  `, / | ;` nên giá trị "38/39" bị xẻ đôi — trước đây nguồn Shopee chưa từng tới được bước này. `tierIndexes`, `variantPairs`,
  `effectiveOptions` dùng chung hàm mới.
- **Đợt cũ đã chụp hỏng** (`services/listing-copy/repair-options.ts`): worker gọi `ensureListingOptions` trước khi đăng — bản
  chụp nhiều phân loại mà `options` rỗng → đọc lại nhóm từ gian nguồn (`mergeFreshOptions`: GIỮ giá / tồn / mã / bỏ phân loại
  khách đã sửa, chỉ thêm nhóm + ảnh phân loại còn trống), không đọc được thì suy từ tên; ghi lại vào job. 2 call sàn, chỉ với
  bản chụp hỏng. → 20 lượt TikTok đang Lỗi + các lượt Chờ đăng chỉ cần bấm **Đăng lại**.
- **Rào cuối ở worker:** còn nhiều phân loại mà không có nhóm → FAILED kèm câu rõ, không đăng thiếu phân loại nữa.
- `tiktok-listing-adapter.createListing`: nguồn có ảnh bảng size + danh mục không báo `is_supported: false` → tải lên
  (use_case `SIZE_CHART_IMAGE`) gửi `size_chart.image.uri`. Tài liệu Create Product 202309 (đọc 22/11 bằng trình duyệt): danh
  mục không hỗ trợ thì sàn bỏ qua, không lỗi; có cả mẫu lẫn ảnh thì mẫu được ưu tiên.
- `error-text.ts`: luật mới `sales_attributes` → "Lỗi ở phía Hubsell khi gửi nhóm phân loại… bấm Đăng lại"; câu bảng size
  theo sàn (TikTok: thêm ảnh bảng size cho sản phẩm nguồn / chọn danh mục khác).
- Test: `shopee-tier-listing.test.ts` (4), `repair-options.test.ts` (6), thêm vào `variant-map.test.ts` (3) + `error-text.test.ts`
  (3) → listing + listing-copy **72 / 72**; 3 tệp test có mock `getModelList` 29 / 29; tsc backend sạch.

### 35.4 Chưa kiểm / còn mở

- **Deploy:** commit `aa8f291f` push master 22/11 ~23:10; `/health` backend web trả đúng commit sau ~2 phút. Worker (chạy
  việc `listing.copy`) không có `/health` công khai → chưa xác nhận bản worker, lượt Đăng lại đầu tiên là phép thử.

- **Chưa chạy trên gian thật** (local không có token sàn): hình dạng `response.tier_variation` của get_model_list lấy theo
  tài liệu Shopee, chưa có mẫu thật trong repo (trang tài liệu Shopee không mở được qua Chrome lúc sửa). Nếu sàn không trả →
  vẫn có nhóm "Phân loại N" nhờ `inferOptions`. Sau deploy: mở đợt BL007 bấm Đăng lại gian and.not.or, xem log worker
  `[listing-copy] job … đã chữa (đọc lại từ gian nguồn): Màu sắc×2`.
- Bảng size TikTok: trường theo tài liệu, **chưa có lượt thật** (4 lượt lỗi của một shop khách là ca thử sau deploy).
- 7 bài Shopee đã lên thiếu phân loại: chưa báo khách (thangpv202, trucxanhq122) — ⏳ anh quyết cách báo.
- Lazada đích dùng `variantPairs` → hưởng cùng sửa, chưa có lượt thật.
- Giao diện không đổi → không có ảnh chụp.

## 36. TikTok → Shopee: "Sàn không nhận ảnh sản phẩm" nhưng gốc là ẢNH TRONG MÔ TẢ hẹp dưới 700 px (27/11/2026, anh chuyển 2 ảnh đợt TC120 tạo 16:28 26/11) — ĐÃ SỬA, COMMIT + PUSH 27/11 (anh: "Commit và push"), CHƯA có lượt thật

**Anh báo:** "lỗi khi sao chép hình ảnh. Kiểu hình ảnh quá dung lượng nhưng không biết là ảnh nào quá dung lượng và cũng không
có nút xóa". Đợt Túi đeo chéo TC120 (TikTok and.not.or → Shopee DarkMan Store), 9 ảnh sản phẩm + 12 ảnh trong mô tả.

### 36.1 Gốc (đọc nguyên văn sàn trong ảnh anh gửi, không đoán)

`Shopee add_item lỗi: product.error_desc_image_no_pass — The width of product description image must be between 700 and
100000 pixels. Please adjust it.` → Shopee chê **ảnh chèn trong mô tả** có bề ngang dưới 700 px. Không phải dung lượng, không
phải ảnh sản phẩm.

- Hubsell chuẩn hóa ảnh mô tả bằng luật ảnh SẢN PHẨM (`SHOPEE_IMAGE`: cạnh ngắn ≥ 500, cạnh dài ≤ 2.000). Hai đường lọt:
  (1) ảnh nguồn rộng 500–699 px để nguyên; (2) ảnh dọc dài (vd 800×4.000) bị thu theo trần 2.000 rồi kéo lại 500 → ngang còn 500.
- Câu đỏ rơi vào luật Ảnh chung của `error-text.ts` ("Shopee ≤ 2 MB, tối thiểu 500×500…") → khách tưởng ảnh sản phẩm quá dung lượng.
- Khung Sửa bài đăng có lưới "Ảnh trong mô tả" nhưng chỉ xem, không bỏ được (mục 27 chỉ làm cho ảnh sản phẩm).
- Lần thứ ba luật Ảnh chung gán nhầm lỗi ảnh mô tả (mục 28 whitelist, nay bề ngang) — lần này tách hẳn luật riêng cho ảnh mô tả.

**Căn cứ con số 700:** chính câu Shopee trả ở trên. Tra web 27/11 không thấy tài liệu công khai nào nêu luật này (cũng không thấy
luật chiều cao) → không tự đặt thêm ngưỡng nào khác.

### 36.2 Sửa

- `lib/image-normalize.ts`: `ImageRule.minWidth` (bề ngang tối thiểu, thắng cả `maxSide`); `SHOPEE_DESC_IMAGE = SHOPEE_IMAGE +
  minWidth 700`. Ảnh hẹp → phóng lên ngang 700 giữ tỉ lệ; ảnh dọc dài không còn bị thu hẹp dưới 700. Sửa kèm: ảnh có EXIF xoay
  90° trước đây tính cỡ theo chiều CHƯA xoay rồi `resize fill` → méo; nay tính theo chiều sau khi xoay (áp cho mọi luật ảnh).
- `shopee-listing-adapter.createListing`: ảnh mô tả tải TỪNG ảnh theo `SHOPEE_DESC_IMAGE`; ảnh nào hỏng ném
  "Ảnh mô tả số N không tải lên Shopee được: …" kèm `descImageIndex` (trước: lỗi không nói ảnh nào). Không thêm call sàn.
- `error-text.ts`: luật riêng `error_desc_image | description image | ảnh mô tả số N` đứng trước luật Ảnh chung →
  "Ảnh trong mô tả chưa đạt chuẩn sàn (ảnh chèn ở phần mô tả, không phải ảnh sản phẩm). Shopee đòi ảnh mô tả rộng từ 700 px;
  Hubsell tự phóng ảnh hẹp cho đủ rộng khi đăng. Bấm Đăng lại; vẫn lỗi thì bấm Sửa bài đăng, ở mục Ảnh trong mô tả bỏ bớt ảnh…";
  có số thứ tự thì "Ảnh thứ N trong mô tả không tải lên sàn được … bỏ ảnh thứ N rồi bấm Đăng lại".
- `job-edit.updateJobSource` + `PATCH /jobs/:id`: nhận `descriptionImages` = danh sách CÒN GIỮ, chỉ nhận ảnh đang có trong bản
  chụp (bỏ được, không thêm mới; rỗng = bỏ hết → bài chỉ còn mô tả chữ).
- FE `source-editor.tsx`: mỗi ảnh mô tả có số thứ tự (khớp "ảnh thứ N" trong câu đỏ), nút ✕ khi rê chuột (như lưới ảnh sản phẩm),
  nhãn vàng "Nhỏ" cho ảnh rộng dưới 700 px (đo `naturalWidth` khi ảnh tải xong; tooltip nêu số px + Hubsell tự phóng nên có thể
  hơi mờ); dòng chú thích dưới lưới; Lưu bài đăng gửi danh sách còn giữ. Không thêm nút "Thêm ảnh mô tả" (anh chưa yêu cầu).

### 36.3 Kiểm

- vitest: `image-normalize.test.ts` +4 ca (600×600 → 700×700; 800×4.000 → 700×3.500 ≤ 2 MB; 1.200×800 trả nguyên; EXIF xoay
  không méo), `error-text.test.ts` +3 ca; listing + image-normalize 64 / 64, listing-copy 22 / 22; tsc 2 đầu + eslint tệp FE sạch.
- Local (sàn giả lập, lượt seed 12 ảnh mô tả rộng 300–1.500 px, dòng Shopee Lỗi đúng nguyên văn 26/11): câu đỏ mới hiện đúng;
  4 ảnh 600 / 640 / 500 / 699 gắn "Nhỏ" (300 cũng gắn), 700 không gắn; rê chuột hiện ✕; bỏ ảnh 2 → "Ảnh trong mô tả (11)" →
  Lưu → toast + DB còn 11; 1440 sáng, 1280 tối, không tràn ngang.
- **CHƯA:** lượt đăng thật lên Shopee (local không có token sàn) — phép thử là anh / khách bấm **Đăng lại** dòng DarkMan Store
  sau deploy. Nếu Shopee còn chê điều khác ở ảnh mô tả (chiều cao, tỉ lệ) thì đọc nguyên văn rồi sửa theo đúng chữ đó.
- Ảnh rất hẹp (vd 300 px) phóng lên 700 sẽ mờ — đã báo bằng nhãn "Nhỏ", khách tự quyết bỏ hay giữ.

## 37. KHẢO SÁT: "chép hết API nguồn để khách đỡ sửa" — bảng size, thuộc tính bắt buộc, giấy phép (02/12/2026 tối, anh hỏi, so với Ship Xanh) — CHƯA CODE, chờ anh chốt

Anh: "sao chép sản phẩm có gọi hết được các API của sản phẩm nguồn để khách hàng đỡ phải sửa nhiều không? … bên shipxanh làm được,
còn bên mình đang phải sửa chữa khá mất thời gian".

### 37.1 Hiện trạng (đọc mã 02/12, không đoán)

- **Đọc từ nguồn (`fetchListing` 3 adapter):** tên, mô tả + ảnh trong mô tả, ảnh chính, nhóm phân loại + ảnh phân loại, giá/tồn/SKU từng
  phân loại, cân nặng, kích thước, tên thương hiệu, danh mục nguồn (id + đường dẫn), thuộc tính, ảnh bảng size (Shopee `size_chart`,
  TikTok `size_chart.image`; Lazada không).
- **Gửi sang đích:** ảnh bảng size Shopee + TikTok (mục 31/32, + lối mẫu bảng size của gian ở Shopee); Lazada đích chưa gửi bảng size.
- **Phần làm khách phải sửa — 4 lỗ:**
  1. **Thuộc tính tự điền gần như không ăn** (`job-edit.ts` ~dòng 166): khớp theo TÊN, nhưng tên phía đích đã qua `viAttributeName`
     ("Material" → "Chất liệu") còn tên nguồn giữ nguyên (Shopee `original_attribute_name`, TikTok `name`) → lệch ngôn ngữ là không khớp.
     Nguồn chỉ lấy GIÁ TRỊ ĐẦU (`attribute_value_list[0]` / `values[0]`) → thuộc tính nhiều lựa chọn mất giá trị. Nguồn KHÔNG giữ
     `attribute_id`. Đổi danh mục ở Sửa bài đăng (`job-edit.ts` ~dòng 320) không điền lại từ nguồn.
  2. **Cùng sàn vẫn đoán lại danh mục** (Shopee → Shopee, TikTok → TikTok): `recommendCategory` theo tên SP, không dùng `listing.categoryId`
     dù id danh mục + id thuộc tính dùng chung trong một sàn → chép cùng sàn lẽ ra gần như không phải sửa.
  3. **Giấy phép / chứng nhận:** không đọc, không gửi. TikTok CÓ đường API: luật danh mục trả `product_certifications[] {id, name,
     is_required}` (kiểu đã khai ở `integrations/tiktok/listing-api.ts`, mã đang bỏ qua), ảnh tải bằng upload ảnh; SEA có hạn giấy phép.
     Shopee: CHƯA xác nhận API gian VN có trường giấy phép (tìm web 02/12 không ra tài liệu chính thức) — phải đọc open.shopee.com trước.
  4. **Video:** không chép (khảo sát 29/10 mục 7 cố ý bỏ ở lát đầu).
- Khác sàn (TikTok ↔ Shopee ↔ Lazada) bộ thuộc tính khác nhau → ghép theo tên + danh sách giá trị, không bao giờ 100 %.

### 37.2 Chưa kiểm

- Chưa đo trên prod mỗi bài khách phải điền tay bao nhiêu ô (`missing` bị ghi đè mỗi lần sửa → cần đọc từ log hoặc thêm cột đếm ban đầu).
- Chưa kiểm Ship Xanh thật sự chép tới đâu (là tiện ích Chrome thao tác Seller Center, không đi Open API → có thể làm được thứ API không cho).

### 37.3 Đề xuất (chờ anh chốt)

- Lát 1 — cùng sàn: giữ `attribute_id` + đủ giá trị ở nguồn; đích cùng sàn dùng thẳng danh mục nguồn (kiểm lá còn hợp lệ ở gian đích)
  + điền thuộc tính theo id. 0 call thêm (dữ liệu đã có trong lượt đọc nguồn).
- Lát 2 — khác sàn: khớp tên trên cả tên gốc lẫn tên đã dịch (chuẩn hóa dấu/hoa thường), khớp giá trị vào danh sách lựa chọn của đích.
  Điền lại từ nguồn khi khách đổi danh mục.
- Lát 3 — giấy phép TikTok (đọc từ nguồn TikTok + luật danh mục); Shopee sau khi xác nhận API.
- Lát 4 — video (sau cùng, tốn băng thông + nhiều bước tải lên).

### 37.4 Anh hỏi lại: "sao Ship Xanh chép nhanh, khách hầu như không phải sửa?" (02/12 tối muộn) — CHƯA có câu trả lời chắc

- Đọc lại hướng dẫn chính thức của Ship Xanh (shipxanh.com, bài Shopee → TikTok; docs.shipxanh.com không có trang về đăng bán):
  họ KHÔNG nói tự chọn danh mục hay tự điền thuộc tính; chính bài đó nêu lỗi hay gặp "Thiếu danh mục, thiếu cân nặng", sửa bằng
  bút chì từng dòng hoặc "Sửa Hàng Loạt". Không nói gì về bảng size, giấy phép, video. Không nói đăng qua API ủy quyền hay qua phiên
  Seller Center. Bài không ghi ngày (ảnh 2022) → có thể đã cũ so với sản phẩm hiện tại.
- Giả thuyết CHƯA KIỂM vì sao khách thấy ít sửa: (a) khách chép cùng sàn / lưu từ Kênh người bán nên đủ dữ liệu; (b) tiện ích đọc
  được mọi thứ trang Seller Center hiện, không bị giới hạn như Open API; (c) "Sửa Hàng Loạt" sửa một lần cho cả lô; (d) họ có bảng
  ghép danh mục chéo sàn tích lũy.
- Cách biết chắc: chép CÙNG một sản phẩm, CÙNG chiều bằng cả hai bên rồi so từng ô. Cần anh / khách cho biết chiều chép + ô nào
  đang phải sửa ở Hubsell.

### 37.5 ĐÃ CODE lát 1 + 2 (02/12/2026 đêm; anh: "Làm lát 1" · "Khác sàn") — kiểm local, PUSH `99f7ce84` 02/12, CHƯA chạy trên gian thật

**Số prod 35 ngày tới 02/12 (Supabase SQL chỉ đọc, bảng `listing_copy_targets` × `listing_copy_jobs`):**

| Chiều | Lượt | Shop | Đã đăng | Còn chờ | Lỗi | Thuộc tính đã điền / nguồn có (bài chờ) |
|---|---|---|---|---|---|---|
| Shopee → TikTok | 318 | 11 | 18 | 272 | 28 | 1,28 / 4,29 |
| TikTok → TikTok | 208 | 6 | 108 | 87 | 13 | 3,09 / 3,07 |
| TikTok → Shopee | 140 | 8 | 29 | 77 | 34 | 0,57 / 5,91 |
| Shopee → Shopee | 44 | 5 | 14 | 29 | 1 | 2,86 / 6,59 |

- **Bài còn chờ đang thiếu gì** (mã `missing`): Shopee → TikTok 272 bài: **SKU 244**, thuộc tính bắt buộc 159 (trung bình 1,83 ô), SKU đã có
  trên gian 15, mô tả 6, danh mục 1. TikTok → Shopee 77 bài: SKU 58, thương hiệu 29, quá số phân loại 15, thuộc tính 7. TikTok → TikTok 87
  bài: SKU 67, thuộc tính 37.
- **Ô thuộc tính thiếu nhiều nhất ở đích TikTok:** `100149` Quốc gia xuất xứ (217 bài, 6 shop), `101489` Tên tổ chức chịu trách nhiệm hàng
  hóa (216), `101490` Địa chỉ tổ chức chịu trách nhiệm hàng hóa (216). Nguồn Shopee CÓ đủ ba thứ này dưới tên tiếng Anh: "Region of Origin"
  (190 bài nguồn), "Manufacturer/Trader Name" (171), "Manufacturer/Trader Address" (162) — khách đang gõ lại bằng tay đúng giá trị đó.
- Tên thuộc tính nguồn thật: Shopee trả tiếng Anh (region of origin, material, gender, pattern, pack type…), giá trị lẫn Anh / Việt
  ("Vietnam", "Female", "Cotton"); TikTok trả tiếng Việt (quốc gia xuất xứ, chất liệu, phong cách, mùa, dịp, giới, chiều cao gót…).
- Lỗi sàn trả nhiều nhất: Shopee → TikTok "còn thuộc tính bắt buộc chưa điền hoặc điền sai kiểu" 19 (4 shop); TikTok → Shopee ảnh 15,
  danh mục 8; bảng size TikTok 7 + 3.

**Đã sửa:**
- `marketplace/listing/attribute-autofill.ts` (mới, thuần): cùng sàn ghép theo MÃ thuộc tính + MÃ giá trị; khác sàn ghép theo KHÁI NIỆM
  (tên chuẩn hóa sau khi dịch bằng `viAttributeName` + bảng tên tương đương 11 nhóm lấy từ tên thật trên prod). Ô kiểu chọn chỉ điền khi
  giá trị khớp một lựa chọn của đích (đúng chữ hoặc qua bảng giá trị tương đương: nước, giới tính, có / không, vài chất liệu) — không khớp thì
  để trống, không điền chữ lạ. Ô số chỉ nhận số. Không ghi đè ô đã có.
- `types.ts`: `ListingAttribute { name, value, id?, values?, valueIds? }`; `AttributeDef.optionIds?`. Ba adapter nguồn giữ mã + mọi giá trị
  (`shopeeSourceAttributes`, `tiktokSourceAttributes`, Lazada lấy khóa làm mã). Bản chụp cũ (chỉ name + value) vẫn ghép được theo tên.
- `job-edit.ts`: `sameSiteCategory` — gian đích cùng sàn dùng thẳng danh mục nguồn nếu là LÁ trong cây của gian đích (độ tin 1, màn hình ghi
  "Theo danh mục sản phẩm nguồn"), không thì gợi ý theo tên như cũ. Đổi danh mục ở Bổ sung → các ô còn trống được điền lại từ nguồn.
- Số call sàn: không thêm. Cùng sàn bớt 1 lượt gợi ý danh mục (cây danh mục đã đệm 6 giờ).
- Gian giả lập: nguồn có danh mục + 2 thuộc tính viết đúng kiểu từng sàn để soi được trên local.

**Kiểm:** vitest `src/marketplace/listing` + `src/services/listing-copy` 95 / 95 (thêm 3 tệp: `attribute-autofill`, `source-attributes`,
`same-site-category`); tsc backend + frontend sạch, eslint `copy-listing` sạch. Local (demo@hubsell.tech, Shopee giả lập → Lazada giả lập,
1440): tạo đợt 2 sản phẩm → ô Chất liệu = Cotton, Xuất xứ = Việt Nam tự điền, chip "còn thiếu" không còn thuộc tính; sản phẩm chưa có danh
mục → chọn Thời trang nam › Áo › Áo thun → Lưu → hai ô tự điền. Local không có hai gian cùng sàn → lối cùng sàn chỉ có test, chưa nhìn màn.

**CHƯA làm / CHƯA kiểm:**
- Chưa chạy trên gian thật. Mã thuộc tính / mã giá trị của Shopee (`attribute_id`, `value_id` trong get_item_base_info) đọc theo tài liệu,
  chưa thấy bản trả thật; thiếu mã thì vẫn rơi về ghép theo tên.
- Bài ĐANG chờ trên prod không tự được điền (chỉ điền lúc tạo lượt hoặc lúc đổi danh mục). Muốn cứu 272 bài cũ cần script điền bù — chưa viết.
- Thuộc tính nhiều lựa chọn: nguồn đã giữ đủ, nhưng đích vẫn điền MỘT giá trị (ô hiện tại là ô chọn đơn).
- 19 lượt TikTok từ chối "thuộc tính bắt buộc / sai kiểu": chưa biết gốc (cột `error` chỉ giữ câu đã dịch).
- Giấy phép (lát 3), video (lát 4): chưa.

### 37.6 Thiếu SKU: Shopee / TikTok cho đăng, chỉ cảnh báo (02/12/2026 đêm; anh: "Cứ cho họ đăng đi. Thiếu thì họ tự chịu. Nhưng… khi lấy sản phẩm nguồn mình đã lấy đủ SKU chưa? Nếu không cũng phải là có tên phân loại") — ĐÃ CODE, kiểm local, PUSH `99f7ce84` 02/12, CHƯA có lượt đăng thật không SKU

**Đo prod trả lời câu anh hỏi (35 ngày, chỉ đọc):**
- Nguồn Shopee: 412 bài, 152 bài còn phân loại trống mã (380 / 2.459 phân loại). Đối chiếu bảng sản phẩm của gian nguồn: 150 / 152 bài là
  nguồn THẬT không có mã (khóa `SPE-…`); **2 bài** nguồn có "SKU sản phẩm" (mã tổng, `item_sku`) mà mã sao chép bỏ sót vì chỉ đọc
  `model_sku` của từng phân loại → đã sửa.
- Nguồn TikTok: 343 bài, 123 bài còn phân loại trống mã (2.112 / 6.338) — TikTok không có mã tổng, trống là trống thật.
- Tên phân loại: bài nhiều phân loại (Shopee 315, TikTok 284) có **0** phân loại thiếu tên. Phân loại vừa trống mã vừa không tên (Shopee 37,
  TikTok 20) đều là sản phẩm ĐƠN, vốn không có phân loại. Nhóm phân loại: từ 22/11 (sau bản sửa mục 35) 0 bài thiếu nhóm; 49 bài thiếu nhóm
  đều tạo 16–19/11.

**Đã sửa:**
- `rules.ts`: mã chặn `sku` chỉ còn áp cho Lazada (sàn bắt buộc SellerSku). Shopee / TikTok → cảnh báo `sku_missing` (viên xám nét đứt
  "Phân loại chưa có mã SKU", trỏ chuột nói rõ: bài lên không có mã, không tự nối Tổng kho).
- `effectiveMissing` + `job-view.ts`: bài ĐANG chờ đã lưu mã `sku` từ trước, đọc ra màn hình theo luật mới → hết kẹt ngay sau deploy, không
  phải ghi lại bảng; lần sửa / lần Đăng kế tiếp tính lại và ghi đè.
- `shopee-listing-adapter.fetchListing`: phân loại trống `model_sku` → lấy `item_sku` (các phân loại cùng mã; Shopee / TikTok nhận, hiện cảnh
  báo trùng mã như ca Hi.Bé mục 23).
- `job-worker.linkableVariants`: sau khi đăng chỉ ghi ngay vào `ChannelProduct` phân loại CÓ mã và mã KHÔNG trùng trong bài. Trước đây phân
  loại trùng mã đè nhau thành một dòng (lỗi có sẵn từ khi cho trùng mã 30/10); trống mã cũng sẽ đè như vậy. Dòng bị bỏ qua về Hubsell ở
  lượt kéo danh mục, đúng khóa chuẩn (`SPE-…`, sku_id TikTok, mã trùng + đuôi tên phân loại).
- FE: nhãn `sku_missing`; dòng nhắc ở Sửa bài đăng ghi rõ "Shopee / TikTok vẫn đăng được nhưng không tự nối kho, Lazada bắt buộc có mã".

**Kiểm:** vitest listing + listing-copy 97 / 97 (thêm ca luật SKU theo sàn, `effectiveMissing`, `linkableVariants`); tsc hai phía + eslint
sạch. Local (kho → Shopee + Lazada giả lập, xóa mã ở Sửa bài đăng rồi Lưu): dòng Lazada viên vàng "1 phân loại thiếu mã SKU" (chặn), dòng
Shopee viên xám "Phân loại chưa có mã SKU" (không chặn).

**CHƯA:** lượt đăng thật / giả lập đi hết đường với phân loại trống mã (bước ghi nhận sau đăng mới có test thuần); chưa nhìn trên prod bài
đang chờ hết kẹt; adapter Shopee / TikTok bỏ trường mã khi trống là mã có sẵn từ lát 1b, chưa từng chạy thật vì luật chặn đứng trước.

## 38. KHẢO SÁT: "không còn phần nhập SKU, toàn tự tạo SKU, trùng SKU sản phẩm sẵn trên sàn dẫn tới lỗi" (05/12/2026 tối, anh chuyển ảnh TLNHUY) — CHỈ KHẢO SÁT, CHƯA SỬA MÃ, chờ anh chốt

Ảnh anh gửi: lượt TikTok and.not.or → TikTok ANO Official, khung Sửa bài đăng, 14 phân loại, cột Mã SKU đều `TLNHUY`.

**Đã kiểm (mã + prod, Supabase SQL chỉ đọc 20:15–20:30 05/12):**
- **Ô nhập SKU vẫn còn** (`source-editor.tsx` dòng 294, sửa được khi bài còn Chờ đăng / Lỗi; chính ảnh anh gửi là ô gõ được). Lần sửa
  02/12 (`99f7ce84`) chỉ đổi một câu chữ ở tệp này. Dòng vàng "n phân loại chưa có mã SKU" + nút "Tự đặt mã cho phân loại thiếu" chỉ
  hiện khi CÓ ô trống — bài này không trống ô nào nên không thấy.
- **Hubsell không tự tạo mã.** Nguồn TikTok đọc nguyên `seller_sku`; nguồn Shopee đọc `model_sku`, trống thì lấy mã tổng `item_sku`
  (02/12). `TLNHUY` × 14 là mã THẬT trên sàn: Shopee ANO Official Store item `26422060650` từ 08/08 (mã tổng của bài là `TLNHUY03`,
  14 phân loại đều `TLNHUY`), TikTok and.not.or item `1735878348290753972` từ 16/09 — trước khi có tính năng sao chép (29/10).
- **Lỗi thật của sản phẩm này không phải SKU.** Lượt 14:53 03/12 Shopee → TikTok ANO Official: sàn nhận bài (sản phẩm
  `1738899306603513646`), rồi TikTok từ chối khi duyệt: "Potential knockoff violation" (nghi hàng nhái). Lượt 15:03 03/12 trong ảnh
  (TikTok → TikTok ANO Official): Chờ đăng, đủ điều kiện, chưa bấm đăng. Gian ANO Official đã có sẵn 6 bài TLNHUY01–06 (mỗi bài 2 màu,
  mã `TLNHUY02-VÀNG`…) từ 29/09.
- Từ lúc đẩy bản 02/12 tới 20:30 05/12 cả hệ thống chỉ có 3 dòng gian đích, đều của anh (1 đã đăng, 1 lỗi nghi hàng nhái, 1 chờ).

**Chỗ yếu THẬT tìm được (40 ngày, 753 dòng gian đích / 18 shop):**
1. **Luật `sku_exists` ("SKU đã có trên gian đích") là rào Hubsell tự đặt** (`job-edit.existingSkusOn` + `rules.ts` dòng 202): 48 bài
   đang Chờ đăng / 8 shop kẹt vì nó (bài mới nhất 02/12). Lý do có rào: sau khi đăng, `linkNewListing` ghi `ChannelProduct` theo khóa
   (gian, mã) nên sẽ đè dòng của sản phẩm cũ. Rào còn thủng: sản phẩm cũ trùng mã mang khóa có đuôi (`TLNHUY (TLNHUY02-VÀNG)`) nên so
   bằng không khớp. Riêng ca TLNHUY: nếu anh sửa mã thành `TLNHUY02-VÀNG`… thì sẽ đụng đúng rào này vì gian đích đã có các mã đó.
2. **Trùng mã giữa các phân loại không có nút sửa nhanh** — nút "Tự đặt mã" chỉ lo ô trống; 14 ô trùng phải gõ tay từng ô.
3. Câu lỗi `error-text.ts` dòng 198 bảo "đổi SKU ở sản phẩm nguồn" trong khi sửa được ngay ở Sửa bài đăng. 4 dòng lỗi kiểu này / 3 shop,
   gần nhất 27/11; CHƯA xem nguyên văn sàn nào báo.

**Đề xuất (chờ anh):** (A) `sku_exists` trên Shopee / TikTok hạ thành cảnh báo, sau đăng không ghi đè dòng cũ (để lượt kéo danh mục đưa
về, như phân loại trùng mã); Lazada giữ chặn. (B) Dòng cảnh báo trùng mã thêm một nút đặt mã riêng theo tên phân loại + ghi rõ "mã lấy
nguyên từ sàn nguồn". (C) Sửa câu lỗi dòng 198. CHƯA kiểm: Shopee / TikTok có từ chối mã trùng với sản phẩm KHÁC trong gian không.

### 38.1 Ô "Mã gốc SKU" trong Sửa bài đăng (05/12/2026 ~20:40; anh: "Lúc trước có chỗ nhập SKU xong nó tự nhảy theo phân loại rồi mà", "Có, làm đi", "Push đi") — COMMIT `344d8b07`, PUSH 20:45 05/12, CHƯA chạy gian thật

Ô anh nhớ là "Mã gốc SKU" của form Tạo sản phẩm mới / Sao chép sản phẩm từ sàn vào Tổng kho (`manual-product-form.tsx`); khung Sửa
bài đăng của luồng chép gian → gian chưa từng có (đã soát `git log -S`). Nay thêm vào (đề xuất B của mục 38); A và C CHƯA làm.

- **Luật (chỉ FE, backend không đổi — vẫn nhận `variants[].sku` qua `updateJobSource`):**
  - Ô chỉ hiện khi bài còn sửa được và có từ 2 phân loại.
  - Gõ mã gốc → phân loại CHƯA có mã tự nhận mã theo mã gốc + tên phân loại (`TC113` + "Đen, M" → `TC113-DEN-M`); phân loại đã có mã
    sàn nguồn GIỮ nguyên (cùng luật với form Sao chép vào Tổng kho).
  - Nút **Áp lại mã theo mã gốc** (hiện khi còn dòng chưa theo mã gốc): mọi phân loại theo mã gốc, bỏ ô đã gõ tay; sau đó gõ lại mã gốc
    thì cả bảng nhảy theo. Nút **Dùng lại mã sàn nguồn** để quay về. Gõ tay một ô luôn thắng.
  - Tên phân loại đã mở đầu bằng mã gốc (ca TLNHUY: tên "TLNHUY02-VÀNG", mã gốc "TLNHUY") → dùng thẳng tên đã chuẩn hóa
    (`TLNHUY02-VANG`), không lặp mã gốc. Hai phân loại ra cùng mã → dòng sau thêm `-2`, `-3`.
  - Lưu xong ô mã gốc tự trống. Chưa chặn độ dài / ký tự (khung này trước giờ không chặn).
- **Câu cảnh báo trùng mã:** nguồn là gian và mã trùng có sẵn từ sàn → "Mã SKU lấy nguyên từ sàn nguồn, đang trùng nhau — …" + chỉ sang
  ô Mã gốc SKU.
- **Tệp:** `copy-listing/shared.ts` (`variantSkuSuffix`, `skuFromRoot` chuyển từ form Tạo mới sang dùng chung, thêm `skusFromRoot`);
  `source-editor.tsx` (`rootSku`, `rootOverride`, `variantSku`, phần gửi đi tính theo mã ĐANG HIỆN); `manual-product-form.tsx` chỉ đổi import.
- **Kiểm:** tsc + eslint sạch (web không có bộ test). Local (demo, đợt `thu-ma-goc-0512` seed tay, Shopee → Lazada giả lập): bài 14 phân
  loại cùng mã `TLNHUY` — gõ `tlnhuy` các dòng giữ nguyên + hiện nút; bấm Áp lại → `TLNHUY02-VANG` … `TLNHUY09-BAC`, hết cảnh báo trùng;
  Lưu → DB đúng 14 mã, ô mã gốc trống lại. Bài 9 phân loại (1 có mã, 8 trống) — gõ `aokhoac` → 8 dòng trống nhận `AOKHOAC-DEN-L` …,
  dòng có mã giữ `AOKHOAC-CU-01`, hết dòng "8 phân loại chưa có mã". Soi sáng 1600 + tối 1280: không tràn ngang.
- **CHƯA:** chạy trên gian thật; soi mobile (khung này chỉ có ở web); rào `sku_exists` (A) vẫn chặn nếu mã mới trùng mã đã có trên gian đích.

## 39. Khách Nhà Bè: "cứ báo lỗi Danh mục chưa hợp lệ" ở Sắc Đẹp › Chăm sóc tóc › Dầu gội (16/12/2026 ~22:25, anh chuyển ảnh) — GỐC: Ô ĐO LƯỜNG GỬI THIẾU ĐƠN VỊ + câu lỗi dịch nhầm — ĐÃ SỬA, kiểm local, LIVE 22:40 16/12 `37b69cbc`, CHƯA có lượt đăng thật

- **Nguyên văn Shopee (đọc trên prod, SQL chỉ đọc):** `product.error_busi — Your attribute info is invalid. Please fill in the category
  related attributes with correct attribute value`. Danh mục KHÔNG sai. Câu có chữ "category" nên `error-text.ts` bắt vào luật Danh mục
  (cùng kiểu dịch nhầm với mục 31). Khách thử 4 lần đều hỏng.
- **Số prod (đo 16/12, đừng đo lại):** 2 bài / 2 shop dính lỗi này (11/12 và 16/12), cả hai có ô đo lường gửi số trơ (`indication` 480.0;
  `Width` 4 + `Supported Weight` 10). 123 bài Shopee đã lên có thuộc tính: 0 bài gửi ô loại này. Còn 4 bài đang chờ có số trơ.
- **Docs Shopee đọc 16/12:** `get_attribute_tree.attribute_info`: `input_validation_type` là SỐ (1 INT, 3 FLOAT, 4 DATE), `format_type` 2 =
  FORMAT_QUANTITATIVE_WITH_UNIT, `attribute_unit_list`, `date_format_type` (0 ngày, 1 tháng). `add_item`: `value_unit` cho thuộc tính đo
  lường; ô ngày gửi dấu thời gian dạng chữ (prod: `Manufacture Date` = 1622480400, 0 giờ Việt Nam). Mã cũ không đọc và không gửi đơn vị.
- **Suy luận, chưa có xác nhận của Shopee:** lời báo lỗi không nêu ô nào; kết luận "thiếu đơn vị" dựa vào docs + số đo trên. Ô `100061`
  khách gõ "24 tháng" nhiều khả năng là ô ngày (chưa đọc cây thuộc tính thật của lá 100869).
- **Đã sửa:**
  - Đọc nguồn giữ đơn vị (`ListingAttribute.units`); ô đích khai `units` / `dateFormat`; tự điền "480 ML"; không chắc đơn vị thì để trống.
  - `shopeeAttributePayload` (thuần, có test): tách số + `value_unit`; không rõ đơn vị hoặc ngày sai thì ô KHÔNG bắt buộc bị bỏ (có log) để
    bài vẫn lên, ô bắt buộc thì báo tên ô + đơn vị. Nhờ vậy bài tạo trước bản sửa chỉ cần bấm Đăng lại.
  - Giao diện: ô đo lường = số + ô chọn Đơn vị (viền vàng khi chưa chọn); ô ngày = ô chọn ngày. `NativeSelect` thiếu giá trị nay có viền vàng.
  - Câu lỗi: luật thuộc tính đứng trước luật Danh mục. Thêm luật TikTok 12052223 "category is restricted … Qualification Center" (bài dầu xoa
    bóp của chính khách này, 22:25) — trước đó rơi vào luật Ủy quyền, bảo khách Kết nối lại gian.
- **Kiểm:** vitest listing 106 đạt, tsc + eslint + build web sạch. Local: lưu đúng "480.0 ML" và 1622480400; soi 1440, 1280 tối, 390.
- **Chưa làm:** chạy trên gian thật; `language` gửi "vi" trong khi docs ghi "vn" (đổi thì tên lựa chọn đổi, lệch với bài đang chờ → để riêng);
  thuộc tính nhiều giá trị vẫn gửi một giá trị.
