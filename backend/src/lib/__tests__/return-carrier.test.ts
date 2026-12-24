// Bộ lọc Đơn vị vận chuyển của Đối soát đơn hoàn — phần thuần (lib/return-carrier.ts).
// Phần cộng số ở route kiểm trên Postgres thật: routes/__tests__/warehouse-returns-carrier-db.test.ts.

import { describe, expect, it } from "vitest";
import { Carrier } from "@prisma/client";
import {
  RETURN_CARRIER_ALL,
  RETURN_CARRIER_NONE,
  carrierFromTrackingCode,
  countReturnCarriers,
  effectiveReturnCarrier,
  returnLegCarrierOf,
  returnLegCarrierWhere,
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

// ---- Hãng chiều hoàn (24/12/2026, mục 23) ----

describe("carrierFromTrackingCode — nhận hãng theo dạng mã vận đơn", () => {
  it("các dạng mã thấy trên production", () => {
    const cases: [string, Carrier | null][] = [
      ["SPXVN06249087518C", Carrier.SPX],
      ["spxvn064339928338", Carrier.SPX],
      ["VTPVN1234567890", Carrier.VIETTEL_POST],
      ["VNGH12345678901", Carrier.GHN],
      ["GYAMCBBX", Carrier.GHN],
      ["GRQHP6WM", Carrier.GHN],
      ["TTVN1234567890", Carrier.BEST],
      ["862750403791", Carrier.JT],
      ["854158002130", Carrier.JT],
      ["EA349255004VN", Carrier.VNPOST],
      [" EB123456789VN ", Carrier.VNPOST],
    ];
    for (const [code, carrier] of cases) expect(carrierFromTrackingCode(code), code).toBe(carrier);
  });

  it("mã không nhận ra / trống → null: mã Ahamove 8 ký tự bắt đầu bằng số, LEXVN, số 12 chữ không bắt đầu bằng 8", () => {
    for (const code of ["26QO5IGV", "263796BN", "LEXVN12345678901", "152345678901", "8627504037", "", null, undefined]) {
      expect(carrierFromTrackingCode(code), String(code)).toBeNull();
    }
  });
});

describe("returnLegCarrierOf — hãng chở kiện khách trả", () => {
  it("tên hãng sàn trả thắng dạng mã", () => {
    expect(returnLegCarrierOf({ providerName: "Viettel Post", trackingCode: "854158002130" })).toBe(Carrier.VIETTEL_POST);
    expect(returnLegCarrierOf({ providerName: "J&T Express", trackingCode: "854158002130" })).toBe(Carrier.JT);
  });

  it("sàn không trả tên hoặc tên lạ → theo dạng mã", () => {
    expect(returnLegCarrierOf({ trackingCode: "SPXVN06249087518C" })).toBe(Carrier.SPX);
    expect(returnLegCarrierOf({ providerName: "Hãng Lạ Hoắc", trackingCode: "VTPVN1234567890" })).toBe(Carrier.VIETTEL_POST);
    expect(returnLegCarrierOf({ providerName: "  ", trackingCode: "854158002130" })).toBe(Carrier.JT);
  });

  it("có mã mà không nhận ra → Hãng khác; không mã, không tên → null", () => {
    expect(returnLegCarrierOf({ trackingCode: "4012345678901234567" })).toBe(Carrier.KHAC);
    expect(returnLegCarrierOf({ providerName: "Hãng Lạ Hoắc" })).toBe(Carrier.KHAC);
    expect(returnLegCarrierOf({})).toBeNull();
    expect(returnLegCarrierOf({ providerName: null, trackingCode: " " })).toBeNull();
  });
});

describe("effectiveReturnCarrier ↔ returnLegCarrierWhere", () => {
  const FAILED = "CANCELLED_AFTER_SHIP";
  const rows = [
    { name: "khách trả, đã có hãng hoàn", carrier: Carrier.JT, returnCarrier: Carrier.VIETTEL_POST, platformReturnStatus: "BUYER_SHIPPED_ITEM", leg: Carrier.VIETTEL_POST },
    { name: "giao thất bại quay đầu", carrier: Carrier.SPX, returnCarrier: null, platformReturnStatus: FAILED, leg: Carrier.SPX },
    { name: "giao thất bại, chưa rõ hãng giao", carrier: null, returnCarrier: null, platformReturnStatus: FAILED, leg: null },
    { name: "khách chưa gửi kiện", carrier: Carrier.SPX, returnCarrier: null, platformReturnStatus: "REQUESTED", leg: null },
    { name: "đơn cũ không trạng thái sàn", carrier: Carrier.GHN, returnCarrier: null, platformReturnStatus: null, leg: null },
  ] as const;

  it("hãng đã ghi theo mã hoàn → theo đó; giao thất bại → hãng chiều giao; còn lại chưa rõ", () => {
    for (const r of rows) expect(effectiveReturnCarrier(r), r.name).toBe(r.leg);
  });

  /** Chạy điều kiện Prisma trên một dòng — đủ cho hình dạng returnLegCarrierWhere trả về. */
  const hit = (where: Record<string, any>, row: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as Record<string, any>[]).some((w) => hit(w, row));
      if (cond !== null && typeof cond === "object" && "not" in cond) return row[key] !== null && row[key] !== cond.not;
      return row[key] === cond;
    });

  it("điều kiện database chọn đúng những dòng effectiveReturnCarrier chọn", () => {
    expect(returnLegCarrierWhere(null)).toEqual({});
    for (const filter of [Carrier.SPX, Carrier.VIETTEL_POST, Carrier.JT, RETURN_CARRIER_NONE] as const) {
      for (const r of rows) {
        const expected = matchesReturnCarrier(filter, effectiveReturnCarrier(r));
        expect(hit(returnLegCarrierWhere(filter), r), `${filter} · ${r.name}`).toBe(expected);
      }
    }
  });
});
