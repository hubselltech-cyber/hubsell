// ============================================================
// GHI GIÁ VỐN — hai đường ghi duy nhất của hệ thống (tách khỏi routes/finance.ts
// 17/09/2026 để tab "Mapping giá vốn" và hook tự điền khi đồng bộ dùng chung).
//
//   - Giá vốn RIÊNG CỦA GIAN → ChannelProduct.costPrice (applyChannelCostPrice)
//   - Giá vốn MẶC ĐỊNH ở kho  → Product.costPrice        (applyCostPrice; mỗi sản phẩm một giá:
//     applyCostPricesIn — hộp "Sửa sản phẩm" ở Tổng kho, 19/11/2026)
//
// ★ 27/11/2026 — GIÁ KHO ĐỔI THÌ SKU SÀN ĐÃ NỐI THEO (anh Trung chốt): đường ghi giá kho bỏ luôn giá riêng
//   của các SKU sàn đã nối đang khớp giá kho, để chúng đọc giá mới; giá riêng lệch thì hỏi khách
//   (followWarehouseCostIn). MỌI cửa sửa giá kho phải đi qua applyCostPricesIn, hoặc tự ghi rồi gọi
//   settleWarehouseCostIn — đừng ghi Product.costPrice rồi thôi.
//
// Cả hai đều VÁ LẠI các dòng hàng đã bán mà lúc bán chưa biết giá vốn.
//
// ★ 11/10/2026 — GIÁ VỐN THEO GIAN (anh Trung chốt, khách cần cùng mã SKU mỗi
//   gian một giá vốn: gian Mall có hóa đơn, mỗi gian một pháp nhân/kho...).
//   Kho chỉ quản SỐ LƯỢNG; giá vốn hiệu lực của một SKU sàn:
//     ChannelProduct.costPrice > 0  → giá riêng của gian
//     không thì Product.costPrice    → giá mặc định ở kho (SKU đã nối kho)
//   Trước đây SKU đã nối kho luôn lấy giá kho, ô của gian bị bỏ qua. Migration
//   20261011120000 xóa giá sót trên dòng gian đã nối (vốn không được dùng) nên
//   giá vốn hiệu lực của mọi khách KHÔNG đổi lúc chuyển. Một nguồn quy tắc:
//   effectiveSkuCost (JS) và OWN_COST_EXISTS / cột COALESCE trong SQL vá đơn.
//
// ★ 28/09/2026 — VÁ THEO CẢ (GIAN, MÃ SKU SÀN), không chỉ theo productId.
//   Khách phản ánh: nhập giá vốn xong mà báo cáo dòng tiền 30 ngày và ROAS hòa
//   vốn của Trợ lý quảng cáo vẫn "chưa có giá vốn". Nguyên nhân: đơn đồng bộ về
//   TRƯỚC khi SKU sàn được nối kho thì OrderItem.productId = NULL (liên kết sau
//   không sửa lại đơn cũ — cố ý, vì đặt productId hồi tố sẽ làm luồng hoàn hàng
//   cộng kho ảo). Vá chỉ theo productId nên các dòng đó mãi mãi = 0. Nay mọi
//   đường vá đều khớp thêm theo (channelId, channelSku) của SKU sàn thuộc sản
//   phẩm — đúng khoá mà đồng bộ đơn dùng để tra giá vốn lúc tạo dòng.
//   Kèm backfillOwnerCostPrices: tính lại MỘT LẦN cho cả shop (nút "Áp giá vốn
//   cho đơn cũ" trên trang Cấu hình Giá vốn) cho các giá vốn đã nhập trước đó.
//
// ★ 28/09 (đợt 2, anh Trung: BLT001 nhập giá mà đơn cũ không đổi):
//   - KHỚP MÃ CÓ DỰ PHÒNG (SKU_MATCH): ngoài mã SKU hiện tại, khớp cả khoá mà
//     đồng bộ đơn dùng KHI SELLER CHƯA ĐẶT MÃ — TikTok/Lazada dùng sku_id
//     (= phần sau dấu "-" của externalId), Shopee dùng "SPE-item-model"
//     (= "SPE-" + externalId). Seller đặt mã SKU sau khi đã có đơn thì đơn cũ
//     mang khoá cũ, không có dự phòng là không bao giờ vá được.
//   - KHÔNG GIỚI HẠN NGÀY: mọi đơn từ trước tới nay.
//   - ★ 18/10/2026 (Lát 1c): dòng đơn có id lá (OrderItem.externalId) khớp CHỈ
//     bằng id; ba nhánh mã trên chỉ còn cho dòng chưa có id.
//   - XÓA BỘ ĐỆM Trợ lý quảng cáo sau khi vá (invalidateOwnerCostCaches) — bộ
//     đệm biên lãi 30 phút làm số đứng im dù đã vá xong.
// ============================================================

import { Prisma } from "@prisma/client";
import { LEDGER_FORMULA_VERSION } from "./order-ledger";
import { prisma } from "./prisma";
import { invalidateCostCaches } from "./cost-cache-invalidation";

type Db = Prisma.TransactionClient;

/**
 * Điều kiện khớp dòng đơn `oi` với SKU sàn `cp` (cùng gian, kiểm ở ngoài) — ID TRƯỚC, MÃ SAU
 * (Lát 1c, 18/10/2026, docs/MO-HINH-CAY-SAN-PHAM-SAN.md B3):
 *   · dòng CÓ id lá (OrderItem.externalId, ghi từ Lát 1a) khớp CHỈ bằng id — mã trùng của lá khác / sản phẩm khác không vá
 *     oan, mã đã đổi đuôi vẫn vá đúng;
 *   · dòng CHƯA có id (đơn trước 18/10, Lazada) khớp theo mã như trước, có dự phòng:
 *       1. mã SKU hiện tại của SKU sàn;
 *       2. TikTok/Lazada: sku_id — khoá đồng bộ đơn dùng khi seller_sku trống;
 *       3. Shopee: "SPE-" + externalId — khoá khi model_sku/item_sku trống.
 * Index: OrderItem(externalId) (migration 18/10) cho nhánh id; OrderItem(channelSku) (28/09) cho ba nhánh mã.
 */
const SKU_MATCH = Prisma.sql`(
  (oi."externalId" IS NOT NULL AND oi."externalId" = cp."externalId")
  OR (
    oi."externalId" IS NULL
    AND (
      oi."channelSku" = cp."channelSku"
      OR (cp."externalId" IS NOT NULL AND oi."channelSku" = split_part(cp."externalId", '-', 2))
      OR (cp."externalId" IS NOT NULL AND oi."channelSku" = 'SPE-' || cp."externalId")
    )
  )
)`;

/**
 * GIÁ VỐN HIỆU LỰC của một SKU sàn (xem đầu tệp): giá riêng của gian nếu > 0,
 * không thì giá mặc định của sản phẩm kho đã nối, không có thì 0. Đồng bộ đơn
 * 3 sàn chụp con số này vào OrderItem.costPriceAtSale.
 */
export function effectiveSkuCost(
  cp:
    | {
        costPrice: Prisma.Decimal | number | string | null;
        product?: { costPrice: Prisma.Decimal | number | string } | null;
      }
    | null
    | undefined
): number {
  if (!cp) return 0;
  const own = Number(cp.costPrice ?? 0);
  if (own > 0) return own;
  return Number(cp.product?.costPrice ?? 0);
}

/**
 * DÒNG QUÀ CÓ CÒN LÀ MÓN HÀNG CỦA LÁ KHÔNG (05/11/2026, ca Hellokityhh; docs/TAI-CHINH-GIA-VON-0-ROI-ROAS-KHAO-SAT-02-11.md mục 12):
 * khách đổi tin quà thành hàng bán, giữ nguyên id lá ("THANK YOU 2" giá 0 đ → "Hộp 32 viên" giá vốn 490.000 đ) thì giá hiện tại
 * của lá không phải giá của dòng quà cũ. Dòng GIÁ BÁN 0 Đ chỉ tự nhận giá khi tên dòng trùng tên lá; lệch thì giữ 0 (đơn vẫn tính
 * như giá vốn 0, cờ thiếu giá vốn không bật vì giá bán 0). Dòng có giá bán KHÔNG áp luật này: đổi tên hàng bán là chuyện thường,
 * id mới là danh tính (docs/MO-HINH-CAY-SAN-PHAM-SAN.md).
 *
 * Khớp theo PHÂN LOẠI, không theo cả chuỗi: đo prod 05/11 cho thấy so cả chuỗi chặn nhầm (khách đổi tên sản phẩm giữ phân loại; TikTok
 * ghi "… - Mặc định" cho lá không tên phân loại; "Xanh Than , 40" so với "Xanh Than, 40"). Lá có tên phân loại: dòng phải kết thúc bằng
 * đúng phân loại đó; lá không có: dòng phải bắt đầu bằng tên sản phẩm. So sau khi bỏ mọi khoảng trắng. Kết quả 60 ngày: chặn đúng 4 lá
 * Hellokityhh 1.118 tr; ngoài ca đó chặn 78 lá / 12,7 tr, giữ 683 lá / 1.192 tr. Đánh đổi: quà thật đổi phân loại rồi mới nhập giá thì
 * dòng quà cũ giữ 0, lãi đơn cũ cao hơn thật một chút.
 */
export function giftLineMatchesLeaf(
  lineName: string,
  leaf: { productName?: string | null; variantName?: string | null }
): boolean {
  // Bỏ khoảng trắng + không phân biệt hoa thường (khách hay đổi cách viết hoa khi sửa tên) — cùng luật với SQL bên dưới.
  const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toLowerCase();
  const line = squeeze(lineName);
  const product = squeeze(leaf.productName);
  const variant = squeeze(leaf.variantName);
  if (line === product) return true;
  return variant !== "" ? line.endsWith(`-${variant}`) : line.startsWith(`${product}-`);
}

/** Giá vốn chụp vào dòng lúc tạo đơn: giá hiệu lực của lá, trừ dòng giá bán 0 đ đã khác món với lá. Thuần. */
export function costAtSaleForLine(
  line: { price: number; productName: string },
  cp: (NonNullable<Parameters<typeof effectiveSkuCost>[0]> & { productName?: string | null; variantName?: string | null }) | null | undefined
): number {
  if (!cp) return 0;
  if (!(line.price > 0) && !giftLineMatchesLeaf(line.productName, cp)) return 0;
  return effectiveSkuCost(cp);
}

/**
 * Bản SQL của luật trên cho các câu vá đơn cũ (bí danh `oi`, `o`). Tách hai nhánh bằng phép bằng thuần: đi chỉ mục
 * ChannelProduct(channelId, externalId) / (channelId, channelSku), không dùng OR của SKU_MATCH (mục 03/11 ở dưới). Chỉ chạy với dòng 0 đ.
 */
const squeezedSql = (col: Prisma.Sql) => Prisma.sql`lower(regexp_replace(COALESCE(${col}, ''), '[[:space:]]+', '', 'g'))`;
const lineNameSql = squeezedSql(Prisma.sql`oi."productName"`);
const leafProductSql = squeezedSql(Prisma.sql`n."productName"`);
const leafVariantSql = squeezedSql(Prisma.sql`n."variantName"`);
const leafNameEqual = Prisma.sql`(
  ${lineNameSql} = ${leafProductSql}
  OR CASE WHEN ${leafVariantSql} <> ''
       THEN right(${lineNameSql}, length(${leafVariantSql}) + 1) = '-' || ${leafVariantSql}
       ELSE left(${lineNameSql}, length(${leafProductSql}) + 1) = ${leafProductSql} || '-'
     END
)`;
const LINE_MAY_TAKE_LEAF_COST = Prisma.sql`(
  oi."price" > 0
  OR (oi."externalId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "ChannelProduct" AS n
    WHERE n."channelId" = o."channelId" AND n."externalId" = oi."externalId" AND ${leafNameEqual}
  ))
  OR (oi."externalId" IS NULL AND EXISTS (
    SELECT 1 FROM "ChannelProduct" AS n
    WHERE n."channelId" = o."channelId" AND n."channelSku" = oi."channelSku" AND ${leafNameEqual}
  ))
)`;

/**
 * Dòng đơn `oi` của đơn `o` khớp một SKU sàn CÓ GIÁ RIÊNG của gian → giá mặc
 * định ở kho không được đè lên dòng đó (giá gian thắng).
 */
const OWN_COST_EXISTS = Prisma.sql`EXISTS (
  SELECT 1 FROM "ChannelProduct" AS cp
  WHERE cp."channelId" = o."channelId"
    AND cp."costPrice" > 0
    AND ${SKU_MATCH}
)`;

/**
 * SKU_MATCH viết thành 4 nhánh bằng nhau, nối UNION ALL, cho câu vá nhiều mã (03/11/2026). Luật khớp giữ nguyên
 * từng nhánh, thứ tự ưu tiên id trước. SKU_MATCH gói 4 điều kiện trong OR nên Postgres chỉ chạy được kiểu dò:
 * mỗi dòng đơn đi qua hết các dòng sàn của gian. Gian 38.889 dòng đo trên prod trung bình 4,3 giây một lần gọi,
 * file nhiều mức giá vượt trần giao dịch 120 giây và khách nhận "Lỗi máy chủ nội bộ". Bằng nhau thì Postgres băm được.
 *
 * `lines`: CTE dòng đơn đang 0 (id, productId, externalId, channelSku, channelId).
 * `leaves`: TÊN một CTE các lá sàn cấp giá (channelId, channelSku, externalId, cost). Phải là CTE đã dựng sẵn, không
 * phải câu con chép vào từng nhánh: khi `lines` ít dòng, Postgres ghép vòng lặp và chạy lại câu con cho TỪNG dòng
 * đơn (đo hàng rào 25/12/2026: 13.200 / 17.758 trang của một lượt lưu 200 mã nằm ở hai nhánh mã dự phòng).
 */
const linesMatchingSku = (leaves: "priced" | "owned") => {
  const cp = Prisma.raw(`${leaves} AS cp`);
  return Prisma.sql`
  SELECT l."id", cp."cost", 1 AS pri
    FROM lines AS l JOIN ${cp} ON cp."channelId" = l."channelId" AND l."externalId" = cp."externalId"
  UNION ALL
  SELECT l."id", cp."cost", 2
    FROM lines AS l JOIN ${cp} ON cp."channelId" = l."channelId" AND l."channelSku" = cp."channelSku"
    WHERE l."externalId" IS NULL
  UNION ALL
  SELECT l."id", cp."cost", 3
    FROM lines AS l JOIN ${cp} ON cp."channelId" = l."channelId" AND l."channelSku" = split_part(cp."externalId", '-', 2)
    WHERE l."externalId" IS NULL
  UNION ALL
  SELECT l."id", cp."cost", 4
    FROM lines AS l JOIN ${cp} ON cp."channelId" = l."channelId" AND l."channelSku" = 'SPE-' || cp."externalId"
    WHERE l."externalId" IS NULL`;
};

// ============================================================
// VÁ ĐƠN CŨ KHI KHÁCH LƯU GIÁ / NỐI KHO — hai cách tìm dòng đơn còn 0 (25/12/2026,
// docs/GIA-VON-VA-DON-CU-THEO-MA-THIET-KE.md).
//
// Câu vá có một khuôn (backfillSql): `lines` (dòng đơn còn 0 có thể nhận giá) + `priced` (các lá cấp giá) → `hit`
// (dòng, giá) → ghi. Luật khớp nằm hết ở `hit` (linesMatchingSku) và không đổi; hai cách chỉ khác ở chỗ `lines`
// lấy từ đâu:
//   · QUÉT THEO GIAN (zeroLinesByScan): mọi dòng còn 0 của các gian. Tốn theo cỡ shop — production đo 250–650 MB
//     đọc cho MỖI lượt lưu để sửa trung bình 15–20 dòng. Hợp cho lượt lưu rất nhiều mã (nhập tệp, nối kho cả lô).
//   · THEO KHÓA (zeroLinesByKeys): chỉ dòng mang khóa của các mã vừa sửa, đi chỉ mục OrderItem(externalId) /
//     (channelSku) / (productId). Tốn theo số dòng của chính các mã đó. `lines` chỉ cần là TẬP BAO của các dòng
//     `hit` sẽ nhận (dòng thừa bị chính `hit` loại), nên hai cách cho cùng kết quả — test cost-backfill-keyed-db.
//
// Chọn cách bằng biến COST_BACKFILL_MODE, đọc lúc gọi (đường lui = xóa biến, không cần deploy mã):
//   (trống)   quét theo gian, như trước 25/12/2026;
//   "shadow"  vẫn GHI bằng cách quét, kèm tính thử theo khóa (chỉ đọc) rồi ghi log khớp / lệch;
//   "keyed"   ghi theo khóa.
// Lượt lưu quá KEYED_MAX_LEAVES mã sàn thì luôn quét theo gian.
// ============================================================

type BackfillMode = "scan" | "shadow" | "keyed";

function backfillMode(): BackfillMode {
  const v = process.env.COST_BACKFILL_MODE;
  return v === "shadow" || v === "keyed" ? v : "scan";
}

/**
 * Trần số mã sàn của một lượt lưu còn được vá theo khóa. Căn cứ (production 25/12/2026, OrderItem 2,74 triệu dòng,
 * EXPLAIN với 200 / 600 / 1.500 / 4.000 khóa id): Postgres còn đi chỉ mục tới khoảng 4.000 khóa (chi phí ước 35 /
 * 93 / 175 / 212 nghìn, quét cả bảng ~206 nghìn). 200 cách điểm đó 20 lần và phủ mọi lượt lưu tay: một mã, một nhóm
 * phân loại, một ngăn nối kho.
 */
export const KEYED_MAX_LEAVES = 200;

/** Khóa khớp của các lá sàn: `ids` cho dòng đơn có id lá, `codes` cho dòng chưa có id (ba vế phải của linesMatchingSku). */
export interface LeafKeys {
  ids: string[];
  codes: string[];
}

type LeafKeyRow = { id: string | null; sku: string | null; skuId: string | null; spe: string | null };

/**
 * Khóa của các lá thỏa `leaf` (điều kiện trên "ChannelProduct" AS c). Ba khóa mã tính ngay trong SQL bằng đúng
 * biểu thức của linesMatchingSku, để hai nơi không bao giờ lệch nhau. Lấy dư một dòng để biết lượt lưu quá trần.
 */
export const leafKeysSql = (leaf: Prisma.Sql) => Prisma.sql`
  SELECT c."externalId" AS "id", c."channelSku" AS "sku",
         split_part(c."externalId", '-', 2) AS "skuId", 'SPE-' || c."externalId" AS "spe"
  FROM "ChannelProduct" AS c
  WHERE ${leaf}
  LIMIT ${KEYED_MAX_LEAVES + 1}`;

/** null = quá KEYED_MAX_LEAVES lá → lượt này quét theo gian. */
export function leafKeysFrom(rows: LeafKeyRow[]): LeafKeys | null {
  if (rows.length > KEYED_MAX_LEAVES) return null;
  const distinct = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => x != null))];
  return { ids: distinct(rows.map((r) => r.id)), codes: distinct(rows.flatMap((r) => [r.sku, r.skuId, r.spe])) };
}

/** Khóa cho lượt lưu này; null khi đang ở chế độ quét (khỏi tốn một câu đọc) hoặc lượt lưu quá trần. */
async function keysForSave(db: Db, leaf: Prisma.Sql): Promise<LeafKeys | null> {
  if (backfillMode() === "scan") return null;
  return leafKeysFrom(await db.$queryRaw<LeafKeyRow[]>(leafKeysSql(leaf)));
}

const ZERO_LINE = Prisma.sql`oi."id", oi."productId", oi."externalId", oi."channelSku", o."channelId"`;

/**
 * Khoanh đơn theo GIAN trước (Order(channelId) có chỉ mục), lọc bằng MẢNG gian: lọc bằng câu con làm Postgres đoán
 * sai và quét đơn của mọi khách (prod 28/09: 8 giây → P2028; 03/11: 48,8 giây so với 0,15 giây khi lọc bằng mảng).
 */
export const zeroLinesByScan = (channelIds: string[]) => Prisma.sql`
  SELECT ${ZERO_LINE}
  FROM "Order" AS o JOIN "OrderItem" AS oi ON oi."orderId" = o."id"
  WHERE o."channelId" = ANY(${channelIds}::text[])
    AND oi."costPriceAtSale" = 0
    AND ${LINE_MAY_TAKE_LEAF_COST}`;

/** Mỗi nhánh một phép bằng trên một cột có chỉ mục; `productIds` chỉ dùng cho câu vá theo sản phẩm kho. */
export const zeroLinesByKeys = (channelIds: string[], keys: LeafKeys, productIds: string[] = []) => {
  const arm = (cond: Prisma.Sql) => Prisma.sql`
    SELECT k."id", k."orderId", k."productId", k."externalId", k."channelSku", k."price", k."productName"
    FROM "OrderItem" AS k
    WHERE k."costPriceAtSale" = 0 AND ${cond}`;
  const arms = [
    arm(Prisma.sql`k."externalId" = ANY(${keys.ids}::text[])`),
    arm(Prisma.sql`k."externalId" IS NULL AND k."channelSku" = ANY(${keys.codes}::text[])`),
    ...(productIds.length > 0 ? [arm(Prisma.sql`k."productId" = ANY(${productIds}::text[])`)] : []),
  ];
  // OFFSET 0 giữ phép tra đơn theo KHÓA CHÍNH cho từng dòng ứng viên. Để Postgres tự chọn thì kế hoạch chung băm
  // mọi đơn của gian (đo hàng rào 25/12/2026: 1.673 trang cho gian 60.000 đơn) — lại thành tốn theo cỡ shop.
  return Prisma.sql`
  SELECT ${ZERO_LINE}
  FROM (${Prisma.join(arms, " UNION ")}) AS oi
  JOIN LATERAL (SELECT x."channelId" FROM "Order" AS x WHERE x."id" = oi."orderId" OFFSET 0) AS o
    ON o."channelId" = ANY(${channelIds}::text[])
  WHERE ${LINE_MAY_TAKE_LEAF_COST}`;
};

/** Bảng con (channelId, channelSku, externalId, cost) của các lá sàn, lấy từ "ChannelProduct" AS c. */
const leafCosts = (cost: Prisma.Sql, from: Prisma.Sql) =>
  Prisma.sql`SELECT c."channelId", c."channelSku", c."externalId", ${cost} AS "cost" FROM ${from}`;

interface BackfillParts {
  /** Các lá cấp giá cho lượt vá này. */
  priced: Prisma.Sql;
  /** Nguồn giá đứng TRƯỚC các lá (ưu tiên 0): dòng đơn mang productId nhận thẳng giá kho. */
  direct?: Prisma.Sql;
  /** Các lá có giá RIÊNG của gian: dòng khớp một lá này thì giá kho không được đè (giá gian thắng). */
  owned?: Prisma.Sql;
}

/**
 * Câu vá. `write = false` chỉ tính tập (dòng, giá) SẼ vá, không ghi — cho chạy bóng và scripts/plan-fence.ts.
 * Trả số dòng + mã băm của tập (dòng, giá): hai lượt ra cùng `n` và cùng `digest` = cùng một tập.
 */
export function backfillSql(lines: Prisma.Sql, { priced, direct, owned }: BackfillParts, write: boolean): Prisma.Sql {
  const done = write
    ? Prisma.sql`
      UPDATE "OrderItem" AS oi
      SET "costPriceAtSale" = p."cost"
      FROM pick AS p
      WHERE oi."id" = p."id" AND oi."costPriceAtSale" = 0
      RETURNING oi."id", oi."costPriceAtSale" AS "cost"`
    : Prisma.sql`SELECT p."id", p."cost" FROM pick AS p`;
  return Prisma.sql`
    WITH lines AS MATERIALIZED (${lines}),
    priced AS MATERIALIZED (${priced}),
    ${owned ? Prisma.sql`owned AS MATERIALIZED (${owned}), own AS MATERIALIZED (${linesMatchingSku("owned")}),` : Prisma.empty}
    hit AS (${direct ? Prisma.sql`${direct} UNION ALL` : Prisma.empty} ${linesMatchingSku("priced")}),
    pick AS (
      SELECT h."id", h."cost"
      FROM (SELECT DISTINCT ON ("id") "id", "cost" FROM hit ORDER BY "id", pri) AS h
      ${owned ? Prisma.sql`WHERE NOT EXISTS (SELECT 1 FROM own WHERE own."id" = h."id")` : Prisma.empty}
    ),
    done AS (${done})
    SELECT count(*)::int AS "n",
           COALESCE(sum(hashtextextended("id" || ':' || round("cost", 2)::text, 0)), 0)::text AS "digest"
    FROM done`;
}

/** Vá theo giá RIÊNG CỦA GIAN của các mã sàn cho trước. */
export const channelCostParts = (channelProductIds: string[]): BackfillParts => ({
  priced: leafCosts(
    Prisma.sql`c."costPrice"`,
    Prisma.sql`"ChannelProduct" AS c WHERE c."id" = ANY(${channelProductIds}::text[]) AND c."costPrice" > 0`
  ),
});

/** Vá theo giá KHO của các sản phẩm cho trước: dòng mang productId, hoặc dòng khớp một mã sàn đã nối về sản phẩm đó. */
export const warehouseCostParts = (productIds: string[], ownerId: string, channelIds: string[]): BackfillParts => ({
  priced: leafCosts(
    Prisma.sql`q."costPrice"`,
    Prisma.sql`"ChannelProduct" AS c JOIN "Product" AS q ON q."id" = c."productId"
      WHERE q."id" = ANY(${productIds}::text[]) AND q."userId" = ${ownerId} AND q."costPrice" > 0`
  ),
  direct: Prisma.sql`
    SELECT l."id", p."costPrice" AS "cost", 0 AS pri
    FROM lines AS l JOIN "Product" AS p ON p."id" = l."productId"
    WHERE p."id" = ANY(${productIds}::text[]) AND p."userId" = ${ownerId} AND p."costPrice" > 0`,
  owned: leafCosts(
    Prisma.sql`c."costPrice"`,
    Prisma.sql`"ChannelProduct" AS c WHERE c."channelId" = ANY(${channelIds}::text[]) AND c."costPrice" > 0`
  ),
});

interface BackfillResult {
  n: number;
  digest: string;
}

/**
 * Chạy một câu CHỈ ĐỌC mà lỗi của nó không được làm hỏng lượt lưu của khách (chạy bóng). Trong giao dịch, một câu
 * lỗi làm Postgres từ chối mọi câu sau, nên bọc bằng điểm lưu; ngoài giao dịch thì bắt lỗi là đủ.
 */
export async function quietly<T>(db: Db, run: () => Promise<T>): Promise<T | null> {
  const inTx = !("$transaction" in db);
  try {
    if (inTx) await db.$executeRaw`SAVEPOINT cost_backfill_shadow`;
    const out = await run();
    if (inTx) await db.$executeRaw`RELEASE SAVEPOINT cost_backfill_shadow`;
    return out;
  } catch (err) {
    if (inTx) await db.$executeRaw`ROLLBACK TO SAVEPOINT cost_backfill_shadow`.catch(() => undefined);
    console.error("[Vá giá vốn bóng] câu tính thử theo khóa LỖI — lượt lưu của khách vẫn chạy bằng cách quét:", err);
    return null;
  }
}

/** Một lượt vá theo chế độ đang bật. `keyed = null`: lượt này quét theo gian (chế độ quét, hoặc quá nhiều mã). */
async function runBackfill(
  db: Db,
  what: string,
  parts: BackfillParts,
  channelIds: string[],
  keyed: Prisma.Sql | null
): Promise<number> {
  const exec = async (lines: Prisma.Sql, write: boolean) =>
    (await db.$queryRaw<BackfillResult[]>(backfillSql(lines, parts, write)))[0];
  const mode = keyed ? backfillMode() : "scan";
  if (keyed && mode === "keyed") return (await exec(keyed, true)).n;
  const tried = keyed && mode === "shadow" ? await quietly(db, () => exec(keyed, false)) : null;
  const done = await exec(zeroLinesByScan(channelIds), true);
  if (tried) {
    const same = tried.n === done.n && tried.digest === done.digest;
    const line = `[Vá giá vốn bóng] ${same ? "KHỚP" : "LỆCH"} ${what}: quét ${done.n} dòng, theo khóa ${tried.n} dòng`;
    if (same) console.log(line);
    else console.error(`${line} (mã băm ${done.digest} / ${tried.digest})`);
  }
  return done.n;
}

/**
 * Vá giá vốn cho dòng hàng đã bán của các SẢN PHẨM GỐC cho trước: dòng đang
 * mang productId của sản phẩm, HOẶC dòng khớp (gian, mã SKU sàn) với một SKU
 * sàn đã nối về sản phẩm đó (đơn về trước khi nối kho). Giá lấy từ DB tại thời
 * điểm gọi → gọi SAU khi đã ghi Product.costPrice trong cùng transaction.
 * Bỏ qua dòng của gian đang có giá RIÊNG cho SKU đó (giá gian thắng giá kho).
 *
 * OrderItem.costPriceAtSale là ảnh chụp giá vốn tại thời điểm bán — cố ý đóng
 * băng để giá nhập đổi về sau không làm sai lệch báo cáo cũ. Nhưng giá trị 0
 * KHÔNG phải một ảnh chụp hợp lệ, nó nghĩa là "lúc đó chưa ai nhập giá vốn".
 * Nên chỉ vá đúng những dòng đang là 0. Dòng đã có số thật thì tuyệt đối không
 * đụng vào — đó mới là lịch sử cần giữ.
 *
 * KHÔNG đặt lại OrderItem.productId: dòng không mang productId nghĩa là lúc bán
 * chưa trừ kho; gắn hồi tố sẽ làm "Nhập kho hàng hoàn" cộng tồn cho hàng chưa
 * từng trừ.
 */
export async function backfillOrderLinesByProducts(
  db: Db,
  productIds: string[],
  ownerId: string
): Promise<number> {
  if (productIds.length === 0) return 0;
  const channels = await db.channel.findMany({ where: { userId: ownerId }, select: { id: true } });
  const channelIds = channels.map((c) => c.id);
  if (channelIds.length === 0) return 0;
  const keys = await keysForSave(db, Prisma.sql`c."productId" = ANY(${productIds}::text[])`);
  return runBackfill(
    db,
    "theo sản phẩm kho",
    warehouseCostParts(productIds, ownerId, channelIds),
    channelIds,
    keys && zeroLinesByKeys(channelIds, keys, productIds)
  );
}

/**
 * Vá giá vốn cho dòng hàng đã bán của các SKU SÀN cho trước (đã nối kho hay
 * chưa), theo đúng (gian, mã SKU sàn). Giá lấy từ ChannelProduct.costPrice —
 * giá riêng của gian — trong DB.
 */
export async function backfillOrderLinesByChannelProducts(
  db: Db,
  channelProductIds: string[]
): Promise<number> {
  if (channelProductIds.length === 0) return 0;
  const channelRows = await db.$queryRaw<{ channelId: string }[]>`
    SELECT DISTINCT c."channelId" FROM "ChannelProduct" AS c WHERE c."id" = ANY(${channelProductIds}::text[])`;
  const channelIds = channelRows.map((c) => c.channelId);
  if (channelIds.length === 0) return 0;
  const keys = await keysForSave(db, Prisma.sql`c."id" = ANY(${channelProductIds}::text[])`);
  return runBackfill(
    db,
    "theo mã sàn",
    channelCostParts(channelProductIds),
    channelIds,
    keys && zeroLinesByKeys(channelIds, keys)
  );
}

/**
 * SẮP THÁO SKU sàn khỏi sản phẩm kho (gỡ liên kết / xóa sản phẩm kho): gian nào
 * đang dùng giá MẶC ĐỊNH của kho thì chép giá đó xuống thành giá riêng của
 * gian, để giá vốn hiệu lực không tụt về 0 sau khi tháo. Gọi TRƯỚC khi đặt
 * productId = NULL. Gian đã có giá riêng thì giữ nguyên.
 */
export async function keepCostOnDetach(
  db: Db | typeof prisma,
  target: { channelProductIds: string[] } | { productIds: string[] },
  ownerId: string
): Promise<number> {
  const scope =
    "channelProductIds" in target
      ? Prisma.sql`cp."id" = ANY(${target.channelProductIds}::text[])`
      : Prisma.sql`p."id" = ANY(${target.productIds}::text[])`;
  return db.$executeRaw`
    UPDATE "ChannelProduct" AS cp
    SET "costPrice" = p."costPrice"
    FROM "Product" AS p
    WHERE cp."productId" = p."id"
      AND p."userId" = ${ownerId}
      AND p."costPrice" > 0
      AND COALESCE(cp."costPrice", 0) <= 0
      AND ${scope}`;
}

/**
 * Xóa bộ đệm Trợ lý quảng cáo (biên lãi 30', hòa vốn TikTok 45") của mọi gian
 * thuộc chủ shop — gọi SAU khi ghi giá vốn / vá đơn cũ xong, ngoài transaction.
 */
export async function invalidateOwnerCostCaches(ownerId: string): Promise<void> {
  try {
    const channels = await prisma.channel.findMany({
      where: { userId: ownerId },
      select: { id: true },
    });
    invalidateCostCaches(channels.map((c) => c.id));
  } catch {
    // chỉ là bộ đệm — không để lỗi ở đây làm hỏng lượt ghi giá vốn
  }
}

/**
 * SKU sàn ĐÃ NỐI đang mang giá riêng mà giá riêng đó LỆCH cả giá kho cũ lẫn giá kho mới (khách cố ý đặt riêng
 * cho gian, hoặc nối nhầm quy cách): "follow" = bỏ giá riêng, theo giá kho mới; "keep" = giữ giá riêng.
 * Giá riêng TRÙNG giá kho cũ hoặc mới thì không hỏi, luôn theo kho. Xem followWarehouseCostIn.
 */
export type OwnCostMode = "follow" | "keep";

/**
 * GIÁ KHO ĐỔI → SKU SÀN ĐÃ NỐI THEO GIÁ MỚI (27/11/2026, anh Trung: "nếu đã liên kết sản phẩm rồi thì khi khách
 * hàng thay đổi giá vốn trong Tổng kho thì giá vốn trong Cập nhật giá vốn cũng đổi theo luôn và lên hết các sản
 * phẩm đã liên kết luôn" — docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 15.4).
 *
 * Cách làm: XÓA giá riêng của gian (ChannelProduct.costPrice → NULL) để SKU đó đọc thẳng giá kho qua
 * effectiveSkuCost — không chép số xuống từng gian (chép là lại thành hai bản, lần sửa sau lệch tiếp).
 *   · giá riêng = giá kho cũ, hoặc = giá kho mới → luôn theo kho (hai bên vốn đang khớp);
 *   · giá riêng lệch cả hai → theo `mode` (hộp Sửa sản phẩm hỏi khách; cửa không có giao diện hỏi thì "keep").
 * Chỉ chạy khi giá kho THẬT SỰ đổi và giá mới > 0: xóa giá kho về 0 không được kéo giá vốn các gian về 0.
 * Luật "giá gian thắng giá kho" (11/10) giữ nguyên — nhập ở trang Cấu hình Giá vốn vẫn là giá riêng của gian đó.
 * Một câu UPDATE cho cả lô. Gọi qua settleWarehouseCostIn (SAU khi đã ghi Product.costPrice, TRƯỚC khi vá đơn cũ còn 0).
 */
export async function followWarehouseCostIn(
  db: Db,
  changes: { productId: string; oldCost: number; newCost: number }[],
  ownerId: string,
  mode: OwnCostMode
): Promise<{ followed: number; kept: number }> {
  const live = changes.filter((c) => c.newCost > 0 && c.newCost !== c.oldCost);
  if (live.length === 0) return { followed: 0, kept: 0 };
  const ids = live.map((c) => c.productId);
  // Số tiền đi dạng chuỗi rồi ép numeric trong SQL — mảng số JS qua Prisma raw dễ bị đoán sai kiểu.
  const olds = live.map((c) => String(c.oldCost));
  const news = live.map((c) => String(c.newCost));
  const followAll = mode === "follow";
  const followed = await db.$executeRaw`
    UPDATE "ChannelProduct" AS cp
    SET "costPrice" = NULL, "costPriceInheritedAt" = NULL
    FROM unnest(${ids}::text[], ${olds}::text[], ${news}::text[]) AS t("pid", "oldCost", "newCost"),
         "Product" AS p
    WHERE p."id" = t."pid"
      AND p."userId" = ${ownerId}
      AND cp."productId" = p."id"
      AND cp."costPrice" > 0
      AND (
        ${followAll}::boolean
        OR cp."costPrice" = t."oldCost"::numeric
        OR cp."costPrice" = t."newCost"::numeric
      )`;
  const kept = followAll
    ? 0
    : await db.channelProduct.count({
        where: { productId: { in: ids }, costPrice: { gt: 0 }, product: { userId: ownerId } },
      });
  return { followed, kept };
}

/**
 * GIÁ GIAN → GIÁ KHO ĐANG TRỐNG (lát A, 27/11/2026 — docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 15.6). Đo prod 27/11:
 * 24.583 sản phẩm kho đã nối đang giá vốn 0 dù gian đã có giá — khách nhập giá ở trang Cấu hình Giá vốn SAU khi
 * nối kho thì giá chỉ nằm ở gian (lượt chép lúc nối, routes/mappings inheritChannelCostPrice, đã qua), Tổng kho
 * hiện trống và Giá trị tồn tính 0.
 *
 * Sản phẩm kho đang giá 0 mà các SKU sàn đã nối có giá riêng CHUNG MỘT MỨC → giá kho nhận mức đó. Các gian lệch
 * nhau thì KHÔNG điền (không đoán gian nào đúng). Chỉ điền ô trống: giá kho đã có số thì không bao giờ bị đè ở đây.
 * Giá riêng của gian giữ nguyên. Hệ quả: SKU sàn khác cùng sản phẩm đang trống giá nay theo giá kho mới — bên gọi
 * vá đơn cũ còn 0 cho các sản phẩm trả về (backfillOrderLinesByProducts).
 *
 * Một câu UPDATE cho cả lô. `scope`: các SKU sàn vừa được ghi giá, hoặc thẳng danh sách sản phẩm kho (lượt điền
 * dữ liệu cũ). Trả về id sản phẩm kho vừa được điền.
 */
export async function liftShopCostToEmptyWarehouseIn(
  db: Db | typeof prisma,
  scope: { channelProductIds: string[] } | { productIds: string[] },
  ownerId: string
): Promise<string[]> {
  const ids = "channelProductIds" in scope ? scope.channelProductIds : scope.productIds;
  if (ids.length === 0) return [];
  const inScope =
    "channelProductIds" in scope
      ? Prisma.sql`p."id" IN (SELECT t."productId" FROM "ChannelProduct" AS t WHERE t."id" = ANY(${ids}::text[]) AND t."productId" IS NOT NULL)`
      : Prisma.sql`p."id" = ANY(${ids}::text[])`;
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH one AS (
      SELECT cp."productId" AS pid, min(cp."costPrice") AS cost
      FROM "Product" AS p
      JOIN "ChannelProduct" AS cp ON cp."productId" = p."id"
      WHERE p."userId" = ${ownerId}
        AND p."costPrice" = 0
        AND cp."costPrice" > 0
        AND ${inScope}
      GROUP BY cp."productId"
      HAVING count(DISTINCT cp."costPrice") = 1
    )
    UPDATE "Product" AS p
    SET "costPrice" = one.cost
    FROM one
    WHERE p."id" = one.pid AND p."costPrice" = 0
    RETURNING p."id"`;
  return rows.map((r) => r.id);
}

/**
 * PHẦN SAU KHI Product.costPrice ĐÃ GHI — dùng chung cho mọi cửa sửa giá kho (applyCostPricesIn; nhập Excel
 * Tổng kho tự ghi giá trong vòng cập nhật từng dòng rồi gọi hàm này): SKU sàn đã nối theo giá mới, rồi vá
 * đơn cũ còn 0. Thứ tự bắt buộc: theo giá TRƯỚC, vá SAU — câu vá bỏ qua dòng của SKU còn giá riêng, nên SKU
 * vừa bỏ giá riêng phải bỏ xong thì dòng đơn còn 0 của nó mới nhận giá kho.
 * `changes` gồm cả sản phẩm gửi lại đúng giá cũ (không theo, nhưng vẫn vá đơn còn 0 như trước nay).
 */
export async function settleWarehouseCostIn(
  db: Db,
  changes: { productId: string; oldCost: number; newCost: number }[],
  ownerId: string,
  mode: OwnCostMode
): Promise<{ backfilledOrderLines: number; followedSkus: number; keptOwnSkus: number }> {
  const follow = await followWarehouseCostIn(db, changes, ownerId, mode);
  // Giá 0 không phải giá để vá ("chưa nhập") — chỉ sản phẩm có giá thật mới đi vá đơn cũ.
  const priced = changes.filter((c) => c.newCost > 0).map((c) => c.productId);
  const backfilled = await backfillOrderLinesByProducts(db, priced, ownerId);
  return { backfilledOrderLines: backfilled, followedSkus: follow.followed, keptOwnSkus: follow.kept };
}

/**
 * Lõi ghi giá vốn MẶC ĐỊNH ở kho, MỖI sản phẩm một giá — chạy trong transaction do bên gọi mở; xong
 * transaction bên gọi tự gọi invalidateOwnerCostCaches. Ghi gộp theo từng mức giá (các phân loại của
 * một mẫu thường chung giá → một câu UPDATE), cho SKU sàn đã nối theo giá mới (followWarehouseCostIn),
 * rồi vá đơn cũ còn 0 bằng MỘT câu cho cả lô.
 */
export async function applyCostPricesIn(
  db: Db,
  entries: { productId: string; cost: number }[],
  ownerId: string,
  opts: { ownCost?: OwnCostMode } = {}
): Promise<{ products: number; backfilledOrderLines: number; followedSkus: number; keptOwnSkus: number }> {
  // Giá kho TRƯỚC khi ghi — để biết sản phẩm nào thật sự đổi giá và SKU sàn nào đang khớp giá cũ.
  const before = await db.product.findMany({
    where: { id: { in: [...new Set(entries.map((e) => e.productId))] }, userId: ownerId },
    select: { id: true, costPrice: true },
  });
  const oldCostById = new Map(before.map((p) => [p.id, Number(p.costPrice)]));
  const idsByCost = new Map<number, string[]>();
  for (const e of entries) {
    const ids = idsByCost.get(e.cost);
    if (ids) ids.push(e.productId);
    else idsByCost.set(e.cost, [e.productId]);
  }
  let products = 0;
  for (const [cost, ids] of idsByCost) {
    const updated = await db.product.updateMany({
      where: { id: { in: ids }, userId: ownerId },
      data: { costPrice: cost },
    });
    products += updated.count;
  }
  const settled = await settleWarehouseCostIn(
    db,
    entries.flatMap((e) => {
      const oldCost = oldCostById.get(e.productId);
      return oldCost === undefined ? [] : [{ productId: e.productId, oldCost, newCost: e.cost }];
    }),
    ownerId,
    opts.ownCost ?? "keep"
  );
  return { products, ...settled };
}

/** Lõi của applyCostPrice (một giá cho nhiều sản phẩm) — chạy trong transaction do bên gọi mở. */
export async function applyCostPriceIn(
  db: Db,
  productIds: string[],
  cost: number,
  ownerId: string,
  opts: { ownCost?: OwnCostMode } = {}
): Promise<{ products: number; backfilledOrderLines: number; followedSkus: number; keptOwnSkus: number }> {
  return applyCostPricesIn(
    db,
    productIds.map((productId) => ({ productId, cost })),
    ownerId,
    opts
  );
}

/**
 * Đặt giá vốn MẶC ĐỊNH ở kho cho các sản phẩm gốc (gian nào chưa có giá riêng
 * thì theo giá này), ĐỒNG THỜI vá lại các dòng hàng đã bán mà
 * lúc bán chưa biết giá vốn (xem backfillOrderLinesByProducts).
 */
export async function applyCostPrice(
  productIds: string[],
  cost: number,
  ownerId: string,
  opts: { ownCost?: OwnCostMode } = {}
): Promise<{ products: number; backfilledOrderLines: number; followedSkus: number; keptOwnSkus: number }> {
  const r = await prisma.$transaction(
    (tx) => applyCostPriceIn(tx, productIds, cost, ownerId, opts),
    COST_TX_OPTIONS
  );
  await invalidateOwnerCostCaches(ownerId);
  return r;
}

/**
 * Transaction ghi giá vốn kèm vá đơn cũ: mặc định Prisma 5s là quá ngắn cho
 * shop nhiều đơn (prod 28/09: 8s → P2028). Vá đơn cũ là UPDATE một câu, không
 * lặp, nên 60s là trần rộng chứ không phải kỳ vọng.
 */
export const COST_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

/** Lõi của applyChannelCostPrice — chạy trong transaction do bên gọi mở. */
export async function applyChannelCostPriceIn(
  db: Db,
  channelProductIds: string[],
  cost: number,
  ownerId: string
): Promise<{
  updated: number;
  backfilledOrderLines: number;
  /** Số sản phẩm kho đang trống giá vừa nhận giá gian (lát A). */
  liftedProducts: number;
  sample: { productName: string } | null;
}> {
  const cps = await db.channelProduct.findMany({
    where: {
      id: { in: channelProductIds },
      channel: { userId: ownerId },
    },
    select: { id: true, productName: true },
  });
  if (cps.length === 0) return { updated: 0, backfilledOrderLines: 0, liftedProducts: 0, sample: null };

  const ids = cps.map((c) => c.id);
  await db.channelProduct.updateMany({
    where: { id: { in: ids } },
    // Khách tự đặt → không còn là giá thừa kế (Lát 3): xóa dấu để lượt sửa một lần không bao giờ ghi đè số khách nhập.
    data: { costPrice: cost, costPriceInheritedAt: null },
  });
  let backfilled = cost > 0 ? await backfillOrderLinesByChannelProducts(db, ids) : 0;
  // Lát A (27/11/2026): sản phẩm kho đã nối đang trống giá nhận giá gian vừa nhập (chỉ khi các gian chung một mức).
  // SKU sàn khác cùng sản phẩm đang trống giá nay theo giá kho → vá luôn dòng đơn còn 0 của chúng.
  const lifted = cost > 0 ? await liftShopCostToEmptyWarehouseIn(db, { channelProductIds: ids }, ownerId) : [];
  if (lifted.length > 0) backfilled += await backfillOrderLinesByProducts(db, lifted, ownerId);
  return {
    updated: cps.length,
    backfilledOrderLines: backfilled,
    liftedProducts: lifted.length,
    sample: { productName: cps[0].productName },
  };
}

/**
 * Đặt giá vốn RIÊNG CỦA GIAN cho các SKU sàn (đã nối kho hay chưa — từ 11/10
 * giá gian thắng giá kho), đồng thời vá lại dòng hàng đã
 * bán của đúng (gian, mã SKU) đó mà lúc bán chưa có giá vốn (snapshot = 0).
 *
 * Song song với applyCostPrice của sản phẩm gốc: cùng nguyên tắc "0 không phải
 * ảnh chụp hợp lệ" — chỉ vá dòng đang 0, dòng có số thật là lịch sử, không đụng.
 */
export async function applyChannelCostPrice(
  channelProductIds: string[],
  cost: number,
  ownerId: string
): Promise<{
  updated: number;
  backfilledOrderLines: number;
  liftedProducts: number;
  sample: { productName: string } | null;
}> {
  const r = await prisma.$transaction(
    (tx) => applyChannelCostPriceIn(tx, channelProductIds, cost, ownerId),
    COST_TX_OPTIONS
  );
  await invalidateOwnerCostCaches(ownerId);
  return r;
}

export interface OwnerCostBackfillResult {
  /** Số dòng hàng đã bán vừa nhận giá vốn. */
  backfilledOrderLines: number;
  /** Số dòng vẫn = 0 sau lượt này (mọi đơn, không giới hạn ngày). */
  remainingZeroLines: number;
  /**
   * Trong số còn lại: dòng KHÔNG khớp SKU sàn nào của gian (mã trên đơn khác
   * mọi mã đang có — SKU đã đổi mã / bị xóa hẳn khỏi sàn trước khi đồng bộ
   * danh mục). Phần còn lại = SKU khớp nhưng chưa nhập giá vốn.
   */
  unmatchedZeroLines: number;
}

/**
 * TÍNH LẠI MỘT LẦN CHO CẢ SHOP: mọi dòng hàng đã bán còn giá vốn = 0 mà sản
 * phẩm gốc / SKU sàn tương ứng NAY đã có giá vốn → nhận giá vốn hiện tại.
 * Dành cho giá vốn đã nhập TRƯỚC khi có vá theo mã SKU sàn (28/09/2026), hoặc
 * khách nhập giá vốn ở nơi khác rồi muốn báo cáo cũ tính lại. Hai câu lệnh,
 * không lặp theo SKU — shop vài nghìn mã vẫn một lượt. KHÔNG giới hạn ngày.
 * Trả kèm chẩn đoán để giao diện nói rõ vì sao còn dòng chưa có giá vốn.
 */
export async function backfillOwnerCostPrices(ownerId: string): Promise<OwnerCostBackfillResult> {
  // 1) Dòng đã mang productId → giá mặc định ở kho, TRỪ dòng của gian đang có
  //    giá riêng cho SKU đó (bước 2 lo, giá gian thắng).
  const byProduct = await prisma.$executeRaw`
    UPDATE "OrderItem" AS oi
    SET "costPriceAtSale" = p."costPrice"
    FROM "Product" AS p, "Order" AS o
    WHERE oi."productId" = p."id"
      AND oi."orderId" = o."id"
      AND p."userId" = ${ownerId}
      AND p."costPrice" > 0
      AND oi."costPriceAtSale" = 0
      AND ${LINE_MAY_TAKE_LEAF_COST}
      AND NOT ${OWN_COST_EXISTS}`;

  // 2) Dòng khớp (gian, mã SKU sàn — có dự phòng sku_id / SPE-): giá riêng của
  //    gian nếu có, không thì giá mặc định của sản phẩm kho đã nối.
  const bySku = await prisma.$executeRaw`
    UPDATE "OrderItem" AS oi
    SET "costPriceAtSale" = COALESCE(NULLIF(cp."costPrice", 0), p."costPrice")
    FROM "Order" AS o
      JOIN "Channel" AS c ON c."id" = o."channelId"
      JOIN "ChannelProduct" AS cp ON cp."channelId" = o."channelId"
      LEFT JOIN "Product" AS p ON p."id" = cp."productId"
    WHERE oi."orderId" = o."id"
      AND c."userId" = ${ownerId}
      AND ${SKU_MATCH}
      AND oi."costPriceAtSale" = 0
      AND ${LINE_MAY_TAKE_LEAF_COST}
      AND COALESCE(NULLIF(cp."costPrice", 0), p."costPrice", 0) > 0`;

  await invalidateOwnerCostCaches(ownerId);

  // 3) Chẩn đoán phần còn lại.
  const [diag] = await prisma.$queryRaw<{ remaining: bigint; unmatched: bigint }[]>`
    SELECT
      COUNT(*)::bigint AS remaining,
      COUNT(*) FILTER (
        WHERE NOT EXISTS (
          SELECT 1 FROM "ChannelProduct" AS cp
          WHERE cp."channelId" = o."channelId" AND ${SKU_MATCH}
        )
      )::bigint AS unmatched
    FROM "OrderItem" AS oi
    JOIN "Order" AS o ON o."id" = oi."orderId"
    JOIN "Channel" AS c ON c."id" = o."channelId"
    WHERE c."userId" = ${ownerId}
      AND oi."price" > 0
      AND oi."costPriceAtSale" = 0`;

  return {
    backfilledOrderLines: byProduct + bySku,
    remainingZeroLines: Number(diag?.remaining ?? 0),
    unmatchedZeroLines: Number(diag?.unmatched ?? 0),
  };
}

/**
 * HỎI LẠI KHI NHẬP GIÁ CAO CHO MÃ ĐANG LÀ QUÀ (05/11/2026, lớp 1): nếu các mã này có giá `cost`, bao nhiêu đơn 60 ngày qua có giá vốn
 * quà vượt doanh thu đơn. Chỉ xét mã TOÀN dòng giá bán 0 đ trong 60 ngày: mã vừa bán vừa tặng là hàng thật, giá cao là bình thường.
 * Cùng mốc với đơn quà bất thường của hòa vốn (lib/ads-margin giftCostExceedsRevenue). Chỉ đọc; bên gọi tự quyết định lưu hay không.
 */
export async function checkGiftCost(ownerId: string, skuIds: string[], cost: number): Promise<{ giftOrders: number; exceedOrders: number }> {
  const none = { giftOrders: 0, exceedOrders: 0 };
  if (skuIds.length === 0 || !(cost > 0)) return none;
  const leaves = await prisma.channelProduct.findMany({
    where: { channel: { userId: ownerId }, externalId: { not: null }, OR: [{ id: { in: skuIds } }, { productId: { in: skuIds } }] },
    select: { channelId: true, externalId: true },
  });
  if (leaves.length === 0) return none;
  const chs = leaves.map((l) => l.channelId);
  const exts = leaves.map((l) => l.externalId as string);
  const version = Prisma.sql`${LEDGER_FORMULA_VERSION}::int`;
  const rows = await prisma.$queryRaw<{ giftOrders: bigint; exceedOrders: bigint }[]>`
    WITH tgt AS (
      SELECT DISTINCT t."ch", t."ext" FROM unnest(${chs}::text[], ${exts}::text[]) AS t("ch", "ext")
    ),
    ln AS (
      SELECT l."orderId", l."createdDate", l."channelId", l."externalId", l."lineGross", l."quantity"
      FROM "order_line_ledger" l
      JOIN tgt ON tgt."ch" = l."channelId" AND tgt."ext" = l."externalId"
      WHERE l."ownerId" = ${ownerId}
        AND l."formulaVersion" = ${version}
        AND l."createdDate" >= (now() - interval '60 days')::date
        AND l."shippingStatus" <> 'CANCELLED'
    ),
    sold AS (
      SELECT DISTINCT "channelId", "externalId" FROM ln WHERE "lineGross" > 0
    ),
    per AS (
      SELECT ln."orderId", ln."createdDate", sum(ln."quantity") * ${cost}::numeric AS "giftCost"
      FROM ln
      LEFT JOIN sold s ON s."channelId" = ln."channelId" AND s."externalId" = ln."externalId"
      WHERE s."externalId" IS NULL
      GROUP BY ln."orderId", ln."createdDate"
    )
    SELECT count(*) AS "giftOrders",
           count(*) FILTER (WHERE o."actualRevenue" > 0 AND per."giftCost" > o."actualRevenue") AS "exceedOrders"
    FROM per
    JOIN "order_ledger" o ON o."orderId" = per."orderId" AND o."createdDate" = per."createdDate" AND o."formulaVersion" = ${version}`;
  return { giftOrders: Number(rows[0]?.giftOrders ?? 0), exceedOrders: Number(rows[0]?.exceedOrders ?? 0) };
}

/**
 * LƯỢT VÁ ĐỊNH KỲ THEO GIAN (18/10/2026, docs/MO-HINH-CAY-SAN-PHAM-SAN.md mục 9):
 * dòng hàng đã bán của gian đang `costPriceAtSale = 0` mà lá sàn tương ứng NAY có
 * giá vốn hiệu lực (effectiveSkuCost: giá riêng gian, không thì giá kho qua liên
 * kết) → nhận giá đó. Lấp kẽ giữa các đường vá theo sự kiện ghi giá: đơn về trước
 * khi danh mục có lá, rồi lá có giá qua đường không vá đơn (nối kho; giá đặt trước
 * khi Lát 2 bù id cho dòng) → không ai lưu lại giá nên dòng 0 mãi.
 *
 * Cùng luật khớp với SKU_MATCH (id trước; ba nhánh mã chỉ cho dòng chưa có id)
 * nhưng viết thành HAI câu phép bằng thuần: SKU_MATCH là một `OR` nên planner ghép
 * vòng lặp lồng dòng × lá — ổn cho vài lá cho trước, không ổn cho quét cả gian mỗi
 * đêm (gian vài nghìn lá × hàng chục nghìn dòng 0). Hai câu này đi chỉ mục
 * OrderItem(externalId) / OrderItem(channelSku) + Order(channelId). Lá trùng id /
 * trùng khóa trong gian (dòng DELISTED cũ + ACTIVE mới) chọn một: ACTIVE trước, tạo
 * sau trước.
 *
 * Chỉ dòng đang 0; không đụng productId; không ghi ChannelProduct/Product. Gọi
 * invalidateOwnerCostCaches ở bên gọi khi kết quả > 0 (ngoài transaction).
 */
export async function repairZeroCostLinesForChannel(
  db: Db | typeof prisma,
  channelId: string
): Promise<{ byId: number; byCode: number }> {
  const byId = await db.$executeRaw`
    WITH leaf AS (
      SELECT DISTINCT ON (cp."externalId")
        cp."externalId", COALESCE(NULLIF(cp."costPrice", 0), p."costPrice") AS cost
      FROM "ChannelProduct" AS cp
      LEFT JOIN "Product" AS p ON p."id" = cp."productId"
      WHERE cp."channelId" = ${channelId}
        AND cp."externalId" IS NOT NULL
        AND COALESCE(NULLIF(cp."costPrice", 0), p."costPrice", 0) > 0
      ORDER BY cp."externalId", (cp."status" = 'ACTIVE') DESC, cp."createdAt" DESC
    )
    UPDATE "OrderItem" AS oi
    SET "costPriceAtSale" = l.cost
    FROM "Order" AS o, leaf AS l
    WHERE oi."orderId" = o."id"
      AND o."channelId" = ${channelId}
      AND oi."costPriceAtSale" = 0
      AND oi."externalId" IS NOT NULL
      AND oi."externalId" = l."externalId"
      AND ${LINE_MAY_TAKE_LEAF_COST}`;

  const byCode = await db.$executeRaw`
    WITH keyed AS (
      SELECT k.key, COALESCE(NULLIF(cp."costPrice", 0), p."costPrice") AS cost, cp."status", cp."createdAt"
      FROM "ChannelProduct" AS cp
      LEFT JOIN "Product" AS p ON p."id" = cp."productId"
      CROSS JOIN LATERAL unnest(ARRAY[
        cp."channelSku",
        split_part(cp."externalId", '-', 2),
        'SPE-' || cp."externalId"
      ]) AS k(key)
      WHERE cp."channelId" = ${channelId}
        AND COALESCE(NULLIF(cp."costPrice", 0), p."costPrice", 0) > 0
    ),
    leaf AS (
      SELECT DISTINCT ON (key) key, cost
      FROM keyed
      WHERE key IS NOT NULL AND key <> ''
      ORDER BY key, ("status" = 'ACTIVE') DESC, "createdAt" DESC
    )
    UPDATE "OrderItem" AS oi
    SET "costPriceAtSale" = l.cost
    FROM "Order" AS o, leaf AS l
    WHERE oi."orderId" = o."id"
      AND o."channelId" = ${channelId}
      AND oi."costPriceAtSale" = 0
      AND oi."externalId" IS NULL
      AND oi."channelSku" = l.key
      AND ${LINE_MAY_TAKE_LEAF_COST}`;

  return { byId, byCode };
}
