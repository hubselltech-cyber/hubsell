// ============================================================
// BÁN TẠI QUẦY — HÀNG TRÊN MÀN BÁN + CÀI ĐẶT QUẦY (03/12/2026, lát 1b,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18.4, 18.5, 22)
//
// Ba cách màn bán lấy hàng, mỗi cách một câu gọn, KHÔNG bao giờ trả giá vốn (R23):
//   · listPosGroups     lưới thẻ: mỗi MẪU hàng một thẻ (các phân loại gom theo groupKey), mỗi lượt một trang nhỏ.
//                       Shop 44 nghìn SKU vẫn chỉ kéo 30 thẻ; thẻ của mẫu có nhiều phân loại chưa kèm phân loại.
//   · listPosVariants   các phân loại của MỘT mẫu — gọi khi thu ngân bấm vào thẻ.
//   · lookupPosCode     máy quét / gõ đúng mã: khớp CHÍNH XÁC mã vạch hoặc mã SKU.
// Mọi câu đều nằm trong phạm vi một chủ shop (userId) nên đi theo chỉ mục Product(userId, …).
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { comparePosVariantNames, likeContains, posSearchTokens, type PosBank, type PosStore } from "../lib/pos-settings";

/**
 * Số thẻ mỗi lượt của lưới. Anh Trung 03/12/2026 xem màn: "Để giới hạn nhanh thôi em đừng để nhiều quá" → "Bớt số
 * thẻ hàng": lưới chỉ là lối tắt cho vài chục món hay bán, tìm món là việc của ô tìm / máy quét. 20 thẻ ≈ bốn hàng
 * thẻ ở màn 1366 px (mức tự chọn).
 */
export const POS_GROUP_PAGE = 20;
/**
 * Vị trí bắt đầu xa nhất của một lượt → lưới hiện tối đa 100 thẻ (5 lượt bấm "Xem thêm"); xa hơn thì phải gõ tìm.
 * Mỗi lượt đều gom lại cả danh mục của shop nên cho xem sâu là đốt database vô ích. Mức tự chọn.
 */
export const POS_GROUP_MAX_OFFSET = 80;
/** Trần số phân loại trả về cho một mẫu (mẫu nhiều hơn thế thì thu ngân gõ tìm / quét mã). Mức tự chọn. */
export const POS_VARIANT_MAX = 300;

/** Các cột thẻ hàng của quầy. KHÔNG có costPrice. */
const POS_PRODUCT_SELECT = {
  id: true,
  skuCode: true,
  barcode: true,
  productName: true,
  variantName: true,
  groupKey: true,
  imageUrl: true,
  unitName: true,
  sellingPrice: true,
  quantityInStock: true,
  holdQuantity: true,
} satisfies Prisma.ProductSelect;

type PosProductRow = Prisma.ProductGetPayload<{ select: typeof POS_PRODUCT_SELECT }>;

export interface PosProductView {
  id: string;
  skuCode: string;
  barcode: string | null;
  productName: string;
  variantName: string | null;
  imageUrl: string | null;
  unitName: string | null;
  /** Giá bán niêm yết (đ). */
  price: number;
  /**
   * "Có thể bán" tại quầy = sổ − phần đang giữ cho đơn sàn chưa chốt. Không trừ tồn an toàn: tồn an toàn là
   * phần chừa lại khi đẩy lên sàn, hàng vẫn nằm trong cửa hàng.
   */
  available: number;
}

function productView(p: PosProductRow): PosProductView {
  return {
    id: p.id,
    skuCode: p.skuCode,
    barcode: p.barcode,
    productName: p.productName,
    variantName: p.variantName,
    imageUrl: p.imageUrl,
    unitName: p.unitName,
    price: Number(p.sellingPrice),
    available: p.quantityInStock - p.holdQuantity,
  };
}

/** Một thẻ trên lưới: một mẫu hàng. */
export interface PosGroupView {
  /** Khóa nhóm: groupKey của mẫu, hoặc id của sản phẩm đứng một mình. */
  key: string;
  name: string;
  imageUrl: string | null;
  /** Số phân loại KHỚP ô tìm (không tìm = mọi phân loại đang bán của mẫu). */
  variantCount: number;
  minPrice: number;
  maxPrice: number;
  /** Tổng "có thể bán" của các phân loại khớp. */
  available: number;
  /** Chỉ có khi variantCount = 1: bấm thẻ là vào giỏ ngay, không cần hộp chọn phân loại. */
  product: PosProductView | null;
}

function searchConds(ownerId: string, q: unknown): Prisma.Sql[] {
  const conds: Prisma.Sql[] = [Prisma.sql`p."userId" = ${ownerId}`, Prisma.sql`p."isActive" = true`];
  for (const token of posSearchTokens(q)) {
    const like = likeContains(token);
    conds.push(
      Prisma.sql`(p."skuCode" ILIKE ${like} OR p."barcode" ILIKE ${like} OR p."productName" ILIKE ${like} OR p."variantName" ILIKE ${like})`
    );
  }
  return conds;
}

export function parsePosOffset(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 0) return 0;
  return Math.min(n, POS_GROUP_MAX_OFFSET);
}

/**
 * Một trang thẻ hàng. `nextOffset` = null khi hết hoặc đã chạm trần cuộn (`capped` = true: còn hàng nhưng phải
 * gõ tìm). Xếp theo tên mẫu để hai lượt kéo liên tiếp không xáo thứ tự.
 */
export async function listPosGroups(
  ownerId: string,
  opts: { q?: unknown; offset?: number }
): Promise<{ groups: PosGroupView[]; nextOffset: number | null; capped: boolean }> {
  const offset = Math.min(Math.max(0, opts.offset ?? 0), POS_GROUP_MAX_OFFSET);
  const whereSql = Prisma.join(searchConds(ownerId, opts.q), " AND ");
  const rows = await prisma.$queryRaw<
    {
      gk: string;
      name: string;
      n: number;
      min_price: Prisma.Decimal;
      max_price: Prisma.Decimal;
      available: number;
      image: string | null;
      one_id: string;
    }[]
  >(Prisma.sql`
    SELECT COALESCE(p."groupKey", p."id") AS gk,
           MIN(p."productName") AS name,
           COUNT(*)::int AS n,
           MIN(p."sellingPrice") AS min_price,
           MAX(p."sellingPrice") AS max_price,
           COALESCE(SUM(p."quantityInStock" - p."holdQuantity"), 0)::int AS available,
           MIN(p."imageUrl") AS image,
           MIN(p."id") AS one_id
    FROM "Product" p
    WHERE ${whereSql}
    GROUP BY 1
    ORDER BY name, gk
    LIMIT ${POS_GROUP_PAGE + 1} OFFSET ${offset}`);

  const page = rows.slice(0, POS_GROUP_PAGE);
  const singles = page.filter((r) => r.n === 1).map((r) => r.one_id);
  const products = singles.length
    ? await prisma.product.findMany({ where: { id: { in: singles }, userId: ownerId }, select: POS_PRODUCT_SELECT })
    : [];
  const byId = new Map(products.map((p) => [p.id, productView(p)]));

  const hasMore = rows.length > POS_GROUP_PAGE;
  const next = offset + POS_GROUP_PAGE;
  return {
    groups: page.map((r) => ({
      key: r.gk,
      name: r.name,
      imageUrl: r.image,
      variantCount: r.n,
      minPrice: Number(r.min_price),
      maxPrice: Number(r.max_price),
      available: r.available,
      product: r.n === 1 ? (byId.get(r.one_id) ?? null) : null,
    })),
    nextOffset: hasMore && next <= POS_GROUP_MAX_OFFSET ? next : null,
    capped: hasMore && next > POS_GROUP_MAX_OFFSET,
  };
}

/** Các phân loại đang bán của một mẫu (hoặc chính sản phẩm đứng một mình), xếp theo tên phân loại — cỡ chữ theo S < M < L < XL. */
export async function listPosVariants(ownerId: string, key: string): Promise<{ products: PosProductView[]; truncated: boolean }> {
  const rows = await prisma.product.findMany({
    where: { userId: ownerId, isActive: true, OR: [{ groupKey: key }, { id: key }] },
    select: POS_PRODUCT_SELECT,
    take: POS_VARIANT_MAX + 1,
  });
  const sorted = rows
    .slice(0, POS_VARIANT_MAX)
    .sort((a, b) => comparePosVariantNames(a.variantName ?? a.skuCode, b.variantName ?? b.skuCode) || a.skuCode.localeCompare(b.skuCode));
  return { products: sorted.map(productView), truncated: rows.length > POS_VARIANT_MAX };
}

/**
 * Tra một mã vừa quét / gõ. Khớp ĐÚNG mã vạch hoặc mã SKU, không phân biệt hoa thường.
 *
 * Hai bước, vì đo trên shop 44 nghìn SKU (máy local 03/12/2026): khớp nguyên văn đi thẳng chỉ mục duy nhất
 * (userId + skuCode / userId + barcode) mất ~1 ms, còn so không phân biệt hoa thường phải dò cả danh mục của
 * shop mất ~100 ms mỗi lần quét.
 *   1. Thử nguyên văn + bản VIẾT HOA + bản viết thường của mã — vẫn là khớp chỉ mục. Phủ ca máy quét và ca
 *      người gõ tay "ao-den-m" cho SKU "AO-DEN-M".
 *   2. Chỉ khi chưa ra VÀ mã có chữ cái (mã toàn số không có hoa / thường) mới dò không phân biệt hoa thường —
 *      cho SKU viết lẫn lộn kiểu "Ao-Den-m".
 * Một mã có thể là mã vạch của món này và SKU của món khác → trả hết, màn bán hỏi thu ngân chọn.
 * `inactive` = số món khớp mã nhưng đang tắt bán, để màn bán nói đúng lý do (R14).
 */
export async function lookupPosCode(ownerId: string, code: string): Promise<{ matches: PosProductView[]; inactive: number }> {
  const select = { ...POS_PRODUCT_SELECT, isActive: true } satisfies Prisma.ProductSelect;
  const find = (where: Prisma.ProductWhereInput) =>
    prisma.product.findMany({ where: { userId: ownerId, ...where }, orderBy: [{ productName: "asc" }, { id: "asc" }], take: 10, select });
  const forms = [...new Set([code, code.toUpperCase(), code.toLowerCase()])];
  let rows = await find({ OR: [{ barcode: { in: forms } }, { skuCode: { in: forms } }] });
  if (rows.length === 0 && /[^\d\s\-_.]/.test(code)) {
    rows = await find({
      OR: [
        { barcode: { equals: code, mode: "insensitive" } },
        { skuCode: { equals: code, mode: "insensitive" } },
      ],
    });
  }
  return {
    matches: rows.filter((r) => r.isActive).map(productView),
    inactive: rows.filter((r) => !r.isActive).length,
  };
}

/**
 * Các món ĐANG BÁN theo id — để "Sao chép thành hóa đơn mới" nạp lại giỏ với giá + tồn hiện tại.
 * Món đã xóa / tắt bán không có trong kết quả (nơi gọi báo cho thu ngân biết món nào bị bỏ).
 */
export async function getPosProductsByIds(ownerId: string, ids: readonly string[]): Promise<PosProductView[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.product.findMany({
    where: { userId: ownerId, id: { in: [...ids] }, isActive: true },
    select: POS_PRODUCT_SELECT,
  });
  return rows.map(productView);
}

/** Shop đã có ít nhất một sản phẩm đang bán chưa — màn bán dùng để hiện lời mời thêm hàng thay cho lưới trống. */
export async function hasPosProducts(ownerId: string): Promise<boolean> {
  const one = await prisma.product.findFirst({ where: { userId: ownerId, isActive: true }, select: { id: true } });
  return one !== null;
}

/** Tài khoản nhận chuyển khoản của quầy, hoặc null khi chủ shop chưa cài. */
export async function getPosBank(ownerId: string): Promise<PosBank | null> {
  const row = await prisma.posSetting.findUnique({
    where: { ownerId },
    select: { bankBin: true, bankAccountNumber: true, bankAccountName: true },
  });
  if (!row?.bankBin || !row.bankAccountNumber || !row.bankAccountName) return null;
  return { bankBin: row.bankBin, bankAccountNumber: row.bankAccountNumber, bankAccountName: row.bankAccountName };
}

/** Đầu phiếu thanh toán của quầy (mọi trường có thể trống). */
export async function getPosStore(ownerId: string): Promise<PosStore> {
  const row = await prisma.posSetting.findUnique({
    where: { ownerId },
    select: { storeName: true, storeAddress: true, storePhone: true },
  });
  return { name: row?.storeName ?? null, address: row?.storeAddress ?? null, phone: row?.storePhone ?? null };
}

export async function savePosStore(ownerId: string, actorId: string, store: PosStore): Promise<PosStore> {
  const data = { storeName: store.name, storeAddress: store.address, storePhone: store.phone, updatedById: actorId };
  await prisma.posSetting.upsert({ where: { ownerId }, create: { ownerId, ...data }, update: data });
  return store;
}

/** Lưu (hoặc gỡ, khi `bank` = null) tài khoản nhận chuyển khoản. */
export async function savePosBank(ownerId: string, actorId: string, bank: PosBank | null): Promise<PosBank | null> {
  const data = {
    bankBin: bank?.bankBin ?? null,
    bankAccountNumber: bank?.bankAccountNumber ?? null,
    bankAccountName: bank?.bankAccountName ?? null,
    updatedById: actorId,
  };
  await prisma.posSetting.upsert({ where: { ownerId }, create: { ownerId, ...data }, update: data });
  return bank;
}
