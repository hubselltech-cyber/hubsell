import { describe, expect, it } from "vitest";

import {
  SHIP_BY_SOON_MS,
  isTiktokPreOrderLine,
  preOrderChanges,
  shipByLeftText,
  shipByState,
  shopeePreOrderFields,
  tiktokPreOrderFields,
} from "../pre-order";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-18T10:00:00Z");
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

describe("shopeePreOrderFields", () => {
  it("hàng thường 2 ngày không phải đặt trước", () => {
    expect(shopeePreOrderFields({ days_to_ship: 2, ship_by_date: sec(NOW) })).toEqual({
      prepDays: 2,
      isPreOrder: false,
      shipByAt: new Date(sec(NOW) * 1000),
    });
  });

  it("từ 5 ngày là đặt trước — số đo prod 5 / 7 / 10", () => {
    for (const d of [5, 7, 10, 15]) expect(shopeePreOrderFields({ days_to_ship: d }).isPreOrder).toBe(true);
    for (const d of [0, 1, 2, 3, 4]) expect(shopeePreOrderFields({ days_to_ship: d }).isPreOrder).toBe(false);
  });

  it("sàn không trả trường thì không đụng cột", () => {
    expect(shopeePreOrderFields({})).toEqual({});
    expect(shopeePreOrderFields({ days_to_ship: null, ship_by_date: null })).toEqual({});
  });

  it("hạn 0 (đơn chưa thanh toán, sàn chưa tính) không ghi thành năm 1970", () => {
    expect(shopeePreOrderFields({ days_to_ship: 2, ship_by_date: 0 }).shipByAt).toBeUndefined();
  });

  it("số ngày lạ (âm, lẻ) bị bỏ qua", () => {
    expect(shopeePreOrderFields({ days_to_ship: -1 })).toEqual({});
    expect(shopeePreOrderFields({ days_to_ship: 2.5 })).toEqual({});
  });
});

describe("tiktokPreOrderFields", () => {
  it("đơn có dòng PRE_ORDER là đặt trước, kể cả đơn trộn", () => {
    expect(tiktokPreOrderFields({ line_items: [{ sku_type: "NORMAL" }, { sku_type: "PRE_ORDER" }] }).isPreOrder).toBe(true);
  });

  it("mọi dòng NORMAL / thiếu sku_type là đơn thường", () => {
    expect(tiktokPreOrderFields({ line_items: [{ sku_type: "NORMAL" }, {}] }).isPreOrder).toBe(false);
  });

  it("đơn không kèm dòng hàng thì chưa biết — không đụng cờ", () => {
    expect(tiktokPreOrderFields({})).toEqual({});
    expect(tiktokPreOrderFields({ line_items: [] })).toEqual({});
  });

  it("hạn gửi lấy thẳng rts_sla_time, không có prepDays", () => {
    const f = tiktokPreOrderFields({ rts_sla_time: sec(NOW), line_items: [{ sku_type: "PRE_ORDER" }] });
    expect(f.shipByAt).toEqual(new Date(sec(NOW) * 1000));
    expect(f.prepDays).toBeUndefined();
  });

  it("đã chuẩn bị, chờ hãng lấy → hạn là hạn bàn giao (collection_due_time), không phải hạn chuẩn bị đã qua", () => {
    const rts = sec(NOW);
    const col = rts + 3 * 86400;
    const order = { rts_sla_time: rts, collection_due_time: col, line_items: [{ sku_type: "NORMAL" }] };
    expect(tiktokPreOrderFields(order, "AWAITING_SHIPMENT").shipByAt).toEqual(new Date(rts * 1000));
    expect(tiktokPreOrderFields(order, "AWAITING_COLLECTION").shipByAt).toEqual(new Date(col * 1000));
    expect(tiktokPreOrderFields(order).shipByAt).toEqual(new Date(rts * 1000));
    // Sàn không trả hạn bàn giao thì vẫn dùng hạn chuẩn bị.
    expect(tiktokPreOrderFields({ rts_sla_time: rts }, "AWAITING_COLLECTION").shipByAt).toEqual(new Date(rts * 1000));
  });

  it("chỉ đúng chữ PRE_ORDER mới tính", () => {
    expect(isTiktokPreOrderLine({ sku_type: "PRE_ORDER" })).toBe(true);
    expect(isTiktokPreOrderLine({ sku_type: "pre_order" })).toBe(false);
    expect(isTiktokPreOrderLine({ sku_type: null })).toBe(false);
  });
});

describe("preOrderChanges", () => {
  const stored = { shipByAt: new Date("2026-12-20T00:00:00Z"), prepDays: 7, isPreOrder: true };

  it("không khác gì thì không ghi", () => {
    expect(preOrderChanges(stored, { shipByAt: new Date("2026-12-20T00:00:00Z"), prepDays: 7, isPreOrder: true })).toEqual({});
  });

  it("sàn dời hạn thì chỉ ghi hạn", () => {
    const next = new Date("2026-12-22T00:00:00Z");
    expect(preOrderChanges(stored, { shipByAt: next, prepDays: 7, isPreOrder: true })).toEqual({ shipByAt: next });
  });

  it("sàn không trả thì giữ nguyên, không xóa bằng rỗng", () => {
    expect(preOrderChanges(stored, {})).toEqual({});
  });

  it("đơn cũ chưa có dữ kiện nhận đủ ba cột", () => {
    const next = { shipByAt: new Date("2026-12-22T00:00:00Z"), prepDays: 5, isPreOrder: true };
    expect(preOrderChanges({ shipByAt: null, prepDays: null, isPreOrder: false }, next)).toEqual(next);
  });

  it("always ghi đủ cột sàn có trả", () => {
    expect(preOrderChanges(stored, { prepDays: 7, isPreOrder: true }, true)).toEqual({ prepDays: 7, isPreOrder: true });
  });
});

describe("shipByState", () => {
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  it("không có hạn hoặc đơn đã rời tay shop thì không hiện", () => {
    expect(shipByState({ shipByAt: null, shippingStatus: "PENDING" }, NOW)).toBeNull();
    for (const s of ["SHIPPING", "DELIVERED", "CANCELLED", "RETURNED"]) {
      expect(shipByState({ shipByAt: at(DAY), shippingStatus: s }, NOW)).toBeNull();
    }
  });

  it("ba mức: còn xa / sắp hết / quá hạn", () => {
    expect(shipByState({ shipByAt: at(12 * DAY), shippingStatus: "PENDING" }, NOW)?.level).toBe("ok");
    expect(shipByState({ shipByAt: at(SHIP_BY_SOON_MS), shippingStatus: "PROCESSED" }, NOW)?.level).toBe("soon");
    expect(shipByState({ shipByAt: at(SHIP_BY_SOON_MS + 1), shippingStatus: "PROCESSED" }, NOW)?.level).toBe("ok");
    expect(shipByState({ shipByAt: at(0), shippingStatus: "PENDING" }, NOW)?.level).toBe("soon");
    expect(shipByState({ shipByAt: at(-1), shippingStatus: "PENDING" }, NOW)?.level).toBe("late");
  });

  it("nhận chuỗi ISO (API trả chuỗi); chuỗi hỏng thì không hiện", () => {
    expect(shipByState({ shipByAt: at(DAY * 2).toISOString(), shippingStatus: "PENDING" }, NOW)?.level).toBe("ok");
    expect(shipByState({ shipByAt: "khong-phai-ngay", shippingStatus: "PENDING" }, NOW)).toBeNull();
  });
});

describe("shipByLeftText", () => {
  it("ngày / giờ / phút, làm tròn xuống", () => {
    expect(shipByLeftText(12 * DAY + 5 * HOUR)).toBe("còn 12 ngày");
    expect(shipByLeftText(5 * HOUR + 59 * 60000)).toBe("còn 5 giờ");
    expect(shipByLeftText(20 * 60000)).toBe("còn 20 phút");
    expect(shipByLeftText(10_000)).toBe("còn 1 phút");
    expect(shipByLeftText(0)).toBe("còn 1 phút");
  });

  it("quá hạn", () => {
    expect(shipByLeftText(-3 * HOUR)).toBe("quá hạn 3 giờ");
    expect(shipByLeftText(-2 * DAY)).toBe("quá hạn 2 ngày");
  });
});
