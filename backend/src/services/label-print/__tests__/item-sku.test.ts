import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("../../../lib/prisma", () => ({ prisma: { channelProduct: { findMany: (...a: unknown[]) => findMany(...a) } } }));

import { itemSkuForOrders } from "../item-sku";

beforeEach(() => {
  findMany.mockReset();
});

describe("itemSkuForOrders — SKU sản phẩm tra từ danh mục sàn", () => {
  it("một câu cho cả lượt, gom theo gian; dòng không có externalId thì bỏ qua", async () => {
    findMany.mockResolvedValue([
      { channelId: "g1", externalId: "10-1", itemSku: " NG ", status: "ACTIVE" },
      { channelId: "g2", externalId: "10-1", itemSku: "KHAC", status: "ACTIVE" },
    ]);
    const out = await itemSkuForOrders([
      { id: "d1", channelId: "g1", items: [{ externalId: "10-1" }, { externalId: "10-2" }, { externalId: null }] },
      { id: "d2", channelId: "g2", items: [{ externalId: "10-1" }] },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({
      itemSku: { not: null },
      OR: [
        { channelId: "g1", externalId: { in: ["10-1", "10-2"] } },
        { channelId: "g2", externalId: { in: ["10-1"] } },
      ],
    });
    // Cùng externalId ở hai gian không lẫn nhau; mã được gọt khoảng trắng; dòng không tra ra thì không có trong map.
    expect([...out.get("d1")!]).toEqual([["10-1", "NG"]]);
    expect([...out.get("d2")!]).toEqual([["10-1", "KHAC"]]);
  });

  it("phân loại còn dòng cũ đã gỡ: dòng ĐANG BÁN thắng, bất kể thứ tự trả về", async () => {
    findMany.mockResolvedValue([
      { channelId: "g1", externalId: "10-1", itemSku: "CU", status: "DELISTED" },
      { channelId: "g1", externalId: "10-1", itemSku: "MOI", status: "ACTIVE" },
      { channelId: "g1", externalId: "10-2", itemSku: "MOI2", status: "ACTIVE" },
      { channelId: "g1", externalId: "10-2", itemSku: "CU2", status: "DELISTED" },
    ]);
    const out = await itemSkuForOrders([{ id: "d1", channelId: "g1", items: [{ externalId: "10-1" }, { externalId: "10-2" }] }]);
    expect([...out.get("d1")!]).toEqual([["10-1", "MOI"], ["10-2", "MOI2"]]);
  });

  it("không dòng nào có externalId → không đọc database; lỗi đọc → map rỗng, không ném", async () => {
    expect((await itemSkuForOrders([{ id: "d1", channelId: "g1", items: [{ externalId: null }] }])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
    findMany.mockRejectedValue(new Error("mất kết nối"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await itemSkuForOrders([{ id: "d1", channelId: "g1", items: [{ externalId: "10-1" }] }])).size).toBe(0);
    spy.mockRestore();
  });
});
