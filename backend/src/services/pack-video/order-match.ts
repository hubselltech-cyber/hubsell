// ============================================================
// VIDEO ĐÓNG HÀNG — khớp mã trên tem ra ĐƠN (chỉ ĐỌC bảng Order)
//
// Luật (rào D5 của bản thiết kế): chỉ khớp ĐÚNG TUYỆT ĐỐI mã, trong phạm vi chủ shop.
// Ra HƠN MỘT đơn → coi như không khớp (video nằm ở chip "Chưa khớp đơn"), không đoán.
// Không khớp gần đúng, không hỏi sàn, không ghi gì vào Order.
//
// Video KHUI hàng hoàn: kho thường quét mã chiều đi in trên tem cũ (Order.trackingCode); không ra
// thì thử mã vận đơn chiều hoàn (Order.returnTrackingCode).
//
// 22/12/2026 (docs VIDEO-DONG-HANG-THIET-KE mục 45, lát D1): app có ô NHẬP MÃ cho kiện tem rách / mất tem →
// sau mã vận đơn thì thử MÃ ĐƠN HÀNG, và ở chế độ khui thử thêm MÃ YÊU CẦU TRẢ HÀNG của sàn — đủ bốn loại mã mà màn
// Quét đơn hoàn của Kho đã nhận (services/order-lookup.ts). Vẫn chỉ khớp tuyệt đối, KHÔNG khớp lỏng.
//
// Chỉ mục: "Order_trackingCode_idx" + "Order_returnTrackingCode_idx" (một phần, migration
// 20261125230000_order_tracking_code_idx) — trước đó câu dưới đi qua mọi đơn của các gian rồi mới lọc theo mã.
// Mã đơn hàng đi khóa duy nhất (channelId, orderCode) nên PHẢI lọc bằng danh sách mã gian, không lọc qua quan hệ
// `channel.userId` (Postgres sẽ đọc mọi đơn của gian rồi mới so mã — bài học ở order-lookup.ts).
// ============================================================

import type { Prisma } from "@prisma/client";
// Làn kết nối riêng của Packing (lib/prisma.ts, lát S2) — KHÔNG nhập bể chính ở tệp này.
import { prismaPacking as prisma } from "../../lib/prisma";
import type { PackVideoKind } from "../../lib/pack-video-rules";
import { returnCodeLookupIds } from "../order-lookup";

/** Mã giả của clip QUAY TAY trên web (QUAYTAY… / KHUITAY… + giờ phút giây) — không bao giờ là mã của đơn, khỏi hỏi database. */
const MANUAL_CLIP_CODE = /^(QUAYTAY|KHUITAY)\d{6}$/;

/** Mã người quay đưa vào đã khớp đơn bằng trường nào. */
export type PackMatchedBy = "TRACKING" | "RETURN_TRACKING" | "ORDER_CODE" | "RETURN_REQUEST";

export interface OrderMatch {
  orderId: string;
  orderCode: string;
  channelId: string;
}

const MATCH_SELECT = { id: true, orderCode: true, channelId: true } satisfies Prisma.OrderSelect;

/**
 * LUẬT KHỚP — một chỗ cho mọi người gọi. Thử lần lượt, bước nào ra đúng MỘT đơn thì lấy, ra HƠN MỘT thì dừng và coi
 * như không khớp (không đoán, không thử bước sau):
 *   1. mã vận đơn chiều đi;
 *   2. (chỉ quay KHUI) mã vận đơn chiều hoàn;
 *   3. mã đơn hàng;
 *   4. (chỉ quay KHUI) mã yêu cầu trả hàng / hoàn tiền của sàn.
 * Bước 3–4 chỉ chạy khi hai bước đầu không ra dòng nào — tem quét được vẫn tốn đúng số câu như trước.
 * `find` quyết định đọc những cột nào (bước tải lên chỉ cần 3 cột, màn quay cần thêm gian + tình trạng hoàn + món hàng).
 */
/**
 * Danh sách gian của một chủ shop, đọc trên LÀN CỦA PACKING và nhớ 60 giây trong tiến trình (lát S2 + S3 của
 * docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md).
 *
 * Vì sao: tài khoản Hubsell Packing không có gian nào nên không thể có đơn để khớp. Trước đây mỗi lần khớp tem và mỗi
 * lần mở video vẫn hỏi bảng Order rồi bảng Channel (qua services/order-lookup.ts, trên bể chính của Hubsell) — đo
 * 27/12/2026: 2 trong 7 lượt database của một video rơi vào bể chính. Giờ: không có gian thì trả ngay, không câu nào.
 * Nhớ 60 giây: tài khoản vừa nối gian đầu tiên thì tối đa một phút sau video mới bắt đầu được khớp ngay lúc quay; lượt
 * dọn vẫn khớp lại sau (rematchEarly), không video nào bị bỏ sót.
 */
const OWNER_CHANNELS_TTL_MS = 60_000;
const OWNER_CHANNELS_MAX = 50_000;
const ownerChannels = new Map<string, { ids: string[]; at: number }>();

export async function ownerChannelIds(ownerId: string, now: number = Date.now()): Promise<string[]> {
  const hit = ownerChannels.get(ownerId);
  if (hit && now - hit.at < OWNER_CHANNELS_TTL_MS) return hit.ids;
  const rows = await prisma.channel.findMany({ where: { userId: ownerId }, select: { id: true } });
  const ids = rows.map((r) => r.id);
  if (ownerChannels.size >= OWNER_CHANNELS_MAX && !ownerChannels.has(ownerId)) ownerChannels.clear();
  ownerChannels.set(ownerId, { ids, at: now });
  return ids;
}

/** Quên danh sách gian đã nhớ (test, hoặc ngay sau khi một tài khoản nối / gỡ gian). */
export function forgetOwnerChannels(ownerId?: string): void {
  if (ownerId) ownerChannels.delete(ownerId);
  else ownerChannels.clear();
}

async function exactOne<T>(
  find: (where: Prisma.OrderWhereInput) => Promise<T[]>,
  ownerId: string,
  code: string,
  kind: PackVideoKind
): Promise<{ row: T; by: PackMatchedBy } | null> {
  if (MANUAL_CLIP_CODE.test(code)) return null;

  // Không có gian = không có đơn: dừng trước khi chạm bảng Order (tài khoản Hubsell Packing luôn rơi vào đây).
  const channelIds = await ownerChannelIds(ownerId);
  if (channelIds.length === 0) return null;

  const outbound = await find({ channel: { userId: ownerId }, trackingCode: code });
  if (outbound.length > 1) return null;
  if (outbound.length === 1) return { row: outbound[0], by: "TRACKING" };

  if (kind === "UNBOX") {
    const inbound = await find({ channel: { userId: ownerId }, returnTrackingCode: code });
    if (inbound.length > 1) return null;
    if (inbound.length === 1) return { row: inbound[0], by: "RETURN_TRACKING" };
  }

  const byOrderCode = await find({ channelId: { in: channelIds }, orderCode: code });
  if (byOrderCode.length > 1) return null;
  if (byOrderCode.length === 1) return { row: byOrderCode[0], by: "ORDER_CODE" };

  if (kind === "UNBOX") {
    const ids = await returnCodeLookupIds(channelIds, code);
    if (ids.length === 1) {
      const byRequest = await find({ id: ids[0], channelId: { in: channelIds } });
      if (byRequest.length === 1) return { row: byRequest[0], by: "RETURN_REQUEST" };
    }
  }
  return null;
}

export async function matchOrderByTrackingCode(
  ownerId: string,
  trackingCode: string,
  kind: PackVideoKind
): Promise<OrderMatch | null> {
  const hit = await exactOne(
    (where) => prisma.order.findMany({ where, select: MATCH_SELECT, take: 2 }),
    ownerId,
    trackingCode,
    kind
  );
  return hit ? { orderId: hit.row.id, orderCode: hit.row.orderCode, channelId: hit.row.channelId } : null;
}

/** Mỗi câu tra theo lô mang tối đa ngần này mã (danh sách IN). SỐ TỰ CHỌN. */
const BATCH_CODES = 200;

/**
 * Bản THEO LÔ cho pha "khớp lại sớm" của lượt dọn (services/pack-video/retention.ts → rematchEarly, 26/12/2026): nhiều
 * mã của MỘT chủ shop trong một – hai câu thay vì mỗi video một lượt gọi. CHỈ hai bước đầu của luật ở `exactOne` —
 * mã vận đơn chiều đi, và (quay KHUI) mã vận đơn chiều hoàn — vì đó là ca "sàn cấp mã vận đơn muộn" mà pha này sinh ra để
 * bắt. Mã đơn hàng / mã yêu cầu trả hàng (người quay gõ tay) vẫn chỉ được thử ở lần khớp lại lúc video tới hạn.
 * Cùng nguyên tắc: khớp ĐÚNG TUYỆT ĐỐI trong phạm vi chủ shop; một mã ra HƠN MỘT đơn → coi như không khớp, và không thử
 * bước sau cho mã đó. Trả map mã → đơn (mã không khớp thì không có trong map).
 */
export async function matchOrdersByTrackingCodes(
  ownerId: string,
  codes: readonly string[],
  kind: PackVideoKind
): Promise<Map<string, OrderMatch>> {
  const out = new Map<string, OrderMatch>();
  const wanted = [...new Set(codes)].filter((c) => c && !MANUAL_CLIP_CODE.test(c));
  for (let i = 0; i < wanted.length; i += BATCH_CODES) {
    const chunk = wanted.slice(i, i + BATCH_CODES);
    const outbound = await prisma.order.findMany({
      where: { channel: { userId: ownerId }, trackingCode: { in: chunk } },
      select: { ...MATCH_SELECT, trackingCode: true },
    });
    const seen = new Map<string, OrderMatch | null>(); // null = hơn một đơn cùng mã
    for (const o of outbound) {
      const code = o.trackingCode;
      if (!code) continue;
      seen.set(code, seen.has(code) ? null : { orderId: o.id, orderCode: o.orderCode, channelId: o.channelId });
    }
    for (const [code, hit] of seen) if (hit) out.set(code, hit);
    if (kind !== "UNBOX") continue;

    const rest = chunk.filter((c) => !seen.has(c)); // bước 1 không ra dòng nào mới thử chiều hoàn
    if (rest.length === 0) continue;
    const inbound = await prisma.order.findMany({
      where: { channel: { userId: ownerId }, returnTrackingCode: { in: rest } },
      select: { ...MATCH_SELECT, returnTrackingCode: true },
    });
    const seenIn = new Map<string, OrderMatch | null>();
    for (const o of inbound) {
      const code = o.returnTrackingCode;
      if (!code) continue;
      seenIn.set(code, seenIn.has(code) ? null : { orderId: o.id, orderCode: o.orderCode, channelId: o.channelId });
    }
    for (const [code, hit] of seenIn) if (hit) out.set(code, hit);
  }
  return out;
}

/** Cột của món hàng mà màn quay / hồ sơ đơn cần để vẽ dòng "tên · phân loại · số lượng · ảnh". */
export const TEM_ITEM_SELECT = {
  productName: true,
  quantity: true,
  imageUrl: true,
  channelSku: true,
  externalId: true,
  variantName: true,
  product: { select: { imageUrl: true, variantName: true } },
} satisfies Prisma.OrderItemSelect;

const TEM_SELECT = {
  id: true,
  orderCode: true,
  channelId: true,
  trackingCode: true,
  returnTrackingCode: true,
  returnStatus: true,
  channel: { select: { channelName: true, shopName: true } },
  items: { select: TEM_ITEM_SELECT },
} satisfies Prisma.OrderSelect;

export type TemOrderRow = Prisma.OrderGetPayload<{ select: typeof TEM_SELECT }>;

/**
 * Bản cho MÀN QUAY (M2.5, 26/11/2026): cùng luật khớp, nhưng MỘT câu mang về luôn gian, tình trạng hoàn và món hàng —
 * trước đó là 4 câu nối nhau (khớp → gian → tình trạng hoàn → món hàng).
 */
export function matchOrderForTem(
  ownerId: string,
  trackingCode: string,
  kind: PackVideoKind
): Promise<{ row: TemOrderRow; by: PackMatchedBy } | null> {
  return exactOne((where) => prisma.order.findMany({ where, select: TEM_SELECT, take: 2 }), ownerId, trackingCode, kind);
}
