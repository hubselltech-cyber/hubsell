// ============================================================
// TRUNG TÂM ĐIỀU HÀNH — DETECTOR CẢNH BÁO THẬT (OpsAlert hợp nhất)
//
// Mỗi detector quét MỘT loại sự cố trên dữ liệu thật của chủ shop và trả về
// danh sách "điều kiện đang tồn tại". scanOpsAlerts() hoà giải danh sách đó
// với bảng OpsAlert:
//   · Điều kiện mới        → tạo bản ghi OPEN + ghi một dòng nhật ký vận hành.
//   · Điều kiện còn        → cập nhật nội dung (đếm/số tiền mới nhất).
//   · Điều kiện đã hết     → AUTO_CLOSED (thẻ tự biến mất, KHÔNG bắt tick tay).
//   · Chủ shop tick tay    → RESOLVED: ẩn cho tới khi điều kiện hết hẳn rồi
//     tái phát mới mở lại — tôn trọng quyết định "tôi biết rồi" của seller.
//
// Chạy khi GET /state (mở Dashboard), throttle 10 phút mỗi chủ shop — không
// cần cron riêng. Mọi lỗi được nuốt: quét hỏng không được làm vỡ Dashboard.
// ============================================================

import { ChannelAppKind, ChannelName, KocSampleStatus, Prisma } from "@prisma/client";
import { notify } from "./notifications";
import { humanizeOrderSyncError } from "./sync-alert-text";
import { isHubsellAdsConfigured } from "../integrations/hubsell-ads";
import { ADS_CADENCE } from "../config/ads-cadence";
import { prisma } from "../lib/prisma";
import {
  payoutShortRefs,
  payoutShortSummary,
  pendingPayoutRefs,
  pendingPayoutSummary,
  shipDiffRefs,
  shipDiffSummary,
} from "./ops-alert-order-queries";
import { loadLossOrders } from "../routes/finance";
import { LOSS_ORDERS_ALERT_FEATURE } from "../lib/finance-views";
import {
  assistantDecisionActive,
  computeChannelAdsInsights,
} from "../integrations/shopee/ads-insights";
import { DEFERRED_STATUS as ADS_DEFERRED_STATUS } from "../integrations/shopee/ads-auto-execute";
import { adsWriteErrorText } from "../integrations/shopee/ads-error-text";
import { vnDateKey, vnDayStart } from "../lib/ads-dates";
import { vndText as vnd } from "../lib/ads-format";
import {
  normalizeAssistantConfig,
  type AssistantTrigger,
} from "../integrations/shopee/ads-assistant-rules";
import {
  DELIVERY_FAIL_TAB_HREF,
  effectiveDeliveryFailConfig,
} from "../integrations/shopee/delivery-fail";
import {
  buildLowStockAlert,
  effectiveLowStockThreshold,
  isLowStock,
  LOW_STOCK_ALERT_TYPE,
} from "./low-stock";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Giãn cách tối thiểu giữa hai lượt quét của CÙNG một chủ shop.
 * Mặc định 30' (env OPS_SCAN_INTERVAL_MIN) — 27/09/2026 nâng từ 10': mỗi lượt
 * quét kéo P&L 7 ngày toàn shop + insights từng gian ads (2.000 đơn/gian), 6
 * lượt/giờ là nguồn egress Supabase lớn thứ hai. Máy vừa tự thực thi ads thì
 * order-auto-sync vẫn ép quét ngay (force=true) nên chuông không trễ. */
const SCAN_INTERVAL_MS =
  Math.max(1, Number(process.env.OPS_SCAN_INTERVAL_MIN ?? 30) || 30) * 60 * 1000;
/** Cửa sổ quét đơn lỗ (đơn Đã giao tạo trong N ngày gần nhất). */
const LOSS_WINDOW_DAYS = 7;
/** Cửa sổ quét chênh phí ship chờ khiếu nại. */
const SHIPPING_WINDOW_DAYS = 30;
/** Cửa sổ "SKU có bán" — chỉ báo cháy hàng cho SKU phát sinh đơn gần đây. */
const SELLING_WINDOW_DAYS = 30;
/** Gian Shopee MỚI nối app chính trong N ngày mà chưa ủy quyền Hubsell Ads → nhắc một
 *  lần (30/10/2026, ca khách phamgiathang: không nối thì AdSpend trống, không có gì để
 *  biết gian "đang chạy ads" → chuông cũ không bao giờ kêu). 7 ngày = mặc định tự chọn. */
const HUBSELL_ADS_NEW_SHOP_DAYS = 7;
/** Số tiền (lỗ / chênh phí / chi ads) từ mức này trở lên → nâng severity lên high. */
const HIGH_MONEY_THRESHOLD = 500_000;

// ── Ngưỡng cảnh báo Ads đột biến ──
/** Chi ads ngày gần nhất ≥ 1.5× trung bình 7 ngày trước = đột biến. */
const ADS_SPIKE_RATIO = 1.5;
/** Dưới mức này/ngày thì bỏ qua (tránh báo vặt shop chạy ads nhỏ). */
const ADS_MIN_SPEND = 100_000;
const ADS_BASELINE_DAYS = 7;
/** Đơn ngày spike phải TĂNG quá hệ số này so với TB thì mới coi là "ads hiệu quả" (bỏ qua). */
const ADS_ORDER_GROWTH_OK = 1.2;

/** Số nhịp auto-sync (10'/nhịp) lỗi LIÊN TIẾP thì báo "sàn trễ đồng bộ". */
const SYNC_STALL_THRESHOLD = 3;

// ── Ngưỡng Trợ lý quảng cáo Shopee (verdict rule engine GĐ2 → Trung tâm điều hành) ──
/** Ví ads dự kiến cạn dưới mức này (giờ) thì phát cảnh báo Low Balance — nguồn config/ads-cadence.ts. */
const ADS_WALLET_LOW_HOURS = ADS_CADENCE.WALLET_LOW_HOURS;

const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

/** Nhãn sàn hiển thị trong câu cảnh báo. */
const CHANNEL_LABEL: Record<string, string> = {
  SHOPEE: "Shopee",
  LAZADA: "Lazada",
  TIKTOK: "TikTok Shop",
  OFFLINE: "Offline",
};

/**
 * Một ĐƠN HÀNG liên quan tới cảnh báo (09/10/2026 — anh Trung: thông báo tài
 * chính phải kèm mã đơn + nút sao chép, khách hỏi "đơn nào? xem ở đâu?").
 * `code` = mã đơn TRÊN SÀN (khách tra Seller Center bằng mã này); `amount` =
 * số tiền của đơn trong ngữ cảnh cảnh báo (chênh ship / treo / lỗ…), dùng để
 * xếp đơn nhiều tiền nhất lên đầu. Bản sao chữ, không giữ quan hệ — đơn bị xóa
 * theo gian thì nhật ký vẫn còn mã.
 */
export interface AlertOrderRef {
  code: string;
  channelName: string;
  shopName: string | null;
  amount: number;
}

/** Trần số mã đơn đính kèm một cảnh báo — thẻ lẫn nhật ký in 3 mã, phần còn
 *  lại là "+N đơn khác" dẫn tới trang xử lý (anh Trung 09/10: "khoảng 3 mã rồi
 *  +N thôi, đừng liệt kê hết"). Đủ để khách biết đơn nào mà payload không phình
 *  theo shop lớn (cảnh báo gộp có thể hàng trăm đơn). */
export const ALERT_REF_LIMIT = 3;

/** Một điều kiện sự cố mà detector phát hiện được (chưa gắn với DB). */
export interface DetectedAlert {
  type: string;
  dedupeKey: string;
  tag: "inventory" | "finance" | "channel" | "ads" | "tax";
  severity: "high" | "medium" | "low";
  title: string;
  summary: string;
  /** Đơn liên quan, nhiều tiền nhất trước, tối đa ALERT_REF_LIMIT. */
  refs?: AlertOrderRef[];
  /** Tổng số đơn thật sự liên quan (≥ refs.length) — để in "+N đơn khác". */
  refTotal?: number;
  /** ActionParams cho nút xử lý phía frontend — deep-link nội bộ, hoặc
   *  "ads-resume" = nút Bật lại chiến dịch Trợ lý đã dừng (gọi sàn thật).
   *  `source` = nhãn sàn phát sinh cảnh báo (badge "Shopee"/"TikTok"… trên thẻ). */
  payload: {
    kind: "navigate" | "ads-resume";
    href: string;
    label: string;
    source?: string;
    campaignRowId?: string;
    platform?: "shopee" | "lazada";
  };
}

// ─────────────────────────── DETECTORS ───────────────────────────

/**
 * Xếp đơn nhiều tiền nhất lên đầu rồi cắt theo trần — luật THUẦN dùng chung
 * cho mọi detector có danh sách đơn (test không cần DB).
 */
export function pickTopOrderRefs(refs: AlertOrderRef[], limit = ALERT_REF_LIMIT): AlertOrderRef[] {
  return [...refs].sort((a, b) => b.amount - a.amount).slice(0, Math.max(0, limit));
}

/** Điều kiện "sản phẩm kho đang bán mà hết tồn khả dụng" — MỘT chỗ cho cả câu cổng lẫn câu chính. */
const OUT_OF_STOCK = Prisma.sql`p."isActive" AND p."quantityInStock" - p."holdQuantity" <= 0`;
/** Gian được tính cảnh báo cháy hàng — MỘT chỗ cho cả câu cổng lẫn câu chính. */
const ALERTABLE_CHANNEL = Prisma.sql`c.status::text = 'ACTIVE' AND c."channelName"::text <> 'OFFLINE'`;

/**
 * CỔNG của cảnh báo cháy hàng (lát 4.2, 12/12/2026): "chủ shop này có sản phẩm kho nào hết tồn MÀ đang nối
 * vào gian đang hoạt động không?" — hỏi câu này TRƯỚC, không có thì khỏi đụng tới bảng đơn.
 *
 * Vì sao: câu chính bên dưới phải gom "sản phẩm có đơn trong 30 ngày" = đọc MỌI đơn 30 ngày của chủ shop kèm
 * dòng hàng, dù chủ shop không dùng kho. Đo production 11–12/12: shop 41 nghìn đơn / 30 ngày, không có sản
 * phẩm kho nào → 204 nghìn trang (1,6 GB), 11,4 giây mỗi lượt để ra 0 dòng; chỉ 37 / 282 chủ shop có hàng
 * hết đang nối gian, họ chiếm 14 % số đơn 30 ngày. Câu này là câu đọc đĩa nhiều nhất còn lại sau lát 4.1
 * (3,9 GB / giờ, 7 % tổng đọc đĩa của database).
 *
 * Hai bước, CASE ép thứ tự (đo trên production cho cả 282 chủ shop: 10,7 nghìn trang một vòng):
 *  1) Có sản phẩm kho nào hết tồn không — đi chỉ mục Product(userId), dừng ở dòng đầu. Chủ shop không dùng
 *     kho (đa số) dừng ở đây sau vài trang, KHÔNG phải lội qua danh mục sàn chưa nối của họ.
 *  2) Có cái nào trong số đó đang nối gian hoạt động không — cùng phép nối gian → dòng sàn → sản phẩm kho của
 *     câu chính, dừng ở dòng đầu.
 * Bước 1 thêm điều kiện sản phẩm thuộc chính chủ shop; mã nối kho chỉ nối trong cùng chủ shop (production
 * 12/12: 0 dòng nối chéo chủ) nên không đổi kết quả.
 */
export function stockoutGateSql(ownerId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM "Product" p WHERE p."userId" = ${ownerId} AND ${OUT_OF_STOCK}
      ) THEN false
      ELSE EXISTS (
        SELECT 1
        FROM "ChannelProduct" cp
        JOIN "Channel" c ON c.id = cp."channelId"
        JOIN "Product" p ON p.id = cp."productId"
        WHERE c."userId" = ${ownerId} AND ${ALERTABLE_CHANNEL} AND ${OUT_OF_STOCK}
      )
    END AS has`;
}

/** Câu chính của cảnh báo cháy hàng: mỗi gian một dòng (số SKU + 3 mã đầu). Không đổi từ 03/11/2026. */
export function stockoutSql(ownerId: string, since: Date): Prisma.Sql {
  return Prisma.sql`
    WITH selling AS (
      SELECT DISTINCT oi."productId" AS id
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      JOIN "Channel" oc ON oc.id = o."channelId"
      WHERE oc."userId" = ${ownerId}
        AND o."createdAt" >= ${since}::timestamp
        AND oi."productId" IS NOT NULL
    )
    SELECT c.id AS "channelId", c."shopName", c."channelName"::text AS "channelName",
           count(DISTINCT p."skuCode")::int AS total,
           (array_agg(DISTINCT p."skuCode"))[1:3] AS head
    FROM "ChannelProduct" cp
    JOIN "Channel" c ON c.id = cp."channelId"
    JOIN "Product" p ON p.id = cp."productId"
    JOIN selling s ON s.id = p.id
    WHERE c."userId" = ${ownerId}
      AND ${ALERTABLE_CHANNEL}
      AND ${OUT_OF_STOCK}
    GROUP BY c.id, c."shopName", c."channelName"`;
}

/** Tắt gấp câu cổng (về đúng cách chạy trước 12/12/2026): OPS_STOCKOUT_GATE_OFF=1. */
export function stockoutGateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.OPS_STOCKOUT_GATE_OFF ?? "").trim() !== "1";
}

/**
 * CHÁY HÀNG: SKU liên kết kho vật lý, CÓ phát sinh đơn trong 30 ngày (đang bán
 * thật) nhưng tồn khả dụng ≤ 0 → đang mất doanh thu từng giờ. Gom theo GIAN để
 * một gian nhiều SKU cháy chỉ chiếm một thẻ.
 */
export async function detectStockouts(ownerId: string): Promise<DetectedAlert[]> {
  // ★ 03/11/2026 — GỐC WEB CHẾT VÌ KHÁCH NHIỀU SKU: bản cũ tải MỌI SKU đã nối kèm sản phẩm kho vào RAM rồi
  // lọc, chạy ngay trong GET /command-center/state (mở Tổng quan). Khách 57.877 dòng / 43.912 sản phẩm: đo
  // lại trên DB dev RSS tăng 206 MB một lượt, cộng nền ~330 MB là vượt trần 512 MB; mốc chống quét lại nằm
  // trong RAM nên web lên lại là quét lại, thành vòng chết. Nay gom hẳn trong DB, web chỉ nhận mỗi gian một dòng.
  // ★ 12/12/2026 (lát 4.2) — hỏi câu cổng trước: không có hàng hết đang nối gian thì không đọc bảng đơn.
  if (stockoutGateEnabled()) {
    const gate = await prisma.$queryRaw<{ has: boolean }[]>(stockoutGateSql(ownerId));
    if (gate[0]?.has !== true) return [];
  }
  const rows = await prisma.$queryRaw<
    { channelId: string; shopName: string; channelName: string; total: number; head: string[] }[]
  >(stockoutSql(ownerId, daysAgo(SELLING_WINDOW_DAYS)));
  const byChannel = new Map(
    rows.map((r) => [
      r.channelId,
      { shopName: r.shopName, channelName: r.channelName, total: r.total, head: r.head },
    ])
  );

  const alerts: DetectedAlert[] = [];
  for (const [channelId, g] of byChannel) {
    const head = g.head.join(", ");
    const more = g.total > 3 ? ` +${g.total - 3} SKU khác` : "";
    alerts.push({
      type: "stockout",
      dedupeKey: channelId,
      tag: "inventory",
      severity: "high",
      // 25/10/2026: tiêu đề nói VÌ SAO đáng bận tâm (khách vẫn đang mua) + máy sẽ làm gì tiếp (tự đẩy tồn).
      title:
        g.total > 1
          ? `${g.total} SKU hết hàng nhưng khách vẫn đang mua — đang mất đơn trên gian "${g.shopName}"`
          : `${g.head[0]} hết hàng nhưng khách vẫn đang mua — đang mất đơn trên gian "${g.shopName}"`,
      summary: `${CHANNEL_LABEL[g.channelName] ?? g.channelName}: ${head}${more} có đơn trong ${SELLING_WINDOW_DAYS} ngày qua nhưng tồn khả dụng đã hết. Chỉ cần nhập kho — Hubsell tự đẩy tồn lên sàn mở bán lại, không phải vào sàn sửa tay.`,
      payload: { kind: "navigate", href: "/products", label: "Kiểm tra tồn kho" },
    });
  }
  return alerts;
}

/**
 * SẮP HẾT HÀNG THEO NGƯỠNG (05/09): chủ shop đặt ngưỡng (riêng SKU hoặc mặc
 * định shop); tồn khả dụng ≤ ngưỡng → mỗi SKU một thẻ (dedupeKey = productId),
 * nhập thêm vượt ngưỡng là scan tự AUTO_CLOSED. Đường sự kiện checkLowStock()
 * bên dưới báo ngay; detector này là lưới an toàn + dọn thẻ. Ngưỡng 0 = tắt.
 */
export async function detectLowStock(ownerId: string): Promise<DetectedAlert[]> {
  const setting = await prisma.shopSyncSetting.findUnique({
    where: { userId: ownerId },
    select: { lowStockDefault: true },
  });
  const shopDefault = setting?.lowStockDefault ?? 0;
  // Lọc ngay trong DB, cùng công thức với isLowStock (03/11/2026): shop có đặt mặc định thì bản cũ tải mọi
  // sản phẩm đang bán vào RAM web. SKU đã ngừng kinh doanh thì hết hàng là bình thường, không báo (24/09).
  const products = await prisma.$queryRaw<
    {
      id: string;
      skuCode: string;
      productName: string;
      quantityInStock: number;
      holdQuantity: number;
      lowStockThreshold: number | null;
    }[]
  >(Prisma.sql`
    SELECT id, "skuCode", "productName", "quantityInStock", "holdQuantity", "lowStockThreshold"
    FROM "Product"
    WHERE "userId" = ${ownerId}
      AND "isActive"
      AND COALESCE("lowStockThreshold", ${shopDefault}::int) > 0
      AND "quantityInStock" - "holdQuantity" <= COALESCE("lowStockThreshold", ${shopDefault}::int)`);
  return products
    .filter((p) => isLowStock(p, shopDefault))
    .map((p) => buildLowStockAlert(p, effectiveLowStockThreshold(p, shopDefault)));
}

/**
 * ĐƯỜNG SỰ KIỆN cảnh báo sắp hết hàng — gọi sau MỖI biến động kho (qua cửa
 * enqueueStockPush) với đúng các SKU vừa đổi: rơi qua ngưỡng → mở/tái mở thẻ
 * + chuông NGAY; vượt lên trên ngưỡng → đóng thẻ ngay. Cùng công thức với
 * detector nên vòng quét sau không "cãi" lại. Best-effort, không ném.
 */
export async function checkLowStock(productIds: string[]): Promise<void> {
  try {
    const ids = [...new Set(productIds)].filter(Boolean);
    if (ids.length === 0) return;
    const products = await prisma.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        userId: true,
        skuCode: true,
        productName: true,
        quantityInStock: true,
        holdQuantity: true,
        lowStockThreshold: true,
      },
    });
    if (products.length === 0) return;
    const ownerIds = [...new Set(products.map((p) => p.userId))];
    const settings = await prisma.shopSyncSetting.findMany({
      where: { userId: { in: ownerIds } },
      select: { userId: true, lowStockDefault: true },
    });
    const defaultByOwner = new Map(settings.map((s) => [s.userId, s.lowStockDefault]));

    for (const p of products) {
      const shopDefault = defaultByOwner.get(p.userId) ?? 0;
      if (isLowStock(p, shopDefault)) {
        await applyDetectedAlert(
          p.userId,
          buildLowStockAlert(p, effectiveLowStockThreshold(p, shopDefault))
        );
      } else {
        await closeOpsAlert(p.userId, LOW_STOCK_ALERT_TYPE, p.id);
      }
    }
  } catch (err) {
    console.error("[Ops-alerts] checkLowStock lỗi:", (err as Error).message);
  }
}

/**
 * GIAN MẤT KẾT NỐI: status DISCONNECTED (hết hạn uỷ quyền do cron token-refresh
 * đánh dấu, hoặc chủ shop tự ngắt rồi quên) — đơn mới và tồn kho KHÔNG đồng bộ.
 */
async function detectDisconnectedChannels(ownerId: string): Promise<DetectedAlert[]> {
  const channels = await prisma.channel.findMany({
    where: {
      userId: ownerId,
      status: "DISCONNECTED",
      refreshToken: { not: null },
      channelName: { not: ChannelName.OFFLINE },
    },
    select: { id: true, shopName: true, channelName: true },
  });

  return channels.map((c) => ({
    type: "channel-disconnected",
    dedupeKey: c.id,
    tag: "channel" as const,
    severity: "high" as const,
    title: `Gian "${c.shopName}" (${CHANNEL_LABEL[c.channelName] ?? c.channelName}) đang mất kết nối`,
    summary:
      "Hết hạn uỷ quyền hoặc đã ngắt kết nối — đơn mới, tồn kho và đối soát KHÔNG được đồng bộ. Kết nối lại để tránh sót đơn.",
    payload: { kind: "navigate", href: "/channels", label: "Kết nối lại gian" },
  }));
}

// ── HUBSELL ADS: gian Shopee chưa / hết ủy quyền app quảng cáo riêng (17/09/2026) ──
//
// App Hubsell Ads (Ads Service) Live → mọi gian Shopee phải ủy quyền THÊM một
// lần cho app này thì Trợ lý quảng cáo mới đọc được chi phí, chiến dịch, ví và
// mới tạm dừng được campaign cắn tiền. Gian chưa nối bị worker bỏ qua LẶNG LẼ
// (đúng ý: không đẻ log lỗi), nên seller không mở trang Trợ lý sẽ không biết
// số ads đã đứng — thẻ này là đường báo chủ động duy nhất.
//
// Chỉ réo gian THẬT SỰ chạy ads (có chi ads hoặc campaign trong 30 ngày):
// gian chưa từng chạy ads thì thẻ mời trên trang Trợ lý là đủ, không làm phiền.
// Hết hạn (DISCONNECTED) thì luôn réo — đã từng nối tức là có dùng.
//
// 30/10/2026 — lỗ hổng: "đang chạy ads" đọc AdSpend/AdsCampaign của gian, hai bảng
// này chỉ có số SAU KHI nối → gian chưa từng nối không bao giờ được nhắc (khách
// phamgiathang: Shopee nối 27/10, 3.891 đơn về, không thấy tiền ads trong báo cáo).
// Thêm nhánh "new_shop": gian Shopee mới nối app chính trong HUBSELL_ADS_NEW_SHOP_DAYS
// ngày mà chưa ủy quyền → thẻ nhắc mức medium, tự đóng khi hết cửa sổ (điều kiện mất
// → AUTO_CLOSED theo luật chung). Gian cũ chưa từng nối vẫn không bị réo.

export type HubsellAdsLinkGap = "not_linked" | "expired" | "new_shop";

/** Thẻ "cần kết nối / kết nối lại Hubsell Ads" — THUẦN, vitest đánh thẳng. */
export function buildHubsellAdsLinkAlert(
  shop: { channelId: string; shopName: string },
  gap: HubsellAdsLinkGap,
  lastAdsSyncAt: Date | null
): DetectedAlert {
  const href = `/ads/shopee?channelId=${shop.channelId}`;
  const stale = lastAdsSyncAt
    ? ` Số liệu quảng cáo đang đứng ở ${vnTimeText(lastAdsSyncAt)}.`
    : "";
  const base = { dedupeKey: shop.channelId, tag: "ads" as const, severity: "high" as const };
  if (gap === "expired") {
    return {
      ...base,
      type: "ads-app-expired",
      title: `Ủy quyền Hubsell Ads của gian "${shop.shopName}" đã hết hạn`,
      summary:
        `Shopee thu hồi phiên của ứng dụng quảng cáo — Trợ lý không còn đọc được chi phí, ` +
        `chiến dịch, ví ads và KHÔNG tạm dừng được chiến dịch cắn tiền.${stale} ` +
        `Kết nối lại một lần (~30 giây), đơn hàng và kho không ảnh hưởng.`,
      payload: { kind: "navigate", href, label: "Kết nối lại Hubsell Ads", source: "Shopee" },
    };
  }
  if (gap === "new_shop") {
    return {
      ...base,
      severity: "medium" as const,
      type: "ads-app-not-linked",
      title: `Gian "${shop.shopName}" mới nối — kết nối thêm Hubsell Ads để tiền quảng cáo vào báo cáo`,
      summary:
        `Đơn hàng, kho và tài chính của gian đã về. Riêng chi phí quảng cáo Shopee phải đi qua ` +
        `ứng dụng riêng "Hubsell Ads" (Shopee tách quyền), gian chưa ủy quyền nên Báo cáo dòng tiền ` +
        `chưa có tiền ads và Trợ lý quảng cáo chưa đọc được chiến dịch. Nếu gian có chạy quảng cáo, ` +
        `kết nối một lần (~30 giây). Không chạy quảng cáo thì bỏ qua, thẻ tự ẩn sau ${HUBSELL_ADS_NEW_SHOP_DAYS} ngày.`,
      payload: { kind: "navigate", href, label: "Kết nối Hubsell Ads", source: "Shopee" },
    };
  }
  return {
    ...base,
    type: "ads-app-not-linked",
    title: `Gian "${shop.shopName}" cần kết nối Hubsell Ads để Trợ lý quảng cáo tiếp tục`,
    summary:
      `Shopee tách quyền quảng cáo sang ứng dụng riêng "Hubsell Ads". Gian này đang chạy ` +
      `quảng cáo nhưng chưa ủy quyền cho ứng dụng đó, nên chi phí ads, chiến dịch, ví và ` +
      `cảnh báo cắn tiền đã ngừng cập nhật.${stale} Kết nối một lần (~30 giây), ` +
      `đơn hàng, kho và tài chính không ảnh hưởng.`,
    payload: { kind: "navigate", href, label: "Kết nối Hubsell Ads", source: "Shopee" },
  };
}

/** Gian có chi ads hoặc có campaign trong 30 ngày → seller thật sự chạy quảng cáo. */
async function channelUsesAdsRecently(channelId: string): Promise<boolean> {
  const [spend, campaigns] = await Promise.all([
    prisma.adSpend.count({
      where: { channelId, date: { gte: daysAgo(30) }, amount: { gt: 0 } },
    }),
    prisma.adsCampaign.count({
      where: { channelId, status: { in: ["ongoing", "scheduled", "paused"] } },
    }),
  ]);
  return spend > 0 || campaigns > 0;
}

/** DETECTOR: gian Shopee đang chạy ads mà chưa nối / hết hạn ủy quyền Hubsell Ads. */
async function detectHubsellAdsLinkGaps(ownerId: string): Promise<DetectedAlert[]> {
  if (!isHubsellAdsConfigured()) return [];
  const channels = await prisma.channel.findMany({
    where: {
      userId: ownerId,
      status: "ACTIVE",
      channelName: ChannelName.SHOPEE,
      externalShopId: { not: null },
    },
    select: {
      id: true,
      shopName: true,
      lastAdsSyncAt: true,
      createdAt: true,
      appAuths: { where: { app: ChannelAppKind.HUBSELL_ADS }, select: { status: true } },
    },
  });
  const newSince = daysAgo(HUBSELL_ADS_NEW_SHOP_DAYS);
  const alerts: DetectedAlert[] = [];
  for (const c of channels) {
    const auth = c.appAuths[0];
    if (auth?.status === "ACTIVE") continue;
    const gap = auth ? "expired" : await hubsellAdsNeverLinkedGap(c, newSince);
    if (!gap) continue;
    alerts.push(buildHubsellAdsLinkAlert({ channelId: c.id, shopName: c.shopName }, gap, c.lastAdsSyncAt));
  }
  return alerts;
}

/**
 * Gian chưa từng nối Hubsell Ads: đang chạy ads (số còn trong DB từ thời app chính)
 * → "not_linked" (high); mới nối app chính trong cửa sổ → "new_shop" (medium);
 * còn lại → null (không làm phiền). Tiêm hàm hỏi DB để vitest đánh thẳng.
 */
export async function hubsellAdsNeverLinkedGap(
  c: { id: string; createdAt: Date },
  newSince: Date,
  usesAdsRecently: (channelId: string) => Promise<boolean> = channelUsesAdsRecently
): Promise<HubsellAdsLinkGap | null> {
  if (await usesAdsRecently(c.id)) return "not_linked";
  if (c.createdAt >= newSince) return "new_shop";
  return null;
}

/**
 * ĐƠN LỖ: đơn Đã giao trong 7 ngày có lợi nhuận < 0 (số từ computePnlRow —
 * cùng nguồn với trang Đơn lỗ). Một thẻ tổng hợp, bấm vào xem từng đơn.
 */
async function detectLossOrders(ownerId: string): Promise<DetectedAlert[]> {
  // ĐÓNG BĂNG 27/11/2026 (anh Trung, cờ ở lib/finance-views.ts): trang đích đã ẩn,
  // bộ dò thôi đọc sổ cái ở mỗi vòng quét. Thẻ đang mở tự AUTO_CLOSED ở vòng kế.
  if (!LOSS_ORDERS_ALERT_FEATURE) return [];
  // CÙNG NGUỒN + CÙNG LUẬT với trang Đơn lỗ (orders-analysis): lãi < 0 là LỖ
  // (anh Trung chốt 30/09/2026), KHÔNG loại đơn thiếu giá vốn — thiếu giá vốn mà
  // vẫn âm nghĩa là phí sàn đã ăn hết doanh thu, càng phải báo. Thẻ nói N đơn
  // thì trang mở ra cũng đúng N. Chỉ cần số đếm (limit 0): từ 30/09/2026 đọc
  // bằng một câu SELECT trên sổ cái đơn thay vì kéo đơn 7 ngày của mọi chủ shop
  // lên RAM ở mỗi lượt quét.
  // limit = ALERT_REF_LIMIT: cùng câu đếm, kèm vài dòng lỗ nặng nhất để thẻ
  // và nhật ký nêu được mã đơn (danh sách có thể lẫn đơn thiếu giá vốn → lọc).
  const stats = await loadLossOrders(
    { userId: ownerId },
    { gte: daysAgo(LOSS_WINDOW_DAYS), lte: new Date() },
    ALERT_REF_LIMIT
  );
  if (stats.lossCount === 0) return [];

  const lossCount = stats.lossCount;
  const totalLoss = stats.totalLoss;
  const refs = pickTopOrderRefs(
    stats.items
      .filter((o) => !o.missingCostPrice && o.profitAfterTax < 0)
      .map((o) => ({
        code: o.orderCode,
        channelName: o.channelName,
        shopName: o.shopName,
        amount: Math.abs(o.profitAfterTax),
      }))
  );
  return [
    {
      type: "loss-orders",
      dedupeKey: "rolling-7d",
      tag: "finance",
      severity: totalLoss >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `Hubsell soi sao kê: ${lossCount} đơn giao gần đây bị LỖ — tổng ${vnd(totalLoss)}`,
      summary: `Trong ${LOSS_WINDOW_DAYS} ngày qua có ${lossCount} đơn Đã giao lợi nhuận âm (phí thật từ sao kê sàn). Bấm xem từng đơn lỗ do giá vốn hay do phí sàn để điều chỉnh giá bán.`,
      refs,
      refTotal: lossCount,
      // Route mới sau điều chuyển menu 08/08; /finance/loss-orders cũ vẫn redirect
      payload: {
        kind: "navigate",
        href: "/operations-assistant/loss-orders",
        label: "Xem đơn lỗ",
      },
    },
  ];
}

/**
 * CHÊNH PHÍ SHIP: đơn bị sàn trừ phí vận chuyển NHIỀU HƠN mức báo ban đầu và
 * còn ở trạng thái "Chờ khiếu nại" — tiền đòi lại được nếu khiếu nại sớm.
 */
async function detectShippingFeeDiff(ownerId: string): Promise<DetectedAlert[]> {
  // Hỏi đúng tập "lệch phí ship, chờ khiếu nại" qua chỉ mục một phần (services/ops-alert-order-queries.ts, lát L2).
  const since = daysAgo(SHIPPING_WINDOW_DAYS);
  const { count, total } = await shipDiffSummary(ownerId, since);
  if (count === 0) return [];
  const refs = await shipDiffRefs(ownerId, since, ALERT_REF_LIMIT);

  return [
    {
      type: "shipping-fee-diff",
      dedupeKey: "rolling-30d",
      tag: "finance",
      severity: total >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `Hubsell phát hiện ${count} đơn bị sàn trừ THÊM phí ship — ${vnd(total)} có thể đòi lại`,
      summary: `${SHIPPING_WINDOW_DAYS} ngày qua sàn khấu trừ phí vận chuyển cao hơn mức báo ban đầu trên ${count} đơn. Khiếu nại sớm để đòi lại tiền trước khi quá hạn đối soát.`,
      refs,
      refTotal: count,
      // Route mới sau điều chuyển menu 08/08; /finance/shipping-alerts cũ vẫn redirect
      payload: {
        kind: "navigate",
        href: "/warehouse/shipping-alerts",
        label: "Mở Đối soát phí ship",
      },
    },
  ];
}

// ── Ngưỡng Kiểm toán phí sàn (đồng bộ với routes/finance.ts — sửa là sửa CẢ HAI) ──
/** Khoản sàn trả thiếu dưới mức này coi là lệch vặt, không báo. */
const FEE_AUDIT_SHORTFALL_MIN = 1_000;
/** Rổ "quá hạn chưa trả": quá N ngày từ mốc giao thành công. */
const FEE_AUDIT_PENDING_DAYS = 7;
/** Đơn cũ chưa có mốc giao — đếm từ ngày đặt với biên rộng hơn hẳn. */
const FEE_AUDIT_FALLBACK_DAYS = 21;
/** Trần tuổi đơn của rổ "quá hạn chưa trả" — đơn cổ hơn cửa sổ đối soát 90
 *  ngày của worker thì sàn không còn sao kê để giải ngân, báo là báo oan. */
const FEE_AUDIT_MAX_AGE_DAYS = 90;

/**
 * KIỂM TOÁN PHÍ SÀN (rổ #2 + #3 — rổ #1 truy thu ship đã có detectShippingFeeDiff):
 *   · "sàn trả THIẾU": payout thật thấp hơn số ước tính CỦA CHÍNH SÀN đã snapshot
 *     trước giải ngân (payoutShortfall, ghi ở syncShopeeSettlements), còn CHO_XU_LY.
 *   · "giao xong QUÁ HẠN chưa trả": đơn DELIVERED không hoàn, chưa isSettled,
 *     quá hạn từ mốc giao — chỉ soi Shopee/Lazada (sàn có luồng đối soát thật).
 */
async function detectFeeAudit(ownerId: string): Promise<DetectedAlert[]> {
  const alerts: DetectedAlert[] = [];

  // Ba câu dưới hỏi đúng "điều kiện hiếm" qua chỉ mục một phần (services/ops-alert-order-queries.ts, lát L2).
  const shortSince = daysAgo(SHIPPING_WINDOW_DAYS);
  const short = await payoutShortSummary(ownerId, FEE_AUDIT_SHORTFALL_MIN, shortSince);
  if (short.count > 0) {
    const total = short.total;
    const refs = await payoutShortRefs(ownerId, FEE_AUDIT_SHORTFALL_MIN, shortSince, ALERT_REF_LIMIT);
    alerts.push({
      type: "fee-audit-shortfall",
      dedupeKey: "rolling-30d",
      tag: "finance",
      severity: total >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      // Giọng NGHI VẤN, không phải kết luận (chốt 01/09): xúi seller khiếu nại
      // sai một lần là mất niềm tin cả radar — hướng dẫn đối chiếu trước.
      title: `Hubsell đối soát: ${short.count} đơn nghi sàn trả thiếu so với số sàn ước tính — chênh ${vnd(total)}`,
      summary: `Tiền giải ngân thực tế thấp hơn số Shopee tự ước tính trên ${short.count} đơn, so theo từng loại phí (đã loại đơn hoàn tiền và khoản chỉ chốt lúc quyết toán). Mở Kiểm toán phí sàn xem chênh từng loại phí, đối chiếu chi tiết quyết toán trên Seller Center rồi hãy quyết định khiếu nại.`,
      refs,
      refTotal: short.count,
      payload: {
        kind: "navigate",
        href: "/finance/fee-audit?tab=payout",
        label: "Mở Kiểm toán phí sàn",
      },
    });
  }

  const now = Date.now();
  // Trần tuổi áp cho CẢ hai nhánh quá hạn: đơn cũ hơn cửa sổ đối soát 90 ngày thì sàn không còn sao kê để trả.
  const pendingWindow = {
    since: daysAgo(FEE_AUDIT_MAX_AGE_DAYS),
    deliveredBefore: new Date(now - FEE_AUDIT_PENDING_DAYS * DAY_MS),
    createdBefore: new Date(now - FEE_AUDIT_FALLBACK_DAYS * DAY_MS),
  };
  // Số tiền treo của một đơn = expectedPayout, chưa có thì totalAmount — một câu gộp trong database.
  const pending = await pendingPayoutSummary(ownerId, pendingWindow);
  const pendingCount = pending.count;
  if (pendingCount > 0) {
    const total = pending.total;
    const refs = await pendingPayoutRefs(ownerId, pendingWindow, ALERT_REF_LIMIT);
    alerts.push({
      type: "fee-audit-pending",
      dedupeKey: "overdue",
      tag: "finance",
      severity: total >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `Hubsell đối soát: ${pendingCount} đơn giao xong đã lâu mà sàn CHƯA trả — ${vnd(total)} đang treo`,
      summary: `Đơn giao thành công quá ${FEE_AUDIT_PENDING_DAYS} ngày nhưng chưa thấy sàn giải ngân. Kiểm tra ví sàn/đối soát — tiền treo lâu có thể là đơn bị sàn giữ lại hoặc lỗi đối soát.`,
      refs,
      refTotal: pendingCount,
      payload: {
        kind: "navigate",
        href: "/finance/fee-audit?tab=pending",
        label: "Mở Kiểm toán phí sàn",
      },
    });
  }

  return alerts;
}

/**
 * SỔ KOC — BÙNG MẪU: phiếu hàng mẫu đã gửi, quá hạn lên bài (postDeadlineAt)
 * mà KOC vẫn im lặng. Mỗi phiếu quá hạn là tiền mẫu (giá vốn + ship) đang có
 * nguy cơ mất trắng — nhắc chủ shop đòi bài hoặc đánh dấu bùng + blacklist.
 */
async function detectKocSampleOverdue(ownerId: string): Promise<DetectedAlert[]> {
  const overdue = await prisma.kocSampleShipment.findMany({
    where: {
      ownerId,
      status: KocSampleStatus.WAITING,
      postDeadlineAt: { lt: new Date() },
    },
    select: { cost: true },
  });
  if (overdue.length === 0) return [];
  const total = overdue.reduce((s, x) => s + Number(x.cost), 0);
  return [
    {
      type: "koc-sample-overdue",
      dedupeKey: "overdue",
      tag: "finance",
      severity: total >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `${overdue.length} KOC quá hạn chưa đăng bài sau khi nhận mẫu — ${vnd(total)} tiền mẫu đang treo`,
      summary:
        "Hàng mẫu đã gửi nhưng quá hạn lên bài mà chưa thấy content. Nhắn đòi bài sớm, hoặc đánh dấu BÙNG để đưa KOC vào danh sách đen — lần sau hệ thống tự chặn gửi mẫu.",
      payload: {
        kind: "navigate",
        href: "/koc-marketing/samples?overdue=1",
        label: "Mở Sổ hàng mẫu",
      },
    },
  ];
}

/**
 * SÀN TRỄ ĐỒNG BỘ: worker order-auto-sync (10'/nhịp) lỗi liên tiếp ≥ 3 nhịp
 * với một gian ACTIVE (~30 phút không kéo được đơn) — đơn mới đang KHÔNG về
 * Hubsell. Sync thành công là syncFailCount reset 0 → thẻ tự đóng.
 */
async function detectSyncStalled(ownerId: string): Promise<DetectedAlert[]> {
  const channels = await prisma.channel.findMany({
    where: {
      userId: ownerId,
      status: "ACTIVE",
      syncFailCount: { gte: SYNC_STALL_THRESHOLD },
      channelName: { not: ChannelName.OFFLINE },
    },
    select: {
      id: true,
      shopName: true,
      channelName: true,
      syncFailCount: true,
      lastSyncError: true,
      lastSyncAt: true,
    },
  });

  return channels.map((c) => {
    const lastOk = c.lastSyncAt
      ? `Lần đồng bộ thành công gần nhất: ${c.lastSyncAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}.`
      : "Chưa có lần đồng bộ thành công nào.";
    return {
      type: "channel-sync-stalled",
      dedupeKey: c.id,
      tag: "channel" as const,
      severity: "high" as const,
      title: `Gian "${c.shopName}" (${CHANNEL_LABEL[c.channelName] ?? c.channelName}) trễ đồng bộ đơn — ${c.syncFailCount} nhịp lỗi liên tiếp`,
      summary: `Đơn mới đang KHÔNG kéo về được Hubsell. ${humanizeOrderSyncError(c.lastSyncError) ?? `Lỗi gần nhất: ${c.lastSyncError ?? "không rõ"}. Kiểm tra kết nối/uỷ quyền gian hàng.`} ${lastOk}`,
      payload: { kind: "navigate" as const, href: "/channels", label: "Kiểm tra gian hàng" },
    };
  });
}

/**
 * ADS ĐỘT BIẾN NHƯNG CHUYỂN ĐỔI THẤP: chi ads Shopee (bảng AdSpend, xung ads ghi
 * hôm nay mỗi 30') của ngày gần nhất ≥ 1.5× trung bình 7 ngày trước, nhưng số đơn trong
 * ngày KHÔNG tăng tương ứng. Hubsell chưa điều khiển được ads sàn nên nút xử
 * lý là link mở Seller Center để seller tự kiểm tra chiến dịch.
 */
async function detectAdsSpike(ownerId: string): Promise<DetectedAlert[]> {
  // Gian đã sync được CHIẾN DỊCH ads → detectShopeeAdsAssistant bên dưới báo
  // spike theo TỪNG campaign (chính xác + deep-link nội bộ) — nhường, tránh
  // báo đúp cùng một hiện tượng. Detector này giữ vai trò lưới an toàn cho
  // gian chỉ có tổng chi AdSpend (Lazada/TikTok sau này, gian lỗi sync campaign).
  const campaignChannels = await prisma.adsCampaign.findMany({
    where: { channel: { userId: ownerId } },
    select: { channelId: true },
    distinct: ["channelId"],
  });
  const hasCampaignData = new Set(campaignChannels.map((r) => r.channelId));

  const rows = await prisma.adSpend.findMany({
    where: {
      channel: { userId: ownerId },
      date: { gte: daysAgo(ADS_BASELINE_DAYS + 3) },
    },
    select: {
      channelId: true,
      date: true,
      amount: true,
      channel: { select: { shopName: true, channelName: true } },
    },
  });
  if (rows.length === 0) return [];

  const byChannel = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byChannel.get(r.channelId) ?? [];
    list.push(r);
    byChannel.set(r.channelId, list);
  }

  const alerts: DetectedAlert[] = [];
  for (const [channelId, list] of byChannel) {
    if (hasCampaignData.has(channelId)) continue; // Trợ lý Shopee lo gian này
    // Ngày gần nhất CÓ chi tiêu — mốc so sánh (ngày hôm nay có thể mới sync một phần).
    const spendDays = list
      .filter((r) => Number(r.amount) > 0)
      .sort((a, b) => b.date.getTime() - a.date.getTime());
    if (spendDays.length === 0) continue;
    const latest = spendDays[0];
    const spend = Number(latest.amount);
    if (spend < ADS_MIN_SPEND) continue;

    // Trung bình 7 ngày TRƯỚC ngày spike (ngày không có dòng = chi 0).
    const baseStart = latest.date.getTime() - ADS_BASELINE_DAYS * DAY_MS;
    const baseline =
      list
        .filter((r) => r.date.getTime() >= baseStart && r.date < latest.date)
        .reduce((s, r) => s + Number(r.amount), 0) / ADS_BASELINE_DAYS;

    const isSpike =
      baseline > 0 ? spend >= baseline * ADS_SPIKE_RATIO : spend >= 2 * ADS_MIN_SPEND;
    if (!isSpike) continue;

    // Đơn của gian trong NGÀY spike (AdSpend.date theo múi giờ sàn — VN, UTC+7)
    // so với trung bình đơn/ngày của 7 ngày baseline. Đơn tăng theo thì thôi.
    const dayStart = new Date(latest.date.getTime() - 7 * 3_600_000);
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);
    const baseOrdersStart = new Date(dayStart.getTime() - ADS_BASELINE_DAYS * DAY_MS);
    const [ordersToday, ordersBase] = await Promise.all([
      prisma.order.count({
        where: { channelId, createdAt: { gte: dayStart, lt: dayEnd } },
      }),
      prisma.order.count({
        where: { channelId, createdAt: { gte: baseOrdersStart, lt: dayStart } },
      }),
    ]);
    const avgOrders = ordersBase / ADS_BASELINE_DAYS;
    if (ordersToday > avgOrders * ADS_ORDER_GROWTH_OK) continue; // ads đang ra đơn — không báo

    const dayKey = latest.date.toISOString().slice(0, 10);
    const dd = dayKey.slice(8, 10), mm = dayKey.slice(5, 7);
    alerts.push({
      type: "ads-spike",
      dedupeKey: `${channelId}:${dayKey}`,
      tag: "ads",
      severity: spend >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `Chi phí Ads gian "${latest.channel.shopName}" tăng đột biến — ${vnd(spend)} ngày ${dd}/${mm}`,
      summary: `Trung bình 7 ngày trước chỉ ${vnd(baseline)}/ngày, nhưng đơn trong ngày không tăng tương ứng (${ordersToday} đơn so với TB ${avgOrders.toFixed(1)}/ngày). Vào ${CHANNEL_LABEL[latest.channel.channelName] ?? "sàn"} Seller Center kiểm tra chiến dịch đang đốt tiền.`,
      payload: {
        kind: "navigate",
        href: "https://banhang.shopee.vn",
        label: "Mở Shopee Seller Center",
        source: CHANNEL_LABEL[latest.channel.channelName],
      },
    });
  }
  return alerts;
}

// ─────────── TRỢ LÝ QUẢNG CÁO SHOPEE → TRUNG TÂM ĐIỀU HÀNH ───────────
//
// Nguồn verdict là rule engine GĐ2 (computeChannelAdsInsights — CÙNG lõi với
// trang /ads/shopee và executor GĐ3, không tính lại luật). Chỉ đẩy 3 kịch bản
// "báo động đỏ" lên Trung tâm điều hành, GOM MỖI KỊCH BẢN MỘT THẺ/GIAN để
// không nhấn chìm cảnh báo KHO/TÀI CHÍNH (quyết định 10/08, anh Trung):
//   ads-spend-spike      = verdict spike (Q3 — vọt chi hôm nay, không bù nổi)
//   ads-zero-order-drain = pause_now nhánh zero_order (đốt tiền 0 đơn)
//   ads-roas-risk        = pause_now nhánh below_breakeven (ROAS dưới hòa vốn thật)
//   ads-low-balance      = ví ads dự kiến cạn < 24h (số dư gọi sống mỗi lượt quét)
// review/grace Ở LẠI trang /ads/shopee — vùng vàng không réo còi điều hành.
// Campaign chủ shop ĐÃ QUYẾT (decisionActive) bị loại từ nguồn → thẻ tự đóng.

/** Lát cắt tối giản của một campaign cho việc gom kịch bản — thuần để test. */
export interface ShopeeAdsCampaignSignal {
  campaignId: string;
  name: string;
  verdict: string | null;
  triggers: AssistantTrigger[];
  /** Chủ shop đã quyết trên /ads/shopee và verdict chưa đổi loại. */
  decisionActive: boolean;
  spendToday: number;
  spend7d: number;
}

export interface ShopeeAdsScenarioGroups {
  spendSpike: ShopeeAdsCampaignSignal[];
  zeroOrderDrain: ShopeeAdsCampaignSignal[];
  roasRisk: ShopeeAdsCampaignSignal[];
}

/**
 * Chia campaign vào 3 kịch bản báo động đỏ — mỗi campaign vào ĐÚNG MỘT nhóm
 * (dính cả zero_order lẫn below_breakeven thì xếp zero_order: 0 đơn là nặng hơn).
 */
export function groupShopeeAdsScenarios(
  campaigns: ShopeeAdsCampaignSignal[]
): ShopeeAdsScenarioGroups {
  const groups: ShopeeAdsScenarioGroups = {
    spendSpike: [],
    zeroOrderDrain: [],
    roasRisk: [],
  };
  for (const c of campaigns) {
    if (c.decisionActive) continue; // người đã quyết — máy không réo lại
    if (c.verdict === "spike") groups.spendSpike.push(c);
    else if (c.verdict === "pause_now") {
      if (c.triggers.includes("zero_order")) groups.zeroOrderDrain.push(c);
      else if (c.triggers.includes("below_breakeven")) groups.roasRisk.push(c);
    }
  }
  return groups;
}

/**
 * Ước số giờ còn lại của ví ads: số dư ÷ tốc độ đốt/giờ. Tốc độ đốt lấy MAX của
 * (chi hôm nay quy theo giờ đã trôi, trung bình 7 ngày ÷ 24) — lấy max để thận
 * trọng: sáng sớm chưa tiêu gì thì nhịp 7 ngày vẫn giữ mẫu, ngày đang vọt chi
 * thì nhịp hôm nay phản ánh đúng đám cháy. Không có nhịp đốt nào (> 0) → null.
 */
export function estimateAdsWalletHoursLeft(input: {
  balance: number;
  spendToday: number;
  /** Số giờ đã trôi của hôm nay theo GIỜ VN (kẹp tối thiểu 1 để khỏi chia 0). */
  hoursElapsedToday: number;
  avgDailySpend7d: number;
}): number | null {
  const todayRate = input.spendToday / Math.max(1, input.hoursElapsedToday);
  const burnPerHour = Math.max(todayRate, input.avgDailySpend7d / 24);
  if (burnPerHour <= 0) return null;
  return input.balance / burnPerHour;
}

/** Số giờ đã trôi của hôm nay theo giờ VN (server Render chạy UTC). */
function hoursElapsedTodayVN(): number {
  return (Date.now() / 3_600_000 + 7) % 24;
}

/** Liệt kê tối đa 3 tên campaign, phần dư gộp thành "+N chiến dịch khác". */
function campaignListText(list: Array<{ name: string; campaignId: string }>): string {
  const names = list
    .slice(0, 3)
    .map((c) => `"${c.name || `#${c.campaignId}`}"`)
    .join(", ");
  return list.length > 3 ? `${names} +${list.length - 3} chiến dịch khác` : names;
}

/** Nhãn + đường dẫn trang ads theo sàn — mọi text/deep-link của thẻ đi qua đây. */
export interface AdsAlertPlatform {
  label: string; // "Shopee" | "Lazada" — cũng là badge nguồn trên FE (SOURCE_META)
  path: string; // "/ads/shopee" | "/ads/lazada"
}
const ADS_ALERT_SHOPEE: AdsAlertPlatform = { label: "Shopee", path: "/ads/shopee" };
const ADS_ALERT_LAZADA: AdsAlertPlatform = { label: "Lazada", path: "/ads/lazada" };

/** 1 campaign → deep-link thẳng campaign; nhiều → bộ lọc "cần xử lý" của trang ads. */
function adsDeepLink(
  path: string,
  channelId: string,
  list: Array<{ campaignId: string }>
): string {
  return list.length === 1
    ? `${path}?channelId=${channelId}&campaign_id=${encodeURIComponent(list[0].campaignId)}`
    : `${path}?channelId=${channelId}&needs_action=1`;
}

/**
 * Dựng các thẻ cảnh báo từ nhóm kịch bản + trạng thái ví — THUẦN, vitest đánh
 * thẳng. dedupeKey = channelId (type đã phân biệt kịch bản trong khoá hoà giải).
 * Dùng chung Shopee + Lazada qua `platform` (mặc định Shopee — giữ chữ ký cũ
 * cho test và detector hiện có).
 */
export function buildShopeeAdsAssistantAlerts(
  shop: { channelId: string; shopName: string },
  groups: ShopeeAdsScenarioGroups,
  wallet: { balance: number; hoursLeft: number | null; autoTopUp?: boolean | null } | null,
  platform: AdsAlertPlatform = ADS_ALERT_SHOPEE
): DetectedAlert[] {
  const alerts: DetectedAlert[] = [];
  const base = {
    dedupeKey: shop.channelId,
    tag: "ads" as const,
  };
  const payload = (list: ShopeeAdsCampaignSignal[]) => ({
    kind: "navigate" as const,
    href: adsDeepLink(platform.path, shop.channelId, list),
    label: "Xử lý chiến dịch",
    source: platform.label,
  });

  const spike = groups.spendSpike;
  if (spike.length > 0) {
    const totalToday = spike.reduce((s, c) => s + c.spendToday, 0);
    alerts.push({
      ...base,
      type: "ads-spend-spike",
      severity: "high",
      title:
        spike.length > 1
          ? `${spike.length} chiến dịch ${platform.label} vọt chi bất thường hôm nay — gian "${shop.shopName}"`
          : `Chiến dịch ${campaignListText(spike)} vọt chi bất thường hôm nay — gian "${shop.shopName}"`,
      summary: `Hôm nay đã tiêu ${vnd(totalToday)}, vượt xa nhịp ngày thường mà doanh thu chưa bù nổi hòa vốn: ${campaignListText(spike)}. Kiểm tra ngay trước khi cháy thêm ngân sách.`,
      payload: payload(spike),
    });
  }

  const drain = groups.zeroOrderDrain;
  if (drain.length > 0) {
    const total7d = drain.reduce((s, c) => s + c.spend7d, 0);
    alerts.push({
      ...base,
      type: "ads-zero-order-drain",
      severity: "high",
      title: `Ads đốt ${vnd(total7d)} nhưng KHÔNG ra đơn nào — ${drain.length > 1 ? `${drain.length} chiến dịch` : "chiến dịch " + campaignListText(drain)} gian "${shop.shopName}"`,
      summary: `${campaignListText(drain)} tiêu vượt ngưỡng trong cửa sổ gần nhất mà 0 đơn — tiền đang chảy một chiều. Trợ lý đề xuất tạm dừng để cắt lỗ.`,
      payload: payload(drain),
    });
  }

  const roas = groups.roasRisk;
  if (roas.length > 0) {
    const total7d = roas.reduce((s, c) => s + c.spend7d, 0);
    alerts.push({
      ...base,
      type: "ads-roas-risk",
      severity: total7d >= HIGH_MONEY_THRESHOLD ? "high" : "medium",
      title: `ROAS dưới hòa vốn thật — ${roas.length > 1 ? `${roas.length} chiến dịch` : "chiến dịch " + campaignListText(roas)} gian "${shop.shopName}" đang lỗ`,
      summary: `${campaignListText(roas)} có ROAS thấp hơn ngưỡng hòa vốn tính từ lãi/lỗ thật của SKU — mỗi đồng ads đang lỗ thật. Đã tiêu ${vnd(total7d)} trong 7 ngày gần nhất.`,
      payload: payload(roas),
    });
  }

  if (
    wallet &&
    wallet.hoursLeft != null &&
    wallet.hoursLeft < ADS_WALLET_LOW_HOURS
  ) {
    // ĐỢT B: cờ auto_top_up của sàn (get_shop_toggle_info) quyết mức báo — đã bật
    // tự nạp thì sàn tự bù, chỉ cần biết (medium); KHÔNG tự nạp thì cạn là ngừng
    // hiển thị (high). null = chưa đọc được cờ → như trước.
    const hours = Math.max(1, Math.round(wallet.hoursLeft));
    const autoTopUp = wallet.autoTopUp ?? null;
    alerts.push({
      ...base,
      type: "ads-low-balance",
      severity: autoTopUp === true ? "medium" : "high",
      title: `Ví ${platform.label} Ads gian "${shop.shopName}" sắp cạn — còn ${vnd(wallet.balance)}`,
      summary:
        autoTopUp === true
          ? `Với tốc độ đốt hiện tại, ví quảng cáo dự kiến cạn trong ~${hours} giờ nữa. Gian đang BẬT tự nạp trên ${platform.label} nên sàn sẽ tự bù — chỉ cần chắc nguồn tiền nạp còn đủ.`
          : autoTopUp === false
            ? `Với tốc độ đốt hiện tại, ví quảng cáo dự kiến cạn trong ~${hours} giờ nữa. Gian KHÔNG bật tự nạp — hết ví là quảng cáo ngừng hiển thị. Nạp thêm hoặc bật tự nạp trên ${platform.label}.`
            : `Với tốc độ đốt hiện tại, ví quảng cáo dự kiến cạn trong ~${hours} giờ nữa — chiến dịch sẽ dừng giữa chừng nếu không nạp thêm.`,
      payload: {
        kind: "navigate",
        href: `${platform.path}?channelId=${shop.channelId}`,
        label: "Kiểm tra ví Ads",
        source: platform.label,
      },
    });
  }

  return alerts;
}

/**
 * Thẻ VÍ ADS LAZADA HẾT TIỀN — THUẦN, vitest đánh thẳng. Lazada không có API
 * số dư ví như Shopee; nguồn tin là CỜ `adAccountBalanceStatus` = 0 trên dòng
 * searchCampaignList (sàn tự báo "tài khoản ads hết số dư"). Không ước được
 * "còn N giờ" — thẻ nói thẳng trạng thái sàn báo, severity high vì lúc cờ bật
 * là quảng cáo ĐÃ ngừng hiển thị.
 */
export function buildLazadaAdsWalletEmptyAlert(shop: {
  channelId: string;
  shopName: string;
}): DetectedAlert {
  return {
    dedupeKey: shop.channelId,
    tag: "ads",
    type: "ads-low-balance",
    severity: "high",
    title: `Ví Lazada Ads gian "${shop.shopName}" hết số dư — quảng cáo đang ngừng hiển thị`,
    summary:
      "Lazada báo tài khoản quảng cáo hết số dư (adAccountBalanceStatus) — các chiến dịch đang bật không thể phân phối cho tới khi nạp thêm tiền vào ví Ads trên Seller Center.",
    payload: {
      kind: "navigate",
      href: `/ads/lazada?channelId=${shop.channelId}`,
      label: "Kiểm tra ví Ads",
      source: "Lazada",
    },
  };
}

/**
 * DETECTOR: quét verdict Trợ lý quảng cáo của từng gian Shopee/Lazada ACTIVE
 * đã có dữ liệu campaign (xung ads 30'/60' + lịch sử 6h của order-auto-sync bởi order-auto-sync). Mỗi gian tối đa
 * MỘT call sống ra sàn (Shopee: số dư ví; Lazada: cờ ví trên trang đầu
 * searchCampaignList) — lỗi quyền/token → bỏ qua êm, 3 kịch bản campaign vẫn chạy.
 */
async function detectShopeeAdsAssistant(ownerId: string): Promise<DetectedAlert[]> {
  const channels = await prisma.channel.findMany({
    where: {
      userId: ownerId,
      channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA] },
      status: "ACTIVE",
    },
    select: { id: true, shopName: true, channelName: true },
  });

  const alerts: DetectedAlert[] = [];
  for (const ch of channels) {
    const isLazada = ch.channelName === ChannelName.LAZADA;
    const platform = isLazada ? ADS_ALERT_LAZADA : ADS_ALERT_SHOPEE;
    const campaignCount = await prisma.adsCampaign.count({
      where: { channelId: ch.id },
    });
    if (campaignCount === 0) continue; // chưa sync campaign — detectAdsSpike lo

    // Chủ shop tắt Trợ lý gian này → bỏ qua TRƯỚC khi tính insights (kéo P&L
    // 30 ngày) — đọc một dòng config rẻ hơn nhiều (egress 09/2026).
    const preConfigRow = await prisma.adsAssistantConfig.findUnique({
      where: { channelId: ch.id },
      select: { config: true },
    });
    if (!normalizeAssistantConfig(preConfigRow?.config).enabled) continue;

    const insights = await computeChannelAdsInsights({
      id: ch.id,
      userId: ownerId,
      channelName: ch.channelName,
    });
    if (!insights.config.enabled) continue; // chủ shop tắt Trợ lý của gian này

    const signals: ShopeeAdsCampaignSignal[] = insights.items
      .filter((it) => it.row.status === "ongoing")
      .map((it) => ({
        campaignId: it.row.campaignId,
        name: it.row.name,
        verdict: it.assessment.verdict,
        triggers: it.assessment.triggers ?? [],
        decisionActive: assistantDecisionActive(it),
        spendToday: it.windows.today.spend,
        spend7d: it.windows["7d"].spend,
      }));
    const groups = groupShopeeAdsScenarios(signals);

    // ---- Ví ads — ĐỌC TỪ DB (xung ads ghi mỗi 30'/60', docs/ADS-NHIP-CANH-BAO.md).
    // Trước 12/09 là call sống mỗi lượt quét; nay 0 call ở đây, số dư tươi
    // ≤ nhịp xung và cùng độ tươi với spendToday (ước "còn N giờ" hết lệch). ----
    let wallet: { balance: number; hoursLeft: number | null; autoTopUp: boolean | null } | null = null;
    let lazadaWalletEmpty = false;
    const walletRow = await prisma.channel.findUnique({
      where: { id: ch.id },
      select: { adsWalletBalance: true, adsWalletSyncedAt: true, adsAutoTopUp: true },
    });
    const balance = walletRow?.adsWalletBalance != null ? Number(walletRow.adsWalletBalance) : null;
    if (isLazada) {
      // Lazada không có API số dư — xung ghi 0 khi cờ adAccountBalanceStatus
      // báo hết tiền trên campaign đang bật; chỉ réo còi khi còn campaign chạy.
      lazadaWalletEmpty = signals.length > 0 && balance === 0;
    } else if (balance != null && Number.isFinite(balance)) {
      wallet = {
        balance,
        autoTopUp: walletRow?.adsAutoTopUp ?? null,
        hoursLeft: estimateAdsWalletHoursLeft({
          balance,
          spendToday: signals.reduce((s, c) => s + c.spendToday, 0),
          hoursElapsedToday: hoursElapsedTodayVN(),
          avgDailySpend7d: insights.items.reduce((s, it) => s + it.avgDailySpend7d, 0),
        }),
      };
    }

    alerts.push(
      ...buildShopeeAdsAssistantAlerts(
        { channelId: ch.id, shopName: ch.shopName },
        groups,
        wallet,
        platform
      )
    );
    if (lazadaWalletEmpty) {
      alerts.push(
        buildLazadaAdsWalletEmptyAlert({ channelId: ch.id, shopName: ch.shopName })
      );
    }
  }
  return alerts;
}

/** Cửa sổ thẻ tổng hợp giao thất bại — đơn phát hiện cũ hơn đã tự an bài. */
const DELIVERY_FAIL_WINDOW_DAYS = 7;

/**
 * GIAO THẤT BẠI: gom các đơn chạm ngưỡng "2 lượt giao không thành công" trong
 * 7 ngày thành MỘT thẻ (giống thẻ đơn lỗ) — chuông từng đơn đã bắn ngay lúc
 * worker phát hiện, thẻ này là tầng nhìn tổng cho Trung tâm điều hành.
 * Nguồn: bảng DeliveryFailNotice do scanShopeeDeliveryFails ghi.
 */
async function detectDeliveryFailed(ownerId: string): Promise<DetectedAlert[]> {
  const cfg = effectiveDeliveryFailConfig(
    await prisma.deliveryFailConfig.findUnique({ where: { ownerId } })
  );
  if (!cfg.alertEnabled) return [];

  const notices = await prisma.deliveryFailNotice.findMany({
    where: { ownerId, detectedAt: { gte: daysAgo(DELIVERY_FAIL_WINDOW_DAYS) } },
    select: {
      chatStatus: true,
      order: { select: { orderCode: true, channel: { select: { channelName: true } } } },
    },
    orderBy: { detectedAt: "desc" },
  });
  if (notices.length === 0) return [];

  const head = notices
    .slice(0, 3)
    .map((n) => n.order.orderCode)
    .join(", ");
  const more = notices.length > 3 ? ` +${notices.length - 3} đơn khác` : "";
  const sent = notices.filter((n) => n.chatStatus === "SENT").length;
  // Badge sàn trên thẻ: một sàn thì nêu đích danh, lẫn lộn thì liệt kê.
  const channels = [
    ...new Set(notices.map((n) => CHANNEL_LABEL[n.order.channel.channelName] ?? n.order.channel.channelName)),
  ];
  return [
    {
      type: "delivery-fail",
      dedupeKey: "rolling-7d",
      tag: "channel",
      severity: notices.length >= 5 ? "high" : "medium",
      title: `${notices.length} đơn giao KHÔNG thành công — nguy cơ kiện quay đầu`,
      summary:
        `${DELIVERY_FAIL_WINDOW_DAYS} ngày qua: ${head}${more} bị báo giao thất bại (Shopee/TikTok: shipper báo lượt giao hỏng; Lazada: sàn kết luận giao không thành công).` +
        (sent > 0 ? ` Đã tự nhắn khách ${sent} đơn qua chat sàn.` : "") +
        " Chủ động gọi khách để cứu đơn — kiện quay đầu là mất phí ship 2 chiều.",
      payload: {
        kind: "navigate",
        href: DELIVERY_FAIL_TAB_HREF,
        label: "Xem nhật ký giao thất bại",
        source: channels.join(" + "),
      },
    },
  ];
}

// ════════════ ĐỢT 3 — KHUNG CHỜ TRIỂN KHAI (làm cả thể khi có API TikTok) ════════════
//
// Quyết định 06/08/2026 (anh Trung): Đợt 3 CHỈ dựng khung đặc tả, triển khai
// trọn gói khi TikTok Shop cấp API thật. Khi làm: viết detector theo đặc tả
// dưới đây rồi thêm vào mảng `detectors` trong scanOpsAlerts() — khung
// OpsAlert/UI/deep-link đã dùng chung, KHÔNG cần sửa gì thêm ở frontend.
//
// (7) type "customer-refusal" — KHÁCH BOM HÀNG (dữ liệu ĐÃ CÓ SẴN):
//     · Điều kiện: cùng `Order.customerPhone` (nullable — bỏ qua đơn không có
//       số; sàn trả số đã che dạng "0908****21" vẫn dedupe được trong phạm vi
//       một sàn) có ≥ 3 đơn CANCELLED trong 14 ngày gần nhất.
//     · dedupeKey: `${channelId}:${customerPhone}` — tự đóng khi cửa sổ 14
//       ngày trôi qua khỏi các đơn hủy.
//     · tag "channel", severity medium (high nếu tổng giá trị đơn hủy ≥ 500k).
//     · Action: navigate `/orders?search=<phone>` (trang Đơn hàng đã có ô tìm
//       kiếm) để seller xem chuỗi đơn của khách rồi tự quyết chặn/gọi xác minh.
//     · Thay thế thẻ mock al-chn-2 khi lên sóng.
//
// (8) MỞ RỘNG "ads-spike" cho Lazada + TikTok:
//     · Bảng AdSpend đã đa kênh theo channelId — detectAdsSpike phía trên tự
//       chạy cho mọi sàn NGAY KHI worker có luồng sync chi ads của sàn đó
//       (thêm nhánh trong order-auto-sync.ts giống syncShopeeAdsSpend).
//     · Việc cần làm: client API ads Lazada/TikTok (đọc chi tiêu theo ngày)
//       + href Seller Center theo sàn trong payload (hiện hardcode Shopee).
//
// (9) type "tax-error" — LỖI HÓA ĐƠN/KÝ SỐ (chờ module Invoicing chạy thương mại):
//     · Chỉ báo khi PHÁT SINH LỖI (lỗi kết nối API hóa đơn, lỗi ký số, webhook
//       MISA trả TAX_MISMATCH) — đúng thiết kế Empty State (Beta) của tag THUẾ.
//     · Nguồn: Order.einvoiceStatus = FAILED + bảng nhật ký webhook MISA.
//     · tag "tax", KE_TOAN thao tác; action navigate `/invoicing/history`.

// ─────────────── TRỢ LÝ QUẢNG CÁO ĐÃ HÀNH ĐỘNG — MÁY LÀM GÌ CŨNG PHẢI NÓI ───────────────
//
// Sự cố 14/09/2026: executor live dừng campaign ANO lúc 07:05 mà chuông, thẻ
// điều hành, nhật ký đều im — vòng quét chạy SAU khi dừng, campaign đã "paused"
// nên rule engine hết verdict, máy tự xóa dấu vết của mình. Detector này lấy
// nguồn từ CỜ Hubsell + SỔ HÀNH ĐỘNG hôm nay (không phải verdict) nên thẻ sống
// đúng bằng thời gian máy đang giữ tắt / hành động còn trong ngày, rồi tự đóng.

function vnTimeText(d: Date): string {
  return d.toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

const ADS_WINDOW_LABEL: Record<string, string> = {
  today: "hôm nay",
  "3d": "3 ngày",
  "7d": "7 ngày",
  "30d": "30 ngày",
};

export interface AdsAutoActionAlertInput {
  campaignRowId: string;
  campaignId: string;
  campaignName: string;
  channelId: string;
  shopName: string;
  platform: AdsAlertPlatform;
}

/** Thẻ "Trợ lý ĐÃ tạm dừng" — THUẦN, vitest đánh thẳng. Sống chừng nào cờ Hubsell còn. */
export function buildAdsAutoPausedAlert(
  c: AdsAutoActionAlertInput,
  pausedAt: Date,
  window: string,
  reasons: string[],
  dangerFactor: number
): DetectedAlert {
  const name = c.campaignName || `#${c.campaignId}`;
  const href = `${c.platform.path}?channelId=${c.channelId}&campaign_id=${encodeURIComponent(c.campaignId)}`;
  return {
    type: "ads-auto-paused",
    dedupeKey: c.campaignRowId,
    tag: "ads",
    severity: "high",
    // 25/10/2026: nói rõ việc tạm dừng CHẶN ĐƯỢC gì — tiền ads của chiến dịch đang lỗ ngừng chảy từ lúc đó.
    title: `Trợ lý đã tạm dừng chiến dịch "${name}" đang lỗ — gian "${c.shopName}"`,
    summary:
      `Lúc ${vnTimeText(pausedAt)}. ${reasons.join(" ")} ` +
      `Tiền quảng cáo của chiến dịch này ngừng chảy từ lúc đó. ` +
      `Hubsell sẽ tự bật lại khi ROAS cửa sổ ${ADS_WINDOW_LABEL[window] ?? window} vượt hòa vốn × ${dangerFactor}. ` +
      `Muốn chạy ngay: bấm Bật lại. Không muốn Trợ lý đụng chiến dịch này nữa: bấm Bỏ qua cảnh báo trong trang Trợ lý quảng cáo, hoặc tắt Quy tắc tương ứng.`,
    payload: {
      kind: "ads-resume",
      href,
      label: "Bật lại chiến dịch",
      source: c.platform.label,
      campaignRowId: c.campaignRowId,
      platform: c.platform.path.endsWith("lazada") ? "lazada" : "shopee",
    },
  };
}

export interface AdsAutoGroupShop {
  channelId: string;
  shopName: string;
  platform: AdsAlertPlatform;
}

export interface AdsAutoGroupRow {
  campaignRowId: string;
  campaignId: string;
  campaignName: string;
  action: string; // pause | cut_budget | resume
  reasons: string;
  createdAt: Date;
}

/** Các chiến dịch KHÔNG TRÙNG trong một nhóm dòng sổ (một chiến dịch có thể có nhiều dòng). */
function distinctCampaigns(rows: AdsAutoGroupRow[]): Array<{ name: string; campaignId: string }> {
  const byRow = new Map(rows.map((r) => [r.campaignRowId, { name: r.campaignName, campaignId: r.campaignId }]));
  return [...byRow.values()];
}

/**
 * Thẻ DIỄN TẬP — MỘT thẻ mỗi gian mỗi ngày (anh Trung duyệt 01/10/2026) — THUẦN.
 * Trước đó mỗi chiến dịch một thẻ + một chuông; trần 5 lệnh/ngày cũ vô tình giữ
 * số thẻ nhỏ, bỏ trần thì gian có vài chục chiến dịch vi phạm nhận vài chục
 * chuông một lượt. dedupeKey kèm ngày: hôm sau là thẻ mới (chuông lại một lần),
 * thẻ hôm trước tự đóng. `rows` = các dòng PLANNED hôm nay của một gian.
 */
export function buildAdsPlannedGroupAlert(
  shop: AdsAutoGroupShop,
  rows: AdsAutoGroupRow[],
  dayKey: string
): DetectedAlert | null {
  if (rows.length === 0) return null;
  const campaigns = (action: string) => new Set(rows.filter((r) => r.action === action).map((r) => r.campaignRowId)).size;
  const paused = campaigns("pause");
  const cut = campaigns("cut_budget");
  const list = distinctCampaigns(rows);
  const total = list.length;
  const tail =
    "Chế độ diễn tập không gọi sàn — thấy Trợ lý phán đúng thì gạt sang chế độ Thật trong tab Cấu hình để Trợ lý tự làm.";
  const base = {
    type: "ads-auto-planned",
    dedupeKey: `${shop.channelId}|${dayKey}`,
    tag: "ads" as const,
    severity: "medium" as const,
    payload: {
      kind: "navigate" as const,
      href: adsDeepLink(shop.platform.path, shop.channelId, list),
      label: "Xem căn cứ",
      source: shop.platform.label,
    },
  };
  if (total === 1) {
    const first = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    const name = first.campaignName || `#${first.campaignId}`;
    const reasons = first.reasons ? first.reasons.split("\n").filter(Boolean).join(" ") : "";
    return {
      ...base,
      title: `Diễn tập: Trợ lý ĐỊNH ${first.action === "cut_budget" ? "hạ ngân sách" : "tạm dừng"} chiến dịch "${name}" — gian "${shop.shopName}"`,
      summary: `Lúc ${vnTimeText(first.createdAt)}. ${reasons} ${tail}`,
    };
  }
  const parts: string[] = [];
  if (paused > 0) parts.push(`tạm dừng ${paused} chiến dịch`);
  if (cut > 0) parts.push(`hạ ngân sách ${cut} chiến dịch`);
  return {
    ...base,
    title: `Diễn tập: Trợ lý ĐỊNH xử lý ${total} chiến dịch — gian "${shop.shopName}"`,
    summary: `Hôm nay: ${parts.join(", ")} (${campaignListText(list)}). Căn cứ từng chiến dịch nằm trong Sổ hành động. ${tail}`,
  };
}

/**
 * Thẻ "SÀN ĐANG GIỚI HẠN NHỊP GỌI" — lệnh thật của Trợ lý chưa gửi được, xung kế
 * thử lại (dòng sổ DEFERRED) — THUẦN. Một thẻ mỗi gian; tự đóng khi lệnh gửi được.
 * Mức cao: chiến dịch vi phạm vẫn đang chạy, chủ shop có thể thao tác tay ngay.
 */
export function buildAdsDeferredAlert(shop: AdsAutoGroupShop, rows: AdsAutoGroupRow[]): DetectedAlert | null {
  if (rows.length === 0) return null;
  const list = distinctCampaigns(rows);
  const total = list.length;
  return {
    type: "ads-auto-deferred",
    dedupeKey: shop.channelId,
    tag: "ads",
    severity: "high",
    title: `${shop.platform.label} đang giới hạn nhịp gọi — ${total} lệnh của Trợ lý chưa gửi được — gian "${shop.shopName}"`,
    summary:
      `Chiến dịch: ${campaignListText(list)}. Trợ lý tự thử lại ở lượt kiểm tra kế tiếp; các chiến dịch vi phạm khác của gian cũng được xử lý ở lượt đó. ` +
      `Cần dừng ngay thì bấm Tạm dừng trong trang Trợ lý quảng cáo.`,
    payload: {
      kind: "navigate",
      href: adsDeepLink(shop.platform.path, shop.channelId, list),
      label: "Mở Trợ lý quảng cáo",
      source: shop.platform.label,
    },
  };
}

/** Động từ của từng loại lệnh trong câu "Trợ lý không … được chiến dịch". */
const ADS_ACTION_VERB: Record<string, string> = {
  pause: "tạm dừng",
  resume: "bật lại",
  cut_budget: "hạ ngân sách",
  restore_budget: "trả ngân sách gốc",
};

/** Thẻ cho hành động ghi sổ HÔM NAY: sàn từ chối / máy đã bật lại — THUẦN. (Diễn tập gom theo gian ở trên.) */
export function buildAdsActionLogAlert(
  c: AdsAutoActionAlertInput,
  log: { action: string; mode: string; status: string; reasons: string; error: string | null; createdAt: Date }
): DetectedAlert | null {
  const name = c.campaignName || `#${c.campaignId}`;
  const href = `${c.platform.path}?channelId=${c.channelId}&campaign_id=${encodeURIComponent(c.campaignId)}`;
  const reasons = log.reasons ? log.reasons.split("\n").filter(Boolean).join(" ") : "";
  const base = {
    dedupeKey: c.campaignRowId,
    tag: "ads" as const,
    payload: {
      kind: "navigate" as const,
      href,
      label: "Xem căn cứ",
      source: c.platform.label,
    },
  };
  if (log.status === "FAILED" && log.mode !== "manual") {
    return {
      ...base,
      type: "ads-auto-failed",
      severity: "high",
      title: `Trợ lý không ${ADS_ACTION_VERB[log.action] ?? "tạm dừng"} được chiến dịch "${name}" — ${c.platform.label} từ chối`,
      summary: `Lúc ${vnTimeText(log.createdAt)}. ${reasons} Lỗi sàn: ${adsWriteErrorText(log.error) ?? "không kèm lý do"}. Kiểm tra trên Seller Center rồi thao tác tay nếu cần.`,
    };
  }
  if (log.action === "resume" && log.status === "SUCCESS" && log.mode === "live") {
    return {
      ...base,
      type: "ads-auto-resumed",
      severity: "low",
      title: `Trợ lý đã bật lại chiến dịch "${name}" khi ROAS vượt hòa vốn — gian "${c.shopName}"`,
      summary: `Lúc ${vnTimeText(log.createdAt)}. ${reasons} Không cần làm gì — Trợ lý tiếp tục canh, lỗ lại là dừng lại.`,
    };
  }
  return null;
}

/** DETECTOR: cờ Hubsell đang giữ tắt + sổ hành động hôm nay của mọi gian Shopee/Lazada. */
async function detectAdsAutoActions(ownerId: string): Promise<DetectedAlert[]> {
  const alerts: DetectedAlert[] = [];
  const platformOf = (channelName: ChannelName) =>
    channelName === ChannelName.LAZADA ? ADS_ALERT_LAZADA : ADS_ALERT_SHOPEE;

  const flagged = await prisma.adsCampaign.findMany({
    where: { channel: { userId: ownerId }, hubsellPausedAt: { not: null } },
    select: {
      id: true,
      campaignId: true,
      name: true,
      channelId: true,
      hubsellPausedAt: true,
      hubsellPauseLogId: true,
      hubsellPauseWindow: true,
      channel: { select: { shopName: true, channelName: true } },
    },
  });
  if (flagged.length > 0) {
    const logIds = flagged.map((r) => r.hubsellPauseLogId).filter((x): x is string => !!x);
    const logs = await prisma.adsActionLog.findMany({
      where: { id: { in: logIds } },
      select: { id: true, reasons: true },
    });
    const reasonsById = new Map(logs.map((l) => [l.id, l.reasons.split("\n").filter(Boolean)]));
    const configs = await prisma.adsAssistantConfig.findMany({
      where: { channelId: { in: [...new Set(flagged.map((r) => r.channelId))] } },
      select: { channelId: true, config: true },
    });
    const dangerByChannel = new Map(
      configs.map((c) => {
        const raw = c.config as { review?: { dangerFactor?: unknown } } | null;
        const n = Number(raw?.review?.dangerFactor);
        return [c.channelId, Number.isFinite(n) && n > 0 ? n : 1.1];
      })
    );
    for (const r of flagged) {
      alerts.push(
        buildAdsAutoPausedAlert(
          {
            campaignRowId: r.id,
            campaignId: r.campaignId,
            campaignName: r.name,
            channelId: r.channelId,
            shopName: r.channel.shopName,
            platform: platformOf(r.channel.channelName),
          },
          r.hubsellPausedAt!,
          r.hubsellPauseWindow,
          reasonsById.get(r.hubsellPauseLogId ?? "") ?? [],
          dangerByChannel.get(r.channelId) ?? 1.1
        )
      );
    }
  }

  const todayKey = vnDateKey(0);
  const logsToday = await prisma.adsActionLog.findMany({
    where: {
      channel: { userId: ownerId },
      createdAt: { gte: vnDayStart(todayKey) },
      OR: [
        { status: "PLANNED" },
        { status: "FAILED" },
        { status: ADS_DEFERRED_STATUS },
        { action: "resume", status: "SUCCESS", mode: "live" },
      ],
    },
    orderBy: { createdAt: "desc" },
    include: {
      adsCampaign: { select: { id: true, campaignId: true, name: true, channelId: true } },
      channel: { select: { shopName: true, channelName: true } },
    },
  });

  // Diễn tập + lệnh chờ thử lại: GOM theo gian (một thẻ mỗi gian), không theo chiến dịch.
  const groups = new Map<string, { shop: AdsAutoGroupShop; planned: AdsAutoGroupRow[]; deferred: AdsAutoGroupRow[] }>();
  for (const l of logsToday) {
    const isPlanned = l.status === "PLANNED" && l.mode === "dry_run" && (l.action === "pause" || l.action === "cut_budget");
    const isDeferred = l.status === ADS_DEFERRED_STATUS;
    if (!isPlanned && !isDeferred) continue;
    let g = groups.get(l.adsCampaign.channelId);
    if (!g) {
      g = {
        shop: {
          channelId: l.adsCampaign.channelId,
          shopName: l.channel.shopName,
          platform: platformOf(l.channel.channelName),
        },
        planned: [],
        deferred: [],
      };
      groups.set(l.adsCampaign.channelId, g);
    }
    (isPlanned ? g.planned : g.deferred).push({
      campaignRowId: l.adsCampaign.id,
      campaignId: l.adsCampaign.campaignId,
      campaignName: l.adsCampaign.name,
      action: l.action,
      reasons: l.reasons,
      createdAt: l.createdAt,
    });
  }
  for (const g of groups.values()) {
    const planned = buildAdsPlannedGroupAlert(g.shop, g.planned, todayKey);
    if (planned) alerts.push(planned);
    const deferred = buildAdsDeferredAlert(g.shop, g.deferred);
    if (deferred) alerts.push(deferred);
  }

  const seen = new Set<string>();
  for (const l of logsToday) {
    if (l.status === "PLANNED" || l.status === ADS_DEFERRED_STATUS) continue; // đã gom theo gian ở trên
    const key = `${l.adsCampaignId}|${l.status}|${l.action}`;
    if (seen.has(key)) continue; // mỗi campaign một thẻ mỗi loại — dòng mới nhất
    seen.add(key);
    const alert = buildAdsActionLogAlert(
      {
        campaignRowId: l.adsCampaign.id,
        campaignId: l.adsCampaign.campaignId,
        campaignName: l.adsCampaign.name,
        channelId: l.adsCampaign.channelId,
        shopName: l.channel.shopName,
        platform: platformOf(l.channel.channelName),
      },
      l
    );
    if (alert) alerts.push(alert);
  }
  return alerts;
}

// ─────────────────────────── HOÀ GIẢI & THROTTLE ───────────────────────────

const lastScanAt = new Map<string, number>();

/**
 * Dữ liệu có cấu trúc đi kèm cảnh báo (mã đơn + đích xử lý) — MỘT hàm dựng cho
 * cả payload thẻ lẫn meta nhật ký, để hai nơi không bao giờ lệch nhau.
 */
export function alertRefsMeta(a: DetectedAlert) {
  if (!a.refs || a.refs.length === 0) return null;
  return {
    refs: a.refs,
    refTotal: a.refTotal ?? a.refs.length,
    href: a.payload.href,
    label: a.payload.label,
  };
}

/** Ghi một dòng nhật ký vận hành khi cảnh báo mới xuất hiện / tái phát. */
async function logAlertActivity(ownerId: string, a: DetectedAlert): Promise<void> {
  const meta = alertRefsMeta(a);
  await prisma.opsActivity.create({
    data: {
      ownerId,
      tag: a.tag,
      message: `⚠️ ${a.title}`,
      ...(meta ? { meta: meta as unknown as Prisma.InputJsonValue } : {}),
    },
  });
  // Đẩy lên CHUÔNG THÔNG BÁO (Tầng 3): cảnh báo điều hành mới/tái phát là đúng
  // loại sự kiện chủ shop cần biết ngay cả khi không mở Dashboard. notify tự
  // chống trùng + nuốt lỗi nên không đe dọa vòng quét.
  // type mang theo LOẠI cảnh báo (ops-alert:stockout…) để app xếp nhóm bật/tắt
  // (notification-categories.ts); web chỉ đọc title nên không đổi gì.
  await notify(ownerId, {
    type: `ops-alert:${a.type}`,
    title: a.title,
    body: a.summary,
    link: a.payload.href,
  });
}

type OpsAlertRow = NonNullable<Awaited<ReturnType<typeof prisma.opsAlert.findFirst>>>;

/**
 * Hoà giải MỘT điều kiện phát hiện được với bảng OpsAlert (dùng chung cho vòng
 * quét lẫn đường sự kiện): chưa có → tạo OPEN + nhật ký + chuông; AUTO_CLOSED
 * → tái mở như mới; OPEN/RESOLVED → chỉ cập nhật nội dung (RESOLVED giữ ẩn).
 * `row` truyền sẵn khi vòng quét đã tải cả bảng; bỏ trống thì tự tra.
 */
export async function applyDetectedAlert(
  ownerId: string,
  d: DetectedAlert,
  row?: OpsAlertRow | null
): Promise<void> {
  const existing =
    row === undefined
      ? await prisma.opsAlert.findUnique({
          where: { ownerId_type_dedupeKey: { ownerId, type: d.type, dedupeKey: d.dedupeKey } },
        })
      : row;
  const content = {
    tag: d.tag,
    severity: d.severity,
    title: d.title,
    summary: d.summary,
    payload: JSON.stringify({ ...d.payload, ...(alertRefsMeta(d) ?? {}) }),
  };

  if (!existing) {
    await prisma.opsAlert.create({
      data: { ownerId, type: d.type, dedupeKey: d.dedupeKey, ...content },
    });
    await logAlertActivity(ownerId, d);
  } else if (existing.status === "AUTO_CLOSED") {
    // Điều kiện TÁI PHÁT sau khi đã hết → mở lại như cảnh báo mới
    // (createdAt mới để nhãn "Mới" và thứ tự phản ánh đúng lần tái phát).
    await prisma.opsAlert.update({
      where: { id: existing.id },
      data: { ...content, status: "OPEN", createdAt: new Date(), resolvedAt: null },
    });
    await logAlertActivity(ownerId, d);
  } else {
    // OPEN: cập nhật số liệu mới nhất. RESOLVED: cũng cập nhật nội dung
    // nhưng giữ trạng thái ẩn — tôn trọng tick "Đã xử lý" của chủ shop.
    await prisma.opsAlert.update({ where: { id: existing.id }, data: content });
  }
}

/** Điều kiện đã hết → AUTO_CLOSED (cả bản OPEN lẫn RESOLVED). Không có bản ghi thì thôi. */
export async function closeOpsAlert(
  ownerId: string,
  type: string,
  dedupeKey: string
): Promise<void> {
  await prisma.opsAlert.updateMany({
    where: { ownerId, type, dedupeKey, status: { not: "AUTO_CLOSED" } },
    data: { status: "AUTO_CLOSED" },
  });
}

/**
 * BỘ DÒ NÀO SINH LOẠI THẺ NÀO — để vòng quét biết thẻ nào "chưa biết còn hay hết" khi một bộ dò LỖI (28/12/2026, lượt rà
 * lát L2 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md).
 *
 * Trước đó: bộ dò ném lỗi (hết kết nối, câu lệnh bị cắt…) thì nó không trả thẻ nào, vòng hòa giải hiểu là "điều kiện đã
 * hết" và TỰ ĐÓNG mọi thẻ của nó, kể cả thẻ chủ shop đã bấm Đã xử lý; lượt quét sau chạy được thì mở lại như thẻ mới và
 * báo chuông lần nữa. Một lần database nghẽn là khách nhận lại cả loạt cảnh báo cũ.
 * Nay: thẻ thuộc loại của bộ dò vừa lỗi được GIỮ NGUYÊN trong lượt đó. Bộ dò lỗi mà không có trong bảng này thì lượt
 * đó không tự đóng thẻ nào (thà chậm đóng một lượt còn hơn đóng nhầm).
 * Thêm bộ dò / loại thẻ mới: thêm vào đây — test so bảng này với mọi chữ `type: "…"` trong tệp.
 */
export const DETECTOR_ALERT_TYPES: Readonly<Record<string, readonly string[]>> = {
  detectStockouts: ["stockout"],
  detectLowStock: [LOW_STOCK_ALERT_TYPE],
  detectDisconnectedChannels: ["channel-disconnected"],
  detectHubsellAdsLinkGaps: ["ads-app-expired", "ads-app-not-linked"],
  detectLossOrders: ["loss-orders"],
  detectShippingFeeDiff: ["shipping-fee-diff"],
  detectFeeAudit: ["fee-audit-shortfall", "fee-audit-pending"],
  detectKocSampleOverdue: ["koc-sample-overdue"],
  detectSyncStalled: ["channel-sync-stalled"],
  detectAdsSpike: ["ads-spike"],
  detectShopeeAdsAssistant: ["ads-spend-spike", "ads-zero-order-drain", "ads-roas-risk", "ads-low-balance"],
  detectAdsAutoActions: ["ads-auto-paused", "ads-auto-planned", "ads-auto-deferred", "ads-auto-failed", "ads-auto-resumed"],
  detectDeliveryFailed: ["delivery-fail"],
};

/** Thẻ nào KHÔNG được tự đóng trong lượt này, theo tên các bộ dò vừa lỗi. `all` = không tự đóng thẻ nào. */
export function autoCloseShield(failedDetectors: readonly string[]): { all: boolean; types: ReadonlySet<string> } {
  const types = new Set<string>();
  let all = false;
  for (const name of failedDetectors) {
    const owned = DETECTOR_ALERT_TYPES[name];
    if (!owned) all = true;
    else for (const t of owned) types.add(t);
  }
  return { all, types };
}

/**
 * Hòa giải kết quả một lượt quét với bảng OpsAlert: ghi / cập nhật thẻ đang có điều kiện, tự đóng thẻ đã hết điều kiện —
 * trừ thẻ thuộc bộ dò vừa lỗi (xem DETECTOR_ALERT_TYPES). Tách hàm để test chạy thẳng trên database.
 */
export async function reconcileOpsAlerts(ownerId: string, detected: DetectedAlert[], failedDetectors: readonly string[] = []): Promise<void> {
  const existing = await prisma.opsAlert.findMany({ where: { ownerId } });
  const byKey = new Map(existing.map((r) => [`${r.type}|${r.dedupeKey}`, r]));
  const desired = new Set(detected.map((d) => `${d.type}|${d.dedupeKey}`));

  for (const d of detected) {
    await applyDetectedAlert(ownerId, d, byKey.get(`${d.type}|${d.dedupeKey}`) ?? null);
  }

  // Điều kiện đã hết → tự đóng (cả bản OPEN lẫn RESOLVED). Thẻ của bộ dò vừa lỗi: chưa biết, để nguyên.
  const shield = autoCloseShield(failedDetectors);
  if (shield.all) return;
  for (const row of existing) {
    if (row.status === "AUTO_CLOSED") continue;
    if (shield.types.has(row.type)) continue;
    if (!desired.has(`${row.type}|${row.dedupeKey}`)) {
      await prisma.opsAlert.update({
        where: { id: row.id },
        data: { status: "AUTO_CLOSED" },
      });
    }
  }
}

/**
 * Quét toàn bộ detector cho một chủ shop rồi hoà giải với bảng OpsAlert.
 * Throttle 10 phút/owner (bỏ qua bằng force=true). KHÔNG BAO GIỜ ném lỗi.
 */
export async function scanOpsAlerts(ownerId: string, force = false): Promise<void> {
  try {
    const last = lastScanAt.get(ownerId) ?? 0;
    if (!force && Date.now() - last < SCAN_INTERVAL_MS) return;
    lastScanAt.set(ownerId, Date.now());

    // Mỗi detector lỗi riêng lẻ không được kéo sập các detector còn lại.
    const detected: DetectedAlert[] = [];
    const failed: string[] = [];
    const detectors = [
      detectStockouts,
      detectLowStock,
      detectDisconnectedChannels,
      detectHubsellAdsLinkGaps,
      detectLossOrders,
      detectShippingFeeDiff,
      detectFeeAudit,
      detectKocSampleOverdue,
      detectSyncStalled,
      detectAdsSpike,
      detectShopeeAdsAssistant,
      detectAdsAutoActions,
      detectDeliveryFailed,
    ];
    for (const detect of detectors) {
      try {
        detected.push(...(await detect(ownerId)));
      } catch (err) {
        failed.push(detect.name);
        console.error(`[Ops-alerts] Detector ${detect.name} lỗi:`, (err as Error).message);
      }
    }

    await reconcileOpsAlerts(ownerId, detected, failed);
  } catch (err) {
    console.error("[Ops-alerts] Lỗi vòng quét:", err);
  }
}
