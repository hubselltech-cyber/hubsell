// ============================================================
// DANH SÁCH ĐƠN — bộ lọc dùng chung + lấy trang "đơn thường" theo TỪNG GIAN (25/11/2026)
//
// Vì sao có tệp này (docs/DONG-BO-GIAI-DOAN-3.md mục 8.9–8.10):
//   Câu cũ của GET /api/orders lọc gian qua quan hệ `channel: { userId }` rồi
//   `ORDER BY createdAt DESC LIMIT 20`. Postgres không biết shop có bao nhiêu đơn
//   (ước 3.133 dòng cho MỌI shop) nên chọn đi lùi chỉ mục "Order_createdAt_idx" của
//   CẢ BẢNG (mọi shop) và lọc dần cho tới khi đủ 20 dòng. Shop càng ít đơn mới thì
//   càng phải lội qua đơn của shop khác; shop nhỏ gần như quét hết bảng.
//   Đo prod 25/11/2026 (pg_stat_statements từ 12/10): 2.339 lượt, 232 MB đọc đĩa /
//   lượt, TB 14,2 giây, lâu nhất 110 giây — góp phần làm cạn Disk IO của Supabase.
//
// Cách mới: với MỖI gian trong phạm vi, lấy (skip + take) đơn mới nhất qua chỉ mục
//   "Order_channelId_createdAt_idx" (LATERAL), rồi trộn và cắt trang ngay trong
//   database. Kế hoạch chạy không phụ thuộc thống kê; số dòng chạm = số gian ×
//   (skip + take). Đo prod cùng lúc đĩa đang bị bóp: shop 4 gian 62 ms / 129 trang đệm.
//
// Bộ lọc viết HAI lần (mảnh `where` Prisma cho các câu đếm + mảnh SQL cho câu trên),
// cả hai dựng từ CÙNG một OrderListFilters. Test db so id hai đường trên mọi tổ hợp
// lọc (order-list-db.test.ts) — sửa một bên phải sửa bên kia.
// ============================================================

import { Carrier, Prisma, ReturnStatus, ShippingStatus } from "@prisma/client";
import type { ChannelScope } from "../lib/channel-filter";
import { prisma } from "../lib/prisma";
import { readSwitch } from "../lib/runtime-switches";
import { orderIdsByReturnCode } from "./order-return-codes";
import { EXPRESS_KEYWORDS, expressShippingWhere, notExpressShippingWhere } from "./shipping";

/** Trạng thái còn nằm trong tay shop — đơn hỏa tốc ở các trạng thái này được ghim đầu bảng. */
export const PINNED_STATUSES = [ShippingStatus.PENDING, ShippingStatus.PROCESSED];

export interface OrderListFilters {
  shippingStatus: ShippingStatus | null;
  /** Chỉ đơn khách đang xin hủy chờ shop quyết. */
  cancelRequested: boolean;
  /** "EXPRESS" = nhóm hỏa tốc mọi sàn (so tên hãng nguyên văn). */
  carrier: "EXPRESS" | Carrier | null;
  /** Bộ lọc con của tab Đã xử lý: chưa in / đã in chưa gói / đã đóng gói. */
  printed: "yes" | "no" | "packed" | null;
  orderType: "single" | "multi" | null;
  /**
   * Loại đơn theo hàng đặt trước (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9):
   * "yes" = đơn có hàng đặt trước, "no" = hàng thường. Đọc cột Order.isPreOrder (lib/pre-order.ts).
   */
  preOrder: "yes" | "no" | null;
  returnStatus: ReturnStatus | null;
  search: string;
  /**
   * Đơn trúng MÃ YÊU CẦU HOÀN của ô tìm (resolveReturnCodeSearch). Có thì lọc theo id, THAY cho cụm "có
   * chứa" của `search`; bỏ trống = tìm như thường.
   */
  searchOrderIds?: string[];
}

/**
 * Thứ tự của nhóm "đơn thường" trên bảng (01/12/2026, docs/CHUAN-BI-HANG-THEO-ME.md mục 9) — phiếu in
 * ra theo đúng thứ tự bảng nên đây cũng là thứ tự in.
 *   newest = mới nhất trước (mặc định, như trước giờ)
 *   oldest = cũ nhất trước
 *   sku    = đơn 1 dòng hàng trước, cùng SKU + cùng số lượng liền nhau; rồi đơn nhiều dòng, giống hệt
 *            nhau (mọi SKU + số lượng) liền nhau; trong một nhóm thì đơn cũ trước
 */
export type OrderListSort = "newest" | "oldest" | "sku";

/**
 * Chỉ hai tab còn trong tay shop mới được đổi thứ tự. Tập đơn của hai tab này nhỏ và có chỉ mục một
 * phần riêng ("Order_auto_arrange_pending_idx", "Order_processed_created_idx"); ở các tab khác "cũ
 * nhất trước" phải lội hết lịch sử của gian, "theo SKU" phải đọc dòng hàng của mọi đơn.
 */
export const SORTABLE_STATUSES: ShippingStatus[] = [ShippingStatus.PENDING, ShippingStatus.PROCESSED];

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Đọc ?sort= của màn Đơn hàng; giá trị lạ hoặc tab không cho sắp xếp thì về mặc định. */
export function parseOrderListSort(query: Record<string, unknown>, f: OrderListFilters): OrderListSort {
  const sort = str(query.sort);
  if (sort !== "oldest" && sort !== "sku") return "newest";
  return f.shippingStatus && SORTABLE_STATUSES.includes(f.shippingStatus) ? sort : "newest";
}

/** Đọc bộ lọc của màn Đơn hàng từ query; giá trị lạ thì coi như không lọc. */
export function parseOrderListFilters(query: Record<string, unknown>): OrderListFilters {
  const shippingStatus = str(query.shippingStatus);
  const carrier = str(query.carrier);
  const printed = str(query.printed);
  const orderType = str(query.orderType);
  const preOrder = str(query.preOrder);
  const returnStatus = str(query.returnStatus);
  return {
    shippingStatus: (Object.values(ShippingStatus) as string[]).includes(shippingStatus)
      ? (shippingStatus as ShippingStatus)
      : null,
    cancelRequested: query.cancelRequested === "1" || query.cancelRequested === "true",
    carrier:
      carrier === "EXPRESS"
        ? "EXPRESS"
        : (Object.values(Carrier) as string[]).includes(carrier)
          ? (carrier as Carrier)
          : null,
    printed: printed === "yes" || printed === "no" || printed === "packed" ? printed : null,
    orderType: orderType === "single" || orderType === "multi" ? orderType : null,
    preOrder: preOrder === "yes" || preOrder === "no" ? preOrder : null,
    returnStatus: (Object.values(ReturnStatus) as string[]).includes(returnStatus)
      ? (returnStatus as ReturnStatus)
      : null,
    search: str(query.search).trim(),
  };
}

/**
 * Ô tìm nhận cả mã yêu cầu Trả hàng / Hoàn tiền của sàn (16/12/2026, docs/TIM-MA-YEU-CAU-HOAN-KHAO-SAT.md).
 * Phải gọi TRƯỚC khi dựng bộ lọc ở mọi đường dùng chung bộ lọc này (danh sách, thống kê bốc hàng, làm hàng
 * loạt theo bộ lọc) — sót một đường thì bảng hiện 1 đơn mà nút làm hàng loạt ra số khác.
 */
export async function resolveReturnCodeSearch(scope: ChannelScope, f: OrderListFilters): Promise<OrderListFilters> {
  const ids = await orderIdsByReturnCode(scopeChannelsSql(scope), f.search);
  return ids ? { ...f, searchOrderIds: ids } : f;
}

/** Số điện thoại trong ô tìm: bỏ dấu cách / chấm / gạch để "0901 234 567" khớp "0901234567". */
function phoneNeedle(search: string): string {
  return search.replace(/[\s.-]/g, "");
}

/**
 * Mảnh `where` Prisma của màn Đơn hàng — dùng cho danh sách, các câu đếm tab và
 * GET /stats để mọi nơi cùng phạm vi.
 */
export function orderListWhere(scope: ChannelScope, f: OrderListFilters): Prisma.OrderWhereInput {
  return {
    channel: scope,
    ...(f.shippingStatus ? { shippingStatus: f.shippingStatus } : {}),
    ...(f.cancelRequested ? { cancelRequestedAt: { not: null } } : {}),
    // "EXPRESS" = nhóm HỎA TỐC mọi sàn (anh Trung 08/09): lọc theo tên hãng
    // nguyên văn qua expressShippingWhere — cùng luật với badge ⚡ và ghim đầu bảng.
    // Bọc trong AND: mảnh hỏa tốc và mảnh ô tìm bên dưới đều là { OR: [...] } — trải thẳng hai mảnh vào
    // cùng một object thì khóa OR của ô tìm đè mất lọc hỏa tốc (lỗi có từ trước, test db bắt 19/12/2026).
    ...(f.carrier === "EXPRESS" ? { AND: [expressShippingWhere()] } : f.carrier ? { carrier: f.carrier } : {}),
    // 01/11/2026 thêm nấc "packed" (Đã đóng gói — quét sau in): "yes" nay là
    // ĐÃ IN NHƯNG CHƯA ĐÓNG GÓI để ba chip con nối nhau thành dây chuyền
    // Chưa in → Đã in → Đã đóng gói; seller không dùng bước quét thì
    // packingDoneAt luôn null, chip "Đã in" vẫn như trước.
    // 02/12/2026: "no" cũng đòi CHƯA ĐÓNG GÓI. Quét đóng gói vẫn ghi cho đơn chưa có dấu đã in (chỉ cảnh
    // báo NOT_PRINTED — khách in vận đơn ngoài Hubsell), nên trước đó đơn đã gói vẫn nằm ở chip "Chưa in"
    // và ba chip chồng nhau. Nay ba chip chia tab Đã xử lý thành ba nhóm rời nhau, cộng lại đủ cả tab.
    ...(f.printed === "yes"
      ? { labelPrintedAt: { not: null }, packingDoneAt: null }
      : f.printed === "no"
        ? { labelPrintedAt: null, packingDoneAt: null }
        : f.printed === "packed"
          ? { packingDoneAt: { not: null } }
          : {}),
    // Đơn cũ chưa ghi chi tiết dòng hàng có itemCount = 0, cố ý KHÔNG rơi vào
    // nhóm nào — không biết đơn gồm mấy mặt hàng thì đừng đoán bừa cho kho.
    ...(f.orderType === "single" ? { itemCount: 1 } : f.orderType === "multi" ? { itemCount: { gt: 1 } } : {}),
    ...(f.preOrder ? { isPreOrder: f.preOrder === "yes" } : {}),
    ...(f.returnStatus ? { returnStatus: f.returnStatus } : {}),
    // Ô tìm kiếm đa năng: gõ gì cũng ra — mã đơn, tên khách, số điện thoại
    // hoặc mã vận đơn (chiều đi lẫn chiều hoàn — kho gõ vài số cuối trên tem hoàn cũng ra, 04/10).
    // Trúng mã yêu cầu hoàn thì lọc thẳng theo id đơn (resolveReturnCodeSearch).
    ...(f.searchOrderIds
      ? { id: { in: f.searchOrderIds } }
      : f.search
      ? {
          OR: [
            { orderCode: { contains: f.search, mode: "insensitive" as const } },
            { customerName: { contains: f.search, mode: "insensitive" as const } },
            { customerPhone: { contains: phoneNeedle(f.search) } },
            { trackingCode: { contains: f.search, mode: "insensitive" as const } },
            { returnTrackingCode: { contains: f.search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
}

/**
 * Mẫu LIKE "có chứa" giống hệt cách Prisma dịch `contains`: bọc %…% và KHÔNG thoát % _ \
 * (kiểm bằng test db 25/11/2026: gõ "100%" thì Prisma khớp mọi chuỗi có "100"). Giữ y như vậy để
 * danh sách và các câu đếm tab — vẫn đi đường Prisma — không lệch nhau.
 */
function containsPattern(needle: string): string {
  return `%${needle}%`;
}

/** Tên hãng có chứa một từ khóa hỏa tốc — bản SQL của expressShippingWhere(). Tên NULL thì ra NULL. */
export function expressSql(o: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    EXPRESS_KEYWORDS.map((k) => Prisma.sql`${o}."shippingCarrierName" ILIKE ${containsPattern(k)}`),
    " OR "
  )})`;
}

/** Phần bù tường minh (tên hãng NULL vẫn tính là không hỏa tốc) — bản SQL của notExpressShippingWhere(). */
function notExpressSql(o: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${o}."shippingCarrierName" IS NULL OR (${Prisma.join(
    EXPRESS_KEYWORDS.map((k) => Prisma.sql`NOT ${o}."shippingCarrierName" ILIKE ${containsPattern(k)}`),
    " AND "
  )}))`;
}

/** Bản SQL của orderListWhere() — KHÔNG gồm phạm vi gian (câu gọi tự nối theo "channelId"). */
export function orderListFilterSql(
  f: OrderListFilters,
  alias = "o",
  opts: { inlineStatus?: boolean } = {}
): Prisma.Sql {
  const o = Prisma.raw(alias);
  const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (f.shippingStatus && opts.inlineStatus) {
    // Viết thẳng hằng trạng thái vào câu lệnh (không qua tham số) để Postgres luôn chứng minh được câu
    // khớp vị từ của chỉ mục một phần theo trạng thái. Chỉ nhận giá trị có trong enum — không phải chuỗi
    // người dùng gõ.
    if (!(Object.values(ShippingStatus) as string[]).includes(f.shippingStatus)) {
      throw new Error(`Trạng thái vận chuyển lạ: ${f.shippingStatus}`);
    }
    conds.push(Prisma.sql`${o}."shippingStatus" = ${Prisma.raw(`'${f.shippingStatus}'`)}`);
  } else if (f.shippingStatus) {
    conds.push(Prisma.sql`${o}."shippingStatus" = ${f.shippingStatus}::"ShippingStatus"`);
  }
  if (f.cancelRequested) conds.push(Prisma.sql`${o}."cancelRequestedAt" IS NOT NULL`);
  if (f.carrier === "EXPRESS") conds.push(expressSql(o));
  else if (f.carrier) conds.push(Prisma.sql`${o}."carrier" = ${f.carrier}::"Carrier"`);
  if (f.printed === "yes") conds.push(Prisma.sql`${o}."labelPrintedAt" IS NOT NULL AND ${o}."packingDoneAt" IS NULL`);
  else if (f.printed === "no") conds.push(Prisma.sql`${o}."labelPrintedAt" IS NULL AND ${o}."packingDoneAt" IS NULL`);
  else if (f.printed === "packed") conds.push(Prisma.sql`${o}."packingDoneAt" IS NOT NULL`);
  if (f.orderType === "single") conds.push(Prisma.sql`${o}."itemCount" = 1`);
  else if (f.orderType === "multi") conds.push(Prisma.sql`${o}."itemCount" > 1`);
  // Viết thẳng vào câu lệnh (không qua tham số) để kế hoạch chung vẫn khớp vị từ của chỉ mục một phần
  // "Order_pre_order_idx" (channelId, createdAt) WHERE "isPreOrder" — đơn đặt trước là phần hiếm của
  // một cột lệch, qua tham số thì Postgres bỏ chỉ mục (bẫy 18/12, lib/value-plan.ts).
  if (f.preOrder === "yes") conds.push(Prisma.sql`${o}."isPreOrder"`);
  else if (f.preOrder === "no") conds.push(Prisma.sql`NOT ${o}."isPreOrder"`);
  if (f.returnStatus) conds.push(Prisma.sql`${o}."returnStatus" = ${f.returnStatus}::"ReturnStatus"`);
  if (f.searchOrderIds) {
    conds.push(Prisma.sql`${o}."id" = ANY(${f.searchOrderIds}::text[])`);
  } else if (f.search) {
    const p = containsPattern(f.search);
    conds.push(Prisma.sql`(
      ${o}."orderCode" ILIKE ${p}
      OR ${o}."customerName" ILIKE ${p}
      OR ${o}."customerPhone" LIKE ${containsPattern(phoneNeedle(f.search))}
      OR ${o}."trackingCode" ILIKE ${p}
      OR ${o}."returnTrackingCode" ILIKE ${p}
    )`);
  }
  return Prisma.join(conds, " AND ");
}

/**
 * Đơn GHIM đầu bảng: khách đang xin hủy (mọi tab) hoặc hỏa tốc còn trong tay shop.
 * Trả mảnh `where` Prisma đã gộp bộ lọc chung.
 */
export function pinnedOrderWhere(where: Prisma.OrderWhereInput): Prisma.OrderWhereInput {
  return {
    AND: [
      where,
      {
        OR: [
          { cancelRequestedAt: { not: null } },
          { AND: [{ shippingStatus: { in: PINNED_STATUSES } }, expressShippingWhere()] },
        ],
      },
    ],
  };
}

/** Phần bù của nhóm ghim: không xin hủy VÀ (đã bàn giao trở đi hoặc không hỏa tốc, kể cả chưa có tên hãng). */
export function restOrderWhere(where: Prisma.OrderWhereInput): Prisma.OrderWhereInput {
  return {
    AND: [
      where,
      { cancelRequestedAt: null },
      { OR: [{ shippingStatus: { notIn: PINNED_STATUSES } }, notExpressShippingWhere()] },
    ],
  };
}

/** Bản SQL của điều kiện riêng nhóm "đơn thường" trong restOrderWhere(). */
function restOrderSql(alias = "o"): Prisma.Sql {
  const o = Prisma.raw(alias);
  return Prisma.sql`${o}."cancelRequestedAt" IS NULL AND (
    ${o}."shippingStatus" NOT IN (${Prisma.join(PINNED_STATUSES.map((s) => Prisma.sql`${s}::"ShippingStatus"`))})
    OR ${notExpressSql(o)}
  )`;
}

/** Các gian trong tầm nhìn — bản SQL của ChannelScope (chủ shop, gian được phân công, lọc theo sàn). */
export function scopeChannelsSql(scope: ChannelScope): Prisma.Sql {
  const conds: Prisma.Sql[] = [Prisma.sql`c."userId" = ${scope.userId}`];
  if (typeof scope.id === "string") conds.push(Prisma.sql`c."id" = ${scope.id}`);
  else if (scope.id) conds.push(Prisma.sql`c."id" = ANY(${scope.id.in}::text[])`);
  if (scope.channelName) conds.push(Prisma.sql`c."channelName" = ${scope.channelName}::"ChannelName"`);
  return Prisma.sql`SELECT c."id" FROM "Channel" c WHERE ${Prisma.join(conds, " AND ")}`;
}

/**
 * Id của một trang "đơn thường" (không ghim), mới nhất trước, đã bỏ `skip` dòng đầu.
 *
 * Mỗi gian tự lấy (skip + take) đơn mới nhất qua "Order_channelId_createdAt_idx" rồi database trộn
 * và cắt trang — tiến trình web chỉ nhận đúng `take` id. Thứ tự: ngày sàn giảm dần, trùng giây thì
 * theo id giảm dần (bản cũ không có luật trùng giây nên hai trang liền nhau có thể lặp / sót đơn).
 *
 * Trang sâu vẫn tốn theo skip (số gian × (skip + take) dòng chỉ mục), nhưng luôn nằm trong đơn của
 * chính shop, không bao giờ lan sang đơn shop khác.
 */
export async function restOrderIdsPage(
  scope: ChannelScope,
  f: OrderListFilters,
  skip: number,
  take: number,
  sort: OrderListSort = "newest"
): Promise<string[]> {
  const s = Math.max(0, Math.floor(skip));
  const t = Math.max(0, Math.floor(take));
  if (t === 0) return [];
  // Rào thứ hai (route đã lọc qua parseOrderListSort): tab không cho sắp xếp thì luôn về mặc định.
  const effective: OrderListSort =
    f.shippingStatus && SORTABLE_STATUSES.includes(f.shippingStatus) ? sort : "newest";
  if (effective === "oldest") return restOrderIdsOldest(scope, f, s, t);
  if (effective === "sku") return restOrderIdsBySku(scope, f, s, t);
  // Hai tab có chỉ mục một phần theo trạng thái: viết thẳng hằng trạng thái để câu mặc định cũng dùng
  // được chỉ mục đó. Qua tham số ($n::"ShippingStatus") Postgres không chứng minh được câu khớp vị từ
  // chỉ mục — đo local 01/12/2026 (gian 326.000 đơn, 13.000 đơn / tab): 11.722 trang đệm, ~300 ms / lượt.
  const inlineStatus = Boolean(f.shippingStatus && SORTABLE_STATUSES.includes(f.shippingStatus));
  const rows = await prisma.$queryRaw<{ id: string }[]>(restOrderNewestSql(scope, f, s, t, inlineStatus));
  return rows.map((r) => r.id);
}

/** Câu lấy trang "mới nhất trước" — tách hàm để scripts/plan-fence.ts đo đúng câu của mã thật. */
export function restOrderNewestSql(
  scope: ChannelScope,
  f: OrderListFilters,
  s: number,
  t: number,
  inlineStatus: boolean
): Prisma.Sql {
  return Prisma.sql`
    SELECT t."id"
    FROM (${scopeChannelsSql(scope)}) ch
    CROSS JOIN LATERAL (
      SELECT o."id", o."createdAt"
      FROM "Order" o
      WHERE o."channelId" = ch."id"
        AND ${orderListFilterSql(f, "o", { inlineStatus })}
        AND ${restOrderSql("o")}
      ORDER BY o."createdAt" DESC, o."id" DESC
      LIMIT ${s + t}::int
    ) t
    ORDER BY t."createdAt" DESC, t."id" DESC
    OFFSET ${s}::int
    LIMIT ${t}::int
  `;
}

/**
 * "Cũ nhất trước" — cùng khuôn theo từng gian như câu mặc định, đảo chiều. Chỉ chạy ở hai tab trong
 * SORTABLE_STATUSES: đơn cũ nhất của gian gần như luôn đã giao xong, nên không có chỉ mục một phần theo
 * trạng thái thì câu này phải đi hết lịch sử của gian mới gặp đơn đầu tiên khớp.
 */
async function restOrderIdsOldest(scope: ChannelScope, f: OrderListFilters, s: number, t: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT t."id"
    FROM (${scopeChannelsSql(scope)}) ch
    CROSS JOIN LATERAL (
      SELECT o."id", o."createdAt"
      FROM "Order" o
      WHERE o."channelId" = ch."id"
        AND ${orderListFilterSql(f, "o", { inlineStatus: true })}
        AND ${restOrderSql("o")}
      ORDER BY o."createdAt" ASC, o."id" ASC
      LIMIT ${s + t}::int
    ) t
    ORDER BY t."createdAt" ASC, t."id" ASC
    OFFSET ${s}::int
    LIMIT ${t}::int
  `);
  return rows.map((r) => r.id);
}

/**
 * "Theo SKU" — xếp để kho nhặt một lượt cho nhiều đơn giống nhau.
 *
 * Mỗi đơn có một "chữ ký" = mọi dòng hàng (SKU sàn + số lượng) đã xếp theo SKU rồi nối lại; hai đơn cùng
 * chữ ký là hai đơn giống hệt nhau, không phụ thuộc sàn ghi dòng nào trước. Thứ tự:
 *   1) đơn 1 dòng hàng, theo SKU rồi số lượng  2) đơn nhiều dòng, theo chữ ký (SKU nhỏ nhất trước)
 *   3) đơn chưa có dòng hàng nào; trong cùng một chữ ký thì đơn cũ trước.
 * So chuỗi theo byte (COLLATE "C") để thứ tự không đổi theo cấu hình ngôn ngữ của máy chủ database.
 *
 * Phải đọc dòng hàng của MỌI đơn khớp bộ lọc mới xếp được (không cắt sớm theo trang như hai kiểu theo
 * thời gian) → chi phí = số đơn đang ở tab × một lượt tra "OrderItem_orderId_idx". Vì vậy chỉ mở ở hai
 * tab trong SORTABLE_STATUSES, nơi tập đơn là hàng còn trong tay shop.
 * Ký tự ngăn dùng chr() — Prisma raw làm mất gạch chéo ngược trong chuỗi E'…'.
 */
async function restOrderIdsBySku(scope: ChannelScope, f: OrderListFilters, s: number, t: number): Promise<string[]> {
  return orderIdsBySku(scope, f, s, t, "rest");
}

/**
 * Hai trạng thái ghim viết THẲNG vào câu lệnh (hằng của enum, không phải chữ người dùng gõ). Qua tham số thì kế
 * hoạch chung của Postgres không biết câu chỉ hỏi tập "đơn còn trong tay shop" (0,8 % bảng đơn, đo 28/12/2026).
 */
const PINNED_STATUS_LITERALS = Prisma.raw(PINNED_STATUSES.map((s) => `'${s}'`).join(", "));

/** Bản SQL của điều kiện riêng nhóm GHIM trong pinnedOrderWhere(). */
function pinnedOrderSql(alias = "o"): Prisma.Sql {
  const o = Prisma.raw(alias);
  return Prisma.sql`(
    ${o}."cancelRequestedAt" IS NOT NULL
    OR (
      ${o}."shippingStatus" IN (${PINNED_STATUS_LITERALS})
      AND ${expressSql(o)}
    )
  )`;
}

// ============================================================
// NHÓM GHIM ĐI THEO VIỆC ĐANG MỞ (28/12/2026, lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)
//
// Đường Prisma cũ gửi `cancelRequestedAt IS NOT NULL OR (trạng thái IN ($1, $2) AND tên hãng ILIKE …)`. Với một
// chữ OR như vậy Postgres không dùng được chỉ mục nào cho riêng từng vế, nên đi HẾT đơn của shop rồi mới lọc —
// đo production 28/12: 7,9 giây và 94 MB đọc đĩa mỗi lượt, chạy hai lần mỗi lần mở màn (đếm + lấy trang).
//
// Cách mới: hai nhánh RỜI NHAU, mỗi nhánh hỏi đúng một tập nhỏ có chỉ mục riêng:
//   A. đơn khách đang xin hủy            → "Order_cancel_request_pending_idx"
//   B. đơn Chờ xử lý / Đã xử lý hỏa tốc  → đầu chỉ mục "Order_list_cells_idx" (gian, trạng thái)
// Nhánh B loại đơn xin hủy để không đếm đôi. Mọi dòng của A đứng trước mọi dòng của B theo đúng thứ tự cũ (đơn
// xin hủy luôn có "cancelRequestedAt", xếp NULLS LAST), nên gộp hai nhánh rồi xếp bằng cùng ORDER BY là đủ.
// Test db so số đếm và từng id với đường Prisma trên mọi bộ lọc (order-list-db.test.ts).
// ============================================================

/** Cột cần để xếp trang nhóm ghim. */
const PINNED_SORT_COLS = Prisma.sql`o."id", o."createdAt", o."cancelRequestDueAt", o."cancelRequestedAt"`;

/** Các nhánh của nhóm ghim với bộ lọc `f`. Nhánh B bỏ hẳn khi bộ lọc đã loại nó (tab ngoài hai trạng thái ghim, lọc "xin hủy"). */
function pinnedBranchesSql(scope: ChannelScope, f: OrderListFilters, cols: Prisma.Sql): Prisma.Sql[] {
  const filter = orderListFilterSql(f, "o", { inlineStatus: true });
  const base = Prisma.sql`SELECT ${cols} FROM "Order" o WHERE o."channelId" IN (${scopeChannelsSql(scope)}) AND ${filter}`;
  const branches = [Prisma.sql`${base} AND o."cancelRequestedAt" IS NOT NULL`];
  const expressPossible = !f.cancelRequested && (!f.shippingStatus || (PINNED_STATUSES as ShippingStatus[]).includes(f.shippingStatus));
  if (expressPossible) {
    branches.push(Prisma.sql`${base}
      AND o."cancelRequestedAt" IS NULL
      AND o."shippingStatus" IN (${PINNED_STATUS_LITERALS})
      AND ${expressSql(Prisma.raw("o"))}`);
  }
  return branches;
}

/** Câu đếm nhóm ghim — tách hàm để scripts/plan-fence.ts đo đúng câu của mã thật. */
export function pinnedOrderCountSql(scope: ChannelScope, f: OrderListFilters): Prisma.Sql {
  const parts = pinnedBranchesSql(scope, f, Prisma.sql`1`).map((b) => Prisma.sql`(SELECT count(*) FROM (${b}) b)`);
  return Prisma.sql`SELECT (${Prisma.join(parts, " + ")})::int AS "n"`;
}

/** Số đơn ghim khớp bộ lọc — cùng tập với `prisma.order.count({ where: pinnedOrderWhere(...) })`. */
export async function pinnedOrderCount(scope: ChannelScope, f: OrderListFilters): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>(pinnedOrderCountSql(scope, f));
  return Number(rows[0]?.n ?? 0);
}

/** Câu lấy id một trang nhóm ghim (đơn xin hủy trước theo hạn trả lời, rồi hỏa tốc theo thời gian). */
export function pinnedOrderIdsSql(scope: ChannelScope, f: OrderListFilters, s: number, t: number, oldestFirst: boolean): Prisma.Sql {
  const dir = Prisma.raw(oldestFirst ? "ASC" : "DESC");
  return Prisma.sql`
    SELECT u."id"
    FROM (${Prisma.join(pinnedBranchesSql(scope, f, PINNED_SORT_COLS), " UNION ALL ")}) u
    ORDER BY u."cancelRequestDueAt" ASC NULLS LAST, u."cancelRequestedAt" ASC NULLS LAST, u."createdAt" ${dir}, u."id" ${dir}
    OFFSET ${s}::int
    LIMIT ${t}::int
  `;
}

/**
 * Id một trang nhóm ghim khi bảng xếp theo thời gian ("mới nhất" / "cũ nhất") — cùng thứ tự với đường Prisma cũ.
 * Bảng xếp "theo SKU" đi pinnedOrderIdsBySku.
 */
export async function pinnedOrderIdsPage(
  scope: ChannelScope,
  f: OrderListFilters,
  skip: number,
  take: number,
  sort: OrderListSort = "newest"
): Promise<string[]> {
  const s = Math.max(0, Math.floor(skip));
  const t = Math.max(0, Math.floor(take));
  if (t === 0) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>(pinnedOrderIdsSql(scope, f, s, t, sort === "oldest"));
  return rows.map((r) => r.id);
}

/**
 * Nhóm ghim của màn Đơn hàng đi đường nào — công tắc ORDER_LIST_PINNED_MODE (đổi được lúc đang chạy):
 *   (trống) / legacy = đường Prisma cũ · shadow = vẫn trả theo đường cũ, chạy thêm đường mới ở một phần lượt để so
 *   (services/order-list-shadow.ts) · sql = đường mới.
 */
export type PinnedMode = "legacy" | "shadow" | "sql";
export function orderListPinnedMode(env: NodeJS.ProcessEnv = process.env): PinnedMode {
  const v = readSwitch("ORDER_LIST_PINNED_MODE", env).trim().toLowerCase();
  return v === "sql" || v === "shadow" ? v : "legacy";
}

/**
 * Id một trang của nhóm GHIM khi bảng đang xếp "theo SKU": đơn khách xin hủy vẫn đứng trên cùng (hạn gần
 * nhất trước, như mặc định), rồi tới đơn hỏa tốc xếp theo đúng luật SKU của nhóm đơn thường — shop bán
 * nhiều hỏa tốc chọn "Theo SKU" thì cả khối hỏa tốc cũng phải gom theo SKU. Chỉ gọi ở tab cho sắp xếp.
 */
export async function pinnedOrderIdsBySku(
  scope: ChannelScope,
  f: OrderListFilters,
  skip: number,
  take: number
): Promise<string[]> {
  const s = Math.max(0, Math.floor(skip));
  const t = Math.max(0, Math.floor(take));
  if (t === 0) return [];
  return orderIdsBySku(scope, f, s, t, "pinned");
}

async function orderIdsBySku(
  scope: ChannelScope,
  f: OrderListFilters,
  s: number,
  t: number,
  group: "rest" | "pinned"
): Promise<string[]> {
  const inlineStatus = Boolean(f.shippingStatus && SORTABLE_STATUSES.includes(f.shippingStatus));
  const groupSql = group === "pinned" ? pinnedOrderSql("o") : restOrderSql("o");
  // Nhóm ghim: đơn xin hủy trước, theo hạn trả lời. Nhóm thường không có đơn xin hủy nên ba khóa này
  // bằng nhau ở mọi dòng.
  const cancelFirst =
    group === "pinned"
      ? Prisma.sql`(o."cancelRequestedAt" IS NULL), o."cancelRequestDueAt" ASC NULLS LAST, o."cancelRequestedAt" ASC NULLS LAST,`
      : Prisma.empty;
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT o."id"
    FROM (${scopeChannelsSql(scope)}) ch
    JOIN "Order" o ON o."channelId" = ch."id"
    CROSS JOIN LATERAL (
      SELECT
        count(*) AS n,
        string_agg(
          i."channelSku" || chr(31) || lpad(i."quantity"::text, 9, '0'),
          chr(30)
          ORDER BY i."channelSku" COLLATE "C", i."quantity", i."id"
        ) AS sig
      FROM "OrderItem" i
      WHERE i."orderId" = o."id"
    ) k
    WHERE ${orderListFilterSql(f, "o", { inlineStatus })}
      AND ${groupSql}
    ORDER BY
      ${cancelFirst}
      CASE WHEN k.n = 1 THEN 0 WHEN k.n > 1 THEN 1 ELSE 2 END,
      k.sig COLLATE "C",
      o."createdAt" ASC,
      o."id" ASC
    OFFSET ${s}::int
    LIMIT ${t}::int
  `);
  return rows.map((r) => r.id);
}
