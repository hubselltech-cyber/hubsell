import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
const orderCount = vi.fn();
vi.mock("../prisma", () => ({
  prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a), order: { count: () => orderCount() } },
}));

import { countAllOrders, EXACT_COUNT_BELOW, readRowEstimate, shouldCountExactly } from "../approx-row-count";

beforeEach(() => {
  queryRaw.mockReset();
  orderCount.mockReset();
});

describe("shouldCountExactly — khi nào phải đếm thật", () => {
  it("chưa có thống kê (null, -1, NaN) → đếm thật", () => {
    expect(shouldCountExactly(null)).toBe(true);
    expect(shouldCountExactly(-1)).toBe(true);
    expect(shouldCountExactly(Number.NaN)).toBe(true);
  });

  it("bảng rỗng / bảng nhỏ → đếm thật", () => {
    expect(shouldCountExactly(0)).toBe(true);
    expect(shouldCountExactly(EXACT_COUNT_BELOW - 1)).toBe(true);
  });

  it("từ ngưỡng trở lên → dùng số ước", () => {
    expect(shouldCountExactly(EXACT_COUNT_BELOW)).toBe(false);
    expect(shouldCountExactly(1_412_000)).toBe(false);
  });
});

describe("readRowEstimate", () => {
  it("làm tròn số thực Postgres trả về", async () => {
    queryRaw.mockResolvedValue([{ n: 1412345.6 }]);
    expect(await readRowEstimate("Order")).toBe(1412346);
  });

  it("-1 (chưa từng ANALYZE), không có dòng, hoặc lỗi quyền → null", async () => {
    queryRaw.mockResolvedValue([{ n: -1 }]);
    expect(await readRowEstimate("Order")).toBeNull();
    queryRaw.mockResolvedValue([]);
    expect(await readRowEstimate("Order")).toBeNull();
    queryRaw.mockRejectedValue(new Error("permission denied for table pg_class"));
    expect(await readRowEstimate("Order")).toBeNull();
  });
});

describe("countAllOrders — tổng đơn toàn hệ thống cho HQ", () => {
  it("bảng lớn: trả số ước, KHÔNG chạy COUNT(*) cả bảng", async () => {
    queryRaw.mockResolvedValue([{ n: 1_412_345 }]);
    expect(await countAllOrders()).toEqual({ count: 1_412_345, approx: true });
    expect(orderCount).not.toHaveBeenCalled();
  });

  it("bảng nhỏ: đếm thật, đánh dấu không phải số ước", async () => {
    queryRaw.mockResolvedValue([{ n: 830 }]);
    orderCount.mockResolvedValue(842);
    expect(await countAllOrders()).toEqual({ count: 842, approx: false });
  });

  it("không đọc được thống kê: lùi về đếm thật", async () => {
    queryRaw.mockRejectedValue(new Error("hỏng"));
    orderCount.mockResolvedValue(15);
    expect(await countAllOrders()).toEqual({ count: 15, approx: false });
  });
});
