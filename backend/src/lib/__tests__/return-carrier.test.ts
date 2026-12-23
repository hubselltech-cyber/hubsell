// Bộ lọc Đơn vị vận chuyển của Đối soát đơn hoàn — phần thuần (lib/return-carrier.ts).
// Phần cộng số ở route kiểm trên Postgres thật: routes/__tests__/warehouse-returns-carrier-db.test.ts.

import { describe, expect, it } from "vitest";
import { Carrier } from "@prisma/client";
import {
  RETURN_CARRIER_ALL,
  RETURN_CARRIER_NONE,
  countReturnCarriers,
  matchesReturnCarrier,
  parseReturnCarrier,
  returnCarrierWhere,
} from "../return-carrier";

describe("parseReturnCarrier", () => {
  it("nhận mã hãng và NONE; giá trị lạ / trống / ALL = không lọc", () => {
    expect(parseReturnCarrier("JT")).toBe(Carrier.JT);
    expect(parseReturnCarrier("NONE")).toBe(RETURN_CARRIER_NONE);
    for (const raw of [undefined, "", "ALL", "EXPRESS", "jt", ["JT"], 5]) expect(parseReturnCarrier(raw), String(raw)).toBeNull();
  });
});

describe("returnCarrierWhere ↔ matchesReturnCarrier", () => {
  it("không lọc: điều kiện rỗng, đơn nào cũng lọt", () => {
    expect(returnCarrierWhere(null)).toEqual({});
    expect(matchesReturnCarrier(null, null)).toBe(true);
    expect(matchesReturnCarrier(null, Carrier.SPX)).toBe(true);
  });

  it("một hãng: chỉ đơn của hãng đó, đơn chưa rõ hãng không lọt", () => {
    expect(returnCarrierWhere(Carrier.SPX)).toEqual({ carrier: Carrier.SPX });
    expect(matchesReturnCarrier(Carrier.SPX, Carrier.SPX)).toBe(true);
    expect(matchesReturnCarrier(Carrier.SPX, Carrier.JT)).toBe(false);
    expect(matchesReturnCarrier(Carrier.SPX, null)).toBe(false);
  });

  it("NONE: chỉ đơn chưa rõ hãng", () => {
    expect(returnCarrierWhere(RETURN_CARRIER_NONE)).toEqual({ carrier: null });
    expect(matchesReturnCarrier(RETURN_CARRIER_NONE, null)).toBe(true);
    expect(matchesReturnCarrier(RETURN_CARRIER_NONE, Carrier.KHAC)).toBe(false);
  });
});

describe("countReturnCarriers", () => {
  it("cộng cả đơn lẻ lẫn ô đã gom; hãng không có đơn vẫn có khóa = 0", () => {
    const counts = countReturnCarriers([
      { carrier: Carrier.SPX, n: 5 },
      { carrier: Carrier.SPX },
      { carrier: null, n: 2 },
      { carrier: Carrier.JT },
    ]);
    expect(counts).toMatchObject({ [RETURN_CARRIER_ALL]: 9, SPX: 6, JT: 1, [RETURN_CARRIER_NONE]: 2 });
    for (const carrier of Object.values(Carrier)) expect(counts[carrier], carrier).toBeGreaterThanOrEqual(0);
    expect(counts.GHN).toBe(0);
  });

  it("không có đơn nào: mọi khóa = 0", () => {
    expect(new Set(Object.values(countReturnCarriers([])))).toEqual(new Set([0]));
  });
});
