import { Router, type NextFunction, type Response } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import { Prisma, InventoryLogType, Role } from "@prisma/client";
import { hasPermission } from "../config/permission-registry";
import { prisma } from "../lib/prisma";
import { canSeeFinancials, type AuthRequest } from "../middleware/auth";
import { applyCostPrice, COST_TX_OPTIONS, invalidateOwnerCostCaches, settleWarehouseCostIn } from "../lib/cost-price";
import {
  availableNet,
  channelPushValue,
  checkLowStockLater,
  enqueueStockPush,
  finishStockPush,
  getSafetyStockDefault,
  PUSHABLE_CHANNELS,
  stageStockPush,
  type StockPushTicket,
  stockSyncOn,
} from "../integrations/inventory-push";
import { effectiveLowStockThreshold, isLowStock } from "../services/low-stock";
import { applyStockDelta, getStockSettings, setOnHandAbsolute, setStockAbsolute } from "../services/stock-ledger";
import {
  GROUP_ADD_MAX,
  loadProductGroup,
  type ProductGroupDetail,
  ProductGroupEditError,
  saveProductGroup,
} from "../services/product-group-edit";
import { loadInventoryStats } from "../services/inventory-stats";
import { awaitingShipByProduct, NOT_BACK_WINDOW_DAYS, restockedNotBackYet } from "../services/stock-awaiting-ship";
import { subtreeIds } from "../lib/location-tree";
import { cleanVariantName, productGroupKey } from "../lib/product-group";
import { countChannelProductsByProduct, countKocSamplesByProduct, countOrderItemsByProduct } from "../lib/relation-count";
import { parseBarcodeInput } from "../lib/product-barcode";

const router = Router();

// Nhận file Excel vào bộ nhớ (không lưu ra đĩa), giới hạn 5MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(xlsx|xls)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error("Chỉ chấp nhận file Excel (.xlsx hoặc .xls)"));
    }
  },
});

/**
 * Bỏ trường giá vốn khỏi dữ liệu trả về cho người không được xem tài chính.
 * Giấu cột trên giao diện là chưa đủ — mở tab Network vẫn đọc được nguyên số.
 */
function hideCost<T extends { costPrice: unknown }>(
  product: T,
  seesFinancials: boolean
): T | Omit<T, "costPrice"> {
  if (seesFinancials) return product;
  const { costPrice: _costPrice, ...rest } = product;
  return rest;
}

// Kiểm tra một giá trị có phải số tiền hợp lệ (>= 0) không
function parseMoney(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : (value as number);
  if (typeof n !== "number" || Number.isNaN(n) || n < 0) return null;
  return n;
}

// Thuế suất GTGT hợp lệ (module Thuế & Hóa đơn — giữ chỗ). Trả null nếu không hợp lệ.
const VAT_RATES = [0, 5, 8, 10];
function parseVatRate(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : (value as number);
  return VAT_RATES.includes(n) ? n : null;
}

/** Đơn vị tính in hóa đơn của SKU — rỗng/null = dùng mặc định của shop; cắt 20
 *  ký tự (ô ĐVT trên mẫu hóa đơn hẹp, cùng trần với InvoiceConfig.defaultUnitName). */
function parseUnitName(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 20) : null;
}

/**
 * Kiểm tra bảng size cho Trợ lý vận hành: mảng {size, heightCm:[min,max],
 * weightKg:[min,max]}. Trả về mảng đã làm sạch, hoặc null nếu sai cấu trúc —
 * dữ liệu này được AI đọc thẳng nên thà chặn từ đầu còn hơn tư vấn bậy.
 */
function parseSizeChart(value: unknown): Prisma.InputJsonValue | null {
  if (!Array.isArray(value)) return null;
  const cleaned: { size: string; heightCm: [number, number]; weightKg: [number, number] }[] = [];
  for (const row of value) {
    const r = row as { size?: unknown; heightCm?: unknown; weightKg?: unknown };
    const okRange = (x: unknown): x is [number, number] =>
      Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === "number" && n > 0);
    if (
      typeof r?.size !== "string" ||
      r.size.trim() === "" ||
      !okRange(r.heightCm) ||
      !okRange(r.weightKg)
    ) {
      return null;
    }
    cleaned.push({ size: r.size.trim(), heightCm: r.heightCm, weightKg: r.weightKg });
  }
  return cleaned;
}

// Lấy giá trị của một cột trong hàng Excel, thử nhiều tên cột có thể (không phân biệt hoa/thường)
function pickColumn(row: Record<string, unknown>, aliases: string[]): unknown {
  const normalized: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    normalized[key.trim().toLowerCase()] = row[key];
  }
  for (const a of aliases) {
    const v = normalized[a.trim().toLowerCase()];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return undefined;
}

// Tên cột chấp nhận cho từng trường (khớp với file mẫu tải về)
const COLS = {
  sku: ["Mã SKU", "SKU", "Ma SKU", "skuCode", "Mã sản phẩm"],
  name: ["Tên sản phẩm", "Tên SP", "productName", "Ten san pham"],
  // Phân loại (màu / size) — tùy chọn, 22/10/2026; cùng tên + có phân loại = một nhóm cha–con.
  variant: ["Phân loại", "Phan loai", "variantName", "Phân loại sản phẩm"],
  cost: ["Giá vốn", "costPrice", "Gia von"],
  selling: ["Giá bán", "sellingPrice", "Gia ban"],
  quantity: ["Tồn kho", "Số lượng", "quantityInStock", "Ton kho", "So luong"],
};

/**
 * PHÂN TRANG THEO NHÓM CHA–CON (22/10/2026, bảng Hàng hóa giống bảng Giá vốn).
 * Khóa nhóm = Product.groupKey (các phân loại cùng mẫu) hoặc chính id (SKU đơn).
 * SQL thô vì Prisma groupBy không gom được theo biểu thức COALESCE; bộ lọc lặp
 * lại đúng điều kiện của `where` phía trên (trạng thái, tìm kiếm, vị trí). Nhóm
 * mới nhất lên đầu (theo SKU mới nhất trong nhóm) — cùng thứ tự với chế độ phẳng.
 */
async function pageOfProductGroups(
  ownerId: string,
  f: {
    status: "active" | "inactive" | "all";
    stock: "out" | "all";
    search: string;
    locationIds: string[] | null;
    /** Shop ON_HAND: "hết hàng" tính theo khả dụng (sổ − giữ tạm ≤ 0), không theo sổ ≤ 0. */
    outByAvailable: boolean;
  },
  page: number,
  pageSize: number
): Promise<{ keys: string[]; total: number }> {
  const conds: Prisma.Sql[] = [Prisma.sql`p."userId" = ${ownerId}`];
  if (f.status !== "all") conds.push(Prisma.sql`p."isActive" = ${f.status === "active"}`);
  if (f.stock === "out") {
    conds.push(
      f.outByAvailable ? Prisma.sql`p."quantityInStock" <= p."holdQuantity"` : Prisma.sql`p."quantityInStock" <= 0`
    );
  }
  if (f.search) {
    const like = `%${f.search}%`;
    conds.push(
      Prisma.sql`(p."skuCode" ILIKE ${like} OR p."barcode" ILIKE ${like} OR p."productName" ILIKE ${like} OR p."variantName" ILIKE ${like})`
    );
  }
  if (f.locationIds && f.locationIds.length > 0) {
    conds.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "product_stock_levels" l WHERE l."productId" = p."id" AND l."locationId" IN (${Prisma.join(f.locationIds)}) AND l."quantity" <> 0)`
    );
  }
  const whereSql = Prisma.join(conds, " AND ");
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ gk: string }[]>(
      Prisma.sql`SELECT COALESCE(p."groupKey", p."id") AS gk, MAX(p."createdAt") AS created
                 FROM "Product" p WHERE ${whereSql}
                 GROUP BY 1 ORDER BY created DESC, gk
                 LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
    ),
    prisma.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT COUNT(DISTINCT COALESCE(p."groupKey", p."id"))::int AS n FROM "Product" p WHERE ${whereSql}`
    ),
  ]);
  return { keys: rows.map((r) => r.gk), total: count[0]?.n ?? 0 };
}

/** Xếp dòng theo thứ tự nhóm của trang, trong nhóm theo phân loại (số tự nhiên: S, M, L, 3-5kg < 11-13kg). */
function sortRowsByGroup<
  T extends { id: string; groupKey: string | null; variantName: string | null; skuCode: string },
>(rows: T[], keys: string[]): T[] {
  const rank = new Map(keys.map((k, i) => [k, i]));
  const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
  return rows.sort((a, b) => {
    const ra = rank.get(a.groupKey ?? a.id) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.groupKey ?? b.id) ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return collator.compare(a.variantName ?? a.skuCode, b.variantName ?? b.skuCode);
  });
}

// GET /api/products?page=1&pageSize=10&search=...&view=grouped
// Danh sách sản phẩm của user đang đăng nhập, có phân trang + tìm theo SKU/Mã vạch/Tên/Phân loại.
router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    // 20/50/100 dòng/trang theo chuẩn bảng (anh Trung 24/09); Xuất Excel gom trang 100.
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    // NGỪNG KINH DOANH (24/09): mặc định chỉ hiện SKU đang bán; ?status=inactive
    // xem riêng SKU đã ngừng; ?status=all cho xuất Excel / tra cứu.
    const statusRaw = typeof req.query.status === "string" ? req.query.status : "active";
    const status = statusRaw === "inactive" || statusRaw === "all" ? statusRaw : "active";
    // ?stock=out (22/10/2026, khách shop váy): chỉ SKU HẾT HÀNG (tồn ≤ 0) — chip lọc
    // "Hết hàng N" trên bảng Hàng hóa; kết hợp được với trạng thái / tìm kiếm / vị trí.
    const stock: "out" | "all" = req.query.stock === "out" ? "out" : "all";
    // ?awaiting=1 (11/11/2026): kèm số CHỜ GIAO từng mã cho cột cùng tên ở Tổng kho. Phải xin mới có —
    // các nơi khác gọi danh sách này (ô chọn mã, app mobile) không trả thêm một câu SQL.
    const withAwaiting = req.query.awaiting === "1";
    // LỌC THEO VỊ TRÍ (anh Trung 24/09): chọn một kho = lấy cả hàng ở các kệ / tầng
    // bên trong nó (cả nhánh con), chỉ SKU đang có hàng (≠ 0) ở đó.
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId : "";
    let locationIds: string[] | null = null;
    if (locationId) {
      const locs = await prisma.stockLocation.findMany({
        where: { userId: req.ownerId! },
        select: { id: true, parentId: true },
      });
      if (!locs.some((l) => l.id === locationId)) {
        res.status(404).json({ error: "Không tìm thấy vị trí" });
        return;
      }
      locationIds = subtreeIds(locs, locationId);
    }

    // KHO CHUẨN QUỐC TẾ (lát 3): cách hiển thị của shop. ON_HAND → "hết hàng" thống nhất một luật
    // theo khả dụng (sổ − giữ tạm ≤ 0) như chuông sắp hết và app mobile; LEGACY giữ luật sổ ≤ 0.
    const stockSettings = await getStockSettings(prisma, req.ownerId!);
    const onHandModel = stockSettings.stockModel === "ON_HAND";
    const outOfStockWhere: Prisma.ProductWhereInput = onHandModel
      ? { quantityInStock: { lte: prisma.product.fields.holdQuantity } }
      : { quantityInStock: { lte: 0 } };

    const where: Prisma.ProductWhereInput = {
      userId: req.ownerId!,
      ...(status === "all" ? {} : { isActive: status === "active" }),
      ...(stock === "out" ? outOfStockWhere : {}),
      ...(locationIds
        ? { stockLevels: { some: { locationId: { in: locationIds }, quantity: { not: 0 } } } }
        : {}),
      ...(search
        ? {
            OR: [
              { skuCode: { contains: search, mode: "insensitive" } },
              // Mã vạch quản lý (05/11/2026): các ô quét tra qua cùng ô tìm này.
              { barcode: { contains: search, mode: "insensitive" } },
              { productName: { contains: search, mode: "insensitive" } },
              { variantName: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    // ?wholeGroups=1 (22/12/2026, hộp Nối kho ở trang Sản phẩm trên sàn): từ khóa chỉ dùng để CHỌN mẫu hàng,
    // còn dòng trả về là MỌI phân loại của các mẫu đó. Mặc định (bảng Tổng kho) chỉ trả phân loại khớp từ khóa.
    // Lý do: hộp Nối kho tự tìm bằng mã SKU sàn đầu tiên ("SET3NOEL-5-8kg") → kho chỉ trả đúng MỘT phân loại
    // trùng mã → 4 phân loại còn lại không có SKU kho nào để chọn, dù khách đã đặt mã sàn trùng mã kho.
    const wholeGroups = req.query.wholeGroups === "1" && req.query.view === "grouped";
    const groupRowWhere: Prisma.ProductWhereInput = wholeGroups ? (({ OR: _search, ...rest }) => rest)(where) : where;

    // Tóm tắt liên kết sàn cho cột "Bán trên" của hub Hàng hóa — mỗi dòng
    // vài chip nhỏ; bấm chip là hộp nhỏ từng gian dựng từ chính dữ liệu này (route chi tiết
    // /:id/channel-links của dòng bung cũ đã gỡ 05/11/2026 cùng dòng bung).
    const include = {
      channelProducts: {
        select: {
          channelId: true,
          channelSku: true,
          externalId: true,
          channelStock: true,
          variantName: true,
          // Trạng thái trên sàn: liên kết tới phân loại ĐÃ GỠ không tính vào "Bán trên" (22/12/2026).
          status: true,
          // Công tắc đồng bộ tồn riêng của phân loại (06/11/2026) — null = theo gian.
          stockSyncEnabled: true,
          // Phần gian đang giữ cho Flash Sale (23/12/2026) — vào "Đang giữ" + số gửi riêng của gian đó.
          channelReservedStock: true,
          channel: {
            select: { channelName: true, shopName: true, stockSyncEnabled: true, reservedStockCounted: true },
          },
        },
      },
      // Tồn theo vị trí (đợt B) — rỗng khi shop chưa dùng vị trí. `committed` = phần đang giữ cho
      // đơn tại vị trí đó (kho chuẩn quốc tế).
      stockLevels: { select: { locationId: true, quantity: true, committed: true } },
    } satisfies Prisma.ProductInclude;

    // ?view=grouped (bảng Hàng hóa, 22/10/2026): PHÂN TRANG THEO NHÓM cha–con —
    // mỗi trang = pageSize mẫu hàng, các phân loại của một mẫu không bao giờ bị
    // cắt sang trang sau. Mặc định (Excel, chọn SKU…) vẫn phân trang phẳng theo SKU.
    const grouped =
      req.query.view === "grouped"
        ? await pageOfProductGroups(
            req.ownerId!,
            { status, stock, search, locationIds, outByAvailable: onHandModel },
            page,
            pageSize
          )
        : null;

    const [total, items, inactiveCount, activeCount, skuTotal] = await Promise.all([
      grouped ? Promise.resolve(grouped.total) : prisma.product.count({ where }),
      grouped
        ? prisma.product
            .findMany({
              where: {
                AND: [groupRowWhere, { OR: [{ groupKey: { in: grouped.keys } }, { id: { in: grouped.keys } }] }],
              },
              include,
            })
            .then((rows) => sortRowsByGroup(rows, grouped.keys))
        : prisma.product.findMany({
            where,
            orderBy: { createdAt: "desc" },
            skip: (page - 1) * pageSize,
            take: pageSize,
            include,
          }),
      // Số SKU đã ngừng bán — chip lọc chỉ hiện khi > 0 (ẩn bằng vắng mặt).
      prisma.product.count({ where: { userId: req.ownerId!, isActive: false } }),
      // Số SKU đang bán toàn shop (không phụ thuộc bộ lọc/tìm kiếm) — khối
      // Kho trung tâm + bước thiết lập đọc số này, không đọc `total` của trang lọc.
      prisma.product.count({ where: { userId: req.ownerId!, isActive: true } }),
      // Số SKU khớp bộ lọc (chế độ nhóm: `total` là số MẪU, cần thêm số SKU cho nhãn).
      grouped ? prisma.product.count({ where }) : Promise.resolve(null),
    ]);
    // Số SKU đang bán mà HẾT HÀNG (tồn ≤ 0) — chip "Hết hàng N" (ẩn khi 0).
    const outOfStockCount = await prisma.product.count({
      where: { userId: req.ownerId!, isActive: true, ...outOfStockWhere },
    });

    // Cờ "đang lệch tồn với sàn" theo SKU sàn của trang hiện tại — HAI query
    // cho cả trang: cảnh báo mở (đẩy fail) + job đang chờ (lệch tạm, sắp khớp).
    const pageSkus = items.flatMap((p) => p.channelProducts.map((c) => c.channelSku));
    const [openAlerts, pendingJobs, safetyDefault, lowStockDefault] = await Promise.all([
      pageSkus.length
        ? prisma.inventorySyncAlert.findMany({
            where: {
              resolvedAt: null,
              channelSku: { in: pageSkus },
              channel: { userId: req.ownerId! },
            },
            select: { channelSku: true },
          })
        : [],
      pageSkus.length
        ? prisma.stockPushJob.findMany({
            where: { channelSku: { in: pageSkus }, channel: { userId: req.ownerId! } },
            select: { channelId: true, channelSku: true },
          })
        : [],
      getSafetyStockDefault(req.ownerId!),
      prisma.shopSyncSetting
        .findUnique({ where: { userId: req.ownerId! }, select: { lowStockDefault: true } })
        .then((s) => s?.lowStockDefault ?? 0),
    ]);
    const alertSkus = new Set(openAlerts.map((a) => a.channelSku));
    const pendingKeys = new Set(pendingJobs.map((j) => `${j.channelId}:${j.channelSku}`));

    // Chế độ nhóm + đang lọc (hết hàng / tìm kiếm): mẫu 6 phân loại mà chỉ 1 khớp vẫn
    // phải hiện là DÒNG CHA "1/6 phân loại" chứ không thành sản phẩm đơn (anh Trung
    // 22/10 tối) → trả TỔNG phân loại của từng mẫu trên trang (cùng trạng thái bán,
    // không áp lọc tồn / tìm kiếm).
    let groupTotals: Record<string, number> | undefined;
    if (grouped && (stock !== "all" || search)) {
      const keys = [...new Set(items.map((p) => p.groupKey).filter((k): k is string => Boolean(k)))];
      if (keys.length > 0) {
        const totals = await prisma.product.groupBy({
          by: ["groupKey"],
          where: {
            userId: req.ownerId!,
            groupKey: { in: keys },
            ...(status === "all" ? {} : { isActive: status === "active" }),
          },
          _count: { _all: true },
        });
        groupTotals = Object.fromEntries(totals.map((t) => [t.groupKey as string, t._count._all]));
      }
    }

    // Shop ON_HAND đọc "Đang giữ" từ BỘ ĐẾM trên sản phẩm (heldQuantity bên dưới) → không chạy câu tính
    // lại từ đơn nữa (26/11/2026: câu này tốn theo số đơn chờ giao của shop, mỗi lượt tải bảng một lần).
    const awaiting =
      withAwaiting && !onHandModel
        ? await awaitingShipByProduct(prisma, req.ownerId!, items.map((p) => p.id))
        : null;

    // Ô "không bán" của shop (ngăn Unavailable) — để tính hàng TRONG KHO của từng mã. Chỉ đọc khi
    // trang có mã nằm ở vị trí nào đó.
    const unsellableLocs = items.some((p) => p.stockLevels.length > 0)
      ? new Set(
          (
            await prisma.stockLocation.findMany({
              where: { userId: req.ownerId!, sellable: false },
              select: { id: true },
            })
          ).map((l) => l.id)
        )
      : new Set<string>();
    const seesFinancials = canSeeFinancials(req);
    res.json({
      items: items.map((p) => {
        const { channelProducts: allLinks, stockLevels, ...core } = p;
        // "BÁN TRÊN" CHỈ TÍNH PHÂN LOẠI SÀN ĐANG BÁN (22/12/2026). Liên kết tới phân loại sàn đã gỡ vẫn giữ trong
        // DB (đơn cũ, lịch sử) nhưng không phải nơi đang bán: trước đây chip "Shopee ×3" đếm cả chúng, và một
        // liên kết đã gỡ đang bật đồng bộ thì báo "lệch tồn" mãi (sàn không còn nhận số để mà khớp). Số liên kết
        // cũ trả riêng ở `delistedLinkCount` để hộp "Bán trên" nói ra, không lẫn vào số đang bán.
        const channelProducts = allLinks.filter((c) => c.status === "ACTIVE");
        // "CÓ THỂ BÁN" — cột chính của hub. ĐƯỢC ÂM từ 23/12/2026 (anh Trung: "Hiện số âm", mọi sản phẩm):
        // âm = số cái sẽ bán vượt nếu đơn đang giữ + phần các gian giữ cho Flash Sale bán hết. Số GỬI lên
        // từng gian là expectedOf bên dưới (bể chung kẹp 0, cộng phần gian đó đang giữ).
        const availableToSell = availableNet(p, safetyDefault);
        const expectedOf = (c: (typeof channelProducts)[number]) => channelPushValue(p, safetyDefault, c, c.channel);
        // Phần từng gian đang giữ cho Flash Sale — để ô "Đang giữ" tách được "đơn" với "Flash Sale ở gian nào".
        const promoHolds = channelProducts
          .filter((c) => c.channel.reservedStockCounted && c.channelReservedStock > 0)
          .map((c) => ({ shopName: c.channel.shopName, channelName: c.channel.channelName, quantity: c.channelReservedStock }));
        // Lệch với số sàn đang giữ (theo lần đẩy/đọc gần nhất) ở phân loại ĐANG BẬT
        // đồng bộ, và không có job chờ đẩy → lệch thật, cần nhìn tới.
        const stockMismatch = channelProducts.some(
          (c) =>
            stockSyncOn(c, c.channel) &&
            c.externalId &&
            PUSHABLE_CHANNELS.includes(c.channel.channelName) &&
            c.channelStock !== null &&
            c.channelStock !== expectedOf(c) &&
            !pendingKeys.has(`${c.channelId}:${c.channelSku}`)
        );
        // BA NGĂN (kho chuẩn quốc tế): hàng TRONG KHO = sổ (tồn bán) + đang giữ cho đơn đã chốt + ô
        // không bán. "Đang giữ" hiện cho khách gồm cả phần giữ tạm của đơn chưa thanh toán.
        const unsellableQuantity = stockLevels.reduce(
          (s, l) => s + (unsellableLocs.has(l.locationId) ? l.quantity : 0),
          0
        );
        return {
          ...hideCost(core, seesFinancials),
          stockLevels: stockLevels.filter((l) => l.quantity !== 0 || l.committed !== 0),
          // Cách hiển thị của shop gắn vào TỪNG dòng: mọi màn nhận một sản phẩm (ô sửa tồn, hộp nhập /
          // xuất, in tem, app mobile…) đều biết "Tồn kho" là số nào mà không phải hỏi thêm.
          stockModel: stockSettings.stockModel,
          onHand: p.quantityInStock + p.committedQuantity + unsellableQuantity,
          heldQuantity: p.committedQuantity + p.holdQuantity + p.promoHoldQuantity,
          promoHolds,
          unsellableQuantity,
          availableToSell,
          // Chờ giao: đã trừ sổ cho đơn đã chốt, chưa giao ship (chỉ có khi ?awaiting=1).
          ...(awaiting
            ? {
                awaitingShip: awaiting.get(p.id)?.quantity ?? 0,
                awaitingShipOrders: awaiting.get(p.id)?.orders ?? 0,
              }
            : {}),
          safetyStockEffective: p.safetyStock ?? safetyDefault,
          // Cảnh báo sắp hết hàng: ngưỡng đang áp (riêng ?? shop) + cờ đang dưới ngưỡng.
          lowStockThresholdEffective: effectiveLowStockThreshold(p, lowStockDefault),
          isLowStock: isLowStock(p, lowStockDefault),
          // Mỗi gian một chip "tên shop + số đang hiện + trạng thái" — kể được
          // câu chuyện "mọi gian cùng một số" ngay trên bảng, không cần bung.
          channelLinks: channelProducts.map((c) => {
            const pushable =
              Boolean(c.externalId) && PUSHABLE_CHANNELS.includes(c.channel.channelName);
            const key = `${c.channelId}:${c.channelSku}`;
            const state = !pushable
              ? "unknown"
              : alertSkus.has(c.channelSku)
                ? "alert"
                : pendingKeys.has(key)
                  ? "pending"
                  : !stockSyncOn(c, c.channel)
                    ? "off"
                    : c.channelStock === null
                      ? "unknown"
                      : c.channelStock === expectedOf(c)
                        ? "match"
                        : "mismatch";
            // Mã sản phẩm / mã phân loại trên sàn — cùng cách tách với bảng
            // Giá vốn (externalId = "item" hoặc "item-model") để hai nơi khớp nhau.
            const [itemId, modelId] = (c.externalId ?? "").split("-");
            return {
              channelSku: c.channelSku,
              channelName: c.channel.channelName,
              shopName: c.channel.shopName,
              // Tên phân loại trên sàn của dòng đã nối (10/12/2026): hộp Nối kho dùng làm "tên phụ" của SKU kho
              // khi gợi ý ghép cho gian kế tiếp (frontend channel-products/shared.ts › suggestVariantMapping).
              variantName: c.variantName,
              itemId: itemId || null,
              modelId: modelId || null,
              stockSyncEnabled: stockSyncOn(c, c.channel),
              channelStock: c.channelStock,
              // Số Hubsell gửi cho phân loại này + phần gian đang giữ cho Flash Sale (đã nằm trong số gửi).
              expectedStock: expectedOf(c),
              reservedStock: c.channel.reservedStockCounted ? c.channelReservedStock : 0,
              state,
            };
          }),
          delistedLinkCount: allLinks.length - channelProducts.length,
          hasSyncAlert: channelProducts.some((c) => alertSkus.has(c.channelSku)),
          stockMismatch,
        };
      }),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      // Chế độ nhóm: total = số MẪU hàng; skuTotal = số SKU khớp bộ lọc (nhãn "N sản phẩm · M SKU").
      ...(skuTotal !== null ? { skuTotal } : {}),
      stock,
      outOfStockCount,
      ...(groupTotals ? { groupTotals } : {}),
      status,
      inactiveCount,
      activeCount,
      costPriceHidden: !seesFinancials,
      safetyStockDefault: safetyDefault,
      lowStockDefault,
      stockModel: stockSettings.stockModel,
      restockOnReturn: stockSettings.restockOnReturn,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/products/not-back-yet — dòng "Tồn kho đang tính cả N sản phẩm chưa về kho" của Tổng kho.
// Shop ON_HAND còn ở chế độ "cộng khi sàn báo hủy": Tồn kho đang tính cả hàng của các đơn hủy sau
// giao mà kho CHƯA nhận kiện (mục 5.2.1). TÁCH khỏi câu danh sách (26/11/2026): màn gọi MỘT lần lúc
// mở trang, không phải mỗi lượt lật trang / tìm kiếm. Shop khác chế độ → trả 0 mà không đọc gì thêm.
router.get("/not-back-yet", async (req: AuthRequest, res, next) => {
  try {
    const s = await getStockSettings(prisma, req.ownerId!);
    if (s.stockModel !== "ON_HAND" || s.restockOnReturn !== "ON_CANCEL") {
      res.json({ units: 0, orders: 0, days: NOT_BACK_WINDOW_DAYS });
      return;
    }
    res.json(await restockedNotBackYet(prisma, req.ownerId!));
  } catch (err) {
    next(err);
  }
});

// GET /api/products/stats — THỐNG KÊ cả Tổng kho (19/11/2026): số sản phẩm, SKU, tổng tồn, giá trị tồn.
// Chỉ gọi khi khách mở hộp "Thống kê"; tiền cắt khỏi dữ liệu với người không thấy tài chính.
router.get("/stats", async (req: AuthRequest, res, next) => {
  try {
    const { stockModel } = await getStockSettings(prisma, req.ownerId!);
    res.json(
      await loadInventoryStats(req.ownerId!, { seesCost: canSeeFinancials(req), onHand: stockModel === "ON_HAND" })
    );
  } catch (err) {
    next(err);
  }
});

// ── SỬA SẢN PHẨM THEO MẪU + THÊM PHÂN LOẠI (18/11/2026) — services/product-group-edit.ts ──
// GET  /api/products/:id/group — mọi phân loại của mẫu chứa SKU này (hộp "Sửa sản phẩm" ở Tổng kho).
// PUT  /api/products/:id/group — lưu trọn gói: tên mẫu, phân loại / mã SKU / giá bán / giá vốn từng
// dòng (giá vốn: chỉ người thấy tài chính, ghi qua lib/cost-price), phân loại mới. Mount cho cả quyền "orders" (màn đơn cần đọc sản phẩm) nên việc GHI gác thêm ở đây.
function sendGroupEditError(res: Response, err: unknown, next: NextFunction): void {
  if (err instanceof ProductGroupEditError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  next(err);
}

/** Mẫu trả về cho hộp sửa — giá vốn cắt khỏi dữ liệu với người không thấy tài chính. */
function groupEditResponse(req: AuthRequest, detail: ProductGroupDetail) {
  const seesFinancials = canSeeFinancials(req);
  return {
    ...detail,
    // Giá riêng của từng gian cũng là giá vốn — cắt cùng với giá kho.
    variants: detail.variants.map((v) => (seesFinancials ? v : { ...hideCost(v, false), ownCosts: [] })),
    costPriceHidden: !seesFinancials,
    addMax: GROUP_ADD_MAX,
  };
}

router.get("/:id/group", async (req: AuthRequest, res, next) => {
  try {
    const detail = await loadProductGroup(req.ownerId!, req.params.id);
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy sản phẩm" });
      return;
    }
    res.json(groupEditResponse(req, detail));
  } catch (err) {
    sendGroupEditError(res, err, next);
  }
});

router.put("/:id/group", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN && !hasPermission(req.permissions ?? [], "warehouse.products")) {
      res.status(403).json({ error: "Tài khoản chưa có quyền sửa sản phẩm ở Tổng kho — nhờ chủ shop gán quyền ở trang Nhân viên." });
      return;
    }
    const detail = await saveProductGroup({
      ownerId: req.ownerId!,
      actorId: req.userId!,
      productId: req.params.id,
      body: req.body,
      allowCost: canSeeFinancials(req),
    });
    if (!detail) {
      res.status(404).json({ error: "Không tìm thấy sản phẩm" });
      return;
    }
    res.json(groupEditResponse(req, detail));
  } catch (err) {
    sendGroupEditError(res, err, next);
  }
});

// PATCH /api/products/:id — Cập nhật MỘT dòng SKU: mã vạch, cảnh báo / tồn an toàn, ngừng bán, thuế,
// thông số cho Trợ lý vận hành (không chỉnh tồn kho ở đây). Tên / phân loại / mã SKU của sản phẩm thì
// web sửa qua PUT /:id/group ở trên — sửa lẻ tên một dòng làm dòng đó rơi khỏi mẫu cha–con.
router.patch("/:id", async (req: AuthRequest, res, next) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findFirst({
      where: { id, userId: req.ownerId! },
    });
    if (!product) {
      res.status(404).json({ error: "Không tìm thấy sản phẩm" });
      return;
    }

    const {
      skuCode,
      productName,
      variantName,
      costPrice,
      sellingPrice,
      taxName,
      vatRate,
      unitName,
      material,
      careInstructions,
      sizeChart,
    } = req.body ?? {};
    const data: Prisma.ProductUpdateInput = {};
    /** Giá vốn mới (null = không gửi) — KHÔNG ghi thẳng vào `data`, đi qua lib/cost-price sau khi các trường khác đã lưu. */
    let nextCost: number | null = null;

    if (skuCode !== undefined) {
      if (typeof skuCode !== "string" || skuCode.trim().length === 0) {
        res.status(400).json({ error: "Mã SKU không hợp lệ" });
        return;
      }
      const sku = skuCode.trim().toUpperCase();
      if (sku !== product.skuCode) {
        const dup = await prisma.product.findUnique({
          where: { userId_skuCode: { userId: req.ownerId!, skuCode: sku } },
        });
        if (dup) {
          res.status(409).json({ error: `Mã SKU "${sku}" đã tồn tại` });
          return;
        }
      }
      data.skuCode = sku;
    }
    if (productName !== undefined) {
      if (typeof productName !== "string" || productName.trim().length === 0) {
        res.status(400).json({ error: "Tên sản phẩm không hợp lệ" });
        return;
      }
      data.productName = productName.trim();
    }
    // Phân loại: chuỗi rỗng / null = bỏ phân loại (SKU đứng một mình). Khóa gom
    // tính lại từ tên + phân loại SAU sửa — một nơi (lib/product-group.ts).
    if (variantName !== undefined) {
      data.variantName = cleanVariantName(variantName);
    }
    if (productName !== undefined || variantName !== undefined) {
      const nextName = typeof data.productName === "string" ? data.productName : product.productName;
      const nextVariant =
        variantName !== undefined ? cleanVariantName(variantName) : product.variantName;
      data.groupKey = productGroupKey(nextName, nextVariant);
    }
    if (costPrice !== undefined) {
      if (!canSeeFinancials(req)) {
        res.status(403).json({
          error: "Chỉ chủ shop mới được sửa giá vốn",
        });
        return;
      }
      const cost = parseMoney(costPrice);
      if (cost === null) {
        res.status(400).json({ error: "Giá vốn phải là số không âm" });
        return;
      }
      nextCost = cost;
    }
    if (sellingPrice !== undefined) {
      const selling = parseMoney(sellingPrice);
      if (selling === null) {
        res.status(400).json({ error: "Giá bán phải là số không âm" });
        return;
      }
      data.sellingPrice = selling;
    }
    // Thuế & Hóa đơn (giữ chỗ) — cho phép cập nhật độc lập.
    if (taxName !== undefined) {
      data.taxName =
        typeof taxName === "string" && taxName.trim() ? taxName.trim() : null;
    }
    if (vatRate !== undefined) {
      const rate = parseVatRate(vatRate);
      if (rate === null) {
        res.status(400).json({ error: "Thuế suất phải là 0, 5, 8 hoặc 10 (%)" });
        return;
      }
      data.vatRate = rate;
    }
    if (unitName !== undefined) data.unitName = parseUnitName(unitName);

    // ── Thông số cho Trợ lý vận hành (AI CSKH) — chuỗi rỗng/null là XOÁ ──
    if (material !== undefined) {
      data.material =
        typeof material === "string" && material.trim() ? material.trim() : null;
    }
    if (careInstructions !== undefined) {
      data.careInstructions =
        typeof careInstructions === "string" && careInstructions.trim()
          ? careInstructions.trim()
          : null;
    }
    if (sizeChart !== undefined) {
      if (sizeChart === null || (Array.isArray(sizeChart) && sizeChart.length === 0)) {
        data.sizeChart = Prisma.DbNull;
      } else {
        const chart = parseSizeChart(sizeChart);
        if (chart === null) {
          res.status(400).json({
            error:
              'Bảng size sai cấu trúc — cần mảng {"size","heightCm":[min,max],"weightKg":[min,max]}',
          });
          return;
        }
        data.sizeChart = chart;
      }
    }

    // ── Tồn an toàn per-SKU (Đồng bộ tồn kho đa sàn) — null/rỗng = dùng mặc
    // định toàn shop (ShopSyncSetting.safetyStockDefault) ──
    // ── Ngưỡng cảnh báo sắp hết hàng per-SKU — null/rỗng = mặc định shop, 0 = tắt ──
    // (luật đọc hai trường: parseStockSettings)
    const stockSettings = parseStockSettings(req.body);
    if ("error" in stockSettings) {
      res.status(400).json({ error: stockSettings.error });
      return;
    }
    const { safetyStock, lowStockThreshold } = stockSettings;
    if (safetyStock !== undefined) data.safetyStock = safetyStock;
    if (lowStockThreshold !== undefined) data.lowStockThreshold = lowStockThreshold;

    // ── MÃ VẠCH QUẢN LÝ (05/11/2026) — khách gõ mã có sẵn (mã nhà sản xuất, mã từ phần mềm cũ);
    // để trống = nhờ máy sinh mã 13 số mới. Không trùng mã vạch SKU khác, và không trùng MÃ SKU
    // của SKU khác — ô quét nhận cả hai loại mã nên trùng là quét ra hai sản phẩm.
    const { barcode } = req.body ?? {};
    if (barcode !== undefined) {
      const parsed = parseBarcodeInput(barcode);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      if (parsed.value === null) {
        const [row] = await prisma.$queryRaw<{ code: string }[]>`SELECT public.product_new_barcode() AS code`;
        data.barcode = row.code;
      } else if (parsed.value !== product.barcode) {
        const clash = await prisma.product.findFirst({
          where: {
            userId: req.ownerId!,
            id: { not: product.id },
            OR: [
              { barcode: { equals: parsed.value, mode: "insensitive" } },
              { skuCode: { equals: parsed.value, mode: "insensitive" } },
            ],
          },
          select: { skuCode: true, barcode: true },
        });
        if (clash) {
          const asSku = clash.skuCode.toUpperCase() === parsed.value.toUpperCase();
          res.status(409).json({
            error: asSku
              ? `"${parsed.value}" đang là mã SKU của một sản phẩm khác — quét sẽ ra hai sản phẩm`
              : `Mã vạch "${parsed.value}" đang dùng cho SKU ${clash.skuCode}`,
          });
          return;
        }
        data.barcode = parsed.value;
      }
    }

    // ── Ngừng kinh doanh / bán lại (24/09) — chỉ chủ shop; tồn, đơn cũ, liên
    // kết sàn giữ nguyên. Không đẩy tồn lên sàn vì số Có thể bán không đổi.
    const { isActive } = req.body ?? {};
    if (isActive !== undefined) {
      if (req.userRole !== Role.ADMIN) {
        res.status(403).json({ error: "Chỉ chủ shop mới được ngừng kinh doanh / bán lại SKU" });
        return;
      }
      if (typeof isActive !== "boolean") {
        res.status(400).json({ error: "Trạng thái kinh doanh không hợp lệ" });
        return;
      }
      data.isActive = isActive;
    }

    let updated;
    try {
      updated = await prisma.product.update({ where: { id }, data });
    } catch (err) {
      if (
        data.barcode !== undefined &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        res.status(409).json({ error: "Mã vạch này vừa được dùng cho một SKU khác" });
        return;
      }
      throw err;
    }

    // Giá vốn kho đổi → cùng đường với hộp Sửa sản phẩm (27/11/2026): SKU sàn đã nối theo giá mới, đơn cũ còn 0
    // được vá. Cửa này không có hộp hỏi nên SKU sàn có giá riêng lệch giá kho thì GIỮ giá riêng.
    if (nextCost !== null && nextCost !== Number(product.costPrice)) {
      await applyCostPrice([id], nextCost, req.ownerId!);
      updated = await prisma.product.findUniqueOrThrow({ where: { id } });
    }

    // Đổi tồn an toàn làm đổi TỒN KHẢ DỤNG → đẩy số mới lên các sàn đã liên kết.
    // Đổi ngưỡng cảnh báo → cùng cửa đó kiểm tra lại ngưỡng ngay (mở/đóng thẻ).
    if (safetyStock !== undefined || lowStockThreshold !== undefined) {
      await enqueueStockPush([id], {
        source:
          safetyStock !== undefined ? "đổi tồn an toàn của SKU" : "đổi ngưỡng cảnh báo của SKU",
      });
    }

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * Hai cài đặt tồn của SKU trong body: tồn an toàn + ngưỡng cảnh báo sắp hết hàng. Mỗi trường:
 * vắng = không đổi (undefined) · null / rỗng = về mặc định toàn shop · số nguyên 0 … 1.000.000.
 * Dùng chung cho sửa một SKU (PATCH /:id) và cài hàng loạt (POST /bulk, action "stockSettings").
 */
const STOCK_SETTING_MAX = 1_000_000;
function parseStockSettings(
  body: unknown
): { safetyStock?: number | null; lowStockThreshold?: number | null } | { error: string } {
  const src = (body ?? {}) as { safetyStock?: unknown; lowStockThreshold?: unknown };
  const one = (v: unknown): number | null | undefined | false => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= STOCK_SETTING_MAX ? n : false;
  };
  const safetyStock = one(src.safetyStock);
  if (safetyStock === false) return { error: "Tồn an toàn phải là số nguyên không âm" };
  const lowStockThreshold = one(src.lowStockThreshold);
  if (lowStockThreshold === false) return { error: "Ngưỡng cảnh báo phải là số nguyên không âm" };
  return { safetyStock, lowStockThreshold };
}

const DELETE_GUARD_SELECT = {
  id: true,
  skuCode: true,
  quantityInStock: true,
  committedQuantity: true,
} as const;

type DeleteGuardRow = {
  id: string;
  skuCode: string;
  quantityInStock: number;
  committedQuantity: number;
  /** Số dòng đang dính vào SKU — đếm riêng cho đúng các SKU đang xét (withDeleteGuardCounts), KHÔNG dùng `_count` của Prisma. */
  used: { orderItems: number; channelProducts: number; kocSamples: number };
};

/**
 * Gắn số dòng đơn / SKU sàn / phiếu hàng mẫu KOC đang dính vào từng SKU. Ba câu đếm theo danh sách id
 * (lib/relation-count.ts) thay cho `_count` quan hệ — câu đó gom CẢ bảng OrderItem + ChannelProduct của
 * mọi shop mỗi lần khách bấm xóa một SKU. Chạy lần lượt để chỉ giữ một kết nối.
 */
async function withDeleteGuardCounts(
  ownerId: string,
  rows: Omit<DeleteGuardRow, "used">[]
): Promise<DeleteGuardRow[]> {
  const ids = rows.map((r) => r.id);
  const orderItems = await countOrderItemsByProduct(ids);
  const channelProducts = await countChannelProductsByProduct(ids);
  const kocSamples = await countKocSamplesByProduct(ownerId, ids);
  return rows.map((r) => ({
    ...r,
    used: {
      orderItems: orderItems.get(r.id) ?? 0,
      channelProducts: channelProducts.get(r.id) ?? 0,
      kocSamples: kocSamples.get(r.id) ?? 0,
    },
  }));
}

/**
 * Lý do KHÔNG xóa được một SKU (null = xóa được): đã có dòng đơn, đang nối SKU sàn,
 * đã xuất hàng mẫu KOC, hoặc còn tồn. Dùng chung cho xóa lẻ và xóa hàng loạt.
 */
function deleteBlockReason(p: DeleteGuardRow): { code: string; reason: string } | null {
  const blockers: string[] = [];
  if (p.used.orderItems > 0) blockers.push(`đã có ${p.used.orderItems} dòng đơn hàng`);
  if (p.used.channelProducts > 0) {
    // Số này gồm cả liên kết tới phân loại sàn ĐÃ GỠ (không hiện ở cột "Bán trên") → chỉ rõ chỗ gỡ.
    blockers.push(
      `đang nối ${p.used.channelProducts} SKU sàn (gỡ nối ở trang Sản phẩm trên sàn — xem cả nhóm "Sàn đã gỡ")`
    );
  }
  if (p.used.kocSamples > 0) blockers.push(`đã xuất ${p.used.kocSamples} phiếu hàng mẫu KOC`);
  if (blockers.length) return { code: "PRODUCT_IN_USE", reason: blockers.join(", ") };
  if (p.quantityInStock !== 0 || p.committedQuantity !== 0) {
    return {
      code: "PRODUCT_HAS_STOCK",
      reason:
        p.committedQuantity !== 0
          ? `còn tồn ${p.quantityInStock} và đang giữ ${p.committedQuantity} cho đơn chưa giao`
          : `còn tồn ${p.quantityInStock}`,
    };
  }
  return null;
}

// POST /api/products/bulk — HÀNG LOẠT (anh Trung 24/09: ô tích đầu dòng để ngừng /
// xóa hàng loạt). Body: { action: "deactivate" | "activate" | "delete", ids[] } ≤ 500.
// Ngừng/bán lại: một updateMany. Xóa: xoá SKU đủ điều kiện, SKU dính đơn / liên kết /
// còn tồn thì bỏ qua và trả lý do từng mã (không vỡ cả lô).
// action "stockSettings" (09/11/2026, khách xin cài nhanh cho nhiều sản phẩm): kèm
// lowStockThreshold và/hoặc safetyStock — số nguyên ≥ 0, null = về mặc định toàn shop, KHÔNG gửi
// trường nào thì trường đó giữ nguyên. Chỉ đẩy tồn lên sàn cho SKU có tồn an toàn THẬT SỰ đổi
// (đổi riêng ngưỡng cảnh báo không làm đổi số "Có thể bán" → không tốn lượt gọi sàn nào).
router.post("/bulk", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json({ error: "Chỉ chủ shop mới được xử lý hàng loạt SKU" });
      return;
    }
    const { action, ids } = req.body ?? {};
    if (action !== "deactivate" && action !== "activate" && action !== "delete" && action !== "stockSettings") {
      res.status(400).json({ error: "Hành động không hợp lệ" });
      return;
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every((x) => typeof x === "string")) {
      res.status(400).json({ error: "Chọn 1–500 SKU" });
      return;
    }
    const ownerId = req.ownerId!;
    const idList = [...new Set(ids as string[])];

    if (action === "stockSettings") {
      const stockSettings = parseStockSettings(req.body);
      if ("error" in stockSettings) {
        res.status(400).json({ error: stockSettings.error });
        return;
      }
      const { lowStockThreshold: low, safetyStock: safety } = stockSettings;
      if (low === undefined && safety === undefined) {
        res.status(400).json({ error: "Nhập ngưỡng cảnh báo hoặc tồn an toàn" });
        return;
      }
      // SKU có tồn an toàn thật sự đổi — đọc TRƯỚC khi ghi, để chỉ đẩy lại sàn đúng những mã đó.
      const safetyChanged =
        safety === undefined
          ? []
          : (
              await prisma.product.findMany({
                where: {
                  userId: ownerId,
                  id: { in: idList },
                  // `not: n` trong SQL bỏ sót dòng NULL (đang dùng mặc định shop) — phải kể riêng.
                  ...(safety === null
                    ? { safetyStock: { not: null } }
                    : { OR: [{ safetyStock: null }, { safetyStock: { not: safety } }] }),
                },
                select: { id: true },
              })
            ).map((p) => p.id);
      const r = await prisma.product.updateMany({
        where: { userId: ownerId, id: { in: idList } },
        data: {
          ...(low !== undefined ? { lowStockThreshold: low } : {}),
          ...(safety !== undefined ? { safetyStock: safety } : {}),
        },
      });
      if (safetyChanged.length) {
        // enqueueStockPush tự kiểm lại ngưỡng cảnh báo cho các mã này.
        await enqueueStockPush(safetyChanged, { source: "đổi tồn an toàn hàng loạt" });
      }
      if (low !== undefined) {
        // Đổi ngưỡng → mở / đóng thẻ "sắp hết hàng" ngay, không cần đụng tới sàn. Best-effort.
        const pushed = new Set(safetyChanged);
        const rest = idList.filter((x) => !pushed.has(x));
        checkLowStockLater(rest);
      }
      res.json({ action, affected: r.count, skipped: [], pushed: safetyChanged.length });
      return;
    }

    if (action !== "delete") {
      const r = await prisma.product.updateMany({
        where: { userId: ownerId, id: { in: idList }, isActive: action === "activate" ? false : true },
        data: { isActive: action === "activate" },
      });
      res.json({ action, affected: r.count, skipped: [] });
      return;
    }

    const rows = await withDeleteGuardCounts(
      ownerId,
      await prisma.product.findMany({
        where: { userId: ownerId, id: { in: idList } },
        select: DELETE_GUARD_SELECT,
      })
    );
    const skipped: { id: string; skuCode: string; reason: string }[] = [];
    const deletable: string[] = [];
    for (const p of rows) {
      const block = deleteBlockReason(p);
      if (block) skipped.push({ id: p.id, skuCode: p.skuCode, reason: block.reason });
      else deletable.push(p.id);
    }
    const r = deletable.length
      ? await prisma.product.deleteMany({ where: { userId: ownerId, id: { in: deletable } } })
      : { count: 0 };
    res.json({ action, affected: r.count, skipped });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/products/:id — XÓA CỨNG một SKU (24/09), chỉ chủ shop và CHỈ khi
// SKU chưa dính vào đâu: chưa có dòng đơn, chưa nối SKU sàn, chưa xuất hàng mẫu
// KOC. Đã dính thì trả 409 kèm lý do và chỉ sang "Ngừng kinh doanh" — xóa mất
// là Lãi/Lỗ, đơn cũ, đối soát đứt gãy. Nhật ký kho của SKU xóa theo (cascade).
router.delete("/:id", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json({ error: "Chỉ chủ shop mới được xóa SKU" });
      return;
    }
    const { id } = req.params;
    const found = await prisma.product.findFirst({
      where: { id, userId: req.ownerId! },
      select: DELETE_GUARD_SELECT,
    });
    if (!found) {
      res.status(404).json({ error: "Không tìm thấy sản phẩm" });
      return;
    }
    const [product] = await withDeleteGuardCounts(req.ownerId!, [found]);
    const block = deleteBlockReason(product);
    if (block) {
      res.status(409).json({
        error:
          block.code === "PRODUCT_HAS_STOCK"
            ? `${product.skuCode} ${block.reason} — xuất hết hoặc sửa tồn về 0 rồi mới xóa, để nhật ký kho không mất dấu hàng.`
            : `Không xóa được ${product.skuCode}: ${block.reason}. Dùng "Ngừng kinh doanh" để ẩn khỏi bảng mà vẫn giữ lịch sử.`,
        code: block.code,
      });
      return;
    }
    await prisma.product.delete({ where: { id } });
    res.json({ ok: true, id, skuCode: product.skuCode });
  } catch (err) {
    next(err);
  }
});

// POST /api/products/import — Nhập sản phẩm hàng loạt từ file Excel.
// Cột chuẩn: [Mã SKU, Tên sản phẩm, Giá vốn, Giá bán, Tồn kho].
// - Thiếu SKU hoặc Tên → bỏ qua dòng đó, báo lỗi rõ ràng.
// - SKU đã tồn tại → CẬP NHẬT giá & tồn kho (upsert), ghi log chênh lệch kho.
// - SKU mới → tạo mới + ghi log nhập kho ban đầu.
// Tất cả chạy trong MỘT transaction (thành công/thất bại trọn gói).
router.post("/import", upload.single("file"), async (req: AuthRequest, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Chưa chọn file Excel để tải lên" });
      return;
    }

    // Đọc workbook từ buffer, lấy sheet đầu tiên
    const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      res.status(400).json({ error: "File Excel không có sheet nào" });
      return;
    }
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      workbook.Sheets[firstSheetName],
      { defval: "" }
    );

    if (rows.length === 0) {
      res.status(400).json({ error: "File Excel không có dòng dữ liệu nào" });
      return;
    }

    // Bước 1: validate toàn bộ, gom dòng hợp lệ + danh sách lỗi
    type ValidRow = {
      skuCode: string;
      productName: string;
      /** undefined = file không có cột Phân loại → giữ nguyên giá trị đang có. */
      variantName: string | null | undefined;
      /**
       * null = tệp không có cột Giá vốn / ô để trống / người nhập không thấy tài chính → KHÔNG đụng giá vốn của
       * mã đã có (mã mới thì 0). Trước 27/11/2026 ô trống bị đọc thành 0 → tệp chỉ để sửa tồn mà thiếu cột Giá
       * vốn, hoặc tệp do nhân viên nhập, là ĐÈ giá vốn mọi mã về 0. Muốn xóa giá vốn thì gõ số 0.
       */
      costPrice: number | null;
      sellingPrice: number;
      /** null = dòng không có cột Tồn kho / ô để trống → KHÔNG đụng tồn của mã đã có. */
      quantityInStock: number | null;
    };
    const valid: ValidRow[] = [];
    const errors: { row: number; message: string }[] = [];
    const seenSku = new Set<string>();

    rows.forEach((row, idx) => {
      const excelRow = idx + 2; // +1 do header, +1 do đếm từ 1

      const rawSku = pickColumn(row, COLS.sku);
      const rawName = pickColumn(row, COLS.name);

      if (rawSku === undefined) {
        errors.push({ row: excelRow, message: "Thiếu Mã SKU — đã bỏ qua" });
        return;
      }
      if (rawName === undefined) {
        errors.push({ row: excelRow, message: "Thiếu Tên sản phẩm — đã bỏ qua" });
        return;
      }

      const skuCode = String(rawSku).trim().toUpperCase();
      const productName = String(rawName).trim();

      if (seenSku.has(skuCode)) {
        errors.push({
          row: excelRow,
          message: `Mã SKU "${skuCode}" bị lặp lại trong file — đã bỏ qua dòng sau`,
        });
        return;
      }

      // Nhân viên nhập file có cột Giá vốn thì cột đó bị bỏ qua, không phải
      // báo lỗi cả dòng — hàng vẫn vào kho, chủ shop vào đặt giá vốn sau.
      const rawCost = canSeeFinancials(req) ? pickColumn(row, COLS.cost) : undefined;
      const cost = rawCost === undefined ? undefined : parseMoney(rawCost);
      const selling = parseMoney(pickColumn(row, COLS.selling) ?? 0);
      if (cost === null || selling === null) {
        errors.push({
          row: excelRow,
          message: `SKU "${skuCode}": Giá vốn/Giá bán không hợp lệ — đã bỏ qua`,
        });
        return;
      }

      // Ô Tồn kho trống (hoặc tệp không có cột này) = không đổi tồn. Trước 20/11/2026 ô trống bị
      // đọc thành 0 → tệp chỉ để sửa giá mà thiếu cột Tồn kho là ĐÈ tồn mọi mã về 0.
      const qtyRaw = pickColumn(row, COLS.quantity);
      const qty = qtyRaw === undefined ? null : Number(qtyRaw);
      if (qty !== null && (!Number.isInteger(qty) || qty < 0)) {
        errors.push({
          row: excelRow,
          message: `SKU "${skuCode}": Tồn kho phải là số nguyên ≥ 0 — đã bỏ qua`,
        });
        return;
      }

      seenSku.add(skuCode);
      const rawVariant = pickColumn(row, COLS.variant);
      valid.push({
        skuCode,
        productName,
        variantName: rawVariant === undefined ? undefined : cleanVariantName(String(rawVariant)),
        costPrice: cost ?? null,
        sellingPrice: selling,
        quantityInStock: qty,
      });
    });

    if (valid.length === 0) {
      res.status(400).json({
        error: "Không có dòng hợp lệ nào trong file",
        created: 0,
        updated: 0,
        errors,
      });
      return;
    }

    // Bước 2: upsert hàng loạt trong MỘT transaction
    const ownerId = req.ownerId!;
    // KHO CHUẨN QUỐC TẾ (lát 3): shop ON_HAND thì cột "Tồn kho" là hàng TRONG KHO (gồm cả hàng đang
    // giữ cho đơn). Tệp xuất từ bản cũ có cột "Chờ giao" → cột Tồn kho của tệp đó là sổ tồn bán
    // kiểu cũ: đọc theo nghĩa cũ để nhập lại tệp cũ không làm hụt tồn đúng bằng phần đang giữ.
    const importSettings = await getStockSettings(prisma, ownerId);
    const legacyFile = Object.keys(rows[0] ?? {}).some((k) => k.trim() === "Chờ giao");
    const onHandImport = importSettings.stockModel === "ON_HAND" && !legacyFile;
    // Các sản phẩm CÓ đổi số tồn trong lần import — đẩy tồn mới lên sàn.
    const stockChangedIds: string[] = [];
    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    // Tệp có giá vốn thì lượt này kèm một câu vá đơn cũ còn 0 — cần trần giao dịch rộng như trang Cấu hình Giá vốn.
    const fileHasCost = valid.some((v) => v.costPrice !== null);
    const result = await prisma.$transaction(async (tx) => {
      let created = 0;
      let updated = 0;
      /** Mã đã có mà tệp mang giá vốn — sau vòng lặp cho SKU sàn đã nối theo giá mới + vá đơn cũ còn 0 (một lượt cho cả tệp). */
      const costChanges: { productId: string; oldCost: number; newCost: number }[] = [];

      // Lấy trước các sản phẩm đã tồn tại theo SKU để biết create hay update
      const existing = await tx.product.findMany({
        where: { userId: ownerId, skuCode: { in: valid.map((v) => v.skuCode) } },
      });
      const existingBySku = new Map(existing.map((p) => [p.skuCode, p]));

      for (const v of valid) {
        const found = existingBySku.get(v.skuCode);
        if (found) {
          // Cập nhật giá; tồn đi qua sổ kho (ADJUST 24/09: Excel ĐÈ tổng — là điều
          // chỉnh sổ, không phải đồng bộ sàn), tự ghi log phần chênh lệch nếu có.
          const variant = v.variantName === undefined ? found.variantName : v.variantName;
          await tx.product.update({
            where: { id: found.id },
            data: {
              productName: v.productName,
              variantName: variant,
              groupKey: productGroupKey(v.productName, variant),
              ...(v.costPrice !== null ? { costPrice: v.costPrice } : {}),
              sellingPrice: v.sellingPrice,
            },
          });
          if (v.costPrice !== null) {
            costChanges.push({ productId: found.id, oldCost: Number(found.costPrice), newCost: v.costPrice });
          }
          if (v.quantityInStock !== null) {
            const written = onHandImport
              ? await setOnHandAbsolute(tx, {
                  productId: found.id,
                  onHand: v.quantityInStock,
                  type: InventoryLogType.ADJUST,
                  reason: `Nhập Excel đặt tồn kho (hàng trong kho) = ${v.quantityInStock}`,
                  actorId: req.userId ?? null,
                })
              : await setStockAbsolute(tx, {
                  productId: found.id,
                  quantity: v.quantityInStock,
                  type: InventoryLogType.ADJUST,
                  reason: `Nhập Excel đè tồn: ${found.quantityInStock} → ${v.quantityInStock}`,
                  actorId: req.userId ?? null,
                  kind: "SET",
                });
            if (written.delta !== 0) stockChangedIds.push(found.id);
          }
          updated++;
        } else {
          const createdProduct = await tx.product.create({
            data: {
              userId: ownerId,
              skuCode: v.skuCode,
              productName: v.productName,
              variantName: v.variantName ?? null,
              groupKey: productGroupKey(v.productName, v.variantName ?? null),
              costPrice: v.costPrice ?? 0,
              sellingPrice: v.sellingPrice,
              quantityInStock: 0,
            },
          });
          if (v.quantityInStock !== null && v.quantityInStock > 0) {
            await applyStockDelta(tx, {
              productId: createdProduct.id,
              delta: v.quantityInStock,
              type: InventoryLogType.IMPORT,
              reason: "Nhập kho ban đầu từ file Excel",
              actorId: req.userId ?? null,
            });
          }
          created++;
        }
      }

      // Tồn vừa đổi qua Excel → dòng chờ đẩy tồn khả dụng mới lên các sàn đã liên kết.
      stockTicket = await stageStockPush(tx, stockChangedIds, { source: "nhập tồn kho từ Excel" });
      // Giá kho vừa ghi ở trên → cùng luật với hộp Sửa sản phẩm (27/11/2026). Tệp Excel không có hộp hỏi nên SKU
      // sàn có giá riêng lệch giá kho thì GIỮ giá riêng.
      const cost = await settleWarehouseCostIn(tx, costChanges, ownerId, "keep");
      return { created, updated, costChanged: costChanges.some((c) => c.oldCost !== c.newCost), ...cost };
    }, fileHasCost ? COST_TX_OPTIONS : undefined);

    await finishStockPush(stockTicket);
    // Bộ đệm biên lãi của Trợ lý quảng cáo đọc giá vốn — xóa sau khi giao dịch đã chốt.
    if (result.costChanged || result.backfilledOrderLines > 0) await invalidateOwnerCostCaches(ownerId);

    res.json({
      created: result.created,
      updated: result.updated,
      totalImported: result.created + result.updated,
      skipped: errors.length,
      errors,
      // Giá vốn trong tệp: số SKU sàn đã nối vừa theo giá kho mới / còn giữ giá riêng / dòng đơn cũ còn 0 được vá.
      followedSkus: result.followedSkus,
      keptOwnSkus: result.keptOwnSkus,
      backfilledOrderLines: result.backfilledOrderLines,
      // Cột "Tồn kho" của tệp này đã được hiểu theo nghĩa nào (để hộp nhập nói rõ với khách).
      stockColumn: onHandImport ? "ON_HAND" : "SELLABLE",
      legacyFile: importSettings.stockModel === "ON_HAND" && legacyFile,
    });
  } catch (err) {
    // Lỗi từ multer (sai định dạng, quá dung lượng)
    const e = err as Error & { code?: string };
    if (e.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ error: "File quá lớn (tối đa 5MB)" });
      return;
    }
    if (e.message?.includes("Excel")) {
      res.status(400).json({ error: e.message });
      return;
    }
    next(err);
  }
});

export default router;
