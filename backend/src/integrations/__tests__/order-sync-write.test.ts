// ============================================================
// ĐỒNG BỘ LÔ CHỈ GHI KHI KHÁC (12/10/2026 — docs/BANG-THONG-WORKER-CO-VIEC-THI-GOI.md)
//
// Đo prod: tầng nhanh order-auto-sync ghi lại mọi đơn trong cửa sổ 2 ngày mỗi
// 10 phút dù không đổi (UPDATE Order 7,7 triệu / 12 ngày), và `updated` đếm
// mọi đơn đọc lại nên gian không bao giờ giãn nhịp. Ba nhóm kiểm chứng:
//   1. PLANNER THUẦN 3 sàn: đơn giống hệt → bản ghi rỗng; mỗi cột đổi → đúng
//      cột ấy; các luật cũ giữ nguyên (mốc giao ghi một lần, hãng không ghi đè
//      chọn tay, cờ hoàn chỉ tiến NONE → AWAITING, đơn TikTok đã đối soát không
//      ghi đè trợ giá); SYNC_WRITE_ALWAYS=1 trả đủ cột (đường lui).
//   2. ĐỒNG BỘ LÔ SHOPEE trên DB thật, tầng gọi sàn mock: lượt 2 trả y nguyên
//      → updated = 0, unchanged = n, không UPDATE; đơn đổi trạng thái → đúng 1.
//   3. Điền bù ảnh: chỉ đơn tạo trước mốc 08/09/2026.
// ============================================================
import "./load-env";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Carrier, ChannelName, Prisma, ReturnSolution, ReturnStatus, ShippingStatus } from "@prisma/client";

vi.mock("../shopee/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../shopee/client")>();
  return { ...mod, getOrderList: vi.fn(), getOrderDetail: vi.fn() };
});

import { prisma } from "../../lib/prisma";
import { getOrderDetail, getOrderList, orderDetailFields, type ShopeeOrderDetail } from "../shopee/client";
import {
  planShopeeOrderUpdate,
  syncShopeeOrders,
  type ShopeeExistingOrder,
} from "../shopee/service";
import { aggregateLineItems, planTiktokOrderUpdate, type TiktokExistingOrder } from "../tiktok/service";
import {
  lazadaShipDetailDiffers,
  planLazadaOrderUpdate,
  type LazadaExistingOrder,
} from "../lazada/service";
import type { TikTokOrder } from "../tiktok/client";
import type { LazadaOrder, LazadaOrderItem } from "../lazada/client";
import { ORDER_ITEM_IMAGE_SINCE, needsItemImageBackfill } from "../order-sync-write";
import { CANCELLED_AFTER_SHIP, cancelledAfterShipReturnFields } from "../cancelled-after-ship";

const NOW = new Date("2026-10-12T10:00:00+07:00");
const dec = (n: number) => new Prisma.Decimal(n);

afterEach(() => {
  delete process.env.SYNC_WRITE_ALWAYS;
});

// ---------- 1a. Shopee ----------

function shopeeExisting(over: Partial<ShopeeExistingOrder> = {}): ShopeeExistingOrder {
  return {
    isCod: false,
    paidAt: null,
    shipByAt: null,
    prepDays: null,
    isPreOrder: false,
    id: "o1",
    orderCode: "SN1",
    cancelRequestedAt: null,
    createdAt: new Date("2026-10-10T08:00:00+07:00"),
    shippingStatus: ShippingStatus.SHIPPING,
    paymentStatus: "PAID",
    totalAmount: dec(150000),
    shippingCarrierName: "SPX Express",
    buyerNote: null,
    sellerNote: null,
    carrier: Carrier.SPX,
    deliveredAt: null,
    returnStatus: ReturnStatus.NONE,
    returnSolution: null,
    returnRequestedAt: null,
    stockCommittedAt: null,
    ...over,
  };
}

function shopeeOrder(over: Partial<ShopeeOrderDetail> = {}): ShopeeOrderDetail {
  return {
    order_sn: "SN1",
    order_status: "SHIPPED",
    total_amount: 150000,
    shipping_carrier: "SPX Express",
    update_time: Math.floor(new Date("2026-10-11T09:00:00+07:00").getTime() / 1000),
    ...over,
  };
}

describe("planShopeeOrderUpdate — đơn COD + giờ sàn thu tiền (27/12/2026)", () => {
  const PAID_SEC = Math.floor(new Date("2026-10-12T09:00:00+07:00").getTime() / 1000);

  it("đơn cũ chưa có dấu (cột null): lượt đọc đầu ghi dấu COD, lượt sau không ghi nữa", () => {
    const old = shopeeExisting({ isCod: null });
    expect(planShopeeOrderUpdate(old, shopeeOrder({ cod: true }), NOW)).toEqual({ isCod: true });
    expect(planShopeeOrderUpdate(shopeeExisting({ isCod: true }), shopeeOrder({ cod: true }), NOW)).toEqual({});
  });

  it("đơn COD đang trên đường → sàn báo đã giao kèm pay_time: ghi giờ thu tiền", () => {
    const saved = shopeeExisting({ isCod: true });
    expect(planShopeeOrderUpdate(saved, shopeeOrder({ cod: true, order_status: "TO_CONFIRM_RECEIVE", pay_time: PAID_SEC }), NOW)).toEqual({
      paidAt: new Date(PAID_SEC * 1000),
    });
  });

  it("sàn không trả cod / pay_time → không đụng hai cột", () => {
    const saved = shopeeExisting({ isCod: true, paidAt: new Date(PAID_SEC * 1000) });
    expect(planShopeeOrderUpdate(saved, shopeeOrder(), NOW)).toEqual({});
  });
});

describe("planShopeeOrderUpdate — chỉ cột khác", () => {
  it("sàn trả y nguyên → bản ghi rỗng", () => {
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder(), NOW)).toEqual({});
  });

  it("đổi trạng thái giao → đúng cột trạng thái, kèm mốc giao của sàn (ghi một lần)", () => {
    const data = planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ order_status: "COMPLETED" }), NOW);
    expect(data).toEqual({
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date("2026-10-11T09:00:00+07:00"),
    });
    // Đã có mốc giao đúng → lượt sau không ghi lại.
    const again = planShopeeOrderUpdate(
      shopeeExisting({ shippingStatus: ShippingStatus.DELIVERED, deliveredAt: new Date("2026-10-11T09:00:00+07:00") }),
      shopeeOrder({ order_status: "COMPLETED" }),
      NOW
    );
    expect(again).toEqual({});
  });

  it("tổng tiền / tên hãng đổi → đúng cột ấy; Decimal so bằng số", () => {
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ total_amount: 160000 }), NOW)).toEqual({
      totalAmount: 160000,
    });
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ shipping_carrier: "GHTK" }), NOW)).toEqual({
      shippingCarrierName: "GHTK",
    });
  });

  it("hãng (enum) chỉ điền khi trống — không ghi đè lựa chọn tay của kho", () => {
    expect(planShopeeOrderUpdate(shopeeExisting({ carrier: Carrier.GHN }), shopeeOrder(), NOW)).toEqual({});
    expect(planShopeeOrderUpdate(shopeeExisting({ carrier: null }), shopeeOrder(), NOW)).toEqual({
      carrier: Carrier.SPX,
    });
  });

  it("cờ hoàn chỉ TIẾN NONE → AWAITING kèm mốc; kho đã xử lý thì không đụng", () => {
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ order_status: "TO_RETURN" }), NOW)).toEqual({
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date("2026-10-11T09:00:00+07:00"),
      returnStatus: ReturnStatus.AWAITING,
      returnRequestedAt: NOW,
    });
    const done = shopeeExisting({
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date("2026-10-11T09:00:00+07:00"),
      returnStatus: ReturnStatus.RECEIVED_INTACT,
      returnRequestedAt: new Date("2026-10-11T10:00:00+07:00"),
    });
    expect(planShopeeOrderUpdate(done, shopeeOrder({ order_status: "TO_RETURN" }), NOW)).toEqual({});
  });

  it("TO_RETURN mà sàn đã chốt CHỈ HOÀN TIỀN → không cắm Chờ hàng về (15/12/2026)", () => {
    const base = {
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date("2026-10-11T09:00:00+07:00"),
    };
    const order = shopeeOrder({ order_status: "TO_RETURN" });
    expect(planShopeeOrderUpdate(shopeeExisting({ ...base, returnSolution: ReturnSolution.REFUND_ONLY }), order, NOW)).toEqual({});
    // Trả hàng thật thì vẫn cắm như cũ.
    expect(
      planShopeeOrderUpdate(shopeeExisting({ ...base, returnSolution: ReturnSolution.RETURN_REFUND }), order, NOW)
    ).toEqual({ returnStatus: ReturnStatus.AWAITING, returnRequestedAt: NOW });
  });

  it("chỉ hoàn tiền nhưng kiện đang giao bị sàn hủy → vẫn Chờ hàng về (hàng quay đầu thật)", () => {
    expect(
      planShopeeOrderUpdate(
        shopeeExisting({ returnSolution: ReturnSolution.REFUND_ONLY }),
        shopeeOrder({ order_status: "CANCELLED" }),
        NOW
      ).returnStatus
    ).toBe(ReturnStatus.AWAITING);
  });

  it("SYNC_WRITE_ALWAYS=1 → trả đủ cột như trước (đường lui)", () => {
    process.env.SYNC_WRITE_ALWAYS = "1";
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder(), NOW)).toEqual({
      shippingStatus: ShippingStatus.SHIPPING,
      paymentStatus: "PAID",
      totalAmount: 150000,
      shippingCarrierName: "SPX Express",
    });
  });
});

describe("ghi chú của đơn — lời nhắn người mua + ghi chú người bán (lib/order-note.ts)", () => {
  it("Shopee: sàn có lời nhắn / ghi chú → ghi đúng hai cột, chữ đã làm sạch; lượt sau y nguyên → rỗng", () => {
    const order = shopeeOrder({ message_to_seller: "  Gọi trước khi giao \r\n\r\n nhé  ", note: "Tặng móc khóa" });
    expect(planShopeeOrderUpdate(shopeeExisting(), order, NOW)).toEqual({
      buyerNote: "Gọi trước khi giao\nnhé",
      sellerNote: "Tặng móc khóa",
    });
    const saved = shopeeExisting({ buyerNote: "Gọi trước khi giao\nnhé", sellerNote: "Tặng móc khóa" });
    expect(planShopeeOrderUpdate(saved, order, NOW)).toEqual({});
  });

  it("Shopee: sàn KHÔNG trả hai trường (cờ note tắt, đơn không có lời nhắn) → không đụng ghi chú đang lưu", () => {
    const saved = shopeeExisting({ buyerNote: "Gọi trước", sellerNote: "Ghi chú cũ" });
    expect(planShopeeOrderUpdate(saved, shopeeOrder(), NOW)).toEqual({});
  });

  it("lời nhắn người mua không bị xóa bằng rỗng; ghi chú người bán bị xóa trên sàn thì xóa theo", () => {
    const saved = shopeeExisting({ buyerNote: "Gọi trước", sellerNote: "Ghi chú cũ" });
    expect(planShopeeOrderUpdate(saved, shopeeOrder({ message_to_seller: "", note: "" }), NOW)).toEqual({
      sellerNote: null,
    });
    expect(planShopeeOrderUpdate(saved, shopeeOrder({ note: "Ghi chú mới" }), NOW)).toEqual({ sellerNote: "Ghi chú mới" });
  });

  it("TikTok: buyer_message + seller_note; sàn không trả seller_note → không đụng", () => {
    const order = tiktokOrder({ buyer_message: "Giao giờ hành chính", seller_note: "Khách quen" });
    expect(planTiktokOrderUpdate(tiktokExisting(), order, NOW)).toEqual({
      buyerNote: "Giao giờ hành chính",
      sellerNote: "Khách quen",
    });
    const saved = tiktokExisting({ buyerNote: "Giao giờ hành chính", sellerNote: "Khách quen" });
    expect(planTiktokOrderUpdate(saved, tiktokOrder({ buyer_message: "" }), NOW)).toEqual({});
    expect(planTiktokOrderUpdate(saved, tiktokOrder({ seller_note: "" }), NOW)).toEqual({ sellerNote: null });
  });

  it("Lazada: chỉ đọc buyer_note; remarks KHÔNG đọc (chưa rõ ai viết)", () => {
    expect(
      planLazadaOrderUpdate(lazadaExisting(), lazadaOrder({ buyer_note: "Gói quà giúp em", remarks: "abc" }), lazadaItems, NOW)
    ).toEqual({ buyerNote: "Gói quà giúp em" });
    expect(planLazadaOrderUpdate(lazadaExisting({ buyerNote: "x" }), lazadaOrder({ buyer_note: "" }), lazadaItems, NOW)).toEqual({});
    expect(planLazadaOrderUpdate(lazadaExisting(), lazadaOrder({ remarks: "abc" }), lazadaItems, NOW)).toEqual({});
  });

  it("Shopee: trường `note` (ghi chú người bán) được xin MẶC ĐỊNH từ 10/12; SHOPEE_ORDER_NOTE_FIELD=0 tắt gấp, lệnh gọi về như cũ", () => {
    const base = orderDetailFields({ SHOPEE_ORDER_NOTE_FIELD: "0" });
    expect(base.split(",")).not.toContain("note");
    expect(base.split(",")).toContain("item_list");
    expect(orderDetailFields({})).toBe(`${base},note`);
    expect(orderDetailFields({ SHOPEE_ORDER_NOTE_FIELD: "" })).toBe(`${base},note`);
    expect(orderDetailFields({ SHOPEE_ORDER_NOTE_FIELD: "1" })).toBe(`${base},note`);
  });
});

// ---------- 1b. TikTok ----------


function tiktokExisting(over: Partial<TiktokExistingOrder> = {}): TiktokExistingOrder {
  return {
    shipByAt: null,
    prepDays: null,
    isPreOrder: false,
    isSampleOrder: false,
    id: "o2",
    orderCode: "TT1",
    cancelRequestedAt: null,
    createdAt: new Date("2026-10-10T08:00:00+07:00"),
    shippingStatus: ShippingStatus.SHIPPING,
    paymentStatus: "PAID",
    totalAmount: dec(99000),
    platformSubsidy: dec(5000),
    trackingCode: "JT123",
    platformPackageId: "PKG1",
    deliveredAt: null,
    carrier: Carrier.JT,
    shippingCarrierName: "Standard shipping · J&T Express",
    buyerNote: null,
    sellerNote: null,
    isSettled: false,
    returnStatus: ReturnStatus.NONE,
    returnRequestedAt: null,
    stockCommittedAt: null,
    ...over,
  };
}

function tiktokOrder(over: Partial<TikTokOrder> = {}): TikTokOrder {
  return {
    id: "TT1",
    status: "IN_TRANSIT",
    payment: { total_amount: "99000", platform_discount: "5000" } as TikTokOrder["payment"],
    tracking_number: "JT123",
    packages: [{ id: "PKG1" }] as TikTokOrder["packages"],
    delivery_option_name: "Standard shipping",
    shipping_provider: "J&T Express",
    ...over,
  };
}

describe("planTiktokOrderUpdate — chỉ cột khác", () => {
  it("sàn trả y nguyên → bản ghi rỗng", () => {
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder())).toEqual({});
  });

  it("giao thành công → trạng thái + mốc giao của sàn (ghi một lần)", () => {
    const deliveredSec = Math.floor(new Date("2026-10-12T08:00:00+07:00").getTime() / 1000);
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ status: "DELIVERED", delivery_time: deliveredSec }))).toEqual({
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date(deliveredSec * 1000),
    });
    expect(
      planTiktokOrderUpdate(
        tiktokExisting({ shippingStatus: ShippingStatus.DELIVERED, deliveredAt: new Date(deliveredSec * 1000) }),
        tiktokOrder({ status: "DELIVERED", delivery_time: deliveredSec })
      )
    ).toEqual({});
  });

  it("đơn đã đối soát: trợ giá sàn đổi cũng KHÔNG ghi đè (số bản kê là sự thật)", () => {
    const o = tiktokOrder({ payment: { total_amount: "99000", platform_discount: "7000" } as TikTokOrder["payment"] });
    expect(planTiktokOrderUpdate(tiktokExisting({ isSettled: true }), o)).toEqual({});
    expect(planTiktokOrderUpdate(tiktokExisting(), o)).toEqual({ platformSubsidy: 7000 });
  });

  it("vận đơn / kiện: sàn trống thì giữ mã đang có; sàn có mã khác thì ghi", () => {
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ tracking_number: "", packages: [] }))).toEqual({});
    expect(planTiktokOrderUpdate(tiktokExisting({ trackingCode: null }), tiktokOrder())).toEqual({ trackingCode: "JT123" });
  });
});

// ---------- 1c. Lazada ----------

function lazadaExisting(over: Partial<LazadaExistingOrder> = {}): LazadaExistingOrder {
  return {
    id: "o3",
    orderCode: "LZ1",
    cancelRequestedAt: null,
    createdAt: new Date("2026-10-10T08:00:00+07:00"),
    shippingStatus: ShippingStatus.SHIPPING,
    paymentStatus: "PAID",
    totalAmount: dec(200000),
    trackingCode: "LEX1",
    carrier: Carrier.KHAC, // "LEX VN" không khớp hãng nào → KHAC (services/shipping.ts)
    shippingCarrierName: "LEX VN",
    buyerNote: null,
    deliveredAt: null,
    returnStatus: ReturnStatus.NONE,
    returnSolution: null,
    returnRequestedAt: null,
    lazadaSettlement: { shipFee: dec(30000), shipFeeCustomer: dec(15000), shipDiscountPlatform: dec(-15000), shipDiscountSeller: dec(0) },
    ...over,
  };
}

function lazadaOrder(over: Partial<LazadaOrder> = {}): LazadaOrder {
  return { order_id: 1, order_number: "LZ1", price: "200000", statuses: ["shipped"], ...over } as LazadaOrder;
}

const lazadaItems: LazadaOrderItem[] = [
  {
    order_id: 1,
    sku: "SKU1",
    paid_price: "200000",
    tracking_code: "LEX1",
    shipment_provider: "LEX VN",
    shipping_fee_original: "30000",
    shipping_amount: "15000",
    shipping_fee_discount_platform: "15000",
    shipping_fee_discount_seller: "0",
  } as LazadaOrderItem,
];

describe("planLazadaOrderUpdate + lazadaShipDetailDiffers — chỉ cột khác", () => {
  it("sàn trả y nguyên → Order rỗng, chi tiết ship không khác", () => {
    expect(planLazadaOrderUpdate(lazadaExisting(), lazadaOrder(), lazadaItems, NOW)).toEqual({});
    expect(lazadaShipDetailDiffers(lazadaExisting(), lazadaOrder(), lazadaItems)).toBe(false);
  });

  it("trạng thái đổi sang giao thành công → cột trạng thái + mốc giao của sàn", () => {
    const o = lazadaOrder({ statuses: ["delivered"], updated_at: "2026-10-11T09:00:00+07:00" });
    expect(planLazadaOrderUpdate(lazadaExisting(), o, lazadaItems, NOW)).toEqual({
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: new Date("2026-10-11T09:00:00+07:00"),
    });
  });

  it("chi tiết ship đổi (sàn bù ship khác) → cần ghi dù Order không đổi; chưa có bản ghi ship → cần ghi", () => {
    const items = [{ ...lazadaItems[0], shipping_fee_discount_platform: "20000" }] as LazadaOrderItem[];
    expect(planLazadaOrderUpdate(lazadaExisting(), lazadaOrder(), items, NOW)).toEqual({});
    expect(lazadaShipDetailDiffers(lazadaExisting(), lazadaOrder(), items)).toBe(true);
    expect(lazadaShipDetailDiffers(lazadaExisting({ lazadaSettlement: null }), lazadaOrder(), lazadaItems)).toBe(true);
  });

  it("cờ hoàn chỉ tiến NONE → AWAITING; vận đơn không ghi đè bằng rỗng", () => {
    expect(planLazadaOrderUpdate(lazadaExisting(), lazadaOrder({ statuses: ["returned"] }), lazadaItems, NOW)).toMatchObject({
      returnStatus: ReturnStatus.AWAITING,
      returnRequestedAt: NOW,
    });
    // Đã chốt chỉ hoàn tiền → không cắm lại Chờ hàng về.
    expect(
      planLazadaOrderUpdate(
        lazadaExisting({ returnSolution: ReturnSolution.REFUND_ONLY }),
        lazadaOrder({ statuses: ["returned"] }),
        lazadaItems,
        NOW
      ).returnStatus
    ).toBeUndefined();
    const noTracking = [{ ...lazadaItems[0], tracking_code: undefined }] as LazadaOrderItem[];
    expect(planLazadaOrderUpdate(lazadaExisting(), lazadaOrder(), noTracking, NOW)).toEqual({});
  });
});

// ---------- 3. Điền bù ảnh theo mốc ----------

// ---------- 1d. Lát A 29/10/2026: hủy sau khi bàn giao = Chờ hàng về (../cancelled-after-ship.ts) ----------

describe("hủy sau khi đã bàn giao vận chuyển → cắm Chờ hàng về (kiện quay đầu)", () => {
  const AT = new Date("2026-10-28T10:17:06Z"); // = cancel_time 1793182626 ca thật 586686865006495180

  it("helper thuần: SHIPPING / DELIVERED → CANCELLED cắm cờ kèm mốc sàn, RETURN_REFUND, CANCELLED_AFTER_SHIP", () => {
    expect(
      cancelledAfterShipReturnFields({ shippingStatus: ShippingStatus.SHIPPING, returnStatus: ReturnStatus.NONE }, ShippingStatus.CANCELLED, AT)
    ).toEqual({
      returnStatus: ReturnStatus.AWAITING,
      returnRequestedAt: AT,
      returnSolution: ReturnSolution.RETURN_REFUND,
      platformReturnStatus: CANCELLED_AFTER_SHIP,
    });
    expect(
      cancelledAfterShipReturnFields({ shippingStatus: ShippingStatus.DELIVERED, returnStatus: ReturnStatus.NONE }, ShippingStatus.CANCELLED, AT)
    ).not.toBeNull();
  });

  it("helper thuần: chưa rời shop (PENDING / PROCESSED), không đổi sang hủy, hay trục hoàn đã có cờ → null", () => {
    for (const prev of [ShippingStatus.PENDING, ShippingStatus.PROCESSED, ShippingStatus.CANCELLED]) {
      expect(cancelledAfterShipReturnFields({ shippingStatus: prev, returnStatus: ReturnStatus.NONE }, ShippingStatus.CANCELLED, AT)).toBeNull();
    }
    expect(cancelledAfterShipReturnFields({ shippingStatus: ShippingStatus.SHIPPING, returnStatus: ReturnStatus.NONE }, undefined, AT)).toBeNull();
    expect(cancelledAfterShipReturnFields({ shippingStatus: ShippingStatus.SHIPPING, returnStatus: ReturnStatus.NONE }, ShippingStatus.DELIVERED, AT)).toBeNull();
    for (const rs of [ReturnStatus.AWAITING, ReturnStatus.RECEIVED, ReturnStatus.RECEIVED_INTACT, ReturnStatus.DAMAGED]) {
      expect(cancelledAfterShipReturnFields({ shippingStatus: ShippingStatus.SHIPPING, returnStatus: rs }, ShippingStatus.CANCELLED, AT)).toBeNull();
    }
  });

  it("TikTok: IN_TRANSIT → CANCELLED (Giao gói hàng thất bại, ca 586686865006495180) → Đã hủy + Chờ hàng về, mốc = cancel_time", () => {
    const data = planTiktokOrderUpdate(
      tiktokExisting(),
      tiktokOrder({ status: "CANCELLED", cancel_time: 1793182626, cancellation_initiator: "SYSTEM", cancel_reason: "Giao gói hàng thất bại" }),
      NOW
    );
    expect(data.shippingStatus).toBe(ShippingStatus.CANCELLED);
    expect(data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(data.returnRequestedAt).toEqual(AT);
    expect(data.returnSolution).toBe(ReturnSolution.RETURN_REFUND);
    expect(data.platformReturnStatus).toBe(CANCELLED_AFTER_SHIP);
  });

  it("TikTok: hủy khi chưa lấy hàng (Đã xử lý → CANCELLED, quá hạn lấy hàng) → chỉ Đã hủy, không cắm cờ", () => {
    const data = planTiktokOrderUpdate(tiktokExisting({ shippingStatus: ShippingStatus.PROCESSED }), tiktokOrder({ status: "CANCELLED" }), NOW);
    expect(data.shippingStatus).toBe(ShippingStatus.CANCELLED);
    expect(data.returnStatus).toBeUndefined();
    expect(data.returnSolution).toBeUndefined();
  });

  it("Shopee: SHIPPED → CANCELLED (Failed Delivery) → cắm cờ, mốc = update_time; lượt sau CANCELLED y nguyên → bản ghi rỗng", () => {
    const data = planShopeeOrderUpdate(
      shopeeExisting(),
      shopeeOrder({ order_status: "CANCELLED", update_time: 1793182626, cancel_by: "system", cancel_reason: "Failed Delivery" }),
      NOW
    );
    expect(data.shippingStatus).toBe(ShippingStatus.CANCELLED);
    expect(data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(data.returnRequestedAt).toEqual(AT);
    expect(data.platformReturnStatus).toBe(CANCELLED_AFTER_SHIP);
    const again = planShopeeOrderUpdate(
      shopeeExisting({ shippingStatus: ShippingStatus.CANCELLED, returnStatus: ReturnStatus.AWAITING, returnRequestedAt: AT }),
      shopeeOrder({ order_status: "CANCELLED", update_time: 1793182626 }),
      NOW
    );
    expect(again).toEqual({});
  });

  it("Lazada: shipped → failed_delivery (Đã hủy) → cắm cờ, mốc = giờ đồng bộ khi sàn không trả updated_at; kho đã quét nhận thì không đụng", () => {
    const data = planLazadaOrderUpdate(lazadaExisting(), lazadaOrder({ statuses: ["failed_delivery"] }), lazadaItems, NOW);
    expect(data.shippingStatus).toBe(ShippingStatus.CANCELLED);
    expect(data.returnStatus).toBe(ReturnStatus.AWAITING);
    expect(data.returnRequestedAt).toEqual(NOW);
    const done = planLazadaOrderUpdate(
      lazadaExisting({ returnStatus: ReturnStatus.RECEIVED, returnRequestedAt: AT }),
      lazadaOrder({ statuses: ["failed_delivery"] }),
      lazadaItems,
      NOW
    );
    expect(done.shippingStatus).toBe(ShippingStatus.CANCELLED);
    expect(done.returnStatus).toBeUndefined();
  });
});

describe("needsItemImageBackfill", () => {
  it("chỉ đơn tạo trước 08/09/2026 (trước khi lưu ảnh lúc tạo đơn)", () => {
    expect(needsItemImageBackfill(new Date("2026-09-07T23:00:00+07:00"))).toBe(true);
    expect(needsItemImageBackfill(ORDER_ITEM_IMAGE_SINCE)).toBe(false);
    expect(needsItemImageBackfill(new Date("2026-10-01T00:00:00+07:00"))).toBe(false);
  });
});

// ---------- 2. Đồng bộ lô Shopee trên DB thật, sàn mock ----------

describe("syncShopeeOrders — lượt trả y nguyên không ghi, đơn đổi mới đếm updated", () => {
  const stamp = Date.now();
  let userId: string;
  let channelId: string;
  const mocked = { list: vi.mocked(getOrderList), detail: vi.mocked(getOrderDetail) };

  const details = (status: string): ShopeeOrderDetail[] =>
    ["A", "B", "C"].map((k) => ({
      order_sn: `TEST-SYNC-${stamp}-${k}`,
      order_status: status,
      total_amount: 120000,
      shipping_carrier: "SPX Express",
      create_time: Math.floor(stamp / 1000) - 3600,
      update_time: Math.floor(stamp / 1000) - 60,
      recipient_address: { name: "Khách test", phone: "0900000000" },
      item_list: [{ item_id: 1, model_id: 0, item_name: "SP test", model_quantity_purchased: 1, model_discounted_price: 120000 }],
    })) as ShopeeOrderDetail[];

  async function channel() {
    return prisma.channel.findUniqueOrThrow({ where: { id: channelId } });
  }

  function mockPlatform(status: string) {
    mocked.list.mockReset();
    mocked.detail.mockReset();
    mocked.list.mockResolvedValue({
      response: { order_list: details(status).map((d) => ({ order_sn: d.order_sn })), more: false },
    } as Awaited<ReturnType<typeof getOrderList>>);
    mocked.detail.mockResolvedValue(details(status));
  }

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `test-sync-write-${stamp}@hubsell.test`, passwordHash: "x", fullName: "TEST sync write", role: "ADMIN" },
    });
    userId = user.id;
    const ch = await prisma.channel.create({
      data: {
        userId,
        channelName: ChannelName.SHOPEE,
        shopName: "TEST-SYNC-WRITE",
        externalShopId: `9${stamp}`,
        apiToken: "test-access-token",
        refreshToken: "test-refresh-token",
        accessTokenExpireAt: new Date(Date.now() + 6 * 3600_000),
        status: "ACTIVE",
      },
    });
    channelId = ch.id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  });

  it("lượt 1 tạo 3 đơn; lượt 2 y nguyên → 0 updated, 3 unchanged; lượt 3 đổi trạng thái → 3 updated", async () => {
    mockPlatform("SHIPPED");
    const r1 = await syncShopeeOrders(await channel(), { daysBack: 2, timeRangeField: "update_time" });
    expect(r1).toMatchObject({ fetched: 3, created: 3, updated: 0, unchanged: 0 });
    // Lát 1a (18/10/2026): dòng đơn mang id lá sàn — item_id 1, model_id 0 (sản phẩm đơn) → "1", ghi dù danh mục gian trống.
    const items = await prisma.orderItem.findMany({ where: { order: { channelId } }, select: { externalId: true, channelSku: true } });
    expect(items).toHaveLength(3);
    expect(items.every((it) => it.externalId === "1")).toBe(true);

    const r2 = await syncShopeeOrders(await channel(), { daysBack: 2, timeRangeField: "update_time" });
    expect(r2).toMatchObject({ fetched: 3, created: 0, updated: 0, unchanged: 3 });
    // Không có gì đổi trong DB.
    const rows = await prisma.order.findMany({ where: { channelId }, select: { shippingStatus: true, deliveredAt: true } });
    expect(rows.every((o) => o.shippingStatus === ShippingStatus.SHIPPING && o.deliveredAt === null)).toBe(true);

    mockPlatform("COMPLETED");
    const r3 = await syncShopeeOrders(await channel(), { daysBack: 2, timeRangeField: "update_time" });
    expect(r3).toMatchObject({ fetched: 3, created: 0, updated: 3, unchanged: 0 });
    const after = await prisma.order.findMany({ where: { channelId }, select: { shippingStatus: true, deliveredAt: true } });
    expect(after.every((o) => o.shippingStatus === ShippingStatus.DELIVERED && o.deliveredAt !== null)).toBe(true);

    // Lượt 4 y nguyên trạng thái đã giao → lại không ghi.
    const r4 = await syncShopeeOrders(await channel(), { daysBack: 2, timeRangeField: "update_time" });
    expect(r4).toMatchObject({ updated: 0, unchanged: 3 });
  });

  it("ghi chú của đơn qua database: tạo đơn có lời nhắn → lưu; sàn xóa ghi chú người bán → xóa theo, lời nhắn người mua giữ", async () => {
    const sn = `TEST-SYNC-${stamp}-NOTE`;
    const mockOne = (over: Partial<ShopeeOrderDetail>) => {
      mocked.list.mockReset();
      mocked.detail.mockReset();
      mocked.list.mockResolvedValue({
        response: { order_list: [{ order_sn: sn }], more: false },
      } as Awaited<ReturnType<typeof getOrderList>>);
      mocked.detail.mockResolvedValue([{ ...details("SHIPPED")[0], order_sn: sn, ...over }]);
    };
    const notes = () =>
      prisma.order.findFirstOrThrow({
        where: { channelId, orderCode: sn },
        select: { buyerNote: true, sellerNote: true },
      });
    const sync = async () => syncShopeeOrders(await channel(), { daysBack: 2, timeRangeField: "update_time" });

    mockOne({ message_to_seller: "  Gọi trước khi giao \r\n nhé ", note: "Tặng móc khóa" });
    expect(await sync()).toMatchObject({ fetched: 1, created: 1 });
    expect(await notes()).toEqual({ buyerNote: "Gọi trước khi giao\nnhé", sellerNote: "Tặng móc khóa" });

    // Y nguyên → không ghi.
    expect(await sync()).toMatchObject({ created: 0, updated: 0, unchanged: 1 });

    // Sàn trả rỗng cả hai: ghi chú người bán xóa theo sàn, lời nhắn người mua GIỮ.
    mockOne({ message_to_seller: "", note: "" });
    expect(await sync()).toMatchObject({ updated: 1, unchanged: 0 });
    expect(await notes()).toEqual({ buyerNote: "Gọi trước khi giao\nnhé", sellerNote: null });

    // Sàn không trả hai trường (cờ note tắt) → không đụng.
    mockOne({});
    expect(await sync()).toMatchObject({ updated: 0, unchanged: 1 });
    expect(await notes()).toEqual({ buyerNote: "Gọi trước khi giao\nnhé", sellerNote: null });
  });
});

describe("hàng đặt trước + hạn gửi (lib/pre-order.ts, 18/12/2026)", () => {
  const SHIP_BY = Math.floor(new Date("2026-12-26T23:59:59+07:00").getTime() / 1000);

  it("Shopee: đơn cũ chưa có dữ kiện nhận số ngày, hạn và cờ từ gói đơn đang đọc", () => {
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ days_to_ship: 7, ship_by_date: SHIP_BY }), NOW)).toEqual({
      prepDays: 7,
      isPreOrder: true,
      shipByAt: new Date(SHIP_BY * 1000),
    });
  });

  it("Shopee: hàng thường 2 ngày ghi số ngày + hạn, cờ giữ false (không ghi lại)", () => {
    expect(planShopeeOrderUpdate(shopeeExisting(), shopeeOrder({ days_to_ship: 2, ship_by_date: SHIP_BY }), NOW)).toEqual({
      prepDays: 2,
      shipByAt: new Date(SHIP_BY * 1000),
    });
  });

  it("Shopee: đã lưu đúng thì bản ghi rỗng; sàn dời hạn thì chỉ ghi hạn", () => {
    const saved = shopeeExisting({ prepDays: 7, isPreOrder: true, shipByAt: new Date(SHIP_BY * 1000) });
    expect(planShopeeOrderUpdate(saved, shopeeOrder({ days_to_ship: 7, ship_by_date: SHIP_BY }), NOW)).toEqual({});
    expect(planShopeeOrderUpdate(saved, shopeeOrder({ days_to_ship: 7, ship_by_date: SHIP_BY + 86400 }), NOW)).toEqual({
      shipByAt: new Date((SHIP_BY + 86400) * 1000),
    });
  });

  it("Shopee: gói đơn không kèm hai trường thì không đụng dữ kiện đã lưu", () => {
    const saved = shopeeExisting({ prepDays: 7, isPreOrder: true, shipByAt: new Date(SHIP_BY * 1000) });
    expect(planShopeeOrderUpdate(saved, shopeeOrder(), NOW)).toEqual({});
  });

  it("TikTok: có dòng PRE_ORDER → cờ + hạn theo rts_sla_time, không có số ngày", () => {
    const order = tiktokOrder({
      rts_sla_time: SHIP_BY,
      line_items: [{ id: "1", sku_type: "NORMAL" }, { id: "2", sku_type: "PRE_ORDER" }],
    });
    expect(planTiktokOrderUpdate(tiktokExisting(), order, NOW)).toEqual({
      isPreOrder: true,
      shipByAt: new Date(SHIP_BY * 1000),
    });
  });

  it("TikTok: đơn thường chỉ ghi hạn; gói đơn không có dòng hàng thì không đụng cờ đã lưu", () => {
    expect(
      planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ rts_sla_time: SHIP_BY, line_items: [{ id: "1", sku_type: "NORMAL" }] }), NOW)
    ).toEqual({ shipByAt: new Date(SHIP_BY * 1000) });
    expect(planTiktokOrderUpdate(tiktokExisting({ isPreOrder: true }), tiktokOrder(), NOW)).toEqual({});
  });

  it("TikTok: gộp đơn vị cùng SKU — dòng mang cờ đặt trước của sàn", () => {
    const lines = aggregateLineItems(
      tiktokOrder({
        line_items: [
          { id: "1", product_id: "P1", sku_id: "S1", sku_type: "PRE_ORDER" },
          { id: "2", product_id: "P1", sku_id: "S1", sku_type: "PRE_ORDER" },
          { id: "3", product_id: "P2", sku_id: "S9", sku_type: "NORMAL" },
        ],
      })
    );
    expect(lines.map((l) => [l.externalId, l.quantity, l.isPreOrder])).toEqual([
      ["P1-S1", 2, true],
      ["P2-S9", 1, false],
    ]);
  });
});

describe("đơn Mẫu miễn phí TikTok (lib/sample-order.ts, 18/12/2026)", () => {
  it("sàn đóng dấu is_sample_order → ghi cờ; đã lưu rồi thì không ghi lại", () => {
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ is_sample_order: true }), NOW)).toEqual({
      isSampleOrder: true,
    });
    expect(planTiktokOrderUpdate(tiktokExisting({ isSampleOrder: true }), tiktokOrder({ is_sample_order: true }), NOW)).toEqual({});
  });

  it("order_type mẫu của lệnh chi tiết cũng gắn cờ", () => {
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ order_type: "SELLER_FUND_FREE_SAMPLE" }), NOW)).toEqual({
      isSampleOrder: true,
    });
  });

  it("gói đơn không có dấu nào → không đụng cờ đã lưu; đơn thường không sinh thay đổi", () => {
    expect(planTiktokOrderUpdate(tiktokExisting({ isSampleOrder: true }), tiktokOrder(), NOW)).toEqual({});
    expect(planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ is_sample_order: false }), NOW)).toEqual({});
  });

  it("đơn mẫu không đổi một cột tiền nào: bản ghi chỉ có đúng cờ", () => {
    const plan = planTiktokOrderUpdate(tiktokExisting(), tiktokOrder({ is_sample_order: true }), NOW);
    expect(Object.keys(plan)).toEqual(["isSampleOrder"]);
  });
});
