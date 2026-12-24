// Kết quả từng đợt Flash Sale: (1) đọc mã đợt của sàn trên dòng đơn Shopee — hàm thuần; (2) câu gom số
// đơn / hủy / bán / doanh thu / lãi ước tính trên DB dev. Không gọi sàn.
import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { createStockFixture, type StockFixture } from "../../../integrations/__tests__/fixtures";
import { shopeeFlashSaleLines, shopFlashSaleIdOf } from "../../../integrations/shopee/order-promo";
import { sessionLeafSales, sessionResults } from "../results";

describe("Mã đợt Flash Sale của Shop trên dòng đơn Shopee", () => {
  const ACT = 539393157312539;
  // Khuôn dòng đo trên đơn thật của gian nhà 24/12/2026 (khảo sát mục 7.9).
  const real = { item_id: 4343, model_id: 945676, model_quantity_purchased: 1, model_discounted_price: 249_000, model_original_price: 300_000, promotion_list: [{ promotion_type: "in_shop_flash_sale", promotion_id: ACT }] };

  it("dòng mua trong đợt của shop: lấy đúng mã đợt, id lá, số lượng, giá trong giỏ", () => {
    expect(shopFlashSaleIdOf(real)).toBe(String(ACT));
    expect(shopeeFlashSaleLines({ item_list: [real] })).toEqual([{ activityId: String(ACT), externalId: "4343-945676", quantity: 1, unitPrice: 249_000 }]);
  });

  it("Flash Sale của SÀN, giảm giá thường, dòng không có danh sách khuyến mãi: không thuộc đợt nào của shop", () => {
    const of = (promotion_list?: { promotion_type: string; promotion_id: number }[]) => shopeeFlashSaleLines({ item_list: [{ ...real, promotion_list }] });
    expect(of([{ promotion_type: "flash_sale", promotion_id: 1 }])).toEqual([]);
    expect(of([{ promotion_type: "brand_flash_sale", promotion_id: 2 }])).toEqual([]);
    expect(of([{ promotion_type: "seller_discount", promotion_id: 3 }])).toEqual([]);
    expect(of(undefined)).toEqual([]);
    // Đơn giá thường đặt trong khung một đợt đã bị dừng (gặp thật 24/12): sàn không ghi mã đợt.
    expect(of([])).toEqual([]);
  });

  it("mua vượt giới hạn của đợt: sàn chia hai dòng cùng phân loại, chỉ dòng giá khuyến mãi thuộc đợt", () => {
    const normal = { ...real, model_quantity_purchased: 2, model_discounted_price: 300_000, promotion_list: [] };
    expect(shopeeFlashSaleLines({ item_list: [real, normal] })).toEqual([{ activityId: String(ACT), externalId: "4343-945676", quantity: 1, unitPrice: 249_000 }]);
  });

  it("hai dòng cùng phân loại cùng đợt cùng giá thì cộng số lượng; kèm khuyến mãi cấp gói vẫn nhận ra", () => {
    const withBundle = { ...real, model_quantity_purchased: 3, promotion_list: [{ promotion_type: "bundle_deal", promotion_id: 9 }, ...real.promotion_list] };
    expect(shopeeFlashSaleLines({ item_list: [real, withBundle] })).toEqual([{ activityId: String(ACT), externalId: "4343-945676", quantity: 4, unitPrice: 249_000 }]);
  });
});

describe("Kết quả từng đợt — một câu gom trên DB", () => {
  let fx: StockFixture;
  let otherChannelId: string;
  const ACT = `act-${Date.now()}`;
  const EMPTY = `${ACT}-trong`;
  const LEAF = "770001-1";
  const LEAF2 = "770001-2";

  /** Một đơn có một dòng mua trong đợt. cost = giá vốn lúc bán ghi trên dòng đơn (0 = thiếu giá vốn). */
  async function order(channelId: string, code: string, o: { leaf: string; qty: number; cost: number; cancelled?: boolean; activityId?: string }) {
    const created = await prisma.order.create({
      data: {
        channelId,
        orderCode: `${code}-${Date.now()}`,
        customerName: "Khách test",
        shippingStatus: o.cancelled ? "CANCELLED" : "PENDING",
        items: { create: [{ channelSku: `SKU-${o.leaf}`, productName: "Áo thun test", externalId: o.leaf, quantity: o.qty, price: 67_500, costPriceAtSale: o.cost }] },
      },
      select: { id: true },
    });
    await prisma.flashSaleOrderLine.create({
      data: { channelId, orderId: created.id, activityId: o.activityId ?? ACT, externalId: o.leaf, quantity: o.qty, unitPrice: 67_500, orderedAt: new Date() },
    });
  }

  beforeAll(async () => {
    fx = await createStockFixture("flash-sale-kq");
    const other = await prisma.channel.create({
      data: { userId: fx.userId, channelName: ChannelName.SHOPEE, shopName: `TEST-${fx.suffix}-KHAC`, externalShopId: `7${Date.now()}`, refreshToken: "x", status: "ACTIVE" },
    });
    otherChannelId = other.id;
    await order(fx.channelId, "A", { leaf: LEAF, qty: 2, cost: 40_000 });
    await order(fx.channelId, "B", { leaf: LEAF, qty: 1, cost: 40_000, cancelled: true });
    await order(fx.channelId, "C", { leaf: LEAF2, qty: 1, cost: 0 });
    await order(fx.channelId, "D", { leaf: LEAF, qty: 5, cost: 40_000, activityId: `${ACT}-khac` });
    // Gian KHÁC trùng mã đợt (không thể có thật, nhưng câu gom phải bó theo gian đang xem).
    await order(otherChannelId, "E", { leaf: LEAF, qty: 9, cost: 40_000 });
  });

  afterAll(async () => {
    await fx.cleanup();
  });

  it("đếm đơn kể cả đơn hủy; số bán, doanh thu, lãi chỉ tính đơn không hủy; thiếu giá vốn coi như 0 đ và đếm riêng", async () => {
    const r = (await sessionResults(fx.channelId, [ACT, EMPTY], 0.1)).get(ACT);
    expect(r).toEqual({
      orders: 3,
      cancelledOrders: 1,
      units: 3,
      revenue: 202_500, // 3 cái × 67.500 (đơn hủy 1 cái không tính)
      profit: 102_250, // 202.500 × 90 % − (2 × 40.000 + 1 × 0)
      missingCostUnits: 1,
    });
  });

  it("đợt chưa có đơn nào thì vắng trong kết quả; không lấy đơn của đợt khác hay gian khác", async () => {
    const all = await sessionResults(fx.channelId, [ACT, EMPTY], 0.1);
    expect([...all.keys()]).toEqual([ACT]);
    expect((await sessionResults(otherChannelId, [ACT], 0)).get(ACT)).toMatchObject({ orders: 1, units: 9 });
    expect(await sessionResults(fx.channelId, [], 0.1)).toEqual(new Map());
  });

  it("số bán theo từng phân loại của một đợt", async () => {
    const m = await sessionLeafSales(fx.channelId, ACT);
    expect(m.get(LEAF)).toEqual({ units: 2, cancelledUnits: 1 });
    expect(m.get(LEAF2)).toEqual({ units: 1, cancelledUnits: 0 });
    expect(m.size).toBe(2);
  });
});
