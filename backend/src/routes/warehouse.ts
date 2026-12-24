import { Router } from "express";
import { ChannelName, Prisma, ReturnStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { channelScope } from "../lib/channel-filter";
import { shipStockTx } from "../integrations/order-stock";
import { parseDateRange } from "../lib/date-range";
import { complaintDueOf, complaintDueView } from "../lib/return-complaint-due";
import { loadComplaintDueSoon } from "../lib/return-complaint-due-sql";
import { withValuePlan } from "../lib/value-plan";
import { attachItemImages } from "../services/item-images";
import { scopeChannelsSql } from "../services/order-list";
import { orderIdsByReturnCode } from "../services/order-return-codes";
import {
  BULK_DAMAGED_FROM,
  BULK_RECEIVE_FROM,
  RETURN_BULK_MAX,
  appendReturnNote,
  parseBulkIds,
} from "../lib/return-bulk";
import {
  RETURN_SHIPPING_FILTERS,
  returnShippingFilterOf,
  returnShippingOf,
  returnShippingWhere,
  type ReturnShippingFilter,
} from "../lib/return-shipping";
import {
  countReturnCarriers,
  matchesReturnCarrier,
  parseReturnCarrier,
  returnCarrierWhere,
  effectiveReturnCarrier,
  returnLegCarrierWhere,
  type ReturnLegSource,
} from "../lib/return-carrier";
import { RETURN_LEG_BATCH_MAX, getReturnLegForOrders } from "../services/order-tracking";
import { isShopeeConfigured } from "../integrations/shopee/config";
import { syncShopeeOrders } from "../integrations/shopee/service";
import {
  syncShopeeReturns,
  type SyncShopeeReturnsResult,
} from "../integrations/shopee/returns-sync";
import {
  syncLazadaReturns,
  type SyncLazadaReturnsResult,
} from "../integrations/lazada/returns-sync";
import { isLazadaConfigured } from "../integrations/lazada/config";
import { syncLazadaOrders } from "../integrations/lazada/service";
import { isTikTokConfigured } from "../integrations/tiktok/config";
import { POS_ORDER_LOCKED } from "../services/pos-channel";
import { syncTiktokOrders } from "../integrations/tiktok/service";
import {
  syncTiktokReturns,
  type SyncTiktokReturnsResult,
} from "../integrations/tiktok/returns-sync";

const router = Router();

/**
 * ĐỐI SOÁT ĐƠN HOÀN (RTS Reconciliation) — góc nhìn của KHO.
 *
 * Trang /orders theo dõi vòng đời từng đơn; ở đây kho đối chiếu danh sách SÀN
 * BÁO HOÀN với hàng thực nhận, để lòi ra kiện đi lạc.
 *
 * Luồng 2 CÔNG ĐOẠN (tối ưu thao tác điện thoại):
 *   1. QUÉT NHẬN  — POST /returns/:id/receive (ở đây): AWAITING → RECEIVED,
 *      chỉ ghi nhận "hàng đã về tay", KHÔNG đụng tồn kho.
 *   2. NHẬP KHO   — POST /api/orders/:id/return (lẻ) hoặc
 *      POST /api/orders/returns/bulk-inbound (tất cả): RECEIVED → RECEIVED_INTACT,
 *      cộng ngược tồn kho.
 *
 * ⚠️ Route này CỐ Ý KHÔNG có endpoint cộng tồn kho. Mọi đường cộng kho đều nằm
 * ở /api/orders/* — nơi duy nhất được phép cộng kho, có chốt chặn
 * `Order.stockRestoredAt` chống cộng trùng. Mở đường cộng kho thứ hai ở đây là
 * mở lại đúng lỗ hổng làm kho phình ảo.
 */

/** Quá bao nhiêu ngày thì cảnh báo / coi như chưa về tay. */
export const RETURN_WARNING_DAYS = 7;
export const RETURN_OVERDUE_DAYS = 14;

/**
 * Nhóm trạng thái cho filter gộp (?status=) — định nghĩa cố định nên đặt
 * module scope, và summary trả kèm số đếm CÙNG định nghĩa để client khỏi tự
 * cộng rồi lệch khi thêm trạng thái mới (web /returns đã từng dính lỗi này).
 *
 * ISSUES  — tab Hao hụt/Khiếu nại: hư hỏng đang khiếu nại + đã đền bù + đã
 *           xoá sổ, gom một tab cho gọn thanh tab trên màn điện thoại.
 * SCANNED — tab "Đã nhận hoàn" mobile: hàng ĐÃ VỀ TAY, tức mọi trạng thái
 *           trừ NONE/AWAITING — viết dạng phần bù để trạng thái sau-quét
 *           thêm về sau tự vào nhóm thay vì âm thầm rơi ra.
 */
const ISSUE_STATUSES = [
  ReturnStatus.DAMAGED,
  ReturnStatus.CLAIM_SETTLED,
  ReturnStatus.WRITTEN_OFF,
];
const SCANNED_STATUSES = Object.values(ReturnStatus).filter(
  (s) => s !== ReturnStatus.NONE && s !== ReturnStatus.AWAITING
);

/**
 * Mọi đơn CÓ phát sinh hoàn. ⚠️ Viết `in: [...]`, ĐỪNG đổi về `not: NONE` dù cùng nghĩa: Postgres chỉ đi được chỉ mục
 * Order(channelId, returnStatus) với điều kiện "bằng một trong các giá trị"; `<>` thì đọc MỌI đơn của shop rồi mới lọc
 * (cùng withValuePlan; đo production 18/12/2026: 3,35 giây, 9.209 trang để ra 546 dòng — docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.12 (i)).
 */
const RETURN_FLOW_STATUSES = Object.values(ReturnStatus).filter((s) => s !== ReturnStatus.NONE);

type AgingLevel = "unknown" | "ok" | "warning" | "overdue";

/**
 * Số ngày kiện hàng đã đi đường kể từ lúc sàn báo hoàn.
 * Không biết mốc bắt đầu thì trả null — thà nói "chưa rõ" còn hơn đưa ra một
 * con số mà chủ shop mang đi khiếu nại bưu cục.
 */
function agingOf(
  requestedAt: Date | null,
  /** Mốc hàng đã về tay (đã quét nhận) — có thì đồng hồ dừng tại đó. */
  receivedAt: Date | null = null
): {
  daysWaiting: number | null;
  agingLevel: AgingLevel;
} {
  if (!requestedAt) return { daysWaiting: null, agingLevel: "unknown" };
  // Hàng đã về tay: số ngày = thời gian kiện đi đường THẬT, không còn là "chờ"
  // → không bao giờ là quá hạn (trước đây đơn đã nhập kho 40 ngày trước vẫn
  // bị tô đỏ "Chưa về tay" vì đồng hồ tính tới hôm nay).
  if (receivedAt) {
    const travelled = Math.max(
      0,
      Math.floor((receivedAt.getTime() - requestedAt.getTime()) / (24 * 60 * 60 * 1000))
    );
    return { daysWaiting: travelled, agingLevel: "ok" };
  }
  const days = Math.floor(
    (Date.now() - requestedAt.getTime()) / (24 * 60 * 60 * 1000)
  );
  const agingLevel: AgingLevel =
    days >= RETURN_OVERDUE_DAYS
      ? "overdue"
      : days >= RETURN_WARNING_DAYS
        ? "warning"
        : "ok";
  return { daysWaiting: days, agingLevel };
}

/**
 * GET /api/warehouse/returns?status=&ship=&carrier=&returnCarrier=&search=&page=&pageSize=&from=&to=&sort=
 * Danh sách đơn hoàn kèm số ngày chờ, mức cảnh báo và trạng thái vận chuyển chiều hoàn.
 *   · `from` / `to` (yyyy-mm-dd): lọc theo NGÀY SÀN BÁO HOÀN — danh sách và mọi số đếm
 *     cùng theo kỳ; không gửi = toàn bộ thời gian (đơn chưa rõ mốc chỉ hiện khi đó).
 *   · `status`: TÌNH TRẠNG KHO (các thẻ to trên web) — một ReturnStatus, ISSUES, SCANNED,
 *     OVERDUE = chờ hàng về đã quá hạn, hoặc DUE_SOON = sắp hết hạn khiếu nại (còn ≤ 24 giờ,
 *     sắp theo hạn gần nhất trước, bỏ qua bộ lọc ngày).
 *   · `ship`: TRẠNG THÁI VẬN CHUYỂN (hàng chip) — lib/return-shipping.ts.
 *   · `carrier`: ĐƠN VỊ VẬN CHUYỂN (một mã Carrier, hoặc NONE = đơn chưa rõ hãng) — thu hẹp cả trang như
 *     lọc gian: thẻ, chip và danh sách cùng theo hãng (lib/return-carrier.ts).
 *   · `returnCarrier`: HÃNG CHIỀU HOÀN (24/12/2026) — hãng đang chở kiện về, thường khác hãng chiều giao; cùng
 *     bộ giá trị và cùng cách thu hẹp cả trang như `carrier`. NONE = chưa rõ (khách chưa gửi kiện).
 *   · `sort=newest`: sàn báo hoàn mới nhất trước; mặc định đơn chờ lâu nhất trước.
 * Số trên thẻ (`summary`) không đổi theo `status` / `ship`; số trên chip
 * (`shippingCounts`) đếm trong tình trạng kho đang chọn. `carrierCounts[hãng]` = số dòng bảng
 * hiện khi bấm hãng đó (giữ thẻ + chip + ô tìm + kỳ + ô lọc hãng còn lại, bỏ chính nó);
 * `returnCarrierCounts` cùng luật cho ô hãng chiều hoàn. Mỗi dòng trả thêm `returnLegCarrier`.
 */
router.get("/returns", async (req: AuthRequest, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const statusQ = typeof req.query.status === "string" ? req.query.status : "";
    const newestFirst = req.query.sort === "newest";
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    // Lọc theo gian hàng: shop đối soát với bưu cục của từng gian riêng
    const range = parseDateRange(req.query);
    const scope: Prisma.OrderWhereInput = {
      channel: channelScope(req),
      // Chỉ những đơn thật sự có phát sinh hoàn
      returnStatus: { in: RETURN_FLOW_STATUSES },
      ...(range ? { returnRequestedAt: range } : {}),
    };

    // Phạm vi + ô tìm — nền chung cho số trên thẻ; hai bộ lọc xếp chồng lên trên.
    // Trúng mã yêu cầu hoàn của sàn thì lọc thẳng theo id đơn; không thì "có chứa" như trước.
    const returnCodeIds = search ? await orderIdsByReturnCode(scopeChannelsSql(channelScope(req)), search) : null;
    const searchWhere: Prisma.OrderWhereInput = returnCodeIds
      ? { id: { in: returnCodeIds } }
      : search
      ? {
          OR: [
            { orderCode: { contains: search, mode: "insensitive" as const } },
            { trackingCode: { contains: search, mode: "insensitive" as const } },
            // Mã vận đơn chiều hoàn (16/12/2026): bảng hiện dòng "Hoàn: …" nên phải tìm được mã đó.
            { returnTrackingCode: { contains: search, mode: "insensitive" as const } },
            { customerName: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {};
    const base: Prisma.OrderWhereInput = { ...scope, ...searchWhere };

    // Bộ lọc TÌNH TRẠNG KHO. `statuses` = các returnStatus lọt qua (null = tất cả).
    const overdueOnly = statusQ === "OVERDUE";
    const dueSoonOnly = statusQ === "DUE_SOON";
    const now = new Date();
    const statuses: ReturnStatus[] | null =
      statusQ === "ISSUES"
        ? ISSUE_STATUSES
        : statusQ === "SCANNED"
          ? SCANNED_STATUSES
          : overdueOnly
            ? [ReturnStatus.AWAITING]
            : (Object.values(ReturnStatus) as string[]).includes(statusQ)
              ? [statusQ as ReturnStatus]
              : null;
    const statusWhere: Prisma.OrderWhereInput = {
      ...(statuses ? { returnStatus: { in: statuses } } : {}),
      // Cùng ngưỡng với agingOf: đủ RETURN_OVERDUE_DAYS ngày kể từ lúc sàn báo hoàn.
      ...(overdueOnly
        ? {
            returnRequestedAt: {
              lte: new Date(Date.now() - RETURN_OVERDUE_DAYS * 24 * 60 * 60 * 1000),
            },
          }
        : {}),
    };

    // Bộ lọc TRẠNG THÁI VẬN CHUYỂN.
    const shipQ = RETURN_SHIPPING_FILTERS.find((f) => f === req.query.ship) ?? null;
    // Bộ lọc ĐƠN VỊ VẬN CHUYỂN. Chỉ danh sách mang điều kiện này xuống database; câu gom và lượt đọc đơn Chờ
    // hàng về đọc MỌI hãng (kèm cột hãng) rồi lọc ở đây — một lượt đọc ra cả số của hãng đang chọn lẫn số
    // cạnh từng hãng trong ô lọc.
    const carrierQ = parseReturnCarrier(req.query.carrier);
    // Bộ lọc HÃNG CHIỀU HOÀN — cùng cách: hai lượt đọc kèm thêm cột `returnCarrier` (và trạng thái hoàn của sàn,
    // để biết kiện giao thất bại quay đầu = cùng hãng chiều giao), lọc + cộng ở đây.
    const returnCarrierQ = parseReturnCarrier(req.query.returnCarrier);
    const inOutbound = (row: ReturnLegSource) => matchesReturnCarrier(carrierQ, row.carrier);
    const inReturnLeg = (row: ReturnLegSource) => matchesReturnCarrier(returnCarrierQ, effectiveReturnCarrier(row));
    const inCarrier = (row: ReturnLegSource) => inOutbound(row) && inReturnLeg(row);
    const where: Prisma.OrderWhereInput = {
      AND: [
        base,
        returnCarrierWhere(carrierQ),
        returnLegCarrierWhere(returnCarrierQ),
        statusWhere,
        ...(shipQ ? [returnShippingWhere(shipQ)] : []),
      ],
    };

    // Đơn Chờ hàng về: vừa để đếm quá hạn cho thẻ (theo `scope`), vừa để đếm số trên
    // chip Trạng thái vận chuyển. Có ô tìm thì chip phải đếm trong kết quả tìm → một
    // truy vấn riêng; không thì dùng chung một lượt đọc.
    const awaitingSelect = {
      carrier: true,
      returnCarrier: true,
      returnRequestedAt: true,
      platformReturnStatus: true,
      returnDeliveredAt: true,
      returnTrackingCode: true,
      returnCarrierReturnedAt: true,
    } as const;
    const statusAllowsAwaiting = !statuses || statuses.includes(ReturnStatus.AWAITING);

    const include = {
      channel: { select: { channelName: true, shopName: true } },
      items: {
        select: {
          id: true,
          productName: true,
          channelSku: true,
          // externalId + variantName (19/11/2026): attachItemImages tách tên / phân loại / SKU người bán.
          externalId: true,
          variantName: true,
          quantity: true,
          price: true,
          product: { select: { imageUrl: true } },
        },
      },
    };

    // Tổng số dòng: chỉ lọc theo tình trạng kho thì cộng từ số đếm theo trạng thái (`byStatus`, cùng nền `base`), khỏi
    // thêm một câu — web chỉ có 5 kết nối database. Có chip vận chuyển / quá hạn thì phải đếm riêng.
    const needsOwnCount = !dueSoonOnly && (shipQ !== null || overdueOnly);

    // Các câu theo trạng thái hoàn đi chung withValuePlan: lần lượt trên MỘT kết nối và ép kế hoạch theo giá trị thật —
    // thiếu nó Postgres bỏ chỉ mục (channelId, returnStatus), xem lib/value-plan.ts.
    const [dueSoon, loaded] = await Promise.all([
      loadComplaintDueSoon(channelScope(req), now),
      withValuePlan({
        ownCount: needsOwnCount ? prisma.order.count({ where }) : null,
        rows: dueSoonOnly
          ? null
          : prisma.order.findMany({
              where,
              // Mặc định đơn chờ lâu nhất lên đầu — đó là thứ cần đi đòi trước. Đơn chưa rõ
              // mốc sàn báo hoàn xếp cuối ở cả hai chiều.
              orderBy: newestFirst
                ? [{ returnRequestedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }]
                : [{ returnRequestedAt: "asc" }, { createdAt: "asc" }],
              skip: (page - 1) * pageSize,
              take: pageSize,
              include,
            }),
        // Đếm theo trạng thái × hãng chiều giao × hãng chiều hoàn, KHÔNG áp bộ lọc trạng thái / hãng để mọi thẻ và
        // mọi dòng của hai ô lọc hãng đều có số. `platformReturnStatus` đi kèm để nhận kiện giao thất bại.
        byStatus: prisma.order.groupBy({
          by: ["returnStatus", "carrier", "returnCarrier", "platformReturnStatus"],
          orderBy: { returnStatus: "asc" },
          _count: { _all: true },
          // Tổng tiền đền bù để module Tài chính hạch toán dòng tiền thu về
          _sum: { compensationAmount: true },
          where: base,
        }),
        // Riêng nhóm chờ nhận: cần biết bao nhiêu đơn đã quá hạn
        awaiting: prisma.order.findMany({
          where: { ...scope, returnStatus: ReturnStatus.AWAITING },
          select: awaitingSelect,
        }),
        searchedAwaiting:
          search && statusAllowsAwaiting
            ? prisma.order.findMany({
                where: { ...base, returnStatus: ReturnStatus.AWAITING },
                select: awaitingSelect,
              })
            : null,
      }),
    ]);
    const { awaiting, searchedAwaiting } = loaded;
    // Các ô của hãng đang chọn — nền cho số trên thẻ, chip và tổng số dòng.
    const byStatus = loaded.byStatus.filter(inCarrier);

    // Bộ lọc "Sắp hết hạn khiếu nại": danh sách đi từ tập đã sắp theo hạn (nhỏ, có trần), vẫn tôn trọng
    // ô tìm + chip vận chuyển + phạm vi gian; bỏ qua bộ lọc ngày (việc gấp không biến mất vì đang xem kỳ khác).
    let total = needsOwnCount
      ? (loaded.ownCount ?? 0)
      : byStatus.reduce((n, g) => n + (!statuses || statuses.includes(g.returnStatus) ? g._count._all : 0), 0);
    let rows = loaded.rows ?? [];
    // Số đơn theo hãng của lượt "sắp hết hạn khiếu nại" (đếm trên tập đã sắp theo hạn).
    let dueSoonCarrierCounts: Record<string, number> | null = null;
    let dueSoonReturnCarrierCounts: Record<string, number> | null = null;
    if (dueSoonOnly) {
      const rank = new Map(dueSoon.map((d, i) => [d.id, i]));
      const matched = dueSoon.length
        ? await prisma.order.findMany({
            where: {
              AND: [
                { channel: channelScope(req), id: { in: dueSoon.map((d) => d.id) } },
                searchWhere,
                ...(shipQ ? [returnShippingWhere(shipQ)] : []),
              ],
            },
            select: { id: true, carrier: true, returnCarrier: true, platformReturnStatus: true },
          })
        : [];
      dueSoonCarrierCounts = countReturnCarriers(matched.filter(inReturnLeg));
      dueSoonReturnCarrierCounts = countReturnCarriers(
        matched.filter(inOutbound).map((m) => ({ carrier: effectiveReturnCarrier(m) }))
      );
      const ordered = matched
        .filter(inCarrier)
        .map((m) => m.id)
        .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      total = ordered.length;
      const pageIds = ordered.slice((page - 1) * pageSize, page * pageSize);
      const found = pageIds.length
        ? await prisma.order.findMany({ where: { id: { in: pageIds } }, include })
        : [];
      rows = found.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    }

    const totalCompensated = byStatus.reduce(
      (sum, g) => sum + Number(g._sum?.compensationAmount ?? 0),
      0
    );

    const summary: Record<string, number> = {
      AWAITING: 0,
      RECEIVED: 0,
      RECEIVED_INTACT: 0,
      DAMAGED: 0,
      CLAIM_SETTLED: 0,
      WRITTEN_OFF: 0,
      warning: 0,
      overdue: 0,
      unknown: 0,
    };
    for (const g of byStatus) summary[g.returnStatus] += g._count._all;
    // Số đếm nhóm dùng chung định nghĩa với bộ lọc ?status=SCANNED
    summary.SCANNED = SCANNED_STATUSES.reduce(
      (n, s) => n + (summary[s] ?? 0),
      0
    );
    for (const a of awaiting) {
      if (!inCarrier(a)) continue;
      const { agingLevel } = agingOf(a.returnRequestedAt);
      if (agingLevel === "overdue") summary.overdue++;
      else if (agingLevel === "warning") summary.warning++;
      else if (agingLevel === "unknown") summary.unknown++;
    }
    // Dải nhắc "sắp hết hạn khiếu nại" — số + hạn gần nhất (không theo bộ lọc ngày / ô tìm).
    summary.dueSoon = dueSoon.length;

    // Số trên chip Trạng thái vận chuyển, đếm trong TÌNH TRẠNG KHO đang chọn (chưa áp
    // chính bộ lọc vận chuyển, để chip nào cũng có số). Đơn kho đã nhận luôn là
    // "Hoàn thành công" nên lấy thẳng từ số đếm theo trạng thái, không đọc thêm dòng nào.
    const shippingCounts = Object.fromEntries(
      RETURN_SHIPPING_FILTERS.map((f) => [f, 0])
    ) as Record<ReturnShippingFilter, number>;
    shippingCounts.RETURNED = SCANNED_STATUSES.filter(
      (s) => !statuses || statuses.includes(s)
    ).reduce((n, s) => n + (summary[s] ?? 0), 0);
    // Đơn Chờ hàng về lọt qua thẻ đang chọn, kèm nhóm vận chuyển của nó — dùng cho cả số trên chip lẫn số theo hãng.
    const awaitingInStatus = statusAllowsAwaiting
      ? (searchedAwaiting ?? awaiting)
          .filter((a) => !overdueOnly || agingOf(a.returnRequestedAt).agingLevel === "overdue")
          .map((a) => ({
            carrier: a.carrier,
            returnCarrier: a.returnCarrier,
            platformReturnStatus: a.platformReturnStatus,
            ship: returnShippingFilterOf({ ...a, returnStatus: ReturnStatus.AWAITING, returnedAt: null }),
          }))
      : [];
    for (const a of awaitingInStatus) if (inCarrier(a)) shippingCounts[a.ship]++;

    // Số cạnh từng hãng trong ô lọc = số dòng bảng hiện khi bấm hãng đó: giữ thẻ + chip + ô lọc hãng CÒN LẠI, bỏ
    // chính nó. Đơn kho đã nhận luôn thuộc chip "Hoàn thành công" nên lấy từ câu gom; đơn Chờ hàng về lấy từ
    // lượt đọc ở trên.
    const cellsInView: (ReturnLegSource & { n: number })[] = [
      ...(!shipQ || shipQ === "RETURNED"
        ? loaded.byStatus
            .filter((g) => g.returnStatus !== ReturnStatus.AWAITING && (!statuses || statuses.includes(g.returnStatus)))
            .map((g) => ({
              carrier: g.carrier,
              returnCarrier: g.returnCarrier,
              platformReturnStatus: g.platformReturnStatus,
              n: g._count._all,
            }))
        : []),
      ...awaitingInStatus.filter((a) => !shipQ || a.ship === shipQ).map((a) => ({ ...a, n: 1 })),
    ];
    const carrierCounts = dueSoonCarrierCounts ?? countReturnCarriers(cellsInView.filter(inReturnLeg));
    const returnCarrierCounts =
      dueSoonReturnCarrierCounts ??
      countReturnCarriers(cellsInView.filter(inOutbound).map((c) => ({ carrier: effectiveReturnCarrier(c), n: c.n })));

    // Gắn ảnh dòng hàng: SP kho gốc → fallback ảnh ChannelProduct
    const rowsWithImages = await attachItemImages(rows);
    res.json({
      items: rowsWithImages.map((o) => ({
        ...o,
        ...agingOf(
          o.returnRequestedAt,
          o.returnStatus === ReturnStatus.AWAITING ? null : o.returnedAt
        ),
        // Cột "Trạng thái vận chuyển": tính từ cột đã có, không gọi sàn.
        returnShipping: returnShippingOf(o),
        // Hãng đang chở kiện hoàn (dòng "Hoàn: …" của cột Vận chuyển) — null = chưa rõ.
        returnLegCarrier: effectiveReturnCarrier(o),
        // Cột "Thời hạn": hạn khiếu nại (docs/HAN-KHIEU-NAI-DON-HOAN.md) — hạn sàn trả trước, thiếu thì theo luật.
        complaintDue: complaintDueView(
          complaintDueOf({
            platform: o.channel.channelName,
            returnStatus: o.returnStatus,
            returnedAt: o.returnedAt,
            returnDeliveredAt: o.returnDeliveredAt,
            platformReturnStatus: o.platformReturnStatus,
            returnTrackingCode: o.returnTrackingCode,
            returnComplaintDueAt: o.returnComplaintDueAt,
            returnComplaintDueProvisional: o.returnComplaintDueProvisional,
          })
        ),
      })),
      dueSoonNearestAt: dueSoon[0]?.dueAt ? dueSoon[0].dueAt.toISOString() : null,
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      summary,
      shippingCounts,
      carrierCounts,
      returnCarrierCounts,
      totalCompensated,
      thresholds: {
        warningDays: RETURN_WARNING_DAYS,
        overdueDays: RETURN_OVERDUE_DAYS,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/carrier-status — HÃNG ĐÃ TRẢ KIỆN CHƯA (13/11/2026).
 * Body: { ids: string[] } — các đơn giao thất bại quay đầu đang Chờ hàng về của trang
 * đang xem, tối đa RETURN_LEG_BATCH_MAX mỗi lần (web tự cắt lô). Trả
 * { items: { [orderId]: ReturnLegResult } }; id không thuộc diện hỏi thì không có mặt.
 * Mỗi đơn hỏi được = 1 call sàn (đệm 10 phút) — services/order-tracking.ts.
 */
router.post("/returns/carrier-status", async (req: AuthRequest, res, next) => {
  try {
    const ids = parseBulkIds(req.body?.ids);
    if (!ids || ids.length > RETURN_LEG_BATCH_MAX) {
      res.status(400).json({ error: `Gửi từ 1 đến ${RETURN_LEG_BATCH_MAX} đơn mỗi lần` });
      return;
    }
    res.json({
      items: await getReturnLegForOrders({
        ownerId: req.ownerId!,
        allowedChannelIds: req.allowedChannelIds,
        orderIds: ids,
      }),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/sync — kéo về các đơn sàn báo "Đang hoàn".
 *
 * Từ 09/08: user có gian THẬT thì gọi API sàn THẬT — đồng bộ đơn theo trục
 * BIẾN ĐỘNG (update) 2 ngày gần nhất, upsert sẽ tự gắn cờ AWAITING cho đơn sàn
 * báo hoàn (Shopee TO_RETURN / Lazada *return*). Worker nền 10'/lần cũng quét
 * đúng trục này nên nút chỉ là "quét ngay khỏi đợi nhịp".
 *
 * User CHƯA có gian thật (demo/dev) giữ bản giả lập cũ: bốc vài đơn đang giao
 * gắn cờ hoàn để kho có dữ liệu thao tác thử luồng 2 công đoạn.
 */
const SYNC_RETURNS_DAYS_BACK = 2;

router.post("/returns/sync", async (req: AuthRequest, res, next) => {
  try {
    // ?returnsDaysBack=N (1-180): quét sâu Returns API — dùng MỘT LẦN để
    // backfill số của sàn (giải pháp hoàn / tiền hoàn / SKU trả) cho các yêu
    // cầu cũ ngoài cửa sổ 7 ngày (19/08). Mặc định 7 như trước.
    const returnsDaysBack = Math.min(
      180,
      Math.max(1, Math.floor(Number(req.query.returnsDaysBack)) || 7)
    );
    const realChannels = await prisma.channel.findMany({
      where: {
        userId: req.ownerId!,
        ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
        channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] },
        status: "ACTIVE",
        refreshToken: { not: null },
        hibernatedAt: null, // gian ngủ đông (hết gói quá ân hạn) không hỏi sàn
      },
    });

    if (realChannels.length > 0) {
      // Cờ AWAITING trước lượt quét — để diff ra danh sách đơn hoàn MỚI phát hiện.
      const orderScope = {
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
      };
      const before = await prisma.order.findMany({
        where: { ...orderScope, returnStatus: ReturnStatus.AWAITING },
        select: { id: true },
      });
      const beforeIds = new Set(before.map((o) => o.id));

      let firstError: string | null = null;
      const warnings: string[] = [];
      const shopeeResults: Array<{ shop: string } & SyncShopeeReturnsResult> = [];
      const lazadaResults: Array<{ shop: string } & SyncLazadaReturnsResult> = [];
      const tiktokResults: Array<{ shop: string } & SyncTiktokReturnsResult> = [];
      let anyOk = false;
      for (const channel of realChannels) {
        try {
          if (channel.channelName === ChannelName.TIKTOK) {
            if (!isTikTokConfigured()) continue;
            await syncTiktokOrders(channel, { daysBack: SYNC_RETURNS_DAYS_BACK, byUpdateTime: true });
            // Return & Refund API — số của sàn về yêu cầu hoàn (giải pháp,
            // tiền hoàn, SKU trả, tracking chiều hoàn); ?returnsDaysBack= dùng chung.
            const tret = await syncTiktokReturns(channel, { daysBack: returnsDaysBack });
            tiktokResults.push({ shop: channel.shopName, ...tret });
            console.log(
              `[Returns sync] Gian TikTok "${channel.shopName}" (${returnsDaysBack} ngày): ${tret.scanned} yêu cầu, +${tret.flagged} chờ về tay, ${tret.unflagged} hạ cờ, ${tret.itemsUpdated} dòng SKU trả`
            );
          } else if (channel.channelName === ChannelName.SHOPEE) {
            if (!isShopeeConfigured()) continue;
            await syncShopeeOrders(channel, {
              daysBack: SYNC_RETURNS_DAYS_BACK,
              timeRangeField: "update_time",
            });
            // Returns API — nguồn duy nhất thấy yêu cầu Trả hàng/Hoàn tiền
            // trên đơn đã COMPLETED (không đổi order_status nên quét đơn ở
            // trên không thấy); kèm mã vận đơn CHIỀU HOÀN cho kho quét.
            // Bấm tay là "muốn thấy ngay" nên quét sâu hơn nhịp nền một chút.
            const ret = await syncShopeeReturns(channel, { daysBack: returnsDaysBack });
            shopeeResults.push({ shop: channel.shopName, ...ret });
            console.log(
              `[Returns sync] Gian "${channel.shopName}" (${returnsDaysBack} ngày): ${ret.scanned} yêu cầu, +${ret.flagged} chờ về tay, ${ret.unflagged} hạ cờ, ${ret.delivered} kiện về tay, ${ret.itemsUpdated} dòng SKU trả`
            );
          } else {
            if (!isLazadaConfigured()) continue;
            await syncLazadaOrders(channel, {
              daysBack: SYNC_RETURNS_DAYS_BACK,
              byUpdateTime: true,
            });
            // Reverse Order API — số của sàn về yêu cầu hoàn (giải pháp, tiền
            // hoàn, SKU trả); ?returnsDaysBack= dùng chung với Shopee để backfill.
            const lret = await syncLazadaReturns(channel, { daysBack: returnsDaysBack });
            lazadaResults.push({ shop: channel.shopName, ...lret });
            console.log(
              `[Returns sync] Gian Lazada "${channel.shopName}" (${returnsDaysBack} ngày): ${lret.scanned} yêu cầu, +${lret.flagged} chờ về tay, ${lret.unflagged} hạ cờ, ${lret.itemsUpdated} dòng SKU trả`
            );
          }
          anyOk = true;
        } catch (err) {
          // Một gian lỗi (token hết hạn, sàn chập chờn) không chặn gian khác.
          if (!firstError) firstError = (err as Error).message;
          // Nổi lỗi từng gian lên log + trả về — trước đây 1 gian lỗi mà gian
          // khác OK thì lỗi chìm, backfill Shopee hỏng không ai biết (19/08).
          warnings.push(`${channel.shopName}: ${(err as Error).message}`);
          console.warn(`[Returns sync] Gian "${channel.shopName}" lỗi:`, (err as Error).message);
        }
      }
      if (!anyOk && firstError) {
        res.status(502).json({ error: `Không gọi được API sàn: ${firstError}` });
        return;
      }

      const after = await prisma.order.findMany({
        where: { ...orderScope, returnStatus: ReturnStatus.AWAITING },
        select: { id: true, orderCode: true },
      });
      const fresh = after.filter((o) => !beforeIds.has(o.id));
      res.json({
        synced: fresh.length,
        orderCodes: fresh.map((o) => o.orderCode),
        ...(warnings.length > 0 ? { warnings } : {}),
        shopee: shopeeResults,
        lazada: lazadaResults,
      });
      return;
    }

    // ---- BẢN GIẢ LẬP cho tài khoản demo (không có gian thật nào) ----
    const candidates = await prisma.order.findMany({
      where: {
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
        shippingStatus: { in: [ShippingStatus.SHIPPING, ShippingStatus.DELIVERED] },
        returnStatus: ReturnStatus.NONE,
      },
      select: { id: true, orderCode: true },
      take: 3,
    });

    if (candidates.length === 0) {
      res.json({ synced: 0, orderCodes: [] });
      return;
    }

    // Sàn thường báo hoàn sau khi đơn đã đi vài ngày; rải mốc để danh sách đối
    // soát có cả đơn mới, đơn sắp quá hạn và đơn đã quá hạn.
    const daysAgo = [2, 9, 17];
    await prisma.$transaction(
      candidates.map((o, i) =>
        prisma.order.update({
          where: { id: o.id },
          data: {
            returnStatus: ReturnStatus.AWAITING,
            returnRequestedAt: new Date(
              Date.now() - daysAgo[i % daysAgo.length] * 24 * 60 * 60 * 1000
            ),
          },
        })
      )
    );

    res.json({
      synced: candidates.length,
      orderCodes: candidates.map((o) => o.orderCode),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/:id/receive — CÔNG ĐOẠN 1: quét nhận hàng hoàn.
 *
 * Ghi nhận "kiện hàng ĐÃ VỀ TAY kho" (AWAITING → RECEIVED) và dừng ở đó —
 * KHÔNG cộng tồn kho. Việc cộng kho là công đoạn 2, làm lẻ qua
 * `POST /api/orders/:id/return` hoặc gộp qua `POST /api/orders/returns/bulk-inbound`.
 *
 * Nhận cả đơn returnStatus = NONE: thực tế có kiện hoàn về tay TRƯỚC khi sàn
 * kịp báo — quét trúng thì vẫn phải nhận được, đồng thời tự gắn mốc sàn báo
 * hoàn để đơn xuất hiện trong danh sách đối soát.
 */
router.post("/returns/:id/receive", async (req: AuthRequest, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
      },
      select: {
        id: true,
        orderCode: true,
        returnStatus: true,
        returnRequestedAt: true,
        channel: { select: { isPos: true } },
      },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    // Hóa đơn bán tại quầy không phải kiện hoàn — quét nhầm mã HD-… ở đây sẽ biến hóa đơn thành đơn hủy.
    if (order.channel.isPos) {
      res.status(409).json(POS_ORDER_LOCKED);
      return;
    }
    if (order.returnStatus === ReturnStatus.RECEIVED) {
      res.status(409).json({
        error: `Đơn ${order.orderCode} đã quét nhận rồi — chỉ còn chờ nhập kho`,
      });
      return;
    }
    if (
      order.returnStatus !== ReturnStatus.AWAITING &&
      order.returnStatus !== ReturnStatus.NONE
    ) {
      res.status(409).json({
        error: `Đơn ${order.orderCode} đã được xử lý hoàn trước đó rồi`,
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Kiện đã quay về tay kho mà đơn còn nằm trong bộ đếm "đang giữ" (Hubsell chưa từng thấy đơn
      // rời kho) → thực tế hàng đã rời kho rồi mới quay về: đưa đơn ra khỏi bộ đếm giữ ngay tại đây
      // (kho chuẩn quốc tế lát 2). Kiện "đã nhận · chờ nhập kho" chưa tính là hàng trong kho cho
      // tới khi bấm Nhập kho. Hàm tự chống lặp; đơn không còn dấu giữ thì không làm gì.
      await shipStockTx(tx, order.id, "MANUAL");
      return tx.order.update({
        where: { id: order.id },
        data: {
          returnStatus: ReturnStatus.RECEIVED,
          // Mốc "đã cầm hàng trên tay" — dừng đồng hồ đếm ngày chờ về
          returnedAt: new Date(),
          // Hàng đã quay về thì vòng đời giao hàng của đơn kết thúc
          shippingStatus: ShippingStatus.CANCELLED,
          // Đơn sàn chưa kịp báo hoàn: lấy luôn lúc quét làm mốc báo hoàn
          returnRequestedAt: order.returnRequestedAt ?? new Date(),
        },
        include: { channel: { select: { channelName: true, shopName: true } } },
      });
    });

    res.json({
      order: updated,
      unannounced: order.returnStatus === ReturnStatus.NONE,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/bulk-receive — NHẬN HÀNG các đơn đang tích (13/11/2026).
 * Body: { ids: string[] } — đúng các đơn tích trên một trang, tối đa 100.
 *
 * Chỉ đơn đang Chờ hàng về mới chuyển sang Đã nhận · chờ nhập kho; đơn ở trạng
 * thái khác bị bỏ qua và báo số. KHÔNG đụng tồn kho (như route nhận lẻ).
 * Một câu cập nhật theo tập id có điều kiện trạng thái — không vòng lặp từng đơn.
 *
 * KHÔNG ghi shippingStatus: đơn hủy hay không là theo API của sàn (anh Trung
 * 13/11), kho chỉ ghi "đã nhận kiện". Route nhận lẻ phía trên còn ghi CANCELLED
 * — docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 3 (G4).
 */
router.post("/returns/bulk-receive", async (req: AuthRequest, res, next) => {
  try {
    const ids = parseBulkIds(req.body?.ids);
    if (!ids) {
      res.status(400).json({
        error: `Cần danh sách đơn đang tích (1–${RETURN_BULK_MAX} đơn)`,
      });
      return;
    }
    const where: Prisma.OrderWhereInput = {
      id: { in: ids },
      channel: { userId: req.ownerId! },
      ...(req.allowedChannelIds ? { channelId: { in: req.allowedChannelIds } } : {}),
      returnStatus: { in: BULK_RECEIVE_FROM },
    };
    const now = new Date();
    // Hai câu trong một giao dịch: đơn thiếu mốc "sàn báo hoàn" lấy luôn giờ nhận
    // làm mốc (như route lẻ); câu sau không khớp lại các dòng câu trước vừa đổi.
    const [noMark, hasMark] = await prisma.$transaction([
      prisma.order.updateMany({
        where: { ...where, returnRequestedAt: null },
        data: { returnStatus: ReturnStatus.RECEIVED, returnedAt: now, returnRequestedAt: now },
      }),
      prisma.order.updateMany({
        where: { ...where, returnRequestedAt: { not: null } },
        data: { returnStatus: ReturnStatus.RECEIVED, returnedAt: now },
      }),
    ]);
    const processed = noMark.count + hasMark.count;
    res.json({ processed, skipped: ids.length - processed });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/bulk-write-off — CHỐT HỎNG / MẤT các đơn đang tích (03/12/2026,
 * app mobile Kho › Đơn hoàn, thẻ "Hàng hỏng · chờ khiếu nại sàn").
 * Body: { ids: string[], note?: string } — tối đa 100 đơn.
 *
 * Y nhánh REJECTED của route chốt khiếu nại lẻ bên dưới, làm cho nhiều đơn: DAMAGED → WRITTEN_OFF,
 * tiền đền bù = 0. KHÔNG đụng tồn kho. Dòng Thất thu hàng mất/hỏng không đổi (đã ghi từ lúc kho
 * báo hỏng, tính cả hai trạng thái — lib/damaged-loss.ts). Đơn ĐƯỢC đền bù cần số tiền riêng từng
 * đơn nên vẫn chốt lẻ ở route /:id/claim.
 * Một giao dịch; điều kiện trạng thái lặp lại ở câu ghi để lượt bấm trùng không đè đơn vừa chốt.
 */
router.post("/returns/bulk-write-off", async (req: AuthRequest, res, next) => {
  try {
    const ids = parseBulkIds(req.body?.ids);
    if (!ids) {
      res.status(400).json({
        error: `Cần danh sách đơn đang tích (1–${RETURN_BULK_MAX} đơn)`,
      });
      return;
    }
    const note = req.body?.note;
    if (note !== undefined && typeof note !== "string") {
      res.status(400).json({ error: "Ghi chú phải là chuỗi" });
      return;
    }
    const orders = await prisma.order.findMany({
      where: {
        id: { in: ids },
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds ? { channelId: { in: req.allowedChannelIds } } : {}),
        returnStatus: { in: BULK_DAMAGED_FROM },
      },
      select: { id: true, returnNote: true },
    });
    const written = await prisma.$transaction(
      orders.map((o) =>
        prisma.order.updateMany({
          where: { id: o.id, returnStatus: { in: BULK_DAMAGED_FROM } },
          data: {
            returnStatus: ReturnStatus.WRITTEN_OFF,
            compensationAmount: 0,
            // Giữ lý do báo hỏng ban đầu, nối ghi chú mới (nếu có) — căn cứ đối soát.
            returnNote: appendReturnNote(o.returnNote, note),
          },
        })
      )
    );
    const processed = written.reduce((n, w) => n + w.count, 0);
    res.json({ processed, skipped: ids.length - processed });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/warehouse/returns/:id/claim — chốt kết quả khiếu nại.
 * Body: { outcome: "COMPENSATED" | "REJECTED", amount?: number, note?: string }
 *
 *   COMPENSATED → CLAIM_SETTLED (bưu cục/sàn đã đền)
 *   REJECTED    → WRITTEN_OFF   (shop chịu hao hụt, tính vào lỗ)
 *
 * ⚠️ CẢ HAI NHÁNH ĐỀU KHÔNG ĐỘNG VÀO TỒN KHO. Hàng đã hỏng hoặc mất thật —
 * được đền bằng TIỀN chứ hàng không quay lại kệ. Cộng kho ở đây là tạo hàng ma:
 * bán ra rồi mới biết không có gì để giao. Endpoint này chỉ đổi trạng thái.
 */
router.post("/returns/:id/claim", async (req: AuthRequest, res, next) => {
  try {
    const { outcome, amount, note } = req.body ?? {};
    if (outcome !== "COMPENSATED" && outcome !== "REJECTED") {
      res.status(400).json({
        error:
          "outcome phải là COMPENSATED (được đền bù) hoặc REJECTED (không được đền)",
      });
      return;
    }
    if (note !== undefined && typeof note !== "string") {
      res.status(400).json({ error: "Ghi chú phải là chuỗi" });
      return;
    }

    // Thua kiện thì không có tiền về, luôn ghi 0 — kể cả client có gửi số khác.
    let compensation = 0;
    if (outcome === "COMPENSATED") {
      const value = typeof amount === "string" ? Number(amount) : amount;
      if (typeof value !== "number" || Number.isNaN(value) || value <= 0) {
        res.status(400).json({
          error:
            "Đã được đền bù thì phải nhập số tiền lớn hơn 0. Nếu bưu cục không đền đồng nào, chọn “Không được đền bù”.",
        });
        return;
      }
      compensation = Math.round(value);
    }

    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        channel: { userId: req.ownerId! },
        ...(req.allowedChannelIds
          ? { channelId: { in: req.allowedChannelIds } }
          : {}),
      },
      select: {
        id: true,
        orderCode: true,
        returnStatus: true,
        returnNote: true,
        totalAmount: true,
      },
    });
    if (!order) {
      res.status(404).json({ error: "Không tìm thấy đơn hàng" });
      return;
    }
    // Chỉ chốt được kết quả cho đơn ĐANG đi khiếu nại
    if (order.returnStatus !== ReturnStatus.DAMAGED) {
      res.status(409).json({
        error: `Đơn ${order.orderCode} không ở trạng thái chờ khiếu nại`,
      });
      return;
    }

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: {
        returnStatus:
          outcome === "COMPENSATED"
            ? ReturnStatus.CLAIM_SETTLED
            : ReturnStatus.WRITTEN_OFF,
        compensationAmount: compensation,
        // Nối ghi chú mới vào ghi chú cũ để giữ lại lý do hư hỏng ban đầu —
        // đó là bằng chứng, ghi đè đi là mất căn cứ đối soát sau này.
        returnNote:
          typeof note === "string" && note.trim()
            ? [order.returnNote, note.trim()].filter(Boolean).join(" · ")
            : order.returnNote,
      },
      include: { channel: { select: { channelName: true, shopName: true } } },
    });

    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
