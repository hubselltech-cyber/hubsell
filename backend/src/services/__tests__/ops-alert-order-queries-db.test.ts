// ============================================================
// BA CÂU CỦA CHUÔNG TRÊN BẢNG ĐƠN (services/ops-alert-order-queries.ts, lát L2 — 28/12/2026) phải ra ĐÚNG con số và
// ĐÚNG mã đơn như các câu Prisma mà chuông chạy trước đó. Đối chứng dưới đây chép nguyên các câu Prisma cũ của
// services/ops-alerts.ts (detectShippingFeeDiff, detectFeeAudit, topOrderRefs).
// Dữ liệu tự tạo: một chủ shop 3 gian (Shopee, TikTok, Offline) + một chủ shop "nhiễu", đơn rải quanh MỌI mép điều kiện
// (đúng ngưỡng tiền, đúng mốc ngày, thiếu mốc giao, đã / chưa quyết toán, có / không có số ước tính). Tự dọn.
// Không nối được DB → tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, FeeAuditStatus, type Prisma, ReturnStatus, ShippingDisputeStatus, ShippingStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import {
  payoutShortRefs,
  payoutShortSummary,
  pendingPayoutRefs,
  pendingPayoutSummary,
  shipDiffRefs,
  shipDiffSummary,
} from "../ops-alert-order-queries";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT "payoutShortfall", "shippingFeeDiff", "expectedPayout" FROM "Order" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();
if (!dbReady) console.log("[ops-alert-order-queries-db.test] BỎ QUA: không nối được DB dev");

const TAG = `oaq-${Date.now()}`;
const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number, extraMs = 0) => new Date(NOW - days * DAY + extraMs);
const LIMIT = 3;

type Where = Prisma.OrderWhereInput;
/** Câu gộp + top đơn kiểu cũ (Prisma), chép từ ops-alerts.ts trước lát L2. */
async function legacy(where: Where, field: "shippingFeeDiff" | "payoutShortfall") {
  const agg = await prisma.order.aggregate({ where, _count: { _all: true }, _sum: { [field]: true } });
  const rows = await prisma.order.findMany({
    where,
    orderBy: [{ [field]: "desc" }, { id: "asc" }],
    take: LIMIT,
    select: { orderCode: true, shippingFeeDiff: true, payoutShortfall: true, channel: { select: { channelName: true, shopName: true } } },
  });
  return {
    count: agg._count._all,
    total: Number((agg._sum as Record<string, unknown>)[field] ?? 0),
    refs: rows.map((r) => ({ code: r.orderCode, channelName: r.channel.channelName as string, shopName: r.channel.shopName, amount: Number(r[field]) })),
  };
}

describe.skipIf(!dbReady)("chuông trên bảng đơn — ba câu SQL khớp các câu Prisma cũ", () => {
  let owner = "";
  let noise = "";
  let empty = "";
  let nullOnly = "";
  const ch: Record<string, string> = {};

  beforeAll(async () => {
    const mkUser = async (suffix: string) =>
      (await prisma.user.create({ data: { email: `${TAG}-${suffix}@test.local`, passwordHash: "x", fullName: `${TAG}-${suffix}` }, select: { id: true } })).id;
    owner = await mkUser("a");
    noise = await mkUser("b");
    empty = await mkUser("c");
    const mkCh = async (userId: string, channelName: ChannelName, n: string) =>
      (await prisma.channel.create({ data: { userId, channelName, shopName: `${TAG}-${n}` }, select: { id: true } })).id;
    ch.sp = await mkCh(owner, ChannelName.SHOPEE, "sp");
    ch.tt = await mkCh(owner, ChannelName.TIKTOK, "tt");
    ch.off = await mkCh(owner, ChannelName.OFFLINE, "off");
    ch.noise = await mkCh(noise, ChannelName.SHOPEE, "noise");
    ch.empty = await mkCh(empty, ChannelName.SHOPEE, "empty");
    nullOnly = await mkUser("d");
    ch.empty2 = await mkCh(nullOnly, ChannelName.LAZADA, "null-only");

    const channels = [ch.sp, ch.tt, ch.off, ch.noise];
    const disputes = Object.values(ShippingDisputeStatus);
    const audits = Object.values(FeeAuditStatus);
    const statuses = [ShippingStatus.DELIVERED, ShippingStatus.DELIVERED, ShippingStatus.SHIPPING, ShippingStatus.CANCELLED];
    // Mép ngày: quanh 30 ngày (cửa sổ chênh ship / trả thiếu), 90 ngày (trần tuổi), 21 ngày (đơn thiếu mốc giao).
    const createdDays = [1, 5, 10, 20.9, 21.1, 29.9, 30.1, 45, 89.9, 90.1, 120];
    // Mép giao: quanh 7 ngày; null = chưa có mốc giao.
    const deliveredDays: (number | null)[] = [null, 1, 6.9, 7.1, 15, null, 40];
    const diffs = [0, 0, 1, 5000, 12000, 12000, 800000];
    const shorts = [0, 0, 999, 1000, 1001, 250000, 0];
    const expected = [null, 0, 54000, null, 120000, 120000, 900000];
    const data: Prisma.OrderCreateManyInput[] = [];
    for (let i = 0; i < 420; i++) {
      const delivered = deliveredDays[i % deliveredDays.length];
      data.push({
        channelId: channels[i % channels.length],
        orderCode: `${TAG}-${String(i).padStart(4, "0")}`,
        customerName: "x",
        totalAmount: 100000 + (i % 13) * 1000,
        createdAt: ago(createdDays[i % createdDays.length]),
        deliveredAt: delivered === null ? null : ago(delivered),
        shippingStatus: statuses[(i >> 1) % statuses.length],
        returnStatus: i % 9 === 4 ? ReturnStatus.AWAITING : ReturnStatus.NONE,
        isSettled: i % 3 === 0,
        shippingFeeDiff: diffs[(i >> 2) % diffs.length],
        shippingDisputeStatus: disputes[i % disputes.length],
        payoutShortfall: shorts[(i >> 3) % shorts.length],
        // Lệch pha với vòng chọn gian (i % 4) để "chờ xử lý" rơi vào MỌI gian, kể cả gian của shop nhiễu.
        payoutAuditStatus: audits[(i >> 2) % audits.length],
        expectedPayout: expected[(i >> 1) % expected.length],
      });
    }
    await prisma.order.createMany({ data });

    // Đơn nằm ĐÚNG mép và lệch 1 mili giây hai phía của từng mốc ngày (30 · 7 · 21 · 90 ngày): bắt lỗi nhầm > với >=
    // và lỗi làm tròn mất mili giây. Mỗi đơn thỏa mọi điều kiện còn lại của cả ba rổ.
    const edge: Prisma.OrderCreateManyInput[] = [];
    let n = 0;
    const mkEdge = (createdAt: Date, deliveredAt: Date | null, expectedPayout: number | null) =>
      edge.push({
        channelId: ch.tt,
        orderCode: `${TAG}-mep-${String(n++).padStart(3, "0")}`,
        customerName: "x",
        totalAmount: 70000 + n,
        createdAt,
        deliveredAt,
        shippingStatus: ShippingStatus.DELIVERED,
        returnStatus: ReturnStatus.NONE,
        isSettled: false,
        shippingFeeDiff: 3000 + n,
        shippingDisputeStatus: ShippingDisputeStatus.CHO_KHIEU_NAI,
        payoutShortfall: 2000 + n,
        payoutAuditStatus: FeeAuditStatus.CHO_XU_LY,
        expectedPayout,
      });
    for (const ms of [-1, 0, 1]) {
      mkEdge(ago(30, ms), ago(10), 50000); // mép cửa sổ 30 ngày (chênh ship, trả thiếu)
      mkEdge(ago(20), ago(7, ms), 50000); // mép "giao quá 7 ngày"
      mkEdge(ago(21, ms), null, null); // mép "chưa có mốc giao, đặt quá 21 ngày" — và KHÔNG có số ước tính
      mkEdge(ago(90, ms), ago(60), null); // mép trần tuổi 90 ngày
    }
    await prisma.order.createMany({ data: edge });

    // Chủ shop mà MỌI đơn treo đều không có số ước tính: top đơn phải lấy giá trị đơn thay cho số ước tính.
    await prisma.order.createMany({
      data: [5, 3, 9, 1].map((k, i) => ({
        channelId: ch.empty2,
        orderCode: `${TAG}-null-${i}`,
        customerName: "x",
        totalAmount: 10000 * k,
        createdAt: ago(40),
        deliveredAt: ago(30),
        shippingStatus: ShippingStatus.DELIVERED,
        returnStatus: ReturnStatus.NONE,
        isSettled: false,
        expectedPayout: null,
      })),
    });
  }, 60_000);

  afterAll(async () => {
    const channelIds = Object.values(ch).filter(Boolean);
    if (channelIds.length) {
      await prisma.order.deleteMany({ where: { channelId: { in: channelIds } } });
      const like = `${TAG}-%`;
      await prisma.$executeRaw`
        DELETE FROM "order_line_ledger" l WHERE l."orderId" IN (
          SELECT o."orderId" FROM "order_ledger" o
          WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId"))`;
      await prisma.$executeRaw`
        DELETE FROM "order_ledger" o
        WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId")`;
      await prisma.channel.deleteMany({ where: { id: { in: channelIds } } });
    }
    const users = [owner, noise, empty, nullOnly].filter(Boolean);
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
  }, 60_000);

  it("chênh phí ship chờ khiếu nại: số đơn, tổng tiền, top đơn khớp câu Prisma — với cả ba chủ shop", async () => {
    const since = ago(30);
    for (const [who, id] of [["chủ shop", owner], ["nhiễu", noise], ["không có đơn", empty]] as const) {
      const want = await legacy(
        { channel: { userId: id }, shippingFeeDiff: { gt: 0 }, shippingDisputeStatus: ShippingDisputeStatus.CHO_KHIEU_NAI, createdAt: { gte: since } },
        "shippingFeeDiff"
      );
      const got = await shipDiffSummary(id, since);
      expect(got, who).toEqual({ count: want.count, total: want.total });
      expect(await shipDiffRefs(id, since, LIMIT), who).toEqual(want.refs);
    }
    expect((await shipDiffSummary(owner, since)).count).toBeGreaterThan(5);
    expect(await shipDiffSummary(empty, since)).toEqual({ count: 0, total: 0 });
  });

  it("sàn trả thiếu chờ xử lý: đúng ngưỡng 1.000 đ (999 không tính, 1.000 có tính), khớp câu Prisma", async () => {
    const since = ago(30);
    for (const min of [1000, 1, 1001, 200000]) {
      for (const id of [owner, noise, empty]) {
        const want = await legacy(
          { channel: { userId: id }, payoutShortfall: { gte: min }, payoutAuditStatus: FeeAuditStatus.CHO_XU_LY, createdAt: { gte: since } },
          "payoutShortfall"
        );
        expect(await payoutShortSummary(id, min, since), `ngưỡng ${min}`).toEqual({ count: want.count, total: want.total });
        expect(await payoutShortRefs(id, min, since, LIMIT), `ngưỡng ${min}`).toEqual(want.refs);
      }
    }
    const at1000 = await payoutShortSummary(owner, 1000, since);
    const at1001 = await payoutShortSummary(owner, 1001, since);
    expect(at1000.count).toBeGreaterThan(at1001.count);
    expect(at1001.count).toBeGreaterThan(0);
    // Không ca nào "xanh vì rỗng": shop nhiễu cũng có đơn trả thiếu chờ xử lý, và ngưỡng cao nhất vẫn còn đơn.
    expect((await payoutShortSummary(noise, 1000, since)).count).toBeGreaterThan(0);
    expect((await payoutShortSummary(owner, 200000, since)).count).toBeGreaterThan(0);
  });

  it("giao xong quá hạn chưa trả: khớp HAI câu gộp Prisma cũ (có / không có số ước tính) và top đơn; gian Offline không tính", async () => {
    const window = { since: ago(90), deliveredBefore: ago(7), createdBefore: ago(21) };
    for (const id of [owner, noise, empty, nullOnly]) {
      const where: Where = {
        channel: { userId: id, channelName: { in: [ChannelName.SHOPEE, ChannelName.LAZADA, ChannelName.TIKTOK] } },
        isSettled: false,
        shippingStatus: ShippingStatus.DELIVERED,
        returnStatus: ReturnStatus.NONE,
        createdAt: { gte: window.since },
        OR: [{ deliveredAt: { lt: window.deliveredBefore } }, { deliveredAt: null, createdAt: { lt: window.createdBefore } }],
      };
      const [withPayout, withoutPayout, rows] = await Promise.all([
        prisma.order.aggregate({ where: { ...where, expectedPayout: { not: null } }, _count: { _all: true }, _sum: { expectedPayout: true } }),
        prisma.order.aggregate({ where: { ...where, expectedPayout: null }, _count: { _all: true }, _sum: { totalAmount: true } }),
        prisma.order.findMany({
          where,
          orderBy: [{ expectedPayout: { sort: "desc", nulls: "last" } }, { id: "asc" }],
          take: LIMIT,
          select: { orderCode: true, expectedPayout: true, totalAmount: true, channel: { select: { channelName: true, shopName: true } } },
        }),
      ]);
      const want = {
        count: withPayout._count._all + withoutPayout._count._all,
        total: Number(withPayout._sum.expectedPayout ?? 0) + Number(withoutPayout._sum.totalAmount ?? 0),
      };
      expect(await pendingPayoutSummary(id, window)).toEqual(want);
      expect(await pendingPayoutRefs(id, window, LIMIT)).toEqual(
        rows.map((r) => ({ code: r.orderCode, channelName: r.channel.channelName as string, shopName: r.channel.shopName, amount: Number(r.expectedPayout ?? r.totalAmount) }))
      );
      if (id === owner) {
        expect(want.count).toBeGreaterThan(5);
        expect(withPayout._count._all).toBeGreaterThan(0);
        expect(withoutPayout._count._all).toBeGreaterThan(0);
      }
    }
    // Chủ shop chỉ có đơn treo KHÔNG có số ước tính: tiền treo = giá trị đơn, top đơn xếp theo id (mọi số ước tính đều rỗng).
    expect(await pendingPayoutSummary(nullOnly, window)).toEqual({ count: 4, total: 180000 });
    expect((await pendingPayoutRefs(nullOnly, window, LIMIT)).map((r) => r.amount).sort((a, b) => a - b).length).toBe(3);
    // Đơn của gian Offline không bao giờ vào rổ này.
    const offlineOnly = await prisma.order.count({
      where: { channelId: ch.off, isSettled: false, shippingStatus: ShippingStatus.DELIVERED, returnStatus: ReturnStatus.NONE, createdAt: { gte: window.since }, deliveredAt: { lt: window.deliveredBefore } },
    });
    expect(offlineOnly).toBeGreaterThan(0);
  });

  it("đúng mép từng mốc ngày: đơn đặt / giao ĐÚNG mốc và lệch 1 mili giây hai phía nằm đúng bên như câu Prisma", async () => {
    // Các vòng so ở ba ca trên đã gồm các đơn mép (cùng chủ shop). Ở đây chốt thêm bằng số tuyệt đối để lệch là thấy ngay.
    const edgeCodes = `${TAG}-mep-`;
    const inShip = await prisma.order.count({ where: { channelId: ch.tt, orderCode: { startsWith: edgeCodes }, shippingFeeDiff: { gt: 0 }, createdAt: { gte: ago(30) } } });
    const outShip = await prisma.order.count({ where: { channelId: ch.tt, orderCode: { startsWith: edgeCodes }, createdAt: { lt: ago(30) } } });
    // ago(30, -1) cũ hơn mốc 1 ms → ngoài; ago(30, 0) đúng mốc → trong (>=); ago(30, +1) → trong.
    expect(outShip).toBeGreaterThan(0);
    expect(inShip).toBeGreaterThan(0);
    const all = await shipDiffSummary(owner, ago(30));
    const shifted = await shipDiffSummary(owner, ago(30, 1));
    // Dời mốc muộn hơn 1 ms thì đơn nằm ĐÚNG mốc rơi ra: đúng một đơn (đơn mép có createdAt = ago(30, 0)).
    expect(all.count - shifted.count).toBe(1);
  });

  it("mốc ngày tính theo giờ UTC dù phiên database đặt múi giờ nào (đơn đặt cách mốc vài phút nằm đúng bên)", async () => {
    // Hai mốc cách nhau 2 phút quanh một đơn: nếu tham số bị đổi theo múi giờ của phiên (lệch 7 giờ) thì hai số bằng nhau.
    const probe = await prisma.order.create({
      data: { channelId: ch.sp, orderCode: `${TAG}-moc`, customerName: "x", totalAmount: 1, createdAt: ago(3), shippingFeeDiff: 777 },
      select: { createdAt: true },
    });
    const before = await shipDiffSummary(owner, new Date(probe.createdAt.getTime() - 60_000));
    const after = await shipDiffSummary(owner, new Date(probe.createdAt.getTime() + 60_000));
    expect(before.count - after.count).toBe(1);
    expect(before.total - after.total).toBe(777);
  });
});
