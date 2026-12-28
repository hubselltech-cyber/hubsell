// ============================================================
// HÀNG RÀO KẾ HOẠCH CÂU LỆNH (lát 4.4, 12/12/2026) — chạy tay trên DB dev:
//   npx tsx scripts/plan-fence.ts          (dựng dữ liệu → đo → xóa)
//   npx tsx scripts/plan-fence.ts --keep   (giữ schema "planfence" để soi tay)
//   npx tsx scripts/plan-fence.ts --reuse  (dùng lại schema đã --keep, không dựng lại; mục chỉ mục chết của
//                                           sổ đã bị lượt trước dọn nên số của mục sổ cái sẽ thấp hơn)
//
// Vì sao có: các câu chạy ĐỊNH KỲ cho MỌI chủ shop (vòng quét cảnh báo, câu kiểm sổ trước mỗi báo cáo)
// trên DB dev vài chục nghìn dòng lúc nào cũng nhanh; lên production chúng tốn theo cỡ bảng hoặc theo dữ
// liệu của chủ shop KHÁC mà không test nào bắt được. Hai ca thật 11–12/12/2026:
//   · câu cháy hàng đọc mọi đơn 30 ngày của shop không dùng kho — 204 nghìn trang, 11,4 giây, ra 0 dòng;
//   · câu "sổ sạch chưa" lội qua mục chỉ mục chết của mọi chủ shop — 13 nghìn trang mỗi lượt xem báo cáo.
//
// Cách làm: dựng schema riêng "planfence" gồm BẢN SAO cấu trúc + chỉ mục của bảng thật (CREATE TABLE … LIKE
// … INCLUDING INDEXES), đổ dữ liệu giả PHÂN BỐ XẤU (shop rất nhiều đơn không dùng kho; shop danh mục kho
// khổng lồ ít đơn; 78 % dòng sàn chưa nối; sổ đầy mục chỉ mục chết), rồi chạy ĐÚNG câu lệnh của mã thật
// (import hàm dựng SQL từ src/) với search_path trỏ vào schema đó và đọc EXPLAIN (ANALYZE, BUFFERS).
// Mỗi câu có TRẦN số trang 8 kB được chạm; vượt trần → thoát mã 1.
//
// ★ Mỗi câu đo HAI kế hoạch, trần áp cho số XẤU hơn:
//   · "biết giá trị"  — EXPLAIN với tham số đã gắn (như khi gõ tay số viết thẳng);
//   · "kế hoạch chung" — PREPARE + EXPLAIN EXECUTE dưới plan_cache_mode = force_generic_plan: kế hoạch Postgres
//     có thể chuyển sang sau vài lượt chạy trên cùng kết nối, vì mã thật gửi câu chuẩn bị sẵn có tham số.
// Vì sao: 12/12/2026 câu "sổ sạch chưa" có rào EXISTS cả sổ đo "biết giá trị" 476 trang, lên production thì
// kế hoạch chung quét tuần tự cả sổ (141 lượt, ~12 GB đọc đĩa trong 9 phút rưỡi) — phải rút. Câu đó giữ lại ở
// cuối CHECKS làm ca TỰ KIỂM: hàng rào phải bắt được nó, không bắt được = hàng rào hỏng.
//
// Thêm câu mới vào hàng rào: tách phần dựng SQL của nó thành hàm trả Prisma.Sql, rồi thêm một mục vào CHECKS.
// Trần đặt = khoảng 5–10 lần số đo được lúc viết (ghi số đo cạnh trần) — đủ rộng để không báo oan khi bộ
// lập kế hoạch đổi nhẹ, đủ chặt để bắt ca "tốn theo cỡ bảng".
//
// KHÔNG chạy trong bộ test thường (dựng ~1,5 triệu dòng mất chừng 100 giây). Chỉ chạy trên localhost.
// ============================================================

import "dotenv/config";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { stockoutGateSql, stockoutSql } from "../src/services/ops-alerts";
import {
  payoutShortRefsSql,
  payoutShortSummarySql,
  pendingPayoutRefsSql,
  pendingPayoutSummarySql,
  shipDiffRefsSql,
  shipDiffSummarySql,
} from "../src/services/ops-alert-order-queries";
import { ledgerFreshnessSql, ledgerScopeSql } from "../src/services/order-ledger";
import { LEDGER_FORMULA_VERSION } from "../src/lib/order-ledger";
import { parseOrderListFilters, pinnedOrderCountSql, pinnedOrderIdsSql, restOrderNewestSql, scopeChannelsSql } from "../src/services/order-list";
import { EXPRESS_KEYWORDS } from "../src/services/shipping";
import { orderCountCellsSql } from "../src/services/order-list-counts";
import { returnCodeOrdersSql } from "../src/services/order-return-codes";
import { claimedOrderIdsSql } from "../src/services/fulfillment/handover-sheet-claim";
import {
  backfillSql,
  channelCostParts,
  leafKeysFrom,
  leafKeysSql,
  warehouseCostParts,
  zeroLinesByKeys,
  zeroLinesByScan,
  type LeafKeys,
} from "../src/lib/cost-price";

const SCHEMA = "planfence";
const REUSE = process.argv.includes("--reuse");
const KEEP = REUSE || process.argv.includes("--keep");

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("plan-fence: DATABASE_URL không phải localhost — dừng (script này tạo và xóa schema).");
  process.exit(2);
}

// ── Chủ shop giả ──
const BIG_NO_WH = "pf-own-big"; // 40.000 đơn / 30 ngày, KHÔNG có sản phẩm kho, 1.000 dòng sàn chưa nối
const BIG_CATALOG = "pf-own-cat"; // 44.000 sản phẩm kho (8.800 hết), 19.000 dòng nối, 750 đơn
const OOS_SELLING = "pf-own-oos"; // 5.000 sản phẩm kho (2.700 hết) đều nối, 12.000 đơn — cổng PHẢI mở
const BACKGROUND = "pf-own-200"; // một trong 250 chủ shop nền: 1.200 đơn, 1.000 dòng sàn chưa nối, không kho
const BACKGROUND_WH = "pf-own-17"; // chủ shop nền CÓ kho: 300 sản phẩm kho đều còn hàng, chưa nối gian
const COST_SHOP = "pf-own-cost"; // shop đang nhập giá vốn: 60.000 đơn / 90.000 dòng còn 0, 2.000 mã sàn (500 mã nối kho)
// Shop NẰM XEN (28/12/2026, lát L0 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md): 30.000 đơn rải đều giữa 420.000 đơn của
// 300 shop khác (6,7 % khối, như shop lớn trên production), dòng rộng như thật, 3,5 % đơn mới còn đang mở.
const MIX_SHOP = "pf-own-mix";
const MIX_ROWS = 450_000;

type PlanNode = {
  "Node Type": string;
  "Relation Name"?: string;
  "Actual Loops"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  Plans?: PlanNode[];
};

async function ddl(sql: string): Promise<void> {
  await prisma.$executeRawUnsafe(sql);
}

async function build(): Promise<void> {
  const t0 = Date.now();
  await ddl(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await ddl(`CREATE SCHEMA ${SCHEMA}`);
  for (const t of ["Channel", "ChannelProduct", "Product", "Order", "OrderItem", "order_return_codes", "notifications"]) {
    await ddl(`CREATE TABLE ${SCHEMA}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
  }
  // Sổ thật chia mảnh theo tháng; ở đây một bảng thường cùng cột + cùng chỉ mục là đủ để tái hiện ca "mục
  // chỉ mục chết". Tắt autovacuum để mục chết nằm lại như mảnh cũ trên production (dưới ngưỡng 20 %).
  await ddl(
    `CREATE TABLE ${SCHEMA}.order_ledger (LIKE public.order_ledger INCLUDING DEFAULTS INCLUDING INDEXES) WITH (autovacuum_enabled = false)`
  );

  // Gian: 250 chủ shop nền + 3 chủ shop đặc biệt (shop danh mục lớn có 2 gian).
  await ddl(`
    INSERT INTO ${SCHEMA}."Channel" (id, "userId", "channelName", "shopName", "externalShopId", status)
    SELECT 'pf-ch-' || n, 'pf-own-' || n, 'SHOPEE'::public."ChannelName", 'Gian ' || n, 'pf-' || n, 'ACTIVE' FROM generate_series(1, 250) n
    UNION ALL SELECT 'pf-ch-big', '${BIG_NO_WH}', 'SHOPEE'::public."ChannelName", 'Gian nhieu don', 'pf-big', 'ACTIVE'
    UNION ALL SELECT 'pf-ch-cat1', '${BIG_CATALOG}', 'SHOPEE'::public."ChannelName", 'Gian danh muc 1', 'pf-cat1', 'ACTIVE'
    UNION ALL SELECT 'pf-ch-cat2', '${BIG_CATALOG}', 'TIKTOK'::public."ChannelName", 'Gian danh muc 2', 'pf-cat2', 'ACTIVE'
    UNION ALL SELECT 'pf-ch-oos', '${OOS_SELLING}', 'SHOPEE'::public."ChannelName", 'Gian het hang', 'pf-oos', 'ACTIVE'`);

  // Sản phẩm kho: shop danh mục lớn 44.000 (cứ 5 cái 1 cái hết), shop hết hàng 5.000 (2.700 cái đầu hết),
  // và 60 chủ shop nền mỗi shop 300 cái còn hàng. Phải có nhóm 60 shop này: production có 62 chủ shop dùng kho;
  // nếu chỉ 2 chủ shop giữ cả bảng thì kế hoạch chung ước "nửa bảng thuộc một chủ shop" và quét tuần tự — một
  // kết quả của dữ liệu giả, không phải của production (đã soi kế hoạch chung trên production 01:11 12/12/2026:
  // đi chỉ mục "Product_userId_idx").
  await ddl(`
    INSERT INTO ${SCHEMA}."Product" (id, "userId", "skuCode", "productName", "quantityInStock")
    SELECT 'pf-p-bg-' || n || '-' || g, 'pf-own-' || n, 'BG-' || n || '-' || g, 'x', 10
    FROM generate_series(1, 60) n, generate_series(1, 300) g
    UNION ALL
    SELECT 'pf-p-cat-' || g, '${BIG_CATALOG}', 'CAT-' || g, 'x', CASE WHEN g % 5 = 0 THEN 0 ELSE 10 END
    FROM generate_series(1, 44000) g
    UNION ALL
    SELECT 'pf-p-oos-' || g, '${OOS_SELLING}', 'OOS-' || g, 'x', CASE WHEN g <= 2700 THEN 0 ELSE 10 END
    FROM generate_series(1, 5000) g`);

  // Dòng sàn: 251.000 dòng CHƯA nối (nền + shop nhiều đơn) + 24.000 dòng đã nối.
  await ddl(`
    INSERT INTO ${SCHEMA}."ChannelProduct" (id, "channelId", "channelSku", "productName", "productId")
    SELECT 'pf-cp-' || n || '-' || g, 'pf-ch-' || n, 'S' || g, 'x', NULL
    FROM generate_series(1, 250) n, generate_series(1, 1000) g
    UNION ALL SELECT 'pf-cp-big-' || g, 'pf-ch-big', 'S' || g, 'x', NULL FROM generate_series(1, 1000) g
    UNION ALL SELECT 'pf-cp-cat-' || g, CASE WHEN g % 2 = 0 THEN 'pf-ch-cat1' ELSE 'pf-ch-cat2' END, 'S' || g, 'x', 'pf-p-cat-' || g
    FROM generate_series(1, 19000) g
    UNION ALL SELECT 'pf-cp-oos-' || g, 'pf-ch-oos', 'S' || g, 'x', 'pf-p-oos-' || g FROM generate_series(1, 5000) g`);

  // Đơn: nền 300.000 (rải 60 ngày), shop nhiều đơn 40.000 (30 ngày), danh mục lớn 750, hết hàng 12.000.
  await ddl(`
    INSERT INTO ${SCHEMA}."Order" (id, "channelId", "orderCode", "customerName", "createdAt")
    SELECT 'pf-o-' || n || '-' || g, 'pf-ch-' || n, 'PF' || n || '-' || g, 'x', (now() AT TIME ZONE 'UTC') - (g % 60) * INTERVAL '1 day'
    FROM generate_series(1, 250) n, generate_series(1, 1200) g
    UNION ALL SELECT 'pf-o-big-' || g, 'pf-ch-big', 'PFBIG-' || g, 'x', (now() AT TIME ZONE 'UTC') - (g % 29) * INTERVAL '1 day'
    FROM generate_series(1, 40000) g
    UNION ALL SELECT 'pf-o-cat-' || g, 'pf-ch-cat1', 'PFCAT-' || g, 'x', (now() AT TIME ZONE 'UTC') - (g % 29) * INTERVAL '1 day'
    FROM generate_series(1, 750) g
    UNION ALL SELECT 'pf-o-oos-' || g, 'pf-ch-oos', 'PFOOS-' || g, 'x', (now() AT TIME ZONE 'UTC') - (g % 29) * INTERVAL '1 day'
    FROM generate_series(1, 12000) g`);

  // Mã yêu cầu hoàn: ~1 triệu mã, trỏ về đơn của chính gian (phần lớn mã đơn không có trong bảng đơn giả).
  await ddl(`
    INSERT INTO ${SCHEMA}.order_return_codes ("channelId", code, "orderCode")
    SELECT c.id, 'RC' || lpad(g::text, 13, '0'), CASE WHEN c.id = 'pf-ch-big' THEN 'PFBIG-' ELSE 'PF' || substr(c.id, 7) || '-' END || g
    FROM ${SCHEMA}."Channel" c, generate_series(1, 4000) g`);

  // Dòng hàng: nền + shop nhiều đơn không mang productId (không dùng kho); shop danh mục lớn bán hàng CÒN
  // tồn (số không chia hết cho 5); shop hết hàng cứ 10 đơn có 1 đơn chạm hàng đã hết.
  await ddl(`
    INSERT INTO ${SCHEMA}."OrderItem" (id, "orderId", "channelSku", "productName", quantity, price, "productId")
    SELECT o.id || '-' || k, o.id, 'S', 'x', 1, 1000, NULL
    FROM ${SCHEMA}."Order" o, generate_series(1, 2) k
    WHERE (o."channelId" LIKE 'pf-ch-%' AND o."channelId" NOT IN ('pf-ch-cat1', 'pf-ch-cat2', 'pf-ch-oos'))
      AND (k = 1 OR right(o.id, 1) IN ('1', '2', '3', '4'))
    UNION ALL
    SELECT 'pf-oi-cat-' || g, 'pf-o-cat-' || g, 'S', 'x', 1, 1000, 'pf-p-cat-' || (g * 5 + 1) FROM generate_series(1, 750) g
    UNION ALL
    SELECT 'pf-oi-oos-' || g, 'pf-o-oos-' || g, 'S', 'x', 1, 1000,
           'pf-p-oos-' || CASE WHEN g % 10 = 0 THEN 1 + g % 2700 ELSE 2701 + g % 2300 END
    FROM generate_series(1, 12000) g`);

  // Shop đang nhập giá vốn (25/12/2026): mỗi mã sàn ~45 dòng đơn còn 0; 500 mã đầu nối về sản phẩm kho có giá và
  // không có giá riêng; cứ 20 dòng có 1 dòng cũ chưa có id lá (khớp theo mã); một phần dòng mang productId.
  await ddl(`
    INSERT INTO ${SCHEMA}."Channel" (id, "userId", "channelName", "shopName", "externalShopId", status)
    VALUES ('pf-ch-cost', '${COST_SHOP}', 'SHOPEE'::public."ChannelName", 'Gian nhap gia von', 'pf-cost', 'ACTIVE')`);
  await ddl(`
    INSERT INTO ${SCHEMA}."Product" (id, "userId", "skuCode", "productName", "quantityInStock", "costPrice")
    SELECT 'pf-p-cost-' || g, '${COST_SHOP}', 'COST-' || g, 'x', 10, 500 FROM generate_series(1, 500) g`);
  await ddl(`
    INSERT INTO ${SCHEMA}."ChannelProduct" (id, "channelId", "channelSku", "productName", "externalId", "costPrice", "productId")
    SELECT 'pf-cp-cost-' || g, 'pf-ch-cost', 'PC-' || g, 'x', 'pfc' || g || '-1',
           CASE WHEN g > 500 THEN 1000 END, CASE WHEN g <= 500 THEN 'pf-p-cost-' || g END
    FROM generate_series(1, 2000) g`);
  await ddl(`
    INSERT INTO ${SCHEMA}."Order" (id, "channelId", "orderCode", "customerName", "createdAt")
    SELECT 'pf-o-cost-' || g, 'pf-ch-cost', 'PFCOST-' || g, 'x', (now() AT TIME ZONE 'UTC') - (g % 89) * INTERVAL '1 day'
    FROM generate_series(1, 60000) g`);
  await ddl(`
    INSERT INTO ${SCHEMA}."OrderItem" (id, "orderId", "channelSku", "productName", quantity, price, "productId", "externalId")
    SELECT 'pf-oi-cost-' || g || '-' || k, 'pf-o-cost-' || g, 'PC-' || leaf, 'x', 1, 1000,
           CASE WHEN leaf <= 500 AND g % 7 = 0 THEN 'pf-p-cost-' || leaf END,
           CASE WHEN (g + k) % 20 = 0 THEN NULL ELSE 'pfc' || leaf || '-1' END
    FROM generate_series(1, 60000) g, generate_series(1, 2) k, LATERAL (SELECT 1 + (g * k) % 2000 AS leaf) l
    WHERE k = 1 OR g % 2 = 0`);

  // Sổ: 300.000 dòng vào với phiên bản 0 + bẩn (như trigger tạo dòng nháp) rồi được "tính" lên phiên bản
  // hiện tại → 300.000 mục chỉ mục chết mang phiên bản 0, không ai dọn.
  await ddl(`
    INSERT INTO ${SCHEMA}.order_ledger ("orderId", "createdDate", "channelId", "ownerId", "channelName", "orderCode", "createdAt",
                                        "shippingStatus", "returnStatus", "formulaVersion", "dirtyAt")
    SELECT 'pf-l-' || n || '-' || g, (current_date - (g % 60)), 'pf-ch-' || n, 'pf-own-' || n, 'SHOPEE'::public."ChannelName", 'PF' || n || '-' || g,
           (now() AT TIME ZONE 'UTC') - (g % 60) * INTERVAL '1 day',
           (enum_range(NULL::public."ShippingStatus"))[1], (enum_range(NULL::public."ReturnStatus"))[1], 0, now()
    FROM generate_series(1, 300) n, generate_series(1, 1000) g`);
  await ddl(`UPDATE ${SCHEMA}.order_ledger SET "formulaVersion" = ${LEDGER_FORMULA_VERSION}, "dirtyAt" = NULL`);

  // ── Khối NẰM XEN (lát L0). Các shop giả ở trên chèn lần lượt từng shop nên đơn của một shop nằm liền nhau trong
  // bảng — đẹp hơn production rất nhiều: ở production đơn của mọi shop về xen kẽ theo thời gian, đọc hết đơn của một
  // shop lớn là chạm gần hết số trang của cả bảng (đo 28/12/2026). Khối này tái hiện đúng điều đó: mỗi dòng thuộc một
  // shop khác dòng kế bên, cột rộng như đơn thật, trạng thái / hãng / tên hãng phân bố như `pg_stats` production.
  await ddl(`
    INSERT INTO ${SCHEMA}."Channel" (id, "userId", "channelName", "shopName", "externalShopId", status)
    SELECT 'pf-ch-mixbg-' || n, 'pf-own-mixbg-' || n, 'SHOPEE'::public."ChannelName", 'Gian xen ' || n, 'pf-mixbg-' || n, 'ACTIVE' FROM generate_series(1, 300) n
    UNION ALL SELECT 'pf-ch-mix' || n, '${MIX_SHOP}', (CASE WHEN n = 3 THEN 'SHOPEE' ELSE 'TIKTOK' END)::public."ChannelName", 'Gian nam xen ' || n, 'pf-mix' || n, 'ACTIVE' FROM generate_series(1, 3) n`);
  await ddl(`
    INSERT INTO ${SCHEMA}."Order" (id, "channelId", "orderCode", "customerName", "createdAt", "shippingStatus", carrier, "shippingCarrierName",
                                   "labelPrintedAt", "packingDoneAt", "itemCount", "returnStatus", "isPreOrder", "cancelRequestedAt", "buyerNote", "totalAmount",
                                   "deliveredAt", "isSettled", "shippingFeeDiff", "shippingDisputeStatus", "payoutShortfall", "expectedPayout")
    SELECT 'pf-o-mix-' || g,
           CASE WHEN g % 15 = 0 THEN 'pf-ch-mix' || (1 + (g / 15) % 3) ELSE 'pf-ch-mixbg-' || (1 + (g::bigint * 7919) % 300) END,
           'PFMIX' || g, 'Khach ' || g,
           (now() AT TIME ZONE 'UTC') - (${MIX_ROWS} - g) * INTERVAL '30 seconds',
           st.s::public."ShippingStatus",
           cr.c::public."Carrier",
           CASE WHEN h.h5 < 17 THEN NULL
                WHEN h.h5 < 32 THEN (ARRAY['SPX Instant','Hỏa Tốc','GrabExpress','Siêu Tốc - 4 Giờ'])[1 + h.h6 % 4]
                ELSE (ARRAY['J&T Express','Standard shipping','Vận chuyển tiêu chuẩn','SPX Express','Nhanh','Giao Hàng Nhanh','BEST Express','Viettel Post','Ninja Van','Tiết kiệm','Hàng Cồng Kềnh','Standard Delivery','Next-day delivery','Trong Ngày','J&T','Express','VNPost Nhanh','GHTK'])[1 + h.h6 % 18] END,
           CASE WHEN (st.s = 'PROCESSED' AND h.h3 < 600) OR (st.s IN ('DELIVERED','SHIPPING') AND h.h3 < 25) THEN now() - (${MIX_ROWS} - g) * INTERVAL '29 seconds' END,
           CASE WHEN (st.s = 'PROCESSED' AND h.h3 < 150) OR (st.s IN ('DELIVERED','SHIPPING') AND h.h3 < 4) THEN now() - (${MIX_ROWS} - g) * INTERVAL '28 seconds' END,
           CASE WHEN h.h4 < 700 THEN 1 WHEN h.h4 < 900 THEN 2 WHEN h.h4 < 990 THEN 3 ELSE 0 END,
           (CASE WHEN st.s <> 'DELIVERED' OR h.h7 < 973 THEN 'NONE' WHEN h.h7 < 992 THEN 'AWAITING' ELSE 'RECEIVED' END)::public."ReturnStatus",
           h.h8 < 24,
           CASE WHEN st.s IN ('PENDING','PROCESSED','SHIPPING') AND h.h9 % 400 = 0 THEN now() END,
           repeat('x', 380),
           100000 + h.h1,
           -- Chuông cảnh báo (lát L2): đơn giao xong sau 3 ngày; đơn cũ hơn ~9 ngày đã quyết toán trừ 1 % bị treo; 2,4 % đơn
           -- bị trừ thêm phí ship, phần lớn đã đối soát; rất ít đơn sàn trả thiếu — như pg_stats production 28/12/2026.
           CASE WHEN st.s = 'DELIVERED' THEN (now() AT TIME ZONE 'UTC') - (${MIX_ROWS} - g) * INTERVAL '30 seconds' + INTERVAL '3 days' END,
           st.s = 'DELIVERED' AND g < ${MIX_ROWS} * 0.94 AND h.h9 >= 10,
           CASE WHEN h.h8 >= 976 THEN 5000 + h.h1 ELSE 0 END,
           (CASE WHEN h.h8 >= 976 AND h.h7 < 850 THEN 'DA_DOI_SOAT' ELSE 'CHO_KHIEU_NAI' END)::public."ShippingDisputeStatus",
           CASE WHEN h.h9 = 999 AND h.h8 < 500 THEN 5000 + h.h2 ELSE 0 END,
           CASE WHEN h.h4 < 350 THEN 90000 + h.h1 END
    FROM generate_series(1, ${MIX_ROWS}) g,
         LATERAL (SELECT (abs(hashtext('a' || g)::bigint) % 1000)::int h1, (abs(hashtext('b' || g)::bigint) % 1000)::int h2, (abs(hashtext('c' || g)::bigint) % 1000)::int h3,
                         (abs(hashtext('d' || g)::bigint) % 1000)::int h4, (abs(hashtext('e' || g)::bigint) % 1000)::int h5, (abs(hashtext('f' || g)::bigint) % 1000)::int h6,
                         (abs(hashtext('g' || g)::bigint) % 1000)::int h7, (abs(hashtext('h' || g)::bigint) % 1000)::int h8, (abs(hashtext('i' || g)::bigint) % 1000)::int h9) h,
         LATERAL (SELECT CASE WHEN g > ${MIX_ROWS} * 0.965 THEN (CASE WHEN h.h1 < 770 THEN 'SHIPPING' WHEN h.h1 < 885 THEN 'PENDING' ELSE 'PROCESSED' END)
                              ELSE (CASE WHEN h.h1 < 830 THEN 'DELIVERED' ELSE 'CANCELLED' END) END AS s) st,
         LATERAL (SELECT CASE WHEN h.h2 < 706 THEN 'JT' WHEN h.h2 < 886 THEN 'SPX' WHEN h.h2 < 943 THEN 'GHN' WHEN h.h2 < 963 THEN 'BEST' WHEN h.h2 < 971 THEN 'VIETTEL_POST'
                              WHEN h.h2 < 977 THEN 'KHAC' WHEN h.h2 < 978 THEN 'NINJA_VAN' END AS c) cr`);

  // VACUUM để các trang đơn cũ mang dấu "all-visible" như production (93 % số trang, đo 28/12/2026) — không có dấu này thì
  // Postgres không trả lời được từ chỉ mục. Rồi chạm lại 6 % đơn mới nhất của khối nằm xen: trang của chúng mất dấu, như
  // đơn đang mở trên production bị cập nhật liên tục.
  await ddl(`VACUUM (ANALYZE) ${SCHEMA}."Order"`);
  await ddl(`UPDATE ${SCHEMA}."Order" SET "sellerNote" = 't' WHERE id LIKE 'pf-o-mix-%' AND "createdAt" > (now() AT TIME ZONE 'UTC') - (${MIX_ROWS} * 0.06) * INTERVAL '30 seconds'`);

  // ── Thông báo (lát L3, 28/12/2026): 240.000 dòng của 400 chủ shop nằm xen, một nửa chưa đọc như production. Shop nằm
  // xen có 16.000 thông báo, 8.000 chưa đọc. VACUUM rồi chạm lại 5 % dòng mới nhất (trang của chúng mất dấu "all-visible").
  await ddl(`
    INSERT INTO ${SCHEMA}."notifications" (id, "ownerId", type, title, body, "readAt", "createdAt", category)
    SELECT 'pf-n-' || g,
           CASE WHEN g % 15 = 0 THEN '${MIX_SHOP}' ELSE 'pf-own-mixbg-' || (1 + (g::bigint * 7919) % 400) END,
           'ops.alert', 'Thong bao ' || g, repeat('x', 300),
           CASE WHEN (abs(hashtext('n' || g)::bigint) % 1000) < 500 THEN now() END,
           (now() AT TIME ZONE 'UTC') - (240000 - g) * INTERVAL '30 seconds',
           (ARRAY['orders','finance','inventory','ads','system'])[1 + g % 5]
    FROM generate_series(1, 240000) g`);
  await ddl(`VACUUM (ANALYZE) ${SCHEMA}."notifications"`);
  await ddl(`UPDATE ${SCHEMA}."notifications" SET link = 't' WHERE "createdAt" > (now() AT TIME ZONE 'UTC') - 12000 * INTERVAL '30 seconds'`);

  for (const t of ["Channel", "ChannelProduct", "Product", "Order", "OrderItem", "order_return_codes", "order_ledger", "notifications"]) {
    await ddl(`ANALYZE ${SCHEMA}."${t}"`);
  }
  console.log(`[plan-fence] dựng dữ liệu xong sau ${((Date.now() - t0) / 1000).toFixed(1)} giây`);
}

type Mode = "known" | "generic";
type Measured = { pages: number; ms: number; touched: string[]; seqScans: string[] };
type ExplainRows = { "QUERY PLAN": { Plan: PlanNode; "Execution Time": number }[] }[];

/** Giá trị tham số → chữ SQL, để truyền vào EXECUTE (chỉ dùng cho dữ liệu giả của chính script này). */
function lit(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return `'${v.toISOString()}'`;
  if (Array.isArray(v)) return v.length === 0 ? "'{}'" : `ARRAY[${v.map(lit).join(", ")}]`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * Chạy EXPLAIN (ANALYZE, BUFFERS) của một câu với search_path trỏ vào schema giả.
 * "known": tham số đã gắn — bộ lập kế hoạch biết giá trị. "generic": kế hoạch chung, không biết giá trị.
 */
async function measure(sql: Prisma.Sql, mode: Mode): Promise<Measured> {
  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${SCHEMA}, public`);
      if (mode === "known") {
        return tx.$queryRaw<ExplainRows>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
      }
      await tx.$executeRawUnsafe(`SET LOCAL plan_cache_mode = force_generic_plan`);
      await tx.$executeRawUnsafe(`PREPARE pf_stmt AS ${sql.text}`);
      try {
        const args = sql.values.length > 0 ? `(${sql.values.map(lit).join(", ")})` : "";
        return await tx.$queryRawUnsafe<ExplainRows>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE pf_stmt${args}`);
      } finally {
        await tx.$executeRawUnsafe(`DEALLOCATE pf_stmt`).catch(() => undefined);
      }
    },
    { timeout: 120_000 }
  );
  const top = rows[0]["QUERY PLAN"][0];
  const touched = new Set<string>();
  const seq = new Set<string>();
  const walk = (n: PlanNode) => {
    if (n["Relation Name"] && (n["Actual Loops"] ?? 0) > 0) {
      touched.add(n["Relation Name"]);
      if (n["Node Type"] === "Seq Scan") seq.add(n["Relation Name"]);
    }
    for (const c of n.Plans ?? []) walk(c);
  };
  walk(top.Plan);
  return {
    pages: (top.Plan["Shared Hit Blocks"] ?? 0) + (top.Plan["Shared Read Blocks"] ?? 0),
    ms: top["Execution Time"],
    touched: [...touched].sort(),
    seqScans: [...seq].sort(),
  };
}

async function value<T>(sql: Prisma.Sql): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${SCHEMA}, public`);
    return tx.$queryRaw<T>(sql);
  });
}

/**
 * Bản ĐÃ RÚT của câu "sổ sạch chưa" (commit dfd83e1f, production 00:53 → 01:02 12/12/2026), chép nguyên văn —
 * chỉ để hàng rào tự kiểm: nó PHẢI bị bắt ở kế hoạch chung.
 */
function withdrawnFreshnessSql(ownerId: string): Prisma.Sql {
  const where = ledgerScopeSql({ userId: ownerId }, undefined, { axis: "created" });
  const v = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  return Prisma.sql`
    SELECT
      (SELECT count(*) FROM "order_ledger" WHERE ${where} AND "dirtyAt" IS NOT NULL) AS dirty,
      CASE
        WHEN EXISTS (SELECT 1 FROM "order_ledger" WHERE "dirtyAt" IS NULL AND "formulaVersion" < ${v})
          OR EXISTS (SELECT 1 FROM "order_ledger" WHERE "dirtyAt" IS NULL AND "formulaVersion" > ${v})
        THEN (SELECT count(*) FROM "order_ledger"
               WHERE ${where} AND "dirtyAt" IS NULL AND ("formulaVersion" < ${v} OR "formulaVersion" > ${v}))
        ELSE 0
      END AS stale`;
}

interface Check {
  name: string;
  sql: () => Prisma.Sql;
  /** Trần số trang được chạm, áp cho số XẤU hơn trong hai kế hoạch. Bỏ trống = chỉ in số để so. */
  maxPages?: number;
  /** Bảng KHÔNG được đọc (ở cả hai kế hoạch). */
  mustNotTouch?: string[];
  /** Bảng được đọc nhưng KHÔNG được quét tuần tự (ở cả hai kế hoạch). */
  noSeqScan?: string[];
  /** Chạy câu này một lượt trước khi đo (câu tự dọn mục chỉ mục chết ở lượt đầu). */
  warmOnce?: boolean;
  /** Ca TỰ KIỂM: câu đã biết là hỏng — kế hoạch chung phải chạm NHIỀU hơn số này, không thì hàng rào hỏng. */
  genericMustExceed?: number;
}

const since = new Date(Date.now() - 30 * 86_400_000);
const ORDER_TABLES = ["Order", "OrderItem"];

// ── Ô tìm bằng mã yêu cầu hoàn (16/12/2026) ──
const RC_SCOPE = { userId: BIG_NO_WH };
const RC_HIT = "RC0000000001234";
const rcList = (query: Record<string, unknown>) =>
  restOrderNewestSql(RC_SCOPE, { ...parseOrderListFilters(query), searchOrderIds: ["pf-o-big-1234"] }, 0, 300, Boolean(query.shippingStatus));

// ── Biên bản bàn giao: một tờ đầy = 500 đơn của shop 40.000 đơn ──
const HS_SHEET = "pf-hs-khong-co";
const HS_ORDER_IDS = Array.from({ length: 500 }, (_, i) => `pf-o-big-${i * 80 + 1}`);

// ── Vá giá vốn đơn cũ khi khách lưu giá / nối kho (lib/cost-price.ts, 25/12/2026). Đo câu TÍNH THỬ (write = false):
//    cùng `lines` + `hit` với câu ghi, nhưng không sửa dữ liệu của hàng rào. Khóa lấy bằng đúng câu của mã thật
//    (main() điền trước khi đo). ──
const COST_CH = ["pf-ch-cost"];
const costLeaves = (n: number) => Array.from({ length: n }, (_, i) => `pf-cp-cost-${601 + i}`);
const COST_PRODUCT = ["pf-p-cost-7"];
const costKeys: Record<"one" | "many" | "product", LeafKeys> = {
  one: { ids: [], codes: [] },
  many: { ids: [], codes: [] },
  product: { ids: [], codes: [] },
};

// ── Màn Đơn hàng trên shop NẰM XEN (lát L0 + L1, 28/12/2026) ──
const MIX = { userId: MIX_SHOP };
/** Câu đếm nhóm ghim kiểu cũ (dạng Prisma gửi tới 28/12/2026: một chữ OR, trạng thái qua tham số) — chỉ để TỰ KIỂM. */
function legacyPinnedCountSql(owner: string): Prisma.Sql {
  const express = Prisma.join(EXPRESS_KEYWORDS.map((k) => Prisma.sql`o."shippingCarrierName" ILIKE ${`%${k}%`}`), " OR ");
  return Prisma.sql`
    SELECT COUNT(*) FROM (SELECT o."id" FROM "Order" o LEFT JOIN "Channel" j0 ON (j0."id") = (o."channelId")
    WHERE ((j0."userId" = ${owner} AND (j0."id" IS NOT NULL)) AND (o."cancelRequestedAt" IS NOT NULL
      OR (o."shippingStatus" IN (CAST(${"PENDING"}::text AS "ShippingStatus"), CAST(${"PROCESSED"}::text AS "ShippingStatus")) AND (${express})))) OFFSET ${0}) sub`;
}

/**
 * Câu đếm thông báo chưa đọc của chuông, đúng dạng Prisma gửi (chép từ db_statement_samples production 28/12/2026) — mã
 * thật là `prisma.notification.count({ where: { ownerId, readAt: null } })` ở services/notifications.ts.
 */
function unreadCountSql(owner: string, categories?: string[]): Prisma.Sql {
  const byCategory = categories ? Prisma.sql` AND n."category" IN (${Prisma.join(categories)})` : Prisma.empty;
  return Prisma.sql`
    SELECT COUNT(*) AS "_count$_all" FROM (SELECT n."id" FROM "notifications" n
    WHERE (n."ownerId" = ${owner}${byCategory} AND n."readAt" IS NULL) OFFSET ${0}) AS "sub"`;
}

// ── Chuông cảnh báo trên bảng đơn (services/ops-alert-order-queries.ts, lát L2) ──
const d30 = new Date(Date.now() - 30 * 86_400_000);
const PENDING_WINDOW = { since: new Date(Date.now() - 90 * 86_400_000), deliveredBefore: new Date(Date.now() - 7 * 86_400_000), createdBefore: new Date(Date.now() - 21 * 86_400_000) };
/** Câu "chênh phí ship" kiểu cũ, đúng dạng Prisma gửi (chép từ db_statement_samples production 28/12/2026) — chỉ để TỰ KIỂM. */
const legacyShipDiffSql = (owner: string) => Prisma.sql`
  SELECT COUNT(*) AS "_count$_all", SUM("shippingFeeDiff") AS "_sum$shippingFeeDiff" FROM (SELECT o."id", o."shippingFeeDiff" FROM "Order" o
  LEFT JOIN "Channel" j0 ON (j0."id") = (o."channelId") WHERE ((j0."userId" = ${owner} AND (j0."id" IS NOT NULL)) AND o."shippingFeeDiff" > ${0}
  AND o."shippingDisputeStatus" = CAST(${"CHO_KHIEU_NAI"}::text AS "ShippingDisputeStatus") AND o."createdAt" >= ${d30}) OFFSET ${0}) AS "sub"`;

// Số đo lúc viết (12/12/2026, Postgres 17.10 ở máy) ghi cạnh từng trần: biết giá trị / kế hoạch chung.
const CHECKS: Check[] = [
  // ── Cảnh báo cháy hàng (services/ops-alerts.ts, lát 4.2) ──
  { name: "cháy hàng — CỔNG, shop 40.000 đơn không dùng kho", sql: () => stockoutGateSql(BIG_NO_WH), maxPages: 30, mustNotTouch: ORDER_TABLES },
  { name: "cháy hàng — CỔNG, shop nền không dùng kho", sql: () => stockoutGateSql(BACKGROUND), maxPages: 30, mustNotTouch: ORDER_TABLES },
  { name: "cháy hàng — CỔNG, shop nền có kho, không hàng hết", sql: () => stockoutGateSql(BACKGROUND_WH), maxPages: 400, mustNotTouch: ORDER_TABLES },
  { name: "cháy hàng — CỔNG, shop 44.000 sản phẩm kho", sql: () => stockoutGateSql(BIG_CATALOG), maxPages: 400, mustNotTouch: ORDER_TABLES },
  { name: "cháy hàng — CỔNG, shop có hàng hết đang bán", sql: () => stockoutGateSql(OOS_SELLING), maxPages: 400, mustNotTouch: ORDER_TABLES },
  { name: "cháy hàng — câu chính, shop 40.000 đơn (cổng đã chặn; chỉ in)", sql: () => stockoutSql(BIG_NO_WH, since) },
  { name: "cháy hàng — câu chính, shop có hàng hết đang bán (được phép nặng; chỉ in)", sql: () => stockoutSql(OOS_SELLING, since) },
  // ── Ô tìm đơn bằng mã yêu cầu hoàn (services/order-return-codes.ts + order-list.ts), shop 40.000 đơn, 1 triệu mã ──
  { name: "mã yêu cầu hoàn — tra trúng", sql: () => returnCodeOrdersSql(scopeChannelsSql(RC_SCOPE), RC_HIT), maxPages: 100 },
  { name: "mã yêu cầu hoàn — tra trượt", sql: () => returnCodeOrdersSql(scopeChannelsSql(RC_SCOPE), "KHONGCOMANAY"), maxPages: 100, mustNotTouch: ORDER_TABLES },
  { name: "mã yêu cầu hoàn — tra từ màn quét (danh sách gian)", sql: () => returnCodeOrdersSql(Prisma.sql`SELECT unnest(${["pf-ch-big"]}::text[]) AS "id"`, RC_HIT), maxPages: 100 },
  { name: "mã yêu cầu hoàn — lấy trang theo id, tab Tất cả", sql: () => rcList({}), maxPages: 100 },
  { name: "mã yêu cầu hoàn — lấy trang theo id, tab Chờ xử lý", sql: () => rcList({ shippingStatus: "PENDING" }), maxPages: 100 },
  { name: "mã yêu cầu hoàn — lấy trang theo id, tab Đã giao", sql: () => rcList({ shippingStatus: "DELIVERED" }), maxPages: 100 },
  // ── Số đếm của màn Đơn hàng (services/order-list-counts.ts, 19/12/2026) — đọc hết đơn CỦA SHOP theo thiết kế,
  //    trần ở shop nền để bắt ca "tốn theo cỡ bảng" (đọc sang đơn của shop khác). Đo lúc viết: 41 / 41 trang ──
  { name: "số đếm màn Đơn hàng — shop nền 1.200 đơn, tab Chờ xử lý", sql: () => orderCountCellsSql({ userId: BACKGROUND }, parseOrderListFilters({ shippingStatus: "PENDING" })), maxPages: 400 },
  { name: "số đếm màn Đơn hàng — shop nền, lọc Hỏa tốc + ô tìm", sql: () => orderCountCellsSql({ userId: BACKGROUND }, parseOrderListFilters({ carrier: "EXPRESS", search: "x" })), maxPages: 400 },
  { name: "số đếm màn Đơn hàng — shop 40.000 đơn (đọc hết đơn của shop; chỉ in)", sql: () => orderCountCellsSql({ userId: BIG_NO_WH }, parseOrderListFilters({})) },
  // ── Biên bản bàn giao (services/fulfillment/handover-sheet-claim.ts, 19/12/2026): câu đọc lại "đơn vừa giành"
  //    chạy TRONG giao dịch lập biên bản, tờ đầy 500 đơn. Đo lúc viết: 1.273 / 1.273 trang (≈ 2,5 trang mỗi đơn,
  //    không theo cỡ bảng). Trần 4.000 = khoảng 3 lần số đo, và phải nằm DƯỚI cỡ cả bảng đơn giả (9.440 trang) ──
  { name: "biên bản bàn giao — đọc lại 500 đơn vừa giành (theo khóa chính)", sql: () => claimedOrderIdsSql(HS_SHEET, HS_ORDER_IDS), maxPages: 4000 },
  // TỰ KIỂM: bản 01/11 lọc trần theo "handoverSheetId" (cột không có chỉ mục) quét tuần tự cả bảng đơn — khách
  // nhận "Lỗi máy chủ nội bộ" khi bấm Tạo biên bản bàn giao (19/12/2026). Hàng rào phải bắt được. Đo: 9.440 trang
  // = cả bảng đơn giả 352.750 dòng (dòng giả rất hẹp; bảng thật rộng hơn nhiều lần).
  { name: "TỰ KIỂM: bản cũ lọc trần theo handoverSheetId phải bị bắt", sql: () => Prisma.sql`SELECT o."id" FROM "Order" o WHERE o."handoverSheetId" = ${HS_SHEET}`, genericMustExceed: 8000 },
  // ── Vá giá vốn đơn cũ (lib/cost-price.ts, 25/12/2026), shop 60.000 đơn / 90.000 dòng còn 0. Cách theo khóa phải tốn
  //    theo số dòng của các mã vừa lưu và KHÔNG BAO GIỜ quét tuần tự bảng đơn. Đo lúc viết (biết giá trị = kế hoạch
  //    chung): 1 mã (45 dòng) 556 trang · nối kho 1 sản phẩm (30 dòng) 243 · 200 mã (9.000 dòng) 36.485, tức ~4 lượt
  //    chạm mỗi dòng (tra đơn theo khóa chính). Dòng giả ở đây rất hẹp nên cách quét trông rẻ (8.640); bảng thật rộng
  //    gấp nhiều lần — production đo 31.821 trang mỗi lượt lưu. Trần = khoảng 5 lần số đo (200 mã: 2 lần). ──
  { name: "vá giá vốn — theo khóa, lưu 1 mã sàn", sql: () => backfillSql(zeroLinesByKeys(COST_CH, costKeys.one), channelCostParts(costLeaves(1)), false), maxPages: 3000, noSeqScan: ORDER_TABLES },
  { name: "vá giá vốn — theo khóa, lưu 200 mã sàn", sql: () => backfillSql(zeroLinesByKeys(COST_CH, costKeys.many), channelCostParts(costLeaves(200)), false), maxPages: 75000, noSeqScan: ORDER_TABLES },
  { name: "vá giá vốn — theo khóa, nối kho 1 sản phẩm", sql: () => backfillSql(zeroLinesByKeys(COST_CH, costKeys.product, COST_PRODUCT), warehouseCostParts(COST_PRODUCT, COST_SHOP, COST_CH), false), maxPages: 1500, noSeqScan: ORDER_TABLES },
  { name: "vá giá vốn — cách QUÉT, lưu 1 mã sàn (đọc hết đơn của shop; chỉ in)", sql: () => backfillSql(zeroLinesByScan(COST_CH), channelCostParts(costLeaves(1)), false) },
  { name: "vá giá vốn — cách QUÉT, nối kho 1 sản phẩm (chỉ in)", sql: () => backfillSql(zeroLinesByScan(COST_CH), warehouseCostParts(COST_PRODUCT, COST_SHOP, COST_CH), false) },
  // ── NGÂN SÁCH ĐỌC của màn Đơn hàng trên shop NẰM XEN (lát L0 + L1, 28/12/2026): 30.000 đơn chiếm 6,7 % khối 450.000
  //    đơn. Trước lát L1 các câu số đếm / nhóm ghim chạm gần hết số trang của khối dù shop chỉ có 6,7 % số đơn (đo ở máy
  //    28/12 trên khối 900.000 đơn, shop 60.000: 63.632 trang mỗi câu, tức 81 % bảng).
  //    Sau L1 câu số đếm trả lời từ chỉ mục "Order_list_cells_idx"; nhóm ghim chỉ đọc đơn xin hủy + đơn còn trong tay
  //    shop. Thiếu chỉ mục đó ở database dev (chưa chạy `npx tsx scripts/online-index.ts --now`) thì các mục này ĐỎ.
  //    Số đo lúc viết (biết giá trị / kế hoạch chung): số đếm tab Tất cả 6.760 / 6.382 · lọc 1 món 3.941 · đặt trước 469 ·
  //    đơn hoàn 497 / 316 · một gian 2.137 · đếm ghim 728 / 683 (tab Đã giao 46) · trang ghim 798 / 686 (Đã xử lý 335,
  //    Đã giao 46) · trang đơn thường 139 / 76. Phần lớn số trang của câu số đếm là kiểm lại các trang đơn MỚI chưa có
  //    dấu "all-visible" (6 % khối). Trần đặt quanh 2–3 lần số đo — cố ý chặt hơn luật 5–10 lần ở đầu tệp, vì mức phải
  //    bắt ("đi hết đơn của shop trong bảng", ~33.000 trang) chỉ gấp 5 lần số đo. ──
  { name: "nằm xen — số đếm màn Đơn hàng, tab Tất cả", sql: () => orderCountCellsSql(MIX, parseOrderListFilters({})), maxPages: 12000, noSeqScan: ["Order"] },
  { name: "nằm xen — số đếm màn Đơn hàng, tab Chờ xử lý", sql: () => orderCountCellsSql(MIX, parseOrderListFilters({ shippingStatus: "PENDING" })), maxPages: 12000, noSeqScan: ["Order"] },
  { name: "nằm xen — số đếm màn Đơn hàng, lọc đơn 1 món", sql: () => orderCountCellsSql(MIX, parseOrderListFilters({ orderType: "single" })), maxPages: 8000, noSeqScan: ["Order"] },
  { name: "nằm xen — số đếm màn Đơn hàng, lọc đặt trước", sql: () => orderCountCellsSql(MIX, parseOrderListFilters({ preOrder: "yes" })), maxPages: 1500, noSeqScan: ["Order"] },
  { name: "nằm xen — số đếm màn Đơn hàng, lọc đơn hoàn", sql: () => orderCountCellsSql(MIX, parseOrderListFilters({ returnStatus: "AWAITING" })), maxPages: 1500, noSeqScan: ["Order"] },
  { name: "nằm xen — số đếm màn Đơn hàng, nhân viên một gian", sql: () => orderCountCellsSql({ userId: MIX_SHOP, id: "pf-ch-mix2" }, parseOrderListFilters({})), maxPages: 5000, noSeqScan: ["Order"] },
  { name: "nằm xen — đếm nhóm ghim, tab Tất cả", sql: () => pinnedOrderCountSql(MIX, parseOrderListFilters({})), maxPages: 2500, noSeqScan: ["Order"] },
  { name: "nằm xen — đếm nhóm ghim, tab Đã giao", sql: () => pinnedOrderCountSql(MIX, parseOrderListFilters({ shippingStatus: "DELIVERED" })), maxPages: 300, noSeqScan: ["Order"] },
  { name: "nằm xen — đếm nhóm ghim, lọc đơn 1 món", sql: () => pinnedOrderCountSql(MIX, parseOrderListFilters({ orderType: "single" })), maxPages: 2500, noSeqScan: ["Order"] },
  { name: "nằm xen — trang nhóm ghim, tab Tất cả", sql: () => pinnedOrderIdsSql(MIX, parseOrderListFilters({}), 0, 20, false), maxPages: 2500, noSeqScan: ["Order"] },
  { name: "nằm xen — trang nhóm ghim, tab Đã xử lý, cũ nhất trước", sql: () => pinnedOrderIdsSql(MIX, parseOrderListFilters({ shippingStatus: "PROCESSED" }), 0, 20, true), maxPages: 1200, noSeqScan: ["Order"] },
  { name: "nằm xen — trang nhóm ghim, tab Đã giao", sql: () => pinnedOrderIdsSql(MIX, parseOrderListFilters({ shippingStatus: "DELIVERED" }), 0, 20, false), maxPages: 300, noSeqScan: ["Order"] },
  { name: "nằm xen — trang đơn thường, tab Tất cả", sql: () => restOrderNewestSql(MIX, parseOrderListFilters({}), 0, 20, false), maxPages: 600, noSeqScan: ["Order"] },
  { name: "nằm xen — trang đơn thường, tab Đã xử lý", sql: () => restOrderNewestSql(MIX, parseOrderListFilters({ shippingStatus: "PROCESSED" }), 0, 20, true), maxPages: 600, noSeqScan: ["Order"] },
  // TỰ KIỂM: câu đếm ghim kiểu cũ đi HẾT đơn của shop (một chữ OR không dùng được chỉ mục cho từng vế). Có chỉ mục ô đếm
  // thì nó còn 6.382 trang; đường mới 728. Hàng rào phải thấy được chênh lệch đó, không thì khối nằm xen đã hỏng.
  { name: "TỰ KIỂM: câu đếm nhóm ghim kiểu cũ (một chữ OR) phải tốn hơn hẳn đường mới", sql: () => legacyPinnedCountSql(MIX_SHOP), genericMustExceed: 3000 },
  // ── Chuông cảnh báo trên bảng đơn, shop nằm xen (lát L2, 28/12/2026). Cần ba chỉ mục một phần "Order_ship_diff_pending_idx",
  //    "Order_payout_short_pending_idx", "Order_unsettled_delivered_idx" (thiếu ở database dev → scripts/online-index.ts --now).
  //    Đo lúc viết (biết giá trị / kế hoạch chung): chênh ship 25 / 25 · trả thiếu 15 / 15 · quá hạn chưa trả 866 / 1.097 ·
  //    shop nền 6. Gỡ ba chỉ mục khỏi dữ liệu giả: 7.224 · 7.224 · 23.930 · 387 (bằng đúng mức của câu Prisma cũ). ──
  { name: "chuông — chênh phí ship chờ khiếu nại, số đơn + tổng", sql: () => shipDiffSummarySql(MIX_SHOP, d30), maxPages: 150, noSeqScan: ["Order"] },
  { name: "chuông — chênh phí ship, top đơn", sql: () => shipDiffRefsSql(MIX_SHOP, d30, 3), maxPages: 150, noSeqScan: ["Order"] },
  { name: "chuông — sàn trả thiếu chờ xử lý, số đơn + tổng", sql: () => payoutShortSummarySql(MIX_SHOP, 1000, d30), maxPages: 100, noSeqScan: ["Order"] },
  { name: "chuông — sàn trả thiếu, top đơn", sql: () => payoutShortRefsSql(MIX_SHOP, 1000, d30, 3), maxPages: 100, noSeqScan: ["Order"] },
  { name: "chuông — giao xong quá hạn chưa trả, số đơn + tổng", sql: () => pendingPayoutSummarySql(MIX_SHOP, PENDING_WINDOW), maxPages: 4000, noSeqScan: ["Order"] },
  { name: "chuông — giao xong quá hạn chưa trả, top đơn", sql: () => pendingPayoutRefsSql(MIX_SHOP, PENDING_WINDOW, 3), maxPages: 4000, noSeqScan: ["Order"] },
  { name: "chuông — chênh phí ship, shop nền không có đơn nào thỏa", sql: () => shipDiffSummarySql("pf-own-mixbg-9", d30), maxPages: 40, noSeqScan: ["Order"] },
  // TỰ KIỂM: câu Prisma cũ gửi enum dạng CAST($n::text AS "Enum") nên KHÔNG dùng được chỉ mục một phần dù chỉ mục có đó —
  // nó vẫn đi mọi đơn 30 ngày của shop. Hàng rào phải thấy được điều đó.
  { name: "TỰ KIỂM: câu chênh phí ship kiểu cũ (enum qua tham số) không dùng được chỉ mục một phần", sql: () => legacyShipDiffSql(MIX_SHOP), genericMustExceed: 3000 },
  // ── Đếm thông báo chưa đọc (lát L3, 28/12/2026): shop có 16.000 thông báo, 8.000 chưa đọc, nằm xen với 400 shop khác.
  //    Cần chỉ mục một phần "notifications_unread_idx" (thiếu ở database dev thì chạy scripts/online-index.ts --now).
  //    Đo lúc viết: 726 / 726 / 27 trang. Gỡ chỉ mục khỏi dữ liệu giả: 14.122 / 14.122 / 638 (đi mọi thông báo của chủ
  //    shop, đã đọc lẫn chưa đọc, mở từng dòng). Trần quanh 3 lần số đo, thấp hơn hẳn mức không có chỉ mục. ──
  { name: "thông báo chưa đọc — chủ shop 8.000 dòng chưa đọc", sql: () => unreadCountSql(MIX_SHOP), maxPages: 2500, noSeqScan: ["notifications"] },
  { name: "thông báo chưa đọc — nhân viên, lọc hai mục", sql: () => unreadCountSql(MIX_SHOP, ["orders", "inventory"]), maxPages: 2500, noSeqScan: ["notifications"] },
  { name: "thông báo chưa đọc — chủ shop nền ~280 dòng chưa đọc", sql: () => unreadCountSql("pf-own-mixbg-7"), maxPages: 150, noSeqScan: ["notifications"] },
  // ── Sổ cái đơn (services/order-ledger.ts) ──
  // Câu đang chạy chưa có trần: nó lội qua mục chỉ mục chết (ca thật 12/12/2026), chưa có cách sửa an toàn.
  { name: "sổ sạch chưa — câu đang chạy, 300.000 mục chỉ mục chết (chỉ in)", sql: () => ledgerFreshnessSql({ userId: BACKGROUND }) },
  // TỰ KIỂM — phải đứng CUỐI (lượt "biết giá trị" của nó dọn mục chỉ mục chết của sổ giả).
  { name: "TỰ KIỂM: bản đã rút 12/12 (rào EXISTS cả sổ) phải bị bắt ở kế hoạch chung", sql: () => withdrawnFreshnessSql(BACKGROUND), warmOnce: true, genericMustExceed: 1500 },
];

async function main(): Promise<void> {
  if (!REUSE) await build();

  // Kết quả phải đúng trước đã: cổng đóng / mở đúng shop.
  const gate = async (owner: string) => (await value<{ has: boolean }[]>(stockoutGateSql(owner)))[0]?.has === true;
  const expectGate: [string, boolean][] = [
    [BIG_NO_WH, false],
    [BACKGROUND, false],
    [BACKGROUND_WH, false],
    [BIG_CATALOG, true],
    [OOS_SELLING, true],
  ];
  let failed = 0;
  for (const [owner, want] of expectGate) {
    const got = await gate(owner);
    if (got !== want) {
      failed++;
      console.error(`✗ cổng cháy hàng của ${owner}: mong ${want}, ra ${got}`);
    }
  }
  const main0 = await value<{ total: number }[]>(stockoutSql(BIG_NO_WH, since));
  const main1 = await value<{ total: number }[]>(stockoutSql(OOS_SELLING, since));
  const main2 = await value<{ total: number }[]>(stockoutSql(BIG_CATALOG, since));
  if (main0.length !== 0 || main2.length !== 0 || main1.length !== 1 || !(main1[0].total > 0)) {
    failed++;
    console.error(`✗ câu chính cháy hàng: mong 0 / 1 gian / 0, ra ${main0.length} / ${main1.length} / ${main2.length}`);
  }

  // Khóa của các mã sàn sắp "lưu", lấy bằng đúng câu của mã thật; kết quả hai cách vá phải bằng nhau trước khi đo.
  const keysOf = async (leaf: Prisma.Sql) => leafKeysFrom(await value(leafKeysSql(leaf)))!;
  costKeys.one = await keysOf(Prisma.sql`c."id" = ANY(${costLeaves(1)}::text[])`);
  costKeys.many = await keysOf(Prisma.sql`c."id" = ANY(${costLeaves(200)}::text[])`);
  costKeys.product = await keysOf(Prisma.sql`c."productId" = ANY(${COST_PRODUCT}::text[])`);
  const costPairs: [string, Prisma.Sql, Prisma.Sql][] = [
    ["lưu 200 mã sàn", backfillSql(zeroLinesByKeys(COST_CH, costKeys.many), channelCostParts(costLeaves(200)), false), backfillSql(zeroLinesByScan(COST_CH), channelCostParts(costLeaves(200)), false)],
    ["nối kho 1 sản phẩm", backfillSql(zeroLinesByKeys(COST_CH, costKeys.product, COST_PRODUCT), warehouseCostParts(COST_PRODUCT, COST_SHOP, COST_CH), false), backfillSql(zeroLinesByScan(COST_CH), warehouseCostParts(COST_PRODUCT, COST_SHOP, COST_CH), false)],
  ];
  for (const [name, keyed, scan] of costPairs) {
    const [k] = await value<{ n: number; digest: string }[]>(keyed);
    const [sc] = await value<{ n: number; digest: string }[]>(scan);
    if (k.n === 0 || k.n !== sc.n || k.digest !== sc.digest) {
      failed++;
      console.error(`✗ vá giá vốn, ${name}: theo khóa ${k.n} dòng (${k.digest}), quét ${sc.n} dòng (${sc.digest})`);
    } else console.log(`✓ vá giá vốn, ${name}: hai cách cùng ra ${k.n} dòng`);
  }

  console.log("\n  biết giá trị | kế hoạch chung |  trần | câu");
  for (const c of CHECKS) {
    if (c.warmOnce) await measure(c.sql(), "known");
    const known = await measure(c.sql(), "known");
    const generic = await measure(c.sql(), "generic");
    const worst = Math.max(known.pages, generic.pages);
    const bad = [
      ...(c.mustNotTouch ?? []).filter((t) => known.touched.includes(t) || generic.touched.includes(t)),
      ...(c.noSeqScan ?? []).filter((t) => known.seqScans.includes(t) || generic.seqScans.includes(t)).map((t) => `${t} (quét tuần tự)`),
    ];
    let ok: boolean | null = null; // null = chỉ in
    if (c.genericMustExceed != null) ok = generic.pages > c.genericMustExceed;
    else if (c.maxPages != null || c.mustNotTouch || c.noSeqScan) ok = (c.maxPages == null || worst <= c.maxPages) && bad.length === 0;
    if (ok === false) failed++;
    const limit = c.genericMustExceed != null ? `>${c.genericMustExceed}` : String(c.maxPages ?? "—");
    console.log(
      `${ok === null ? " " : ok ? "✓" : "✗"} ${String(known.pages).padStart(11)} | ${String(generic.pages).padStart(14)} | ${limit.padStart(5)} | ${c.name}` +
        (bad.length ? `  ← ĐỌC BẢNG CẤM: ${bad.join(", ")}` : "") +
        (generic.seqScans.length ? `  [kế hoạch chung quét tuần tự: ${generic.seqScans.join(", ")}]` : "")
    );
  }

  if (!KEEP) await ddl(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  else console.log(`\n[plan-fence] giữ schema "${SCHEMA}" (xóa: DROP SCHEMA ${SCHEMA} CASCADE; chạy lại không dựng: --reuse)`);
  await prisma.$disconnect();
  if (failed > 0) {
    console.error(`\n[plan-fence] ${failed} mục KHÔNG ĐẠT`);
    process.exit(1);
  }
  console.log("\n[plan-fence] mọi mục có trần đều ĐẠT");
}

main().catch(async (e) => {
  console.error("[plan-fence] lỗi:", e);
  await prisma.$disconnect();
  process.exit(1);
});
