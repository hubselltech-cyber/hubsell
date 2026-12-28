// ============================================================
// NHÓM ĐƠN GHIM — phần không cần database (28/12/2026, lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md):
// hình của câu lệnh (hằng trạng thái viết thẳng, nhánh nào bị bỏ), công tắc ba mức, luật so của chạy bóng.
// Kết quả trên Postgres thật: order-list-db.test.ts.
// ============================================================

import { describe, expect, it } from "vitest";
import { orderListPinnedMode, parseOrderListFilters, pinnedOrderCountSql, pinnedOrderIdsSql } from "../order-list";
import { PINNED_SHADOW_SAMPLE, comparePinned, effectivePinnedMode, shouldShadowPinned } from "../order-list-shadow";

const scope = { userId: "u1" };
const env = (v?: string) => (v === undefined ? {} : { ORDER_LIST_PINNED_MODE: v }) as NodeJS.ProcessEnv;
const branches = (text: string) => (text.match(/"cancelRequestedAt" IS NOT NULL/g) ?? []).length + (text.match(/"cancelRequestedAt" IS NULL/g) ?? []).length;

describe("nhóm đơn ghim — hình câu lệnh", () => {
  it("hai trạng thái ghim viết thẳng thành hằng, không qua tham số", () => {
    const sql = pinnedOrderCountSql(scope, parseOrderListFilters({}));
    expect(sql.text).toContain(`"shippingStatus" IN ('PENDING', 'PROCESSED')`);
    expect(sql.values).not.toContain("PENDING");
    expect(sql.values).not.toContain("PROCESSED");
    expect(sql.values).toContain("u1");
  });

  it("tab Tất cả / Chờ xử lý / Đã xử lý có đủ hai nhánh; nhánh hỏa tốc loại đơn xin hủy để không đếm đôi", () => {
    for (const q of [{}, { shippingStatus: "PENDING" }, { shippingStatus: "PROCESSED" }]) {
      const text = pinnedOrderCountSql(scope, parseOrderListFilters(q)).text;
      expect(text, JSON.stringify(q)).toContain(`"cancelRequestedAt" IS NULL`);
      expect(text.match(/ILIKE/g)?.length ?? 0, JSON.stringify(q)).toBeGreaterThan(0);
    }
  });

  it("tab ngoài hai trạng thái ghim và lọc 'xin hủy': bỏ hẳn nhánh hỏa tốc (không còn chữ ILIKE nào của nhánh đó)", () => {
    for (const q of [{ shippingStatus: "DELIVERED" }, { shippingStatus: "SHIPPING" }, { shippingStatus: "CANCELLED" }, { cancelRequested: "1" }]) {
      const text = pinnedOrderCountSql(scope, parseOrderListFilters(q)).text;
      expect(text, JSON.stringify(q)).not.toContain(`"cancelRequestedAt" IS NULL`);
      expect(text, JSON.stringify(q)).not.toContain("ILIKE");
      expect(branches(text), JSON.stringify(q)).toBeGreaterThan(0);
    }
  });

  it("trạng thái của tab cũng viết thẳng (đã qua kiểm enum); chữ lạ bị bỏ từ bước đọc bộ lọc", () => {
    expect(pinnedOrderCountSql(scope, parseOrderListFilters({ shippingStatus: "DELIVERED" })).text).toContain(`"shippingStatus" = 'DELIVERED'`);
    const odd = pinnedOrderCountSql(scope, parseOrderListFilters({ shippingStatus: "x'; DROP TABLE" }));
    expect(odd.text).not.toContain("DROP");
    expect(odd.values.join("|")).not.toContain("DROP");
  });

  it("câu lấy trang: xếp đơn xin hủy theo hạn trước, rồi thời gian theo chiều được chọn; cắt trang bằng tham số", () => {
    const newest = pinnedOrderIdsSql(scope, parseOrderListFilters({}), 40, 20, false);
    expect(newest.text).toMatch(/ORDER BY u\."cancelRequestDueAt" ASC NULLS LAST, u\."cancelRequestedAt" ASC NULLS LAST, u\."createdAt" DESC, u\."id" DESC/);
    expect(newest.text).toContain("UNION ALL");
    expect(newest.values.slice(-2)).toEqual([40, 20]);
    const oldest = pinnedOrderIdsSql(scope, parseOrderListFilters({ shippingStatus: "DELIVERED" }), 0, 5, true);
    expect(oldest.text).toMatch(/u\."createdAt" ASC, u\."id" ASC/);
    expect(oldest.text).not.toContain("UNION ALL");
  });
});

describe("nhóm đơn ghim — công tắc và chạy bóng", () => {
  it("công tắc: trống / chữ lạ = đường cũ; shadow; sql (không phân biệt hoa thường, bỏ khoảng trắng)", () => {
    expect(orderListPinnedMode(env())).toBe("legacy");
    expect(orderListPinnedMode(env(""))).toBe("legacy");
    expect(orderListPinnedMode(env("legacy"))).toBe("legacy");
    expect(orderListPinnedMode(env("bat"))).toBe("legacy");
    expect(orderListPinnedMode(env(" Shadow "))).toBe("shadow");
    expect(orderListPinnedMode(env("SQL"))).toBe("sql");
  });

  it("chạy bóng lấy mẫu theo tỉ lệ, và không chạy thêm khi đã có một lượt so đang chạy", () => {
    expect(shouldShadowPinned(0, 0)).toBe(true);
    expect(shouldShadowPinned(PINNED_SHADOW_SAMPLE - 0.001, 0)).toBe(true);
    expect(shouldShadowPinned(PINNED_SHADOW_SAMPLE, 0)).toBe(false);
    expect(shouldShadowPinned(0.99, 0)).toBe(false);
    expect(shouldShadowPinned(0, 1)).toBe(false);
    expect(shouldShadowPinned(0, 5)).toBe(false);
  });

  it("chưa có chỉ mục của đường mới thì công tắc không có hiệu lực: shadow / sql vẫn chạy đường cũ", () => {
    expect(effectivePinnedMode(env("sql"), false)).toBe("legacy");
    expect(effectivePinnedMode(env("shadow"), false)).toBe("legacy");
    expect(effectivePinnedMode(env(""), false)).toBe("legacy");
    expect(effectivePinnedMode(env("sql"), true)).toBe("sql");
    expect(effectivePinnedMode(env("shadow"), true)).toBe("shadow");
    expect(effectivePinnedMode(env(""), true)).toBe("legacy");
  });

  it("luật so: lệch số đếm, lệch số dòng, lệch thứ tự đều bị bắt và nói rõ chỗ lệch", () => {
    expect(comparePinned({ total: 3, ids: ["a", "b"] }, { total: 3, ids: ["a", "b"] })).toEqual({ ok: true });
    expect(comparePinned({ total: 0, ids: [] }, { total: 0, ids: [] })).toEqual({ ok: true });
    const total = comparePinned({ total: 3, ids: ["a"] }, { total: 4, ids: ["a"] });
    expect(total.ok === false && total.why).toContain("cũ 3 / mới 4");
    const len = comparePinned({ total: 3, ids: ["a", "b"] }, { total: 3, ids: ["a"] });
    expect(len.ok === false && len.why).toContain("số dòng trang");
    const order = comparePinned({ total: 3, ids: ["a", "b", "c"] }, { total: 3, ids: ["a", "c", "b"] });
    expect(order.ok === false && order.why).toContain("vị trí 1");
  });
});
