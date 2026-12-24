// ============================================================
// ĐỐI SOÁT ĐƠN HOÀN — bộ lọc ĐƠN VỊ VẬN CHUYỂN, tầng HTTP (23/12/2026,
// docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 22).
//
// Route không chạy một câu đếm riêng cho từng hãng: số cạnh mỗi hãng được CỘNG từ câu gom theo tình trạng kho
// và lượt đọc đơn Chờ hàng về. Chỗ dễ lệch là phép cộng đó so với điều kiện Prisma của danh sách, nên test đi
// đúng đường khách đi: với MỌI tổ hợp thẻ × chip (và ô tìm), bấm từng hãng rồi so
//   · số cạnh hãng (carrierCounts)  ===  tổng số dòng bảng hiện khi chọn hãng đó;
//   · số trên thẻ / chip của từng hãng cộng lại  ===  số khi không lọc hãng.
//
// Ô lọc HÃNG CHIỀU HOÀN (24/12/2026, mục 23) đi cùng luật: `returnCarrierCounts` so với danh sách khi bấm từng
// hãng chiều hoàn, một mình và chồng lên ô hãng chiều giao.
// Dữ liệu tự tạo và tự dọn. Không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Carrier, ChannelName, ReturnStatus } from "@prisma/client";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";
import { CANCELLED_AFTER_SHIP } from "../../integrations/cancelled-after-ship";
import { RETURN_CARRIER_ALL, RETURN_CARRIER_NONE } from "../../lib/return-carrier";
import { RETURN_SHIPPING_FILTERS } from "../../lib/return-shipping";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-return-carrier-${Date.now()}`;
const DAY = 24 * 3_600_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const A = ReturnStatus.AWAITING;

interface Seed {
  code: string;
  carrier: Carrier | null;
  returnStatus: ReturnStatus;
  /** Số ngày từ lúc sàn báo hoàn (≥ 14 = quá hạn). */
  daysAgo: number;
  platformReturnStatus?: string | null;
  returnTrackingCode?: string | null;
  /** Hãng chở kiện khách trả (lượt quét đơn hoàn ghi) — thiếu = chưa có. */
  returnCarrier?: Carrier | null;
  returnDeliveredAt?: Date | null;
  returnedAt?: Date | null;
  /** Hạn khiếu nại của sàn còn mấy giờ nữa (≤ 24 = "sắp hết hạn"). */
  dueInHours?: number;
}

const SEEDS: Seed[] = [
  // SPX — đủ các nhóm vận chuyển của đơn Chờ hàng về, có đơn quá hạn lẫn chưa.
  { code: "spx-giao-that-bai-qua-han", carrier: Carrier.SPX, returnStatus: A, daysAgo: 20, platformReturnStatus: CANCELLED_AFTER_SHIP },
  { code: "spx-giao-that-bai", carrier: Carrier.SPX, returnStatus: A, daysAgo: 3, platformReturnStatus: CANCELLED_AFTER_SHIP },
  { code: "spx-dang-hoan", carrier: Carrier.SPX, returnStatus: A, daysAgo: 5, platformReturnStatus: "PROCESSING", returnTrackingCode: "SPXVN-HOAN-1", returnCarrier: Carrier.SPX },
  { code: "spx-cho-khach", carrier: Carrier.SPX, returnStatus: A, daysAgo: 1, platformReturnStatus: "REQUESTED" },
  { code: "spx-san-bao-ve", carrier: Carrier.SPX, returnStatus: A, daysAgo: 6, platformReturnStatus: "ACCEPTED", returnDeliveredAt: ago(1), dueInHours: 5 },
  { code: "spx-da-nhan", carrier: Carrier.SPX, returnStatus: ReturnStatus.RECEIVED, daysAgo: 8, returnedAt: ago(1), dueInHours: 10 },
  { code: "spx-da-nhap-kho", carrier: Carrier.SPX, returnStatus: ReturnStatus.RECEIVED_INTACT, daysAgo: 30, returnedAt: ago(20) },
  { code: "spx-hong", carrier: Carrier.SPX, returnStatus: ReturnStatus.DAMAGED, daysAgo: 9, returnedAt: ago(2) },
  // J&T
  { code: "jt-khong-tin-qua-han", carrier: Carrier.JT, returnStatus: A, daysAgo: 16 },
  // Giao J&T, kiện khách trả đi Viettel Post — ca thật của TikTok.
  { code: "jt-dang-hoan-qua-han", carrier: Carrier.JT, returnStatus: A, daysAgo: 15, platformReturnStatus: "BUYER_SHIPPED_ITEM", returnCarrier: Carrier.VIETTEL_POST },
  { code: "jt-da-nhan", carrier: Carrier.JT, returnStatus: ReturnStatus.RECEIVED, daysAgo: 4, returnedAt: ago(1), dueInHours: 3, returnCarrier: Carrier.VIETTEL_POST },
  { code: "jt-da-den-bu", carrier: Carrier.JT, returnStatus: ReturnStatus.CLAIM_SETTLED, daysAgo: 40, returnedAt: ago(30) },
  { code: "jt-xoa-so", carrier: Carrier.JT, returnStatus: ReturnStatus.WRITTEN_OFF, daysAgo: 50, returnedAt: ago(40) },
  // GHN — chỉ có đơn kho đã cầm.
  { code: "ghn-da-nhap-kho", carrier: Carrier.GHN, returnStatus: ReturnStatus.RECEIVED_INTACT, daysAgo: 12, returnedAt: ago(5), returnCarrier: Carrier.SPX },
  // Chưa rõ hãng.
  { code: "none-giao-that-bai-qua-han", carrier: null, returnStatus: A, daysAgo: 18, platformReturnStatus: CANCELLED_AFTER_SHIP, dueInHours: 8 },
  { code: "none-da-nhan", carrier: null, returnStatus: ReturnStatus.RECEIVED, daysAgo: 2, returnedAt: ago(1), returnCarrier: Carrier.JT },
  // Đơn KHÔNG hoàn — không được lọt vào số nào.
  { code: "spx-khong-hoan", carrier: Carrier.SPX, returnStatus: ReturnStatus.NONE, daysAgo: 1 },
];

const STATUS_FILTERS = ["", "AWAITING", "RECEIVED", "OVERDUE", "ISSUES", "RECEIVED_INTACT", "DUE_SOON"];
const SHIP_FILTERS = ["", ...RETURN_SHIPPING_FILTERS];
/** Các dòng của ô lọc được bấm thử: hãng có đơn, hãng không có đơn (BEST), đơn chưa rõ hãng. */
const CARRIER_KEYS = [Carrier.SPX, Carrier.JT, Carrier.GHN, Carrier.BEST, RETURN_CARRIER_NONE];
/** Các dòng của ô lọc hãng CHIỀU HOÀN được bấm thử. */
const RETURN_LEG_KEYS = [Carrier.SPX, Carrier.VIETTEL_POST, Carrier.JT, Carrier.BEST, RETURN_CARRIER_NONE];
/** Hãng chiều hoàn của một đơn mẫu, viết lại độc lập với mã chạy thật: đã ghi → theo đó; giao thất bại → hãng chiều giao. */
const legOf = (s: Seed): Carrier | null =>
  s.returnCarrier ?? (s.platformReturnStatus === CANCELLED_AFTER_SHIP ? s.carrier : null);

type Body = Record<string, any>;

describe.skipIf(!dbReady)("Đối soát đơn hoàn — lọc theo đơn vị vận chuyển", () => {
  let server: Server;
  let baseUrl = "";
  let userId = "";

  async function list(params: Record<string, string>): Promise<Body> {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== ""));
    qs.set("pageSize", "100");
    const res = await fetch(`${baseUrl}/api/warehouse/returns?${qs}`, {
      headers: { authorization: `Bearer ${signToken(userId)}` },
    });
    expect(res.status, qs.toString()).toBe(200);
    return (await res.json()) as Body;
  }

  const codes = (body: Body) => (body.items as { orderCode: string }[]).map((o) => o.orderCode.replace(`${TAG}-`, "")).sort();
  const seedCodes = (pick: (s: Seed) => boolean) => SEEDS.filter(pick).map((s) => s.code).sort();
  const hasReturn = (s: Seed) => s.returnStatus !== ReturnStatus.NONE;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    userId = (
      await prisma.user.create({
        data: { email: `${TAG}@hubsell.test`, passwordHash: "x", fullName: TAG, role: "ADMIN" },
        select: { id: true },
      })
    ).id;
    const channel = await prisma.channel.create({
      data: { userId, channelName: ChannelName.SHOPEE, shopName: TAG },
      select: { id: true },
    });
    await prisma.order.createMany({
      data: SEEDS.map((s) => ({
        channelId: channel.id,
        orderCode: `${TAG}-${s.code}`,
        customerName: "Khách thử",
        totalAmount: 100_000,
        carrier: s.carrier,
        returnStatus: s.returnStatus,
        returnRequestedAt: s.returnStatus === ReturnStatus.NONE ? null : ago(s.daysAgo),
        platformReturnStatus: s.platformReturnStatus ?? null,
        returnTrackingCode: s.returnTrackingCode ?? null,
        returnCarrier: s.returnCarrier ?? null,
        returnDeliveredAt: s.returnDeliveredAt ?? null,
        returnedAt: s.returnedAt ?? null,
        returnComplaintDueAt: s.dueInHours ? new Date(Date.now() + s.dueInHours * 3_600_000) : null,
      })),
    });
  });

  afterAll(async () => {
    if (userId) {
      await prisma.order.deleteMany({ where: { channel: { userId } } });
      await prisma.channel.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("chọn một hãng: danh sách chỉ còn đơn hoàn của hãng đó; NONE = đơn chưa rõ hãng; giá trị lạ = không lọc", async () => {
    expect(codes(await list({ carrier: "JT" }))).toEqual(seedCodes((s) => hasReturn(s) && s.carrier === Carrier.JT));
    expect(codes(await list({ carrier: RETURN_CARRIER_NONE }))).toEqual(seedCodes((s) => hasReturn(s) && s.carrier === null));
    expect(codes(await list({ carrier: "BEST" }))).toEqual([]);
    expect(codes(await list({ carrier: "KHONG-CO-HANG-NAY" }))).toEqual(seedCodes(hasReturn));
  });

  it("số cạnh từng hãng khi chưa lọc gì = số đơn hoàn của hãng đó", async () => {
    const { carrierCounts } = await list({});
    expect(carrierCounts).toMatchObject({
      [RETURN_CARRIER_ALL]: 16,
      SPX: 8,
      JT: 5,
      GHN: 1,
      BEST: 0,
      [RETURN_CARRIER_NONE]: 2,
    });
  });

  it("chọn hãng thì thẻ + chip theo hãng đó, còn số cạnh các hãng trong ô lọc giữ nguyên", async () => {
    const all = await list({});
    const jt = await list({ carrier: "JT" });
    expect(jt.summary).toMatchObject({ AWAITING: 2, RECEIVED: 1, CLAIM_SETTLED: 1, WRITTEN_OFF: 1, RECEIVED_INTACT: 0, DAMAGED: 0, overdue: 2 });
    expect(jt.shippingCounts).toMatchObject({ RETURNED: 3, RETURNING: 1, NO_SIGNAL: 1, FAILED_DELIVERY: 0, WAITING_BUYER: 0 });
    expect(jt.carrierCounts).toEqual(all.carrierCounts);
    // Dải "sắp hết hạn khiếu nại" là việc gấp của cả shop — không co theo hãng.
    expect(jt.summary.dueSoon).toBe(all.summary.dueSoon);
  });

  it("mọi tổ hợp thẻ × chip: số cạnh hãng = số dòng bảng hiện khi bấm hãng đó; các hãng cộng lại = không lọc hãng", async () => {
    for (const status of STATUS_FILTERS) {
      for (const ship of SHIP_FILTERS) {
        const at = `thẻ "${status}" chip "${ship}"`;
        const base = await list({ status, ship });
        expect(base.total, at).toBe(base.carrierCounts[RETURN_CARRIER_ALL]);
        expect(base.items.length, at).toBe(base.total);

        const sum = { total: 0, awaiting: 0, overdue: 0, returned: 0 };
        for (const carrier of CARRIER_KEYS) {
          const one = await list({ status, ship, carrier });
          expect(one.total, `${at} hãng ${carrier}`).toBe(base.carrierCounts[carrier]);
          expect(one.items.length, `${at} hãng ${carrier}`).toBe(one.total);
          expect(one.carrierCounts, `${at} hãng ${carrier}`).toEqual(base.carrierCounts);
          sum.total += one.total;
          sum.awaiting += one.summary.AWAITING;
          sum.overdue += one.summary.overdue;
          sum.returned += one.shippingCounts.RETURNED;
        }
        expect(sum.total, at).toBe(base.total);
        expect(sum.awaiting, at).toBe(base.summary.AWAITING);
        expect(sum.overdue, at).toBe(base.summary.overdue);
        expect(sum.returned, at).toBe(base.shippingCounts.RETURNED);
      }
    }
  }, 120_000);

  it("hãng chiều hoàn: danh sách theo hãng đang chở kiện về; giao thất bại = hãng chiều giao; NONE = chưa rõ", async () => {
    for (const leg of [Carrier.SPX, Carrier.VIETTEL_POST, Carrier.JT]) {
      const body = await list({ returnCarrier: leg });
      expect(codes(body), leg).toEqual(seedCodes((s) => hasReturn(s) && legOf(s) === leg));
      for (const o of body.items as { returnLegCarrier: string | null }[]) expect(o.returnLegCarrier, leg).toBe(leg);
    }
    expect(codes(await list({ returnCarrier: RETURN_CARRIER_NONE }))).toEqual(seedCodes((s) => hasReturn(s) && legOf(s) === null));
    expect(codes(await list({ returnCarrier: "BEST" }))).toEqual([]);
    // Giao J&T mà kiện trả đi Viettel Post: lọc chiều giao J&T vẫn thấy, lọc chiều hoàn J&T thì không.
    expect(codes(await list({ carrier: "JT", returnCarrier: "VIETTEL_POST" }))).toEqual(["jt-da-nhan", "jt-dang-hoan-qua-han"]);
    expect(codes(await list({ carrier: "JT", returnCarrier: "JT" }))).toEqual([]);
  });

  it("số cạnh từng hãng chiều hoàn khi chưa lọc gì", async () => {
    const { returnCarrierCounts } = await list({});
    expect(returnCarrierCounts).toMatchObject({
      [RETURN_CARRIER_ALL]: 16,
      SPX: 4,
      VIETTEL_POST: 2,
      JT: 1,
      BEST: 0,
      [RETURN_CARRIER_NONE]: 9,
    });
  });

  it("mọi tổ hợp thẻ × chip: số cạnh hãng chiều hoàn = số dòng khi bấm hãng đó; hai ô lọc hãng chồng lên nhau vẫn khớp", async () => {
    for (const status of STATUS_FILTERS) {
      for (const ship of SHIP_FILTERS) {
        const at = `thẻ "${status}" chip "${ship}"`;
        const base = await list({ status, ship });
        expect(base.returnCarrierCounts[RETURN_CARRIER_ALL], at).toBe(base.total);

        let sum = 0;
        for (const leg of RETURN_LEG_KEYS) {
          const one = await list({ status, ship, returnCarrier: leg });
          expect(one.total, `${at} chiều hoàn ${leg}`).toBe(base.returnCarrierCounts[leg]);
          expect(one.items.length, `${at} chiều hoàn ${leg}`).toBe(one.total);
          // Ô chiều hoàn giữ số của mình; ô chiều giao đếm TRONG hãng chiều hoàn đang chọn.
          expect(one.returnCarrierCounts, `${at} chiều hoàn ${leg}`).toEqual(base.returnCarrierCounts);
          expect(one.carrierCounts[RETURN_CARRIER_ALL], `${at} chiều hoàn ${leg}`).toBe(one.total);
          sum += one.total;
          if (ship === "") {
            for (const carrier of [Carrier.SPX, Carrier.JT, RETURN_CARRIER_NONE]) {
              const both = await list({ status, ship, returnCarrier: leg, carrier });
              expect(both.total, `${at} chiều hoàn ${leg} chiều giao ${carrier}`).toBe(one.carrierCounts[carrier]);
              expect(both.returnCarrierCounts[leg], `${at} chiều hoàn ${leg} chiều giao ${carrier}`).toBe(both.total);
            }
          }
        }
        expect(sum, at).toBe(base.total);
      }
    }
  }, 180_000);

  it("có ô tìm: số cạnh hãng đếm trong kết quả tìm", async () => {
    for (const status of ["", "AWAITING", "OVERDUE", "DUE_SOON"]) {
      const search = `${TAG}-spx`;
      const base = await list({ status, search });
      expect(base.carrierCounts.JT, status).toBe(0);
      expect(base.carrierCounts.SPX, status).toBe(base.total);
      expect((await list({ status, search, carrier: "SPX" })).total, status).toBe(base.carrierCounts.SPX);
      expect((await list({ status, search, carrier: "JT" })).total, status).toBe(0);
    }
  });
});
