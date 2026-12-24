import { Router } from "express";
import { ChannelName, InventoryLogType, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { setStockAbsolute } from "../services/stock-ledger";
import { availableNet, channelPushValue, dropPendingStockPushJobs, enqueueStockPush, getSafetyStockDefault } from "../integrations/inventory-push";
import {
  backfillOrderLinesByProducts,
  invalidateOwnerCostCaches,
  keepCostOnDetach,
} from "../lib/cost-price";
import { classifyAutoMatch } from "../marketplace/auto-match";

const router = Router();

/**
 * TẦNG 2 — SẢN PHẨM SÀN & LIÊN KẾT VỀ KHO GỐC
 *
 * Nguồn dữ liệu là bảng đệm `ChannelProduct`: danh mục thô kéo từ từng gian
 * hàng về, KHÔNG phải sản phẩm kho. `productId = null` là chưa liên kết.
 *
 * Nhiều dòng ở đây trỏ chung một `productId` chính là cách 3 gian hàng khác
 * tên map về một mã gốc: đơn từ shop nào đổ về cũng trừ đúng kho đó.
 */

/** Đưa dữ liệu ra ngoài kèm thông tin gian hàng và sản phẩm gốc đã nối. */
const INCLUDE = {
  // stockSyncEnabled của gian + ba số tồn của SKU kho: cho công tắc đồng bộ tồn theo phân loại (06/11/2026).
  channel: { select: { id: true, channelName: true, shopName: true, stockSyncEnabled: true, reservedStockCounted: true } },
  product: {
    select: { id: true, skuCode: true, productName: true, quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true },
  },
} as const;

/**
 * GET /api/mappings — danh sách sản phẩm sàn ở tầng đệm.
 * Query: channelName (lọc theo SÀN), channelId (lọc theo GIAN cụ thể),
 *        linked=yes|no, search, page, pageSize
 *
 * channelName và channelId lọc hai tầng độc lập: chọn sàn thu hẹp về mọi gian
 * của sàn đó; chọn thêm một gian thì thu hẹp tiếp về đúng gian ấy.
 */
router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const channelId =
      typeof req.query.channelId === "string" ? req.query.channelId : "";
    // Chỉ nhận giá trị có thật trong enum, tránh lọc bừa bằng chuỗi rác.
    const rawChannelName =
      typeof req.query.channelName === "string"
        ? req.query.channelName.trim().toUpperCase()
        : "";
    const channelName =
      rawChannelName in ChannelName
        ? (rawChannelName as ChannelName)
        : undefined;
    const linked = typeof req.query.linked === "string" ? req.query.linked : "";
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    // status=active|delisted (22/10/2026, khách: "Hubsell kéo cả sản phẩm đã xóa trên sàn thì
    // phải lọc được"): sàn gỡ → dòng DELISTED giữ lại (không xóa để giữ liên kết / lịch sử).
    const cpStatus =
      req.query.status === "active" ? "ACTIVE" : req.query.status === "delisted" ? "DELISTED" : undefined;

    // Phạm vi KHÔNG kèm từ khóa: dòng của các nhóm có bucket lấy theo đây (từ khóa chỉ chọn sản phẩm — groupSql).
    const scopeNoSearch: Prisma.ChannelProductWhereInput = {
      channel: {
        userId: req.ownerId!,
        ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
        ...(channelName ? { channelName } : {}),
      },
      ...(channelId ? { channelId } : {}),
    };
    const baseScope: Prisma.ChannelProductWhereInput = {
      ...scopeNoSearch,
      ...(search
        ? {
            OR: [
              { channelSku: { contains: search, mode: "insensitive" as const } },
              { productName: { contains: search, mode: "insensitive" as const } },
              { variantName: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const scope: Prisma.ChannelProductWhereInput = {
      ...baseScope,
      ...(cpStatus ? { status: cpStatus } : {}),
    };
    // bucket (05/11/2026, trang Sản phẩm trên sàn thiết kế lại — docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md
    // mục 5): hàng đợi theo SẢN PHẨM: queue = còn phân loại chưa nối (đang bán, không bỏ qua) ·
    // linked = nối đủ · delisted = sàn đã gỡ · ignored = khách bỏ qua. Chỉ dùng với view=grouped;
    // khi có bucket thì bỏ qua linked/status cũ và trả MỌI phân loại của sản phẩm (kể cả dòng đã nối).
    const bucket = parseBucket(req.query.bucket);

    const where: Prisma.ChannelProductWhereInput = {
      ...scope,
      ...(linked === "yes"
        ? { productId: { not: null } }
        : linked === "no"
          ? { productId: null }
          : {}),
    };

    // ?view=grouped (22/10/2026, tab Sản phẩm trên sàn cha–con kiểu Salework):
    // phân trang theo SẢN PHẨM SÀN (gian × id sản phẩm), mọi phân loại của một
    // sản phẩm về cùng trang; sản phẩm còn dòng chưa nối lên đầu.
    const grouped =
      req.query.view === "grouped"
        ? await pageOfChannelProductGroups(
            req.ownerId!,
            req.allowedChannelIds ?? null,
            bucket
              ? { channelName, channelId, linked: "", search, cpStatus: undefined, bucket }
              : { channelName, channelId, linked, search, cpStatus },
            page,
            pageSize
          )
        : null;
    // Có bucket: dòng trả về là mọi phân loại THUỘC ĐÚNG NHÓM ĐÓ của sản phẩm (kể cả dòng đã nối, để chip k/n
    // đúng) — xem bucketRowWhere.
    const rowWhere: Prisma.ChannelProductWhereInput = bucket ? { ...scopeNoSearch, ...bucketRowWhere(bucket) } : where;
    const bucketCounts = bucket
      ? await countChannelProductGroupBuckets(req.ownerId!, req.allowedChannelIds ?? null, {
          channelName,
          channelId,
          linked: "",
          search,
          cpStatus: undefined,
        })
      : null;

    const [total, items, linkedCount, unlinkedCount, activeCount, delistedCount] = await Promise.all([
      grouped ? Promise.resolve(grouped.total) : prisma.channelProduct.count({ where }),
      // Trang không có nhóm nào (vd tab Bỏ qua trống) → KHÔNG hỏi dòng: `OR: []` của Prisma không lọc gì,
      // sẽ trả cả bảng (05/11/2026 soi local: tab "Bỏ qua 0" hiện mọi sản phẩm).
      grouped && grouped.keys.length === 0
        ? Promise.resolve([])
        : grouped
        ? prisma.channelProduct
            .findMany({
              where: {
                AND: [
                  rowWhere,
                  {
                    OR: grouped.keys.flatMap((k) => [
                      { channelId: k.channelId, externalId: k.itemId },
                      { channelId: k.channelId, externalId: { startsWith: `${k.itemId}-` } },
                      { id: k.itemId },
                    ]),
                  },
                ],
              },
              include: INCLUDE,
            })
            .then((rows) => sortChannelRowsByGroup(rows, grouped.keys))
        : prisma.channelProduct.findMany({
            where,
            // Chưa liên kết lên đầu — đó là việc đang cần làm
            orderBy: [
              { productId: { sort: "asc", nulls: "first" } },
              { channelSku: "asc" },
            ],
            skip: (page - 1) * pageSize,
            take: pageSize,
            include: INCLUDE,
          }),
      // Đếm trên `scope` (KHÔNG kèm điều kiện linked) để hai thẻ lọc luôn có
      // số, kể cả khi đang đứng ở một bên.
      prisma.channelProduct.count({ where: { ...scope, productId: { not: null } } }),
      prisma.channelProduct.count({ where: { ...scope, productId: null } }),
      // Đếm theo trạng thái sàn trên baseScope (không kèm status) để cặp chip luôn có số.
      prisma.channelProduct.count({ where: { ...baseScope, status: "ACTIVE" } }),
      prisma.channelProduct.count({ where: { ...baseScope, status: "DELISTED" } }),
    ]);

    const safetyDefault = await getSafetyStockDefault(req.ownerId!);
    res.json({
      items: items.map((r) => ({
        ...r,
        // availableToSell = "Có thể bán" của SKU kho (được âm, 23/12/2026); expectedChannelStock = số Hubsell
        // gửi cho CHÍNH phân loại này (bể chung, cộng phần gian đang giữ cho Flash Sale nếu có) — so với
        // channelStock để biết lệch tồn.
        product: r.product ? { ...r.product, availableToSell: availableNet(r.product, safetyDefault) } : null,
        expectedChannelStock: r.product ? channelPushValue(r.product, safetyDefault, r, r.channel) : null,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      counts: {
        all: linkedCount + unlinkedCount,
        linked: linkedCount,
        unlinked: unlinkedCount,
        active: activeCount,
        delisted: delistedCount,
      },
      /** Đếm theo SẢN PHẨM sàn cho 4 nhóm (chỉ khi gọi với bucket). */
      buckets: bucketCounts,
      bucket: bucket ?? "",
      status: req.query.status === "active" || req.query.status === "delisted" ? req.query.status : "",
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/mappings/link — nối MỘT HOẶC NHIỀU sản phẩm sàn về một SKU gốc.
 * Body: { channelProductIds: string[], productId: string }
 *
 * Nhận mảng vì đây là thao tác chính: 3 gian hàng khác tên cùng bán một mẫu
 * thì tích cả 3 rồi nối một lần, thay vì mở từng dòng chọn lại.
 */
router.post("/link", async (req: AuthRequest, res, next) => {
  try {
    const { channelProductIds, productId } = req.body ?? {};
    if (!Array.isArray(channelProductIds) || channelProductIds.length === 0) {
      res.status(400).json({ error: "Chưa chọn sản phẩm sàn nào" });
      return;
    }
    if (channelProductIds.length > 200) {
      res.status(400).json({ error: "Tối đa 200 sản phẩm mỗi lần liên kết" });
      return;
    }
    if (typeof productId !== "string" || !productId) {
      res.status(400).json({ error: "Chưa chọn sản phẩm gốc để nối về" });
      return;
    }

    // Sản phẩm gốc phải thuộc chính shop này
    const product = await prisma.product.findFirst({
      where: { id: productId, userId: req.ownerId! },
      select: { id: true, skuCode: true, productName: true },
    });
    if (!product) {
      res.status(404).json({ error: "Không tìm thấy sản phẩm gốc" });
      return;
    }

    // Dòng đang nối SKU KHÁC (ca "Chuyển sang X" / nối thêm gian) → nhớ SKU cũ để xử lý sau.
    const prevRows = await prisma.channelProduct.findMany({
      where: {
        id: { in: channelProductIds },
        productId: { not: null },
        channel: {
          userId: req.ownerId!,
          ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
        },
      },
      select: { productId: true },
    });
    const prevProductIds = [...new Set(prevRows.map((r) => r.productId!).filter((id) => id !== product.id))];

    const result = await prisma.channelProduct.updateMany({
      where: {
        id: { in: channelProductIds },
        channel: {
          userId: req.ownerId!,
          ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
        },
      },
      data: { productId: product.id },
    });
    void logMappingsForRows(req.ownerId!, req.userId ?? null, channelProductIds, "LINK", "manual", product);
    const deactivated = await deactivateOrphanProducts(req.ownerId!, prevProductIds);

    // Giá vốn đã nhập ở cấp SKU sàn (lúc chưa nối kho) không được mất khi nối:
    // sản phẩm gốc chưa có giá vốn thì kế thừa số đã nhập bên sàn.
    await inheritChannelCostPrice([product.id], req.ownerId!);
    // Đơn về TRƯỚC khi nối (dòng chưa mang productId, giá vốn = 0) nay tra được
    // giá vốn sản phẩm gốc theo (gian, mã SKU sàn) → vá luôn cho báo cáo cũ đúng.
    await backfillOrderLinesByProducts(prisma, [product.id], req.ownerId!);
    await invalidateOwnerCostCaches(req.ownerId!);

    // Sản phẩm tồn 0 vừa nối SKU sàn → nhận tồn ban đầu theo số trên sàn.
    const seeded = await seedInitialStockFromChannel([product.id], req.ownerId!);

    res.json({
      linked: result.count,
      product,
      seededStock: seeded.get(product.id) ?? null,
      deactivated,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * SKU KHO CŨ TRƠ LẠI SAU KHI "CHUYỂN SANG X" → NGỪNG BÁN (anh Trung chốt 22/10 tối).
 * Ca khách: Hubsell từng tự tạo mỗi dòng sàn một SKU kho (Tự khớp + tạo SKU); khách nối
 * dòng gian B vào SKU gian A thì SKU tự tạo của gian B không còn nối gian nào, vẫn hiện
 * "Đang bán" làm rối kho. Hết liên kết → isActive=false; tồn / đơn cũ giữ nguyên, khách
 * bật lại được ở chip Ngừng bán. Trả danh sách để UI báo trong toast.
 */
async function deactivateOrphanProducts(
  ownerId: string,
  productIds: string[]
): Promise<{ id: string; skuCode: string }[]> {
  if (productIds.length === 0) return [];
  const orphans = await prisma.product.findMany({
    where: {
      id: { in: productIds },
      userId: ownerId,
      isActive: true,
      channelProducts: { none: {} },
    },
    select: { id: true, skuCode: true },
  });
  if (orphans.length === 0) return [];
  await prisma.product.updateMany({
    where: { id: { in: orphans.map((o) => o.id) } },
    data: { isActive: false },
  });
  console.log(
    `[mappings] ${orphans.length} SKU kho hết liên kết sau khi chuyển gian → Ngừng bán: ${orphans.map((o) => o.skuCode).join(", ")}`
  );
  return orphans;
}

/** Id sản phẩm sàn (phần trước dấu "-" của externalId) — khóa gom cha–con của tab Sản phẩm trên sàn. */
function channelItemId(externalId: string | null): string | null {
  const head = (externalId ?? "").split("-")[0];
  return head || null;
}

/**
 * PHÂN TRANG THEO SẢN PHẨM SÀN (22/10/2026). Khóa nhóm = gian × id sản phẩm sàn
 * (dòng không có externalId đứng một mình theo id). SQL thô vì Prisma groupBy không
 * gom theo biểu thức; bộ lọc lặp đúng điều kiện của `scope`/`where` phía trên.
 */
async function pageOfChannelProductGroups(
  ownerId: string,
  allowedChannelIds: string[] | null,
  f: GroupFilter,
  page: number,
  pageSize: number
): Promise<{ keys: { channelId: string; itemId: string }[]; total: number }> {
  const { whereSql, havingSql } = groupSql(ownerId, allowedChannelIds, f);
  const gk = GROUP_KEY_SQL;
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ gk: string }[]>(
      Prisma.sql`SELECT ${gk} AS gk,
                        MIN(CASE WHEN cp."productId" IS NULL THEN 0 ELSE 1 END) AS pending,
                        MIN(cp."productName") AS name
                 FROM "ChannelProduct" cp JOIN "Channel" c ON c."id" = cp."channelId"
                 WHERE ${whereSql}
                 GROUP BY 1 ${havingSql} ORDER BY pending ASC, name ASC, gk
                 LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
    ),
    prisma.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT COUNT(*)::int AS n FROM (
                   SELECT ${gk} AS gk FROM "ChannelProduct" cp JOIN "Channel" c ON c."id" = cp."channelId"
                   WHERE ${whereSql} GROUP BY 1 ${havingSql}) g`
    ),
  ]);
  const keys = rows.map((r) => {
    const i = r.gk.indexOf(":");
    return { channelId: r.gk.slice(0, i), itemId: r.gk.slice(i + 1) };
  });
  return { keys, total: count[0]?.n ?? 0 };
}

type GroupBucket = "queue" | "linked" | "syncOff" | "delisted" | "ignored";
interface GroupFilter {
  channelName?: ChannelName;
  channelId: string;
  linked: string;
  search: string;
  cpStatus?: "ACTIVE" | "DELISTED";
  bucket?: GroupBucket;
}

function parseBucket(v: unknown): GroupBucket | null {
  return v === "queue" || v === "linked" || v === "syncOff" || v === "delisted" || v === "ignored" ? v : null;
}

/**
 * PHÂN LOẠI NÀO ĐƯỢC BÀY TRONG MỘT NHÓM (22/12/2026). Phải cùng luật với điều kiện chọn SẢN PHẨM của nhóm đó
 * ở groupSql — trước đây nhóm chọn theo phân loại đang bán nhưng dòng trả về là MỌI phân loại, kể cả cái sàn
 * đã gỡ. Khách sửa phân loại trên Shopee 3 lần → mở "Cần nối" thấy 15 dòng (10 dòng đã xóa trên sàn), nối đủ
 * 3 phân loại đang bán mà chip vẫn ghi "Nối 3/15", hộp Nối kho bắt ghép cả dòng đã xóa (khách: "trên sàn 1 sản
 * phẩm … giờ đẻ ra 1 đống SKU mà nó không tự khớp với cái nào đang bán").
 *   · Ba nhóm VIỆC (Cần nối · Đã nối · Chưa bật đồng bộ): chỉ phân loại ĐANG BÁN và không bị Bỏ qua — đúng thứ
 *     khách đang thấy trên sàn. Số phân loại, chip k/n, tồn sàn cộng lại đều tính trên các dòng này.
 *   · Sàn đã gỡ: chỉ phân loại đã gỡ (sản phẩm còn bán nhưng xóa vài phân loại thì ở đây chỉ hiện các phân
 *     loại đã xóa). Đây là "bộ lọc riêng" cho thứ khách không cần khi nối.
 *   · Bỏ qua: chỉ phân loại khách đã bỏ qua.
 */
export function bucketRowWhere(bucket: GroupBucket): Prisma.ChannelProductWhereInput {
  switch (bucket) {
    case "delisted":
      return { status: "DELISTED" };
    case "ignored":
      return { ignoredAt: { not: null } };
    default:
      return { status: "ACTIVE", ignoredAt: null };
  }
}

/** Khóa nhóm = gian × id sản phẩm sàn (dòng không có externalId đứng một mình theo id). */
const GROUP_KEY_SQL = Prisma.sql`cp."channelId" || ':' || COALESCE(NULLIF(split_part(COALESCE(cp."externalId", ''), '-', 1), ''), cp."id")`;

/**
 * WHERE + HAVING cho phân trang / đếm theo nhóm. Bucket (05/11/2026):
 *   queue    = đang bán, không bỏ qua, CÒN phân loại chưa nối   (HAVING MIN(linked) = 0)
 *   linked   = đang bán, không bỏ qua, nối đủ                   (HAVING MIN(linked) = 1)
 *   syncOff  = đang bán, không bỏ qua, CÓ phân loại đã nối mà đồng bộ tồn đang TẮT (28/11/2026, anh Trung:
 *              "thêm bộ lọc Chưa bật đồng bộ để còn biết thực hiện sau mỗi lần liên kết"). Công tắc hiệu lực =
 *              ghi đè riêng của phân loại, không có thì theo gian — cùng luật với stockSyncOn / summary.
 *              Chồng lên queue (nối dở) và linked (nối đủ): đây là hàng đợi việc thứ hai, không phải nhóm loại trừ.
 *   delisted = có dòng sàn đã gỡ (bất kể nối)                   (lọc status DELISTED)
 *   ignored  = khách bỏ qua
 */
function groupSql(ownerId: string, allowedChannelIds: string[] | null, f: GroupFilter): { whereSql: Prisma.Sql; havingSql: Prisma.Sql } {
  const conds: Prisma.Sql[] = [Prisma.sql`c."userId" = ${ownerId}`];
  if (allowedChannelIds) conds.push(Prisma.sql`c."id" IN (${Prisma.join(allowedChannelIds)})`);
  if (f.channelName) conds.push(Prisma.sql`c."channelName" = ${f.channelName}::"ChannelName"`);
  if (f.channelId) conds.push(Prisma.sql`cp."channelId" = ${f.channelId}`);
  if (f.cpStatus) conds.push(Prisma.sql`cp.status = ${f.cpStatus}::"ChannelProductStatus"`);
  if (f.linked === "yes") conds.push(Prisma.sql`cp."productId" IS NOT NULL`);
  if (f.linked === "no") conds.push(Prisma.sql`cp."productId" IS NULL`);
  // TÌM KIẾM (22/12/2026). Có bucket: từ khóa chỉ để CHỌN SẢN PHẨM (sản phẩm có ít nhất một phân loại khớp) — đặt
  // ở HAVING, không lọc dòng. Trước đây lọc dòng ở WHERE nên nhóm được xét trên riêng các phân loại khớp: tìm
  // đúng mã của một phân loại ĐÃ NỐI thì sản phẩm còn phân loại chưa nối vẫn hiện ở "Đã nối" với chip "Đã nối",
  // và chỉ bày một dòng. Không bucket (đường cũ, lọc phẳng): giữ lọc dòng như trước.
  const having: Prisma.Sql[] = [];
  if (f.search) {
    const like = `%${f.search}%`;
    const match = Prisma.sql`(cp."channelSku" ILIKE ${like} OR cp."productName" ILIKE ${like} OR cp."variantName" ILIKE ${like})`;
    if (f.bucket) having.push(Prisma.sql`BOOL_OR(${match})`);
    else conds.push(match);
  }
  switch (f.bucket) {
    case "queue":
      conds.push(Prisma.sql`cp.status = 'ACTIVE'::"ChannelProductStatus" AND cp."ignoredAt" IS NULL`);
      having.push(Prisma.sql`MIN(CASE WHEN cp."productId" IS NULL THEN 0 ELSE 1 END) = 0`);
      break;
    case "linked":
      conds.push(Prisma.sql`cp.status = 'ACTIVE'::"ChannelProductStatus" AND cp."ignoredAt" IS NULL`);
      having.push(Prisma.sql`MIN(CASE WHEN cp."productId" IS NULL THEN 0 ELSE 1 END) = 1`);
      break;
    case "syncOff":
      conds.push(Prisma.sql`cp.status = 'ACTIVE'::"ChannelProductStatus" AND cp."ignoredAt" IS NULL`);
      having.push(
        Prisma.sql`COUNT(*) FILTER (WHERE cp."productId" IS NOT NULL AND NOT COALESCE(cp."stockSyncEnabled", c."stockSyncEnabled")) > 0`
      );
      break;
    case "delisted":
      conds.push(Prisma.sql`cp.status = 'DELISTED'::"ChannelProductStatus"`);
      break;
    case "ignored":
      conds.push(Prisma.sql`cp."ignoredAt" IS NOT NULL`);
      break;
    default:
      break;
  }
  const havingSql = having.length > 0 ? Prisma.sql`HAVING ${Prisma.join(having, " AND ")}` : Prisma.empty;
  return { whereSql: Prisma.join(conds, " AND "), havingSql };
}

/** Đếm số SẢN PHẨM sàn trong từng nhóm — nuôi dải 4 số đầu trang. */
async function countChannelProductGroupBuckets(
  ownerId: string,
  allowedChannelIds: string[] | null,
  f: Omit<GroupFilter, "bucket">
): Promise<Record<GroupBucket, number>> {
  const one = async (bucket: GroupBucket) => {
    const { whereSql, havingSql } = groupSql(ownerId, allowedChannelIds, { ...f, bucket });
    const r = await prisma.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT COUNT(*)::int AS n FROM (
                   SELECT ${GROUP_KEY_SQL} AS gk FROM "ChannelProduct" cp JOIN "Channel" c ON c."id" = cp."channelId"
                   WHERE ${whereSql} GROUP BY 1 ${havingSql}) g`
    );
    return r[0]?.n ?? 0;
  };
  const [queue, linked, syncOff, delisted, ignored] = await Promise.all([
    one("queue"),
    one("linked"),
    one("syncOff"),
    one("delisted"),
    one("ignored"),
  ]);
  return { queue, linked, syncOff, delisted, ignored };
}

/** Xếp dòng theo thứ tự nhóm của trang; trong nhóm theo tên phân loại (số tự nhiên) rồi mã. */
function sortChannelRowsByGroup<
  T extends { id: string; channelId: string; externalId: string | null; variantName: string | null; channelSku: string },
>(rows: T[], keys: { channelId: string; itemId: string }[]): T[] {
  const rank = new Map(keys.map((k, i) => [`${k.channelId}:${k.itemId}`, i]));
  const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
  const keyOf = (r: T) => `${r.channelId}:${channelItemId(r.externalId) ?? r.id}`;
  return rows.sort((a, b) => {
    const ra = rank.get(keyOf(a)) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(keyOf(b)) ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return collator.compare(a.variantName ?? a.channelSku, b.variantName ?? b.channelSku);
  });
}

/**
 * ĐỒNG BỘ LẦN ĐẦU — LẤY TỒN THEO SÀN.
 *
 * Sản phẩm kho đang tồn 0 (chưa từng nhập tồn thật) vừa được nối SKU sàn →
 * nhận tồn ban đầu = số ĐANG CÓ TRÊN SÀN (ChannelProduct.channelStock, cập nhật
 * mỗi lần "Đồng bộ từ sàn"). Nhờ vậy shop mới liên kết xong là số kho khớp ngay
 * với sàn, không có biến động nào bị đẩy ngược lên sàn — vận hành không gián đoạn.
 *
 * Tồn ban đầu tính theo ShopSyncSetting.initialStockMode (Cài đặt đồng bộ):
 *   SUM  (mặc định, chốt 15/08): TỔNG tồn mọi gian ACTIVE — mỗi gian là một
 *        phần hàng riêng, cộng lại mới ra tổng tồn thật của SKU.
 *   MAX: số LỚN NHẤT của một gian — các gian đang cùng niêm yết MỘT lô hàng
 *        (cộng tổng sẽ đếm trùng rồi đẩy số ảo lên mọi gian → bán vượt).
 *   NONE: không gieo — chủ shop tự nhập tồn rồi bấm Sync.
 * Chỉ đụng sản phẩm tồn 0: số tồn người dùng đã nhập tay là chân lý, không bao
 * giờ ghi đè. KHÔNG enqueue đẩy tồn — số vừa lấy TỪ sàn, đẩy lại chỉ tốn quota.
 *
 * Trả map productId → số tồn đã seed để API đưa vào response cho UI báo toast.
 */
async function seedInitialStockFromChannel(
  productIds: string[],
  ownerId: string
): Promise<Map<string, number>> {
  const seeded = new Map<string, number>();
  const ids = [...new Set(productIds)].filter(Boolean);
  if (ids.length === 0) return seeded;

  const setting = await prisma.shopSyncSetting.findUnique({
    where: { userId: ownerId },
    select: { initialStockMode: true },
  });
  const mode = setting?.initialStockMode ?? "SUM";
  if (mode === "NONE") return seeded;

  const bare = await prisma.product.findMany({
    where: { id: { in: ids }, userId: ownerId, quantityInStock: 0 },
    select: { id: true },
  });
  for (const p of bare) {
    const rows = await prisma.channelProduct.findMany({
      where: { productId: p.id, channelStock: { not: null }, status: "ACTIVE" },
      select: {
        channelStock: true,
        channel: { select: { channelName: true, shopName: true } },
      },
    });
    if (rows.length === 0) continue;
    const qty =
      mode === "MAX"
        ? Math.max(...rows.map((r) => r.channelStock ?? 0))
        : rows.reduce((sum, r) => sum + (r.channelStock ?? 0), 0);
    if (qty <= 0) continue;

    // Ghi rõ từng gian góp bao nhiêu để sổ kho tự giải thích được con số tổng.
    const detail =
      (mode === "MAX" ? "lớn nhất một gian: " : "tổng các gian: ") +
      rows
        .map((r) => `${r.channel.shopName}: ${r.channelStock ?? 0}`)
        .join(mode === "MAX" ? " | " : " + ");

    await prisma.$transaction((tx) =>
      setStockAbsolute(tx, {
        productId: p.id,
        quantity: qty,
        type: InventoryLogType.SYNC,
        reason: `Đồng bộ lần đầu khi liên kết: tồn trên sàn (${detail})`,
      })
    );
    seeded.set(p.id, qty);
  }
  return seeded;
}

/**
 * Sản phẩm gốc costPrice = 0 nhưng có SKU sàn vừa nối mang costPrice > 0 →
 * chép số đó sang sản phẩm gốc (không đụng sản phẩm đã có giá vốn thật).
 * Giá trên SKU sàn KHÔNG bị xóa: từ 11/10/2026 nó là giá riêng của gian và vẫn
 * thắng giá kho sau khi nối; giá kho chỉ là mặc định cho các gian còn trống.
 */
async function inheritChannelCostPrice(productIds: string[], ownerId: string) {
  const bare = await prisma.product.findMany({
    where: { id: { in: productIds }, userId: ownerId, costPrice: 0 },
    select: { id: true },
  });
  for (const p of bare) {
    const donor = await prisma.channelProduct.findFirst({
      where: { productId: p.id, costPrice: { gt: 0 } },
      select: { costPrice: true },
    });
    if (donor?.costPrice) {
      await prisma.product.update({
        where: { id: p.id },
        data: { costPrice: donor.costPrice },
      });
    }
  }
}

// ============================================================
// ⛔ ĐÃ GỠ 05/12/2026 — tự khớp không xem lại + tự tạo SKU kho từ dòng sàn
// (anh Trung: "Tự động tạo toàn sai… loại bỏ phần tự động tạo và khớp").
// Đo prod cùng ngày (docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 16): mã SKU kho lấy nguyên khóa `channelSku`
// (đuôi "(phân loại)" / "#id" của sku-key.ts, sku_id trần của TikTok) nên khách nối 3–4 gian cùng hàng
// ra 2.240 nhóm sản phẩm kho trùng, tồn bị đếm lặp. Sản phẩm kho nay CHỈ sinh ra ở Tổng kho ("Tạo sản
// phẩm kho": tạo mới / sao chép từ sàn, hoặc Excel); trang Sản phẩm trên sàn chỉ NỐI (/link, /link-batch,
// /auto-match/preview có xem lại). ĐỪNG thêm lại đường tự tạo SKU kho từ sàn.
//
// Các đường cũ trả 410 kèm câu dễ hiểu thay vì 404 trơ: tab web khách mở từ trước lượt deploy vẫn còn
// nút cũ, bấm vào phải biết việc cần làm là tải lại trang. So khớp đúng đường dẫn nên không đụng
// GET /auto-match/preview. Gỡ khối này được sau khi bản web cũ hết lưu hành (~01/2027).
// ============================================================
const RETIRED_AUTO_CREATE_PATHS = ["/auto-match", "/create-products", "/quick-link", "/fallback-items", "/link-by-sku"];
router.all(RETIRED_AUTO_CREATE_PATHS, (_req, res) => {
  res.status(410).json({
    error:
      "Hubsell đã ngừng tự tạo và tự nối sản phẩm kho từ sàn vì dễ sinh sản phẩm trùng. Anh/chị tải lại trang, bấm “Tạo sản phẩm kho” ở Tổng kho rồi nối ở trang Sản phẩm trên sàn.",
  });
});

/**
 * POST /api/mappings/unlink — gỡ liên kết, đưa về lại trạng thái chưa nối.
 * Body: { channelProductIds: string[] }
 *
 * Chỉ đặt productId = null chứ KHÔNG xoá dòng: sản phẩm vẫn đang bán trên sàn,
 * xoá đi thì lần đồng bộ sau lại kéo về, mà lịch sử liên kết thì mất.
 */
router.post("/unlink", async (req: AuthRequest, res, next) => {
  try {
    const { channelProductIds } = req.body ?? {};
    if (!Array.isArray(channelProductIds) || channelProductIds.length === 0) {
      res.status(400).json({ error: "Chưa chọn sản phẩm sàn nào" });
      return;
    }

    const targets = await prisma.channelProduct.findMany({
      where: {
        id: { in: channelProductIds },
        channel: {
          userId: req.ownerId!,
          ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
        },
      },
      select: { id: true },
    });
    const ids = targets.map((t) => t.id);

    // Gian đang dùng giá mặc định của kho → chép giá đó xuống thành giá riêng
    // TRƯỚC khi tháo, để giá vốn không tụt về 0 (giá vốn theo gian, 11/10/2026).
    const before = await prisma.channelProduct.findMany({
      where: { id: { in: ids } },
      select: { id: true, channelId: true, channelSku: true, productId: true, product: { select: { skuCode: true } } },
    });
    const result = await prisma.$transaction(async (tx) => {
      await keepCostOnDetach(tx, { channelProductIds: ids }, req.ownerId!);
      return tx.channelProduct.updateMany({
        where: { id: { in: ids } },
        data: { productId: null, stockSyncEnabled: null },
      });
    });
    void logMappings(
      req.ownerId!,
      req.userId ?? null,
      before.map((b) => ({
        channelId: b.channelId,
        channelProductId: b.id,
        channelSku: b.channelSku,
        productId: b.productId,
        productSku: b.product?.skuCode ?? null,
        action: "UNLINK" as const,
        source: "manual",
      }))
    );

    res.json({ unlinked: result.count });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// THIẾT KẾ LẠI "SẢN PHẨM TRÊN SÀN" (05/11/2026, docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md):
// bỏ qua · nối theo cặp (ngăn kéo / tự khớp đã duyệt) · xem trước tự khớp · tra theo đơn · lịch sử.
// ============================================================

type MappingAction = "LINK" | "UNLINK" | "CREATE" | "IGNORE" | "UNIGNORE";
interface MappingLogEntry {
  channelId: string | null;
  channelProductId: string | null;
  channelSku: string | null;
  productId: string | null;
  productSku: string | null;
  action: MappingAction;
  source: string;
}

/** Ghi lịch sử liên kết — best-effort, không bao giờ làm hỏng thao tác chính. */
async function logMappings(ownerId: string, actorId: string | null, entries: MappingLogEntry[]): Promise<void> {
  if (entries.length === 0) return;
  try {
    await prisma.mappingLog.createMany({ data: entries.map((e) => ({ ...e, ownerId, actorId })) });
  } catch (err) {
    console.warn(`[mappings] không ghi được lịch sử liên kết: ${(err as Error).message}`);
  }
}

/** Ghi lịch sử cho một lô dòng sàn vừa nối/tạo về một sản phẩm kho. */
async function logMappingsForRows(
  ownerId: string,
  actorId: string | null,
  channelProductIds: string[],
  action: MappingAction,
  source: string,
  product: { id: string; skuCode: string } | null
): Promise<void> {
  try {
    const rows = await prisma.channelProduct.findMany({
      where: { id: { in: channelProductIds } },
      select: { id: true, channelId: true, channelSku: true },
    });
    await logMappings(
      ownerId,
      actorId,
      rows.map((r) => ({
        channelId: r.channelId,
        channelProductId: r.id,
        channelSku: r.channelSku,
        productId: product?.id ?? null,
        productSku: product?.skuCode ?? null,
        action,
        source,
      }))
    );
  } catch (err) {
    console.warn(`[mappings] không ghi được lịch sử liên kết: ${(err as Error).message}`);
  }
}

const ownerScope = (req: AuthRequest): Prisma.ChannelWhereInput => ({
  userId: req.ownerId!,
  ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
});

/**
 * POST /api/mappings/stock-sync — BẬT / TẮT đồng bộ tồn cho TỪNG PHÂN LOẠI đã nối (06/11/2026).
 * Body: { channelProductIds: string[], enabled: boolean }. Ghi đè riêng lên công tắc của gian;
 * dòng chưa nối bị bỏ qua. BẬT → xếp việc đẩy tồn ngay cho các SKU kho liên quan trên đúng các
 * gian đó (không force: chỉ dòng đang bật mới được đẩy). TẮT → rút mọi việc đẩy còn chờ của các
 * phân loại đó (kể cả việc của lượt bật cả gian trước đó); tồn trên sàn giữ nguyên số đang có.
 */
router.post("/stock-sync", async (req: AuthRequest, res, next) => {
  try {
    const { channelProductIds, enabled } = req.body ?? {};
    if (!Array.isArray(channelProductIds) || channelProductIds.length === 0 || channelProductIds.length > 2000) {
      res.status(400).json({ error: "Chọn 1–2.000 phân loại" });
      return;
    }
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled phải là true/false" });
      return;
    }
    const rows = await prisma.channelProduct.findMany({
      where: { id: { in: channelProductIds.map(String) }, productId: { not: null }, channel: ownerScope(req) },
      select: { id: true, channelId: true, channelSku: true, productId: true },
    });
    const r = await prisma.channelProduct.updateMany({
      where: { id: { in: rows.map((x) => x.id) } },
      data: { stockSyncEnabled: enabled },
    });
    let queued = 0;
    let dropped = 0;
    if (enabled) {
      queued = (
        await enqueueStockPush(
          rows.map((x) => x.productId!),
          { source: "bật đồng bộ tồn theo phân loại", channelIds: [...new Set(rows.map((x) => x.channelId))] }
        )
      ).queued;
    } else {
      dropped = await dropPendingStockPushJobs(rows);
    }
    res.json({ updated: r.count, enabled, queued, dropped });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/mappings/stock-sync/summary — mỗi gian: bao nhiêu phân loại ĐÃ NỐI (còn bán) và bao nhiêu
 * trong đó đang bật đồng bộ tồn (ghi đè riêng, không có thì theo công tắc của gian).
 */
router.get("/stock-sync/summary", async (req: AuthRequest, res, next) => {
  try {
    const rows = await prisma.$queryRaw<{ channelId: string; linked: number; enabled: number }[]>(
      Prisma.sql`SELECT cp."channelId",
                        COUNT(*)::int AS linked,
                        (COUNT(*) FILTER (WHERE COALESCE(cp."stockSyncEnabled", c."stockSyncEnabled")))::int AS enabled
                 FROM "ChannelProduct" cp JOIN "Channel" c ON c."id" = cp."channelId"
                 WHERE c."userId" = ${req.ownerId!} AND cp."productId" IS NOT NULL AND cp."status" = 'ACTIVE'
                 GROUP BY 1`
    );
    res.json({ channels: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/mappings/ignore — BỎ QUA / BỎ CỜ BỎ QUA các dòng sàn (quà tặng, combo…).
 * Body: { channelProductIds: string[], ignored: boolean }. Bỏ qua không gỡ liên kết, không đổi đơn.
 */
router.post("/ignore", async (req: AuthRequest, res, next) => {
  try {
    const { channelProductIds, ignored } = req.body ?? {};
    if (!Array.isArray(channelProductIds) || channelProductIds.length === 0 || channelProductIds.length > 2000) {
      res.status(400).json({ error: "Chọn 1–2.000 sản phẩm sàn" });
      return;
    }
    const rows = await prisma.channelProduct.findMany({
      where: { id: { in: channelProductIds.map(String) }, channel: ownerScope(req) },
      select: { id: true, channelId: true, channelSku: true },
    });
    const ids = rows.map((r) => r.id);
    const r = await prisma.channelProduct.updateMany({
      where: { id: { in: ids } },
      data: { ignoredAt: ignored === false ? null : new Date() },
    });
    void logMappings(
      req.ownerId!,
      req.userId ?? null,
      rows.map((x) => ({
        channelId: x.channelId,
        channelProductId: x.id,
        channelSku: x.channelSku,
        productId: null,
        productSku: null,
        action: (ignored === false ? "UNIGNORE" : "IGNORE") as MappingAction,
        source: "manual",
      }))
    );
    res.json({ updated: r.count, ignored: ignored !== false });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/mappings/link-batch — NỐI THEO CẶP (ngăn kéo nối: mỗi phân loại sàn → một SKU kho;
 * tự khớp đã duyệt). Body: { pairs: [{channelProductId, productId}], source?: "manual"|"auto" }.
 * Cùng hậu xử lý với /link: SKU cũ trơ lại → Ngừng bán; giá vốn kế thừa; vá đơn cũ; gieo tồn ban đầu.
 */
router.post("/link-batch", async (req: AuthRequest, res, next) => {
  try {
    const rawPairs = Array.isArray(req.body?.pairs) ? (req.body.pairs as unknown[]) : [];
    const source = req.body?.source === "auto" ? "auto" : req.body?.source === "order" ? "order" : "manual";
    const pairs = rawPairs
      .map((p) => {
        const o = (p ?? {}) as { channelProductId?: unknown; productId?: unknown };
        return { channelProductId: typeof o.channelProductId === "string" ? o.channelProductId : "", productId: typeof o.productId === "string" ? o.productId : "" };
      })
      .filter((p) => p.channelProductId && p.productId);
    if (pairs.length === 0 || pairs.length > 500) {
      res.status(400).json({ error: "Cần 1–500 cặp phân loại sàn → SKU kho" });
      return;
    }
    const productIds = [...new Set(pairs.map((p) => p.productId))];
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, userId: req.ownerId! },
      select: { id: true, skuCode: true, productName: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));
    if (productById.size !== productIds.length) {
      res.status(404).json({ error: "Có SKU kho không thuộc shop này" });
      return;
    }
    const cpIds = [...new Set(pairs.map((p) => p.channelProductId))];
    const rows = await prisma.channelProduct.findMany({
      where: { id: { in: cpIds }, channel: ownerScope(req) },
      select: { id: true, channelId: true, channelSku: true, productId: true },
    });
    const rowById = new Map(rows.map((r) => [r.id, r]));
    const prevProductIds = new Set<string>();
    const byProduct = new Map<string, string[]>();
    for (const p of pairs) {
      const row = rowById.get(p.channelProductId);
      if (!row) continue;
      if (row.productId && row.productId !== p.productId) prevProductIds.add(row.productId);
      const list = byProduct.get(p.productId) ?? [];
      list.push(row.id);
      byProduct.set(p.productId, list);
    }
    let linked = 0;
    const entries: MappingLogEntry[] = [];
    for (const [pid, ids] of byProduct) {
      const r = await prisma.channelProduct.updateMany({ where: { id: { in: ids } }, data: { productId: pid } });
      linked += r.count;
      const product = productById.get(pid)!;
      for (const id of ids) {
        const row = rowById.get(id)!;
        entries.push({ channelId: row.channelId, channelProductId: id, channelSku: row.channelSku, productId: pid, productSku: product.skuCode, action: "LINK", source });
      }
    }
    const touched = [...byProduct.keys()];
    const deactivated = await deactivateOrphanProducts(req.ownerId!, [...prevProductIds].filter((id) => !byProduct.has(id)));
    await inheritChannelCostPrice(touched, req.ownerId!);
    await backfillOrderLinesByProducts(prisma, touched, req.ownerId!);
    await invalidateOwnerCostCaches(req.ownerId!);
    const seeded = await seedInitialStockFromChannel(touched, req.ownerId!);
    void logMappings(req.ownerId!, req.userId ?? null, entries);
    res.json({ linked, products: touched.length, seededProducts: seeded.size, deactivated });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/mappings/auto-match/preview?channelId= — XEM TRƯỚC tự khớp theo mã (chỉ trùng mã chính
 * xác, luật anh Trung 22/10). Ba nhóm: sure · review · không khớp (chỉ đếm). Không ghi gì — khách duyệt
 * rồi gọi /link-batch. Luật khớp nằm ở marketplace/auto-match.ts (so cả MÃ NGƯỜI BÁN sau khi bỏ đuôi
 * khóa — 23/12/2026: khách đăng một mặt hàng thành nhiều bài cùng mã thì khóa nào cũng mang đuôi, bản cũ
 * so nguyên khóa nên không khớp dòng nào).
 */
router.get("/auto-match/preview", async (req: AuthRequest, res, next) => {
  try {
    const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
    const [products, unlinked] = await Promise.all([
      prisma.product.findMany({ where: { userId: req.ownerId! }, select: { id: true, skuCode: true, productName: true, variantName: true, isActive: true } }),
      prisma.channelProduct.findMany({
        where: { productId: null, status: "ACTIVE", ignoredAt: null, ...(channelId ? { channelId } : {}), channel: ownerScope(req) },
        select: { id: true, channelId: true, channelSku: true, externalId: true, productName: true, variantName: true, channelStock: true, channel: { select: { channelName: true, shopName: true } } },
        // Thứ tự cố định: các phân loại của một sản phẩm sàn đứng cạnh nhau trong bảng xem lại.
        orderBy: [{ channelId: "asc" }, { externalId: "asc" }, { id: "asc" }],
        take: 5000,
      }),
    ]);
    const matched = classifyAutoMatch(unlinked, products);
    const toItem = (h: (typeof matched.sure)[number]) => ({
      channelProductId: h.row.id,
      channelId: h.row.channelId,
      channelName: h.row.channel.channelName,
      shopName: h.row.channel.shopName,
      channelSku: h.row.channelSku,
      // Mã người bán đã dùng để khớp (khóa đã bỏ đuôi "(phân loại) #id") — thứ khách nhận ra khi xem lại.
      sellerSku: h.sellerSku,
      productName: h.row.productName,
      variantName: h.row.variantName,
      channelStock: h.row.channelStock,
      productId: h.product.id,
      productSku: h.product.skuCode,
      productTitle: h.product.productName,
      productVariant: h.product.variantName,
      reason: h.reason,
    });
    res.json({ sure: matched.sure.map(toItem), review: matched.review.map(toItem), none: matched.none, scanned: unlinked.length });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/mappings/lookup?channelId=&sku= — tìm SẢN PHẨM sàn chứa phân loại (gian, mã sàn) — dùng cho
 * "Nối ngay trên đơn hàng": từ dòng đơn chưa nối mở đúng ngăn kéo. Trả các phân loại ĐANG BÁN của sản phẩm đó
 * + chính phân loại của dòng đơn (đơn cũ có thể mang phân loại sàn đã gỡ — khách bấm từ dòng đó thì phải thấy
 * nó để nối). Phân loại đã gỡ KHÁC thì không bày: cùng luật với trang Sản phẩm trên sàn (bucketRowWhere).
 */
router.get("/lookup", async (req: AuthRequest, res, next) => {
  try {
    const channelId = typeof req.query.channelId === "string" ? req.query.channelId : "";
    const sku = typeof req.query.sku === "string" ? req.query.sku.trim() : "";
    if (!channelId || !sku) {
      res.status(400).json({ error: "Thiếu gian hoặc mã sàn" });
      return;
    }
    const hit = await prisma.channelProduct.findFirst({
      where: { channelId, channelSku: sku, channel: ownerScope(req) },
      select: { id: true, externalId: true },
    });
    if (!hit) {
      res.json({ items: [] });
      return;
    }
    const itemId = channelItemId(hit.externalId);
    const items = await prisma.channelProduct.findMany({
      where: itemId
        ? {
            channelId,
            AND: [
              { OR: [{ externalId: itemId }, { externalId: { startsWith: `${itemId}-` } }] },
              { OR: [{ status: "ACTIVE" }, { id: hit.id }] },
            ],
          }
        : { channelId, id: hit.id },
      include: INCLUDE,
      orderBy: [{ variantName: "asc" }, { channelSku: "asc" }],
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/** GET /api/mappings/logs?page&pageSize — lịch sử liên kết, mới nhất trước, kèm tên người làm. */
router.get("/logs", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 50));
    const where: Prisma.MappingLogWhereInput = { ownerId: req.ownerId! };
    const [total, rows] = await Promise.all([
      prisma.mappingLog.count({ where }),
      prisma.mappingLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => Boolean(x)))];
    const channelIds = [...new Set(rows.map((r) => r.channelId).filter((x): x is string => Boolean(x)))];
    const [actors, channels] = await Promise.all([
      actorIds.length ? prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : [],
      channelIds.length ? prisma.channel.findMany({ where: { id: { in: channelIds } }, select: { id: true, shopName: true, channelName: true } }) : [],
    ]);
    const actorName = new Map(actors.map((a) => [a.id, a.fullName]));
    const channelOf = new Map(channels.map((c) => [c.id, c]));
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        source: r.source,
        channelSku: r.channelSku,
        productSku: r.productSku,
        shopName: r.channelId ? (channelOf.get(r.channelId)?.shopName ?? null) : null,
        channelName: r.channelId ? (channelOf.get(r.channelId)?.channelName ?? null) : null,
        actorName: r.actorId ? (actorName.get(r.actorId) ?? null) : null,
        createdAt: r.createdAt,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
