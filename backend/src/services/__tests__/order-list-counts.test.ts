// Cộng ô của bảng đếm màn Đơn hàng (services/order-list-counts.ts) — hàm thuần, không cần database.
// Bản so với Postgres thật trên mọi bộ lọc nằm ở order-list-db.test.ts.

import { describe, expect, it } from "vitest";
import { Carrier, ShippingStatus } from "@prisma/client";
import { parseOrderListFilters } from "../order-list";
import { ALL_CARRIERS_KEY, EXPRESS_CARRIER_KEY, foldOrderListCounts, type OrderCountCell } from "../order-list-counts";

const cell = (
  status: ShippingStatus,
  carrier: Carrier | null,
  express: boolean,
  printed: OrderCountCell["printed"],
  n: number
): OrderCountCell => ({ status, carrier, express, printed, n });

const CELLS: OrderCountCell[] = [
  cell(ShippingStatus.PENDING, Carrier.SPX, false, "no", 100),
  cell(ShippingStatus.PENDING, Carrier.SPX, true, "no", 7),
  cell(ShippingStatus.PENDING, Carrier.JT, false, "no", 80),
  cell(ShippingStatus.PENDING, null, false, "no", 5),
  cell(ShippingStatus.PROCESSED, Carrier.SPX, false, "no", 10),
  cell(ShippingStatus.PROCESSED, Carrier.SPX, false, "yes", 20),
  cell(ShippingStatus.PROCESSED, Carrier.JT, false, "packed", 30),
  cell(ShippingStatus.DELIVERED, Carrier.GHN, false, "packed", 1000),
];

describe("foldOrderListCounts", () => {
  it("không lọc: tab đủ mọi trạng thái, số theo hãng tính trên mọi đơn", () => {
    const r = foldOrderListCounts(CELLS, parseOrderListFilters({}));
    expect(r.total).toBe(1252);
    expect(r.counts).toEqual({
      ALL: 1252,
      PENDING: 192,
      PROCESSED: 60,
      DELIVERED: 1000,
      PROCESSED_NOT_PRINTED: 10,
      PROCESSED_PRINTED: 20,
      PROCESSED_PACKED: 30,
    });
    expect(r.carrierCounts).toEqual({
      [ALL_CARRIERS_KEY]: 1252,
      [EXPRESS_CARRIER_KEY]: 7,
      SPX: 137,
      GHTK: 0,
      GHN: 1000,
      JT: 110,
      VIETTEL_POST: 0,
      NINJA_VAN: 0,
      BEST: 0,
      // Bốn hãng thêm 24/12/2026 (enum Carrier) — hãng nào cũng có ô, không đơn = 0.
      VNPOST: 0,
      AHAMOVE: 0,
      BE: 0,
      XANH_SM: 0,
      KHAC: 0,
    });
  });

  it("tab Chờ xử lý: số theo hãng chỉ tính đơn của tab; đơn hỏa tốc vừa ở nhóm Hỏa tốc vừa ở hãng của nó", () => {
    const r = foldOrderListCounts(CELLS, parseOrderListFilters({ shippingStatus: "PENDING" }));
    expect(r.total).toBe(192);
    // Dòng "mọi hãng" = cả tab, gồm 5 đơn chưa gán hãng (tổng các hãng thì không).
    expect(r.carrierCounts[ALL_CARRIERS_KEY]).toBe(192);
    expect(r.carrierCounts.SPX).toBe(107);
    expect(r.carrierCounts.JT).toBe(80);
    expect(r.carrierCounts[EXPRESS_CARRIER_KEY]).toBe(7);
    expect(r.carrierCounts.GHN).toBe(0);
    // Tab khác vẫn có số dù đang đứng ở tab Chờ xử lý.
    expect(r.counts.DELIVERED).toBe(1000);
  });

  it("đang lọc một hãng: tab + chip + tổng theo hãng đó, còn số cạnh các hãng khác không đổi", () => {
    const base = foldOrderListCounts(CELLS, parseOrderListFilters({ shippingStatus: "PROCESSED" }));
    const r = foldOrderListCounts(CELLS, parseOrderListFilters({ shippingStatus: "PROCESSED", carrier: "SPX" }));
    expect(r.total).toBe(30);
    expect(r.carrierCounts[ALL_CARRIERS_KEY]).toBe(60);
    expect(r.counts.PENDING).toBe(107);
    expect(r.counts.PROCESSED).toBe(30);
    expect(r.counts.DELIVERED).toBeUndefined();
    expect([r.counts.PROCESSED_NOT_PRINTED, r.counts.PROCESSED_PRINTED, r.counts.PROCESSED_PACKED]).toEqual([10, 20, 0]);
    expect(r.carrierCounts).toEqual(base.carrierCounts);
  });

  it("chip in / gói đang bật: số theo hãng theo chip, số trên ba chip thì không", () => {
    const r = foldOrderListCounts(CELLS, parseOrderListFilters({ shippingStatus: "PROCESSED", printed: "no" }));
    expect(r.total).toBe(10);
    expect(r.carrierCounts.SPX).toBe(10);
    expect(r.carrierCounts.JT).toBe(0);
    expect([r.counts.PROCESSED_NOT_PRINTED, r.counts.PROCESSED_PRINTED, r.counts.PROCESSED_PACKED]).toEqual([10, 20, 30]);
  });

  it("lọc Hỏa tốc: chỉ ô có cờ hỏa tốc", () => {
    const r = foldOrderListCounts(CELLS, parseOrderListFilters({ carrier: "EXPRESS" }));
    expect(r.total).toBe(7);
    expect(r.counts).toMatchObject({ ALL: 7, PENDING: 7 });
  });
});
