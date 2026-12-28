// ============================================================
// DANH SÁCH ĐƠN — câu lấy trang theo từng gian (services/order-list.ts) phải ra ĐÚNG các đơn, ĐÚNG thứ tự
// như đường Prisma cũ, trên Postgres thật (25/11/2026, docs/DONG-BO-GIAI-DOAN-3.md mục 8.10).
// So id hai đường trên mọi bộ lọc × phạm vi gian × vị trí trang. Bộ lọc viết hai lần (where Prisma + SQL) nên
// test này là rào chống lệch: thêm bộ lọc mới mà quên một bên thì đỏ ở đây.
// Tự tạo một chủ shop thử 3 gian + một chủ shop "nhiễu", xong tự xóa; không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Carrier, ChannelName, ReturnStatus, ShippingStatus } from "@prisma/client";
import type { ChannelScope } from "../../lib/channel-filter";
import { prisma } from "../../lib/prisma";
import {
  type OrderListFilters,
  orderListWhere,
  parseOrderListFilters,
  parseOrderListSort,
  pinnedOrderCount,
  pinnedOrderIdsBySku,
  pinnedOrderIdsPage,
  pinnedOrderWhere,
  restOrderIdsPage,
  restOrderWhere,
} from "../order-list";
import { ALL_CARRIERS_KEY, EXPRESS_CARRIER_KEY, orderListCounts } from "../order-list-counts";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT "itemCount", "packingDoneAt", "cancelRequestedAt" FROM "Order" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `olist-${Date.now()}`;
const BASE = Date.parse("2026-11-01T00:00:00.000Z");

/** Đường đối chứng: đúng mảnh where cũ của route, thêm luật trùng giây theo id để so được từng vị trí. */
async function legacyIds(scope: ChannelScope, f: OrderListFilters, skip: number, take: number): Promise<string[]> {
  const rows = await prisma.order.findMany({
    where: restOrderWhere(orderListWhere(scope, f)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

describe.skipIf(!dbReady)("Danh sách đơn — lấy trang theo từng gian khớp đường Prisma cũ", () => {
  let owner = "";
  let noise = "";
  const ch: string[] = [];
  let chNoise = "";

  beforeAll(async () => {
    const mkUser = async (suffix: string) =>
      (
        await prisma.user.create({
          data: { email: `${TAG}-${suffix}@test.local`, passwordHash: "x", fullName: `${TAG}-${suffix}` },
          select: { id: true },
        })
      ).id;
    owner = await mkUser("a");
    noise = await mkUser("b");
    const mkCh = async (userId: string, channelName: ChannelName, n: string) =>
      (await prisma.channel.create({ data: { userId, channelName, shopName: `${TAG}-${n}` }, select: { id: true } })).id;
    ch.push(await mkCh(owner, ChannelName.SHOPEE, "sp1"));
    ch.push(await mkCh(owner, ChannelName.SHOPEE, "sp2"));
    ch.push(await mkCh(owner, ChannelName.TIKTOK, "tt"));
    chNoise = await mkCh(noise, ChannelName.SHOPEE, "noise");

    const statuses = Object.values(ShippingStatus);
    const carrierNames = [null, "SPX Express", "Hỏa Tốc - Ahamove", "GrabExpress", "J&T Express", "SPX Instant", "Giao Hàng Nhanh"];
    const carriers = [null, Carrier.SPX, Carrier.GHN, Carrier.JT];
    const returns = Object.values(ReturnStatus);
    const names = ["Nguyễn Văn A", "trần thị b", "Lê 100% OK", "Phạm_C", "Khách \\ lạ"];
    const data = [];
    for (let i = 0; i < 180; i++) {
      const channelId = i % 9 === 0 ? chNoise : ch[i % 3];
      data.push({
        channelId,
        orderCode: `${TAG}-${String(i).padStart(4, "0")}${i % 11 === 0 ? "_X" : ""}`,
        customerName: names[i % names.length],
        customerPhone: i % 4 === 0 ? null : `09${String(10000000 + i * 7919).slice(0, 8)}`,
        totalAmount: 100000 + i,
        shippingStatus: statuses[i % statuses.length],
        shippingCarrierName: carrierNames[i % carrierNames.length],
        carrier: carriers[i % carriers.length],
        trackingCode: i % 3 === 0 ? null : `${TAG}VD${i}`,
        returnTrackingCode: i % 10 === 0 ? `${TAG}HOAN${i}` : null,
        returnStatus: i % 13 === 0 ? returns[1] : returns[0],
        itemCount: i % 5 === 0 ? 0 : i % 2 === 0 ? 1 : 3,
        labelPrintedAt: i % 3 === 1 ? new Date(BASE) : null,
        // i % 8 === 2: có cả đơn ĐÃ GÓI MÀ CHƯA CÓ DẤU ĐÃ IN (khách in vận đơn ngoài Hubsell rồi quét
        // đóng gói) — ca làm chip "Chưa in" chồng lên chip "Đã đóng gói" trước 02/12/2026.
        packingDoneAt: i % 6 === 1 || i % 8 === 2 ? new Date(BASE) : null,
        cancelRequestedAt: i % 17 === 0 ? new Date(BASE) : null,
        // Hàng đặt trước (18/12/2026): rải qua mọi trạng thái + mọi gian, kể cả đơn hỏa tốc / xin hủy.
        isPreOrder: i % 7 === 3,
        // Cứ 4 đơn liền nhau trùng giây tạo → kiểm luật trùng giây qua ranh giới trang.
        createdAt: new Date(BASE + Math.floor(i / 4) * 60_000),
      });
    }
    await prisma.order.createMany({ data });

    // DÒNG HÀNG cho kiểu xếp "theo SKU" (01/12/2026). Ít mã SKU để nhiều đơn trùng nhau; có mã chỉ khác
    // hoa / thường và mã là tiền tố của mã khác để bắt lỗi so chuỗi; đơn 3 dòng ghi dòng theo thứ tự xoay
    // vòng để kiểm "giống nhau không phụ thuộc sàn ghi dòng nào trước". Đơn itemCount = 0 không có dòng.
    const created = await prisma.order.findMany({
      where: { channelId: { in: [...ch, chNoise] } },
      select: { id: true, orderCode: true, itemCount: true },
    });
    const skus = ["A", "A-1", "a-1", "A1", "B_2"];
    const lines = [];
    for (const o of created) {
      const i = Number(o.orderCode.slice(TAG.length + 1, TAG.length + 5));
      const mk = (channelSku: string, quantity: number) => ({
        orderId: o.id,
        channelSku,
        productName: `SP ${channelSku}`,
        quantity,
        price: 1000,
      });
      if (o.itemCount === 1) lines.push(mk(skus[i % skus.length], 1 + (i % 3)));
      else if (o.itemCount > 1) {
        const combo = [mk("A", 1), mk(skus[1 + (i % 2)], 1 + (i % 2)), mk("B_2", 10 + (i % 2))];
        for (let k = 0; k < combo.length; k++) lines.push(combo[(k + i) % combo.length]);
      }
    }
    await prisma.orderItem.createMany({ data: lines });
  });

  afterAll(async () => {
    const channelIds = [...ch, chNoise].filter(Boolean);
    if (channelIds.length) {
      await prisma.order.deleteMany({ where: { channelId: { in: channelIds } } });
      await prisma.channel.deleteMany({ where: { id: { in: channelIds } } });
      // Sổ cái đơn không gắn khóa ngoại tới "Order": xóa đơn thử xong phải tự quét dòng mồ côi theo tiền
      // tố mã đơn, không thì các test "sổ cái = kéo đơn" đỏ ở lượt sau.
      const like = `${TAG}-%`;
      await prisma.$executeRaw`
        DELETE FROM "order_line_ledger" l WHERE l."orderId" IN (
          SELECT o."orderId" FROM "order_ledger" o
          WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId"))`;
      await prisma.$executeRaw`
        DELETE FROM "order_ledger" o
        WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId")`;
    }
    const users = [owner, noise].filter(Boolean);
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  const filterCases: Record<string, Record<string, unknown>> = {
    "không lọc (tab Tất cả)": {},
    "tab Chờ xử lý": { shippingStatus: "PENDING" },
    "tab Đã xử lý": { shippingStatus: "PROCESSED" },
    "tab Đã giao": { shippingStatus: "DELIVERED" },
    "Đã xử lý · chưa in": { shippingStatus: "PROCESSED", printed: "no" },
    "Đã xử lý · đã in chưa gói": { shippingStatus: "PROCESSED", printed: "yes" },
    "đã đóng gói": { printed: "packed" },
    "hỏa tốc": { carrier: "EXPRESS" },
    // Hai mảnh OR (hỏa tốc + ô tìm) cùng lúc — trước 19/12/2026 đường Prisma đánh rơi lọc hỏa tốc.
    "hỏa tốc · tìm tên": { carrier: "EXPRESS", search: "nguyễn" },
    "hãng SPX": { carrier: "SPX" },
    "hãng lạ (bỏ qua)": { carrier: "KHONG_CO" },
    "đặt trước": { preOrder: "yes" },
    "hàng thường": { preOrder: "no" },
    "Chờ xử lý · đặt trước": { shippingStatus: "PENDING", preOrder: "yes" },
    "preOrder giá trị lạ = không lọc": { preOrder: "maybe" },
    "đơn 1 dòng": { orderType: "single" },
    "đơn nhiều dòng": { orderType: "multi" },
    "đơn hoàn": { returnStatus: Object.values(ReturnStatus)[1] },
    "khách xin hủy (nhóm thường phải rỗng)": { cancelRequested: "1" },
    "tìm mã đơn": { search: `${TAG}-001` },
    "tìm tên không phân biệt hoa thường": { search: "TRẦN THỊ" },
    "tìm số điện thoại có dấu cách": { search: "09 10" },
    "tìm mã vận đơn": { search: `${TAG}vd1` },
    "tìm mã vận đơn hoàn": { search: `${TAG}HOAN` },
    "tìm ký tự %": { search: "100%" },
    "tìm ký tự _": { search: "_" },
    "tìm ký tự \\": { search: "\\" },
    "gộp nhiều bộ lọc": { shippingStatus: "DELIVERED", orderType: "multi", search: "nguyễn" },
  };

  it("mọi bộ lọc × phạm vi gian × vị trí trang: cùng id, cùng thứ tự", async () => {
    const scopes: Record<string, ChannelScope> = {
      "cả shop": { userId: owner },
      "một gian": { userId: owner, id: ch[1] },
      "nhân viên 2 gian": { userId: owner, id: { in: [ch[0], ch[2]] } },
      "nhân viên chưa được phân gian": { userId: owner, id: { in: [] } },
      "lọc theo sàn": { userId: owner, channelName: ChannelName.SHOPEE },
      "gian của shop khác (phải rỗng)": { userId: owner, id: chNoise },
    };
    const pages: [number, number][] = [
      [0, 20],
      [0, 7],
      [7, 7],
      [14, 7],
      [3, 50],
      [150, 20],
    ];
    let compared = 0;
    let nonEmpty = 0;
    for (const [fname, query] of Object.entries(filterCases)) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(scopes)) {
        for (const [skip, take] of pages) {
          const [want, got] = await Promise.all([legacyIds(scope, f, skip, take), restOrderIdsPage(scope, f, skip, take)]);
          expect(got, `${fname} · ${sname} · skip ${skip} take ${take}`).toEqual(want);
          compared++;
          if (want.length) nonEmpty++;
        }
      }
    }
    expect(compared).toBe(Object.keys(filterCases).length * Object.keys(scopes).length * pages.length);
    // Chống test "xanh vì rỗng": phải có nhiều ca thật sự có dòng.
    expect(nonEmpty).toBeGreaterThan(compared / 4);
  }, 180_000);

  it("không bao giờ lọt đơn của shop khác, kể cả khi shop mình không còn dòng nào khớp", async () => {
    const mine = new Set(
      (await prisma.order.findMany({ where: { channelId: { in: ch } }, select: { id: true } })).map((o) => o.id)
    );
    const all = await restOrderIdsPage({ userId: owner }, parseOrderListFilters({}), 0, 500);
    expect(all.length).toBeGreaterThan(100);
    expect(all.every((id) => mine.has(id))).toBe(true);
    expect(
      await restOrderIdsPage({ userId: owner }, parseOrderListFilters({ search: "khong-co-don-nao-nhu-the" }), 0, 20)
    ).toEqual([]);
  });

  // ===== SỐ ĐẾM CỦA MÀN (19/12/2026, services/order-list-counts.ts) =====
  // Một câu gom thay năm câu đếm; đối chứng là chính các câu Prisma route chạy trước đó, cộng một luật mới:
  // số cạnh từng dòng của ô lọc hãng (kể cả dòng "mọi hãng") = số đơn bảng hiện ra khi bấm vào dòng đó, các
  // bộ lọc khác giữ nguyên.
  it("số đếm một câu gom khớp đường Prisma: tổng, tab, ba chip Đã xử lý, từng hãng vận chuyển", async () => {
    const scopes: Record<string, ChannelScope> = {
      "cả shop": { userId: owner },
      "một gian": { userId: owner, id: ch[1] },
      "nhân viên 2 gian": { userId: owner, id: { in: [ch[0], ch[2]] } },
      "nhân viên chưa được phân gian": { userId: owner, id: { in: [] } },
      "lọc theo sàn": { userId: owner, channelName: ChannelName.SHOPEE },
      "gian của shop khác (phải rỗng)": { userId: owner, id: chNoise },
    };
    const countCases: Record<string, Record<string, unknown>> = {
      ...filterCases,
      "Chờ xử lý · hỏa tốc": { shippingStatus: "PENDING", carrier: "EXPRESS" },
      "Đã xử lý · chưa in · hãng SPX": { shippingStatus: "PROCESSED", printed: "no", carrier: "SPX" },
      "Đã xử lý · đã gói · hỏa tốc": { shippingStatus: "PROCESSED", printed: "packed", carrier: "EXPRESS" },
      "đã in chưa gói · hãng J&T · tìm tên": { printed: "yes", carrier: "JT", search: "nguyễn" },
      "khách xin hủy · hãng GHN": { cancelRequested: "1", carrier: "GHN" },
    };
    const carrierKeys = [EXPRESS_CARRIER_KEY, ...Object.values(Carrier)];
    let withCarrierRows = 0;
    for (const [fname, query] of Object.entries(countCases)) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(scopes)) {
        const where = orderListWhere(scope, f);
        const [got, total, byStatus, notPrinted, printed, packed, anyCarrier, ...perCarrier] = await Promise.all([
          orderListCounts(scope, f),
          prisma.order.count({ where }),
          prisma.order.groupBy({
            by: ["shippingStatus"],
            _count: { _all: true },
            where: { ...where, shippingStatus: undefined, labelPrintedAt: undefined, packingDoneAt: undefined },
          }),
          prisma.order.count({
            where: { ...where, shippingStatus: ShippingStatus.PROCESSED, labelPrintedAt: null, packingDoneAt: null },
          }),
          prisma.order.count({
            where: { ...where, shippingStatus: ShippingStatus.PROCESSED, labelPrintedAt: { not: null }, packingDoneAt: null },
          }),
          prisma.order.count({
            where: { ...where, shippingStatus: ShippingStatus.PROCESSED, labelPrintedAt: undefined, packingDoneAt: { not: null } },
          }),
          prisma.order.count({ where: orderListWhere(scope, { ...f, carrier: null }) }),
          ...carrierKeys.map((carrier) =>
            prisma.order.count({ where: orderListWhere(scope, { ...f, carrier: carrier as OrderListFilters["carrier"] }) })
          ),
        ]);
        const wantCounts: Record<string, number> = { ALL: 0 };
        for (const g of byStatus) {
          wantCounts[g.shippingStatus] = g._count._all;
          wantCounts.ALL += g._count._all;
        }
        wantCounts.PROCESSED_NOT_PRINTED = notPrinted;
        wantCounts.PROCESSED_PRINTED = printed;
        wantCounts.PROCESSED_PACKED = packed;
        const wantCarriers = {
          [ALL_CARRIERS_KEY]: anyCarrier,
          ...Object.fromEntries(carrierKeys.map((k, i) => [k, perCarrier[i]])),
        };
        const label = fname + " · " + sname;
        expect(got.total, label + " · tổng").toBe(total);
        expect(got.counts, label + " · tab + chip").toEqual(wantCounts);
        expect(got.carrierCounts, label + " · từng hãng").toEqual(wantCarriers);
        if (perCarrier.some((n) => n > 0)) withCarrierRows++;
      }
    }
    // Chống test "xanh vì rỗng": phần lớn ca phải thật sự có đơn ở ít nhất một hãng.
    expect(withCarrierRows).toBeGreaterThan(Object.keys(countCases).length * 2);
  }, 180_000);

  it("số theo hãng: hỏa tốc đếm theo tên hãng nguyên văn, đơn chưa gán hãng không thuộc hãng nào", async () => {
    const scope: ChannelScope = { userId: owner };
    const { total, carrierCounts } = await orderListCounts(scope, parseOrderListFilters({}));
    // Dữ liệu thử có đơn hỏa tốc mang đủ kiểu mã hãng (kể cả chưa gán) và đơn không có tên hãng.
    expect(carrierCounts[EXPRESS_CARRIER_KEY]).toBeGreaterThan(0);
    expect(carrierCounts[Carrier.SPX]).toBeGreaterThan(0);
    expect(carrierCounts[Carrier.BEST]).toBe(0);
    const unassigned = await prisma.order.count({ where: { channelId: { in: ch }, carrier: null } });
    expect(unassigned).toBeGreaterThan(0);
    const byEnum = Object.values(Carrier).reduce((sum, c) => sum + carrierCounts[c], 0);
    expect(byEnum).toBe(total - unassigned);
  });

  it("take = 0 không chạm database; trang vượt cuối trả rỗng", async () => {
    expect(await restOrderIdsPage({ userId: owner }, parseOrderListFilters({}), 0, 0)).toEqual([]);
    expect(await restOrderIdsPage({ userId: owner }, parseOrderListFilters({}), 10_000, 20)).toEqual([]);
  });

  // 02/12/2026 — khách báo: đơn in rồi, quét đóng gói rồi mà vẫn nằm ở chip "Chưa in phiếu". Đơn in vận đơn
  // ngoài Hubsell không có dấu đã in; chip "Chưa in" trước đó không loại đơn đã gói nên chồng lên chip
  // "Đã đóng gói". Luật: ba chip con chia tab Đã xử lý thành ba nhóm RỜI NHAU, cộng lại đủ cả tab.
  it("ba chip con của tab Đã xử lý rời nhau và cộng lại đủ cả tab; đơn đã gói không nằm ở Chưa in", async () => {
    const scope: ChannelScope = { userId: owner };
    const chip = (printed?: string) =>
      parseOrderListFilters({ shippingStatus: "PROCESSED", ...(printed ? { printed } : {}) });
    const prismaIds = async (f: OrderListFilters) =>
      (await prisma.order.findMany({ where: orderListWhere(scope, f), select: { id: true } })).map((o) => o.id);

    const packedNotPrinted = (
      await prisma.order.findMany({
        where: {
          channelId: { in: ch },
          shippingStatus: ShippingStatus.PROCESSED,
          labelPrintedAt: null,
          packingDoneAt: { not: null },
        },
        select: { id: true },
      })
    ).map((o) => o.id);
    // Chống test "xanh vì rỗng": dữ liệu thử phải có đúng ca khách gặp.
    expect(packedNotPrinted.length).toBeGreaterThan(0);

    for (const [name, ids] of [
      ["đường Prisma (đếm chip)", prismaIds],
      ["đường SQL (danh sách)", (f: OrderListFilters) => restOrderIdsPage(scope, f, 0, 500)],
    ] as const) {
      const [all, no, yes, packed] = await Promise.all([ids(chip()), ids(chip("no")), ids(chip("yes")), ids(chip("packed"))]);
      expect(no.length, `${name}: chip Chưa in phải có đơn`).toBeGreaterThan(0);
      expect(yes.length, `${name}: chip Đang đóng gói phải có đơn`).toBeGreaterThan(0);
      expect(packed.length, `${name}: chip Đã đóng gói phải có đơn`).toBeGreaterThan(0);
      const union = [...no, ...yes, ...packed];
      expect(new Set(union).size, `${name}: ba chip không được chồng nhau`).toBe(union.length);
      expect([...union].sort(), `${name}: ba chip cộng lại = cả tab`).toEqual([...all].sort());
      const noSet = new Set(no);
      expect(packedNotPrinted.filter((id) => noSet.has(id)), `${name}: đơn đã gói lọt vào Chưa in`).toEqual([]);
    }
    // Đường Prisma thấy mọi đơn (kể cả nhóm ghim) nên phải gặp đủ các đơn đã gói mà chưa có dấu in.
    const packedAll = new Set(await prismaIds(chip("packed")));
    expect(packedNotPrinted.every((id) => packedAll.has(id))).toBe(true);
  });
  // ===== SẮP XẾP (01/12/2026) — chỉ tab Chờ xử lý / Đã xử lý =====

  const sortScopes = (): Record<string, ChannelScope> => ({
    "cả shop": { userId: owner },
    "một gian": { userId: owner, id: ch[1] },
    "nhân viên 2 gian": { userId: owner, id: { in: [ch[0], ch[2]] } },
    "lọc theo sàn": { userId: owner, channelName: ChannelName.SHOPEE },
    "gian của shop khác (phải rỗng)": { userId: owner, id: chNoise },
  });
  const sortFilterCases: Record<string, Record<string, unknown>> = {
    "tab Chờ xử lý": { shippingStatus: "PENDING" },
    "tab Đã xử lý": { shippingStatus: "PROCESSED" },
    "Đã xử lý · chưa in": { shippingStatus: "PROCESSED", printed: "no" },
    "Chờ xử lý · đơn 1 dòng": { shippingStatus: "PENDING", orderType: "single" },
    "Chờ xử lý · đơn nhiều dòng": { shippingStatus: "PENDING", orderType: "multi" },
    "Đã xử lý · hãng SPX": { shippingStatus: "PROCESSED", carrier: "SPX" },
    "Chờ xử lý · tìm tên": { shippingStatus: "PENDING", search: "nguyễn" },
  };
  const sortPages: [number, number][] = [
    [0, 300],
    [0, 4],
    [4, 4],
    [8, 4],
    [2, 9],
    [500, 20],
  ];

  it("cũ nhất trước: cùng id, cùng thứ tự với đường Prisma xếp ngược", async () => {
    let nonEmpty = 0;
    for (const [fname, query] of Object.entries(sortFilterCases)) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(sortScopes())) {
        for (const [skip, take] of sortPages) {
          const want = (
            await prisma.order.findMany({
              where: restOrderWhere(orderListWhere(scope, f)),
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              skip,
              take,
              select: { id: true },
            })
          ).map((r) => r.id);
          const got = await restOrderIdsPage(scope, f, skip, take, "oldest");
          expect(got, `${fname} · ${sname} · skip ${skip} take ${take}`).toEqual(want);
          if (want.length) nonEmpty++;
        }
      }
    }
    expect(nonEmpty).toBeGreaterThan(20);
  }, 180_000);

  /** Bản JavaScript của luật xếp theo SKU — viết độc lập với câu SQL để hai bên soát nhau. */
  async function skuSortedIds(scope: ChannelScope, f: OrderListFilters) {
    const rows = await prisma.order.findMany({
      where: restOrderWhere(orderListWhere(scope, f)),
      select: { id: true, createdAt: true, items: { select: { id: true, channelSku: true, quantity: true } } },
    });
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const keyed = rows.map((o) => {
      const its = [...o.items].sort(
        (a, b) => cmp(a.channelSku, b.channelSku) || a.quantity - b.quantity || cmp(a.id, b.id)
      );
      return {
        id: o.id,
        at: o.createdAt.getTime(),
        group: its.length === 1 ? 0 : its.length > 1 ? 1 : 2,
        sig: its.map((i) => `${i.channelSku}\u001f${String(i.quantity).padStart(9, "0")}`).join("\u001e"),
      };
    });
    keyed.sort((a, b) => a.group - b.group || cmp(a.sig, b.sig) || a.at - b.at || cmp(a.id, b.id));
    return keyed;
  }

  it("theo SKU: khớp luật xếp viết bằng JavaScript trên mọi bộ lọc × phạm vi × trang", async () => {
    let nonEmpty = 0;
    for (const [fname, query] of Object.entries(sortFilterCases)) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(sortScopes())) {
        const all = (await skuSortedIds(scope, f)).map((k) => k.id);
        for (const [skip, take] of sortPages) {
          const got = await restOrderIdsPage(scope, f, skip, take, "sku");
          expect(got, `${fname} · ${sname} · skip ${skip} take ${take}`).toEqual(all.slice(skip, skip + take));
          if (got.length) nonEmpty++;
        }
      }
    }
    expect(nonEmpty).toBeGreaterThan(20);
  }, 180_000);

  it("theo SKU: đơn giống hệt nhau đứng liền nhau, đơn 1 dòng trước đơn nhiều dòng, đơn không dòng cuối", async () => {
    // Tab Đã xử lý: bộ dữ liệu thử có đủ đơn 1 dòng, 3 dòng và không dòng ở trạng thái này.
    const f = parseOrderListFilters({ shippingStatus: "PROCESSED" });
    const scope: ChannelScope = { userId: owner };
    const keyed = await skuSortedIds(scope, f);
    const got = await restOrderIdsPage(scope, f, 0, 300, "sku");
    expect(got).toEqual(keyed.map((k) => k.id));
    const byId = new Map(keyed.map((k) => [k.id, k]));
    const seq = got.map((id) => byId.get(id)!);
    // Nhóm không bao giờ lùi: 0 (một dòng) → 1 (nhiều dòng) → 2 (không dòng).
    expect(seq.map((k) => k.group)).toEqual([...seq.map((k) => k.group)].sort((a, b) => a - b));
    // Mỗi chữ ký chỉ xuất hiện thành MỘT dải liền — không bị đơn khác chen giữa.
    const runs = seq.filter((k, i) => i === 0 || k.sig !== seq[i - 1].sig || k.group !== seq[i - 1].group).length;
    expect(runs).toBe(new Set(seq.map((k) => `${k.group}|${k.sig}`)).size);
    // Dữ liệu thử phải thật sự có đơn trùng nhau ở cả hai nhóm, không thì ca này xanh vì rỗng.
    const dup = (g: number) => {
      const sigs = seq.filter((k) => k.group === g).map((k) => k.sig);
      return sigs.length - new Set(sigs).size;
    };
    expect(dup(0)).toBeGreaterThan(0);
    expect(dup(1)).toBeGreaterThan(0);
  });

  it("theo SKU ở khối GHIM: đơn xin hủy trên cùng, rồi hỏa tốc gom theo SKU", async () => {
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    let nonEmpty = 0;
    for (const query of [{ shippingStatus: "PENDING" }, { shippingStatus: "PROCESSED" }, { shippingStatus: "PROCESSED", printed: "no" }]) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(sortScopes())) {
        const rows = await prisma.order.findMany({
          where: pinnedOrderWhere(orderListWhere(scope, f)),
          select: {
            id: true,
            createdAt: true,
            cancelRequestedAt: true,
            cancelRequestDueAt: true,
            items: { select: { id: true, channelSku: true, quantity: true } },
          },
        });
        const keyed = rows.map((o) => {
          const its = [...o.items].sort(
            (a, b) => cmp(a.channelSku, b.channelSku) || a.quantity - b.quantity || cmp(a.id, b.id)
          );
          return {
            id: o.id,
            at: o.createdAt.getTime(),
            notCancel: o.cancelRequestedAt ? 0 : 1,
            due: o.cancelRequestDueAt?.getTime() ?? Infinity,
            asked: o.cancelRequestedAt?.getTime() ?? Infinity,
            group: its.length === 1 ? 0 : its.length > 1 ? 1 : 2,
            sig: its.map((i) => `${i.channelSku}${String(i.quantity).padStart(9, "0")}`).join(""),
          };
        });
        const num = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
        keyed.sort(
          (a, b) =>
            a.notCancel - b.notCancel ||
            num(a.due, b.due) ||
            num(a.asked, b.asked) ||
            a.group - b.group ||
            cmp(a.sig, b.sig) ||
            a.at - b.at ||
            cmp(a.id, b.id)
        );
        const all = keyed.map((k) => k.id);
        for (const [skip, take] of sortPages) {
          const got = await pinnedOrderIdsBySku(scope, f, skip, take);
          expect(got, `${JSON.stringify(query)} · ${sname} · skip ${skip} take ${take}`).toEqual(all.slice(skip, skip + take));
          if (got.length) nonEmpty++;
        }
      }
    }
    expect(nonEmpty).toBeGreaterThan(8);
  }, 180_000);

  it("tab không cho sắp xếp: ?sort= bị bỏ qua, thứ tự y như mặc định", async () => {
    const scope: ChannelScope = { userId: owner };
    for (const query of [{}, { shippingStatus: "DELIVERED" }, { shippingStatus: "SHIPPING" }, { printed: "packed" }]) {
      const f = parseOrderListFilters(query);
      const base = await restOrderIdsPage(scope, f, 0, 50);
      expect(await restOrderIdsPage(scope, f, 0, 50, "oldest")).toEqual(base);
      expect(await restOrderIdsPage(scope, f, 0, 50, "sku")).toEqual(base);
      expect(parseOrderListSort({ ...query, sort: "sku" }, f)).toBe("newest");
    }
    const pending = parseOrderListFilters({ shippingStatus: "PENDING" });
    expect(parseOrderListSort({ sort: "sku" }, pending)).toBe("sku");
    expect(parseOrderListSort({ sort: "oldest" }, pending)).toBe("oldest");
    expect(parseOrderListSort({ sort: "x; DROP TABLE" }, pending)).toBe("newest");
    expect(parseOrderListSort({}, pending)).toBe("newest");
  });

  // ===== NHÓM GHIM THEO HAI NHÁNH (28/12/2026, lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md) =====
  // Đường mới (pinnedOrderCount / pinnedOrderIdsPage) tách chữ OR của đường Prisma thành hai nhánh rời nhau. Đối
  // chứng là ĐÚNG hai câu Prisma mà route đang chạy. Đứng CUỐI tệp vì nó sửa hạn trả lời của các đơn xin hủy.
  it("nhóm ghim đường SQL: số đếm và từng id khớp đường Prisma trên mọi bộ lọc × phạm vi × trang × chiều xếp", async () => {
    // Hạn trả lời khác nhau, có trùng và có NULL, để thứ tự trong khối xin hủy thật sự được kiểm.
    const cancels = await prisma.order.findMany({
      where: { channelId: { in: [...ch, chNoise] }, cancelRequestedAt: { not: null } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    expect(cancels.length).toBeGreaterThan(5);
    for (let k = 0; k < cancels.length; k++) {
      await prisma.order.update({
        where: { id: cancels[k].id },
        data: {
          cancelRequestDueAt: k % 3 === 0 ? null : new Date(BASE + (k % 4) * 3_600_000),
          cancelRequestedAt: new Date(BASE + (k % 5) * 60_000),
        },
      });
    }
    const scopes: Record<string, ChannelScope> = {
      "cả shop": { userId: owner },
      "một gian": { userId: owner, id: ch[1] },
      "nhân viên 2 gian": { userId: owner, id: { in: [ch[0], ch[2]] } },
      "nhân viên chưa được phân gian": { userId: owner, id: { in: [] } },
      "lọc theo sàn": { userId: owner, channelName: ChannelName.SHOPEE },
      "gian của shop khác (phải rỗng)": { userId: owner, id: chNoise },
    };
    const pinnedCases: Record<string, Record<string, unknown>> = {
      ...filterCases,
      "tab Đang giao (chỉ còn đơn xin hủy)": { shippingStatus: "SHIPPING" },
      "tab Đã hủy": { shippingStatus: "CANCELLED" },
      "Chờ xử lý · hỏa tốc": { shippingStatus: "PENDING", carrier: "EXPRESS" },
      "Chờ xử lý · xin hủy": { shippingStatus: "PENDING", cancelRequested: "1" },
      "xin hủy · hỏa tốc": { cancelRequested: "1", carrier: "EXPRESS" },
      "Đã xử lý · đã gói · hãng SPX": { shippingStatus: "PROCESSED", printed: "packed", carrier: "SPX" },
      "Đã xử lý · đơn 1 dòng · đặt trước": { shippingStatus: "PROCESSED", orderType: "single", preOrder: "yes" },
    };
    const pages: [number, number][] = [
      [0, 20],
      [0, 3],
      [3, 3],
      [2, 50],
      [40, 20],
    ];
    let compared = 0;
    let nonEmpty = 0;
    let cancelAndExpress = 0;
    for (const [fname, query] of Object.entries(pinnedCases)) {
      const f = parseOrderListFilters(query);
      for (const [sname, scope] of Object.entries(scopes)) {
        const where = pinnedOrderWhere(orderListWhere(scope, f));
        const [wantTotal, gotTotal] = await Promise.all([prisma.order.count({ where }), pinnedOrderCount(scope, f)]);
        expect(gotTotal, `${fname} · ${sname} · số đơn ghim`).toBe(wantTotal);
        for (const sort of ["newest", "oldest"] as const) {
          for (const [skip, take] of pages) {
            const [want, got] = await Promise.all([
              prisma.order.findMany({
                where,
                orderBy: [
                  { cancelRequestDueAt: { sort: "asc", nulls: "last" } },
                  { cancelRequestedAt: { sort: "asc", nulls: "last" } },
                  { createdAt: sort === "oldest" ? "asc" : "desc" },
                  { id: sort === "oldest" ? "asc" : "desc" },
                ],
                skip,
                take,
                select: { id: true, cancelRequestedAt: true },
              }),
              pinnedOrderIdsPage(scope, f, skip, take, sort),
            ]);
            expect(got, `${fname} · ${sname} · ${sort} · skip ${skip} take ${take}`).toEqual(want.map((o) => o.id));
            compared++;
            if (want.length) nonEmpty++;
            if (want.some((o) => o.cancelRequestedAt) && want.some((o) => !o.cancelRequestedAt)) cancelAndExpress++;
          }
        }
      }
    }
    expect(compared).toBe(Object.keys(pinnedCases).length * Object.keys(scopes).length * pages.length * 2);
    // Chống test "xanh vì rỗng": phải có nhiều trang thật sự có dòng, và có trang chứa CẢ hai nhánh.
    expect(nonEmpty).toBeGreaterThan(compared / 8);
    expect(cancelAndExpress).toBeGreaterThan(10);
    expect(await pinnedOrderIdsPage({ userId: owner }, parseOrderListFilters({}), 0, 0)).toEqual([]);
  }, 300_000);
});
