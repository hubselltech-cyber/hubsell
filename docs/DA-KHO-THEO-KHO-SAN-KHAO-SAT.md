# Đa kho theo kho sàn — khảo sát (06/12/2026)

> **Trạng thái: KHẢO SÁT, CHƯA CODE.** Chưa đổi dòng mã nào, chưa có migration. Các điểm chờ anh Trung chốt ở mục 9.
> Liên quan: [VI-TRI-CHUA-HANG.md](VI-TRI-CHUA-HANG.md) (cây vị trí, 24/09), [QUAN-LY-KHO-CHUAN-QUOC-TE.md](QUAN-LY-KHO-CHUAN-QUOC-TE.md) (ba ngăn số), [BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md](BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md) mục 30 (nhiều cửa hàng).

## 1. Bài toán

Khách (gian TikTok, 2 kho lấy hàng ở Phú Thọ và Ninh Bình + 1 kho trả hàng) báo Hubsell chưa quản lý được đa kho, và gửi ảnh phần mềm đang dùng: danh sách 3 kho (nhãn "Kho nhà", "Kho dropship", "Kho mặc định") + phiếu điều chỉnh tồn dạng bảng **phân loại × kho**.

Anh Trung, 06/12:
- "Sàn cho phép seller đặt nhiều kho ở nhiều tỉnh thành, và phần mềm cũng phải đồng bộ được như vậy. Ví dụ khách đặt đơn trên sàn và sàn phân về tỉnh Nam Định thì ngay lập tức kho Hubsell cũng phải trừ ở vị trí kho Nam Định."
- "Xưởng chỉ là cái tên. Ý nghĩa nó vẫn là một cái kho khác. Ví dụ khách hàng có nhiều cửa hàng (cũng coi là một kho)."
- "Phần này cần khảo sát kỹ, khảo sát cả các bên có làm được không nữa. Phần này có thể đẩy lên làm con bài chiến lược nhắm tới tệp nhiều cửa hàng."

Nói gọn: **kho nào của sàn nhận đơn thì kho đó của Hubsell bị trừ, và tồn của kho nào đẩy lên đúng kho đó trên sàn.**

## 2. Sàn làm gì

### 2.1 Luật phía nhà bán (Việt Nam)

| Sàn | Ai được dùng | Số kho | Sàn chọn kho cho đơn thế nào | Kho trả hàng |
|---|---|---|---|---|
| TikTok Shop | Mọi nhà bán. Bật rồi KHÔNG tắt được | tối đa 45 | Theo địa chỉ người mua, vùng giao của kho và tồn: kho gần nhất CÒN HÀNG, hết thì kho gần kế tiếp. Kho mặc định không ảnh hưởng việc chọn | Có tab "Kho trả hàng" riêng. Hai lượt đọc cho hai kết quả trái nhau (chỉ một kho / được nhiều kho) → **chưa chắc**, đo ở G7 |
| Shopee | Chỉ "một số người dùng nhất định", không nêu tiêu chí; API có lỗi `error_not_in_whitelist` | tối đa 30 | Kho gần địa chỉ người mua nhất | Hàng trả về đúng kho đã gửi |
| Lazada | Chưa tìm được tài liệu chính thức cho Việt Nam | (nguồn bên thứ ba, bối cảnh Malaysia: 50) | (nguồn bên thứ ba: gần nhất, phải đủ tồn cho cả đơn, có thể tách đơn) | (nguồn bên thứ ba: một địa chỉ trả hàng) |

Chi tiết đáng chú ý của TikTok: trang hướng dẫn nêu ví dụ khách cần 12, kho gần nhất còn 10 thì chỉ mua được 10, phải đặt lần hai để lấy từ kho khác → gợi ý **một dòng hàng không bị chia hai kho** (vẫn phải đo, G1). Nhập tồn theo kho trên Seller Center: tích "Thêm vào nhiều kho" ở sản phẩm hoặc sửa hàng loạt bằng Excel.

Nguồn: TikTok Seller University VN `seller-vn.tiktok.com/university/essay?knowledge_id=6837797940283137` (cập nhật 22/10/2026), `…knowledge_id=6837780085163777`, `…knowledge_id=10012361`; Shopee Uni `banhang.shopee.vn/edu/article/14247` + `14250`; Lazada chỉ có bài của BigSeller (`bigseller.com/blog/articleDetails/3634`).

### 2.2 API (đọc trang tài liệu chính thức 06/12/2026)

| Việc | TikTok (202309) | Shopee v2 | Lazada |
|---|---|---|---|
| Danh sách kho | `GET /logistics/202309/warehouses`: `id`, `name`, `type` (SALES / RETURN), `is_default`, `effect_status`, `address{…}` | `v2.shop.get_warehouse_detail`: `warehouse_id`, `location_id`, `warehouse_name`, `warehouse_type` (1 lấy hàng / 2 trả hàng), địa chỉ | chưa đọc |
| Đơn thuộc kho nào | `orders[].warehouse_id` ở cấp ĐƠN. Ghi chú của sàn: đơn có nhiều kho thì đây là **kho chính**. Dòng hàng không có mã kho; kiện (Get Package Detail) có `warehouse_id` nhưng chưa xác nhận Việt Nam có trả | `item_list[].product_location_id` ở cấp DÒNG HÀNG (chỉ gian nhiều kho) + `package_list[].item_list[].product_location_id`. Giá trị đổi được nếu `ship_order` gọi với địa chỉ lấy hàng khác | `/order/items/get` trả `warehouse_code` ở cấp DÒNG HÀNG |
| Đẩy tồn | `skus[].inventory[]{warehouse_id, quantity}`: số TUYỆT ĐỐI theo từng kho, một lệnh mang được nhiều kho. Kho không nêu trong lệnh thì **giữ nguyên số cũ** | `stock_list[].seller_stock[]{location_id, stock}`: mảng nhiều kho, số tuyệt đối. Thiếu / sai `location_id` thì sàn từ chối | `MultiWarehouseInventories > WarehouseCode` ở cả hai lệnh cập nhật tồn |
| Lọc đơn theo kho | `orders/search` nhận `warehouse_ids[]` | `v2.order.get_warehouse_filter_config` | chưa đọc |

Nguồn: `partner.tiktokshop.com/docv2/page/get-order-detail-202309`, `…/update-inventory-202309`, `…/get-warehouse-list-202309`; `open.shopee.com/documents/v2/v2.order.get_order_detail`, `v2.product.update_stock`, `v2.shop.get_warehouse_detail`; `open.lazada.com/apps/doc/api?path=/order/items/get`, `/product/price_quantity/update`.

**Chưa xác nhận được từ tài liệu (phải đo bằng đơn thật, mục 7):** đơn TikTok ở Việt Nam có khi nào gồm hàng của hai kho không; Shopee / Lazada bỏ sót một kho trong lệnh đẩy tồn thì kho đó giữ số hay về 0; TikTok có nhận `quantity = 0` theo từng kho không (tài liệu ghi khoảng 1 – 99.999).

Ba điều rút ra:
1. **Không tốn thêm lượt gọi sàn**: mã kho nằm sẵn trong các lệnh đọc đơn mình đang gọi; đẩy tồn nhiều kho đi chung một lệnh.
2. **TikTok là sàn mở đầu hợp lý**: mở cho mọi nhà bán, khách đang hỏi cũng ở TikTok. Shopee bị chặn bởi whitelist nên tệp nhỏ hơn.
3. Mã kho của Shopee và Lazada nằm ở dòng hàng, của TikTok ở đơn (và "kho chính") → mô hình dữ liệu phải lưu được tới **dòng hàng**.

## 3. Hubsell đang đứng ở đâu

### 3.1 Đã có (từ đợt Vị trí chứa hàng 24/09 + kho chuẩn quốc tế 11/2026)

- Cây vị trí `stock_locations` (kho › kệ › tầng), tồn theo cặp sản phẩm × vị trí `product_stock_levels` (có cả ngăn `committed` = đang giữ cho đơn theo vị trí).
- Sổ kho một cửa `applyStockDelta` **đã nhận `locationId` chỉ định** → trừ đúng vị trí đó; không chỉ định thì chia theo thứ tự ưu tiên ([stock-ledger.ts:189](../backend/src/services/stock-ledger.ts)).
- Hủy đơn trả về đúng vị trí đã trừ; hàng hoàn về "nơi nhận hoàn" nếu shop đặt.
- Chuyển vị trí, cất hàng lên kệ, kiểm kê theo vị trí, phiếu nhặt in vị trí, lọc bảng theo vị trí.

### 3.2 Chưa có

| # | Thiếu | Chứng cứ trong mã |
|---|---|---|
| 1 | Đơn không lưu kho sàn. TikTok: trường `warehouse_id` có trong kiểu dữ liệu nhưng không nơi nào ghi xuống DB. Shopee: `product_location_id` chỉ đọc lúc gom kiện giao hàng loạt. Lazada: chưa khai `warehouse_code` | `integrations/tiktok/client.ts:409`, `services/fulfillment/shopee.ts:287` |
| 2 | Trừ tồn của đơn không truyền vị trí → luôn theo thứ tự ưu tiên do khách xếp | `integrations/order-stock.ts:203` (`deductStockTx`) |
| 3 | Mỗi SKU sàn chỉ nhớ MỘT kho sàn (`ChannelProduct.channelStockLocationId`); kéo về thì CỘNG tồn mọi kho thành một số, đẩy lên thì ghi cả tổng vào một kho | `marketplace/adapters/tiktok-adapter.ts:122`, `integrations/stock-push-worker.ts:349`, `integrations/shopee/client.ts:959` |
| 4 | Không có bảng nối "kho sàn ↔ vị trí Hubsell" | — |
| 5 | Giữ hàng cho đơn chưa thanh toán (`holdQuantity`) chỉ có ở cấp sản phẩm, không theo vị trí | `services/low-stock.ts:42` |
| 6 | Màn Đơn hàng không lọc theo kho; phạm vi nhân viên chia theo gian, không theo kho | — |
| 7 | Quầy: mỗi shop một gian quầy, trừ theo thứ tự ưu tiên chung, không gắn vị trí (đã ghi ở BAN-TAI-QUAY mục 30.2 – 30.4) | `Channel_userId_pos_key` |
| 8 | Không có bảng nhập / sửa tồn dạng phân loại × kho; tồn theo vị trí phải bấm từng mã mới thấy | — |

### 3.3 Rủi ro có sẵn với gian nhiều kho đang bật đồng bộ tồn

Đọc mã ra, khớp với tài liệu TikTok ("kho không nêu trong lệnh giữ nguyên"); **chưa thấy xảy ra trên prod** vì chưa gian nào thuộc diện này bật đồng bộ (mục 3.4).

Ví dụ SKU thật có 30 ở kho A và 20 ở kho B trên TikTok:
1. Kéo về: Hubsell ghi tồn sàn = 50, nhớ kho A.
2. Khách nối kho, Hubsell có 50. Đẩy lên: ghi 50 vào kho A, kho B vẫn 20 → sàn thấy 70.
3. Sàn bán được 70 trong khi hàng thật 50 → bán vượt 20.

Shopee cùng lối (chọn kho đang giữ nhiều hàng nhất rồi đẩy tổng vào đó).

### 3.4 Số prod (06/12/2026, câu chỉ đọc trên Supabase)

| Câu hỏi | Số |
|---|---|
| Shop đã bật vị trí chứa hàng | 3 |
| Trong đó có ≥ 2 kho gốc | 2 (không shop nào ≥ 3) |
| Gian có SKU nằm ở ≥ 2 kho sàn khác nhau (SKU đang bán) | TikTok 3 gian (mỗi gian 2 kho, 2.656 SKU) · Shopee 1 gian (448 SKU) |
| Trong 4 gian đó, gian bật đồng bộ tồn cấp gian | 0 |

Hai lưu ý khi đọc số:
- Số gian nhiều kho là **mức tối thiểu**: mỗi SKU mình chỉ lưu một mã kho, gian nào mọi SKU cùng rơi vào một kho thì không đếm được.
- Chưa kiểm công tắc đồng bộ bật riêng từng sản phẩm (`ChannelProduct.stockSyncEnabled`).

⇒ Trong khách hiện tại, nhu cầu còn nhỏ (2 shop nhiều kho, 4 gian nhiều kho sàn). Đây là tính năng để **kéo khách mới**, chưa phải để giữ khách cũ.

## 4. Đối thủ

Đọc từ tài liệu công khai của từng hãng ngày 06/12/2026, **chưa thử trên tài khoản thật**. "Không rõ" = không tìm thấy bằng chứng, không phải "không có".

### 4.1 Trong nước

| Phần mềm | Nối kho sàn ↔ chi nhánh | Đơn trừ đúng kho sàn phân | Đẩy tồn riêng từng kho sàn | Giá thêm chi nhánh / kho | Ghi chú |
|---|---|---|---|---|---|
| **Haravan** | Có (Shopee + TikTok) | Có: đơn đặt ở kho sàn nào thì ghi vào kho tương ứng | Có, kèm tỉ lệ đẩy riêng từng kho | không rõ | Phải nhờ chăm sóc khách hàng của Haravan mở. Không nói gì về đơn dính nhiều kho, kho hoàn |
| **Sapo OmniAI** | Có (Shopee rõ; TikTok có mục "Cấu hình kho" nhưng không tả đa kho) | Có với Shopee; TikTok không rõ | Có với Shopee khi bật đa kho; mặc định là cộng các chi nhánh đẩy lên một kho | 200.000 đ / cửa hàng / tháng (gói Omni kèm 2, Growth kèm 5) | Phải nhờ nhân viên Sapo kích hoạt. Một đơn không tự trừ ở nhiều kho. Blog Sapo tự cảnh báo cộng tồn "có thể khiến kho nhận đơn không đủ hàng" |
| **Nhanh.vn** | Có "Chế độ đa kho" (TikTok từ 21/09/2023, Shopee) | Một phần: đơn có hàng ở nhiều kho sàn thì kéo về kho của "Chế độ 1 kho" | Một phần ("đồng bộ theo đa kho đã cài đặt", không nói rõ cộng hay tách) | 250.000 – 350.000 đ / cửa hàng / tháng | Gắn nhầm kho nhận hoàn TikTok vào đa kho thì lỗi đồng bộ tồn |
| **MISA eShop** | Có với Shopee (tự tạo đủ kho tương ứng) | không rõ | Có với Shopee | không rõ | Khách phải tự chọn đúng kho khớp với kho Shopee |
| **UpBase** | Một phần (kho kênh bán ↔ kho vật lý) | Một phần: tự đề xuất kho theo tồn + khoảng cách, không theo kho sàn | không rõ | không rõ | Nhắm doanh nghiệp lớn (ca 80 kho) |
| **KiotViet** | Không: mỗi gian một "chi nhánh nhận đơn và đồng bộ tồn" | Không (về chi nhánh đã chọn) | Không | 270.000 đ / chi nhánh / tháng (gói Cao cấp 375.000 đ); thêm kho 150.000 đ / tháng | Tài liệu ghi gian đa kho trên Tiki thì không đồng bộ tồn |
| **Pancake POS** | Không: một kho mặc định cho kênh | Không (trừ ở kho đã chọn) | Không (đẩy tồn tổng nhiều kho) | không rõ | — |
| **Salework** | Không: một shop một "kho trừ tồn" | Không | Không (một con số) | không rõ | — |
| TPOS, Omisell | không rõ | không rõ | không rõ | không rõ | Không đọc được tài liệu |

Nguồn: `help.haravan.com/docs/marketplaces/connect-marketplaces/huong-dan-ket-noi-da-kho-shopee-tai-haravan` + bản `…-tiktok-shop-multi-warehouse-tai-haravan`; `help.sapo.vn/ket-noi-da-kho-san-tmdt-tren-sapo-omniai`, `sapo.vn/bang-gia-sapo-omni.html`, `sapo.vn/blog/phan-mem-quan-ly-kho-tiktok`; `pos.manual.nhanh.vn/pos/kenh-ban/tiktok/cac-buoc-dong-bo-co-ban`, `nhanh.vn/bang-gia`; `kiotviet.vn/huong-dan-su-dung-kiotviet/retail-ban-online/ket-noi-san-tmdt`, `kiotviet.vn/phi-dich-vu`; `docs.pos.pages.fm/pos/thiet-lap-shop/kenh-ban/ket-noi-kenh-ban/tiktok-shop`; `docs.salework.net/…/tu-dong-dong-bo-ton-kho-len-san-tmdt`; `helpeshop.misa.vn/kb/huong-dan-cach-dong-bo-kho-hang-hoa-don-hang-tren-shopee-ve-misa-eshop`; `upbase.gitbook.io/ups/…/day-ton-san-pham`.

### 4.2 Khu vực

| Công cụ | Nối kho sàn ↔ kho công cụ | Đơn trừ đúng kho sàn phân | Đẩy tồn riêng từng kho sàn | Ghi chú |
|---|---|---|---|---|
| **Ginee** | Có, 1:1 trong một gian (TikTok, Shopee, Lazada) | Có với TikTok (kho chưa nối thì đơn vào "đơn có vấn đề"); Shopee / Lazada không nói rõ | Có; kho chưa nối bị đẩy 0 | Tạo sản phẩm gốc từ gian đa kho thì tồn bị cộng dồn |
| **BigSeller** | Có, nhiều kho BigSeller : 1 kho sàn | Một phần: phải lập quy tắc phân bổ tay "kho sàn chỉ định" (tài liệu nêu Shopee, Tokopedia); không lập thì về kho mặc định | Có (= tổng các kho nguồn đã nối); tồn > 500 đẩy 8 giờ / lần | Gói tính theo số đơn + số gian |
| SiteGiant | Một phần (TikTok, Lazada) | Một phần (suy ra) | không rõ | Khóa theo gói |
| Omisell, Jubelio, Anchanto | Có dấu vết nối kho | không rõ | không rõ | — |

Nguồn: `ginee.com/vn/help/quan-ly-da-kho-tiktok`, `ginee.com/my/help/shopee-multiwarehouse-management`; `help.bigseller.pro/en_US/detailPage/4/1/6855/content`, `help.bigseller.com/en_US/detailPage/4/1/4832/content`.

### 4.3 Rút ra

1. **Đây không phải khoảng trắng.** Haravan làm đủ vòng cho cả Shopee lẫn TikTok; Sapo làm đủ cho Shopee; Nhanh.vn và Ginee làm được phần lớn. Làm tính năng này là để **đứng ngang hàng** với nhóm đó, chưa phải thứ chỉ mình có.
2. **Khoảng trống thật nằm ở ba chỗ:**
   - Hai phần mềm quầy phổ biến nhất với người bán nhiều cửa hàng (KiotViet, Pancake) và Salework **không làm được**: một gian gắn một chi nhánh, hoặc đẩy một con số tổng.
   - Nơi làm được thì **phải nhờ hãng bật** (Haravan, Sapo) hoặc cấu hình nhiều bước (Nhanh, BigSeller). Chưa ai để khách tự nối trong một màn.
   - **Thu tiền theo chi nhánh**: 200.000 – 375.000 đ mỗi cửa hàng mỗi tháng (Sapo, KiotViet, Nhanh). Shop 5 cửa hàng trả thêm 1 – 1,9 triệu / tháng chỉ riêng khoản này.
3. **Không hãng nào tả rõ ca đơn dính hai kho sàn** và ca kho hoàn. Nhanh.vn nói thẳng là kéo về kho mặc định. Làm đúng hai ca này là điểm hơn về chất.
4. Không tìm thấy lời phàn nàn độc lập nào của người bán về chuyện này → **mức đau thực tế chưa có bằng chứng** ngoài một khách đang hỏi và 4 gian nhiều kho trên prod.

### 4.4 Phần mềm khách đang dùng (ảnh 06/12)

Giao diện tối, nút hồng, nhãn kho "Kho nhà" / "Kho dropship" / "Kho mặc định", phiếu điều chỉnh tồn dạng bảng phân loại × kho. Chưa biết tên → hỏi anh (mục 9).

## 5. Tệp "nhiều cửa hàng" cần gì — và Hubsell thiếu gì

Trừ đúng kho sàn mới là một trong sáu việc. Khách có nhiều cửa hàng cần đủ bộ thì mới bỏ phần mềm đang dùng:

| Việc | Hubsell hôm nay | Thuộc lát nào (mục 8) |
|---|---|---|
| Đơn sàn trừ đúng kho sàn đã phân | Chưa | 1 – 2 |
| Tồn từng kho đẩy lên đúng kho sàn | Chưa (đẩy tổng) | 3 |
| Mỗi cửa hàng bán tại quầy trừ đúng kho của mình | Chưa (một quầy / shop) | 5 |
| Nhân viên kho nào chỉ thấy đơn + tồn kho đó | Chưa (chia theo gian) | 4 |
| Chuyển hàng giữa các kho khác tỉnh (có chặng "đang đi đường") | Có chuyển vị trí tức thời, chưa có "đang chuyển" | 6 |
| Báo cáo doanh thu / tồn theo từng cửa hàng | Chưa | 5 |

Lợi thế sẵn có: Hubsell **không thu tiền theo số kho** (chốt 15/09, vị trí không giới hạn ở mọi gói), trong khi Sapo, KiotViet, Nhanh.vn thu 200.000 – 375.000 đ mỗi cửa hàng mỗi tháng (mục 4.1).

**Nhận định của em về "con bài chiến lược":** với tệp nhiều cửa hàng, đối thủ thật là KiotViet / Sapo / Pancake, tức phần mềm quầy. Khách tệp này chọn phần mềm vì quầy trước, sàn sau. Nên riêng lát 1 – 3 (trừ đúng kho sàn) chỉ đủ để thắng ở nhóm **bán online nhiều kho**; muốn nhắm **chuỗi cửa hàng** thì lát 5 (mỗi cửa hàng một quầy gắn một kho) phải đi cùng, nếu không khách vẫn phải giữ KiotViet cho quầy. Thông điệp bán hàng khả dĩ: "nhiều kho, nhiều cửa hàng, không tính tiền theo chi nhánh, tự nối kho sàn trong một màn".

## 6. Thiết kế đề xuất (chưa duyệt)

### 6.1 Nguyên tắc

1. **Ẩn bằng sự vắng mặt** (giữ luật 15/09): gian một kho, shop một kho không thấy gì mới. Chưa nối kho thì mọi thứ chạy y như hôm nay.
2. **Sàn là bên quyết định kho của đơn.** Hubsell không tự định tuyến đơn sàn; chỉ đọc mã kho sàn trả rồi trừ đúng chỗ.
3. **Nối một lần theo gian**, không hỏi trên từng đơn, từng sản phẩm.
4. **Không thêm lượt gọi sàn theo đơn.** Chỉ thêm 1 lệnh đọc danh sách kho mỗi gian (lúc nối + khi gặp mã kho lạ).
5. Số tổng `Product.quantityInStock` vẫn là tổng các vị trí bán được → mọi báo cáo, cảnh báo, giá trị tồn không đổi.

### 6.2 Mô hình dữ liệu

```
channel_warehouses          -- kho của gian trên sàn, kéo từ API
  channelId, externalId (warehouse_id / location_id / warehouse_code),
  name, kind (PICKUP | RETURN), isDefault, province, status,
  stockLocationId?          -- NỐI với vị trí Hubsell; NULL = chưa nối
  @@unique([channelId, externalId])

OrderItem.channelWarehouseId   -- mã kho sàn của DÒNG HÀNG (nullable)
Order.channelWarehouseId       -- mã kho sàn cấp đơn (TikTok "kho chính"); dòng hàng trống thì dùng cái này

channel_product_stocks      -- tồn sàn theo TỪNG kho (thay cho một cột channelStockLocationId)
  channelProductId, channelWarehouseId, stock, syncedAt
  @@unique([channelProductId, channelWarehouseId])
```

- Nhiều gian được nối về cùng một vị trí Hubsell (kho "Phú Thọ" của TikTok và của Shopee cùng trỏ về "Kho Phú Thọ").
- Kho sàn nối với một NÚT của cây vị trí; tồn của kho = tổng các vị trí bán được trong cả nhánh (kho › kệ › tầng).
- Cột mới đều nullable, thêm bằng `ADD COLUMN` không viết lại bảng → an toàn với bảng đơn lớn.

### 6.3 Luật

| Lúc | Luật |
|---|---|
| Đơn về | Lưu mã kho sàn. Gian có nối kho → giữ / trừ ở nhánh vị trí đã nối (trong nhánh vẫn chia theo thứ tự ưu tiên kệ). Kho chưa nối hoặc sàn không trả mã → chạy như cũ |
| Kho của đơn đổi sau khi đã giữ (Shopee đổi địa chỉ lấy hàng lúc giao) | Chuyển phần đang giữ sang kho mới trong một giao dịch, ghi nhật ký |
| Kho được phân hết hàng trên sổ | Vẫn trừ, cho âm tại kho đó (đúng luật "phơi bày bán vượt" hiện có) |
| Đẩy tồn | Gian có nối kho: mỗi kho sàn nhận tồn bán của nhánh vị trí nối với nó, tất cả kho trong MỘT lệnh. Kho sàn chưa nối: đẩy 0 hay để yên → chờ anh chốt (mục 9) |
| Vị trí Hubsell không nối kho sàn nào (cửa hàng chỉ bán quầy, kho dự trữ) | Gian đã bật nối kho thì hàng ở đó KHÔNG lên sàn. Đây cũng là lời giải cho khe "vị trí chỉ bán tại quầy" ở BAN-TAI-QUAY mục 30.4 |
| Hàng hoàn | Kho trả hàng của sàn ↔ vị trí "Nhận hoàn" (đã có cờ `isReturnDefault`) |
| Hủy đơn | Như cũ: trả về đúng vị trí đã trừ |

### 6.4 Quy mô (50.000 khách, > 1 triệu đơn / ngày)

- Bảng nối kho đọc theo gian, giữ trong bộ nhớ đệm ngắn; không truy vấn theo từng đơn.
- Trừ theo nhánh dùng lại khóa `FOR UPDATE` trên các dòng `product_stock_levels` của sản phẩm, thứ tự khóa theo mã sản phẩm tăng dần như hiện nay → không thêm kiểu khóa chéo mới. Lưu ý worker đã có deadlock 40P01 từ trước (BAN-TAI-QUAY mục 37 – 40): lát 2 phải có test hai đơn cùng lúc trên cùng sản phẩm, khác kho.
- Đẩy tồn: số lệnh gọi sàn không tăng (nhiều kho chung một lệnh), chỉ thân lệnh dài hơn.
- Giữ hàng cho đơn chưa thanh toán (`holdQuantity`) hiện ở cấp sản phẩm: lát đầu để nguyên (phần này nhỏ, sống ngắn), ghi là giới hạn đã biết.

## 7. Giả thuyết phải đo trước khi viết mã

| # | Giả thuyết | Cách đo | Vì sao cần |
|---|---|---|---|
| G1 | Đơn TikTok ở Việt Nam luôn chỉ thuộc MỘT kho (sàn tách đơn theo kho) | Script chỉ đọc trên 3 gian TikTok nhiều kho: lấy 200 đơn gần nhất, đếm `warehouse_id` cấp đơn và cấp kiện | Sai thì phải đọc kho theo kiện, thêm lượt gọi |
| G2 | `warehouse_id` có mặt ngay từ lúc đơn mới tạo (kể cả chưa thanh toán) | Cùng script: nhóm theo trạng thái | Quyết định giữ hàng theo kho được từ lúc nào |
| G3 | Shopee `item_list[].product_location_id` có trong lượt đọc đơn mình đang gọi | Script chỉ đọc trên gian Shopee nhiều kho | Thiếu thì phải thêm trường xin, hoặc thêm lượt gọi |
| G4 | Đẩy tồn bỏ sót một kho: TikTok giữ số cũ (tài liệu nói vậy), Shopee / Lazada chưa rõ | Thử trên gian thử của mình, 1 SKU | Quyết định luật "kho chưa nối" |
| G5 | TikTok nhận `quantity = 0` theo từng kho | Như G4 | Kho hết hàng phải về 0 được |
| G6 | Mã kho sàn ổn định (không đổi khi khách sửa tên / địa chỉ kho) | Đọc danh sách kho hai lần cách nhau, sau khi sửa tên | Khóa nối dựa vào mã này |
| G7 | TikTok Việt Nam: một gian có mấy kho trả hàng, đơn hoàn về kho trả nào | Đọc danh sách kho (`type = RETURN_WAREHOUSE`) của 3 gian + vài đơn hoàn | Quyết định hàng hoàn về vị trí nào |

G1 – G3 và G7 chỉ đọc, chạy được ngay trên prod khi anh cho phép. G4 – G5 là lệnh GHI lên sàn → chỉ làm trên gian thử.

## 8. Lộ trình lát (đề xuất)

| Lát | Nội dung | Khách thấy gì | Rủi ro |
|---|---|---|---|
| 0 | Đo G1 – G7 | Không | Không |
| 1 | Kéo danh sách kho sàn + lưu mã kho trên đơn / dòng hàng (chạy bóng: ghi nhật ký "nếu trừ theo kho thì trừ ở đâu", chưa đổi cách trừ) | Không | Thấp |
| 2 | Màn nối kho theo gian + trừ / giữ đúng kho | Hộp "Nối kho sàn" ở gian nhiều kho | Chạm lõi sổ kho |
| 3 | Đẩy tồn theo từng kho + kéo tồn sàn theo từng kho (sửa luôn rủi ro mục 3.3). **Lên cùng lát 2**, không tách | Cột tồn sàn theo kho | Chạm hàng đợi đẩy tồn |
| 4 | Lọc Đơn hàng / phiếu nhặt theo kho + phạm vi nhân viên theo kho + bảng tồn phân loại × kho | Có | Vừa |
| 5 | Quầy gắn vị trí, nhiều cửa hàng, báo cáo theo cửa hàng (nhập với lát 5 của Bán tại quầy) | Có | Lớn, cần khảo sát riêng |
| 6 | Phiếu chuyển kho có chặng "đang chuyển" | Có | Vừa |

Sàn: TikTok trước (lát 1 – 3), Shopee kế, Lazada khi có gian thật để đo.

## 9. Chờ anh chốt

1. Có làm không, và cho chạy **lát 0** (script chỉ đọc trên prod) ngay không.
2. Phạm vi "con bài chiến lược": chỉ lát 1 – 4 (nhà bán online nhiều kho) hay đi tới lát 5 – 6 (chuỗi cửa hàng). Mục 5 cho thấy chuỗi cửa hàng cần cả quầy theo cửa hàng.
3. Kho sàn chưa nối với vị trí nào: đẩy 0 (an toàn, không bán vượt nhưng khách quên nối là mất đơn) hay để yên số trên sàn (không mất đơn nhưng Hubsell không quản).
4. Gói: giữ "không thu tiền theo số kho" làm điểm bán, hay nối kho sàn chỉ mở từ một bậc gói nào đó.
5. Phần mềm khách đang dùng trong ảnh tên gì (để soi đúng đối thủ).

## 10. Mức chắc

- **Chắc (đọc mã / đọc tài liệu chính thức / đo prod):** mục 2.2 trừ các ô "chưa đọc / chưa xác nhận", mục 3.1 – 3.2, số ở 3.4.
- **Suy ra từ mã, chưa thấy trên prod:** rủi ro bán vượt ở 3.3.
- **Nguồn bên thứ ba hoặc tóm tắt:** luật chọn kho của TikTok Việt Nam (đọc qua bản tóm tắt trang), toàn bộ dòng Lazada ở 2.1.
- **Chưa kiểm:** bảy giả thuyết mục 7.
